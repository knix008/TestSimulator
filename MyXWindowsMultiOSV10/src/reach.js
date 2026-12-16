// Apps and Systems: the X programs this program brings along, and those of other systems — found on the
// network, named in the SSH settings, saved, or running inside this computer (WSL). The server side is
// src-tauri/src/reach.rs.
import { getLanguage, t } from './i18n.js';
import { icon } from './icons.js';
import { escapeHtml } from './ui/dom.js';
import { confirmPopup, openPopup } from './ui/popups.js';

const h = escapeHtml;

/** The programs inside this one: [id, icon]. */
export const APPS = [
  ['terminal', 'terminal'], ['paint', 'appPaint'], ['notes', 'appNotes'], ['calc', 'calculator'], ['clock', 'clock'], ['calendar', 'appCalendar'],
  ['watch', 'appWatch'], ['load', 'appLoad'], ['colours', 'appColours'], ['letters', 'appLetters'], ['info', 'appInfo'], ['puzzle', 'appPuzzle'],
  ['mines', 'appMines'], ['gears', 'appGears'], ['solids', 'appSolids'], ['logo', 'appLogo'], ['eyes', 'eyes'], ['input', 'appInput'],
];

const data = { saved: [], named: [], wsl: [], networks: [], user: '', loaded: false };
let search = { running: false, asked: 0, total: 0, found: [] };
let sessions = [];
let app = null;
let repaint = () => {};
/** What is typed on the page, kept while it is drawn again. */
const form = { range: '', port: '22' };

export const reachState = () => ({ data, search, sessions });

export function bindReach(theApp, paint) {
  app = theApp;
  repaint = paint;
}

export async function loadSystems(fresh = false) {
  Object.assign(data, await app.call('systems', { fresh }), { loaded: true });
  search = await app.call('searchState');
  sessions = await app.call('sessions');
  if (!form.range) form.range = data.networks[0]?.range ?? '';
  repaint();
}

/** True when the event was one of this part. */
export function onReachEvent(event) {
  if (event.type === 'search') search = event.search;
  else if (event.type === 'sessions') sessions = event.sessions;
  else return false;
  repaint();
  return true;
}

// ───────────────────────── pages

const button = (action, glyph, label, { value = '', classes = 'small', disabled = false, tip = label } = {}) => `<button class="button ${classes}" data-reach="${action}" ${value !== '' ? `data-value="${h(value)}"` : ''} title="${h(tip)}" ${disabled ? 'disabled' : ''}>${icon(glyph)}<span>${h(label)}</span></button>`;

export const appTile = ([id, glyph], classes = 'start-tile') => `<button type="button" class="${classes}" data-reach="app" data-value="${id}" title="${h(t(`app.${id}.desc`))}">${icon(glyph)}<b>${h(t(`app.${id}`))}</b><small>${h(t(`app.${id}.desc`))}</small></button>`;

/** A few programs to open at once, shown beside the connected ones: that list is never a dead end. */
export const BASICS = ['terminal', 'clock', 'eyes', 'calc', 'notes', 'paint'];
export const basicsHtml = () => `<div class="basics"><h4>${icon('launcher')}<span>${h(t('programs.basics'))}</span></h4><div class="app-grid">${APPS.filter(([id]) => BASICS.includes(id)).map((a) => appTile(a)).join('')}</div></div>`;

/** Offered on every connected system, whether it has them or not. */
const REMOTE_BASICS = ['xterm', 'xclock', 'xeyes', 'xcalc', 'xlogo'];

export function appsHtml() {
  const open = sessions.map((s) => sessionCard(s)).join('');
  return `<div class="page-cards one">
    <section class="page-card" data-card="apps">
      <h3>${icon('launcher')}<span>${h(t('card.apps'))}</span></h3>
      <p class="page-note">${icon('info')}<span>${h(t('note.apps'))}</span></p>
      <div class="app-grid">${APPS.map((a) => appTile(a)).join('')}</div>
    </section>
    ${open || `<section class="page-card" data-card="remoteApps">
      <h3>${icon('systems')}<span>${h(t('card.remoteApps'))}</span><span class="grow"></span><button class="button small" data-page-go="systems">${icon('search')}<span>${h(t('page.systems'))}</span></button></h3>
      <p class="page-note">${icon('info')}<span>${h(t('note.remoteApps'))}</span></p>
    </section>`}
  </div>`;
}

/** A connected system: what can be opened on it. */
function sessionCard(s) {
  const others = s.programs.filter((p) => !REMOTE_BASICS.includes(p));
  return `<section class="page-card session-card" data-card="session" data-session="${s.id}">
    <h3>${icon(s.kind === 'wsl' ? 'linux' : 'hostName')}<span class="session-name" title="${h(s.name)}">${h(s.name)}</span><span class="badge ok">${icon('check')}<span>${h(t('systems.connected'))}</span></span><span class="grow"></span>
      ${button('close', 'disconnect', t('action.disconnect'), { value: s.id, classes: 'small danger' })}</h3>
    <div class="program-buttons">
      ${button('open', 'terminal', t('app.terminal'), { value: `${s.id}:terminal`, classes: 'primary' })}
      ${[...REMOTE_BASICS, ...others].map((p) => button('open', 'programs', p, { value: `${s.id}:${p}`, classes: '', disabled: !s.programs.includes(p), tip: s.programs.includes(p) ? p : t('systems.notThere', { name: p }) })).join('')}
    </div>
    <form class="command-form" data-reach-form="command" data-value="${s.id}">
      <input type="text" name="command" placeholder="${h(t('systems.command'))}" aria-label="${h(t('systems.command'))}" spellcheck="false" autocomplete="off" />
      <button class="button">${icon('play')}<span>${h(t('action.run'))}</span></button>
    </form>
    ${s.started.length ? `<p class="page-note">${icon('programs')}<span>${h(t('systems.running', { list: s.started.map((x) => x.command).join(', ') }))}</span></p>` : ''}
  </section>`;
}

const systemRow = ({ glyph, name, detail, note = '', buttons }) => `<div class="system-row">${icon(glyph)}<span class="system-name" title="${h(name)}">${h(name)}</span><span class="muted mono system-detail" title="${h(detail)}">${h(detail)}</span><span class="muted system-note" title="${h(note)}">${h(note)}</span><span class="row-buttons">${buttons}</span></div>`;
const iconButton = (action, glyph, label, value, danger = false) => `<button class="icon-button ${danger ? 'danger' : ''}" data-reach="${action}" data-value="${h(value)}" title="${h(label)}" aria-label="${h(label)}">${icon(glyph)}</button>`;

export function systemsHtml() {
  const known = [
    ...data.wsl.map((name) => systemRow({ glyph: 'linux', name, detail: 'WSL', note: t('systems.wslNote'), buttons: button('connect-wsl', 'connect', t('action.connect'), { value: name }) })),
    ...data.saved.map((s) => systemRow({ glyph: 'hostName', name: s.name, detail: `${s.user}@${s.host}${s.port === 22 ? '' : `:${s.port}`}`, note: t('systems.saved'), buttons: button('connect-saved', 'connect', t('action.connect'), { value: s.name }) + iconButton('edit-saved', 'edit', t('action.edit'), s.name) + iconButton('remove-saved', 'trash', t('action.remove'), s.name, true) })),
    ...data.named.map((s) => systemRow({ glyph: 'key', name: s.name, detail: `${s.user ? `${s.user}@` : ''}${s.host}${s.port === 22 ? '' : `:${s.port}`}`, note: t('systems.named'), buttons: button('connect-named', 'connect', t('action.connect'), { value: s.name }) })),
  ];
  const found = search.found.map((f) => systemRow({ glyph: 'monitor', name: f.name || f.ip, detail: `${f.ip}${f.port === 22 ? '' : `:${f.port}`}`, note: f.version, buttons: button('connect-found', 'connect', t('action.connect'), { value: `${f.ip}|${f.port}|${f.name}` }) }));
  return `<div class="page-cards one">
    ${sessions.map(sessionCard).join('')}
    <section class="page-card" data-card="search">
      <h3>${icon('search')}<span>${h(t('card.search'))}</span><span class="grow"></span>${search.running ? button('stop-search', 'serverStop', t('action.stopSearch')) : ''}</h3>
      <form class="search-form" data-reach-form="search">
        <label>${icon('network')}<span>${h(t('systems.range'))}</span><input type="text" name="range" list="ranges" value="${h(form.range)}" placeholder="192.168.0.0/24" spellcheck="false" autocomplete="off" aria-label="${h(t('systems.range'))}" /></label>
        <datalist id="ranges">${data.networks.map((n) => `<option value="${h(n.range)}">${h(n.interface)}</option>`).join('')}</datalist>
        <label>${icon('port')}<span>${h(t('systems.port'))}</span><input type="text" inputmode="numeric" name="port" value="${h(form.port)}" aria-label="${h(t('systems.port'))}" /></label>
        <button class="button primary" ${search.running ? 'disabled' : ''}>${icon('search')}<span>${h(t('action.search'))}</span></button>
      </form>
      ${search.total ? `<div class="search-state"><progress max="${search.total}" value="${search.asked}"></progress><span class="muted">${h(t(search.running ? 'systems.searching' : 'systems.searched', { asked: search.asked, total: search.total, n: search.found.length }))}</span></div>` : `<p class="page-note">${icon('info')}<span>${h(t('note.search'))}</span></p>`}
      ${found.length ? `<div class="system-list">${found.join('')}</div>` : ''}
    </section>
    <section class="page-card" data-card="known">
      <h3>${icon('systems')}<span>${h(t('card.known'))}</span><span class="grow"></span>${button('reload', 'refresh', t('action.reload'))}${button('add', 'plus', t('action.addSystem'))}</h3>
      ${known.length ? `<div class="system-list">${known.join('')}</div>` : `<div class="row empty">${icon('info')}<span>${h(t(data.loaded ? 'systems.none' : 'status.loading'))}</span></div>`}
    </section>
  </div>`;
}

/** The start page's card: the 18 programs here, then one line for the other systems. */
export function openBody() {
  const tile = (attrs, glyph, name, tip) => `<button type="button" class="start-tile" ${attrs} title="${h(`${name} — ${tip}`)}">${icon(glyph)}<b>${h(name)}</b><small>${h(tip)}</small></button>`;
  const known = [
    ...sessions.map((s) => [`session:${s.id}`, s.kind === 'wsl' ? 'linux' : 'hostName', s.name, t('systems.connected')]),
    ...data.wsl.filter((n) => !sessions.some((s) => s.kind === 'wsl' && s.host === n)).map((n) => [`wsl:${n}`, 'linux', n, t('systems.wslNote')]),
    ...data.saved.map((s) => [`saved:${s.name}`, 'hostName', s.name, `${s.user}@${s.host}`]),
  ].map(([value, glyph, name, tip]) => tile(`data-reach="start-system" data-value="${h(value)}"`, glyph, name, tip));
  // Where there are fewer systems than cells, other ways to get to one stand there.
  const ways = [
    tile('data-start="run" data-value="page:connect"', 'connect', t('start.howConnect'), t('start.page.connect')),
    tile('data-start="run" data-value="page:apps"', 'launcher', t('start.allApps'), t('start.page.apps')),
    tile('data-reach="reload"', 'refresh', t('start.reloadSystems'), t('start.tipReloadSystems')),
  ];
  const line = [
    tile('data-start="run" data-value="page:systems"', 'search', t('start.findSystems'), t('start.tipSystems')),
    tile('data-start="run" data-value="page:desktops"', 'desktops', t('start.wholeDesktop'), t('start.page.desktops')),
    tile('data-reach="add"', 'plus', t('action.addSystem'), t('start.tipAddSystem')),
    ...known, ...ways,
  ].slice(0, 6);
  return `<div class="start-grid" data-tiles>${APPS.map((a) => appTile(a)).join('')}${line.join('')}</div>`;
}

// ───────────────────────── doing

async function openApp(id) {
  app.notify('info', t('notice.opening', { name: t(`app.${id}`) }));
  try { await app.call('openApp', { id, language: getLanguage() }); } catch (e) { app.notify('error', t('notice.openFailed', { name: t(`app.${id}`), error: app.errorText(e) })); }
}

async function openOn(id, what) {
  try { await app.call('openOn', { id, what }); app.notify('info', t('notice.opening', { name: what === 'terminal' ? t('app.terminal') : what })); } catch (e) { app.notify('error', app.errorText(e)); }
}

const field = (glyph, label, control) => `<div class="row"><span class="row-label">${icon(glyph)}<span>${h(label)}</span></span><span class="row-control">${control}</span></div>`;
const textInput = (name, value, extra = '') => `<input type="text" name="${name}" value="${h(value)}" spellcheck="false" autocomplete="off" ${extra} />`;
const OPENS = ['', 'terminal', 'xterm'];
const OPEN_ICONS = { terminal: 'terminal', xterm: 'programs' };

/**
 * The address and account of a system; with `connect` it connects, otherwise it only saves.
 * Resolves to { system, password, passphrase } or null.
 */
function systemPopup(system, { connect, message = '', ask = '', replace = '' }) {
  const s = { name: '', host: '', port: 22, user: data.user, key: '', open: 'terminal', ...system };
  const body = `<form class="system-form">
      ${message ? `<p class="popup-hint ${ask ? 'warn' : ''}">${icon(ask ? 'key' : 'info')}<span>${h(message)}</span></p>` : ''}
      ${field('hostName', t('systems.host'), textInput('host', s.host, s.host ? '' : 'autofocus'))}
      ${field('port', t('systems.port'), textInput('port', s.port, 'inputmode="numeric"'))}
      ${field('user', t('systems.user'), textInput('user', s.user, s.host && !ask ? 'autofocus' : ''))}
      ${connect ? field('password', t('systems.password'), `<input type="password" name="password" autocomplete="off" placeholder="${h(t('systems.passwordHint'))}" ${ask === 'password' ? 'autofocus' : ''} />`) : ''}
      ${field('key', t('systems.key'), textInput('key', s.key, `placeholder="${h(t('systems.keyHint'))}"`))}
      ${connect ? field('lock', t('systems.passphrase'), `<input type="password" name="passphrase" autocomplete="off" ${ask === 'passphrase' ? 'autofocus' : ''} />`) : ''}
      ${field('launcher', t('systems.open'), `<select name="open" data-icon="launcher" aria-label="${h(t('systems.open'))}">${OPENS.map((o) => `<option value="${o}" data-icon="${OPEN_ICONS[o] ?? 'close'}" ${s.open === o ? 'selected' : ''}>${h(t(`systems.open.${o || 'nothing'}`))}</option>`).join('')}</select>`)}
      ${field('tag', t('systems.saveAs'), textInput('name', s.name, `placeholder="${h(connect ? t('systems.saveAsHint') : `${s.user}@${s.host || 'host'}`)}"`))}
      <button hidden></button>
    </form>`;
  const popup = openPopup({
    kind: 'system', title: t(connect ? 'systems.connectTitle' : 'systems.editTitle'), glyph: 'connect', width: 520, body,
    foot: `<span class="grow"></span><button class="button" data-action="close">${icon('close')}<span>${h(t('action.cancel'))}</span></button><button class="button primary" data-system-ok>${icon(connect ? 'connect' : 'save')}<span>${h(t(connect ? 'action.connect' : 'action.save'))}</span></button>`,
    onMount(el, p) {
      const formEl = el.querySelector('form');
      const done = (event) => {
        event.preventDefault();
        const v = Object.fromEntries(new FormData(formEl));
        const port = Number(v.port);
        const bad = [['host', !v.host.trim()], ['user', !v.user.trim()], ['port', !(port > 0 && port < 65536)]].filter(([, wrong]) => wrong);
        for (const n of ['host', 'user', 'port']) formEl.elements[n].classList.toggle('invalid', bad.some(([x]) => x === n));
        if (bad.length) { formEl.elements[bad[0][0]].focus(); return; }
        p.close({ system: { name: v.name.trim(), host: v.host.trim(), port, user: v.user.trim(), key: v.key.trim(), open: v.open }, password: v.password ?? '', passphrase: v.passphrase ?? '', replace });
      };
      formEl.addEventListener('submit', done);
      el.querySelector('[data-system-ok]').addEventListener('click', done);
    },
  });
  return popup.result;
}

async function save(system, replace = '') {
  data.saved = await app.call('saveSystem', { system, replace });
  repaint();
}

/** Connects, asking for what is missing on the way; then opens what was chosen. */
async function connectTo(system, { ask = true, given: typed = null } = {}) {
  let given = typed ?? (ask ? await systemPopup(system, { connect: true }) : { system, password: '', passphrase: '' });
  let accept = '';
  while (given) {
    const s = given.system;
    app.notify('info', t('notice.connecting', { name: s.name || s.host }));
    let r;
    try { r = await app.call('connectSystem', { ...s, password: given.password, passphrase: given.passphrase, accept }); } catch (e) { r = { refused: 'failed', detail: app.errorText(e) }; }
    if (r.id) {
      const old = data.saved.find((x) => x.name === s.name);
      if (s.name) await save(old && !s.open ? { ...s, open: old.open } : s, s.name).catch(() => {});
      app.notify('success', t('notice.connected', { name: s.name || s.host }));
      if (s.open) await openOn(r.id, s.open);
      return r.id;
    }
    if (r.refused === 'newHost') {
      const ok = await confirmPopup({ title: t('systems.newHost'), message: t('systems.newHostText', { host: s.host, fingerprint: r.fingerprint }), ok: t('systems.trust'), cancel: t('action.cancel'), glyph: 'fingerprint', kind: 'newHost' });
      if (!ok) return null;
      accept = r.fingerprint;
      continue;
    }
    if (r.refused === 'changedHost') {
      await confirmPopup({ title: t('systems.changedHost'), message: t('systems.changedHostText', { host: s.host, fingerprint: r.fingerprint }), ok: t('action.ok'), cancel: t('action.close'), danger: true, glyph: 'warning', kind: 'changedHost' });
      return null;
    }
    const message = t(`refused.${r.refused}`, { host: s.host, detail: r.detail }, r.detail);
    app.notify(r.refused === 'needPassword' ? 'info' : 'error', message);
    const asks = { needPassword: 'password', wrongPassword: 'password', needPassphrase: 'passphrase' }[r.refused] ?? '';
    given = await systemPopup(s, { connect: true, message, ask: asks });
  }
  return null;
}

async function connectWsl(name) {
  app.notify('info', t('notice.connecting', { name }));
  let r;
  try { r = await app.call('connectSystem', { wsl: name }); } catch (e) { r = { refused: 'failed', detail: app.errorText(e) }; }
  if (r.id) { app.notify('success', t('notice.connected', { name })); return r.id; }
  app.notify('error', t(`refused.${r.refused}`, { host: name, detail: r.detail }, r.detail));
  return null;
}

/** Connects without asking for the address again. */
export const connectSystemById = (kind, name) => (kind === 'wsl' ? connectWsl(name) : connectTo({ ...data.saved.find((s) => s.name === name), open: '' }, { ask: false }));

export async function onReach(target, go) {
  const value = target.dataset.value ?? '';
  switch (target.dataset.reach) {
    case 'app': return openApp(value);
    case 'open': { const at = value.indexOf(':'); return openOn(Number(value.slice(0, at)), value.slice(at + 1)); }
    case 'close': return app.call('closeSystem', { id: Number(value) }).catch((e) => app.notify('error', app.errorText(e)));
    case 'reload': return loadSystems(true);
    case 'stop-search': return app.call('stopSearch');
    case 'add': { const r = await systemPopup({}, { connect: true }); return r && connectTo(r.system, { given: r }); }
    case 'connect-wsl': return connectWsl(value);
    case 'connect-saved': return connectTo(data.saved.find((s) => s.name === value), { ask: false });
    case 'edit-saved': { const r = await systemPopup(data.saved.find((s) => s.name === value), { connect: false }); return r && save({ ...r.system, name: r.system.name || value }, value).catch((e) => app.notify('error', app.errorText(e))); }
    case 'remove-saved': {
      const ok = await confirmPopup({ title: t('action.remove'), message: t('confirm.removeSystem', { name: value }), ok: t('action.remove'), cancel: t('action.cancel'), danger: true, glyph: 'trash' });
      if (ok) { data.saved = await app.call('removeSystem', { name: value }); repaint(); }
      return undefined;
    }
    case 'connect-named': { const s = data.named.find((x) => x.name === value); return connectTo({ ...s, name: '', key: s.key ?? '', user: s.user || data.user, open: 'terminal' }, { ask: !s.user }); }
    case 'connect-found': { const [host, port] = value.split('|'); return connectTo({ host, port: Number(port) }); }
    case 'start-system': {
      const at = value.indexOf(':');
      const [kind, name] = [value.slice(0, at), value.slice(at + 1)];
      go('apps');
      if (kind === 'wsl') { const id = await connectWsl(name); return id && openOn(id, 'terminal'); }
      if (kind === 'saved') return connectTo(data.saved.find((s) => s.name === name), { ask: false });
      return openOn(Number(name), 'terminal');
    }
    default: return undefined;
  }
}

export async function onReachForm(formEl) {
  const v = Object.fromEntries(new FormData(formEl));
  if (formEl.dataset.reachForm === 'command') {
    const command = v.command.trim();
    if (command) await openOn(Number(formEl.dataset.value), command);
    return;
  }
  Object.assign(form, { range: v.range.trim(), port: v.port.trim() });
  try { await app.call('search', { ranges: form.range.split(/[,\s]+/).filter(Boolean), port: Number(form.port) }); } catch (e) { app.notify('error', app.errorText(e)); }
}
