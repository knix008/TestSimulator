// Shared by the Python scripting tests: a headless program for the host (documents, selection, a fake 3D view
// and file system) and a Pyodide started under Node with the program's Python modules.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import '../../src/wb/index.js';
import { COMMANDS } from '../../src/wb/registry.js';
import { createPyHost } from '../../src/py/host.js';
import { MODULE_FILES, startPython } from '../../src/py/runtime.js';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** A program without a window: documents, an active one, selection, a recorded 3D view and files in memory. */
export function headlessEnv() {
  const state = { docs: [], active: null, selection: [], views: [], commands: [], printed: [], files: new Map(), defined: [], workbenches: [] };
  const newDoc = (name) => { const d = new CadDocument({ name }); d.kernel = rep; d.language = 'en'; state.docs.push(d); state.active = d; return d; };
  const env = {
    state,
    kernel: async () => { await loadKernel(); return rep(); },
    documents: () => state.docs,
    activeDoc: () => state.active,
    newDocument: async (name) => newDoc(name),
    openDocument: async (p) => { const json = JSON.parse(state.files.get(p)); const d = CadDocument.fromJSON(json, { language: 'en' }); d.kernel = rep; state.docs.push(d); state.active = d; return d; },
    closeDocument: async (d) => { state.docs = state.docs.filter((x) => x !== d); if (state.active === d) state.active = state.docs.at(-1) ?? null; },
    setActiveDocument: (d) => { state.active = d; },
    saveDocument: async (d, p) => { state.files.set(p ?? `${d.name}.myocad`, JSON.stringify(d.toJSON())); return p; },
    recompute: async (d) => d.recompute({ kernel: rep }),
    selection: () => state.selection,
    select: (list) => { state.selection = list; },
    view: (action, args) => { state.views.push({ action, args }); return action === 'cameraType' ? 'Orthographic' : null; },
    runCommand: async (id) => { state.commands.push(id); },
    commandIds: () => [...COMMANDS.keys()],
    print: (text, kind) => { state.printed.push({ text, kind }); },
    readFile: async (p) => { if (!state.files.has(p)) throw new Error(`no file ${p}`); return state.files.get(p); },
    writeFile: async (p, data) => { state.files.set(p, data); return p; },
    defineCommand: (spec) => { state.defined.push(spec); return `py.${spec.name}`; },
    defineWorkbench: (spec) => { state.workbenches.push(spec); return `py.${spec.name}`; },
    language: () => 'en',
  };
  return env;
}

/** The Python module sources from src/py/python. */
export function pythonSources() {
  return Object.fromEntries(MODULE_FILES.map((f) => [f, fs.readFileSync(path.join(root, 'src', 'py', 'python', f), 'utf8')]));
}

/** Pyodide under Node with the modules, talking to a host over `env`. → { session, host, env, out } */
export async function startNodePython(env = headlessEnv()) {
  const { loadPyodide } = await import(pathToFileURL(path.join(root, 'node_modules', 'pyodide', 'pyodide.mjs')).href);
  const host = createPyHost(env);
  const out = [];
  const session = await startPython(loadPyodide, {
    indexURL: `${path.join(root, 'node_modules', 'pyodide')}${path.sep}`,
    sources: pythonSources(),
    hostCall: async (op, json) => JSON.stringify(await host.call(op, JSON.parse(json))),
    out: (text, stream) => out.push({ text, stream }),
  });
  return { session, host, env, out };
}

/** True when this Node can suspend WebAssembly for promises (Python waiting on the program). */
export const nodeHasJspi = () => typeof WebAssembly.Suspending === 'function' || process.execArgv.some((a) => a.includes('wasm-jspi'));
