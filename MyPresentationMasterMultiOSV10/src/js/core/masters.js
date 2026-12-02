// Slide masters, slide layouts, notes master and handout master (package master — Architecture.md
// § Extension: master). DOM-free.
//
//   doc.masters[] = { id, name, preserve, theme, background, elements, textStyles, layouts[] }
//   layout        = { id, name, type, background, elements, hideMasterShapes, showTitle, showFooters, preserve }
//   slide.master / slide.layout = ids
//
// Inheritance: master text styles → master title / body placeholders → layout placeholders → slide
// placeholders. Each child keeps `phSync` — the parent values it last took. When a parent changes,
// syncMasters() writes the new value into every child property that still equals the old one (so a
// property the user changed on the slide stays changed, like PowerPoint's per-property inheritance).
import { formatDate } from '../textmore/fields.js';   // package textmore: Date & Time formats
import { uid, deepClone } from './util.js';
import { deckTheme } from './deckThemes.js';
import { makeElement, textBody, paragraph, layoutElements, LAYOUTS, isTextEmpty, plainText, walkElements } from './model.js';

// ── format keys ──
export const P_KEYS = ['align', 'bullet', 'lineHeight', 'spaceBefore', 'spaceAfter', 'marL', 'indent'];
export const R_KEYS = ['font', 'size', 'color', 'b', 'i'];
export const B_KEYS = ['vAlign', 'autofit'];
export const LEVEL_KEYS = [...R_KEYS, ...P_KEYS];

/** OOXML placeholder type of each placeholder kind (`placeholder` key without a number). */
const KIND_TYPE = { title: 'title', subtitle: 'subTitle', body: 'obj', caption: 'body', picture: 'pic', date: 'dt', footer: 'ftr', number: 'sldNum', header: 'hdr' };
export const FOOTER_TYPES = ['dt', 'ftr', 'sldNum'];
/** Placeholder types that Insert Placeholder offers (master view). */
export const INSERT_PH = [
  { id: 'obj', ko: '콘텐츠', en: 'Content' },
  { id: 'objVert', ko: '콘텐츠(세로)', en: 'Content (Vertical)' },
  { id: 'body', ko: '텍스트', en: 'Text' },
  { id: 'bodyVert', ko: '텍스트(세로)', en: 'Text (Vertical)' },
  { id: 'pic', ko: '그림', en: 'Picture' },
  { id: 'chart', ko: '차트', en: 'Chart' },
  { id: 'tbl', ko: '표', en: 'Table' },
  { id: 'dgm', ko: 'SmartArt', en: 'SmartArt' },
  { id: 'media', ko: '미디어', en: 'Media' },
  { id: 'clipArt', ko: '온라인 이미지', en: 'Online Image' },
];
/** Layout type (OOXML ST_SlideLayoutType) of each built-in layout. */
export const BUILTIN_TYPE = { 'title': 'title', 'title-content': 'obj', 'two-content': 'twoObj', 'comparison': 'twoTxTwoObj', 'section': 'secHead', 'title-only': 'titleOnly', 'blank': 'blank', 'picture-caption': 'picTx', 'quote': 'cust', 'big-number': 'cust', 'agenda': 'obj', 'photo-3': 'cust' };

const PROMPT = {
  title: ['제목을 입력하려면 클릭하십시오', 'Click to add title'],
  subTitle: ['부제목을 입력하려면 클릭하십시오', 'Click to add subtitle'],
  body: ['텍스트를 입력하려면 클릭하십시오', 'Click to add text'],
  obj: ['텍스트를 입력하려면 클릭하십시오', 'Click to add text'],
  pic: ['그림을 추가하려면 아이콘을 클릭하십시오', 'Click icon to add picture'],
  chart: ['차트를 추가하려면 아이콘을 클릭하십시오', 'Click icon to add chart'],
  tbl: ['표를 추가하려면 아이콘을 클릭하십시오', 'Click icon to add table'],
  dgm: ['SmartArt 그래픽을 추가하려면 아이콘을 클릭하십시오', 'Click icon to add SmartArt graphic'],
  media: ['미디어를 추가하려면 아이콘을 클릭하십시오', 'Click icon to add media'],
  clipArt: ['온라인 그림을 추가하려면 아이콘을 클릭하십시오', 'Click icon to add online image'],
};
const SAMPLE = {
  title: ['마스터 제목 스타일 편집', 'Click to edit Master title style'],
  subTitle: ['마스터 부제목 스타일 편집', 'Click to edit Master subtitle style'],
  levels: [['마스터 텍스트 스타일을 편집합니다', 'Click to edit Master text styles'], ['둘째 수준', 'Second level'], ['셋째 수준', 'Third level'], ['넷째 수준', 'Fourth level'], ['다섯째 수준', 'Fifth level'],
    ['여섯째 수준', 'Sixth level'], ['일곱째 수준', 'Seventh level'], ['여덟째 수준', 'Eighth level'], ['아홉째 수준', 'Ninth level']],
  dt: ['날짜', 'Date'], ftr: ['바닥글', 'Footer'], sldNum: ['<#>', '<#>'], hdr: ['머리글', 'Header'], sldImg: ['슬라이드 이미지', 'Slide Image'],
  notes: ['마스터 텍스트 스타일을 편집합니다', 'Click to edit Master text styles'],
};
const li = (pair, lang) => pair[lang === 'ko' ? 0 : 1];

/** Placeholder prompt shown on a slide while the placeholder is empty. */
export function promptFor(e, lang = 'en') {
  if (e.prompt) return e.prompt;
  const ty = e.phType || KIND_TYPE[String(e.placeholder || '').replace(/\d+$/, '')] || 'body';
  return li(PROMPT[ty] || PROMPT.body, lang);
}
/** Sample text of a master / layout placeholder at a paragraph level (master view). */
export function sampleFor(e, level, lang = 'en') {
  const ty = e.phType || 'body';
  if (ty === 'title' || ty === 'ctrTitle') return li(SAMPLE.title, lang);
  if (ty === 'subTitle') return li(SAMPLE.subTitle, lang);
  if (SAMPLE[ty] && ty !== 'levels') return li(SAMPLE[ty], lang);
  if (['pic', 'chart', 'tbl', 'dgm', 'media', 'clipArt'].includes(ty)) return li(PROMPT[ty], lang);
  return li(SAMPLE.levels[Math.min(8, level || 0)], lang);
}
export const phClass = (ty) => (ty === 'title' || ty === 'ctrTitle' ? 'title' : FOOTER_TYPES.includes(ty) || ty === 'hdr' ? ty : 'body');

// ── text styles ──
/** Default master text styles for a slide of height h (sizes in pt scaled like the built-in layouts). */
export function defaultTextStyles(h = 720) {
  const k = h / 720;
  const sizes = [24, 20, 18, 16, 16, 16, 16, 16, 16];
  const chars = ['•', '–', '•', '–', '»', '•', '•', '•', '•'];
  return {
    title: { font: 'theme:heading', size: Math.round(40 * k), color: 'theme:title', b: true, i: false, align: 'left', bullet: null, lineHeight: 1.15, spaceBefore: 0, spaceAfter: 0 },
    body: sizes.map((s, i) => ({ font: undefined, size: Math.round(s * k), color: 'theme:text', b: false, i: false, align: 'left', bullet: { type: 'char', char: chars[i] }, lineHeight: 1.15, spaceBefore: 6, spaceAfter: 0 })).map(clean),
    other: clean({ font: undefined, size: Math.round(18 * k), color: 'theme:text', b: false, i: false, align: 'left', bullet: null, lineHeight: 1.15, spaceBefore: 0, spaceAfter: 0 }),
  };
}
function clean(o) { for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k]; return o; }

/** Flat level format of a paragraph (its first run carries the run keys). */
function levelOf(p) {
  const o = {};
  const r = p.runs?.[0] || {};
  for (const k of R_KEYS) if (r[k] !== undefined) o[k] = r[k];
  for (const k of P_KEYS) if (p[k] !== undefined) o[k] = p[k];
  return o;
}
const eq = (a, b) => (a === b) || (a !== undefined && b !== undefined && JSON.stringify(a) === JSON.stringify(b));
function setOrDel(o, k, v) { if (v === undefined) delete o[k]; else o[k] = deepClone(v); }
/** The level spec at level L, else the nearest lower defined one. */
function lvAt(lv, L) { if (!lv) return undefined; for (let i = Math.min(L, lv.length - 1); i >= 0; i--) if (lv[i]) return lv[i]; return undefined; }

/** Spec of a placeholder: geometry, body properties, level formats (own paragraphs only). */
export function elementSpec(el) {
  const s = { g: { x: el.x, y: el.y, w: el.w, h: el.h } };
  if (el.text?.paragraphs) {
    s.b = {}; for (const k of B_KEYS) if (el.text[k] !== undefined) s.b[k] = el.text[k];
    const lv = [];
    for (const p of el.text.paragraphs) { const L = Math.min(8, p.level || 0); if (!lv[L]) lv[L] = levelOf(p); }
    s.lv = Array.from({ length: Math.max(1, lv.length) }, (_, i) => lv[i] || null);
  }
  return s;
}

/** Apply a parent spec to a child placeholder: full (reset / creation) or 3-way (inheritance). */
export function inheritInto(el, parent, { full = false, geometry = true } = {}) {
  if (!parent) return;
  const sync = full ? null : el.phSync;
  if (!full && !sync) {
    // first contact (older files, imports, new placeholders): only what the child does not set is taken
    if (el.text?.paragraphs && parent.lv) for (const p of el.text.paragraphs) {
      const P = lvAt(parent.lv, Math.min(8, p.level || 0));
      if (!P) continue;
      for (const k of P_KEYS) if (p[k] === undefined && P[k] !== undefined) p[k] = deepClone(P[k]);
      for (const r of p.runs || []) for (const k of R_KEYS) if (r[k] === undefined && P[k] !== undefined) r[k] = deepClone(P[k]);
    }
    el.phSync = snap(parent, el);
    return;
  }
  if (geometry && parent.g && (full || (sync.g && ['x', 'y', 'w', 'h'].every((k) => Math.abs((el[k] ?? 0) - (sync.g[k] ?? 0)) < 0.01)))) Object.assign(el, parent.g);
  if (el.text?.paragraphs && parent.b) for (const k of B_KEYS) if (full || eq(el.text[k], sync.b?.[k])) setOrDel(el.text, k, parent.b[k]);
  if (el.text?.paragraphs && parent.lv) {
    for (const p of el.text.paragraphs) {
      const L = Math.min(8, p.level || 0);
      const P = lvAt(parent.lv, L);
      if (!P) continue;
      const S = full ? null : (sync.lv ? sync.lv[L] : undefined);
      if (!full && !S) continue;   // no record for this level: leave it as it is
      for (const k of P_KEYS) if (full || eq(p[k], S[k])) setOrDel(p, k, P[k]);
      for (const r of p.runs || []) for (const k of R_KEYS) if (full || eq(r[k], S[k])) setOrDel(r, k, P[k]);
    }
  }
  el.phSync = snap(parent, el);
}
/** What the child keeps as its sync record: the parent's values, levels only as deep as useful. */
function snap(parent, el) {
  const o = {};
  if (parent.g) o.g = { ...parent.g };
  if (parent.b) o.b = { ...parent.b };
  if (parent.lv) {
    const maxL = el?.text?.paragraphs ? Math.max(0, ...el.text.paragraphs.map((p) => p.level || 0)) : 0;
    const n = Math.min(9, Math.max(maxL + 2, 2));
    o.lv = Array.from({ length: n }, (_, i) => deepClone(lvAt(parent.lv, i) || null));
  }
  return o;
}

// ── factories ──
const BOX = { title: [0.06, 0.05, 0.88, 0.14], body: [0.06, 0.22, 0.88, 0.70], date: [0.06, 0.92, 0.22, 0.055], footer: [0.33, 0.92, 0.34, 0.055], number: [0.72, 0.92, 0.22, 0.055] };
const at = (box, size) => ({ x: Math.round(box[0] * size.w), y: Math.round(box[1] * size.h), w: Math.round(box[2] * size.w), h: Math.round(box[3] * size.h) });

function textPh(kind, phType, phIdx, box, paras, props = {}) {
  return makeElement('text', { ...box, placeholder: kind, phType, phIdx, name: props.name || kind, text: textBody(paras, { autofit: 'shrink', ...(props.body || {}) }) });
}
function paraFrom(level, L) {
  const p = paragraph('', { level });
  for (const k of P_KEYS) if (L?.[k] !== undefined) p[k] = deepClone(L[k]);
  for (const k of R_KEYS) if (L?.[k] !== undefined) p.runs[0][k] = deepClone(L[k]);
  return p;
}
function footerPh(kind, size, k, align) {
  const ty = KIND_TYPE[kind];
  return textPh(kind, ty, { dt: 10, ftr: 11, sldNum: 12 }[ty], at(BOX[kind], size), [paraFrom(0, { size: Math.round(12 * k), color: 'theme:text', align })], { name: { date: 'Date', footer: 'Footer', number: 'Slide Number' }[kind], body: { vAlign: 'middle', autofit: 'none' } });
}

/** The master's own placeholders: title, body (5 sample levels), date, footer, slide number. */
export function masterPlaceholders(size, ts) {
  const k = size.h / 720;
  const title = textPh('title', 'title', 0, at(BOX.title, size), [paraFrom(0, ts.title)], { name: 'Title', body: { vAlign: 'middle' } });
  const body = textPh('body', 'body', 1, at(BOX.body, size), ts.body.slice(0, 5).map((L, i) => paraFrom(i, L)), { name: 'Text' });
  return [title, body, footerPh('date', size, k, 'left'), footerPh('footer', size, k, 'center'), footerPh('number', size, k, 'right')];
}

/** Placeholder type / idx of a built-in layout's placeholder kind. */
function phMeta(layoutId, kind, order) {
  const base = kind.replace(/\d+$/, '');
  let ty = KIND_TYPE[base] || 'body';
  if (base === 'title' && (layoutId === 'title' || layoutId === 'big-number')) ty = 'ctrTitle';
  if (base === 'subtitle' && layoutId === 'section') ty = 'body';
  if (base === 'body' && (layoutId === 'quote' || layoutId === 'picture-caption')) ty = 'body';
  return { phType: ty, phIdx: base === 'title' ? 0 : order };
}

/** One built-in layout (old fixed layouts keep their ids, so `slide.layout` stays valid). */
export function builtinLayout(id, size, ts) {
  const els = layoutElements(id, size);
  let n = 0;
  for (const e of els) {
    Object.assign(e, phMeta(id, e.placeholder, e.placeholder === 'title' ? 0 : ++n));
    if (e.text) {
      // a body placeholder shows the 5 levels of the master (its first level keeps the layout's tuning)
      if (/^(body|caption)/.test(e.placeholder) && e.text.paragraphs.length === 1) {
        const p0 = e.text.paragraphs[0];
        const tuned = levelOf(p0);
        e.text.paragraphs = ts.body.slice(0, 5).map((L, i) => (i === 0 ? paraFrom(0, { ...L, ...tuned }) : paraFrom(i, L)));
      }
      for (const p of e.text.paragraphs) p.runs = [{ ...p.runs[0], text: '' }];
    }
  }
  const k = size.h / 720;
  const footers = id === 'blank' || id === 'title' || id === 'section' || id === 'title-content' || id === 'two-content' || id === 'comparison' || id === 'title-only' || id === 'picture-caption' || id === 'agenda'
    ? [footerPh('date', size, k, 'left'), footerPh('footer', size, k, 'center'), footerPh('number', size, k, 'right')] : [];
  return { id, name: null, type: BUILTIN_TYPE[id] || 'cust', background: null, elements: [...els, ...footers], hideMasterShapes: false, showTitle: els.some((e) => e.placeholder === 'title'), showFooters: footers.length > 0, preserve: false };
}

/** A new master: theme decoration (`decor`), placeholders, text styles and the built-in layouts. */
export function makeMaster(size, { decor = [], background = null, name = null, theme = null } = {}) {
  const ts = defaultTextStyles(size.h);
  return {
    id: uid('m'), name, preserve: false, theme, background,
    elements: [...decor, ...masterPlaceholders(size, ts)], textStyles: ts,
    layouts: LAYOUTS.map((l) => builtinLayout(l.id, size, ts)),
  };
}

/** Theme decoration shapes (locked rectangles) of a deck theme. */
export function decorFromTheme(themeId, size) {
  const t = deckTheme(themeId);
  return (t.decor || []).map(([fx, fy, fw, fh, color]) => makeElement('shape', {
    name: 'Decoration', x: Math.round(fx * size.w), y: Math.round(fy * size.h), w: Math.max(1, Math.round(fw * size.w)), h: Math.max(1, Math.round(fh * size.h)),
    shape: 'rect', fill: { type: 'solid', color }, line: { color, width: 0 }, text: null, locked: true,
  }));
}

// ── lookups ──
export function getMaster(doc, id) { return doc.masters?.find((m) => m.id === id) || doc.masters?.[0] || null; }
export function masterOf(doc, slide) { return getMaster(doc, slide?.master); }
export function getLayout(master, id) { return master?.layouts?.find((l) => l.id === id) || null; }
export function layoutOf(doc, slide) { return getLayout(masterOf(doc, slide), slide?.layout); }
/** Display name of a layout / master. */
export function layoutName(l, lang = 'en') {
  if (!l) return '';
  if (l.name) return l.name;
  const b = LAYOUTS.find((x) => x.id === l.id);
  return b ? (lang === 'ko' ? b.ko : b.en) : (lang === 'ko' ? '사용자 지정 레이아웃' : 'Custom Layout');
}
export function masterName(doc, m, lang = 'en') {
  if (!m) return '';
  if (m.name) return m.name;
  const th = m.theme || doc.theme;
  const i = doc.masters.indexOf(m) + 1;
  return `${th?.name || (lang === 'ko' ? '마스터' : 'Master')}${doc.masters.length > 1 ? ` ${i}` : ''}`;
}
export function slidesUsing(doc, masterId, layoutId = null) {
  return doc.slides.filter((s) => (s.master || doc.masters[0]?.id) === masterId && (layoutId == null || s.layout === layoutId));
}
export function themeOf(doc, slide) { return masterOf(doc, slide)?.theme || doc.theme; }

/** Elements drawn under a slide: the master's (unless hidden) and the layout's, placeholders excluded. */
export function underlay(doc, slide) {
  if (!slide || !doc.masters?.length) return [];
  if (slide.isMaster) {
    if (!slide.isLayout) return [];
    const m = getMaster(doc, slide.masterId);
    const l = getLayout(m, slide.layoutId);
    return l && !l.hideMasterShapes ? m.elements.filter((e) => !e.placeholder) : [];
  }
  const m = masterOf(doc, slide);
  const l = getLayout(m, slide.layout);
  const out = [];
  if (!slide.hideMaster && !l?.hideMasterShapes) out.push(...m.elements.filter((e) => !e.placeholder));
  if (l && !slide.hideMaster) out.push(...l.elements.filter((e) => !e.placeholder));
  return out;
}
/** Background fill of a slide: own → layout → master → theme. */
export function backgroundOf(doc, slide) {
  if (slide?.background) return slide.background;
  if (slide?.isMaster) {
    const m = getMaster(doc, slide.masterId);
    if (slide.isLayout) return m?.background || (m?.theme || doc.theme).background;
    return (m?.theme || doc.theme).background;
  }
  const m = masterOf(doc, slide);
  return getLayout(m, slide?.layout)?.background || m?.background || (m?.theme || doc.theme)?.background || null;
}

/** Every element list of the masters, layouts, notes and handout masters (media walkers etc.). */
export function masterElementLists(doc) {
  const out = [];
  for (const m of doc.masters || []) { out.push(m.elements); for (const l of m.layouts || []) out.push(l.elements); }
  if (doc.notesMaster) out.push(doc.notesMaster.elements);
  if (doc.handoutMaster) out.push(doc.handoutMaster.elements);
  return out;
}
/** Every background fill of the masters / layouts. */
export function masterBackgrounds(doc) {
  const out = [];
  for (const m of doc.masters || []) { out.push(m.background); for (const l of m.layouts || []) out.push(l.background); }
  if (doc.notesMaster) out.push(doc.notesMaster.background);
  if (doc.handoutMaster) out.push(doc.handoutMaster.background);
  return out.filter(Boolean);
}

// ── slides from layouts ──
const footerKind = (e) => FOOTER_TYPES.includes(e.phType) || ['date', 'footer', 'number'].includes(String(e.placeholder || '').replace(/\d+$/, ''));

/** Effective spec of a layout placeholder: own levels over the master's (title / body / footer). */
function masterSpecFor(m, ty) {
  const cls = phClass(ty);
  const ts = m.textStyles;
  if (cls === 'title') { const ph = m.elements.find((e) => e.placeholder && phClass(e.phType) === 'title'); return { g: ph ? { x: ph.x, y: ph.y, w: ph.w, h: ph.h } : null, b: ph?.text ? pick(ph.text, B_KEYS) : null, lv: [ts.title] }; }
  if (FOOTER_TYPES.includes(cls) || cls === 'hdr') { const ph = m.elements.find((e) => e.phType === cls); return ph ? { ...elementSpec(ph), lv: elementSpec(ph).lv } : { lv: [ts.other] }; }
  const ph = m.elements.find((e) => e.placeholder && (e.phType === 'body' || e.phType === 'obj'));
  return { g: ph ? { x: ph.x, y: ph.y, w: ph.w, h: ph.h } : null, b: ph?.text ? pick(ph.text, B_KEYS) : null, lv: ts.body };
}
function pick(o, keys) { const r = {}; for (const k of keys) if (o[k] !== undefined) r[k] = o[k]; return r; }
/** Geometry follows the master only for the master's own kinds (title, body, footers). */
const followsMasterGeometry = (e) => ['title', 'ctrTitle'].includes(e.phType) ? e.phType === 'title' : FOOTER_TYPES.includes(e.phType) || (e.placeholder === 'body' && ['body', 'obj'].includes(e.phType));
function layoutPhSpec(m, lp) {
  const own = elementSpec(lp);
  const ms = masterSpecFor(m, lp.phType);
  if (own.lv) own.lv = Array.from({ length: 9 }, (_, i) => own.lv[i] || lvAt(ms.lv, i) || null);
  if (own.b && ms.b) own.b = { ...ms.b, ...own.b };
  return own;
}

/** Custom prompt: the text typed into a layout placeholder replaces the default prompt on slides. */
function customPrompt(lp) { const t = lp.text && !isTextEmpty(lp.text) ? plainText(lp.text).split('\n')[0].trim() : ''; return t || undefined; }

/** A slide placeholder made from a layout placeholder (one empty paragraph of the first level). */
export function slidePhFrom(m, lp) {
  const e = deepClone(lp);
  e.id = uid('e');
  delete e.phSync; delete e.prompt;
  if (e.type === 'image') { e.media = null; }
  if (e.text) {
    const p0 = e.text.paragraphs[0] || paragraph('');
    e.text.paragraphs = [{ ...p0, level: 0, runs: [{ ...(p0.runs?.[0] || {}), text: '' }] }];
  }
  const cp = customPrompt(lp); if (cp) e.prompt = cp;
  inheritInto(e, layoutPhSpec(m, lp), { full: true });
  return e;
}

/** Elements of a new slide on a layout (footers are added by Header & Footer, as in PowerPoint). */
export function slideElementsFor(doc, masterId, layoutId) {
  const m = getMaster(doc, masterId);
  const l = getLayout(m, layoutId) || m?.layouts?.[0];
  if (!l) return [];
  return l.elements.filter((e) => e.placeholder && !footerKind(e)).map((lp) => slidePhFrom(m, lp));
}

const typeGroup = (e) => { const ty = e.phType || KIND_TYPE[String(e.placeholder || '').replace(/\d+$/, '')] || 'body'; return phClass(ty) === 'title' ? 'title' : ty === 'pic' ? 'pic' : FOOTER_TYPES.includes(ty) ? ty : ['chart', 'tbl', 'dgm', 'media', 'clipArt'].includes(ty) ? ty : 'text'; };

/**
 * Put a slide on another layout (and master): placeholders are re-made from the layout and re-mapped
 * by type — text, pictures and objects typed into the old ones move into the new ones of the same type;
 * content that finds no place stays on the slide as ordinary objects (nothing is lost).
 */
export function applyLayout(doc, slide, masterId, layoutId, { reset = false } = {}) {
  const m = getMaster(doc, masterId);
  const l = getLayout(m, layoutId);
  if (!m || !l) return false;
  const old = slide.elements.filter((e) => e.placeholder);
  const others = slide.elements.filter((e) => !e.placeholder);
  const used = new Set();
  const out = [];
  for (const lp of l.elements.filter((e) => e.placeholder && !footerKind(e))) {
    const fresh = slidePhFrom(m, lp);
    // same key first (same layout / reset), then the first unused one of the same type group
    const o = old.find((e) => !used.has(e) && e.placeholder === lp.placeholder && typeGroup(e) === typeGroup(lp))
      || old.find((e) => !used.has(e) && typeGroup(e) === typeGroup(lp) && hasContent(e));
    if (o) {
      used.add(o);
      fresh.id = o.id;   // animations / comments / links keep pointing at it
      if (o.text && fresh.text && !isTextEmpty(o.text)) {
        // keep the typed text; Reset puts the layout's formatting back, a change of layout keeps only
        // what the user formatted by hand (properties that differ from what the old layout gave)
        fresh.text.paragraphs = deepClone(o.text.paragraphs);
        for (const k of B_KEYS) if (o.text[k] !== undefined) fresh.text[k] = o.text[k];
        const spec = layoutPhSpec(m, lp);
        if (reset || !o.phSync) inheritInto(fresh, spec, { full: true });
        else { fresh.phSync = deepClone(o.phSync); inheritInto(fresh, spec, { geometry: false }); }
      } else if (o.type === 'image' && o.media && fresh.type === 'image') { fresh.media = o.media; fresh.crop = o.crop; fresh.pic = o.pic; }
    }
    out.push(fresh);
  }
  // footers stay (re-linked to the new layout's footers), other leftovers with content stay as objects
  const leftovers = old.filter((e) => !used.has(e));
  const keep = [];
  for (const e of leftovers) {
    if (footerKind(e)) {
      const lp = l.elements.find((x) => x.placeholder && typeGroup(x) === typeGroup(e));
      if (lp) { const f = slidePhFrom(m, lp); f.id = e.id; f.text = e.text ? deepClone(e.text) : f.text; inheritInto(f, layoutPhSpec(m, lp), { full: true }); keep.push(f); }
      continue;
    }
    if (hasContent(e)) { const c = deepClone(e); delete c.placeholder; delete c.phType; delete c.phIdx; delete c.phSync; delete c.prompt; keep.push(c); }
  }
  slide.elements = [...out, ...others, ...keep];
  slide.master = m.id;
  slide.layout = l.id;
  return true;
}
function hasContent(e) { return (e.text && !isTextEmpty(e.text)) || (e.type === 'image' && !!e.media) || (e.type !== 'text' && e.type !== 'image' && e.type !== 'shape'); }

// ── migration / normalisation ──
/** Old documents: doc.master → masters[0], the fixed layouts → its layouts; slides get ids. */
export function normalizeMasters(d) {
  const hasOwnMaster = Object.prototype.hasOwnProperty.call(d, 'master') && Object.getOwnPropertyDescriptor(d, 'master').enumerable;
  if (!Array.isArray(d.masters) || !d.masters.length) {
    const old = hasOwnMaster ? d.master : null;
    const m = makeMaster(d.size, { decor: deepClone(old?.elements || []).filter((e) => !e.placeholder), background: old?.background || null });
    d.masters = [m];
  }
  if (hasOwnMaster) delete d.master;
  for (const m of d.masters) {
    m.id ||= uid('m');
    m.name ??= null; m.preserve ??= false; m.theme ??= null; m.background ??= null;
    m.elements ||= [];
    const def = defaultTextStyles(d.size.h);
    m.textStyles ||= def;
    m.textStyles.title ||= def.title;
    m.textStyles.body = Array.from({ length: 9 }, (_, i) => m.textStyles.body?.[i] || def.body[i]);
    m.textStyles.other ||= def.other;
    if (!m.elements.some((e) => e.placeholder)) m.elements.push(...masterPlaceholders(d.size, m.textStyles));
    m.layouts = Array.isArray(m.layouts) && m.layouts.length ? m.layouts : LAYOUTS.map((l) => builtinLayout(l.id, d.size, m.textStyles));
    for (const l of m.layouts) {
      l.id ||= uid('l'); l.name ??= null; l.type ||= 'cust'; l.background ??= null; l.elements ||= [];
      l.hideMasterShapes ??= false; l.preserve ??= false;
      l.showTitle ??= l.elements.some((e) => e.placeholder && phClass(e.phType) === 'title');
      l.showFooters ??= l.elements.some((e) => FOOTER_TYPES.includes(e.phType));
      for (const e of l.elements) if (e.placeholder && !e.phType) Object.assign(e, phMeta(l.id, e.placeholder, l.elements.indexOf(e)));
    }
    for (const e of m.elements) if (e.placeholder && !e.phType) e.phType = KIND_TYPE[String(e.placeholder).replace(/\d+$/, '')] || 'body';
  }
  const first = d.masters[0];
  for (const s of d.slides || []) {
    const m = d.masters.find((x) => x.id === s.master) || first;
    s.master = m.id;
    if (!m.layouts.some((l) => l.id === s.layout)) s.layout = m.layouts.find((l) => l.type === BUILTIN_TYPE[s.layout])?.id || m.layouts.find((l) => l.type === 'blank')?.id || m.layouts[0].id;
    // slide placeholders: link imported ones (phType / phIdx) to their layout placeholders by type + idx
    const l = getLayout(m, s.layout);
    for (const e of s.elements || []) {
      if (!e.placeholder && !e.phType) continue;
      const fresh = !e.phSync && e.phType;   // just imported: link by type + idx, as PowerPoint does
      if (l && (fresh || !l.elements.some((x) => x.placeholder === e.placeholder))) {
        const hit = l.elements.find((x) => x.placeholder && e.phIdx != null && x.phIdx === e.phIdx && phClass(x.phType) === phClass(e.phType || x.phType))
          || (fresh && phClass(e.phType) === 'title' ? l.elements.find((x) => x.placeholder && phClass(x.phType) === 'title') : null)
          || l.elements.find((x) => x.placeholder === e.placeholder)
          || l.elements.find((x) => x.placeholder && typeGroup(x) === typeGroup(e));
        if (hit) { e.placeholder = hit.placeholder; e.phType ||= hit.phType; e.phIdx ??= hit.phIdx; }
      }
      if (!e.phType && e.placeholder) { const lp = l?.elements.find((x) => x.placeholder === e.placeholder); e.phType = lp?.phType || KIND_TYPE[String(e.placeholder).replace(/\d+$/, '')] || 'body'; }
    }
  }
  normalizeNotesHandout(d);
  linkMasterAlias(d);
  syncMasters(d, { force: true });
  return d;
}

/**
 * Compatibility: `doc.master` (one master, older modules) is the first master — not saved (non-enumerable),
 * set again after undo / redo (store._apply) and in normalizeDoc.
 */
export function linkMasterAlias(d) {
  if (!d || !Array.isArray(d.masters)) return d;
  const desc = Object.getOwnPropertyDescriptor(d, 'master');
  if (desc && !desc.enumerable && desc.get) return d;
  if (desc) delete d.master;
  Object.defineProperty(d, 'master', {
    configurable: true, enumerable: false,
    get() { return this.masters[0]; },
    set(v) { if (v && this.masters[0]) { if ('background' in v) this.masters[0].background = v.background; if (Array.isArray(v.elements)) this.masters[0].elements = [...v.elements.filter((e) => !e.placeholder), ...this.masters[0].elements.filter((e) => e.placeholder)]; } },
  });
  return d;
}

// ── propagation ──
const lastKey = new WeakMap();
/**
 * Push master / layout changes down: master text styles ⇄ master placeholders, master → layout
 * placeholders, layout → slide placeholders. Cheap when nothing in the masters changed.
 */
export function syncMasters(d, { force = false } = {}) {
  if (!d?.masters?.length) return false;
  const key = JSON.stringify(d.masters);
  if (!force && lastKey.get(d) === key) return false;
  for (const m of d.masters) {
    const ts = m.textStyles;
    // master title / body placeholders ⇄ text styles (a format change on the placeholder is a style change)
    for (const ph of m.elements) {
      if (!ph.placeholder || !ph.text?.paragraphs) continue;
      const cls = phClass(ph.phType);
      if (cls === 'title') syncStyle(ph, [ts.title], 1);
      else if (cls === 'body' && (ph.phType === 'body' || ph.phType === 'obj')) syncStyle(ph, ts.body, 9);
    }
    const lpSpec = new Map();
    for (const l of m.layouts) {
      for (const lp of l.elements) {
        if (!lp.placeholder) continue;
        const ms = masterSpecFor(m, lp.phType);
        inheritInto(lp, { ...ms, lv: ms.lv ? Array.from({ length: 9 }, (_, i) => lvAt(ms.lv, i) || null) : undefined }, { geometry: followsMasterGeometry(lp) });
      }
      for (const lp of l.elements) if (lp.placeholder) lpSpec.set(`${l.id}\u0000${lp.placeholder}`, { lp, spec: layoutPhSpec(m, lp) });
    }
    for (const s of d.slides) {
      if ((s.master || d.masters[0].id) !== m.id) continue;
      for (const e of s.elements) {
        if (!e.placeholder) continue;
        const hit = lpSpec.get(`${s.layout}\u0000${e.placeholder}`);
        if (!hit) continue;
        inheritInto(e, hit.spec);
        const cp = customPrompt(hit.lp);
        if (cp) e.prompt = cp; else delete e.prompt;
      }
    }
  }
  lastKey.set(d, JSON.stringify(d.masters));
  return true;
}
/** Text styles ⇄ a master placeholder: a style change goes into the placeholder, a placeholder change into the style. */
function syncStyle(ph, levels, n) {
  const sync = ph.phSync?.lv;
  for (const p of ph.text.paragraphs) {
    const L = Math.min(n - 1, p.level || 0);
    const T = levels[L]; if (!T) continue;
    const S = sync?.[L];
    const r0 = p.runs?.[0] || {};
    for (const k of LEVEL_KEYS) {
      const isP = P_KEYS.includes(k);
      const cur = isP ? p[k] : r0[k];
      if (!S || !eq(T[k], S[k])) { if (isP) setOrDel(p, k, T[k]); else for (const r of p.runs || []) setOrDel(r, k, T[k]); }
      else if (!eq(cur, S[k])) setOrDel(T, k, cur);
    }
  }
  ph.phSync = { ...(ph.phSync || {}), lv: levels.map((x) => deepClone(x)) };
}

/** Slide footers are placeholders copied from the layout (as PowerPoint does); flags + text go to doc.headerFooter. */
export function applySlideFooters(d, slideIds, hf) {
  for (const s of d.slides) {
    if (!slideIds.includes(s.id)) continue;
    const m = masterOf(d, s);
    const l = getLayout(m, s.layout);
    const isTitle = l?.type === 'title';
    const want = { date: hf.date, footer: hf.footer, number: hf.slideNumber };
    for (const [kind, ty] of [['date', 'dt'], ['footer', 'ftr'], ['number', 'sldNum']]) {
      const on = want[kind] && !(hf.noTitle && isTitle);
      const has = s.elements.findIndex((e) => e.phType === ty || e.placeholder === kind);
      if (!on) { if (has >= 0) s.elements.splice(has, 1); continue; }
      const text = kind === 'number' ? String(d.slides.indexOf(s) + 1) : kind === 'footer' ? hf.footerText || '' : hf.dateMode === 'fixed' ? hf.dateText || '' : '';
      let el = has >= 0 ? s.elements[has] : null;
      if (!el) {
        const lp = l?.elements.find((e) => e.phType === ty) || m.elements.find((e) => e.phType === ty);
        if (!lp) continue;
        el = deepClone(lp); el.id = uid('e'); delete el.phSync; el.placeholder = lp.placeholder;
        s.elements.push(el);
      }
      if (el.text) { const p = el.text.paragraphs[0]; el.text.paragraphs = [{ ...p, runs: [{ ...(p.runs[0] || {}), text }] }]; }
      if (kind === 'date') { if (hf.dateMode === 'fixed') delete el.field; else el.field = 'datetime'; }
      if (kind === 'number') el.field = 'slidenum';
    }
  }
}
// ── notes master / handout master ──
export const NOTES_PAGE = { w: 720, h: 960 };   // 7.5 × 10 in at 96 dpi
function pagePh(kind, box, text = '', props = {}) {
  return makeElement('text', { ...box, placeholder: kind, phType: { header: 'hdr', date: 'dt', footer: 'ftr', number: 'sldNum', body: 'body', slideImage: 'sldImg' }[kind], name: kind,
    text: textBody([paragraph(text, { align: props.align || 'left' }, { size: props.size || 12, color: '#000000' })], { vAlign: props.vAlign || 'top', autofit: 'none' }), fill: { type: 'none' } });
}
export function defaultNotesMaster(size) {
  const W = NOTES_PAGE.w, H = NOTES_PAGE.h;
  const sw = 600, sh = Math.round(Math.min(380, sw * size.h / size.w));
  return {
    size: { ...NOTES_PAGE }, background: null, textStyle: { font: 'theme:body', size: 12, color: '#000000' },
    elements: [
      pagePh('header', { x: 0, y: 0, w: 312, h: 48 }),
      pagePh('date', { x: W - 312, y: 0, w: 312, h: 48 }, '', { align: 'right' }),
      { ...pagePh('slideImage', { x: Math.round((W - sw) / 2), y: 72, w: sw, h: sh }), text: null, line: { color: '#000000', width: 1, dash: 'solid' } },
      pagePh('body', { x: 72, y: 72 + sh + 36, w: W - 144, h: H - (72 + sh + 36) - 72 }),
      pagePh('footer', { x: 0, y: H - 48, w: 312, h: 48 }, '', { vAlign: 'bottom' }),
      pagePh('number', { x: W - 312, y: H - 48, w: 312, h: 48 }, '', { align: 'right', vAlign: 'bottom' }),
    ],
  };
}
export function defaultHandoutMaster() {
  const W = NOTES_PAGE.w, H = NOTES_PAGE.h;
  return {
    size: { ...NOTES_PAGE }, background: null, perPage: 6, orientation: 'portrait',
    elements: [
      pagePh('header', { x: 0, y: 0, w: 312, h: 48 }),
      pagePh('date', { x: W - 312, y: 0, w: 312, h: 48 }, '', { align: 'right' }),
      pagePh('footer', { x: 0, y: H - 48, w: 312, h: 48 }, '', { vAlign: 'bottom' }),
      pagePh('number', { x: W - 312, y: H - 48, w: 312, h: 48 }, '', { align: 'right', vAlign: 'bottom' }),
    ],
  };
}
export function defaultHeaderFooter() {
  return { slideNumber: false, footer: false, date: false, header: false, footerText: '', dateMode: 'auto', dateText: '', noTitle: false,
    notes: { header: false, headerText: '', date: false, dateMode: 'auto', dateText: '', number: true, footer: false, footerText: '' } };
}
export function normalizeNotesHandout(d) {
  if (!d.notesMaster || !Array.isArray(d.notesMaster.elements)) d.notesMaster = defaultNotesMaster(d.size);
  d.notesMaster.size ||= { ...NOTES_PAGE };
  d.notesMaster.textStyle = { font: 'theme:body', size: 12, color: '#000000', ...(d.notesMaster.textStyle || {}) };
  d.notesMaster.background ??= null;
  if (!d.handoutMaster || !Array.isArray(d.handoutMaster.elements)) d.handoutMaster = defaultHandoutMaster();
  d.handoutMaster.size ||= { ...NOTES_PAGE };
  d.handoutMaster.perPage ||= 6;
  d.handoutMaster.orientation ||= 'portrait';
  d.handoutMaster.background ??= null;
  const def = defaultHeaderFooter();
  d.headerFooter = { ...def, ...(d.headerFooter || {}), notes: { ...def.notes, ...(d.headerFooter?.notes || {}) } };
}
/** Orientation of a notes / handout page: swaps the page size and scales the placeholders. */
export function setPageOrientation(pm, orientation) {
  const portrait = orientation !== 'landscape';
  const want = portrait ? { w: NOTES_PAGE.w, h: NOTES_PAGE.h } : { w: NOTES_PAGE.h, h: NOTES_PAGE.w };
  if (pm.size.w === want.w && pm.size.h === want.h) { pm.orientation = orientation; return; }
  const sx = want.w / pm.size.w, sy = want.h / pm.size.h;
  walkElements(pm.elements, (e) => { e.x = Math.round(e.x * sx); e.y = Math.round(e.y * sy); e.w = Math.round(e.w * sx); e.h = Math.round(e.h * sy); });
  pm.size = want;
  pm.orientation = orientation;
}

/** Text a header / footer placeholder shows on a page (notes / handout pages, slides). */
export function fieldText(kind, hf, { number = 1, now = new Date(), lang = 'en' } = {}) {
  const dateOf = (mode, text) => (mode === 'fixed' ? text || '' : formatDate(hf.dateFormat || 'datetime1', now, hf.dateLang || (lang === 'ko' ? 'ko-KR' : 'en-US')));   // format / language: package textmore
  switch (kind) {
    case 'header': return hf.header ? hf.headerText || '' : '';
    case 'date': return hf.date ? dateOf(hf.dateMode, hf.dateText) : '';
    case 'footer': return hf.footer ? hf.footerText || '' : '';
    case 'number': return (hf.number ?? hf.slideNumber) ? String(number) : '';
    default: return '';
  }
}

// ── master view ──
/**
 * The master or a layout as an editable "slide" for the canvas: its elements / background are the
 * master's or layout's own (getters, so undo / redo, which replace the document, stay in step).
 * ref = { master: id, layout: id | null }
 */
export function pseudoSlide(getDoc, ref) {
  const target = () => {
    const d = getDoc();
    const m = getMaster(d, ref.master);
    return (ref.layout && getLayout(m, ref.layout)) || m;
  };
  const ps = {
    id: ref.layout ? `__layout_${ref.layout}` : `__master_${ref.master}`, layout: 'blank', notes: '',
    transition: { effect: 'none', duration: 0, advance: { onClick: true } }, animations: [], comments: [],
    isMaster: true, isLayout: !!ref.layout, masterId: ref.master, layoutId: ref.layout || null,
  };
  Object.defineProperty(ps, 'elements', { enumerable: true, get: () => target().elements, set: (v) => { target().elements = v; } });
  Object.defineProperty(ps, 'background', { enumerable: true, get: () => target().background ?? null, set: (v) => { target().background = v; } });
  Object.defineProperty(ps, 'hideMaster', { enumerable: true, get: () => (ref.layout ? !!target().hideMasterShapes : false), set: (v) => { if (ref.layout) target().hideMasterShapes = !!v; } });
  return ps;
}
