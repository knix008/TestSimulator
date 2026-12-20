// The colour curve in a node: drag a point, click the line to add one, right-click one to take it out.
import { curveAt } from '../core/nodes-comp.js';
import { h } from './dom.js';
import { t } from './i18n.js';

const NS = 'http://www.w3.org/2000/svg';
const SIZE = 160;
const CHANNELS = [['curve', 'C', '#d0d0d0', 'Combined', '전체'], ['curveR', 'R', '#e05555', 'Red', '빨강'], ['curveG', 'G', '#5cb85c', 'Green', '초록'], ['curveB', 'B', '#5c8ee0', 'Blue', '파랑']];
const read = (text) => [...String(text ?? '').matchAll(/(-?[\d.]+)\s*,\s*(-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
const write = (points) => points.map((p) => p.map((x) => Number(x.toFixed(4))).join(',')).join(' ');
const chosen = new Map(); // node id → channel shown

export function curveWidget(node, changed) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `-6 -6 ${SIZE + 12} ${SIZE + 12}`);
  svg.setAttribute('class', 'curve-widget');
  svg.dataset.testid = `curve-${node.type}`;
  const tabs = h('div', { className: 'curve-tabs' });
  const key = () => chosen.get(node.id) ?? 'curve';
  const points = () => { const p = read(node.values[key()]); return p.length >= 2 ? p : [[0, 0], [1, 1]]; };
  const el = (name, attrs) => { const e = document.createElementNS(NS, name); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };

  const draw = () => {
    const p = points();
    const colour = CHANNELS.find((c) => c[0] === key())[2];
    const parts = [el('rect', { x: 0, y: 0, width: SIZE, height: SIZE, class: 'curve-back' })];
    for (let i = 1; i < 4; i++) parts.push(el('path', { d: `M${(i * SIZE) / 4},0V${SIZE}M0,${(i * SIZE) / 4}H${SIZE}`, class: 'curve-grid' }));
    const line = Array.from({ length: 65 }, (_, i) => `${(i / 64) * SIZE},${(1 - Math.max(0, Math.min(1, curveAt(p, i / 64)))) * SIZE}`).join(' ');
    parts.push(el('polyline', { points: line, fill: 'none', stroke: colour, 'stroke-width': 2 }));
    p.forEach(([x, y], i) => parts.push(el('circle', { cx: x * SIZE, cy: (1 - y) * SIZE, r: 4.5, fill: colour, class: 'curve-point', 'data-point': i })));
    svg.replaceChildren(...parts);
    tabs.replaceChildren(...CHANNELS.map(([k, label, c, en, ko]) => h('button', { className: `curve-tab${k === key() ? ' active' : ''}`, style: { color: c }, title: t(en, ko), dataset: { testid: `curve-tab-${label}` }, onClick: () => { chosen.set(node.id, k); draw(); } }, label)),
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
      // A point stays between its neighbours, so the curve stays a curve.
      q[0] = Math.max(i > 0 ? p[i - 1][0] + 0.005 : 0, Math.min(i + 1 < p.length ? p[i + 1][0] - 0.005 : 1, q[0]));
      p[i] = q;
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
