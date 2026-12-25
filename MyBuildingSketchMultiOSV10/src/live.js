// Several people on one building at once: what I change goes to the server a moment later, what
// others change comes in without disturbing my own steps back.
import { ask } from './engine.js';
import { L, problem } from './i18n.js';
import { icon } from './icons.js';
import { esc, $, dialog, say } from './ui.js';
import { text } from './share.js';

const COLOURS = ['#c2410c', '#0f766e', '#7c3aed', '#be185d', '#1d4ed8', '#4d7c0f'];
/** Everybody has a colour of their own that stays while people come and go. */
export const colourOf = (id) => COLOURS[[...id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % COLOURS.length];
let on = null;
export const live = () => on;

async function call(o, what, more = {}, signal) {
  const r = await fetch(`${o.url}/live/${encodeURIComponent(o.room)}/${what}`, { method: 'POST', body: JSON.stringify({ key: o.key, id: o.id, name: o.name, at: o.at, ...more }), signal });
  const v = await r.json().catch(() => ({ error: `${r.status}` }));
  if (!r.ok) throw Object.assign(new Error(v.error ?? String(r.status)), { status: r.status });
  return v;
}
const at = (app) => ({ level: app.level, ids: [...app.selected].slice(0, 200) });

export async function enter(app, { url, room, key, name }, fresh) {
  const o = { url: url.replace(/\/+$/, ''), room, key, name, id: crypto.randomUUID(), people: [], at: at(app) };
  const r = await call(o, 'open', fresh ? { text: text(), new: true } : {});
  if (!fresh) ask('open', { text: r.text });
  ask('share', { on: true });
  on = Object.assign(o, { rev: r.rev, stir: r.stir, people: r.people, text: fresh ? text() : r.text });
  app.keep({ live: { url: o.url, room, name } });
  if (fresh) app.changed({ quiet: true, saved: app.saved }); else app.opened();
  listen(app, o);
}
export function stop(app) {
  if (!on) return;
  const o = on;
  on = null;
  clearTimeout(o.timer);
  o.ear?.abort();
  ask('share', { on: false });
  // What was changed in the last moment still goes out.
  Promise.resolve(o.sending).then(() => (o.dirty ? send(app, o) : null)).then(() => call(o, 'leave')).catch(() => {});
  app.plan.others = [];
  app.status();
}
/** Something was changed here. */
export function changed(app) {
  if (!on) return;
  on.dirty = true;
  clearTimeout(on.timer);
  on.timer = setTimeout(() => send(app, on), 350);
}
/** The choice or the level is another one: the others see it. */
export function moved(app) {
  if (!on) return;
  const now = at(app);
  if (JSON.stringify(now) === JSON.stringify(on.at)) return;
  on.at = now;
  clearTimeout(on.nudge);
  on.nudge = setTimeout(() => on?.ear?.abort(), 250);
}

function take(app, o, r) {
  if (r.text && r.rev > o.rev) {
    if (on === o) { ask('absorb', { base: o.text, theirs: r.text }); app.changed({ quiet: true }); }
    o.text = r.text;
  }
  o.rev = Math.max(o.rev, r.rev);
}
function send(app, o) {
  if (!o || !o.dirty) return o?.sending;
  if (o.sending) { o.timer = setTimeout(() => send(app, o), 100); return o.sending; }
  o.dirty = false;
  const mine = text();
  o.sending = call(o, 'push', { rev: o.rev, text: mine }).then((r) => {
    // From here on the base is what I sent; the answer holds the work of the others as well.
    o.text = mine;
    if (r.text) take(app, o, r); else o.rev = r.rev;
    if (r.both?.length && on === o) say(L(`다른 사람도 고친 ${r.both.length}곳은 내 것이 남았습니다.`, `Mine was kept in ${r.both.length} places somebody else changed too.`));
  }).catch((e) => { o.dirty = true; if (e.status === 409) again(app, o); else if (e.status) lost(app, e); else o.timer = setTimeout(() => send(app, o), 2000); }).finally(() => { o.sending = null; });
  return o.sending;
}
/** Too far behind: take the room as it is and put my changes on top. */
async function again(app, o) {
  try { const r = await call(o, 'open'); if (on !== o) return; take(app, o, { ...r, rev: Math.max(r.rev, o.rev + 1) }); o.rev = r.rev; changed(app); } catch (e) { lost(app, e); }
}
function lost(app, e) { if (!on) return; stop(app); say(`${L('함께 작업이 끊겼습니다.', 'Working together has ended.')} ${problem(e)}`, true); }

async function listen(app, o) {
  while (on === o) {
    o.ear = new AbortController();
    try {
      const r = await call(o, 'wait', { rev: o.rev, stir: o.stir, people: o.people }, o.ear.signal);
      while (o.sending) await o.sending;
      if (on !== o) return;
      take(app, o, r);
      o.stir = r.stir; o.people = r.people; o.away = false;
      show(app);
    } catch (e) {
      if (e.name === 'AbortError') continue;
      if (e.status) { lost(app, e); return; }
      // The network is away for a moment: go on working, it catches up later.
      o.away = true; show(app);
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
}
export function show(app) {
  app.plan.others = on ? on.people.filter((p) => p.at?.level === app.level).map((p) => ({ name: p.name, color: colourOf(p.id), ids: new Set(p.at.ids ?? []) })) : [];
  app.plan.draw();
  app.status();
}
export const badge = () => (on ? `<button type="button" class="people" data-act="live" title="${L('함께 작업', 'Working together')}">${icon('live')}<span>${on.away ? L('연결을 기다립니다…', 'Waiting for the network…') : `${esc(on.room)} · ${on.people.length + 1}`}</span>${on.people.map((p) => `<i style="background:${colourOf(p.id)}">${esc(p.name || '?')}</i>`).join('')}</button>` : '');

export async function panel(app) {
  if (on) {
    const r = await dialog({
      id: 'live', icon: 'live', title: L('함께 작업', 'Working together'), width: 520,
      body: `<dl><dt>${L('방', 'Room')}</dt><dd>${esc(on.room)}</dd><dt>${L('서버', 'Server')}</dt><dd>${esc(on.url)}</dd></dl><h3>${L('여기 있는 사람', 'Who is here')}</h3><ul class="plain"><li>${esc(on.name)} (${L('나', 'me')})</li>${on.people.map((p) => `<li><i class="dot" style="background:${colourOf(p.id)}"></i>${esc(p.name)} — ${esc(app.state.levels.find((l) => l.id === p.at?.level)?.name ?? '')}</li>`).join('')}</ul>`,
      buttons: [['leave', 'close', L('방에서 나가기', 'Leave the room')], ['ok', 'check', L('계속하기', 'Go on'), true]],
    });
    if (r === 'leave') stop(app);
    return;
  }
  const s = app.s.live ?? {};
  const here = location.protocol.startsWith('http') && !window.__TAURI__ ? location.origin : 'http://127.0.0.1:8717';
  const f = (k, label, v, more = '') => `<label class="field"><span>${label}</span><input data-l="${k}" value="${esc(v)}" ${more}></label>`;
  await dialog({
    id: 'live', icon: 'live', title: L('함께 작업', 'Working together'), width: 580,
    body: `<p class="note">${icon('info')}<span>${L('같은 방에 들어온 사람들이 한 건물을 함께 고칩니다. 건물은 아래 서버로만 보냅니다. 이 프로그램의 웹 서버가 방을 엽니다.', 'People in the same room work on one building. It is sent only to the server below; the web server of this program opens the rooms.')}</span></p>${f('url', L('서버 주소', 'Server'), s.url ?? here, 'spellcheck="false"')}${f('room', L('방 이름 (영문·숫자)', 'Room (letters, digits)'), s.room ?? 'team', 'maxlength="64" spellcheck="false"')}${f('key', L('방 열쇠 (4자 이상)', 'Key (4 or more)'), '', 'type="password" autocomplete="off"')}${f('name', L('내 이름', 'My name'), s.name ?? app.me(), 'maxlength="40"')}${window.__TAURI__ ? `<div class="field"><span></span><button type="button" class="btn" data-host>${icon('home')}<span>${L('이 컴퓨터에서 서버 열기', 'Open a server on this computer')}</span></button></div>` : ''}<p class="error" data-error></p>`,
    buttons: [['cancel', 'close', L('취소', 'Cancel')], ['start', 'plus', L('이 건물로 방 만들기', 'New room with this building')], ['join', 'door', L('방에 들어가기', 'Join the room'), true]],
    mount: (box) => {
      $('[data-host]', box)?.addEventListener('click', async () => { const p = $('[data-error]', box); try { const list = await window.__TAURI__.core.invoke('host_rooms'); $('[data-l=url]', box).value = list[0]; p.textContent = ''; say(L(`열었습니다. 다른 사람은 ${list.join(' 또는 ')} 로 들어옵니다.`, `Open. Others come in through ${list.join(' or ')}.`)); } catch (e) { p.textContent = problem(e); } });
    },
    press: async (b, box) => {
      if (b === 'cancel') return true;
      const v = Object.fromEntries([...box.querySelectorAll('[data-l]')].map((i) => [i.dataset.l, i.value.trim()]));
      const fail = (t) => { $('[data-error]', box).textContent = t; return false; };
      if (!/^https?:\/\/[^/]+/.test(v.url)) return fail(L('서버 주소는 http:// 나 https:// 로 시작합니다.', 'The address starts with http:// or https://.'));
      if (!/^[\w-]+$/.test(v.room) || v.key.length < 4) return fail(L('방 이름은 영문·숫자, 열쇠는 네 글자 이상입니다.', 'The room has letters and digits, the key four letters or more.'));
      if (b === 'join' && !(await app.leave())) return false;
      try { await enter(app, v, b === 'start'); say(L('방에 들어왔습니다.', 'You are in the room.')); return true; } catch (e) { return fail(e.status ? problem(e) : L('서버에 닿지 않습니다.', 'The server cannot be reached.')); }
    },
  });
}
