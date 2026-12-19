// Surface charts: the values of a grid (categories across, series into the depth) as one sheet of colour bands.
//   surface, surfaceWire   seen at an angle, filled or as a net of lines (chart.view3d: { rotX, rotY } in degrees)
//   contour, contourWire   seen straight from above, filled bands or the lines between them
// Each cell of the grid is four triangles around its middle; a triangle is cut where the bands change, so a band's
// edge runs through a cell and not along it.
export const SURFACE_KINDS = ['surface', 'surfaceWire', 'contour', 'contourWire'];
export const isSurface = (kind) => SURFACE_KINDS.includes(kind);
/** The view a surface has until it is turned. */
export const SURFACE_VIEW = { rotX: 20, rotY: 30 };

const RAMP = ['#4472c4', '#5b9bd5', '#70ad47', '#ffc000', '#ed7d31', '#c00000'];
const f1 = (v) => (Number.isFinite(v) ? v.toFixed(1) : '0');
const rgb = (hex) => { const n = parseInt(hex.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
const hex = (c) => `#${c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
function ramp(q) {
  const x = Math.max(0, Math.min(1, q)) * (RAMP.length - 1);
  const i = Math.min(RAMP.length - 2, Math.floor(x));
  const a = rgb(RAMP[i]); const b = rgb(RAMP[i + 1]);
  return hex(a.map((v, k) => v + (b[k] - v) * (x - i)));
}

/** The bands of the value axis `ax` ({ min, max, ticks }): [{ lo, hi, color }] from the lowest up. */
export function surfaceBands(ax, colors) {
  const inner = ax.ticks.filter((v) => v > ax.min + 1e-12 && v < ax.max - 1e-12);
  const edges = [ax.min, ...inner, ax.max];
  const n = edges.length - 1;
  return Array.from({ length: n }, (_, i) => ({ lo: edges[i], hi: edges[i + 1], color: colors?.[i] || ramp(n > 1 ? i / (n - 1) : 0) }));
}

/** The part of a polygon of [x, y, v] points whose v is within lo‥hi. */
function clip(points, lo, hi) {
  const cut = (pts, inside, level) => {
    const out = [];
    pts.forEach((p, i) => {
      const q = pts[(i + 1) % pts.length];
      const a = inside(p[2]); const b = inside(q[2]);
      if (a) out.push(p);
      if (a !== b) { const k = (level - p[2]) / (q[2] - p[2]); out.push([p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k, level]); }
    });
    return out;
  };
  const low = cut(points, (v) => v >= lo, lo);
  return low.length < 3 ? low : cut(low, (v) => v <= hi, hi);
}

/** Where the plane at `level` crosses a triangle: two points, or nothing. */
function crossing(tri, level) {
  const out = [];
  for (let i = 0; i < 3; i += 1) {
    const p = tri[i]; const q = tri[(i + 1) % 3];
    if ((p[2] < level) === (q[2] < level)) continue;
    const k = (level - p[2]) / (q[2] - p[2]);
    out.push([p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k, level]);
  }
  return out.length === 2 ? out : null;
}

/** A grid of at most 60 × 60 points: the rest would be closer than a pixel or two. */
function gridOf(series, count) {
  const pick = (n) => { const step = Math.max(1, Math.ceil(n / 60)); const at = []; for (let i = 0; i < n; i += step) at.push(i); if (at[at.length - 1] !== n - 1) at.push(n - 1); return at; };
  const xs = pick(count); const ys = pick(series.length);
  const rows = ys.map((y) => xs.map((x) => series[y].values[x] ?? null));
  // One row or column of values still makes a band across the plot.
  if (ys.length === 1) { ys.push(ys[0]); rows.push(rows[0].slice()); }
  if (xs.length === 1) { xs.push(xs[0]); rows.forEach((r) => r.push(r[0])); }
  return { xs, ys, rows };
}

/** Draws the plot into cx.P. `ax`: the value axis with f (value → 0‥1); `bands` from surfaceBands. */
export function drawSurface(cx, ax, bands, { tp, textW, fmtNum }) {
  const { P, fs, text, grid, series, categories, count, kind, box, axes, chart } = cx;
  const g = gridOf(series, count);
  const nx = g.xs.length - 1; const ny = g.ys.length - 1;
  const wire = kind.endsWith('Wire');
  const lim = (v) => Math.max(ax.min, Math.min(ax.max, v));
  const cells = [];
  for (let j = 0; j < ny; j += 1) {
    for (let i = 0; i < nx; i += 1) {
      const c = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]].map(([x, y]) => [x / nx, y / ny, g.rows[y][x]]);
      if (c.some((p) => p[2] === null)) continue;
      const pts = c.map((p) => [p[0], p[1], lim(p[2])]);
      const mid = [(i + 0.5) / nx, (j + 0.5) / ny, pts.reduce((s, p) => s + p[2], 0) / 4];
      cells.push({ pts, mid, tris: pts.map((p, k) => [p, pts[(k + 1) % 4], mid]) });
    }
  }
  const names = g.ys.map((y) => series[y]?.name || String(y + 1));
  const cats = g.xs.map((x) => categories[x] ?? String(x + 1));
  const path = (pts, close = true) => `M${pts.map((p) => `${f1(p[0])} ${f1(p[1])}`).join('L')}${close ? 'Z' : ''}`;

  if (kind.startsWith('contour')) {
    const lw = Math.min((box.right - box.left) * 0.25, Math.max(...names.map((s) => textW(s, fs))) + 10);
    const under = fs * (axes.category?.title ? 3.2 : 1.8);
    const plot = { x: box.left + lw, y: box.top + 4, w: Math.max(10, box.right - box.left - lw - fs), h: Math.max(10, box.bottom - box.top - under - 4) };
    const at = ([x, y]) => [plot.x + x * plot.w, plot.y + (1 - y) * plot.h];
    if (chart.plotFill) P.push(`<rect x="${f1(plot.x)}" y="${f1(plot.y)}" width="${f1(plot.w)}" height="${f1(plot.h)}" fill="${chart.plotFill}"/>`);
    P.push(`<g class="chart-surface" data-view="top">`);
    if (!wire) {
      for (const b of bands) {
        const d = cells.flatMap((c) => c.tris).map((tri) => clip(tri, b.lo, b.hi)).filter((p) => p.length > 2).map((p) => path(p.map(at))).join('');
        // A hair of its own colour closes the seams between the triangles.
        if (d) P.push(`<path class="surface-band" d="${d}" fill="${b.color}" stroke="${b.color}" stroke-width="0.6"/>`);
      }
    }
    const net = cells.map((c) => path(c.pts.map(at))).join('');
    P.push(`<path d="${net}" fill="none" stroke="${wire ? grid : '#000'}" stroke-opacity="${wire ? 0.7 : 0.16}" stroke-width="0.6"/>`);
    for (const b of bands.slice(1)) {
      const d = cells.flatMap((c) => c.tris).map((tri) => crossing(tri, b.lo)).filter(Boolean).map((p) => path(p.map(at), false)).join('');
      if (d) P.push(`<path class="surface-line" d="${d}" fill="none" stroke="${wire ? b.color : '#000'}" stroke-opacity="${wire ? 1 : 0.45}" stroke-width="${wire ? 1.8 : 0.8}" stroke-linecap="round"/>`);
    }
    P.push(`</g><rect x="${f1(plot.x)}" y="${f1(plot.y)}" width="${f1(plot.w)}" height="${f1(plot.h)}" fill="none" stroke="${grid}"/>`);
    const every = (texts, size, room) => Math.max(1, Math.ceil(size(texts) / room));
    const ex = every(cats, (a) => Math.max(...a.map((s) => textW(s, fs))) + 8, plot.w / nx);
    const ey = every(names, () => fs * 1.2, plot.h / ny);
    if (!axes.category?.hidden) cats.forEach((s, i) => { if (i % ex === 0) P.push(tp('category', plot.x + (i / nx) * plot.w, plot.y + plot.h + fs * 1.3, s, fs, text)); });
    names.forEach((s, j) => { if (j % ey === 0) P.push(tp('category', plot.x - 6, plot.y + (1 - j / ny) * plot.h + fs * 0.35, s, fs, text, 'end')); });
    if (axes.category?.title) P.push(tp('axisTitle', plot.x + plot.w / 2, plot.y + plot.h + fs * 2.8, axes.category.title, fs, text));
    return;
  }

  // At an angle. The box is 1 wide, D deep and H high, around its middle.
  const D = Math.max(0.45, Math.min(1, ny / Math.max(1, nx))); const H = 0.62;
  const num = (v, d) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d);
  const rx = (Math.max(0, Math.min(90, num(chart.view3d?.rotX, SURFACE_VIEW.rotX))) * Math.PI) / 180;
  const ry = (num(chart.view3d?.rotY, SURFACE_VIEW.rotY) * Math.PI) / 180;
  const turn = ([x, y, v]) => {
    const a = x - 0.5; const z = (y - 0.5) * D; const up = (ax.f(v) - 0.5) * H;
    const X = a * Math.cos(ry) + z * Math.sin(ry); const Z = -a * Math.sin(ry) + z * Math.cos(ry);
    const Y = up * Math.cos(rx) + Z * Math.sin(rx); const far = Z * Math.cos(rx) - up * Math.sin(rx);
    const k = 1 / (1 + 0.22 * far);
    return [X * k, -Y * k, far];
  };
  const corners = [0, 1].flatMap((x) => [0, 1].flatMap((y) => [ax.min, ax.max].map((v) => turn([x, y, v]))));
  const span = (k) => [Math.min(...corners.map((p) => p[k])), Math.max(...corners.map((p) => p[k]))];
  const [x1, x2] = span(0); const [y1, y2] = span(1);
  const side = Math.min((box.right - box.left) * 0.22, Math.max(fs * 3, ...ax.ticks.map((v) => textW(fmtNum(v, ax.numFmt), fs) + 10), ...names.map((s) => textW(s, fs) + 8)));
  const room = { x: box.left + side, y: box.top + fs * 0.6, w: Math.max(10, box.right - box.left - side * 2), h: Math.max(10, box.bottom - box.top - fs * (axes.category?.title ? 4 : 2.6)) };
  const k = Math.min(room.w / (x2 - x1), room.h / (y2 - y1));
  const ox = room.x + (room.w - (x2 - x1) * k) / 2 - x1 * k; const oy = room.y + (room.h - (y2 - y1) * k) / 2 - y1 * k;
  const at = (p) => { const q = turn(p); return [ox + q[0] * k, oy + q[1] * k, q[2]]; };
  const line = (a, b, color = grid, more = '') => { const p = at(a); const q = at(b); P.push(`<line x1="${f1(p[0])}" y1="${f1(p[1])}" x2="${f1(q[0])}" y2="${f1(q[1])}" stroke="${color}"${more}/>`); };
  // The walls farther from the eye, and the edges of the floor nearer to it.
  const wallX = Math.sin(ry) > 0 ? 0 : 1; const wallY = Math.cos(ry) >= 0 ? 1 : 0;
  const frontX = 1 - wallX; const frontY = 1 - wallY;
  const faces = [
    [[0, 0, ax.min], [1, 0, ax.min], [1, 1, ax.min], [0, 1, ax.min]],
    [[wallX, 0, ax.min], [wallX, 1, ax.min], [wallX, 1, ax.max], [wallX, 0, ax.max]],
    [[0, wallY, ax.min], [1, wallY, ax.min], [1, wallY, ax.max], [0, wallY, ax.max]],
  ];
  for (const f of faces) P.push(`<path d="${path(f.map(at))}" fill="${chart.plotFill ?? text}" fill-opacity="${chart.plotFill ? 1 : 0.04}" stroke="${grid}"/>`);
  if (axes.value?.gridlines !== false) for (const v of ax.ticks) { line([wallX, 0, v], [wallX, 1, v]); line([0, wallY, v], [1, wallY, v]); }
  P.push(`<g class="chart-surface" data-view="angle">`);
  const order = cells.map((c) => ({ c, far: turn([c.mid[0], c.mid[1], ax.min])[2] })).sort((a, b) => b.far - a.far);
  for (const { c } of order) {
    if (wire) {
      c.pts.forEach((p, i) => {
        // Each line is drawn once: the near edges belong to the next cell, except on the border.
        const q = c.pts[(i + 1) % 4];
        if ((i === 1 && q[0] < 1) || (i === 2 && q[1] < 1)) return;
        for (const b of bands) {
          const part = cutLine(p, q, b.lo, b.hi);
          if (part) line(part[0], part[1], b.color, ' stroke-width="1.4" stroke-linecap="round"');
        }
      });
      continue;
    }
    const tris = c.tris.map((tri) => ({ tri, far: (turn(tri[0])[2] + turn(tri[1])[2]) / 2 })).sort((a, b) => b.far - a.far);
    for (const { tri } of tris) {
      const light = lightOf(tri, ax, nx, ny, D, H);
      for (const b of bands) {
        const part = clip(tri, b.lo, b.hi);
        if (part.length < 3) continue;
        const color = hex(rgb(b.color).map((v) => v * light));
        P.push(`<path class="surface-band" d="${path(part.map(at))}" fill="${color}" stroke="${color}" stroke-width="0.6"/>`);
      }
    }
    P.push(`<path d="${path(c.pts.map(at))}" fill="none" stroke="#000" stroke-opacity="0.35" stroke-width="0.6"/>`);
  }
  P.push('</g>');
  const centre = at([0.5, 0.5, ax.min]);
  const label = (p, s, far, part = 'category') => {
    const q = at(p);
    const right = q[0] >= centre[0];
    P.push(tp(part, q[0] + (right ? 5 : -5) * far, q[1] + fs * 1.1, s, fs, text, far ? (right ? 'start' : 'end') : 'middle'));
  };
  const edge = (a, b) => { const p = at(a); const q = at(b); return Math.hypot(p[0] - q[0], p[1] - q[1]); };
  if (!axes.category?.hidden) {
    const step = Math.max(1, Math.ceil((Math.max(...cats.map((s) => textW(s, fs))) + 6) / Math.max(1, edge([0, frontY, ax.min], [1, frontY, ax.min]) / nx)));
    cats.forEach((s, i) => { if (i % step === 0) label([i / nx, frontY, ax.min], s, 0); });
  }
  const stepY = Math.max(1, Math.ceil((fs * 1.3) / Math.max(1, edge([frontX, 0, ax.min], [frontX, 1, ax.min]) / ny)));
  names.forEach((s, j) => { if (j % stepY === 0 && j !== (frontY ? ny : 0)) label([frontX, j / ny, ax.min], s, 1); });
  if (!axes.value?.hidden) {
    // The upright edge at the outside left carries the values.
    const post = [[wallX, frontY], [frontX, wallY]].sort((a, b) => at([...a, ax.min])[0] - at([...b, ax.min])[0])[0];
    for (const v of ax.ticks) { const q = at([...post, v]); P.push(tp('value', q[0] - 6, q[1] + fs * 0.35, fmtNum(v, ax.numFmt), fs, text, 'end')); }
    if (axes.value?.title) { const q = at([...post, (ax.min + ax.max) / 2]); const x = Math.max(fs, q[0] - side + 2); P.push(tp('axisTitle', x, q[1], axes.value.title, fs, text, 'middle', ` transform="rotate(-90 ${f1(x)} ${f1(q[1])})"`)); }
  }
  if (axes.category?.title) P.push(tp('axisTitle', (box.left + box.right) / 2, box.bottom - fs * 0.3, axes.category.title, fs, text));
}

/** The part of the line p–q whose value is within lo‥hi. */
function cutLine(p, q, lo, hi) {
  const d = q[2] - p[2];
  if (Math.abs(d) < 1e-12) return p[2] >= lo && p[2] < hi + (hi === lo ? 1 : 1e-12) ? [p, q] : null;
  const ks = [(lo - p[2]) / d, (hi - p[2]) / d].sort((a, b) => a - b);
  const a = Math.max(0, ks[0]); const b = Math.min(1, ks[1]);
  const at = (k) => [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k, p[2] + d * k];
  return b - a > 1e-9 ? [at(a), at(b)] : null;
}

/** How light a triangle is: the light comes from the upper left front. */
function lightOf(tri, ax, nx, ny, D, H) {
  const p = tri.map(([x, y, v]) => [x, ax.f(v) * H, y * D]);
  const u = p[1].map((v, i) => v - p[0][i]); const w = p[2].map((v, i) => v - p[0][i]);
  const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
  const len = Math.hypot(...n) || 1;
  const s = n[1] < 0 ? -1 : 1;
  const dot = ((-0.45 * n[0] + 0.75 * n[1] - 0.48 * n[2]) * s) / len;
  return 0.72 + 0.34 * Math.max(0, dot);
}
