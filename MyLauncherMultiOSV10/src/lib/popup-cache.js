// The settings and program information the main window has, kept for the popup windows (same origin): they
// paint with it and need not wait for the service. Never the GitHub token.
const KEY = 'mla-popup';

export function writePopupCache(settings, info) {
  const { githubToken, ...rest } = settings;
  try { localStorage.setItem(KEY, JSON.stringify({ settings: rest, info })); } catch { /* full or off: the popups ask the service */ }
}

export function readPopupCache() {
  try { const c = JSON.parse(localStorage.getItem(KEY)); return c && c.settings ? c : null; } catch { return null; }
}
