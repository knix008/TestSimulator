// Writing in a text strip: where the caret is, what is marked, and the operators for it. Like a clipboard this belongs to the program, not to the document.
import { editText, layoutText } from './striptext.js';
import { stripAtFrame } from './stripcomp.js';
import { innerFrame, openSequence } from './stripops.js';

let writing = null; // { id, at, from, home: the caret before everything was marked }
let copied = '';

/** The strip being written in, or null. */
export const textStrip = (doc) => { const s = writing && openSequence(doc).strips.find((x) => x.id === writing.id && x.type === 'TEXT'); if (writing && !s) writing = null; return s || null; };
/** The caret and the other end of what is marked: { id, at, from }, or null. */
export const textCaret = () => writing;
export function beginText(s) { if (!s || s.type !== 'TEXT' || s.v !== 2 || s.plain) return false; const end = [...(s.text ?? '')].length; writing = { id: s.id, at: end, from: end }; return true; }
export const endText = () => { writing = null; };
export const placeCaret = (at, select = false) => { if (writing) { writing.at = at; delete writing.home; if (!select) writing.from = at; } };
export const textLayout = (doc, s) => { const r = doc.render; const [w, h] = [r.width, r.height].map((x) => Math.max(16, Math.round((x * (r.percent ?? 100)) / 100))); return layoutText(stripAtFrame(s, innerFrame(doc)), w, h, 1); };
export const markedText = (doc) => { const s = textStrip(doc); return s ? [...(s.text ?? '')].slice(Math.min(writing.at, writing.from), Math.max(writing.at, writing.from)).join('') : ''; };
/** One step of writing: { insert }, { erase }, { move, select } or { all }, as editText takes them. Says whether anything changed: 'TEXT', 'CARET' or null. */
export function textStep(doc, what) {
  const s = textStrip(doc);
  if (!s) return null;
  const was = { text: s.text ?? '', ...writing };
  const r = editText(was.text, writing, what, textLayout(doc, s));
  Object.assign(writing, { at: r.at, from: r.from, home: r.home });
  s.text = r.text;
  return r.text !== was.text ? 'TEXT' : r.at !== was.at || r.from !== was.from ? 'CARET' : null;
}

const MOVES = { LINE_BEGIN: 'home', LINE_END: 'end', TEXT_BEGIN: 'start', TEXT_END: 'finish', PREVIOUS_CHARACTER: 'left', NEXT_CHARACTER: 'right', PREVIOUS_WORD: 'word-left', NEXT_WORD: 'word-right', PREVIOUS_LINE: 'up', NEXT_LINE: 'down' };

export function registerStripTyping({ op, actOf, bool, choice }) {
  const on = (ctx) => Boolean(textStrip(ctx.doc));
  const quiet = { undo: false };
  const step = (ctx, what) => (textStep(ctx.doc, what) ? undefined : 'CANCELLED');
  const keep = (text) => { copied = text; globalThis.navigator?.clipboard?.writeText?.(text).catch(() => {}); };
  const marked = bool('select_text', 'Select Text', '글자 선택');
  op('text_edit_mode_toggle', 'Write in the Preview', '화면에서 쓰기', 'rename', (ctx) => on(ctx) || actOf(ctx)?.type === 'TEXT', (ctx) => {
    if (on(ctx)) { endText(); return; }
    if (!beginText(actOf(ctx))) throw new Error('Press Use Text Styles in the panel first');
  }, [], quiet);
  op('text_insert', 'Insert Text', '글자 넣기', 'text', on, (ctx, p) => (p.string ? step(ctx, { insert: p.string }) : 'CANCELLED'), [{ name: 'string', en: 'Text', ko: '내용', type: 'string', def: '' }]);
  op('text_line_break', 'Insert Line Break', '줄 바꾸기', 'text', on, (ctx) => step(ctx, { insert: '\n' }));
  op('text_delete', 'Delete Text', '글자 지우기', 'delete', on, (ctx, p) => step(ctx, { erase: p.type.startsWith('NEXT') ? 'right' : 'left' }), [choice('type', 'Type', '종류', 'NEXT_OR_SELECTION', ['NEXT_OR_SELECTION', 'PREVIOUS_OR_SELECTION'])]);
  op('text_cursor_move', 'Move Text Cursor', '글자 커서 옮기기', 'text', on, (ctx, p) => step(ctx, { move: MOVES[p.type], select: p.select_text }), [choice('type', 'Type', '종류', 'LINE_BEGIN', Object.keys(MOVES)), marked], quiet);
  op('text_cursor_set', 'Set Text Cursor', '글자 커서 놓기', 'text', on, (ctx, p) => { placeCaret(Math.max(0, Math.min([...(textStrip(ctx.doc).text ?? '')].length, p.position)), p.select_text); }, [{ name: 'position', en: 'Position', ko: '위치', type: 'int', def: 0, min: 0, max: 1e6, step: 1 }, marked], quiet);
  op('text_select_all', 'Select All Text', '글자 모두 선택', 'tool-select', on, (ctx) => { textStep(ctx.doc, { all: true }); }, [], quiet);
  op('text_deselect_all', 'Deselect Text', '글자 선택 해제', 'tool-select', on, () => { if (writing.at === writing.from) return 'CANCELLED'; writing.at = writing.from = writing.home ?? writing.at; delete writing.home; return undefined; }, [], quiet);
  op('text_edit_copy', 'Copy Text', '글자 복사', 'copy', on, (ctx) => { const text = markedText(ctx.doc); if (!text) return 'CANCELLED'; keep(text); return undefined; }, [], quiet);
  op('text_edit_cut', 'Cut Text', '글자 잘라내기', 'cut', on, (ctx) => { const text = markedText(ctx.doc); if (!text) return 'CANCELLED'; keep(text); return step(ctx, { insert: '' }); });
  op('text_edit_paste', 'Paste Text', '글자 붙여넣기', 'paste', on, (ctx) => (copied ? step(ctx, { insert: copied }) : 'CANCELLED'));
}
