// The panels beside the cells in the workbook layout (the main window is the data editor):
//  left  — the workbook: its sheets, defined names, the function library and the objects on the sheet
//          (notes, links, data validation, merged cells);
//  right — the selected cells' properties: selection, number format, font, alignment, borders and styles,
//          data validation, note and link, row and column size, protection.
// The panels show only when settings.workbook is on (sheet.js gives them `api`, see panelApi()).
import { bindSteppers, stepperHtml } from './stepper.js';

const FONTS = ['', 'Segoe UI', 'Malgun Gothic', 'Arial', 'Calibri', 'Cambria', 'Consolas', 'Courier New', 'Georgia', 'Tahoma', 'Times New Roman', 'Verdana', 'D2Coding'];
const BORDER_CMDS = ['borderAll', 'borderOutline', 'borderTop', 'borderBottom', 'borderLeft', 'borderRight', 'borderThickBottom', 'borderNone'];
const LEFT_SECTIONS = ['sheets', 'names', 'functions', 'objects'];
const RIGHT_SECTIONS = ['selection', 'number', 'font', 'align', 'border', 'validation', 'note', 'size', 'protect'];

// Which sections are open and the function search: kept while the panels are made again (a settings change
// draws the editor anew).
const open = { functions: true, sheets: true, names: true, objects: false };
const openRight = Object.fromEntries(RIGHT_SECTIONS.map((k) => [k, !['validation', 'protect'].includes(k)]));
const fn = { query: '', category: 'all' };

export function createPanels(api) {
  const { S, t, icon, escapeHtml: h } = api;
  let editingText = false; // a note / link field is being typed into: the right panel waits

  const el = () => api.el();
  const on = () => Boolean(api.embed && api.settings().workbook);
  // A panel's own close button: its tip says it hides that panel.
  const hideButton = (id, nameKey) => {
    const c = api.commands()[id];
    if (!c) return '';
    const tip = t('sheet.tip.hidePanel', { name: t(nameKey) });
    return `<button type="button" class="sx-tool small close" data-cmd="${id}" title="${h(tip)}" aria-label="${h(tip)}">${icon(c.icon)}</button>`;
  };
  const cmd = (id, extra = '') => {
    const c = api.commands()[id];
    if (!c) return '';
    const checked = c.checked?.() ? 'on' : '';
    return `<button type="button" class="sx-tool ${extra} ${checked}" data-cmd="${id}" ${api.enabled(id) ? '' : 'disabled'} title="${h(api.tipOf(id))}" aria-label="${h(api.labelOf(id))}">${icon(c.icon)}</button>`;
  };
  const wideCmd = (id) => {
    const c = api.commands()[id];
    return `<button type="button" class="sx-pbtn ${c.checked?.() ? 'on' : ''}" data-cmd="${id}" ${api.enabled(id) ? '' : 'disabled'} title="${h(api.tipOf(id))}">${icon(c.icon)}<span>${h(api.labelOf(id))}</span></button>`;
  };
  const section = (side, key, glyph, body, tools = '') => {
    const isOpen = side === 'left' ? open[key] : openRight[key];
    return `<section class="sx-psec ${isOpen ? 'open' : ''}" data-psec="${side}:${key}">
      <header><button type="button" class="sx-psec-head" data-psec-toggle="${side}:${key}" aria-expanded="${isOpen}" title="${h(t(isOpen ? 'sheet.tip.foldSection' : 'sheet.tip.unfoldSection', { name: t(`sheet.panel.${key}`) }))}">${icon(isOpen ? 'chevronDown' : 'chevronRight', 'icon dim')}${icon(glyph)}<span>${h(t(`sheet.panel.${key}`))}</span></button>${tools ? `<span class="sx-psec-tools">${tools}</span>` : ''}</header>
      ${isOpen ? `<div class="sx-psec-body">${body}</div>` : ''}</section>`;
  };
  const row = (label, control) => `<div class="sx-prow"><span class="sx-plabel" title="${h(label)}">${h(label)}</span><div class="sx-pctl">${control}</div></div>`;
  const empty = (text) => `<p class="sx-pempty">${icon('info', 'icon dim')}<span>${h(text)}</span></p>`;

  // ───────────── left: the workbook
  function sheetsBody() {
    const names = S.sheets?.names ?? (S.docId ? [S.name] : []);
    const active = S.sheets?.active ?? 0;
    if (!S.docId) return empty(t('sheet.noChart'));
    return `<div class="sx-plist" role="listbox" aria-label="${h(t('sheet.panel.sheets'))}">${names.map((n, i) => { const hidden = Boolean(S.sheets?.hidden?.[i]); const color = S.sheets?.colors?.[i]; return `<button type="button" class="sx-pitem ${i === active ? 'on' : ''} ${hidden ? 'hidden-sheet' : ''}" data-psheet="${i}" role="option" aria-selected="${i === active}" title="${h(hidden ? `${n} — ${t('sheets.hiddenTip')}` : n)}"${color ? ` style="--tab-color:${h(color)}"` : ''}>${icon(hidden ? 'sheetHide' : 'sheetWindow')}<span>${h(n)}</span>${color ? '<i class="sx-pswatch"></i>' : ''}</button>`; }).join('')}</div>
      <div class="sx-pbar">${['sheetAdd', 'sheetRename', 'sheetDuplicate', 'sheetLeft', 'sheetRight', 'sheetDelete'].map((id) => cmd(id, 'small')).join('')}</div>`;
  }
  function namesBody() {
    const names = Object.entries(S.sheet?.names ?? {});
    return `${names.length ? `<div class="sx-plist">${names.map(([k, v]) => `<button type="button" class="sx-pitem" data-pname="${h(k)}" title="${h(`${k} = ${v}`)}">${icon('nameDefine')}<span><b>${h(k)}</b> <code>${h(v)}</code></span></button>`).join('')}</div>` : empty(t('sheet.name.none'))}
      <div class="sx-pbar">${cmd('defineName', 'small')}${cmd('nameManager', 'small')}</div>`;
  }
  /**
   * The functions that fit the search, best first: names that start with it, then names that hold it, then
   * descriptions that hold it (so each typed letter narrows the candidates).
   */
  function functionMatches() {
    const cats = api.functionCategories;
    const q = fn.query.trim().toUpperCase();
    const all = (fn.category === 'all' ? Object.values(cats).flat() : cats[fn.category] ?? []).filter((n, i, a) => a.indexOf(n) === i);
    if (!q) return all.sort();
    const rank = (n) => (n.startsWith(q) ? 0 : n.includes(q) ? 1 : t(`sheet.fn.${n}`, null, '').toUpperCase().includes(q) ? 2 : 3);
    return all.map((n) => [n, rank(n)]).filter(([, r]) => r < 3).sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])).map(([n]) => n);
  }
  /** One line per function: its name and, after it, its description (cut with … when the panel is narrow). */
  function functionList() {
    const list = functionMatches();
    return list.length ? list.map((n) => { const d = t(`sheet.fn.${n}`, null, ''); return `<button type="button" class="sx-pitem sx-pfn-item" data-pfn="${n}" title="${h(d ? `${n} — ${d}` : n)}">${icon('functionIcon')}<b>${n}</b><small>${h(d)}</small></button>`; }).join('') : empty(t('sheet.panel.fnNone'));
  }
  function functionsBody() {
    const cats = api.functionCategories;
    return `<div class="sx-pfind">${icon('search', 'icon dim')}<input type="search" data-pfn-query value="${h(fn.query)}" placeholder="${h(t('sheet.panel.fnSearch'))}" aria-label="${h(t('sheet.panel.fnSearch'))}" spellcheck="false" autocomplete="off" /></div>
      <select data-pfn-cat aria-label="${h(t('sheet.panel.fnCategory'))}" title="${h(t('sheet.panel.fnCategory'))}"><option value="all">${h(t('sheet.fncat.all'))}</option>${Object.keys(cats).map((k) => `<option value="${k}" ${fn.category === k ? 'selected' : ''}>${h(t(`sheet.fncat.${k}`))} (${cats[k].length})</option>`).join('')}</select>
      <div class="sx-plist sx-pfn">${functionList()}</div>`;
  }
  /** Only the candidate list is made again while typing: the search box keeps its focus and a word being composed (IME). */
  function refreshFunctions() {
    const list = el()?.left?.querySelector('.sx-pfn');
    if (!list) { renderLeft(); return; }
    list.innerHTML = functionList();
    list.scrollTop = 0;
  }
  function objectsBody() {
    const s = S.sheet ?? {};
    const items = [];
    const at = (k) => k.split(',').map(Number);
    for (const [k, v] of Object.entries(s.notes ?? {})) { const [r, c] = at(k); items.push({ glyph: 'noteAdd', label: api.addressOf(r, c), text: v, box: { r0: r, r1: r, c0: c, c1: c } }); }
    for (const [k, v] of Object.entries(s.links ?? {})) { const [r, c] = at(k); items.push({ glyph: 'linkInsert', label: api.addressOf(r, c), text: v, box: { r0: r, r1: r, c0: c, c1: c } }); }
    for (const v of s.valid ?? []) items.push({ glyph: 'dataValidation', label: api.rangeAddress(v.box), text: t(`sheet.valid.t.${v.type}`), box: v.box });
    for (const m of s.merges ?? []) items.push({ glyph: 'mergeCells', label: api.rangeAddress(m), text: t('sheet.panel.merged'), box: m });
    if (s.freeze && (s.freeze.rows || s.freeze.cols)) items.push({ glyph: 'freezePanes', label: api.addressOf(s.freeze.rows, s.freeze.cols), text: t('sheet.cmd.freezePanes'), box: null });
    if (s.protect?.on) items.push({ glyph: 'protectSheet', label: t('sheet.panel.sheet'), text: t('sheet.protectedOn'), box: null });
    return items.length ? `<div class="sx-plist">${items.map((x, i) => `<button type="button" class="sx-pitem" data-pobj="${i}" title="${h(`${x.label} — ${x.text}`)}">${icon(x.glyph)}<span><b>${h(x.label)}</b><small>${h(x.text)}</small></span></button>`).join('')}</div>` : empty(t('sheet.panel.noObjects'));
  }
  let objectBoxes = [];
  function renderLeft() {
    const box = el()?.left;
    if (!box || !on()) return;
    const keep = box.querySelector('.sx-pfn')?.scrollTop ?? 0;
    const focusQuery = document.activeElement?.matches?.('[data-pfn-query]');
    const s = S.sheet ?? {};
    objectBoxes = [
      ...Object.keys(s.notes ?? {}), ...Object.keys(s.links ?? {}),
    ].map((k) => { const [r, c] = k.split(',').map(Number); return { r0: r, r1: r, c0: c, c1: c }; }).concat((s.valid ?? []).map((v) => v.box), s.merges ?? [], [null, null]);
    box.innerHTML = `<div class="sx-ptitle">${icon('panelLeft')}<span>${h(t('sheet.panel.workbook'))}</span>${hideButton('workbookPanel', 'sheet.panel.workbook')}</div><div class="sx-pscroll">
      ${section('left', 'sheets', 'sheetWindow', sheetsBody(), `<span class="sx-pcount">${S.sheets?.names?.length ?? (S.docId ? 1 : 0)}</span>`)}
      ${section('left', 'names', 'nameManager', namesBody(), `<span class="sx-pcount">${Object.keys(s.names ?? {}).length}</span>`)}
      ${section('left', 'functions', 'functionIcon', functionsBody())}
      ${section('left', 'objects', 'dataGrid', objectsBody())}</div>`;
    const list = box.querySelector('.sx-pfn');
    if (list) list.scrollTop = keep;
    if (focusQuery) { const q = box.querySelector('[data-pfn-query]'); q?.focus(); q?.setSelectionRange(q.value.length, q.value.length); }
  }

  // ───────────── right: the selected cells
  function selectionBody() {
    const s = api.sel();
    const stats = api.boxStats(s);
    const nf = (v) => (Number.isFinite(v) ? Number(v.toFixed(6)).toLocaleString(api.lang()) : '—');
    const text = api.inputText(S.active.r, S.active.c);
    return `${row(t('sheet.panel.address'), `<code class="sx-pval">${h(api.rangeAddress(s))}</code>`)}
      ${row(t('sheet.panel.content'), `<span class="sx-pval" title="${h(text)}">${h(text || '—')}</span>`)}
      ${row(t('sheet.stat.count'), `<span class="sx-pval">${stats.count}</span>`)}
      ${stats.numbers ? row(t('sheet.stat.sum'), `<span class="sx-pval">${h(nf(stats.sum))}</span>`) + row(t('sheet.stat.average'), `<span class="sx-pval">${h(nf(stats.average))}</span>`) : ''}`;
  }
  function numberBody(f) {
    return `${row(t('sheet.numberFormat'), `<select data-pnum aria-label="${h(t('sheet.numberFormat'))}">${api.numberFormats.map((k) => `<option value="${k}" ${(f.fmt ?? 'general') === k ? 'selected' : ''}>${h(t(`sheet.fmt.${k}`))}</option>`).join('')}</select>`)}
      ${row(t('sheet.panel.decimals'), stepperHtml({ key: 'dec', value: f.dec ?? 2, min: 0, max: 10, step: 1, label: t('sheet.panel.decimals') }))}
      <div class="sx-pbar">${['formatThousands', 'formatCurrency', 'formatPercent', 'decimalMore', 'decimalLess', 'formatCustom'].map((id) => cmd(id, 'small')).join('')}</div>`;
  }
  function fontBody(f) {
    return `${row(t('sheet.panel.fontFamily'), `<select data-pfont aria-label="${h(t('sheet.panel.fontFamily'))}">${FONTS.map((x) => `<option value="${h(x)}" ${(f.ff ?? '') === x ? 'selected' : ''} ${x ? `style="font-family:${h(x)}"` : ''}>${h(x || t('sheet.panel.fontDefault'))}</option>`).join('')}</select>`)}
      ${row(t('sheet.panel.fontSize'), stepperHtml({ key: 'fs', value: f.fs ?? 13, min: 6, max: 96, step: 1, unit: 'px', label: t('sheet.panel.fontSize') }))}
      ${row(t('sheet.panel.style'), `<div class="sx-pbar inline">${['bold', 'italic', 'underline', 'strike'].map((id) => cmd(id, 'small')).join('')}</div>`)}
      ${row(t('sheet.cmd.textColor'), `<label class="sx-pcolor"><i style="background:${h(f.color ?? 'var(--text)')}"></i><input type="color" data-color="color" value="${h(f.color ?? '#000000')}" aria-label="${h(t('sheet.cmd.textColor'))}" /><span>${h(f.color ?? t('sheet.panel.auto'))}</span></label>${f.color ? `<button type="button" class="sx-tool small" data-pclear="color" title="${h(t('sheet.panel.reset'))}" aria-label="${h(t('sheet.panel.reset'))}">${icon('close')}</button>` : ''}`)}
      ${row(t('sheet.cmd.fillColor'), `<label class="sx-pcolor"><i style="background:${h(f.fill ?? 'transparent')}"></i><input type="color" data-color="fill" value="${h(f.fill ?? '#ffffff')}" aria-label="${h(t('sheet.cmd.fillColor'))}" /><span>${h(f.fill ?? t('sheet.panel.none'))}</span></label>${f.fill ? `<button type="button" class="sx-tool small" data-pclear="fill" title="${h(t('sheet.panel.reset'))}" aria-label="${h(t('sheet.panel.reset'))}">${icon('close')}</button>` : ''}`)}
      <div class="sx-pbar">${cmd('fontBigger', 'small')}${cmd('fontSmaller', 'small')}${cmd('formatPainter', 'small')}${cmd('clearFormats', 'small')}</div>`;
  }
  function alignBody(f) {
    return `${row(t('sheet.panel.horizontal'), `<div class="sx-pbar inline">${['alignLeft', 'alignCenter', 'alignRight'].map((id) => cmd(id, 'small')).join('')}</div>`)}
      ${row(t('sheet.panel.vertical'), `<div class="sx-pbar inline">${['alignTop', 'alignMiddle', 'alignBottom'].map((id) => cmd(id, 'small')).join('')}</div>`)}
      ${row(t('sheet.panel.indent'), stepperHtml({ key: 'ind', value: f.ind ?? 0, min: 0, max: 15, step: 1, label: t('sheet.panel.indent') }))}
      ${row(t('sheet.panel.wrap'), `<label class="sx-check"><input type="checkbox" data-pwrap ${f.wrap ? 'checked' : ''} /><span>${h(t('sheet.cmd.wrapText'))}</span></label>`)}
      <div class="sx-pgrid">${['mergeCenter', 'mergeAcross', 'mergeCells', 'unmergeCells'].map(wideCmd).join('')}</div>`;
  }
  function borderBody() {
    return `<div class="sx-pbar">${BORDER_CMDS.map((id) => cmd(id, 'small')).join('')}</div>
      <div class="sx-plabel-row">${h(t('sheet.panel.cellStyles'))}</div>
      <div class="sx-pstyles">${Object.keys(api.cellStyles).map((k) => `<button type="button" class="sx-pstyle" data-cmd="cellStyle:${k}" title="${h(api.labelOf(`cellStyle:${k}`))}" style="${api.swatchStyle(k)}">${h(api.labelOf(`cellStyle:${k}`))}</button>`).join('')}</div>
      <div class="sx-pbar">${cmd('condMenu', 'small')}${cmd('tableMenu', 'small')}${cmd('condClear', 'small')}</div>`;
  }
  function validationBody() {
    const rule = api.validationAt(S.active.r, S.active.c);
    const detail = rule ? (rule.type === 'list' ? rule.list : rule.type === 'custom' ? rule.formula : `${t(`sheet.valid.o.${rule.op ?? 'between'}`)} ${rule.a ?? ''}${rule.b ? ` ~ ${rule.b}` : ''}`) : '';
    return `${rule ? `${row(t('sheet.valid.type'), `<span class="sx-pval">${h(t(`sheet.valid.t.${rule.type}`))}</span>`)}${row(t('sheet.panel.rule'), `<span class="sx-pval" title="${h(detail)}">${h(detail)}</span>`)}${row(t('sheet.valid.style'), `<span class="sx-pval">${h(t(`sheet.valid.s.${rule.strict === false ? 'warning' : 'stop'}`))}</span>`)}` : empty(t('sheet.panel.noRule'))}
      <div class="sx-pgrid">${['dataValidation', 'clearValidation', 'circleInvalid', 'clearCircles'].map(wideCmd).join('')}</div>`;
  }
  function noteBody() {
    const key = `${S.active.r},${S.active.c}`;
    const note = S.sheet?.notes?.[key] ?? '';
    const link = S.sheet?.links?.[key] ?? '';
    return `<label class="sx-pfield"><span>${icon('noteAdd')}${h(t('sheet.panel.note'))}</span><textarea data-pnote rows="3" placeholder="${h(t('sheet.panel.notePlaceholder'))}" spellcheck="false">${h(note)}</textarea></label>
      <label class="sx-pfield"><span>${icon('linkInsert')}${h(t('sheet.panel.link'))}</span><input type="text" data-plink value="${h(link)}" placeholder="https://… / B12" spellcheck="false" /></label>
      <div class="sx-pbar">${['insertNote', 'deleteNote', 'showNotes', 'openLink', 'removeLink'].map((id) => cmd(id, 'small')).join('')}</div>`;
  }
  function sizeBody() {
    const { r, c } = S.active;
    return `${row(t('sheet.rowHeightLabel'), stepperHtml({ key: 'rowH', value: api.heightOf(r), min: 8, max: 400, step: 2, unit: 'px', label: t('sheet.rowHeightLabel') }))}
      ${row(t('sheet.columnWidthLabel'), stepperHtml({ key: 'colW', value: Math.round(api.baseWidth(c)), min: 24, max: 1200, step: 8, unit: 'px', label: t('sheet.columnWidthLabel') }))}
      <div class="sx-pbar">${['autofitRows', 'autofit', 'hideRows', 'unhideRows', 'hideColumns', 'unhideColumns'].map((id) => cmd(id, 'small')).join('')}</div>
      <div class="sx-pbar">${['insertCellsDown', 'insertCellsRight', 'deleteCellsUp', 'deleteCellsLeft', 'freezePanes', 'unfreezePanes'].map((id) => cmd(id, 'small')).join('')}</div>`;
  }
  function protectBody(f) {
    return `${row(t('sheet.panel.locked'), `<label class="sx-check"><input type="checkbox" data-plock ${f.unlocked ? '' : 'checked'} ${S.sheet?.protect?.on ? 'disabled' : ''} /><span>${h(t('sheet.cmd.lockCells'))}</span></label>`)}
      <p class="sx-pnote">${h(t(S.sheet?.protect?.on ? 'sheet.protectedOn' : 'sheet.panel.protectHint'))}</p>
      <div class="sx-pgrid">${wideCmd('protectSheet')}</div>`;
  }
  function renderRight() {
    const box = el()?.right;
    if (!box || !on() || editingText) return;
    const scroll = box.querySelector('.sx-pscroll')?.scrollTop ?? 0;
    const f = api.fmtOf(S.active.r, S.active.c) ?? {};
    box.innerHTML = `<div class="sx-ptitle">${icon('panelRight')}<span>${h(t('sheet.panel.cell'))}</span><code>${h(S.docId ? api.addressOf(S.active.r, S.active.c) : '')}</code>${hideButton('propertiesPanel', 'sheet.panel.cell')}</div>
      <div class="sx-pscroll ${S.docId ? '' : 'off'}">${S.docId ? [
        section('right', 'selection', 'selectRegion', selectionBody()),
        section('right', 'number', 'numberFormat', numberBody(f)),
        section('right', 'font', 'textColor', fontBody(f)),
        section('right', 'align', 'alignCenter', alignBody(f)),
        section('right', 'border', 'borderAll', borderBody()),
        section('right', 'validation', 'dataValidation', validationBody()),
        section('right', 'note', 'noteAdd', noteBody()),
        section('right', 'size', 'columnWidth', sizeBody()),
        section('right', 'protect', 'protectSheet', protectBody(f)),
      ].join('') : empty(t('sheet.noChart'))}</div>`;
    box.querySelector('.sx-pscroll').scrollTop = scroll;
  }

  // ───────────── layout: shown / hidden, widths
  function layout() {
    const root = el()?.sx;
    const main = el()?.left?.parentElement;
    if (!main) return;
    const st = api.settings();
    const showLeft = on() && st.sheetLeftPanel !== false;
    const showRight = on() && st.sheetRightPanel !== false;
    main.classList.toggle('workbook', on());
    main.classList.toggle('no-left', !showLeft);
    main.classList.toggle('no-right', !showRight);
    main.style.setProperty('--pl-w', `${Math.max(240, Math.min(520, st.sheetLeftWidth ?? 240))}px`);
    main.style.setProperty('--pr-w', `${Math.max(240, Math.min(560, st.sheetRightWidth ?? 300))}px`);
    root?.classList?.toggle('workbook', on());
    render();
    api.layoutGrid();
  }
  function render() { renderLeft(); renderRight(); }

  // ───────────── events
  function bind() {
    const main = el().left.parentElement;
    main.addEventListener('click', (event) => {
      const target = event.target;
      const toggle = target.closest('[data-psec-toggle]');
      if (toggle) {
        const [side, key] = toggle.dataset.psecToggle.split(':');
        if (side === 'left') { open[key] = !open[key]; renderLeft(); } else { openRight[key] = !openRight[key]; renderRight(); }
        return;
      }
      const sheet = target.closest('[data-psheet]');
      if (sheet) { if (sheetDragged) { sheetDragged = false; return; } api.sheetAction('select', Number(sheet.dataset.psheet)); return; }
      const name = target.closest('[data-pname]');
      if (name) { api.goToName(name.dataset.pname); api.focusGrid(); return; }
      const f = target.closest('[data-pfn]');
      if (f) { if (S.docId) api.insertFunction(f.dataset.pfn); return; }
      const obj = target.closest('[data-pobj]');
      if (obj) { const b = objectBoxes[Number(obj.dataset.pobj)]; if (b) { api.selectBox(b); api.focusGrid(); } return; }
      const clear = target.closest('[data-pclear]');
      if (clear) { api.setFormat({ [clear.dataset.pclear]: null }); }
    });
    // Sheets in the list dragged up or down: the sheet moves there (with Ctrl, a copy of it goes there).
    let sheetDragged = false;
    main.addEventListener('pointerdown', (event) => {
      const item = event.button === 0 && event.target.closest('[data-psheet]');
      if (!item || !api.sheetMove) return;
      const list = item.parentElement;
      const i = Number(item.dataset.psheet);
      const y0 = event.clientY;
      let line = null;
      let slot = i;
      let copy = false;
      const show = (e) => {
        copy = e.ctrlKey || e.metaKey;
        const items = [...list.querySelectorAll('[data-psheet]')];
        const at = items.find((x) => { const b = x.getBoundingClientRect(); return e.clientY < b.top + b.height / 2; });
        slot = at ? Number(at.dataset.psheet) : items.length;
        const lb = list.getBoundingClientRect();
        const b = (at ?? items[items.length - 1]).getBoundingClientRect();
        if (!line) { line = document.createElement('div'); line.className = 'sx-plist-drop'; list.append(line); list.classList.add('sheet-dragging'); }
        line.style.top = `${(at ? b.top : b.bottom) - lb.top + list.scrollTop - 1}px`;
        list.classList.toggle('sheet-copying', copy);
      };
      const move = (e) => { if (line || Math.abs(e.clientY - y0) >= 6) show(e); };
      const up = (e) => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        if (!line) return;
        line.remove(); line = null;
        list.classList.remove('sheet-dragging', 'sheet-copying');
        sheetDragged = true;
        setTimeout(() => { sheetDragged = false; }, 0);
        if (e && (copy || (slot !== i && slot !== i + 1))) api.sheetMove(i, slot, copy);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
    // Sheets in the list: the menu acts on the one right-clicked.
    main.addEventListener('pointerdown', (event) => {
      const sheet = event.target.closest('[data-psheet]');
      if (sheet) S.menuSheet = Number(sheet.dataset.psheet);
      else if (event.target.closest('.sx-panel-left .sx-pbar')) S.menuSheet = S.sheets?.active ?? 0;
    }, true);
    main.addEventListener('dblclick', (event) => {
      const sheet = event.target.closest('[data-psheet]');
      if (sheet) api.sheetAction('rename', Number(sheet.dataset.psheet));
    });
    main.addEventListener('input', (event) => {
      const target = event.target;
      if (target.matches('[data-pfn-query]')) { fn.query = target.value; refreshFunctions(); }
    });
    main.addEventListener('change', (event) => {
      const target = event.target;
      if (target.matches('[data-pfn-cat]')) { fn.category = target.value; refreshFunctions(); return; }
      if (target.matches('[data-pnum]')) { api.setNumberFormat(target.value); return; }
      if (target.matches('[data-pfont]')) { api.setFormat({ ff: target.value || null }); return; }
      if (target.matches('[data-pwrap]')) { api.setFormat({ wrap: target.checked || null }); return; }
      if (target.matches('[data-plock]')) { api.setFormat({ unlocked: target.checked ? null : true }); }
    });
    // Note and link: saved when the field is left (or Enter in the link).
    main.addEventListener('focusin', (event) => { if (event.target.matches('[data-pnote], [data-plink]')) editingText = true; });
    main.addEventListener('focusout', (event) => {
      const target = event.target;
      if (!target.matches('[data-pnote], [data-plink]')) return;
      editingText = false;
      const box = { r0: S.active.r, r1: S.active.r, c0: S.active.c, c1: S.active.c };
      const key = `${S.active.r},${S.active.c}`;
      const value = target.value.trim();
      if (target.matches('[data-pnote]') && value !== (S.sheet?.notes?.[key] ?? '')) api.setNote(api.sel(), value);
      else if (target.matches('[data-plink]') && value !== (S.sheet?.links?.[key] ?? '')) api.setLink(box, value);
      else renderRight();
    });
    main.addEventListener('keydown', (event) => {
      if (event.target.matches('[data-plink]') && event.key === 'Enter') { event.preventDefault(); event.target.blur(); api.focusGrid(); }
      if (event.target.matches('[data-pnote], [data-plink]') && event.key === 'Escape') { event.preventDefault(); editingText = false; renderRight(); api.focusGrid(); }
      if (event.target.matches('[data-pfn-query]') && event.key === 'Enter') { const first = main.querySelector('[data-pfn]'); if (first && S.docId) api.insertFunction(first.dataset.pfn); }
    });
    bindSteppers(main, (key, value) => stepped(key, value));
    // Splitters: drag to size a panel, double-click to hide it.
    for (const split of main.querySelectorAll('[data-split]')) {
      split.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        const left = split.dataset.split === 'left';
        const start = event.clientX;
        const from = left ? el().left.offsetWidth : el().right.offsetWidth;
        let width = from;
        document.body.classList.add('col-resizing');
        const move = (e) => {
          width = Math.max(240,   // one minimum for both side panels
            Math.min(left ? 520 : 560, from + (left ? 1 : -1) * (e.clientX - start)));
          main.style.setProperty(left ? '--pl-w' : '--pr-w', `${width}px`);
          api.layoutGrid();
        };
        const up = () => {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
          document.body.classList.remove('col-resizing');
          if (width !== from) api.sendSettings({ [left ? 'sheetLeftWidth' : 'sheetRightWidth']: Math.round(width) });
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
      });
      split.addEventListener('dblclick', () => api.run(split.dataset.split === 'left' ? 'workbookPanel' : 'propertiesPanel'));
    }
  }
  function stepped(key, value) {
    if (!Number.isFinite(value) || !S.docId) return;
    const s = api.sel();
    const lines = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
    if (key === 'dec') api.setFormat({ dec: value, ...(api.fmtOf(S.active.r, S.active.c)?.fmt ? {} : { fmt: 'number' }) });
    else if (key === 'fs') api.setFormat({ fs: value === 13 ? null : value });
    else if (key === 'ind') api.setFormat({ ind: value || null, ...(value && !api.fmtOf(S.active.r, S.active.c)?.align ? { align: 'left' } : {}) });
    else if (key === 'rowH') api.setSize('heights', lines(s.r0, s.r1), value === api.defaultHeight ? null : value);
    else if (key === 'colW') api.setSize('widths', lines(s.c0, s.c1), value);
  }

  return { render, renderLeft, renderRight, layout, bind, objectBox: (i) => objectBoxes[i] ?? null, sections: { left: LEFT_SECTIONS, right: RIGHT_SECTIONS } };
}
