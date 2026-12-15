import { useEffect, useMemo, useState } from 'react';
import { ChordSheet } from './ChordSheet';
import { convertToChordPro, replaceChord, unknownChordsIn } from '../lib/convert';
import { TUNINGS, normalizeTuning, parseChord, tuningLabel } from '../lib/music';
import { voicingsFor } from '../lib/voicings';
import { chordsInSong } from '../lib/chordpro';
import type { Song } from '../types';

export interface Original {
  images: Blob[];
  text: string;
}

interface Props {
  song: Song;
  original: Original;
  /** Raw (pre-conversion) text, editable and re-convertible. */
  rawText: string;
  saveLabel: string;
  onSave: (song: Song) => void;
  onCancel: () => void;
  extraActions?: React.ReactNode;
}

function useWide() {
  const [wide, setWide] = useState(() => matchMedia('(min-width: 1000px)').matches);
  useEffect(() => {
    const m = matchMedia('(min-width: 1000px)');
    const h = () => setWide(m.matches);
    m.addEventListener('change', h);
    return () => m.removeEventListener('change', h);
  }, []);
  return wide;
}

function ImageList({ images }: { images: Blob[] }) {
  const urls = useMemo(() => images.map((b) => URL.createObjectURL(b)), [images]);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);
  return (
    <>
      {urls.map((u, i) => (
        <img key={u} src={u} alt={`Original page ${i + 1}`} />
      ))}
    </>
  );
}

function OriginalPanel({ original }: { original: Original }) {
  if (!original.images.length && !original.text) return <div className="original muted" style={{ padding: 12 }}>No original kept for this song.</div>;
  return (
    <div className="original">
      <ImageList images={original.images} />
      {!original.images.length && <pre>{original.text}</pre>}
    </div>
  );
}

type Tab = 'original' | 'preview' | 'chordpro' | 'text';

export function Review({ song: initial, original, rawText, saveLabel, onSave, onCancel, extraActions }: Props) {
  const wide = useWide();
  const [song, setSong] = useState<Song>(initial);
  const [raw, setRaw] = useState(rawText);
  const [tab, setTab] = useState<Tab>(wide ? 'preview' : 'preview');
  const [fixes, setFixes] = useState<Record<string, string>>({});
  const [tagText, setTagText] = useState(initial.tags.join(', '));

  const unknown = useMemo(() => unknownChordsIn(song.chordpro), [song.chordpro]);
  const unvoiced = useMemo(
    () => chordsInSong(song.chordpro).filter((c) => parseChord(c) && voicingsFor(c, song.tuning).length === 0),
    [song.chordpro, song.tuning],
  );
  const set = <K extends keyof Song>(k: K, v: Song[K]) => setSong((s) => ({ ...s, [k]: v }));

  const reconvert = () => {
    const r = convertToChordPro(raw);
    setSong((s) => ({ ...s, chordpro: r.chordpro }));
    setTab('preview');
  };

  const applyFix = (bad: string) => {
    const to = (fixes[bad] ?? '').trim();
    setSong((s) => ({
      ...s,
      chordpro: to ? replaceChord(s.chordpro, bad, to) : s.chordpro.replace(new RegExp(`\\[\\s*${bad.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\]`, 'g'), bad + ' '),
    }));
  };

  const tuningPreset = TUNINGS.find((t) => normalizeTuning(t.notes) === normalizeTuning(song.tuning));
  const tabs: Tab[] = wide ? ['preview', 'chordpro', 'text'] : ['original', 'preview', 'chordpro', 'text'];
  const tabLabel: Record<Tab, string> = { original: 'Original', preview: 'Preview', chordpro: 'ChordPro', text: 'Plain text' };

  const save = () => {
    onSave({
      ...song,
      title: song.title.trim() || 'Untitled',
      artist: song.artist.trim(),
      tags: tagText
        .split(',')
        .map((t) => t.trim().replace(/^#/, ''))
        .filter(Boolean),
    });
  };

  return (
    <div className="stack">
      <div className="card">
        <div className="grid2">
          <label className="field">
            <span>Title</span>
            <input type="text" value={song.title} onChange={(e) => set('title', e.target.value)} />
          </label>
          <label className="field">
            <span>Artist</span>
            <input type="text" value={song.artist} onChange={(e) => set('artist', e.target.value)} />
          </label>
        </div>
        <div className="grid3" style={{ marginTop: 10 }}>
          <label className="field">
            <span>Key (of the chords as written)</span>
            <input type="text" value={song.key} onChange={(e) => set('key', e.target.value)} placeholder="e.g. G or Em" />
          </label>
          <label className="field">
            <span>Capo</span>
            <input type="number" min={0} max={11} value={song.capo} onChange={(e) => set('capo', Math.max(0, Math.min(11, parseInt(e.target.value || '0', 10))))} />
          </label>
          <label className="field">
            <span>Tempo (bpm)</span>
            <input type="number" min={0} max={300} value={song.tempo ?? ''} onChange={(e) => set('tempo', e.target.value ? parseInt(e.target.value, 10) : null)} />
          </label>
        </div>
        <div className="grid2" style={{ marginTop: 10 }}>
          <label className="field">
            <span>Tuning</span>
            <select value={tuningPreset ? tuningPreset.notes : '__custom'} onChange={(e) => e.target.value !== '__custom' && set('tuning', e.target.value)}>
              {TUNINGS.map((t) => (
                <option key={t.name} value={t.notes}>
                  {t.name} ({tuningLabel(t.notes)})
                </option>
              ))}
              <option value="__custom">Custom…</option>
            </select>
          </label>
          {!tuningPreset ? (
            <label className="field">
              <span>Custom tuning (low to high)</span>
              <input type="text" value={song.tuning} onChange={(e) => set('tuning', e.target.value)} placeholder="E2 A2 D3 G3 B3 E4" />
            </label>
          ) : (
            <label className="field">
              <span>Tags (comma separated)</span>
              <input type="text" value={tagText} onChange={(e) => setTagText(e.target.value)} placeholder="campfire, worship, practice" />
            </label>
          )}
        </div>
        {!tuningPreset && (
          <label className="field" style={{ marginTop: 10 }}>
            <span>Tags (comma separated)</span>
            <input type="text" value={tagText} onChange={(e) => setTagText(e.target.value)} />
          </label>
        )}
        <label className="field" style={{ marginTop: 10 }}>
          <span>Source link</span>
          <input type="url" value={song.sourceUrl} onChange={(e) => set('sourceUrl', e.target.value)} placeholder="optional" />
        </label>
      </div>

      {(unknown.length > 0 || unvoiced.length > 0) && (
        <div className="notice warn">
          <b>Check these chords.</b> They're shown in red in the preview and probably came from an OCR misread.
          <div className="stack" style={{ marginTop: 8 }}>
            {unknown.map((b) => (
              <div className="fix-row" key={b}>
                <code>[{b}]</code>
                <input type="text" placeholder="Correct chord (blank = not a chord)" value={fixes[b] ?? ''} onChange={(e) => setFixes({ ...fixes, [b]: e.target.value })} style={{ maxWidth: 260 }} />
                <button className="btn" onClick={() => applyFix(b)}>
                  {fixes[b]?.trim() ? 'Replace all' : 'Make lyric'}
                </button>
              </div>
            ))}
            {unvoiced.map((c) => (
              <div key={c} className="small">
                No guitar shape found for <code>{c}</code> in this tuning.
              </div>
            ))}
          </div>
        </div>
      )}

      <div className={wide ? 'review' : ''}>
        {wide && (
          <div>
            <div className="tabs">
              <button className="on">Original</button>
            </div>
            <OriginalPanel original={original} />
          </div>
        )}
        <div>
          <div className="tabs" role="tablist">
            {tabs.map((t) => (
              <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
                {tabLabel[t]}
              </button>
            ))}
          </div>
          {tab === 'original' && <OriginalPanel original={original} />}
          {tab === 'preview' && (
            <div className="preview-box">
              <ChordSheet chordpro={song.chordpro} />
            </div>
          )}
          {tab === 'chordpro' && (
            <>
              <p className="muted small" style={{ marginTop: 0 }}>
                Chords go in square brackets right before the syllable: <code>[G]Hello [C]world</code>. Sections: <code>{'{start_of_chorus}'}</code> … <code>{'{end_of_chorus}'}</code>.
              </p>
              <textarea className="editor" value={song.chordpro} onChange={(e) => set('chordpro', e.target.value)} spellCheck={false} aria-label="ChordPro source" />
            </>
          )}
          {tab === 'text' && (
            <>
              <p className="muted small" style={{ marginTop: 0 }}>
                The text as read from your import, with chords on their own line above the lyrics. Fix it here and press Re-convert (this replaces the ChordPro tab).
              </p>
              <textarea className="editor" value={raw} onChange={(e) => setRaw(e.target.value)} spellCheck={false} aria-label="Plain text" />
              <div className="row" style={{ marginTop: 8 }}>
                <button className="btn" onClick={reconvert}>
                  Re-convert to ChordPro
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      <div className="row review-actions">
        {extraActions}
        <div className="spacer" />
        <button className="btn" onClick={onCancel}>
          Cancel
        </button>
        <button className="btn primary" onClick={save}>
          {saveLabel}
        </button>
      </div>
    </div>
  );
}
