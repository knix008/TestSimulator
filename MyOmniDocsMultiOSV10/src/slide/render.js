// Slides to HTML: the editor, the thumbnails, the slide show and printing all draw a slide with
// these functions, so they look the same. Lengths in the model are points; `scale` is px per pt.
import { chartSvg } from '../office/chart.js';
import { chartColors, rendered } from './chartdata.js';
import { wordArtPng, parseEffect, textEffectCss } from '../ui/wordart.js';
import { inkPng } from '../ui/ink.js';
import { connectorPath } from './connect.js';
import { boxEffects, diagonalCss, lightFilter, withMirror } from './boxfx.js';
import { behind, fillCssBackground, layoutTabs, lineCss, svgFillDef, themeOf } from './look.js';
import { escapeHtml } from '../ui/dom.js';

/** Preset shape outlines for a 100 × 100 box (from the core's `slide.shapes`, set once). */
let SHAPES = new Map();
export function setShapes(list) { SHAPES = new Map((list ?? []).map((s) => [s.id, s])); }
export const shapeList = () => [...SHAPES.values()];
export const shapePath = (id) => SHAPES.get(id)?.path ?? 'M0 0H100V100H0Z';
/** The parts of a preset: [{ d, fill, stroke }] (shaded faces of a cube, a can…), or one part. */
const shapeParts = (id) => {
  const s = SHAPES.get(id);
  if (s?.paths?.length) return s.paths;
  return [{ d: s?.fill ?? s?.path ?? 'M0 0H100V100H0Z', fill: 'norm', stroke: true }];
};

// A preset whose outline has adjust values (a chevron's notch, a rounded corner) changes with the box's
// proportions: the core gives its path for each size (`slide.shapePath`). Until a size's answer is here
// the 100 × 100 outline stands in, stretched; the listeners redraw when answers arrive.
const SIZED = new Map();
const pending = new Set();
const listeners = new Set();
let shapeSource = null;
let notifyTimer = 0;
/** Where sized outlines come from: (args) → Promise<{ path, paths, textRect }> (the core's slide.shapePath). */
export function setShapeSource(fn) { shapeSource = fn; }
/** Called (once per batch) when sized outlines arrive; returns a function that stops it. */
export function onShapesReady(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const sizedKey = (el) => `${el.shape}|${Math.round(el.w * 4) / 4}|${Math.round(el.h * 4) / 4}|${el.adj ? JSON.stringify(el.adj) : ''}`;
/** Whether the element's outline depends on its proportions (else the 100 × 100 one scales exactly). */
const needsSized = (el) => !el.custom && el.shape && el.shape !== 'rect' && (el.adj || (SHAPES.get(el.shape)?.adj && Math.abs(el.w - el.h) > 0.5)) && el.w > 0 && el.h > 0;
function fetchSized(el) {
  const key = sizedKey(el);
  if (!shapeSource || pending.has(key)) return Promise.resolve(SIZED.get(key));
  pending.add(key);
  return Promise.resolve(shapeSource({ shape: el.shape, w: Math.round(el.w * 4) / 4, h: Math.round(el.h * 4) / 4, adj: el.adj ?? undefined }))
    .then((reply) => {
      if (SIZED.size > 4000) SIZED.delete(SIZED.keys().next().value);
      // A preset the core cannot size keeps the stand-in (false: not asked again).
      SIZED.set(key, reply?.path ? reply : false);
      if (reply?.path) { clearTimeout(notifyTimer); notifyTimer = setTimeout(() => listeners.forEach((fn) => fn()), 0); }
      return reply;
    })
    .catch(() => { SIZED.set(key, false); return null; })
    .finally(() => pending.delete(key));
}
/** The sized outline of an element when known (null: draw the 100 × 100 one); asks for it otherwise. */
function sizedShape(el) {
  if (!needsSized(el)) return null;
  const hit = SIZED.get(sizedKey(el));
  if (hit === undefined) fetchSized(el);
  return hit || null;
}
/** Asks for every sized outline a presentation needs and waits for them (before a show or printing). */
export async function prepareShapes(pres) {
  const wanted = [];
  const visit = (list) => { for (const el of list ?? []) { if (needsSized(el) && !SIZED.has(sizedKey(el))) wanted.push(el); visit(el.children); } };
  for (const slide of pres?.slides ?? []) visit(slide.elements);
  await Promise.all(wanted.map((el) => fetchSized(el)));
}

/** A colour made lighter or darker for a shaded face. */
function shade(hex, how) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? '');
  if (!m || !how || how === 'norm') return hex;
  const k = { lighten: 0.4, lightenLess: 0.2, darken: -0.4, darkenLess: -0.2 }[how] ?? 0;
  const n = parseInt(m[1], 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.round(k > 0 ? c + (255 - c) * k : c * (1 + k)));
  return `#${ch.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

const css = (value) => escapeHtml(String(value));
/** A font name for a style attribute: in single quotes (a double quote would end the attribute). */
const fontName = (name) => `'${String(name).replace(/['"\\<>&;]/g, '')}'`;
const alphaColor = (hex, alpha = 1) => {
  if (!hex || alpha >= 1) return hex;
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
};

export function backgroundCss(bg, theme, scale = 1) {
  return fillCssBackground(bg ?? theme?.background ?? { type: 'solid', color: theme?.colors?.lt1 ?? '#ffffff' }, scale);
}

function fillCss(fill) {
  if (!fill || fill.type === 'none') return 'none';
  if (fill.type === 'gradient' && fill.stops?.length) return `url(#g)`;
  return alphaColor(fill.color ?? '#4472c4', fill.alpha ?? 1);
}

/** The SVG gradient definition for a gradient fill (id `g` inside that element's own SVG). */
function gradientDef(fill, id) {
  if (fill?.type !== 'gradient' || !fill.stops?.length) return '';
  if (fill.radial) return `<defs><radialGradient id="${id}">${fill.stops.map((s) => `<stop offset="${s.pos ?? 0}" stop-color="${s.color}"${(s.alpha ?? 1) < 1 ? ` stop-opacity="${s.alpha}"` : ''}/>`).join('')}</radialGradient></defs>`;
  const a = ((fill.angle ?? 90) * Math.PI) / 180;
  const x = Math.cos(a) / 2; const y = Math.sin(a) / 2;
  return `<defs><linearGradient id="${id}" x1="${0.5 - x}" y1="${0.5 - y}" x2="${0.5 + x}" y2="${0.5 + y}">${fill.stops.map((s) => `<stop offset="${s.pos ?? 0}" stop-color="${s.color}"${(s.alpha ?? 1) < 1 ? ` stop-opacity="${s.alpha}"` : ''}/>`).join('')}</linearGradient></defs>`;
}

const DASHES = { dash: '6 4', dot: '1.5 3', dashDot: '6 3 1.5 3', longDash: '10 5' };

/** Numbers for numbered paragraphs (1. 2. …, a) b) …). */
function numberLabel(n, scheme = 'arabicPeriod') {
  const alpha = (k) => { let s = ''; while (k > 0) { k -= 1; s = String.fromCharCode(97 + (k % 26)) + s; k = Math.floor(k / 26); } return s; };
  const roman = (k) => { const map = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']]; let s = ''; for (const [v, r] of map) while (k >= v) { s += r; k -= v; } return s; };
  if (scheme.startsWith('alphaLc')) return `${alpha(n)}${scheme.endsWith('ParenR') ? ')' : '.'}`;
  if (scheme.startsWith('alphaUc')) return `${alpha(n).toUpperCase()}${scheme.endsWith('ParenR') ? ')' : '.'}`;
  if (scheme.startsWith('romanLc')) return `${roman(n)}.`;
  if (scheme.startsWith('romanUc')) return `${roman(n).toUpperCase()}.`;
  if (scheme.endsWith('ParenR')) return `${n})`;
  if (scheme.endsWith('ParenBoth')) return `(${n})`;
  return `${n}.`;
}

/** A text body as HTML (paragraph divs with runs). `scale` px per pt. */
export function textHtml(body, scale, theme, { placeholder = '', edit = false } = {}) {
  if (!body) return '';
  const counters = [];
  const paras = (body.paragraphs ?? []).map((p) => {
    const level = p.level ?? 0;
    let bullet = '';
    if (p.bullet?.type === 'number') {
      counters.length = level + 1;
      counters[level] = (counters[level] ?? ((p.bullet.startAt ?? 1) - 1)) + 1;
      bullet = numberLabel(counters[level], p.bullet.scheme);
    } else { counters.length = level; if (p.bullet?.type === 'char') bullet = p.bullet.char || '•'; else if (p.bullet?.type === 'picture' && p.bullet.src) bullet = ' '; }
    const firstRun = p.runs?.find((r) => r.text) ?? p.runs?.[0] ?? {};
    const size = (firstRun.size ?? 18) * scale;
    const runs = (p.runs ?? []).map((r) => runHtml(r, scale, theme, edit, p.tabs?.length)).join('');
    const style = [
      `text-align:${p.align ?? 'left'}`,
      p.lineExact ? `line-height:${p.lineExact * scale}px` : `line-height:${(p.lineSpacing ?? 1) * 1.2}`,
      p.align === 'distributed' ? 'text-align:justify;text-align-last:justify' : '',
      p.spaceBefore ? `margin-top:${p.spaceBefore * scale}px` : '',
      p.spaceAfter ? `margin-bottom:${p.spaceAfter * scale}px` : '',
      p.marginLeft !== undefined
        ? `padding-left:${p.marginLeft * scale}px${!bullet && p.indent ? `;text-indent:${p.indent * scale}px` : ''}`
        : bullet || level ? `padding-left:${(level * 27 + (bullet ? 20 : 0)) * scale + (p.indent ?? 0) * scale}px` : '',
      `font-size:${size}px`,
    ].filter(Boolean).join(';');
    // An empty line shows its sign only while it can be typed into.
    if (!edit && !(p.runs ?? []).some((r) => r.text || r.field)) bullet = '';
    const bulletColor = p.bullet?.color ?? firstRun.color ?? '';
    const bulletAt = p.marginLeft !== undefined ? Math.max(0, p.marginLeft + (p.indent ?? 0)) : level * 27;
    const bulletStyle = `--bullet-indent:${bulletAt * scale}px;${bulletColor ? `--bullet-color:${bulletColor};` : ''}${p.bullet?.font ? `--bullet-font:${fontName(p.bullet.font)};` : ''}${p.bullet?.size && p.bullet.size !== 1 ? `--bullet-size:${p.bullet.size}em;` : ''}${p.bullet?.type === 'picture' && p.bullet.src ? `--bullet-img:url('${p.bullet.src.replace(/['"<>\\]/g, '')}');` : ''}`;
    const tabs = p.tabs?.length ? ` data-scale="${scale}" data-tabs="${[...p.tabs].sort((a, b) => a.pos - b.pos).map((s) => `${Number(s.pos)}:${escapeHtml(s.align ?? 'left')}`).join(',')}"` : '';
    return `<div class="sp-para" data-level="${level}" ${bullet ? `data-bullet="${escapeHtml(bullet)}" style="${style};${bulletStyle}"` : `style="${style}"`} data-align="${p.align ?? 'left'}"${tabs}${p.bullet?.type === 'picture' ? ' data-pic="1"' : ''} ${p.bullet ? `data-btype="${p.bullet.type}"` : ''}>${runs || '<br>'}</div>`;
  }).join('');
  const empty = !(body.paragraphs ?? []).some((p) => (p.runs ?? []).some((r) => r.text));
  const sign = body.paragraphs?.[0]?.bullet?.type === 'char' ? body.paragraphs[0].bullet.char || '•' : '';
  return empty && placeholder ? `${paras}<div class="sp-placeholder" contenteditable="false"${sign ? ` data-sign="${escapeHtml(sign)}"` : ''}>${escapeHtml(placeholder)}</div>` : paras;
}

/** Today's date for a date field (the language of the page). */
export const todayText = () => new Date().toLocaleDateString(document.documentElement.lang === 'ko' ? 'ko-KR' : 'en-US', { year: 'numeric', month: 'long', day: 'numeric' });

// The date and time fields a presentation file knows, as the reader's language writes them.
const YMD = { year: 'numeric', month: 'numeric', day: 'numeric' }; const HM = { hour: '2-digit', minute: '2-digit', hour12: false }; const HM12 = { hour: 'numeric', minute: '2-digit', hour12: true };
const DATES = {
  datetime1: YMD, datetime2: { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }, datetime3: { year: 'numeric', month: 'long', day: 'numeric' }, datetime4: { year: 'numeric', month: 'short', day: 'numeric', weekday: 'short' },
  datetime5: { year: '2-digit', month: 'short', day: '2-digit' }, datetime6: { year: 'numeric', month: 'long' }, datetime7: { year: '2-digit', month: 'short' }, datetime8: { ...YMD, ...HM12 }, datetime9: { ...YMD, ...HM12, second: '2-digit' },
  datetime10: HM, datetime11: { ...HM, second: '2-digit' }, datetime12: HM12, datetime13: { ...HM12, second: '2-digit' },
};
export const DATE_FIELDS = Object.keys(DATES);
/** A date field's text now; '' for a field that is none. */
export function dateText(field, now = new Date()) {
  if (DATES[field]) return new Intl.DateTimeFormat(document.documentElement.lang === 'ko' ? 'ko-KR' : 'en-US', DATES[field]).format(now);
  return /^datetime/.test(field ?? '') ? todayText() : '';
}

/** A run as data on its element while it is typed into: what its style has no words for comes back from it. */
const runData = (r) => { const { text: _t, field: _f, ...rest } = r; return ` data-run="${escapeHtml(JSON.stringify(rest))}"`; };

function runHtml(r, scale, theme, edit = false, tabs = false) {
  const lines = lineCss(r);
  const style = [
    r.font || r.fontEa ? `font-family:${[r.font, r.fontEa, theme?.fonts?.minorLatin ?? 'Segoe UI', theme?.fonts?.minor].filter(Boolean).map(fontName).join(', ')}, sans-serif` : '',
    r.spacing ? `letter-spacing:${r.spacing * scale}px` : '',
    r.size ? `font-size:${r.size * scale}px` : '',
    r.bold ? 'font-weight:700' : '',
    r.italic ? 'font-style:italic' : '',
    lines.css,
    r.smallCaps ? 'font-variant-caps:small-caps' : '',
    r.color ? `color:${r.color}` : '',
    r.highlight ? `background:${r.highlight}` : '',
    r.baseline ? `vertical-align:${r.baseline > 0 ? 'super' : 'sub'};font-size:${(r.size ?? 18) * scale * 0.7}px` : '',
    r.caps ? 'text-transform:uppercase' : '',
    r.effect ? effectCss(r.effect, scale) : '',
  ].filter(Boolean).join(';');
  const fieldText = r.field === 'slidenum' ? '#' : r.field ? dateText(r.field) || (r.text ?? '') : null;
  let textPart = fieldText !== null ? `<span class="sp-field" data-field="${escapeHtml(r.field)}"${edit ? ' contenteditable="false"' : ''}>${escapeHtml(fieldText)}</span>` : escapeHtml(r.text ?? '').replace(/\n/g, '<br>').replace(/\v/g, '<br>');
  if (tabs) textPart = textPart.replace(/\t/g, '<span class="sp-tab">\t</span>');
  if (lines.inner && fieldText !== null) textPart = `<span class="sp-w" style="${lines.inner}">${textPart}</span>`;
  else if (lines.inner) textPart = r.underlineKind === 'words' ? textPart.replace(/(<br>|<[^>]+>|\s+)|([^\s<]+)/g, (m, gap, word) => (word ? `<span class="sp-w" style="${lines.inner}">${word}</span>` : gap)) : `<span class="sp-w" style="${lines.inner}">${textPart}</span>`;
  const inner = `<span class="sp-run"${edit ? runData(r) : ''} ${style ? `style="${style}"` : ''} ${r.font ? `data-font="${escapeHtml(r.font)}"` : ''} ${r.size ? `data-size="${r.size}"` : ''}${r.effect ? ` data-fx="${escapeHtml(r.effect)}"` : ''}>${textPart}</span>`;
  return r.link ? `<a class="sp-link" href="${escapeHtml(r.link)}" data-link="${escapeHtml(r.link)}">${inner}</a>` : inner;
}

/** The CSS of letter effects ("outline:…;shadow:…;glow:…") at a scale (px a point). */
export function effectCss(text, scale) {
  const fx = parseEffect(text);
  const k = scale * 0.75; // textEffectCss writes pt (4/3 px)
  if (fx.outline) fx.outline.width *= k;
  if (fx.shadow) for (const key of ['dx', 'dy', 'blur']) fx.shadow[key] *= k;
  if (fx.glow) fx.glow.radius *= k;
  return Object.entries(textEffectCss(fx)).filter(([, v]) => v).map(([key, v]) => `${key}:${v}`).join(';');
}

// Pictures of decorative text and of ink are made once for each content (and size step).
const PICTURES = new Map();
function pictureOf(kind, data, pxPerPt, draw) {
  const step = Math.min(6, Math.max(2, Math.ceil(pxPerPt * (globalThis.devicePixelRatio || 1))));
  const key = `${kind}|${step}|${JSON.stringify(data)}`;
  let png = PICTURES.get(key);
  if (png === undefined) {
    try { png = draw(step); } catch { png = ''; }
    if (PICTURES.size > 300) PICTURES.delete(PICTURES.keys().next().value);
    PICTURES.set(key, png);
  }
  return png;
}

/**
 * The address a web video plays at inside a page: { url, file } (file: the video itself, not a page with a
 * player), or null. Pages of the common kinds (…/watch?v=ID, short addresses, …/ID) lead to their player.
 */
export function embedUrl(address) {
  let u; try { u = new URL(String(address)); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  if (/\.(mp4|webm|ogv|m4v|mov)$/i.test(u.pathname)) return { url: u.href, file: true };
  const host = u.hostname.replace(/^(www|m)\./, '');
  const v = u.searchParams.get('v');
  if (u.pathname === '/watch' && v) return { url: `${u.protocol}//www.${host}/embed/${encodeURIComponent(v)}`, file: false };
  const short = /^(\w+)\.be$/.exec(host);
  if (short && u.pathname.length > 1) return { url: `https://www.${short[1]}be.com/embed/${u.pathname.split('/')[1]}`, file: false };
  const clip = /^\/(?:shorts|live)\/([\w-]+)/.exec(u.pathname);
  if (clip) return { url: `${u.protocol}//www.${host}/embed/${clip[1]}`, file: false };
  if (/^\/\d+$/.test(u.pathname) && !host.startsWith('player.')) return { url: `https://player.${host}/video${u.pathname}`, file: false };
  return { url: u.href, file: false };
}

/** One element as HTML, positioned on the slide (px = pt × scale). */
export const elementHtml = (el, scale, theme, opts = {}) => withMirror(drawn(el, scale, theme, opts), el, scale, SLIDE_CSS);
function drawn(el, scale, theme, opts) {
  const x = el.x * scale; const y = el.y * scale; const w = Math.max(1, el.w * scale); const h = Math.max(1, el.h * scale);
  const fx = boxEffects(el, scale, el.type === 'image');
  const transform = [fx.turn, el.rot ? `rotate(${el.rot}deg)` : '', el.flipH ? 'scaleX(-1)' : '', el.flipV ? 'scaleY(-1)' : ''].filter(Boolean).join(' ');
  const box = `left:${x}px;top:${y}px;width:${w}px;height:${h}px;${transform ? `transform:${transform};` : ''}`;
  const id = escapeHtml(el.id ?? '');
  if (el.invisible && !opts.showHidden) return '';
  const shadow = fx.box;
  const anim = opts.animIndex !== undefined ? ` data-anim="${opts.animIndex}"` : '';
  if (el.type === 'group' || el.type === 'diagram') return `<div class="sp-el sp-${el.type}" data-id="${id}"${el.type === 'diagram' ? anim : ''} style="${box}">${(el.children ?? []).map((c) => elementHtml({ ...c, x: c.x - el.x, y: c.y - el.y }, scale, theme, { play: opts.play, pres: opts.pres })).join('')}</div>`;
  if (el.type === 'object') {
    // A file on the slide: its picture, or a sheet with its name.
    const name = escapeHtml(el.file || el.name || '');
    const kind = escapeHtml((/\.([^.]{1,5})$/.exec(el.file ?? '')?.[1] ?? '').toUpperCase());
    const face = el.media?.poster ? `<img src="${escapeHtml(el.media.poster)}" alt="" draggable="false">` : `<svg class="sp-file" viewBox="0 0 24 24"><path d="M6 2h8l5 5v15H6z" fill="#fff" stroke="#6b7a90"/><path d="M14 2v5h5" fill="none" stroke="#6b7a90"/><text x="12.5" y="17" font-size="5" text-anchor="middle" fill="#2f5496" font-family="sans-serif">${kind}</text></svg><span class="sp-file-name" style="font-size:${Math.max(8, Math.min(12, el.h / 7)) * scale}px;color:${textColor(theme)}">${name}</span>`;
    return `<div class="sp-el sp-object" data-id="${id}"${anim} title="${name}" style="${box}${shadow}">${face}</div>`;
  }
  if (el.type === 'media') {
    const m = el.media ?? {};
    const video = m.kind !== 'audio';
    if (m.kind === 'online') {
      // A video from the web: its player in the show, elsewhere a frame with where it is from.
      const src = embedUrl(el.src);
      if (opts.play && src) return `<div class="sp-el sp-media online" data-id="${id}"${anim} style="${box}">${src.file ? `<video class="sp-clip" src="${escapeHtml(src.url)}" controls playsinline></video>` : `<iframe src="${escapeHtml(src.url)}" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin" loading="eager"></iframe>`}</div>`;
      let host = ''; try { host = new URL(el.src).hostname.replace(/^www\./, ''); } catch { /* none */ }
      return `<div class="sp-el sp-media video online" data-id="${id}"${anim} style="${box}" title="${escapeHtml(el.src ?? '')}">${m.poster ? `<img src="${escapeHtml(m.poster)}" alt="" draggable="false">` : ''}<svg class="sp-media-sign" viewBox="0 0 24 24"><rect x="1.5" y="5" width="21" height="14" rx="4" fill="#c4314b"/><path d="M10 9v6l5-3z" fill="#fff"/></svg><span class="sp-media-host" style="font-size:${Math.max(8, 12 * scale)}px">${escapeHtml(host)}</span></div>`;
    }
    // In the show the clip plays; elsewhere its poster (or a sign of what it is) stands in.
    if (opts.play) {
      const flags = `${m.autoplay ? ' data-autoplay="1"' : ''}${m.loop ? ' loop' : ''}${m.hide ? ' data-hide="1"' : ''}`;
      const bar = opts.mediaControls === false ? '' : 'controls';
      const inner = video
        ? `<video class="sp-clip" src="${escapeHtml(el.src ?? '')}" ${m.poster ? `poster="${escapeHtml(m.poster)}"` : ''} ${bar} playsinline preload="auto"${flags}></video>`
        : `<audio class="sp-clip" src="${escapeHtml(el.src ?? '')}" ${bar} preload="auto"${flags}></audio>`;
      return `<div class="sp-el sp-media" data-id="${id}"${anim} style="${box}">${inner}</div>`;
    }
    const face = m.poster ? `<img src="${escapeHtml(m.poster)}" alt="" draggable="false">` : '';
    const sign = `<svg class="sp-media-sign" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="rgba(0,0,0,.55)"/>${video ? '<path d="M10 8v8l6-4z" fill="#fff"/>' : '<path d="M7 10h3l4-3v10l-4-3H7z" fill="#fff"/>'}</svg>`;
    return `<div class="sp-el sp-media ${video ? 'video' : 'audio'} ${m.poster ? 'has-poster' : ''}" data-id="${id}"${anim} style="${box}">${face}${sign}</div>`;
  }
  if (el.type === 'math') {
    const m = el.math ?? {};
    return `<div class="sp-el sp-math" data-id="${id}"${anim} style="${box}font-size:${(m.size || 28) * scale}px;color:${css(m.color || textColor(theme))}">${m.mathml || escapeHtml(m.latex ?? '')}</div>`;
  }
  if (el.type === 'zoom') {
    // The slide it goes to, drawn small (not inside another zoom).
    const target = opts.pres?.slides?.find((s) => s.id === el.zoom);
    const inner = target && !opts.inZoom ? slideHtml(opts.pres, target, w, { inZoom: true, number: opts.pres.slides.indexOf(target) + 1 }) : '';
    const frame = el.line ? `outline:${Math.max(1, (el.line.width ?? 1) * scale)}px solid ${el.line.color ?? '#000'};` : '';
    return `<div class="sp-el sp-zoom" data-id="${id}"${anim} data-zoom="${escapeHtml(el.zoom ?? '')}" style="${box}${shadow}${frame}">${inner}</div>`;
  }
  if (el.type === 'image') {
    const c = el.crop ?? {};
    const cw = Math.max(0.01, 1 - (c.l ?? 0) - (c.r ?? 0)); const ch = Math.max(0.01, 1 - (c.t ?? 0) - (c.b ?? 0));
    const light = lightFilter(el);
    const look = `${light?.use ?? ''}${(el.opacity ?? 1) < 1 ? `opacity:${el.opacity};` : ''}`;
    const alt = escapeHtml(el.alt ?? '');
    const cropped = Math.abs(cw - 1) > 0.001 || Math.abs(ch - 1) > 0.001;
    let img = cropped
      ? `<img src="${escapeHtml(el.src ?? '')}" alt="${alt}" draggable="false" style="position:absolute;width:${w / cw}px;height:${h / ch}px;left:${-(c.l ?? 0) * (w / cw)}px;top:${-(c.t ?? 0) * (h / ch)}px;${look}">`
      : `<img src="${escapeHtml(el.src ?? '')}" alt="${alt}" draggable="false"${look ? ` style="${look}"` : ''}>`;
    const strokeW = el.line ? Math.max(0.5, (el.line.width ?? 1) * scale) : 0;
    const dash = DASHES[el.line?.dash] ? ` stroke-dasharray="${DASHES[el.line.dash].split(' ').map((n) => Number(n) * strokeW).join(' ')}"` : '';
    let line = '';
    if (el.shape && el.shape !== 'rect') {
      // Cut to a shape (an ellipse, a rounded rectangle).
      const sized = sizedShape(el);
      const d = sized?.path ?? shapePath(el.shape);
      const [vw, vh] = sized ? [Math.round(el.w * 4) / 4, Math.round(el.h * 4) / 4] : [100, 100];
      const cut = `cut${id.replace(/[^\w-]/g, '')}`;
      img = `<svg width="0" height="0" style="position:absolute"><clipPath id="${cut}" clipPathUnits="objectBoundingBox"><path transform="scale(${1 / vw} ${1 / vh})" d="${d}"/></clipPath></svg><div class="sp-cut" style="clip-path:url(#${cut})">${img}</div>`;
      if (el.line) line = `<svg class="sp-shape" viewBox="0 0 ${vw} ${vh}" preserveAspectRatio="none"><path d="${d}" fill="none" stroke="${el.line.color ?? '#000000'}" stroke-width="${strokeW}" vector-effect="non-scaling-stroke"${dash}/></svg>`;
    } else if (el.line) line = `<svg class="sp-shape" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="none" stroke="${el.line.color ?? '#000000'}" stroke-width="${strokeW}"${dash}/></svg>`;
    return `<div class="sp-el sp-image${cropped && !line ? ' cut' : ''}" data-id="${id}"${el.alt ? ` title="${alt}"` : ''}${anim} style="${box}${shadow}">${fx.def}${light?.def ?? ''}${cropped && !el.shape ? `<div class="sp-cut">${img}</div>` : img}${line}</div>`;
  }
  if (el.type === 'wordart') return `<div class="sp-el sp-art" data-id="${id}"${el.alt ? ` title="${escapeHtml(el.alt)}"` : ''}${anim} style="${box}${shadow}"><img src="${pictureOf('art', el.art, scale, (k) => wordArtPng(el.art, k).png)}" alt="${escapeHtml(el.alt || el.art?.text || '')}" draggable="false"></div>`;
  if (el.type === 'ink') {
    const b = el.ink?.box;
    const src = b?.length === 4 ? pictureOf('ink', el.ink, (el.w / Math.max(1, b[2] - b[0])) * scale, (k) => inkPng(el.ink.strokes ?? [], b, k)) : '';
    return `<div class="sp-el sp-ink" data-id="${id}"${el.alt ? ` title="${escapeHtml(el.alt)}"` : ''}${anim} style="${box}"><img src="${src}" alt="${escapeHtml(el.alt ?? '')}" draggable="false"></div>`;
  }
  if (el.type === 'table') return `<div class="sp-el sp-table" data-id="${id}"${anim} style="${box}">${tableHtml(el, scale, theme, opts)}</div>`;
  if (el.type === 'chart') {
    const chart = el.chart ?? {};
    return `<div class="sp-el sp-chart" data-id="${id}"${anim} style="${box}">${chartSvg({ ...rendered(chart, opts.part), colors: chartColors(chart, (i) => accent(theme, i)) }, w, h, { text: theme ? textColor(theme) : '#404040', fontSize: 11 * scale * 1.33 })}</div>`;
  }
  if (el.type === 'line') {
    const strokeW = Math.max(0.5, (el.line?.width ?? 1.5) * scale);
    const color = el.line?.color ?? theme?.colors?.accent1 ?? '#4472c4';
    const dash = DASHES[el.line?.dash] ? `stroke-dasharray="${DASHES[el.line.dash].split(' ').map((n) => Number(n) * strokeW).join(' ')}"` : '';
    const mid = `m${id.replace(/[^\w-]/g, '')}`;
    const head = el.arrow?.head && el.arrow.head !== 'none';
    const tail = el.arrow?.tail && el.arrow.tail !== 'none';
    const marker = (name, kind) => `<marker id="${name}" viewBox="0 0 10 10" refX="${kind === 'oval' ? 5 : 8}" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">${kind === 'oval' ? '<circle cx="5" cy="5" r="4"' : kind === 'diamond' ? '<path d="M0 5L5 0L10 5L5 10Z"' : kind === 'arrow' ? '<path d="M0 0L10 5L0 10" fill="none" stroke-width="1.6"' : '<path d="M0 0L10 5L0 10Z"'} fill="${kind === 'arrow' ? 'none' : color}" stroke="${color}"/></marker>`;
    return `<div class="sp-el sp-line" data-id="${id}"${anim} style="${box}${shadow}"><svg width="100%" height="100%" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" overflow="visible"><path class="sp-grab" d="${connectorPath(el, el.w * scale, el.h * scale)}"/><defs>${head ? marker(`${mid}h`, el.arrow.head) : ''}${tail ? marker(`${mid}t`, el.arrow.tail) : ''}</defs><path d="${connectorPath(el, el.w * scale, el.h * scale)}" fill="none" stroke-linejoin="round" stroke="${color}" stroke-width="${strokeW}" ${dash} ${head ? `marker-end="url(#${mid}h)"` : ''} ${tail ? `marker-start="url(#${mid}t)"` : ''}/></svg></div>`;
  }
  // Shapes and text boxes: an outline (SVG, preset geometry) under the text. A flipped shape does not mirror its
  // text: a horizontal flip leaves it readable, a vertical one turns it upside down (as presentation files do).
  const fill = el.fill;
  const line = el.line;
  const hasOutline = (fill && fill.type !== 'none') || line;
  const sized = el.type === 'shape' || el.type === 'text' ? sizedShape(el) : null;
  const gid = `g${id.replace(/[^\w-]/g, '')}`;
  let svg = '';
  if (hasOutline) {
    const strokeW = line ? Math.max(0.5, (line.width ?? 1) * scale) : 0;
    const dash = line && DASHES[line.dash] ? `stroke-dasharray="${DASHES[line.dash].split(' ').map((n) => Number(n) * strokeW).join(' ')}"` : '';
    const fillValue = fill?.type === 'image' || fill?.type === 'pattern' ? `url(#${gid}p)` : fill?.type === 'gradient' ? `url(#${gid})` : fillCss(fill);
    const stroke = line ? alphaColor(line.color ?? '#000', line.alpha ?? 1) : 'none';
    const common = `stroke-width="${strokeW}" vector-effect="non-scaling-stroke" ${dash} stroke-linejoin="round"`;
    const view = el.custom ? `0 0 ${el.custom.w || 100} ${el.custom.h || 100}` : sized ? `0 0 ${Math.round(el.w * 4) / 4} ${Math.round(el.h * 4) / 4}` : '0 0 100 100';
    const [, , vw, vh] = view.split(' ').map(Number);
    const imageFill = svgFillDef(fill, `${gid}p`, vw, vh, el.w, el.h);
    const parts = el.custom ? [{ d: el.custom.path, fill: 'norm', stroke: true }] : sized ? (sized.paths?.length ? sized.paths : [{ d: sized.fill ?? sized.path, fill: 'norm', stroke: true }]) : shapeParts(el.shape ?? 'rect');
    const outline = el.custom ? '' : sized ? (sized.paths?.length > 1 ? sized.path : '') : SHAPES.get(el.shape ?? 'rect')?.paths?.length > 1 ? SHAPES.get(el.shape).path : '';
    const body = parts.map((part) => {
      const paint = part.fill === 'none' ? 'none' : (fill?.type === 'solid' && part.fill !== 'norm' ? alphaColor(shade(fill.color, part.fill), fill.alpha ?? 1) : fillValue);
      return `<path d="${part.d}" fill="${paint}" ${fill?.type === 'image' && (el.effects?.fillAlpha ?? 1) < 1 ? `fill-opacity="${el.effects.fillAlpha}"` : ''} stroke="${part.stroke === false || outline ? 'none' : stroke}" ${common}/>`;
    }).join('') + (outline && line ? `<path d="${outline}" fill="none" stroke="${stroke}" ${common}/>` : '');
    svg = `<svg class="sp-shape" width="100%" height="100%" viewBox="${view}" preserveAspectRatio="none" overflow="visible"${fx.surface ? ` style="filter:${fx.surface}"` : ''}>${gradientDef(fill, gid)}${imageFill}${body}</svg>`;
  }
  const tb = el.text;
  const ins = tb?.insets ?? [7.2, 3.6, 7.2, 3.6];
  const valign = tb?.vAlign ?? (el.type === 'shape' ? 'middle' : 'top');
  // The text goes in the preset's text rectangle (a chevron's middle, a can's body), inside the insets.
  const tr = sized?.textRect;
  const area = tr && (tr[0] > 0.5 || tr[1] > 0.5 || tr[2] < el.w - 0.5 || tr[3] < el.h - 0.5) ? `inset:auto;left:${tr[0] * scale}px;top:${tr[1] * scale}px;width:${Math.max(1, tr[2] * scale)}px;height:${Math.max(1, tr[3] * scale)}px;` : '';
  const textBox = tb || opts.editable ? `<div class="sp-text${tb?.wrap === false ? ' sp-nowrap' : ''}" data-valign="${valign}" style="${area}padding:${ins[1] * scale}px ${ins[2] * scale}px ${ins[3] * scale}px ${ins[0] * scale}px;justify-content:${valign === 'middle' ? 'center' : valign === 'bottom' ? 'flex-end' : 'flex-start'};${tb?.wrap === false ? 'white-space:pre;' : ''}${tb?.vertical ? `writing-mode:vertical-rl;${{ 90: 'text-orientation:sideways;', 270: 'text-orientation:sideways;', stacked: 'text-orientation:upright;' }[tb.turn] ?? ''}` : ''}${textTurn(el, tb)}font-family:${fontStack(theme, el.placeholder === 'title' ? 'major' : 'minor')};color:${textColor(theme)}"><div class="sp-text-inner"${tb?.columns > 1 ? ` style="column-count:${tb.columns};column-gap:${(tb.columnGap || 14) * scale}px"` : ''} ${tb?.autofit === 'shrink' && !(tb.fontScale < 1) ? 'data-shrink="1"' : ''}>${textHtml(tb, scale * (tb?.fontScale ?? 1), theme, { placeholder: opts.placeholders ? opts.prompt?.(el) || placeholderText(el, opts.lang) : '', edit: opts.editable })}</div></div>` : '';
  return `<div class="sp-el sp-${el.type === 'text' ? 'textbox' : 'shapebox'} ${el.placeholder ? `sp-ph sp-ph-${escapeHtml(el.placeholder)}` : ''}${el.master ? ' sp-master' : ''}" data-id="${id}"${el.alt ? ` title="${escapeHtml(el.alt)}"` : ''}${anim} style="${box}${shadow}">${fx.surface ? fx.def : ''}${svg}${textBox}</div>`;
}

/** A mirrored shape's text stays readable; text turned 270° is the 90° one, upside down. */
function textTurn(el, tb) {
  const parts = [Boolean(el.flipH) !== Boolean(el.flipV) ? 'scaleX(-1)' : '', tb?.vertical && String(tb.turn) === '270' ? 'rotate(180deg)' : ''].filter(Boolean);
  return parts.length ? `transform:${parts.join(' ')};` : '';
}

/** How many stages a chart comes in when it builds by `how` ("series", "category", "seriesPoint", "categoryPoint"). */
export function chartStages(chart, how) {
  const s = chart?.series?.length ?? 0; const n = Math.max(chart?.categories?.length ?? 0, ...(chart?.series ?? []).map((x) => x.values?.length ?? 0), 0);
  if (/^(pie|doughnut)/.test(chart?.kind ?? '')) return how === 'series' ? 1 : n;
  return { series: s, category: n, seriesPoint: s * n, categoryPoint: s * n }[how] ?? 1;
}
function fontStack(theme, which) {
  const f = theme?.fonts ?? {};
  const ea = which === 'major' ? f.major : f.minor;
  const latin = which === 'major' ? f.majorLatin : f.minorLatin;
  return [latin, ea, 'Malgun Gothic', 'Segoe UI', 'sans-serif'].filter(Boolean).map((n) => (n === 'sans-serif' ? n : fontName(n))).join(', ');
}

/** Text without a colour of its own: tx1 (dk1, or lt1 in a dark theme). */
const textColor = (theme) => (theme?.dark ? theme?.colors?.lt1 ?? '#ffffff' : theme?.colors?.dk1 ?? '#000000');

const accent = (theme, i) => theme?.colors?.[`accent${(i % 6) + 1}`] ?? ['#4472c4', '#ed7d31', '#a5a5a5', '#ffc000', '#5b9bd5', '#70ad47'][i % 6];

export function placeholderText(el, lang = 'ko') {
  const ko = lang === 'ko';
  return {
    title: ko ? '제목을 입력하려면 클릭하십시오' : 'Click to add title',
    subtitle: ko ? '부제목을 입력하려면 클릭하십시오' : 'Click to add subtitle',
    body: ko ? '텍스트를 입력하려면 클릭하십시오' : 'Click to add text',
  }[el.placeholder] ?? '';
}

/** A colour mixed with white: `k` of the colour (a theme tint). */
function tint(hex, k) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? '');
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `#${[(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.round(c * k + 255 * (1 - k)).toString(16).padStart(2, '0')).join('')}`;
}

/** A table drawn with its style: "medium2-accentN" (accent header, cells tinted 20 % / bands 40 %, white lines; accent0 = dk1),
 *  "light1-accentN" (no fill, accent lines, bands tinted 20 %) or "none". The cells are light in every theme: text in dk1, header text in lt1. */
function tableHtml(el, scale, theme, opts = {}) {
  const t = el.table ?? { rows: [] };
  const widths = t.colWidths ?? [];
  const heights = t.rowHeights ?? [];
  const colors = theme?.colors ?? {};
  const [, kind = 'medium2', n = '1'] = /^(medium2|light1|none)(?:-accent(\d))?/.exec(t.style ?? '') ?? [];
  const accent = n === '0' ? colors.dk1 ?? '#000000' : colors[`accent${n}`] ?? colors.accent1 ?? '#4472c4';
  const plain = kind === 'none';
  const light = kind === 'light1';
  const ink = colors.dk1 ?? '#000000';
  const paper = colors.lt1 ?? '#ffffff';
  const rule = (w) => `${Math.max(0.5, w * scale)}px solid`;
  const rows = (t.rows ?? []).map((row, ri) => `<tr style="height:${(heights[ri] ?? 0) * scale}px">${row.map((cell, ci) => {
    if (cell.hMerge || cell.vMerge) return '';
    const first = !plain && t.firstRow !== false && ri === 0;
    const last = !plain && t.lastRow && ri === t.rows.length - 1;
    const edgeCol = !plain && ((t.firstCol && ci === 0) || (t.lastCol && ci === row.length - 1));
    const strong = first || last || edgeCol;
    const bodyRow = ri - (t.firstRow !== false ? 1 : 0);
    const banded = !plain && ((t.bandRows !== false && !first && bodyRow % 2 === 0) || (t.bandCols && ci % 2 === 0));
    let bg = 'transparent';
    let color = ink;
    let lines = '';
    if (light) {
      if (banded && !first && !last) bg = tint(accent, 0.2);
      if (first) lines = `border-bottom:${rule(1)} ${accent};`;
      if (ri === 0) lines += `border-top:${rule(1)} ${accent};`;
      if (ri === t.rows.length - 1) lines += `border-bottom:${rule(1)} ${accent};`;
    } else if (!plain) {
      bg = first || last || (edgeCol && !banded) ? accent : banded ? tint(accent, 0.4) : tint(accent, 0.2);
      if (first || last || (edgeCol && !banded)) color = paper;
      lines = `border:${rule(1)} ${paper};${first ? `border-bottom:${rule(3)} ${paper};` : ''}${last ? `border-top:${rule(3)} ${paper};` : ''}`;
    }
    if (cell.fill) bg = fillCssBackground(cell.fill, scale);
    const b = cell.borders ?? {};
    const across = diagonalCss(b, scale);
    if (across) bg = `${across}, ${bg}`;
    const side = (l) => (l ? l.width === 0 ? 'none' : `${Math.max(0.5, (l.width ?? 1) * scale)}px ${{ dash: 'dashed', longDash: 'dashed', dashDot: 'dashed', dot: 'dotted' }[l.dash] ?? 'solid'} ${alphaColor(l.color ?? '#000', l.alpha ?? 1)}` : '');
    const ins = cell.text?.insets ?? [7.2, 3.6, 7.2, 3.6];
    const va = cell.text?.vAlign ?? 'middle';
    const borders = ['l', 't', 'r', 'b'].map((k, i) => (b[k] ? `border-${['left', 'top', 'right', 'bottom'][i]}:${side(b[k])};` : '')).join('');
    return `<td data-r="${ri}" data-c="${ci}" ${cell.gridSpan > 1 ? `colspan="${cell.gridSpan}"` : ''} ${cell.rowSpan > 1 ? `rowspan="${cell.rowSpan}"` : ''} style="background:${escapeHtml(bg)};color:${color};${lines}${borders}${strong ? 'font-weight:700;' : ''}vertical-align:${va};padding:${ins[1] * scale}px ${ins[2] * scale}px ${ins[3] * scale}px ${ins[0] * scale}px">${textHtml(cell.text ?? { paragraphs: [] }, scale, theme, { edit: opts.editable })}</td>`;
  }).join('')}</tr>`).join('');
  // The column widths in a colgroup: a first row with merged cells cannot give them.
  const cols = widths.length ? `<colgroup>${widths.map((w) => `<col style="width:${w * scale}px">`).join('')}</colgroup>` : '';
  return `<table class="sp-tbl">${cols}<tbody>${rows}</tbody></table>`;
}

/** The whole slide as HTML of the given width in px. opts: editable, placeholders, lang (the editor), play (the
 *  show: clips play), number (the slide's number for its fields), comments (markers, the editor), master (the
 *  master view: this is the master's drawing). */
export function slideHtml(pres, slide, widthPx, opts = {}) {
  const scale = widthPx / pres.width;
  const under = behind(pres, slide);
  const theme = opts.theme ?? under.theme;
  let animIndex = 0;
  const own = { ...opts, pres };
  const els = (slide.elements ?? []).map((el) => {
    const html = elementHtml(el, scale, theme, { ...own, animIndex: el.anim?.length ? animIndex : undefined });
    if (el.anim?.length) animIndex += 1;
    return html;
  }).join('');
  // The master's drawing, behind the slide's own (unless the slide hides it).
  const layer = opts.under ?? under.elements;
  const master = layer.length
    ? `<div class="sp-master-layer">${layer.map((el) => elementHtml(el, scale, theme, { pres, inZoom: opts.inZoom })).join('')}</div>` : '';
  const notes = opts.comments ? (slide.comments ?? []).map((c, i) => `<div class="sp-comment${c.resolved ? ' resolved' : ''}" data-comment="${i}" style="left:${(c.x ?? 0) * scale}px;top:${(c.y ?? 0) * scale}px" title="${escapeHtml(`${c.author ?? ''}: ${c.text ?? ''}`)}">${i + 1}</div>`).join('') : '';
  let html = `<div class="sp-slide" style="width:${widthPx}px;height:${(pres.height * scale)}px;background:${escapeHtml(backgroundCss(opts.background ?? under.background, theme, scale))};font-family:${fontStack(theme, 'minor')}">${master}${els}${notes}</div>`;
  if (opts.number) html = html.replace(/<span class="sp-field" data-field="slidenum">#<\/span>/g, `<span class="sp-field" data-field="slidenum">${opts.number}</span>`);
  return html;
}

/** Text of a slide (titles in lists, search). */
export function slideTitle(slide) {
  const title = (slide.elements ?? []).find((el) => el.placeholder === 'title') ?? (slide.elements ?? []).find((el) => el.text);
  return title ? plainText(title.text) : '';
}

export function plainText(body) {
  return (body?.paragraphs ?? []).map((p) => (p.runs ?? []).map((r) => r.text ?? '').join('')).join('\n').trim();
}

/** Shrinks text that overflows (autofit "shrink") and sets the tabs — after the slide is in the page. */
export function fitText(root) {
  layoutTabs(root);
  for (const inner of root.querySelectorAll('.sp-text-inner[data-shrink]')) {
    const box = inner.parentElement;
    inner.style.fontSize = '';
    inner.style.zoom = '';
    let k = 1;
    while (inner.scrollHeight > box.clientHeight + 1 && k > 0.4) { k -= 0.05; inner.style.zoom = String(k); }
  }
}

/** The CSS every drawn slide needs (the editor, the thumbnails, the show and the printed pages). */
export const SLIDE_CSS = `
.sp-slide { position: relative; overflow: hidden; box-sizing: border-box; color: #000; line-height: 1.2; text-align: left; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.sp-slide * { box-sizing: border-box; }
.sp-el { position: absolute; transform-origin: 50% 50%; }
.sp-shape { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
.sp-text { position: absolute; inset: 0; display: flex; flex-direction: column; overflow: visible; word-break: keep-all; overflow-wrap: break-word; }
.sp-text-inner { outline: none; min-height: 1em; white-space: pre-wrap; }
.sp-nowrap .sp-text-inner { white-space: pre; }
.sp-para { position: relative; min-height: 1em; }
.sp-para[data-bullet]::before { content: attr(data-bullet); position: absolute; left: var(--bullet-indent, 0); color: var(--bullet-color, inherit); font-family: var(--bullet-font, inherit); font-size: var(--bullet-size, 1em); text-indent: 0; }
.sp-para[data-pic]::before { content: ''; width: calc(0.85em * 1); height: 1em; top: 0.12em; background: var(--bullet-img) center / contain no-repeat; }
.sp-tab { display: inline-block; white-space: pre; overflow: hidden; vertical-align: baseline; height: 1em; }
.sp-object { display: flex; flex-direction: column; align-items: center; justify-content: center; overflow: hidden; }
.sp-object img { display: block; width: 100%; height: 100%; object-fit: contain; }
.sp-file { flex: 1; min-height: 0; max-width: 100%; }
.sp-file-name { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sp-placeholder { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; color: #8c8c8c; pointer-events: none; font-size: 0.9em; text-align: center; padding: 4px; }
.sp-placeholder[data-sign]::before { content: attr(data-sign) '\\00a0\\00a0'; }
.sp-text-inner:has(> .sp-placeholder) > .sp-para::before { content: none; }
.sp-text[data-valign="top"] .sp-placeholder { align-items: flex-start; justify-content: flex-start; }
.sp-cut { position: absolute; inset: 0; overflow: hidden; }
.sp-art img, .sp-ink img { display: block; width: 100%; height: 100%; object-fit: fill; user-select: none; -webkit-user-drag: none; }
.sp-grab { fill: none; stroke: transparent; stroke-width: 10px; pointer-events: stroke; }
.sp-image img { display: block; width: 100%; height: 100%; object-fit: fill; user-select: none; -webkit-user-drag: none; }
.sp-line svg, .sp-chart svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
.sp-tbl { width: 100%; height: 100%; border-collapse: collapse; table-layout: fixed; }
.sp-tbl td { vertical-align: middle; overflow: hidden; }
.sp-link { color: inherit; text-decoration: underline; }
.sp-field { font: inherit; }
.sp-master-layer { position: absolute; inset: 0; pointer-events: none; }
.sp-media { overflow: hidden; background: #1b1b1b; border-radius: 2px; }
.sp-media.audio:not(.has-poster) { background: transparent; }
.sp-media img, .sp-media video { display: block; width: 100%; height: 100%; object-fit: contain; }
.sp-media audio { position: absolute; left: 0; right: 0; bottom: 0; width: 100%; }
.sp-media iframe { display: block; width: 100%; height: 100%; border: 0; }
.sp-media-host { position: absolute; left: 0; right: 0; bottom: 4%; text-align: center; color: #fff; text-shadow: 0 1px 2px #000; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sp-media-sign { position: absolute; left: 50%; top: 50%; width: min(48px, 60%); height: min(48px, 60%); transform: translate(-50%, -50%); pointer-events: none; }
.sp-math { display: flex; align-items: center; justify-content: center; white-space: nowrap; }
.sp-math math { font-size: 1em; }
.sp-zoom { overflow: hidden; cursor: pointer; }
.sp-zoom > .sp-slide { pointer-events: none; }
.sp-comment.resolved { opacity: .45; }
.sp-comment { position: absolute; z-index: 5; min-width: 18px; height: 18px; padding: 0 4px; border-radius: 9px 9px 9px 2px; background: #f2c744; color: #3a2c00; font: 600 11px/18px sans-serif; text-align: center; box-shadow: 0 1px 3px rgba(0,0,0,.35); cursor: pointer; }
`;
