// Post processors (no DOM): toolpaths → G-code (RS-274) in three dialects, and the cycle time of a program.
//
//   generic   RS-274 generic (EMC style): % … %, G21/G20 G90 G17 G54, T n M6 with G43 H n, M3 S, G0/G1,
//             canned drilling cycles G81/G83 with G98, M5, M30.
//   hobby     hobby 3-axis controllers: no tool-length offsets and no canned cycles (cycles written as moves),
//             a tool change is a pause (M0) with a comment; comments in parentheses; M5, M2.
//   printer   printer-style firmware (3-axis): ';' comments, no tool changes (pause with M0 between tools),
//             G0/G1 with F on every cutting line, spindle M3 S / M5; no program-end code.
//
// Coordinates are moved to the job's origin and written in mm (G21) or inches (G20).
import { expandMoves, pathStats } from './cam-lib.js';

export const POSTS = ['generic', 'hobby', 'printer'];
export const POST_NAMES = {
  generic: ['RS-274 일반 (EMC 방식)', 'RS-274 generic (EMC style)'],
  hobby: ['취미용 3축 컨트롤러', 'Hobby 3-axis controller'],
  printer: ['프린터 방식 펌웨어 3축', 'Printer-style firmware 3-axis'],
};

const fmt = (v, digits) => {
  let s = (Math.abs(v) < 0.5 * 10 ** -digits ? 0 : v).toFixed(digits);
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s === '-0' ? '0' : s;
};

/**
 * The program of a job. job: { name, origin: [x, y, z], units: 'mm' | 'inch', post, coolant }. ops: [{ name,
 * tool, moves }] in order. Returns the text.
 */
export function postProcess({ name = 'PROGRAM', origin = [0, 0, 0], units = 'mm', post = 'generic', coolant = false, date = '', fixtures = ['G54'] }, ops) {
  const P = POSTS.includes(post) ? post : 'generic';
  const inch = units === 'inch'; const k = inch ? 1 / 25.4 : 1; const digits = inch ? 4 : 3;
  const comment = (t) => (P === 'printer' ? `; ${t}` : `(${String(t).replace(/[()]/g, '')})`);
  const out = [];
  const modal = { g: null, x: null, y: null, z: null, a: null, f: null };
  const coord = (axis, v, idx) => fmt((v - origin[idx]) * k, digits);
  const move = (g, p, f) => {
    const gw = `G${g}`;
    const x = coord('X', p[0], 0); const y = coord('Y', p[1], 1); const z = coord('Z', p[2], 2);
    const coords = [];
    if (x !== modal.x) coords.push(`X${x}`);
    if (y !== modal.y) coords.push(`Y${y}`);
    if (z !== modal.z) coords.push(`Z${z}`);
    // A fourth value is the rotary A axis (degrees), from an axis-map dressup.
    if (p.length > 3) { const a = fmt(p[3], 3); if (a !== modal.a) { coords.push(`A${a}`); modal.a = a; } }
    if (!coords.length) return;
    const words = modal.g !== gw || P === 'printer' ? [gw, ...coords] : coords;
    if (g === 1) { const fw = fmt(f * k, inch ? 2 : 1); if (fw !== modal.f || P === 'printer') { words.push(`F${fw}`); modal.f = fw; } }
    out.push(words.join(' '));
    modal.g = gw; modal.x = x; modal.y = y; modal.z = z;
  };
  if (P !== 'printer') out.push('%');
  out.push(comment(`${name}`));
  if (date) out.push(comment(date));
  out.push(comment(`post: ${POST_NAMES[P][1]}`));
  // Work offsets (fixtures): the whole program runs once at each, in order.
  const fx = (Array.isArray(fixtures) && fixtures.length ? fixtures : ['G54']).map(String);
  const many = fx.length > 1 || fx[0] !== 'G54';
  out.push(`${inch ? 'G20' : 'G21'} G90 G17${P === 'generic' ? ` G40 G49 G80 ${fx[0]}` : ''}`);
  let lastTool = null;
  for (const [fi, fixture] of fx.entries()) {
  if (many) { out.push(comment(`fixture ${fixture}`)); if (P !== 'generic' || fi > 0) out.push(fixture); modal.g = null; modal.x = modal.y = modal.z = modal.a = modal.f = null; }
  for (const op of ops) {
    const t = op.tool;
    out.push(comment(`${op.name}`));
    if (lastTool !== t.number) {
      if (lastTool !== null) out.push('M5');
      out.push(comment(`T${t.number} D${fmt(t.d, 3)} ${t.type}`));
      if (P === 'generic') out.push(`T${t.number} M6`, `G43 H${t.number}`);
      else if (lastTool !== null) out.push(`M0 ${P === 'printer' ? '; ' : '('}change to tool ${t.number}${P === 'printer' ? '' : ')'}`);
      lastTool = t.number;
      modal.g = null; modal.x = modal.y = modal.z = modal.f = null;
    }
    out.push(`M3 S${Math.round(t.rpm)}`);
    if (coolant && P !== 'printer') out.push('M8');
    for (const m of P === 'generic' ? op.moves : expandMoves(op.moves)) {
      if (m.k === 'cyc') {
        // G98 G81 / G83 X Y Z R (Q) F; the control starts from the current height (the initial plane).
        move(0, [m.p[0], m.p[1], m.init], 0);
        const words = [m.cycle === 'tap' ? 'G98 G84' : m.cycle === 'peck' && m.q > 0 ? 'G98 G83' : m.dwell > 0 ? 'G98 G82' : 'G98 G81', `X${coord('X', m.p[0], 0)}`, `Y${coord('Y', m.p[1], 1)}`, `Z${coord('Z', m.p[2], 2)}`, `R${coord('Z', m.r, 2)}`];
        if (m.cycle === 'peck' && m.q > 0) words.push(`Q${fmt(m.q * k, digits)}`);
        if (m.dwell > 0 && !(m.cycle === 'peck' && m.q > 0)) words.push(`P${fmt(m.dwell, 2)}`);
        words.push(`F${fmt(m.f * k, inch ? 2 : 1)}`);
        out.push(words.join(' '), 'G80');
        modal.g = null; modal.x = coord('X', m.p[0], 0); modal.y = coord('Y', m.p[1], 1); modal.z = coord('Z', m.init, 2); modal.f = null;
        continue;
      }
      if (m.k === 'dwell') { out.push(`G4 P${fmt(m.s, 2)}`); continue; }
      // Raw lines of a custom operation go out as they are; the position is unknown after them.
      if (m.k === 'raw') { out.push(...String(m.text ?? '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean)); modal.g = null; modal.x = modal.y = modal.z = modal.a = modal.f = null; continue; }
      // A probe move: straight down until the probe touches (G38.2); the height after it is unknown.
      if (m.k === 'probe') { out.push(`G38.2 Z${coord('Z', m.p[2], 2)} F${fmt((m.f ?? 100) * k, inch ? 2 : 1)}`); modal.g = null; modal.z = null; continue; }
      if (!m.p) continue;
      move(m.k === 'r' ? 0 : 1, m.p, m.f ?? t.feed);
    }
    if (coolant && P !== 'printer') out.push('M9');
  }
  }
  out.push('M5');
  if (P === 'generic') out.push('M30', '%');
  else if (P === 'hobby') out.push('M2', '%');
  else out.push('; end');
  return out.join('\n') + '\n';
}

/**
 * Cycle time of a program (seconds): feeds at their rate, rapids at `rapid` mm/min, a tool change of
 * `toolChange` s between different tools. ops: [{ tool, moves }].
 */
export function cycleTime(ops, { rapid = 5000, toolChange = 10 } = {}) {
  let cutting = 0; let rapidTime = 0; let changes = 0; let feedLength = 0; let rapidLength = 0; let last = null; let pos = null;
  const perOp = [];
  for (const op of ops) {
    let t = 0;
    if (last !== null && last !== op.tool.number) { changes++; t += toolChange; }
    last = op.tool.number;
    const s = pathStats(op.moves, rapid, pos);
    const moves = expandMoves(op.moves).filter((m) => m.p);
    if (moves.length) pos = moves.at(-1).p;
    const rt = (s.rapid / rapid) * 60;
    rapidTime += rt; cutting += s.time - rt; feedLength += s.feed; rapidLength += s.rapid; t += s.time;
    perOp.push(t);
  }
  return { total: cutting + rapidTime + changes * toolChange, cutting, rapid: rapidTime, changes, feedLength, rapidLength, perOp };
}

/** "1 h 02 min 03 s" style text of seconds. */
export function formatTime(s, ko = false) {
  const t = Math.round(s); const h = Math.floor(t / 3600); const m = Math.floor((t % 3600) / 60); const sec = t % 60;
  if (ko) return `${h ? `${h}시간 ` : ''}${h || m ? `${m}분 ` : ''}${sec}초`;
  return `${h ? `${h} h ` : ''}${h || m ? `${String(m).padStart(h ? 2 : 1, '0')} min ` : ''}${String(sec).padStart(h || m ? 2 : 1, '0')} s`;
}
