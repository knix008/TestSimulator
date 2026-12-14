// Package textmore — Paste Options and Paste Special.
// After a paste a floating Paste Options button (also: press Ctrl) offers, for objects: Use
// Destination Theme, Keep Source Formatting, Picture, Keep Text Only, Embed; for slides: Use
// Destination Theme, Keep Source Formatting, Picture; for text pasted while typing: Use Destination
// Theme, Keep Source Formatting, Keep Text Only. Edit › Paste Special (Ctrl+Alt+V) pastes the
// clipboard as app objects, HTML, unformatted text, a PNG or an SVG picture. Ctrl+Shift+V while
// typing pastes plain text.
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { escapeHtml, deepClone, boundsOf } from '../core/util.js';
import { resolveColor, resolveFont, makeElement, textBody, paragraph, cloneElement, cloneSlide, walkElements, plainText } from '../core/model.js';
import { icon } from '../editor/uiIcons.js';
import { openDialog, toast } from '../editor/dialogs.js';
import { h } from '../editor/controls.js';
import * as ops from '../editor/ops.js';
import { canvas } from '../editor/canvas.js';
import { readClipboard } from '../suite/suite.js';

let last = null;     // { kind, option, clip, anchor() }
let btn = null;

// ───────────── formatting helpers ─────────────

/** Theme references → the source theme's own colours and fonts (Keep Source Formatting). */
export function resolveThemeRefs(obj, theme) {
  const walk = (o) => {
    if (!o || typeof o !== 'object') return;
    for (const [k, v] of Object.entries(o)) {
      if (typeof v === 'string' && v.startsWith('theme:')) {
        if (v === 'theme:heading' || v === 'theme:body') o[k] = resolveFont(v, theme) || v;
        else o[k] = resolveColor(v, theme);
      } else if (v && typeof v === 'object') walk(v);
    }
  };
  walk(obj);
  return obj;
}
const textOfEls = (els) => { const out = []; walkElements(els, (e) => { if (e.text) out.push(plainText(e.text)); if (e.type === 'table') for (const r of e.rows) out.push(r.cells.map((c) => plainText(c.text)).join('\t')); }); return out.filter((x) => x.trim()).join('\n'); };

/** HTML (from another program or the web) → paragraphs. keepSource: colours, fonts and sizes too. */
export function htmlToParagraphs(html, keepSource = false) {
  const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
  const paras = [];
  let cur = null;
  const BLOCK = /^(P|DIV|H[1-6]|LI|TR|BLOCKQUOTE|PRE|SECTION|ARTICLE|HEADER|FOOTER|UL|OL|TABLE|TBODY)$/;
  const start = (pp = {}) => { cur = { align: 'left', level: 0, bullet: null, lineHeight: 1.15, spaceBefore: 0, spaceAfter: 0, ...pp, runs: [] }; paras.push(cur); };
  const visit = (n, props, lv) => {
    if (n.nodeType === 3) {
      const txt = n.nodeValue.replace(/\s+/g, ' ');
      if (!txt.trim() && !cur?.runs.length) return;
      if (!cur) start();
      cur.runs.push({ text: txt, ...props });
      return;
    }
    if (n.nodeType !== 1) return;
    const tag = n.tagName;
    if (tag === 'STYLE' || tag === 'SCRIPT' || tag === 'HEAD' || tag === 'META' || tag === 'TITLE') return;
    if (tag === 'BR') { if (!cur) start(); cur.runs.push({ text: '\n', ...props }); return; }
    const p = { ...props };
    if (tag === 'B' || tag === 'STRONG' || /^H[1-6]$/.test(tag)) p.b = true;
    if (tag === 'I' || tag === 'EM') p.i = true;
    if (tag === 'U' || tag === 'INS') p.u = true;
    if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL') p.s = true;
    if (tag === 'SUP') p.baseline = 'super';
    if (tag === 'SUB') p.baseline = 'sub';
    if (tag === 'A' && n.getAttribute('href')) p.link = n.getAttribute('href');
    const st = n.style;
    if (st) {
      if (st.fontWeight && (st.fontWeight === 'bold' || Number(st.fontWeight) >= 600)) p.b = true;
      if (st.fontStyle === 'italic') p.i = true;
      if (/underline/.test(st.textDecoration || st.textDecorationLine || '')) p.u = true;
      if (/line-through/.test(st.textDecoration || st.textDecorationLine || '')) p.s = true;
      if (keepSource) {
        const c = cssHex(st.color);
        if (c) p.color = c;
        if (st.fontFamily) p.font = st.fontFamily.split(',')[0].replace(/["']/g, '').trim();
        const fs = /([\d.]+)(px|pt)/.exec(st.fontSize || '');
        if (fs) p.size = Math.round((fs[2] === 'px' ? Number(fs[1]) * 0.75 : Number(fs[1])) * 2) / 2;
        const bg = cssHex(st.backgroundColor);
        if (bg) p.highlight = bg;
      }
    }
    if (keepSource && tag === 'FONT') { if (n.getAttribute('color')) p.color = n.getAttribute('color'); if (n.getAttribute('face')) p.font = n.getAttribute('face'); }
    if (BLOCK.test(tag) && tag !== 'UL' && tag !== 'OL' && tag !== 'TABLE' && tag !== 'TBODY') {
      const pp = {};
      if (tag === 'LI') { const ol = n.parentElement?.tagName === 'OL'; pp.bullet = ol ? { type: 'num', style: '1.', start: 1 } : { type: 'char', char: '•' }; pp.level = Math.max(0, lv - 1); }
      const al = st?.textAlign;
      if (al && /left|center|right|justify/.test(al)) pp.align = al;
      start(pp);
      for (const c of n.childNodes) visit(c, p, lv);
      cur = null;
      return;
    }
    const nlv = tag === 'UL' || tag === 'OL' ? lv + 1 : lv;
    for (const c of n.childNodes) visit(c, p, nlv);
  };
  for (const c of doc.body.childNodes) visit(c, {}, 0);
  for (const p of paras) {
    // trim the paragraph's edges, merge neighbours with the same properties
    if (p.runs.length) { p.runs[0].text = p.runs[0].text.replace(/^\s+/, ''); p.runs.at(-1).text = p.runs.at(-1).text.replace(/\s+$/, ''); }
    const m = [];
    for (const r of p.runs) { const l = m.at(-1); if (l && JSON.stringify({ ...l, text: 0 }) === JSON.stringify({ ...r, text: 0 })) l.text += r.text; else if (r.text) m.push({ ...r }); }
    p.runs = m.length ? m : [{ text: '' }];
  }
  const out = paras.filter((p, i) => p.runs.some((r) => r.text.trim()) || (i > 0 && i < paras.length - 1));
  return out.length ? out : [paragraph('')];
}
function cssHex(c) {
  const m = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+))?/.exec(c || '');
  if (m) { if (m[4] !== undefined && Number(m[4]) === 0) return null; return `#${[m[1], m[2], m[3]].map((v) => Number(v).toString(16).padStart(2, '0')).join('')}`; }
  return /^#[0-9a-f]{3,8}$/i.test(c || '') ? c : null;
}
const plainParas = (text) => String(text).replace(/\r/g, '').split('\n').map((l) => paragraph(l));

// ───────────── pictures of objects / slides ─────────────

async function elementsCanvasDoc(els) {
  const b = boundsOf(els);
  const shifted = els.map((e) => { const c = deepClone(e); walkElements([c], (x) => { x.x -= b.x; x.y -= b.y; }); return c; });
  const d = { ...store.doc, size: { w: Math.max(1, Math.round(b.w)), h: Math.max(1, Math.round(b.h)) }, background: null };
  const slide = { id: 'tm-paste', elements: shifted, background: { type: 'none' }, hideMaster: true, notes: '', animations: [], comments: [] };
  return { b, d, slide };
}
const getMedia = (id) => store.media.get(id) || ops.getClip()?.media?.[id] || null;
export async function picturePng(els, scale = 2) {
  const { slideToPng } = await import('../io/rasterize.js');
  const { b, d, slide } = await elementsCanvasDoc(els);
  const bytes = await slideToPng(slide, d, getMedia, Math.round(d.size.w * scale), 'image/png');
  return { bytes, b };
}
export async function pictureSvg(els) {
  const { renderSlide } = await import('../render/render.js');
  const { RASTER_CSS } = await import('../io/rasterize.js');
  const { bytesToBase64 } = await import('../core/util.js');
  const { b, d, slide } = await elementsCanvasDoc(els);
  const el = renderSlide(slide, d, { mode: 'print', mediaUrl: (id) => { const m = getMedia(id); return m && m.mime?.startsWith('image/') ? `data:${m.mime};base64,${bytesToBase64(m.data)}` : ''; } });
  el.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
  const html = new XMLSerializer().serializeToString(el);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${d.size.w}" height="${d.size.h}" viewBox="0 0 ${d.size.w} ${d.size.h}"><foreignObject x="0" y="0" width="${d.size.w}" height="${d.size.h}"><div xmlns="http://www.w3.org/1999/xhtml"><style>${RASTER_CSS}</style>${html}</div></foreignObject></svg>`;
  return { bytes: new TextEncoder().encode(svg), b };
}
function insertPicture(bytes, mime, b, name) {
  const id = store.addMedia(bytes, mime, name);
  const el = makeElement('image', { x: b.x, y: b.y, w: b.w, h: b.h, media: id, name, natW: b.w, natH: b.h });
  store.change(t('cmd.paste'), () => store.slide.elements.push(el));
  store.select([el.id]);
  return el;
}
function insertTextBox(paras, b) {
  const d = store.doc;
  const w = b?.w || d.size.w * 0.6;
  const el = makeElement('text', { x: b?.x ?? (d.size.w - w) / 2, y: b?.y ?? d.size.h * 0.3, w, h: Math.max(60, b?.h || 60), text: textBody(paras, { autofit: 'resize' }) });
  store.change(t('cmd.paste'), () => store.slide.elements.push(el));
  store.select([el.id]);
  return el;
}

// ───────────── paste with options ─────────────

function clipSnapshot() { const c = ops.getClip(); return c ? deepClone({ ...c, media: undefined }) : null; }

/** Edit › Paste (Ctrl+V): the normal paste, then the Paste Options button. */
export async function pasteAndOffer() {
  const clip = clipSnapshot();
  const ok = await ops.paste();
  if (!ok) return false;
  if (clip?.kind === 'elements') offer({ kind: 'elements', option: 'dest', clip, ids: [...store.selection] });
  else if (clip?.kind === 'slides') offer({ kind: 'slides', option: 'dest', clip, slideId: store.slideId });
  else offer({ kind: 'plain', option: 'dest', clip: null, ids: [...store.selection] });
  return true;
}

/** Paste (Ctrl+V, the menu, the tool bar): the newer of the app's own copy and the system clipboard —
 *  text, formatted text, pictures or files copied in another program after the app's last copy paste as
 *  those (user report 2026-12-05). `sys`: the paste event's data ({ files, html, text }); read here when absent. */
export async function smartPaste(sys = null) {
  if (!store.doc) return false;
  sys ||= await readSystemClipboard();
  if (ops.hasClip() && ops.clipIsCurrent(sys)) return pasteAndOffer();
  return pasteSystem(sys);
}
async function pasteSystem(sys) {
  const files = [...(sys.files || [])];
  if (!files.length && sys.png) files.push(new File([sys.png], 'pasted.png', { type: 'image/png' }));
  if (files.length) {
    const F = await import('../io/files.js');
    await F.handleDrop(files.map((f) => (f.name ? f : new File([f], 'pasted.png', { type: f.type }))), null);   // every picture format, files as objects
    return true;
  }
  const text = String(sys.text || '').replace(/\r\n/g, '\n');
  let paras = sys.html ? textVariant('dest', { html: sys.html, text }) : null;
  if (!paras?.some((p) => p.runs.some((r) => r.text.trim()))) paras = null;
  if (paras) insertTextBox(paras, null);
  else if (text.trim()) ops.insertText(text);
  else return false;
  offer({ kind: 'plain', option: 'dest', clip: null, ids: [...store.selection] });
  return true;
}

const OPTIONS = {
  elements: [['dest', 'pasteDest', 'po.dest'], ['source', 'pasteSource', 'po.source'], ['picture', 'pastePicture', 'po.picture'], ['text', 'pasteText', 'po.text'], ['embed', 'pasteEmbed', 'po.embed']],
  slides: [['dest', 'pasteDest', 'po.dest'], ['source', 'pasteSource', 'po.source'], ['picture', 'pastePicture', 'po.picture']],
  plain: [['dest', 'pasteDest', 'po.dest'], ['text', 'pasteText', 'po.text']],
  text: [['dest', 'pasteDest', 'po.dest'], ['source', 'pasteSource', 'po.source'], ['text', 'pasteText', 'po.text']],
};
export function pasteOptionsMenu() {
  if (!last) return [];
  return OPTIONS[last.kind].map(([id, ic, label]) => ({ label: t(label), icon: icon(ic), checked: last.option === id, action: () => applyOption(id) }));
}

function anchorRect() {
  if (!last) return null;
  if (last.kind === 'text' && canvas.editing) return canvas.editing.node.getBoundingClientRect();
  if (last.kind === 'slides') return document.querySelector(`#slides-list .thumb-row[data-id="${CSS.escape(store.slideId)}"]`)?.getBoundingClientRect() || null;
  const nodes = store.selection.map((id) => document.querySelector(`#slide-host .el[data-id="${CSS.escape(id)}"], .canvas-slide .el[data-id="${CSS.escape(id)}"], .el[data-id="${CSS.escape(id)}"]`)).filter(Boolean);
  if (!nodes.length) return null;
  const rs = nodes.map((n) => n.getBoundingClientRect());
  return { right: Math.max(...rs.map((r) => r.right)), bottom: Math.max(...rs.map((r) => r.bottom)), left: Math.min(...rs.map((r) => r.left)), top: Math.min(...rs.map((r) => r.top)) };
}
function offer(state) {
  last = state;
  // the slide list / canvas re-render just after the paste: try again until the anchor is drawn
  let tries = 0;
  const place = () => { if (last !== state) return; if (!placeButton() && ++tries < 8) setTimeout(place, 120); };
  requestAnimationFrame(place);
}
export function hidePasteOptions() { btn?.remove(); btn = null; last = null; }
function placeButton() {
  const r = anchorRect();
  if (!r) { btn?.remove(); btn = null; return false; }
  if (!btn) {
    btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'tm-paste-options';
    btn.className = 'tm-paste-btn';
    btn.title = t('po.button');
    btn.innerHTML = `${icon('pasteOptions')}<span class="tm-paste-caret">▾</span>`;
    // the menu opens on mousedown; the click after the release must not reach the document (it closes menus)
    btn.addEventListener('mousedown', (e) => { e.preventDefault(); if (e.button !== 0) return; btn.addEventListener('click', (ev) => ev.stopPropagation(), { once: true }); openPasteMenu(); });
    document.body.appendChild(btn);
  }
  const x = Math.min(window.innerWidth - 44, r.right + 4), y = Math.min(window.innerHeight - 30, r.bottom + 4);
  btn.style.left = `${Math.round(x)}px`; btn.style.top = `${Math.round(y)}px`;
  return true;
}
export function openPasteMenu() {
  if (!last || !btn) return false;
  const b = btn.getBoundingClientRect();
  window.ContextMenu?.show(b.left, b.bottom + 2, pasteOptionsMenu());
  return true;
}
export const hasPasteOptions = () => !!(last && btn);

async function applyOption(id) {
  const st = last;
  if (!st || st.option === id) return;
  if (st.kind === 'text') { textOption(id); return; }
  store.undo();   // the previous variant goes
  const clip = st.clip;
  const pos = (els) => els.map((e) => { const c = cloneElement(e); c.x += 20; c.y += 20; delete c.placeholder; return c; });
  if (st.kind === 'elements') {
    const els = pos(clip.els);
    const b = boundsOf(els);
    if (id === 'dest') { const c = els; store.change(t('cmd.paste'), () => store.slide.elements.push(...c)); store.select(c.map((x) => x.id)); }
    else if (id === 'source') { const c = els.map((e) => resolveThemeRefs(e, clip.themeObj || store.doc.theme)); store.change(t('po.source'), () => store.slide.elements.push(...c)); store.select(c.map((x) => x.id)); }
    else if (id === 'embed') {
      // package limits: a real embedded presentation object (Embed)
      const c = els.map((e) => resolveThemeRefs(e, clip.themeObj || store.doc.theme));
      const { makeEmbeddedPresentation } = await import('../limits/embedObject.js');
      const g = await makeEmbeddedPresentation(c, { theme: clip.themeObj || null, getMedia });
      store.change(t('po.embed'), () => store.slide.elements.push(g)); store.select([g.id]);
    }
    else if (id === 'text') insertTextBox(plainParas(textOfEls(els) || ' '), b);
    else if (id === 'picture') { const { bytes } = await picturePng(els); insertPicture(bytes, 'image/png', b, t('po.picture')); }
  } else if (st.kind === 'slides') {
    if (id === 'picture') {
      const { slideToPng } = await import('../io/rasterize.js');
      const s0 = clip.slides[0];
      const bytes = await slideToPng(s0, store.doc, getMedia, store.doc.size.w, 'image/png');
      const w = store.doc.size.w * 0.5, hh = store.doc.size.h * 0.5;
      insertPicture(bytes, 'image/png', { x: (store.doc.size.w - w) / 2, y: (store.doc.size.h - hh) / 2, w, h: hh }, t('po.picture'));
    } else {
      let lastId;
      store.change(id === 'source' ? t('po.source') : t('cmd.paste'), (doc) => {
        const idx = doc.slides.findIndex((s) => s.id === store.slideId);
        const copies = clip.slides.map((s) => {
          const c = cloneSlide(s);
          if (id === 'source') {
            const th = clip.themeObj || doc.theme;
            resolveThemeRefs(c.elements, th);
            c.background = c.background ? resolveThemeRefs(deepClone(c.background), th) : resolveThemeRefs(deepClone(th.background || { type: 'solid', color: th.colors.bg }), th);
            c.keepSource = true;
          }
          return c;
        });
        doc.slides.splice(idx + 1, 0, ...copies);
        lastId = copies.at(-1).id;
      });
      store.goto(lastId);
    }
  } else if (st.kind === 'plain') {
    // a text box from the system clipboard: plain text only either way
    if (id === 'text') { const e = store.selected()[0]; if (e?.text) store.change(t('po.text'), () => { for (const p of e.text.paragraphs) for (const r of p.runs) for (const k of Object.keys(r)) if (k !== 'text') delete r[k]; }); }
  }
  last = { ...st, option: id };
  requestAnimationFrame(() => placeButton());
}

// ───────────── text pasted while typing ─────────────

let textPaste = null;   // { html, text, steps }
function insertParas(ed, paras) {
  const d = ed.ownerDocument;
  let steps = 0;
  paras.forEach((p, i) => {
    if (i) { d.execCommand('insertParagraph'); steps++; }
    const html = p.runs.map((r) => {
      const { text, ...props } = r;
      const txt = escapeHtml(text).replace(/\n/g, '<br>');
      const keys = Object.keys(props);
      return keys.length ? `<span data-patch="${escapeHtml(JSON.stringify(props))}">${txt}</span>` : txt;
    }).join('');
    if (html) { d.execCommand('insertHTML', false, html); steps++; }
  });
  return steps;
}
function textVariant(id, data) {
  if (id === 'text' || !data.html) return plainParas(data.text);
  const ps = htmlToParagraphs(data.html, id === 'source');
  if (id === 'dest') for (const p of ps) for (const r of p.runs) for (const k of ['color', 'font', 'size', 'highlight']) delete r[k];
  return ps;
}
function textOption(id) {
  const ed = canvas.editing;
  if (!ed || !textPaste) return;
  const d = ed.el.ownerDocument;
  for (let i = 0; i < textPaste.steps; i++) d.execCommand('undo');
  textPaste.steps = insertParas(ed.el, textVariant(id, textPaste));
  canvas.renumber?.();
  last = { ...last, option: id };
  requestAnimationFrame(() => placeButton());
}
/** Paste handling on the slide text being edited. */
export function attachTextPaste(ed) {
  if (!ed?.el || ed.el.dataset.tmPaste) return;
  ed.el.dataset.tmPaste = '1';
  let plainNext = false;
  ed.el.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'v') plainNext = true;
    if (e.key === 'Control' && !e.repeat && hasPasteOptions()) { e.preventDefault(); openPasteMenu(); }
  });
  ed.el.addEventListener('paste', (e) => {
    const cd = e.clipboardData;
    if (!cd) return;
    if ([...(cd.files || [])].length && !cd.getData('text/plain')) return;
    const html = cd.getData('text/html'), text = cd.getData('text/plain');
    if (!html && !text) return;
    e.preventDefault();
    e.stopPropagation();
    const id = plainNext ? 'text' : 'dest';
    plainNext = false;
    textPaste = { html, text, steps: 0 };
    textPaste.steps = insertParas(ed.el, textVariant(id, textPaste));
    canvas.renumber?.();
    canvas.emit?.('textInput');
    offer({ kind: 'text', option: id, clip: null });
  });
}

// ───────────── Paste Special ─────────────

async function readSystemClipboard() {
  const out = { html: '', text: '', png: null };
  // In MyOfficeWorks the program reads it (no permission prompt), with what the other functions copied.
  const held = globalThis.__OFFICEWORKS__ ? await readClipboard() : null;
  if (held) {
    out.html = held.html || '';
    out.text = held.text || '';
    if (held.picture) out.png = Uint8Array.from(atob(held.picture.slice(held.picture.indexOf(',') + 1)), (c) => c.charCodeAt(0));
    return out;
  }
  // a permission prompt that never comes (headless, denied) must not hold the dialog
  const within = (pr, ms = 900) => Promise.race([pr, new Promise((_, rej) => setTimeout(() => rej(new Error('clipboard timeout')), ms))]);
  try {
    const items = await within(navigator.clipboard.read());
    for (const it of items) {
      if (it.types.includes('text/html')) out.html = await (await it.getType('text/html')).text();
      if (it.types.includes('text/plain')) out.text = await (await it.getType('text/plain')).text();
      if (it.types.includes('image/png')) out.png = new Uint8Array(await (await it.getType('image/png')).arrayBuffer());
    }
  } catch {
    try { out.text = await within(navigator.clipboard.readText()); } catch { /* no permission */ }
  }
  return out;
}
/** Edit › Paste Special… */
export async function pasteSpecialDialog() {
  const clip = clipSnapshot();
  const sys = await readSystemClipboard();
  const opts = [];
  if (clip?.kind === 'elements' || clip?.kind === 'slides') opts.push(['app', 'pasteApp', 'ps.app']);
  if (sys.html || clip?.kind === 'elements') opts.push(['html', 'pasteHtml', 'ps.html']);
  if (sys.text || clip?.kind === 'elements') opts.push(['text', 'pasteText', 'ps.text']);
  if (sys.png || clip) opts.push(['png', 'pastePicture', 'ps.png']);
  if (clip?.kind === 'elements' || clip?.kind === 'slides') opts.push(['svg', 'pasteSvg', 'ps.svg']);
  if (!opts.length) { toast(t('msg.nothingToPaste')); return null; }
  const st = { as: opts[0][0] };
  const src = clip ? t(clip.kind === 'slides' ? 'ps.srcSlides' : 'ps.srcObjects', { n: clip.kind === 'slides' ? clip.slides.length : clip.els.length }) : t('ps.srcSystem');
  const list = h('div', { class: 'tm-ps-list', role: 'listbox', 'data-testid': 'ps-list' });
  const res = h('div', { class: 'dlg-hint tm-ps-result' });
  const draw = () => {
    list.innerHTML = '';
    for (const [id, ic, label] of opts) {
      const b = h('button', { type: 'button', class: `tm-ps-opt${st.as === id ? ' on' : ''}`, 'data-as': id, html: `${icon(ic)}<span>${escapeHtml(t(label))}</span>` });
      b.addEventListener('click', () => { st.as = id; draw(); });
      b.addEventListener('dblclick', () => ctx.q('.dialog-footer button.primary')?.click());
      list.appendChild(b);
    }
    res.textContent = t(`ps.res.${st.as}`);
  };
  draw();
  const body = h('div', { class: 'tm-ps' }, h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: t('ps.source') }), h('div', { class: 'dlg-ctl', text: src })), h('div', { class: 'dlg-row top' }, h('label', { class: 'dlg-label', text: t('ps.as') }), h('div', { class: 'dlg-ctl' }, list)), h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: t('ps.result') }), h('div', { class: 'dlg-ctl' }, res)));
  const ctx = openDialog({ id: 'paste-special', title: t('cmd.pasteSpecial'), icon: 'pasteSpecial', size: 'm', body, buttons: [
    { label: t('btn.cancel'), value: null },
    { label: t('btn.ok'), primary: true, icon: 'paste', action: async () => { await doPasteSpecial(st.as, clip, sys); return st.as; } },
  ] });
  return ctx;
}
export async function doPasteSpecial(as, clip = clipSnapshot(), sys = null) {
  sys ||= { html: '', text: '', png: null };
  const els = clip?.kind === 'elements' ? clip.els.map((e) => { const c = cloneElement(e); c.x += 20; c.y += 20; delete c.placeholder; return c; }) : null;
  const b = els ? boundsOf(els) : null;
  if (as === 'app') {
    if (clip?.kind === 'elements') { store.change(t('cmd.pasteSpecial'), () => store.slide.elements.push(...els)); store.select(els.map((x) => x.id)); }
    else if (clip?.kind === 'slides') await ops.paste();
  } else if (as === 'html') {
    if (sys.html) insertTextBox(htmlToParagraphs(sys.html, true), null);
    else if (els) insertTextBox(els.flatMap((e) => (e.text ? deepClone(resolveThemeRefs(deepClone(e.text), clip.themeObj || store.doc.theme).paragraphs) : [])), b);
  } else if (as === 'text') {
    insertTextBox(plainParas(sys.text || textOfEls(els || []) || ' '), b);
  } else if (as === 'png') {
    if (els) { const r = await picturePng(els); insertPicture(r.bytes, 'image/png', b, t('ps.png')); }
    else if (clip?.kind === 'slides') { const { slideToPng } = await import('../io/rasterize.js'); const bytes = await slideToPng(clip.slides[0], store.doc, getMedia, store.doc.size.w, 'image/png'); insertPicture(bytes, 'image/png', { x: store.doc.size.w / 4, y: store.doc.size.h / 4, w: store.doc.size.w / 2, h: store.doc.size.h / 2 }, t('ps.png')); }
    else if (sys.png) { const id = store.addMedia(sys.png, 'image/png', 'pasted.png'); ops.insertImage(id, 640, 480); }
  } else if (as === 'svg') {
    const list = els || clip.slides[0].elements.map((e) => deepClone(e));
    const r = await pictureSvg(list);
    insertPicture(r.bytes, 'image/svg+xml', els ? b : r.b, t('ps.svg'));
  }
  hidePasteOptions();
}

export function initPaste() {
  canvas.on('editStart', (ed) => attachTextPaste(ed));
  // the button goes away with the next edit elsewhere, a new slide or Escape
  store.on('slide', () => { if (last?.kind !== 'slides') hidePasteOptions(); });
  canvas.on('editEnd', () => { if (last?.kind === 'text') hidePasteOptions(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && last) hidePasteOptions();
    if (e.key === 'Control' && !e.repeat && hasPasteOptions() && !canvas.editing) openPasteMenu();
  });
  document.addEventListener('pointerdown', (e) => { if (btn && !btn.contains(e.target) && !e.target.closest?.('#context-menu')) { const keep = last; setTimeout(() => { if (last === keep) hidePasteOptions(); }, 0); } }, true);
}
