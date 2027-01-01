// The tutorial: a mountain in ten steps, on the real program. Each step says what to do, waits until it
// was done, and can also do it itself.
import { L } from './i18n.js';
import { icon } from './icons.js';
import { esc, $ } from './ui.js';

const place = { lon: 128.465, lat: 38.12, w: 9000, h: 9000 };
const peak = (app) => { const l = app.scene?.land; if (!l || app.stale) return [128.465, 38.119]; const k = l.z.indexOf(l.max); const p = app.lonlat({ x: ((k % l.nx) / (l.nx - 1) - 0.5) * l.w, y: (0.5 - Math.floor(k / l.nx) / (l.ny - 1)) * l.h }); return [p.lon, p.lat]; };
const STEPS = () => [
  { act: 'tool-area-new', title: L('영역 정하기', 'Choose the area'), text: L('‘영역 그리기’를 고르고 지도에서 산을 둘러 끌어 보세요. 파란 네모가 3D로 만들 곳입니다. 네모의 모서리를 끌면 크기가 바뀝니다.', 'Choose Draw the area and drag around a mountain on the map. The blue frame becomes 3D. Drag its corners to change the size.'), done: (a) => a.doc.region.w < 19000, make: (a) => a.change((d) => { d.region = { ...place }; }) },
  { act: 'make', title: L('3D로 만들기', 'Make it 3D'), text: L('영역이 바뀌면 고도와 지도를 받아 저절로 3D가 됩니다. 오른쪽에 산이 나타날 때까지 기다리세요. 직접 만들려면 F5.', 'When the area changes, heights and map are fetched and become 3D by themselves. Wait for the mountain on the right. F5 makes it by hand.'), done: (a) => !a.stale && Boolean(a.scene?.land), make: (a) => a.make() },
  { act: 'view-3d', title: L('둘러보기', 'Look around'), text: L('‘3D’로 크게 보고, 왼쪽 단추로 끌어 돌려 보세요. 휠은 확대, Ctrl을 누르고 끌면 상하좌우로 옮겨 갑니다.', 'Press 3D for a large view and drag with the left button to turn it. The wheel zooms, Ctrl and drag moves it sideways, up and down.'), done: (a) => a.view === '3d', make: (a) => a.show('3d') },
  { act: 'basemap', title: L('지도 바꾸기', 'Change the map'), text: L('도구 모음의 바탕 지도에서 ‘위성 사진’을 고르세요. 같은 산이 사진을 입습니다. 왼쪽 ‘지도’ 패널에 모든 지도가 있습니다.', 'Choose Satellite from the base map in the toolbar. The same mountain wears a photo. Every map is in the Maps panel on the left.'), done: (a) => a.doc.map === 'esri-imagery', make: (a) => a.change((d) => { d.map = 'esri-imagery'; }) },
  { look: 'look.up', title: L('높이 키우기', 'Raise the heights'), text: L('오른쪽 ‘높이 배율’을 1.5 로 올려 보세요. 낮은 산도 또렷해집니다. 그림자는 언제나 실제 높이로 계산합니다.', 'Set Heights times to 1.5 on the right. Low hills stand out. Shadows are always cast by the true heights.'), done: (a) => a.doc.look.up > 1, make: (a) => a.change((d) => { d.look.up = 1.5; }) },
  { act: 'sun', title: L('날짜와 시각', 'Date and time'), text: L('아래 ‘태양’에서 ‘동지’를 누르고 시각을 아침이나 저녁으로 끌어 보세요. 해의 높이가 날짜대로 바뀌고 그림자가 길어집니다.', 'Under Sun below press December solstice and drag the time to morning or evening. The sun stands as it does on that date and shadows grow long.'), done: (a) => a.doc.date.endsWith('12-21') && Math.abs(a.doc.minutes - 720) > 60, make: (a) => { a.open('sun'); a.change((d) => { d.date = `${d.date.slice(0, 4)}-12-21`; d.minutes = 930; }, { undo: false }); } },
  { act: 'toggle-contours', title: L('등고선과 축척', 'Contours and scale'), text: L('‘등고선’을 켜세요. 지도와 3D 양쪽에 나옵니다. 눈금자와 축척 막대도 도구 모음에서 켜고 끕니다.', 'Turn on Contours: they appear on the map and in 3D. Rulers and the scale bar are switched in the toolbar too.'), done: (a) => a.doc.look.contours, make: (a) => a.change((d) => { d.look.contours = true; }) },
  { act: 'tool-cut', title: L('단면 보기', 'Cut a section'), text: L('‘단면’을 고르고 산의 한쪽과 반대쪽을 누르세요. 아래에 거리와 높이 그래프가 나옵니다.', 'Choose Section and click one side of the mountain, then the other. A graph of distance and height appears below.'), done: (a) => a.doc.shapes.some((s) => s.kind === 'cut'), make: (a) => { const p = peak(a); a.addShape('cut', [[p[0] - 0.03, p[1] - 0.012], [p[0] + 0.03, p[1] + 0.012]]); } },
  { act: 'tool-sight', title: L('보이는 범위', 'What is seen'), text: L('‘보이는 범위’를 고르고 봉우리를 누르세요. 거기 서서 보이는 땅이 밝게 남습니다.', 'Choose What is seen and click a peak. The land you would see from there stays bright.'), done: (a) => a.doc.shapes.some((s) => s.kind === 'sight'), make: (a) => a.addShape('sight', [peak(a)], { eye: 1.7, reach: 20 }) },
  { act: 'view-split', title: L('나란히 보고 저장하기', 'Side by side, then save'), text: L('‘나란히’로 지도와 3D를 함께 보세요. 저장은 Ctrl+S, 인쇄는 Ctrl+P, 3D 프린트용 파일은 파일 메뉴에 있습니다.', 'Press Both to see map and 3D together. Ctrl+S saves, Ctrl+P prints, and the File menu writes models for 3D printing.'), done: (a) => a.view === 'split', make: (a) => a.show('split') },
];
export const lessons = () => STEPS().map(({ title, text }) => ({ title, text }));

export class Tutorial {
  constructor(app) { this.app = app; this.at = -1; this.box = null; }
  get running() { return this.at >= 0; }
  start(from = 0) { this.go(from); }
  /** Shows another step. What the steps before it would have made is made, if it is missing. */
  async go(to) {
    this.at = to;
    for (const s of STEPS().slice(0, to)) if (!s.done(this.app) && !s.act?.startsWith('view')) await s.make(this.app);
    if (to === 9 && this.app.view === 'split') this.app.show('3d');
    this.show();
  }
  stop() { this.at = -1; this.box?.remove(); this.box = null; document.querySelectorAll('.hint').forEach((e) => e.classList.remove('hint')); }
  /** Called after every change: a finished step lights up. */
  changed() { if (!this.running || !this.box) return; if (this.app.view === 'start') { this.stop(); return; } const ok = STEPS()[this.at].done(this.app); this.box.classList.toggle('ok', ok); $('[data-t=next]', this.box).disabled = !ok; this.point(); }
  async make() { const s = STEPS()[this.at]; if (!s.done(this.app)) await s.make(this.app); this.changed(); }
  next() { this.app.keep({ lessons: [...new Set([...this.app.s.lessons, this.at])] }); if (this.at + 1 >= STEPS().length) { this.stop(); this.app.finished(); } else { this.at++; this.show(); } }
  point() { document.querySelectorAll('.hint').forEach((e) => e.classList.remove('hint')); const s = STEPS()[this.at]; (s.look ? $(`[data-doc="${s.look}"]`)?.closest('.field') : $(`#bar [data-act="${s.act}"]`))?.classList.add('hint'); }
  show() {
    const all = STEPS(); const s = all[this.at];
    this.box?.remove();
    this.box = document.createElement('aside');
    this.box.id = 'tutorial';
    this.box.innerHTML = `<header>${icon('learn')}<b>${this.at + 1} / ${all.length} · ${esc(s.title)}</b><button type="button" class="btn bare" data-t="stop" aria-label="${L('튜토리얼 끝내기', 'End tutorial')}">${icon('close')}</button></header><p>${esc(s.text)}</p><nav class="steps">${all.map((x, i) => `<button type="button" class="${i === this.at ? 'on' : ''} ${this.app.s.lessons.includes(i) ? 'done' : ''}" data-step="${i}" title="${i + 1}. ${esc(x.title)}">${i + 1}</button>`).join('')}</nav><footer><button type="button" class="btn" data-t="make">${icon('wand')}<span>${L('대신 해 주기', 'Do it for me')}</span></button><button type="button" class="btn primary" data-t="next">${icon('next')}<span>${this.at + 1 === all.length ? L('마치기', 'Finish') : L('다음', 'Next')}</span></button></footer>`;
    document.body.append(this.box);
    this.box.onclick = (e) => { const [b, n] = [e.target.closest('[data-t]'), e.target.closest('[data-step]')]; if (b) this[b.dataset.t](); else if (n) this.go(Number(n.dataset.step)); };
    this.changed();
  }
}
