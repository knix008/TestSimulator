// The console: the line being written, what was said before, and earlier commands. ctx.console holds it; nothing of it is in the document.
// What runs a line is in scriptops.js: scripts of the assistant must not get at it.
import { clipboardOf } from './textbufferops.js';
import { bool, choice, given, int, text as words } from './opprops.js';
import { DELETES, TAB, completions, insert, move, remove, selectAll, selectWord, selectedText, settle, sharedStart, wordBefore } from './textbuffer.js';

export const LANGUAGES = { PYTHON: { prompt: '>>> ', more: '... ', note: '#' }, JAVASCRIPT: { prompt: '> ', more: '. ', note: '//' } };
export const consoleOf = (ctx) => (ctx.console ??= { language: 'PYTHON', lines: [], history: [], index: -1, draft: '', buffer: [], body: '', anchor: 0, caret: 0, choices: null });
export const promptOf = (c) => LANGUAGES[c.language][c.buffer.length ? 'more' : 'prompt'];
const MAX_LINES = 1000;
export function say(c, body, type = 'OUTPUT') {
  for (const line of String(body).split('\n')) c.lines.push({ type, text: line });
  if (c.lines.length > MAX_LINES) c.lines.splice(0, c.lines.length - MAX_LINES);
}
export const setLine = (c, body) => { c.body = body; c.anchor = c.caret = body.length; };
export function remember(c, body, once = false) {
  if (!body.trim()) return;
  if (once) c.history = c.history.filter((x) => x !== body);
  if (c.history.at(-1) !== body) c.history.push(body);
  c.index = -1;
}
/** The talk so far as a script that says it again: what came back is in comments. */
export function asScript(c) {
  const { prompt, more, note } = LANGUAGES[c.language];
  return c.lines.filter((l) => l.type !== 'INFO').map(({ type, text }) => (type === 'INPUT' ? (text.startsWith(prompt) ? text.slice(prompt.length) : text.startsWith(more) ? text.slice(more.length) : text) : `${note}${type === 'ERROR' ? '!' : '~'} ${text}`)).join('\n');
}

export function registerConsoleOps(register) {
  const op = (id, en, ko, icon, exec, props = [], more = {}) => register({ id: `console.${id}`, en, ko, icon, undo: false, props, exec: (ctx, p) => { const c = settle(consoleOf(ctx)); return exec(c, p, ctx); }, ...more });
  const changed = (c, fn) => { const was = c.body; fn(); c.index = -1; return was === c.body ? 'CANCELLED' : undefined; };
  op('clear', 'Clear All', '모두 지우기', 'clear', (c, p) => { if (p.scrollback) c.lines = []; if (p.history) { c.history = []; c.index = -1; } if (!p.scrollback && !p.history) return 'CANCELLED'; c.buffer = []; return undefined; }, [bool('scrollback', 'Scrollback', '출력 기록', true), bool('history', 'History', '명령 기록')]);
  op('clear_line', 'Clear Line', '줄 지우기', 'remove', (c) => changed(c, () => setLine(c, '')), [], { key: 'Shift+Enter' });
  op('insert', 'Insert', '넣기', 'add', (c, p) => changed(c, () => insert(c, p.text.replace(/\n/g, ' '))), [words('text', 'Text', '내용')]);
  op('delete', 'Delete', '삭제', 'delete', (c, p) => changed(c, () => remove(c, p.type)), [choice('type', 'Type', '종류', 'NEXT_CHARACTER', DELETES)]);
  op('move', 'Move Cursor', '커서 이동', 'text-cursor', (c, p) => { move(c, p.type, { select: p.select }); }, [choice('type', 'Type', '종류', 'LINE_BEGIN', ['LINE_BEGIN', 'LINE_END', 'PREVIOUS_CHARACTER', 'NEXT_CHARACTER', 'PREVIOUS_WORD', 'NEXT_WORD']), bool('select', 'Select', '선택')]);
  // The whole line goes in or out: there is only one.
  const shift = (c, by) => changed(c, () => { const lead = /^ */.exec(c.body)[0].length; const n = by > 0 ? TAB - (lead % TAB) : -Math.min(lead, (lead % TAB) || TAB); c.body = n > 0 ? ' '.repeat(n) + c.body : c.body.slice(-n); c.anchor = Math.max(0, c.anchor + n); c.caret = Math.max(0, c.caret + n); });
  op('indent', 'Indent', '들여쓰기', 'right', (c) => shift(c, 1));
  op('unindent', 'Unindent', '내어쓰기', 'left', (c) => shift(c, -1));
  op('select_all', 'Select All', '모두 선택', 'select-all', (c) => { selectAll(c); c.all = true; });
  op('select_word', 'Select Word', '단어 선택', 'text', (c) => { selectWord(c); });
  op('copy', 'Copy to Clipboard', '클립보드로 복사', 'copy', (c, p, ctx) => {
    const picked = c.picked || (c.all ? [...c.lines.map((l) => l.text), promptOf(c) + c.body].join('\n') : selectedText(c));
    if (!picked) return 'CANCELLED';
    clipboardOf(ctx).write(picked);
    if (p.delete) insert(c, '');
    return undefined;
  }, [bool('delete', 'Delete Selection', '선택 지우기')]);
  op('copy_as_script', 'Copy to Clipboard (as Script)', '스크립트로 복사', 'ed-text', (c, p, ctx) => { if (!c.lines.length) return 'CANCELLED'; clipboardOf(ctx).write(asScript(c)); return undefined; });
  op('paste', 'Paste from Clipboard', '클립보드에서 붙여넣기', 'paste', (c, p, ctx) => {
    const put = (s) => {
      if (!s) return;
      // Whole lines of a paste run one after another; the last stays to be written on.
      const lines = s.replace(/\r/g, '').split('\n');
      insert(c, lines[0]);
      for (const line of lines.slice(1)) { if (!ctx.runConsoleLine) { insert(c, ` ${line}`); continue; } ctx.runConsoleLine(); insert(c, line); }
      ctx.notify?.({ id: 'console.paste' });
    };
    const got = p.selection ? selectedText(c) : clipboardOf(ctx).read();
    if (typeof got?.then === 'function') got.then(put); else put(got);
  }, [given('selection', false)]);
  op('history_append', 'History Append', '명령 기록에 넣기', 'history', (c, p) => { remember(c, p.text, p.remove_duplicates); }, [words('text', 'Text', '내용'), int('current_character', 'Cursor', '커서 위치', 0, 0), bool('remove_duplicates', 'Remove Duplicates', '중복 제거')]);
  op('history_cycle', 'History Cycle', '명령 기록 넘기기', 'history', (c, p) => {
    // -1 is the line being written; 0 is the newest command.
    const to = c.index + (p.reverse ? 1 : -1);
    if (to < -1 || to >= c.history.length) return 'CANCELLED';
    if (c.index === -1) c.draft = c.body;
    setLine(c, to < 0 ? c.draft : c.history[c.history.length - 1 - to]);
    c.index = to;
    return undefined;
  }, [bool('reverse', 'Reverse', '반대로')]);
  op('scrollback_append', 'Scrollback Append', '출력에 넣기', 'add', (c, p) => { say(c, p.text, p.type); }, [words('text', 'Text', '내용'), choice('type', 'Type', '종류', 'OUTPUT', ['OUTPUT', 'INPUT', 'INFO', 'ERROR'])]);
  op('language', 'Console Language', '콘솔 언어', 'ed-console', (c, p) => {
    const name = String(p.language).toUpperCase();
    if (!LANGUAGES[name]) return 'CANCELLED';
    c.language = name; c.buffer = []; c.choices = null;
    return undefined;
  }, [words('language', 'Language', '언어', 'python')]);
  const complete = (c, ctx) => {
    const { start, word } = wordBefore(c.body, c.caret);
    const { list } = completions(c.body, c.caret, c.language === 'PYTHON' ? 'py' : 'js', (path) => ctx.completeName?.(path, c.language) ?? null);
    const stem = sharedStart(list);
    if (!list.length) return 'CANCELLED';
    if (stem.length > word.length || list.length === 1) { c.anchor = start; insert(c, stem); }
    // What is left to choose from is said, as a list.
    if (list.length > 1) { say(c, promptOf(c) + c.body, 'INPUT'); say(c, list.join('  '), 'INFO'); }
    return undefined;
  };
  op('autocomplete', 'Console Autocomplete', '콘솔 자동 완성', 'sync', (c, p, ctx) => complete(c, ctx));
  op('indent_or_autocomplete', 'Indent or Autocomplete', '들여쓰기 또는 자동 완성', 'right', (c, p, ctx) => (c.body.slice(0, c.caret).trim() ? complete(c, ctx) : shift(c, 1)));
}
