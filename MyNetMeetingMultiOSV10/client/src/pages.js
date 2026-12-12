// The pages in the middle of the window when the meeting itself is not shown: home (start, join,
// schedule; what is coming and what was), the scheduled meetings, the recordings, the servers; and the
// waiting screens (joining, the waiting room).
import { getLanguage, t, formatBytes } from './i18n.js';
import { icon } from './icons.js';
import { escapeHtml } from './ui/dom.js';
import { store } from './meet/store.js';
import { PAGE_ICONS } from './panels.js';

const h = escapeHtml;
const btn = (act, glyph, label, { value = '', cls = '', text = true } = {}) => `<button class="${text ? 'button small' : 'icon-button'} ${cls}" data-act="${act}" ${value !== '' ? `data-value="${h(value)}"` : ''} title="${h(label)}" aria-label="${h(label)}">${icon(glyph)}${text ? `<span>${h(label)}</span>` : ''}</button>`;
const when = (ms) => new Date(ms).toLocaleString(getLanguage(), { dateStyle: 'medium', timeStyle: 'short' });

function head(id, extra = '') {
  return `<div class="page-head">${icon(PAGE_ICONS[id])}<div class="page-title"><h2>${h(t(`page.${id}`))}</h2><p>${h(t(`page.${id}.desc`))}</p></div>${extra}</div>`;
}

export function pageHtml(app, id) {
  const body = { home: homeHtml, schedule: scheduleHtml, recordings: recordingsHtml, servers: serversHtml }[id]?.(app) ?? homeHtml(app);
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
        ${recent.map((r) => `<div class="meeting-row"><span class="meeting-when">${icon('meetingCode')}<b>${h(r.title || r.code)}</b><small class="muted">${h(r.code)} · ${h(when(r.at))}${r.minutes ? ` · ${h(t('info.minutes', { n: r.minutes }))}` : ''}${app.desktop && r.server ? ` · ${h(r.server)}` : ''}</small></span>${btn('rejoin', 'rejoin', t('home.rejoin'), { value: `${r.server}|${r.code}` })}</div>`).join('') || `<div class="row empty">${icon('info')}<span>${h(t('home.noRecent'))}</span></div>`}</section>
    </div></div>`;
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
  const reason = s.waiting?.reason === 'host' ? 'waiting.forHost' : 'waiting.forAdmit';
  return `<div class="waiting-screen">
    <div class="waiting-card">
      ${icon(waiting ? 'waitingRoom' : 'hourglass', 'icon huge')}
      <h2>${h(s.title || s.code)}</h2>
      <p>${h(waiting ? t(reason) : t('waiting.joining'))}</p>
      <div class="waiting-dots"><i></i><i></i><i></i></div>
      <button class="button danger" data-act="leave-now">${icon('leaveCall')}<span>${h(t('waiting.leave'))}</span></button>
    </div></div>`;
}
