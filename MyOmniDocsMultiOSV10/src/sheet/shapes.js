// Shapes, text boxes, lines, diagrams, icons, equations, decorative text, ink and pictures on a sheet.
// The layer over the cells (shapelayer.js) is the presentation's editor, so its commands, dialogs and format
// panel are the presentation's too (slide/slideui.js, slide/drawing.js): they get an `app` whose active
// editor is that layer, and their commands are offered here under the spreadsheet's names. Only what a sheet
// adds is written here: how an object follows its cells, texts taken from a cell, and pictures in cells.
import { slideKind } from '../slide/slideui.js';
import { plainText } from '../slide/render.js';
import { walk } from '../slide/slideeditor.js';
import { openSymbols } from '../ui/symbolwindow.js';
import { formDialog } from '../ui/dialog.js';
import { section, row, text, select, toggle, empty } from '../office/panel.js';
import { showMenu } from '../ui/menu.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { cellName } from './refs.js';
import { resolveRef } from './misc.js';
import { t } from '../i18n.js';

/** The presentation's command → [the spreadsheet's, another icon when its own is taken here]. */
const MAPPED = {
  'sl.drawText': ['sh.textBox', 'slTextBox'], 'sl.shape': ['sh.shape'], 'sl.line': ['sh.line'], 'sl.arrow': ['sh.arrow'], 'sl.connector': ['sh.connector'],
  'sl.diagram': ['sh.diagram'], 'sl.diagramLayout': ['sh.diagramLayout'], 'sl.diagramColors': ['sh.diagramColors'], 'sl.diagramText': ['sh.diagramText'],
  'sl.diagramAddNode': ['sh.diagramAddNode'], 'sl.diagramDeleteNode': ['sh.diagramDeleteNode'], 'sl.diagramPromote': ['sh.diagramPromote'], 'sl.diagramDemote': ['sh.diagramDemote'],
  'sl.object': ['sh.object'], 'sl.openObject': ['sh.openObject'], 'sl.saveObject': ['sh.saveObject'],
  'sl.icons': ['sh.icons'], 'sl.equation': ['sh.equation'], 'sl.ink': ['sh.ink'], 'sl.inkToText': ['sh.inkToText'],
  'sl.inkPencil': ['sh.inkPencil'], 'sl.inkLasso': ['sh.inkLasso'], 'sl.inkActionPen': ['sh.inkActionPen'], 'sl.inkToShape': ['sh.inkToShape'], 'sl.inkRuler': ['sh.inkRuler'], 'sl.inkReplay': ['sh.inkReplay'], 'sl.inkToMath': ['sh.inkToMath'], 'sl.wordArt': ['sh.wordArt'], 'sl.textEffects': ['sh.textEffects'],
  'sl.fill': ['sh.shapeFill', 'spFill'], 'sl.outline': ['sh.shapeOutline'], 'sl.outlineWidth': ['sh.shapeOutlineWidth'], 'sl.shadow': ['sh.shapeShadow'], 'sl.changeShape': ['sh.changeShape'],
  'sl.bringFront': ['sh.bringFront'], 'sl.bringForward': ['sh.bringForward'], 'sl.sendBackward': ['sh.sendBackward'], 'sl.sendBack': ['sh.sendBack'],
  'sl.alignObjLeft': ['sh.alignObjLeft'], 'sl.alignObjCenter': ['sh.alignObjCenter'], 'sl.alignObjRight': ['sh.alignObjRight'],
  'sl.alignObjTop': ['sh.alignObjTop'], 'sl.alignObjMiddle': ['sh.alignObjMiddle'], 'sl.alignObjBottom': ['sh.alignObjBottom'],
  'sl.distributeH': ['sh.distributeH'], 'sl.distributeV': ['sh.distributeV'],
  'sl.group': ['sh.groupShapes', 'spGroup'], 'sl.ungroup': ['sh.ungroupShapes', 'spUngroup'],
  'sl.rotateRight': ['sh.rotateRight'], 'sl.rotateLeft': ['sh.rotateLeft'], 'sl.flipH': ['sh.flipH'], 'sl.flipV': ['sh.flipV'],
  'sl.lock': ['sh.lockShape'], 'sl.duplicate': ['sh.duplicateShape'], 'sl.delete': ['sh.deleteShape'], 'sl.editText': ['sh.editShapeText'],
  'sl.bullets': ['sh.shapeBullets'], 'sl.numbering': ['sh.shapeNumbering'],
  'sl.letter': ['sh.shapeLetter'], 'sl.paragraph': ['sh.shapeParagraph'], 'sl.listOptions': ['sh.shapeListOptions'],
  'sl.cropPicture': ['sh.cropPicture'], 'sl.cutShape': ['sh.cutShape'], 'sl.pictureLook': ['sh.pictureLook'],
};
/** Commands the sheet has already: on a selected shape they do the presentation's. */
const SHARED = {
  'sh.bold': 'sl.bold', 'sh.italic': 'sl.italic', 'sh.underline': 'sl.underline', 'sh.strike': 'sl.strike', 'sh.fontGrow': 'sl.fontGrow', 'sh.fontShrink': 'sl.fontShrink',
  'sh.textColor': 'sl.textColor', 'sh.fillColor': 'sl.fill', 'sh.alignLeft': 'sl.alignLeft', 'sh.alignCenter': 'sl.alignCenter', 'sh.alignRight': 'sl.alignRight',
  'sh.link': 'sl.link', 'sh.altText': 'sl.altText', 'sh.fillDown': 'sl.duplicate', 'sh.clearFormats': 'sl.clearFormat',
};
const PLACEMENTS = [['', 'spMoveSize', 'sheet.sp.moveSize'], ['oneCell', 'spMoveOnly', 'sheet.sp.moveOnly'], ['absolute', 'spStay', 'sheet.sp.stay']];
const given = (arg) => (arg && typeof arg === 'object' && !(arg instanceof Element) && arg.values ? arg.values : null);
const dataUrl = (file) => new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file); });
const PT = 0.75;

export function shapesPart({ app, ed, S, has, C, panelState }) {
  const layer = () => ed()?.shapes ?? null;
  const on = () => Boolean(has() && ed().onShapes);
  const first = () => layer()?.selected?.[0];

  // ───────────────────────── the presentation's commands on the layer

  const back = Object.fromEntries(Object.entries(SHARED).map(([sh, sl]) => [sl, sh]));
  const idOf = (id) => MAPPED[id]?.[0] ?? back[id] ?? (/^sl\./.test(String(id)) ? null : id);
  const tidy = (items) => items.filter((x, i, all) => x !== 'sep' || (i > 0 && all[i - 1] !== 'sep' && i < all.length - 1));
  const proxy = {
    ...app,
    activeEditor: (type) => (type === 'slide' ? layer() : null),
    panelState: (_type, defaults) => app.panelState('sheetShapes', defaults),
    anchor: (id) => app.anchor(back[id] ?? idOf(id) ?? id),
    run: (id, anchor) => { const own = idOf(id); if (own) return app.run(own, anchor); return undefined; },
    menuItems: (ids) => app.menuItems(tidy(ids.map((id) => (typeof id === 'string' ? idOf(id) : id)).filter(Boolean))),
    extraMenu: () => app.extraMenu?.('sheet') ?? [],
    showPanel: (side) => { panelState.right = 'object'; app.showPanel(side); },
  };
  const kind = slideKind(proxy);

  const commands = {};
  for (const [sl, [sh, glyph]] of Object.entries(MAPPED)) {
    const { key: _key, sameAs: _same, ...c } = kind.commands[sl];
    commands[sh] = { ...c, icon: glyph ?? c.icon };
  }
  // The lock of a shape is its own here: a locked sheet is "Protect sheet".
  commands['sh.textBox'].label = 'slide.textBox';

  Object.assign(commands, {
    'sh.selectObjects': C('sheet.sp.selectObjects', 'spSelect', () => { const l = layer(); l.setTool(l.tool?.type === 'select' ? null : { type: 'select' }); }, { checked: () => layer()?.tool?.type === 'select' }),
    'sh.symbol': C('slide.symbol', 'symbol', (arg) => symbol(arg)),
    'sh.cellLink': C('sheet.sp.cellLink', 'spTextLink', (arg) => cellLink(arg), { enabled: () => on() && ['shape', 'text'].includes(first()?.type), checked: () => on() && Boolean(first()?.textLink) }),
    'sh.placement': C('sheet.sp.placement', 'spPlacement', (arg) => (given(arg) ? setPlacement(given(arg).anchor) : showMenu(placementItems(), app.anchor('sh.placement'))), { enabled: on }),
    'sh.snapCells': C('sheet.sp.snapCells', 'spSnap', () => { const l = layer(); l.snapCells = !l.snapCells; app.refresh(); }, { checked: () => Boolean(layer()?.snapCells) }),
    'sh.cellPicture': C('sheet.sp.cellPicture', 'spCellPicture', (arg) => cellPicture(arg)),
    'sh.pictureSwap': C('sheet.sp.pictureSwap', 'spPictureSwap', () => pictureSwap(), { enabled: () => has() && (on() ? first()?.type === 'image' : Boolean(activePicture())) }),
  });

  // ───────────────────────── what a sheet adds

  const placementItems = () => PLACEMENTS.map(([id, glyph, label]) => ({ label: t(label), icon: glyph, checked: on() && (first()?.anchor ?? '') === id ? true : undefined, disabled: !on(), run: () => setPlacement(id) }));
  function setPlacement(id) {
    layer().updateSelected('placement', (el) => { if (id) el.anchor = id; else delete el.anchor; });
  }

  /** "B3" → "=Sheet1!$B$3"; '' for none, null when it is no cell. */
  function linkOf(value) {
    const s = String(value ?? '').trim();
    if (!s) return '';
    const e = ed();
    const ref = resolveRef(e, s);
    return ref ? `=${e.quotedSheet(e.book.sheets[ref.sheet].name)}!$${cellName(ref.r1, ref.c1).replace(/(\d+)/, '$$$1')}` : null;
  }
  function setLink(value) {
    const link = linkOf(value);
    if (link === null) { app.notify('warning', t('sheet.misc.badRef', { ref: String(value) })); return false; }
    layer().updateSelected('textLink', (el) => { if (!['shape', 'text'].includes(el.type)) return; if (link) el.textLink = link; else delete el.textLink; });
    return true;
  }
  async function cellLink(arg) {
    const now = first()?.textLink ?? '';
    const at = ed().sel.active;
    const v = given(arg) ?? await formDialog({ title: t('sheet.sp.cellLink'), icon: 'spTextLink', fields: [{ id: 'ref', label: t('sheet.sp.cell'), icon: 'goTo', value: now || `=${cellName(at.r, at.c)}`, placeholder: '=A1', autofocus: true }] });
    if (v) setLink(v.ref);
  }

  async function symbol(arg) {
    const e = ed();
    const l = layer();
    const range = l.editing && getSelection()?.rangeCount ? getSelection().getRangeAt(0).cloneRange() : null;
    const onText = Boolean(l.editing) || (on() && ['shape', 'text'].includes(first()?.type));
    const [from, to] = [e.input.selectionStart, e.input.selectionEnd];
    const picked = given(arg)?.text ?? await openSymbols();
    if (!picked) return;
    if (onText) {
      if (!l.editing) l.startEditing(l.selection[0]);
      if (!l.editing) return;
      l.editing.box.focus();
      if (range) { const s = getSelection(); s.removeAllRanges(); s.addRange(range); }
      document.execCommand('insertText', false, picked);
      return;
    }
    if (e.mode === 'ready') e.beginEdit('edit', `${e.cellInput(e.sel.active.r, e.sel.active.c)}${picked}`);
    else { e.input.setRangeText(picked, from, to, 'end'); e.input.dispatchEvent(new InputEvent('input', { bubbles: true })); e.input.focus(); }
  }

  // ───────────────────────── pictures in cells

  const activePicture = () => { const a = ed().sel.active; const c = ed().cell(a.r, a.c); return c?.img?.cell ? c.img : null; };
  async function cellPicture(arg) {
    let v = given(arg);
    if (!v) { const file = await app.choosePicture(); if (!file) return; v = { src: await dataUrl(file), alt: file.name.replace(/\.[^.]*$/, '') }; }
    const { r, c } = ed().sel.active;
    await ed().apply('cellPicture', [{ op: 'cellImage', sheet: S(), r, c, src: v.src, alt: v.alt ?? '', sizing: v.sizing ?? 0 }]);
  }
  /** A picture over the cells goes into the cell under its corner, and one in a cell comes out over it. */
  async function pictureSwap() {
    const e = ed();
    const z = e.zoom;
    if (on()) {
      const el = first();
      const at = { r: e.geo.rowAt((el.y / PT) * z + 1), c: e.geo.colAt((el.x / PT) * z + 1) };
      await layer().settled();
      layer().drop();
      e.selectedObject = null;
      await e.apply('cellPicture', [{ op: 'cellImage', sheet: S(), ...at, src: el.src, alt: el.alt ?? '', sizing: 0 }, { op: 'image', sheet: S(), id: el.id, image: null }]);
      e.select(at.r, at.c);
      return;
    }
    const img = activePicture();
    if (!img) return;
    const { r, c } = e.sel.active;
    const box = { x: e.geo.x(c) / z, y: e.geo.y(r) / z, w: (e.geo.x(c + 1) - e.geo.x(c)) / z, h: (e.geo.y(r + 1) - e.geo.y(r)) / z };
    const size = await new Promise((resolve) => { const p = new Image(); p.onload = () => resolve([p.naturalWidth || 1, p.naturalHeight || 1]); p.onerror = () => resolve([box.w, box.h]); p.src = img.src; });
    const k = Math.min(1, 480 / size[0], 360 / size[1]);
    const id = `i${Date.now().toString(36)}`;
    await e.apply('cellPicture', [{ op: 'set', sheet: S(), r, c, input: '' }, { op: 'image', sheet: S(), id, image: { id, x: Math.round(box.x), y: Math.round(box.y), w: Math.round(size[0] * k), h: Math.round(size[1] * k), src: img.src, ...(img.alt ? { alt: img.alt } : {}), ...topOf(e) } }]);
    e.selectObject({ kind: 'image', id });
  }
  /** The place in the order of something new: over everything there. */
  const topOf = (e) => ((e.sheet.shapes ?? []).length ? { z: Math.max(0, ...[...(e.sheet.shapes ?? []), ...(e.sheet.images ?? [])].map((x) => x.z ?? 0)) + 1 } : {});

  // ───────────────────────── the sheet's own commands on a shape

  function share(all) {
    for (const [sh, sl] of Object.entries(SHARED)) {
      const own = all[sh];
      const other = kind.commands[sl];
      if (!own || !other) continue;
      const { run, enabled, checked } = own;
      own.run = (arg) => (on() ? other.run(arg) : run(arg));
      own.enabled = () => (on() ? (other.enabled?.() ?? true) : (enabled?.() ?? true));
      if (checked || other.checked) own.checked = () => (on() ? Boolean(other.checked?.()) : Boolean(checked?.()));
    }
    for (const v of ['Top', 'Middle', 'Bottom']) {
      const own = all[`sh.align${v}`];
      const { run, checked } = own;
      own.run = (arg) => (on() ? layer().updateSelected('vAlign', (el) => { if (el.text) el.text.vAlign = v.toLowerCase(); }) : run(arg));
      own.checked = () => (on() ? (first()?.text?.vAlign ?? 'top') === v.toLowerCase() : checked());
    }
  }

  // ───────────────────────── menus

  const diagramIds = ['sh.diagramText', 'sh.diagramLayout', 'sh.diagramColors', 'sep', 'sh.diagramAddNode', 'sh.diagramDeleteNode', 'sh.diagramPromote', 'sh.diagramDemote'];
  const orderIds = ['sh.bringFront', 'sh.bringForward', 'sh.sendBackward', 'sh.sendBack'];
  const alignIds = ['sh.alignObjLeft', 'sh.alignObjCenter', 'sh.alignObjRight', 'sep', 'sh.alignObjTop', 'sh.alignObjMiddle', 'sh.alignObjBottom', 'sep', 'sh.distributeH', 'sh.distributeV'];
  const turnIds = ['sh.rotateRight', 'sh.rotateLeft', 'sh.flipH', 'sh.flipV'];
  const insertItems = (menuItems) => [
    ...menuItems(['sh.cellPicture', 'sh.object']),
    { label: t('sheet.sp.drawing'), icon: 'slShapes', items: menuItems(['sh.textBox', 'sh.shape', 'sh.line', 'sh.arrow', 'sh.connector', 'sep', 'sh.diagram', 'sh.icons', 'sh.equation', 'sh.wordArt', 'sh.symbol', 'sep', 'sh.ink', 'sh.inkToText', 'sh.selectObjects', 'sh.snapCells']) },
    { label: t('inkgap.drawMenu'), icon: 'inkgapDraw', items: menuItems(['sh.ink', 'sh.inkPencil', 'sh.inkLasso', 'sh.inkActionPen', 'sep', 'sh.inkToShape', 'sh.inkToMath', 'sh.inkToText', 'sep', 'sh.inkRuler', 'sh.inkReplay']) },
  ];
  const formatItems = (menuItems) => [
    { label: t('slide.shapeFormat'), icon: 'slChangeShape', items: menuItems(['sh.shapeFill', 'sh.shapeOutline', 'sh.shapeOutlineWidth', 'sh.shapeShadow', 'sh.changeShape', 'sep', 'sh.editShapeText', 'sh.cellLink', 'sh.textEffects', 'sh.shapeLetter', 'sh.shapeParagraph', 'sh.shapeBullets', 'sh.shapeNumbering', 'sh.shapeListOptions', 'sep', 'sh.duplicateShape', 'sh.deleteShape']) },
    { label: t('slide.picture'), icon: 'picture', items: menuItems(['sh.cropPicture', 'sh.cutShape', 'sh.pictureLook', 'sep', 'sh.pictureSwap']) },
    { label: t('slide.arrange'), icon: 'bringFront', items: menuItems([...orderIds, 'sep', 'sh.groupShapes', 'sh.ungroupShapes', 'sep', ...turnIds, 'sep', 'sh.placement', 'sh.lockShape']) },
    { label: t('sheet.sp.alignObjects'), icon: 'slAlignCenter', items: menuItems(alignIds) },
    { label: t('slide.diagram'), icon: 'slDiagram', items: menuItems(diagramIds) },
  ];

  function openAt(e, event, items) {
    const at = { left: event.clientX, top: event.clientY };
    const fixes = app.spellingMenu?.(event, (range, value) => e.correct(range, value));
    if (fixes) fixes.then((list) => app.contextMenu(items, at, { fixes: list })); else app.contextMenu(items, at);
  }
  /** Right click on a shape or a picture (`e` is the layer). */
  function contextMenu(e, event, hit) {
    if (!hit) return;
    const words = ['shape', 'text'].includes(hit.type);
    const items = app.menuItems(['cut', 'copy', 'paste', 'sep', ...(words ? ['sh.editShapeText'] : []), 'sh.duplicateShape', 'sh.deleteShape', 'sep']);
    if (hit.type === 'object') items.push(...app.menuItems(['sh.openObject', 'sh.saveObject']), 'sep');
    if (hit.type === 'diagram') items.push({ label: t('slide.diagram'), icon: 'slDiagram', items: app.menuItems(diagramIds) }, 'sep');
    items.push(
      { label: t('slide.arrange'), icon: 'bringFront', items: app.menuItems([...orderIds, 'sep', ...turnIds]) },
      { label: t('sheet.sp.alignObjects'), icon: 'slAlignCenter', items: app.menuItems(alignIds) },
      ...app.menuItems(['sh.groupShapes', 'sh.ungroupShapes', 'sep']),
      ...proxy.menuItems(kind.drawIds(hit)),
      ...app.menuItems([...(hit.type === 'image' ? ['sh.pictureSwap'] : []), ...(words ? ['sh.cellLink'] : []), 'sh.altText', 'sh.link', 'sh.assignMacro', 'sep']),
      { label: t('sheet.sp.placement'), icon: 'spPlacement', items: placementItems() },
      ...app.menuItems(['sh.lockShape']),
    );
    if (hit.link) items.push({ label: t('slide.openLink'), icon: 'hyperlink', run: () => e.openLink(hit.link) });
    items.push(...(app.extraMenu?.('sheet') ?? []));
    openAt(e, event, items);
  }
  function editingMenu(e, event) {
    event.preventDefault();
    openAt(e, event, app.menuItems(String(getSelection()).trim()
      ? ['cut', 'copy', 'paste', 'sh.fontGrow', 'sh.fontShrink', 'sh.textColor', 'sh.shapeBullets', 'sh.shapeNumbering', 'sh.textEffects', 'sep', 'sh.bold', 'sh.italic', 'sh.underline', 'sh.strike', 'sh.alignLeft', 'sh.alignCenter', 'sh.alignRight', 'sh.link', 'sh.symbol']
      : ['paste', 'sep', 'sh.shapeBullets', 'sh.shapeNumbering', 'sh.alignLeft', 'sh.alignCenter', 'sh.alignRight', 'sh.symbol']));
  }

  // ───────────────────────── the object panel, the format bar

  const toOwn = (html) => html.replace(/data-(command|act)="(sl\.[A-Za-z]+)"/g, (all, what, id) => (idOf(id) ? `data-${what}="${idOf(id)}"` : all));
  function objectPanel(e) {
    const el = first();
    if (!on() || !el) return '';
    const words = ['shape', 'text'].includes(el.type);
    const own = section('spPlacement', t('sheet.sp.onSheet'), [
      row('spPlacement', t('sheet.sp.placement'), select('spAnchor', el.anchor ?? '', PLACEMENTS.map(([id, glyph, label]) => [id, t(label), glyph]), 'spPlacement')),
      words ? row('spTextLink', t('sheet.sp.cellLink').replace(/…$/, ''), text('spLink', el.textLink ?? '', '=A1')) : '',
      row('print', t('sheet.sp.print'), toggle('spPrint', !el.noPrint)),
      row('shProtectSheet', t('sheet.sp.protected'), toggle('spProtected', !el.unlocked), t('sheet.sp.protectedHint')),
    ].join(''));
    void e;
    return toOwn(kind.formatBody(layer(), el)) + own;
  }
  const emptyPanel = () => `${empty('chartIcon', t('sheet.noObject'))}${`<div class="insp-buttons"><button type="button" class="insp-cmd insp-button" data-panel-open="left:tools" title="${escapeHtml(t('tools.open'))}">${icon('iconInsert')}<span>${escapeHtml(t('tools.open'))}</span></button></div>`}`;
  /** Whether the panel's fields are the selected shape's. */
  const mine = () => panelState.right === 'object' && on();

  function onField(key, value, input) {
    if (!mine()) return false;
    const set = (label, fn) => layer().updateSelected(label, fn);
    if (key === 'spAnchor') setPlacement(value);
    else if (key === 'spLink') { if (!setLink(value)) app.renderPanels('right'); }
    else if (key === 'spPrint') set('print', (el) => { if (input.checked) delete el.noPrint; else el.noPrint = true; });
    else if (key === 'spProtected') set('protect', (el) => { if (input.checked) delete el.unlocked; else el.unlocked = true; });
    else kind.onField(key, value, input);
    return true;
  }
  function onAct(act) {
    if (!mine()) return false;
    if (commands[act] || SHARED[act]) app.run(act); else kind.onAct(act);
    return true;
  }
  function formatbarState() {
    if (!on()) return null;
    if (!layer().selected.some((el) => el.text || el.type === 'table' || el.type === 'diagram' || el.type === 'group')) return null;
    const st = layer().textState();
    return { font: st.font || 'Malgun Gothic', size: st.size ?? 11 };
  }
  function formatbarChange(id, value) {
    if (!on()) return false;
    if (id === 'sh-font') layer().formatText('font', value);
    else if (id === 'sh-size') { const n = parseFloat(value); if (n > 0) layer().formatText('size', Math.min(409, n)); } else return false;
    layer().focus();
    return true;
  }
  const status = () => {
    const n = layer()?.selection.length ?? 0;
    return (n ? `<span class="status-item">${icon('spSelect')}<span>${escapeHtml(t('slide.selected', { n }))}</span></span>` : '') + (layer()?.tool?.type === 'select' ? `<span class="status-item modified">${icon('spSelect')}<span>${escapeHtml(t('sheet.sp.selectObjects'))}</span></span>` : '');
  };

  // ───────────────────────── finding and replacing

  function pattern(query, { caseSensitive = false, wholeWord = false, regex = false } = {}) {
    let source = regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (wholeWord) source = `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`;
    try { return new RegExp(source, caseSensitive ? 'gu' : 'giu'); } catch { return null; }
  }
  /** The shapes whose texts have the words: [{ sheet, shape, text }]. */
  function find(query, opts) {
    const re = query ? pattern(query, opts) : null;
    if (!re) return [];
    return ed().book.sheets.flatMap((s, sheet) => (s.shapes ?? []).flatMap((top) => {
      const out = [];
      walk([top], (el) => {
        const value = el.type === 'wordart' ? el.art?.text ?? '' : el.textLink ? '' : plainText(el.text);
        re.lastIndex = 0;
        const m = value ? re.exec(value) : null;
        if (m) out.push({ sheet, shape: top.id, text: value.slice(Math.max(0, m.index - 20), m.index + m[0].length + 40) });
      });
      return out.slice(0, 1);
    }));
  }
  async function replaceAll(query, replacement, opts) {
    const e = ed();
    const re = query ? pattern(query, opts) : null;
    if (!re) return 0;
    await layer().settled();
    let count = 0;
    const fix = (value) => value.replace(re, () => { count += 1; return replacement; });
    const ops = [];
    e.book.sheets.forEach((s, sheet) => {
      const set = [];
      for (const top of s.shapes ?? []) {
        const was = count;
        const next = JSON.parse(JSON.stringify(top));
        walk([next], (el) => {
          if (el.type === 'wordart') { el.art.text = fix(el.art.text); return; }
          if (!el.textLink) for (const p of el.text?.paragraphs ?? []) for (const r of p.runs ?? []) if (r.text) r.text = fix(r.text);
          for (const n of el.diagram?.nodes ?? []) if (n.text) n.text = n.text.replace(re, () => replacement);
        });
        if (count > was) set.push(next);
      }
      if (set.length) ops.push({ op: 'shapes', sheet, set });
    });
    if (ops.length) await e.apply('replace', ops);
    return count;
  }
  function showFound(sheet, id) {
    const e = ed();
    if (sheet !== e.sheetIndex) e.showSheet(sheet);
    const el = e.shapes.find(id);
    if (!el) return;
    const at = { r: e.geo.rowAt((el.y / PT) * e.zoom + 1), c: e.geo.colAt((el.x / PT) * e.zoom + 1) };
    e.scrollIntoView(at.r, at.c);
    e.selectObject({ kind: el.type === 'image' ? 'image' : 'shape', id });
  }

  return {
    commands, share, insertItems, formatItems, objectPanel, emptyPanel, onField, onAct, formatbarState, formatbarChange, status, find, replaceAll, showFound, topOf,
    cellMenuItems: () => (activePicture() ? ['sep', 'sh.pictureSwap'] : []),
    ensure: () => kind.ensure(),
    hooks: () => ({ ...kind.hooks, overlay: undefined, overlayDown: undefined, editChart: undefined, contextMenu, editingMenu }),
  };
}
