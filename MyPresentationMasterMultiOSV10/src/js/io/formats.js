// Presentation file formats beyond .myspeech (package pptx): PowerPoint .pptx / .ppsx / .potx,
// password-protected PowerPoint files (MS-OFFCRYPTO Agile Encryption, done in the core),
// OpenDocument .odp and PowerPoint 97-2003 .ppt (import). The conversions run in myspeech-core
// (desktop: Rust doc_open / doc_save; web: the wasm build, ops 5 / 6 / 7).
import { t } from '../core/i18n.js';
import { store } from '../core/store.js';
import { escapeHtml } from '../core/util.js';
import { openDialog } from '../editor/dialogs.js';
import { icon } from '../editor/uiIcons.js';
import { masterElementLists } from '../core/masters.js';   // package master

/** Extensions MySpeechMaster opens (by content; the extension only picks the dialog filter). */
export const NATIVE_EXT = 'spch';
export const OPEN_EXTS = ['spch', 'myspeech', 'pptx', 'ppsx', 'potx', 'pptm', 'ppsm', 'potm', 'odp', 'otp', 'ppt', 'pps', 'pot'];
export const OPEN_RE = /\.(spch|myspeech|pptx|ppsx|potx|pptm|ppsm|potm|odp|otp|ppt|pps|pot)$/i;
/** Formats that keep the document's own path (everything else opens as an imported copy). */
export const isNative = (name) => /\.(spch|myspeech)$/i.test(String(name || ''));   // .spch; .myspeech = older files

/** Save formats offered by "Save As Other Format". */
export const SAVE_FORMATS = [
  { id: 'pptx', ext: 'pptx', icon: 'pptx', label: 'fmt.pptx', password: true, mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' },
  { id: 'ppsx', ext: 'ppsx', icon: 'fmtShow', label: 'fmt.ppsx', password: true, mime: 'application/vnd.openxmlformats-officedocument.presentationml.slideshow' },
  { id: 'potx', ext: 'potx', icon: 'fmtTemplate', label: 'fmt.potx', password: true, mime: 'application/vnd.openxmlformats-officedocument.presentationml.template' },
  { id: 'odp', ext: 'odp', icon: 'fmtOdp', label: 'fmt.odp', password: true, mime: 'application/vnd.oasis.opendocument.presentation' },
  // package macros: macro-enabled PowerPoint (vbaProject.bin)
  { id: 'pptm', ext: 'pptm', icon: 'fmtPptm', label: 'fmt.pptm', password: true, mime: 'application/vnd.ms-powerpoint.presentation.macroEnabled.12' },
  { id: 'ppsm', ext: 'ppsm', icon: 'fmtPpsm', label: 'fmt.ppsm', password: true, mime: 'application/vnd.ms-powerpoint.slideshow.macroEnabled.12' },
  { id: 'potm', ext: 'potm', icon: 'fmtPotm', label: 'fmt.potm', password: true, mime: 'application/vnd.ms-powerpoint.template.macroEnabled.12' },
  { id: 'ppt', ext: 'ppt', icon: 'dfPpt', label: 'fmt.dfPpt', password: false, mime: 'application/vnd.ms-powerpoint' },   // package designfile: PowerPoint 97-2003 (core/src/ppt_write.rs)
];
export const formatInfo = (id) => SAVE_FORMATS.find((f) => f.id === id) || null;

/** The error codes the core gives for protected files. */
export const needsPassword = (e) => /E_PASSWORD_(REQUIRED|WRONG)/.test(String(e?.message || e));
const wrongPassword = (e) => /E_PASSWORD_WRONG/.test(String(e?.message || e));

/** Asks for the password of a protected PowerPoint file. Resolves the text or null (cancelled). */
export function passwordDialog(name, wrong = false) {
  const inp = document.createElement('input');
  inp.type = 'password';
  inp.autocomplete = 'off';
  inp.className = 'fmt-open-pw';
  inp.addEventListener('keydown', (e) => e.stopPropagation());
  const body = document.createElement('div');
  body.className = 'dlg-form';
  body.innerHTML = `<div class="dlg-row"><label class="dlg-label">${icon('lock')} ${escapeHtml(t('fmt.password'))}</label><div class="dlg-ctl"></div></div>`
    + `<div class="dlg-hint${wrong ? ' bad' : ''}">${icon(wrong ? 'warning' : 'info')} ${escapeHtml(wrong ? t('fmt.pwWrong') : t('fmt.pwNeeded', { name }))}</div>`;
  body.querySelector('.dlg-ctl').appendChild(inp);
  let value = null;
  const ctx = openDialog({ id: wrong ? 'fmt-password-retry' : 'fmt-password', title: t('fmt.pwTitle'), icon: 'lock', size: 'm', body, focus: 'input', closeValue: null, buttons: [
    { label: t('btn.cancel'), value: null, icon: 'close' },
    { label: t('btn.ok'), primary: true, icon: 'unlock', action: () => { value = inp.value; return true; } },
  ] });
  // the "Opening…" progress box must not sit over the question
  const pg = document.querySelector('.dialog-overlay[id="progress-overlay"]');
  const pgDisplay = pg ? pg.style.display : '';
  if (pg) pg.style.display = 'none';
  return ctx.result.then((r) => { if (pg) pg.style.display = pgDisplay; return r === null || r === undefined || r === false ? null : value; });
}

/** Runs `open(password)` until it does not need (another) password. null = cancelled. */
export async function withPassword(open, name) {
  let password = '';
  for (let tries = 0; tries < 20; tries++) {
    try {
      return await open(password);
    } catch (e) {
      if (!needsPassword(e)) throw e;
      const pw = await passwordDialog(name, wrongPassword(e) && tries > 0);
      if (pw === null) return null;
      password = pw;
    }
  }
  return null;
}

/** Takes the core's `_source` note off an opened document: { format, encrypted, slideshow, template }. */
export function takeSource(doc) {
  const src = doc && doc._source ? doc._source : null;
  if (doc) delete doc._source;
  return src;
}

/** After a document is shown: a .ppsx starts its slide show (PowerPoint Show behaviour). */
export async function afterOpen(src, name = '') {
  const show = (src && src.slideshow) || /\.(ppsx|pps|ppsm)$/i.test(String(name));
  if (!show) return;
  try { (await import('../editor/commands.js')).run('playStart'); } catch (e) { console.warn('ppsx show', e); }
}

/** "Save As Other Format": format + optional password. Resolves { format, password } or null. */
export function saveFormatDialog(initial = 'pptx') {
  const st = { format: formatInfo(initial) ? initial : 'pptx' };
  const body = document.createElement('div');
  body.className = 'dlg-form fmt-save';
  const grid = document.createElement('div');
  grid.className = 'fmt-grid';
  grid.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:10px';
  const pw1 = document.createElement('input');
  const pw2 = document.createElement('input');
  for (const p of [pw1, pw2]) { p.type = 'password'; p.autocomplete = 'new-password'; p.addEventListener('keydown', (e) => e.stopPropagation()); }
  pw1.className = 'fmt-save-pw';
  pw2.className = 'fmt-save-pw2';
  const hint = document.createElement('div');
  hint.className = 'dlg-hint';
  const sync = () => {
    for (const b of grid.querySelectorAll('button')) b.classList.toggle('active', b.dataset.fmt === st.format);
    const allowed = formatInfo(st.format).password;
    pw1.disabled = pw2.disabled = !allowed;
    if (!allowed) { pw1.value = ''; pw2.value = ''; }
    hint.classList.remove('bad');
    hint.innerHTML = `${icon('info')} ${escapeHtml(allowed ? t('fmt.pwHint') : t('fmt.pwNoOdp'))}`;
  };
  for (const f of SAVE_FORMATS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ibtn fmt-choice';
    b.dataset.fmt = f.id;
    b.innerHTML = `${icon(f.icon)}<span>${escapeHtml(t(f.label))}</span>`;
    b.addEventListener('click', () => { st.format = f.id; sync(); });
    grid.appendChild(b);
  }
  body.appendChild(grid);
  const row = (label, ctl) => {
    const r = document.createElement('div');
    r.className = 'dlg-row';
    r.innerHTML = `<label class="dlg-label">${escapeHtml(label)}</label><div class="dlg-ctl"></div>`;
    r.querySelector('.dlg-ctl').appendChild(ctl);
    body.appendChild(r);
  };
  row(t('fmt.password'), pw1);
  row(t('fmt.password2'), pw2);
  body.appendChild(hint);
  sync();
  let out = null;
  const ctx = openDialog({ id: 'fmt-save', title: t('fmt.saveTitle'), icon: 'saveAs', size: 'm', body, closeValue: null, buttons: [
    { label: t('btn.cancel'), value: null, icon: 'close' },
    { label: t('btn.save'), primary: true, icon: 'save', action: () => {
      if (pw1.value !== pw2.value) { hint.classList.add('bad'); hint.innerHTML = `${icon('warning')} ${escapeHtml(t('fmt.pwMismatch'))}`; return false; }
      out = { format: st.format, password: pw1.value };
      return true;
    } },
  ] });
  return ctx.result.then((r) => (r === null || r === undefined || r === false ? null : out));
}

/** A copy of the document for PowerPoint / OpenDocument export: equations get their OMML
 *  (`el.omml`, Extension: text) so the core can write `a14:m`. */
export async function forExport(doc) {
  let math = null;
  try { math = await import('../render/math.js'); } catch { return doc; }
  const copy = JSON.parse(JSON.stringify(doc));
  let smartArt = null;
  try { smartArt = await import('../extras/smartArt.js'); } catch { /* */ }   // package extras
  const icons = [], inks = [];
  const walk = (list) => {
    for (const e of list || []) {
      if (e.type === 'equation' && e.latex) { try { e.omml = math.latexToOmml(e.latex); } catch { /* keep the LaTeX text fallback */ } }
      if (e.text?.paragraphs) for (const p of e.text.paragraphs) for (const r of p.runs || []) if (r.math?.latex) { try { r.math.omml = math.latexToOmml(r.math.latex); } catch { /* */ } }   // package textmore: inline equations (a14:m in the paragraph)
      if (e.type === 'icon') icons.push(e);
      if (e.type === 'ink') inks.push(e);   // package draw: the PowerPoint Fallback picture
      if (e.type === 'group' && e.smartArt && smartArt) smartArt.syncSmartArtItems(e);   // package extras: data model = the edited texts
      if (e.children) walk(e.children);
    }
  };
  for (const s of copy.slides || []) walk(s.elements);
  (await import('../designfile/keynoteUi.js')).galleriesForExport(copy);   // package designfile: image galleries → picture (+ the gallery in its stash)
  try { (await import('../textmore/fields.js')).refreshDocFields(copy, { lang: document.documentElement.lang || 'en' }); } catch { /* */ }   // package textmore: field runs carry their current text
  try { const nm = await import('../textmore/notesModel.js'); for (const s of copy.slides || []) if (s.notesBody) s.notesBody = nm.notesBodyOf(s); } catch { /* */ }   // package textmore: notes rewritten as plain text by other features win over a stale body
  for (const list of copy.masters ? masterElementLists(copy) : [copy.master?.elements]) walk(list);   // package master
  // icons: an SVG (the picture PowerPoint shows as an icon) + a PNG fallback, both in the colour
  if (icons.length) {
    try {
      const { iconSvg } = await import('../render/iconLib.js');
      const { resolveColor } = await import('../core/model.js');
      for (const e of icons) {
        const svg = iconSvg(e.icon, resolveColor(e.color || 'theme:accent1', copy.theme), 24);
        e._iconSvg = svg;
        try { e._iconPng = await svgToPngBase64(svg, Math.max(8, Math.round(e.w * 2)), Math.max(8, Math.round(e.h * 2))); } catch { /* the core then writes the SVG part only */ }
      }
    } catch (err) { console.warn('icon export', err); }
  }
  // package draw: ink → a PNG of the strokes for the picture PowerPoint shows when it cannot read ink
  if (inks.length) {
    try {
      const { inkSvg } = await import('../render/ink.js');
      const { resolveColor } = await import('../core/model.js');
      for (const e of inks) {
        const svg = inkSvg(e, { resolve: (c) => resolveColor(c, copy.theme), idPrefix: `x${e.id}`, hit: false }).replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ');
        try { e._inkPng = await svgToPngBase64(svg, Math.max(4, Math.round(e.w * 2)), Math.max(4, Math.round(e.h * 2))); } catch { /* the core draws one */ }
      }
    } catch (err) { console.warn('ink export', err); }
  }
  // package tables: Keynote table looks as explicit cell formatting, worksheet pictures + cached values
  try { await (await import('../tables/tableExport.js')).prepareTablesForExport(copy, (await import('../core/i18n.js')).getLang()); } catch (err) { console.warn('table export', err); }
  try { await (await import('../online/addinExport.js')).prepareAddinsForExport(copy); } catch (err) { console.warn('add-in export', err); }   // package online: poll / QR / timer / progress pictures
  return copy;
}

/** Rasterises an SVG string to a PNG (base64, no data: prefix). */
function svgToPngBase64(svg, w, h) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d').drawImage(img, 0, 0, w, h);
      resolve(c.toDataURL('image/png').split(',')[1]);
    };
    img.onerror = reject;
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

/** Password for an OOXML save: the one given, else the document's open password (collab). */
export function passwordFor(format, given) {
  if (!formatInfo(format)?.password) return '';
  return given || store.encryptPassword || '';
}
