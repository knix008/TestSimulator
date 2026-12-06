// The chart workspace of one tab: the chart gallery (left), the chart on its stage with the data grid under (or
// beside) it, and the inspector (right). Panels fold to slim rails and resize with splitters; their sizes are
// settings. The chart is drawn by domain/chart/render.js and scaled to fit the stage (or to the zoom).
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { CHART_GROUPS, CHART_TYPES } from '../domain/chart/types.js';
import { renderChart } from '../domain/chart/render.js';
import { DataGrid } from './datagrid.js';
import { Inspector } from './inspector.js';
import { bindSheetTabs, renderSheetTabs } from '../ui/sheettabs.js';

// The chart window (chartwin.js) has no data panel: a grid that does nothing stands in.
const NO_GRID = { refresh() {}, destroy() {}, setActive() {}, drawRows() {}, focus() {}, commit() {}, selection: () => null };

export class ChartView {
  /** api: see app.js viewApi. */
  constructor(host, api) {
    this.host = host;
    this.api = api;
    this.query = '';
    const t = api.t;
    host.innerHTML = `<div class="ch-view">
      <aside class="pane pane-left ch-gallery" aria-label="${escapeHtml(t('gallery.title'))}">
        <div class="pane-head">${icon('chartGallery')}<span class="pane-title">${escapeHtml(t('gallery.title'))}</span><span class="grow"></span>${this.foldButton('left')}</div>
        <div class="pane-body"><label class="ch-search">${icon('search')}<input type="search" data-gallery-search placeholder="${escapeHtml(t('gallery.search'))}" aria-label="${escapeHtml(t('gallery.search'))}" spellcheck="false" /></label><div class="ch-types"></div></div>
      </aside>
      <div class="pane-rail rail-left">${this.foldButton('left')}<span class="rail-title">${escapeHtml(t('gallery.title'))}</span></div>
      <div class="splitter side-split" data-split="left" title="${escapeHtml(t('tip.splitter'))}"></div>
      <section class="ch-center">
        <div class="ch-stage-wrap">
          <div class="ch-stage-bar"></div>
          <div class="ch-stage" tabindex="-1"><div class="ch-canvas"></div><div class="ch-tip" hidden></div></div>
        </div>
        <div class="splitter grid-split" data-split="bottom" title="${escapeHtml(t('tip.splitter'))}"></div>
        <div class="pane pane-grid">
          <div class="pane-head">${icon('dataGrid')}<span class="pane-title">${escapeHtml(t('grid.title'))}</span><span class="ch-grid-tools"></span><span class="grow"></span><span class="ch-detach-slot"></span>${this.foldButton('bottom')}</div>
          <div class="pane-body ch-grid-body"></div>
          <div class="pane-body ch-sheet-body" hidden></div>
          <div class="pane-body ch-detached" hidden></div>
          <div class="sheet-tabs ch-sheet-tabs"></div>
        </div>
      </section>
      <div class="splitter map-split" data-split="right" title="${escapeHtml(t('tip.splitter'))}"></div>
      <aside class="pane pane-right ch-inspector" aria-label="${escapeHtml(t('inspector.panel'))}">
        <div class="pane-head">${icon('inspector')}<span class="pane-title">${escapeHtml(t('inspector.panel'))}</span><span class="grow"></span>${this.foldButton('right')}</div>
        <div class="pane-body ch-inspector-body"></div>
      </aside>
      <div class="pane-rail rail-right">${this.foldButton('right')}<span class="rail-title">${escapeHtml(t('inspector.panel'))}</span></div>
    </div>`;
    this.root = host.querySelector('.ch-view');
    this.stage = host.querySelector('.ch-stage');
    this.canvas = host.querySelector('.ch-canvas');
    this.tip = host.querySelector('.ch-tip');
    this.grid = api.chartWindow ? NO_GRID : new DataGrid(host.querySelector('.ch-grid-body'), api.grid);
    this.inspector = new Inspector(host.querySelector('.ch-inspector-body'), api.inspector);
    this.bind();
    // The sheets of the file: tabs under the data (each sheet has its own chart).
    this.sheetTabs = host.querySelector('.ch-sheet-tabs');
    if (!api.chartWindow && api.grid.sheets) bindSheetTabs(this.sheetTabs, { select: (i) => api.grid.selectSheet(i), rename: (i) => api.grid.renameSheet(i), menu: (event, i) => api.grid.sheetMenu(event, i), add: () => api.grid.addSheet() });
    this.resizer = new ResizeObserver(() => this.fit());
    this.resizer.observe(this.stage);
  }

  swapButton() {
    const tip = this.api.tip('dataMain');
    return `<button class="icon-button pane-swap" data-command="dataMain" title="${escapeHtml(tip)}" aria-label="${escapeHtml(tip)}">${icon('swapPanes')}</button>`;
  }

  foldButton(which) {
    const t = this.api.t;
    const key = { left: 'action.leftPanel', right: 'action.rightPanel', bottom: 'action.bottomPanel' }[which];
    return `<button class="icon-button pane-fold" data-fold="${which}" title="${escapeHtml(t(key))}" aria-label="${escapeHtml(t(key))}">${icon({ left: 'panelLeft', right: 'panelRight', bottom: 'panelBottom' }[which])}</button>`;
  }

  destroy() {
    this.resizer.disconnect();
    this.grid.destroy();
    if (this.sheetFrame) { this.sheetFrame = null; this.api.grid.onEmbedGone?.(); }
    this.host.innerHTML = '';
  }

  /** Everything again (another tab, settings, language). */
  refresh() {
    this.applyLayout();
    this.applyDetached();
    this.renderGallery();
    this.renderStageBar();
    this.renderGridTools();
    this.drawChart();
    this.grid.refresh();
    this.inspector.render();
    this.renderSheets();
  }

  /** The sheet tabs (none in the chart window). */
  renderSheets() {
    const sheets = this.api.chartWindow ? null : this.api.grid.sheets?.();
    this.sheetTabs.hidden = !sheets;
    if (sheets) renderSheetTabs(this.sheetTabs, sheets, this.api.t);
  }

  /** After a change of data or chart: the chart, the grid and (unless typing in it) the inspector. */
  update({ inspector = true, grid = true } = {}) {
    this.renderGallery();
    this.renderStageBar();
    this.drawChart();
    if (grid) this.grid.refresh();
    if (inspector) this.inspector.render();
    this.renderGridTools();
    this.applyDetached();
    this.renderSheets();
  }

  /**
   * The data panel: the Excel-like sheet (sheet.js embedded in a frame — the same editor as the data window) or the
   * simple table; while the data is edited in its own window (sheet.js) the panel says so and offers to bring it back.
   */
  applyDetached() {
    const t = this.api.t;
    const detached = Boolean(this.api.grid.detached?.());
    const sheet = Boolean(this.api.grid.sheetMode?.());
    this.root.classList.toggle('grid-detached', detached);
    this.root.classList.toggle('grid-sheet', sheet);
    // The chart in its own window: the data takes all the room; the panel's head offers to bring the chart back.
    const chartOut = Boolean(this.api.grid.chartDetached?.());
    this.root.classList.toggle('chart-detached', chartOut);
    this.applyMain();
    const slot = this.host.querySelector('.ch-detach-slot');
    const cmd = detached ? 'attachData' : 'detachData';
    const style = sheet ? 'gridStyle:simple' : 'gridStyle:sheet';
    const chartTip = this.api.tip(chartOut ? 'attachChart' : 'detachChart');
    const chartButton = this.api.chartWindow ? '' : `<button class="icon-button pane-chart-window ${chartOut ? 'active' : ''}" data-command="${chartOut ? 'attachChart' : 'detachChart'}" title="${escapeHtml(chartTip)}" aria-label="${escapeHtml(chartTip)}">${icon(chartOut ? 'attachWindow' : 'chartWindow')}</button>`;
    slot.innerHTML = `${chartOut ? '' : this.swapButton()}${chartButton}<button class="icon-button pane-grid-style" data-command="${style}" title="${escapeHtml(this.api.tip(style))}" aria-label="${escapeHtml(this.api.tip(style))}">${icon(sheet ? 'dataGrid' : 'sheetWindow')}</button><button class="icon-button pane-detach" data-command="${cmd}" title="${escapeHtml(this.api.tip(cmd))}" aria-label="${escapeHtml(this.api.tip(cmd))}">${icon(detached ? 'attachWindow' : 'detachWindow')}</button>`;
    const box = this.host.querySelector('.ch-detached');
    box.hidden = !detached;
    this.host.querySelector('.ch-grid-body').hidden = detached || sheet;
    const sheetBody = this.host.querySelector('.ch-sheet-body');
    sheetBody.hidden = detached || !sheet;
    if (sheet && !this.sheetFrame) {
      // Made once and kept (also while the data window is open): its selection, zoom and filter stay.
      const frame = document.createElement('iframe');
      frame.className = 'ch-sheet-frame';
      frame.title = t('sheet.title');
      frame.setAttribute('aria-label', t('sheet.title'));
      frame.src = this.api.grid.embedUrl();
      sheetBody.append(frame);
      this.sheetFrame = frame;
    } else if (!sheet && this.sheetFrame) {
      this.sheetFrame.remove();
      this.sheetFrame = null;
      this.api.grid.onEmbedGone?.();
    }
    if (detached) {
      const doc = this.api.doc();
      box.innerHTML = `<div class="ch-detached-card">${icon('sheetWindow')}<div><b>${escapeHtml(t('sheet.detachedTitle'))}</b><p>${escapeHtml(t('sheet.detachedText', { rows: doc?.table.rows.length ?? 0, cols: doc?.table.columns.length ?? 0 }))}</p></div>
        <span class="ch-detached-buttons"><button class="button" data-command="detachData" title="${escapeHtml(this.api.tip('detachData'))}">${icon('detachWindow')}<span>${escapeHtml(t('sheet.showWindow'))}</span></button><button class="button primary" data-command="attachData" title="${escapeHtml(this.api.tip('attachData'))}">${icon('attachWindow')}<span>${escapeHtml(t('action.attachData'))}</span></button></span></div>`;
    }
  }

  /**
   * Which pane has the main area: with settings.dataMain the data (sheet) fills the middle and the chart sits in the
   * panel below (or beside) it - CSS order only, so the sheet's frame is never moved (moving it would reload it).
   * The bottom panel's fold then folds the chart.
   */
  applyMain() {
    const s = this.api.settings();
    const main = Boolean(this.api.grid.dataMain?.());
    const r = this.root;
    const changed = r.classList.contains('data-main') !== main;
    r.classList.toggle('data-main', main);
    // With the chart in its own window the data panel is never folded away (it is all there is).
    const chartOut = Boolean(this.api.grid.chartDetached?.());
    // The workbook layout (the main window edits data; charts are in the chart window): the sheet is all there is.
    const workbook = Boolean(this.api.grid.workbook?.());
    r.classList.toggle('workbook', workbook);
    r.classList.toggle('fold-bottom', !workbook && !s.showBottomPanel && !main && !chartOut);
    r.classList.toggle('fold-chart', !workbook && !s.showBottomPanel && main);
    if (changed) this.renderStageBar();
  }

  applyLayout() {
    const s = this.api.settings();
    const r = this.root;
    r.dataset.layout = s.paneLayout;
    r.classList.toggle('fold-left', !s.showLeftPanel);
    r.classList.toggle('fold-right', !s.showRightPanel);
    this.applyMain();
    r.style.setProperty('--left-width', `${s.leftWidth}px`);
    r.style.setProperty('--right-width', `${Math.max(s.rightWidth, this.inspector?.minWidth ?? 0)}px`);
    r.style.setProperty('--bottom-height', `${s.bottomHeight}px`);
    r.style.setProperty('--grid-width', `${s.gridWidth}px`);
    r.style.setProperty('--row-height', `${s.rowHeight}px`);
    for (const b of r.querySelectorAll('[data-fold]')) {
      const open = { left: s.showLeftPanel, right: s.showRightPanel, bottom: s.showBottomPanel }[b.dataset.fold];
      b.setAttribute('aria-expanded', String(open));
    }
  }

  renderGallery() {
    const doc = this.api.doc();
    const L = this.api.language();
    const t = this.api.t;
    const q = this.query.trim().toLowerCase();
    const box = this.host.querySelector('.ch-types');
    const html = CHART_GROUPS.map((g) => {
      const items = CHART_TYPES.filter((c) => c.group === g.id && (!q || `${c.ko} ${c.en} ${c.id}`.toLowerCase().includes(q)));
      if (!items.length) return '';
      return `<section class="ch-group"><h4>${icon(g.icon)}<span>${escapeHtml(g[L])}</span></h4><div class="ch-type-grid">${items.map((c) => `<button type="button" class="ch-type ${doc?.chart.type === c.id ? 'active' : ''}" data-chart-type="${c.id}" aria-pressed="${doc?.chart.type === c.id}" title="${escapeHtml(`${c[L]} — ${c[`${L}Desc`]}`)}">${icon(c.icon)}<span>${escapeHtml(c[L])}</span></button>`).join('')}</div></section>`;
    }).join('');
    box.innerHTML = html || `<p class="ins-hint">${escapeHtml(t('gallery.none'))}</p>`;
  }

  renderStageBar() {
    const t = this.api.t;
    const doc = this.api.doc();
    const s = this.api.settings();
    const bar = this.host.querySelector('.ch-stage-bar');
    const main = this.root.classList.contains('data-main');
    // As the panel (data in the main area) the bar is also the chart panel's head: its name, swap and fold.
    const head = main ? `<span class="ch-chart-head">${icon('chartColumn')}<span class="pane-title">${escapeHtml(t('layout.chartPane'))}</span></span>` : '';
    const tail = main ? `<span class="ch-chart-tail">${this.swapButton()}${this.foldButton('bottom')}</span>` : '';
    if (!doc) { bar.innerHTML = `${head}<span class="grow"></span>${tail}`; return; }
    const o = doc.chart.options;
    // Icons only, as on the main toolbar: the name (and the current state) is the tooltip.
    const btn = (cmd, glyph, state = '', extra = '') => { const tip = state ? `${this.api.tip(cmd)} — ${state}` : this.api.tip(cmd); return `<button class="small-button icon-only ${extra}" data-command="${cmd}" ${state ? `data-tip-state="${escapeHtml(state)}" ` : ''}title="${escapeHtml(tip)}" aria-label="${escapeHtml(tip)}">${icon(glyph)}</button>`; };
    bar.innerHTML = `
      <span class="ch-size" title="${escapeHtml(t('inspector.size'))}">${icon('chartSize')}<span>${o.width} × ${o.height}px</span></span>
      <span class="ch-zoom">${btn('zoomOut', 'zoomOut')}${btn('zoomIn', 'zoomIn')}${btn('zoomFit', 'fitView', s.textZoom ? `${s.textZoom}%` : '')}</span>
      <span class="grow"></span>
      ${btn('toggleLabels', 'dataLabelsToggle', '', o.dataLabels ? 'on' : '')}
      ${btn('cycleLegend', 'legendIcon', `${t('inspector.legend')}: ${t(`pos.${o.legend}`)}`)}
      ${btn('paletteMenu', 'palette')}
      ${btn('copyImage', 'copyImage')}
      ${btn('exportChart', 'exportChart', '', 'primary')}${this.api.chartWindow ? '' : btn('detachChart', 'chartWindow', '', 'ch-detach-chart')}${tail}`;
    if (head) bar.insertAdjacentHTML('afterbegin', head);
    bar.querySelector('[data-fold]')?.setAttribute('aria-expanded', String(s.showBottomPanel));
  }

  renderGridTools() {
    const t = this.api.t;
    const doc = this.api.doc();
    const box = this.host.querySelector('.ch-grid-tools');
    if (!doc) { box.innerHTML = ''; return; }
    const tool = (cmd, glyph) => `<button class="icon-button" data-command="${cmd}" title="${escapeHtml(this.api.tip(cmd))}" aria-label="${escapeHtml(this.api.tip(cmd))}" ${this.api.enabled(cmd) ? '' : 'disabled'}>${icon(glyph)}</button>`;
    box.innerHTML = `<span class="ch-grid-count">${escapeHtml(t('grid.count', { rows: doc.table.rows.length, cols: doc.table.columns.length }))}</span>
      ${tool('addRow', 'addRow')}${tool('addColumn', 'addColumn')}${tool('deleteRows', 'deleteRow')}${tool('deleteColumns', 'deleteColumn')}
      <span class="tool-sep"></span>${tool('sortAsc', 'sortAsc')}${tool('sortDesc', 'sortDesc')}${tool('transpose', 'transpose')}
      <span class="tool-sep"></span>${tool('chartFromSelection', 'chartRange')}${tool('clearDataRange', 'dataGrid')}${tool(doc.chart.seriesIn === 'rows' ? 'seriesInColumns' : 'seriesInRows', doc.chart.seriesIn === 'rows' ? 'seriesIcon' : 'transpose')}
      <span class="tool-sep"></span>${tool('pasteData', 'pasteData')}${tool('importData', 'importData')}${tool('dataStats', 'dataStats')}
      <label class="ch-grid-filter" title="${escapeHtml(t('grid.filterTip'))}">${icon('filter')}<input type="search" data-grid-filter value="${escapeHtml(this.api.gridFilter())}" placeholder="${escapeHtml(t('grid.filter'))}" spellcheck="false" /></label>`;
  }

  /**
   * The chart element under a click: { kind: 'title' | 'subtitle' | 'legend' | 'axisTitle' | 'axis' | 'grid' |
   * 'plot' | 'labels' | 'background', axis? }, or null outside the chart.
   */
  partAt(target) {
    if (!target.closest('.ch-canvas')) return null;
    const axisTitle = target.closest('.axis-title');
    if (axisTitle) return { kind: 'axisTitle', axis: axisTitle.dataset.axis ?? 'x' };
    if (target.closest('.chart-title')) return { kind: 'title' };
    if (target.closest('.chart-subtitle')) return { kind: 'subtitle' };
    if (target.closest('g.legend')) return { kind: 'legend' };
    if (target.closest('.data-label')) return { kind: 'labels' };
    if (target.closest('.tick, .cat, line.axis, .axis, .zero')) return { kind: 'axis' };
    if (target.closest('.grid')) return { kind: 'grid' };
    if (target.closest('.plot-bg, .plot-border')) return { kind: 'plot' };
    return { kind: 'background' };
  }

  /** The picked element (a mark or another part) outlined on the chart. */
  markPicked() {
    const part = this.api.doc()?.selection?.part;
    for (const el of this.canvas.querySelectorAll('.picked')) el.classList.remove('picked');
    if (!part) return;
    const sel = {
      mark: `.mark[data-s="${part.series}"][data-r="${part.row}"]`, title: '.chart-title', subtitle: '.chart-subtitle', legend: 'g.legend',
      axisTitle: `.axis-title[data-axis="${part.axis}"]`, axis: '.tick, .cat, line.axis', grid: '.grid', plot: '.plot-bg, .plot-border', labels: '.data-label', background: '.chart-bg',
    }[part.kind];
    if (sel) for (const el of this.canvas.querySelectorAll(sel)) el.classList.add('picked');
  }

  /** The chart's colours for the theme background option. */
  drawChart() {
    const doc = this.api.doc();
    if (!doc) { this.canvas.innerHTML = ''; return; }
    const o = doc.chart.options;
    const result = renderChart(doc, { width: o.width, height: o.height, language: this.api.language(), theme: this.api.theme(), animate: this.api.settings().animateCharts && this.animateNext });
    this.animateNext = false;
    this.last = result;
    this.canvas.innerHTML = result.svg;
    this.canvas.classList.toggle('transparent', o.background === 'transparent');
    // The selected series stands out.
    const sel = doc.selection?.series;
    if (sel != null) for (const el of this.canvas.querySelectorAll(`.mark[data-s="${sel}"]`)) el.classList.add('selected');
    this.markPicked();
    this.fit();
  }

  /** Scales the picture to the stage (zoom 0 = fit) and centres it. */
  fit() {
    const svg = this.canvas.querySelector('svg');
    const doc = this.api.doc();
    if (!svg || !doc) return;
    const s = this.api.settings();
    const box = this.stage.getBoundingClientRect();
    const w = doc.chart.options.width;
    const h = doc.chart.options.height;
    const fitScale = Math.max(0.05, Math.min((box.width - 32) / w, (box.height - 32) / h));
    const scale = s.textZoom ? s.textZoom / 100 : fitScale;
    this.scale = scale;
    svg.style.width = `${Math.round(w * scale)}px`;
    svg.style.height = `${Math.round(h * scale)}px`;
    this.canvas.style.width = `${Math.round(w * scale)}px`;
    this.canvas.style.height = `${Math.round(h * scale)}px`;
    this.canvas.classList.toggle('scrolling', scale > fitScale + 0.001);
  }

  showTip(event, text) {
    if (!text || !this.api.settings().showTooltips) { this.tip.hidden = true; return; }
    this.tip.textContent = text;
    this.tip.hidden = false;
    const box = this.stage.getBoundingClientRect();
    const tw = this.tip.offsetWidth;
    const th = this.tip.offsetHeight;
    let x = event.clientX - box.left + this.stage.scrollLeft + 14;
    let y = event.clientY - box.top + this.stage.scrollTop + 14;
    if (x + tw > this.stage.scrollLeft + box.width - 6) x -= tw + 24;
    if (y + th > this.stage.scrollTop + box.height - 6) y -= th + 24;
    this.tip.style.left = `${x}px`;
    this.tip.style.top = `${y}px`;
  }

  bind() {
    const r = this.root;
    r.addEventListener('click', (event) => {
      const fold = event.target.closest('[data-fold]');
      if (fold) { this.api.onFold(fold.dataset.fold); return; }
      const type = event.target.closest('[data-chart-type]');
      if (type) { this.animateNext = true; this.api.onType(type.dataset.chartType); return; }
      const legend = event.target.closest('[data-legend]');
      // A legend that was just dragged does not also toggle the series it was grabbed by.
      if (this.legendDragged) { this.legendDragged = false; return; }
      if (legend && legend.dataset.legend !== '') { this.api.onLegend(Number(legend.dataset.legend)); return; }
      const markEl = event.target.closest('.ch-canvas .mark');
      if (markEl) { this.api.onMark({ series: markEl.dataset.s === '' ? null : Number(markEl.dataset.s), row: markEl.dataset.r === '' ? null : Number(markEl.dataset.r) }); return; }
      // Any other element of the chart is picked for editing in the panel (title, legend, axis, grid, plot …).
      if (event.target.closest('.ch-stage')) this.api.onPick(this.partAt(event.target));
    });
    // Drag the legend anywhere on the chart: it becomes a free legend at that spot (Style tab › Legend › Own spot).
    r.addEventListener('pointerdown', (event) => {
      const group = event.target.closest('.ch-canvas g.legend');
      if (!group || event.button !== 0) return;
      const svg = group.ownerSVGElement;
      const box = group.querySelector('.legend-box');
      if (!svg || !box) return;
      const scale = svg.viewBox.baseVal.width / svg.getBoundingClientRect().width || 1;
      const start = { x: event.clientX, y: event.clientY, bx: Number(box.getAttribute('x')), by: Number(box.getAttribute('y')) };
      let moved = false;
      const move = (e) => {
        const dx = (e.clientX - start.x) * scale;
        const dy = (e.clientY - start.y) * scale;
        if (!moved && Math.hypot(dx, dy) < 4 * scale) return;
        moved = true;
        group.setAttribute('transform', `translate(${dx} ${dy})`);
        group.classList.add('dragging');
      };
      const up = (e) => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        if (!moved) return;
        this.legendDragged = true;
        setTimeout(() => { this.legendDragged = false; }, 0);
        const w = svg.viewBox.baseVal.width;
        const h = svg.viewBox.baseVal.height;
        const x = Math.round(Math.max(0, Math.min(100, ((start.bx + (e.clientX - start.x) * scale) / w) * 100)) * 10) / 10;
        const y = Math.round(Math.max(0, Math.min(100, ((start.by + (e.clientY - start.y) * scale) / h) * 100)) * 10) / 10;
        this.api.onLegendMove(x, y);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      event.preventDefault();
    });
    r.addEventListener('dblclick', (event) => {
      const title = event.target.closest('.chart-title, .chart-subtitle, .axis-title');
      if (title) this.api.onEditText(title.classList.contains('chart-title') ? 'title' : title.classList.contains('chart-subtitle') ? 'subtitle' : 'axis', title.dataset.axis ?? null);
      else if (event.target.closest('.ch-canvas') && !event.target.closest('.mark')) this.api.onEditText('title');
    });
    r.addEventListener('input', (event) => {
      if (event.target.matches('[data-gallery-search]')) { this.query = event.target.value; this.renderGallery(); }
      if (event.target.matches('[data-grid-filter]')) this.api.onGridFilter(event.target.value);
    });
    this.stage.addEventListener('mousemove', (event) => {
      const el = event.target.closest('[data-tip]');
      this.showTip(event, el?.dataset.tip ?? '');
      for (const h of this.canvas.querySelectorAll('.mark.hover')) if (h !== el) h.classList.remove('hover');
      el?.classList.add('hover');
    });
    this.stage.addEventListener('mouseleave', () => { this.tip.hidden = true; for (const h of this.canvas.querySelectorAll('.mark.hover')) h.classList.remove('hover'); });
    this.stage.addEventListener('wheel', (event) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      this.api.onZoom(event.deltaY < 0 ? 1 : -1);
    }, { passive: false });
    r.addEventListener('contextmenu', (event) => {
      if (event.target.closest('.ch-stage')) {
        event.preventDefault();
        // What was clicked decides the menu: legend, axis title, axis, chart title, a mark (its series) or the plot.
        const t = event.target;
        const m = t.closest('.mark');
        const legendItem = t.closest('[data-legend]');
        const axisTitle = t.closest('.axis-title');
        const part = t.closest('g.legend') ? 'legend' : axisTitle ? 'axisTitle' : t.closest('.tick, .cat, line.axis, line.grid') ? 'axis' : t.closest('.chart-title, .chart-subtitle') ? 'title' : m ? 'mark' : 'plot';
        this.api.onContext(event, 'chart', { part, series: m && m.dataset.s !== '' ? Number(m.dataset.s) : legendItem && legendItem.dataset.legend !== '' ? Number(legendItem.dataset.legend) : null, row: m && m.dataset.r !== '' ? Number(m.dataset.r) : null, axis: axisTitle?.dataset.axis ?? null });
      }
      else if (event.target.closest('[data-chart-type]')) { event.preventDefault(); this.api.onContext(event, 'type', { id: event.target.closest('[data-chart-type]').dataset.chartType }); }
    });
    // Splitters: drag to resize the panels (sizes are settings).
    r.addEventListener('mousedown', (event) => {
      const split = event.target.closest('[data-split]');
      if (!split || event.button !== 0) return;
      event.preventDefault();
      const which = split.dataset.split;
      const s = this.api.settings();
      const startX = event.clientX;
      const startY = event.clientY;
      const side = this.api.settings().paneLayout === 'grid-right';
      const start = { left: s.leftWidth, right: s.rightWidth, bottom: side ? s.gridWidth : s.bottomHeight }[which];
      document.body.classList.add(which === 'bottom' && !side ? 'row-resizing' : 'col-resizing');
      const move = (e) => {
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        const value = which === 'left' ? start + dx : which === 'right' ? start - dx : side ? start - dx : start - dy;
        const key = which === 'left' ? 'leftWidth' : which === 'right' ? 'rightWidth' : side ? 'gridWidth' : 'bottomHeight';
        const limited = Math.round(Math.max(which === 'bottom' ? (side ? 240 : this.root.classList.contains('data-main') ? 160 : 90) : which === 'left' ? 180 : Math.max(260, this.inspector?.minWidth ?? 0), Math.min(which === 'bottom' && !side ? this.root.clientHeight - 160 : 900, value)));
        this.api.updateSettings({ [key]: limited }, { quiet: true });
        this.applyLayout();
      };
      const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); document.body.classList.remove('row-resizing', 'col-resizing'); this.api.onLayoutChanged(); };
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up);
    });
  }
}
