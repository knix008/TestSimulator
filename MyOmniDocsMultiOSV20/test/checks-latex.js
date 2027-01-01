// The LaTeX editor: writing beside the preview, every command of its menus, its files (a document with the pictures
// and texts it takes in), other formats, the examples of the start page, and on the desktop typesetting for real.
// Loaded by test/checks.js; each check: [group, command id, what it shows, async fn, opts?].
export default function checks(h) {
  const { app, mod, expect, until, settle, sleep, exec, dialogBox, press, fill, fakeSave, fakeOpen, fakeClipboard, catchClipboardWrites, pngFile, WEB, DESKTOP, closeOffice, tr } = h;
  const IN_PAGE = { inPage: true }; const ON_DESKTOP = { desktop: true };
  const ed = () => app().activeEditor('latex');
  const desk = () => app().kinds.latex.desk;
  const same = (got, want, what = 'the text') => { const [a, b] = [JSON.stringify(got), JSON.stringify(want)]; expect(a === b, () => `${what} is ${a?.slice(0, 400)} instead of ${b?.slice(0, 400)}`); };
  const all = (q, el = document) => [...el.querySelectorAll(q)];
  const $ = (q, el = document) => el.querySelector(q);
  const text = () => ed().text;
  const popup = () => all('.dialog-overlay .popup').at(-1);
  const isOn = (side, tab) => app().panelState('latex')[side] === tab && app().state.settings[`${side}Open`];
  async function closeAll() { for (let i = 0; i < 5 && popup(); i += 1) { $('[data-dialog-button="cancel"], [data-dialog-button="close"]', popup())?.click(); await sleep(80); } expect(!popup(), 'a window stays open'); }
  const KO = '\\documentclass[11pt,a4paper]{article}\n\\usepackage[hangul]{kotex}\n';
  const doc = (body, head = '') => `${KO}${head}\n\\begin{document}\n${body}\n\\end{document}\n`;
  /** A plain article with this body; the caret where ‸ is (twice: a selection). Nothing is typeset by itself. */
  async function write(body = '‸', head = '') {
    desk().set({ buildOn: 'off', previewOn: true, previewPlace: 'beside' });
    if (!ed() || app().state.docs.filter((d) => d.editor).length > 1 || desk().doc.path !== 'main.tex' || !desk().project.draft) { await closeOffice(); await app().newOffice('latex'); await until(() => ed() && desk().project, 8000, 'the LaTeX editor'); }
    let t = body.includes('\\documentclass') ? body : doc(body, head); const p = t.indexOf('‸'); t = t.replace('‸', ''); const q = t.indexOf('‸'); t = t.replace('‸', '');
    const v = desk().view; v.replace(t); desk().learn(desk().doc); const a = Math.max(0, p); v.cm.dispatch({ selection: { anchor: a, head: q < 0 ? a : q } }); v.focus(); await settle(); return v;
  }
  /** An example of the start page, opened. */
  async function example(id, language = 'ko') { await closeOffice(); desk().set({ buildOn: 'off' }); await desk().newFromTemplate(id, { sample: id, language, title: '', author: '' }); await until(ed, 8000, id); await settle(); return ed(); }
  const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const body = () => { const l = text().split('\n'); return l.slice(l.indexOf('\\begin{document}') + 1, l.indexOf('\\end{document}')); };
  const caret = () => desk().view.caret();
  const pick = (from, to = from) => desk().view.cm.dispatch({ selection: { anchor: from, head: to } });
  const typeset = async (options) => { await until(() => !desk().project.busy, 60000, 'the typesetting before'); const r = await desk().build({ quiet: true, ...options }); expect(r, 'nothing was typeset'); return r; };
  const errors = (r) => r.notes.filter((n) => n.level === 'error').map((n) => `${n.file}:${n.line} ${n.text}`);
  const pdfText = async () => (await mod('/src/latex/engine.js')).ask('pdf_text', { pdf: desk().pdfNow().id }).value;
  const head = (b, n = 24) => String.fromCharCode(...b.slice(0, n));
  const words = (b) => new TextDecoder().decode(b);
  const b64 = (s) => { let t = ''; for (const b of new TextEncoder().encode(s)) t += String.fromCharCode(b); return btoa(t); };
  const out = []; const done = new Set();
  const add = (group, id, what, fn, opts) => { done.add(id); out.push([`latex ${group}`, id, what, fn, ...(opts ? [opts] : [])]); };
  /** What a command does to a text, and that one Undo takes it back. */
  const turns = (group, id, what, before, after, opts) => add(group, `tex.${id}`, what, async () => { await write(before); const was = text(); await exec(`tex.${id}`); await desk().lines; same(body().join('\n'), after); await exec('undo'); same(text(), was, 'the text after Undo'); }, opts);

  // ───────────────────────── writing
  add('writing', 'newLatex', 'an empty document: the text on the left, the preview on the right; typing, Undo and Redo', async () => {
    await closeOffice(); desk().set({ buildOn: 'off', previewOn: true, previewPlace: 'beside' }); await exec('newLatex'); const e = await until(ed, 8000, 'the editor');
    expect(text().includes('\\documentclass') && !e.dirty, 'not an empty document'); const [l, r] = [$('.tex-text', e.el), $('.tex-pane', e.el)].map((x) => x.getBoundingClientRect()); expect(l.width > 200 && r.width > 200 && l.right <= r.left + 12, () => `text to ${l.right}, preview from ${r.left}`);
    pick(text().indexOf('\\end{document}')); desk().view.insert('안녕하세요'); await settle(); expect(text().includes('안녕하세요') && e.dirty, 'not written'); await exec('undo'); expect(!text().includes('안녕하세요'), 'not taken back'); await exec('redo'); expect(text().includes('안녕하세요'), 'did not come again');
  });
  turns('writing', 'indentMore', 'indents the line', 'one‸', '  one'); turns('writing', 'indentLess', 'outdents it', '  one‸', 'one');
  turns('writing', 'lineUp', 'moves the line up', 'one\ntwo‸', 'two\none'); turns('writing', 'lineDown', 'moves it down', 'one‸\ntwo', 'two\none');
  turns('writing', 'lineCopy', 'copies it below', 'one‸\ntwo', 'one\none\ntwo'); turns('writing', 'lineDelete', 'deletes it', 'one‸\ntwo', 'two');
  turns('writing', 'promote', 'a heading goes a level up', '\\subsection{A‸}', '\\section{A}'); turns('writing', 'demote', 'and down', '\\section{A‸}', '\\subsection{A}');
  turns('writing', 'unwrap', 'the look around the word goes', 'a \\textbf{wo‸rd} b', 'a word b');
  add('writing', 'tex.nextSame', 'selects the next same word too', async () => { const v = await write('‸same‸ and same'); await exec('tex.nextSame'); same(v.cm.state.selection.ranges.length, 2, 'the number of selections'); });
  add('writing', 'tex.complete', 'shows what a command could be', async () => { const v = await write('\\sec‸'); await exec('tex.complete'); await until(() => $('.cm-tooltip-autocomplete li'), 4000, 'the list'); v.cm.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  const LONG = '\\begin{itemize}‸\n\\item a\n\\item b\n\\end{itemize}\n\\section{A}\nx\n\\section{B}\ny'; const folded = () => all('.cm-foldPlaceholder', desk().view.cm.dom).length;
  for (const [id, back, what] of [['fold', 'unfold', 'folds the environment'], ['foldAll', 'unfoldAll', 'folds everything']]) {
    add('writing', `tex.${id}`, what, async () => { await write(LONG); await exec(`tex.${id}`); expect(folded() > 0, 'nothing is folded'); await exec(`tex.${back}`); });
    add('writing', `tex.${back}`, 'and it opens again', async () => { await write(LONG); await exec(`tex.${id}`); await exec(`tex.${back}`); same(folded(), 0, 'the folded places'); });
  }
  turns('writing', 'tidy', 'indents what stands in an environment', '\\begin{itemize}\n\\item a‸\n\\end{itemize}', '\\begin{itemize}\n  \\item a\n\\end{itemize}');
  add('writing', 'tex.removeComments', 'every comment goes', async () => { await write('a % gone\nb‸'); const work = exec('tex.removeComments'); const yes = await Promise.race([work.then(() => null), until(() => popup() && $('[data-dialog-button="yes"], [data-dialog-button="ok"]', popup()), 4000, 'the question')]); yes?.click(); await work; expect(!text().includes('gone') && text().includes('a'), text()); }, IN_PAGE);
  add('writing', 'tex.goTo', 'goes to a line', async () => { await write('a\nb\nc‸'); const work = exec('tex.goTo'); const box = await dialogBox(); fill(box, { line: 1 }); press(box, 'ok'); await work; same(caret().line, 1, 'the line'); }, IN_PAGE);
  add('writing', 'tex.openTarget', 'from a reference to its label', async () => { await write('\\section{A}\\label{sec:a}\nx\nsee \\ref{sec:‸a}'); await exec('tex.openTarget'); await until(() => caret().text.includes('\\label'), 4000, 'the label'); });
  add('writing', 'replace', 'finds and replaces, in the panel on the left', async () => {
    await write('one two one‸'); await exec('replace'); await until(() => isOn('left', 'find'), 3000, 'the panel'); same(await app().kinds.latex.replaceAll('one', 'six', {}), 2, 'the number replaced'); same(body(), ['six two six'], 'the lines');
    await exec('undo'); same(body(), ['one two one'], 'the lines after Undo'); await app().kinds.latex.find('two'); await exec('findNext'); same(desk().view.selection(), 'two', 'what is found');
  });
  add('writing', 'selectAll', 'selects the whole text', async () => { await write('a'); await exec('selectAll'); same(desk().view.selection(), text(), 'the selection'); });
  add('writing', 'cut', 'cuts, copies and pastes words', async () => {
    const v = await write('one two‸'); const at = text().indexOf('one'); const c = catchClipboardWrites(); const own = navigator.clipboard.writeText; const put = []; navigator.clipboard.writeText = async (t) => { put.push(t); };
    try { pick(at, at + 3); await exec('copy'); await until(() => put.includes('one') || c.written.some((w) => w['text/plain'] === 'one') , 3000, 'the copy'); await exec('cut'); await until(() => !text().includes('one'), 3000, 'the cut'); } finally { c.restore(); navigator.clipboard.writeText = own; }
    const back = fakeClipboard('six'); try { v.focus(); await exec('paste'); await until(() => text().includes('six two'), 3000, 'the paste'); } finally { back(); }
  }, WEB);
  add('writing', 'pasteText', 'words with a table from another program come in as LaTeX or as text', async () => { await write('‸'); const back = fakeClipboard('plain words', '<p><b>plain</b> words</p>'); try { await exec('pasteText'); await until(() => /plain\W+words/.test(text()) || text().includes('plain words'), 3000, 'the words'); } finally { back(); } }, WEB);

  // ───────────────────────── what the menus put in
  const list = Object.keys(app().commands);
  for (const id of list.filter((x) => x.startsWith('tex.i_') && !['tex.i_table', 'tex.i_picture'].includes(x))) add('inserting', id, 'puts it in at the caret; one Undo takes it out', async () => {
    await write('a\n\n‸\n\nb'); const was = text(); const work = exec(id); await Promise.race([work, sleep(700)]); if (popup()) { await closeAll(); return; }
    await work; await desk().lines; if (text() === was) { // what works on words
      await write('a ‸word‸ b'); const before = text(); await exec(id); await desk().lines; expect(text() !== before || $('.menu-layer'), 'it does nothing'); return;
    }
    const now = text(); expect((now.match(/\\begin\{/g) ?? []).length === (now.match(/\\end\{/g) ?? []).length, () => `an environment is not closed: ${body().join('\n')}`);
  }, IN_PAGE);
  for (const id of list.filter((x) => x.startsWith('tex.size_'))) add('inserting', id, 'the words in this size', async () => { await write('‸word‸'); await exec(id); expect(text().includes(`{\\${id.slice(9)} word}`), body().join('\n')); });
  for (const id of ['colors', 'greek', 'relations', 'arrows']) add('inserting', `tex.${id}`, 'shows what there is to choose from, and puts it in', async () => {
    await write(id === 'colors' ? '‸word‸' : '$‸$'); const was = text(); const work = app().commands[`tex.${id}`].run($('#toolbar')); const b = await until(() => { const l = all('.menu-layer button:not([disabled])'); return l.length > 5 && l; }, 4000, 'the menu'); b[2].click(); await work; await until(() => text() !== was, 3000, 'the change'); await desk().lines;
  }, IN_PAGE);
  add('inserting', 'tex.tableGrid', 'a table of the size pointed at', async () => { await write('‸'); const work = app().commands['tex.tableGrid'].run($('#toolbar')); const b = await until(() => $('.table-grid [data-r="2"][data-c="3"]'), 4000, 'the grid'); for (const k of ['pointerdown', 'pointermove', 'pointerup', 'click']) b.dispatchEvent(new PointerEvent(k, { bubbles: true, cancelable: true, button: 0, clientX: b.getBoundingClientRect().x + 4, clientY: b.getBoundingClientRect().y + 4 })); await work; await until(() => /\\begin\{tabular\}\{lll\}/.test(text()), 4000, 'the table'); }, IN_PAGE);
  add('inserting', 'tex.symbols', 'the table of characters', async () => { await write('‸'); const work = exec('tex.symbols'); await until(popup, 4000, 'the window'); await closeAll(); await work; }, IN_PAGE);
  add('inserting', 'tex.addSource', 'a source of the bibliography', async () => { await write('‸'); const work = exec('tex.addSource'); await until(popup, 4000, 'the window'); expect(all('input', popup()).length > 3, 'no fields'); await closeAll(); await work; }, IN_PAGE);
  add('inserting', 'tex.i_picture', 'a picture from a file: it is kept beside the document, with its package', async () => { await write('‸'); fakeOpen([await pngFile()]); await exec('tex.i_picture'); await until(() => /\\includegraphics/.test(text()), 8000, 'the picture'); await desk().lines; expect(/\\usepackage(\[[^\]]*\])?\{[^}]*graphicx/.test(text()), 'no package'); expect(desk().project.files.some((f) => /\.png$/.test(f.path)), 'no file'); }, WEB);
  add('inserting', 'tex.replacePicture', 'another picture in its place', async () => {
    await write('\\includegraphics{figures/on‸e}', '\\usepackage{graphicx}\n'); const file = await pngFile(); fakeOpen([new File([file], 'second.png', { type: 'image/png' })]); await exec('tex.replacePicture'); await until(() => /\\includegraphics.*second/.test(text()), 8000, 'the other picture');
  }, WEB);
  add('inserting', 'tex.packageSettings', 'the package the caret is on', async () => { await write('x', '\\usepackage{booktabs}\n'); pick(text().indexOf('booktabs') + 2); await settle(); const work = exec('tex.packageSettings'); await until(popup, 4000, 'the window'); await closeAll(); await work; }, IN_PAGE);

  // ───────────────────────── tables and formulas
  const TABLE = '\\begin{tabular}{lr}\n  a‸ & 1 \\\\\n  b & 2 \\\\\n\\end{tabular}'; const rows = () => (text().match(/\\\\/g) ?? []).length; const columns = () => /\\begin\{tabular\}\{([lrc]+)\}/.exec(text())?.[1].length;
  for (const [id, r, c, what] of [['rowAdd', 3, 2, 'a row more'], ['colAdd', 2, 3, 'a column more'], ['rowDrop', 1, 2, 'a row less'], ['colDrop', 2, 1, 'a column less']]) add('tables', `tex.${id}`, what, async () => { await write(TABLE); await exec(`tex.${id}`); same([rows(), columns()], [r, c], 'rows and columns'); await exec('undo'); same([rows(), columns()], [2, 2], 'rows and columns after Undo'); });
  add('tables', 'tex.tidyTable', 'the & stand under each other', async () => { await write('\\begin{tabular}{lr}\na‸ & 1 \\\\\nlonger & 22 \\\\\n\\end{tabular}'); await exec('tex.tidyTable'); const l = text().split('\n').filter((x) => x.includes('&')); same(new Set(l.map((x) => x.indexOf('&'))).size, 1, 'the number of places of &'); });
  add('tables', 'tex.editTable', 'its window shows the cells', async () => { await write(TABLE); const work = exec('tex.editTable'); await until(popup, 4000, 'the window'); expect(all('input, [contenteditable]', popup()).some((x) => (x.value ?? x.textContent) === 'a'), 'the cells are not in it'); await closeAll(); await work; }, IN_PAGE);
  add('tables', 'tex.i_table', 'the window makes a new table', async () => { await write('‸'); const work = exec('tex.i_table'); await until(popup, 4000, 'the window'); press(popup(), 'ok'); await work; await until(() => /\\begin\{tabular/.test(text()), 4000, 'the table'); }, IN_PAGE);
  add('formulas', 'tex.editFormula', 'the formula at the caret in its own editor, changed and put back', async () => {
    await write('$x‸^2$'); const work = exec('tex.editFormula'); const w = await until(() => $('.formula-dialog')?.__formula && $('.formula-dialog'), 8000, 'the formula editor'); same(w.__formula.tex.replace(/[\s{}]/g, ''), 'x^2', 'the formula'); const t = await until(() => $('.fe-type'), 3000, 'the field');
    t.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true })); for (const c of '+1') { t.value = c; t.dispatchEvent(new InputEvent('input', { bubbles: true, data: c })); } press(w, 'ok'); await work; await until(() => /\+1\$/.test(text()), 4000, 'the change');
  }, IN_PAGE);

  // ───────────────────────── the frame
  for (const [id, side, tab] of [['bibliographyPanel', 'right', 'sources'], ['history', 'bottom', 'history'], ['stats', 'bottom', 'stats'], ['showLog', 'bottom', 'log']]) add('panels', `tex.${id}`, 'opens its panel', async () => { await write('words'); await exec(`tex.${id}`); await until(() => isOn(side, tab), 3000, 'the panel'); expect($(`#${side}-panel`).textContent.trim().length > 3, 'it is empty'); });
  for (const [id, key, look] of [['spellcheck', 'spellcheck'], ['wrap', 'wrap', () => desk().view.cm.lineWrapping], ['lineNumbers', 'lineNumbers', () => Boolean($('.cm-lineNumbers', ed().el)?.offsetWidth)], ['preview', 'previewOn', () => $('.tex-pane', ed().el).offsetWidth > 50]]) add('panels', `tex.${id}`, 'switches it on and off', async () => { await write('words'); const was = desk().settings[key]; const seen = look?.(); await exec(`tex.${id}`); await sleep(80); same(desk().settings[key], !was, 'the setting'); if (look) same(look(), !seen, 'what is seen'); await exec(`tex.${id}`); await sleep(50); same(desk().settings[key], was, 'the setting again'); });
  for (const id of ['settings', 'packages', 'engineSettings']) add('panels', `tex.${id}`, 'opens its window', async () => { await write('x'); const work = exec(`tex.${id}`); await until(popup, 5000, 'the window'); await sleep(200); await closeAll(); await Promise.race([work, sleep(500)]); }, id === 'settings' ? IN_PAGE : { ...IN_PAGE, ...ON_DESKTOP });
  add('panels', 'leftPanel', 'every panel, Korean and English: nothing is cut off at 240 px', async () => {
    const a = app(); const was = { ...a.state.settings }; const set = (v) => a.updateSettings(v, { quiet: true }); const wrong = []; await example('thesis');
    try { for (const language of ['ko', 'en']) { set({ language, leftOpen: true, rightOpen: true, bottomOpen: true, leftWidth: 240, rightWidth: 240 }); await settle();
      for (const side of ['left', 'right', 'bottom']) for (const tab of all(`#${side}-panel [data-panel-tab]`).map((x) => x.dataset.panelTab.split(':').at(-1))) { desk().panel(side, tab); await sleep(40); const p = $(`#${side}-panel`); const r = p.getBoundingClientRect(); for (const x of all('button, input, select, .nav-title', p)) { const q = x.getBoundingClientRect(); if (q.width && !x.closest('.hscroll, [data-panel-tab]') && q.right > r.right + 1) wrong.push(`${language} ${side} ${tab}: ${x.title || x.textContent || x.className}`); } }
    } } finally { set({ language: was.language, leftOpen: was.leftOpen, rightOpen: was.rightOpen, bottomOpen: was.bottomOpen, leftWidth: was.leftWidth, rightWidth: was.rightWidth }); await closeOffice(); }
    same(wrong.slice(0, 6), [], 'what is cut off');
  });
  add('panels', 'tex.mainFile', 'this file is typeset; once more: it is found automatically', async () => { await write('x'); await exec('tex.mainFile'); same(desk().project.own.main, 'main.tex', 'the main file'); await exec('tex.mainFile'); same(desk().project.own.main, undefined, 'the main file'); });
  for (const [id, what] of [['problemNext', 'goes to what is wrong before anything is typeset'], ['problemPrev', 'and back']]) add('panels', `tex.${id}`, what, async () => { await write('‸x\n\n\\ref{nothing}\n\ny\n\n\\ref{none}'); await until(() => desk().problems().length > 1, 4000, 'the problems'); await exec(`tex.${id}`); await sleep(60); expect(caret().text.includes('\\ref'), `the caret is on “${caret().text}”`); });
  add('panels', 'tex.rowAdd', 'the menu of the right button has only what fits the place, no picture twice', async () => {
    const at = async (words_) => { const v = await write(words_); const c = v.cm.coordsAtPos(v.cm.state.selection.main.head); v.cm.contentDOM.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: c.left + 1, clientY: c.top + 6 })); await until(() => $('.menu-layer button'), 4000, 'the menu'); await sleep(60); const l = all('.menu-layer button'); const n = l.map((b) => b.title || b.textContent.trim()); expect(l.every((b) => !b.disabled), 'a command that cannot be used'); same(new Set(n).size, n.length, 'the number of different commands'); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await sleep(60); return n.join(','); };
    const name = (id) => desk().commands[id].label.replace('…', ''); const cell = await at('\\begin{tabular}{l}\n  a‸ \\\\\n\\end{tabular}'); const math = await at('$x‸$'); const plain = await at('word‸'); expect(cell.includes(name('rowAdd')) && !plain.includes(name('rowAdd')), `${cell} — ${plain}`); expect(math.includes(name('editFormula')) && !plain.includes(name('editFormula')), math);
  }, WEB);
  add('panels', 'newMenu', 'the menus have a picture for each row, none twice, and at most 18 rows', async () => {
    const wrong = []; const walk = (l, name) => { const r = l.filter((x) => x && x !== 'sep' && x.label); if (r.length > 18 && !r.every((x) => x.icon?.startsWith?.('sign:'))) wrong.push(`${name}: ${r.length} rows`); const seen = new Set(); for (const x of r) { if (!x.icon) wrong.push(`${name}: ${x.label} has no picture`); else if (seen.has(x.icon)) wrong.push(`${name}: ${x.icon} twice (${x.label})`); seen.add(x.icon); if (x.items) walk(x.items, `${name} › ${x.label}`); } };
    await write('x'); for (const [name, l] of Object.entries(app().kinds.latex.menus())) walk(l.map((x) => (typeof x === 'string' && x !== 'sep' ? { ...app().commands[x] } : x)), name); same(wrong.slice(0, 8), [], 'what is wrong');
  });

  // ───────────────────────── files and other formats
  add('files', 'home', 'the quick actions fill their rows at every width', async () => {
    await closeOffice(); app().showStartPage(); const grid = await until(() => $('#start-page .start-actions'), 8000, 'the quick actions'); const wrong = []; const body_ = grid.parentElement;
    try { for (const w of [280, 440, 600, 760, 1000, 1300]) { body_.style.width = `${w}px`; await frame(); const n = new Map(); for (const x of grid.children) { const y = x.offsetTop; n.set(y, (n.get(y) ?? 0) + 1); } if (new Set(n.values()).size !== 1) wrong.push(`${w} px: ${[...n.values()]}`); } } finally { body_.style.width = ''; } same(wrong, [], 'the rows that are not full');
  });
  add('files', 'newLatexExample', 'the window of the templates, with a title and an author', async () => { await closeOffice(); const work = exec('newLatexExample'); const box = await until(popup, 5000, 'the window'); expect(all('[data-sample], .template-tile, [role="option"]', box).length > 40, 'fewer than all'); await closeAll(); await work; }, IN_PAGE);
  add('files', 'tex.new', 'the same from the menu of files', async () => { const work = exec('tex.new'); await until(popup, 5000, 'the window'); await closeAll(); await work; const d = await desk().newFromTemplate('', { sample: 'article', language: 'ko', title: '시험 & 문서', author: '홍길동' }); expect(d && text().includes('시험 \\& 문서') && text().includes('홍길동'), text().slice(0, 500)); await closeOffice(); }, IN_PAGE);
  add('files', 'home', 'the start page has 20 examples with their pictures, in full rows; one opens', async () => {
    await closeOffice(); app().showStartPage(); const tiles = await until(() => { const l = all('.start-card-latexExamples .template-tile'); return l.length && l; }, 8000, 'the card'); same(tiles.length, 20, 'the number of examples'); const lines = new Map(); for (const x of tiles) { const y = Math.round(x.getBoundingClientRect().top); lines.set(y, (lines.get(y) ?? 0) + 1); } same(new Set(lines.values()).size, 1, 'the number of different lengths of rows');
    const { sampleThumb, latexExamples } = await mod('/src/latex/samples.js'); const bad = []; for (const x of await latexExamples()) { const r = await fetch(new URL(sampleThumb(x.id), location.origin + location.pathname)); if (!r.ok) bad.push(x.id); } same(bad, [], 'the examples without a picture');
    tiles[0].click(); await until(ed, 10000, 'the example'); await until(() => text().includes('\\begin{document}'), 4000, 'its text'); expect(!ed().dirty, 'it counts as changed'); await closeOffice();
  });
  add('files', 'home', 'each of the 20 examples opens in both languages, with all its files and nothing wrong in it', async () => {
    const { latexExamples } = await mod('/src/latex/samples.js'); const bad = []; const a = app(); const { transition } = a.state.settings; a.updateSettings({ transition: 'none' }, { quiet: true });
    for (const { id } of await latexExamples()) for (const language of ['ko', 'en']) { await example(id, language); const { files } = (await desk().project.info(), desk().samples.samples.find((s) => s.id === id)); for (const f of files) if (!desk().project.has(f)) bad.push(`${id} ${language}: no ${f}`); await sleep(20); const p = desk().problems().filter((x) => x.level === 'error'); if (p.length) bad.push(`${id} ${language}: ${p[0].code ?? p[0].text}`); if (language === 'en' && /[가-힣]/.test(text().slice(0, 3000)) && !/kotex/.test(text())) bad.push(`${id}: Korean in the English one`); }
    await closeOffice(); a.updateSettings({ transition }, { quiet: true }); same(bad.slice(0, 6), [], 'what is wrong');
  });
  add('files', 'tex.newFile', 'a new text in the document; the first one takes it in', async () => { await write('x'); const work = exec('tex.newFile'); const box = await dialogBox(); fill(box, { name: 'chapter' }); press(box, 'ok'); await work; await until(() => desk().doc?.path === 'chapter.tex', 5000, 'the file'); await closeOffice(); }, IN_PAGE);
  add('files', 'saveAs', 'a document alone is saved as its text; with pictures the browser gives a ZIP', async () => {
    const s = fakeSave(); try { await write('saved words'); await exec('saveAs'); await until(() => s.saved.length, 5000, 'the file'); await until(() => s.saved.at(-1).chunks.length, 3000, 'its bytes'); expect(/\.tex$/.test(s.saved.at(-1).name) && words(s.bytes(s.saved.at(-1))).includes('saved words'), s.saved.at(-1).name); expect(!ed().dirty, 'still to be saved'); await closeOffice(); } finally { s.restore(); }
  }, WEB);
  for (const [id, start, has] of [['exportDocx', 'PK'], ['exportHtml', '<!', 'Second'], ['exportMd', '#', '**bold**'], ['exportTxt', '', 'Second'], ['exportZip', 'PK'], ['exportPdf', '%PDF']]) add('files', `tex.${id}`, 'saves the document in this format', async () => {
    await write('\\section{Title}\nWords \\textbf{bold} $x^2$.\n\nSecond part.'); const s = fakeSave(); try { await exec(`tex.${id}`); await until(() => s.saved.length && s.saved[0].chunks.length, 60000, 'the file'); const b = s.bytes(s.saved[0]); expect(b.length > 20 && head(b).startsWith(start) && (!has || words(b).includes(has)), () => `${s.saved[0].name}: ${words(b).slice(0, 300)}`); if (!start) expect(!/\\(section|textbf)/.test(words(b)), words(b)); } finally { s.restore(); }
  }, WEB);
  add('files', 'md.toLatex', 'a Markdown text becomes a LaTeX document', async () => { await closeOffice(); desk().set({ buildOn: 'off' }); await app().newOffice('markdown'); const m = await until(() => app().activeEditor('markdown'), 5000, 'the Markdown editor'); m.swap('# Head\n\n**bold** words\n\n- a\n- b\n\n| x | y |\n|---|---|\n| 1 | 2 |\n', [0, 0]); await exec('md.toLatex'); await until(ed, 8000, 'the document'); for (const w of ['\\textbf{bold}', '\\item a', '\\begin{tab', 'Head']) expect(text().includes(w), `no ${w}: ${text()}`); await closeOffice(); });
  add('files', 'app.convert', 'LaTeX becomes every other format and a Word text becomes LaTeX', async () => {
    const { convertBytes, TARGETS } = await mod('/src/suite/convert.js'); const bad = []; const given = b64(doc('\\section{Report}\nFirst words.\n\n\\begin{tabular}{lr}a & 1 \\\\ b & 2\\end{tabular}'));
    for (const ext of TARGETS.latex.filter((x) => x !== 'pdf' || !DESKTOP)) { const r = await convertBytes('report.tex', given, ext).catch((e) => { bad.push(`${ext}: ${e.message ?? e}`); return ''; }); if (r.length < 8) bad.push(`${ext} is empty`); }
    const word = await convertBytes('a.html', b64('<h1>Report</h1><p>First <b>words</b>.</p>'), 'docx'); const back = atob(await convertBytes('a.docx', word, 'tex')); expect(back.includes('\\documentclass') && back.includes('\\textbf{words}'), back); same(bad, [], 'what is wrong');
  });
  add('files', 'recoverDocs', 'an unsaved document is brought back with its pictures', async () => {
    await write('kept words\n\n‸'); const l = await desk().takePictures([DESKTOP ? { name: 'square.png', file: await pngFile() } : { file: await pngFile() }]); desk().putPictures(l); await desk().lines; const kept = JSON.parse(JSON.stringify(await desk().pack(ed().doc))); await closeOffice(); await desk().openModel(await desk().unpack(kept), 'again'); await until(ed, 5000, 'the document'); expect(text().includes('kept words') && desk().project.files.some((f) => /\.png$/.test(f.path)), 'not all of it'); await closeOffice();
  });

  // ───────────────────────── what every editor has
  add('together', 'spelling', 'only the words are looked at, not the commands', async () => { const { wordLines } = await mod('/src/latex/words.js'); const l = wordLines('\\section{Title}\nSome \\textbf{bold} words $x^2$ \\ref{sec:a}.\n% remark'); const t = l.map((x) => x.text).join('\n'); expect(t.includes('Title') && t.includes('words') && !/textbf|section|sec:a/.test(t), t); });
  add('together', 'ai.rewrite', 'the answer stands in place of the selected words', async () => {
    await write('‸one two‸ three'); const s = app().extras; app().updateSettings({ aiKind: 'local', aiUrl: `${String(globalThis.__fakeServer).replace(/\/?$/, '/')}__fake/ai`, aiModel: 'fake-model' }, { quiet: true }); await exec('ai.rewrite'); await until(() => !s.ai.ai.busy, 10000, 'the answer'); expect(!s.ai.ai.error && s.ai.ai.answer, s.ai.ai.error); expect(await s.ai.insertAnswer(), 'nothing was put in'); await settle(); expect(/[Rr]ewritten/.test(text()) && text().includes('three') && text().includes('\\end{document}'), body().join('\n')); await exec('undo'); expect(text().includes('one two three'), 'not taken back');
  });
  add('together', 'zoomIn', 'the letters grow, and shrink again', async () => { await write('x'); const was = desk().settings.editorSize; await exec('zoomIn'); expect(desk().settings.editorSize > was, 'not larger'); await exec('zoomOut'); same(desk().settings.editorSize, was, 'the size'); });
  add('together', 'themeMenu', 'dark: the text can be read', async () => {
    const a = app(); const was = a.state.settings.theme; await write('\\section{Head}\nwords % remark\n$x^2$'); try { a.updateSettings({ theme: 'dark' }, { quiet: true }); await sleep(150); const lum = (c) => { const m = c.match(/[\d.]+/g).map(Number); return (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255; }; const wrong = [];
      for (const x of all('.cm-line, .cm-line span', ed().el)) { if (!x.textContent.trim()) continue; let b = x; while (b && !/^rgb\(/.test(getComputedStyle(b).backgroundColor)) b = b.parentElement; if (Math.abs(lum(getComputedStyle(x).color) - lum(b ? getComputedStyle(b).backgroundColor : 'rgb(255,255,255)')) < 0.25) wrong.push(x.textContent.slice(0, 20)); } same(wrong, [], 'what cannot be read'); } finally { a.updateSettings({ theme: was }, { quiet: true }); }
  });

  // ───────────────────────── the preview
  add('preview', 'tex.build', 'the browser shows the document as a page', async () => { await write('\\section{Head}\nShown words.'); await exec('tex.build'); await until(() => $('.preview-web')?.srcdoc.includes('Shown words'), 8000, 'the page'); }, WEB);
  add('preview', 'tex.previewFull', 'the preview over the whole window and back with Esc; its edge has a marker to drag', async () => {
    await write('x'); const pane = $('.tex-pane', ed().el); const split = $('.tex-split', ed().el); expect(split.offsetWidth >= 8 && getComputedStyle(split, '::after').height === '30px', 'no marker on the edge');
    const was = desk().settings.previewShare; const r = split.getBoundingClientRect(); const own = split.setPointerCapture; split.setPointerCapture = () => {}; const at = (type, x) => split.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: r.top + 50, pointerId: 1 })); const before = pane.offsetWidth; at('pointerdown', r.left); at('pointermove', r.left + 60); at('pointerup', r.left + 60); split.setPointerCapture = own; expect(pane.offsetWidth < before - 30, 'dragging changes nothing'); desk().set({ previewShare: was });
    expect($('#toolbar [data-command="tex.previewFull"]'), 'no button in the toolbar'); const width = pane.offsetWidth; const covers = () => { const b = pane.getBoundingClientRect(); return b.left <= 0 && b.top <= 0 && b.right >= innerWidth - 1 && b.bottom >= innerHeight - 1 && [[20, 8], [innerWidth - 20, innerHeight - 8], [innerWidth / 2, innerHeight / 2]].every(([x, y]) => pane.contains(document.elementFromPoint(x, y))); };
    const esc = () => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await exec('tex.previewFull'); await until(covers, 4000, 'the preview over everything'); esc(); await until(() => !desk().preview.isFull && Math.abs(pane.offsetWidth - width) < 3, 4000, 'the pane as it was');
    $('.preview-bar [data-pv="full"]', pane).click(); await until(covers, 4000, 'the button of the bar'); app().showStartPage(); await until(() => !desk().preview.isFull, 4000, 'the end on the start page');
  });
  add('preview', 'tex.previewWindow', 'the preview in a window of its own, and back', async () => { await write('x'); if (!DESKTOP) { const own = globalThis.open; globalThis.open = () => null; try { await exec('tex.previewWindow'); } finally { globalThis.open = own; desk().set({ previewPlace: 'beside' }); } return; } await exec('tex.previewWindow'); await until(() => $('.tex-pane', ed().el).offsetWidth < 50, 8000, 'the pane closed'); await sleep(800); await exec('tex.previewWindow'); await until(() => $('.tex-pane', ed().el).offsetWidth > 50, 8000, 'the pane again'); });
  add('typesetting', 'tex.build', 'a Korean document becomes pages with its words in them', async () => { await write('안녕하세요, \\textbf{세계}!\n\\[ a^2+b^2=c^2 \\]'); await exec('tex.build'); await until(() => !desk().project.busy && desk().pdfNow(), 60000, 'the pages'); expect((await pdfText()).includes('안녕하세요'), await pdfText()); await until(() => $('.tex-pane canvas, .tex-pane img'), 8000, 'the preview'); }, ON_DESKTOP);
  add('typesetting', 'tex.buildAgain', 'from the beginning, with the Korean package put in when it is missing', async () => { await write('\\documentclass{article}\n\\begin{document}\n한글입니다.\n\\end{document}\n'); const r = await typeset({ clean: true }); same(errors(r), [], 'the errors'); expect(text().includes('kotex'), text()); expect((await pdfText()).includes('한글입니다'), await pdfText()); await exec('tex.buildAgain'); await until(() => !desk().project.busy, 60000, 'the end'); }, ON_DESKTOP);
  add('typesetting', 'tex.buildStop', 'it stops when asked', async () => { await write('\\newcount\\n\\loop\\advance\\n by 1 \\ifnum\\n>0 \\n=1 \\repeat'); const work = desk().build({ quiet: true }); await until(() => desk().project.busy, 8000, 'the beginning'); await sleep(700); await exec('tex.buildStop'); const r = await work; expect(!r || r.cancelled || !r.ok, 'it went on'); expect(!desk().project.busy, 'busy'); }, ON_DESKTOP);
  add('typesetting', 'tex.problemNext', 'a mistake is named with its line', async () => { await write('first\n\n\\undefinedthing\n'); const r = await typeset(); const e = r.notes.find((n) => n.level === 'error'); expect(e, 'no error'); same(e.line, text().slice(0, text().indexOf('\\undefinedthing')).split('\n').length, 'the line'); }, ON_DESKTOP);
  add('typesetting', 'tex.syncForward', 'the text and the pages find each other', async () => { await write('first\n\nsecond part here‸.\n\nthird'); await typeset(); expect(desk().project.pdf?.sync, 'there is no map of the pages'); await exec('tex.syncForward'); pick(0); let line = 0; for (let y = 0.08; y < 0.3 && !line; y += 0.01) { await desk().syncBack(0, 200, 842 * y); if (/first|second|third/.test(caret().text)) line = caret().line; } expect(line > 3, `line ${line}`); }, ON_DESKTOP);
  const paged = async () => { await write('one\n\\newpage\ntwo'); await typeset(); await until(() => $('.tex-pane .page'), 8000, 'the pages'); $('.tex-pane .page').dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); return until(() => desk().pager, 4000, 'the preview'); };
  add('typesetting', 'tex.twoPages', 'the pages side by side', async () => { const v = await paged(); await exec('tex.twoPages'); same(v.across, 2, 'the pages side by side'); await exec('tex.onePage'); }, ON_DESKTOP);
  add('typesetting', 'tex.onePage', 'and one by one', async () => { const v = await paged(); await exec('tex.onePage'); same(v.across, 1, 'the pages side by side'); }, ON_DESKTOP);
  add('typesetting', 'tex.areaSelect', 'an area of a page can be drawn', async () => { const v = await paged(); await exec('tex.areaSelect'); same(v.areaMode, true, 'the mode'); v.choose({ page: 0, box: [100, 100, 200, 160] }); expect(v.area, 'no area'); await exec('tex.areaSelect'); same(v.areaMode, false, 'the mode'); }, ON_DESKTOP);
  add('typesetting', 'tex.areaSave', 'the area becomes a picture', async () => { const v = await paged(); v.choose({ page: 0, box: [100, 100, 200, 160] }); await settle(); expect(app().commands['tex.areaSave'].enabled(), 'it cannot be saved'); const c = await v.crop(); expect(c.width > 100 && c.height > 60, `${c.width} × ${c.height}`); v.choose(null); }, ON_DESKTOP);
  for (const [id, call, start, args] of [['exportPs', 'pdf_ps', '%!PS-Adobe-3.0', {}], ['exportEps', 'pdf_eps', '%!PS-Adobe-3.0 EPSF', { page: 0 }], ['exportPng', 'pdf_page', '\x89PNG', { page: 0, scale: 1 }]]) add('typesetting', `tex.${id}`, 'the typeset pages in this format', async () => { await write('words $x^2$'); await typeset(); expect(app().commands[`tex.${id}`].enabled(), 'it cannot be used'); const { data } = (await mod('/src/latex/engine.js')).ask(call, { pdf: desk().pdfNow().id, ...args }); expect(head(data).startsWith(start), head(data)); }, ON_DESKTOP);
  add('typesetting', 'tex.fonts', 'the fonts of the computer, one chosen for the document', async () => { await write('Words‸'); const work = exec('tex.fonts'); const f = await until(() => $('.fonts-dialog [data-font]'), 20000, 'the fonts'); f.click(); press($('.fonts-dialog'), 'ok'); await work; await until(() => text().includes('\\setmainfont'), 5000, 'the font'); }, { ...IN_PAGE, ...ON_DESKTOP });
  add('typesetting', 'exportPdf', 'a file on the disk, with the texts and the pictures beside it, becomes a PDF', async () => { await example('article'); const r = await typeset(); same(errors(r), [], 'the errors'); const t = await pdfText(); expect(!/\?\?/.test(t), 'a reference is missing'); const plan = await app().kinds.latex.printPlan(); expect(plan.pages >= 1 && plan.html.includes('data:image/png'), 'nothing to print'); await closeOffice(); }, ON_DESKTOP);
  add('files', 'tex.openFolder', 'a folder with a document', async () => { await write('folder words'); const { root } = desk().project; await desk().project.write('main.tex', new TextEncoder().encode(text())); await closeOffice(); await sleep(200); expect(app().commands['tex.openFolder'].enabled(), 'it cannot be used'); expect(await desk().openFolder(root).catch((e) => e.message), 'nothing opened'); await until(ed, 5000, 'the document'); expect(text().includes('folder words'), text()); await closeOffice(); }, ON_DESKTOP);
  add('files', 'save', 'saved into a folder with its picture beside it, opened from there, typeset there', async () => {
    const native = await mod('/src/platform/native.js'); await write('with a picture\n\n‸'); const l = await desk().takePictures([{ name: 'square.png', file: await pngFile() }]); desk().putPictures(l); await desk().lines;
    const dir = `${desk().project.root.replace(/\\/g, '/')}-saved`; const path = `${dir}/my paper.tex`; const e = ed(); await (await mod('/src/latex/backend.js')).ask('write', { root: dir, path: 'note.txt' }, new Uint8Array([65]));
    expect(await app().kinds.latex.saving(e, { path, name: 'my paper.tex' }, { format: 'tex', as: true }) !== false, 'not saved'); await (await mod('/src/latex/backend.js')).ask('write', { root: dir, path: 'my paper.tex' }, desk().bytesOfDoc(e.doc)); e.savedAt(path); await desk().moving; await sleep(300);
    same(await native.pathsExist([path, `${dir}/${l[0]}`]), [true, true], 'the files in the folder'); expect(!desk().project.draft && !e.dirty, 'still a draft'); const r = await typeset(); same(errors(r), [], 'the errors'); await closeOffice();
    await app().openFile({ path }); await until(ed, 8000, 'the document'); expect(text().includes('with a picture') && desk().project.has(l[0]), 'the picture is not known'); await closeOffice();
  }, ON_DESKTOP);
  add('files', 'tex.openZip', 'a document packed in a ZIP', async () => { await write('packed words'); const { data } = await desk().project.ask('zip', { unsaved: desk().unsaved(desk().project) }); await closeOffice(); expect(app().commands['tex.openZip'].enabled(), 'it cannot be used'); await desk().openZip({ name: 'packed.zip', file: new File([data], 'packed.zip') }); await until(ed, 5000, 'the document'); expect(text().includes('packed words'), text()); await closeOffice(); }, ON_DESKTOP);
  add('files', 'tex.areaSelect', 'a selection being dragged in the preview ends when its PDF is swapped or goes', async () => {
    await write(); const { PdfView } = await mod('/src/latex/pdfview.js'); const { call } = await mod('/src/latex/engine.js');
    const made = () => call('open_pdf', {}, Uint8Array.from(atob(h.textPdf(['One two three'])), (c) => c.charCodeAt(0)));
    const host = document.createElement('div'); host.style.cssText = 'position:fixed;left:0;top:0;width:500px;height:500px;z-index:99999'; document.body.append(host);
    const errors = []; const heard = (e) => { errors.push(e.message); e.preventDefault(); }; addEventListener('error', heard);
    try {
      const first = made(); const v = new PdfView(host, first.pdf, first.pages, { selected() {}, keydown: () => false, failed: (e) => errors.push(e.message), menu() {} }); v.arrange?.(); v.update?.(); await frame();
      const at = (type, x, on = v.el) => on.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: 1, detail: 1, clientX: x, clientY: 200 }));
      at('mousedown', 100); expect(v.letGo, 'nothing is dragged'); at('mousemove', 200); expect(v.sel, 'nothing is selected');
      const second = made(); v.swap(second.pdf, second.pages); call('close_pdf', { pdf: first.pdf }); expect(!v.letGo, 'it is still dragged'); at('mousemove', 220);
      at('mousedown', 100); v.destroy(); call('close_pdf', { pdf: second.pdf }); at('mousemove', 240, document.body); expect(!v.letGo, 'it is dragged after the end'); same(errors, [], 'the errors');
    } finally { removeEventListener('error', heard); host.remove(); }
  }, IN_PAGE);
  return out;
}
