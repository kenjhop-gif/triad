import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Review, type Original } from '../components/Review';
import { db, deleteSong, saveSong } from '../db';
import { chordProToPlainText, mapChords } from '../lib/chordpro';
import { isChord, keyPrefersFlats, transposeChord, transposeKey } from '../lib/music';
import { toast } from '../hooks';
import { displayState } from './SongView';

export function EditSong() {
  const { id } = useParams();
  const nav = useNavigate();
  const song = useLiveQuery(() => db.songs.get(id!), [id]);
  const [original, setOriginal] = useState<Original | null>(null);
  const [version, setVersion] = useState(0);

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
        } else text += await f.blob.text();
      }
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

  return (
    <div className="page wide">
      <h1>Edit song</h1>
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
        song={song}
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
