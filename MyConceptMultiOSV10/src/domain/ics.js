// iCalendar (.ics, RFC 5545): reading events into database rows and writing every dated item of
// the workspace as a calendar file that other calendar apps can import or subscribe to.

const unfold = (text) => String(text ?? '').replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '');
const unescapeText = (value) => String(value ?? '').replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
export const escapeText = (value) => String(value ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** "20261130" → "2026-11-30"; "20261130T093000Z" → local "2026-11-30T18:30" (UTC converted); floating times kept. */
export function icsToIso(value) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(String(value ?? '').trim());
  if (!m) return null;
  const [, y, mo, d, hh, mm, ss, z] = m;
  if (!hh) return `${y}-${mo}-${d}`;
  if (z) {
    const date = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(hh), Number(mm), Number(ss ?? 0)));
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
  return `${y}-${mo}-${d}T${hh}:${mm}`;
}

/** "2026-11-30" → "20261130"; "2026-11-30T09:30" → "20261130T093000" (floating local time). */
export function isoToIcs(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(String(value ?? ''));
  if (!m) return null;
  return m[4] ? `${m[1]}${m[2]}${m[3]}T${m[4]}${m[5]}00` : `${m[1]}${m[2]}${m[3]}`;
}

/** Events of a calendar file: [{ uid, title, start, end, description, location, url, allDay }]. */
export function parseIcs(text) {
  const lines = unfold(text).split('\n');
  const events = [];
  let event = null;
  for (const line of lines) {
    if (/^BEGIN:VEVENT/i.test(line)) { event = {}; continue; }
    if (/^END:VEVENT/i.test(line)) {
      if (event?.start) events.push(event);
      event = null;
      continue;
    }
    if (!event) continue;
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const [name] = line.slice(0, colon).split(';');
    const params = line.slice(0, colon).toUpperCase();
    const value = line.slice(colon + 1);
    switch (name.toUpperCase()) {
      case 'UID': event.uid = value.trim(); break;
      case 'SUMMARY': event.title = unescapeText(value); break;
      case 'DESCRIPTION': event.description = unescapeText(value); break;
      case 'LOCATION': event.location = unescapeText(value); break;
      case 'URL': event.url = value.trim(); break;
      case 'DTSTART': event.start = icsToIso(value); event.allDay = params.includes('VALUE=DATE') || !/T/.test(value); break;
      case 'DTEND': event.end = icsToIso(value); break;
      default: break;
    }
  }
  // An all-day DTEND is exclusive: the event ends the day before.
  for (const e of events) {
    if (e.allDay && e.end && e.end.length === 10) {
      const d = new Date(`${e.end}T00:00`);
      d.setDate(d.getDate() - 1);
      const pad = (n) => String(n).padStart(2, '0');
      const end = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      e.end = end > e.start ? end : null;
    }
    if (e.end === e.start) e.end = null;
  }
  return events;
}

const fold = (line) => {
  const out = [];
  let rest = line;
  while (rest.length > 74) { out.push(rest.slice(0, 74)); rest = ` ${rest.slice(74)}`; }
  out.push(rest);
  return out.join('\r\n');
};

/** A calendar file from events [{ uid, title, start, end, description, url }]. */
export function toIcs(events, { name = 'MyConcept', now = new Date() } = {}) {
  const stamp = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(now.getUTCDate()).padStart(2, '0')}T${String(now.getUTCHours()).padStart(2, '0')}${String(now.getUTCMinutes()).padStart(2, '0')}00Z`;
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//SHKWON//MyConcept//EN', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${escapeText(name)}`];
  for (const e of events) {
    const start = isoToIcs(e.start);
    if (!start) continue;
    const allDay = start.length === 8;
    let end = e.end ? isoToIcs(e.end) : null;
    if (allDay) {
      // DTEND of an all-day event is the next day (exclusive).
      const last = new Date(`${(e.end ?? e.start).slice(0, 10)}T00:00`);
      last.setDate(last.getDate() + 1);
      end = `${last.getFullYear()}${String(last.getMonth() + 1).padStart(2, '0')}${String(last.getDate()).padStart(2, '0')}`;
    }
    lines.push('BEGIN:VEVENT', `UID:${e.uid}`, `DTSTAMP:${stamp}`, allDay ? `DTSTART;VALUE=DATE:${start}` : `DTSTART:${start}`);
    if (end) lines.push(allDay ? `DTEND;VALUE=DATE:${end}` : `DTEND:${end}`);
    lines.push(`SUMMARY:${escapeText(e.title || '')}`);
    if (e.description) lines.push(`DESCRIPTION:${escapeText(e.description)}`);
    if (e.url) lines.push(`URL:${e.url}`);
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}
