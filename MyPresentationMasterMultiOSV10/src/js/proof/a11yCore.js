// Accessibility checker (PowerPoint's Check Accessibility), DOM-free and unit tested:
// missing alt text, missing / duplicate slide titles, low-contrast text (WCAG 2 ratio),
// reading order, table header rows, merged cells, hard-to-read font sizes, media without
// captions, objects off the slide, overflowing text, too much text — each with Fix actions.
// The reading order of a slide is `slide.readingOrder` (element ids; missing = z-order).
import { walkElements, plainText, resolveColor, isTextEmpty } from '../core/model.js';
import { parseHex, luminance } from '../core/util.js';

// ── colours ──

/** WCAG 2 contrast ratio of two colours (#RRGGBB[AA]); alpha is composited over `over`. */
export function contrastRatio(fg, bg, over = '#ffffff') {
  const flat = (c, base) => {
    const p = parseHex(c), b = parseHex(base) || { r: 255, g: 255, b: 255 };
    if (!p) return base;
    const a = p.a ?? 1;
    const h = (v) => Math.round(v).toString(16).padStart(2, '0');
    return `#${h(p.r * a + b.r * (1 - a))}${h(p.g * a + b.g * (1 - a))}${h(p.b * a + b.b * (1 - a))}`;
  };
  const B = flat(bg, over), F = flat(fg, B);
  const l1 = luminance(F), l2 = luminance(B);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/** A representative colour of a Fill (solid colour, average of gradient stops) or null (none / picture). */
export function fillColor(fill, theme) {
  if (!fill || fill.type === 'none') return null;
  if (fill.type === 'solid') return resolveColor(fill.color, theme);
  if (fill.type === 'gradient' && fill.stops?.length) {
    const cs = fill.stops.map((s) => parseHex(resolveColor(s.color, theme))).filter(Boolean);
    if (!cs.length) return null;
    const avg = (k) => cs.reduce((a, c) => a + c[k], 0) / cs.length;
    const h = (v) => Math.round(v).toString(16).padStart(2, '0');
    return `#${h(avg('r'))}${h(avg('g'))}${h(avg('b'))}`;
  }
  return null;   // picture fill: unknown
}

/** The background colour behind an element: its own fill, else the slide / master / theme background. */
export function backgroundBehind(e, slide, doc) {
  const own = e.fill ? fillColor(e.fill, doc.theme) : null;
  if (own && (parseHex(own)?.a ?? 1) > 0.5) return { color: own, known: true };
  for (const f of [slide.background, slide.hideMaster ? null : doc.master?.background, doc.theme?.background]) {
    if (!f) continue;
    const c = fillColor(f, doc.theme);
    if (c) return { color: c, known: f.type === 'solid' };
    if (f.type === 'image') return { color: resolveColor('theme:bg', doc.theme), known: false };
  }
  return { color: resolveColor('theme:bg', doc.theme) || '#ffffff', known: true };
}

/** Large text in WCAG terms: ≥ 18 pt, or ≥ 14 pt bold. */
export const isLargeText = (size, bold) => size >= 18 || (bold && size >= 14);

// ── titles and order ──

export function slideTitle(slide) {
  const ph = slide.elements.find((e) => e.placeholder === 'title' && e.text);
  if (ph) return plainText(ph.text).trim();
  const named = slide.elements.find((e) => e.text && /^(title|제목)$/i.test(e.name || ''));
  return named ? plainText(named.text).trim() : '';
}

/** Ids of the slide's top-level elements in reading order (readingOrder first, then the rest in z-order). */
export function readingOrderOf(slide) {
  const ids = slide.elements.map((e) => e.id);
  const set = new Set(ids);
  const ro = (slide.readingOrder || []).filter((id) => set.has(id));
  const seen = new Set(ro);
  return [...ro, ...ids.filter((id) => !seen.has(id))];
}

/** Visual order: title first, then top-to-bottom in rows, left-to-right inside a row. */
export function visualOrder(slide) {
  const els = slide.elements.filter((e) => !e.locked || e.placeholder);
  const rest = slide.elements.filter((e) => !els.includes(e));
  const tol = 24;
  const sorted = [...els].sort((a, b) => {
    const at = a.placeholder === 'title' ? 0 : 1, bt = b.placeholder === 'title' ? 0 : 1;
    if (at !== bt) return at - bt;
    if (Math.abs(a.y - b.y) > tol) return a.y - b.y;
    return a.x - b.x;
  });
  return [...sorted, ...rest].map((e) => e.id);
}

/** Elements that matter to a screen reader (not decorative, not hidden, not locked decoration). */
export function readable(e) {
  if (e.hidden || e.alt?.decorative) return false;
  if (e.locked && !e.placeholder && (e.name === 'Decoration' || !e.text)) return false;
  if (e.type === 'line' || e.type === 'freeform') return !!e.alt?.text;
  if ((e.type === 'shape' || e.type === 'text') && e.text && isTextEmpty(e.text) && !e.alt?.text) return false;
  return true;
}

// ── the checker ──

const NEEDS_ALT = new Set(['image', 'chart', 'media', 'icon', 'group', 'model3d', 'camera', 'equation']);
const hasAlt = (e) => !!(e.alt?.text?.trim() || e.alt?.decorative);
export const hasCaptions = (e) => !!(e.captions || e.subtitles || (Array.isArray(e.tracks) && e.tracks.length) || e.captionsBurnedIn);

/** A short automatic description for charts, tables, icons and SmartArt-like groups (Fix › Describe automatically). */
export function autoDescription(e, lang = 'en') {
  const ko = lang === 'ko';
  if (e.type === 'chart') {
    const c = e.chart || {};
    const kinds = { column: ko ? '세로 막대형' : 'Column', bar: ko ? '가로 막대형' : 'Bar', line: ko ? '꺾은선형' : 'Line', area: ko ? '영역형' : 'Area', pie: ko ? '원형' : 'Pie', doughnut: ko ? '도넛형' : 'Doughnut', scatter: ko ? '분산형' : 'Scatter', radar: ko ? '방사형' : 'Radar' };
    const series = (c.series || []).map((s) => {
      const vals = (s.values || []).map(Number).filter((v) => Number.isFinite(v));
      if (!vals.length) return s.name;
      const max = Math.max(...vals), min = Math.min(...vals);
      const at = (v) => c.categories?.[s.values.indexOf(v)] ?? '';
      return ko ? `${s.name}: 최고 ${max}(${at(max)}), 최저 ${min}(${at(min)})` : `${s.name}: highest ${max} (${at(max)}), lowest ${min} (${at(min)})`;
    });
    return `${kinds[c.kind] || c.kind} ${ko ? '차트' : 'chart'}${c.title ? ` "${c.title}"` : ''}. ${(c.categories || []).length ? `${ko ? '항목' : 'Categories'}: ${c.categories.join(', ')}. ` : ''}${series.join('; ')}`.trim();
  }
  if (e.type === 'table') {
    const rows = e.rows || [];
    const head = rows[0]?.cells?.map((c) => plainText(c.text)).filter(Boolean) || [];
    return ko ? `${rows.length}행 ${e.cols?.length || 0}열 표${head.length ? `, 머리글: ${head.join(', ')}` : ''}` : `Table with ${rows.length} rows and ${e.cols?.length || 0} columns${head.length ? `; headers: ${head.join(', ')}` : ''}`;
  }
  if (e.type === 'icon') return ko ? `${e.icon} 아이콘` : `${e.icon} icon`;
  if (e.type === 'group') {
    const texts = [];
    walkElements(e.children || [], (c) => { if (c.text && !isTextEmpty(c.text)) texts.push(plainText(c.text).replace(/\n/g, ' ')); });
    return texts.length ? (ko ? `도해: ${texts.join(' → ')}` : `Diagram: ${texts.join(' → ')}`) : '';
  }
  if (e.type === 'equation') return e.latex ? `${ko ? '수식' : 'Equation'}: ${e.latex}` : '';
  return '';
}

/**
 * Check a document. opts: { screen: true (slide decks; false for print sizes → no font-size check), minFont: 18 }
 * → [{ id, sev: 'error'|'warning'|'tip', kind, slideId, slideIndex, elId?, data, fixes: [fix ids] }]
 */
export function checkAccessibility(doc, opts = {}) {
  const out = [];
  const screen = opts.screen ?? !/a4|letter|poster|a3|card|postcard/.test(doc.size?.preset || '');
  const minFont = opts.minFont ?? 18;
  const titles = new Map();
  const add = (sev, kind, s, si, extra = {}) => out.push({ id: `${kind}:${s.id}:${extra.elId || ''}:${extra.key || ''}`, sev, kind, slideId: s.id, slideIndex: si, fixes: [], data: {}, ...extra });
  doc.slides.forEach((s, si) => {
    // slide title
    const title = slideTitle(s);
    if (!title) add('error', 'noTitle', s, si, { fixes: ['addTitle', 'hiddenTitle'] });
    else titles.set(title.toLowerCase(), [...(titles.get(title.toLowerCase()) || []), { s, si, title }]);
    const tops = new Set(s.elements.map((e) => e.id));
    walkElements(s.elements, (e, parent) => {
      const inGroup = !!parent;
      // alt text (members of a group are described by the group)
      if (!inGroup && NEEDS_ALT.has(e.type) && !hasAlt(e) && !e.hidden && !(e.type === 'media' && e.kind === 'audio')) {
        add('error', 'altText', s, si, { elId: e.id, data: { type: e.type, name: e.name || '' }, fixes: [...(autoDescription(e) ? ['autoDescribe'] : []), 'describe', 'decorative'] });
      }
      if (!inGroup && e.type === 'shape' && !e.text?.paragraphs?.some((p) => p.runs.some((r) => r.text.trim())) && !hasAlt(e) && !e.locked && !e.hidden && e.name !== 'Decoration' && !e.placeholder && (e.w * e.h > 120 * 120)) {
        add('tip', 'altText', s, si, { elId: e.id, data: { type: e.type, name: e.name || '' }, fixes: ['describe', 'decorative'] });
      }
      // media captions
      if (e.type === 'media' && e.kind !== 'audio' && !hasCaptions(e)) add('warning', 'noCaptions', s, si, { elId: e.id, data: { name: e.name || '' }, fixes: ['addCaptions', 'burnedIn'] });
      // tables
      if (e.type === 'table') {
        if (!e.style?.header) add('warning', 'tableHeader', s, si, { elId: e.id, fixes: ['addHeader'] });
        const merged = e.rows.some((r) => r.cells.some((c) => c.merged || (c.rowSpan || 1) > 1 || (c.colSpan || 1) > 1));
        if (merged) add('warning', 'mergedCells', s, si, { elId: e.id, fixes: ['unmerge'] });
      }
      // text: contrast and size
      const bodies = e.type === 'table' ? e.rows.flatMap((r, ri) => r.cells.map((c) => ({ tb: c.text, cell: c, ri }))) : e.text ? [{ tb: e.text }] : [];
      if (!bodies.length || e.hidden) return;
      const bg = backgroundBehind(e, s, doc);
      let worst = null, small = null;
      for (const { tb, cell, ri } of bodies) {
        if (!tb) continue;
        for (const p of tb.paragraphs) for (const r of p.runs) {
          if (!r.text.trim()) continue;
          const size = (r.size || 18) * (tb.fit || 1);
          let back = bg.color;
          let fg = resolveColor(r.color || 'theme:text', doc.theme);
          if (cell) {
            const header = e.style?.header && ri === 0;
            if (cell.fill) back = fillColor(cell.fill, doc.theme) || back;
            else if (header) back = resolveColor(e.style?.accent || 'theme:accent1', doc.theme);
            if (header && !cell.styled) fg = '#ffffff';
          }
          if (r.highlight) back = resolveColor(r.highlight, doc.theme);
          if (!parseHex(fg) || !parseHex(back)) continue;
          const ratio = contrastRatio(fg, back);
          const need = isLargeText(size, !!r.b) ? 3 : 4.5;
          if (ratio < need && (!worst || ratio < worst.ratio)) worst = { ratio, need, fg, back, known: bg.known };
          if (screen && size < minFont && (!small || size < small)) small = size;
        }
      }
      if (worst) add(worst.ratio < worst.need - 1 || worst.ratio < 2 ? 'error' : 'warning', 'contrast', s, si, { elId: e.id, data: { ratio: Math.round(worst.ratio * 100) / 100, need: worst.need, fg: worst.fg, bg: worst.back, name: e.name || e.type }, fixes: ['fixContrast'] });
      if (small) add('warning', 'smallFont', s, si, { elId: e.id, data: { size: Math.round(small), min: minFont, name: e.name || e.type }, fixes: ['enlargeFont'] });
      // off the slide / overflowing text
      if (!inGroup && tops.has(e.id) && (e.x + e.w < 0 || e.y + e.h < 0 || e.x > doc.size.w || e.y > doc.size.h)) add('warning', 'offSlide', s, si, { elId: e.id, data: { name: e.name || e.type }, fixes: ['bringIn'] });
      if (e.text?.fit && e.text.fit < 0.6) add('tip', 'overflow', s, si, { elId: e.id, data: { name: e.name || e.type }, fixes: [] });
    });
    // reading order: the first thing read should be the title, and the order should not jump around
    const readables = new Set(s.elements.filter(readable).map((e) => e.id));
    const ro = readingOrderOf(s).filter((id) => readables.has(id));
    const vo = visualOrder(s).filter((id) => readables.has(id));
    if (ro.length > 1 && ro.join() !== vo.join()) {
      const titleEl = s.elements.find((e) => e.placeholder === 'title');
      const titleFirst = !titleEl || ro[0] === titleEl.id;
      add(titleFirst ? 'tip' : 'warning', 'readingOrder', s, si, { data: { titleFirst }, fixes: ['autoOrder', 'openOrder'] });
    }
    // too much text
    const words = s.elements.reduce((n, e) => n + (e.text ? plainText(e.text).split(/\s+/).filter(Boolean).length : 0), 0);
    if (screen && words > 140) add('tip', 'tooMuchText', s, si, { data: { words }, fixes: [] });
  });
  for (const list of titles.values()) {
    if (list.length < 2) continue;
    for (const { s, si, title } of list) add('warning', 'dupTitle', s, si, { data: { title, count: list.length }, fixes: ['renameTitle'] });
  }
  const order = { error: 0, warning: 1, tip: 2 };
  return out.sort((a, b) => order[a.sev] - order[b.sev] || a.slideIndex - b.slideIndex);
}

/** Model part of a fix (store.change wraps it). value: text typed by the user where the fix asks for one. */
export function applyFix(doc, issue, fix, value = '', { lang = 'en' } = {}) {
  const s = doc.slides.find((x) => x.id === issue.slideId);
  if (!s) return false;
  let el = null;
  if (issue.elId) walkElements(s.elements, (e) => { if (e.id === issue.elId) el = e; });
  switch (fix) {
    case 'describe': if (!el) return false; el.alt = { ...(el.alt || {}), text: String(value), decorative: false }; return true;
    case 'autoDescribe': if (!el) return false; el.alt = { ...(el.alt || {}), text: autoDescription(el, lang), decorative: false }; return !!el.alt.text;
    case 'decorative': if (!el) return false; el.alt = { ...(el.alt || {}), text: el.alt?.text || '', decorative: true }; return true;
    case 'addHeader': if (!el) return false; el.style = { ...(el.style || {}), header: true }; return true;
    case 'unmerge':
      if (!el) return false;
      for (const r of el.rows) for (const c of r.cells) { c.merged = false; c.rowSpan = 1; c.colSpan = 1; }
      return true;
    case 'enlargeFont': {
      if (!el) return false;
      const min = issue.data?.min || 18;
      const bump = (tb) => { if (!tb) return; for (const p of tb.paragraphs) for (const r of p.runs) if ((r.size || 18) < min) r.size = min; tb.fit = 1; };
      if (el.type === 'table') for (const r of el.rows) for (const c of r.cells) bump(c.text); else bump(el.text);
      return true;
    }
    case 'fixContrast': {
      if (!el) return false;
      const bg = issue.data?.bg || '#ffffff';
      const pick = contrastRatio('#000000', bg) >= contrastRatio('#ffffff', bg) ? '#000000' : '#ffffff';
      const fix1 = (tb, isHeader) => { if (!tb || isHeader) return; for (const p of tb.paragraphs) for (const r of p.runs) { if (r.highlight) delete r.highlight; r.color = pick; } };
      if (el.type === 'table') el.rows.forEach((r, ri) => r.cells.forEach((c) => fix1(c.text, el.style?.header && ri === 0 && !c.fill && contrastRatio('#ffffff', resolveColor(el.style?.accent || 'theme:accent1', doc.theme)) >= 4.5)));
      else fix1(el.text, false);
      return true;
    }
    case 'addTitle': case 'renameTitle': case 'hiddenTitle': {
      const text = String(value || '').trim();
      if (!text) return false;
      let t = s.elements.find((e) => e.placeholder === 'title' && e.text);
      if (t) {
        const p = t.text.paragraphs[0];
        t.text.paragraphs = [{ ...p, runs: [{ ...(p.runs[0] || {}), text }] }];
        if (fix === 'hiddenTitle') t.hidden = true;
        return true;
      }
      return { create: true, text, hidden: fix === 'hiddenTitle' };   // the editor creates the title box (needs makeElement / theme sizes)
    }
    case 'autoOrder': s.readingOrder = visualOrder(s); return true;
    case 'burnedIn': if (!el) return false; el.captionsBurnedIn = true; return true;
    case 'bringIn':
      if (!el) return false;
      el.x = Math.min(Math.max(0, el.x), Math.max(0, doc.size.w - el.w));
      el.y = Math.min(Math.max(0, el.y), Math.max(0, doc.size.h - el.h));
      return true;
    default: return false;
  }
}
