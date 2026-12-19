// The proofreading signs: comments with a sign (crates/docscore/src/commentx.rs has the same list). A
// sign is drawn over the text it is about, has a note like any comment, travels with the comments in
// files, and can be carried out: the text is changed the way the sign says.
import { addComment, commentsIn, deleteComment } from './review.js';

/** name → [character, what carrying it out does: '' nothing (it is only said)]. */
export const SIGNS = {
  space: ['∨', 'space'], close: ['⌒', 'close'], change: ['≈', 'change'], insert: ['‸', 'insert'], delete: ['∅', 'delete'], break: ['↵', 'break'], join: ['∽', 'join'], blank: ['≡', 'blank'],
  swap: ['⇆', 'swap'], indent: ['→', 'indent'], outdent: ['←', 'outdent'], up: ['↑', 'up'], down: ['↓', 'down'], keep: ['∴', ''], ask: ['?', ''], good: ['☆', ''],
};
export const signMark = (name) => SIGNS[name]?.[0] ?? '';
/** The signs whose note says the text to put there. */
export const NEEDS_TEXT = ['change', 'insert'];

const spansOf = (root, id) => [...root.querySelectorAll(`span[data-comment="${CSS.escape(id)}"]`)];
const blockOf = (el) => el.closest('p, h1, h2, h3, h4, h5, h6, li, blockquote, pre');

/** Puts a sign on the selected text (a caret: on the letter after it, or before it). → its id or null. */
export function addSign(root, sign, note, author) {
  if (!SIGNS[sign]) return null;
  const sel = getSelection();
  if (sel.rangeCount && sel.isCollapsed) {
    sel.modify('extend', 'forward', 'character');
    if (!sel.toString().trim()) { sel.collapseToStart(); sel.modify('extend', 'backward', 'character'); }
  }
  const id = addComment(root, note ?? '', author);
  if (id) for (const span of spansOf(root, id)) span.dataset.commentSign = sign;
  return id;
}

/** The signs of a text in order: what commentsIn gives, with `sign`. */
export const signsIn = (root) => commentsIn(root).filter((c) => c.sign);

/** Whether the sign says a change that can be made here. */
export const canApply = (c) => Boolean(SIGNS[c.sign]?.[1]) && (!NEEDS_TEXT.includes(c.sign) || Boolean(c.text.trim()));

/** Carries a sign out and takes it away. `track`: { insert(text) → node, remove(nodes) } while changes are tracked. → whether the text was changed. */
export function applySign(root, id, track = null) {
  const c = commentsIn(root).find((x) => x.id === id);
  if (!c?.sign || !canApply(c)) return false;
  const spans = spansOf(root, id);
  const [first, last] = [spans[0], spans[spans.length - 1]];
  const block = blockOf(first);
  const insert = (text) => (track ? track.insert(text) : document.createTextNode(text));
  const remove = (els) => { if (track) track.remove(els); else els.forEach((el) => el.replaceChildren()); };
  const texts = () => spans.flatMap((s) => { const w = document.createTreeWalker(s, 4); const out = []; while (w.nextNode()) out.push(w.currentNode); return out; });
  switch (c.sign) {
    case 'space': {
      // Before the letters the sign is on.
      first.before(insert(' '));
      break;
    }
    case 'close': {
      const spaces = /[ \u00a0\u3000]+/g;
      const inside = texts();
      if (inside.some((n) => spaces.test(n.data))) { if (track) track.strip(inside, spaces); else for (const n of inside) n.data = n.data.replace(spaces, ''); } else {
        const before = first.previousSibling?.nodeType === 3 ? first.previousSibling : null;
        if (!before || !/[ \u00a0\u3000]+$/.test(before.data)) return false;
        if (track) track.strip([before], /[ \u00a0\u3000]+$/g); else before.data = before.data.replace(/[ \u00a0\u3000]+$/, '');
      }
      break;
    }
    case 'change': { last.after(insert(c.text.trim())); remove(spans); break; }
    case 'insert': first.before(insert(c.text.trim())); break;
    case 'delete': remove(spans); break;
    case 'swap': {
      // Two words change places; two halves where there is no space.
      const text = spans.map((s) => s.textContent).join('');
      const m = /^(\s*)(\S+)(\s+)([\s\S]*?)(\s*)$/.exec(text);
      const half = Math.floor(text.length / 2);
      const to = m && m[4] ? `${m[1]}${m[4]}${m[3]}${m[2]}${m[5]}` : text.slice(half) + text.slice(0, half);
      if (to === text) return false;
      last.after(insert(to));
      remove(spans);
      break;
    }
    case 'break': {
      if (!block) return false;
      const r = document.createRange();
      r.setStartBefore(first);
      r.setEndAfter(block.lastChild);
      const next = block.cloneNode(false);
      next.removeAttribute('id');
      next.append(r.extractContents());
      block.after(next);
      if (!block.textContent && !block.querySelector('img, br')) block.append(document.createElement('br'));
      break;
    }
    case 'join': {
      const prev = block?.previousElementSibling;
      if (!prev || !/^(P|H[1-6]|LI|BLOCKQUOTE)$/.test(prev.tagName) || prev.tagName !== block.tagName) return false;
      if (prev.lastChild?.nodeName === 'BR') prev.lastChild.remove();
      prev.append(...block.childNodes);
      block.remove();
      break;
    }
    case 'blank': {
      if (!block || block.tagName === 'LI') return false;
      const p = document.createElement('p');
      p.append(document.createElement('br'));
      block.before(p);
      break;
    }
    case 'indent': case 'outdent': {
      if (!block) return false;
      const now = parseFloat(block.style.marginLeft) || 0;
      const to = Math.max(0, now + (c.sign === 'indent' ? 10 : -10));
      if (to === now) return false;
      block.style.marginLeft = to ? `${to}pt` : '';
      break;
    }
    case 'up': case 'down': {
      // The paragraph goes over the one above, or under the one below.
      const other = c.sign === 'up' ? block?.previousElementSibling : block?.nextElementSibling;
      if (!other) return false;
      if (c.sign === 'up') other.before(block); else other.after(block);
      break;
    }
    default: return false;
  }
  deleteComment(root, id);
  for (const s of spans) if (s.isConnected && !s.textContent && !s.querySelector('img')) s.remove();
  block?.normalize();
  return true;
}
