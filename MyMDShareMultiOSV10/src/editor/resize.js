// Pictures and tables changed with the mouse in the live preview.
//
// Pictures: drag the right edge or the corner handle to set the width (written as ![[pic.png|320]] or
// ![alt|320](pic.png)); drag the picture itself to move it to another line (a line before or after the
// line under the pointer). Tables: drag a column's right border to share the width between it and the
// next column, the last column's border or the corner handle to set the table's width. The sizes go
// into the size line above the table (domain/tablesize.js). Each change is one undo step.
import { normalizeCols, parseTableSize, tableSizeLine } from '../domain/tablesize.js';

const EDGE = 7;
const CORNER = 14;
const MIN_IMAGE = 24;
const MIN_COL = 32;

export function attachResizers(editor) {
  const el = editor.el;
  let drag = null;

  const lp = () => el.classList.contains('lp');
  const pictureOf = (target) => {
    const img = target.closest?.('.w-embed img');
    if (!img || img.closest('.w-region') || !el.contains(img)) return null;
    const widget = img.closest('.w-embed');
    return { img, widget, line: editor.lineIndexOf(widget), from: Number(widget.dataset.from) };
  };
  const pictureHit = (p, x, y) => {
    const r = p.img.getBoundingClientRect();
    if (r.right - x <= CORNER && r.bottom - y <= CORNER) return 'corner';
    if (r.right - x <= EDGE) return 'edge';
    return 'move';
  };
  const tableOf = (target) => {
    const table = target.closest?.('.w-region-table table');
    if (!table || !el.contains(table)) return null;
    return { table, region: table.closest('.w-region') };
  };
  const tableHit = (t, target, x, y) => {
    const r = t.table.getBoundingClientRect();
    if (r.right - x <= CORNER && r.bottom - y <= CORNER && r.right >= x && r.bottom >= y) return { kind: 'corner' };
    const cell = target.closest?.('th, td');
    if (!cell) return null;
    const c = cell.getBoundingClientRect();
    if (c.right - x <= EDGE && c.right - x >= -2) return { kind: 'col', col: cell.cellIndex };
    if (x - c.left <= EDGE && cell.cellIndex > 0) return { kind: 'col', col: cell.cellIndex - 1 };
    return null;
  };

  const onMove = (e) => {
    if (drag || !lp()) return;
    const p = pictureOf(e.target);
    if (p) { p.img.dataset.hit = pictureHit(p, e.clientX, e.clientY); return; }
    const t = tableOf(e.target);
    const hit = t ? tableHit(t, e.target, e.clientX, e.clientY) : null;
    for (const r of el.querySelectorAll('.w-region[data-hit]')) if (!hit || r !== t.region) delete r.dataset.hit;
    if (hit) t.region.dataset.hit = hit.kind;
  };
  const onLeave = (e) => { if (e.target.dataset?.hit && e.target.tagName === 'IMG') delete e.target.dataset.hit; };

  const onDown = (e) => {
    if (e.button !== 0 || !lp()) return;
    const p = pictureOf(e.target);
    if (p && p.line >= 0) { e.preventDefault(); e.stopPropagation(); startPicture(p, e); return; }
    const t = tableOf(e.target);
    if (t) {
      const hit = tableHit(t, e.target, e.clientX, e.clientY);
      if (hit) { e.preventDefault(); e.stopPropagation(); startTable(t, hit, e); }
    }
  };

  // ── pictures

  function select(widget) {
    for (const w of el.querySelectorAll('.w-embed.is-picked')) if (w !== widget) w.classList.remove('is-picked');
    widget?.classList.add('is-picked');
  }

  function startPicture(p, e) {
    const hit = pictureHit(p, e.clientX, e.clientY);
    const start = { x: e.clientX, y: e.clientY, width: p.img.getBoundingClientRect().width };
    const max = Math.max(MIN_IMAGE, el.clientWidth - 8);
    let moved = false;
    let marker = null;
    let target = null;
    select(p.widget);
    drag = { kind: 'picture' };
    const move = (ev) => {
      if (!moved && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 4) return;
      moved = true;
      if (hit !== 'move') {
        const width = Math.round(Math.max(MIN_IMAGE, Math.min(max, start.width + ev.clientX - start.x)));
        p.img.style.width = `${width}px`;
        p.img.style.height = 'auto';
        p.img.dataset.size = String(width);
        return;
      }
      target = dropTarget(ev.clientX, ev.clientY);
      if (!marker) { marker = el.ownerDocument.createElement('div'); marker.className = 'md-drop-line'; el.ownerDocument.body.append(marker); p.widget.classList.add('is-moving'); }
      if (target) {
        const box = el.getBoundingClientRect();
        Object.assign(marker.style, { left: `${box.left + 4}px`, width: `${box.width - 8}px`, top: `${target.y - 1}px`, display: 'block' });
      } else marker.style.display = 'none';
    };
    const up = () => {
      el.ownerDocument.removeEventListener('mousemove', move, true);
      el.ownerDocument.removeEventListener('mouseup', up, true);
      marker?.remove();
      p.widget.classList.remove('is-moving');
      drag = null;
      if (!moved) return;
      if (hit !== 'move') editor.resizeEmbed(p.line, p.from, Number(p.img.dataset.size));
      else if (target) editor.moveEmbed(p.line, p.from, target.line, target.after);
    };
    el.ownerDocument.addEventListener('mousemove', move, true);
    el.ownerDocument.addEventListener('mouseup', up, true);
  }

  /** The line a dragged picture would land next to: { line, after, y } (y = the marker's height on screen). */
  function dropTarget(x, y) {
    const box = el.getBoundingClientRect();
    const probe = el.ownerDocument.elementFromPoint(Math.min(Math.max(x, box.left + 8), box.right - 8), y);
    let node = probe && el.contains(probe) ? probe : null;
    if (!node) {
      if (y > box.bottom - 4 || y > (el.lastElementChild?.getBoundingClientRect().bottom ?? 0)) {
        const last = [...el.children].reverse().find((n) => n.offsetParent && (n.classList.contains('ln') || n.classList.contains('w-region')));
        node = last;
      }
      if (!node) return null;
    }
    const region = node.closest('.w-region');
    let from;
    let to;
    let rect;
    if (region) {
      const r = editor.blocks.regions[Number(region.dataset.region)];
      if (!r) return null;
      from = r.from;
      to = r.to;
      rect = region.getBoundingClientRect();
    } else {
      const ln = node.closest('.ln');
      if (!ln) return null;
      from = to = Number(ln.dataset.i);
      rect = ln.getBoundingClientRect();
    }
    const after = y > rect.top + rect.height / 2;
    return { line: after ? to : from, after, y: after ? rect.bottom : rect.top };
  }

  // ── tables

  function startTable(t, hit, e) {
    const { table, region } = t;
    const r = editor.blocks.regions[Number(region.dataset.region)];
    if (!r) return;
    const head = table.rows[0];
    if (!head) return;
    const box = region.getBoundingClientRect();
    const container = Math.max(100, box.width);
    const widths = [...head.cells].map((c) => c.getBoundingClientRect().width);
    const startX = e.clientX;
    const startTotal = widths.reduce((a, b) => a + b, 0);
    const startWidths = [...widths];
    table.querySelector('colgroup')?.remove();
    table.style.tableLayout = 'fixed';
    table.style.width = `${startTotal}px`;
    [...head.cells].forEach((c, k) => { c.style.width = `${widths[k]}px`; });
    region.dataset.hit = hit.kind;
    region.classList.add('is-sizing');
    drag = { kind: 'table' };
    let moved = false;
    const move = (ev) => {
      const dx = ev.clientX - startX;
      if (Math.abs(dx) >= 2) moved = true;
      let total = startTotal;
      if (hit.kind === 'corner' || hit.col === widths.length - 1) {
        total = Math.max(MIN_COL * widths.length, Math.min(container, startTotal + dx));
        if (hit.kind === 'corner') for (let k = 0; k < widths.length; k++) widths[k] = (startWidths[k] / startTotal) * total;
        else {
          widths[hit.col] = Math.max(MIN_COL, startWidths[hit.col] + (total - startTotal));
          total = widths.reduce((a, b) => a + b, 0);
        }
      } else {
        const pair = startWidths[hit.col] + startWidths[hit.col + 1];
        widths[hit.col] = Math.max(MIN_COL, Math.min(pair - MIN_COL, startWidths[hit.col] + dx));
        widths[hit.col + 1] = pair - widths[hit.col];
      }
      table.style.width = `${total}px`;
      [...head.cells].forEach((c, k) => { c.style.width = `${widths[k]}px`; });
    };
    const up = () => {
      el.ownerDocument.removeEventListener('mousemove', move, true);
      el.ownerDocument.removeEventListener('mouseup', up, true);
      region.classList.remove('is-sizing');
      drag = null;
      if (!moved) { editor.renderAll(); return; }
      const total = widths.reduce((a, b) => a + b, 0);
      const old = r.sized ? parseTableSize(editor.lines[r.from]) : null;
      const width = Math.round((total / container) * 100);
      const size = { width: width >= 99 && !old?.width ? null : Math.min(100, width), cols: normalizeCols(widths) };
      editor.setTableSize(r, tableSizeLine(size));
    };
    el.ownerDocument.addEventListener('mousemove', move, true);
    el.ownerDocument.addEventListener('mouseup', up, true);
  }

  el.addEventListener('mousemove', onMove);
  el.addEventListener('mouseout', onLeave);
  el.addEventListener('mousedown', onDown, true);
  el.addEventListener('dblclick', (e) => {
    const p = pictureOf(e.target);
    if (!p || p.line < 0) return;
    // Into the picture's text.
    e.preventDefault();
    editor.focus();
    editor.setSelection({ line: p.line, ch: p.from });
  });
  const unpick = (e) => { if (!e.target.closest?.('.w-embed')) select(null); };
  // Clicking elsewhere in the note or leaving it drops the picked picture (also after the note moved to
  // a window of its own, so these are on the editor itself).
  const drop = () => select(null);
  el.addEventListener('mousedown', unpick, true);
  el.addEventListener('blur', drop);
  return () => { el.removeEventListener('mousedown', unpick, true); el.removeEventListener('blur', drop); };
}

/** The embed starting at ch `from` of a line: { from, to, kind: 'wiki' | 'md', target, label } or null. */
export function embedAt(text, from) {
  const rest = text.slice(from);
  let m = /^!\[\[([^\]\n]+)\]\]/.exec(rest);
  if (m) {
    const bar = m[1].indexOf('|');
    return { from, to: from + m[0].length, kind: 'wiki', target: bar >= 0 ? m[1].slice(0, bar) : m[1], label: bar >= 0 ? m[1].slice(bar + 1) : '' };
  }
  m = /^!\[([^\]\n]*)\]\(([^)\n]*)\)/.exec(rest);
  if (m) return { from, to: from + m[0].length, kind: 'md', target: m[2], label: m[1] };
  return null;
}

/** The embed's text with a new width. */
export function sizedEmbed(embed, width) {
  const w = Math.max(1, Math.round(width));
  // A wiki embed's label is its size (a picture shows no other label).
  if (embed.kind === 'wiki') return `![[${embed.target}|${w}]]`;
  const alt = embed.label.replace(/\|\d+(?:x\d+)?$/, '');
  return `![${alt}|${w}](${embed.target})`;
}
