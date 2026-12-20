// The word processor's writing tools (src/wordplus.js): decorative text and text effects, Hanja, ruby
// text, enclosed letters, quick parts, cover pages, the thesaurus, form fields, the table pen, ink,
// manuscript paper and vertical writing — in the editor, in files and on the printed pages. Loaded by
// test/checks.js (see checks-word.js for the form of a check).
export default function checks(h) {
  const { app, mod, expect, until, settle, exec, dialogBox, press, fill, setDoc, caretAt, selectText, reimport, sleep, WEB } = h;
  const plus = () => app().plus;
  const v = () => app().view();
  const body = () => v().body;
  const $ = (s) => body().querySelector(s);
  const native = () => mod('/src/platform/native.js');
  const near = (a, b, tol) => Math.abs(a - b) <= tol;
  async function page(html) { await exec('new'); return setDoc(html); }
  async function model() { return app().modelOf(app().activeDoc()); }
  async function exported(format) { const n = await native(); return n.fromBase64(await n.core('export', { doc: await model(), format })); }
  async function roundTrip(format) { return reimport(`x.${format}`, await exported(format)); }
  /** The document's PDF made in the page: its text by page, as the PDF core reads it. */
  async function pdf() {
    const n = await native();
    const { documentPdf } = await mod('/src/editor/pdfpages.js');
    const made = await documentPdf(await model(), { core: n.core, settings: app().state.settings, name: 'x' });
    return { ...made, bytes: n.fromBase64(made.data) };
  }
  /** Draws with the pointer on the surface of a mode: points in screen px. */
  function drag(el, points, { shift = false, pressure = 0.5, type = 'mouse' } = {}) {
    const fire = (name, [x, y], buttons) => el.dispatchEvent(new PointerEvent(name, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: name === 'pointermove' ? -1 : 0, buttons, pressure, pointerId: 1, pointerType: type, isPrimary: true, shiftKey: shift }));
    fire('pointerdown', points[0], 1);
    for (const p of points.slice(1)) fire('pointermove', p, 1);
    fire('pointerup', points[points.length - 1], 0);
  }
  /** A picture's drawn pixels: how many are not transparent, and its size. */
  async function pixels(img) {
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 20) n += 1;
    return { n, w: c.width, h: c.height };
  }

  return [
    // ── decorative text and text effects
    ['writing', 'wordArt', 'the dialog draws its preview and puts the art in; a double click edits it', async () => {
      await page('<p>Before </p>');
      caretAt(body().querySelector('p'), -1);
      const done = exec('wordArt');
      const box = await dialogBox('wordart');
      await sleep(150);
      expect(box.querySelectorAll('[data-preset]').length === 12 && box.querySelectorAll('[data-warp]').length === 28, 'styles or shapes are missing');
      const text = box.querySelector('[data-art="text"]');
      text.value = 'Hello 안녕';
      text.dispatchEvent(new Event('input', { bubbles: true }));
      box.querySelector('[data-warp="archUp"]').click();
      const c = box.querySelector('.art-preview canvas');
      const seen = [...c.getContext('2d').getImageData(0, 0, c.width, c.height).data].filter((x, i) => i % 4 === 3 && x > 20).length;
      expect(seen > 300, () => `the preview is empty (${seen})`);
      press(box, 'ok');
      await done;
      const img = $('img[data-graphic="wordart"]');
      const art = JSON.parse(img.dataset.graphicData);
      expect(art.text === 'Hello 안녕' && art.warp === 'archUp' && img.alt === art.text, () => JSON.stringify(art));
      const p = await pixels(img);
      expect(p.n > 500, 'the art is empty');
      img.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      const again = await dialogBox('wordart');
      expect(again.querySelector('[data-art="text"]').value === 'Hello 안녕', 'the dialog is not filled in');
      press(again, 'cancel');
      await settle();
    }, WEB],
    ['writing', 'wordArt', 'stays editable and keeps its scale; saved in .docx and .odt with its look', async () => {
      await page('<p>Before</p>');
      caretAt($('p'), -1);
      await plus().wordArt({ text: 'ART', size: 40, warp: 'wave1' });
      const img = $('img[data-graphic="wordart"]');
      const w = parseFloat(img.style.width);
      img.style.width = `${w / 2}pt`;
      await plus().wordArt({ text: 'ART ART', size: 40, warp: 'wave1' }, img);
      expect(near(parseFloat(img.style.width), w, w * 0.25), () => `the new text is ${img.style.width}, at half size it should be about ${w}`);
      for (const f of ['docx', 'odt', 'odocx']) { const back = await roundTrip(f); expect(back.includes('ART ART') && back.includes('wave1'), `.${f} lost the art`); }
      // An .odocx or a file with only the text and look: drawn again here.
      img.removeAttribute('src');
      await app().word.drawGraphics(v());
      expect(/^data:image\/png/.test(img.src), 'not drawn from its data');
    }],
    ['writing', 'textEffects', 'outline, shadow and glow on the selection; changed and taken off again', async () => {
      await page('<p>Alpha beta gamma</p>');
      selectText(body(), 'beta');
      await plus().textEffects({ effect: 'outline:#c00000:0.75;glow:#ffc000:4' });
      const span = $('[data-fx]');
      expect(span?.textContent === 'beta' && getComputedStyle(span).textShadow !== 'none' && getComputedStyle(span).webkitTextStrokeWidth === '1px', () => `not shown: ${span?.outerHTML}`);
      selectText(body(), 'beta');
      await plus().textEffects({ effect: 'shadow:#808080:1:1:2' });
      expect(body().querySelectorAll('[data-fx]').length === 1 && $('[data-fx]').dataset.fx.startsWith('shadow'), () => body().innerHTML);
      for (const f of ['docx', 'odt', 'odocx']) expect((await roundTrip(f)).includes('shadow:#808080'), `.${f} lost the effect`);
      const made = await pdf();
      expect(made.pages === 1 && made.drawn >= 1, () => `the PDF shows no effect (${made.drawn})`);
      selectText(body(), 'beta');
      await plus().textEffects({ effect: '' });
      expect(!$('[data-fx]') && body().textContent === 'Alpha beta gamma', () => body().innerHTML);
    }, { inPage: true }],
    ['writing', 'textEffects', 'the dialog shows the sample with the chosen effect', async () => {
      await page('<p>Alpha beta</p>');
      selectText(body(), 'Alpha');
      const done = exec('textEffects');
      const box = await dialogBox('texteffects');
      box.querySelectorAll('[data-effect]')[7].click();
      expect(getComputedStyle(box.querySelector('.fx-preview span')).textShadow !== 'none', 'the sample has no effect');
      press(box, 'ok');
      await done;
      expect($('[data-fx]')?.textContent === 'Alpha', 'not applied');
    }, WEB],

    // ── Hanja
    ['writing', 'hanja', 'F9 at a word: candidates with readings and meanings; the chosen form goes in', async () => {
      await page('<p>우리의 학교는 크다</p>');
      caretAt($('p'), 6);
      const done = exec('hanja');
      const box = await dialogBox('hanja');
      const list = [...box.querySelectorAll('[data-pick] .hanja-han')].map((e) => e.textContent);
      expect(list.includes('學校'), () => `candidates: ${list.join(' ')}`);
      box.querySelectorAll('[data-pick]')[list.indexOf('學校')].click();
      const form = box.querySelector('[data-hanja-form]');
      form.value = 'hangulHan';
      form.dispatchEvent(new Event('change', { bubbles: true }));
      expect(box.querySelector('.hanja-result').textContent.startsWith('학교(學校)'), () => box.querySelector('.hanja-result').textContent);
      press(box, 'ok');
      await done;
      expect(body().textContent === '우리의 학교(學校)는 크다', () => body().textContent);
    }, WEB],
    ['writing', 'hanja', 'every form; the reading above as ruby text; the user’s own words come first', async () => {
      const hanja = await mod('/src/domain/hanja.js');
      for (const [form, want] of [['han', '學校'], ['hanHangul', '學校(학교)'], ['hangulHan', '학교(學校)']]) {
        await page('<p><b>학교</b></p>');
        selectText(body(), '학교');
        await plus().hanja({ form, parts: [{ text: '학교', han: '學校' }] });
        expect($('b')?.textContent === want, () => `${form}: ${body().innerHTML}`);
      }
      await page('<p>학교</p>');
      selectText(body(), '학교');
      await plus().hanja({ form: 'ruby', parts: [{ text: '학교', han: '學校' }] });
      expect($('.ruby')?.dataset.ruby === '학교' && $('.rb').textContent === '學校', () => body().innerHTML);
      hanja.addUserWord('마이단어', '馬耳單語', 'test');
      try { expect(hanja.lookup('마이단어')[0]?.han === '馬耳單語' && hanja.segments('마이단어를')[0].words[0].own, 'the user’s word is not found'); } finally { hanja.removeUserWord('마이단어', '馬耳單語'); }
    }],
    ['writing', 'hanjaToHangul', 'Hanja goes back to Hangul (also with F9, and from ruby text)', async () => {
      await page('<p>大韓民國의 歷史와 女子, 학교(學校)</p>');
      const range = document.createRange();
      range.selectNodeContents($('p'));
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      app().api.rememberRange();
      await exec('hanjaToHangul');
      expect(body().textContent === '대한민국의 역사와 여자, 학교', () => body().textContent);
      await page('<p>이 歷史 책</p>');
      caretAt($('p'), 3);
      await exec('hanja');
      expect(body().textContent === '이 역사 책', () => body().textContent);
      await page('<p>a <span class="ruby" data-ruby="한자"><span class="rb">漢字</span></span> b</p>');
      range.selectNodeContents($('p'));
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      app().api.rememberRange();
      await plus().hanjaToHangul();
      expect(body().textContent === 'a 한자 b' && !$('.ruby'), () => body().innerHTML);
    }],
    ['writing', 'hanja', 'works in a spreadsheet’s cell and in a presentation’s text', async () => {
      await app().newOffice('sheet');
      await settle();
      const s = app().activeEditor('sheet');
      await s.apply('test', [{ op: 'set', sheet: s.sheetIndex, r: 0, c: 0, input: '학교' }]);
      s.select(0, 0);
      await plus().hanja({ form: 'hanHangul', parts: [{ text: '학교', han: '學校' }] });
      await settle();
      expect(await until(() => s.cellInput(0, 0) === '學校(학교)', 3000, 'the cell'), 'the cell did not change');
      await exec('hanjaToHangul');
      await until(() => s.cellInput(0, 0) === '학교', 3000, 'the cell read back');
      await app().newOffice('slide');
      await settle();
      const e = app().activeEditor('slide');
      const el = e.slide.elements.find((x) => x.text);
      e.change('test', () => { el.text.paragraphs = [{ runs: [{ text: '역사' }] }]; });
      e.select([el.id]);
      await plus().hanja({ form: 'han', parts: [{ text: '역사', han: '歷史' }] });
      await settle();
      const now = e.find(el.id).text.paragraphs[0].runs.map((r) => r.text).join('');
      expect(now === '歷史', () => `the slide says ${now}`);
    }],

    // ── ruby, enclosed letters
    ['writing', 'rubyText', 'a note over or under a word, changed and taken away; in files and on paper', async () => {
      await page('<p>Say hello now</p>');
      selectText(body(), 'hello');
      await plus().rubyText({ text: 'greeting', position: 'over' });
      const el = $('.ruby');
      expect(el?.dataset.ruby === 'greeting' && el.offsetHeight > parseFloat(getComputedStyle(el).fontSize) * 1.6, 'no note over the word');
      for (const f of ['docx', 'odt', 'hwpx', 'hwp', 'odocx']) expect((await roundTrip(f)).includes('"ruby":"greeting"'), `.${f} lost the ruby text`);
      const html = new TextDecoder().decode(await exported('html'));
      expect(html.includes('data-ruby="greeting"') && html.includes('.ruby::before'), 'not in the printed page');
      const made = await pdf();
      const n = await native();
      const text = JSON.stringify(await n.core('pdf.open', { data: made.data }).catch(() => ''));
      expect(made.pages === 1 && text.length > 2, 'no PDF');
      await plus().rubyText({ text: 'under', position: 'under' }, el);
      expect($('.ruby').dataset.under === '1' && $('.ruby').dataset.ruby === 'under', 'not changed');
      await plus().rubyText({ text: '' }, $('.ruby'));
      expect(body().textContent === 'Say hello now' && !$('.ruby'), () => body().innerHTML);
    }],
    ['writing', 'rubyText', 'the dialog suggests the reading of a Hanja word', async () => {
      await page('<p>漢字 시험</p>');
      caretAt($('p'), 1);
      const done = exec('rubyText');
      const box = await dialogBox('form');
      expect(box.querySelector('[data-field="text"]').value === '한자', () => box.querySelector('[data-field="text"]').value);
      press(box, 'ok');
      await done;
      expect($('.ruby')?.dataset.ruby === '한자', () => body().innerHTML);
    }, WEB],
    ['writing', 'encloseChars', 'letters in a shape and over one another; in files and changed again', async () => {
      await page('<p>No 12 x</p>');
      selectText(body(), '12');
      await plus().encloseChars({ text: '12', shape: 'circle', stack: false });
      const el = $('.enclose');
      expect(el?.dataset.enclose === 'circle' && el.dataset.n === '2' && near(el.offsetWidth, el.offsetHeight, 1), () => body().innerHTML);
      for (const f of ['docx', 'odocx', 'hwpx']) expect((await roundTrip(f)).includes('"enclose":"circle"'), `.${f} lost the circle`);
      await plus().encloseChars({ text: '가나', shape: '', stack: true }, el);
      expect($('.enclose').dataset.stack === '1' && $('.enclose').textContent === '가나', () => body().innerHTML);
    }],
    ['writing', 'encloseChars', 'the dialog previews the shape', async () => {
      await page('<p>x</p>');
      caretAt($('p'), -1);
      const done = exec('encloseChars');
      const box = await dialogBox('enclose');
      const text = box.querySelector('[data-enclose-text]');
      text.value = '주';
      text.dispatchEvent(new Event('input', { bubbles: true }));
      box.querySelector('[data-shape="squareFill"]').click();
      expect(box.querySelector('.enclose-preview [data-enclose="squareFill"]')?.textContent === '주', 'no preview');
      press(box, 'ok');
      await done;
      expect($('.enclose')?.dataset.enclose === 'squareFill', () => body().innerHTML);
    }, WEB],

    // ── quick parts and cover pages
    ['writing', 'quickPartNew', 'saves the selection under a name; whole blocks stay blocks', async () => {
      await page('<p>Kind <b>regards</b>, Kim</p><p>Second</p>');
      const before = localStorage.getItem('myomnidocs.quickparts');
      try {
        selectText(body(), 'regards');
        const one = await plus().quickPartNew({ name: 'greet', category: 'Mail' });
        expect(one?.html.includes('regards'), () => JSON.stringify(one));
        const range = document.createRange();
        range.setStart($('p').firstChild, 1);
        range.setEnd(body().children[1].firstChild, 3);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        app().api.rememberRange();
        const two = await plus().quickPartNew({ name: 'two blocks', category: 'Mail' });
        expect(/<p>Kind <b>regards<\/b>, Kim<\/p><p>Second<\/p>/.test(two.html), () => two.html);
      } finally { if (before === null) localStorage.removeItem('myomnidocs.quickparts'); else localStorage.setItem('myomnidocs.quickparts', before); }
    }],
    ['writing', 'quickParts', 'the gallery shows the parts by category, renames, deletes and inserts', async () => {
      const store = await mod('/src/domain/quickparts.js');
      const before = localStorage.getItem('myomnidocs.quickparts');
      try {
        localStorage.removeItem('myomnidocs.quickparts');
        store.savePart({ name: 'sign', category: 'Mail', html: '<b>Kim</b>' });
        store.savePart({ name: 'table', category: 'Tables', html: '<table><tbody><tr><td>1</td></tr></tbody></table>' });
        await page('<p>End: </p>');
        caretAt($('p'), -1);
        const done = exec('quickParts');
        const box = await dialogBox('gallery');
        expect(box.querySelectorAll('[data-item]').length === 2 && box.querySelectorAll('[data-category]').length === 3, 'parts or categories are missing');
        box.querySelector('[data-item]').click();
        box.querySelector('[data-part-field="name"]').value = 'signature';
        box.querySelector('[data-part-rename]').click();
        expect(store.quickParts().some((p) => p.name === 'signature') && store.quickParts().length === 2, 'not renamed');
        press(box, 'ok');
        await done;
        expect($('p b')?.textContent === 'Kim', () => body().innerHTML);
      } finally { if (before === null) localStorage.removeItem('myomnidocs.quickparts'); else localStorage.setItem('myomnidocs.quickparts', before); }
    }, WEB],
    ['writing', 'quickPartExpand', 'Alt+I after a typed name puts its part there', async () => {
      const store = await mod('/src/domain/quickparts.js');
      const before = localStorage.getItem('myomnidocs.quickparts');
      try {
        store.savePart({ name: '주소zz', category: '', html: '서울시 <i>중구</i>' });
        await page('<p>보낼 곳: 주소zz</p>');
        caretAt($('p'), -1);
        await exec('quickPartExpand');
        expect(body().textContent === '보낼 곳: 서울시 중구' && $('i'), () => body().innerHTML);
        app().undo();
        expect(body().textContent.endsWith('주소zz'), 'undo does not bring the name back');
      } finally { if (before === null) localStorage.removeItem('myomnidocs.quickparts'); else localStorage.setItem('myomnidocs.quickparts', before); }
    }],
    ['writing', 'quickPartsExport', 'writes every part to a file', async () => {
      const store = await mod('/src/domain/quickparts.js');
      const before = localStorage.getItem('myomnidocs.quickparts');
      try {
        store.savePart({ name: 'exp', category: 'A', html: '<p>one</p>' });
        const data = JSON.parse(await plus().quickPartsExport({ textOnly: true }));
        expect(data.kind === 'quickparts' && data.parts.some((p) => p.name === 'exp'), 'the part is not in the file');
      } finally { if (before === null) localStorage.removeItem('myomnidocs.quickparts'); else localStorage.setItem('myomnidocs.quickparts', before); }
    }],
    ['writing', 'quickPartsImport', 'adds the parts of a file, without what could run; refuses other files', async () => {
      const store = await mod('/src/domain/quickparts.js');
      const before = localStorage.getItem('myomnidocs.quickparts');
      try {
        const n = await plus().quickPartsImport({ text: JSON.stringify({ kind: 'quickparts', parts: [{ name: 'imp', category: 'B', html: '<p onclick="x()">two<script>1</script></p>' }] }) });
        const part = store.quickParts().find((p) => p.name === 'imp');
        expect(n === 1 && part.html === '<p>two</p>', () => JSON.stringify(part));
        expect((await plus().quickPartsImport({ text: '{"a":1}' })) === 0, 'took another file');
      } finally { if (before === null) localStorage.removeItem('myomnidocs.quickparts'); else localStorage.setItem('myomnidocs.quickparts', before); }
    }],
    ['writing', 'coverPage', 'a design as large as the paper with fields to fill in; another keeps what was typed', async () => {
      await page('<p>The text</p>');
      await plus().coverPage({ id: 'band' });
      await settle();
      const img = $('img');
      await img.decode();
      const sheet = v().sheets.querySelector('.sheet').getBoundingClientRect();
      const r = img.getBoundingClientRect();
      expect(near(r.left, sheet.left, 2) && near(r.top, sheet.top, 2) && near(r.width, sheet.width, 2) && near(r.height, sheet.height, 2), () => `picture ${[r.left, r.top, r.width, r.height].map(Math.round)} paper ${[sheet.left, sheet.top, sheet.width, sheet.height].map(Math.round)}`);
      expect(v().pages === 2 && plus().coverFields().length === 4, () => `${v().pages} pages, ${plus().coverFields().length} fields`);
      const title = plus().coverFields()[0];
      app().edit('control', () => { plus().fillControl(title, 'Annual report'); return true; });
      await plus().coverPage({ id: 'waves' });
      await settle();
      expect(body().querySelectorAll('img').length === 1 && plus().coverFields()[0].textContent === 'Annual report', 'the title is gone or there are two covers');
      const back = await roundTrip('docx');
      expect(back.includes('Annual report') && back.includes('cover-title') && back.includes('behind'), '.docx lost the cover');
    }],
    ['writing', 'coverPage', 'printed: the picture keeps the size of the paper, on a sheet without margins; a saved one too', async () => {
      await page('<p>The text</p>');
      await plus().coverPage({ id: 'blocks' });
      await settle();
      const model = await app().modelOf(app().activeDoc());
      const native = await mod('/src/platform/native.js');
      const html = new TextDecoder().decode(native.fromBase64(await native.core('export', { doc: model, format: 'html' })));
      const printed = (await mod('/src/editor/paged.js')).coverOnPaper(html, model.page);
      expect(/@page cover \{ margin: 0/.test((await mod('/src/ui/printwindow.js')).printStyle({ kind: 'document', docSetup: true, docPage: { width: 210, height: 297, margins: [20, 20, 20, 20] }, pageNumbers: 'none' })), 'no page rule for the cover');
      const frame = document.createElement('iframe');
      frame.style.cssText = 'position:fixed;left:0;top:0;width:1200px;height:1400px;';
      document.body.append(frame);
      try {
        frame.srcdoc = printed;
        await new Promise((done) => { frame.onload = done; });
        const sheet = frame.contentDocument.querySelector('section').getBoundingClientRect();
        const img = frame.contentDocument.querySelector('section img').getBoundingClientRect();
        const mm = 96 / 25.4;
        expect(near(img.width, model.page.width * mm, 2) && near(img.height, model.page.height * mm, 2) && near(img.left, sheet.left, 2) && near(img.top, sheet.top, 2), () => `picture ${[img.left, img.top, img.width, img.height].map(Math.round)} sheet ${[sheet.left, sheet.top, sheet.width, sheet.height].map(Math.round)}`);
        expect(!frame.contentDocument.querySelector('section').textContent.includes('The text') && frame.contentDocument.body.textContent.includes('The text'), 'the text is on the cover or gone');
      } finally { frame.remove(); }
      // The document read again (no inline style of ours left): the same size on the page.
      const toEditor = await native.core('toEditor', { doc: model });
      app().edit('test', () => { body().innerHTML = toEditor.html ?? toEditor.body; return true; });
      await settle();
      await $('img').decode();
      const paper = v().sheets.querySelector('.sheet').getBoundingClientRect();
      const r = $('img').getBoundingClientRect();
      expect(near(r.width, paper.width, 2) && near(r.left, paper.left, 2), () => `read again: ${Math.round(r.width)} of ${Math.round(paper.width)}`);
    }],
    ['writing', 'coverPage', 'the gallery shows every design', async () => {
      await page('<p>The text</p>');
      const done = exec('coverPage');
      const box = await dialogBox('gallery');
      expect(box.querySelectorAll('[data-item] img').length === 8, 'not eight designs');
      box.querySelector('[data-item="night"]').click();
      press(box, 'ok');
      await done;
      expect(plus().coverBlocks().length === 6, 'no cover');
    }, WEB],
    ['writing', 'coverPage', 'a vertical text: every design stays on one page', async () => {
      await page('<p>The text</p>');
      await exec('verticalText');
      try {
        const { COVER_IDS } = await mod('/src/domain/covers.js');
        for (const id of COVER_IDS) { await plus().coverPage({ id }); await settle(); expect(v().pages === 2, () => `${id}: ${v().pages} pages`); }
        await $('img').decode();
        const sheet = v().sheets.querySelector('.sheet').getBoundingClientRect();
        const r = $('img').getBoundingClientRect();
        expect(near(r.left, sheet.left, 2) && near(r.top, sheet.top, 2) && near(r.width, sheet.width, 2), () => `picture ${[r.left, r.top, r.width].map(Math.round)} paper ${[sheet.left, sheet.top, sheet.width].map(Math.round)}`);
      } finally { await exec('verticalText'); }
    }],
    ['writing', 'coverRemove', 'takes the cover away and leaves the text', async () => {
      await page('<p>The text</p>');
      await plus().coverPage({ id: 'side' });
      await exec('coverRemove');
      expect(body().textContent.trim() === 'The text' && !$('hr') && !$('img'), () => body().innerHTML);
    }],

    // ── the thesaurus
    ['writing', 'thesaurus', 'synonyms in English and Korean; the chosen one replaces the word in its case', async () => {
      const th = await mod('/src/domain/thesaurus.js');
      const en = await th.lookUp('happy');
      const ko = await th.lookUp('행복');
      expect(en.groups.some((g) => g.words.includes('glad')) && en.opposites.includes('unhappy'), () => JSON.stringify(en).slice(0, 200));
      expect(ko.lang === 'ko' && ko.groups.length + ko.opposites.length > 0, () => JSON.stringify(ko).slice(0, 200));
      await page('<p>Happy days</p>');
      caretAt($('p'), 2);
      await plus().thesaurus({ word: 'glad', action: 'replace' });
      expect(body().textContent === 'Glad days', () => body().textContent);
    }],
    ['writing', 'thesaurus', 'the dialog lists the meanings and replaces', async () => {
      await page('<p>a quick fox</p>');
      caretAt($('p'), 4);
      const done = exec('thesaurus');
      const box = await dialogBox('thesaurus');
      await until(() => box.querySelector('[data-word]'), 8000, 'the synonyms');
      const pick = [...box.querySelectorAll('[data-word]')].find((b) => b.dataset.word === 'fast') ?? box.querySelector('[data-word]');
      const word = pick.dataset.word;
      pick.click();
      press(box, 'replace');
      await done;
      expect(body().textContent === `a ${word} fox`, () => body().textContent);
    }, WEB],

    // ── form fields
    ['writing', 'controlText', 'shows its prompt, gives way to typing and comes back when emptied', async () => {
      await page('<p>Name: </p>');
      caretAt($('p'), -1);
      await exec('controlText');
      const el = $('.ctl');
      expect(el?.dataset.kind === 'text' && el.dataset.empty, () => body().innerHTML);
      await sleep(60);
      document.execCommand('insertText', false, 'Kim');
      await settle();
      expect($('.ctl').textContent.replace(/\u200b/g, '') === 'Kim' && !$('.ctl').dataset.empty, () => body().innerHTML);
      const back = await roundTrip('docx');
      expect(back.includes('"kind":"text"') && back.includes('"Kim"') && !back.includes('\u200b'), () => back.slice(0, 900));
      caretAt($('.ctl'), -1);
      await sleep(60);
      for (let i = 0; i < 3; i += 1) document.execCommand('delete');
      plus().fillControl($('.ctl'), '');
      expect($('.ctl').dataset.empty === '1' && JSON.parse($('.ctl').dataset.ctl).prompt, 'not empty again');
    }],
    ['writing', 'controlRich', 'keeps formatted text', async () => {
      await page('<p>Note: </p>');
      caretAt($('p'), -1);
      const el = await plus().insertControl('rich', { text: 'bold words' });
      selectText(el, 'bold');
      await exec('bold');
      const back = await roundTrip('docx');
      expect(back.includes('"kind":"rich"') && back.includes('"bold":true'), () => back.slice(0, 900));
    }],
    ['writing', 'controlCheck', 'a click ticks it', async () => {
      await page('<p>Agree </p>');
      caretAt($('p'), -1);
      await exec('controlCheck');
      const el = $('.ctl');
      expect(el.textContent === '☐', 'not an empty box');
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      await settle();
      expect(el.textContent === '☒' && JSON.parse(el.dataset.ctl).checked, 'not ticked');
      for (const f of ['docx', 'odt', 'odocx']) expect((await roundTrip(f)).includes('"checked":true'), `.${f} lost the tick`);
    }],
    ['writing', 'controlDrop', 'asks for its items; a click lists them', async () => {
      await page('<p>City </p>');
      caretAt($('p'), -1);
      await plus().insertControl('dropdown', { title: 'City', items: ['Seoul', 'Busan'] });
      const el = $('.ctl');
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      const item = await until(() => [...document.querySelectorAll('.popup-menu .menu-item')].find((b) => b.textContent.includes('Busan')), 3000, 'the list');
      item.click();
      await settle();
      expect(el.textContent === 'Busan' && !el.dataset.empty, () => body().innerHTML);
      const back = await roundTrip('docx');
      expect(back.includes('"items":["Seoul","Busan"]'), 'the items are not in the .docx');
    }, WEB],
    ['writing', 'controlDrop', 'keeps its items and choice in files', async () => {
      await page('<p>City </p>');
      caretAt($('p'), -1);
      const el = await plus().insertControl('dropdown', { items: ['Seoul', 'Busan'] });
      app().edit('control', () => { plus().fillControl(el, 'Seoul'); return true; });
      for (const f of ['docx', 'odt', 'hwpx', 'odocx']) { const back = await roundTrip(f); expect(back.includes('Busan') && back.includes('"text":"Seoul"'), `.${f} lost the list`); }
    }],
    ['writing', 'controlCombo', 'takes a choice or typed text', async () => {
      await page('<p>Fruit </p>');
      caretAt($('p'), -1);
      const el = await plus().insertControl('combo', { items: ['Apple', 'Pear'] });
      app().edit('control', () => { plus().fillControl(el, 'Plum'); return true; });
      expect($('.ctl').textContent === 'Plum' && (await roundTrip('docx')).includes('"kind":"combo"'), () => body().innerHTML);
    }],
    ['writing', 'controlDate', 'shows the date in its format', async () => {
      const c = await mod('/src/editor/controls.js');
      await page('<p>On </p>');
      caretAt($('p'), -1);
      await exec('controlDate');
      expect($('.ctl')?.dataset.kind === 'date', () => body().innerHTML);
      expect(c.dateIn('2026-02-03', 'yyyy년 M월 d일') === '2026년 2월 3일' && c.dateIn('2026-02-03', 'MM/dd/yyyy') === '02/03/2026', 'the format is wrong');
    }],
    ['writing', 'controlProps', 'name, prompt, choices and locks', async () => {
      await page('<p>x </p>');
      caretAt($('p'), -1);
      const el = await plus().insertControl('dropdown', { items: ['A'] });
      await plus().controlProps({ title: 'Pick', prompt: 'Choose now', items: ['A', 'B'], lockDelete: true }, el);
      const c = JSON.parse(el.dataset.ctl);
      expect(c.title === 'Pick' && c.items.length === 2 && c.lockDelete && el.textContent === 'Choose now', () => el.outerHTML);
      const back = await roundTrip('docx');
      expect(back.includes('"lockDelete":true') && back.includes('Choose now'), 'the lock or the prompt is not in the .docx');
      expect(plus().controlRemove(el) === false, 'a locked field was taken away');
    }],
    ['writing', 'controlRemove', 'the field goes, its text stays', async () => {
      await page('<p>x </p>');
      caretAt($('p'), -1);
      await plus().insertControl('text', { text: 'kept' });
      caretAt($('.ctl'), 2);
      await exec('controlRemove');
      expect(!$('.ctl') && body().textContent.includes('kept'), () => body().innerHTML);
    }],
    ['writing', 'controlNext', 'Tab goes from field to field, also while only fields can be filled in', async () => {
      await page('<p>a <span class="ctl" data-kind="text" data-ctl=\'{"id":"1","kind":"text"}\'>one</span> b <span class="ctl" data-kind="text" data-ctl=\'{"id":"2","kind":"text"}\'>two</span></p>');
      caretAt(body().querySelectorAll('.ctl')[0], 1);
      await exec('controlNext');
      expect(body().querySelectorAll('.ctl')[1].contains(getSelection().focusNode) || body().querySelectorAll('.ctl')[1].classList.contains('ctl-focus'), 'not in the second field');
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
      expect(body().querySelectorAll('.ctl')[0].classList.contains('ctl-focus') && !body().textContent.includes('\t'), 'Tab did not go round to the first');
    }],
    ['writing', 'controlPrev', 'goes back', async () => {
      await page('<p>a <span class="ctl" data-kind="text" data-ctl=\'{"id":"1","kind":"text"}\'>one</span> b <span class="ctl" data-kind="text" data-ctl=\'{"id":"2","kind":"text"}\'>two</span></p>');
      caretAt(body().querySelectorAll('.ctl')[1], 1);
      await exec('controlPrev');
      expect(body().querySelectorAll('.ctl')[0].classList.contains('ctl-focus'), 'not in the first field');
    }],
    ['writing', 'fillMode', 'only the fields take text; the protection is in the file; ends again', async () => {
      await page('<p>Name <span class="ctl" data-kind="text" data-ctl=\'{"id":"1","kind":"text","empty":true,"prompt":"Type"}\' data-empty="1">Type</span></p>');
      await exec('fillMode');
      await settle();
      const el = $('.ctl');
      expect(body().contentEditable === 'false' && el.contentEditable === 'true', 'the text is not locked or the field is');
      expect(app().edit('bold', () => true) === false, 'a command changed the locked text');
      await sleep(60);
      document.execCommand('insertText', false, 'Lee');
      await settle();
      expect(el.textContent.replace(/\u200b/g, '') === 'Lee', () => el.outerHTML);
      const back = await roundTrip('docx');
      expect(back.includes('"mode":"forms"') && back.includes('Lee'), 'the .docx is not for filling in only');
      await exec('fillMode');
      expect(body().contentEditable === 'true', 'still locked');
    }],

    // ── drawing a table, ink
    ['writing', 'drawTable', 'a drag draws a table, a line in it splits the cells', async () => {
      await page('<p>Above</p><p>Below</p>');
      await exec('drawTable');
      const surface = document.querySelector('.mode-surface.table');
      const r = $('p').getBoundingClientRect();
      drag(surface, [[r.left + 10, r.bottom + 4], [r.left + 120, r.bottom + 60], [r.left + 230, r.bottom + 100]]);
      await settle();
      let table = $('table');
      expect(table && table.rows.length === 1 && table.rows[0].cells.length === 1, () => `no table: ${body().innerHTML.slice(0, 300)}`);
      let t = table.getBoundingClientRect();
      drag(surface, [[t.left + t.width / 2, t.top + 2], [t.left + t.width / 2, t.bottom - 2]]);
      await settle();
      table = $('table');
      t = table.getBoundingClientRect();
      drag(surface, [[t.left + 3, t.top + t.height / 2], [t.right - 3, t.top + t.height / 2]]);
      await settle();
      expect($('table').rows.length === 2 && $('table').rows[0].cells.length === 2, () => `${$('table').rows.length} rows: ${$('table').outerHTML.slice(0, 400)}`);
      document.querySelector('.table-bar [data-pen-done]').click();
      expect(!document.querySelector('.mode-surface'), 'the mode did not end');
    }],
    ['writing', 'eraseTable', 'the eraser takes a line away and joins the cells; Shift hides it', async () => {
      await page('<p>x</p><table style="width:300px"><tbody><tr><td><p>a</p></td><td><p>b</p></td></tr><tr><td><p>c</p></td><td><p>d</p></td></tr></tbody></table><p>y</p>');
      await exec('eraseTable');
      const surface = document.querySelector('.mode-surface.table');
      let [a, b] = [...$('table').rows[0].cells].map((c) => c.getBoundingClientRect());
      const y = (a.top + a.bottom) / 2;
      drag(surface, [[b.left - 6, y], [b.left + 6, y]]);
      await settle();
      expect($('table').rows[0].cells.length === 1 && $('table').rows[0].cells[0].colSpan === 2 && $('table').rows[0].textContent.includes('b'), () => $('table').outerHTML);
      [a, b] = [...$('table').rows[1].cells].map((c) => c.getBoundingClientRect());
      const z = (a.top + a.bottom) / 2;
      drag(surface, [[b.left - 6, z], [b.left + 6, z]], { shift: true });
      await settle();
      expect($('table').rows[1].cells.length === 2 && /hidden/.test($('table').rows[1].outerHTML), () => $('table').rows[1].outerHTML);
      const back = await roundTrip('docx');
      expect(/"(none|hidden|nil)/.test(back), () => back.slice(0, 1500) + 'the hidden line is not in the .docx');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(!plus().modes.active(), 'Esc does not end the eraser');
    }],
    ['writing', 'inkMode', 'pen strokes with pressure become a picture over the text; the eraser rubs them out', async () => {
      await page('<p>Above</p><p>Below</p>');
      await exec('inkMode');
      const surface = document.querySelector('.ink-surface');
      const r = $('p').getBoundingClientRect();
      drag(surface, Array.from({ length: 12 }, (_, i) => [r.left + 20 + i * 8, r.top + 10 + Math.sin(i) * 8]), { pressure: 0.8, type: 'pen' });
      await settle();
      const img = $('img[data-graphic="drawing"]');
      expect(img, 'no picture of the stroke');
      const data = JSON.parse(img.dataset.graphicData);
      expect(data.ink && data.strokes.length === 1 && near(data.strokes[0].points[2].p, 0.8, 0.05), () => JSON.stringify(data).slice(0, 300));
      expect((await pixels(img)).n > 100, 'the stroke is not drawn');
      const i = img.getBoundingClientRect();
      expect(near(i.left, r.left + 20, 12) && i.width > 70, () => `the stroke is at ${Math.round(i.left)}, drawn at ${Math.round(r.left + 20)}`);
      const back = await roundTrip('docx');
      expect(back.includes('strokes') && back.includes('front'), 'the .docx lost the strokes');
      const made = await pdf();
      expect(made.bytes.length > 1500, 'the PDF has no picture');
      document.querySelector('[data-ink-tool="eraser"]').click();
      drag(surface, [[i.left + i.width / 2, i.top - 6], [i.left + i.width / 2, i.bottom + 6]]);
      await settle();
      expect(!$('img[data-graphic="drawing"]'), 'the eraser left the stroke');
      document.querySelector('[data-ink-done]').click();
      expect(!document.querySelector('.ink-surface'), 'the mode did not end');
    }],
    ['writing', 'inkToText', 'handwriting becomes a paragraph of text where it was written, in one step; a drawing stays', async () => {
      const { written } = await import(h.partUrl('penstrokes.js'));
      const every = (q) => [...v().body.querySelectorAll(q)];
      await page('<p>Above</p><p>Below</p>');
      await exec('inkMode');
      document.querySelector('[data-ink-tool="pen"]').click();
      const surface = document.querySelector('.ink-surface');
      const r = $('p').getBoundingClientRect();
      for (const s of written(r.left + 20, r.top + 4, 34)) drag(surface, s, { type: 'pen' });
      await settle();
      expect(every('img[data-graphic="drawing"]').length === 1, 'no handwriting on the page');
      document.querySelector('[data-ink-text]').click();
      await until(() => !$('img[data-graphic="drawing"]'), 20000, 'the handwriting gone');
      expect(every('p').map((p) => p.textContent).join('|') === 'Above|우리 나라|Below', () => every('p').map((p) => p.textContent).join('|'));
      document.querySelector('[data-ink-done]').click();
      await exec('undo');
      expect($('img[data-graphic="drawing"]') && every('p').length === 2, 'one Undo does not bring the handwriting back');
      await exec('redo');
      expect(!$('img[data-graphic="drawing"]') && every('p').length === 3, 'Redo does not do it again');
      // Loops all over the page are no writing.
      await page('<p>Above</p><p>Below</p>');
      await exec('inkMode');
      const at = $('p').getBoundingClientRect();
      drag(document.querySelector('.ink-surface'), Array.from({ length: 160 }, (_, i) => [at.left + 150 + i * 0.9 + 120 * Math.cos(i * 0.9), at.top + 160 + 110 * Math.sin(i * 1.1)]));
      document.querySelector('[data-ink-done]').click();
      await settle();
      expect(await plus().inkToText() === 0 && $('img[data-graphic="drawing"]'), () => `the drawing was read as "${every('p').map((p) => p.textContent).join('|')}"`);
    }],

    // ── manuscript paper, vertical writing
    ['writing', 'manuscript', 'each letter stands in its own box: on screen, on the printed page and in files', async () => {
      const text = '가나다라마바사아자차카타파하가나다라마바사아자차카타파하';
      await page(`<p>${text}</p><p>둘째 문단 12, ab</p>`);
      await plus().manuscript({ kind: '400', color: '#c0504d' });
      await settle();
      const grid = v().sheets.querySelector('.ms-grid');
      expect(grid, 'no grid');
      const g = grid.getBoundingClientRect();
      const box = g.width / 20;
      const line = g.height / 20;
      const letters = [];
      const walker = document.createTreeWalker($('p'), NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) for (let i = 0; i < n.length; i += 1) { const q = document.createRange(); q.setStart(n, i); q.setEnd(n, i + 1); const [r] = q.getClientRects(); letters.push({ x: (r.left - g.left) / box, y: ((r.top + r.bottom) / 2 - g.top) / line }); }
      // The first letter is one box in; the 20th starts the second line.
      letters.forEach((l, i) => { const at = i + 1; expect(near(l.x, (at % 20) + 0.15, 0.16) && near(l.y, Math.floor(at / 20) + 0.5, 0.25), () => `letter ${i + 1} is at box ${l.x.toFixed(2)}, line ${l.y.toFixed(2)}`); });
      expect($('p').textContent === text && !(await model()).blocks.some((b) => JSON.stringify(b).includes('data-ms')), 'the boxes are in the text');
      const print = await app().pagedContent(new TextDecoder().decode(await exported('html')), await model(), 'x');
      expect(print.page.margins.every((m) => m === 0) && print.html.includes('pd-grid') && print.html.match(/@page/g).length === 1 && /@page[^}]*margin: 0;/.test(print.html) && (print.html.match(/class="pd-page"/g) ?? []).length === 1, 'the printed page has no grid');
      for (const f of ['docx', 'odt', 'hwpx', 'hwp', 'odocx']) { const back = await roundTrip(f); expect(back.includes('"cols":20') && back.includes(text), `.${f} lost the manuscript paper`); }
      const made = await pdf();
      expect(made.pages === 1, () => `${made.pages} PDF pages`);
      await plus().manuscript({ kind: 'none' });
      await settle();
      expect(!v().sheets.querySelector('.ms-grid') && !body().querySelector('[data-ms]'), 'the paper is still there');
    }],
    ['writing', 'manuscript', 'the dialog offers the usual papers; typing keeps the letters in their boxes', async () => {
      await page('<p>가나</p>');
      const done = exec('manuscript');
      const form = await dialogBox('form');
      fill(form, { kind: '200' });
      press(form, 'ok');
      await done;
      expect((await model()).page.manuscript?.rows === 10, 'not 200 characters');
      caretAt($('p'), -1);
      document.execCommand('insertText', false, '다');
      await settle();
      expect($('p').textContent === '가나다' && $('[data-ms]'), () => $('p').outerHTML);
    }, WEB],
    ['writing', 'verticalText', 'the space after paragraphs, headings and list indents follows the writing, on screen and printed', async () => {
      await page('<h1>제목</h1><p>하나</p><p style="margin-left:20pt;margin-bottom:12pt;">둘</p><ul><li>셋</li></ul><p>넷</p>');
      const sides = ['marginBlockStart', 'marginBlockEnd', 'marginInlineStart', 'marginInlineEnd', 'paddingInlineStart'];
      const look = (root, win) => [...root.querySelectorAll('h1, p:not(li > p), ul')].map((el) => sides.map((s) => Math.round(parseFloat(win.getComputedStyle(el)[s]) || 0)).join(' ')).join(' | ');
      const level = look(body(), window);
      await exec('verticalText');
      try {
        await settle();
        const screen = look(body(), window);
        expect(screen === level, () => `level ${level}; vertical ${screen}`);
        const model = await app().modelOf(app().activeDoc());
        const native = await mod('/src/platform/native.js');
        const html = new TextDecoder().decode(native.fromBase64(await native.core('export', { doc: model, format: 'html' })));
        const frame = document.createElement('iframe');
        document.body.append(frame);
        try {
          frame.srcdoc = html;
          await new Promise((done) => { frame.onload = done; });
          const printed = look(frame.contentDocument.body, frame.contentWindow);
          expect(printed === level, () => `level ${level}; printed ${printed}`);
        } finally { frame.remove(); }
      } finally { await exec('verticalText'); }
    }],
    ['writing', 'verticalText', 'lines run down the page from the right; pages follow one another; printed the same', async () => {
      const line = '세로로 쓴 글은 위에서 아래로, 오른쪽에서 왼쪽으로 읽습니다. ';
      await page(`<p>첫 줄</p>${`<p>${line.repeat(12)}</p>`.repeat(9)}`);
      await exec('verticalText');
      await settle();
      const sheet = v().sheets.querySelector('.sheet').getBoundingClientRect();
      const [a, b] = [...body().querySelectorAll('p')].map((p) => p.getClientRects()[0]);
      expect(a.right > b.right && a.right < sheet.right && a.right > sheet.left + sheet.width * 0.7 && near(a.top, b.top, 3), () => `first ${Math.round(a.right)}, second ${Math.round(b.right)}, paper ${Math.round(sheet.right)}`);
      expect(v().pages >= 2, () => `${v().pages} pages`);
      const last = [...$('p:last-child').getClientRects()].pop();
      const end = v().sheets.querySelectorAll('.sheet')[v().pages - 1].getBoundingClientRect();
      expect(last.top >= end.top && last.bottom <= end.bottom + 1 && last.left >= end.left, 'the last text is not on the last page');
      const print = await app().pagedContent(new TextDecoder().decode(await exported('html')), await model(), 'x');
      const pages = (print.html.match(/class="pd-page"/g) ?? []).length;
      expect(Math.abs(pages - v().pages) <= 1, () => `${pages} printed pages, ${v().pages} on screen`);
      for (const f of ['docx', 'odt', 'hwpx', 'hwp', 'rtf', 'odocx']) expect((await roundTrip(f)).includes('"vertical":true'), `.${f} lost the direction`);
      const made = await pdf();
      expect(made.pages === v().pages, () => `${made.pages} PDF pages, ${v().pages} on screen`);
      await exec('verticalText');
      await settle();
      expect(!v().stack.classList.contains('vertical') && !v().flow.style.columnWidth, 'still vertical');
    }],
    ['writing', 'textEffects', 'each dialog has a window of its own: drawn, shown at its size, and gone after Cancel', async () => {
      const tauri = globalThis.__TAURI__;
      await page('<p>happy words 학교</p>');
      const wrong = [];
      for (const [id, kind, at] of [['textEffects', 'texteffects', 'happy'], ['wordArt', 'wordart'], ['thesaurus', 'thesaurus', 'happy'], ['hanja', 'hanja', '학교'], ['encloseChars', 'enclose', 'happy'], ['coverPage', 'gallery'], ['proofSign', 'proofsigns', 'happy'], ['rubyText', 'form', 'happy'], ['app.keys', 'customize'], ['app.bar', 'customize'], ['settings', 'settings'], ['shortcuts', 'shortcuts'], ['symbol', 'symbols'], ['tabs', 'tabs']]) {
        if (!app().commands[id]) { wrong.push(`${id}: no such command`); continue; }
        if (at) selectText(body(), at); else caretAt($('p'), 2);
        const done = exec(id);
        const win = await until(async () => (await tauri.webviewWindow.getAllWebviewWindows()).find((w) => w.label.startsWith(`dlg-${kind}-`)), 6000, `the window of ${id}`);
        await until(() => win.isVisible(), 8000, `${id} shown`);
        const { width, height } = await win.innerSize();
        if (width < 250 || height < 120) wrong.push(`${id}: ${width} × ${height}`);
        await win.close(); // (as Alt+F4)
        await done;
        await settle();
      }
      expect(!wrong.length && body().textContent === 'happy words 학교', () => wrong.join('; ') || body().innerHTML);
    }, { desktop: true }],
  ];
}
