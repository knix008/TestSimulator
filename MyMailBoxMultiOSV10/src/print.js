// What is printed: messages, the message list, the calendar, contacts, tasks and notes, each made into
// one page of HTML and handed to the print window (ui/printwindow.js: printer, page setup, preview).
import { api } from './core.js';
import { categoryOf } from './context.js';
import { L } from './i18n.js';
import { escapeHtml as e } from './ui/dom.js';
import { openPrint } from './ui/printwindow.js';
import { cleanHtml } from './ui/richtext.js';
import { fullTime, personFull, sizeText, listDate, categoryName, startOfDay, addDays, sameDay, weekdayName, timeText, dateText, longDate, whenText, repeatText, fromDay } from './format.js';
import { KIND_NAMES } from './dialogs/people.js';

const CSS = `@page{size:A4;margin:15mm} *{box-sizing:border-box} body{margin:0;font:10.5pt/1.5 'Segoe UI','Malgun Gothic','Apple SD Gothic Neo',sans-serif;color:#1b1f24;background:#fff}
h1{font-size:16pt;margin:0 0 6pt} h2{font-size:12.5pt;margin:14pt 0 4pt} table{border-collapse:collapse} img{max-width:100%;height:auto}
.head{width:100%;border-bottom:1.5pt solid #1b1f24;margin-bottom:10pt} .head td{padding:1.5pt 8pt 1.5pt 0;vertical-align:top} .head td:first-child{color:#59636e;white-space:nowrap;width:1%} .head tr:last-child td{padding-bottom:8pt}
.letter{overflow-wrap:anywhere} .letter+.break,.break{break-before:page} .files{margin-top:12pt;padding-top:6pt;border-top:.75pt solid #a8a29e;color:#44403c}
.grid{width:100%} .grid th{border-bottom:1pt solid #1b1f24;text-align:left;padding:3pt 6pt} .grid td{border-bottom:.5pt solid #d6d3d1;padding:3pt 6pt;vertical-align:top;overflow-wrap:anywhere} .grid tr{break-inside:avoid} .unread{font-weight:700} .muted{color:#59636e} .right{text-align:right;white-space:nowrap}
.month{width:100%;table-layout:fixed} .month th{padding:3pt;border:.5pt solid #a8a29e;background:#f5f5f4} .month td{height:72pt;border:.5pt solid #a8a29e;padding:2pt 3pt;vertical-align:top;font-size:8pt;line-height:1.3;overflow:hidden} .month .out{color:#a8a29e} .month b{display:block;font-size:9pt} .month p{margin:1pt 0;padding-left:3pt;border-left:2pt solid #2563eb;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.day{break-inside:avoid;margin-bottom:6pt} .card{break-inside:avoid;border-bottom:.5pt solid #d6d3d1;padding:5pt 0} .card b{font-size:11.5pt} .done{color:#78716c;text-decoration:line-through} .dot{display:inline-block;width:7pt;height:7pt;border-radius:50%;margin-right:4pt} pre{white-space:pre-wrap;font:inherit;margin:3pt 0}`;
const page = (title, body, more = '') => `<!doctype html><html><head><meta charset="utf-8"><title>${e(title)}</title><style>${CSS}${more}</style></head><body>${body}</body></html>`;
export const print = (title, body, options = {}) => openPrint({ kind: 'document', title, html: page(title, body, options.css), page: options.page });

export async function printMessages(list) {
  const parts = [];
  for (const m of list.slice(0, 100)) {
    const full = await api('message', { id: m.id });
    const h = full.headers;
    const line = (name, value) => (value ? `<tr><td>${name}</td><td>${e(value)}</td></tr>` : '');
    const all = (l) => (l ?? []).map(personFull).join('; ');
    const cats = (m.categories ?? []).map(categoryOf).filter(Boolean).map(categoryName).join(', ');
    // The letter's own style sheets must not reach the page around it: only inline styles stay.
    parts.push(`<section class="${parts.length ? 'break' : ''}"><h1>${e(h.subject || L('(제목 없음)', '(no subject)'))}</h1><table class="head">${line(L('보낸 사람', 'From'), personFull(h.from))}${line(L('받는 사람', 'To'), all(h.to))}${line(L('참조', 'Cc'), all(h.cc))}${line(L('날짜', 'Date'), fullTime(h.date || m.date))}${line(L('범주', 'Categories'), cats)}</table><div class="letter">${cleanHtml(full.html, { keepRemote: full.imagesShown })}</div>${full.attachments.some((a) => !a.inline) ? `<p class="files">${L('첨부 파일', 'Attachments')}: ${full.attachments.filter((a) => !a.inline).map((a) => `${e(a.name)} (${sizeText(a.size)})`).join(', ')}</p>` : ''}</section>`);
  }
  if (parts.length) await print(list.length === 1 ? list[0].subject || L('메일', 'Message') : L(`메일 ${list.length}개`, `${list.length} messages`), parts.join(''));
}
export function printList(rows, name) {
  return print(name, `<h1>${e(name)}</h1><table class="grid"><thead><tr><th>${L('보낸 사람', 'From')}</th><th>${L('제목', 'Subject')}</th><th class="right">${L('날짜', 'Date')}</th><th class="right">${L('크기', 'Size')}</th></tr></thead><tbody>${rows.map((m) => `<tr class="${m.seen ? '' : 'unread'}"><td>${e(m.fromName || m.fromEmail)}</td><td>${e(m.subject)}</td><td class="right">${e(listDate(m.date))}</td><td class="right">${sizeText(m.size)}</td></tr>`).join('')}</tbody></table>`);
}
/** The period in sight: a month as a table, anything else as a list by day. */
export async function printCalendar(view, from, to, events, name) {
  const on = (day) => events.filter((o) => (o.allDay ? fromDay(o.start) <= day && fromDay(o.end) > day : o.startMs < addDays(day, 1).getTime() && Math.max(o.endMs, o.startMs + 1) > day.getTime()));
  if (view === 'month') {
    const weeks = [];
    const middle = addDays(from, 15).getMonth();
    for (let d = startOfDay(from); d < to; d = addDays(d, 7)) weeks.push(Array.from({ length: 7 }, (x, i) => addDays(d, i)));
    return print(name, `<h1>${e(name)}</h1><table class="month"><thead><tr>${weeks[0].map((d) => `<th>${e(weekdayName(d.getDay()))}</th>`).join('')}</tr></thead><tbody>${weeks.map((w) => `<tr>${w.map((d) => `<td class="${d.getMonth() === middle ? '' : 'out'}"><b>${d.getDate()}</b>${on(d).slice(0, 6).map((o) => `<p style="border-color:${e(o.color)}">${o.allDay ? '' : `${e(timeText(o.startMs))} `}${e(o.title)}</p>`).join('')}${on(d).length > 6 ? `<span class="muted">+${on(d).length - 6}</span>` : ''}</td>`).join('')}</tr>`).join('')}</tbody></table>`, { page: { width: 297, height: 210, margins: [12, 12, 12, 12] } });
  }
  const days = [];
  for (let d = startOfDay(from); d < to; d = addDays(d, 1)) if (on(d).length || view !== 'agenda') days.push(d);
  return print(name, `<h1>${e(name)}</h1>${days.map((d) => `<section class="day"><h2>${e(longDate(d))}</h2>${on(d).map((o) => `<p><span class="dot" style="background:${e(o.color)}"></span><b>${e(o.title || L('제목 없음', 'Untitled'))}</b> — ${o.allDay ? L('하루 종일', 'All day') : `${e(sameDay(o.startMs, d) ? timeText(o.startMs) : '…')} – ${e(sameDay(o.endMs, d) ? timeText(o.endMs) : '…')}`}${o.location ? ` · ${e(o.location)}` : ''}${o.description ? `<pre class="muted">${e(o.description.slice(0, 600))}</pre>` : ''}</p>`).join('') || `<p class="muted">${L('일정 없음', 'Nothing')}</p>`}</section>`).join('')}`);
}
export const printEvent = (o) => print(o.title || L('일정', 'Event'), `<h1>${e(o.title)}</h1><table class="head"><tr><td>${L('시간', 'When')}</td><td>${e(whenText(o))}</td></tr>${o.rrule ? `<tr><td>${L('반복', 'Repeats')}</td><td>${e(repeatText(o.rrule))}</td></tr>` : ''}${o.location ? `<tr><td>${L('장소', 'Location')}</td><td>${e(o.location)}</td></tr>` : ''}${o.attendees?.length ? `<tr><td>${L('참석자', 'People')}</td><td>${e(o.attendees.map(personFull).join('; '))}</td></tr>` : ''}</table><pre>${e(o.description)}</pre>`);
export const printPeople = (list) => print(L('연락처', 'Contacts'), `<h1>${L('연락처', 'Contacts')}</h1>${list.map((c) => `<div class="card"><b>${e(c.name)}</b> <span class="muted">${e([c.company, c.department, c.job].filter(Boolean).join(' · '))}</span>${['emails', 'phones', 'addresses'].flatMap((k) => (c[k] ?? []).map((x) => `<div>${e(KIND_NAMES()[x.kind] ?? '')} ${e(typeof x.value === 'string' ? x.value : '')}</div>`)).join('')}${c.group ? `<div>${e((c.members ?? []).map((m) => m.name || m.email || m).join(', '))}</div>` : ''}${c.birthday ? `<div>${L('생일', 'Birthday')} ${e(c.birthday)}</div>` : ''}${c.notes ? `<pre class="muted">${e(c.notes)}</pre>` : ''}</div>`).join('')}`);
export const printTasks = (list, name) => print(name, `<h1>${e(name)}</h1><table class="grid"><tbody>${list.map((x) => `<tr><td style="width:1%">${x.done ? '☑' : '☐'}</td><td class="${x.done ? 'done' : ''}">${x.important ? '★ ' : ''}${e(x.title)}${x.notes ? `<pre class="muted">${e(x.notes)}</pre>` : ''}${(x.steps ?? []).map((s) => `<div class="muted">${s.done ? '☑' : '☐'} ${e(s.title ?? s.text ?? '')}</div>`).join('')}</td><td class="right">${x.due ? e(dateText(fromDay(x.due), { month: 'short', day: 'numeric', weekday: 'short' })) : ''}</td></tr>`).join('')}</tbody></table>`);
export const printNotes = (list) => print(L('메모', 'Notes'), `<h1>${L('메모', 'Notes')}</h1>${list.map((x) => `<div class="card"><pre>${e(x.text)}</pre></div>`).join('')}`);
