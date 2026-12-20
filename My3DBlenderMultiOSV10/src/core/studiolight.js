// Studio lights of one's own for solid shading: up to four lamps that stand still before the viewer, each with a direction, a colour, the colour of its
// shine and how soft it is, and light from everywhere.
//
//   light = { id, name, lamps: [{ on, direction, color, shine, smooth }], ambient }      colours are linear; x to the right, y up, z to the viewer
export const LAMPS = 4;
export const LIGHT_FORMAT = 'my3d.studiolight';
const lamp = (direction, color, shine, smooth, on = true) => ({ on, direction, color, shine, smooth });
const grey = (x) => [x, x, x];
/** The light of the program's own solid shading, said in these lamps: a key, a fill, and the sky over the ground. */
export const standardLight = () => ({ lamps: [lamp([0.379, 0.531, 0.758], grey(0.446), grey(0.08), 0), lamp([-0.692, -0.207, 0.692], grey(0.175), grey(0.03), 0), lamp([0, 1, 0], grey(0.538), grey(0), 1), lamp([0, 0, 1], grey(0), grey(0), 0, false)], ambient: grey(0.017) });

const within = (x, low, high, otherwise) => (Number.isFinite(x) ? Math.max(low, Math.min(high, x)) : otherwise);
const three = (v, low, high, otherwise) => (Array.isArray(v) ? [0, 1, 2].map((i) => within(v[i], low, high, otherwise[i])) : [...otherwise]);
/** A light with nothing in it but what it should have. */
export function cleanLight(x) {
  const base = standardLight();
  return {
    lamps: Array.from({ length: LAMPS }, (_, i) => {
      const l = x?.lamps?.[i] ?? {};
      const direction = three(l.direction, -1, 1, base.lamps[i].direction);
      return { on: l.on === undefined ? Boolean(x?.lamps?.[i]) : Boolean(l.on), direction: Math.hypot(...direction) > 1e-6 ? direction : [0, 0, 1], color: three(l.color, 0, 10, grey(0)), shine: three(l.shine, 0, 10, grey(0)), smooth: within(l.smooth, 0, 1, 0) };
    }),
    ambient: three(x?.ambient, 0, 10, grey(0)),
  };
}

const unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/**
 * The light that comes from a point of a surface: { color, shine }, the first of which is multiplied by the surface's colour. `n`: which way it faces, `v`:
 * where the viewer is. A soft lamp reaches round the edge and loses as much before it. The shader below does the same.
 */
export function lightAt(light, n, v = [0, 0, 1]) {
  const color = [...light.ambient];
  const shine = [0, 0, 0];
  for (const l of light.lamps) {
    if (!l.on) continue;
    const d = unit(l.direction);
    const w = l.smooth;
    const fall = Math.max(0, (dot(n, d) + w) / (1 + w)) / (1 + w);
    const p = 64 + (3 - 64) * w;
    const gloss = fall > 0 ? Math.max(0, dot(n, unit(d.map((x, i) => x + v[i])))) ** p * ((p + 8) / 72) : 0;
    for (let c = 0; c < 3; c++) { color[c] += l.color[c] * fall; shine[c] += l.shine[c] * gloss; }
  }
  return { color, shine };
}
export const LIGHT_GLSL = {
  head: `uniform vec4 studioWay[${LAMPS}]; uniform vec3 studioColor[${LAMPS}]; uniform vec3 studioShine[${LAMPS}]; uniform vec3 studioAmbient;`,
  body: `vec3 studioLit = studioAmbient; vec3 studioGloss = vec3(0.0);
  for (int i = 0; i < ${LAMPS}; i++) {
    float w = studioWay[i].w;
    float fall = max(0.0, (dot(normal, studioWay[i].xyz) + w) / (1.0 + w)) / (1.0 + w);
    float p = mix(64.0, 3.0, w);
    float gloss = fall > 0.0 ? pow(max(0.0, dot(normal, normalize(studioWay[i].xyz + viewDir))), p) * (p + 8.0) / 72.0 : 0.0;
    studioLit += studioColor[i] * fall;
    studioGloss += studioShine[i] * gloss;
  }`,
};
/** The numbers of a light as the shader takes them. */
export const lightNumbers = (light) => ({ way: light.lamps.map((l) => [...unit(l.direction), l.smooth]), color: light.lamps.map((l) => (l.on ? l.color : [0, 0, 0])), shine: light.lamps.map((l) => (l.on ? l.shine : [0, 0, 0])), ambient: light.ambient });

const shown = (c) => 255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.min(1, c) ** (1 / 2.4) - 0.055);
/** A ball in the light as pixels, the top line first; outside it nothing. */
export function lightBall(light, size, base = 0.62) {
  const out = new Uint8ClampedArray(size * size * 4);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const [x, y] = [((i + 0.5) / size) * 2 - 1, 1 - ((j + 0.5) / size) * 2];
    const r = Math.hypot(x, y);
    if (r > 1) continue;
    const { color, shine } = lightAt(light, [x, y, Math.sqrt(1 - r * r)]);
    const at = (j * size + i) * 4;
    for (let c = 0; c < 3; c++) out[at + c] = shown(base * color[c] + shine[c]);
    out[at + 3] = 255 * Math.min(1, (1 - r) * size * 0.5);
  }
  return out;
}

// ─────────────── files
export const writeLight = (light) => { const { lamps, ambient } = cleanLight(light); return JSON.stringify({ format: LIGHT_FORMAT, version: 1, name: light.name, lamps, ambient }, null, 1); };
/** Reads a light from our own file, or from the plain list of numbers that .sl files are: { name, lamps, ambient }. Throws when it is neither. */
export function readLight(text, file = '') {
  if (text.length > 1e6) throw new Error('This file is too large for a studio light');
  const called = String(file).split(/[\\/]/).pop().replace(/\.[^.]*$/, '').slice(0, 60) || 'Studio Light';
  const body = text.replace(/^\ufeff/, '').trim();
  if (body.startsWith('{')) {
    let data;
    try { data = JSON.parse(body); } catch { throw new Error('This is not a studio light file'); }
    if (data?.format !== LIGHT_FORMAT || !Array.isArray(data.lamps)) throw new Error('This is not a studio light file');
    return { name: (typeof data.name === 'string' && data.name.trim().slice(0, 60)) || called, ...cleanLight(data) };
  }
  if (!/^version\s+\d/.test(body)) throw new Error('This is not a studio light file');
  const lamps = Array.from({ length: LAMPS }, () => ({ on: false, direction: [0, 0, 0], color: [0, 0, 0], shine: [0, 0, 0], smooth: 0 }));
  const ambient = [0, 0, 0];
  const FIELDS = { col: 'color', spec: 'shine', vec: 'direction' };
  for (const line of body.split(/\r?\n/)) {
    const [key, value] = line.trim().split(/\s+/);
    const n = Number(value);
    if (!Number.isFinite(n)) continue;
    const around = /^light_ambient\.([xyz])$/.exec(key);
    if (around) { ambient['xyz'.indexOf(around[1])] = n; continue; }
    const m = /^light\[([0-3])\]\.(flag|smooth|(col|spec|vec)\.([xyz]))$/.exec(key);
    if (!m) continue;
    const l = lamps[Number(m[1])];
    if (m[2] === 'flag') l.on = Boolean(n & 1); else if (m[2] === 'smooth') l.smooth = n; else l[FIELDS[m[3]]]['xyz'.indexOf(m[4])] = n;
  }
  return { name: called, ...cleanLight({ lamps, ambient }) };
}
