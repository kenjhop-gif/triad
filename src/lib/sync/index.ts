// Sync service: configuration, scheduling and status for the UI.
import { useSyncExternalStore } from 'react';
import { db, uid } from '../../db';
import { applyingRemote, syncOnce, type SyncState } from './engine';
import { checkRepo, GitHubRemote, parseRepo } from './github';

export interface SyncConfig {
  owner: string;
  repo: string;
  branch: string;
  token: string;
  includeFiles: boolean;
  deviceName: string;
}

export interface SyncStatus {
  config: Omit<SyncConfig, 'token'> | null;
  state: 'off' | 'idle' | 'syncing' | 'offline' | 'error';
  lastSyncedAt: number | null;
  error: string | null;
}

let status: SyncStatus = { config: null, state: 'off', lastSyncedAt: null, error: null };
const listeners = new Set<() => void>();
function setStatus(p: Partial<SyncStatus>) {
  status = { ...status, ...p };
  listeners.forEach((l) => l());
}

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => status,
  );
}

async function getConfig(): Promise<SyncConfig | null> {
  return ((await db.sync.get('config'))?.value as SyncConfig) ?? null;
}

function publicConfig(c: SyncConfig | null): SyncStatus['config'] {
  if (!c) return null;
  const { token: _t, ...rest } = c;
  return rest;
}

export function guessDeviceName(): string {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'iPad';
  if (/Android/.test(ua)) return 'Android';
  if (/Mac/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows PC';
  return 'Browser';
}

let running: Promise<void> | null = null;
let again = false;
let onKeptBoth: ((titles: string[]) => void) | null = null;

/** Run a sync now (or right after the one in progress). Safe to call any time. */
export function syncNow(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        const cfg = await getConfig();
        if (!cfg) {
          setStatus({ config: null, state: 'off', error: null });
          return;
        }
        if (!navigator.onLine) {
          setStatus({ config: publicConfig(cfg), state: 'offline' });
          return;
        }
        setStatus({ config: publicConfig(cfg), state: 'syncing' });
        const r = await syncOnce(db, new GitHubRemote(cfg), { includeFiles: cfg.includeFiles, deviceName: cfg.deviceName }, uid);
        const now = Date.now();
        await db.sync.put({ key: 'lastSyncedAt', value: now });
        setStatus({ state: 'idle', lastSyncedAt: now, error: null });
        if (r.keptBoth.length) onKeptBoth?.(r.keptBoth);
      } while (again);
    } catch (e) {
      setStatus({ state: navigator.onLine ? 'error' : 'offline', error: e instanceof Error ? e.message : String(e) });
    } finally {
      running = null;
    }
  })();
  return running;
}

let debounce: ReturnType<typeof setTimeout> | undefined;
function scheduleSoon() {
  if (applyingRemote || status.state === 'off') return;
  clearTimeout(debounce);
  debounce = setTimeout(() => void syncNow(), 4000);
}

let started = false;
/** Hook up automatic syncing: on start, after local changes, when back online or reopened, and every few minutes. */
export async function startSync(keptBoth: (titles: string[]) => void) {
  onKeptBoth = keptBoth;
  if (started) return;
  started = true;
  for (const t of [db.songs, db.themes, db.settings, db.files] as const) {
    (t as typeof db.songs).hook('creating', () => void scheduleSoon());
    (t as typeof db.songs).hook('updating', () => void scheduleSoon());
    (t as typeof db.songs).hook('deleting', () => void scheduleSoon());
  }
  addEventListener('online', () => void syncNow());
  addEventListener('offline', () => status.config && setStatus({ state: 'offline' }));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && status.config) void syncNow();
  });
  setInterval(() => {
    if (document.visibilityState === 'visible' && status.config) void syncNow();
  }, 3 * 60_000);
  const cfg = await getConfig();
  const last = (await db.sync.get('lastSyncedAt'))?.value as number | undefined;
  setStatus({ config: publicConfig(cfg), state: cfg ? 'idle' : 'off', lastSyncedAt: last ?? null });
  if (cfg) void syncNow();
}

/** Connect this device to a private GitHub repo. The first sync only adds: nothing on either side is deleted. */
export async function connectSync(repoInput: string, token: string, deviceName: string): Promise<void> {
  const parsed = parseRepo(repoInput);
  if (!parsed) throw new Error('Enter the repo as owner/name, e.g. ken/triad-data');
  token = token.trim();
  if (!token) throw new Error('Paste an access token');
  const { branch } = await checkRepo(parsed.owner, parsed.repo, token);
  const cfg: SyncConfig = { ...parsed, branch, token, includeFiles: true, deviceName: deviceName.trim() || guessDeviceName() };
  const fresh: SyncState = { baseCommit: null, base: {}, fileShas: {} };
  await db.sync.bulkPut([
    { key: 'config', value: cfg },
    { key: 'state', value: fresh },
  ]);
  setStatus({ config: publicConfig(cfg), state: 'idle', error: null });
  await syncNow();
}

/** Stop syncing on this device. Songs stay on the device and in the repo. */
export async function disconnectSync() {
  await db.sync.bulkDelete(['config', 'state', 'lastSyncedAt']);
  setStatus({ config: null, state: 'off', lastSyncedAt: null, error: null });
}

export async function updateSyncConfig(changes: Partial<Pick<SyncConfig, 'includeFiles' | 'deviceName'>>) {
  const cfg = await getConfig();
  if (!cfg) return;
  const next = { ...cfg, ...changes };
  await db.sync.put({ key: 'config', value: next });
  if (changes.includeFiles !== undefined && changes.includeFiles !== cfg.includeFiles) {
    // Re-read the whole repo tree next time so original files are compared afresh.
    const st = (await db.sync.get('state'))?.value as SyncState | undefined;
    if (st) await db.sync.put({ key: 'state', value: { ...st, baseCommit: null } });
  }
  setStatus({ config: publicConfig(next) });
  void syncNow();
}
