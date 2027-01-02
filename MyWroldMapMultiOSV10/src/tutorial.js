// The tutorial: from the globe to a mountain in 3D in ten steps, on the real program. Each step says what to do, waits until it
// was done, and can also do it itself.
import { L } from './i18n.js';
import { icon } from './icons.js';
import { esc, $ } from './ui.js';
import { liftFor } from './scene.js';

const place = { lon: 128.465, lat: 38.12, w: 9000, h: 9000 };
/** The ends of a section from west to east through the highest point. */
const across = (app) => {
  const { lon, lat, w } = app.doc.region; const l = app.scene?.land; let y = lat;
  if (l && !app.stale) y = app.lonlat({ x: 0, y: (0.5 - Math.floor(l.z.indexOf(l.max) / l.nx) / (l.ny - 1)) * l.h }).lat;
  const d = 0.4 * w / 111320 / Math.cos(y * Math.PI / 180); return [[lon - d, y], [lon + d, y]];
};
const START = { lon: 127, lat: 25 };
const STEPS = () => [
  { act: 'view-globe', title: L('지구본 돌리기', 'Turn the globe'), text: L('지구본을 왼쪽 단추로 끌어서 돌려 보세요. 휠을 굴리면 가까워지고, 두 번 누르면 그곳으로 날아갑니다.', 'Drag the globe with the left button to turn it. The wheel brings it closer, a double click flies to a place.'), done: (a) => a.view !== 'globe' || Math.abs(a.globe.camera.lon - START.lon) > 4 || Math.abs(a.globe.camera.lat - START.lat) > 4, make: (a) => a.globe.show(135, 36, 5e6) },
  { title: L('나라 살펴보기', 'Look at a country'), text: L('아무 나라나 눌러 보세요. 경계가 노랗게 밝아지고 수도, 인구, 넓이가 오른쪽에 나옵니다.', 'Click any country. Its border lights up in yellow, and its capital, people and size appear on the right.'), done: (a) => Boolean(a.country) || a.doc.picked, make: (a) => a.look({ lon: 127.8, lat: 36.4 }) },
  { act: 'tool-area-new', title: L('3D로 볼 영역 고르기', 'Choose the area for 3D'), text: L('휠로 산이 있는 곳에 가까이 간 뒤, ‘영역 그리기’를 고르고 그 둘레를 끌어 보세요. 지구본에서도 지도에서도 됩니다.', 'Move close to some mountains with the wheel, choose Draw the area and drag around them. It works on the globe and on the map.'), done: (a) => a.doc.picked, make: (a) => a.setArea({ ...place }, L('설악산', 'Seoraksan')) },
  { act: 'make', title: L('3D로 만들기', 'Make it 3D'), text: L('고도와 지도를 받아 저절로 3D가 됩니다. 오른쪽에 땅이 솟을 때까지 기다리세요. 다시 만들려면 F5.', 'Heights and map are fetched and become 3D by themselves. Wait until the land rises on the right. F5 makes it again.'), done: (a) => !a.stale && Boolean(a.scene?.land), make: (a) => a.make() },
  { act: 'view-3d', title: L('3D 둘러보기', 'Look around in 3D'), text: L('‘3D’로 크게 보고, 왼쪽 단추로 끌어 돌려 보세요. 휠은 확대, Ctrl을 누르고 끌면 상하좌우로 옮겨 갑니다.', 'Press 3D for a large view and drag with the left button to turn it. The wheel zooms, Ctrl and drag moves it sideways, up and down.'), done: (a) => a.view === '3d', make: (a) => a.show('3d') },
  { look: 'look.up', title: L('높이 키우기', 'Raise the heights'), text: L('오른쪽 ‘높이 배율’을 올려 보세요. 낮은 산도 또렷해집니다. 그림자는 언제나 실제 높이로 계산합니다.', 'Raise Heights times on the right. Low hills stand out. Shadows are always cast by the true heights.'), done: (a) => a.doc.look.up > liftFor(a.doc.region), make: (a) => a.change((d) => { d.look.up = liftFor(d.region) + 0.5; }) },
  { act: 'basemap', title: L('지도 바꾸기', 'Change the map'), text: L('도구 모음의 바탕 지도에서 다른 지도를 고르세요. 같은 산이 새 지도를 입습니다. 왼쪽 ‘지도’ 패널에 모든 지도가 있습니다.', 'Choose another base map in the toolbar. The same mountain wears the new map. Every map is in the Maps panel on the left.'), done: (a) => a.doc.map !== 'esri-imagery', make: (a) => a.change((d) => { d.map = 'esri-topo'; }) },
  { act: 'sun', title: L('날짜와 시각', 'Date and time'), text: L('아래 ‘태양’에서 ‘동지’를 누르고 시각을 아침이나 저녁으로 끌어 보세요. 해의 높이가 날짜대로 바뀌고 그림자가 길어집니다.', 'Under Sun below press December solstice and drag the time to morning or evening. The sun stands as it does on that date and shadows grow long.'), done: (a) => a.doc.date.endsWith('12-21') && Math.abs(a.doc.minutes - 720) > 60, make: (a) => { a.open('sun'); a.change((d) => { d.date = `${d.date.slice(0, 4)}-12-21`; d.minutes = 930; }, { undo: false }); } },
  { act: 'tool-cut', title: L('단면 보기', 'Cut a section'), text: L('‘단면’을 고르고 산의 한쪽과 반대쪽을 누르세요. 아래에 거리와 높이 그래프가 나옵니다.', 'Choose Section and click one side of the mountain, then the other. A graph of distance and height appears below.'), done: (a) => a.doc.shapes.some((s) => s.kind === 'cut'), make: (a) => a.addShape('cut', across(a)) },
  { act: 'view-split', title: L('지도와 함께 보고 저장하기', 'With the map, then save'), text: L('‘지도와 3D’를 눌러 함께 보세요. 저장은 Ctrl+S, 인쇄는 Ctrl+P 입니다. 왼쪽 ‘장소’에는 바로 갈 수 있는 40곳이 있습니다.', 'Press Map and 3D to see both. Ctrl+S saves, Ctrl+P prints. Places on the left has forty places to go to.'), done: (a) => a.view === 'split', make: (a) => a.show('split') },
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
  point() { document.querySelectorAll('.hint').forEach((e) => e.classList.remove('hint')); const s = STEPS()[this.at]; const e = s.look ? $(`[data-doc="${s.look}"]`)?.closest('.field') : $(`#bar [data-act="${s.act}"]`); e?.classList.add('hint'); }
  show() {
    const all = STEPS(); const s = all[this.at];
    this.box?.remove();
    this.box = document.createElement('aside');
    this.box.id = 'tutorial';
    this.box.innerHTML = `<header>${icon('learn')}<b>${this.at + 1} / ${all.length} · ${esc(s.title)}</b><button type="button" class="btn bare" data-t="stop" aria-label="${L('튜토리얼 끝내기', 'End tutorial')}">${icon('close')}</button></header><p>${esc(s.text)}</p><nav class="steps">${all.map((x, i) => `<button type="button" class="${i === this.at ? 'on' : ''} ${this.app.s.lessons.includes(i) ? 'done' : ''}" data-step="${i}" title="${i + 1}. ${esc(x.title)}">${i + 1}</button>`).join('')}</nav><footer><button type="button" class="btn" data-t="make">${icon('wand')}<span>${L('대신 해 주기', 'Do it for me')}</span></button><button type="button" class="btn primary" data-t="next">${icon('next')}<span>${this.at + 1 === all.length ? L('마치기', 'Finish') : L('다음', 'Next')}</span></button></footer>`;
    document.body.append(this.box);
    this.box.onclick = (e) => { const [b, n] = [e.target.closest('[data-t]'), e.target.closest('[data-step]')]; if (b) this[b.dataset.t](); else if (n) this.go(Number(n.dataset.step)); };
    this.changed(); if (s.look) $('#right .hint')?.scrollIntoView({ block: 'center' });
  }
}
