// Plugins (Tools › Plugins): JavaScript modules that add commands and react to documents being opened
// or saved. The full interface is in doc/PluginGuide.md (doc/PluginGuide.en.md); in short:
//
//   export default {
//     name: 'Line tools',
//     apiVersion: 2,
//     commands: [
//       { id: 'reverse', label: 'Reverse the lines', key: 'Ctrl+Alt+1', run: (ctx) => ({ text: ctx.text.split('\n').reverse().join('\n') }) },
//     ],
//     onOpen(ctx) { … },   // optional: a document was opened
//     onSave(ctx) { … },   // optional: a document is about to be saved (may change its text)
//   };
//
// run(ctx) / onOpen(ctx) / onSave(ctx) get the context (PLUGIN_CONTEXT below) and return — or resolve
// to — a result (PLUGIN_RESULTS). Each call runs in a worker of its own: a plugin never touches the page,
// the files or the app, only what it is given, and it is stopped after 15 s.
// The plugins are kept with the app's data (localStorage, shared by every window).
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { openDialog } from './dialog.js';

const STORE = 'mytextmaster.plugins';
const STORAGE = 'mytextmaster.pluginData';

/** The interface version this app speaks (a plugin may declare apiVersion: 1 or 2). */
export const PLUGIN_API_VERSION = 2;

/** What ctx holds (documented in doc/PluginGuide*.md; the tests check both stay the same). */
export const PLUGIN_CONTEXT = ['text', 'selection', 'selections', 'cursor', 'fileName', 'filePath', 'kind', 'language', 'encoding', 'eol', 'uiLanguage', 'documents', 'storage', 'event', 'apiVersion'];
/** What a result may hold. */
export const PLUGIN_RESULTS = ['text', 'replaceSelection', 'insert', 'replacements', 'select', 'goto', 'open', 'copy', 'results', 'storage', 'message', 'error', 'log'];

/** A plugin's own small storage (JSON), kept between runs: ctx.storage in, { storage } out. */
export function pluginStorage(pluginId, storage = globalThis.localStorage) {
  try { return JSON.parse(storage?.getItem(STORAGE) ?? '{}')[pluginId] ?? {}; } catch { return {}; }
}

export function setPluginStorage(pluginId, value, storage = globalThis.localStorage) {
  try {
    const all = JSON.parse(storage?.getItem(STORAGE) ?? '{}');
    all[pluginId] = value;
    const text = JSON.stringify(all);
    if (text.length < 1024 * 1024) storage?.setItem(STORAGE, text);
  } catch { /* full */ }
}

export const SAMPLE_PLUGIN = `// MyTextMaster plugin: line and text tools.
export default {
  name: 'Sample tools',
  commands: [
    { id: 'reverse-lines', label: 'Reverse the lines', run: (ctx) => ({ text: ctx.text.split(ctx.eol).reverse().join(ctx.eol) }) },
    { id: 'shuffle-lines', label: 'Shuffle the lines', run: (ctx) => { const l = ctx.text.split(ctx.eol); for (let i = l.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [l[i], l[j]] = [l[j], l[i]]; } return { text: l.join(ctx.eol) }; } },
    { id: 'count-chars', label: 'Count the selected characters', run: (ctx) => ({ message: (ctx.selection.text || ctx.text).length + ' characters' }) },
    { id: 'insert-uuid', label: 'Insert a UUID', run: () => ({ insert: crypto.randomUUID() }) },
    { id: 'json-pretty', label: 'Pretty-print JSON (selection or document)', run: (ctx) => { const src = ctx.selection.text || ctx.text; const out = JSON.stringify(JSON.parse(src), null, 2); return ctx.selection.text ? { replaceSelection: out } : { text: out }; } },
  ],
};
`;

export function loadPlugins(storage = globalThis.localStorage) {
  try {
    const list = JSON.parse(storage?.getItem(STORE) ?? '[]');
    return Array.isArray(list) ? list.filter((p) => p && typeof p.source === 'string').map((p) => ({ id: String(p.id), name: String(p.name ?? 'Plugin'), source: p.source, enabled: p.enabled !== false, commands: Array.isArray(p.commands) ? p.commands : [], hooks: Array.isArray(p.hooks) ? p.hooks : [], version: String(p.version ?? ''), description: String(p.description ?? ''), path: typeof p.path === 'string' ? p.path : null })) : [];
  } catch { return []; }
}

export function storePlugins(list, storage = globalThis.localStorage) {
  try { storage?.setItem(STORE, JSON.stringify(list)); } catch { /* full */ }
}

// The worker: loads the plugin module from a blob URL, answers "describe" and "run".
const WORKER = `
let plugin = null;
self.onmessage = async (event) => {
  const { id, type, source, command, hook, ctx } = event.data;
  try {
    if (!plugin) {
      const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
      const mod = await import(url);
      URL.revokeObjectURL(url);
      plugin = mod.default ?? mod;
      if (!plugin || (!Array.isArray(plugin.commands) && typeof plugin.onOpen !== 'function' && typeof plugin.onSave !== 'function')) throw new Error('A plugin exports { name, commands: [...] } (and/or onOpen / onSave)');
    }
    const commands = Array.isArray(plugin.commands) ? plugin.commands : [];
    if (type === 'describe') {
      self.postMessage({ id, ok: true, value: {
        name: String(plugin.name ?? 'Plugin'), version: String(plugin.version ?? ''), description: String(plugin.description ?? ''), apiVersion: Number(plugin.apiVersion ?? 1),
        commands: commands.map((c) => ({ id: String(c.id), label: String(c.label ?? c.id), ...(typeof c.key === 'string' ? { key: c.key } : {}) })),
        hooks: ['onOpen', 'onSave'].filter((h) => typeof plugin[h] === 'function'),
      } });
      return;
    }
    let fn;
    if (type === 'hook') fn = typeof plugin[hook] === 'function' ? plugin[hook].bind(plugin) : null;
    else { const cmd = commands.find((c) => String(c.id) === command); fn = cmd && typeof cmd.run === 'function' ? cmd.run.bind(cmd) : null; }
    if (!fn) throw new Error('No such command: ' + (command ?? hook));
    const value = await fn(ctx);
    self.postMessage({ id, ok: true, value: value && typeof value === 'object' ? JSON.parse(JSON.stringify(value)) : {} });
  } catch (error) {
    self.postMessage({ id, ok: false, error: String(error && error.message || error), stack: String(error && error.stack || '') });
  }
};`;

/** Runs a plugin message in a fresh worker (stopped after `timeout` ms: a plugin cannot hang the app). */
export function pluginCall(source, message, timeout = 15000) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([WORKER], { type: 'text/javascript' }));
    const worker = new Worker(url, { type: 'module' });
    const timer = setTimeout(() => { worker.terminate(); URL.revokeObjectURL(url); reject(new Error(t('plugins.timeout'))); }, timeout);
    worker.onmessage = (event) => {
      clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(url);
      if (event.data.ok) resolve(event.data.value); else reject(Object.assign(new Error(event.data.error), { pluginStack: event.data.stack }));
    };
    worker.onerror = (event) => { clearTimeout(timer); worker.terminate(); URL.revokeObjectURL(url); reject(new Error(event.message || 'plugin error')); };
    worker.postMessage({ id: 1, source, ...message });
  });
}

/** Reads a plugin's name and commands (also checks that it loads). */
export const describePlugin = (source) => pluginCall(source, { type: 'describe' });

/** Runs one command of a plugin with the document's context. */
export const runPluginCommand = (source, command, ctx) => pluginCall(source, { type: 'run', command, ctx });

/** Runs a plugin's onOpen / onSave with a document's context. */
export const runPluginHook = (source, hook, ctx) => pluginCall(source, { type: 'hook', hook, ctx });

/** A plugin record from its source (checks that it loads): installs or replaces one with the same name. */
export async function installPlugin(source, { path = null, storage = globalThis.localStorage } = {}) {
  const info = await describePlugin(source);
  const list = loadPlugins(storage);
  const old = list.find((p) => p.name === info.name);
  const record = { id: old?.id ?? Math.random().toString(36).slice(2, 10), name: info.name, source, enabled: old ? old.enabled : true, commands: info.commands, hooks: info.hooks ?? [], version: info.version, description: info.description, path: path ?? old?.path ?? null };
  storePlugins(old ? list.map((p) => (p.id === old.id ? record : p)) : [...list, record], storage);
  return { record, replaced: Boolean(old) };
}

/**
 * The plugin manager (a window of its own on the desktop): the installed plugins with their commands,
 * on / off, remove; add from a .js file or add the sample. Changes are stored at once; answers 'changed' or 'cancel'.
 */
export async function renderPluginManager({ chooseFile }) {
  let list = loadPlugins();
  let changed = false;
  const body = () => list.length
    ? `<div class="plugin-list">${list.map((p) => `<div class="plugin-row" data-plugin="${escapeHtml(p.id)}">
        <label class="switch-wrap" title="${escapeHtml(t('plugins.enabled'))}"><input type="checkbox" data-plugin-toggle ${p.enabled ? 'checked' : ''}/><span class="switch"></span></label>
        <div class="plugin-info"><b>${icon('plugin')}${escapeHtml(p.name)}${p.version ? ` <span class="muted">${escapeHtml(p.version)}</span>` : ''}</b><small>${escapeHtml([p.description, p.commands.map((c) => c.label + (c.key ? ` (${c.key})` : '')).join(' · '), p.hooks.length ? p.hooks.join(', ') : ''].filter(Boolean).join(' — ') || '—')}</small></div>
        <button class="button small danger" data-plugin-remove title="${escapeHtml(t('plugins.remove'))}">${icon('trash')}<span>${escapeHtml(t('plugins.remove'))}</span></button>
      </div>`).join('')}</div>`
    : `<p class="panel-hint">${icon('info')}<span>${escapeHtml(t('plugins.none'))}</span></p>`;
  const draw = (box) => {
    box.querySelector('.plugin-host').innerHTML = body();
  };
  const add = async (box, source) => {
    try {
      await installPlugin(source);
      list = loadPlugins();
      changed = true;
      draw(box);
    } catch (error) {
      box.querySelector('.plugin-error').textContent = `${t('plugins.loadError')}: ${error.message}`;
    }
  };
  await openDialog({
    id: 'plugins', title: t('plugins.title'), icon: 'plugin', width: 620,
    body: `<p class="muted plugin-note">${icon('info')}<span>${escapeHtml(t('plugins.note'))}</span></p><div class="plugin-host">${body()}</div><p class="plugin-error danger-text"></p>`,
    buttons: [
      { id: 'sample', label: t('plugins.addSample'), icon: 'plus' },
      { id: 'file', label: t('plugins.addFile'), icon: 'folderOpen' },
      { id: 'close', label: t('action.close'), icon: 'check', primary: true },
    ],
    onMount: (box) => {
      box.addEventListener('change', (event) => {
        const row = event.target.closest('[data-plugin]');
        if (!row || !event.target.matches('[data-plugin-toggle]')) return;
        list = list.map((p) => (p.id === row.dataset.plugin ? { ...p, enabled: event.target.checked } : p));
        storePlugins(list);
        changed = true;
      });
      box.addEventListener('click', (event) => {
        const row = event.target.closest('[data-plugin]');
        if (!row || !event.target.closest('[data-plugin-remove]')) return;
        list = list.filter((p) => p.id !== row.dataset.plugin);
        storePlugins(list);
        changed = true;
        draw(box);
      });
    },
    onButton: async (id, box) => {
      if (id === 'sample') { await add(box, SAMPLE_PLUGIN); return false; }
      if (id === 'file') {
        const source = await chooseFile().catch(() => null);
        if (source) await add(box, source);
        return false;
      }
      return true;
    },
  });
  return changed ? 'changed' : 'cancel';
}

/** Tools › Plugins › New plugin: a template showing every part of the interface (doc/PluginGuide*.md). */
export const PLUGIN_TEMPLATE = `// My plugin for MyTextMaster — edit it here, then Tools › Plugins › Install this document as a plugin.
// The whole interface: Tools › Plugins › Plugin developer guide.
export default {
  name: 'My plugin',            // shown in Tools › Plugins; installing again with the same name replaces it
  version: '1.0.0',
  description: 'What it does',
  apiVersion: 2,

  commands: [
    {
      id: 'upper-selection',
      label: 'Selection to capitals',
      key: 'Ctrl+Alt+U',          // optional shortcut (a key the app already uses wins)
      run(ctx) {
        if (!ctx.selection.text) return { message: 'Select some text first' };
        return { replaceSelection: ctx.selection.text.toUpperCase() };
      },
    },
    {
      id: 'todo-list',
      label: 'List the TODO lines',
      run(ctx) {
        const results = [];
        ctx.text.split('\\n').forEach((line, i) => {
          const col = line.indexOf('TODO');
          if (col >= 0) results.push({ line: i + 1, col: col + 1, length: 4 });
        });
        return { results, message: results.length + ' TODO lines' };   // listed in the Find results panel
      },
    },
    {
      id: 'count-runs',
      label: 'How often did I run this?',
      run(ctx) {
        const runs = (ctx.storage.runs ?? 0) + 1;                       // the plugin's own saved data
        return { storage: { ...ctx.storage, runs }, message: 'Run ' + runs + ' times' };
      },
    },
  ],

  // Optional: called after a document opens (the result works like a command's).
  onOpen(ctx) {
    if (ctx.text.includes('\\t') && ctx.kind === 'markdown') return { log: ctx.fileName + ' has tab characters' };
    return {};
  },

  // Optional: called before a document is saved; { text } changes what is saved.
  onSave(ctx) {
    const trimmed = ctx.text.replace(/[ \\t]+$/gm, '');
    return trimmed === ctx.text ? {} : { text: trimmed, log: 'Trailing spaces removed from ' + ctx.fileName };
  },
};
`;
