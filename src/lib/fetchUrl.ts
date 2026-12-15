// Fetch a song page by URL. Many sites block cross-origin requests; callers fall back to paste.

export class FetchBlockedError extends Error {}

export async function fetchSongText(url: string, corsProxy: string): Promise<string> {
  const attempts: string[] = [url];
  if (corsProxy.trim()) attempts.push(corsProxy.includes('{url}') ? corsProxy.replace('{url}', encodeURIComponent(url)) : corsProxy + encodeURIComponent(url));
  let lastErr: unknown = null;
  for (const u of attempts) {
    try {
      const res = await fetch(u, { credentials: 'omit' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const type = res.headers.get('content-type') ?? '';
      const body = await res.text();
      const text = type.includes('html') || /^\s*</.test(body) ? htmlToSongText(body) : body;
      if (text.trim().length < 20) throw new Error('No song text found on that page');
      return text;
    } catch (e) {
      lastErr = e;
    }
  }
  throw new FetchBlockedError(lastErr instanceof Error ? lastErr.message : 'Request blocked');
}

/** Pull the most song-like text out of an HTML page. */
export function htmlToSongText(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  // Embedded JSON with tab-site markup ([ch]..[/ch])
  for (const el of Array.from(doc.querySelectorAll('[data-content]'))) {
    const raw = el.getAttribute('data-content') ?? '';
    const m = findMarkupString(raw);
    if (m) return m;
  }
  for (const s of Array.from(doc.querySelectorAll('script'))) {
    const m = findMarkupString(s.textContent ?? '');
    if (m) return m;
  }
  const pres = Array.from(doc.querySelectorAll('pre'));
  if (pres.length) {
    const best = pres.sort((a, b) => (b.textContent?.length ?? 0) - (a.textContent?.length ?? 0))[0];
    const title = doc.querySelector('h1')?.textContent?.trim();
    return (title ? title + '\n\n' : '') + (best.textContent ?? '');
  }
  doc.querySelectorAll('script,style,nav,header,footer,noscript').forEach((e) => e.remove());
  return (doc.body?.innerText || doc.body?.textContent || '').replace(/\n{3,}/g, '\n\n');
}

function findMarkupString(raw: string): string | null {
  if (!raw.includes('[ch]')) return null;
  try {
    const json = JSON.parse(raw);
    let found: string | null = null;
    const walk = (v: unknown) => {
      if (found) return;
      if (typeof v === 'string' && v.includes('[ch]')) found = v;
      else if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x);
    };
    walk(json);
    if (found) return (found as string).replace(/\r\n/g, '\n');
  } catch {
    const m = /"content"\s*:\s*"((?:[^"\\]|\\.)*\[ch\](?:[^"\\]|\\.)*)"/.exec(raw);
    if (m) {
      try {
        return JSON.parse(`"${m[1]}"`);
      } catch {
        return null;
      }
    }
  }
  return null;
}
