import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { ChordDiagram } from '../components/ChordDiagram';
import { Review } from '../components/Review';
import { newSong, saveSong } from '../db';
import { toast, useSettings } from '../hooks';
import { voicingsFor } from '../lib/voicings';
import { ChordAnalyzer, type ListenResult } from '../lib/listen/analyzer';
import { decodeFile, keepAwake, startCapture, type Capture } from '../lib/listen/capture';
import { buildSheet, formatTime, timedListText } from '../lib/listen/sheet';
import { alignLyrics, getSpeechKey, transcribe, MAX_UPLOAD, type Word } from '../lib/listen/lyrics';
import type { Song } from '../types';

type Phase = 'idle' | 'listening' | 'analyzing';

interface Draft {
  song: Song;
  original: string;
  raw: string;
  files: { blob: Blob; name: string }[];
}

interface LiveState {
  chord: string | null;
  level: number;
  elapsed: number;
  history: { t: number; chord: string }[];
}

const EMPTY: LiveState = { chord: null, level: 0, elapsed: 0, history: [] };

function extFor(type: string) {
  if (type.includes('mp4')) return 'm4a';
  if (type.includes('ogg')) return 'ogg';
  return 'webm';
}

function Meter({ level }: { level: number }) {
  return (
    <div className="meter" aria-label="Input level">
      <div style={{ width: `${Math.round(level * 100)}%` }} />
    </div>
  );
}

export function ListenPage() {
  const nav = useNavigate();
  const settings = useSettings();
  const [phase, setPhase] = useState<Phase>('idle');
  const [live, setLive] = useState<LiveState>(EMPTY);
  const [keep, setKeep] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState('');
  const hasKey = !!getSpeechKey();
  const [lyrics, setLyrics] = useState(hasKey);
  const [draft, setDraft] = useState<Draft | null>(null);
  const analyzerRef = useRef<ChordAnalyzer | null>(null);
  const captureRef = useRef<Capture | null>(null);
  const releaseRef = useRef<() => void>(() => {});
  const fileInput = useRef<HTMLInputElement>(null);

  // Stop the mic if the page is left mid-listen
  useEffect(
    () => () => {
      captureRef.current?.stop();
      releaseRef.current();
    },
    [],
  );

  // Refresh the live display ~10× a second
  useEffect(() => {
    if (phase !== 'listening') return;
    const started = performance.now();
    const id = setInterval(() => {
      const a = analyzerRef.current;
      if (!a) return;
      const chord = a.live;
      setLive((s) => {
        const elapsed = (performance.now() - started) / 1000;
        const last = s.history[s.history.length - 1];
        const history = chord && chord !== last?.chord ? [...s.history.slice(-30), { t: elapsed, chord }] : s.history;
        return { chord, level: a.inputLevel, elapsed, history };
      });
    }, 100);
    return () => clearInterval(id);
  }, [phase]);

  /** Speech-to-text on the audio; on failure the chord-only sheet is still offered. */
  const getWords = async (audio: Blob | null, name: string): Promise<Word[] | null> => {
    const key = getSpeechKey();
    if (!lyrics || !key || !audio) return null;
    if (audio.size > MAX_UPLOAD) {
      setErr('The audio is over 25 MB, too big for lyrics. Here are the chords only.');
      return null;
    }
    setStatus('Writing down the lyrics…');
    try {
      const words = await transcribe(audio, name, key);
      if (!words.length) setErr('No sung words were recognized, so this sheet has chords only.');
      return words.length ? words : null;
    } catch (e) {
      setErr('Lyrics failed (' + (e instanceof Error ? e.message : String(e)) + '). Here are the chords only.');
      return null;
    }
  };

  const makeDraft = (r: ListenResult, files: Draft['files'], title = '', words: Word[] | null = null) => {
    const sheet = buildSheet(r);
    if (words) sheet.chordpro = alignLyrics(words, r.chords, r.duration);
    const heard = r.chords.filter((c) => c.chord !== 'N.C.');
    if (!heard.length) {
      setErr("No chords were heard. Turn the music up, bring the phone closer to the speaker, and try again.");
      return;
    }
    const song = newSong({
      title,
      key: r.key,
      tempo: r.bpm,
      tuning: settings.defaultTuning,
      tags: ['by ear'],
      chordpro: sheet.chordpro,
      timedChords: r.chords,
    });
    const header = `Heard ${formatTime(r.duration)} of audio${r.bpm ? `, about ${r.bpm} bpm` : ''}${r.key ? `, key of ${r.key}` : ''}.\n\n`;
    setDraft({ song, original: header + timedListText(r.chords), raw: sheet.text, files });
  };

  const start = async () => {
    setErr(null);
    setLive(EMPTY);
    try {
      let analyzer: ChordAnalyzer | null = null;
      const cap = await startCapture((s) => analyzer?.push(s), keep || (lyrics && hasKey));
      analyzer = new ChordAnalyzer(cap.sampleRate);
      analyzerRef.current = analyzer;
      captureRef.current = cap;
      releaseRef.current = await keepAwake();
      setPhase('listening');
    } catch (e) {
      setErr(
        e instanceof Error && e.name === 'NotAllowedError'
          ? 'Microphone access was denied. Allow it in your browser settings to use the listener.'
          : 'Could not start the microphone: ' + (e instanceof Error ? e.message : String(e)),
      );
    }
  };

  const stop = async (discard = false) => {
    const cap = captureRef.current;
    const a = analyzerRef.current;
    captureRef.current = null;
    releaseRef.current();
    setProgress(0);
    setStatus('Building the chord sheet…');
    setPhase('analyzing');
    const blob = cap ? await cap.stop() : null;
    if (discard || !a) {
      setPhase('idle');
      setLive(EMPTY);
      return;
    }
    // Let the "Building…" state paint before the final pass
    await new Promise((r) => setTimeout(r, 30));
    const result = a.finish();
    const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', '.');
    const name = `Listened ${stamp}.${blob ? extFor(blob.type) : 'webm'}`;
    const words = result.chords.some((c) => c.chord !== 'N.C.') ? await getWords(blob, name) : null;
    makeDraft(result, blob && keep ? [{ blob, name }] : [], '', words);
    setPhase('idle');
  };

  const analyzeFile = async (file: File) => {
    setErr(null);
    setStatus('Listening to the file…');
    setPhase('analyzing');
    setProgress(0);
    try {
      const { samples, sampleRate } = await decodeFile(file);
      const a = new ChordAnalyzer(sampleRate);
      const chunk = sampleRate * 4;
      for (let i = 0; i < samples.length; i += chunk) {
        a.push(samples.subarray(i, i + chunk));
        setProgress(Math.min(1, (i + chunk) / samples.length));
        await new Promise((r) => setTimeout(r, 0));
      }
      setStatus('Building the chord sheet…');
      const result = a.finish();
      const words = result.chords.some((c) => c.chord !== 'N.C.') ? await getWords(file, file.name) : null;
      makeDraft(result, keep ? [{ blob: file, name: file.name }] : [], file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '), words);
    } catch (e) {
      setErr("Couldn't read that audio file" + (e instanceof Error && e.message ? `: ${e.message}` : '.'));
    } finally {
      setPhase('idle');
    }
  };

  const voicing = useMemo(() => (live.chord ? (voicingsFor(live.chord, settings.defaultTuning, 1)[0] ?? null) : null), [live.chord, settings.defaultTuning]);

  if (draft) {
    return (
      <div className="page wide">
        <h1>Review chords</h1>
        <p className="muted" style={{ marginTop: -6 }}>
          Chords picked out by ear. Check them against the song (full band mixes usually need a few fixes), add a title, then save.
        </p>
        {err && (
          <div className="notice warn" style={{ marginBottom: 12 }}>
            {err}
          </div>
        )}
        <Review
          song={draft.song}
          original={{ images: [], text: draft.original }}
          rawText={draft.raw}
          saveLabel="Save to library"
          onCancel={() => {
            setDraft(null);
            setErr(null);
          }}
          onSave={async (song) => {
            await saveSong(song, draft.files);
            setDraft(null);
            toast('Saved');
            nav(`/song/${song.id}`, { replace: true });
          }}
        />
      </div>
    );
  }

  const recent = live.history.slice(-8).reverse();

  return (
    <div className="page listen">
      <h1>Listen</h1>
      {phase === 'idle' && (
        <div className="stack">
          <p className="muted" style={{ marginTop: 0 }}>
            Play a song on another device and hold this phone near the speaker. Chords appear as they're heard; press Stop to get the full chord sheet.
          </p>
          <button className="btn primary big-mic" onClick={start}>
            <Icon name="mic" size={30} />
            Start listening
          </button>
          <label className="row small">
            <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
            Keep the audio with the song (needed later for lyrics from audio)
          </label>
          {hasKey ? (
            <label className="row small">
              <input type="checkbox" checked={lyrics} onChange={(e) => setLyrics(e.target.checked)} />
              Write down the lyrics too (sends the audio to OpenAI speech-to-text)
            </label>
          ) : (
            <p className="muted small" style={{ margin: 0 }}>
              Want lyrics too? Add an OpenAI key in <Link to="/settings">Settings</Link>.
            </p>
          )}
          <div className="row">
            <span className="muted small">Have the song as a file?</span>
            <button className="btn" onClick={() => fileInput.current?.click()}>
              <Icon name="import" /> Analyze an audio file
            </button>
            <input
              ref={fileInput}
              type="file"
              hidden
              accept="audio/*,video/mp4,.mp3,.m4a,.wav,.ogg,.flac,.aac,.webm"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) analyzeFile(f);
                e.target.value = '';
              }}
            />
          </div>
          <p className="muted small">Works best on clean recordings (solo guitar, acoustic, piano and voice). Everything runs on this device.</p>
        </div>
      )}

      {phase === 'listening' && (
        <div className="stack live">
          <div className="row">
            <span className="rec-dot" aria-hidden="true" />
            <span className="mono">{formatTime(live.elapsed)}</span>
            <div className="spacer" />
            <Meter level={live.level} />
          </div>
          <div className="live-chord" aria-live="polite">
            <div className="name">{live.chord ?? '…'}</div>
            {voicing && <ChordDiagram voicing={voicing} width={140} lefty={settings.lefty} />}
          </div>
          {live.level < 0.02 && <p className="muted small center">Not hearing much. Turn the music up or move closer.</p>}
          <div className="chips history">
            {recent.map((h, i) => (
              <span className={'chip' + (i === 0 ? ' on' : '')} key={h.t}>
                <span className="muted small">{formatTime(h.t)}</span> {h.chord}
              </span>
            ))}
          </div>
          <div className="row" style={{ justifyContent: 'center' }}>
            <button className="btn" onClick={() => stop(true)}>
              Discard
            </button>
            <button className="btn primary" onClick={() => stop()}>
              Stop and make chord sheet
            </button>
          </div>
        </div>
      )}

      {phase === 'analyzing' && (
        <div className="card stack">
          <div>{status}</div>
          <div className="progress">
            <div style={{ width: `${Math.max(3, progress * 100)}%` }} />
          </div>
        </div>
      )}

      {err && (
        <div className="notice warn" style={{ marginTop: 12 }}>
          {err}
        </div>
      )}
    </div>
  );
}
