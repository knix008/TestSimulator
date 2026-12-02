// Slide Master view (package master): the master / layout tree in the left panel, the Slide Master
// bar above the slide (Insert Slide Master, Insert Layout, Delete, Rename, Preserve, Insert Placeholder,
// Title / Footers, Text Styles, Theme, Background, Hide Background Graphics, Close Master View), layout
// pickers for New Slide / Layout (menus, inspector), placeholder content icons and Header & Footer.
// Model: core/masters.js. Notes / handout masters: editor/notesMasterView.js.
import { dateFormatPicker } from '../textmore/fieldsUi.js';   // package textmore
import { store } from '../core/store.js';
import { t, getLang, L } from '../core/i18n.js';
import { uid, deepClone, escapeHtml } from '../core/util.js';
import { makeElement, textBody, paragraph, makeTable, walkElements, resolveColor, DECK_THEMES } from '../core/model.js';
import { themeForDoc } from '../core/deckThemes.js';
import {
  getMaster, getLayout, masterOf, layoutName, masterName, slidesUsing, makeMaster, decorFromTheme, INSERT_PH, P_KEYS, R_KEYS,
  FOOTER_TYPES, phClass, defaultTextStyles, applyLayout, backgroundOf, applySlideFooters,
} from '../core/masters.js';
import { renderScaled } from '../render/render.js';
import { fillCss } from '../render/fill.js';
import { icon } from './uiIcons.js';
import { openDialog, promptBox, confirmBox, toast } from './dialogs.js';
import { h, select, numField, check, seg, colorButton, fontSelect } from './controls.js';
import { item } from './commands.js';

const $ = (id) => document.getElementById(id);
const lang = () => getLang();
const form = (...rows) => h('div', { class: 'dlg-form' }, ...rows);
const frow = (label, ...ctl) => h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: label }), h('div', { class: 'dlg-ctl' }, ...ctl));

// ── selection in the master view ──
export const ref = () => store.masterRef || { master: store.doc?.masters?.[0]?.id, layout: null };
export const curMaster = () => getMaster(store.doc, ref().master);
export const curLayout = () => getLayout(curMaster(), ref().layout);
export function selectTarget(masterId, layoutId = null) {
  store.masterRef = { master: masterId, layout: layoutId };
  store._master = null;
  store.selection = [];
  store.emit('slide'); store.emit('selection');
}
/** Entering the view shows the master / layout of the current slide (as PowerPoint does). */
export function enterMasterView() {
  const s = store.doc?.slides.find((x) => x.id === store.slideId) || store.doc?.slides[0];
  if (s) store.masterRef = { master: s.master, layout: s.layout };
  store._master = null;
}

// ── left panel: masters with their layouts ──
const thumbCache = new Map();
function thumbOf(slide, width, keyExtra) {
  const key = `${width}|${keyExtra}|${JSON.stringify(slide.elements)}|${JSON.stringify(slide.background)}|${store.doc.size.w}x${store.doc.size.h}`;
  const hit = thumbCache.get(`${slide.id}@${width}`);
  if (hit && hit.key === key) return hit.node;
  const node = renderScaled(slide, store.doc, width, { mode: 'thumb', mediaUrl: (id) => store.mediaUrl(id), lang: lang() });
  thumbCache.set(`${slide.id}@${width}`, { key, node });
  return node;
}
const pseudo = (m, l) => ({ id: l ? `__layout_${m.id}_${l.id}` : `__master_${m.id}`, isMaster: true, isLayout: !!l, masterId: m.id, layoutId: l?.id || null, elements: (l || m).elements, background: (l || m).background ?? null, hideMaster: !!l?.hideMasterShapes, animations: [], comments: [] });

function usedTip(m, l) {
  const nums = slidesUsing(store.doc, m.id, l?.id ?? null).map((s) => store.doc.slides.indexOf(s) + 1);
  const name = l ? layoutName(l, lang()) : masterName(store.doc, m, lang());
  if (!nums.length) return `${name}: ${t('ms.unused')}`;
  return `${name}: ${t('ms.usedBy', { list: nums.length > 12 ? `${nums.slice(0, 12).join(', ')}…` : nums.join(', ') })}`;
}

export function renderMasterTree(box, width) {
  const d = store.doc;
  const frag = document.createDocumentFragment();
  const r = ref();
  d.masters.forEach((m, mi) => {
    const mrow = h('div', { class: `thumb-row ms-row ms-master${r.master === m.id && !r.layout ? ' current' : ''}`, 'data-ms': m.id, title: usedTip(m, null) },
      h('div', { class: 'thumb-num', html: `${mi + 1}${m.preserve ? `<span class="ms-pin" title="${escapeHtml(t('ms.preserve'))}">${icon('msPreserve')}</span>` : ''}` }),
      h('div', { class: 'thumb-box' }, thumbOf(pseudo(m), width, `${m.id}|${JSON.stringify(m.theme)}|${d.theme.id}`)));
    frag.appendChild(mrow);
    for (const l of m.layouts) {
      const used = slidesUsing(d, m.id, l.id).length;
      const lrow = h('div', { class: `thumb-row ms-row ms-layout${r.master === m.id && r.layout === l.id ? ' current' : ''}${used ? '' : ' ms-unused'}`, 'data-ms': m.id, 'data-ml': l.id, title: usedTip(m, l) },
        h('div', { class: 'thumb-num', html: used ? `<span class="ms-used">${used}</span>` : '' }),
        h('div', { class: 'thumb-box' }, thumbOf(pseudo(m, l), Math.max(60, Math.round(width * 0.8)), `${m.id}|${JSON.stringify(m.elements)}|${JSON.stringify(m.background)}|${JSON.stringify(m.theme)}|${d.theme.id}`)));
      frag.appendChild(lrow);
    }
  });
  box.replaceChildren(frag);
  box.querySelector('.thumb-row.current')?.scrollIntoView({ block: 'nearest' });
}

/** Clicks / context menu on the tree (installed once on #slides-list, capture phase). */
export function initMasterTree() {
  const box = $('slides-list');
  if (!box || box.dataset.msInit) return;
  box.dataset.msInit = '1';
  box.addEventListener('click', (e) => {
    const row = e.target.closest('.ms-row');
    if (!row) return;
    e.stopPropagation();
    selectTarget(row.dataset.ms, row.dataset.ml || null);
  }, true);
  box.addEventListener('dblclick', (e) => { const row = e.target.closest('.ms-row'); if (row) { e.stopPropagation(); renameTarget(); } }, true);
  box.addEventListener('contextmenu', (e) => {
    const row = e.target.closest('.ms-row');
    if (!store.editingMaster) return;
    e.preventDefault(); e.stopPropagation();
    if (row) selectTarget(row.dataset.ms, row.dataset.ml || null);
    ContextMenu.show(e.clientX, e.clientY, treeMenu());
  }, true);
  box.addEventListener('keydown', (e) => {
    if (!store.editingMaster) return;
    const rows = [...box.querySelectorAll('.ms-row')];
    const i = rows.findIndex((r) => r.classList.contains('current'));
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); const n = rows[i + (e.key === 'ArrowDown' ? 1 : -1)]; if (n) selectTarget(n.dataset.ms, n.dataset.ml || null); }
    else if (e.key === 'Delete') { e.preventDefault(); e.stopPropagation(); deleteTarget(); }
    else if (['Enter', 'Backspace', 'Home', 'End', 'PageDown', 'PageUp'].includes(e.key) || ((e.ctrlKey || e.metaKey) && /^[ac]$/i.test(e.key))) e.stopPropagation();
  }, true);
  box.addEventListener('dragstart', (e) => { if (store.editingMaster) e.preventDefault(); }, true);
}
function treeMenu() {
  const it = (id) => item(id);
  return [it('masterInsert'), it('layoutInsert'), it('masterDuplicate'), it('masterDelete'), it('masterRename'), it('masterPreserve'), { separator: true }, it('masterDeleteUnused'), { separator: true }, it('masterTextStyles'), it('masterBackground'), { separator: true }, it('masterClose')];
}

// ── the Slide Master bar ──
export function renderMasterBar() {
  let bar = $('master-bar');
  const show = !!store.doc && store.editingMaster;
  if (!show) { if (bar) bar.hidden = true; return; }
  if (!bar) {
    bar = h('div', { id: 'master-bar', class: 'master-bar', role: 'toolbar' });
    const center = $('center');
    center.insertBefore(bar, $('editor-area'));
  }
  bar.hidden = false;
  const l = curLayout();
  const m = curMaster();
  const btn = (id, label, ic, on, { checked = null, disabled = false, title } = {}) => {
    const b = h('button', { type: 'button', class: `mb-btn${checked ? ' on' : ''}`, 'data-ms-cmd': id, title: title || label, html: `${icon(ic)}<span>${escapeHtml(label)}</span>` });
    if (checked !== null) b.setAttribute('aria-pressed', String(!!checked));
    if (disabled) b.disabled = true;
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', (e) => { e.stopPropagation(); on(e, b); });   // a drop-down must not be closed by its own click
    return b;
  };
  const chk = (id, label, value, on, disabled = false) => {
    const inp = h('input', { type: 'checkbox', 'data-ms-cmd': id });
    inp.checked = !!value; inp.disabled = disabled;
    inp.addEventListener('change', () => on(inp.checked));
    return h('label', { class: `mb-check${disabled ? ' disabled' : ''}`, title: label }, inp, h('span', { text: label }));
  };
  const menuAt = (b, items) => { const r = b.getBoundingClientRect(); ContextMenu.show(r.left, r.bottom + 2, items); };
  const used = l ? slidesUsing(store.doc, m.id, l.id).length : slidesUsing(store.doc, m.id).length;
  const canDelete = l ? !used : store.doc.masters.length > 1 && !used;
  const sep = () => h('span', { class: 'mb-sep' });
  bar.replaceChildren(
    h('span', { class: 'mb-title', html: `${icon('master')}<span>${escapeHtml(t('ms.title'))}</span>` }),
    btn('masterInsert', t('cmd.masterInsert'), 'msInsertMaster', () => insertMaster()),
    btn('layoutInsert', t('cmd.layoutInsert'), 'msInsertLayout', () => insertLayout()),
    btn('masterDelete', t('cmd.masterDelete'), 'trash', () => deleteTarget(), { disabled: !canDelete, title: canDelete ? t('cmd.masterDelete') : t('ms.cantDelete') }),
    btn('masterRename', t('cmd.masterRename'), 'msRename', () => renameTarget()),
    btn('masterPreserve', t('cmd.masterPreserve'), 'msPreserve', () => togglePreserve(), { checked: (l || m).preserve }),
    sep(),
    btn('phInsert', t('cmd.phInsert'), 'msPlaceholder', (e, b) => menuAt(b, placeholderMenu()), { disabled: !l, title: l ? t('cmd.phInsert') : t('ms.phOnLayout') }),
    chk('layoutTitle', t('ms.titleCheck'), l ? l.showTitle : true, (v) => setLayoutTitle(v), !l),
    chk('layoutFooters', t('ms.footersCheck'), l ? l.showFooters : true, (v) => setLayoutFooters(v), !l),
    sep(),
    btn('masterTextStyles', t('cmd.masterTextStyles'), 'msTextStyles', () => textStylesDialog()),
    btn('masterTheme', t('cmd.masterTheme'), 'theme', (e, b) => menuAt(b, masterThemeMenu())),
    btn('masterBackground', t('cmd.masterBackground'), 'background', () => import('./insertDialogs.js').then((x) => x.backgroundDialog())),
    chk('masterHideBg', t('ms.hideBg'), l ? l.hideMasterShapes : false, (v) => setHideBg(v), !l),
    sep(),
    btn('masterClose', t('cmd.closeMaster'), 'msClose', () => closeMasterView(), { title: t('cmd.closeMaster') }),
  );
}

export function closeMasterView() { if (store.editingMaster) import('./ui.js').then((m) => m.ui.toggleMaster()); }

// ── operations ──
const change = (label, fn) => store.change(label, fn);
export function insertMaster() {
  let id;
  change(t('cmd.masterInsert'), (d) => {
    const m = makeMaster(d.size, { decor: [], name: null });
    m.preserve = true;   // a master inserted by hand is kept even while no slide uses it (as in PowerPoint)
    d.masters.push(m);
    id = m.id;
  });
  selectTarget(id, null);
}
export function insertLayout() {
  let lid;
  const mid = ref().master;
  change(t('cmd.layoutInsert'), (d) => {
    const m = getMaster(d, mid);
    const els = [];
    const mt = m.elements.find((e) => e.placeholder && phClass(e.phType) === 'title');
    if (mt) els.push(phCopy(mt));
    for (const f of m.elements.filter((e) => FOOTER_TYPES.includes(e.phType))) els.push(phCopy(f));
    const l = { id: uid('l'), name: t('ms.customLayout'), type: 'cust', background: null, elements: els, hideMasterShapes: false, showTitle: !!mt, showFooters: true, preserve: false };
    const at = m.layouts.findIndex((x) => x.id === ref().layout);
    m.layouts.splice(at >= 0 ? at + 1 : m.layouts.length, 0, l);
    lid = l.id;
  });
  selectTarget(mid, lid);
}
/** A layout placeholder copied from the master's (title, footers). */
function phCopy(e) { const c = deepClone(e); c.id = uid('e'); delete c.phSync; if (c.text) for (const p of c.text.paragraphs) for (const r of p.runs) r.text = ''; return c; }

export function duplicateTarget() {
  const r = ref();
  let sel;
  change(t('cmd.masterDuplicate'), (d) => {
    const m = getMaster(d, r.master);
    if (r.layout) {
      const l = getLayout(m, r.layout);
      const c = deepClone(l);
      c.id = uid('l'); c.name = `${layoutName(l, lang())} 2`; c.preserve = false;
      walkElements(c.elements, (e) => { e.id = uid('e'); });
      m.layouts.splice(m.layouts.indexOf(l) + 1, 0, c);
      sel = [m.id, c.id];
    } else {
      const c = deepClone(m);
      c.id = uid('m'); c.name = `${masterName(d, m, lang())} 2`; c.preserve = true;
      walkElements(c.elements, (e) => { e.id = uid('e'); });
      for (const l of c.layouts) walkElements(l.elements, (e) => { e.id = uid('e'); });
      d.masters.splice(d.masters.indexOf(m) + 1, 0, c);
      sel = [c.id, null];
    }
  });
  selectTarget(...sel);
}
export async function deleteTarget() {
  const r = ref();
  const d = store.doc;
  const m = getMaster(d, r.master);
  if (r.layout) {
    if (slidesUsing(d, m.id, r.layout).length) { toast(t('ms.layoutInUse'), { kind: 'warn' }); return; }
    if (m.layouts.length <= 1) { toast(t('ms.lastLayout'), { kind: 'warn' }); return; }
    const i = m.layouts.findIndex((l) => l.id === r.layout);
    change(t('cmd.masterDelete'), (dd) => { const mm = getMaster(dd, m.id); mm.layouts = mm.layouts.filter((l) => l.id !== r.layout); });
    const next = m.layouts[Math.min(i, m.layouts.length - 1)];
    selectTarget(m.id, next?.id || null);
    return;
  }
  if (d.masters.length <= 1) { toast(t('ms.lastMaster'), { kind: 'warn' }); return; }
  if (slidesUsing(d, m.id).length) { toast(t('ms.masterInUse'), { kind: 'warn' }); return; }
  if (!(await confirmBox(t('ms.deleteMasterQ', { name: masterName(d, m, lang()) }), { title: t('cmd.masterDelete') }))) return;
  change(t('cmd.masterDelete'), (dd) => { dd.masters = dd.masters.filter((x) => x.id !== m.id); });
  selectTarget(store.doc.masters[0].id, null);
}
/** Deletes the layouts no slide uses (preserved ones stay) and unused, unpreserved masters. */
export function deleteUnused() {
  let n = 0;
  change(t('cmd.masterDeleteUnused'), (d) => {
    for (const m of d.masters) {
      const keep = m.layouts.filter((l) => l.preserve || slidesUsing(d, m.id, l.id).length);
      n += m.layouts.length - keep.length;
      m.layouts = keep.length ? keep : m.layouts.slice(0, 1);
    }
    const ms = d.masters.filter((m, i) => i === 0 || m.preserve || slidesUsing(d, m.id).length);
    n += d.masters.length - ms.length;
    d.masters = ms;
  });
  toast(t('ms.deletedUnused', { n }));
  selectTarget(getMaster(store.doc, ref().master).id, getLayout(curMaster(), ref().layout)?.id || null);
}
export async function renameTarget() {
  const r = ref();
  const d = store.doc;
  const m = getMaster(d, r.master);
  const l = getLayout(m, r.layout);
  const cur = l ? layoutName(l, lang()) : masterName(d, m, lang());
  const v = await promptBox(t(l ? 'ms.layoutName' : 'ms.masterName'), cur, { title: t('cmd.masterRename'), icon: 'msRename' });
  if (v == null || !v.trim() || v === cur) return;
  change(t('cmd.masterRename'), (dd) => { const mm = getMaster(dd, m.id); const ll = getLayout(mm, r.layout); (ll || mm).name = v.trim(); });
}
export function togglePreserve() {
  const r = ref();
  change(t('cmd.masterPreserve'), (d) => { const m = getMaster(d, r.master); const l = getLayout(m, r.layout); const o = l || m; o.preserve = !o.preserve; });
}
export function setLayoutTitle(on) {
  const r = ref();
  if (!r.layout) return;
  change(t('ms.titleCheck'), (d) => {
    const m = getMaster(d, r.master);
    const l = getLayout(m, r.layout);
    l.showTitle = on;
    l.elements = l.elements.filter((e) => !(e.placeholder && phClass(e.phType) === 'title'));
    if (on) { const mt = m.elements.find((e) => e.placeholder && phClass(e.phType) === 'title'); if (mt) l.elements.unshift(phCopy(mt)); }
  });
}
export function setLayoutFooters(on) {
  const r = ref();
  if (!r.layout) return;
  change(t('ms.footersCheck'), (d) => {
    const m = getMaster(d, r.master);
    const l = getLayout(m, r.layout);
    l.showFooters = on;
    l.elements = l.elements.filter((e) => !FOOTER_TYPES.includes(e.phType));
    if (on) for (const f of m.elements.filter((e) => FOOTER_TYPES.includes(e.phType))) l.elements.push(phCopy(f));
  });
}
export function setHideBg(on) {
  const r = ref();
  if (!r.layout) return;
  change(t('ms.hideBg'), (d) => { getLayout(getMaster(d, r.master), r.layout).hideMasterShapes = on; });
}

/** Insert Placeholder (layouts only): a new placeholder of the type in the middle of the layout; select it. */
export function insertPlaceholder(kind) {
  const r = ref();
  if (!r.layout) { toast(t('ms.phOnLayout'), { kind: 'warn' }); return null; }
  let made;
  change(t('cmd.phInsert'), (d) => {
    const m = getMaster(d, r.master);
    const l = getLayout(m, r.layout);
    const W = d.size.w, H = d.size.h;
    const box = { x: Math.round(W * 0.3), y: Math.round(H * 0.3), w: Math.round(W * 0.4), h: Math.round(H * 0.4) };
    const idx = Math.max(12, ...l.elements.map((e) => e.phIdx || 0)) + 1;
    const vert = kind === 'objVert' || kind === 'bodyVert';
    const phType = vert ? kind.replace('Vert', '') : kind;
    const key = `ph${idx}`;
    const def = INSERT_PH.find((x) => x.id === kind);
    const name = `${L(def)} ${t('ms.placeholder')} ${idx}`;
    if (phType === 'pic') made = makeElement('image', { ...box, placeholder: key, phType, phIdx: idx, name });
    else {
      const ts = m.textStyles || defaultTextStyles(H);
      const levels = phType === 'obj' || phType === 'body' ? ts.body.slice(0, 5) : [ts.body[0]];
      const paras = levels.map((Lv, i) => {
        const p = paragraph('', { level: i });
        for (const k of P_KEYS) if (Lv[k] !== undefined) p[k] = deepClone(Lv[k]);
        for (const k of R_KEYS) if (Lv[k] !== undefined) p.runs[0][k] = deepClone(Lv[k]);
        if (!(phType === 'obj' || phType === 'body')) { p.bullet = null; p.align = 'center'; }
        return p;
      });
      made = makeElement('text', { ...box, placeholder: key, phType, phIdx: idx, name, text: textBody(paras, { autofit: 'shrink', vAlign: phType === 'obj' || phType === 'body' ? 'top' : 'middle', ...(vert ? { dir: 'vert' } : {}) }) });
    }
    l.elements.push(made);
  });
  if (made) store.select([made.id]);
  return made;
}
export function placeholderMenu() {
  return INSERT_PH.map((p) => ({ label: L(p), icon: icon(PH_ICON[p.id] || 'msPlaceholder'), action: () => insertPlaceholder(p.id) }));
}
const PH_ICON = { obj: 'msPhContent', objVert: 'msPhContent', body: 'msPhText', bodyVert: 'msPhText', pic: 'image', chart: 'chart', tbl: 'table', dgm: 'smartart', media: 'video', clipArt: 'msPhOnline' };

/** Theme of the selected master: the first master's is the document theme. */
export function masterThemeMenu() {
  const m = curMaster();
  const cur = (m.theme || store.doc.theme).id;
  return DECK_THEMES.map((th) => ({ label: L(th), icon: `<svg viewBox="0 0 24 24"><rect x="1" y="4" width="22" height="16" rx="2" fill="${th.colors.bg}" stroke="#8888"/><rect x="4" y="8" width="11" height="2.5" fill="${th.colors.title}"/><rect x="4" y="13" width="4" height="3" fill="${th.colors.accent1}"/><rect x="9" y="13" width="4" height="3" fill="${th.colors.accent2}"/></svg>`, checked: cur === th.id, action: () => setMasterTheme(th.id) }));
}
export function setMasterTheme(themeId) {
  const mid = ref().master;
  change(t('cmd.masterTheme'), (d) => {
    const m = getMaster(d, mid);
    if (d.masters[0] === m) { d.theme = themeForDoc(themeId); m.theme = null; } else m.theme = themeForDoc(themeId);
    // the theme's decoration replaces the master's old decoration (other shapes stay)
    m.elements = [...decorFromTheme(themeId, d.size), ...m.elements.filter((e) => !(e.name === 'Decoration' && e.locked && !e.placeholder))];
  });
  thumbCache.clear();
  store.emit('slide');
}

// ── master text styles ──
const LEVEL_OPTS = () => [{ value: 'title', label: t('ms.tsTitle') }, ...Array.from({ length: 9 }, (_, i) => ({ value: String(i), label: t('ms.tsLevel', { n: i + 1 }) }))];
export async function textStylesDialog() {
  const mid = ref().master;
  const { listFonts } = await import('../io/platform.js');
  const fonts = await listFonts().catch(() => []);
  let level = 'title';
  const work = deepClone(getMaster(store.doc, mid).textStyles);
  const cur = () => (level === 'title' ? work.title : work.body[Number(level)]);
  const host = h('div');
  const preview = h('div', { class: 'ms-ts-preview' });
  const drawPreview = () => {
    const th = getMaster(store.doc, mid).theme || store.doc.theme;
    preview.replaceChildren(...[work.title, ...work.body.slice(0, 5)].map((Lv, i) => {
      const fam = !Lv.font ? th.fonts.body : Lv.font === 'theme:heading' ? th.fonts.heading : Lv.font === 'theme:body' ? th.fonts.body : Lv.font;
      const bullet = i > 0 && Lv.bullet ? (Lv.bullet.type === 'num' ? '1. ' : `${Lv.bullet.char || '•'} `) : '';
      return h('div', { style: `font-family:${fam};font-size:${Math.max(8, Math.min(22, (Lv.size || 18) * 0.55))}pt;color:${resolveColor(Lv.color || 'theme:text', th)};font-weight:${Lv.b ? 700 : 400};font-style:${Lv.i ? 'italic' : 'normal'};text-align:${Lv.align || 'left'};padding-left:${i > 0 ? (i - 1) * 14 : 0}px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis`, text: `${bullet}${i === 0 ? t('ms.tsTitle') : t('ms.tsLevel', { n: i })}` });
    }));
    preview.style.background = fillCss(backgroundOf(store.doc, { master: mid, layout: null, background: null }), th);
  };
  const draw = () => {
    const Lv = cur();
    const set = (k, v) => { if (v === null || v === undefined || v === '') delete Lv[k]; else Lv[k] = v; drawPreview(); };
    const bulletKind = !Lv.bullet ? 'none' : Lv.bullet.type === 'num' ? 'num' : 'char';
    host.replaceChildren(form(
      frow(t('ms.tsLevelPick'), select(LEVEL_OPTS(), level, (v) => { level = v; draw(); })),
      frow(t('i.font'), fontSelect(Lv.font || '', fonts, (v) => set('font', v))),
      frow(t('i.size'), numField(Lv.size, { min: 4, max: 400, step: 1, unit: 'pt', onChange: (v) => set('size', v) })),
      frow(t('i.color'), colorButton(Lv.color || 'theme:text', (v) => set('color', v), { allowNone: false })),
      frow('', h('div', { style: 'display:flex;gap:12px' }, check(t('cmd.bold'), !!Lv.b, (v) => set('b', v)), check(t('cmd.italic'), !!Lv.i, (v) => set('i', v)))),
      frow(t('ms.tsAlign'), seg([{ value: 'left', icon: 'tAlignL', title: t('cmd.alignTextL') }, { value: 'center', icon: 'tAlignC', title: t('cmd.alignTextC') }, { value: 'right', icon: 'tAlignR', title: t('cmd.alignTextR') }, { value: 'justify', icon: 'tAlignJ', title: t('cmd.alignTextJ') }], Lv.align || 'left', (v) => set('align', v))),
      frow(t('ms.tsBullet'), h('div', { style: 'display:flex;gap:6px;align-items:center' },
        select([{ value: 'none', label: t('i.none') }, { value: 'char', label: t('cmd.bullets') }, { value: 'num', label: t('cmd.numbering') }], bulletKind, (v) => { set('bullet', v === 'none' ? null : v === 'num' ? { type: 'num', style: '1.', start: 1 } : { type: 'char', char: '•' }); if (v === 'none') Lv.bullet = null; draw(); }),
        bulletKind === 'char' ? h('input', { type: 'text', value: Lv.bullet.char || '•', maxlength: 2, style: 'width:42px;text-align:center', onchange: (e) => { Lv.bullet = { type: 'char', char: e.target.value || '•' }; drawPreview(); } }) : null)),
      frow(t('ms.tsLine'), numField(Lv.lineHeight ?? 1.15, { min: 0.5, max: 5, step: 0.05, decimals: 2, onChange: (v) => set('lineHeight', v) })),
      frow(t('ms.tsBefore'), numField(Lv.spaceBefore ?? 0, { min: 0, max: 200, step: 1, unit: 'pt', onChange: (v) => set('spaceBefore', v) })),
      frow(t('ms.tsAfter'), numField(Lv.spaceAfter ?? 0, { min: 0, max: 200, step: 1, unit: 'pt', onChange: (v) => set('spaceAfter', v) })),
      frow(t('ms.tsIndent'), numField(Lv.marL, { min: 0, max: 600, step: 6, unit: 'px', onChange: (v) => set('marL', v) })),
      frow(t('ms.tsHanging'), numField(Lv.indent, { min: -300, max: 300, step: 6, unit: 'px', onChange: (v) => set('indent', v) })),
    ), h('div', { class: 'dlg-hint', style: 'margin:8px 0 4px', text: t('ms.tsPreview') }), preview);
    drawPreview();
  };
  draw();
  openDialog({ id: 'mastertextstyles', title: t('cmd.masterTextStyles'), icon: 'msTextStyles', size: 'm', body: host, buttons: [
    { label: t('ms.tsReset'), left: true, icon: 'refresh', action: () => { Object.assign(work, defaultTextStyles(store.doc.size.h)); draw(); return false; } },
    { label: t('btn.cancel'), value: null },
    { label: t('btn.ok'), primary: true, action: () => { change(t('cmd.masterTextStyles'), (d) => { getMaster(d, mid).textStyles = deepClone(work); }); } },
  ] });
}

// ── layout pickers: New Slide / Layout menus, inspector gallery ──
/** A small schematic of a layout (menus: an SVG string, also in the desktop menu window). */
export function layoutSvg(doc, m, l) {
  const W = doc.size.w, H = doc.size.h;
  const th = m.theme || doc.theme;
  const fill = backgroundOf(doc, { master: m.id, layout: l.id, background: null });
  const bg = fill?.type === 'solid' ? resolveColor(fill.color, th) : fill?.type === 'gradient' ? resolveColor(fill.stops?.[0]?.color, th) : th.colors.bg;
  const shapes = [...(l.hideMasterShapes ? [] : m.elements.filter((e) => !e.placeholder)), ...l.elements.filter((e) => !e.placeholder)]
    .map((e) => `<rect x="${e.x}" y="${e.y}" width="${Math.max(2, e.w)}" height="${Math.max(2, e.h)}" fill="${e.fill?.type === 'solid' ? resolveColor(e.fill.color, th) : resolveColor('theme:accent1', th)}" opacity=".8"/>`).join('');
  const phs = l.elements.filter((e) => e.placeholder && !FOOTER_TYPES.includes(e.phType)).map((e) => {
    const title = phClass(e.phType) === 'title';
    return `<rect x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" rx="${H * 0.01}" fill="${title ? '#3b82f6' : '#cbd5e1'}" fill-opacity="${title ? 0.9 : 0.75}" stroke="#64748b" stroke-width="${H * 0.006}"/>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet"><rect x="0" y="0" width="${W}" height="${H}" fill="${bg}" stroke="#64748b" stroke-width="${H * 0.012}"/>${shapes}${phs}</svg>`;
}
/** Menu items: the layouts of the current slide's master (all masters as sub-menus when there are several). */
export function layoutMenuItems(onPick, { slide = store.slide } = {}) {
  const d = store.doc;
  if (!d?.masters) return [];
  const cur = slide && !slide.isMaster ? slide : d.slides.find((s) => s.id === store.slideId);
  const items = (m) => m.layouts.map((l) => ({ label: layoutName(l, lang()), icon: layoutSvg(d, m, l), checked: cur?.master === m.id && cur?.layout === l.id, action: () => onPick(l.id, m.id) }));
  if (d.masters.length === 1) return items(d.masters[0]);
  const mine = masterOf(d, cur);
  return [...items(mine), { separator: true }, ...d.masters.filter((m) => m !== mine).map((m) => ({ label: masterName(d, m, lang()), icon: icon('master'), submenu: items(m) }))];
}
/** Inspector: the layouts of the slide's master as thumbnails (others under their master's name). */
export function layoutGallery(slide, onPick) {
  const d = store.doc;
  const wrap = h('div', { class: 'ms-gallery' });
  const masters = [masterOf(d, slide), ...d.masters.filter((m) => m !== masterOf(d, slide))];
  for (const m of masters) {
    if (d.masters.length > 1) wrap.appendChild(h('div', { class: 'ms-gallery-head', text: masterName(d, m, lang()) }));
    const grid = h('div', { class: 'layout-grid' });
    for (const l of m.layouts) {
      const it = h('div', { class: `layout-item${slide.master === m.id && slide.layout === l.id ? ' on' : ''}`, 'data-layout': l.id, 'data-master': m.id, title: layoutName(l, lang()) });
      it.appendChild(h('div', { class: 'ms-lthumb', html: layoutSvg(d, m, l) }));
      it.appendChild(h('span', { text: layoutName(l, lang()) }));
      it.addEventListener('click', () => onPick(l.id, m.id));
      grid.appendChild(it);
    }
    wrap.appendChild(grid);
  }
  return wrap;
}

// ── placeholder content icons on slides (table, chart, SmartArt, picture, online image, media, icon) ──
function fitInto(e, box) {
  const k = Math.min(box.w / Math.max(1, e.w), box.h / Math.max(1, e.h));
  const keep = e.type === 'table' || e.type === 'chart' ? null : k;
  const nw = keep ? e.w * k : box.w, nh = keep ? e.h * k : box.h;
  const nx = box.x + (box.w - nw) / 2, ny = box.y + (box.h - nh) / 2;
  const sx = nw / Math.max(1, e.w), sy = nh / Math.max(1, e.h);
  const ox = e.x, oy = e.y;
  walkElements([e], (c) => { if (c === e) return; c.x = nx + (c.x - ox) * sx; c.y = ny + (c.y - oy) * sy; c.w *= sx; c.h *= sy; });
  if (e.type === 'table') { e.cols = e.cols.map((c) => c * sx); for (const r of e.rows) r.h *= sy; }
  Object.assign(e, { x: Math.round(nx), y: Math.round(ny), w: Math.round(nw), h: Math.round(nh) });
}
/** Replace an empty placeholder by an object made in it; the object takes its place in the z-order. */
function replacePh(phId, el, label) {
  store.change(label, () => {
    const s = store.slide;
    const i = s.elements.findIndex((e) => e.id === phId);
    if (i < 0) { s.elements.push(el); return; }
    const ph = s.elements[i];
    fitInto(el, ph);
    s.elements.splice(i, 1, el);
  });
  store.select([el.id]);
}
/** After a dialog inserts an object, move it into the placeholder (the placeholder goes away). */
function adoptNext(phId, label) {
  const before = new Set(store.slide.elements.map((e) => e.id));
  const slideId = store.slideId;
  let off = null;
  const timer = setTimeout(() => off?.(), 120000);
  off = store.on('change', () => {
    if (store.slideId !== slideId) return;
    const added = store.slide.elements.find((e) => !before.has(e.id) && e.id !== phId);
    if (!added) return;
    off(); clearTimeout(timer);
    setTimeout(() => {
      store.change(label, () => {
        const s = store.slide;
        const i = s.elements.findIndex((e) => e.id === phId);
        const j = s.elements.findIndex((e) => e.id === added.id);
        if (i < 0 || j < 0) return;
        const ph = s.elements[i];
        const el = s.elements[j];
        fitInto(el, ph);
        s.elements.splice(j, 1);
        s.elements.splice(s.elements.findIndex((e) => e.id === phId), 1, el);
      });
      store.select([added.id]);
    }, 0);
  });
}
export async function placeholderAction(phId, act) {
  const ph = store.slide?.elements.find((e) => e.id === phId);
  if (!ph) return;
  const label = t('cmd.phFill');
  if (act === 'tbl') { const el = makeElement('table', { x: ph.x, y: ph.y, w: ph.w, h: Math.min(ph.h, 40 * 4), ...makeTable(4, 3, ph.w, Math.min(ph.h, 160)), name: t('cmd.table') }); replacePh(phId, el, label); return; }
  if (act === 'chart') { const { sampleChart } = await import('../render/charts.js'); const el = makeElement('chart', { x: ph.x, y: ph.y, w: ph.w, h: ph.h, chart: sampleChart('column'), name: t('cmd.chart') }); replacePh(phId, el, label); return; }
  adoptNext(phId, label);
  if (act === 'dgm') return (await import('./insertDialogs.js')).smartArtDialog();
  if (act === 'pic') return (await import('../io/files.js')).insertImageDialog();
  if (act === 'media') return (await import('../io/files.js')).insertMediaDialog('video');
  if (act === 'icon') return (await import('./insertDialogs.js')).iconDialog();
  if (act === 'clipArt') { const c = await import('./commands.js'); return c.COMMANDS.onlinePictures.when() ? c.run('onlinePictures') : c.run('imageLibrary'); }   // package online: Online Pictures (else the image library)
}
export function initPlaceholderIcons() {
  const host = $('canvas-scroll');
  if (!host || host.dataset.phInit) return;
  host.dataset.phInit = '1';
  host.addEventListener('pointerdown', (e) => {
    const b = e.target.closest?.('[data-ph-act]');
    if (!b) return;
    e.preventDefault(); e.stopPropagation();
    placeholderAction(b.dataset.phEl, b.dataset.phAct);
  }, true);
}

// ── Header & Footer (slides; notes and handouts) ──
export function headerFooterDialog() {
  const d = store.doc;
  const hf = deepClone(d.headerFooter);
  let tab = 'slide';
  const host = h('div');
  const draw = () => {
    const n = hf.notes;
    const dateRows = (o) => [
      frow('', check(t('hf.date'), o.date, (v) => { o.date = v; draw(); })),
      o.date ? frow('', seg([{ value: 'auto', label: t('hf.auto') }, { value: 'fixed', label: t('hf.fixed') }], o.dateMode, (v) => { o.dateMode = v; draw(); })) : null,
      o.date && o.dateMode === 'fixed' ? frow(t('hf.fixed'), h('input', { type: 'text', value: o.dateText || '', oninput: (e) => { o.dateText = e.target.value; } })) : null,
      o.date && o.dateMode !== 'fixed' ? frow(t('dt.format'), dateFormatPicker(o)) : null,   // package textmore: Date & Time format and language
    ];
    host.replaceChildren(seg([{ value: 'slide', label: t('hf.tabSlide') }, { value: 'notes', label: t('hf.tabNotes') }], tab, (v) => { tab = v; draw(); }),
      tab === 'slide' ? form(
        ...dateRows(hf),
        frow('', check(t('hf.slideNumber'), hf.slideNumber, (v) => { hf.slideNumber = v; })),
        frow('', check(t('hf.footer'), hf.footer, (v) => { hf.footer = v; draw(); })),
        hf.footer ? frow(t('hf.footer'), h('input', { type: 'text', value: hf.footerText || '', 'data-hf': 'footerText', oninput: (e) => { hf.footerText = e.target.value; } })) : null,
        frow('', check(t('hf.noTitle'), hf.noTitle, (v) => { hf.noTitle = v; })),
      ) : form(
        ...dateRows(n),
        frow('', check(t('hf.header'), n.header, (v) => { n.header = v; draw(); })),
        n.header ? frow(t('hf.header'), h('input', { type: 'text', value: n.headerText || '', oninput: (e) => { n.headerText = e.target.value; } })) : null,
        frow('', check(t('hf.pageNumber'), n.number, (v) => { n.number = v; })),
        frow('', check(t('hf.footer'), n.footer, (v) => { n.footer = v; draw(); })),
        n.footer ? frow(t('hf.footer'), h('input', { type: 'text', value: n.footerText || '', oninput: (e) => { n.footerText = e.target.value; } })) : null,
      ));
  };
  draw();
  const apply = (all) => {
    store.change(t('cmd.headerFooter'), (doc) => {
      doc.headerFooter = deepClone(hf);
      const cur = store.editingMaster ? [] : (all ? doc.slides.map((s) => s.id) : store.slideSelection);
      if (tab === 'slide' || all) applySlideFooters(doc, all ? doc.slides.map((s) => s.id) : cur, hf);
    });
  };
  openDialog({ id: 'headerfooter', title: t('cmd.headerFooter'), icon: 'msHeaderFooter', size: 'm', body: host, buttons: [
    { label: t('btn.cancel'), value: null },
    { label: t('hf.apply'), icon: 'check', action: () => apply(false) },
    { label: t('hf.applyAll'), primary: true, icon: 'check', action: () => apply(true) },
  ] });
}

// ── wiring ──
export function initMasterView() {
  initMasterTree();
  initPlaceholderIcons();
  const refresh = () => renderMasterBar();
  store.on('slide', refresh); store.on('change', refresh); store.on('doc', () => { thumbCache.clear(); refresh(); });
  refresh();
  import('./notesMasterView.js').then((m) => m.initPageMasters());
}
