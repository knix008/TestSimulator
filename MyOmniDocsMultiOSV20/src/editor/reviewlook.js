// How the marks of a review are shown: all of them, a line beside changed text only, the text as it will
// be or as it was; the colours of the reviewers; what is filtered out; and beside the page the balloons.
// One style sheet does it for the pages, the PDF and (reviewCss) the printed page.
import { changesIn, commentsIn } from './review.js';
import { signMark } from './proofsigns.js';
import { escapeHtml as e } from '../ui/dom.js';

export const MODES = ['all', 'simple', 'none', 'original'];
export const KINDS = ['ins', 'del', 'comment', 'sign'];
const COLORS = ['#c62828', '#1565c0', '#2e7d32', '#8e24aa', '#e65100', '#00838f', '#ad1457', '#5d4037'];

/** A reviewer's colour: the chosen one, or one that goes with the name. */
export function reviewerColor(name, colors = {}) {
  if (colors[name]) return colors[name];
  let n = 0;
  for (const c of String(name)) n = (n * 31 + c.codePointAt(0)) >>> 0;
  return COLORS[n % COLORS.length];
}

/** Whether a change or comment is among those asked for. */
export function passes(filter, author, kind) {
  return !filter || (!filter.hidden.includes(author) && filter.kinds.includes(kind));
}
export const kindOf = (c) => (c.kind ? c.kind : c.sign ? 'sign' : 'comment');

const q = (s) => `"${String(s).replace(/["\\]/g, '\\$&').replace(/[\r\n]/g, ' ')}"`;

/**
 * The rules. `o`: { mode, byAuthor, colors, authors, filter: { hidden: [names], kinds: [kinds] }, balloons };
 * `paper`: for print — `marks`: the comments and signs are printed too.
 */
export function reviewCss(o, { paper = false, marks = false } = {}) {
  const out = [];
  const gone = 'display: none;';
  const plain = 'color: inherit; text-decoration: none; background: none;';
  const bare = 'background: none; border-bottom: 0; cursor: auto;';
  const ins = 'ins[data-author]';
  const del = 'del[data-author]';
  const note = 'span[data-comment]';
  const r = (sel, css) => out.push(`${sel} { ${css} }`);
  if (o.byAuthor && o.mode === 'all') {
    for (const a of o.authors ?? []) {
      const color = reviewerColor(a, o.colors);
      r(`${ins}[data-author=${q(a)}], ${del}[data-author=${q(a)}]`, `color: ${color};`);
      r(`${note}[data-comment-author=${q(a)}]:not([data-comment-done])`, `background: color-mix(in srgb, ${color} 16%, transparent); border-bottom-color: ${color};`);
    }
  }
  if (o.mode === 'all') {
    if (o.balloons && !paper) r(del, gone);
    r(`${note}[data-comment-sign]`, 'background: none; border-bottom: 1px dotted #d0021b;');
  } else if (o.mode === 'original') { r(ins, gone); r(del, plain); r(note, bare); } else {
    r(ins, plain);
    r(del, gone);
    r(note, o.mode === 'simple' ? 'background: none; border-bottom: 0;' : bare);
  }
  if (o.mode === 'all' || o.mode === 'simple') {
    // What is filtered out looks as if it were accepted.
    const f = o.filter;
    const off = (css) => css.replace(/;/g, ' !important;');
    if (f) {
      if (!f.kinds.includes('ins')) r(ins, off(plain));
      if (!f.kinds.includes('del')) r(del, off(gone));
      if (!f.kinds.includes('comment')) r(`${note}:not([data-comment-sign])`, off(bare));
      if (!f.kinds.includes('sign')) r(`${note}[data-comment-sign]`, off(bare));
      for (const a of f.hidden) { r(`${ins}[data-author=${q(a)}]`, off(plain)); r(`${del}[data-author=${q(a)}]`, off(gone)); r(`${note}[data-comment-author=${q(a)}]`, off(bare)); }
    }
  }
  if (paper) {
    if (!marks || o.mode === 'none' || o.mode === 'original') r(note, 'background: none !important; border-bottom: 0 !important;');
    else {
      r(`${note}[data-comment-sign]`, 'position: relative;');
      r(`${note}[data-comment-sign]::before`, 'position: absolute; left: 0; top: -0.75em; color: #d0021b; font: 700 0.8em/1 sans-serif; text-indent: 0;');
      for (const c of o.signs ?? []) r(`${note}[data-comment-sign=${q(c)}]::before`, `content: ${q(signMark(c))};`);
    }
  }
  return out.join('\n');
}

/** Puts the rules on the pages of the program (both the editor's and those made for a PDF). */
export function setReviewCss(css) {
  let el = document.getElementById('review-look');
  if (!el) { el = document.createElement('style'); el.id = 'review-look'; document.head.appendChild(el); }
  const text = css.split('\n').filter(Boolean).map((line) => { const at = line.indexOf(' { '); return `${line.slice(0, at).split(/,(?=\s*(?:ins|del|span))/).map((s) => `:is(.doc-body, .doc-notes) ${s.trim()}`).join(', ')}${line.slice(at)}`; }).join('\n');
  if (el.textContent === text) return false;
  el.textContent = text;
  return true;
}

// ───────────────────────── beside the page

const short = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);

/**
 * Draws the lines beside changed text, the signs over the text and the balloons (or, in simple markup, a
 * small mark for each comment) over a view's pages. `o`: as reviewCss, with t (texts) and icon.
 */
export function drawReview(view, o) {
  let layer = view.stack.querySelector('.review-layer');
  const changes = o.mode === 'all' || o.mode === 'simple' ? [view.body, view.notes].flatMap(changesIn).filter((c) => passes(o.filter, c.author, c.kind)) : [];
  const comments = o.mode === 'all' || o.mode === 'simple' ? commentsIn(view.body).filter((c) => passes(o.filter, c.author, kindOf(c))) : [];
  const beside = o.balloons && o.mode === 'all' && view.paged !== false && (changes.length || comments.length);
  view.el.classList.toggle('with-balloons', Boolean(beside));
  view.el.style.setProperty('--review-zoom', String(view.zoom));
  if (!changes.length && !comments.length) { layer?.remove(); return; }
  if (!layer) { layer = document.createElement('div'); layer.className = 'review-layer'; view.stack.appendChild(layer); }
  const z = view.zoom;
  const stack = view.stack.getBoundingClientRect();
  const at = (r) => ({ left: (r.left - stack.left) / z, top: (r.top - stack.top) / z, right: (r.right - stack.left) / z, bottom: (r.bottom - stack.top) / z });
  const pageOf = (y) => view.boxes?.[view.pageAtY?.(y) ?? 0]?.p ?? null;
  const html = [];
  // The lines beside changed text: one for each run of lines.
  const bars = [];
  const place = (el) => {
    const r = [...el.getClientRects()].filter((x) => x.height > 0);
    if (r.length) return r.map(at);
    // Deleted text that is not shown: where it was.
    const range = document.createRange();
    range.setStartBefore(el);
    range.collapse(true);
    const rr = range.getClientRects()[0] ?? el.parentElement?.getClientRects()[0];
    return rr ? [{ ...at(rr), right: at(rr).left, bottom: at(rr).top + Math.min(24, rr.height / z) }] : [];
  };
  const places = new Map();
  for (const c of changes.slice(0, 2000)) {
    const list = place(c.el);
    places.set(c, list);
    for (const r of list) bars.push({ top: r.top, bottom: r.bottom, x: (() => { const p = pageOf(r.top); return p ? (p.x ?? 0) + p.left - 14 : 8; })() });
  }
  bars.sort((a, b) => a.x - b.x || a.top - b.top);
  const joined = [];
  for (const b of bars) { const l = joined[joined.length - 1]; if (l && l.x === b.x && b.top <= l.bottom + 4) l.bottom = Math.max(l.bottom, b.bottom); else joined.push({ ...b }); }
  for (const b of joined) html.push(`<i class="review-bar" style="left:${b.x.toFixed(1)}px;top:${b.top.toFixed(1)}px;height:${(b.bottom - b.top).toFixed(1)}px"></i>`);
  for (const c of comments) places.set(c, c.spans.flatMap(place));
  // The signs stand over the first letter they are about.
  if (o.mode === 'all') {
    for (const c of comments) {
      const r = c.sign ? places.get(c)[0] : null;
      if (r) html.push(`<b class="review-sign" style="left:${r.left.toFixed(1)}px;top:${r.top.toFixed(1)}px" title="${e(`${o.t(`sign.${c.sign}`)}${c.text ? `: ${c.text}` : ''}`)}">${e(signMark(c.sign))}</b>`);
    }
  }
  if (o.mode === 'simple') {
    for (const c of comments) {
      const r = places.get(c)[0];
      const p = r && pageOf(r.top);
      if (r) html.push(`<button type="button" class="review-note" data-review-comment="${e(c.id)}" style="left:${(p ? (p.x ?? 0) + p.width - p.right + 10 : r.right + 4).toFixed(1)}px;top:${(r.top - 2).toFixed(1)}px" title="${e(`${c.author}: ${c.text}`)}" aria-label="${e(`${c.author}: ${c.text}`)}">${o.icon(c.sign ? 'proofSign' : 'comment')}</button>`);
    }
  }
  if (beside) {
    const color = (a) => (o.byAuthor ? reviewerColor(a, o.colors) : null);
    const items = [
      ...changes.filter((c) => c.kind === 'del').map((c) => ({ c, color: color(c.author) ?? '#c62828', head: o.t('balloon.deleted'), text: c.text, at: places.get(c)[0] })),
      ...comments.map((c) => ({ c, id: c.id, color: color(c.author) ?? (c.sign ? '#d0021b' : '#c79a00'), head: c.sign ? `${signMark(c.sign)} ${o.t(`sign.${c.sign}`)}` : o.t('balloon.comment'), text: c.text, replies: c.replies, done: c.done, at: places.get(c)[0] })),
    ].filter((i) => i.at).sort((a, b) => a.at.top - b.at.top || a.at.left - b.at.left).slice(0, 400);
    const width = view.stackWidth || view.pageSize().width;
    let y = 0;
    const lines = [];
    html.push(items.map((i, k) => {
      const rows = i.replies?.length ?? 0;
      const tall = 30 + 16 * Math.max(1, Math.min(4, Math.ceil(short(i.text, 160).length / 26))) + rows * 18;
      const top = Math.max(y, i.at.top - 4);
      y = top + tall + 6;
      lines.push(`<path stroke="${i.color}" d="M${i.at.right.toFixed(1)} ${i.at.bottom.toFixed(1)}L${width - 18} ${i.at.bottom.toFixed(1)}L${width + 14} ${(top + 12).toFixed(1)}"/>`);
      return `<button type="button" class="review-balloon ${i.done ? 'done' : ''}" ${i.id ? `data-review-comment="${e(i.id)}"` : `data-review-index="${changes.indexOf(i.c)}"`} data-k="${k}" style="--who:${i.color};left:${width + 14}px;top:${top.toFixed(1)}px;height:${tall}px" title="${e(i.text)}"><span><b>${e(i.c.author || '')}</b><em>${e(i.head)}</em></span><p>${e(short(i.text, 160))}</p>${(i.replies ?? []).map((r) => `<small>↳ <b>${e(r.author)}</b> ${e(short(r.text, 40))}</small>`).join('')}</button>`;
    }).join(''));
    html.push(`<svg class="review-lines" width="${width + 14}" height="${Math.max(y, view.stack.offsetHeight)}">${lines.join('')}</svg>`);
    layer.style.setProperty('--balloons', `${y}px`);
  }
  layer.innerHTML = html.join('');
}
