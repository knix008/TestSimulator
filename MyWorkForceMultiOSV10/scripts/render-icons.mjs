import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function crc32(buf) {
  let c = ~0;
  for (const byte of buf) {
    c ^= byte;
    for (let i = 0; i < 8; i += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

// ── drawing: signed distances, so every edge is smooth at any size
/** Signed distance from (x, y) to a rounded rectangle (negative inside). */
function roundRect(x, y, x0, y0, x1, y1, r) {
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const qx = Math.abs(x - cx) - ((x1 - x0) / 2 - r);
  const qy = Math.abs(y - cy) - ((y1 - y0) / 2 - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const mix = (a, b, t) => a.map((value, i) => value + (b[i] - value) * t);
const smooth = (e0, e1, v) => { const t = clamp((v - e0) / (e1 - e0)); return t * t * (3 - 2 * t); };
const hex = (text) => [1, 3, 5].map((at) => parseInt(text.slice(at, at + 2), 16) / 255);

/** Paints colour `rgb` with coverage `alpha` over the pixel (straight alpha, 0–1). */
function over(px, rgb, alpha) {
  if (alpha <= 0) return;
  const outA = alpha + px[3] * (1 - alpha);
  for (let i = 0; i < 3; i += 1) px[i] = outA ? (rgb[i] * alpha + px[i] * px[3] * (1 - alpha)) / outA : 0;
  px[3] = outA;
}

/**
 * The program icon: a blue tile with three white columns (a board), drawn in 3D. The tile has a soft shadow,
 * a visible thickness, a light-to-dark face, a bevelled rim lit from the top left and a gloss; the columns are
 * raised blocks with sides of their own and shadows on the tile.
 */
function png(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const u = size;
  // The tile (face) and how deep it is.
  const t0 = 0.12 * u;
  const t1 = 0.88 * u;
  const tileTop = 0.1 * u;
  const tileBottom = 0.84 * u;
  const depth = Math.max(1, 0.05 * u);
  const radius = 0.2 * u;
  const tile = (x, y) => roundRect(x, y, t0, tileTop, t1, tileBottom, radius);
  // The columns.
  const pad = 0.25 * u;
  const gap = 0.045 * u;
  const width = (u - pad * 2 - gap * 2) / 3;
  const top = 0.26 * u;
  const heights = [0.42, 0.27, 0.35];
  const lift = Math.max(1, 0.03 * u);
  const columns = heights.map((h, i) => {
    const x0 = pad + i * (width + gap);
    return { x0, x1: x0 + width, y0: top, y1: top + h * u, r: width * 0.24 };
  });
  const column = (c, x, y, dy = 0) => roundRect(x, y - dy, c.x0, c.y0, c.x1, c.y1, c.r);

  const faceTop = hex('#6a98ff');
  const faceBottom = hex('#1d46c4');
  const side = hex('#12308f');
  const cardTop = hex('#ffffff');
  const cardBottom = hex('#d9e4ff');
  const cardSide = hex('#9fb4ea');
  const aa = 0.75;
  const cover = (d) => clamp(0.5 - d / aa);

  for (let y = 0; y < size; y += 1) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x += 1) {
      const px = [0, 0, 0, 0];
      const X = x + 0.5;
      const Y = y + 0.5;
      // 1. Soft shadow under the whole tile.
      const blur = Math.max(1, 0.045 * u);
      const shadow = 1 - smooth(-blur, blur, tile(X, Y - depth - 0.03 * u));
      over(px, [0.02, 0.05, 0.18], 0.38 * shadow);
      // 2. The tile's thickness: the same shape lower down, darker.
      over(px, side, cover(tile(X, Y - depth)));
      // 3. The face: a gradient from the top, a lit/dark bevel at the rim and a gloss.
      const d = tile(X, Y);
      const faceAlpha = cover(d);
      if (faceAlpha > 0) {
        let rgb = mix(faceTop, faceBottom, clamp((Y - tileTop) / (tileBottom - tileTop)));
        const bevel = Math.max(1, 0.035 * u);
        const rim = 1 - smooth(0, bevel, -d);
        if (rim > 0) {
          // The rim's slope faces outwards: light comes from the top left.
          const e = 0.5;
          const nx = tile(X + e, Y) - tile(X - e, Y);
          const ny = tile(X, Y + e) - tile(X, Y - e);
          const length = Math.hypot(nx, ny) || 1;
          const light = (-(nx / length) * 0.55 - (ny / length) * 0.83);
          rgb = light > 0 ? mix(rgb, [1, 1, 1], rim * light * 0.55) : mix(rgb, [0.03, 0.1, 0.35], rim * -light * 0.45);
        }
        // Gloss: an elliptic sheen over the upper part of the face.
        const gx = (X - 0.5 * u) / (0.46 * u);
        const gy = (Y - 0.2 * u) / (0.26 * u);
        const gloss = 1 - smooth(0.55, 1, Math.hypot(gx, gy));
        rgb = mix(rgb, [1, 1, 1], 0.16 * gloss);
        over(px, rgb, faceAlpha);
      }
      // 4. The columns: a shadow on the tile, a side, and a lit face.
      for (const c of columns) {
        const soft = Math.max(1, 0.03 * u);
        const cast = 1 - smooth(-soft, soft, roundRect(X - 0.012 * u, Y - lift - 0.025 * u, c.x0, c.y0, c.x1, c.y1, c.r));
        over(px, [0.02, 0.08, 0.3], 0.35 * cast * faceAlpha);
        over(px, cardSide, cover(column(c, X, Y, lift)));
        const cd = column(c, X, Y);
        const ca = cover(cd);
        if (ca > 0) {
          let rgb = mix(cardTop, cardBottom, clamp((Y - c.y0) / (c.y1 - c.y0)));
          // A bright top edge and a slightly darker lower edge give the block a rounded top.
          const edge = Math.max(1, 0.02 * u);
          const rim = 1 - smooth(0, edge, -cd);
          if (Y < c.y0 + c.r) rgb = mix(rgb, [1, 1, 1], rim * 0.8);
          else rgb = mix(rgb, [0.7, 0.77, 0.93], rim * 0.35);
          over(px, rgb, ca);
        }
      }
      const offset = y * (size * 4 + 1) + 1 + x * 4;
      raw[offset] = Math.round(clamp(px[0]) * 255);
      raw[offset + 1] = Math.round(clamp(px[1]) * 255);
      raw[offset + 2] = Math.round(clamp(px[2]) * 255);
      raw[offset + 3] = Math.round(clamp(px[3]) * 255);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function ico(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = 6 + images.length * 16;
  const entries = images.map(({ size, data }) => {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += data.length;
    return entry;
  });
  return Buffer.concat([header, ...entries, ...images.map((image) => image.data)]);
}

function icns(entries) {
  const chunks = entries.map(({ type, data }) => {
    const head = Buffer.alloc(8);
    head.write(type, 0, 4, 'ascii');
    head.writeUInt32BE(data.length + 8, 4);
    return Buffer.concat([head, data]);
  });
  const body = Buffer.concat(chunks);
  const head = Buffer.alloc(8);
  head.write('icns', 0, 4, 'ascii');
  head.writeUInt32BE(body.length + 8, 4);
  return Buffer.concat([head, body]);
}

const sizes = [16, 32, 48, 64, 128, 256, 512, 1024];
const images = Object.fromEntries(sizes.map((size) => [size, png(size)]));
// The program's pictures live in assets/ at the project root: the bundle icons in assets/icons (tauri.conf.json
// points there) and a 256 px copy for documents and the web.
const icons = path.join(root, 'assets', 'icons');
mkdirSync(icons, { recursive: true });
mkdirSync(path.join(root, 'public'), { recursive: true });
writeFileSync(path.join(icons, '32x32.png'), images[32]);
writeFileSync(path.join(icons, '128x128.png'), images[128]);
writeFileSync(path.join(icons, '128x128@2x.png'), images[256]);
writeFileSync(path.join(icons, 'icon.ico'), ico([16, 32, 48, 256].map((size) => ({ size, data: images[size] }))));
writeFileSync(path.join(icons, 'icon.icns'), icns([
  ['icp5', 32], ['icp6', 64], ['ic07', 128], ['ic08', 256], ['ic09', 512], ['ic10', 1024],
].map(([type, size]) => ({ type, data: images[size] }))));
// Shown at up to 76 px (start page, About, Talk): a 32 px image would be blurred when scaled up.
writeFileSync(path.join(root, 'public', 'icon.png'), images[256]);
writeFileSync(path.join(root, 'assets', 'icon-256.png'), images[256]);
console.log('icons written');
