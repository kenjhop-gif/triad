# Triad

A personal guitar songbook. Installable web app (PWA), phone-first, works offline once a song is saved. Everything is stored on the device (IndexedDB). Optional sync keeps several devices in step through a private GitHub repo you own; nothing is uploaded unless you turn it on.

## Step 1 features

- **Library**: list/grid, search (title, artist, tags, lyrics), favorites, artist and tag filters, sort.
- **Import**: PDF (text PDFs read directly, scanned pages OCR'd), multiple screenshots per song (OCR on device, stitched in order, overlapping lines and phone status bar removed), paste, link (falls back to paste when a site blocks it), ChordPro/text files (several at once for bulk import).
- **Review before save**: original next to the parsed song, editable ChordPro and plain-text views, unrecognized chords flagged with one-tap fixes.
- **Song view**: chords over lyrics in one uniform style, sticky toolbar with transpose, auto-scroll with speed, font size, chord diagram strip; tap any chord for its diagram and alternate voicings.
- **Transpose with capo awareness**: transpose the chords, or keep the shapes and move the capo, or show concert pitch.
- **Chord diagrams** for any chord name, including slash chords, extensions and alternate tunings (curated open shapes plus a fretboard search).
- **Tuner**: mic-based, standard and alternate tunings, needle and cents, reference tones, A4 calibration.
- **Settings**: preset and custom themes, app-wide font picker, default tuning, backup/export (.zip with `library.json` plus one `.cho` per song and optional originals; or JSON), restore.

## Sync across devices

Settings → Sync connects a device to a **private** GitHub repo with a fine-grained access token (Contents: Read and write on that one repo). The token is stored only on the device, never in this repo. The app stays local-first: everything works offline and syncs when back online, after changes, when the app is reopened, and every few minutes.

The repo holds one file per record: `songs/<id>.json`, `themes/<id>.json`, `settings/<key>.json`, and (optionally) `files/<songId>/<fileId>` for original PDFs and screenshots. Each sync is one commit, so the history keeps every version.

One device can never overwrite or delete another's work:

- Commits are fast-forward only. If another device pushed first, the sync starts over on top of its commit.
- Changes are merged field by field against the last common version. If two devices changed the same song text (or theme colors), **both versions are kept**; the older one is saved as "… (conflict copy)".
- Deleting a song or theme moves it to **Recently deleted** (Settings), which syncs like an edit and can be restored on any device. A delete never hides an edit made on another device.
- "Delete forever" removes the repo copy only if no other device changed it since; otherwise the edit wins and the song comes back.
- A newly connected device only adds; it never deletes anything.

Code: `src/lib/sync/` (`engine.ts` merge logic, `github.ts` API client, `index.ts` scheduling and status), tests in `engine.test.ts`.

## Step 2 features

- **Listener** (Listen tab, also linked from Import): play a song on another device and hold the phone near the speaker. Chords show live with a diagram and a running history; Stop builds a timed chord sheet laid out in bars (tempo and key estimated), which goes through the same review screen before saving. You can also analyze an audio file instead of the mic. The audio can be kept with the song (needed later for lyrics from audio). All analysis runs on the device: harmonic chord templates over a peak-picked chroma, Viterbi smoothing, bass-note slash chords, onset autocorrelation for tempo (`src/lib/listen/`).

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
