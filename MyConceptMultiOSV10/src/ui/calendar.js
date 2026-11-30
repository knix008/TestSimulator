// The workspace calendar (a full view over the page area): every date property of every database and
// every date mention in pages, by month, week or day. Events open on click, move by dragging to another
// day (or hour), get reminders from their menu, and new ones are rows in a database with a date
// property. ICS: import into a database, export, and a subscribed file that is rewritten on every save.
import { collectEvents, createEvent, eventDatabases, eventsOn, exportIcs, importIcs, rescheduleEvent } from '../domain/calendar.js';
import { REMIND_OPTIONS } from '../domain/collab.js';
import { addDays, isoDate, parseDate, weekStartOf } from '../domain/dates.js';
import { createDatabase, createProperty } from '../domain/database.js';
import { escapeHtml } from '../domain/richtext.js';
import { findBlock } from '../domain/blocks.js';
import * as native from '../platform/native.js';
import { icon } from '../icons.js';
import { openPopover } from './popover.js';

const esc = escapeHtml;
const SUBSCRIBE_KEY = 'myconcept.ics.subscribe.v1';
const HIDDEN_KEY = 'myconcept.calendar.hidden.v1';
const COLORS = ['blue', 'green', 'orange', 'purple', 'pink', 'red', 'yellow', 'brown', 'gray'];
const HOUR = 40;

export const subscribedIcsPath = () => { try { return globalThis.localStorage?.getItem(SUBSCRIBE_KEY) || null; } catch { return null; } };

/** Rewrites the subscribed .ics file (after saves). */
export async function refreshSubscribedIcs(app) {
  const path = subscribedIcsPath();
  if (!path || !native.isDesktop()) return;
  try { await native.writeTextFile(path, exportIcs(app.ws, { name: app.ws.data.name, untitled: app.t('common.untitled') }), 'export'); } catch { /* the file is retried at the next save */ }
}

export class CalendarView {
  constructor(app, host, { onClose = null } = {}) {
    this.app = app;
    this.host = host;
    this.onClose = onClose;
    this.mode = 'month';
    this.cursor = new Date();
    try { this.hidden = new Set(JSON.parse(globalThis.localStorage?.getItem(HIDDEN_KEY) ?? '[]')); } catch { this.hidden = new Set(); }
    this.abort = new AbortController();
    const opts = { signal: this.abort.signal };
    host.addEventListener('click', (e) => this.onClick(e), opts);
    host.addEventListener('dblclick', (e) => this.onDblClick(e), opts);
    host.addEventListener('contextmenu', (e) => this.onContext(e), opts);
    host.addEventListener('pointerdown', (e) => this.onPointerDown(e), opts);
  }

  get ws() { return this.app.ws; }
  get t() { return this.app.t; }

  destroy() { this.abort.abort(); this.host.innerHTML = ''; }

  events() {
    return collectEvents(this.ws, { untitled: this.t('common.untitled') }).filter((e) => !this.hidden.has(e.kind === 'prop' ? e.dbId : 'mentions'));
  }

  colorOf(event) {
    if (event.kind === 'mention') return 'gray';
    const ids = this.ws.databases().map((d) => d.id);
    return COLORS[Math.max(0, ids.indexOf(event.dbId)) % COLORS.length];
  }

  range() {
    const c = this.cursor;
    if (this.mode === 'day') return [isoDate(c)];
    if (this.mode === 'week') { const s = weekStartOf(c, this.app.settings.weekStart ?? 0); return Array.from({ length: 7 }, (_, i) => isoDate(addDays(s, i))); }
    const first = new Date(c.getFullYear(), c.getMonth(), 1);
    const s = weekStartOf(first, this.app.settings.weekStart ?? 0);
    return Array.from({ length: 42 }, (_, i) => isoDate(addDays(s, i)));
  }

  title() {
    const c = this.cursor;
    const L = this.app.lang();
    if (this.mode === 'month') return c.toLocaleDateString(L === 'ko' ? 'ko-KR' : 'en-US', { year: 'numeric', month: 'long' });
    if (this.mode === 'day') return c.toLocaleDateString(L === 'ko' ? 'ko-KR' : 'en-US', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
    const days = this.range();
    const f = (d) => parseDate(d).toLocaleDateString(L === 'ko' ? 'ko-KR' : 'en-US', { month: 'short', day: 'numeric' });
    return `${f(days[0])} – ${f(days[6])}, ${parseDate(days[6]).getFullYear()}`;
  }

  chip(e, { timed = false } = {}) {
    const time = /T\d/.test(e.start) ? e.start.slice(11, 16) : '';
    const style = timed && time ? (() => {
      const start = Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
      const endT = e.end && /T\d/.test(e.end) && e.end.slice(0, 10) === e.start.slice(0, 10) ? Number(e.end.slice(11, 13)) * 60 + Number(e.end.slice(14, 16)) : start + 60;
      return ` style="top:${(start / 60) * HOUR}px;height:${Math.max(20, ((endT - start) / 60) * HOUR - 2)}px"`;
    })() : '';
    return `<button class="cal-event c-${this.colorOf(e)}${timed ? ' timed' : ''}" data-event="${esc(e.id)}"${style} title="${esc(`${e.title}${e.kind === 'prop' ? ` · ${e.dbTitle}` : ` · ${e.pageTitle}`}${time ? ` · ${time}` : ''}`)}">${e.remind ? icon('alarm') : ''}${e.icon && !/^(file:|https?:|data:)/.test(e.icon) ? `<span>${esc(e.icon)}</span>` : ''}${time && !timed ? `<small>${esc(time)}</small>` : ''}<span class="cal-event-title">${esc(e.title)}</span></button>`;
  }

  render() {
    const t = this.t;
    const events = this.events();
    this.cache = new Map(events.map((e) => [e.id, e]));
    const days = this.range();
    const today = isoDate(new Date());
    const weekdays = Array.from({ length: 7 }, (_, i) => parseDate(days[i] ?? days[0]).toLocaleDateString(this.app.lang() === 'ko' ? 'ko-KR' : 'en-US', { weekday: 'short' }));
    let body;
    if (this.mode === 'month') {
      const month = this.cursor.getMonth();
      body = `<div class="cal-weekdays">${weekdays.map((w) => `<span>${esc(w)}</span>`).join('')}</div><div class="cal-month">${days.map((day) => {
        const list = eventsOn(events, day);
        const d = parseDate(day);
        return `<div class="cal-day${d.getMonth() !== month ? ' other' : ''}${day === today ? ' today' : ''}" data-day="${day}"><div class="cal-day-head"><span class="cal-date">${d.getDate()}</span><button class="cal-add" data-add="${day}" title="${esc(t('calendar.newEvent'))}">${icon('plus')}</button></div><div class="cal-day-events">${list.slice(0, 4).map((e) => this.chip(e)).join('')}${list.length > 4 ? `<button class="cal-more" data-more="${day}">${esc(t('calendar.more', { count: list.length - 4 }))}</button>` : ''}</div></div>`;
      }).join('')}</div>`;
    } else {
      const cols = days.map((day) => {
        const list = eventsOn(events, day);
        return { day, allDay: list.filter((e) => !/T\d/.test(e.start) || e.start.slice(0, 10) !== day), timed: list.filter((e) => /T\d/.test(e.start) && e.start.slice(0, 10) === day) };
      });
      body = `<div class="cal-time${this.mode === 'day' ? ' single' : ''}">
        <div class="cal-time-head"><span></span>${cols.map((c, i) => `<span class="${c.day === today ? 'today' : ''}">${esc(this.mode === 'day' ? '' : weekdays[i])} <b>${parseDate(c.day).getDate()}</b></span>`).join('')}</div>
        <div class="cal-allday"><span class="cal-hour-label">${esc(t('calendar.allDay'))}</span>${cols.map((c) => `<div class="cal-allday-cell" data-day="${c.day}">${c.allDay.map((e) => this.chip(e)).join('')}</div>`).join('')}</div>
        <div class="cal-hours"><div class="cal-hour-labels">${Array.from({ length: 24 }, (_, h) => `<span style="height:${HOUR}px">${String(h).padStart(2, '0')}:00</span>`).join('')}</div>
        ${cols.map((c) => `<div class="cal-hour-col${c.day === today ? ' today' : ''}" data-day="${c.day}" data-hours="1" style="height:${HOUR * 24}px">${Array.from({ length: 24 }, (_, h) => `<div class="cal-slot" data-day="${c.day}" data-hour="${h}" style="height:${HOUR}px"></div>`).join('')}${c.timed.map((e) => this.chip(e, { timed: true })).join('')}</div>`).join('')}</div></div>`;
    }
    const dbs = eventDatabases(this.ws);
    this.host.innerHTML = `<div class="cal-view">
      <div class="cal-bar">
        ${icon('calendarMonth')}<b class="cal-title">${esc(this.title())}</b>
        <button class="icon-button" data-nav="-1" title="${esc(t('calendar.prev'))}">${icon('chevronLeft')}</button><button class="button small" data-nav="0">${esc(t('calendar.today'))}</button><button class="icon-button" data-nav="1" title="${esc(t('calendar.next'))}">${icon('chevronRight')}</button>
        <div class="seg">${['month', 'week', 'day'].map((m) => `<button class="seg-btn ${this.mode === m ? 'active' : ''}" data-mode="${m}">${icon({ month: 'calendarMonth', week: 'calendarWeek', day: 'calendarDay' }[m])}<span>${esc(t(`calendar.${m}`))}</span></button>`).join('')}</div>
        <span class="grow"></span>
        <button class="button small" data-act="filter">${icon('filter')}<span>${esc(t('calendar.sources'))}</span></button>
        <button class="button small" data-act="import">${icon('icsFile')}<span>${esc(t('calendar.importIcs'))}</span></button>
        <button class="button small" data-act="export">${icon('exportPage')}<span>${esc(t('calendar.exportIcs'))}</span></button>
        ${native.isDesktop() ? `<button class="button small ${subscribedIcsPath() ? 'active' : ''}" data-act="subscribe" title="${esc(subscribedIcsPath() ?? t('calendar.subscribeTip'))}">${icon('subscribe')}<span>${esc(t(subscribedIcsPath() ? 'calendar.subscribed' : 'calendar.subscribe'))}</span></button>` : ''}
        <button class="button primary small" data-add="${isoDate(this.cursor)}">${icon('plus')}<span>${esc(t('calendar.newEvent'))}</span></button>
        <button class="icon-button x-close" data-act="close" title="${esc(t('common.close'))}">${icon('close')}</button>
      </div>
      ${!dbs.length && !events.length ? `<p class="ai-note">${icon('info')}<span>${esc(t('calendar.empty'))}</span></p>` : ''}
      <div class="cal-body cal-${this.mode}">${body}</div></div>`;
    if (this.mode !== 'month') { const hours = this.host.querySelector('.cal-hours'); if (hours && !this.scrolled) { hours.scrollTop = HOUR * 7.5; this.scrolled = true; } }
  }

  move(step) {
    const c = new Date(this.cursor);
    if (!step) this.cursor = new Date();
    else if (this.mode === 'month') this.cursor = new Date(c.getFullYear(), c.getMonth() + step, 1);
    else this.cursor = addDays(c, step * (this.mode === 'week' ? 7 : 1));
    this.render();
  }

  open(event) {
    if (event.kind === 'prop') this.app.peek(event.pageId);
    else this.app.openPage(event.pageId, { blockId: event.blockId });
  }

  onClick(e) {
    const ev = e.target.closest('[data-event]');
    if (ev) { if (!this.dragged) this.open(this.cache.get(ev.dataset.event)); return; }
    const b = e.target.closest('[data-nav], [data-mode], [data-add], [data-act], [data-more]');
    if (!b) return;
    if (b.dataset.nav != null) this.move(Number(b.dataset.nav));
    else if (b.dataset.mode) { this.mode = b.dataset.mode; this.scrolled = false; this.render(); }
    else if (b.dataset.add) this.newEvent(b.dataset.add, null, b);
    else if (b.dataset.more) { this.cursor = parseDate(b.dataset.more); this.mode = 'day'; this.scrolled = false; this.render(); }
    else if (b.dataset.act === 'close') this.onClose?.();
    else if (b.dataset.act === 'filter') this.openFilter(b);
    else if (b.dataset.act === 'import') this.importFile(b);
    else if (b.dataset.act === 'export') this.app.saveText(`${(this.ws.data.name || 'MyConcept').replace(/[\\/:*?"<>|]+/g, ' ')}.ics`, exportIcs(this.ws, { name: this.ws.data.name, untitled: this.t('common.untitled') }), 'text/calendar');
    else if (b.dataset.act === 'subscribe') this.subscribe(b);
  }

  onDblClick(e) {
    if (e.target.closest('[data-event]')) return;
    const slot = e.target.closest('[data-hour]');
    const day = e.target.closest('[data-day]');
    if (slot) this.newEvent(slot.dataset.day, `${String(slot.dataset.hour).padStart(2, '0')}:00`, slot);
    else if (day) this.newEvent(day.dataset.day, null, day);
  }

  onContext(e) {
    if (e.target.closest('input, textarea, [contenteditable="true"]')) return;
    const ev = e.target.closest('[data-event]');
    e.preventDefault();
    if (!ev) { this.areaMenu(e); return; }
    const event = this.cache.get(ev.dataset.event);
    const t = this.t;
    this.app.menu({ x: e.clientX, y: e.clientY }, [
      { label: t('calendar.open'), icon: 'openPage', run: () => this.open(event) },
      { label: t('calendar.openPage'), icon: 'blkPage', run: () => this.app.openPage(event.pageId, { blockId: event.blockId ?? null }) },
      { label: t('calendar.remind'), icon: 'alarm', children: REMIND_OPTIONS.map((o) => ({ label: t(`remind.${o}`), icon: o === 'none' ? 'bellOff' : 'alarm', checked: (event.remind ?? 'none') === o, run: () => this.setRemind(event, o) })) },
      { separator: true },
      { label: t('calendar.moveToday'), icon: 'calendarDay', run: () => { rescheduleEvent(this.ws, event, isoDate(new Date())); this.render(); } },
    ], { title: event.title, icon: 'calendarMonth' });
  }

  /** Right-click on a day, an hour or the calendar's own bar. */
  areaMenu(e) {
    const t = this.t;
    const day = e.target.closest('[data-day], [data-add], [data-more]');
    const date = day ? (day.dataset.day ?? day.dataset.add ?? day.dataset.more) : isoDate(this.cursor);
    const at = { x: e.clientX, y: e.clientY };
    const mode = (m) => () => { this.mode = m; this.scrolled = false; if (day) this.cursor = parseDate(date); this.render(); };
    this.app.menu(at, [
      { label: t('calendar.newEvent'), icon: 'plus', run: () => this.newEvent(date, null, e.target) },
      { separator: true },
      { label: t('calendar.today'), icon: 'calendarDay', run: () => this.move(0) },
      { label: t('calendar.prev'), icon: 'chevronLeft', run: () => this.move(-1) },
      { label: t('calendar.next'), icon: 'chevronRight', run: () => this.move(1) },
      { separator: true },
      { label: t('calendar.month'), icon: 'calendarMonth', checked: this.mode === 'month', run: mode('month') },
      { label: t('calendar.week'), icon: 'calendarWeek', checked: this.mode === 'week', run: mode('week') },
      { label: t('calendar.day'), icon: 'calendarDay', checked: this.mode === 'day', run: mode('day') },
      { separator: true },
      { label: t('calendar.sources'), icon: 'filter', run: () => this.openFilter(e.target) },
      { label: t('calendar.importIcs'), icon: 'icsFile', run: () => this.importFile(e.target) },
    ], { title: t('calendar.title'), icon: 'calendarMonth' });
  }

  setRemind(event, remind) {
    const value = remind === 'none' ? null : remind;
    this.ws.change('op.remind', () => {
      const page = this.ws.touch(event.pageId);
      if (event.kind === 'prop') {
        const v = { ...page.props[event.propId] };
        if (value) v.remind = value; else delete v.remind;
        page.props[event.propId] = v;
      } else {
        const at = findBlock(page.blocks, event.blockId);
        if (!at) return;
        at.block.text = at.block.text.replace(new RegExp(`(<span class="mention" data-date="${event.start.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}")(?: data-remind="[^"]*")?`), (m, head) => `${head}${value ? ` data-remind="${value}"` : ''}`);
      }
    });
    this.render();
  }

  onPointerDown(e) {
    const chip = e.target.closest('[data-event]');
    if (!chip || e.button !== 0) return;
    const event = this.cache.get(chip.dataset.event);
    const sx = e.clientX;
    const sy = e.clientY;
    let ghost = null;
    this.dragged = false;
    const target = (ev) => {
      const el = document.elementFromPoint(ev.clientX, ev.clientY);
      const slot = el?.closest?.('[data-hour]');
      if (slot) return { day: slot.dataset.day, time: `${String(slot.dataset.hour).padStart(2, '0')}:${ev.clientY - slot.getBoundingClientRect().top > HOUR / 2 ? '30' : '00'}`, el: slot };
      const day = el?.closest?.('[data-day]');
      return day ? { day: day.dataset.day, time: null, el: day } : null;
    };
    const move = (ev) => {
      if (!this.dragged && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
      if (!this.dragged) { this.dragged = true; ghost = chip.cloneNode(true); ghost.classList.add('cal-ghost'); document.body.append(ghost); }
      ghost.style.left = `${ev.clientX + 8}px`;
      ghost.style.top = `${ev.clientY + 6}px`;
      for (const el of this.host.querySelectorAll('.drop-target')) el.classList.remove('drop-target');
      target(ev)?.el.classList.add('drop-target');
    };
    const up = (ev) => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      ghost?.remove();
      for (const el of this.host.querySelectorAll('.drop-target')) el.classList.remove('drop-target');
      if (!this.dragged) return;
      const drop = target(ev);
      if (drop) { rescheduleEvent(this.ws, event, drop.day, drop.time); this.render(); }
      setTimeout(() => { this.dragged = false; }, 0);
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
  }

  newEvent(day, time, anchor) {
    const t = this.t;
    const dbs = eventDatabases(this.ws);
    const last = globalThis.localStorage?.getItem('myconcept.calendar.db') ?? '';
    openPopover({
      anchor, className: 'cal-new', width: 320, focus: '[name="title"]',
      html: `<div class="pop-pad"><div class="ai-panel-head">${icon('calendarMonth')}<b>${esc(t('calendar.newEvent'))}</b></div>
        <label class="pop-field"><span>${esc(t('calendar.eventTitle'))}</span><input name="title" placeholder="${esc(t('common.untitled'))}"></label>
        <label class="pop-field"><span>${esc(t('editor.mention.date'))}</span><input type="date" name="date" value="${esc(day)}"></label>
        <label class="pop-field"><span>${esc(t('editor.mention.time'))}</span><input type="time" name="time" value="${esc(time ?? '')}"></label>
        <label class="pop-field"><span>${esc(t('calendar.database'))}</span><select name="db">${dbs.map((db) => `<option value="${db.id}" ${db.id === last ? 'selected' : ''}>${esc(this.ws.title(db.id, t('common.untitled')))}</option>`).join('')}<option value="__new">${esc(t('calendar.newDatabase'))}</option></select></label>
        <div class="pop-actions"><span class="grow"></span><button class="button primary small" data-pop="ok">${icon('check')}<span>${esc(t('common.add'))}</span></button></div></div>`,
      onKey: (e, pop) => { if (e.key === 'Enter') { e.preventDefault(); pop.el.querySelector('[data-pop="ok"]').click(); return true; } return false; },
      onClick: (target, e, pop) => {
        if (target.dataset.pop !== 'ok') return;
        const title = pop.el.querySelector('[name="title"]').value.trim();
        const date = pop.el.querySelector('[name="date"]').value || day;
        const tm = pop.el.querySelector('[name="time"]').value;
        let dbId = pop.el.querySelector('[name="db"]').value;
        pop.close();
        if (dbId === '__new') dbId = this.createCalendarDatabase().id;
        try { globalThis.localStorage?.setItem('myconcept.calendar.db', dbId); } catch { /* storage blocked */ }
        const start = tm ? `${date}T${tm}` : date;
        const end = tm ? `${date}T${String(Math.min(23, Number(tm.slice(0, 2)) + 1)).padStart(2, '0')}:${tm.slice(3, 5)}` : null;
        createEvent(this.ws, dbId, { title, start, end });
        this.cursor = parseDate(date);
        this.render();
      },
    });
  }

  /** A new database for events (a "Calendar" page in Private with a date property and a calendar view). */
  createCalendarDatabase() {
    const L = this.app.lang();
    const database = createDatabase({ language: L, viewType: 'calendar' });
    if (!Object.values(database.properties).some((p) => p.type === 'date')) {
      const prop = createProperty('date', L === 'ko' ? '날짜' : 'Date', { language: L });
      database.properties[prop.id] = prop;
      database.propertyOrder.push(prop.id);
      for (const view of database.views ?? []) if ('dateProp' in view || view.type === 'calendar') view.dateProp = prop.id;
    }
    return this.ws.createPage({ title: this.t('calendar.title'), icon: '📅', database });
  }

  openFilter(anchor) {
    const t = this.t;
    const render = () => `<div class="pop-pad"><div class="pop-section">${esc(t('calendar.sources'))}</div>${eventDatabases(this.ws).map((db) => `<label class="pop-check"><input type="checkbox" data-src="${db.id}" ${this.hidden.has(db.id) ? '' : 'checked'}><span>${esc(this.ws.title(db.id, t('common.untitled')))}</span></label>`).join('')}<label class="pop-check"><input type="checkbox" data-src="mentions" ${this.hidden.has('mentions') ? '' : 'checked'}><span>${esc(t('calendar.mentions'))}</span></label></div>`;
    openPopover({
      anchor, width: 260, html: render(),
      onChange: (target) => {
        if (!target.dataset.src) return;
        if (target.checked) this.hidden.delete(target.dataset.src); else this.hidden.add(target.dataset.src);
        try { globalThis.localStorage?.setItem(HIDDEN_KEY, JSON.stringify([...this.hidden])); } catch { /* storage blocked */ }
        this.render();
      },
    });
  }

  async importFile(anchor) {
    const files = await this.app.chooseFiles({ accept: '.ics,text/calendar', multiple: false });
    const file = files?.[0];
    if (!file) return;
    const text = file.text ?? (file.data ? decodeDataUrl(file.data) : '');
    const dbs = eventDatabases(this.ws);
    const pick = async () => {
      if (!dbs.length) return this.createCalendarDatabase().id;
      return new Promise((resolve) => {
        this.app.menu(anchor, [...dbs.map((db) => ({ label: this.ws.title(db.id, this.t('common.untitled')), icon: 'dbCalendar', run: () => resolve(db.id) })), { separator: true }, { label: this.t('calendar.newDatabase'), icon: 'plus', run: () => resolve(this.createCalendarDatabase().id) }], { title: this.t('calendar.importInto'), icon: 'icsFile' }).then(() => resolve(null));
      });
    };
    const dbId = await pick();
    if (!dbId) return;
    const rows = importIcs(this.ws, dbId, text, { language: this.app.lang() });
    this.app.notify('success', this.t('calendar.imported', { count: rows.length }));
    this.render();
  }

  async subscribe() {
    if (subscribedIcsPath()) {
      try { globalThis.localStorage?.removeItem(SUBSCRIBE_KEY); } catch { /* storage blocked */ }
      this.app.notify('info', this.t('calendar.unsubscribed'));
      this.render();
      return;
    }
    const path = await native.chooseSavePath(`${this.ws.data.name || 'MyConcept'}.ics`, ['any']);
    if (!path) return;
    try { globalThis.localStorage?.setItem(SUBSCRIBE_KEY, path); } catch { /* storage blocked */ }
    await refreshSubscribedIcs(this.app);
    this.app.notify('success', this.t('calendar.subscribedTo', { path }));
    this.render();
  }
}

function decodeDataUrl(dataUrl) {
  const m = /^data:[^,]*?(;base64)?,(.*)$/s.exec(dataUrl);
  if (!m) return '';
  if (!m[1]) return decodeURIComponent(m[2]);
  const binary = atob(m[2]);
  return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
}
