// The host-agnostic API of MyLauncher. Both hosts wrap it:
//
//   host/desktop.js      → POST /api/<name>   (the Node service the Tauri shell starts)
//   server/server.js     → POST /api/<name>   (the web version)
//
// The renderer (src/lib/backend.js) calls `call(name, args)` through whichever
// transport is present. Building and installing happen on the machine this
// process runs on.
'use strict';

const os = require('os');
const path = require('path');
const { createStore } = require('./store');
const { createTools } = require('./tools');
const { createJobs } = require('./jobs');
const { createEvents } = require('./events');
const { createManager } = require('./manager');
const gh = require('./github');
const { OS_KEY, openExternal, revealPath, defaultInstallRoot, exists } = require('./util');

function serializeError(err) {
  if (!err) return { code: 'UNKNOWN', message: 'Unknown error' };
  return { code: err.code || 'ERROR', message: err.message || String(err), path: err.path || undefined, stack: err.stack || undefined };
}

// MyLauncher's default repository: the one it is developed in. Registered on the first start of every
// installation (desktop and web); the user can add others, and a default the user removed is not brought back.
const DEFAULT_SOURCE = 'https://github.com/knix008/TestSimulator';

function createApi({ name = 'web', version = '', buildInfo = null, configDir, defaultSource = DEFAULT_SOURCE } = {}) {
  const store = createStore(configDir);
  const events = createEvents();
  const tools = createTools({ toolsDir: path.join(store.dir, 'tools'), getSettings: () => store.settings() });
  const jobs = createJobs({ logDir: path.join(store.dir, 'logs'), onChange: (j) => events.emit('jobs', { id: j.id }) });
  const manager = createManager({ store, tools, jobs, events });
  // MLA_NO_DEFAULT_SOURCE=1: tests start without it (no network).
  if (!process.env.MLA_NO_DEFAULT_SOURCE) manager.ensureDefaultSource(defaultSource || DEFAULT_SOURCE);
  manager.startScheduler();

  const methods = {
    'app.info': async () => ({
      host: name, version, buildInfo, platform: process.platform, os: OS_KEY, arch: process.arch,
      configDir: store.dir, home: os.homedir(), hostname: os.hostname(), sep: path.sep,
      workDir: store.settings().workDir || path.join(store.dir, 'work'),
      installRoot: store.settings().installRoot || defaultInstallRoot(),
      toolsDir: path.join(store.dir, 'tools'),
    }),

    'session.get': async () => store.settings(),
    'session.save': async (patch) => store.saveSettings(patch),

    'sources.list': async () => manager.listSources(),
    'sources.add': async ({ url, branch }) => manager.addSource({ url, branch }),
    'sources.remove': async ({ id }) => manager.removeSource(id),
    'sources.scan': async ({ id }) => manager.scanSource(id, { force: true }),
    'repo.parse': async ({ url }) => gh.parseRepoUrl(url),

    'apps.list': async () => manager.listApps(),
    'apps.get': async ({ id }) => manager.appDetail(id),
    'apps.icons': async ({ ids }) => manager.icons(ids),
    'apps.settings': async ({ id, patch }) => manager.updateAppSettings(id, patch || {}),
    'apps.seen': async ({ ids }) => manager.markSeen(ids),
    'apps.launch': async ({ id }) => manager.launch(id),
    'apps.check': async () => manager.checkAll({ manual: true }),
    'apps.refresh': async () => manager.refresh(),
    'apps.cleanSource': async ({ id }) => manager.cleanSource(id),
    'apps.openFolder': async ({ id, which }) => {
      const d = manager.appDetail(id);
      const p = which === 'source' ? d.sourceDir : which === 'install' ? (d.installed && (d.installed.location || (d.installed.exe && path.dirname(d.installed.exe)))) : which === 'data' ? (d.dataPaths.find((x) => x.exists) || {}).path : '';
      if (!p || !exists(p)) throw Object.assign(new Error('The folder does not exist'), { code: 'ENOENT' });
      return revealPath(p);
    },

    'jobs.start': async ({ id, action, silent }) => manager.startJob(id, action, { silent: !!silent }),
    'jobs.uninstall': async ({ id, removeData }) => manager.startJob(id, 'uninstall', { removeData }),
    'jobs.list': async () => jobs.list(),
    'jobs.log': async ({ id, since, wait }) => jobs.log({ id, since: since || 0, wait: wait || 0 }),
    'jobs.cancel': async ({ id }) => jobs.cancel(id),
    'jobs.clear': async () => jobs.clearFinished(),

    'tools.list': async ({ refresh } = {}) => tools.listAsync({ refresh: !!refresh }),
    'tools.install': async ({ id, reinstall }) => manager.installToolJob(id, { reinstall: !!reinstall }),
    'tools.remove': async ({ id }) => { const r = tools.remove(id); events.emit('tools', {}); return r; },
    'tools.usage': async () => tools.usage(),

    'events.poll': async ({ since, wait }) => events.poll({ since: since || 0, wait: wait || 0 }),
    'status.get': async () => ({ ...manager.status(), jobs: jobs.list().filter((j) => j.status === 'running' || j.status === 'queued').length }),

    'os.open': async ({ path: p }) => openExternal(p),
    'os.reveal': async ({ path: p }) => revealPath(p),
  };

  return {
    store,
    methods,
    async call(method, args) {
      const fn = methods[method];
      if (!fn) { const e = new Error(`Unknown API method: ${method}`); e.code = 'ENOMETHOD'; throw e; }
      return fn(args || {});
    },
    async shutdown() { manager.stop(); jobs.shutdown(); store.flush(); },
  };
}

module.exports = { createApi, serializeError, DEFAULT_SOURCE };
