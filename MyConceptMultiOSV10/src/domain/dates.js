// Dates in the workspace are local calendar dates "YYYY-MM-DD" or date-times "YYYY-MM-DDTHH:mm"
// (no time zone: what the user typed is what they see). Times of edits are milliseconds since 1970.

const pad = (n, width = 2) => String(n).padStart(width, '0');

export function isoDate(date) {
  const d = date instanceof Date ? date : new Date(date);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function isoDateTime(date) {
  const d = date instanceof Date ? date : new Date(date);
  return `${isoDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const today = () => isoDate(new Date());

/** A Date for "YYYY-MM-DD" or "YYYY-MM-DDTHH:mm" (local time), null when it is not one. */
export function parseDate(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'number') return new Date(value);
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(String(value ?? '').trim());
  if (!match) return null;
  const [, y, m, d, hh = '0', mm = '0', ss = '0'] = match;
  const date = new Date(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss));
  return Number.isNaN(date.getTime()) ? null : date;
}

export const hasTime = (value) => /T\d{1,2}:\d{2}/.test(String(value ?? ''));

/** Loose parsing of what users type into a date cell: 2026-11-30, 2026.11.30, 11/30/2026, 30.11.2026, today, tomorrow, 오늘, 내일. */
export function parseLooseDate(text, base = new Date()) {
  const value = String(text ?? '').trim().toLowerCase();
  if (!value) return null;
  const words = { today: 0, '오늘': 0, tomorrow: 1, '내일': 1, yesterday: -1, '어제': -1, '모레': 2 };
  if (value in words) return isoDate(addDays(base, words[value]));
  let match = /^(\d{4})[-./년\s]+(\d{1,2})[-./월\s]+(\d{1,2})일?(?:[T\s]+(\d{1,2}):(\d{2}))?$/.exec(value);
  if (match) {
    const [, y, m, d, hh, mm] = match;
    const date = `${y}-${pad(m)}-${pad(d)}`;
    return parseDate(date) ? (hh ? `${date}T${pad(hh)}:${mm}` : date) : null;
  }
  match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  if (match) return `${match[3]}-${pad(match[1])}-${pad(match[2])}`;
  match = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(value);
  if (match) return `${match[3]}-${pad(match[2])}-${pad(match[1])}`;
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : isoDate(parsed);
}

export function addDays(date, days) {
  const d = new Date(date instanceof Date ? date.getTime() : parseDate(date)?.getTime() ?? Date.now());
  d.setDate(d.getDate() + days);
  return d;
}

export function addMonths(date, months) {
  const d = new Date(date instanceof Date ? date.getTime() : parseDate(date)?.getTime() ?? Date.now());
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  d.setDate(Math.min(day, daysInMonth(d.getFullYear(), d.getMonth())));
  return d;
}

export const daysInMonth = (year, month) => new Date(year, month + 1, 0).getDate();

/** Whole days from a to b (b later: positive). */
export function daysBetween(a, b) {
  const x = parseDate(a);
  const y = parseDate(b);
  if (!x || !y) return null;
  const ux = Date.UTC(x.getFullYear(), x.getMonth(), x.getDate());
  const uy = Date.UTC(y.getFullYear(), y.getMonth(), y.getDate());
  return Math.round((uy - ux) / 86400000);
}

/** The 6 × 7 days a month calendar shows (weeks start on Sunday, or Monday with weekStart 1). */
export function monthGrid(year, month, weekStart = 0) {
  const first = new Date(year, month, 1);
  const offset = (first.getDay() - weekStart + 7) % 7;
  const start = new Date(year, month, 1 - offset);
  return Array.from({ length: 42 }, (_, i) => {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    return { date: isoDate(d), day: d.getDate(), inMonth: d.getMonth() === month, weekday: d.getDay() };
  });
}

/** The Monday-or-Sunday start of the week of `date`. */
export function weekStartOf(date, weekStart = 0) {
  const d = parseDate(date) ?? new Date();
  const offset = (d.getDay() - weekStart + 7) % 7;
  return isoDate(addDays(d, -offset));
}

const KO_WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const EN_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const weekdayNames = (language) => (language === 'ko' ? KO_WEEKDAYS : EN_WEEKDAYS);
export const monthName = (month, language) => (language === 'ko' ? `${month + 1}월` : EN_MONTHS[month]);
export const monthTitle = (year, month, language) => (language === 'ko' ? `${year}년 ${month + 1}월` : `${EN_MONTHS[month]} ${year}`);

/**
 * A date as text. `style`: 'full' (2026년 11월 30일 / November 30, 2026), 'short' (2026/11/30 / 11/30/2026),
 * 'iso' (2026-11-30), 'relative' (오늘, 내일, 어제 … then full), 'monthDay' (11월 30일 / Nov 30).
 */
export function formatDate(value, { language = 'ko', style = 'full', time = true } = {}) {
  const date = parseDate(value);
  if (!date) return '';
  const y = date.getFullYear();
  const m = date.getMonth();
  const d = date.getDate();
  const clock = time && (typeof value === 'number' || hasTime(value)) ? ` ${formatTime(date, language)}` : '';
  if (style === 'relative') {
    const diff = daysBetween(isoDate(new Date()), isoDate(date));
    const words = language === 'ko' ? { 0: '오늘', 1: '내일', '-1': '어제' } : { 0: 'Today', 1: 'Tomorrow', '-1': 'Yesterday' };
    if (words[diff] != null) return `${words[diff]}${clock}`;
    style = 'full';
  }
  if (style === 'iso') return `${y}-${pad(m + 1)}-${pad(d)}${clock}`;
  if (style === 'short') return language === 'ko' ? `${y}/${pad(m + 1)}/${pad(d)}${clock}` : `${pad(m + 1)}/${pad(d)}/${y}${clock}`;
  if (style === 'monthDay') return language === 'ko' ? `${m + 1}월 ${d}일` : `${EN_MONTHS[m].slice(0, 3)} ${d}`;
  return language === 'ko' ? `${y}년 ${m + 1}월 ${d}일${clock}` : `${EN_MONTHS[m]} ${d}, ${y}${clock}`;
}

export function formatTime(date, language = 'ko') {
  const h = date.getHours();
  const m = pad(date.getMinutes());
  if (language === 'ko') return `${h < 12 ? '오전' : '오후'} ${h % 12 === 0 ? 12 : h % 12}:${m}`;
  return `${h % 12 === 0 ? 12 : h % 12}:${m} ${h < 12 ? 'AM' : 'PM'}`;
}

/** "3분 전" / "3 minutes ago" for edit times. */
export function timeAgo(ms, language = 'ko', nowMs = Date.now()) {
  const seconds = Math.max(0, Math.round((nowMs - ms) / 1000));
  const ko = language === 'ko';
  if (seconds < 45) return ko ? '방금' : 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return ko ? `${minutes}분 전` : `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return ko ? `${hours}시간 전` : `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return ko ? `${days}일 전` : `${days} day${days === 1 ? '' : 's'} ago`;
  return formatDate(ms, { language, style: 'full', time: false });
}

/** A date range as text ("2026년 11월 1일 → 2026년 11월 30일"). */
export function formatRange(range, options = {}) {
  if (!range?.start) return '';
  const start = formatDate(range.start, options);
  return range.end ? `${start} → ${formatDate(range.end, options)}` : start;
}
