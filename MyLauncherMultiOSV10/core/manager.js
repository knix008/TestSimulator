// The program manager: sources (GitHub repositories) → apps found in them →
// build → install → update checks → uninstall (with or without the user data).
//
//   scanSource     the branch head (ETag, cheap); when it moved, the whole tree (one call) →
//                  discoverProjects → new folders become new apps ("새 프로그램"), changed folder
//                  tree SHAs mark updates of installed apps, metadata / icons re-read only for
//                  changed files (keyed by blob SHA)
//   install job    tools → source → build → installer (the user's step) → verify → record
//   scheduler      every `checkInterval` minutes: scan every source; apps set to 자동 업데이트 get
//                  an update job, apps set to 알림 an event for the UI
'use strict';

const fs = require('fs');
const path = require('path');
const gh = require('./github');
const detect = require('./detect');
const osi = require('./osinstall');
const { TOOLS_BY_ID } = require('./tools');
const { OS_KEY, IS_WIN, slug, runStream, checkCancel, defaultInstallRoot, isDir, dirSize, humanSize, removeWithProgress } = require('./util');

const NEW_FOR_MS = 14 * 24 * 3600 * 1000;
const CHANGE_SLACK_MS = 15 * 60 * 1000;   // a commit within 15 minutes after the installation is the one installed
const SCAN_REV = 2;   // raised when a scan stores something new: a source scanned by an older version is read again   // an app stays "new" until it is looked at, at most this long

function cmpVersion(a, b) {
  const pa = String(a || '').replace(/^v/i, '').split(/[.+-]/).map((x) => (/^\d+$/.test(x) ? Number(x) : x));
  const pb = String(b || '').replace(/^v/i, '').split(/[.+-]/).map((x) => (/^\d+$/.test(x) ? Number(x) : x));
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? 0, y = pb[i] ?? 0;
    if (x === y) continue;
    if (typeof x === 'number' && typeof y === 'number') return x < y ? -1 : 1;
    return String(x) < String(y) ? -1 : 1;
  }
  return 0;
}

function iconMime(p) {
  if (/\.svg$/i.test(p)) return 'image/svg+xml';
  if (/\.ico$/i.test(p)) return 'image/x-icon';
  if (/\.jpe?g$/i.test(p)) return 'image/jpeg';
  return 'image/png';
}

async function mapLimit(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; try { out[k] = await fn(items[k], k); } catch (err) { out[k] = { error: err }; } }
  });
  await Promise.all(workers);
  return out;
}

function createManager({ store, tools, jobs, events }) {
  const settings = () => store.settings();
  const reg = () => store.registry();
  const token = () => settings().githubToken || '';
  const workDir = () => settings().workDir || path.join(store.dir, 'work');
  const installRoot = () => settings().installRoot || defaultInstallRoot();
  const scanning = new Set();
  let detectCache = { at: 0, map: new Map() };
  let lastCheck = { at: 0, error: '' };
  let timer = null;
  let compareTimer = null;

  // ── Sources ────────────────────────────────────────────

  function sourceById(id) { return reg().sources.find((s) => s.id === id); }

  async function addSource({ url, branch = '' }) {
    const p = gh.parseRepoUrl(url);
    if (!p) throw Object.assign(new Error('Not a GitHub repository address (https://github.com/owner/repo)'), { code: 'EURL' });
    const info = await gh.repoInfo(p.owner, p.repo, token());
    const br = branch || p.branch || info.defaultBranch;
    const id = slug(`${p.owner}-${p.repo}${p.path ? `-${p.path}` : ''}${br !== info.defaultBranch ? `@${br}` : ''}`).toLowerCase();
    if (sourceById(id)) throw Object.assign(new Error('This repository is already registered'), { code: 'EEXIST' });
    const src = { id, owner: p.owner, repo: p.repo, branch: br, root: p.path || '', description: info.description, private: info.private, addedAt: Date.now(), headSha: '', headEtag: '', treeEtag: '', lastScan: 0, lastError: '', commit: null };
    reg().sources.push(src);
    store.commit();
    events.emit('sources', {});
    // The source stays registered even when the first scan fails (shown with its error; 다시 검사 retries).
    try { await scanSource(id, { force: true }); } catch { /* lastError is set */ }
    return publicSource(sourceById(id));
  }

  /**
   * The default repository: present from the first start and marked isDefault. When adding it fails (no
   * network, GitHub busy) it is tried again on the next check. Only removing it (registry.defaultSourceRemoved)
   * keeps it away — that is the user's choice.
   */
  let defaultUrl = '';
  let defaultAdding = null;
  function ensureDefaultSource(url) {
    if (url) defaultUrl = url;
    const r = reg();
    const p = gh.parseRepoUrl(defaultUrl);
    if (!p) return null;
    const match = (s) => s.owner.toLowerCase() === p.owner.toLowerCase() && s.repo.toLowerCase() === p.repo.toLowerCase() && !s.root;
    for (const s of r.sources) s.isDefault = match(s);
    if (r.defaultSourceRemoved || r.sources.some(match)) return null;
    if (defaultAdding) return defaultAdding;
    defaultAdding = addSource({ url: defaultUrl }).then(() => {
      const s = reg().sources.find(match);
      if (s) { s.isDefault = true; reg().defaultSourceAdded = true; store.commit(); events.emit('sources', {}); }
    }).catch(() => {}).finally(() => { defaultAdding = null; });
    return defaultAdding;
  }

  function removeSource(id, { forgetApps = true } = {}) {
    const r = reg();
    const gone = r.sources.find((s) => s.id === id);
    if (gone && gone.isDefault) r.defaultSourceRemoved = true;
    r.sources = r.sources.filter((s) => s.id !== id);
    if (forgetApps) for (const [k, a] of Object.entries(r.apps)) if (a.sourceId === id && !a.installed) delete r.apps[k];
    store.commit();
    events.emit('sources', {});
    events.emit('apps', {});
    return true;
  }

  function publicSource(s) {
    const apps = Object.values(reg().apps).filter((a) => a.sourceId === s.id && !a.removed);
    return { ...s, url: gh.repoUrl(s.owner, s.repo), appCount: apps.length, scanning: scanning.has(s.id) };
  }

  /**
   * Re-reads a repository. Cheap when nothing changed (the head SHA answers 304).
   * Returns { changed, newApps: [names], updated: [names] }.
   */
  async function scanSource(id, { force = false } = {}) {
    const src = sourceById(id);
    if (!src) throw new Error('Unknown source');
    if (scanning.has(id)) return { changed: false, busy: true };
    if (src.headSha && src.scanRev !== SCAN_REV) force = true;
    scanning.add(id);
    events.emit('sources', {});
    try {
      const head = await gh.headSha(src.owner, src.repo, src.branch, { token: token(), etag: force ? '' : src.headEtag });
      if (!head.changed && !force && src.headSha) { src.lastScan = Date.now(); src.lastError = ''; store.touch(); return { changed: false, newApps: [], updated: [] }; }
      const sha = head.sha || src.headSha;
      // The API gives the whole tree in one request; when it cannot (a 5xx for a very large repository, or a
      // truncated answer) Git fetches the same list (trees only, no file contents).
      let tree;
      try {
        tree = await gh.tree(src.owner, src.repo, sha, { token: token(), etag: '' });
        if (tree.truncated) throw Object.assign(new Error('The GitHub tree was truncated'), { status: 500 });
      } catch (err) {
        const git = tools.gitExe();
        if (!git || !(err.status >= 500 || err.code === 'ETIMEDOUT' || err.code === 'ERATELIMIT')) throw err;
        tree = await gh.treeViaGit({ git, owner: src.owner, repo: src.repo, branch: src.branch, token: token(), cacheDir: path.join(workDir(), '.trees'), env: tools.buildEnv() });
      }
      let entries = tree.entries;
      if (src.root) entries = entries.filter((e) => e.path === src.root || e.path.startsWith(`${src.root}/`)).map((e) => ({ ...e, path: e.path === src.root ? '' : e.path.slice(src.root.length + 1) }));
      const rootTree = src.root ? (tree.entries.find((e) => e.path === src.root) || {}).sha : '';
      let projects = detect.discoverProjects(entries);
      if (src.root) projects = projects.map((p) => ({ ...p, path: p.path ? `${src.root}/${p.path}` : src.root, treeSha: p.path ? p.treeSha : rootTree, markers: prefixMarkers(p.markers, src.root), icon: p.icon ? { ...p.icon, path: `${src.root}/${p.icon.path}` } : null }));
      else projects = projects.map((p) => (p.path ? p : { ...p, treeSha: sha }));
      const r = reg();
      const seen = new Set();
      const newApps = [];
      const updated = [];
      const firstScan = !src.headSha;
      for (const p of projects) {
        const appId = `${src.id}/${p.path || '.'}`;
        seen.add(appId);
        let a = r.apps[appId];
        if (!a) {
          a = r.apps[appId] = {
            id: appId, sourceId: src.id, path: p.path, discoveredAt: Date.now(), isNew: !firstScan, removed: false,
            settings: { autoUpdate: settings().defaultAutoUpdate || 'notify', removeUserData: !!settings().defaultRemoveUserData, dataPaths: [], buildCommand: '', artifact: '', silentUpdate: false, hidden: false, favorite: false },
            meta: null, metaKey: '', icon: '', iconSha: '', installed: null, build: null, lastError: '',
          };
          if (!firstScan) newApps.push(appId);
        }
        const wasTree = a.treeSha;
        a.project = { ...p, icon: undefined };
        a.treeSha = p.treeSha;
        a.codeSha = p.codeSha;
        a.commit = sha;
        a.removed = false;
        if (wasTree && wasTree !== p.treeSha) { a.changedAt = Date.now(); if (a.installed) updated.push(appId); }
        a._iconRef = p.icon;
      }
      for (const a of Object.values(r.apps)) if (a.sourceId === src.id && !seen.has(a.id)) a.removed = true;
      src.headSha = sha;
      src.headEtag = head.etag || '';
      src.scanRev = SCAN_REV;
      src.lastScan = Date.now();
      src.lastError = '';
      src.truncated = !!tree.truncated;
      try { src.commit = await gh.commitInfo(src.owner, src.repo, sha, token()); } catch { /* the date line is optional */ }
      store.commit();
      events.emit('apps', {});
      await enrich(src);
      if (newApps.length && settings().notifyNewApps !== false) events.emit('new-apps', { ids: newApps, names: newApps.map((x) => displayName(r.apps[x])) });
      const ups = updated.filter((x) => r.apps[x] && updateAvailable(r.apps[x]));
      if (ups.length) events.emit('updates', { ids: ups, names: ups.map((x) => displayName(r.apps[x])) });
      checkDates();
      return { changed: true, newApps, updated: ups };
    } catch (err) {
      src.lastError = err.message;
      src.lastScan = Date.now();
      store.touch();
      throw err;
    } finally {
      scanning.delete(id);
      events.emit('sources', {});
    }
  }

  function prefixMarkers(m, root) {
    const out = { ...m };
    for (const k of ['pkg', 'tauriConf', 'sln', 'cargo', 'gomod', 'cmake', 'pyproject']) if (out[k]) out[k] = `${root}/${out[k]}`;
    out.projs = (m.projs || []).map((x) => `${root}/${x}`);
    return out;
  }

  /** Reads name / version / identifier and the icon of every app whose marker files changed. */
  async function enrich(src) {
    const apps = Object.values(reg().apps).filter((a) => a.sourceId === src.id && !a.removed && a.project);
    let done = 0;
    await mapLimit(apps, 8, async (a) => {
      const m = a.project.markers || {};
      const proj = m.projs && m.projs.length ? (m.projs.find((x) => !/test|setup|sample/i.test(x)) || m.projs[0]) : '';
      const files = { pkg: m.pkg, tauriConf: m.tauriConf, proj, cargo: m.cargo, gomod: m.gomod, pyproject: m.pyproject };
      const key = JSON.stringify(['describe-2', m.nodeSha, m.tauriSha, m.dotnetSha, m.rustSha, m.goSha, m.pythonSha, m.cmakeSha, a.project.kind, a.project.specs]);
      if (a.metaKey !== key || !a.meta) {
        const texts = {};
        for (const [k, f] of Object.entries(files)) {
          if (!f) continue;
          try { texts[k] = (await gh.raw(src.owner, src.repo, src.headSha, f, { token: token() })).toString('utf8'); } catch { /* a missing file leaves the field empty */ }
        }
        a.meta = detect.describe(a.project, texts);
        a.metaKey = key;
      }
      const ic = a._iconRef;
      if (ic && ic.sha !== a.iconSha) {
        try {
          const buf = await gh.raw(src.owner, src.repo, src.headSha, ic.path, { token: token(), maxBytes: 400 * 1024 });
          a.icon = `data:${iconMime(ic.path)};base64,${buf.toString('base64')}`;
          a.iconSha = ic.sha;
        } catch { /* keep the letter tile */ }
      } else if (!ic) { a.icon = ''; a.iconSha = ''; }
      delete a._iconRef;
      if (++done % 20 === 0) { store.touch(); events.emit('apps', {}); }
    });
    store.commit();
    events.emit('apps', {});
  }

  async function checkAll({ manual = false } = {}) {
    const results = [];
    let err = '';
    await ensureDefaultSource();   // a default repository whose first add failed is tried again here
    for (const s of reg().sources) {
      try { results.push({ id: s.id, ...(await scanSource(s.id)) }); } catch (e) { err = e.message; results.push({ id: s.id, error: e.message }); }
    }
    lastCheck = { at: Date.now(), error: err };
    const known = await osi.refreshInstalled({ maxAge: manual ? 5000 : 30000 });
    detectCache.at = 0;
    // Automatic updates.
    if (known) for (const a of Object.values(reg().apps)) {
      if (a.removed || !a.installed || a.settings.autoUpdate !== 'auto' || jobs.activeFor(a.id)) continue;
      if (!isSupported(a)) continue;
      if (updateAvailable(a)) startJob(a.id, 'update', { automatic: true });
    }
    checkDates();
    events.emit('checked', { manual, at: lastCheck.at, error: err });
    return { at: lastCheck.at, results };
  }

  // ── Apps ───────────────────────────────────────────────

  function displayName(a) { return (a.meta && a.meta.displayName) || (a.path ? a.path.split('/').pop() : '') || a.id; }
  function isSupported(a) { return !a.meta || (a.meta.os || []).includes(OS_KEY); }

  /**
   * Which apps are installed on this machine. Detection is by name, so several folders of one product
   * (MyEditor V10 / V20) can point at the same installation: it belongs to ONE of them —
   * the one MyLauncher recorded it for, else the one whose version is the installed version,
   * else the newest folder (V30 before V20, …MultiOS… first), else the most recently changed.
   */
  function detectAll() {
    const map = new Map();
    const owners = new Map();
    for (const a of Object.values(reg().apps)) {
      let inst = null;
      try { inst = a.meta && !a.removed ? osi.findInstalled(a, a.installed) : null; } catch { inst = null; }
      map.set(a.id, inst);
      if (!inst) continue;
      const key = String(inst.key || inst.pkg || inst.location || inst.exe || '').toLowerCase();
      if (!key) continue;
      if (!owners.has(key)) owners.set(key, []);
      owners.get(key).push({ a, inst });
    }
    const folderRank = (a) => {
      const last = (a.path || '').split('/').pop();
      const v = /V(\d+)$/i.exec(last);
      return (v ? Number(v[1]) : 0) + (/multios/i.test(last) ? 1000 : 0);
    };
    for (const list of owners.values()) {
      if (list.length < 2) continue;
      const score = ({ a, inst }) => [
        a.installed && (a.installed.key === inst.key || a.installed.location === inst.location) ? 1 : 0,
        a.meta && inst.version && a.meta.version === inst.version ? 1 : 0,
        folderRank(a),
        a.changedAt || a.discoveredAt || 0,
      ];
      list.sort((x, y) => { const sx = score(x), sy = score(y); for (let i = 0; i < sx.length; i++) if (sx[i] !== sy[i]) return sy[i] - sx[i]; return 0; });
      for (const { a } of list.slice(1)) map.set(a.id, null);
    }
    return map;
  }

  function detected(a) {
    if (Date.now() - detectCache.at > 15000 || !detectCache.map.size) detectCache = { at: Date.now(), map: detectAll() };
    if (!detectCache.map.has(a.id)) {
      let inst = null;
      try { inst = a.meta ? osi.findInstalled(a, a.installed) : null; } catch { inst = null; }
      detectCache.map.set(a.id, inst);
    }
    return detectCache.map.get(a.id);
  }

  function updateAvailable(a) { return compareOf(a).state === 'update'; }

  /**
   * The installed program against the repository's:
   *   none     not installed
   *   latest   the same (the program's files MyLauncher built from are unchanged, or the same version number)
   *   update   the repository has a newer one (the folder changed since the build, or a higher version)
   *   newer    the installed version is higher than the repository's (installed from elsewhere)
   *   unknown  installed, but there is nothing to compare (no version number on one side)
   * `by`: commit (MyLauncher recorded the folder it built), version, or date (when it was installed against the
   * last change of the program's files). Documents, videos and tests do not count as a change of the program.
   */
  function compareOf(a) {
    const d = detected(a);
    const repo = (a.meta && a.meta.version) || '';
    if (!d) return { state: 'none', repoVersion: repo, installedVersion: '', by: '' };
    const inst = a.installed;
    const installedVersion = d.version || (inst && inst.version) || '';
    if (builtHere(a, d) && a.treeSha) {
      const same = inst.codeSha && a.codeSha ? inst.codeSha === a.codeSha : inst.treeSha === a.treeSha;
      return { state: same ? 'latest' : 'update', repoVersion: repo, installedVersion, by: 'commit', installedCommit: (inst.commit || '').slice(0, 7), repoCommit: (a.commit || '').slice(0, 7) };
    }
    // Installed from elsewhere: a higher version number in the repository is an update; otherwise the time the
    // program was installed against the last commit that changed its folder (a change pushed after the
    // installation is an update, even when the version number was not raised).
    const c = repo && installedVersion ? cmpVersion(repo, installedVersion) : 0;
    const change = changeOf(a);
    const installedAt = installTime(a, d);
    const base = { repoVersion: repo, installedVersion, installedAt, changedAt: change ? change.date || change.folder : 0 };
    if (c > 0) return { state: 'update', by: 'version', ...base };
    if (c < 0) return { state: 'newer', by: 'version', ...base };
    if (change && installedAt && settled(change, installedAt)) return { state: change.date > installedAt + CHANGE_SLACK_MS ? 'update' : 'latest', by: 'date', ...base };
    if (repo && installedVersion) return { state: 'latest', by: 'version', ...base };
    return { state: 'unknown', by: change ? 'date' : 'version', ...base };
  }

  const codeKey = (a) => a.codeSha || a.treeSha;
  const installTime = (a, d) => d.installedAt || (a.installed && a.installed.at) || 0;
  const changeOf = (a) => (a.repoChange && a.repoChange.key && a.repoChange.key === codeKey(a) ? a.repoChange : null);
  /** MyLauncher built what is installed now (nobody installed another build over it since). */
  function builtHere(a, d) {
    const inst = a.installed;
    return !!(inst && inst.treeSha) && !(inst.at && d.installedAt > inst.at + CHANGE_SLACK_MS);
  }
  /** Whether what is known about the last change decides between "latest" and "update" for this installation. */
  function settled(change, installedAt) {
    const limit = installedAt + CHANGE_SLACK_MS;
    return change.exact || change.date > limit || (change.folder > 0 && change.folder <= limit);
  }

  // ── When each installed program last changed (GitHub: the last commit for a path) ──
  // First its whole folder: when that is older than the installation, nothing changed. Otherwise the parts that
  // make the program, until one is newer than the installation; a folder where only documents, videos or tests
  // changed is no update. repoChange: { key, folder: ms, date: ms of the newest program change found, exact }.
  // Asked only for installed programs and only again when the program's files moved, so a check costs
  // nothing when nothing changed; the rate limit stops the round (the rest is asked next time).
  let datesRunning = null;
  /** In the background after a scan: the installed programs' dates, then the comparison. Also for a repository just added. */
  function checkDates() {
    osi.refreshInstalled({ maxAge: 60000 }).then(() => { detectCache.at = 0; return updateRepoDates(); }).then(() => compareNow({ maxAge: 60000 })).catch(() => {});
  }
  async function updateRepoDates() {
    if (datesRunning) return datesRunning;
    datesRunning = (async () => {
      let changed = 0;
      const want = Object.values(reg().apps).filter((a) => !a.removed && a.treeSha && detected(a) && !builtHere(a, detected(a))
        && !(changeOf(a) && settled(changeOf(a), installTime(a, detected(a)))));
      for (const a of want) {
        const src = sourceById(a.sourceId);
        if (!src) continue;
        try {
          const lastOf = async (p) => { const c = await gh.lastCommitFor(src.owner, src.repo, src.branch, p, token()); return c && c.date ? Date.parse(c.date) : 0; };
          const key = codeKey(a);
          const limit = installTime(a, detected(a) || {}) + CHANGE_SLACK_MS;
          const folder = (changeOf(a) && changeOf(a).folder) || await lastOf(a.path);
          const parts = (a.project && a.project.parts) || [];
          let date = parts.length ? 0 : folder;
          let exact = !parts.length;
          if (folder > limit && parts.length) {
            await mapLimit(parts, 4, async (p) => { if (date > limit) return; const at = await lastOf(a.path ? `${a.path}/${p}` : p); if (at > date) date = at; });
            exact = date <= limit;
          }
          a.repoChange = { key, folder, date, exact };
          changed++;
          if (changed % 8 === 0) { store.touch(); events.emit('apps', {}); }
        } catch (err) {
          if (err.code === 'ERATELIMIT') break;
        }
      }
      if (changed) { store.commit(); events.emit('apps', {}); }
      return changed;
    })().finally(() => { datesRunning = null; });
    return datesRunning;
  }

  // ── Background comparison ──
  // Every minute (and on 새로 고침) the installed programs are found again and compared with the repository;
  // the window hears about it only when something changed (installed / removed / another version).
  let compareSig = '';
  let inventorySig = '';
  osi.rememberIn(path.join(store.dir, 'inventory.json'));
  async function compareNow({ maxAge = 5000 } = {}) {
    await osi.refreshInstalled({ maxAge });
    const inv = osi.inventoryState();
    const now = `${inv.ready}|${inv.stale}|${inv.error}`;
    if (now !== inventorySig) { inventorySig = now; events.emit('inventory', { ready: inv.ready, error: inv.error }); }
    detectCache.at = 0;
    const sig = Object.values(reg().apps).map((a) => { const d = detected(a); return d ? `${a.id}=${d.version || '?'}:${compareOf(a).state}` : ''; }).filter(Boolean).sort().join('|');
    const changed = sig !== compareSig;
    compareSig = sig;
    if (changed) events.emit('apps', {});
    return changed;
  }

  /** 새로 고침: the repositories are read again and the installed programs compared, in the background. */
  let refreshing = null;
  function refresh() {
    if (!refreshing) {
      refreshing = (async () => {
        events.emit('refresh', { running: true });
        try { await checkAll({ manual: true }); } catch { /* the sources keep their errors */ }
        // checkAll has just read the installed programs: the comparisons use that list.
        await compareNow({ maxAge: 60000 });
        await updateRepoDates().catch(() => {});
        await compareNow({ maxAge: 60000 });
      })().finally(() => { refreshing = null; events.emit('refresh', { running: false }); events.emit('apps', {}); });
    }
    return { started: true };
  }

  function appView(a) {
    const d = detected(a);
    const job = jobs.activeFor(a.id);
    const isNew = !!(a.isNew && Date.now() - a.discoveredAt < NEW_FOR_MS);
    const src = sourceById(a.sourceId);
    return {
      id: a.id, sourceId: a.sourceId, path: a.path, name: displayName(a), kind: (a.meta && a.meta.kind) || (a.project && a.project.kind) || '',
      kindLabel: detect.KIND_LABEL[(a.meta && a.meta.kind) || (a.project && a.project.kind)] || '',
      version: (a.meta && a.meta.version) || '', description: (a.meta && a.meta.description) || '', identifier: (a.meta && a.meta.identifier) || '',
      iconKey: a.icon ? (a.iconSha || 'x') : '', isNew, removed: !!a.removed, supported: isSupported(a), os: (a.meta && a.meta.os) || [], buildable: !a.meta || a.meta.buildable !== false || !!a.settings.buildCommand,
      note: (a.meta && a.meta.note) || '', windowsOnly: (a.meta && a.meta.windowsOnlyReason) || '',
      settings: a.settings, treeSha: a.treeSha || '', changedAt: a.changedAt || 0, discoveredAt: a.discoveredAt,
      installed: d ? { version: d.version || (a.installed && a.installed.version) || '', method: d.method, location: d.location || '', exe: d.exe || '', at: (a.installed && a.installed.at) || 0, byLauncher: !!a.installed, commit: (a.installed && a.installed.commit) || '' } : null,
      recorded: !!a.installed,
      update: !!d && updateAvailable(a),
      compare: compareOf(a),
      build: a.build || null,
      job: job ? jobs.get(job.id) : null,
      lastError: a.lastError || '',
      repoUrl: src ? gh.folderUrl(src.owner, src.repo, src.branch, a.path) : '',
      sourceName: src ? `${src.owner}/${src.repo}${src.root ? `/${src.root}` : ''}` : a.sourceId,
    };
  }

  function listApps() {
    // An app MyLauncher recorded but that was removed outside it is forgotten (its record would claim it is installed).
    return Object.values(reg().apps).map(appView);
  }

  function getApp(id) {
    const a = reg().apps[id];
    if (!a) throw Object.assign(new Error('Unknown app'), { code: 'ENOAPP' });
    return a;
  }

  function appDetail(id) {
    const a = getApp(id);
    const v = appView(a);
    const rcp = a.meta ? detect.recipe(a, OS_KEY) : null;
    return {
      ...v,
      icon: a.icon || '',
      meta: a.meta,
      project: a.project ? { kind: a.project.kind, markers: a.project.markers, specs: a.project.specs } : null,
      recipe: rcp ? { kind: rcp.kind, steps: rcp.steps.map((s) => s.label || [s.cmd, ...s.args].join(' ')), tools: rcp.tools, output: rcp.output.type } : null,
      dataPaths: osi.describeDataPaths(dataPathsOf(a)),
      sourceDir: sourceDir(a),
      sourceSize: isDir(sourceDir(a)) ? dirSize(sourceDir(a), 30000) : 0,
      installedRecord: a.installed,
    };
  }

  function dataPathsOf(a) {
    const custom = (a.settings.dataPaths || []).filter(Boolean);
    const d = a.meta ? detected(a) : null;
    const exclude = [d && d.location, d && d.exe && path.dirname(d.exe), a.installed && a.installed.location];
    const suggested = a.meta ? osi.suggestDataPaths(a, exclude) : [];
    return [...new Set([...custom, ...suggested])];
  }

  function updateAppSettings(id, patch) {
    const a = getApp(id);
    const allowed = ['autoUpdate', 'removeUserData', 'dataPaths', 'buildCommand', 'artifact', 'silentUpdate', 'hidden', 'favorite'];
    for (const k of allowed) if (patch[k] !== undefined) a.settings[k] = patch[k];
    store.commit();
    events.emit('apps', {});
    return appDetail(id);
  }

  function markSeen(ids) {
    const r = reg();
    for (const id of ids === 'all' ? Object.keys(r.apps) : ids || []) if (r.apps[id]) r.apps[id].isNew = false;
    store.touch();
    events.emit('apps', {});
    return true;
  }

  function sourceDir(a) {
    const src = sourceById(a.sourceId) || { owner: 'x', repo: a.sourceId };
    return path.join(workDir(), slug(`${src.owner}-${src.repo}`), slug(a.path || '_root'));
  }

  async function launch(id) {
    const a = getApp(id);
    let d = detected(a);
    if (!d) { await osi.refreshInstalled(); detectCache.at = 0; d = detected(a); }
    if (!d) throw new Error(`${displayName(a)} is not installed`);
    return osi.launch(d);
  }

  function cleanSource(id) {
    const a = getApp(id);
    if (jobs.activeFor(id)) throw new Error('A job of this app is running');
    fs.rmSync(sourceDir(a), { recursive: true, force: true });
    return true;
  }

  // ── Jobs ───────────────────────────────────────────────

  const STAGES = {
    install: ['tools', 'source', 'build', 'install', 'verify'],
    update: ['tools', 'source', 'build', 'install', 'verify'],
    build: ['tools', 'source', 'build'],
    uninstall: ['uninstall', 'data'],
  };

  function startJob(id, action, opts = {}) {
    const a = getApp(id);
    if (jobs.activeFor(id)) throw Object.assign(new Error('A job for this app is already queued or running'), { code: 'EBUSY' });
    if (!isSupported(a) && action !== 'uninstall') throw new Error(`${displayName(a)} does not run on this OS`);
    const name = displayName(a);
    const titles = { install: `Install ${name}`, update: `Update ${name}`, build: `Build ${name}`, uninstall: `Uninstall ${name}` };
    const job = jobs.add({
      appId: id, action, title: titles[action] || `${action} ${name}`, subject: name,
      stages: (STAGES[action] || []).map((s) => ({ id: s })),
      run: (j) => (action === 'uninstall' ? runUninstall(j, a, opts) : runPipeline(j, a, action, opts)),
    });
    events.emit('apps', {});
    return job;
  }

  async function ensureTools(j, list, a) {
    const need = { dotnet: a.meta && a.meta.frameworks && a.meta.frameworks[0] ? tools.dotnetMajor(a.meta.frameworks[0]) : 0 };
    const missing = [];
    for (const id of list) {
      checkCancel(j.signal);
      j.setProgress(-1, `Checking ${id}`);
      const st = tools.status(id, need[id] || 0);
      if (st.status === 'unsupported') continue;
      j.log(`${(st.label || id).padEnd(28)} ${st.status}${st.version ? ` ${st.version}` : ''}${st.path ? `  (${st.path})` : ''}`);
      if (st.status === 'managed' || st.status === 'system') continue;
      if (id === 'git') { j.log('Git is not available: the source comes as a tarball instead.'); if (!settings().autoInstallTools) continue; }
      missing.push(id);
    }
    if (!missing.length) return;
    if (!settings().autoInstallTools) throw new Error(`Missing build tools: ${missing.join(', ')} — install them in Settings › Build tools, or turn on automatic installation`);
    for (const id of missing) {
      j.setUserStep(['msvc', 'linux-deps', 'build-essential', 'xcode'].includes(id) ? 'tool-admin' : '');
      await tools.install(id, { log: (l) => j.log(l), progress: (v, t) => j.setProgress(v, t), signal: j.signal, need: need[id] || 0 });
      j.setUserStep('');
      events.emit('tools', {});
    }
  }

  /**
   * A cancelled job leaves nothing behind: the stage it was in is marked cancelled, a clean-up stage is added
   * and the program's work folder — the downloaded source and everything built in it — is removed piece by
   * piece with its progress shown (the job stays "cancelling" until it is done).
   */
  async function cleanupAfterCancel(j, a) {
    for (const s of j.stages) if (s.status === 'running') s.status = 'cancelled';
    j.addStage('cleanup');
    j.setStage('cleanup');
    const dir = sourceDir(a);
    j.log(`Removing what this job downloaded and built (${dir})`);
    try {
      const n = await removeWithProgress(dir, (done, total, name) => j.setProgress(total ? done / total : -1, name ? `${done + 1} / ${total} · ${name}` : ''));
      j.log(n ? `Removed ${n} items` : 'Nothing to remove');
    } catch (err) {
      j.log(`Could not remove everything: ${err.message}`, 'err');
    }
    a.build = null;
    store.commit();
    j.setStage('cleanup', 'done');
  }

  async function runPipeline(j, a, action, opts) {
    try {
      return await pipelineSteps(j, a, action, opts);
    } catch (err) {
      if (j.signal.cancelled || (err && err.code === 'ECANCELLED')) await cleanupAfterCancel(j, a);
      throw err;
    }
  }

  async function pipelineSteps(j, a, action, opts) {
    const src = sourceById(a.sourceId);
    if (!src) throw new Error('The source of this app is no longer registered');
    if (!a.meta) await enrich(src);
    const rcp = detect.recipe(a, OS_KEY);
    if (!rcp) throw new Error(`No build method is known for ${displayName(a)} (${(a.meta && a.meta.note) || a.meta.kind}). Set a build command in the app's properties.`);
    a.lastError = '';

    // 1. Build tools
    j.setStage('tools');
    await ensureTools(j, rcp.tools, a);

    // 2. Source
    j.setStage('source');
    const dir = sourceDir(a);
    const git = tools.gitExe();
    const env = tools.buildEnv();
    const commit = src.headSha;
    const { treeSha, codeSha } = a;
    let root;
    if (process.env.MLA_TEST_SOURCE_DIR) {
      // Tests only (test/gui.test.mjs): the "repository" is a local folder, no network.
      root = path.join(dir, a.path || '');
      fs.cpSync(path.join(process.env.MLA_TEST_SOURCE_DIR, a.path || ''), root, { recursive: true });
      j.log(`(test) copied ${a.path} from ${process.env.MLA_TEST_SOURCE_DIR}`);
    } else if (git) {
      const r = await gh.gitCheckout({ git, owner: src.owner, repo: src.repo, branch: src.branch, sha: commit, sub: a.path, dir, token: token(), env, log: (l) => j.log(l), signal: j.signal });
      root = r.root;
    } else {
      const r = await gh.tarballCheckout({ owner: src.owner, repo: src.repo, sha: commit, sub: a.path, dir, token: token(), log: (l) => j.log(l), signal: j.signal, onProgress: (n) => j.setProgress(-1, `Downloading ${humanSize(n)}`) });
      root = r.root;
    }
    if (!isDir(root)) throw new Error(`The folder ${a.path} was not found in the repository`);
    checkCancel(j.signal);

    // 3. Build
    j.setStage('build');
    const since = Date.now();
    for (const step of rcp.steps) {
      checkCancel(j.signal);
      j.log(`$ ${step.label || [step.cmd, ...step.args].join(' ')}`);
      j.setProgress(-1, step.label || step.cmd);
      const code = await runStream(step.cmd, step.args, { cwd: root, env, shell: true, onLine: (l, s) => j.log(l, s), signal: j.signal });
      checkCancel(j.signal);
      if (code !== 0) throw new Error(`${step.label || step.cmd} failed (exit ${code})`);
    }
    let artifacts = osi.findArtifacts(root, rcp.output, since);
    if (!artifacts.length && rcp.output.type === 'installer') artifacts = osi.findArtifacts(root, rcp.output, 0).filter((x) => x.mtime > since - 10 * 60000);
    if (!artifacts.length && rcp.output.type !== 'portable') throw new Error('The build finished but produced no installer for this OS');
    a.build = { at: Date.now(), commit, treeSha, artifacts: artifacts.slice(0, 8).map((x) => ({ path: x.path, size: x.size, type: x.type })) };
    store.commit();
    for (const x of artifacts.slice(0, 8)) j.log(`→ ${x.rel} (${humanSize(x.size)})`);
    if (action === 'build') return { artifacts: a.build.artifacts };

    // 4. Install — the user's step for interactive installers.
    j.setStage('install');
    const silent = action === 'update' && opts.automatic ? !!(a.settings.silentUpdate || settings().silentUpdates) : !!opts.silent;
    let record;
    const portable = rcp.output.type === 'portable' || !artifacts.some((x) => x.type !== 'file');
    if (portable) {
      const files = portableFiles(root, rcp.output, artifacts);
      if (!files.length) throw new Error('The build produced no program files');
      j.setProgress(-1, 'Copying the program');
      record = await osi.installPortable(files, a, { installRoot: installRoot(), main: rcp.output.main, log: (l) => j.log(l) });
    } else {
      const art = artifacts.find((x) => x.type !== 'file');
      if (!silent) j.setUserStep('installer');
      record = await osi.runInstaller(art, a, { silent, installRoot: installRoot(), log: (l) => j.log(l), progress: (v, t) => j.setProgress(v, t), signal: j.signal });
      j.setUserStep('');
    }

    // 5. Verify
    j.setStage('verify');
    detectCache.at = 0;
    const found = await osi.waitFor(async () => { await osi.refreshInstalled(); return osi.findInstalled(a, record.method === 'portable' || record.method === 'app' || record.pkg ? record : null); }, { timeoutMs: 45000, every: 1500, signal: j.signal });
    if (!found) j.log('The program was not found among the installed programs (installed under another name?). It is recorded anyway.', 'err');
    a.installed = { ...record, ...(found || {}), version: (found && found.version) || (a.meta && a.meta.version) || '', commit, treeSha, codeSha, at: Date.now(), artifact: record.method === 'portable' ? '' : path.basename(artifacts[0].path) };
    a.isNew = false;
    store.commit();
    if (!settings().keepSources) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* in use */ } }
    detectCache.at = 0;
    events.emit('apps', {});
    events.emit('installed', { id: a.id, name: displayName(a), action });
    return { installed: a.installed };
  }

  /** Program files to copy for a portable install. */
  function portableFiles(root, output, artifacts) {
    if (output.binariesOnly) {
      const exes = [];
      for (const rel of output.search) {
        const dir = path.resolve(root, rel);
        if (!isDir(dir)) continue;
        for (const f of fs.readdirSync(dir)) {
          const full = path.join(dir, f);
          let st; try { st = fs.statSync(full); } catch { continue; }
          if (!st.isFile()) continue;
          if (IS_WIN ? /\.(exe|dll)$/i.test(f) : (st.mode & 0o111) && !/\.(so|d|rlib|a)$/.test(f)) exes.push({ path: full });
        }
        if (exes.length) break;
      }
      return exes;
    }
    for (const rel of output.search) {
      const dir = path.resolve(root, rel);
      if (isDir(dir) && fs.readdirSync(dir).length) {
        // PyInstaller onedir: dist/<name>/ — the one folder inside is the program.
        const inner = fs.readdirSync(dir);
        if (inner.length === 1 && isDir(path.join(dir, inner[0]))) return [{ path: path.join(dir, inner[0]), dirMode: true }];
        return [{ path: dir, dirMode: true }];
      }
    }
    return artifacts.map((x) => ({ path: x.path }));
  }

  async function runUninstall(j, a, { removeData }) {
    j.setStage('uninstall');
    const known = await osi.refreshInstalled();
    detectCache.at = 0;
    const inst = osi.findInstalled(a, a.installed);
    if (!inst && !known) throw new Error(`The installed programs could not be read (${osi.inventoryState().error}). Try again.`);
    const doData = removeData == null ? !!a.settings.removeUserData : !!removeData;
    if (inst) {
      if (inst.method !== 'portable') j.setUserStep('uninstaller');
      await osi.uninstall(a, inst, { silent: false, log: (l) => j.log(l), progress: (v, t) => j.setProgress(v, t), signal: j.signal });
      j.setUserStep('');
    } else j.log('The program was not found — only the record is removed');
    j.setStage('data');
    if (doData) {
      const paths = dataPathsOf(a);
      if (!paths.length) j.log('No user data folders are known for this app');
      const r = osi.removeDataPaths(paths, (l) => j.log(l));
      if (r.refused.length) j.log(`${r.refused.length} path(s) were left in place`, 'err');
    } else {
      j.skipStage('data');
      j.log('User data kept (this app is set to keep it)');
    }
    a.installed = null;
    store.commit();
    detectCache.at = 0;
    events.emit('apps', {});
    events.emit('uninstalled', { id: a.id, name: displayName(a), removedData: doData });
    return { removedData: doData };
  }

  function installToolJob(toolId, { reinstall = false } = {}) {
    if (jobs.activeTool(toolId)) throw Object.assign(new Error('This tool is already being installed'), { code: 'EBUSY' });
    return jobs.add({
      toolId, action: 'tool', title: `${reinstall ? 'Reinstall' : 'Install'} ${toolId}`, subject: (TOOLS_BY_ID[toolId] && TOOLS_BY_ID[toolId].label) || toolId, stages: [{ id: 'download' }],
      run: async (j) => {
        j.setStage('download');
        const onCleanup = () => {
          for (const s of j.stages) if (s.status === 'running') s.status = 'cancelled';
          j.addStage('cleanup');
          j.setStage('cleanup');
        };
        try {
          const st = await tools.install(toolId, { log: (l) => j.log(l), progress: (v, t) => j.setProgress(v, t), signal: j.signal, onCleanup, reinstall });
          events.emit('tools', {});
          return st;
        } catch (err) {
          if (j.stages.some((s) => s.id === 'cleanup')) j.setStage('cleanup', 'done');
          events.emit('tools', {});
          throw err;
        }
      },
    });
  }

  // ── Scheduler ──────────────────────────────────────────

  function startScheduler() {
    if (timer) return;
    const s = settings();
    if (s.checkOnStart !== false && reg().sources.length) setTimeout(() => { checkAll().catch(() => {}); }, 4000);
    timer = setInterval(() => {
      const min = Number(settings().checkInterval) || 0;
      if (!min) return;
      if (Date.now() - lastCheck.at >= min * 60000) checkAll().catch(() => {});
    }, 30000);
    timer.unref();
    lastCheck.at = Date.now();
    // The installed programs against the repositories, every minute, without the network.
    compareTimer = setInterval(() => { compareNow().catch(() => { /* next time */ }); }, 60000);
    compareTimer.unref();
    compareNow().catch(() => { /* next time */ });
  }

  function status() {
    const min = Number(settings().checkInterval) || 0;
    const apps = Object.values(reg().apps).filter((a) => !a.removed);
    return {
      lastCheck: lastCheck.at, lastError: lastCheck.error, nextCheck: min ? lastCheck.at + min * 60000 : 0,
      sources: reg().sources.length, apps: apps.length, scanning: scanning.size, refreshing: !!refreshing, inventory: osi.inventoryState(),
    };
  }

  return {
    addSource, removeSource, scanSource, ensureDefaultSource, checkAll, listSources: () => reg().sources.map(publicSource),
    listApps, appDetail, icons: (ids) => Object.fromEntries((ids || []).map((id) => [id, (reg().apps[id] && reg().apps[id].icon) || ''])), updateAppSettings, markSeen, launch, cleanSource, startJob, installToolJob,
    startScheduler, status, sourceDir: (id) => sourceDir(getApp(id)), dataPathsOf: (id) => dataPathsOf(getApp(id)),
    refresh, compareNow,
    stop() { if (timer) clearInterval(timer); if (compareTimer) clearInterval(compareTimer); timer = null; compareTimer = null; },
  };
}

module.exports = { createManager, cmpVersion };
