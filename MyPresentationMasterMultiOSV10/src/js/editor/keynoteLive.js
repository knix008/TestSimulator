// Keynote Live / Present Online + Keynote Remote, host side (main window).
// Desktop: live.rs serves the viewer page and the phone remote on the LAN (link + QR code,
// optional viewer passcode, 4-digit pairing pin for the remote). Web build: the same pages
// open in other browser windows / tabs and follow over a BroadcastChannel (no LAN hosting).
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { bytesToBase64, escapeHtml } from '../core/util.js';
import { usedMedia } from '../io/document.js';
import * as P from '../io/platform.js';
import { qrSvg } from '../show/qr.js';
import { LIVE_CHANNEL } from '../show/liveLink.js';
import { showBus, sendShowCommand, showActive, startShow } from '../show/launch.js';
import { h, ibtn, check } from './controls.js';
import { openDialog, toast } from './dialogs.js';

let live = null;   // { kind: 'lan'|'bc', info?, ch?, offs: [] }
let lastState = null;

function deckJson() {
  const doc = store.doc;
  const media = [];
  for (const id of usedMedia(doc)) { const m = store.media.get(id); if (m) media.push({ id, mime: m.mime, b64: bytesToBase64(m.data) }); }
  return { doc, media, title: doc.title || '' };
}
function idleState() {
  const s = store.slide;
  return { index: store.slideIndex, slideId: s?.id, step: 0, steps: 1, ended: false, mode: null, idle: true };
}
async function send(kind, data) {
  if (!live) return;
  if (kind === 'state') lastState = data;
  if (live.kind === 'lan') { try { await P.invoke('live_event', { kind, json: JSON.stringify(data ?? null) }); } catch { /* stopped */ } }
  else live.ch.postMessage({ type: 'event', kind, data });
}
async function handleCmd(c) {
  if (!c || !c.cmd) return;
  if (c.cmd === 'start') { if (!showActive()) startShow({ from: store.slideIndex }); return; }
  if (!showActive()) {
    // remote before the show: move through the slides in the editor
    if (c.cmd === 'next' || c.cmd === 'prev' || c.cmd === 'goto') {
      const i = c.cmd === 'goto' ? c.index : store.slideIndex + (c.cmd === 'next' ? 1 : -1);
      if (store.doc.slides[i]) { store.goto(store.doc.slides[i].id); send('state', idleState()); }
    }
    return;
  }
  sendShowCommand(c);
}

export const liveRunning = () => !!live;

/** Start presenting live (LAN on the desktop, other windows in the browser). */
export async function startLive({ passcode = '' } = {}) {
  if (!store.doc) return null;
  if (!live) {
    if (P.isDesktop) {
      const info = await P.invoke('live_start', { passcode, port: null });
      live = { kind: 'lan', info, offs: [] };
      live.offs.push(await P.listenEvent('live-cmd', (c) => handleCmd(c)));
    } else {
      const ch = new BroadcastChannel(LIVE_CHANNEL);
      live = { kind: 'bc', ch, offs: [() => ch.close()] };
      ch.onmessage = (e) => {
        const m = e.data || {};
        if (m.type === 'hello') { ch.postMessage({ type: 'deck', deck: deckJson() }); if (lastState) ch.postMessage({ type: 'event', kind: 'state', data: lastState }); }
        if (m.type === 'cmd') handleCmd(m.cmd);
      };
    }
    live.offs.push(showBus.on('state', (s) => send('state', s)));
    live.offs.push(showBus.on('ink', (i) => send('ink', i)));
    live.offs.push(showBus.on('end', () => send('state', idleState())));
    live.offs.push(store.on('change', () => { if (live?.kind === 'lan') pushDeck(); }));
    live.offs.push(store.on('slide', () => { if (!showActive()) send('state', idleState()); }));
  } else if (live.kind === 'lan') live.info = await P.invoke('live_start', { passcode, port: null });
  await pushDeck();
  send('state', lastState && showActive() ? lastState : idleState());
  return live;
}
let deckTimer = 0;
async function pushDeck() {
  if (!live) return;
  if (live.kind === 'bc') { live.ch.postMessage({ type: 'deck', deck: deckJson() }); return; }
  clearTimeout(deckTimer);
  deckTimer = setTimeout(async () => {
    try { await P.invokeRaw('live_deck', new TextEncoder().encode(JSON.stringify(deckJson())), {}); } catch (e) { console.warn(e); }
  }, 300);
}
export async function stopLive() {
  if (!live) return;
  send('end', null);
  for (const off of live.offs) { try { off?.(); } catch { /* */ } }
  if (live.kind === 'lan') { try { await P.invoke('live_stop'); } catch { /* */ } }
  live = null;
}

/** File › Keynote Live / Slide Show › Present Online dialog. */
export async function liveDialog() {
  const body = h('div', { class: 'live-dlg' });
  const st = { passcode: '' };
  const render = async () => {
    body.innerHTML = '';
    if (!P.isDesktop) {
      body.append(
        h('div', { class: 'dlg-hint warn', text: t('live.webOnly') }),
        h('div', { class: 'live-actions ibtn-row' },
          ibtn('liveViewer', t('live.openViewer'), async () => { await startLive(); window.open('live.html?bc=1', 'msm-live-viewer', 'width=1100,height=680'); render(); }),
          ibtn('liveRemote', t('live.openRemote'), async () => { await startLive(); window.open('remote.html?bc=1', 'msm-live-remote', 'width=420,height=820'); render(); })),
        h('div', { class: 'dlg-hint', text: live ? t('live.runningBc') : t('live.notRunning') }),
      );
      return;
    }
    if (!live) {
      const pass = h('input', { type: 'text', placeholder: t('live.passcodeHint'), value: st.passcode, onkeydown: (e) => e.stopPropagation(), oninput: (e) => { st.passcode = e.target.value; } });
      body.append(h('div', { class: 'dlg-hint', text: t('live.intro') }),
        h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: t('live.passcode') }), h('div', { class: 'dlg-ctl' }, pass)),
        h('div', { class: 'ibtn-row' }, ibtn('liveOn', t('live.start'), async () => { try { await startLive({ passcode: st.passcode.trim() }); } catch (e) { toast(String(e.message || e), { kind: 'error' }); } render(); })));
      return;
    }
    const info = live.info = await P.invoke('live_info').catch(() => live.info);
    const card = (title, url, extra) => h('div', { class: 'live-card' },
      h('div', { class: 'live-qr', html: qrSvg(url, { scale: 4 }) }),
      h('div', { class: 'live-text' }, h('b', { text: title }), h('code', { class: 'live-url', text: url }), extra || null,
        h('div', { class: 'ibtn-row' }, ibtn('copy', t('cmd.copy'), () => { navigator.clipboard?.writeText(url).then(() => toast(t('live.copied'))).catch(() => {}); }), ibtn('open', t('live.openHere'), () => P.openExternal(url)))));
    body.append(
      card(t('live.viewers'), info.url, h('div', { class: 'dlg-hint', html: `${escapeHtml(t('live.viewerCount', { n: info.viewers || 0 }))}${info.passcode ? ` · ${escapeHtml(t('live.passcode'))}: <b>${escapeHtml(info.passcode)}</b>` : ''}` })),
      card(t('live.remote'), info.remoteUrl, h('div', { class: 'dlg-hint', html: `${escapeHtml(t('live.pin'))}: <b class="live-pin">${escapeHtml(info.pin)}</b>` })),
      h('div', { class: 'dlg-hint', text: t('live.lanNote') }),
      h('div', { class: 'ibtn-row' },
        ibtn('play', t('cmd.playCurrent'), () => startShow({ from: store.slideIndex })),
        ibtn('refresh', t('live.refresh'), () => render()),
        ibtn('liveOff', t('live.stop'), async () => { await stopLive(); render(); }, { cls: 'danger' })),
    );
  };
  await render();
  const timer = setInterval(() => { if (live?.kind === 'lan' && body.isConnected) P.invoke('live_info').then((i) => { const n = body.querySelector('.live-card .dlg-hint'); if (n && i?.running) n.firstChild && (n.innerHTML = `${escapeHtml(t('live.viewerCount', { n: i.viewers || 0 }))}${i.passcode ? ` · ${escapeHtml(t('live.passcode'))}: <b>${escapeHtml(i.passcode)}</b>` : ''}`); }).catch(() => {}); }, 3000);
  return openDialog({ id: 'keynotelive', title: t('cmd.keynoteLive'), icon: 'liveOn', size: 'l', body, onClose: () => clearInterval(timer), buttons: [{ label: t('btn.close'), value: null }] });
}
void check;
