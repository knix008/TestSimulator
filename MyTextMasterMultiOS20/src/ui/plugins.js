// Plugins (Tools › Plugins): small JavaScript modules that add commands. A plugin is one file:
//
//   export default {
//     name: 'Line tools',
//     commands: [
//       { id: 'reverse', label: 'Reverse the lines', run: (ctx) => ({ text: ctx.text.split('\n').reverse().join('\n') }) },
//     ],
//   };
//
// run(ctx) gets { text, selection: { from, to, text }, selections, fileName, language, eol } and returns
// (or resolves to) any of { text } (the whole document), { replaceSelection }, { insert } (at the
// cursor), { message } (a notice), { log } (a line in the log). Each plugin runs in a worker of its own:
// it never touches the page, the files or the app, only the text it is given.
// The plugins are kept with the app's data (localStorage, shared by every window).
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { openDialog } from './dialog.js';

const STORE = 'mytextmaster.plugins';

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
    return Array.isArray(list) ? list.filter((p) => p && typeof p.source === 'string').map((p) => ({ id: String(p.id), name: String(p.name ?? 'Plugin'), source: p.source, enabled: p.enabled !== false, commands: Array.isArray(p.commands) ? p.commands : [] })) : [];
  } catch { return []; }
}

export function storePlugins(list, storage = globalThis.localStorage) {
  try { storage?.setItem(STORE, JSON.stringify(list)); } catch { /* full */ }
}

// The worker: loads the plugin module from a blob URL, answers "describe" and "run".
const WORKER = `
let plugin = null;
self.onmessage = async (event) => {
  const { id, type, source, command, ctx } = event.data;
  try {
    if (!plugin) {
      const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
      const mod = await import(url);
      URL.revokeObjectURL(url);
      plugin = mod.default ?? mod;
      if (!plugin || !Array.isArray(plugin.commands)) throw new Error('A plugin exports { name, commands: [...] }');
    }
    if (type === 'describe') {
      self.postMessage({ id, ok: true, value: { name: String(plugin.name ?? 'Plugin'), commands: plugin.commands.map((c) => ({ id: String(c.id), label: String(c.label ?? c.id) })) } });
      return;
    }
    const cmd = plugin.commands.find((c) => String(c.id) === command);
    if (!cmd || typeof cmd.run !== 'function') throw new Error('No such command: ' + command);
    const value = await cmd.run(ctx);
    self.postMessage({ id, ok: true, value: value && typeof value === 'object' ? JSON.parse(JSON.stringify(value)) : {} });
  } catch (error) {
    self.postMessage({ id, ok: false, error: String(error && error.message || error) });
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
      if (event.data.ok) resolve(event.data.value); else reject(new Error(event.data.error));
    };
    worker.onerror = (event) => { clearTimeout(timer); worker.terminate(); URL.revokeObjectURL(url); reject(new Error(event.message || 'plugin error')); };
    worker.postMessage({ id: 1, source, ...message });
  });
}

/** Reads a plugin's name and commands (also checks that it loads). */
export const describePlugin = (source) => pluginCall(source, { type: 'describe' });

/** Runs one command of a plugin with the document's context. */
export const runPluginCommand = (source, command, ctx) => pluginCall(source, { type: 'run', command, ctx });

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
        <div class="plugin-info"><b>${icon('plugin')}${escapeHtml(p.name)}</b><small>${escapeHtml(p.commands.map((c) => c.label).join(' · ') || '—')}</small></div>
        <button class="button small danger" data-plugin-remove title="${escapeHtml(t('plugins.remove'))}">${icon('trash')}<span>${escapeHtml(t('plugins.remove'))}</span></button>
      </div>`).join('')}</div>`
    : `<p class="panel-hint">${icon('info')}<span>${escapeHtml(t('plugins.none'))}</span></p>`;
  const draw = (box) => {
    box.querySelector('.plugin-host').innerHTML = body();
  };
  const add = async (box, source) => {
    try {
      const info = await describePlugin(source);
      list = [...list, { id: Math.random().toString(36).slice(2, 10), name: info.name, source, enabled: true, commands: info.commands }];
      storePlugins(list);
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
