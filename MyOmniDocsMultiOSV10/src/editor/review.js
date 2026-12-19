// Reviewing: tracked changes (typing while "Track changes" is on is marked <ins>, deleting marks
// the text <del> instead of removing it; accept or reject one or all) and comments (a span around
// the commented text carries the comment, its author, date, replies and whether it is resolved).
import { selectionRange, wrapRange, textNodesIn, newId } from './format.js';

const now = () => new Date().toISOString().slice(0, 19);

// ───────────────────────── tracked changes

/**
 * beforeinput while tracking: returns true when the input was handled (the default prevented).
 * author: the name written on the change.
 */
export function trackInput(event, root, author) {
  const type = event.inputType;
  const range = selectionRange();
  if (!range || !root.contains(range.startContainer)) return false;
  if (type === 'insertText' || type === 'insertReplacementText' || type === 'insertFromPaste' && event.dataTransfer?.getData('text/plain') && !event.dataTransfer.types.includes('text/html')) {
    const text = event.data ?? event.dataTransfer?.getData('text/plain') ?? '';
    if (!text) return false;
    event.preventDefault();
    if (!range.collapsed) markDeleted(range, author);
    insertTracked(text, author);
    return true;
  }
  if (type === 'deleteContentBackward' || type === 'deleteContentForward' || type === 'deleteWordBackward' || type === 'deleteWordForward' || type === 'deleteByCut') {
    event.preventDefault();
    const sel = getSelection();
    if (range.collapsed) {
      const back = type.includes('Backward');
      sel.modify('extend', back ? 'backward' : 'forward', type.includes('Word') ? 'word' : 'character');
    }
    const r = selectionRange();
    if (!r || r.collapsed) return true;
    if (type === 'deleteByCut') navigator.clipboard?.writeText(r.toString()).catch(() => {});
    markDeleted(r, author, type.includes('Backward'));
    return true;
  }
  return false;
}

function insertTracked(text, author) {
  const range = selectionRange();
  const node = range.startContainer;
  const ins = (node.nodeType === 3 ? node.parentElement : node)?.closest('ins[data-author]');
  if (ins && ins.dataset.author === author) {
    // Typing on inside one's own insertion.
    document.execCommand('insertText', false, text);
    return;
  }
  const el = document.createElement('ins');
  el.dataset.author = author;
  el.dataset.date = now();
  el.textContent = text;
  range.insertNode(el);
  const after = document.createRange();
  after.setStart(el.firstChild, text.length);
  after.collapse(true);
  getSelection().removeAllRanges();
  getSelection().addRange(after);
}

/** Marks the text of a range as deleted (one's own insertions just go). The caret moves to its start (back) or end. */
function markDeleted(range, author, back = true) {
  const pieces = textNodesIn(range);
  let caretNode = null;
  let caretOffset = 0;
  const wrappers = [];
  for (const { node, start, end } of pieces) {
    const ownIns = node.parentElement?.closest('ins[data-author]');
    if (ownIns && ownIns.dataset.author === author) {
      node.deleteData(start, end - start);
      if (!ownIns.textContent) ownIns.remove();
      continue;
    }
    if (node.parentElement?.closest('del[data-author]')) { wrappers.push(node.parentElement.closest('del')); continue; }
    let target = node;
    if (end < target.length) target.splitText(end);
    if (start > 0) target = target.splitText(start);
    const del = document.createElement('del');
    del.dataset.author = author;
    del.dataset.date = now();
    target.replaceWith(del);
    del.append(target);
    wrappers.push(del);
  }
  if (wrappers.length) {
    const edge = back ? wrappers[0] : wrappers[wrappers.length - 1];
    caretNode = edge.parentNode;
    caretOffset = [...caretNode.childNodes].indexOf(edge) + (back ? 0 : 1);
  }
  const r = document.createRange();
  if (caretNode) r.setStart(caretNode, caretOffset); else r.setStart(range.startContainer, range.startOffset);
  r.collapse(true);
  getSelection().removeAllRanges();
  getSelection().addRange(r);
}

const unwrap = (el) => el.replaceWith(...el.childNodes);

/** Accepts (keep insertions, drop deletions) or rejects every change in the roots. */
export function resolveAll(roots, accept) {
  let n = 0;
  for (const root of roots) {
    for (const el of root.querySelectorAll('ins[data-author]')) { if (accept) unwrap(el); else el.remove(); n += 1; }
    for (const el of root.querySelectorAll('del[data-author]')) { if (accept) el.remove(); else unwrap(el); n += 1; }
  }
  return n;
}

/** The change at the caret (or the first one the selection touches). */
export function changeAt(root) {
  const range = selectionRange();
  if (!range || !root.contains(range.startContainer)) return null;
  const node = range.startContainer.nodeType === 3 ? range.startContainer.parentElement : range.startContainer;
  const own = node?.closest?.('ins[data-author], del[data-author]');
  if (own && root.contains(own)) return own;
  return [...root.querySelectorAll('ins[data-author], del[data-author]')].find((el) => range.intersectsNode(el)) ?? null;
}

export function resolveOne(el, accept) {
  if (!el) return false;
  if (el.tagName === 'INS') { if (accept) unwrap(el); else el.remove(); } else if (accept) el.remove(); else unwrap(el);
  return true;
}

/** Every change in order: [{ el, kind, author, date, text }]. */
export function changesIn(root) {
  return [...root.querySelectorAll('ins[data-author], del[data-author]')].map((el) => ({ el, kind: el.tagName === 'INS' ? 'ins' : 'del', author: el.dataset.author, date: el.dataset.date, text: el.textContent }));
}

/** The next (dir 1) or previous change after the caret, selected. */
export function gotoChange(root, dir) {
  const list = changesIn(root).map((c) => c.el);
  if (!list.length) return null;
  const range = selectionRange();
  let target;
  if (!range || !root.contains(range.startContainer)) target = dir > 0 ? list[0] : list[list.length - 1];
  else {
    const after = list.filter((el) => { const c = range.comparePoint(el, 0); return dir > 0 ? c > 0 : c < 0 && !el.contains(range.startContainer); });
    target = dir > 0 ? after[0] ?? list[0] : after[after.length - 1] ?? list[list.length - 1];
  }
  const r = document.createRange();
  r.selectNodeContents(target);
  getSelection().removeAllRanges();
  getSelection().addRange(r);
  return target;
}

// ───────────────────────── comments

/** A comment on the selected text: returns its id (null when nothing is selected). */
export function addComment(root, text, author) {
  const range = selectionRange();
  if (!range || range.collapsed || !root.contains(range.commonAncestorContainer)) return null;
  const id = newId(root, 'data-comment', 'c');
  const attrs = { 'data-comment': id, 'data-comment-text': text, 'data-comment-author': author, 'data-comment-date': now() };
  const spans = wrapRange(range, 'span', attrs);
  return spans.length ? id : null;
}

/** Every comment once (the first span of each), in order. */
export function commentsIn(root) {
  const seen = new Map();
  for (const span of root.querySelectorAll('span[data-comment]')) {
    const id = span.dataset.comment;
    if (seen.has(id)) { seen.get(id).spans.push(span); continue; }
    let replies = [];
    try { replies = JSON.parse(span.dataset.commentReplies || '[]'); } catch { replies = []; }
    seen.set(id, { id, text: span.dataset.commentText ?? '', author: span.dataset.commentAuthor ?? '', date: span.dataset.commentDate ?? '', done: span.dataset.commentDone === '1', sign: span.dataset.commentSign ?? '', replies, spans: [span], quote: '' });
  }
  for (const comment of seen.values()) comment.quote = comment.spans.map((s) => s.textContent).join('').slice(0, 120);
  return [...seen.values()];
}

const spansOf = (root, id) => [...root.querySelectorAll(`span[data-comment="${CSS.escape(id)}"]`)];

export function editComment(root, id, text) {
  for (const span of spansOf(root, id)) span.dataset.commentText = text;
}

export function resolveComment(root, id, done) {
  for (const span of spansOf(root, id)) { if (done) span.dataset.commentDone = '1'; else delete span.dataset.commentDone; }
}

export function replyComment(root, id, text, author) {
  const first = spansOf(root, id)[0];
  if (!first) return;
  let replies = [];
  try { replies = JSON.parse(first.dataset.commentReplies || '[]'); } catch { replies = []; }
  replies.push({ author, date: now(), text });
  for (const span of spansOf(root, id)) span.dataset.commentReplies = JSON.stringify(replies);
}

export function deleteReply(root, id, n) {
  const c = commentsIn(root).find((x) => x.id === id);
  if (!c?.replies[n]) return false;
  const replies = c.replies.filter((r, i) => i !== n);
  for (const span of spansOf(root, id)) { if (replies.length) span.dataset.commentReplies = JSON.stringify(replies); else delete span.dataset.commentReplies; }
  return true;
}

export function deleteComment(root, id) {
  for (const span of spansOf(root, id)) unwrap(span);
}

export function deleteAllComments(root) {
  for (const span of root.querySelectorAll('span[data-comment]')) unwrap(span);
}

export function selectComment(root, id) {
  const spans = spansOf(root, id);
  if (!spans.length) return null;
  const r = document.createRange();
  r.setStartBefore(spans[0]);
  r.setEndAfter(spans[spans.length - 1]);
  getSelection().removeAllRanges();
  getSelection().addRange(r);
  return spans[0];
}
