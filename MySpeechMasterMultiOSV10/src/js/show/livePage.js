// Present Online viewer (live.html): follows the presenter's show — slides, builds, transitions,
// black / white screen and ink — over the LAN (desktop app) or a BroadcastChannel (web build).
import { ShowEngine } from './engine.js';
import { liveLink, deckMedia } from './liveLink.js';
import { base64ToBytes } from '../core/util.js';
import { normalizeDoc } from '../core/model.js';

const host = document.getElementById('show');
const msg = document.getElementById('live-msg');
const lang = (navigator.language || 'en').startsWith('ko') ? 'ko' : 'en';
const L = (ko, en) => (lang === 'ko' ? ko : en);
const link = liveLink();
let engine = null;
let lastState = null;

function say(text, form = false) {
  msg.hidden = !text;
  msg.innerHTML = '';
  if (!text) return;
  const p = document.createElement('div');
  p.textContent = text;
  msg.appendChild(p);
  if (form) {
    const inp = document.createElement('input');
    inp.type = 'password'; inp.placeholder = L('암호', 'Passcode'); inp.id = 'live-code';
    const b = document.createElement('button');
    b.textContent = L('보기', 'Join');
    b.addEventListener('click', () => { link.setCode(inp.value); say(L('연결 중…', 'Connecting…')); start(); });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') b.click(); });
    msg.append(inp, b);
    setTimeout(() => inp.focus(), 50);
  }
}

async function start() {
  let deck;
  try { deck = await link.deck(); } catch (e) { if (e.code === 401) { say(L('이 프레젠테이션은 암호가 필요합니다.', 'This presentation needs a passcode.'), true); return; } say(String(e.message || e)); return; }
  document.title = `${deck.doc?.title || 'MySpeechMaster'} — Live`;
  const urls = deckMedia(deck, base64ToBytes);
  if (engine) engine.destroy();
  engine = new ShowEngine(host, normalizeDoc(deck.doc), (id) => urls.get(id) || '', { live: true, interactive: false, endBlack: true, labels: { end: L('프레젠테이션이 끝났습니다.', 'The presentation has ended.') } });
  say(lastState ? '' : L('발표자가 쇼를 시작하기를 기다리는 중…', 'Waiting for the presenter to start…'));
  if (lastState) engine.follow(lastState);
}

link.on((ev) => {
  if (ev.kind === 'deck') { start(); return; }
  if (ev.kind === 'state' && ev.data) { lastState = ev.data; say(''); engine?.follow(ev.data); return; }
  if (ev.kind === 'ink' && ev.data) { engine?.setInk(ev.data.slide, ev.data.strokes || []); return; }
  if (ev.kind === 'end') { engine?.end(); }
});
say(L('연결 중…', 'Connecting…'));
start();
addEventListener('contextmenu', (e) => e.preventDefault());
