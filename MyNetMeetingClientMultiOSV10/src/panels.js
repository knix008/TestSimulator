// What the side and bottom panels show. Left: the pages and, in a meeting, the people (waiting room,
// in the meeting, the breakout rooms), each part folds and opens. Right: chat, polls, questions,
// breakout rooms, shared notes, the meeting's information. Bottom: log, transcript, transfers,
// connection statistics. Buttons carry data-act (app.js onAct) and data-value.
import { getLanguage, t, formatBytes } from './i18n.js';
import { icon } from './icons.js';
import { escapeHtml } from './ui/dom.js';
import { colorOf, initialsOf } from './meet/stage.js';
import { toHosts } from './meet/session.js';
import { speechSupported } from './meet/captions.js';
import { isImage, previewHtml } from './meet/chatimages.js';

const h = escapeHtml;
const time = (ms) => new Date(ms).toLocaleTimeString(getLanguage(), { hour: '2-digit', minute: '2-digit' });
const btn = (act, glyph, label, { value = '', cls = '', text = false, disabled = false } = {}) => `<button class="${text ? 'button small' : 'icon-button'} ${cls}" data-act="${act}" ${value !== '' ? `data-value="${h(value)}"` : ''} title="${h(label)}" aria-label="${h(label)}" ${disabled ? 'disabled' : ''}>${icon(glyph)}${text ? `<span>${h(label)}</span>` : ''}</button>`;
export const avatar = (p, size = '') => `<span class="avatar ${size}" style="background:${colorOf(p.id)}">${h(initialsOf(p.name))}</span>`;
export const PAGE_ICONS = { home: 'home', team: 'teamChat', meeting: 'meetingInfo', schedule: 'schedule', recordings: 'recordings', servers: 'serverList' };
const RIGHT_ICONS = { chat: 'chat', polls: 'poll', qa: 'qa', rooms: 'breakout', notes: 'notes', info: 'info' };
export const RIGHT_TAB_ICONS = RIGHT_ICONS;
const STATUS = [['yes', '✅'], ['no', '❌'], ['slower', '🐢'], ['faster', '🐇'], ['away', '🌙'], ['coffee', '☕']];
export const STATUS_LIST = STATUS;

/** A part of a panel that folds: its head toggles it (settings.folded). */
function section(app, id, glyph, title, body, { count = null, tools = '' } = {}) {
  const folded = Boolean(app.state.settings.folded?.[id]);
  return `<div class="panel-section fold-section ${folded ? 'folded' : ''}" data-section="${id}">
    <h3><button class="fold-head" data-act="fold" data-value="${id}" aria-expanded="${!folded}" title="${h(t(folded ? 'panel.unfold' : 'panel.fold'))}">${icon(folded ? 'caretRight' : 'caretDown', 'icon caret')}${icon(glyph)}<span>${h(title)}</span>${count !== null ? `<span class="nav-count">${count}</span>` : ''}</button>${tools}</h3>
    ${folded ? '' : `<div class="section-body">${body}</div>`}</div>`;
}

// ───────────────────────── left

export function leftHtml(app) {
  const s = app.session;
  const st = app.state;
  const nav = section(app, 'pages', 'menu', t('panel.pages'), `<div class="view-list">${app.pages().map((id) => `<button class="view-button ${!st.showStart && st.settings.page === id ? 'active' : ''}" data-command="page:${id}" title="${h(t(`page.${id}.desc`))}">${icon(PAGE_ICONS[id])}<span>${h(t(`page.${id}`))}</span>${id === 'meeting' && s.inMeeting ? `<span class="nav-count live">${icon('liveDot')}</span>` : ''}${id === 'schedule' ? `<span class="nav-count">${app.upcoming().length}</span>` : ''}</button>`).join('')}</div>`);
  if (!s.inMeeting) {
    return `${nav}${section(app, 'profile', 'user', t('panel.profile'), `<div class="profile-row">${avatar({ id: 1, name: app.profileName() }, 'big')}<div><b>${h(app.profileName())}</b><small class="muted">${h(t(s.conn.state === 'open' ? 'conn.open' : 'conn.off'))}${s.conn.server ? ` · ${h(s.conn.server)}` : ''}</small></div>${btn('rename-self', 'edit', t('action.rename'))}</div>`)}
      <div class="panel-hint">${icon('info')}<span>${h(t('panel.idleHint'))}</span></div>`;
  }
  const people = [...s.people.values()];
  const waiting = people.filter((p) => p.waiting);
  const present = people.filter((p) => !p.waiting);
  const q = st.peopleFilter.toLowerCase();
  const match = (p) => !q || p.name.toLowerCase().includes(q);
  const order = (a, b) => roleRank(a, s.myId) - roleRank(b, s.myId) || (a.handAt || Infinity) - (b.handAt || Infinity) || a.name.localeCompare(b.name);
  const mod = s.isMod;
  const tools = mod ? `${btn('mute-all', 'muteAll', t('host.muteAll'))}${btn('lower-hands', 'hand', t('host.lowerHands'))}` : '';
  const search = `<span class="search-box compact people-search">${icon('search')}<input type="search" data-people-search value="${h(st.peopleFilter)}" placeholder="${h(t('people.search'))}" aria-label="${h(t('people.search'))}" /></span>`;
  const waitingPart = mod && waiting.length ? section(app, 'waiting', 'waitingRoom', t('people.waiting'), `<div class="people-list">${waiting.filter(match).map((p) => `<div class="person-row waiting">${avatar(p)}<span class="person-name">${h(p.name)}</span>${btn('admit', 'admit', t('host.admit'), { value: p.id, cls: 'ok' })}${btn('deny', 'reject', t('host.deny'), { value: p.id, cls: 'danger' })}</div>`).join('')}</div>`, { count: waiting.length, tools: `${btn('waiting-chat', 'chat', t('waiting.messageAll'))}${btn('admit-all', 'accept', t('host.admitAll'), { text: true })}` }) : '';
  const rooms = s.m?.breakout;
  let presentPart;
  if (rooms?.open && rooms.rooms.length) {
    const groups = [{ id: 0, name: t('rooms.main') }, ...rooms.rooms];
    presentPart = groups.map((r) => {
      const list = present.filter((p) => p.room === r.id && match(p)).sort(order);
      if (!list.length && r.id !== 0 && !mod) return '';
      return section(app, `room-${r.id}`, r.id ? 'breakout' : 'home', r.id ? t('rooms.room', { name: r.name }) : r.name, `<div class="people-list">${list.map((p) => personRow(app, p)).join('') || `<div class="row empty small">${h(t('rooms.empty'))}</div>`}</div>`, { count: list.length });
    }).join('');
  } else {
    presentPart = section(app, 'present', 'users', t('people.inMeeting'), `<div class="people-list">${present.filter(match).sort(order).map((p) => personRow(app, p)).join('')}</div>`, { count: s.m?.settings?.maxPeople ? `${present.length} / ${s.m.settings.maxPeople}` : present.length, tools });
  }
  // A webinar: how many attendees watch (the attendees do not see one another).
  const attend = s.m?.settings?.webinar ? `<div class="panel-section webinar-count" data-attendees>${icon('webinar')}<span>${h(t('webinar.attendees', { n: s.m.attendees ?? 0 }))}</span></div>` : '';
  return `${nav}<div class="panel-section people-tools">${search}</div>${attend}${waitingPart}${presentPart}`;
}

function roleRank(p, me) {
  if (p.id === me) return 0;
  return { host: 1, cohost: 2, participant: 3, viewer: 4 }[p.role] ?? 5;
}

function personRow(app, p) {
  const s = app.session;
  const me = p.id === s.myId;
  const speaking = s.speaking.has(p.id);
  const marks = `${p.handAt ? '<span class="mark hand" title="✋">✋</span>' : ''}${p.status ? `<span class="mark">${STATUS.find(([k]) => k === p.status)?.[1] ?? ''}</span>` : ''}${p.screen ? icon('screenShare', 'icon mark-icon') : ''}${p.companion ? icon('companion', 'icon mark-icon') : ''}${p.device === 'web' ? icon('web', 'icon mark-icon') : ''}${p.device === 'phone' ? `<span class="mark-phone" title="${h(t('phone.caller'))}">${icon('phone', 'icon mark-icon')}</span>` : ''}${p.id === s.m?.bridge && s.m?.bridge ? `<span title="${h(t('phone.bridge'))}">${icon('phoneBridge', 'icon mark-icon')}</span>` : ''}`;
  const role = p.role !== 'participant' ? `<small class="role-badge ${p.role}">${h(t(`role.${p.role}`))}</small>` : '';
  return `<div class="person-row ${speaking ? 'speaking' : ''} ${me ? 'me' : ''}" data-person="${p.id}">
    ${avatar(p)}<span class="person-name" title="${h(p.name)}">${h(me ? t('tile.you', { name: p.name }) : p.name)}</span>${role}${marks}
    <span class="person-media">${icon(p.audio ? 'mic' : 'micOff', `icon ${p.audio ? '' : 'off'}`)}${icon(p.video ? 'camera' : 'cameraOff', `icon ${p.video ? '' : 'off'}`)}</span>
    ${btn('person-menu', 'more', t('tile.more'), { value: p.id })}</div>`;
}

// ───────────────────────── right

export function rightTabs(app) {
  if (!app.session.inMeeting) return ['info'];
  // Polls, questions and notes go through the server: not in an end-to-end encrypted meeting.
  return app.session.e2ee ? ['chat', 'rooms', 'info'] : ['chat', 'polls', 'qa', 'rooms', 'notes', 'info'];
}

export function rightHtml(app) {
  const s = app.session;
  const tabs = rightTabs(app);
  const tab = tabs.includes(app.state.settings.rightTab) ? app.state.settings.rightTab : tabs[0];
  const badge = (id) => {
    const n = id === 'chat' ? s.unread : id === 'polls' ? (s.m?.polls ?? []).filter((p) => p.state === 'open' && !p.mine).length : id === 'qa' ? (s.m?.questions ?? []).filter((q) => !q.answered && !q.dismissed).length : 0;
    return n ? `<span class="tab-badge">${n > 99 ? '99+' : n}</span>` : '';
  };
  const bar = `<div class="right-tabs" role="tablist">${tabs.map((id) => `<button class="right-tab ${id === tab ? 'active' : ''}" data-right-tab="${id}" role="tab" aria-selected="${id === tab}" title="${h(t(`right.${id}`))}" aria-label="${h(t(`right.${id}`))}">${icon(RIGHT_ICONS[id])}<span>${h(t(`right.tab.${id}`))}</span>${badge(id)}</button>`).join('')}</div>`;
  const body = { chat: app.state.chatOut ? chatOutHtml : chatHtml, polls: pollsHtml, qa: qaHtml, rooms: roomsHtml, notes: notesHtml, info: s.inMeeting ? infoHtml : idleInfoHtml }[tab](app);
  return `${bar}<div class="right-body" data-right-body="${tab}">${body}</div>`;
}

/** The chat while it is in a window of its own. */
function chatOutHtml() {
  return `<div class="right-empty chat-out">${icon('popOut', 'icon big')}<p>${h(t('chat.outside'))}</p>
    <button class="button" data-act="chat-dock">${icon('dockIn')}<span>${h(t('chat.dock'))}</span></button></div>`;
}

/** Whether this person may send files in the chat now. */
export function chatFilesAllowed(s) {
  const st = s.m?.settings ?? {};
  return (s.isMod || st.chat !== 'none') && (s.isMod || st.chatFiles) && !s.e2ee;
}

/**
 * The chat: its messages (pictures as previews) and the box to write in. Also drawn by the chat's own
 * window (ui/chatwin.js) from what the main window tells it; `popOut`: the button that opens that window.
 */
/** The reactions a chat message can get (the server takes these only). */
export const CHAT_REACTIONS = ['👍', '❤️', '😂', '😮', '👏', '🎉', '🙏', '👀'];

function reactionsHtml(app, c) {
  const s = app.session;
  const list = Object.entries(c.reactions ?? {}).filter(([, ids]) => ids?.length);
  const picking = app.state.chatReactFor === c.id;
  if (!list.length && !picking) return '';
  const names = (ids) => ids.map((id) => (id === s.myId ? t('chat.me') : s.people.get(id)?.name ?? '?')).join(', ');
  const chips = list.map(([e, ids]) => `<button class="chat-reaction ${ids.includes(s.myId) ? 'mine' : ''}" data-act="chat-reaction" data-value="${c.id} ${h(e)}" title="${h(names(ids))}" aria-label="${h(`${e} ${ids.length}`)}"><span>${e}</span><b>${ids.length}</b></button>`).join('');
  const picker = picking ? `<div class="chat-react-picker" role="group" aria-label="${h(t('chat.react'))}">${CHAT_REACTIONS.map((e) => `<button data-act="chat-reaction" data-value="${c.id} ${h(e)}" aria-label="${h(e)}">${e}</button>`).join('')}</div>` : '';
  return `<div class="chat-reactions">${chips}${picker}</div>`;
}

export function chatHtml(app, { popOut = true } = {}) {
  const s = app.session;
  const st = s.m?.settings ?? {};
  const me = s.myId;
  const lines = s.chat.map((c) => {
    const mine = c.from === me;
    const to = c.to === 0 ? '' : toHosts(c.to) ? t('chat.toHosts') : c.to === me ? t('chat.toYou') : t('chat.toName', { name: c.toName });
    const picture = c.file && isImage(c.file) ? previewHtml(c.file, app.chatImage?.(c.file) ?? '') : '';
    const file = c.file ? `${picture}<button class="chat-file" data-act="download" data-value="${h(JSON.stringify(c.file))}" title="${h(t('chat.download'))}">${icon('fileTransfer')}<span>${h(c.file.name)}</span><small>${h(formatBytes(c.file.size))}</small></button>` : '';
    const room = c.room && !s.me?.room ? `<small class="muted">${h(t('rooms.room', { name: s.m?.breakout?.rooms?.find((r) => r.id === c.room)?.name ?? c.room }))}</small>` : '';
    return `<div class="chat-msg ${mine ? 'mine' : ''} ${c.to ? 'private' : ''}" data-chat="${c.id}">
      <div class="chat-head"><b>${h(mine ? t('chat.me') : c.name)}</b>${to ? `<span class="chat-to">${icon('send')}${h(to)}</span>` : ''}${room}<span class="grow"></span><time>${time(c.at)}</time>
        ${c.from && !c.locked && st.chat !== 'none' || s.isMod ? btn('chat-react', 'emoji', t('chat.react'), { value: c.id, cls: 'tiny' }) : ''}${mine && c.text && !s.e2ee ? btn('chat-edit', 'edit', t('chat.edit'), { value: c.id, cls: 'tiny' }) : ''}${s.isMod ? btn('chat-delete', 'trash', t('chat.delete'), { value: c.id, cls: 'tiny danger' }) : ''}${!mine && c.from ? btn('chat-reply', 'send', t('chat.replyPrivately'), { value: c.from, cls: 'tiny' }) : ''}</div>
      ${app.state.chatEditing === c.id ? `<div class="chat-edit-box"><textarea data-chat-edit-text rows="2" maxlength="4000" aria-label="${h(t('chat.edit'))}">${h(app.state.chatEditText ?? c.text)}</textarea><div class="chat-edit-buttons">${btn('chat-edit-cancel', 'close', t('action.cancel'), { cls: 'tiny' })}${btn('chat-edit-save', 'check', t('chat.editSave'), { value: c.id, cls: 'tiny primary-icon' })}</div></div>`
        : c.locked ? `<div class="chat-body chat-locked">${icon('shieldLock', 'icon inline')}${h(t('e2ee.locked'))}</div>` : c.text ? `<div class="chat-body">${linkify(c.text)}${c.edited ? `<small class="chat-edited">${h(t('chat.edited'))}</small>` : ''}</div>` : ''}${file}${reactionsHtml(app, c)}</div>`;
  }).join('') || `<div class="right-empty">${icon('chat', 'icon big')}<p>${h(t('chat.empty'))}</p></div>`;
  const allowed = s.isMod || st.chat !== 'none';
  const targets = [['0', t(st.chat === 'hosts' && !s.isMod ? 'chat.toHosts' : 'chat.everyone')]];
  if (s.isMod || st.chat === 'hosts') targets.push(['hosts', t('chat.toHosts')]);
  if (s.isMod || st.privateChat) for (const p of s.people.values()) if (!p.waiting && p.id !== me) targets.push([String(p.id), p.name]);
  const to = app.state.chatTo;
  const sealed = s.e2ee ? `<div class="panel-hint e2ee-hint" data-e2ee-hint>${icon('shieldLock')}<span>${h(t(s.e2eeKey.ready ? 'e2ee.chatSealed' : 'e2ee.waitKey'))}</span></div>` : '';
  const files = chatFilesAllowed(s);
  return `<div class="chat-pane" ${files ? 'data-chat-drop' : ''}>${sealed}<div class="chat-list" data-chat-list>${lines}</div>
    ${files ? `<div class="chat-drop-hint">${icon('sendFile', 'icon big')}<span>${h(t('chat.dropHere'))}</span></div>` : ''}
    ${allowed ? `<div class="chat-compose">
      <div class="chat-to-row">${icon('send')}<select data-chat-to data-icon="users" aria-label="${h(t('chat.to'))}">${targets.map(([v, label]) => `<option value="${h(v)}" ${String(to) === v ? 'selected' : ''} data-icon="${v === '0' ? 'users' : v === 'hosts' ? 'crown' : 'user'}">${h(label)}</option>`).join('')}</select>
        <span class="grow"></span>${btn('chat-emoji', 'emoji', t('chat.emoji'))}${files ? btn('chat-file', 'sendFile', t('chat.sendFile')) : ''}${popOut ? btn('chat-popout', 'popOut', t('chat.popOut')) : ''}</div>
      <div class="chat-input-row"><textarea data-chat-text rows="2" maxlength="4000" placeholder="${h(t('chat.placeholder'))}" aria-label="${h(t('chat.placeholder'))}">${h(app.state.chatDraft)}</textarea>${btn('chat-send', 'send', t('chat.send'), { cls: 'primary-icon' })}</div>
    </div>` : `<div class="panel-hint">${icon('lock')}<span>${h(t('chat.off'))}</span></div>`}</div>`;
}

/** Text with its web links clickable (no other markup). */
export function linkify(text) {
  return h(text).replace(/https?:\/\/[^\s<]+/g, (url) => `<a href="${url}" data-act="open-url" data-value="${url}">${url}</a>`).replace(/\n/g, '<br>');
}

function pollsHtml(app) {
  const s = app.session;
  const polls = s.m?.polls ?? [];
  const mod = s.isMod;
  const list = polls.map((p) => {
    const counts = p.counts ?? null;
    const total = counts ? counts.reduce((a, b) => a + b, 0) : 0;
    const voted = Array.isArray(p.mine);
    const canVote = p.state === 'open';
    const options = p.options.map((o, i) => {
      const n = counts?.[i] ?? 0;
      const pct = total ? Math.round((n / total) * 100) : 0;
      const correct = (p.correct ?? []).includes(i);
      const mine = voted && p.mine.includes(i);
      return `<label class="poll-option ${mine ? 'mine' : ''} ${correct && counts ? 'correct' : ''}">
        ${canVote ? `<input type="${p.multi ? 'checkbox' : 'radio'}" name="poll-${p.id}" data-poll-choice="${p.id}" value="${i}" ${mine ? 'checked' : ''} />` : ''}
        <span class="poll-text">${h(o)}${correct && counts ? ` ${icon('check')}` : ''}</span>
        ${counts ? `<span class="poll-bar"><i style="width:${pct}%"></i></span><span class="poll-pct">${pct}% (${n})</span>` : ''}</label>`;
    }).join('');
    const names = p.names ? `<details class="poll-names"><summary>${h(t('poll.whoVoted'))}</summary>${p.names.map((x) => `<div>${h(x.name)}: ${h(x.choices.map((c) => p.options[c]).join(', '))}</div>`).join('')}</details>` : '';
    const hostTools = mod ? `<div class="poll-tools">
      ${p.state === 'draft' ? `${btn('poll-launch', 'play', t('poll.launch'), { value: p.id, text: true, cls: 'primary' })}${btn('poll-edit', 'edit', t('poll.edit'), { value: p.id })}` : ''}
      ${p.state === 'open' ? btn('poll-end', 'stop', t('poll.end'), { value: p.id, text: true }) : ''}
      ${p.state === 'closed' ? `${p.shared ? btn('poll-unshare', 'eye', t('poll.unshare'), { value: p.id, text: true }) : btn('poll-share', 'eye', t('poll.share'), { value: p.id, text: true, cls: 'primary' })}${btn('poll-relaunch', 'refresh', t('poll.relaunch'), { value: p.id })}` : ''}
      ${btn('poll-delete', 'trash', t('action.delete'), { value: p.id, cls: 'danger' })}</div>` : '';
    return `<div class="poll-card state-${p.state}">
      <div class="poll-head"><b>${h(p.question)}</b><span class="badge ${p.state === 'open' ? 'ok' : p.state === 'draft' ? 'info' : ''}">${h(t(`poll.state.${p.state}`))}</span></div>
      <small class="muted">${h(t('poll.voters', { n: p.voters }))}${p.multi ? ` · ${h(t('poll.multi'))}` : ''}${p.anonymous ? ` · ${h(t('poll.anonymous'))}` : ''}</small>
      <div class="poll-options-view">${options}</div>
      ${canVote ? btn('poll-vote', 'check', t(voted ? 'poll.changeVote' : 'poll.vote'), { value: p.id, text: true, cls: 'primary' }) : ''}
      ${names}${hostTools}</div>`;
  }).join('');
  return `<div class="right-scroll">${mod ? `<div class="right-tools">${btn('poll-new', 'plus', t('poll.new'), { text: true, cls: 'primary' })}${polls.length ? btn('poll-export', 'csvFile', t('action.pollExport'), { text: true }) : ''}</div>` : ''}
    ${list || `<div class="right-empty">${icon('poll', 'icon big')}<p>${h(t(mod ? 'poll.emptyHost' : 'poll.empty'))}</p></div>`}</div>`;
}

function qaHtml(app) {
  const s = app.session;
  const st = s.m?.settings ?? {};
  const mod = s.isMod;
  const filter = app.state.qaFilter;
  let list = [...(s.m?.questions ?? [])];
  if (filter === 'open') list = list.filter((q) => !q.answered && !q.dismissed);
  if (filter === 'answered') list = list.filter((q) => q.answered);
  if (filter === 'dismissed') list = list.filter((q) => q.dismissed);
  list.sort((a, b) => (app.state.qaSort === 'new' ? b.at - a.at : b.votes - a.votes || a.at - b.at));
  const rows = list.map((q) => `<div class="qa-card ${q.answered ? 'answered' : ''} ${q.dismissed ? 'dismissed' : ''}">
    <div class="qa-head">${btn('qa-vote', 'thumbsUp', t('qa.upvote'), { value: q.id, cls: q.voted ? 'active' : '' })}<b class="qa-votes">${q.votes}</b>
      <span class="qa-who">${h(q.anonymous ? t('qa.anonymousName') : q.name)}${q.mine ? ` (${h(t('qa.mine'))})` : ''}</span><span class="grow"></span><time>${time(q.at)}</time></div>
    <div class="qa-text">${linkify(q.text)}</div>
    ${q.answers.map((a) => `<div class="qa-answer">${icon('check')}<b>${h(a.name)}</b> ${linkify(a.text)}</div>`).join('')}
    <div class="qa-tools">${mod ? `${btn('qa-answer', 'send', t('qa.answer'), { value: q.id, text: true })}${q.answered || q.dismissed ? btn('qa-reopen', 'refresh', t('qa.reopen'), { value: q.id }) : `${btn('qa-done', 'check', t('qa.done'), { value: q.id })}${btn('qa-dismiss', 'eye', t('qa.dismiss'), { value: q.id })}`}` : ''}
      ${q.mine || mod ? btn('qa-delete', 'trash', t('action.delete'), { value: q.id, cls: 'danger' }) : ''}</div></div>`).join('');
  const ask = st.qa || mod ? `<div class="qa-ask"><textarea data-qa-text rows="2" maxlength="1000" placeholder="${h(t('qa.placeholder'))}" aria-label="${h(t('qa.placeholder'))}"></textarea>
      <div class="qa-ask-row">${st.anonymousQa ? `<label class="check-row"><input type="checkbox" data-qa-anonymous /><span>${h(t('qa.askAnonymously'))}</span></label>` : ''}<span class="grow"></span>${btn('qa-ask', 'send', t('qa.ask'), { text: true, cls: 'primary' })}</div></div>` : `<div class="panel-hint">${icon('lock')}<span>${h(t('qa.off'))}</span></div>`;
  const filters = ['all', 'open', 'answered', ...(mod ? ['dismissed'] : [])];
  return `<div class="qa-pane"><div class="right-tools"><div class="segmented small">${filters.map((f) => `<button class="segment ${filter === f ? 'active' : ''}" data-act="qa-filter" data-value="${f}">${h(t(`qa.filter.${f}`))}</button>`).join('')}</div><span class="grow"></span>
      ${btn('qa-sort', app.state.qaSort === 'new' ? 'clock' : 'thumbsUp', t(app.state.qaSort === 'new' ? 'qa.sortNew' : 'qa.sortTop'))}</div>
    <div class="right-scroll">${rows || `<div class="right-empty">${icon('qa', 'icon big')}<p>${h(t('qa.empty'))}</p></div>`}</div>${ask}</div>`;
}

function roomsHtml(app) {
  const s = app.session;
  const b = s.m?.breakout ?? { rooms: [], open: false, assign: {} };
  const mod = s.isMod;
  const people = [...s.people.values()].filter((p) => !p.waiting);
  const closing = b.closingAt ? Math.max(0, Math.round((b.closingAt - Date.now()) / 1000)) : 0;
  const status = b.open ? `<div class="rooms-status ok">${icon('liveDot')}<span>${h(t('rooms.openNow'))}${b.minutes ? ` · ${h(t('rooms.timeLeft', { time: leftOf(b) }))}` : ''}</span></div>` : '';
  const closingNote = closing ? `<div class="rooms-status warn" data-closing>${icon('timer')}<span>${h(t('rooms.closingIn', { n: closing }))}</span></div>` : '';
  if (!mod) {
    const mine = s.me?.room ?? 0;
    const myRoom = b.rooms.find((r) => r.id === mine);
    return `<div class="right-scroll">${status}${closingNote}
      ${!b.open ? `<div class="right-empty">${icon('breakout', 'icon big')}<p>${h(t('rooms.none'))}</p></div>` : `
        <p class="rooms-here">${icon(mine ? 'breakout' : 'home')}<span>${h(mine ? t('rooms.youAreIn', { name: myRoom?.name ?? mine }) : t('rooms.youAreMain'))}</span></p>
        ${b.allowChoose ? `<div class="room-list">${b.rooms.map((r) => `<div class="room-row ${r.id === mine ? 'current' : ''}">${icon('breakout')}<b>${h(r.name)}</b><span class="muted">${people.filter((p) => p.room === r.id).length}</span><span class="grow"></span>${r.id === mine ? '' : btn('room-join', 'meetingJoin', t('rooms.join'), { value: r.id, text: true })}</div>`).join('')}</div>` : ''}
        <div class="right-tools">${mine && b.allowReturn ? btn('room-join', 'home', t('rooms.return'), { value: 0, text: true }) : ''}${mine ? btn('room-help', 'helpAsk', t('rooms.askHelp'), { text: true }) : ''}</div>`}</div>`;
  }
  const unassigned = people.filter((p) => p.role === 'participant' && !(String(p.id) in (b.assign ?? {})));
  const roomBlock = (r) => {
    const members = people.filter((p) => (b.open ? p.room === r.id : b.assign?.[p.id] === r.id));
    return `<div class="room-card"><div class="room-head">${icon('breakout')}<b>${h(r.name)}</b><span class="muted">${members.length}</span><span class="grow"></span>
      ${btn('room-rename', 'rename', t('rooms.rename'), { value: r.id })}${b.open ? btn('room-join', 'meetingJoin', t('rooms.join'), { value: r.id }) : btn('room-delete', 'trash', t('action.delete'), { value: r.id, cls: 'danger' })}</div>
      <div class="room-members">${members.map((p) => `<span class="room-member">${avatar(p, 'small')}<span>${h(p.name)}</span>${btn('room-assign', 'shuffle', t('rooms.move'), { value: p.id, cls: 'tiny' })}</span>`).join('') || `<small class="muted">${h(t('rooms.empty'))}</small>`}</div></div>`;
  };
  return `<div class="right-scroll">${status}${closingNote}
    <div class="right-tools">${b.rooms.length ? '' : btn('rooms-setup', 'breakout', t('rooms.setup'), { text: true, cls: 'primary' })}
      ${b.rooms.length && !b.open ? `${btn('rooms-open', 'play', t('rooms.open'), { text: true, cls: 'primary' })}${btn('rooms-add', 'plus', t('rooms.add'))}${btn('rooms-setup', 'refresh', t('rooms.recreate'))}` : ''}
      ${b.open ? `${btn('rooms-close', 'stop', t('rooms.close'), { text: true, cls: 'danger' })}${btn('rooms-broadcast', 'broadcast', t('rooms.broadcast'), { text: true })}` : ''}</div>
    ${b.rooms.length ? `<div class="room-options"><label class="check-row"><input type="checkbox" data-room-option="allowChoose" ${b.allowChoose ? 'checked' : ''} /><span>${h(t('rooms.allowChoose'))}</span></label><label class="check-row"><input type="checkbox" data-room-option="allowReturn" ${b.allowReturn ? 'checked' : ''} /><span>${h(t('rooms.allowReturn'))}</span></label></div>` : ''}
    ${b.rooms.map(roomBlock).join('')}
    ${b.rooms.length && unassigned.length ? `<div class="room-card unassigned"><div class="room-head">${icon('users')}<b>${h(t(b.open ? 'rooms.mainRoom' : 'rooms.unassigned'))}</b><span class="muted">${unassigned.length}</span></div><div class="room-members">${unassigned.map((p) => `<span class="room-member">${avatar(p, 'small')}<span>${h(p.name)}</span>${btn('room-assign', 'shuffle', t('rooms.move'), { value: p.id, cls: 'tiny' })}</span>`).join('')}</div></div>` : ''}
    ${!b.rooms.length ? `<div class="right-empty">${icon('breakout', 'icon big')}<p>${h(t('rooms.emptyHost'))}</p></div>` : ''}</div>`;
}

function leftOf(b) {
  const end = b.openedAt + b.minutes * 60000;
  const s = Math.max(0, Math.round((end - Date.now()) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function notesHtml(app) {
  const s = app.session;
  const locked = s.m?.settings?.notes === 'hosts' && !s.isMod;
  return `<div class="notes-pane"><div class="right-tools"><span class="muted small" data-notes-status>${h(s.notes.by ? t('notes.lastBy', { name: s.notes.by }) : t('notes.hint'))}</span><span class="grow"></span>
      ${btn('notes-copy', 'copy', t('action.copy'))}${btn('notes-save', 'save', t('notes.export'))}</div>
    <textarea class="notes-text" data-notes ${locked ? 'readonly' : ''} placeholder="${h(t(locked ? 'notes.hostsOnly' : 'notes.placeholder'))}" aria-label="${h(t('right.notes'))}">${h(s.notes.text)}</textarea></div>`;
}

function infoHtml(app) {
  const s = app.session;
  const m = s.m ?? {};
  const me = s.me ?? {};
  const started = m.startedAt ? Math.round((Date.now() - m.startedAt) / 60000) : 0;
  return `<div class="right-scroll">
    <div class="panel-section"><h3>${icon('meetingInfo')}<span>${h(m.title ?? '')}</span></h3>
      <dl class="about-table details">
        <dt>${icon('meetingCode')}<span>${h(t('invite.codeLabel'))}</span></dt><dd class="mono">${h(s.code)} ${btn('copy-code', 'copy', t('action.copy'), { cls: 'tiny' })}</dd>
        <dt>${icon('clock')}<span>${h(t('info.elapsed'))}</span></dt><dd data-elapsed>${h(t('info.minutes', { n: started }))}</dd>
        <dt>${icon('users')}<span>${h(t('info.people'))}</span></dt><dd>${[...s.people.values()].filter((p) => !p.waiting).length}</dd>
        <dt>${icon(m.locked ? 'lock' : 'lockOpen')}<span>${h(t('setting.locked'))}</span></dt><dd>${h(t(m.locked ? 'answer.yes' : 'answer.no'))}</dd>
        <dt>${icon('record')}<span>${h(t('info.recording'))}</span></dt><dd>${(m.recording ?? []).length ? h((m.recording ?? []).map((id) => s.people.get(id)?.name ?? id).join(', ')) : h(t('answer.no'))}</dd>
        <dt>${icon('user')}<span>${h(t('info.you'))}</span></dt><dd>${h(me.name ?? '')} · ${h(t(`role.${me.role ?? 'participant'}`))}</dd>
      </dl>
      <div class="right-tools">${btn('invite', 'invite', t('action.invite'), { text: true })}${btn('meeting-info', 'info', t('info.more'), { text: true })}</div></div>
    <div class="panel-section"><h3>${icon('reaction')}<span>${h(t('info.status'))}</span></h3>
      <div class="status-grid">${STATUS.map(([k, e]) => `<button class="status-chip ${me.status === k ? 'active' : ''}" data-act="status" data-value="${k}" title="${h(t(`status.${k}`))}"><i>${e}</i><span>${h(t(`status.${k}`))}</span></button>`).join('')}
        <button class="status-chip" data-act="status" data-value="" title="${h(t('status.clear'))}">${icon('close')}<span>${h(t('status.clear'))}</span></button></div></div>
    <div class="panel-section"><h3>${icon('captions')}<span>${h(t('captions.title'))}</span></h3>
      <div class="details-actions">
        ${btn('captions-show', 'captions', t(app.state.settings.showCaptions ? 'captions.hide' : 'captions.show'), { text: true })}
        ${btn('captions-mine', 'mic', t(s.captionsOn ? 'captions.stopMine' : 'captions.startMine'), { text: true, disabled: !speechSupported() && !s.welcome?.ai })}
        ${!speechSupported() && !s.welcome?.ai ? `<small class="muted">${h(t('captions.unsupported'))}</small>` : ''}
        ${s.isMod ? btn('captioner', 'edit', t('captions.assign'), { text: true }) : ''}
      </div></div></div>`;
}

function idleInfoHtml(app) {
  const s = app.session;
  const c = s.conn;
  const up = app.upcoming().slice(0, 4);
  return `<div class="right-scroll">
    <div class="panel-section"><h3>${icon('serverList')}<span>${h(t('right.connection'))}</span></h3>
      <dl class="about-table details">
        <dt>${icon('network')}<span>${h(t('conn.state'))}</span></dt><dd><span class="badge ${c.state === 'open' ? 'ok' : c.state === 'off' ? '' : 'warn'}">${h(t(`conn.${c.state}`))}</span></dd>
        <dt>${icon('server')}<span>${h(t('info.server'))}</span></dt><dd title="${h(c.address)}">${h(c.server || c.address || (app.desktop ? '—' : location.host))}</dd>
        <dt>${icon('shieldLock')}<span>${h(t('info.connection'))}</span></dt><dd>${h(c.state === 'open' ? t(c.tls || location.protocol === 'https:' ? 'info.tls' : 'info.plain') : '—')}</dd>
      </dl>
      ${app.desktop ? `<div class="right-tools">${btn('go-servers', 'serverList', t('page.servers'), { text: true })}${c.state === 'open' ? btn('disconnect', 'unlink', t('conn.disconnect'), { text: true }) : ''}</div>` : ''}</div>
    <div class="panel-section"><h3>${icon('schedule')}<span>${h(t('home.upcoming'))}</span></h3>
      ${up.map((m) => `<div class="mini-meeting">${icon('calendar')}<span><b>${h(m.title)}</b><small class="muted">${h(new Date(m.next).toLocaleString(getLanguage(), { dateStyle: 'medium', timeStyle: 'short' }))}</small></span>${btn('start-scheduled', 'play', t('schedule.start'), { value: `${m.server}|${m.code}` })}</div>`).join('') || `<small class="muted">${h(t('home.noUpcoming'))}</small>`}</div>
    <div class="panel-hint">${icon('info')}<span>${h(t('right.idleHint'))}</span></div></div>`;
}

// ───────────────────────── bottom

export const BOTTOM_ICONS = { log: 'log', transcript: 'transcript', transfers: 'fileTransfer', stats: 'stats2' };
const LEVEL_ICON = { error: 'error', warn: 'warning', info: 'info', debug: 'bug' };

export function logText(e) { return e.key ? t(e.key, e.args, e.text ?? e.key) : e.text; }

export function logRow(e) {
  return `<div class="log-row level-${e.level}"><span class="log-time">${h(new Date(e.at).toLocaleTimeString(getLanguage()))}</span><span class="log-level">${icon(LEVEL_ICON[e.level] ?? 'dot')}</span><span class="log-text" title="${h(logText(e))}">${h(logText(e))}</span></div>`;
}

export function transcriptRow(c) {
  return `<div class="log-row"><span class="log-time">${h(new Date(c.at ?? Date.now()).toLocaleTimeString(getLanguage()))}</span><span class="log-level">${icon('captions')}</span><span class="log-text"><b>${h(c.name)}</b> ${h(c.text)}${c.tr ? ` <span class="caption-tr">${icon('translate', 'icon inline')}${h(c.tr)}</span>` : ''}</span></div>`;
}

export function bottomBody(app, tab) {
  const s = app.session;
  const st = app.state;
  if (tab === 'log') {
    const rows = st.logs.filter((e) => app.logVisible(e)).slice(-600);
    return `<div class="log-list" data-log-list>${rows.map(logRow).join('') || `<div class="row empty">${h(t('log.empty'))}</div>`}</div>`;
  }
  if (tab === 'transcript') {
    const typing = s.inMeeting && s.m?.captioner === s.myId;
    return `<div class="log-list" data-transcript-list>${s.transcript.map(transcriptRow).join('') || `<div class="row empty">${h(t('transcript.empty'))}</div>`}</div>
      ${typing ? `<div class="caption-type">${icon('edit')}<input type="text" data-caption-type maxlength="600" placeholder="${h(t('captions.typePlaceholder'))}" aria-label="${h(t('captions.typePlaceholder'))}" /></div>` : ''}`;
  }
  if (tab === 'transfers') {
    return `<div class="log-list">${st.transfers.map((x) => `<div class="log-row ${x.error ? 'level-error' : ''}"><span class="log-time">${h(new Date(x.at).toLocaleTimeString(getLanguage()))}</span><span class="log-level">${icon(x.upload ? 'upload' : 'download')}</span><span class="log-text">${h(x.name)}</span><span class="transfer-bar"><i style="width:${x.total ? Math.min(100, (x.done / x.total) * 100) : x.finished ? 100 : 0}%"></i></span><span class="muted transfer-size">${h(formatBytes(x.done))}${x.total ? ` / ${h(formatBytes(x.total))}` : ''}${x.error ? ` · ${h(x.error)}` : x.finished ? ` · ${h(t('transfer.done'))}` : ''}${x.path ? ` <button class="link-button" data-act="open-path" data-value="${h(x.path)}">${h(t('transfer.open'))}</button>` : ''}</span></div>`).join('') || `<div class="row empty">${h(t('transfer.empty'))}</div>`}</div>`;
  }
  const rows = s.stats.map((x) => {
    const p = s.people.get(x.id);
    return `<div class="list-row stats-row"><span>${p ? avatar(p, 'small') : ''}${h(p?.name ?? x.id)}</span><span class="q q${x.quality}">${icon(x.quality >= 3 ? 'signalGood' : 'signalWeak')}${h(t(`net.quality${x.quality}`))}</span><span>${x.rtt} ms</span><span>${(x.loss * 100).toFixed(1)}%</span><span>${x.jitter} ms</span><span>${h(fmtRate(x.inRate))}</span><span>${h(fmtRate(x.outRate))}</span><span>${x.width ? `${x.width}×${x.height}` : '—'}</span><span>${x.fps ? Math.round(x.fps) : '—'}</span></div>`;
  }).join('');
  return `<div class="log-list"><div class="list-table stats-table"><div class="list-head stats-row"><span>${h(t('stats.person'))}</span><span>${h(t('stats.quality'))}</span><span>${h(t('stats.rtt'))}</span><span>${h(t('stats.loss'))}</span><span>${h(t('stats.jitter'))}</span><span>${h(t('stats.in'))}</span><span>${h(t('stats.out'))}</span><span>${h(t('stats.size'))}</span><span>${h(t('stats.fps'))}</span></div>${rows || `<div class="row empty">${h(t('stats.empty'))}</div>`}</div></div>`;
}

export const fmtRate = (bps) => (bps >= 1e6 ? `${(bps / 1e6).toFixed(1)} Mbps` : `${Math.round(bps / 1000)} kbps`);
