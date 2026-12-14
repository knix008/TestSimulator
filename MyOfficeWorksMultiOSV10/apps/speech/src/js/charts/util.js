// package charts: DOM-free helpers shared by the chart renderers (numbers, number formats, SVG
// snippets, colours, text measuring).

export const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
export const n2 = (v) => { const r = Math.round((Number.isFinite(v) ? v : 0) * 100) / 100; return Object.is(r, -0) ? 0 : r; };
export const num = (v) => (v === null || v === undefined || v === '' ? null : Number.isFinite(+v) ? +v : null);
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// ── numbers ──────────────────────────────────────────────────────────────────────────────

function niceNum(range, round = true) {
  const exp = Math.floor(Math.log10(range));
  const f = range / 10 ** exp;
  let nf;
  if (round) nf = f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10;
  else nf = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
  return nf * 10 ** exp;
}
export const decimalsOf = (step) => (step >= 1 ? 0 : Math.min(10, Math.max(0, -Math.floor(Math.log10(step) + 1e-9))));
export const roundTo = (v, dec) => { const r = +v.toFixed(dec); return Object.is(r, -0) ? 0 : r; };

/** "Nice" axis ticks covering [min, max] with at most ~maxTicks ticks. */
export function niceTicks(min, max, maxTicks = 6) {
  min = Number.isFinite(min) ? min : 0;
  max = Number.isFinite(max) ? max : 1;
  if (max < min) [min, max] = [max, min];
  if (max === min) {
    if (max === 0) max = 1;
    else if (max > 0) min = 0;
    else max = 0;
  }
  maxTicks = Math.max(2, Math.floor(Number.isFinite(maxTicks) ? maxTicks : 6));
  let step = niceNum((max - min) / (maxTicks - 1), true);
  while (Math.ceil(max / step - 1e-9) - Math.floor(min / step + 1e-9) + 1 > maxTicks + 1) step = niceNum(step * 1.5, true);
  const dec = decimalsOf(step);
  const lo = roundTo(Math.floor(min / step + 1e-9) * step, dec);
  const hi = roundTo(Math.ceil(max / step - 1e-9) * step, dec);
  const ticks = [];
  for (let i = 0, v = lo; v <= hi + step * 1e-6 && i < 1000; i++, v = lo + i * step) ticks.push(roundTo(v, dec));
  return { min: lo, max: hi, step, ticks };
}

/**
 * An axis scale: { min, max, major, minor, ticks, minorTicks, log, base, pos(v) → 0..1 }.
 * fixed = { min, max, major, minor, logBase } (null = automatic).
 */
export function axisScale(lo, hi, fixed = {}, maxTicks = 6) {
  const base = Number(fixed.logBase) > 1 ? Number(fixed.logBase) : 0;
  if (base) {
    const L = (v) => Math.log(v) / Math.log(base);
    let a = Number(fixed.min) > 0 ? Number(fixed.min) : null, b = Number(fixed.max) > 0 ? Number(fixed.max) : null;
    const plo = lo > 0 ? lo : 1, phi = hi > 0 ? hi : base;
    if (a == null) a = base ** Math.floor(L(Math.min(plo, phi)) + 1e-9);
    if (b == null) b = base ** Math.ceil(L(Math.max(plo, phi)) - 1e-9);
    if (b <= a) b = a * base;
    const ticks = [];
    const minorTicks = [];
    const e0 = Math.floor(L(a) + 1e-9), e1 = Math.ceil(L(b) - 1e-9);
    const stepE = Math.max(1, Math.round(Number(fixed.major) > 1 ? L(Number(fixed.major)) : Math.ceil((e1 - e0) / Math.max(1, maxTicks - 1))));
    for (let e = e0; e <= e1 && ticks.length < 200; e += stepE) { const v = base ** e; if (v >= a * (1 - 1e-9) && v <= b * (1 + 1e-9)) ticks.push(roundSig(v)); }
    for (let e = e0; e < e1 && minorTicks.length < 2000; e++) for (let k = 2; k < base; k++) { const v = k * base ** e; if (v > a && v < b) minorTicks.push(v); }
    const la = L(a), lb = L(b);
    return { min: a, max: b, major: base ** stepE, minor: null, ticks, minorTicks, log: true, base, pos: (v) => (v > 0 ? (L(v) - la) / (lb - la) : -0.05) };
  }
  const fmin = fixed.min != null && fixed.min !== '' && Number.isFinite(+fixed.min) ? +fixed.min : null;
  const fmax = fixed.max != null && fixed.max !== '' && Number.isFinite(+fixed.max) ? +fixed.max : null;
  const fmaj = Number(fixed.major) > 0 ? Number(fixed.major) : null;
  let t = niceTicks(fmin ?? lo, fmax ?? hi, maxTicks);
  let min = fmin ?? t.min, max = fmax ?? t.max;
  if (max <= min) max = min + (fmaj || t.step || 1);
  let major = fmaj || t.step;
  if ((max - min) / major > 400) major = (max - min) / 400;
  const dec = decimalsOf(major);
  const ticks = [];
  const first = fmin != null && fmaj ? min : Math.ceil(min / major - 1e-9) * major;
  for (let i = 0, v = first; v <= max + major * 1e-6 && i < 401; i++, v = first + i * major) ticks.push(roundTo(v, Math.max(dec, decimalsOf(Math.abs(first) % 1 || 1))));
  const minor = Number(fixed.minor) > 0 ? Number(fixed.minor) : major / 5;
  const minorTicks = [];
  if ((max - min) / minor < 2000) for (let v = Math.ceil(min / minor - 1e-9) * minor; v <= max + minor * 1e-6; v += minor) if (!ticks.some((x) => Math.abs(x - v) < minor * 1e-3)) minorTicks.push(v);
  t = null;
  const span = Math.max(max - min, 1e-12);
  return { min, max, major, minor, ticks, minorTicks, log: false, base: 0, pos: (v) => (v - min) / span };
}
const roundSig = (v) => +v.toPrecision(12);

// ── number formats (spreadsheet format codes, a practical subset) ──────────────────────────────

/** Plain number: thousands separators, automatic decimals. */
export function fmtNum(v, dec) {
  if (!Number.isFinite(v)) return '';
  if (dec === undefined) {
    const a = Math.abs(v);
    dec = a >= 100 || Number.isInteger(v) ? 0 : a >= 1 ? 2 : a === 0 ? 0 : Math.min(6, 2 - Math.floor(Math.log10(a)));
  }
  let s = Math.abs(v).toFixed(dec);
  if (dec > 0) s = s.replace(/\.?0+$/, '');
  const [i, f] = s.split('.');
  const g = i.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (v < 0 && +s !== 0 ? '-' : '') + g + (f ? `.${f}` : '');
}

/**
 * Format v with a spreadsheet number format code ('General', '0.0', '#,##0', '0%', '0.00E+00',
 * '"₩"#,##0', '$#,##0.00;[Red]-$#,##0.00' …). dec = decimals for 'General' (axis ticks).
 */
export function fmtCode(v, code, dec) {
  if (v == null || !Number.isFinite(+v)) return '';
  v = +v;
  code = String(code || '').trim();
  if (!code || /^general$/i.test(code)) return fmtNum(v, dec);
  const parts = splitSections(code);
  let sec = parts[0], neg = false;
  if (v < 0 && parts[1] != null) { sec = parts[1]; neg = true; } else if (v === 0 && parts[2] != null) sec = parts[2];
  sec = sec.replace(/\[[^\]]*\]/g, '');   // colours / conditions
  const val = neg ? -v : v;
  // literal text: quoted strings, backslash escapes, _x (space), *x (fill); one numeric run
  let core = '', state = 0, prefix = '', suffix = '', pct = 0;   // state 0 before, 1 in, 2 after the number
  const addLit = (s) => { if (state === 0) prefix += s; else { suffix += s; state = 2; } };
  for (let i = 0; i < sec.length; i++) {
    const ch = sec[i];
    if (ch === '"') { const j = sec.indexOf('"', i + 1); addLit(sec.slice(i + 1, j < 0 ? sec.length : j)); i = j < 0 ? sec.length : j; continue; }
    if (ch === '\\') { addLit(sec[i + 1] || ''); i++; continue; }
    if (ch === '_') { addLit(' '); i++; continue; }
    if (ch === '*') { i++; continue; }
    if (ch === '%') { pct++; addLit('%'); continue; }
    if (state < 2 && /[0#?]/.test(ch)) { core += ch; state = 1; continue; }
    if (state < 2 && /[.,]/.test(ch) && (state === 1 || /[0#?]/.test(sec[i + 1] || ''))) { core += ch; state = 1; continue; }
    if (state === 1 && /[Ee]/.test(ch) && /[+-]/.test(sec[i + 1] || '')) {
      let j = i + 2, e = '';
      while (/[0#]/.test(sec[j] || '')) e += sec[j++];
      core += `E${sec[i + 1]}${e || '0'}`; i = j - 1; continue;
    }
    addLit(ch);
  }
  let x = val * 100 ** pct;
  let out, minus = false;
  const em = core.match(/^([0#?,]*)(?:\.([0#?]*))?[Ee]([+-])([0#]+)$/);
  if (em) {
    const d = (em[2] || '').length;
    const [m, e] = Math.abs(x).toExponential(d).split('e');
    if (x < 0 && !neg) minus = true;
    const en = Math.abs(+e);
    out = `${m}E${+e < 0 ? '-' : em[3] === '+' ? '+' : ''}${String(en).padStart(em[4].length, '0')}`;
  } else {
    // trailing commas scale by 1000
    let c2 = core;
    while (/,$/.test(c2)) { x /= 1000; c2 = c2.slice(0, -1); }
    const [ip, fp = ''] = c2.split('.');
    const dMin = (fp.match(/0/g) || []).length, dMax = fp.replace(/[^0#?]/g, '').length;
    let s = Math.abs(x).toFixed(dMax);
    if (dMax > dMin) { const [a, b = ''] = s.split('.'); let bb = b; while (bb.length > dMin && bb.endsWith('0')) bb = bb.slice(0, -1); s = bb ? `${a}.${bb}` : a; }
    let [a, b] = s.split('.');
    const minInt = (ip.match(/0/g) || []).length;
    if (minInt === 0 && a === '0') a = '';
    a = a.padStart(minInt, '0');
    if (ip.includes(',')) a = a.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    out = (b ? `${a}.${b}` : a) || (dMin ? '' : '0');
    if (x < 0 && +s !== 0 && !neg) minus = true;
  }
  if (!core) out = '';
  return `${minus ? '-' : ''}${prefix}${out}${suffix}`;
}
function splitSections(code) {
  const out = []; let cur = '', q = false;
  for (const ch of code) { if (ch === '"') q = !q; if (ch === ';' && !q) { out.push(cur); cur = ''; } else cur += ch; }
  out.push(cur);
  return out;
}

/** Number format presets of the Format pane (code, Korean / English name). */
export const NUM_FORMATS = [
  { code: 'General', ko: '일반', en: 'General' },
  { code: '0', ko: '숫자(0)', en: 'Number (0)' },
  { code: '0.0', ko: '숫자(0.0)', en: 'Number (0.0)' },
  { code: '0.00', ko: '숫자(0.00)', en: 'Number (0.00)' },
  { code: '#,##0', ko: '천 단위(#,##0)', en: 'Thousands (#,##0)' },
  { code: '#,##0.00', ko: '천 단위(#,##0.00)', en: 'Thousands (#,##0.00)' },
  { code: '0%', ko: '백분율(0%)', en: 'Percentage (0%)' },
  { code: '0.0%', ko: '백분율(0.0%)', en: 'Percentage (0.0%)' },
  { code: '"₩"#,##0', ko: '통화(₩)', en: 'Currency (₩)' },
  { code: '$#,##0.00', ko: '통화($)', en: 'Currency ($)' },
  { code: '€#,##0.00', ko: '통화(€)', en: 'Currency (€)' },
  { code: '0.00E+00', ko: '지수(0.00E+00)', en: 'Scientific (0.00E+00)' },
  { code: '#,##0,"K"', ko: '천(K)', en: 'Thousands (K)' },
];

// ── text ─────────────────────────────────────────────────────────────────────────────────

/** Rough text width estimate (CJK = 1 em, others ~0.56 em). */
export function textW(s, fs) {
  let w = 0;
  for (const ch of String(s ?? '')) w += /[ᄀ-ᇿ⺀-꓏가-힯豈-﫿＀-￯]/.test(ch) ? 1 : /[MW%@]/.test(ch) ? 0.85 : /[il.,:;'|!]/.test(ch) ? 0.3 : 0.56;
  return w * fs;
}
export function clip(s, maxW, fs) {
  s = String(s ?? '');
  if (textW(s, fs) <= maxW) return s;
  let out = '';
  for (const ch of s) {
    if (textW(`${out + ch}…`, fs) > maxW) break;
    out += ch;
  }
  return out ? `${out}…` : '';
}

// ── svg ──────────────────────────────────────────────────────────────────────────────────

/** <text>; f = { size, color, anchor, weight, italic, baseline, family, extra } */
export function text(x, y, s, f = {}) {
  return `<text x="${n2(x)}" y="${n2(y)}" font-size="${n2(f.size)}" fill="${esc(f.color)}"${f.anchor && f.anchor !== 'start' ? ` text-anchor="${f.anchor}"` : ''}`
    + `${f.weight ? ` font-weight="${f.weight}"` : ''}${f.italic ? ' font-style="italic"' : ''}${f.family ? ` font-family="${esc(f.family)}"` : ''}${f.baseline ? ` dominant-baseline="${f.baseline}"` : ''}${f.extra || ''}>${esc(s)}</text>`;
}
export const line = (x1, y1, x2, y2, color, wd = 1, extra = '') => `<line x1="${n2(x1)}" y1="${n2(y1)}" x2="${n2(x2)}" y2="${n2(y2)}" stroke="${esc(color)}" stroke-width="${n2(wd)}"${extra}/>`;
export const rect = (x, y, w, h, fill, extra = '') => `<rect x="${n2(x)}" y="${n2(y)}" width="${n2(Math.max(0, w))}" height="${n2(Math.max(0, h))}" fill="${esc(fill)}"${extra}/>`;
export const poly = (pts, fill, extra = '') => `<polygon points="${pts.map(([x, y]) => `${n2(x)},${n2(y)}`).join(' ')}" fill="${esc(fill)}"${extra}/>`;
export const pathD = (pts, close) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${n2(x)} ${n2(y)}`).join(' ') + (close ? ' Z' : '');

/** Smooth path through points (Catmull-Rom → cubic Bézier). */
export function smoothD(pts) {
  if (pts.length < 3) return pathD(pts);
  let d = `M${n2(pts[0][0])} ${n2(pts[0][1])}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${n2(c1[0])} ${n2(c1[1])} ${n2(c2[0])} ${n2(c2[1])} ${n2(p2[0])} ${n2(p2[1])}`;
  }
  return d;
}

export function dashArray(dash, w) {
  const k = Math.max(1, w);
  switch (dash) {
    case 'dash': return `${4 * k} ${3 * k}`;
    case 'dot': case 'sysDot': return `${k} ${2 * k}`;
    case 'dashDot': return `${4 * k} ${2 * k} ${k} ${2 * k}`;
    case 'longDash': return `${8 * k} ${3 * k}`;
    case 'sysDash': return `${3 * k} ${k}`;
    default: return '';
  }
}

// ── colours ──────────────────────────────────────────────────────────────────────────────

export function parseHex(c) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})([0-9a-f]{2})?$/i.exec(String(c || '').trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h.split('').map((x) => x + x).join('');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), m[2] ? parseInt(m[2], 16) / 255 : 1];
}
const hx = (v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0');
export const toHex = ([r, g, b]) => `#${hx(r)}${hx(g)}${hx(b)}`;
/** Mix toward white (amt > 0) or black (amt < 0); amt in −1..1. */
export function shade(c, amt) {
  const p = parseHex(c);
  if (!p) return c;
  const t = amt > 0 ? 255 : 0, a = Math.abs(amt);
  return toHex([p[0] + (t - p[0]) * a, p[1] + (t - p[1]) * a, p[2] + (t - p[2]) * a]);
}
/** Multiply brightness (lighting): k in 0..1.6. */
export function lit(c, k) {
  const p = parseHex(c);
  if (!p) return c;
  if (k <= 1) return toHex([p[0] * k, p[1] * k, p[2] * k]);
  return shade(toHex(p), Math.min(1, k - 1));
}
export function luminance(c) {
  const p = parseHex(c);
  if (!p) return 0.5;
  return (0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]) / 255;
}
export const contrastText = (bg) => (luminance(bg) > 0.6 ? '#1f2937' : '#ffffff');
/** Interpolate two colours, t in 0..1. */
export function mix(a, b, t) {
  const p = parseHex(a), q = parseHex(b);
  if (!p || !q) return a;
  return toHex([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t]);
}
