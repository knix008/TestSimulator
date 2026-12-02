// Package extras — Insert Hyperlink (PowerPoint's dialog): Link to Existing File or Web Page (with
// ScreenTip), Place in This Document (first / last / next / previous slide, slide titles, custom
// shows with "show and return"), Create New Document (a new presentation, edited now in a new tab
// or later) and E-mail Address (mailto with subject). Works on selected text while editing (run
// links, "Text to display") and on whole objects. Edit / Open / Copy / Remove Link for the context
// menu. Theme hyperlink colours: render/text.js + extras/extrasModel.js.
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import { plainText, titleElement, findElement, newDoc } from '../core/model.js';
import { renderSlide } from '../render/render.js';
import { openDialog, toast, promptBox, alertBox } from '../editor/dialogs.js';
import { h, check } from '../editor/controls.js';
import { icon } from '../editor/uiIcons.js';
import { canvas } from '../editor/canvas.js';
import * as P from '../io/platform.js';
import { linkObject, linkHref, parseMailto, buildMailto, isFilePath, normalizeAddress } from './extrasModel.js';

const form = (...rows) => h('div', { class: 'dlg-form' }, ...rows);
const frow = (label, ...ctl) => h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: label }), h('div', { class: 'dlg-ctl' }, ...ctl));
const stop = (e) => e.stopPropagation();
const input = (value = '', attrs = {}) => h('input', { type: 'text', value, onkeydown: stop, ...attrs });
const slideLabel = (s, i) => `${i + 1}. ${plainText(titleElement(s)?.text).split(/\r?\n/)[0].slice(0, 60) || t('xl.untitledSlide')}`;

// ───────────── what the link is on ─────────────

/** The link target right now: selected / caret text while editing, else the selected objects. */
export function linkContext() {
  const ed = canvas.editing;
  if (ed) {
    const doc = ed.el.ownerDocument;
    const s = doc.getSelection();
    let range = s.rangeCount && ed.el.contains(s.getRangeAt(0).commonAncestorContainer) ? s.getRangeAt(0).cloneRange() : null;
    const node = range ? (range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement) : null;
    const anchor = node?.closest?.('a.tl') || (range && !range.collapsed ? [...ed.el.querySelectorAll('a.tl')].find((a) => range.intersectsNode(a)) : null) || null;
    let link = null;
    if (anchor) {
      try { link = anchor.dataset.link ? JSON.parse(anchor.dataset.link) : anchor.dataset.href; } catch { link = anchor.dataset.href; }
      if (range && range.collapsed) { range = doc.createRange(); range.selectNodeContents(anchor); }
    }
    return { mode: 'text', range, anchor, text: range ? range.toString() : '', link: linkObject(link), raw: link };
  }
  const el = store.selected()[0];
  if (!el) return null;
  return { mode: 'element', el, link: linkObject(el.link), raw: el.link };
}

/** Restore the editing selection captured by linkContext(). */
function restoreRange(ctx) {
  const ed = canvas.editing;
  if (!ed || !ctx.range) return false;
  ed.el.focus();
  const s = ed.el.ownerDocument.getSelection();
  s.removeAllRanges(); s.addRange(ctx.range);
  return true;
}

/** Store a link on the context (null removes it). `display`: new text for the linked words. */
export function applyLink(ctx, link, display = null) {
  const value = link && link.kind === 'url' && !link.tip ? link.url : link;   // plain web links stay strings (as PPTX import makes them)
  if (ctx.mode === 'text' && canvas.editing) {
    restoreRange(ctx);
    const doc = canvas.editing.el.ownerDocument;
    const changed = display != null && display !== ctx.text;
    if (value && (changed || !ctx.range || ctx.range.collapsed)) {
      const txt = display || ctx.text || linkLabel(link);
      doc.execCommand('insertHTML', false, `<span data-patch="${escapeHtml(JSON.stringify({ link: value }))}">${escapeHtml(txt)}</span>`);
      canvas.commitEdit(false);
    } else canvas.formatInline({ link: value || null });
    return true;
  }
  if (ctx.mode === 'element') {
    const ids = new Set(store.selection);
    store.change(link ? t('cmd.link') : t('cmd.removeLink'), () => {
      for (const id of ids) {
        const f = findElement(store.slide, id);
        if (!f) continue;
        if (link) { f.el.link = { ...link }; if (f.el.actions?.click) f.el.actions.click = null; } else delete f.el.link;
      }
    });
    return true;
  }
  return false;
}

/** Short text for a link (dialogs, inspector, context menu). */
export function linkLabel(l) {
  const o = linkObject(l);
  if (!o) return t('i.none');
  switch (o.kind) {
    case 'url': { const m = parseMailto(o.url); return m ? `✉ ${m.address}${m.subject ? ` — ${m.subject}` : ''}` : o.url; }
    case 'file': return o.path || '';
    case 'slide': { const i = store.doc.slides.findIndex((s) => s.id === o.slide); return i >= 0 ? slideLabel(store.doc.slides[i], i) : t('xl.missingSlide'); }
    case 'customShow': return `${t('xl.customShows')}: ${(store.doc.customShows || []).find((c) => c.id === o.show)?.name || '?'}`;
    default: return t(`xl.place.${o.kind}`);
  }
}

// ───────────── the dialog ─────────────

const KINDS = [
  { id: 'web', icon: 'linkWeb', label: 'xl.kindWeb' },
  { id: 'place', icon: 'linkPlace', label: 'xl.kindPlace' },
  { id: 'newdoc', icon: 'linkNewDoc', label: 'xl.kindNewDoc' },
  { id: 'email', icon: 'linkEmail', label: 'xl.kindEmail' },
];

/** Insert › Hyperlink (Ctrl+K) / Edit Link. `kind`: the page to open on. */
export function hyperlinkDialog(kind = null) {
  const ctx = linkContext();
  if (!ctx) { toast(t('xl.selectFirst'), { kind: 'warn' }); return null; }
  const cur = ctx.link;
  const mail = cur?.kind === 'url' ? parseMailto(cur.url) : null;
  const st = {
    page: kind || (mail ? 'email' : cur && ['slide', 'first', 'last', 'next', 'prev', 'customShow'].includes(cur.kind) ? 'place' : 'web'),
    tip: cur?.tip || '',
    address: cur?.kind === 'url' && !mail ? cur.url : cur?.kind === 'file' ? cur.path : '',
    place: cur?.kind === 'slide' ? `slide:${cur.slide}` : cur?.kind === 'customShow' ? `show:${cur.show}` : cur && ['first', 'last', 'next', 'prev'].includes(cur.kind) ? cur.kind : 'first',
    showReturn: cur?.kind === 'customShow' ? cur.returnAfter !== false : true,
    email: mail?.address || '', subject: mail?.subject || '',
    docName: t('xl.newDocName'), docDir: '', editNow: true,
  };
  const textMode = ctx.mode === 'text';
  const display = input(ctx.text || '', { 'data-testid': 'xl-display', disabled: textMode ? undefined : true, placeholder: textMode ? '' : t('xl.displayObject') });
  const tipInfo = h('span', { class: 'dlg-hint', 'data-testid': 'xl-tip-text', style: 'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap' });
  const syncTip = () => { tipInfo.textContent = st.tip ? `“${st.tip}”` : ''; };
  syncTip();
  const tipBtn = h('button', { type: 'button', class: 'xl-tip-btn', 'data-testid': 'xl-tip', html: `${icon('linkTip')}<span>${escapeHtml(t('xl.screenTip'))}…</span>`, onclick: async () => {
    const v = await promptBox(t('xl.screenTipText'), st.tip, { title: t('xl.screenTipTitle'), icon: 'linkTip', hint: t('xl.screenTipHint') });
    if (v != null) { st.tip = v.trim(); syncTip(); }
  } });

  // page: existing file or web page
  const addr = input(st.address, { 'data-testid': 'xl-address', placeholder: 'https://…', oninput: (e) => { st.address = e.target.value; } });
  const browseFile = h('button', { type: 'button', 'data-testid': 'xl-browse', html: `${icon('open')}<span>${escapeHtml(t('xl.browseFile'))}</span>`, onclick: async () => {
    if (P.isDesktop) {
      const sel = await P.nativeDialog.open({ multiple: false });
      if (sel) { st.address = typeof sel === 'string' ? sel : sel.path; addr.value = st.address; }
    } else {
      const f = await P.pickFiles({});
      if (f[0]) { st.address = f[0].name; addr.value = st.address; toast(t('xl.webFileNote'), { kind: 'warn' }); }
    }
  } });
  const browseWeb = h('button', { type: 'button', 'data-testid': 'xl-browse-web', html: `${icon('linkWeb')}<span>${escapeHtml(t('xl.browseWeb'))}</span>`, onclick: () => { const u = normalizeAddress(addr.value) || 'https://www.bing.com'; if (!isFilePath(u)) P.openExternal(u); } });
  const pageWeb = form(frow(t('xl.address'), addr), frow('', h('div', { class: 'ibtn-row' }, browseFile, browseWeb)), h('div', { class: 'dlg-hint', text: t('xl.addressHint') }));

  // page: place in this document
  const preview = h('div', { class: 'xl-preview', 'data-testid': 'xl-preview' });
  const list = h('div', { class: 'xl-list', role: 'listbox', 'data-testid': 'xl-places' });
  const showRet = check(t('xl.showReturn'), st.showReturn, (v) => { st.showReturn = v; });
  const drawPreview = () => {
    preview.innerHTML = '';
    let s = null;
    const order = store.doc.slides;
    if (st.place.startsWith('slide:')) s = order.find((x) => x.id === st.place.slice(6));
    else if (st.place === 'first') s = order[0];
    else if (st.place === 'last') s = order.at(-1);
    else if (st.place === 'next') s = order[store.slideIndex + 1];
    else if (st.place === 'prev') s = order[store.slideIndex - 1];
    else if (st.place.startsWith('show:')) { const cs = (store.doc.customShows || []).find((c) => c.id === st.place.slice(5)); s = order.find((x) => x.id === cs?.slides?.[0]); }
    if (!s) return;
    const w = 220, k = w / store.doc.size.w;
    const box = h('div', { style: `position:relative;width:${w}px;height:${Math.round(store.doc.size.h * k)}px;overflow:hidden;border:1px solid var(--border);border-radius:4px;background:#fff` });
    const el = renderSlide(s, store.doc, { mode: 'thumb', mediaUrl: (id) => store.mediaUrl(id) });
    el.style.cssText += `;position:absolute;left:0;top:0;transform-origin:0 0;transform:scale(${k})`;
    box.appendChild(el);
    preview.append(h('div', { class: 'dlg-hint', text: t('xl.slidePreview'), style: 'margin-bottom:4px' }), box);
  };
  const opt = (value, label, ic, depth = 1) => {
    const b = h('button', { type: 'button', class: `xl-opt${st.place === value ? ' active' : ''}`, 'data-place': value, style: `padding-left:${8 + depth * 14}px`, html: `${icon(ic)}<span>${escapeHtml(label)}</span>` });
    b.addEventListener('click', () => { st.place = value; list.querySelectorAll('.xl-opt').forEach((x) => x.classList.toggle('active', x === b)); drawPreview(); });
    return b;
  };
  const head = (label, ic) => h('div', { class: 'xl-head', html: `${icon(ic)}<span>${escapeHtml(label)}</span>` });
  list.append(
    opt('first', t('xl.place.first'), 'prFirst', 0), opt('last', t('xl.place.last'), 'prLast', 0), opt('next', t('xl.place.next'), 'prNext', 0), opt('prev', t('xl.place.prev'), 'prPrev', 0),
    head(t('xl.slideTitles'), 'slide'), ...store.doc.slides.map((s, i) => opt(`slide:${s.id}`, slideLabel(s, i), 'linkSlide')),
  );
  if ((store.doc.customShows || []).length) list.append(head(t('xl.customShows'), 'linkPlace'), ...store.doc.customShows.map((c) => opt(`show:${c.id}`, c.name, 'play')));
  const pagePlace = h('div', {}, h('div', { class: 'dlg-hint', text: t('xl.selectPlace'), style: 'margin-bottom:4px' }), h('div', { style: 'display:grid;grid-template-columns:minmax(0,1fr) 222px;gap:12px;align-items:start' }, list, preview), (store.doc.customShows || []).length ? h('div', { style: 'margin-top:6px' }, showRet) : null);

  // page: create new document
  const nameIn = input(st.docName, { 'data-testid': 'xl-docname', oninput: (e) => { st.docName = e.target.value; syncPath(); } });
  const pathOut = h('div', { class: 'dlg-hint', 'data-testid': 'xl-docpath', style: 'word-break:break-all' });
  const baseDir = () => st.docDir || (store.filePath ? store.filePath.replace(/[\\/][^\\/]*$/, '') : '');
  const syncPath = () => { const n = `${safeName(st.docName)}.spch`; pathOut.textContent = baseDir() ? P.joinPath(baseDir(), n) : n; };
  const changeDir = h('button', { type: 'button', 'data-testid': 'xl-docdir', html: `${icon('open')}<span>${escapeHtml(t('xl.change'))}</span>`, onclick: async () => {
    if (!P.isDesktop) { toast(t('xl.webNewDocNote'), { kind: 'warn' }); return; }
    const d = await P.pickFolder(); if (d) { st.docDir = d; syncPath(); }
  } });
  syncPath();
  const radios = h('div', { style: 'display:flex;flex-direction:column;gap:4px' },
    radio('xl-when', 'later', !st.editNow, t('xl.editLater'), () => { st.editNow = false; }),
    radio('xl-when', 'now', st.editNow, t('xl.editNow'), () => { st.editNow = true; }));
  const pageNew = form(frow(t('xl.docName'), nameIn), frow(t('xl.fullPath'), pathOut, changeDir), frow(t('xl.whenEdit'), radios), P.isDesktop ? null : h('div', { class: 'dlg-hint', text: t('xl.webNewDocNote') }));

  // page: e-mail
  const emailIn = input(st.email, { 'data-testid': 'xl-email', placeholder: 'name@example.com', oninput: (e) => { st.email = e.target.value; } });
  const subjIn = input(st.subject, { 'data-testid': 'xl-subject', oninput: (e) => { st.subject = e.target.value; } });
  const pageMail = form(frow(t('xl.email'), emailIn), frow(t('xl.subject'), subjIn), h('div', { class: 'dlg-hint', text: t('xl.emailHint') }));

  const pages = { web: pageWeb, place: pagePlace, newdoc: pageNew, email: pageMail };
  const host = h('div', { class: 'xl-page' });
  const side = h('div', { class: 'xl-kinds', role: 'tablist' });
  const show = (id) => {
    st.page = id;
    side.querySelectorAll('.xl-kind').forEach((b) => b.classList.toggle('active', b.dataset.kind === id));
    host.replaceChildren(pages[id]);
    if (id === 'place') drawPreview();
  };
  for (const k of KINDS) side.appendChild(h('button', { type: 'button', class: 'xl-kind', 'data-kind': k.id, 'data-testid': `xl-kind-${k.id}`, html: `${icon(k.icon)}<span>${escapeHtml(t(k.label))}</span>`, onclick: () => show(k.id) }));
  const top = form(frow(t('xl.display'), display), frow('', h('div', { style: 'display:flex;gap:8px;align-items:center;width:100%' }, tipBtn, tipInfo)));
  const body = h('div', { class: 'xl-dialog' }, top, h('div', { class: 'xl-main' }, h('div', { class: 'xl-side' }, h('div', { class: 'dlg-hint', text: t('xl.linkTo') }), side), host));
  show(st.page);

  const build = async () => {
    const tip = st.tip || undefined;
    if (st.page === 'web') {
      const a = normalizeAddress(st.address);
      if (!a) { toast(t('xl.needAddress'), { kind: 'warn' }); return false; }
      return isFilePath(a) ? { kind: 'file', path: a.replace(/^file:\/\/\/(?=[a-z]:)/i, '').replace(/^file:\/\//i, ''), ...(tip ? { tip } : {}) } : { kind: 'url', url: a, ...(tip ? { tip } : {}) };
    }
    if (st.page === 'email') {
      if (!/\S+@\S+/.test(st.email)) { toast(t('xl.needEmail'), { kind: 'warn' }); return false; }
      return { kind: 'url', url: buildMailto(st.email, st.subject), ...(tip ? { tip } : {}) };
    }
    if (st.page === 'place') {
      if (st.place.startsWith('slide:')) return { kind: 'slide', slide: st.place.slice(6), ...(tip ? { tip } : {}) };
      if (st.place.startsWith('show:')) return { kind: 'customShow', show: st.place.slice(5), returnAfter: st.showReturn, ...(tip ? { tip } : {}) };
      return { kind: st.place, ...(tip ? { tip } : {}) };
    }
    if (st.page === 'newdoc') {
      const name = safeName(st.docName);
      if (!name) { toast(t('xl.needName'), { kind: 'warn' }); return false; }
      return { kind: 'file', path: pathOut.textContent, ...(tip ? { tip } : {}), _newDoc: { name, editNow: st.editNow } };
    }
    return null;
  };
  return openDialog({ id: 'hyperlink', title: cur ? t('xl.editTitle') : t('xl.insertTitle'), icon: 'link', size: 'l', body, buttons: [
    ...(cur ? [{ label: t('cmd.removeLink'), left: true, icon: 'linkRemove', id: 'xl-remove', action: () => { applyLink(ctx, null); } }] : []),
    { label: t('btn.cancel'), value: null },
    { label: t('btn.ok'), primary: true, icon: 'link', id: 'xl-ok', action: async () => {
      const l = await build();
      if (l === false) return false;
      if (!l) return undefined;
      const nd = l._newDoc; delete l._newDoc;
      applyLink(ctx, l, textMode ? display.value : null);
      if (nd) await createLinkedDocument(nd.name, l.path, nd.editNow);
      return l;
    } },
  ] });
}

function radio(name, value, checked, label, onPick) {
  const inp = h('input', { type: 'radio', name, value });
  inp.checked = checked;
  inp.addEventListener('change', () => { if (inp.checked) onPick(value); });
  return h('label', { class: 'dlg-check', style: 'display:flex;gap:6px;align-items:center;cursor:pointer' }, inp, label);
}
const safeName = (s) => String(s || '').replace(/[\\/:*?"<>|]+/g, '_').replace(/\.(spch|myspeech)$/i, '').trim();

/** Create New Document: a blank presentation saved at `path` (desktop) and, with editNow, opened in a new tab. */
export async function createLinkedDocument(name, path, editNow) {
  const files = await import('../io/files.js');
  if (P.isDesktop && /[\\/]/.test(path)) {
    const { docToBundle } = await import('../io/document.js');
    const d = newDoc({ title: name });
    await P.saveDocument(path, 'myspeech', docToBundle(d, new Map()));
    if (editNow) await files.openPath(path);
    return path;
  }
  if (editNow) await files.newDocument({ title: name });
  return path;
}

/** A presentation file followed from a link (show or editor): open it in a tab. */
export async function openLinkedPresentation(path) {
  const files = await import('../io/files.js');
  if (P.isDesktop) return files.openPath(path);
  const { sessions } = await import('../core/sessions.js');
  const open = sessions.list.find((s) => sessions.titleOf(s, '') === path.replace(/^.*[\\/]/, '').replace(/\.\w+$/, ''));
  if (open) { (await import('../editor/docTabs.js')).selectTab(open); return true; }
  toast(t('xl.webFileNote'), { kind: 'warn' });
  return false;
}

// ───────────── context menu: edit / open / copy / remove ─────────────

export function currentLink() { return linkContext()?.link || null; }

export async function openCurrentLink() {
  const l = currentLink();
  if (!l) return;
  if (l.kind === 'url') { P.openExternal(l.url); return; }
  if (l.kind === 'file') {
    if (/\.(spch|myspeech|pptx|ppsx|potx|odp|ppt)$/i.test(l.path)) { openLinkedPresentation(l.path); return; }
    if (!P.isDesktop) { toast(t('msg.desktopOnlyRun'), { kind: 'warn' }); return; }
    P.invoke('show_open_path', { path: l.path }).catch((e) => alertBox(String(e?.message || e), { kind: 'error' }));
    return;
  }
  const slides = store.doc.slides, i = store.slideIndex;
  const to = l.kind === 'slide' ? slides.find((s) => s.id === l.slide) : l.kind === 'first' ? slides[0] : l.kind === 'last' ? slides.at(-1) : l.kind === 'next' ? slides[i + 1] : l.kind === 'prev' ? slides[i - 1]
    : l.kind === 'customShow' ? slides.find((s) => s.id === (store.doc.customShows || []).find((c) => c.id === l.show)?.slides?.[0]) : null;
  if (to) { if (canvas.editing) canvas.endEdit(); store.goto(to.id); }
}

export async function copyCurrentLink() {
  const l = currentLink();
  if (!l) return;
  const text = l.kind === 'url' ? l.url : l.kind === 'file' ? l.path : linkLabel(l);
  try { await navigator.clipboard.writeText(text); } catch { const ta = h('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); }
  toast(t('xl.copied'), { kind: 'ok' });
}

export function removeCurrentLink() {
  const ctx = linkContext();
  if (!ctx?.link) return;
  applyLink(ctx, null);
}

/** Rows for the object / text context menu (item = commands.item). */
export function linkMenuItems(item) {
  const has = !!currentLink();
  return has ? [item('editLink'), item('openLink'), item('copyLink'), item('removeLink')] : [item('link')];
}

/** Inspector summary text of an element's link. */
export function linkSummary(e) { return e?.link ? linkLabel(e.link) : t('i.none'); }
export { linkHref };
