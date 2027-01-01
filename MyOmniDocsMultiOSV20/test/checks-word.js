// The word processor's further tools (src/wordtools.js): mail merge, passwords and protection,
// compare and combine, the inspector, accessibility, readability, more to insert, find and go to,
// the outline, split, side-by-side, read and immersive views, zoom, styles gallery, themes, versions
// and recovery. Loaded by test/checks.js, which passes its helpers. Each check:
// [group, command id, what it shows, async fn, opts?]. A check that answers an in-page dialog is
// WEB (on the desktop the dialog is a window of its own); its twin calls the tool with the answers.
export default function checks(h) {
  const { app, mod, expect, until, settle, exec, dialogBox, press, fill, fakeSave, setDoc, caretAt, selectText, reimport, fresh, WEB } = h;
  const word = () => app().word;
  const v = () => app().view();
  const b64 = (text) => { const bytes = new TextEncoder().encode(text); let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); };
  const CSV = 'Name,City,Amount\nAlex Kim,Seoul,120\nSam Lee,Busan,80\nJo Park,Seoul,40\n';
  const text = () => v().body.textContent;

  /** A new document with the letter "Dear «Name» from «City»." and the three records as its data. */
  async function letter() {
    // (A new word-processing document, whatever kind of document was open before.)
    await fresh();
    await setDoc('<p>Dear X</p>');
    caretAt(v().body.querySelector('p'), -1);
    await word().mailFromFile({ name: 'people.csv', data: b64(CSV) });
    expect(app().activeDoc().model.mailMerge?.records?.length === 3, 'the data did not load');
    caretAt(v().body.querySelector('p'), -1);
    await word().mailInsertField({ field: 'Name' });
    await settle();
    return v();
  }
  /** Answers the form a command opens (browser), then waits for it. */
  async function answer(id, values, button = 'ok') {
    const done = exec(id);
    const box = await dialogBox('form');
    fill(box, values);
    press(box, button);
    await done;
  }
  const native = () => mod('/src/platform/native.js');
  async function exported(model, format) {
    const n = await native();
    return n.fromBase64(await n.core('export', { doc: model, format }));
  }

  return [
    // ── file
    ['file tools', 'exportDoc', 'writes a .doc copy that reads back', async () => {
      await setDoc('<h1>Heading one</h1><p>Alpha <b>beta</b> gamma.</p>');
      const save = fakeSave();
      try {
        await exec('exportDoc');
        expect(save.saved.length === 1 && save.saved[0].name.endsWith('.doc'), () => `written as ${save.saved[0]?.name}`);
        const back = await reimport(save.saved[0].name, save.bytes(save.saved[0]));
        expect(back.includes('Alpha') && back.includes('"bold":true'), 'the .doc does not read back with its formatting');
      } finally { save.restore(); }
    }, WEB],
    ['file tools', 'exportDoc', 'the core writes a .doc (97–2003 binary) the reader opens again', async () => {
      await setDoc('<p>Alpha beta</p><table><tr><td>a</td><td>b</td></tr></table>');
      const bytes = await exported(await app().modelOf(app().activeDoc()), 'doc');
      expect(bytes[0] === 0xd0 && bytes[1] === 0xcf, 'not a compound file');
      const back = await reimport('x.doc', bytes);
      expect(back.includes('Alpha beta') && back.includes('"table"'), 'the .doc lost its text or table');
    }],
    ['file tools', 'encryptDoc', 'asks for a password; the saved .docx opens only with it', async () => {
      await exec('new');
      await setDoc('<p>Secret words</p>');
      await answer('encryptDoc', { password: 'pw123', confirm: 'pw123' });
      expect(app().activeDoc().password === 'pw123', 'the password is not kept');
      await word().encryptDoc({ password: '', confirm: '' });
    }, WEB],
    ['file tools', 'encryptDoc', 'a password encrypts the .docx; a wrong one does not open it', async () => {
      await exec('new');
      await setDoc('<p>Secret words</p>');
      await word().encryptDoc({ password: 'pw123', confirm: 'pw123' });
      const model = await app().modelOf(app().activeDoc());
      model.password = app().activeDoc().password;
      const bytes = await exported(model, 'docx');
      expect(bytes[0] === 0xd0, 'the .docx is not encrypted');
      const n = await native();
      const data = n.toBase64(bytes);
      let needed = '';
      try { await n.core('import', { name: 'x.docx', data }); } catch (error) { needed = String(error?.message ?? error); }
      expect(needed.includes('PASSWORD_REQUIRED'), () => `opened without the password (${needed})`);
      let wrong = '';
      try { await n.core('import', { name: 'x.docx', data, password: 'nope' }); } catch (error) { wrong = String(error?.message ?? error); }
      expect(wrong.includes('PASSWORD_WRONG'), 'a wrong password opened it');
      const back = JSON.stringify(await n.core('import', { name: 'x.docx', data, password: 'pw123' }));
      expect(back.includes('Secret words'), 'the right password does not open it');
      // Opened with the password through the app: asked once, then saved with it again.
      const doc = await word().openEncrypted({ file: new File([bytes], 'secret.docx'), path: 'secret.docx' }, 'pw123');
      expect(doc?.password === 'pw123' && JSON.stringify(doc.doc).includes('Secret words'), 'openEncrypted failed');
      await word().encryptDoc({ password: '', confirm: '' });
    }],
    ['file tools', 'inspectDoc', 'finds comments and properties and removes what is chosen', async () => {
      const view = await setDoc('<p>Alpha beta gamma</p>');
      selectText(view.body, 'beta');
      const review = await mod('/src/editor/review.js');
      selectText(view.body, 'beta');
      app().edit('comment', (r) => Boolean(review.addComment(r, 'A note', 'Tester')));
      const found = await word().inspectDoc({ parts: ['comments'] });
      expect(found.comments === 1, () => `found ${found.comments} comments`);
      expect(!v().body.querySelector('span[data-comment]'), 'the comment was not removed');
      expect(text().includes('Alpha beta gamma'), 'the text changed');
    }],
    ['file tools', 'versions', 'each save keeps a version; one opens again as a document', async () => {
      await exec('new');
      await setDoc('<p>First version</p>');
      await word().keepVersion(app().activeDoc(), await app().modelOf(app().activeDoc()), 'one');
      await setDoc('<p>Second version</p>');
      const before = app().state.docs.length;
      const opened = await word().versions({ index: 0 });
      expect(app().state.docs.length === before + 1 && opened, 'no document opened');
      expect(text().includes('First version'), () => `opened: ${text()}`);
    }],
    ['file tools', 'recoverDocs', 'unsaved documents of an earlier run open again', async () => {
      // An earlier run's document, as the recovery store keeps it.
      const n = await native();
      const model = await n.core('fromHtml', { html: '<p>Recovered words</p>' });
      await new Promise((resolve, reject) => {
        const req = indexedDB.open('myomnidocs-recovery', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('items');
        req.onsuccess = () => { const tx = req.result.transaction('items', 'readwrite'); tx.objectStore('items').put({ at: Date.now(), name: 'Lost.odocx', path: '', model: JSON.stringify(model) }, 'earlier:1'); tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); };
        req.onerror = () => reject(req.error);
      });
      expect((await word().recoverable()).includes('earlier:1'), 'not recoverable');
      const opened = await word().recoverDocs({ keys: 'all' });
      expect(opened.length >= 1 && text().includes('Recovered words'), 'not opened');
      expect(!(await word().recoverable()).includes('earlier:1'), 'still kept after recovering');
      // Nothing left to recover: the command says so.
      const done = exec('recoverDocs');
      const box = await dialogBox();
      press(box, 'ok');
      await done;
    }, WEB],
    ['file tools', 'recoverDocs', 'changed documents are kept aside for recovery', async () => {
      await exec('new');
      await setDoc('<p>Unsaved words</p>');
      const n = await word().keepForRecovery();
      expect(n >= 1, 'nothing kept');
      word().forget(app().activeDoc());
    }],

    // ── edit
    ['edit tools', 'findAdvanced', 'finds with wildcards and special characters', async () => {
      await setDoc('<p>bat but bitter 2024 and 7</p>');
      expect(await word().findAdvanced({ query: '<b?t>', mode: 'wildcards' }) === 2, 'wildcards: not two matches');
      expect(await word().findAdvanced({ query: '^#', mode: 'plain' }) === 5, 'special ^#: not five digits');
      expect(await word().findAdvanced({ query: '\\bb.t\\b', mode: 'regex' }) === 2, 'regex: not two');
      app().state.find.replace = '[\\1]';
      await word().findAdvanced({ query: '(<b?t>)', replace: '[\\1]', mode: 'wildcards' });
      app().api.replaceAll();
      await settle();
      expect(text().includes('[bat] [but] bitter'), () => `replaced: ${text()}`);
      Object.assign(app().state.find, { query: '', wildcards: false, regex: false });
    }],
    ['edit tools', 'findAdvanced', 'the dialog sets the search and opens the find panel', async () => {
      await setDoc('<p>colour color</p>');
      await answer('findAdvanced', { query: 'colo*r', mode: 'wildcards' });
      expect(app().state.find.wildcards && app().state.find.matches.length === 2, () => `${app().state.find.matches.length} matches`);
      expect(document.querySelector('[data-find-toggle="wildcards"].active'), 'the wildcards toggle is not on');
      Object.assign(app().state.find, { query: '', wildcards: false });
    }, WEB],
    ['edit tools', 'goTo', 'goes to a heading, a table and a bookmark', async () => {
      await setDoc('<h1>One</h1><p id="mark1">Marked</p><h2>Two</h2><table><tr><td>cell</td></tr></table>');
      const h = await word().goTo({ what: 'heading', target: '2' });
      expect(h?.textContent === 'Two', 'not the second heading');
      const tbl = await word().goTo({ what: 'table', target: '1' });
      expect(tbl?.matches('table'), 'not the table');
      const bm = await word().goTo({ what: 'bookmark', target: 'mark1' });
      expect(bm?.id === 'mark1', 'not the bookmark');
      expect(await word().goTo({ what: 'page', target: '1' }) === 0, 'not page 1');
    }],

    // ── insert
    ['insert tools', 'columnBreak', 'puts a column break that the formats keep', async () => {
      await setDoc('<p>Left column</p><p>Right column</p>');
      caretAt(v().body.querySelector('p'), -1);
      await exec('columnBreak');
      expect(v().body.querySelector('hr.column-break'), 'no column break');
      const model = await app().modelOf(app().activeDoc());
      expect(JSON.stringify(model).includes('"columnBreak"'), 'the model has no column break');
      const docx = await reimport('x.docx', await exported(model, 'docx'));
      expect(docx.includes('"columnBreak"'), 'the .docx lost it');
    }],
    ['insert tools', 'dateTime', 'inserts the date as text or as a field', async () => {
      await setDoc('<p>Today: </p>');
      caretAt(v().body.querySelector('p'), -1);
      await word().dateTime({ format: 'iso', update: false });
      const now = new Date();
      expect(text().includes(String(now.getFullYear())), () => `text: ${text()}`);
      await word().dateTime({ format: 'medium', update: true });
      expect(v().body.querySelector('span.field[data-field="date"]'), 'no date field');
    }],
    ['insert tools', 'dateTime', 'the dialog lists the formats', async () => {
      await setDoc('<p>Today: </p>');
      caretAt(v().body.querySelector('p'), -1);
      await answer('dateTime', { format: 'iso' });
      expect(/\d{4}-\d{2}-\d{2}/.test(text()), () => `text: ${text()}`);
    }, WEB],
    ['insert tools', 'insertObject', 'embeds a file in the document (it saves with it)', async () => {
      await setDoc('<p>See </p>');
      caretAt(v().body.querySelector('p'), -1);
      await word().insertObject({ name: 'notes.txt', mode: 'embed', data: b64('hello') });
      const of = (doc) => JSON.parse(JSON.stringify(doc)).blocks.flatMap((b) => b.inlines ?? []).find((i) => i.fx?.obj?.ole);
      const { core } = await mod('/src/platform/native.js');
      const model = await app().modelOf(app().activeDoc());
      for (const format of ['', 'docx', 'doc', 'odt', 'rtf', 'hwpx', 'hwp']) {
        const doc = format ? await core('import', { name: `x.${format}`, data: await core('export', { doc: model, format }) }) : model;
        expect(of(doc), () => `${format}: no object`);
        const file = await core('embeddedFile', { image: of(doc) });
        expect(file?.name === 'notes.txt' && atob(file.data) === 'hello', () => `${format}: ${JSON.stringify(file)}`);
      }
    }],
    ['insert tools', 'textFromFile', 'puts another document\'s text at the caret', async () => {
      await setDoc('<p>Before</p>');
      caretAt(v().body.querySelector('p'), -1);
      await word().textFromFile({ name: 'other.md', data: b64('# Other heading\n\nOther text here') });
      expect(text().includes('Other text here'), () => `text: ${text()}`);
    }],
    ['insert tools', 'signatureLine', 'inserts a signature line picture', async () => {
      await setDoc('<p></p>');
      await word().signatureLine({ name: 'Alex Kim', title: 'Manager' });
      await until(() => v().body.querySelector('img[alt*="Alex Kim"]'), 3000, 'the signature line');
    }],
    ['insert tools', 'qrCode', 'inserts a QR code picture', async () => {
      await setDoc('<p></p>');
      await word().qrCode({ text: 'https://example.com', level: 'M' });
      const img = await until(() => v().body.querySelector('img[alt^="QR"]'), 3000, 'the QR code');
      expect(img.src.startsWith('data:image/png'), 'not a PNG');
    }],
    ['insert tools', 'qrCode', 'the dialog makes the code', async () => {
      await setDoc('<p></p>');
      await answer('qrCode', { text: 'hello', level: 'H' });
      await until(() => v().body.querySelector('img[alt="QR: hello"]'), 3000, 'the QR code');
    }, WEB],
    ['insert tools', 'barcode', 'inserts Code 128 and EAN-13 bar codes; a bad EAN is refused', async () => {
      await setDoc('<p></p>');
      await word().barcode({ kind: 'code128', text: 'ABC-123' });
      await word().barcode({ kind: 'ean13', text: '590123412345' });
      expect(v().body.querySelectorAll('img[alt*="Code 128"], img[alt*="EAN-13"]').length === 2, 'not two bar codes');
      expect(await word().barcode({ kind: 'ean13', text: '12' }) === false, 'a bad EAN-13 went in');
    }],
    ['insert tools', 'insertChart', 'inserts a chart that keeps its data; .docx gets a chart part, .odt a chart object', async () => {
      await setDoc('<p></p>');
      await word().insertChart({ kind: 'column', title: 'Sales', data: '\tA\tB\nQ1\t1\t2\nQ2\t3\t4' });
      const img = await until(() => v().body.querySelector('img[alt="Sales"]'), 3000, 'the chart');
      expect(img.src.startsWith('data:image/png'), 'not a PNG');
      expect(img.dataset.graphic === 'chart' && JSON.parse(img.dataset.graphicData).series.length === 2, 'the chart\'s data is not kept');
      const model = await app().modelOf(app().activeDoc());
      for (const format of ['docx', 'odt']) {
        const back = JSON.parse(await reimport(`x.${format}`, await exported(model, format)));
        const found = [];
        JSON.stringify(back, (key, value) => { if (key === 'graphic' && value?.kind === 'chart') found.push(value.data); return value; });
        expect(found.length === 1 && found[0].categories?.includes('Q2') && found[0].series?.[1]?.name === 'B', () => `${format}: the chart did not come back as data: ${JSON.stringify(found)}`);
      }
    }],
    ['insert tools', 'smartArt', 'inserts a diagram (the presentation editor\'s layouts) that stays editable; .docx gets diagram parts', async () => {
      await setDoc('<p></p>');
      await word().smartArt({ layout: 'basicProcess', colors: 'accent1', style: 'flat', text: 'Plan\nBuild\nShip' });
      const img = await until(() => v().body.querySelector('img[alt="Plan, Build, Ship"]'), 5000, 'the diagram');
      expect(img.naturalWidth > 100, 'an empty picture');
      expect(img.dataset.graphic === 'diagram' && JSON.parse(img.dataset.graphicData).nodes.length === 3, 'the diagram\'s outline is not kept');
      const back = await reimport('x.docx', await exported(await app().modelOf(app().activeDoc()), 'docx'));
      expect(back.includes('"kind":"diagram"') && back.includes('"Build"'), 'the .docx diagram did not come back as data');
    }],
    ['insert tools', 'drawingCanvas', 'a drawing goes in with its strokes; .docx keeps them as a group of shapes', async () => {
      await setDoc('<p></p>');
      const { drawingPng, drawingBox } = await mod('/src/ui/wordwindows.js');
      const strokes = [{ tool: 'pen', color: '#c00000', width: 2, points: [{ x: 10, y: 10 }, { x: 80, y: 60 }] }, { tool: 'rect', color: '#000000', width: 2, points: [{ x: 20, y: 20 }, { x: 120, y: 90 }] }];
      await word().drawingCanvas({ png: drawingPng(strokes, 700, 420), drawing: { box: drawingBox(strokes, 700, 420), strokes } });
      const img = await until(() => v().body.querySelector('img[data-graphic="drawing"]'), 3000, 'the drawing');
      expect(img.src.startsWith('data:image/png'), 'no picture');
      const back = await reimport('x.docx', await exported(await app().modelOf(app().activeDoc()), 'docx'));
      expect(back.includes('"kind":"drawing"') && back.includes('"tool":"rect"') && back.includes('"#c00000"'), 'the strokes did not come back from .docx');
    }],
    ['insert tools', 'editGraphic', 'edits a chart, a diagram and a drawing again with their own dialogs', async () => {
      await setDoc('<p></p>');
      await word().insertChart({ kind: 'column', title: 'Sales', data: '\tA\nQ1\t1' });
      const chart = await until(() => v().body.querySelector('img[data-graphic="chart"]'), 3000, 'the chart');
      v().selectObject(chart);
      await word().editGraphic({ kind: 'line', title: 'Costs', data: '\tA\tB\nQ1\t5\t6\nQ2\t7\t8' });
      const data = JSON.parse(chart.dataset.graphicData);
      expect(chart.isConnected && data.kind === 'line' && data.title === 'Costs' && data.series.length === 2, () => `not changed: ${chart.dataset.graphicData}`);
      expect(v().body.querySelectorAll('img[data-graphic]').length === 1, 'a second picture went in');
      await word().smartArt({ layout: 'basicProcess', text: 'One\nTwo' });
      const diagram = await until(() => v().body.querySelector('img[data-graphic="diagram"]'), 5000, 'the diagram');
      await word().editGraphic({ layout: 'basicCycle', colors: 'accent2', style: 'flat', text: 'One\nTwo\nThree' }, diagram);
      expect(JSON.parse(diagram.dataset.graphicData).nodes.length === 3 && JSON.parse(diagram.dataset.graphicData).layout === 'basicCycle', 'the diagram did not change');
      const { drawingPng } = await mod('/src/ui/wordwindows.js');
      const strokes = [{ tool: 'line', color: '#000000', width: 2, points: [{ x: 10, y: 10 }, { x: 90, y: 40 }] }];
      await word().drawingCanvas({ png: drawingPng(strokes, 700, 420), drawing: { box: [0, 0, 100, 50], strokes } });
      const drawing = await until(() => v().body.querySelector('img[data-graphic="drawing"]'), 3000, 'the drawing');
      const more = [...strokes, { tool: 'ellipse', color: '#2f5496', width: 2, points: [{ x: 20, y: 20 }, { x: 60, y: 45 }] }];
      await word().editGraphic({ png: drawingPng(more, 700, 420), drawing: { box: [0, 0, 100, 50], strokes: more } }, drawing);
      expect(JSON.parse(drawing.dataset.graphicData).strokes.length === 2, 'the drawing did not change');
      v().selectObject(null);
      expect(await word().editGraphic() === false, 'edited with nothing selected');
    }],
    ['insert tools', 'editGraphic', 'the chart dialog opens filled in with the chart\'s data sheet', async () => {
      await setDoc('<p></p>');
      await word().insertChart({ kind: 'bar', title: 'Fruit', data: '\tKg\nApple\t3\nPear\t5' });
      const chart = await until(() => v().body.querySelector('img[data-graphic="chart"]'), 3000, 'the chart');
      v().selectObject(chart);
      const done = exec('editGraphic');
      const box = await dialogBox('wdchart');
      const cell = (key) => box.querySelector(`[data-wdc-${key}]`)?.value;
      expect(cell('cat="0"') === 'Apple' && cell('v="0:0"') === '3' && cell('name="0"') === 'Kg' && box.querySelector('[data-wdc="title"]').value === 'Fruit', () => `not filled in: ${box.querySelector('[data-wdc-grid]').textContent}`);
      box.querySelector('[data-wdc="title"]').value = 'Fruit sold';
      press(box, 'ok');
      await done;
      expect(JSON.parse(chart.dataset.graphicData).title === 'Fruit sold', 'not changed');
    }, WEB],
    ['insert tools', 'editGraphic', 'a chart read from a file without its picture is drawn when shown', async () => {
      await setDoc('<p>x</p>');
      const chart = { kind: 'pie', title: '', categories: ['a', 'b'], series: [{ name: 's', values: [1, 2] }], legend: 'bottom' };
      const p = v().body.querySelector('p');
      p.insertAdjacentHTML('beforeend', `<img src="" alt="c" style="width:200pt;height:120pt;" data-graphic="chart" data-graphic-data='${JSON.stringify(chart)}'>`);
      await word().drawGraphics(v());
      expect(p.querySelector('img').src.startsWith('data:image/png'), 'no picture drawn');
    }],
    ['insert tools', 'drawingCanvas', 'the canvas dialog draws and inserts', async () => {
      await setDoc('<p></p>');
      const done = exec('drawingCanvas');
      const box = await dialogBox('drawing');
      box.drawStrokes([{ tool: 'ellipse', color: '#2f5496', width: 4, points: [{ x: 50, y: 50 }, { x: 200, y: 150 }] }]);
      press(box, 'ok');
      await done;
      await until(() => v().body.querySelector('img[src^="data:image/png"]'), 3000, 'the drawing');
    }, WEB],
    ['insert tools', 'linkTextBox', 'the text runs on from one text box into the next', async () => {
      await setDoc('<p>Start </p>');
      caretAt(v().body.querySelector('p'), -1);
      app().api.insertShape('textbox');
      await settle();
      caretAt(v().body.querySelector('p'), -1);
      app().api.insertShape('textbox');
      await settle();
      const [a, b] = v().body.querySelectorAll('.shape[data-shape="textbox"]');
      b.textContent = '';
      a.style.height = '30pt';
      a.textContent = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ');
      app().commit('test');
      v().selectObject(a);
      await word().linkTextBox({ target: '1' });
      await settle();
      expect(a.dataset.next && a.dataset.next === b.dataset.name, 'not linked');
      expect(b.textContent.includes('word59') && !a.textContent.includes('word59'), () => `not flowed: "${a.textContent.slice(-20)}" | "${b.textContent.slice(0, 20)}"`);
      const model = await app().modelOf(app().activeDoc());
      expect(JSON.stringify(model).includes(`"next":"${b.dataset.name}"`), 'the link is not saved');
    }],
    ['insert tools', 'unlinkTextBox', 'breaks the link of the selected text box', async () => {
      await setDoc('<p>Start </p>');
      caretAt(v().body.querySelector('p'), -1);
      app().api.insertShape('textbox');
      await settle();
      const a = v().body.querySelector('.shape[data-shape="textbox"]');
      a.dataset.next = 'Nowhere';
      v().selectObject(a);
      await exec('unlinkTextBox');
      expect(!a.dataset.next, 'still linked');
    }],
    ['insert tools', 'markCitation', 'marks a citation (a TA field)', async () => {
      await setDoc('<p>As held in Smith v. Jones, 1 U.S. 1 (1990).</p>');
      selectText(v().body, 'Smith v. Jones');
      await word().markCitation({ citation: 'Smith v. Jones', category: '1' });
      expect(v().body.querySelector('span.field[data-field="ta:1:Smith v. Jones"]'), 'no TA field');
    }],
    ['insert tools', 'tableOfAuthorities', 'lists the marked citations by category; .docx keeps it', async () => {
      await setDoc('<p>As held in Smith v. Jones.</p><p>Under the Act of 1990.</p>');
      selectText(v().body, 'Smith v. Jones');
      await word().markCitation({ citation: 'Smith v. Jones', category: '1' });
      selectText(v().body, 'Act of 1990');
      await word().markCitation({ citation: 'Act of 1990', category: '2' });
      caretAt(v().body.querySelector('p'), 0);
      await exec('tableOfAuthorities');
      const toa = v().body.querySelector('.toc[data-label=":authorities"]');
      expect(toa && toa.textContent.includes('Smith v. Jones') && toa.textContent.includes('Act of 1990'), () => `table: ${toa?.textContent}`);
      const model = await app().modelOf(app().activeDoc());
      const docx = await reimport('x.docx', await exported(model, 'docx'));
      expect(docx.includes(':authorities') && docx.includes('ta:1:Smith v. Jones'), 'the .docx lost the table or the marks');
    }],

    // ── mailings
    ['mailings tools', 'mailFromFile', 'reads the records of a CSV file', async () => {
      await letter();
      const m = app().activeDoc().model.mailMerge;
      expect(m.fields.join() === 'Name,City,Amount' && m.records[1][0] === 'Sam Lee', () => JSON.stringify(m));
    }],
    ['mailings tools', 'mailTypeList', 'a typed list becomes the data', async () => {
      await setDoc('<p>x</p>');
      await word().mailTypeList({ text: 'Name\tCity\nAna\tRome\nBo\tOslo' });
      const m = app().activeDoc().model.mailMerge;
      expect(m.records.length === 2 && m.fields[1] === 'City', () => JSON.stringify(m));
    }],
    ['mailings tools', 'mailTypeList', 'the dialog takes the list', async () => {
      await setDoc('<p>x</p>');
      await answer('mailTypeList', { text: 'Name,Age\nAna,30' });
      expect(app().activeDoc().model.mailMerge.records[0][1] === '30', 'not read');
    }, WEB],
    ['mailings tools', 'mailEditList', 'leaves records out by hand and by a rule', async () => {
      await letter();
      let active = await word().mailEditList({ rules: [{ field: 'City', op: '=', value: 'Seoul' }], excluded: [] });
      expect(active.join() === '0,2', () => `active: ${active}`);
      active = await word().mailEditList({ rules: [], excluded: [1] });
      expect(active.join() === '0,2', () => `active: ${active}`);
      active = await word().mailEditList({ rules: [{ field: 'Amount', op: '>', value: '50' }], excluded: [] });
      expect(active.join() === '0,1', () => `active: ${active}`);
    }],
    ['mailings tools', 'mailRemoveData', 'removes the recipient list (the fields stay)', async () => {
      await letter();
      await word().mailRemoveData(true);
      expect(!app().activeDoc().model.mailMerge && v().body.querySelector('span.field[data-field="merge:Name"]'), 'not removed');
    }],
    ['mailings tools', 'mailInsertField', 'a merge field shows its «name»', async () => {
      await letter();
      const f = v().body.querySelector('span.field[data-field="merge:Name"]');
      expect(f && f.textContent === '«Name»', () => `field: ${f?.textContent}`);
    }],
    ['mailings tools', 'mailInsertField', 'the dialog lists the fields', async () => {
      await letter();
      await answer('mailInsertField', { field: 'City' });
      expect(v().body.querySelector('span.field[data-field="merge:City"]'), 'no City field');
    }, WEB],
    ['mailings tools', 'mailIfField', 'an IF field chooses its text by the record', async () => {
      await letter();
      await word().mailIfField({ field: 'City', op: '=', value: 'Seoul', then: 'local', otherwise: 'away' });
      const f = v().body.querySelector('span.field[data-field^="if:"]');
      expect(f && f.textContent.includes('IF'), 'no IF field');
      await word().showRecord(0);
      expect(f.textContent === 'local', () => `record 1: ${f.textContent}`);
      await word().showRecord(1);
      expect(f.textContent === 'away', () => `record 2: ${f.textContent}`);
      await word().mailPreview(false);
    }],
    ['mailings tools', 'mailRecordField', 'the record number field', async () => {
      await letter();
      await exec('mailRecordField');
      await word().showRecord(2);
      expect(v().body.querySelector('span.field[data-field="mergerec"]').textContent === '3', 'not record 3');
      await word().mailPreview(false);
    }],
    ['mailings tools', 'mailNextRecordField', 'the next record field puts two records in one copy', async () => {
      await letter();
      await exec('mailNextRecordField');
      await word().mailInsertField({ field: 'Name' });
      const r = await (await native()).core('merge', { doc: await app().modelOf(app().activeDoc()) });
      const all = JSON.stringify(r);
      expect(all.includes('Alex Kim') && all.includes('Sam Lee') && all.includes('Jo Park'), 'records missing');
    }],
    ['mailings tools', 'mailPreview', 'shows the record in place of the «names» and back', async () => {
      await letter();
      await exec('mailPreview');
      const f = v().body.querySelector('span.field[data-field="merge:Name"]');
      expect(f.textContent === 'Alex Kim', () => `preview: ${f.textContent}`);
      expect(app().commands.mailPreview.checked(), 'not checked');
      await exec('mailPreview');
      expect(f.textContent === '«Name»', 'not back to the name');
    }],
    ...[['mailFirst', 'Alex Kim'], ['mailNext', 'Sam Lee'], ['mailLast', 'Jo Park'], ['mailPrev', 'Sam Lee']].map(([id, want], i) => ['mailings tools', id, `goes to the record (${want})`, async () => {
      await letter();
      const order = [['mailFirst'], ['mailFirst', 'mailNext'], ['mailLast'], ['mailLast', 'mailPrev']][i];
      for (const step of order) await exec(step);
      const f = v().body.querySelector('span.field[data-field="merge:Name"]');
      expect(f.textContent === want, () => `shows ${f.textContent}`);
      await word().mailPreview(false);
    }]),
    ['mailings tools', 'mailFinishDoc', 'a new document with one section a record', async () => {
      await letter();
      const before = app().state.docs.length;
      await exec('mailFinishDoc');
      expect(app().state.docs.length === before + 1, 'no new document');
      const t = text();
      expect(t.includes('Dear XAlex Kim') && t.includes('Sam Lee') && t.includes('Jo Park'), () => `merged: ${t}`);
      expect(v().body.querySelectorAll('hr.section-break').length === 2, 'not a section a record');
    }],
    ['mailings tools', 'mailFinishFiles', 'one file a record, named after it', async () => {
      await letter();
      const save = fakeSave();
      try {
        const n = await word().mailFinishFiles({ format: 'docx' });
        expect(n === 3 && save.saved.length === 3, () => `${save.saved.length} files`);
        expect(save.saved[1].name === '2 Sam Lee.docx', () => `named ${save.saved[1].name}`);
        expect((await reimport('x.docx', save.bytes(save.saved[1]))).includes('Sam Lee'), 'the file does not read back');
      } finally { save.restore(); }
    }, WEB],
    ['mailings tools', 'mailFinishFiles', 'the core merges each record into its own document', async () => {
      await letter();
      const r = await (await native()).core('mergeEach', { doc: await app().modelOf(app().activeDoc()) });
      expect(r.docs.length === 3 && r.names[2] === '3 Jo Park' && JSON.stringify(r.docs[2]).includes('Jo Park'), () => JSON.stringify(r.names));
    }],
    ['mailings tools', 'mailFinishMail', 'one message a record to the address in its field, with the fields of the subject filled in', async () => {
      await letter();
      const model = await app().modelOf(app().activeDoc());
      const field = model.mailMerge.fields[0];
      const { post } = await mod('/src/extras/mailsend.js');
      const old = { ...post };
      const sent = [];
      Object.assign(post, { on: true, send: async (x) => { sent.push(x); return { via: 'server', sent: x.messages.length, errors: [] }; } });
      app().updateSettings({ mailVia: 'server', mailHost: 'mail.example.org', mailPort: 587, mailSecurity: 'starttls' }, { quiet: true });
      try {
        for (const as of ['html', 'docx']) await word().mailFinishMail({ field, subject: 'Hello «Name»', as });
        const [a, b] = sent.map((x) => x.messages);
        expect(a.length === 3 && a[1].subject === 'Hello Sam Lee' && a[1].to.length === 1 && a[1].html.includes('Sam Lee') && a[1].text.includes('Sam Lee') && !a[1].html.includes('Alex Kim'), () => JSON.stringify(a[1]).slice(0, 300));
        expect((await reimport('x.docx', (await native()).fromBase64(b[2].attachments[0].data))).includes('Jo Park'), 'the attached document does not read back');
        expect(sent[0].server.host === 'mail.example.org' && sent[0].server.security === 'starttls', () => JSON.stringify(sent[0].server));
      } finally { Object.assign(post, old); app().updateSettings({ mailVia: 'program', mailHost: '', mailPort: 465, mailSecurity: 'tls' }, { quiet: true }); }
    }, WEB],
    ['mailings tools', 'mailFinishPdf', 'saves the merged letters as a PDF file, no print window', async () => {
      await letter();
      const save = fakeSave();
      try {
        await exec('mailFinishPdf');
        expect(save.saved.length === 1 && save.saved[0].name.endsWith('.pdf'), () => `written: ${save.saved.map((f) => f.name)}`);
        const bytes = save.bytes(save.saved[0]);
        expect(new TextDecoder().decode(bytes.slice(0, 5)) === '%PDF-', 'not a PDF');
        expect(!document.querySelector('.popup[data-dialog="print"]'), 'the print window opened');
      } finally { save.restore(); }
    }, WEB],
    ['mailings tools', 'mailFinishPdf', 'writes one page a letter straight to PDF', async () => {
      await letter();
      const n = await native();
      let bytes;
      if (n.desktop) {
        const path = await n.invokeCommand('share_temp_path', { name: 'merge-check.pdf' });
        expect(await word().mailFinishPdf({ path }) === path, 'not written');
        bytes = n.fromBase64(await n.readBase64({ path }));
      } else {
        bytes = await word().mailFinishPdf({ bytesOnly: true });
      }
      const text = new TextDecoder('latin1').decode(bytes);
      expect(text.startsWith('%PDF-'), 'not a PDF');
      const pages = (text.match(/\/Type\s*\/Page(?!s)/g) ?? []).length;
      expect(pages >= 3, () => `${pages} pages for three letters`);
    }],
    ['mailings tools', 'mailFinishPrint', 'opens the print window with the merged letters', async () => {
      await letter();
      const done = exec('mailFinishPrint');
      const box = await dialogBox('print');
      await until(() => [...box.querySelectorAll('iframe')].some((f) => f.contentDocument?.body?.textContent.includes('Sam Lee')), 4000, 'the merged preview');
      press(box, 'cancel');
      await done;
    }, WEB],
    ['mailings tools', 'envelopes', 'an envelope document with the address fields', async () => {
      await letter();
      await word().envelopes({ id: 'dl', returnAddress: 'Our Co\nMain St 1', address: '«Name»\n«City»' });
      const m = app().activeDoc().model;
      expect(m.page.width === 220 && m.page.height === 110, () => `page ${m.page.width} × ${m.page.height}`);
      expect(v().body.querySelector('span.field[data-field="merge:City"]') && m.mailMerge?.records.length === 3, 'no fields or data');
    }],
    ['mailings tools', 'labels', 'a sheet of labels, each taking the next record', async () => {
      await letter();
      await word().labels({ id: 'a4-3x7', address: '«Name»\n«City»' });
      const cells = [...v().body.querySelectorAll('td')].filter((td) => td.querySelector('span.field[data-field="merge:Name"]'));
      expect(cells.length === 21, () => `${cells.length} labels`);
      expect(v().body.querySelectorAll('span.field[data-field="mergenext"]').length === 20, 'not a next record field in each label but the first');
      const merged = JSON.stringify(await (await native()).core('merge', { doc: await app().modelOf(app().activeDoc()) }));
      expect(merged.includes('Alex Kim') && merged.includes('Jo Park'), 'the labels do not merge');
    }],

    // ── review
    ['review tools', 'restrictEditing', 'read only: typing and commands do not change it; the password stops it', async () => {
      await exec('new');
      await setDoc('<p>Locked text</p>');
      await word().restrictEditing({ mode: 'readOnly', password: 'pw', confirm: 'pw' });
      try {
        expect(v().body.contentEditable === 'false', 'still editable');
        expect(app().edit('bold', () => true) === false, 'a command changed it');
        const model = await app().modelOf(app().activeDoc());
        const docx = await reimport('x.docx', await exported(model, 'docx'));
        expect(docx.includes('"mode":"readOnly"'), 'the .docx lost the protection');
        expect(await word().stopProtection({ password: 'wrong' }) === false, 'a wrong password stopped it');
      } finally {
        expect(await word().stopProtection({ password: 'pw' }), 'the password did not stop it');
      }
      expect(v().body.contentEditable === 'true', 'not editable again');
    }],
    ['review tools', 'restrictEditing', 'the dialog sets tracked changes only', async () => {
      await exec('new');
      await setDoc('<p>Tracked text</p>');
      app().updateSettings({ trackChanges: false }, { quiet: true });
      await answer('restrictEditing', { mode: 'trackedChanges', password: '', confirm: '' });
      expect(app().state.settings.trackChanges, 'tracking is not on');
      await word().stopProtection({});
      app().updateSettings({ trackChanges: false }, { quiet: true });
    }, WEB],
    ['review tools', 'stopProtection', 'comments only: a comment can be added, nothing else', async () => {
      await exec('new');
      const view = await setDoc('<p>Alpha beta</p>');
      await word().restrictEditing({ mode: 'comments', password: '', confirm: '' });
      try {
        const review = await mod('/src/editor/review.js');
        selectText(view.body, 'beta');
        expect(app().edit('comment', (r) => Boolean(review.addComment(r, 'ok', 'T'))), 'a comment was refused');
        expect(app().edit('typing', () => true) === false, 'an edit went through');
      } finally {
        await exec('stopProtection');
      }
      expect(!app().activeDoc().model.protection?.mode, 'still protected');
    }],
    ['review tools', 'compareDocs', 'the differences become tracked changes in a new document', async () => {
      await exec('new');
      await setDoc('<p>The quick brown fox.</p>');
      const made = await word().compareDocs({ name: 'b.md', data: b64('The quick red fox jumps.'), author: 'Checker' });
      expect(made, 'no document');
      const ins = v().body.querySelector('ins, [data-change="insert"], .ins');
      const del = v().body.querySelector('del, [data-change="delete"], .del');
      expect(ins && del, () => `no tracked changes: ${v().body.innerHTML.slice(0, 200)}`);
      expect(text().includes('red') && text().includes('brown'), 'not both texts');
    }],
    ['review tools', 'combineDocs', 'combines the revisions of another copy', async () => {
      await exec('new');
      await setDoc('<p>One two three.</p>');
      const made = await word().compareDocs({ name: 'b.md', data: b64('One two three four.') }, 'combine');
      expect(made && text().includes('four'), () => `text: ${text()}`);
    }],
    ['review tools', 'checkAccessibility', 'finds a picture without alt text and a skipped heading', async () => {
      await setDoc('<h1>Title</h1><h3>Skipped</h3><p><img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==" alt="" style="width:10pt;height:10pt"></p>');
      const issues = await word().checkAccessibility({ quiet: true });
      const kinds = issues.map((i) => i.kind);
      expect(kinds.includes('missingAlt') && kinds.includes('headingOrder'), () => `found: ${kinds}`);
    }],
    ['review tools', 'checkAccessibility', 'the report lists the issues', async () => {
      await setDoc('<h1>Title</h1><h3>Skipped</h3>');
      const done = exec('checkAccessibility');
      const box = await dialogBox('form');
      expect(box.querySelectorAll('.form-info').length >= 1, 'no issues listed');
      press(box, 'cancel');
      await done;
    }, WEB],
    ['review tools', 'readability', 'counts words and sentences and grades the text', async () => {
      await setDoc('<p>The cat sat on the mat. The dog ran far away from home.</p>');
      const r = await word().readability({ quiet: true });
      expect(r.words === 13 && r.sentences === 2 && r.readingEase > 50, () => JSON.stringify(r));
    }],

    // ── view
    ['view tools', 'viewOutline', 'indents the paragraphs under their headings', async () => {
      await setDoc('<h1>One</h1><p>under one</p><h2>Two</h2><p>under two</p>');
      await exec('viewOutline');
      try {
        expect(document.querySelector('#app').classList.contains('outline-view'), 'not in outline view');
        const [h1, p1, h2, p2] = v().body.children;
        expect(parseFloat(getComputedStyle(p2).marginLeft) > parseFloat(getComputedStyle(h2).marginLeft) && parseFloat(getComputedStyle(h2).marginLeft) > parseFloat(getComputedStyle(h1).marginLeft) && parseFloat(getComputedStyle(p1).marginLeft) > parseFloat(getComputedStyle(h1).marginLeft), 'not indented by level');
      } finally { await exec('viewOutline'); }
      expect(!document.querySelector('#app').classList.contains('outline-view'), 'still in outline view');
    }],
    ['view tools', 'outlinePromote', 'a heading goes up a level; body text becomes a heading', async () => {
      await setDoc('<h1>One</h1><h3>Three</h3><p>Body</p>');
      caretAt(v().body.children[1], 0);
      await exec('outlinePromote');
      expect(v().body.children[1].tagName === 'H2', () => v().body.children[1].tagName);
      caretAt(v().body.children[2], 0);
      await exec('outlinePromote');
      expect(v().body.children[2].tagName === 'H3', () => `body became ${v().body.children[2].tagName}`);
    }],
    ['view tools', 'outlineDemote', 'a heading goes down a level', async () => {
      await setDoc('<h1>One</h1>');
      caretAt(v().body.children[0], 0);
      await exec('outlineDemote');
      expect(v().body.children[0].tagName === 'H2', 'not demoted');
    }],
    ['view tools', 'outlineBody', 'a heading becomes body text', async () => {
      await setDoc('<h2>Two</h2>');
      caretAt(v().body.children[0], 0);
      await exec('outlineBody');
      expect(v().body.children[0].tagName === 'P', 'not body text');
    }],
    ['view tools', 'outlineLevels', 'shows the headings down to a level only', async () => {
      await setDoc('<h1>One</h1><h2>Two</h2><p>Body</p>');
      await word().outlineLevels({ level: '1' });
      try {
        expect(getComputedStyle(v().body.children[1]).display === 'none' && getComputedStyle(v().body.children[0]).display !== 'none', 'level 2 still shows');
      } finally { app().state.outlineLevel = 9; await word().viewOutline(false); }
    }],
    ['view tools', 'splitView', 'the document shows again in a second pane that follows it', async () => {
      await setDoc('<p>Split words</p>');
      await exec('splitView');
      try {
        const pane = document.querySelector('.doc-mirror');
        expect(pane && pane.textContent.includes('Split words'), 'no second pane');
        app().edit('test', () => { v().body.querySelector('p').textContent = 'Changed words'; });
        await until(() => pane.textContent.includes('Changed words'), 3000, 'the pane to follow');
      } finally { await exec('splitView'); }
      expect(!document.querySelector('.doc-mirror'), 'the pane stays');
    }],
    ['view tools', 'sideBySide', 'another document beside this one', async () => {
      await exec('new');
      await setDoc('<p>Other document</p>');
      await exec('new');
      await setDoc('<p>This document</p>');
      await word().sideBySide({ doc: app().state.docs.find((d) => d.view && d.view.body.textContent.includes('Other document')).id, sync: true });
      try {
        const pane = document.querySelector('.doc-mirror');
        expect(pane?.textContent.includes('Other document') && document.querySelector('#app').classList.contains('side-by-side'), 'not side by side');
      } finally { word().closeMirror(); }
    }],
    ['view tools', 'readMode', 'shows the text in columns over the window; Esc closes', async () => {
      await setDoc('<h1>Read</h1><p>Reading words</p>');
      await exec('readMode');
      const layer = document.querySelector('.read-layer.read-mode');
      expect(layer && layer.textContent.includes('Reading words'), 'no read mode');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await settle();
      expect(!document.querySelector('.read-layer'), 'Esc did not close it');
    }],
    ['view tools', 'immersiveReader', 'large text, page colours and line focus', async () => {
      await setDoc('<p>First line</p><p>Second line</p>');
      await exec('immersiveReader');
      try {
        const layer = document.querySelector('.immersive-reader');
        expect(layer?.textContent.includes('Second line'), 'no reader');
        layer.querySelector('[data-imm="theme"]').click();
        expect(layer.dataset.theme === 'sepia', 'the page colour did not change');
        layer.querySelector('[data-imm="focus"]').click();
        expect(layer.classList.contains('line-focus') && layer.querySelector('.imm-current'), 'no line focus');
      } finally { word().closeLayer(); }
    }],
    ['view tools', 'zoomDialog', 'sets the zoom to a number or a preset', async () => {
      await setDoc();
      await word().zoomDialog({ zoom: 150, preset: '' });
      expect(Math.abs(app().state.settings.zoom - 1.5) < 0.01, () => `zoom ${app().state.settings.zoom}`);
      await word().zoomDialog({ preset: '100' });
      expect(Math.abs(app().state.settings.zoom - 1) < 0.01, 'not back to 100 %');
    }],
    ['view tools', 'zoomDialog', 'the dialog zooms', async () => {
      await setDoc();
      await answer('zoomDialog', { zoom: 75, preset: '' });
      expect(Math.abs(app().state.settings.zoom - 0.75) < 0.01, () => `zoom ${app().state.settings.zoom}`);
      app().setZoom(1);
    }, WEB],
    ['format tools', 'stylesGallery', 'shows the styles; a click applies one', async () => {
      await setDoc('<p>Make me a heading</p>');
      caretAt(v().body.querySelector('p'), 0);
      await exec('stylesGallery');
      const card = await until(() => document.querySelector('.style-gallery [data-style="h2"]'), 2000, 'the gallery');
      expect(document.querySelectorAll('.style-gallery [data-style]').length >= 10, 'too few styles');
      card.click();
      await settle();
      expect(v().body.firstElementChild.tagName === 'H2' && !document.querySelector('.style-gallery'), 'the style was not applied');
    }],
    ['format tools', 'docTheme', 'a theme gives the headings their colour and font', async () => {
      await exec('new');
      await setDoc('<h1>Themed</h1><p>Body</p>');
      await word().docTheme({ theme: 'forest' });
      expect(app().activeDoc().model.look.theme === 'forest', 'not kept in the model');
      await until(() => getComputedStyle(v().body.querySelector('h1')).color === 'rgb(46, 94, 62)', 2000, 'the heading colour');
      const docx = await reimport('x.docx', await exported(await app().modelOf(app().activeDoc()), 'docx'));
      expect(docx.toLowerCase().includes('2e5e3e'), 'the .docx lost the heading colour');
      await word().docTheme({ theme: 'standard' });
    }],
  ];
}
