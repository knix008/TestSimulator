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
    return out;
  }

  const NEW = { word: 'newWord', sheet: 'newSheet', slide: 'newSlide', pdf: 'newPdf' };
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
    const out = await panels(`${language} ${kind}`);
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
    ...['ko', 'en'].flatMap((language) => ['word', 'sheet', 'slide', 'pdf'].map((kind) => [`layout › alignment: the ${kind} editor's panels, bars and tool bars line up (${language === 'ko' ? '한국어' : 'English'})`, async () => {
      keep ??= app().state.settings.language;
      try { report(await editor(language, kind)); } finally { app().updateSettings({ language: keep }, { quiet: true }); }
    }])),
    ...['ko', 'en'].flatMap((language) => ['guide', 'tutorial'].map((doc) => [`layout › alignment: the ${doc === 'guide' ? "user's guide" : 'tutorial'} window's title bar, tool bar and status bar line up (${language === 'ko' ? '한국어' : 'English'})`, async () => {
      keep ??= app().state.settings.language;
      const guideLanguage = app().state.settings.guideLanguage;
      try { report(await guideWindow(language, doc)); } finally { app().updateSettings({ language: keep, guideLanguage }, { quiet: true }); }
    }, WEB])),
    ['layout › alignment: start page, settings, about and print windows line up (한국어)', async () => {
      try { report(await windows('ko')); } finally { app().updateSettings({ language: keep }, { quiet: true }); }
    }, WEB],
    ['layout › alignment: start page, settings, about and print windows line up (English)', async () => {
      try { report(await windows('en')); } finally { app().updateSettings({ language: keep }, { quiet: true }); }
    }, WEB],
  ];
}
