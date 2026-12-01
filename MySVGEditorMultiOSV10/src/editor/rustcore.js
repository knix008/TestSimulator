// The Rust core (crates/svgcore) as WebAssembly, loaded once before anything else runs (top-level
// await) and called synchronously: path data and node editing, matrices, booleans, curve fitting,
// stroke outlines, tracing, SVG text cleaning and checking, colours, shapes, the sample drawings,
// Markdown and the picture encoders. The desktop side links the same crate natively. Built by
// `cargo xtask wasm` into public/svgcore.wasm.

async function wasmBytes() {
  // Next to index.html (web build, development server, desktop, the unit-test page in test/unit/).
  const url = new URL('../../svgcore.wasm', import.meta.url);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`The Rust core (${url}) could not be loaded: ${response.status}`);
  return response.arrayBuffer();
}

const { instance } = await WebAssembly.instantiate(await wasmBytes(), {});
const x = instance.exports;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const matOut = () => new Float64Array(x.memory.buffer, x.svg_mat_out(), 6);

function exchange(bytes, run) {
  const ptr = x.svg_alloc(bytes.length);
  new Uint8Array(x.memory.buffer, ptr, bytes.length).set(bytes);
  const res = run(ptr, bytes.length);
  const len = x.svg_result_len(res);
  const text = decoder.decode(new Uint8Array(x.memory.buffer, res, len));
  x.svg_free(ptr, bytes.length);
  x.svg_free(res, len);
  return JSON.parse(text);
}

// Numbers JSON cannot carry (NaN, ±Infinity) go over as 0 — what fmt() writes for them anyway.
const finite = (key, value) => (typeof value === 'number' && !Number.isFinite(value) ? 0 : value);

/** Runs a core method; throws its error. */
export function call(method, args) {
  let reply = exchange(encoder.encode(JSON.stringify({ method, args })), (p, n) => x.svg_call(p, n));
  // A non-finite number became null (JSON); once more with those as 0.
  if (reply.error && /null|invalid type/.test(reply.error)) reply = exchange(encoder.encode(JSON.stringify({ method, args }, finite)), (p, n) => x.svg_call(p, n));
  if ('error' in reply) throw new Error(reply.error);
  return reply.ok;
}

/** m1 · m2 without JSON (it runs thousands of times while dragging). */
export function matMul(m1, m2) {
  x.svg_mat_mul(m1.a, m1.b, m1.c, m1.d, m1.e, m1.f, m2.a, m2.b, m2.c, m2.d, m2.e, m2.f);
  const o = matOut();
  return { a: o[0], b: o[1], c: o[2], d: o[3], e: o[4], f: o[5] };
}

export function matInv(m) {
  x.svg_mat_inv(m.a, m.b, m.c, m.d, m.e, m.f);
  const o = matOut();
  return { a: o[0], b: o[1], c: o[2], d: o[3], e: o[4], f: o[5] };
}

/**
 * RGBA pixels → a picture file made by the Rust core: format 'png' | 'bmp' | 'gif' | 'tiff' | 'ico' |
 * 'pdf', with its options (gif: transparent; tiff: alpha; pdf: pageWidth, pageHeight in points,
 * title, author, date). Returns the file's bytes; throws the core's error.
 */
export function encodePixels(format, width, height, rgba, options = {}) {
  const pixels = rgba instanceof Uint8Array ? rgba : new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength);
  const request = encoder.encode(JSON.stringify({ ...options, format, width, height }));
  const req = x.svg_alloc(request.length);
  new Uint8Array(x.memory.buffer, req, request.length).set(request);
  const px = x.svg_alloc(pixels.length);
  new Uint8Array(x.memory.buffer, px, pixels.length).set(pixels);
  const res = x.svg_encode(req, request.length, px, pixels.length);
  const len = x.svg_result_len(res);
  const all = new Uint8Array(x.memory.buffer, res, len);
  const ok = all[0] === 0;
  const body = ok ? all.slice(1) : decoder.decode(all.subarray(1));
  x.svg_free(req, request.length);
  x.svg_free(px, pixels.length);
  x.svg_free(res, len);
  if (!ok) throw new Error(body);
  return body;
}

/** Traces RGBA pixels: [{ d, fill }] (grid units), largest area first. */
export function tracePixels(rgba, w, h, colors) {
  const reply = exchange(rgba instanceof Uint8Array ? rgba : new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength), (p, n) => x.svg_trace(p, n, w, h, colors));
  if ('error' in reply) throw new Error(reply.error);
  return reply.ok;
}

// ───────────────────────── the binary interface (no JSON) for what runs while drawing and dragging
// Segments travel as numbers: a code (0 M, 1 L, 2 C, 3 Z) and the segment's numbers; nodes as
// n, then per subpath closed, count, per node x y hin?(0/1) x y hout?(0/1) x y kind; see svgwasm.

const KINDS = ['corner', 'smooth', 'symmetric'];

function putText(text) {
  const bytes = encoder.encode(String(text ?? ''));
  // Allocate first: it may grow the memory, which replaces memory.buffer.
  const ptr = x.svg_in_text(bytes.length);
  new Uint8Array(x.memory.buffer, ptr, bytes.length).set(bytes);
}

function putNums(count, fill) {
  const ptr = x.svg_in_f64(count);
  fill(new Float64Array(x.memory.buffer, ptr, count));
}

const outNums = (len) => new Float64Array(x.memory.buffer, x.svg_out_f64(), len);
const outText = (len) => decoder.decode(new Uint8Array(x.memory.buffer, x.svg_out_text(), len));

function putSegs(segs) {
  let n = 0;
  for (const s of segs) n += s.type === 'C' ? 7 : s.type === 'Z' ? 1 : 3;
  putNums(n, (v) => {
    let i = 0;
    for (const s of segs) {
      if (s.type === 'M' || s.type === 'L') {
        v[i] = s.type === 'M' ? 0 : 1; v[i + 1] = s.x; v[i + 2] = s.y; i += 3;
      } else if (s.type === 'C') {
        v[i] = 2; v[i + 1] = s.x1; v[i + 2] = s.y1; v[i + 3] = s.x2; v[i + 4] = s.y2; v[i + 5] = s.x; v[i + 6] = s.y; i += 7;
      } else if (s.type === 'Z') {
        v[i] = 3; i += 1;
      }
    }
  });
}

function readSegs(len) {
  const v = outNums(len);
  const out = [];
  for (let i = 0; i < len;) {
    const code = v[i];
    if (code === 0) { out.push({ type: 'M', x: v[i + 1], y: v[i + 2] }); i += 3; }
    else if (code === 1) { out.push({ type: 'L', x: v[i + 1], y: v[i + 2] }); i += 3; }
    else if (code === 2) { out.push({ type: 'C', x1: v[i + 1], y1: v[i + 2], x2: v[i + 3], y2: v[i + 4], x: v[i + 5], y: v[i + 6] }); i += 7; }
    else { out.push({ type: 'Z' }); i += 1; }
  }
  return out;
}

function putSubs(subs) {
  let n = 1;
  for (const s of subs) n += 2 + s.nodes.length * 9;
  putNums(n, (v) => {
    v[0] = subs.length;
    let i = 1;
    for (const s of subs) {
      v[i] = s.closed ? 1 : 0; v[i + 1] = s.nodes.length; i += 2;
      for (const nd of s.nodes) {
        v[i] = nd.x; v[i + 1] = nd.y;
        if (nd.hin) { v[i + 2] = 1; v[i + 3] = nd.hin.x; v[i + 4] = nd.hin.y; } else { v[i + 2] = 0; v[i + 3] = 0; v[i + 4] = 0; }
        if (nd.hout) { v[i + 5] = 1; v[i + 6] = nd.hout.x; v[i + 7] = nd.hout.y; } else { v[i + 5] = 0; v[i + 6] = 0; v[i + 7] = 0; }
        v[i + 8] = nd.kind ? KINDS.indexOf(nd.kind) : -1;
        i += 9;
      }
    }
  });
}

function readSubs(len) {
  const v = outNums(len);
  const subs = [];
  let i = 1;
  for (let s = 0; s < v[0]; s += 1) {
    const sub = { closed: v[i] === 1, nodes: [] };
    const count = v[i + 1];
    i += 2;
    for (let k = 0; k < count; k += 1) {
      const node = { x: v[i], y: v[i + 1], hin: v[i + 2] ? { x: v[i + 3], y: v[i + 4] } : null, hout: v[i + 5] ? { x: v[i + 6], y: v[i + 7] } : null };
      if (v[i + 8] >= 0) node.kind = KINDS[v[i + 8]];
      sub.nodes.push(node);
      i += 9;
    }
    subs.push(sub);
  }
  return subs;
}

function putPoints(points) {
  putNums(points.length * 2, (v) => { points.forEach((p, k) => { v[k * 2] = p.x; v[k * 2 + 1] = p.y; }); });
}

function readPoints(len) {
  const v = outNums(len);
  const out = [];
  for (let i = 0; i + 1 < len; i += 2) out.push({ x: v[i], y: v[i + 1] });
  return out;
}

export const bin = {
  normalize(d) { putText(d); return readSegs(x.svg_b_normalize()); },
  serialize(segs, precision) { putSegs(segs); return outText(x.svg_b_serialize(precision)); },
  transform(segs, m) { putSegs(segs); return readSegs(x.svg_b_transform(m.a, m.b, m.c, m.d, m.e, m.f)); },
  transformPath(d, m, precision) { putText(d); return outText(x.svg_b_transform_path(m.a, m.b, m.c, m.d, m.e, m.f, precision)); },
  bounds(input) {
    let len;
    if (typeof input === 'string') { putText(input); len = x.svg_b_bounds(1); } else { putSegs(input); len = x.svg_b_bounds(0); }
    if (len < 4) return null;
    const v = outNums(4);
    return { x: v[0], y: v[1], width: v[2], height: v[3] };
  },
  flatten(segs, samples) {
    putSegs(segs);
    const len = x.svg_b_flatten(samples);
    const v = outNums(len);
    const out = [];
    let i = 1;
    for (let p = 0; p < v[0]; p += 1) {
      const poly = { closed: v[i] === 1, points: [] };
      const n = v[i + 1];
      i += 2;
      for (let k = 0; k < n; k += 1, i += 2) poly.points.push({ x: v[i], y: v[i + 1] });
      out.push(poly);
    }
    return out;
  },
  toNodes(input) {
    if (typeof input === 'string') { putText(input); return readSubs(x.svg_b_to_nodes(1)); }
    putSegs(input);
    return readSubs(x.svg_b_to_nodes(0));
  },
  fromNodes(subs) { putSubs(subs); return readSegs(x.svg_b_from_nodes()); },
  nodesToPath(subs, precision) { putSubs(subs); return outText(x.svg_b_nodes_to_path(precision)); },
  pointsPath(mode, points, smoothing, closed) { putPoints(points); return readSegs(x.svg_b_points_path(mode, smoothing, closed ? 1 : 0)); },
  simplifyPoints(points, epsilon) { putPoints(points); return readPoints(x.svg_b_simplify_points(epsilon)); },
  pointsString(points, precision) { putPoints(points); return outText(x.svg_b_points_string(precision)); },
  parsePoints(text) { putText(text); return readPoints(x.svg_b_parse_points()); },
};
