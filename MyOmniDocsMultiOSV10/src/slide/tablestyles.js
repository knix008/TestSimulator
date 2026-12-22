// The built-in table styles of presentations: no style, themed 1–2, light 1–3, medium 1–4, dark 1–2, each plain
// (accent0) and in the six accents — the same catalogue and the same painting as the core's tablestyles.rs, so the
// screen shows what odp and ppt get and what other programs draw for the style id pptx names.
// cellLook(table, theme, ri, ci, re, ce) → { fill: [#rrggbb, alpha] | null, text, bold, borders: [l, t, r, b] of [#rrggbb, pt] | null }.

export const TABLE_FAMILIES = ['none', 'themed1', 'grid', 'themed2', 'light1', 'light2', 'light3', 'medium1', 'medium2', 'medium3', 'medium4', 'dark1', 'dark2'];
/** The gallery's groups: family ids under each. */
export const TABLE_GROUPS = [['plain', ['none', 'grid']], ['themed', ['themed1', 'themed2']], ['light', ['light1', 'light2', 'light3']], ['medium', ['medium1', 'medium2', 'medium3', 'medium4']], ['dark', ['dark1', 'dark2']]];

/** Every style id, in gallery order (74). */
export const TABLE_STYLE_IDS = [
  'none', ...[1, 2, 3, 4, 5, 6].map((n) => `themed1-accent${n}`),
  'grid', ...[1, 2, 3, 4, 5, 6].map((n) => `themed2-accent${n}`),
  ...['light1', 'light2', 'light3', 'medium1', 'medium2', 'medium3', 'medium4', 'dark1'].flatMap((f) => [0, 1, 2, 3, 4, 5, 6].map((n) => `${f}-accent${n}`)),
  'dark2-accent0', 'dark2-accent1', 'dark2-accent3', 'dark2-accent5',
];

/** [family, accent] of an id (unknown: medium 2 accent 1). */
export function parseStyle(id) {
  if (['none', 'nogrid', 'themed1', 'themed1-accent0'].includes(id)) return ['none', 0];
  if (['grid', 'themed2', 'themed2-accent0'].includes(id)) return ['grid', 0];
  const m = /^([a-z]+\d)(?:-accent(\d))?$/.exec(id || 'medium2-accent1');
  if (!m || !TABLE_FAMILIES.includes(m[1])) return ['medium2', 1];
  const n = Math.min(6, Number(m[2] ?? 0));
  return [m[1], m[1] === 'dark2' && n ? Math.floor((n - 1) / 2) * 2 + 1 : n];
}
export const normalizeStyle = (id) => { const [f, n] = parseStyle(id || 'medium2-accent1'); return f === 'none' || f === 'grid' ? f : `${f}-accent${n}`; };

// ── colours (as the core: tint and shade in linear light)
const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const gam = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const rgb = (hex) => { const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? ''); const n = m ? parseInt(m[1], 16) : 0; return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => c / 255); };
const hex = (cs) => `#${cs.map((c) => Math.round(Math.min(1, Math.max(0, c)) * 255).toString(16).padStart(2, '0')).join('')}`;
const tintOf = (c, k) => hex(rgb(c).map((v) => gam(lin(v) * k + (1 - k))));
const shadeOf = (c, k) => hex(rgb(c).map((v) => gam(lin(v) * k)));
/** `a` of `top` over `under`. */
const mix = (under, top, a) => { const [u, t] = [rgb(under), rgb(top)]; return hex(u.map((v, i) => v + (t[i] - v) * a)); };

// A style colour: [slot, tone, k]; slot 'A' = the style's accent, 'N' = the next accent.
const A = ['A']; const LT1 = ['lt1']; const DK1 = ['dk1']; const TX1 = ['tx1']; const BG1 = ['bg1'];
const tint = (k, s = 'A') => [s, 'tint', k];
const alpha = (k, s = 'A') => [s, 'alpha', k];
const b = (c, w = 1) => [c, w];
const head = (p = {}) => ({ ...p, bold: true });
const all = (c) => ({ left: b(c), right: b(c), top: b(c), bottom: b(c), insideH: b(c), insideV: b(c) });
const outer = (c) => ({ left: c, right: c, top: c, bottom: c });

/** The parts of a style: whole, band1H, band1V, band2V, firstRow, lastRow, firstCol, lastCol (and bg under all). */
export function styleParts(id) {
  const [family, n] = parseStyle(id);
  const p = {};
  switch (family) {
    case 'none': p.whole = { text: TX1 }; break;
    case 'grid': p.whole = { text: TX1, ...all(TX1) }; break;
    case 'themed1':
      p.whole = { text: DK1, ...all(A) };
      p.firstRow = head({ fill: A, text: LT1, left: b(A), right: b(A), top: b(A), bottom: b(LT1) });
      p.lastRow = head(outer(b(A)));
      p.firstCol = head({ ...outer(b(A)), insideH: b(A) }); p.lastCol = p.firstCol;
      p.band1H = { fill: alpha(0.4) }; p.band1V = { fill: alpha(0.4) };
      break;
    case 'themed2': {
      const edge = b(tint(0.5));
      p.bg = A;
      p.whole = { text: LT1, ...outer(edge) };
      p.firstRow = head({ text: LT1, bottom: b(LT1) }); p.lastRow = head({ top: b(LT1) });
      p.firstCol = head({ right: b(LT1) }); p.lastCol = head({ left: b(LT1) });
      p.band1H = { fill: alpha(0.2, 'lt1') }; p.band1V = p.band1H;
      break;
    }
    case 'light1':
      p.whole = { text: TX1, top: b(A), bottom: b(A) };
      p.firstRow = head({ text: TX1, bottom: b(A) }); p.lastRow = head({ top: b(A) });
      p.firstCol = head(); p.lastCol = head();
      p.band1H = { fill: alpha(0.2) }; p.band1V = { fill: alpha(0.2) };
      break;
    case 'light2':
      p.whole = { text: TX1, ...outer(b(A)) };
      p.firstRow = head({ fill: A, text: BG1 }); p.lastRow = head({ top: b(A, 2) });
      p.firstCol = head(); p.lastCol = head();
      p.band1H = { top: b(A), bottom: b(A) }; p.band1V = { left: b(A), right: b(A) }; p.band2V = p.band1V;
      break;
    case 'light3':
      p.whole = { text: TX1, ...all(A) };
      p.firstRow = head({ text: A, bottom: b(A, 2) }); p.lastRow = head({ top: b(A, 2) });
      p.firstCol = head(); p.lastCol = head();
      p.band1H = { fill: alpha(0.2) }; p.band1V = { fill: alpha(0.2) };
      break;
    case 'medium1':
      p.whole = { fill: LT1, text: DK1, ...outer(b(A)), insideH: b(A) };
      p.firstRow = head({ fill: A, text: LT1 }); p.lastRow = head({ fill: LT1, top: b(A, 3) });
      p.firstCol = head(); p.lastCol = head();
      p.band1H = { fill: tint(0.2) }; p.band1V = { fill: tint(0.2) };
      break;
    case 'medium3': {
      const rule = b(DK1, 2);
      p.whole = { fill: LT1, text: DK1, top: rule, bottom: rule };
      p.firstRow = head({ fill: A, text: LT1, bottom: rule }); p.lastRow = head({ fill: LT1, top: rule });
      p.firstCol = head({ fill: A, text: LT1 }); p.lastCol = p.firstCol;
      p.band1H = { fill: tint(0.2, 'dk1') }; p.band1V = p.band1H;
      break;
    }
    case 'medium4':
      p.whole = { fill: tint(0.2), text: DK1, ...all(A) };
      p.firstRow = head({ fill: tint(0.2), text: A }); p.lastRow = head({ fill: tint(0.2, 'dk1'), top: b(DK1, 2) });
      p.firstCol = head(); p.lastCol = head();
      p.band1H = { fill: tint(0.4) }; p.band1V = { fill: tint(0.4) };
      break;
    case 'dark1': {
      const tone = (k) => (n === 0 ? ['A', 'tint', 1 - k * 0.5] : ['A', 'shade', k]);
      const rule = b(LT1, 2);
      p.whole = { fill: tone(0.2), text: LT1 };
      p.firstRow = head({ fill: DK1, text: LT1, bottom: rule }); p.lastRow = head({ fill: tone(0.2), text: LT1, top: rule });
      p.firstCol = head({ fill: tone(0.6), text: LT1, right: rule }); p.lastCol = head({ fill: tone(0.6), text: LT1, left: rule });
      p.band1H = { fill: tone(0.4) }; p.band1V = { fill: tone(0.4) };
      break;
    }
    case 'dark2':
      p.whole = { fill: tint(0.2), text: DK1 };
      p.firstRow = head({ fill: n === 0 ? DK1 : ['N'], text: LT1 }); p.lastRow = head({ fill: tint(0.2), top: b(DK1, 2) });
      p.firstCol = head(); p.lastCol = head();
      p.band1H = { fill: tint(0.4) }; p.band1V = { fill: tint(0.4) };
      break;
    default: // medium2
      p.whole = { fill: tint(0.2), text: DK1, ...all(LT1) };
      p.firstRow = head({ fill: A, text: LT1, bottom: b(LT1, 3) }); p.lastRow = head({ fill: A, text: LT1, top: b(LT1, 3) });
      p.firstCol = head({ fill: A, text: LT1 }); p.lastCol = p.firstCol;
      p.band1H = { fill: tint(0.4) }; p.band1V = { fill: tint(0.4) };
  }
  return p;
}

/** A style colour in a theme → [#rrggbb, alpha]. */
function resolve(id, clr, theme) {
  const [family, n] = parseStyle(id);
  const colors = theme?.colors ?? {};
  const [slot, tone, k] = clr;
  let name = slot;
  if (slot === 'A') name = n ? `accent${n}` : family.startsWith('light') ? 'tx1' : 'dk1';
  if (slot === 'N') name = `accent${Math.min(6, n + 1)}`;
  const dark = Boolean(theme?.dark);
  name = { tx1: dark ? 'lt1' : 'dk1', bg1: dark ? 'dk1' : 'lt1', tx2: dark ? 'lt2' : 'dk2', bg2: dark ? 'dk2' : 'lt2' }[name] ?? name;
  const base = colors[name] ?? { dk1: '#000000', lt1: '#ffffff' }[name] ?? colors.accent1 ?? '#4472c4';
  if (tone === 'tint') return [tintOf(base, k), 1];
  if (tone === 'shade') return [shadeOf(base, k), 1];
  if (tone === 'alpha') return [base.toLowerCase(), k];
  return [base.toLowerCase(), 1];
}

/** What the table's style paints on the cell at rows ri..re, columns ci..ce (see the top of this file). */
export function cellLook(t, theme, ri, ci, re = ri, ce = ci) {
  const id = t.style || 'medium2-accent1';
  const p = styleParts(id);
  const rows = (t.rows ?? []).length; const cols = Math.max(0, ...(t.rows ?? []).map((r) => r.length));
  const [lastR, lastC] = [rows - 1, cols - 1];
  const fr = t.firstRow !== false; const br = t.bandRows !== false;
  const firstRow = fr && ri === 0;
  const lastRow = Boolean(t.lastRow) && re === lastR && rows > 1;
  const firstCol = Boolean(t.firstCol) && ci === 0;
  const lastCol = Boolean(t.lastCol) && ce === lastC && cols > 1;
  const bodyR = ri - (fr ? 1 : 0); const bodyC = ci - (t.firstCol ? 1 : 0);
  const bandR = br && !firstRow && !lastRow && bodyR >= 0 && bodyR % 2 === 0;
  const bandC = Boolean(t.bandCols) && !firstCol && !lastCol && bodyC >= 0;
  const layers = [[p.whole, [0, 0, lastR, lastC]]];
  if (bandC && bodyC % 2 === 0) layers.push([p.band1V, [0, ci, lastR, ce]]);
  if (bandC && bodyC % 2 === 1) layers.push([p.band2V, [0, ci, lastR, ce]]);
  if (bandR) layers.push([p.band1H, [ri, 0, re, lastC]]);
  if (lastCol) layers.push([p.lastCol, [0, lastC, lastR, lastC]]);
  if (firstCol) layers.push([p.firstCol, [0, 0, lastR, 0]]);
  if (lastRow) layers.push([p.lastRow, [lastR, 0, lastR, lastC]]);
  if (firstRow) layers.push([p.firstRow, [0, 0, 0, lastC]]);
  const look = { fill: null, text: null, bold: false, borders: [null, null, null, null] };
  let under = p.bg ? resolve(id, p.bg, theme)[0] : null;
  if (under) look.fill = [under, 1];
  const sides = [null, null, null, null];
  for (const [part, [r0, c0, r1, c1]] of layers) {
    if (!part) continue;
    if (part.fill) {
      const got = resolve(id, part.fill, theme);
      look.fill = under ? [got[1] >= 0.999 ? got[0] : mix(under, got[0], got[1]), 1] : got;
      if (look.fill[1] >= 0.999) under = look.fill[0];
    }
    if (part.text) look.text = resolve(id, part.text, theme)[0];
    if (part.bold) look.bold = true;
    const edge = [ci === c0 ? part.left : part.insideV, ri === r0 ? part.top : part.insideH, ce === c1 ? part.right : part.insideV, re === r1 ? part.bottom : part.insideH];
    edge.forEach((e, k) => { if (e) sides[k] = e; });
  }
  look.borders = sides.map((s) => (s ? [resolve(id, s[0], theme)[0], s[1]] : null));
  return look;
}

/** A small picture of a style in a theme (a 5 × 4 table) as SVG, for the gallery. */
export function styleSampleSvg(id, theme, { w = 72, h = 50 } = {}) {
  const rows = 5; const cols = 4;
  const t = { style: id, firstRow: true, bandRows: true, rows: Array.from({ length: rows }, () => Array.from({ length: cols }, () => ({}))) };
  const [cw, rh] = [w / cols, h / rows];
  let cells = ''; let lines = '';
  const paper = theme?.dark ? theme?.colors?.dk1 ?? '#000000' : theme?.colors?.lt1 ?? '#ffffff';
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const look = cellLook(t, theme, r, c);
      const [x, y] = [c * cw, r * rh];
      if (look.fill) cells += `<rect x="${x}" y="${y}" width="${cw}" height="${rh}" fill="${look.fill[0]}"${look.fill[1] < 1 ? ` fill-opacity="${look.fill[1]}"` : ''}/>`;
      if (look.text) cells += `<rect x="${x + cw * 0.22}" y="${y + rh * 0.4}" width="${cw * 0.56}" height="${Math.max(1, rh * 0.2)}" fill="${look.text}" opacity="${look.bold ? 0.95 : 0.6}"/>`;
      const seg = [[x, y, x, y + rh], [x, y, x + cw, y], [x + cw, y, x + cw, y + rh], [x, y + rh, x + cw, y + rh]];
      look.borders.forEach((bd, k) => { if (bd) lines += `<line x1="${seg[k][0]}" y1="${seg[k][1]}" x2="${seg[k][2]}" y2="${seg[k][3]}" stroke="${bd[0]}" stroke-width="${Math.min(2, bd[1] * 0.6)}"/>`; });
    }
  }
  return `<svg class="sl-tstyle-sample" viewBox="-1 -1 ${w + 2} ${h + 2}" width="${w}" height="${h}" aria-hidden="true"><rect x="0" y="0" width="${w}" height="${h}" fill="${paper}"/>${cells}${lines}</svg>`;
}
