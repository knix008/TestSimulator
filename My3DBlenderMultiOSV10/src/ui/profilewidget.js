// The shape of a bevel, drawn by hand: drag a point, click the line to add one, right-click one to take it out, press one twice to change its corner.
import { defaultProfile, profilePoints, PROFILE_PRESETS } from '../core/bevelprofile.js';
import { h } from './dom.js';
import { t } from './i18n.js';
import { row, select } from './widgets.js';
import { toggle } from './physicsui.js';

const NS = 'http://www.w3.org/2000/svg';
const SIZE = 160;
const NAMES = { LINE: ['Line', '직선'], SUPPORTS: ['Support Loops', '지지 루프'], CORNICE: ['Cornice Moulding', '코니스 몰딩'], CROWN: ['Crown Moulding', '크라운 몰딩'], STEPS: ['Steps', '계단'] };
const round = (x) => Number(x.toFixed(4));
const held = (x) => Math.max(0, Math.min(1, x));

/** Rows for `target[key]`; `steps` is how many the bevel takes, for the preset of steps and the marks. */
export function profileWidget(target, key, changed, { steps = 8 } = {}) {
  const profile = () => (target[key] ??= defaultProfile());
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `-6 -6 ${SIZE + 12} ${SIZE + 12}`);
  svg.setAttribute('class', 'curve-widget');
  svg.dataset.testid = `profile-${key}`;
  const el = (name, attrs) => { const e = document.createElementNS(NS, name); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
  const at = ([x, y]) => `${x * SIZE},${(1 - y) * SIZE}`;
  const draw = () => {
    const p = profile();
    const parts = [el('rect', { x: 0, y: 0, width: SIZE, height: SIZE, class: 'curve-back' })];
    for (let i = 1; i < 4; i++) parts.push(el('path', { d: `M${(i * SIZE) / 4},0V${SIZE}M0,${(i * SIZE) / 4}H${SIZE}`, class: 'curve-grid' }));
    parts.push(el('polyline', { points: profilePoints({ points: p.points, straight: true }, Math.max(64, p.points.length * 12)).map(at).join(' '), fill: 'none', stroke: '#d0d0d0', 'stroke-width': 2 }));
    for (const [x, y] of profilePoints(p, Math.max(1, steps))) parts.push(el('circle', { cx: x * SIZE, cy: (1 - y) * SIZE, r: 2, fill: 'var(--accent)' }));
    p.points.forEach((q, i) => parts.push(q.h1 === 'VECTOR' && q.h2 === 'VECTOR' ? el('rect', { x: q.x * SIZE - 4, y: (1 - q.y) * SIZE - 4, width: 8, height: 8, fill: '#d0d0d0', class: 'curve-point', 'data-point': i }) : el('circle', { cx: q.x * SIZE, cy: (1 - q.y) * SIZE, r: 4.5, fill: '#d0d0d0', class: 'curve-point', 'data-point': i })));
    svg.replaceChildren(...parts);
  };
  const place = (e) => { const r = svg.getBoundingClientRect(); const k = (SIZE + 12) / r.width; return [held(((e.clientX - r.left) * k - 6) / SIZE), held(1 - ((e.clientY - r.top) * k - 6) / SIZE)]; };
  const inner = (i) => i > 0 && i < profile().points.length - 1;
  const done = (final) => { profile().preset = 'CUSTOM'; draw(); changed(final); };
  svg.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const i = Number(e.target.dataset?.point ?? -1);
    if (inner(i)) { profile().points.splice(i, 1); done(true); }
  });
  let last = { i: -1, at: 0 };
  svg.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    e.preventDefault();
    const list = profile().points;
    let i = Number(e.target.dataset?.point ?? -1);
    if (i >= 0 && last.i === i && e.timeStamp - last.at < 400) {
      const sharp = list[i].h1 === 'VECTOR' && list[i].h2 === 'VECTOR';
      list[i] = { x: list[i].x, y: list[i].y, h1: sharp ? 'AUTO' : 'VECTOR', h2: sharp ? 'AUTO' : 'VECTOR' };
      last.i = -1;
      done(true);
      return;
    }
    last = { i, at: e.timeStamp };
    let moved = false;
    if (i < 0) {
      // A new point goes into the piece it lies nearest to.
      const q = place(e);
      let best = Infinity;
      for (let k = 0; k + 1 < list.length; k++) {
        const [a, b] = [list[k], list[k + 1]];
        const d = [b.x - a.x, b.y - a.y];
        const s = held(((q[0] - a.x) * d[0] + (q[1] - a.y) * d[1]) / (d[0] ** 2 + d[1] ** 2 || 1));
        const far = Math.hypot(a.x + d[0] * s - q[0], a.y + d[1] * s - q[1]);
        if (far < best) { best = far; i = k + 1; }
      }
      list.splice(i, 0, { x: round(q[0]), y: round(q[1]), h1: 'AUTO', h2: 'AUTO' });
      moved = true;
      draw();
    }
    // The two ends stay where the sides of the edge are.
    if (!inner(i)) return;
    svg.setPointerCapture(e.pointerId);
    const move = (ev) => {
      if (!moved && ev.clientX === e.clientX && ev.clientY === e.clientY) return;
      moved = true;
      const [x, y] = place(ev).map(round);
      const p = list[i];
      const [dx, dy] = [x - p.x, y - p.y];
      // Handles of its own come along.
      for (const side of ['left', 'right']) if (p[side]) p[side] = [p[side][0] + dx, p[side][1] + dy];
      Object.assign(p, { x, y });
      done(false);
    };
    const up = () => { svg.removeEventListener('pointermove', move); svg.removeEventListener('pointerup', up); svg.removeEventListener('pointercancel', up); if (moved) done(true); };
    svg.addEventListener('pointermove', move);
    svg.addEventListener('pointerup', up);
    svg.addEventListener('pointercancel', up);
  });
  draw();
  const p = profile();
  const flip = () => { p.points = p.points.map((q) => ({ x: q.y, y: q.x, h1: q.h2, h2: q.h1, ...(q.right ? { left: [q.right[1], q.right[0]] } : {}), ...(q.left ? { right: [q.left[1], q.left[0]] } : {}) })).reverse(); done(true); };
  return [
    row(t('Preset', '미리 만든 모양'), select({ value: p.preset in NAMES ? p.preset : 'CUSTOM', testid: `profile-preset-${key}`, options: [...Object.entries(NAMES).map(([k, n]) => [k, t(...n)]), ...(p.preset in NAMES ? [] : [['CUSTOM', t('Custom', '직접 그린 모양')]])], onChange: (v) => { if (v in NAMES) { p.preset = v; p.points = PROFILE_PRESETS[v](Math.max(1, Math.ceil(steps / 2))); draw(); changed(true); } } })),
    h('div', { className: 'curve-box' }, svg, h('div', { className: 'curve-tabs' },
      h('button', { type: 'button', className: 'curve-tab reset', title: t('Swap the two ends', '양 끝을 서로 바꾸기'), dataset: { testid: `profile-flip-${key}` }, onClick: flip }, t('Flip', '뒤집기')),
      h('button', { type: 'button', className: 'curve-tab reset', title: t('Back to a straight line', '직선으로 되돌리기'), dataset: { testid: `profile-reset-${key}` }, onClick: () => { target[key] = defaultProfile(); draw(); changed(true); } }, t('Reset', '초기화')))),
    toggle({ value: Boolean(p.straight), label: t('Steps on Straight Pieces', '곧은 부분도 나누기'), testid: `profile-straight-${key}`, onChange: (v) => { p.straight = v; draw(); changed(true); } }),
    toggle({ value: Boolean(p.even), label: t('Even Steps', '같은 길이로 나누기'), testid: `profile-even-${key}`, onChange: (v) => { p.even = v; draw(); changed(true); } }),
  ];
}
