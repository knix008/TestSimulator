// Pointing at cells for a window that asks for references: while the window is open a press or a drag on the grid
// writes the range into its field, on any sheet of the workbook. `e.picker` is what the editor gives the pointer to.
import { SheetEditor } from './sheeteditor.js';
import { canInsertRef, formulaRefs, norm, rangeName, MAX_ROWS, MAX_COLS } from './refs.js';

const COLORS = ['#2563eb', '#dc2626', '#9333ea', '#16a34a', '#ea580c', '#0891b2'];

/** A range as a formula on sheet `home` names it. */
export function refName(e, range, home) {
  const name = rangeName(range);
  return e.sheetIndex === home ? name : `${e.quotedSheet(e.sheet.name)}!${name}`;
}

/** What a press at `hit` stands for: a cell, a whole column or a whole row. */
const spanOf = (a, b) => (a.header === 'col' ? { r1: 0, r2: MAX_ROWS - 1, c1: a.c, c2: b.c } : a.header === 'row' ? { c1: 0, c2: MAX_COLS - 1, r1: a.r, r2: b.r } : { r1: a.r, c1: a.c, r2: b.r, c2: b.c });

/**
 * Gives the pointer of editor `e` to a window. `field()`: the text field that takes the references (it keeps the
 * focus). Returns what ends it; the sheet that was shown comes back then.
 */
export function pickCells(e, field) {
  const home = e.sheetIndex;
  let last = null; // the reference put in last: { el, start, end }
  const put = (range, again) => {
    const el = field();
    if (!el) return;
    const text = el.value;
    let from = el.selectionStart ?? text.length; let to = el.selectionEnd ?? from;
    const mine = last?.el === el && last.end <= text.length && last.text === text.slice(last.start, last.end);
    if (mine && (again || (from === last.end && to === last.end))) { from = last.start; to = last.end; } else if (from === to && !(canInsertRef(`=${text}`, from + 1))) { from = 0; to = text.length; }
    const name = refName(e, range, home);
    el.setRangeText(name, from, to, 'end');
    last = { el, start: from, end: from + name.length, text: name };
    el.dispatchEvent(new Event('input', { bubbles: true }));
    e.draw();
  };
  const picker = {
    home,
    get text() { return field()?.value ?? ''; },
    down(event, p) {
      const a = e.hit(p.x, p.y);
      if (a.header === 'corner') return;
      put(norm(spanOf(a, a)), false);
      const move = (ev) => {
        const q = e.viewPoint(ev);
        if (q.x > e.viewW - 24) e.scrollX += 20; else if (q.x < e.hw && a.header !== 'row') e.scrollX -= 20;
        if (q.y > e.viewH - 24) e.scroller.scrollTop += 16; else if (q.y < e.hh && a.header !== 'col') e.scroller.scrollTop -= 16;
        put(norm(spanOf(a, e.hit(Math.max(q.x, e.hw + 1), Math.max(q.y, e.hh + 1)))), true);
      };
      const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); field()?.focus({ preventScroll: true }); };
      addEventListener('pointermove', move);
      addEventListener('pointerup', up);
    },
  };
  e.picker = picker;
  e.el.classList.add('picking');
  e.draw();
  return () => {
    if (e.picker !== picker) return;
    e.picker = null;
    e.el.classList.remove('picking');
    if (e.el.isConnected && e.sheetIndex !== home) e.showSheet(home);
    e.draw();
  };
}

/** The references of the field, each in its colour on the sheet it names. */
SheetEditor.hooks.over.push((e, ctx) => {
  if (!e.picker) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(e.hw, e.hh, e.viewW - e.hw, e.viewH - e.hh);
  ctx.clip();
  formulaRefs(`=${e.picker.text}`).forEach((ref, i) => {
    const at = ref.sheet ? e.book.sheets.findIndex((s) => s.name.toLowerCase() === ref.sheet.toLowerCase()) : e.picker.home;
    if (at !== e.sheetIndex) return;
    const box = e.boxOf(ref.range);
    const color = COLORS[i % COLORS.length];
    ctx.fillStyle = `${color}18`;
    ctx.fillRect(box.x, box.y, box.w, box.h);
    ctx.strokeStyle = color; ctx.lineWidth = 2;
    ctx.setLineDash([5, 3]);
    ctx.strokeRect(box.x + 1, box.y + 1, box.w - 2, box.h - 2);
  });
  ctx.restore();
});
