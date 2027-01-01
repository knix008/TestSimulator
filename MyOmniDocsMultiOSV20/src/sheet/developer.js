// The developer tools of the spreadsheet (Tools › Developer): controls with properties and events (a button,
// text box, list and combo box, check box, option and toggle button, spin button, scroll bar, label and
// image), design mode and the properties of a control, the two form controls label and group box, XML maps
// (a schema's elements tied to cells, data files read in and written out; crates/sheetcore/src/xmlmap.rs),
// the add-ins whose functions the cells call (add-ins.js, crates/vbahost) and recording macros with
// relative references (extras/macros.js).
//
// A control's events run the procedures of the workbook's macros named after it (CommandButton1_Click,
// TextBox1_Change, …) in any module, the sheet's own included; a button without one runs its assigned macro.

import { controlTypes, resolveRef } from './misc.js';
import { SheetEditor } from './sheeteditor.js';
import { cellName } from './refs.js';
import { bodyDialog, formRow, formRows } from '../office/common.js';
import { formDialog, confirmDialog } from '../ui/dialog.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import * as native from '../platform/native.js';
import { addinList, saveAddins, addinPayload } from './addins.js';

// ───────────────────────── the controls with properties and events

/** kind → [command, icon, name of the first one, width, height, events, caption?] */
const AX = {
  axButton: ['sh.axButton', 'shAxButton', 'CommandButton', 96, 28, ['Click'], true],
  axText: ['sh.axText', 'shAxText', 'TextBox', 120, 24, ['Change']],
  axList: ['sh.axList', 'shAxList', 'ListBox', 120, 88, ['Click', 'Change']],
  axCombo: ['sh.axCombo', 'shAxCombo', 'ComboBox', 130, 24, ['Change']],
  axCheck: ['sh.axCheck', 'shAxCheck', 'CheckBox', 110, 22, ['Click', 'Change'], true],
  axOption: ['sh.axOption', 'shAxOption', 'OptionButton', 110, 22, ['Click', 'Change'], true],
  axToggle: ['sh.axToggle', 'shAxToggle', 'ToggleButton', 96, 28, ['Click', 'Change'], true],
  axSpin: ['sh.axSpin', 'shAxSpin', 'SpinButton', 26, 42, ['Change', 'SpinUp', 'SpinDown']],
  axScroll: ['sh.axScroll', 'shAxScroll', 'ScrollBar', 140, 18, ['Change', 'Scroll']],
  axLabel: ['sh.axLabel', 'shAxLabel', 'Label', 96, 20, ['Click'], true],
  axImage: ['sh.axImage', 'shAxImage', 'Image', 96, 72, ['Click']],
};
const isAx = (ctl) => Boolean(ctl && AX[ctl.kind]);
const truthy = (v) => v === true || v === 1 || /^(true|1)$/i.test(String(v ?? ''));
const plain = (ctl) => JSON.parse(JSON.stringify(ctl));

/** What a control holds now: its linked cell's value, or its own. */
function valueOf(e, ctl) {
  const ref = resolveRef(e, ctl.link);
  if (ref) { const v = e.cell(ref.r1, ref.c1, ref.sheet)?.v; return v && typeof v === 'object' ? '' : v ?? ''; }
  return ctl.text ?? ctl.value ?? '';
}
function itemsOf(e, ctl) {
  const ref = resolveRef(e, ctl.range);
  if (!ref) return Array.isArray(ctl.items) ? ctl.items.map(String) : [];
  const out = [];
  for (let r = ref.r1; r <= Math.min(ref.r2, ref.r1 + 500); r += 1) out.push(e.cell(r, ref.c1, ref.sheet)?.d ?? '');
  return out;
}
function lookCss(ctl) {
  const css = [];
  if (ctl.backColor) css.push(`background:${ctl.backColor}`);
  if (ctl.foreColor) css.push(`color:${ctl.foreColor}`);
  if (ctl.fontName) css.push(`font-family:'${String(ctl.fontName).replace(/'/g, '')}'`);
  if (ctl.fontSize) css.push(`font-size:${Number(ctl.fontSize) * (4 / 3)}px`);
  if (ctl.fontBold) css.push('font-weight:700');
  if (ctl.fontItalic) css.push('font-style:italic');
  return css.join(';');
}

function axHtml(e, ctl) {
  const v = valueOf(e, ctl);
  const cap = escapeHtml(ctl.caption ?? '');
  const off = ctl.enabled === false ? 'disabled' : '';
  const css = `style="${escapeHtml(lookCss(ctl))}"`;
  const cls = `misc-ctl ax-ctl ax-${ctl.kind.slice(2).toLowerCase()}`;
  switch (ctl.kind) {
    case 'axButton': return `<button type="button" class="${cls}" ${css} data-ax="press" ${off}>${ctl.picture ? `<img src="${escapeHtml(ctl.picture)}" alt=""/>` : ''}<span>${cap}</span></button>`;
    case 'axToggle': return `<button type="button" class="${cls} ${truthy(v) ? 'on' : ''}" ${css} data-ax="toggle" aria-pressed="${truthy(v)}" ${off}><span>${cap}</span></button>`;
    case 'axText': return ctl.multiLine ? `<textarea class="${cls}" ${css} data-ax="text" ${off}>${escapeHtml(String(v))}</textarea>` : `<input type="text" class="${cls}" ${css} data-ax="text" value="${escapeHtml(String(v))}" ${off}/>`;
    case 'axCombo': return `<span class="${cls}" ${css}><input type="text" data-ax="text" value="${escapeHtml(String(v))}" ${off}/><button type="button" data-ax="drop" aria-label="${escapeHtml(t('sheet.dev.open'))}" ${off}>${icon('chevronDown')}</button></span>`;
    case 'axList': return `<div class="${cls}" ${css} role="listbox" tabindex="0">${itemsOf(e, ctl).map((x, i) => `<div role="option" data-ax-item="${i}" class="${String(x) === String(v) ? 'on' : ''}" aria-selected="${String(x) === String(v)}">${escapeHtml(x)}</div>`).join('')}</div>`;
    case 'axCheck': return `<label class="${cls}" ${css}><input type="checkbox" data-ax="check" ${truthy(v) ? 'checked' : ''} ${off}/><span>${cap}</span></label>`;
    case 'axOption': return `<label class="${cls}" ${css}><input type="radio" data-ax="option" ${truthy(v) ? 'checked' : ''} ${off}/><span>${cap}</span></label>`;
    case 'axSpin': return `<span class="${cls}" ${css}><button type="button" data-ax="up" aria-label="+" ${off}>${icon('chevronUp')}</button><button type="button" data-ax="down" aria-label="−" ${off}>${icon('chevronDown')}</button></span>`;
    case 'axScroll': return `<input type="range" class="${cls}" ${css} data-ax="range" min="${ctl.min ?? 0}" max="${ctl.max ?? 100}" step="${ctl.step ?? 1}" value="${Number(v) || 0}" ${off}/>`;
    case 'axLabel': return `<span class="${cls}" ${css} data-ax="press">${cap}</span>`;
    default: return `<span class="${cls}" ${css} data-ax="press">${ctl.picture ? `<img src="${escapeHtml(ctl.picture)}" alt="${escapeHtml(ctl.alt ?? '')}"/>` : icon('picture')}</span>`;
  }
}

/** Where `go` runs the macros of the events (set by the part). */
let fireEvent = null;

/** Writes a control's value (its linked cell, or itself) and tells its events. */
async function setValue(e, ctl, v, events = ['Change']) {
  const ops = [];
  const put = (c, x) => {
    const ref = resolveRef(e, c.link);
    if (ref) {
      let input = typeof x === 'boolean' ? (x ? 'TRUE' : 'FALSE') : String(x);
      if (/^[=+-]/.test(input) && typeof x === 'string') input = `'${input}`;
      ops.push({ op: 'set', sheet: ref.sheet, r: ref.r1, c: ref.c1, input });
    } else {
      const next = plain(c);
      if (typeof x === 'string') next.text = x; else next.value = typeof x === 'boolean' ? Number(x) : x;
      ops.push({ op: 'control', sheet: e.sheetIndex, id: c.id, control: next });
    }
  };
  put(ctl, v);
  // Option buttons of a group: one is on.
  if (ctl.kind === 'axOption' && v === true) for (const o of e.sheet.controls ?? []) if (o.kind === 'axOption' && o.id !== ctl.id && (o.groupName ?? '') === (ctl.groupName ?? '') && truthy(valueOf(e, o))) put(o, false);
  await e.apply('controlValue', ops);
  for (const what of events) await fireEvent?.(e, ctl, what);
}

let openList = null;
function closeList() { openList?.remove(); openList = null; }

function axBind(e, ctl, body) {
  const live = !e.designMode && ctl.enabled !== false;
  // Out of design mode a press uses the control; in design mode it selects and moves it.
  body.querySelectorAll('.ax-ctl').forEach((el) => el.addEventListener('pointerdown', (ev) => { if (live && !ev.ctrlKey && !ev.metaKey) ev.stopPropagation(); }));
  if (!live) return;
  const now = () => (e.sheet.controls ?? []).find((x) => x.id === ctl.id) ?? ctl;
  for (const el of body.querySelectorAll('[data-ax]')) {
    const what = el.dataset.ax;
    if (what === 'press') el.addEventListener('click', () => fireEvent?.(e, now(), 'Click'));
    else if (what === 'toggle') el.addEventListener('click', () => setValue(e, now(), !truthy(valueOf(e, now())), ['Click', 'Change']));
    else if (what === 'check') el.addEventListener('change', () => setValue(e, now(), el.checked, ['Click', 'Change']));
    else if (what === 'option') el.addEventListener('change', () => { if (el.checked) setValue(e, now(), true, ['Click', 'Change']); });
    else if (what === 'text') {
      el.addEventListener('change', () => setValue(e, now(), el.value));
      el.addEventListener('keydown', (ev) => { ev.stopPropagation(); if (ev.key === 'Enter' && el.tagName === 'INPUT') el.blur(); });
    } else if (what === 'range') el.addEventListener('change', () => setValue(e, now(), Number(el.value), ['Change', 'Scroll']));
    else if (what === 'up' || what === 'down') {
      el.addEventListener('click', () => {
        const c = now(); const step = Number(c.step ?? 1) || 1;
        const next = Math.max(Number(c.min ?? 0), Math.min(Number(c.max ?? 100), (Number(valueOf(e, c)) || 0) + (what === 'up' ? step : -step)));
        setValue(e, c, next, ['Change', what === 'up' ? 'SpinUp' : 'SpinDown']);
      });
    } else if (what === 'drop') {
      el.addEventListener('click', () => {
        if (openList) { closeList(); return; }
        const items = itemsOf(e, now());
        const box = el.parentElement.getBoundingClientRect();
        openList = document.createElement('div');
        openList.className = 'ax-drop';
        openList.setAttribute('role', 'listbox');
        Object.assign(openList.style, { left: `${box.left}px`, top: `${box.bottom}px`, minWidth: `${box.width}px` });
        openList.innerHTML = items.map((x, i) => `<div role="option" data-ax-item="${i}">${escapeHtml(x)}</div>`).join('') || `<div class="muted">${escapeHtml(t('sheet.dev.noItems'))}</div>`;
        openList.addEventListener('pointerdown', (ev) => ev.stopPropagation());
        openList.addEventListener('click', (ev) => { const it = ev.target.closest('[data-ax-item]'); if (!it) return; closeList(); setValue(e, now(), items[Number(it.dataset.axItem)]); });
        document.body.append(openList);
        setTimeout(() => addEventListener('pointerdown', closeList, { once: true }), 0);
      });
    }
  }
  const list = body.querySelector('.ax-list');
  if (list) list.addEventListener('click', (ev) => { const it = ev.target.closest('[data-ax-item]'); if (it) setValue(e, now(), itemsOf(e, now())[Number(it.dataset.axItem)], ['Click', 'Change']); });
}

for (const kind of Object.keys(AX)) controlTypes[kind] = { html: axHtml, bind: axBind };

/** A name no control of the workbook has yet: CommandButton1, CommandButton2 … */
function freshName(e, base) {
  const taken = new Set(e.book.sheets.flatMap((s) => (s.controls ?? []).map((c) => String(c.name ?? '').toLowerCase())));
  let n = 1;
  while (taken.has(`${base}${n}`.toLowerCase())) n += 1;
  return `${base}${n}`;
}

const newId = (prefix) => `${prefix}${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
const VBA_NAME = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;

// ───────────────────────── XML text and files

const textOf = (b64) => new TextDecoder().decode(native.fromBase64(b64));
const b64Of = (text) => native.toBase64(new TextEncoder().encode(text));

export function developerPart({ app, ed, S, has, C }) {
  const sel = () => ed().sel.active;
  const selectedCtl = () => { const e = ed(); const o = e?.selectedObject; return o?.kind === 'control' ? (e.sheet.controls ?? []).find((c) => c.id === o.id) ?? null : null; };
  const anyMaps = () => has() && (ed().book.sheets[0]?.bookMisc?.xmlMaps ?? []).length > 0;
  const mapsOf = (e) => e.book.sheets[0]?.bookMisc?.xmlMaps ?? [];

  async function pickFile(extensions) {
    const queued = globalThis.__miscFiles?.shift?.();
    if (queued) return queued;
    const [file] = await native.chooseFiles([{ name: extensions.join(', ').toUpperCase(), extensions }], { multiple: false });
    if (!file) return null;
    return { name: native.baseName(file.path), data: await native.readBase64(file) };
  }

  // ── the events

  fireEvent = async (e, ctl, what) => {
    if (e.designMode || ctl.enabled === false) return;
    const proc = `${ctl.name ?? ''}_${what}`.toLowerCase();
    try {
      const [{ H }, vba, macros] = await Promise.all([import('../extras/host.js'), import('../extras/vba.js'), import('../extras/macros.js')]);
      const doc = H.activeDoc();
      if (ctl.name && doc?.editor === e && vba.hasVba(doc)) {
        const s = await vba.load(doc);
        const p = (s.procs ?? []).find((x) => x.name.toLowerCase() === proc);
        if (p) { await macros.runVba(doc, `${p.module}.${p.name}`); return; }
      }
    } catch (error) { app.notify('error', String(error?.message ?? error)); return; }
    if (what === 'Click' && ctl.macro) app.runMacro(ctl.macro);
  };

  // ── design mode, inserting, properties

  function setDesign(on) {
    const e = ed();
    e.designMode = on;
    closeList();
    e.objects?.classList.toggle('design-mode', on);
    for (const el of e.objects?.querySelectorAll('.sheet-control') ?? []) delete el.dataset.sig;
    e.placeObjects();
    app.refresh();
  }

  async function insertAx(kind) {
    const e = ed();
    const [, , base, w, h, , captioned] = AX[kind];
    const { r, c } = sel();
    const id = newId('ax');
    const name = freshName(e, base);
    const ctl = { id, kind, name, x: Math.round(e.geo.x(c) / e.zoom) + 4, y: Math.round(e.geo.y(r) / e.zoom) + 2, w, h, caption: captioned ? name : '' };
    if (kind === 'axSpin' || kind === 'axScroll') Object.assign(ctl, { min: 0, max: 100, step: 1, value: 0, ...(kind === 'axScroll' ? { page: 10 } : {}) });
    if (kind === 'axList' || kind === 'axCombo') ctl.text = '';
    if (!e.designMode) setDesign(true);
    await e.apply('insertControl', [{ op: 'control', sheet: S(), id, control: ctl }]);
    e.selectObject({ kind: 'control', id });
  }

  async function insertForm(kind) {
    const e = ed();
    const { r, c } = sel();
    const id = newId('k');
    const [w, h] = kind === 'label' ? [96, 20] : [170, 110];
    const ctl = { id, kind, x: Math.round(e.geo.x(c) / e.zoom) + 4, y: Math.round(e.geo.y(r) / e.zoom) + 2, w, h, caption: t(kind === 'label' ? 'sheet.dev.labelText' : 'sheet.dev.groupText') };
    await e.apply('insertControl', [{ op: 'control', sheet: S(), id, control: ctl }]);
    e.selectObject({ kind: 'control', id });
  }

  async function properties() {
    const e = ed();
    const ctl = selectedCtl();
    if (!isAx(ctl)) return;
    const k = ctl.kind;
    const val = (box, key) => { const el = box.querySelector(`[data-ap="${key}"]`); return !el ? undefined : el.type === 'checkbox' ? el.checked : el.value; };
    const txt = (key, glyph, value, hint = '') => formRow(glyph, t(`sheet.dev.p.${key}`), `<input type="text" data-ap="${key}" value="${escapeHtml(value ?? '')}" placeholder="${escapeHtml(hint)}"/>`);
    const numRow = (key, glyph, value) => formRow(glyph, t(`sheet.dev.p.${key}`), `<input type="number" data-ap="${key}" value="${escapeHtml(String(value ?? ''))}"/>`);
    const tick = (key, glyph, on) => formRow(glyph, t(`sheet.dev.p.${key}`), `<input type="checkbox" data-ap="${key}" ${on ? 'checked' : ''}/>`);
    const colorRow = (key, glyph, value, fallback) => formRow(glyph, t(`sheet.dev.p.${key}`), `<input type="color" data-ap="${key}" value="${escapeHtml(value ?? fallback)}"/>`);
    const events = AX[k][5].map((x) => `${ctl.name}_${x}`).join(', ');
    let picture = ctl.picture ?? '';
    const rows = [
      txt('name', 'tag', ctl.name),
      AX[k][6] ? txt('caption', 'textTool', ctl.caption) : '',
      txt('link', 'link', ctl.link, '$B$2'),
      ['axList', 'axCombo'].includes(k) ? txt('range', 'table', ctl.range, '$D$1:$D$9') : '',
      ['axText', 'axCombo', 'axList'].includes(k) && !ctl.link ? txt('text', 'textTool', ctl.text) : '',
      ...(['axSpin', 'axScroll'].includes(k) ? [numRow('min', 'shAxSpin', ctl.min ?? 0), numRow('max', 'shAxSpin', ctl.max ?? 100), numRow('step', 'shAxScroll', ctl.step ?? 1), ...(k === 'axScroll' ? [numRow('page', 'shAxScroll', ctl.page ?? 10)] : [])] : []),
      k === 'axOption' ? txt('groupName', 'shAxOption', ctl.groupName) : '',
      k === 'axText' ? tick('multiLine', 'listNumber', ctl.multiLine) : '',
      tick('enabled', 'check', ctl.enabled !== false),
      tick('visible', 'eye', ctl.invisible !== true),
      colorRow('backColor', 'fillColor', ctl.backColor, '#ffffff'),
      colorRow('foreColor', 'textColor', ctl.foreColor, '#000000'),
      txt('fontName', 'font', ctl.fontName, 'Arial'),
      numRow('fontSize', 'font', ctl.fontSize ?? ''),
      tick('fontBold', 'bold', ctl.fontBold),
      tick('fontItalic', 'italic', ctl.fontItalic),
      ['axImage', 'axButton'].includes(k) ? formRow('picture', t('sheet.dev.p.picture'), `<span class="ax-pic-row"><button type="button" class="btn" data-ap-pic="load">${icon('picture')}<span>${escapeHtml(t('sheet.dev.loadPicture'))}</span></button><button type="button" class="btn" data-ap-pic="clear">${icon('clear')}<span>${escapeHtml(t('sheet.dev.clearPicture'))}</span></button></span>`) : '',
      txt('alt', 'shMiscAltText', ctl.alt),
      `<div class="insp-note muted" data-ap-events>${escapeHtml(t('sheet.dev.eventsNote', { names: events }))}</div>`,
    ].filter(Boolean);
    const v = await bodyDialog({
      title: t('sheet.dev.propsTitle', { name: ctl.name }), glyph: 'shDevProps', width: 480, body: formRows(rows, 140),
      onMount: (box) => {
        box.addEventListener('click', async (ev) => {
          const b = ev.target.closest('[data-ap-pic]');
          if (!b) return;
          if (b.dataset.apPic === 'clear') { picture = ''; return; }
          const f = await pickFile(['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'bmp']);
          if (f) picture = `data:image/${({ jpg: 'jpeg', svg: 'svg+xml' })[native.extOf(f.name)] ?? native.extOf(f.name)};base64,${f.data}`;
        });
      },
      read: (box) => {
        const next = plain(ctl);
        const name = String(val(box, 'name') ?? '').trim();
        if (!VBA_NAME.test(name)) { app.notify('warning', t('sheet.dev.badName', { name })); return null; }
        if (name.toLowerCase() !== String(ctl.name).toLowerCase() && e.book.sheets.some((s) => (s.controls ?? []).some((c) => String(c.name ?? '').toLowerCase() === name.toLowerCase()))) { app.notify('warning', t('sheet.dev.nameTaken', { name })); return null; }
        next.name = name;
        for (const key of ['caption', 'link', 'range', 'text', 'groupName', 'fontName', 'alt']) {
          const x = val(box, key);
          if (x === undefined) continue;
          if (String(x).trim() || key === 'caption' || key === 'text') next[key] = key === 'caption' || key === 'text' ? String(x) : String(x).trim(); else delete next[key];
        }
        for (const key of ['min', 'max', 'step', 'page', 'fontSize']) { const x = val(box, key); if (x === undefined) continue; if (String(x).trim() === '') delete next[key]; else next[key] = Number(x); }
        for (const key of ['multiLine', 'fontBold', 'fontItalic']) { const x = val(box, key); if (x !== undefined) { if (x) next[key] = true; else delete next[key]; } }
        if (val(box, 'enabled') === false) next.enabled = false; else delete next.enabled;
        if (val(box, 'visible') === false) next.invisible = true; else delete next.invisible;
        const back = val(box, 'backColor'); const fore = val(box, 'foreColor');
        if (back && (back !== '#ffffff' || ctl.backColor)) next.backColor = back;
        if (fore && (fore !== '#000000' || ctl.foreColor)) next.foreColor = fore;
        if (picture) next.picture = picture; else delete next.picture;
        if (next.link && !resolveRef(e, next.link)) { app.notify('warning', t('sheet.misc.badRef', { ref: next.link })); return null; }
        if (next.range && !resolveRef(e, next.range)) { app.notify('warning', t('sheet.misc.badRef', { ref: next.range })); return null; }
        return next;
      },
    });
    if (v) await e.apply('controlProperties', [{ op: 'control', sheet: S(), id: ctl.id, control: v }]);
  }

  // ── XML maps

  async function chooseMap(title, glyph) {
    const e = ed();
    const list = mapsOf(e);
    if (!list.length) { app.notify('info', t('sheet.dev.noMaps')); return null; }
    if (list.length === 1) return list[0];
    const v = await formDialog({ title, icon: glyph, fields: [{ id: 'map', label: t('sheet.dev.map'), icon: 'shXmlSource', type: 'select', value: list[0].name, options: list.map((m) => [m.name, m.name]) }] });
    return v ? list.find((m) => m.name === v.map) : null;
  }

  async function addMap() {
    const e = ed();
    const f = await pickFile(['xsd', 'xml']);
    if (!f) return;
    let schema;
    try { schema = await app.core('sheet.xmlSchema', { data: textOf(f.data) }); } catch (error) { app.notify('error', String(error?.message ?? error).replace(/^invalid:\s*/, '')); return; }
    const taken = new Set(mapsOf(e).map((m) => m.name.toLowerCase()));
    let name = `${schema.root}_Map`;
    for (let n = 2; taken.has(name.toLowerCase()); n += 1) name = `${schema.root}_Map${n}`;
    await e.apply('xmlMap', [{ op: 'xmlMap', name, map: { name, root: schema.root, namespace: schema.namespace, elements: schema.elements, links: [] } }]);
    app.notify('success', t('sheet.dev.mapAdded', { name, n: schema.elements.length }));
    await xmlSource(name);
  }

  /** The XML Source window: the map's elements, each with the cell it goes to. */
  async function xmlSource(name = null) {
    const e = ed();
    if (!mapsOf(e).length) { await addMap(); return; }
    const map = name ? mapsOf(e).find((m) => m.name === name) : await chooseMap(t('sheet.dev.xmlSource'), 'shXmlSource');
    if (!map) return;
    const sheetName = e.sheet.name;
    const linkText = (l) => (l.sheet === sheetName ? cellName(l.r, l.c) : `'${l.sheet.replace(/'/g, "''")}'!${cellName(l.r, l.c)}`);
    const inList = (p) => map.elements.some((x) => x.repeating && (p === x.path || p.startsWith(`${x.path}/`)));
    const here = cellName(sel().r, sel().c);
    const rows = map.elements.map((el) => {
      const link = map.links.find((l) => l.path === el.path);
      const glyph = el.attribute ? 'tag' : !el.leaf ? 'folder' : inList(el.path) ? 'shXmlList' : 'shXmlCell';
      const label = `<span class="xs-name" style="padding-inline-start:${el.depth * 14}px">${icon(glyph)}<span>${escapeHtml(el.attribute ? `@${el.name}` : el.name)}</span>${el.repeating ? `<span class="muted"> ${escapeHtml(t('sheet.dev.repeating'))}</span>` : ''}</span>`;
      const control = el.leaf ? `<input type="text" data-xs="${escapeHtml(el.path)}" value="${escapeHtml(link ? linkText(link) : '')}" placeholder="${escapeHtml(here)}" aria-label="${escapeHtml(el.name)}"/><button type="button" class="btn icon-only" data-xs-here="${escapeHtml(el.path)}" title="${escapeHtml(t('sheet.dev.toActive', { cell: here }))}" aria-label="${escapeHtml(t('sheet.dev.toActive', { cell: here }))}">${icon('shXmlCell')}</button>` : '';
      return `<div class="row xs-row"><span class="row-label">${label}</span><span class="row-control">${control}</span></div>`;
    });
    const body = `<div class="insp-note muted">${escapeHtml(t('sheet.dev.xmlSourceNote', { name: map.name }))}</div><div class="form-rows xs-tree" style="--label-col:220px">${rows.join('')}</div>`;
    const v = await bodyDialog({
      title: t('sheet.dev.xmlSource'), glyph: 'shXmlSource', width: 560, body,
      onMount: (box) => box.addEventListener('click', (ev) => { const b = ev.target.closest('[data-xs-here]'); if (!b) return; const input = [...box.querySelectorAll('[data-xs]')].find((x) => x.dataset.xs === b.dataset.xsHere); if (input) input.value = here; }),
      read: (box) => {
        const links = [];
        for (const input of box.querySelectorAll('[data-xs]')) {
          const text = input.value.trim();
          if (!text) continue;
          const ref = resolveRef(e, text);
          if (!ref || ref.r1 !== ref.r2 || ref.c1 !== ref.c2) { app.notify('warning', t('sheet.misc.badRef', { ref: text })); return null; }
          if (links.some((l) => l.sheet === e.book.sheets[ref.sheet].name && l.r === ref.r1 && l.c === ref.c1)) { app.notify('warning', t('sheet.dev.cellTwice', { ref: text })); return null; }
          links.push({ path: input.dataset.xs, sheet: e.book.sheets[ref.sheet].name, r: ref.r1, c: ref.c1, si: ref.sheet });
        }
        return links;
      },
    });
    if (!v) return;
    // A list's cell is its heading: the element's name goes there when it is empty.
    const heads = v.filter((l) => inList(l.path) && !e.cell(l.r, l.c, l.si)?.d).map((l) => ({ op: 'set', sheet: l.si, r: l.r, c: l.c, input: map.elements.find((x) => x.path === l.path)?.name ?? '' }));
    await e.apply('xmlMap', [{ op: 'xmlMap', name: map.name, map: { ...map, links: v.map(({ si: _si, ...l }) => l) } }, ...heads]);
  }

  async function xmlImport() {
    const e = ed();
    const map = await chooseMap(t('sheet.dev.xmlImport'), 'shXmlImport');
    if (!map) return;
    if (!map.links.length) { app.notify('info', t('sheet.dev.nothingMapped')); return; }
    const f = await pickFile(['xml']);
    if (!f) return;
    try {
      const r = await app.core('sheet.xmlImport', { id: e.id, map: map.name, data: textOf(f.data) });
      if (r.ops.length) await e.apply('xmlImport', r.ops);
    } catch (error) { app.notify('error', String(error?.message ?? error).replace(/^invalid:\s*/, '')); }
  }

  async function xmlExport() {
    const e = ed();
    const map = await chooseMap(t('sheet.dev.xmlExport'), 'shXmlExport');
    if (!map) return;
    if (!map.links.length) { app.notify('info', t('sheet.dev.nothingMapped')); return; }
    const { xml } = await app.core('sheet.xmlExport', { id: e.id, map: map.name });
    if (await app.saveBytesAs(`${map.root}.xml`, b64Of(xml), [{ name: 'XML', extensions: ['xml'] }])) app.notify('success', t('sheet.dev.exported', { name: map.name }));
  }

  async function deleteMap() {
    const e = ed();
    const map = await chooseMap(t('sheet.dev.xmlDelete'), 'shXmlDelete');
    if (!map) return;
    const a = await confirmDialog({ title: t('sheet.dev.xmlDelete'), message: t('sheet.dev.xmlDeleteAsk', { name: map.name }), yes: t('action.delete'), icon: 'shXmlDelete' });
    if (a === 'yes') await e.apply('xmlMap', [{ op: 'xmlMap', name: map.name, map: null }]);
  }

  // ── add-ins

  const registered = new Set();
  let touched = false;
  async function register(e) {
    const [{ H }, vba] = await Promise.all([import('../extras/host.js'), import('../extras/vba.js')]);
    const doc = H.activeDoc();
    if (doc?.editor !== e) return null;
    const data = vba.hasVba(doc) && doc.macrosEnabled !== false ? vba.projectOf(doc) : '';
    const r = await app.core('vba.functions', { book: e.id, data: data ?? '', addins: addinPayload() });
    if (r.delta) { e.merge(r.delta); e.tellViews?.(r.delta); }
    return r.functions ?? [];
  }
  SheetEditor.hooks.over.push((e) => {
    if (registered.has(e.id) || (!touched && !addinPayload().length)) return;
    registered.add(e.id);
    queueMicrotask(() => register(e).then((r) => { if (r === null) registered.delete(e.id); }).catch(() => registered.delete(e.id)));
  });

  async function addins() {
    let list = addinList();
    const rowsHtml = () => (list.length ? list.map((a, i) => `<div class="row addin-row"><span class="row-label"><label class="addin-on"><input type="checkbox" data-addin-on="${i}" ${a.on ? 'checked' : ''}/>${icon('shAddins')}<span>${escapeHtml(a.name)}</span></label></span><span class="row-control"><span class="muted addin-fns">${escapeHtml((a.functions ?? []).join(', ') || t('sheet.dev.noFunctions'))}</span><button type="button" class="btn icon-only" data-addin-drop="${i}" title="${escapeHtml(t('sheet.dev.removeAddin'))}" aria-label="${escapeHtml(t('sheet.dev.removeAddin'))}">${icon('trash')}</button></span></div>`).join('') : `<div class="insp-note muted">${escapeHtml(t('sheet.dev.noAddins'))}</div>`);
    const body = `<div class="insp-note muted">${escapeHtml(t('sheet.dev.addinsNote'))}</div><div class="form-rows" data-addin-list style="--label-col:200px">${rowsHtml()}</div><div class="addin-actions"><button type="button" class="btn" data-addin-add>${icon('folderOpen')}<span>${escapeHtml(t('sheet.dev.addAddin'))}</span></button></div>`;
    const keepTicks = (box) => { for (const c of box.querySelectorAll('[data-addin-on]')) list[Number(c.dataset.addinOn)].on = c.checked; };
    const v = await bodyDialog({
      title: t('sheet.dev.addins'), glyph: 'shAddins', width: 560, body,
      onMount: (box) => box.addEventListener('click', async (ev) => {
        const drop = ev.target.closest('[data-addin-drop]');
        const add = ev.target.closest('[data-addin-add]');
        if (!drop && !add) return;
        keepTicks(box);
        if (drop) list.splice(Number(drop.dataset.addinDrop), 1);
        if (add) {
          const f = await pickFile(['xlam', 'xlsm', 'xlsb', 'bas', 'bin']);
          if (!f) return;
          try {
            const info = await app.core('vba.addinInfo', { name: f.name, data: f.data });
            list = [...list.filter((a) => a.name !== f.name), { name: f.name, data: f.data, on: true, functions: info.functions }];
          } catch (error) { app.notify('warning', t('sheet.dev.badAddin', { name: f.name, why: String(error?.message ?? error).replace(/^vba:\s*/, '') })); return; }
        }
        box.querySelector('[data-addin-list]').innerHTML = rowsHtml();
      }),
      read: (box) => { keepTicks(box); return list; },
    });
    if (!v) return;
    saveAddins(v);
    touched = true;
    registered.clear();
    const fns = await register(ed()).catch((error) => { app.notify('error', String(error?.message ?? error)); return null; });
    if (fns) registered.add(ed().id);
    ed().draw();
    app.notify('info', t('sheet.dev.addinsOn', { n: v.filter((a) => a.on).length, f: v.filter((a) => a.on).reduce((n, a) => n + (a.functions?.length ?? 0), 0) }));
  }

  // ── relative recording

  let recordsRelative = false;
  async function toggleRelative() {
    const macros = await import('../extras/macros.js');
    macros.setRelative(!macros.recordsRelative());
    recordsRelative = macros.recordsRelative();
    app.refresh();
  }

  // ── commands and menus

  const commands = {
    'sh.designMode': C('sheet.dev.designMode', 'shDevDesign', () => setDesign(!ed().designMode), { checked: () => has() && Boolean(ed().designMode) }),
    'sh.controlProps': C('sheet.dev.properties', 'shDevProps', () => properties(), { enabled: () => has() && isAx(selectedCtl()) }),
    'sh.ctlLabel': C('sheet.dev.ctlLabel', 'shCtlLabel', () => insertForm('label')),
    'sh.ctlGroup': C('sheet.dev.ctlGroup', 'shCtlGroup', () => insertForm('group')),
    'sh.xmlSource': C('sheet.dev.xmlSource', 'shXmlSource', () => xmlSource()),
    'sh.xmlAddMap': C('sheet.dev.xmlAddMap', 'shXmlAdd', () => addMap()),
    'sh.xmlImport': C('sheet.dev.xmlImport', 'shXmlImport', () => xmlImport(), { enabled: anyMaps }),
    'sh.xmlExport': C('sheet.dev.xmlExport', 'shXmlExport', () => xmlExport(), { enabled: anyMaps }),
    'sh.xmlDeleteMap': C('sheet.dev.xmlDelete', 'shXmlDelete', () => deleteMap(), { enabled: anyMaps }),
    'sh.addins': C('sheet.dev.addins', 'shAddins', () => addins()),
    'sh.recordRelative': C('sheet.dev.recordRelative', 'shRecordRelative', () => toggleRelative(), { checked: () => recordsRelative }),
  };
  for (const [kind, [id, glyph]] of Object.entries(AX)) commands[id] = C(`sheet.dev.${kind}`, glyph, () => insertAx(kind));

  function extendMenus(m, menuItems) {
    const dev = {
      label: t('sheet.dev.menu'), icon: 'shDevMenu',
      items: [
        ...menuItems(['sh.recordRelative', 'sh.addins', 'sep', 'sh.designMode', 'sh.controlProps']),
        { label: t('sheet.dev.axMenu'), icon: 'shAxButton', items: menuItems(Object.values(AX).map((x) => x[0])) },
        { label: t('sheet.dev.formMenu'), icon: 'shMiscCheckbox', items: menuItems(['sh.ctlButton', 'sh.ctlCheckbox', 'sh.ctlOption', 'sh.ctlDropdown', 'sh.ctlListbox', 'sh.ctlSpin', 'sh.ctlScroll', 'sh.ctlLabel', 'sh.ctlGroup']) },
        'sep',
        { label: t('sheet.dev.xmlMenu'), icon: 'shXmlSource', items: menuItems(['sh.xmlSource', 'sh.xmlAddMap', 'sep', 'sh.xmlImport', 'sh.xmlExport', 'sep', 'sh.xmlDeleteMap']) },
      ],
    };
    return { ...m, tools: [...(m.tools ?? []), dev] };
  }
  const cellMenuItems = () => [];
  const objectMenuItems = (e) => (isAx(selectedCtl()) && e.selectedObject ? [...app.menuItems(['sh.controlProps', 'sh.designMode']), 'sep'] : []);
  return { commands, extendMenus, cellMenuItems, objectMenuItems };
}
