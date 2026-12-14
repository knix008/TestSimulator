// TextBody ⇄ HTML. Rendering builds one <div class="tp"> per paragraph holding <span> runs;
// bullets are the paragraph's list marker (list-style-type), so they are not part of the
// editable text. parseTextDom() reads a (contenteditable) element back into a TextBody.
import { escapeHtml } from '../core/util.js';
import { resolveColor, resolveFont } from '../core/model.js';
import { runFxCss, layoutTabs, fontCss } from './textfx.js';
import { linkAnchorAttrs } from '../extras/extrasModel.js';   // package extras
import { atomRunHtml } from '../textmore/atoms.js';   // package textmore: fields, inline equations

const ROMAN = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
function roman(n) { let s = ''; for (const [v, r] of ROMAN) while (n >= v) { s += r; n -= v; } return s; }
function alpha(n) { let s = ''; while (n > 0) { n--; s = String.fromCharCode(97 + (n % 26)) + s; n = Math.floor(n / 26); } return s; }

export function numberLabel(style, n) {
  switch (style) {
    case 'a.': return `${alpha(n)}.`;
    case 'A.': return `${alpha(n).toUpperCase()}.`;
    case 'i.': return `${roman(n)}.`;
    case 'I.': return `${roman(n).toUpperCase()}.`;
    case '1)': return `${n})`;
    case '(1)': return `(${n})`;
    case 'a)': return `${alpha(n)})`;
    case 'A)': return `${alpha(n).toUpperCase()})`;
    case '(a)': return `(${alpha(n)})`;
    case 'i)': return `${roman(n)})`;
    case 'circled': return n >= 1 && n <= 20 ? String.fromCharCode(0x2460 + n - 1) : `(${n})`;
    case '1.korean': return `${'가나다라마바사아자차카타파하'[(n - 1) % 14]}.`;
    default: return `${n}.`;
  }
}

/** The marker text of each paragraph (numbering counts consecutive numbered paragraphs per level). */
export function markers(paragraphs) {
  const counters = [];
  return paragraphs.map((p) => {
    const lv = p.level || 0;
    counters.length = Math.min(counters.length, lv + 1);
    if (!p.bullet) { counters.length = 0; return null; }
    // an empty paragraph shows no bullet (thumbnails / show of an unfilled placeholder)
    if (!p.runs?.some((r) => r.text)) return null;
    if (p.bullet.type === 'num') {
      const n = (counters[lv] ?? ((p.bullet.start || 1) - 1)) + 1;
      counters[lv] = n;
      return numberLabel(p.bullet.style, n);
    }
    counters[lv] = undefined;
    return p.bullet.char || '•';
  });
}

const DEFAULT_SIZE = 18;

export function runStyle(r, theme, base = {}) {
  const s = [];
  const font = resolveFont(r.font || base.font, theme);
  if (font) s.push(`font-family:${font.replace(/"/g, "'")}`);
  const size = r.size || base.size || DEFAULT_SIZE;
  s.push(`font-size:calc(${size}pt * var(--fit, 1))`);
  if (r.b ?? base.b) s.push('font-weight:700');
  if (r.i ?? base.i) s.push('font-style:italic');
  const color = resolveColor(r.color || base.color || 'theme:text', theme);
  if (color) s.push(`color:${color}`);
  if (r.highlight) s.push(`background-color:${resolveColor(r.highlight, theme)}`);
  if (r.baseline === 'super') s.push('vertical-align:super;font-size:calc(' + size * 0.65 + 'pt * var(--fit, 1))');
  if (r.baseline === 'sub') s.push('vertical-align:sub;font-size:calc(' + size * 0.65 + 'pt * var(--fit, 1))');
  if (r.spacing) s.push(`letter-spacing:${r.spacing}px`);
  if (r.caps) s.push('text-transform:uppercase');
  // underline / strike styles, small caps, shadow, glow, outline, gradient / picture fill (text package)
  s.push(...runFxCss(r, base, theme, globalThis.__msmMediaUrl));
  return s.join(';');
}

/** Left indent / first-line indent of a paragraph in px (explicit marL / indent, else the level default). */
export function paraIndents(p, hasMarker, firstRun) {
  const size = firstRun?.size || DEFAULT_SIZE;
  const lv = p.level || 0;
  const legacyL = (lv * 1.4 * size + (hasMarker ? size * 1.1 : 0)) * (96 / 72);
  const marL = p.marL ?? legacyL;
  const indent = p.indent ?? (hasMarker ? -size * 1.1 * (96 / 72) : 0);
  return { marL, indent, explicit: p.marL != null || p.indent != null };
}
/** True when the bullet is drawn as an inline box (explicit indents, picture bullets). */
export function inlineBullet(p) { return !!p.bullet && (p.marL != null || p.indent != null || p.bullet.type === 'pic'); }

export function paragraphStyle(p, marker, firstRun, theme) {
  const s = [`text-align:${p.align || 'left'}`];
  const lv = p.level || 0;
  const size = firstRun?.size || DEFAULT_SIZE;
  const inl = marker && inlineBullet(p);
  if (p.marL != null || p.indent != null || inl) {
    const { marL, indent } = paraIndents(p, !!marker, firstRun);
    if (marL) s.push(`margin-left:calc(${marL.toFixed(1)}px * var(--fit, 1))`);
    if (indent) s.push(`text-indent:calc(${indent.toFixed(1)}px * var(--fit, 1))`);
  } else {
    const indent = lv * 1.4 * size + (marker ? size * 1.1 : 0);
    if (indent) s.push(`margin-left:calc(${indent.toFixed(1)}pt * var(--fit, 1))`);
  }
  if (p.spaceBefore) s.push(`margin-top:calc(${p.spaceBefore}pt * var(--fit, 1))`);
  if (p.spaceAfter) s.push(`margin-bottom:calc(${p.spaceAfter}pt * var(--fit, 1))`);
  s.push(p.lineExact ? `line-height:calc(${p.lineExact}pt * var(--fit, 1))` : `line-height:${p.lineHeight || 1.15}`);
  if (marker && !inl) {
    s.push('display:list-item', `list-style-type:${JSON.stringify(marker + ' ').replace(/"/g, "'")}`);
    const mc = resolveColor(p.bullet?.color || p.bulletColor || firstRun?.color || 'theme:text', theme);
    s.push(`--marker-color:${mc}`);
    s.push(`--marker-size:calc(${size * (p.bullet?.size || 100) / 100}pt * var(--fit, 1))`);
  }
  // an empty paragraph still has the height of its font
  s.push(`font-size:calc(${size}pt * var(--fit, 1))`);
  const font = resolveFont(firstRun?.font, theme);
  if (font) s.push(`font-family:${font.replace(/"/g, "'")}`);
  return s.join(';');
}

/** HTML of a text body (paragraph divs only). `prompt`: grey text shown when empty. */
export function textHtml(tb, theme, { prompt = '', mediaUrl = globalThis.__msmMediaUrl, fields = null } = {}) {   // fields: package textmore
  if (!tb) return '';
  const paras = tb.paragraphs || [];
  const empty = !paras.some((p) => p.runs.some((r) => r.text));
  if (empty && prompt) {
    const r0 = paras[0]?.runs[0] || {};
    const p0 = paras[0] || {};
    return `<div class="tp tp-prompt" style="${paragraphStyle({ ...p0, bullet: null }, null, r0, theme)}"><span style="${runStyle(r0, theme)};color:#8a8f98">${escapeHtml(prompt)}</span></div>`;
  }
  const marks = markers(paras);
  return paras.map((p, i) => {
    const runs = p.runs.filter((r, j) => r.text || r.field || r.math || j === 0);
    // tab stops: each '\t' becomes a spacer as wide as the way to its stop (text package)
    let tabs = null, ti = 0;
    if (runs.some((r) => r.text && r.text.includes('\t'))) {
      const segs = [];
      for (const r of runs) for (const part of (r.text || '').split(/(\t)/)) if (part) segs.push({ text: part, font: fontCss(r, {}, theme), spacing: r.spacing || 0 });
      const ind = paraIndents(p, !!marks[i], p.runs[0]);
      const start = ind.marL + (marks[i] && inlineBullet(p) ? Math.max(0, ind.indent) : ind.indent);
      tabs = layoutTabs(segs, Math.max(0, start), p.tabs, tb.defTab || 96);
    }
    const inner = runs.map((r) => {
      if (r.field || r.math) return atomRunHtml(r, runStyle(r, theme), escapeHtml(JSON.stringify(runProps(r))), fields);   // package textmore
      if (!r.text) return '';
      let html = escapeHtml(r.text).replace(/\n/g, '<br>');
      if (tabs) html = html.replace(/\t/g, () => { const st = tabs.stops[ti] || { pos: 0, align: 'l' }; return `<span class="tp-tab" data-stop="${st.pos.toFixed(2)}" data-al="${st.align}" style="display:inline-block;tab-size:0;text-indent:0;letter-spacing:0;width:calc(${(tabs[ti++] || 8).toFixed(1)}px * var(--fit, 1))">\t</span>`; });
      if (r.link) html = `<a ${linkAnchorAttrs(r.link, theme, escapeHtml)}>${html}</a>`;   // package extras: theme hyperlink colour, ScreenTip
      return `<span style="${runStyle(r, theme)}" data-r="${escapeHtml(JSON.stringify(runProps(r)))}">${html}</span>`;
    }).join('');
    const bullet = marks[i] && inlineBullet(p) ? bulletBox(p, marks[i], theme, mediaUrl) : '';
    return `<div class="tp" style="${paragraphStyle(p, marks[i], p.runs[0], theme)}" data-p="${escapeHtml(JSON.stringify(paraProps(p)))}">${bullet}${inner || '<br>'}</div>`;
  }).join('');
}

/** An inline bullet (explicit hanging indent or a picture): not editable, skipped when parsing. */
export function bulletBox(p, marker, theme, mediaUrl) {
  const r0 = p.runs[0] || {};
  const size = (r0.size || DEFAULT_SIZE) * ((p.bullet.size || 100) / 100);
  const { indent } = paraIndents(p, true, r0);
  const w = indent < 0 ? -indent : size * 1.1 * (96 / 72);
  const color = resolveColor(p.bullet.color || p.bulletColor || r0.color || 'theme:text', theme);
  const box = `display:inline-block;text-indent:0;width:calc(${w.toFixed(1)}px * var(--fit, 1));white-space:nowrap;vertical-align:baseline;`;
  if (p.bullet.type === 'pic') {
    const url = p.bullet.media && mediaUrl ? mediaUrl(p.bullet.media) : '';
    const px = size * (96 / 72) * 0.8;
    return `<span class="tp-bullet" contenteditable="false" style="${box}"><img alt="" draggable="false" src="${escapeHtml(url)}" style="width:calc(${px.toFixed(1)}px * var(--fit, 1));height:calc(${px.toFixed(1)}px * var(--fit, 1));object-fit:contain;vertical-align:-0.1em"></span>`;
  }
  const font = p.bullet.font ? `font-family:${escapeHtml(p.bullet.font)};` : '';
  return `<span class="tp-bullet" contenteditable="false" style="${box}color:${color};font-size:calc(${size}pt * var(--fit, 1));${font}">${escapeHtml(marker)}</span>`;
}

const RUN_KEYS = ['b', 'i', 'u', 's', 'font', 'size', 'color', 'highlight', 'baseline', 'link', 'spacing', 'caps', 'shadow', 'outline',
  'glow', 'fill', 'smallCaps', 'uColor', 'baselineOffset',   // text effects, font dialog (package text)
  'lang', 'noProof',   // proofing language (BCP 47) and "do not check spelling" (package proof)
  'field', 'math', 'cStyle'];   // package textmore: date / slide-number fields, inline equations, character style
function runProps(r) { const o = {}; for (const k of RUN_KEYS) if (r[k] !== undefined && r[k] !== null && r[k] !== false && r[k] !== '') o[k] = r[k]; return o; }
function paraProps(p) { const { runs, ...rest } = p; return rest; }

// ── DOM → TextBody (after editing) ──

function cssColorToHex(c) {
  const m = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+))?/.exec(c || '');
  if (!m) return null;
  const h = (v) => Number(v).toString(16).padStart(2, '0');
  const a = m[4] !== undefined ? Number(m[4]) : 1;
  if (a === 0) return null;
  return `#${h(m[1])}${h(m[2])}${h(m[3])}${a < 1 ? h(Math.round(a * 255)) : ''}`;
}

/**
 * Read paragraphs back from an edited element. Each run takes the properties stored on its
 * nearest data-r span, then whatever the editing commands changed on the way down
 * (b / i / u / strike tags, font colour and size spans), read from inline styles.
 */
export function parseTextDom(root, prevBody) {
  const paras = [];
  const blocks = [...root.children].filter((n) => n.nodeType === 1);
  const topLevel = blocks.length ? blocks : [root];
  const prevPara = (i) => prevBody?.paragraphs?.[Math.min(i, (prevBody.paragraphs.length || 1) - 1)];

  // props: the properties in effect; explicit: only what editing commands set on the way down
  // (tags, inline styles, patches). A run span (data-r) carries its complete stored properties,
  // so it starts from those plus `explicit` — never from what the paragraph inherited.
  const visit = (node, props, out, explicit = {}) => {
    if (node.nodeType === 3) {
      if (node.nodeValue) out.push({ text: node.nodeValue.replace(/​/g, ''), ...props });
      return;
    }
    if (node.nodeType !== 1) return;
    if (node.classList?.contains('tp-bullet')) return;   // inline bullets are drawn, not text
    const tag = node.tagName;
    if (tag === 'BR') { out.push({ text: '\n', ...props }); return; }
    const isRun = !!node.dataset?.r;
    let p = { ...props };
    const x = { ...explicit };
    if (isRun) { try { p = { ...JSON.parse(node.dataset.r), ...explicit }; } catch { /* */ } }
    if (isRun && (p.field || p.math)) { out.push({ ...p, text: node.dataset.t ?? node.textContent, atom: true }); return; }   // package textmore: a field / an inline equation is one run
    const set = (k, v) => { p[k] = v; x[k] = v; };
    if (tag === 'B' || tag === 'STRONG') set('b', true);
    if (tag === 'I' || tag === 'EM') set('i', true);
    if (tag === 'U') set('u', true);
    if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL') set('s', true);
    if (tag === 'SUP') set('baseline', 'super');
    if (tag === 'SUB') set('baseline', 'sub');
    if (tag === 'A' && node.dataset.link) { try { set('link', JSON.parse(node.dataset.link)); } catch { /* */ } }   // package extras: link objects
    else if (tag === 'A' && (node.dataset.href || node.getAttribute('href'))) set('link', node.dataset.href || node.getAttribute('href'));
    if (tag === 'FONT') {
      if (node.getAttribute('color')) set('color', node.getAttribute('color'));
      if (node.getAttribute('face')) set('font', node.getAttribute('face'));
    }
    const st = node.style;
    if (st && !isRun) {
      // a run span's own inline style is just its stored properties drawn; only editing
      // spans (no data-r) carry changes
      if (st.fontWeight) set('b', st.fontWeight === 'bold' || Number(st.fontWeight) >= 600);
      if (st.fontStyle) set('i', st.fontStyle === 'italic');
      const deco = st.textDecorationLine || st.textDecoration;
      if (deco) { set('u', deco.includes('underline')); set('s', deco.includes('line-through')); }
      if (st.color) { const c = cssColorToHex(st.color); if (c) set('color', c); }
      if (st.backgroundColor) { const c = cssColorToHex(st.backgroundColor); set('highlight', c || undefined); }
      if (st.fontFamily) set('font', st.fontFamily.replace(/"/g, ''));
    }
    if (node.dataset?.patch) { try { for (const [k, v] of Object.entries(JSON.parse(node.dataset.patch))) set(k, v); } catch { /* */ } }
    for (const c of node.childNodes) visit(c, p, out, x);
  };

  topLevel.forEach((block, i) => {
    let pProps = {};
    if (block.dataset?.p) { try { pProps = JSON.parse(block.dataset.p); } catch { /* */ } }
    else { const pp = prevPara(i); if (pp) { const { runs, ...rest } = pp; pProps = rest; } }
    if (block.style?.textAlign) pProps.align = block.style.textAlign === 'start' ? 'left' : block.style.textAlign;
    const runs = [];
    const base = {};
    // a paragraph the browser created (Enter) has no data-r spans of its own: inherit the
    // first run of the paragraph it came from
    const pp = prevPara(i);
    if (pp?.runs?.[0]) Object.assign(base, runProps(pp.runs[0]));
    for (const c of block.childNodes) visit(c, base, runs);
    // a lone trailing <br> is the browser's placeholder for an empty line
    if (runs.length && runs.at(-1).text === '\n') runs.pop();
    // split runs on '\n' into separate paragraphs only for <br> in the middle (soft breaks stay)
    const merged = [];
    for (const r of runs) {
      const last = merged.at(-1);
      if (last && !last.atom && !r.atom && sameProps(last, r)) last.text += r.text; else merged.push({ ...r });   // atom: package textmore
    }
    if (!merged.length) merged.push({ ...base, text: '' });
    paras.push({ align: 'left', level: 0, bullet: null, lineHeight: 1.15, spaceBefore: 0, spaceAfter: 0, ...pProps, runs: merged.map(cleanRun) });
  });
  return { ...(prevBody || {}), paragraphs: paras.length ? paras : [{ align: 'left', level: 0, bullet: null, lineHeight: 1.15, spaceBefore: 0, spaceAfter: 0, runs: [{ text: '' }] }] };
}

function cleanRun(r) { const o = { text: r.text }; for (const k of RUN_KEYS) if (r[k] !== undefined && r[k] !== null && r[k] !== false && r[k] !== '') o[k] = r[k]; return o; }
function sameProps(a, b) { return RUN_KEYS.every((k) => (a[k] ?? null) === (b[k] ?? null) || (a[k] && b[k] && typeof a[k] === 'object' && JSON.stringify(a[k]) === JSON.stringify(b[k]))); }

/** Apply properties to every run (whole-element formatting from the inspector / toolbar). */
export function setRunProps(tb, props, { paragraphIndexes = null } = {}) {
  tb.paragraphs.forEach((p, i) => {
    if (paragraphIndexes && !paragraphIndexes.includes(i)) return;
    for (const r of p.runs) for (const [k, v] of Object.entries(props)) { if (v === null || v === undefined || v === false) delete r[k]; else r[k] = v; }
  });
}
export function setParaProps(tb, props, { paragraphIndexes = null } = {}) {
  tb.paragraphs.forEach((p, i) => {
    if (paragraphIndexes && !paragraphIndexes.includes(i)) return;
    Object.assign(p, props);
  });
}
/** The common value of a run property over all runs (undefined when mixed). */
export function commonRunProp(tb, key) {
  let v, first = true;
  for (const p of tb.paragraphs) for (const r of p.runs) {
    if (first) { v = r[key]; first = false; } else if ((r[key] ?? null) !== (v ?? null)) return undefined;
  }
  return v;
}
