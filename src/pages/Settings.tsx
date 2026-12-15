import { useEffect, useRef, useState } from 'react';
import { db, deleteTheme, requestPersistence, saveSetting, uid, updateTheme } from '../db';
import { RecentlyDeleted, SyncSettings } from '../components/SyncSettings';
import { toast, useSettings, useThemes } from '../hooks';
import { BUILTIN_THEMES, FONTS, fontCss } from '../lib/themes';
import { TUNINGS, normalizeTuning } from '../lib/music';
import { backupFileName, download, exportJson, exportZip, restoreBackup } from '../lib/backup';
import type { Theme, ThemeColors } from '../types';
import { APP_NAME, APP_TAGLINE } from '../brand';
import { getSpeechKey, setSpeechKey } from '../lib/listen/lyrics';

function SpeechKey() {
  const [key, setKey] = useState(getSpeechKey);
  const [shown, setShown] = useState(false);
  const saved = getSpeechKey();
  return (
    <div className="card stack">
      <label className="field">
        <span>OpenAI API key (for writing down lyrics from a recording)</span>
        <div className="row" style={{ flexWrap: 'nowrap' }}>
          <input type={shown ? 'text' : 'password'} value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-…" autoComplete="off" spellCheck={false} />
          <button className="btn" onClick={() => setShown(!shown)}>
            {shown ? 'Hide' : 'Show'}
          </button>
        </div>
      </label>
      <div className="row">
        <button
          className="btn primary"
          disabled={key.trim() === saved}
          onClick={() => {
            setSpeechKey(key);
            setKey(getSpeechKey());
            toast(key.trim() ? 'Key saved on this device' : 'Key removed');
          }}
        >
          Save key
        </button>
        {saved && (
          <button
            className="btn"
            onClick={() => {
              setSpeechKey('');
              setKey('');
              toast('Key removed');
            }}
          >
            Remove
          </button>
        )}
      </div>
      <p className="muted small" style={{ margin: 0 }}>
        Used only when you ask for lyrics: the song's audio is sent to OpenAI's Whisper speech-to-text (a fraction of a cent per minute, billed to your OpenAI account). The key stays in this browser only. It isn't synced, backed up, or exported. Lyrics from music are the least accurate part of the listener, so expect to edit them.
      </p>
    </div>
  );
}

const COLOR_LABELS: [keyof ThemeColors, string][] = [
  ['bg', 'Background'],
  ['surface', 'Panels'],
  ['text', 'Lyrics / text'],
  ['chord', 'Chords'],
  ['accent', 'Accent'],
  ['muted', 'Secondary text'],
  ['border', 'Borders'],
];

export function SettingsPage() {
  const settings = useSettings();
  const themes = useThemes();
  const current = themes.find((t) => t.id === settings.themeId) ?? BUILTIN_THEMES[0];
  const [withOriginals, setWithOriginals] = useState(true);
  const [storage, setStorage] = useState<{ used: number; quota: number; persisted: boolean } | null>(null);
  const restoreInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    (async () => {
      const est = await navigator.storage?.estimate?.();
      const persisted = (await navigator.storage?.persisted?.()) ?? false;
      if (est) setStorage({ used: est.usage ?? 0, quota: est.quota ?? 0, persisted });
    })();
  }, []);

  /** Edit the current theme; built-in themes are copied to a custom theme first. */
  const editTheme = async (changes: Partial<Theme>) => {
    if (current.builtIn) {
      const copy: Theme = { ...current, ...changes, id: uid(), updatedAt: Date.now(), name: `My ${current.name.replace(/\s*\(.*\)$/, '')}`, builtIn: false, colors: { ...current.colors, ...(changes.colors ?? {}) } };
      await db.themes.put(copy);
      await saveSetting('themeId', copy.id);
    } else {
      await updateTheme(current.id, changes);
    }
  };

  const mb = (n: number) => (n / 1024 / 1024).toFixed(1) + ' MB';

  return (
    <div className="page">
      <h1>Settings</h1>

      <h2>Theme</h2>
      <div className="theme-grid">
        {themes.map((t) => (
          <button
            key={t.id}
            className={'theme-swatch' + (t.id === current.id ? ' on' : '')}
            style={{ background: t.colors.bg, color: t.colors.text, fontFamily: fontCss(t.fontFamily), borderColor: t.id === current.id ? t.colors.accent : t.colors.border }}
            onClick={() => saveSetting('themeId', t.id)}
          >
            <div className="c" style={{ color: t.colors.chord }}>
              G&nbsp;&nbsp;&nbsp;Em
            </div>
            <div>Hello friend</div>
            <div style={{ fontSize: 12, color: t.colors.muted, marginTop: 6 }}>{t.name}</div>
          </button>
        ))}
      </div>

      <div className="card stack" style={{ marginTop: 12 }}>
        <div className="row">
          <b>Customize “{current.name}”</b>
          <div className="spacer" />
          {!current.builtIn && (
            <button
              className="btn danger"
              onClick={async () => {
                await deleteTheme(current.id);
                await saveSetting('themeId', 'midnight');
              }}
            >
              Delete theme
            </button>
          )}
        </div>
        {current.builtIn && <p className="muted small" style={{ margin: 0 }}>Changes are saved as your own copy of this theme.</p>}
        {!current.builtIn && (
          <label className="field">
            <span>Name</span>
            <input type="text" value={current.name} onChange={(e) => editTheme({ name: e.target.value })} />
          </label>
        )}
        <div className="colors">
          {COLOR_LABELS.map(([k, label]) => (
            <label key={k}>
              <input type="color" value={current.colors[k]} onChange={(e) => editTheme({ colors: { ...current.colors, [k]: e.target.value } })} />
              <span className="small">{label}</span>
            </label>
          ))}
        </div>
        <div className="grid2">
          <label className="field">
            <span>Font (applies app-wide)</span>
            <select value={current.fontFamily} onChange={(e) => editTheme({ fontFamily: e.target.value })}>
              {FONTS.map((f) => (
                <option key={f.id} value={f.id} style={{ fontFamily: f.css }}>
                  {f.label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Song text size: {current.fontSize}px</span>
            <input type="range" min={12} max={32} value={current.fontSize} onChange={(e) => editTheme({ fontSize: parseInt(e.target.value, 10) })} style={{ width: '100%', accentColor: 'var(--accent)' }} />
          </label>
        </div>
        <div className="grid2">
          <label className="field">
            <span>Chord font</span>
            <select value={settings.chordFont} onChange={(e) => saveSetting('chordFont', e.target.value as 'same' | 'mono')}>
              <option value="same">Same as lyrics</option>
              <option value="mono">Monospace</option>
            </select>
          </label>
          <label className="field">
            <span>Chord diagrams</span>
            <select value={settings.lefty ? 'left' : 'right'} onChange={(e) => saveSetting('lefty', e.target.value === 'left')}>
              <option value="right">Right-handed</option>
              <option value="left">Left-handed (mirrored)</option>
            </select>
          </label>
        </div>
      </div>

      <h2>Guitar</h2>
      <div className="card stack">
        <label className="field">
          <span>Default tuning (new songs and tuner)</span>
          <select
            value={TUNINGS.find((t) => normalizeTuning(t.notes) === normalizeTuning(settings.defaultTuning))?.notes ?? settings.defaultTuning}
            onChange={(e) => saveSetting('defaultTuning', e.target.value)}
          >
            {TUNINGS.map((t) => (
              <option key={t.name} value={t.notes}>
                {t.name} ({t.notes})
              </option>
            ))}
          </select>
        </label>
      </div>

      <h2>Sync</h2>
      <SyncSettings />

      <h2>Backup &amp; export</h2>
      <div className="card stack">
        <p className="muted small" style={{ margin: 0 }}>
          Without sync, your songs live only on this device. Export a backup now and then, and keep it in your cloud drive. The .zip has a library.json (everything, for restoring) and a ChordPro file per song.
        </p>
        <label className="row small">
          <input type="checkbox" checked={withOriginals} onChange={(e) => setWithOriginals(e.target.checked)} /> Include original PDFs and screenshots
        </label>
        <div className="row">
          <button
            className="btn primary"
            onClick={async () => {
              download(await exportZip(withOriginals), backupFileName('zip'));
            }}
          >
            Export .zip
          </button>
          <button className="btn" onClick={async () => download(await exportJson(), backupFileName('json'))}>
            Export JSON only
          </button>
          <button className="btn" onClick={() => restoreInput.current?.click()}>
            Restore from backup…
          </button>
          <input
            ref={restoreInput}
            type="file"
            hidden
            accept=".zip,.json,application/zip,application/json"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              try {
                const r = await restoreBackup(f);
                toast(`Restored: ${r.added} new, ${r.updated} updated, ${r.skipped} unchanged`);
              } catch (err) {
                toast('Restore failed: ' + (err instanceof Error ? err.message : String(err)));
              }
            }}
          />
        </div>
        {storage && (
          <div className="small muted">
            Using {mb(storage.used)}
            {storage.quota ? ` of ${mb(storage.quota)}` : ''} ·{' '}
            {storage.persisted ? (
              'storage is protected from automatic clean-up'
            ) : (
              <button
                className="btn ghost small"
                onClick={async () => {
                  const ok = await requestPersistence();
                  setStorage((s) => (s ? { ...s, persisted: ok } : s));
                  toast(ok ? 'Storage protected' : 'The browser declined; install the app to your home screen and try again');
                }}
              >
                Protect storage
              </button>
            )}
          </div>
        )}
      </div>

      <RecentlyDeleted />

      <h2>Import</h2>
      <div className="card stack">
        <label className="field">
          <span>CORS proxy for link import (optional, advanced)</span>
          <input type="url" value={settings.corsProxy} onChange={(e) => saveSetting('corsProxy', e.target.value)} placeholder="https://your-proxy.example/?url=" />
        </label>
        <p className="muted small" style={{ margin: 0 }}>
          Leave empty to fetch directly. If set, the page link is appended (or replaces <code>{'{url}'}</code>). Only use a proxy you run or trust.
        </p>
      </div>

      <h2>Lyrics from audio</h2>
      <SpeechKey />

      <h2>About</h2>
      <div className="card small">
        <b>{APP_NAME}</b> · {APP_TAGLINE}
        <div className="muted" style={{ marginTop: 6 }}>
          Install: on iPhone, Share → Add to Home Screen. On Android, menu → Install app. Songs you've saved work offline.
        </div>
        <div className="muted" style={{ marginTop: 6 }}>Version {__APP_VERSION__}</div>
        <div className="muted" style={{ marginTop: 6 }}>
          Demo guitar: steel-string acoustic from the FatBoy soundfont, via{' '}
          <a href="https://github.com/gleitz/midi-js-soundfonts" target="_blank" rel="noreferrer">
            midi-js-soundfonts
          </a>
          , licensed{' '}
          <a href="https://creativecommons.org/licenses/by-sa/3.0/" target="_blank" rel="noreferrer">
            CC BY-SA 3.0
          </a>
          .
        </div>
      </div>
    </div>
  );
}
