// Colour spaces of strips: what the numbers of a file mean, turned into what the sequence works in.
import { toLight, fromLight } from './stripmods.js';

const apply = (m) => (r, g, b) => [m[0] * r + m[1] * g + m[2] * b, m[3] * r + m[4] * g + m[5] * b, m[6] * r + m[7] * g + m[8] * b];
// To the light of Rec.709 from that of other primaries (D65 all of them, but ACEScg's).
const P3 = apply([1.2249401763, -0.2249401763, 0, -0.0420569547, 1.0420569547, 0, -0.0196375546, -0.0786360456, 1.0982736002]);
const REC2020 = apply([1.6604910021, -0.5876411388, -0.0728498633, -0.1245504745, 1.1328998971, -0.0083494226, -0.0181507634, -0.1005788980, 1.1187296614]);
const XYZ = apply([3.2404541621, -1.5371385128, -0.4985314096, -0.9692660305, 1.8760108454, 0.0415560175, 0.0556434310, -0.2040259135, 1.0572251882]);
const ACESCG = apply([1.7050509879, -0.6217921207, -0.0832588671, -0.1302564175, 1.1408047365, -0.0105483191, -0.0240033568, -0.1289689761, 1.1529723329]);
const same = null;

/** Each: how a number becomes light, and which primaries it is in. 'Non-Color' is left as it stands. */
export const STRIP_SPACES = {
  sRGB: { light: toLight, primaries: same },
  'Linear Rec.709': { light: (x) => x, primaries: same },
  'Non-Color': { light: toLight, primaries: same },
  'Rec.1886': { light: (x) => Math.max(0, x) ** 2.4, primaries: same },
  'Display P3': { light: toLight, primaries: P3 },
  'Rec.2020': { light: (x) => Math.max(0, x) ** 2.4, primaries: REC2020 },
  'Linear Rec.2020': { light: (x) => x, primaries: REC2020 },
  'Linear CIE-XYZ D65': { light: (x) => x, primaries: XYZ },
  ACEScg: { light: (x) => x, primaries: ACESCG },
};

const tables = new Map();
const table = (name, light, encode) => {
  const key = `${name}|${encode}`;
  if (!tables.has(key)) tables.set(key, Float32Array.from({ length: 256 }, (_, i) => { const x = light(i / 255); return (encode ? fromLight(x) : x) * 255; }));
  return tables.get(key);
};

/** A picture whose numbers are in `space`, for a sequence that works in sRGB, or in light when `linear`. `Out` is the kind of array to make. */
export function toSequence(picture, space = 'sRGB', linear = false, Out = null) {
  const { rgba } = picture;
  const spec = STRIP_SPACES[space] ?? STRIP_SPACES.sRGB;
  const Kind = Out ?? (linear ? Float32Array : rgba.constructor);
  if ((space === 'sRGB' || !STRIP_SPACES[space]) && !linear) return Kind === rgba.constructor ? picture : { ...picture, rgba: new Kind(rgba) };
  const out = new Kind(rgba.length);
  const bytes = rgba instanceof Uint8ClampedArray || rgba instanceof Uint8Array;
  if (!spec.primaries && bytes) {
    const look = table(space, spec.light, !linear);
    for (let i = 0; i < out.length; i += 4) { out[i] = look[rgba[i]]; out[i + 1] = look[rgba[i + 1]]; out[i + 2] = look[rgba[i + 2]]; out[i + 3] = rgba[i + 3]; }
    return { ...picture, rgba: out };
  }
  const read = bytes ? table(space, spec.light, false) : null;
  const light = (x) => (read ? read[x] / 255 : spec.light(x / 255));
  for (let i = 0; i < out.length; i += 4) {
    let c = [light(rgba[i]), light(rgba[i + 1]), light(rgba[i + 2])];
    if (spec.primaries) c = spec.primaries(...c);
    for (let k = 0; k < 3; k++) out[i + k] = (linear ? c[k] : fromLight(Math.max(0, c[k]))) * 255;
    out[i + 3] = rgba[i + 3];
  }
  return { ...picture, rgba: out };
}

/** What a sequence that works in light looks like on the screen. */
export function toScreen(rgba) {
  const out = new Uint8ClampedArray(rgba.length);
  for (let i = 0; i < out.length; i += 4) { for (let c = i; c < i + 3; c++) out[c] = fromLight(Math.max(0, Math.min(1, rgba[c] / 255))) * 255; out[i + 3] = rgba[i + 3]; }
  return out;
}
