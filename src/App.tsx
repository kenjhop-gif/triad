import { useEffect } from 'react';
import { HashRouter, NavLink, Route, Routes } from 'react-router-dom';
import { Icon } from './components/Icon';
import { toast, useSettings, useThemes, useToastHost } from './hooks';
import { applyTheme, BUILTIN_THEMES } from './lib/themes';
import { Library } from './pages/Library';
import { SongView } from './pages/SongView';
import { ImportPage } from './pages/Import';
import { EditSong } from './pages/EditSong';
import { TunerPage } from './pages/Tuner';
import { ListenPage } from './pages/Listen';
import { SettingsPage } from './pages/Settings';
import { requestPersistence } from './db';
import { startSync } from './lib/sync';

function ThemeApplier() {
  const settings = useSettings();
  const themes = useThemes();
  useEffect(() => {
    const t = themes.find((x) => x.id === settings.themeId) ?? BUILTIN_THEMES[0];
    applyTheme(t);
  }, [settings.themeId, themes]);
  return null;
}

function Toast() {
  const msg = useToastHost();
  return msg ? <div className="toast" role="status">{msg}</div> : null;
}

export default function App() {
  useEffect(() => {
    requestPersistence();
    startSync((titles) => toast(`Changed on two devices, kept both versions: ${titles.join(', ')}`));
  }, []);
  return (
    <HashRouter>
      <ThemeApplier />
      <div className="app">
        <main className="main">
          <Routes>
            <Route path="/" element={<Library />} />
            <Route path="/song/:id" element={<SongView />} />
            <Route path="/song/:id/edit" element={<EditSong />} />
            <Route path="/import" element={<ImportPage />} />
            <Route path="/listen" element={<ListenPage />} />
            <Route path="/tuner" element={<TunerPage />} />
            <Route path="/settings" element={<SettingsPage />} />
          </Routes>
        </main>
        <nav className="nav" aria-label="Main">
          <NavLink to="/" end>
            <Icon name="library" />
            Library
          </NavLink>
          <NavLink to="/import">
            <Icon name="import" />
            Import
          </NavLink>
          <NavLink to="/listen">
            <Icon name="ear" />
            Listen
          </NavLink>
          <NavLink to="/tuner">
            <Icon name="tuner" />
            Tuner
          </NavLink>
          <NavLink to="/settings">
            <Icon name="settings" />
            Settings
          </NavLink>
        </nav>
        <Toast />
      </div>
    </HashRouter>
  );
}
