// Clock time at a place. The land's own zone counts, not that of the computer.
const formats = new Map();
function parts(zone, t) {
  let f = formats.get(zone);
  if (!f) { f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', era: 'short' }); formats.set(zone, f); }
  return Object.fromEntries(f.formatToParts(t).map((p) => [p.type, Number(p.value)]));
}
/** Minutes ahead of UTC at a moment. */
export function offset(zone, t) {
  const p = parts(zone, t);
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(t / 1000) * 1000) / 60000);
}
/** A date ('2027-01-01') and minutes after midnight on the clock there → UTC ms. */
export function moment(zone, date, minutes = 0) {
  const [y, m, d] = date.split('-').map(Number);
  const wall = Date.UTC(y, m - 1, d) + minutes * 60000;
  // Around a change of the clock the first guess may be an hour off.
  let t = wall - offset(zone, wall) * 60000;
  t = wall - offset(zone, t) * 60000;
  return t;
}
/** Midnight to midnight there: where the day begins and how long it is (23 or 25 h when clocks change). */
export function day(zone, date) { const from = moment(zone, date); return { from, long: moment(zone, shift(date, 1)) - from }; }
export function shift(date, days) { const [y, m, d] = date.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10); }
/** '05:11' of a moment there. */
export function clock(zone, t) { if (t === null || t === undefined) return '–'; const p = parts(zone, Math.round(t / 60000) * 60000); return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`; }
export const minutesOf = (zone, t) => { const p = parts(zone, t); return p.hour * 60 + p.minute + p.second / 60; };
export const hhmm = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(Math.floor(m % 60)).padStart(2, '0')}`;
export const today = (zone) => { const p = parts(zone, Date.now()); return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`; };
export const nameOfZone = (zone, t) => { const o = offset(zone, t); return `${zone} (UTC${o < 0 ? '−' : '+'}${Math.floor(Math.abs(o) / 60)}${o % 60 ? `:${String(Math.abs(o) % 60).padStart(2, '0')}` : ''})`; };
export const zones = () => Intl.supportedValuesOf?.('timeZone') ?? ['UTC', 'Asia/Seoul'];
