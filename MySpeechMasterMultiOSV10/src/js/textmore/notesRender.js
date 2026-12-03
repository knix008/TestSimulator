// Package textmore — speaker notes as HTML (notes pane, Notes Page view, presenter view, printed
// notes pages, HTML export). Sizes are relative to the box's font size (12 pt = 1 em), so the same
// notes look right in the pane, at the presenter's chosen size and on paper. No DOM needed except
// splitRichNotes (it measures in the document it is given).
import { escapeHtml } from '../core/util.js';
import { resolveColor } from '../core/model.js';
import { markers } from '../render/text.js';
import { notesBodyOf, notesRich } from './notesModel.js';

export { notesBodyOf, notesRich };

const json = (o) => escapeHtml(JSON.stringify(o));
function runCss(r, theme) {
  const s = [];
  if (r.b) s.push('font-weight:700');
  if (r.i) s.push('font-style:italic');
  const deco = [r.u ? 'underline' : '', r.s ? 'line-through' : ''].filter(Boolean).join(' ');
  if (deco) s.push(`text-decoration:${deco}`);
  if (r.size) s.push(`font-size:${(r.size / 12).toFixed(3)}em`);
  if (r.font) { const f = r.font.startsWith('theme:') ? theme?.fonts?.[r.font.slice(6)] : r.font; if (f) s.push(`font-family:${String(f).replace(/"/g, "'")}`); }
  if (r.color) s.push(`color:${resolveColor(r.color, theme)}`);
  if (r.highlight) s.push(`background-color:${resolveColor(r.highlight, theme)}`);
  if (r.baseline === 'super') s.push('vertical-align:super;font-size:.7em');
  if (r.baseline === 'sub') s.push('vertical-align:sub;font-size:.7em');
  return s.join(';');
}
function runProps(r) { const { text, ...o } = r; return o; }
function paraProps(p) { const { runs, ...o } = p; return o; }

/** HTML of a notes body: one div.tp per paragraph (bullets as list markers), runs as data-r spans. */
export function notesHtml(body, { theme = null, editable = false } = {}) {
  const paras = body?.paragraphs || [];
  const marks = markers(paras.map((p) => ({ ...p, runs: p.runs?.some((r) => r.text) ? p.runs : [{ text: editable ? ' ' : '' }] })));
  return paras.map((p, i) => {
    const lv = p.level || 0;
    const st = [`text-align:${p.align || 'left'}`];
    if (marks[i]) st.push('display:list-item', `list-style-type:${JSON.stringify(`${marks[i]} `).replace(/"/g, "'")}`, `margin-left:${(1.3 + lv * 1.3).toFixed(2)}em`);
    else if (lv) st.push(`margin-left:${(lv * 1.3).toFixed(2)}em`);
    if (p.spaceBefore) st.push(`margin-top:${p.spaceBefore}pt`);
    if (p.spaceAfter) st.push(`margin-bottom:${p.spaceAfter}pt`);
    const inner = (p.runs || []).map((r) => {
      if (!r.text) return '';
      let h = escapeHtml(r.text).replace(/\n/g, '<br>');
      if (r.link) {
        const url = typeof r.link === 'string' ? r.link : r.link.url || '';
        h = `<a href="${escapeHtml(url)}" ${typeof r.link === 'string' ? `data-href="${escapeHtml(url)}"` : `data-link="${json(r.link)}"`} target="_blank" rel="noopener">${h}</a>`;
      }
      return `<span data-r="${json(runProps(r))}" style="${runCss(r, theme)}">${h}</span>`;
    }).join('');
    return `<div class="tp" data-p="${json(paraProps(p))}" style="${st.join(';')}">${inner || '<br>'}</div>`;
  }).join('');
}

/** HTML of a slide's notes (rich when there is formatting, else the plain text). */
export function slideNotesHtml(slide, opts) { return notesHtml(notesBodyOf(slide), opts); }

/**
 * Printed notes pages: the paragraphs split over pages. first / full = the heights (px) the first
 * page / the next pages have for the notes; css = the notes box style. → [paragraphs[]]
 */
export function splitRichNotes(doc, body, widthPx, css, first, full, theme) {
  const m = doc.createElement('div');
  m.style.cssText = `position:absolute;left:-10000px;top:0;width:${widthPx}px;${css};height:auto;overflow:visible`;
  doc.body.appendChild(m);
  const pages = [[]];
  try {
    const fits = (list, h) => { m.innerHTML = notesHtml({ paragraphs: list }, { theme }); return m.scrollHeight <= h + 1; };
    for (const p of body.paragraphs) {
      const cur = pages.at(-1);
      const h = pages.length === 1 ? first : full;
      if (fits([...cur, p], h) || !cur.length) cur.push(p);
      else pages.push([p]);
    }
  } finally { m.remove(); }
  return pages;
}
