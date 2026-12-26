// Beside the 3D view: the steps and what they made, the parameters, the parts; what is selected;
// menus; and the commands the page answers itself, such as cuts and stripes, which only change the look.
import { FINISHES, finishOf, pbrOf, render } from './render.js';
import { L, lang } from '../i18n.js';
import { icon } from '../icons.js';
import { esc, $, button, showMenu, form, say, pickFile, base64 } from '../ui.js';
import { fold, strip, tabs } from '../panels.js';
import { ask as drawing } from '../engine.js';
import * as desk from '../desktop.js';
import { iconOf } from './icons.js';
import * as F from './fields.js';
import { KINDS, WRITES } from './model.js';
import { len, sub } from './math.js';

const small = (act, g, words, more = {}) => button(act, g, words, { text: false, cls: 'bare', ...more });
const head = (g, t, more = '') => `<h3>${icon(g)}<span>${t}</span>${more}</h3>`;
const fact = (g, words, value) => `<div class="field fact">${icon(g)}<span>${esc(words)}</span><b title="${esc(value)}">${esc(value)}</b></div>`;
const nothing = (t) => `<p class="empty">${t}</p>`;
const n = (v, d = 3) => String(+Number(v).toFixed(d));

/** A value as it is typed: less, the number in the middle, its unit, more. A formula may stand there too. */
export function amount(attr, v, unit = '') {
  const m = /^\s*(-?[\d.]+)\s*(mm|cm|m|in|ft|deg|rad|°)?\s*$/.exec(String(v ?? ''));
  const u = m?.[2] ?? unit ?? '';
  return `<input ${attr} data-num inputmode="decimal" data-in="${m?.[2] ?? ''}" data-unit="${esc(u === 'deg' ? '°' : u)}" data-by="${u === 'deg' ? 5 : ''}" value="${esc(m ? +Number(m[1]).toFixed(6) : v ?? '')}" spellcheck="false" autocomplete="off">`;
}
/** What was typed there, with the unit it had. */
export const told3 = (t) => { const v = t.value.trim(); return t.dataset.in && v !== '' && Number.isFinite(Number(v)) ? `${v} ${t.dataset.in}` : v; };
const dimension = (c) => amount(`data-value3="${esc(c.param ?? '')}" ${c.driven ? 'readonly' : ''} aria-label="${esc(c.name)}"`, c.expression ?? n(/angle|sweep/.test(c.type) ? (c.value * 180) / Math.PI : c.value), /angle|sweep/.test(c.type) ? 'deg' : 'mm');

export const has = (id) => Boolean(iconOf(id));
/** The picture of a step: that of the command which makes it. */
const SPECIAL = { Sketch: 'sketch.create', ConstructPlane: 'construct.plane', PlaneFeature: 'construct.plane', AxisFeature: 'construct.axis', PointFeature: 'construct.point', PressPullFeature: 'solid.press_pull', MoveFeature: 'solid.move', AppearanceFeature: 'appearance.assign', ImportFeature: 'file.insert_step', BaseFeature: 'file.insert_step', DeleteFaceFeature: 'face.delete', RemoveFeature: 'solid.remove', CircularPatternFeature: 'solid.pattern.circular', RectangularPatternFeature: 'solid.pattern.rectangular', PathPatternFeature: 'solid.pattern.path', ComponentCreation: 'component.create' };
export function stepIcon(m, f) {
  const made = m.now.params[f.id]?.command;
  if (made && iconOf(made)) return `tool:3:${made}`;
  if (SPECIAL[f.kind]) return `tool:3:${SPECIAL[f.kind]}`;
  const k = f.kind.replace(/Feature$/, '').replace(/(?<!^)([A-Z])/g, '_$1').toLowerCase();
  const id = ['solid', 'surface', 'sheet', 'construct.plane', 'construct.axis', 'construct.point', 'construct', 'frame', 'plastic', 'component', 'joint', 'canvas', 'form'].map((p) => `${p}.${k}`).find((x) => iconOf(x));
  return id ? `tool:3:${id}` : 'gear';
}

// ───────────── left

const TABS = [['tools', 'pen', '도구', 'Tools'], ['tree', 'layers', '모델', 'Model'], ['values', 'formula', '매개변수', 'Values'], ['parts', 'box', '조립', 'Parts']];
export function left(m) {
  const { app } = m;
  const box = $('#left');
  if (!app.s.left) { box.innerHTML = strip(app, 'left', TABS.map(([id, g, k, e]) => [`tab3-${id}`, g, L(k, e)])); return; }
  const now = app.s.leftNow3;
  // The tools stay as they are until their list changes.
  const key = now === 'tools' ? JSON.stringify([lang(), m.sketch !== null, app.s.shut, Object.keys(m.commands ?? {}).length]) : '';
  if (key && box.dataset.tab === '3tools' && box.dataset.key === key && $('#tools', box)) { m.marks(); return; }
  const was = box.dataset.tab === `3${now}` ? $('.scroll', box)?.scrollTop ?? 0 : 0;
  box.dataset.tab = `3${now}`;
  box.dataset.key = key;
  box.innerHTML = `<header class="tabs">${tabs(TABS, now, 'tab3')}<span class="grow"></span>${fold(app, 'left')}</header>${m.state ? { tools: () => m.toolbox(), tree, values, parts }[now](m) : '<div class="scroll"></div>'}`;
  $('.scroll', box).scrollTop = was;
  if (now === 'tools') { if (app.filter.tools) m.seek($('#find-tool')); m.marks(); }
}
const eye = (name, on) => `<button type="button" class="state ${on ? '' : 'off'}" data-act="eye3-${esc(name)}" title="${on ? L('숨기기', 'Hide') : L('보이기', 'Show')}" aria-label="${on ? L('숨기기', 'Hide') : L('보이기', 'Show')}" aria-pressed="${on}">${icon(on ? 'eye' : 'minus')}</button>`;
function tree(m) {
  const s = m.state;
  const picked = new Set(m.picked.map((i) => i.body ?? '').filter(Boolean));
  const end = s.marker ?? s.features.length;
  const step = (f, i) => `<div class="step3 ${f.off || i >= end ? 'off' : ''} ${f.error ? 'bad' : f.warning ? 'warn' : ''} ${m.form?.editing === f.id || s.sketch === f.id ? 'on' : ''}" data-step3="${f.id}"><button type="button" data-act="change3-${f.id}" title="${esc([m.called(f.name), f.error && m.words(f.error), f.warning && m.words(f.warning), L('두 번 누르지 않아도 바로 고칩니다', 'Click to change it')].filter(Boolean).join('\n'))}">${icon(stepIcon(m, f))}<span>${esc(m.called(f.name))}</span></button>${f.error ? icon('info') : ''}</div>`;
  const here = `<div class="here3" title="${L('여기까지 계산됩니다. 단계의 오른쪽 단추 메뉴에서 옮깁니다.', 'The model is worked out up to here. Moved from the menu of a step.')}"><i></i></div>`;
  const body = (b) => `<div class="item ${picked.has(b.name) ? 'on' : ''}" data-body3="${esc(b.name)}"><button type="button" data-act="body3-${esc(b.name)}" title="${esc(m.called(b.name))}">${icon('cube')}<span>${esc(m.called(b.name))}</span></button>${eye(b.name, b.shown)}</div>`;
  const sketch = (k) => `<div class="item" data-step3="${k.id}"><button type="button" data-act="change3-${k.id}" title="${esc(m.called(k.name))}">${icon('tool:3:sketch.create')}<span>${esc(m.called(k.name))}</span></button><small>${k.free ? L(`자유 ${k.free}`, `${k.free} free`) : ''}</small>${eye(k.name, k.shown)}</div>`;
  const weld = (w) => `<div class="item ${w.problem ? 'bad' : ''} ${m.picked.some((i) => i.type === 'weld' && i.id === w.id) ? 'on' : ''}" data-weld3="${w.id}"><button type="button" data-act="weld3-${w.id}" title="${esc(w.problem ? m.words(w.problem) : w.name)}">${icon('tool:3:weld.create')}<span>${esc(w.name)}</span></button>${small(`unweld3-${w.id}`, 'trash', L('지우기', 'Delete'))}</div>`;
  return `<div class="panel-bar">${small('do3-sketch.create', 'tool:3:sketch.create', L('스케치 시작', 'Start a sketch'))}${small('roll3-end', 'next', L('끝까지 계산', 'Roll to the end'), { off: s.marker === null })}${small('do3-timeline.compute_all', 'sync', L('모두 다시 계산', 'Compute everything again'))}<i class="line"></i>${small('showall3', 'eye', L('모두 보이기', 'Show everything'))}${small('to2', 'to2', L('2D 도면으로 변환', 'Convert to a 2D drawing'), { off: !s.bodies.length })}</div><div class="scroll">${head('recent', L('만든 순서', 'Steps'), `<small>${s.features.length}</small>`)}${s.features.map((f, i) => (i === end ? here : '') + step(f, i)).join('') || nothing(L('아직 아무것도 없습니다. 위의 ‘스케치 시작’이나 기본 도형으로 시작하세요.', 'Nothing yet. Start a sketch above, or begin with a basic shape.'))}${end >= s.features.length && s.features.length ? here : ''}${head('cube', L('바디', 'Bodies'), `<small>${s.bodies.length}</small>`)}${s.bodies.map(body).join('') || nothing(L('바디가 없습니다.', 'No bodies.'))}${s.sketches.length ? head('draft', L('스케치', 'Sketches'), `<small>${s.sketches.length}</small>`) + s.sketches.map(sketch).join('') : ''}${s.welds?.length ? head('tool:3:weld.create', L('용접', 'Welds'), `<small>${s.welds.length}</small>`) + s.welds.map(weld).join('') : ''}</div>`;
}
function values(m) {
  const all = m.state.params;
  const own = all.filter((p) => !p.model);
  const row = (p) => `<div class="value-row" data-param3="${esc(p.name)}"><b title="${esc(p.comment || p.name)}">${esc(p.name)}</b>${amount(`data-value3="${esc(p.name)}" aria-label="${esc(p.name)}"`, p.expr, p.unit)}${p.model ? '<span></span>' : small(`unparam3-${p.name}`, 'trash', L('지우기', 'Delete'))}</div>`;
  return `<div class="panel-bar">${small('param3', 'plus', L('매개변수 추가', 'Add a parameter'))}</div><div class="scroll">${head('formula', L('내 매개변수', 'My parameters'), `<small>${own.length}</small>`)}${own.map(row).join('') || nothing(L('이름 붙인 값을 만들면 치수와 명령에서 식으로 쓸 수 있습니다. 예: 너비/2', 'A value with a name can be used in dimensions and commands: width/2'))}${head('ruler', L('모델의 치수', 'Dimensions of the model'), `<small>${all.length - own.length}</small>`)}${all.filter((p) => p.model).map(row).join('') || nothing(L('치수를 넣거나 형상을 만들면 여기에 나옵니다.', 'Dimensions and features put their values here.'))}</div>`;
}
function parts(m) {
  const t = m.tree;
  if (!t) { refreshTree(m); return `<div class="scroll">${nothing(L('읽는 중…', 'Reading…'))}</div>`; }
  const row = (c, o, deep) => `<div class="item ${t.active === c.id ? 'on' : ''}" style="padding-left:${deep * 14}px" data-part3="${o?.id ?? ''}" data-comp3="${c.id}"><button type="button" data-act="part3-${c.id}" title="${esc(L('눌러서 이 부품 안에서 작업하기', 'Click to work inside this part'))}">${icon(c.parent === null ? 'home' : 'box')}<span>${esc(o?.name ?? m.title())}</span></button>${o?.grounded ? icon('lock') : ''}<small>${c.bodies.length || ''}</small></div>${c.children.map((k) => row(t.components.find((x) => x.id === k.component), k, deep + 1)).join('')}`;
  const top = t.components.find((c) => c.parent === null);
  const joints = m.joints ?? [];
  return `<div class="panel-bar">${small('do3-component.create', 'tool:3:component.create', L('새 부품', 'New component'))}${small('do3-joint.create', 'tool:3:joint.create', L('관절', 'Joint'))}${small('do3-assembly.constraint.create', 'tool:3:assembly.constraint.create', L('조립 구속', 'Constrain'))}</div><div class="scroll">${head('box', L('부품', 'Components'), `<small>${t.components.length - 1}</small>`)}${row(top, null, 0)}${head('tool:3:joint.create', L('관절', 'Joints'), `<small>${joints.length}</small>`)}${joints.map((j) => `<div class="item" data-joint3="${j.id}"><button type="button" data-act="joint3-${j.id}" title="${esc(L('눌러서 움직이기', 'Click to move it'))}">${icon('tool:3:joint.drive')}<span>${esc(m.called(j.name))}</span></button><small>${esc((j.values ?? []).map((v) => `${n(v.value, 1)}${v.unit === 'deg' ? '°' : ''}`).join(' '))}</small></div>`).join('') || nothing(L('관절로 부품을 잇고 움직입니다.', 'Joints tie parts together and let them move.'))}</div>`;
}
async function refreshTree(m) {
  const d = m.now;
  if (!d || m.asking) return;
  m.asking = true;
  try {
    const run = async (id) => (await d.engine.ask('run', { id, params: {} })).result;
    m.tree = await run('component.list');
    m.joints = (await run('joint.list')).joints ?? [];
  } catch (e) { m.tree = { active: 0, components: [{ id: 0, name: '', parent: null, bodies: [], children: [] }] }; m.app.tell(m.words(e), 'bad'); } finally { m.asking = false; }
  if (d === m.now && m.app.s.leftNow3 === 'parts' && m.app.view === 'model') left(m);
}

// ───────────── right

export function right(m) {
  const { app } = m;
  const box = $('#right');
  const f = m.form;
  const [title, g] = [L('속성', 'Properties'), 'options'];
  if (!app.s.right) { box.innerHTML = strip(app, 'right', [['panel-right', g, title]]); return; }
  const was = $('.scroll', box)?.scrollTop ?? 0;
  const focus = document.activeElement?.dataset?.f3;
  box.innerHTML = `<header class="tabs"><b>${icon(g)}<span>${title}</span></b><span class="grow"></span>${!f && m.picked.length ? small('select-none', 'close', L('선택 풀기', 'Select nothing')) : ''}${fold(app, 'right')}</header><div class="scroll"><div id="ask"></div>${!m.state ? '' : f ? f.html() : m.picked.length ? picked(m) : m.sketch !== null ? sketching(m) : whole(m)}</div>${f ? f.foot() : '<footer class="ends3" id="ends" hidden></footer>'}`;
  $('.scroll', box).scrollTop = was;
  m.prompt();
  if (f) { f.fault(f.error); f.buttons(); if (focus) $(`[data-f3="${focus}"]`, box)?.focus({ preventScroll: true }); }
}
/** A cut through the model and the ways to look at its faces. */
function looks(m) {
  const c = m.section;
  const a = m.analysis;
  return `${c ? `${head('tool:3:inspect.section', L('자른 면', 'Section'), small('unsection3', 'close', L('끄기', 'Turn off')))}<div class="field">${icon('plan')}<span>${L('방향', 'Across')}</span><select data-section3="axis">${['X', 'Y', 'Z'].map((x) => `<option ${c.axis === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div><div class="field">${icon('length')}<span>${L('자리', 'At')}</span><input type="range" data-section3="at" min="${c.low}" max="${c.high}" step="${(c.high - c.low) / 200 || 1}" value="${c.at}"></div><div class="field">${icon('swap')}<span>${L('반대쪽', 'Other side')}</span><input type="checkbox" class="switch" data-section3="flip" ${c.flip ? 'checked' : ''}></div>` : ''}${a ? `${head(`tool:3:${a.id}`, esc(m.name(a.id)), small('unlook3', 'close', L('끄기', 'Turn off')))}${a.about ? `<p class="about3">${esc(a.about)}</p>` : ''}` : ''}`;
}
function whole(m) {
  const s = m.state;
  const f = m.facts;
  if (!f && s.bodies.length) measure(m);
  const box = f?.bodies.length && f.bodies.reduce(([a, b], x) => [a.map((v, i) => Math.min(v, x.bbox.min[i])), b.map((v, i) => Math.max(v, x.bbox.max[i]))], [[1e99, 1e99, 1e99], [-1e99, -1e99, -1e99]]);
  return `${looks(m)}${head('ruler', L('모두 합쳐', 'All together'))}${f?.bodies.length ? `${fact('width', L('크기', 'Size'), sub(box[1], box[0]).map((v) => n(v, 2)).join(' × '))}${fact('cube', L('부피', 'Volume'), `${n(f.total.volume_mm3 ?? 0, 1)} mm³`)}${fact('area', L('겉넓이', 'Area'), `${n(f.total.area_mm2, 1)} mm²`)}${fact('weight', L('무게', 'Mass'), `${n(f.total.mass_g ?? 0, 2)} g`)}` : nothing(s.bodies.length ? L('재는 중…', 'Measuring…') : L('바디가 생기면 크기·부피·무게가 나옵니다.', 'Size, volume and mass appear once there is a body.'))}${head('number', L('내용', 'Contents'))}${fact('recent', L('단계', 'Steps'), String(s.features.length))}${fact('cube', L('바디', 'Bodies'), String(s.bodies.length))}${fact('draft', L('스케치', 'Sketches'), String(s.sketches.length))}${fact('formula', L('매개변수', 'Parameters'), String(s.params.length))}<div class="stack">${button('to2', 'to2', L('2D 도면으로 변환', 'Convert to 2D'), { off: !s.bodies.length })}${button('menu-export3', 'export', L('다른 형식으로 내보내기…', 'Export to another format…'), { off: !s.bodies.length })}</div>`;
}
/** Sizes and weights, asked once at a time: whoever asks meanwhile waits for the same answer. */
function measure(m) { const d = m.now; return (d.measuring ??= weigh(m).finally(() => { d.measuring = null; })); }
async function weigh(m) {
  const d = m.now;
  try { const { result } = await d.engine.ask('run', { id: 'inspect.measure', params: {} }); if (d === m.now) { m.facts = result; if (!m.form && !m.picked.length && m.sketch === null && m.app.view === 'model') right(m); } } catch { if (d === m.now) m.facts = { bodies: [], total: {} }; }
}
function picked(m) {
  const [i] = m.picked;
  const many = m.picked.length > 1;
  const body = i.body && m.facts?.bodies.find((b) => b.name === i.body);
  if (i.body && !m.facts) measure(m).then(() => m.facts && m.picked.length && right(m));
  let out = '';
  const own = many ? null : about(m, i);
  if (many) {
    const kinds = {};
    for (const x of m.picked) kinds[x.type] = (kinds[x.type] ?? 0) + 1;
    out = Object.entries(kinds).map(([k, c]) => fact('check', F.kindOf(k), String(c))).join('');
    if (m.picked.length === 2) out += `<div class="stack">${button('gap3', 'tool:3:inspect.measure', L('둘 사이 재기', 'Measure between them'))}</div>`;
  } else {
    if (i.type === 'edge') { const p = m.view.points(i); let l = 0; for (let k = 1; k < p.length; k++) l += len(sub(p[k], p[k - 1])); out += fact('length', L('길이', 'Length'), `${n(l)} mm`) + (i.dir ? fact('swap', L('방향', 'Direction'), i.dir.map((v) => n(v, 2)).join(', ')) : fact('radius', L('모양', 'Shape'), L('굽은 모서리', 'Curved'))); }
    if (i.type === 'face') { if (i.normal) out += fact('swap', L('바라보는 쪽', 'Faces'), i.normal.map((v) => n(v, 2)).join(', ')); if (i.point) out += fact('snapend', L('누른 자리', 'Touched at'), i.point.map((v) => n(v, 2)).join(', ')); }
    if (i.type === 'curve') { const c = m.now.info?.curves.find((x) => x.id === i.id); if (c) out += curve(m, c); }
    if (i.type === 'point') out += i.uv.map((v, k) => put(k ? 'tool:dim_v' : 'tool:dim_h', `${L('자리', 'Position')} ${'XY'[k]}`, m.sketch === null ? amount('readonly', n(v), 'mm') : amount(`data-own3="at${k}"`, n(v), 'mm'))).join('');
    if (i.type === 'profile') { const p = m.now.scene.sketches.find((k) => k.id === i.sketch)?.profiles[i.index]; if (p) out += fact('area', L('넓이', 'Area'), `${n(p.area, 2)} mm²`); }
  }
  const acts = { face: ['sketch.create', 'solid.extrude', 'solid.press_pull', 'solid.shell', 'solid.draft', 'solid.hole', 'face.delete'], edge: ['solid.fillet', 'solid.chamfer', 'construct.axis.edge'], profile: ['solid.extrude', 'solid.revolve', 'solid.sweep', 'solid.loft'], plane: ['sketch.create', 'construct.plane.offset', 'solid.mirror'], axis: ['solid.revolve', 'solid.pattern.circular', 'construct.plane.at_angle'], curve: m.sketch === null ? ['solid.sweep', 'solid.rib', 'surface.extrude'] : ['sketch.dimension', 'sketch.offset', 'sketch.mirror', 'sketch.construction', 'sketch.constraint.parallel', 'sketch.constraint.equal'], point: ['sketch.dimension', 'sketch.constraint.coincident', 'sketch.fillet'] }[i.type] ?? [];
  return `${head('select', many ? L(`${m.picked.length}개 선택`, `${m.picked.length} selected`) : esc(m.nice(F.sayItem(i))))}${out}${own ? owned(m, i, own) : ''}${body ? `${head('ruler', L('잰 값', 'Measured'))}${fact('width', L('크기', 'Size'), sub(body.bbox.max, body.bbox.min).map((v) => n(v, 2)).join(' × '))}${body.volume_mm3 ? fact('cube', L('부피', 'Volume'), `${n(body.volume_mm3, 1)} mm³`) + fact('weight', L('무게', 'Mass'), `${n(body.mass_g, 2)} g`) : ''}` : ''}${acts.length ? head('options', L('이것으로 하기', 'Do with it')) : ''}<div class="toolgrid">${acts.map((id) => m.tile(id)).join('')}</div>`;
}
const put = (g, words, inside) => `<label class="field">${icon(g)}<span title="${esc(words)}">${esc(words)}</span>${inside}</label>`;
/** What can be changed of the thing that was picked: asked once, shown when it is there. */
function about(m, i) {
  const d = m.now;
  const feature = i.body ? m.state.bodies.find((b) => b.name === i.body)?.feature : i.type === 'curve' || i.type === 'point' || i.type === 'profile' ? (m.sketch === null ? i.sketch : null) : m.state.features.find((f) => f.name === i.name)?.id;
  if (feature == null) return null;
  const key = `${feature} ${i.body ?? ''}`;
  if (d.about?.key === key) return d.about.at ? d.about : null;
  d.about = { key };
  const mine = d.about;
  const run = (id, params) => d.engine.ask('run', { id, params }).then(({ result }) => result, () => ({}));
  Promise.all([run('timeline.inspect', { feature }), i.body ? run('appearance.list', { body: i.body }) : {}, i.body && !m.materials ? m.lists() : null]).then(([f, look]) => {
    if (d.about !== mine) return;
    Object.assign(mine, { at: true, feature, inputs: f.inputs ?? [], look: look.look ?? look.bodies?.[i.body] ?? null });
    if (d === m.now && !m.form && m.picked.length) right(m);
  });
  return null;
}
function owned(m, i, o) {
  const f = m.feature(o.feature);
  const stuff = m.facts?.bodies.find((b) => b.name === i.body)?.material;
  const list = [...new Set([...(stuff ? [stuff] : []), ...(m.materials ?? [])])];
  return `${i.body ? `${head('cube', L('바디', 'Body'))}${put('name', L('이름', 'Name'), `<input data-own3="name" value="${esc(m.called(i.body))}" spellcheck="false">`)}${put('colour', L('색', 'Colour'), `<input type="color" data-own3="color" value="${esc(o.look?.color ?? '#9aa7b8')}">`)}${put('wave', L('불투명도', 'Opacity'), `<input type="number" data-own3="opacity" min="0" max="100" data-by="10" data-unit="%" value="${Math.round((o.look?.opacity ?? 1) * 100)}">`)}${put('unit', L('재질', 'Material'), `<select data-own3="material">${list.map((x) => `<option value="${esc(x)}" ${x === stuff ? 'selected' : ''}>${esc(F.stuff(x))}</option>`).join('')}</select>`)}${put('finish3', L('마감', 'Finish'), `<select data-own3="finish" title="${L('렌더링에서 표면이 빛나는 모습', 'How the surface shines when it is rendered')}"><option value="">${L('재질대로', 'As the material')}</option>${FINISHES.map(([k, , ko, en]) => `<option value="${k}" ${finishOf(o.look?.pbr) === k ? 'selected' : ''}>${L(ko, en)}</option>`).join('')}</select>`)}` : ''}${f && o.inputs.length ? `${head(stepIcon(m, f), esc(m.called(f.name)), small(`change3-${f.id}`, 'pen', L('단계 고치기', 'Change the step')))}${o.inputs.map((x) => put(/angle|taper|deg/i.test(`${x.label} ${x.unit}`) ? 'angle' : /radius|diameter/i.test(x.label) ? 'radius' : 'length', m.words(x.label), amount(`data-value3="${esc(x.param)}"`, x.expression, x.unit))).join('')}` : ''}`;
}
/** A property of what was picked is changed. */
async function change3(m, what, t) {
  const [i] = m.picked;
  if (!i) return;
  const bodies = [i.body];
  m.hold(what === 'name' ? t.value.trim() || undefined : undefined);
  if (what === 'name') { const v = t.value.trim(); if (v && v !== m.called(i.body)) await m.act('body.rename', { body: i.body, name: v }, true); else { m.held = null; right(m); } }
  if (what === 'color' || what === 'opacity' || what === 'finish') {
    // The engine keeps a finish for what is not see-through; a chosen finish makes it solid again.
    const opacity = what === 'finish' && t.value ? 1 : Math.min(100, Math.max(0, Number($('[data-own3=opacity]').value))) / 100;
    const pbr = opacity === 1 ? pbrOf($('[data-own3=finish]').value) : null;
    await m.act('appearance.assign', { bodies, color: $('[data-own3=color]').value, opacity, ...(pbr ? { pbr } : {}) }, true);
  }
  if (what === 'material') await m.act('material.assign', { bodies, material: t.value }, true);
  if (what === 'helper') await m.act('sketch.construction', { curves: [i.id], value: t.checked }, true);
  if (what === 'at0' || what === 'at1') { const to = [...i.uv]; to[Number(what[2])] = Number(t.value); if (to.every(Number.isFinite)) await m.act('sketch.move_point', { point: i.id, to }, true); }
}
const curve = (m, c) => `${c.start_at && c.end_at && c.type === 'line' ? fact('length', L('길이', 'Length'), `${n(Math.hypot(c.end_at[0] - c.start_at[0], c.end_at[1] - c.start_at[1]))} mm`) : ''}${c.radius ? fact('radius', L('반지름', 'Radius'), `${n(c.radius)} mm`) : ''}${c.center_at ? fact('snapcenter', L('중심', 'Centre'), c.center_at.map((v) => n(v)).join(', ')) : ''}${m.sketch !== null ? put('construction', L('보조선', 'Helper'), `<input type="checkbox" data-own3="helper" ${c.construction ? 'checked' : ''}>`) : fact('construction', L('보조선', 'Helper'), c.construction ? L('예', 'Yes') : L('아니오', 'No'))}${sizes(m, c)}${fact('lock', L('다 정해짐', 'Fully defined'), c.fully_constrained ? L('예', 'Yes') : L('아니오', 'No'))}`;
/** The dimensions that hold a curve. */
const sizes = (m, c) => (m.now.info?.constraints ?? []).filter((k) => k.param && [k.l, k.a, k.b, k.c].some((x) => x !== undefined && m.now.info.curves[x]?.id === c.id)).map((k) => put('ruler', k.param, dimension(k))).join('');
function sketching(m) {
  const i = m.now.info;
  if (!i) return '';
  const dims = i.constraints.filter((c) => c.param || c.driven);
  const rules = i.constraints.filter((c) => !c.param && !c.driven);
  return `${head('draft', esc(m.called(i.name)))}${fact('lock', L('남은 자유도', 'Freedom left'), i.dof ? String(i.dof) : L('없음 (다 정해짐)', 'None: fully defined'))}${fact('area', L('닫힌 윤곽', 'Closed profiles'), String(i.profiles.length))}${fact('spot', L('곡선', 'Curves'), String(i.curves.length))}${head('ruler', L('치수', 'Dimensions'), `<small>${dims.length}</small>`)}${dims.map((c) => `<div class="value-row"><b>${esc(c.param ?? c.driven_param ?? '')}</b>${dimension(c)}${small(`unrule3-${c.id}`, 'trash', L('지우기', 'Delete'))}</div>`).join('') || nothing(L('왼쪽 ‘구속’의 치수 도구로 크기를 정하세요.', 'Give sizes with the Dimension tool under Constraints.'))}${head('lock', L('구속', 'Constraints'), `<small>${rules.length}</small>`)}${rules.map((c) => `<div class="item" data-rule3-row="${esc(c.id)}"><button type="button" data-act="rule3-${esc(c.id)}">${icon(ruleIcon(c))}<span>${esc(ruleName(c))}</span></button>${small(`unrule3-${c.id}`, 'trash', L('지우기', 'Delete'))}</div>`).join('')}`;
}

// ───────────── over the view

const RULES = { horizontal: 'horizontal', horizontal_points: 'horizontal', vertical: 'vertical', vertical_points: 'vertical', parallel: 'parallel', perpendicular: 'perpendicular', collinear: 'collinear', tangent: 'tangent', equal: 'equal', concentric: 'concentric', midpoint: 'midpoint', symmetric: 'symmetry', symmetric_lines: 'symmetry', fix: 'fix', coincident: 'coincident', point_on_curve: 'coincident', point_along: 'coincident', smooth: 'curvature', pattern_point: 'equal', pattern_radius: 'equal' };
export const ruleIcon = (c) => `tool:3:sketch.constraint.${RULES[c.type] ?? 'coincident'}`;
export const ruleName = (c) => { const w = { horizontal: ['수평', 'Horizontal'], vertical: ['수직', 'Vertical'], parallel: ['평행', 'Parallel'], perpendicular: ['직각', 'Perpendicular'], collinear: ['한 줄로', 'Collinear'], tangent: ['접함', 'Tangent'], equal: ['같게', 'Equal'], concentric: ['같은 중심', 'Concentric'], midpoint: ['중간점', 'Midpoint'], symmetry: ['대칭', 'Symmetric'], fix: ['고정', 'Fixed'], coincident: ['일치', 'Coincident'], curvature: ['매끈하게', 'Smooth'] }[RULES[c.type]]; return w ? L(...w) : c.name; };
/** Where the constraints stand: [{ c, at, dim }]. Those that only join ends are left out. */
export function labels(m) {
  const i = m.now.info;
  const out = [];
  const mid = (c) => { if (!c) return null; if (c.type === 'line') return c.start_at.map((v, k) => (v + c.end_at[k]) / 2); if (c.center_at) { const a = c.start_at && c.end_at ? c.start_at.map((v, k) => (v + c.end_at[k]) / 2 - c.center_at[k]) : [1, 1]; const l = Math.hypot(...a) || 1; return c.center_at.map((v, k) => v + (a[k] / l) * c.radius); } return c.start_at ?? null; };
  const places = new Map((m.now.dims ?? []).map((d) => [d.id, d.at]));
  for (const c of i.constraints) {
    if (c.param || c.driven || c.value !== undefined) { const at = places.get(c.id); if (at) out.push({ c, at: Array.isArray(at) ? at : [at.x, at.y], dim: says(c) }); continue; }
    if (!m.app.s.rules3 || c.type === 'coincident' || c.type.startsWith('pattern')) continue;
    const at = c.p !== undefined ? i.points[c.p]?.at : mid(i.curves[c.l ?? c.a ?? c.c]);
    if (at) out.push({ c, at });
    if (['parallel', 'perpendicular', 'equal', 'collinear'].includes(c.type)) { const b = mid(i.curves[c.b]); if (b) out.push({ c, at: b }); }
  }
  return out;
}
const says = (c) => { const turn = /angle|sweep/.test(c.type); const v = turn ? (c.value * 180) / Math.PI : c.value; const t = `${c.type === 'diameter' ? '⌀' : c.type === 'radius' ? 'R' : ''}${n(v, 2)}${turn ? '°' : ''}`; const own = c.expression && !/^[\d.]+( ?(mm|deg|°))?$/.test(c.expression); return c.driven ? `(${t})` : own ? `ƒ ${t}` : t; };

// ───────────── commands of the page's own

const shine = (id, mode, ko, en, more = () => ({})) => (m) => { const now = m.analysis?.id === id; m.analysis = now ? null : { id, about: L(ko, en) }; Object.assign(m.view.look, { mode: now ? 0 : mode, ...more(m) }); m.view.draw(); m.right(); };
export const OWN = {
  'inspect.section'(m) { m.section = m.section ? null : { axis: 'X', flip: false }; cut(m, true); m.right(); },
  /** The steps one after another, as they were made. */
  async 'timeline.play'(m) {
    const d = m.now;
    const { marker } = m.state;
    for (const f of d.state.features) { if (m.now !== d || m.app.view !== 'model') return; if (!(await m.act('timeline.roll_to', { feature: f.id }, true))) break; await new Promise((r) => setTimeout(r, 350)); }
    if (m.now === d) await m.act('timeline.roll_to', marker == null ? {} : { feature: d.state.features[marker - 1]?.id }, true);
  },
  'inspect.zebra': shine('inspect.zebra', 1, '줄무늬가 끊기지 않고 이어지면 면이 매끈하게 이어진 것입니다.', 'Stripes that run on without a break show that the faces join smoothly.'),
  'inspect.draft': shine('inspect.draft', 2, '위로 뺄 때: 초록은 빠지는 면, 빨강은 걸리는 면, 노랑은 똑바로 선 면입니다.', 'Pulled upwards: green comes free, red is caught, yellow stands upright.'),
  'inspect.environment_map': shine('inspect.environment_map', 3, '주위가 비치는 모습으로 면의 고르기를 봅니다.', 'Reflections of the surroundings show how even the faces are.'),
  'inspect.curvature_map': shine('inspect.curvature_map', 4, '파랑은 평평한 곳, 빨강은 많이 굽은 곳입니다.', 'Blue is flat, red bends sharply.'),
  'inspect.accessibility': shine('inspect.accessibility', 5, '위에서 공구가 닿지 않는 면이 빨갛게 보입니다.', 'Faces that a tool from above cannot reach are red.'),
  async 'inspect.minimum_radius'(m) { const r = await ask(m, 'inspect.minimum_radius', picks(m)); if (r) tell(m, r.min_radius ? L(`가장 작은 반지름은 ${n(r.min_radius)} mm 입니다.`, `The smallest radius is ${n(r.min_radius)} mm.`) : L('굽은 면이 없습니다.', 'Nothing is curved.')); },
  async 'inspect.curvature_comb'(m) { if (m.combs) { m.combs = false; m.view.notes('combs', null); return; } const p = picks(m); if (!Object.keys(p).length) { say(L('먼저 모서리나 면을 고르세요.', 'First choose edges or faces.'), true); return; } const r = await ask(m, 'inspect.curvature_comb', p); if (r) { m.combs = true; m.view.notes('combs', r.combs.flatMap((c) => [c.envelope, ...c.teeth])); tell(m, L('곡률 빗을 켰습니다. 다시 누르면 꺼집니다.', 'Combs are on. The same button turns them off.')); } },
  async 'inspect.isocurve'(m) { if (m.isos) { m.isos = false; m.view.notes('isos', null); return; } const p = picks(m); if (!p.faces) { say(L('먼저 면을 고르세요.', 'First choose faces.'), true); return; } const r = await ask(m, 'inspect.isocurve', { faces: p.faces }); if (r) { m.isos = true; m.view.notes('isos', r.curves); } },
  async 'inspect.continuity'(m) { const p = picks(m); const r = await ask(m, 'inspect.continuity', p.edges ? { edges: p.edges } : {}); if (!r) return; const all = r.bodies.flatMap((b) => b.edges); const kinds = {}; for (const e of all) { const k = e.order.toUpperCase(); kinds[k] = (kinds[k] ?? 0) + 1; } tell(m, `${L('모서리', 'Edges')}: ${all.length} — ${Object.entries(kinds).map(([k, c]) => `${k} × ${c}`).join(', ')}`); },
  async 'inspect.interference'(m) { const r = await ask(m, 'inspect.interference', {}); if (r) tell(m, r.checked < 2 && !r.interferences.length && /nothing was checked/.test(r.note ?? '') ? L('견줄 바디가 둘 이상 있어야 합니다.', 'Two bodies or more are needed.') : r.interferences.length ? r.interferences.map((x) => L(`겹침: ${m.called(x.a ?? x.bodies?.[0])} · ${m.called(x.b ?? x.bodies?.[1])} — ${n(x.volume_mm3 ?? x.volume, 2)} mm³`, `Overlap: ${x.a ?? x.bodies?.[0]} · ${x.b ?? x.bodies?.[1]} — ${n(x.volume_mm3 ?? x.volume, 2)} mm³`)).join('\n') : L('겹치는 바디가 없습니다.', 'No bodies overlap.')); },
  async 'inspect.center_of_mass'(m) { const r = await ask(m, 'inspect.center_of_mass', {}); if (r?.center) { m.view.notes('mass', cross3(r.center, m.view.cam.far * 0.04)); tell(m, L(`무게중심: ${r.center.map((v) => n(v)).join(', ')}`, `Centre of mass: ${r.center.map((v) => n(v)).join(', ')}`)); } },
  async 'inspect.measure'(m) { if (m.picked.length === 2) { await run(m, 'gap3'); return; } const r = await ask(m, 'inspect.measure', {}); if (r) tell(m, r.bodies.map((b) => `${m.called(b.name)}: ${sub(b.bbox.max, b.bbox.min).map((v) => n(v, 2)).join(' × ')} mm, ${n(b.volume_mm3 ?? 0, 1)} mm³, ${n(b.mass_g ?? 0, 2)} g`).join('\n') || L('잴 바디가 없습니다.', 'There is no body to measure.')); },
  async 'inspect.colored_components'(m) { m.view.look.mixed = !m.view.look.mixed; m.view.show(m.now.scene); m.view.choose(m.picked); },
  async 'assembly.bom'(m) { await bom(m); },
  async 'file.save_mesh'(m) { await m.export('stl'); },
  async 'drawing.create'(m) { await m.app.run('to2'); },
};
const cross3 = (c, r) => [0, 1, 2].map((k) => [c.map((v, i) => v - (i === k ? r : 0)), c.map((v, i) => v + (i === k ? r : 0))]);
const ask = async (m, id, params) => { try { return (await m.engine.ask('run', { id, params })).result; } catch (e) { m.fail(e); return null; } };
const tell = (m, t) => { m.app.tell(`${t}`); say(t); };
function picks(m) { const out = {}; for (const [k, t] of [['edges', 'edge'], ['faces', 'face']]) { const l = m.picked.filter((i) => i.type === t); if (l.length) out[k] = l.map((i) => i.point); } return out; }
/** Moves the cut: from one end of the model to the other. */
function cut(m, fresh = false) {
  const c = m.section;
  if (!c) { m.view.cut = [0, 0, 0, 1]; m.view.draw(); return; }
  const k = 'XYZ'.indexOf(c.axis);
  const [a, b] = m.view.box ?? [[-10, -10, -10], [10, 10, 10]];
  [c.low, c.high] = [a[k], b[k]];
  if (fresh) c.at = (a[k] + b[k]) / 2;
  const way = c.flip ? 1 : -1;
  m.view.cut = [0, 1, 2].map((i) => (i === k ? way : 0)).concat(-way * c.at);
  m.view.draw();
}
/** Words after a command that answers with more than a shape. */
export function told(m, id, r) {
  if (id === 'motion.trace' && r.points) { m.view.notes('trace', [r.points], [0.86, 0.1, 0.55]); m.app.tell(L(`점이 지나간 길을 그렸습니다. 길이 ${n(r.points.slice(1).reduce((s, p, i) => s + Math.hypot(...p.map((v, k) => v - r.points[i][k])), 0), 2)} mm`, `The way of the point is drawn, ${n(r.points.slice(1).reduce((s, p, i) => s + Math.hypot(...p.map((v, k) => v - r.points[i][k])), 0), 2)} mm long`)); }
  // What moves is shown at once, on the bar for playing.
  const shown = id === 'motion.study' ? r.study : id === 'explode.create' ? `view${r.view}` : null;
  if (shown) { m.now.study = shown; m.now.frames = null; m.player.start(); }
  if (/^(config|contact|weld)/.test(id) && r.name) m.app.tell(r.name); m.tree = null; if (m.app.s.leftNow3 === 'parts') left(m); }

async function bom(m) {
  const r = await ask(m, 'assembly.bom', {});
  if (!r) return;
  const rows = r.rows ?? r.items ?? [];
  const list = rows.map((x) => [x.item ?? '', x.name ?? x.component_name ?? '', x.part_number ?? '', x.quantity ?? x.count ?? 1, x.material ?? '']);
  const { dialog } = await import('../ui.js');
  const heads = [L('번호', 'Item'), L('이름', 'Name'), L('품번', 'Part number'), L('개수', 'Quantity'), L('재질', 'Material')];
  const b = await dialog({ id: 'bom', icon: 'table', title: L('부품표', 'Parts list'), width: 720, buttons: [['csv', 'export', L('CSV 로 저장', 'Save as CSV')], ['ok', 'check', L('확인', 'OK'), true]], body: list.length ? `<table class="edit"><thead><tr>${heads.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${list.map((x) => `<tr>${x.map((v) => `<td>${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table>` : `<p class="empty">${L('부품이 없습니다. ‘새 부품’으로 만드세요.', 'No components yet. Make one with New component.')}</p>` });
  if (b === 'csv') m.app.save(m.app.file('csv', m.title()), `\ufeff${[heads, ...list].map((x) => x.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n')}`, 'text/csv');
}

// ───────────── drawing sheets and print

/** The sheet of the model, made when there is none: { id, sheet }. */
async function ready(m) {
  let { drawings } = await ask(m, 'drawing.list', {}) ?? { drawings: [] };
  if (!drawings.length) { if (!(await m.act('drawing.create', { standard_views: true, language: lang(), projection: 'third', omit_first_sheet_title_block: true }, true))) return null; ({ drawings } = await ask(m, 'drawing.list', {})); }
  const d = await ask(m, 'drawing.inspect', { drawing: drawings[0].id });
  return d?.sheets?.[0] ?? null;
}
async function written(m, kind) {
  const s = await ready(m);
  if (!s) return null;
  const path = `sheet.${kind}`;
  if (!(await ask(m, 'drawing.export', { path, format: kind, sheet: s.id }))) return null;
  const data = (await m.engine.bytes('get', { path })).slice();
  await m.engine.ask('forget', { path });
  return data;
}
/** The print window gets the view as it is, and the sheet. */
export async function print(m) {
  const { app, view } = m;
  view.pass(false);
  const picture = view.canvas.toDataURL('image/png');
  const [w, h] = [277, 190];
  const k = Math.min(w / view.w, h / view.h);
  const pages = [{ name: L('지금 보이는 모습', 'The view as it is'), svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}mm" height="${h}mm" viewBox="0 0 ${w} ${h}"><image href="${picture}" x="${(w - view.w * k) / 2}" y="${(h - view.h * k) / 2}" width="${view.w * k}" height="${view.h * k}"/></svg>` }];
  if (m.state.bodies.length) { const d = await written(m, 'svg').catch(() => null); if (d) pages.push({ name: L('도면', 'Drawing sheet'), svg: new TextDecoder().decode(d), extra: true }); }
  localStorage.setItem('mydraftcad.print', JSON.stringify({ title: m.title(), pages, setup: { paper: 'A4', wide: 210, high: 297, turn: 'long', way: 'true', top: 10, right: 10, bottom: 10, left: 10 }, language: lang(), theme: app.s.theme }));
  app.window('print', `${L('인쇄', 'Print')} — ${m.title()}`, 'width=1240,height=860');
}

// ───────────── what the buttons beside the view do

export async function run(m, a, rest) {
  const s = m.state;
  switch (a) {
    case 'change3': await m.change(rest); return true;
    case 'eye3': { const on = [...s.bodies, ...s.sketches].find((x) => x.name === rest)?.shown; await m.act('browser.visibility', { items: [rest], visible: !on }, true); return true; }
    case 'showall3': await m.act('browser.show_all', {}, true); return true;
    case 'only3': await m.act('browser.visibility', { folder: 'bodies', visible: false }, true); await m.act('browser.visibility', { items: [rest], visible: true }, true); return true;
    case 'body3': if (m.form) { m.form.pick({ type: 'body', body: rest, name: rest }); return true; } m.picked = [{ type: 'body', body: rest, name: rest }]; m.view.choose(m.picked); m.right(); left(m); m.prompt(); return true;
    case 'roll3': await m.act('timeline.roll_to', rest === 'end' ? {} : { feature: Number(rest) }, true); return true;
    case 'off3': { const f = m.feature(rest); await m.act('timeline.suppress', { feature: f.id, suppressed: !f.off }, true); return true; }
    case 'earlier3': case 'later3': { const i = s.features.findIndex((f) => f.id === Number(rest)); await m.act('timeline.reorder', { feature: Number(rest), position: i + (a === 'later3' ? 1 : -1) }, true); return true; }
    case 'drop3': await m.act('timeline.delete', { features: [Number(rest)] }, true); return true;
    case 'weld3': { const b = m.now.scene.bodies.find((x) => x.weld === Number(rest)); m.picked = [{ type: 'weld', id: Number(rest), name: b?.name ?? m.state.welds.find((w) => w.id === Number(rest))?.name }]; m.view.choose(m.picked); m.right(); left(m); return true; }
    case 'unweld3': m.picked = []; await m.act('weld.delete', { id: Number(rest) }, true); return true;
    case 'name3': { const f = m.feature(rest); const v = await form({ id: 'rename', icon: 'name', title: L('이름 바꾸기', 'Rename'), fields: [{ k: 'name', label: L('이름', 'Name'), value: f.name }] }); if (v?.name && v.name !== f.name) await m.act('timeline.rename', { feature: f.id, name: v.name }, true); return true; }
    case 'bodyname3': { const v = await form({ id: 'rename', icon: 'name', title: L('이름 바꾸기', 'Rename'), fields: [{ k: 'name', label: L('이름', 'Name'), value: rest }] }); if (v?.name && v.name !== rest) await m.act('body.rename', { body: rest, name: v.name }, true); return true; }
    case 'remove3': await remove(m); return true;
    case 'rule3': return true;
    case 'unrule3': await m.act('sketch.delete', { entities: [rest] }, true); return true;
    case 'param3': { const v = await form({ id: 'param', icon: 'formula', title: L('매개변수 추가', 'Add a parameter'), fields: [{ k: 'name', label: L('이름', 'Name'), value: '' }, { k: 'expression', label: L('값이나 식', 'Value or formula'), value: '10' }, { k: 'comment', label: L('설명', 'Comment'), value: '' }] }); if (v?.name) await m.act('parameters.add', { name: v.name, expression: v.expression, comment: v.comment }, true); return true; }
    case 'unparam3': await m.act('parameters.delete', { name: rest }, true); return true;
    case 'part3': await m.act('component.activate', { component: Number(rest) }, true); m.tree = null; left(m); return true;
    case 'ground3': await m.act('occurrence.ground', { occurrence: Number(rest), grounded: !m.tree.components.some((c) => c.occurrences.some((o) => o.id === Number(rest) && o.grounded)) }, true); m.tree = null; left(m); return true;
    case 'joint3': { const j = m.joints.find((x) => x.id === Number(rest)); if (!j?.values?.length) return true; const v = await form({ id: 'joint', icon: 'tool:3:joint.drive', title: m.called(j.name), fields: j.values.map((x, i) => ({ k: String(i), label: `${x.name ?? ''} (${x.unit === 'deg' ? '°' : 'mm'})`, type: 'number', value: x.value })) }); if (v) { await m.act('joint.drive', { joint: j.id, values: Object.values(v) }, true); m.tree = null; left(m); } return true; }
    case 'gap3': { const at = m.picked.map((i) => m.sel(i)); const r = at.every(Boolean) ? await ask(m, 'inspect.measure', { items: at }) : null; if (r) { if (r.from) m.view.notes('gap', [[r.from, r.to]], [0.9, 0.3, 0.2]); tell(m, L(`거리 ${n(r.distance_mm)} mm${r.angle_deg != null ? `, 각도 ${n(r.angle_deg, 2)}°` : ''}`, `Distance ${n(r.distance_mm)} mm${r.angle_deg != null ? `, angle ${n(r.angle_deg, 2)}°` : ''}`)); } return true; }
    case 'unsection3': m.section = null; cut(m); m.right(); return true;
    case 'unlook3': m.analysis = null; m.view.look.mode = 0; m.view.draw(); m.right(); return true;
    case 'write3': await m.export(rest); return true;
    case 'insert3': { const f = await pickFile(KINDS.map((k) => `.${k}`).join(), 'base64'); if (!f) return true; await m.engine.ask('put', { path: f.name, data: f.data }); const mesh = /\.(stl|3mf|obj|ply|glb|gltf)$/i.test(f.name); await m.act(/\.sc$/i.test(f.name) ? 'component.insert_design' : mesh ? 'file.insert_mesh' : 'file.insert_step', { path: f.name }); return true; }
    case 'render3': await render(m); return true;
    case 'picture3': { m.view.pass(false); m.view.canvas.toBlob((b) => m.app.save(m.app.file('png', m.title()), b, 'image/png')); return true; }
    default: return false;
  }
}
async function remove(m) {
  if (m.sketch !== null) { const ids = m.picked.filter((i) => ['curve', 'point'].includes(i.type)).map((i) => i.id); if (ids.length) await m.act('sketch.delete', { entities: ids }, true); return; }
  const welds = m.picked.filter((i) => i.type === 'weld').map((i) => i.id);
  if (welds.length) { for (const id of new Set(welds)) await m.act('weld.delete', { id }, true); return; }
  const faces = m.picked.filter((i) => i.type === 'face');
  const bodies = m.picked.filter((i) => i.type === 'body').map((i) => i.body);
  if (bodies.length) await m.act('solid.remove', { bodies }); else if (faces.length) await m.act('face.delete', { faces: faces.map((i) => i.point) });
}
/** An entry that is typed into beside the view. */
export function changed(m, t) {
  const { value3, section3 } = t.dataset;
  if (value3 && m.picked.length) m.hold();
  if (value3) m.act('parameters.change', { changes: { [value3]: told3(t) } }, true);
  const own = t.dataset.own3;
  if (own) change3(m, own, t);
  if (section3 && m.section) { m.section[section3] = t.type === 'checkbox' ? t.checked : t.type === 'range' ? Number(t.value) : t.value; cut(m, section3 === 'axis'); if (section3 === 'axis') m.right(); }
}
export const slide = (m, t) => { if (t.dataset.section3 === 'at' && m.section) { m.section.at = Number(t.value); cut(m); } };

// ───────────── menus

const item = (m) => (act, g, ko, en, key = '', more = {}) => ({ icon: g, label: L(ko, en), key, run: () => m.app.run(act), ...more });
const T = (m) => (id, more = {}) => ({ icon: iconOf(id) ? `tool:3:${id}` : 'commandline', label: m.name(id), run: () => m.app.run(`do3-${id}`), ...more });
export function menuOf(m, i, e) {
  const at = { x: e.clientX, y: e.clientY };
  if (m.tool) { if (m.tool.ready) m.finish(); else m.back(); return; }
  if (m.form) { showMenu([{ icon: 'check', label: L('확인', 'OK'), key: 'Enter', disabled: m.form.missing().length > 0, run: () => m.finish() }, { icon: 'close', label: L('취소', 'Cancel'), key: 'Esc', run: () => m.stop() }], at); return; }
  const a = item(m);
  const t = T(m);
  if (i) { const r = m.view.canvas.getBoundingClientRect(); const key = JSON.stringify([i.type, i.body, i.index, i.id, i.sketch, i.name]); if (!m.picked.some((x) => JSON.stringify([x.type, x.body, x.index, x.id, x.sketch, x.name]) === key)) { m.picked = [m.touched(i, [e.clientX - r.left, e.clientY - r.top])]; m.view.choose(m.picked); m.right(); m.prompt(); left(m); } }
  const only = m.sketch !== null;
  if (!i) { showMenu(only ? [t('sketch.line'), t('sketch.rectangle.two_point'), t('sketch.circle.center'), t('sketch.arc.three_point'), t('sketch.dimension'), t('sketch.trim'), null, a('facing3', 'eye', '스케치 바로 보기', 'Look straight at the sketch', 'N'), a('zoom-fit', 'fit', '전체 보기', 'Show everything', 'F'), t('sketch.finish')] : [t('sketch.create'), t('solid.extrude'), t('solid.box'), t('solid.cylinder'), null, a('zoom-fit', 'fit', '전체 보기', 'Show everything', 'F'), a('turn3-home', 'viewhome', '입체로 보기', 'Isometric view', 'Home'), a('showall3', 'eye', '모두 보이기', 'Show everything there is'), null, a('to2', 'to2', '2D 도면으로 변환', 'Convert to a 2D drawing', '', { disabled: !m.state.bodies.length }), a('render3', 'render3', '제품 렌더링…', 'Product rendering…', '', { disabled: !m.state.bodies.length }), a('picture3', 'picturefile', '그림으로 저장…', 'Save as a picture…')], at); return; }
  const step = i.body && m.state.bodies.find((b) => b.name === i.body)?.feature;
  const body = i.body ? [null, ...(step ? [a(`change3-${step}`, 'pen', '이것을 만든 단계 고치기…', 'Change the step that made it…')] : []), t('appearance.assign'), t('solid.move'), a(`eye3-${i.body}`, 'minus', '바디 숨기기', 'Hide the body'), a(`only3-${i.body}`, 'eye', '이 바디만 보이기', 'Show only this body')] : [];
  const lists = {
    face: () => [t('sketch.create'), t('solid.extrude'), t('solid.press_pull'), t('solid.shell'), t('solid.draft'), t('solid.hole'), t('construct.plane.offset'), t('face.delete'), ...body],
    edge: () => [t('solid.fillet'), t('solid.chamfer'), t('construct.axis.edge'), t('construct.plane.along_path'), ...body],
    body: () => [t('solid.combine'), t('solid.mirror'), t('solid.pattern.rectangular'), t('solid.pattern.circular'), t('solid.scale'), ...body, a(`bodyname3-${i.body}`, 'name', '이름 바꾸기…', 'Rename…'), a('remove3', 'trash', '지우기', 'Delete', 'Del')],
    profile: () => [t('solid.extrude'), t('solid.revolve'), t('solid.sweep'), t('solid.loft'), null, a(`change3-${i.sketch}`, 'pen', '스케치 고치기', 'Change the sketch')],
    curve: () => (only ? [t('sketch.dimension'), t('sketch.constraint.horizontal_vertical'), t('sketch.constraint.parallel'), t('sketch.constraint.equal'), t('sketch.constraint.tangent'), null, t('sketch.construction'), t('sketch.offset'), t('sketch.mirror'), t('sketch.trim'), null, a('remove3', 'trash', '지우기', 'Delete', 'Del')] : [t('solid.sweep'), t('solid.rib'), t('surface.extrude'), null, a(`change3-${i.sketch}`, 'pen', '스케치 고치기', 'Change the sketch')]),
    point: () => [t('sketch.dimension'), t('sketch.constraint.coincident'), t('sketch.constraint.midpoint'), t('sketch.constraint.fix'), t('sketch.fillet'), t('sketch.chamfer.equal_distance'), null, a('remove3', 'trash', '지우기', 'Delete', 'Del')],
    weld: () => [t('weld.create'), null, a('remove3', 'trash', '지우기', 'Delete', 'Del')],
    plane: () => [t('sketch.create'), t('construct.plane.offset'), t('construct.plane.at_angle'), t('solid.mirror'), t('solid.split_body')],
    axis: () => [t('solid.revolve'), t('solid.pattern.circular'), t('construct.plane.at_angle')],
  };
  const list = (lists[i.type] ?? (() => [t('sketch.create')]))();
  // Extruding a face needs none of the sketch; an empty group leaves no line behind.
  showMenu(list.filter((x, k) => x || list[k + 1]), at);
}
/** Right-clicks beside the view. True when there was a menu for the place. */
export function menuBeside(m, e) {
  const at = { x: e.clientX, y: e.clientY };
  const a = item(m);
  const d = (sel) => e.target.closest(sel)?.dataset;
  const step = d('[data-step3]')?.step3;
  if (step) { const f = m.feature(step); const i = m.state.features.indexOf(f); showMenu([a(`change3-${step}`, 'pen', '고치기…', 'Change…'), a(`name3-${step}`, 'name', '이름 바꾸기…', 'Rename…'), a(`off3-${step}`, f.off ? 'eye' : 'minus', f.off ? '다시 켜기' : '잠시 끄기', f.off ? 'Turn on again' : 'Turn off for now'), null, a(`roll3-${step}`, 'recent', '여기까지만 계산', 'Roll back to here'), a('roll3-end', 'next', '끝까지 계산', 'Roll to the end', '', { disabled: m.state.marker === null }), a(`earlier3-${step}`, 'up', '한 단계 앞으로', 'One step earlier', '', { disabled: i < 1 }), a(`later3-${step}`, 'down', '한 단계 뒤로', 'One step later', '', { disabled: i >= m.state.features.length - 1 }), null, a(`drop3-${step}`, 'trash', '지우기', 'Delete')], at); return true; }
  const body = d('[data-body3]')?.body3;
  if (body) { const on = m.state.bodies.find((b) => b.name === body)?.shown; showMenu([a(`body3-${body}`, 'select', '고르기', 'Select'), a(`eye3-${body}`, on ? 'minus' : 'eye', on ? '숨기기' : '보이기', on ? 'Hide' : 'Show'), a(`only3-${body}`, 'cube', '이것만 보이기', 'Show only this one'), null, a(`bodyname3-${body}`, 'name', '이름 바꾸기…', 'Rename…'), { icon: 'trash', label: L('지우기', 'Delete'), run: () => m.act('solid.remove', { bodies: [body] }) }], at); return true; }
  const part = d('[data-comp3]');
  if (part) { showMenu([a(`part3-${part.comp3}`, 'check', '이 부품 안에서 작업', 'Work inside this part'), ...(part.part3 ? [a(`ground3-${part.part3}`, 'lock', '고정하거나 풀기', 'Ground it, or not'), { icon: 'trash', label: L('지우기', 'Delete'), run: () => m.act('component.delete', { component: Number(part.comp3) }) }] : [])], at); return true; }
  const joint = d('[data-joint3]')?.joint3;
  if (joint) { showMenu([a(`joint3-${joint}`, 'tool:3:joint.drive', '움직이기…', 'Move it…')], at); return true; }
  const rule = d('[data-rule3], [data-dim3]');
  if (rule) { const id = rule.rule3 ?? rule.dim3; showMenu([...(rule.dim3 ? [{ icon: 'pen', label: L('값 고치기', 'Change the value'), run: () => m.edit(id) }] : []), a(`unrule3-${id}`, 'trash', '지우기', 'Delete')], at); return true; }
  const one = d('#tools [data-act^=do3-]')?.act.slice(4);
  if (one) { showMenu([T(m)(one), null, a('commands3', 'commandline', '명령 모두 보기…', 'All commands…'), a('keys', 'shortcuts', '단축키', 'Shortcuts')], at); return true; }
  if (e.target.closest('#left')) { showMenu([T(m)('sketch.create'), a('param3', 'formula', '매개변수 추가…', 'Add a parameter…'), T(m)('component.create'), a('showall3', 'eye', '모두 보이기', 'Show everything')], at); return true; }
  if (e.target.closest('#right')) { showMenu([a('to2', 'to2', '2D 도면으로 변환', 'Convert to a 2D drawing', '', { disabled: !m.state?.bodies.length }), ...WRITES.slice(0, 3).map(([k, w]) => a(`write3-${k}`, 'export', `${w} 로 내보내기…`, `Export ${w}…`, '', { disabled: !m.state?.bodies.length }))].map((x, i) => ({ ...x, icon: ['papersheet', 'cadfile', 'print', 'colour'][i] })), at); return true; }
  if (e.target.closest('#lower, #status, #bar, #title')) return false;
  return false;
}
