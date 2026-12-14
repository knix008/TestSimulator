// package macros: the runnable macros of a document, synchronously (Action Settings › Run macro).
import { listProcedures } from './basicParser.js';
import { listJsMacros } from './jsMacro.js';

/** ['Module.Name', …] — public Subs / top-level functions without required arguments. */
export function macroNames(doc) {
  const out = [];
  for (const m of doc?.macros?.modules || []) {
    if (m.kind === 'class') continue;   // class procedures run through objects
    const procs = m.lang === 'js' ? listJsMacros(m.source) : listProcedures(m.source, m.name);
    for (const p of procs) if (p.runnable && !p.private) out.push(`${m.name}.${p.name}`);
  }
  return out;
}
