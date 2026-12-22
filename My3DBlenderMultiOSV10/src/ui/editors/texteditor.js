// The Text editor: a page with numbered, coloured lines, finding and replacing, completing, and files outside the program.
// What is written stays a plain text box, so that every way of typing works; the colours are drawn under it, line by line.
import { activeText, newText, textView, updateShaders } from '../../core/textbufferops.js';
import { colourise, findAll, indent, insert, languageOf, lineBreak, offsetOf, placeOf, rangeOf, wordBefore } from '../../core/textbuffer.js';
import { askOp } from '../askop.js';
import { h } from '../dom.js';
import { headMenus, opRow } from '../headmenus.js';
import { t } from '../i18n.js';
import { icon } from '../icons.js';
import { openMenu } from '../menus.js';
import { button, numField, panel, row, select, textField, toggle } from '../widgets.js';
import { addonPanelSections } from '../addonui.js';

const SAMPLE_SCRIPT = `# Runs inside the program. bpy.ops are the same operators as the menus.
import bpy

for i in range(5):
    bpy.ops.mesh.primitive_cube_add(size=0.5, location=(i * 0.8 - 1.6, 3, 0.25 + i * 0.5))

print("Objects:", len(bpy.data.objects))
`;
const SAMPLE_JS = `// JavaScript scripts get the same bpy, with props in one object.
bpy.ops.mesh.primitive_cube_add({ size: 0.5, location: [0, 3, 0.25] });
print('Objects:', bpy.data.objects.length);
`;
const TEMPLATES = [
  ['objects.py', 'Add Objects', '오브젝트 추가', SAMPLE_SCRIPT],
  ['rename.py', 'Rename the Selected', '선택한 것 이름 바꾸기', `import bpy

for i, obj in enumerate(bpy.context.selected_objects):
    obj.name = f"Item_{i:02d}"
    print(obj.name)
`],
  ['keys.py', 'Insert Keyframes', '키프레임 넣기', `import bpy

obj = bpy.context.object
for frame, z in ((1, 0), (12, 2), (24, 0)):
    obj.location.z = z
    obj.keyframe_insert("location", frame=frame)
`],
  ['objects.js', 'Add Objects (JavaScript)', '오브젝트 추가 (JavaScript)', SAMPLE_JS],
];
const MAX_COLOURED = 300000;
const KEYS = {
  'C-/': ['text.comment_toggle'], 'C-d': ['text.duplicate_line'], 'C-f': ['text.start_find'], 'C-g': ['text.find'], 'C-h': ['text.replace'], 'C-j': ['jump'], 'C- ': ['text.autocomplete'], 'S-Tab': ['text.unindent'], Insert: ['text.overwrite_toggle'],
  'C-S-ArrowUp': ['text.move_lines', { direction: 'UP' }], 'C-S-ArrowDown': ['text.move_lines', { direction: 'DOWN' }], 'C-S-a': ['text.select_line'], 'A-p': ['text.run_script'], 'C-Enter': ['text.run_script'],
  'C-]': ['text.indent'], 'C-[': ['text.unindent'], 'A-n': ['text.new'], 'A-o': ['text.open'], 'A-r': ['text.reload'], 'A-s': ['text.save'], 'C-A-S-s': ['text.save_as'],
};
const FILE_KEYS = { 'C-s': 'wm.save', 'C-S-s': 'wm.save_as', 'C-o': 'wm.open', 'C-n': 'wm.new' };
const keyName = (e) => `${e.ctrlKey || e.metaKey ? 'C-' : ''}${e.altKey ? 'A-' : ''}${e.shiftKey ? 'S-' : ''}${/^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : { Slash: '/', BracketLeft: '[', BracketRight: ']' }[e.code] ?? e.key}`;
/** What the program remembers of how the page looks. */
const KEPT = ['lineNumbers', 'wordWrap', 'syntax', 'lineHighlight', 'margin', 'marginColumn', 'fontSize', 'tabWidth', 'live', 'matchCase', 'wrap', 'all'];

export function createTextEditor(app, el, area) {
  const { ctx } = app;
  if (!ctx.textView) Object.assign(textView(ctx), app.settings.textView);
  const v = textView(ctx);
  const state = area.state ??= {};
  const back = h('div', { className: 'code-back' });
  const editor = h('textarea', { className: 'text-area code-front', spellcheck: false, dataset: { testid: 'text-area' } });
  const list = h('div', { className: 'code-choices', dataset: { testid: 'text-choices' } });
  const limit = h('div', { className: 'code-limit' });
  const page = h('div', { className: 'code-page' }, back, limit, editor, list);
  const strip = h('div', { className: 'code-conflict', dataset: { testid: 'text-conflict' } });
  const side = h('div', { className: 'code-side', dataset: { testid: 'text-side' } });
  const root = h('div', { className: 'code-editor', dataset: { testid: 'text-editor' } }, h('div', { className: 'code-main' }, strip, page), side);
  el.append(root);
  const win = () => root.ownerDocument.defaultView ?? window;
  const current = () => activeText(app.doc);

  // ─────────────── what is shown
  let lines = []; // [the line's pieces as one string, its element]
  let shownId = null;
  let marked = null;
  const piece = ({ text, kind }) => (kind ? h('i', { className: `c-${kind}` }, text) : document.createTextNode(text));
  const here = () => {
    marked?.classList.remove('now');
    const c = current();
    marked = c && v.lineHighlight ? lines[placeOf(c.body, Math.min(c.caret ?? 0, c.body.length))[0]]?.[1] ?? null : null;
    marked?.classList.add('now');
  };
  const paint = () => {
    const c = current();
    const body = c?.body ?? '';
    const coloured = v.syntax && body.length < MAX_COLOURED ? colourise(body, languageOf(c?.name ?? '')) : [{ text: body, kind: '' }];
    const rows = [[]];
    for (const { text, kind } of coloured) text.split('\n').forEach((part, i) => { if (i) rows.push([]); if (part) rows.at(-1).push({ text: part, kind }); });
    const keys = rows.map((r) => r.map((p) => `${p.kind}\u0001${p.text}`).join('\u0002'));
    // Only the lines between the first and the last that changed are made again.
    let a = 0; while (a < keys.length && a < lines.length && keys[a] === lines[a][0]) a++;
    let z = 0; while (z < keys.length - a && z < lines.length - a && keys[keys.length - 1 - z] === lines[lines.length - 1 - z][0]) z++;
    const fresh = [];
    for (let i = a; i < keys.length - z; i++) fresh.push([keys[i], h('div', { className: 'code-line' }, rows[i].length ? rows[i].map(piece) : h('br'))]);
    for (const [, gone] of lines.splice(a, lines.length - a - z, ...fresh)) gone.remove();
    if (fresh.length) { const f = document.createDocumentFragment(); for (const [, x] of fresh) f.append(x); back.insertBefore(f, lines[a + fresh.length]?.[1] ?? null); }
    here();
  };
  const scroll = () => { back.style.transform = `translate(${-editor.scrollLeft}px, ${-editor.scrollTop}px)`; limit.style.transform = `translateX(${-editor.scrollLeft}px)`; };
  const lineHigh = () => Math.round(v.fontSize * 1.5);
  const dress = () => {
    const put = (name, value) => root.style.setProperty(name, value);
    put('--code-size', `${v.fontSize}px`); put('--code-line', `${lineHigh()}px`); put('--code-tab', String(v.tabWidth));
    put('--code-gutter', v.lineNumbers ? `${String(Math.max(99, lines.length)).length + 2}ch` : '1ch');
    root.classList.toggle('wrap', v.wordWrap);
    root.classList.toggle('numbers', v.lineNumbers);
    root.classList.toggle('over', v.overwrite);
    limit.style.display = v.margin ? '' : 'none';
    limit.style.left = `calc(var(--code-gutter) + 6px + ${v.marginColumn}ch)`;
    back.style.width = v.wordWrap ? `${editor.clientWidth}px` : '';
    scroll();
  };
  const sized = new ResizeObserver(dress);
  sized.observe(editor);

  // ─────────────── between the text box and the document
  let waiting = 0;
  let dirty = false;
  const take = () => { const c = current(); if (!c || editor.value !== c.body) return; [c.anchor, c.caret] = editor.selectionDirection === 'backward' ? [editor.selectionEnd, editor.selectionStart] : [editor.selectionStart, editor.selectionEnd]; };
  const step = (label) => { ctx.history.push(app.doc, label); app.updateTitle(); };
  const flush = () => { clearTimeout(waiting); if (!dirty) return; dirty = false; step(t('Edit Text', '텍스트 편집')); };
  const typed = () => {
    const c = current();
    if (!c) return;
    c.body = editor.value;
    take();
    if (v.live && languageOf(c.name) === 'osl' && updateShaders(app.doc, c)) app.touch();
    dirty = true;
    clearTimeout(waiting);
    waiting = setTimeout(flush, 700);
    paint();
    dress();
  };
  /** Shows what the document holds; `select`: with the selection the document has. */
  const load = (select = true) => {
    if (!app.doc.texts.length && !state.emptied) newText(app.doc, { name: 'script.py', body: SAMPLE_SCRIPT });
    const c = current();
    const body = c?.body ?? '';
    const other = shownId !== (c?.id ?? null);
    if (editor.value !== body) editor.value = body;
    editor.disabled = !c;
    shownId = c?.id ?? null;
    if (c && (select || other)) {
      const at = { anchor: Math.min(c.anchor ?? 0, body.length), caret: Math.min(c.caret ?? 0, body.length) };
      const [a, b] = rangeOf(at);
      if (editor.selectionStart !== a || editor.selectionEnd !== b) editor.setSelectionRange(a, b, at.caret < at.anchor ? 'backward' : 'forward');
    }
    paint();
    dress();
  };
  /** Scrolls so that the cursor can be seen. */
  const reveal = () => {
    const c = current();
    const at = c && lines[placeOf(c.body, c.caret ?? 0)[0]]?.[1];
    if (!at) return;
    const high = editor.clientHeight;
    const [top, bottom] = [at.offsetTop, at.offsetTop + at.offsetHeight];
    if (top < editor.scrollTop) editor.scrollTop = Math.max(0, top - high / 3); else if (bottom > editor.scrollTop + high) editor.scrollTop = bottom - high * 0.66;
    scroll();
  };
  const caretBox = () => {
    const c = current();
    const [line, column] = placeOf(c.body, c.caret);
    const holder = lines[line][1];
    const walk = root.ownerDocument.createTreeWalker(holder, 4);
    let left = column;
    let box = null;
    for (let n = walk.nextNode(); n; n = walk.nextNode()) { if (left <= n.length) { const r = root.ownerDocument.createRange(); r.setStart(n, left); r.collapse(true); box = r.getBoundingClientRect(); break; } left -= n.length; }
    const r = page.getBoundingClientRect();
    const b = box?.height ? box : holder.getBoundingClientRect();
    return { x: (box?.height ? b.left : b.left + parseFloat(win().getComputedStyle(holder).paddingLeft)) - r.left, y: b.bottom - r.top, top: b.top - r.top };
  };
  const ask = () => askOp(app, 'text.jump', { height: 150, run: (p) => run('text.jump', p) });
  const run = (id, props = {}) => {
    if (id === 'jump') { ask(); return; }
    take();
    flush();
    const was = v.scrolled ?? 0;
    if (id === 'text.unlink') state.emptied = true;
    app.op(id, props);
    if (['text.start_find', 'text.find_set_selected', 'text.replace_set_selected'].includes(id)) openSide();
    load();
    if (was !== (v.scrolled ?? 0)) { editor.scrollTop = v.top * lineHigh(); scroll(); } else reveal();
    showChoices();
    if (id === 'text.start_find') side.querySelector('[data-testid=text-find]')?.select(); else if (id !== 'text.run_script') editor.focus({ preventScroll: true });
  };

  // ─────────────── what a word could become
  let pick = 0;
  const showChoices = () => {
    const c = current();
    const open = Boolean(v.choices?.length) && Boolean(c);
    list.classList.toggle('open', open);
    if (!open) { list.replaceChildren(); return; }
    pick = Math.min(pick, v.choices.length - 1);
    const from = Math.max(0, pick - 5);
    list.replaceChildren(...v.choices.slice(from, from + 10).map((word, i) => h('button', { type: 'button', className: `code-choice${from + i === pick ? ' on' : ''}`, onPointerdown: (e) => { e.preventDefault(); choose(word); } }, word)));
    const at = caretBox();
    const r = page.getBoundingClientRect();
    list.style.left = `${Math.max(0, Math.min(at.x, r.width - list.offsetWidth - 4))}px`;
    list.style.top = at.y + list.offsetHeight > r.height ? `${Math.max(0, at.top - list.offsetHeight)}px` : `${at.y}px`;
  };
  const closeChoices = () => { if (!v.choices) return; v.choices = null; pick = 0; showChoices(); };
  /** A change made by a key that the box would make in its own way. */
  const write = (fn) => {
    take();
    const c = current();
    if (!c) return;
    Object.defineProperty(c, 'tabs', { value: c.indentation === 'TABS', configurable: true, enumerable: false, writable: true });
    c.anchor ??= 0; c.caret ??= 0;
    fn(c);
    editor.value = c.body;
    editor.setSelectionRange(c.caret, c.caret);
    typed();
    reveal();
  };
  const choose = (word) => { write((c) => { c.anchor = wordBefore(c.body, c.caret).start; insert(c, word); }); closeChoices(); };
  const narrow = () => {
    if (!v.choices) return;
    const c = current();
    const { word } = wordBefore(c.body, c.caret);
    const left = word ? v.choices.filter((x) => x.toLowerCase().startsWith(word.toLowerCase()) && x !== word) : [];
    v.choices = left.length ? left : null;
    pick = 0;
    showChoices();
  };

  // ─────────────── keys
  editor.addEventListener('input', (e) => { typed(); if (/^(insertText|delete)/.test(e.inputType ?? '')) narrow(); else closeChoices(); });
  editor.addEventListener('scroll', () => { scroll(); if (v.choices) showChoices(); });
  editor.addEventListener('blur', () => { take(); flush(); closeChoices(); });
  editor.addEventListener('focus', () => look());
  const moved = () => { if (root.ownerDocument.activeElement === editor) { take(); here(); } };
  root.ownerDocument.addEventListener('selectionchange', moved);
  editor.addEventListener('beforeinput', (e) => {
    // Written over: the letter under the cursor goes.
    if (!v.overwrite || e.inputType !== 'insertText' || editor.selectionStart !== editor.selectionEnd) return;
    const at = editor.selectionStart;
    if (at < editor.value.length && editor.value[at] !== '\n') editor.setSelectionRange(at, at + 1);
  });
  const keep = () => { app.settings.textView = Object.fromEntries(KEPT.map((k) => [k, v[k]])); app.saveSettings(); };
  const zoom = (d) => { v.fontSize = d ? Math.max(8, Math.min(32, v.fontSize + d)) : 12; keep(); dress(); syncSide(true); };
  editor.addEventListener('wheel', (e) => { if (!e.ctrlKey) return; e.preventDefault(); zoom(e.deltaY < 0 ? 1 : -1); }, { passive: false });
  editor.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.isComposing) return;
    const key = keyName(e);
    const alone = editor.selectionStart === editor.selectionEnd;
    const stop = () => e.preventDefault();
    if (v.choices?.length) {
      if (key === 'ArrowDown' || key === 'ArrowUp') { stop(); pick = (pick + (key === 'ArrowDown' ? 1 : -1) + v.choices.length) % v.choices.length; showChoices(); return; }
      if (key === 'Enter' || key === 'Tab') { stop(); choose(v.choices[pick]); return; }
      if (key === 'Escape') { stop(); closeChoices(); return; }
    }
    if (key === 'C-z' || key === 'C-S-z' || key === 'C-y') { stop(); take(); flush(); if (key === 'C-z') app.undo(); else app.redo(); load(); reveal(); return; }
    if (FILE_KEYS[key]) { stop(); take(); flush(); app.op(FILE_KEYS[key]); return; }
    if (key === 'C-t') { stop(); toggleSide(); return; }
    if (key === 'F3') { stop(); take(); flush(); app.openSearch(); return; }
    if (key === 'Tab') { stop(); if (alone && /[\w.]$/.test(editor.value.slice(0, editor.selectionStart))) run('text.indent_or_autocomplete'); else if (alone) write(indent); else run('text.indent'); return; }
    if (key === 'Enter') { stop(); write(lineBreak); return; }
    if (key === 'Escape') { stop(); editor.blur(); return; }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && '=+-_0'.includes(e.key)) { stop(); zoom(e.key === '0' ? 0 : '=+'.includes(e.key) ? 1 : -1); return; }
    const hit = KEYS[key];
    if (hit) { stop(); run(hit[0], hit[1]); }
  });
  const item = (id, props, more = {}) => ({ ...opRow(app, id, props, { run, ...more }), ...(more.testid ? { testid: more.testid } : {}) });
  editor.addEventListener('contextmenu', (e) => {
    e.preventDefault(); e.stopPropagation();
    take(); flush();
    const c = current();
    if (!c) return;
    const some = c.anchor !== c.caret;
    const names = /File "|[\w./\\-]+\.\w+[:(]\d+/.test(c.body.split('\n')[placeOf(c.body, c.caret ?? 0)[0]]);
    openMenu([...(some ? [item('text.cut'), item('text.copy')] : []), item('text.paste'), null,
      ...(some ? [item('text.comment_toggle'), item('text.indent'), item('text.unindent'), item('text.find_set_selected')] : [item('text.select_word'), item('text.select_line'), item('text.select_all')]),
      ...(names ? [null, item('text.jump_to_file_at_point')] : []), ...(app.canRun('text.run_script') ? [null, item('text.run_script')] : [])], e.clientX, e.clientY);
  });
  // A press on the numbers takes the line; digits typed then go to a line.
  const digits = h('input', { className: 'code-digits', tabIndex: -1, readOnly: true, onKeydown: (e) => {
    e.stopPropagation();
    if (/^\d$/.test(e.key)) { e.preventDefault(); app.op('text.line_number', { digit: e.key, time: Math.round(e.timeStamp) }); load(); reveal(); digits.focus(); } else if (!['Shift', 'Control', 'Alt'].includes(e.key)) editor.focus();
  } });
  page.append(digits);
  const onNumbers = (e) => v.lineNumbers && e.offsetX < parseFloat(win().getComputedStyle(editor).paddingLeft) - 4;
  editor.addEventListener('pointermove', (e) => { editor.style.cursor = onNumbers(e) ? 'default' : ''; });
  const pressed = (e) => {
    closeChoices();
    if (e.button !== 0 || !onNumbers(e) || !current()) return;
    e.preventDefault();
    if (e.type !== 'mousedown') return;
    const y = e.clientY - back.getBoundingClientRect().top;
    const found = lines.findIndex(([, x]) => x.offsetTop + x.offsetHeight > y);
    const i = found < 0 ? lines.length - 1 : found;
    const c = current();
    c.anchor = offsetOf(c.body, i);
    c.caret = i === lines.length - 1 ? c.body.length : offsetOf(c.body, i + 1);
    load();
    digits.focus();
  };
  editor.addEventListener('mousedown', pressed);

  // ─────────────── files outside
  const look = async () => { const c = current(); if (c?.path) await app.textFiles?.check(c); syncStrip(); };
  const syncStrip = () => {
    const c = current();
    const clash = c?.path ? app.textFiles?.clash(c) ?? '' : '';
    strip.classList.toggle('open', Boolean(clash));
    if (strip.dataset.state === `${c?.id}${clash}`) return;
    strip.dataset.state = `${c?.id}${clash}`;
    const act = (resolution, label, name) => button(label, () => run('text.resolve_conflict', { resolution }), { icon: name, testid: `text-resolve-${resolution}` });
    const keepHere = act('MAKE_INTERNAL', t('Keep Here Only', '여기에만 두기'), 'pack');
    strip.replaceChildren(...(!clash ? [] : [h('span', { className: 'code-clash' }, clash === 'GONE' ? t('The file is gone', '파일이 없어졌습니다') : t('The file was changed outside', '파일이 밖에서 바뀌었습니다')),
      ...(clash === 'GONE' ? [act('SAVE', t('Write It Again', '다시 쓰기'), 'save'), keepHere] : [act('RELOAD', t('Read Again', '다시 읽기'), 'refresh'), act('SAVE', t('Overwrite the File', '파일에 덮어쓰기'), 'save'), keepHere, act('IGNORE', t('Ignore', '무시'), 'close')])]));
  };

  // ─────────────── the panel at the side: finding, and how the page looks
  let sideKey = '';
  const found = h('div', { className: 'note-line', dataset: { testid: 'text-found' } });
  const syncFound = () => {
    const c = current();
    if (!v.find || !c) { found.textContent = ''; return; }
    const all = findAll(c.body, v.find, v);
    const at = all.indexOf(Math.min(c.anchor ?? 0, c.caret ?? 0));
    found.textContent = all.length ? `${at >= 0 ? `${at + 1} / ` : ''}${t(`${all.length} found`, `${all.length}개`)}` : t('Not found', '찾을 수 없음');
  };
  function syncSide(force = false) {
    side.classList.toggle('open', Boolean(state.side));
    if (!state.side) { sideKey = ''; return; }
    const c = current();
    const key = [c?.id, c?.name, c?.path, c?.indentation, v.find, v.replace, v.fontSize].join('|');
    if (!force && (key === sideKey || app.widgetActive(side))) { syncFound(); return; }
    sideKey = key;
    const set = (k, after = null) => (x) => { v[k] = x; keep(); after?.(); paint(); dress(); syncFound(); };
    const field = (k) => {
      const x = h('input', { type: 'text', className: 'text-field', value: v[k], spellcheck: false, dataset: { testid: `text-${k}` }, onInput: () => { v[k] = x.value; syncFound(); }, onKeydown: (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); run(k === 'find' ? 'text.find' : 'text.replace'); side.querySelector(`[data-testid=text-${k}]`)?.focus(); } else if (e.key === 'Escape') editor.focus();
      } });
      return x;
    };
    const pair = (...b) => h('div', { className: 'btn-pair' }, b);
    const check = (k, label, after) => toggle({ value: v[k], label, testid: `text-${k}`, onChange: set(k, after) });
    const number = (k, label, min, max) => row(label, numField({ value: v[k], int: true, min, max, step: 1, testid: `text-${k}`, onChange: set(k) }));
    side.replaceChildren(
      panel('text-find', t('Find & Replace', '찾기와 바꾸기'), [
        row(t('Find', '찾기'), field('find')), row(t('Replace', '바꾸기'), field('replace')), found,
        pair(button(t('Find Next', '다음 찾기'), () => run('text.find'), { icon: 'next', testid: 'text-find-next' }), button(t('Use Selected', '선택한 글'), () => run('text.find_set_selected'), { icon: 'eyedropper', testid: 'text-find-selected', title: t('Looks for the selected text', '선택한 글을 찾습니다') })),
        pair(button(t('Replace', '바꾸기'), () => run('text.replace'), { icon: 'convert', testid: 'text-replace-one' }), button(t('Replace All', '모두 바꾸기'), () => run('text.replace', { all: true }), { title: t('Replace all that is found', '찾은 것을 모두 바꿉니다'), icon: 'sync', testid: 'text-replace-all' })),
        check('matchCase', t('Match Case', '대소문자 구분')), check('wrap', t('Wrap Around', '끝에서 처음으로')), check('all', t('All Texts', '모든 텍스트')),
      ], { icon: 'search' }),
      panel('text-view', t('Text', '텍스트'), [
        ...(c ? [row(t('Name', '이름'), textField({ value: c.name, testid: 'text-name', onChange: (name) => { if (!name.trim() || name === c.name) return; c.name = name.trim(); step(t('Rename', '이름 바꾸기')); paint(); syncPick(); } })),
          ...(c.path ? [row(t('File', '파일'), h('span', { className: 'code-path', title: c.path }, c.path))] : []),
          row(t('Indentation', '들여쓰기'), select({ value: c.indentation ?? 'SPACES', options: [['SPACES', t('Spaces', '공백')], ['TABS', t('Tabs', '탭')]], testid: 'text-indentation', onChange: (x) => { c.indentation = x; step(t('Indentation', '들여쓰기')); } }))] : []),
        number('fontSize', t('Font Size', '글자 크기'), 8, 32), number('tabWidth', t('Tab Width', '탭 너비'), 2, 8),
        check('lineNumbers', t('Line Numbers', '줄 번호')), check('wordWrap', t('Word Wrap', '자동 줄 바꿈')), check('syntax', t('Syntax Colors', '구문 색')), check('lineHighlight', t('Highlight Line', '현재 줄 강조')),
        check('live', t('Live Script Nodes', '스크립트 노드 바로 갱신')), check('margin', t('Margin', '여백 선'), () => syncSide(true)), ...(v.margin ? [number('marginColumn', t('Margin Column', '여백 칸'), 1, 1024)] : []),
      ], { icon: 'ed-text' }),
      ...addonPanelSections(app, 'TEXT_EDITOR'));
    syncFound();
  }
  const openSide = () => { state.side = true; v.finding = false; syncSide(true); };
  const toggleSide = () => { state.side = !state.side; syncSide(true); };

  // ─────────────── the header
  const pickEl = h('span', { className: 'code-pick' });
  let pickKey = '';
  let watch = null;
  const syncPick = () => {
    const c = current();
    const key = JSON.stringify([c?.id, app.doc.texts.map((x) => x.name)]);
    if (key === pickKey) return;
    pickKey = key;
    pickEl.replaceChildren(select({ value: c?.id ?? '', options: app.doc.texts.map((x) => [x.id, x.name]), testid: 'text-pick', onChange: (id) => { take(); flush(); app.doc.activeText = id; editor.blur(); load(); syncPick(); syncSide(true); look(); } }));
    watch?.fit();
  };
  const flag = (k, en, ko, name) => ({ label: t(en, ko), icon: name, checked: Boolean(v[k]), testid: `text-view-${k}`, onClick: () => { v[k] = !v[k]; keep(); paint(); dress(); syncSide(true); } });
  const make = (name, body) => { run('text.new', { name, body }); syncPick(); };
  const named = (id, props, en, ko, name, shortcut = null) => item(id, props, { label: t(en, ko), icon: name, shortcut, testid: `${id}-${Object.values(props)[0]}` });
  const menus = [
    ['view', t('View', '보기'), () => [
      { label: t('Sidebar', '옆 패널'), icon: 'ed-properties', checked: Boolean(state.side), shortcut: 'Ctrl+T', testid: 'text-toggle-side', onClick: toggleSide }, null,
      flag('lineNumbers', 'Line Numbers', '줄 번호', 'levels'), flag('wordWrap', 'Word Wrap', '자동 줄 바꿈', 'line-break'), flag('syntax', 'Syntax Colors', '구문 색', 'color'), flag('lineHighlight', 'Highlight Line', '현재 줄 강조', 'select-row'), flag('margin', 'Margin', '여백 선', 'split-v'), null,
      { label: t('Zoom In', '크게'), icon: 'add', shortcut: 'Ctrl +', onClick: () => zoom(1) }, { label: t('Zoom Out', '작게'), icon: 'remove', shortcut: 'Ctrl −', onClick: () => zoom(-1) }, null,
      named('text.move', { type: 'FILE_TOP' }, 'Top of File', '글 처음으로', 'first', 'Ctrl Home'), named('text.move', { type: 'FILE_BOTTOM' }, 'Bottom of File', '글 끝으로', 'last', 'Ctrl End'),
      named('text.scroll', { lines: 10 }, 'Scroll Down', '아래로 넘기기', 'down'), named('text.scroll', { lines: -10 }, 'Scroll Up', '위로 넘기기', 'up'),
    ], 'eye'],
    ['text', t('Text', '텍스트'), () => [item('text.new'), item('text.open'), item('text.reload'), null, item('text.save'), item('text.save_as'), item('text.make_internal'), null, item('text.run_script'), item('text.update_shader'), item('text.to_3d_object'), named('text.to_3d_object', { split_lines: true }, 'To 3D Object, a Line Each', '3D 텍스트로 (줄마다)', 'text'), null, item('text.unlink')], 'ed-text'],
    ['edit', t('Edit', '편집'), () => [
      { label: t('Undo', '실행 취소'), icon: 'undo', shortcut: 'Ctrl Z', disabled: !ctx.history.canUndo && !dirty, onClick: () => { flush(); app.undo(); load(); } }, { label: t('Redo', '다시 실행'), icon: 'redo', shortcut: 'Ctrl Shift Z', disabled: !ctx.history.canRedo, onClick: () => { app.redo(); load(); } }, null,
      item('text.cut'), item('text.copy'), item('text.paste'), item('text.duplicate_line'), null, named('text.move_lines', { direction: 'UP' }, 'Move Lines Up', '줄 위로', 'up', 'Ctrl Shift ↑'), named('text.move_lines', { direction: 'DOWN' }, 'Move Lines Down', '줄 아래로', 'down', 'Ctrl Shift ↓'), null,
      item('text.start_find'), item('text.find'), item('text.replace'), item('text.replace_set_selected'), null, item('text.jump', {}, { run: ask }), item('text.jump_to_file_at_point'), item('text.autocomplete'), item('text.overwrite_toggle')], 'pencil'],
    ['select', t('Select', '선택'), () => [item('text.select_all'), item('text.select_line'), item('text.select_word'), null, ...[['LINE_BEGIN', 'To Line Begin', '줄 처음까지', 'Shift Home', 'first'], ['LINE_END', 'To Line End', '줄 끝까지', 'Shift End', 'last'], ['FILE_TOP', 'To Top', '글 처음까지', 'Ctrl Shift Home', 'up'], ['FILE_BOTTOM', 'To Bottom', '글 끝까지', 'Ctrl Shift End', 'down'], ['PREVIOUS_WORD', 'Previous Word', '앞 단어까지', 'Ctrl Shift ←', 'left'], ['NEXT_WORD', 'Next Word', '뒤 단어까지', 'Ctrl Shift →', 'right']].map(([type, en, ko, key, name]) => named('text.move_select', { type }, en, ko, name, key))], 'tool-select'],
    ['format', t('Format', '서식'), () => [item('text.indent'), item('text.unindent'), null, item('text.comment_toggle'), null, named('text.convert_whitespace', { type: 'SPACES' }, 'Whitespace to Spaces', '탭을 공백으로', 'convert'), named('text.convert_whitespace', { type: 'TABS' }, 'Whitespace to Tabs', '공백을 탭으로', 'sync')], 'text-style'],
    ['templates', t('Templates', '템플릿'), () => TEMPLATES.map(([name, en, ko, body]) => ({ label: t(en, ko), icon: 'template', testid: `text-template-${name}`, onClick: () => make(name, body) })), 'template'],
  ];
  load();
  syncSide();
  Object.defineProperty(ctx, 'textPage', { configurable: true, get: () => Math.max(1, Math.floor(editor.clientHeight / lineHigh()) - 1) });
  return {
    update() { if (!dirty) load(root.ownerDocument.activeElement !== editor); if (v.finding) openSide(); syncPick(); syncSide(); syncStrip(); },
    onKey(e) { const key = keyName(e); if (key === 'C-t') { toggleSide(); return true; } if (!KEYS[key] || !current()) return false; run(...KEYS[key]); return true; },
    header(hdr) {
      const head = headMenus('text', menus);
      hdr.append(...head.els, pickEl,
        h('button', { type: 'button', className: 'hdr-btn', title: t('New Python text', '새 Python 텍스트'), dataset: { testid: 'text-new' }, onClick: () => make(`script${app.doc.texts.length + 1}.py`, '') }, icon('new', 13), 'Py'),
        h('button', { type: 'button', className: 'hdr-btn', title: t('New JavaScript text', '새 JavaScript 텍스트'), dataset: { testid: 'text-new-js' }, onClick: () => make(`script${app.doc.texts.length + 1}.js`, SAMPLE_JS) }, icon('new', 13), 'JS'),
        h('span', { className: 'hdr-fill' }),
        h('button', { type: 'button', className: 'hdr-btn', title: t('Run script (Alt+P)', '스크립트 실행 (Alt+P)'), dataset: { testid: 'text-run' }, onClick: () => run('text.run_script') }, icon('run', 13), t('Run', '실행')));
      watch = head.watch(hdr);
      syncPick();
    },
    dispose() { take(); flush(); watch?.stop(); sized.disconnect(); root.ownerDocument.removeEventListener('selectionchange', moved); root.remove(); },
    api: { run: () => run('text.run_script'), op: run, setText: (body, name) => { const c = current(); if (!c) return; c.body = body; if (name) c.name = name; c.anchor = 0; c.caret = 0; load(); syncPick(); }, view: v, load, look, toggleSide },
  };
}
