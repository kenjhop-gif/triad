# Triad

A personal guitar songbook. Installable web app (PWA), phone-first, works offline once a song is saved. Everything is stored on the device (IndexedDB); nothing is uploaded.

## Step 1 features

- **Library**: list/grid, search (title, artist, tags, lyrics), favorites, artist and tag filters, sort.
- **Import**: PDF (text PDFs read directly, scanned pages OCR'd), multiple screenshots per song (OCR on device, stitched in order, overlapping lines and phone status bar removed), paste, link (falls back to paste when a site blocks it), ChordPro/text files (several at once for bulk import).
- **Review before save**: original next to the parsed song, editable ChordPro and plain-text views, unrecognized chords flagged with one-tap fixes.
- **Song view**: chords over lyrics in one uniform style, sticky toolbar with transpose, auto-scroll with speed, font size, chord diagram strip; tap any chord for its diagram and alternate voicings.
- **Transpose with capo awareness**: transpose the chords, or keep the shapes and move the capo, or show concert pitch.
- **Chord diagrams** for any chord name, including slash chords, extensions and alternate tunings (curated open shapes plus a fretboard search).
- **Tuner**: mic-based, standard and alternate tunings, needle and cents, reference tones, A4 calibration.
- **Settings**: preset and custom themes, app-wide font picker, default tuning, backup/export (.zip with `library.json` plus one `.cho` per song and optional originals; or JSON), restore.

## Develop

```sh
npm install
npm run dev      # http://localhost:5173
npm test         # unit tests (parser, transpose, voicings, OCR stitching, tuner)
npm run build    # production build in dist/
```

`npm run dev`/`build` copy the Tesseract OCR engine and English language data into `public/ocr/` so OCR works offline (cached by the service worker on first use).

The app name lives in `src/brand.ts`.

## Data model

`Song { id, title, artist, key, capo, tuning, tempo, tags[], favorite, sourceUrl, sourceFiles[], chordpro, createdAt, updatedAt }` plus optional fields reserved for step 2 (`timedChords`, `acoustic`, per-song view `prefs`). Original files are kept in a separate `files` table. `Theme { id, name, colors, fontFamily, fontSize }`.

ChordPro is the internal format; the `chordpro` field holds the body and metadata is added on export.

## Deploy

`.github/workflows/deploy.yml` tests, builds and publishes to GitHub Pages on every push to `main`.
