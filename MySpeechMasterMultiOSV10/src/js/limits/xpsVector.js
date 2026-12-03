// package limits — XPS / OpenXPS export with vector pages. Each slide is drawn as real FixedPage
// markup: shapes / lines / freeforms / tables / charts / icons become <Path> geometry with solid or
// gradient brushes, text becomes <Glyphs> in the deck's own fonts (embedded as obfuscated .odttf
// parts, XPS 1.0 §9.1.7.3 / ECMA-388), pictures become ImageBrush resources. The page is built from
// the slide's vector SVG (pictures/vectorSvg.js), laid out in an off-screen DOM so every transform,
// nested viewport and text position is resolved by the browser. What has no vector form (videos,
// 3-D models, pattern fills, shadows and glows, arrowheads) is drawn as a picture of just that part
// (under the vector drawing where the vector part exists too).
//
// DOM-free helpers (tested in Node): pathToXaml, obfuscateFont, fontGuidName, xamlColor, cmapCovers.

const n3 = (v) => { const r = Math.round((+v || 0) * 1000) / 1000; return Object.is(r, -0) ? '0' : String(r); };
const escX = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ── path data: SVG → absolute XAML abbreviated geometry ──
const ARGS = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };
/** SVG path data → [[cmd, ...nums]] in absolute M / L / C / Q / A / Z. */
export function parsePath(d) {
  const toks = String(d || '').match(/[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || [];
  const out = [];
  let i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0, lc = null, lq = null;
  const num = () => parseFloat(toks[i++]);
  while (i < toks.length) {
    if (/[A-Za-z]/.test(toks[i])) cmd = toks[i++];
    else if (!cmd) { i++; continue; }
    const C = cmd.toUpperCase(), rel = cmd !== C && C !== 'Z';
    if (C === 'Z') { out.push(['Z']); x = sx; y = sy; lc = lq = null; if (i < toks.length && !/[A-Za-z]/.test(toks[i])) cmd = 'L'; continue; }
    if (i + ARGS[C] > toks.length) break;
    const ox = rel ? x : 0, oy = rel ? y : 0;
    switch (C) {
      case 'M': x = num() + ox; y = num() + oy; sx = x; sy = y; out.push(['M', x, y]); cmd = rel ? 'l' : 'L'; lc = lq = null; break;
      case 'L': x = num() + ox; y = num() + oy; out.push(['L', x, y]); lc = lq = null; break;
      case 'H': x = num() + ox; out.push(['L', x, y]); lc = lq = null; break;
      case 'V': y = num() + oy; out.push(['L', x, y]); lc = lq = null; break;
      case 'C': { const a = [num() + ox, num() + oy, num() + ox, num() + oy, num() + ox, num() + oy]; out.push(['C', ...a]); lc = [a[2], a[3]]; lq = null; x = a[4]; y = a[5]; break; }
      case 'S': { const c1 = lc ? [2 * x - lc[0], 2 * y - lc[1]] : [x, y]; const a = [num() + ox, num() + oy, num() + ox, num() + oy]; out.push(['C', c1[0], c1[1], ...a]); lc = [a[0], a[1]]; lq = null; x = a[2]; y = a[3]; break; }
      case 'Q': { const a = [num() + ox, num() + oy, num() + ox, num() + oy]; out.push(['Q', ...a]); lq = [a[0], a[1]]; lc = null; x = a[2]; y = a[3]; break; }
      case 'T': { const c1 = lq ? [2 * x - lq[0], 2 * y - lq[1]] : [x, y]; const a = [num() + ox, num() + oy]; out.push(['Q', c1[0], c1[1], ...a]); lq = c1; lc = null; x = a[0]; y = a[1]; break; }
      case 'A': { const rx = num(), ry = num(), rot = num(), la = num(), sw = num(); x = num() + ox; y = num() + oy; out.push(['A', Math.abs(rx), Math.abs(ry), rot, la ? 1 : 0, sw ? 1 : 0, x, y]); lc = lq = null; break; }
      default: i++;
    }
  }
  return out;
}
/** Commands → XAML path markup ("F1 M …" = nonzero; "F0" even-odd). */
export function cmdsToXaml(cmds, evenOdd = false) {
  const p = [];
  for (const c of cmds) {
    if (c[0] === 'Z') p.push('Z');
    else if (c[0] === 'A') p.push(`A ${n3(c[1])},${n3(c[2])} ${n3(c[3])} ${c[4]} ${c[5]} ${n3(c[6])},${n3(c[7])}`);
    else { const a = c.slice(1); const pts = []; for (let k = 0; k < a.length; k += 2) pts.push(`${n3(a[k])},${n3(a[k + 1])}`); p.push(`${c[0]} ${pts.join(' ')}`); }
  }
  return p.length ? `${evenOdd ? 'F0' : 'F1'} ${p.join(' ')}` : '';
}
export const pathToXaml = (d, evenOdd = false) => cmdsToXaml(parsePath(d), evenOdd);
/** Commands moved by an affine matrix {a,b,c,d,e,f} (arcs: radii scaled, fine for scale / translate). */
export function transformCmds(cmds, m) {
  const P = (x, y) => [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];
  const sx = Math.hypot(m.a, m.b), sy = Math.hypot(m.c, m.d);
  return cmds.map((c) => {
    if (c[0] === 'Z') return c;
    if (c[0] === 'A') { const [x, y] = P(c[6], c[7]); return ['A', c[1] * sx, c[2] * sy, c[3], c[4], m.a * m.d - m.b * m.c < 0 ? 1 - c[5] : c[5], x, y]; }
    const out = [c[0]];
    for (let k = 1; k < c.length; k += 2) out.push(...P(c[k], c[k + 1]));
    return out;
  });
}

// ── colours ──
/** CSS colour (rgb()/rgba()/#hex) and an extra opacity → #AARRGGBB, or null for none / transparent. */
export function xamlColor(css, opacity = 1) {
  if (!css || css === 'none' || css === 'transparent') return null;
  let r, g, b, a = 1;
  let m = /^rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(css.trim());
  if (m) { r = +m[1]; g = +m[2]; b = +m[3]; if (m[4] != null) a = m[4].endsWith('%') ? parseFloat(m[4]) / 100 : +m[4]; }
  else if ((m = /^#([0-9a-f]{3,8})$/i.exec(css.trim()))) {
    let h = m[1];
    if (h.length <= 4) h = [...h].map((c) => c + c).join('');
    r = parseInt(h.slice(0, 2), 16); g = parseInt(h.slice(2, 4), 16); b = parseInt(h.slice(4, 6), 16); a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
  } else return null;
  const A = Math.round(Math.max(0, Math.min(1, a * opacity)) * 255);
  if (A === 0) return null;
  const hx = (v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0').toUpperCase();
  return `#${hx(A)}${hx(r)}${hx(g)}${hx(b)}`;
}

// ── fonts: obfuscation and coverage ──
/** A new font part name: /Documents/1/Resources/Fonts/<GUID>.odttf (the GUID is the obfuscation key). */
export function fontGuidName(rand = Math.random) {
  const h = Array.from({ length: 32 }, () => Math.floor(rand() * 16).toString(16)).join('').toUpperCase();
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
/** XPS font obfuscation: the first 32 bytes XOR the GUID's bytes taken from its last hex pair backwards. */
export function obfuscateFont(bytes, guid) {
  const hex = guid.replace(/[^0-9a-f]/gi, '');
  if (hex.length !== 32) throw new Error('bad font GUID');
  const key = Array.from({ length: 16 }, (_, i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16));
  const out = new Uint8Array(bytes);
  for (let i = 0; i < 32 && i < out.length; i++) out[i] ^= key[15 - (i % 16)];
  return out;
}
const u16 = (b, o) => (b[o] << 8) | b[o + 1];
const u32 = (b, o) => ((b[o] << 24) >>> 0) + ((b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]);
/** Code points a TrueType / OpenType font maps (cmap formats 4 and 12) → coverage test function. */
export function cmapCovers(b) {
  try {
    const n = u16(b, 4);
    let cmap = null;
    for (let i = 0; i < n; i++) { const o = 12 + i * 16; if (String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]) === 'cmap') cmap = u32(b, o + 8); }
    if (cmap == null) return () => false;
    const nt = u16(b, cmap + 2);
    let best = null;
    for (let i = 0; i < nt; i++) {
      const r = cmap + 4 + i * 8, pid = u16(b, r), eid = u16(b, r + 2), off = cmap + u32(b, r + 4), fmt = u16(b, off);
      if (pid === 3 || pid === 0) { if (fmt === 12 && (!best || best.fmt !== 12)) best = { fmt, off }; else if (fmt === 4 && !best && (eid === 1 || pid === 0)) best = { fmt, off }; }
    }
    if (!best) return () => false;
    const ranges = [];
    if (best.fmt === 12) { const cnt = u32(b, best.off + 12); for (let i = 0; i < cnt; i++) { const g = best.off + 16 + i * 12; ranges.push([u32(b, g), u32(b, g + 4)]); } }
    else { const seg = u16(b, best.off + 6) / 2; for (let i = 0; i < seg; i++) { const end = u16(b, best.off + 14 + i * 2), start = u16(b, best.off + 16 + seg * 2 + i * 2); if (start !== 0xffff) ranges.push([start, end]); } }
    return (cp) => ranges.some(([s, e]) => cp >= s && cp <= e);
  } catch { return () => false; }
}

// ── the font store of one document ──
/**
 * `source(families)` → [{ family, bytes }] font files for those families (desktop: the system font
 * files; web: Local Font Access; tests hand them in). Faces are picked by weight / italic; fonts
 * with a Restricted License are not embedded (that text becomes a picture).
 */
export function fontStore(source, { fontInfo, rand = Math.random } = {}) {
  const faces = new Map();      // lower family → [{ bytes, style, covers, part }]
  const asked = new Set();
  const parts = [];             // { name, data } font parts to write
  async function load(families) {
    const want = families.filter((f) => f && !asked.has(f.toLowerCase()));
    if (!want.length) return;
    for (const f of want) asked.add(f.toLowerCase());
    let got = [];
    try { got = await source(want); } catch { got = []; }
    for (const g of got) {
      let info = null;
      try { info = fontInfo(g.bytes); } catch { continue; }
      if ((info.fsType & 0x000f) === 0x0002) continue;   // Restricted License
      const k = String(g.family).toLowerCase();
      if (!faces.has(k)) faces.set(k, []);
      faces.get(k).push({ bytes: g.bytes, bold: info.bold || info.weight >= 600, italic: info.italic, covers: cmapCovers(g.bytes), part: null });
    }
  }
  /** → { uri, sim } for text in `family` (CSS list) covering every char of `text`, or null. */
  function pick(familyList, bold, italic, text) {
    const cps = [...text].map((c) => c.codePointAt(0)).filter((c) => c > 32);
    for (const fam of familyList) {
      const list = faces.get(fam.toLowerCase());
      if (!list?.length) continue;
      const ok = list.filter((f) => cps.every((c) => f.covers(c)));
      if (!ok.length) continue;
      const face = ok.find((f) => f.bold === bold && f.italic === italic) || ok.find((f) => f.bold === bold) || ok.find((f) => !f.bold && !f.italic) || ok[0];
      if (!face.part) {
        const guid = fontGuidName(rand);
        face.part = `/Documents/1/Resources/Fonts/${guid}.odttf`;
        parts.push({ name: face.part.slice(1), data: obfuscateFont(face.bytes, guid) });
      }
      const sim = (bold && !face.bold ? 'Bold' : '') + (italic && !face.italic ? 'Italic' : '');
      return { uri: face.part, sim: sim ? `${sim}Simulation` : '' };
    }
    return null;
  }
  return { load, pick, parts };
}

/** CSS font-family list → plain names (generic families mapped to common system fonts). */
export function familyList(css) {
  const GEN = { 'sans-serif': ['Segoe UI', 'Arial', 'Malgun Gothic'], serif: ['Times New Roman', 'Batang'], monospace: ['Consolas', 'Courier New'], 'system-ui': ['Segoe UI', 'Malgun Gothic'] };
  const out = [];
  for (const raw of String(css || '').split(',')) {
    const f = raw.trim().replace(/^["']|["']$/g, '');
    if (!f) continue;
    if (GEN[f.toLowerCase()]) out.push(...GEN[f.toLowerCase()]); else out.push(f);
  }
  for (const f of ['Segoe UI', 'Arial', 'Malgun Gothic']) if (!out.includes(f)) out.push(f);   // last resort: always-present faces
  return out;
}

// ── the page (DOM) ──
const SKIP = new Set(['defs', 'clipPath', 'filter', 'linearGradient', 'radialGradient', 'pattern', 'marker', 'mask', 'style', 'title', 'desc', 'symbol', 'metadata']);
const mat = (m) => `${n3(m.a)},${n3(m.b)},${n3(m.c)},${n3(m.d)},${n3(m.e)},${n3(m.f)}`;
const isIdentity = (m) => Math.abs(m.a - 1) < 1e-9 && Math.abs(m.d - 1) < 1e-9 && Math.abs(m.b) < 1e-9 && Math.abs(m.c) < 1e-9 && Math.abs(m.e) < 1e-9 && Math.abs(m.f) < 1e-9;
const refId = (v) => /url\(\s*["']?#([^"')]+)["']?\s*\)/.exec(v || '')?.[1] || null;

function geometryOf(el) {
  const g = (k) => parseFloat(el.getAttribute(k)) || 0;
  switch (el.localName) {
    case 'path': return parsePath(el.getAttribute('d'));
    case 'rect': {
      const x = g('x'), y = g('y'), w = g('width'), h = g('height');
      if (!(w > 0 && h > 0)) return [];
      let rx = el.hasAttribute('rx') ? g('rx') : el.hasAttribute('ry') ? g('ry') : 0, ry = el.hasAttribute('ry') ? g('ry') : rx;
      rx = Math.min(rx, w / 2); ry = Math.min(ry, h / 2);
      if (!(rx > 0 && ry > 0)) return [['M', x, y], ['L', x + w, y], ['L', x + w, y + h], ['L', x, y + h], ['Z']];
      return [['M', x + rx, y], ['L', x + w - rx, y], ['A', rx, ry, 0, 0, 1, x + w, y + ry], ['L', x + w, y + h - ry], ['A', rx, ry, 0, 0, 1, x + w - rx, y + h], ['L', x + rx, y + h], ['A', rx, ry, 0, 0, 1, x, y + h - ry], ['L', x, y + ry], ['A', rx, ry, 0, 0, 1, x + rx, y], ['Z']];
    }
    case 'circle': case 'ellipse': {
      const cx = g('cx'), cy = g('cy'), rx = el.localName === 'circle' ? g('r') : g('rx'), ry = el.localName === 'circle' ? g('r') : g('ry');
      if (!(rx > 0 && ry > 0)) return [];
      return [['M', cx - rx, cy], ['A', rx, ry, 0, 1, 1, cx + rx, cy], ['A', rx, ry, 0, 1, 1, cx - rx, cy], ['Z']];
    }
    case 'line': return [['M', g('x1'), g('y1')], ['L', g('x2'), g('y2')]];
    case 'polyline': case 'polygon': {
      const v = (el.getAttribute('points') || '').trim().split(/[\s,]+/).map(Number);
      const c = [];
      for (let k = 0; k + 1 < v.length; k += 2) c.push([k ? 'L' : 'M', v[k], v[k + 1]]);
      if (el.localName === 'polygon' && c.length) c.push(['Z']);
      return c;
    }
    default: return [];
  }
}

/**
 * One slide → FixedPage markup + the parts it needs. ctx: { W, H, NS, fonts (fontStore), lang,
 * addImage(bytes, mime) → part URI, raster(svgString, w, h) → PNG bytes }.
 */
export async function slidePage(svgText, ctx) {
  const { W, H } = ctx;
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-30000px;top:0;width:${W}px;height:${H}px;overflow:hidden;pointer-events:none;contain:strict`;
  const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
  const root = document.importNode(doc.documentElement, true);
  root.setAttribute('width', W); root.setAttribute('height', H);
  root.setAttribute('viewBox', `0 0 ${W} ${H}`);
  host.appendChild(root);
  document.body.appendChild(host);
  const defsHtml = [...root.querySelectorAll('defs')].map((d) => new XMLSerializer().serializeToString(d)).join('');
  const out = [];
  const used = new Set();   // resource URIs on this page
  const rootM = root.getScreenCTM();
  const inv = rootM ? rootM.inverse() : null;
  const toRoot = (el) => { const m = el.getScreenCTM(); return m && inv ? inv.multiply(m) : (el.getCTM() || new DOMMatrix()); };
  const opacityOf = (el) => { let o = 1; for (let e = el; e && e !== root.parentNode; e = e.parentNode) { if (e.nodeType !== 1) continue; const v = parseFloat(getComputedStyle(e).opacity); if (!Number.isNaN(v)) o *= v; } return o; };
  const clipOf = (el) => {
    for (let e = el; e && e !== root; e = e.parentNode) {
      const id = e.nodeType === 1 && refId(e.getAttribute('clip-path'));
      if (!id) continue;
      const cp = root.querySelector(`#${CSS.escape(id)}`);
      const shape = cp && [...cp.children].find((k) => ['path', 'rect', 'circle', 'ellipse', 'polygon'].includes(k.localName));
      if (!shape) return null;
      const geo = geometryOf(shape);
      return geo.length ? { owner: e, cmds: geo } : null;
    }
    return null;
  };
  // wrap one element's markup with its transform and clip
  const place = (el, inner, m) => {
    const c = clipOf(el);
    if (!c) return isIdentity(m) ? inner : inner.replace(/^<(\w+)/, `<$1 RenderTransform="${mat(m)}"`);
    const om = toRoot(c.owner);
    const rel = om.inverse().multiply(m);
    const body = isIdentity(rel) ? inner : inner.replace(/^<(\w+)/, `<$1 RenderTransform="${mat(rel)}"`);
    return `<Canvas${isIdentity(om) ? '' : ` RenderTransform="${mat(om)}"`} Clip="${cmdsToXaml(c.cmds)}">${body}</Canvas>`;
  };
  // a picture of one node (in root coordinates), under the vector drawing
  const rasterNode = async (node) => {
    const r = node.getBoundingClientRect(), rr = root.getBoundingClientRect();
    const bx = Math.max(0, r.left - rr.left - 2), by = Math.max(0, r.top - rr.top - 2);
    const bw = Math.min(W - bx, r.width + 4), bh = Math.min(H - by, r.height + 4);
    if (!(bw > 0.5 && bh > 0.5)) return;
    const pm = node.parentNode && node.parentNode !== root ? toRoot(node.parentNode) : new DOMMatrix();
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${Math.ceil(bw * 2)}" height="${Math.ceil(bh * 2)}" viewBox="${n3(bx)} ${n3(by)} ${n3(bw)} ${n3(bh)}">${defsHtml}<style>${ctx.css || ''}</style><g transform="matrix(${mat(pm)})">${new XMLSerializer().serializeToString(node)}</g></svg>`;
    let png;
    try { png = await ctx.raster(svg, Math.ceil(bw * 2), Math.ceil(bh * 2)); } catch { return; }
    const uri = ctx.addImage(png, 'image/png');
    used.add(uri);
    out.push(`<Path Data="M ${n3(bx)},${n3(by)} L ${n3(bx + bw)},${n3(by)} ${n3(bx + bw)},${n3(by + bh)} ${n3(bx)},${n3(by + bh)} Z"><Path.Fill><ImageBrush ImageSource="${uri}" Viewbox="0,0,${Math.ceil(bw * 2)},${Math.ceil(bh * 2)}" ViewboxUnits="Absolute" Viewport="${n3(bx)},${n3(by)},${n3(bw)},${n3(bh)}" ViewportUnits="Absolute" TileMode="None"/></Path.Fill></Path>`);
  };
  const brush = (el, prop, opacity) => {
    const cs = getComputedStyle(el);
    const v = cs[prop];
    if (!v || v === 'none') return { none: true };
    const id = refId(v);
    if (!id) {
      const c = xamlColor(v, opacity * (parseFloat(cs[`${prop}Opacity`]) || (cs[`${prop}Opacity`] === '0' ? 0 : 1)));
      return c ? { attr: c } : { none: true };
    }
    const g = root.querySelector(`#${CSS.escape(id)}`);
    if (!g || !/Gradient$/.test(g.localName)) return { raster: true };
    let stopsEl = g;
    for (let k = 0; k < 4 && !stopsEl.querySelector('stop'); k++) { const h = refId(`url(${stopsEl.getAttribute('href') || stopsEl.getAttribute('xlink:href') || ''})`); const nx = h && root.querySelector(`#${CSS.escape(h)}`); if (!nx) break; stopsEl = nx; }
    const stops = [...stopsEl.querySelectorAll('stop')].map((s) => {
      const st = getComputedStyle(s);
      const off = String(s.getAttribute('offset') || '0');
      return `<GradientStop Color="${xamlColor(st.stopColor || s.getAttribute('stop-color') || '#000', (parseFloat(st.stopOpacity ?? s.getAttribute('stop-opacity') ?? 1) || 0) * opacity) || '#00000000'}" Offset="${n3(Math.max(0, Math.min(1, off.endsWith('%') ? parseFloat(off) / 100 : parseFloat(off) || 0)))}"/>`;
    });
    if (!stops.length) return { none: true };
    if (stops.length === 1) stops.push(stops[0].replace(/Offset="[^"]*"/, 'Offset="1"'));
    const bb = (() => { try { return el.getBBox(); } catch { return { x: 0, y: 0, width: 1, height: 1 }; } })();
    const user = g.getAttribute('gradientUnits') === 'userSpaceOnUse';
    const pct = (a, def, axis) => { const s = g.getAttribute(a); const v0 = s == null ? def : s.endsWith('%') ? parseFloat(s) / 100 : parseFloat(s); if (user && !(s || '').endsWith('%')) return v0; return axis === 'x' ? bb.x + v0 * bb.width : bb.y + v0 * bb.height; };
    const name = prop === 'fill' ? 'Path.Fill' : 'Path.Stroke';
    const spread = g.getAttribute('spreadMethod') === 'reflect' ? 'Reflect' : g.getAttribute('spreadMethod') === 'repeat' ? 'Repeat' : 'Pad';
    if (g.localName === 'linearGradient') {
      return { el: `<${name}><LinearGradientBrush MappingMode="Absolute" SpreadMethod="${spread}" StartPoint="${n3(pct('x1', 0, 'x'))},${n3(pct('y1', 0, 'y'))}" EndPoint="${n3(pct('x2', 1, 'x'))},${n3(pct('y2', 0, 'y'))}"><LinearGradientBrush.GradientStops>${stops.join('')}</LinearGradientBrush.GradientStops></LinearGradientBrush></${name}>` };
    }
    const cx = pct('cx', 0.5, 'x'), cy = pct('cy', 0.5, 'y');
    const rS = g.getAttribute('r'), r0 = rS == null ? 0.5 : rS.endsWith('%') ? parseFloat(rS) / 100 : parseFloat(rS);
    const rx = user ? r0 : r0 * bb.width, ry = user ? r0 : r0 * bb.height;
    const fx = g.hasAttribute('fx') ? pct('fx', 0.5, 'x') : cx, fy = g.hasAttribute('fy') ? pct('fy', 0.5, 'y') : cy;
    return { el: `<${name}><RadialGradientBrush MappingMode="Absolute" SpreadMethod="${spread}" Center="${n3(cx)},${n3(cy)}" GradientOrigin="${n3(fx)},${n3(fy)}" RadiusX="${n3(Math.max(0.01, rx))}" RadiusY="${n3(Math.max(0.01, ry))}"><RadialGradientBrush.GradientStops>${stops.join('')}</RadialGradientBrush.GradientStops></RadialGradientBrush></${name}>` };
  };
  const strokeAttrs = (el, lw) => {
    const cs = getComputedStyle(el);
    const cap = { round: 'Round', square: 'Square' }[cs.strokeLinecap] || 'Flat';
    const join = { round: 'Round', bevel: 'Bevel' }[cs.strokeLinejoin] || 'Miter';
    let a = ` StrokeThickness="${n3(lw)}" StrokeStartLineCap="${cap}" StrokeEndLineCap="${cap}" StrokeLineJoin="${join}"`;
    const dash = cs.strokeDasharray && cs.strokeDasharray !== 'none' ? cs.strokeDasharray.split(/[\s,]+/).map(parseFloat).filter((v) => v >= 0) : [];
    if (dash.length && lw > 0) a += ` StrokeDashArray="${(dash.length % 2 ? [...dash, ...dash] : dash).map((v) => n3(v / lw)).join(' ')}" StrokeDashCap="${cap}"`;
    return a;
  };
  async function shape(el) {
    let cmds = geometryOf(el);
    if (!cmds.length) return;
    let m = toRoot(el);
    const cs = getComputedStyle(el);
    const op = opacityOf(el);
    let lw = parseFloat(cs.strokeWidth) || 0;
    if (cs.vectorEffect === 'non-scaling-stroke') { cmds = transformCmds(cmds, m); m = new DOMMatrix(); }
    const f = brush(el, 'fill', 1), s = brush(el, 'stroke', 1);
    if (f.raster || s.raster) { await rasterNode(el); return; }
    if (f.none && (s.none || !(lw > 0))) return;
    const evenOdd = cs.fillRule === 'evenodd';
    let attrs = ` Data="${cmdsToXaml(cmds, evenOdd)}"`;
    if (op < 0.999) attrs += ` Opacity="${n3(op)}"`;
    if (f.attr) attrs += ` Fill="${f.attr}"`;
    if (s.attr && lw > 0) attrs += ` Stroke="${s.attr}"`;
    if (!s.none && lw > 0) attrs += strokeAttrs(el, lw);
    const kids = (f.el || '') + (s.el && lw > 0 ? s.el : '');
    out.push(place(el, kids ? `<Path${attrs}>${kids}</Path>` : `<Path${attrs}/>`, m));
  }
  async function image(el) {
    const href = el.getAttribute('href') || el.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || '';
    const x = parseFloat(el.getAttribute('x')) || 0, y = parseFloat(el.getAttribute('y')) || 0, w = parseFloat(el.getAttribute('width')) || 0, h = parseFloat(el.getAttribute('height')) || 0;
    if (!(w > 0 && h > 0) || !href) return;
    const mm = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(href);
    let bytes = null, mime = mm ? mm[1] : '';
    if (mm && /^image\/(png|jpeg|jpg|tiff)$/i.test(mime)) {
      bytes = mm[2] ? Uint8Array.from(atob(mm[3]), (c) => c.charCodeAt(0)) : new TextEncoder().encode(decodeURIComponent(mm[3]));
      mime = mime.toLowerCase() === 'image/jpg' ? 'image/jpeg' : mime.toLowerCase();
    } else { await rasterNode(el.parentNode?.getAttribute?.('clip-path') ? el.parentNode : el); return; }   // SVG / WebP / GIF pictures: as PNG via the raster path
    const img = await new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = href; });
    if (!img) return;
    const uri = ctx.addImage(bytes, mime);
    used.add(uri);
    const op = opacityOf(el);
    out.push(place(el, `<Path Data="M ${n3(x)},${n3(y)} L ${n3(x + w)},${n3(y)} ${n3(x + w)},${n3(y + h)} ${n3(x)},${n3(y + h)} Z"${op < 0.999 ? ` Opacity="${n3(op)}"` : ''}><Path.Fill><ImageBrush ImageSource="${uri}" Viewbox="0,0,${img.naturalWidth},${img.naturalHeight}" ViewboxUnits="Absolute" Viewport="${n3(x)},${n3(y)},${n3(w)},${n3(h)}" ViewportUnits="Absolute" TileMode="None"/></Path.Fill></Path>`, toRoot(el)));
  }
  async function text(el) {
    const spans = [...el.querySelectorAll('tspan')].filter((s) => !s.querySelector('tspan'));
    const runs = spans.length ? spans : [el];
    const m = toRoot(el);
    const fams = new Set();
    for (const r of runs) for (const f of familyList(getComputedStyle(r).fontFamily)) fams.add(f);
    await ctx.fonts.load([...fams]);
    // runs of one line with the same font, size and colour become one Glyphs (spaces kept: text reads
    // and searches as typed); the font's own advances place the characters, as the browser did
    const groups = [];
    for (const r of runs) {
      const s = r.textContent || '';
      if (!s) continue;
      const cs = getComputedStyle(r);
      const cur = groups.at(-1);
      if (!s.trim()) { if (cur) { cur.text += s; cur.members.push(r); } continue; }
      const size = parseFloat(cs.fontSize) || 16;
      const bold = (parseInt(cs.fontWeight, 10) || 400) >= 600, italic = /italic|oblique/.test(cs.fontStyle);
      const font = ctx.fonts.pick(familyList(cs.fontFamily), bold, italic, s);
      if (!font) return false;
      let p;
      try { p = r.getStartPositionOfChar(0); } catch { return false; }
      const fill = brush(r, 'fill', opacityOf(r));
      if (fill.raster || fill.el) return false;
      const deco = `${r.getAttribute('text-decoration') || ''} ${cs.textDecorationLine || ''}`.replace(/none/g, '').trim();
      const key = `${font.uri}|${font.sim}|${n3(size)}|${fill.attr || ''}|${deco}`;
      if (cur && cur.key === key && Math.abs(cur.p.y - p.y) < 0.01 && p.x >= cur.p.x) { cur.text += s; cur.members.push(r); continue; }
      groups.push({ key, text: s, p, size, font, fill, deco, members: [r] });
    }
    const parts = [];
    for (const g of groups) {
      if (g.fill.none) continue;
      const str = g.text.replace(/\s+$/, '');
      if (!str) continue;
      parts.push(`<Glyphs OriginX="${n3(g.p.x)}" OriginY="${n3(g.p.y)}" FontRenderingEmSize="${n3(g.size)}" FontUri="${g.font.uri}" UnicodeString="${escX(str.startsWith('{') ? `{}${str}` : str)}" Fill="${g.fill.attr}"${g.font.sim ? ` StyleSimulations="${g.font.sim}"` : ''}/>`);
      used.add(g.font.uri);
      if (/underline|line-through/.test(g.deco)) {
        let len = 0;
        for (const r of g.members) { try { len += r.getComputedTextLength(); } catch { /* */ } }
        const th = Math.max(0.5, g.size * 0.06), size = g.size, p = g.p;
        for (const [k, dy] of [['underline', size * 0.12], ['line-through', -size * 0.28]]) if (g.deco.includes(k) && len > 0) parts.push(`<Path Data="M ${n3(p.x)},${n3(p.y + dy - th / 2)} L ${n3(p.x + len)},${n3(p.y + dy - th / 2)} ${n3(p.x + len)},${n3(p.y + dy + th / 2)} ${n3(p.x)},${n3(p.y + dy + th / 2)} Z" Fill="${g.fill.attr}"/>`);
      }
    }
    for (const x of parts) out.push(place(el, x, m));
    return true;
  }
  async function walk(node) {
    if (node.nodeType !== 1 || SKIP.has(node.localName)) return;
    const cs = getComputedStyle(node);
    if (cs.display === 'none' || cs.visibility === 'hidden') return;
    const tag = node.localName;
    if (tag === 'foreignObject') { await rasterNode(node); return; }
    // shadows / glows (filters) and arrowheads (markers): a picture under the vector drawing
    if (refId(node.getAttribute('filter')) || refId(node.getAttribute('marker-start')) || refId(node.getAttribute('marker-end')) || refId(node.getAttribute('mask'))) await rasterNode(node);
    if (['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon'].includes(tag)) { await shape(node); return; }
    if (tag === 'image') { await image(node); return; }
    if (tag === 'text') { if (!(await text(node))) await rasterNode(node); return; }
    for (const k of [...node.children]) await walk(k);
  }
  try {
    for (const k of [...root.children]) await walk(k);
  } finally { host.remove(); }
  return { body: out.join(''), resources: [...used] };
}

// ── the document writer ──
/** PNG bytes of an SVG document drawn at w × h (the browser engine draws foreignObject from data: URLs). */
export async function rasterSvg(svg, w, h) {
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('render failed')); img.src = url; });
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, w); cv.height = Math.max(1, h);
  cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
  const blob = await new Promise((res) => cv.toBlob(res, 'image/png'));
  if (!blob) throw new Error('canvas export blocked');
  return new Uint8Array(await blob.arrayBuffer());
}

let fontSourceOverride = null;
/** Tests / embedders: where font files come from (families → [{ family, bytes }]). */
export function setXpsFontSource(fn) { fontSourceOverride = fn; }

/** The app's font files: desktop → the system's TrueType / OpenType files; web → Local Font Access. */
export async function systemFontSource(families) {
  if (fontSourceOverride) return fontSourceOverride(families);
  const P = await import('../io/platform.js');
  const out = [];
  if (P.isDesktop) {
    let files = [];
    try { files = await P.invoke('extras_font_files', { families }); } catch { files = []; }
    for (const f of files) {
      if (!/\.(ttf|otf)$/i.test(f.path) || f.permission === 'restricted') continue;
      try { out.push({ family: f.family, bytes: await P.readFile(f.path) }); } catch { /* unreadable */ }
    }
  } else if (typeof window !== 'undefined' && window.queryLocalFonts) {
    try {
      const all = await window.queryLocalFonts();
      for (const fam of families) for (const fd of all.filter((x) => x.family.toLowerCase() === fam.toLowerCase())) {
        const b = new Uint8Array(await (await fd.blob()).arrayBuffer());
        if (String.fromCharCode(...b.subarray(0, 4)) !== 'ttcf') out.push({ family: fam, bytes: b });
      }
    } catch { /* permission refused: that text becomes pictures */ }
  }
  return out;
}

/**
 * A vector XPS writer for one export: page(slide, n, meta) → { fpage, rels } and parts() → the
 * image and font parts. opts: { doc, mediaUrl, NS, REL, fontInfo, css, lang }.
 */
export function xpsWriter({ doc, mediaUrl, NS, REL, fontInfo, css = '', lang = 'en-US' }) {
  const W = doc.size.w, H = doc.size.h;
  const fonts = fontStore(systemFontSource, { fontInfo });
  const images = [];
  const seen = new Map();
  const addImage = (bytes, mime) => {
    let hsh = 0;
    for (let i = 0; i < bytes.length; i += Math.max(1, Math.floor(bytes.length / 4096))) hsh = (hsh * 31 + bytes[i]) | 0;
    const key = `${bytes.length}:${hsh}:${mime}`;
    if (seen.has(key)) return seen.get(key);
    const ext = mime === 'image/jpeg' ? 'jpg' : mime === 'image/tiff' ? 'tif' : 'png';
    const name = `Documents/1/Resources/Images/i${images.length + 1}.${ext}`;
    images.push({ name, data: bytes, store: true });
    seen.set(key, `/${name}`);
    return `/${name}`;
  };
  async function page(slide, n, { name = '', help = '' } = {}) {
    const { vectorSvg } = await import('../pictures/vectorSvg.js');
    const { svg } = vectorSvg({ doc, slide, mediaUrl, box: { x: 0, y: 0, w: W, h: H }, scale: 1 });
    const r = await slidePage(svg, { W, H, fonts, addImage, raster: rasterSvg, css });
    const fpage = `<FixedPage xmlns="${NS}" xmlns:x="http://schemas.microsoft.com/xps/2005/06/resourcedictionary-key" Width="${W}" Height="${H}" xml:lang="${lang}"><Canvas Name="Slide${n}" AutomationProperties.Name="${escX(name)}" AutomationProperties.HelpText="${escX(help)}"><Path Data="M 0,0 L ${W},0 ${W},${H} 0,${H} Z" Fill="#FFFFFFFF"/>${r.body}</Canvas></FixedPage>`;
    const rels = `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${r.resources.map((u, i) => `<Relationship Id="R${i + 1}" Type="${REL}/required-resource" Target="${u}"/>`).join('')}</Relationships>`;
    return { fpage, rels };
  }
  return { page, parts: () => [...images, ...fonts.parts.map((f) => ({ ...f, store: true }))] };
}
