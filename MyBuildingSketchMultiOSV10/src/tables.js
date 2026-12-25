// Schedules of one's own: columns, formulas, filters and order; cells that change the model; tables
// that go out as CSV and come back.
import { ask, bytes } from './engine.js';
import { L, nameOf, column, param, problem } from './i18n.js';
import { icon } from './icons.js';
import { esc, $, button, dialog, grid, pickFile, say } from './ui.js';
import { KEYS, keyName, id } from './documents.js';
import { paramsFor } from './project.js';

/** Tables that are not one category. */
export const EXTRA = [
  { id: 'materials', ko: '재료 물량', en: 'Materials' }, { id: 'fitting', ko: '이음쇠', en: 'Fittings' }, { id: 'circuit', ko: '분전반 회로', en: 'Circuits' }, { id: 'space', ko: '실 부하', en: 'Room loads' }, { id: 'arearatio', ko: '면적과 비율', en: 'Areas and ratios' },
  { id: 'part', ko: '부품', en: 'Parts' }, { id: 'assembly', ko: '조립품', en: 'Assemblies' }, { id: 'keynote', ko: '키노트', en: 'Keynotes' },
  { id: 'bending', ko: '철근 가공표', en: 'Bar bending' }, { id: 'sheetlist', ko: '시트 목록', en: 'Sheet list' }, { id: 'viewlist', ko: '뷰 목록', en: 'View list' },
];
export const own = (app) => app.state.views.filter((v) => v.kind === 'table');
export const USES = { gross: ['바닥면적', 'Gross'], net: ['전용', 'Net'], common: ['공용', 'Common'], parking: ['주차', 'Parking'], none: ['제외', 'Not counted'], site: ['대지면적', 'Site'], footprint: ['건축면적', 'Footprint'], counted: ['용적률 산정 면적', 'Counted'], coverage: ['건폐율(%)', 'Coverage (%)'], ratio: ['용적률(%)', 'Floor area ratio (%)'] };
const FIXED = ['id', 'count', 'length', 'area', 'volume', 'weight', 'cost', 'host', 'cat'];
const MEASURES = ['count', 'length', 'area', 'volume', 'weight', 'cost'];

const spec = (app) => own(app).find((v) => v.id === app.scheduleOf)?.spec;
export const title = (app, c) => c.name || (paramsFor(app, '').concat(app.state.info.params ?? []).find((p) => p.key === c.id)?.name ?? (keyKnown(c.id) ? column(c.id) : param(c.id)));
const keyKnown = (k) => ['id', 'cat', 'type', 'level', 'mark', 'material', 'host', 'keynote', 'name', 'number', 'phase', 'workset', ...MEASURES].includes(k);

export function panel(app) {
  const cats = [...app.lib.categories.filter((c) => app.state.count[c.id]), ...EXTRA];
  const mine = own(app);
  if (!cats.some((c) => c.id === app.scheduleOf) && !mine.some((v) => v.id === app.scheduleOf)) app.scheduleOf = cats[0].id;
  const o = (v, t) => `<option value="${esc(v)}" ${v === app.scheduleOf ? 'selected' : ''}>${esc(t)}</option>`;
  const s = spec(app);
  const bar = `<div class="study"><select data-schedule aria-label="${L('일람표 종류', 'Schedule')}">${mine.length ? `<optgroup label="${L('내 일람표', 'My schedules')}">${mine.map((v) => o(v.id, v.name)).join('')}</optgroup>` : ''}<optgroup label="${L('기본', 'Built in')}">${cats.map((c) => o(c.id, nameOf(c))).join('')}</optgroup></select>${button('tablespec', 'tablespec', s ? L('일람표 고치기…', 'Edit the schedule…') : L('내 일람표 만들기…', 'Make a schedule…'))}${button('csv', 'export', L('CSV로 저장', 'Save as CSV'))}${button('csvin', 'import', L('CSV 다시 들이기…', 'Bring CSV back…'))}${s ? `<span class="count">${L('흰 칸은 바로 고칠 수 있습니다.', 'White cells can be edited here.')}</span>` : ''}</div>`;
  if (!s) {
    const t = app.table();
    return `${bar}<table><thead><tr>${t.head.map((h, i) => `<th class="${t.numeric[i] ? 'n' : ''}">${esc(h)}</th>`).join('')}</tr></thead><tbody>${t.rows.map((r) => `<tr>${r.map((v, i) => `<td class="${t.numeric[i] ? 'n' : ''}">${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  }
  let t;
  try { t = ask('table', { spec: s }); } catch (e) { return `${bar}<p class="error pad">${esc(problem(e))}</p>`; }
  app.cells = t;
  const num = t.columns.map((c, i) => Boolean(c.formula) || MEASURES.includes(c.id) || (t.rows.length > 0 && t.rows.every((r) => r.cells[i] === '' || !Number.isNaN(Number(r.cells[i])))));
  const show = (c, v) => (c.id === 'type' ? app.englishType(v) : c.id === 'material' ? nameOf(app.lib.materials.find((m) => m.id === v)) || v : c.id === 'cat' ? nameOf(app.lib.categories.find((x) => x.ko === v)) || v : v);
  const free = (c) => !c.formula && !FIXED.includes(c.id) && !['type', 'material', 'level'].includes(c.id);
  return `${bar}<table class="cells-table"><thead><tr>${t.columns.map((c, i) => `<th class="${num[i] ? 'n' : ''}">${esc(title(app, c))}</th>`).join('')}</tr></thead><tbody>${t.rows.map((r, k) => `<tr>${t.columns.map((c, i) => (free(c) ? `<td class="${num[i] ? 'n' : ''} free"><input data-cell-row="${k}" data-cell-key="${esc(c.id)}" value="${esc(r.cells[i])}" aria-label="${esc(title(app, c))} ${k + 1}"></td>` : `<td class="${num[i] ? 'n' : ''}">${esc(show(c, r.cells[i]))}</td>`)).join('')}</tr>`).join('')}</tbody>${t.total.some(Boolean) ? `<tfoot><tr>${t.total.map((v, i) => `<td class="${num[i] ? 'n' : ''}">${esc(v || (i ? '' : L('합계', 'Total')))}</td>`).join('')}</tr></tfoot>` : ''}</table>`;
}
export const write = (app, t) => { const r = app.cells.rows[t.dataset.cellRow]; app.do(() => { ask('cell', { ids: r.ids, key: t.dataset.cellKey, text: t.value }); return true; }); };
/** The rows of the schedule on show, for a CSV file. */
export function csv(app) {
  const s = spec(app);
  if (s) return bytes('tableOut', { spec: s });
  return null;
}
export async function csvIn(app) {
  const f = await pickFile('.csv,.txt');
  if (!f) return;
  const n = app.do(() => ask('tableIn', { text: f.text }));
  if (n !== null) say(L(`부재 ${n}개의 값을 고쳤습니다.`, `${n} elements changed.`));
}

/** What a schedule of a kind usually tells. */
const usual = (cat) => ({ room: ['number', 'name', 'level', 'area', 'volume'], area: ['name', 'level', 'area'], door: ['mark', 'type', 'level', 'width', 'height', 'count'], window: ['mark', 'type', 'level', 'width', 'height', 'count'], asset: ['mark', 'type', 'level', 'count'], floor: ['mark', 'type', 'level', 'area', 'volume', 'count'], ceiling: ['mark', 'type', 'level', 'area', 'count'], roof: ['mark', 'type', 'level', 'area', 'volume', 'count'], wall: ['mark', 'type', 'level', 'length', 'area', 'volume', 'count'], curtain: ['mark', 'type', 'level', 'length', 'area', 'count'] }[cat] ?? ['mark', 'type', 'level', 'length', 'volume', 'count']).map((id) => ({ id }));
/** The columns, filters and order of a schedule. */
export async function edit(app) {
  const old = own(app).find((v) => v.id === app.scheduleOf);
  const cat0 = old?.spec.cat ?? (app.lib.categories.some((c) => c.id === app.scheduleOf) ? app.scheduleOf : 'door');
  const v = structuredClone(old ?? { id: id(), kind: 'table', name: L(`${nameOf(app.lib.categories.find((c) => c.id === cat0))} 일람표`, `${nameOf(app.lib.categories.find((c) => c.id === cat0))} schedule`), spec: { cat: cat0, columns: usual(cat0), filters: [], sort: [usual(cat0)[1].id], each: false } });
  const s = v.spec;
  const rows = s.columns.map((c) => { const q = s.sort.find((x) => x.replace(/^-/, '') === c.id); return { id: c.formula ? '' : c.id, key: c.id, name: c.name ?? '', formula: c.formula ?? '', sort: q ? (q[0] === '-' ? '-' : '+') : '' }; });
  const filters = s.filters ?? [];
  const ids = () => [['', L('(수식)', '(formula)')], ...[...new Set(['id', 'mark', 'name', 'number', 'type', 'level', 'material', 'keynote', 'count', 'length', 'area', 'volume', 'weight', 'cost', 'width', 'height', 'depth', 'sill', 'offset', 'thick', 'phase', 'workset', 'fire', 'load', 'flow', 'host'])].map((k) => [k, keyKnown(k) ? column(k) : keyName(k)]), ...paramsFor(app, s.cat).map((p) => [p.key, p.name])];
  const r = await dialog({
    id: 'tablespec', icon: 'tablespec', title: L('내 일람표', 'My schedule'), width: 860,
    body: `<div class="grid2"><label><span>${L('이름', 'Name')}</span><input data-name value="${esc(v.name)}"></label><label><span>${L('무엇을', 'Of')}</span><select data-cat>${app.lib.categories.map((c) => `<option value="${c.id}" ${c.id === s.cat ? 'selected' : ''}>${esc(nameOf(c))}</option>`).join('')}</select></label></div><h3>${L('열 (수식에는 다른 열의 이름을 씁니다: width*height/1000000)', 'Columns (formulas use the other columns: width*height/1000000)')}</h3><div data-a></div><h3>${L('필터 (모두 맞는 것만)', 'Filters (only what fits all)')}</h3><div data-b></div><label class="check"><input type="checkbox" data-each ${s.each ? 'checked' : ''}><span>${L('부재마다 한 줄', 'A row for every element')}</span></label><p class="error" data-error></p>`,
    buttons: [...(old ? [['drop', 'trash', L('지우기', 'Delete')], ['new', 'plus', L('새것으로 저장', 'Save as new')]] : []), ['cancel', 'close', L('취소', 'Cancel')], ['ok', 'save', L('저장', 'Save'), true]],
    mount: (box) => {
      const draw = () => {
        grid($('[data-a]', box), [{ k: 'id', label: L('값', 'Value'), type: 'select', options: ids(), width: 150 }, { k: 'name', label: L('머리글', 'Heading'), place: L('그대로', 'as it is') }, { k: 'formula', label: L('수식', 'Formula') }, { k: 'sort', label: L('순서', 'Order'), type: 'select', width: 110, options: [['', '–'], ['+', L('오름', 'Up')], ['-', L('내림', 'Down')]] }], rows, { blank: () => ({ id: 'width', name: '', formula: '', sort: '' }) });
        grid($('[data-b]', box), [{ k: 'key', label: L('값', 'Value of'), type: 'select', options: [...KEYS.filter(Boolean).map((k) => [k, keyName(k)]), ...paramsFor(app, s.cat).map((p) => [p.key, p.name])] }, { k: 'op', label: L('조건', 'Rule'), type: 'select', width: 88, options: [['=', '='], ['!=', '≠'], ['>', '>'], ['<', '<'], ['has', L('포함', 'has')]] }, { k: 'value', label: L('비교할 값', 'Compared with') }], filters, { blank: () => ({ cat: '', key: 'width', op: '>', value: '900', color: '' }) });
      };
      $('[data-name]', box).oninput = (e) => { v.name = e.target.value; };
      $('[data-cat]', box).onchange = (e) => {
        const name = (c) => L(`${nameOf(app.lib.categories.find((x) => x.id === c))} 일람표`, `${nameOf(app.lib.categories.find((x) => x.id === c))} schedule`);
        // Columns nobody touched follow the kind, and so does the name.
        const same = rows.map((x) => x.id).join() === usual(s.cat).map((x) => x.id).join() && rows.every((x) => !x.name);
        if (v.name === name(s.cat)) { v.name = name(e.target.value); $('[data-name]', box).value = v.name; }
        s.cat = e.target.value;
        if (same) rows.splice(0, rows.length, ...usual(s.cat).map((c, i) => ({ id: c.id, key: c.id, name: '', formula: '', sort: i === 1 ? '+' : '' })));
        draw();
      };
      $('[data-each]', box).onchange = (e) => { s.each = e.target.checked; };
      draw();
    },
    press: (b, box) => {
      if (b !== 'ok' && b !== 'new') return true;
      let f = 0;
      const key = (x) => (x.formula ? (x.key && !x.id ? x.key : `f${++f}`) : x.id);
      const columns = rows.filter((x) => x.id || x.formula).map((x) => ({ id: key(x), name: x.name, formula: x.formula, sort: x.sort }));
      Object.assign(s, { columns: columns.map(({ sort, ...c }) => c), sort: columns.filter((c) => c.sort).map((c) => (c.sort === '-' ? `-${c.id}` : c.id)), filters });
      try { ask('table', { spec: s }); return true; } catch (e) { $('[data-error]', box).textContent = problem(e); return false; }
    },
  });
  if (!r || r === 'cancel') return;
  if (r === 'new') { v.id = id(); if (v.name === old.name) v.name += ' 2'; }
  const rest = app.state.views.filter((x) => x.id !== v.id);
  app.do(() => ask('views', { views: r === 'drop' ? rest : [...rest, v] }));
  app.scheduleOf = r === 'drop' ? s.cat : v.id;
  app.keep({ bottom: true }); app.bottom = 'schedule'; app.lower(); app.arrange();
}
