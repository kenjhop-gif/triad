import Dexie, { type Table } from 'dexie';
import type { Settings, Song, StoredFile, Theme } from './types';
import { STANDARD_TUNING } from './lib/music';

export interface SettingRow {
  key: string;
  value: unknown;
  /** When this setting last changed (used to pick the newer value when two devices both changed it). */
  updatedAt?: number;
}

export class SongbookDB extends Dexie {
  songs!: Table<Song, string>;
  themes!: Table<Theme, string>;
  files!: Table<StoredFile, string>;
  settings!: Table<SettingRow, string>;
  /** Sync configuration and bookkeeping. Device-only: never synced or included in backups. */
  sync!: Table<{ key: string; value: unknown }, string>;

  constructor(name = 'triad') {
    super(name);
    this.version(1).stores({
      songs: 'id, title, artist, favorite, *tags, updatedAt, createdAt, lastOpenedAt',
      themes: 'id, name',
      files: 'id, songId',
      settings: 'key',
    });
    this.version(2).stores({ sync: 'key' });
  }
}

export const db = new SongbookDB();

export function uid(): string {
  return crypto.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36);
}

export const DEFAULT_SETTINGS: Settings = {
  themeId: 'midnight',
  defaultTuning: STANDARD_TUNING,
  corsProxy: '',
  libraryView: 'list',
  librarySort: 'title',
  chordFont: 'same',
  showDiagramStrip: true,
  lefty: false,
};

export async function getSettings(): Promise<Settings> {
  const rows = await db.settings.toArray();
  const s: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const r of rows) s[r.key] = r.value;
  return s as unknown as Settings;
}

export async function saveSetting<K extends keyof Settings>(key: K, value: Settings[K]) {
  await db.settings.put({ key, value, updatedAt: Date.now() });
}

export function newSong(partial: Partial<Song> = {}): Song {
  const now = Date.now();
  return {
    id: uid(),
    title: '',
    artist: '',
    key: '',
    capo: 0,
    tuning: STANDARD_TUNING,
    tempo: null,
    tags: [],
    favorite: false,
    sourceUrl: '',
    sourceFiles: [],
    chordpro: '',
    createdAt: now,
    updatedAt: now,
    ...partial,
  };
}

export async function saveSong(song: Song, files: { blob: Blob; name: string }[] = []) {
  await db.transaction('rw', db.songs, db.files, async () => {
    const refs = [...song.sourceFiles];
    for (const f of files) {
      const id = uid();
      await db.files.put({ id, songId: song.id, name: f.name, type: f.blob.type, blob: f.blob });
      refs.push({ id, name: f.name, type: f.blob.type, size: f.blob.size, order: refs.length });
    }
    await db.songs.put({ ...song, sourceFiles: refs, updatedAt: Date.now() });
  });
}

/** Move a song to Recently deleted. It can be restored from Settings on any device. */
export async function deleteSong(id: string) {
  const now = Date.now();
  await db.songs.update(id, { deletedAt: now, updatedAt: now });
}

export async function restoreSong(id: string) {
  await db.songs.update(id, { deletedAt: undefined, updatedAt: Date.now() });
}

/** Remove a song (and its original files) for good. Only offered for songs already in Recently deleted. */
export async function purgeSong(id: string) {
  await db.transaction('rw', db.songs, db.files, async () => {
    await db.files.where('songId').equals(id).delete();
    await db.songs.delete(id);
  });
}

export async function updateSong(id: string, changes: Partial<Song>) {
  await db.songs.update(id, { ...changes, updatedAt: Date.now() });
}

export async function updateTheme(id: string, changes: Partial<Theme>) {
  await db.themes.update(id, { ...changes, updatedAt: Date.now() });
}

/** Themes are soft-deleted too, so a delete on one device can be undone. */
export async function deleteTheme(id: string) {
  const now = Date.now();
  await db.themes.update(id, { deletedAt: now, updatedAt: now });
}

/** Ask the browser not to evict our data (important on iOS/Safari). */
export async function requestPersistence(): Promise<boolean> {
  try {
    if (navigator.storage?.persisted && (await navigator.storage.persisted())) return true;
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}
