// Dates, sizes, names and colours as the screens write them.
import { getLanguage, L } from './i18n.js';

const locale = () => (getLanguage() === 'en' ? 'en-US' : 'ko-KR');
export const DAY = 86400000;
export const startOfDay = (value = new Date()) => { const d = new Date(value); d.setHours(0, 0, 0, 0); return d; };
export const addDays = (value, n) => { const d = new Date(value); d.setDate(d.getDate() + n); return d; };
export const sameDay = (a, b) => startOfDay(a).getTime() === startOfDay(b).getTime();
const two = (n) => String(n).padStart(2, '0');
/** "2026-12-23" and "2026-12-23T09:30" in local time (the engine's wall-clock form). */
export const dayText = (value) => { const d = new Date(value); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
export const wallText = (value) => { const d = new Date(value); return `${dayText(d)}T${two(d.getHours())}:${two(d.getMinutes())}`; };
export const fromDay = (text) => new Date(`${String(text).slice(0, 10)}T00:00`);
export const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

const cache = new Map();
export function dateText(value, options) {
  const key = locale() + JSON.stringify(options);
  if (!cache.has(key)) cache.set(key, new Intl.DateTimeFormat(locale(), options));
  return cache.get(key).format(new Date(value));
}
export const timeText = (value) => dateText(value, { hour: 'numeric', minute: '2-digit' });
export const longDate = (value) => dateText(value, { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
export const shortDate = (value) => dateText(value, { year: 'numeric', month: 'short', day: 'numeric' });
export const fullTime = (value) => dateText(value, { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short', hour: 'numeric', minute: '2-digit' });

/** The date in a list: the time today, the weekday this week, then the day. */
export function listDate(value) {
  const d = new Date(value);
  const days = Math.round((startOfDay() - startOfDay(d)) / DAY);
  if (days === 0) return timeText(d);
  if (days > 0 && days < 7) return dateText(d, { weekday: 'short', month: 'numeric', day: 'numeric' });
  return d.getFullYear() === new Date().getFullYear() ? dateText(d, { month: 'numeric', day: 'numeric' }) : dateText(d, { year: '2-digit', month: 'numeric', day: 'numeric' });
}

/** The heading a list row belongs under. */
export function dateGroup(value) {
  const days = Math.round((startOfDay() - startOfDay(value)) / DAY);
  if (days < 0) return L('앞으로', 'Upcoming');
  if (days === 0) return L('오늘', 'Today');
  if (days === 1) return L('어제', 'Yesterday');
  if (days < 7) return dateText(value, { weekday: 'long' });
  if (days < 14) return L('지난주', 'Last week');
  if (days < 31) return L('이번 달 안', 'This month');
  return dateText(value, { year: 'numeric', month: 'long' });
}

/** "10:00 – 11:30", "12월 24일 (하루 종일)" … for an event's occurrence. */
export function whenText(o, { day = true } = {}) {
  const start = new Date(o.startMs);
  const end = new Date(o.endMs);
  const date = (v) => dateText(v, { month: 'long', day: 'numeric', weekday: 'short' });
  if (o.allDay) {
    // All-day times are the day itself, whatever the zone.
    const a = fromDay(o.start); const b = addDays(fromDay(o.end || o.start), o.end ? -1 : 0);
    return b > a ? `${date(a)} – ${date(b)}` : `${date(a)} ${L('하루 종일', 'all day')}`;
  }
  if (sameDay(start, end)) return `${day ? `${date(start)} ` : ''}${timeText(start)} – ${timeText(end)}`;
  return `${date(start)} ${timeText(start)} – ${date(end)} ${timeText(end)}`;
}

export function sizeText(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}
export const count = (n) => Number(n || 0).toLocaleString(locale());

export const person = (a) => (typeof a === 'string' ? a : a?.name || a?.email || '');
export const personFull = (a) => (a?.name && a.name !== a.email ? `${a.name} <${a.email}>` : a?.email ?? '');
export const people = (list) => (list ?? []).map(person).join(', ');

/** "Kim <a@b.c>, d@e.f; …" typed or pasted → [{ name, email }]. */
export function parsePeople(text) {
  const out = [];
  for (const part of String(text ?? '').match(/(?:"[^"]*"|<[^>]*>|[^,;\n])+/g) ?? []) {
    const m = /^\s*(.*?)\s*<\s*([^<>\s]+)\s*>\s*$/.exec(part);
    const email = (m ? m[2] : part).trim();
    if (email) out.push({ name: m ? m[1].replace(/^"|"$/g, '').trim() : '', email });
  }
  return out;
}
export const validEmail = (text) => /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(text) || /^[^\s@]+@localhost$/.test(text) || String(text).startsWith('group:');

export const PALETTE = ['#2563eb', '#0891b2', '#0d9488', '#16a34a', '#65a30d', '#ca8a04', '#ea580c', '#dc2626', '#db2777', '#9333ea', '#4f46e5', '#57534e'];
const hash = (text) => { let h = 5; for (const c of String(text)) h = (h * 33 + c.codePointAt(0)) >>> 0; return h; };
export const colorOf = (text) => PALETTE[hash(String(text).toLowerCase()) % PALETTE.length];
/** The letters in a round badge: a Korean name's given name, else initials. */
export function initials(name) {
  // Pictures and signs before a name are left out; a letter is taken whole, however it is stored.
  const text = String(name || '?').replace(/["'<>()[\]]/g, '').replace(/^[^\p{L}\p{N}]+/u, '').trim();
  if (/^[가-힣]{3,4}$/.test(text)) return text.slice(-2);
  if (/^[가-힣]/.test(text)) return text.slice(0, 2);
  const words = text.split(/[\s._-]+/).filter(Boolean);
  return (([...(words[0] ?? '')][0] ?? '?') + (words.length > 1 ? [...words[words.length - 1]][0] : '')).toUpperCase();
}
/** Black or white, whichever reads better on `color`. */
export function inkOn(color) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(color ?? '');
  if (!m) return '#fff';
  const [r, g, b] = m.slice(1).map((v) => parseInt(v, 16));
  return r * 0.299 + g * 0.587 + b * 0.114 > 160 ? '#1b1f24' : '#fff';
}

const CATEGORY_NAMES = { red: ['빨강', 'Red'], orange: ['주황', 'Orange'], yellow: ['노랑', 'Yellow'], green: ['초록', 'Green'], blue: ['파랑', 'Blue'], purple: ['보라', 'Purple'] };
export const categoryName = (c) => c?.name || (CATEGORY_NAMES[c?.preset] ? L(...CATEGORY_NAMES[c.preset]) : '');
/** A built-in calendar, address book or task list has no name of its own until it is given one. */
export const collectionName = (c) => c?.name || { calendar: L('일정', 'Calendar'), book: L('연락처', 'Contacts'), tasklist: L('할 일', 'Tasks') }[c?.kind] || L('이름 없음', 'Unnamed');

export const ROLE_ORDER = ['inbox', 'drafts', 'sent', 'outbox', 'archive', 'junk', 'trash'];
const ROLES = { inbox: ['받은 편지함', 'Inbox', 'inbox'], sent: ['보낸 편지함', 'Sent', 'sentBox'], drafts: ['임시 보관함', 'Drafts', 'drafts'], trash: ['휴지통', 'Trash', 'trash'], junk: ['정크 메일', 'Junk', 'junk'], archive: ['보관함', 'Archive', 'archive'], outbox: ['보낼 편지함', 'Outbox', 'outbox'] };
export const roleName = (role) => (ROLES[role] ? L(ROLES[role][0], ROLES[role][1]) : '');
export const folderName = (f) => roleName(f.role) || f.name;
export const folderIcon = (f) => ROLES[f.role]?.[2] ?? 'folder';
const VIEWS = { all: ['모든 메일', 'All mail', 'mail'], inbox: ['모든 받은 편지함', 'All inboxes', 'inbox'], unread: ['읽지 않음', 'Unread', 'mailUnread'], flagged: ['플래그', 'Flagged', 'flag'], snoozed: ['다시 알림', 'Snoozed', 'snooze'], pinned: ['고정', 'Pinned', 'pin'] };
export const viewName = (view) => (VIEWS[view] ? L(VIEWS[view][0], VIEWS[view][1]) : roleName(view));
export const viewIcon = (view) => VIEWS[view]?.[2] ?? ROLES[view]?.[2] ?? 'mail';

/** The icon of an attached file. */
export function attachmentIcon(name, mime = '') {
  const ext = /\.([^.]+)$/.exec(name ?? '')?.[1]?.toLowerCase() ?? '';
  if (/^image\//.test(mime) || /^(png|jpe?g|gif|bmp|webp|svg|avif|heic)$/.test(ext)) return 'picture';
  if (ext === 'pdf') return 'pdfFile';
  if (/^(docx?|odt|rtf|hwpx?)$/.test(ext)) return 'wordFile';
  if (/^(xlsx?|ods|csv)$/.test(ext)) return 'sheetFile';
  if (/^(pptx?|odp)$/.test(ext)) return 'slideFile';
  if (/^(html?)$/.test(ext)) return 'htmlFile';
  if (ext === 'eml' || mime === 'message/rfc822') return 'mail';
  if (ext === 'ics' || mime === 'text/calendar') return 'today';
  if (ext === 'vcf') return 'contactCard';
  if (/^(txt|md|log|json|xml)$/.test(ext)) return 'textFile';
  return 'file';
}

/** A repeat rule in words. */
export function repeatText(rrule) {
  if (!rrule) return L('반복 안 함', 'Does not repeat');
  const r = parseRule(rrule);
  const n = r.interval;
  const names = { DAILY: [L('매일', 'Every day'), L(`${n}일마다`, `Every ${n} days`)], WEEKLY: [L('매주', 'Every week'), L(`${n}주마다`, `Every ${n} weeks`)], MONTHLY: [L('매월', 'Every month'), L(`${n}개월마다`, `Every ${n} months`)], YEARLY: [L('매년', 'Every year'), L(`${n}년마다`, `Every ${n} years`)] }[r.freq];
  if (!names) return L('사용자 지정 반복', 'Custom repeat');
  let text = names[n > 1 ? 1 : 0];
  if (r.freq === 'WEEKLY' && r.days.length) text += ` ${r.days.map((d) => weekdayName(DAYS.indexOf(d))).join('·')}`;
  if (r.count) text += L(`, ${r.count}번`, `, ${r.count} times`);
  else if (r.until) text += L(`, ${shortDate(fromDay(r.until))}까지`, `, until ${shortDate(fromDay(r.until))}`);
  return text;
}
export const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
/** Sunday is 0. */
export const weekdayName = (i, style = 'short') => dateText(new Date(2023, 0, 1 + i), { weekday: style });
export function parseRule(rrule) {
  const p = Object.fromEntries(String(rrule ?? '').split(';').map((x) => x.split('=')).filter((x) => x.length === 2));
  const until = /^(\d{4})(\d{2})(\d{2})/.exec(p.UNTIL ?? '');
  return { freq: p.FREQ ?? '', interval: Number(p.INTERVAL) || 1, days: (p.BYDAY ?? '').split(',').filter((d) => DAYS.includes(d)), byday: p.BYDAY ?? '', monthday: p.BYMONTHDAY ?? '', count: Number(p.COUNT) || 0, until: until ? `${until[1]}-${until[2]}-${until[3]}` : '' };
}
export const reminderText = (minutes) => (minutes < 0 ? L('알림 없음', 'No reminder') : minutes === 0 ? L('시작할 때', 'At the start') : minutes < 60 ? L(`${minutes}분 전`, `${minutes} minutes before`) : minutes < 1440 ? L(`${minutes / 60}시간 전`, `${minutes / 60} hour(s) before`) : minutes < 10080 ? L(`${minutes / 1440}일 전`, `${minutes / 1440} day(s) before`) : L(`${minutes / 10080}주 전`, `${minutes / 10080} week(s) before`));
export const REMINDERS = [-1, 0, 5, 10, 15, 30, 60, 120, 1440, 2880, 10080];
export const SHOW_AS = () => [['busy', L('바쁨', 'Busy')], ['free', L('한가함', 'Free')], ['tentative', L('미정', 'Tentative')], ['oof', L('부재중', 'Out of office')]];

/** Plain text from a piece of HTML. */
export function htmlText(html) {
  const doc = new DOMParser().parseFromString(String(html ?? '').replace(/<(br|\/p|\/div|\/li|\/tr|\/h\d)[^>]*>/gi, '\n$&'), 'text/html');
  doc.querySelectorAll('style, script').forEach((el) => el.remove());
  return (doc.body.textContent ?? '').replace(/\u00a0/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
