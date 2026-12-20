// The effects of a drawing as operators: add, copy, reorder and remove.
import { activeObject } from './doc.js';
import { EFFECTS, EFFECT_TYPES, effectsOf, newEffect } from './gpencilfx.js';
import { choice, int, text } from './opprops.js';

const pencil = (ctx) => activeObject(ctx.doc)?.type === 'GPENCIL';
const named = (list, name) => { if (!list.some((e) => e.name === name)) return name; const base = name.replace(/\.\d{3}$/, ''); let n = 1; while (list.some((e) => e.name === `${base}.${String(n).padStart(3, '0')}`)) n++; return `${base}.${String(n).padStart(3, '0')}`; };
/** A new effect at the end of an object's list. */
export function addEffect(obj, type, name = EFFECTS[type].en) {
  const e = newEffect(type);
  e.name = named(effectsOf(obj), name);
  (obj.effects ??= []).push(e);
  return e;
}
/** Takes an effect from one place to another; the keys on effects go with theirs. `to` null: out of the list. */
export function moveEffect(obj, from, to) {
  const before = [...obj.effects];
  const [e] = obj.effects.splice(from, 1);
  if (to !== null) obj.effects.splice(to, 0, e);
  const where = (i) => obj.effects.indexOf(before[i]);
  for (const part of [obj.anim?.fcurves, obj.anim?.modifiers, obj.anim?.extrapolation, obj.anim?.meta]) {
    if (!part) continue;
    const kept = Object.entries(part).filter(([path]) => /^effects\.\d+\./.test(path));
    for (const [path] of kept) delete part[path];
    for (const [path, value] of kept) { const [, i, rest] = /^effects\.(\d+)\.(.+)$/.exec(path); const at = where(Number(i)); if (at >= 0) part[`effects.${at}.${rest}`] = value; }
  }
  if (!obj.effects.length) delete obj.effects;
}

export function registerEffectOps(register) {
  const which = text('shaderfx', 'Effect', '효과');
  const find = (ctx, name) => { const list = effectsOf(activeObject(ctx.doc)); return name ? list.findIndex((e) => e.name === name) : list.length - 1; };
  const op = (id, en, ko, icon, exec, props = [which], poll = (ctx) => effectsOf(activeObject(ctx.doc)).length > 0) => register({ id: `object.shaderfx_${id}`, en, ko, icon, undo: true, poll, props, exec });
  const move = (by) => (ctx, p) => {
    const obj = activeObject(ctx.doc);
    const at = find(ctx, p.shaderfx);
    if (at < 0 || at + by < 0 || at + by >= obj.effects.length) return 'CANCELLED';
    moveEffect(obj, at, at + by);
    return undefined;
  };
  op('add', 'Add Effect', '효과 추가', 'effects', (ctx, p) => { addEffect(activeObject(ctx.doc), p.type.replace(/^FX_/, '')); }, [choice('type', 'Type', '종류', 'BLUR', EFFECT_TYPES)], pencil);
  op('copy', 'Duplicate Effect', '효과 복제', 'duplicate', (ctx, p) => {
    const obj = activeObject(ctx.doc);
    const at = find(ctx, p.shaderfx);
    if (at < 0) return 'CANCELLED';
    const made = { ...structuredClone(obj.effects[at]), id: newEffect('FLIP').id, name: named(obj.effects, obj.effects[at].name) };
    obj.effects.push(made);
    moveEffect(obj, obj.effects.length - 1, at + 1);
    return undefined;
  });
  op('move_up', 'Move Effect Up', '효과 위로', 'up', move(-1));
  op('move_down', 'Move Effect Down', '효과 아래로', 'down', move(1));
  op('move_to_index', 'Move Effect to Index', '효과 자리 옮기기', 'align', (ctx, p) => {
    const obj = activeObject(ctx.doc);
    const at = find(ctx, p.shaderfx);
    if (at < 0) return 'CANCELLED';
    moveEffect(obj, at, Math.max(0, Math.min(obj.effects.length - 1, p.index)));
    return undefined;
  }, [which, int('index', 'Index', '자리', 0, 0)]);
  op('remove', 'Remove Effect', '효과 제거', 'close', (ctx, p) => { const at = find(ctx, p.shaderfx); if (at < 0) return 'CANCELLED'; moveEffect(activeObject(ctx.doc), at, null); return undefined; });
}
