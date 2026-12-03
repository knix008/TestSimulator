// Presenter view: narration on / off and pause buttons, T / Shift+T, and the sentence being
// read highlighted in the notes (package tts). The audience show sends 'show-tts' states.
import { emitEvent, listenEvent } from '../io/platform.js';
import { icon } from '../editor/uiIcons.js';
import { highlightNotes } from './highlight.js';

export function presenterTts({ after, notes, lang = () => 'ko' }) {
  const L = (ko, en) => (lang() === 'en' ? en : ko);
  let st = { on: false, paused: false, current: null };
  const mk = (id) => { const b = document.createElement('button'); b.id = id; b.className = 'pv-btn'; b.type = 'button'; return b; };
  const onBtn = mk('pv-tts'), pauseBtn = mk('pv-tts-pause');
  after?.after(onBtn, pauseBtn);
  const send = (c) => emitEvent('show-cmd', c);
  onBtn.addEventListener('click', () => send({ cmd: 'tts', on: !st.on }));
  pauseBtn.addEventListener('click', () => send({ cmd: 'ttsPause', paused: !st.paused }));
  const paint = () => {
    onBtn.innerHTML = icon('ttsNarrate'); onBtn.title = `${L('발표자 노트 읽어 주기(TTS)', 'Narrate notes (TTS)')} (T)`;
    onBtn.classList.toggle('on', !!st.on);
    pauseBtn.innerHTML = icon(st.paused ? 'play' : 'pause');
    pauseBtn.title = `${st.paused ? L('읽기 계속', 'Resume narration') : L('읽기 일시 정지', 'Pause narration')} (Shift+T)`;
    pauseBtn.disabled = !st.on;
    pauseBtn.classList.toggle('on', !!st.paused);
  };
  paint();
  const mark = () => highlightNotes(notes, st.on ? st.current : null);
  listenEvent('show-tts', (s) => { if (!s) return; st = s; paint(); mark(); });
  // the notes are re-rendered on every show state: mark again
  new MutationObserver(() => { if (st.current) mark(); }).observe(notes, { childList: true });
  addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || (e.key !== 't' && e.key !== 'T')) return;
    e.preventDefault();
    if (e.shiftKey) send({ cmd: 'ttsPause', paused: !st.paused }); else send({ cmd: 'tts', on: !st.on });
  });
  return { state: () => st };
}
