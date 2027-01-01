// Pictures a macro asks the page for: a chart or cells as a picture (Export, CopyPicture), slides and
// shapes written as picture files, and pictures read from the computer.
import * as native from '../platform/native.js';
import { chartSvg } from '../office/chart.js';
import { drawCamera } from '../sheet/misc.js';
import { imageElement, shownElement, slideThemeOf } from '../sheet/shapelayer.js';
import { slideCanvas, imageCanvas, loadImage } from '../slide/picture.js';
import { svgToPng, chartPng } from '../wordtools.js';
import { normalizeArt, wordArtPng } from '../ui/wordart.js';
import { GifMaker } from '../slide/muxer.js';
import { formats, makeMovie } from '../slide/movie.js';
import { prepareShapes } from '../slide/render.js';
import { t, getLanguage as lang } from '../i18n.js';

const PT = 0.75;
const PICTURES = ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'svg'];
const sizeOf = async (src) => { const img = await loadImage(src); return { width: img?.naturalWidth || 200, height: img?.naturalHeight || 150 }; };
const withNs = (svg) => (svg.includes('xmlns=') ? svg : svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"'));

/** A chart of a sheet: { src, width, height } (a PNG twice as large as it is shown). */
async function chartPicture(chart) {
  const w = Math.max(60, Math.round(chart.w || 0)); const h = Math.max(40, Math.round(chart.h || 0));
  const svg = chartSvg({ ...chart, kind: chart.type ?? chart.kind }, w, h, { background: '#ffffff' });
  return { src: await svgToPng(withNs(svg)), width: w, height: h };
}

const moved = (e, dx, dy) => ({ ...e, x: e.x + dx, y: e.y + dy, ...(e.children ? { children: e.children.map((c) => moved(c, dx, dy)) } : {}) });
/** Elements on a slide of their own size, as a canvas. */
function elementsCanvas(theme, els, scale = 2) {
  const x = Math.min(...els.map((e) => e.x)); const y = Math.min(...els.map((e) => e.y));
  const w = Math.max(1, Math.max(...els.map((e) => e.x + e.w)) - x); const h = Math.max(1, Math.max(...els.map((e) => e.y + e.h)) - y);
  const pres = { width: w, height: h, theme, slides: [], master: null };
  const slide = { id: 'p', elements: els.map((e) => moved(JSON.parse(JSON.stringify(e)), -x, -y)), background: { type: 'solid', color: '#ffffff' } };
  return slideCanvas(pres, slide, 1, Math.max(8, Math.round((w / PT) * scale))).then((canvas) => ({ canvas, width: w / PT, height: h / PT }));
}

/** What a shape, picture, chart or stretch of cells looks like. */
const MIMES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml', avif: 'image/avif', ico: 'image/x-icon' };
async function sheetPicture(e, q) {
  const sheet = e.book.sheets[q.sheet];
  if (!sheet) return null;
  if (q.range) {
    const { r1, c1, r2, c2 } = q.range;
    const wide = (c) => ((sheet.hiddenCols ?? []).includes(c) ? 0 : sheet.colWidths?.[c] ?? sheet.defaultColWidth ?? 72);
    const high = (r) => ((sheet.hiddenRows ?? []).includes(r) ? 0 : sheet.rowHeights?.[r] ?? sheet.defaultRowHeight ?? 22);
    let width = 0; for (let c = c1; c <= c2; c += 1) width += wide(c);
    let height = 0; for (let r = r1; r <= r2; r += 1) height += high(r);
    const name = `'${sheet.name.replaceAll("'", "''")}'!${cellOf(r1, c1)}:${cellOf(r2, c2)}`;
    return { src: drawCamera(e, { source: name }, width, height, 2).toDataURL('image/png'), width, height };
  }
  const chart = (sheet.charts ?? []).find((c) => c.id === q.id);
  if (chart) return chartPicture(chart);
  const image = (sheet.images ?? []).find((i) => i.id === q.id);
  const el = image ? imageElement(image) : (sheet.shapes ?? []).find((s) => s.id === q.id);
  if (!el) return null;
  const { canvas, width, height } = await elementsCanvas(slideThemeOf(e), [shownElement(e, el, q.sheet)]);
  return { src: canvas.toDataURL('image/png'), width, height };
}
const letters = (c) => { let s = ''; for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
const cellOf = (r, c) => `${letters(c)}${r + 1}`;

/** The bytes of a picture file of the kind its name says (PNG when the page cannot write that kind). */
async function pictureBytes(source, ext) {
  const canvas = source instanceof HTMLCanvasElement ? source : await (async () => { const img = await loadImage(source); return imageCanvas(img, img.naturalWidth, img.naturalHeight); })();
  if (ext === 'gif') {
    const gif = new GifMaker(canvas.width, canvas.height, false);
    gif.add(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data, 1);
    return gif.end();
  }
  if (ext === 'bmp') return bmp(canvas);
  const mime = { jpg: 'image/jpeg', jpeg: 'image/jpeg', jpe: 'image/jpeg', webp: 'image/webp' }[ext] ?? 'image/png';
  return native.fromBase64(canvas.toDataURL(mime, 0.92).split(',')[1]);
}
function bmp(canvas) {
  const { width: w, height: h } = canvas;
  const { data } = canvas.getContext('2d').getImageData(0, 0, w, h);
  const line = (w * 3 + 3) & ~3;
  const out = new Uint8Array(54 + line * h);
  const v = new DataView(out.buffer);
  out.set([0x42, 0x4d]);
  v.setUint32(2, out.length, true); v.setUint32(10, 54, true); v.setUint32(14, 40, true);
  v.setInt32(18, w, true); v.setInt32(22, h, true); v.setUint16(26, 1, true); v.setUint16(28, 24, true); v.setUint32(34, line * h, true);
  for (let y = 0; y < h; y += 1) {
    let at = 54 + line * (h - 1 - y);
    for (let x = 0; x < w; x += 1) { const i = (y * w + x) * 4; out[at] = data[i + 2]; out[at + 1] = data[i + 1]; out[at + 2] = data[i]; at += 3; }
  }
  return out;
}

/** The answers about pictures. `files`: the answers about files (vbadocs.js), with their questions to the user. */
export function pictureAsks({ settle, target, read, write, picker }) {
  const save = async (path, source) => {
    const ext = native.extOf(path) || 'png';
    return write(native.extOf(path) ? path : `${path}.png`, await pictureBytes(source, ext), t('filter.pictures'));
  };
  return {
    /** A picture from the computer: by its path after the user agreed, or chosen. */
    picture: async (q) => {
      let src;
      if (q.path) {
        const bytes = await read(q.path);
        if (!bytes) return null;
        const ext = native.extOf(q.path);
        if (!PICTURES.includes(ext) && !['wmf', 'emf', 'emz', 'wmz', 'tif', 'tiff', 'ico', 'heic', 'avif'].includes(ext)) return null;
        src = (await native.readPictureUrl({ name: native.baseName(q.path), file: new File([bytes], native.baseName(q.path), { type: MIMES[ext] ?? '' }) }));
      } else {
        const [file] = await picker.choose([{ name: q.name ? native.baseName(q.name) : t('filter.pictures'), extensions: PICTURES }], { multiple: false });
        if (!file) return null;
        src = await native.readPictureUrl(file);
      }
      return { src, ...await sizeOf(src) };
    },
    copyPicture: async (q) => { const doc = target(q); settle(doc); return sheetPicture(doc.editor, q); },
    exportChart: async (q) => {
      const doc = target(q);
      settle(doc);
      const chart = doc.editor.book.sheets[q.sheet]?.charts?.find((c) => c.id === q.id);
      return chart ? save(q.path, (await chartPicture(chart)).src) : null;
    },
    /** Slides (all of `slides`, into a folder or one file), or one shape, as picture files. */
    exportSlides: async (q) => {
      const doc = target(q);
      settle(doc);
      const { pres } = doc.editor;
      const ext = { jpeg: 'jpg' }[String(q.type ?? '').toLowerCase()] ?? (String(q.type ?? '').toLowerCase() || native.extOf(q.path) || 'png');
      if (q.id) {
        const find = (list) => { for (const e of list) { if (e.id === q.id) return e; const x = e.children?.length ? find(e.children) : null; if (x) return x; } return null; };
        const el = find(pres.slides[q.slides[0]].elements);
        if (!el) return null;
        return save(q.path, (await elementsCanvas(pres.theme, [el])).canvas);
      }
      const sep = q.path.includes('/') && !q.path.includes('\\') ? '/' : '\\';
      for (const i of q.slides) {
        const canvas = await slideCanvas(pres, pres.slides[i], i + 1, q.width || 1280);
        const path = q.folder ? `${q.path.replace(/[\\/]+$/, '')}${sep}${lang() === 'ko' ? '슬라이드' : 'Slide'}${i + 1}.${ext}` : q.path;
        if (!(await save(path, canvas))) return null;
      }
      return true;
    },
    /** The show as a film (Presentation.CreateVideo). */
    video: async (q) => {
      const doc = target(q);
      settle(doc);
      const { pres } = doc.editor;
      await prepareShapes(pres);
      const height = Math.max(120, Math.min(2160, Number(q.height) || 720));
      const width = Math.round((height * pres.width) / pres.height / 2) * 2;
      const can = await formats(width, height, q.fps || 30);
      const wanted = native.extOf(q.path) === 'webm' ? 'webm' : 'mp4';
      const format = [wanted, 'mp4', 'webm'].find((k) => can[k]);
      const blob = format ? await makeMovie(pres, { format, width, fps: Math.max(5, Math.min(60, q.fps || 30)), seconds: q.seconds || 5, useTimings: q.useTimings !== false, animations: true, sound: true }) : null;
      if (!blob) return { error: t('slide.noVideoRecorder') };
      const path = native.extOf(q.path) === format ? q.path : `${q.path.replace(/\.[^.\\/]*$/, '')}.${format}`;
      return write(path, new Uint8Array(await blob.arrayBuffer()), t('slide.exportVideo'));
    },
    /** A chart's picture for a text document. */
    drawChart: async (q) => { const src = await chartPng(q.chart, q.width, q.height); return { src, ...await sizeOf(src) }; },
    /** Decorative text for a text document. */
    drawArt: async (q) => { const { png, width, height } = wordArtPng(normalizeArt(q.art)); return { src: png, width: width / PT, height: height / PT }; },
    size: async (q) => sizeOf(q.src),
  };
}
