// Remote files and consoles in the main window (desktop): the accounts (UltraEdit's FTP account manager: FTP,
// FTPS, SFTP; SSH and Telnet for the console), connecting (an unknown SSH host key is shown and trusted on request),
// browsing, opening a remote file as a document (saving writes it back), uploading, and the console sessions shown in
// the bottom panel (src/remote/console.js). Passwords are kept only when the user ticks "remember".
import * as native from '../platform/native.js';
import { REMOTE_KEY, loadList, saveList } from '../domain/settings.js';
import { fromBase64, toBase64 } from '../core/core.js';
import { t } from '../i18n.js';

const newId = () => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
export const DEFAULT_PORTS = { ftp: 21, ftps: 21, 'ftps-implicit': 990, sftp: 22, ssh: 22, telnet: 23 };
export const PROTOCOLS = ['sftp', 'ftp', 'ftps', 'ftps-implicit', 'ssh', 'telnet'];
const FILE_PROTOCOLS = new Set(['ftp', 'ftps', 'ftps-implicit', 'sftp']);
const CONSOLE_PROTOCOLS = new Set(['ssh', 'telnet', 'sftp']);

/** "sftp://user@host:22/path" for a connection and a path. */
export function remoteUrl(info, path) {
  const proto = info.protocol === 'ftps-implicit' ? 'ftps' : info.protocol;
  const port = info.port && info.port !== DEFAULT_PORTS[info.protocol] ? `:${info.port}` : '';
  return `${proto}://${info.user ? `${encodeURIComponent(info.user)}@` : ''}${info.host}${port}${path.startsWith('/') ? '' : '/'}${path}`;
}

export const joinRemote = (dir, name) => (dir.endsWith('/') ? `${dir}${name}` : `${dir}/${name}`);
export const parentRemote = (dir) => { const s = dir.replace(/\/+$/, ''); const i = s.lastIndexOf('/'); return i <= 0 ? '/' : s.slice(0, i); };

/**
 * app: { settings(), notify(kind, text), ask(params), askForm(params) → values | null, docs, structure(), changed(), showConsole() }
 */
export function createRemote(app) {
  const conns = new Map(); // id → { id, info, account, home, path }
  const consoles = []; // { id, title, account, alive, onData(text), onExit() }
  const listeners = [];
  const early = new Map();
  const ended = new Set();
  let listening = false;

  const accounts = () => loadList(REMOTE_KEY);
  function saveAccount(a) {
    const account = { ...a, id: a.id ?? newId(), port: Number(a.port) || DEFAULT_PORTS[a.protocol] || 22 };
    if (!account.savePassword) delete account.password;
    if (!account.savePassword) delete account.passphrase;
    saveList(REMOTE_KEY, [account, ...accounts().filter((x) => x.id !== account.id)]);
    return account;
  }
  const deleteAccount = (id) => saveList(REMOTE_KEY, accounts().filter((x) => x.id !== id));

  /** The connection arguments; asks for a password the account does not keep. */
  async function argsOf(account, extra = {}) {
    const a = { ...account };
    if (!a.password && !a.keyFile && a.protocol !== 'telnet' && a.user !== 'anonymous') {
      const v = await app.askForm({ title: t('remote.password'), icon: 'remoteDlgPassword', message: t('remote.passwordFor', { user: a.user, host: a.host }), fields: [{ key: 'password', type: 'password', label: t('remote.passwordField'), icon: 'remoteDlgPassword' }], okLabel: t('remote.connect'), okIcon: 'link' });
      if (!v) return null;
      a.password = v.password;
    }
    return { protocol: a.protocol, host: a.host, port: Number(a.port) || null, user: a.user ?? '', password: a.password ?? null, keyFile: a.keyFile || null, passphrase: a.passphrase || null, active: Boolean(a.active), insecure: Boolean(a.insecure), path: a.path || null, timeoutMs: 15000, ...extra };
  }

  /** Connects through `command` (remote_connect / term_open_cmd); an unknown host key is asked about first. */
  async function withHostKey(command, args) {
    for (let i = 0; i < 2; i += 1) {
      try { return await native.invoke(command, { args }); } catch (error) {
        const text = native.errorText(error);
        const m = /^HOSTKEY\|(new|changed)\|(.+)$/.exec(text);
        if (!m) throw new Error(text);
        const changed = m[1] === 'changed';
        const choice = await app.ask({ kind: 'hostkey', icon: changed ? 'warning' : 'remoteDlgHostKey', title: t(changed ? 'remote.hostChangedTitle' : 'remote.hostNewTitle'), message: t(changed ? 'remote.hostChanged' : 'remote.hostNew', { host: `${args.host}:${args.port ?? 22}`, fp: m[2] }), buttons: [{ id: 'cancel', label: t('common.cancel'), primary: changed }, { id: 'trust', label: t('remote.trust'), icon: 'remoteDlgTrust', primary: !changed, danger: changed }] });
        if (choice !== 'trust') return null;
        args = { ...args, hostKey: m[2] };
      }
    }
    return null;
  }

  async function connect(account) {
    if (!native.isDesktop()) throw new Error(t('devices.desktopOnly'));
    if (!FILE_PROTOCOLS.has(account.protocol)) throw new Error(t('remote.notFiles'));
    const args = await argsOf(account);
    if (!args) return null;
    const r = await withHostKey('remote_connect', args);
    if (!r) return null;
    const conn = { id: r.id, info: r.info, account: { id: account.id, name: account.name }, home: r.home, path: r.path };
    conns.set(r.id, conn);
    app.notify('success', t('remote.connected', { name: account.name || account.host }));
    app.changed();
    return conn;
  }

  async function disconnect(id) {
    await native.invoke('remote_disconnect', { id }).catch(() => {});
    conns.delete(id);
    app.changed();
  }

  const need = (id) => { const c = conns.get(id); if (!c) throw new Error(t('remote.notConnected')); return c; };
  const list = (id, path) => native.invoke('remote_list', { id, path });

  /** Opens a remote file as a document. */
  async function openFile(id, path) {
    const c = need(id);
    const r = await native.invoke('remote_read', { id, path });
    const name = path.split('/').pop() || path;
    return app.docs.openRemote({ remote: { conn: id, path, url: remoteUrl(c.info, path), account: c.account }, name, bytes: fromBase64(r.data) });
  }

  async function write(doc, bytes) {
    const r = doc.remote;
    if (!conns.has(r.conn)) throw new Error(t('remote.reconnect', { url: r.url }));
    await native.invoke('remote_write', { id: r.conn, path: r.path, data: toBase64(bytes) });
  }

  async function read(doc) {
    const r = doc.remote;
    if (!conns.has(r.conn)) throw new Error(t('remote.reconnect', { url: r.url }));
    return fromBase64((await native.invoke('remote_read', { id: r.conn, path: r.path })).data);
  }

  /** Uploads a text document to a remote folder; the document becomes the remote file. */
  async function upload(tab, id, dir, name = tab.doc.name) {
    const c = need(id);
    const path = joinRemote(dir, name);
    const bytes = await app.docs.encodeDoc(tab.doc, app.docs.outgoing(tab));
    await native.invoke('remote_write', { id, path, data: toBase64(bytes) });
    Object.assign(tab.doc, { remote: { conn: id, path, url: remoteUrl(c.info, path), account: c.account }, name, untitled: false, path: null, handle: null, webKey: remoteUrl(c.info, path) });
    tab.doc.savedDoc = tab.editor.doc();
    tab.doc.modified = false;
    tab.editor.markSaved();
    app.structure();
    return path;
  }

  // ───────── console

  async function ensureListening() {
    if (listening) return;
    listening = true;
    // output can come before term_open answers (the server's greeting): kept until the session exists
    listeners.push(await native.listen('term-output', (p) => { const s = consoles.find((x) => x.id === p.id); if (s) s.onData?.(p.data); else early.set(p.id, (early.get(p.id) ?? '') + p.data); }));
    listeners.push(await native.listen('term-exit', (p) => { const s = consoles.find((x) => x.id === p.id); if (s) { s.alive = false; s.onExit?.(); app.changed(); } else ended.add(p.id); }));
  }

  /** Opens an SSH or Telnet console for an account (an SFTP account opens SSH on the same server). */
  async function openConsole(account, { cols = 120, rows = 30 } = {}) {
    if (!native.isDesktop()) throw new Error(t('devices.desktopOnly'));
    if (!CONSOLE_PROTOCOLS.has(account.protocol)) throw new Error(t('remote.notConsole'));
    await ensureListening();
    const kind = account.protocol === 'telnet' ? 'telnet' : 'ssh';
    const args = await argsOf({ ...account, protocol: kind }, { cols, rows });
    if (!args) return null;
    const r = await withHostKey('term_open_cmd', args);
    if (!r) return null;
    const session = { id: r.id, title: `${kind.toUpperCase()} ${account.user ? `${account.user}@` : ''}${account.host}`, account: { id: account.id, name: account.name }, alive: true, buffer: '', onData: null, onExit: null };
    // output before the terminal is drawn is kept
    session.onData = (text) => { session.buffer += text; if (session.buffer.length > 400000) session.buffer = session.buffer.slice(-300000); };
    session.buffer = early.get(r.id) ?? '';
    early.delete(r.id);
    if (ended.delete(r.id)) session.alive = false;
    consoles.push(session);
    app.showConsole(session);
    app.changed();
    return session;
  }

  const send = (id, data) => native.invoke('term_write', { id, data });
  const resize = (id, cols, rows) => native.invoke('term_resize', { id, cols, rows }).catch(() => {});
  async function closeConsole(id) {
    await native.invoke('term_close', { id }).catch(() => {});
    const i = consoles.findIndex((x) => x.id === id);
    if (i >= 0) consoles.splice(i, 1);
    app.changed();
  }

  return {
    accounts, saveAccount, deleteAccount, connect, disconnect, list, openFile, write, read, upload,
    op: (id, op, path, to = null) => native.invoke('remote_op', { id, op, path, to }),
    stat: (id, path) => native.invoke('remote_stat', { id, path }),
    get conns() { return [...conns.values()]; },
    conn: (id) => conns.get(id) ?? null,
    openConsole, send, resize, closeConsole,
    get consoles() { return consoles; },
  };
}
