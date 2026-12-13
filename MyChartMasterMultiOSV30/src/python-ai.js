// The PY and COPILOT functions' host side. PY: the code runs in a worker with a Python interpreter compiled for
// the web (fetched once from the web and then kept by the browser's cache); xl("A1:B3") gives the cells the
// formula sent with it. COPILOT: a language model server on this computer that answers in the common chat
// completions form (address and model in Formulas › AI Function Settings).
import * as native from './platform/native.js';

const PY_BASE = 'https://cdn.jsdelivr.net/pyodide/v0.27.2/full/';
let worker = null;
let seq = 0;
const waiting = new Map();

const WORKER_SOURCE = `
importScripts('${PY_BASE}pyodide.js');
let ready = null;
const start = () => (ready ??= loadPyodide({ indexURL: '${PY_BASE}' }).then(async (py) => {
  await py.runPythonAsync([
    'import json',
    'def __to_cells(v):',
    '    try:',
    '        import pandas as pd',
    '        if isinstance(v, pd.DataFrame):',
    '            return [list(map(str, v.columns))] + v.astype(object).where(v.notna(), None).values.tolist()',
    '        if isinstance(v, pd.Series):',
    '            return [[x] for x in v.tolist()]',
    '    except Exception:',
    '        pass',
    '    if isinstance(v, (list, tuple)):',
    '        return [list(r) if isinstance(r, (list, tuple)) else [r] for r in v]',
    '    return v',
  ].join('\\n'));
  return py;
}));
self.onmessage = async (event) => {
  const { id, code, data } = event.data;
  try {
    const py = await start();
    if (/\\b(pd|pandas|np|numpy)\\b/.test(code)) await py.loadPackagesFromImports('import pandas, numpy');
    py.globals.set('__xl_data', py.toPy(data));
    await py.runPythonAsync([
      'def xl(ref, headers=False):',
      '    rows = __xl_data.get(ref, [])',
      '    try:',
      '        import pandas as pd',
      '        if headers and rows:',
      '            return pd.DataFrame(rows[1:], columns=rows[0])',
      '        if len(rows) > 1 or (rows and len(rows[0]) > 1):',
      '            return pd.DataFrame(rows)',
      '    except Exception:',
      '        pass',
      '    return rows[0][0] if len(rows) == 1 and len(rows[0]) == 1 else rows',
    ].join('\\n'));
    const out = await py.runPythonAsync(code);
    const cells = py.globals.get('__to_cells')(out);
    const value = cells && typeof cells.toJs === 'function' ? cells.toJs({ create_proxies: false }) : cells;
    self.postMessage({ id, value: value === undefined ? null : JSON.parse(JSON.stringify(value)) });
  } catch (error) {
    self.postMessage({ id, error: String(error?.message ?? error).split('\\n').filter(Boolean).pop() });
  }
};`;

/** Runs Python code (the PY function); resolves to a value or rows, rejects with the interpreter's message. */
export function runPython(code, data) {
  const fake = globalThis.__MYCHARTMASTER_PY__;
  if (typeof fake === 'function') return Promise.resolve().then(() => fake(code, data));
  if (!worker) {
    worker = new Worker(URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'text/javascript' })));
    worker.onmessage = (event) => { const w = waiting.get(event.data.id); if (!w) return; waiting.delete(event.data.id); if (event.data.error) w.reject(new Error(event.data.error)); else w.resolve(event.data.value); };
    worker.onerror = (event) => { for (const w of waiting.values()) w.reject(new Error(event.message || 'Python')); waiting.clear(); worker = null; };
  }
  const id = ++seq;
  return new Promise((resolve, reject) => { waiting.set(id, { resolve, reject }); worker.postMessage({ id, code, data }); });
}

// ───────────────────────── a language model on this computer

const AI_KEY = 'mychartmaster.ai';
export const AI_DEFAULTS = { endpoint: 'http://localhost:11434/v1/chat/completions', model: 'llama3.2', system: '' };
export function aiSettings() {
  try { return { ...AI_DEFAULTS, ...(JSON.parse(localStorage.getItem(AI_KEY) ?? '{}') ?? {}) }; } catch { return { ...AI_DEFAULTS }; }
}
export function setAiSettings(next) { try { localStorage.setItem(AI_KEY, JSON.stringify({ ...aiSettings(), ...next })); } catch { /* private mode */ } }
/** The model's answer to a request (COPILOT), as text. */
export async function askModel(prompt) {
  const fake = globalThis.__MYCHARTMASTER_AI__;
  if (typeof fake === 'function') return fake(prompt);
  const s = aiSettings();
  const body = JSON.stringify({ model: s.model, stream: false, messages: [{ role: 'system', content: s.system || 'You answer for a spreadsheet cell. Be brief: plain text, or one item per line for a list, or tab-separated columns for a table. No explanations.' }, { role: 'user', content: prompt }] });
  const text = await native.httpPost(s.endpoint, body);
  const json = JSON.parse(text);
  const answer = json?.choices?.[0]?.message?.content ?? json?.message?.content ?? json?.response;
  if (typeof answer !== 'string') throw new Error('no answer');
  return answer;
}
