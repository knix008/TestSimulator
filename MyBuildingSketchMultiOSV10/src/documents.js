// Views and paper: templates and filters, room colours, sheets with revisions, printing.
import { ask } from './engine.js';
import { L, nameOf, param } from './i18n.js';
import { icon } from './icons.js';
import { esc, $, dialog, form, grid, say } from './ui.js';
import { desktop, invoke } from './desktop.js';

export const id = () => `v${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
export const KEYS = ['', 'type', 'level', 'fire', 'exterior', 'structural', 'width', 'height', 'depth', 'material', 'system', 'mark', 'circuit', 'workset'];
const KEYWORD = { '': ['모두', 'All'], type: ['유형 이름', 'Type name'], level: ['레벨', 'Level'], fire: ['내화(분)', 'Fire rating (min)'], exterior: ['외부', 'Outside'], structural: ['구조체', 'Structural'], material: ['재료', 'Material'], system: ['계통', 'System'], mark: ['표시', 'Mark'], circuit: ['회로', 'Circuit'], workset: ['작업 세트', 'Workset'] };
export const keyName = (k) => (KEYWORD[k] ? L(...KEYWORD[k]) : param(k));

/** What the present view shows, and templates to keep it by name. */
export async function looks(app) {
  const look = structuredClone(app.look);
  look.filters ??= [];
  const filters = look.filters;
  const templates = () => app.state.views.filter((v) => v.kind === 'template');
  const r = await dialog({
    id: 'looks', icon: 'template', title: L('보기 규칙과 템플릿', 'View rules and templates'), width: 860,
    body: `<div class="field"><span>${L('템플릿', 'Template')}</span><span class="pair"><select data-t><option value="">${L('고르세요', 'Choose one')}</option>${templates().map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select><button type="button" class="btn" data-keep>${icon('save')}<span>${L('지금 설정을 템플릿으로', 'Keep as a template')}</span></button><button type="button" class="btn" data-away>${icon('trash')}<span>${L('템플릿 지우기', 'Delete the template')}</span></button></span></div><label class="check"><input type="checkbox" data-fine ${look.fine ? 'checked' : ''}><span>${L('상세: 벽의 층까지 그리기', 'Fine: draw the layers of walls')}</span></label><h3>${L('필터 (맞는 부재에 색을 입히거나 숨깁니다)', 'Filters (colour or hide what fits)')}</h3><div data-f></div><h3>${L('숨기는 종류', 'Hidden kinds')}</h3><div class="chips flow">${app.lib.categories.filter((c) => app.state.count[c.id]).map((c) => `<label class="check"><input type="checkbox" data-h="${c.id}" ${look.hide?.includes(c.id) ? 'checked' : ''}><span>${esc(nameOf(c))}</span></label>`).join('')}</div>`,
    buttons: [['reset', 'reset', L('기본 보기', 'Plain view')], ['cancel', 'close', L('취소', 'Cancel')], ['ok', 'check', L('적용', 'Apply'), true]],
    mount: (box) => {
      const rows = filters.map((f) => ({ ...f, act: f.color ? 'color' : 'hide', color: f.color || '#e4572e' }));
      box.rows = rows;
      grid($('[data-f]', box), [{ k: 'cat', label: L('종류', 'Kind'), type: 'select', options: [['', L('모두', 'All')], ...app.lib.categories.map((c) => [c.id, nameOf(c)])] }, { k: 'key', label: L('값', 'Value of'), type: 'select', options: KEYS.map((k) => [k, keyName(k)]) }, { k: 'op', label: L('조건', 'Rule'), type: 'select', width: 88, options: [['=', '='], ['!=', '≠'], ['>', '>'], ['<', '<'], ['has', L('포함', 'has')]] }, { k: 'value', label: L('비교할 값', 'Compared with'), width: 130 }, { k: 'act', label: L('할 일', 'Then'), type: 'select', width: 90, options: [['color', L('색', 'Colour')], ['hide', L('숨기기', 'Hide')]] }, { k: 'color', label: L('색', 'Colour'), type: 'color', width: 64 }], rows, { blank: () => ({ cat: 'wall', key: 'fire', op: '>', value: '60', act: 'color', color: '#e4572e' }) });
      const read = () => ({ ...look, fine: $('[data-fine]', box).checked, hide: [...box.querySelectorAll('[data-h]:checked')].map((x) => x.dataset.h), filters: rows.map(({ act, ...f }) => ({ ...f, color: act === 'hide' ? '' : f.color })) });
      box.read = read;
      $('[data-t]', box).onchange = (e) => { const t = templates().find((x) => x.id === e.target.value); if (!t) return; app.look = { ...structuredClone(t.look), phase: app.look.phase, worksets_off: app.look.worksets_off }; app.redraw(); app.leftPanel(); $('[data-x]', box).click(); looks(app); };
      $('[data-keep]', box).onclick = async () => { const v = await form({ id: 'name', icon: 'template', title: L('템플릿 이름', 'Name of the template'), fields: [{ k: 'name', label: L('이름', 'Name'), value: L('내 템플릿', 'My template') }] }); if (v?.name) { app.do(() => ask('views', { views: [...app.state.views, { id: id(), kind: 'template', name: v.name, look: read() }] })); $('[data-t]', box).insertAdjacentHTML('beforeend', `<option value="${app.state.views.at(-1).id}" selected>${esc(v.name)}</option>`); } };
      $('[data-away]', box).onclick = () => { const s = $('[data-t]', box); if (!s.value) return; app.do(() => ask('views', { views: app.state.views.filter((x) => x.id !== s.value) })); s.selectedOptions[0].remove(); };
    },
    press: (b, box) => { if (b === 'ok') app.look = box.read(); if (b === 'reset') app.look = { phase: app.look.phase, worksets_off: app.look.worksets_off ?? [], hide: [], filters: [], fine: false }; },
  });
  if (r === 'ok' || r === 'reset') { app.redraw(); app.leftPanel(); }
}

// ───────────── room colours

export const COLOUR_BY = [['', '색 없음', 'No colours'], ['name', '실 이름별', 'By name'], ['area', '면적별', 'By area'], ['number', '실마다', 'Each room']];
/** Room → colour, and the legend. */
export function roomColours(app) {
  if (!app.coloured || app.drawing.kind !== 'plan') return [null, []];
  const rooms = app.all('room').filter((r) => r.level === app.level);
  const got = rooms.length ? ask('get', { ids: rooms.map((r) => r.id) }) : [];
  if (app.coloured === 'area') {
    // One hue, darker for more.
    const steps = [10, 20, 40, 80, 160];
    const tones = ['#e6f0fc', '#bcd8f7', '#8fbdf0', '#5f9ee6', '#3a7ed3', '#1f5ea8'];
    const of = (a) => { const i = steps.findIndex((s) => a < s); return i < 0 ? 5 : i; };
    return [new Map(got.map((g) => [g.elem.id, tones[of(g.area / 1e6)]])), tones.map((t, i) => [t, i === 0 ? `< ${steps[0]} m²` : i === 5 ? `≥ ${steps[4]} m²` : `${steps[i - 1]}–${steps[i]} m²`])];
  }
  const names = [...new Set(got.map((g) => String(g.elem.p[app.coloured] ?? '')))].sort();
  const tone = (i) => `hsl(${(i * 137.508) % 360} ${58 + (i % 3) * 10}% ${70 + (i % 2) * 9}%)`;
  return [new Map(got.map((g) => [g.elem.id, tone(names.indexOf(String(g.elem.p[app.coloured] ?? '')))])), names.map((n, i) => [tone(i), n || L('이름 없음', 'No name')])];
}

// ───────────── sheets

const places = (app) => [
  ...app.state.levels.map((l) => [`plan:${l.id}`, `${L('평면', 'Plan')} · ${l.name}`]), ...[['south', '남측', 'South'], ['north', '북측', 'North'], ['east', '동측', 'East'], ['west', '서측', 'West']].map(([k, a, b]) => [`side:${k}`, `${L('입면', 'Elevation')} · ${L(a, b)}`]),
  ...app.state.views.filter((v) => ['section', 'callout', 'draft', 'camera', 'legend'].includes(v.kind)).map((v) => [`view:${v.id}`, v.name]), ...app.state.views.filter((v) => v.kind === 'table').map((v) => [`own:${v.id}`, `${L('일람표', 'Schedule')} · ${v.name}`]), ...[...app.lib.categories.filter((c) => app.state.count[c.id]), { id: 'materials', ko: '재료 물량', en: 'Materials' }, { id: 'space', ko: '실 부하', en: 'Room loads' }, { id: 'arearatio', ko: '면적과 비율', en: 'Areas and ratios' }, { id: 'keynote', ko: '키노트', en: 'Keynotes' }].map((c) => [`table:${c.id}`, `${L('일람표', 'Schedule')} · ${nameOf(c)}`]),
];
const toView = (app, key) => { const [k, v] = key.split(/:(.*)/); return k === 'plan' ? { kind: 'plan', level: Number(v), look: app.look } : k === 'side' ? { kind: 'elevation', side: v, id: `e-${v}`, name: places(app).find((p) => p[0] === key)[1] } : k === 'own' ? { kind: 'schedule', name: app.state.views.find((x) => x.id === v)?.name ?? '', spec: app.state.views.find((x) => x.id === v)?.spec } : k === 'table' ? { kind: 'schedule', cat: v, name: places(app).find((p) => p[0] === key)?.[1] ?? v } : v; };
const SCALES = [10, 20, 50, 100, 200, 300, 500, 1000, 2000];
/** The largest usual scale at which a view fits into w × h mm. */
function scaleFor(app, view, w, h) {
  const v = typeof view === 'string' ? app.state.views.find((x) => x.id === view) : view;
  if (v.kind === 'schedule') return 100;
  const pts = ask('drawing', { view: v }).filter((s) => !['site', 'terrain'].includes(s.cat)).flatMap((s) => s.pts);
  if (!pts.length) return 100;
  let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const [x, y] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  return SCALES.find((s) => (x1 - x0) / s < w && (y1 - y0) / s < h) ?? 5000;
}
export const sheets = (app) => app.state.views.filter((v) => v.kind === 'sheet');
const packed = (app, s) => ({ ...s, places: s.places.filter((p) => p.key).map((p) => ({ ...p, view: toView(app, p.key) })) });
export const sheetSvg = (app, s) => ask('sheet', { sheet: packed(app, s), look: app.look });
const saveSheet = (app, s) => app.do(() => { const rest = app.state.views.filter((v) => v.id !== s.id); const at = app.state.views.findIndex((v) => v.id === s.id); rest.splice(at < 0 ? rest.length : at, 0, s); return ask('views', { views: rest }); });

export async function sheet(app, which) {
  const n = sheets(app).length + 1;
  const old = app.state.views.find((v) => v.id === which);
  const s = structuredClone(old ?? { id: id(), kind: 'sheet', number: `A-${100 + n}`, name: L('평면도', 'Plan'), size: 'A1', places: [{ key: `plan:${app.level}`, x: 340, y: 290, scale: scaleFor(app, { kind: 'plan', level: app.level }, 560, 420) }], revisions: [] });
  const r = await dialog({
    id: 'sheet', icon: 'sheet', title: L('도면 시트', 'Drawing sheet'), width: 1240,
    body: `<div class="two-pane wide-left sheet"><div class="paper" data-paper title="${L('뷰를 끌어 옮기세요', 'Drag a view to move it')}"></div><div class="scroll"><label class="field"><span>${L('번호', 'Number')}</span><input data-s="number" value="${esc(s.number)}"></label><label class="field"><span>${L('이름', 'Name')}</span><input data-s="name" value="${esc(s.name)}"></label><label class="field"><span>${L('용지', 'Paper')}</span><select data-s="size">${app.lib.sheets.map(([z]) => `<option ${z === s.size ? 'selected' : ''}>${z}</option>`).join('')}</select></label><h3>${L('놓인 뷰', 'Views on it')}</h3><div data-a></div><h3>${L('개정', 'Revisions')}</h3><div data-b></div></div></div>`,
    buttons: [...(old ? [['drop', 'trash', L('지우기', 'Delete')]] : []), ['svg', 'export', 'SVG'], ['print', 'print', L('인쇄…', 'Print…')], ['cancel', 'close', L('취소', 'Cancel')], ['ok', 'save', L('저장', 'Save'), true]],
    mount: (box) => {
      const paper = $('[data-paper]', box);
      const show = () => { try { paper.innerHTML = sheetSvg(app, s); } catch (e) { paper.innerHTML = `<p class="error">${esc(e.message)}</p>`; } };
      const draw = grid($('[data-a]', box), [{ k: 'key', label: L('뷰', 'View'), type: 'select', options: places(app) }, { k: 'x', label: 'X', type: 'number', width: 108 }, { k: 'y', label: 'Y', type: 'number', width: 108 }, { k: 'scale', label: '1 :', type: 'number', width: 92 }], s.places, { blank: () => ({ key: places(app)[0][0], x: 300, y: 300, scale: 100 }), change: show });
      grid($('[data-b]', box), [{ k: 'no', label: L('번호', 'No.'), width: 52 }, { k: 'date', label: L('날짜', 'Date'), type: 'date', width: 124 }, { k: 'text', label: L('내용', 'What') }], s.revisions, { blank: (x) => ({ no: String(x.length + 1), date: new Date().toISOString().slice(0, 10), text: '' }), change: show });
      box.addEventListener('input', (e) => { const k = e.target.dataset.s; if (k) { s[k] = e.target.value; show(); } });
      let drag = null;
      const mm = (e) => { const v = $('svg', paper); const q = v.getBoundingClientRect(); const [, , w] = v.getAttribute('viewBox').split(' '); const k = w / q.width; return [(e.clientX - q.left) * k, (e.clientY - q.top) * k]; };
      paper.onpointerdown = (e) => { if (!$('svg', paper)) return; const [x, y] = mm(e); const p = [...s.places].sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0]; if (p) { drag = { p, dx: p.x - x, dy: p.y - y }; paper.setPointerCapture(e.pointerId); } };
      paper.onpointermove = (e) => { if (!drag || drag.wait) return; const [x, y] = mm(e); drag.p.x = Math.round(x + drag.dx); drag.p.y = Math.round(y + drag.dy); drag.wait = true; requestAnimationFrame(() => { if (drag) drag.wait = false; show(); }); };
      paper.onpointerup = () => { if (drag) { drag = null; draw(); show(); } };
      show();
    },
    press: (b) => { if (b === 'svg') { app.save(`${s.number}.svg`, sheetSvg(app, s), 'image/svg+xml'); return false; } if (b === 'print') { print(app, [s]); return false; } return true; },
  });
  if (r === 'ok') saveSheet(app, s);
  if (r === 'drop') app.do(() => ask('views', { views: app.state.views.filter((v) => v.id !== s.id) }));
}

/** A whole set: a plan for each level, elevations, sections and schedules. */
export function sheetSet(app) {
  const made = [];
  const [W, H] = [841 - 143, 594];
  const add = (number, name, list) => made.push({ id: `${id()}${made.length}`, kind: 'sheet', number, name, size: 'A1', revisions: [], places: list });
  const place = (key, x, y, w, h) => ({ key, x: Math.round(x), y: Math.round(y), scale: scaleFor(app, toView(app, key), w, h) });
  app.state.levels.forEach((l, i) => add(`A-${101 + i}`, `${l.name} ${L('평면도', 'plan')}`, [place(`plan:${l.id}`, W / 2, H / 2 - 8, W - 60, H - 90)]));
  const four = ['south', 'north', 'east', 'west'].map((k, i) => place(`side:${k}`, W * (i % 2 ? 0.74 : 0.27), H * (i < 2 ? 0.25 : 0.72), W * 0.44, H * 0.38));
  const same = Math.max(...four.map((p) => p.scale));
  add('A-201', L('입면도', 'Elevations'), four.map((p) => ({ ...p, scale: same })));
  const cuts = app.state.views.filter((v) => v.kind === 'section');
  for (let i = 0; i < cuts.length; i += 2) add(`A-${301 + i / 2}`, L('단면도', 'Sections'), cuts.slice(i, i + 2).map((v, k) => place(`view:${v.id}`, W / 2, H * (k ? 0.73 : 0.25), W - 80, H * 0.4)));
  const lists = ['door', 'window', 'room'].filter((c) => app.state.count[c]);
  if (lists.length) add('A-601', L('일람표', 'Schedules'), lists.map((c, i) => ({ key: `table:${c}`, x: 20 + i * 225, y: 30, scale: 100 })));
  app.do(() => ask('views', { views: [...app.state.views.filter((v) => v.kind !== 'sheet' || !v.auto), ...made.map((s) => ({ ...s, auto: true }))] }));
  say(L(`시트 ${made.length}장을 만들었습니다.`, `${made.length} sheets made.`));
}

/** Hands pages to the print window. */
export function print(app, list) {
  const pages = (list ?? sheets(app)).map((s) => ({ name: `${s.number} ${s.name}`, svg: sheetSvg(app, s) }));
  if (!pages.length) return;
  printPages(app, pages);
}
export function printPages(app, pages) {
  localStorage.setItem('mybuildingsketch.print', JSON.stringify({ title: app.state.name, pages, language: app.s.language, theme: app.s.theme }));
  extra(app, 'print', 'print.html', L('인쇄', 'Print'));
}
/** A window beside the program: printing, the guide, the tutorial. */
function extra(app, name, page, title) {
  if (desktop) invoke('open_window', { name, title: `${title} — MyBuildingSketch`, dark: app.colours.dark }).catch((e) => app.fail(e));
  else if (!window.open(page, `mybuildingsketch-${name}`, 'width=1200,height=840')) say(L('팝업이 막혀 창을 열지 못했습니다.', 'The browser blocked the window.'), true);
}
export const guide = (app, name) => extra(app, name, name === 'guide' ? 'guide.html' : 'guide.html#tutorial', name === 'guide' ? L('사용 설명서', 'User’s guide') : L('튜토리얼', 'Tutorial'));
/** What is on the screen now, on one sheet. */
export function printView(app) {
  const d = app.drawing;
  const key = d.kind === 'plan' ? `plan:${app.level}` : d.kind === 'elevation' ? `side:${d.side}` : `view:${d.id}`;
  const name = places(app).find((p) => p[0] === key)?.[1] ?? '';
  print(app, [{ number: 'A-001', name, size: 'A3', revisions: [], places: [{ key, x: 172, y: 142, scale: scaleFor(app, toView(app, key), 310, 230) }] }]);
}
