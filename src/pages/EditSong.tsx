import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Review, type Original } from '../components/Review';
import { db, deleteSong, saveSong } from '../db';
import { chordProToPlainText, mapChords } from '../lib/chordpro';
import { isChord, keyPrefersFlats, transposeChord, transposeKey } from '../lib/music';
import { toast } from '../hooks';
import { alignLyrics, getSpeechKey, transcribe } from '../lib/listen/lyrics';
import { timedListText } from '../lib/listen/sheet';
import type { StoredFile } from '../types';
import { displayState } from './SongView';

export function EditSong() {
  const { id } = useParams();
  const nav = useNavigate();
  const song = useLiveQuery(() => db.songs.get(id!), [id]);
  const [original, setOriginal] = useState<Original | null>(null);
  const [version, setVersion] = useState(0);
  const audioRef = useRef<StoredFile | null>(null);
  const [override, setOverride] = useState<string | null>(null);
  const [lyricsBusy, setLyricsBusy] = useState(false);

  useEffect(() => {
    if (!song) return;
    let cancelled = false;
    (async () => {
      const files = (await db.files.where('songId').equals(song.id).toArray()).sort(
        (a, b) => (song.sourceFiles.find((f) => f.id === a.id)?.order ?? 0) - (song.sourceFiles.find((f) => f.id === b.id)?.order ?? 0),
      );
      const images: Blob[] = [];
      let text = '';
      for (const f of files) {
        if (f.type.startsWith('image/')) images.push(f.blob);
        else if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
          const { renderPdfPages } = await import('../lib/pdf');
          images.push(...(await renderPdfPages(f.blob)));
        } else if (/^(audio|video)\//.test(f.type) || /\.(webm|m4a|mp3|wav|ogg|flac|aac)$/i.test(f.name)) {
          if (!audioRef.current) audioRef.current = f;
        } else text += await f.blob.text();
      }
      if (!text && song.timedChords?.length) text = timedListText(song.timedChords);
      if (!cancelled) setOriginal({ images, text });
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [song?.id]);

  if (song === undefined || !original) return <div className="page muted">Loading…</div>;
  if (!song) return <div className="page">Song not found.</div>;

  const ds = displayState(song, song.prefs ?? {});
  const canBake = ds.chordShift !== 0 || ds.capoShown !== song.capo;

  const bake = async () => {
    const chordpro = mapChords(song.chordpro, (c) => (isChord(c) ? transposeChord(c, ds.chordShift, ds.flats ?? keyPrefersFlats(song.key)) : c));
    await db.songs.update(song.id, {
      chordpro,
      key: song.key ? transposeKey(song.key, ds.chordShift) : '',
      capo: ds.capoShown,
      prefs: { ...(song.prefs ?? {}), transpose: 0, concert: false, keepShapes: false },
      updatedAt: Date.now(),
    });
    setVersion((v) => v + 1);
    toast('Transpose saved into the song');
  };

  const canLyrics = !!(song.timedChords?.length && audioRef.current);
  const addLyrics = async () => {
    const key = getSpeechKey();
    const audio = audioRef.current;
    if (!audio || !song.timedChords) return;
    if (!key) {
      toast('Add an OpenAI key in Settings first');
      return;
    }
    setLyricsBusy(true);
    try {
      const words = await transcribe(audio.blob, audio.name, key);
      if (!words.length) {
        toast('No sung words were recognized');
        return;
      }
      const tc = song.timedChords;
      const duration = Math.max(words[words.length - 1].end, (tc[tc.length - 1]?.t ?? 0) + 4);
      setOverride(alignLyrics(words, tc, duration));
      setVersion((v) => v + 1);
      toast('Lyrics added. Check them, then save.');
    } catch (e) {
      toast('Lyrics failed: ' + (e instanceof Error ? e.message : String(e)));
    } finally {
      setLyricsBusy(false);
    }
  };

  return (
    <div className="page wide">
      <h1>Edit song</h1>
      {canLyrics && (
        <div className="notice row" style={{ marginBottom: 12 }}>
          <span>This song was added by listening and has its audio.</span>
          <button className="btn" onClick={addLyrics} disabled={lyricsBusy}>
            <Icon name="mic" /> {lyricsBusy ? 'Writing down lyrics…' : override ? 'Redo lyrics from audio' : 'Add lyrics from audio'}
          </button>
        </div>
      )}
      {canBake && (
        <div className="notice" style={{ marginBottom: 12 }}>
          This song is being shown transposed ({ds.chordShift > 0 ? '+' : ''}
          {ds.chordShift}, capo {ds.capoShown}).{' '}
          <button className="btn" onClick={bake} style={{ marginLeft: 8 }}>
            Save transposed chords
          </button>
        </div>
      )}
      <Review
        key={song.id + ':' + version}
        song={override ? { ...song, chordpro: override } : song}
        original={original}
        rawText={original.text && !original.images.length ? original.text : chordProToPlainText(song.chordpro)}
        saveLabel="Save changes"
        onCancel={() => nav(-1)}
        onSave={async (s) => {
          await saveSong(s);
          toast('Saved');
          nav(`/song/${s.id}`, { replace: true });
        }}
        extraActions={
          <button
            className="btn danger"
            onClick={async () => {
              if (confirm(`Delete "${song.title}"? You can restore it from Settings → Recently deleted.`)) {
                await deleteSong(song.id);
                toast('Deleted');
                nav('/', { replace: true });
              }
            }}
          >
            <Icon name="trash" /> Delete
          </button>
        }
      />
    </div>
  );
}

import { Icon } from '../components/Icon';
