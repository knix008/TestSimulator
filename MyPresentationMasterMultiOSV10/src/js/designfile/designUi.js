// package designfile — the Design tab (menu bar › Design): Themes (all slides / selected slides),
// Variants, Colors, Fonts, Effects, Background Styles, Customize Colors / Fonts, Save Current Theme
// (.thmx), Browse for Themes (.thmx / .potx / .pptx / .spch) and the Slide Size dialog.
// Everything applies to the master of the current slide (the first master's theme is doc.theme).
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t, L, getLang } from '../core/i18n.js';
import { escapeHtml, deepClone, uid } from '../core/util.js';
import { DECK_THEMES, deckTheme, themeForDoc, themeVariants } from '../core/deckThemes.js';
import { SLIDE_SIZES, resizeDoc, walkElements } from '../core/model.js';
import { getMaster, masterOf, makeMaster, decorFromTheme, applyLayout, setPageOrientation, masterElementLists, BUILTIN_TYPE } from '../core/masters.js';
import { icon } from '../editor/uiIcons.js';
import { openDialog, toast, alertBox, promptBox, confirmBox, progressBox } from '../editor/dialogs.js';
import { h, select, numField, seg, check, ibtn } from '../editor/controls.js';
import * as P from '../io/platform.js';
import {
  COLOR_SETS, FONT_SETS, EFFECT_SETS, SLOTS, colorSetById, fontSetById, effectSetById, applyColorSet, applyFontSet, applyEffectSet,
  applyThemeEffectTo, applyBackgroundStyle, backgroundStyleFill, slotsOfTheme, customColorSet, customFontSet, fontNames, colorsFromSet,
} from './themeSets.js';
import { thmxBytes, readThmx, themeFromParsed } from './thmx.js';

const SEP = { separator: true };
const clone = (o) => JSON.parse(JSON.stringify(o));
const fill = (f) => (f?.type === 'gradient' ? `url(#g${f.stops.length})` : (f?.color || '#fff'));

// ── the theme being edited: the current slide's master (doc.theme for the first master) ──
export function currentMaster(d = store.doc) { return d?.masters ? masterOf(d, store.editingMaster ? { master: store.masterRef?.master } : store.slide) : null; }
export function currentTheme(d = store.doc) { const m = currentMaster(d); return (m && m.theme) || d?.theme; }
/** The theme object to change inside store.change (copies doc.theme into a later master first). */
export function editableTheme(d, masterId) {
  if (!d.masters?.length) return d.theme;
  const m = getMaster(d, masterId);
  if (m === d.masters[0] || !m) return d.theme;
  m.theme ||= clone(d.theme);
  return m.theme;
}
const mid = () => currentMaster()?.id || null;
/** Elements of every slide / master that use the theme of master `m` (for the effect styles). */
function elementsUsing(d, masterId) {
  const lists = [];
  const first = !d.masters?.length || getMaster(d, masterId) === d.masters[0];
  for (const s of d.slides) {
    const sm = getMaster(d, s.master);
    if (!d.masters?.length || sm?.id === masterId || (first && !sm?.theme)) lists.push(s.elements);
  }
  const m = getMaster(d, masterId);
  if (m) { lists.push(m.elements); for (const l of m.layouts || []) lists.push(l.elements); }
  return lists;
}
function changeTheme(label, fn) {
  const id = mid();
  store.change(label, (d) => {
    const th = editableTheme(d, id);
    fn(th, d);
    // shape styles / diagram graphics that refer to a theme effect style follow the new effects
    for (const list of elementsUsing(d, id)) walkElements(list, (e) => { if (e.effectRef) applyThemeEffectTo(e, th); });
  });
  store.emit('slide');
}

// ── icons for the galleries ──
export function colorSetSvg(slots) {
  const k = ['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'];
  return `<svg viewBox="0 0 40 16" width="40" height="16"><rect x=".5" y=".5" width="39" height="15" fill="#fff" stroke="#8886"/>${k.map((s, i) => `<rect x="${1 + i * 3.8}" y="1" width="3.8" height="14" fill="${slots[s]}"/>`).join('')}</svg>`;
}
function variantSvg(v) {
  const c = v.colors;
  const bg = v.background?.type === 'gradient' ? `<defs><linearGradient id="vg${c.bg.slice(1)}" x1="0" x2="1" y1="0" y2="1">${v.background.stops.map((s) => `<stop offset="${s.pos}" stop-color="${s.color}"/>`).join('')}</linearGradient></defs><rect x="1" y="3" width="22" height="18" rx="2" fill="url(#vg${c.bg.slice(1)})" stroke="#8888"/>` : `<rect x="1" y="3" width="22" height="18" rx="2" fill="${v.background?.color || c.bg}" stroke="#8888"/>`;
  return `<svg viewBox="0 0 24 24">${bg}<rect x="4" y="7" width="12" height="2.5" fill="${c.title}"/><rect x="4" y="11.5" width="9" height="1.6" fill="${c.text}"/><rect x="4" y="15" width="4" height="3" fill="${c.accent1}"/><rect x="9" y="15" width="4" height="3" fill="${c.accent2}"/><rect x="14" y="15" width="4" height="3" fill="${c.accent3}"/></svg>`;
}
function themeSvg(th) { return variantSvg({ colors: th.colors, background: th.background }); }
function fontSvg(set) { return `<svg viewBox="0 0 24 24"><rect x="1" y="2" width="22" height="20" rx="2" fill="#fff" stroke="#94a3b8"/><text x="4" y="13" font-size="10" font-weight="700" font-family="${escapeHtml(set.latinHeading)}" fill="#1e3a8a">Aa</text><text x="4" y="20" font-size="6" font-family="${escapeHtml(set.latinBody)}" fill="#334155">가나</text></svg>`; }
function effectSvg(set) {
  const s = set.styles[2] || {};
  const sh = s.shadow ? `<rect x="7" y="8" width="13" height="11" rx="2" fill="#0004"/>` : '';
  const gl = s.glow ? '<rect x="3" y="3" width="16" height="14" rx="4" fill="#60a5fa55"/>' : '';
  const bv = s.format3d ? '<rect x="5.5" y="5.5" width="11" height="2" fill="#fff8"/>' : '';
  return `<svg viewBox="0 0 24 24">${gl}${sh}<rect x="5" y="5" width="13" height="11" rx="2" fill="#3b82f6"/>${bv}</svg>`;
}
function bgStyleSvg(th, n) {
  const f = backgroundStyleFill(th, n);
  const id = `bgs${n}`;
  const paint = f.type === 'gradient' ? `url(#${id})` : f.color;
  const defs = f.type === 'gradient' ? (f.kind === 'radial' ? `<defs><radialGradient id="${id}">${f.stops.map((s) => `<stop offset="${s.pos}" stop-color="${s.color}"/>`).join('')}</radialGradient></defs>` : `<defs><linearGradient id="${id}" x1="0" x2="0" y1="0" y2="1">${f.stops.map((s) => `<stop offset="${s.pos}" stop-color="${s.color}"/>`).join('')}</linearGradient></defs>`) : '';
  return `<svg viewBox="0 0 24 24">${defs}<rect x="1" y="4" width="22" height="16" rx="1.5" fill="${paint}" stroke="#8888"/></svg>`;
}
void fill;

// ── gallery menus ──
const customColorSets = () => settings.get('customColorSets') || [];
const customFontSets = () => settings.get('customFontSets') || [];

export function themesMenu() {
  const cur = currentTheme();
  return DECK_THEMES.map((th) => ({ label: L(th), icon: themeSvg(th), checked: cur?.id === th.id, action: () => applyDesign(th.id) }));
}
export function themesSelectedMenu() {
  return DECK_THEMES.map((th) => ({ label: L(th), icon: themeSvg(th), action: () => applyDesignToSelected(th.id) }));
}
export function variantsMenu() {
  const th = currentTheme();
  if (!th) return [];
  const list = variantsOf(th);
  return list.map((v, i) => ({ label: `${t('df.variant')} ${i + 1}`, icon: variantSvg(v), checked: (th.variant || 0) === i, action: () => applyVariant(i) }));
}
export function variantsOf(th) {
  const known = DECK_THEMES.some((x) => x.id === th.id);
  return known ? themeVariants(th.id) : themeVariants({ ...th, colors: th.baseColors || th.colors, background: th.baseBackground || th.background });
}
export function colorsMenu() {
  const th = currentTheme();
  const cur = th?.colorSet;
  const custom = customColorSets();
  const out = [];
  if (custom.length) {
    out.push({ label: t('df.custom'), icon: icon('dfColors'), disabled: true });
    for (const s of custom) out.push({ label: s.en, icon: colorSetSvg(s.slots), checked: cur === s.id, action: () => applyColors(s.id), submenu: undefined,
      remove: { title: t('btn.delete'), action: () => deleteCustomColors(s.id) } });
    out.push(SEP);
  }
  out.push({ columns: [
    { title: L({ ko: '표준', en: 'Standard' }), items: COLOR_SETS.slice(0, 13).map((s) => ({ label: L(s), icon: colorSetSvg(s.slots), checked: cur === s.id, action: () => applyColors(s.id) })) },
    { title: '', items: COLOR_SETS.slice(13).map((s) => ({ label: L(s), icon: colorSetSvg(s.slots), checked: cur === s.id, action: () => applyColors(s.id) })) },
  ] });
  out.push(SEP, { label: t('cmd.dfCustomizeColors'), icon: icon('dfColors'), action: () => customizeColorsDialog() });
  if (custom.length) out.push({ label: t('df.editCustom'), icon: icon('pen'), submenu: custom.map((s) => ({ label: s.en, icon: colorSetSvg(s.slots), action: () => customizeColorsDialog(s.id) })) });
  return out;
}
export function fontsMenu() {
  const th = currentTheme();
  const cur = th?.fontSet;
  const custom = customFontSets();
  const row = (s) => ({ label: `${L(s)}  ·  ${s.latinHeading} / ${s.latinBody}${s.eaHeading ? ` · ${s.eaHeading}` : ''}`, icon: fontSvg(s), checked: cur === s.id, action: () => applyFonts(s.id) });
  const out = [];
  if (custom.length) { for (const s of custom) out.push({ ...row(s), remove: { title: t('btn.delete'), action: () => deleteCustomFonts(s.id) } }); out.push(SEP); }
  out.push({ columns: [{ title: L({ ko: '표준', en: 'Standard' }), items: FONT_SETS.slice(0, 15).map(row) }, { title: '', items: FONT_SETS.slice(15).map(row) }] });
  out.push(SEP, { label: t('cmd.dfCustomizeFonts'), icon: icon('dfFonts'), action: () => customizeFontsDialog() });
  if (custom.length) out.push({ label: t('df.editCustom'), icon: icon('pen'), submenu: custom.map((s) => ({ label: s.en, icon: fontSvg(s), action: () => customizeFontsDialog(s.id) })) });
  return out;
}
export function effectsMenu() {
  const cur = currentTheme()?.effectSet;
  return EFFECT_SETS.map((s) => ({ label: L(s), icon: effectSvg(s), checked: cur === s.id, action: () => applyEffects(s.id) }));
}
export function bgStylesMenu(selected = false) {
  const th = currentTheme();
  if (!th) return [];
  const cols = [0, 1, 2, 3].map((c) => ({ title: '', items: [1, 2, 3].map((r) => { const n = (r - 1) * 4 + c + 1; return { label: `${t('df.style')} ${n}`, icon: bgStyleSvg(th, n), checked: !selected && th.bgStyle === n, action: () => (selected ? applyBgStyleToSelected(n) : applyBgStyle(n)) }; }) }));
  const out = [{ columns: cols }];
  if (!selected) out.push(SEP, { label: t('df.bgApplySelected'), icon: icon('dfBgStyles'), submenu: () => bgStylesMenu(true) }, { label: t('df.bgReset'), icon: icon('refresh'), action: () => applyBgStyle(0) });
  return out;
}

// ── operations ──
export function applyDesign(themeId) {
  const id = mid();
  store.change(t('df.themes'), (d) => {
    if (!d.masters?.length) { d.theme = themeForDoc(themeId); return; }
    const m = getMaster(d, id);
    if (m === d.masters[0]) { d.theme = themeForDoc(themeId); m.theme = null; } else m.theme = themeForDoc(themeId);
    m.elements = [...decorFromTheme(themeId, d.size), ...m.elements.filter((e) => !(e.name === 'Decoration' && e.locked && !e.placeholder))];
    m.background = null;
  });
  store.emit('slide');
}
/** Apply a design to the selected slides only: a new master with that theme (the
 *  "Apply to Selected Slides"); the slides keep their layout types and content. */
export function applyDesignToSelected(themeId, slideIds = store.slideSelection?.length ? store.slideSelection : [store.slideId]) {
  let newId = null;
  store.change(t('df.applySelected'), (d) => {
    if (!d.masters?.length) return;
    const m = makeMaster(d.size, { decor: decorFromTheme(themeId, d.size), theme: themeForDoc(themeId), name: L(deckTheme(themeId)) });
    d.masters.push(m);
    newId = m.id;
    for (const sid of slideIds) {
      const s = d.slides.find((x) => x.id === sid);
      if (!s) continue;
      const oldL = getMaster(d, s.master)?.layouts?.find((l) => l.id === s.layout);
      const type = oldL?.type || BUILTIN_TYPE[s.layout] || 'obj';
      const l = m.layouts.find((x) => x.type === type) || m.layouts.find((x) => x.type === 'obj') || m.layouts[0];
      applyLayout(d, s, m.id, l.id);
    }
  });
  store.emit('slide');
  return newId;
}
export function applyVariant(i) {
  const th0 = currentTheme();
  const v = variantsOf(th0)[i];
  if (!v) return;
  changeTheme(t('df.variants'), (th) => {
    if (th.variant === undefined || th.variant === 0) { th.baseColors ||= clone(th.colors); th.baseBackground ||= clone(th.background); }
    th.colors = { ...th.colors, ...clone(v.colors) };
    th.background = clone(v.background);
    th.variant = i; th.bgStyle = 0; th.colorSet = null;
  });
}
export function applyColors(setId) {
  const set = colorSetById(setId, customColorSets());
  if (!set) return;
  changeTheme(t('df.colors'), (th) => { applyColorSet(th, set); th.colorSetName = set.en; });
}
export function applyFonts(setId) {
  const set = fontSetById(setId, customFontSets());
  if (!set) return;
  changeTheme(t('df.fonts'), (th) => { applyFontSet(th, set); th.fontSetName = set.en; });
}
export function applyEffects(setId) {
  const set = effectSetById(setId);
  if (!set) return;
  changeTheme(t('df.effects'), (th) => applyEffectSet(th, set));
}
export function applyBgStyle(n) { changeTheme(t('df.bgStyles'), (th, d) => { applyBackgroundStyle(th, n); const m = getMaster(d, mid()); if (m) m.background = null; }); }
export function applyBgStyleToSelected(n, slideIds = store.slideSelection?.length ? store.slideSelection : [store.slideId]) {
  const th = currentTheme();
  const f = backgroundStyleFill(th, n);
  store.change(t('df.bgStyles'), (d) => { for (const id of slideIds) { const s = d.slides.find((x) => x.id === id); if (s) s.background = clone(f); } });
  store.emit('slide');
}
function deleteCustomColors(id) { settings.set('customColorSets', customColorSets().filter((s) => s.id !== id)); toast(t('df.deleted'), { kind: 'ok' }); }
function deleteCustomFonts(id) { settings.set('customFontSets', customFontSets().filter((s) => s.id !== id)); toast(t('df.deleted'), { kind: 'ok' }); }

// ── Customize Colors (12 slots, name, sample, save / rename / delete) ──
const form = (...rows) => h('div', { class: 'dlg-form' }, ...rows);
const frow = (label, ...ctl) => h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: label }), h('div', { class: 'dlg-ctl' }, ...ctl));
function sampleSvg(s) {
  return `<svg viewBox="0 0 200 92" width="200" height="92"><rect width="96" height="92" fill="${s.lt1}"/><rect x="104" width="96" height="92" fill="${s.dk2}"/>`
    + `<text x="8" y="20" font-size="13" font-weight="700" fill="${s.dk1}">Text</text><text x="112" y="20" font-size="13" font-weight="700" fill="${s.lt1}">Text</text>`
    + ['accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'].map((k, i) => `<rect x="${8 + i * 14}" y="${70 - (i + 2) * 6}" width="11" height="${(i + 2) * 6}" fill="${s[k]}"/><rect x="${112 + i * 14}" y="${70 - (i + 2) * 6}" width="11" height="${(i + 2) * 6}" fill="${s[k]}"/>`).join('')
    + `<text x="8" y="86" font-size="10" fill="${s.hlink}" text-decoration="underline">Hyperlink</text><text x="112" y="86" font-size="10" fill="${s.folHlink}" text-decoration="underline">Hyperlink</text></svg>`;
}
export function customizeColorsDialog(editId = null) {
  const existing = editId ? customColorSets().find((s) => s.id === editId) : null;
  const base = existing ? { ...existing.slots } : slotsOfTheme(currentTheme());
  const st = { slots: { ...base }, name: existing ? existing.en : `${t('df.custom')} ${customColorSets().length + 1}` };
  const preview = h('div', { class: 'df-cc-sample' });
  const paint = () => { preview.innerHTML = sampleSvg(st.slots); };
  const rows = SLOTS.map((s) => {
    const inp = h('input', { type: 'color', value: (st.slots[s.slot] || '#000000').slice(0, 7), 'data-slot': s.slot, class: 'df-slot' });
    inp.addEventListener('input', () => { st.slots[s.slot] = inp.value; paint(); });
    return frow(L(s), inp);
  });
  const name = h('input', { type: 'text', value: st.name, class: 'df-cc-name' });
  name.addEventListener('keydown', (e) => e.stopPropagation());
  paint();
  const body = h('div', { class: 'df-cc' }, h('div', { class: 'df-cc-grid' }, form(...rows), h('div', { class: 'df-cc-side' }, h('div', { class: 'dlg-label', text: t('df.sample') }), preview)), form(frow(t('df.name'), name)));
  const buttons = [];
  if (existing) {
    buttons.push({ label: t('df.rename'), left: true, icon: 'msRename', action: async () => { const n = await promptBox(t('df.name'), name.value); if (n) { name.value = n; } return false; } });
    buttons.push({ label: t('btn.delete'), left: true, icon: 'trash', action: () => { deleteCustomColors(existing.id); return true; } });
  }
  buttons.push({ label: t('df.reset'), left: true, icon: 'refresh', action: () => { st.slots = { ...base }; for (const i of body.querySelectorAll('.df-slot')) i.value = st.slots[i.dataset.slot].slice(0, 7); paint(); return false; } });
  buttons.push({ label: t('btn.cancel'), value: null }, { label: t('btn.save'), primary: true, icon: 'save', action: () => {
    const set = customColorSet(name.value.trim() || st.name, st.slots, existing?.id);
    const list = customColorSets().filter((s) => s.id !== set.id);
    settings.set('customColorSets', [...list, set]);
    applyColors(set.id);
    return set.id;
  } });
  return openDialog({ id: 'df-colors', title: t('cmd.dfCustomizeColors'), icon: 'dfColors', size: 'l', body, buttons }).result;
}

// ── Customize Fonts (Latin + East Asian heading / body) ──
export async function customizeFontsDialog(editId = null) {
  const existing = editId ? customFontSets().find((s) => s.id === editId) : null;
  const cur = existing || fontNames(currentTheme());
  const st = { latinHeading: cur.latinHeading || 'Calibri Light', latinBody: cur.latinBody || 'Calibri', eaHeading: cur.eaHeading || '맑은 고딕', eaBody: cur.eaBody || '맑은 고딕', name: existing ? existing.en : `${t('df.custom')} ${customFontSets().length + 1}` };
  const fonts = [...new Set([...(await P.listFonts().catch(() => [])), 'Calibri', 'Calibri Light', 'Arial', 'Georgia', 'Segoe UI', 'Times New Roman', '맑은 고딕', '굴림', '돋움', '바탕', '궁서', '나눔고딕', '나눔명조', 'Noto Sans KR', 'Noto Serif KR', st.latinHeading, st.latinBody, st.eaHeading, st.eaBody])].sort((a, b) => a.localeCompare(b));
  const preview = h('div', { class: 'df-cf-sample' });
  const paint = () => { preview.innerHTML = `<div style="font:700 22px '${escapeHtml(st.latinHeading)}','${escapeHtml(st.eaHeading)}',sans-serif">Heading 제목</div><div style="font:14px '${escapeHtml(st.latinBody)}','${escapeHtml(st.eaBody)}',sans-serif">Body text goes here. 본문 텍스트입니다.</div>`; };
  const pick = (k) => { const s = select(fonts.map((f) => ({ value: f, label: f })), st[k], (v) => { st[k] = v; paint(); }); s.dataset.font = k; s.classList.add('df-font'); return s; };
  const name = h('input', { type: 'text', value: st.name, class: 'df-cf-name' });
  name.addEventListener('keydown', (e) => e.stopPropagation());
  paint();
  const body = h('div', { class: 'df-cf' }, form(
    h('div', { class: 'dlg-section-title', text: t('df.latinText') }),
    frow(t('df.headingFont'), pick('latinHeading')), frow(t('df.bodyFont'), pick('latinBody')),
    h('div', { class: 'dlg-section-title', text: t('df.eaText') }),
    frow(t('df.headingFontEa'), pick('eaHeading')), frow(t('df.bodyFontEa'), pick('eaBody')),
    frow(t('df.name'), name),
  ), h('div', { class: 'dlg-label', text: t('df.sample') }), preview);
  const buttons = [];
  if (existing) buttons.push({ label: t('btn.delete'), left: true, icon: 'trash', action: () => { deleteCustomFonts(existing.id); return true; } });
  buttons.push({ label: t('btn.cancel'), value: null }, { label: t('btn.save'), primary: true, icon: 'save', action: () => {
    const set = customFontSet(name.value.trim() || st.name, st, existing?.id);
    settings.set('customFontSets', [...customFontSets().filter((s) => s.id !== set.id), set]);
    applyFonts(set.id);
    return set.id;
  } });
  return openDialog({ id: 'df-fonts', title: t('cmd.dfCustomizeFonts'), icon: 'dfFonts', size: 'm', body, buttons }).result;
}

// ── Save Current Theme (.thmx) / Browse for Themes ──
export async function saveCurrentTheme() {
  const th = currentTheme();
  if (!th) return null;
  const m = currentMaster();
  const decor = m ? m.elements.filter((e) => !e.placeholder) : [];
  const json = { format: 'myspeech-theme', version: 1, theme: th, decor: decor.filter((e) => !e.media && !(e.fill?.type === 'image')), size: store.doc.size };
  const bytes = await thmxBytes(th, { name: th.name || 'MySpeechMaster', json });
  const target = await P.pickSavePath(`${(th.name || 'Theme').replace(/[\\/:*?"<>|]+/g, '_')}.thmx`, [{ name: L({ ko: '테마 파일', en: 'Theme File' }), extensions: ['thmx'] }]);
  if (!target) return null;
  await P.writeFile(target, bytes, 'application/vnd.ms-officetheme');
  toast(t('df.themeSaved'), { kind: 'ok' });
  return bytes;
}
/** Browse for Themes: a .thmx, or the design (theme + first master) of a .potx / .pptx / .spch. */
export async function browseForThemes({ selected = false } = {}) {
  const files = await P.pickFiles({ filters: [{ name: t('df.themeFiles'), extensions: ['thmx', 'potx', 'pptx', 'potm', 'pptm', 'spch', 'myspeech'] }] });
  if (!files.length) return false;
  return applyThemeFile(files[0].bytes, files[0].name, { selected });
}
export async function applyThemeFile(bytes, name, { selected = false } = {}) {
  const pg = progressBox(t('df.loadingTheme'), { cancellable: false });
  try {
    if (/\.thmx$/i.test(name)) {
      const { parsed, json } = await readThmx(bytes);
      const theme = json?.theme ? clone(json.theme) : themeFromParsed(parsed, clone(currentTheme()));
      const decor = json?.decor || [];
      applyImportedDesign({ theme, decor, layouts: null, bg: null, media: new Map() }, { selected });
      return true;
    }
    const bundle = await P.openDocumentBytes(bytes, name);
    const { bundleToDoc } = await import('../io/document.js');
    const { doc, media } = bundleToDoc(bundle);
    const src = doc.masters?.[0];
    const theme = clone((src && src.theme) || doc.theme);
    theme.name ||= name.replace(/\.[^.]+$/, '');
    applyImportedDesign({ theme, master: src ? clone(src) : null, size: doc.size, media }, { selected });
    return true;
  } catch (e) {
    alertBox(t('df.themeFailed', { msg: e.message || e }), { kind: 'error' });
    return false;
  } finally { pg.close(); }
}
function scaleEls(list, sx, sy) { walkElements(list, (e) => { e.x *= sx; e.y *= sy; e.w *= sx; e.h *= sy; }); }
/** Puts an imported design on the deck (current master) or, with `selected`, on a new master for the selected slides. */
export function applyImportedDesign({ theme, decor = [], master = null, size = null, media = new Map() }, { selected = false } = {}) {
  for (const [id, m] of media) if (!store.media.has(id)) store.media.set(id, { ...m, url: m.url || (typeof URL !== 'undefined' ? URL.createObjectURL(new Blob([m.data], { type: m.mime })) : '') });
  const curId = mid();
  const sel = store.slideSelection?.length ? store.slideSelection : [store.slideId];
  store.change(t('df.browseThemes'), (d) => {
    for (const [id, m] of media) d.media[id] = { mime: m.mime, name: m.name || '' };
    let target;
    const mk = () => {
      const nm = makeMaster(d.size, { decor: [], theme: clone(theme), name: theme.name || null });
      if (master) {
        const sx = size ? d.size.w / size.w : 1, sy = size ? d.size.h / size.h : 1;
        const dec = clone(master.elements.filter((e) => !e.placeholder)); scaleEls(dec, sx, sy);
        nm.elements = [...dec, ...nm.elements];
        nm.background = master.background ? clone(master.background) : null;
        if (master.textStyles) nm.textStyles = clone(master.textStyles);
      } else nm.elements = [...clone(decor), ...nm.elements];
      return nm;
    };
    if (!d.masters?.length) { d.theme = clone(theme); return; }
    if (selected) {
      target = mk();
      d.masters.push(target);
      for (const sid of sel) {
        const s = d.slides.find((x) => x.id === sid);
        if (!s) continue;
        const type = getMaster(d, s.master)?.layouts?.find((l) => l.id === s.layout)?.type || 'obj';
        const l = target.layouts.find((x) => x.type === type) || target.layouts[0];
        applyLayout(d, s, target.id, l.id);
      }
      return;
    }
    target = getMaster(d, curId);
    const fresh = mk();
    if (target === d.masters[0]) { d.theme = clone(theme); target.theme = null; } else target.theme = clone(theme);
    target.elements = [...fresh.elements.filter((e) => !e.placeholder), ...target.elements.filter((e) => e.placeholder || !(e.locked && e.name === 'Decoration'))];
    target.background = fresh.background;
    if (master?.textStyles) target.textStyles = fresh.textStyles;
  });
  store.emit('slide');
}

// ── Slide Size (units, number slides from, orientations, Maximize / Ensure Fit) ──
const UNIT = { cm: 96 / 2.54, in: 96, px: 1 };
export function slideSizeDialog() {
  const d = store.doc;
  const st = { preset: d.size.preset || 'custom', w: d.size.w, h: d.size.h, unit: settings.get('dfSizeUnit') || (getLang() === 'ko' ? 'cm' : 'in'), first: d.settings.firstSlideNum || 1,
    notes: d.notesMaster?.orientation || (d.notesMaster?.size?.w > d.notesMaster?.size?.h ? 'landscape' : 'portrait'), mode: null };
  const conv = (px) => Math.round((px / UNIT[st.unit]) * 100) / 100;
  const wf = numField(conv(st.w), { min: 0.1, max: 100000, decimals: 2, step: 0.01, onChange: (v) => { st.w = Math.round(v * UNIT[st.unit]); st.preset = 'custom'; } });
  const hf = numField(conv(st.h), { min: 0.1, max: 100000, decimals: 2, step: 0.01, onChange: (v) => { st.h = Math.round(v * UNIT[st.unit]); st.preset = 'custom'; } });
  wf.classList.add('df-size-w'); hf.classList.add('df-size-h');
  const refresh = () => { wf.input.value = conv(st.w); hf.input.value = conv(st.h); };
  const presets = Object.keys(SLIDE_SIZES).map((k) => ({ value: k, label: `${k} — ${SLIDE_SIZES[k].w}×${SLIDE_SIZES[k].h}px` })).concat([{ value: 'custom', label: t('df.customSize') }]);
  const orient = () => (st.h > st.w ? 'portrait' : 'landscape');
  const slideOrient = seg([{ value: 'portrait', label: t('df.portrait') }, { value: 'landscape', label: t('df.landscape') }], orient(), (v) => { if (v !== orient()) { const w = st.w; st.w = st.h; st.h = w; st.preset = 'custom'; refresh(); } });
  slideOrient.classList.add('df-slide-orient');
  const body = form(
    frow(t('dlg.sizePreset'), select(presets, st.preset, (v) => { st.preset = v; if (SLIDE_SIZES[v]) { st.w = SLIDE_SIZES[v].w; st.h = SLIDE_SIZES[v].h; refresh(); } })),
    frow(t('df.units'), (() => { const s = seg([{ value: 'cm', label: 'cm' }, { value: 'in', label: 'in' }, { value: 'px', label: 'px' }], st.unit, (v) => { st.unit = v; settings.set('dfSizeUnit', v); refresh(); }); s.classList.add('df-units'); return s; })()),
    frow(t('dlg.width'), wf), frow(t('dlg.height'), hf),
    frow(t('df.numberFrom'), (() => { const n = numField(st.first, { min: 0, max: 9999, onChange: (v) => { st.first = v; } }); n.classList.add('df-first'); return n; })()),
    frow(t('df.slidesOrient'), slideOrient),
    frow(t('df.notesOrient'), (() => { const s = seg([{ value: 'portrait', label: t('df.portrait') }, { value: 'landscape', label: t('df.landscape') }], st.notes, (v) => { st.notes = v; }); s.classList.add('df-notes-orient'); return s; })()),
  );
  return openDialog({ id: 'slidesize', title: t('dlg.sizeTitle'), icon: 'sizeSlide', size: 'm', body, buttons: [{ label: t('btn.cancel'), value: null }, { label: t('btn.ok'), primary: true, action: async () => {
    const changed = st.w !== d.size.w || st.h !== d.size.h;
    let mode = 'fit';
    if (changed) {
      mode = await confirmBox(t('df.scaleAsk'), { kind: 'info', buttons: [{ label: t('btn.cancel'), value: null, icon: 'close' }, { label: t('df.maximize'), value: 'max', icon: 'zoomIn' }, { label: t('df.ensureFit'), value: 'fit', icon: 'fit', primary: true }] });
      if (!mode) return false;
    }
    applySlideSize({ w: st.w, h: st.h, preset: st.preset, mode, first: st.first, notes: st.notes });
    return true;
  } }] }).result;
}
export function applySlideSize({ w, h, preset = 'custom', mode = 'fit', first = 1, notes = null }) {
  store.change(t('cmd.slideSize'), (doc) => {
    if (w !== doc.size.w || h !== doc.size.h) resizeDoc(doc, w, h, preset, mode);
    else doc.size.preset = preset;
    doc.settings.firstSlideNum = first;
    if (notes) {
      if (doc.notesMaster) setPageOrientation(doc.notesMaster, notes);
      if (doc.handoutMaster) setPageOrientation(doc.handoutMaster, notes);
      doc.settings.notesOrientation = notes;
    }
  });
  store.emit('doc');
}
void masterElementLists; void uid; void deepClone; void check; void ibtn; void colorsFromSet;
