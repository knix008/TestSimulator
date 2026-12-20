// Operators of the Text editor, on the texts of the document. A text: { id, name, body, anchor?, caret?, indentation? ('SPACES' | 'TABS'), path?, disk? }: `path` is the file it was read
// from, `disk` what that file held then. How the editor shows and searches is no part of the document: ctx.textView.
import { addObject, newId } from './doc.js';
import { allGraphs, nodeSockets } from './nodes.js';
import { bool, choice, freeName, given, int, text as words } from './opprops.js';
import { DELETES, MOVES, TAB, commentMark, comment, completions, convertWhitespace, duplicateLine, findNext, indent, insert, jump, languageOf, lineBreak, move, moveLines, offsetOf, placeOf, remove, replaceAll, replaceNext, selectAll, selectLine, selectWord, selectedText, settle, sharedStart, unindent, wordBefore } from './textbuffer.js';
import { dressReroutes } from './treeedit.js';

export const TEXT_VIEW = { lineNumbers: true, wordWrap: false, syntax: true, lineHighlight: true, margin: false, marginColumn: 80, fontSize: 12, tabWidth: TAB, overwrite: false, find: '', replace: '', matchCase: false, wrap: true, all: false, finding: false, top: 0 };
/** How the Text editor is set. The program keeps it with its own settings. */
export const textView = (ctx) => { ctx.textView ??= { ...TEXT_VIEW }; for (const k of Object.keys(TEXT_VIEW)) ctx.textView[k] ??= TEXT_VIEW[k]; return ctx.textView; };
/** The text being worked on: the one last opened, or the first. */
export const activeText = (doc) => doc.texts?.find((x) => x.id === doc.activeText) ?? doc.texts?.[0] ?? null;
export const textNamed = (doc, name) => doc.texts.find((x) => x.id === name || x.name === name || x.path === name) ?? null;

/** What cut and copy put where paste finds it. The program puts the system's own in its place. */
export const clipboardOf = (ctx) => (ctx.clipboard ??= { text: '', write(s) { this.text = s; }, read() { return this.text; } });

/** The text as the pure functions want it: they change its body and both ends of the selection. */
function ready(ctx, t = activeText(ctx.doc)) {
  t.anchor ??= 0; t.caret ??= 0;
  Object.defineProperty(t, 'tabs', { value: t.indentation === 'TABS', configurable: true, enumerable: false, writable: true });
  return settle(t);
}
export function newText(doc, { name = 'Text', body = '', path = '' } = {}) {
  const t = { id: newId('txt'), name: freeName(doc.texts.map((x) => x.name), name || 'Text'), body, anchor: 0, caret: 0, ...(path ? { path, disk: body } : {}) };
  doc.texts.push(t);
  doc.activeText = t.id;
  return t;
}
/** Every tree of the document with nodes in it, groups as well. */
function* graphsIn(doc) {
  const seen = new Set();
  const inside = function* (g) { if (!g?.nodes || seen.has(g)) return; seen.add(g); yield g; for (const n of g.nodes) if (n.group?.graph) yield* inside(n.group.graph); };
  for (const g of [...allGraphs(doc), ...(doc.nodeGroups ?? []).map((x) => x.graph)]) yield* inside(g);
}
/** Script nodes that read a text take what it says now. */
export function updateShaders(doc, t) {
  let count = 0;
  for (const graph of graphsIn(doc)) for (const n of graph.nodes) {
    if (n.type !== 'SCRIPT_OSL' || n.values.text !== t.id) continue;
    n.values.source = t.body;
    const { inputs, outputs } = nodeSockets(n);
    const [ins, outs] = [inputs, outputs].map((list) => new Set(list.map((x) => x.name)));
    graph.links = graph.links.filter((l) => !(l.to === n.id && !ins.has(l.in)) && !(l.from === n.id && !outs.has(l.out)));
    for (const k of Object.keys(n.values)) if (!ins.has(k) && !['source', 'text'].includes(k)) delete n.values[k];
    dressReroutes(graph);
    count++;
  }
  return count;
}
/** `File "name.py", line 12` in a text, or name.py:12:3: where it points. */
export function placeNamed(line) {
  const a = /File "([^"]+)", line (\d+)/.exec(line) ?? /([\w./\\:-]+\.\w+)[:(](\d+)(?:[:,](\d+))?/.exec(line);
  return a ? { filepath: a[1], line: Number(a[2]), column: Number(a[3] ?? 0) } : null;
}

export function registerTextOps(register) {
  const has = (ctx) => Boolean(activeText(ctx.doc));
  const op = (id, en, ko, icon, exec, props = [], more = {}) => register({ id: `text.${id}`, en, ko, icon, poll: has, props, exec: (ctx, p) => exec(ctx, p, has(ctx) ? ready(ctx) : null), ...more });
  const still = { undo: false };
  /** A change of the text: one that changes nothing is no step. */
  const edit = (fn) => (ctx, p, t) => { const was = t.body; fn(t, p, ctx); return was === t.body ? 'CANCELLED' : undefined; };
  const view = (id, en, ko, icon, exec, props = [], more = {}) => op(id, en, ko, icon, (ctx, p, t) => exec(textView(ctx), t, p, ctx), props, { ...still, ...more });

  op('new', 'New Text', '새 텍스트', 'new', (ctx, p) => { newText(ctx.doc, { name: p.name, body: p.body }); }, [given('name', 'Text'), given('body', '')], { poll: () => true });
  op('unlink', 'Delete Text', '텍스트 삭제', 'delete', ({ doc }, p, t) => {
    const i = doc.texts.indexOf(t);
    doc.texts.splice(i, 1);
    doc.activeText = doc.texts[Math.min(i, doc.texts.length - 1)]?.id ?? null;
    for (const g of graphsIn(doc)) for (const n of g.nodes) if (n.type === 'SCRIPT_OSL' && n.values.text === t.id) n.values.text = '';
  });
  op('make_internal', 'Make Internal', '내부 텍스트로', 'pack', (ctx, p, t) => { delete t.path; delete t.disk; }, [], { poll: (ctx) => Boolean(activeText(ctx.doc)?.path) });

  // ─────────────── writing
  op('insert', 'Insert', '넣기', 'add', edit((t, p, ctx) => insert(t, p.text, textView(ctx).overwrite)), [words('text', 'Text', '내용')]);
  op('line_break', 'Line Break', '줄 바꿈', 'line-break', edit((t) => lineBreak(t)), [], { key: 'Enter' });
  op('delete', 'Delete', '삭제', 'delete', edit((t, p) => remove(t, p.type)), [choice('type', 'Type', '종류', 'NEXT_CHARACTER', DELETES)]);
  op('indent', 'Indent', '들여쓰기', 'right', edit((t) => indent(t)), [], { key: 'Tab' });
  op('unindent', 'Unindent', '내어쓰기', 'left', edit((t) => unindent(t)), [], { key: 'Shift+Tab' });
  op('comment_toggle', 'Toggle Comments', '주석 전환', 'ed-text', edit((t, p) => comment(t, p.type, commentMark(t.name))), [choice('type', 'Type', '종류', 'TOGGLE', ['TOGGLE', 'COMMENT', 'UNCOMMENT'])], { key: 'Ctrl+/' });
  op('move_lines', 'Move Lines', '줄 옮기기', 'down', edit((t, p) => moveLines(t, p.direction)), [choice('direction', 'Direction', '방향', 'DOWN', ['UP', 'DOWN'])]);
  op('duplicate_line', 'Duplicate Line', '줄 복제', 'duplicate', edit((t) => duplicateLine(t)), [], { key: 'Ctrl+D' });
  op('convert_whitespace', 'Convert Whitespace', '공백 변환', 'convert', edit((t, p) => convertWhitespace(t, p.type)), [choice('type', 'Type', '종류', 'SPACES', ['SPACES', 'TABS'])]);
  op('copy', 'Copy', '복사', 'copy', (ctx, p, t) => { if (!selectedText(t)) return 'CANCELLED'; clipboardOf(ctx).write(selectedText(t)); return undefined; }, [], { ...still, key: 'Ctrl+C' });
  op('cut', 'Cut', '잘라내기', 'cut', (ctx, p, t) => { if (!selectedText(t)) return 'CANCELLED'; clipboardOf(ctx).write(selectedText(t)); insert(t, ''); return undefined; }, [], { key: 'Ctrl+X' });
  op('paste', 'Paste', '붙여넣기', 'paste', (ctx, p, t) => {
    // The system's clipboard answers later: the paste is a step of its own then.
    const got = p.selection ? selectedText(t) : clipboardOf(ctx).read();
    if (typeof got?.then === 'function') { got.then((s) => { const now = activeText(ctx.doc); if (s && now) { insert(ready(ctx, now), s); ctx.history?.push(ctx.doc, 'Paste'); ctx.notify?.({ id: 'text.paste' }); } }); return 'CANCELLED'; }
    if (!got) return 'CANCELLED';
    if (p.selection) jump0(t);
    insert(t, got);
    return undefined;
  }, [given('selection', false)], { key: 'Ctrl+V' });
  const names = (ctx) => (path) => ctx.completeName?.(path) ?? null;
  /** Finishes the word at the cursor as far as all that fit agree. What is left to choose from stays in ctx.textView.choices. */
  const complete = (ctx, t) => {
    const { start, word } = wordBefore(t.body, t.caret);
    const { list } = completions(t.body, t.caret, languageOf(t.name), names(ctx));
    const stem = sharedStart(list);
    textView(ctx).choices = list.length > 1 ? list : null;
    if (!list.length || (stem.length <= word.length && list.length > 1) || stem === word) return list.length > 1 ? undefined : 'CANCELLED';
    t.anchor = start; insert(t, stem);
    return undefined;
  };
  op('autocomplete', 'Text Auto Complete', '자동 완성', 'sync', (ctx, p, t) => complete(ctx, t), [], { key: 'Ctrl+Space' });
  op('indent_or_autocomplete', 'Indent or Autocomplete', '들여쓰기 또는 자동 완성', 'right', (ctx, p, t) => (t.anchor === t.caret && /[\w.]$/.test(t.body.slice(0, t.caret)) ? complete(ctx, t) : edit((x) => indent(x))(ctx, p, t)));

  // ─────────────── the cursor
  op('move', 'Move Cursor', '커서 이동', 'text-cursor', (ctx, p, t) => { move(t, p.type, { page: ctx.textPage ?? 20 }); }, [choice('type', 'Type', '종류', 'LINE_BEGIN', MOVES)], still);
  op('move_select', 'Move Select', '커서 이동하며 선택', 'text-cursor', (ctx, p, t) => { move(t, p.type, { select: true, page: ctx.textPage ?? 20 }); }, [choice('type', 'Type', '종류', 'LINE_BEGIN', MOVES)], still);
  op('select_all', 'Select All', '모두 선택', 'select-all', (ctx, p, t) => { selectAll(t); }, [], { ...still, key: 'Ctrl+A' });
  op('select_line', 'Select Line', '줄 선택', 'select-row', (ctx, p, t) => { selectLine(t); }, [], { ...still, key: 'Shift+Ctrl+A' });
  op('select_word', 'Select Word', '단어 선택', 'text', (ctx, p, t) => { selectWord(t); }, [], still);
  op('cursor_set', 'Set Cursor', '커서 놓기', 'tool-cursor', (ctx, p, t) => { const at = ctx.textPlaceAt?.(p.x, p.y) ?? offsetOf(t.body, p.y, p.x); t.anchor = at; t.caret = at; }, [given('x', 0), given('y', 0)], still);
  op('jump', 'Jump...', '줄로 이동...', 'enter', (ctx, p, t) => { jump(t, p.line); }, [int('line', 'Line', '줄', 1, 1, 1e6)], { ...still, key: 'Ctrl+J' });
  let typed = { n: 0, at: 0 };
  op('line_number', 'Line Number', '숫자로 줄 이동', 'levels', (ctx, p, t) => {
    if (!/^\d$/.test(String(p.digit))) return 'CANCELLED';
    const now = p.time || Date.now();
    typed = { n: now - typed.at < 1000 ? typed.n * 10 + Number(p.digit) : Number(p.digit), at: now };
    jump(t, typed.n);
    return undefined;
  }, [given('digit', ''), given('time', 0)], still);
  op('jump_to_file_at_point', 'Jump to File at Point', '가리키는 파일로 이동', 'link', (ctx, p, t) => {
    const [line] = placeOf(t.body, t.caret);
    const at = p.filepath ? p : placeNamed(t.body.split('\n')[line]);
    if (!at) return 'CANCELLED';
    const name = at.filepath.split(/[\\/]/).pop();
    const to = textNamed(ctx.doc, at.filepath) ?? textNamed(ctx.doc, name);
    if (!to) return ctx.openTextPath?.(at) ? undefined : 'CANCELLED';
    ctx.doc.activeText = to.id;
    ready(ctx, to);
    to.anchor = offsetOf(to.body, Math.max(0, (at.line || 1) - 1), Math.max(0, (at.column || 1) - 1)); to.caret = to.anchor;
    return undefined;
  }, [given('filepath', ''), given('line', 0), given('column', 0)], still);

  // ─────────────── finding
  view('start_find', 'Find', '찾기', 'search', (v, t) => { const s = selectedText(t); if (s && !s.includes('\n')) v.find = s; v.finding = true; }, [], { key: 'Ctrl+F' });
  const look = (v, ctx, t) => {
    if (!v.find) return false;
    if (findNext(t, v.find, { ...v, wrap: v.wrap && !v.all })) return true;
    if (!v.all) return false;
    // On in the next text, round to this one again.
    const { texts } = ctx.doc;
    const from = texts.indexOf(t);
    for (let i = 1; i <= texts.length; i++) {
      const next = ready(ctx, texts[(from + i) % texts.length]);
      const was = [next.anchor, next.caret];
      next.anchor = next.caret = 0;
      if (findNext(next, v.find, { ...v, wrap: false })) { ctx.doc.activeText = next.id; return true; }
      [next.anchor, next.caret] = was;
    }
    return false;
  };
  const found = (ok) => (ok ? undefined : 'CANCELLED');
  view('find', 'Find Next', '다음 찾기', 'next', (v, t, p, ctx) => found(look(v, ctx, t)), [], { key: 'Ctrl+G' });
  view('find_set_selected', 'Find & Set Selection', '선택한 글 찾기', 'search', (v, t, p, ctx) => { const s = selectedText(t); if (s) v.find = s; v.finding = true; return found(look(v, ctx, t)); });
  view('replace_set_selected', 'Replace & Set Selection', '선택한 글을 바꿀 글로', 'sync', (v, t) => { const s = selectedText(t); if (!s) return 'CANCELLED'; v.replace = s; v.finding = true; return undefined; });
  op('replace', 'Replace', '바꾸기', 'convert', (ctx, p, t) => {
    const v = textView(ctx);
    if (!v.find) return 'CANCELLED';
    if (p.all) { let n = 0; for (const x of v.all ? ctx.doc.texts : [t]) n += replaceAll(ready(ctx, x), v.find, v.replace, v); ctx.status?.(`${n}`); v.replaced = n; return found(n); }
    if (selectedText(t) && sameText(selectedText(t), v.find, v)) replaceNext(t, v.find, v.replace, v); else if (!look(v, ctx, t)) return 'CANCELLED';
    return undefined;
  }, [bool('all', 'All', '모두')], { key: 'Ctrl+H' });

  // ─────────────── the editor
  view('overwrite_toggle', 'Toggle Overwrite', '덮어쓰기 전환', 'pencil', (v) => { v.overwrite = !v.overwrite; }, [], { key: 'Insert' });
  view('scroll', 'Scroll', '스크롤', 'down', (v, t, p) => { v.top = Math.max(0, Math.min(t.body.split('\n').length - 1, v.top + p.lines)); v.scrolled = (v.scrolled ?? 0) + 1; }, [int('lines', 'Lines', '줄 수', 1)]);

  // ─────────────── into the scene
  op('to_3d_object', 'To 3D Object', '3D 텍스트로', 'text', ({ doc }, p, t) => {
    const made = (p.split_lines ? t.body.split('\n').map((body, i) => [body, i]) : [[t.body, 0]]).map(([body, i]) => {
      const o = addObject(doc, { type: 'TEXT', name: 'Text', data: { body, size: 1, extrude: 0, align: 'LEFT' } });
      o.location = [doc.cursor[0], doc.cursor[1] - i, doc.cursor[2]];
      return o;
    });
    doc.mode = 'OBJECT';
    doc.selected = made.map((o) => o.id); doc.activeId = made.at(-1).id;
  }, [bool('split_lines', 'Split Lines', '줄마다 나누기')]);
  op('update_shader', 'Shader Update', '셰이더 갱신', 'refresh', ({ doc }, p, t) => (updateShaders(doc, t) ? undefined : 'CANCELLED'));
}
const jump0 = (t) => { t.anchor = t.caret; };
const sameText = (a, b, { matchCase }) => (matchCase ? a === b : a.toLowerCase() === b.toLowerCase());
