// Compositor sockets that get another kind of thing than they ask for: a colour or a number where a picture is wanted is a picture of that one colour, and a
// picture where a number is wanted works pixel by pixel.

export const isPicture = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x) && x.width > 0 && 'data' in x;

/** A picture of one colour, as large as the render. Kept for the run, as several sockets may ask for the same. */
export function flatPicture(value, ctx) {
  const color = Array.isArray(value) ? value : [value, value, value];
  const { width, height } = isPicture(ctx.render) ? ctx.render : { width: 1, height: 1 };
  const key = `flat|${color.join()}`;
  if (!ctx.memo.has(key)) {
    const data = new Float32Array(width * height * 4);
    const [r, g, b, a = 1] = color;
    for (let i = 0; i < data.length; i += 4) { data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = a; }
    ctx.memo.set(key, { width, height, data });
  }
  return ctx.memo.get(key);
}

const HANDS_ON = new Set(['GROUP', 'NG_INPUT', 'NG_OUTPUT', 'REROUTE', 'FRAME']);
const bright = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];

/** Runs a compositor node whose number sockets may be given pictures. With none of those it is the plain run. */
export function runWithPictures(spec, type, sockets, input, run) {
  if (HANDS_ON.has(type)) return run(input);
  const given = new Map();
  for (const s of sockets) if (s.type === 'VALUE') { const v = input(s.name); if (isPicture(v)) given.set(s.name, v); }
  if (!given.size) return run(input);
  const main = sockets.find((s) => s.type === 'IMAGE');
  if (!main) {
    // Plain arithmetic, once for each pixel.
    const first = [...given.values()][0];
    const pixels = new Map([...given].filter(([, p]) => p.width === first.width && p.height === first.height).map(([name, p]) => [name, p.data]));
    const out = {};
    let i = 0;
    const read = (name, ...more) => { const d = pixels.get(name); return d ? bright(d, i) : given.has(name) ? 0 : input(name, ...more); };
    for (; i < first.data.length; i += 4) {
      const result = run(read);
      for (const [name, v] of Object.entries(result)) {
        const data = (out[name] ??= { width: first.width, height: first.height, data: new Float32Array(first.data.length) }).data;
        const isColor = Array.isArray(v);
        data[i] = isColor ? v[0] : Number(v); data[i + 1] = isColor ? v[1] : data[i]; data[i + 2] = isColor ? v[2] : data[i]; data[i + 3] = 1;
      }
    }
    return out;
  }
  // How strongly the node works, from place to place: between its picture as it came and as the node makes it. Any other number is the picture's mean.
  const means = new Map();
  for (const [name, p] of given) if (name !== 'Fac') { const d = p.data; let sum = 0; for (let k = 0; k < d.length; k += 4) sum += bright(d, k); means.set(name, sum / (d.length / 4)); }
  const share = given.get('Fac');
  const result = run((name, ...more) => (name === 'Fac' && share ? 1 : means.has(name) ? means.get(name) : input(name, ...more)));
  const from = share && input(main.name);
  if (!isPicture(from)) return result;
  return Object.fromEntries(Object.entries(result).map(([name, p]) => {
    if (!isPicture(p) || p.width !== from.width || p.height !== from.height || share.width !== p.width || share.height !== p.height) return [name, p];
    const [a, b, f, data] = [from.data, p.data, share.data, new Float32Array(p.data.length)];
    for (let k = 0; k < data.length; k += 4) { const t = Math.max(0, Math.min(1, bright(f, k))); for (let c = 0; c < 4; c++) data[k + c] = a[k + c] + (b[k + c] - a[k + c]) * t; }
    return [name, { width: p.width, height: p.height, data }];
  }));
}
