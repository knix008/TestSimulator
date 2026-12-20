// Operators for pictures that need the editor, files, the clipboard or the last render. ctx.imageSpace is the Image Editor pointed at last
// (see editors/image.js); what is asked of the user comes as a form, and everything asked can be given from a script instead.
//   app.renderSlots = { active, results }: renders kept to compare, for as long as the program runs; doc.render.slots names them.
import { FILE_FORMATS } from '../core/comp/files.js';
import { clipOf, imageOf, isChanged, isRunning, tilePixels, activeTile } from '../core/imageops.js';
import { register } from '../core/ops.js';
import { bool, choice, given, int, num } from '../core/opprops.js';
import { plainViewCurves } from '../core/viewcurves.js';
import { sampleColour } from '../core/imageedit.js';
import { isTauri } from '../platform/native.js';
import { askOp } from './askop.js';
import { showError } from './dialogs.js';
import { addEnumNames, t } from './i18n.js';
import { MOVIES, PICTURES, createImageFiles, pickFiles } from './imagefiles.js';
import { lastViewer } from './render.js';
import { savedPictures } from './renderparts.js';

const SLOTS = 8;
export const slotNames = (doc) => doc.render.slots ?? Array.from({ length: SLOTS }, (_, i) => `${t('Slot', '슬롯')} ${i + 1}`);
addEnumNames({
  BLANK: ['Blank', '단색'], UV_GRID: ['UV Grid', 'UV 격자'], COLOR_GRID: ['Color Grid', '색 격자'], PRINCIPLED: ['Principled', '프린시플드'], SHADELESS: ['Shadeless', '음영 없음'], EMISSION: ['Emission', '발광'],
  DITHERED: ['Dithered', '점묘'], BLENDED: ['Blended', '섞기'], CAM: ['Face Camera', '카메라 쪽으로'], CAM_AX: ['Camera\'s Main Axis', '카메라의 주축'], CAMERA: ['Camera', '카메라'], DPI: ['Dots per Inch', '인치당 점'],
  DPBU: ['Dots per Unit', '단위당 점'], FILL: ['Fill', '채우기'], FIT: ['Fit', '맞추기'], REMOVE: ['Remove the Packed File', '담은 파일 버리기'], USE_LOCAL: ['Use the File in textures', 'textures 폴더의 파일 쓰기'],
  WRITE_LOCAL: ['Write into textures', 'textures 폴더에 쓰기'], USE_ORIGINAL: ['Use the Original File', '원래 파일 쓰기'], WRITE_ORIGINAL: ['Write over the Original', '원래 파일에 덮어쓰기'],
});

export function registerImageUI(app) {
  const { ctx } = app;
  const files = createImageFiles(app);
  app.imageFiles = files;
  const space = () => ctx.imageSpace;
  const held = () => imageOf(ctx);
  /** What the editor shows as light, with whether it is what the render's view settings are for. */
  const shownLight = () => {
    const source = space()?.state.source;
    if (source === 'VIEWER') return { light: lastViewer()?.image ?? null, name: 'Viewer', rendered: true };
    if (source === 'RENDER' || !held()) return { light: app.renderResult?.linear ?? null, name: app.projectName?.replace(/\.[^.]*$/, '') ?? 'render', rendered: true };
    return { image: held(), rendered: false };
  };
  const trouble = (title) => (error) => { if (error?.name !== 'AbortError') showError(title, error?.message ?? error); };
  const op = (id, en, ko, icon, key, props, poll, exec) => register({ id: `image.${id}`, en, ko, icon, key, category: 'image', undo: false, props, poll, exec: (c, p) => (exec(p, c) === false ? 'CANCELLED' : undefined) });
  /** One that works while time passes, and ends as a step that can be undone. */
  const later = (id, en, ko, icon, key, props, poll, work) => op(id, en, ko, icon, key, props, poll, (p) => {
    work(p).then((done) => { if (done !== false) app.commit(t(en, ko)); if (done !== false) space()?.refresh(); return done; }).catch(trouble(t(`${en}: it did not work`, `${ko}: 하지 못했습니다`)));
  });

  // ─────────────── opening

  const show = (images) => { if (images.length) space()?.show(images.at(-1).id); };
  const OPEN = [bool('use_sequence_detection', 'Detect Sequences', '시퀀스 찾기', true), bool('use_udim_detecting', 'Detect UDIMs', 'UDIM 찾기', true), bool('relative_path', 'Relative Path', '상대 경로', true), given('files', null, 'list')];
  const open = async (p, extensions) => {
    const chosen = p.files ?? await pickFiles(extensions);
    if (!chosen.length) return false;
    const made = await files.add(chosen, { sequences: p.use_sequence_detection, tiles: p.use_udim_detecting, relative: p.relative_path });
    show(made);
    return made.length > 0;
  };
  later('open', 'Open Image...', '이미지 열기...', 'open', 'Alt+O', OPEN, () => true, (p) => open(p, [...PICTURES, ...MOVIES]));
  later('open_images', 'Open Images...', '이미지 여러 개 열기...', 'open', undefined, OPEN, () => true, (p) => open(p, [...PICTURES, ...MOVIES]));
  later('replace', 'Replace Image...', '이미지 바꾸기...', 'sync', undefined, [given('files', null, 'list'), given('image')], () => Boolean(held()), async (p) => {
    const image = imageOf(ctx, p);
    const [file] = p.files ?? await pickFiles([...PICTURES, ...MOVIES], false);
    if (!file || !image) return false;
    await files.replace(image, file);
    return true;
  });
  later('file_browse', 'Choose Image File...', '이미지 파일 고르기...', 'open', undefined, [given('files', null, 'list'), given('image')], () => Boolean(held()), async (p) => {
    const image = imageOf(ctx, p);
    const [file] = p.files ?? await pickFiles([...PICTURES, ...MOVIES], false);
    if (!file || !image) return false;
    const { name } = image;
    await files.replace(image, file);
    image.name = name;
    return true;
  });
  later('reload', 'Reload Image', '이미지 다시 읽기', 'refresh', 'Alt+R', [given('image')], () => files.canReload(held()), async (p) => { const image = imageOf(ctx, p); if (!files.canReload(image)) return false; await files.reload(image); return true; });
  ctx.openPlanes = (p) => {
    const made = (async () => {
      const chosen = p.files ?? await pickFiles([...PICTURES, ...MOVIES]);
      const images = chosen.length ? await files.add(chosen, { reuse: true }) : [];
      if (!images.length) return;
      if (p.files) app.op('image.import_as_mesh_planes', { ...p, images: images.map((i) => i.id) });
      else askOp(app, 'image.import_as_mesh_planes', { width: 380, height: 520, values: { images: images.map((i) => i.id) }, run: (q) => app.op('image.import_as_mesh_planes', { ...q, images: images.map((i) => i.id) }) });
    })();
    made.catch(trouble(t('The pictures could not be added', '그림을 추가할 수 없습니다')));
    return true;
  };

  // ─────────────── saving

  const FORMATS = Object.keys(FILE_FORMATS).filter((k) => k !== 'OPEN_EXR_MULTILAYER');
  const spec = (p) => FILE_FORMATS[p.format] ?? FILE_FORMATS.PNG;
  const MODES = { BW: ['Grey', '흑백'], RGB: ['RGB', 'RGB'], RGBA: ['RGBA', 'RGBA'] };
  const SAVE = [
    { ...choice('format', 'Format', '형식', 'PNG', FORMATS), names: Object.fromEntries(FORMATS.map((k) => [k, [FILE_FORMATS[k].en, FILE_FORMATS[k].en]])) },
    { ...choice('color_mode', 'Color', '색', 'RGBA', ['BW', 'RGB', 'RGBA']), choose: (p) => spec(p).modes, nameOf: (v) => t(...MODES[v]) },
    { ...choice('color_depth', 'Bits', '비트 수', '8', ['8', '16', '32']), choose: (p) => spec(p).depths, nameOf: (v) => v },
    { ...int('quality', 'Quality', '품질', 90, 1, 100), when: (p) => Boolean(spec(p).lossy) },
    { ...bool('save_as_render', 'As Shown', '보이는 대로'), when: (p) => !spec(p).linear },
    bool('copy', 'Save a Copy', '사본으로 저장'), bool('relative_path', 'Relative Path', '상대 경로', true), given('filepath'), given('image'), given('ask', true),
  ];
  const saveNow = async (p) => {
    const named = p.image ? { image: imageOf(ctx, p) } : shownLight();
    if (named.image) {
      const target = await files.saveAs(named.image, p);
      if (target) app.status(t(`Saved ${target}`, `저장 완료: ${target}`));
      return Boolean(target);
    }
    if (!named.light) return false;
    const each = named.name === 'Viewer' || app.renderResult.views === undefined ? [{ suffix: '', light: named.light }] : savedPictures(app.doc, app.renderResult).map(({ suffix, result }) => ({ suffix, light: result.paired ? files.lightOf({ width: result.width, height: result.height, rgba: result.display }) : result.linear, flat: result.paired }));
    let target = null;
    for (const { suffix, light, flat } of each) target = await files.saveLight(light, `${named.name}${suffix}`, { ...p, save_as_render: p.save_as_render && !flat, filepath: p.filepath && p.filepath.replace(/(\.[^.\\/]*)?$/, (end) => suffix + end) }) ?? target;
    if (target) app.status(t(`Saved ${target}`, `저장 완료: ${target}`));
    return false; // the document is as it was
  };
  later('save_as', 'Save As...', '다른 이름으로 저장...', 'save', 'Shift+Alt+S', SAVE, () => { const s = shownLight(); return Boolean(s.light || (s.image && !isRunning(s.image))); }, async (p) => {
    if (!p.ask || p.filepath) return saveNow(p);
    const { image, rendered } = shownLight();
    const own = FORMATS.find((k) => FILE_FORMATS[k].extension === (image?.path ?? image?.name ?? '').split('.').pop().toLowerCase());
    askOp(app, 'image.save_as', { width: 340, height: 330, values: { save_as_render: rendered, ...(own ? { format: own } : {}), ...(image && app.images[image.id]?.data ? { format: own ?? 'OPEN_EXR', color_depth: FILE_FORMATS[own ?? 'OPEN_EXR'].depths.at(-1) } : {}), image: image?.id ?? '' }, run: (q) => app.op('image.save_as', { ...q, ask: false }) });
    return false;
  });
  later('save', 'Save Image', '이미지 저장', 'save', 'Alt+S', [given('image')], () => Boolean(held() || shownLight().light), async (p) => {
    const image = p.image || !shownLight().light ? imageOf(ctx, p) : null;
    if (!image || isRunning(image) || (isTauri && !image.path)) { if (image && isRunning(image)) return app.op('image.save_sequence', { image: image.id }) && false; app.op('image.save_as', image ? { image: image.id } : {}); return false; }
    return files.save(image);
  });
  later('save_all_modified', 'Save All Images', '바뀐 이미지 모두 저장', 'save', undefined, [], () => files.changedImages().length > 0, async () => {
    const left = [];
    for (const image of files.changedImages()) {
      if (isRunning(image)) { if (!(await files.saveSequence(image))) left.push(image.name); } else if (isTauri && !image.path) left.push(image.name); else if (!(await files.save(image))) left.push(image.name);
    }
    if (left.length) app.status(t(`Not saved, as they have no file: ${left.join(', ')}`, `파일이 없어 저장하지 않은 이미지: ${left.join(', ')}`), true);
    return true;
  });
  later('save_sequence', 'Save Image Sequence', '이미지 시퀀스 저장', 'save', undefined, [given('image')], () => Object.keys(held()?.edits ?? {}).length > 0 && clipOf(ctx.doc, held())?.kind === 'IMAGES', async (p) => {
    const n = await files.saveSequence(imageOf(ctx, p));
    if (n) app.status(t(`Saved ${n} frames`, `${n}개 프레임 저장 완료`));
    return n > 0;
  });

  // ─────────────── packing

  later('pack', 'Pack Image', '이미지 담기', 'pack', undefined, [given('image')], () => Boolean(held() && !isRunning(held()) && (!held().pack || isChanged(held()))), async (p) => { files.pack(imageOf(ctx, p)); return true; });
  const METHODS = ['REMOVE', 'USE_LOCAL', 'WRITE_LOCAL', 'USE_ORIGINAL', 'WRITE_ORIGINAL'];
  later('unpack', 'Unpack Image...', '담은 이미지 풀기...', 'unpack', undefined, [{ ...choice('method', 'Method', '방법', 'USE_LOCAL', METHODS) }, given('id'), given('image'), given('ask', true)], () => Boolean(held()?.pack), async (p) => {
    const image = imageOf(ctx, { image: p.image || p.id });
    if (!image?.pack) return false;
    if (p.ask) { askOp(app, 'image.unpack', { width: 340, height: 180, values: { image: image.id }, run: (q) => app.op('image.unpack', { ...q, ask: false }) }); return false; }
    return files.unpack(image, p.method);
  });

  // ─────────────── the clipboard

  op('clipboard_copy', 'Copy Image', '이미지 복사', 'copy', 'Ctrl+C', [], () => Boolean(space()?.picture()), () => {
    const image = held();
    const now = space().picture();
    files.copy(image?.tiles ? tilePixels(app.images[image.id], image, activeTile(image)) : now).then(() => app.status(t('Copied the image', '이미지를 복사했습니다')));
  });
  later('clipboard_paste', 'Paste Image', '이미지 붙여넣기', 'paste', 'Ctrl+V', [], () => true, async () => { const image = await files.paste(); if (!image) { app.status(t('There is no image in the clipboard', '클립보드에 이미지가 없습니다')); return false; } show([image]); return true; });

  // ─────────────── reading colours, and the curves of what is shown

  const POSITION = given('position', null, 'vec');
  const SIZE = int('size', 'Sample Size', '읽을 크기', 1, 1, 128);
  const seen = () => Boolean(space()?.picture());
  op('sample', 'Sample Color', '색 읽기', 'eyedropper', undefined, [SIZE, POSITION], seen, (p) => (p.position ? Boolean(space().sample(p.position, p.size)) : space().tool('sample', { size: p.size })));
  op('sample_line', 'Sample Line', '선을 따라 색 읽기', 'scope', undefined, [given('from', null, 'vec'), given('to', null, 'vec')], seen, (p) => (p.from && p.to ? Boolean(space().sampleAlong(p.from, p.to)) : space().tool('sampleLine')));
  register({
    id: 'image.curves_point_set', en: 'Set Curves Point', ko: '커브의 흑백점 정하기', icon: 'levels', category: 'image', props: [{ ...choice('point', 'Point', '점', 'BLACK_POINT', ['BLACK_POINT', 'WHITE_POINT']), names: { BLACK_POINT: ['Black Point', '검은 점'], WHITE_POINT: ['White Point', '흰 점'] } }, SIZE, POSITION],
    poll: () => Boolean(seen() && ['RENDER', 'VIEWER'].includes(space().state.source) && space().picture().linear),
    exec: (c, p) => {
      if (!p.position) return space().tool('curvePoint', { point: p.point, size: p.size }) ? undefined : 'CANCELLED';
      const hit = sampleColour(space().picture().linear, p.position, p.size);
      if (!hit) return 'CANCELLED';
      const curves = (c.doc.render.viewCurves ??= plainViewCurves());
      curves.use = true;
      curves[p.point === 'WHITE_POINT' ? 'white' : 'black'] = hit.value.slice(0, 3).map((x) => Number(x.toFixed(6)));
      return undefined;
    },
  });

  // ─────────────── looking

  const at = (p) => p.location ?? (space().pointer?.() ?? null);
  op('view_all', 'Frame All', '전체 보기', 'fullscreen', 'Home', [bool('fit_view', 'Fit View', '화면에 맞추기')], seen, (p) => space().view.all(p.fit_view));
  op('view_selected', 'Frame Selected', '선택 맞춤', 'tool-select', 'Num .', [], seen, () => space().view.selected());
  op('view_center_cursor', 'Center View to Cursor', '커서를 가운데로', 'tool-cursor', undefined, [], () => seen() && Boolean(space().state.cursor), () => space().view.centre(space().state.cursor));
  op('view_cursor_center', 'Cursor to Center View', '커서를 가운데에 두고 전체 보기', 'cursor', 'Shift+C', [bool('fit_view', 'Fit View', '화면에 맞추기')], seen, (p) => { space().state.cursor = [0.5, 0.5]; return space().view.all(p.fit_view); });
  op('view_pan', 'Pan View', '화면 밀기', 'hand', 'MMB', [given('offset', null, 'vec')], seen, (p) => (p.offset ? space().view.pan(-p.offset[0], p.offset[1]) : space().tool('pan')));
  op('view_zoom', 'Zoom View', '화면 확대·축소', 'search', 'Ctrl+MMB', [num('factor', 'Factor', '배율', 0, -10, 100, 0.1), given('use_cursor_init', true)], seen, (p) => (p.factor ? space().view.zoomBy(p.factor < 0 ? -1 / p.factor : p.factor) : space().tool('zoom')));
  const STEP = 2 ** (1 / 3);
  op('view_zoom_in', 'Zoom In', '확대', 'add', 'Num +', [given('location', null, 'vec')], seen, (p) => space().view.zoomBy(STEP, at(p)));
  op('view_zoom_out', 'Zoom Out', '축소', 'remove', 'Num -', [given('location', null, 'vec')], seen, (p) => space().view.zoomBy(1 / STEP, at(p)));
  op('view_zoom_ratio', 'Zoom Ratio', '확대 비율', 'pixel', undefined, [num('ratio', 'Ratio', '비율', 1, 0.004, 256, 0.25)], seen, (p) => space().view.ratio(p.ratio));
  op('view_zoom_border', 'Zoom Region', '영역 확대', 'zoom-region', 'Shift+B', [given('border', null, 'vec'), bool('zoom_out', 'Zoom Out', '축소')], seen, (p) => {
    if (!p.border) return space().tool('zoomBorder', { out: p.zoom_out });
    const { view } = space();
    const [x0, y0, x1, y1] = p.border;
    if (!p.zoom_out) return view.box(p.border);
    // Outwards, what was seen shrinks into the box.
    const was = { zoom: view.zoom, at: view.at };
    if (!view.box(p.border)) return false;
    const k = was.zoom / view.zoom;
    const centre = [(x0 + x1) / 2, (y0 + y1) / 2];
    view.zoomBy(k * k);
    return view.centre([was.at[0] + (was.at[0] - centre[0]) / k, was.at[1] + (was.at[1] - centre[1]) / k]);
  });
  op('change_frame', 'Change Frame', '프레임 옮기기', 'clock', undefined, [given('frame', null, 'number')], () => Boolean(space()), (p) => { if (p.frame === null) return space().tool('frame'); app.setFrame(Math.round(p.frame)); return true; });

  // ─────────────── render slots

  const slots = { active: 0, results: [app.renderResult ?? null] };
  app.renderSlots = slots;
  Object.defineProperty(app, 'renderResult', { configurable: true, enumerable: true, get: () => slots.results[slots.active] ?? null, set: (result) => { slots.results[slots.active] = result; } });
  const free = () => !app.isRendering?.();
  const names = () => (ctx.doc.render.slots ??= slotNames(ctx.doc));
  const step = (id, en, ko, icon, key, props, poll, exec) => register({ id: `image.${id}`, en, ko, icon, key, category: 'image', props, poll: () => free() && poll(), exec: (c, p) => { const r = exec(p); if (r === false) return 'CANCELLED'; if (space()?.state.source !== 'RENDER') space()?.show('RENDER'); return undefined; } });
  step('add_render_slot', 'Add Render Slot', '렌더 슬롯 추가', 'add', undefined, [], () => true, () => { const list = names(); list.push(`${t('Slot', '슬롯')} ${list.length + 1}`); slots.active = list.length - 1; return true; });
  step('remove_render_slot', 'Remove Render Slot', '렌더 슬롯 제거', 'delete', undefined, [], () => slotNames(ctx.doc).length > 1, () => { names().splice(slots.active, 1); slots.results.splice(slots.active, 1); slots.active = Math.min(slots.active, ctx.doc.render.slots.length - 1); return true; });
  op('clear_render_slot', 'Clear Render Slot', '렌더 슬롯 비우기', 'clear', undefined, [], () => free() && Boolean(app.renderResult), () => { app.renderResult = null; });
  op('cycle_render_slot', 'Cycle Render Slot', '렌더 슬롯 돌려 보기', 'slot', 'J', [bool('reverse', 'Cycle in Reverse', '거꾸로')], free, (p) => {
    const n = slotNames(ctx.doc).length;
    for (let i = 1; i < n; i++) {
      const next = (slots.active + (p.reverse ? n - i : i)) % n;
      if (!slots.results[next]) continue;
      slots.active = next;
      app.status(slotNames(ctx.doc)[next]);
      return true;
    }
    return false;
  });
  /** Shows one slot, which the next render goes into. */
  app.showSlot = (i) => { if (!free()) return false; slots.active = i; app.invalidate(); return true; };
  op('read_viewlayers', 'Read View Layers', '뷰 레이어 읽기', 'render', 'Ctrl+R', [], () => Boolean(app.renderResult?.raw), () => app.recomposite());

  // ─────────────── painting over a view of the 3D editor

  ctx.grabView = (width, height) => (app.editorsOf('view3d').find((e) => e.api.nav === app.lastView3d) ?? app.editorsOf('view3d')[0])?.api.grab(width, height) ?? null;
  op('project_edit', 'Project Edit', '보기를 그림으로 떠서 고치기', 'project', undefined, [], () => app.canRun('paint.image_from_view'), () => {
    if (!app.op('paint.image_from_view')) return false;
    // Painted on here, and put back on with Project Apply.
    const image = ctx.doc.images.find((i) => i.id === ctx.newImage);
    if (space()) { space().show(image.id); space().paint(true); }
    app.status(t(`Paint on ${image.name} in the Image Editor, then use Project Apply`, `이미지 에디터에서 ${image.name}에 칠한 다음 ‘고친 그림 입히기’를 쓰세요`));
    return true;
  });
  const taken = () => (held()?.seenFrom ? held() : [...ctx.doc.images].reverse().find((i) => i.seenFrom));
  op('project_apply', 'Project Apply', '고친 그림 입히기', 'project', undefined, [given('image')], () => Boolean(taken()) && app.canRun('paint.project_image'), (p) => app.op('paint.project_image', { image: p.image || taken().id }));

  // ─────────────── sequences and movies follow the frame

  let frame = null;
  let busy = false;
  app.watchers.add(() => {
    const { doc } = ctx;
    slots.active = Math.min(slots.active, slotNames(doc).length - 1);
    const key = `${doc.frame} ${doc.images.filter(isRunning).map((i) => `${i.id}${JSON.stringify(i.user)}${i.clip}`).join()}`;
    if (key === frame || busy || !doc.images.some(isRunning)) return;
    frame = key;
    busy = true;
    files.decode().then(() => { for (const e of app.editorsOf('image')) e.update?.(); for (const e of app.editorsOf('view3d')) e.update?.(); }).catch((error) => console.warn(error)).finally(() => { busy = false; app.invalidate(); });
  });
}
