// The operators of attributes and colour attributes (namedvalues.js).
import * as N from './namedvalues.js';
import { activeObject } from './doc.js';

const TEXT = { name: ['No attribute is chosen', '선택된 속성이 없습니다'], need: ['This attribute belongs to the geometry and cannot be removed', '도형에 꼭 필요한 속성이라 지울 수 없습니다'], turn: ['These values cannot be turned into that type', '이 값은 그 종류로 바꿀 수 없습니다'] };
export function registerValueOps(register, { num, choice, hidden }) {
  const fail = (ctx, code) => { const [en, ko] = TEXT[code]; ctx.problem = { code, en, ko }; throw new Error(en); }; const of = (ctx) => activeObject(ctx.doc); const any = (ctx) => N.hasValues(of(ctx)); const mesh = (ctx) => of(ctx)?.type === 'MESH';
  const name = (def) => ({ name: 'name', en: 'Name', ko: '이름', type: 'string', def }); const domain = (options) => choice('domain', 'Domain', '도메인', 'POINT', options); const DOMAINS = ['POINT', 'EDGE', 'FACE', 'CORNER', 'CURVE'];
  const type = (def, options) => choice('data_type', 'Data Type', '데이터 종류', def, options); const COLORS = ['FLOAT_COLOR', 'BYTE_COLOR']; const TINT = ['POINT', 'CORNER'];
  const op = ({ run, ...spec }) => register({ category: 'data', ...spec, exec: (ctx, p) => { ctx.problem = null; const out = run(of(ctx), p, ctx); return out === false || out === null ? 'CANCELLED' : undefined; } });
  const target = (o, ctx, want) => (want ? N.listValues(o).find((a) => a.name === want) : N.activeValue(o)) ?? fail(ctx, 'name');
  const which = { name: 'name', type: 'string', def: '', hidden: true };

  op({ id: 'geometry.attribute_add', en: 'Add Attribute', ko: '속성 추가', icon: 'attribute', poll: any, props: [name(''), domain(DOMAINS), type('FLOAT', N.VALUE_TYPES)], run: (o, p) => N.addValue(o, { name: p.name, domain: N.DOMAINS_OF[o.type].includes(p.domain) ? p.domain : 'POINT', type: p.data_type }) });
  op({ id: 'geometry.attribute_remove', en: 'Remove Attribute', ko: '속성 제거', icon: 'remove', poll: (ctx) => any(ctx) && N.listValues(of(ctx)).length > 0, props: [which], run: (o, p, ctx) => { const a = target(o, ctx, p.name); if (a.fixed) fail(ctx, 'need'); return N.removeValue(o, a.name); } });
  op({ id: 'geometry.attribute_convert', en: 'Convert Attribute', ko: '속성 변환', icon: 'convert', poll: (ctx) => any(ctx) && N.listValues(of(ctx)).length > 0,
    props: [choice('mode', 'Mode', '방식', 'GENERIC', ['GENERIC', 'VERTEX_GROUP']), { ...domain(DOMAINS), when: (v) => v.mode !== 'VERTEX_GROUP' }, { ...type('FLOAT', N.VALUE_TYPES.filter((x) => x !== 'STRING')), when: (v) => v.mode !== 'VERTEX_GROUP' }],
    run: (o, p, ctx) => { const a = target(o, ctx); if (a.fixed) fail(ctx, 'need'); if (p.mode === 'VERTEX_GROUP') return N.toVertexGroup(o, a.name) || fail(ctx, 'turn'); return N.convertValue(o, a.name, p.domain, p.data_type) || fail(ctx, 'turn'); } });
  op({ id: 'geometry.attribute_rename', en: 'Rename Attribute', ko: '속성 이름 바꾸기', icon: 'rename', poll: any, props: [{ ...which }, { name: 'to', type: 'string', def: '', hidden: true }], run: (o, p) => N.renameValue(o, p.name, p.to) });
  op({ id: 'geometry.attribute_active_set', en: 'Set Active Attribute', ko: '활성 속성 지정', icon: 'attribute', undo: false, poll: any, props: [{ ...which }], run: (o, p) => N.setActiveValue(o, p.name) });

  op({ id: 'geometry.color_attribute_add', en: 'Add Color Attribute', ko: '색상 속성 추가', icon: 'vertex-paint', poll: mesh, props: [name(''), domain(TINT), type('FLOAT_COLOR', COLORS), { name: 'color', en: 'Color', ko: '색상', type: 'color', def: [0, 0, 0, 1] }], run: (o, p) => { const c = p.color; const own = N.addValue(o, { name: p.name || 'Color', domain: p.domain, type: p.data_type, value: [c[0], c[1], c[2], c[3] ?? 1] }); if (N.colorsOf(o).length === 1) o.data.renderColor = own; return own; } });
  const tinted = (ctx) => mesh(ctx) && N.colorsOf(of(ctx)).length > 0;
  op({ id: 'geometry.color_attribute_remove', en: 'Remove Color Attribute', ko: '색상 속성 제거', icon: 'remove', poll: tinted, props: [which], run: (o, p) => N.removeValue(o, p.name || N.activeColor(o).name) });
  op({ id: 'geometry.color_attribute_duplicate', en: 'Duplicate Color Attribute', ko: '색상 속성 복제', icon: 'duplicate', poll: tinted, run: (o) => N.duplicateColor(o) });
  op({ id: 'geometry.color_attribute_render_set', en: 'Set Render Color', ko: '렌더 색상 지정', icon: 'render', poll: tinted, props: [{ ...name('Color'), hidden: true }], run: (o, p) => { if (!N.colorsOf(o).some((a) => a.name === p.name)) return false; o.data.renderColor = p.name; return true; } });
  op({ id: 'geometry.color_attribute_convert', en: 'Convert Color Attribute', ko: '색상 속성 변환', icon: 'convert', poll: tinted, props: [domain(TINT), type('FLOAT_COLOR', COLORS)], run: (o, p, ctx) => N.convertValue(o, N.activeColor(o).name, p.domain, p.data_type) || fail(ctx, 'turn') });
}
