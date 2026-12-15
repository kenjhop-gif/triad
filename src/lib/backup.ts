// Backup / restore: a .zip with library.json (songs, themes, settings), one .cho per song, and optional original files.
import { strToU8, strFromU8, zipSync, unzipSync } from 'fflate';
import { db } from '../db';
import type { Song, StoredFile, Theme } from '../types';
import { songToChordPro, extractMeta } from './chordpro';
import { APP_NAME } from '../brand';

export interface LibraryJson {
  app: string;
  format: 1;
  exportedAt: string;
  songs: Song[];
  themes: Theme[];
  settings: { key: string; value: unknown }[];
}

function safeName(s: string) {
  return (s || 'untitled').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 80);
}

export async function buildLibraryJson(): Promise<LibraryJson> {
  return {
    app: APP_NAME,
    format: 1,
    exportedAt: new Date().toISOString(),
    songs: await db.songs.toArray(),
    themes: (await db.themes.toArray()).filter((t) => !t.builtIn),
    settings: await db.settings.toArray(),
  };
}

export async function exportZip(includeOriginals: boolean): Promise<Blob> {
  const lib = await buildLibraryJson();
  const files: Record<string, Uint8Array> = {
    'library.json': strToU8(JSON.stringify(lib, null, 2)),
  };
  const used = new Set<string>();
  for (const s of lib.songs.filter((x) => !x.deletedAt)) {
    let base = safeName(`${s.artist ? s.artist + ' - ' : ''}${s.title}`);
    let n = 2;
    while (used.has(base)) base = safeName(`${s.artist ? s.artist + ' - ' : ''}${s.title}`) + ` (${n++})`;
    used.add(base);
    files[`chordpro/${base}.cho`] = strToU8(songToChordPro(s));
  }
  if (includeOriginals) {
    const all = await db.files.toArray();
    for (const f of all) files[`originals/${f.songId}/${f.id}-${safeName(f.name)}`] = new Uint8Array(await f.blob.arrayBuffer());
  }
  const zipped = zipSync(files, { level: 6 });
  return new Blob([zipped as BlobPart], { type: 'application/zip' });
}

export async function exportJson(): Promise<Blob> {
  return new Blob([JSON.stringify(await buildLibraryJson(), null, 2)], { type: 'application/json' });
}

export function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export function backupFileName(ext: string) {
  const d = new Date();
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return `${APP_NAME.toLowerCase()}-backup-${stamp}.${ext}`;
}

export interface RestoreResult {
  added: number;
  updated: number;
  skipped: number;
}

/** Restore from a .zip or .json backup. Songs with the same id are replaced only if the backup copy is newer. */
export async function restoreBackup(file: File): Promise<RestoreResult> {
  let lib: LibraryJson;
  const originals: StoredFile[] = [];
  const buf = new Uint8Array(await file.arrayBuffer());
  if (buf[0] === 0x50 && buf[1] === 0x4b) {
    const entries = unzipSync(buf);
    if (!entries['library.json']) throw new Error('This zip has no library.json');
    lib = JSON.parse(strFromU8(entries['library.json']));
    for (const [path, data] of Object.entries(entries)) {
      const m = /^originals\/([^/]+)\/([^-]+(?:-[^-]+){4})-(.+)$/.exec(path);
      if (!m) continue;
      const song = lib.songs.find((s) => s.id === m[1]);
      const ref = song?.sourceFiles.find((f) => f.id === m[2]);
      originals.push({ id: m[2], songId: m[1], name: ref?.name ?? m[3], type: ref?.type ?? '', blob: new Blob([data as BlobPart], { type: ref?.type ?? '' }) });
    }
  } else {
    lib = JSON.parse(new TextDecoder().decode(buf));
  }
  if (!Array.isArray(lib.songs)) throw new Error('Not a backup file');
  const res: RestoreResult = { added: 0, updated: 0, skipped: 0 };
  await db.transaction('rw', db.songs, db.themes, db.settings, db.files, async () => {
    for (const s of lib.songs) {
      const existing = await db.songs.get(s.id);
      if (!existing) res.added++;
      else if ((existing.updatedAt ?? 0) < (s.updatedAt ?? 0)) res.updated++;
      else {
        res.skipped++;
        continue;
      }
      await db.songs.put(s);
    }
    for (const t of lib.themes ?? []) await db.themes.put(t);
    if (!(await db.settings.count())) for (const kv of lib.settings ?? []) await db.settings.put(kv);
    for (const f of originals) await db.files.put(f);
  });
  return res;
}

/** Parse a standalone .cho/.chopro/.pro file into song fields. */
export function chordProFileToFields(text: string) {
  return extractMeta(text);
}
