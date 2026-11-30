// The main window's side of the windows in toolwin-extra.js: remote files and consoles, Git, user languages.
import * as native from '../platform/native.js';
import { t } from '../i18n.js';
import { SAMPLE_WORDFILE } from '../domain/wordfile.js';

/**
 * app (as for host.js) plus: remote (src/remote/remote.js), git (src/git/git.js), userLangs { list(), text(id), save(id, text), remove(id), use(id) },
 * promptText(options), openFile(path), pickTextFile() → { name, text } | null
 */
export function extraOps(app) {
  const accountsOf = () => app.remote.accounts().map((a) => ({ ...a, password: a.password ? '••••' : '', passphrase: a.passphrase ? '••••' : '' }));
  const fullAccount = (id) => app.remote.accounts().find((a) => a.id === id);
  const textTab = () => { const tab = app.activeTab(); if (tab?.kind !== 'text') throw new Error(t('tool.noDocument')); return tab; };

  return {
    // ───────── remote
    remoteAccounts() { return { accounts: accountsOf(), conns: app.remote.conns.map((c) => ({ id: c.id, account: c.account })) }; },
    remoteSaveAccount({ account }) {
      const old = account.id ? fullAccount(account.id) : null;
      const a = { ...account };
      // the window shows •••• for a kept password: keep the stored one
      if (a.password === '••••') a.password = old?.password ?? '';
      if (a.passphrase === '••••') a.passphrase = old?.passphrase ?? '';
      app.remote.saveAccount(a);
      return { accounts: accountsOf() };
    },
    remoteDeleteAccount({ id }) { app.remote.deleteAccount(id); return { accounts: accountsOf() }; },
    async remoteConnect({ id }) {
      const a = fullAccount(id);
      if (!a) throw new Error(t('remote.noAccount'));
      const c = await app.remote.connect(a);
      if (!c) return null;
      const items = await app.remote.list(c.id, c.path);
      return { conn: c.id, path: c.path, items, label: `${c.info.protocol.toUpperCase()} ${c.info.user ? `${c.info.user}@` : ''}${c.info.host}` };
    },
    async remoteList({ conn, path }) { const items = await app.remote.list(conn, path || '/'); return { items, path: path || '/' }; },
    async remoteOpen({ conn, path }) { await app.remote.openFile(conn, path); return true; },
    async remoteOp({ conn, op, path, to }) { await app.remote.op(conn, op, path, to ?? null); return true; },
    async remoteDelete({ conn, path, dir }) {
      const name = path.split('/').pop();
      const choice = await app.ask({ kind: 'delete', icon: 'trash', title: t('remote.deleteTitle'), message: t('remote.deleteAsk', { name }), buttons: [{ id: 'cancel', label: t('common.cancel'), primary: true }, { id: 'delete', label: t('macro.delete'), icon: 'trash', danger: true }] });
      if (choice !== 'delete') return null;
      await app.remote.op(conn, dir ? 'rmdir' : 'delete', path);
      return true;
    },
    async remoteUpload({ conn, dir }) {
      const tab = textTab();
      const path = await app.remote.upload(tab, conn, dir);
      return { message: t('remote.uploaded', { path }) };
    },
    async remoteDisconnect({ conn }) { await app.remote.disconnect(conn); return true; },
    async remoteConsole({ id }) { const a = fullAccount(id); if (!a) throw new Error(t('remote.noAccount')); const s = await app.remote.openConsole(a); return s ? { id: s.id } : null; },
    async pickAnyFile() { if (!app.desktop) throw new Error(t('devices.desktopOnly')); const [p] = await native.chooseAnyFiles(app.settings().lastDirectory, false); return p ?? null; },
    async promptText(o) { return app.promptText(o); },
    // ───────── git
    async gitStatus() { return app.git.status(app.activeTab()?.doc?.path ?? app.projects.current?.roots?.[0] ?? null); },
    async gitStage({ path }) { const s = await app.git.status(app.activeTab()?.doc?.path ?? app.projects.current?.roots?.[0]); await app.git.stage(s.root, path); return app.git.status(`${s.root}/${path}`); },
    async gitUnstage({ path }) { const s = await app.git.status(app.activeTab()?.doc?.path ?? app.projects.current?.roots?.[0]); await app.git.unstage(s.root, path); return app.git.status(`${s.root}/${path}`); },
    async gitCompare({ path, rev = 'HEAD' }) {
      let tab = app.activeTab();
      if (path) { const s = await app.git.status(tab?.doc?.path ?? app.projects.current?.roots?.[0]); tab = await app.openFile(`${s.root}/${path}`); }
      await app.git.compareWith(tab, rev);
      return true;
    },
    async gitOpen({ path }) { const s = await app.git.status(app.activeTab()?.doc?.path ?? app.projects.current?.roots?.[0]); await app.openFile(`${s.root}/${path}`); return true; },
    async gitLog() { return app.git.log(textTab().doc.path); },
    async gitBlame() { return app.git.blame(textTab()); },
    gotoLine({ line }) { const ed = app.activeEditor(); if (ed) ed.gotoLine(line); return true; },
    async gitCommit({ message, all }) {
      const s = await app.git.status(app.activeTab()?.doc?.path ?? app.projects.current?.roots?.[0]);
      const line = await app.git.commit(s.root, message, { all });
      return { message: line || t('git.committed'), status: await app.git.status(`${s.root}/.`) };
    },
    async gitPull() { const s = await app.git.status(app.activeTab()?.doc?.path ?? app.projects.current?.roots?.[0]); return { message: (await app.git.pull(s.root)) || t('git.upToDate') }; },
    async gitPush() { const s = await app.git.status(app.activeTab()?.doc?.path ?? app.projects.current?.roots?.[0]); return { message: (await app.git.push(s.root)) || t('git.pushed') }; },
    // ───────── user languages
    userLangs() { return app.userLangs.list(); },
    userLangText({ id }) { return app.userLangs.text(id); },
    userLangSample() { return SAMPLE_WORDFILE; },
    userLangSave({ id, text }) { return app.userLangs.save(id, text); },
    userLangDelete({ id }) { app.userLangs.remove(id); return app.userLangs.list(); },
    async userLangImport() { const f = await app.pickTextFile(['uew', 'txt']); return f?.text ?? null; },
    userLangUse({ id }) { const name = app.userLangs.use(id); return { message: t('ulang.applied', { name }) }; },
  };
}
