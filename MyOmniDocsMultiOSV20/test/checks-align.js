// Alignment checks: in every editor (word processor, spreadsheet, presentation, PDF) the left, right
// and bottom panels — every tab of each — the title bar (menu bar), the tool bars, the tab strip and the
// status bar; the start page; the settings (every tab), about and print windows. In both languages.
// What "aligned" means is test/align.js. Each check lists every problem it found (up to 25 in the reason).

export default function checks(h) {
  const { app, settle, until, exec, closeOffice, WEB } = h;
  // The measuring code (test/align.js), loaded where the checks are (a file, or a blob in the desktop app).
  let alignmentProblems = null;
  const ready = async () => { alignmentProblems ??= (await import(h.partUrl('align.js'))).alignmentProblems; };
  const BARS = ['#menubar', '#statusbar', '.titlebar-doc'];
  const TAB_BUTTONS = '[data-panel-tab], [data-nav-tab], [data-insp-tab], [data-bottom-tab]';
  const report = (problems) => {
    const list = [...new Set(problems)];
    if (list.length) throw new Error(`${list.length} out of line: ${list.slice(0, 400).join(' | ')}`);
  };
  const wait = async () => { await settle(); await settle(); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); };

  /** Every tab of the panels that are open, measured one after another. */
  async function panels(label) {
    const out = [];
    const a = app();
    a.updateSettings({ leftOpen: true, rightOpen: true, bottomOpen: true }, { quiet: true });
    await wait();
    out.push(...alignmentProblems('#menubar, #toolbar, #formatbar, #tabs', { bars: BARS }).map((p) => `${label}: ${p}`));
    for (const side of ['#left-panel', '#right-panel', '#bottom-panel']) {
      const host = document.querySelector(side);
      if (!host) continue;
      const tabs = [...host.querySelectorAll(TAB_BUTTONS)].map((b) => [...Object.entries(b.dataset)].find(([k]) => /tab$/i.test(k)));
      for (const [key, value] of tabs.length ? tabs : [[null, null]]) {
        if (key) {
          const attr = `data-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
          document.querySelector(`${side} [${attr}="${CSS.escape(value)}"]`)?.click();
          await wait();
        }
        out.push(...alignmentProblems(side).map((p) => `${label} ${value ?? ''}: ${p}`));
      }
    }
    // The assistant panel (AI · participants and chat · named versions), every tab; the AI tab both
    // before and after a model server is set up (its action buttons).
    const ex = a.extras;
    const { aiUrl, aiModel } = a.state.settings;
    try {
      for (const [tab, setUp] of [['ai', false], ['ai', true], ['people', false], ['versions', false]]) {
        a.updateSettings(setUp ? { aiUrl: 'http://127.0.0.1:9/', aiModel: 'align-model' } : { aiUrl, aiModel: '' }, { quiet: true });
        ex.openAssist(tab);
        await wait();
        await until(() => document.querySelector(`#right-panel [data-assist-tab="${tab}"].active`), 3000, 'the assistant panel');
        out.push(...alignmentProblems('#right-panel').map((p) => `${label} assistant ${tab}: ${p}`));
      }
    } finally {
      ex.openAssist(null);
      a.updateSettings({ aiUrl, aiModel }, { quiet: true });
    }
    return out;
  }

  /** The macro editor and the cloud drive's file browser (windows of their own on the desktop). */
  async function extrasWindows(language) {
    await ready();
    const a = app();
    a.updateSettings({ language }, { quiet: true });
    await wait();
    const out = [];
    const editorDone = exec('macro.editor');
    await until(() => document.querySelector('.dialog-overlay .macro-editor'), 4000, 'the macro editor');
    await wait();
    out.push(...alignmentProblems('.dialog-overlay .popup', { bars: ['.dialog-overlay .popup-head'] }).map((p) => `${language} macro editor: ${p}`));
    document.querySelector('.dialog-overlay [data-dialog="macroEditor"] [data-dialog-button="close"]')?.click();
    await editorDone;
    const drives = a.state.settings.cloudDrives;
    a.updateSettings({ cloudDrives: [{ id: 'align', kind: 'webdav', name: 'Align drive', url: 'http://127.0.0.1:9/dav', user: 'u' }] }, { quiet: true });
    try {
      const cloudDone = exec('cloud.open');
      await until(() => document.querySelector('.dialog-overlay .cloud-browser'), 4000, 'the cloud browser');
      await wait();
      out.push(...alignmentProblems('.dialog-overlay .popup', { bars: ['.dialog-overlay .popup-head'] }).map((p) => `${language} cloud browser: ${p}`));
      document.querySelector('.dialog-overlay [data-dialog="cloud"] [data-dialog-button="cancel"]')?.click();
      await cloudDone;
    } finally { a.updateSettings({ cloudDrives: drives }, { quiet: true }); }
    return out;
  }

  const NEW = { word: 'newWord', sheet: 'newSheet', slide: 'newSlide', pdf: 'newPdf', diagram: 'newDiagram', markdown: 'newMarkdown', latex: 'newLatex' };
  async function editor(language, kind) {
    await ready();
    const a = app();
    a.updateSettings({ language }, { quiet: true });
    await closeOffice();
    // A new PDF is made from pictures (a file chooser): open a small PDF instead.
    if (kind === 'pdf') await a.openOfficeBytes('align.pdf', h.textPdf(['Page one', 'Page two', 'Page three']));
    else await exec(NEW[kind]);
    if (kind !== 'word') await until(() => a.activeEditor(kind), 5000, `the ${kind} editor`);
    await wait();
    const out = [];
    if (kind === 'diagram') {
      // With shapes and a line picked, then with nothing picked.
      const e = a.activeEditor('diagram');
      const m = await h.mod('/src/diagram/makers.js');
      a.kinds.diagram.addDrawing(e, m.makeDiagram('flow', 'one\ntwo', { language }));
      await wait();
      for (const ids of [e.page().shapes.filter((s) => s.type !== 'connector').slice(0, 1).map((s) => s.id), e.page().shapes.filter((s) => s.type === 'connector').slice(0, 1).map((s) => s.id)]) {
        e.select(ids); await wait();
        out.push(...await panels(`${language} ${kind}`));
      }
      e.select([]);
      if (!h.DESKTOP) for (const id of ['dia.make.flow', 'dia.gallery', 'dia.orgData', 'dia.shapesFromList', 'dia.pageRename']) {
        const done = a.commands[id].run();
        const box = await until(() => document.querySelector('.dialog-overlay .popup'), 4000, id);
        await wait();
        out.push(...alignmentProblems('.dialog-overlay .popup', { bars: ['.dialog-overlay .popup-head'] }).map((p) => `${language} ${id}: ${p}`));
        box.querySelector('[data-dialog-button="cancel"]').click();
        await done;
      }
    }
    if (kind === 'markdown') {
      // With the caret in a table, with a picture picked, and what the document has.
      const e = a.activeEditor('markdown');
      const state = a.panelState('markdown');
      e.restore('# Head\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n![x](images/x.png)\n'); await e.preview();
      const at = e.text.indexOf('1'); e.box.setSelectionRange(at, at); e.caret(); await wait();
      out.push(...await panels(`${language} ${kind} table`));
      e.hold(e.page.querySelector('img')); await wait();
      out.push(...await panels(`${language} ${kind} picture`));
      out.push(...alignmentProblems('.md-frame-bar').map((p) => `${language} picture bar: ${p}`));
      // In a narrow preview the bar takes several rows, still one button under another.
      for (const width of ['420px', '300px', '200px']) {
        e.show.style.flex = 'none'; e.show.style.width = width; e.frame(); await wait();
        out.push(...alignmentProblems('.md-frame-bar').map((p) => `${language} picture bar in ${width}: ${p}`));
      }
      e.show.style.flex = ''; e.show.style.width = ''; e.frame();
      e.free(); state.right = 'document';
      out.push(...await panels(`${language} ${kind} document`));
      state.right = 'object';
    }
    if (kind === 'latex') {
      // With the caret in a table and in a formula, and every tab of the panels.
      const { desk } = a.kinds.latex; desk.set({ buildOn: 'off' });
      const v = desk.view; v.replace(v.text().replace('\\end{document}', '\\section{A}\\label{a}\n\\begin{tabular}{lr}\n  a & 1 \\\\\n\\end{tabular}\n$x^2$ \\ref{b}\n\\end{document}')); desk.learn(desk.doc);
      for (const at of ['a & 1', 'x^2']) { const i = v.text().indexOf(at); v.cm.dispatch({ selection: { anchor: i } }); await wait(); out.push(...await panels(`${language} ${kind} ${at}`)); }
      if (!h.DESKTOP) for (const open of ['settings', 'newproject', 'table', 'source', 'formula']) {
        const work = open === 'settings' ? desk.settingsWindow('editor') : open === 'newproject' ? desk.newFromTemplate() : open === 'table' ? desk.act('i_table') : open === 'source' ? desk.act('addSource') : desk.act('editFormula');
        const box = await until(() => document.querySelector('.dialog-overlay .popup'), 5000, open); await wait();
        out.push(...alignmentProblems('.dialog-overlay .popup', { bars: ['.dialog-overlay .popup-head'] }).map((p) => `${language} ${kind} ${open}: ${p}`));
        box.querySelector('[data-dialog-button="cancel"], [data-dialog-button="close"]').click(); await Promise.race([work, h.sleep(300)]);
      }
    }
    out.push(...await panels(`${language} ${kind}`));
    await closeOffice();
    return out;
  }

  async function windows(language) {
    await ready();
    const a = app();
    a.updateSettings({ language }, { quiet: true });
    await wait();
    const out = [];
    // The start page.
    // A recent file and folder, so their rows are measured too (put back as they were afterwards).
    const recent = a.state.recent;
    a.state.recent = [{ path: 'C:/Documents/report.odocx' }, { path: 'C:/Documents/budget.xlsx' }, ...recent];
    try {
      await a.showStartPage();
      await wait();
      out.push(...alignmentProblems('#start-page .start-card').map((p) => `${language} start: ${p}`));
    } finally { a.state.recent = recent; }
    // Settings, every tab.
    const settingsDone = exec('settings');
    const box = await until(() => document.querySelector('.dialog-overlay .settings-dialog, .dialog-overlay .popup'), 4000, 'the settings');
    for (const tab of [...box.querySelectorAll('[data-settings-tab]')].map((b) => b.dataset.settingsTab)) {
      box.querySelector(`[data-settings-tab="${tab}"]`).click();
      await wait();
      out.push(...alignmentProblems('.dialog-overlay .popup', { bars: ['.dialog-overlay .popup-head'] }).map((p) => `${language} settings ${tab}: ${p}`));
    }
    box.querySelector('[data-dialog-button="close"]')?.click();
    await settingsDone;
    // About.
    const aboutDone = exec('about');
    await until(() => document.querySelector('.dialog-overlay .popup .about'), 4000, 'the about window');
    await wait();
    out.push(...alignmentProblems('.dialog-overlay .popup', { bars: ['.dialog-overlay .popup-head'] }).map((p) => `${language} about: ${p}`));
    document.querySelector('.dialog-overlay [data-dialog-button="ok"]')?.click();
    await aboutDone;
    // The print window (its settings column).
    const { openPrint } = await h.mod('/src/ui/printwindow.js');
    const printDone = openPrint({ kind: 'document', html: '<h1>Print</h1><p>text</p>', title: 'check' });
    await until(() => document.querySelector('.dialog-overlay .popup .print-row'), 4000, 'the print window');
    await wait();
    out.push(...alignmentProblems('.dialog-overlay .popup', { bars: ['.dialog-overlay .popup-head'] }).map((p) => `${language} print: ${p}`));
    document.querySelector('.dialog-overlay [data-dialog-button="cancel"]')?.click();
    await printDone;
    return out;
  }


  /** The word processor's tool windows: the drawing canvas, forms with lists and reports, the styles
   *  gallery, read mode and the immersive reader. */
  async function wordWindows(language) {
    await ready();
    const a = app();
    a.updateSettings({ language }, { quiet: true });
    await closeOffice();
    await exec(NEW.word);
    await h.setDoc('<h1>Heading</h1><p>The cat sat on the mat. The dog ran far away.</p>');
    await a.word.mailTypeList({ text: 'Name\tCity\nAlex Kim\tSeoul\nSam Lee\tBusan' });
    await wait();
    const out = [];
    const popup = async (label, id, open, button = 'cancel') => {
      const done = open();
      const box = await until(() => document.querySelector(`.dialog-overlay .popup${id ? `[data-dialog="${id}"]` : ''}`), 4000, label);
      await wait();
      out.push(...alignmentProblems('.dialog-overlay .popup', { bars: ['.dialog-overlay .popup-head'] }).map((p) => `${language} ${label}: ${p}`));
      box.querySelector(`[data-dialog-button="${button}"]`)?.click();
      await done;
    };
    await popup('drawing canvas', 'drawing', () => exec('drawingCanvas'));
    await popup('recipients', 'form', () => exec('mailEditList'));
    await popup('envelopes', 'form', () => exec('envelopes'));
    await popup('chart data', 'wdchart', () => exec('insertChart'));
    await popup('readability', 'form', () => exec('readability'));
    await popup('advanced find', 'form', () => exec('findAdvanced'));
    await exec('stylesGallery');
    await wait();
    out.push(...alignmentProblems('.style-gallery').map((p) => `${language} styles gallery: ${p}`));
    a.word.closeGallery();
    for (const id of ['readMode', 'immersiveReader']) {
      await exec(id);
      await wait();
      out.push(...alignmentProblems('.read-layer .read-bar', { bars: ['.read-layer .read-bar'] }).map((p) => `${language} ${id}: ${p}`));
      a.word.closeLayer();
    }
    await a.word.mailRemoveData(true);
    return out;
  }

  /** The windows of the table, picture and review tools, and the Review tab with changes, comments and signs. */
  async function objectWindows(language) {
    await ready();
    const a = app();
    a.updateSettings({ language }, { quiet: true });
    await closeOffice();
    await exec(NEW.word);
    const dot = document.createElement('canvas').toDataURL();
    await h.setDoc(`<p>One <ins data-author="Kim" data-date="2026-05-04T09:00:00">two</ins> <del data-author="Lee" data-date="2026-05-04T09:00:00">three</del> <span data-comment="c1" data-comment-text="Look" data-comment-author="Kim" data-comment-date="2026-05-04T09:00:00" data-comment-replies='[{"author":"Lee","date":"","text":"Seen"}]'>four</span> <span data-comment="s1" data-comment-sign="change" data-comment-text="5" data-comment-author="Lee" data-comment-date="">five</span></p><table class="grid" data-borders="grid"><tbody><tr><td><p>1</p></td><td><p>2</p></td></tr><tr><td><p>3</p></td><td><p>4</p></td></tr></tbody></table><p><img src="${dot}" alt="x" style="width:90pt;height:45pt"></p>`);
    a.updateSettings({ rightOpen: true, rightTab: 'review' }, { quiet: true });
    await wait();
    const out = alignmentProblems('#right-panel').map((p) => `${language} review tab: ${p}`);
    // Nothing of the panel's buttons or of a gallery is cut off, and the tiles have their size.
    const cut = (where) => {
      for (const s of document.querySelectorAll('#right-panel .insp-button > span, .dialog-overlay .look-gallery button > span')) if (s.clientWidth && s.scrollWidth > s.clientWidth + 1) out.push(`${language} ${where}: "${s.textContent}" is cut off`);
      for (const b of document.querySelectorAll('.dialog-overlay .tbl-tile')) if (b.getBoundingClientRect().width < 80) { out.push(`${language} ${where}: a tile is ${Math.round(b.getBoundingClientRect().width)} px wide`); break; }
    };
    cut('review tab');
    const popups = async (ids) => {
      for (const id of ids) {
        const done = exec(id);
        const box = await until(() => document.querySelector('.dialog-overlay .popup'), 4000, id);
        await wait();
        // The designs scroll: a tile half under the edge of its list is no neighbour of the buttons below.
        const parts = id === 'tableStyles' ? '.look-gallery > div, .dialog-overlay .popup-foot' : '.dialog-overlay .popup';
        out.push(...alignmentProblems(parts, { bars: ['.dialog-overlay .popup-head'] }).map((p) => `${language} ${id}: ${p}`));
        if (!out.length) cut(id);
        for (const tab of box.querySelectorAll('[data-form-tab]')) {
          const high = box.offsetHeight;
          tab.click();
          out.push(...alignmentProblems(parts, { bars: ['.dialog-overlay .popup-head'] }).map((p) => `${language} ${id}, ${tab.textContent}: ${p}`));
          if (box.offsetHeight !== high) out.push(`${language} ${id}: its tabs are not all as high`);
          for (const s of box.querySelectorAll('.form-tab span, .form-pane.active .row-label > span')) if (s.scrollWidth > s.clientWidth + 1) out.push(`${language} ${id}: "${s.textContent}" is cut off`);
        }
        if (box.offsetHeight > 700) out.push(`${language} ${id} is ${box.offsetHeight} px high`);
        box.querySelector('[data-dialog-button="cancel"]').click();
        await done;
        await until(() => !document.querySelector('.dialog-overlay .popup'), 3000, `${id} closed`);
      }
    };
    h.caretAt(a.view().body.querySelector('td p'), 0);
    await popups(['tableStyles', 'tableFormula', 'splitCells', 'tableToText', 'tableSort', 'cellBorders', 'cellOptions', 'tableOptions', 'tableProperties', 'tableRowsCols', 'cellsDelete']);
    h.caretAt(a.view().body.querySelector('[data-comment="c1"]').firstChild, 1);
    await popups(['commentReply', 'reviewFilter', 'reviewer', 'reviewStats', 'lockTracking', 'proofSign']);
    a.updateSettings({ rightTab: 'format' }, { quiet: true });
    a.view().selectObject(a.view().body.querySelector('img'));
    await wait();
    out.push(...alignmentProblems('#right-panel').map((p) => `${language} picture panel: ${p}`));
    cut('picture panel');
    await popups(['pictureStyles', 'objectProps', 'objectFormat', 'objectSize', 'pictureKey', 'pictureSave', 'pictureCompress', 'objectAlt']);
    return out;
  }

  /** The spreadsheet's auditing and page layout windows: page setup, header and footer, print titles, the
   *  steps of a formula, error checking, Go To Special and the watch window. */
  async function sheetAuditWindows(language) {
    await ready();
    const a = app();
    a.updateSettings({ language }, { quiet: true });
    await closeOffice('sheet');
    await a.newOffice('sheet');
    const e = await until(() => a.activeEditor('sheet'), 6000, 'the sheet editor');
    await e.apply('test', [{ op: 'setMany', sheet: 0, r: 0, c: 0, rows: [['1', "'42"], ['2', ''], ['=SUM(A1:A2)', '']] }]);
    e.select(2, 0);
    await wait();
    const out = [];
    for (const id of ['sh.pageSetup', 'sh.headerFooter', 'sh.printTitles', 'sh.evaluateFormula', 'sh.errorChecking', 'sh.goToSpecial']) {
      const done = exec(id);
      const box = await until(() => document.querySelector('.dialog-overlay .popup'), 4000, id);
      await wait();
      out.push(...alignmentProblems('.dialog-overlay .popup', { bars: ['.dialog-overlay .popup-head'] }).map((p) => `${language} ${id}: ${p}`));
      box.querySelector('[data-dialog-button="cancel"]').click();
      await done;
      await until(() => !document.querySelector('.dialog-overlay .popup'), 3000, `${id} closed`);
    }
    await exec('sh.addWatch');
    await until(() => e.body.querySelector('.sheet-watch tbody tr'), 3000, 'the watch window');
    await wait();
    out.push(...alignmentProblems('.sheet-watch').map((p) => `${language} watch window: ${p}`));
    await exec('sh.watchWindow');
    await closeOffice('sheet');
    return out;
  }

  /** The spreadsheet's styles, themes, controls, comments and data windows, and the Review panel with
   *  comments, issues and queries in it. */
  async function sheetMiscWindows(language) {
    await ready();
    const a = app();
    a.updateSettings({ language }, { quiet: true });
    await closeOffice('sheet');
    await a.newOffice('sheet');
    const e = await until(() => a.activeEditor('sheet'), 6000, 'the sheet editor');
    await e.apply('test', [{ op: 'setMany', sheet: 0, r: 0, c: 0, rows: [['Name', 'Qty'], ['Apple', '3'], ['Pear', '5']] },
      { op: 'comment', sheet: 0, r: 2, c: 0, note: { author: 'Kim', text: 'note' } },
      { op: 'merge', sheet: 0, range: { r1: 4, c1: 0, r2: 4, c2: 1 } },
      { op: 'defineCellStyle', name: 'Mine', style: { name: 'Mine', style: { fill: '#ffcc00' } } },
      { op: 'thread', sheet: 0, id: 't1', thread: { id: 't1', r: 1, c: 1, author: 'Kim', time: '2026-01-02T03:04:05', text: 'First', resolved: false, replies: [{ id: 'r1', author: 'Lee', time: '2026-01-02T04:04:05', text: 'Reply' }] } },
      { op: 'query', sheet: 0, id: 'q1', query: { id: 'q1', name: 'fruit.csv', kind: 'text', source: 'fruit.csv', options: {}, r: 0, c: 0, rows: 3, cols: 2, refreshed: '' } }]);
    e.select(0, 0);
    await wait();
    const out = [];
    const csv = btoa('Name;Qty\nApple;3\n');
    const popup = async (id, before) => {
      globalThis.__miscFiles = id === 'sh.importText' ? [{ name: 'a.csv', data: csv }] : id === 'sh.importWorkbook' ? [{ name: 'b.csv', data: csv }] : [];
      await before?.();
      const done = exec(id);
      const box = await until(() => document.querySelector('.dialog-overlay .popup'), 4000, id);
      await wait();
      if (id === 'sh.importText') await until(() => box.querySelector('.misc-table'), 3000, 'the import preview');
      out.push(...alignmentProblems('.dialog-overlay .popup', { bars: ['.dialog-overlay .popup-head'] }).map((p) => `${language} ${id}: ${p}`));
      box.querySelector('[data-dialog-button="cancel"]').click();
      await done;
      await until(() => !document.querySelector('.dialog-overlay .popup'), 3000, `${id} closed`);
    };
    for (const id of ['sh.cellStyles', 'sh.newCellStyle', 'sh.modifyCellStyle', 'sh.deleteCellStyle', 'sh.themes', 'sh.themeColors', 'sh.themeFonts', 'sh.importText', 'sh.importWorkbook', 'sh.importWeb', 'sh.inspect', 'sh.docProps']) await popup(id);
    await exec('sh.ctlScroll');
    await popup('sh.formatControl');
    await popup('sh.altText');
    const panel = async (label) => { await wait(); out.push(...alignmentProblems('#right-panel').map((p) => `${language} ${label}: ${p}`)); };
    await panel('control panel');
    e.selectObject(null);
    await exec('sh.checkAccessibility');
    await panel('review panel');
    await closeOffice('sheet');
    return out;
  }

  /** The writing tools' dialogs (decorative text, Hanja, quick parts, cover pages, fields, manuscript paper …) and drawing bars. */
  async function writingWindows(language) {
    await ready();
    const a = app();
    a.updateSettings({ language }, { quiet: true });
    const kept = localStorage.getItem('myomnidocs.quickparts');
    const parts = await h.mod('/src/domain/quickparts.js');
    const out = [];
    try {
      parts.savePart({ name: 'Greeting', category: 'Mail', html: '<p>Hello</p>' });
      await exec('new');
      await h.setDoc('<p>학교 happy 漢字</p><p>x</p>');
      const p = () => a.view().body.querySelector('p');
      const popup = async (id, at) => {
        a.view().selectObject(null);
        if (at) h.selectText(p(), at); else h.caretAt(p(), -1);
        const done = exec(id);
        const box = await until(() => document.querySelector('.dialog-overlay .popup'), 6000, id);
        await wait();
        if (id === 'thesaurus') await until(() => box.querySelector('[data-word]'), 8000, 'the synonyms');
        // (Windows of two columns: each column by itself.)
        const areas = id === 'wordArt' ? '.art-side, .art-form, .popup-head, .popup-foot' : ['quickParts', 'coverPage'].includes(id) ? '.sym-nav, .gallery-edit, .popup-head, .popup-foot' : '.popup';
        out.push(...alignmentProblems(areas.split(', ').map((s) => `.dialog-overlay ${s}`).join(', '), { bars: ['.dialog-overlay .popup-head'] }).map((x) => `${language} ${id}: ${x}`));
        // Nothing in a row reaches over its edge.
        for (const row of box.querySelectorAll('.row-control, .gallery-edit, .thes-head')) if (row.scrollWidth > row.clientWidth + 1) out.push(`${language} ${id}: a row is ${row.scrollWidth - row.clientWidth}px too wide: ${row.textContent.trim().slice(0, 30) || row.parentElement.textContent.trim().slice(0, 30)}`);
        box.querySelector('[data-dialog-button="cancel"]').click();
        await done;
        await until(() => !document.querySelector('.dialog-overlay .popup'), 3000, `${id} closed`);
      };
      for (const [id, at] of [['wordArt'], ['textEffects', 'happy'], ['hanja', '학교'], ['rubyText', '漢字'], ['encloseChars', 'happy'], ['quickPartNew', 'happy'], ['quickParts'], ['coverPage'], ['thesaurus', 'happy'], ['controlDrop'], ['controlCombo'], ['manuscript']]) await popup(id, at);
      h.caretAt(p(), -1);
      const el = await a.plus.insertControl('date');
      h.caretAt(el, 0);
      const done = exec('controlProps');
      const box = await until(() => document.querySelector('.dialog-overlay .popup'), 4000, 'controlProps');
      await wait();
      out.push(...alignmentProblems('.dialog-overlay .popup', { bars: ['.dialog-overlay .popup-head'] }).map((x) => `${language} controlProps: ${x}`));
      box.querySelector('[data-dialog-button="cancel"]').click();
      await done;
      for (const [id, bar] of [['inkMode', '.ink-bar'], ['drawTable', '.table-bar']]) {
        await exec(id);
        await wait();
        if (!document.querySelector(`.mode-bar${bar}`)) out.push(`${id}: no bar`);
        out.push(...alignmentProblems('.mode-bar', { bars: ['.mode-bar'] }).map((x) => `${language} ${id}: ${x}`));
        a.plus.modes.stop();
      }
    } finally { if (kept === null) localStorage.removeItem('myomnidocs.quickparts'); else localStorage.setItem('myomnidocs.quickparts', kept); }
    return out;
  }

  /** The user's guide or the tutorial window (its own page), in a frame of the window's size. */
  async function guideWindow(language, doc) {
    await ready();
    const a = app();
    a.updateSettings({ language, guideLanguage: language }, { quiet: true });
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;left:0;top:0;width:1040px;height:780px;border:0;z-index:99999;background:#fff';
    frame.src = `${location.pathname}?view=guide${doc === 'tutorial' ? '&doc=tutorial' : ''}`;
    document.body.append(frame);
    try {
      await until(() => frame.contentDocument?.querySelector('.guide-titlebar') && frame.contentDocument.querySelector('.guide-toc-item'), 10000, `the ${doc} window`);
      await new Promise((r) => setTimeout(r, 400));
      const d = frame.contentDocument;
      const title = d.querySelector('.guide-titlebar-title')?.textContent ?? '';
      const expected = doc === 'tutorial' ? (language === 'ko' ? '튜토리얼' : 'Tutorial') : (language === 'ko' ? '사용 설명서' : "User's guide");
      const out = title.includes(expected) ? [] : [`the ${doc} window is titled "${title}"`];
      out.push(...alignmentProblems('.guide-window', { bars: ['.guide-titlebar', '.guide-statusbar'], doc: d }).map((p) => `${language} ${doc}: ${p}`));
      return out;
    } finally { frame.remove(); }
  }

  let keep;
  return [
    ...['ko', 'en'].flatMap((language) => ['word', 'sheet', 'slide', 'pdf', 'diagram', 'markdown', 'latex'].map((kind) => [`layout › alignment: the ${kind} editor's panels, bars and tool bars line up (${language === 'ko' ? '한국어' : 'English'})`, async () => {
      keep ??= app().state.settings.language;
      try { report(await editor(language, kind)); } finally { app().updateSettings({ language: keep }, { quiet: true }); }
    }])),
    ...['ko', 'en'].flatMap((language) => ['guide', 'tutorial'].map((doc) => [`layout › alignment: the ${doc === 'guide' ? "user's guide" : 'tutorial'} window's title bar, tool bar and status bar line up (${language === 'ko' ? '한국어' : 'English'})`, async () => {
      keep ??= app().state.settings.language;
      const guideLanguage = app().state.settings.guideLanguage;
      try { report(await guideWindow(language, doc)); } finally { app().updateSettings({ language: keep, guideLanguage }, { quiet: true }); }
    }, WEB])),
    ...['ko', 'en'].map((language) => [`layout › alignment: the table, picture and review windows line up (${language === 'ko' ? '한국어' : 'English'})`, async () => {
      keep ??= app().state.settings.language;
      try { report(await objectWindows(language)); } finally { app().updateSettings({ language: keep }, { quiet: true }); }
    }, WEB]),
    ...['ko', 'en'].map((language) => [`layout › alignment: the word processor's tool windows line up (${language === 'ko' ? '한국어' : 'English'})`, async () => {
      keep ??= app().state.settings.language;
      try { report(await wordWindows(language)); } finally { app().updateSettings({ language: keep }, { quiet: true }); }
    }, WEB]),
    ...['ko', 'en'].map((language) => [`layout › alignment: the spreadsheet's auditing and page layout windows line up (${language === 'ko' ? '한국어' : 'English'})`, async () => {
      keep ??= app().state.settings.language;
      try { report(await sheetAuditWindows(language)); } finally { app().updateSettings({ language: keep }, { quiet: true }); }
    }, WEB]),
    ...['ko', 'en'].map((language) => [`layout › alignment: the spreadsheet's styles, controls, comments and data windows line up (${language === 'ko' ? '한국어' : 'English'})`, async () => {
      keep ??= app().state.settings.language;
      try { report(await sheetMiscWindows(language)); } finally { app().updateSettings({ language: keep }, { quiet: true }); }
    }, WEB]),
    ...['ko', 'en'].map((language) => [`layout › alignment: the writing tools' windows and drawing bars line up (${language === 'ko' ? '한국어' : 'English'})`, async () => {
      keep ??= app().state.settings.language;
      try { report(await writingWindows(language)); } finally { app().updateSettings({ language: keep }, { quiet: true }); }
    }, WEB]),
    ...['ko', 'en'].map((language) => [`layout › alignment: the macro editor and the cloud file browser line up (${language === 'ko' ? '한국어' : 'English'})`, async () => {
      keep ??= app().state.settings.language;
      try { report(await extrasWindows(language)); } finally { app().updateSettings({ language: keep }, { quiet: true }); }
    }, WEB]),
    ['layout › alignment: start page, settings, about and print windows line up (Korean)', async () => {
      try { report(await windows('ko')); } finally { app().updateSettings({ language: keep }, { quiet: true }); }
    }, WEB],
    ['layout › alignment: start page, settings, about and print windows line up (English)', async () => {
      try { report(await windows('en')); } finally { app().updateSettings({ language: keep }, { quiet: true }); }
    }, WEB],
  ];
}
