// The curves of strip modifiers: colours, corrections by hue, and the equalizer. Drag a point, press the line to add one, right-click one to take it out.
import { readCurve, smoothCurve } from '../core/stripmods.js';
import { EQ_RANGE } from '../core/stripsound.js';
import { h } from './dom.js';
import { t } from './i18n.js';

const NS = 'http://www.w3.org/2000/svg';
const [W, H] = [200, 130];
const SETS = {
  RGB: { flat: '0,0 1,1', tabs: [['curve', 'C', '#d0d0d0', 'Combined', '전체'], ['curveR', 'R', '#e05555', 'Red', '빨강'], ['curveG', 'G', '#5cb85c', 'Green', '초록'], ['curveB', 'B', '#5c8ee0', 'Blue', '파랑']] },
  HSV: { wrap: true, tabs: [['curveH', 'H', '#d0d0d0', 'Hue', '색조'], ['curveS', 'S', '#d0d0d0', 'Saturation', '채도'], ['curveV', 'V', '#d0d0d0', 'Value', '명도']] },
  SHUTTER: { flat: '0,1 1,1', tabs: [['curve', 'S', '#d0d0d0', 'How far the shutter is open', '셔터가 열린 정도']] },
  EQ: { flat: '0,0.5 1,0.5', tabs: [['eq', 'EQ', '#5fd0a0', 'Loudness of each pitch', '높이마다의 크기']] },
};
const write = (points) => points.map(([x, y, straight]) => `${Number(x.toFixed(4))},${Number(y.toFixed(4))}${straight ? 'v' : ''}`).join(' ');
const chosen = new Map();

/** `m`: the modifier its texts are in; `id` remembers which channel is shown; `changed(final)`. */
export function stripCurves(m, kind, id, changed, [low, high] = [EQ_RANGE.low, EQ_RANGE.high]) {
  const set = SETS[kind];
  const flat = set.flat ?? Array.from({ length: 8 }, (_, i) => `${i / 8},0.5`).join(' ');
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `-6 -6 ${W + 12} ${H + 12}`);
  svg.setAttribute('class', 'strip-curve');
  svg.dataset.testid = `strip-curve-${kind}`;
  const tabs = h('div', { className: 'curve-tabs' });
  const says = h('div', { className: 'strip-curve-says' });
  const key = () => (set.tabs.some((c) => c[0] === chosen.get(id)) ? chosen.get(id) : set.tabs[0][0]);
  const points = () => { const p = readCurve(m[key()] ?? flat); return p.length ? p : readCurve(flat); };
  const el = (name, attrs) => { const e = document.createElementNS(NS, name); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
  const tell = (p) => {
    if (!p) { says.textContent = kind === 'EQ' ? `${low} – ${high >= 10000 ? `${high / 1000}k` : high} Hz · ±${EQ_RANGE.reach} dB` : t('Press the line to add a point', '선을 누르면 점이 생깁니다'); return; }
    says.textContent = kind === 'EQ' ? `${Math.round(low + p[0] * (high - low))} Hz · ${((p[1] - 0.5) * 2 * EQ_RANGE.reach).toFixed(1)} dB` : `${p[0].toFixed(3)}, ${p[1].toFixed(3)}`;
  };
  const draw = () => {
    const p = points();
    const fn = smoothCurve(p, { wrap: Boolean(set.wrap), extend: kind === 'RGB' });
    const parts = [el('rect', { x: 0, y: 0, width: W, height: H, class: 'curve-back' })];
    if (kind === 'HSV') for (let i = 0; i < 40; i++) parts.push(el('rect', { x: (i * W) / 40, y: 0, width: W / 40 + 0.5, height: H, fill: `hsl(${i * 9} 70% 45%)`, opacity: 0.55 }));
    for (let i = 1; i < 4; i++) parts.push(el('path', { d: `M${(i * W) / 4},0V${H}M0,${(i * H) / 4}H${W}`, class: 'curve-grid' }));
    const line = Array.from({ length: 101 }, (_, i) => `${(i / 100) * W},${(1 - Math.max(0, Math.min(1, fn(i / 100)))) * H}`).join(' ');
    const colour = set.tabs.find((c) => c[0] === key())[2];
    parts.push(el('polyline', { points: line, fill: 'none', stroke: kind === 'HSV' ? '#fff' : colour, 'stroke-width': 2 }));
    p.forEach(([x, y], i) => parts.push(el('circle', { cx: x * W, cy: (1 - y) * H, r: 4.5, fill: kind === 'HSV' ? '#fff' : colour, class: 'curve-point', 'data-point': i })));
    svg.replaceChildren(...parts);
    tabs.replaceChildren(...(set.tabs.length > 1 ? set.tabs.map(([k, label, c, en, ko]) => h('button', { type: 'button', className: `curve-tab${k === key() ? ' active' : ''}`, style: { color: c }, title: t(en, ko), dataset: { testid: `strip-curve-tab-${label}` }, onClick: () => { chosen.set(id, k); draw(); } }, label)) : []),
      h('button', { type: 'button', className: 'curve-tab reset', title: t('Straighten this curve', '이 커브를 곧게'), dataset: { testid: 'strip-curve-reset' }, onClick: () => { m[key()] = flat; draw(); changed(true); } }, t('Reset', '초기화')));
  };
  const place = (e) => { const r = svg.getBoundingClientRect(); const k = (W + 12) / r.width; const at = (v) => Math.max(0, Math.min(1, v)); return [at(((e.clientX - r.left) * k - 6) / W), at(1 - ((e.clientY - r.top) * k - 6) / H)]; };
  svg.addEventListener('contextmenu', (e) => {
    e.preventDefault(); e.stopPropagation();
    const i = e.target.dataset?.point;
    const p = points();
    if (i === undefined || p.length <= 1) return;
    p.splice(Number(i), 1);
    m[key()] = write(p);
    draw(); changed(true);
  });
  svg.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    e.preventDefault();
    const p = points().sort((a, b) => a[0] - b[0]);
    let i = e.target.dataset?.point === undefined ? -1 : Number(e.target.dataset.point);
    if (i < 0) { const q = place(e); i = p.findIndex((r) => r[0] > q[0]); if (i < 0) i = p.length; p.splice(i, 0, q); }
    svg.setPointerCapture(e.pointerId);
    const move = (ev, final) => {
      const q = place(ev);
      q[0] = Math.max(i > 0 ? p[i - 1][0] + 0.005 : 0, Math.min(i + 1 < p.length ? p[i + 1][0] - 0.005 : 1, q[0]));
      if (p[i][2]) q[2] = p[i][2];
      p[i] = q;
      m[key()] = write(p);
      draw(); tell(final ? null : q); changed(final);
    };
    const onMove = (ev) => move(ev, false);
    const onUp = (ev) => { svg.removeEventListener('pointermove', onMove); svg.removeEventListener('pointerup', onUp); move(ev, true); };
    svg.addEventListener('pointermove', onMove);
    svg.addEventListener('pointerup', onUp);
  });
  draw(); tell(null);
  return h('div', { className: 'curve-box strip' }, tabs, svg, says);
}
