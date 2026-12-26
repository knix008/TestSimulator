// The talk with an AI: its button and the choice of models in the toolbar, its tab under the
// drawing, and the card on the start page. Every drawing and every model has a talk of its own.
import { ask } from '../engine.js';
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { esc, $, button, say, showMenu, pickFile } from '../ui.js';
import * as settings from '../settings.js';
import { design } from './design.js';
import { ready, serviceName } from './services.js';

/** What to wish for, to begin with: solid?, icon, Korean, English. */
const WISHES = [
  [false, 'tool:rect', '가로 120, 세로 80 판에 지름 9 구멍 네 개, 치수까지', 'A plate of 120 × 80 with four 9 mm holes and its dimensions'],
  [false, 'home', '방 두 개, 욕실 하나인 60 m² 집의 평면도, 벽 두께와 문 표시', 'Floor plan of a 60 m² flat with two bedrooms and a bathroom, with walls and doors'],
  [false, 'circuitry', '버튼을 누르면 LED가 켜지는 회로도', 'A circuit in which a push button lights an LED'],
  [true, 'cube', '벽에 나사 두 개로 다는 L자 선반 받침, 보강살 포함', 'An L-shaped shelf bracket with two screw holes and a rib'],
  [true, 'tool:gear', '잇수 18과 36인 기어 한 쌍이 맞물려 도는 모델', 'A pair of gears, 18 and 36 teeth, turning together'],
  [true, 'play', '뚜껑이 경첩으로 열리는 상자, 열리는 움직임까지', 'A box whose lid opens on a hinge, with the movement'],
];
const talks = new Map();
let at = null;
const keyOf = (app) => (app.view === 'model' ? `3-${app.solid.now?.id}` : `2-${app.state.tab}`);
const talkOf = (app) => { const k = keyOf(app); if (!talks.has(k)) talks.set(k, []); return talks.get(k); };

/** The model in use: the one chosen, else the first that can be asked. */
export const model = (app) => { const l = app.s.models.filter(ready); return l.find((m) => m.id === app.s.model) ?? l[0] ?? null; };
const named = (m) => `${m.name || serviceName(m.kind)} · ${m.model}`;

// ───────────── the toolbar

export function bar(app, small, pick) {
  const m = model(app);
  return `<span class="group">${small('ai', 'ai', 'AI로 설계', 'Design with AI', 'F6', { on: app.view !== 'start' && app.s.bottom && app.s.lowerNow === 'ai' })}${pick('aimodels', L('쓸 AI 모델', 'AI model in use'), icon('brain'), m ? named(m) : L('설정된 모델 없음', 'none is set up'))}</span>`;
}
export function choose(app) {
  const now = model(app);
  showMenu([...app.s.models.filter(ready).map((m) => ({ icon: 'brain', label: named(m), checked: m === now, run: () => { app.keep({ model: m.id }); app.bar(); show(app); say(L(`${named(m)} 을(를) 씁니다.`, `${named(m)} is in use.`)); } })),
    ...(now ? [null] : []), { icon: 'gear', label: L('AI 모델 설정…', 'Set up AI models…'), run: () => settings.settings(app, 'ai') }], $('[data-act=aimodels]'));
}
/** The tab of the AI, ready to write in; pressed again it goes back to the commands. */
export function open(app, again = false) {
  if (app.view === 'start') { $('#wish0')?.focus(); $('#wish0')?.scrollIntoView({ block: 'center' }); return; }
  if (again && app.s.bottom && app.s.lowerNow === 'ai') { app.lowerTab('command'); return; }
  if (app.s.tall < 230) app.keep({ tall: 230 });
  app.lowerTab('ai');
  $('#wish')?.focus();
}

// ───────────── under the drawing

let image = null;
let kept = '';
export function head(app) {
  const m = model(app);
  const solid = app.view === 'model';
  const words = !m ? L('먼저 AI 모델을 설정하세요 →', 'First set up an AI model →') : solid ? L('만들거나 바꿀 모델을 적으세요', 'Say what to make, or what to change in the model') : L('그리거나 바꿀 것을 적으세요', 'Say what to draw, or what to change');
  const s = (act, g, w, more) => button(act, g, w, { text: false, ...more });
  return `<input id="wish" value="${esc(kept)}" spellcheck="false" autocomplete="off" maxlength="4000" aria-label="${L('AI에게 할 말', 'What to say to the AI')}" placeholder="${words}">${m ? '' : s('settings-ai', 'gear', L('AI 모델 설정…', 'Set up AI models…'))}${s('aiimage', 'clip', image ? L(`${image.name} 빼기`, `Take ${image.name} away`) : L('그림 함께 보내기…', 'Send a picture with it…'), { on: Boolean(image) })}${at ? s('aistop', 'halt', L('그만두기', 'Stop')) : s('aisend', 'send', `${L('보내기', 'Send')} (Enter)`)}${s('aiclear', 'purge', L('대화 지우기', 'Clear the talk'))}`;
}
const works = (t) => (t.count === undefined ? '' : t.solid ? L(`명령 ${t.count}개로 만들었습니다`, `Made with ${t.count} commands`) : [t.count ? L(`객체 ${t.count}개를 그렸습니다`, `${t.count} entities drawn`) : '', t.gone ? L(`${t.gone}개를 지웠습니다`, `${t.gone} deleted`) : ''].filter(Boolean).join(', ') || L('도면을 바꾸었습니다', 'The drawing was changed'));
function turn(t, i) {
  const foot = t.state === 'work' ? `<p class="now"><i></i><span>${esc(t.now)}</span></p>`
    : `${t.state === 'bad' ? `<p class="bad">${esc(t.why)}</p>` : ''}${t.count === undefined && !t.lines?.length ? '' : `<p class="did">${t.state === 'done' ? icon('check') : t.state === 'undone' ? icon('undo') : icon('info')}<span>${t.state === 'undone' ? L('되돌렸습니다', 'Taken back') : works(t) || L('바뀐 것이 없습니다', 'Nothing was changed')}</span>${t.state === 'done' ? button(`aiundo-${i}`, 'undo', L('되돌리기', 'Take back')) : ''}${button(`ailines-${i}`, 'script', t.open ? L('명령 숨기기', 'Hide the commands') : L('명령 보기', 'Show the commands'))}</p>`}`;
  return `<div class="turn"><p class="wish">${t.image ? icon('image') : ''}<span>${esc(t.wish)}</span></p><div class="reply">${t.say ? `<p>${esc(t.say)}</p>` : ''}${foot}${t.open ? `<pre>${esc(t.lines.join('\n'))}</pre>` : ''}</div></div>`;
}
/** The talk on show. */
export function show(app) {
  const box = $('#talk');
  if (!box) return;
  const l = talkOf(app);
  const solid = app.view === 'model';
  box.innerHTML = l.length ? l.map(turn).join('') : `<div class="wishes">${WISHES.filter((w) => w[0] === solid).map(([, g, ko, en], i) => `<button type="button" data-act="aitry-${i}">${icon(g)}<span>${L(ko, en)}</span></button>`).join('')}</div>`;
  box.scrollTop = box.scrollHeight;
}
const again = (app) => { if (app.s.lowerNow === 'ai' && app.view !== 'start') { const had = document.activeElement?.id === 'wish'; app.lower(); if (had) $('#wish').focus(); } };

// ───────────── a wish

async function send(app, wish) {
  wish = wish.trim();
  if (!wish || at) return;
  const m = model(app);
  if (!m) { kept = wish; say(L('먼저 쓸 AI 모델을 설정하세요.', 'First set up an AI model to use.')); await settings.settings(app, 'ai'); return; }
  const solid = app.view === 'model' ? app.solid : null;
  const doc = solid?.now;
  const { tab } = app.state;
  const list = talkOf(app);
  const before = list.filter((t) => t.raw).slice(-6).flatMap((t) => [{ role: 'user', text: `Wish: ${t.wish}` }, { role: 'assistant', text: `${t.raw}${t.state === 'undone' ? '\n(The user took this back afterwards.)' : ''}` }]);
  const t = { wish, image: Boolean(image), solid: Boolean(solid), say: '', state: 'work', now: L(`${named(m)} 이(가) 생각하는 중…`, `${named(m)} is thinking…`) };
  const picture = image;
  image = null; kept = '';
  list.push(t);
  at = { stop: new AbortController(), key: keyOf(app) };
  const { signal } = at.stop;
  const draw = () => { if (keyOf(app) === at?.key) show(app); };
  const now = (words) => { t.now = words; draw(); };
  again(app); show(app);
  if (solid?.sketch !== null && solid) { solid.stop(true); await solid.act('sketch.finish', {}, true); }
  const empty = solid ? !solid.state.features.length : !app.state.count;
  let last = 0;
  try {
    const r = await design(m, wish, { solid, image: picture, before, signal, on: {
      writing: (x) => { t.say = x.say; if (Date.now() - last < 120) return; last = Date.now(); now(x.lines.length ? L(`설계를 적는 중… ${x.lines.length}줄`, `Writing the design… ${x.lines.length} lines`) : L('답하는 중…', 'Answering…')); },
      look: (x) => now(L(`찾아보는 중: ${x.join(', ')}`, `Looking up: ${x.join(', ')}`)),
      step: (n, of, id) => now(L(`만드는 중 ${n}/${of}: ${solid.name(id)}`, `Making ${n}/${of}: ${solid.name(id)}`)),
      again: (why, n) => now(L(`고치는 중 (${n}번째): ${why}`, `Putting it right, try ${n}: ${why}`)),
      // It goes where the wish was made, whatever is on show by now.
      place: async () => { if (solid) { if (!solid.docs.includes(doc)) throw new DOMException('closed', 'AbortError'); if (solid.now !== doc || app.view !== 'model') await solid.go(doc.id); } else { if (!ask('state').tabs.some((x) => x.id === tab)) throw new DOMException('closed', 'AbortError'); if (app.state.tab !== tab || app.view !== 'draw') await app.run(`doc-${tab}`); } },
    } });
    Object.assign(t, { say: r.say, lines: r.lines, raw: r.raw, state: r.done ? 'done' : 'said' });
    if (solid && r.done) { t.count = r.done.count; t.back = r.done.checkpoint; t.after = solid.state; if (empty) { solid.view.turn('home'); solid.view.fit(); } if (solid.player.study && app.s.play3) solid.player.start(); }
    if (!solid && r.done) { t.count = r.done.new.length; t.gone = r.done.gone; app.refresh(true); if (empty || r.done.new.length > 3) app.view2d.fit(); t.after = ask('state').stamp; }
  } catch (e) {
    const quit = ['AbortError'].includes(e.name);
    Object.assign(t, { state: 'bad', why: quit ? L('그만두었습니다. 바뀐 것은 없습니다.', 'Stopped. Nothing was changed.') : solid ? solid.words(e) : e.message, lines: e.lines });
    if (!quit) console.warn(e);
  }
  at = null;
  solid?.wait('');
  again(app); show(app);
}
async function undo(app, t) {
  const solid = t.solid ? app.solid : null;
  const same = solid ? solid.state === t.after : ask('state').stamp === t.after;
  if (!same) { say(L('그 뒤에 바뀐 것이 있습니다. 실행 취소(Ctrl+Z)로 차례로 되돌리세요.', 'Something was changed since. Go back step by step with Undo (Ctrl+Z).'), true); return; }
  if (solid) { if (!(await solid.act('edit.restore_checkpoint', { checkpoint: t.back }, true))) return; } else await app.run('undo');
  t.state = 'undone';
  show(app);
}

/** A picture small enough to send: at most 1600 pixels at its longer side. */
async function shrink(url) {
  const i = new Image();
  i.src = url;
  await i.decode();
  const k = Math.min(1, 1600 / Math.max(i.naturalWidth, i.naturalHeight));
  const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(i.naturalWidth * k)), height: Math.max(1, Math.round(i.naturalHeight * k)) });
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(i, 0, 0, c.width, c.height);
  URL.revokeObjectURL(url);
  return c.toDataURL('image/jpeg', 0.88).split(',')[1];
}
export const COMMANDS = {
  ai(app) { open(app, true); },
  aimodels: choose,
  aisend(app) { return send(app, $('#wish').value); },
  aistop() { at?.stop.abort(); },
  aiclear(app) { talks.set(keyOf(app), talkOf(app).filter((t) => t.state === 'work')); show(app); },
  aitry(app, i) { const w = WISHES.filter((x) => x[0] === (app.view === 'model'))[i]; kept = L(w[2], w[3]); again(app); $('#wish').focus(); },
  aiundo(app, i) { return undo(app, talkOf(app)[i]); },
  ailines(app, i) { const t = talkOf(app)[i]; t.open = !t.open; const at = $('#talk')?.scrollTop; show(app); if ($('#talk')) $('#talk').scrollTop = at; },
  async aiimage(app) {
    if (image) image = null; else {
      const f = await pickFile('image/png,image/jpeg,image/webp,image/gif,image/svg+xml', 'url');
      if (!f) return;
      try { image = { name: f.name, type: 'image/jpeg', data: await shrink(f.url) }; } catch { say(L('그림을 읽을 수 없습니다.', 'The picture cannot be read.'), true); return; }
    }
    again(app);
  },
  /** From the start page: a drawing or a model of its own, then the wish. */
  async aistart(app, kind) {
    const w = $('#wish0').value.trim();
    if (!w) { say(L('무엇을 만들지 먼저 적으세요.', 'First say what to make.'), true); $('#wish0').focus(); return; }
    if (!model(app)) { await send(app, w); $('#wish0').value = w; return; }
    kept = '';
    await app.run(kind === 'solid' ? 'new3' : 'new');
    if (app.view === 'start') return;
    open(app);
    await send(app, w);
  },
  aiidea(app, i) { const w = WISHES[i]; $('#wish0').value = L(w[2], w[3]); for (const b of document.querySelectorAll('.ask-ai .kinds .btn')) b.classList.toggle('primary', (b.dataset.act === 'aistart-solid') === w[0]); $('#wish0').focus(); },
};
export const busy = () => Boolean(at);
export function wire(app) {
  document.addEventListener('input', (e) => { if (e.target.id === 'wish') kept = e.target.value; });
  document.addEventListener('keydown', (e) => {
    const t = e.target;
    if (!['wish', 'wish0'].includes(t.id) || e.isComposing) return;
    if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); if (t.id === 'wish') send(app, t.value); else COMMANDS.aistart(app, $('.ask-ai .kinds .primary').dataset.act.slice(8)); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (at) at.stop.abort(); else t.blur(); }
  }, true);
}

// ───────────── the start page

export function card(app) {
  const m = model(app);
  return `<div class="ask-ai"><div class="row"><input id="wish0" maxlength="4000" spellcheck="false" autocomplete="off" aria-label="${L('만들 것', 'What to make')}" placeholder="${L('만들고 싶은 것을 말로 적으세요. 예: 지름 100 플랜지, 볼트 구멍 6개', 'Say what you want to make: a flange of 100 mm with six bolt holes')}"><span class="kinds">${button('aistart-drawing', 'file', L('2D 도면으로', 'As a 2D drawing'), { cls: 'primary' })}${button('aistart-solid', 'cube', L('3D 모델로', 'As a 3D model'))}</span></div>
    <div class="wishes">${WISHES.map(([solid, g, ko, en], i) => `<button type="button" data-act="aiidea-${i}" title="${L(ko, en)}">${icon(g)}<span>${L(ko, en)}</span><small>${solid ? '3D' : '2D'}</small></button>`).join('')}</div>
    <p class="which">${icon('brain')}<span>${m ? esc(named(m)) : L('아직 설정된 AI가 없습니다. 이 컴퓨터의 Ollama나 온라인 AI를 연결할 수 있습니다.', 'No AI is set up yet. Connect Ollama on this computer or an AI online.')}</span>${button('settings-ai', 'gear', L('AI 모델 설정', 'Set up AI models'))}</p></div>`;
}
