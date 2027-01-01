// The diagram editor's panels. Left: the tools (drawing tools, things to put in, quick diagrams, every
// stencil) and the pages. Right: the look of what is selected, the page and the design, the data (fields,
// links, notes, layers). Below: the shapes as a list, and what was found.
import * as D from './core/diagram.js';
import { ARROWS, DASHES, DESIGNS, DESIGN_VARIANTS, FILL_PATTERNS, QUICK_VARIANTS, designById, panelDoc, pageColor, resolveShapeStyle, variantColors } from './core/designs.js';
import { CATEGORIES, masterById, mastersIn, searchMasters } from './core/stencils.js';
import { masterIcon } from './core/svg.js';
import { diagramSettings, myShapes, setDiagramSetting, storeMyShapes } from './diagrameditor.js';
import { screenTheme } from './dom.js';
import { MAKERS } from './makers.js';
import { diagramSvg, pageHasContent } from './picture.js';
import { sidePanel, bottomPanel, bottomEmpty, section, row, num, text, area, select, color, toggle, seg, buttons, actions, empty } from '../office/panel.js';
import { fontNames } from '../office/common.js';
import { showMenu } from '../ui/menu.js';
import { structureBody, structureTab } from '../office/structure.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t, getLanguage } from '../i18n.js';

const STORE = 'myomnidocs.diagramGroups';
const START_OPEN = ['draw', 'insert', 'make', 'basic', 'flowchart', 'arrows'];
const lang = () => (getLanguage() === 'en' ? 'en' : 'ko');
const HEX = /^#[0-9a-f]{6}$/i;

export function diagramPanels(app, { ed, commands, panelState, TOOLS }) {
  const GROUPS = [
    ['draw', TOOLS.map(([id]) => `dia.tool.${id}`)],
    ['insert', ['dia.text', 'dia.picture', 'dia.container', 'dia.callout', 'dia.titleBlock', 'dia.field', 'dia.comment', 'dia.link', 'dia.orgData', 'dia.shapesFromList', 'dia.gallery', 'insertFromFile']],
    ['make', MAKERS.map(({ id }) => `dia.make.${id}`)],
  ];
  const opened = (() => { try { return new Set(JSON.parse(localStorage.getItem(STORE)) ?? START_OPEN); } catch { return new Set(START_OPEN); } })();
  const keep = () => { try { localStorage.setItem(STORE, JSON.stringify([...opened])); } catch { /* no storage */ } };
  const openGroup = (id) => { opened.add(id); keep(); panelState.left = 'tools'; app.renderPanels('left'); };
  const query = () => String(panelState.toolQuery ?? '').trim().toLowerCase();

  // ───────────────────────── left: tools and stencils

  const group = (id, name, count, body, glyph = '') => {
    const open = Boolean(query()) || opened.has(id);
    return `<section class="insert-section ${open ? 'open' : 'folded'}"><button type="button" class="insert-group" data-act="dgFold:${escapeHtml(id)}" aria-expanded="${open}">${icon(open ? 'chevronDown' : 'chevronRight', 'icon tiny')}<span>${glyph ? icon(glyph) : ''}${escapeHtml(name)}</span><small>${count}</small></button>${open ? body() : ''}</section>`;
  };
  const cmd = (id) => {
    const c = app.command(id);
    const label = t(c.label);
    return `<button type="button" class="insert-tool ${c.checked?.() ? 'on' : ''}" data-act="dgRun:${id}" ${id.startsWith('dia.tool.') ? `data-tool-key="${id}"` : ''} title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" ${c.enabled && !c.enabled() ? 'disabled' : ''}>${icon(c.icon)}</button>`;
  };
  const tile = (m, doc) => `<button type="button" class="tool-shape dg-stencil" data-act="dgStencil:${escapeHtml(m.id)}" data-master="${escapeHtml(m.id)}" title="${escapeHtml(m.name[lang()])}" aria-label="${escapeHtml(m.name[lang()])}">${masterIcon(m.id, { size: 30, doc })}</button>`;
  const grid = (list, doc) => `<div class="tool-shape-grid">${list.map((m) => tile(m, doc)).join('')}</div>`;

  function toolsBody(e) {
    const q = query();
    const look = screenTheme();
    const doc = panelDoc(e.drawing, look.dark, look);
    const hit = (...texts) => !q || texts.some((x) => String(x ?? '').toLowerCase().includes(q));
    const parts = GROUPS.map(([id, list]) => {
      const name = t(`diagram.group.${id}`);
      const shown = list.filter((x) => app.command(x) && hit(x, name, t(app.command(x).label)));
      return shown.length ? group(id, name, shown.length, () => `<div class="insert-tools">${shown.map(cmd).join('')}</div>`) : '';
    });
    const mine = myShapes().filter((x) => hit(x.name, t('diagram.group.my')));
    if (mine.length) parts.push(group('my', t('diagram.group.my'), mine.length, () => `<div class="tool-shape-grid">${mine.map((x) => `<button type="button" class="tool-shape dg-stencil" data-act="dgStencil:my:${escapeHtml(x.id)}" data-master="my:${escapeHtml(x.id)}" title="${escapeHtml(x.name)}" aria-label="${escapeHtml(x.name)}"><img alt="" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(x.svg)}"></button>`).join('')}</div>`, 'myShapes'));
    const found = q ? new Set(searchMasters(q)) : null;
    for (const cat of CATEGORIES) {
      const all = mastersIn(cat.id);
      const list = !q || hit(cat.name.ko, cat.name.en) ? all : all.filter((m) => found.has(m));
      if (list.length) parts.push(group(cat.id, cat.name[lang()], list.length, () => grid(list, doc), cat.icon));
    }
    const all = (act, glyph, label) => `<button type="button" class="icon-button" data-act="${act}" title="${escapeHtml(t(label))}" aria-label="${escapeHtml(t(label))}">${icon(glyph)}</button>`;
    return `<div class="insert-panel tool-panel dg-tools"><div class="insert-search-row"><label class="insert-search nav-field">${icon('search')}<input type="search" data-f="toolQuery" value="${escapeHtml(panelState.toolQuery ?? '')}" placeholder="${escapeHtml(t('diagram.search'))}" aria-label="${escapeHtml(t('diagram.search'))}" spellcheck="false"/></label>${all('dgFoldAll:0', 'chevronDown', 'insert.unfoldAll')}${all('dgFoldAll:1', 'chevronUp', 'insert.foldAll')}</div>
      <p class="panel-note">${icon('info')}<span>${escapeHtml(t('diagram.toolsTip'))}</span></p>
      <div class="insert-scroll">${parts.join('') || empty('info', t('insert.none'))}</div></div>`;
  }

  function pagesBody(e) {
    const doc = e.drawing;
    return `${buttons(['dia.pageNew', 'dia.backgroundNew', 'dia.pageDuplicate', 'dia.pageDelete', 'dia.pageRename', 'dia.pageSetup', 'dia.pageLeft', 'dia.pageRight'].map((id) => [id, commands[id].icon, t(commands[id].label)]), { compact: true })}
      <div class="dg-page-list">${doc.pages.map((page) => {
    const { svg } = pageHasContent(doc, page) ? diagramSvg(doc, page, { area: 'page', transparent: false, language: lang() }) : { svg: '' };
    return `<button type="button" class="dg-page-card ${page === e.page() ? 'active' : ''}" data-act="dgPage:${escapeHtml(page.id)}" data-page="${escapeHtml(page.id)}" draggable="true" aria-pressed="${page === e.page()}" title="${escapeHtml(page.name)}"><span class="dg-page-thumb" style="aspect-ratio:${page.width}/${page.height};background:${escapeHtml(pageColor(doc, page))}">${svg ? `<img alt="" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}">` : ''}</span><span class="dg-page-name">${icon(page.background ? 'backgroundMenu' : 'pagesPanel')}<span>${escapeHtml(page.name)}</span></span></button>`;
  }).join('')}</div>`;
  }

  /** The page cards: a right click opens the page's menu, a double click renames it, dragging changes the order. */
  function watchCards(host) {
    if (host.dgCards) return;
    host.dgCards = true;
    const TYPE = 'application/x-omnidiagram-page';
    const card = (event) => (ed() ? event.target.closest('.dg-page-card') : null);
    const unmark = () => { for (const x of host.querySelectorAll('.dg-page-card.drop')) x.classList.remove('drop'); };
    host.addEventListener('contextmenu', (event) => {
      const at = card(event);
      if (!at) return;
      event.preventDefault(); event.stopPropagation();
      if (at.dataset.page !== ed().page().id) ed().goToPage(at.dataset.page);
      app.contextMenu(app.menuItems(['dia.pageNew', 'dia.pageDuplicate', 'dia.pageRename', 'dia.pageDelete', 'sep', 'dia.pageLeft', 'dia.pageRight', 'sep', 'dia.pageSetup']), { left: event.clientX, top: event.clientY });
    });
    host.addEventListener('click', (event) => { if (event.detail === 2 && card(event)) setTimeout(() => app.run('dia.pageRename'), 0); });
    host.addEventListener('dragstart', (event) => { const at = card(event); if (at) { event.dataTransfer.setData(TYPE, at.dataset.page); event.dataTransfer.effectAllowed = 'move'; } });
    host.addEventListener('dragover', (event) => { if (![...event.dataTransfer.types].includes(TYPE)) return; event.preventDefault(); unmark(); card(event)?.classList.add('drop'); });
    host.addEventListener('dragend', unmark);
    host.addEventListener('drop', (event) => {
      const id = event.dataTransfer.getData(TYPE); const at = card(event);
      unmark();
      if (!id) return;
      event.preventDefault(); event.stopPropagation();
      if (at && at.dataset.page !== id) ed().movePageTo(id, ed().drawing.pages.findIndex((x) => x.id === at.dataset.page));
    });
  }

  /** The pages, on each its shapes (a group holds its members) and its connectors with what they join. */
  function structure(e) {
    const pages = e.drawing.pages.map((page) => {
      const label = (s) => flat(s.text) || nameOf(s);
      const end = (x) => { const s = x?.id ? D.findShape(page, x.id) : null; return s ? label(s) : '…'; };
      const here = page === e.page();
      const row = (s) => {
        const joins = D.isConnector(s);
        return { id: `dia.${page.id}.${s.id}`, text: joins ? t('panel.structure.connector', { a: end(s.from), b: end(s.to) }) : label(s), tip: joins ? undefined : `${nameOf(s)}${s.text ? `: ${flat(s.text)}` : ''}`, meta: joins ? flat(s.text) : '', icon: joins ? 'connectorTool' : D.isGroup(s) ? 'groupShapes' : 'stBasic', act: `dgAt:${page.id}:${s.id}`, current: here && e.picked.ids.includes(s.id), children: D.isGroup(s) ? (s.children ?? []).map(row) : [] };
      };
      const list = [...page.shapes.filter((s) => !D.isConnector(s)), ...page.shapes.filter(D.isConnector)];
      return { id: `dia.${page.id}`, text: page.name, icon: 'pagesPanel', act: `dgPage:${page.id}`, meta: list.length, current: here && !e.picked.ids.length, shut: !here && list.length > 60, children: list.map(row) };
    });
    return structureBody([{ id: 'dia.pages', name: t('diagram.tab.pages'), rows: pages }]);
  }

  const LEFT = () => [structureTab(), ['tools', 'iconInsert', t('panel.tools')], ['pages', 'pagesPanel', t('diagram.tab.pages')]];
  function renderLeft(host, open) {
    watchCards(host);
    const e = ed();
    const old = host.querySelector('.insert-scroll');
    if (old) panelState.toolTop = old.scrollTop;
    const body = !e ? empty('info', t('bottom.noDocument')) : panelState.left === 'pages' ? pagesBody(e) : panelState.left === 'tools' ? toolsBody(e) : structure(e);
    // Typing and drawing must not lose their place: the same panel is not drawn twice.
    const key = open && e && panelState.left === 'tools' ? body : '';
    if (key && host.dgBody === key && host.querySelector('.dg-tools')) return;
    host.innerHTML = sidePanel({ side: 'left', open, tabs: LEFT(), tab: panelState.left, body, glyph: 'panelLeft' });
    host.dgBody = key;
    const now = host.querySelector('.insert-scroll');
    if (now) now.scrollTop = panelState.toolTop ?? 0;
  }

  /** The tool in use stays lit without the panel being drawn again. */
  document.addEventListener('diagram-tool-change', () => {
    for (const b of document.querySelectorAll('#left-panel .dg-tools [data-tool-key]')) b.classList.toggle('on', b.dataset.toolKey === `dia.tool.${ed()?.toolId}`);
  });

  // A stencil dragged onto the canvas goes where it is let go (a click puts it in the middle).
  let dragged = false;
  document.addEventListener('pointerdown', (event) => {
    const source = event.button === 0 ? event.target.closest?.('.dg-stencil[data-master]') : null;
    const e = source && ed();
    if (!e) return;
    dragged = false;
    let ghost = null;
    const over = (x, y) => { const r = e.view.scroll.getBoundingClientRect(); return x >= r.left && x < r.right && y >= r.top && y < r.bottom; };
    const move = (m) => {
      if (!ghost && Math.hypot(m.clientX - event.clientX, m.clientY - event.clientY) < 6) return;
      if (!ghost) { ghost = document.createElement('div'); ghost.className = 'dg-ghost'; ghost.innerHTML = source.innerHTML; document.body.append(ghost); dragged = true; }
      ghost.style.transform = `translate(${m.clientX - 22}px, ${m.clientY - 22}px)`;
      ghost.classList.toggle('over', over(m.clientX, m.clientY));
    };
    const end = (m) => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', end);
      document.removeEventListener('pointercancel', end);
      if (!ghost) return;
      ghost.remove();
      if (m.type === 'pointerup' && over(m.clientX, m.clientY)) { e.dropMaster(source.dataset.master, e.view.toPage(m.clientX, m.clientY)); e.focus(); }
      setTimeout(() => { dragged = false; });
    };
    event.preventDefault();
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', end);
    document.addEventListener('pointercancel', end);
  });
  document.addEventListener('contextmenu', (event) => {
    const own = event.target.closest?.('.dg-stencil[data-master^="my:"]');
    if (!own) return;
    event.preventDefault(); event.stopPropagation();
    showMenu([{ label: t('diagram.removeShape'), icon: 'trash', danger: true, run: () => { storeMyShapes(myShapes().filter((x) => x.id !== own.dataset.master.slice(3))); app.renderPanels('left'); } }], { left: event.clientX, top: event.clientY });
  }, true);

  // ───────────────────────── right

  const quickSwatch = (variant, accent) => {
    const doc = ed()?.drawing ?? {};
    const s = resolveShapeStyle(doc, { master: 'rect', qs: { variant, color: accent }, style: {} });
    const fill = s.fill === 'none' ? 'transparent' : s.fillPattern === 'linear' ? `linear-gradient(${s.fill}, ${s.fill2})` : s.fill;
    return `<span class="menu-swatch dg-quick" style="background:${fill};border-color:${s.line === 'none' ? 'transparent' : s.line};color:${s.textColor}">A</span>`;
  };
  const compact = (list) => buttons(list.map((id) => [id, commands[id].icon, t(commands[id].label)]), { compact: true });
  const unit = (e) => e.drawing.units ?? 'mm';
  const inUnit = (e, px) => { const v = D.toUnit(px, unit(e)); return Math.round(v * 100) / 100; };
  const dim = (e, key, px, min = 0) => num(key, inUnit(e, px), min, 100000, unit(e) === 'in' ? 0.1 : 1, unit(e));
  const opts = (list, prefix) => list.map((v) => [v, t(`${prefix}.${v}`)]);
  const pick = (value) => (HEX.test(value ?? '') ? value : '');

  function formatBody(e) {
    const shape = e.shapes[0];
    if (!shape) return empty('pointer', t('diagram.selectSomething'));
    const s = e.styleOf(shape);
    const boxes = e.boxes; const lines = e.connectors;
    const parts = [];
    if (boxes.length) {
      const qs = boxes[0].qs ?? {};
      parts.push(section('quickStyle', t('diagram.cmd.quickStyle'), `<div class="dg-quick-grid">${QUICK_VARIANTS.flatMap((variant) => [1, 2, 3, 4, 5, 6].map((n) => { const label = `${t(`diagram.quick.${variant}`)} ${n}`; return `<button type="button" class="${qs.variant === variant && (qs.color ?? 1) === n ? 'active' : ''}" data-act="dgQuick:${variant}:${n}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${quickSwatch(variant, n)}</button>`; })).join('')}</div>`));
      parts.push(section('fillColor', t('diagram.sec.fill'), [
        row('patternGallery', t('diagram.f.pattern'), select('s.fillPattern', s.fill === 'none' ? 'none' : s.fillPattern, opts(FILL_PATTERNS, 'diagram.pattern'))),
        s.fillPattern === 'none' || s.fill === 'none' ? '' : row('fillColor', t('diagram.f.fill'), color('s.fill', pick(s.fill), '#ffffff')),
        ['solid', 'none'].includes(s.fillPattern) || s.fill === 'none' ? '' : row('palette', t('diagram.f.fill2'), color('s.fill2', pick(s.fill2), '#ffffff', false)),
        s.fillPattern === 'linear' ? row('rotateRight', t('diagram.f.angle'), num('s.gradientAngle', s.gradientAngle, 0, 359, 15, '°')) : '',
        row('opacity', t('diagram.f.opacity'), num('s.fillOpacity', s.fillOpacity, 0, 100, 10, '%')),
      ].join('')));
    }
    parts.push(section('lineColor', t('diagram.sec.line'), [
      row('lineColor', t('diagram.f.color'), color('s.line', pick(s.line), '#4b5563')),
      row('lineWeight', t('diagram.f.width'), num('s.lineWidth', s.lineWidth, 0, 40, 0.5, 'px')),
      row('linePattern', t('diagram.f.dash'), select('s.dash', s.dash, opts(DASHES, 'diagram.dash'))),
      boxes.length ? row('rounding', t('diagram.f.rounding'), num('s.rounding', s.rounding, 0, 60, 1, 'px')) : '',
      lines.length ? row('routeOrtho', t('diagram.f.route'), seg('route', lines[0].route, [['orthogonal', 'routeOrtho', t('diagram.cmd.routeOrtho')], ['straight', 'routeStraight', t('diagram.cmd.routeStraight')], ['curved', 'routeCurved', t('diagram.cmd.routeCurved')]])) : '',
      lines.length ? row('arrowStart', t('diagram.f.start'), select('s.startArrow', s.startArrow, opts(ARROWS, 'diagram.arrow'))) : '',
      lines.length ? row('arrowEnd', t('diagram.f.end'), select('s.endArrow', s.endArrow, opts(ARROWS, 'diagram.arrow'))) : '',
      lines.length ? row('sameSize', t('diagram.f.arrowSize'), num('s.arrowSize', s.arrowSize, 0.5, 4, 0.25)) : '',
      lines.length ? row('distributeH', t('diagram.f.labelAt'), num('textPos', Math.round((lines[0].textPos ?? 0.5) * 100), 0, 100, 5, '%')) : '',
    ].join('')));
    parts.push(section('font', t('diagram.sec.text'), [
      e.shapes.length === 1 && !D.isGroup(shape) ? area('text', shape.text ?? '', t('diagram.textHere'), 2) : '',
      row('font', t('diagram.f.font'), select('s.font', s.font || '', [['', t('diagram.f.designFont')], ...[...new Set(['Segoe UI', 'Malgun Gothic', ...fontNames(app)])].map((f) => [f, f])])),
      row('fontUp', t('diagram.f.size'), num('s.fontSize', s.fontSize, 4, 400, 1, 'px')),
      row('textColor', t('diagram.f.color'), color('s.textColor', pick(s.textColor), '#1f2937')),
      compact(['dia.bold', 'dia.italic', 'dia.underline', 'dia.strike', 'dia.fontGrow', 'dia.fontShrink', ...(boxes.length ? ['dia.textLeft', 'dia.textCenter', 'dia.textRight', 'dia.textTop', 'dia.textMiddle', 'dia.textBottom'] : [])]),
      boxes.length ? row('rotateLeft', t('diagram.f.textAngle'), num('s.textAngle', s.textAngle, -180, 180, 15, '°')) : '',
      row('lineSpacing', t('diagram.f.spacing'), num('s.lineSpacing', s.lineSpacing, 0.8, 3, 0.1)),
      boxes.length ? row('margins', t('diagram.f.margin'), num('s.margin', s.margin, 0, 60, 1, 'px')) : '',
    ].join('')));
    if (boxes.length) {
      const b = boxes[0];
      parts.push(section('position', t('diagram.sec.size'), [
        row('alignLeft', 'X', dim(e, 'x', b.x, -100000)), row('alignTop', 'Y', dim(e, 'y', b.y, -100000)),
        row('distributeH', t('diagram.f.w'), dim(e, 'w', b.w)), row('distributeV', t('diagram.f.h'), dim(e, 'h', b.h)),
        row('rotateRight', t('diagram.f.turn'), num('angle', b.angle ?? 0, -360, 360, 15, '°')),
        row('shadow', t('diagram.cmd.shadow'), toggle('shadow', Boolean(s.shadow))),
        row('opacity', t('diagram.f.opacityAll'), num('s.opacity', s.opacity, 0, 100, 10, '%')),
      ].join('')));
    }
    parts.push(section('bringFront', t('diagram.sec.arrange'), compact([...(e.shapes.length > 1 ? ['dia.alignLeft', 'dia.alignCenter', 'dia.alignRight', 'dia.alignTop', 'dia.alignMiddle', 'dia.alignBottom'] : []), 'dia.bringFront', 'dia.bringForward', 'dia.sendBackward', 'dia.sendBack', 'dia.group', 'dia.ungroup', ...(boxes.length ? ['dia.rotateRight', 'dia.rotateLeft', 'dia.flipH', 'dia.flipV', 'dia.duplicate', 'dia.lock'] : [])])));
    return parts.join('');
  }

  function pageBody(e) {
    const doc = e.drawing; const page = e.page();
    const design = designById(doc.design);
    const backs = doc.pages.filter((p) => p.background && p !== page);
    return [
      section('pageSetup', t('diagram.sec.page'), [
        row('pageRename', t('diagram.name'), text('pageName', page.name)),
        row('pagesPanel', t('diagram.f.paper'), select('paper', page.paper, [...Object.keys(D.PAGE_SIZES).map((p) => [p, ['Screen', 'Wide'].includes(p) ? t(`diagram.paper.${p}`) : p]), ['custom', t('diagram.paper.custom')]])),
        row('rotateRight', t('diagram.f.orientation'), seg('orientation', page.orientation, [['portrait', 'portrait', t('diagram.portrait')], ['landscape', 'landscape', t('diagram.landscape')]])),
        row('distributeH', t('diagram.f.w'), dim(e, 'pageW', page.width)), row('distributeV', t('diagram.f.h'), dim(e, 'pageH', page.height)),
        row('autoSize', t('diagram.cmd.autoSize'), toggle('autoSize', page.autoSize)),
        row('pageBg', t('diagram.cmd.pageColor'), color('pageColor', pick(page.color), pageColor(doc, page))),
        page.background ? '' : row('backgroundMenu', t('diagram.f.background'), select('backgroundId', page.backgroundId ?? '', [['', t('color.none')], ...backs.map((p) => [p.id, p.name])])),
        row('position', t('diagram.f.units'), select('units', doc.units, D.UNITS.map((u) => [u, u]))),
      ].join('')),
      section('design', t('diagram.sec.design'), `<div class="dg-designs">${DESIGNS.map((d) => `<button type="button" class="${d.id === design.id ? 'active' : ''}" data-act="dgDesign:${d.id}" title="${escapeHtml(d.name[lang()])}" aria-label="${escapeHtml(d.name[lang()])}" style="background:${d.page}">${d.colors.slice(0, 4).map((c) => `<i style="background:${c}"></i>`).join('')}</button>`).join('')}</div>
        <div class="dg-variants">${Array.from({ length: DESIGN_VARIANTS }, (_, i) => `<button type="button" class="${doc.variant === i ? 'active' : ''}" data-act="dgVariant:${i}" title="${escapeHtml(t('diagram.variantN', { n: i + 1 }))}" aria-label="${escapeHtml(t('diagram.variantN', { n: i + 1 }))}">${variantColors(design.id, i).slice(0, 4).map((c) => `<i style="background:${c}"></i>`).join('')}</button>`).join('')}</div>`),
      section('connectorTool', t('diagram.sec.lines'), ['lineJumps', 'avoidShapes', 'glue', 'dataGraphics'].map((key) => row(commands[`dia.${key}`].icon, t(`diagram.cmd.${key}`), toggle(`o.${key}`, doc.options[key]))).join('')),
      section('grid', t('diagram.menu.show'), ['grid', 'rulers', 'guides', 'pageBreaks', 'connectionPoints', 'minimap', 'snapGrid', 'smartGuides', 'autoConnect'].map((id) => row(commands[`dia.${id}`].icon, t(`diagram.cmd.${id}`), toggle(`v.${id}`, commands[`dia.${id}`].checked()))).join('')),
      section('docProps', t('diagram.sec.props'), [row('textTool', t('diagram.field.title'), text('d.title', doc.title)), row('list', t('diagram.f.subject'), text('d.subject', doc.subject)), row('user', t('diagram.field.author'), text('d.author', doc.author)), row('stBusiness', t('diagram.f.company'), text('d.company', doc.company)), area('d.description', doc.description, t('diagram.f.description'), 2)].join('')),
    ].join('');
  }

  function dataBody(e) {
    const page = e.page();
    const one = e.shapes.length === 1 ? e.shapes[0] : null;
    const notes = one ? one.comments ?? [] : page.comments ?? [];
    const act = (a, glyph, label) => `<button type="button" class="icon-button" data-act="${a}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${icon(glyph)}</button>`;
    const parts = [];
    if (one && !D.isGroup(one)) {
      parts.push(section('shapeData', t('diagram.sec.data'), `${(one.data ?? []).map((f, i) => `<div class="dg-data-row"><input type="text" data-f="dk.${i}" value="${escapeHtml(f.label)}" aria-label="${escapeHtml(t('diagram.f.fieldName'))}"/><input type="text" data-f="dv.${i}" value="${escapeHtml(f.value)}" aria-label="${escapeHtml(t('diagram.f.fieldValue'))}"/>${act(`dgDataDrop:${i}`, 'trash', t('diagram.removeField'))}</div>`).join('')}${actions([['dgDataAdd', 'plus', t('diagram.addField')]])}${D.isConnector(one) ? '' : row('showData', t('diagram.cmd.showData'), toggle('showData', one.showData))}`));
      parts.push(section('hyperlink', t('diagram.sec.link'), row('pageRename', t('diagram.name'), text('name', one.name)) + row('globe', t('diagram.linkTo'), text('hyperlink', one.hyperlink, 'https://'))));
    }
    parts.push(section('comment', t(one ? 'diagram.sec.notes' : 'diagram.sec.pageNotes'), `${notes.map((c) => `<div class="dg-note"><b>${escapeHtml(c.author || t('diagram.someone'))}</b>${act(`dgNoteDrop:${c.id}`, 'trash', t('diagram.removeNote'))}<p>${escapeHtml(c.text)}</p></div>`).join('')}${area('commentNew', '', t('diagram.noteHere'), 2)}${actions([['dgNoteAdd', 'comment', t('diagram.addNote')]])}`));
    parts.push(section('layerProps', t('diagram.sec.layers'), `${page.layers.map((l) => `<div class="dg-layer" title="${escapeHtml(l.name)}"><input type="text" data-f="ln.${l.id}" value="${escapeHtml(l.name)}" aria-label="${escapeHtml(t('diagram.name'))}"/>${act(`dgLayer:visible:${l.id}`, l.visible ? 'eye' : 'eyeOff', t('diagram.layerShow'))}${act(`dgLayer:locked:${l.id}`, l.locked ? 'lock' : 'unlock', t('diagram.layerLock'))}${act(`dgLayer:put:${l.id}`, 'layers', t('diagram.layerPut'))}${act(`dgLayer:drop:${l.id}`, 'trash', t('diagram.layerDrop'))}</div>`).join('')}${buttons([['dia.newLayer', 'layerProps', t('diagram.cmd.newLayer')], ['dia.linkData', 'linkData', t('diagram.cmd.linkData')]])}`));
    return parts.join('');
  }

  const RIGHT = () => [['format', 'formatShape', t('diagram.tab.format')], ['page', 'design', t('diagram.tab.page')], ['data', 'shapeData', t('diagram.tab.data')]];
  function renderRight(host, open) {
    const e = ed();
    const old = host.querySelector('.insp-body');
    const top = old?.scrollTop ?? 0; const was = host.dataset.shownPanel;
    const body = !e ? empty('info', t('bottom.noDocument')) : panelState.right === 'page' ? pageBody(e) : panelState.right === 'data' ? dataBody(e) : formatBody(e);
    host.innerHTML = sidePanel({ side: 'right', open, tabs: RIGHT(), tab: panelState.right, body, glyph: 'panelRight' });
    host.dataset.shownPanel = panelState.right;
    const now = host.querySelector('.insp-body');
    if (now && was === panelState.right) now.scrollTop = top;
  }

  // ───────────────────────── bottom

  const nameOf = (s) => (D.isConnector(s) ? t('diagram.connector') : D.isGroup(s) ? t('diagram.group') : masterById(s.master).name[lang()]);
  const flat = (value) => String(value ?? '').replace(/\s*\n\s*/g, ' ');
  function renderBottom(host, open) {
    const e = ed();
    const found = panelState.found ?? [];
    const tabs = [['shapes', 'shapeData', t('diagram.tab.shapes'), e ? e.page().shapes.length : 0], ['found', 'search', t('sheet.panel.found'), found.length]];
    let body = bottomEmpty(t('bottom.noDocument'));
    if (e && panelState.bottom === 'found') {
      body = found.length ? `<div class="dg-list">${found.map((f, i) => { const page = D.pageById(e.drawing, f.pageId); const s = D.findShape(page, f.id); return s ? `<button type="button" class="dg-list-row" data-act="dgFound:${i}">${icon('search')}<span>${escapeHtml(page.name)}</span><span>${escapeHtml(nameOf(s))}</span><span>${escapeHtml(flat(s.text))}</span></button>` : ''; }).join('')}</div>` : bottomEmpty(t('find.none'));
    } else if (e) {
      const list = e.page().shapes;
      const line = (id) => { const s = id ? D.findShape(e.page(), id) : null; return s ? flat(s.text) || nameOf(s) : '…'; };
      body = list.length ? `<div class="dg-list">${list.slice(0, 1000).map((s) => `<button type="button" class="dg-list-row ${e.picked.ids.includes(s.id) ? 'active' : ''}" data-act="dgPick:${escapeHtml(s.id)}">${icon(D.isConnector(s) ? 'connectorTool' : D.isGroup(s) ? 'groupShapes' : 'stBasic')}<span>${escapeHtml(nameOf(s))}</span><span>${escapeHtml(flat(s.text))}</span><span>${escapeHtml(D.isConnector(s) ? `${line(s.from.id)} → ${line(s.to.id)}` : (s.data ?? []).map((f) => `${f.label}: ${f.value}`).join(' · '))}</span></button>`).join('')}</div>` : bottomEmpty(t('diagram.noShapes'));
    }
    host.innerHTML = bottomPanel({ open, tabs, tab: panelState.bottom, body });
  }

  // ───────────────────────── what the panels do

  const each = (e, label, fn, list = e.shapes) => { const ids = list.map((s) => s.id); e.change(label, (doc, page) => { for (const id of ids) fn(D.findShape(page, id), page, doc); }); };

  function onAct(act) {
    const e = ed();
    const [kind, ...rest] = act.split(':');
    const arg = rest.join(':');
    if (kind === 'dgFold') { if (opened.has(arg)) opened.delete(arg); else opened.add(arg); keep(); app.renderPanels('left'); return; }
    if (kind === 'dgFoldAll') { for (const id of [...GROUPS.map(([g]) => g), 'my', ...CATEGORIES.map((c) => c.id)]) { if (arg === '1') opened.delete(id); else opened.add(id); } keep(); app.renderPanels('left'); return; }
    if (!e) return;
    switch (kind) {
      case 'dgRun': app.run(arg); return;
      case 'dgStencil': if (!dragged) { e.dropMaster(arg); e.focus(); } return;
      case 'dgPage': e.goToPage(arg); return;
      case 'dgQuick': { const [variant, n] = rest; const ids = e.boxes.map((s) => s.id); e.change('quickStyle', (doc, page) => { D.clearStyle(page, ids); D.setQuickStyle(page, ids, { variant, color: Number(n) }); }); return; }
      case 'dgDesign': e.change('design', (doc) => { doc.design = arg; }); return;
      case 'dgVariant': e.change('design', (doc) => { doc.variant = Number(arg); }); return;
      case 'dgAt': if (e.page().id !== rest[0]) e.goToPage(rest[0]); e.select([rest[1]]); e.view.scrollToShape(rest[1]); return;
      case 'dgPick': e.select([arg]); e.view.scrollToShape(arg); return;
      case 'dgFound': { const f = panelState.found?.[Number(arg)]; if (f) { if (e.page().id !== f.pageId) e.goToPage(f.pageId); e.select([f.id]); e.view.scrollToShape(f.id); } return; }
      case 'dgDataAdd': each(e, 'data', (s) => { let n = (s.data ?? []).length + 1; while (s.data?.some((f) => f.key === `${t('diagram.f.fieldName')} ${n}`)) n += 1; s.data = D.normalizeData([...(s.data ?? []), { key: `${t('diagram.f.fieldName')} ${n}`, value: '' }]); }); app.renderPanels('right'); return;
      case 'dgDataDrop': each(e, 'data', (s) => { s.data = s.data.filter((_, i) => i !== Number(arg)); }); return;
      case 'dgNoteAdd': {
        const value = document.querySelector('#right-panel [data-f="commentNew"]')?.value.trim();
        if (!value) return;
        const note = () => ({ id: D.newId('cmt'), author: app.author?.() ?? '', text: value, at: new Date().toISOString(), done: false });
        if (e.shapes.length === 1) each(e, 'comment', (s) => { s.comments = [...(s.comments ?? []), note()]; });
        else e.change('comment', (doc, page) => { page.comments = [...(page.comments ?? []), note()]; });
        return;
      }
      case 'dgNoteDrop': e.change('comment', (doc, page) => { page.comments = (page.comments ?? []).filter((c) => c.id !== arg); for (const s of page.shapes) if (s.comments?.length) s.comments = s.comments.filter((c) => c.id !== arg); }); return;
      case 'dgLayer': {
        const [what, id] = rest;
        const ids = [...e.picked.ids];
        e.change('layer', (doc, page) => {
          const layer = page.layers.find((l) => l.id === id);
          if (what === 'drop') D.deleteLayer(page, id);
          else if (what === 'put') D.assignLayer(page, ids, id);
          else layer[what] = !layer[what];
        });
        return;
      }
      case 'clear': {
        if (arg === 'pageColor') { e.change('pageSetup', (doc, page) => { page.color = ''; }); return; }
        if (arg.startsWith('s.')) e.setStyle(arg === 's.textColor' ? { textColor: null } : { [arg.slice(2)]: 'none' });
        return;
      }
      default: if (commands[act]) app.run(act);
    }
  }

  function onField(key, value, el) {
    if (key === 'toolQuery') {
      panelState.toolQuery = value;
      const pos = el?.selectionStart ?? value.length;
      app.renderPanels('left');
      const box = document.querySelector('#left-panel [data-f="toolQuery"]');
      if (box) { box.focus(); try { box.setSelectionRange(pos, pos); } catch { /* not text */ } }
      return;
    }
    const e = ed();
    if (!e || key === 'commentNew') return;
    const n = Number(value);
    const checked = Boolean(el?.checked);
    const px = D.fromUnit(n, unit(e));
    if (key.startsWith('s.')) {
      const name = key.slice(2);
      const words = ['fill', 'fill2', 'line', 'fillPattern', 'dash', 'font', 'textColor', 'startArrow', 'endArrow'];
      if (!words.includes(name) && !Number.isFinite(n)) return;
      const patch = { [name]: words.includes(name) ? value : n };
      // A pattern on a shape without a fill needs its colour back; a colour on one with none, its fill.
      if (name === 'fillPattern' && value !== 'none') { e.change('format', (doc, page) => { for (const b of e.picked.ids) { const s = D.findShape(page, b); if (s && !D.isConnector(s)) { s.style.fillPattern = value; if (s.style.fill === 'none') delete s.style.fill; } } }); return; }
      if (name === 'fill') patch.fillPattern = ['none', undefined].includes(e.styleOf()?.fillPattern) ? 'solid' : e.styleOf().fillPattern;
      e.setStyle(patch, (['fill', 'fill2', 'fillPattern', 'gradientAngle', 'fillOpacity', 'rounding', 'textAngle', 'margin', 'opacity'].includes(name) ? e.boxes : ['startArrow', 'endArrow', 'arrowSize'].includes(name) ? e.connectors : e.shapes).map((s) => s.id));
      return;
    }
    if (key.startsWith('o.')) { e.change('options', (doc) => { doc.options[key.slice(2)] = checked; }); return; }
    if (key.startsWith('v.')) { const setting = { grid: 'showGrid', rulers: 'showRulers', guides: 'showGuides', pageBreaks: 'showPageBreaks', connectionPoints: 'showConnectionPoints', minimap: 'showMinimap', snapGrid: 'snapToGrid' }[key.slice(2)] ?? key.slice(2); if (diagramSettings()[setting] !== checked) { setDiagramSetting(setting, checked); e.view.render(); } return; }
    if (key.startsWith('d.')) { e.change('props', (doc) => { doc[key.slice(2)] = value; }); return; }
    if (key.startsWith('dk.') || key.startsWith('dv.')) { const i = Number(key.slice(3)); each(e, 'data', (s) => { const f = s.data?.[i]; if (!f) return; if (key[1] === 'v') f.value = value; else if (value.trim()) { f.key = value.trim(); f.label = f.key; } }); return; }
    if (key.startsWith('ln.')) { e.change('layer', (doc, page) => { const l = page.layers.find((x) => x.id === key.slice(3)); if (l && value.trim()) l.name = value.trim(); }); return; }
    switch (key) {
      case 'route': { const ids = e.connectors.map((c) => c.id); e.change('route', (doc, page) => { for (const id of ids) { const c = D.findShape(page, id); c.route = value; c.waypoints = []; } }); return; }
      case 'text': e.setShapeText(e.picked.ids[0], value); return;
      case 'textPos': each(e, 'text', (s) => { s.textPos = Math.max(0, Math.min(1, n / 100)); }, e.connectors); return;
      case 'x': case 'y': { if (!Number.isFinite(n)) return; const first = e.boxes[0]; const d = px - first[key]; e.moveSelection([...e.picked.ids], key === 'x' ? d : 0, key === 'y' ? d : 0); return; }
      case 'w': case 'h': if (n > 0) { const ids = e.boxes.map((s) => s.id); e.change('size', (doc, page) => { for (const id of ids) { const s = D.findShape(page, id); D.setBox(page, id, { x: s.x, y: s.y, w: s.w, h: s.h, [key]: px }); } }); } return;
      case 'angle': if (Number.isFinite(n)) { const ids = e.boxes.map((s) => s.id); e.change('rotate', (doc, page) => D.setAngle(page, ids, n)); } return;
      case 'shadow': e.setStyle({ shadow: checked }, e.boxes.map((s) => s.id)); return;
      case 'showData': each(e, 'showData', (s) => { s.showData = checked; }); return;
      case 'name': each(e, 'name', (s) => { s.name = value; }); return;
      case 'hyperlink': each(e, 'link', (s) => { s.hyperlink = value.trim(); }); return;
      case 'pageName': if (value.trim()) e.renamePage(e.page().id, value.trim()); return;
      case 'units': e.change('pageSetup', (doc) => { doc.units = value; }); return;
      default:
    }
    e.change('pageSetup', (doc, page) => {
      switch (key) {
        case 'paper': page.paper = value; if (value !== 'custom') Object.assign(page, D.paperSize(value, page.orientation)); break;
        case 'orientation': { page.orientation = value; const [a, b] = [Math.min(page.width, page.height), Math.max(page.width, page.height)]; [page.width, page.height] = value === 'landscape' ? [b, a] : [a, b]; break; }
        case 'pageW': case 'pageH': if (px >= 20) { page[key === 'pageW' ? 'width' : 'height'] = px; page.paper = 'custom'; } break;
        case 'autoSize': page.autoSize = checked; break;
        case 'pageColor': page.color = value; break;
        case 'backgroundId': page.backgroundId = value || null; break;
        default: break;
      }
    });
  }

  return { renderLeft, renderRight, renderBottom, leftTabs: LEFT, rightTabs: RIGHT, onAct, onField, onSeg: (key, value) => onField(key, value, null), openGroup, quickSwatch };
}
