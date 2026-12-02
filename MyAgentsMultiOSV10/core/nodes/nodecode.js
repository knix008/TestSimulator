// Code of a node (ARCHITECTURE.md §3.5): every runnable node can carry its own JavaScript, edited in the code
// window. When it is on, the engine runs that code instead of the built-in step:
//
//   node.code   — the function body (async; `return` gives the step's output)
//   node.codeOn — false keeps the code but runs the built-in step again
//
// The code sees input, config, trigger, vars, nodes, item, index and run, and gets builtin(changes?, input?)
// (runs the built-in step, with some settings changed, → its output), render(text) ({{ }} filled in) and
// port(name) (the output port). The Code node's own code is its `code` setting, edited in the same window.
// Pure data and text (no Node.js APIs): the editor imports this file as well.
import { nodeDef, outputPorts, label as L } from './defs.js';

/** Nodes that can have code: everything but notes. */
export function codeEditable(node) {
  const def = nodeDef(node?.type);
  return Boolean(def && !def.note);
}

/** The Code node keeps its code in a setting; every other node in node.code. */
export const codeField = (node) => (node?.type === 'logic.code' ? 'config' : 'node');

/** The code the node runs now (its own when on, else none). */
export function customCode(node) {
  if (!codeEditable(node) || node.type === 'logic.code' || node.codeOn === false) return '';
  return typeof node.code === 'string' && node.code.trim() ? node.code : '';
}

/** The code shown in the code window: the node's own, the Code node's setting, or the default. */
export function codeOf(node, lang = 'ko') {
  if (node?.type === 'logic.code') return String(node.config?.code ?? '');
  return typeof node?.code === 'string' && node.code.trim() ? node.code : defaultNodeCode(node, lang);
}

const short = (v) => {
  let s;
  try { s = JSON.stringify(v); } catch { s = String(v); }
  if (s === undefined) s = 'undefined';
  s = s.replace(/\n/g, '\\n');
  return s.length > 70 ? `${s.slice(0, 67)}...` : s;
};

/** The code a node starts with: what its built-in step does, written out so it can be changed. */
export function defaultNodeCode(node, lang = 'ko') {
  const def = nodeDef(node?.type);
  const ko = lang === 'ko';
  const ports = node ? outputPorts(node) : ['out'];
  const keys = (def?.fields ?? []).map((f) => f.key);
  const config = node?.config ?? {};
  const settings = keys.length
    ? keys.map((k) => `//   config.${k} = ${short(config[k] ?? (def.fields.find((f) => f.key === k)?.default ?? null))}`).join('\n')
    : ko ? '//   (설정 없음)' : '//   (no settings)';
  const example = keys.find((k) => typeof config[k] === 'string') ?? keys[0];
  const lines = ko ? [
    `// ${node?.name ?? ''} · ${L(def?.label, 'ko') || node?.type} (${node?.type})`,
    '// 이 코드가 켜져 있으면 내장 동작 대신 실행됩니다. return 한 값이 이 단계의 출력입니다.',
    '//',
    '// 쓸 수 있는 것',
    '//   input              앞 단계에서 온 값',
    '//   config             이 노드의 설정 ({{ }} 식은 아직 채우지 않은 그대로)',
    '//   trigger, vars, nodes, item, index, run   실행 중의 값',
    '//   await builtin(바꿀 설정?, 새 입력?)   내장 동작을 실행해 그 출력을 받기',
    '//   render("{{ input.text }}")           {{ }} 식을 채운 값',
    `//   port("${ports[0] ?? 'out'}")${' '.repeat(Math.max(1, 25 - (ports[0] ?? 'out').length))}출력 포트 고르기 (${ports.join(', ') || '-'})`,
    '//   console.log(...)                     실행 기록에 쓰기',
    '//',
    '// 지금 설정',
    settings,
    '',
    example ? `const output = await builtin({ /* 예: ${example}: ${short(config[example] ?? '')} */ });` : 'const output = await builtin();',
    '// 여기서 output 을 고치거나 새 값을 만들어 돌려 주세요.',
    'return output;',
  ] : [
    `// ${node?.name ?? ''} · ${L(def?.label, 'en') || node?.type} (${node?.type})`,
    '// While this code is on, it runs instead of the built-in step. What it returns is the step\'s output.',
    '//',
    '// Available',
    '//   input              the value from the step before',
    '//   config             this node\'s settings ({{ }} expressions not filled in yet)',
    '//   trigger, vars, nodes, item, index, run   the run\'s values',
    '//   await builtin(changes?, newInput?)   runs the built-in step and gives its output',
    '//   render("{{ input.text }}")           a value with {{ }} filled in',
    `//   port("${ports[0] ?? 'out'}")${' '.repeat(Math.max(1, 25 - (ports[0] ?? 'out').length))}chooses the output port (${ports.join(', ') || '-'})`,
    '//   console.log(...)                     writes to the run log',
    '//',
    '// Settings now',
    settings,
    '',
    example ? `const output = await builtin({ /* e.g. ${example}: ${short(config[example] ?? '')} */ });` : 'const output = await builtin();',
    '// Change output here, or build a new value, and return it.',
    'return output;',
  ];
  return lines.join('\n');
}

/** True when the code is only the default (nothing to keep). */
export const isDefaultCode = (node, code, lang) => String(code ?? '').trim() === defaultNodeCode(node, lang).trim()
  || String(code ?? '').trim() === defaultNodeCode(node, lang === 'ko' ? 'en' : 'ko').trim();

/** A syntax check of a function body (async) → null or the message. Uses the Function constructor, so the
 * code is parsed, never run. */
export function codeSyntaxError(code) {
  try {
    // eslint-disable-next-line no-new-func
    new Function(`return (async () => {\n${code ?? ''}\n})`);
    return null;
  } catch (err) {
    return String(err?.message ?? err);
  }
}
