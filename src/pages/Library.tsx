import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { db, saveSetting } from '../db';
import { Icon } from '../components/Icon';
import { useOnline, useSettings } from '../hooks';
import type { Song } from '../types';
import { APP_NAME } from '../brand';

function matches(song: Song, q: string) {
  if (!q) return true;
  const hay = `${song.title}\n${song.artist}\n${song.tags.join(' ')}`.toLowerCase();
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.every((t) => hay.includes(t))) return true;
  // fall back to lyrics search
  const lyrics = song.chordpro.replace(/\[[^\]]*\]|\{[^}]*\}/g, '').toLowerCase();
  return lyrics.includes(q.toLowerCase());
}

export function Library() {
  const songs = useLiveQuery(() => db.songs.filter((s) => !s.deletedAt).toArray(), []);
  const settings = useSettings();
  const online = useOnline();
  const [q, setQ] = useState('');
  const [favOnly, setFavOnly] = useState(false);
  const [artist, setArtist] = useState('');
  const [tag, setTag] = useState('');

  const artists = useMemo(() => [...new Set((songs ?? []).map((s) => s.artist).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [songs]);
  const tags = useMemo(() => [...new Set((songs ?? []).flatMap((s) => s.tags))].sort((a, b) => a.localeCompare(b)), [songs]);

  const list = useMemo(() => {
    const filtered = (songs ?? []).filter(
      (s) => (!favOnly || s.favorite) && (!artist || s.artist === artist) && (!tag || s.tags.includes(tag)) && matches(s, q.trim()),
    );
    const sort = settings.librarySort;
    return filtered.sort((a, b) => {
      if (sort === 'artist') return (a.artist || '~').localeCompare(b.artist || '~') || a.title.localeCompare(b.title);
      if (sort === 'recent') return (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0);
      if (sort === 'added') return b.createdAt - a.createdAt;
      return a.title.localeCompare(b.title);
    });
  }, [songs, favOnly, artist, tag, q, settings.librarySort]);

  const grid = settings.libraryView === 'grid';

  return (
    <div className="page">
      <div className="row">
        <h1 style={{ margin: 0 }}>{APP_NAME}</h1>
        {!online && <span className="offline-pill">● offline</span>}
        <div className="spacer" />
        <button className="btn icon" aria-label={grid ? 'List view' : 'Grid view'} onClick={() => saveSetting('libraryView', grid ? 'list' : 'grid')}>
          <Icon name={grid ? 'list' : 'grid'} />
        </button>
        <Link className="btn primary" to="/import">
          <Icon name="plus" /> Add song
        </Link>
      </div>
      <div style={{ margin: '14px 0 10px', position: 'relative' }}>
        <input type="search" placeholder="Search title, artist, tag or lyrics" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search songs" />
      </div>
      <div className="chips" style={{ marginBottom: 8 }}>
        <button className={'chip' + (favOnly ? ' on' : '')} onClick={() => setFavOnly(!favOnly)}>
          <Icon name="star" size={14} fill={favOnly} /> Favorites
        </button>
        {artists.length > 0 && (
          <select value={artist} onChange={(e) => setArtist(e.target.value)} style={{ width: 'auto', minHeight: 34, padding: '4px 10px', borderRadius: 999 }} aria-label="Filter by artist">
            <option value="">All artists</option>
            {artists.map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
        )}
        <select
          value={settings.librarySort}
          onChange={(e) => saveSetting('librarySort', e.target.value as never)}
          style={{ width: 'auto', minHeight: 34, padding: '4px 10px', borderRadius: 999 }}
          aria-label="Sort"
        >
          <option value="title">Sort: title</option>
          <option value="artist">Sort: artist</option>
          <option value="recent">Sort: recently played</option>
          <option value="added">Sort: recently added</option>
        </select>
      </div>
      {tags.length > 0 && (
        <div className="chips" style={{ marginBottom: 8 }}>
          {tags.map((t) => (
            <button key={t} className={'chip' + (tag === t ? ' on' : '')} onClick={() => setTag(tag === t ? '' : t)}>
              #{t}
            </button>
          ))}
        </div>
      )}
      {songs && songs.length === 0 && (
        <div className="empty">
          <p style={{ fontSize: 18 }}>Your songbook is empty.</p>
          <p>Import a PDF, screenshots, a link, or paste chords.</p>
          <Link className="btn primary" to="/import">
            Import your first song
          </Link>
        </div>
      )}
      {songs && songs.length > 0 && list.length === 0 && <div className="empty">No songs match.</div>}
      {grid ? (
        <div className="song-grid">
          {list.map((s) => (
            <Link key={s.id} to={`/song/${s.id}`}>
              <div className="t">
                {s.favorite && <span className="star">★ </span>}
                {s.title || 'Untitled'}
              </div>
              <div className="a">{s.artist}</div>
              <div className="row" style={{ marginTop: 8 }}>
                {s.key && <span className="keybadge">{s.key}</span>}
                {s.capo > 0 && <span className="keybadge">capo {s.capo}</span>}
              </div>
            </Link>
          ))}
        </div>
      ) : (
        <ul className="song-list">
          {list.map((s) => (
            <li key={s.id}>
              <Link to={`/song/${s.id}`}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="t">{s.title || 'Untitled'}</div>
                  <div className="a">
                    {s.artist}
                    {s.tags.length > 0 && <span> · {s.tags.map((t) => '#' + t).join(' ')}</span>}
                  </div>
                </div>
                {s.capo > 0 && <span className="keybadge">capo {s.capo}</span>}
                {s.key && <span className="keybadge">{s.key}</span>}
                {s.favorite && <span className="star">★</span>}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
