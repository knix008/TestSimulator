// The tutorial: a bearing plate in ten steps. Each step says what to do, waits until the drawing
// shows that it was done, and can also do it itself. It works on the real program.
import { ask, text } from './engine.js';
import { L } from './i18n.js';
import { icon } from './icons.js';
import { esc, $ } from './ui.js';

const shapes = () => JSON.parse(text('save')).entities.map((e) => e.shape);
const kind = (k, test = () => true) => shapes().filter((s) => s.kind === k && test(s)).length;
const small = (s) => s.r < 12;
const big = (s) => s.r >= 12;
/** Types into the program as the user would, from a clean start. */
const type = (...lines) => { ask('stop'); ask('choose', { ids: [] }); ask('script', { text: `${lines.join('\n')}\n` }); ask('stop'); ask('choose', { ids: [] }); };

const STEPS = () => [
  { tool: 'rect', title: L('판 그리기', 'Draw the plate'), text: L('‘사각형’을 고르세요. 명령줄에 0,0 을 치고 Enter, 160,100 을 치고 Enter 를 누르면 가로 160, 세로 100인 판이 됩니다.', 'Choose Rectangle. Type 0,0 and Enter, then 160,100 and Enter: a plate 160 wide and 100 high.'), done: () => kind('poly') >= 1 || kind('line') >= 4, make: () => type('rect; 0,0; 160,100') },
  { tool: 'circle_r', title: L('가운데 구멍', 'The hole in the middle'), text: L('‘원 (중심·반지름)’을 고르고 오른쪽 패널의 반지름을 20으로 바꾼 뒤, 명령줄에 80,50 을 치세요.', 'Choose Circle (centre, radius), set the radius in the right panel to 20 and type 80,50.'), done: () => kind('circle', big) >= 1, make: () => type('circle_r; radius=20; 80,50') },
  { tool: 'circle_r', title: L('턱 그리기', 'The rim around it'), text: L('같은 도구로 반지름을 32로 바꾸고, 앞 원의 중심에 마우스를 대세요. 중심에 달라붙으면 누릅니다.', 'With the same tool set the radius to 32 and point at the centre of the first circle. Click when it snaps.'), done: () => kind('circle', big) >= 2, make: () => type('circle_r; radius=32; 80,50') },
  { tool: 'circle_r', title: L('볼트 구멍 하나', 'One bolt hole'), text: L('반지름을 5로 바꾸고 15,15 에 원을 하나 더 그리세요. 왼쪽 아래 모서리의 볼트 구멍입니다.', 'Set the radius to 5 and draw one more circle at 15,15: the bolt hole in the lower left corner.'), done: () => kind('circle', small) >= 1, make: () => type('circle_r; radius=5; 15,15') },
  { tool: 'array', title: L('구멍 늘어놓기', 'Repeat the hole'), text: L('작은 원을 눌러 고르고 ‘격자 배열’을 고르세요. 열 2, 행 2, 가로 간격 130, 세로 간격 70 으로 하고 오른쪽 패널의 ‘확인’을 누릅니다.', 'Click the small circle, then choose Rectangular array: 2 columns, 2 rows, 130 and 70 apart, and press Apply in the right panel.'), done: () => kind('circle', small) >= 4, make: () => type('array; 20,15', '', 'cols=2; rows=2; dx=130; dy=70', '') },
  { tool: 'fillet', title: L('모서리 둥글리기', 'Round a corner'), text: L('‘모깎기’의 반지름을 10으로 하고, 판의 왼쪽 변과 아래 변을 차례로 누르세요. 나머지 모서리도 해 보세요.', 'Choose Fillet with a radius of 10 and click the left side, then the lower side of the plate. Try the other corners too.'), done: () => kind('poly', (s) => s.nodes.some((n) => n.bulge)) >= 1 || kind('arc') >= 1, make: () => type('fillet; radius=10', '0,50; 40,0', '160,50; 120,0', '160,50; 120,100', '0,50; 40,100') },
  { tool: 'hatch', title: L('해치 넣기', 'Hatch the rim'), text: L('‘해치 (안쪽 점)’를 고르고 두 큰 원 사이를 누르세요. 둘러싼 테두리는 프로그램이 찾습니다.', 'Choose Hatch (inside point) and click between the two large circles. The program finds the boundary.'), done: () => kind('hatch') >= 1, make: () => { type('hatch; 98.4,68.4'); if (!kind('hatch')) type('hatch; 99,68'); } },
  { tool: 'cross_line', title: L('중심선', 'Centre lines'), text: L('‘중심 표시선’을 고르고 가장 큰 원의 둘레를 누르세요. 가로와 세로 중심선이 생깁니다.', 'Choose Centre mark and click the outline of the largest circle. Two centre lines appear.'), done: () => kind('line') >= 2, make: () => type('cross_line; over=6; 112,50') },
  { tool: 'dim_h', title: L('치수 넣기', 'Add dimensions'), text: L('‘수평 치수’로 판의 두 아래 모서리를 누르고 아래쪽에 놓으세요. ‘수직 치수’로 높이도 넣으세요.', 'With Horizontal dimension click the two lower corners and place it below. Add the height with Vertical dimension.'), done: () => kind('dim') >= 2, make: () => type('dim_h; 0,10; 160,10; 80,-14', 'k', 'dim_v; 150,0; 150,100; 176,50', 'k', 'dim_diameter; 112,50; 130,86') },
  { act: 'switch-paper', title: L('용지에 놓기', 'Put it on paper'), text: L('도구 모음의 ‘용지 보기’를 켜세요. 파일 메뉴의 ‘용지와 축척’에서 용지를 고르고, Ctrl+P 로 인쇄 창을 엽니다.', 'Turn on Show the paper in the toolbar. Paper and scale in the File menu chooses the sheet, Ctrl+P opens the print window.'), done: (app) => app.s.paper, make: (app) => { const { paper } = ask('doc'); ask('set_doc', { paper: { ...paper, origin: [80 - paper.width / 2, 50 - paper.height / 2], scale: 1 } }); app.run('switch-paper'); } },
];

export const lessons = () => STEPS().map(({ title, text }) => ({ title, text }));

export class Tutorial {
  constructor(app) { this.app = app; this.at = -1; this.box = null; }
  get running() { return this.at >= 0; }
  /** Begins at a step; what the earlier ones would have made is there already. */
  start(from = 0) { this.go(from); }
  /** Shows another step. What the steps before it would have made is made, if it is missing. */
  go(to) {
    const missing = STEPS().slice(0, to).filter((s) => !s.done(this.app));
    for (const s of missing) s.make(this.app);
    this.at = to;
    if (missing.length) this.app.refresh(true);
    this.show();
  }
  stop() { this.at = -1; this.box?.remove(); this.box = null; document.querySelectorAll('.hint').forEach((e) => e.classList.remove('hint')); }
  /** Called after every change: a finished step lights up. */
  changed() { if (this.running) { const ok = STEPS()[this.at].done(this.app); this.box?.classList.toggle('ok', ok); const b = this.box && $('[data-t=next]', this.box); if (b) b.disabled = !ok; this.point(); } }
  /** What to press next is marked; the toolbar is built anew now and then. */
  point() { const s = STEPS()[this.at]; const t = document.querySelector(s.tool ? `[data-act="tool-${s.tool}"]` : `[data-act="${s.act}"]`); if (t?.classList.contains('hint')) return; document.querySelectorAll('.hint').forEach((e) => e.classList.remove('hint')); t?.classList.add('hint'); }
  make() { const s = STEPS()[this.at]; if (!s.done(this.app)) { s.make(this.app); this.app.refresh(true); } this.changed(); }
  next() { this.app.keep({ lessons: [...new Set([...this.app.s.lessons, this.at])] }); if (this.at + 1 >= STEPS().length) { this.stop(); this.app.finished(); } else { this.at++; this.show(); } }
  show() {
    const all = STEPS(); const s = all[this.at];
    this.box?.remove();
    this.box = document.createElement('aside');
    this.box.id = 'tutorial';
    this.box.innerHTML = `<header>${icon('learn')}<b>${this.at + 1} / ${all.length} · ${esc(s.title)}</b><button type="button" class="btn bare" data-t="stop" aria-label="${L('튜토리얼 끝내기', 'End tutorial')}">${icon('close')}</button></header><p>${esc(s.text)}</p><nav class="steps">${all.map((x, i) => `<button type="button" class="${i === this.at ? 'on' : ''} ${this.app.s.lessons.includes(i) ? 'done' : ''}" data-step="${i}" title="${i + 1}. ${esc(x.title)}">${i + 1}</button>`).join('')}</nav><footer><button type="button" class="btn" data-t="make">${icon('ai')}<span>${L('대신 해 주기', 'Do it for me')}</span></button><button type="button" class="btn primary" data-t="next">${icon('next')}<span>${this.at + 1 === all.length ? L('마치기', 'Finish') : L('다음', 'Next')}</span></button></footer>`;
    document.body.append(this.box);
    this.box.onclick = (e) => { const [b, s] = [e.target.closest('[data-t]'), e.target.closest('[data-step]')]; if (b) this[b.dataset.t](); else if (s) this.go(Number(s.dataset.step)); };
    // The tool to press stands in the left panel.
    if (s.tool) { if (!this.app.s.left || this.app.s.leftNow !== 'tools') this.app.run('tab-tools'); this.app.reveal(s.tool); }
    this.changed();
  }
}
