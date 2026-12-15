/** Original file kept alongside an imported song (screenshot, PDF, text). Blob lives in the `files` table. */
export interface SourceFileRef {
  id: string;
  name: string;
  type: string;
  size: number;
  /** Order within the import (screenshots are stitched in this order). */
  order: number;
}

/** Per-song view preferences, remembered between visits. */
export interface SongPrefs {
  transpose?: number;
  /** When true, transposing moves the capo instead of changing chord shapes. */
  keepShapes?: boolean;
  /** Show chords at concert pitch (capo folded into the chords). */
  concert?: boolean;
  scrollSpeed?: number;
  fontScale?: number;
  /** Chosen voicing index per chord name. */
  voicings?: Record<string, number>;
  /** Show the acoustic version (simplified open chords with a suggested capo). */
  acoustic?: boolean;
}

export interface Song {
  id: string;
  title: string;
  artist: string;
  key: string;
  capo: number;
  /** Space-separated scientific pitch, low string first, e.g. "E2 A2 D3 G3 B3 E4". */
  tuning: string;
  tempo: number | null;
  tags: string[];
  favorite: boolean;
  sourceUrl: string;
  sourceFiles: SourceFileRef[];
  /** ChordPro body. Metadata (title, artist, key...) lives in the fields above and is added on export. */
  chordpro: string;
  createdAt: number;
  updatedAt: number;
  // Optional fields reserved for later steps (kept optional so old records stay valid).
  prefs?: SongPrefs;
  notes?: string;
  timeSignature?: string;
  lastOpenedAt?: number;
  /** Step 2: timed chord sheet from the listener ({ t: seconds, chord }). */
  timedChords?: { t: number; chord: string }[];
  /** Step 2: acoustic-mode settings (strum pattern, simplified chords, suggested capo). */
  acoustic?: Record<string, unknown>;
  /** Set when the song is in Recently deleted. */
  deletedAt?: number;
}

export interface ThemeColors {
  bg: string;
  surface: string;
  text: string;
  muted: string;
  chord: string;
  accent: string;
  border: string;
}

export interface Theme {
  id: string;
  name: string;
  colors: ThemeColors;
  fontFamily: string;
  fontSize: number;
  builtIn?: boolean;
  updatedAt?: number;
  /** Set when the theme has been deleted (kept so the delete can be undone). */
  deletedAt?: number;
}

export interface StoredFile {
  id: string;
  songId: string;
  name: string;
  type: string;
  blob: Blob;
}

export interface Settings {
  themeId: string;
  defaultTuning: string;
  /** Optional CORS proxy prefix for URL import, e.g. "https://my-proxy.example/?url=". */
  corsProxy: string;
  libraryView: 'list' | 'grid';
  librarySort: 'title' | 'artist' | 'recent' | 'added';
  chordFont: 'same' | 'mono';
  showDiagramStrip: boolean;
  lefty: boolean;
}
