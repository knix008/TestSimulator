// Checks for commands added to close the remaining feature gaps (wordfile).
// Loaded by test/checks.js; each check: [group, command id, what it shows, async fn, opts?].
export default function checks(h) {
  const { app, exec, setDoc, settle, expect, until, mod, WEB } = h;
  const page = async (html) => { await exec('new'); await setDoc(html); await settle(); };
  const give = async (id, values) => { const done = await app().commands[id].run(null, values); await settle(); return done; };
  return [
    ['file', 'checkCompatibility', 'what other programs will not see of the document in a format', async () => {
      await page('<p>plain words</p>');
      const none = await give('checkCompatibility', { format: 'docx', quiet: true });
      expect(Array.isArray(none) && none.length === 0, `nothing lost in docx: ${JSON.stringify(none)}`);
      await page('<p><b>bold</b> words</p>');
      const lost = await give('checkCompatibility', { format: 'txt', quiet: true });
      expect(lost.some((l) => l.area === 'letters' && l.what === 'bold' && l.block === 0), `bold is lost in text: ${JSON.stringify(lost)}`);
    }],
    ['format', 'importStyles', 'the styles ticked in another document are copied in', async () => {
      await page('<p>words</p>');
      const model = { styles: [{ id: 'h1', kind: 'para', color: '#123456', size: 30 }, { id: 'u-memo', name: 'Memo', kind: 'para', base: 'p', color: '#ff0000' }, { id: 'u-skip', name: 'Skip', kind: 'para' }] };
      const n = await give('importStyles', { model, ids: ['h1', 'u-memo'] });
      expect(n === 2, `two copied: ${n}`);
      const ids = (app().activeDoc().model.styles ?? []).map((s) => s.id);
      expect(ids.includes('u-memo') && ids.includes('h1') && !ids.includes('u-skip'), `the ticked ones: ${ids}`);
      expect(app().activeDoc().model.styles.find((s) => s.id === 'h1').color === '#123456', 'the heading looks as there');
    }],
    ['panel', 'leftPanel', 'the Objects tab lists the pictures, picks one and hides it', async () => {
      const dot = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
      await page(`<p>a <img src="${dot}" alt="Logo" width="40" height="40"> b <img src="${dot}" width="20" height="20"></p>`);
      await app().updateSettings({ leftOpen: true, leftTab: 'objects' }, { quiet: true });
      await settle();
      const rows = await until(() => { const r = document.querySelectorAll('#left-panel [data-nav-obj]'); return r.length === 2 && r; }, 3000, 'two rows');
      expect(rows[0].textContent.includes('Logo'), `named by its alt text: ${rows[0].textContent}`);
      rows[1].querySelector('[data-nav-obj-pick]').click();
      await settle();
      expect(app().view().object === app().view().body.querySelectorAll('img')[1], 'the second picture is selected');
      document.querySelector('#left-panel [data-nav-obj="0"] [data-nav-obj-eye]').click();
      await settle();
      expect(app().view().body.querySelector('img').hasAttribute('data-hidden'), 'the first is hidden');
      expect(document.querySelector('#left-panel [data-nav-obj="0"]').classList.contains('off'), 'its row says so');
      const model = JSON.stringify(await app().modelOf(app().activeDoc()));
      expect(/"hidden":true/.test(model), 'the document keeps it hidden');
      await exec('undo');
      expect(!app().view().body.querySelector('img').hasAttribute('data-hidden'), 'undo shows it again');
    }],
    ['format', 'textColor', 'the colour menus pick a colour from the screen with the eyedropper', async () => {
      const { swatchMenu } = await mod('/src/office/common.js');
      const real = window.EyeDropper;
      window.EyeDropper = class { open() { return Promise.resolve({ sRGBHex: '#A1B2C3' }); } };
      try {
        let got = null;
        const anchor = document.body.appendChild(Object.assign(document.createElement('button'), { textContent: 'x' }));
        swatchMenu(anchor, (c) => { got = c; });
        const item = await until(() => [...document.querySelectorAll('.menu-item, [role="menuitem"]')].find((b) => /Pick from the screen|화면에서 색 고르기/.test(b.textContent)), 3000, 'the eyedropper item');
        item.click();
        await until(() => got, 3000, 'the colour picked');
        expect(got === '#a1b2c3', `picked ${got}`);
        anchor.remove();
      } finally { if (real) window.EyeDropper = real; else delete window.EyeDropper; }
    }, WEB],
  ];
}
