// Typing in a text object where it stands in the 3D view: the caret, the selection, the mouse, the keys, the clipboard and the panel.
// What is typed goes through a small text field that lies at the caret, so that Korean, Japanese and Chinese are put together there.
import * as THREE from 'three';
import { textPath, worldMatrix } from '../core/doc.js';
import { layoutText } from '../core/text3d.js';
import { readText, selection, setCaret, STYLES } from '../core/textedit.js';
import { icon } from './icons.js';
import { h } from './dom.js';
import { enumName, t } from './i18n.js';
import { button, numField, panel, row, select } from './widgets.js';
import { pickFiles } from './stripuiops.js';

const STYLE_ICON = { BOLD: 'bold', ITALIC: 'italic', UNDERLINE: 'underline', SMALL_CAPS: 'small-caps' };
const STYLE_KEY = { BOLD: 'Ctrl+B', ITALIC: 'Ctrl+I', UNDERLINE: 'Ctrl+U', SMALL_CAPS: 'Ctrl+P' };
const STYLE_NAME = { BOLD: ['Bold', '굵게'], ITALIC: ['Italic', '기울임'], UNDERLINE: ['Underline', '밑줄'], SMALL_CAPS: ['Small Caps', '작은 대문자'] };

/** `target()`: the text that is written in now, or null. */
export function createTextUi(app, view, target) {
  const { root, canvas, redraw, project } = view;
  const field = h('textarea', { className: 'view-typing', spellcheck: false, autocomplete: 'off', rows: 1, tabIndex: -1, dataset: { testid: 'text-typing' }, 'aria-label': t('Typing in the text object', '텍스트 오브젝트에 입력') });
  root.append(field);
  const layout = (o) => { try { return layoutText(o.data, textPath(app.doc, o)); } catch { return null; } };
  const quad = new THREE.MeshBasicMaterial({ color: 0x3b82f6, transparent: true, opacity: 0.45, depthTest: false, side: THREE.DoubleSide }); const bar = new THREE.LineBasicMaterial({ color: 0xffa030, depthTest: false }); const boxes = new THREE.LineBasicMaterial({ color: 0x8aa0b8, depthTest: false, transparent: true, opacity: 0.6 });
  const shape = (pos) => new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const corner = (c, x, y) => { const r = c.rot ?? 0; return [c.x + x * Math.cos(r) - y * Math.sin(r), c.y + x * Math.sin(r) + y * Math.cos(r), 0]; };
  const DEEP = -0.25; let HIGH = 0.78; // below and above the line, in letter sizes; the letters that come with the program are taller for their size

  /** The caret, what is selected and the text boxes, in the space of the text. */
  const draw = (group) => {
    const o = target(); const l = o && layout(o); if (!l) return; HIGH = o.data.metrics || o.data.font ? 0.78 : 1.02; const s = readText(o.data); const sel = selection(s); const add = (item, order) => { item.renderOrder = order; item.frustumCulled = false; group.add(item); };
    if (sel) { const pos = []; for (let i = sel[0]; i < sel[1]; i++) { const c = l.chars[i]; const w = c.width || c.height * 0.15; const [a, b, d, e] = [corner(c, 0, DEEP * c.height), corner(c, w, DEEP * c.height), corner(c, w, HIGH * c.height), corner(c, 0, HIGH * c.height)]; pos.push(...a, ...b, ...d, ...a, ...d, ...e); } if (pos.length) add(new THREE.Mesh(shape(pos), quad), 7); }
    const c = l.chars[Math.min(s.caret, l.chars.length - 1)]; const [a, b] = [corner(c, 0, DEEP * c.height), corner(c, 0, HIGH * c.height)]; const thick = c.height * 0.02; add(new THREE.LineSegments(shape([...a, ...b, ...corner(c, thick, DEEP * c.height), ...corner(c, thick, HIGH * c.height), ...corner(c, -thick * 2, HIGH * c.height), ...corner(c, thick * 3, HIGH * c.height), ...corner(c, -thick * 2, DEEP * c.height), ...corner(c, thick * 3, DEEP * c.height)]), bar), 9);
    const lines = []; for (const q of o.data.boxes ?? (o.data.box ? [o.data.box] : [])) if (q.width > 0) { const high = q.height || 1; const p = [[q.x, q.y], [q.x + q.width, q.y], [q.x + q.width, q.y - high], [q.x, q.y - high]]; for (let i = 0; i < 4; i++) if (i !== 2 || q.height) lines.push(...p[i], 0, ...p[(i + 1) % 4], 0); } if (lines.length) add(new THREE.LineSegments(shape(lines), boxes), 6);
    const at = project(new THREE.Vector3(...b).applyMatrix4(worldMatrix(app.doc, o)).toArray()); field.style.left = `${Math.round(Math.max(0, Math.min(root.clientWidth - 20, at.x)))}px`; field.style.top = `${Math.round(Math.max(0, Math.min(root.clientHeight - 24, at.y)))}px`;
  };

  // ─────────────── the field the keys go to
  let composing = false;
  const take = () => { const o = target(); if (!o || app.widgetActive(root)) return; const on = field.ownerDocument.activeElement; if (on !== field && (on === canvas || on === field.ownerDocument.body || on === null)) field.focus({ preventScroll: true }); };
  const sync = () => { if (target()) { field.style.display = ''; if (view.isActive()) take(); } else if (field.style.display !== 'none') { const had = field.ownerDocument.activeElement === field; field.value = ''; field.style.display = 'none'; if (had) canvas.focus({ preventScroll: true }); } };
  const insert = () => { const text = field.value; field.value = ''; field.classList.remove('composing'); if (text) app.op('font.text_insert', { text: text.replace(/\r\n?/g, '\n') }); };
  field.addEventListener('compositionstart', () => { composing = true; field.classList.add('composing'); });
  field.addEventListener('compositionend', () => { composing = false; insert(); });
  field.addEventListener('input', () => { if (!composing) insert(); });
  field.addEventListener('paste', (e) => { e.preventDefault(); const text = e.clipboardData?.getData('text') ?? ''; app.op('font.text_paste', text ? { text } : {}); });
  field.addEventListener('copy', (e) => { e.preventDefault(); if (app.op('font.text_copy')) e.clipboardData?.setData('text/plain', app.ctx.textClip?.text ?? ''); });
  field.addEventListener('cut', (e) => { e.preventDefault(); if (app.op('font.text_cut')) e.clipboardData?.setData('text/plain', app.ctx.textClip?.text ?? ''); });
  field.addEventListener('keydown', (e) => { e.stopPropagation(); if (composing || e.isComposing || e.keyCode === 229) return; if (onKey(e)) e.preventDefault(); });
  const MOVES = { ArrowLeft: ['PREVIOUS_CHARACTER', 'PREVIOUS_WORD'], ArrowRight: ['NEXT_CHARACTER', 'NEXT_WORD'], ArrowUp: ['PREVIOUS_LINE', 'PREVIOUS_LINE'], ArrowDown: ['NEXT_LINE', 'NEXT_LINE'], Home: ['LINE_BEGIN', 'TEXT_BEGIN'], End: ['LINE_END', 'TEXT_END'], PageUp: ['PREVIOUS_PAGE', 'PREVIOUS_PAGE'], PageDown: ['NEXT_PAGE', 'NEXT_PAGE'] };
  const quiet = (id, props) => { if (app.canRun(id)) app.op(id, props); return true; };
  const onKey = (e) => {
    const [c, a, s] = [e.ctrlKey || e.metaKey, e.altKey, e.shiftKey]; const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (a && !c && { ArrowLeft: 1, ArrowRight: 1 }[key]) return quiet('font.change_spacing', { delta: key === 'ArrowRight' ? 1 : -1 }); if (a && !c && { ArrowUp: 1, ArrowDown: 1 }[key]) return quiet('font.change_character', { delta: key === 'ArrowUp' ? 1 : -1 });
    if (MOVES[key]) return quiet(s ? 'font.move_select' : 'font.move', { type: MOVES[key][c ? 1 : 0] });
    if (key === 'Backspace') return quiet('font.delete', { type: c ? 'PREVIOUS_WORD' : 'PREVIOUS_OR_SELECTION' }); if (key === 'Delete') return quiet('font.delete', { type: c ? 'NEXT_WORD' : 'NEXT_OR_SELECTION' });
    if (key === 'Enter') return quiet('font.line_break'); if (key === 'Tab') { app.op('object.mode_set', { mode: 'OBJECT' }); return true; } if (key === 'Escape') return true;
    if (c && !a) {
      if (key === 'a') return quiet('font.select_all'); const style = { b: 'BOLD', i: 'ITALIC', u: 'UNDERLINE', p: 'SMALL_CAPS' }[key]; if (style) return quiet('font.style_toggle', { style });
      // Copy, cut and paste come as events of their own; undo and the keys of the program go on to it.
      if (['c', 'x', 'v'].includes(key)) return false; pass(e); return true;
    }
    if (/^F\d+$/.test(key)) { pass(e); return true; } return false;
  };
  const pass = (e) => window.dispatchEvent(new KeyboardEvent('keydown', { key: e.key, code: e.code, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey, bubbles: true }));
  /** A key that came to the view because the field had lost the focus. */
  const forward = (e) => { if (e.ctrlKey && ['c', 'x', 'v'].includes(e.key.toLowerCase())) { quiet({ c: 'font.text_copy', x: 'font.text_cut', v: 'font.text_paste' }[e.key.toLowerCase()]); take(); return true; } const known = onKey.call(null, e); if (!known && e.key.length === 1 && !e.ctrlKey && !e.altKey) app.op('font.text_insert', { text: e.key }); take(); return true; };

  // ─────────────── the mouse
  let drag = null; let last = { t: -1e9 };
  /** The place between two letters that is nearest to a point of the screen. */
  const placeAt = (p) => {
    const o = target(); const l = layout(o); if (!l) return 0; const m = worldMatrix(app.doc, o); const q = new THREE.Vector3(); const on = (c, x, y) => { const s = project(q.set(...corner(c, x, y)).applyMatrix4(m).toArray()); return [s.x, s.y]; }; let best = 0; let d = Infinity;
    l.chars.forEach((c, i) => { const [a, b] = [on(c, 0, DEEP * c.height), on(c, 0, HIGH * c.height)]; const [dx, dy] = [b[0] - a[0], b[1] - a[1]]; const k = ((p.x - a[0]) * dx + (p.y - a[1]) * dy) / (dx * dx + dy * dy || 1); const u = Math.max(0, Math.min(1, k)); const g = Math.hypot(a[0] + dx * u - p.x, a[1] + dy * u - p.y) + Math.abs(k - u) * 1e4; if (g < d) { d = g; best = i; } }); return best;
  };
  const down = (e, p) => {
    e.preventDefault(); const at = placeAt(p); const double = e.timeStamp - last.t < 350 && Math.hypot(p.x - last.x, p.y - last.y) < 5; last = { t: e.timeStamp, x: p.x, y: p.y }; app.op('font.selection_set', e.shiftKey ? { from: readText(target().data).mark ?? readText(target().data).caret, to: at } : { to: at });
    if (double) app.op('font.select_word'); else drag = { from: e.shiftKey ? readText(target().data).mark : at, at }; canvas.setPointerCapture(e.pointerId); view.buildCage(); redraw(); return true;
  };
  const move = (e, p) => { if (!drag) return false; const at = placeAt(p); if (at !== drag.at) { drag.at = at; setCaret(target().data, drag.from); setCaret(target().data, at, at !== drag.from); app.touch(); view.buildCage(); redraw(); } return true; };
  const up = () => { if (!drag) return false; drag = null; app.commitSelection(); take(); return true; };

  // ─────────────── the clipboard of the system, and files
  app.ctx.copyText = (text) => { navigator.clipboard?.writeText?.(text)?.catch?.(() => {}); };
  app.ctx.pickText = (id) => { pickFiles(['txt'], false).then(([file]) => { if (file) app.op(id, { text: new TextDecoder().decode(file.bytes).replace(/^\ufeff/, ''), filepath: file.name }); }).catch((error) => app.status(error.message, true)); };
  const paste = () => { const own = () => app.op('font.text_paste'); if (navigator.clipboard?.readText) navigator.clipboard.readText().then((text) => (text ? app.op('font.text_paste', { text }) : own()), own); else own(); };

  // ─────────────── menus, the shelf and the panel
  const caretItems = (item, id) => [['LINE_BEGIN', 'Home'], ['LINE_END', 'End'], ['TEXT_BEGIN', 'Ctrl+Home'], ['TEXT_END', 'Ctrl+End'], ['PREVIOUS_WORD', 'Ctrl+←'], ['NEXT_WORD', 'Ctrl+→'], ['PREVIOUS_LINE', '↑'], ['NEXT_LINE', '↓']].map(([type, key]) => item(id, { type }, enumName(type), { key: id === 'font.move' ? key : `Shift+${key}` }));
  const selectItems = (item) => [item('font.select_all', undefined, t('All', '모두')), item('font.select_word', undefined, t('Word', '낱말')), null, { label: t('Move the Cursor', '글자 커서 옮기기'), icon: 'text-cursor', items: caretItems(item, 'font.move') }, { label: t('Select to', '여기까지 선택'), icon: 'select-linked', items: caretItems(item, 'font.move_select') }];
  const styles = (item) => Object.keys(STYLES).map((style) => ({ ...item('font.style_toggle', { style }, t(...STYLE_NAME[style]), { icon: STYLE_ICON[style], key: STYLE_KEY[style] }), checked: has(style) }));
  const clips = (item) => [item('font.text_cut'), item('font.text_copy'), { ...item('font.text_paste'), disabled: false, onClick: paste }, item('font.text_paste_from_file')];
  const cases = (item) => [item('font.case_set', { case: 'UPPER' }, t('To Upper Case', '대문자로')), item('font.case_set', { case: 'LOWER' }, t('To Lower Case', '소문자로')), item('font.case_toggle')];
  const has = (style) => { const o = target(); if (!o) return false; const s = readText(o.data); const sel = selection(s); const key = STYLES[style]; if (sel) return s.looks.slice(...sel).every((l) => l?.[key]); return Boolean((o.data.typing ?? s.looks[s.caret - 1])?.[key]); };
  const mainItems = (item) => [...clips(item), null, { label: t('Style', '스타일'), icon: 'text-style', items: styles(item) }, { label: t('Case', '대소문자'), icon: 'letter-case', items: cases(item) }, { label: t('Letter Spacing', '자간'), icon: 'spacing', items: [item('font.change_spacing', { delta: 1 }, t('Wider', '넓게'), { key: 'Alt+→' }), item('font.change_spacing', { delta: -1 }, t('Closer', '좁게'), { key: 'Alt+←' })] }, { label: t('Special Characters', '특수 문자'), icon: 'unicode', items: special() }, null, item('font.line_break'), item('font.textbox_add'), null, item('font.delete', { type: 'SELECTION' }, t('Delete Selection', '선택한 글자 삭제')), item('font.delete', { type: 'PREVIOUS_WORD' }, t('Delete Word Before', '앞 낱말 삭제'), { key: 'Ctrl+Backspace' }), item('font.delete', { type: 'NEXT_WORD' }, t('Delete Word After', '뒤 낱말 삭제'), { key: 'Ctrl+Del' })];
  const contextItems = (item) => { const some = Boolean(selection(readText(target().data))); return [...(some ? clips(item) : clips(item).slice(2)), null, ...(some ? [...styles(item), null, ...cases(item), null, item('font.delete', { type: 'SELECTION' }, t('Delete Selection', '선택한 글자 삭제'))] : [item('font.select_word'), item('font.select_all'), null, { label: t('Special Characters', '특수 문자'), icon: 'unicode', items: special() }, item('font.line_break'), item('font.textbox_add')])]; };
  const SPECIAL = [[0xa9, 'Copyright', '저작권'], [0xae, 'Registered', '등록 상표'], [0x2122, 'Trademark', '상표'], [0xb0, 'Degree', '도'], [0xb1, 'Plus-Minus', '플러스 마이너스'], [0xd7, 'Multiply', '곱하기'], [0x2014, 'Dash', '줄표'], [0x2026, 'Ellipsis', '줄임표'], [0x201c, 'Opening Quote', '여는 따옴표'], [0x201d, 'Closing Quote', '닫는 따옴표'], [0x20ac, 'Euro', '유로'], [0x20a9, 'Won', '원']];
  const special = () => SPECIAL.map(([code, en, ko]) => ({ label: `${String.fromCodePoint(code)}  ${t(en, ko)}`, icon: 'unicode', testid: `text-char-${code.toString(16)}`, onClick: () => app.op('font.text_insert_unicode', { code: code.toString(16) }) }));
  const toolbar = (shelf, toolButton) => { for (const style of Object.keys(STYLES)) shelf.append(toolButton(`text-${style}`, STYLE_ICON[style], t(...STYLE_NAME[style]), () => { app.op('font.style_toggle', { style }); take(); }, has(style))); shelf.append(h('div', { className: 'tool-sep' }), toolButton('text-case', 'letter-case', t('Toggle Case', '대소문자 전환'), () => { app.op('font.case_toggle'); take(); }), toolButton('text-box', 'textbox', t('Add Text Box', '텍스트 상자 추가'), () => { app.op('font.textbox_add'); take(); })); };
  const sidePanel = () => {
    const o = target(); const d = o.data; const s = readText(d); const sel = selection(s); const here = sel ? s.looks[sel[0]] : d.typing ?? s.looks[s.caret - 1]; let code = '';
    const typed = h('input', { type: 'text', className: 'text-field', placeholder: '20AC', dataset: { testid: 'text-code' }, onInput: (e) => { code = e.target.value; }, onKeydown: (e) => { e.stopPropagation(); if (e.key === 'Enter') { app.op('font.text_insert_unicode', { code }); e.target.blur(); } } });
    return panel('view-typing', t('Text Editing', '글 편집'), [
      h('div', { className: 'btn-row even', dataset: { testid: 'text-styles' } }, Object.keys(STYLES).map((style) => h('button', { type: 'button', className: `hdr-btn${has(style) ? ' on' : ''}`, title: `${t(...STYLE_NAME[style])} (${STYLE_KEY[style]})`, dataset: { testid: `text-style-${style}` }, onClick: () => { app.op('font.style_toggle', { style }); take(); } }, icon(STYLE_ICON[style], 14)))),
      row(t('Letter Spacing', '자간'), numField({ value: here?.kern ?? 0, step: 1, testid: 'text-kern', onChange: (v, final) => { if (final) app.op('font.change_spacing', { delta: v - (here?.kern ?? 0) }); } })),
      o.materials.length > 1 ? row(t('Material', '재질'), select({ value: String(here?.mat ?? 0), options: o.materials.map((id, i) => [String(i), app.doc.materials.find((m) => m.id === id)?.name ?? `${i + 1}`]), testid: 'text-material', onChange: (v) => app.op('object.material_slot_assign', { slot: Number(v) }) })) : null,
      row(t('Character Code', '글자 번호'), typed), button(t('Insert', '넣기'), () => app.op('font.text_insert_unicode', { code }), { icon: 'unicode', className: 'block', testid: 'text-code-insert' }), button(t('Paste File...', '파일에서 붙여넣기...'), () => app.op('font.text_paste_from_file'), { icon: 'open', className: 'block', testid: 'text-file' }),
      h('div', { className: 'note-line' }, t(`Place ${s.caret} of ${s.text.length}`, `${s.text.length}자 중 ${s.caret}`)),
    ], { icon: 'text' });
  };

  return { draw, sync, take, forward, down, move, up, cancel: () => { drag = null; }, selectItems, mainItems, contextItems, toolbar, panel: sidePanel, dispose: () => { quad.dispose(); bar.dispose(); boxes.dispose(); field.remove(); } };
}
