// Picking from what is on the program's own screen: colours, colour bands, distances, objects, bones and other properties; and the small pictures of data-blocks.
import { findBlock, ID_KINDS } from '../core/datablocks.js';
import { activeObject, getObject, worldMatrix } from '../core/doc.js';
import { assetPreview } from '../core/assets.js';
import { contextValue } from '../core/contextops.js';
import { getOp, register } from '../core/ops.js';
import { given } from '../core/opprops.js';
import { encodePNGDataUrl } from '../core/paint.js';
import { Raycaster, Vector2 } from 'three';
import { h } from './dom.js';
import { colorAt as backdropColor } from './nodebackdrop.js';
import { propertyAt } from './propmenu.js';
import { t } from './i18n.js';

const toLight = (c) => c.map((x) => (x / 255) ** 2.2);
const toHex = (c) => `#${c.slice(0, 3).map((x) => Math.round(Math.max(0, Math.min(1, x)) ** (1 / 2.2) * 255).toString(16).padStart(2, '0')).join('')}`;
let one = null;
const ray = new Raycaster();
/** The colour (linear) seen at a place of the window: a canvas's own pixel, or the background of what is there. */
export function colorAt(doc, x, y) {
  const el = doc.elementFromPoint(x, y);
  if (!el) return null;
  if (el.matches('input[type=color]')) return [1, 3, 5].map((i) => (parseInt(el.value.slice(i, i + 2), 16) / 255) ** 2.2);
  const canvas = el.tagName === 'CANVAS' ? el : [...doc.elementsFromPoint(x, y)].find((e) => e.tagName === 'CANVAS');
  if (canvas?.width) {
    const r = canvas.getBoundingClientRect();
    one ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    one.canvas.width = 1; one.canvas.height = 1;
    one.clearRect(0, 0, 1, 1);
    try {
      one.drawImage(canvas, Math.min(canvas.width - 1, Math.max(0, Math.floor((x - r.left) / r.width * canvas.width))), Math.min(canvas.height - 1, Math.max(0, Math.floor((y - r.top) / r.height * canvas.height))), 1, 1, 0, 0, 1, 1);
      const d = one.getImageData(0, 0, 1, 1).data;
      if (d[3]) return toLight([d[0], d[1], d[2]]);
    } catch { /* a picture from elsewhere keeps its pixels */ }
  }
  for (let e = el; e; e = e.parentElement) { const m = getComputedStyle(e).backgroundColor.match(/[\d.]+/g)?.map(Number); if (m && (m.length < 4 || m[3] > 0)) return toLight(m.slice(0, 3)); }
  return null;
}

/** What each other part of the window needs of picking. */
export function connectEyedroppers(app) {
  /**
   * The pointer picks: `at(x, y, e)` tells what is under it as { text, color? } or null; `take(hit, e)` is given what was there when it was clicked. With `drag`,
   * everything passed while the button is down comes as a list; with `many` clicks go on until Enter.
   */
  app.eyedrop = ({ at, take, many = false, drag = false, done = () => {} }) => {
    const { doc } = app.pointer;
    const win = doc.defaultView;
    const chip = h('span', { className: 'drop-chip' }, h('i'), h('b'));
    const shade = h('div', { className: 'drop-layer', dataset: { testid: 'drop-layer' } }, chip);
    doc.querySelector('.app').append(shade);
    const look = (e) => { shade.style.display = 'none'; const hit = at(e.clientX, e.clientY, doc); shade.style.display = ''; return hit; };
    const hits = [];
    let down = false;
    const show = (e, hit) => {
      Object.assign(chip.style, { left: `${Math.min(win.innerWidth - 190, e.clientX + 14)}px`, top: `${Math.min(win.innerHeight - 34, e.clientY + 14)}px` });
      chip.firstChild.style.background = hit?.color ? toHex(hit.color) : 'transparent';
      chip.lastChild.textContent = hit?.text ?? t('Nothing to pick here', '고를 것이 없습니다');
      chip.classList.toggle('none', !hit);
    };
    const stop = (e) => { e.preventDefault(); e.stopPropagation(); };
    const end = (keep, e) => { for (const [k, f] of on) win.removeEventListener(k, f, true); shade.remove(); app.status(''); if (keep) { if (many || drag) take(hits, e); } done(keep); };
    const on = [
      ['pointermove', (e) => { stop(e); const hit = look(e); show(e, hit); if (drag && down && hit) hits.push(hit); }],
      ['pointerdown', (e) => {
        stop(e);
        if (e.button === 2) { end(false); return; }
        if (e.button) return;
        const hit = look(e);
        if (drag) { down = true; if (hit) hits.push(hit); return; }
        if (!hit) return;
        if (many) { hits.push(hit); app.status(t(`${hits.length} picked. Enter: done`, `${hits.length}개 골랐습니다. Enter: 완료`)); return; }
        end(false); take(hit, e);
      }],
      ['pointerup', (e) => { stop(e); if (drag && down) end(true, e); }],
      ['click', stop], ['contextmenu', stop],
      ['keydown', (e) => { stop(e); if (e.key === 'Escape') end(false); else if (e.key === 'Enter' && many) end(true, e); }],
    ];
    for (const [k, f] of on) win.addEventListener(k, f, true);
    app.status(many ? t('Click: pick   Enter: done   Esc: cancel', '클릭: 고르기   Enter: 완료   Esc: 취소') : t('Click: pick   Esc: cancel', '클릭: 고르기   Esc: 취소'));
    return true;
  };
  app.colorUnder = (x, y, doc = app.pointer.doc) => {
    const light = pictureAt(x, y, doc);
    if (light) return { color: light, text: light.map((v) => Number(v.toPrecision(5))).join('  ') };
    const color = colorAt(doc, x, y);
    return color && { color, text: toHex(color) };
  };
  /** Over a picture in the Image Editor or behind the compositor's nodes: the light of that pixel, not what the screen makes of it. */
  const pictureAt = (x, y, doc) => {
    const el = doc.elementFromPoint(x, y);
    const m = el && app.screens.mounted.find((e) => e.root.contains(el) && ['image', 'uv', 'nodes'].includes(e.type));
    if (!m) return null;
    const { api } = m.instance;
    if (m.type === 'nodes') {
      if (el.closest('.node, button, input, select, .side-panel, .area-header') || !api.backdrop?.image()) return null;
      const r = api.backdrop.el.getBoundingClientRect();
      if (!api.backdrop.place()) return null;
      const hit = backdropColor(api.backdrop.image(), api.backdrop.share(x - r.left, y - r.top));
      return hit && hit.value.slice(0, 3);
    }
    return el.closest('button, input, select, .side-panel, .area-header') ? null : api.lightAt?.(x, y) ?? null;
  };
  const viewAt = (x, y) => app.screens.mounted.find((m) => { if (m.type !== 'view3d') return false; const r = m.root.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; });
  const inView = (m, x, y) => { const r = m.instance.api.renderer.domElement.getBoundingClientRect(); return [x - r.left, y - r.top]; };
  /** The object under the pointer, in a view or in the outliner. */
  app.objectUnder = (x, y, doc) => {
    const el = doc.elementFromPoint(x, y);
    const row = el?.closest('.outliner [data-at]');
    if (row) { const item = app.editorsOf('outliner').flatMap((e) => (e.api.root.contains(row) ? e.api.rows() : []))[Number(row.dataset.at)]; const o = item?.kind === 'object' ? getObject(app.doc, item.id) : null; return o && { id: o.id, text: o.name }; }
    const m = viewAt(x, y);
    const id = m && m.instance.api.pickObjects(...inView(m, x, y))[0];
    const o = id && getObject(app.doc, id.id ?? id);
    return o ? { id: o.id, text: o.name } : null;
  };
  /** How far what is under the pointer lies from a camera's place (or the view's). */
  app.depthUnder = (x, y) => {
    const m = viewAt(x, y);
    if (!m) return null;
    const { api } = m.instance;
    const { width, height } = api.renderer.domElement.getBoundingClientRect();
    const [px, py] = inView(m, x, y);
    ray.setFromCamera(new Vector2(px / width * 2 - 1, 1 - py / height * 2), api.camera());
    const hit = ray.intersectObjects(api.sync.pickables().filter((o) => o.isMesh), false)[0];
    if (!hit) return null;
    const cam = getObject(app.doc, app.doc.activeCamera);
    const own = activeObject(app.doc)?.type === 'CAMERA' ? activeObject(app.doc) : cam;
    const p = hit.point.toArray ? hit.point.toArray() : hit.point;
    // Along the way the camera looks, as the focus distance is measured.
    const e = own ? worldMatrix(app.doc, own).elements : null;
    const d = e ? -((p[0] - e[12]) * e[8] + (p[1] - e[13]) * e[9] + (p[2] - e[14]) * e[10]) / Math.hypot(e[8], e[9], e[10]) : hit.distance;
    return { depth: d, text: `${d.toFixed(3)} m` };
  };
  app.boneUnder = (x, y, doc) => {
    const row = doc.elementFromPoint(x, y)?.closest('.outliner [data-at]');
    if (row) { const item = app.editorsOf('outliner').flatMap((e) => (e.api.root.contains(row) ? e.api.rows() : []))[Number(row.dataset.at)]; return /bone/.test(item?.kind ?? '') ? { bone: item.name, text: item.name } : null; }
    const m = viewAt(x, y);
    if (!m) return null;
    const [px, py] = inView(m, x, y);
    let best = null;
    for (const o of app.doc.objects.filter((b) => b.type === 'ARMATURE' && !b.hide)) {
      const matrix = worldMatrix(app.doc, o);
      for (const b of o.data.bones ?? []) {
        const ends = m.instance.api.bones?.ends?.(o, b) ?? [b.head, b.tail];
        const [p, q] = ends.map((v) => m.instance.api.project(apply(matrix.elements, v)));
        if (!p || !q) continue;
        const [dx, dy] = [q.x - p.x, q.y - p.y];
        const k = Math.max(0, Math.min(1, ((px - p.x) * dx + (py - p.y) * dy) / (dx * dx + dy * dy || 1)));
        const d = Math.hypot(px - p.x - dx * k, py - p.y - dy * k);
        if (d < 14 && (!best || d < best.d)) best = { d, bone: b.name, object: o.id, text: `${o.name} › ${b.name}` };
      }
    }
    return best;
  };
  /** The property whose field is clicked. */
  app.ctx.pickProperty = (take) => app.eyedrop({
    at: (x, y, doc) => { const el = doc.elementFromPoint(x, y)?.closest('[data-prop]'); if (!el?._prop) return null; const rows = el.classList.contains('vec-field') ? [...el.children] : null; const at = propertyAt(app.doc, el._prop, rows ? rows.findIndex((r) => { const b = r.getBoundingClientRect(); return y >= b.top && y <= b.bottom && x >= b.left && x <= b.right; }) : -1); return at && { at, text: at.path }; },
    take: (hit) => take(hit.at),
  });
  /** E over a field picks for that field. */
  app.dropKey = (e) => {
    if (e.key.toLowerCase() !== 'e' || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return false;
    const el = app.pointer.el?.isConnected ? app.pointer.el : null;
    const id = fieldOf(app, el);
    if (!id) return false;
    app.op(id);
    return true;
  };
  app.fieldDropper = (el) => fieldOf(app, el);
  /** An asset's own small picture. */
  app.previewRows = (asset) => {
    const at = { id_type: asset.kind, id_name: asset.id, kind: asset.kind, id: asset.id };
    const row = (id, label) => ({ label, icon: getOp(id).icon, op: id, testid: `asset-${id}`, onClick: () => app.op(id, at) });
    return [
      null, row('ed.lib_id_generate_preview', t('Generate Preview', '미리보기 만들기')), row('ed.lib_id_generate_preview_from_object', t('Preview from Active Object', '활성 오브젝트로 미리보기')), row('ed.lib_id_load_custom_preview', t('Preview from a Picture...', '그림을 미리보기로...')),
      ...(asset.preview ? [row('ed.lib_id_remove_preview', t('Remove Preview', '미리보기 제거'))] : []),
    ];
  };
}
const apply = (e, v) => [0, 1, 2].map((k) => e[k] * v[0] + e[4 + k] * v[1] + e[8 + k] * v[2] + e[12 + k]);
/** Which eyedropper a field takes. */
function fieldOf(app, el) {
  if (el?.closest?.('input[type=color]')) return 'ui.eyedropper_color';
  if (el?.closest?.('.ramp-track')) return 'ui.eyedropper_colorramp';
  const select = el?.closest?.('select');
  if (select && objectsIn(app, select)) return 'ui.eyedropper_id';
  if (select && bonesIn(app, select)) return 'ui.eyedropper_bone';
  if (el?.closest?.('[data-prop]')?._prop && /dofFocus$/.test(el.closest('[data-prop]')._prop.key)) return 'ui.eyedropper_depth';
  return null;
}
const objectsIn = (app, select) => [...select.options].some((o) => o.value && getObject(app.doc, o.value));
const bonesIn = (app, select) => { const names = new Set(app.doc.objects.flatMap((o) => (o.type === 'ARMATURE' ? (o.data.bones ?? []).map((b) => b.name) : []))); return [...select.options].some((o) => names.has(o.value)); };
/** A field that a panel may draw again before something is picked: where it is found then. */
const places = new WeakMap();
const lasting = (el) => { if (el?.dataset.testid) { const root = el.closest('.area, .popup') ?? el.ownerDocument.body; const find = () => [...root.querySelectorAll(`[data-testid="${CSS.escape(el.dataset.testid)}"]`)]; places.set(el, [find, find().indexOf(el)]); } return el; };
const give = (held, value) => {
  const [find, n] = places.get(held) ?? [];
  const el = held.isConnected ? held : find?.()[n];
  if (!el) return;
  if (Array.isArray(value)) { if (!el.dispatchEvent(new CustomEvent('pickcolor', { detail: value.slice(0, 3), cancelable: true }))) return; value = toHex(value); }
  el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
};
/** Places along a line drawn over the screen become stops: the colours passed, thinned out to what a band needs. */
export function bandOf(colors, most = 32) {
  const list = colors.filter((c, i) => !i || c.some((x, k) => Math.abs(x - colors[i - 1][k]) > 1e-4));
  if (list.length < 2) return list.map((color) => ({ pos: 0, color }));
  const keep = new Set([0, list.length - 1]);
  const off = (a, b) => { let [far, at] = [0.02, -1]; for (let i = a + 1; i < b; i++) { const f = (i - a) / (b - a); const d = Math.max(...list[i].map((x, k) => Math.abs(x - list[a][k] - (list[b][k] - list[a][k]) * f))); if (d > far) [far, at] = [d, i]; } return [far, at]; };
  while (keep.size < Math.min(most, list.length)) {
    const s = [...keep].sort((a, b) => a - b);
    let best = [0, -1];
    for (let i = 0; i + 1 < s.length; i++) { const r = off(s[i], s[i + 1]); if (r[1] >= 0 && r[0] > best[0]) best = r; }
    if (best[1] < 0) break;
    keep.add(best[1]);
  }
  return [...keep].sort((a, b) => a - b).map((i) => ({ pos: i / (list.length - 1), color: list[i] }));
}

export function registerEyedropperOps(app) {
  const { ctx } = app;
  const op = (id, en, ko, exec, props = [], more = {}) => register({ id, en, ko, icon: 'eyedropper', undo: false, props, exec: (_, p) => (exec(p) === false ? 'CANCELLED' : undefined), ...more });
  const under = (selector) => { const el = app.pointer.el; return el?.isConnected ? el.closest(selector) : null; };
  const PLACE = { name: 'at', type: 'any', def: null, hidden: true };
  /** With `at` [x, y] the place is told instead of clicked. */
  const pick = (p, get, take) => { if (p.at) { const hit = get(p.at[0], p.at[1], app.pointer.doc); if (!hit) return false; take(hit); return true; } return app.eyedrop({ at: get, take }); };
  const goal = (path) => { const at = path ? contextValue(ctx, path) : null; return at && !at.readOnly ? at : null; };

  op('ui.eyedropper_color', 'Eyedropper', '색 스포이트', (p) => {
    const at = goal(p.prop_data_path);
    const field = at ? null : lasting(under('input[type=color]'));
    if (!at && !field) return false;
    return pick(p, (x, y, doc) => app.colorUnder(x, y, doc), (hit) => { if (at) { const was = at.value; at.set(hit.color.concat(Array.isArray(was) ? was.slice(3) : [])); app.commit(t('Eyedropper', '색 스포이트')); } else give(field, hit.color); });
  }, [given('prop_data_path', ''), PLACE]);
  const bandNode = () => under('.ramp-track')?._node ?? null;
  const putBand = (node, colors) => { const stops = bandOf(colors); if (!stops.length) return; node.values.stops = stops; app.commit(t('Color Ramp', '색 띠')); };
  op('ui.eyedropper_colorramp', 'Eyedropper Colorband', '색 띠 스포이트', (p) => { const node = bandNode(); if (!node) return false; if (p.colors) { putBand(node, p.colors); return true; } return app.eyedrop({ drag: true, at: (x, y, doc) => app.colorUnder(x, y, doc), take: (hits) => putBand(node, hits.map((x) => x.color)) }); }, [{ name: 'colors', type: 'any', def: null, hidden: true }]);
  op('ui.eyedropper_colorramp_point', 'Eyedropper Colorband (Points)', '색 띠 스포이트 (점마다)', (p) => {
    const node = bandNode();
    if (!node) return false;
    const put = (colors) => { if (!colors.length) return; node.values.stops = colors.map((color, i) => ({ pos: colors.length > 1 ? i / (colors.length - 1) : 0, color })); app.commit(t('Color Ramp', '색 띠')); };
    if (p.colors) { put(p.colors); return true; }
    return app.eyedrop({ many: true, at: (x, y, doc) => app.colorUnder(x, y, doc), take: (hits) => put(hits.map((x) => x.color)) });
  }, [{ name: 'colors', type: 'any', def: null, hidden: true }]);
  op('ui.eyedropper_depth', 'Eyedropper Depth', '거리 스포이트', (p) => {
    const cam = activeObject(app.doc)?.type === 'CAMERA' ? activeObject(app.doc) : getObject(app.doc, app.doc.activeCamera);
    const at = goal(p.prop_data_path) ?? (cam && { set: (v) => { cam.data.dofFocus = v; } });
    if (!at) return false;
    return pick(p, (x, y) => app.depthUnder(x, y), (hit) => { at.set(hit.depth); app.commit(t('Eyedropper Depth', '거리 스포이트')); });
  }, [given('prop_data_path', ''), PLACE]);
  const toField = (get, value, has) => (p) => { const field = lasting(under('select')); if (!field || !has(app, field)) return false; return pick(p, (x, y, doc) => { const hit = get(x, y, doc); return hit && [...field.options].some((o) => o.value === value(hit)) ? hit : null; }, (hit) => give(field, value(hit))); };
  op('ui.eyedropper_id', 'Eyedropper Data-Block', '오브젝트 스포이트', toField((...a) => app.objectUnder(...a), (hit) => hit.id, objectsIn), [PLACE]);
  op('ui.eyedropper_bone', 'Eyedropper Bone', '본 스포이트', toField((...a) => app.boneUnder(...a), (hit) => hit.bone, bonesIn), [PLACE]);
  /** The grease pencil's eyedropper (core/gpencilpaintops.js) takes a colour: asked for without one, the pointer gives it first. */
  app.pickFirst = (id, p) => id === 'ui.eyedropper_grease_pencil_color' && !p.color && !p.location && app.canRun(id) && app.eyedrop({ at: (x, y, doc) => app.colorUnder(x, y, doc), take: ({ color }) => app.op(id, { ...p, color }) });
  // ─────────────── pictures of data-blocks
  const named = (p) => { if (p.id_type) { const item = findBlock(app.doc, p.id_type, p.id_name); return item && [p.id_type, item]; } return ctx.blockAt() ?? (activeObject(app.doc) && ['OBJECT', activeObject(app.doc)]); };
  const NAMED = [given('id_type', ''), given('id_name', '')];
  const draw = (kind, item) => {
    if (kind !== 'OBJECT' && kind !== 'MATERIAL') return false;
    const plain = (m) => { const { id, asset, preview, ...rest } = structuredClone(m); void id; void asset; void preview; return rest; };
    if (kind === 'OBJECT') { const { id, parent, parentInverse, asset, anim, cache, preview, ...rest } = structuredClone(item); void id; void parent; void parentInverse; void asset; void anim; void cache; void preview; return encodePNGDataUrl(assetPreview({ kind, object: { ...rest, materials: (item.materials ?? []).map((x) => { const m = app.doc.materials.find((y) => y.id === x); return m ? plain(m) : null; }) } })); }
    return encodePNGDataUrl(assetPreview({ kind, material: plain(item) }));
  };
  const pictured = (p) => { const x = named(p); return Boolean(x) && ['OBJECT', 'MATERIAL'].includes(x[0]); };
  const save = (item, url) => { if (!url) return false; item.preview = url; app.commit(t('Preview', '미리보기')); return true; };
  op('ed.lib_id_generate_preview', 'Generate Preview', '미리보기 만들기', (p) => { const x = named(p); return pictured(p) && save(x[1], draw(...x)); }, NAMED, { icon: 'render', poll: () => pictured({}) });
  op('ed.lib_id_generate_preview_from_object', 'Generate Preview from Object', '활성 오브젝트로 미리보기 만들기', (p) => { const x = named(p); const o = activeObject(app.doc); return Boolean(x && o) && save(x[1], draw('OBJECT', o)); }, NAMED, { icon: 'object', poll: () => Boolean(activeObject(app.doc) && named({})) });
  op('ed.lib_id_load_custom_preview', 'Load Custom Preview', '그림을 미리보기로', (p) => {
    const x = named(p);
    if (!x) return false;
    if (p.picture) return save(x[1], p.picture);
    const input = h('input', { type: 'file', accept: 'image/*', onChange: async () => { const f = input.files[0]; if (!f) return; const bitmap = await createImageBitmap(f); const c = h('canvas', { width: 128, height: 128 }); const k = Math.min(128 / bitmap.width, 128 / bitmap.height); c.getContext('2d').drawImage(bitmap, (128 - bitmap.width * k) / 2, (128 - bitmap.height * k) / 2, bitmap.width * k, bitmap.height * k); save(x[1], c.toDataURL('image/png')); } });
    input.click();
    return true;
  }, [...NAMED, given('picture', '')], { icon: 'image', poll: () => Boolean(named({})) });
  op('wm.previews_ensure', 'Refresh Data-Block Previews', '애셋 미리보기 모두 만들기', () => {
    const list = ['OBJECT', 'MATERIAL'].flatMap((kind) => ID_KINDS[kind].list(app.doc).filter((x) => x.asset && !x.preview).map((x) => [kind, x]));
    for (const [kind, item] of list) { const url = draw(kind, item); if (url) item.preview = url; }
    if (list.length) app.commit(t('Previews', '미리보기'));
    app.say(t(`${list.length} made`, `${list.length}개 만들었습니다`));
    return list.length > 0;
  }, [], { icon: 'render' });
}
