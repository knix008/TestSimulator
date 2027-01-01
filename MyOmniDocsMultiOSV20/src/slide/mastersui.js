// The master view: the masters and their layouts listed on the left, one of them on the stage; layouts and
// masters added, copied, renamed, put in order and deleted; placeholders put on them. What changes there
// reaches the slides (deck.js).
import { FOOTERS, LAYOUTS, layoutChoices, masterTarget, propagate } from './deck.js';
import { slideHtml, fitText, plainText } from './render.js';
import { freshCopies, newId } from './slideeditor.js';
import { section, row, text, toggle, buttons, actions } from '../office/panel.js';
import { showMenu } from '../ui/menu.js';
import { confirmDialog, formDialog } from '../ui/dialog.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t, getLanguage } from '../i18n.js';

const given = (arg) => (arg && typeof arg === 'object' && !(arg instanceof Element) && arg.values ? arg.values : null);
const clone = (v) => JSON.parse(JSON.stringify(v));
const PLACES = ['title', 'content', 'text', 'picture', ...FOOTERS];
const PLACE_ICONS = { title: 'slLayoutTitleOnly', content: 'slLayoutContent', text: 'slTextBox', picture: 'picture', date: 'calendar', footer: 'slHeaderFooter', slideNumber: 'slNumber' };

export function mastersPart(app, { ed, has, C, LAYOUT_ICONS }) {
  const inMaster = () => has() && ed().masterMode;
  const at = (e) => e.masterAt ?? { kind: 'master', id: '' };
  const layoutDef = (e) => (at(e).kind === 'layout' ? (e.pres.layouts ?? []).find((l) => l.id === at(e).id) : null);
  const onLayout = () => inMaster() && Boolean(layoutDef(ed()));
  const masterId = (e) => layoutDef(e)?.master ?? (at(e).kind === 'master' ? at(e).id : '') ?? '';
  const nameOf = (l) => l.name || t(`slide.layout.${l.base ?? l.id}`);
  const users = (e, id) => e.pres.slides.filter((s) => s.layout === id).length;

  /** The layouts to choose from as menu items. */
  const layoutItems = (run, checked = null) => {
    const list = layoutChoices(ed()?.pres);
    const many = new Set(list.map((l) => l.master)).size > 1;
    const item = (l) => ({ label: nameOf(l), icon: LAYOUT_ICONS[l.base], disabled: !has(), checked: checked === l.id ? true : undefined, run: () => run(l.id) });
    if (!many) return list.map(item);
    return [...new Set(list.map((l) => l.master))].map((m) => ({ label: masterName(ed(), m), icon: 'slMaster', items: list.filter((l) => l.master === m).map(item) }));
  };
  const layoutLabel = (pres, id) => { const l = layoutChoices(pres).find((x) => x.id === id); return l ? nameOf(l) : LAYOUTS.includes(id) ? t(`slide.layout.${id}`) : t('slide.layout.blank'); };
  const masterName = (e, id) => { const m = id ? (e.pres.masters ?? []).find((x) => x.id === id) : e.pres.master; return m?.name || (id ? t('slide.master') : e.pres.theme?.name || t('slide.master')); };

  // ───────────────────────── in and out of the view

  /** The masters and layouts with their placeholders go into the presentation while the view is open. */
  async function open(e) {
    const deck = await app.core('slide.deck', { pres: { ...e.pres, slides: [] }, lang: getLanguage() });
    if (!e.masterMode) return;
    if (!e.deckWas) e.deckWas = { master: e.pres.master ? clone(e.pres.master) : null, layouts: clone(e.pres.layouts ?? []), made: JSON.stringify([placesOf(deck.master), deck.layouts]) };
    e.pres.master = deck.master;
    e.pres.layouts = deck.layouts;
    if (deck.masters?.length) e.pres.masters = deck.masters;
    // Opened from a slide: its own layout shows first.
    if (!e.masterAt) e.masterAt = { kind: 'master', id: '' };
    e.render();
    app.refresh();
  }
  const placesOf = (m) => (m?.elements ?? []).filter((el) => el.placeholder);
  /** Nothing changed on them: the presentation goes back to the built-in ones. */
  function close(e) {
    const was = e.deckWas;
    e.deckWas = null;
    if (!was || JSON.stringify([placesOf(e.pres.master), e.pres.layouts ?? []]) !== was.made) return;
    if (!was.layouts.length) delete e.pres.layouts;
    if (!placesOf(was.master).length && e.pres.master) e.pres.master.elements = e.pres.master.elements.filter((el) => !el.placeholder);
  }
  function changed(e, before) { propagate(JSON.parse(before).pres, e.pres); }
  function pick(kind, id) {
    const e = ed();
    if (e.editing) e.finishEditing();
    e.masterAt = { kind, id };
    e.selection = [];
    e.render();
    app.refresh();
  }

  // ───────────────────────── the list

  function list(e, width) {
    const draw = (a) => { const s = masterTarget(e.pres, a); return slideHtml(e.pres, s, width, { master: true, placeholders: true, lang: getLanguage(), number: '#' }); };
    const now = at(e);
    const masters = [{ id: '' }, ...(e.pres.masters ?? [])];
    const item = (kind, id, name, n, cls = '') => `<div class="slide-thumb ${cls} ${now.kind === kind && (now.id ?? '') === id ? 'active' : ''}" tabindex="0" data-act="master:${kind}:${escapeHtml(id)}" data-master="${kind}:${escapeHtml(id)}" title="${escapeHtml(name)}${kind === 'layout' ? ` · ${escapeHtml(t('slide.usedBy', { n }))}` : ''}"><span class="thumb-num">${kind === 'master' ? icon('slMaster') : ''}</span><div class="thumb-cell"><div class="thumb-box">${draw({ kind, id })}</div><span class="thumb-name">${escapeHtml(name)}</span></div></div>`;
    return `<div class="slide-thumbs master-list" data-thumbs>${masters.map((m) => `${item('master', m.id, masterName(e, m.id), 0, 'master-thumb')}${(e.pres.layouts ?? []).filter((l) => (l.master ?? '') === m.id).map((l) => item('layout', l.id, nameOf(l), users(e, l.id), 'layout-thumb')).join('')}`).join('')}</div>`;
  }
  function wire(host) {
    const box = host.querySelector('.master-list');
    if (!box) return;
    box.querySelectorAll('.sp-slide').forEach((s) => fitText(s));
    box.addEventListener('contextmenu', (event) => {
      const th = event.target.closest('[data-master]');
      if (!th) return;
      event.preventDefault();
      const [kind, id] = th.dataset.master.split(':');
      pick(kind, id);
      app.contextMenu(app.menuItems(['sl.newLayout', 'sl.newMaster', 'sep', 'sl.duplicateLayout', 'sl.renameLayout', 'sl.deleteLayout', 'sep', 'sl.layoutUp', 'sl.layoutDown', 'sep', 'sl.masterView']), { left: event.clientX, top: event.clientY });
    });
    box.addEventListener('keydown', (event) => {
      if (!['ArrowDown', 'ArrowUp', 'Delete'].includes(event.key)) return;
      event.preventDefault();
      if (event.key === 'Delete') { app.run('sl.deleteLayout'); return; }
      const all = [...box.querySelectorAll('[data-master]')];
      const next = all[all.findIndex((x) => x.classList.contains('active')) + (event.key === 'ArrowDown' ? 1 : -1)];
      if (next) { const [kind, id] = next.dataset.master.split(':'); pick(kind, id); document.querySelector('#left-panel .master-list .active')?.focus(); }
    });
    box.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  }

  // ───────────────────────── layouts and masters

  const uniqueName = (names, base) => { let n = base; for (let i = 2; names.includes(n); i += 1) n = `${base} ${i}`; return n; };
  function newLayout(arg) {
    const e = ed(); const v = given(arg) ?? {};
    const own = masterId(e);
    const m = own ? e.pres.masters.find((x) => x.id === own) : e.pres.master;
    const keep = (m?.elements ?? []).filter((el) => el.placeholder && el.placeholder !== 'body');
    const id = newId('l');
    e.change('layout', () => {
      const def = { id, name: v.name || uniqueName((e.pres.layouts ?? []).map(nameOf), t('slide.newLayoutName')), base: 'titleOnly', ...(own ? { master: own } : {}), elements: freshCopies(keep) };
      const list = e.pres.layouts ??= [];
      const i = list.findIndex((l) => l.id === at(e).id);
      const lastOf = list.map((l) => l.master ?? '').lastIndexOf(own);
      list.splice(i >= 0 ? i + 1 : lastOf + 1, 0, def);
    }, { render: false });
    pick('layout', id);
  }
  function duplicate() {
    const e = ed(); const def = layoutDef(e);
    if (!def) { newMaster(null, true); return; }
    const id = newId('l');
    e.change('layout', () => { const copy = { ...clone(def), id, name: uniqueName(e.pres.layouts.map(nameOf), nameOf(def)), elements: freshCopies(def.elements) }; e.pres.layouts.splice(e.pres.layouts.indexOf(def) + 1, 0, copy); }, { render: false });
    pick('layout', id);
  }
  /** A further master with layouts of its own: a copy of the one shown (its drawing too when `whole`). */
  function newMaster(arg, whole = false) {
    const e = ed(); const from = masterId(e);
    const m = from ? e.pres.masters.find((x) => x.id === from) : e.pres.master;
    const id = newId('m');
    e.change('master', () => {
      e.pres.masters ??= [];
      const names = [masterName(e, ''), ...e.pres.masters.map((x) => x.name)];
      e.pres.masters.push({ id, name: uniqueName(names, given(arg)?.name || (whole ? masterName(e, from) : t('slide.newMasterName'))), theme: clone(m.theme ?? e.pres.theme), elements: freshCopies(whole ? m.elements : placesOf(m)) });
      e.pres.layouts.push(...e.pres.layouts.filter((l) => (l.master ?? '') === from).map((l) => ({ ...clone(l), id: newId('l'), master: id, elements: freshCopies(whole ? l.elements : l.elements.filter((x) => x.placeholder)) })));
    }, { render: false });
    pick('master', id);
  }
  async function rename(arg) {
    const e = ed(); const def = layoutDef(e);
    const current = def ? nameOf(def) : masterName(e, masterId(e));
    const v = given(arg) ?? await formDialog({ title: t('slide.renameLayout'), icon: 'slLayoutRename', fields: [{ id: 'name', label: t('slide.name'), icon: 'tag', value: current, autofocus: true }] });
    if (!v?.name?.trim()) return;
    e.change('layout', () => { if (def) def.name = v.name.trim(); else { const id = masterId(e); (id ? e.pres.masters.find((m) => m.id === id) : e.pres.master).name = v.name.trim(); } }, { render: false });
    app.refresh();
  }
  async function remove() {
    const e = ed(); const def = layoutDef(e);
    if (def) {
      if (users(e, def.id)) { app.notify('warning', t('slide.layoutInUse', { n: users(e, def.id) })); return; }
      if (e.pres.layouts.filter((l) => (l.master ?? '') === (def.master ?? '')).length < 2) { app.notify('warning', t('slide.lastLayout')); return; }
      const i = e.pres.layouts.indexOf(def);
      e.change('layout', () => { e.pres.layouts.splice(i, 1); }, { render: false });
      pick('master', def.master ?? '');
      return;
    }
    const id = masterId(e);
    if (!id) { app.notify('warning', t('slide.firstMaster')); return; }
    const used = e.pres.slides.filter((s) => e.pres.layouts.find((l) => l.id === s.layout)?.master === id).length;
    if (used) { app.notify('warning', t('slide.layoutInUse', { n: used })); return; }
    if (await confirmDialog({ title: t('slide.deleteMaster'), message: t('slide.deleteMasterAsk', { name: masterName(e, id) }), yes: t('action.delete'), no: t('action.cancel'), icon: 'trash' }) !== 'yes') return;
    e.change('master', () => { e.pres.masters = e.pres.masters.filter((m) => m.id !== id); e.pres.layouts = e.pres.layouts.filter((l) => (l.master ?? '') !== id); }, { render: false });
    pick('master', '');
  }
  function shift(d) {
    const e = ed(); const def = layoutDef(e); const list = e.pres.layouts;
    let j = list.indexOf(def) + d;
    while (list[j] && (list[j].master ?? '') !== (def.master ?? '')) j += d;
    if (!list[j]) return;
    e.change('layout', () => { const i = list.indexOf(def); [list[i], list[j]] = [list[j], list[i]]; }, { render: false });
    app.refresh();
  }

  // ───────────────────────── placeholders

  const hasPlace = (e, kind) => e.slide.elements.some((x) => x.placeholder === kind);
  function addPlace(kind) {
    const e = ed();
    const m = masterId(e) ? e.pres.masters.find((x) => x.id === masterId(e)) : e.pres.master;
    const one = ['title', ...FOOTERS].includes(kind);
    if (one && hasPlace(e, kind)) { app.notify('info', t('slide.placeThere')); return; }
    const like = (m?.elements ?? []).find((x) => x.placeholder === (one ? kind : 'body')) ?? (one ? null : { x: 60, y: 130, w: 400, h: 300, type: 'text', text: { paragraphs: [{ runs: [{ text: '', size: 24 }] }], vAlign: 'top', wrap: true } });
    const was = e.deckWas?.master?.elements?.find?.((x) => x.placeholder === kind);
    let el = like ?? was;
    if (!el) {
      const W = e.pres.width; const H = e.pres.height;
      el = kind === 'title' ? { type: 'text', x: W * 0.07, y: H * 0.055, w: W * 0.86, h: H * 0.19, text: { paragraphs: [{ runs: [{ text: t('slide.place.title'), size: 44 }] }], vAlign: 'middle', wrap: true } }
        : { type: 'text', shape: 'rect', x: { date: W * 0.069, footer: W * 0.331, slideNumber: W * 0.706 }[kind], y: H * 0.927, w: kind === 'footer' ? W * 0.337 : W * 0.225, h: H * 0.053, text: { paragraphs: [{ align: { date: 'left', footer: 'center', slideNumber: 'right' }[kind], runs: [kind === 'slideNumber' ? { text: '‹#›', field: 'slidenum', size: 12 } : { text: '', size: 12 }] }], vAlign: 'middle' } };
    }
    const copy = { ...clone(el), id: newId(), name: `${t(`slide.place.${kind}`)}` };
    copy.placeholder = kind === 'content' || kind === 'text' ? 'body' : kind;
    if (!one) {
      const n = e.slide.elements.filter((x) => x.placeholder && !FOOTERS.includes(x.placeholder) && x.placeholder !== 'title').length;
      Object.assign(copy, { w: Math.min(copy.w, e.pres.width * 0.42), h: Math.min(copy.h, e.pres.height * 0.45) });
      copy.x = Math.min(e.pres.width - copy.w - 10, copy.x + (n % 4) * 24); copy.y = Math.min(e.pres.height - copy.h - 10, copy.y + (n % 4) * 24);
      const first = clone(copy.text.paragraphs[0]);
      first.runs = [{ ...(first.runs?.[0] ?? {}), text: t(`slide.placePrompt.${kind}`) }];
      if (kind !== 'content') { delete first.bullet; delete first.marginLeft; delete first.indent; }
      copy.text.paragraphs = [first];
    }
    e.insert(copy, { label: 'placeholder' });
    app.refresh();
  }
  const placeMenu = (anchor) => showMenu(PLACES.map((k) => ({ label: t(`slide.place.${k}`), icon: PLACE_ICONS[k], disabled: ['title', ...FOOTERS].includes(k) && hasPlace(ed(), k), run: () => addPlace(k) })), anchor);

  /** The "slide" tab while masters are edited. */
  function panel(e) {
    const def = layoutDef(e);
    return section('slMaster', def ? t('slide.layout') : t('slide.master'), [
      row('tag', t('slide.name'), text('masterName', def ? nameOf(def) : masterName(e, masterId(e)))),
      def ? row('slHideMaster', t('slide.hideMaster'), toggle('layoutHideMaster', Boolean(def.hideMaster))) : '',
      def ? `<div class="insp-note">${escapeHtml(t('slide.usedBy', { n: users(e, def.id) }))}</div>` : `<div class="insp-note">${escapeHtml(t('slide.masterNote'))}</div>`,
      actions([['sl.newLayout', 'slLayoutAdd', t('slide.newLayout')], ['sl.newMaster', 'slMasterAdd', t('slide.newMaster')], ['sl.duplicateLayout', 'slLayoutCopy', t('slide.duplicateLayout')], ['sl.deleteLayout', 'slLayoutDelete', t('slide.deleteLayout')]]),
    ].join('')) + section('slPlaceholder', t('slide.placeholders'), actions([...PLACES.map((k) => [`place:${k}`, PLACE_ICONS[k], t(`slide.place.${k}`)])])) + buttons([['sl.masterView', 'slMaster', t('slide.closeMaster')]]);
  }
  function onAct(kind, arg, e) {
    if (kind === 'master') { const i = arg.indexOf(':'); pick(arg.slice(0, i), arg.slice(i + 1)); return true; }
    if (kind === 'place') { addPlace(arg); return true; }
    void e;
    return false;
  }
  function onField(key, value, input, e) {
    if (key === 'masterName') { rename({ values: { name: value } }); return true; }
    if (key === 'layoutHideMaster') { const def = layoutDef(e); if (def) { e.change('layout', () => { if (input?.checked) def.hideMaster = true; else delete def.hideMaster; }); app.renderPanels('left'); } return true; }
    return false;
  }

  const commands = {
    'sl.masterView': C('slide.masterView', 'slMaster', () => { const e = ed(); if (!e.masterMode) { const s = e.slide; e.masterAt = s?.layout && e.pres.layouts?.some((l) => l.id === s.layout) ? { kind: 'layout', id: s.layout } : { kind: 'master', id: '' }; } e.setMasterMode(!e.masterMode); }, { checked: () => inMaster() }),
    'sl.newLayout': C('slide.newLayout', 'slLayoutAdd', newLayout, { enabled: inMaster }),
    'sl.newMaster': C('slide.newMaster', 'slMasterAdd', (arg) => newMaster(arg), { enabled: inMaster }),
    'sl.duplicateLayout': C('slide.duplicateLayout', 'slLayoutCopy', () => duplicate(), { enabled: inMaster }),
    'sl.renameLayout': C('slide.renameLayout', 'slLayoutRename', rename, { enabled: inMaster }),
    'sl.deleteLayout': C('slide.deleteLayout', 'slLayoutDelete', () => remove(), { enabled: inMaster }),
    'sl.layoutUp': C('slide.layoutUp', 'slLayoutUp', () => shift(-1), { enabled: onLayout }),
    'sl.layoutDown': C('slide.layoutDown', 'slLayoutDown', () => shift(1), { enabled: onLayout }),
    'sl.placeholder': C('slide.placeholder', 'slPlaceholder', (arg) => (given(arg) ? addPlace(given(arg).kind) : placeMenu(app.anchor('sl.placeholder'))), { enabled: inMaster }),
  };
  void plainText;
  return { commands, list, wire, panel, onAct, onField, layoutItems, layoutLabel, nameOf, hooks: { openMaster: open, closeMaster: close, masterChanged: changed } };
}
