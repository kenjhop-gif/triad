import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { db, saveSetting, updateSong } from '../db';
import { ChordSheet } from '../components/ChordSheet';
import { ChordPopup } from '../components/ChordPopup';
import { ChordDiagram } from '../components/ChordDiagram';
import { Icon } from '../components/Icon';
import { AcousticPanel, useAcousticPlan } from '../components/AcousticPanel';
import { chordsInSong, songToChordPro } from '../lib/chordpro';
import { isChord, keyPrefersFlats, STANDARD_TUNING, transposeChord, transposeKey, tuningName, wrapSemis } from '../lib/music';
import { voicingsFor } from '../lib/voicings';
import { useSettings } from '../hooks';
import { download } from '../lib/backup';
import type { Song, SongPrefs } from '../types';

export interface DisplayState {
  chordShift: number;
  capoShown: number;
  flats: boolean | null;
  shapeKey: string;
  soundingKey: string;
}

/** Work out how chords and capo are displayed from the song's capo and the user's transpose choices. */
export function displayState(song: Pick<Song, 'capo' | 'key'>, prefs: SongPrefs): DisplayState {
  const t = prefs.transpose ?? 0;
  let chordShift = t;
  let capoShown = song.capo;
  if (prefs.keepShapes) {
    chordShift = 0;
    capoShown = song.capo + t;
    // Capo can't go below 0: fall back to shifting chords
    if (capoShown < 0) {
      chordShift = capoShown;
      capoShown = 0;
    }
    if (capoShown > 11) {
      chordShift = capoShown - 12;
      capoShown = 0;
    }
  }
  if (prefs.concert) {
    chordShift += capoShown;
    capoShown = 0;
  }
  const shapeKey = song.key ? transposeKey(song.key, chordShift) : '';
  const soundingKey = song.key ? transposeKey(song.key, chordShift + capoShown) : '';
  return { chordShift, capoShown, flats: shapeKey ? keyPrefersFlats(shapeKey) : null, shapeKey, soundingKey };
}

export function SongView() {
  const { id } = useParams();
  const nav = useNavigate();
  const song = useLiveQuery(() => db.songs.get(id!), [id]);
  const settings = useSettings();
  const [prefs, setPrefs] = useState<SongPrefs>({});
  const [popup, setPopup] = useState<string | null>(null);
  const [scrolling, setScrolling] = useState(false);
  const loadedFor = useRef<string | null>(null);

  useEffect(() => {
    if (song && loadedFor.current !== song.id) {
      loadedFor.current = song.id;
      setPrefs(song.prefs ?? {});
      // Opening a song is not an edit, so updatedAt stays put.
      db.songs.update(song.id, { lastOpenedAt: Date.now() }).catch(() => {});
    }
  }, [song]);

  const savePrefs = useCallback(
    (p: SongPrefs) => {
      setPrefs(p);
      if (song) db.songs.update(song.id, { prefs: p });
    },
    [song],
  );

  const ds = useMemo(() => displayState(song ?? { capo: 0, key: '' }, prefs), [song, prefs]);
  const plan = useAcousticPlan(prefs.acoustic ? song : null, ds.chordShift + ds.capoShown);
  const display = useCallback(
    (c: string) => (plan ? plan.shape(c) : isChord(c) ? transposeChord(c, ds.chordShift, ds.flats) : c),
    [ds.chordShift, ds.flats, plan],
  );

  // Auto-scroll
  const speed = prefs.scrollSpeed ?? 3;
  useEffect(() => {
    if (!scrolling) return;
    let raf = 0;
    let last = performance.now();
    let acc = 0;
    let lock: { release: () => Promise<void> } | null = null;
    (navigator as Navigator & { wakeLock?: { request: (t: string) => Promise<{ release: () => Promise<void> }> } }).wakeLock
      ?.request('screen')
      .then((l) => (lock = l))
      .catch(() => {});
    const step = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      acc += dt * speed * 6;
      if (acc >= 1) {
        const px = Math.floor(acc);
        acc -= px;
        window.scrollBy(0, px);
        if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) {
          setScrolling(false);
          return;
        }
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      lock?.release().catch(() => {});
    };
  }, [scrolling, speed]);

  // Keyboard / pedal support: space toggles scroll, arrows transpose
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'INPUT' || popup) return;
      if (e.key === ' ') {
        e.preventDefault();
        setScrolling((s) => !s);
      }
    };
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, [popup]);

  if (song === undefined) return <div className="page muted">Loading…</div>;
  if (song === null || !song) {
    return (
      <div className="page">
        <p>Song not found.</p>
        <Link to="/">Back to library</Link>
      </div>
    );
  }

  const tuning = song.tuning || STANDARD_TUNING;
  const chords = chordsInSong(song.chordpro).filter(isChord).map(display);
  const uniqueChords = [...new Set(chords)];
  const t = prefs.transpose ?? 0;
  const fontScale = prefs.fontScale ?? 1;
  const voicingIdx = (c: string) => prefs.voicings?.[c] ?? 0;

  return (
    <div>
      <div className="toolbar">
        <div className="toolbar-inner">
          <button className="btn icon ghost" onClick={() => (history.length > 1 ? nav(-1) : nav('/'))} aria-label="Back">
            <Icon name="back" />
          </button>
          <div className="group" title="Transpose">
            <button className="btn icon" aria-label="Transpose down" onClick={() => savePrefs({ ...prefs, transpose: wrapSemis(t - 1) })}>
              <Icon name="minus" size={18} />
            </button>
            <span className="val" aria-label="Transpose amount">
              {t > 0 ? '+' + t : t}
            </span>
            <button className="btn icon" aria-label="Transpose up" onClick={() => savePrefs({ ...prefs, transpose: wrapSemis(t + 1) })}>
              <Icon name="plus" size={18} />
            </button>
          </div>
          <div className="group">
            <button className={'btn icon' + (scrolling ? ' on' : '')} aria-label={scrolling ? 'Pause auto-scroll' : 'Start auto-scroll'} onClick={() => setScrolling(!scrolling)}>
              <Icon name={scrolling ? 'pause' : 'play'} size={18} />
            </button>
            <input
              type="range"
              min={0.5}
              max={12}
              step={0.5}
              value={speed}
              aria-label="Scroll speed"
              onChange={(e) => savePrefs({ ...prefs, scrollSpeed: parseFloat(e.target.value) })}
            />
          </div>
          <div className="group" title="Font size">
            <button className="btn icon" aria-label="Smaller text" onClick={() => savePrefs({ ...prefs, fontScale: Math.max(0.6, +(fontScale - 0.1).toFixed(2)) })}>
              <span style={{ fontSize: 13, fontWeight: 700 }}>A</span>
            </button>
            <button className="btn icon" aria-label="Larger text" onClick={() => savePrefs({ ...prefs, fontScale: Math.min(2.4, +(fontScale + 0.1).toFixed(2)) })}>
              <span style={{ fontSize: 20, fontWeight: 700 }}>A</span>
            </button>
          </div>
          <button
            className={'btn icon' + (settings.showDiagramStrip ? ' on' : '')}
            aria-label="Show chord diagrams"
            onClick={() => saveSetting('showDiagramStrip', !settings.showDiagramStrip)}
          >
            <Icon name="chords" />
          </button>
        </div>
      </div>

      <div className="song-head">
        <div className="title-row">
          <h1>{song.title || 'Untitled'}</h1>
          <button className={'btn icon ghost' + (song.favorite ? ' on' : '')} aria-label={song.favorite ? 'Remove favorite' : 'Add favorite'} onClick={() => updateSong(song.id, { favorite: !song.favorite })}>
            <Icon name="star" fill={song.favorite} />
          </button>
          <Link className="btn icon ghost" to={`/song/${song.id}/edit`} aria-label="Edit song">
            <Icon name="edit" />
          </Link>
        </div>
        {song.artist && <div className="by">{song.artist}</div>}
        <div className="song-info">
          {plan ? (
            <span>
              Acoustic · Capo <b>{plan.capo || 'none'}</b>
              {ds.soundingKey && <> · sounds {ds.soundingKey}</>}
            </span>
          ) : ds.shapeKey && (
            <span>
              Key <b>{ds.shapeKey}</b>
              {ds.capoShown > 0 && ds.soundingKey !== ds.shapeKey && <> · sounds {ds.soundingKey}</>}
            </span>
          )}
          {plan ? null : ds.capoShown > 0 ? (
            <span>
              Capo <b>{ds.capoShown}</b>
            </span>
          ) : prefs.concert && song.capo ? (
            <span>No capo (concert pitch)</span>
          ) : null}
          {tuningName(tuning) !== 'Standard' && (
            <span>
              Tuning <b>{tuningName(tuning)}</b>
            </span>
          )}
          {song.tempo ? <span>{song.tempo} bpm</span> : null}
        </div>
        <div className="chips" style={{ marginTop: 10 }}>
          <button
            className={'chip' + (prefs.acoustic ? ' on' : '')}
            onClick={() => savePrefs({ ...prefs, acoustic: !prefs.acoustic })}
            title="Open-chord version with a capo suggestion, strumming pattern and demo playback"
          >
            Acoustic
          </button>
          <button
            className={'chip' + (prefs.keepShapes ? ' on' : '')}
            onClick={() => savePrefs({ ...prefs, keepShapes: !prefs.keepShapes })}
            title="When on, transposing moves the capo and keeps the same chord shapes"
          >
            Transpose with capo
          </button>
          {(song.capo > 0 || prefs.keepShapes) && (
            <button className={'chip' + (prefs.concert ? ' on' : '')} onClick={() => savePrefs({ ...prefs, concert: !prefs.concert })} title="Show chords as they sound, without a capo">
              Concert pitch
            </button>
          )}
          {(t !== 0 || prefs.concert || prefs.keepShapes) && (
            <button className="chip" onClick={() => savePrefs({ ...prefs, transpose: 0, concert: false, keepShapes: false })}>
              Reset
            </button>
          )}
          <button className="chip" onClick={() => download(new Blob([songToChordPro(song)], { type: 'text/plain' }), `${song.title || 'song'}.cho`)}>
            Export .cho
          </button>
        </div>
      </div>

      {plan && (
        <div className="song-head" style={{ paddingTop: 0 }}>
          <AcousticPanel song={song} plan={plan} tuning={tuning} />
        </div>
      )}

      {settings.showDiagramStrip && uniqueChords.length > 0 && (
        <div className="diagram-strip" aria-label="Chords in this song">
          {uniqueChords.map((c) => {
            const vs = voicingsFor(c, tuning);
            return (
              <button key={c} onClick={() => setPopup(c)} aria-label={`Show ${c}`}>
                <ChordDiagram name={c} voicing={vs[voicingIdx(c)] ?? vs[0] ?? null} width={78} lefty={settings.lefty} />
              </button>
            );
          })}
        </div>
      )}

      <ChordSheet chordpro={song.chordpro} display={display} onChordTap={setPopup} monoChords={settings.chordFont === 'mono'} fontScale={fontScale} />

      {popup && (
        <ChordPopup
          chord={popup}
          tuning={tuning}
          lefty={settings.lefty}
          initial={voicingIdx(popup)}
          onClose={() => setPopup(null)}
          onPick={(i) => savePrefs({ ...prefs, voicings: { ...(prefs.voicings ?? {}), [popup]: i } })}
        />
      )}
    </div>
  );
}
