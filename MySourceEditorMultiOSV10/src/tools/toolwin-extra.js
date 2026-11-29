// More tool windows (the same frame and helpers as toolwin.js): remote files and consoles (UltraEdit FTP / SFTP /
// SSH / Telnet), Git, and the user's languages (UltraEdit wordfiles). Each asks the main window through `call(op)`
// (src/tools/host-extra.js) and draws from its own state.
import { icon } from '../icons.js';
import { t } from '../i18n.js';

const fmtSize = (n) => (n == null ? '' : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const fmtTime = (ms) => (ms ? new Date(ms).toLocaleString() : '');
const PROTOCOL_LABELS = { sftp: 'SFTP (SSH)', ftp: 'FTP', ftps: 'FTPS (TLS)', 'ftps-implicit': 'FTPS (implicit, 990)', ssh: 'SSH (console)', telnet: 'Telnet (console)' };
const PORTS = { ftp: 21, ftps: 21, 'ftps-implicit': 990, sftp: 22, ssh: 22, telnet: 23 };
const EMPTY_ACCOUNT = () => ({ id: null, name: '', protocol: 'sftp', host: '', port: '22', user: '', password: '', savePassword: false, keyFile: '', passphrase: '', path: '', active: false, insecure: false });

export const EXTRA_SIZES = {
  remote: { width: 1080, height: 720 },
  git: { width: 1000, height: 700 },
  languages: { width: 980, height: 700 },
};
export const EXTRA_PER_PAGE = { accounts: 7, rfiles: 13, gitfiles: 11, commits: 11, blame: 13, ulangs: 8 };

/** h: the helpers of toolwin.js { ctx(), st, call, draw, guarded, btn, input, sel, check, row, seg, area, esc, errorLine, status, pager }. */
export function extraBodies(h) {
  const { st, esc } = h;

  function remoteBody() {
    const ctx = h.ctx();
    st.rem ??= { accounts: null, form: null, conn: null, path: '', items: null, console: Boolean(ctx.params.console), upload: Boolean(ctx.params.upload) };
    const g = st.rem;
    if (!g.accounts && !g.loading) { g.loading = true; h.call('remoteAccounts').then((r) => { g.accounts = r.accounts; g.conns = r.conns; g.loading = false; if (!g.accounts.length) g.form = EMPTY_ACCOUNT(); h.draw(); }).catch(() => {}); }
    const [items, nav] = h.pager('accounts', g.accounts ?? []);
    const fileProto = (p) => ['ftp', 'ftps', 'ftps-implicit', 'sftp'].includes(p);
    const consoleProto = (p) => ['ssh', 'telnet', 'sftp'].includes(p);
    const list = items.map((a) => `<div class="tw-item ${g.connAccount === a.id ? 'active' : ''}"><div class="tw-item-head">${a.protocol === 'telnet' || a.protocol === 'ssh' ? icon('remoteProtoShell') : icon('remoteProtoFiles')}<b>${esc(a.name || a.host)}</b><span class="badge">${esc(a.protocol.toUpperCase())}</span><span class="muted code">${esc(`${a.user ? `${a.user}@` : ''}${a.host}:${a.port}`)}</span><span class="grow"></span>
      ${fileProto(a.protocol) ? h.btn(`rem-connect:${a.id}`, t('remote.connect'), 'link', 'small primary', ctx.desktop ? '' : 'disabled') : ''}${consoleProto(a.protocol) ? h.btn(`rem-console:${a.id}`, t('remote.console'), 'remoteConsole', 'small', ctx.desktop ? '' : 'disabled') : ''}${h.btn(`rem-edit:${a.id}`, t('macro.edit'), 'edit', 'small')}${h.btn(`rem-del:${a.id}`, t('macro.delete'), 'trash', 'small danger')}</div></div>`).join('');
    const f = g.form;
    const protoGlyph = (k) => (k === 'ssh' || k === 'telnet' ? 'remoteProtoShell' : 'remoteProtoFiles');
    const formHtml = f ? `<div class="tw-col remote-form">${h.row('nameField', t('remote.name'), h.input('name', f.name, t('remote.nameHint')))}
        ${h.row('plug', t('remote.protocol'), h.sel('protocol', Object.entries(PROTOCOL_LABELS).map(([k, l]) => [k, l, protoGlyph(k)]), f.protocol, t('remote.protocol'), 'plug'))}
        ${h.row('server', t('remote.host'), `${h.input('host', f.host, 'example.com')}${h.input('port', f.port, String(PORTS[f.protocol] ?? 22), 'class="narrow" inputmode="numeric"')}`)}
        ${h.row('remoteUser', t('remote.user'), h.input('user', f.user, f.protocol.startsWith('ftp') ? 'anonymous' : 'user'))}
        ${f.protocol === 'telnet' ? '' : h.row('remotePassword', t('remote.passwordField'), `<input type="password" data-tw="password" value="${esc(f.password ?? '')}" placeholder="${esc(t('remote.passwordAsk'))}" aria-label="${esc(t('remote.passwordField'))}" autocomplete="off" />${h.check('savePassword', t('remote.savePassword'), f.savePassword, 'remoteSavePassword')}`)}
        ${f.protocol === 'sftp' || f.protocol === 'ssh' ? `${h.row('remoteKeyFile', t('remote.keyFile'), `${h.input('keyFile', f.keyFile, t('remote.keyHint'))}${h.btn('rem-key', t('fif.browse'), 'browseFolder', 'small', ctx.desktop ? '' : 'disabled')}`)}${h.row('remotePassphrase', t('remote.passphrase'), `<input type="password" data-tw="passphrase" value="${esc(f.passphrase ?? '')}" aria-label="${esc(t('remote.passphrase'))}" autocomplete="off" />`)}` : ''}
        ${fileProto(f.protocol) ? h.row('remoteStartFolder', t('remote.path'), h.input('path', f.path, t('remote.pathHint'))) : ''}
        <div class="tw-line wrap">${f.protocol.startsWith('ftp') ? h.check('active', t('remote.active'), f.active, 'swap') : ''}${f.protocol.startsWith('ftps') ? h.check('insecure', t('remote.insecure'), f.insecure, 'remoteInsecure') : ''}</div>
        ${f.savePassword ? `<p class="tw-message muted">${icon('warning')} ${esc(t('remote.savePasswordNote'))}</p>` : ''}
        <div class="tw-line"><span class="grow"></span>${h.btn('rem-cancel', t('common.cancel'), 'cancel', 'small')}${h.btn('rem-save', t('common.save'), 'save', 'primary')}</div></div>` : '';
    let browser = '';
    if (g.conn) {
      const [files, fnav] = h.pager('rfiles', g.items ?? []);
      const rows = files.map((x) => `<tr class="${x.dir ? 'is-dir' : ''}" data-tw-rfile="${esc(x.path)}" data-dir="${x.dir}" title="${esc(x.path)}"><td>${x.dir ? icon('folder') : icon('file')}<span>${esc(x.name)}</span></td><td class="num">${x.dir ? '' : esc(fmtSize(x.size))}</td><td class="muted">${esc(fmtTime(x.mtime))}</td><td class="row-acts">${h.btn(`rem-rename:${x.path}`, t('remote.rename'), 'remoteRename', 'small icon-only')}${h.btn(`rem-delete:${x.path}`, t('macro.delete'), 'trash', 'small danger icon-only')}</td></tr>`).join('');
      browser = `<div class="tw-col remote-browser"><div class="tw-line"><b>${icon('remote')} ${esc(g.connLabel ?? '')}</b><span class="grow"></span>${h.btn('rem-disconnect', t('remote.disconnect'), 'unlink', 'small danger')}</div>
        <div class="tw-line">${h.btn('rem-up', t('remote.up'), 'folderUp', 'small icon-only')}${h.input('rpath', g.path, '/')}${h.btn('rem-go', t('remote.go'), 'chevronRight', 'small icon-only')}${h.btn('rem-refresh', t('remote.refresh'), 'refresh', 'small icon-only')}${h.btn('rem-mkdir', t('remote.mkdir'), 'folderNew', 'small icon-only')}</div>
        <div class="tw-table-wrap" data-keep-scroll="rfiles"><table class="tw-table remote-files"><thead><tr><th>${esc(t('remote.fileName'))}</th><th class="num">${esc(t('remote.size'))}</th><th>${esc(t('remote.modified'))}</th><th></th></tr></thead><tbody>${rows || `<tr><td colspan="4" class="muted">${esc(t('remote.empty'))}</td></tr>`}</tbody></table></div>
        <div class="tw-line">${fnav}<span class="grow"></span>${h.btn('rem-upload', t('remote.upload'), 'upload', g.upload ? 'primary' : '')}</div></div>`;
    }
    const left = `<div class="tw-col"><div class="tw-line"><b>${esc(t('remote.accounts'))}</b><span class="grow"></span>${nav}${h.btn('rem-new', t('remote.newAccount'), 'plus', 'small')}</div><div class="tw-list">${list || `<p class="muted">${esc(t('remote.noAccounts'))}</p>`}</div></div>`;
    const html = `${ctx.desktop ? '' : `<p class="tw-message">${icon('info')} ${esc(t('remote.webNote'))}</p>`}<div class="tw-split">${left}${formHtml || browser || `<div class="tw-col"><p class="muted">${icon('info')} ${esc(t(g.console ? 'remote.pickConsole' : 'remote.hint'))}</p></div>`}</div>${h.status(st.status)}${h.errorLine()}`;
    return { icon: 'remote', title: t('tool.remote'), html };
  }

  function gitBody() {
    st.git ??= { tab: h.ctx().params.tab ?? 'status', data: null, log: null, blame: null, message: '', all: false };
    const g = st.git;
    const load = (op, key) => { if (!g[key] && !g[`${key}Loading`]) { g[`${key}Loading`] = true; h.call(op).then((d) => { g[key] = d; g[`${key}Loading`] = false; h.draw(); }).catch((e) => { g[`${key}Loading`] = false; st.error = String(e?.message ?? e); h.draw(); }); } };
    let body = '';
    if (g.tab === 'status' || g.tab === 'commit') {
      load('gitStatus', 'data');
      const d = g.data;
      const [files, nav] = h.pager('gitfiles', d?.files ?? []);
      const state = (f) => (f.untracked ? '??' : `${f.index}${f.work}`.trim());
      const rows = files.map((f) => `<tr><td><span class="badge ${f.staged ? 'ok' : f.untracked ? '' : 'warn'}">${esc(state(f))}</span></td><td class="code">${esc(f.path)}</td><td class="row-acts">${f.staged ? h.btn(`git-unstage:${f.path}`, t('git.unstage'), 'gitUnstage', 'small') : h.btn(`git-stage:${f.path}`, t('git.stage'), 'gitStage', 'small')}${f.untracked ? '' : h.btn(`git-diff:${f.path}`, t('git.diff'), 'gitDiff', 'small')}${h.btn(`git-open:${f.path}`, t('action.open'), 'folderOpen', 'small')}</td></tr>`).join('');
      const head = d ? `<div class="tw-line">${icon('gitBranch')}<b>${esc(d.branch || '—')}</b>${d.ahead ? `<span class="badge">↑${d.ahead}</span>` : ''}${d.behind ? `<span class="badge">↓${d.behind}</span>` : ''}<span class="muted path">${esc(d.root)}</span><span class="grow"></span>${h.btn('git-refresh', t('remote.refresh'), 'refresh', 'small')}${h.btn('git-pull', t('git.pull'), 'download', 'small')}${h.btn('git-push', t('git.push'), 'gitPush', 'small')}</div>` : '';
      body = `${head}<div class="tw-table-wrap" data-keep-scroll="git"><table class="tw-table"><thead><tr><th>${esc(t('git.state'))}</th><th>${esc(t('git.file'))}</th><th></th></tr></thead><tbody>${rows || `<tr><td colspan="3" class="muted">${esc(d ? t('git.clean') : t('common.loading'))}</td></tr>`}</tbody></table></div><div class="tw-line">${nav}</div>`;
      if (g.tab === 'commit') body += `<div class="tw-col">${h.area('message', g.message, t('git.messageHint'), 4)}<div class="tw-line">${h.check('all', t('git.commitAll'), g.all, 'gitCommitAll')}<span class="grow"></span>${h.btn('git-commit', t('git.commit'), 'gitCommit', 'primary')}</div></div>`;
    } else if (g.tab === 'log') {
      load('gitLog', 'log');
      const [commits, nav] = h.pager('commits', g.log?.commits ?? []);
      const rows = commits.map((c) => `<tr><td class="code">${esc(c.short)}</td><td>${esc(c.subject)}</td><td class="muted">${esc(c.author)}</td><td class="muted">${esc(fmtTime(c.time))}</td><td class="row-acts">${h.btn(`git-rev:${c.hash}`, t('git.compareRev'), 'gitCompareRev', 'small')}</td></tr>`).join('');
      body = `<div class="tw-line">${icon('gitLog')}<b>${esc(g.log?.rel ?? '')}</b><span class="grow"></span>${nav}</div><div class="tw-table-wrap"><table class="tw-table"><thead><tr><th>${esc(t('git.hash'))}</th><th>${esc(t('git.subject'))}</th><th>${esc(t('git.author'))}</th><th>${esc(t('git.date'))}</th><th></th></tr></thead><tbody>${rows || `<tr><td colspan="5" class="muted">${esc(g.log ? t('git.noCommits') : t('common.loading'))}</td></tr>`}</tbody></table></div>`;
    } else if (g.tab === 'blame') {
      load('gitBlame', 'blame');
      const [lines, nav] = h.pager('blame', g.blame?.lines ?? []);
      const rows = lines.map((l) => `<tr data-tw-line="${l.line}" title="${esc(l.summary ?? '')}"><td class="num">${l.line}</td><td class="code">${esc(/^0{40}$/.test(l.hash) ? t('git.notCommitted') : l.hash.slice(0, 8))}</td><td class="muted">${esc(l.author ?? '')}</td><td class="muted">${esc(l.time ? new Date(l.time).toLocaleDateString() : '')}</td><td class="code blame-text">${esc(l.text)}</td></tr>`).join('');
      body = `<div class="tw-line">${icon('gitBlame')}<b>${esc(g.blame?.rel ?? '')}</b><span class="grow"></span>${nav}</div><div class="tw-table-wrap"><table class="tw-table"><thead><tr><th class="num">#</th><th>${esc(t('git.hash'))}</th><th>${esc(t('git.author'))}</th><th>${esc(t('git.date'))}</th><th>${esc(t('git.line'))}</th></tr></thead><tbody>${rows || `<tr><td colspan="5" class="muted">${esc(g.blame ? '' : t('common.loading'))}</td></tr>`}</tbody></table></div>`;
    }
    const tabs = h.seg('tab', [['status', t('git.status'), 'gitBranch'], ['commit', t('git.commit'), 'gitCommit'], ['log', t('git.log'), 'gitLog'], ['blame', t('git.blame'), 'gitBlame']], g.tab);
    const html = `${h.ctx().desktop ? '' : `<p class="tw-message">${icon('info')} ${esc(t('devices.desktopOnly'))}</p>`}<div class="tw-line">${tabs}<span class="grow"></span>${h.btn('git-head', t('git.compareHead'), 'gitCompare', 'small')}</div>${body}${h.status(st.status)}${h.errorLine()}`;
    return { icon: 'gitBranch', title: t('tool.git'), html };
  }

  function languagesBody() {
    st.ul ??= { list: null, cur: { id: null, text: '' } };
    const g = st.ul;
    if (!g.list && !g.loading) { g.loading = true; h.call('userLangs').then((l) => { g.list = l; g.loading = false; h.draw(); }).catch(() => {}); }
    const [items, nav] = h.pager('ulangs', g.list ?? []);
    const list = items.map((x) => `<div class="tw-item ${g.cur.id === x.id ? 'active' : ''}"><div class="tw-item-head">${icon('userLanguage')}<b>${esc(x.name)}</b><span class="muted code">${esc(x.exts.map((e) => `.${e}`).join(' '))}</span><span class="badge">${esc(t('ulang.summary', { groups: x.groups, functions: x.functions }))}</span><span class="grow"></span>${h.btn(`ul-use:${x.langId}`, t('ulang.use'), 'ulangUse', 'small primary')}${h.btn(`ul-edit:${x.id}`, t('macro.edit'), 'edit', 'small')}${h.btn(`ul-del:${x.id}`, t('macro.delete'), 'trash', 'small danger')}</div></div>`).join('');
    const html = `<div class="tw-split"><div class="tw-col"><div class="tw-line"><b>${esc(t('ulang.list'))}</b><span class="grow"></span>${nav}${h.btn('ul-new', t('usertools.new'), 'plus', 'small')}${h.btn('ul-import', t('ulang.import'), 'wordfile', 'small')}</div><div class="tw-list">${list || `<p class="muted">${esc(t('ulang.none'))}</p>`}</div>
      <p class="tw-message muted">${icon('info')} ${esc(t('ulang.hint'))}</p></div>
      <div class="tw-col">${h.area('wordfile', g.cur.text, t('ulang.textHint'), 20, 'class="code"')}<div class="tw-line">${h.btn('ul-sample', t('ulang.sample'), 'ulangSample', 'small')}<span class="grow"></span>${h.btn('ul-save', t('common.save'), 'save', 'primary')}</div></div></div>${h.status(st.status)}${h.errorLine()}`;
    return { icon: 'userLanguage', title: t('tool.languages'), html };
  }

  return { remote: remoteBody, git: gitBody, languages: languagesBody };
}

/** The state object a field of these windows writes to. */
export function extraState(h, kind) {
  const { st } = h;
  if (kind === 'remote') return st.rem?.form ?? null;
  if (kind === 'git') return st.git;
  if (kind === 'languages') return st.ul?.cur ?? null;
  return undefined;
}

/** Field names that write somewhere else than the state object. */
export function extraField(h, kind, key, value) {
  const { st } = h;
  if (kind === 'remote' && key === 'rpath') { st.rem.path = value; return true; }
  if (kind === 'remote' && key === 'protocol' && st.rem?.form) { const f = st.rem.form; if (!f.port || Number(f.port) === PORTS[f.protocol]) f.port = String(PORTS[value] ?? 22); f.protocol = value; return true; }
  if (kind === 'languages' && key === 'wordfile') { st.ul.cur.text = value; return true; }
  return false;
}

export const NOT_MINE = Symbol('not mine');

/** Clicks of these windows; NOT_MINE when the action is not theirs. */
export async function extraClick(h, name, arg, target) {
  const { st, call, draw, guarded } = h;
  const say = (r) => { if (r?.message) { st.status = r.message; draw(); } return r; };
  const rem = st.rem;
  const browse = async (conn, path) => { const r = await guarded(() => call('remoteList', { conn, path })); if (r) { rem.items = r.items; rem.path = r.path; st.page = { ...(st.page ?? {}), rfiles: 0 }; draw(); } return r; };
  switch (name) {
    case 'rem-new': rem.form = EMPTY_ACCOUNT(); return draw();
    case 'rem-edit': { const a = rem.accounts.find((x) => x.id === arg); rem.form = { ...EMPTY_ACCOUNT(), ...a, port: String(a.port ?? '') }; return draw(); }
    case 'rem-cancel': rem.form = null; return draw();
    case 'rem-save': {
      const f = rem.form;
      if (!f.host.trim()) { st.error = t('remote.needHost'); return draw(); }
      const r = await guarded(() => call('remoteSaveAccount', { account: f }));
      if (r) { rem.accounts = r.accounts; rem.form = null; st.status = t('notice.saved', { name: f.name || f.host }); draw(); }
      return undefined;
    }
    case 'rem-del': { const r = await guarded(() => call('remoteDeleteAccount', { id: arg })); if (r) { rem.accounts = r.accounts; draw(); } return undefined; }
    case 'rem-key': { const r = await guarded(() => call('pickAnyFile')); if (r) { rem.form.keyFile = r; draw(); } return undefined; }
    case 'rem-connect': {
      const r = await guarded(() => call('remoteConnect', { id: arg }));
      if (r) { Object.assign(rem, { conn: r.conn, connAccount: arg, connLabel: r.label, items: r.items, path: r.path, form: null }); st.page = { ...(st.page ?? {}), rfiles: 0 }; st.status = ''; draw(); }
      return undefined;
    }
    case 'rem-console': { const r = await guarded(() => call('remoteConsole', { id: arg })); if (r) h.ctx().close(); return undefined; }
    case 'rem-disconnect': await guarded(() => call('remoteDisconnect', { conn: rem.conn })); Object.assign(rem, { conn: null, items: null, path: '', connAccount: null }); return draw();
    case 'rem-up': return browse(rem.conn, rem.path.replace(/\/+$/, '').split('/').slice(0, -1).join('/') || '/');
    case 'rem-go': case 'rem-refresh': return browse(rem.conn, rem.path || '/');
    case 'rem-mkdir': {
      const name0 = await call('promptText', { title: t('remote.mkdir'), value: 'new-folder', glyph: 'folderNew' });
      if (!name0) return undefined;
      const r = await guarded(() => call('remoteOp', { conn: rem.conn, op: 'mkdir', path: `${rem.path.replace(/\/+$/, '')}/${name0}` }));
      if (r) await browse(rem.conn, rem.path);
      return undefined;
    }
    case 'rem-rename': {
      const old = arg.split('/').pop();
      const name0 = await call('promptText', { title: t('remote.rename'), value: old, glyph: 'remoteRename' });
      if (!name0 || name0 === old) return undefined;
      const r = await guarded(() => call('remoteOp', { conn: rem.conn, op: 'rename', path: arg, to: `${arg.slice(0, arg.length - old.length)}${name0}` }));
      if (r) await browse(rem.conn, rem.path);
      return undefined;
    }
    case 'rem-delete': {
      const item = rem.items.find((x) => x.path === arg);
      const r = await guarded(() => call('remoteDelete', { conn: rem.conn, path: arg, dir: Boolean(item?.dir) }));
      if (r) await browse(rem.conn, rem.path);
      return undefined;
    }
    case 'rem-upload': { const r = await guarded(() => call('remoteUpload', { conn: rem.conn, dir: rem.path })); if (r) { say(r); await browse(rem.conn, rem.path); } return undefined; }
    // git
    case 'git-refresh': st.git.data = null; st.git.log = null; st.git.blame = null; return draw();
    case 'git-stage': { const r = await guarded(() => call('gitStage', { path: arg })); if (r) { st.git.data = r; draw(); } return undefined; }
    case 'git-unstage': { const r = await guarded(() => call('gitUnstage', { path: arg })); if (r) { st.git.data = r; draw(); } return undefined; }
    case 'git-diff': return guarded(() => call('gitCompare', { path: arg, rev: 'HEAD' }));
    case 'git-open': return guarded(() => call('gitOpen', { path: arg }));
    case 'git-head': return guarded(() => call('gitCompare', { rev: 'HEAD' }));
    case 'git-rev': return guarded(() => call('gitCompare', { rev: arg }));
    case 'git-commit': { const r = await guarded(() => call('gitCommit', { message: st.git.message, all: st.git.all })); if (r) { st.git.message = ''; st.git.data = r.status; say(r); } return undefined; }
    case 'git-pull': return guarded(() => call('gitPull')).then((r) => { if (r) { st.git.data = null; say(r); } });
    case 'git-push': return guarded(() => call('gitPush')).then(say);
    // user languages
    case 'ul-new': st.ul.cur = { id: null, text: '' }; return draw();
    case 'ul-sample': { const r = await call('userLangSample'); st.ul.cur = { id: null, text: r }; return draw(); }
    case 'ul-edit': { const r = await guarded(() => call('userLangText', { id: arg })); if (r != null) { st.ul.cur = { id: arg, text: r }; draw(); } return undefined; }
    case 'ul-del': { const r = await guarded(() => call('userLangDelete', { id: arg })); if (r) { st.ul.list = r; if (st.ul.cur.id === arg) st.ul.cur = { id: null, text: '' }; draw(); } return undefined; }
    case 'ul-import': { const r = await guarded(() => call('userLangImport')); if (r) { st.ul.cur = { id: null, text: r }; draw(); } return undefined; }
    case 'ul-save': { const r = await guarded(() => call('userLangSave', { id: st.ul.cur.id, text: st.ul.cur.text })); if (r) { st.ul.list = r.list; st.ul.cur.id = r.id; st.status = t('ulang.saved', { names: r.names.join(', ') }); draw(); } return undefined; }
    case 'ul-use': return guarded(() => call('userLangUse', { id: arg })).then(say);
    default: return NOT_MINE;
  }
}

/** Row clicks (a remote file or folder, a blame line). */
export async function extraRowClick(h, target) {
  const { st, call, draw, guarded } = h;
  const rf = target.closest('[data-tw-rfile]');
  if (rf && !target.closest('[data-tw-act]')) {
    const path = rf.dataset.twRfile;
    if (rf.dataset.dir === 'true') { const r = await guarded(() => call('remoteList', { conn: st.rem.conn, path })); if (r) { st.rem.items = r.items; st.rem.path = r.path; st.page = { ...(st.page ?? {}), rfiles: 0 }; draw(); } }
    else await guarded(() => call('remoteOpen', { conn: st.rem.conn, path }));
    return true;
  }
  const bl = target.closest('[data-tw-line]');
  if (bl) { await call('gotoLine', { line: Number(bl.dataset.twLine) }); return true; }
  return false;
}
