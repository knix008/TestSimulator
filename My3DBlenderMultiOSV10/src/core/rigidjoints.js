// What joints ask of two rigid bodies, as rows for the solver. A row holds one speed between them: along `n` at the points `ra` and `rb`, or about `n`;
// `want` is the speed it asks for, `lo` and `hi` the push it may take.
const { abs, sqrt, atan2, asin, PI } = Math;
const FINE = 1.1920929e-7;
const PULL = 0.2; // how much of an error one step takes back
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = sqrt(dot(a, a)); return l > 0 ? mul(a, 1 / l) : a; };
const column = (r, k) => [r[k], r[3 + k], r[6 + k]];
const product = (a, b) => { const out = new Array(9); for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) out[i * 3 + k] = a[i * 3] * b[k] + a[i * 3 + 1] * b[3 + k] + a[i * 3 + 2] * b[6 + k]; return out; };
const turned = (r, p) => [r[0] * p[0] + r[1] * p[1] + r[2] * p[2], r[3] * p[0] + r[4] * p[1] + r[5] * p[2], r[6] * p[0] + r[7] * p[1] + r[8] * p[2]];
const round = (x) => { const y = x % (2 * PI); return y < -PI ? y + 2 * PI : y > PI ? y - 2 * PI : y; };
const MOST = 1e18;

export const RIGID_AXES = ['x', 'y', 'z'];

const line = (n, ra, rb, want, lo = -MOST, hi = MOST) => ({ la: n, aa: cross(ra, n), ab: mul(cross(rb, n), -1), want, lo, hi });
const spin = (n, want, lo = -MOST, hi = MOST) => ({ la: null, aa: n, ab: mul(n, -1), want, lo, hi });

/** Where the joint is on each of its bodies, and whose word counts how much. */
function frames(j) {
  const { a, b } = j;
  const A = { at: add(a.at, turned(a.turn, j.pa)), turn: product(a.turn, j.fa) };
  const B = { at: add(b.at, turned(b.turn, j.pb)), turn: product(b.turn, j.fb) };
  const all = a.light + b.light;
  const ka = all > 0 ? b.light / all : 0.5;
  return { A, B, ka, kb: 1 - ka, still: a.light < FINE || b.light < FINE };
}
/** Two lines across an axis. */
function across(n) {
  if (abs(n[2]) > Math.SQRT1_2) { const a = n[1] * n[1] + n[2] * n[2]; const k = 1 / sqrt(a); const p = [0, -n[2] * k, n[1] * k]; return [p, [a * k, -n[0] * p[2], n[0] * p[1]]]; }
  const a = n[0] * n[0] + n[1] * n[1];
  const k = 1 / sqrt(a);
  const p = [-n[1] * k, n[0] * k, 0];
  return [p, [-n[2] * p[1], n[2] * p[0], a * k]];
}
/** Arms from the bodies to the line of an axis, what lies between them along it shared out by weight. */
function arms(j, f, axis, offset = 0) {
  const [rb, ra] = [sub(f.B.at, j.b.at), sub(f.A.at, j.a.at)];
  const [pb, pa] = [mul(axis, dot(rb, axis)), mul(axis, dot(ra, axis))];
  const [ob, oa] = [sub(rb, pb), sub(ra, pa)];
  const between = sub(add(pa, mul(axis, offset)), pb);
  return { oa, ob, ra: add(oa, mul(between, f.ka)), rb: sub(ob, mul(between, f.kb)) };
}
const lineOf = (n, { ra, rb }, ka, kb, want, lo, hi) => { const r = line(n, ra, rb, want, lo, hi); if (ka !== 1 || kb !== 1) { r.aa = mul(r.aa, ka); r.ab = mul(r.ab, kb); } return r; };

function point(j, fps) {
  const [ra, rb] = [turned(j.a.turn, j.pa), turned(j.b.turn, j.pb)];
  const apart = sub(add(j.b.at, rb), add(j.a.at, ra));
  return [0, 1, 2].map((k) => { const n = [0, 0, 0]; n[k] = 1; return line(n, ra, rb, apart[k] * fps * PULL); });
}

function hinge(j, fps) {
  const f = frames(j);
  const [za, zb] = [column(f.A.turn, 2), column(f.B.turn, 2)];
  const axis = unit(add(mul(za, f.ka), mul(zb, f.kb)));
  const apart = sub(f.B.at, f.A.at);
  const r = arms(j, f, axis);
  let p = add(mul(r.ob, f.ka), mul(r.oa, f.kb));
  const l = dot(p, p);
  p = l > FINE ? mul(p, 1 / sqrt(l)) : column(f.A.turn, 1);
  const q = cross(axis, p);
  const s = j.settings;
  let off = 0;
  if (s.limits.ang[2]) {
    const [low, high] = s.limits.angle[2];
    const half = (high - low) / 2;
    const swing = column(f.B.turn, 1);
    const at = round(atan2(dot(swing, column(f.A.turn, 0)), dot(swing, column(f.A.turn, 1))) - round(low + half));
    if (half >= 0) off = at < -half ? -(at + half) : at > half ? half - at : 0;
  }
  const k = fps * PULL;
  const tilt = cross(za, zb);
  const rows = [
    line(p, r.ra, r.rb, k * dot(p, apart)),
    f.still && off ? lineOf(q, r, f.ka, f.kb, k * dot(q, apart)) : line(q, r.ra, r.rb, k * dot(q, apart)),
    f.still ? lineOf(axis, r, f.ka, f.kb, k * dot(axis, apart)) : line(axis, r.ra, r.rb, k * dot(axis, apart)),
    spin(p, k * dot(tilt, p)), spin(q, k * dot(tilt, q)),
  ];
  if (off) {
    const [low, high] = s.limits.angle[2];
    let want = k * off;
    const speed = dot(j.a.w, axis) - dot(j.b.w, axis);
    // A stop throws back what runs into it.
    if (low !== high) { if (off > 0) { if (speed < 0) want = Math.max(want, -speed); } else if (speed > 0) want = Math.min(want, -speed); }
    rows.push(spin(axis, want * 0.3, low === high || off < 0 ? -MOST : 0, low === high || off > 0 ? MOST : 0));
  }
  return rows;
}

/** An angle the way round that is nearer to its limits. */
function nearLimits(x, low, high) {
  if (low >= high) return x;
  if (x < low) return abs(round(low - x)) < abs(round(high - x)) ? x : x + 2 * PI;
  if (x > high) return abs(round(x - low)) < abs(round(x - high)) ? x - 2 * PI : x;
  return x;
}

/** `turns`: whether it may also turn about its axis. */
function slider(j, fps, turns) {
  const f = frames(j);
  const s = j.settings;
  const apart = sub(f.B.at, f.A.at);
  const [xa, xb] = [column(f.A.turn, 0), column(f.B.turn, 0)];
  const place = dot(apart, xa);
  let [over, twist, solveTwist] = [0, 0, false];
  if (s.limits.lin[0]) { const [low, high] = s.limits.line[0]; if (low <= high) over = place > high ? place - high : place < low ? place - low : 0; }
  const range = turns ? (s.limits.ang[0] ? s.limits.angle[0] : null) : [0, 0];
  if (range && range[0] <= range[1]) {
    const y = column(f.B.turn, 1);
    const at = nearLimits(atan2(dot(y, column(f.A.turn, 2)), dot(y, column(f.A.turn, 1))), range[0], range[1]);
    if (at < range[0]) { twist = at - range[0]; solveTwist = true; } else if (at > range[1]) { twist = at - range[1]; solveTwist = true; }
  }
  const axis = unit(add(mul(xa, f.ka), mul(xb, f.kb)));
  const k = fps * PULL;
  const tilt = cross(xa, xb);
  const [u, v] = across(axis);
  const rows = [spin(u, k * dot(tilt, u)), spin(v, k * dot(tilt, v))];
  const r = arms(j, f, axis, place - over);
  let p = add(mul(r.ob, f.ka), mul(r.oa, f.kb));
  const l = dot(p, p);
  p = l > FINE ? mul(p, 1 / sqrt(l)) : column(f.A.turn, 1);
  const q = cross(axis, p);
  rows.push(line(p, r.ra, r.rb, k * dot(p, apart)), f.still && solveTwist ? lineOf(q, r, f.ka, f.kb, k * dot(q, apart)) : line(q, r.ra, r.rb, k * dot(q, apart)));
  if (over) {
    const [low, high] = s.limits.line[0];
    const [lo, hi] = low === high ? [-MOST, MOST] : over > 0 ? [0, MOST] : [-MOST, 0];
    rows.push(f.still ? { la: axis, aa: [0, 0, 0], ab: [0, 0, 0], want: k * over, lo, hi } : line(axis, r.ra, r.rb, k * over, lo, hi));
  }
  if (solveTwist) {
    const [lo, hi] = range[0] === range[1] ? [-MOST, MOST] : twist > 0 ? [0, MOST] : [-MOST, 0];
    rows.push(spin(axis, k * twist, lo, hi));
  }
  return rows;
}

/** The six ways two frames can be apart: along the axes of the first, and the three angles between them with the axes they go about. */
function sixWays(f) {
  const away = sub(f.B.at, f.A.at);
  const lines = [0, 1, 2].map((k) => column(f.A.turn, k));
  const T = f.A.turn;
  const m = product([T[0], T[3], T[6], T[1], T[4], T[7], T[2], T[5], T[8]], f.B.turn);
  const s = m[6];
  const angles = s < 1 ? (s > -1 ? [atan2(-m[7], m[8]), asin(s), atan2(-m[3], m[0])] : [-atan2(m[1], m[4]), -PI / 2, 0]) : [atan2(m[1], m[4]), PI / 2, 0];
  const [x, z] = [column(f.B.turn, 0), lines[2]];
  const y = cross(z, x);
  return { along: lines.map((n) => dot(n, away)), lines, angles, axes: [unit(cross(y, z)), unit(y), unit(cross(x, y))] };
}
const linked = (limited, range) => (limited ? range : [0, -1]);

/** Free, held or limited along and about each axis; motors push along the first and turn about it. `spring`: an older kind of springs. */
function generic(j, fps, spring) {
  const f = frames(j);
  const s = j.settings;
  const w = sixWays(f);
  const motor = s.type === 'MOTOR';
  const rows = [];
  const atStop = [false, false, false];
  const force = (value, k) => {
    // A spring is a motor as strong as it pulls.
    const pull = value * s.springs.stiffness[k];
    const pace = (fps * s.springs.damping[k]) / j.rounds;
    return k < 3 ? { speed: pace * pull, most: abs(pull) } : { speed: -pace * pull, most: abs(pull) };
  };
  const motorOf = (k) => {
    if (motor) return k === 0 && s.motor.lin ? { speed: s.motor.linSpeed, most: s.motor.linMost } : k === 3 && s.motor.ang ? { speed: s.motor.angSpeed, most: s.motor.angMost } : null;
    if (spring && s.springs.on[k]) return force((k < 3 ? w.along[k] : w.angles[k - 3]) - j.rest[k], k);
    return null;
  };
  const row = (k, value, limited, range, make) => {
    const [low, high] = motor ? [0, -1] : linked(limited, range);
    const off = low > high ? 0 : value < low ? value - low : value > high ? value - high : 0;
    const drive = motorOf(k);
    if (!off && !(low <= high && low === high && value !== low) && !drive) return;
    const sign = k < 3 ? 1 : -1;
    if (off) {
      const positive = k < 3 ? off > 0 : off < 0;
      rows.push(make(sign * fps * PULL * off, low === high ? -MOST : positive ? 0 : -MOST, low === high ? MOST : positive ? MOST : 0, off));
    } else if (drive) {
      let share = 1;
      if (low === high) share = 0;
      else if (low < high) {
        const step = (k < 3 ? -drive.speed : drive.speed) / (fps * PULL);
        share = step < 0 ? (value >= low && value < low - step ? (low - value) / step : value < low ? 0 : 1) : step > 0 ? (value <= high && value > high - step ? (high - value) / step : value > high ? 0 : 1) : 0;
      }
      rows.push(make(share * drive.speed, -drive.most / fps, drive.most / fps, 0));
    }
  };
  for (let k = 0; k < 3; k++) {
    const value = nearLimits(w.angles[k], ...linked(!motor && s.limits.ang[k], s.limits.angle[k]).map(round));
    row(k + 3, value, s.limits.ang[k], s.limits.angle[k].map(round), (want, lo, hi, off) => { if (off) atStop[k] = true; return spin(w.axes[k], want, lo, hi); });
  }
  for (let k = 0; k < 3; k++) row(k, w.along[k], s.limits.lin[k], s.limits.line[k], (want, lo, hi, off) => {
    const free = !(atStop[(k + 1) % 3] && atStop[(k + 2) % 3]);
    const r = arms(j, f, w.lines[k], w.along[k] - off);
    return f.still && !free ? lineOf(w.lines[k], r, f.ka, f.kb, want, lo, hi) : line(w.lines[k], r.ra, r.rb, want, lo, hi);
  });
  return rows;
}

/** How heavy a body is along an axis, or how hard it is to turn about it from where the joint holds it. */
function heft(b, k, at, w) {
  if (!b.light) return Infinity;
  const mass = 1 / b.light;
  if (k < 3) return mass;
  const n = w.axes[k - 3];
  const e = b.ease;
  const r = sub(at, b.at);
  const l = Math.hypot(e[0] * n[0] + e[1] * n[1] + e[2] * n[2], e[3] * n[0] + e[4] * n[1] + e[5] * n[2], e[6] * n[0] + e[7] * n[1] + e[8] * n[2]);
  return mass * dot(r, r) + (l > 0 ? 1 / l : Infinity);
}
/** The newer kind: each limit has a row of its own from the start, and a spring pushes with its force and no more. */
function springs(j, fps) {
  const f = frames(j);
  const s = j.settings;
  const w = sixWays(f);
  const held = s.type === 'FIXED';
  const rows = [];
  const past = [false, false, false];
  const one = (k, value, limited, range, make, speed) => {
    const [low, high] = held ? [0, 0] : linked(limited, range);
    const sign = k < 3 ? 1 : -1;
    const pull = sign * fps * PULL;
    const [under, over] = [value - low, value - high];
    if (low === high) rows.push(make(pull * under, -MOST, MOST));
    else if (low < high) {
      // Coming at a stop faster than it would take back, it only stops there.
      const v = speed();
      const [at, to] = [pull * under, pull * over];
      const stop = (x, coming) => (coming && (k < 3 ? x > 0 : x < 0) ? 0 : x);
      rows.push(make(stop(at, k < 3 ? at - v * PULL < 0 : at - v * PULL > 0), k < 3 ? -MOST : 0, k < 3 ? 0 : MOST));
      rows.push(make(stop(to, k < 3 ? to - v * PULL > 0 : to - v * PULL < 0), k < 3 ? 0 : -MOST, k < 3 ? MOST : 0));
    }
    if (k >= 3) past[k - 3] = low === high ? abs(under) > 1e-3 : low < high && (under < -1e-3 || over > 1e-3);
    if (held || !s.springs.on[k]) return;
    // A spring adds its push to the speed as if what it pulls weighed one, and pushes no harder than it pulls. Too stiff a spring or too strong a brake for what
    // it moves is held back.
    const dt = 1 / fps;
    const v = speed();
    const m = Math.min(heft(j.a, k, f.A.at, w), heft(j.b, k, f.B.at, w));
    const stiff = Math.sqrt(s.springs.stiffness[k] / m) * dt > 0.25 ? m / (dt * dt * 16) : s.springs.stiffness[k];
    const damp = s.springs.damping[k] * dt > m ? m / dt : s.springs.damping[k];
    const push = stiff * (value - j.rest[k]) * dt;
    const brake = -damp * v * sign * dt;
    const all = push + brake;
    const [least, most] = [Math.min(all, brake), Math.max(all, brake)];
    rows.push(make(v + (sign * all) / m, k < 3 ? Math.min(0, least) : Math.min(0, -most), k < 3 ? Math.max(0, most) : Math.max(0, -least)));
  };
  for (let k = 0; k < 3; k++) {
    const range = s.limits.angle[k].map(round);
    const value = nearLimits(w.angles[k], ...(held ? [0, 0] : linked(s.limits.ang[k], range)));
    one(k + 3, value, s.limits.ang[k], range, (want, lo, hi) => spin(w.axes[k], want, lo, hi), () => dot(j.a.w, w.axes[k]) - dot(j.b.w, w.axes[k]));
  }
  const [ra, rb] = [sub(f.A.at, j.a.at), sub(f.B.at, j.b.at)];
  for (let k = 0; k < 3; k++) {
    const n = w.lines[k];
    const free = !(past[(k + 1) % 3] && past[(k + 2) % 3]);
    one(k, w.along[k], s.limits.lin[k], s.limits.line[k], (want, lo, hi) => (f.still && !free ? lineOf(n, { ra, rb }, f.ka, f.kb, want, lo, hi) : line(n, ra, rb, want, lo, hi)), () => dot(add(j.a.v, cross(j.a.w, ra)), n) - dot(add(j.b.v, cross(j.b.w, rb)), n));
  }
  return rows;
}

/** How far apart the frames of a joint are now: what its springs rest at. */
export const restOf = (j) => { const w = sixWays(frames(j)); return [...w.along, ...w.angles]; };
/** The rows of a joint: { a, b, pa, pb, fa, fb, settings, rest, rounds }. `fps`: steps a second. */
export function rowsOf(j, fps) {
  switch (j.settings.type) {
    case 'POINT': return point(j, fps);
    case 'HINGE': return hinge(j, fps);
    case 'SLIDER': return slider(j, fps, false);
    case 'PISTON': return slider(j, fps, true);
    case 'GENERIC': case 'MOTOR': return generic(j, fps, false);
    case 'GENERIC_SPRING': return j.settings.springs.kind === 'SPRING1' ? generic(j, fps, true) : springs(j, fps);
    default: return springs(j, fps);
  }
}
export { across };
