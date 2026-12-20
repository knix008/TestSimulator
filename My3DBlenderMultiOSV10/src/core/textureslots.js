// The textures of a particle system, one above the other: taking one along, laying it into another place, and changing the order.
import { active, choice, given } from './opprops.js';

let kept = null;
/** { system, list, index } of a particle system's textures. */
function slots(ctx, p = {}) {
  const obj = active(ctx);
  const n = p.system >= 0 ? p.system : obj?.activeParticles ?? 0;
  const system = obj?.particles?.[n] ?? obj?.particles?.[0];
  return system ? { system, list: system.textures ?? [], index: p.index >= 0 ? p.index : system.activeTexture ?? 0 } : null;
}
export function registerTextureSlotOps(register) {
  const props = [given('system', -1), given('index', -1)];
  const held = (ctx) => { const s = slots(ctx); return Boolean(s?.list[s.index]); };
  const op = (id, en, ko, icon, more, poll, exec, extra = {}) => register({ id: `texture.${id}`, en, ko, icon, props: [...more, ...props], poll, exec: (ctx, p) => { const s = slots(ctx, p); return s && exec(s, p) !== false ? undefined : 'CANCELLED'; }, ...extra });
  op('slot_copy', 'Copy Texture Slot Settings', '텍스처 슬롯 설정 복사', 'copy', [], held, ({ list, index }) => { if (!list[index]) return false; kept = structuredClone(list[index]); return true; }, { undo: false });
  op('slot_paste', 'Paste Texture Slot Settings', '텍스처 슬롯 설정 붙여넣기', 'paste', [], (ctx) => Boolean(kept && slots(ctx)), ({ system, index }) => {
    system.textures ??= [];
    const at = Math.min(index, system.textures.length);
    const id = system.textures[at]?.id;
    system.textures[at] = { ...structuredClone(kept), ...(id === undefined ? {} : { id }) };
    system.activeTexture = at;
    return true;
  });
  op('slot_move', 'Move Texture Slot', '텍스처 슬롯 옮기기', 'up', [choice('type', 'Direction', '방향', 'UP', ['UP', 'DOWN'])], held, ({ system, list, index }, p) => {
    const to = index + (p.type === 'DOWN' ? 1 : -1);
    if (!list[index] || !list[to]) return false;
    [list[index], list[to]] = [list[to], list[index]];
    system.activeTexture = to;
    return true;
  });
}
