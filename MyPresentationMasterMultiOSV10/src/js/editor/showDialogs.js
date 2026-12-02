// Slide Show dialogs and objects: Action Settings (mouse click / mouse over) and Action Buttons,
// Custom Shows (define / edit / copy / remove / show), Set Up Show, Subtitle settings, Zoom
// (Summary / Section / Slide Zoom and the zoom object's options), dynamic background options.
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t } from '../core/i18n.js';
import { uid, escapeHtml, deepClone } from '../core/util.js';
import { makeElement, makeSlide, plainText, titleElement, walkElements } from '../core/model.js';
import { SOUNDS } from '../show/catalog.js';
import { playSound } from '../show/sounds.js';
import { makeCustomShow, copyCustomShow } from '../show/customShows.js';
import { inkPrefs } from '../show/inkTools.js';
import { SPOKEN_LANGS, SUBTITLE_LANGS, SUBTITLE_ENGINES, speechRecognitionAvailable } from '../show/subtitles.js';
import { ACTION_BUTTONS } from '../render/actionButtons.js';
import { DYNAMIC_BACKGROUNDS, DYNAMIC_DEFAULT_COLORS, drawDynamic, defaultDynamicFill } from '../render/dynamicBg.js';
import { renderSlide } from '../render/render.js';
import { h, select, numField, check, ibtn, row, colorButton } from './controls.js';
import { openDialog, toast } from './dialogs.js';
import { icon, flag } from './uiIcons.js';
import * as ops from './ops.js';
import * as P from '../io/platform.js';
import { setupShowExtras, prepareSetupExtras, applySetupExtras } from '../designfile/setupExtras.js';   // package designfile
import { macroNames } from '../macros/macroList.js';   // package macros: Run macro

const form = (...rows) => h('div', { class: 'dlg-form' }, ...rows);
const frow = (label, ...ctl) => h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: label }), h('div', { class: 'dlg-ctl' }, ...ctl));
const slideTitle = (s, i) => `${i + 1}. ${plainText(titleElement(s)?.text).split(/\r?\n/)[0].slice(0, 60) || t('show.slide')}`;
function radio(name, value, cur, label, onPick) {
  const inp = h('input', { type: 'radio', name, value });
  inp.checked = value === cur;
  inp.addEventListener('change', () => { if (inp.checked) onPick(value); });
  return h('label', { class: 'dlg-check', style: 'display:flex;gap:6px;align-items:center;font-size:12px;cursor:pointer;white-space:nowrap' }, inp, label);
}
function thumb(s, w = 120) {
  const doc = store.doc;
  const box = h('div', { class: 'sd-thumb', style: `position:relative;width:${w}px;height:${Math.round(w * doc.size.h / doc.size.w)}px;overflow:hidden;border-radius:4px;flex:none` });
  const el = renderSlide(s, doc, { mode: 'thumb', mediaUrl: (id) => store.mediaUrl(id) });
  el.style.cssText += `;position:absolute;left:0;top:0;transform-origin:0 0;transform:scale(${w / doc.size.w})`;
  box.appendChild(el);
  return box;
}

// ───────────── Action Settings ─────────────
const LINK_KINDS = ['next', 'prev', 'first', 'last', 'lastViewed', 'end', 'customShow', 'slide', 'url', 'file'];
/** Action of an element for a tab ('click' | 'hover'); the old `link` counts as the click action. */
export function actionOf(e, which) {
  if (e.actions?.[which]) return deepClone(e.actions[which]);
  if (which === 'click' && e.link) return { ...deepClone(e.link) };
  return { kind: 'none' };
}
export function actionSettingsDialog(elId) {
  const e = elId ? store.slide.elements.find((x) => x.id === elId) : store.selected()[0];
  if (!e) { toast(t('anim.selectFirst'), { kind: 'warn' }); return null; }
  const st = { click: actionOf(e, 'click'), hover: actionOf(e, 'hover') };
  const pages = {};
  const soundOpts = [{ value: 'stop', label: t('anim.stopSound') }, ...SOUNDS.map((s) => ({ value: `b:${s}`, label: t(`snd.${s}`) })), ...Object.entries(store.doc.media || {}).filter(([, m]) => /^audio\//.test(m.mime)).map(([id, m]) => ({ value: `m:${id}`, label: `♪ ${m.name || id}` }))];
  for (const which of ['click', 'hover']) {
    const a = st[which];
    const mode = a.kind === 'program' ? 'program' : a.kind === 'macro' ? 'macro' : a.kind && a.kind !== 'none' ? 'link' : 'none';   // macro: package macros
    const linkKind = LINK_KINDS.includes(a.kind) ? a.kind : 'next';
    const name = `act-${which}`;
    const linkSel = select(LINK_KINDS.map((k) => ({ value: k, label: t(`act.${k}`) })), linkKind, (v) => { a.kind = v; sync(); });
    const slideSel = select(store.doc.slides.map((s, i) => ({ value: s.id, label: slideTitle(s, i) })), a.slide || store.doc.slides[0].id, (v) => { a.slide = v; });
    const csSel = select((store.doc.customShows || []).map((c) => ({ value: c.id, label: c.name })), a.show || store.doc.customShows?.[0]?.id || '', (v) => { a.show = v; });
    const csRet = check(t('act.showReturn'), a.returnAfter !== false, (v) => { a.returnAfter = v; });
    const url = h('input', { type: 'text', value: a.url || 'https://', onkeydown: (ev) => ev.stopPropagation(), oninput: (ev) => { a.url = ev.target.value.trim(); } });
    const path = h('input', { type: 'text', value: a.path || '', placeholder: t('act.pathHint'), onkeydown: (ev) => ev.stopPropagation(), oninput: (ev) => { a.path = ev.target.value.trim(); } });
    const browse = ibtn('open', t('act.browse'), async () => {
      if (!P.isDesktop) { toast(t('msg.desktopOnlyRun'), { kind: 'warn' }); return; }
      const sel = await P.nativeDialog.open({ multiple: false });
      if (sel) { a.path = typeof sel === 'string' ? sel : sel.path; path.value = a.path; }
    });
    const prog = h('input', { type: 'text', value: a.kind === 'program' ? a.path || '' : '', placeholder: t('act.programHint'), onkeydown: (ev) => ev.stopPropagation(), oninput: (ev) => { a.progPath = ev.target.value.trim(); } });
    const progBrowse = ibtn('open', t('act.browse'), async () => {
      if (!P.isDesktop) { toast(t('msg.desktopOnlyRun'), { kind: 'warn' }); return; }
      const sel = await P.nativeDialog.open({ multiple: false });
      if (sel) { a.progPath = typeof sel === 'string' ? sel : sel.path; prog.value = a.progPath; }
    });
    // package macros: Run macro (the document's macros; the macro security rules apply in the show)
    const macs = macroNames(store.doc);
    if (a.kind === 'macro' && a.macro && !macs.includes(a.macro)) macs.unshift(a.macro);
    const macroSel = select(macs.length ? macs.map((m) => ({ value: m, label: m })) : [{ value: '', label: t('mac.none') }], a.kind === 'macro' ? a.macro || macs[0] || '' : macs[0] || '', (v) => { a.macroName = v; });
    macroSel.classList.add('act-macro');
    if (!macs.length) macroSel.disabled = true;
    const sndVal = !a.sound ? '' : a.sound.name === 'stop' ? 'stop' : a.sound.media ? `m:${a.sound.media}` : `b:${a.sound.name}`;
    let soundOn = !!a.sound;
    const sndSel = select(soundOpts, sndVal || 'b:chime', (v) => { a.sound = v === 'stop' ? { name: 'stop' } : v.startsWith('m:') ? { media: v.slice(2) } : { name: v.slice(2) }; });
    const extra = h('div', { class: 'act-extra' });
    const sync = () => {
      extra.innerHTML = '';
      if (a.kind === 'slide') extra.append(frow(t('i.linkSlide'), slideSel));
      if (a.kind === 'customShow') extra.append(frow(t('show.customShows'), csSel), frow('', csRet));
      if (a.kind === 'url') extra.append(frow(t('i.linkUrl'), url));
      if (a.kind === 'file') extra.append(frow(t('act.fileLabel'), path, browse));
    };
    st[which]._mode = mode;
    const page = form(
      frow('', radio(name, 'none', mode, t('act.none'), () => { a._mode = 'none'; })),
      frow('', radio(name, 'link', mode, t('act.hyperlink'), () => { a._mode = 'link'; a.kind = linkSel.value; sync(); }), linkSel),
      extra,
      frow('', radio(name, 'program', mode, t('act.runProgram'), () => { a._mode = 'program'; })), frow('', prog, progBrowse),
      frow('', radio(name, 'macro', mode, t('act.runMacro'), () => { a._mode = 'macro'; a.macroName ??= macroSel.value; })), frow('', macroSel),   // package macros
      frow('', check(t('act.playSound'), soundOn, (v) => { soundOn = v; if (v && !a.sound) a.sound = { name: 'chime' }; if (!v) delete a.sound; }), sndSel, ibtn('play', '', () => playSound(a.sound || { name: 'chime' }, (id) => store.mediaUrl(id)), { title: t('cmd.previewAnim') })),
      frow('', check(t('act.highlight'), !!a.highlight, (v) => { a.highlight = v; })),
      P.isDesktop ? null : h('div', { class: 'dlg-hint', text: t('act.webNote') }),
    );
    a._mode = mode;
    sync();
    pages[which] = page;
  }
  const tabs = h('div', { class: 'dlg-tabs', role: 'tablist' });
  const host = h('div', {}, pages.click);
  for (const [which, ic] of [['click', 'mouse'], ['hover', 'pointerHover']]) {
    const b = h('button', { type: 'button', class: `dlg-tab${which === 'click' ? ' active' : ''}`, 'data-tab': which, html: `${icon(ic)}<span>${escapeHtml(t(`act.tab.${which}`))}</span>` });
    b.addEventListener('click', () => { tabs.querySelectorAll('.dlg-tab').forEach((x) => x.classList.toggle('active', x === b)); host.replaceChildren(pages[which]); });
    tabs.appendChild(b);
  }
  const finalAct = (a) => {
    if (a._mode === 'none') return a.sound || a.highlight ? { kind: 'none', ...(a.sound ? { sound: a.sound } : {}), highlight: !!a.highlight } : null;
    if (a._mode === 'macro') { const mm = a.macroName ?? a.macro ?? ''; if (!mm) return null; const o = { kind: 'macro', macro: mm, highlight: !!a.highlight }; if (a.sound) o.sound = a.sound; return o; }   // package macros
    const out = { kind: a._mode === 'program' ? 'program' : a.kind, highlight: !!a.highlight };
    if (a.sound) out.sound = a.sound;
    if (out.kind === 'slide') out.slide = a.slide || store.doc.slides[0].id;
    if (out.kind === 'customShow') { out.show = a.show || store.doc.customShows?.[0]?.id; out.returnAfter = a.returnAfter !== false; }
    if (out.kind === 'url') out.url = a.url || '';
    if (out.kind === 'file') out.path = a.path || '';
    if (out.kind === 'program') out.path = a.progPath ?? a.path ?? '';
    return out;
  };
  return openDialog({ id: 'actionsettings', title: t('cmd.actionSettings'), icon: 'action', size: 'm', body: h('div', {}, tabs, host), buttons: [
    { label: t('btn.cancel'), value: null },
    { label: t('btn.ok'), primary: true, action: () => {
      const click = finalAct(st.click), hover = finalAct(st.hover);
      ops.updateEl(e.id, t('cmd.actionSettings'), (x) => {
        delete x.link;
        if (!click && !hover) delete x.actions;
        else x.actions = { click, hover };
      });
    } },
  ] });
}

/** Insert an Action Button (and open Action Settings, as PowerPoint does). */
export function insertActionButton(id) {
  const spec = ACTION_BUTTONS.find((b) => b.id === id) || ACTION_BUTTONS[0];
  const d = store.doc.size;
  const w = spec.key === 'custom' ? 160 : 96, hgt = spec.key === 'custom' ? 64 : 72;
  const el = makeElement('shape', { shape: spec.id, name: t(`ab.${spec.key}`), x: d.w - w - 40, y: d.h - hgt - 30, w, h: hgt, fill: { type: 'solid', color: 'theme:accent1' }, line: { color: 'theme:accent1', width: 0, dash: 'solid', head: 'none', tail: 'none' }, actions: { click: { ...spec.action, highlight: true }, hover: null } });
  ops.insertElement(el, { label: t('cmd.actionButton') });
  setTimeout(() => actionSettingsDialog(el.id), 30);
  return el;
}
export function actionButtonItems() {
  return ACTION_BUTTONS.map((b) => ({ label: t(`ab.${b.key}`), icon: `<svg viewBox="0 0 24 24">${actionButtonIcon(b.id)}</svg>`, action: () => insertActionButton(b.id) }));
}
function actionButtonIcon(id) {
  // a tiny rendering of the real geometry
  return `<rect x="2" y="4" width="20" height="16" rx="2" fill="#3b82f6"/>${glyphMini(id)}`;
}
function glyphMini(id) {
  const g = { actionButtonBackPrevious: '<path d="M15 8v8l-6-4z" fill="#fff"/>', actionButtonForwardNext: '<path d="M9 8v8l6-4z" fill="#fff"/>', actionButtonBeginning: '<path d="M16 8v8l-6-4z M8 8h1.5v8H8z" fill="#fff"/>', actionButtonEnd: '<path d="M8 8v8l6-4z M14.5 8H16v8h-1.5z" fill="#fff"/>',
    actionButtonHome: '<path d="M12 7l5 4.5h-1.5V17h-7v-5.5H7z" fill="#fff"/>', actionButtonInformation: '<circle cx="12" cy="12" r="5" fill="#fff"/><path d="M12 11v4" stroke="#3b82f6" stroke-width="1.6"/><circle cx="12" cy="9.2" r=".9" fill="#3b82f6"/>', actionButtonReturn: '<path d="M15 8v4a3 3 0 0 1-3 3H9m0 0 2-2m-2 2 2 2" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/>',
    actionButtonMovie: '<path d="M7 9h7v6H7zM14 11l3-2v6l-3-2z" fill="#fff"/>', actionButtonDocument: '<path d="M9 7h4l2 2v8H9z" fill="#fff"/>', actionButtonSound: '<path d="M7 10h2l3-2.5v9L9 14H7z" fill="#fff"/><path d="M14 10.5a2 2 0 0 1 0 3" fill="none" stroke="#fff" stroke-width="1.4"/>',
    actionButtonHelp: '<path d="M10 10a2 2 0 1 1 3 1.7c-.7.4-1 .8-1 1.6" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round"/><circle cx="12" cy="16" r=".9" fill="#fff"/>', actionButtonBlank: '' };
  return g[id] || '';
}

// ───────────── Custom Shows ─────────────
export function customShowsDialog() {
  let selId = store.doc.customShows?.[0]?.id || null;
  const list = h('div', { class: 'cs-list' });
  const paint = () => {
    list.innerHTML = '';
    const shows = store.doc.customShows || [];
    if (!shows.length) list.appendChild(h('div', { class: 'dlg-hint', text: t('cs.none') }));
    for (const cs of shows) {
      const it = h('div', { class: `cs-item${cs.id === selId ? ' on' : ''}`, 'data-id': cs.id, html: `${icon('customShow')}<span>${escapeHtml(cs.name)}</span><small>${cs.slides.length}</small>` });
      it.addEventListener('click', () => { selId = cs.id; paint(); });
      it.addEventListener('dblclick', () => editCustomShow(cs.id).then(paint));
      list.appendChild(it);
    }
  };
  paint();
  const btns = h('div', { class: 'cs-btns' },
    ibtn('plus', t('cs.new'), () => editCustomShow(null).then((id) => { if (id) selId = id; paint(); })),
    ibtn('pen', t('cs.edit'), () => { if (selId) editCustomShow(selId).then(paint); }),
    ibtn('trash', t('cs.remove'), () => { if (!selId) return; store.change(t('cs.remove'), (d) => { d.customShows = d.customShows.filter((c) => c.id !== selId); for (const s of d.slides) walkElements(s.elements, (e) => { if (e.actions?.click?.kind === 'customShow' && e.actions.click.show === selId) e.actions.click = null; }); if (d.settings.range?.show === selId) d.settings.range = { kind: 'all' }; }); selId = store.doc.customShows[0]?.id || null; paint(); }, { cls: 'danger' }),
    ibtn('duplicate', t('cs.copy'), () => { const cs = store.doc.customShows.find((c) => c.id === selId); if (!cs) return; const c = copyCustomShow(cs, t('cs.copyOf')); store.change(t('cs.copy'), (d) => { d.customShows.push(c); }); selId = c.id; paint(); }),
  );
  return openDialog({ id: 'customshows', title: t('cmd.customShows'), icon: 'customShow', size: 'm', body: h('div', { class: 'cs-wrap' }, list, btns), buttons: [
    { label: t('btn.close'), value: null },
    { label: t('cs.show'), primary: true, icon: 'play', action: () => { if (!selId) return false; import('../show/launch.js').then((m) => m.startShow({ from: 0, customShow: selId })); } },
  ] });
}
/** Define / edit one custom show. Resolves with its id (or null when cancelled). */
export function editCustomShow(id) {
  const doc = store.doc;
  const cur = id ? doc.customShows.find((c) => c.id === id) : null;
  const st = { name: cur?.name || t('cs.defaultName', { n: (doc.customShows?.length || 0) + 1 }), slides: [...(cur?.slides || [])] };
  const name = h('input', { type: 'text', value: st.name, onkeydown: (ev) => ev.stopPropagation(), oninput: (ev) => { st.name = ev.target.value; } });
  const left = h('div', { class: 'cs-col' }), right = h('div', { class: 'cs-col' });
  const picked = new Set();
  let rightSel = -1;
  const paint = () => {
    left.innerHTML = ''; right.innerHTML = '';
    doc.slides.forEach((s, i) => {
      const cb = h('input', { type: 'checkbox' });
      cb.checked = picked.has(s.id);
      cb.addEventListener('change', () => { if (cb.checked) picked.add(s.id); else picked.delete(s.id); });
      left.appendChild(h('label', { class: 'cs-row' }, cb, h('span', { text: slideTitle(s, i) })));
    });
    st.slides.forEach((sid, k) => {
      const i = doc.slides.findIndex((s) => s.id === sid);
      const r = h('div', { class: `cs-row${k === rightSel ? ' on' : ''}`, text: i >= 0 ? `${k + 1}. ${slideTitle(doc.slides[i], i).replace(/^\d+\. /, '')}` : '?' });
      r.addEventListener('click', () => { rightSel = k; paint(); });
      right.appendChild(r);
    });
  };
  paint();
  const mid = h('div', { class: 'cs-mid' },
    ibtn('chevronRight', t('cs.add'), () => { for (const s of doc.slides) if (picked.has(s.id)) st.slides.push(s.id); picked.clear(); paint(); }),
    ibtn('trash', t('cs.removeSlide'), () => { if (rightSel >= 0) { st.slides.splice(rightSel, 1); rightSel = Math.min(rightSel, st.slides.length - 1); paint(); } }),
    ibtn('upload', t('cmd.moveUp'), () => { if (rightSel > 0) { [st.slides[rightSel - 1], st.slides[rightSel]] = [st.slides[rightSel], st.slides[rightSel - 1]]; rightSel--; paint(); } }),
    ibtn('download', t('cmd.moveDown'), () => { if (rightSel >= 0 && rightSel < st.slides.length - 1) { [st.slides[rightSel + 1], st.slides[rightSel]] = [st.slides[rightSel], st.slides[rightSel + 1]]; rightSel++; paint(); } }));
  const body = h('div', {}, frow(t('cs.name'), name), h('div', { class: 'cs-cols' }, h('div', {}, h('div', { class: 'gallery-head', text: t('cs.inPresentation') }), left), mid, h('div', {}, h('div', { class: 'gallery-head', text: t('cs.inShow') }), right)));
  const ctx = openDialog({ id: 'customshowedit', title: cur ? t('cs.editTitle') : t('cs.defineTitle'), icon: 'customShow', size: 'l', body, buttons: [
    { label: t('btn.cancel'), value: null },
    { label: t('btn.ok'), primary: true, action: () => {
      if (!st.slides.length) { toast(t('cs.empty'), { kind: 'warn' }); return false; }
      if (cur) { store.change(t('cs.edit'), (d) => { const c = d.customShows.find((x) => x.id === id); c.name = st.name || c.name; c.slides = st.slides; }); return id; }
      const c = makeCustomShow(st.name, st.slides);
      store.change(t('cs.new'), (d) => { (d.customShows ||= []).push(c); });
      return c.id;
    } },
  ] });
  return ctx.result;
}

// ───────────── Set Up Show ─────────────
export async function setupShowDialog() {
  const d = store.doc;
  const s = d.settings;
  const mons = await P.listMonitors();
  const mOpts = [{ value: '-1', label: t('dlg.auto') }, ...mons.map((m, i) => ({ value: String(i), label: `${i + 1}. ${m.name || 'Display'} ${m.w}×${m.h}${m.primary ? ` (${t('dlg.primary')})` : ''}` }))];
  const st = {
    type: s.showType || (s.kiosk ? 'kiosk' : 'speaker'), range: { kind: 'all', from: 1, to: d.slides.length, show: null, ...(s.range || {}) },
    loop: !!s.loop, noNarration: !!s.noNarration, noAnimation: !!s.noAnimation, useTimings: s.useTimings !== false,
    penColor: s.penColor || inkPrefs(settings).penColor, laserColor: s.laserColor || inkPrefs(settings).laserColor, highlighterColor: s.highlighterColor || inkPrefs(settings).hlColor,
    presenter: s.usePresenter !== false, mon: String(settings.get('showMonitor')), pmon: String(settings.get('presenterMonitor')),
  };
  if (!st.range.to) st.range.to = d.slides.length;
  const csOpts = (d.customShows || []).map((c) => ({ value: c.id, label: c.name }));
  const loopBox = check(t('ss.loop'), st.loop || st.type === 'kiosk', (v) => { st.loop = v; });
  const body = h('div', { class: 'ss-grid' },
    h('fieldset', {}, h('legend', { text: t('ss.type') }),
      radio('ss-type', 'speaker', st.type, t('ss.speaker'), (v) => { st.type = v; }),
      radio('ss-type', 'window', st.type, t('ss.window'), (v) => { st.type = v; }),
      radio('ss-type', 'kiosk', st.type, t('ss.kiosk'), (v) => { st.type = v; loopBox.querySelector('input').checked = true; st.loop = true; })),
    h('fieldset', {}, h('legend', { text: t('ss.slides') }),
      radio('ss-range', 'all', st.range.kind, t('ss.all'), (v) => { st.range.kind = v; }),
      h('div', { class: 'ss-inline' }, radio('ss-range', 'range', st.range.kind, t('ss.from'), (v) => { st.range.kind = v; }),
        numField(st.range.from, { min: 1, max: d.slides.length, width: 96, onChange: (v) => { st.range.from = v; } }), h('span', { text: t('ss.to') }),
        numField(st.range.to, { min: 1, max: d.slides.length, width: 96, onChange: (v) => { st.range.to = v; } })),
      h('div', { class: 'ss-inline' }, radio('ss-range', 'custom', st.range.kind, t('ss.custom'), (v) => { st.range.kind = v; st.range.show ||= csOpts[0]?.value || null; }),
        csOpts.length ? select(csOpts, st.range.show || csOpts[0].value, (v) => { st.range.show = v; }) : h('span', { class: 'dlg-hint', text: t('cs.none') }))),
    h('fieldset', {}, h('legend', { text: t('ss.options') }),
      loopBox,
      check(t('ss.noNarration'), st.noNarration, (v) => { st.noNarration = v; }),
      check(t('ss.noAnimation'), st.noAnimation, (v) => { st.noAnimation = v; }),
      h('div', { class: 'ss-inline' }, h('span', { text: t('set.penColor') }), colorButton(st.penColor, (v) => { st.penColor = v || '#ff3b30'; }, { allowNone: false, allowTheme: false })),
      h('div', { class: 'ss-inline' }, h('span', { text: t('show.highlighterColor') }), colorButton(st.highlighterColor, (v) => { st.highlighterColor = v || '#ffeb3b'; }, { allowNone: false, allowTheme: false })),
      h('div', { class: 'ss-inline' }, h('span', { text: t('set.laserColor') }), colorButton(st.laserColor, (v) => { st.laserColor = v || '#ff2a2a'; }, { allowNone: false, allowTheme: false }))),
    h('fieldset', {}, h('legend', { text: t('ss.advance') }),
      radio('ss-adv', 'manual', st.useTimings ? 'timings' : 'manual', t('ss.manual'), () => { st.useTimings = false; }),
      radio('ss-adv', 'timings', st.useTimings ? 'timings' : 'manual', t('ss.timings'), () => { st.useTimings = true; })),
    h('fieldset', {}, h('legend', { text: t('ss.monitors') }),
      frow(t('dlg.display'), select(mOpts, st.mon, (v) => { st.mon = v; })),
      frow(t('dlg.presenterDisplay'), select(mOpts, st.pmon, (v) => { st.pmon = v; })),
      check(t('dlg.presenterOn'), st.presenter, (v) => { st.presenter = v; }),
      h('div', { class: 'ibtn-row' }, ibtn('subtitles', t('cmd.subtitleSettings'), () => subtitleSettingsDialog()))),
    ...setupShowExtras(st),   // package designfile: pointer, Links Only, exit password, Swap Displays
  );
  return openDialog({ id: 'setupshow', title: t('dlg.setupTitle'), icon: 'monitor', size: 'l', body, buttons: [{ label: t('btn.cancel'), value: null }, { label: t('btn.ok'), primary: true, action: async () => {
    await prepareSetupExtras(st);   // package designfile
    settings.set('showMonitor', Number(st.mon)); settings.set('presenterMonitor', Number(st.pmon));
    store.change(t('dlg.setupTitle'), (doc) => {
      Object.assign(doc.settings, { showType: st.type, kiosk: st.type === 'kiosk', loop: st.loop || st.type === 'kiosk', range: st.range, noNarration: st.noNarration, noAnimation: st.noAnimation, useTimings: st.useTimings, usePresenter: st.presenter });
      const ip = inkPrefs(settings);
      for (const [k, v, def] of [['penColor', st.penColor, ip.penColor], ['laserColor', st.laserColor, ip.laserColor], ['highlighterColor', st.highlighterColor, ip.hlColor]]) { if (v && v !== def) doc.settings[k] = v; else delete doc.settings[k]; }
      applySetupExtras(doc, st);   // package designfile
    });
  } }] });
}

// ───────────── Subtitles ─────────────
export function subtitleSettingsDialog() {
  const status = h('span', { class: 'dlg-hint sub-status' });
  const cur = { spoken: 'ko-KR', target: 'same', position: 'bottom', size: 30, always: false, engine: 'auto', endpointUrl: '', endpointKey: '', endpointModel: 'whisper-1', ...(settings.get('subtitles') || {}) };
  const langFlag = (code) => { const c = code.split('-')[0]; return c === 'ko' || c === 'en' ? flag(c) : ''; };
  const spoken = h('div', { class: 'sub-langs' });
  const mkLang = (code, label, group, val, onPick) => { const b = h('button', { type: 'button', class: `sub-lang${code === val ? ' on' : ''}`, html: `${langFlag(code) || icon('translate')}<span>${escapeHtml(label)}</span>` }); b.addEventListener('click', () => { group.querySelectorAll('.sub-lang').forEach((x) => x.classList.toggle('on', x === b)); onPick(code); }); return b; };
  for (const c of SPOKEN_LANGS) spoken.appendChild(mkLang(c, t(`lang.${c}`), spoken, cur.spoken, (v) => { cur.spoken = v; }));
  const target = h('div', { class: 'sub-langs' });
  for (const c of SUBTITLE_LANGS) target.appendChild(mkLang(c, t(`lang.${c}`), target, cur.target, (v) => { cur.target = v; }));
  const body = h('div', {},
    P.isDesktop || speechRecognitionAvailable() ? null : h('div', { class: 'dlg-hint warn', text: t('show.subsUnavailable') }),
    h('div', { class: 'gallery-head', text: t('sub.spoken') }), spoken,
    h('div', { class: 'gallery-head', text: t('sub.target') }), target,
    form(
      frow(t('sub.position'), select(['bottom', 'top', 'below', 'above'].map((v) => ({ value: v, label: t(`sub.pos.${v}`) })), cur.position, (v) => { cur.position = v; })),
      frow(t('sub.size'), numField(cur.size, { min: 14, max: 80, unit: 'px', onChange: (v) => { cur.size = v; } })),
      frow('', check(t('sub.always'), cur.always, (v) => { cur.always = v; })),
      frow(t('sub.engine'), select(SUBTITLE_ENGINES.map((v) => ({ value: v, label: t(`sub.engine.${v}`) })), cur.engine, (v) => { cur.engine = v; })),
      frow(t('sub.endpointUrl'), h('input', { type: 'text', value: cur.endpointUrl, placeholder: 'https://api.openai.com/v1/audio/transcriptions', onkeydown: (e) => e.stopPropagation(), oninput: (e) => { cur.endpointUrl = e.target.value.trim(); } })),
      frow(t('sub.endpointKey'), h('input', { type: 'password', value: cur.endpointKey, onkeydown: (e) => e.stopPropagation(), oninput: (e) => { cur.endpointKey = e.target.value.trim(); } })),
      frow(t('sub.endpointModel'), h('input', { type: 'text', value: cur.endpointModel, onkeydown: (e) => e.stopPropagation(), oninput: (e) => { cur.endpointModel = e.target.value.trim(); } })),
      frow('', ibtn('check', t('sub.check'), async () => {
        if (!P.isDesktop) { status.textContent = speechRecognitionAvailable() ? t('sub.webOk') : (cur.endpointUrl ? t('sub.useEndpoint') : t('show.subsUnavailable')); return; }
        const r = await P.invoke('speech_check', { lang: cur.spoken }).catch((e) => ({ ok: false, message: String(e) }));
        status.textContent = r.ok ? t('sub.systemOk', { lang: cur.spoken }) : r.message || '';
        status.classList.toggle('warn', !r.ok);
      }), status),
    ),
    h('div', { class: 'dlg-hint', text: t('sub.aiNote') }),
  );
  return openDialog({ id: 'subtitles', title: t('cmd.subtitleSettings'), icon: 'subtitles', size: 'm', body, buttons: [{ label: t('btn.cancel'), value: null }, { label: t('btn.ok'), primary: true, action: () => settings.set('subtitles', cur) }] });
}

// ───────────── Zoom ─────────────
function placeZooms(kind, targets, { y = null, area = null } = {}) {
  const d = store.doc.size;
  const n = targets.length;
  const cols = Math.min(4, Math.max(1, Math.ceil(Math.sqrt(n * 1.6))));
  const rows = Math.ceil(n / cols);
  const box = area || { x: d.w * 0.06, y: y ?? d.h * 0.28, w: d.w * 0.88, h: d.h * 0.66 };
  const gap = 20;
  const tw = Math.min((box.w - gap * (cols - 1)) / cols, ((box.h - gap * (rows - 1)) / rows) * d.w / d.h);
  const th = tw * d.h / d.w;
  return targets.map((id, i) => {
    const c = i % cols, r = Math.floor(i / cols);
    const inRow = Math.min(cols, n - r * cols);
    const x0 = box.x + (box.w - (inRow * tw + (inRow - 1) * gap)) / 2;
    return makeElement('zoom', { name: `${t(kind === 'section' ? 'zoom.section' : 'zoom.slide')} ${i + 1}`, x: Math.round(x0 + c * (tw + gap)), y: Math.round(box.y + r * (th + gap)), w: Math.round(tw), h: Math.round(th), target: { kind, id } });
  });
}
function pickSlides(title, ic, preselect = () => false) {
  const doc = store.doc;
  const picked = new Set(doc.slides.filter((s, i) => preselect(s, i)).map((s) => s.id));
  const grid = h('div', { class: 'zoom-pick' });
  doc.slides.forEach((s, i) => {
    const cb = h('input', { type: 'checkbox' });
    cb.checked = picked.has(s.id);
    cb.addEventListener('change', () => { if (cb.checked) picked.add(s.id); else picked.delete(s.id); });
    const sec = (doc.sections || []).find((x) => x.start === s.id);
    grid.appendChild(h('label', { class: 'zp-item', 'data-id': s.id }, thumb(s, 132), h('span', { class: 'zp-cap' }, cb, h('span', { text: `${i + 1}${sec ? ` · ${sec.name}` : ''}` }))));
  });
  const ctx = openDialog({ id: 'zoompick', title, icon: ic, size: 'l', body: grid, buttons: [{ label: t('btn.cancel'), value: null }, { label: t('btn.insert'), primary: true, icon: ic, action: () => (picked.size ? doc.slides.filter((s) => picked.has(s.id)).map((s) => s.id) : false) }] });
  return ctx.result;
}
export async function insertSlideZoom() {
  const ids = await pickSlides(t('cmd.zoomSlide'), 'zoomSlide');
  if (!ids) return;
  const els = placeZooms('slide', ids);
  store.change(t('cmd.zoomSlide'), () => { store.slide.elements.push(...els); });
  store.select(els.map((e) => e.id));
}
export async function insertSectionZoom() {
  const secs = store.doc.sections || [];
  if (!secs.length) { toast(t('zoom.noSections'), { kind: 'warn' }); return; }
  const picked = new Set();
  const list = h('div', { class: 'zoom-pick' });
  for (const sec of secs) {
    const s = store.doc.slides.find((x) => x.id === sec.start);
    if (!s) continue;
    const cb = h('input', { type: 'checkbox' });
    cb.addEventListener('change', () => { if (cb.checked) picked.add(sec.id); else picked.delete(sec.id); });
    list.appendChild(h('label', { class: 'zp-item', 'data-id': sec.id }, thumb(s, 132), h('span', { class: 'zp-cap' }, cb, h('span', { text: sec.name }))));
  }
  const ids = await openDialog({ id: 'zoompick', title: t('cmd.zoomSection'), icon: 'zoomSection', size: 'l', body: list, buttons: [{ label: t('btn.cancel'), value: null }, { label: t('btn.insert'), primary: true, icon: 'zoomSection', action: () => (picked.size ? secs.filter((x) => picked.has(x.id)).map((x) => x.id) : false) }] }).result;
  if (!ids) return;
  const els = placeZooms('section', ids);
  store.change(t('cmd.zoomSection'), () => { store.slide.elements.push(...els); });
  store.select(els.map((e) => e.id));
}
/** Summary Zoom: pick slides (section starts preselected) → a new summary slide + sections. */
export async function insertSummaryZoom() {
  const doc = store.doc;
  const starts = new Set((doc.sections || []).map((s) => s.start));
  const ids = await pickSlides(t('cmd.zoomSummary'), 'zoomSummary', (s, i) => starts.has(s.id) || (!starts.size && i > 0 && i % Math.max(1, Math.round(doc.slides.length / 4)) === 0));
  if (!ids) return;
  let summaryId;
  store.change(t('cmd.zoomSummary'), (d) => {
    // a section starts at every chosen slide
    const ordered = d.slides.filter((s) => ids.includes(s.id));
    for (const s of ordered) if (!d.sections.some((x) => x.start === s.id)) {
      const title = plainText(titleElement(s)?.text).split(/\r?\n/)[0].slice(0, 40) || `${t('msg.newSection')} ${d.slides.indexOf(s) + 1}`;
      d.sections.push({ id: uid('sec'), name: title, start: s.id });
    }
    d.sections.sort((a, b) => d.slides.findIndex((s) => s.id === a.start) - d.slides.findIndex((s) => s.id === b.start));
    const firstIdx = d.slides.findIndex((s) => s.id === ordered[0].id);
    const sum = makeSlide(d, 'title-only');
    const title = sum.elements.find((e) => e.placeholder === 'title');
    if (title) title.text.paragraphs[0].runs[0].text = t('zoom.summaryTitle');
    const secIds = ordered.map((s) => d.sections.find((x) => x.start === s.id)?.id).filter(Boolean);
    sum.elements.push(...placeZooms('section', secIds));
    d.slides.splice(firstIdx, 0, sum);
    // the summary slide gets a section of its own
    const sumSec = { id: uid('sec'), name: t('zoom.summarySection'), start: sum.id };
    d.sections.push(sumSec);
    d.sections.sort((a, b) => d.slides.findIndex((s) => s.id === a.start) - d.slides.findIndex((s) => s.id === b.start));
    summaryId = sum.id;
  });
  if (summaryId) store.goto(summaryId);
}
/** Format-tab options of a zoom object. */
export function zoomSection(e, { section: sec }) {
  const Z = (label, fn) => ops.updateEl(e.id, label, fn);
  const doc = store.doc;
  const targets = [...doc.slides.map((s, i) => ({ value: `slide:${s.id}`, label: slideTitle(s, i) })), ...(doc.sections || []).map((s) => ({ value: `section:${s.id}`, label: `§ ${s.name}` }))];
  return sec(t('zoom.options'), 'zoomSlide',
    row(t('zoom.target'), select(targets, `${e.target?.kind}:${e.target?.id}`, (v) => { const [kind, id] = v.split(':'); Z(t('zoom.target'), (x) => { x.target = { kind, id }; }); })),
    row('', check(t('zoom.return'), e.returnToZoom !== false, (v) => Z(t('zoom.return'), (x) => { x.returnToZoom = v; }))),
    row('', check(t('zoom.transition'), e.zoomTransition !== false, (v) => Z(t('zoom.transition'), (x) => { x.zoomTransition = v; }))),
    row(t('i.duration'), numField(e.duration ?? 1, { min: 0.1, max: 10, step: 0.25, decimals: 2, unit: 's', onChange: (v) => Z(t('i.duration'), (x) => { x.duration = v; }) })),
    row('', check(t('zoom.background'), !!e.useBackground, (v) => Z(t('zoom.background'), (x) => { x.useBackground = v; }))),
    h('div', { class: 'ibtn-row', style: 'margin-top:6px' },
      ibtn('image', t('zoom.changeImage'), async () => { const f = (await P.pickFiles({ filters: P.FILTERS.image }))[0]; if (!f) return; const { mimeOfName } = await import('../core/util.js'); const id = store.addMedia(f.bytes, mimeOfName(f.name), f.name); Z(t('zoom.changeImage'), (x) => { x.image = id; }); }),
      ibtn('refresh', t('zoom.resetImage'), () => Z(t('zoom.resetImage'), (x) => { x.image = null; }))));
}

// ───────────── Dynamic backgrounds (inspector background section) ─────────────
export function dynamicBackgroundRows(bg, B) {
  const rows = [];
  const grid = h('div', { class: 'dyn-grid' });
  for (const st of DYNAMIC_BACKGROUNDS) {
    const cv = h('canvas', { width: 96, height: 54, class: `dyn-tile${bg.style === st ? ' on' : ''}`, title: t(`dyn.${st}`), 'data-style': st });
    try { drawDynamic(cv.getContext('2d'), { style: st, colors: DYNAMIC_DEFAULT_COLORS[st] }, 7.5, 96, 54, store.doc.theme); } catch { /* */ }
    cv.addEventListener('click', () => B(t('i.background'), (x) => { x.background = defaultDynamicFill(st); }));
    let raf = 0;
    cv.addEventListener('mouseenter', () => { const t0 = performance.now(); const g = cv.getContext('2d'); const f = () => { drawDynamic(g, { style: st, colors: DYNAMIC_DEFAULT_COLORS[st] }, 7.5 + (performance.now() - t0) / 1000, 96, 54, store.doc.theme); raf = requestAnimationFrame(f); }; f(); });
    cv.addEventListener('mouseleave', () => cancelAnimationFrame(raf));
    grid.appendChild(cv);
  }
  rows.push(grid);
  (bg.colors || []).forEach((c, i) => rows.push(row(`${t('i.color')} ${i + 1}`, colorButton(c, (v) => B(t('i.background'), (x) => { x.background.colors[i] = v || c; }), { allowNone: false }))));
  rows.push(row(t('dyn.speed'), numField(bg.speed ?? 1, { min: 0, max: 5, step: 0.25, decimals: 2, unit: '×', onChange: (v) => B(t('i.background'), (x) => { x.background.speed = v; }) })));
  return rows;
}
export { defaultDynamicFill };
