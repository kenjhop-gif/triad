import type { Theme } from '../types';

export const FONTS: { id: string; label: string; css: string }[] = [
  { id: 'system', label: 'System', css: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif" },
  { id: 'atkinson', label: 'Atkinson Hyperlegible', css: "'Atkinson Hyperlegible', system-ui, sans-serif" },
  { id: 'nunito', label: 'Nunito', css: "'Nunito', system-ui, sans-serif" },
  { id: 'merriweather', label: 'Merriweather (serif)', css: "'Merriweather', Georgia, serif" },
  { id: 'jetbrains', label: 'JetBrains Mono', css: "'JetBrains Mono', ui-monospace, monospace" },
  { id: 'georgia', label: 'Georgia', css: 'Georgia, serif' },
  { id: 'mono', label: 'System mono', css: 'ui-monospace, Menlo, Consolas, monospace' },
];

export function fontCss(id: string): string {
  return FONTS.find((f) => f.id === id)?.css ?? FONTS[0].css;
}

export const BUILTIN_THEMES: Theme[] = [
  {
    id: 'midnight',
    name: 'Midnight',
    builtIn: true,
    fontFamily: 'atkinson',
    fontSize: 18,
    colors: { bg: '#0f1115', surface: '#181b22', text: '#e8e6e3', muted: '#8a8f98', chord: '#ffb547', accent: '#ff8a3d', border: '#2a2e37' },
  },
  {
    id: 'stage',
    name: 'Stage (high contrast)',
    builtIn: true,
    fontFamily: 'atkinson',
    fontSize: 20,
    colors: { bg: '#000000', surface: '#111111', text: '#ffffff', muted: '#a0a0a0', chord: '#3df5ff', accent: '#ffe14d', border: '#333333' },
  },
  {
    id: 'forest',
    name: 'Forest',
    builtIn: true,
    fontFamily: 'nunito',
    fontSize: 18,
    colors: { bg: '#0e1a14', surface: '#15251d', text: '#e3efe6', muted: '#86a393', chord: '#9be36d', accent: '#5fd3a0', border: '#24392e' },
  },
  {
    id: 'ocean',
    name: 'Ocean',
    builtIn: true,
    fontFamily: 'system',
    fontSize: 18,
    colors: { bg: '#0b1524', surface: '#122036', text: '#e2ebf7', muted: '#8399b8', chord: '#7cc4ff', accent: '#4fa3ff', border: '#1f3352' },
  },
  {
    id: 'ember',
    name: 'Ember',
    builtIn: true,
    fontFamily: 'merriweather',
    fontSize: 18,
    colors: { bg: '#1a1110', surface: '#251917', text: '#f3e6df', muted: '#a88c80', chord: '#ff6b5a', accent: '#ffb38a', border: '#3a2723' },
  },
  {
    id: 'paper',
    name: 'Paper (light)',
    builtIn: true,
    fontFamily: 'merriweather',
    fontSize: 18,
    colors: { bg: '#faf7f0', surface: '#ffffff', text: '#1d1b16', muted: '#6d675a', chord: '#c2410c', accent: '#b45309', border: '#e4ddcc' },
  },
  {
    id: 'daylight',
    name: 'Daylight',
    builtIn: true,
    fontFamily: 'system',
    fontSize: 18,
    colors: { bg: '#ffffff', surface: '#f3f5f8', text: '#111827', muted: '#6b7280', chord: '#2563eb', accent: '#2563eb', border: '#e5e7eb' },
  },
];

export function applyTheme(theme: Theme) {
  const r = document.documentElement.style;
  const c = theme.colors;
  r.setProperty('--bg', c.bg);
  r.setProperty('--surface', c.surface);
  r.setProperty('--text', c.text);
  r.setProperty('--muted', c.muted);
  r.setProperty('--chord', c.chord);
  r.setProperty('--accent', c.accent);
  r.setProperty('--border', c.border);
  r.setProperty('--font', fontCss(theme.fontFamily));
  r.setProperty('--font-size', theme.fontSize + 'px');
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', c.bg);
  document.documentElement.style.colorScheme = isLight(c.bg) ? 'light' : 'dark';
}

export function isLight(hex: string): boolean {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex);
  if (!m) return false;
  const [r, g, b] = [m[1], m[2], m[3]].map((x) => parseInt(x, 16));
  return 0.299 * r + 0.587 * g + 0.114 * b > 150;
}
