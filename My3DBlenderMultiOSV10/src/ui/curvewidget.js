// A curve kept as text: drag a point, click the line to add one, right-click one to take it out, press one twice to make its corner sharp, held
// between its neighbours, or smooth.
import { curveAt } from '../core/nodes-comp.js';
import { curveLine, curvePoints, curveText, isDrawn } from '../core/curvemap.js';
import { h } from './dom.js';
import { t } from './i18n.js';

const NS = 'http://www.w3.org/2000/svg';
const SIZE = 160;
const CHANNELS = [['curve', 'C', '#d0d0d0', 'Combined', '전체'], ['curveR', 'R', '#e05555', 'Red', '빨강'], ['curveG', 'G', '#5cb85c', 'Green', '초록'], ['curveB', 'B', '#5c8ee0', 'Blue', '파랑']];
const round = (x) => Number(x.toFixed(4));
const KINDS = [undefined, 'VECTOR', 'AUTO_CLAMPED'];
const chosen = new Map(); // node id → channel shown

/** `single`: one curve alone, without those of red, green and blue; `field`: where it is kept in `values`. */
export function curveWidget(node, changed, { single = false, field = 'curve' } = {}) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `-6 -6 ${SIZE + 12} ${SIZE + 12}`);
  svg.setAttribute('class', 'curve-widget');
  svg.dataset.testid = `curve-${node.type}`;
  const tabs = h('div', { className: 'curve-tabs' });
  const key = () => (single ? field : chosen.get(node.id) ?? 'curve');
  // The first compositor node of this kind keeps its own line.
  const first = node.type === 'CMP_CURVES' || String(node.type).endsWith('_V1');
  const points = () => { const p = curvePoints(node.values[key()]).map((q) => [...q]); return p.length >= 2 ? p : [[0, 0], [1, 1]]; };
  const write = (p) => { const at = p.map(([x, y, kind]) => [round(x), round(y), kind]); return first ? at.map(([x, y]) => `${x},${y}`).join(' ') : `~ ${curveText(at)}`; };
  const el = (name, attrs) => { const e = document.createElementNS(NS, name); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };

  const draw = () => {
    const p = points();
    const colour = (CHANNELS.find((c) => c[0] === key()) ?? CHANNELS[0])[2];
    const parts = [el('rect', { x: 0, y: 0, width: SIZE, height: SIZE, class: 'curve-back' })];
    for (let i = 1; i < 4; i++) parts.push(el('path', { d: `M${(i * SIZE) / 4},0V${SIZE}M0,${(i * SIZE) / 4}H${SIZE}`, class: 'curve-grid' }));
    const at = first ? (x) => curveAt(p, x) : curveLine(node.values[key()], curveAt);
    const line = Array.from({ length: 129 }, (_, i) => `${(i / 128) * SIZE},${(1 - Math.max(0, Math.min(1, at(i / 128)))) * SIZE}`).join(' ');
    parts.push(el('polyline', { points: line, fill: 'none', stroke: colour, 'stroke-width': 2 }));
    p.forEach(([x, y, kind], i) => parts.push(kind === 'VECTOR' ? el('rect', { x: x * SIZE - 4, y: (1 - y) * SIZE - 4, width: 8, height: 8, fill: colour, class: 'curve-point', 'data-point': i }) : el('circle', { cx: x * SIZE, cy: (1 - y) * SIZE, r: 4.5, fill: colour, class: 'curve-point', 'data-point': i })));
    svg.replaceChildren(...parts);
    tabs.replaceChildren(...(single ? [] : CHANNELS).map(([k, label, c, en, ko]) => h('button', { className: `curve-tab${k === key() ? ' active' : ''}`, style: { color: c }, title: t(en, ko), dataset: { testid: `curve-tab-${label}` }, onClick: () => { chosen.set(node.id, k); draw(); } }, label)),
      h('button', { className: 'curve-tab reset', title: t('Straighten this curve', '이 커브를 곧게'), dataset: { testid: 'curve-reset' }, onClick: () => { node.values[key()] = '0,0 1,1'; draw(); changed(true); } }, t('Reset', '초기화')));
  };
  const place = (e) => { const r = svg.getBoundingClientRect(); const k = (SIZE + 12) / r.width; const at = (v) => Math.max(0, Math.min(1, v)); return [at(((e.clientX - r.left) * k - 6) / SIZE), at(1 - ((e.clientY - r.top) * k - 6) / SIZE)]; };

  svg.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const i = e.target.dataset?.point;
    const p = points();
    if (i === undefined || p.length <= 2) return;
    p.splice(Number(i), 1);
    node.values[key()] = write(p);
    draw();
    changed(true);
  });
  let last = { i: -1, at: 0 };
  svg.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    e.preventDefault();
    const p = points().sort((a, b) => a[0] - b[0]);
    let i = e.target.dataset?.point === undefined ? -1 : Number(e.target.dataset.point);
    // The second of two quick presses; `dblclick` would not come, as each press draws anew.
    if (!first && i >= 0 && last.i === i && e.timeStamp - last.at < 400) { p[i][2] = KINDS[(KINDS.indexOf(p[i][2]) + 1) % 3]; last.i = -1; node.values[key()] = write(p); draw(); changed(true); return; }
    last = { i, at: e.timeStamp };
    if (i < 0) { const q = place(e); i = p.findIndex((r) => r[0] > q[0]); if (i < 0) i = p.length; p.splice(i, 0, q); }
    svg.setPointerCapture(e.pointerId);
    const move = (ev, final) => {
      const q = place(ev);
      // A point stays between its neighbours, so the curve stays a curve.
      q[0] = Math.max(i > 0 ? p[i - 1][0] + 0.005 : 0, Math.min(i + 1 < p.length ? p[i + 1][0] - 0.005 : 1, q[0]));
      p[i] = [...q, p[i][2]];
      node.values[key()] = write(p);
      draw();
      changed(final);
    };
    const onMove = (ev) => move(ev, false);
    const onUp = (ev) => { svg.removeEventListener('pointermove', onMove); svg.removeEventListener('pointerup', onUp); move(ev, true); };
    svg.addEventListener('pointermove', onMove);
    svg.addEventListener('pointerup', onUp);
  });
  draw();
  return h('div', { className: 'curve-box' }, tabs, svg);
}
