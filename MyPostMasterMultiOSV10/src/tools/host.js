// The main window's half of the tool windows: each `op` a tool window asks for (tools/toolwin.js `call`) — the
// window never touches the workspace itself.
import { t } from '../i18n.js';
import { newEnvironment } from '../workspace/model.js';
import { parseCookies } from '../views/response.js';

export function createToolHost(app) {
  const ws = () => app.workspace.state;
  const W = () => app.workspace;
  const conv = () => app.services.convert();
  const fileName = (s) => String(s ?? 'export').replace(/[\\/:*?"<>|]+/g, '_');

  async function saveText(name, text, mime = 'application/json') {
    if (app.desktop) {
      const path = await app.native.chooseSavePath(name, ['all']);
      if (!path) return null;
      await app.native.writeTextFile(path, text, '');
      return path.split(/[\\/]/).pop();
    }
    await app.native.saveFileWeb(new Blob([text], { type: mime }), { name, saveAs: true, mime });
    return name;
  }

  async function pickFiles(multiple) {
    if (app.desktop) {
      const paths = await app.native.chooseAnyFiles(app.settings().lastDirectory, multiple);
      if (!paths?.length) return [];
      return Promise.all(paths.map(async (p) => ({ name: p.split(/[\\/]/).pop(), path: p, text: await app.native.readTextFile(p, '') })));
    }
    const files = await app.native.pickWithInput('.json,.yaml,.yml,.txt,.har,.raml,.wsdl,.xml,.graphql,.gql,.sh,.curl', multiple);
    return Promise.all((files ?? []).map(async (f) => ({ name: f.name, text: await f.text() })));
  }

  const cookieView = () => ({ cookies: ws().cookies, allowlist: app.settings().cookieAllowlist ?? [] });
  const envList = () => ({ list: ws().environments.map((e) => ({ id: e.id, name: e.name, color: e.color, count: e.values.length })), active: ws().meta.activeEnvironment, globals: ws().globals.values.length });

  const ops = {
    copy: ({ text }) => app.copyText(text),
    openTool: ({ kind, params }) => app.openTool(kind, params ?? {}),
    setSetting: ({ key, value }) => app.updateSettings({ [key]: value }),
    // import
    pickImport: ({ multiple }) => pickFiles(multiple),
    async pickImportFolder() {
      if (app.desktop) {
        const dir = await app.native.chooseFolder(app.settings().lastDirectory);
        if (!dir) return [];
        const entries = await app.native.invoke('explorer_list', { path: dir }).catch(() => []);
        const files = (entries.entries ?? entries).filter((e) => !e.dir && /\.(json|ya?ml|har|raml|wsdl|graphql)$/i.test(e.name));
        return Promise.all(files.slice(0, 200).map(async (e) => ({ name: e.name, text: await app.native.readTextFile(e.path ?? `${dir}/${e.name}`, '') })));
      }
      if (typeof globalThis.showDirectoryPicker !== 'function') throw new Error(t('import.noFolderPicker'));
      const handle = await globalThis.showDirectoryPicker();
      const out = [];
      for await (const entry of handle.values()) if (entry.kind === 'file' && /\.(json|ya?ml|har|raml|wsdl|graphql)$/i.test(entry.name)) out.push({ name: entry.name, text: await (await entry.getFile()).text() });
      return out;
    },
    async fetchText({ url }) {
      const { send } = await import('../net/http.js');
      const r = await send({ method: 'GET', url, headers: [{ key: 'Accept', value: 'application/json, application/yaml, */*' }], body: null, options: {} }, { settings: app.settings(), ...app.services.networkOptions() });
      if (r.status >= 400) throw new Error(`HTTP ${r.status}`);
      return { text: r.text ?? '' };
    },
    async detect({ text, name }) { try { return (await conv()).detectFormat(text, name); } catch { return { format: 'unknown' }; } },
    async importFiles({ files, strategy }) {
      app.updateSettings({ importFolderStrategy: strategy }, { quiet: true });
      let collections = 0;
      let environments = 0;
      for (const f of files) {
        const r = await app.services.importText(f.text, f.name);
        collections += r.collections?.length ?? 0;
        environments += r.environments?.length ?? 0;
      }
      return { message: t('import.done', { collections, environments }) };
    },
    // export
    exportTargets: () => ({ collections: ws().collections.map((c) => ({ id: c.info._postman_id, name: c.info.name })), environments: ws().environments.map((e) => ({ id: e.id, name: e.name })) }),
    async export({ what, format, withCurrent, copy }) {
      const lib = await conv();
      let text;
      let name;
      const withValues = (env, scopeId) => (withCurrent ? { ...env, values: env.values.map((v) => ({ ...v, value: W().currentValue(scopeId, v.key, v.value) })) } : env);
      if (what === 'dump') {
        text = JSON.stringify(lib.exportDump({ collections: ws().collections, environments: ws().environments.map((e) => withValues(e, e.id)), globals: withValues(ws().globals, 'globals') }), null, 2);
        name = `${fileName(W().current()?.name)}.postman_dump.json`;
      } else if (what.startsWith('env:')) {
        const id = what.slice(4);
        if (id === 'globals') { text = JSON.stringify(lib.exportGlobals(withValues(ws().globals, 'globals')), null, 2); name = 'globals.postman_globals.json'; }
        else { const e = W().environment(id); text = JSON.stringify(lib.exportEnvironment(withValues(e, id)), null, 2); name = `${fileName(e.name)}.postman_environment.json`; }
      } else {
        const c = W().collection(what.slice(4));
        if (format === 'openapi3' || format === 'openapi3json' || format === 'openapi31') { text = lib.exportOpenApi(c, { version: format === 'openapi31' ? '3.1.0' : '3.0.3', format: format === 'openapi3json' ? 'json' : 'yaml' }); name = `${fileName(c.info.name)}.openapi.${format === 'openapi3json' ? 'json' : 'yaml'}`; }
        else if (format === 'curl' || format === 'har') {
          const resolved = [];
          for (const r of app.allRequests(c)) { const tab = { kind: 'request', draft: r, ref: { collectionId: c.info._postman_id, itemId: r.id } }; const x = await app.services.codeRequest(tab, { resolve: false }); if (x) resolved.push(x); }
          if (format === 'curl') { const g = await app.services.codegen(); text = `#!/bin/sh\n# ${c.info.name}\n\n${resolved.map((x) => g.generate(x, 'curl', 'curl', { multiLine: true })).join('\n\n')}\n`; name = `${fileName(c.info.name)}.sh`; }
          else { text = JSON.stringify(lib.exportHar(resolved.map((x) => ({ request: x, response: { status: 0, statusText: '', httpVersion: 'HTTP/1.1', headers: [], bodyText: '', bodySize: 0, timings: {}, startedDateTime: new Date().toISOString() } }))), null, 2); name = `${fileName(c.info.name)}.har`; }
        } else { text = JSON.stringify(lib.exportCollection(c, format), null, 2); name = `${fileName(c.info.name)}.postman_collection.json`; }
      }
      if (copy) { await app.copyText(text); return { message: t('notice.copiedText') }; }
      const saved = await saveText(name, text, /yaml/.test(name) ? 'application/yaml' : 'application/json');
      return { message: saved ? t('notice.exported', { name: saved }) : t('notice.cancelled') };
    },
    // code
    async code({ lang, variant }) {
      const g = await app.services.codegen();
      const tab = app.activeTab();
      const l = g.LANGUAGES.find((x) => x.id === (lang ?? app.settings().codeLanguage)) ?? g.LANGUAGES.find((x) => x.id === 'curl') ?? g.LANGUAGES[0];
      const v = l.variants.find((x) => x.id === (variant ?? app.settings().codeVariant)) ?? l.variants[0];
      app.updateSettings({ codeLanguage: l.id, codeVariant: v.id }, { quiet: true });
      const resolve = app.settings().codeResolveVars !== false;
      const resolved = tab?.kind === 'request' ? await app.services.codeRequest(tab, { resolve }) : null;
      let code = t('right.codeNone');
      if (resolved) { try { code = g.generate(resolved, l.id, v.id, { indentType: app.settings().indentType === 'tab' ? 'Tab' : 'Space', indentCount: app.settings().indentSize ?? 2, ...(app.settings().codeOptions?.[l.id] ?? {}) }); } catch (error) { code = `// ${error.message}`; } }
      return { lang: l.id, variant: v.id, resolve, title: `${tab?.draft?.name ?? ''} — ${l.label}${l.variants.length > 1 ? ` · ${v.label}` : ''}`, code, languages: g.LANGUAGES.map((x) => ({ id: x.id, label: x.label, variants: x.variants.map((y) => ({ id: y.id, label: y.label })) })) };
    },
    codeOptions: () => app.services.codeOptions(),
    // environments
    envList,
    async envNew() { const name = await app.promptText({ title: t('env.new'), value: t('env.newName'), glyph: 'environment' }); if (name) W().addEnvironment(newEnvironment(name)); return envList(); },
    async envImport() { for (const f of await pickFiles(true)) await app.services.importText(f.text, f.name); return envList(); },
    envUse: ({ id }) => { W().setActiveEnvironment(id); return envList(); },
    envOpen: ({ id }) => app.openEnvironment(id),
    envDuplicate: ({ id }) => { const e = W().environment(id); const copy = structuredClone(e); copy.id = newEnvironment().id; copy.name = `${e.name} ${t('save.copySuffix')}`; W().addEnvironment(copy); return envList(); },
    async envDelete({ id }) {
      const e = W().environment(id);
      if (await app.ask({ kind: 'delete', icon: 'trash', title: t('confirm.deleteTitle'), message: t('confirm.deleteItem', { name: e.name }), buttons: [{ id: 'cancel', label: t('common.cancel') }, { id: 'delete', label: t('common.delete'), icon: 'trash', danger: true, primary: true }] }) !== 'delete') return null;
      for (const tab of app.state.tabs.filter((x) => x.ref?.envId === id)) await app.closeTab(tab, { force: true });
      W().removeEnvironment(id);
      return envList();
    },
    // cookies
    cookiesList: cookieView,
    cookieSave({ domain, raw, original }) {
      const [c] = parseCookies([raw]);
      if (!c?.name) throw new Error(t('cookie.badRaw'));
      const cookie = { name: c.name, value: c.value, domain: (c.domain || domain).replace(/^\./, ''), hostOnly: !c.domain, path: c.path || '/', expires: c.expires && !c.expires.startsWith('max-age') ? Date.parse(c.expires) || null : c.expires?.startsWith('max-age') ? Date.now() + Number(c.expires.slice(8)) * 1000 : null, httpOnly: c.httpOnly, secure: c.secure, sameSite: c.sameSite || null };
      ws().cookies = ws().cookies.filter((x) => !(x.domain === domain && ((original && x.name === original.name && x.path === original.path) || (x.name === cookie.name && x.path === cookie.path))));
      ws().cookies.push(cookie);
      W().changed('cookies');
      return cookieView();
    },
    cookieDelete({ domain, name, path }) { ws().cookies = ws().cookies.filter((x) => !(x.domain === domain && (name == null || (x.name === name && x.path === path)))); W().changed('cookies'); return cookieView(); },
    cookiesClear() { ws().cookies = []; W().changed('cookies'); return cookieView(); },
    cookieAllowlist({ list }) { app.updateSettings({ cookieAllowlist: list }, { quiet: true }); return true; },
    // vault
    vaultState: () => ({ set: W().vaultIsSet(), open: Boolean(ws().vaultOpen), secrets: ws().vaultOpen ?? [] }),
    async vaultUnlock({ password }) {
      if (!W().vaultIsSet()) await W().saveVault([], password); else await W().unlockVault(password).catch((e) => { throw new Error(e.code === 'password' ? t('vault.wrong') : e.message); });
      app.variablesChanged();
      return { set: true, open: true, secrets: ws().vaultOpen };
    },
    vaultLock() { W().lockVault(); app.variablesChanged(); return true; },
    async vaultSave({ secrets }) { await W().saveVault(secrets); app.variablesChanged(); return true; },
    async vaultReset() {
      if (await app.ask({ kind: 'vault', icon: 'trash', title: t('vault.reset'), message: t('vault.resetAsk'), buttons: [{ id: 'cancel', label: t('common.cancel') }, { id: 'ok', label: t('vault.reset'), icon: 'trash', danger: true, primary: true }] }) !== 'ok') return null;
      ws().vault = { encrypted: null }; ws().vaultOpen = null; W().changed('vault'); return true;
    },
    // certificates, proxy
    certsGet: () => structuredClone(ws().certs ?? { ca: { enabled: false, paths: [] }, client: [] }),
    certsSave({ certs }) { ws().certs = certs; W().changed('certs'); return true; },
    async pickPath({ kind }) {
      if (!app.desktop) throw new Error(t('certs.desktopOnly'));
      const filters = kind === 'pfxPath' ? [{ name: 'PFX / P12', extensions: ['pfx', 'p12'] }] : [{ name: 'PEM / CRT / KEY', extensions: ['pem', 'crt', 'cer', 'key'] }];
      const [p] = await app.native.chooseFiles(app.settings().lastDirectory, [...filters, { name: '*', extensions: ['*'] }], false);
      return p ?? null;
    },
    async proxyGet() {
      const s = app.settings();
      const system = app.desktop ? await app.native.invoke('system_proxy').catch(() => null) : null;
      return { settings: { mode: s.proxyMode ?? 'none', url: s.proxyUrl ?? '', auth: Boolean(s.proxyAuth), user: s.proxyUser ?? '', password: s.proxyPassword ?? '', bypass: s.proxyBypass ?? 'localhost, 127.0.0.1' }, system };
    },
    proxySave({ settings }) { app.updateSettings({ proxyMode: settings.mode, proxyUrl: settings.url, proxyAuth: settings.auth, proxyUser: settings.user, proxyPassword: settings.password, proxyBypass: settings.bypass }); app.renderStatus(); return true; },
    // tokens
    tokensList: () => ws().tokens,
    tokenDelete({ id }) { ws().tokens = id ? ws().tokens.filter((x) => x.id !== id) : []; W().changed('tokens'); return ws().tokens; },
    // workspaces
    wsList: () => ({ list: ws().workspaces, current: ws().id }),
    async wsCreate({ name }) { const w = await W().createWorkspace(name); await app.services.switchWorkspace(w.id); return w; },
    wsOpen: ({ id }) => app.services.switchWorkspace(id),
    async wsRename({ id }) { const w = ws().workspaces.find((x) => x.id === id); const name = await app.promptText({ title: t('action.rename'), value: w.name, glyph: 'rename' }); if (!name) return null; await W().renameWorkspace(id, name); app.renderAll(); return true; },
    async wsDelete({ id }) {
      const w = ws().workspaces.find((x) => x.id === id);
      if (await app.ask({ kind: 'delete', icon: 'trash', title: t('confirm.deleteTitle'), message: t('ws.deleteAsk', { name: w.name }), buttons: [{ id: 'cancel', label: t('common.cancel') }, { id: 'delete', label: t('common.delete'), icon: 'trash', danger: true, primary: true }] }) !== 'delete') return null;
      await W().deleteWorkspace(id);
      return true;
    },
    // capture
    captureState: () => ({ running: app.services.captureInfo(), port: app.settings().capturePort ?? 5555 }),
    async captureStart({ port, filter, session }) { app.updateSettings({ capturePort: port }, { quiet: true }); return app.services.startCapture({ port, filter, sessionName: session }); },
    captureStop: () => app.services.stopCapture(),
  };

  return {
    ops,
    async handle(data) {
      const { tool, op, args, seq } = data;
      const fn = ops[op];
      try {
        if (!fn) throw new Error(`unknown tool op ${op}`);
        const result = await fn(args ?? {});
        app.popups.post(tool, { type: 'tool-reply', seq, result: result === undefined ? null : JSON.parse(JSON.stringify(result ?? null)) });
      } catch (error) {
        app.popups.post(tool, { type: 'tool-reply', seq, error: String(error?.message ?? error) });
      }
    },
  };
}
