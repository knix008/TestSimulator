// A series going on from its first values: numbers by their step, dates, days of the week and months,
// the reader's own lists, words with a number in them ("3반", "Room 12"); anything else is repeated.
import { numberIn, formatNumber } from './tableformula.js';

const LISTS = [
  '일,월,화,수,목,금,토', '일요일,월요일,화요일,수요일,목요일,금요일,토요일',
  'Sun,Mon,Tue,Wed,Thu,Fri,Sat', 'Sunday,Monday,Tuesday,Wednesday,Thursday,Friday,Saturday',
  'Jan,Feb,Mar,Apr,May,Jun,Jul,Aug,Sep,Oct,Nov,Dec', 'January,February,March,April,May,June,July,August,September,October,November,December',
  '갑,을,병,정,무,기,경,신,임,계', '자,축,인,묘,진,사,오,미,신,유,술,해', '가,나,다,라,마,바,사,아,자,차,카,타,파,하',
  '1사분기,2사분기,3사분기,4사분기', 'Q1,Q2,Q3,Q4', 'i,ii,iii,iv,v,vi,vii,viii,ix,x', 'I,II,III,IV,V,VI,VII,VIII,IX,X',
].map((l) => l.split(','));
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

const DATES = [
  [/^(\d{4})([-./])(\d{1,2})\2(\d{1,2})(\.?)$/, (m) => ({ y: +m[1], m: +m[3], d: +m[4], write: (y, mo, d) => `${y}${m[2]}${pad(mo, m[3])}${m[2]}${pad(d, m[4])}${m[5]}` })],
  [/^(\d{4})년 ?(\d{1,2})월 ?(\d{1,2})일$/, (m, text) => ({ y: +m[1], m: +m[2], d: +m[3], write: (y, mo, d) => (text.includes(' ') ? `${y}년 ${mo}월 ${d}일` : `${y}년${mo}월${d}일`) })],
  [/^(\d{1,2})월 ?(\d{1,2})일$/, (m, text) => ({ y: new Date().getFullYear(), m: +m[1], d: +m[2], write: (y, mo, d) => (text.includes(' ') ? `${mo}월 ${d}일` : `${mo}월${d}일`) })],
];
const pad = (v, like) => (like.length > 1 && like.startsWith('0') || like.length > 1 ? String(v).padStart(2, '0') : String(v));
function dateOf(text) {
  for (const [re, make] of DATES) {
    const m = re.exec(text);
    if (!m) continue;
    const d = make(m, text);
    const t = Date.UTC(d.y, d.m - 1, d.d);
    const back = new Date(t);
    if (back.getUTCMonth() === d.m - 1 && back.getUTCDate() === d.d) return { ...d, day: t / 864e5 };
  }
  return null;
}

/** The next `count` values after `seeds` (texts). lists: the reader's own ones. */
export function continueSeries(seeds, count, lists = []) {
  const given = seeds.map((s) => String(s).trim());
  const last = given[given.length - 1];
  const at = (f) => Array.from({ length: count }, (_, i) => f(i + 1));
  if (!given.length) return at(() => '');

  // Dates: by days, or by months / years when the seeds are on the same day of the month.
  const dates = given.map(dateOf);
  if (dates.every(Boolean)) {
    const b = dates[dates.length - 1];
    const a = dates[dates.length - 2] ?? null;
    const months = a ? (b.y - a.y) * 12 + b.m - a.m : 0;
    if (a && a.d === b.d && months) {
      return at((i) => {
        const n = b.y * 12 + b.m - 1 + months * i;
        const [y, m] = [Math.floor(n / 12), (n % 12) + 1];
        return b.write(y, m, Math.min(b.d, new Date(Date.UTC(y, m, 0)).getUTCDate()));
      });
    }
    const step = a ? b.day - a.day : 1;
    return at((i) => { const d = new Date((b.day + step * i) * 864e5); return b.write(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()); });
  }

  // Numbers: a steady step (the mean of the steps given); one alone goes up by 1.
  const numbers = given.map(numberIn);
  if (numbers.every((v) => v !== null)) {
    const step = numbers.length > 1 ? (numbers[numbers.length - 1] - numbers[0]) / (numbers.length - 1) : last.endsWith('%') ? 0.01 : 1;
    const decimals = Math.max(...given.map((g) => (/\.(\d+)/.exec(g)?.[1] ?? '').length), (String(Number(step.toPrecision(10))).split('.')[1] ?? '').length - (last.endsWith('%') ? 2 : 0), 0);
    const [before, , after] = /^([^\d.]*)([\d.,]+)(.*)$/.exec(last.replace(/^[-−+]/, '')) ? /^([^\d.]*)([\d.,]+)(.*)$/.exec(last.replace(/^[-−+]/, '')).slice(1) : ['', '', ''];
    const format = `${before}${last.includes(',') ? '#,##0' : '0'.repeat(/^0\d/.test(last) ? last.length : 1)}${decimals > 0 ? `.${'0'.repeat(decimals)}` : ''}${after}`;
    return at((i) => formatNumber(numbers[numbers.length - 1] + step * i, format));
  }

  // A list that holds every seed in steady steps.
  for (const list of [...lists, ...LISTS]) {
    const places = given.map((g) => list.findIndex((v) => same(v, g)));
    if (places.some((p) => p < 0)) continue;
    const n = list.length;
    const step = places.length > 1 ? (places[places.length - 1] - places[places.length - 2] + n) % n || n : 1;
    return at((i) => list[(places[places.length - 1] + step * i) % n]);
  }

  // Words with a number in them: the last number goes on.
  const parts = given.map((g) => /^(.*?)(\d+)(\D*)$/.exec(g));
  if (parts.every((p) => p && p[1] === parts[0][1] && p[3] === parts[0][3])) {
    const values = parts.map((p) => Number(p[2]));
    const step = values.length > 1 ? values[values.length - 1] - values[values.length - 2] : 1;
    const width = /^0\d/.test(parts[0][2]) ? parts[0][2].length : 0;
    return at((i) => `${parts[0][1]}${String(Math.max(0, values[values.length - 1] + step * i)).padStart(width, '0')}${parts[0][3]}`);
  }
  return at((i) => given[(i - 1) % given.length]);
}
