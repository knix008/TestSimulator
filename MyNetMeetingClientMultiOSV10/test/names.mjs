// A small static check of the frontend's modules (no linter is installed): every imported name is used,
// every name imported from a module is exported by it, and every plain call `name(` is of a name the
// module defines, imports, or a known global. Strings, template text and comments are blanked first.
// Prints one JSON line per module checked (the xtask runner reads them).
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = resolve(dirname(fileURLToPath(import.meta.url)), '../src');
const GLOBALS = new Set(('Array Boolean Date Error RangeError JSON Map Math Number Object Promise Set String Symbol URL WeakMap RegExp Uint8Array Float32Array Int16Array Int32Array ArrayBuffer VideoEncoder VideoDecoder VideoFrame EncodedVideoChunk DataView Blob File FileReader '
  + 'MediaStream MediaRecorder AudioContext AudioWorkletNode DOMRect Image Intl TextEncoder TextDecoder structuredClone requestAnimationFrame cancelAnimationFrame setTimeout clearTimeout setInterval clearInterval '
  + 'queueMicrotask fetch addEventListener removeEventListener encodeURIComponent decodeURIComponent parseInt parseFloat isNaN isFinite getComputedStyle alert confirm atob btoa '
  + 'XMLHttpRequest WebSocket RTCPeerConnection RTCSessionDescription ResizeObserver IntersectionObserver MutationObserver OffscreenCanvas CustomEvent Event KeyboardEvent PointerEvent '
  + 'MessageChannel BroadcastChannel crypto import super if for while switch catch function return typeof await new delete void in of with escape unescape Function BigInt '
  + 'async constructor get set URLSearchParams Audio createImageBitmap CSSStyleSheet DOMParser').split(' '));

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.js') ? [p] : [];
  });
}

/** The code with comments, strings and the text parts of templates blanked (the ${…} parts kept). */
function code(text) {
  let out = '';
  let i = 0;
  const stack = [];
  while (i < text.length) {
    const c = text[i];
    const n = text[i + 1];
    if (stack.at(-1) === '`') {
      if (c === '\\') { out += '  '; i += 2; continue; }
      if (c === '`') { stack.pop(); out += '`'; i += 1; continue; }
      if (c === '$' && n === '{') { stack.push('{'); out += '${'; i += 2; continue; }
      out += c === '\n' ? '\n' : ' ';
      i += 1;
      continue;
    }
    if (c === '/' && n === '/') { while (i < text.length && text[i] !== '\n') { out += ' '; i += 1; } continue; }
    if (c === '/' && n === '*') { const end = text.indexOf('*/', i + 2); const stop = end < 0 ? text.length : end + 2; out += text.slice(i, stop).replace(/[^\n]/g, ' '); i = stop; continue; }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < text.length && text[j] !== c && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1;
      out += `${c}${' '.repeat(Math.max(0, j - i - 1))}${c}`;
      i = j + 1;
      continue;
    }
    if (c === '/' && (/[=(,:;!&|?{}[\n]\s*$/.test(out.slice(-20)) || /=>\s*$/.test(out.slice(-20))) && n !== '/' && n !== '*') {
      // A regular expression literal.
      let j = i + 1;
      let cls = false;
      while (j < text.length && text[j] !== '\n') {
        if (text[j] === '\\') { j += 2; continue; }
        if (text[j] === '[') cls = true; else if (text[j] === ']') cls = false; else if (text[j] === '/' && !cls) break;
        j += 1;
      }
      out += `/${' '.repeat(Math.max(0, j - i - 1))}/`;
      i = j + 1;
      continue;
    }
    if (c === '`') { stack.push('`'); out += '`'; i += 1; continue; }
    if (c === '{') stack.push('{');
    if (c === '}') { if (stack.at(-1) === '{') stack.pop(); }
    out += c;
    i += 1;
  }
  return out;
}

const all = files(src);
const exportsOf = new Map();
for (const f of all) {
  const text = code(readFileSync(f, 'utf8'));
  const names = new Set();
  for (const m of text.matchAll(/export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
  for (const m of text.matchAll(/export\s*\{([^}]*)\}/g)) for (const part of m[1].split(',')) { const name = part.trim().split(/\s+as\s+/).pop(); if (name) names.add(name); }
  exportsOf.set(f, names);
}

let failed = 0;
for (const f of all) {
  const started = Date.now();
  const raw = readFileSync(f, 'utf8');
  const text = code(raw);
  const problems = [];
  const defined = new Set();
  const imported = [];
  for (const m of raw.matchAll(/import\s+([\s\S]*?)\s+from\s+'([^']+)'/g)) {
    const what = m[1];
    const target = resolve(dirname(f), m[2]);
    const star = what.match(/\*\s+as\s+(\w+)/);
    if (star) { defined.add(star[1]); imported.push(star[1]); continue; }
    const def = what.match(/^([A-Za-z_$][\w$]*)/);
    if (def) { defined.add(def[1]); imported.push(def[1]); }
    const braces = what.match(/\{([\s\S]*)\}/);
    for (const part of braces ? braces[1].split(',') : []) {
      const [name, alias] = part.trim().split(/\s+as\s+/);
      if (!name) continue;
      defined.add(alias ?? name);
      imported.push(alias ?? name);
      if (exportsOf.has(target) && !exportsOf.get(target).has(name)) problems.push(`'${name}' is not exported by ${m[2]}`);
    }
  }
  for (const m of text.matchAll(/(?:function\*?|class)\s+([A-Za-z_$][\w$]*)/g)) defined.add(m[1]);
  for (const m of text.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)/g)) defined.add(m[1]);
  for (const m of text.matchAll(/(?:const|let|var)\s+[{[]([^=]*)[}\]]\s*=/g)) for (const n of m[1].matchAll(/([A-Za-z_$][\w$]*)\s*(?:[,}\]=]|$)/g)) defined.add(n[1]);
  // Parameters: (a, b) =>, function f(a, { b }), catch (e), and the short `x =>`.
  for (const m of text.matchAll(/\(([^()]*)\)\s*(?:=>|\{)/g)) for (const n of m[1].matchAll(/([A-Za-z_$][\w$]*)/g)) defined.add(n[1]);
  for (const m of text.matchAll(/([A-Za-z_$][\w$]*)\s*=>/g)) defined.add(m[1]);
  const body = text.replace(/import\s+[\s\S]*?\s+from\s+'[^']*';?/g, '');
  for (const name of imported) {
    const uses = body.match(new RegExp(`(?<![\\w$])(?<!(?<!\\.)\\.)${name.replace(/\$/g, '\\$')}(?![\\w$])`, 'g'))?.length ?? 0;
    const reexported = new RegExp(`export\\s*\\{[^}]*\\b${name}\\b`).test(body);
    if (!uses && !reexported) problems.push(`'${name}' is imported and never used`);
  }
  const reported = new Set();
  for (const m of body.matchAll(/(?<![\w$#?])(?<!(?<!\.)\.)([A-Za-z_$][\w$]*)\s*\(/g)) {
    const name = m[1];
    const before = body.slice(Math.max(0, m.index - 12), m.index);
    if (/(?:function\*?|async|get|set|static)\s*$/.test(before)) continue;
    // A method in a class or an object literal: `name(…) {` at the start of a line.
    const lineStart = body.lastIndexOf('\n', m.index) + 1;
    if (/^\s*(?:async\s+|static\s+|get\s+|set\s+)?$/.test(body.slice(lineStart, m.index))) {
      const close = body.indexOf(')', m.index);
      if (/^\)\s*\{/.test(body.slice(close, close + 4))) continue;
    }
    if (defined.has(name) || GLOBALS.has(name) || reported.has(name)) continue;
    reported.add(name);
    problems.push(`'${name}(' is called and never defined or imported`);
  }
  const name = relative(src, f).replace(/\\/g, '/');
  if (problems.length) failed += 1;
  console.log("@@" + JSON.stringify({ name: `names in ${name}`, ok: !problems.length, ms: Date.now() - started, error: problems.join('; ') }));
}
process.exitCode = failed ? 1 : 0;
