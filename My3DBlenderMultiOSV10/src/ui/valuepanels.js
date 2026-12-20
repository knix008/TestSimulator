// Panels of the Data tab for what curves, surfaces, texts, lattices, hair curves and point clouds keep, and for the named values and colors of a geometry.
import { COLOR_OPTIONS, DOMAINS_OF, VALUE_TYPES, activeColor, activeValue, colorsOf, listValues, renderedColor } from '../core/namedvalues.js';
import { uvNameOf } from '../core/hairsurface.js';
import { MAX_UV_MAPS, activeUVName, addUVMap, removeUVMap, renameUVMap, renderedUVName, setActiveUVMap, setRenderedUVMap, uvMapsOf } from '../core/uvmaps.js';
import { resizeLattice } from '../core/latticeops.js';
import { hasInside } from '../core/latticedata.js';
import { getObject } from '../core/doc.js';
import { h } from './dom.js';
import { enumName, t } from './i18n.js';
import { icon } from './icons.js';
import { button, colorField, numField, panel, row, select, textField, toggle, vecField } from './widgets.js';

// What the two "add" rows were last set to.
const fresh = { name: '', domain: 'POINT', type: 'FLOAT' }; const tint = { name: '', domain: 'POINT', type: 'FLOAT_COLOR', color: [0, 0, 0] };
const note = (text) => h('div', { className: 'note-line' }, text);
const iconButton = (name, title, onClick, { on = false, testid, disabled = false } = {}) => h('button', { type: 'button', className: `icon-btn${on ? ' on' : ''}`, title, disabled, dataset: testid ? { testid } : undefined, onClick: (e) => { e.stopPropagation(); onClick(); } }, icon(name, 12));

/** Every named value of a mesh, hair curves or a point cloud. */
function valuesPanel(app, obj) {
  const list = listValues(obj); const on = activeValue(obj); const domains = DOMAINS_OF[obj.type]; if (!domains.includes(fresh.domain)) fresh.domain = 'POINT'; const turn = { domain: on?.domain ?? 'POINT', type: on?.type ?? 'FLOAT' };
  return panel('d-values', t('Attributes', '속성'), [
    list.length ? h('div', { className: 'slot-list', dataset: { testid: 'value-list' } }, list.map((a) => h('div', { className: `slot${a.name === on?.name ? ' on' : ''}`, dataset: { testid: `value-${a.name}` }, onClick: () => { app.op('geometry.attribute_active_set', { name: a.name }); } },
      icon(a.color ? 'vertex-paint' : 'attribute', 12), h('span', { className: 'name', title: a.name }, a.name), h('small', null, `${enumName(a.domain)} · ${enumName(a.type)}`), a.fixed ? h('span', { style: 'width:20px;flex:none' }) : iconButton('close', t('Remove', '제거'), () => app.op('geometry.attribute_remove', { name: a.name }), { testid: `value-remove-${a.name}` })))) : note(t('No attributes', '속성 없음')),
    ...(on && !on.fixed ? [
      row(t('Name', '이름'), textField({ value: on.name, testid: 'value-name', onChange: (v) => { if (v.trim() && v !== on.name) app.op('geometry.attribute_rename', { name: on.name, to: v }); else app.invalidate(); } })),
      row(t('Domain', '도메인'), select({ value: turn.domain, options: domains, testid: 'value-domain', onChange: (v) => app.op('geometry.attribute_convert', { mode: 'GENERIC', domain: v, data_type: on.type }) })),
      on.type === 'STRING' ? null : row(t('Data Type', '데이터 종류'), select({ value: turn.type, options: VALUE_TYPES.filter((x) => x !== 'STRING'), testid: 'value-type', onChange: (v) => app.op('geometry.attribute_convert', { mode: 'GENERIC', domain: on.domain, data_type: v }) })),
      obj.type === 'MESH' && on.type !== 'STRING' ? button(t('Turn into a Vertex Group', '꼭짓점 그룹으로 바꾸기'), () => app.op('geometry.attribute_convert', { mode: 'VERTEX_GROUP' }), { icon: 'group', className: 'block', testid: 'value-to-group' }) : null,
    ] : []),
    h('div', { className: 'sub-panel' }, h('div', { className: 'sub-head' }, h('span', { className: 'name' }, t('New Attribute', '새 속성'))),
      row(t('Name', '이름'), textField({ value: fresh.name, placeholder: t('Attribute', '속성'), testid: 'value-new-name', onChange: (v) => { fresh.name = v; } })),
      row(t('Domain', '도메인'), select({ value: fresh.domain, options: domains, testid: 'value-new-domain', onChange: (v) => { fresh.domain = v; } })), row(t('Data Type', '데이터 종류'), select({ value: fresh.type, options: VALUE_TYPES, testid: 'value-new-type', onChange: (v) => { fresh.type = v; } })),
      button(t('Add Attribute', '속성 추가'), () => { app.op('geometry.attribute_add', { name: fresh.name, domain: fresh.domain, data_type: fresh.type }); fresh.name = ''; }, { icon: 'add', className: 'block', testid: 'value-add' })),
    obj.type === 'MESH' ? toggle({ value: Boolean(obj.addRestPosition), label: t('Keep the Rest Position', '원래 위치 남기기'), testid: 'rest-position', onChange: (v) => { if (v) obj.addRestPosition = true; else delete obj.addRestPosition; app.changed(t('Rest Position', '원래 위치')); } }) : null,
  ], { icon: 'attribute', closed: true });
}

/** The colors of a mesh: which one is painted on, and which one materials read. */
function colorsPanel(app, obj) {
  const list = colorsOf(obj); const on = activeColor(obj); const seen = renderedColor(obj);
  return panel('d-colors', t('Color Attributes', '색상 속성'), [
    list.length ? h('div', { className: 'slot-list', dataset: { testid: 'color-list' } }, list.map((a) => h('div', { className: `slot${a.name === on?.name ? ' on' : ''}`, dataset: { testid: `color-${a.name}` }, onClick: () => { app.op('geometry.attribute_active_set', { name: a.name }); app.touch(); } },
      icon('vertex-paint', 12), h('span', { className: 'name', title: a.name }, a.name), h('small', null, enumName(a.domain)), iconButton('render', t('Use when rendering', '렌더할 때 사용'), () => app.op('geometry.color_attribute_render_set', { name: a.name }), { on: a.name === seen?.name, testid: `color-render-${a.name}` }),
      iconButton('close', t('Remove', '제거'), () => app.op('geometry.color_attribute_remove', { name: a.name }), { testid: `color-remove-${a.name}` })))) : note(t('No color attributes', '색상 속성 없음')),
    ...(on ? [
      row(t('Name', '이름'), textField({ value: on.name, testid: 'color-name', onChange: (v) => { if (v.trim() && v !== on.name) app.op('geometry.attribute_rename', { name: on.name, to: v }); else app.invalidate(); } })),
      row(t('Domain', '도메인'), select({ value: on.domain, options: COLOR_OPTIONS.domains, testid: 'color-domain', onChange: (v) => app.op('geometry.color_attribute_convert', { domain: v, data_type: on.type }) })), row(t('Data Type', '데이터 종류'), select({ value: on.type, options: COLOR_OPTIONS.types, testid: 'color-type', onChange: (v) => app.op('geometry.color_attribute_convert', { domain: on.domain, data_type: v }) })),
      button(t('Duplicate Color Attribute', '색상 속성 복제'), () => app.op('geometry.color_attribute_duplicate'), { icon: 'duplicate', className: 'block', testid: 'color-duplicate' }),
    ] : []),
    h('div', { className: 'sub-panel' }, h('div', { className: 'sub-head' }, h('span', { className: 'name' }, t('New Color Attribute', '새 색상 속성'))),
      row(t('Name', '이름'), textField({ value: tint.name, placeholder: 'Color', testid: 'color-new-name', onChange: (v) => { tint.name = v; } })), row(t('Domain', '도메인'), select({ value: tint.domain, options: COLOR_OPTIONS.domains, testid: 'color-new-domain', onChange: (v) => { tint.domain = v; } })), row(t('Data Type', '데이터 종류'), select({ value: tint.type, options: COLOR_OPTIONS.types, testid: 'color-new-type', onChange: (v) => { tint.type = v; } })),
      row(t('Color', '색'), colorField({ value: tint.color, testid: 'color-new-color', onChange: (v) => { tint.color = v; } })),
      button(t('Add Color Attribute', '색상 속성 추가'), () => { app.op('geometry.color_attribute_add', { name: tint.name, domain: tint.domain, data_type: tint.type, color: [...tint.color.slice(0, 3), 1] }); tint.name = ''; }, { icon: 'add', className: 'block', testid: 'color-add' })),
  ], { icon: 'vertex-paint', closed: true });
}

/** The UV maps of a mesh: which is edited, which renders use. */
function uvMapsPanel(app, obj) {
  const m = obj.data;
  const list = uvMapsOf(m);
  const on = activeUVName(m);
  const done = (label) => app.commit(label);
  return panel('d-uv', t('UV Maps', 'UV 맵'), [
    list.length ? h('div', { className: 'slot-list', dataset: { testid: 'uvmap-list' } }, list.map((name) => h('div', { className: `slot${name === on ? ' on' : ''}`, dataset: { testid: `uvmap-${name}` }, onClick: () => { if (name !== activeUVName(m) && setActiveUVMap(m, name)) done(t('Active UV Map', '활성 UV 맵')); } },
      icon('ed-uv', 12), h('span', { className: 'name', title: name }, name),
      iconButton('render', t('Use when rendering', '렌더할 때 사용'), () => { if (setRenderedUVMap(m, name)) done(t('Rendered UV Map', '렌더할 UV 맵')); }, { on: name === renderedUVName(m), testid: `uvmap-render-${name}` }),
      iconButton('close', t('Remove', '제거'), () => { if (removeUVMap(m, name)) done(t('Remove UV Map', 'UV 맵 제거')); }, { testid: `uvmap-remove-${name}` })))) : note(t('No UV maps', 'UV 맵 없음')),
    on ? row(t('Name', '이름'), textField({ value: on, testid: 'uvmap-name', onChange: (v) => { if (renameUVMap(m, on, v)) done(t('Rename UV Map', 'UV 맵 이름 바꾸기')); else app.invalidate(); } })) : null,
    button(t('Add UV Map', 'UV 맵 추가'), () => { if (addUVMap(m)) done(t('Add UV Map', 'UV 맵 추가')); }, { icon: 'add', className: 'block', testid: 'uvmap-add', disabled: list.length >= MAX_UV_MAPS }),
    button(t('Smart UV Project', '스마트 UV 투영'), () => app.op('uv.smart_project'), { icon: 'ed-uv', className: 'block', disabled: !app.canRun('uv.smart_project') }),
  ].filter(Boolean), { icon: 'ed-uv', closed: true });
}

/** The spline the active point is on: how it closes, its order and how finely it is drawn. */
function splinePanel(app, obj) {
  const d = obj.data; if (!d.splines?.length) return null; const i = Math.min(d.activePoint?.spline ?? 0, d.splines.length - 1); const s = d.splines[i]; const nurbs = s.kind === 'NURBS'; const bezier = s.kind === 'BEZIER' || !s.kind; const done = (label) => app.changed(label);
  const check = (key, label, get, set) => toggle({ value: get(), label, testid: `spline-${key}`, onChange: (v) => { set(v); done(label); } }); const whole = (key, label, value, min, max, set) => row(label, numField({ value, int: true, step: 1, min, max, testid: `spline-${key}`, onChange: (v, final) => { set(v); app.changed(label, final); } }));
  return panel('d-spline', t('Active Spline', '활성 스플라인'), [
    d.splines.length > 1 ? row(t('Spline', '스플라인'), select({ value: String(i), options: d.splines.map((x, k) => [String(k), `${k + 1} · ${enumName(x.kind ?? 'BEZIER')} (${x.points.length})`]), testid: 'spline-pick', onChange: (v) => { d.activePoint = { spline: Number(v), point: 0 }; app.commitSelection(); app.invalidate(); } })) : note(`${enumName(s.kind ?? 'BEZIER')} · ${t('Points', '점')} ${s.points.length}`),
    check('cyclic', t('Cyclic', '닫힘'), () => Boolean(s.cyclic), (v) => { s.cyclic = v; }), check('smooth', t('Smooth', '부드럽게'), () => s.smooth !== false, (v) => { if (v) delete s.smooth; else s.smooth = false; }),
    ...(nurbs ? [check('endpoint', t('Reach the Ends', '끝까지 닿기'), () => Boolean(s.endpoint), (v) => { s.endpoint = v; }), check('bezierKnots', t('Bézier Knots', '베지어 매듭'), () => Boolean(s.bezierKnots), (v) => { s.bezierKnots = v; }), whole('order', t('Order', '차수'), s.order ?? 4, 2, 6, (v) => { s.order = v; })] : []),
    bezier || nurbs ? whole('resolution', t('Resolution', '해상도'), s.resolution ?? d.resolution ?? 12, 1, 1024, (v) => { s.resolution = v; }) : null,
    bezier ? [['tiltMode', t('Tilt Between Points', '점 사이 비틀림')], ['radiusMode', t('Radius Between Points', '점 사이 반지름')]].map(([key, label]) => row(label, select({ value: s[key] ?? 'LINEAR', options: ['LINEAR', 'CARDINAL', 'BSPLINE', 'EASE'], testid: `spline-${key}`, onChange: (v) => { s[key] = v; done(label); } }))) : null,
    obj.materials.length > 1 ? row(t('Material', '재질'), select({ value: String(s.material ?? 0), options: obj.materials.map((id, k) => [String(k), app.doc.materials.find((m) => m.id === id)?.name ?? `${k + 1}`]), testid: 'spline-material', onChange: (v) => { s.material = Number(v); done(t('Material', '재질')); } })) : null,
  ].flat().filter(Boolean), { icon: 'curve' });
}

/** Where generated texture coordinates are measured from. */
function texturePanel(app, obj) {
  const box = obj.data.texspace; const set = (key, label) => vecField({ value: [...box[key]], step: 0.05, testid: `texspace-${key}`, onChange: (v, final) => { box[key] = v; app.changed(label, final); } });
  return panel('d-texspace', t('Texture Space', '텍스처 공간'), [
    toggle({ value: !box, label: t('Follow the Shape', '모양을 따라가기'), testid: 'texspace-auto', onChange: (v) => { if (v) { delete obj.data.texspace; app.changed(t('Texture Space', '텍스처 공간')); } else app.op('curve.match_texture_space'); } }),
    ...(box ? [note(t('Location', '위치')), set('location', t('Location', '위치')), note(t('Size', '크기')), set('size', t('Size', '크기')), button(t('Match Texture Space', '텍스처 공간 맞추기'), () => app.op('curve.match_texture_space'), { icon: 'texture', className: 'block', testid: 'texspace-match' })] : []),
  ], { closed: !box, icon: 'texture' });
}

function latticePanels(app, obj) {
  const d = obj.data; const groups = d.vgroups ?? [];
  return [panel('d-lat-size', t('Points', '점'), [
    ...['U', 'V', 'W'].map((side, a) => row(`${t('Resolution', '해상도')} ${side}`, numField({ value: d.res[a], int: true, step: 1, min: 1, max: 64, testid: `lattice-res-${side}`, onChange: (v, final) => { const next = [...d.res]; next[a] = v; if (next[a] !== d.res[a]) resizeLattice(d, next); app.changed(t('Lattice Resolution', '래티스 해상도'), final); } }))),
    hasInside(d) ? toggle({ value: Boolean(d.outside), label: t('Outside Only', '바깥 점만 사용'), testid: 'lattice-outside', onChange: (v) => { if (v) d.outside = true; else delete d.outside; app.changed(t('Outside Only', '바깥 점만 사용')); } }) : null,
    groups.length ? row(t('Vertex Group', '꼭짓점 그룹'), select({ value: d.vertexGroup ?? '', options: [['', t('(none)', '(없음)')], ...groups.map((g) => [g.name, g.name])], testid: 'lattice-group', onChange: (v) => { if (v) d.vertexGroup = v; else delete d.vertexGroup; app.changed(t('Vertex Group', '꼭짓점 그룹')); } })) : null,
  ].filter(Boolean), { icon: 'lattice' }),
  panel('d-groups', t('Vertex Groups', '꼭짓점 그룹'), [
    groups.length ? h('div', { className: 'slot-list' }, groups.map((g, i) => h('div', { className: 'slot' }, h('span', { className: 'name' }, g.name), h('small', null, Object.keys(g.w).length), iconButton('check', t('Assign selected points', '선택한 점 지정'), () => app.op('object.vertex_group_assign', { group: i }), { disabled: !app.canRun('object.vertex_group_assign') }),
      iconButton('close', t('Remove', '제거'), () => { groups.splice(i, 1); if (d.vertexGroup === g.name) delete d.vertexGroup; app.changed(t('Remove Vertex Group', '꼭짓점 그룹 제거')); })))) : note(t('No groups', '그룹 없음')),
    button(t('Add Group', '그룹 추가'), () => app.op('object.vertex_group_add'), { icon: 'add', className: 'block', testid: 'add-vgroup' }),
  ], { icon: 'group', closed: !groups.length })];
}

/** Hair curves: what they grow on. Point clouds: how many there are. */
function hairPanels(app, obj) {
  const d = obj.data; const n = d.attributes.position.values.length; if (obj.type === 'POINTCLOUD') return [panel('d-hair', t('Point Cloud', '포인트 클라우드'), [note(`${t('Points', '점')} ${n}`)], { icon: 'pointcloud' })];
  const host = d.surface ? getObject(app.doc, d.surface) : null; const maps = host?.data?.uvs ? [uvNameOf(host.data), ...(host.data.uvLayers ?? []).map((l) => l.name)].filter((x, i, all) => x && all.indexOf(x) === i) : [];
  return [panel('d-hair', t('Hair Curves', '헤어 커브'), [note(`${t('Curves', '커브')} ${d.sizes.length} · ${t('Points', '점')} ${n}`)], { icon: 'hair' }), panel('d-hair-surface', t('Surface', '서피스'), [
    row(t('Grows on', '자라는 오브젝트'), select({ value: d.surface ?? '', options: [['', t('(none)', '(없음)')], ...app.doc.objects.filter((o) => o.type === 'MESH').map((o) => [o.id, o.name])], testid: 'hair-surface', onChange: (v) => { if (v) { d.surface = v; const mesh = getObject(app.doc, v).data; if (mesh.uvs) d.surfaceUVMap = uvNameOf(mesh); else delete d.surfaceUVMap; } else { delete d.surface; delete d.surfaceUVMap; } app.changed(t('Surface', '서피스')); } })),
    host ? (maps.length ? row(t('UV Map', 'UV 맵'), select({ value: d.surfaceUVMap ?? maps[0], options: maps.map((m) => [m, m]), testid: 'hair-uv', onChange: (v) => { d.surfaceUVMap = v; app.changed(t('UV Map', 'UV 맵')); } })) : note(t('The surface has no UV map: hair cannot stay attached to it.', '서피스에 UV 맵이 없어 헤어가 붙어 있을 수 없습니다.'))) : null,
    host ? button(t('Snap to Surface', '서피스에 붙이기'), () => app.op('curves.snap_curves_to_surface', { attach_mode: 'NEAREST' }), { icon: 'attach', className: 'block', testid: 'hair-snap', disabled: !app.canRun('curves.snap_curves_to_surface') }) : null,
    host ? toggle({ value: Boolean(d.surfaceCollision), label: t('Stay Out of the Surface', '표면 밖으로'), testid: 'hair-collision', onChange: (v) => { d.surfaceCollision = v; app.changed(t('Surface Collision', '서피스 충돌')); } }) : null,
    host && d.surfaceCollision ? row(t('Distance', '거리'), numField({ value: d.surfaceCollisionDistance ?? 0.005, step: 0.005, min: 0, testid: 'hair-collision-distance', onChange: (v, final) => { d.surfaceCollisionDistance = v; app.changed(t('Distance', '거리'), final); } })) : null,
  ].filter(Boolean), { icon: 'attach' })];
}

/** The panels to come before an object's own ones in the Data tab, and after them. */
export function valuePanels(app, obj) {
  const before = []; const after = [];
  if (obj.type === 'CURVES' || obj.type === 'POINTCLOUD') before.push(...hairPanels(app, obj));
  if (obj.type === 'LATTICE') before.push(...latticePanels(app, obj));
  if (obj.type === 'CURVE') after.push(splinePanel(app, obj));
  if (['CURVE', 'SURFACE', 'TEXT'].includes(obj.type)) after.push(texturePanel(app, obj));
  if (obj.type === 'MESH') after.push(uvMapsPanel(app, obj), colorsPanel(app, obj));
  if (obj.type in DOMAINS_OF) after.push(valuesPanel(app, obj));
  return { before: before.filter(Boolean), after: after.filter(Boolean) };
}
