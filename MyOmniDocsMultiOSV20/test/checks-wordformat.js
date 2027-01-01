// The word processor's windows for letters, paragraphs, numbering, styles, sections, pages and notes
// (src/wordformat.js): what each sets, on screen, in the model, after undo and in files.
// Loaded by test/checks.js (see checks-word.js for the form of a check).
export default function checks(h) {
  const { app, mod, expect, until, settle, exec, dialogBox, withForm, setDoc, caretAt, selectText, reimport, tr, WEB } = h;
  const v = () => app().view();
  const body = () => v().body;
  const $ = (s) => body().querySelector(s);
  const $$ = (s) => [...body().querySelectorAll(s)];
  const native = () => mod('/src/platform/native.js');
  const page = async (html) => { await exec('new'); await setDoc(html); await settle(); };
  const model = () => app().modelOf(app().activeDoc());
  const roundTrip = async (format) => { const n = await native(); return JSON.parse(await reimport(`x.${format}`, n.fromBase64(await n.core('export', { doc: await model(), format })))); };
  const same = (a, b, what = '') => expect(JSON.stringify(a) === JSON.stringify(b), () => `${what} ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
  const near = (a, b, d, what = '') => expect(Math.abs(a - b) <= d, () => `${what} ${a} is not ${b}`);
  const words = (n, text = 'letters run on ') => text.repeat(n).trim();
  /** A command with its answers given (no window). */
  const give = async (id, values) => { const done = await app().commands[id].run(null, values); await settle(); return done; };
  const run = (m, text) => { let found = null; JSON.stringify(m.blocks, (k, x) => { if (x && typeof x === 'object' && typeof x.text === 'string' && x.text.includes(text)) found ??= x; return x; }); return found; };
  const onRun = (r) => ({ ...(r ?? {}), ...(r?.x ?? {}) });
  const para = (m, text) => m.blocks.find((b) => JSON.stringify(b).includes(text));
  const paraX = (b) => ({ ...b, ...(b?.x ?? {}) });
  const three = '<p>First section</p><hr class="page-break section-break" data-section="{}"><p>Second section</p>';
  const caret = (text) => caretAt([...body().querySelectorAll('p, li, h1, h2, h3')].find((p) => { const c = p.cloneNode(true); c.querySelectorAll('.field, sup').forEach((x) => x.remove()); return c.textContent.includes(text); }), 1);

  return [
    // ── letters
    ['format', 'bold', 'on and off again in a title, headings, text and a table, as the tool bar shows; kept in files', async () => {
      const html = '<p class="title">Title words here</p><h1>Heading one text</h1><h4>Fourth <i>lean</i> line</h4><p>normal para text</p><table><tbody><tr><th>head cell</th></tr><tr><td>plain cell</td></tr></tbody></table>';
      await page(html);
      const shown = () => document.querySelector('#formatbar [data-command="bold"]').getAttribute('aria-pressed') === 'true';
      const find = (word) => { const w = document.createTreeWalker(body(), NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) { const i = n.data.indexOf(word); if (i >= 0) return [n, i]; } return null; };
      const weight = (word) => Number(getComputedStyle(find(word)[0].parentElement).fontWeight);
      const button = async () => { document.querySelector('#formatbar [data-command="bold"]').click(); await settle(); };
      for (const [word, at, usual] of [['words', '.title', false], ['one', 'h1', true], ['line', 'h4', true], ['para', 'p:not([class])', false], ['head', 'th', true], ['plain', 'td', false]]) {
        const before = $(at).textContent;
        for (const how of ['word', 'caret']) {
          const [n, i] = find(word);
          if (how === 'word') getSelection().setBaseAndExtent(n, i, n, i + word.length); else getSelection().collapse(n, i + 2);
          await until(() => shown() === usual, 2000, () => `${word}, ${how}: the tool bar does not show ${usual ? 'bold' : 'plain'} letters`);
          for (let k = 1; k <= 4; k += 1) {
            await button();
            const want = k % 2 ? !usual : usual;
            expect((weight(word) >= 600) === want && shown() === want, () => `${word}, ${how}, press ${k}: weight ${weight(word)}, the tool bar ${shown()}, not ${want}`);
          }
          expect($(at).textContent === before, () => `${word}: the text changed`);
          if (how === 'caret') { const r = getSelection(); expect(r.isCollapsed && $(at).contains(r.anchorNode), `${word}: the caret went elsewhere`); }
        }
      }
      // A heading's thin word stays thin in the model and the files.
      selectText(body(), 'one');
      await button();
      expect(onRun(run(await model(), 'one')).noBold, 'the model has it bold again');
      for (const format of ['docx', 'odt', 'rtf', 'odocx']) expect(onRun(run(await roundTrip(format), 'one')).noBold, `${format}: bold again`);
    }],
    ['format', 'bold', 'at the end of a word the caret sets what is typed next', async () => {
      await page('<p>first last</p>');
      const n = $('p').firstChild;
      getSelection().collapse(n, n.length);
      await exec('bold');
      expect($('p').textContent === 'first last' && !$('b'), 'the word before it changed');
      document.execCommand('insertText', false, 'X');
      await settle();
      expect($('b')?.textContent === 'X', () => $('p').outerHTML);
    }],
    ['format', 'letterShape', 'one window sets width, position, marks, lines, frame, language and digits; only of the chosen letters', async () => {
      await page('<p>aaa <b>bold words</b> zzz</p><p>next</p>');
      selectText(body(), 'words');
      await withForm('letterShape', { scale: 150, spacing: 1.5, rise: 4, emphasis: 'dot', underline: 'wavy', strike: 'double', frameStyle: 'dashed', frameWidth: 1, lang: 'zxx', numForm: 'onum', asianFont: 'Batang' });
      await settle();
      const m = await model();
      const x = onRun(run(m, 'words'));
      same([x.bold, x.scale, x.spacing, x.rise, x.emphasis, x.underline, x.doubleStrike, x.lang, x.asianFont, x.features], [true, 150, 1.5, 4, 'dot', 'wavy', true, 'zxx', 'Batang', '"onum" 1'], 'the letters');
      expect(/^1pt dashed/.test(x.border), () => `frame ${x.border}`);
      expect(!onRun(run(m, 'bold ')).scale && !onRun(run(m, 'zzz')).scale, 'letters outside the choice changed');
      expect(body().textContent.replace(/\s+/g, ' ').startsWith('aaa bold words zzz'), () => body().textContent);
      for (const format of ['docx', 'odt', 'odocx']) { const y = onRun(run(await roundTrip(format), 'words')); same([y.scale, y.rise, y.emphasis, y.doubleStrike], [150, 4, 'dot', true], format); }
      // Back to the usual width: the rest stays.
      selectText(body(), 'words');
      await give('letterShape', { scale: 100, emphasis: '' });
      const z = onRun(run(await model(), 'words'));
      same([z.scale ?? 0, z.emphasis ?? '', z.rise, z.bold], [0, '', 4, true], 'taken back');
      await exec('undo');
      same(onRun(run(await model(), 'words')).scale, 150, 'undo');
    }, WEB],
    ['format', 'letterShape', 'half of formatted text changes alone', async () => {
      await page('<p><span style="--cw:80;color:#ff0000">abcdef</span></p>');
      selectText(body(), 'cd');
      await give('letterShape', { scale: 120, color: '' });
      const m = await model();
      same(['ab', 'cd', 'ef'].map((s) => [onRun(run(m, s)).scale, onRun(run(m, s)).color ?? '']), [[80, '#ff0000'], [120, ''], [80, '#ff0000']], 'pieces');
    }],
    ['format', 'lettersWider', 'widens the word at the caret by 5 %', async () => {
      await page('<p>one wide two</p>');
      const before = $('p').textContent;
      caretAt($('p'), 5);
      await exec('lettersWider');
      await settle();
      same(onRun(run(await model(), 'wide')).scale, 105);
      expect(!onRun(run(await model(), 'one')).scale && $('p').textContent === before, 'only the word');
    }],
    ['format', 'lettersNarrower', 'narrows the chosen letters on the page too', async () => {
      await page('<p>mmmmmmmmmm end</p>');
      const width = () => { const r = document.createRange(); r.selectNodeContents($('p')); return r.getBoundingClientRect().width; };
      const was = width();
      for (let i = 0; i < 8; i += 1) { selectText(body(), 'mmmmmmmmmm'); await exec('lettersNarrower'); await settle(); }
      same(onRun(run(await model(), 'mmmm')).scale, 60);
      expect(width() < was * 0.8, () => `${width()} of ${was}`);
    }],
    ['format', 'hiddenText', 'hides and shows; with formatting marks it can be seen', async () => {
      await page('<p>seen secret end</p>');
      selectText(body(), 'secret');
      await exec('hiddenText');
      await settle();
      same(onRun(run(await model(), 'secret')).hidden, true);
      const marks = app().state.settings.showMarks;
      app().updateSettings({ showMarks: false }, { quiet: true });
      await settle();
      expect(!$('[data-hidden]').getClientRects().length, 'still drawn');
      app().updateSettings({ showMarks: true }, { quiet: true });
      await settle();
      expect($('[data-hidden]').getClientRects().length, 'not shown with the marks');
      selectText(body(), 'secret');
      await exec('hiddenText');
      expect(!$('[data-hidden]'), 'not taken back');
      app().updateSettings({ showMarks: marks }, { quiet: true });
    }],
    ['edit', 'selectSimilar', 'the next letter shape goes to every piece of text that looks the same', async () => {
      await page('<p>one <b>two</b> three</p><p><b>four</b> five</p>');
      caretAt($('b').firstChild, 1);
      await exec('selectSimilar');
      await give('letterShape', { color: '#0000ff' });
      const m = await model();
      same(['two', 'four', 'one', 'five'].map((s) => onRun(run(m, s)).color ?? ''), ['#0000ff', '#0000ff', '', '']);
    }],

    // ── paragraphs
    ['format', 'paraShape', 'one window sets spacing, breaks, sides of the border and the outline level of the chosen paragraphs', async () => {
      await page(`<p>${words(40)}</p><p>second</p>`);
      caretAt($('p'), 2);
      await withForm('paraShape', { align: 'distribute', firstKind: 'hanging', firstBy: 20, left: 30, rule: 'exact', line: 22, contextual: true, widows: false, noLines: true, breaks: 'letter', outline: '3', topEdge: true, bottomEdge: true, borderStyle: 'double', borderWidth: 3, padding: 6, valign: 'center' });
      await settle();
      const p = paraX((await model()).blocks[0]);
      same([p.align, p.indentLeft, p.indentFirst, p.lineRule, p.linePt, p.contextual, p.widows, p.noLineNumbers, p.breaks, p.outline, p.padding, p.valign], ['distribute', 30, -20, 'exact', 22, true, true, true, 'letter', 3, 6, 'center'], 'the paragraph');
      same(p.borders.map((b) => b.slice(0, 10)), ['3pt double', '', '3pt double', ''], 'sides');
      near(parseFloat(getComputedStyle($('p')).lineHeight), 22 * 96 / 72, 0.5, 'line height');
      expect(!(await model()).blocks[1].align, 'the next paragraph changed');
      for (const format of ['docx', 'odocx', 'hwpx']) { const q = paraX(para(await roundTrip(format), 'letters run')); same([q.align, q.lineRule, q.linePt], ['distribute', 'exact', 22], format); }
      caretAt($('p'), 2);
      await give('paraShape', { align: 'left', rule: '', line: 1.5, borderStyle: '' });
      const q = paraX((await model()).blocks[0]);
      same([q.align ?? '', q.lineRule ?? '', q.lineHeight, (q.borders ?? []).length, q.indentLeft], ['', '', 1.5, 0, 30], 'taken back');
    }, WEB],
    ['format', 'alignDistribute', 'spreads the last line too; another alignment takes it away', async () => {
      await page('<p>a b c</p>');
      caretAt($('p'), 1);
      await exec('alignDistribute');
      const end = () => { const r = document.createRange(); r.selectNodeContents($('p')); return $('p').getBoundingClientRect().right - r.getBoundingClientRect().right; };
      expect(end() < 2 && (await model()).blocks[0].align === 'distribute', () => `${end()}`);
      await exec('alignLeft');
      expect(end() > 100 && !(await model()).blocks[0].align, 'still spread');
    }],

    // ── numbers
    ['format', 'listShape', 'the number, the text round it, the first number; a bullet of one’s own', async () => {
      await page('<p>one</p><p>two</p>');
      selectText(body(), 'one');
      getSelection().extend($$('p')[1].firstChild, 2);
      app().api.rememberRange();
      await withForm('listShape', { kind: 'number', format: 'hangul-jamo', text: '(%1)', start: 3 });
      await settle();
      same($$('li').map((li) => li.dataset.marker), ['(ㄷ)', '(ㄹ)']);
      const list = JSON.stringify((await model()).blocks);
      expect(list.includes('hangul-jamo:(%1)'), () => list.slice(0, 300));
      for (const format of ['docx', 'odocx', 'odt']) expect(JSON.stringify((await roundTrip(format)).blocks).includes('hangul-jamo:(%1)'), `${format} loses the number`);
      caretAt($$('li')[0], 1);
      await give('listShape', { kind: 'bullet', bullet: '★' });
      expect($('ul') && JSON.stringify((await model()).blocks).includes('bullet:★'), () => body().innerHTML);
    }, WEB],
    ['format', 'listRestart', 'numbers start again at the paragraph with the caret', async () => {
      await page('<ol><li>one</li><li>two</li><li>three</li><li>four</li></ol>');
      caretAt($$('li')[2], 1);
      await exec('listRestart');
      same($$('ol').map((o) => [o.start, o.children.length]), [[1, 2], [1, 2]]);
      await exec('undo');
      same($$('ol').length, 1, 'undo');
    }],
    ['format', 'listContinue', 'numbers go on from the list before', async () => {
      await page('<ol><li>one</li><li>two</li></ol><p>between</p><ol><li>three</li></ol>');
      caretAt($$('li')[2], 1);
      await exec('listContinue');
      same($$('ol').map((o) => o.start), [1, 3]);
    }],
    ['format', 'headingNumbers', 'a set fills in every level; the headings, the contents and the files have the numbers', async () => {
      await page('<h1>Alpha</h1><h2>Beta</h2><h2>Gamma</h2><h1>Delta</h1><p>text</p>');
      caretAt($('p'), 1);
      const done = exec('headingNumbers');
      const box = await dialogBox('form');
      const preset = box.querySelector('[data-field="preset"]');
      preset.value = 'chapter';
      preset.dispatchEvent(new Event('change', { bubbles: true }));
      same([box.querySelector('[data-field="t0"]').value, box.querySelector('[data-field="t3"]').value, box.querySelector('[data-field="f3"]').value], ['제%1장', '%4.', 'hangul'], 'filled in');
      box.querySelector('[data-field="s0"]').value = '2';
      box.querySelector('[data-dialog-button="ok"]').click();
      await done;
      await settle();
      same($$('h1, h2').map((x) => x.dataset.hnum), ['제2장', '제1절', '제2절', '제3장']);
      for (const format of ['docx', 'odt', 'odocx']) same((await roundTrip(format)).look.x?.outline?.[0]?.text, '제%1장', format);
      await give('headingNumbers', { preset: 'none' });
      expect(!$('[data-hnum]'), 'numbers stay');
    }, WEB],

    // ── styles
    ['format', 'newStyle', 'a paragraph style and a letter style: in the list, on the text, changed by Modify style, in files', async () => {
      await page('<p>alpha beta</p><p>gamma</p>');
      caretAt($('p'), 2);
      const id = await give('newStyle', { name: 'My Note', base: 'p', size: 20, color: '#aa0000', indentLeft: 24, shading: '#ffffcc' });
      same(id, 'u-my-note');
      const p = $('p');
      expect(p.classList.contains(id) && !p.getAttribute('style'), () => p.outerHTML);
      const cs = getComputedStyle(p);
      same([cs.color, cs.backgroundColor, Math.round(parseFloat(cs.fontSize))], ['rgb(170, 0, 0)', 'rgb(255, 255, 204)', 27], 'on the page');
      await settle();
      const select = document.querySelector('#fb-style');
      expect([...select.options].some((o) => o.value === id && o.textContent === 'My Note') && select.value === id, () => `list: ${select.value}`);
      selectText(body(), 'gamma');
      const letters = await give('newStyle', { name: 'Loud', kind: 'char', size: 0, font: '', bold: true, color: '#0000aa', shading: '' });
      same([getComputedStyle($(`[data-cs="${letters}"]`)).color, $$('p')[1].className], ['rgb(0, 0, 170)', ''], 'letters');
      for (const format of ['docx', 'odocx', 'odt']) {
        const m = await roundTrip(format);
        const s = m.styles.find((x) => x.name === 'My Note');
        same([s?.size, s?.color, para(m, 'alpha').style, onRun(run(m, 'gamma')).style], [20, '#aa0000', id, letters], format);
      }
      caretAt(p, 2);
      const done = exec('modifyStyle');
      const box = await dialogBox('form');
      box.querySelector('[data-field="color"]').value = '#00aa00';
      box.querySelector('[data-dialog-button="ok"]').click();
      await done;
      await settle();
      const s = (await model()).styles.find((x) => x.id === id);
      same([getComputedStyle($('p')).color, s.name, s.indentLeft], ['rgb(0, 170, 0)', 'My Note', 24], 'modified');
    }, WEB],
    ['format', 'deleteStyle', 'its text becomes normal text', async () => {
      await page('<p>alpha</p><p>beta</p>');
      caretAt($('p'), 2);
      await give('newStyle', { name: 'Gone', size: 30 });
      await withForm('deleteStyle', { id: 'u-gone' });
      await settle();
      expect(!$('.u-gone') && !(await model()).styles.some((s) => s.id === 'u-gone'), () => body().innerHTML);
      await exec('undo');
      await settle();
      expect($('.u-gone') && Math.round(parseFloat(getComputedStyle($('.u-gone')).fontSize)) === 40, 'undo');
    }, WEB],

    // ── sections and pages
    ['insert', 'sectionBreakEven', 'the next section starts on an even page; an empty page is put in when needed', async () => {
      await page('<p>one</p><p>two</p>');
      caret('one');
      await exec('sectionBreakEven');
      await settle();
      same([v().pages, v().pageNumber(v().pageAtY(1e9) ?? 0) % 2], [2, 0]);
      same((await model()).page.x.startsOn, 'even');
    }],
    ['insert', 'sectionBreakOdd', 'the next section starts on an odd page', async () => {
      await page('<p>one</p><p>two</p>');
      caret('one');
      await exec('sectionBreakOdd');
      await settle();
      same([v().pages, v().info.map((i) => Boolean(i.blank))], [3, [false, true, false]]);
    }],
    ['format', 'sectionSettings', 'margins, binding, vertical place and page numbers of the section with the caret', async () => {
      await page(three);
      caret('Second');
      await withForm('sectionSettings', { marginLeft: 40, gutter: 10, valign: 'center', numberFormat: 'lower-roman', restart: true, startNumber: 4 });
      await settle();
      const m = await model();
      same([m.page.marginLeft, m.page.x.gutter, m.page.x.valign, m.page.x.numberFormat, m.page.startNumber], [40, 10, 'center', 'lower-roman', 4]);
      same([v().pageLabel(0), v().pageLabel(1)], ['1', 'iv'], 'numbers');
      const box = v().boxes[1];
      const p = $$('p')[1].getBoundingClientRect();
      const y = (p.top - v().stack.getBoundingClientRect().top) / v().zoom - box.top;
      expect(y > box.p.height * 0.35 && y < box.p.height * 0.6, () => `the text stands at ${y}`);
      for (const format of ['docx', 'odocx', 'odt']) { const x = (await roundTrip(format)).page; same([Math.round(x.marginLeft), x.x?.numberFormat, x.startNumber], [40, 'lower-roman', 4], format); }
    }, WEB],
    ['format', 'columnSettings', 'columns of different widths fill the text’s width; the text flows in them', async () => {
      await page(`<p>${words(500)}</p>`);
      caretAt($('p'), 1);
      await withForm('columnSettings', { count: 2, alike: false, w0: 50, g0: 10, w1: 100, line: true });
      await settle();
      const p = (await model()).page;
      near(p.x.columns[0][0] * 2, p.x.columns[1][0], 0.1, 'twice as wide');
      near(p.x.columns[0][0] + 10 + p.x.columns[1][0], p.width - p.marginLeft - p.marginRight, 0.1, 'together');
      same([p.columns, p.columnLine], [2, true]);
      const r = document.createRange();
      r.selectNodeContents($('p'));
      const lefts = new Set([...r.getClientRects()].filter((x) => x.width > 60).map((x) => Math.round(x.left)));
      expect(lefts.size >= 2, () => `one column only: ${[...lefts]}`);
      await give('columnSettings', { count: 1, alike: true });
      expect(!(await model()).page.x?.columns, 'widths stay');
    }, WEB],
    ['format', 'pageBorders', 'sides, line, distance and the pages they are on; also on the PDF’s and in files', async () => {
      await page('<p>one</p><hr class="page-break"><p>two</p>');
      caret('one');
      await withForm('pageBorders', { top: true, bottom: true, style: 'double', width: 3, color: '#336699', space: 30, pages: 'notFirst' });
      await settle();
      const x = (await model()).page.x;
      same([x.borders.map(Boolean), x.borderSpace, x.borderPages], [[true, false, true, false], 30, 'notFirst']);
      const sheets = [...v().sheets.querySelectorAll('.sheet')];
      same(sheets.map((s) => Boolean(s.querySelector('.sheet-border'))), [false, true], 'pages');
      const b = getComputedStyle(sheets[1].querySelector('.sheet-border'));
      same([b.borderTopStyle, b.borderLeftStyle, b.borderTopColor], ['double', 'none', 'rgb(51, 102, 153)']);
      for (const format of ['docx', 'odocx']) same((await roundTrip(format)).page.x?.borders?.map(Boolean), [true, false, true, false], format);
      await give('pageBorders', { style: 'none', top: false, right: false, bottom: false, left: false });
      expect(!v().sheets.querySelector('.sheet-border'), 'the border stays');
    }, WEB],
    ['format', 'pageBackground', 'one colour or a gradient behind every page', async () => {
      await page('<p>one</p>');
      caret('one');
      await give('pageBackground', { color: '#fff0f0', color2: '#d0e0ff' });
      const shade = v().sheets.querySelector('.sheet-shade');
      expect(/gradient/.test(getComputedStyle(shade).backgroundImage), 'no gradient');
      const look = (await model()).look;
      same([look.pageColor, look.x.pageColor2], ['#fff0f0', '#d0e0ff']);
      same((await roundTrip('docx')).look.pageColor, '#fff0f0', 'docx');
    }],
    ['format', 'pagePicture', 'a picture behind the text, kept in files, taken away in Page background', async () => {
      await page('<p>one</p>');
      caret('one');
      const c = Object.assign(document.createElement('canvas'), { width: 8, height: 8 });
      c.getContext('2d').fillRect(0, 0, 4, 8);
      await give('pagePicture', { url: c.toDataURL('image/png') });
      expect(v().sheets.querySelector('.sheet-picture'), 'not drawn');
      for (const format of ['docx', 'odocx', 'odt']) expect(((await roundTrip(format)).look.x?.picture ?? '').startsWith('data:image/png'), `${format} loses the picture`);
      await give('pageBackground', { remove: true });
      expect(!v().sheets.querySelector('.sheet-picture'), 'still drawn');
    }],
    ['format', 'watermarkShape', 'the text, its colour, size, turn and strength', async () => {
      await page('<p>one</p>');
      caret('one');
      await withForm('watermarkShape', { text: 'DRAFT', size: 60, angle: 0, strength: 50 });
      await settle();
      const mark = v().sheets.querySelector('.sheet-watermark span');
      const cs = getComputedStyle(mark);
      same([mark.textContent, Math.round(parseFloat(cs.fontSize)), cs.opacity], ['DRAFT', 80, '0.5']);
      const back = await roundTrip('docx');
      same([back.look.watermark, back.look.x?.watermark?.size, back.look.x?.watermark?.angle], ['DRAFT', 60, 0], 'docx');
    }, WEB],
    ['format', 'lineNumbering', 'a number beside every second line from 10 on, not beside a paragraph without', async () => {
      await page('<p>a</p><p>b</p><p>c</p><p>d</p>');
      caret('b');
      await give('paraShape', { noLines: true });
      await withForm('lineNumbering', { on: true, step: 2, start: 10, restart: 'section' });
      await settle();
      same([...v().under.querySelectorAll('.line-number')].map((x) => x.textContent), ['10', '12']);
      same((await roundTrip('docx')).page.x?.lines?.step, 2, 'docx');
      await give('lineNumbering', { on: false });
      expect(!v().under.querySelector('.line-number'), 'numbers stay');
    }, WEB],
    ['insert', 'hideOnPage', 'the header and the number are missing on that page only', async () => {
      await page('<p>one</p><hr class="page-break"><p>two</p>');
      v().parts.header = '<p>HEAD</p>';
      v().drawSheets();
      caret('two');
      await withForm('hideOnPage', { header: true, watermark: true });
      await settle();
      const heads = () => [...v().sheets.querySelectorAll('.sheet')].map((s) => /HEAD/.test([...s.querySelectorAll('.sheet-header')].filter((x) => x.getClientRects().length && getComputedStyle(x).visibility !== 'hidden').map((x) => x.textContent).join('')));
      same(heads(), [true, false]);
      expect(JSON.stringify((await roundTrip('hwpx')).blocks).includes('hide:header'), 'hwpx loses it');
      caret('two');
      await give('hideOnPage', {});
      same(heads(), [true, true], 'taken away');
    }, WEB],
    ['insert', 'newPageNumber', 'pages are counted from the new number on', async () => {
      await page('<p>one</p><hr class="page-break"><p>two</p><hr class="page-break"><p>three</p>');
      caret('two');
      await withForm('newPageNumber', { number: 7 });
      await settle();
      same([0, 1, 2].map((i) => v().pageLabel(i)), ['1', '7', '8']);
      expect(JSON.stringify((await roundTrip('hwpx')).blocks).includes('newnum:page:7'), 'hwpx loses it');
    }, WEB],
    ['insert', 'masterAll', 'what is written on the master page stands on every page, under the text', async () => {
      await page('<p>one</p><hr class="page-break"><p>two</p>');
      caret('one');
      await exec('masterAll');
      expect(v().editingPart?.part === 'master:all', 'not being edited');
      document.execCommand('insertText', false, 'MASTER');
      await exec('masterAll');
      await settle();
      same([...v().sheets.querySelectorAll('.sheet')].map((s) => s.querySelector('.sheet-master')?.textContent.trim()), ['MASTER', 'MASTER']);
      expect((await roundTrip('docx')).look.x?.master?.all?.includes('MASTER'), 'docx loses it');
      await exec('undo');
      await settle();
      expect(!v().sheets.querySelector('.sheet-master'), 'undo');
    }],
    ['insert', 'masterOdd', 'stands on odd pages only', async () => {
      await page('<p>one</p><hr class="page-break"><p>two</p>');
      caret('two');
      await exec('masterOdd');
      document.execCommand('insertText', false, 'ODD');
      await exec('masterOdd');
      await settle();
      same([...v().sheets.querySelectorAll('.sheet')].map((s) => Boolean(s.querySelector('.sheet-master'))), [true, false]);
    }],
    ['file', 'printBooklet', 'the pages two to a side, in the order of a folded sheet', async () => {
      const { bookletOrder } = await mod('/src/editor/booklet.js');
      same(bookletOrder(6), [[0, 1], [2, 0], [6, 3], [4, 5]]);
      await page([1, 2, 3].map((n) => `<p>page ${n}</p>`).join('<hr class="page-break">'));
      const out = await give('printBooklet', { keep: true });
      same([out.pages, out.page.width, out.page.height], [2, 297, 210]);
      const sides = [...new DOMParser().parseFromString(out.html, 'text/html').querySelectorAll('.bk-half')].map((s) => /page \d/.exec(s.textContent)?.[0] ?? '');
      same(sides, ['', 'page 1', 'page 2', 'page 3']);
    }],
    ['file', 'pagePictures', 'every page as a picture', async () => {
      await page('<p>one</p><hr class="page-break"><p>two</p>');
      const files = await give('pagePictures', { dpi: 96, keep: true });
      same(files.length, 2);
      const img = new Image();
      img.src = `data:image/png;base64,${files[1].data}`;
      await img.decode();
      same([img.width, img.height], [794, 1123]);
      const g = Object.assign(document.createElement('canvas'), { width: 794, height: 1123 }).getContext('2d');
      g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, 794, 1123).data;
      let dark = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] < 120) dark += 1;
      expect(dark > 20, 'the page is empty');
    }],
    ['file', 'exportXps', 'every page as a fixed page of its own size, packed as XPS', async () => {
      await page('<p>one</p><hr class="page-break"><p>two</p>');
      const out = await give('exportXps', { keep: true });
      same(out.pages, 2);
      const bytes = atob(out.data);
      expect(bytes.startsWith('PK'), 'a ZIP package');
      for (const part of ['Documents/1/FixedDocument.fdoc', 'Documents/1/Pages/1.fpage', 'Documents/1/Pages/2.fpage']) expect(bytes.includes(part), `holds ${part}`);
    }],
    ['format', 'paraShape', 'spaces get narrower for one more word on a line, a paragraph stays on one line', async () => {
      const words = Array.from({ length: 600 }, () => '가나').join(' ');
      await page(`<p>${words}</p><p>${words.slice(0, 260)}</p>`);
      const [a, b] = v().body.querySelectorAll('p');
      const high = [a.clientHeight, b.clientHeight];
      caret('가나 가나');
      await give('paraShape', { tight: 70 });
      await settle();
      same(a.dataset.tight, '70');
      expect(a.clientHeight < high[0], `as high as before: ${a.clientHeight} of ${high[0]}`);
      caretAt(b, 1);
      await give('paraShape', { oneLine: true });
      await settle();
      expect(b.clientHeight < high[1] / 2 && b.scrollWidth <= b.clientWidth + 2, `not on one line: ${b.clientHeight}, ${b.scrollWidth} of ${b.clientWidth}`);
      expect(!JSON.stringify(await model()).includes('data-fit'), 'the screen\'s own marks are saved');
    }],
    ['view', 'manyPages', 'all pages side by side, the one clicked is gone to', async () => {
      await page([1, 2, 3, 4].map((n) => `<p>page ${n}</p>`).join('<hr class="page-break">'));
      exec('manyPages');
      for (let i = 0; i < 100 && !document.querySelector('[data-dialog="many-pages"][data-ready]'); i += 1) await new Promise((r) => { setTimeout(r, 100); });
      const papers = [...document.querySelectorAll('.mp-paper')];
      same(papers.map((p) => p.style.backgroundImage.startsWith('url(')), [true, true, true, true]);
      expect(papers[1].getBoundingClientRect().left > papers[0].getBoundingClientRect().right && Math.abs(papers[1].getBoundingClientRect().top - papers[0].getBoundingClientRect().top) < 1, 'not side by side');
      document.querySelector('[data-mp-page="2"]').click();
      await settle();
      expect(!document.querySelector('.mp-pages'), 'still open');
      same(v().currentPage(), 2);
    }],
    ['view', 'pageGrid', 'lines every 5 mm on the pages', async () => {
      await page('<p>one</p>');
      const look = () => getComputedStyle(v().sheets.querySelector('.sheet'), '::after').backgroundImage;
      await exec('pageGrid');
      expect(look().includes('linear-gradient'), 'no lines');
      await exec('pageGrid');
      expect(!look().includes('linear-gradient'), 'still there');
    }],
    ['insert', 'masterLast', 'stands on the last page alone, in place of the others', async () => {
      await page('<p>one</p><hr class="page-break"><p>two</p>');
      caret('one');
      await exec('masterAll');
      document.execCommand('insertText', false, 'ALL');
      await exec('masterAll');
      await exec('masterLast');
      expect(v().editingPart?.sheet === 1, 'the last page is edited');
      document.execCommand('insertText', false, 'LAST');
      await exec('masterLast');
      await settle();
      same([...v().sheets.querySelectorAll('.sheet-master')].map((s) => s.textContent.trim()), ['ALL', 'LAST']);
      expect((await roundTrip('hwpx')).look.x?.master?.last?.includes('LAST'), 'hwpx loses it');
    }, WEB],
    ['insert', 'masterEven', 'asks for an even page; stands on even pages only', async () => {
      await page('<p>one</p>');
      caret('one');
      await exec('masterEven');
      expect(!v().editingPart, 'there is no even page');
      await page('<p>one</p><hr class="page-break"><p>two</p>');
      caret('one');
      await exec('masterEven');
      document.execCommand('insertText', false, 'EVEN');
      await exec('masterEven');
      await settle();
      same([...v().sheets.querySelectorAll('.sheet')].map((s) => Boolean(s.querySelector('.sheet-master'))), [false, true]);
    }],
    ['insert', 'headerLink', 'a section gets a header of its own, and goes back to the one before', async () => {
      await page(three);
      v().parts.header = '<p>COMMON</p>';
      v().drawSheets();
      caret('Second');
      await exec('headerLink');
      v().keepPart('header', 1, '<p>OWN</p>');
      v().drawSheets();
      app().commit('header');
      await settle();
      const heads = () => [...v().sheets.querySelectorAll('.sheet-header')].map((x) => x.textContent.trim());
      same(heads(), ['COMMON', 'OWN']);
      for (const format of ['docx', 'odocx', 'odt', 'hwpx']) expect(JSON.stringify((await roundTrip(format)).page.x?.own ?? {}).includes('OWN'), `${format} loses the section’s header`);
      caret('Second');
      await exec('headerLink');
      same(heads(), ['COMMON', 'COMMON'], 'linked again');
    }],
    ['insert', 'pageNumber', 'the page number goes into the footer the section shows', async () => {
      await page(three);
      v().parts.footer = '<p>COMMON</p>';
      v().keepPart('footer', 1, '<p>OWN</p>');
      v().drawSheets();
      app().commit('footer');
      caret('Second');
      await exec('pageNumber');
      await settle();
      const feet = () => [...v().sheets.querySelectorAll('.sheet-footer')].map((x) => x.textContent.trim());
      same(feet(), ['COMMON', 'OWN2']);
      await app().undo();
      await settle();
      same(feet(), ['COMMON', 'OWN'], 'undone');
      // What the mail merge prints has the pages' headers and footers too.
      const print = await app().pagedContent('', await model(), 'x');
      expect(print.html.includes('COMMON') && print.html.includes('OWN') && print.pages === 2, () => `pages ${print.pages}`);
    }],
    ['insert', 'pageNumber', 'a hidden page number goes with the dashes around it', async () => {
      await page('<p>one</p><hr class="page-break"><p>two</p>');
      v().parts.footer = '<p>- <span class="field" data-field="page"></span> -</p>';
      v().drawSheets();
      app().commit('footer');
      const feet = () => [...v().sheets.querySelectorAll('.sheet-footer')].map((x) => x.textContent.trim());
      same(feet(), ['- 1 -', '- 2 -']);
      caret('one');
      await give('hideOnPage', { page: true });
      same(feet(), ['', '- 2 -'], 'hidden');
    }],
    ['format', 'paraShape', 'words shared out over the line; letters as wide as their font says; a heading let go of the next text', async () => {
      await page('<h1>Head</h1><p>two words</p><p><span style="font-family:Batang;font-size:9.5pt">가나다라마바사</span></p>');
      caret('two words');
      await give('paraShape', { align: 'divide' });
      const p = [...body().querySelectorAll('p')].find((x) => x.textContent === 'two words');
      same([getComputedStyle(p).textAlignLast, getComputedStyle(p).textJustify], ['justify', 'inter-word']);
      for (const [format, align] of [['hwp', 'divide'], ['hwpx', 'divide'], ['odocx', 'divide'], ['docx', 'divide']]) same(para(await roundTrip(format), 'two words').align, align, format);
      caret('Head');
      await give('paraShape', { keepNext: false });
      const head = paraX(para(await model(), 'Head'));
      expect(head.loose === true, () => JSON.stringify(head));
      for (const format of ['docx', 'odt', 'odocx', 'hwp', 'hwpx']) expect(paraX(para(await roundTrip(format), 'Head')).loose === true, `${format} keeps the heading with the next text`);
      // What the widths are set right with never reaches the file.
      const span = [...body().querySelectorAll('span')].find((x) => x.textContent.startsWith('가나다'));
      const r = document.createRange();
      r.setStart(span.firstChild, 0);
      r.setEnd(span.firstChild, 7);
      near(r.getBoundingClientRect().width / v().zoom, 7 * 9.5 * 96 / 72, 1.5, 'seven letters');
      expect(!JSON.stringify(await model()).includes('spacing":-'), 'the widths are in the file');
    }],
    ['insert', 'headerFirst', 'the first page of the second section has its own', async () => {
      await page(three);
      v().parts.header = '<p>COMMON</p>';
      v().drawSheets();
      caret('Second');
      await exec('headerFirst');
      await settle();
      same([(await model()).page.x.titlePage, v().partFor(1, 'header'), v().partFor(0, 'header')], [true, 'firstHeader', 'header']);
    }],
    ['insert', 'noteShape', 'the numbers of the notes and the line above them', async () => {
      await page('<p>one</p><p>two</p>');
      caret('one');
      await exec('footnote');
      caret('two');
      await exec('endnote');
      caret('one');
      await withForm('noteShape', { footFormat: 'hangul', footStart: 2, footText: '주%1)', endFormat: 'decimal', line: 'dashed', width: 2, color: '#ff0000', length: 50 });
      await settle();
      same($$('sup.fn-ref').map((s) => s.textContent), ['주나)', '1']);
      same((await roundTrip('odt')).look.x?.notes?.footText, '주%1)');
      const rule = v().notesWrap.querySelector('.notes-rule');
      const cs = getComputedStyle(rule);
      same([cs.borderTopStyle, Math.round((100 * rule.offsetWidth) / rule.parentElement.clientWidth)], ['dashed', 50]);
      for (const format of ['docx', 'odt', 'odocx']) same((await roundTrip(format)).look.x?.notes?.footFormat, 'hangul', format);
    }, WEB],

    ['insert', 'footnote', 'stands at the foot of the page its mark is on, the text keeps clear of it', async () => {
      await page(Array.from({ length: 30 }, (_, i) => `<p>${i} ${words(12)}</p>`).join(''));
      const lines = $$('p');
      for (const i of [1, 3, 25]) { caretAt(lines[i], 2); await exec('footnote'); document.execCommand('insertText', false, `Note of ${i}`); }
      await settle();
      v().layout();
      const z = v().zoom;
      const top0 = v().stack.getBoundingClientRect().top;
      const at = (el) => { const r = el.getBoundingClientRect(); return [(r.top - top0) / z, (r.bottom - top0) / z]; };
      const notes = [...v().notes.children];
      for (const [k, note] of notes.entries()) {
        const here = v().pageAtY(at(note)[0]);
        same(here, v().pageAtY(at($$('sup.fn-ref')[k])[0]), 'the page of the note');
        const { top, p } = v().boxes[here];
        expect(at(note)[1] <= top + p.height - p.bottom + 2, 'runs into the margin');
        for (const el of $$('p')) {
          const range = document.createRange();
          range.selectNodeContents(el);
          for (const r of range.getClientRects()) { const y = [(r.top - top0) / z, (r.bottom - top0) / z]; expect(y[1] <= at(note)[0] + 1 || y[0] >= at(note)[1] - 1, 'text over the note'); }
        }
      }
      expect(v().pageAtY(at(notes[2])[0]) > 0, 'the last note is on the first page');
      await give('noteShape', { footRestart: 'page' });
      same($$('sup.fn-ref').map((s) => s.textContent), ['1', '2', '1'], 'counted on each page');
      await give('noteShape', { footPlace: 'end' });
      expect(at(v().notes.children[0])[0] > at($$('p').at(-1))[0], 'not after the text');
      for (const format of ['docx', 'odt']) same((await roundTrip(format)).look.x?.notes?.footPlace, 'end', format);
    }],
    ['file', 'print', 'prints every page as it stands on the screen: text, notes, headers, numbers, borders, line numbers', async () => {
      const two = JSON.stringify({ width: 148, height: 210, marginTop: 15, marginBottom: 15, marginLeft: 20, marginRight: 10, headerDistance: 5, footerDistance: 5, columns: 2, columnGap: 8, startNumber: 1 }).replace(/"/g, '&quot;');
      const many = Array.from({ length: 9 }, () => `<p>${words(24)}</p>`).join('');
      await page(`<h1>Title</h1>${many}<hr class="page-break section-break" data-section="${two}">${many}<table><tbody><tr><td>cell</td><td>two</td></tr></tbody></table>`);
      v().parts.header = '<p>HEAD</p>';
      v().parts.footer = '<p>page <span class="field" data-field="page">1</span></p>';
      caretAt($('p'), 4);
      await exec('footnote');
      document.execCommand('insertText', false, 'The note');
      caretAt($('p'), 4);
      await give('pageBorders', { style: 'double', width: 3, color: '#336699', top: true, right: true, bottom: true, left: true, where: 'all' });
      await give('lineNumbering', { on: true, where: 'all' });
      await give('watermarkShape', { text: 'DRAFT' });
      await settle();
      const made = await app().printContent(app().activeDoc());
      same(made.pages, v().boxes.length, 'pages');
      const frame = Object.assign(document.createElement('iframe'), { srcdoc: made.html });
      frame.style.cssText = 'position:fixed;left:-5000px;top:0;width:900px;height:1200px';
      document.body.append(frame);
      try {
        await new Promise((resolve) => { frame.onload = resolve; });
        await settle();
        const rects = (root, x0, y0, z, w, h) => {
          const out = [];
          const walk = document.createTreeWalker(root, 4);
          const range = root.ownerDocument.createRange();
          for (let n = walk.nextNode(); n; n = walk.nextNode()) {
            if (!n.data.trim()) continue;
            range.selectNodeContents(n);
            for (const r of range.getClientRects()) { const y = (r.top - y0) / z; const x = (r.left - x0) / z; if (r.width > 1 && y > -1 && y < h - 1 && x > -1 && x < w) out.push(`${Math.round(x / 2)},${Math.round(y / 2)}`); }
          }
          return new Set(out);
        };
        const stack = v().stack.getBoundingClientRect();
        const z = v().zoom;
        const sheets = [...frame.contentDocument.querySelectorAll('.pd-page')];
        v().boxes.forEach((b, i) => {
          const on = rects(v().stack, stack.left + (b.p.x || 0) * z, stack.top + b.top * z, z, b.p.width, b.p.height);
          const r = sheets[i].getBoundingClientRect();
          const off = rects(sheets[i], r.left, r.top, 1, b.p.width, b.p.height);
          const close = (key, set) => { const [x, y] = key.split(',').map(Number); for (let a = -1; a < 2; a += 1) for (let c = -1; c < 2; c += 1) if (set.has(`${x + a},${y + c}`)) return true; return false; };
          const lost = [...on].filter((k) => !close(k, off));
          const more = [...off].filter((k) => !close(k, on));
          expect(on.size > 10 && lost.length + more.length === 0, () => `page ${i + 1}: ${on.size} pieces, ${lost.length} missing (${lost.slice(0, 4).join(' ')}), ${more.length} too many (${more.slice(0, 4).join(' ')})`);
          same([Boolean(sheets[i].querySelector('.sheet-border')), /DRAFT/.test(sheets[i].textContent), /HEAD/.test(sheets[i].textContent)], [true, true, true], `page ${i + 1}: border, watermark, header`);
        });
        expect(/size: 148mm 210mm/.test(made.html), 'the second paper size is missing');
      } finally { frame.remove(); }
    }],

    // ── the document
    ['file', 'docInfo', 'company, manager, category and own properties go along in the file', async () => {
      await page('<p>one</p>');
      caret('one');
      await withForm('docInfo', { title: 'Report', company: 'Acme', manager: 'Kim', category: 'Plan', custom: 'Case = 12-7\nState = open' });
      await settle();
      for (const format of ['docx', 'odt', 'odocx']) { const m = (await roundTrip(format)).meta; same([m.title, m.company, m.manager, m.category, m.custom], ['Report', 'Acme', 'Kim', 'Plan', [['Case', '12-7'], ['State', 'open']]], format); }
    }, WEB],
    ['format', 'letterShape', 'the long windows stand in rows and columns and fit the screen', async () => {
      await page('<p>one two</p>');
      caretAt($('p'), 1);
      for (const id of ['letterShape', 'paraShape', 'headingNumbers', 'newStyle', 'sectionSettings', 'columnSettings', 'pageBorders', 'noteShape']) {
        const done = exec(id);
        const box = await dialogBox('form');
        await until(() => box.getBoundingClientRect().height > 100, 2000, id);
        const r = box.getBoundingClientRect();
        expect(r.bottom <= innerHeight && r.right <= innerWidth && r.top >= 0, () => `${id} does not fit: ${JSON.stringify(r)}`);
        const lefts = new Set([...box.querySelectorAll('.row .row-control')].map((x) => Math.round(x.getBoundingClientRect().left)));
        expect(lefts.size <= 3, () => `${id}: controls at ${[...lefts]}`);
        const cut = [...box.querySelectorAll('.row-label > span')].filter((x) => x.scrollWidth > x.clientWidth + 1).map((x) => x.textContent);
        expect(!cut.length, () => `${id}: cut off: ${cut.join(', ')}`);
        box.querySelector('[data-dialog-button="cancel"]').click();
        await done;
      }
      expect(await tr('cmd.letterShape'), 'no text');
    }, WEB],
  ];
}
