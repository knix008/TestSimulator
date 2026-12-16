// Whole desktops: the desktop environment of a connected system, or the login screen of a display
// manager (XDMCP), each in one window. The server side is src-tauri/src/desk.rs.
import { getLanguage, t } from './i18n.js';
import { icon } from './icons.js';
import { connectSystemById, reachState } from './reach.js';
import { escapeHtml } from './ui/dom.js';

const h = escapeHtml;

/** What a desktop's command is called. */
const NAMES = { startxfce4: 'Xfce', 'startplasma-x11': 'KDE Plasma', 'gnome-session': 'GNOME', 'mate-session': 'MATE', 'cinnamon-session': 'Cinnamon', startlxqt: 'LXQt', startlxde: 'LXDE', enlightenment_start: 'Enlightenment', 'icewm-session': 'IceWM', 'openbox-session': 'Openbox', startfluxbox: 'Fluxbox', fluxbox: 'Fluxbox', wmaker: 'Window Maker' };
const SIZES = ['1024x768', '1280x800', '1440x900', '1600x900', '1920x1080', '2560x1440', 'full'];

let desks = [];
let found = null;
let searching = false;
let app = null;
let repaint = () => {};
const form = { system: '', desktop: '', command: '', size: '1280x800', host: '', loginSize: '1280x800' };

export const desksState = () => desks;

export function bindDesktops(theApp, paint) {
  app = theApp;
  repaint = paint;
}
export async function loadDesktops() {
  desks = await app.call('desktops');
  repaint();
}
export function onDeskEvent(event) {
  if (event.type !== 'desks') return false;
  desks = event.desks;
  repaint();
  return true;
}

// ───────────────────────── the page

const options = (list, chosen) => list.map(([value, label, glyph]) => `<option value="${h(value)}" data-icon="${glyph}" ${value === chosen ? 'selected' : ''}>${h(label)}</option>`).join('');
const row = (glyph, label, control) => `<div class="row"><span class="row-label">${icon(glyph)}<span>${h(label)}</span></span><span class="row-control">${control}</span></div>`;
const sizes = (name, chosen) => `<select name="${name}" data-desk-field="${name}" data-icon="resize" aria-label="${h(t('desk.size'))}">${options(SIZES.map((s) => [s, s === 'full' ? t('desk.full') : s.replace('x', ' × '), s === 'full' ? 'fullscreen' : 'monitor']), chosen)}</select>`;

/** The systems a desktop can come from: connected ones first, then those that are connected on the way. */
function systems() {
  const { data, sessions } = reachState();
  return [
    ...sessions.map((s) => ({ id: `session:${s.id}`, name: s.name, desktops: s.desktops ?? [] })),
    ...data.wsl.filter((n) => !sessions.some((s) => s.kind === 'wsl' && s.host === n)).map((n) => ({ id: `wsl:${n}`, name: `${n} (WSL)` })),
    ...data.saved.filter((s) => !sessions.some((x) => x.name === s.name)).map((s) => ({ id: `saved:${s.name}`, name: s.name })),
  ];
}

export function desktopsHtml() {
  const all = systems();
  const system = all.find((s) => s.id === form.system) ?? all[0];
  const there = system?.desktops ?? [];
  const chosen = there.includes(form.desktop) ? form.desktop : there[0] ?? 'other';
  const open = `<form class="desk-form" data-reach-form="desktop">
      ${row('hostName', t('desk.system'), `<select name="system" data-desk-field="system" data-icon="hostName" aria-label="${h(t('desk.system'))}">${options(all.map((s) => [s.id, s.name, s.id.startsWith('wsl') ? 'linux' : s.id.startsWith('saved') ? 'systems' : 'connect']), system?.id)}</select>`)}
      ${system?.desktops
        ? row('desktops', t('desk.environment'), `<select name="desktop" data-desk-field="desktop" data-icon="desktops" aria-label="${h(t('desk.environment'))}">${options([...there.map((d) => [d, NAMES[d] ?? d, 'desktops']), ['other', t('desk.other'), 'terminal']], form.desktop === 'other' ? 'other' : chosen)}</select>`)
        : `<p class="page-note">${icon('info')}<span>${h(t('desk.connectFirst'))}</span></p>`}
      ${system?.desktops && (form.desktop === 'other' || !there.length) ? row('terminal', t('desk.command'), `<input type="text" name="command" value="${h(form.command)}" placeholder="startxfce4" spellcheck="false" autocomplete="off" aria-label="${h(t('desk.command'))}" />`) : ''}
      ${row('resize', t('desk.size'), sizes('size', form.size))}
      ${system?.desktops && !there.length ? `<p class="page-note">${icon('warning')}<span>${h(t('desk.noneThere'))}</span></p>` : ''}
      <div class="card-actions"><button class="button primary" ${system ? '' : 'disabled'}>${icon(system?.desktops ? 'desktops' : 'connect')}<span>${h(t(system?.desktops ? 'desk.open' : 'action.connect'))}</span></button></div>
    </form>`;
  const login = `<form class="desk-form" data-reach-form="login">
      <p class="page-note">${icon('warning')}<span>${h(t('desk.loginNote'))}</span></p>
      ${row('hostName', t('systems.host'), `<input type="text" name="host" value="${h(form.host)}" placeholder="192.168.0.10" spellcheck="false" autocomplete="off" aria-label="${h(t('systems.host'))}" />`)}
      ${row('resize', t('desk.size'), sizes('loginSize', form.loginSize))}
      <div class="card-actions"><button type="button" class="button" data-desk="find" ${searching ? 'disabled' : ''}>${icon('search')}<span>${h(t(searching ? 'desk.finding' : 'desk.find'))}</span></button>
        <button class="button primary">${icon('desktops')}<span>${h(t('desk.openLogin'))}</span></button></div>
      ${found ? (found.length ? `<div class="system-list">${found.map((m) => `<div class="system-row">${icon('monitor')}<span class="system-name" title="${h(m.name)}">${h(m.name || m.ip)}</span><span class="muted mono system-detail">${h(m.ip)}</span><span class="muted system-note" title="${h(m.status)}">${h(m.status)}</span><span class="row-buttons"><button type="button" class="button small" data-desk="login" data-value="${h(m.ip)}" ${m.willing ? '' : 'disabled'}>${icon('desktops')}<span>${h(t('desk.openShort'))}</span></button></span></div>`).join('')}</div>` : `<div class="row empty">${icon('info')}<span>${h(t('desk.foundNone'))}</span></div>`) : ''}
    </form>`;
  return `<div class="page-cards one">
    <section class="page-card" data-card="openDesks">
      <h3>${icon('desktops')}<span>${h(t('card.openDesks'))}</span></h3>
      ${desks.length ? `<div class="system-list">${desks.map((d) => `<div class="system-row">${icon(d.kind === 'wsl' ? 'linux' : d.kind === 'ssh' ? 'hostName' : 'user')}<span class="system-name" title="${h(d.name)}">${h(d.name)}</span><span class="muted system-detail">${h(d.kind === 'xdmcp' ? t('desk.login') : NAMES[d.command] ?? d.command)}</span><span class="muted system-note">${h(t('desk.programs', { n: d.programs, display: d.display }))}</span><span class="row-buttons"><button class="button small danger" data-desk="close" data-value="${d.id}">${icon('close')}<span>${h(t('desk.close'))}</span></button></span></div>`).join('')}</div>` : `<div class="row empty">${icon('info')}<span>${h(t('desk.none'))}</span></div>`}
      <p class="page-note">${icon('info')}<span>${h(t('desk.keys'))}</span></p>
    </section>
    <section class="page-card" data-card="desktop"><h3>${icon('systems')}<span>${h(t('card.desktop'))}</span></h3>${open}</section>
    <section class="page-card" data-card="login"><h3>${icon('user')}<span>${h(t('card.login'))}</span></h3>${login}</section>
  </div>`;
}

// ───────────────────────── doing

/** "1280x800" or "full" as the command's arguments. */
function sizeOf(value) {
  const ratio = globalThis.devicePixelRatio || 1;
  if (value === 'full') return { full: true, width: Math.round(screen.width * ratio), height: Math.round(screen.height * ratio) };
  const [width, height] = value.split('x').map(Number);
  return { full: false, width, height };
}

async function login(host) {
  app.notify('info', t('notice.connecting', { name: host }));
  try {
    const r = await app.call('openLogin', { host, language: getLanguage(), ...sizeOf(form.loginSize) });
    if (r.refused) app.notify('error', t(`refused.${r.refused}`, { host, detail: r.detail }, r.detail));
  } catch (e) { app.notify('error', app.errorText(e)); }
}

export async function onDesk(target) {
  switch (target.dataset.desk) {
    case 'close': return app.call('closeDesktop', { id: Number(target.dataset.value) });
    case 'login': return login(target.dataset.value);
    case 'find': {
      searching = true;
      repaint();
      try { found = await app.call('findLogins', { host: form.host }); } finally { searching = false; repaint(); }
      return undefined;
    }
    default: return undefined;
  }
}

/** A choice on the page: what it shows below may depend on it. */
export function onDeskField(target) {
  form[target.dataset.deskField] = target.value;
  repaint();
}

export async function onDeskForm(formEl) {
  const v = Object.fromEntries(new FormData(formEl));
  if (formEl.dataset.reachForm === 'login') {
    Object.assign(form, { host: v.host.trim(), loginSize: v.loginSize });
    if (!form.host) { formEl.elements.host.focus(); return undefined; }
    return login(form.host);
  }
  Object.assign(form, { system: v.system, size: v.size, desktop: v.desktop ?? form.desktop, command: (v.command ?? form.command).trim() });
  const [kind, name] = [v.system.slice(0, v.system.indexOf(':')), v.system.slice(v.system.indexOf(':') + 1)];
  if (kind !== 'session') {
    const id = await connectSystemById(kind, name);
    if (id) { form.system = `session:${id}`; repaint(); }
    return undefined;
  }
  const command = v.desktop && v.desktop !== 'other' ? v.desktop : form.command;
  if (!command) { formEl.elements.command?.focus(); return undefined; }
  app.notify('info', t('notice.opening', { name: NAMES[command] ?? command }));
  try { await app.call('openDesktop', { id: Number(name), command, language: getLanguage(), ...sizeOf(form.size) }); } catch (e) { app.notify('error', app.errorText(e)); }
  return undefined;
}
