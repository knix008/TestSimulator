// The drawings of a page (lines, boxes, curves, colour blends): picked with their own tool one by one, with
// Shift several, or with a frame pulled around them; moved, sized, turned, recoloured and removed.
import { pointerDrag, escapeHtml } from '../ui/dom.js';
import { section, row, num, color, actions } from '../office/panel.js';
import { swatchMenu } from '../office/common.js';
import { showMenu } from '../ui/menu.js';
import { shapesToPage } from './pdfclip.js';
import { formDialog } from './pdfdialog.js';

import { t } from '../i18n.js';

const round = (r) => r.map((v) => Math.round(v * 100) / 100);

/** A dashed frame with a grip at each corner (as the picture tool has it). */
export function frameSvg([x, y, w, h], grips, cls) {
  return `<rect class="pdf-image-sel ${cls}" x="${x}" y="${y}" width="${w}" height="${h}"/>${grips ? [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].map(([a, b]) => `<rect class="pdf-annot-grip" x="${a - 3}" y="${b - 3}" width="6" height="6"/>`).join('') : ''}`;
}

/** The corner of a frame under the pointer: 'nw' … 'se'. */
export function gripAt(e, at, [x, y, w, h]) {
  const near = 7 / Math.min(1, e.scale);
  const corner = { nw: [x, y], ne: [x + w, y], sw: [x, y + h], se: [x + w, y + h] };
  return Object.keys(corner).find((k) => Math.abs(at.x - corner[k][0]) < near && Math.abs(at.y - corner[k][1]) < near);
}

/** A frame pulled to another place, or at a corner to another size (Shift: without keeping its shape).
 * `done(box, event, corner)` at the end; the box is null when it was only pressed. */
export function pullFrame(e, event, at, start, cls, done) {
  const [x, y, w, h] = start;
  const grip = gripAt(e, at, start);
  const svg = at.node.querySelector(`.pdf-image-sel.${cls}`);
  let rect = null;
  pointerDrag(event, {
    move: (dx, dy, ev) => {
      const mx = dx / e.scale; const my = dy / e.scale;
      if (!grip) rect = [x + mx, y + my, w, h];
      else {
        // A level or upright line has no other side to stretch.
        let nw = w < 0.01 ? w : Math.max(1, grip.includes('e') ? w + mx : w - mx);
        let nh = h < 0.01 ? h : Math.max(1, grip.includes('s') ? h + my : h - my);
        if (!ev?.shiftKey && w >= 0.01 && h >= 0.01) { const k = Math.max(nw / w, nh / h); nw = w * k; nh = h * k; }
        rect = [grip.includes('e') ? x : x + w - nw, grip.includes('s') ? y : y + h - nh, nw, nh];
      }
      ['x', 'y', 'width', 'height'].forEach((k, i) => svg?.setAttribute(k, rect[i]));
    },
    end: (ev) => done(rect, ev, grip),
  });
}

const union = (list) => {
  const x = Math.min(...list.map((s) => s.rect[0])); const y = Math.min(...list.map((s) => s.rect[1]));
  return [x, y, Math.max(...list.map((s) => s.rect[0] + s.rect[2])) - x, Math.max(...list.map((s) => s.rect[1] + s.rect[3])) - y];
};

function choose(e, page, list) {
  const old = e.shapes?.page;
  e.shapes = list.length ? { page, list, rect: union(list) } : null;
  if (old !== undefined && old !== page) e.drawAnnots(old);
  e.drawAnnots(page);
  e.ctx.refresh(e, 'selection');
}
export function dropShapes(e) {
  if (!e.shapes) return;
  const { page } = e.shapes;
  e.shapes = null;
  e.drawAnnots(page);
}
const ask = (e, page, more) => e.ctx.core('pdf.shapes', { id: e.doc.id, page, ...more });

/** The drawing under a point; pressed again, the one below it. `add`: to those picked already (or out of them). */
export async function pickShape(e, at, { add = false, back = false } = {}) {
  const list = await ask(e, at.page, { at: [at.x, at.y], near: Math.max(1.5, 4 / e.scale), back });
  const had = e.shapes?.page === at.page ? e.shapes.list : [];
  if (add) {
    const hit = list[0];
    if (hit) choose(e, at.page, had.some((s) => s.key === hit.key) ? had.filter((s) => s.key !== hit.key) : [...had, hit]);
    return;
  }
  const k = had.length === 1 ? list.findIndex((s) => s.key === had[0].key) : -1;
  choose(e, at.page, list.length ? [list[(k + 1) % list.length]] : []);
}
export async function pickShapesIn(e, page, rect, add = false) {
  const list = await ask(e, page, { rect });
  const had = add && e.shapes?.page === page ? e.shapes.list : [];
  choose(e, page, [...had, ...list.filter((s) => !had.some((x) => x.key === s.key))]);
}

/** Picks the drawings with these keys (those just put on a page). */
export async function chooseShapes(e, page, keys) { choose(e, page, keys.length ? await ask(e, page, { keys }) : []); }

/** A point of the screen on a page node, in the page's own pixels (the page may be turned in the view). */
export function localPoint(node, cx, cy) {
  const box = node.getBoundingClientRect();
  const turn = Number(node.dataset.turn || 0);
  if (!turn) return [cx - box.left, cy - box.top];
  const dx = cx - (box.left + box.width / 2); const dy = cy - (box.top + box.height / 2);
  const a = (-turn * Math.PI) / 180;
  return [dx * Math.cos(a) - dy * Math.sin(a) + node.offsetWidth / 2, dx * Math.sin(a) + dy * Math.cos(a) + node.offsetHeight / 2];
}

/** The page under the pointer, with the place on it. */
export function pageUnder(e, event) {
  const node = document.elementsFromPoint(event.clientX, event.clientY).map((x) => x.closest('.pdf-page')).find((x) => x && e.pagesEl.contains(x));
  if (!node) return null;
  const [x, y] = localPoint(node, event.clientX, event.clientY);
  return { page: Number(node.dataset.page), x: x / e.scale, y: y / e.scale };
}

/** A press with the drawing tool. */
export function pressShape(e, event, at) {
  const sel = e.shapes?.page === at.page ? e.shapes : null;
  const r = sel?.rect;
  const pad = 3 / e.scale;
  if (sel && !event.shiftKey && (gripAt(e, at, r) || (at.x >= r[0] - pad && at.y >= r[1] - pad && at.x <= r[0] + r[2] + pad && at.y <= r[1] + r[3] + pad))) {
    // The frame stays in sight over the pages it is pulled across.
    at.node.style.zIndex = '3';
    pullFrame(e, event, at, r, 'pdf-shape-sel', (rect, ev, grip) => {
      at.node.style.zIndex = '';
      if (!rect) { pickShape(e, at); return; }
      const to = grip ? null : pageUnder(e, ev);
      const keep = Boolean(ev?.ctrlKey && !grip);
      if (!to || (to.page === at.page && !keep)) { changeShapes(e, { rect }); return; }
      shapesToPage(e, to.page, [to.x - (at.x - r[0]), to.y - (at.y - r[1]), r[2], r[3]], keep).catch((error) => e.ctx.showError?.(error));
    });
    return;
  }
  const ghost = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  ghost.setAttribute('class', 'pdf-ghost');
  let frame = null;
  pointerDrag(event, {
    move: (dx, dy) => {
      if (!frame) at.node.querySelector('.pdf-annots')?.append(ghost);
      const x = at.x + dx / e.scale; const y = at.y + dy / e.scale;
      frame = [Math.min(at.x, x), Math.min(at.y, y), Math.abs(x - at.x), Math.abs(y - at.y)];
      ['x', 'y', 'width', 'height'].forEach((k, i) => ghost.setAttribute(k, frame[i]));
    },
    end: () => {
      ghost.remove();
      // Alt picks the colour behind the whole page too.
      if (frame) pickShapesIn(e, at.page, frame, event.shiftKey); else pickShape(e, at, { add: event.shiftKey, back: event.altKey });
    },
  });
}

/** One step of the drawings picked: another box, colours, a width, or away. They stay picked. */
export async function changeShapes(e, { rect, angle = 0, ...look }) {
  const sel = e.shapes;
  if (!sel) return false;
  const place = rect || angle ? { from: sel.rect, rect: round(rect ?? sel.rect), angle } : {};
  if (!(await e.edit(look.remove ? 'removeShape' : rect || angle ? 'moveShape' : 'shapeLook', [{ op: 'editShapes', page: sel.page, keys: sel.list.map((s) => s.key), ...place, ...look }]))) return false;
  const keys = e.doc.notes?.find((n) => n.op === 'editShapes')?.keys ?? [];
  if (keys.length) choose(e, sel.page, await ask(e, sel.page, { keys }));
  else e.ctx.refresh(e, 'selection');
  return true;
}

/** Keys while drawings are picked: → whether the key was one of them. */
export function shapeKey(e, event) {
  if (!e.shapes) return false;
  if (event.key === 'Escape') { dropShapes(e); e.ctx.refresh(e, 'selection'); return true; }
  if (event.key === 'Delete' || event.key === 'Backspace') { changeShapes(e, { remove: true }); return true; }
  const way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
  if (!way || event.altKey || event.ctrlKey) return false;
  if (!e.shapeMoving) {
    e.shapeMoving = true;
    const step = event.shiftKey ? 10 : 1; const [x, y, w, h] = e.shapes.rect;
    changeShapes(e, { rect: [x + way[0] * step, y + way[1] * step, w, h] }).finally(() => { e.shapeMoving = false; });
  }
  return true;
}

export function shapesPart(app, { ed, C, has }) {
  const on = { enabled: () => has() && Boolean(ed().shapes) };
  const same = (key) => { const v = new Set((ed().shapes?.list ?? []).map((s) => s[key] ?? 'none')); return v.size === 1 ? [...v][0] : ''; };
  const plain = (v) => (/^#/.test(v) ? v : '');
  const tint = (id, key) => swatchMenu(app.anchor(id), (c) => changeShapes(ed(), { [key]: c || 'none' }), { current: plain(same(key)), none: true });
  const commands = {
    'pdf.shapeFill': C('pdf.shapeFill', 'pdfShapeFill', () => tint('pdf.shapeFill', 'fill'), on),
    'pdf.shapeLine': C('pdf.shapeLine', 'pdfShapeLine', () => tint('pdf.shapeLine', 'stroke'), on),
    'pdf.shapeWidth': C('pdf.shapeWidth', 'pdfShapeWidth', () => showMenu([0.25, 0.5, 1, 1.5, 2, 3, 4, 6, 8].map((w) => ({ label: `${w} pt`, icon: 'pdfShapeWidth', checked: Number(same('width')) === w ? true : undefined, run: () => changeShapes(ed(), { width: w }) })), app.anchor('pdf.shapeWidth')), on),
    'pdf.turnShape': C('pdf.turnShape', 'pdfTurnShape', () => changeShapes(ed(), { angle: 90 }), on),
    'pdf.shapeToPage': C('pdf.shapeToPage', 'pdfShapeToPage', async () => {
      const e = ed();
      const v = await formDialog({ title: t('pdf.shapeToPage').replace(/…$/, ''), icon: 'pdfShapeToPage', fields: [
        { id: 'page', label: t('pdf.page'), icon: 'goTo', type: 'number', value: Math.min(e.pageCount, e.shapes.page + 2), min: 1, max: e.pageCount, autofocus: true },
        { id: 'keep', label: t('pdf.shapeToPage.keep'), icon: 'duplicate', type: 'checkbox', value: false },
      ] });
      const page = Math.round(Number(v?.page)) - 1;
      if (!v || !e.shapes || !(page >= 0 && page < e.pageCount) || (page === e.shapes.page && !v.keep)) return;
      await shapesToPage(e, page, null, v.keep);
    }, on),
    'pdf.duplicatePicked': C('pdf.duplicatePicked', 'duplicate', () => ed().duplicate(), { enabled: () => has() && ed().pickedHere(), key: 'Ctrl+D' }),
    'pdf.deleteShape': C('pdf.deleteShape', 'pdfDeleteShape', () => changeShapes(ed(), { remove: true }), on),
  };
  /** What is picked, for the right panel. */
  function render(e) {
    const { list } = e.shapes;
    const special = (v) => (v === 'pattern' ? t('pdf.shape.pattern') : v === 'other' ? t('pdf.shape.other') : '');
    const tintRow = (glyph, label, key, id, fallback) => row(glyph, label, color(id, plain(same(key)), fallback) + (special(same(key)) ? `<span class="pdf-shape-note">${escapeHtml(special(same(key)))}</span>` : ''));
    const lined = list.some((s) => s.stroke);
    return section('pdfPickShape', list.length > 1 ? t('pdf.shapes.many', { n: list.length }) : t(`pdf.shape.${list[0].kind}`), [
      tintRow('pdfShapeFill', t('pdf.fill'), 'fill', 'shapeFill', '#ffffff'),
      tintRow('pdfShapeLine', t('pdf.shape.lineColor'), 'stroke', 'shapeLine', '#000000'),
      lined ? row('pdfShapeWidth', t('pdf.strokeWidth'), num('shapeWidth', Number(same('width')) || 1, 0, 100, 0.25, 'pt')) : '',
      row('resetSize', t('pdf.shape.size'), `<code>${e.shapes.rect.slice(2).map((v) => Math.round(v / 72 * 254) / 10).join(' × ')} mm</code>`),
      actions([['copy', 'copy', t('cmd.copy')], ['cut', 'cut', t('cmd.cut')], ['pdf.duplicatePicked', 'duplicate', t('pdf.duplicatePicked')], ['pdf.shapeToPage', 'pdfShapeToPage', t('pdf.shapeToPage')], ['pdf.turnShape', 'pdfTurnShape', t('pdf.turnShape')], ['pdf.deleteShape', 'pdfDeleteShape', t('action.delete')]]),
    ].join(''));
  }
  function field(key, value) {
    const look = { shapeFill: 'fill', shapeLine: 'stroke' }[key];
    if (look) changeShapes(ed(), { [look]: value || 'none' });
    else if (key === 'shapeWidth') { if (Number(value) >= 0) changeShapes(ed(), { width: Number(value) }); } else return false;
    return true;
  }
  return { commands, render, field };
}
