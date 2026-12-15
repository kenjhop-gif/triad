import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { newSong, SongbookDB } from '../../db';
import type { Song } from '../../types';
import { syncOnce, type SyncOptions } from './engine';
import { gitBlobSha } from './hash';
import { StaleHeadError, type Remote, type RemoteChange } from './remote';

/** In-memory git remote with the same fast-forward-only rule as GitHub. */
class FakeRemote implements Remote {
  blobs = new Map<string, Uint8Array>();
  commits = new Map<string, Map<string, string>>();
  headCommit: string | null = null;
  n = 0;
  /** Called once before the next commit lands, to simulate another device pushing first. */
  beforeCommit: (() => Promise<void>) | null = null;

  async head(known?: string | null) {
    if (!this.headCommit) return { commit: null, tree: new Map<string, string>() };
    if (known === this.headCommit) return { commit: this.headCommit, tree: null };
    return { commit: this.headCommit, tree: new Map(this.commits.get(this.headCommit)!) };
  }
  async blob(sha: string) {
    return this.blobs.get(sha)!;
  }
  async commit(parent: string | null, changes: RemoteChange[]) {
    if (this.beforeCommit) {
      const f = this.beforeCommit;
      this.beforeCommit = null;
      await f();
    }
    if (!parent) {
      if (!this.headCommit) await this.write(null, [{ path: 'README.md', content: new TextEncoder().encode('hi'), text: true }]);
      throw new StaleHeadError();
    }
    if (parent !== this.headCommit) throw new StaleHeadError();
    return this.write(parent, changes);
  }
  private async write(parent: string | null, changes: RemoteChange[]) {
    const tree = new Map(parent ? this.commits.get(parent)! : []);
    for (const c of changes) {
      if (c.content === null) tree.delete(c.path);
      else {
        const sha = await gitBlobSha(c.content);
        this.blobs.set(sha, c.content);
        tree.set(c.path, sha);
      }
    }
    const id = `c${++this.n}`;
    this.commits.set(id, tree);
    this.headCommit = id;
    return id;
  }
  paths() {
    return [...this.commits.get(this.headCommit!)!.keys()].sort();
  }
}

let seq = 0;
const newId = () => `copy-${++seq}`;
const opts: SyncOptions = { includeFiles: true, deviceName: 'test' };
let remote: FakeRemote;
let A: SongbookDB;
let B: SongbookDB;
let tick = 1_000;

function song(id: string, title: string, chordpro = '[G]Hello'): Song {
  tick += 10;
  return newSong({ id, title, chordpro, createdAt: tick, updatedAt: tick });
}
async function edit(db: SongbookDB, id: string, changes: Partial<Song>) {
  tick += 10;
  await db.songs.update(id, { ...changes, updatedAt: tick });
}
const sync = (db: SongbookDB) => syncOnce(db, remote, opts, newId);
const titles = async (db: SongbookDB) => (await db.songs.toArray()).map((s) => s.title + (s.deletedAt ? ' [deleted]' : '')).sort();

beforeEach(async () => {
  remote = new FakeRemote();
  A = new SongbookDB('A' + Math.random());
  B = new SongbookDB('B' + Math.random());
});

describe('sync', () => {
  it('copies songs, themes and settings to another device', async () => {
    await A.songs.bulkPut([song('s1', 'One'), song('s2', 'Two')]);
    await A.themes.put({ id: 't1', name: 'Mine', colors: { bg: '#000', surface: '#111', text: '#fff', muted: '#888', chord: '#f80', accent: '#f80', border: '#222' }, fontFamily: 'system', fontSize: 18, updatedAt: 5 });
    await A.settings.put({ key: 'themeId', value: 't1', updatedAt: 5 });
    await sync(A);
    expect(remote.paths()).toEqual(['README.md', 'settings/themeId.json', 'songs/s1.json', 'songs/s2.json', 'themes/t1.json']);
    await sync(B);
    expect(await titles(B)).toEqual(['One', 'Two']);
    expect((await B.themes.get('t1'))?.name).toBe('Mine');
    expect((await B.settings.get('themeId'))?.value).toBe('t1');
    // nothing changed -> nothing pushed
    expect((await sync(A)).pushed).toBe(0);
    expect((await sync(B)).pushed).toBe(0);
  });

  it('keeps both versions when two devices edit the same song', async () => {
    await A.songs.put(song('s1', 'One'));
    await sync(A);
    await sync(B);
    await edit(A, 's1', { chordpro: '[G]Hello from A' });
    await edit(B, 's1', { chordpro: '[C]Hello from B' });
    await sync(A);
    const r = await sync(B);
    expect(r.keptBoth).toEqual(['One']);
    await sync(A);
    const bodies = async (db: SongbookDB) => (await db.songs.toArray()).map((s) => s.chordpro).sort();
    expect(await bodies(A)).toEqual(['[C]Hello from B', '[G]Hello from A']);
    expect(await bodies(B)).toEqual(['[C]Hello from B', '[G]Hello from A']);
    expect(await titles(A)).toEqual(['One', 'One (conflict copy)']);
  });

  it('merges a favorite on one device with a lyric edit on the other', async () => {
    await A.songs.put(song('s1', 'One'));
    await sync(A);
    await sync(B);
    await edit(A, 's1', { favorite: true });
    await edit(B, 's1', { chordpro: '[D]New words' });
    await sync(A);
    await sync(B);
    await sync(A);
    for (const db of [A, B]) {
      const all = await db.songs.toArray();
      expect(all).toHaveLength(1);
      expect(all[0].chordpro).toBe('[D]New words');
    }
  });

  it('a delete only moves the song to Recently deleted on the other device', async () => {
    await A.songs.put(song('s1', 'One'));
    await sync(A);
    await sync(B);
    await edit(A, 's1', { deletedAt: tick });
    await sync(A);
    await sync(B);
    expect(await titles(B)).toEqual(['One [deleted]']);
    await edit(B, 's1', { deletedAt: undefined }); // restore on B
    await sync(B);
    await sync(A);
    expect(await titles(A)).toEqual(['One']);
  });

  it('a delete on one device never removes an edit made on the other', async () => {
    await A.songs.put(song('s1', 'One'));
    await sync(A);
    await sync(B);
    await edit(A, 's1', { deletedAt: tick });
    await edit(B, 's1', { chordpro: '[E]Edited on B' });
    await sync(A);
    await sync(B);
    await sync(A);
    for (const db of [A, B]) {
      const live = (await db.songs.toArray()).filter((s) => !s.deletedAt);
      expect(live.map((s) => s.chordpro)).toEqual(['[E]Edited on B']);
    }
  });

  it('a permanent delete loses to an edit made elsewhere', async () => {
    await A.songs.put(song('s1', 'One'));
    await sync(A);
    await sync(B);
    await A.songs.delete('s1');
    await edit(B, 's1', { chordpro: '[A]Still here' });
    await sync(B);
    await sync(A);
    expect((await A.songs.get('s1'))?.chordpro).toBe('[A]Still here');
    expect(remote.paths()).toContain('songs/s1.json');
  });

  it('a permanent delete of an untouched song is removed everywhere', async () => {
    await A.songs.bulkPut([song('s1', 'One'), song('s2', 'Two')]);
    await sync(A);
    await sync(B);
    await A.songs.delete('s1');
    await sync(A);
    await sync(B);
    expect(await titles(B)).toEqual(['Two']);
  });

  it('a new or wiped device only adds, never deletes', async () => {
    await A.songs.bulkPut([song('s1', 'One'), song('s2', 'Two')]);
    await sync(A);
    await B.songs.put(song('s3', 'Three'));
    await sync(B);
    await sync(A);
    expect(await titles(A)).toEqual(['One', 'Three', 'Two']);
    expect(await titles(B)).toEqual(['One', 'Three', 'Two']);
  });

  it('never overwrites a push that landed first; retries on top of it', async () => {
    await A.songs.put(song('s1', 'One'));
    await sync(A);
    await sync(B);
    await A.songs.put(song('s2', 'From A'));
    await B.songs.put(song('s3', 'From B'));
    // B pushes in the middle of A's sync
    remote.beforeCommit = async () => {
      await sync(B);
    };
    await sync(A);
    await sync(B);
    expect(await titles(A)).toEqual(['From A', 'From B', 'One']);
    expect(await titles(B)).toEqual(['From A', 'From B', 'One']);
  });

  it('uses the newer value when two devices change the same setting', async () => {
    await sync(A);
    await sync(B);
    await A.settings.put({ key: 'lefty', value: true, updatedAt: 10 });
    await B.settings.put({ key: 'lefty', value: false, updatedAt: 20 });
    await sync(A);
    await sync(B);
    await sync(A);
    expect((await A.settings.get('lefty'))?.value).toBe(false);
    expect((await B.settings.get('lefty'))?.value).toBe(false);
  });

  it('syncs original files', async () => {
    const s = song('s1', 'One');
    s.sourceFiles = [{ id: 'f1', name: 'shot.png', type: 'image/png', size: 3, order: 0 }];
    await A.songs.put(s);
    await A.files.put({ id: 'f1', songId: 's1', name: 'shot.png', type: 'image/png', blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }) });
    await sync(A);
    await sync(B);
    const f = await B.files.get('f1');
    expect(f?.name).toBe('shot.png');
    expect([...new Uint8Array(await f!.blob.arrayBuffer())]).toEqual([1, 2, 3]);
    expect((await sync(B)).pushed).toBe(0);
  });

  it('merges edits to different colors of the same theme', async () => {
    const colors = { bg: '#000000', surface: '#111111', text: '#ffffff', muted: '#888888', chord: '#ff8800', accent: '#ff8800', border: '#222222' };
    await A.themes.put({ id: 't1', name: 'Mine', colors, fontFamily: 'system', fontSize: 18, updatedAt: 1 });
    await sync(A);
    await sync(B);
    await A.themes.update('t1', { colors: { ...colors, chord: '#00ff00' }, updatedAt: 2 });
    await B.themes.update('t1', { colors: { ...colors, bg: '#333333' }, updatedAt: 3 });
    await sync(A);
    await sync(B);
    await sync(A);
    for (const db of [A, B]) {
      const all = await db.themes.toArray();
      expect(all).toHaveLength(1);
      expect(all[0].colors.chord).toBe('#00ff00');
      expect(all[0].colors.bg).toBe('#333333');
    }
  });

  it('does not duplicate songs both devices already had (e.g. restored from the same backup)', async () => {
    const s = song('s1', 'One');
    await A.songs.put(s);
    await B.songs.put({ ...s, favorite: true, updatedAt: s.updatedAt + 1 });
    await sync(A);
    await sync(B);
    await sync(A);
    for (const db of [A, B]) {
      const all = await db.songs.toArray();
      expect(all).toHaveLength(1);
      expect(all[0].favorite).toBe(true);
    }
  });
});
