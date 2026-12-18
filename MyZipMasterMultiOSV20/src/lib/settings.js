// Preferences live in localStorage, where every window sees them, with a copy on disk on the desktop
// (WebView storage can be lost when a program is killed).
import { isDesktop, invoke } from './host';

const KEY = 'zm-settings';

export const DEFAULT_SETTINGS = {
  format: 'zip',
  level: 5,
  split: 'none',
  splitText: '100',
  splitUnit: 'MB',
  zipStyle: 'span',
  cipher: 'aes256',
  smartStore: true,
  overwrite: 'ask',
  extractSubfolder: true,
  openAfterExtract: false,
  confirmDelete: true,
  encoding: 'auto',
  showHidden: false,
  showStart: true,
  startBg: 'zipper',
  startBgTransparency: '25',
  startBgSpeed: '50',
  // Speed runs 0-100 with 50 the normal pace; before, it was a percent of normal up to 300.
  startBgSpeedScale: 2,
  // A different background at every start; and, while the start screen is open, every so many seconds.
  startBgRandom: false,
  startBgAuto: false,
  startBgInterval: '60',
  startLayout: null,
  keepBroken: false,
  solid: false,
  uiScale: '100',
  recent: [],
  favorites: [],
  dropRoot: true,
  testAfter: false,
};

export function loadSettings() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return migrate({ ...DEFAULT_SETTINGS, ...JSON.parse(raw) }, JSON.parse(raw));
  } catch { /* unreadable or blocked: fall through to defaults */ }
  return { ...DEFAULT_SETTINGS };
}

// Settings saved by an older version, in today's terms.
export function migrate(settings, saved) {
  if (saved && saved.startBgSpeed != null && saved.startBgSpeedScale !== 2) {
    const old = Number(saved.startBgSpeed);
    settings.startBgSpeed = String(Number.isFinite(old) ? Math.min(100, Math.max(0, Math.round(old / 2 / 5) * 5)) : 50);
  }
  settings.startBgSpeedScale = 2;
  return settings;
}

export function saveSettings(settings) {
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* blocked storage */ }
  mirrorToDisk();
}

export function mirrorToDisk() {
  if (!isDesktop) return;
  const snapshot = { settings: loadSettings() };
  for (const k of ['zm-theme', 'zm-theme-auto', 'zm-custom-theme', 'zm-lang', 'zm-theme-dark', 'zm-theme-light', 'zm-side-width', 'zm-info-width', 'zm-left-open', 'zm-right-open', 'zm-bottom-open', 'zm-bottom-height', 'zm-left-tab']) {
    const v = localStorage.getItem(k);
    if (v != null) snapshot[k] = v;
  }
  invoke('save_settings', { settings: snapshot }).catch(() => {});
}

// At start: disk wins, because it survives what localStorage may not.
export async function restoreFromDisk() {
  if (!isDesktop) return;
  try {
    const disk = await invoke('load_settings');
    if (disk?.settings) localStorage.setItem(KEY, JSON.stringify(disk.settings));
    for (const [k, v] of Object.entries(disk ?? {})) {
      if (k !== 'settings' && typeof v === 'string') localStorage.setItem(k, v);
    }
  } catch { /* first run */ }
}

const MAX_RECENT = 12;

export function pushRecent(list, path) {
  return [path, ...list.filter((p) => p !== path)].slice(0, MAX_RECENT);
}

// Favourites: folders and archives kept by hand, in the order they were added. The same call adds and removes.
export function toggleFavorite(list, path) {
  const have = (list ?? []).includes(path);
  return have ? list.filter((p) => p !== path) : [...(list ?? []), path];
}
