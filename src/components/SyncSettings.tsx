import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { db, purgeSong, restoreSong, updateTheme } from '../db';
import { toast } from '../hooks';
import { connectSync, disconnectSync, guessDeviceName, syncNow, updateSyncConfig, useSyncStatus } from '../lib/sync';

function ago(t: number) {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString();
}

export function SyncSettings() {
  const st = useSyncStatus();
  const [repo, setRepo] = useState('');
  const [token, setToken] = useState('');
  const [device, setDevice] = useState(guessDeviceName());
  const [busy, setBusy] = useState(false);
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);

  if (!st.config) {
    return (
      <div className="card stack">
        <p className="muted small" style={{ margin: 0 }}>
          Keep your songs, themes and settings the same on all your devices, using a private GitHub repo you own. Everything still works offline; changes sync when you're back online. If two devices change the same song,
          both versions are kept, and deleted songs can be restored from any device.
        </p>
        <details className="small">
          <summary>How to set it up (once)</summary>
          <ol style={{ paddingLeft: 18, margin: '8px 0' }}>
            <li>
              On GitHub, <a href="https://github.com/new" target="_blank" rel="noreferrer">create a new repository</a>, for example <code>triad-data</code>. Choose <b>Private</b>.
            </li>
            <li>
              <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">Create a fine-grained access token</a>: under Repository access pick <b>Only select repositories</b> and choose that repo; under
              Permissions → Repository permissions set <b>Contents</b> to <b>Read and write</b>. Pick a long expiration.
            </li>
            <li>Paste the repo name and token below. Do the same on each device (you can reuse the token).</li>
          </ol>
          The token can only touch that one repo, and stays on this device.
        </details>
        <label className="field">
          <span>Private repo (owner/name)</span>
          <input type="text" value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="your-name/triad-data" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
        </label>
        <label className="field">
          <span>Access token</span>
          <input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="github_pat_…" autoComplete="off" />
        </label>
        <label className="field">
          <span>Name for this device</span>
          <input type="text" value={device} onChange={(e) => setDevice(e.target.value)} />
        </label>
        <div className="row">
          <button
            className="btn primary"
            disabled={busy || !repo || !token}
            onClick={async () => {
              setBusy(true);
              try {
                await connectSync(repo, token, device);
                setToken('');
                toast('Sync connected');
              } catch (e) {
                toast(e instanceof Error ? e.message : String(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? 'Connecting…' : 'Connect'}
          </button>
        </div>
      </div>
    );
  }

  const c = st.config;
  const line =
    st.state === 'syncing'
      ? 'Syncing…'
      : st.state === 'offline'
        ? 'Offline. Changes are saved here and will sync when you are back online.'
        : st.state === 'error'
          ? `Sync problem: ${st.error}`
          : st.lastSyncedAt
            ? `Synced ${ago(st.lastSyncedAt)}`
            : 'Not synced yet';

  return (
    <div className="card stack">
      <div className="row">
        <div>
          <b>
            {c.owner}/{c.repo}
          </b>
          <div className={'small ' + (st.state === 'error' ? '' : 'muted')} style={st.state === 'error' ? { color: '#ff6b6b' } : undefined} role="status">
            {line}
          </div>
        </div>
        <div className="spacer" />
        <button className="btn" disabled={st.state === 'syncing'} onClick={() => syncNow()}>
          Sync now
        </button>
      </div>
      <label className="row small">
        <input type="checkbox" checked={c.includeFiles} onChange={(e) => updateSyncConfig({ includeFiles: e.target.checked })} /> Also sync original PDFs and screenshots
      </label>
      <label className="field">
        <span>This device's name (shown in the repo history)</span>
        <input key="device-name" type="text" defaultValue={c.deviceName} onBlur={(e) => e.target.value.trim() && e.target.value !== c.deviceName && updateSyncConfig({ deviceName: e.target.value.trim() })} />
      </label>
      <p className="muted small" style={{ margin: 0 }}>
        Every sync is saved as a commit, so the{' '}
        <a href={`https://github.com/${c.owner}/${c.repo}/commits`} target="_blank" rel="noreferrer">
          repo history
        </a>{' '}
        keeps every version of every song.
      </p>
      <div className="row">
        <button
          className="btn ghost small"
          onClick={async () => {
            if (confirm('Stop syncing on this device? Your songs stay on this device and in the repo.')) {
              await disconnectSync();
              toast('Sync turned off on this device');
            }
          }}
        >
          Stop syncing on this device
        </button>
      </div>
    </div>
  );
}

/** Songs and themes that were deleted on any device. Restoring syncs back everywhere. */
export function RecentlyDeleted() {
  const songs = useLiveQuery(() => db.songs.filter((s) => !!s.deletedAt).toArray(), []) ?? [];
  const themes = useLiveQuery(() => db.themes.filter((t) => !!t.deletedAt).toArray(), []) ?? [];
  if (!songs.length && !themes.length) return null;
  const items = [
    ...songs.map((s) => ({ kind: 'song' as const, id: s.id, label: s.title || 'Untitled', sub: s.artist, at: s.deletedAt! })),
    ...themes.map((t) => ({ kind: 'theme' as const, id: t.id, label: t.name, sub: 'Theme', at: t.deletedAt! })),
  ].sort((a, b) => b.at - a.at);
  return (
    <>
      <h2>Recently deleted</h2>
      <div className="card stack">
        {items.map((it) => (
          <div className="row" key={it.kind + it.id}>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div>{it.label}</div>
              <div className="small muted">
                {it.sub ? it.sub + ' · ' : ''}deleted {ago(it.at)}
              </div>
            </div>
            <button className="btn small" onClick={() => (it.kind === 'song' ? restoreSong(it.id) : updateTheme(it.id, { deletedAt: undefined }))}>
              Restore
            </button>
            {it.kind === 'song' && (
              <button
                className="btn ghost small danger"
                onClick={async () => {
                  if (confirm(`Delete "${it.label}" for good? If another device changed it since, its copy is kept.`)) await purgeSong(it.id);
                }}
              >
                Delete forever
              </button>
            )}
          </div>
        ))}
      </div>
    </>
  );
}
