// The pages in the middle of the window when the meeting itself is not shown: home (start, join,
// schedule; what is coming and what was), the scheduled meetings, the recordings, the servers; and the
// waiting screens (joining, the waiting room).
import { getLanguage, t, formatBytes } from './i18n.js';
import { icon } from './icons.js';
import { escapeHtml } from './ui/dom.js';
import { store } from './meet/store.js';
import { CHAT_REACTIONS, PAGE_ICONS, linkify } from './panels.js';

const h = escapeHtml;
const btn = (act, glyph, label, { value = '', cls = '', text = true } = {}) => `<button class="${text ? 'button small' : 'icon-button'} ${cls}" data-act="${act}" ${value !== '' ? `data-value="${h(value)}"` : ''} title="${h(label)}" aria-label="${h(label)}">${icon(glyph)}${text ? `<span>${h(label)}</span>` : ''}</button>`;
const when = (ms) => new Date(ms).toLocaleString(getLanguage(), { dateStyle: 'medium', timeStyle: 'short' });

function head(id, extra = '') {
  return `<div class="page-head">${icon(PAGE_ICONS[id])}<div class="page-title"><h2>${h(t(`page.${id}`))}</h2><p>${h(t(`page.${id}.desc`))}</p></div>${extra}</div>`;
}

export function pageHtml(app, id) {
  const body = { home: homeHtml, team: teamHtml, schedule: scheduleHtml, recordings: recordingsHtml, servers: serversHtml }[id]?.(app) ?? homeHtml(app);
  return `<div class="page" data-page="${id}">${body}</div>`;
}

function homeHtml(app) {
  const up = app.upcoming().slice(0, 6);
  const recent = store().recent.slice(0, 8);
  const big = (act, glyph, label, tip, cls = '') => `<button class="home-action ${cls}" data-act="${act}" title="${h(tip)}">${icon(glyph, 'icon big')}<b>${h(label)}</b><small>${h(tip)}</small></button>`;
  return `${head('home')}<div class="page-scroll">
    <div class="home-actions">
      ${big('new-meeting', 'meetingNew', t('action.newMeeting'), t('home.newTip'), 'primary')}
      ${big('join', 'meetingJoin', t('action.join'), t('home.joinTip'))}
      ${big('schedule', 'schedule', t('action.schedule'), t('home.scheduleTip'))}
      ${big('share-only', 'screenShare', t('home.shareOnly'), t('home.shareOnlyTip'))}
    </div>
    <div class="home-code"><span class="search-box">${icon('meetingCode')}<input type="text" data-home-code placeholder="${h(t('home.codePlaceholder'))}" aria-label="${h(t('home.codePlaceholder'))}" spellcheck="false" /></span>${btn('join-code', 'meetingJoin', t('action.join'), { cls: 'primary' })}</div>
    <div class="page-cards">
      <section class="page-card"><h3>${icon('schedule')}<span>${h(t('home.upcoming'))}</span><span class="grow"></span>${btn('go-schedule', 'list', t('home.all'))}</h3>
        ${up.map((m) => meetingRow(app, m, true)).join('') || `<div class="row empty">${icon('calendar')}<span>${h(t('home.noUpcoming'))}</span></div>`}</section>
      <section class="page-card"><h3>${icon('recent')}<span>${h(t('home.recent'))}</span><span class="grow"></span>${recent.length ? btn('clear-recent', 'clearHistory', t('home.clearRecent')) : ''}</h3>
        ${recent.map((r) => `<div class="meeting-row"><span class="meeting-when">${icon('meetingCode')}<b>${h(r.title || r.code)}</b><small class="muted">${h(r.code)} · ${h(when(r.at))}${r.minutes ? ` · ${h(t('info.minutes', { n: r.minutes }))}` : ''}${app.desktop && r.server ? ` · ${h(r.server)}` : ''}</small></span>${r.hostKey ? btn('survey-results', 'survey', t('action.surveyResults'), { value: `${r.server}|${r.code}`, text: false }) : ''}${btn('rejoin', 'rejoin', t('home.rejoin'), { value: `${r.server}|${r.code}` })}</div>`).join('') || `<div class="row empty">${icon('info')}<span>${h(t('home.noRecent'))}</span></div>`}</section>
    </div></div>`;
}

// ───────────────────────── team chat

export const PRESENCES = ['available', 'busy', 'away', 'dnd'];
const dot = (presence) => `<span class="presence-dot ${h(presence)}" title="${h(t(`presence.${presence}`))}"></span>`;

/** One message of team chat: its text (or the box that changes it), its file, its reactions, its thread. */
function teamMsgHtml(app, ch, m, { inThread = false } = {}) {
  const tm = app.session.team;
  const st = app.state;
  const mine = m.from === tm.me;
  const head = `<div class="chat-head"><b>${h(mine ? t('chat.me') : m.name)}</b><span class="grow"></span><time>${h(when(m.at))}</time></div>`;
  const thread = !inThread && m.replies ? `<button class="team-replies" data-act="team-thread" data-value="${m.id}">${icon('reply')}<span>${h(t('team.replies', { n: m.replies }))}</span><small class="muted">${h(when(m.lastReply ?? m.at))}</small></button>` : '';
  if (m.deleted) return `<div class="team-msg deleted ${mine ? 'mine' : ''}" data-team-msg="${m.id}">${head}<div class="chat-body muted">${h(t('team.deleted'))}</div>${thread}</div>`;
  const tool = (act, glyph, key, cls = '') => btn(act, glyph, t(key), { value: m.id, text: false, cls: `tiny ${cls}` });
  const tools = `<span class="team-tools">${tool('team-react', 'emoji', 'team.react')}${inThread ? '' : tool('team-thread', 'reply', 'team.reply')}${mine && m.text ? tool('team-edit', 'edit', 'team.edit') : ''}${mine || ch.createdBy === tm.me ? tool('team-delete', 'trash', 'action.delete', 'danger') : ''}</span>`;
  const body = st.teamEditing === m.id ? `<div class="chat-edit-box"><textarea data-team-edit-text rows="2" maxlength="4000" aria-label="${h(t('team.edit'))}">${h(st.teamEditText)}</textarea><div class="chat-edit-buttons">${tool('team-edit-cancel', 'close', 'action.cancel')}${tool('team-edit-save', 'check', 'chat.editSave', 'primary-icon')}</div></div>`
    : m.text ? `<div class="chat-body">${linkify(m.text)}${m.edited ? `<small class="chat-edited">${h(t('chat.edited'))}</small>` : ''}</div>` : '';
  const file = m.file ? `<button class="chat-file" data-act="team-download" data-value="${h(JSON.stringify(m.file))}" title="${h(t('chat.download'))}">${icon('fileTransfer')}<span>${h(m.file.name)}</span><small>${h(formatBytes(m.file.size))}</small></button>` : '';
  const who = (keys) => keys.map((k) => (k === tm.me ? t('chat.me') : tm.users.get(k)?.name ?? '?')).join(', ');
  const chips = Object.entries(m.reactions ?? {}).filter(([, keys]) => keys?.length).map(([e, keys]) => `<button class="chat-reaction ${keys.includes(tm.me) ? 'mine' : ''}" data-act="team-reaction" data-value="${m.id} ${h(e)}" title="${h(who(keys))}" aria-label="${h(`${e} ${keys.length}`)}"><span>${e}</span><b>${keys.length}</b></button>`).join('');
  const picker = st.teamReactFor === m.id ? `<div class="chat-react-picker" role="group" aria-label="${h(t('team.react'))}">${CHAT_REACTIONS.map((e) => `<button data-act="team-reaction" data-value="${m.id} ${h(e)}" aria-label="${h(e)}">${e}</button>`).join('')}</div>` : '';
  return `<div class="team-msg ${mine ? 'mine' : ''}" data-team-msg="${m.id}">${head}${tools}${body}${file}${chips || picker ? `<div class="chat-reactions">${chips}${picker}</div>` : ''}${thread}</div>`;
}

/** The thread that is open, beside the conversation. */
function threadHtml(app, ch) {
  const th = app.session.team.thread;
  if (!th || th.channel !== ch.id) return '';
  return `<aside class="team-thread" data-team-thread="${th.id}" aria-label="${h(t('team.thread'))}">
    <div class="team-conv-head">${icon('reply')}<b>${h(t('team.thread'))}</b><span class="grow"></span>${btn('team-thread-close', 'close', t('team.threadClose'), { text: false })}</div>
    <div class="team-msgs" data-thread-body>${th.messages.map((m) => teamMsgHtml(app, ch, m, { inThread: true })).join('')}</div>
    <div class="team-compose"><textarea data-thread-text rows="2" maxlength="4000" placeholder="${h(t('team.threadPlaceholder'))}" aria-label="${h(t('team.threadPlaceholder'))}">${h(app.state.threadDraft ?? '')}</textarea>${btn('team-file', 'attach', t('team.attach'), { value: th.id, text: false })}${btn('thread-send', 'send', t('chat.send'), { text: false, cls: 'primary-icon' })}</div>
  </aside>`;
}

/** Team chat: channels, direct messages and the people on the server (left); the conversation (right). */
function teamHtml(app) {
  const s = app.session;
  const tm = s.team;
  if (!tm?.open) return `${head('team')}<div class="page-scroll"><div class="row empty">${icon('hourglass')}<span>${h(t(s.conn.state === 'open' ? 'team.opening' : 'conn.off'))}</span></div></div>`;
  const st = app.state;
  const status = `<label class="team-status">${dot(tm.status)}<select data-team-status aria-label="${h(t('team.status'))}" title="${h(t('team.status'))}">${PRESENCES.map((x) => `<option value="${x}" ${tm.status === x ? 'selected' : ''}>${h(t(`presence.${x}`))}</option>`).join('')}</select></label>`;
  const all = [...tm.channels.values()];
  const recentFirst = (a, b) => (b.last?.at ?? 0) - (a.last?.at ?? 0);
  const row = (c) => {
    const unread = s.teamUnread(c.id);
    const other = c.kind === 'dm' ? tm.users.get(c.members.find((k) => k !== tm.me)) : null;
    return `<button class="team-row ${st.teamOpen === c.id ? 'active' : ''} ${unread ? 'unread' : ''}" data-act="team-open" data-value="${c.id}" title="${h(s.teamTitle(c))}">${other ? dot(other.presence) : icon(c.public ? 'hash' : 'lock')}<span class="team-row-name">${h(s.teamTitle(c))}</span>${unread ? `<span class="nav-count live">${unread}</span>` : ''}</button>`;
  };
  const channels = all.filter((c) => c.kind === 'channel').sort((a, b) => a.name.localeCompare(b.name));
  const dms = all.filter((c) => c.kind === 'dm').sort(recentFirst);
  const q = (st.teamFilter ?? '').toLowerCase();
  const order = { available: 0, meeting: 1, busy: 2, away: 3, dnd: 4, offline: 5 };
  const people = [...tm.users.values()].filter((u) => u.key !== tm.me && (!q || u.name.toLowerCase().includes(q) || (u.email ?? '').toLowerCase().includes(q)))
    .sort((a, b) => (order[a.presence] ?? 9) - (order[b.presence] ?? 9) || a.name.localeCompare(b.name));
  const list = `<aside class="team-list" data-team-list>
    <h3>${icon('hash')}<span>${h(t('team.channels'))}</span><span class="grow"></span>${btn('team-new', 'plus', t('team.newChannel'), { text: false })}</h3>
    ${channels.map(row).join('') || `<div class="row empty small">${h(t('team.noChannels'))}</div>`}
    <h3>${icon('chat')}<span>${h(t('team.direct'))}</span></h3>
    ${dms.map(row).join('') || `<div class="row empty small">${h(t('team.noDirect'))}</div>`}
    <h3>${icon('users')}<span>${h(t('team.people'))}</span><span class="nav-count">${people.length}</span></h3>
    <span class="search-box compact">${icon('search')}<input type="search" data-team-search value="${h(st.teamFilter ?? '')}" placeholder="${h(t('team.search'))}" aria-label="${h(t('team.search'))}" /></span>
    ${people.map((u) => `<div class="team-person" data-team-person="${h(u.key)}">${dot(u.presence)}<span class="team-row-name" title="${h(u.email || u.name)}">${h(u.name)}<small class="muted">${h(t(`presence.${u.presence}`))}</small></span>${btn('team-dm', 'chat', t('team.message'), { value: u.key, text: false })}</div>`).join('') || `<div class="row empty small">${h(t('team.noPeople'))}</div>`}
  </aside>`;
  const ch = tm.channels.get(st.teamOpen);
  let conv;
  if (!ch) conv = `<section class="team-conv empty">${icon('chat', 'icon big')}<p>${h(t('team.pick'))}</p></section>`;
  else {
    const msgs = tm.messages.get(ch.id);
    const body = msgs === undefined ? `<div class="row empty">${icon('hourglass')}<span>${h(t('team.loading'))}</span></div>`
      : msgs.map((m) => teamMsgHtml(app, ch, m)).join('') || `<div class="row empty">${icon('chat')}<span>${h(t('team.noMessages'))}</span></div>`;
    const members = ch.kind === 'channel' ? `<small class="muted">${h(t(ch.public ? 'team.public' : 'team.private'))} · ${h(t('team.members', { n: ch.members.length }))}</small>` : '';
    conv = `<section class="team-conv" data-team-conv="${ch.id}">
      <div class="team-conv-head">${btn('team-back', 'chevronLeft', t('team.back'), { text: false, cls: 'team-back' })}${icon(ch.kind === 'dm' ? 'chat' : ch.public ? 'hash' : 'lock')}<b>${h(s.teamTitle(ch))}</b>${members}<span class="grow"></span>
        ${btn('team-meet', 'meetingNew', t('team.meetNow'), { value: ch.id })}
        ${ch.kind === 'channel' ? `${btn('team-add', 'userAdd', t('team.addPerson'), { value: ch.id, text: false })}${btn('team-leave', 'exit', t('team.leave'), { value: ch.id, text: false, cls: 'danger' })}` : ''}</div>
      <div class="team-msgs" data-team-body>${tm.more.get(ch.id) ? `<div class="team-more">${btn('team-more', 'history', t('team.older'), { value: ch.id })}</div>` : ''}${body}</div>
      <div class="team-compose"><textarea data-team-text rows="2" maxlength="4000" placeholder="${h(t('team.placeholder', { name: s.teamTitle(ch) }))}" aria-label="${h(t('team.placeholder', { name: s.teamTitle(ch) }))}">${h(st.teamDraft ?? '')}</textarea>${btn('team-file', 'attach', t('team.attach'), { text: false })}${btn('team-send', 'send', t('chat.send'), { cls: 'primary' })}</div>
    </section>${threadHtml(app, ch)}`;
  }
  return `${head('team', status)}<div class="team-layout ${ch ? 'has-conv' : ''} ${ch && tm.thread?.channel === ch.id ? 'has-thread' : ''}">${list}${conv}</div>`;
}

function meetingRow(app, m, compact = false) {
  const repeat = m.repeat && m.repeat !== 'none' ? ` · ${t(`repeat.${m.repeat}`)}` : '';
  const soon = m.next - Date.now() < 15 * 60000;
  return `<div class="meeting-row ${soon ? 'soon' : ''}"><span class="meeting-when">${icon(soon ? 'liveDot' : 'calendar')}<b>${h(m.title)}</b><small class="muted">${h(m.repeat === 'always' ? t('repeat.always') : when(m.next))} · ${h(t('info.minutes', { n: m.minutes }))}${h(repeat)} · ${h(m.code)}${app.desktop && m.server ? ` · ${h(m.server)}` : ''}</small></span>
    ${btn('start-scheduled', 'play', t('schedule.start'), { value: `${m.server}|${m.code}`, cls: soon ? 'primary' : '' })}
    ${btn('invite-scheduled', 'invite', t('action.invite'), { value: `${m.server}|${m.code}`, text: !compact })}
    ${(m.settings?.registration ?? 'off') !== 'off' ? btn('registrants-scheduled', 'register', t('reg.registrants'), { value: `${m.server}|${m.code}`, text: false }) : ''}
    ${compact ? '' : `${btn('edit-scheduled', 'edit', t('action.edit'), { value: `${m.server}|${m.code}`, text: false })}${app.desktop ? btn('ics-scheduled', 'calendarAdd', t('invite.calendar'), { value: `${m.server}|${m.code}`, text: false }) : ''}${btn('delete-scheduled', 'trash', t('action.delete'), { value: `${m.server}|${m.code}`, text: false, cls: 'danger' })}`}</div>`;
}

function scheduleHtml(app) {
  const list = app.upcoming();
  const past = store().scheduled.filter((m) => !list.includes(m) && !list.some((x) => x.code === m.code && x.server === m.server));
  return `${head('schedule', `${btn('calendar-feed', 'calendarSync', t('cal.subscribe'))}${btn('schedule', 'plus', t('action.schedule'), { cls: 'primary' })}`)}<div class="page-scroll">
    <div class="page-cards one">
      <section class="page-card"><h3>${icon('schedule')}<span>${h(t('schedule.upcoming'))}</span><span class="nav-count">${list.length}</span></h3>
        ${list.map((m) => meetingRow(app, m)).join('') || `<div class="row empty">${icon('calendar')}<span>${h(t('home.noUpcoming'))}</span></div>`}</section>
      ${past.length ? `<section class="page-card"><h3>${icon('recent')}<span>${h(t('schedule.past'))}</span></h3>${past.map((m) => `<div class="meeting-row past"><span class="meeting-when">${icon('calendar')}<b>${h(m.title)}</b><small class="muted">${h(when(m.start))} · ${h(m.code)}</small></span>${btn('delete-scheduled', 'trash', t('action.delete'), { value: `${m.server}|${m.code}`, text: false, cls: 'danger' })}</div>`).join('')}</section>` : ''}
    </div></div>`;
}

/** The cloud recordings of the meetings this window hosted (on the server it is connected to). */
function cloudHtml(app) {
  const list = app.state.cloud;
  return `<section class="page-card" data-cloud-list><h3>${icon('cloudRecord')}<span>${h(t('cloud.title'))}</span><span class="nav-count">${list?.length ?? 0}</span><span class="grow"></span>${btn('cloud-refresh', 'refresh', t('action.refresh'), { text: false })}</h3>
    ${list === null || list === undefined ? `<div class="row empty">${icon('hourglass')}<span>${h(t('cloud.loading'))}</span></div>`
      : list.map((r) => `<div class="recording-row" data-cloud-id="${h(r.id)}"><span class="meeting-when">${icon(r.live ? 'liveDot' : 'cloudRecord')}<b>${h(r.title || r.code)}</b><small class="muted">${h(when(r.startedAt))} · ${h(formatBytes(r.bytes))} · ${h(r.code)} · ${h(r.by)}</small></span>
        ${btn('cloud-download', 'download', t('cloud.download'), { value: r.id })}
        ${btn('cloud-text', 'transcript', t('cloud.text'), { value: r.id, text: false })}
        ${btn('cloud-more', 'captions', t('cloud.more'), { value: r.id, text: false })}
        ${btn('cloud-copy', 'linkCopy', t('cloud.copyLink'), { value: r.id, text: false })}
        ${r.live ? '' : btn('cloud-delete', 'trash', t('action.delete'), { value: r.id, text: false, cls: 'danger' })}</div>`).join('') || `<div class="row empty">${icon('cloudRecord')}<span>${h(t('cloud.empty'))}</span></div>`}
    <div class="page-note">${icon('info')}<span>${h(t('cloud.note'))}</span></div></section>`;
}

function recordingsHtml(app) {
  if (!app.desktop) {
    return `${head('recordings')}<div class="page-scroll"><div class="page-cards one">${cloudHtml(app)}<div class="page-note">${icon('info')}<span>${h(t('recordings.browser'))}</span></div></div></div>`;
  }
  const r = app.state.recordings;
  const items = r?.items ?? [];
  return `${head('recordings', `${btn('recordings-refresh', 'refresh', t('action.refresh'), { text: false })}${btn('recordings-folder', 'folderOpen', t('recordings.openFolder'))}`)}<div class="page-scroll">
    <p class="muted small">${icon('folder')} ${h(r?.root ?? '')}</p>
    <div class="page-cards one"><section class="page-card"><h3>${icon('recordings')}<span>${h(t('recordings.local'))}</span><span class="nav-count">${items.length}</span></h3>
      ${items.map((x) => `<div class="recording-row"><span class="meeting-when">${icon('recordings')}<b>${h(x.name)}</b><small class="muted">${h(when(x.modified))} · ${h(formatBytes(x.size))} · ${h(x.files.map((f) => f.name).join(', '))}</small></span>
        ${x.files.filter((f) => /\.(webm|mp4|mkv)$/i.test(f.name)).map((f) => btn('open-path', 'play', t('recordings.play'), { value: f.path })).join('')}
        ${btn('reveal-path', 'folderOpen', t('recordings.reveal'), { value: x.path, text: false })}
        ${btn('recording-rename', 'rename', t('action.rename'), { value: x.path, text: false })}
        ${btn('recording-delete', 'trash', t('action.delete'), { value: x.path, text: false, cls: 'danger' })}</div>`).join('') || `<div class="row empty">${icon('record')}<span>${h(t('recordings.empty'))}</span></div>`}
    </section>${cloudHtml(app)}</div></div>`;
}

function serversHtml(app) {
  if (!app.desktop) {
    const c = app.session.conn;
    return `${head('servers')}<div class="page-scroll"><div class="page-cards one"><section class="page-card"><h3>${icon('server')}<span>${h(c.server || location.host)}</span></h3>
      <div class="page-note">${icon('info')}<span>${h(t('servers.browser', { host: location.host }))}</span></div></section></div></div>`;
  }
  const s = store();
  const st = app.state;
  const current = app.session.conn;
  return `${head('servers', btn('discover', 'radarScan', t('servers.discover')))}<div class="page-scroll">
    <div class="home-code"><span class="search-box">${icon('serverList')}<input type="text" data-server-add placeholder="${h(t('servers.addPlaceholder'))}" aria-label="${h(t('servers.addPlaceholder'))}" spellcheck="false" /></span>${btn('server-add', 'plus', t('servers.add'), { cls: 'primary' })}</div>
    <div class="page-cards one">
      <section class="page-card"><h3>${icon('serverList')}<span>${h(t('servers.saved'))}</span><span class="nav-count">${s.servers.length}</span></h3>
        ${s.servers.map((x) => {
          const on = current.address === x.address && current.state === 'open';
          return `<div class="server-row ${on ? 'on' : ''}"><span class="meeting-when">${icon(on ? 'liveDot' : 'server')}<b>${h(x.name || x.address)}${s.lastServer === x.address ? ` <small class="badge info">${h(t('servers.default'))}</small>` : ''}</b><small class="muted mono" title="${h(x.fingerprint)}">${h(x.address)} · ${h(x.fingerprint ? `${x.fingerprint.slice(0, 23)}…` : t('servers.noCert'))}</small></span>
          ${on ? btn('disconnect', 'unlink', t('conn.disconnect')) : btn('server-connect', 'link', t('servers.connect'), { value: x.address, cls: 'primary' })}
          ${btn('server-default', 'star', t('servers.makeDefault'), { value: x.address, text: false })}
          ${btn('server-admin', 'admin', t('servers.admin'), { value: x.address, text: false })}
          ${btn('server-forget', 'trash', t('servers.forget'), { value: x.address, text: false, cls: 'danger' })}</div>`;
        }).join('') || `<div class="row empty">${icon('info')}<span>${h(t('servers.none'))}</span></div>`}</section>
      <section class="page-card"><h3>${icon('radarScan')}<span>${h(t('servers.lan'))}</span>${st.discovering ? `<span class="muted small">${h(t('servers.searching'))}</span>` : ''}</h3>
        ${st.lan.map((l) => `<div class="server-row"><span class="meeting-when">${icon('network')}<b>${h(l.name)}</b><small class="muted mono">${h(l.address)} · v${h(l.version ?? '')}</small></span>${btn('server-connect', 'link', t('servers.connect'), { value: l.address })}</div>`).join('') || `<div class="row empty">${icon('info')}<span>${h(t('servers.lanNone'))}</span></div>`}</section>
      <section class="page-card"><h3>${icon('info')}<span>${h(t('servers.howTitle'))}</span></h3><div class="page-note">${icon('server')}<span>${h(t('servers.how'))}</span></div></section>
    </div></div>`;
}

/** Joining, or in the waiting room: one's own camera and the reason. */
export function waitingHtml(app) {
  const s = app.session;
  const waiting = s.phase === 'waiting';
  const reason = { host: 'waiting.forHost', practice: 'waiting.forWebinar' }[s.waiting?.reason] ?? 'waiting.forAdmit';
  return `<div class="waiting-screen">
    <div class="waiting-card">
      ${icon(waiting ? 'waitingRoom' : 'hourglass', 'icon huge')}
      <h2>${h(s.title || s.code)}</h2>
      <p>${h(waiting ? t(reason) : t('waiting.joining'))}</p>
      ${waiting && s.waiting?.message ? `<div class="waiting-message" data-waiting-message>${icon('info')}<p>${h(s.waiting.message)}</p></div>` : ''}
      ${waiting && s.waiting?.chat?.length ? `<div class="waiting-chat" data-waiting-chat><div class="section-title">${icon('chat')}<span>${h(t('waiting.fromHost'))}</span></div>${s.waiting.chat.map((c) => `<div class="waiting-chat-msg"><b>${h(c.name)}</b><span>${h(c.text)}</span></div>`).join('')}</div>` : ''}
      <div class="waiting-dots"><i></i><i></i><i></i></div>
      <button class="button danger" data-act="leave-now">${icon('leaveCall')}<span>${h(t('waiting.leave'))}</span></button>
    </div></div>`;
}
