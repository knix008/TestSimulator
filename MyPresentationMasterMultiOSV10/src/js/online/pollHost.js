// Package online — live polls, host side (main window). While a poll is on the shown slide (or
// collecting was started from the Task Pane) the audience answers from their phones:
//   desktop: the Keynote Live LAN server (src-tauri/src/live.rs) serves vote.html at /vote, keeps the
//            current poll (`live_event` kind 'poll') for GET /vote/poll and turns POST /vote/answer
//            into the event `live-answer` here;
//   web:     vote.html?bc=1 in other tabs / windows of this browser over the BroadcastChannel
//            'myspeech-poll' (phones need the desktop app).
// Every answer is saved into the document (one undo step per poll) and the new results go to the
// running show(s) as the event 'poll-results' (+ pollBus in this page) so the slide updates live.
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import * as P from '../io/platform.js';
import { showBus, showActive } from '../show/launch.js';
import { applyAnswer, pollForVoters, walkAll } from './onlineModel.js';
import { setVoteUrl, getVoteUrl } from './addinRender.js';
import { pollBus, POLL_CHANNEL } from './pollBus.js';

let active = null;      // id of the poll that takes answers
let manual = null;      // collecting started from the pane
let showSlide = null;   // slide id of the running show
let server = null;      // { url, ours }
let bc = null;
let wired = false;

export const activePollId = () => active;
export const collectingId = () => manual;
export const serverInfo = () => server;

/** The poll element with this id anywhere in the deck. */
export function findPoll(doc, id) { let hit = null; if (doc) walkAll(doc, (e) => { if (!hit && e.id === id && e.type === 'addin' && e.addin === 'poll') hit = e; }); return hit; }
export function deckPolls(doc) { const out = []; if (!doc) return out; (doc.slides || []).forEach((s, i) => walkAll({ slides: [s] }, (e) => { if (e.type === 'addin' && e.addin === 'poll') out.push({ slide: i + 1, slideId: s.id, el: e }); })); return out; }
const pollsEnabled = async () => (await import('./addins.js')).isEnabled('polls');

/** Desktop: make sure the LAN server runs (reusing Keynote Live's); returns the voting address. */
export async function ensureServer() {
  if (!P.isDesktop) { setVoteUrl(getVoteUrl().url); server = { url: getVoteUrl().url, ours: false }; return server.url; }
  let info = await P.invoke('live_info').catch(() => ({ running: false }));
  let ours = false;
  if (!info?.running) { info = await P.invoke('live_start', { passcode: null, port: null }); ours = true; }
  const url = `http://${info.ip}:${info.port}/vote`;
  server = { url, ours: ours || !!server?.ours };
  setVoteUrl(url);
  P.emitEvent('poll-url', { url });
  pollBus.emit('url', url);
  return url;
}
async function maybeStopServer() {
  if (!P.isDesktop || !server?.ours || manual || showActive()) return;
  const kl = await import('../editor/keynoteLive.js').catch(() => null);
  if (kl?.liveRunning()) return;
  try { await P.invoke('live_stop'); } catch { /* */ }
  server = null;
}

/** Sends the current poll (or none) to the voters. */
export async function publish() {
  const el = active ? findPoll(store.doc, active) : null;
  const payload = el ? { ...pollForVoters(el), title: store.doc?.title || '' } : null;
  if (P.isDesktop) { if (server) { try { await P.invoke('live_event', { kind: 'poll', json: JSON.stringify(payload) }); } catch { /* server stopped */ } } }
  else bc?.postMessage({ type: 'poll', poll: payload });
  pollBus.emit('active', active);
}
function setActive(id) {
  if (active === id) return publish();
  active = id;
  return publish();
}
function broadcast(id) {
  const el = findPoll(store.doc, id);
  if (!el) return;
  const payload = { id, poll: JSON.parse(JSON.stringify(el.poll)) };
  P.emitEvent('poll-results', payload);
  pollBus.emit('results', payload);
}

/** An answer from a phone: { poll, voter, answer }. Returns true when it was counted. */
export function receive(a) {
  if (!a || typeof a !== 'object' || !a.poll || a.poll !== active || !store.doc) return false;
  const el = findPoll(store.doc, a.poll);
  if (!el) return false;
  const probe = JSON.parse(JSON.stringify(el.poll));
  if (!applyAnswer(probe, { voter: String(a.voter || ''), answer: a.answer })) return false;
  store.change(t('onl.pollResults'), (doc) => { const x = findPoll(doc, a.poll); if (x) applyAnswer(x.poll, { voter: String(a.voter || ''), answer: a.answer }); }, { mergeKey: `poll-${a.poll}`, force: true });
  broadcast(a.poll);
  return true;
}
/** Show results / the correct answer (from the show or the pane). */
export function setRevealed(id, revealed) {
  const el = findPoll(store.doc, id);
  if (!el || el.poll.revealed === !!revealed) return;
  store.change(t('onl.reveal'), (doc) => { const x = findPoll(doc, id); if (x) x.poll.revealed = !!revealed; }, { force: true });
  broadcast(id);
  if (active === id) publish();
}
/** Clear the answers of a poll. */
export function resetResults(id) {
  store.change(t('onl.pollReset'), (doc) => { const x = findPoll(doc, id); if (x) { x.poll.responses = []; x.poll.revealed = false; } });
  broadcast(id);
  if (active === id) publish();
}
/** Task Pane: take answers now (outside the show too). */
export async function startCollecting(id) {
  manual = id;
  try { await ensureServer(); } catch (e) { manual = null; throw e; }
  await setActive(id);
}
export async function stopCollecting() {
  manual = null;
  await setActive(showSlide ? pollOnSlide(showSlide) : null);
  await maybeStopServer();
}
function pollOnSlide(slideId) {
  const s = store.doc?.slides.find((x) => x.id === slideId);
  let hit = null;
  if (s) walkAll({ slides: [s] }, (e) => { if (!hit && e.type === 'addin' && e.addin === 'poll' && e.poll?.open !== false) hit = e.id; });
  return hit;
}
/** A poll was edited in the pane: voters see the new question / choices. */
export function pollEdited(id) { if (id === active) publish(); broadcast(id); }

export async function initPollHost() {
  if (wired) return;
  wired = true;
  showBus.on('start', async () => {
    if (!deckPolls(store.doc).length || !(await pollsEnabled())) return;
    try { await ensureServer(); await publish(); } catch (e) { console.warn('poll server', e); }   // the first state may have come before the server ran
  });
  showBus.on('state', (s) => {
    if (!s || !store.doc) return;
    const slide = store.doc.slides.find((x) => x.id === s.slideId) || store.doc.slides[s.index];
    showSlide = slide?.id || null;
    if (s.idle) return;
    setActive(manual || (showSlide ? pollOnSlide(showSlide) : null));
  });
  showBus.on('end', () => { showSlide = null; setActive(manual); setTimeout(() => maybeStopServer(), 300); });
  if (P.isDesktop) {
    await P.listenEvent('live-answer', (a) => receive(a));
    await P.listenEvent('poll-hello', () => { if (server?.url) P.emitEvent('poll-url', { url: server.url }); });
  } else if (typeof BroadcastChannel !== 'undefined') {
    bc = new BroadcastChannel(POLL_CHANNEL);
    bc.onmessage = (e) => {
      const m = e.data || {};
      if (m.type === 'hello') publish();
      else if (m.type === 'answer') receive(m);
    };
  }
  await P.listenEvent('poll-reveal', (r) => { if (r?.id) setRevealed(r.id, r.revealed); });
  pollBus.on('reveal', (r) => { if (r?.id) setRevealed(r.id, r.revealed); });
  window.__polls = { receive, publish, startCollecting, stopCollecting, activePollId, setRevealed, ensureServer };   // tests
}
