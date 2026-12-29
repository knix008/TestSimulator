// The windows of the program: layer, drawing settings, paper and scale, text, patterns, pictures.
import { ask, bytes, text } from './engine.js';
import { L, lineName } from './i18n.js';
import { icon } from './icons.js';
import { esc, $, dialog, form, pickFile, say, thumb } from './ui.js';
import { WIDTHS } from './panels.js';

const COLOURS = ['#000000', '#ffffff', '#808080', '#c0c0c0', '#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff', '#800000', '#808000', '#008000', '#008080', '#000080', '#800080', '#e5484d', '#f08c00', '#f5c400', '#5cb85c', '#12897c', '#1a8fc4', '#2f6fe0', '#5560d8', '#8b4fd0', '#c9437f', '#96603a', '#5b6b80', '#ff7f7f', '#ffbf7f', '#ffff7f', '#7fff7f', '#7fffff', '#7fbfff', '#7f7fff', '#ff7fff'];
/** A palette beside `at`. `none`: words for no colour of its own. Calls back with '#rrggbb' or null. */
export function palette(at, value, none, done) {
  $('.palette')?.remove();
  const box = document.createElement('div');
  box.className = 'menu palette';
  box.innerHTML = `${none ? `<button type="button" class="btn ${value == null ? 'on' : ''}" data-c="">${icon('layers')}<span>${none}</span></button>` : ''}<div class="inks">${COLOURS.map((c) => `<button type="button" data-c="${c}" class="${c === value ? 'on' : ''}" style="background:${c}" title="${c}" aria-label="${c}"></button>`).join('')}</div><label class="own"><span>${L('다른 색', 'Another colour')}</span><input type="color" value="${value ?? '#2f6fe0'}"></label>`;
  document.body.append(box);
  const r = at.getBoundingClientRect();
  box.style.left = `${Math.max(4, Math.min(r.left, innerWidth - box.offsetWidth - 4))}px`;
  box.style.top = `${r.bottom + 2 + box.offsetHeight > innerHeight ? Math.max(4, r.top - box.offsetHeight - 2) : r.bottom + 2}px`;
  const out = (e) => { if (!box.contains(e.target)) close(); };
  const close = () => { box.remove(); removeEventListener('pointerdown', out, true); };
  addEventListener('pointerdown', out, true);
  box.onclick = (e) => { const b = e.target.closest('[data-c]'); if (b) { close(); done(b.dataset.c || null); } };
  box.onchange = (e) => { close(); done(e.target.value); };
  box.onkeydown = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  $('button', box).focus();
}

export async function layer(app, name) {
  const { layers } = ask('layers');
  const old = name ? layers.find((l) => l.name === name) : { name: '', color: '#000000', width: 0.25, line: 'continuous', shown: true, locked: false, print: true, construction: false };
  if (!old) return;
  const v = await form({
    id: 'layer', icon: 'layers', title: name ? L('레이어 고치기', 'Change the layer') : L('레이어 추가', 'Add a layer'), width: 460,
    fields: [
      { k: 'name', label: L('이름', 'Name'), value: old.name, place: L('비우면 자동으로', 'Empty: named by itself') }, { k: 'color', label: L('색', 'Colour'), type: 'color', value: old.color },
      { k: 'width', label: L('굵기', 'Width'), type: 'select', value: old.width, options: [...new Set([...WIDTHS, old.width])].sort((a, b) => a - b).map((w) => [w, `${w} mm`]) }, { k: 'line', label: L('선 종류', 'Line type'), type: 'select', value: old.line, options: app.table.lines.map((l) => [l[0], lineName(l[0])]) },
      { k: 'shown', label: L('보이기', 'Shown'), type: 'check', value: old.shown }, { k: 'locked', label: L('잠그기', 'Locked'), type: 'check', value: old.locked }, { k: 'print', label: L('인쇄하기', 'Printed'), type: 'check', value: old.print },
      { k: 'construction', label: L('보조선 (끝없는 선)', 'Construction lines'), type: 'check', value: old.construction },
    ],
  });
  if (v) app.do(() => ask(name ? 'layer_set' : 'layer_add', { name, layer: { ...v, width: Number(v.width) } }));
}

const PAPERS = { A5: [148, 210], A4: [210, 297], A3: [297, 420], A2: [420, 594], A1: [594, 841], A0: [841, 1189], B5: [182, 257], B4: [257, 364], Letter: [215.9, 279.4], Legal: [215.9, 355.6], Tabloid: [279.4, 431.8] };
const SCALES = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 25, 50, 75, 100, 125, 200, 250, 500, 1000];
/** Paper, scale, how many sheets; the drawing is placed on them here. */
export async function page(app) {
  const p = structuredClone(ask('doc').paper);
  const b = ask('bounds');
  const mm = app.view2d.scene.mm;
  const room = () => [p.width * p.across - p.margins[1] - p.margins[3], p.height * p.down - p.margins[0] - p.margins[2]];
  const centre = () => { if (b) p.origin = [0, 1].map((i) => (b[0][i] + b[1][i]) / 2 - ([p.width * p.across, p.height * p.down][i] * p.scale) / mm / 2); };
  const row = (g, w, inside) => `<label class="set">${icon(g)}<span>${w}</span>${inside}</label>`;
  const num = (k, v, unit, min, step = 'any') => `<input type="number" data-n="${k}" value="${+v.toPrecision(8)}" min="${min}" step="${step}" data-unit="${unit}">`;
  const body = () => {
    const wide = p.width > p.height;
    return `<div class="halves"><section><h3>${icon('papersheet')}<span>${L('용지', 'Paper')}</span></h3>
      ${row('papersheet', L('크기', 'Size'), `<select data-s="name">${[...Object.keys(PAPERS), 'own'].map((k) => `<option value="${k}" ${k === (PAPERS[p.name] ? p.name : 'own') ? 'selected' : ''}>${k === 'own' ? L('직접 정하기', 'Own size') : k}</option>`).join('')}</select>`)}
      ${row('rotate', L('방향', 'Direction'), `<select data-s="turn"><option value="long" ${wide ? 'selected' : ''}>${L('가로', 'Landscape')}</option><option value="tall" ${wide ? '' : 'selected'}>${L('세로', 'Portrait')}</option></select>`)}
      ${row('width', L('너비', 'Width'), num('width', p.width, 'mm', 10))}${row('height', L('높이', 'Height'), num('height', p.height, 'mm', 10))}
      ${row('scalebar', L('축척 1 :', 'Scale 1 :'), num('scale', p.scale, '', 0.000001))}
      ${row('table', L('흔한 축척', 'Usual scales'), `<select data-s="scale"><option value="">—</option>${SCALES.map((s) => `<option value="${s}" ${Math.abs(s - p.scale) < 1e-9 ? 'selected' : ''}>${s < 1 ? `${1 / s} : 1` : `1 : ${s}`}</option>`).join('')}</select>`)}</section>
      <section><h3>${icon('margins')}<span>${L('여백과 장수', 'Margins and sheets')}</span></h3>
      ${['위', '오른쪽', '아래', '왼쪽'].map((ko, i) => row(['margintop', 'marginright', 'marginbottom', 'marginleft'][i], L(ko, ['Top', 'Right', 'Bottom', 'Left'][i]), num(`margins.${i}`, p.margins[i], 'mm', 0))).join('')}
      ${row('width', L('가로 장수', 'Sheets across'), num('across', p.across, L('장', ''), 1, 1))}${row('height', L('세로 장수', 'Sheets down'), num('down', p.down, L('장', ''), 1, 1))}</section></div><p class="note">${icon('info')}<span>${L('도면에서 ‘용지 보기’를 켜면 용지가 보이고, ‘용지 옮기기’로 끌어 옮깁니다. 장수를 늘리면 여러 장에 나누어 인쇄합니다.', 'Show paper displays the sheets on the drawing; Move paper drags them. More sheets split a large drawing.')}</span></p>`;
  };
  const r = await dialog({
    id: 'page', icon: 'papersheet', title: L('용지와 축척', 'Paper and scale'), width: 720, body: `<div data-pane>${body()}</div>`,
    buttons: [['fit', 'fit', L('도면을 용지에 맞춤', 'Fit the drawing')], ['centre', 'align', L('가운데로', 'Centre it')], ['cancel', 'close', L('취소', 'Cancel')], ['ok', 'check', L('확인', 'OK'), true]],
    press: (id, box) => {
      if (id !== 'fit' && id !== 'centre') return true;
      if (!b) { say(L('빈 도면입니다.', 'The drawing is empty.'), true); return false; }
      if (id === 'fit') { const [w, h] = room(); const need = Math.max(((b[1][0] - b[0][0]) * mm) / w, ((b[1][1] - b[0][1]) * mm) / h) || 1; p.scale = SCALES.find((s) => s >= need) ?? Math.ceil(need / 1000) * 1000; }
      centre();
      box.edited = true;
      $('[data-pane]', box).innerHTML = body();
      return false;
    },
    mount: (box) => box.addEventListener('change', (e) => {
      const { n, s } = e.target.dataset;
      const v = Number(e.target.value);
      if (n) { if (!(v >= Number(e.target.min))) { e.target.value = e.target.min; return; } const [k, i] = n.split('.'); if (i) p.margins[i] = v; else p[k] = ['across', 'down'].includes(k) ? Math.round(v) : v; if (k === 'width' || k === 'height') p.name = 'own'; }
      if (s === 'name' && PAPERS[e.target.value]) { const wide = p.width > p.height; [p.width, p.height] = wide ? [...PAPERS[e.target.value]].reverse() : PAPERS[e.target.value]; }
      if (s === 'name') p.name = e.target.value;
      if (s === 'turn' && (p.width > p.height) !== (e.target.value === 'long')) [p.width, p.height] = [p.height, p.width];
      if (s === 'scale' && v) p.scale = v;
      $('[data-pane]', box).innerHTML = body();
    }),
  });
  if (r === 'ok') { app.do(() => ask('set_doc', { paper: p })); if (app.s.paper) app.view2d.fit(); }
}

/** Unit, grid, points and the look of the dimensions. */
export async function drawing(app, first = 'basic') {
  const d = structuredClone(ask('doc'));
  let tab = first;
  let convert = true;
  // `dims.` means the look that is chosen: one with a name, or the usual one.
  const { dims: usual } = d;
  d.renamed = [];
  const choose = () => { d.dims = d.styles[d.style] ?? usual; };
  choose();
  const S = (list) => list.map(([v, ko, en]) => [v, L(ko, en)]);
  const u = () => (d.unit === 'none' ? '' : d.unit);
  const tabs = {
    basic: ['units', L('단위와 격자', 'Units and grid'), () => [
      ['unit', 'unit', L('단위', 'Unit'), app.table.units.map((x) => [x, x === 'none' ? L('없음', 'None') : x === 'um' ? 'µm' : x])], ['convert', 'swap', L('바꾸면 도형도 맞춰 환산', 'Convert the drawing too'), 'check'],
      ['grid.x', 'width', L('격자 간격 X', 'Grid step X'), 'number', u()], ['grid.y', 'height', L('격자 간격 Y', 'Grid step Y'), 'number', u()], ['grid.isometric', 'cube', L('등각 격자', 'Isometric grid'), 'check'],
      ['point', 'tool:point', L('점 모양', 'Points as'), S([['dot', '점', 'Dot'], ['plus', '더하기', 'Plus'], ['cross', '곱하기', 'Cross'], ['circle', '동그라미', 'Circle'], ['square', '네모', 'Square'], ['tick', '짧은 선', 'Tick']])], ['pointSize', 'size', L('점 크기', 'Size of points'), 'number', 'mm'],
    ]],
    dims: ['ruler', L('치수 모양', 'Dimensions'), () => [
      ['dims.scale', 'scalebar', L('전체 크기', 'Overall scale'), 'number', '×'], ['dims.text', 'text', L('글자 높이', 'Text height'), 'number', 'mm'], ['dims.arrow', 'tool:leader', L('화살표 크기', 'Arrow size'), 'number', 'mm'],
      ['dims.head', 'tool:dim_h', L('끝 모양', 'Ends'), S([['arrow', '화살표', 'Arrow'], ['open', '열린 화살표', 'Open arrow'], ['tick', '사선', 'Tick'], ['dot', '점', 'Dot']])], ['dims.gap', 'tool:dim_linear', L('보조선 띄움', 'Gap of the extension line'), 'number', 'mm'], ['dims.past', 'extend', L('보조선 넘김', 'Extension past the line'), 'number', 'mm'], ['dims.text_gap', 'letters', L('글자 띄움', 'Gap of the text'), 'number', 'mm'], ['dims.level_text', 'align', L('글자를 늘 수평으로', 'Text always level'), 'check'],
    ]],
    numbers: ['number', L('치수 숫자', 'Numbers'), () => [
      ['dims.format', 'table', L('길이 표시', 'Lengths as'), S([['decimal', '소수', 'Decimal'], ['scientific', '지수', 'Scientific'], ['engineering', '피트·소수 인치', 'Feet, decimal inches'], ['architectural', '피트·분수 인치', 'Feet, fractional inches'], ['fractional', '분수', 'Fractional']])], ['dims.decimals', 'number', L('소수 자리', 'Decimals'), 'number', ''], ['dims.trim_zeros', 'purge', L('끝의 0 지우기', 'Drop zeros at the end'), 'check'],
      ['dims.angles', 'angle', L('각도 표시', 'Angles as'), S([['degrees', '도', 'Degrees'], ['dms', '도·분·초', 'Degrees, minutes, seconds'], ['radians', '라디안', 'Radians'], ['gradians', '그라디안', 'Gradians']])], ['dims.angle_decimals', 'number', L('각도 소수 자리', 'Decimals of angles'), 'number', ''], ['dims.factor', 'tool:scale', L('잰 값에 곱하기', 'Measured value times'), 'number', '×'],
      ['dims.prefix', 'name', L('앞에 붙일 글', 'Before the number'), 'text'], ['dims.suffix', 'tag', L('뒤에 붙일 글', 'After the number'), 'text'], ['dims.plus', 'plus', L('위 허용차', 'Upper tolerance'), 'number', u()], ['dims.minus', 'minus', L('아래 허용차', 'Lower tolerance'), 'number', u()],
    ]],
  };
  const get = (k) => (k === 'convert' ? convert : k.split('.').reduce((o, i) => o[i], d));
  const row = ([k, g, w, kind, unit]) => { const v = get(k); const a = `data-d="${k}" aria-label="${esc(w)}"`; return `<label class="set">${icon(g)}<span>${esc(w)}</span>${Array.isArray(kind) ? `<select ${a}>${kind.map(([x, t]) => `<option value="${x}" ${x === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>` : kind === 'check' ? `<input type="checkbox" class="switch" ${a} ${v ? 'checked' : ''}>` : kind === 'text' ? `<input ${a} value="${esc(v)}">` : `<input type="number" ${a} data-unit="${unit}" step="any" value="${v}">`}</label>`; };
  const looks = () => (tab === 'basic' ? '' : `<div class="set">${icon('tool:dim_aligned')}<span>${L('모양 고르기 (새 치수에도 쓰임)', 'Look (new dimensions get it too)')}</span><span class="pair looks"><select data-look aria-label="${L('치수 모양 고르기', 'Look of dimensions')}">${[['', L('기본', 'Usual')], ...Object.keys(d.styles).map((n) => [n, n])].map(([v, t]) => `<option value="${esc(v)}" ${v === d.style ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select><button type="button" class="btn" data-look-add title="${L('지금 모양을 본떠 새로 만들기', 'A new one like this')}" aria-label="${L('모양 추가', 'Add a look')}">${icon('plus')}</button><button type="button" class="btn" data-look-drop ${d.style ? '' : 'disabled'} title="${L('이 모양 지우기', 'Delete this look')}" aria-label="${L('모양 지우기', 'Delete the look')}">${icon('trash')}</button></span></div><label class="set">${icon('name')}<span>${L('모양 이름', 'Name of the look')}</span><input data-look-name value="${esc(d.style || L('기본', 'Usual'))}" ${d.style ? '' : 'disabled'} aria-label="${L('모양 이름', 'Name of the look')}"></label>`);
  const body = () => `<nav class="side-tabs">${Object.entries(tabs).map(([id, [g, w]]) => `<button type="button" class="${id === tab ? 'on' : ''}" data-tab="${id}">${icon(g)}<span>${w}</span></button>`).join('')}</nav><div class="sets">${looks()}${tabs[tab][2]().map(row).join('')}</div>`;
  const r = await dialog({
    id: 'drawing', icon: 'options', title: L('도면 설정', 'Drawing settings'), width: 760, body: `<div class="settings low" data-pane>${body()}</div>`,
    buttons: [['cancel', 'close', L('취소', 'Cancel')], ['ok', 'check', L('확인', 'OK'), true]],
    mount: (box) => {
      box.addEventListener('click', (e) => { const t = e.target.closest('[data-tab]'); if (t) { tab = t.dataset.tab; $('[data-pane]', box).innerHTML = body(); }
        const b = e.target.closest('[data-look-add], [data-look-drop]');
        if (!b) return;
        if ('lookAdd' in b.dataset) { let i = 1; while (d.styles[L(`모양 ${i}`, `Look ${i}`)]) i++; const n = L(`모양 ${i}`, `Look ${i}`); d.styles[n] = structuredClone(d.dims); d.style = n; } else { delete d.styles[d.style]; d.style = ''; }
        choose(); box.edited = true; $('[data-pane]', box).innerHTML = body();
      });
      box.addEventListener('change', (e) => {
        if ('look' in e.target.dataset) { d.style = e.target.value; choose(); $('[data-pane]', box).innerHTML = body(); return; }
        if ('lookName' in e.target.dataset) {
          const [old, n] = [d.style, e.target.value.trim()];
          if (!n || n === old || d.styles[n] || n.toLowerCase() === 'standard') { if (n !== old) say(L('쓸 수 없는 이름입니다.', 'This name cannot be used.'), true); e.target.value = old; return; }
          d.styles = Object.fromEntries(Object.entries(d.styles).map(([k, v]) => [k === old ? n : k, v]));
          const r = d.renamed.find((x) => x[1] === old); if (r) r[1] = n; else d.renamed.push([old, n]);
          d.style = n; choose(); $('[data-pane]', box).innerHTML = body(); return;
        }
        const k = e.target.dataset.d;
        if (!k) return;
        const v = e.target.type === 'checkbox' ? e.target.checked : e.target.type === 'number' ? Number(e.target.value) : e.target.value;
        if (k === 'convert') convert = v; else { const p = k.split('.'); const last = p.pop(); p.reduce((o, i) => o[i], d)[last] = /decimals/.test(k) ? Math.min(12, Math.max(0, Math.round(v))) : v; }
      });
    },
  });
  if (r === 'ok') app.do(() => ask('set_doc', { ...d, dims: usual, convert }));
}

const SIGNS = ['⌀', '±', '°', '×', '²', '³', '½', '¼', '¾', '≈', '≤', '≥', '∠', '⊥', '∥', '□', '▽', 'μ', 'Ω', '←', '→', '↔'];
/** The words of a text, with signs one seldom finds on a keyboard. */
export async function words(app, value, title) {
  let out = null;
  const r = await dialog({
    id: 'words', icon: 'tool:mtext', title, width: 560, body: `<textarea rows="7" data-words autofocus spellcheck="false">${esc(value)}</textarea><div class="signs">${SIGNS.map((s) => `<button type="button" class="btn" data-sign="${s}">${s}</button>`).join('')}</div>`,
    buttons: [['cancel', 'close', L('취소', 'Cancel')], ['ok', 'check', L('확인', 'OK'), true]],
    press: (b, box) => { if (b === 'ok') out = $('[data-words]', box).value; },
    mount: (box) => box.addEventListener('click', (e) => { const s = e.target.closest('[data-sign]'); if (s) { const t = $('[data-words]', box); t.setRangeText(s.dataset.sign, t.selectionStart, t.selectionEnd, 'end'); t.focus(); box.edited = true; } }),
  });
  return r === 'ok' ? out : null;
}

/** Chooses a hatch by its picture. */
export async function pattern(app, value) {
  let now = value;
  const r = await dialog({
    id: 'pattern', icon: 'tool:hatch', title: L('해치 무늬', 'Hatch pattern'), width: 760, body: `<div class="hatches">${app.table.patterns.map(([id, ko, en]) => `<button type="button" class="${id === value ? 'on' : ''}" data-id="${id}"><img src="${thumb(text('pattern_thumb', { pattern: id }))}" alt=""><span>${L(ko, en)}</span></button>`).join('')}</div>`,
    buttons: [['cancel', 'close', L('취소', 'Cancel')], ['ok', 'check', L('확인', 'OK'), true]],
    mount: (box, close) => { box.addEventListener('click', (e) => { const b = e.target.closest('[data-id]'); if (!b) return; now = b.dataset.id; for (const x of box.querySelectorAll('[data-id]')) x.classList.toggle('on', x === b); }); box.addEventListener('dblclick', (e) => { if (e.target.closest('[data-id]')) close('ok'); }); },
  });
  return r === 'ok' ? now : null;
}

const YEARS = [['2018', '2018+'], ['2013', '2013–2017'], ['2010', '2010–2012'], ['2007', '2007–2009'], ['2004', '2004–2006'], ['2000', '2000–2002'], ['r14', 'R14'], ['r13', 'R13']];
/** DXF and DWG, for the release the other program reads. */
export async function cad(app) {
  const v = await form({ id: 'cad', icon: 'dxffile', title: L('DXF·DWG로 내보내기', 'Export DXF or DWG'), ok: L('내보내기', 'Export'), note: L('받는 프로그램이 오래되었으면 낮은 판을 고르세요.', 'Choose an earlier release for an old program.'), fields: [
    { k: 'kind', label: L('형식과 판', 'Format and release'), type: 'select', value: 'dxf', options: [['dxf', L('DXF (권장)', 'DXF (usual)')], ...YEARS.map(([y, t]) => [`dxf-${y}`, `DXF ${t}`]), ['dxf-r12', 'DXF R12'], ...YEARS.map(([y, t]) => [`dwg-${y}`, `DWG ${t}`])] },
  ] });
  if (!v) return;
  const ext = v.kind.slice(0, 3);
  let data;
  try { data = bytes('save', { kind: v.kind }); } catch (e) { app.fail(e); return; }
  await app.save(app.file(ext), data, ext === 'dxf' ? 'application/dxf' : 'application/acad');
}
/** Paths for a mill, a plotter or a laser. */
export async function machine(app) {
  const some = app.state.selection.length;
  const num = (k, ko, en, value, unit, min = 0) => ({ k, label: L(ko, en), type: 'number', value, min, unit });
  const v = await form({ id: 'machine', icon: 'toolpath', title: L('가공 경로(G-code)', 'Tool paths (G-code)'), ok: L('내보내기', 'Export'), note: L('선을 그대로 따라갑니다. 공구 지름만큼 벌리려면 먼저 간격 띄우기를 하세요. 기계에서 돌리기 전에 꼭 확인하세요.', 'The tool follows the lines; offset them first for the width of the tool. Check the file before running it on a machine.'), fields: [
    { k: 'selected', label: L('범위', 'What'), type: 'select', value: some ? 'some' : 'all', options: [['all', L('인쇄하는 레이어 모두', 'All printed layers')], ...(some ? [['some', L(`고른 ${some}개`, `The ${some} selected`)]] : [])] },
    { k: 'laser', label: L('기계', 'Machine'), type: 'select', value: 'mill', options: [['mill', L('밀링', 'Mill')], ['laser', L('레이저', 'Laser')]] },
    num('feed', '자르는 속도', 'Cutting speed', 600, 'mm/min', 1), num('plunge', '내려가는 속도', 'Speed going down', 200, 'mm/min', 1), num('depth', '깊이', 'Depth', 1, 'mm'), num('step', '한 번에 깎는 깊이', 'Depth of one pass', 1, 'mm', 0.01), num('safe', '이동 높이', 'Height for moving', 5, 'mm'), num('power', '회전수·세기', 'Turns or power', 10000, 'S'),
    { k: 'inside_first', label: L('안쪽부터 자르기', 'Inner paths first'), type: 'check', value: true },
  ] });
  if (!v) return;
  const { selected, laser, inside_first, ...n } = v;
  const job = { laser: laser === 'laser', inside_first, ...Object.fromEntries(Object.entries(n).filter(([, x]) => Number.isFinite(x))) };
  let out;
  try { out = text('machine', { selected: selected === 'some', job }); } catch (e) { app.fail(e); return; }
  if (!/^G1/m.test(out)) { say(L('자를 선이 없습니다.', 'There is nothing to cut.'), true); return; }
  await app.save(app.file('nc'), out, 'text/plain');
}
/** The selected texts as lines of a stroke font the user has as a file. */
export async function strokes(app) {
  const f = await pickFile('.lff,.cxf');
  if (!f) return;
  const missing = app.do(() => ask('strokes', { font: f.text }));
  if (missing) say(L(`글꼴에 없는 글자: ${missing}`, `Not in the font: ${missing}`), true);
}
/** A picture of the drawing as PNG, JPEG or WebP. */
export async function picture(app) {
  const b = ask('bounds');
  if (!b) { say(L('빈 도면입니다.', 'The drawing is empty.'), true); return; }
  const v = await form({ id: 'picture', icon: 'picturefile', title: L('그림으로 내보내기', 'Export as a picture'), fields: [
    { k: 'kind', label: L('형식', 'Format'), type: 'select', value: 'png', options: [['png', 'PNG'], ['jpeg', 'JPEG'], ['webp', 'WebP']] }, { k: 'width', label: L('너비', 'Width'), type: 'number', value: 2000, min: 16, max: 16000, unit: 'px' },
    { k: 'what', label: L('범위', 'What'), type: 'select', value: 'all', options: [['all', L('도면 전체', 'The whole drawing')], ['view', L('지금 보이는 곳', 'What is on the screen')], ['paper', L('용지', 'The paper')]] },
    { k: 'back', label: L('배경', 'Background'), type: 'select', value: 'white', options: [['white', L('흰색', 'White')], ['black', L('검은색', 'Black')], ['', L('투명', 'Transparent')]] }, { k: 'mono', label: L('흑백으로', 'Black and white'), type: 'check', value: false },
  ] });
  if (!v) return;
  const view = app.view2d;
  const area = v.what === 'all' ? null : v.what === 'view' ? [view.toDrawing([0, view.h]), view.toDrawing([view.w, 0])] : view.sheets();
  const svg = text('print', { area, mono: v.mono });
  const data = await raster(svg, Math.min(16000, Math.max(16, v.width || 2000)), v.back || (v.kind === 'jpeg' ? 'white' : ''), `image/${v.kind}`).catch(() => null);
  if (data) app.save(app.file(v.kind === 'jpeg' ? 'jpg' : v.kind), data, `image/${v.kind}`); else say(L('이 크기로는 만들 수 없습니다. 너비를 줄이세요.', 'Too large to make. Choose a smaller width.'), true);
}
export async function raster(svg, width, back, type) {
  const [w, h] = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg).slice(1).map(Number);
  const height = Math.max(1, Math.round((width * h) / w));
  const i = new Image();
  i.src = thumb(svg.replace(/width="[\d.]+mm" height="[\d.]+mm"/, `width="${width}" height="${height}"`));
  await i.decode();
  const c = document.createElement('canvas');
  c.width = width; c.height = height;
  const g = c.getContext('2d');
  if (back) { g.fillStyle = back; g.fillRect(0, 0, width, height); }
  g.drawImage(i, 0, 0, width, height);
  return new Promise((yes, no) => { c.toBlob((x) => (x ? yes(x) : no(new Error('too large'))), type, 0.93); });
}

/** A picture to put into the drawing: { data, name, ratio }. */
export async function chooseImage() {
  const f = await pickFile('image/*', 'url');
  if (!f) return null;
  const i = new Image();
  i.src = f.url;
  try { await i.decode(); } catch { say(L('이 그림은 읽을 수 없습니다.', 'This picture cannot be read.'), true); return null; }
  const blob = await (await fetch(f.url)).blob();
  URL.revokeObjectURL(f.url);
  const data = await new Promise((yes) => { const r = new FileReader(); r.onload = () => yes(r.result); r.readAsDataURL(blob); });
  return { data, name: f.name, ratio: i.naturalHeight / i.naturalWidth };
}
/** The places of points as a text file. */
export async function pointsOut(app) {
  const some = app.state.selection.length;
  const v = await form({ id: 'pointsout', icon: 'pointsout', title: L('점을 파일로 내보내기', 'Export points'), ok: L('내보내기', 'Export'), note: L('한 줄에 점 하나, 쉼표로 나눈 x,y입니다. ‘점 파일 가져오기’로 다시 읽을 수 있습니다.', 'One point a line: x,y with a comma between. Import points reads it again.'), fields: [
    { k: 'what', label: L('범위', 'What'), type: 'select', value: some ? 'some' : 'all', options: [['all', L('보이는 것 모두', 'Everything shown')], ...(some ? [['some', L(`고른 ${some}개`, `The ${some} selected`)]] : [])] },
    { k: 'nodes', label: L('선의 끝점·꼭짓점·중심도', 'Ends, nodes and centres too'), type: 'check', value: false },
  ] });
  if (!v) return;
  let out;
  try { out = ask('points_out', { selected: v.what === 'some', nodes: v.nodes }); } catch (e) { app.fail(e); return; }
  await app.save(app.file('csv'), out, 'text/csv');
}
/** A part of the drawing as a file of its own. `layer`: this one is offered first. */
export async function part(app, layer = '') {
  const some = app.state.selection.length;
  const v = await form({ id: 'part', icon: 'partfile', title: L('일부만 파일로 저장', 'Save a part as a file'), ok: L('저장', 'Save'), note: L('쓰인 레이어와 블록도 함께 담깁니다. 지금 도면은 그대로입니다.', 'Its layers and blocks go with it. This drawing stays as it is.'), fields: [
    { k: 'what', label: L('범위', 'What'), type: 'select', value: layer ? `layer:${layer}` : some ? 'selected' : 'shown', options: [['shown', L('보이는 레이어', 'The layers that are shown')], ...(some ? [['selected', L(`고른 ${some}개`, `The ${some} selected`)]] : []), ...ask('layers').layers.map((l) => [`layer:${l.name}`, L(`레이어 ${l.name}`, `Layer ${l.name}`)])] },
    { k: 'kind', label: L('형식', 'Format'), type: 'select', value: 'mdc', options: [['mdc', 'MyDraftCAD (.mdc)'], ['dxf', 'DXF'], ['dwg-2018', 'DWG'], ['svg', 'SVG']] },
  ] });
  if (!v) return;
  const one = v.what.startsWith('layer:') ? v.what.slice(6) : null;
  const ext = v.kind.slice(0, 3);
  let data;
  try { data = bytes('save_part', { what: one === null ? v.what : 'layers', layers: one === null ? [] : [one], kind: v.kind }); } catch (e) { app.fail(e); return; }
  await app.save(app.file(ext, `${app.title()} - ${one ?? L('일부', 'part')}`), data, { mdc: 'application/json', dxf: 'application/dxf', dwg: 'application/acad', svg: 'image/svg+xml' }[ext]);
}
export async function points(app) {
  const f = await pickFile('.txt,.csv,.asc,.xyz,.dat');
  if (!f) return;
  const v = await form({ id: 'points', icon: 'pointfile', title: L('점 파일 가져오기', 'Import points'), note: L('한 줄에 점 하나: x y 또는 번호, x, y, z, 설명. 쉼표, 빈칸, 탭으로 나눕니다.', 'One point a line: x y, or number, x, y, z, words; between commas, spaces or tabs.'), fields: [{ k: 'as', label: L('만들 것', 'Make'), type: 'select', value: 'points', options: [['points', L('점', 'Points')], ['poly', L('폴리라인', 'A polyline')], ['spline', L('부드러운 곡선', 'A smooth curve')]] }] });
  if (!v) return;
  app.do(() => { const n = ask('points', { text: f.text, as: v.as }); say(L(`점 ${n}개를 읽었습니다.`, `${n} points read.`)); });
  app.view2d.fit();
}
