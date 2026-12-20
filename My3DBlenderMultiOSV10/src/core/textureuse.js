// Where textures are read from: by modifiers, at the places of a mesh's points; and the operators that make, name and take away texture data blocks.
import { Matrix4, Vector3 } from 'three';
import { activeObject, newId } from './doc.js';
import { defaultSlot } from './particletex.js';
import { TEXTURE_TYPES, findTexture, textureSampler } from './textures.js';

/** Where each point of a mesh lies on a UV map (the active one without a name), as a place in the square from −1 to 1; null without one. */
function mapPlaces(mesh, name) {
  const layer = name ? (mesh.uvLayers ?? []).find((l) => l.name === name) : null;
  const uvs = layer?.uvs ?? mesh.uvs;
  if (!uvs) return null;
  const out = new Array(mesh.verts.length).fill(null);
  mesh.faces.forEach((face, f) => face.forEach((v, k) => { const uv = uvs[f]?.[k]; if (uv && !out[v]) out[v] = [uv[0] * 2 - 1, uv[1] * 2 - 1, 0]; }));
  return out;
}

/**
 * The texture of a modifier for the points of a mesh: null when it has none, or (i, co) → { r, g, b, a, intensity } for point `i`, at `co` in the object's
 * own space. `space`: the object's matrix; `matrixInLocal(id, bone)`: another object's, seen from it.
 */
export function modifierTexture(doc, mod, mesh, { space, matrixInLocal }, images = null) {
  const look = mod.texture ? textureSampler(doc, images, mod.texture) : null;
  if (!look) return null;
  if (mod.textureCoords === 'UV') {
    const places = mapPlaces(mesh, mod.textureUv);
    if (places) return (i) => { const p = places[i]; return p ? look(p[0], p[1], p[2]) : look(0, 0, 0); };
  }
  const there = mod.textureCoords === 'OBJECT' && mod.textureObject ? matrixInLocal(mod.textureObject, mod.textureBone) : null;
  const to = mod.textureCoords === 'GLOBAL' ? space : there ? new Matrix4().fromArray(there).invert() : null;
  if (!to) return (_, co) => look(co[0], co[1], co[2]);
  const p = new Vector3();
  return (_, co) => { p.set(co[0], co[1], co[2]).applyMatrix4(to); return look(p.x, p.y, p.z); };
}

/** Every place in the document that names a texture: [holder, key, what it is called]. */
export function textureUsers(doc) {
  const out = [];
  for (const o of new Set([...doc.objects, ...(doc.scenes ?? []).flatMap((s) => s.state?.objects ?? [])])) {
    for (const m of o.modifiers ?? []) for (const key of ['texture', 'maskTexture']) if (m[key]) out.push([m, key, `${o.name} › ${m.name ?? m.type}`]);
    if (o.field?.texture) out.push([o.field, 'texture', `${o.name} › Force Field`]);
    for (const s of o.particles ?? []) for (const slot of s.textures ?? []) if (slot.texture) out.push([slot, 'texture', `${o.name} › ${s.name}`]);
  }
  return out;
}

const free = (doc, name) => {
  const taken = new Set((doc.textures ?? []).map((x) => x.name));
  if (!taken.has(name)) return name;
  const stem = name.replace(/\.\d{3}$/, '');
  for (let i = 1; ; i++) { const n = `${stem}.${String(i).padStart(3, '0')}`; if (!taken.has(n)) return n; }
};
/** A new block in the document. */
export function addTexture(doc, { type = 'CLOUDS', name = 'Texture', ...settings } = {}) {
  const block = { ...structuredClone(settings), id: newId('tex'), name: free(doc, name), type };
  (doc.textures ??= []).push(block);
  return block;
}
export const activeTexture = (doc) => findTexture(doc, doc.activeTexture) ?? doc.textures?.[0] ?? null;
const chosen = (doc, id) => findTexture(doc, id) ?? (id ? null : activeTexture(doc));

export function registerTextureOps(register) {
  const has = (ctx) => Boolean(activeTexture(ctx.doc));
  const id = { name: 'id', en: 'Texture', ko: '텍스처', type: 'string', def: '', hidden: true };
  register({
    id: 'texture.new', en: 'New Texture', ko: '새 텍스처', icon: 'texture',
    props: [{ name: 'type', en: 'Type', ko: '종류', type: 'enum', def: 'CLOUDS', options: TEXTURE_TYPES }, { name: 'name', en: 'Name', ko: '이름', type: 'string', def: 'Texture' }],
    exec: (ctx, p) => { ctx.doc.activeTexture = addTexture(ctx.doc, { type: TEXTURE_TYPES.includes(p.type) ? p.type : 'CLOUDS', name: p.name || 'Texture' }).id; },
  });
  register({
    id: 'texture.duplicate', en: 'Duplicate Texture', ko: '텍스처 복제', icon: 'duplicate', poll: has, props: [id],
    exec: (ctx, p) => { const from = chosen(ctx.doc, p.id); if (!from) return 'CANCELLED'; ctx.doc.activeTexture = addTexture(ctx.doc, from).id; return undefined; },
  });
  register({
    id: 'texture.rename', en: 'Rename Texture', ko: '텍스처 이름 바꾸기', icon: 'rename', poll: has, props: [id, { name: 'name', en: 'Name', ko: '이름', type: 'string', def: '' }],
    exec: (ctx, p) => {
      const block = chosen(ctx.doc, p.id);
      const name = String(p.name ?? '').trim();
      if (!block || !name || name === block.name) return 'CANCELLED';
      block.name = free(ctx.doc, name);
      return undefined;
    },
  });
  register({
    id: 'texture.delete', en: 'Delete Texture', ko: '텍스처 삭제', icon: 'delete', poll: has, props: [id],
    exec: (ctx, p) => {
      const block = chosen(ctx.doc, p.id);
      if (!block) return 'CANCELLED';
      // Whoever used it has none now.
      for (const [holder, key] of textureUsers(ctx.doc)) if (holder[key] === block.id) holder[key] = '';
      const at = ctx.doc.textures.indexOf(block);
      ctx.doc.textures.splice(at, 1);
      ctx.doc.activeTexture = (ctx.doc.textures[at] ?? ctx.doc.textures[at - 1])?.id ?? null;
      return undefined;
    },
  });
  register({
    id: 'texture.select', en: 'Choose Texture', ko: '텍스처 고르기', undo: false, poll: has, props: [id],
    exec: (ctx, p) => { if (!findTexture(ctx.doc, p.id) || ctx.doc.activeTexture === p.id) return 'CANCELLED'; ctx.doc.activeTexture = p.id; return undefined; },
  });

  // The textures of a particle system.
  const systemOf = (ctx, p) => activeObject(ctx.doc)?.particles?.[p.system];
  const number = (name, en, ko, def = 0) => ({ name, en, ko, type: 'int', def });
  const system = number('system', 'System', '시스템');
  const index = number('index', 'Index', '순서');
  const hasSystem = (ctx) => (activeObject(ctx.doc)?.particles?.length ?? 0) > 0;
  const slotted = (act) => (ctx, p) => { const held = systemOf(ctx, p); if (!held) return 'CANCELLED'; held.textures ??= []; return act(ctx, held, p) === false ? 'CANCELLED' : undefined; };
  register({
    id: 'particle.texture_slot_add', en: 'Add Particle Texture', ko: '파티클 텍스처 추가', icon: 'add', poll: hasSystem, props: [system, id],
    // A hair has no time to come out: there the first thing to change is its length.
    exec: slotted((ctx, held, p) => { held.textures.push({ ...defaultSlot(), ...(held.kind === 'HAIR' ? { time: false, length: true } : {}), texture: (findTexture(ctx.doc, p.id) ?? activeTexture(ctx.doc))?.id ?? '' }); }),
  });
  register({
    id: 'particle.texture_slot_remove', en: 'Remove Particle Texture', ko: '파티클 텍스처 제거', icon: 'delete', poll: hasSystem, props: [system, index],
    exec: slotted((ctx, held, p) => held.textures.splice(p.index, 1).length > 0),
  });
  register({
    id: 'particle.texture_slot_move', en: 'Move Particle Texture', ko: '파티클 텍스처 이동', poll: hasSystem, props: [system, index, number('by', 'By', '이동', 1)],
    exec: slotted((ctx, held, p) => { const to = p.index + p.by; if (!held.textures[p.index] || !held.textures[to]) return false; held.textures.splice(to, 0, ...held.textures.splice(p.index, 1)); return true; }),
  });
}
