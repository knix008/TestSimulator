// The Spreadsheet: what a geometry holds, as a table of which only the rows in sight are drawn; filters at the side.
import { COMPONENTS, arranged, cellText, filterOperations, filterStart, filteredRows, selectedTest, sheetObject, sheetOf, sheetSet, sheetTable, tabled } from '../../core/sheetops.js';
import { h } from '../dom.js';
import { opRow } from '../headmenus.js';
import { t } from '../i18n.js';
import { icon } from '../icons.js';
import { openMenu } from '../menus.js';
import { button, emptyNote, numField, panel, row, select, textField, toggle } from '../widgets.js';

const PART = { mesh: ['Mesh', '메시'], curves: ['Curves', '커브'], points: ['Point Cloud', '포인트 클라우드'], instances: ['Instances', '인스턴스'], gp: ['Drawing', '그림'], volume: ['Volume', '볼륨'] };
const DOMAIN = { POINT: ['Points', '점'], EDGE: ['Edges', '변'], FACE: ['Faces', '면'], CORNER: ['Face Corners', '면 모서리'], CURVE: ['Curves', '커브'], INSTANCE: ['Instances', '인스턴스'], LAYER: ['Layers', '레이어'] };
const COLUMN = { position: ['Position', '위치'], Vertices: ['Vertices', '꼭짓점'], Corners: ['Corners', '코너 수'], Vertex: ['Vertex', '꼭짓점'], Points: ['Points', '점 수'], Name: ['Name', '이름'], Rotation: ['Rotation', '회전'], Scale: ['Scale', '크기'], Opacity: ['Opacity', '불투명도'], radius: ['Radius', '반지름'], material_index: ['Material Index', '재질 번호'] };
const OPERATION = { EQUAL: ['Equal To', '같음'], GREATER: ['Greater Than', '보다 큼'], LESS: ['Less Than', '보다 작음'] };
const PART_NUMBER = { mesh: 0, points: 1, instances: 2, volume: 3, curves: 4, gp: 6 };
const DOMAIN_NUMBER = { POINT: 0, EDGE: 1, FACE: 2, CORNER: 3, CURVE: 4, INSTANCE: 5, LAYER: 6 };
const ROW = 20;
const columnName = (name) => (COLUMN[name] ? t(...COLUMN[name]) : name);
const startWidth = (c) => Math.min(280, Math.max(60, ({ INT: 60, BOOLEAN: 56, VALUE: 80, STRING: 130, INT2: 90 }[c.type] ?? c.width * 64), columnName(c.name).length * 7 + 26));

export function createSpreadsheet(app, el, area) {
  const state = area.state ??= {};
  const { ctx } = app;
  const s = sheetOf(ctx);
  const head = h('div', { className: 'sheet-head' });
  const body = h('div', { className: 'sheet-body' });
  const grid = h('div', { className: 'sheet-grid', dataset: { testid: 'spreadsheet' } }, head, body);
  const foot = h('div', { className: 'sheet-foot', dataset: { testid: 'sheet-foot' } });
  const side = h('div', { className: 'code-side', dataset: { testid: 'sheet-side' } });
  const root = h('div', { className: 'code-editor sheet-editor' }, h('div', { className: 'code-main' }, grid, foot), side);
  el.append(root);
  const choices = h('div', { style: { display: 'contents' } });
  const pin = h('button', { type: 'button', className: 'hdr-btn', dataset: { testid: 'sheet-pin' }, onClick: () => run('spreadsheet.toggle_pin') }, icon('pin', 13));
  const onlySelected = h('button', { type: 'button', className: 'hdr-btn', title: t('Show only the selected', '선택한 것만 표시'), dataset: { testid: 'sheet-selected' }, onClick: () => { s.onlySelected = !s.onlySelected; update(); } }, icon('tool-select', 13));
  const filterButton = h('button', { type: 'button', className: 'hdr-btn', title: t('Row filters', '행 필터'), dataset: { testid: 'sheet-filters' }, onClick: () => { state.side = !state.side; update(); } }, icon('filter', 13));
  let held = { key: null, set: null, table: null };
  let table = null;
  let columns = [];
  let rows = null;
  let drawn = '';
  const run = (id, props = {}) => { app.op(id, props); drawn = ''; update(); };
  const count = (set, c, d) => sheetTable(app.doc, set, c, d)?.rows ?? 0;
  const of = (part, d) => (part === 'mesh' && d === 'POINT' ? 'VERTEX' : d);

  const widths = () => ['52px', ...columns.map((c) => `${s.widths[c.name] ?? startWidth(c)}px`)].join(' ');
  const total = () => (rows ? rows.length : table?.rows ?? 0);
  const cell = (c, i) => {
    const v = c.at(i);
    const box = h('span', { className: `sheet-cell${c.type === 'STRING' ? ' words' : ''}` }, c.type === 'COLOR' && Array.isArray(v) ? h('i', { className: 'sheet-swatch', style: { background: `rgb(${v.slice(0, 3).map((x) => Math.round(255 * Math.min(1, Math.max(0, x)) ** (1 / 2.2))).join(' ')})` } }) : null, cellText(v, c.type));
    return box;
  };
  const draw = () => {
    if (!table) return;
    const from = Math.max(0, Math.floor(grid.scrollTop / ROW) - 4);
    const to = Math.min(total(), from + Math.ceil(grid.clientHeight / ROW) + 10);
    const key = `${from}|${to}|${held.key}|${widths()}`;
    if (key === drawn) return;
    drawn = key;
    const test = selectedTest(app.doc, sheetObject(app.doc, s), s.component, s.domain);
    const out = [];
    for (let k = from; k < to; k++) { const i = rows ? rows[k] : k; out.push(h('div', { className: `sheet-row${k % 2 ? ' odd' : ''}${test?.(i) ? ' picked' : ''}`, style: { top: `${k * ROW}px` } }, h('span', { className: 'sheet-cell sheet-index' }, String(i)), columns.map((c) => cell(c, i)))); }
    body.style.height = `${total() * ROW}px`;
    grid.style.setProperty('--sheet-columns', widths());
    body.replaceChildren(...out);
  };
  grid.addEventListener('scroll', draw);
  const sized = new ResizeObserver(draw);
  sized.observe(grid);

  const place = (x) => { const cells = [...head.children].slice(1); const i = cells.findIndex((c) => { const r = c.getBoundingClientRect(); return x < r.left + r.width / 2; }); return i < 0 ? cells.length : i; };
  const title = (c) => {
    const edge = h('i', { className: 'sheet-edge' });
    const one = h('span', { className: 'sheet-title', title: `${c.name} (${c.type})`, dataset: { column: c.name } }, h('b', null, columnName(c.name)), edge);
    const drag = (e, move, done) => { e.preventDefault(); e.stopPropagation(); const w = root.ownerDocument.defaultView; const up = (u) => { w.removeEventListener('pointermove', move); w.removeEventListener('pointerup', up); done(u); }; w.addEventListener('pointermove', move); w.addEventListener('pointerup', up); };
    edge.addEventListener('pointerdown', (e) => {
      const was = one.getBoundingClientRect().width; let width = was;
      drag(e, (m) => { width = Math.max(30, was + m.clientX - e.clientX); s.widths[c.name] = width; draw(); }, () => { if (width !== was) run('spreadsheet.resize_column', { column: c.name, width }); });
    });
    edge.addEventListener('dblclick', (e) => { e.stopPropagation(); fit(c); });
    one.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target === edge) return;
      const line = h('i', { className: 'sheet-drop' });
      let to = null;
      drag(e, (m) => { if (to === null && Math.abs(m.clientX - e.clientX) < 5) return; to = place(m.clientX); one.classList.add('moving'); const cells = [...head.children].slice(1); const at = cells[to]?.getBoundingClientRect().left ?? cells.at(-1).getBoundingClientRect().right; line.style.left = `${at - grid.getBoundingClientRect().left + grid.scrollLeft - 1}px`; if (!line.isConnected) grid.append(line); },
        () => { line.remove(); one.classList.remove('moving'); if (to === null) return; const from = columns.indexOf(c); run('spreadsheet.reorder_columns', { column: c.name, to: to > from ? to - 1 : to }); });
    });
    one.addEventListener('contextmenu', (e) => {
      e.preventDefault(); e.stopPropagation();
      const i = columns.indexOf(c);
      const item = (id, props, more) => ({ ...opRow(app, id, props, { run, ...more }), testid: more.testid });
      openMenu([
        { label: t('Fit Column', '열 너비 맞추기'), icon: 'tool-scale', testid: 'sheet-fit', onClick: () => fit(c) }, { label: t('Fit All Columns', '모든 열 너비 맞추기'), icon: 'resize', testid: 'sheet-fit-all', onClick: () => columns.forEach(fit) }, null,
        ...(i > 0 ? [item('spreadsheet.reorder_columns', { column: c.name, to: i - 1 }, { label: t('Move Left', '왼쪽으로'), icon: 'left', testid: 'sheet-left' })] : []), ...(i < columns.length - 1 ? [item('spreadsheet.reorder_columns', { column: c.name, to: i + 1 }, { label: t('Move Right', '오른쪽으로'), icon: 'right', testid: 'sheet-right' })] : []),
        ...(s.order.length || Object.keys(s.widths).length ? [{ label: t('Columns as at First', '열을 처음대로'), icon: 'reset', testid: 'sheet-reset', onClick: () => { s.order = []; s.widths = {}; drawn = ''; update(); } }] : []), null,
        { label: t('Filter by This Column', '이 열로 거르기'), icon: 'filter', testid: 'sheet-filter-column', onClick: () => { app.op('spreadsheet.add_row_filter_rule'); Object.assign(s.filters.at(-1), { column: c.name, value: null }); state.side = true; update(); } },
      ], e.clientX, e.clientY);
    });
    return one;
  };
  function fit(c) { run('spreadsheet.fit_column', { column: c.name, measure: columnName(c.name).length * 8 + 22 }); }

  // ─────────────── filters
  let sideKey = '';
  const syncSide = () => {
    side.classList.toggle('open', Boolean(state.side));
    if (!state.side) { sideKey = ''; return; }
    const key = JSON.stringify([s.filters, s.useFilter, table?.columns.map((c) => c.name)]);
    if (key === sideKey || app.widgetActive(side)) return;
    sideKey = key;
    const names = table?.columns ?? [];
    const changed = () => { drawn = ''; update(); };
    const rule = (f, i) => {
      const c = names.find((x) => x.name === f.column);
      const value = f.value ?? (c ? filterStart(c) : 0);
      const number = (x, put, n) => numField({ value: x, int: c.type === 'INT' || c.type === 'INT2', step: c.type.startsWith('INT') ? 1 : 0.1, testid: `sheet-value-${i}${n ?? ''}`, onChange: (v, final) => { put(v); if (final) changed(); else { drawn = ''; update(); } } });
      const values = !c ? [] : c.type === 'BOOLEAN' ? [toggle({ value, label: t('On', '켜짐'), testid: `sheet-value-${i}`, onChange: (v) => { f.value = v; changed(); } })]
        : c.type === 'STRING' ? [row(t('Value', '값'), textField({ value, testid: `sheet-value-${i}`, onChange: (v) => { f.value = v; changed(); } }))]
          : c.width > 1 ? value.map((x, n) => row('XYZW'[n] ?? String(n), number(x, (v) => { f.value = [...(f.value ?? value)]; f.value[n] = v; }, `-${n}`))) : [row(t('Value', '값'), number(value, (v) => { f.value = v; }))];
      return h('div', { className: 'sheet-rule', dataset: { testid: `sheet-rule-${i}` } },
        h('div', { className: 'sheet-rule-head' }, toggle({ value: f.enabled, label: '', testid: `sheet-rule-on-${i}`, onChange: (v) => { f.enabled = v; changed(); } }), select({ value: f.column, options: [...(c ? [] : [[f.column, `${f.column} (${t('not here', '없음')})`]]), ...names.map((x) => [x.name, columnName(x.name)])], testid: `sheet-column-${i}`, onChange: (v) => { f.column = v; f.value = null; f.operation = 'EQUAL'; changed(); } }),
          h('button', { type: 'button', className: 'icon-btn', title: t('Remove', '제거'), dataset: { testid: `sheet-rule-remove-${i}` }, onClick: () => run('spreadsheet.remove_row_filter_rule', { index: i }) }, icon('close', 11))),
        ...(c && filterOperations(c.type).length > 1 ? [row(t('Operation', '비교'), select({ value: f.operation, options: filterOperations(c.type).map((o) => [o, t(...OPERATION[o])]), testid: `sheet-operation-${i}`, onChange: (v) => { f.operation = v; changed(); } }))] : []),
        ...values,
        ...(c && f.operation === 'EQUAL' && !['BOOLEAN', 'STRING', 'INT', 'INT2'].includes(c.type) ? [row(t('Threshold', '허용 오차'), numField({ value: f.threshold, min: 0, step: 0.01, testid: `sheet-threshold-${i}`, onChange: (v, final) => { f.threshold = v; if (final) changed(); } }))] : []));
    };
    side.replaceChildren(panel('sheet-filters', t('Row Filters', '행 필터'), [
      toggle({ value: s.useFilter !== false, label: t('Use Filters', '필터 사용'), testid: 'sheet-use-filters', onChange: (v) => { s.useFilter = v; changed(); } }),
      ...s.filters.map(rule), button(t('Add Filter', '필터 추가'), () => run('spreadsheet.add_row_filter_rule'), { icon: 'add', testid: 'sheet-filter-add' }),
    ], { icon: 'filter' }));
  };

  let choiceKey = '';
  function update() {
    const { doc } = app;
    const obj = sheetObject(doc, s);
    pin.classList.toggle('on', Boolean(s.pin)); pin.title = s.pin ? t(`Pinned to ${obj?.name}`, `${obj?.name} 에 고정됨`) : t('Keep showing this object', '이 오브젝트에 고정');
    onlySelected.classList.toggle('on', s.onlySelected);
    filterButton.classList.toggle('on', Boolean(state.side));
    if (!tabled(obj)) {
      table = null; held = { key: null }; drawn = ''; choiceKey = '';
      choices.replaceChildren(); head.replaceChildren(); body.style.height = ''; body.replaceChildren(emptyNote(t('Select an object with geometry', '지오메트리가 있는 오브젝트를 선택하세요')));
      grid.dataset.rows = '0'; foot.textContent = ''; syncSide();
      return;
    }
    const setKey = `${doc._rev ?? 0}|${doc.frame}|${obj.id}|${s.source}|${doc.mode}`;
    if (held.key0 !== setKey) held = { key0: setKey, set: sheetSet(doc, obj, s.source), counts: null };
    const { set } = held;
    const parts = Object.keys(COMPONENTS).filter((p) => set[p]);
    held.counts ??= Object.fromEntries(parts.map((p) => [p, COMPONENTS[p].map((d) => [d, count(set, p, d)])]));
    // What is looked at follows the object when it has nothing of that kind.
    const filled = (p) => held.counts[p]?.some(([, n]) => n);
    if (!filled(s.component)) s.component = parts.find(filled) ?? parts[0] ?? s.component;
    if (COMPONENTS[s.component].length && !COMPONENTS[s.component].includes(s.domain)) [s.domain] = COMPONENTS[s.component];
    const key = JSON.stringify([held.counts, s.component, s.domain]);
    if (key !== choiceKey) {
      choiceKey = key;
      const go = (component, domain) => run('spreadsheet.change_spreadsheet_data_source', { component_type: PART_NUMBER[component], attribute_domain_type: DOMAIN_NUMBER[domain] });
      choices.replaceChildren(...(parts.length > 1 ? [select({ value: s.component, options: parts.map((p) => [p, t(...PART[p])]), testid: 'sheet-part', onChange: (p) => go(p, s.domain) })] : []),
        ...(COMPONENTS[s.component].length ? [select({ value: of(s.component, s.domain), options: (held.counts[s.component] ?? []).map(([d, n]) => [of(s.component, d), `${s.component === 'mesh' && d === 'POINT' ? t('Vertices', '꼭짓점') : t(...DOMAIN[d])} (${n})`]), testid: 'sheet-domain', onChange: (d) => go(s.component, d === 'VERTEX' ? 'POINT' : d) })] : []));
    }
    table = sheetTable(doc, set, s.component, s.domain);
    columns = table ? arranged(table.columns, s.order) : [];
    rows = table ? filteredRows(table, s, s.onlySelected ? selectedTest(doc, obj, s.component, s.domain) : null) : null;
    held.key = `${setKey}|${s.component}|${s.domain}|${s.onlySelected}|${JSON.stringify([s.filters, s.useFilter, s.order])}`;
    const titles = columns.map((c) => c.name).join('|');
    if (head.dataset.names !== titles || head.dataset.language !== t('en', 'ko') || !head.children.length) { head.dataset.names = titles; head.dataset.language = t('en', 'ko'); head.replaceChildren(h('span', { className: 'sheet-title sheet-index' }), ...columns.map(title)); }
    grid.dataset.rows = String(total());
    if (!table) { body.style.height = ''; drawn = ''; body.replaceChildren(emptyNote(t('Nothing to list here', '표시할 것이 없습니다'))); }
    grid.style.setProperty('--sheet-columns', widths());
    draw();
    foot.textContent = `${obj.name} · ${rows ? `${rows.length} / ` : ''}${table?.rows ?? 0} ${t('rows', '행')} · ${columns.length} ${t('columns', '열')}`;
    syncSide();
  }
  update();
  return {
    update,
    header(hdr) {
      hdr.append(
        select({ value: s.source, options: [['E', t('Evaluated', '평가 결과')], ['O', t('Original', '원본')], ['V', t('Viewer Node', '뷰어 노드')]], testid: 'sheet-source', onChange: (v) => { s.source = v; update(); } }),
        choices, h('span', { className: 'hdr-fill' }), onlySelected, pin, filterButton);
    },
    dispose() { sized.disconnect(); root.remove(); },
    api: { toggleSide: () => { state.side = !state.side; app.invalidate(); }, sheet: s, fit: (name) => fit(columns.find((c) => c.name === name)) },
  };
}
