// Audience window (show.html, desktop): asks the main window for the deck and runs it.
// The presenter view drives it with 'show-cmd'; its state goes out as 'show-state'.
import { ShowEngine } from './engine.js';
import { emitEvent, listenEvent, isDesktop, openExternal } from '../io/platform.js';
import { base64ToBytes } from '../core/util.js';
import { normalizeDoc } from '../core/model.js';
import { command, rememberInk } from './launch.js';
import { showMenuItems } from './showMenu.js';
import { renderCoachHud } from '../proof/coachHud.js';
import { attachNarration } from '../tts/narration.js';   // package tts: show narration
import { attachShowRemote } from './remote.js';   // package remote: presenter remotes (USB pointers)

const host = document.getElementById('show');
let engine = null;

function stop() {
  if (!engine) { emitEvent('show-end', null); return; }
  const res = { index: engine.index, timings: engine.timings, ink: Object.fromEntries(engine.ink) };
  engine.destroy();
  engine = null;
  emitEvent('show-end', res);
}

listenEvent('show-load', (p) => {
  if (engine || !p) return;
  document.documentElement.lang = p.lang || 'ko';
  const urls = new Map();
  for (const m of p.media || []) urls.set(m.id, URL.createObjectURL(new Blob([base64ToBytes(m.b64)], { type: m.mime })));
  engine = new ShowEngine(host, normalizeDoc(p.doc), (id) => urls.get(id) || '', { from: p.from, rehearse: p.rehearse, ...p.opts, labels: p.labels || p.opts?.labels });
  engine.addMedia = (list) => { for (const m of list || []) if (!urls.has(m.id)) urls.set(m.id, URL.createObjectURL(new Blob([base64ToBytes(m.b64)], { type: m.mime }))); };   // package macros: pictures a macro adds during the show
  if (!p.single) attachNarration(engine);   // package tts
  engine.on('exit', stop);
  if (!p.single) attachShowRemote(engine, (c) => command(engine, c, stop));   // package remote
  try { window.focus(); host.tabIndex = -1; host.style.outline = 'none'; host.focus({ preventScroll: true }); } catch { /* */ }   // package remote: the remote's keys reach this window
  engine.on('state', (s) => emitEvent('show-state', s));
  engine.on('ink', (i) => emitEvent('show-ink', i));
  engine.on('prefs', (pr) => rememberInk(pr));   // the same localStorage settings as the main window
  engine.on('pointer', (pt) => emitEvent('show-pointer', pt));
  engine.on('subtitle', (s) => emitEvent('show-subtitle', s));
  engine.on('link', (l) => { if (isDesktop) emitEvent('show-link', l); else if (l.url) openExternal(l.url); });
  engine.on('menu', (e) => window.ContextMenu?.show(e.clientX, e.clientY, showMenuItems(engine, stop, p.labels || {})));
  if (p.opts?.autoSubtitles) engine.toggleSubtitles(true);
  // the main window may still be busy when the first state goes out (Present Online, presenter): say it again
  for (const ms of [700, 2000]) setTimeout(() => engine?.emitState(), ms);
});
listenEvent('show-cmd', (c) => { if (engine) command(engine, c, stop); });
listenEvent('coach-hud', (h) => renderCoachHud(host, h));   // package proof: Presenter Coach live feedback
window.ContextMenu?.init();
emitEvent('show-hello', { role: 'audience' });
// ask again in case the main window was not listening yet
setTimeout(() => { if (!engine) emitEvent('show-hello', { role: 'audience' }); }, 800);
setTimeout(() => { if (!engine) emitEvent('show-hello', { role: 'audience' }); }, 2500);
