// Outside data for the sheet's formulas and linked data types: answers are fetched once, kept for a while, and the
// sheet is calculated again when one arrives (until then the formula shows #BUSY!). Shared by the main window and the
// data window; each has its own cache.
import { FormulaError, setExternal } from './domain/data/formula.js';
import { FRESH, parseAnswer, requestFor } from './domain/data/webdata.js';
import { typeFromResponse, typeRequest } from './domain/data/datatypes.js';
import { errorText, httpGet } from './platform/native.js';
import { askModel, runPython } from './python-ai.js';

const cache = new Map(); // "kind key" → { value, at } | { pending: Promise }
let onArrive = () => {};
let quiet = false;

/** fn() runs when an answer arrives (calculate again). */
export function startExternal(fn) {
  onArrive = typeof fn === 'function' ? fn : () => {};
  setExternal(external);
}
/** Forget every answer (Data › Refresh all). */
export function clearExternal() { cache.clear(); }

function external(kind, key) {
  const id = `${kind} ${key}`;
  const hit = cache.get(id);
  if (hit && !hit.pending && Date.now() - hit.at < (FRESH[kind] ?? 60e3)) return hit.value;
  if (hit?.pending) return hit.stale;
  // Python (PY) and the language model (COPILOT) run here; everything else is a web request.
  if (kind === 'py' || kind === 'ai') {
    const run = kind === 'py' ? (() => { const q = JSON.parse(key); return runPython(q.code, q.data); })() : askModel(key);
    const pending = Promise.resolve(run)
      .then((value) => (value == null ? '' : value), () => new FormulaError(kind === 'py' ? '#PYTHON!' : '#CONNECT!'))
      .then((value) => { cache.set(id, { value, at: Date.now() }); if (!quiet) onArrive(); });
    cache.set(id, { pending, stale: hit?.value });
    return hit?.value;
  }
  const req = requestFor(kind, key);
  if (!req) return new FormulaError('#VALUE!');
  const pending = httpGet(req.url)
    .then((text) => parseAnswer(kind, key, text))
    .catch(() => null)
    .then((value) => {
      cache.set(id, { value: value == null ? new FormulaError('#CONNECT!') : value, at: Date.now() });
      if (!quiet) onArrive();
    });
  cache.set(id, { pending, stale: hit?.value });
  return hit?.value;
}

/** Waits for every request on its way (tests, printing). */
export async function settleExternal() {
  quiet = true;
  try { for (let i = 0; i < 5; i++) { const p = [...cache.values()].filter((v) => v.pending).map((v) => v.pending); if (!p.length) break; await Promise.all(p); } } finally { quiet = false; }
}

/** A linked data type for a text: the typed value, or null when nothing matched (message in `.error`). */
export async function fetchType(kind, text) {
  const req = typeRequest(kind, text);
  if (!req) return null;
  let json = null;
  try { json = JSON.parse(await httpGet(req.url)); } catch (error) { if (kind !== 'geography') throw new Error(errorText(error)); }
  return typeFromResponse(kind, text, json);
}
