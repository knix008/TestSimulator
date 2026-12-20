// Operators of what simulations leave behind: several caches for one, fluids baked piece by piece, painted surfaces and their outputs, named settings.
import { activeObject } from './doc.js';
import { canvasSurfaces, paintKey, surfaceName } from './dynpaint.js';
import { FLUID_PARTS, bakeParts, bakeState, canBakePart, freePart, partState, partsOf, settingsOfDomain } from './fluidparts.js';
import { addValue, removeValue } from './namedvalues.js';
import { bool, choice, freeName, given, text } from './opprops.js';
import { CACHE_KINDS, activeCacheOf, addCache, allCached, bakeFromCache, cachedOf, ensureCaches, freeBake, hasData, removeCache, runCache } from './pointcaches.js';
import { PRESET_KINDS, addPreset, applyPreset, isOwnPreset, presetNames, presetNow, removePreset } from './physicspresets.js';
import { defaultDynamicPaint, simCache, simChanged } from './simulation.js';

const obj = (ctx) => activeObject(ctx.doc);

/** Moves what was baked for a canvas along when its surfaces change places: `order[new place]` is the old place, or −1. */
function reorderBaked(canvas, order, before) {
  const held = Array.from({ length: before }, (_, i) => simCache.get(paintKey(canvas, i)));
  for (let i = 0; i < before; i++) simCache.delete(paintKey(canvas, i));
  order.forEach((from, to) => { if (held[from]) simCache.set(paintKey(canvas, to), held[from]); });
  simChanged();
}
const newSurface = (canvas) => { const { role, ...s } = defaultDynamicPaint('CANVAS'); return { ...s, name: freeName(canvasSurfaces(canvas).map(surfaceName), 'Surface') }; };
export const activeSurface = (o) => Math.min(o.dynamicPaint?.activeSurface ?? 0, Math.max(0, canvasSurfaces(o).length - 1));

export function registerSimOps(register) {
  const op = (id, en, ko, icon, poll, props, exec, more = {}) => register({ id, en, ko, icon, category: 'physics', poll, props, exec, ...more });

  // ── caches
  const WHICH = [{ ...choice('kind', 'Simulation', '시뮬레이션', '', ['', ...CACHE_KINDS]), hidden: true }, given('index', 0)];
  const entryOf = (ctx, p = {}) => { const list = cachedOf(ctx.doc, obj(ctx)); return list.find((e) => (!p.kind || e.kind === p.kind) && e.index === (p.index ?? 0)) ?? (p.kind ? null : list[0]) ?? null; };
  const cache = (id, en, ko, icon, change, props = []) => op(`ptcache.${id}`, en, ko, icon, (ctx) => cachedOf(ctx.doc, obj(ctx)).length > 0, [...props, ...WHICH], (ctx, p) => { const e = entryOf(ctx, p); return e && change(e, p, ctx) !== false ? undefined : 'CANCELLED'; });
  cache('add', 'Add New Cache', '새 캐시 추가', 'add', (e) => addCache(e));
  cache('remove', 'Delete Current Cache', '지금 캐시 삭제', 'delete', removeCache);
  cache('activate', 'Use Cache', '캐시 사용', 'check', (e, p) => { if (!e.holder?.caches?.[p.to] || e.holder.activeCache === p.to) return false; e.holder.activeCache = p.to; return true; }, [given('to', 0)]);
  cache('bake', 'Bake Physics', '물리 베이크', 'physics', (e, p) => runCache(e, p), [bool('bake', 'Bake', '베이크')]);
  cache('bake_from_cache', 'Bake from Cache', '캐시에서 베이크', 'lock', bakeFromCache);
  cache('free_bake', 'Delete Physics Bake', '물리 베이크 해제', 'unlock', freeBake);
  op('ptcache.free_bake_all', 'Delete All Physics Bakes', '모든 물리 베이크 해제', 'unlock', (ctx) => allCached(ctx.doc).some((e) => activeCacheOf(e)), [], (ctx) => (allCached(ctx.doc).map((e) => { let hit = false; for (const c of e.holder?.caches ?? []) if (c.baked) { c.baked = false; hit = true; } return hit; }).some(Boolean) ? undefined : 'CANCELLED'));

  // ── fluids
  const isDomain = (ctx) => Boolean(settingsOfDomain(obj(ctx)));
  const TITLES = { data: ['Data', '데이터'], noise: ['Noise', '노이즈'], mesh: ['Mesh', '메시'], particles: ['Particles', '입자'], guides: ['Guides', '가이드'] };
  // In the window a bake goes on by itself and can be stopped (`live`); a script gets it done at once.
  const LIVE = given('live', false);
  const bake = (id, en, ko, parts, ready, type) => op(`fluid.${id}`, en, ko, 'physics', (ctx) => isDomain(ctx) && !bakeState.running && ready(obj(ctx)), [LIVE], (ctx, p) => {
    const o = obj(ctx);
    settingsOfDomain(o).cacheType = type;
    const list = parts(o);
    if (p.live && ctx.app?.startFluidBake) { ctx.app.startFluidBake(o, list); return undefined; }
    return bakeParts(ctx.doc, o, list) ? undefined : 'CANCELLED';
  });
  const free = (id, en, ko, parts, ready) => op(`fluid.${id}`, en, ko, 'delete', (ctx) => isDomain(ctx) && !bakeState.running && ready(obj(ctx)), [], (ctx) => { let hit = false; for (const part of parts) hit = freePart(obj(ctx), part) || hit; return hit ? undefined : 'CANCELLED'; });
  bake('bake_all', 'Bake All', '모두 베이크', partsOf, (o) => partsOf(o).some((part) => partState(o, part) !== 'DONE'), 'ALL');
  free('free_all', 'Free All', '모두 지우기', ['data', 'guides'], (o) => simCache.has(o.id) || partState(o, 'guides') !== 'NONE');
  for (const part of FLUID_PARTS) {
    const [en, ko] = TITLES[part];
    bake(`bake_${part}`, `Bake ${en}`, `${ko} 베이크`, () => [part], (o) => canBakePart(o, part), 'MODULAR');
    free(`free_${part}`, `Free ${en}`, `${ko} 지우기`, [part], (o) => (part === 'data' ? simCache.has(o.id) : partState(o, part) !== 'NONE'));
  }
  op('fluid.pause_bake', 'Pause Bake', '베이크 멈추기', 'pause', () => Boolean(bakeState.running), [], () => { bakeState.running.paused = true; }, { undo: false });

  // ── painted surfaces
  const isCanvas = (ctx) => obj(ctx)?.dynamicPaint?.role === 'CANVAS';
  op('dpaint.type_toggle', 'Toggle Type Active', '캔버스·브러시 켜고 끄기', 'ed-image', (ctx) => obj(ctx)?.type === 'MESH', [choice('type', 'Type', '종류', 'CANVAS', ['CANVAS', 'BRUSH'])], (ctx, p) => {
    const o = obj(ctx);
    const now = o.dynamicPaint;
    if (p.type === 'CANVAS') {
      if (now?.role === 'CANVAS') { reorderBaked(o, [], canvasSurfaces(o).length); o.dynamicPaint = now.brush ?? null; } else o.dynamicPaint = { ...defaultDynamicPaint('CANVAS'), name: 'Surface', ...(now ? { brush: now } : {}) };
    } else if (now?.role === 'BRUSH') o.dynamicPaint = null;
    else if (now?.brush) delete now.brush;
    else if (now) now.brush = defaultDynamicPaint('BRUSH');
    else o.dynamicPaint = defaultDynamicPaint('BRUSH');
  });
  op('dpaint.surface_slot_add', 'Add Surface Slot', '표면 추가', 'add', isCanvas, [], (ctx) => {
    const { dynamicPaint: p } = obj(ctx);
    const made = newSurface(obj(ctx));
    if (p.bare) { delete p.bare; Object.assign(p, made); p.activeSurface = 0; return; }
    (p.more ??= []).push(made);
    p.activeSurface = p.more.length;
  });
  op('dpaint.surface_slot_remove', 'Remove Surface Slot', '표면 제거', 'delete', (ctx) => isCanvas(ctx) && canvasSurfaces(obj(ctx)).length > 0, [given('index', -1)], (ctx, q) => {
    const o = obj(ctx);
    const p = o.dynamicPaint;
    const before = canvasSurfaces(o).length;
    const at = q.index >= 0 ? q.index : activeSurface(o);
    if (at >= before) return 'CANCELLED';
    reorderBaked(o, Array.from({ length: before }, (_, i) => i).filter((i) => i !== at), before);
    if (at > 0) p.more.splice(at - 1, 1);
    else {
      const [next, ...more] = p.more ?? [];
      o.dynamicPaint = next ? { role: 'CANVAS', ...next, more, ...(p.brush ? { brush: p.brush } : {}) } : { ...defaultDynamicPaint('CANVAS'), bare: true, ...(p.brush ? { brush: p.brush } : {}) };
    }
    o.dynamicPaint.activeSurface = Math.max(0, Math.min(at, before - 2));
    return undefined;
  });
  op('dpaint.output_toggle', 'Toggle Output Layer', '출력 켜고 끄기', 'attribute', (ctx) => isCanvas(ctx) && canvasSurfaces(obj(ctx)).length > 0, [choice('output', 'Output Toggle', '출력', 'A', ['A', 'B']), given('index', -1)], (ctx, q) => {
    const o = obj(ctx);
    const index = q.index >= 0 ? q.index : activeSurface(o);
    const s = canvasSurfaces(o)[index];
    const tail = index ? `.${String(index).padStart(3, '0')}` : '';
    if (s?.surface === 'WEIGHT') {
      if (q.output === 'B') return 'CANCELLED';
      const name = s.outputGroup ||= `dp_weight${tail}`;
      const groups = o.data.vgroups ??= [];
      const at = groups.findIndex((g) => g.name === name);
      if (at >= 0) groups.splice(at, 1); else groups.push({ name, w: o.data.verts.map(() => 0) });
      return undefined;
    }
    if (!s || s.surface === 'WAVE') return 'CANCELLED';
    const key = `output${q.output}`;
    const name = s[key] ||= `${q.output === 'A' ? 'dp_paintmap' : 'dp_wetmap'}${tail}`;
    if (o.data.attributes?.[name]) removeValue(o, name); else addValue(o, { name, domain: 'CORNER', type: 'BYTE_COLOR' });
    return undefined;
  });
  // The whole range, and, in the window, its pictures to where the user says.
  op('dpaint.bake', 'Bake Image Sequence', '이미지 시퀀스 베이크', 'image', (ctx) => isCanvas(ctx) && canvasSurfaces(obj(ctx)).length > 0, [given('index', -1), LIVE], (ctx, q) => {
    const o = obj(ctx);
    const index = q.index >= 0 ? q.index : activeSurface(o);
    const entry = cachedOf(ctx.doc, o).find((e) => e.kind === 'DYNAMIC_PAINT' && e.index === index);
    if (!entry) return 'CANCELLED';
    ensureCaches(entry);
    activeCacheOf(entry).baked = false;
    runCache(entry, { bake: true });
    if (q.live) ctx.app?.savePaintImages?.(o, index);
    return undefined;
  });

  // ── named settings
  for (const [kind, en, ko] of [['cloth', 'Cloth', '천'], ['fluid', 'Fluid', '유체'], ['hair_dynamics', 'Hair Dynamics', '헤어 다이내믹스']]) {
    const SYSTEM = given('system', 0);
    const holderOf = (ctx, p = {}) => PRESET_KINDS[kind].of(obj(ctx), p.system ?? Math.max(0, (obj(ctx)?.particles ?? []).findIndex((s) => s.kind === 'HAIR')));
    const id = kind === 'hair_dynamics' ? 'particle.hair_dynamics_preset' : `${kind}.preset`;
    op(`${id}_add`, `Add ${en} Preset`, `${ko} 프리셋 추가`, 'add', (ctx) => Boolean(holderOf(ctx)), [text('name', 'Name', '이름'), { ...bool('remove_name', 'Remove by Name', '이름으로 제거'), hidden: true }, { ...bool('remove_active', 'Remove Active', '지금 것 제거'), hidden: true }, SYSTEM], (ctx, p) => {
      const holder = holderOf(ctx, p);
      if (!holder) return 'CANCELLED';
      const ok = p.remove_name || p.remove_active ? removePreset(kind, p.name || presetNow(kind, holder)) : addPreset(kind, holder, p.name);
      return ok ? undefined : 'CANCELLED';
    }, { undo: false });
    op(`${id}_apply`, `Use ${en} Preset`, `${ko} 프리셋 사용`, 'check', (ctx) => Boolean(holderOf(ctx)), [given('name', Object.keys(PRESET_KINDS[kind].ready)[0]), SYSTEM], (ctx, p) => { const holder = holderOf(ctx, p); return holder && applyPreset(kind, holder, p.name) ? undefined : 'CANCELLED'; });
  }
}
export { hasData, isOwnPreset, presetNames, presetNow };
