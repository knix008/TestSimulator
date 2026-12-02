import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import PopupWindow from './PopupWindow';
import { ErrorBoundary } from './components/ErrorBoundary';
import { startDesktop } from './lib/backend';
import { applyTheme, setCustomThemes } from './themes';
import { setLanguage } from './lib/i18n';
import './styles-base.css';
import './styles.css';

startDesktop();

// The shell hands the saved session to the page (window.__MLA_SESSION__), so the first frame already has the
// saved theme and language.
const boot = typeof window !== 'undefined' ? window.__MLA_SESSION__ : null;
if (boot) { setCustomThemes(boot.customThemes); applyTheme(boot.theme); setLanguage(boot.language); }

const q = new URLSearchParams(window.location.search);
const popup = q.get('popup');
createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary>
      {popup ? <PopupWindow kind={popup} tab={q.get('tab') || ''} /> : <App />}
    </ErrorBoundary>
  </React.StrictMode>,
);
