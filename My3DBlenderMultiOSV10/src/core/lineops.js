// Operators for line drawing: line sets, their line styles and modifiers, style modules, and the marks that lines go by.
import { activeLineStyle, createLineSet, createStyledSet, defaultFreestyle, freestyleOptions, styledFromPlain } from './freestyle.js';
import { activeObject, newId } from './doc.js';
import { selectedFaces } from './mesh.js';
import { markSelectedEdges } from './meshops.js';
import { STYLE_MODIFIERS, createStyleModifier } from './linestyle.js';
import { defaultLineStyleGraph } from './nodes.js';

export const STYLE_KINDS = ['color', 'alpha', 'thickness', 'geometry'];

/** A style module to begin with: the visible outlines, joined and drawn black. */
const FIRST_MODULE = `from freestyle.chainingiterators import ChainSilhouetteIterator
from freestyle.predicates import NotUP1D, QuantitativeInvisibilityUP1D, TrueUP1D
from freestyle.shaders import ConstantColorShader, ConstantThicknessShader, SamplingShader
from freestyle.types import Operators

visible = QuantitativeInvisibilityUP1D(0)
Operators.select(visible)
Operators.bidirectional_chain(ChainSilhouetteIterator(), NotUP1D(visible))
Operators.create(TrueUP1D(), [
    SamplingShader(5.0),
    ConstantThicknessShader(3),
    ConstantColorShader(0.0, 0.0, 0.0),
])
`;

/** The line drawing settings of a document, with everything a file from before may lack. What a file holds stays. */
export function freestyleOf(doc) {
  const f = (doc.render.freestyle ??= {});
  const wanted = freestyleOptions();
  for (const part of [defaultFreestyle(), wanted]) for (const [k, v] of Object.entries(part)) if (f[k] === undefined) f[k] = v;
  for (const [k, v] of Object.entries(wanted.viewMap)) if (f.viewMap[k] === undefined) f.viewMap[k] = v;
  f.sets ??= [];
  f.activeSet = Math.max(0, Math.min(f.activeSet, f.sets.length - 1));
  return f;
}
const uniqueName = (name, list) => { const taken = new Set(list.map((x) => x.name)); let out = name; for (let n = 1; taken.has(out); n++) out = `${name}.${String(n).padStart(3, '0')}`; return out; };
const moved = (list, from, direction) => { const to = from + (direction === 'UP' ? -1 : 1); if (from < 0 || to < 0 || from >= list.length || to >= list.length) return -1; list.splice(to, 0, ...list.splice(from, 1)); return to; };
const dropped = (list, i) => i >= 0 && list.splice(i, 1).length > 0;

export function registerLineOps(register) {
  const index = { name: 'index', en: 'Index', ko: '번호', type: 'int', def: -1 };
  const direction = { name: 'direction', en: 'Direction', ko: '방향', type: 'enum', def: 'UP', options: ['UP', 'DOWN'] };
  const kind = { name: 'kind', en: 'Kind', ko: '종류', type: 'enum', def: 'geometry', options: STYLE_KINDS };
  const sets = (ctx) => ctx.doc.render.freestyle?.sets ?? [];
  const hasSet = (ctx) => sets(ctx).length > 0;
  const hasStyle = (ctx) => Boolean(activeLineStyle(ctx.doc));
  const place = (p, f) => (p.index >= 0 ? p.index : f.activeSet);
  const listOf = (ctx, p) => activeLineStyle(ctx.doc)[`${p.kind}Modifiers`];

  register({
    id: 'scene.freestyle_lineset_add', en: 'Add Line Set', ko: '선 묶음 추가', icon: 'add',
    props: [{ name: 'plain', en: 'Plain', ko: '단순', type: 'bool', def: false }, { name: 'name', en: 'Name', ko: '이름', type: 'string', def: 'LineSet' }],
    exec: (ctx, p) => { const f = freestyleOf(ctx.doc); const name = uniqueName(p.name || 'LineSet', f.sets); f.sets.push(p.plain ? createLineSet(name) : createStyledSet(name)); f.activeSet = f.sets.length - 1; },
  });
  register({ id: 'scene.freestyle_lineset_remove', en: 'Remove Line Set', ko: '선 묶음 제거', icon: 'delete', props: [index], poll: hasSet,
    exec: (ctx, p) => { const f = freestyleOf(ctx.doc); if (!dropped(f.sets, place(p, f))) return 'CANCELLED'; f.activeSet = Math.max(0, Math.min(f.activeSet, f.sets.length - 1)); return undefined; } });
  register({ id: 'scene.freestyle_lineset_move', en: 'Move Line Set', ko: '선 묶음 이동', props: [index, direction], poll: hasSet,
    exec: (ctx, p) => { const f = freestyleOf(ctx.doc); const to = moved(f.sets, place(p, f), p.direction); if (to < 0) return 'CANCELLED'; f.activeSet = to; return undefined; } });
  register({ id: 'scene.freestyle_lineset_copy', en: 'Duplicate Line Set', ko: '선 묶음 복제', icon: 'duplicate', props: [index], poll: hasSet,
    exec: (ctx, p) => {
      const f = freestyleOf(ctx.doc);
      const source = f.sets[place(p, f)];
      if (!source) return 'CANCELLED';
      ctx.copiedLineSet = structuredClone(source);
      f.sets.push({ ...structuredClone(source), name: uniqueName(source.name, f.sets) });
      f.activeSet = f.sets.length - 1;
      return undefined;
    } });
  register({ id: 'scene.freestyle_lineset_style', en: 'Give Line Set a Line Style', ko: '선 묶음에 선 스타일 주기', icon: 'gpencil', props: [index], poll: (ctx) => sets(ctx).some((s) => !s.style),
    exec: (ctx, p) => { const f = freestyleOf(ctx.doc); const i = place(p, f); if (!f.sets[i] || f.sets[i].style) return 'CANCELLED'; f.sets[i] = styledFromPlain(f.sets[i]); f.activeSet = i; return undefined; } });

  for (const [k, en, ko] of [['color', 'Color', '색'], ['alpha', 'Alpha', '알파'], ['thickness', 'Thickness', '두께'], ['geometry', 'Geometry', '모양']]) {
    const types = Object.keys(STYLE_MODIFIERS[k]);
    register({ id: `scene.freestyle_${k}_modifier_add`, en: `Add ${en} Modifier to Line Style`, ko: `선 스타일에 ${ko} 모디파이어 추가`, icon: 'add', poll: hasStyle, props: [{ name: 'type', en: 'Type', ko: '종류', type: 'enum', def: types[0], options: types }],
      exec: (ctx, p) => { if (!STYLE_MODIFIERS[k][p.type]) return 'CANCELLED'; listOf(ctx, { kind: k }).push(createStyleModifier(k, p.type)); return undefined; } });
  }
  register({ id: 'scene.freestyle_modifier_remove', en: 'Remove Line Style Modifier', ko: '선 스타일 모디파이어 제거', icon: 'delete', props: [kind, index], poll: hasStyle,
    exec: (ctx, p) => (dropped(listOf(ctx, p), p.index) ? undefined : 'CANCELLED') });
  register({ id: 'scene.freestyle_modifier_copy', en: 'Duplicate Line Style Modifier', ko: '선 스타일 모디파이어 복제', icon: 'duplicate', props: [kind, index], poll: hasStyle,
    exec: (ctx, p) => { const list = listOf(ctx, p); if (!list[p.index]) return 'CANCELLED'; list.splice(p.index + 1, 0, structuredClone(list[p.index])); return undefined; } });
  register({ id: 'scene.freestyle_modifier_move', en: 'Move Line Style Modifier', ko: '선 스타일 모디파이어 이동', props: [kind, index, direction], poll: hasStyle,
    exec: (ctx, p) => (moved(listOf(ctx, p), p.index, p.direction) < 0 ? 'CANCELLED' : undefined) });
  register({ id: 'linestyle.use_nodes', en: 'Use Line Style Nodes', ko: '선 스타일 노드 사용', icon: 'ed-node', poll: hasStyle,
    exec: (ctx) => { const style = activeLineStyle(ctx.doc); style.useNodes = true; style.nodes ??= defaultLineStyleGraph(style.color); } });

  register({ id: 'scene.freestyle_module_add', en: 'Add Style Module', ko: '스타일 모듈 추가', icon: 'add', props: [{ name: 'text', en: 'Text', ko: '텍스트', type: 'string', def: '' }],
    exec: (ctx, p) => {
      const f = freestyleOf(ctx.doc);
      const texts = (ctx.doc.texts ??= []);
      let text = texts.find((x) => p.text && (x.id === p.text || x.name === p.text));
      if (!text) { text = { id: newId('txt'), name: uniqueName('contour.py', texts), body: FIRST_MODULE }; texts.push(text); }
      f.modules.push({ text: text.id, use: true });
      f.mode = 'SCRIPT';
    } });
  const modules = (ctx) => ctx.doc.render.freestyle?.modules ?? [];
  register({ id: 'scene.freestyle_module_remove', en: 'Remove Style Module', ko: '스타일 모듈 제거', icon: 'delete', props: [index], poll: (ctx) => modules(ctx).length > 0,
    exec: (ctx, p) => (dropped(modules(ctx), p.index) ? undefined : 'CANCELLED') });
  register({ id: 'scene.freestyle_module_move', en: 'Move Style Module', ko: '스타일 모듈 이동', props: [index, direction], poll: (ctx) => modules(ctx).length > 1,
    exec: (ctx, p) => (moved(modules(ctx), p.index, p.direction) < 0 ? 'CANCELLED' : undefined) });

  const editing = (ctx) => ctx.doc.mode === 'EDIT' && activeObject(ctx.doc)?.type === 'MESH';
  const clear = { name: 'clear', en: 'Clear', ko: '지우기', type: 'bool', def: false };
  register({ id: 'mesh.mark_freestyle_edge', en: 'Mark Freestyle Edge', ko: 'Freestyle 엣지 표시', props: [clear], poll: editing,
    exec: (ctx, p) => (markSelectedEdges(activeObject(ctx.doc).data, 'freestyle', p.clear ? null : true) ? undefined : 'CANCELLED') });
  register({ id: 'mesh.mark_freestyle_face', en: 'Mark Freestyle Face', ko: 'Freestyle 면 표시', props: [clear], poll: editing,
    exec: (ctx, p) => {
      const mesh = activeObject(ctx.doc).data;
      const faces = selectedFaces(mesh);
      if (!faces.length) return 'CANCELLED';
      const marks = mesh.faces.map((_, f) => Boolean(mesh.faceMarks?.[f]));
      for (const f of faces) marks[f] = !p.clear;
      if (marks.some(Boolean)) mesh.faceMarks = marks; else delete mesh.faceMarks;
      return undefined;
    } });
}
