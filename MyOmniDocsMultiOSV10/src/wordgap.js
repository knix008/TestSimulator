// The options of a table of contents, as the core keeps them (crates/docscore/src/tocx.rs):
// levels from, page numbers off or right after the text, no links, the tab leader, entries from
// TC fields and from styles, without the headings. In the markup they are data-* attributes of div.toc.

const FLAGS = [['noPages', 'no-pages'], ['noRight', 'no-right'], ['noLinks', 'no-links'], ['tc', 'tc'], ['noOutline', 'no-outline']];
const LEADERS = ['dots', 'dashes', 'line', 'none'];
const quote = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** The options of a div.toc. */
function tocOpts(el) {
  const d = el?.dataset ?? {};
  const opts = {};
  for (const [key, attr] of FLAGS) {
    const v = el?.getAttribute?.(`data-${attr}`);
    if (v === '1' || v === 'true') opts[key] = true;
  }
  const from = Number(d.from);
  if (from >= 2 && from <= 9) opts.from = from;
  if (LEADERS.includes(d.tocLeader)) opts.leader = d.tocLeader;
  if (d.styles) opts.styles = d.styles;
  return opts;
}

/** The attributes that keep the options (a leader of its own also sets data-leader, which the page draws). */
function tocAttrs(opts = {}) {
  let out = '';
  for (const [key, attr] of FLAGS) if (opts[key]) out += ` data-${attr}="1"`;
  if (opts.from > 1) out += ` data-from="${Number(opts.from)}"`;
  if (LEADERS.includes(opts.leader)) out += ` data-toc-leader="${opts.leader}" data-leader="${opts.leader}"`;
  if (opts.styles) out += ` data-styles="${quote(opts.styles)}"`;
  return out;
}

/** "quote,2;Note,3" → [['quote', 2], ['note', 3]]. */
function styleLevels(styles = '') {
  return String(styles).split(';').map((pair) => {
    const at = pair.lastIndexOf(',');
    if (at < 0) return null;
    const name = pair.slice(0, at).trim().toLowerCase();
    const level = Number(pair.slice(at + 1).trim());
    return name && level >= 1 && level <= 9 ? [name, level] : null;
  }).filter(Boolean);
}

/** A TC field's entry, from its kept code ("fld:TC "text" \l 2"): { text, level } or null. */
function tcEntry(code = '') {
  if (!code.startsWith('fld:')) return null;
  const instr = code.slice(4).split(/[\u001f\u27e7\u0003]/)[0].replace(/[\u27e6\u0002]/g, '').trim();
  const m = /^TC\s+(?:"([^"]*)"|(\S+))(.*)$/i.exec(instr);
  if (!m) return null;
  const text = (m[1] ?? m[2] ?? '').trim();
  const level = Number(/\\l\s+"?(\d)/i.exec(m[3])?.[1] ?? 1);
  return text ? { text, level: Math.min(9, Math.max(1, level)) } : null;
}

/** The entries in document order: { el, level, text? } for headings and outline levels from `from` to
 *  `levels`, paragraphs of the styles named, and TC fields. */
function tocEntries(v, levels, opts, OUTLINE, outlineLevel) {
  const from = Math.max(1, Number(opts.from) || 1);
  const to = Math.max(from, Number(levels) || 3);
  const styles = styleLevels(opts.styles);
  const names = (id) => (v.styleName?.(id) ?? '').toLowerCase();
  const byStyle = (el) => {
    const id = (el.dataset?.style ?? '').toLowerCase();
    if (!id || !styles.length) return 0;
    return styles.find(([s]) => s === id || s === names(el.dataset.style))?.[1] ?? 0;
  };
  const selector = [OUTLINE, styles.length ? 'p[data-style]' : '', opts.tc ? '[data-field^="fld:TC"], [data-field^="fld: TC"]' : ''].filter(Boolean).join(', ');
  const out = [];
  for (const el of v.body.querySelectorAll(selector)) {
    if (el.closest('.toc, [data-sub-hidden]')) continue;
    if (el.matches('[data-field]')) {
      const tc = tcEntry(el.dataset.field);
      const host = el.closest('p, h1, h2, h3, h4, h5, h6, li') ?? el;
      if (tc) out.push({ el: host, level: tc.level, text: tc.text });
      continue;
    }
    if (!el.textContent.trim()) continue;
    const level = byStyle(el) || (opts.noOutline || !el.matches(OUTLINE) ? 0 : outlineLevel(el));
    if (level >= from && level <= to) out.push({ el, level });
  }
  return out;
}

export const tocApi = { tocOpts, tocAttrs, tocEntries, tcEntry, styleLevels };
