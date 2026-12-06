// The add-on manager (Tools › Add-on manager): installs, updates, removes, enables and disables add-ons — macros
// (Python or JavaScript) and Python workbenches — from the catalogue that comes with the program or from a URL
// (a raw script file or a git repository's ZIP). Installed add-ons are kept in the program's storage (the browser's
// storage on the web). Nothing runs before the user trusts its source (Settings' trusted script folders keep the
// answer: 'addon:builtin' for the catalogue, 'addon:<url>' for the rest). An enabled macro becomes a command on the
// Add-ons toolbar; an enabled workbench script runs when Python starts and adds its commands and workbench.
import { CATALOGUE, catalogueEntry } from './catalogue.js';
import { COMMANDS, WORKBENCHES, defineCommand } from '../wb/registry.js';
import { STD_TOOLBARS } from '../wb/std.js';
import { escapeHtml } from '../ui/dom.js';
import { icon, hasIcon } from '../icons.js';

export const STORE_KEY = 'myopencad.addons.v1';
const SCRIPT_RE = /\.(py|fcmacro|js|mjs)$/i;
const INIT_NAMES = ['init_gui.py', 'initgui.py', 'init.py'];

// ───────────────────────── pure helpers (tests)

/** A short id from a name ("Spur Gear 2" → "spur-gear-2"). */
export const slug = (text) => String(text ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'addon';

/** -1, 0 or 1: version a compared with b ("1.10.0" > "1.9.2"). */
export function compareVersions(a, b) {
  const p = (v) => String(v ?? '0').split(/[.+-]/).map((x) => (/^\d+$/.test(x) ? Number(x) : 0));
  const x = p(a); const y = p(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] ?? 0) - (y[i] ?? 0); if (d) return d > 0 ? 1 : -1; }
  return 0;
}

/** The language of a script file name: 'js' or 'python'. */
export const languageOf = (name) => (/\.(m?js)$/i.test(String(name)) ? 'js' : 'python');

/**
 * What a script file says about itself: Python macro variables (__Name__ = '…', __Version__, __Author__,
 * __Comment__ / __Description__, __Requires__) or JavaScript comment tags (// @name …, @version, @author,
 * @description, @requires). The first comment line is the description when there is none.
 */
export function parseScriptMeta(text, fileName = '') {
  const src = String(text ?? '');
  const meta = { name: '', version: '', author: '', description: '', dependencies: [] };
  for (const m of src.matchAll(/^__(Name|Version|Author|Comment|Description|Requires)__\s*=\s*(['"])(.*?)\2/gm)) {
    const key = m[1].toLowerCase();
    if (key === 'comment' || key === 'description') meta.description ||= m[3];
    else if (key === 'requires') meta.dependencies = m[3].split(/[,\s]+/).filter(Boolean);
    else meta[key] = m[3];
  }
  for (const m of src.matchAll(/^\s*\/\/\s*@(name|version|author|description|requires)\s+(.+)$/gm)) {
    const key = m[1].toLowerCase(); const v = m[2].trim();
    if (key === 'requires') meta.dependencies = v.split(/[,\s]+/).filter(Boolean);
    else meta[key] ||= v;
  }
  if (!meta.description) {
    const first = /^\s*(?:#|\/\/)\s*(.+)$/m.exec(src)?.[1]?.trim() ?? '';
    meta.description = first.replace(/^[^:]{1,40}:\s*/, (s) => (/^[A-Z][\w ]+:\s*$/.test(s) ? '' : s));
  }
  if (!meta.name) meta.name = String(fileName).split(/[\\/]/).pop().replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
  return meta;
}

/** The fields of a package.xml add-on description: name, version, description, author/maintainer, depends. */
export function parsePackageXml(text) {
  const src = String(text ?? '');
  const tag = (t) => /(?:<!\[CDATA\[)?([^<]*)/.exec(new RegExp(`<${t}\\b[^>]*>([\\s\\S]*?)</${t}>`, 'i').exec(src)?.[1] ?? '')?.[1]?.trim() ?? '';
  return {
    name: tag('name'), version: tag('version'), description: tag('description').replace(/\s+/g, ' '), author: tag('author') || tag('maintainer'),
    dependencies: [...src.matchAll(/<depend\b[^>]*>([^<]+)<\/depend>/gi)].map((m) => m[1].trim()),
  };
}

/** Strips the one folder every path starts with (a git ZIP: "repo-main/…"). */
export function stripCommonFolder(files) {
  const names = Object.keys(files);
  const first = names[0]?.split('/')[0];
  if (!first || !names.every((n) => n.startsWith(`${first}/`))) return files;
  return Object.fromEntries(names.map((n) => [n.slice(first.length + 1), files[n]]).filter(([n]) => n));
}

/**
 * An add-on from its files ({ path: text }): addon.json when there is one, else a workbench (init_gui.py …)
 * described by package.xml or its script, else a macro (the first script). source: { kind: 'url', url }.
 */
export function addonFromFiles(input, { url = '', fileName = '' } = {}) {
  const files = stripCommonFolder(input);
  const lower = new Map(Object.keys(files).map((n) => [n.toLowerCase(), n]));
  const scripts = Object.keys(files).filter((n) => SCRIPT_RE.test(n)).sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
  let manifest = {};
  if (lower.has('addon.json')) { try { manifest = JSON.parse(files[lower.get('addon.json')]); } catch { throw new Error('addon.json is not valid JSON'); } }
  const pkg = lower.has('package.xml') ? parsePackageXml(files[lower.get('package.xml')]) : null;
  const init = INIT_NAMES.map((n) => lower.get(n)).find(Boolean);
  const main = manifest.main && files[manifest.main] != null ? manifest.main : init ?? scripts[0];
  if (!main) throw new Error('no script (.py or .js) in the add-on');
  const meta = parseScriptMeta(files[main], main);
  const name = manifest.name ?? pkg?.name ?? meta.name ?? fileName;
  const text = (v) => (typeof v === 'object' && v ? v : { ko: String(v ?? ''), en: String(v ?? '') });
  return normalizeAddon({
    id: manifest.id ?? slug(name || fileName),
    kind: manifest.kind ?? (init ? 'workbench' : 'macro'),
    language: manifest.language ?? languageOf(main),
    version: String(manifest.version ?? pkg?.version ?? meta.version ?? '') || '0.0.0',
    author: manifest.author ?? pkg?.author ?? meta.author ?? '',
    icon: manifest.icon && hasIcon(manifest.icon) ? manifest.icon : null,
    name: text(name),
    description: text(manifest.description ?? pkg?.description ?? meta.description ?? ''),
    dependencies: manifest.dependencies ?? pkg?.dependencies ?? meta.dependencies ?? [],
    main,
    files: Object.fromEntries(Object.entries(files).filter(([n]) => SCRIPT_RE.test(n) || /\.(json|xml|md|txt)$/i.test(n))),
    url,
  });
}

/** Defaults and plain types for an add-on record. */
export function normalizeAddon(a) {
  return {
    id: String(a.id), kind: a.kind === 'workbench' ? 'workbench' : 'macro', language: a.language === 'js' ? 'js' : 'python',
    version: String(a.version ?? '0.0.0'), author: String(a.author ?? ''), icon: a.icon ?? null,
    name: { ko: String(a.name?.ko ?? a.name?.en ?? a.id), en: String(a.name?.en ?? a.name?.ko ?? a.id) },
    description: { ko: String(a.description?.ko ?? a.description?.en ?? ''), en: String(a.description?.en ?? a.description?.ko ?? '') },
    dependencies: (a.dependencies ?? []).map(String), main: String(a.main), files: { ...a.files }, url: a.url ?? '',
  };
}

/** Problems of an add-on record ([] when it is good). */
export function validateAddon(a) {
  const out = [];
  if (!/^[a-z0-9][a-z0-9-]*$/.test(a?.id ?? '')) out.push(`bad id ${a?.id}`);
  if (!['macro', 'workbench'].includes(a?.kind)) out.push(`bad kind ${a?.kind}`);
  if (!['python', 'js'].includes(a?.language)) out.push(`bad language ${a?.language}`);
  if (a?.kind === 'workbench' && a.language !== 'python') out.push('workbenches are Python scripts');
  if (!a?.files || typeof a.files[a.main] !== 'string' || !a.files[a.main].trim()) out.push(`no main script ${a?.main}`);
  if (!a?.name?.ko || !a?.name?.en) out.push('names in both languages');
  if (!a?.description?.ko || !a?.description?.en) out.push('descriptions in both languages');
  if (!/^\d+(\.\d+)*/.test(a?.version ?? '')) out.push(`bad version ${a?.version}`);
  if (!Array.isArray(a?.dependencies)) out.push('dependencies is not a list');
  return out;
}

/** Add-on ids among the dependencies, in install order (deepest first), from the catalogue. */
export function dependencyOrder(id, catalogue = CATALOGUE, seen = new Set()) {
  const a = catalogue.find((x) => x.id === id);
  if (!a || seen.has(id)) return [];
  seen.add(id);
  const out = [];
  for (const d of a.dependencies ?? []) if (catalogue.some((x) => x.id === d)) out.push(...dependencyOrder(d, catalogue, seen));
  out.push(id);
  return [...new Set(out)];
}

/** The entries of a ZIP (stored or deflated): [{ name, bytes }]. */
export async function unzip(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let end = b.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('not a ZIP file');
  const count = v.getUint16(end + 10, true);
  let p = v.getUint32(end + 16, true);
  const out = [];
  for (let i = 0; i < count; i++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('bad ZIP directory');
    const method = v.getUint16(p + 10, true); const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true); const extra = v.getUint16(p + 30, true); const comment = v.getUint16(p + 32, true);
    const offset = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extra + comment;
    if (name.endsWith('/')) continue;
    const start = offset + 30 + v.getUint16(offset + 26, true) + v.getUint16(offset + 28, true);
    const data = b.subarray(start, start + size);
    if (method === 0) out.push({ name, bytes: data.slice() });
    else if (method === 8) out.push({ name, bytes: await inflateRaw(data) });
    else throw new Error(`unsupported ZIP compression ${method} (${name})`);
  }
  return out;
}

async function inflateRaw(data) {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** A web page address of a hosted file → the address of its raw text; anything else stays. */
export function rawUrl(url) {
  const u = String(url ?? '').trim();
  const m = /^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/(.+)$/.exec(u);
  if (m) return `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}`;
  const repo = /^https?:\/\/github\.com\/([^/]+)\/([^/#?]+?)(?:\.git)?\/?$/.exec(u);
  if (repo) return `https://codeload.github.com/${repo[1]}/${repo[2]}/zip/refs/heads/main`;
  return u;
}

/** An add-on from downloaded bytes: a ZIP or one script. */
export async function addonFromBytes(bytes, url) {
  const name = decodeURIComponent(String(url).split(/[?#]/)[0].split('/').pop() || 'addon');
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const entries = await unzip(bytes);
    const files = Object.fromEntries(entries.map((e) => [e.name, new TextDecoder().decode(e.bytes)]));
    return addonFromFiles(files, { url, fileName: name.replace(/\.zip$/i, '') });
  }
  const text = new TextDecoder().decode(bytes);
  const file = SCRIPT_RE.test(name) ? name : `${slug(name)}.${/^\s*(import|from|def|class|#)/m.test(text) ? 'py' : 'js'}`;
  return addonFromFiles({ [file]: text }, { url, fileName: file });
}

// ───────────────────────── storage

export function loadInstalled(storage = globalThis.localStorage) {
  try { const v = JSON.parse(storage?.getItem(STORE_KEY) ?? '{}'); return v && typeof v.installed === 'object' ? v.installed : {}; } catch { return {}; }
}
export function saveInstalled(installed, storage = globalThis.localStorage) {
  try { storage?.setItem(STORE_KEY, JSON.stringify({ installed })); return true; } catch { return false; }
}

// ───────────────────────── the manager (main window)

/** api: the app's API (app.js). → { open, install, uninstall, update, setEnabled, run, installFromUrl, startup, list, installed } */
export function createAddonManager(api) {
  const tr = (ko, en) => (api.lang() === 'ko' ? ko : en);
  const L = () => (api.lang() === 'ko' ? 'ko' : 'en');
  let installed = loadInstalled();
  let overlay = null;
  let status = '';
  let busy = false;
  const runtime = new Map(); // id → { commands, workbenches } a workbench script added

  const save = () => saveInstalled(installed);
  const trustKey = (a) => (a.source === 'builtin' ? 'addon:builtin' : `addon:${a.url || a.id}`);
  const commandId = (id) => `addon.${id}`;
  const iconOf = (a) => (a.icon && hasIcon(a.icon) ? a.icon : a.kind === 'workbench' ? 'addonWorkbench' : 'addonMacro');

  async function trusted(a) {
    const key = trustKey(a);
    if ((api.settings().trustedScriptFolders ?? []).includes(key)) return true;
    const where = a.source === 'builtin' ? tr('프로그램에 들어 있는 추가 기능', 'the add-ons that come with the program') : a.url || a.id;
    const choice = await api.ask({
      icon: 'warning', title: tr('추가 기능 실행 확인', 'Run add-on?'),
      message: tr(`'${a.name.ko}'(${where})의 스크립트를 처음 실행합니다. 스크립트는 문서와 파일을 바꿀 수 있습니다. 믿을 수 있는 곳일 때만 실행하세요.`,
        `The scripts of '${a.name.en}' (${where}) are about to run for the first time. Scripts can change documents and files; run them only when you trust where they came from.`),
      buttons: [{ id: 'cancel', label: tr('취소', 'Cancel') }, { id: 'trust', label: tr('믿고 실행', 'Trust and run'), icon: 'check', primary: true }],
    });
    if (choice !== 'trust') return false;
    api.updateSettings({ trustedScriptFolders: [...(api.settings().trustedScriptFolders ?? []), key] }, { quiet: true });
    return true;
  }

  // ── macros: commands on the Add-ons toolbar

  function syncToolbar(redraw = true) {
    const ids = Object.values(installed).filter((a) => a.enabled && a.kind === 'macro').map((a) => commandId(a.id));
    const at = STD_TOOLBARS.findIndex((t) => t.id === 'std.addons');
    if (at >= 0) STD_TOOLBARS.splice(at, 1);
    if (ids.length) STD_TOOLBARS.push({ id: 'std.addons', ko: '추가 기능', en: 'Add-ons', items: ids });
    if (redraw) try { api.renderToolbar?.(); api.renderAll(); } catch { /* no window yet */ }
  }

  function defineMacroCommand(a) {
    defineCommand(commandId(a.id), {
      icon: iconOf(a), ko: a.name.ko, en: a.name.en, tipKo: a.description.ko, tipEn: a.description.en,
      run: () => run(a.id),
    });
  }

  // ── workbenches: scripts run in Python (now, and each time Python starts)

  async function startWorkbench(a, { now = true } = {}) {
    const text = a.files[a.main];
    api.python?.setManagedAddon?.(a.id, { name: a.name.en, text, filename: `<addon ${a.id}/${a.main}>` });
    if (!now || !api.python) return true;
    const before = { c: new Set(COMMANDS.keys()), w: new Set(WORKBENCHES.keys()) };
    const r = await api.python.run(text, { filename: `<addon ${a.id}/${a.main}>`, mode: 'exec', fresh: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    runtime.set(a.id, { commands: [...COMMANDS.keys()].filter((k) => !before.c.has(k)), workbenches: [...WORKBENCHES.keys()].filter((k) => !before.w.has(k)) });
    try { api.renderToolbar?.(); api.renderAll(); } catch { /* */ }
    return Boolean(r?.ok);
  }

  function stopWorkbench(a) {
    api.python?.setManagedAddon?.(a.id, null);
    const made = runtime.get(a.id);
    if (made) {
      for (const w of made.workbenches) { if (api.workbench?.() === w) api.setWorkbench?.('part'); WORKBENCHES.delete(w); }
      for (const c of made.commands) COMMANDS.delete(c);
      runtime.delete(a.id);
    }
    try { api.renderToolbar?.(); api.renderAll(); } catch { /* */ }
  }

  async function activate(a, { run: runNow = true } = {}) {
    if (a.kind === 'macro') { defineMacroCommand(a); syncToolbar(); return true; }
    if (!(await trusted(a))) return false;
    return startWorkbench(a, { now: runNow });
  }

  function deactivate(a) {
    if (a.kind === 'macro') { COMMANDS.delete(commandId(a.id)); syncToolbar(); return; }
    stopWorkbench(a);
  }

  // ── actions

  async function run(id) {
    const a = installed[id];
    if (!a) return null;
    if (!(await trusted(a))) return null;
    const text = a.files[a.main];
    if (a.language === 'js') return api.runScript(text, { echo: false });
    if (!api.python) throw new Error('Python is not available');
    api.focusConsole?.();
    const r = await api.python.run(text, { filename: `<addon ${a.id}/${a.main}>`, mode: 'exec', fresh: true });
    return r;
  }

  async function install(idOrAddon, { source = null } = {}) {
    const base = typeof idOrAddon === 'string' ? catalogueEntry(idOrAddon) : idOrAddon;
    if (!base) throw new Error(`no add-on ${idOrAddon}`);
    const problems = validateAddon(normalizeAddon(base));
    if (problems.length) throw new Error(problems.join('; '));
    // Catalogue add-ons it needs come first.
    if (typeof idOrAddon === 'string') for (const dep of dependencyOrder(base.id).filter((d) => d !== base.id && !installed[d])) await install(dep);
    const was = installed[base.id];
    const a = { ...normalizeAddon(base), source: source ?? (catalogueEntry(base.id) && typeof idOrAddon === 'string' ? 'builtin' : 'url'), enabled: true, installedAt: new Date().toISOString() };
    if (was) deactivate(was);
    installed[a.id] = a;
    save();
    const ok = await activate(a);
    if (!ok && a.kind === 'workbench') { a.enabled = false; save(); }
    setStatus(tr(`설치했습니다: ${a.name.ko} ${a.version}`, `Installed ${a.name.en} ${a.version}`));
    return a;
  }

  async function uninstall(id) {
    const a = installed[id];
    if (!a) return false;
    deactivate(a);
    delete installed[id];
    save();
    setStatus(tr(`지웠습니다: ${a.name.ko}`, `Uninstalled ${a.name.en}`));
    return true;
  }

  async function setEnabled(id, on) {
    const a = installed[id];
    if (!a) return false;
    if (on && !a.enabled) { a.enabled = true; if (!(await activate(a))) a.enabled = false; }
    else if (!on && a.enabled) { a.enabled = false; deactivate(a); }
    save();
    return a.enabled;
  }

  /** The newer version of an installed add-on, or null. */
  function updateOf(a) {
    if (a.source === 'builtin') { const c = catalogueEntry(a.id); return c && compareVersions(c.version, a.version) > 0 ? c : null; }
    return null;
  }

  async function update(id) {
    const a = installed[id];
    if (!a) return null;
    if (a.source === 'builtin') { const c = catalogueEntry(id); if (!c) return null; return install(id); }
    if (a.url) return installFromUrl(a.url);
    return null;
  }

  async function download(url) {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  }

  async function installFromUrl(url) {
    const target = rawUrl(url);
    if (!/^https?:\/\//i.test(target)) throw new Error(tr('http:// 나 https:// 로 시작하는 주소를 쓰세요.', 'Write an address that starts with http:// or https://.'));
    const bytes = await download(target);
    const a = await addonFromBytes(bytes, url);
    return install(a, { source: 'url' });
  }

  /** Every add-on to show: the catalogue's and those installed from elsewhere. */
  function list() {
    const rows = CATALOGUE.map((c) => ({ ...normalizeAddon(c), source: 'builtin', installed: installed[c.id] ?? null }));
    for (const a of Object.values(installed)) if (!CATALOGUE.some((c) => c.id === a.id)) rows.push({ ...a, installed: a });
    return rows;
  }

  /** At start (before Python starts): commands of enabled macros, and enabled trusted workbench scripts. */
  function startup() {
    for (const a of Object.values(installed)) {
      if (!a.enabled) continue;
      if (a.kind === 'macro') defineMacroCommand(a);
      else if ((api.settings().trustedScriptFolders ?? []).includes(trustKey(a))) api.python?.setManagedAddon?.(a.id, { name: a.name.en, text: a.files[a.main], filename: `<addon ${a.id}/${a.main}>` });
    }
    syncToolbar(false);
  }

  // ── the dialog

  function setStatus(text) { status = text; const el = overlay?.querySelector('[data-addon-status]'); if (el) el.textContent = text; }

  const btn = (act, ico, ko, en, { primary = false, disabled = false } = {}) => `<button class="py-btn ${primary ? 'primary' : ''}" data-addon-act="${act}" ${disabled ? 'disabled' : ''} title="${escapeHtml(tr(ko, en))}">${icon(ico)}<span>${escapeHtml(tr(ko, en))}</span></button>`;

  function rowHtml(r) {
    const l = L();
    const inst = r.installed;
    const kind = r.kind === 'workbench' ? tr('워크벤치', 'Workbench') : tr('매크로', 'Macro');
    const lang = r.language === 'js' ? 'JavaScript' : 'Python';
    const newer = inst ? updateOf(inst) : null;
    const deps = r.dependencies?.length ? `${tr('필요', 'Needs')}: ${r.dependencies.join(', ')}` : tr('필요한 것 없음', 'No dependencies');
    const actions = !inst
      ? btn('install', 'addonInstall', '설치', 'Install', { primary: true })
      : [
        r.kind === 'macro' ? btn('run', 'play', '실행', 'Run', { disabled: !inst.enabled }) : '',
        btn(inst.enabled ? 'disable' : 'enable', 'addonEnable', inst.enabled ? '끄기' : '켜기', inst.enabled ? 'Disable' : 'Enable'),
        newer || inst.source === 'url' ? btn('update', 'addonUpdate', '업데이트', 'Update', { primary: Boolean(newer) }) : '',
        btn('uninstall', 'addonUninstall', '제거', 'Uninstall'),
      ].join('');
    return `<div class="py-row addon-row ${inst ? 'installed' : ''}" data-addon="${escapeHtml(r.id)}" style="flex-wrap:wrap;align-items:flex-start;gap:6px;padding:8px 6px;border-bottom:1px solid var(--border)">
      <span style="flex:none;padding-top:2px">${icon(iconOf(r))}</span>
      <span style="flex:1;min-width:220px">
        <b>${escapeHtml(r.name[l])}</b> <small style="color:var(--muted)">${escapeHtml(`${kind} · ${lang} · ${inst ? `${tr('설치됨', 'installed')} ${inst.version}${newer ? ` → ${newer.version}` : ''}` : r.version} · ${r.author || tr('작성자 모름', 'unknown author')}`)}</small>
        <div style="margin-top:2px">${escapeHtml(r.description[l])}</div>
        <small style="color:var(--muted)">${escapeHtml(deps)}${r.source === 'url' ? ` · ${escapeHtml(r.url ?? '')}` : ''}${inst && !inst.enabled ? ` · ${escapeHtml(tr('꺼짐', 'disabled'))}` : ''}</small>
      </span>
      <span style="display:flex;gap:4px;flex-wrap:wrap">${actions}</span></div>`;
  }

  function render() {
    if (!overlay) return;
    const rows = list();
    const mine = rows.filter((r) => r.installed);
    overlay.querySelector('[data-addon-list]').innerHTML = rows.map(rowHtml).join('');
    overlay.querySelector('[data-addon-count]').textContent = tr(`${rows.length}개 중 ${mine.length}개 설치됨`, `${mine.length} of ${rows.length} installed`);
    overlay.querySelector('[data-addon-status]').textContent = status;
  }

  function open() {
    close();
    status = api.lang() === 'ko' ? '' : '';
    overlay = document.createElement('div');
    overlay.className = 'py-overlay addon-manager';
    overlay.dataset.lang = L();
    overlay.innerHTML = `<div class="py-dialog" role="dialog" style="width:min(820px,94vw)">
      <div class="py-head"><span class="py-title">${icon('addonManager')}<span>${escapeHtml(tr('추가 기능 관리자', 'Add-on manager'))}</span><small data-addon-count></small></span><button class="py-btn py-close" data-addon-act="close" title="${escapeHtml(tr('닫기', 'Close'))}">${icon('close')}</button></div>
      <div class="py-note">${escapeHtml(tr('매크로와 Python 워크벤치를 설치하고, 켜고 끄고, 업데이트하고, 지웁니다. 처음 실행하기 전에 출처를 믿을지 묻습니다. 설치한 추가 기능은 이 프로그램의 저장소(웹 판은 브라우저 저장소)에 보관됩니다.', 'Install, enable, disable, update and remove macros and Python workbenches. Before the first run you are asked whether you trust the source. Installed add-ons are kept in the program’s storage (the browser’s storage on the web).'))}</div>
      <div class="py-tools" style="gap:6px"><span style="display:inline-flex;align-items:center">${icon('addonUrl')}</span><input class="py-select" data-addon-url style="flex:1;min-width:200px" placeholder="${escapeHtml(tr('스크립트 파일(.py · .js) 또는 git 저장소 ZIP 의 주소', 'Address of a script file (.py, .js) or of a git repository ZIP'))}" spellcheck="false" />${btn('url', 'addonInstall', '주소에서 설치', 'Install from URL')}</div>
      <div class="py-list" data-addon-list></div>
      <div class="py-status"><span data-addon-status role="status"></span></div></div>`;
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); else onClick(e); });
    overlay.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      if (e.key === 'Enter' && e.target.matches('[data-addon-url]')) { e.preventDefault(); act('url', null); }
    });
    document.body.append(overlay);
    render();
    return overlay;
  }

  function close() { overlay?.remove(); overlay = null; }

  /** After a language change: an open manager is built again in the new language (its typed address kept). */
  function relabel() {
    if (!overlay || overlay.dataset.lang === L()) return;
    const url = overlay.querySelector('[data-addon-url]')?.value ?? '';
    open();
    const input = overlay.querySelector('[data-addon-url]');
    if (input) input.value = url;
  }

  async function act(action, id) {
    if (busy) return;
    busy = true;
    try {
      if (action === 'close') { close(); return; }
      if (action === 'install') await install(id);
      else if (action === 'uninstall') await uninstall(id);
      else if (action === 'enable') await setEnabled(id, true);
      else if (action === 'disable') await setEnabled(id, false);
      else if (action === 'update') await update(id);
      else if (action === 'run') { setStatus(tr('실행 중…', 'Running…')); const r = await run(id); setStatus(r?.ok === false ? tr('오류가 났습니다. 콘솔을 보세요.', 'It failed; see the console.') : tr(`실행했습니다: ${installed[id]?.name.ko}`, `Ran ${installed[id]?.name.en}`)); }
      else if (action === 'url') {
        const input = overlay?.querySelector('[data-addon-url]');
        const url = input?.value.trim();
        if (!url) return;
        setStatus(tr('내려받는 중…', 'Downloading…'));
        const a = await installFromUrl(url);
        if (input) input.value = '';
        setStatus(tr(`설치했습니다: ${a.name.ko} ${a.version}`, `Installed ${a.name.en} ${a.version}`));
      }
    } catch (error) {
      const msg = String(error?.message ?? error);
      setStatus(tr(`실패: ${msg}`, `Failed: ${msg}`));
      api.notify?.('error', tr(`추가 기능: ${msg}`, `Add-on: ${msg}`));
    } finally {
      busy = false;
      render();
    }
  }

  function onClick(e) {
    const b = e.target.closest('[data-addon-act]');
    if (!b || b.disabled) return;
    act(b.dataset.addonAct, b.closest('[data-addon]')?.dataset.addon ?? null);
  }

  return { open, close, relabel, install, uninstall, update, setEnabled, run, installFromUrl, startup, list, installed: () => installed, isOpen: () => Boolean(overlay) };
}
