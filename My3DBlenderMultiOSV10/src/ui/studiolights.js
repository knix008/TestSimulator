// Lights for looking at a scene while it is worked on: studio lights of one's own and matcaps for solid shading, pictures of surroundings for the material
// preview. The lights are settings (`studioLights` [{ id, name, lamps, ambient }], `studioEdit` { on, lamps, ambient }: the ones being made); pictures are
// kept in the program's own storage. A view says which it uses: state.studio (a light's id), state.matcap ('own:' + id), state.surround (a picture's id).
import * as THREE from 'three';
import { LAMPS, LIGHT_GLSL, cleanLight, lightBall, lightNumbers, readLight, standardLight, writeLight } from '../core/studiolight.js';
import { lightOf, pictureKind, readPicture } from '../core/picturefile.js';
import { register } from '../core/ops.js';
import { choice, freeName, given, text as words } from '../core/opprops.js';
import { isTauri, saveTextFile } from '../platform/native.js';
import { showError } from './dialogs.js';
import { h } from './dom.js';
import { t } from './i18n.js';
import { icon } from './icons.js';
import { pickFiles } from './imagefiles.js';
import { button, colorField, numField, select, textField, toggle } from './widgets.js';

const PICTURES = ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'exr', 'hdr', 'tif', 'tiff', 'tga'];
const MOST = 64 * 1048576;
const toShown = (x) => (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055);

// ─────────────── the pictures: { id, type: 'MATCAP' | 'WORLD', name, thumb, bytes }
let opened = null;
const store = () => (opened ??= new Promise((resolve, reject) => {
  const r = indexedDB.open('my3d-lights', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('pictures', { keyPath: 'id' });
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
}));
const ask1 = (mode, what) => store().then((db) => new Promise((resolve, reject) => { const r = what(db.transaction('pictures', mode).objectStore('pictures')); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); }));

/** A picture file as linear numbers, the top line first: { width, height, data }. */
async function readLightPicture(bytes) {
  const { mime } = pictureKind(bytes);
  let picture;
  if (mime) {
    const image = await createImageBitmap(new Blob([bytes], { type: mime }));
    const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
    const g = canvas.getContext('2d', { willReadFrequently: true });
    g.drawImage(image, 0, 0);
    picture = { width: image.width, height: image.height, rgba: g.getImageData(0, 0, image.width, image.height).data };
  } else picture = readPicture(bytes);
  const { width, height, rgba } = picture;
  const light = lightOf(picture);
  if (light) return { width, height, data: light };
  const table = Float32Array.from({ length: 256 }, (_, i) => { const c = i / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return { width, height, data: Float32Array.from(rgba, (x, i) => (i % 4 < 3 ? table[x] : x / 255)) };
}
/** Halves a picture until neither side is longer than `most`. */
function smaller({ width, height, data }, most) {
  let p = { width, height, data };
  while (Math.max(p.width, p.height) > most && Math.min(p.width, p.height) > 1) {
    const [w, high] = [p.width >> 1, p.height >> 1];
    const out = new Float32Array(w * high * 4);
    for (let j = 0; j < high; j++) for (let i = 0; i < w; i++) for (let c = 0; c < 4; c++) {
      const a = (j * 2 * p.width + i * 2) * 4 + c;
      const b = a + p.width * 4;
      out[(j * w + i) * 4 + c] = (p.data[a] + p.data[a + 4] + p.data[b] + p.data[b + 4]) / 4;
    }
    p = { width: w, height: high, data: out };
  }
  return p;
}
/** For the card: the lowest line first, in half numbers, which every card can smooth between. */
function textureOf({ width, height, data }) {
  const half = new Uint16Array(data.length);
  const line = width * 4;
  for (let j = 0; j < height; j++) for (let i = 0; i < line; i++) half[(height - 1 - j) * line + i] = THREE.DataUtils.toHalfFloat(Math.max(0, Math.min(65000, data[j * line + i])));
  const map = new THREE.DataTexture(half, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
  return Object.assign(map, { magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, needsUpdate: true });
}
function ball(light, size) {
  const c = h('canvas', { width: size, height: size });
  c.getContext('2d').putImageData(new ImageData(lightBall(light, size), size, size), 0, 0);
  return c;
}
function thumbOf(picture) {
  const p = smaller(picture, 96);
  const c = Object.assign(document.createElement('canvas'), { width: p.width, height: p.height });
  c.getContext('2d').putImageData(new ImageData(Uint8ClampedArray.from(p.data, (x, i) => 255 * (i % 4 < 3 ? toShown(x) : x)), p.width, p.height), 0, 0);
  return c.toDataURL('image/png');
}

export function registerStudioLights(app) {
  const { settings } = app;
  const lights = () => (settings.studioLights ??= []);
  const edit = () => (settings.studioEdit ??= { on: false, ...cleanLight(standardLight()) });
  let pictures = [];
  const maps = new Map(); // picture id → texture, or null while it is being read
  const views = () => app.editorsOf('view3d').map((v) => v.api).filter((x) => x?.state);
  const redraw = () => { for (const v of views()) v.redraw?.(); app.invalidate(); };
  const bad = (en, ko) => (error) => showError(t(en, ko), error?.message ?? error);
  ask1('readonly', (s) => s.getAll()).then((all) => { pictures = all.map(({ bytes, ...x }) => ({ ...x, size: bytes.length })); if (pictures.length) redraw(); }).catch(() => { /* no storage: no pictures */ });

  function mapFor(id) {
    if (maps.has(id)) return maps.get(id);
    if (!pictures.some((x) => x.id === id)) return null;
    maps.set(id, null);
    ask1('readonly', (s) => s.get(id)).then(async (x) => { maps.set(id, textureOf(smaller(await readLightPicture(x.bytes), x.type === 'MATCAP' ? 1024 : 2048))); redraw(); }).catch(bad('The picture could not be read', '그림을 읽을 수 없습니다'));
    return null;
  }

  // ─────────────── drawing

  const each = (make) => ({ value: Array.from({ length: LAMPS }, make) });
  const uniforms = { studioWay: each(() => new THREE.Vector4()), studioColor: each(() => new THREE.Vector3()), studioShine: each(() => new THREE.Vector3()), studioAmbient: { value: new THREE.Vector3() } };
  /** Puts other lines into the program of a material; one that does not have the place any more is said, not passed by. */
  const rewrite = (m, name, swaps, more = {}) => {
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, more);
      for (const [a, b] of swaps) { if (!shader.fragmentShader.includes(a)) throw new Error('The place for studio lights is missing in the shader'); shader.fragmentShader = shader.fragmentShader.replace(a, () => b); }
    };
    m.customProgramCacheKey = () => name;
    return m;
  };
  const made = new Map();
  /** The material that a kind of mesh is drawn with; the lamps' numbers are shared and set before each drawing. */
  function lit(xray, colors) {
    const key = `${xray}|${colors}`;
    if (!made.has(key)) {
      made.set(key, rewrite(new THREE.MeshMatcapMaterial({ color: colors ? 0xffffff : 0xcfcfcf, vertexColors: colors, side: THREE.DoubleSide, transparent: xray, opacity: xray ? 0.45 : 1, depthWrite: !xray }), 'studio-light', [
        ['void main() {', `${LIGHT_GLSL.head}\nvoid main() {`],
        ['vec3 outgoingLight = diffuseColor.rgb * matcapColor.rgb;', `${LIGHT_GLSL.body}\n  vec3 outgoingLight = diffuseColor.rgb * studioLit + studioGloss;`],
      ], uniforms));
    }
    return made.get(key);
  }
  const clays = new Map();
  function clay(id, flip, xray) {
    const matcap = mapFor(id);
    if (!matcap) return null;
    const key = `${id}|${flip}|${xray}`;
    if (!clays.has(key)) {
      const m = new THREE.MeshMatcapMaterial({ matcap, side: THREE.DoubleSide, transparent: xray, opacity: xray ? 0.5 : 1, depthWrite: !xray });
      clays.set(key, flip ? rewrite(m, 'clay-flip', [['texture2D( matcap, uv )', 'texture2D( matcap, vec2( 1.0 - uv.x, uv.y ) )']]) : m);
    }
    return clays.get(key);
  }
  const lightOfView = (state) => (edit().on ? settings.studioEdit : lights().find((x) => x.id === state.studio) ?? null);
  const around = new WeakMap(); // a view's maker of surroundings → { id: what it made }

  const api = app.studioLights = {
    get pictures() { return pictures; },
    /** What solid shading draws a mesh with instead of the plain material: a function of that material, or null. */
    solid(state) {
      if (state.matcap?.startsWith('own:')) { const m = clay(state.matcap.slice(4), Boolean(state.matcapFlip), Boolean(state.xray)); return m && (() => m); }
      if (state.matcap) return null;
      const light = lightOfView(state);
      if (!light) return null;
      const n = lightNumbers(light);
      for (let i = 0; i < LAMPS; i++) { uniforms.studioWay.value[i].set(...n.way[i]); uniforms.studioColor.value[i].set(...n.color[i]); uniforms.studioShine.value[i].set(...n.shine[i]); }
      uniforms.studioAmbient.value.set(...n.ambient);
      return (was) => lit(Boolean(state.xray), Boolean(was?.vertexColors));
    },
    /** The surroundings of the material preview from a picture of one's own, or null. */
    surroundings(state, pmrem) {
      const map = state.surround ? mapFor(state.surround) : null;
      if (!map) return null;
      if (!around.has(pmrem)) around.set(pmrem, new Map());
      const held = around.get(pmrem);
      if (!held.has(state.surround)) {
        const from = Object.assign(map.clone(), { mapping: THREE.EquirectangularReflectionMapping, needsUpdate: true });
        held.set(state.surround, pmrem.fromEquirectangular(from).texture);
        from.dispose();
      }
      return held.get(state.surround);
    },
    /** Has every open 3D view look at things in a light. */
    use(id) { edit().on = false; for (const v of views()) Object.assign(v.state, { studio: id, matcap: null }); app.saveSettings(); redraw(); },
    /** Rows of the 3D view's menus: `set(patch)` changes the view. */
    lightRows: (state, set) => [
      ...lights().map((x) => ({ label: x.name, icon: 'light', checked: !state.matcap && state.studio === x.id, testid: `studio-${x.id}`, onClick: () => set({ studio: x.id, matcap: null, shading: 'SOLID' }) })),
      ...pictures.filter((x) => x.type === 'MATCAP').map((x) => ({ label: x.name, icon: 'matcap', checked: state.matcap === `own:${x.id}`, testid: `matcap-own-${x.id}`, onClick: () => set({ matcap: `own:${x.id}`, shading: 'SOLID' }) })),
    ],
    surroundRows: (state, set) => [
      { label: t('Built-in Room', '기본 방'), icon: 'world', checked: !state.surround, testid: 'surround-none', onClick: () => set({ surround: null }) },
      ...pictures.filter((x) => x.type === 'WORLD').map((x) => ({ label: x.name, icon: 'world', checked: state.surround === x.id, testid: `surround-${x.id}`, onClick: () => set({ surround: x.id, shading: 'MATERIAL' }) })),
    ],
    settingsRow: () => ({ label: t('Studio Lights...', '스튜디오 조명 설정...'), icon: 'settings', testid: 'studio-settings', onClick: () => app.openSettings('lights') }),
    page: () => page(),
  };

  // ─────────────── operators

  /** Every light there is, in the order scripts count them: the program's own, one's own lights, the pictures. */
  const all = () => [{ type: 'STUDIO', name: 'Default', light: standardLight() }, ...lights().map((x) => ({ type: 'STUDIO', name: x.name, light: x, id: x.id })), ...pictures.map((x) => ({ type: x.type, name: x.name, id: x.id, picture: true }))];
  const pick = (p) => (p.name ? all().find((x) => x.id === p.name) ?? all().find((x) => x.name === p.name) : all()[p.index]) ?? null;
  const op = (id, en, ko, name, exec, props = [], more = {}) => register({ id: `preferences.${id}`, en, ko, icon: name, undo: false, props, exec: (_, p) => (exec(p) === false ? 'CANCELLED' : undefined), ...more });
  const WHICH = [given('index', 0), given('name', '')];
  let count = 0;
  const newId = (stem) => `${stem}-${Date.now().toString(36)}${(count++).toString(36)}`;
  const addLight = (light) => { const x = { id: newId('light'), ...light, name: freeName(lights().map((y) => y.name), light.name) }; lights().push(x); return x; };
  const settled = () => { app.saveSettings(); refreshPage(); redraw(); };
  op('studiolight_new', 'Save Custom Studio Light', '내 스튜디오 조명으로 저장', 'save', (p) => {
    const name = p.filename.trim().slice(0, 60);
    if (!name) { app.ctx.report('ERROR', 'A studio light needs a name', '스튜디오 조명에는 이름이 필요합니다'); return false; }
    api.made = addLight({ name, ...cleanLight(edit()) }).id;
    settled();
    return true;
  }, [words('filename', 'Name', '이름', 'StudioLight')]);
  op('studiolight_copy_settings', 'Copy Studio Light Settings', '스튜디오 조명 설정 가져오기', 'copy', (p) => {
    const from = pick(p);
    if (from?.type !== 'STUDIO') return false;
    settings.studioEdit = { on: true, ...cleanLight(from.light) };
    settled();
    return true;
  }, WHICH);
  op('studiolight_uninstall', 'Remove Studio Light', '스튜디오 조명 삭제', 'delete', (p) => {
    const x = pick(p);
    if (!x?.id) return false;
    if (x.picture) {
      pictures = pictures.filter((y) => y.id !== x.id);
      for (const key of [...clays.keys()]) if (key.startsWith(`${x.id}|`)) { clays.get(key).dispose(); clays.delete(key); }
      maps.get(x.id)?.dispose();
      maps.delete(x.id);
      ask1('readwrite', (s) => s.delete(x.id)).catch(bad('The picture could not be removed', '그림을 지울 수 없습니다'));
      for (const { state } of views()) { if (state.matcap === `own:${x.id}`) state.matcap = null; if (state.surround === x.id) state.surround = null; }
    } else {
      settings.studioLights = lights().filter((y) => y.id !== x.id);
      for (const { state } of views()) if (state.studio === x.id) state.studio = '';
    }
    settled();
    return true;
  }, WHICH);
  async function install(files, type) {
    let n = 0;
    for (const { name, bytes } of files) {
      if (type === 'STUDIO') { addLight(readLight(new TextDecoder().decode(bytes), name)); n++; continue; }
      if (bytes.length > MOST) throw new Error(t(`${name} is too large (64 MB at most)`, `${name} 파일이 너무 큽니다(최대 64 MB)`));
      const picture = await readLightPicture(bytes).catch((error) => { throw new Error(`${name}: ${error?.message ?? error}`); });
      const x = { id: newId('pic'), type, name: freeName(pictures.map((y) => y.name), name.replace(/\.[^.]*$/, '')), thumb: thumbOf(picture) };
      await ask1('readwrite', (s) => s.put({ ...x, bytes: new Uint8Array(bytes) }));
      pictures = [...pictures, { ...x, size: bytes.length }];
      n++;
    }
    settled();
    if (n) app.say(t(`${n} added`, `${n}개 추가됨`));
  }
  op('studiolight_install', 'Add Light from File...', '파일에서 조명 추가...', 'import', (p) => {
    const named = p.files?.length ? p.files : null;
    const files = named?.[0].bytes ? Promise.resolve(named)
      : named && isTauri ? Promise.all(named.map(async (f) => { const name = f.name ?? f; return { name, bytes: await app.tools.readBytes(p.directory ? `${p.directory.replace(/[\\/]+$/, '')}/${name}` : name) }; }))
        : pickFiles(p.type === 'STUDIO' ? ['json', 'sl'] : PICTURES);
    files.then((list) => install(list, p.type)).catch(bad('The light could not be added', '조명을 추가할 수 없습니다'));
  }, [{ ...choice('type', 'Type', '종류', 'MATCAP', ['MATCAP', 'WORLD', 'STUDIO']), names: { MATCAP: ['MatCap', '매트캡'], WORLD: ['Surroundings', '주변 그림'], STUDIO: ['Studio Light', '스튜디오 조명'] } }, { name: 'files', type: 'any', def: null, hidden: true }, given('directory', '')]);
  op('studiolight_export', 'Save Studio Light to File...', '스튜디오 조명을 파일로...', 'export', (p) => {
    const x = pick(p);
    if (x?.type !== 'STUDIO') return false;
    saveTextFile(`${x.name.replace(/[\\/:*?"<>|]/g, '_')}.json`, writeLight({ ...x.light, name: x.name }), [{ name: 'JSON', extensions: ['json'] }]).catch(bad('The light could not be saved', '조명을 저장할 수 없습니다'));
    return true;
  }, WHICH);

  // ─────────────── Preferences › Studio Lights

  let shown = null;
  let chosen = '';
  const refreshPage = () => { if (shown?.isConnected) build(shown); };
  function page() { shown = h('div', { className: 'light-page', dataset: { testid: 'light-page' } }); build(shown); return shown; }

  function build(root) {
    const e = edit();
    if (!lights().some((x) => x.id === chosen)) chosen = '';
    const index = () => Math.max(0, all().findIndex((x) => x.id === chosen));
    const big = h('div', { className: 'light-ball', dataset: { testid: 'light-ball' } }, ball(e, 96));
    const marks = [];
    const onEdit = toggle({ value: e.on, label: t('Edit: solid views show the lights below', '편집: 솔리드 뷰에 아래 조명 보이기'), testid: 'light-edit', onChange: (v) => { e.on = v; app.saveSettings(); redraw(); } });
    // Changing a lamp shows it: the lights being made are then seen in the views.
    const change = (final) => { if (!e.on) { e.on = true; onEdit.querySelector('input').checked = true; } big.replaceChildren(ball(e, 96)); marks.forEach((f) => f()); redraw(); if (final) app.saveSettings(); };
    const lampCell = (l, i) => {
      const dial = h('div', { className: 'light-dial', title: t('Drag: where the light comes from', '끌어서 빛의 방향 정하기'), dataset: { testid: `light-dial-${i}` } });
      const mark = () => { const n = Math.hypot(...l.direction) || 1; const one = { ...cleanLight({ lamps: [{ ...l, on: true }] }), ambient: [0.02, 0.02, 0.02] }; dial.replaceChildren(ball(one, 54), h('i', { style: { left: `${50 + (l.direction[0] / n) * 46}%`, top: `${50 - (l.direction[1] / n) * 46}%`, opacity: l.direction[2] < 0 ? 0.4 : 1 } })); };
      marks.push(mark);
      mark();
      const nums = [0, 1, 2].map(() => h('div', { className: 'light-axis' }));
      const axes = () => nums.forEach((box, k) => box.replaceChildren(numField({ value: l.direction[k], step: 0.05, min: -1, max: 1, testid: `light-dir-${i}-${k}`, onChange: (x, final) => { l.direction[k] = x; change(final); } })));
      axes();
      const aim = (m) => {
        const r = dial.getBoundingClientRect();
        let [x, y] = [((m.clientX - r.left) / r.width) * 2 - 1, 1 - ((m.clientY - r.top) / r.height) * 2];
        const d = Math.hypot(x, y);
        if (d > 1) { x /= d; y /= d; }
        // A lamp behind the things stays behind them.
        const z = Math.sqrt(Math.max(0, 1 - x * x - y * y)) * (l.direction[2] < 0 ? -1 : 1);
        l.direction = [x, y, z].map((v) => Number(v.toFixed(3)));
        axes();
      };
      dial.addEventListener('pointerdown', (down) => {
        if (down.button !== 0) return;
        dial.setPointerCapture(down.pointerId);
        aim(down);
        change(false);
        dial.onpointermove = (m) => { aim(m); change(false); };
        dial.onpointerup = () => { dial.onpointermove = null; dial.onpointerup = null; change(true); };
      });
      const color = (key, testid) => colorField({ value: l[key], testid, onChange: (v, final) => { l[key] = v; change(final); } });
      return [
        toggle({ value: l.on, label: `${t('Lamp', '램프')} ${i + 1}`, testid: `light-on-${i}`, onChange: (v) => { l.on = v; change(true); } }), dial, ...nums, color('color', `light-color-${i}`), color('shine', `light-shine-${i}`),
        numField({ value: l.smooth, step: 0.05, min: 0, max: 1, testid: `light-smooth-${i}`, onChange: (v, final) => { l.smooth = v; change(final); } }),
      ];
    };
    const cells = e.lamps.map(lampCell);
    const titles = [['light', 'Lamp', '램프'], ['tool-rotate', 'Direction', '방향'], ['orientation', 'X', 'X'], ['axis-front', 'Y', 'Y'], ['normals', 'Z', 'Z'], ['color', 'Color', '색'], ['sun', 'Shine', '광택'], ['shade-smooth', 'Softness', '부드러움']];
    const headed = (ico, text) => h('span', { className: 'light-label' }, icon(ico, 14), text);
    const strip = (type, ico, text) => h('div', { className: 'light-strip', dataset: { testid: `light-strip-${type}` } }, headed(ico, text),
      h('div', { className: 'light-thumbs' }, pictures.filter((x) => x.type === type).map((x) => h('div', { className: 'light-thumb', title: x.name, dataset: { picture: x.id } },
        h('img', { src: x.thumb, alt: x.name, onClick: () => { for (const v of views()) Object.assign(v.state, type === 'MATCAP' ? { matcap: `own:${x.id}` } : { surround: x.id }); redraw(); app.say(t(`${x.name} is used`, `${x.name} 사용 중`)); } }),
        h('button', { type: 'button', className: 'icon-btn', title: t(`Remove ${x.name}`, `${x.name} 삭제`), onClick: () => app.op('preferences.studiolight_uninstall', { name: x.id }) }, icon('close', 11))))),
      button(t('Add...', '추가...'), () => app.op('preferences.studiolight_install', { type }), { icon: 'add', testid: `light-add-${type}` }));
    const name = textField({ value: '', placeholder: t('Name of the new light', '새 조명 이름'), testid: 'light-name', onChange: () => {} });
    const saveNew = () => { if (!app.op('preferences.studiolight_new', { filename: name.value.trim() || t('My Light', '내 조명') })) return; chosen = api.made; api.use(chosen); refreshPage(); };
    root.replaceChildren(
      h('div', { className: 'light-top' },
        select({ value: chosen, options: [['', t('Default', '기본')], ...lights().map((x) => [x.id, x.name])], testid: 'light-pick', onChange: (v) => { chosen = v; api.use(v); build(root); } }),
        button(t('Edit a Copy', '복사해 편집'), () => app.op('preferences.studiolight_copy_settings', { index: index() }), { icon: 'copy', testid: 'light-copy' }),
        button(t('To File...', '파일로...'), () => app.op('preferences.studiolight_export', { index: index() }), { icon: 'export', testid: 'light-export' }),
        button(t('Remove', '삭제'), () => app.op('preferences.studiolight_uninstall', { name: chosen }), { icon: 'delete', testid: 'light-remove', disabled: !chosen }),
        onEdit, name,
        button(t('From File...', '파일에서...'), () => app.op('preferences.studiolight_install', { type: 'STUDIO' }), { icon: 'import', testid: 'light-import' }),
        button(t('Save as New', '새로 저장'), saveNew, { icon: 'save', testid: 'light-save' })),
      h('div', { className: 'light-editor' }, h('div', { className: 'light-grid', dataset: { testid: 'light-grid' } }, titles.flatMap(([ico, en, ko], r) => [headed(ico, t(en, ko)), ...cells.map((c) => c[r])])),
        h('div', { className: 'light-side' }, big, h('span', null, t('From Everywhere', '주변 빛')), colorField({ value: e.ambient, testid: 'light-ambient', onChange: (v, final) => { e.ambient = v; change(final); } }))),
      strip('MATCAP', 'matcap', t('MatCaps', '매트캡')), strip('WORLD', 'world', t('Surroundings', '주변 그림')));
  }
}
