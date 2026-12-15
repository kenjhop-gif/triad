import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Review, type Original } from '../components/Review';
import { Icon } from '../components/Icon';
import { newSong, saveSong } from '../db';
import { convertToChordPro } from '../lib/convert';
import { FetchBlockedError, fetchSongText } from '../lib/fetchUrl';
import { useOnline, useSettings, toast } from '../hooks';
import type { Song } from '../types';

type Mode = 'files' | 'paste' | 'url';

interface Draft {
  song: Song;
  original: Original;
  raw: string;
  files: { blob: Blob; name: string }[];
}

const TEXT_EXT = /\.(cho|chopro|chordpro|pro|crd|txt|chord)$/i;

function Thumbs({ images, onChange }: { images: File[]; onChange: (f: File[]) => void }) {
  const urls = useMemo(() => images.map((f) => URL.createObjectURL(f)), [images]);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);
  const move = (i: number, d: number) => {
    const a = [...images];
    const j = i + d;
    if (j < 0 || j >= a.length) return;
    [a[i], a[j]] = [a[j], a[i]];
    onChange(a);
  };
  return (
    <div className="thumbs">
      {images.map((f, i) => (
        <div className="thumb" key={urls[i]}>
          <img src={urls[i]} alt={f.name} />
          <span className="n">{i + 1}</span>
          <div className="ctl">
            <button onClick={() => move(i, -1)} aria-label="Move earlier" disabled={i === 0}>
              <Icon name="left" size={18} />
            </button>
            <button onClick={() => onChange(images.filter((_, k) => k !== i))} aria-label="Remove">
              <Icon name="trash" size={18} />
            </button>
            <button onClick={() => move(i, 1)} aria-label="Move later" disabled={i === images.length - 1}>
              <Icon name="right" size={18} />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

export function ImportPage() {
  const nav = useNavigate();
  const settings = useSettings();
  const online = useOnline();
  const [mode, setMode] = useState<Mode>('files');
  const [images, setImages] = useState<File[]>([]);
  const [paste, setPaste] = useState('');
  const [url, setUrl] = useState('');
  const [pendingUrl, setPendingUrl] = useState('');
  const [busy, setBusy] = useState<{ msg: string; pct: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [over, setOver] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  // Paste screenshots straight from the clipboard (desktop)
  useEffect(() => {
    const h = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
      if (files.length) {
        e.preventDefault();
        setMode('files');
        setImages((x) => [...x, ...files]);
      }
    };
    addEventListener('paste', h);
    return () => removeEventListener('paste', h);
  }, []);

  const makeDraft = (raw: string, original: Original, files: Draft['files'], extra: Partial<Song> = {}) => {
    const r = convertToChordPro(raw);
    const m = r.meta;
    const song = newSong({
      key: m.key ?? '',
      capo: m.capo ?? 0,
      tempo: m.tempo ?? null,
      tuning: m.tuning || settings.defaultTuning,
      tags: m.tags ?? [],
      sourceUrl: m.sourceUrl ?? '',
      chordpro: r.chordpro,
      ...extra,
      title: (m.title || extra.title || '').replace(/\s+/g, ' ').trim(),
      artist: (m.artist ?? '').replace(/\s+/g, ' ').trim(),
    });
    setDraft({ song, original, raw, files });
  };

  const handleFiles = async (list: FileList | File[]) => {
    setError(null);
    const files = [...list];
    const imgs = files.filter((f) => f.type.startsWith('image/'));
    const pdfs = files.filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    const texts = files.filter((f) => TEXT_EXT.test(f.name) || f.type.startsWith('text/'));
    if (imgs.length) {
      setImages((x) => [...x, ...imgs]);
      return;
    }
    if (pdfs.length) {
      const pdf = pdfs[0];
      setBusy({ msg: 'Opening PDF…', pct: 0 });
      try {
        const { extractPdf } = await import('../lib/pdf');
        const res = await extractPdf(pdf, (msg) => setBusy({ msg, pct: 0 }));
        makeDraft(res.text, { images: res.pageImages, text: res.text }, [{ blob: pdf, name: pdf.name }]);
        if (res.usedOcr) toast('Scanned PDF: read with OCR. Please check the chords.');
      } catch (e) {
        setError('Could not read that PDF: ' + (e instanceof Error ? e.message : String(e)));
      } finally {
        setBusy(null);
      }
      return;
    }
    if (texts.length === 1) {
      const t = await texts[0].text();
      makeDraft(t, { images: [], text: t }, [{ blob: texts[0], name: texts[0].name }], { title: texts[0].name.replace(/\.[^.]+$/, '') });
      return;
    }
    if (texts.length > 1) {
      // Bulk import of ChordPro/text files, straight into the library
      let n = 0;
      for (const f of texts) {
        const t = await f.text();
        const r = convertToChordPro(t);
        const m = r.meta;
        await saveSong(
          newSong({
            title: m.title || f.name.replace(/\.[^.]+$/, ''),
            artist: m.artist ?? '',
            key: m.key ?? '',
            capo: m.capo ?? 0,
            tempo: m.tempo ?? null,
            tuning: m.tuning || settings.defaultTuning,
            tags: m.tags ?? [],
            chordpro: r.chordpro,
          }),
          [{ blob: f, name: f.name }],
        );
        n++;
      }
      toast(`Imported ${n} songs`);
      nav('/');
      return;
    }
    setError("That file type isn't supported. Use a PDF, images, or ChordPro/text files.");
  };

  const runOcr = async () => {
    if (!images.length) return;
    setError(null);
    setBusy({ msg: 'Loading OCR engine (first time can take a moment)…', pct: 0 });
    try {
      const { ocrImages } = await import('../lib/ocr');
      const text = await ocrImages(images, (i, p) => setBusy({ msg: `Reading screenshot ${i + 1} of ${images.length}…`, pct: ((i + p) / images.length) * 100 }));
      makeDraft(text, { images, text }, images.map((f) => ({ blob: f, name: f.name })));
    } catch (e) {
      setError('OCR failed: ' + (e instanceof Error ? e.message : String(e)) + (online ? '' : ' (The OCR engine downloads once on first use; connect to the internet and try again.)'));
    } finally {
      setBusy(null);
    }
  };

  const fetchUrl = async () => {
    const u = url.trim();
    if (!u) return;
    setError(null);
    setBusy({ msg: 'Fetching page…', pct: 0 });
    try {
      const text = await fetchSongText(u, settings.corsProxy);
      makeDraft(text, { images: [], text }, [], { sourceUrl: u });
    } catch (e) {
      setPendingUrl(u);
      setMode('paste');
      setError(
        (e instanceof FetchBlockedError ? "That site doesn't allow apps to fetch its pages" : 'Fetch failed') +
          '. Open the page, select and copy the chords, then paste them below. The link will be saved with the song.',
      );
    } finally {
      setBusy(null);
    }
  };

  const convertPaste = () => {
    if (!paste.trim()) return;
    makeDraft(paste, { images: [], text: paste }, [], { sourceUrl: pendingUrl });
  };

  if (draft) {
    return (
      <div className="page wide">
        <h1>Review import</h1>
        <p className="muted" style={{ marginTop: -6 }}>
          Compare with the original, fix any misread chords or lines, then save.
        </p>
        <Review
          song={draft.song}
          original={draft.original}
          rawText={draft.raw}
          saveLabel="Save to library"
          onCancel={() => setDraft(null)}
          onSave={async (song) => {
            await saveSong(song, draft.files);
            setImages([]);
            setPaste('');
            setUrl('');
            setPendingUrl('');
            toast('Saved');
            nav(`/song/${song.id}`, { replace: true });
          }}
        />
      </div>
    );
  }

  return (
    <div className="page">
      <h1>Import a song</h1>
      <div className="tabs" role="tablist">
        {(
          [
            ['files', 'PDF / Screenshots'],
            ['paste', 'Paste'],
            ['url', 'Link'],
          ] as [Mode, string][]
        ).map(([m, l]) => (
          <button key={m} role="tab" aria-selected={mode === m} className={mode === m ? 'on' : ''} onClick={() => setMode(m)}>
            {l}
          </button>
        ))}
      </div>

      <Link to="/listen" className="notice row" style={{ marginBottom: 12, textDecoration: 'none', color: 'inherit', flexWrap: 'nowrap' }}>
        <Icon name="ear" />
        <span>
          <b>Add by listening.</b> <span className="muted">Play the song and let the mic pick out the chords.</span>
        </span>
      </Link>

      {error && (
        <div className="notice warn" style={{ marginBottom: 12 }}>
          {error}
        </div>
      )}

      {busy && (
        <div className="card stack" style={{ marginBottom: 12 }}>
          <div>{busy.msg}</div>
          <div className="progress">
            <div style={{ width: `${Math.max(3, busy.pct)}%` }} />
          </div>
        </div>
      )}

      {mode === 'files' && (
        <div className="stack">
          <div
            className={'dropzone' + (over ? ' over' : '')}
            onClick={() => fileInput.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setOver(false);
              handleFiles(e.dataTransfer.files);
            }}
            role="button"
            tabIndex={0}
          >
            <Icon name="import" size={32} />
            <p style={{ margin: '8px 0 4px', fontWeight: 700 }}>Choose or drop files</p>
            <p className="muted small" style={{ margin: 0 }}>
              A PDF, several screenshots of one song (in order), or ChordPro/text files
            </p>
            <input
              ref={fileInput}
              type="file"
              multiple
              hidden
              accept="image/*,application/pdf,.pdf,.cho,.chopro,.chordpro,.pro,.crd,.txt,text/plain"
              onChange={(e) => {
                if (e.target.files) handleFiles(e.target.files);
                e.target.value = '';
              }}
            />
          </div>
          {images.length > 0 && (
            <>
              <p className="muted small" style={{ margin: 0 }}>
                {images.length} screenshot{images.length > 1 ? 's' : ''}. Put them in song order; they'll be stitched into one song and overlapping lines removed.
              </p>
              <Thumbs images={images} onChange={setImages} />
              <div className="row">
                <button className="btn" onClick={() => fileInput.current?.click()}>
                  <Icon name="plus" /> Add more
                </button>
                <div className="spacer" />
                <button className="btn primary" onClick={runOcr} disabled={!!busy}>
                  Read {images.length > 1 ? 'screenshots' : 'screenshot'}
                </button>
              </div>
            </>
          )}
          <p className="muted small">OCR runs on this device; nothing is uploaded.</p>
        </div>
      )}

      {mode === 'paste' && (
        <div className="stack">
          {pendingUrl && (
            <div className="row small">
              <span className="muted">From:</span>
              <a href={pendingUrl} target="_blank" rel="noreferrer">
                {pendingUrl}
              </a>
            </div>
          )}
          <textarea
            className="editor"
            style={{ minHeight: '45vh' }}
            placeholder={'Paste chords and lyrics here.\n\nChords-above-lyrics, ChordPro, or tab-site text all work:\n\nG         C\nHello my friend'}
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
            aria-label="Pasted song text"
          />
          <div className="row">
            <button
              className="btn"
              onClick={async () => {
                try {
                  setPaste(await navigator.clipboard.readText());
                } catch {
                  toast('Clipboard access was blocked; long-press the box and choose Paste.');
                }
              }}
            >
              Paste from clipboard
            </button>
            <div className="spacer" />
            <button className="btn primary" onClick={convertPaste} disabled={!paste.trim()}>
              Continue
            </button>
          </div>
        </div>
      )}

      {mode === 'url' && (
        <div className="stack">
          <input type="url" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Song page link" onKeyDown={(e) => e.key === 'Enter' && fetchUrl()} />
          <div className="row">
            <div className="spacer" />
            <button className="btn primary" onClick={fetchUrl} disabled={!url.trim() || !!busy || !online}>
              Fetch
            </button>
          </div>
          <p className="muted small">
            Many chord sites block apps from reading their pages, and subscriber-only tabs need you to be signed in. If the fetch is blocked, {''}
            you'll be switched to Paste with the link remembered. You can also set a CORS proxy in Settings.
          </p>
        </div>
      )}
    </div>
  );
}
