// What the project itself lays down: materials, named values, formulas, own parameters, keynotes,
// load combinations, the makings of free forms, and clearing away what nothing uses.
import { ask } from './engine.js';
import { L, nameOf, param, problem } from './i18n.js';
import { icon } from './icons.js';
import { esc, $, dialog, form, grid, say } from './ui.js';

const hex = (c) => `#${(c ?? 0x999999).toString(16).padStart(6, '0')}`;
const note = (t) => `<p class="note">${icon('info')}<span>${t}</span></p>`;
const CLOSE = () => [['cancel', 'close', L('취소', 'Cancel')], ['ok', 'check', L('적용', 'Apply'), true]];

export async function materials(app) {
  const plain = new Set(app.builtIn);
  const list = structuredClone(app.lib.materials);
  const was = new Map(structuredClone(list).map((m) => [m.id, m]));
  let at = list[0].id;
  const now = () => list.find((m) => m.id === at) ?? list[0];
  const r = await dialog({
    id: 'materials', icon: 'materials', title: L('재료', 'Materials'), width: 820,
    body: '<div class="two-pane"><div class="list" data-list></div><div class="scroll" data-pane></div></div>',
    buttons: [['copy', 'copy', L('복제', 'Duplicate')], ['drop', 'trash', L('지우기', 'Delete')], ...CLOSE()],
    mount: (box) => {
      const names = () => { $('[data-list]', box).innerHTML = list.map((m) => `<button type="button" class="${m.id === at ? 'on' : ''}" data-m="${esc(m.id)}"><i class="dot" style="background:${hex(m.color)}"></i>${esc(nameOf(m))}</button>`).join(''); };
      const pane = () => {
        const m = now();
        const n = (k, ko, en, step, min, max) => `<label class="field"><span>${L(ko, en)}</span><input type="number" step="${step}" min="${min}" ${max === undefined ? '' : `max="${max}"`} data-n="${k}" value="${m[k] ?? ''}"></label>`;
        $('[data-pane]', box).innerHTML = `<label class="field"><span>${L('이름', 'Name')}</span><input data-t value="${esc(nameOf(m))}"></label><label class="field"><span>${L('색', 'Colour')}</span><input type="color" data-c value="${hex(m.color)}"></label><h3>${L('겉모습', 'Look')}</h3>${n('rough', '거칠기 (0–1)', 'Roughness (0–1)', 0.05, 0, 1)}${n('metal', '금속성 (0–1)', 'Metal (0–1)', 0.05, 0, 1)}${n('opacity', '불투명 (0–1)', 'Opacity (0–1)', 0.05, 0.05, 1)}<h3>${L('성질', 'Properties')}</h3>${n('conduct', '열전도율 (W/mK)', 'Conductivity (W/mK)', 0.001, 0)}${n('density', '밀도 (kg/m³)', 'Density (kg/m³)', 1, 0)}${n('price', '값 (m³마다)', 'Price (each m³)', 1, 0)}<p class="empty">${L('열전도율은 에너지, 밀도는 중량, 값은 일람표의 비용에 쓰입니다.', 'Conductivity goes into energy, density into weights, the price into the cost column of schedules.')}</p>`;
        $('[data-b=drop]', box).disabled = plain.has(m.id);
      };
      box.redraw = () => { names(); pane(); };
      box.addEventListener('click', (e) => { const b = e.target.closest('[data-m]'); if (b) { at = b.dataset.m; box.redraw(); } });
      box.addEventListener('input', (e) => {
        const m = now(); const d = e.target.dataset;
        if ('t' in d) { m.ko = e.target.value; m.en = e.target.value; names(); }
        if ('c' in d) { m.color = parseInt(e.target.value.slice(1), 16); names(); }
        if (d.n) { if (e.target.value === '') delete m[d.n]; else m[d.n] = Number(e.target.value); }
      });
      box.redraw();
    },
    press: (b, box) => {
      if (b === 'copy') { const m = structuredClone(now()); m.id = `m-${Date.now().toString(36)}`; m.ko = `${m.ko} 사본`; m.en = `${m.en} copy`; list.push(m); at = m.id; box.redraw(); $('[data-list] .on', box).scrollIntoView({ block: 'nearest' }); return false; }
      if (b === 'drop') { const i = list.findIndex((m) => m.id === at); list.splice(i, 1); at = list[Math.max(0, i - 1)].id; box.redraw(); return false; }
      return true;
    },
  });
  if (r !== 'ok') return;
  // Only what differs from the usual materials is kept with the project.
  const kept = new Map((app.state.info.materials ?? []).map((m) => [m.id, m]));
  const mine = list.filter((m) => !plain.has(m.id) || kept.has(m.id) || JSON.stringify(m) !== JSON.stringify(was.get(m.id)));
  app.do(() => ask('info', { info: { materials: mine } }));
}

/** Named values; anything with a number can follow them by a formula. */
export async function globals(app) {
  const rows = (app.state.info.globals ?? []).map(([name, f]) => ({ name, f: String(f) }));
  const levels = app.state.levels.map((l) => ({ id: l.id, name: l.name, f: app.state.info.levels?.[l.id] ?? '' }));
  await dialog({
    id: 'globals', icon: 'globals', title: L('전역 매개변수', 'Global parameters'), width: 620,
    body: `${note(L('이름을 붙인 값입니다. 부재의 속성, 치수 구속, 레벨 높이가 수식으로 이 값을 따릅니다. 뒤의 값은 앞의 값을 쓸 수 있습니다.', 'Values with a name. Properties, locked dimensions and level heights follow them by formulas. Later ones may use earlier ones.'))}<div data-a></div><h3>${L('레벨 높이의 수식 (비우면 자유)', 'Formulas for level heights (empty: free)')}</h3><div data-b></div><p class="error" data-error></p>`,
    buttons: CLOSE(),
    mount: (box) => {
      grid($('[data-a]', box), [{ k: 'name', label: L('이름 (글자로 시작)', 'Name (starts with a letter)') }, { k: 'f', label: L('값이나 수식', 'Value or formula') }], rows, { blank: (x) => ({ name: `v${x.length + 1}`, f: '3000' }) });
      grid($('[data-b]', box), [{ k: 'f', label: L('수식', 'Formula'), place: L('자유', 'free') }], levels, { fixed: true });
      box.querySelectorAll('[data-b] [data-row]').forEach((t, i) => t.insertAdjacentHTML('afterbegin', `<td>${esc(levels[i].name)}</td>`));
      $('[data-b] thead tr', box).insertAdjacentHTML('afterbegin', `<th>${L('레벨', 'Level')}</th>`);
    },
    press: (b, box) => {
      if (b !== 'ok') return true;
      try { ask('info', { info: { globals: rows.filter((r) => r.name.trim()).map((r) => [r.name.trim(), String(r.f)]), levels: Object.fromEntries(levels.filter((l) => String(l.f ?? '').trim()).map((l) => [l.id, String(l.f)])) } }); app.changed(); return true; } catch (e) { $('[data-error]', box).textContent = problem(e); return false; }
    },
  });
}

/** Ties a value of the chosen elements to a formula. */
export async function formula(app) {
  const ids = [...app.selected];
  if (!ids.length) return;
  const got = ask('get', { ids });
  const keys = Object.keys(got[0].values).filter((k) => got.every((g) => k in g.values) && k !== 'phase' && k !== 'gone');
  const own = got[0].elem.p['='] ?? {};
  const names = (app.state.info.globals ?? []).map((g) => g[0]);
  await dialog({
    id: 'formula', icon: 'formula', title: L('수식', 'Formulas'), width: 520,
    body: `${note(names.length ? L(`쓸 수 있는 이름: ${esc(names.join(', '))}`, `Names to use: ${esc(names.join(', '))}`) : L('‘전역 매개변수’에 이름 붙인 값을 만들면 여기서 쓸 수 있습니다.', 'Make named values under Global parameters to use them here.'))}${keys.map((k) => `<label class="field wide-label"><span>${esc(param(k))}</span><input data-f="${k}" value="${esc(own[k] ?? '')}" placeholder="${+got[0].values[k].toFixed(2)}" spellcheck="false"></label>`).join('')}<p class="error" data-error></p>`,
    buttons: CLOSE(),
    press: (b, box) => {
      if (b !== 'ok') return true;
      try {
        for (const i of box.querySelectorAll('[data-f]')) if (i.value.trim() !== (own[i.dataset.f] ?? '')) ask('formula', { ids, key: i.dataset.f, formula: i.value.trim() });
        app.changed();
        return true;
      } catch (e) { $('[data-error]', box).textContent = problem(e); return false; }
    },
  });
}

/** Parameters the project adds to its elements: they stand in the properties, filters and schedules. */
export async function params(app) {
  const rows = structuredClone(app.state.info.params ?? []).map((p) => ({ ...p, cat: p.cats?.[0] ?? '' }));
  const cats = [['', L('모든 종류', 'Every kind')], ...app.lib.categories.filter((c) => c.id !== 'note').map((c) => [c.id, nameOf(c)])];
  const r = await dialog({
    id: 'params', icon: 'params', title: L('프로젝트 매개변수', 'Project parameters'), width: 660,
    body: `${note(L('부재에 새 칸을 더합니다. 속성, 보기 규칙, 일람표에서 쓸 수 있습니다.', 'Adds fields to elements, for properties, view rules and schedules.'))}<div data-a></div>`,
    buttons: CLOSE(),
    mount: (box) => grid($('[data-a]', box), [{ k: 'name', label: L('이름', 'Name') }, { k: 'cat', label: L('종류', 'For'), type: 'select', options: cats, width: 170 }, { k: 'type', label: L('값', 'Value'), type: 'select', width: 120, options: [['text', L('글', 'Text')], ['number', L('숫자', 'Number')], ['check', L('예/아니오', 'Yes or no')]] }], rows, { blank: (x) => ({ key: `u${Date.now().toString(36)}`, name: L(`항목 ${x.length + 1}`, `Field ${x.length + 1}`), cat: '', type: 'text' }) }),
  });
  if (r === 'ok') app.do(() => ask('info', { info: { params: rows.filter((p) => p.name.trim()).map(({ cat, ...p }) => ({ ...p, cats: cat ? [cat] : [] })) } }));
}
export const paramsFor = (app, cat) => (app.state.info.params ?? []).filter((p) => !p.cats?.length || p.cats.includes(cat));

export async function keynotes(app) {
  const rows = (app.state.info.keynotes ?? []).map(([key, text]) => ({ key, text }));
  const r = await dialog({
    id: 'keynotes', icon: 'keynotes', title: L('키노트 목록', 'Keynotes'), width: 660,
    body: `${note(L('번호와 시방 문구를 짝지어 둡니다. 부재 속성의 ‘키노트’나 키노트 도구에서 번호를 쓰고, 범례와 일람표에 문구가 나옵니다.', 'Pairs a key with its text. Use the key in the properties or with the Keynote tool; legends and schedules show the text.'))}<div data-a></div>`,
    buttons: CLOSE(),
    mount: (box) => grid($('[data-a]', box), [{ k: 'key', label: L('번호', 'Key'), width: 110 }, { k: 'text', label: L('문구', 'Text') }], rows, { blank: (x) => ({ key: `K-${String(x.length + 1).padStart(2, '0')}`, text: '' }) }),
  });
  if (r === 'ok') app.do(() => ask('info', { info: { keynotes: rows.filter((k) => k.key.trim()).map((k) => [k.key.trim(), k.text]) } }));
}

export async function purge(app) {
  const list = ask('unused');
  const words = { type: L('유형', 'Types'), component: L('부품', 'Components'), material: L('재료', 'Materials'), group: L('그룹', 'Groups'), note: L('사라진 뷰의 주석', 'Notes of views that are gone') };
  const name = (k, id) => (k === 'type' ? app.typeName(app.state.types.find((t) => t.id === id)) : k === 'component' ? app.state.components.find((c) => c.id === id)?.name : k === 'material' ? nameOf(app.lib.materials.find((m) => m.id === id)) : `#${id}`);
  if (!list.length) { say(L('쓰지 않는 것이 없습니다.', 'Nothing is unused.')); return; }
  const r = await dialog({
    id: 'purge', icon: 'purge', title: L('미사용 정리', 'Purge unused'), width: 560,
    body: `${note(L('아무 데도 쓰이지 않는 것들입니다. 지운 뒤에도 실행 취소로 되돌릴 수 있습니다.', 'Nothing uses these. Undo brings them back.'))}<div class="tall-list">${Object.entries(words).map(([k, t]) => { const l = list.filter((x) => x[0] === k); return l.length ? `<h3>${t} <small>${l.length}</small></h3><ul class="plain">${l.map((x) => `<li>${esc(name(k, x[1]) ?? x[1])}</li>`).join('')}</ul>` : ''; }).join('')}</div>`,
    buttons: [['cancel', 'close', L('취소', 'Cancel')], ['ok', 'trash', L('모두 지우기', 'Delete all'), true]],
  });
  if (r === 'ok') { const n = app.do(() => ask('unused', { drop: true })); if (n) say(L(`${n.length}개를 지웠습니다.`, `${n.length} deleted.`)); app.tools(); }
}

/** Which loads act together, and with what factors. */
export async function combos(app) {
  const KEYS = ['dead', 'live', 'snow', 'wind', 'seismic'];
  const rows = ask('combos').map(([name, f]) => ({ name, ...Object.fromEntries(KEYS.map((k) => [k, f[k] ?? 0])) }));
  const i = app.state.info;
  const was = JSON.stringify(rows);
  const r = await dialog({
    id: 'combos', icon: 'combos', title: L('하중 조합', 'Load combinations'), width: 860,
    body: `${note(L('해석은 모든 조합을 여러 방향으로 풀고 부재마다 가장 불리한 값을 보여 줍니다. 바람은 지역의 기본 풍속으로, 지진은 지반 가속도와 건물의 진동 모드로 구합니다. 아래 값을 0보다 크게 넣으면 그 값을 대신 씁니다.', 'The analysis solves every combination in several directions and shows the worst for each element. Wind follows from the basic wind speed of the place, earthquakes from the ground acceleration and the modes of the building. Values over 0 below are used instead.'))}<div class="grid2"><label><span>${L('정한 풍하중 (kN/m²)', 'Wind load instead (kN/m²)')}</span><input type="number" step="0.1" min="0" data-i="windLoad" value="${i.windLoad ?? 0}"></label><label><span>${L('정한 지진 계수 (고정 하중의 몫)', 'Seismic share of dead load instead')}</span><input type="number" step="0.01" min="0" data-i="seismic" value="${i.seismic ?? 0}"></label></div><h3>${L('조합과 계수', 'Combinations and factors')}</h3><div data-a></div>`,
    buttons: [['reset', 'reset', L('기본 조합', 'Usual ones')], ...CLOSE()],
    mount: (box) => grid($('[data-a]', box), [{ k: 'name', label: L('이름', 'Name') }, ...[['dead', '고정', 'Dead'], ['live', '적재', 'Live'], ['snow', '적설', 'Snow'], ['wind', '풍', 'Wind'], ['seismic', '지진', 'Seismic']].map(([k, a, b]) => ({ k, label: L(a, b), type: 'number', width: 100 }))], rows, { blank: (x) => ({ name: L(`조합 ${x.length + 1}`, `Combination ${x.length + 1}`), dead: 1, live: 1, snow: 0, wind: 0, seismic: 0 }) }),
    press: (b, box) => { app.lastCombo = Object.fromEntries([...box.querySelectorAll('[data-i]')].map((t) => [t.dataset.i, Number(t.value) || 0])); },
  });
  if (r === 'reset') app.do(() => ask('info', { info: { combos: null } }));
  if (r === 'ok') app.do(() => ask('info', { info: { ...app.lastCombo, ...(JSON.stringify(rows) === was ? {} : { combos: rows.map((c) => ({ name: c.name, f: Object.fromEntries(KEYS.filter((k) => c[k]).map((k) => [k, c[k]])) })) }) } }));
  // Untouched combinations stay the usual ones, which follow the loads there are.
  if (r === 'ok' || r === 'reset') { app.review.run(['structure']); }
}

/** The sections of a loft, or the profile that is turned round. */
export async function shape(app) {
  const g = ask('get', { ids: [...app.selected] }).find((x) => ['form', 'mass'].includes(x.elem.cat));
  if (!g) return;
  const e = g.elem;
  const turned = e.p.form === 'revolve';
  const h = g.values.height ?? 3000;
  const rows = turned
    ? (e.p.profile ?? [[0, 0], [2500, 0], [2000, h * 0.4], [900, h * 0.55], [1400, h], [0, h]]).map(([x, y]) => ({ x: Math.round(x), y: Math.round(y) }))
    : (e.p.rings ?? [{ z: h / 2, scale: 1.2, turn: 0, dx: 0, dy: 0 }, { z: h, scale: 0.6, turn: 30, dx: 0, dy: 0 }]).map(({ z, scale = 1, turn = 0, dx = 0, dy = 0, path }) => ({ z, scale, turn, dx, dy, path }));
  const n = (k, a, b) => ({ k, label: L(a, b), type: 'number' });
  const r = await dialog({
    id: 'shape', icon: 'form', title: turned ? L('회전 단면', 'Profile to turn') : L('로프트 단면들', 'Sections of the loft'), width: 620,
    body: `${note(turned ? L('축에서의 거리와 높이로 닫힌 외곽을 만듭니다. 그것을 축 둘레로 돌립니다.', 'A closed outline by distance from the axis and height; it is turned round the axis.') : L('밑면을 그린 외곽에서 시작해 높이마다 크기, 회전, 위치를 바꿉니다.', 'Starts from the drawn outline and changes size, turn and place at each height.'))}<svg class="figure low" data-fig preserveAspectRatio="xMidYMid meet"></svg><div data-a></div>`,
    buttons: CLOSE(),
    mount: (box) => {
      const draw = () => {
        const pts = turned ? rows.map((p) => [p.x ?? 0, -(p.y ?? 0)]) : (() => { const l = [{ z: 0, scale: 1, dx: 0 }, ...rows].sort((a, b) => a.z - b.z); const w = 2000; return [...l.map((q) => [w * (q.scale || 0) + (q.dx || 0), -q.z]), ...[...l].reverse().map((q) => [-w * (q.scale || 0) + (q.dx || 0), -q.z])]; })();
        const [xs, ys] = [pts.map((p) => p[0]), pts.map((p) => p[1])];
        const [x0, y0, w, k] = [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs) || 1, Math.max(...ys) - Math.min(...ys) || 1];
        const m = Math.max(w, k) * 0.05;
        const f = $('[data-fig]', box);
        f.setAttribute('viewBox', `${x0 - m} ${y0 - m} ${w + 2 * m} ${k + 2 * m}`);
        f.innerHTML = `<path d="M${pts.map((p) => p.join(' ')).join('L')}z" fill="var(--hover)" stroke="var(--accent)" stroke-width="${Math.max(w, k) / 120}"/>`;
      };
      grid($('[data-a]', box), turned ? [n('x', '축에서 거리', 'From the axis'), n('y', '높이', 'Height')] : [n('z', '높이', 'Height'), n('scale', '배율', 'Scale'), n('turn', '회전(°)', 'Turn (°)'), n('dx', 'X 이동', 'X shift'), n('dy', 'Y 이동', 'Y shift')], rows, { blank: (x) => (turned ? { x: 1000, y: (x.at(-1)?.y ?? 0) + 500 } : { z: (x.at(-1)?.z ?? 0) + 1500, scale: 1, turn: 0, dx: 0, dy: 0 }), change: draw });
      draw();
    },
  });
  if (r !== 'ok') return;
  app.do(() => (turned ? ask('set', { ids: [e.id], key: 'profile', value: rows.map((p) => [p.x ?? 0, p.y ?? 0]) }) : (ask('set', { ids: [e.id], key: 'rings', value: rows }), ask('set', { ids: [e.id], key: 'form', value: 'loft' }), true)) ?? true);
}

/** Puts the chosen elements into an assembly with a name. */
export async function assembly(app) {
  const ids = [...app.selected];
  const names = [...new Set(ask('schedule', { cat: 'assembly' }).rows.map((r) => r[0]))];
  const v = await form({ id: 'assembly', icon: 'assembly', title: L('조립품', 'Assemblies'), note: ids.length ? L(`선택한 부재 ${ids.length}개를 넣을 조립품의 이름입니다. 비우면 뺍니다.`, `The assembly the ${ids.length} chosen elements go into. Empty takes them out.`) : L('조립품 하나만 골라 봅니다.', 'Choose one assembly to look at alone.'), fields: [...(ids.length ? [{ k: 'name', label: L('이름', 'Name'), value: ask('get', { ids: [ids[0]] })[0].elem.p.assembly ?? `A-${names.length + 1}` }] : []), { k: 'only', label: L('이것만 보기', 'Show only'), type: 'select', value: app.look.assembly ?? '', options: [['', L('모두 보기', 'Everything')], ...names.map((x) => [x, x])] }] });
  if (!v) return;
  if (ids.length) app.do(() => { ask('set', { ids, key: 'assembly', value: v.name?.trim() || null }); return true; });
  app.look = { ...app.look, assembly: v.only };
  app.redraw(); app.leftPanel();
}

/** Takes walls, floors and roofs apart into the pieces they are built from. */
export async function divide(app) {
  const ids = [...app.selected];
  if (!ids.length) { say(L('먼저 부재를 고르세요.', 'Choose an element first.'), true); return; }
  const v = await form({ id: 'divide', icon: 'parts', title: L('부품으로 나누기', 'Divide into parts'), note: L('층마다, 그리고 정한 크기로 나눕니다. 0 은 나누지 않음입니다. 3D 의 ‘단면 상자·분해’에서 벌려 봅니다.', 'By layers and by size; 0 leaves a direction whole. Spread them in 3D under Section box.'), fields: [{ k: 'width', label: L('너비', 'Width'), type: 'number', value: 1200 }, { k: 'height', label: L('높이', 'Height'), type: 'number', value: 0 }, { k: 'layers', label: L('층마다 나누기', 'Split the layers'), type: 'check', value: true }] });
  if (!v) return;
  const n = app.do(() => ask('divide', { ids, width: v.width ?? 0, height: v.height ?? 0, layers: v.layers }));
  if (!n) return;
  app.look = { ...app.look, parts: true };
  app.scheduleOf = 'part';
  app.redraw(); app.lower();
  say(L(`부재 ${n}개를 부품으로 나누었습니다. 일람표 ‘부품’에서 봅니다.`, `${n} elements divided. The Parts schedule lists the pieces.`));
}
