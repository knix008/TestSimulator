// Operators that run code: texts and lines of the console. They are the user's own; scripts of the assistant do not get them.
import { consoleOf, promptOf, remember, say, setLine } from './consoleops.js';
import { opIds } from './ops.js';
import { bool } from './opprops.js';
import { createPythonConsole, pythonRuntime, runPython } from './python.js';
import { createApi, runConsoleLine, runScript } from './script.js';
import { activeText } from './textbufferops.js';
import { languageOf, settle } from './textbuffer.js';

export const BANNER = { PYTHON: ['Python console. bpy, bpy.data, bpy.ops, bpy.context and math are there.', 'Tab completes, the up key brings back what you wrote before.'], JAVASCRIPT: ['JavaScript console. bpy is there: bpy.ops take their settings as one object.', 'Tab completes, the up key brings back what you wrote before.'] };
export const BANNER_KO = { PYTHON: ['Python 콘솔입니다. bpy, bpy.data, bpy.ops, bpy.context, math 를 쓸 수 있습니다.', 'Tab 으로 자동 완성, 위 화살표로 이전 명령을 부릅니다.'], JAVASCRIPT: ['JavaScript 콘솔입니다. bpy 를 쓸 수 있고, bpy.ops 의 설정은 객체 하나로 줍니다.', 'Tab 으로 자동 완성, 위 화살표로 이전 명령을 부릅니다.'] };

/** Whether lines ask for more: a bracket left open, or a block that an empty line has not ended. */
export function goesOn(lines, language = 'PYTHON') {
  const bare = lines.join('\n').replace(/(["'`])(?:\\.|(?!\1)[^\\])*\1/g, '""').replace(/#.*$/gm, '');
  let depth = 0;
  for (const c of bare) { if ('([{'.includes(c)) depth++; if (')]}'.includes(c)) depth--; }
  if (depth > 0 || /\\$/.test(bare)) return true;
  return language === 'PYTHON' && lines.at(-1).trim() !== '' && bare.split('\n').some((l) => /:\s*$/.test(l) || /^@/.test(l));
}
/** The names inside a dotted name, for completing: [] for none, null when it is not known. */
export function namesIn(ctx, path, language = 'PYTHON') {
  const groups = () => [...new Set(opIds().map((id) => id.split('.')[0]))];
  if (!path.length) return ['bpy', ...(language === 'PYTHON' ? ['math', 'random', 'mathutils'] : ['Math', 'JSON'])];
  if (path[0] !== 'bpy') return null;
  if (path.length === 1) return language === 'PYTHON' ? ['app', 'context', 'data', 'ops', 'props', 'types', 'utils'] : ['context', 'data', 'ops', 'print'];
  if (path[1] === 'ops') return path.length === 2 ? groups() : path.length === 3 ? opIds().filter((id) => id.startsWith(`${path[2]}.`)).map((id) => id.split('.')[1]) : null;
  // Reading names runs nothing: indices and calls are not followed.
  let at = createApi(ctx);
  for (const name of path.slice(1)) { if (!at || typeof at !== 'object' || !(name in at)) return null; at = at[name]; }
  if (Array.isArray(at) && language === 'PYTHON') return path[1] === 'data' ? ['find', 'foreach_get', 'foreach_set', 'get', 'items', 'keys', 'new', 'remove', 'values'] : [];
  return at && typeof at === 'object' ? Object.keys(at).filter((k) => /^[A-Za-z]\w*$/.test(k)) : [];
}

/** Runs the console's line, or keeps it while the block it belongs to goes on. */
export function executeLine(ctx, { echo = true } = {}) {
  const c = settle(consoleOf(ctx));
  const line = c.body;
  if (echo) say(c, promptOf(c) + line, 'INPUT');
  remember(c, line);
  setLine(c, '');
  c.buffer.push(line);
  const source = c.buffer.join('\n');
  if (!source.trim()) { c.buffer = []; return true; }
  if (goesOn(c.buffer, c.language)) {
    // The next line starts where this one's block does.
    if (c.language === 'PYTHON') setLine(c, `${/^ */.exec(line)[0]}${/:\s*$/.test(line) ? '    ' : ''}`);
    return true;
  }
  c.buffer = [];
  // CPython still on its way (installed on first use, or a package the line imports): the line runs once it is there.
  if (c.language === 'PYTHON' && ctx.python?.pending(source)) {
    say(c, ctx.korean?.() ? 'CPython을 준비하는 중…' : 'Getting CPython ready…', 'INFO');
    ctx.python.prepare(source).then(() => { answer(ctx, c, source); ctx.notify?.({ id: 'console.execute' }); }, (error) => { say(c, String(error?.message ?? error), 'ERROR'); ctx.notify?.({ id: 'console.execute' }); });
    return true;
  }
  return answer(ctx, c, source);
}
function answer(ctx, c, source) {
  const make = { PYTHON: () => pythonConsole(ctx, c).run(source), JAVASCRIPT: () => runConsoleLine(ctx, source, c.scope ??= {}) };
  const r = make[c.language]();
  for (const out of r.output) say(c, out, 'OUTPUT');
  if (!r.ok) say(c, r.error, 'ERROR');
  return r.ok;
}
/** The console's Python: made again when another runtime has taken over (CPython started, or was turned off). */
function pythonConsole(ctx, c) {
  if (!c.python || c.pythonFor !== pythonRuntime()) { c.python = createPythonConsole(ctx); c.pythonFor = pythonRuntime(); }
  return c.python;
}
/** Runs a text in the language its name says. */
export function runText(ctx, t) {
  return languageOf(t.name) === 'js' ? runScript(ctx, t.body) : runPython(ctx, t.body);
}

export function registerScriptOps(register) {
  register({ id: 'text.run_script', en: 'Run Script', ko: '스크립트 실행', icon: 'run', key: 'Alt+P', undo: false, poll: (ctx) => Boolean(activeText(ctx.doc)?.body.trim()) && ['py', 'js', ''].includes(languageOf(activeText(ctx.doc).name)), exec: (ctx) => {
    const t = activeText(ctx.doc);
    if (languageOf(t.name) !== 'js' && ctx.python?.pending(t.body)) {
      const done = () => { const r = runText(ctx, t); ctx.afterScript?.(t, r); ctx.notify?.({ id: 'text.run_script' }); };
      ctx.python.prepare(t.body).then(done, (error) => ctx.report?.('ERROR', String(error?.message ?? error), String(error?.message ?? error)));
      return 'CANCELLED';
    }
    const r = runText(ctx, t);
    ctx.afterScript?.(t, r);
    return r.ok ? undefined : 'CANCELLED';
  } });
  register({ id: 'console.execute', en: 'Console Execute', ko: '콘솔 실행', icon: 'run', undo: false, props: [bool('interactive', 'Interactive', '대화형')], exec: (ctx) => { executeLine(ctx); } });
  register({ id: 'console.banner', en: 'Console Banner', ko: '콘솔 안내문', icon: 'ed-info', undo: false, exec: (ctx) => { const c = consoleOf(ctx); for (const line of (ctx.korean?.() ? BANNER_KO : BANNER)[c.language]) say(c, line, 'OUTPUT'); } });
}
