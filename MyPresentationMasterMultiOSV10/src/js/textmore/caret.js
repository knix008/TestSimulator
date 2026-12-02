// Package textmore — putting things at the caret of a rich-text editor. execCommand('insertHTML')
// rewrites the markup (it drops non-editable spans and merges styles), so atoms (fields, inline
// equations) and formatted snippets go in through a Range instead.

/** Insert HTML at the caret inside `root` (replacing the selection); the caret ends after it. */
export function insertHtmlAtCaret(root, html) {
  const d = root.ownerDocument;
  const s = d.getSelection();
  let r = s.rangeCount ? s.getRangeAt(0) : null;
  if (!r || !root.contains(r.commonAncestorContainer)) {
    r = d.createRange();
    const last = root.querySelector('.tp:last-child') || root;
    r.selectNodeContents(last); r.collapse(false);
  }
  r.deleteContents();
  // a caret directly inside the editor root (between paragraphs) goes into the paragraph before
  if (r.startContainer === root) {
    const p = root.children[Math.max(0, r.startOffset - 1)];
    if (p) { r.selectNodeContents(p); r.collapse(false); }
  }
  // inside a <br>-only paragraph: drop the placeholder <br>
  const para = (r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement)?.closest?.('.tp');
  if (para && para.childNodes.length === 1 && para.firstChild.nodeName === 'BR') { para.firstChild.remove(); r.selectNodeContents(para); r.collapse(false); }
  const tpl = d.createElement('template');
  tpl.innerHTML = html;
  const frag = tpl.content;
  const lastNode = frag.lastChild;
  r.insertNode(frag);
  // a text node after the inserted markup holds the caret (and the text typed next)
  const after = d.createTextNode('​');
  lastNode?.parentNode?.insertBefore(after, lastNode.nextSibling);
  const c = d.createRange();
  c.setStart(after, 1); c.collapse(true);
  s.removeAllRanges(); s.addRange(c);
  root.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' }));
  return lastNode;
}

const isAtom = (n) => n.nodeType === 1 && (n.classList.contains('tp-field') || n.classList.contains('tp-math'));
/** Paragraph index and character offset of the caret (atoms count as their text). */
export function caretPos(root) {
  const s = root.ownerDocument.getSelection();
  if (!s.rangeCount) return null;
  const r = s.getRangeAt(0);
  const paras = [...root.children];
  const pi = paras.findIndex((p) => p.contains(r.startContainer) || p === r.startContainer);
  if (pi < 0) return null;
  let n = 0, done = false;
  const walk = (node) => {
    if (done) return;
    if (node === r.startContainer && node.nodeType === 3) { n += node.nodeValue.slice(0, r.startOffset).replace(/​/g, '').length; done = true; return; }
    if (node === r.startContainer) { for (let i = 0; i < r.startOffset; i++) walk(node.childNodes[i]); done = true; return; }
    if (node.nodeType === 3) { n += node.nodeValue.replace(/​/g, '').length; return; }
    if (node.nodeType !== 1 || node.classList?.contains('tp-bullet')) return;
    if (isAtom(node)) { if (node.contains(r.startContainer)) { done = true; n += (node.dataset.t || '').length; return; } n += (node.dataset.t || '').length; return; }
    for (const c of node.childNodes) { walk(c); if (done) return; }
  };
  walk(paras[pi]);
  return { pi, n };
}
/** Put the caret back at a caretPos() position. */
export function setCaretPos(root, pos) {
  if (!pos) return;
  const p = root.children[pos.pi];
  if (!p) return;
  const d = root.ownerDocument, s = d.getSelection(), r = d.createRange();
  let left = pos.n, placed = false;
  const walk = (node) => {
    if (placed) return;
    if (node.nodeType === 3) { if (left <= node.nodeValue.length) { r.setStart(node, left); placed = true; return; } left -= node.nodeValue.length; return; }
    if (node.nodeType !== 1 || node.classList?.contains('tp-bullet')) return;
    if (isAtom(node)) { left -= (node.dataset.t || '').length; if (left <= 0) { const t = d.createTextNode('​'); node.parentNode.insertBefore(t, node.nextSibling); r.setStart(t, 1); placed = true; } return; }
    for (const c of node.childNodes) walk(c);
  };
  walk(p);
  if (!placed) { r.selectNodeContents(p); r.collapse(false); }
  r.collapse(true);
  s.removeAllRanges(); s.addRange(r);
}
/** canvas.commitEdit(false) without losing the caret (the editor's markup is rebuilt). */
export function commitKeepingCaret(canvas) {
  const ed = canvas.editing;
  if (!ed) return;
  const pos = caretPos(ed.el);
  canvas.commitEdit(false);
  if (canvas.editing) setCaretPos(canvas.editing.el, pos);
}
