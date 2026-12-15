// Three-way sync between this device's IndexedDB and a git repo.
//
// Each record is a file in the repo (songs/<id>.json, themes/<id>.json, settings/<key>.json,
// files/<songId>/<fileId>). For every path we compare three git blob shas: this device now (L),
// the repo now (R) and what both agreed on after this device's last sync (B).
//   L == R            nothing to do
//   R == B            only this device changed it -> push
//   L == B            only another device changed it -> pull
//   otherwise         both changed -> merge, and if the song/theme text differs, keep BOTH versions
//
// Safety rules (one device must never overwrite or delete another device's work):
//  - Commits are fast-forward only. If another device pushed first, we start over from its commit.
//  - Deleting a song or theme only marks it deleted (Recently deleted), and that is synced like an edit.
//  - A permanent delete removes the repo copy only if no other device changed it since; an edit wins.
//  - A device with no sync history (new or wiped) only adds; it never deletes anything remote.
//  - Every sync is a commit, so the repo history keeps every version ever synced.
import type { SettingRow, SongbookDB } from '../../db';
import type { Song, StoredFile, Theme } from '../../types';
import { canonicalJson, gitBlobSha, utf8 } from './hash';
import { StaleHeadError, type Remote, type RemoteChange } from './remote';

export interface SyncState {
  baseCommit: string | null;
  base: Record<string, string>;
  /** Cache of git shas for original files (they never change), by file id. */
  fileShas: Record<string, string>;
}

export interface SyncOptions {
  includeFiles: boolean;
  deviceName: string;
}

export interface SyncResult {
  pulled: number;
  pushed: number;
  /** Titles of songs/themes where both versions were kept. */
  keptBoth: string[];
  commit: string | null;
}

type Kind = 'song' | 'theme' | 'setting' | 'file';

interface LocalItem {
  kind: Kind;
  sha: string;
  /** Canonical JSON for records; used to detect edits made while a sync runs. */
  json?: string;
  record?: Song | Theme | SettingRow;
  file?: StoredFile;
}

const EMPTY_STATE: SyncState = { baseCommit: null, base: {}, fileShas: {} };
const CONFLICT_SUFFIX = ' (conflict copy)';

/** True while sync writes remote changes into the local database (so change hooks can ignore them). */
export let applyingRemote = false;

export async function loadState(db: SongbookDB): Promise<SyncState> {
  const row = await db.sync.get('state');
  return { ...EMPTY_STATE, ...((row?.value as SyncState) ?? {}) };
}

export function pathKind(path: string, includeFiles: boolean): Kind | null {
  if (/^songs\/[^/]+\.json$/.test(path)) return 'song';
  if (/^themes\/[^/]+\.json$/.test(path)) return 'theme';
  if (/^settings\/[^/]+\.json$/.test(path)) return 'setting';
  if (includeFiles && /^files\/[^/]+\/[^/]+$/.test(path)) return 'file';
  return null;
}

const idOf = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\.json$/, '');
const songPath = (id: string) => `songs/${id}.json`;
const themePath = (id: string) => `themes/${id}.json`;
const settingPath = (key: string) => `settings/${key}.json`;
const filePath = (f: { songId: string; id: string }) => `files/${f.songId}/${f.id}`;

function recordFor(kind: Kind, path: string, rec: Song | Theme | SettingRow): Song | Theme | SettingRow {
  // The path decides the id, so a hand-edited file can't masquerade as another record.
  if (kind === 'setting') return { ...(rec as SettingRow), key: idOf(path) };
  return { ...(rec as Song | Theme), id: idOf(path) };
}

async function readLocal(db: SongbookDB, opts: SyncOptions, state: SyncState): Promise<Map<string, LocalItem>> {
  const out = new Map<string, LocalItem>();
  const addJson = async (kind: Kind, path: string, record: Song | Theme | SettingRow) => {
    const json = canonicalJson(record);
    out.set(path, { kind, sha: await gitBlobSha(utf8(json)), json, record });
  };
  for (const s of await db.songs.toArray()) await addJson('song', songPath(s.id), s);
  for (const t of await db.themes.toArray()) if (!t.builtIn) await addJson('theme', themePath(t.id), t);
  for (const r of await db.settings.toArray()) await addJson('setting', settingPath(r.key), r);
  if (opts.includeFiles) {
    for (const f of await db.files.toArray()) {
      let sha = state.fileShas[f.id];
      if (!sha) {
        sha = await gitBlobSha(new Uint8Array(await f.blob.arrayBuffer()));
        state.fileShas[f.id] = sha;
      }
      out.set(filePath(f), { kind: 'file', sha, file: f });
    }
  }
  return out;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const same = (a: unknown, b: unknown) => canonicalJson(a ?? null) === canonicalJson(b ?? null);

/**
 * Field-by-field three-way merge. Fields only one side changed are taken from that side.
 * A field both sides changed differently is a conflict: for "soft" fields (favorite, view prefs,
 * timestamps) the newer side wins; for anything else the caller keeps both versions.
 */
export function mergeRecords<T extends { updatedAt?: number }>(base: T | null, local: T, remote: T, softKeys: string[]): { merged: T; hardConflict: boolean } {
  const localNewer = (local.updatedAt ?? 0) > (remote.updatedAt ?? 0);
  let hardConflict = false;
  const merge = (b: unknown, l: unknown, r: unknown, soft: boolean): unknown => {
    if (same(l, r)) return l;
    if (same(b, l)) return r;
    if (same(b, r)) return l;
    if (isObj(l) && isObj(r)) {
      const bo = isObj(b) ? b : {};
      const out: Record<string, unknown> = {};
      for (const k of new Set([...Object.keys(l), ...Object.keys(r)])) {
        const v = merge(bo[k], l[k], r[k], soft);
        if (v !== undefined) out[k] = v;
      }
      return out;
    }
    if (!soft) hardConflict = true;
    return localNewer ? l : r;
  };
  // No common ancestor (first sync of records made on both devices): compare against nothing.
  const b = (base ?? {}) as Record<string, unknown>;
  const l = local as Record<string, unknown>;
  const r = remote as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(l), ...Object.keys(r)])) {
    const v = k === 'updatedAt' || k === 'lastOpenedAt' ? Math.max(Number(l[k] ?? 0), Number(r[k] ?? 0)) || undefined : merge(b[k], l[k], r[k], softKeys.includes(k));
    if (v !== undefined) out[k] = v;
  }
  // A delete on one side never hides an edit made on the other: if the side that did not delete
  // changed anything besides soft fields, the record stays live.
  if (out.deletedAt) {
    const changedText = (side: Record<string, unknown>) => Object.keys({ ...b, ...side }).some((k) => !softKeys.includes(k) && k !== 'updatedAt' && k !== 'lastOpenedAt' && !same(b[k], side[k]));
    const keeper = l.deletedAt && !r.deletedAt ? r : r.deletedAt && !l.deletedAt ? l : null;
    if (keeper && changedText(keeper)) delete out.deletedAt;
  }
  return { merged: out as T, hardConflict };
}

const SONG_SOFT = ['favorite', 'prefs', 'deletedAt', 'createdAt'];
const THEME_SOFT = ['deletedAt'];

/** Newer by updatedAt; ties go to the repo copy so every device settles on the same answer. */
function newer<T extends { updatedAt?: number }>(local: T, remote: T): [winner: T, loser: T, winnerIsLocal: boolean] {
  return (local.updatedAt ?? 0) > (remote.updatedAt ?? 0) ? [local, remote, true] : [remote, local, false];
}

type Write = { kind: Kind; path: string; record?: Song | Theme | SettingRow; bytes?: Uint8Array; sha?: string; expectJson?: string; isNew?: boolean };

export async function syncOnce(db: SongbookDB, remote: Remote, opts: SyncOptions, newId: () => string): Promise<SyncResult> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await attemptSync(db, remote, opts, newId);
    } catch (e) {
      if (e instanceof StaleHeadError && attempt < 4) continue;
      throw e;
    }
  }
}

async function attemptSync(db: SongbookDB, remote: Remote, opts: SyncOptions, newId: () => string): Promise<SyncResult> {
  const state = await loadState(db);
  const local = await readLocal(db, opts, state);
  const head = await remote.head(state.baseCommit);
  const remoteTree = head.tree ?? new Map(Object.entries(state.base));

  const filterMap = (m: Map<string, string> | Record<string, string>) => {
    const out = new Map<string, string>();
    for (const [p, s] of m instanceof Map ? m : Object.entries(m)) if (pathKind(p, opts.includeFiles)) out.set(p, s);
    return out;
  };
  const R = filterMap(remoteTree);
  const B = filterMap(state.base);
  // Paths outside what this device syncs (e.g. files/ when originals are off) keep their old base.
  const newBase = new Map<string, string>(Object.entries(state.base).filter(([p]) => !pathKind(p, opts.includeFiles)));

  const remoteChanges: RemoteChange[] = [];
  const localWrites: Write[] = [];
  const localDeletes: { kind: Kind; path: string; expectJson?: string }[] = [];
  const keptBoth: string[] = [];
  let pulled = 0;

  const fetchJson = async <T,>(sha: string): Promise<T | null> => {
    try {
      return JSON.parse(new TextDecoder().decode(await remote.blob(sha))) as T;
    } catch {
      return null; // unreadable (hand-edited?) file: leave it alone
    }
  };
  const pushJson = async (path: string, rec: unknown) => {
    const bytes = utf8(canonicalJson(rec));
    remoteChanges.push({ path, content: bytes, text: true });
    return gitBlobSha(bytes);
  };
  const setBase = (path: string, sha: string | undefined) => (sha ? newBase.set(path, sha) : newBase.delete(path));

  const paths = new Set([...local.keys(), ...R.keys(), ...B.keys()]);
  for (const path of [...paths].sort()) {
    const kind = pathKind(path, opts.includeFiles);
    if (!kind) continue;
    const l = local.get(path);
    const L = l?.sha;
    const Rs = R.get(path);
    const Bs = B.get(path);

    if (L === Rs) {
      setBase(path, L);
      continue;
    }

    // Only this device changed it
    if (Rs === Bs) {
      if (!l) {
        // Permanently deleted here (from Recently deleted, or its song was) and untouched elsewhere.
        remoteChanges.push({ path, content: null, text: false });
        setBase(path, undefined);
      } else if (kind === 'file') {
        remoteChanges.push({ path, content: new Uint8Array(await l.file!.blob.arrayBuffer()), text: false });
        setBase(path, L);
      } else {
        remoteChanges.push({ path, content: utf8(l.json!), text: true });
        setBase(path, L);
      }
      continue;
    }

    // Only another device changed it
    if (L === Bs) {
      if (!Rs) {
        // Permanently deleted on another device, untouched here. A device with no history never gets here (Bs is unset).
        localDeletes.push({ kind, path, expectJson: l?.json });
        setBase(path, undefined);
      } else {
        const ok = await pullInto(localWrites, kind, path, Rs, l?.json, remote, fetchJson);
        setBase(path, ok ? Rs : Bs);
        if (ok) pulled++;
      }
      continue;
    }

    // Both changed (or both created it independently).
    if (!l) {
      // Deleted here but edited elsewhere: the edit wins.
      const ok = await pullInto(localWrites, kind, path, Rs!, undefined, remote, fetchJson);
      setBase(path, ok ? Rs : Bs);
      if (ok) pulled++;
      continue;
    }
    if (!Rs) {
      // Deleted elsewhere but edited here: put it back.
      remoteChanges.push(kind === 'file' ? { path, content: new Uint8Array(await l.file!.blob.arrayBuffer()), text: false } : { path, content: utf8(l.json!), text: true });
      setBase(path, L);
      continue;
    }
    if (kind === 'file') {
      // Original files never change; same path means same file. Keep ours.
      setBase(path, Bs);
      continue;
    }

    const theirs = await fetchJson<Song | Theme | SettingRow>(Rs);
    if (!theirs) {
      setBase(path, Bs);
      continue;
    }
    const r = recordFor(kind, path, theirs);

    if (kind === 'setting') {
      const [win, , winIsLocal] = newer(l.record as SettingRow, r as SettingRow);
      if (winIsLocal) {
        remoteChanges.push({ path, content: utf8(l.json!), text: true });
        setBase(path, L);
      } else {
        localWrites.push({ kind, path, record: win, expectJson: l.json });
        setBase(path, Rs);
        pulled++;
      }
      continue;
    }

    // Song or theme: three-way merge against the common version (still in the repo's history).
    const baseRec = Bs ? await fetchJson<Song | Theme>(Bs) : null;
    const isSong = kind === 'song';
    const lr = l.record as Song | Theme;
    const rr = r as Song | Theme;
    const { merged, hardConflict } = mergeRecords<Song | Theme>(baseRec ? recordFor(kind, path, baseRec) as Song | Theme : null, lr, rr, isSong ? SONG_SOFT : THEME_SOFT);
    if (!hardConflict) {
      const sha = await pushJson(path, merged);
      localWrites.push({ kind, path, record: merged, expectJson: l.json });
      setBase(path, sha);
      continue;
    }
    // Both changed the same words/colors: keep both. The newer one stays put, the other becomes a copy.
    const [win, lose] = newer(lr, rr);
    const label = isSong ? (lose as Song).title : (lose as Theme).name;
    const copyLabel = label.endsWith(CONFLICT_SUFFIX) ? label : label + CONFLICT_SUFFIX;
    const copy = isSong ? { ...(lose as Song), id: newId(), title: copyLabel, sourceFiles: [] } : { ...(lose as Theme), id: newId(), name: copyLabel };
    const copyPath = isSong ? songPath(copy.id) : themePath(copy.id);
    const sha = await pushJson(path, win);
    const copySha = await pushJson(copyPath, copy);
    localWrites.push({ kind, path, record: win, expectJson: l.json });
    localWrites.push({ kind, path: copyPath, record: copy, isNew: true });
    setBase(path, sha);
    setBase(copyPath, copySha);
    keptBoth.push((isSong ? (win as Song).title : (win as Theme).name) || 'Untitled');
  }

  // 1. Push (fast-forward only; throws StaleHeadError if another device got there first).
  let commit = head.commit;
  if (remoteChanges.length) {
    commit = await remote.commit(head.commit, remoteChanges, `Sync from ${opts.deviceName || 'a device'}`);
  }

  // 2. Apply to this device, skipping anything edited here while we were syncing.
  const songsMeta = new Map<string, Song>();
  for (const w of localWrites) if (w.kind === 'song') songsMeta.set(idOf(w.path), w.record as Song);
  applyingRemote = true;
  try {
    await db.transaction('rw', [db.songs, db.themes, db.settings, db.files, db.sync], async () => {
      const current = async (kind: Kind, path: string): Promise<string | undefined> => {
        const id = idOf(path);
        const rec = kind === 'song' ? await db.songs.get(id) : kind === 'theme' ? await db.themes.get(id) : kind === 'setting' ? await db.settings.get(id) : undefined;
        return rec ? canonicalJson(rec) : undefined;
      };
      for (const w of localWrites) {
        if (w.kind !== 'file' && !w.isNew && (await current(w.kind, w.path)) !== w.expectJson) {
          // Changed locally mid-sync: leave it; the next sync merges it (keeping both versions if needed).
          setBase(w.path, B.get(w.path));
          continue;
        }
        if (w.kind === 'song') await db.songs.put(w.record as Song);
        else if (w.kind === 'theme') await db.themes.put(w.record as Theme);
        else if (w.kind === 'setting') await db.settings.put(w.record as SettingRow);
        else {
          const [, songId, fileId] = w.path.split('/');
          const song = songsMeta.get(songId) ?? (await db.songs.get(songId));
          const ref = song?.sourceFiles.find((f) => f.id === fileId);
          const type = ref?.type ?? '';
          await db.files.put({ id: fileId, songId, name: ref?.name ?? fileId, type, blob: new Blob([w.bytes as BlobPart], { type }) });
          state.fileShas[fileId] = w.sha!;
        }
      }
      for (const d of localDeletes) {
        if (d.kind !== 'file' && (await current(d.kind, d.path)) !== d.expectJson) {
          setBase(d.path, B.get(d.path));
          continue;
        }
        const id = idOf(d.path);
        if (d.kind === 'song') await db.songs.delete(id);
        else if (d.kind === 'theme') await db.themes.delete(id);
        else if (d.kind === 'setting') await db.settings.delete(id);
        else await db.files.delete(id);
      }
      const fileIds = new Set((await db.files.toCollection().primaryKeys()) as string[]);
      for (const id of Object.keys(state.fileShas)) if (!fileIds.has(id)) delete state.fileShas[id];
      const next: SyncState = { baseCommit: commit, base: Object.fromEntries(newBase), fileShas: state.fileShas };
      await db.sync.put({ key: 'state', value: next });
    });
  } finally {
    applyingRemote = false;
  }

  return { pulled, pushed: remoteChanges.length, keptBoth, commit };
}

async function pullInto(
  writes: Write[],
  kind: Kind,
  path: string,
  sha: string,
  expectJson: string | undefined,
  remote: Remote,
  fetchJson: <T>(sha: string) => Promise<T | null>,
): Promise<boolean> {
  if (kind === 'file') {
    writes.push({ kind, path, bytes: await remote.blob(sha), sha });
    return true;
  }
  const rec = await fetchJson<Song | Theme | SettingRow>(sha);
  if (!rec) return false;
  writes.push({ kind, path, record: recordFor(kind, path, rec), expectJson });
  return true;
}
