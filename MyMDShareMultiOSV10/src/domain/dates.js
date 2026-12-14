// Dates for daily notes, templates and unique notes: format strings with the usual tokens
// (YYYY MM DD ddd dddd MMM MMMM HH hh mm ss A Q w … and [literal text]) in Korean or English.

const NAMES = {
  en: { months: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'], days: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], am: 'AM', pm: 'PM' },
  ko: { months: ['1월', '2월', '3월', '4월', '5월', '6월', '7월', '8월', '9월', '10월', '11월', '12월'], days: ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'], am: '오전', pm: '오후' },
};
const pad = (n, w = 2) => String(n).padStart(w, '0');

/** ISO week number and week year. */
export function isoWeek(date) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return { week: Math.ceil(((d - yearStart) / 86400000 + 1) / 7), year: d.getUTCFullYear() };
}

export function formatDate(date, format = 'YYYY-MM-DD', language = 'en') {
  const d = date instanceof Date ? date : new Date(date);
  const n = NAMES[language] ?? NAMES.en;
  const tokens = {
    YYYY: () => String(d.getFullYear()), YY: () => pad(d.getFullYear() % 100), Q: () => String(Math.floor(d.getMonth() / 3) + 1),
    MMMM: () => n.months[d.getMonth()], MMM: () => (language === 'ko' ? n.months[d.getMonth()] : n.months[d.getMonth()].slice(0, 3)), MM: () => pad(d.getMonth() + 1), M: () => String(d.getMonth() + 1),
    DDDD: () => pad(Math.floor((d - new Date(d.getFullYear(), 0, 0)) / 86400000), 3), DD: () => pad(d.getDate()), D: () => String(d.getDate()), Do: () => `${d.getDate()}${language === 'ko' ? '일' : ordinal(d.getDate())}`,
    dddd: () => n.days[d.getDay()], ddd: () => (language === 'ko' ? n.days[d.getDay()].slice(0, 1) : n.days[d.getDay()].slice(0, 3)), dd: () => n.days[d.getDay()].slice(0, 2), d: () => String(d.getDay()), E: () => String(d.getDay() || 7),
    HH: () => pad(d.getHours()), H: () => String(d.getHours()), hh: () => pad(d.getHours() % 12 || 12), h: () => String(d.getHours() % 12 || 12),
    mm: () => pad(d.getMinutes()), m: () => String(d.getMinutes()), ss: () => pad(d.getSeconds()), s: () => String(d.getSeconds()), SSS: () => pad(d.getMilliseconds(), 3),
    A: () => (d.getHours() < 12 ? n.am : n.pm), a: () => (d.getHours() < 12 ? n.am : n.pm).toLowerCase(),
    ww: () => pad(isoWeek(d).week), w: () => String(isoWeek(d).week), WW: () => pad(isoWeek(d).week), W: () => String(isoWeek(d).week), GGGG: () => String(isoWeek(d).year), gggg: () => String(isoWeek(d).year),
    X: () => String(Math.floor(d.getTime() / 1000)), x: () => String(d.getTime()),
  };
  const re = /\[([^\]]*)\]|YYYY|YY|Q|MMMM|MMM|MM|M|DDDD|Do|DD|D|dddd|ddd|dd|d|E|HH|H|hh|h|mm|m|ss|s|SSS|A|a|ww|w|WW|W|GGGG|gggg|X|x/g;
  return String(format).replace(re, (match, literal) => (literal !== undefined ? literal : tokens[match]()));
}

const ordinal = (n) => (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');

/** Reads a date back from a name written with `format` (daily note names); null when it does not fit. */
export function parseDate(text, format = 'YYYY-MM-DD') {
  const parts = [];
  const re = /\[([^\]]*)\]|YYYY|MM|M|DD|D|HH|mm|[^[\]YMDHm]+|./g;
  let pattern = '';
  let m;
  while ((m = re.exec(format))) {
    const tok = m[0];
    if (m[1] !== undefined) pattern += m[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    else if (tok === 'YYYY') { pattern += '(\\d{4})'; parts.push('Y'); }
    else if (tok === 'MM' || tok === 'DD' || tok === 'HH' || tok === 'mm') { pattern += '(\\d{2})'; parts.push(tok[0]); }
    else if (tok === 'M' || tok === 'D') { pattern += '(\\d{1,2})'; parts.push(tok); }
    else pattern += tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  const hit = new RegExp(`^${pattern}$`).exec(String(text));
  if (!hit) return null;
  const v = { Y: 1970, M: 1, D: 1, H: 0, m: 0 };
  parts.forEach((p, k) => { v[p] = Number(hit[k + 1]); });
  const date = new Date(v.Y, v.M - 1, v.D, v.H, v.m);
  return date.getMonth() === v.M - 1 ? date : null;
}

/**
 * Template text with its variables filled: {{title}}, {{date}}, {{time}}, {{date:FORMAT}},
 * {{time:FORMAT}}, {{yesterday}}, {{tomorrow}}.
 */
export function applyTemplate(template, { title = '', date = new Date(), dateFormat = 'YYYY-MM-DD', timeFormat = 'HH:mm', language = 'en' } = {}) {
  const day = 86400000;
  return String(template).replace(/\{\{\s*(\w+)(?::([^}]*))?\s*\}\}/g, (whole, name, format) => {
    switch (name.toLowerCase()) {
      case 'title': return title;
      case 'date': return formatDate(date, format?.trim() || dateFormat, language);
      case 'time': return formatDate(date, format?.trim() || timeFormat, language);
      case 'yesterday': return formatDate(new Date(date.getTime() - day), format?.trim() || dateFormat, language);
      case 'tomorrow': return formatDate(new Date(date.getTime() + day), format?.trim() || dateFormat, language);
      default: return whole;
    }
  });
}

/** Moves a date by whole days (daily note: previous / next). */
export const addDays = (date, days) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
