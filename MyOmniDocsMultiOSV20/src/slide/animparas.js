// Effects on some paragraphs of a text: which ones the writer has selected, and where they are after the
// text was written over (an effect stays on the paragraphs it was given to).
const textOf = (p) => (p?.runs ?? []).map((r) => r.text ?? '').join('');

/** The paragraphs under the selection in the text being typed ([first, last]); null for a caret or the whole text. */
export function pickedParas(editor) {
  const span = editor.editing && !editor.editing.cell ? editor.textSpan() : null;
  if (!span || (span.from[0] === span.to[0] && span.from[1] === span.to[1])) return null;
  const last = span.to[1] === 0 && span.to[0] > span.from[0] ? span.to[0] - 1 : span.to[0];
  const count = editor.editing.box.querySelectorAll('.sp-para').length;
  return span.from[0] === 0 && last >= count - 1 ? null : [span.from[0], last];
}

/** Moves the ranges of an element's effects along with its paragraphs; an effect whose paragraphs are gone goes too. */
export function followParas(el, before, after) {
  if (!el.anim?.some((a) => a.paras)) return;
  const old = (before?.paragraphs ?? []).map(textOf); const now = (after?.paragraphs ?? []).map(textOf);
  if (old.length === now.length) return;
  let head = 0; while (head < old.length && head < now.length && old[head] === now[head]) head += 1;
  let tail = 0; while (tail < old.length - head && tail < now.length - head && old[old.length - 1 - tail] === now[now.length - 1 - tail]) tail += 1;
  const [from, to, grown] = [head, old.length - tail, now.length - old.length]; // what was written over: from … to
  el.anim = el.anim.filter((a) => {
    if (!a.paras) return true;
    let [x, y] = a.paras;
    if (x >= to) x += grown; else if (x > from) x = Math.min(x, to + grown);
    if (y >= to) y += grown; else if (y >= from) y = Math.min(y, to + grown - 1);
    if (y < x || x >= now.length) return false;
    a.paras = [Math.max(0, x), Math.min(y, now.length - 1)];
    return true;
  });
  if (!el.anim.length) delete el.anim;
}
