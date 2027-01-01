// The diagram editor's commands, menus, tool bars and dialogs. The panels are in diagrampanels.js, the
// files in files.js, the examples' window in gallery.js, the quick makers' window in makerdialog.js.
import { DiagramEditor, diagramSettings, setDiagramSetting, myShapes, storeMyShapes } from './diagrameditor.js';
import * as D from './core/diagram.js';
import { ARROWS, DASHES, DESIGNS, DESIGN_VARIANTS, FILL_PATTERNS, QUICK_VARIANTS } from './core/designs.js';
import { LAYOUTS, layoutPage } from './core/layout.js';
import { hasMindMap, isFishbone, toFishbone, toMindMap } from './core/fishbone.js';
import { linkDataCsv, orgChartFromData, shapesFromText } from './core/interop.js';
import { toCsv } from './core/csv.js';
import { shapeBounds, unionBounds } from './core/geometry.js';
import { renderPageSvg } from './core/svg.js';
import { pageColor } from './core/designs.js';
import { measure } from './dom.js';
import { MAKERS } from './makers.js';
import { diagramSvg, inkBounds } from './picture.js';
import { DIAGRAM_FORMATS, OWN_FORMATS, openDiagram, pagesOf, printPlan, shapeRows, toHtml, toSlides, writeDiagram } from './files.js';
import { makerDialog } from './makerdialog.js';
import { galleryDialog } from './gallery.js';
import { diagramPanels } from './diagrampanels.js';
import { swatchMenu, bodyDialog, fontNames } from '../office/common.js';
import { showMenu } from '../ui/menu.js';
import { formDialog, confirmDialog } from '../ui/dialog.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t, getLanguage } from '../i18n.js';

/** The drawing tools of the canvas: [id, icon, key]. */
export const TOOLS = [
  ['pointer', 'pointer', 'Ctrl+1'], ['pan', 'hand'], ['lasso', 'lassoTool'], ['zoom', 'zoomTool'], ['connector', 'connectorTool', 'Ctrl+3'], ['text', 'textTool', 'Ctrl+2'],
  ['rect', 'rectTool', 'Ctrl+8'], ['roundRect', 'roundRectTool'], ['ellipse', 'ellipseTool', 'Ctrl+9'], ['triangle', 'triangleTool'], ['diamond', 'diamondTool'], ['line', 'lineTool', 'Ctrl+6'],
  ['arrowLine', 'arrowLineTool'], ['curve', 'curveTool'], ['polyline', 'polyline', 'Ctrl+5'], ['pencil', 'pencil', 'Ctrl+4'], ['paint', 'painterTool'], ['eraser', 'eraserTool'],
];
const FIELDS = ['page', 'pages', 'pageName', 'title', 'author', 'date', 'time', 'name', 'width', 'height'];
const WIDTHS = [0.5, 1, 1.5, 2, 3, 4, 6, 8];
const text64 = (text) => { const bytes = new TextEncoder().encode(text); let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const utf8 = (data) => new TextDecoder().decode(Uint8Array.from(atob(data), (c) => c.charCodeAt(0))).replace(/^\uFEFF/, '');
const lang = () => (getLanguage() === 'en' ? 'en' : 'ko');

export function diagramKind(app) {
  const ed = () => app.activeEditor('diagram');
  const has = () => Boolean(ed());
  const hasSel = () => has() && ed().picked.ids.length > 0;
  const boxed = () => has() && ed().boxes.length > 0;
  const lined = () => has() && ed().connectors.length > 0;
  const many = (n) => () => has() && ed().picked.ids.length >= n;
  const C = (label, glyph, run, extra = {}) => ({ label: `diagram.cmd.${label}`, icon: glyph, run, enabled: has, ...extra });
  const panelState = app.panelState('diagram', { left: 'structure', right: 'format', bottom: 'shapes' });
  const set = (key) => () => diagramSettings()[key];
  const flipSetting = (key) => () => { setDiagramSetting(key, !diagramSettings()[key]); ed().view.render(); app.refresh(); };
  const flipOption = (key) => () => ed().change('options', (doc) => { doc.options[key] = !doc.options[key]; });
  const option = (key) => () => has() && ed().drawing.options[key] !== false && Boolean(ed().drawing.options[key]);
  const S = (label, glyph, key) => C(label, glyph, flipSetting(key), { checked: set(key) });
  const change = (label, mutate) => ed().change(label, mutate);
  const flag = (key) => () => { const e = ed(); e.setStyle({ [key]: !e.styleAll(key) }); };
  const on = (key) => () => hasSel() && ed().styleAll(key);
  const is = (key, value) => () => hasSel() && ed().styleOf()?.[key] === value;
  const style = (key, value) => () => ed().setStyle({ [key]: value });
  const act = (label, fn) => () => { const e = ed(); const ids = [...e.picked.ids]; e.change(label, (doc, page) => fn(page, ids, doc, e)); };
  const more = (n) => ({ enabled: many(n) });
  const picked = { enabled: hasSel };

  const commands = {
    ...Object.fromEntries(TOOLS.map(([id, glyph, key]) => [`dia.tool.${id}`, { label: `diagram.tool.${id}`, icon: glyph, key, enabled: has, checked: () => has() && ed().toolId === id, run: () => { ed().setTool(id); ed().focus(); } }])),
    ...Object.fromEntries(MAKERS.map(({ id, icon: glyph }) => [`dia.make.${id}`, { label: `diagram.make.${id}`, icon: glyph, enabled: has, run: () => makeHere(id) }])),
    // insert
    'dia.text': C('text', 'textBox', () => { const e = ed(); const id = e.dropMaster('textBox'); setTimeout(() => e.view.startTextEdit(id), 40); }),
    'dia.picture': C('picture', 'picture', async () => { const file = await app.choosePicture(); if (file) await ed().insertPicture(await dataUrl(file)); }),
    'dia.container': C('container', 'container', () => insertContainer()),
    'dia.callout': C('callout', 'callout', () => insertCallout()),
    'dia.titleBlock': C('titleBlock', 'titleBlock', () => insertTitleBlock()),
    'dia.field': C('field', 'field', () => fieldMenu(app.anchor('dia.field'))),
    'dia.comment': C('comment', 'comment', () => { panelState.right = 'data'; app.showPanel('right'); setTimeout(() => document.querySelector('#right-panel [data-f="commentNew"]')?.focus(), 60); }),
    'dia.link': C('link', 'hyperlink', () => linkDialog(), { ...picked, key: 'Ctrl+K' }),
    'dia.orgData': C('orgData', 'orgData', () => tableDialog('org')),
    'dia.shapesFromList': C('shapesFromList', 'list', () => listDialog()),
    'dia.gallery': C('gallery', 'diaGallery', () => examples()),
    'dia.saveShape': C('saveShape', 'saveShape', () => saveShape(), picked),
    // edit
    'dia.duplicate': C('duplicate', 'duplicate', () => ed().duplicate(), { ...picked, key: 'Ctrl+D' }),
    'dia.delete': C('delete', 'trash', () => ed().deleteSelected(), picked),
    'dia.editText': C('editText', 'edit', () => ed().view.startTextEdit(ed().picked.ids[0]), { enabled: () => hasSel() && ed().picked.ids.length === 1 }),
    'dia.selectShapes': C('selectShapes', 'selectShapes', () => ed().selectWhere((s) => !D.isConnector(s))),
    'dia.selectConnectors': C('selectConnectors', 'selectConnectors', () => ed().selectWhere(D.isConnector)),
    'dia.selectSame': C('selectSame', 'stencilMore', () => { const m = ed().boxes[0].master; ed().selectWhere((s) => s.master === m); }, { enabled: boxed }),
    'dia.selectNone': C('selectNone', 'deselect', () => ed().select([]), picked),
    'dia.copyPicture': C('copyPicture', 'diaCopyPicture', () => copyPicture()),
    'dia.formatPainter': C('formatPainter', 'formatPainter', () => ed().startPainter(), { enabled: () => hasSel() || Boolean(ed()?.painter), checked: () => Boolean(ed()?.painter) }),
    'dia.clearFormat': C('clearFormat', 'clearFormat', act('clearFormat', (page, ids) => D.clearStyle(page, ids)), picked),
    // look
    'dia.fill': C('fill', 'fillColor', () => swatchMenu(app.anchor('dia.fill'), (c) => ed().setStyle(c ? { fill: c, fillPattern: 'solid' } : { fill: 'none' }, ed().boxes.map((s) => s.id)), { none: true }), { enabled: boxed }),
    'dia.line': C('line', 'lineColor', () => swatchMenu(app.anchor('dia.line'), (c) => ed().setStyle({ line: c ?? 'none' }), { none: true }), picked),
    'dia.textColor': C('textColor', 'textColor', () => swatchMenu(app.anchor('dia.textColor'), (c) => ed().setStyle({ textColor: c }), { auto: true }), picked),
    'dia.lineWeight': C('lineWeight', 'lineWeight', () => showMenu(WIDTHS.map((w) => ({ label: `${w} px`, flag: `<span class="dg-menu-line" style="height:${Math.max(1, w)}px"></span>`, run: () => ed().setStyle({ lineWidth: w }) })), app.anchor('dia.lineWeight')), picked),
    'dia.lineDash': C('lineDash', 'linePattern', () => showMenu(DASHES.map((d) => ({ label: t(`diagram.dash.${d}`), icon: 'linePattern', checked: ed().styleOf()?.dash === d || undefined, run: () => ed().setStyle({ dash: d }) })), app.anchor('dia.lineDash')), picked),
    'dia.arrowStart': C('arrowStart', 'arrowStart', () => arrowMenu('startArrow', 'dia.arrowStart'), { enabled: lined }),
    'dia.arrowEnd': C('arrowEnd', 'arrowEnd', () => arrowMenu('endArrow', 'dia.arrowEnd'), { enabled: lined }),
    'dia.quickStyle': C('quickStyle', 'quickStyle', () => quickMenu(app.anchor('dia.quickStyle')), { enabled: boxed }),
    'dia.bold': C('bold', 'bold', flag('bold'), { ...picked, checked: on('bold'), key: 'Ctrl+B' }),
    'dia.italic': C('italic', 'italic', flag('italic'), { ...picked, checked: on('italic'), key: 'Ctrl+I' }),
    'dia.underline': C('underline', 'underline', flag('underline'), { ...picked, checked: on('underline'), key: 'Ctrl+U' }),
    'dia.strike': C('strike', 'strike', flag('strike'), { ...picked, checked: on('strike') }),
    'dia.shadow': C('shadow', 'shadow', flag('shadow'), { enabled: boxed, checked: on('shadow') }),
    'dia.fontGrow': C('fontGrow', 'fontUp', () => stepFont(1), { ...picked, key: 'Ctrl+Shift+>' }),
    'dia.fontShrink': C('fontShrink', 'fontDown', () => stepFont(-1), { ...picked, key: 'Ctrl+Shift+<' }),
    'dia.textLeft': C('textLeft', 'textAlignLeft', style('align', 'left'), { ...picked, checked: is('align', 'left') }),
    'dia.textCenter': C('textCenter', 'textAlignCenter', style('align', 'center'), { ...picked, checked: is('align', 'center') }),
    'dia.textRight': C('textRight', 'textAlignRight', style('align', 'right'), { ...picked, checked: is('align', 'right') }),
    'dia.textTop': C('textTop', 'valignTop', style('valign', 'top'), { enabled: boxed, checked: is('valign', 'top') }),
    'dia.textMiddle': C('textMiddle', 'valignMiddle', style('valign', 'middle'), { enabled: boxed, checked: is('valign', 'middle') }),
    'dia.textBottom': C('textBottom', 'valignBottom', style('valign', 'bottom'), { enabled: boxed, checked: is('valign', 'bottom') }),
    // lines
    ...Object.fromEntries([['orthogonal', 'routeOrtho'], ['straight', 'routeStraight'], ['curved', 'routeCurved']].map(([route, glyph]) => [`dia.${glyph}`, C(glyph, glyph, () => setRoute(route), { enabled: lined, checked: () => lined() && ed().connectors.every((c) => c.route === route) })])),
    'dia.reverse': C('reverse', 'reverse', () => { const ids = ed().connectors.map((c) => c.id); change('reverse', (doc, page) => { for (const id of ids) { const c = D.findShape(page, id); [c.from, c.to] = [c.to, c.from]; c.waypoints = [...(c.waypoints ?? [])].reverse(); } }); }, { enabled: lined }),
    'dia.clearBends': C('clearBends', 'clearBends', () => { const ids = ed().connectors.map((c) => c.id); change('bend', (doc, page) => { for (const id of ids) D.findShape(page, id).waypoints = []; }); }, { enabled: () => lined() && ed().connectors.some((c) => c.waypoints?.length) }),
    // arrange
    'dia.bringFront': C('bringFront', 'bringFront', act('order', (p, ids) => D.reorder(p, ids, 'front')), picked),
    'dia.bringForward': C('bringForward', 'bringForward', act('order', (p, ids) => D.reorder(p, ids, 'forward')), picked),
    'dia.sendBackward': C('sendBackward', 'sendBackward', act('order', (p, ids) => D.reorder(p, ids, 'backward')), picked),
    'dia.sendBack': C('sendBack', 'sendBack', act('order', (p, ids) => D.reorder(p, ids, 'back')), picked),
    ...Object.fromEntries([['left', 'alignLeft'], ['center', 'alignCenter'], ['right', 'alignRight'], ['top', 'alignTop'], ['middle', 'alignMiddle'], ['bottom', 'alignBottom']].map(([how, glyph]) => [`dia.${glyph}`, C(glyph, { left: 'slAlignLeft', center: 'slAlignCenter', right: 'slAlignRight', top: 'slAlignTop', middle: 'slAlignMiddle', bottom: 'slAlignBottom' }[how], act('align', (p, ids) => D.alignShapes(p, ids, how)), more(2))])),
    'dia.distributeH': C('distributeH', 'distributeH', act('distribute', (p, ids) => D.distributeShapes(p, ids, 'h')), more(3)),
    'dia.distributeV': C('distributeV', 'distributeV', act('distribute', (p, ids) => D.distributeShapes(p, ids, 'v')), more(3)),
    'dia.sameSize': C('sameSize', 'sameSize', act('size', (p, ids) => D.sameSize(p, ids)), more(2)),
    'dia.group': C('group', 'groupShapes', () => { const e = ed(); const made = e.change('group', (doc, page) => D.groupShapes(page, e.picked.ids)); if (made) e.select([made.id ?? made]); }, { ...more(2), key: 'Ctrl+G' }),
    'dia.ungroup': C('ungroup', 'ungroup', () => { const e = ed(); const ids = e.change('ungroup', (doc, page) => D.ungroupShapes(page, e.picked.ids)); if (Array.isArray(ids)) e.select(ids); }, { enabled: () => has() && ed().shapes.some(D.isGroup), key: 'Ctrl+Shift+G' }),
    'dia.rotateRight': C('rotateRight', 'rotateRight', act('rotate', (p, ids) => D.rotateShapes(p, ids, 90)), { enabled: boxed }),
    'dia.rotateLeft': C('rotateLeft', 'rotateLeft', act('rotate', (p, ids) => D.rotateShapes(p, ids, -90)), { enabled: boxed }),
    'dia.flipH': C('flipH', 'flipH', act('flip', (p, ids) => D.flipShapes(p, ids, 'h')), { enabled: boxed }),
    'dia.flipV': C('flipV', 'flipV', act('flip', (p, ids) => D.flipShapes(p, ids, 'v')), { enabled: boxed }),
    'dia.layout': C('layout', 'layout', () => showMenu(LAYOUTS.map((kind) => ({ label: t(`diagram.layout.${kind}`), icon: `tpl${{ flowTB: 'Flowchart', flowLR: 'Swimlane', treeTB: 'Org', treeLR: 'Block', radial: 'Mind', circular: 'Network', grid: 'Basic' }[kind]}`, run: () => relayout(kind) })), app.anchor('dia.layout'))),
    'dia.fishbone': C('fishbone', 'diaToFishbone', () => { const back = isFishbone(ed().page()); change(back ? 'toMindMap' : 'toFishbone', (doc, page) => (back ? toMindMap(page) : toFishbone(page))); ed().view.fitPage(); }, { enabled: () => has() && hasMindMap(ed().page()), checked: () => has() && isFishbone(ed().page()) }),
    'dia.lock': C('lock', 'lock', () => { const e = ed(); const locked = e.shapes.every((s) => s.locked?.move); const ids = [...e.picked.ids]; e.change('lock', (doc, page) => { for (const id of ids) D.findShape(page, id).locked = locked ? {} : { move: true, size: true, rotate: true, text: true, delete: true }; }); }, { ...picked, checked: () => hasSel() && ed().shapes.every((s) => s.locked?.move) }),
    // design
    'dia.design': C('design', 'design', () => showMenu(DESIGNS.map((d) => ({ label: d.name[lang()], checked: ed().drawing.design === d.id || undefined, flag: `<span class="menu-swatch theme" style="background:linear-gradient(90deg, ${d.page ?? '#fff'} 0 22%, ${d.colors.slice(0, 4).map((c, i) => `${c} ${22 + i * 19.5}% ${41.5 + i * 19.5}%`).join(', ')})"></span>`, run: () => change('design', (doc) => { doc.design = d.id; }) })), app.anchor('dia.design'))),
    'dia.variant': C('variant', 'variant', () => change('design', (doc) => { doc.variant = (doc.variant + 1) % DESIGN_VARIANTS; })),
    'dia.pageColor': C('pageColor', 'pageBg', () => swatchMenu(app.anchor('dia.pageColor'), (c) => change('pageSetup', (doc, page) => { page.color = c ?? ''; }), { auto: true, current: ed().page().color })),
    'dia.lineJumps': C('lineJumps', 'lineJumps', flipOption('lineJumps'), { checked: option('lineJumps') }),
    'dia.avoidShapes': C('avoidShapes', 'avoidShapes', flipOption('avoidShapes'), { checked: option('avoidShapes') }),
    'dia.glue': C('glue', 'glue', flipOption('glue'), { checked: option('glue') }),
    // data
    'dia.showData': C('showData', 'showData', () => { const e = ed(); const ids = e.boxes.map((s) => s.id); const show = !e.boxes.every((s) => s.showData); e.change('showData', (doc, page) => { for (const id of ids) D.findShape(page, id).showData = show; }); }, { enabled: boxed, checked: () => boxed() && ed().boxes.every((s) => s.showData) }),
    'dia.dataGraphics': C('dataGraphics', 'dataGraphics', flipOption('dataGraphics'), { checked: option('dataGraphics') }),
    'dia.linkData': C('linkData', 'linkData', () => tableDialog('link')),
    'dia.newLayer': C('newLayer', 'layerProps', () => { const e = ed(); const ids = [...e.picked.ids]; e.change('layer', (doc, page) => { let n = page.layers.length + 1; while (page.layers.some((l) => l.name === `${t('diagram.layer')} ${n}`)) n += 1; const layer = D.addLayer(page, `${t('diagram.layer')} ${n}`); if (ids.length) D.assignLayer(page, ids, layer.id); }); panelState.right = 'data'; app.showPanel('right'); }),
    // to the other editors
    'dia.toWord': C('toWord', 'wordFile', () => openElsewhere('word')),
    'dia.toSheet': C('toSheet', 'sheetFile', () => openElsewhere('sheet')),
    'dia.toSlides': C('toSlides', 'slideFile', () => openElsewhere('slide')),
    'dia.toPdf': C('toPdf', 'pdfFile', () => openElsewhere('pdf')),
    'dia.done': C('done', 'diaDone', () => app.finishDiagram(ed()), { enabled: () => Boolean(ed()?.link) }),
    // pages
    'dia.pageNew': C('pageNew', 'pageAdd', () => ed().addPage(), { key: 'Shift+F11' }),
    'dia.backgroundNew': C('backgroundNew', 'backgroundMenu', () => ed().addPage(true)),
    'dia.pageDuplicate': C('pageDuplicate', 'pageDuplicate', () => ed().duplicatePage()),
    'dia.pageDelete': C('pageDelete', 'pageDelete', () => deletePage(), { enabled: () => has() && ed().drawing.pages.length > 1 }),
    'dia.pageRename': C('pageRename', 'pageRename', () => renamePage()),
    'dia.pageLeft': C('pageLeft', 'pageMoveUp', () => movePage(-1), { enabled: () => has() && ed().drawing.pages.indexOf(ed().page()) > 0 }),
    'dia.pageRight': C('pageRight', 'pageMoveDown', () => movePage(1), { enabled: () => has() && ed().drawing.pages.indexOf(ed().page()) < ed().drawing.pages.length - 1 }),
    'dia.pagePrev': C('pagePrev', 'pagePrev', () => ed().stepPage(-1), { key: 'Ctrl+PageUp', enabled: () => has() && ed().drawing.pages.length > 1 }),
    'dia.pageNext': C('pageNext', 'pageNext', () => ed().stepPage(1), { key: 'Ctrl+PageDown', enabled: () => has() && ed().drawing.pages.length > 1 }),
    'dia.pageSetup': C('pageSetup', 'pageSetup', () => { panelState.right = 'page'; app.showPanel('right'); app.renderPanels('right'); }),
    'dia.autoSize': C('autoSize', 'autoSize', () => change('pageSetup', (doc, page) => { page.autoSize = !page.autoSize; }), { checked: () => has() && Boolean(ed().page().autoSize) }),
    'dia.fitToDrawing': C('fitToDrawing', 'fitWidth', () => fitToDrawing()),
    // view
    'dia.fitHeight': C('fitHeight', 'fitHeight', () => ed().view.fitHeight()),
    'dia.zoomSelection': C('zoomSelection', 'zoomSelection', () => ed().view.zoomSelection(), picked),
    'dia.rulers': S('rulers', 'rulers', 'showRulers'),
    'dia.grid': S('grid', 'grid', 'showGrid'),
    'dia.guides': S('guides', 'guides', 'showGuides'),
    'dia.pageBreaks': S('pageBreaks', 'pageBreaks', 'showPageBreaks'),
    'dia.connectionPoints': S('connectionPoints', 'connectionPoints', 'showConnectionPoints'),
    'dia.minimap': S('minimap', 'minimap', 'showMinimap'),
    'dia.snapGrid': S('snapGrid', 'snap', 'snapToGrid'),
    'dia.smartGuides': S('smartGuides', 'smartGuides', 'smartGuides'),
    'dia.autoConnect': S('autoConnect', 'autoConnect', 'autoConnect'),
    'dia.present': C('present', 'presentation', () => present(ed()), { key: 'F5' }),
  };

  const panels = diagramPanels(app, { ed, commands, panelState, TOOLS, linkDialog, quickCells });

  // ───────────────────────── what the commands do

  function setRoute(route) {
    const ids = ed().connectors.map((c) => c.id);
    change('route', (doc, page) => { for (const id of ids) { const c = D.findShape(page, id); c.route = route; c.waypoints = []; } });
  }
  function stepFont(dir) {
    const sizes = [6, 7, 8, 9, 10, 11, 12, 13, 14, 16, 18, 20, 24, 28, 32, 36, 40, 48, 60, 72, 96];
    const now = ed().styleOf()?.fontSize ?? 13;
    ed().setStyle({ fontSize: dir > 0 ? sizes.find((s) => s > now) ?? now : [...sizes].reverse().find((s) => s < now) ?? now });
  }
  function arrowMenu(key, id) {
    showMenu(ARROWS.map((a) => ({ label: t(`diagram.arrow.${a}`), icon: key === 'startArrow' ? 'arrowStart' : 'arrowEnd', checked: ed().styleOf(ed().connectors[0])?.[key] === a || undefined, run: () => ed().setStyle({ [key]: a }, ed().connectors.map((c) => c.id)) })), app.anchor(id));
  }
  /** The quick styles: the design's six colours by six kinds of fill. */
  function quickCells() {
    return QUICK_VARIANTS.flatMap((variant) => [1, 2, 3, 4, 5, 6].map((color) => ({ variant, color })));
  }
  function quickMenu(anchor) {
    showMenu(QUICK_VARIANTS.map((variant) => ({ label: t(`diagram.quick.${variant}`), icon: 'quickStyle', items: [1, 2, 3, 4, 5, 6].map((color) => ({ label: t('diagram.accent', { n: color }), flag: panels.quickSwatch(variant, color), run: () => setQuick(variant, color) })) })), anchor);
  }
  function setQuick(variant, color) {
    const ids = ed().boxes.map((s) => s.id);
    change('quickStyle', (doc, page) => { D.clearStyle(page, ids); D.setQuickStyle(page, ids, { variant, color }); });
  }
  function relayout(kind) {
    const e = ed();
    const ids = e.boxes.length > 1 ? e.boxes.map((s) => s.id) : null;
    const box = ids ? unionBounds(e.boxes.map(shapeBounds)) : null;
    e.change('layout', (doc, page) => { const lines = page.shapes.filter(D.isConnector); for (const c of lines) c.waypoints = []; layoutPage(page, { kind, spacing: 50, ids, origin: box ? { x: box.x, y: box.y } : null }); });
    if (!ids) e.view.fitPage();
  }

  function insertContainer() {
    const e = ed();
    const ids = e.boxes.map((s) => s.id);
    const box = ids.length ? unionBounds(e.boxes.map(shapeBounds)) : null;
    const c = e.change('container', (doc, page) => {
      const at = e.viewCenter();
      const made = D.createShape('container', { ...(box ? { x: box.x - 20, y: box.y - 50, w: box.w + 40, h: box.h + 70 } : { cx: at.x, cy: at.y }), text: t('diagram.containerName') });
      // Behind the shapes it holds.
      return D.addShape(page, made, box ? Math.min(...ids.map((id) => D.shapeIndex(page, id))) : page.shapes.length);
    });
    e.select([c.id]);
  }
  function insertCallout() {
    const e = ed();
    const target = e.boxes[0];
    if (!target) { e.dropMaster('roundCallout'); return; }
    const b = shapeBounds(target);
    const c = e.change('addShape', (doc, page) => {
      const made = D.createShape('roundCallout', { x: b.x + b.w + 30, y: b.y - 90, text: t('diagram.calloutText') });
      made.params = { tail: [(b.x + b.w / 2 - made.x) / made.w, (b.y + b.h / 2 - made.y) / made.h].map((v) => Math.round(v * 100) / 100) };
      return D.addShape(page, made);
    });
    e.select([c.id]);
  }
  /** A background page with a frame and a title block, for every page without one. */
  function insertTitleBlock() {
    const ref = ed().page();
    change('titleBlock', (doc) => {
      let bg = doc.pages.find((p) => p.background && p.shapes.some((s) => s.name === 'title-block'));
      if (!bg) {
        bg = D.addPage(doc, { name: t('diagram.page.defaultBackground'), background: true, width: ref.width, height: ref.height }, doc.pages.length);
        D.addShape(bg, D.createShape('rect', { x: 18, y: 18, w: ref.width - 36, h: ref.height - 36, style: { fill: 'none', line: '#64748b', lineWidth: 1.5 }, name: 'border' }));
        D.addShape(bg, D.createShape('rect', { x: ref.width - 378, y: ref.height - 96, w: 360, h: 78, text: '{title}\n{pageName} · {page}/{pages} · {date}', style: { fill: '#f8fafc', line: '#64748b', fontSize: 12, textColor: '#1f2937' }, name: 'title-block' }));
      }
      for (const page of doc.pages) if (!page.background && !page.backgroundId) page.backgroundId = bg.id;
    });
    app.notify('success', t('diagram.notice.titleBlock'));
  }
  /** A field ({date}, {pageName} …) at the end of the shape's text, or in a text box of its own. */
  function fieldMenu(anchor) {
    showMenu(FIELDS.map((name) => ({ label: t(`diagram.field.${name}`), icon: 'field', run: () => {
      const e = ed();
      const target = e.boxes.length === 1 ? e.boxes[0].id : null;
      if (target) { const s = D.findShape(e.page(), target); e.setShapeText(target, `${s.text ? `${s.text} ` : ''}{${name}}`); return; }
      const at = e.freePlace('textBox');
      const made = e.change('addShape', (doc, page) => D.addShape(page, D.createShape('textBox', { cx: at.x, cy: at.y, text: `{${name}}` })));
      e.select([made.id]);
    } })), anchor);
  }
  async function linkDialog() {
    const e = ed();
    const now = e.shapes[0]?.hyperlink ?? '';
    const pages = e.drawing.pages.filter((p) => !p.background);
    const v = await formDialog({ title: t('diagram.cmd.link'), icon: 'hyperlink', fields: [
      { id: 'href', label: t('diagram.linkTo'), icon: 'globe', value: now.startsWith('page:') ? '' : now, autofocus: true },
      { id: 'page', label: t('diagram.linkPage'), icon: 'pagesPanel', type: 'select', value: now.startsWith('page:') ? now : '', options: [['', '—'], ...pages.map((p) => [`page:${p.name}`, p.name])] },
    ] });
    if (!v) return;
    const href = v.href.trim() || v.page;
    const ids = [...e.picked.ids];
    e.change('link', (doc, page) => { for (const id of ids) D.findShape(page, id).hyperlink = href; });
  }
  async function saveShape() {
    const e = ed();
    const page = e.page();
    const v = await formDialog({ title: t('diagram.cmd.saveShape'), icon: 'saveShape', fields: [{ id: 'name', label: t('diagram.name'), icon: 'textTool', value: (e.shapes[0].text || e.shapes[0].name || t('diagram.myShape')).split('\n')[0].slice(0, 40), autofocus: true }] });
    if (!v?.name?.trim()) return;
    const clip = D.copyShapes(page, e.picked.ids);
    const { svg } = diagramSvg(e.drawing, page, { ids: clip.shapes.map((s) => s.id), padding: 2, language: lang() });
    try { storeMyShapes([...myShapes(), { id: D.newId('my'), name: v.name.trim(), clip, svg }]); } catch { app.notify('warning', t('diagram.err.storage')); return; }
    panels.openGroup('my');
    app.notify('success', t('diagram.notice.shapeSaved', { name: v.name.trim() }));
  }

  /** Rows of a table: from a file, typed or pasted; an org chart, or data for the shapes here. */
  async function tableDialog(what) {
    const org = what === 'org';
    const v = await bodyDialog({
      title: t(`diagram.cmd.${org ? 'orgData' : 'linkData'}`), glyph: org ? 'orgData' : 'linkData', width: 640,
      body: `<p class="dialog-note">${escapeHtml(t(org ? 'diagram.orgHelp' : 'diagram.linkHelp'))}</p><textarea class="outline-text" data-o="text" rows="14" spellcheck="false">${escapeHtml(org ? t('diagram.orgSample') : toCsv(shapeRows(ed().drawing, [ed().page()]).filter((r) => r[2]).map((r) => [r[2], ...r.slice(4)]), '\t').replace(/^\uFEFF/, '').trim())}</textarea>`,
      extraButtons: [{ id: 'file', label: t('diagram.fromFile'), icon: 'folderOpen' }],
      onMount: (box) => box.closest('.popup')?.querySelector('[data-dialog-button="file"]')?.addEventListener('click', async (event) => {
        event.preventDefault(); event.stopImmediatePropagation();
        const rows = await rowsOfFile();
        if (rows) box.querySelector('[data-o="text"]').value = rows;
      }, true),
      read: (box) => box.querySelector('[data-o="text"]').value,
    });
    if (!v?.trim()) return;
    if (org) {
      const e = ed();
      const before = new Set(e.page().shapes.map((s) => s.id));
      const bottom = D.contentBounds(e.page());
      e.change('orgData', (doc, page) => { orgChartFromData(page, v); const made = page.shapes.filter((s) => !before.has(s.id)).map((s) => s.id); if (bottom && made.length) { const b = D.contentBounds(page, made); D.moveShapes(page, made, Math.round(bottom.x - b.x), Math.round(bottom.y + bottom.h + 40 - b.y)); } });
      e.select(e.page().shapes.filter((s) => !before.has(s.id)).map((s) => s.id));
      e.view.fitPage();
      return;
    }
    const got = change('linkData', (doc, page) => linkDataCsv(doc, page, v));
    app.notify(got.matched ? 'success' : 'warning', t('diagram.notice.linked', { n: got.matched, total: got.rows }));
  }
  async function rowsOfFile() {
    const file = await app.chooseFile(['csv', 'tsv', 'txt', 'xlsx', 'xls', 'ods']);
    if (!file) return null;
    if (/\.(csv|tsv|txt)$/i.test(file.name)) return utf8(file.data);
    return (await app.sheetRows(file)).map((r) => r.map((c) => String(c).replace(/[\t\r\n]+/g, ' ')).join('\t')).join('\n');
  }
  async function listDialog() {
    const v = await bodyDialog({
      title: t('diagram.cmd.shapesFromList'), glyph: 'list', width: 520,
      body: `<p class="dialog-note">${escapeHtml(t('diagram.listHelp'))}</p><textarea class="outline-text" data-o="text" rows="12" spellcheck="false"></textarea>`,
      onMount: (box) => box.querySelector('textarea').focus(),
      read: (box) => box.querySelector('[data-o="text"]').value,
    });
    if (!v?.trim()) return;
    const e = ed();
    const ids = e.change('list', (doc, page) => shapesFromText(page, v, { at: { x: 60, y: 60 } }));
    e.change('list', (doc, page) => { const lines = page.shapes.filter((s) => D.isConnector(s) && ids.includes(s.from.id)).map((s) => s.id); const box = D.contentBounds(page, ids); const p = e.viewCenter(); D.moveShapes(page, [...ids, ...lines], Math.round(p.x - box.x - box.w / 2), Math.round(p.y - box.y - Math.min(box.h / 2, p.y - 40))); });
    e.select(ids);
  }

  /** A quick diagram from an outline, put into this drawing (an empty page takes its design too). */
  async function makeHere(kind) {
    const e = ed();
    const doc = await makerDialog({ kind });
    if (doc) addDrawing(e, doc);
  }
  async function examples() {
    const e = ed();
    const doc = await galleryDialog();
    if (doc) addDrawing(e, doc);
  }
  function addDrawing(e, doc) {
    if (e.drawing.pages.every((p) => !p.shapes.length)) {
      const title = e.drawing.title;
      e.replaceDrawing({ ...doc, title: doc.title || title });
      e.view.fitPage();
    } else e.insertDiagram(doc);
  }

  async function copyPicture() {
    const e = ed();
    const { diagramPicture } = await import('./picture.js');
    const made = await diagramPicture(e.drawing, e.page(), { ids: e.picked.ids.length ? e.picked.ids : null, language: lang() });
    await hooks.writePicture({ src: made.src, width: made.width, height: made.height, svg: made.svg, text: '' });
    app.notify('success', t('diagram.notice.pictureCopied'));
  }

  /** The drawing as a new document of another editor. */
  async function openElsewhere(type) {
    const e = ed();
    const name = app.activeName().replace(/\.[^.]+$/, '');
    if (type === 'word') await app.openBytes(`${name}.html`, text64(await toHtml(e.drawing)));
    else if (type === 'sheet') await app.openBytes(`${name}.csv`, text64(toCsv(shapeRows(e.drawing))));
    else if (type === 'slide') await app.addSlides(toSlides(e.drawing, await app.core('slide.new', { lang: lang() })), name);
    else {
      const { svgCanvas } = await import('./picture.js');
      const pages = [];
      for (const page of pagesOf(e.drawing)) {
        const { svg, width, height } = renderPageSvg(e.drawing, page, { area: 'page', printOnly: true, measure, language: lang() });
        const canvas = await svgCanvas(svg, width, height, 2.5, pageColor(e.drawing, page));
        pages.push({ width: width * 0.75, height: height * 0.75, image: canvas.toDataURL('image/png') });
      }
      await app.openPictures(pages, `${name}.pdf`);
    }
  }

  async function deletePage() {
    const e = ed();
    if (e.page().shapes.length && await confirmDialog({ title: t('diagram.cmd.pageDelete'), message: t('diagram.askDeletePage', { name: e.page().name }), icon: 'pageDelete', danger: true }) !== 'yes') return;
    e.deletePage();
  }
  async function renamePage() {
    const e = ed();
    const v = await formDialog({ title: t('diagram.cmd.pageRename'), icon: 'pageRename', fields: [{ id: 'name', label: t('diagram.name'), icon: 'textTool', value: e.page().name, autofocus: true }] });
    if (v?.name?.trim()) e.renamePage(e.page().id, v.name.trim());
  }
  function movePage(dir) { const e = ed(); e.movePageTo(e.page().id, e.drawing.pages.indexOf(e.page()) + dir); }
  /** The page as large as what is on it. */
  function fitToDrawing() {
    const e = ed();
    const ink = inkBounds(e.drawing, e.page());
    if (!ink) return;
    e.change('pageSetup', (doc, page) => {
      D.moveShapes(page, page.shapes.filter((s) => !s.groupId).map((s) => s.id), Math.round(24 - ink.x), Math.round(24 - ink.y));
      Object.assign(page, { paper: 'custom', width: Math.ceil(ink.w + 48), height: Math.ceil(ink.h + 48), autoSize: false });
    });
    e.view.fitPage();
  }

  // ───────────────────────── menus and tool bars

  const ids = {
    tools: TOOLS.map(([id]) => `dia.tool.${id}`),
    makers: MAKERS.map(({ id }) => `dia.make.${id}`),
    align: ['dia.alignLeft', 'dia.alignCenter', 'dia.alignRight', 'sep', 'dia.alignTop', 'dia.alignMiddle', 'dia.alignBottom', 'sep', 'dia.distributeH', 'dia.distributeV', 'dia.sameSize'],
    order: ['dia.bringFront', 'dia.bringForward', 'dia.sendBackward', 'dia.sendBack'],
    turn: ['dia.rotateRight', 'dia.rotateLeft', 'dia.flipH', 'dia.flipV'],
    route: ['dia.routeOrtho', 'dia.routeStraight', 'dia.routeCurved', 'sep', 'dia.arrowStart', 'dia.arrowEnd', 'sep', 'dia.reverse', 'dia.clearBends'],
    to: ['dia.toWord', 'dia.toSheet', 'dia.toSlides', 'dia.toPdf', 'sep', 'dia.copyPicture'],
    pages: ['dia.pageNew', 'dia.backgroundNew', 'dia.pageDuplicate', 'dia.pageDelete', 'dia.pageRename', 'sep', 'dia.pageLeft', 'dia.pageRight', 'sep', 'dia.pagePrev', 'dia.pageNext', 'sep', 'dia.pageSetup', 'dia.pageColor', 'dia.autoSize', 'dia.fitToDrawing'],
  };
  function menus(menuItems) {
    return {
      edit: menuItems(['undo', 'redo', 'sep', 'cut', 'copy', 'paste', 'dia.copyPicture', 'sep', 'dia.duplicate', 'dia.delete', 'dia.editText', 'sep', 'selectAll', 'dia.selectShapes', 'dia.selectConnectors', 'dia.selectSame', 'dia.selectNone', 'sep', 'find', 'replace', 'sep', 'settings']),
      insert: [
        { label: t('diagram.menu.tools'), icon: 'pencil', items: menuItems(ids.tools) },
        { label: t('diagram.menu.makers'), icon: 'diaFromText', items: menuItems(ids.makers) },
        ...menuItems(['dia.gallery', 'insertFromFile', 'sep', 'dia.text', 'dia.picture', 'dia.container', 'dia.callout', 'dia.titleBlock', 'dia.field', 'sep', 'dia.comment', 'dia.link', 'sep', 'dia.orgData', 'dia.shapesFromList', 'dia.saveShape']),
      ],
      format: [
        { label: t('submenu.font'), icon: 'font', items: menuItems(['dia.bold', 'dia.italic', 'dia.underline', 'dia.strike', 'sep', 'dia.fontGrow', 'dia.fontShrink', 'dia.textColor', 'sep', 'dia.textLeft', 'dia.textCenter', 'dia.textRight', 'sep', 'dia.textTop', 'dia.textMiddle', 'dia.textBottom']) },
        { label: t('diagram.menu.look'), icon: 'formatShape', items: menuItems(['dia.quickStyle', 'sep', 'dia.fill', 'dia.line', 'dia.lineWeight', 'dia.lineDash', 'dia.shadow']) },
        { label: t('diagram.menu.lines'), icon: 'connectorTool', items: menuItems(ids.route) },
        'sep',
        ...menuItems(['dia.formatPainter', 'dia.clearFormat']),
      ],
      arrange: [
        ...menuItems([...ids.order, 'sep']),
        { label: t('diagram.menu.align'), icon: 'alignMenu', items: menuItems(ids.align) },
        ...menuItems([...ids.turn, 'sep', 'dia.group', 'dia.ungroup', 'sep', 'dia.layout', 'dia.fishbone', 'sep', 'dia.lock']),
      ],
      design: menuItems(['dia.design', 'dia.variant', 'dia.pageColor', 'sep', 'dia.lineJumps', 'dia.avoidShapes', 'dia.glue']),
      data: menuItems(['dia.showData', 'dia.dataGraphics', 'dia.linkData', 'dia.newLayer', 'sep', ...ids.to]),
      pages: menuItems(ids.pages),
      view: [
        { label: t('submenu.zoom'), icon: 'zoomIn', items: menuItems(['zoomIn', 'zoomOut', 'zoom100', 'sep', 'fitPage', 'fitWidth', 'dia.fitHeight', 'dia.zoomSelection']) },
        { label: t('diagram.menu.show'), icon: 'eye', items: menuItems(['dia.rulers', 'dia.grid', 'dia.guides', 'dia.pageBreaks', 'dia.connectionPoints', 'dia.minimap', 'sep', 'dia.snapGrid', 'dia.smartGuides', 'dia.autoConnect']) },
        ...menuItems(['dia.present', 'sep', 'leftPanel', 'rightPanel', 'bottomPanel', 'statusBar', 'sep']),
        { label: `${t('cmd.themeMenu')}…`, icon: 'palette', run: () => app.run('themeMenu') },
        ...menuItems(['language', 'sep', 'home']),
      ],
    };
  }

  const toolbar = [
    ['new', 'open', 'save', 'print'],
    ['undo', 'redo'],
    ['cut', 'copy', 'paste'],
    ['dia.tool.pointer', 'dia.tool.connector', 'dia.tool.text'],
    ['dia.design', 'dia.layout', 'dia.present', 'find', 'dia.done'],
    ['zoom'],
  ];

  function renderFormatbar(host, h) {
    const fonts = fontNames(app);
    host.innerHTML = `<div class="toolbar-inner"><div class="toolbar-left">
      <div class="tool-group format-fields">
        <select id="dia-font" class="fb-font" data-icon="font" title="${escapeHtml(t('tip.font'))}" aria-label="${escapeHtml(t('tip.font'))}">${[...new Set(['Segoe UI', 'Malgun Gothic', ...fonts])].map((f) => `<option value="${escapeHtml(f)}" data-font="${escapeHtml(f)}">${escapeHtml(f)}</option>`).join('')}</select>
        <span class="stepper fb-size" title="${escapeHtml(t('tip.fontSize'))}">
          <button class="tool-button stepper-button-tool" data-command="dia.fontShrink" title="${escapeHtml(h.tip('dia.fontShrink'))}" aria-label="${escapeHtml(t('cmd.fontShrink'))}">${icon('minus')}</button>
          <input class="stepper-value" id="dia-size" type="text" inputmode="decimal" value="13" aria-label="${escapeHtml(t('tip.fontSize'))}" />
          <span class="stepper-unit" aria-hidden="true">px</span>
          <button class="tool-button stepper-button-tool" data-command="dia.fontGrow" title="${escapeHtml(h.tip('dia.fontGrow'))}" aria-label="${escapeHtml(t('cmd.fontGrow'))}">${icon('plus')}</button>
        </span>
      </div>
      <span class="tool-sep" aria-hidden="true"></span>
      ${h.group(['dia.bold', 'dia.italic', 'dia.underline', 'dia.strike'])}
      <div class="tool-group">${h.split('dia.textColor')}</div>
      <span class="tool-sep" aria-hidden="true"></span>
      ${h.group(['dia.textLeft', 'dia.textCenter', 'dia.textRight'])}
      <span class="tool-sep" aria-hidden="true"></span>
      <div class="tool-group">${h.split('dia.fill')}${h.split('dia.line')}</div>
      ${h.group(['dia.lineWeight', 'dia.lineDash'])}
      <span class="tool-sep" aria-hidden="true"></span>
      ${h.group(['dia.routeOrtho', 'dia.routeStraight', 'dia.routeCurved'])}
      <span class="tool-sep" aria-hidden="true"></span>
      ${h.group(['dia.bringFront', 'dia.sendBack', 'dia.group'])}
    </div></div>`;
  }
  function formatbarState(host) {
    const e = ed();
    const st = e?.styleOf();
    for (const el of host.querySelectorAll('select, input')) el.disabled = !st;
    if (!st) return;
    app.setSelect(host.querySelector('#dia-font'), st.font || 'Segoe UI');
    const size = host.querySelector('#dia-size');
    if (size && document.activeElement !== size) size.value = String(st.fontSize ?? 13);
  }
  function formatbarChange(el) {
    const e = ed();
    if (!e) return false;
    if (el.id === 'dia-font') { e.setStyle({ font: el.value }); e.focus(); return true; }
    if (el.id === 'dia-size') { const n = parseFloat(el.value); if (n > 0) e.setStyle({ fontSize: Math.min(400, n) }); e.focus(); return true; }
    return false;
  }

  /** Right click on the canvas: only what suits what is under the pointer. */
  function contextMenu(e, event, kind, payload = {}) {
    const at = { left: event.clientX, top: event.clientY };
    event.preventDefault?.();
    if (payload.guide) { app.contextMenu([{ label: t('diagram.removeGuide'), icon: 'trash', run: () => e.setGuide(payload.guide, null) }], at); return; }
    let items;
    const e1 = e.shapes;
    if (!e1.length) items = app.menuItems(['paste', 'selectAll', 'sep', 'dia.text', 'dia.picture', 'dia.container', 'dia.gallery', 'insertFromFile', 'sep', 'dia.layout', 'dia.design', 'dia.pageSetup', ...(hasMindMap(e.page()) ? ['dia.fishbone'] : []), 'sep', 'fitPage']);
    else if (e.boxes.length) {
      items = [...app.menuItems(['cut', 'copy', 'paste', 'dia.duplicate', 'dia.delete', ...(e1.length === 1 ? ['dia.editText'] : []), 'sep', 'dia.quickStyle', 'dia.fill', 'dia.line', 'dia.formatPainter', 'dia.clearFormat', 'sep']),
        ...(e1.length > 1 ? app.menuItems([...ids.align.filter((x) => x !== 'sep'), 'dia.group', 'sep']) : []),
        ...(e.shapes.some(D.isGroup) ? app.menuItems(['dia.ungroup']) : []),
        ...app.menuItems([...ids.order, ...ids.turn, 'sep', 'dia.callout', 'dia.container', 'dia.link', 'dia.comment', 'dia.saveShape', 'dia.copyPicture', 'dia.lock'])];
    } else items = app.menuItems(['cut', 'copy', 'dia.duplicate', 'dia.delete', 'dia.editText', 'sep', ...ids.route, 'sep', 'dia.line', 'dia.lineWeight', 'dia.lineDash', 'dia.formatPainter', 'sep', ...ids.order]);
    items.push(...(app.extraMenu?.('diagram') ?? []));
    app.contextMenu(items, at);
  }

  function status(e) {
    const pages = e.drawing.pages;
    const step = (id) => `<button class="status-item" data-command="${id}" title="${escapeHtml(t(commands[id].label))}" aria-label="${escapeHtml(t(commands[id].label))}">${icon(commands[id].icon)}</button>`;
    const list = [`<span class="dg-status-pages">${pages.length > 1 ? step('dia.pagePrev') : ''}<button class="status-item" data-panel-open="left:pages" title="${escapeHtml(t('diagram.tab.pages'))}">${icon('pagesPanel')}<span>${escapeHtml(e.page().name)} · ${pages.indexOf(e.page()) + 1}/${pages.length}</span></button>${pages.length > 1 ? step('dia.pageNext') : ''}${step('dia.pageNew')}</span>`,
      `<span class="status-item">${icon('stBasic')}<span>${escapeHtml(t('diagram.status', { n: e.page().shapes.filter((s) => !D.isGroup(s)).length }))}</span></span>`];
    if (e.picked.ids.length) list.push(`<span class="status-item">${icon('pointer')}<span>${escapeHtml(t('diagram.selected', { n: e.picked.ids.length }))}</span></span>`);
    if (e.toolId !== 'pointer') list.push(`<button class="status-item modified" data-command="dia.tool.pointer" title="${escapeHtml(t('diagram.toolOff'))}">${icon(TOOLS.find(([id]) => id === e.toolId)?.[1] ?? 'pointer')}<span>${escapeHtml(t(`diagram.tool.${e.toolId}`))}</span></button>`);
    if (e.link) list.push(`<button class="status-item modified" data-command="dia.done" title="${escapeHtml(t('diagram.cmd.done'))}">${icon('diaDone')}<span>${escapeHtml(t('diagram.inside', { name: e.link.name }))}</span></button>`);
    if (e.live) list.push(`<span class="status-item">${escapeHtml(e.live)}</span>`);
    return list.join('');
  }

  async function find(query, opts = {}) {
    const e = ed();
    panelState.found = e && query ? D.findMatches(e.drawing, query, { matchCase: opts.caseSensitive, whole: opts.wholeWord }) : [];
    if (panelState.found.length) { panelState.bottom = 'found'; showFound(0); }
    return panelState.found;
  }
  function showFound(i) {
    const e = ed();
    const f = panelState.found?.[i];
    if (!e || !f) return;
    if (e.page().id !== f.pageId) e.goToPage(f.pageId);
    e.select([f.id]);
    e.view.scrollToShape(f.id);
  }
  function replaceAll(query, replacement, opts = {}) { return ed()?.change('replace', (doc) => D.replaceText(doc, query, replacement, { matchCase: opts.caseSensitive, whole: opts.wholeWord })) ?? 0; }

  const hooks = {
    writeFormat: writeDiagram,
    writePicture: ({ src, width, height, svg, text }) => app.writePicture({ src, width, height, svg, text }),
    diagramMenu: contextMenu,
    showComments: () => { panelState.right = 'data'; app.showPanel('right'); app.renderPanels('right'); },
    openAttachment: (a) => { if (a?.data) app.download(a.name ?? 'attachment', a.data); },
  };

  return {
    type: 'diagram',
    commands,
    menuIcons: { edit: 'edit', insert: 'iconInsert', format: 'formatShape', arrange: 'bringFront', design: 'design', data: 'shapeData', pages: 'pagesPanel', view: 'eye' },
    menuOrder: ['file', 'edit', 'insert', 'format', 'arrange', 'design', 'data', 'pages', 'view', 'help'],
    menus,
    toolbar,
    renderFormatbar, formatbarState, formatbarChange,
    ...panels,
    showFound,
    status,
    find,
    replaceAll,
    formats: DIAGRAM_FORMATS,
    ownFormats: OWN_FORMATS,
    defaultFormat: 'mdg',
    exportCommands: ids.to.filter((x) => x !== 'sep' && x !== 'dia.toPdf'),
    printPlan,
    open: openDiagram,
    addDrawing,
    hooks,
    create: (host, ctx, doc) => new DiagramEditor(host, ctx, doc),
  };
}

/** The pages over the whole window, one at a time; the arrow keys turn them, Escape ends. */
export function present(e) {
  const pages = pagesOf(e.drawing);
  let at = Math.max(0, pages.indexOf(e.page()));
  const box = document.createElement('div');
  box.className = 'dg-present';
  box.tabIndex = -1;
  const draw = () => {
    const { svg, width, height } = diagramSvg(e.drawing, pages[at], { transparent: true, padding: 24, language: lang() });
    const wide = svg.replace('<svg ', '<svg preserveAspectRatio="xMidYMid meet" ').replace(` width="${width}" height="${height}"`, ' width="100%" height="100%"');
    box.style.background = pageColor(e.drawing, pages[at]);
    box.innerHTML = `<div class="dg-present-stage">${wide}</div><div class="dg-present-bar"><button type="button" class="icon-button" data-go="-1" title="${escapeHtml(t('diagram.cmd.pagePrev'))}" aria-label="${escapeHtml(t('diagram.cmd.pagePrev'))}">${icon('chevronLeft')}</button><span>${escapeHtml(pages[at].name)} · ${at + 1} / ${pages.length}</span><button type="button" class="icon-button" data-go="1" title="${escapeHtml(t('diagram.cmd.pageNext'))}" aria-label="${escapeHtml(t('diagram.cmd.pageNext'))}">${icon('chevronRight')}</button><button type="button" class="icon-button" data-go="0" title="${escapeHtml(t('diagram.presentEnd'))}" aria-label="${escapeHtml(t('diagram.presentEnd'))}">${icon('close')}</button></div>`;
  };
  const end = () => { document.removeEventListener('keydown', onKey, true); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); box.remove(); e.focus(); };
  const go = (d) => { const next = Math.max(0, Math.min(pages.length - 1, at + d)); if (next !== at) { at = next; draw(); } };
  const onKey = (event) => {
    event.stopPropagation(); event.preventDefault();
    if (event.key === 'Escape') end();
    else if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(event.key)) go(1);
    else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(event.key)) go(-1);
  };
  box.addEventListener('click', (event) => { const b = event.target.closest('[data-go]'); if (!b) { go(1); return; } if (b.dataset.go === '0') end(); else go(Number(b.dataset.go)); });
  document.addEventListener('keydown', onKey, true);
  draw();
  document.body.append(box);
  box.focus();
  document.documentElement.requestFullscreen?.().catch(() => {});
}

const dataUrl = (file) => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(file); });
export { FILL_PATTERNS, dataUrl };
