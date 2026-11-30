// The workspace calendar: every dated thing — date properties of every database row, date
// mentions in pages, reminders — as events, rescheduling them, and ICS import / export.
import { walk, findBlock } from './blocks.js';
import { addDays, daysBetween, isoDate, parseDate } from './dates.js';
import { plainText } from './richtext.js';
import { parseIcs, toIcs } from './ics.js';
import { createProperty } from './database.js';

/** [{ id, kind: 'prop'|'mention', title, start, end, pageId, blockId, dbId, propId, remind }] */
export function collectEvents(ws, { untitled = 'Untitled' } = {}) {
  const events = [];
  for (const db of ws.databases()) {
    const dateProps = Object.values(db.database.properties).filter((p) => p.type === 'date');
    if (!dateProps.length) continue;
    for (const row of ws.rows(db.id)) {
      for (const prop of dateProps) {
        const value = row.props?.[prop.id];
        if (!value?.start) continue;
        events.push({ id: `p:${row.id}:${prop.id}`, kind: 'prop', title: row.title || untitled, icon: row.icon, start: value.start, end: value.end ?? null, remind: value.remind ?? null, pageId: row.id, dbId: db.id, dbTitle: db.title || untitled, propId: prop.id, propName: prop.name });
      }
    }
  }
  for (const page of Object.values(ws.pages)) {
    if (ws.isDeleted(page.id) || page.parent?.type === 'database') continue;
    walk(page.blocks, (block) => {
      for (const m of String(block.text ?? '').matchAll(/<span class="mention" data-date="([^"]+)"([^>]*)>/g)) {
        const date = m[1];
        if (!/^\d{4}-\d{2}-\d{2}/.test(date)) continue;
        const remind = /data-remind="([^"]+)"/.exec(m[2])?.[1] ?? null;
        const text = plainText(block.text).trim();
        events.push({ id: `m:${page.id}:${block.id}:${date}`, kind: 'mention', title: text || ws.title(page.id, untitled), start: date, end: null, remind, pageId: page.id, blockId: block.id, pageTitle: ws.title(page.id, untitled) });
      }
    });
  }
  return events.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
}

/** Events that touch a day ("YYYY-MM-DD"). */
export function eventsOn(events, day) {
  return events.filter((e) => e.start.slice(0, 10) <= day && (e.end ?? e.start).slice(0, 10) >= day);
}

const shift = (value, days) => {
  if (!value) return value;
  const d = parseDate(value);
  const moved = addDays(d, days);
  return /T\d/.test(value) ? `${isoDate(moved)}T${value.slice(11, 16)}` : isoDate(moved);
};

const minutesOf = (value) => (/T(\d{2}):(\d{2})/.test(value) ? Number(value.slice(11, 13)) * 60 + Number(value.slice(14, 16)) : null);
const atMinutes = (value, minutes) => `${value.slice(0, 10)}T${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** Moves an event so it starts on `day` (its length kept); with `time` ("HH:MM") it also starts at that time. */
export function rescheduleEvent(ws, event, day, time = null) {
  const delta = daysBetween(event.start.slice(0, 10), day);
  if (time) {
    const [h, m] = time.split(':').map(Number);
    const target = h * 60 + m;
    const startMin = minutesOf(event.start);
    const endMin = event.end ? minutesOf(event.end) : null;
    const length = startMin != null && endMin != null ? endMin - startMin + daysBetween(event.start.slice(0, 10), event.end.slice(0, 10)) * 1440 : 60;
    const start = atMinutes(`${day}`, target);
    const endTotal = target + length;
    const endDay = isoDate(addDays(parseDate(day), Math.floor(endTotal / 1440)));
    const end = atMinutes(endDay, endTotal % 1440);
    ws.change('op.reschedule', () => {
      const page = ws.touch(event.pageId);
      if (!page) return;
      if (event.kind === 'prop') page.props[event.propId] = { ...page.props[event.propId], start, end };
      else { const at = findBlock(page.blocks, event.blockId); if (at) at.block.text = at.block.text.split(`data-date="${event.start}"`).join(`data-date="${start}"`); }
    });
    return true;
  }
  if (!delta) return false;
  ws.change('op.reschedule', () => {
    const page = ws.touch(event.pageId);
    if (!page) return;
    if (event.kind === 'prop') {
      const value = page.props[event.propId];
      if (!value?.start) return;
      page.props[event.propId] = { ...value, start: shift(value.start, delta), ...(value.end ? { end: shift(value.end, delta) } : {}) };
    } else {
      const at = findBlock(page.blocks, event.blockId);
      if (at) at.block.text = at.block.text.split(`data-date="${event.start}"`).join(`data-date="${shift(event.start, delta)}"`);
    }
  });
  return true;
}

/** Databases that can hold events (have a date property). */
export const eventDatabases = (ws) => ws.databases().filter((db) => Object.values(db.database.properties).some((p) => p.type === 'date'));

/** A new event: a row in `dbId` with its first date property set. */
export function createEvent(ws, dbId, { title, start, end = null }) {
  const db = ws.page(dbId);
  const prop = Object.values(db?.database?.properties ?? {}).find((p) => p.type === 'date');
  if (!prop) return null;
  return ws.createPage({ parent: { type: 'database', id: dbId }, title, props: { [prop.id]: { start, ...(end ? { end } : {}) } } });
}

/** Imports calendar events as rows of `dbId` (a "Description" text property is added when needed). Returns the rows. */
export function importIcs(ws, dbId, text, { language = 'ko' } = {}) {
  const events = parseIcs(text);
  const rows = [];
  ws.change('op.import', () => {
    const db = ws.touch(dbId);
    let date = Object.values(db.database.properties).find((p) => p.type === 'date');
    if (!date) {
      date = createProperty('date', language === 'ko' ? '날짜' : 'Date', { language });
      db.database.properties[date.id] = date;
      db.database.propertyOrder.push(date.id);
    }
    let notes = Object.values(db.database.properties).find((p) => p.type === 'text');
    if (!notes && events.some((e) => e.description || e.location)) {
      notes = createProperty('text', language === 'ko' ? '설명' : 'Description', { language });
      db.database.properties[notes.id] = notes;
      db.database.propertyOrder.push(notes.id);
    }
    let url = Object.values(db.database.properties).find((p) => p.type === 'url');
    for (const e of events) {
      const props = { [date.id]: { start: e.start, ...(e.end ? { end: e.end } : {}) } };
      const text2 = [e.description, e.location].filter(Boolean).join('\n');
      if (notes && text2) props[notes.id] = text2.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]).replace(/\n/g, '<br>');
      if (e.url) {
        if (!url) { url = createProperty('url', 'URL', { language }); db.database.properties[url.id] = url; db.database.propertyOrder.push(url.id); }
        props[url.id] = e.url;
      }
      rows.push(ws.createPage({ parent: { type: 'database', id: dbId }, title: e.title ?? '', props }));
    }
  });
  return rows;
}

/** Every event as a .ics file (stable UIDs, so a calendar that subscribes to the file updates). */
export function exportIcs(ws, { name = 'MyConcept', untitled = 'Untitled' } = {}) {
  const events = collectEvents(ws, { untitled }).map((e) => ({ uid: `${e.id.replace(/[^a-z0-9:]/gi, '')}@myconcept`, title: e.kind === 'prop' ? e.title : `${e.title}`, start: e.start, end: e.end, description: e.kind === 'prop' ? `${e.dbTitle} · ${e.propName}` : e.pageTitle, url: `myconcept://page/${e.pageId}` }));
  return toIcs(events, { name });
}
