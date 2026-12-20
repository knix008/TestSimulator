// The operators for typing in a text object (textedit.js does the work).
import * as T from './textedit.js';
import * as Text3D from './text3d.js';
import { activeObject } from './doc.js';

const TEXT = { select: ['Select some text first', '먼저 글자를 선택하세요'], file: ['The text of the file was not given', '파일의 글이 전달되지 않았습니다'], code: ['This is not the number of a character', '글자 번호가 아닙니다'] };
/** Where each character of a text stands, or null while nothing can say. */
export function layoutOf(data) { try { const l = Text3D.layoutText?.(data); return l?.chars?.length === Array.from(data.body ?? '').length + 1 ? l : null; } catch { return null; } }

/** How far apart the lines of a text are, as a part of its letters' size. */
function lineStep(data) { try { const { chars } = Text3D.layoutText({ ...data, body: 'M\nM', chars: undefined, boxes: undefined, box: undefined, ...(data.chars || data.boxes ? { characterSpacing: data.characterSpacing ?? 1 } : {}) }); return (chars[0].y - chars[2].y) / (data.size ?? 1); } catch { return 0; } }
/** Letters with looks of their own and text boxes bring the full layout in, whose lines are closer: they keep the distance they had. */
function keepingLines(data, work) {
  if (data.lineHeight != null || data.metrics) return work(); const before = lineStep(data); const result = work(); const after = lineStep(data);
  if (before > 0 && Math.abs(after - before) > 1e-6) data.lineHeight = before; return result;
}

export function registerTextOps(register, { int, bool, choice }) {
  const string = (name, en, ko, def = '') => ({ name, en, ko, type: 'string', def }); const hide = (p) => ({ ...p, hidden: true });
  const fail = (ctx, code) => { const [en, ko] = TEXT[code]; ctx.problem = { code, en, ko }; throw new Error(en); };
  const dataOf = (ctx) => activeObject(ctx.doc)?.data; const isText = (ctx) => activeObject(ctx.doc)?.type === 'TEXT'; const editing = (ctx) => isText(ctx) && ctx.doc.mode === 'EDIT';
  const op = ({ fn, select, poll = editing, ...spec }) => register({ category: select ? 'select' : 'text', ...(select ? { undo: false } : {}), ...spec, poll, exec: (ctx, p) => { ctx.problem = null; return keepingLines(dataOf(ctx), () => fn(dataOf(ctx), p, ctx)) === false ? 'CANCELLED' : undefined; } });
  const picked = (d) => T.selection(T.readText(d));
  const moves = choice('type', 'Type', '어디로', 'LINE_BEGIN', T.MOVES); const style = choice('style', 'Style', '스타일', 'BOLD', Object.keys(T.STYLES)); const kase = choice('case', 'Case', '대소문자', 'LOWER', ['LOWER', 'UPPER']);

  op({ id: 'font.move', en: 'Move Cursor', ko: '커서 옮기기', icon: 'text-cursor', select: true, props: [moves], fn: (d, p) => T.moveCaret(d, p.type, { layout: layoutOf(d) }) });
  op({ id: 'font.move_select', en: 'Move Select', ko: '선택하며 커서 옮기기', icon: 'text-cursor', select: true, props: [moves], fn: (d, p) => T.moveCaret(d, p.type, { select: true, layout: layoutOf(d) }) });
  op({ id: 'font.select_all', en: 'Select All', ko: '모두 선택', icon: 'select-all', key: 'Ctrl+A', select: true, fn: T.selectAllText });
  op({ id: 'font.select_word', en: 'Select Word', ko: '낱말 선택', icon: 'select-linked', select: true, fn: T.selectWord });
  op({ id: 'font.selection_set', en: 'Set Selection', ko: '글자 범위 선택', icon: 'text-cursor', select: true, props: [hide({ name: 'from', type: 'any', def: null }), hide({ name: 'to', type: 'any', def: 0 })], fn: (d, p) => { if (p.from != null) T.setCaret(d, p.from); T.setCaret(d, p.to, p.from != null); } });
  op({ id: 'font.text_insert', en: 'Insert Text', ko: '글 넣기', icon: 'text', props: [string('text', 'Text', '글'), bool('accent', 'Accent Mode', '악센트 넣기')], fn: (d, p) => { const ok = T.insertText(d, p.text); if (ok && p.accent) accent(d); return ok; } });
  op({ id: 'font.text_insert_unicode', en: 'Insert Unicode', ko: '유니코드 넣기', icon: 'unicode', props: [string('code', 'Code', '번호 (16진)', '')], fn: (d, p, ctx) => { const n = Number.parseInt(String(p.code).replace(/^(u\+|0x|\\u)/i, ''), 16); if (!(n >= 32 && n <= 0x10ffff) || (n >= 0xd800 && n < 0xe000)) fail(ctx, 'code'); return T.insertText(d, String.fromCodePoint(n)); } });
  op({ id: 'font.line_break', en: 'Line Break', ko: '줄 바꿈', icon: 'line-break', key: 'Enter', fn: (d) => T.insertText(d, '\n') });
  op({ id: 'font.delete', en: 'Delete', ko: '삭제', icon: 'delete', key: 'Delete', props: [choice('type', 'Type', '대상', 'PREVIOUS_CHARACTER', T.DELETES)], fn: (d, p) => T.deleteText(d, p.type) });
  op({ id: 'font.change_character', en: 'Change Character', ko: '글자 바꾸기', icon: 'unicode', props: [int('delta', 'Delta', '차이', 1, -255, 255)], fn: (d, p) => T.changeCharacter(d, p.delta) });
  op({ id: 'font.change_spacing', en: 'Change Spacing', ko: '자간 바꾸기', icon: 'spacing', props: [{ ...int('delta', 'Delta', '차이', 1, -20, 20), type: 'number', step: 1 }], fn: (d, p) => T.changeSpacing(d, p.delta) });
  op({ id: 'font.case_set', en: 'Set Case', ko: '대소문자 지정', icon: 'letter-case', props: [kase], fn: (d, p) => T.setCase(d, p.case) });
  op({ id: 'font.case_toggle', en: 'Toggle Case', ko: '대소문자 전환', icon: 'letter-case', fn: (d) => T.setCase(d, 'TOGGLE') });
  op({ id: 'font.style_set', en: 'Set Style', ko: '스타일 지정', icon: 'text-style', props: [style, bool('clear', 'Clear', '지우기')], fn: (d, p) => T.setStyle(d, p.style, !p.clear) });
  op({ id: 'font.style_toggle', en: 'Toggle Style', ko: '스타일 전환', icon: 'text-style', props: [style], fn: (d, p) => T.setStyle(d, p.style) });
  const copy = (d, ctx) => { const c = T.copyText(d); if (!c) fail(ctx, 'select'); ctx.textClip = c; ctx.copyText?.(c.text); return true; };
  op({ id: 'font.text_copy', en: 'Copy Text', ko: '글 복사', icon: 'copy', key: 'Ctrl+C', select: true, fn: (d, p, ctx) => copy(d, ctx) });
  op({ id: 'font.text_cut', en: 'Cut Text', ko: '글 잘라내기', icon: 'cut', key: 'Ctrl+X', fn: (d, p, ctx) => copy(d, ctx) && T.deleteText(d, 'SELECTION') });
  op({ id: 'font.text_paste', en: 'Paste Text', ko: '글 붙여넣기', icon: 'paste', key: 'Ctrl+V', props: [hide(bool('selection', 'Selection', '선택')), hide(string('text', 'Text', '글'))], fn: (d, p, ctx) => { const own = ctx.textClip; const text = p.text || own?.text; if (!text) return false; return T.insertText(d, text, own && own.text === text.replace(/\r\n?/g, '\n') ? own.looks : null); } });
  op({ id: 'font.text_paste_from_file', en: 'Paste File', ko: '파일에서 붙여넣기', icon: 'open', props: [hide(string('filepath', 'File', '파일')), hide({ name: 'text', type: 'any', def: null })], fn: (d, p, ctx) => { if (p.text == null) { if (ctx.pickText) { ctx.pickText('font.text_paste_from_file'); return false; } fail(ctx, 'file'); } return T.insertText(d, p.text); } });
  op({ id: 'font.textbox_add', en: 'Add Text Box', ko: '텍스트 상자 추가', icon: 'textbox', poll: isText, fn: T.addBox });
  op({ id: 'font.textbox_remove', en: 'Remove Text Box', ko: '텍스트 상자 제거', icon: 'remove', poll: (ctx) => isText(ctx) && (dataOf(ctx).boxes?.length ?? 1) > 1, props: [int('index', 'Index', '번호', 0, 0, 1000)], fn: (d, p) => T.removeBox(d, p.index) });
  op({ id: 'font.unlink', en: 'Unlink Font', ko: '글꼴 연결 해제', icon: 'remove', poll: (ctx) => isText(ctx) && ['font', 'fontBold', 'fontItalic', 'fontBoldItalic'].some((k) => dataOf(ctx)[k]), props: [hide(choice('which', 'Font', '글꼴', 'font', ['font', 'fontBold', 'fontItalic', 'fontBoldItalic']))], fn: (d, p) => { if (!d[p.which]) return false; delete d[p.which]; return true; } });
}

const ACCENTS = { '`': '\u0300', '\'': '\u0301', '^': '\u0302', '~': '\u0303', ':': '\u0308', '"': '\u0308', 'o': '\u030a', ',': '\u0327', '-': '\u0304' };
/** Melts the last two characters into one: a letter and the mark typed after it. */
function accent(d) { const t = T.readText(d); const [a, b] = [t.text[t.caret - 2], t.text[t.caret - 1]]; const one = a && ACCENTS[b] ? (a + ACCENTS[b]).normalize('NFC') : ''; if (Array.from(one).length !== 1) return; t.text.splice(t.caret - 2, 2, one); t.looks.splice(t.caret - 1, 1); t.caret--; T.writeText(d, t); }
