// Checks of the spreadsheet's developer commands (sheet/developer.js): controls with properties and events,
// design mode, XML maps, add-ins and relative macro recording. Loaded by test/checks.js; each check:
// [group, command id, what it shows, async fn, opts?].
export default function checks(h) {
  const { app, mod, sleep, expect, until, settle, exec, dialogBox, press, closeOffice, WEB } = h;

  const ed = () => app().activeEditor('sheet');
  const ex = () => app().extras;
  const core = async (method, args) => (await mod('/src/platform/native.js')).core(method, args);
  const b64 = (s) => btoa(unescape(encodeURIComponent(s)));
  const cellOf = (ref) => { const m = /^([A-Z]+)(\d+)$/.exec(ref); let c = 0; for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64; return { r: Number(m[2]) - 1, c: c - 1 }; };
  const d = (ref) => { const { r, c } = cellOf(ref); return ed().cell(r, c)?.d ?? ''; };
  const v = (ref) => { const { r, c } = cellOf(ref); return ed().cell(r, c)?.v; };
  const put = (ref, rows) => { const { r, c } = cellOf(ref); return ed().apply('test', [{ op: 'setMany', sheet: ed().sheetIndex, r, c, rows }]); };
  async function fresh(rows = null) {
    await closeOffice('sheet');
    await app().newOffice('sheet');
    const e = await until(() => ed(), 6000, 'the sheet editor');
    if (rows) await put('A1', rows);
    e.select(0, 0);
    await settle();
    return e;
  }
  async function withDialog(id, answer, button = 'ok') {
    const done = typeof id === 'function' ? id() : exec(id);
    const box = await dialogBox();
    await answer(box);
    press(box, button);
    await done;
    await settle();
  }
  const setField = (box, sel, value) => {
    const el = box.querySelector(sel);
    expect(el, `no field ${sel}`);
    if (el.type === 'checkbox') el.checked = Boolean(value); else el.value = String(value);
    el.dispatchEvent(new Event(['checkbox', 'color'].includes(el.type) ? 'change' : 'input', { bubbles: true }));
  };
  const controls = () => ed().sheet.controls ?? [];
  const last = () => controls()[controls().length - 1];
  const bodyOf = (ctl) => until(() => ed().objects.querySelector(`[data-obj="control:${ctl.id}"] .sheet-object-body`), 3000, `${ctl.name ?? ctl.kind} on the sheet`);
  /** Inserts a control of `id`, leaves design mode, links it to `link` (and a list range), gives its body. */
  async function placed(id, { link = null, range = null, more = {} } = {}) {
    await exec(id);
    const ctl = await until(() => last(), 3000, 'the new control');
    expect(ed().designMode && ed().selectedObject?.id === ctl.id, 'not in design mode with the control selected');
    const next = { ...ctl, ...more, ...(link ? { link } : {}), ...(range ? { range } : {}) };
    await ed().apply('x', [{ op: 'control', sheet: ed().sheetIndex, id: ctl.id, control: next }]);
    await exec('sh.designMode');
    expect(!ed().designMode, 'design mode stays on');
    await settle();
    return { ctl: controls().find((c) => c.id === ctl.id), body: await bodyOf(ctl) };
  }
  /** The workbook written to a file and read back. */
  async function reread(format) {
    const file = await core('sheet.save', { id: ed().id, format });
    const book = await core('sheet.open', { name: `x.${format}`, data: file });
    await core('sheet.close', { id: book.id });
    return book;
  }
  async function keptInFiles(kind) {
    for (const f of ['xlsx', 'ods', 'xls']) {
      const back = (await reread(f)).sheets[0].controls ?? [];
      expect(back.some((c) => c.kind === kind && c.name === last().name), () => `${f}: ${JSON.stringify(back.map((c) => c.kind))}`);
    }
  }

  // A workbook with a VBA project whose sheet module has `code` (macros allowed).
  async function withMacros(code) {
    app().updateSettings({ macroTrust: 'ask' }, { quiet: true });
    await closeOffice();
    const { data } = await core('vba.create', { host: 'xl', documents: ['ThisWorkbook', 'Sheet1'], codePage: 949 });
    const modules = (await core('vba.read', { data })).modules.map((m) => ({ name: m.name, was: m.name, kind: m.kind, code: m.name === 'Sheet1' ? code : '' }));
    const bin = (await core('vba.write', { data, modules })).data;
    await exec('newSheet');
    await until(() => ed(), 5000, 'the editor');
    const doc = app().activeDoc();
    const saved = { macros: doc.macros, vba: doc.vba };
    Object.assign(doc, { macros: [], vba: { dir: 'xl', files: { 'xl/vbaProject.bin': bin } } });
    const bytes = await ex().docBytes(doc, 'xlsm');
    Object.assign(doc, saved);
    await closeOffice('sheet');
    await ex().openBytes('events.xlsm', bytes);
    await until(() => ed(), 5000, 'the workbook with macros');
    await exec('macro.enable');
    await settle();
    await until(() => !ex().vba.running(), 5000, 'the macros to settle');
    ed().select(0, 0);
    return ed();
  }

  const XSD = `<?xml version="1.0"?>
<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">
  <xs:element name="orders"><xs:complexType><xs:sequence>
    <xs:element name="customer" type="xs:string"/>
    <xs:element name="order" maxOccurs="unbounded"><xs:complexType><xs:sequence>
      <xs:element name="item" type="xs:string"/><xs:element name="qty" type="xs:integer"/>
    </xs:sequence></xs:complexType></xs:element>
  </xs:sequence></xs:complexType></xs:element>
</xs:schema>`;
  const DATA = '<orders><customer>Park</customer><order><item>Pen</item><qty>3</qty></order><order><item>Ink</item><qty>12</qty></order></orders>';
  /** A map of XSD with customer → B1, item → A3, qty → B3. */
  async function mapped() {
    const e = await fresh();
    globalThis.__miscFiles = [{ name: 'orders.xsd', data: b64(XSD) }];
    e.select(0, 1);
    await withDialog('sh.xmlAddMap', async (box) => {
      await until(() => box.querySelector('[data-xs="/orders/customer"]'), 3000, 'the elements');
      box.querySelector('[data-xs-here="/orders/customer"]').click();
      setField(box, '[data-xs="/orders/order/item"]', 'A3');
      setField(box, '[data-xs="/orders/order/qty"]', 'B3');
    });
    const map = await until(() => ed().book.sheets[0].bookMisc?.xmlMaps?.[0], 3000, 'the map');
    expect(map.name === 'orders_Map' && map.links.length === 3, () => JSON.stringify(map.links));
    return e;
  }

  return [
    // ── controls with properties and events
    ['sheet dev', 'sh.axButton', 'a command button: design mode while placed, its Click procedure in the sheet module runs, kept in files', async () => {
      await withMacros('Private Sub CommandButton1_Click()\r\n    Range("E1").Value = "clicked"\r\nEnd Sub\r\n');
      const { ctl, body } = await placed('sh.axButton');
      expect(ctl.name === 'CommandButton1' && ctl.kind === 'axButton', () => JSON.stringify(ctl));
      body.querySelector('[data-ax="press"]').click();
      await until(() => d('E1') === 'clicked', 6000, 'the Click procedure');
      await keptInFiles('axButton');
    }],
    ['sheet dev', 'sh.axText', 'a text box writes what is typed into its linked cell and runs its Change procedure', async () => {
      await withMacros('Private Sub TextBox1_Change()\r\n    Range("E2").Value = "changed " & Range("B2").Value\r\nEnd Sub\r\n');
      const { body } = await placed('sh.axText', { link: '$B$2' });
      const input = body.querySelector('[data-ax="text"]');
      input.value = 'hello';
      input.dispatchEvent(new Event('change', { bubbles: true }));
      await until(() => d('B2') === 'hello', 3000, 'the linked cell');
      await until(() => d('E2') === 'changed hello', 15000, 'the Change procedure');
    }],
    ['sheet dev', 'sh.axList', 'a list box shows its fill range and puts the picked item into its linked cell', async () => {
      await fresh([['Apple'], ['Banana'], ['Cherry']]);
      const { ctl, body } = await placed('sh.axList', { link: '$C$1', range: '$A$1:$A$3' });
      await until(() => body.querySelectorAll('[data-ax-item]').length === 3, 3000, 'three items');
      body.querySelector('[data-ax-item="1"]').click();
      await until(() => d('C1') === 'Banana', 3000, 'the picked item');
      const again = await bodyOf(ctl);
      await until(() => again.querySelector('[data-ax-item="1"]')?.classList.contains('on'), 3000, 'the item marked');
    }],
    ['sheet dev', 'sh.axCombo', 'a combo box opens its own list (no native drop-down) and takes an item', async () => {
      await fresh([['North'], ['South']]);
      const { body } = await placed('sh.axCombo', { link: '$C$2', range: '$A$1:$A$2' });
      expect(!body.querySelector('select'), 'a native drop-down');
      body.querySelector('[data-ax="drop"]').click();
      const list = await until(() => document.querySelector('.ax-drop'), 3000, 'the list');
      list.querySelector('[data-ax-item="1"]').click();
      await until(() => d('C2') === 'South', 3000, 'the item in the cell');
      expect(!document.querySelector('.ax-drop'), 'the list stays open');
    }],
    ['sheet dev', 'sh.axCheck', 'a check box puts TRUE and FALSE into its linked cell', async () => {
      await fresh();
      const { body } = await placed('sh.axCheck', { link: '$D$1' });
      const box = body.querySelector('[data-ax="check"]');
      box.checked = true; box.dispatchEvent(new Event('change', { bubbles: true }));
      await until(() => v('D1') === true, 3000, 'TRUE');
      const again = (await bodyOf(last())).querySelector('[data-ax="check"]');
      expect(again.checked, 'the box does not show the cell');
      again.checked = false; again.dispatchEvent(new Event('change', { bubbles: true }));
      await until(() => v('D1') === false, 3000, 'FALSE');
      await keptInFiles('axCheck');
    }],
    ['sheet dev', 'sh.axOption', 'option buttons of one group: turning one on turns the other off', async () => {
      await fresh();
      const a = await placed('sh.axOption', { link: '$D$1', more: { groupName: 'g' } });
      ed().select(3, 0);
      const b = await placed('sh.axOption', { link: '$D$2', more: { groupName: 'g' } });
      expect(a.ctl.name === 'OptionButton1' && b.ctl.name === 'OptionButton2', () => `${a.ctl.name} ${b.ctl.name}`);
      const pick = async (ctl) => { const el = (await bodyOf(ctl)).querySelector('[data-ax="option"]'); el.checked = true; el.dispatchEvent(new Event('change', { bubbles: true })); };
      await pick(a.ctl);
      await until(() => v('D1') === true, 3000, 'the first on');
      await pick(b.ctl);
      await until(() => v('D2') === true && v('D1') === false, 3000, 'only the second on');
    }],
    ['sheet dev', 'sh.axToggle', 'a toggle button stays pressed and its linked cell follows', async () => {
      await fresh();
      const { ctl, body } = await placed('sh.axToggle', { link: '$D$3' });
      body.querySelector('[data-ax="toggle"]').click();
      await until(() => v('D3') === true, 3000, 'TRUE');
      await until(async () => (await bodyOf(ctl)).querySelector('.on[aria-pressed="true"]'), 3000, 'the pressed look');
      (await bodyOf(ctl)).querySelector('[data-ax="toggle"]').click();
      await until(() => v('D3') === false, 3000, 'FALSE again');
    }],
    ['sheet dev', 'sh.axSpin', 'a spin button counts up and down within its limits', async () => {
      await fresh();
      const { ctl } = await placed('sh.axSpin', { link: '$D$4', more: { min: 0, max: 2, step: 1 } });
      for (let i = 0; i < 3; i += 1) { (await bodyOf(ctl)).querySelector('[data-ax="up"]').click(); await settle(); await sleep(50); }
      await until(() => v('D4') === 2, 3000, 'the maximum');
      (await bodyOf(ctl)).querySelector('[data-ax="down"]').click();
      await until(() => v('D4') === 1, 3000, 'one down');
    }],
    ['sheet dev', 'sh.axScroll', 'a scroll bar writes its position', async () => {
      await fresh();
      const { body } = await placed('sh.axScroll', { link: '$D$5' });
      const r = body.querySelector('[data-ax="range"]');
      r.value = '40'; r.dispatchEvent(new Event('change', { bubbles: true }));
      await until(() => v('D5') === 40, 3000, 'the position');
    }],
    ['sheet dev', 'sh.axLabel', 'a label shows its caption and its colours', async () => {
      await fresh();
      const { body } = await placed('sh.axLabel', { more: { caption: 'Total:', foreColor: '#c00000' } });
      const el = body.querySelector('.ax-label');
      expect(el.textContent === 'Total:' && getComputedStyle(el).color === 'rgb(192, 0, 0)', () => `${el.textContent} ${getComputedStyle(el).color}`);
    }],
    ['sheet dev', 'sh.axImage', 'an image control shows the picture its properties loaded', async () => {
      await fresh();
      await exec('sh.axImage');
      const ctl = await until(() => last(), 3000, 'the image');
      expect(ctl.kind === 'axImage' && ctl.name === 'Image1', () => JSON.stringify(ctl));
      const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==';
      globalThis.__miscFiles = [{ name: 'dot.png', data: png }];
      await withDialog('sh.controlProps', async (box) => { box.querySelector('[data-ap-pic="load"]').click(); await sleep(100); });
      await until(() => last().picture?.startsWith('data:image/png;base64,'), 3000, 'the picture');
      const img = await until(async () => (await bodyOf(last())).querySelector('img'), 3000, 'the picture shown');
      expect(img.src.startsWith('data:image/png'), img.src.slice(0, 30));
    }],
    ['sheet dev', 'sh.designMode', 'in design mode a press selects a control and leaves its value; out of it the press works', async () => {
      await fresh();
      const { ctl } = await placed('sh.axCheck', { link: '$D$1' });
      await exec('sh.designMode');
      expect(ed().designMode && app().commands['sh.designMode'].checked(), 'not checked');
      ed().selectObject(null);
      const frame = ed().objects.querySelector(`[data-obj="control:${ctl.id}"]`);
      expect(getComputedStyle(frame.querySelector('.ax-ctl')).pointerEvents === 'none', 'the control still takes the press');
      const r = frame.getBoundingClientRect();
      frame.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: r.left + 5, clientY: r.top + 5 }));
      dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, clientX: r.left + 5, clientY: r.top + 5 }));
      await settle();
      expect(ed().selectedObject?.id === ctl.id && v('D1') === undefined, () => `${JSON.stringify(ed().selectedObject)} ${v('D1')}`);
      await exec('sh.designMode');
      expect(!ed().objects.classList.contains('design-mode'), 'the design look stays');
    }],
    ['sheet dev', 'sh.controlProps', 'the properties: name, caption, linked cell, colours, enabled and visible; a bad name is refused', async () => {
      await fresh();
      await exec('sh.axButton');
      const ctl = await until(() => last(), 3000, 'the button');
      await withDialog('sh.controlProps', async (box) => {
        setField(box, '[data-ap="name"]', '1bad');
        press(box, 'ok');
        await settle();
        expect(box.isConnected, 'a bad name went through');
        setField(box, '[data-ap="name"]', 'SaveButton');
        setField(box, '[data-ap="caption"]', 'Save it');
        setField(box, '[data-ap="backColor"]', '#ffcc00');
        setField(box, '[data-ap="fontBold"]', true);
        setField(box, '[data-ap="enabled"]', false);
        expect(box.querySelector('[data-ap-events]').textContent.includes('SaveButton') || box.querySelector('[data-ap-events]').textContent.includes('CommandButton1'), 'no events named');
      });
      const now = controls().find((c) => c.id === ctl.id);
      expect(now.name === 'SaveButton' && now.caption === 'Save it' && now.backColor === '#ffcc00' && now.fontBold && now.enabled === false, () => JSON.stringify(now));
      const el = (await bodyOf(now)).querySelector('.ax-button');
      expect(el.disabled && el.textContent.includes('Save it'), 'the button does not show it');
      for (const f of ['xlsx', 'ods']) { const back = (await reread(f)).sheets[0].controls.find((c) => c.name === 'SaveButton'); expect(back?.backColor === '#ffcc00' && back.enabled === false, f); }
      ed().selectObject({ kind: 'control', id: ctl.id });
      await withDialog('sh.controlProps', (box) => setField(box, '[data-ap="visible"]', false));
      expect(controls().find((c) => c.id === ctl.id).invisible === true, 'still visible');
    }],
    // ── form controls
    ['sheet dev', 'sh.ctlLabel', 'a label form control with its text, kept in files', async () => {
      await fresh();
      await exec('sh.ctlLabel');
      const c = await until(() => last(), 3000, 'the label');
      expect(c.kind === 'label' && c.caption, () => JSON.stringify(c));
      expect((await bodyOf(c)).querySelector('.misc-label'), 'not drawn as a label');
      for (const f of ['xlsx', 'xls']) expect((await reread(f)).sheets[0].controls?.some((x) => x.kind === 'label'), f);
    }],
    ['sheet dev', 'sh.ctlGroup', 'a group box form control, kept in files', async () => {
      await fresh();
      await exec('sh.ctlGroup');
      const c = await until(() => last(), 3000, 'the group');
      expect(c.kind === 'group' && (await bodyOf(c)).querySelector('fieldset.misc-group'), () => JSON.stringify(c));
      for (const f of ['xlsx', 'xls']) expect((await reread(f)).sheets[0].controls?.some((x) => x.kind === 'group'), f);
    }],
    // ── XML maps
    ['sheet dev', 'sh.xmlAddMap', 'a schema file becomes a map whose elements are tied to cells; lists get their heading', async () => {
      await mapped();
      expect(d('B1') === '' && d('A3') === 'item' && d('B3') === 'qty', () => `${d('A3')} ${d('B3')}`);
      for (const f of ['xlsx', 'ods']) expect((await reread(f)).sheets[0].bookMisc?.xmlMaps?.[0]?.links?.length === 3, f);
    }],
    ['sheet dev', 'sh.xmlSource', 'the XML source window shows the elements and changes where they go', async () => {
      await mapped();
      await withDialog('sh.xmlSource', async (box) => {
        expect(box.querySelectorAll('[data-xs]').length === 3 && box.textContent.includes('order'), 'the elements are missing');
        expect(box.querySelector('[data-xs="/orders/customer"]').value === 'B1', box.querySelector('[data-xs="/orders/customer"]').value);
        setField(box, '[data-xs="/orders/customer"]', 'D1');
      });
      expect(ed().book.sheets[0].bookMisc.xmlMaps[0].links.find((l) => l.path === '/orders/customer').c === 3, 'the link did not move');
    }],
    ['sheet dev', 'sh.xmlImport', 'a data file goes into the mapped cells: one value and a list of records', async () => {
      await mapped();
      globalThis.__miscFiles = [{ name: 'data.xml', data: b64(DATA) }];
      await exec('sh.xmlImport');
      await until(() => d('B1') === 'Park' && d('A4') === 'Pen' && d('B5') === '12', 3000, 'the data');
      await exec('undo');
      await until(() => d('A4') === '', 3000, 'one undo step');
    }],
    ['sheet dev', 'sh.xmlExport', 'the mapped cells are written as a data file of the schema', async () => {
      await mapped();
      await put('B1', [['Lee']]);
      await put('A4', [['Cup', '2'], ['Pot', '1']]);
      const save = h.fakeSave();
      let saved;
      try {
        await exec('sh.xmlExport');
        const file = await until(() => save.saved.find((f) => f.chunks.length), 3000, 'the file');
        saved = [{ name: file.name, text: new TextDecoder().decode(save.bytes(file)) }];
      } finally { save.restore(); }
      expect(saved.length === 1 && saved[0].name === 'orders.xml', () => JSON.stringify(saved.map((s) => s.name)));
      expect(saved[0].text.includes('<orders><customer>Lee</customer><order><item>Cup</item><qty>2</qty></order><order><item>Pot</item><qty>1</qty></order></orders>'), saved[0].text);
    }, WEB],
    ['sheet dev', 'sh.xmlDeleteMap', 'a map is deleted after asking; the cells stay', async () => {
      await mapped();
      await withDialog('sh.xmlDeleteMap', () => {}, 'yes');
      expect(!(ed().book.sheets[0].bookMisc?.xmlMaps ?? []).length && d('A3') === 'item', 'the map stays, or the cells went');
    }, WEB],
    // ── add-ins
    ['sheet dev', 'sh.addins', 'an add-in module is added and its functions work in the cells; turned off they are gone', async () => {
      const e = await fresh();
      const keep = localStorage.getItem('myomnidocs.sheet.addins');
      localStorage.removeItem('myomnidocs.sheet.addins');
      try {
        globalThis.__miscFiles = [{ name: 'tools.bas', data: b64('Attribute VB_Name = "Tools"\r\nFunction Triple(x)\r\n    Triple = x * 3\r\nEnd Function\r\n') }];
        await withDialog('sh.addins', async (box) => {
          box.querySelector('[data-addin-add]').click();
          await until(() => box.querySelector('[data-addin-on="0"]'), 3000, 'the add-in in the list');
          expect(box.textContent.includes('Triple'), 'its function is not listed');
        });
        await e.apply('f', [{ op: 'set', sheet: 0, r: 0, c: 0, input: '=TRIPLE(7)' }]);
        await until(() => d('A1') === '21', 4000, 'the function');
        // Another workbook has it too.
        await fresh();
        await ed().apply('f', [{ op: 'set', sheet: 0, r: 0, c: 0, input: '=TRIPLE(2)' }]);
        ed().draw();
        await until(() => d('A1') === '6', 4000, 'the function in a new workbook');
        await withDialog('sh.addins', (box) => setField(box, '[data-addin-on="0"]', false));
        await until(() => d('A1') === '#NAME?', 4000, 'the function gone');
      } finally {
        if (keep === null) localStorage.removeItem('myomnidocs.sheet.addins'); else localStorage.setItem('myomnidocs.sheet.addins', keep);
      }
    }],
    // ── recording
    ['sheet dev', 'sh.recordRelative', 'a macro recorded with relative references does the same from another cell', async () => {
      const e = await fresh();
      const macros = ex().macros;
      await exec('sh.recordRelative');
      expect(app().commands['sh.recordRelative'].checked(), 'not checked');
      let made = null;
      try {
        e.select(1, 1);
        macros.startRecording();
        await e.apply('typed', [{ op: 'set', sheet: 0, r: 1, c: 1, input: 'x' }]);
        await e.apply('typed', [{ op: 'set', sheet: 0, r: 2, c: 1, input: '=1+1' }]);
        e.select(3, 1);
        made = await macros.stopRecording({ name: 'Rel', scope: 'app' });
        expect(made.code.includes('sheet.offset(1, 0)') && !made.code.includes('"B2"'), made.code);
        e.select(4, 3);
        const r = await macros.runMacro(made);
        expect(r.ok, () => r.error);
        await until(() => d('D5') === 'x' && d('D6') === '2', 3000, 'the macro from D5');
        expect(e.sel.active.r === 6 && e.sel.active.c === 3, () => JSON.stringify(e.sel.active));
      } finally {
        if (made) macros.removeMacro(made.id, undefined, { quiet: true });
        await exec('sh.recordRelative');
      }
      expect(!app().commands['sh.recordRelative'].checked(), 'still relative');
    }],
  ];
}
