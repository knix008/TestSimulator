// How a compositor node gets its inputs: pictures laid over the frame the node works in, typed values as they are. A node that knows nothing of pictures
// (arithmetic, textures) is worked out for each pixel; one from an older document gets its colours spread out as pictures, as it did then.
import { filled, isPicture, realize, sameSize, steps, uprightFrame } from './comp/kit.js';

export { isPicture };

/** A picture of one colour, as large as the render. Kept for the run, as several sockets may ask for the same. */
export function flatPicture(value, ctx, frame = null) {
  const { width, height } = frame ?? (isPicture(ctx.render) ? ctx.render : { width: 1, height: 1 });
  const key = `flat|${width}x${height}|${Array.isArray(value) ? value.join() : value}`;
  if (!ctx.memo.has(key)) ctx.memo.set(key, filled(value, width, height));
  return ctx.memo.get(key);
}

const HANDS_ON = new Set(['GROUP', 'NG_INPUT', 'NG_OUTPUT', 'REROUTE', 'FRAME']);
const bright = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
const laid = (p, frame) => steps.realize?.(p, frame) ?? realize(p, frame);
const placed = (result, frame) => {
  if (!frame?.place) return result;
  for (const name of Object.keys(result)) { const p = result[name]; if (isPicture(p) && p.place === undefined && sameSize(p, frame)) { if (p === result[name] && Object.isExtensible(p)) p.place = frame.place; } }
  return result;
};

/** Runs a compositor node: `input(name)` gives what is wired or typed, `run(read)` the node with inputs as it wants them. */
export function runWithPictures(spec, type, sockets, input, run, ctx = {}) {
  if (HANDS_ON.has(type) || spec.comp === 'OWN') return run(input);
  const given = new Map();
  for (const s of sockets) { const v = input(s.name); if (isPicture(v)) given.set(s.name, v); }
  // The frame a node works in is that of the first picture it gets, in the order its sockets say.
  let first = null;
  let least = Infinity;
  sockets.forEach((s, i) => { const rank = s.own ? Infinity : s.rank ?? i; if (given.has(s.name) && rank < least) { least = rank; first = given.get(s.name); } });
  const frame = first && uprightFrame(first);
  const own = new Set(sockets.filter((s) => s.own).map((s) => s.name));
  const held = new Map();
  const onFrame = (name) => { const p = given.get(name); if (own.has(name) || !frame) return p; if (!held.has(name)) held.set(name, laid(p, frame)); return held.get(name); };
  if (spec.comp) return placed(run((name, ...more) => (given.has(name) ? onFrame(name) : input(name, ...more))), frame);
  if (!sockets.some((s) => s.type === 'IMAGE')) return placed(eachPixel(spec, sockets, given, onFrame, input, run, ctx, frame), frame);

  const pictures = (name, ...more) => {
    if (given.has(name)) return onFrame(name);
    const v = input(name, ...more);
    return (typeof v === 'number' || Array.isArray(v)) && sockets.find((s) => s.name === name)?.type === 'IMAGE' ? flatPicture(v, ctx, frame) : v;
  };
  const numbers = sockets.filter((s) => s.type === 'VALUE' && given.has(s.name)).map((s) => s.name);
  if (!numbers.length) return placed(run(pictures), frame);
  const main = sockets.find((s) => s.type === 'IMAGE');
  // How strongly the node works, from place to place: between its picture as it came and as the node makes it. Any other number is the picture's mean.
  const means = new Map();
  for (const name of numbers) if (name !== 'Fac') { const d = onFrame(name).data; let sum = 0; for (let k = 0; k < d.length; k += 4) sum += bright(d, k); means.set(name, sum / (d.length / 4)); }
  const share = given.has('Fac') ? onFrame('Fac') : null;
  const result = run((name, ...more) => (name === 'Fac' && share ? 1 : means.has(name) ? means.get(name) : pictures(name, ...more)));
  const from = share && pictures(main.name);
  if (!isPicture(from)) return placed(result, frame);
  return placed(Object.fromEntries(Object.entries(result).map(([name, p]) => {
    if (!isPicture(p) || p.width !== from.width || p.height !== from.height || share.width !== p.width || share.height !== p.height) return [name, p];
    const [a, b, f, data] = [from.data, p.data, share.data, new Float32Array(p.data.length)];
    for (let k = 0; k < data.length; k += 4) { const t = Math.max(0, Math.min(1, bright(f, k))); for (let c = 0; c < 4; c++) data[k + c] = a[k + c] + (b[k + c] - a[k + c]) * t; }
    return [name, { width: p.width, height: p.height, data }];
  })), frame);
}

/** Plain arithmetic and textures, once for each pixel. A texture with nothing wired into its vector is laid over the frame: −1…1 along the longer side, y up. */
function eachPixel(spec, sockets, given, onFrame, input, run, ctx, frame) {
  const spread = spec.cat === 'Texture' && !given.has('Vector') && sockets.some((s) => s.name === 'Vector');
  if (!given.size && !spread) return run(input);
  const { width, height } = frame ?? ctx.render ?? { width: 1, height: 1 };
  const pixels = new Map();
  for (const name of given.keys()) { const s = sockets.find((x) => x.name === name); pixels.set(name, { d: onFrame(name).data, kind: s.type }); }
  const out = {};
  const half = Math.max(width, height) / 2;
  const at = [0, 0, 0];
  const around = spread ? { ...ctx, position: at, generated: at, uv: at } : null;
  let i = 0;
  const read = (name, ...more) => { const p = pixels.get(name); if (p) return p.kind === 'COLOR' || p.kind === 'VECTOR' ? [p.d[i], p.d[i + 1], p.d[i + 2]] : p.d[i]; return spread && name === 'Vector' ? more.length ? more[0] : [...at] : input(name, ...more); };
  const kinds = Object.fromEntries((spec.sockets ? [] : spec.outputs).map((s) => [s.name, s.type]));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++, i += 4) {
    if (spread) { at[0] = (x + 0.5 - width / 2) / half; at[1] = (height / 2 - y - 0.5) / half; }
    const result = run(read, around);
    for (const name in result) {
      const v = result[name];
      const isList = Array.isArray(v);
      const p = (out[name] ??= { width, height, data: new Float32Array(width * height * 4), ...(isList || kinds[name] === 'COLOR' || kinds[name] === 'VECTOR' ? {} : { grey: true }) });
      const { data } = p;
      data[i] = isList ? v[0] : Number(v); data[i + 1] = isList ? v[1] : data[i]; data[i + 2] = isList ? v[2] : data[i]; data[i + 3] = isList && v.length > 3 ? v[3] : 1;
    }
  }
  return out;
}
