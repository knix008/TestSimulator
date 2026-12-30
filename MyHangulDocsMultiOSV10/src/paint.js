// Draws the engine's drawing steps (api.rs, pack) on a canvas. Letters come as outlines, once each
// and kept as paths; a letter none of the engine's fonts has is drawn with the system's own font.
import { ask, call } from './engine.js';

const MISSING = 65535;
const outlines = new Map(); // font → Map(letter → Path2D)
const SYSTEM = '"Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans CJK KR", "Segoe UI Emoji", sans-serif';

function letters(font, codes, words, at, n) {
  let have = outlines.get(font);
  if (!have) outlines.set(font, have = new Map());
  let wanted = '';
  const asked = [];
  for (let i = 0; i < n; i += 1) { const c = codes[at + i * 3]; if (!have.has(c)) { have.set(c, null); wanted += String.fromCodePoint(c); asked.push(c); } }
  if (wanted) call('glyphs', { font, chars: wanted }).forEach((d, i) => have.set(asked[i], d ? new Path2D(d) : null));
  return have;
}
/** After fonts were added: letters may look different. */
export const forgetLetters = () => outlines.clear();

const hex = (c) => `#${((c & 255) << 16 | (c & 0xff00) | c >> 16 & 255).toString(16).padStart(6, '0')}`;

/** The pictures of one document, ready to be drawn; `changed` is called when one has arrived. */
export class Pictures {
  constructor(doc, changed) { this.doc = doc; this.changed = changed; this.list = new Map(); }
  get(bin, bright, contrast, effect) {
    const key = `${bin}/${bright}/${contrast}/${effect}`;
    const known = this.list.get(key);
    if (known !== undefined) return known;
    this.list.set(key, null);
    try {
      const { value: kind, data } = ask('picture', { doc: this.doc, bin, bright, contrast, effect });
      const type = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml', webp: 'image/webp' }[kind] ?? 'image/png';
      const image = new Image();
      const url = URL.createObjectURL(new Blob([data], { type }));
      image.onload = () => { this.list.set(key, image); URL.revokeObjectURL(url); this.changed(); };
      image.onerror = () => URL.revokeObjectURL(url);
      image.src = url;
    } catch { /* a picture that cannot be shown: its frame stays */ }
    return null;
  }
  forget() { this.list.clear(); }
  /** Whether every picture asked for has come (the pictures of the checks wait for it). */
  get ready() { return ![...this.list.values()].includes(null); }
}

/** Draws the steps `data` on `ctx`; `k` is dots for one unit (1/7200 inch), (ox, oy) the page's corner in dots. */
export function draw(ctx, data, k, pictures, ox = 0, oy = 0) {
  const u = new Uint32Array(data.buffer, data.byteOffset, data.byteLength >> 2);
  const f = new Float32Array(u.buffer, u.byteOffset, u.length);
  const page = () => ctx.setTransform(k, 0, 0, k, ox, oy);
  const see = (t) => { ctx.globalAlpha = 1 - t / 255; };
  let i = 0;
  const path = () => {
    const p = new Path2D();
    let n = u[i]; i += 1;
    for (; n > 0; n -= 1) {
      const kind = u[i]; i += 1;
      if (kind === 0) { p.moveTo(f[i], f[i + 1]); i += 2; } else if (kind === 1) { p.lineTo(f[i], f[i + 1]); i += 2; } else if (kind === 2) { p.bezierCurveTo(f[i], f[i + 1], f[i + 2], f[i + 3], f[i + 4], f[i + 5]); i += 6; } else p.closePath();
    }
    return p;
  };
  const stops = (g) => { let n = u[i]; i += 1; for (; n > 0; n -= 1) { g.addColorStop(Math.min(1, Math.max(0, f[i])), hex(u[i + 1])); i += 2; } return g; };
  page();
  while (i < u.length) {
    const kind = u[i]; i += 1;
    if (kind === 1) {
      const font = u[i];
      const [a, b, c, d] = [f[i + 1], f[i + 2], f[i + 3], f[i + 4]];
      const color = hex(u[i + 5]); see(u[i + 6]);
      const heavy = f[i + 7]; const n = u[i + 8]; i += 9;
      ctx.fillStyle = color;
      const size = Math.hypot(b, d) || 1;
      if (heavy) { ctx.strokeStyle = color; ctx.lineWidth = heavy / size; ctx.lineJoin = 'round'; }
      const shapes = font === MISSING ? null : letters(font, u, f, i, n);
      if (!shapes) { ctx.font = `1000px ${SYSTEM}`; ctx.textBaseline = 'alphabetic'; }
      for (let j = 0; j < n; j += 1, i += 3) {
        const x = f[i + 1]; const y = f[i + 2];
        if (shapes) {
          const shape = shapes.get(u[i]);
          if (!shape) continue;
          ctx.setTransform(k * a, k * c, k * b, k * d, ox + k * x, oy + k * y);
          ctx.fill(shape);
          if (heavy) ctx.stroke(shape);
        } else {
          ctx.setTransform(k * a / 1000, k * c / 1000, k * b / 1000, k * d / 1000, ox + k * x, oy + k * y);
          ctx.fillText(String.fromCodePoint(u[i]), 0, 0);
        }
      }
      page();
    } else if (kind === 2) {
      const paint = u[i]; i += 1;
      if (paint === 0) { ctx.fillStyle = hex(u[i]); i += 1; } else if (paint === 1) { const g = ctx.createLinearGradient(f[i], f[i + 1], f[i + 2], f[i + 3]); i += 4; ctx.fillStyle = stops(g); } else { const g = ctx.createRadialGradient(f[i], f[i + 1], 0, f[i], f[i + 1], Math.max(1, f[i + 2])); i += 3; ctx.fillStyle = stops(g); }
      see(u[i]); i += 1;
      ctx.fill(path(), 'evenodd');
    } else if (kind === 3) {
      ctx.strokeStyle = hex(u[i]);
      // Never thinner than a dot of the screen can show.
      ctx.lineWidth = Math.max(f[i + 1], 0.7 / k); see(u[i + 2]);
      const n = u[i + 3]; i += 4;
      ctx.setLineDash(n ? Array.from(f.subarray(i, i + n)) : []); i += n;
      ctx.lineJoin = 'miter'; ctx.lineCap = 'butt';
      ctx.stroke(path());
      if (n) ctx.setLineDash([]);
    } else if (kind === 4) {
      const m = f.subarray(i + 1, i + 7); const crop = f.subarray(i + 7, i + 11);
      see(u[i + 11]);
      const image = pictures?.get(u[i], Math.round(f[i + 12]), Math.round(f[i + 13]), u[i + 14]);
      i += 15;
      if (image) {
        ctx.save();
        ctx.transform(m[0], m[3], m[1], m[4], m[2], m[5]);
        const w = image.naturalWidth || 300; const h = image.naturalHeight || 150;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(image, crop[0] * w, crop[1] * h, Math.max(1, (crop[2] - crop[0]) * w), Math.max(1, (crop[3] - crop[1]) * h), 0, 0, 1, 1);
        ctx.restore();
      }
    } else if (kind === 5) { ctx.save(); ctx.clip(path(), 'evenodd'); } else if (kind === 6) { ctx.restore(); page(); } else break;
  }
  ctx.globalAlpha = 1;
}
