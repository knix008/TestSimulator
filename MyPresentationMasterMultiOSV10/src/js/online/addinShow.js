// Package online — add-ins in the slide show (inline show and the desktop audience window):
// timers count down / up (click: pause / resume, after the end: restart; end action flash / sound /
// next slide), polls redraw live as answers arrive ('poll-results'), show the real voting address
// ('poll-url') and — for quizzes and "show results later" polls — a click reveals the results.
import { listenEvent, emitEvent, isDesktop, invoke } from '../io/platform.js';
import { addinSvg, timerSvg, setVoteUrl } from './addinRender.js';
import { pollBus } from './pollBus.js';

const live = new Set();   // { engine, layer }
let wired = false;
const langOf = () => (document.documentElement.lang === 'ko' ? 'ko' : 'en');

function redrawPolls(id = null) {
  for (const reg of [...live]) {
    if (!reg.layer.isConnected) { live.delete(reg); continue; }
    for (const host of reg.layer.querySelectorAll('.addin-host[data-addin="poll"]')) {
      const node = host.closest('.el[data-id]');
      if (!node || (id && node.dataset.id !== id)) continue;
      const el = reg.engine.findEl(node.dataset.id);
      if (el) host.innerHTML = addinSvg(el, reg.engine.doc.theme, { lang: langOf(), slide: reg.engine.slide, doc: reg.engine.doc, mode: 'show' });
    }
  }
}
function onResults(r) {
  if (!r?.id || !r.poll) return;
  for (const reg of [...live]) {
    const el = reg.engine.findEl(r.id);
    if (el?.poll && el.poll !== r.poll) Object.assign(el.poll, JSON.parse(JSON.stringify(r.poll)));
  }
  // slides that are not shown right now get the results too (the engine's document copy)
  redrawPolls(r.id);
}
function wire() {
  if (wired) return;
  wired = true;
  listenEvent('poll-results', onResults);
  listenEvent('poll-url', (u) => { if (u?.url) { setVoteUrl(u.url); redrawPolls(); } });
  pollBus.on('results', onResults);
  pollBus.on('url', (url) => { setVoteUrl(url); redrawPolls(); });
  if (isDesktop) {
    invoke('live_info').then((i) => { if (i?.running) { setVoteUrl(`http://${i.ip}:${i.port}/vote`); redrawPolls(); } }).catch(() => {});
    emitEvent('poll-hello', {});
  }
}

let audio = null;
function beep() {
  try {
    audio ||= new AudioContext();
    for (let i = 0; i < 3; i++) {
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = 880; o.connect(g); g.connect(audio.destination);
      const t0 = audio.currentTime + i * 0.35;
      g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.3, t0 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.25);
      o.start(t0); o.stop(t0 + 0.27);
    }
  } catch { /* no audio */ }
}

function bindTimer(engine, host, el) {
  const tm = el.timer;
  const st = { remaining: tm.seconds, elapsed: 0, running: !!tm.autoStart, ended: false };
  let last = performance.now();
  const theme = engine.doc.theme;
  const paint = () => { host.innerHTML = timerSvg(el, theme, st); host.dataset.state = st.ended ? 'ended' : st.running ? 'running' : 'paused'; host.dataset.left = String(Math.ceil(tm.mode === 'countup' ? st.elapsed : st.remaining)); };
  const end = () => {
    st.ended = true; st.running = false;
    if (tm.endAction === 'flash') host.animate?.([{ opacity: 1 }, { opacity: 0.15 }, { opacity: 1 }], { duration: 600, iterations: 4 });
    else if (tm.endAction === 'sound') beep();
    else if (tm.endAction === 'next' && !engine.opts?.export) setTimeout(() => { if (host.isConnected) engine.next(); }, 400);
  };
  const tick = () => {
    if (!host.isConnected) { clearInterval(timer); return; }
    const now = performance.now();
    const dt = (now - last) / 1000;
    last = now;
    if (!st.running) return;
    if (tm.mode === 'countup') { st.elapsed = Math.min(tm.seconds, st.elapsed + dt); if (st.elapsed >= tm.seconds) end(); }
    else { st.remaining = Math.max(0, st.remaining - dt); st.elapsed = tm.seconds - st.remaining; if (st.remaining <= 0) end(); }
    paint();
  };
  const timer = setInterval(tick, 200);
  host.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.stopPropagation(); e.preventDefault();
    if (st.ended) { st.remaining = tm.seconds; st.elapsed = 0; st.ended = false; st.running = true; }
    else st.running = !st.running;
    last = performance.now();
    paint();
  });
  host.style.cursor = 'pointer';
  host._timer = st;
  paint();
}

/** Called by the show engine for every slide layer it shows. */
export function bindAddins(engine, layer) {
  if (!layer?.querySelector('.addin-host')) return;
  wire();
  live.add({ engine, layer });
  for (const host of layer.querySelectorAll('.slide-layer .addin-host, .slide-master .addin-host')) {
    const node = host.closest('.el[data-id]');
    const el = node && engine.findEl(node.dataset.id);
    if (!el) continue;
    if (el.addin === 'timer') bindTimer(engine, host, el);
    else if (el.addin === 'poll') {
      host.innerHTML = addinSvg(el, engine.doc.theme, { lang: langOf(), slide: engine.slide, doc: engine.doc, mode: 'show' });
      if (el.poll.kind === 'quiz' || el.poll.resultsMode === 'reveal') {
        host.style.cursor = 'pointer';
        host.title = document.documentElement.lang === 'ko' ? '클릭하면 결과·정답을 보이거나 숨깁니다' : 'Click to show or hide the results / answer';
        host.addEventListener('pointerdown', (e) => {
          if (e.button !== 0) return;
          e.stopPropagation(); e.preventDefault();
          const v = { id: el.id, revealed: !el.poll.revealed };   // the host saves it and sends the results back
          emitEvent('poll-reveal', v);
          pollBus.emit('reveal', v);
        });
      } else host.style.pointerEvents = 'none';
    }
  }
}
