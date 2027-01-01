// Text of a spreadsheet's cells or a presentation's text boxes for tools written for words (Hanja):
// { text, replace(text), convert(fn) } — `text` is the selection, the word at the caret, or everything
// in the chosen cell or text box; `convert` goes over every chosen cell or element.
import { editRuns } from './ui/spell.js';
import { wordAround } from './wordplus.js';

export function textHost(editor) {
  if (!editor) return null;
  return editor.input && editor.cellInput ? sheetHost(editor) : editor.pres ? slideHost(editor) : null;
}

function sheetHost(e) {
  if (e.mode !== 'ready') {
    // Typing in a cell: the selection or the word at the caret of the entry.
    const input = document.activeElement === e.bar ? e.bar : e.input;
    let [a, b] = [input.selectionStart, input.selectionEnd];
    if (a === b) {
      while (a > 0 && /[\p{L}\p{M}\p{N}]/u.test(input.value[a - 1])) a -= 1;
      while (b < input.value.length && /[\p{L}\p{M}\p{N}]/u.test(input.value[b])) b += 1;
    }
    const replace = (text) => { input.setRangeText(text, a, b, 'end'); input.dispatchEvent(new Event('input', { bubbles: true })); input.focus(); return true; };
    const text = input.value.slice(a, b);
    return { text, replace, convert: (fn) => replace(fn(text)) };
  }
  const { r, c } = e.sel.active;
  const sheet = e.sheetIndex;
  const typed = (row, col) => { const s = e.cellInput(row, col); return s.startsWith('=') ? '' : s; };
  return {
    text: typed(r, c),
    replace: (text) => e.apply('hanja', [{ op: 'set', sheet, r, c, input: text }]),
    convert(fn) {
      const ops = [];
      for (const { r1, c1, r2, c2 } of e.usedRanges()) {
        for (let row = r1; row <= r2; row += 1) for (let col = c1; col <= c2; col += 1) {
          const was = typed(row, col);
          const now = was && fn(was);
          if (now !== was) ops.push({ op: 'set', sheet, r: row, c: col, input: now });
        }
      }
      return ops.length ? e.apply('hanja', ops) : false;
    },
  };
}

const textOf = (p) => (p.runs ?? []).map((r) => r.text ?? '').join('');

/** Changes a paragraph's text and keeps the formatting of what stays the same. */
function rewrite(p, to) {
  const from = textOf(p);
  let a = 0;
  while (a < from.length && a < to.length && from[a] === to[a]) a += 1;
  let z = 0;
  while (z < from.length - a && z < to.length - a && from[from.length - 1 - z] === to[to.length - 1 - z]) z += 1;
  if (from !== to) editRuns(p.runs, { at: a, len: from.length - a - z, to: to.slice(a, to.length - z) });
}

function slideHost(e) {
  const box = e.editing?.box;
  if (box) {
    const sel = getSelection();
    let range = sel.rangeCount && box.contains(sel.getRangeAt(0).startContainer) ? sel.getRangeAt(0).cloneRange() : null;
    if (range?.collapsed) range = wordAround(range.startContainer, range.startOffset, box);
    if (!range) return null;
    const para = (n) => (n.nodeType === 1 ? n : n.parentElement).closest('.sp-para');
    const text = range.toString();
    const replace = (now) => {
      if (para(range.startContainer) !== para(range.endContainer)) return false;
      e.correct(range, now);
      return true;
    };
    return { text: para(range.startContainer) === para(range.endContainer) ? text : '', replace, convert: (fn) => replace(fn(text)) };
  }
  const bodies = () => e.selected.flatMap((el) => [el.text, ...(el.table?.rows ?? []).flat().map((cell) => cell.text)]).flatMap((b) => b?.paragraphs ?? []);
  if (!bodies().length) return null;
  const write = (texts) => {
    if (bodies().every((p, i) => textOf(p) === texts[i])) return false;
    e.change('hanja', () => bodies().forEach((p, i) => rewrite(p, texts[i] ?? '')));
    return true;
  };
  const first = () => bodies().map(textOf);
  return { text: first().join('\n'), replace: (text) => write(text.split('\n')), convert: (fn) => write(first().map(fn)) };
}
