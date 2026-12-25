// The tutorial: a small house in ten steps. Each step says what to do, waits until the model shows
// that it was done, and can also do it itself. It works on the real program.
import { ask } from './engine.js';
import { L, lang } from './i18n.js';
import { icon } from './icons.js';
import { esc, $ } from './ui.js';

const wall = (a, b) => ask('add', { elem: { cat: 'wall', ty: 'w-ext', level: 1, path: [a, b] } });
const hosted = (cat, ty, x, y) => { const w = near([x, y]); ask('add', { elem: { cat, ty, host: w, path: [[x, y]] } }); };
/** The wall nearest to a point. */
function near(p) {
  const walls = all('wall').map((e) => { const [a, b] = e.path; const l = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2; const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / l)); return [Math.hypot(a[0] + (b[0] - a[0]) * t - p[0], a[1] + (b[1] - a[1]) * t - p[1]), e.id]; });
  return walls.sort((x, y) => x[0] - y[0])[0]?.[1];
}
function all(cat) {
  const n = ask('state').count[cat] ?? 0;
  if (!n) return [];
  const doc = JSON.parse(new TextDecoder().decode(tutorialSave()));
  return Object.values(doc.elems).filter((e) => e.cat === cat);
}
let tutorialSave = null;
export const useSave = (fn) => { tutorialSave = fn; };
const count = (c) => ask('state').count[c] ?? 0;
const BOX = [[0, 0], [9000, 0], [9000, 7000], [0, 7000]];
const outline = (cat, ty, p = {}, level = 1) => ask('add', { elem: { cat, ty, level, path: BOX, p } });

const STEPS = () => [
  { tool: 'rectwall', title: L('바깥벽 그리기', 'Draw the outside walls'), text: L('‘네모 벽’을 고르고 평면에서 두 모서리를 누르세요. 가로 9 m, 세로 7 m쯤이면 됩니다. 숫자는 그리는 동안 보입니다.', 'Choose Box walls and click two corners in the plan, about 9 m by 7 m. The size shows while you draw.'), done: () => count('wall') >= 4, make: () => BOX.forEach((p, i) => wall(p, BOX[(i + 1) % 4])) },
  { tool: 'wall', title: L('방 나누기', 'Divide the rooms'), text: L('‘벽’으로 위에서 아래로 한 줄 그어 두 방으로 나누세요. 벽 끝은 가까운 모서리에 달라붙습니다. Esc 를 누르면 끝납니다.', 'Use Wall to draw one line from top to bottom, making two rooms. Ends snap to nearby corners. Esc finishes.'), done: () => count('wall') >= 5, make: () => ask('add', { elem: { cat: 'wall', ty: 'w-part', level: 1, path: [[5000, 0], [5000, 7000]] } }) },
  { tool: 'door', title: L('문 달기', 'Put in doors'), text: L('‘문’을 고르고 벽을 누르세요. 현관문과 방문, 두 개를 다세요. 문은 벽을 따라 움직이고 벽을 뚫습니다.', 'Choose Door and click on walls: one at the entrance and one between the rooms. A door cuts its wall and moves with it.'), done: () => count('door') >= 2, make: () => { hosted('door', 'd-single', 2500, 0); hosted('door', 'd-single', 5000, 2000); } },
  { tool: 'window', title: L('창 내기', 'Add windows'), text: L('‘창’으로 바깥벽 세 곳을 누르세요. 고른 창의 크기는 오른쪽 속성에서 바꿉니다.', 'Use Window on three places of the outside walls. The size of a chosen window can be changed in the properties on the right.'), done: () => count('window') >= 3, make: () => { hosted('window', 'n-double', 7000, 0); hosted('window', 'n-double', 2500, 7000); hosted('window', 'n-double', 7000, 7000); } },
  { tool: 'floor', title: L('바닥 깔기', 'Lay the floor'), text: L('‘바닥’을 고르고 바깥벽 모서리를 차례로 누른 뒤 Enter 를 누르세요.', 'Choose Floor, click the outside corners in turn and press Enter.'), done: () => count('floor') >= 1, make: () => outline('floor', 'f-wood') },
  { act: 'rooms', title: L('실 만들기', 'Make the rooms'), text: L('‘실 자동 인식’을 누르면 벽으로 닫힌 공간마다 이름과 면적이 생깁니다.', 'Find rooms gives every space closed by walls a name and an area.'), done: () => count('room') >= 2, make: () => ask('rooms', { level: 1, names: lang() }) },
  { panel: 'library', title: L('가구 놓기', 'Furnish it'), text: L('왼쪽 ‘라이브러리’에서 소파, 식탁, 침대를 평면으로 끌어다 놓으세요. 세 개면 됩니다.', 'Drag a sofa, a table and a bed from the Library on the left into the plan. Three pieces will do.'), done: () => count('asset') >= 3, make: () => [['sofa3', 2500, 6000, 0], ['table6', 2500, 3000, 0], ['bed-double', 7500, 5000, 0]].forEach(([ty, x, y, rot]) => ask('add', { elem: { cat: 'asset', ty, level: 1, path: [[x, y]], p: { rot } } })) },
  { tool: 'roof', title: L('지붕 올리기', 'Put on the roof'), text: L('‘지붕’ 유형을 모임지붕으로 고르고 바닥처럼 외곽을 그린 뒤 Enter 를 누르세요. 벽 높이에 맞게 속성의 ‘레벨에서 높이’를 3000 으로 둡니다.', 'Choose Roof, hip type, draw the outline like the floor and press Enter. Set Offset from level to 3000, the height of the walls.'), done: () => count('roof') >= 1, make: () => outline('roof', 'r-hip', { offset: 3000, overhang: 600 }) },
  { act: 'view-3d', title: L('3D 로 보기', 'Look at it in 3D'), text: L('‘3D’를 누르고 왼쪽 단추로 끌어 돌려 보세요. 휠은 확대, 오른쪽 단추로 끌면 옮깁니다.', 'Press 3D and drag with the left button to turn it. The wheel zooms, dragging with the right button moves.'), done: (app) => app.view === '3d', make: (app) => app.run('view-3d') },
  { act: 'schedule', title: L('일람표와 문제', 'Schedules and problems'), text: L('아래 패널의 ‘일람표’에서 문, 창, 재료 물량을 봅니다. 모델에서 바로 세므로 언제나 맞습니다. ‘문제’는 잘못된 곳을 찾아 줍니다.', 'Schedules in the lower panel count doors, windows and materials straight from the model. Problems lists what is wrong.'), done: (app) => app.s.bottom && app.bottom === 'schedule', make: (app) => app.run('schedule') },
];

export const lessons = () => STEPS().map(({ title, text }) => ({ title, text }));

export class Tutorial {
  constructor(app) { this.app = app; this.at = -1; this.box = null; }
  get running() { return this.at >= 0; }
  /** Begins at a step; what the earlier ones would have made is there already. */
  start(from = 0) { this.go(from); }
  /** Shows another step. What the steps before it would have made is made, if it is missing. */
  go(to) {
    const missing = STEPS().slice(0, to).filter((s) => !s.act?.startsWith('view') && s.act !== 'schedule' && !s.done(this.app));
    for (const s of missing) s.make(this.app);
    this.at = to;
    if (missing.length) this.app.changed();
    this.show();
  }
  stop() { this.at = -1; this.box?.remove(); this.box = null; document.querySelectorAll('.hint').forEach((e) => e.classList.remove('hint')); }
  /** Called after every change: a finished step lights up. */
  changed() { if (this.running) { const ok = STEPS()[this.at].done(this.app); this.box?.classList.toggle('ok', ok); const b = this.box && $('[data-t=next]', this.box); if (b) b.disabled = !ok; } }
  make() { const s = STEPS()[this.at]; if (!s.done(this.app)) { s.make(this.app); this.app.changed(); } this.changed(); }
  next() { this.app.keep({ lessons: [...new Set([...this.app.s.lessons, this.at])] }); if (this.at + 1 >= STEPS().length) { this.stop(); this.app.finished(); } else { this.at++; this.show(); } }
  show() {
    const all = STEPS(); const s = all[this.at];
    this.box?.remove();
    this.box = document.createElement('aside');
    this.box.id = 'tutorial';
    this.box.innerHTML = `<header>${icon('learn')}<b>${this.at + 1} / ${all.length} · ${esc(s.title)}</b><button type="button" class="btn bare" data-t="stop" aria-label="${L('튜토리얼 끝내기', 'End tutorial')}">${icon('close')}</button></header><p>${esc(s.text)}</p><nav class="steps">${all.map((x, i) => `<button type="button" class="${i === this.at ? 'on' : ''} ${this.app.s.lessons.includes(i) ? 'done' : ''}" data-step="${i}" title="${i + 1}. ${esc(x.title)}">${i + 1}</button>`).join('')}</nav><footer><button type="button" class="btn" data-t="make">${icon('ai')}<span>${L('대신 해 주기', 'Do it for me')}</span></button><button type="button" class="btn primary" data-t="next">${icon('next')}<span>${this.at + 1 === all.length ? L('마치기', 'Finish') : L('다음', 'Next')}</span></button></footer>`;
    document.body.append(this.box);
    this.box.onclick = (e) => { const [b, s] = [e.target.closest('[data-t]'), e.target.closest('[data-step]')]; if (b) this[b.dataset.t](); else if (s) this.go(Number(s.dataset.step)); };
    document.querySelectorAll('.hint').forEach((e) => e.classList.remove('hint'));
    const target = s.tool ? `[data-act="tool-${s.tool}"]` : s.act ? `[data-act="${s.act}"]` : '[data-act="tab-library"]';
    document.querySelector(target)?.classList.add('hint');
    this.changed();
  }
}
