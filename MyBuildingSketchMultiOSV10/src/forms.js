// Editors for single things: properties with a choice, curtain panels, wall build-up, roof profiles,
// types, components, arrays and terrain.
import { ask, scene } from './engine.js';
import { L, nameOf, param, problem } from './i18n.js';
import { icon } from './icons.js';
import { esc, $, dialog, form, grid, say, confirm, pickFile } from './ui.js';
import { FORMS, loadCases, areaUses, chosen } from './edit.js';
import { paramsFor } from './project.js';

const SHAPES = {
  column: [['rect', '네모', 'Rectangle'], ['round', '원', 'Round'], ['h', 'H형', 'H section']], beam: [['rect', '네모', 'Rectangle'], ['round', '원', 'Round'], ['h', 'H형', 'H section']], brace: [['rect', '네모', 'Rectangle'], ['round', '원', 'Round'], ['h', 'H형', 'H section']],
  duct: [['rect', '네모', 'Rectangle'], ['round', '원', 'Round']], stair: [['', '직선·자동 꺾임', 'Straight, turning if long'], ['l', 'ㄱ자', 'L-shaped'], ['u', 'ㄷ자', 'U-shaped'], ['winder', 'ㄱ자 돌음', 'L with winders'], ['spiral', '나선', 'Spiral']],
  roof: [['flat', '평지붕', 'Flat'], ['shed', '외쪽', 'Shed'], ['gable', '박공', 'Gable'], ['hip', '모임', 'Hip'], ['profile', '단면으로 만들기', 'From a profile']], joint: [['end', '엔드 플레이트', 'End plate'], ['fin', '전단 탭', 'Fin plate'], ['base', '베이스 플레이트', 'Base plate']],
  truss: [['pratt', '프랫', 'Pratt'], ['howe', '하우', 'Howe'], ['warren', '워런', 'Warren'], ['vierendeel', '비렌딜', 'Vierendeel']], dormer: [['gable', '박공', 'Gable'], ['shed', '외쪽', 'Shed']], joists: [['rect', '네모', 'Rectangle'], ['round', '원', 'Round'], ['h', 'H형', 'H section']],
};
const FLAGS = { wall: [['flip', '안팎 뒤집기', 'Swap sides'], ['exterior', '외벽', 'Outside wall']], door: [['flip', '안팎 뒤집기', 'Swap sides'], ['mirror', '여는 쪽 바꾸기', 'Swap hinge']], window: [['flip', '안팎 뒤집기', 'Swap sides']], decal: [['flip', '안쪽 면에', 'On the inner face']], stair: [['open', '챌판 없음', 'Open risers'], ['mirror', '반대로 돌기', 'Turn the other way'], ['railGlass', '유리 난간', 'Glass railing']], duct: [['flex', '플렉시블', 'Flexible']], pipe: [['flex', '플렉시블', 'Flexible']], letters: [['flat', '바닥에 눕히기', 'Lying on the floor']], railing: [['glass', '유리판', 'Glass panel']], roof: [['turn', '용마루 돌리기', 'Turn the ridge']] };
/** Further choices: category → [key, ko, en, options]. */
const CHOICES = {
  door: [['op', '여는 방식', 'Opens by', [['', '유형대로', 'As the type'], ['swing', '여닫이', 'Swinging'], ['slide', '미닫이', 'Sliding'], ['pocket', '포켓', 'Pocket'], ['fold', '접이', 'Folding'], ['revolve', '회전', 'Revolving'], ['overhead', '오버헤드', 'Overhead']]]],
  stair: [['rail', '난간', 'Railing', [['', '없음', 'None'], ['in', '안쪽', 'Inner side'], ['out', '바깥쪽', 'Outer side'], ['both', '양쪽', 'Both sides']]]],
  fabric: [['face', '까는 자리', 'Lies at', [['', '아래', 'Bottom'], ['top', '위', 'Top'], ['both', '위와 아래', 'Both']]]],
};
/** Numbers that are asked for although they have no value yet: [key, what stands there now]. */
const MORE = { wall: [['lean', 0]], window: [['cols', 0], ['rows', 1]], stair: [['storeys', 1], ['railHeight', 1100]], roof: [['cut', 0]], ceiling: [['module', 0]], duct: [['insul', 0], ['lining', 0]], pipe: [['insul', 0]], inline: [['loss', 0]], parking: [['accessible', 0], ['first', 1]], letters: [['rot', 0]], floor: [['edge', 0]], truss: [['peak', 0]], joists: [['count', 0], ['dir', 0]], load: [['fx', 0], ['fy', 0], ['fz', 0]], image: [['rot', 0]], shaft: [['height', 12000]] };
const OF_FORM = { '': [], blend: [['scale', 0.6], ['turn', 0], ['dx', 0], ['dy', 0], ['steps', 1]], loft: [], revolve: [['arc', 360]], sweep: [['width', 300], ['depth', 300]] };
const WITH_MATERIAL = ['column', 'beam', 'brace', 'foundation', 'strip', 'mat', 'stair', 'ramp', 'railing', 'mass', 'site', 'terrain', 'door', 'duct', 'pipe', 'tray', 'solid', 'form', 'skin', 'joists', 'truss', 'skylight', 'dormer', 'conduit', 'inline', 'letters'];

export const materials = (app) => app.lib.materials.map((m) => [m.id, nameOf(m)]);
const picks = (list) => list.map(([v, k, e]) => [v, L(k, e)]);
const typeOf = (app, e) => app.state.types.find((t) => t.id === e.ty);
/** The value of an element, or what its type says. */
const val = (app, e, k) => e.p[k] ?? typeOf(app, e)?.p?.[k];

/** Everything of the properties panel that is not a number: choices, switches, place in time, commands. */
export function extras(app, got, same) {
  const e = got[0].elem;
  const sel = (k, label, options, raw = val(app, e, k)) => `<label class="field"><span>${esc(label)}</span><select data-key="${k}">${options.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(raw ?? '') ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
  let html = '';
  if (same) {
    if (SHAPES[e.cat]) html += sel('shape', L('모양', 'Shape'), picks(SHAPES[e.cat]));
    if (WITH_MATERIAL.includes(e.cat)) html += sel('material', L('재료', 'Material'), [['', L('유형대로', 'As the type')], ...materials(app)], e.p.material);
    for (const [k, a, b, o] of CHOICES[e.cat] ?? []) html += sel(k, L(a, b), picks(o), k === 'op' ? e.p.op ?? (e.p.slide ? 'slide' : '') : undefined);
    const rows = Object.keys(app.state.info.keyed?.[e.cat] ?? {});
    if (rows.length) html += sel('style', L('키 일람표', 'Key schedule'), [['', L('없음', 'None')], ...rows.map((r) => [r, r])], e.p.style ?? '');
    if (e.cat === 'letters') html += `<label class="field"><span>${L('글', 'Text')}</span><input data-key="text" value="${esc(e.p.text ?? '')}"></label>`;
    if (e.cat === 'note') for (const [k, label, kind, o] of chosen(app, e.p.kind)) html += kind === 'select' ? sel(k, label, o, e.p[k] ?? '') : kind === 'check' ? `<label class="check"><input type="checkbox" data-key="${k}" ${e.p[k] ? 'checked' : ''}><span>${label}</span></label>` : `<label class="field"><span>${label}</span><input data-key="${k}" value="${esc(e.p[k] ?? '')}"></label>`;
    for (const [k, a, b] of FLAGS[e.cat] ?? []) html += `<label class="check"><input type="checkbox" data-key="${k}" ${val(app, e, k) ? 'checked' : ''}><span>${L(a, b)}</span></label>`;
    if (got[0].component) for (const [k, v] of Object.entries(got[0].component)) html += `<label class="field"><span>${esc(k)}</span><input type="number" step="any" data-key="${esc(k)}" value="${+v.toFixed(2)}"></label>`;
    if (['form', 'mass'].includes(e.cat)) html += e.p.form === 'sweep' ? sel('shape', L('단면', 'Section'), [['', L('네모', 'Rectangle')], ['round', L('원', 'Round')]]) : sel('form', L('만드는 방법', 'Made by'), picks(FORMS));
    if (e.cat === 'load') html += sel('case', L('하중 종류', 'Load case'), loadCases());
    if (e.cat === 'area') html += `<label class="field"><span>${L('이름', 'Name')}</span><input data-key="name" value="${esc(e.p.name ?? '')}"></label>${sel('use', L('용도', 'Counts as'), areaUses(), e.p.use ?? 'gross')}`;
    for (const [k, plain] of [...(MORE[e.cat] ?? []), ...(['form', 'mass'].includes(e.cat) ? OF_FORM[e.p.form ?? ''] ?? [] : [])]) if (!(k in got[0].values)) html += `<label class="field"><span>${esc(param(k))}</span><input type="number" step="any" data-key="${k}" value="${e.p[k] ?? ''}" placeholder="${plain}"></label>`;
    if (e.cat !== 'note' && e.cat !== 'image') html += `<label class="field"><span>${L('키노트', 'Keynote')}</span><input data-key="keynote" data-free list="keynote-list" value="${got.every((g) => g.elem.p.keynote === e.p.keynote) ? esc(e.p.keynote ?? '') : ''}"></label><datalist id="keynote-list">${(app.state.info.keynotes ?? []).map(([k, t]) => `<option value="${esc(k)}">${esc(t)}</option>`).join('')}</datalist>`;
    for (const p of e.cat === 'note' ? [] : paramsFor(app, e.cat)) html += p.type === 'check' ? `<label class="check"><input type="checkbox" data-key="${esc(p.key)}" ${e.p[p.key] ? 'checked' : ''}><span>${esc(p.name)}</span></label>` : `<label class="field"><span>${esc(p.name)}</span><input ${p.type === 'number' ? 'type="number" step="any"' : 'data-free'} data-key="${esc(p.key)}" value="${got.every((g) => g.elem.p[p.key] === e.p[p.key]) ? esc(e.p[p.key] ?? '') : ''}"></label>`;
    if (e.cat === 'note' && ['text', 'cloud', 'keynote', 'match'].includes(e.p.kind)) html += `<label class="field"><span>${L('글', 'Text')}</span><input data-key="text" value="${esc(e.p.text ?? '')}"></label>`;
    if (e.cat === 'note') html += `<label class="field"><span>${L('색', 'Colour')}</span><input type="color" data-key="color" value="${esc(e.p.color ?? '#1f2937')}"></label>`;
  }
  if (e.cat !== 'note') html += `<label class="field"><span>${L('표시(마크)', 'Mark')}</span><input data-key="mark" value="${got.every((g) => g.elem.p.mark === e.p.mark) ? esc(e.p.mark ?? '') : ''}"></label>`;
  if (e.p.assembly && got.every((g) => g.elem.p.assembly === e.p.assembly)) html += `<label class="field"><span>${L('조립품', 'Assembly')}</span><input data-key="assembly" data-free value="${esc(e.p.assembly)}"></label>`;
  const { phases, worksets, options } = app.state.info;
  if (phases?.length) html += sel('phase', L('세워지는 단계', 'Built in phase'), phases.map((p, i) => [i, p]), e.p.phase ?? 0) + sel('gone', L('철거되는 단계', 'Taken down in'), [['', L('남음', 'Stays')], ...phases.map((p, i) => [i, p])], e.p.gone ?? '');
  if (options?.length) html += sel('option', L('설계 옵션', 'Design option'), [['', L('본 모델', 'Main model')], ...options.flatMap((o) => o.names.map((n) => [`${o.set}/${n}`, `${o.set}: ${n}`]))], e.p.option ?? '');
  if (worksets?.length) html += sel('workset', L('작업 세트', 'Workset'), [['', L('없음', 'None')], ...worksets.map((w) => [w, w])], e.p.workset ?? '');
  return html;
}

/** The commands that fit the chosen elements: [act, icon, ko, en]. The menu and the panel both use them. */
export function fitting(app, got) {
  const e = got[0]?.elem;
  if (!e) return [];
  const cats = new Set(got.map((g) => g.elem.cat));
  const one = cats.size === 1 ? e.cat : '';
  const solid = ['wall', 'floor', 'roof', 'ceiling'];
  return [
    ...(one === 'note' && e.p.kind === 'dim' && got.length === 1 ? [e.p.lock !== undefined || e.p.eq ? ['unlock', 'unlock', '구속 풀기', 'Unlock'] : ['lock', 'lock', '치수 잠그기…', 'Lock the dimension…'], ...(e.path.length > 2 && !e.p.eq ? [['equal', 'equal', '똑같이 나누기', 'Make equal']] : [])] : []),
    ...(['form', 'mass'].includes(one) && ['loft', 'revolve'].includes(e.p.form) ? [['shape', 'form', '형상의 단면…', 'Sections of the shape…']] : []),
    ...(one === 'skin' && got.length === 1 ? [['faces', 'skin', '덮을 면 고르기…', 'Faces to cover…']] : []),
    ...(one === 'floor' && e.p.points?.length ? [['flatten', 'floor', '높이점 지우기', 'Clear height points']] : []),
    ...(one === 'asset' && ['sink', 'basin', 'washer', 'tub', 'shower', 'toilet', 'cubicle', 'urinal', 'sprinkler', 'diffuser', 'returngrille'].includes(e.ty) ? [['connect', 'connect', '배관·덕트에 연결', 'Connect to its lines']] : []),
    ...(got.every((g) => solid.includes(g.elem.cat)) ? [got.some((g) => g.elem.p.parts) ? ['undivide', 'reset', '부품 합치기', 'Undo the parts'] : ['divide', 'parts', '부품으로 나누기…', 'Divide into parts…']] : []),
    ...(one && one !== 'note' && Object.keys(got[0].values).length ? [['formula', 'formula', '수식…', 'Formulas…']] : []),
    ...(got.length === 1 && one !== 'note' ? [['similar', 'similar', '같은 유형 모두 선택', 'Select all alike']] : []),
    ...({ curtain: [['panels', 'panels', '패널 바꾸기…', 'Change panels…']], decal: [['newpicture', 'image', '그림 바꾸기…', 'Change the picture…']], wall: [['stack', 'layers', '적층과 몰딩…', 'Stacking and mouldings…'], got.some((g) => g.elem.p.attach) ? ['detach', 'detach', '지붕에서 떼기', 'Detach'] : ['attach', 'attach', '지붕에 붙이기', 'Attach to roof']], roof: [['eaves', 'eaves', '변마다 기울기…', 'Slope by edge…'], ['profile', 'profile', '지붕 단면…', 'Roof profile…']], mass: [['frommass', 'mass', '층과 외피 만들기…', 'Floors and skin…']], duct: [['size', 'size', '계통 크기 계산', 'Size the system']], pipe: [['size', 'size', '계통 관경 계산', 'Size the system']], terrain: [['levelground', 'terrain', '높이점·정지면 지우기', 'Clear points and pads']] }[one] ?? []),
    ...(one === 'asset' && got[0].component ? [['component', 'component', '부품 고치기…', 'Edit the component…']] : []),
    ...(e.p.group ? [['sync', 'sync', '같은 그룹 모두 고치기', 'Renew the other copies'], ['ungroup', 'ungroup', '그룹 풀기', 'Ungroup']] : got.length > 1 ? [['group', 'group', '그룹으로 묶기', 'Group']] : []),
  ];
}

const need = (app, cat) => { const got = app.selected.size ? ask('get', { ids: [...app.selected] }).filter((g) => g.elem.cat === cat) : []; if (!got.length) say(L('알맞은 부재를 먼저 고르세요.', 'Choose a fitting element first.'), true); return got[0]; };
const setKey = (app, ids, key, value) => app.do(() => ask('set', { ids, key, value }));

export async function panels(app) {
  const g = need(app, 'curtain');
  if (!g) return;
  const [nx, nz] = g.panels;
  const now = { ...(val(app, g.elem, 'panels') ?? {}) };
  const kinds = [['glass', L('유리', 'Glass')], ['door', L('문', 'Door')], ['louver', L('루버', 'Louvre')], ['empty', L('비움', 'Empty')], ...materials(app).filter(([m]) => ['aluminium', 'white', 'wood', 'stone', 'brick', 'steel', 'zinc'].includes(m))];
  const tone = (k) => ({ glass: '#9fd0e3', door: '#d08b3c', louver: 'repeating-linear-gradient(#8a939e 0 3px,#cfd5dc 3px 6px)', empty: 'transparent' }[k] ?? `#${(app.lib.materials.find((m) => m.id === k)?.color ?? 0x999999).toString(16).padStart(6, '0')}`);
  let brush = 'door';
  const r = await dialog({
    id: 'panels', icon: 'panels', title: L('커튼월 패널', 'Curtain wall panels'), width: 760,
    body: `<p class="note">${icon('info')}<span>${L('채울 것을 고르고 칸을 누르거나 끌어 칠하세요. 바깥이 아니라 그린 방향의 왼쪽에서 본 모습입니다.', 'Choose a filling and click or drag over the panels. Seen from the left of the direction it was drawn in.')}</span></p><div class="chips flow">${kinds.map(([k, t]) => `<button type="button" class="btn ${k === brush ? 'on' : ''}" data-kind="${k}"><i class="swatch" style="background:${tone(k)}"></i><span>${esc(t)}</span></button>`).join('')}</div><div class="cells" style="grid-template-columns:repeat(${nx},minmax(12px,1fr))">${Array.from({ length: nz }, (_, r2) => nz - 1 - r2).map((k) => Array.from({ length: nx }, (_, i) => `<button type="button" data-cell="${i},${k}" aria-label="${i + 1}, ${k + 1}" style="background:${tone(now[`${i},${k}`] ?? 'glass')}"></button>`).join('')).join('')}</div>`,
    buttons: [['reset', 'reset', L('모두 유리로', 'All glass')], ['cancel', 'close', L('취소', 'Cancel')], ['ok', 'check', L('적용', 'Apply'), true]],
    mount: (box) => {
      const paint = (c) => { if (!c) return; if (brush === 'glass') delete now[c.dataset.cell]; else now[c.dataset.cell] = brush; c.style.background = tone(brush); };
      box.addEventListener('click', (e) => { const k = e.target.closest('[data-kind]'); if (k) { brush = k.dataset.kind; box.querySelectorAll('[data-kind]').forEach((b) => b.classList.toggle('on', b === k)); } else if (e.target.closest('[data-cell]')) paint(e.target.closest('[data-cell]')); });
      box.addEventListener('pointerover', (e) => { if (e.buttons === 1) paint(e.target.closest('[data-cell]')); });
      box.addEventListener('pointerdown', (e) => { const c = e.target.closest('[data-cell]'); if (c) { c.releasePointerCapture?.(e.pointerId); paint(c); } });
    },
    press: (b, box) => { if (b !== 'reset') return true; for (const k of Object.keys(now)) delete now[k]; box.querySelectorAll('[data-cell]').forEach((c) => { c.style.background = tone('glass'); }); return false; },
  });
  if (r === 'ok') setKey(app, [g.elem.id], 'panels', now);
}

export async function stack(app) {
  const g = need(app, 'wall');
  if (!g) return;
  const walls = app.state.types.filter((t) => t.cat === 'wall' && t.layers?.length).map((t) => [t.id, app.typeName(t)]);
  const parts = structuredClone(val(app, g.elem, 'stack') ?? []);
  const sweeps = structuredClone(val(app, g.elem, 'sweeps') ?? []).map((s) => ({ side: 'out', material: 'white', ...s }));
  const r = await dialog({
    id: 'stack', icon: 'layers', title: L('적층과 몰딩', 'Stacking and mouldings'), width: 760,
    body: `<h3>${L('쌓는 벽 (아래부터, 마지막이 나머지를 채웁니다)', 'Walls on top of each other (from below, the last fills the rest)')}</h3><div data-a></div><h3>${L('몰딩과 줄눈 (내밀기가 음수면 홈)', 'Mouldings and grooves (a negative depth cuts a groove)')}</h3><div data-b></div>`,
    buttons: [['cancel', 'close', L('취소', 'Cancel')], ['ok', 'check', L('적용', 'Apply'), true]],
    mount: (box) => {
      grid($('[data-a]', box), [{ k: 'ty', label: L('벽 유형', 'Wall type'), type: 'select', options: walls }, { k: 'h', label: L('높이', 'Height'), type: 'number', width: 116 }], parts, { blank: () => ({ ty: walls[0][0], h: 1000 }) });
      grid($('[data-b]', box), [{ k: 'z', label: L('밑에서', 'From below'), type: 'number', width: 116 }, { k: 'h', label: L('높이', 'Height'), type: 'number', width: 116 }, { k: 'depth', label: L('내밀기', 'Depth'), type: 'number', width: 116 }, { k: 'material', label: L('재료', 'Material'), type: 'select', options: materials(app) }, { k: 'side', label: L('쪽', 'Side'), type: 'select', options: [['out', L('바깥', 'Outside')], ['in', L('안', 'Inside')]], width: 90 }], sweeps, { blank: () => ({ z: 900, h: 80, depth: 40, material: 'stone', side: 'out' }) });
    },
  });
  if (r !== 'ok') return;
  app.do(() => { const ids = [...app.selected]; ask('set', { ids, key: 'stack', value: parts.length ? parts : null }); ask('set', { ids, key: 'sweeps', value: sweeps.length ? sweeps : null }); });
}

export async function profile(app) {
  const g = need(app, 'roof');
  if (!g) return;
  const pts = (val(app, g.elem, 'profile') ?? [[0, 0], [0.1, 0.6], [0.25, 0.87], [0.5, 1], [0.75, 0.87], [0.9, 0.6], [1, 0]]).map(([x, y]) => ({ x: +(x * 100).toFixed(1), y: +(y * 100).toFixed(1) }));
  const peak = { v: val(app, g.elem, 'peak') || 2000 };
  const r = await dialog({
    id: 'profile', icon: 'profile', title: L('지붕 단면', 'Roof profile'), width: 560,
    body: `<svg class="figure" viewBox="-4 -6 108 62" data-fig></svg><label class="field"><span>${L('가장 높은 곳', 'Highest point')}</span><input type="number" data-peak value="${peak.v}"></label><div data-a></div>`,
    buttons: [['cancel', 'close', L('취소', 'Cancel')], ['ok', 'check', L('적용', 'Apply'), true]],
    mount: (box) => {
      const draw = () => { const s = [...pts].sort((a, b) => a.x - b.x); $('[data-fig]', box).innerHTML = `<path d="M${s.map((p) => `${p.x} ${50 - p.y / 2}`).join('L')}L${s.at(-1)?.x ?? 0} 50L${s[0]?.x ?? 0} 50z" fill="var(--hover)" stroke="var(--accent)" stroke-width="1"/>`; };
      grid($('[data-a]', box), [{ k: 'x', label: L('가로 (%)', 'Across (%)'), type: 'number' }, { k: 'y', label: L('높이 (%)', 'Height (%)'), type: 'number' }], pts, { blank: () => ({ x: 50, y: 100 }), change: draw });
      $('[data-peak]', box).oninput = (e) => { peak.v = Number(e.target.value); };
      draw();
    },
  });
  if (r !== 'ok') return;
  app.do(() => { const ids = [...app.selected]; const v = pts.map((p) => [p.x / 100, p.y / 100]).sort((a, b) => a[0] - b[0]); for (const [key, value] of [['shape', 'profile'], ['peak', peak.v], ['profile', v]]) ask('set', { ids, key, value }); });
}

export async function fromMass(app) {
  const g = need(app, 'mass');
  if (!g) return;
  const skins = app.state.types.filter((t) => ['curtain', 'wall'].includes(t.cat)).map((t) => [t.id, app.typeName(t)]);
  const z = app.state.levels.map((l) => l.z).filter((x) => x >= 0).sort((a, b) => a - b);
  const v = await form({ id: 'frommass', icon: 'mass', title: L('매스에서 건물 만들기', 'A building from the mass'), fields: [{ k: 'storey', label: L('층고', 'Storey height'), type: 'number', value: z.length > 1 ? z[1] - z[0] : 3600 }, { k: 'skin', label: L('외피', 'Skin'), type: 'select', options: skins, value: 'cw-glass' }] });
  if (v) app.do(() => ask('fromMass', { ids: [g.elem.id], ...v }));
}

export async function array(app) {
  const ids = [...app.selected];
  if (!ids.length) { say(L('먼저 부재를 고르세요.', 'Choose an element first.'), true); return; }
  const v = await form({
    id: 'array', icon: 'array', title: L('배열', 'Array'), note: L('줄로, 원을 따라, 또는 위층으로 여러 개를 만듭니다.', 'Makes several in a row, around a point, or up the storeys.'),
    fields: [{ k: 'how', label: L('방식', 'Kind'), type: 'select', options: [['line', L('줄로', 'In a row')], ['round', L('원을 따라', 'Around a point')], ['levels', L('위층으로', 'Up the storeys')]] }, { k: 'n', label: L('더 만들 개수', 'How many more'), type: 'number', value: 3 }, { k: 'x', label: L('X 간격 · 중심 X', 'X step · centre X'), type: 'number', value: 3000 }, { k: 'y', label: L('Y 간격 · 중심 Y', 'Y step · centre Y'), type: 'number', value: 0 }, { k: 'angle', label: L('사이 각도(°)', 'Angle between (°)'), type: 'number', value: 90 }],
  });
  if (!v) return;
  app.do(() => {
    if (v.how === 'line') return ask('copy', { ids, by: [v.x ?? 0, v.y ?? 0], times: v.n });
    if (v.how === 'round') return ask('polar', { ids, center: [v.x ?? 0, v.y ?? 0], angle: v.angle ?? 90, times: v.n });
    const from = app.state.levels.findIndex((l) => l.id === app.level);
    return app.state.levels.slice(from + 1, from + 1 + v.n).map((l) => ask('copy', { ids, by: [0, 0], level: l.id }));
  });
}

/** Adds a height point or a level pad to the terrain under a point. */
export async function ground(app, kind, path) {
  const list = app.all('terrain');
  const inside = ([x, y], q) => q.reduce((r, a, i) => { const b = q[(i + 1) % q.length]; return (a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0] ? !r : r; }, false);
  const t = list.find((e) => inside(path[0], e.path)) ?? list[0];
  if (!t) { say(L('먼저 ‘지형’으로 땅을 그리세요.', 'Draw the ground with Terrain first.'), true); return; }
  const v = await form({ id: 'ground', icon: kind === 'pad' ? 'pad' : 'spot', title: kind === 'pad' ? L('정지면 높이', 'Height of the pad') : L('이 점의 높이', 'Height of this point'), fields: [{ k: 'z', label: L('높이(mm)', 'Height (mm)'), type: 'number', value: app.lastZ ?? 0 }] });
  if (!v) return;
  app.lastZ = v.z ?? 0;
  const key = kind === 'pad' ? 'pads' : 'points';
  setKey(app, [t.id], key, [...(t.p[key] ?? []), kind === 'pad' ? { path, z: app.lastZ } : [...path[0], app.lastZ]]);
}

/** Which faces of its solid a curtain system covers. */
export async function faces(app) {
  const g = need(app, 'skin');
  if (!g) return;
  const list = ask('faces', { id: g.elem.id });
  const way = ([x, y, z]) => { if (z > 0.98) return L('위', 'Up'); if (z < -0.98) return L('아래', 'Down'); const a = ((Math.atan2(x, y) * 180) / Math.PI + 360) % 360; const dir = [['북', 'North'], ['북동', 'North-east'], ['동', 'East'], ['남동', 'South-east'], ['남', 'South'], ['남서', 'South-west'], ['서', 'West'], ['북서', 'North-west']][Math.round(a / 45) % 8]; const lean = Math.round((Math.asin(z) * 180) / Math.PI); return `${L(...dir)}${lean ? ` · ${L('기울기', 'leaning')} ${lean}°` : ''}`; };
  let on = [];
  const r = await dialog({
    id: 'faces', icon: 'skin', title: L('덮을 면', 'Faces to cover'), width: 460,
    body: `<div class="tall-list">${list.map(([n, size, yes], i) => `<label class="check"><input type="checkbox" data-face="${i}" ${yes ? 'checked' : ''}><span>${i + 1}. ${way(n)}</span><small>${size.toFixed(1)} m²</small></label>`).join('')}</div>`,
    buttons: [['reset', 'reset', L('기울기로 고르기', 'By slope')], ['cancel', 'close', L('취소', 'Cancel')], ['ok', 'check', L('적용', 'Apply'), true]],
    press: (b, box) => { on = [...box.querySelectorAll('[data-face]:checked')].map((x) => Number(x.dataset.face)); return b !== 'ok' || on.length > 0; },
  });
  if (r === 'reset') setKey(app, [g.elem.id], 'faces', null);
  if (r === 'ok') setKey(app, [g.elem.id], 'faces', on);
}

/** Holds a dimension at a size (or a formula), lets it go, or keeps its parts equal. */
export async function hold(app, how) {
  const g = ask('get', { ids: [...app.selected] }).find((x) => x.elem.p.kind === 'dim');
  if (!g) { say(L('치수를 고르세요.', 'Choose a dimension.'), true); return; }
  const ids = [g.elem.id];
  if (how === 'unlock') { app.do(() => { ask('set', { ids, key: 'lock', value: null }); ask('set', { ids, key: 'eq', value: null }); return true; }); return; }
  if (how === 'equal') { setKey(app, ids, 'eq', true); return; }
  const now = app.plan.shapes.find((s) => s.id === ids[0] && s.kind === 'dim')?.text ?? '';
  const names = (app.state.info.globals ?? []).map((x) => x[0]);
  const v = await form({ id: 'lock', icon: 'lock', title: L('치수 잠그기', 'Lock the dimension'), note: L('부재를 옮겨도 이 거리가 지켜집니다. 숫자 대신 전역 매개변수의 수식도 됩니다.', 'The distance stays when elements move. A formula of global parameters works too.') + (names.length ? ` (${names.join(', ')})` : ''), fields: [{ k: 'v', label: L('거리', 'Distance'), value: parseFloat(now) || '' }] });
  if (v?.v?.trim()) setKey(app, ids, 'lock', Number.isFinite(Number(v.v)) ? Number(v.v) : v.v.trim());
}

/** Lifts or lowers a floor at a point: falls to a drain, a warped slab. */
export async function floorPoint(app, p) {
  const inside = ([x, y], q) => q.reduce((r, a, i) => { const b = q[(i + 1) % q.length]; return (a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0] ? !r : r; }, false);
  const near = (e) => e.path.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 60);
  const f = app.all('floor').filter((e) => e.level === app.level).find((e) => near(e) || inside(p, e.path));
  if (!f) { say(L('바닥 위의 점을 누르세요.', 'Click a point on the floor.'), true); return; }
  const v = await form({ id: 'floorpoint', icon: 'floorspot', title: L('바닥의 높이점', 'Height point of the floor'), fields: [{ k: 'z', label: L('바닥보다(mm)', 'Above the floor (mm)'), type: 'number', value: -20 }] });
  if (v) setKey(app, [f.id], 'points', [...(f.p.points ?? []).filter((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) > 1), [p[0], p[1], v.z ?? 0]]);
}

/** A picture of an old drawing or a map, laid under the plan. */
export async function picture(app) {
  const f = await pickFile('image/png,image/jpeg,image/webp', 'url');
  if (!f) return;
  try { await lay(app, f.url); } catch { say(L('그림을 읽을 수 없습니다.', 'The picture cannot be read.'), true); } finally { URL.revokeObjectURL(f.url); }
}
export async function lay(app, url) {
  const i = new Image();
  i.src = url;
  await i.decode();
  const v = await form({ id: 'image', icon: 'image', title: L('그림 깔기', 'Picture under the plan'), note: L('그림의 실제 너비를 적으세요. 나중에 옮기고 속성에서 크기와 회전을 바꿀 수 있습니다.', 'Say how wide the picture is in reality. It can be moved, and its size and turn changed in the properties.'), fields: [{ k: 'w', label: L('실제 너비(mm)', 'Real width (mm)'), type: 'number', value: 20000 }] });
  if (!v?.w) return;
  const k = Math.min(1, 1800 / Math.max(i.naturalWidth, i.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(i.naturalWidth * k); c.height = Math.round(i.naturalHeight * k);
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(i, 0, 0, c.width, c.height);
  if (!app.flat) { app.drawing = { kind: 'plan' }; }
  app.do(() => ask('add', { elem: { cat: 'image', ty: '', level: app.level, path: [app.plan.origin.map((q) => Math.round(q / 100) * 100)], p: { data: c.toDataURL('image/jpeg', 0.85), width: v.w, ratio: c.height / c.width } } }));
  if (app.view === '3d') app.show('split');
}

// ───────────── types

const NUMBERS = { wall: ['height'], curtain: ['panel', 'row', 'mullion', 'fin'], door: ['width', 'height', 'leaves'], window: ['width', 'height', 'sill', 'sashes', 'cols', 'rows'], column: ['width', 'depth'], beam: ['width', 'depth'], brace: ['width', 'depth'], foundation: ['width', 'depth', 'height'], strip: ['width', 'height'], mat: ['height'], stair: ['width', 'tread', 'riser'], ramp: ['width', 'thick'], railing: ['height', 'gap'], duct: ['width', 'depth', 'insul', 'lining'], pipe: ['width', 'fall', 'insul'], tray: ['width', 'depth'], roof: ['slope', 'peak', 'overhang', 'fascia', 'gutter'], joint: ['thick', 'bolt', 'rows'], skin: ['panel', 'row', 'mullion', 'flat'], skylight: ['width', 'height', 'curb'], dormer: ['width', 'height', 'slope', 'overhang'], fabric: ['bar', 'gap', 'cover', 'lap', 'sheetWidth', 'sheetLength'], conduit: ['width'], inline: ['loss'], parking: ['width', 'depth', 'angle'], letters: ['height', 'depth'], joists: ['gap', 'width', 'depth'], truss: ['panel', 'depth', 'width'] };
const LAYERED = ['wall', 'floor', 'ceiling', 'roof'];
const ROLES = () => [['finish', L('마감', 'Finish')], ['structure', L('구조', 'Structure')], ['insulation', L('단열', 'Insulation')], ['screed', L('바탕', 'Screed')], ['air', L('공기층', 'Air')]];

export async function types(app) {
  let at = app.selected.size ? ask('get', { ids: [[...app.selected][0]] })[0]?.elem.ty : '';
  if (!app.state.types.some((t) => t.id === at)) at = app.state.types[0].id;
  let t;
  const load = () => { t = structuredClone(app.state.types.find((x) => x.id === at) ?? app.state.types[0]); at = t.id; t.layers ??= []; t.p ??= {}; };
  load();
  await dialog({
    id: 'types', icon: 'types', title: L('유형', 'Types'), width: 900,
    body: `<div class="two-pane"><div class="list" data-list></div><div class="scroll" data-pane></div></div>`,
    buttons: [['copy', 'copy', L('복제', 'Duplicate')], ['drop', 'trash', L('지우기', 'Delete')], ['close', 'close', L('닫기', 'Close')], ['save', 'save', L('저장', 'Save'), true]],
    mount: (box) => {
      const list = () => { $('[data-list]', box).innerHTML = app.lib.categories.map((c) => { const all = app.state.types.filter((x) => x.cat === c.id); return all.length ? `<h3>${esc(nameOf(c))}</h3>${all.map((x) => `<button type="button" class="${x.id === at ? 'on' : ''}" data-ty="${esc(x.id)}">${esc(app.typeName(x))}</button>`).join('')}` : ''; }).join(''); };
      const pane = () => {
        $('[data-pane]', box).innerHTML = `<label class="field"><span>${L('이름', 'Name')}</span><input data-name value="${esc(app.typeName(t))}"></label>${(NUMBERS[t.cat] ?? []).map((k) => `<label class="field"><span>${esc(param(k))}</span><input type="number" step="any" data-num="${k}" value="${t.p[k] ?? ''}" placeholder="${L('기본값', 'Usual')}"></label>`).join('')}${WITH_MATERIAL.includes(t.cat) ? `<label class="field"><span>${L('재료', 'Material')}</span><select data-mat>${materials(app).map(([v, n]) => `<option value="${v}" ${v === t.p.material ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>` : ''}${LAYERED.includes(t.cat) ? `<h3>${L('층 (바깥·위부터)', 'Layers (from outside or above)')}<small data-sum></small></h3><div data-layers></div>` : ''}`;
        const sum = () => { const s = $('[data-sum]', box); if (s) s.textContent = `${t.layers.reduce((a, l) => a + (l.t || 0), 0)} mm`; };
        if (LAYERED.includes(t.cat)) { grid($('[data-layers]', box), [{ k: 'material', label: L('재료', 'Material'), type: 'select', options: materials(app) }, { k: 't', label: L('두께', 'Thickness'), type: 'number', width: 116 }, { k: 'role', label: L('역할', 'Role'), type: 'select', options: ROLES(), width: 110 }], t.layers, { blank: () => ({ material: 'board', t: 12.5, role: 'finish' }), change: sum }); sum(); }
      };
      box.redraw = () => { list(); pane(); };
      box.redraw();
      $('.on', box)?.scrollIntoView({ block: 'center' });
      box.addEventListener('click', (e) => { const b = e.target.closest('[data-ty]'); if (b) { at = b.dataset.ty; load(); box.redraw(); } });
      box.addEventListener('input', (e) => { const x = e.target; if ('name' in x.dataset) { t.name = x.value; } if (x.dataset.num) { if (x.value === '') delete t.p[x.dataset.num]; else t.p[x.dataset.num] = Number(x.value); } if ('mat' in x.dataset) t.p.material = x.value; });
    },
    press: (b, box) => {
      if (b === 'close') return true;
      if (b === 'copy') { const id = `u-${Date.now().toString(36)}`; const name = `${app.typeName(t)} ${L('사본', 'copy')}`; app.do(() => ask('type', { type: { ...t, id, name } })); at = id; }
      if (b === 'drop') { if (app.do(() => { ask('dropType', { id: at }); return true; })) at = ''; }
      if (b === 'save') { t.layers = t.layers.map((l) => ({ ...l, t: l.t || 0 })); if (app.do(() => { ask('type', { type: t }); return true; })) say(L('저장했습니다. 이 유형의 부재가 모두 바뀌었습니다.', 'Saved. Every element of this type has changed.')); }
      load(); app.tools(); box.redraw();
      return false;
    },
  });
}

// ───────────── components

const START = () => ({ id: `c-${Date.now().toString(36)}`, name: L('새 부품', 'New component'), params: [['w', '1800'], ['d', '400'], ['h', '2000'], ['n', 'floor(h/350)']], solids: [
  { shape: 'box', material: 'wood', x: 'w/2-15', w: '30', d: 'd', h: 'h' }, { shape: 'box', material: 'wood', x: '15-w/2', w: '30', d: 'd', h: 'h' }, { shape: 'box', material: 'wood', w: 'w-60', d: 'd', h: '25', n: 'n+1', dz: '(h-25)/n' }, { shape: 'box', material: 'white', y: 'd/2-6', w: 'w-60', d: '12', h: 'h' }] });

/** Triangles of a packed scene seen from the front, right and above, drawn into a canvas. */
export function sketchTris(app, s) {
  const tris = [];
  for (const p of s.head.main.parts) {
    const f = s.floats(p.at, p.n * 9);
    const color = app.lib.materials.find((m) => m.id === p.mat)?.color ?? 0x999999;
    for (let i = 0; i < p.n; i++) {
      const t = [0, 3, 6].map((k) => f.subarray(i * 9 + k, i * 9 + k + 3));
      const [u, v] = [1, 2].map((k) => [0, 1, 2].map((c) => t[k][c] - t[0][c]));
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const l = Math.hypot(...n) || 1;
      if (n[0] * 0.55 - n[1] * 0.65 + n[2] * 0.5 <= 0) continue;
      const light = 0.62 + 0.38 * Math.max(0, (n[0] * 0.25 - n[1] * 0.35 + n[2] * 0.9) / l);
      const back = (q) => q[0] * 0.55 - q[1] * 0.65 + q[2] * 0.5;
      tris.push({ p: t.map((q) => [q[0] * 0.76 + q[1] * 0.65, q[2] * 0.87 + (q[1] * 0.76 - q[0] * 0.65) * 0.5, back(q)]), c: [16, 8, 0].map((b) => Math.round(((color >> b) & 255) * light)) });
    }
  }
  return tris;
}
/** The triangles with a depth for every point, twice as large and then made smaller for smooth edges. */
export function paintTris(c, tris) {
  const g = c.getContext('2d');
  g.clearRect(0, 0, c.width, c.height);
  if (!tris.length) return;
  let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const t of tris) for (const [x, y] of t.p) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const [W, H] = [c.width * 2, c.height * 2];
  const k = Math.min((W - 16) / (x1 - x0), (H - 16) / (y1 - y0));
  const big = new OffscreenCanvas(W, H);
  const image = new ImageData(W, H);
  const depth = new Float32Array(W * H).fill(-Infinity);
  for (const t of tris) {
    const [a, b, d] = t.p.map((q) => [W / 2 + (q[0] - (x0 + x1) / 2) * k, H / 2 - (q[1] - (y0 + y1) / 2) * k, q[2]]);
    const area = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]);
    if (Math.abs(area) < 1e-6) continue;
    const [l, r] = [Math.max(0, Math.floor(Math.min(a[0], b[0], d[0]))), Math.min(W - 1, Math.ceil(Math.max(a[0], b[0], d[0])))];
    const [o, u] = [Math.max(0, Math.floor(Math.min(a[1], b[1], d[1]))), Math.min(H - 1, Math.ceil(Math.max(a[1], b[1], d[1])))];
    for (let y = o; y <= u; y++) {
      for (let x = l; x <= r; x++) {
        const [px, py] = [x + 0.5, y + 0.5];
        const v = ((px - a[0]) * (d[1] - a[1]) - (py - a[1]) * (d[0] - a[0])) / area;
        const w = ((b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0])) / area;
        if (v < -0.001 || w < -0.001 || v + w > 1.001) continue;
        const z = a[2] + (b[2] - a[2]) * v + (d[2] - a[2]) * w;
        const i = y * W + x;
        if (z <= depth[i]) continue;
        depth[i] = z;
        image.data.set(t.c, i * 4);
        image.data[i * 4 + 3] = 255;
      }
    }
  }
  big.getContext('2d').putImageData(image, 0, 0);
  g.imageSmoothingQuality = 'high';
  g.drawImage(big, 0, 0, c.width, c.height);
}
export async function component(app, id) {
  const old = app.state.components?.find((c) => c.id === id);
  const c = structuredClone(old ?? START());
  const params = c.params.map(([k, f]) => ({ k, f }));
  const solids = c.solids;
  const pack = () => ({ ...c, params: params.filter((p) => p.k.trim()).map((p) => [p.k.trim(), String(p.f || '0')]), solids: solids.map((s) => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, String(v ?? '')]))) });
  const r = await dialog({
    id: 'component', icon: 'component', title: L('부품 편집기', 'Component editor'), width: 1220,
    body: `<div class="making"><div class="scroll"><label class="field"><span>${L('이름', 'Name')}</span><input data-name value="${esc(c.name)}"></label><h3>${L('매개변수', 'Parameters')}</h3><div data-a></div></div><div class="preview"><canvas width="300" height="300"></canvas></div><div class="solids"><h3>${L('형상 (모든 칸에 수식을 쓸 수 있습니다. i 는 반복 번호)', 'Solids (every field takes a formula; i is the number of the copy)')}</h3><div data-b class="wide-grid"></div><p class="error" data-error></p></div></div>`,
    buttons: [...(old ? [['drop', 'trash', L('지우기', 'Delete')]] : []), ['cancel', 'close', L('취소', 'Cancel')], ['ok', 'save', L('저장', 'Save'), true]],
    mount: (box) => {
      const show = () => { const p = $('[data-error]', box); try { paintTris($('canvas', box), sketchTris(app, scene({ component: pack() }, 'previewComponent'))); p.textContent = ''; } catch (e) { p.textContent = e.message; } };
      const f = (k, label, width = 66) => ({ k, label, width });
      grid($('[data-a]', box), [f('k', L('이름', 'Name'), 130), { k: 'f', label: L('값·수식', 'Value or formula') }], params, { blank: () => ({ k: 'p', f: '100' }), change: show });
      grid($('[data-b]', box), [{ k: 'shape', label: L('모양', 'Shape'), type: 'select', width: 84, options: [['box', L('상자', 'Box')], ['cylinder', L('원기둥', 'Cylinder')], ['cone', L('원뿔', 'Cone')], ['ball', L('구', 'Ball')], ['prism', L('각기둥', 'Prism')]] }, { k: 'material', label: L('재료', 'Material'), type: 'select', width: 96, options: materials(app) }, f('x', 'X'), f('y', 'Y'), f('z', 'Z'), f('w', L('너비', 'Width')), f('d', L('깊이', 'Depth')), f('h', L('높이', 'Height')), f('rot', L('회전', 'Turn'), 52), f('n', L('개수', 'Copies'), 56), f('dx', 'dX', 54), f('dy', 'dY', 54), f('dz', 'dZ', 62), f('when', L('조건', 'If'), 62), f('outline', L('각기둥 외곽', 'Prism outline'), 110)], solids, { blank: () => ({ shape: 'box', material: 'wood', w: '300', d: '300', h: '300' }), change: show });
      $('[data-name]', box).oninput = (e) => { c.name = e.target.value; };
      show();
    },
    press: (b, box) => { if (b !== 'ok') return true; try { ask('component', { component: pack() }); app.changed(); return true; } catch (e) { $('[data-error]', box).textContent = problem(e); return false; } },
  });
  if (r === 'drop' && (await confirm(L('부품 지우기', 'Delete the component'), c.name, L('지우기', 'Delete')))) app.do(() => ask('dropComponent', { id: c.id }));
  if (r === 'ok') { app.left = 'library'; app.keep({ left: true }); app.leftPanel(); app.arrange(); }
}
