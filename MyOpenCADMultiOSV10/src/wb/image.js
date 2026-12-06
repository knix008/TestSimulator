// Image workbench: pictures (PNG, JPEG, BMP, GIF, WEBP, SVG) as textured planes in the 3D view — a drawing, a
// photo or a scanned plan to model over. The picture is kept inside the document (a data URL), so files stay
// self-contained. A plane has a real-world size (millimetres, kept in proportion when asked), a transparency and
// a placement; it can be scaled by picking two points on it and typing the real distance between them, opened in
// a tab of its own (pan and zoom), and traced: a sketch attached to the picture's plane opens for drawing over it.
import { defineType, P } from '../core/types.js';
import { polygonFace } from '../core/geom.js';
import { defineCommand, defineWorkbench } from './registry.js';
import {
  IMAGE_EXTENSIONS, IMAGE_PLANES, imageSize, mimeOfName, dataUrlOf, initialSize, lockedSize, planePlacement, imageCorners, imageFrame, scaleByPoints,
} from './image-lib.js';
import { ImageView } from '../ui/image-view.js';

const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });
const isKo = (app) => (app.lang?.() ?? 'ko') === 'ko';
const T = (app, k, e) => (isKo(app) ? k : e);
const round = (v) => Math.round(v * 1e6) / 1e6;
const PLANE_LABELS = { XY: { ko: 'XY (위에서 봄)', en: 'XY (seen from above)' }, XZ: { ko: 'XZ (앞에서 봄)', en: 'XZ (seen from the front)' }, YZ: { ko: 'YZ (오른쪽에서 봄)', en: 'YZ (seen from the right)' } };

defineType('image.plane', {
  wb: 'image', icon: 'imagePlane', ko: '그림 평면', en: 'Image plane', base: 'ImagePlane',
  tipKo: '3D 보기에 그림(PNG·JPEG·BMP·WEBP·SVG)을 실제 크기의 평면으로 보여 줍니다. 그림은 문서 안에 저장됩니다.',
  tipEn: 'Shows a picture (PNG, JPEG, BMP, WEBP, SVG) in the 3D view as a plane of real size. The picture is stored inside the document.',
  props: [
    P('ImageFile', 'string', '', L('그림 파일', 'Picture file', 'Image', { readOnly: true, tip: { ko: '가져올 때의 파일 이름 (그림은 문서 안에 있습니다)', en: 'The file name when it was imported (the picture is inside the document)' } })),
    P('ImageData', 'data', '', L('그림 데이터', 'Picture data', 'Image', { hidden: true })),
    P('PixelWidth', 'int', 0, L('가로 픽셀', 'Width (pixels)', 'Image', { readOnly: true })),
    P('PixelHeight', 'int', 0, L('세로 픽셀', 'Height (pixels)', 'Image', { readOnly: true })),
    P('Transparency', 'percent', 0, L('투명도', 'Transparency', 'Image', { min: 0, max: 95 })),
    P('Width', 'length', 100, L('너비', 'Width', 'Real size', { min: 1e-6 })),
    P('Height', 'length', 100, L('높이', 'Height', 'Real size', { min: 1e-6 })),
    P('LockAspect', 'bool', true, L('비율 고정', 'Lock aspect ratio', 'Real size', { tip: { ko: '켜면 너비나 높이 하나를 바꿀 때 다른 하나가 그림 비율대로 따라갑니다', en: 'When on, changing the width or the height changes the other in the picture’s proportion' } })),
    P('LastSize', 'floatList', [], L('이전 크기', 'Last size', 'Real size', { hidden: true })),
  ],
  centerClass: ImageView,
  build: (o, ctx) => {
    const p = o.props;
    const aspect = p.PixelWidth > 0 && p.PixelHeight > 0 ? p.PixelHeight / p.PixelWidth : 0;
    const s = lockedSize({ width: Number(p.Width), height: Number(p.Height), lock: p.LockAspect !== false, aspect, lastWidth: p.LastSize?.[0] ?? null, lastHeight: p.LastSize?.[1] ?? null });
    p.Width = round(s.width); p.Height = round(s.height); p.LastSize = [p.Width, p.Height];
    const shape = polygonFace(ctx.R, imageCorners(p.Placement, p.Width, p.Height));
    const f = imageFrame(p.Placement);
    const texture = p.ImageData ? { url: p.ImageData, origin: f.origin, xDir: f.xDir, yDir: f.yDir, width: p.Width, height: p.Height, opacity: 1 - Math.min(95, Math.max(0, Number(p.Transparency) || 0)) / 100 } : null;
    if (!p.ImageData) ctx.warn?.(isKoDoc(ctx) ? '그림이 없습니다: 그림 바꾸기로 고르세요' : 'No picture: choose one with Change picture');
    return { shape, texture, image: true, info: { pixels: [p.PixelWidth, p.PixelHeight], size: [p.Width, p.Height], mmPerPixel: p.PixelWidth ? round(p.Width / p.PixelWidth) : null } };
  },
});

const isKoDoc = (ctx) => (ctx.language ?? ctx.doc?.language ?? 'en') === 'ko';

// ───────────────────────── helpers

const images = (app) => (app.doc?.()?.list() ?? []).filter((o) => o.type === 'image.plane');
/** The picture a command works on: the selected one, else the only one in the document. */
export function activeImage(app) {
  const doc = app.doc?.();
  if (!doc) return null;
  const picked = (app.selectedObjects?.() ?? []).find((n) => doc.get(n)?.type === 'image.plane');
  if (picked) return picked;
  const all = images(app);
  return all.length === 1 ? all[0].name : null;
}

/** Reads a picture file: { name, bytes, mime, width, height, url } (throws when it is not a picture). */
export function readPicture(file) {
  const mime = mimeOfName(file.name) ?? 'image/png';
  const size = imageSize(file.bytes);
  if (!size || !size.width || !size.height) throw new Error(`not a picture: ${file.name}`);
  return { name: file.name, bytes: file.bytes, mime: size.format === 'svg' ? 'image/svg+xml' : mime, width: size.width, height: size.height, url: dataUrlOf(file.bytes, size.format === 'svg' ? 'image/svg+xml' : mime) };
}

const ACCEPT = IMAGE_EXTENSIONS.map((e) => `.${e}`).join(',');
const stem = (name) => String(name ?? '').replace(/\.[^.]+$/, '');

async function pickPicture(app, context) {
  if (context.file) return readPicture(context.file);
  const [f] = (await app.openFiles({ accept: ACCEPT })) ?? [];
  if (!f) return null;
  try { return readPicture(f); } catch { app.notify?.('error', T(app, `그림을 읽을 수 없습니다: ${f.name}`, `Could not read the picture ${f.name}`)); return null; }
}

// ───────────────────────── commands

defineCommand('image.import', {
  icon: 'imageImport', ko: '그림 평면 가져오기…', en: 'Import image plane…',
  tipKo: '그림 파일(PNG·JPEG·BMP·WEBP·SVG)을 골라 평면(XY·XZ·YZ)에 실제 크기로 놓습니다. 그림은 문서 안에 저장됩니다.',
  tipEn: 'Puts a picture file (PNG, JPEG, BMP, WEBP, SVG) on a plane (XY, XZ, YZ) at a real size. The picture is stored inside the document.',
  enabled: (app) => app.hasDoc(),
  run: async (app, context = {}) => {
    const pic = await pickPicture(app, context);
    if (!pic) return null;
    const size = initialSize(pic.width, pic.height, context.width ?? null);
    let v = context.plane ? { plane: context.plane, offset: context.offset ?? 0, width: size.width, lock: true, transparency: context.transparency ?? 0 } : null;
    if (!v) {
      v = await app.form({
        ko: '그림 평면 가져오기', en: 'Import image plane', icon: 'imageImport',
        message: { ko: `${pic.name} · ${pic.width} × ${pic.height} 픽셀`, en: `${pic.name} · ${pic.width} × ${pic.height} pixels` },
        fields: [
          { key: 'plane', kind: 'enum', ko: '평면', en: 'Plane', value: 'XY', options: IMAGE_PLANES.map((id) => ({ value: id, ...PLANE_LABELS[id] })) },
          { key: 'offset', kind: 'length', ko: '평면에서 띄우기', en: 'Offset from the plane', value: 0 },
          { key: 'width', kind: 'length', ko: '실제 너비', en: 'Real width', value: round(size.width), min: 1e-6, tip: { ko: '나중에 두 점 크기 맞추기로 정확히 맞출 수 있습니다', en: 'Scale it exactly later with Scale by two points' } },
          { key: 'lock', kind: 'bool', ko: '비율 고정', en: 'Lock aspect ratio', value: true },
          { key: 'transparency', kind: 'percent', ko: '투명도', en: 'Transparency', value: 0, min: 0, max: 95 },
        ],
      });
      if (!v) return null;
    }
    const s = initialSize(pic.width, pic.height, v.width);
    const name = await app.create('image.plane', {
      task: false, label: stem(pic.name) || T(app, '그림', 'Image'),
      props: { ImageFile: pic.name, ImageData: pic.url, PixelWidth: pic.width, PixelHeight: pic.height, Width: round(s.width), Height: round(s.height), LastSize: [round(s.width), round(s.height)], LockAspect: v.lock !== false, Transparency: v.transparency ?? 0, Placement: planePlacement(v.plane, v.offset ?? 0) },
    });
    await app.recompute?.();
    if (name) app.select?.([name]);
    if (!context.noFit) app.setView?.(v.plane === 'XZ' ? 'front' : v.plane === 'YZ' ? 'right' : 'top');
    return name;
  },
});

defineCommand('image.replace', {
  icon: 'imageReplace', ko: '그림 바꾸기…', en: 'Change picture…',
  tipKo: '고른 그림 평면의 그림을 다른 파일로 바꿉니다. 너비는 그대로, 높이는 새 그림의 비율을 따릅니다.',
  tipEn: 'Puts another picture file on the selected image plane. The width stays; the height follows the new picture’s proportion.',
  enabled: (app) => Boolean(activeImage(app)),
  run: async (app, context = {}) => {
    const name = activeImage(app);
    const pic = name ? await pickPicture(app, context) : null;
    if (!pic) return null;
    const doc = app.doc(); const o = doc.get(name);
    const s = initialSize(pic.width, pic.height, o.props.Width);
    app.transact(T(app, '그림 바꾸기', 'Change picture'), () => {
      for (const [k, val] of Object.entries({ ImageFile: pic.name, ImageData: pic.url, PixelWidth: pic.width, PixelHeight: pic.height, Width: round(s.width), Height: round(s.height), LastSize: [round(s.width), round(s.height)] })) doc.setProp(name, k, val);
    });
    await app.recompute?.();
    return name;
  },
});

defineCommand('image.scale', {
  icon: 'imageScale', ko: '두 점으로 크기 맞추기', en: 'Scale by two points',
  tipKo: '그림 위의 두 점을 3D 보기에서 누르고 그 사이의 실제 거리를 입력하면 그림 전체가 그 비율로 커지거나 작아집니다(첫 점은 제자리).',
  tipEn: 'Click two points on the picture in the 3D view and type the real distance between them: the whole picture is scaled by that ratio (the first point stays put).',
  enabled: (app) => Boolean(activeImage(app)),
  run: async (app, context = {}) => {
    const name = activeImage(app);
    if (!name) return null;
    const doc = app.doc();
    let points = context.points ?? null;
    if (!points) {
      if (!app.pickModelPoints) return null;
      const picked = await app.pickModelPoints(2, {
        objects: [name],
        message: T(app, '그림 위의 첫 점과 둘째 점을 차례로 누르세요 (Esc: 취소).', 'Click the first and then the second point on the picture (Esc cancels).'),
        next: T(app, '이제 둘째 점을 누르세요.', 'Now click the second point.'),
      });
      if (!picked) return null;
      points = picked.map((p) => p.point);
    }
    const measured = Math.hypot(...points[1].map((v, i) => v - points[0][i]));
    if (!(measured > 1e-9)) { app.notify?.('error', T(app, '두 점이 같습니다. 서로 다른 두 점을 누르세요.', 'The two points are the same; click two different points.')); return null; }
    let distance = context.distance ?? null;
    if (distance == null) {
      const text = await app.prompt({ title: T(app, '두 점으로 크기 맞추기', 'Scale by two points'), label: T(app, `실제 거리 (mm) — 지금 ${round(measured)} mm`, `Real distance (mm) — now ${round(measured)} mm`), value: String(round(measured)), icon: 'imageScale' });
      if (text == null) return null;
      distance = Number(String(text).replace(/mm\s*$/i, '').trim());
    }
    if (!(distance > 0)) { app.notify?.('error', T(app, '거리는 0보다 커야 합니다.', 'The distance must be more than zero.')); return null; }
    const o = doc.get(name);
    const r = scaleByPoints(points[0], points[1], distance, { placement: o.props.Placement, width: o.props.Width, height: o.props.Height });
    app.transact(T(app, '그림 크기 맞추기', 'Scale picture'), () => {
      doc.setProp(name, 'Width', r.width); doc.setProp(name, 'Height', r.height); doc.setProp(name, 'LastSize', [r.width, r.height]); doc.setProp(name, 'Placement', r.placement);
    });
    await app.recompute?.();
    app.notify?.('success', T(app, `그림을 ${round(r.factor)} 배로 맞췄습니다: ${r.width} × ${r.height} mm`, `Scaled the picture by ${round(r.factor)}: ${r.width} × ${r.height} mm`));
    return r;
  },
});

defineCommand('image.open', {
  icon: 'imageOpenTab', ko: '그림 탭에서 보기', en: 'Open image in a tab',
  tipKo: '고른 그림을 탭에서 엽니다: 끌어 옮기고, 휠로 확대·축소하고, 픽셀과 mm 위치를 봅니다.',
  tipEn: 'Opens the selected picture in a tab: drag to pan, wheel to zoom, and read the pixel and millimetre position.',
  enabled: (app) => Boolean(activeImage(app)),
  run: (app) => { const name = activeImage(app); if (name) app.openSheet?.(name); return name; },
});

defineCommand('image.trace', {
  icon: 'imageTrace', ko: '그림 위에 스케치', en: 'Sketch on image',
  tipKo: '그림 평면에 붙은 스케치를 만들어 편집을 엽니다: 그림을 따라 선을 그립니다. 그림을 옮기면 스케치도 따라갑니다.',
  tipEn: 'Makes a sketch attached to the picture’s plane and opens it for editing, to draw over the picture. Moving the picture moves the sketch too.',
  enabled: (app) => Boolean(activeImage(app)),
  run: async (app) => {
    const name = activeImage(app);
    if (!name) return null;
    const label = `${app.doc().get(name).label} ${T(app, '따라 그리기', 'trace')}`;
    const sketch = await app.create('sketch', { task: false, label, props: { MapMode: 'ObjectXY', Support: { obj: name, subs: [] }, AttachmentOffset: { base: [0, 0, 0.05], axis: [0, 0, 1], angle: 0 } } });
    if (sketch) await app.editSketch?.(sketch);
    return sketch;
  },
});

defineCommand('image.lockAspect', {
  icon: 'imageAspect', ko: '비율 고정 켜기/끄기', en: 'Toggle aspect lock',
  tipKo: '고른 그림 평면의 비율 고정을 켜거나 끕니다. 켤 때 높이를 너비에 맞춥니다.',
  tipEn: 'Turns the aspect lock of the selected image plane on or off; turning it on fits the height to the width.',
  enabled: (app) => Boolean(activeImage(app)),
  checked: (app) => { const n = activeImage(app); return Boolean(n && app.doc().get(n).props.LockAspect !== false); },
  run: async (app) => {
    const name = activeImage(app);
    if (!name) return null;
    const doc = app.doc(); const on = doc.get(name).props.LockAspect === false;
    app.transact(T(app, '비율 고정', 'Aspect lock'), () => { doc.setProp(name, 'LockAspect', on); if (on) doc.setProp(name, 'LastSize', []); });
    await app.recompute?.();
    return on;
  },
});

// ───────────────────────── workbench

defineWorkbench('image', {
  icon: 'imageWorkbench', ko: '그림', en: 'Image', order: 97,
  toolbars: [
    { id: 'image.tools', ko: '그림', en: 'Image', items: ['image.import', 'image.replace', '-', 'image.scale', 'image.lockAspect', '-', 'image.open', 'image.trace'] },
  ],
  menus: [
    { id: 'image', ko: '그림', en: 'Image', items: ['image.import', 'image.replace', '-', 'image.scale', 'image.lockAspect', '-', 'image.open', 'image.trace'] },
  ],
});

export const IMAGE_LOADED = true;
