// Pieces the views share: tables, badges, pictures, files, bars.
import { L, className, eventName, methodName } from './i18n.js';
import { icon } from './icons.js';
import { base64, button, dialog, esc, say } from './ui.js';
import { get, may, desktop, invoke } from './api.js';

export const badge = (kind, text) => `<span class="badge ${kind}">${esc(text)}</span>`;
export const classBadge = (c) => badge(c, className(c));
export const empty = (glyph, text, more = '') => `<div class="empty">${icon(glyph)}<p>${esc(text)}</p>${more}</div>`;

/** cols: { label, cell(row) → html, cls }. A row with `key` gets data-row. */
export const table = (cols, rows, key = 'id') => `<table class="list"><thead><tr>${cols.map((c) => `<th class="${c.cls ?? ''}">${esc(c.label)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr tabindex="0" data-row="${esc(r[key])}">${cols.map((c) => `<td class="${c.cls ?? ''}">${c.cell(r)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
/** Click, or Enter on the focused row. */
export function rowsDo(host, run) {
  host.addEventListener('click', (e) => { const r = e.target.closest('[data-row]'); if (r && !e.target.closest('button, input, select, a')) run(r.dataset.row); });
  host.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('[data-row]')) run(e.target.dataset.row); });
}

export const jpeg = (b) => `data:image/jpeg;base64,${b}`;
const who = (e) => e.name || (e.pin ? L(`번호 ${e.pin}`, `Number ${e.pin}`) : '');
export const eventColumns = (short = false) => [
  { label: L('시각', 'Time'), cls: 'time', cell: (e) => esc(short ? e.at.slice(11) : e.at) },
  { label: L('결과', 'Result'), cell: (e) => classBadge(e.class) },
  { label: L('사용자', 'Person'), cell: (e) => esc(who(e) || '–') },
  { label: L('출입문', 'Door'), cell: (e) => esc(e.door) },
  { label: L('내용', 'What'), cell: (e) => esc(eventName(e.event)) + (e.note ? ` <small>${esc(e.note)}</small>` : '') },
  { label: L('인증', 'By'), cell: (e) => esc(methodName(e.method) || '–') },
  { label: L('사진', 'Picture'), cls: 'mid', cell: (e) => (e.picture ? icon('picture') : '') },
];

/** One event with its picture and, for who may see it, the registered face. */
export async function showEvent(e, go) {
  const lines = [[L('시각', 'Time'), e.at], [L('결과', 'Result'), `${className(e.class)} · ${eventName(e.event)}`], [L('사용자', 'Person'), who(e) || '–'], [L('번호', 'Number'), e.pin || '–'], [L('출입문', 'Door'), e.door], [L('단말기', 'Terminal'), e.device || e.sn], [L('인증', 'By'), methodName(e.method) || '–'], ...(e.note ? [[L('비고', 'Note'), e.note]] : [])];
  const films = may('operator') ? (await get(`recordings?event=${e.id}`).catch(() => ({ rows: [] }))).rows : [];
  const r = await dialog({
    id: 'event', icon: 'events', title: L('출입 기록', 'Event'), width: 640,
    body: `<div class="event"><dl class="facts">${lines.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl><div class="faces"></div></div>`,
    buttons: [...(e.pin ? [['person', 'events', L('이 사람의 기록', 'Everything of this person')]] : []), ...(films.length ? [['film', 'record', L('녹화 보기', 'Recording')]] : []), ['ok', 'check', L('확인', 'OK'), true]],
    mount: async (box) => {
      const at = box.querySelector('.faces');
      const add = (b, t) => { if (b) at.insertAdjacentHTML('beforeend', `<figure><img src="${jpeg(b)}" alt="${esc(t)}"><figcaption>${esc(t)}</figcaption></figure>`); };
      try {
        if (e.picture) add(await get(`events/${e.id}/picture`), L('출입 순간', 'At the door'));
        if (e.pin && may('operator')) { const p = (await get('people')).find((u) => u.pin === e.pin); if (p?.face) add(await get(`people/${p.id}/photo`), L('등록된 얼굴', 'Registered face')); }
      } catch { /* the facts are there without pictures too */ }
      if (!at.children.length) at.innerHTML = empty('picture', L('사진 없음', 'No picture'));
    },
  });
  if (r === 'film') (await import('./recordings.js')).play(films[0]);
  if (r === 'person') go('events', { person: e.name || '', text: e.name ? '' : e.pin });
}

/** Bars, longest first or in order of time: [{ x, n }]. */
export function bars(rows, name = (x) => x) {
  const top = Math.max(1, ...rows.map((r) => r.n));
  return `<div class="bars">${rows.map((r) => `<div><span title="${esc(name(r.x))}">${esc(name(r.x))}</span><i><b style="width:${(r.n / top) * 100}%"></b></i><em>${r.n}</em></div>`).join('')}</div>`;
}

const cell = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export const csv = (rows) => `\ufeff${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
export function readCsv(text) {
  const rows = [[]]; let v = ''; let q = false;
  const t = text.replace(/^\ufeff/, '');
  for (let i = 0; i < t.length; i += 1) {
    const c = t[i];
    if (q) { if (c === '"' && t[i + 1] === '"') { v += '"'; i += 1; } else if (c === '"') q = false; else v += c; } else if (c === '"') q = true; else if (c === ',') { rows.at(-1).push(v); v = ''; } else if (c === '\n') { rows.at(-1).push(v.replace(/\r$/, '')); v = ''; rows.push([]); } else v += c;
  }
  rows.at(-1).push(v);
  return rows.map((r) => r.map((x) => x.trim())).filter((r) => r.some(Boolean));
}
export async function saveFile(name, text) {
  if (desktop) { if (await invoke('save_file', { name, text })) say(L('저장했습니다.', 'Saved.')); return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
export async function saveBytes(name, bytes, type) {
  if (desktop) { if (await invoke('save_file', { name, text: base64(bytes), bytes: true })) say(L('저장했습니다.', 'Saved.')); return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
export const today = (back = 0) => { const d = new Date(Date.now() - back * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const ago = (ms) => { const s = Math.max(0, Math.round((Date.now() - ms) / 1000)); return !ms ? L('없음', 'never') : s < 60 ? L(`${s}초 전`, `${s} s ago`) : s < 3600 ? L(`${Math.round(s / 60)}분 전`, `${Math.round(s / 60)} min ago`) : s < 86400 ? L(`${Math.round(s / 3600)}시간 전`, `${Math.round(s / 3600)} h ago`) : L(`${Math.round(s / 86400)}일 전`, `${Math.round(s / 86400)} days ago`); };
export const head = (title, tools = '') => `<header class="head"><h1>${esc(title)}</h1><span class="grow"></span>${tools}</header>`;
export { button };
