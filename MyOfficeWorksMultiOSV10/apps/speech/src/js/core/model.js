// The document model (Architecture.md §1): factories, layouts, normalisation, lookups.
// DOM-free.
import { uid, deepClone } from './util.js';
import { DECK_THEMES, themeForDoc, deckTheme, DEFAULT_DECK_THEME } from './deckThemes.js';
import { mediaDefaults, cameraDefaults, model3dDefaults, normalizeMediaElement, normalizeMediaDoc } from '../media/mediaModel.js';
import { normalizeMasters, slideElementsFor, getMaster, BUILTIN_TYPE, masterElementLists } from './masters.js';   // package master
import { normalizeNotes, normalizeTextmoreDoc } from '../textmore/tmModel.js';   // package textmore
import { onlineVideoDefaults, normalizeOnlineVideo, normalizeExtrasDoc, followedColor } from '../extras/extrasModel.js';   // package extras
import { normalizeDesignfileDoc, GALLERY_DEFAULTS } from '../designfile/dfModel.js';   // package designfile
import { resolveModColor } from './colorModel.js';   // package fillline: colour transforms
import { normalizeChart } from '../charts/types.js';   // package charts
import { normalizeMacrosDoc } from '../macros/macroModel.js';   // package macros
import { addinDefaults, normalizeAddin, normalizeOnlineDoc } from '../online/onlineModel.js';   // package online
import { migrateLegacyDoc } from './legacyNames.js';

export const SLIDE_SIZES = {
  '16:9': { w: 1280, h: 720 },
  '4:3': { w: 960, h: 720 },
  '16:10': { w: 1280, h: 800 },
  'a4': { w: 1123, h: 794 },
  'letter': { w: 1056, h: 816 },
  '1:1': { w: 1080, h: 1080 },
  '9:16': { w: 720, h: 1280 },
  // documents: letters, posters (portrait / landscape), cards
  'a4-portrait': { w: 794, h: 1123 },
  'letter-portrait': { w: 816, h: 1056 },
  'a3-portrait': { w: 1123, h: 1587 },
  'a3-landscape': { w: 1587, h: 1123 },
  'poster-portrait': { w: 1080, h: 1528 },     // 18 × 24 in ratio (3:4-ish ISO-like)
  'poster-landscape': { w: 1528, h: 1080 },
  'card-landscape': { w: 1050, h: 750 },       // 7 × 5 in
  'card-portrait': { w: 750, h: 1050 },
  'postcard': { w: 1134, h: 756 },             // 6 × 4 in
};
export const SIZE_GROUPS = {
  screen: ['16:9', '4:3', '16:10', '1:1', '9:16'],
  document: ['a4', 'a4-portrait', 'letter', 'letter-portrait'],
  poster: ['poster-portrait', 'poster-landscape', 'a3-portrait', 'a3-landscape'],
  card: ['card-landscape', 'card-portrait', 'postcard'],
};

export const LAYOUTS = [
  { id: 'title', ko: '제목 슬라이드', en: 'Title Slide' },
  { id: 'title-content', ko: '제목 및 내용', en: 'Title and Content' },
  { id: 'two-content', ko: '콘텐츠 2개', en: 'Two Content' },
  { id: 'comparison', ko: '비교', en: 'Comparison' },
  { id: 'section', ko: '구역 머리글', en: 'Section Header' },
  { id: 'title-only', ko: '제목만', en: 'Title Only' },
  { id: 'blank', ko: '빈 화면', en: 'Blank' },
  { id: 'picture-caption', ko: '캡션 있는 그림', en: 'Picture with Caption' },
  { id: 'quote', ko: '인용', en: 'Quote' },
  { id: 'big-number', ko: '큰 숫자', en: 'Big Number' },
  { id: 'agenda', ko: '목차', en: 'Agenda' },
  { id: 'photo-3', ko: '사진 3장', en: 'Three Photos' },
];

// Placeholder boxes in fractions of the slide: [x, y, w, h]
const LAYOUT_BOXES = {
  'title': { title: [0.08, 0.28, 0.84, 0.22], subtitle: [0.12, 0.53, 0.76, 0.14] },
  'title-content': { title: [0.06, 0.05, 0.88, 0.14], body: [0.06, 0.22, 0.88, 0.70] },
  'two-content': { title: [0.06, 0.05, 0.88, 0.14], body: [0.06, 0.22, 0.43, 0.70], body2: [0.51, 0.22, 0.43, 0.70] },
  'comparison': { title: [0.06, 0.05, 0.88, 0.14], caption: [0.06, 0.21, 0.43, 0.08], body: [0.06, 0.30, 0.43, 0.62], caption2: [0.51, 0.21, 0.43, 0.08], body2: [0.51, 0.30, 0.43, 0.62] },
  'section': { title: [0.08, 0.36, 0.84, 0.2], subtitle: [0.08, 0.57, 0.84, 0.1] },
  'title-only': { title: [0.06, 0.05, 0.88, 0.14] },
  'blank': {},
  'picture-caption': { picture: [0.05, 0.07, 0.55, 0.86], title: [0.64, 0.12, 0.31, 0.2], body: [0.64, 0.34, 0.31, 0.52] },
  'quote': { body: [0.1, 0.22, 0.8, 0.4], caption: [0.1, 0.66, 0.8, 0.1] },
  'big-number': { title: [0.1, 0.18, 0.8, 0.4], subtitle: [0.1, 0.6, 0.8, 0.14] },
  'agenda': { title: [0.06, 0.05, 0.88, 0.14], body: [0.12, 0.24, 0.76, 0.68] },
  'photo-3': { title: [0.06, 0.05, 0.88, 0.14], picture: [0.06, 0.24, 0.28, 0.66], picture2: [0.36, 0.24, 0.28, 0.66], picture3: [0.66, 0.24, 0.28, 0.66] },
};

export const PLACEHOLDER_PROMPTS = {
  title: { ko: '제목을 입력하려면 클릭하십시오', en: 'Click to add title' },
  subtitle: { ko: '부제목을 입력하려면 클릭하십시오', en: 'Click to add subtitle' },
  body: { ko: '텍스트를 입력하려면 클릭하십시오', en: 'Click to add text' },
  body2: { ko: '텍스트를 입력하려면 클릭하십시오', en: 'Click to add text' },
  caption: { ko: '캡션 입력', en: 'Add caption' },
  caption2: { ko: '캡션 입력', en: 'Add caption' },
  picture: { ko: '그림을 추가하려면 클릭하십시오', en: 'Click to add picture' },
  picture2: { ko: '그림 추가', en: 'Add picture' },
  picture3: { ko: '그림 추가', en: 'Add picture' },
};

export function emptyRun(props = {}) { return { text: '', ...props }; }
export function paragraph(text = '', pProps = {}, rProps = {}) {
  return { align: 'left', level: 0, bullet: null, lineHeight: 1.15, spaceBefore: 0, spaceAfter: 0, ...pProps, runs: [{ text, ...rProps }] };
}
export function textBody(paragraphs, props = {}) {
  return { paragraphs: paragraphs && paragraphs.length ? paragraphs : [paragraph('')], vAlign: 'top', inset: { l: 10, t: 6, r: 10, b: 6 }, autofit: 'none', wrap: true, columns: 1, ...props };
}
/** Plain text with '\n' → paragraphs (same properties for each). */
export function textFromPlain(str, pProps = {}, rProps = {}) {
  return String(str ?? '').split('\n').map((line) => paragraph(line, pProps, rProps));
}
export function plainText(tb) {
  if (!tb || !tb.paragraphs) return '';
  return tb.paragraphs.map((p) => p.runs.map((r) => r.text).join('')).join('\n');
}
export function isTextEmpty(tb) { return !plainText(tb).trim(); }

/** The slide's title: the title placeholder, else a text object named Title, else the topmost
 *  text with the biggest font (decks built from free text boxes, imported files). */
export function titleElement(slide) {
  const els = (slide?.elements || []).filter((e) => e.text);
  const ph = els.find((e) => e.placeholder === 'title');
  if (ph) return ph;
  const named = els.find((e) => /^(title|제목)$/i.test(e.name || '') && !isTextEmpty(e.text));
  if (named) return named;
  const size = (e) => Math.max(0, ...e.text.paragraphs.flatMap((p) => p.runs.map((r) => r.size || 18)));
  const cand = els.filter((e) => !isTextEmpty(e.text)).sort((a, b) => size(b) - size(a) || a.y - b.y);
  return cand[0] || null;
}

const BASE = { rot: 0, flipH: false, flipV: false, opacity: 1, locked: false, hidden: false };
// package tables: table style fields (styleId null = the look of tables made before the style gallery)
export const TABLE_STYLE_DEFAULTS = { styleId: null, header: true, banded: true, firstCol: false, lastCol: false, totalRow: false, bandedCols: false, headerRows: 1, headerCols: 1, footerRows: 1, bandColor: null, rules: [], borderColor: '#bfc5cc', borderWidth: 1, accent: 'theme:accent1' };

export function makeElement(type, props = {}) {
  const id = props.id || uid('e');
  const common = { id, type, name: props.name || '', x: 100, y: 100, w: 300, h: 160, ...BASE };
  switch (type) {
    case 'shape':
      return { ...common, shape: 'rect', adj: null, fill: { type: 'solid', color: 'theme:accent1' }, line: { color: 'theme:accent1', width: 0, dash: 'solid', head: 'none', tail: 'none' }, text: textBody([paragraph('', { align: 'center' }, { color: '#ffffff' })], { vAlign: 'middle' }), ...props, id };
    case 'text':
      return { ...common, h: 60, fill: { type: 'none' }, line: { color: 'theme:text', width: 0, dash: 'solid', head: 'none', tail: 'none' }, text: textBody([paragraph('')], { autofit: 'resize' }), ...props, id };
    case 'line':
      return { ...common, h: 0, line: { color: 'theme:text', width: 3, dash: 'solid', head: 'none', tail: 'none' }, connector: null, ...props, id };
    case 'image':
      return { ...common, media: null, crop: { l: 0, t: 0, r: 0, b: 0 }, filters: {}, radius: 0, line: { color: '#000000', width: 0, dash: 'solid' }, mask: null, pic: null, picOut: null, original: null, ...props, id };  // pic / picOut: pictures package; original: package dnd
    case 'table':
      return { ...common, cols: [], rows: [], style: { ...TABLE_STYLE_DEFAULTS, styleId: '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}' }, ...props, id };   // package tables: styleId = Medium Style 2 - Accent 1
    case 'worksheet':   // package tables: embedded spreadsheet (XLSX) worksheet (Architecture.md Extension: tables)
      return { ...common, w: 400, h: 120, cells: [['']], colW: [], rowH: [], fmt: {}, look: {}, fontSize: 11, showGrid: true, showHeaders: false, ...props, id };
    case 'chart':
      return { ...common, w: 640, h: 400, chart: { kind: 'column', categories: [], series: [], title: '', legend: 'bottom', labels: false, stacked: false, gridlines: true }, ...props, id };
    case 'media':
      return normalizeMediaElement({ ...common, ...mediaDefaults(props.kind === 'audio' ? 'audio' : 'video'), ...props, startMode: props.startMode || (props.autoplay ? 'auto' : 'click'), id });
    case 'camera':
      return normalizeMediaElement({ ...common, ...cameraDefaults(), ...props, id });
    case 'model3d':
      return normalizeMediaElement({ ...common, ...model3dDefaults(), ...props, id });
    case 'freeform':
      return { ...common, path: '', closed: false, fill: { type: 'none' }, line: { color: 'theme:accent1', width: 4, dash: 'solid', head: 'none', tail: 'none' }, ...props, id };
    case 'icon':
      return { ...common, w: 96, h: 96, icon: 'star', color: 'theme:accent1', ...props, id };
    case 'zoom':   // show package: Summary / Section / Slide Zoom (Architecture.md Extension: show)
      return { ...common, w: 320, h: 180, target: { kind: 'slide', id: null }, returnToZoom: true, zoomTransition: true, duration: 1, useBackground: false, image: null, line: { color: '#bfc5cc', width: 1, dash: 'solid' }, ...props, id };
    case 'gallery':   // package designfile: image gallery (Architecture.md Extension: designfile)
      return { ...common, w: 480, h: 320, ...JSON.parse(JSON.stringify(GALLERY_DEFAULTS)), ...props, id };
    case 'group':
      return { ...common, children: [], ...props, id };
    case 'attachment':   // package dnd: a file shown as an icon / preview card (Architecture.md Extension: dnd)
      return { ...common, w: 240, h: 200, media: null, preview: null, fileName: '', fileSize: 0, fileMime: 'application/octet-stream', display: 'preview', linkPath: null, embedKind: null, ...props, id };   // embedKind: package limits
    case 'equation':   // text package: LaTeX → MathML (render/math.js)
      return { ...common, w: 420, h: 90, latex: '', fontSize: 28, color: 'theme:text', display: true, align: 'center', ...props, id };
    case 'ink':   // package draw: pen / pencil / highlighter strokes (Architecture.md Extension: draw)
      return normalizeInk({ ...common, w: 1, h: 1, strokes: [], view: null, ...props, id });
    case 'addin':   // package online: live poll / QR code / timer / progress bar (online/onlineModel.js)
      return normalizeAddin({ ...common, ...addinDefaults(props.addin), ...props, id });
    case 'onlineVideo':   // package extras: YouTube / Vimeo / any embeddable video (extras/onlineVideo.js)
      return normalizeOnlineVideo({ ...common, ...onlineVideoDefaults(), ...props, id });
    default:
      throw new Error(`unknown element type ${type}`);
  }
}

export function makeTable(rows, cols, w, h) {
  const cw = w / cols, rh = h / rows;
  return {
    cols: Array.from({ length: cols }, () => cw),
    rows: Array.from({ length: rows }, () => ({ h: rh, cells: Array.from({ length: cols }, () => ({ text: textBody([paragraph('')], { vAlign: 'middle', inset: { l: 8, t: 4, r: 8, b: 4 } }), fill: null, rowSpan: 1, colSpan: 1, merged: false })) })),
  };
}

function placeholderElement(kind, box, size, theme) {
  const [fx, fy, fw, fh] = box;
  const x = Math.round(fx * size.w), y = Math.round(fy * size.h), w = Math.round(fw * size.w), h = Math.round(fh * size.h);
  const base = { placeholder: kind, x, y, w, h };
  const scale = size.h / 720;
  if (kind.startsWith('picture')) {
    return makeElement('image', { ...base, name: kind });
  }
  let p, vAlign = 'top';
  switch (kind) {
    case 'title':
      p = { align: 'left' }; vAlign = 'middle';
      return makeElement('text', { ...base, name: 'Title', text: textBody([paragraph('', p, { size: Math.round(40 * scale), b: true, font: 'theme:heading', color: 'theme:title' })], { vAlign, autofit: 'shrink' }) });
    case 'subtitle':
      return makeElement('text', { ...base, name: 'Subtitle', text: textBody([paragraph('', { align: 'left' }, { size: Math.round(24 * scale), color: 'theme:text' })], { autofit: 'shrink' }) });
    case 'caption': case 'caption2':
      return makeElement('text', { ...base, name: 'Caption', text: textBody([paragraph('', { align: 'left' }, { size: Math.round(22 * scale), b: true, color: 'theme:text' })], { vAlign: 'bottom', autofit: 'shrink' }) });
    default: // body, body2
      return makeElement('text', { ...base, name: kind === 'body2' ? 'Content 2' : 'Content', text: textBody([paragraph('', { bullet: { type: 'char', char: '•' }, spaceBefore: 6 }, { size: Math.round(24 * scale), color: 'theme:text' })], { autofit: 'shrink' }) });
  }
}

/** Placeholder adjustments per layout (centered titles etc.). */
function tuneLayout(layout, els, size) {
  const scale = size.h / 720;
  const byPh = Object.fromEntries(els.map((e) => [e.placeholder, e]));
  const setRun = (e, props) => { for (const p of e.text.paragraphs) { Object.assign(p.runs[0], props); } };
  const setPara = (e, props) => { for (const p of e.text.paragraphs) Object.assign(p, props); };
  if (layout === 'title') {
    setPara(byPh.title, { align: 'center' }); setRun(byPh.title, { size: Math.round(54 * scale) }); byPh.title.text.vAlign = 'bottom';
    setPara(byPh.subtitle, { align: 'center' });
  } else if (layout === 'section') {
    setRun(byPh.title, { size: Math.round(48 * scale) }); byPh.title.text.vAlign = 'bottom';
  } else if (layout === 'quote') {
    setPara(byPh.body, { align: 'center', bullet: null }); setRun(byPh.body, { size: Math.round(36 * scale), i: true, font: 'theme:heading' }); byPh.body.text.vAlign = 'middle';
    setPara(byPh.caption, { align: 'right' }); setRun(byPh.caption, { b: false, size: Math.round(22 * scale) }); byPh.caption.text.vAlign = 'top';
  } else if (layout === 'big-number') {
    setPara(byPh.title, { align: 'center' }); setRun(byPh.title, { size: Math.round(120 * scale), color: 'theme:accent1' }); byPh.title.text.vAlign = 'bottom';
    setPara(byPh.subtitle, { align: 'center' });
  } else if (layout === 'agenda') {
    setPara(byPh.body, { bullet: { type: 'num', style: '1.', start: 1 }, spaceBefore: 10 }); setRun(byPh.body, { size: Math.round(28 * scale) });
  } else if (layout === 'picture-caption') {
    setRun(byPh.title, { size: Math.round(32 * scale) }); byPh.title.text.vAlign = 'bottom';
    setPara(byPh.body, { bullet: null }); setRun(byPh.body, { size: Math.round(18 * scale) });
  }
}

export function layoutElements(layout, size, theme) {
  const boxes = LAYOUT_BOXES[layout] || {};
  const els = Object.entries(boxes).map(([kind, box]) => placeholderElement(kind, box, size, theme));
  tuneLayout(layout, els, size);
  return els;
}

export function defaultTransition() {
  return { effect: 'none', duration: 0.7, direction: 'left', advance: { onClick: true, after: null } };
}

export function makeSlide(doc, layout = 'title-content', props = {}) {
  // package master: placeholders come from the slide master's layout (by id, else a layout of the same type)
  if (doc.masters?.length) {
    const m = getMaster(doc, props.master);
    const l = m.layouts.find((x) => x.id === layout) || m.layouts.find((x) => x.type === BUILTIN_TYPE[layout]) || m.layouts.find((x) => x.type === 'obj') || m.layouts[0];
    return {
      id: uid('s'), layout: l.id, master: m.id, background: null, hidden: false, hideMaster: false,
      elements: slideElementsFor(doc, m.id, l.id),
      notes: '', transition: defaultTransition(), animations: [], comments: [],
      ...props, master: m.id, layout: l.id,
    };
  }
  return {
    id: uid('s'), layout, background: null, hidden: false, hideMaster: false,
    elements: layoutElements(layout, doc.size, doc.theme),
    notes: '', transition: defaultTransition(), animations: [], comments: [],
    ...props,
  };
}

/** Master decoration from a deck theme's decor list. */
export function masterFromTheme(themeId, size) {
  const t = deckTheme(themeId);
  return {
    background: null,
    elements: (t.decor || []).map(([fx, fy, fw, fh, color]) => makeElement('shape', {
      name: 'Decoration', x: Math.round(fx * size.w), y: Math.round(fy * size.h), w: Math.max(1, Math.round(fw * size.w)), h: Math.max(1, Math.round(fh * size.h)),
      shape: 'rect', fill: { type: 'solid', color }, line: { color, width: 0 }, text: null, locked: true,
    })),
  };
}

export function newDoc({ title = '', theme = DEFAULT_DECK_THEME, preset = '16:9', author = '' } = {}) {
  const size = { ...(SLIDE_SIZES[preset] || SLIDE_SIZES['16:9']), preset };
  const now = new Date().toISOString();
  const doc = {
    format: 'myspeech', version: 1, id: uid('d'), title, author, created: now, modified: now,
    size, theme: themeForDoc(theme), master: masterFromTheme(theme, size), sections: [], customShows: [], slides: [], media: {},
    settings: { loop: false, kiosk: false, showNotesFont: 18, usePresenter: true },
  };
  normalizeMasters(doc);   // package master: doc.master → doc.masters[0] with its layouts
  doc.slides.push(makeSlide(doc, 'title'));
  return doc;
}

/** Fill in missing fields of a loaded document (older files, imports). */
export function normalizeDoc(doc) {
  if (!doc || typeof doc !== 'object') throw new Error('not a document');
  const d = migrateLegacyDoc(doc);   // renamed fields / ids of earlier versions (core/legacyNames.js)
  d.format = 'myspeech'; d.version = 1;
  d.id ||= uid('d');
  d.title ??= ''; d.author ??= '';
  d.size = d.size && d.size.w > 0 && d.size.h > 0 ? d.size : { ...SLIDE_SIZES['16:9'], preset: '16:9' };
  if (!d.theme || !d.theme.colors) d.theme = themeForDoc(DEFAULT_DECK_THEME);
  d.theme.fonts ||= { heading: 'sans-serif', body: 'sans-serif' };
  d.theme.background ||= { type: 'solid', color: d.theme.colors.bg || '#ffffff' };
  if (!Array.isArray(d.masters)) { d.master ||= { background: null, elements: [] }; d.master.elements ||= []; }   // migrated by normalizeMasters below
  d.sections ||= [];
  d.customShows ||= [];   // show package
  if (d.print === undefined) d.print = null;   // print package: last used print settings (io/printSetup.js docSetupOf)
  d.media ||= {};
  d.settings = { loop: false, kiosk: false, showNotesFont: 18, usePresenter: true, ...(d.settings || {}) };
  d.settings = { showType: d.settings.kiosk ? 'kiosk' : 'speaker', range: { kind: 'all', from: 1, to: null, show: null }, noNarration: false, noAnimation: false, useTimings: true, ...d.settings };   // show package: Set Up Show
  d.slides ||= [];
  // package collab: document properties and protection (Architecture.md § Extension: collab)
  d.properties = { subject: '', manager: '', company: '', category: '', keywords: '', comments: '', status: '', lastModifiedBy: '', editMinutes: 0, ...(d.properties || {}) };
  d.properties.custom = Array.isArray(d.properties.custom) ? d.properties.custom : [];
  d.protection = { final: false, readOnlyRecommended: false, modify: null, ...(d.protection || {}) };
  for (const s of d.slides) {
    s.id ||= uid('s');
    s.layout ||= 'blank';
    s.elements ||= [];
    s.notes ??= '';
    normalizeNotes(s);   // package textmore: rich notes (notesBody) + the plain-text mirror (notes)
    s.transition = { ...defaultTransition(), ...(s.transition || {}) };
    s.transition.advance = { onClick: true, after: null, ...(s.transition.advance || {}) };
    s.animations ||= [];
    for (const a of s.animations) if (a.byParagraph && a.textLevel == null) a.textLevel = 1;   // show package
    s.comments ||= [];
    for (const c of s.comments) { c.replies ||= []; c.resolved ??= false; c.target ??= null; c.mentions ||= []; } // package collab
    walkElements(s.elements, (e) => { for (const [k, v] of Object.entries(BASE)) if (e[k] === undefined) e[k] = v; e.id ||= uid('e'); });
    walkElements(s.elements, (e) => { if (e.type === 'equation') { e.latex ??= ''; e.fontSize ??= 28; e.color ??= 'theme:text'; e.display ??= true; e.align ??= 'center'; } });   // text package
    walkElements(s.elements, (e) => { if (e.type === 'ink') normalizeInk(e); });   // package draw
    walkElements(s.elements, (e) => { if (e.type === 'chart' && e.chart) normalizeChart(e.chart); });   // package charts
    walkElements(s.elements, (e) => { if (e.type === 'table') { e.style = { ...TABLE_STYLE_DEFAULTS, ...(e.style || {}) }; if (!Array.isArray(e.style.rules)) e.style.rules = []; } });   // package tables
  }
  normalizeMasters(d);   // package master: masters, layouts, notes / handout masters, placeholder inheritance
  if (!d.slides.length) d.slides.push(makeSlide(d, 'title'));
  normalizePictures(d);   // pictures package: pic / picOut defaults on picture elements
  normalizeMediaDoc(d);   // media package: soundtrack, recordings, media / camera / model3d fields
  normalizeExtrasDoc(d);   // package extras: online video fields
  normalizeDesignfileDoc(d);   // package designfile: theme parts, galleries, object titles / captions, show options
  normalizeTextmoreDoc(d);   // package textmore: named text styles (doc.namedStyles)
  normalizeMacrosDoc(d);   // package macros: doc.macros (BASIC / JavaScript modules)
  normalizeOnlineDoc(d);   // package online: add-in elements (polls, QR codes, timers, progress bars)
  return d;
}

/** package draw: defaults of an ink element (strokes, view box, stroke fields). */
export function normalizeInk(e) {
  e.strokes = Array.isArray(e.strokes) ? e.strokes : [];
  for (const s of e.strokes) {
    s.tool = ['pen', 'pencil', 'highlighter'].includes(s.tool) ? s.tool : 'pen';
    s.color ||= '#000000'; s.width = Number(s.width) > 0 ? Number(s.width) : 3;
    s.opacity ??= s.tool === 'highlighter' ? 0.5 : 1; s.effect ||= 'none';
    s.pts = Array.isArray(s.pts) ? s.pts.filter((q) => Array.isArray(q) && q.length >= 2).map((q) => [Number(q[0]) || 0, Number(q[1]) || 0, q[2] ?? 0.5, q[3] ?? 0]) : [];
  }
  if (!e.view || !(e.view.w > 0) || !(e.view.h > 0)) e.view = { w: e.w > 0 ? e.w : 1, h: e.h > 0 ? e.h : 1 };
  return e;
}

/** Visit every element (groups included, depth first). */
export function walkElements(list, fn, parent = null) {
  for (const e of list || []) {
    fn(e, parent);
    if (e.type === 'group') walkElements(e.children, fn, e);
  }
}

export function findElement(slide, id) {
  let hit = null, owner = null;
  walkElements(slide.elements, (e, p) => { if (!hit && e.id === id) { hit = e; owner = p; } });
  return hit ? { el: hit, parent: owner, list: owner ? owner.children : slide.elements } : null;
}

/** Deep copy of an element with new ids (children too). */
export function cloneElement(el) {
  const c = deepClone(el);
  walkElements([c], (e) => { e.id = uid('e'); });
  return c;
}

/** Duplicate a slide: new ids, but each element remembers its origin (`match`) for the Transform transition. */
export function cloneSlide(slide) {
  const c = deepClone(slide);
  c.id = uid('s');
  const map = new Map();
  walkElements(c.elements, (e) => { const n = uid('e'); map.set(e.id, n); e.match = e.match || e.id; e.id = n; });
  c.animations = c.animations.map((a) => ({ ...a, id: uid('a'), target: map.get(a.target) || a.target, ...(a.trigger?.element ? { trigger: { ...a.trigger, element: map.get(a.trigger.element) || a.trigger.element } } : {}) }));
  c.comments = [];
  return c;
}

/** Theme colour reference → hex. */
export function resolveColor(c, theme) {
  if (typeof c !== 'string') return c;
  if (c.includes(';')) return resolveModColor(c, (base) => resolveColor(base, theme));   // package fillline: lumMod / lumOff / alpha …
  if (c === 'theme:folLink') return followedColor(theme);   // package extras: followed hyperlink (derived when the theme has none)
  if (c.startsWith('theme:')) return theme?.colors?.[c.slice(6)] || '#000000';
  return c;
}
export function resolveFont(f, theme) {
  if (!f) return theme?.fonts?.body;
  if (f === 'theme:heading') return theme?.fonts?.heading;
  if (f === 'theme:body') return theme?.fonts?.body;
  return f;
}

export const THEME_COLOR_KEYS = ['bg', 'text', 'title', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'link'];

/** Apply a deck theme to a document (keeps explicit colours, swaps theme references). */
export function applyDeckTheme(doc, themeId) {
  doc.theme = themeForDoc(themeId);
  doc.master = masterFromTheme(themeId, doc.size);
}

/** Scale everything when the slide size changes. mode: 'scale' | 'fit' (keep aspect, centre). */
export function resizeDoc(doc, w, h, preset = 'custom', mode = 'scale') {
  const sx = w / doc.size.w, sy = h / doc.size.h;
  const k = mode === 'max' ? Math.max(sx, sy) : Math.min(sx, sy);   // package designfile: 'max' = Maximize (content may run past the slide)
  const keep = mode === 'fit' || mode === 'max';
  const offX = keep ? (w - doc.size.w * k) / 2 : 0, offY = keep ? (h - doc.size.h * k) / 2 : 0;
  const fx = keep ? k : sx, fy = keep ? k : sy;
  const apply = (e) => {
    e.x = e.x * fx + offX; e.y = e.y * fy + offY; e.w *= fx; e.h *= fy;
    if (e.type === 'table') { e.cols = e.cols.map((c) => c * fx); e.rows.forEach((r) => { r.h *= fy; }); }
    const g = e.phSync?.g;   // package master: the inherited geometry scales with it
    if (g) { g.x = g.x * fx + offX; g.y = g.y * fy + offY; g.w *= fx; g.h *= fy; }
  };
  for (const s of doc.slides) walkElements(s.elements, apply);
  if (doc.masters) { for (const m of doc.masters) { walkElements(m.elements, apply); for (const l of m.layouts) walkElements(l.elements, apply); } } else walkElements(doc.master.elements, apply);
  doc.size = { w, h, preset };
}

export function slideIndex(doc, id) { return doc.slides.findIndex((s) => s.id === id); }

export function sectionOf(doc, slideId) {
  const idx = slideIndex(doc, slideId);
  let best = null;
  for (const sec of doc.sections) {
    const si = slideIndex(doc, sec.start);
    if (si >= 0 && si <= idx && (!best || si >= slideIndex(doc, best.start))) best = sec;
  }
  return best;
}

export function docStats(doc) {
  let words = 0, chars = 0, elements = 0, images = 0;
  for (const s of doc.slides) {
    walkElements(s.elements, (e) => {
      elements++;
      if (e.type === 'image') images++;
      const t = e.text ? plainText(e.text) : '';
      chars += t.length; words += t.split(/\s+/).filter(Boolean).length;
    });
  }
  return { slides: doc.slides.length, hidden: doc.slides.filter((s) => s.hidden).length, words, chars, elements, images, media: Object.keys(doc.media).length };
}

export { DECK_THEMES };

// pictures package (Architecture.md › Extension: pictures): picture adjustment defaults
function normalizePictures(d) {
  const fix = (e) => {
    if (e.type !== 'image') return;
    if (e.pic === undefined) e.pic = null;
    if (e.picOut === undefined) e.picOut = null;
    if (e.pic && !Array.isArray(e.pic.alpha)) e.pic.alpha = [];
    if (e.crop) for (const k of ['l', 't', 'r', 'b']) if (typeof e.crop[k] !== 'number') e.crop[k] = 0;
  };
  for (const s of d.slides) walkElements(s.elements, fix);
  for (const list of d.masters ? masterElementLists(d) : [d.master?.elements || []]) walkElements(list, fix);   // package master
}
