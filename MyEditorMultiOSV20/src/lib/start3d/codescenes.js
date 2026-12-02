// Start scenes that show what their names say: terminals with text on their
// screens, falling code characters, a circuit board with traces and chips, a
// git commit graph, a corridor of bits, a code listing being stepped through,
// a hex dump and memory modules. The text is a 3×5 block font built from
// small boxes (`text`). Scenes share the helpers of scenes.js through `h`.
import { modelMatrix } from './gl.js';
import { box, MeshBuilder, seeds, tube } from './meshes.js';
import { TERRAIN } from './terrain.js';

const TAU = Math.PI * 2;

// A 3×5 block font: `#` is a lit cell.
export const FONT = {
  0: ['###', '# #', '# #', '# #', '###'],
  1: [' # ', '## ', ' # ', ' # ', '###'],
  2: ['###', '  #', '###', '#  ', '###'],
  3: ['###', '  #', ' ##', '  #', '###'],
  4: ['# #', '# #', '###', '  #', '  #'],
  5: ['###', '#  ', '###', '  #', '###'],
  6: ['###', '#  ', '###', '# #', '###'],
  7: ['###', '  #', '  #', ' # ', ' # '],
  8: ['###', '# #', '###', '# #', '###'],
  9: ['###', '# #', '###', '  #', '###'],
  A: [' # ', '# #', '###', '# #', '# #'],
  B: ['## ', '# #', '## ', '# #', '## '],
  C: [' ##', '#  ', '#  ', '#  ', ' ##'],
  D: ['## ', '# #', '# #', '# #', '## '],
  E: ['###', '#  ', '## ', '#  ', '###'],
  F: ['###', '#  ', '## ', '#  ', '#  '],
  '>': ['#  ', ' # ', '  #', ' # ', '#  '],
  $: [' ##', '## ', ' # ', ' ##', '## '],
  '=': ['   ', '###', '   ', '###', '   '],
  '(': [' # ', '#  ', '#  ', '#  ', ' # '],
  ')': [' # ', '  #', '  #', '  #', ' # '],
  '{': [' ##', ' # ', '#  ', ' # ', ' ##'],
  '}': ['## ', ' # ', '  #', ' # ', '## '],
  ';': ['   ', ' # ', '   ', ' # ', '#  '],
  ':': ['   ', ' # ', '   ', ' # ', '   '],
  _: ['   ', '   ', '   ', '   ', '###'],
};
export const CODE_CHARS = Object.keys(FONT).filter((c) => c !== '_' && c !== ' ');
const HEX = '0123456789ABCDEF';

const add = (p, v, k) => [p[0] + v[0] * k, p[1] + v[1] * k, p[2] + v[2] * k];

/**
 * Block text. `at` is the bottom-left of the first character; `right` the reading direction (horizontal);
 * `up` the direction of the rows: [0,1,0] for upright text, or a horizontal vector for text lying on the floor.
 * Every character is 4 cells wide (3 + a gap). Returns the length of the text along `right`.
 */
export function text(b, str, { at, right, up = [0, 1, 0], cell, depth = 0.05, color, rnd, colorOf }) {
  const flat = up[1] === 0;
  const yaw = Math.atan2(right[2], right[0]);
  const size = flat ? [cell * 0.82, depth, cell * 0.82] : [cell * 0.82, cell * 0.82, depth];
  [...str].forEach((ch, i) => {
    const rows = FONT[ch];
    if (!rows) return;
    const c = colorOf ? colorOf(ch, i) : color;
    rows.forEach((row, y) => {
      [...row].forEach((px, x) => {
        if (px !== '#') return;
        const p = add(add(at, right, (i * 4 + x + 0.5) * cell), up, (4 - y) * cell);
        box(b, p, size, c, { yaw, rnd });
      });
    });
  });
  return str.length * 4 * cell;
}

/** Draws a mesh at a few offsets (a periodic world: the copies before and after the camera). */
function copies(k, mesh, uniforms, offsets) {
  for (const o of offsets) {
    modelMatrix(k.model, o, 0, 0, 0, 1);
    k.solid(mesh, uniforms, { model: k.model });
  }
}

export function codeScenes(h) {
  const { KW, STRC, NUMC, FNC, TYC, CMC, ERRC, FRAME, SYNTAX, mix, fly, beginScene, codeLight, light, gridFloor, ahead } = h;
  const GOLD = [0.86, 0.68, 0.3];
  const pick = (rnd, list) => list[Math.floor(rnd() * list.length)];

  return {
    // A ring of monitors facing the viewer, each with a prompt, lines of code and a blinking cursor.
    terminal: {
      build(kit, rnd) {
        const frames = new MeshBuilder();
        const lines = new MeshBuilder();
        const cursor = new MeshBuilder();
        const n = 14;
        const r = 16;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * TAU;
          const c = [Math.cos(a) * r, 0, Math.sin(a) * r];
          const inward = [-Math.cos(a), 0, -Math.sin(a)];
          const right = [-Math.sin(a), 0, Math.cos(a)];
          const yaw = Math.atan2(right[2], right[0]);
          box(frames, [c[0], 0, c[2]], [0.6, 0.55, 0.4], FRAME, { yaw, rnd });
          box(frames, [c[0], 0.55, c[2]], [6.2, 4.1, 0.3], [0.07, 0.08, 0.1], { yaw, rnd });
          const face = add(c, inward, 0.17);
          const left = -2.75;
          for (let row = 0; row < 7; row++) {
            const y = 4.15 - row * 0.5;
            let x = left;
            if (row === 0 || row === 6) {
              x += text(lines, row === 0 ? '$' : '>', { at: add(add(face, right, x), [0, 1, 0], y), right, cell: 0.07, depth: 0.04, color: STRC, rnd }) + 0.12;
            } else x += (Math.floor(rnd() * 4)) * 0.32;
            if (row === 6) { box(cursor, add(add(face, right, x + 0.12), [0, 1, 0], y), [0.24, 0.34, 0.05], [0.8, 1, 0.85], { yaw, rnd }); continue; }
            const words = 1 + Math.floor(rnd() * 3);
            for (let w = 0; w < words && x < 2.4; w++) {
              const len = Math.min(2.6 - x, 0.35 + rnd() * 1.3);
              if (len < 0.2) break;
              box(lines, add(add(face, right, x + len / 2), [0, 1, 0], y + 0.04), [len, 0.2, 0.04], row === 0 ? [0.85, 0.9, 1] : pick(rnd, SYNTAX), { yaw, rnd });
              x += len + 0.16;
            }
          }
        }
        return { phase: rnd() * TAU, frames: kit.mesh(frames), lines: kit.mesh(lines), cursor: kit.mesh(cursor), dust: kit.cloud(seeds(300, 12)) };
      },
      draw(k, s, t, tone) {
        const env = codeLight(tone, [10, 46]);
        const { a, eye } = fly(s, t, 6, 12, 2.6, 0.2);
        const out = [Math.cos(a), 0, Math.sin(a)];
        const sky = beginScene(k, tone, t, eye, [eye[0] + out[0] * 10, 2.4, eye[2] + out[2] * 10], env, { stars: 0.25, glow: 0.12, sunSize: 0.01 });
        const blink = Math.floor(t.objects * 1.4) % 2 === 0;
        const draw = () => {
          k.solid(s.frames, { ...light(env), uTint: [1, 1, 1] });
          k.solid(s.lines, { ...light(env), uEmit: 0.9, uTint: [1, 1, 1] });
          if (blink) k.solid(s.cursor, { ...light(env), uEmit: 1, uTint: [1, 1, 1] });
        };
        k.beginMirror();
        k.sky(sky);
        draw();
        k.endMirror();
        k.water({
          uSpan: 160, uWave: 0.01, uRipple: 0.02, uTime: t.objects, uSun: env.sun, uSunColor: [0.4, 1, 0.6],
          uDeep: [0.02, 0.03, 0.05], uShallow: [0.03, 0.05, 0.07], uZenith: sky.uZenith, uHorizon: sky.uHorizon,
          uFog: env.fog, uFogRange: env.fogRange, uMirror: 0.6, uSpec: 0.6, uShine: 200,
        });
        draw();
        k.points(s.dust, { uCenter: eye, uBox: [24, 6, 24], uVel: [0.15, 0.05, 0], uTwinkle: 0.5, uTime: t.objects, uSize: 0.05, uColorA: [0.7, 0.9, 0.8], uColorB: TYC, uAlpha: 0.5 });
      },
    },

    // Columns of code characters falling around the viewer, the leading character brightest.
    coderain: {
      build(kit, rnd) {
        const GLYPHS = 16;
        const GAP = 0.95;
        const H = GLYPHS * GAP;
        const groups = [0, 1, 2, 3].map(() => new MeshBuilder());
        for (let col = 0; col < 44; col++) {
          const a = (col / 44) * TAU + rnd() * 0.08;
          const r = 8 + rnd() * 9;
          const right = [-Math.sin(a), 0, Math.cos(a)];
          const base = [Math.cos(a) * r, rnd() * H, Math.sin(a) * r];
          const g = groups[col % 4];
          for (let i = 0; i < GLYPHS; i++) {
            const fade = i / (GLYPHS - 1);
            const color = i === 0 ? [0.85, 1, 0.88] : mix([0.35, 0.95, 0.5], [0.04, 0.28, 0.12], fade);
            text(g, pick(rnd, CODE_CHARS), { at: add(base, [0, 1, 0], i * GAP), right, cell: 0.13, depth: 0.05, color, rnd });
          }
        }
        return { phase: rnd() * TAU, H, groups: groups.map((g) => kit.mesh(g)) };
      },
      draw(k, s, t, tone) {
        const env = codeLight(tone, [14, 40]);
        const { a, eye } = fly(s, t, 1.5, 10, 4.5, 0.3);
        const out = [Math.cos(a), 0, Math.sin(a)];
        beginScene(k, tone, t, eye, [eye[0] + out[0] * 10, 3.6, eye[2] + out[2] * 10], env, { stars: 0.05, haze: 0.05, zenith: [0, 0.01, 0.01], horizon: [0.01, 0.05, 0.03] });
        gridFloor(k, env, { ...tone, accent: [0.1, 0.6, 0.3] }, 120, 2);
        const u = { ...light(env), uEmit: 0.95, uTint: [1, 1, 1] };
        s.groups.forEach((mesh, i) => {
          const fall = (t.objects * (1.6 + i * 0.55)) % s.H;
          copies(k, mesh, u, [[0, -fall - s.H, 0], [0, -fall, 0], [0, -fall + s.H, 0]]);
        });
      },
    },

    // A circuit board: gold traces in pairs, chips with pins, vias, and data packets running along the traces.
    circuit: {
      build(kit, rnd) {
        const LANE = 8;
        const board = new MeshBuilder();
        const chips = new MeshBuilder();
        const span = 72;
        for (let i = -span / LANE; i <= span / LANE; i++) {
          for (const off of [-0.8, 0.8]) {
            box(board, [0, 0.02, i * LANE + off], [span * 2, 0.04, 0.16], GOLD, { rnd });
            box(board, [i * LANE + off, 0.02, 0], [0.16, 0.04, span * 2], GOLD, { rnd });
          }
        }
        for (let i = -span / LANE; i < span / LANE; i++) {
          for (let j = -span / LANE; j < span / LANE; j++) {
            if (rnd() < 0.35) continue;
            const cx = i * LANE + LANE / 2;
            const cz = j * LANE + LANE / 2;
            const w = 2.2 + rnd() * 1.6;
            box(chips, [cx, 0, cz], [w, 0.42, w], [0.06, 0.065, 0.075], { rnd });
            box(chips, [cx - w * 0.3, 0.42, cz - w * 0.3], [0.25, 0.02, 0.25], [0.4, 0.42, 0.45], { rnd });   // pin-1 dot
            const pins = Math.max(3, Math.round(w / 0.45));
            for (let p = 0; p < pins; p++) {
              const along = (p - (pins - 1) / 2) * (w / pins);
              for (const side of [-1, 1]) {
                box(chips, [cx + along, 0, cz + side * (w / 2 + 0.15)], [0.12, 0.12, 0.32], [0.78, 0.8, 0.84], { rnd });
                box(chips, [cx + side * (w / 2 + 0.15), 0, cz + along], [0.32, 0.12, 0.12], [0.78, 0.8, 0.84], { rnd });
              }
            }
            // short traces from the chip to the nearest lane pair, ending in a via
            const tz = cz + (LANE / 2 - 0.8) * (rnd() < 0.5 ? -1 : 1);
            const len = Math.abs(tz - cz) - w / 2;
            box(board, [cx + (rnd() - 0.5) * w * 0.6, 0.02, (cz + tz) / 2 + Math.sign(tz - cz) * (w / 4)], [0.12, 0.04, len], GOLD, { rnd });
            box(board, [cx + w / 2 + 0.9, 0.02, cz + 0.9], [0.36, 0.05, 0.36], GOLD, { rnd });
          }
        }
        return { phase: rnd() * TAU, board: kit.mesh(board), chips: kit.mesh(chips), packets: [0, 1, 2, 3].map((i) => kit.cloud(seeds(220, 40 + i))) };
      },
      draw(k, s, t, tone) {
        const { accent } = tone;
        const env = codeLight(tone, [20, 110]);
        const { eye, dir } = fly(s, t, 26, 18, 5.5, 0.4);
        beginScene(k, tone, t, eye, ahead(eye, dir, 14, -4), env, { stars: 0.15, horizon: [0.04, 0.1, 0.08] }, { fov: 1.0 });
        k.terrain({ mode: TERRAIN.flat }, {
          ...light(env),
          uLow: [0.03, 0.14, 0.08], uMid: [0.03, 0.14, 0.08], uHigh: [0.03, 0.15, 0.09], uPeak: [0.03, 0.15, 0.09],
          uLines: 0.25, uLineGap: 1, uLineColor: [0.05, 0.22, 0.12], uSpan: 400,
        });
        k.solid(s.board, { ...light(env), uEmit: 0.25, uTint: [1, 1, 1] });
        k.solid(s.chips, { ...light(env), uTint: [1, 1, 1] });
        const lane = { uCenter: [0, 0.1, 0], uBox: [144, 0.2, 144], uLane: 8, uLaneY: 0.1, uTime: t.objects, uSize: 0.22, uFadeFar: 110 };
        [[9, 0], [-7, 0], [0, 8], [0, -6]].forEach((vel, i) => {
          k.points(s.packets[i], { ...lane, uVel: [vel[0], 0, vel[1]], uColorA: i % 2 ? FNC : TYC, uColorB: mix(accent, [1, 1, 1], 0.3) });
        });
      },
    },

    // A git history: the main line with feature branches that split off, gain commits and merge back.
    git: {
      build(kit, rnd) {
        const L = 72;
        const graph = new MeshBuilder();
        const y = 0.35;
        const commit = (x, z, color) => box(graph, [x, y - 0.25, z], [0.55, 0.55, 0.55], color, { yaw: Math.PI / 4, rnd });
        const line = (p, q, color) => tube(graph, [p[0], y, p[1]], [q[0], y, q[1]], 0.08, 6, color, { rnd });
        line([0, 0], [0, L], KW);
        for (let z = 0; z < L; z += 3) commit(0, z, KW);
        const branches = [[3, 21, 3, STRC], [12, 30, -3, FNC], [33, 51, 3.5, NUMC], [42, 66, -3.5, TYC], [54, 63, 6.5, ERRC]];
        for (const [z0, z1, x, color] of branches) {
          line([0, z0], [x, z0 + 3], color);
          line([x, z0 + 3], [x, z1 - 3], color);
          line([x, z1 - 3], [0, z1], color);
          for (let z = z0 + 3; z <= z1 - 3; z += 3) commit(x, z, color);
        }
        return { phase: rnd() * TAU, L, graph: kit.mesh(graph), flow: kit.cloud(seeds(160, 61)) };
      },
      draw(k, s, t, tone) {
        const { accent } = tone;
        const env = codeLight(tone, [16, 70]);
        const z = (t.camera * 1.2) % s.L;
        const side = Math.sin(t.camera * 0.05) * 3;
        const eye = [side, 5.5, z - 6];
        beginScene(k, tone, t, eye, [0, 0, z + 10], env, { stars: 0.6, nebula: 0.2 });
        gridFloor(k, env, tone, 200, 3);
        copies(k, s.graph, { ...light(env), uEmit: 0.55, uTint: [1, 1, 1], uRim: mix(accent, [1, 1, 1], 0.4) }, [[0, 0, Math.floor(z / s.L) * s.L - s.L], [0, 0, Math.floor(z / s.L) * s.L], [0, 0, Math.floor(z / s.L) * s.L + s.L]]);
        k.points(s.flow, { uCenter: [0, 0.4, z + 10], uBox: [0.2, 0.1, 50], uVel: [0, 0, 6], uTime: t.objects, uSize: 0.2, uColorA: [1, 1, 1], uColorB: accent, uAlpha: 0.9 });
      },
    },

    // A corridor lined with bytes of 0s and 1s; the viewer travels through it.
    binary: {
      build(kit, rnd) {
        const L = 24;
        const cell = 0.1;
        const walls = new MeshBuilder();
        for (const side of [-1, 1]) {
          const right = [0, 0, side];   // reading direction along the corridor
          for (let row = 0; row < 7; row++) {
            let str = '';
            while (str.length * 4 * cell < L - 1) str += Array.from({ length: 8 }, () => (rnd() < 0.5 ? '0' : '1')).join('') + ' ';
            const x = side * 4.5;
            const z0 = side > 0 ? 0 : L;
            text(walls, str, { at: [x, 0.6 + row * 0.8, z0], right, cell, depth: 0.05, rnd, colorOf: (ch) => (ch === '1' ? mix(TYC, [1, 1, 1], 0.35) : [0.18, 0.4, 0.5]) });
          }
        }
        return { phase: rnd() * TAU, L, walls: kit.mesh(walls), bits: kit.cloud(seeds(500, 71)) };
      },
      draw(k, s, t, tone) {
        const { accent } = tone;
        const env = codeLight(tone, [8, 34]);
        const z = (t.camera * 1.1) % s.L;
        const eye = [Math.sin(t.camera * 0.07) * 0.8, 3.1, z];
        beginScene(k, tone, t, eye, [0, 3, z + 10], env, { stars: 0.1 }, { fov: 1.05 });
        gridFloor(k, env, tone, 160, 1.2);
        const base = Math.floor(z / s.L) * s.L;
        copies(k, s.walls, { ...light(env), uEmit: 0.85, uTint: [1, 1, 1] }, [[0, 0, base - s.L], [0, 0, base], [0, 0, base + s.L], [0, 0, base + 2 * s.L]]);
        k.points(s.bits, { uShape: 1, uCenter: [0, 3, z + 8], uBox: [7, 6, 30], uVel: [0, 0, -3], uTime: t.objects, uSize: 0.14, uColorA: mix(STRC, accent, 0.3), uColorB: TYC, uAlpha: 0.6 });
      },
    },

    // A code listing on the floor with line numbers and breakpoints; the current line steps down it.
    debug: {
      build(kit, rnd) {
        const ROWS = 40;
        const GAP = 0.9;
        const listing = new MeshBuilder();
        const breaks = [];
        for (let row = 0; row < ROWS; row++) {
          const z = row * GAP;
          const num = String(row + 1).padStart(2, '0');
          text(listing, num, { at: [-9.6, 0, z + 0.3], right: [1, 0, 0], up: [0, 0, -1], cell: 0.11, depth: 0.03, color: CMC, rnd });
          if (rnd() < 0.12) { breaks.push(row); box(listing, [-10.4, 0, z], [0.5, 0.12, 0.5], ERRC, { rnd }); }
          let x = -7.6 + Math.floor(rnd() * 4) * 0.8;
          const words = rnd() < 0.15 ? 0 : 1 + Math.floor(rnd() * 4);
          for (let w = 0; w < words; w++) {
            const len = 0.6 + rnd() * 2.4;
            box(listing, [x + len / 2, 0, z], [len, 0.04, 0.34], pick(rnd, SYNTAX), { rnd });
            x += len + 0.4;
          }
        }
        box(listing, [-8.3, 0, (ROWS * GAP) / 2], [0.04, 0.03, ROWS * GAP], [0.2, 0.24, 0.3], { rnd });   // gutter line
        const band = new MeshBuilder();
        box(band, [1.5, 0.005, 0], [24, 0.02, 0.8], [0.45, 0.38, 0.12], { rnd });
        text(band, '>', { at: [-11.4, 0.02, 0.25], right: [1, 0, 0], up: [0, 0, -1], cell: 0.11, depth: 0.04, color: FNC, rnd });
        return { phase: rnd() * TAU, ROWS, GAP, listing: kit.mesh(listing), band: kit.mesh(band) };
      },
      draw(k, s, t, tone) {
        const env = codeLight(tone, [10, 40]);
        const len = s.ROWS * s.GAP;
        const along = len / 2 + Math.sin(s.phase + t.camera * 0.03) * (len / 2 - 6);
        const eye = [-2 + Math.sin(t.camera * 0.05) * 2, 5, along + 7];   // on the near side, looking toward line 1, so the text reads left to right
        beginScene(k, tone, t, eye, [-2, 0, along - 3], env, { stars: 0.1, horizon: [0.06, 0.05, 0.08] }, { fov: 1.0 });
        gridFloor(k, env, tone, 160, 4);
        k.solid(s.listing, { ...light(env), uEmit: 0.7, uTint: [1, 1, 1] });
        // The current line follows the view, one line at a time.
        const first = Math.max(0, Math.floor((along - 8) / s.GAP));
        const line = first + (Math.floor(t.objects * 0.9) % 12);
        modelMatrix(k.model, [0, 0, Math.min(s.ROWS - 1, line) * s.GAP], 0, 0, 0, 1);
        k.solid(s.band, { ...light(env), uEmit: 0.6, uTint: [1, 1, 1] }, { model: k.model });
      },
    },

    // A hex dump lying on the floor: addresses, then the bytes; a scan line runs over it.
    hex: {
      build(kit, rnd) {
        const ROWS = 18;
        const BYTES = 12;
        const cell = 0.12;
        const dump = new MeshBuilder();
        const x0 = -9;
        for (let row = 0; row < ROWS; row++) {
          const z = (row - ROWS / 2) * 1.05;
          const addr = (row * 16).toString(16).toUpperCase().padStart(4, '0');
          text(dump, addr, { at: [x0, 0, z], right: [1, 0, 0], up: [0, 0, -1], cell, depth: 0.04, color: CMC, rnd });
          let x = x0 + 4 * 4 * cell + 0.6;
          for (let i = 0; i < BYTES; i++) {
            const v = Math.floor(rnd() * 256);
            const color = v === 0 ? [0.3, 0.34, 0.42] : v < 32 ? NUMC : v < 127 ? TYC : KW;
            x += text(dump, HEX[v >> 4] + HEX[v & 15], { at: [x, 0, z], right: [1, 0, 0], up: [0, 0, -1], cell, depth: 0.04, color, rnd }) + 0.3;
          }
        }
        const band = new MeshBuilder();
        box(band, [0.5, -0.01, -0.3], [21, 0.02, 0.95], [0.25, 0.3, 0.45], { rnd });
        return { phase: rnd() * TAU, ROWS, dump: kit.mesh(dump), band: kit.mesh(band) };
      },
      draw(k, s, t, tone) {
        const env = codeLight(tone, [10, 40]);
        // In front of the dump (the +z side) so it reads left to right; the view sways a little.
        const sway = Math.sin(s.phase + t.camera * 0.04);
        const eye = [sway * 5, 8 + Math.sin(t.camera * 0.03) * 0.6, 12.5];
        beginScene(k, tone, t, eye, [sway * 1.5, 0, -1.5], env, { stars: 0.2 }, { fov: 0.95 });
        gridFloor(k, env, tone, 120, 4);
        const row = Math.floor(t.objects * 0.8) % s.ROWS;
        modelMatrix(k.model, [0, 0, (row - s.ROWS / 2) * 1.05], 0, 0, 0, 1);
        k.solid(s.band, { ...light(env), uEmit: 0.5, uTint: [1, 1, 1] }, { model: k.model });
        k.solid(s.dump, { ...light(env), uEmit: 0.8, uTint: [1, 1, 1] });
      },
    },

    // Memory modules standing in their slots: green boards, black chips, gold contacts, lit heat spreaders.
    memory: {
      build(kit, rnd) {
        const parts = new MeshBuilder();
        const lit = new MeshBuilder();
        const N = 8;
        for (let i = 0; i < N; i++) {
          const x = (i - (N - 1) / 2) * 1.5;
          box(parts, [x, 0, 0], [0.42, 0.35, 9.4], [0.05, 0.05, 0.06], { rnd });                 // slot
          box(parts, [x, 0.35, 0], [0.08, 2.3, 8.6], [0.05, 0.32, 0.16], { rnd });              // board
          box(parts, [x, 0.36, 0], [0.1, 0.16, 8.3], GOLD, { rnd });                             // contacts
          const spreader = i % 2 === 0;
          for (let c = 0; c < 8; c++) {
            const z = (c - 3.5) * 1.02;
            for (const side of [-1, 1]) box(parts, [x + side * 0.08, 0.85, z], [0.08, 1.05, 0.82], [0.03, 0.03, 0.035], { rnd });
          }
          if (spreader) {
            for (const side of [-1, 1]) box(parts, [x + side * 0.14, 0.6, 0], [0.05, 2.0, 8.7], mix([0.14, 0.15, 0.19], KW, 0.15), { rnd });
            box(lit, [x, 2.62, 0], [0.32, 0.12, 8.6], SYNTAX[i % SYNTAX.length], { rnd });
          }
        }
        return { phase: rnd() * TAU, parts: kit.mesh(parts), lit: kit.mesh(lit), bits: kit.cloud(seeds(320, 181)) };
      },
      draw(k, s, t, tone) {
        const { accent } = tone;
        const env = codeLight(tone, [10, 42]);
        const { eye } = fly(s, t, 8.5, 8, 3.6, 0.4);
        beginScene(k, tone, t, eye, [0, 1.3, 0], env, { stars: 0.3 });
        k.terrain({ mode: TERRAIN.flat }, {
          ...light(env),
          uLow: [0.03, 0.1, 0.07], uMid: [0.03, 0.1, 0.07], uHigh: [0.03, 0.11, 0.08], uPeak: [0.03, 0.11, 0.08],
          uLines: 0.6, uLineGap: 1.5, uLineColor: mix([0.6, 0.48, 0.2], accent, 0.2), uSpan: 200,
        });
        k.solid(s.parts, { ...light(env), uTint: [1, 1, 1] });
        k.solid(s.lit, { ...light(env), uEmit: 0.9, uTint: [1, 1, 1] });
        k.points(s.bits, { uShape: 1, uCenter: [0, 3.4, 0], uBox: [12, 3, 10], uVel: [0, 1.2, 0], uRise: 0.7, uTime: t.objects, uSize: 0.1, uColorA: mix(TYC, accent, 0.3), uColorB: STRC, uAlpha: 0.7 });
      },
    },
  };
}
