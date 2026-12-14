// Package textmore — Reuse Slides (Home › New Slide › Reuse Slides): a Task Pane that opens a
// presentation (.spch / .myspeech / .pptx / .odp, a library deck or another open tab) without
// opening it as a document, shows its slides as thumbnails and inserts one or all of them after the
// current slide — with the destination theme and layouts, or with "Keep source formatting".
import { store } from '../core/store.js';
import { sessions } from '../core/sessions.js';
import { t, getLang } from '../core/i18n.js';
import { escapeHtml, deepClone } from '../core/util.js';
import { cloneSlide, walkElements } from '../core/model.js';
import { renderScaled } from '../render/render.js';
import { h, section, row, check, ibtn } from '../editor/controls.js';
import { icon } from '../editor/uiIcons.js';
import { toast, alertBox, progressBox, openDialog } from '../editor/dialogs.js';
import { resolveThemeRefs } from './paste.js';

export const reuse = { src: null, keepSource: false, error: '' };   // src: { name, doc, media: Map, kind }

const thumbUrl = (src) => (id) => { const m = src.media.get(id); if (!m) return ''; if (!m.url) m.url = URL.createObjectURL(new Blob([m.data], { type: m.mime })); return m.url; };

/** Load a presentation file's bytes as a reuse source. */
export async function loadReuseBytes(bytes, name) {
  const P = await import('../io/platform.js');
  const { bundleToDoc } = await import('../io/document.js');
  const bundle = await P.openDocumentBytes(bytes, name);
  if (!bundle) return null;
  const { doc, media } = bundleToDoc(bundle);
  reuse.src = { name, doc, media, kind: 'file' };
  return reuse.src;
}
export async function browseReuse() {
  const P = await import('../io/platform.js');
  const picked = await P.pickFiles({ filters: P.FILTERS.presentation, multiple: false });
  const f = picked?.[0];
  if (!f) return null;
  const pg = progressBox(t('dlg.opening'), { cancellable: false });
  pg.set(null, f.name);
  try { await loadReuseBytes(f.bytes, f.name); } catch (e) { alertBox(t('msg.openFailed', { msg: e.message || e }), { kind: 'error', detail: f.name }); } finally { pg.close(); }
  refresh();
  return reuse.src;
}
export async function reuseFromLibrary() {
  const lib = await import('../db/library.js');
  let rows = [];
  try { rows = await lib.listDecks(); } catch (e) { toast(String(e.message || e), { kind: 'error' }); return null; }
  if (!rows.length) { toast(t('reuse.noLibrary')); return null; }
  const list = h('div', { class: 'tm-reuse-lib' });
  const ctx = openDialog({ id: 'reuse-lib', title: t('reuse.library'), icon: 'db', size: 'm', body: list, buttons: [{ label: t('btn.close'), value: null }] });
  for (const r of rows) {
    const b = h('button', { type: 'button', class: 'tm-reuse-lib-row', html: `<b>${escapeHtml(r.title || t('untitled'))}</b><span>${escapeHtml(r.owner || '')}</span>` });
    b.addEventListener('click', async () => {
      ctx.close();
      const bundle = await lib.loadDeck(r.id, { title: r.title });
      if (!bundle) return;
      const { bundleToDoc } = await import('../io/document.js');
      const { doc, media } = bundleToDoc(bundle);
      reuse.src = { name: r.title || t('untitled'), doc, media, kind: 'library' };
      refresh();
    });
    list.appendChild(b);
  }
  return ctx;
}
/** Another open document tab as the source. */
export function reuseFromTab(sess) {
  const doc = sess.get('doc'), media = sess.get('media');
  if (!doc) return null;
  reuse.src = { name: sessions.titleOf(sess), doc: deepClone(doc), media, kind: 'tab' };
  refresh();
  return reuse.src;
}

/** Insert slides (indexes of the source) after the current slide. Returns the new slide ids. */
export function insertReused(indexes, { keepSource = reuse.keepSource } = {}) {
  const src = reuse.src;
  if (!src) return [];
  const made = [];
  store.change(t('cmd.reuseSlides'), (doc) => {
    const at = doc.slides.findIndex((s) => s.id === store.slideId) + 1;
    const cur = doc.slides[at - 1];
    const idMap = new Map();
    const remap = (o) => {
      if (!o || typeof o !== 'object') return;
      for (const [k, v] of Object.entries(o)) {
        if ((k === 'media' || k === 'poster') && typeof v === 'string' && src.media.has(v)) {
          if (!idMap.has(v)) { const m = src.media.get(v); idMap.set(v, store.addMedia(m.data, m.mime, m.name)); }
          o[k] = idMap.get(v);
        } else if (v && typeof v === 'object') remap(v);
      }
    };
    for (const i of indexes) {
      const s0 = src.doc.slides[i];
      if (!s0) continue;
      const s = cloneSlide(s0);
      s.notes = s0.notes || ''; if (s0.notesBody) s.notesBody = deepClone(s0.notesBody);
      remap(s);
      if (keepSource) {
        // the source theme's colours, fonts and background stay with the slide
        const th = src.doc.theme;
        resolveThemeRefs(s.elements, th);
        s.background = s.background ? resolveThemeRefs(deepClone(s.background), th) : resolveThemeRefs(deepClone(th.background || { type: 'solid', color: th.colors?.bg || '#ffffff' }), th);
        const srcMaster = src.doc.masters?.find((m) => m.id === s0.master) || src.doc.masters?.[0];
        if (srcMaster && doc.masters) {
          // the source master's decoration comes along as slide objects, its layouts do not
          const deco = (srcMaster.elements || []).filter((e) => !e.placeholder).map((e) => resolveThemeRefs(deepClone(e), th));
          walkElements(deco, (e) => { e.id = `${e.id}-${s.id}`; });
          remap(deco);
          s.elements.unshift(...deco);
          s.hideMaster = true;
        }
      }
      if (doc.masters) {
        // destination master / layout of the same kind
        const m = doc.masters.find((x) => x.id === cur?.master) || doc.masters[0];
        const srcLayout = src.doc.masters?.flatMap((x) => x.layouts || []).find((l) => l.id === s0.layout);
        const want = srcLayout?.type || s0.layout;
        const l = m.layouts.find((x) => x.id === s0.layout) || m.layouts.find((x) => x.type === want) || m.layouts.find((x) => x.name === srcLayout?.name) || m.layouts.find((x) => x.type === 'obj') || m.layouts[0];
        s.master = m.id; s.layout = l.id;
      } else { delete s.master; }
      s.reusedFrom = { name: src.name, index: i + 1 };
      made.push(s);
    }
    doc.slides.splice(at, 0, ...made);
  });
  if (made.length) store.goto(made.at(-1).id);
  return made.map((s) => s.id);
}

// ───────────── the pane ─────────────
let host = null;
function refresh() { if (host && document.contains(host) && host.querySelector('[data-pane="reuse"]')) mountReusePane(host); }

export function mountReusePane(el) {
  host = el;
  el.innerHTML = '';
  const src = reuse.src;
  const tabs = sessions.list.filter((s) => s !== sessions.active && s.get('doc'));
  const pick = section(t('reuse.title'), 'reuseSlides',
    row(t('reuse.from'), h('div', { class: 'ibtn-row' }, ibtn('open', t('reuse.browse'), () => browseReuse(), { title: t('reuse.browseTip') }), ibtn('db', t('reuse.library'), () => reuseFromLibrary()))),
    tabs.length ? row(t('reuse.openDoc'), (() => { const s = h('select', { 'data-testid': 'reuse-tabs' }, h('option', { value: '', text: '—' }), ...tabs.map((x) => h('option', { value: x.id, text: sessions.titleOf(x) }))); s.addEventListener('change', () => { const x = tabs.find((y) => String(y.id) === s.value); if (x) reuseFromTab(x); }); return s; })()) : null,
    row(t('reuse.keep'), check('', reuse.keepSource, (v) => { reuse.keepSource = v; })));
  pick.querySelector('.dlg-check input')?.setAttribute('data-testid', 'reuse-keep');
  pick.classList.add('tm-pane');
  pick.dataset.pane = 'reuse';
  el.appendChild(pick);
  if (!src) return;
  const n = src.doc.slides.length;
  const head = section(src.name, 'document',
    row(t('reuse.slides'), h('span', { class: 'tm-reuse-count', text: t('reuse.count', { n }) })),
    h('div', { class: 'ibtn-row' }, ibtn('reuseAll', t('reuse.insertAll'), () => { insertReused(src.doc.slides.map((_, i) => i)); toast(t('reuse.inserted', { n })); }), ibtn('close', t('reuse.clear'), () => { reuse.src = null; refresh(); })));
  const grid = h('div', { class: 'tm-reuse-grid', 'data-testid': 'reuse-grid' });
  const w = 128;
  src.doc.slides.forEach((s, i) => {
    const cell = h('button', { type: 'button', class: 'tm-reuse-cell', 'data-index': String(i), title: `${i + 1}. ${titleText(s)}` });
    const tb = h('div', { class: 'tm-reuse-thumb tm-reuse-preview' });   // a picture of the slide, not a label (pane audit skips *prev*)
    try { tb.appendChild(renderScaled(s, src.doc, w, { mode: 'thumb', mediaUrl: thumbUrl(src), lang: getLang() })); } catch { /* */ }
    cell.append(tb, h('span', { class: 'tm-reuse-cap', text: `${i + 1}. ${titleText(s) || t('untitled')}` }));
    cell.addEventListener('click', () => insertReused([i]));
    cell.addEventListener('contextmenu', (e) => { e.preventDefault(); window.ContextMenu?.show(e.clientX, e.clientY, [{ label: t('reuse.insertOne'), icon: icon2('reuseSlides'), action: () => insertReused([i]) }, { label: t('reuse.insertAll'), icon: icon2('reuseAll'), action: () => insertReused(src.doc.slides.map((_, k) => k)) }, { label: t('reuse.insertKeep'), icon: icon2('pasteSource'), action: () => insertReused([i], { keepSource: true }) }]); });
    grid.appendChild(cell);
  });
  el.append(head, h('div', { class: 'insp-sec tm-reuse-sec' }, grid));
}
const icon2 = (n) => icon(n);
function titleText(s) {
  const tEl = s.elements.find((e) => e.placeholder === 'title' && e.text) || s.elements.find((e) => e.text);
  return tEl ? tEl.text.paragraphs.map((p) => p.runs.map((r) => r.text).join('')).join(' ').trim().slice(0, 60) : '';
}
