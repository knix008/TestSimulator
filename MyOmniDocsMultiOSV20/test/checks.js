// The checks `cargo xtask test` runs inside the app: in a headless browser (gui) and inside the built
// desktop app (desktop). The runner sets globalThis.__myomnidocsFixtures ({ name: base64 }, the files of
// crates/docscore/tests/fixtures) and then calls run(i) for every check, one at a time, in order.
// Each check is "group › name" and an async function that throws with a one-line reason on failure.
// Modules of the app are loaded from the page's own origin (the desktop app has no test/ folder:
// the runner injects this file as a blob module there).

const mod = (path) => import(new URL(path, location.origin).href);
const app = () => globalThis.__myomnidocs;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function expect(cond, message) {
  if (!cond) throw new Error(typeof message === 'function' ? message() : message);
}

async function until(fn, ms = 5000, what = 'a condition') {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    const value = await fn();
    if (value) return value;
    await sleep(40);
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** Bytes of a fixture file. */
function fixture(name) {
  const b64 = globalThis.__myomnidocsFixtures?.[name];
  expect(b64, `fixture ${name} was not provided`);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/** A new empty document on screen, the caret at the start of its first paragraph. */
async function fresh() {
  const a = app();
  await a.newDocument();
  await until(() => !a.transitionRunning() && a.view() && !document.querySelector('#main-view').hidden, 5000, 'the editor');
  const v = a.view();
  v.body.focus();
  caretAt(v.body.firstElementChild, 0);
  return v;
}

/** Puts the caret in `el` at text offset `offset` (0: start; -1: end). */
function caretAt(el, offset = 0) {
  const range = document.createRange();
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  if (!node) { range.selectNodeContents(el); range.collapse(offset !== -1 ? true : false); } else {
    if (offset === -1) { let last = node; while ((node = walker.nextNode())) last = node; range.setStart(last, last.length); } else range.setStart(node, Math.min(offset, node.length));
    range.collapse(true);
  }
  getSelection().removeAllRanges();
  getSelection().addRange(range);
  app().api.rememberRange();
}

/** Selects the text `text` inside `root` (the first occurrence). */
function selectText(root, text) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const at = node.data.indexOf(text);
    if (at >= 0) {
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + text.length);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      app().api.rememberRange();
      return range;
    }
  }
  throw new Error(`"${text}" is not in the text`);
}

async function type(text) {
  document.execCommand('insertText', false, text);
  await sleep(20);
}

/** What a key press gives the editor first: a beforeinput event (execCommand sends none). When no
 *  one takes it, the browser's own edit is done, as a key press would. */
async function keyInput(target, inputType, data = null) {
  const event = new InputEvent('beforeinput', { inputType, data, bubbles: true, cancelable: true, composed: true });
  if (target.dispatchEvent(event)) document.execCommand(inputType === 'insertText' ? 'insertText' : 'delete', false, data);
  await sleep(20);
}

/** Runs a command and lets the page settle. */
async function cmd(id, ms = 60) {
  app().run(id);
  await sleep(ms);
}

const settle = async () => { app().flushTyping(); await sleep(80); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); };

/**
 * The document the checks before this one leave ("Chapter one", "Section one"), made anew when something
 * of it is missing, so that a check also runs on its own (--filter). `needs`: second (one more page, with
 * the text "Second page"), table, comment, notes (a footnote and an endnote), toc, header.
 */
async function bookWith(...needs) {
  const a = app();
  const has = (sel, text) => [...(a.view()?.body.querySelectorAll(sel) ?? [])].some((el) => el.textContent.includes(text));
  const here = {
    second: () => has('p, div', 'Second page') && a.view().pages >= 2,
    table: () => !!a.view().body.querySelector('table'),
    comment: () => !!a.view().body.querySelector('span[data-comment]'),
    notes: () => a.view().notes.querySelectorAll('.note').length === 2,
    toc: () => !!a.view().body.querySelector('.toc'),
    header: () => a.view().parts.header.includes('Running head'),
  };
  if (a.activeDoc() && !a.state.showStart && has('h1', 'Chapter one') && has('h2', 'Section one') && needs.every((n) => here[n]())) return;
  const v = await fresh();
  const table = needs.includes('table') ? '<table class="grid" data-borders="grid"><tbody><tr><td>a</td><td>b</td></tr></tbody></table>' : '';
  const second = needs.includes('second') ? '<hr class="page-break"><p>Second page</p>' : '';
  await setDoc(`<h1>Chapter one</h1><h2>Section one</h2><p>Some text.</p>${table}${second}`);
  if (needs.includes('comment')) {
    const review = await mod('/src/editor/review.js');
    selectText(v.body.querySelector('h1'), 'Chapter');
    a.edit('comment', (r) => review.addComment(r, 'Check this', 'Tester'));
  }
  if (needs.includes('notes')) {
    for (const [id, sel, text] of [['footnote', 'p', 'A footnote'], ['endnote', 'h1', 'An endnote']]) {
      caretAt(v.body.querySelector(sel), -1);
      await cmd(id);
      await type(text);
      await settle();
    }
  }
  if (needs.includes('toc')) { caretAt(v.body.firstElementChild, 0); await cmd('toc', 150); }
  if (needs.includes('header')) {
    v.editPart(0, 'header');
    v.editingPart.el.innerHTML = '<p>Running head</p>';
    v.syncPart();
    a.commit('header');
    v.finishPartEdit();
  }
  await settle();
  for (const n of needs) expect(here[n](), `the document for this check has no ${n}`);
}

// ─────────────────────────────────────────────────────────────────── the checks

const checks = [
  ['start page › boots with the cards, the templates and no document', async () => {
    await until(() => globalThis.__myomnidocsBooted, 15000, 'the app');
    expect(!document.querySelector('#start-page').hidden, 'the start page is hidden');
    await until(() => document.querySelectorAll('.template-tile').length >= 20, 8000, 'the templates');
    for (const card of ['actions', 'recent', 'templates']) expect(document.querySelector(`.start-card-${card}, [data-card="${card}"]`), `no ${card} card`);
  }],
  ['start page › the background speed goes from 0 to 100', async () => {
    const el = document.querySelector('#start-page [data-start-speed]');
    expect(el.min === '0' && el.max === '100', () => `${el.min}–${el.max}`);
    expect(Number(el.value) <= 100, () => el.value);
  }],
  ['start page › New turns the window in 3D to the editor', async () => {
    const a = app();
    a.updateSettings({ transition: 'flip', transitionMs: 500 }, { quiet: true });
    document.querySelector('[data-start="new"]').click();
    await until(() => a.transitionRunning(), 1500, 'the 3D change to start');
    expect(document.querySelector('#workspace').classList.contains('transition-flip'), 'the stage has no flip class');
    await until(() => !a.transitionRunning(), 3000, 'the 3D change to end');
    expect(document.querySelector('#start-page').hidden, 'the start page is still shown');
    expect(!document.querySelector('#main-view').hidden, 'the editor is hidden');
    expect(a.view()?.body, 'no document view');
  }],
  ['start page › asks whether to run the tutorial: on the start page only, not under test automation; Later keeps “show at startup”, Run opens it', async () => {
    const a = app();
    // Under test automation (navigator.webdriver) nothing was asked when the program started.
    expect(navigator.webdriver && !document.querySelector('[data-dialog="tutorialAsk"]'), 'the question came up under test automation');
    const box = () => document.querySelector('.dialog[data-dialog="tutorialAsk"]');
    const was = { ask: a.state.settings.askTutorial, tutorial: a.commands.tutorial };
    let ran = 0;
    a.commands.tutorial = { ...was.tutorial, run: () => { ran += 1; } };
    Object.defineProperty(navigator, 'webdriver', { get: () => false, configurable: true });
    try {
      a.updateSettings({ askTutorial: true }, { quiet: true });
      // A document on screen: no question (it is for the start page).
      await setDoc('<p>Open</p>');
      expect(await a.askTutorial({ atStart: true }) === null && !box(), 'asked while a document is open');
      const home = async () => { a.showStartPage(); await until(() => !document.querySelector('#start-page').hidden && !a.transitionRunning(), 4000, 'the start page'); };
      // Turned off in the settings: no question.
      a.updateSettings({ askTutorial: false }, { quiet: true });
      await home(); await sleep(700);
      expect(await a.askTutorial({ atStart: true }) === null && !box(), 'asked though it is turned off');
      // Started in an editor: the question comes when the start page is first shown.
      a.updateSettings({ askTutorial: true }, { quiet: true });
      await setDoc('<p>Open</p>'); await home();
      let answer;
      const d = await until(box, 3000, 'the question');
      expect(d.querySelectorAll('.tutorial-ask-parts li').length === 5 && d.querySelector('.tutorial-ask-text strong').textContent.trim(), 'not the five parts or no question');
      const show = d.querySelector('[data-tutorial-ask-show]');
      expect(show.checked, '“show at startup” is not on');
      const r = d.getBoundingClientRect();
      expect(r.width >= 560 && r.right <= innerWidth && r.bottom <= innerHeight && d.querySelector('.popup-body').scrollHeight <= d.querySelector('.popup-body').clientHeight + 1, () => `the box is ${r.width}×${r.height} or scrolls`);
      show.click();
      d.querySelector('[data-dialog-button="later"]').click();
      await until(() => !box() && a.state.settings.askTutorial === false, 3000, 'the answer');
      expect(await a.askTutorial({ atStart: true }) === null, 'asked twice in a session');
      expect(!ran, () => `Later: ask ${a.state.settings.askTutorial}, ran ${ran}`);
      a.updateSettings({ askTutorial: true }, { quiet: true });
      // Closed with ×: the switch counts too.
      answer = a.askTutorial();
      (await until(box, 3000, 'the question')).querySelector('[data-tutorial-ask-show]').click();
      box().querySelector('.dialog-close').click();
      expect((await answer)?.run === false && a.state.settings.askTutorial === false, '× lost the switch');
      // The Start tab of the settings has the same switch, and it follows.
      const { openSettings } = await mod('/src/ui/appdialogs.js');
      openSettings({ settings: () => a.state.settings, updateSettings: a.updateSettings }, 'start');
      const set = await until(() => document.querySelector('.dialog [data-setting="askTutorial"]'), 3000, 'the switch in Settings › Start');
      expect(!set.checked, 'the settings do not show it off');
      set.click();
      await until(() => a.state.settings.askTutorial === true, 2000, 'the setting on again');
      set.closest('.dialog').querySelector('.dialog-close').click();
      answer = a.askTutorial();
      (await until(box, 3000, 'the question again')).querySelector('[data-dialog-button="run"]').click();
      expect((await answer)?.run === true && a.state.settings.askTutorial === true, 'Run did not answer');
      await until(() => ran === 1, 2000, 'the tutorial');
    } finally {
      delete navigator.webdriver;
      a.commands.tutorial = was.tutorial;
      a.updateSettings({ askTutorial: was.ask }, { quiet: true });
      box()?.querySelector('[data-dialog-button="cancel"]')?.click();
    }
  }, { web: true }],
  ...['word', 'sheet', 'slide', 'pdf', 'diagram'].map((id) => [`tutorial › ${id}: every step has its words, its place and its command; "Do it for me" makes what the step asks for`, async () => {
    const a = app(); const bad = [];
    const { COURSES } = await mod('/src/tutorial/courses.js'); const { DICTIONARIES } = await mod('/src/i18n.js');
    const course = COURSES.find((c) => c.id === id); const tour = globalThis.__myomnidocs.tour();
    const own = a.activeDoc?.(); const before = a.state.docs.length;
    try {
      tour.chooser();
      expect(document.querySelectorAll('.tour-course').length === 5, 'the list does not have five lessons');
      document.querySelector(`.tour-course[data-value="${id}"]`).click();
      await until(() => tour.state()?.course === id, 9000, 'the practice document');
      expect(a.state.docs.length >= before && a.activeDoc() !== own, 'no practice document of its own');
      for (let i = 0; i < course.steps.length; i += 1) {
        const s = course.steps[i]; const key = `tour.${id}.${s.id}`;
        for (const [language, words] of Object.entries(DICTIONARIES)) for (const part of ['title', 'why', 'do']) if (!words[`${key}.${part}`]) bad.push(`${key}.${part} (${language})`);
        await until(() => tour.state()?.index === i, 2000, `step ${s.id}`); await settle();
        const card = document.querySelector('.tour-card');
        if (/\{\w+:|undefined|\*\*/.test(card.textContent)) bad.push(`${s.id}: ${card.textContent.match(/.{0,20}(\{\w+:|undefined|\*\*).{0,20}/)[0]}`);
        for (const m of Object.values(DICTIONARIES).flatMap((w) => [...`${w[`${key}.do`]}${w[`${key}.why`]}${w[`${key}.tip`] ?? ''}`.matchAll(/\{(cmd|key):([\w.]+)\}/g)])) { if (!a.commands[m[2]]) bad.push(`${s.id}: no command ${m[2]}`); else if (m[1] === 'key' && !a.commands[m[2]].key) bad.push(`${s.id}: ${m[2]} has no key`); }
        for (const p of card.querySelectorAll('.tour-path')) if (!p.textContent.includes('→')) bad.push(`${s.id}: "${p.textContent}" is not in the menus`);
        await sleep(400);
        if (document.querySelector('.tour-outline').hidden) bad.push(`${s.id}: nothing outlined`);
        const r = card.getBoundingClientRect(); if (r.left < 0 || r.top < 0 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1 || card.querySelector('.tour-foot').scrollWidth > card.clientWidth + 1) bad.push(`${s.id}: the card does not fit`);
        if (s.done && tour.state().done) bad.push(`${s.id}: done before it was`);
        const wrong = document.querySelector('#statusbar .status-notice.error'); if (wrong) bad.push(`${s.id}: ${wrong.textContent}`);
        for (const k of card.querySelectorAll('kbd')) if (k.getBoundingClientRect().width > 110) bad.push(`${s.id}: the key ${k.textContent} is too wide`);
        // (Merging asks the system for files: only looked at.)
        if (s.open && s.open !== 'pdf.merge') {
          card.querySelector('[data-tour="open"]').click(); await sleep(450);
          if (!(a.commands[s.open]?.enabled?.() ?? Boolean(a.commands[s.open]))) bad.push(`${s.id}: ${s.open} cannot be opened`);
          for (let n = 0; n < 4 && document.querySelector('.slideshow, .popup-menu, .dialog-overlay'); n += 1) {
            document.querySelector('.dialog-overlay .dialog-close')?.click();
            for (const to of [document.querySelector('.slideshow') ?? document, window]) to.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
            await sleep(150);
          }
          if (document.querySelector('.slideshow, .popup-menu, .dialog-overlay')) bad.push(`${s.id}: what it opened stays`);
          await a.activate?.(a.activeDoc());
        }
        if (s.act) {
          card.querySelector('[data-tour="act"]').click();
          await until(() => tour.state()?.done, 6000, 'x').catch(() => bad.push(`${s.id}: "Do it for me" did not do it`));
          await until(() => !document.querySelector('[data-tour="next"]')?.disabled && document.querySelector('.tour-card.is-done'), 3000, 'x').catch(() => bad.push(`${s.id}: not marked as done`));
          await sleep(60);
        }
        document.querySelector('[data-tour="next"], [data-tour="finish"]').click(); await sleep(60);
      }
      expect(document.querySelector(`.tour-course[data-value="${id}"] .tour-count .icon`), 'the finished lesson is not marked');
      document.querySelector('[data-tour="close"]').click();
      expect(!document.querySelector('#tutorial-layer'), 'the tutorial stays');
    } finally { tour.close(); localStorage.removeItem('myomnidocs.tour.done'); if (id === 'word') { const d = a.activeDoc(); if (d) d.savedSerial = d.serial ?? 0; } else await closeOffice(id); }
    expect(!bad.length, () => bad.join(' | '));
  }, { web: true }]),
  ['panels › the side panels start as narrow as they go, whatever width they had', async () => {
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;left:0;top:0;width:1500px;height:900px;opacity:0;z-index:-1';
    const { STORAGE_KEY, PANEL_LEAST } = await mod('/src/domain/settings.js'); const kept = localStorage.getItem(STORAGE_KEY);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...JSON.parse(kept ?? '{}'), leftWidth: 420, rightWidth: 460 }));
      frame.src = location.pathname + location.search; document.body.append(frame);
      const inner = await until(() => frame.contentWindow?.__myomnidocs, 15000, 'the app in a frame');
      expect(inner.state.settings.leftWidth === PANEL_LEAST && inner.state.settings.rightWidth === PANEL_LEAST, () => `${inner.state.settings.leftWidth} and ${inner.state.settings.rightWidth}`);
    } finally { frame.remove(); if (kept === null) localStorage.removeItem(STORAGE_KEY); else localStorage.setItem(STORAGE_KEY, kept); }
  }, { web: true }],
  ['panels › the fold button is on the line of the tab icons, as large as they are, and stays at that height folded', async () => {
    const a = app(); const bad = []; const old = { leftOpen: a.state.settings.leftOpen, rightOpen: a.state.settings.rightOpen, leftWidth: a.state.settings.leftWidth, rightWidth: a.state.settings.rightWidth };
    const middle = (x) => { const r = x.getBoundingClientRect(); return r.top + r.height / 2; };
    const look = async (kind) => {
      for (const side of ['left', 'right']) {
        a.updateSettings({ leftOpen: true, rightOpen: true, leftWidth: 300, rightWidth: 300 }, { quiet: true }); await settle();
        const fold = () => [...document.querySelectorAll(`#${side}-panel .panel-fold svg`)].find((x) => x.getBoundingClientRect().width);
        const f = fold(); const tab = f.closest('.side-title').querySelector('.panel-tab svg'); const y = middle(f);
        if (Math.abs(y - middle(tab)) > 0.5 || f.getBoundingClientRect().width !== tab.getBoundingClientRect().width) bad.push(`${kind} ${side}: ${y} beside ${middle(tab)}, ${f.getBoundingClientRect().width} px beside ${tab.getBoundingClientRect().width}`);
        a.updateSettings({ [`${side}Open`]: false }, { quiet: true }); await settle();
        if (Math.abs(middle(fold()) - y) > 0.5) bad.push(`${kind} ${side}: ${y}, folded ${middle(fold())}`);
      }
    };
    try {
      await setDoc('<p>Text</p>'); await look('word');
      for (const kind of ['sheet', 'slide']) { await a.newOffice(kind); await until(() => a.activeEditor(kind), 6000, kind); await settle(); await look(kind); }
    } finally { await closeOffice(); a.updateSettings(old, { quiet: true }); }
    expect(!bad.length, () => bad.join(' | '));
  }],
  ['dialogs › in a window of its own a dialog fills it from side to side, with no lines down its sides', async () => {
    const host = document.createElement('div'); host.className = 'dialog-overlay in-window';
    host.innerHTML = ['print', 'settings', 'about'].map((id) => `<section class="popup dialog ${id}-dialog" data-dialog="${id}"></section>`).join(''); document.body.append(host);
    try {
      for (const box of host.children) { const r = box.getBoundingClientRect(); const s = getComputedStyle(box); expect(r.left === 0 && Math.abs(r.width - innerWidth) < 1 && parseFloat(s.borderLeftWidth) === 0 && parseFloat(s.borderRightWidth) === 0, `${box.dataset.dialog}: ${r.left}..${r.right} of ${innerWidth}, ${s.borderLeftWidth}`); }
    } finally { host.remove(); }
  }],
  ['dialogs › the format windows show everything: no scroll bar, no control or name cut off', async () => {
    const a = app(); const bad = [];
    const look = async (id) => {
      a.run(id); const box = await until(() => document.querySelector('.dialog-overlay .dialog'), 4000, id); await settle();
      for (const x of [box, ...box.querySelectorAll('*')]) if (x.tagName !== 'TEXTAREA' && /auto|scroll/.test(getComputedStyle(x).overflowY) && x.clientHeight && x.scrollHeight > x.clientHeight + 1) bad.push(`${id}: ${x.className} scrolls, ${x.scrollHeight} in ${x.clientHeight}`);
      for (const row of box.querySelectorAll('.row')) {
        const label = row.querySelector('.row-label'); const control = row.querySelector('.row-control'); if (!label || !control) continue;
        const words = document.createRange(); words.selectNodeContents(label.querySelector('span'));
        if (words.getBoundingClientRect().right > label.getBoundingClientRect().right + 1) bad.push(`${id}: “${words}” is cut`);
        if ([...control.children].some((x) => x.getBoundingClientRect().right > control.getBoundingClientRect().right + 1)) bad.push(`${id}: a control of “${words}” is cut`);
      }
      box.querySelector('[data-dialog-button="cancel"]').click(); await until(() => !document.querySelector('.dialog-overlay'), 3000, `${id} closed`);
    };
    try {
      await setDoc('<p>Text</p>'); await look('letterShape'); await look('paraShape');
      await a.newOffice('sheet'); await until(() => a.activeEditor('sheet'), 6000, 'the sheet'); await settle(); await look('sh.formatCells');
    } finally { await closeOffice(); }
    expect(!bad.length, () => bad.join(' | '));
  }, { web: true }],
  ['menus › a menu chosen from stays closed: the pointer resting on a submenu before does not bring it back', async () => {
    const { showMenu } = await mod('/src/ui/menu.js'); let ran = 0;
    showMenu([{ label: 'More', items: [{ label: 'One', run: () => { ran += 1; } }] }, { label: 'Two', run: () => { ran += 1; } }], { x: 200, y: 200 }, {});
    const [more, two] = document.querySelectorAll('.popup-menu[data-depth="0"] .menu-item');
    more.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })); two.click();
    await sleep(300);
    expect(ran === 1 && !document.querySelector('.popup-menu'), `ran ${ran}, menus left ${document.querySelectorAll('.popup-menu').length}`);
  }, { web: true }],
  ['slide text › a press on a holder leaves the pointer free, so a double click reaches its text; a drag takes it', async () => {
    const a = app();
    try {
      await a.newOffice('slide'); const e = await until(() => a.activeEditor('slide'), 6000, 'the deck'); await settle();
      const el = e.slide.elements.find((x) => x.placeholder); const node = e.canvas.querySelector(`[data-id="${el.id}"]`);
      const r = node.getBoundingClientRect(); const at = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
      const taken = []; e.stage.setPointerCapture = (id) => taken.push(id);
      const fire = (type, target, more = {}) => target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId: 1, ...at, ...more }));
      fire('pointerdown', node); fire('pointerup', node);
      expect(!taken.length, 'a mere press took the pointer: the double click would go to the stage');
      fire('pointerdown', node); fire('pointermove', node, { clientX: at.clientX + 30 });
      expect(taken.length === 1, 'the drag did not take the pointer');
      fire('pointerup', node, { clientX: at.clientX + 30 });
      delete e.stage.setPointerCapture;
    } finally { await closeOffice(); }
  }],
  ['slide text › a new slide takes the decoration the deck came with, not a shape drawn by the user', async () => {
    const a = app();
    try {
      await a.newOffice('slide'); const e = await until(() => a.activeEditor('slide'), 6000, 'the deck'); await settle();
      const shape = (x) => ({ id: `s${x}`, type: 'shape', shape: 'rect', x, y: 20, w: 30, h: 40, fill: { type: 'solid', color: '#ff0000' } });
      await e.addSlide('titleContent');
      e.change('test', () => { e.slide.elements.push(shape(300)); });
      await e.addSlide('titleContent');
      expect(!e.slide.elements.some((x) => x.type === 'shape' && !x.placeholder), 'the drawn shape came along');
      const pres = structuredClone(e.pres); pres.slides.splice(2); pres.slides[1].elements = pres.slides[1].elements.filter((x) => x.placeholder).concat(shape(7));
      const { SlideEditor } = await mod('/src/slide/slideeditor.js'); const host = document.createElement('div'); document.body.append(host);
      try {
        const own = new SlideEditor(host, e.ctx, pres); const made = own.styleLikeDeck(structuredClone(e.slide), 2);
        expect(made.elements.some((x) => x.x === 7 && x.id !== 's7'), 'the decoration of the template is missing');
      } finally { host.remove(); }
    } finally { await closeOffice(); }
  }],
  ['slide text › what is kept by itself every minute leaves the typing alone, and has the typed text in it', async () => {
    const a = app(); const session = await mod('/src/suite/session.js');
    try {
      await a.newOffice('slide'); const e = await until(() => a.activeEditor('slide'), 6000, 'the deck'); await settle();
      const el = e.slide.elements.find((x) => x.placeholder); e.startEditing(el.id);
      const { box } = e.editing; document.execCommand('insertText', false, 'typing on'); await settle();
      const seen = []; const { core } = e.ctx; e.ctx.core = (m, v) => { if (m === 'slide.export') seen.push(JSON.stringify(v.pres)); return core(m, v); };
      try { await session.keepOffice(); } finally { e.ctx.core = core; }
      expect(e.editing?.box === box && box.isConnected, 'the typing was ended');
      expect(seen.length === 1 && seen[0].includes('typing on'), 'the typed text was not kept');
      document.execCommand('insertText', false, ' further'); e.layout(); expect(e.editing, 'a layout of the same size ended the typing');
      const steps = e.undoStack.length; e.finishEditing();
      expect(JSON.stringify(e.slide).includes('typing on further') && e.undoStack.length === steps + 1, 'the text or its undo step is missing');
    } finally { await closeOffice(); }
  }],
  ['sheet typing › what is kept by itself leaves a formula half typed', async () => {
    const a = app(); const session = await mod('/src/suite/session.js');
    try {
      await a.newOffice('sheet'); const e = await until(() => a.activeEditor('sheet'), 6000, 'the sheet'); await settle();
      await e.ctx.core; e.dirty = true; e.input.focus(); e.input.value = '=SUM(A1'; e.input.dispatchEvent(new InputEvent('input', { bubbles: true, data: '1' })); await settle();
      const { mode } = e; expect(mode !== 'ready', `not typing: ${mode}`);
      await session.keepOffice();
      expect(e.mode === mode && /=SUM\(A1/.test(e.input.value), `mode ${e.mode}, text ${e.input.value}`);
      e.cancelEdit?.();
    } finally { await closeOffice(); }
  }],
  ['pdf text › Korean names of bookmarks, properties and layers ask for no font; words drawn on a page do', async () => {
    const { foreignText } = await mod('/src/pdf/pdfeditor.js');
    const kept = foreignText([{ op: 'setOutline', items: [{ title: '첫 장', page: 0, children: [{ title: '둘째' }] }] }, { op: 'setMeta', title: '제목' }, { op: 'addLayer', title: '층' }]);
    expect(kept === '', `asks for ${kept}`);
    const drawn = foreignText([{ op: 'watermark', text: '대외비' }, { op: 'addAnnot', annot: { type: 'freeText', contents: '글' } }]);
    expect(['대', '외', '비', '글'].every((c) => drawn.includes(c)), `only ${drawn}`);
  }],
  ['menus › none has more than 18 rows in any editor: long ones in named submenus, nothing lost', async () => {
    const a = app(); const long = [];
    const { MOST, rows, foldMenu } = await mod('/src/ui/menufold.js');
    const names = (items) => items.flatMap((x) => (x === 'sep' || x.bar ? [] : x.items ? names(x.items) : [x.id ?? x.label]));
    const walk = (items, path) => {
      if (rows(items) > MOST) long.push(`${path} ${rows(items)}`);
      if (items[0] === 'sep' || items.at(-1) === 'sep' || items.some((x, i) => x === 'sep' && items[i + 1] === 'sep')) long.push(`${path}: a line too many`);
      for (const x of items) if (x !== 'sep' && x.items) { if (/menu\.set|chart\.family/.test(x.label) || !x.items.length) long.push(`${path}/${x.label}: no name or empty`); walk(x.items, `${path}/${x.label}`); }
    };
    const all = async (kind) => {
      for (const key of [...document.querySelectorAll('#menubar [data-menu]')].map((m) => m.dataset.menu)) {
        document.querySelector(`#menubar [data-menu="${key}"]`).click(); await settle();
        const p = await until(() => document.querySelector('.popup-menu[data-depth="0"]'), 2000, `${kind}: ${key}`);
        walk(p.items, `${kind}:${key}`);
        const r = p.getBoundingClientRect();
        if (r.bottom > innerHeight || p.scrollHeight > p.clientHeight + 2) long.push(`${kind}:${key} runs off the window`);
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await settle();
      }
    };
    try {
      await setDoc('<p>Text</p>'); await all('word');
      await a.newOffice('sheet'); await until(() => a.activeEditor('sheet'), 6000, 'the sheet'); await settle(); await all('sheet');
      await a.newOffice('slide'); await until(() => a.activeEditor('slide'), 6000, 'the deck'); await settle(); await all('slide');
      await a.openOfficeBytes('look.pdf', textPdf(['One', 'Two'])); await until(() => a.activeEditor('pdf'), 5000, 'the PDF'); await settle(); await all('pdf');
    } finally { await closeOffice(); }
    expect(!long.length, () => long.join(' | '));
    // A long plain list (300 fonts): parts in order, nothing lost, the part with the current one ticked.
    const fonts = Array.from({ length: 300 }, (_, i) => ({ label: `F${i}`, checked: i === 150 }));
    const folded = foldMenu(fonts);
    walk(folded, 'fonts');
    expect(!long.length && names(folded).join() === fonts.map((x) => x.label).join() && folded.filter((x) => x.checked).length === 1, () => `fonts: ${folded.map((x) => x.label)} ${long}`);
    const short = [{ label: 'a' }, 'sep', { label: 'b' }];
    expect(foldMenu(short).length === 3 && !foldMenu(short)[0].items, 'a short menu was changed');
  }, { web: true }],
  ['start page › Home turns back, every kind of change works', async () => {
    const a = app();
    const { TRANSITION_KINDS } = await mod('/src/ui/transition.js');
    for (const kind of TRANSITION_KINDS.filter((k) => k !== 'none')) {
      for (const ease of kind === 'spin' ? ['spring', 'linear'] : ['smooth']) {
        a.updateSettings({ transition: kind, transitionMs: 240, transitionEase: ease, transitionDepth: kind === 'zoom' ? 'near' : 'normal' }, { quiet: true });
        a.showStartPage();
        await until(() => !a.transitionRunning() && !document.querySelector('#start-page').hidden, 3000, `${kind}: the start page`);
        const shown = a.showEditor();
        await until(() => a.transitionRunning(), 1500, `${kind}: the change to start`);
        await shown;
        await until(() => !a.transitionRunning() && document.querySelector('#start-page').hidden, 3000, `${kind}: the editor`);
      }
    }
    a.updateSettings({ transition: 'none' }, { quiet: true });
    a.showStartPage();
    await until(() => !document.querySelector('#start-page').hidden, 3000, 'none: the start page');
    await a.showEditor();
    expect(document.querySelector('#start-page').hidden && !a.transitionRunning(), 'none: the editor did not show at once');
    a.updateSettings({ transition: 'flip', transitionMs: 500, transitionEase: 'smooth', transitionDepth: 'normal' }, { quiet: true });
  }],
  ['start page › the screen change card picks a kind and plays it in the preview', async () => {
    const a = app();
    const { previewRunning } = await mod('/src/ui/transition.js');
    a.showStartPage();
    await until(() => !a.transitionRunning() && document.querySelector('#start-page [data-card="transition"]'), 4000, 'the screen change card');
    const card = document.querySelector('#start-page [data-card="transition"]');
    expect(card.querySelectorAll('[data-start="transition"]').length === 15, 'not every kind is offered');
    card.querySelector('[data-start="transition"][data-value="carousel"]').click();
    await sleep(30);
    expect(a.state.settings.transition === 'carousel', () => `transition ${a.state.settings.transition}`);
    expect(card.querySelector('[data-value="carousel"]').classList.contains('active'), 'the chip is not marked');
    const box = card.querySelector('.transition-preview');
    expect(previewRunning(box), 'the preview does not play');
    card.querySelector('[data-start-transition-speed="400"]').click();
    await sleep(30);
    expect(a.state.settings.transitionMs === 400, () => `speed ${a.state.settings.transitionMs}`);
    expect(card.querySelector('[data-start-transition-speed="400"]').classList.contains('active'), 'the speed is not marked');
    expect(card.querySelector('[data-start-transition-ms]').value === '400', 'the time slider does not follow the speed');
    const ease = card.querySelector('[data-start-ease]');
    ease.value = 'spring';
    ease.dispatchEvent(new Event('change', { bubbles: true }));
    expect(a.state.settings.transitionEase === 'spring', 'the ease is not taken');
    a.updateSettings({ transition: 'cube' }, { quiet: true });
    expect(card.querySelector('[data-value="cube"]').classList.contains('active'), 'the card does not follow the settings');
    a.updateSettings({ startShowTransition: false }, { quiet: true });
    expect(!document.querySelector('#start-page [data-card="transition"]'), 'the card is still shown');
    a.updateSettings({ startShowTransition: true, transition: 'flip', transitionEase: 'smooth', transitionMs: 500 }, { quiet: true });
    await a.showEditor();
    await until(() => !a.transitionRunning() && document.querySelector('#start-page').hidden, 3000, 'the editor');
  }],

  // ── editing
  ['editing › typing, undo and redo', async () => {
    const v = await fresh();
    await type('Hello MyOmniDocs 안녕하세요');
    await settle();
    expect(v.body.textContent.includes('Hello MyOmniDocs 안녕하세요'), () => `text: ${v.body.textContent}`);
    app().undo();
    await sleep(50);
    expect(!v.body.textContent.includes('Hello'), 'undo kept the text');
    app().redo();
    await sleep(50);
    expect(v.body.textContent.includes('Hello MyOmniDocs'), 'redo lost the text');
  }],
  ['editing › bold, italic, underline and strike on a selection', async () => {
    const v = app().view();
    selectText(v.body, 'MyOmniDocs');
    for (const id of ['bold', 'italic', 'underline', 'strike']) await cmd(id);
    await settle();
    const html = v.body.innerHTML;
    expect(/<(b|strong)\b/.test(html), 'no bold');
    expect(/<(i|em)\b/.test(html), 'no italic');
    expect(/<u\b|text-decoration[^;]*underline/.test(html), 'no underline');
    expect(/<(s|strike|del)\b|line-through/.test(html), () => `no strike: ${html}`);
  }],
  ['editing › paragraph styles fill the outline', async () => {
    const a = app();
    const v = a.view();
    caretAt(v.body.firstElementChild, -1);
    await type(' ');
    document.execCommand('insertParagraph');
    await type('Chapter one');
    await cmd('styleH1');
    document.execCommand('insertParagraph');
    await type('Section one');
    await cmd('styleH2');
    await settle();
    expect(v.body.querySelector('h1')?.textContent === 'Chapter one', () => `h1: ${v.body.innerHTML}`);
    expect(v.body.querySelector('h2')?.textContent === 'Section one', 'no h2');
    a.updateSettings({ leftOpen: true, leftTab: 'outline' }, { quiet: true });
    a.api.renderLeftPanel();
    await until(() => document.querySelectorAll('#left-panel .nav-row').length >= 2, 2000, 'the outline rows');
  }],
  ['editing › lists: bullets, numbers and a checklist', async () => {
    const a = app();
    const v = a.view();
    caretAt(v.body.querySelector('h2'), -1);
    document.execCommand('insertParagraph');
    await cmd('styleNormal');
    await type('first item');
    await cmd('bullets');
    expect(v.body.querySelector('ul > li'), 'no bulleted list');
    await cmd('numbering');
    expect(v.body.querySelector('ol > li'), 'no numbered list');
    await cmd('checklist');
    expect(v.body.querySelector('ul.task-list > li > input[type="checkbox"]'), () => `no checklist: ${v.body.innerHTML.slice(-300)}`);
    await cmd('checklist');
    expect(!v.body.querySelector('ul.task-list'), 'the checklist did not go back to a paragraph');
  }],
  ['editing › alignment, line spacing, indents', async () => {
    const a = app();
    const fmt = await mod('/src/editor/format.js');
    const v = a.view();
    caretAt(v.body.querySelector('h1'), 2);
    await cmd('alignCenter');
    expect(v.body.querySelector('h1').style.textAlign === 'center', 'not centred');
    a.edit('lineSpacing', (r) => fmt.setLineSpacing(r, 1.5));
    expect(Math.abs(fmt.currentLineSpacing(v.body) - 1.5) < 0.01, () => `line spacing ${fmt.currentLineSpacing(v.body)}`);
    await cmd('indent');
    expect(parseFloat(v.body.querySelector('h1').style.marginLeft) > 0, 'no indent');
    await cmd('outdent');
    await cmd('alignLeft');
  }],
  ['editing › font size and colour from the format bar', async () => {
    const a = app();
    const fmt = await mod('/src/editor/format.js');
    const v = a.view();
    selectText(v.body, 'Section');
    a.edit('fontSize', (r) => fmt.setFontSize(r, 20));
    a.edit('color', () => fmt.setColor('#c00000'));
    await settle();
    const span = [...v.body.querySelectorAll('span, font')].find((s) => s.textContent.includes('Section'));
    expect(span, () => `no span: ${v.body.querySelector('h2').innerHTML}`);
    const cs = getComputedStyle(span);
    expect(Math.abs(parseFloat(cs.fontSize) - 20 * 96 / 72) < 1, () => `font size ${cs.fontSize}`);
    expect(cs.color === 'rgb(192, 0, 0)', () => `colour ${cs.color}`);
  }],
  ['editing › line spacing from the format bar, lines as tall as Word\'s', async () => {
    const a = app();
    const fmt = await mod('/src/editor/format.js');
    const v = a.view();
    const p = [...v.body.querySelectorAll('p')].find((el) => !el.style.lineHeight && el.textContent.trim());
    expect(p, 'no plain paragraph');
    caretAt(p, 1);
    await settle();
    const field = document.querySelector('#fb-line');
    expect(field && !field.disabled, 'no line spacing field in the format bar');
    // No spacing of its own: 1.15 of the DOCX layout's lines in the document's font (Malgun Gothic: 1.73 em).
    const cs = getComputedStyle(p);
    const unit = parseFloat(cs.getPropertyValue('--line'));
    const font = getComputedStyle(v.body).fontFamily.split(',')[0];
    expect(Math.abs(unit - fmt.wordLine(font)) < 0.001, () => `--line ${unit} for ${font}`);
    expect(Math.abs(parseFloat(cs.lineHeight) - parseFloat(cs.fontSize) * 1.15 * unit) < 0.6, () => `line ${cs.lineHeight}, font ${cs.fontSize}, unit ${unit}`);
    expect(field.value === '1.15', () => `the field shows ${field.value}`);
    // Typed in the field: that many lines, as the core keeps them.
    field.value = '1.8';
    field.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    caretAt(p, 1);
    expect(Math.abs(fmt.currentLineSpacing(v.body) - 1.8) < 0.001 && /^calc\(1\.8 \*/.test(p.style.lineHeight), () => `spacing ${fmt.currentLineSpacing(v.body)}, css ${p.style.lineHeight}`);
    expect(Math.abs(parseFloat(getComputedStyle(p).lineHeight) - parseFloat(cs.fontSize) * 1.8 * unit) < 0.6, () => `line ${getComputedStyle(p).lineHeight}`);
    // ↑ in the field: a tenth of a line more, shown in the field.
    field.focus();
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
    await settle();
    caretAt(p, 1);
    expect(Math.abs(fmt.currentLineSpacing(v.body) - 1.9) < 0.001 && field.value === '1.9', () => `spacing ${fmt.currentLineSpacing(v.body)}, field ${field.value}`);
    a.edit('lineSpacing', (r) => fmt.setLineSpacing(r, null));
  }],
  ['editing › a paragraph in another font has that font\'s lines', async () => {
    const a = app();
    const fmt = await mod('/src/editor/format.js');
    const v = a.view();
    const p = [...v.body.querySelectorAll('p')].find((el) => !el.style.lineHeight && el.textContent.trim().length > 3 && !el.querySelector('[style*="font-family"]'));
    expect(p, 'no plain paragraph');
    const range = document.createRange();
    range.selectNodeContents(p);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
    a.edit('font', () => fmt.setFont('Calibri'));
    await settle();
    a.view().layout();
    const cs = getComputedStyle(p);
    // All of it in Calibri: Calibri's line (1.22 em), not the document font's; Hangul in it falls
    // back to an East Asian font's (1.3 em), as in the DOCX layout.
    // Each run sets its own lines (--run-line), so a line is as tall as its tallest run.
    const unit = /[가-힣]/.test(p.textContent) ? 1.3 : 1.22;
    const tallest = Math.max(...[...p.querySelectorAll('[style*="--run-line"]')].map((el) => parseFloat(getComputedStyle(el).lineHeight)), parseFloat(cs.lineHeight));
    expect(Math.abs(tallest - parseFloat(cs.fontSize) * 1.15 * unit) < 0.6, () => `line ${tallest}, font ${cs.fontSize}, --line ${cs.getPropertyValue('--line')}`);
    expect(parseFloat(cs.lineHeight) <= tallest + 0.01, () => `the paragraph's own line ${cs.lineHeight} is taller than its runs' ${tallest}`);
    await cmd('undo');
  }],
  ['editing › each line as tall as its tallest font, and fonts the table lacks measured', async () => {
    const a = app();
    const fmt = await mod('/src/editor/format.js');
    const v = a.view();
    // A line in Arial and a line in Malgun Gothic in one paragraph: the DOCX layout sets each line to its own
    // font (1.15 em and 1.73 em), not both to the taller.
    const p = document.createElement('p');
    p.innerHTML = '<span style="font-family:Arial">Arial line</span><br><span style="font-family:\'Malgun Gothic\'">Malgun line</span>';
    const one = document.createElement('p');
    one.innerHTML = '<span style="font-family:Arial">Arial only</span>';
    v.body.append(one, p);
    v.layout();
    await settle();
    const size = parseFloat(getComputedStyle(p).fontSize);
    const want = size * 1.15 * (1.15 + 1.73);
    const height = p.getBoundingClientRect().height;
    expect(Math.abs(height - want) < 2, () => `two lines ${height.toFixed(1)} px, Word ${want.toFixed(1)} px (--text-line ${p.style.getPropertyValue('--text-line')})`);
    expect(Math.abs(one.getBoundingClientRect().height - size * 1.15 * 1.15) < 1, () => `Arial line ${one.getBoundingClientRect().height}`);
    one.remove();
    p.remove();
    v.layout();
    // A font the DOCX layout cannot find: Cambria's line, as the DOCX layout sets it.
    expect(fmt.wordLine('No Such Font Here') === fmt.MISSING_FONT_LINE, () => `missing font ${fmt.wordLine('No Such Font Here')}`);
    // A font on this computer that the table lacks: measured as the DOCX layout works it out.
    for (const font of ['Leelawadee UI', 'Nirmala UI', 'Javanese Text']) {
      const m = fmt.measuredFont(font.toLowerCase());
      if (m) expect(m.line > 0.9 && m.line < 2.6 && fmt.wordLine(font) === m.line, () => `${font}: ${JSON.stringify(m)}`);
    }
  }],
  ['editing › find and replace all', async () => {
    const a = app();
    const v = a.view();
    a.state.find.query = 'one';
    a.api.runFind(false);
    expect(a.state.find.matches.length === 2, () => `matches: ${a.state.find.matches.length}`);
    a.state.find.replace = 'ONE';
    a.api.replaceAll();
    await settle();
    expect(!/\bone\b/.test(v.body.textContent) && v.body.textContent.includes('Chapter ONE'), () => v.body.textContent);
    a.undo();
    await sleep(40);
    expect(v.body.textContent.includes('Chapter one'), 'undo of replace all');
  }],

  // ── inserting
  ['insert › a table: rows, columns, merge, sort, delete', async () => {
    await bookWith();
    const a = app();
    const tables = await mod('/src/editor/tables.js');
    const fmt = await mod('/src/editor/format.js');
    const v = a.view();
    caretAt(v.body.lastElementChild, -1);
    a.edit('table', (r) => fmt.insertBlockHtml(r, tables.tableHtml(3, 3)));
    const table = v.body.querySelector('table');
    expect(table && table.rows.length === 3 && table.rows[0].cells.length === 3, 'no 3×3 table');
    caretAt(table.rows[1].cells[0], 0);
    await type('b');
    caretAt(table.rows[2].cells[0], 0);
    await type('a');
    await cmd('rowBelow');
    expect(table.rows.length === 4, () => `rows ${table.rows.length}`);
    await cmd('colRight');
    expect(table.rows[0].cells.length === 4, 'no new column');
    // The new row (below the caret's) and the new column (right of it) are the ones deleted again.
    caretAt(table.rows[3].cells[1], 0);
    await cmd('deleteRow');
    expect(table.rows.length === 3, () => `rows after delete ${table.rows.length}`);
    caretAt(table.rows[1].cells[1], 0);
    await cmd('deleteCol');
    caretAt(table.rows[1].cells[0], 0);
    await cmd('sortAsc');
    expect(table.rows[1].cells[0].textContent.trim() === 'a', () => `sorted: ${table.rows[1].cells[0].textContent}`);
    caretAt(table.rows[0].cells[0], 0);
    await cmd('mergeRight');
    expect(table.rows[0].cells[0].colSpan === 2, 'merge');
    await cmd('splitCell');
    await sleep(100);
    // splitCell asks how many (a form); the dialog is closed with Escape if it opened.
    document.querySelector('.popup [data-dialog-button="cancel"]')?.click();
    await settle();
  }],
  ['insert › page break, two pages and page numbers in the footer', async () => {
    await bookWith();
    const a = app();
    const v = a.view();
    caretAt(v.body.lastElementChild, -1);
    if (v.body.lastElementChild.tagName === 'TABLE') { const p = document.createElement('p'); p.innerHTML = '<br>'; v.body.append(p); caretAt(p, 0); }
    await cmd('pageBreak');
    await type('Second page');
    await cmd('pageNumberTotal');
    await settle();
    await until(() => v.pages >= 2, 3000, 'two pages');
    await until(() => v.sheets.querySelectorAll('.sheet-footer').length === v.pages && v.sheets.querySelector('.sheet[data-page="1"] .sheet-footer')?.textContent.includes('2'), 3000, 'the page number on page 2');
  }],
  ['insert › footnote and endnote', async () => {
    await bookWith('second');
    const a = app();
    const v = a.view();
    selectText(v.body, 'Second page');
    getSelection().collapseToEnd();
    a.api.rememberRange();
    await cmd('footnote');
    await type('A footnote');
    await settle();
    expect(v.body.querySelector('sup.fn-ref'), 'no reference mark');
    expect(v.notes.textContent.includes('A footnote'), () => `notes: ${v.notes.innerHTML}`);
    caretAt(v.body.querySelector('h1'), -1);
    await cmd('endnote');
    await type('An endnote');
    await settle();
    expect(v.notes.querySelectorAll('.note').length === 2, 'two notes');
    expect(v.notes.querySelector('.note[data-endnote]'), 'no endnote');
  }],
  ['insert › table of contents with page numbers', async () => {
    await bookWith();
    const a = app();
    const v = a.view();
    caretAt(v.body.firstElementChild, 0);
    await cmd('toc', 150);
    const toc = v.body.querySelector('.toc');
    expect(toc, 'no table of contents');
    expect(toc.textContent.includes('Chapter one') && toc.textContent.includes('Section one'), () => `toc: ${toc.textContent}`);
    await cmd('updateToc', 150);
    expect(v.body.querySelector('.toc .toc-page')?.textContent.trim() === '1', () => `page: ${v.body.querySelector('.toc .toc-page')?.textContent}`);
  }],
  ['insert › fields, symbol, horizontal line, equation and shape', async () => {
    const a = app();
    // Run on its own (--filter): a document like the one the checks before it leave.
    if (!a.activeDoc() || a.state.showStart || !a.view()?.body.querySelector('h1') || !a.view()?.body.querySelector('h2')) await setDoc('<h1>Chapter One</h1><h2>Section</h2><p>Some text.</p>');
    const v = a.view();
    caretAt(v.body.querySelector('h2'), -1);
    for (const id of ['fieldDate', 'fieldPage', 'hrule']) await cmd(id);
    a.api.edit('symbol', () => document.execCommand('insertText', false, '©'));
    expect(v.body.querySelector('.field[data-field="date"]'), 'no date field');
    expect(v.body.querySelector('hr:not(.page-break)'), 'no line');
    caretAt(v.body.querySelector('h1'), -1);
    a.edit('equation', () => document.execCommand('insertHTML', false, '<span class="math" data-tex="x^2">x^2</span>&nbsp;'));
    a.edit('shape', () => document.execCommand('insertHTML', false, '<span class="shape" data-shape="star" data-w="40" data-h="40" data-fill="#ffc000" data-stroke="#404040" data-sw="1" style="display:inline-block;width:40pt;height:40pt;background:#ffc000;border:1pt solid #404040"></span>&nbsp;'));
    await settle();
    expect(v.body.querySelector('.math[data-tex]') && v.body.querySelector('.shape[data-shape="star"]'), 'no equation or shape');
  }],
  ['review › comments: add, reply, resolve, delete', async () => {
    const a = app();
    // Run on its own (--filter): a document like the one the checks before it leave.
    if (!a.activeDoc() || a.state.showStart || !a.view()?.body.querySelector('h1') || !a.view()?.body.querySelector('h2')) await setDoc('<h1>Chapter One</h1><h2>Section</h2><p>Some text.</p><p>Second page.</p>');
    const review = await mod('/src/editor/review.js');
    const v = a.view();
    selectText(v.body.querySelector('h1'), 'Chapter');
    a.edit('comment', (r) => review.addComment(r, 'Check this', 'Tester'));
    let list = review.commentsIn(v.body);
    expect(list.length === 1 && list[0].text === 'Check this', 'no comment');
    a.edit('comment', () => review.replyComment(v.body, list[0].id, 'Done', 'Reviewer'));
    a.edit('comment', () => review.resolveComment(v.body, list[0].id, true));
    list = review.commentsIn(v.body);
    expect(list[0].done && list[0].replies.length === 1, () => JSON.stringify(list[0]));
    a.updateSettings({ rightOpen: true, rightTab: 'review' }, { quiet: true });
    a.api.renderRightPanel();
    expect(document.querySelector('#right-panel .insp-comment'), 'the comment is not in the review panel');
  }],
  ['review › tracked changes: insert, delete, accept, reject', async () => {
    const a = app();
    // Run on its own (--filter): a document like the one the checks before it leave.
    if (!a.activeDoc() || a.state.showStart || !a.view()?.body.querySelector('h1') || !a.view()?.body.querySelector('h2')) await setDoc('<h1>Chapter One</h1><h2>Section</h2><p>Some text.</p><p>Second page.</p>');
    const v = a.view();
    a.updateSettings({ trackChanges: true, author: 'Tester' }, { quiet: true });
    caretAt(v.body.querySelector('h2'), -1);
    v.body.focus();
    await keyInput(v.body, 'insertText', ' added');
    await settle();
    const ins = v.body.querySelector('ins[data-author]');
    expect(ins && ins.textContent.includes('added'), () => `no ins: ${v.body.querySelector('h2').innerHTML}`);
    selectText(v.body, 'Second');
    await keyInput(v.body, 'deleteContentBackward');
    await settle();
    expect(v.body.querySelector('del[data-author]'), () => `no del around "Second"`);
    await cmd('acceptAll');
    expect(!v.body.querySelector('ins[data-author]') && !v.body.querySelector('del[data-author]'), 'accept all left marks');
    expect(!v.body.textContent.includes('Second page'), 'the deletion was not applied');
    a.updateSettings({ trackChanges: false }, { quiet: true });
  }],

  // ── page setup and view
  ['layout › landscape, paper, margins and the ruler', async () => {
    await bookWith();
    const a = app();
    const v = a.view();
    const doc = a.activeDoc();
    a.setOrientation(true);
    expect(doc.model.page.width > doc.model.page.height, 'not landscape');
    a.setOrientation(false);
    a.setPaper('letter');
    expect(Math.abs(doc.model.page.width - 215.9) < 0.1, () => `letter width ${doc.model.page.width}`);
    a.setMargins('narrow');
    expect(doc.model.page.marginLeft === 12.7, 'narrow margins');
    await settle();
    expect(Math.abs(parseFloat(v.flow.style.left) - 12.7 * 96 / 25.4) < 0.5, () => `flow left ${v.flow.style.left}`);
    expect(document.querySelectorAll('#ruler [data-ruler]').length >= 2, 'no ruler handles');
    a.undo(); a.undo(); await settle();
  }],
  ['layout › header text shows on every page and different first page', async () => {
    await bookWith('second');
    const a = app();
    const v = a.view();
    expect(v.pages >= 2, 'needs two pages');
    v.editPart(0, 'header');
    const part = v.editingPart.el;
    part.innerHTML = '<p>Running head</p>';
    v.syncPart();
    a.commit('header');
    v.finishPartEdit();
    await settle();
    const heads = [...v.sheets.querySelectorAll('.sheet-header')].map((h) => h.textContent);
    expect(heads.length === v.pages && heads.every((h) => h.includes('Running head')), () => `headers: ${JSON.stringify(heads)}`);
    a.changeModel('header', (m) => { m.differentFirst = true; });
    await settle();
    expect(!v.sheets.querySelector('.sheet[data-page="0"] .sheet-header').textContent.includes('Running head'), 'the first page kept the header');
    a.undo(); await settle();
  }],
  ['view › zoom, web view, focus mode and formatting marks', async () => {
    const a = app();
    a.setZoom(1.5);
    await settle();
    expect(a.view().stack.style.transform.includes('1.5'), 'zoom');
    await cmd('zoom100');
    await cmd('viewWeb', 120);
    expect(a.view().el.classList.contains('web-view'), 'web view');
    await cmd('viewPrint', 120);
    await cmd('focusMode', 120);
    expect(document.querySelector('#app').classList.contains('focus-mode'), 'focus mode');
    await cmd('focusMode', 120);
    await cmd('showMarks');
    expect(document.querySelector('#app').classList.contains('show-marks'), 'marks');
    await cmd('showMarks');
  }],
  ['panels › every navigator and inspector tab draws', async () => {
    const a = app();
    for (const tab of ['outline', 'pages', 'objects', 'find']) {
      a.updateSettings({ leftOpen: true, leftTab: tab }, { quiet: true });
      await sleep(30);
      expect(document.querySelector(`#left-panel [data-nav-tab="${tab}"].active`), `navigator ${tab}`);
    }
    expect(document.querySelector('#left-panel [data-find="query"]'), 'no find field');
    for (const tab of ['format', 'layout', 'document', 'review']) {
      a.updateSettings({ rightOpen: true, rightTab: tab }, { quiet: true });
      await sleep(30);
      expect(document.querySelector(`#right-panel [data-insp-tab="${tab}"].active`), `inspector ${tab}`);
      expect(document.querySelector('#right-panel .insp-section'), `inspector ${tab} is empty`);
    }
    a.updateSettings({ leftOpen: false, rightOpen: false }, { quiet: true });
    expect(document.querySelectorAll('.panel-rail-thin').length === 2, 'folded panels show no rails');
    a.updateSettings({ leftOpen: true, rightOpen: true, leftTab: 'outline', rightTab: 'format' }, { quiet: true });
  }],

  // ── files
  ['files › every export format reads back', async () => {
    await bookWith('notes');
    const a = app();
    const native = await mod('/src/platform/native.js');
    const model = await a.modelOf(a.activeDoc());
    for (const f of ['odocx', 'docx', 'dotx', 'odt', 'rtf', 'html', 'md', 'txt', 'epub']) {
      const bytes = await native.exportBytes(model, f);
      expect(bytes.length > 10, `${f}: empty`);
      const back = JSON.stringify(await native.core('import', { name: `t.${f}`, data: native.toBase64(bytes) }));
      expect(/Chapter[^]*one/.test(back), `${f}: the heading is lost`);
      if (!['txt'].includes(f)) expect(back.includes('A footnote'), `${f}: the footnote is lost`);
    }
  }],
  ['files › .odocx keeps comments, header, page setup and the table', async () => {
    await bookWith('table', 'comment', 'toc', 'header', 'notes');
    const a = app();
    const native = await mod('/src/platform/native.js');
    expect(a.view().body.querySelector('span[data-comment]'), 'no comment before saving');
    const model = await a.modelOf(a.activeDoc());
    expect(JSON.stringify(model.comments ?? []).includes('Check this'), () => `the model has no comment: ${JSON.stringify(model.comments)}`);
    const bytes = await native.exportBytes(model, 'odocx');
    const doc = await a.openFile({ file: new File([bytes], 'roundtrip.odocx'), path: 'roundtrip.odocx' });
    await settle();
    const v = a.view();
    expect(doc.name === 'roundtrip.odocx' && doc.format === 'odocx', 'not opened as .odocx');
    expect(v.body.querySelector('span[data-comment]'), 'the comment is lost');
    expect(v.body.querySelector('table'), 'the table is lost');
    expect(v.body.querySelector('.toc'), 'the table of contents is lost');
    expect(v.parts.header.includes('Running head'), 'the header is lost');
    expect(v.notes.querySelectorAll('.note').length === 2, 'the notes are lost');
  }],
  ['files › office documents of every kind open from bytes', async () => {
    const a = app();
    const { core } = await mod('/src/platform/native.js');
    // Word kinds open in the word processor; workbooks and decks in their own editors.
    const contentOf = async (doc) => doc.type === 'sheet' ? JSON.stringify(await core('sheet.snapshot', { id: doc.editor.id }))
      : doc.type === 'slide' ? JSON.stringify(doc.editor.pres) : a.view().body.textContent;
    const expectations = {
      'word.docx': ['Sample Title', 'word'], 'word.doc': ['Sample Title', 'word'], 'word.rtf': ['Sample Title', 'word'], 'word.odt': ['Sample Title', 'word'],
      'excel.xlsx': ['Region', 'sheet'], 'excel.xls': ['Region', 'sheet'], 'excel.ods': ['Region', 'sheet'],
      'powerpoint.pptx': ['Deck Title', 'slide'], 'powerpoint.ppt': ['Deck Title', 'slide'], 'powerpoint.odp': ['Deck Title', 'slide'],
    };
    for (const [name, [text, type]] of Object.entries(expectations)) {
      const doc = await a.openFile({ file: new File([fixture(name)], name), path: name });
      await settle();
      expect(doc && doc.name === name, `${name}: not opened`);
      expect((doc.type ?? 'word') === type, () => `${name}: opened as ${doc.type ?? 'word'}, not ${type}`);
      expect((await contentOf(doc)).includes(text), `${name}: "${text}" is missing`);
      if (type === 'word') expect(a.view().body.querySelector('table'), `${name}: no table`);
    }
    await closeOffice();
    // Text kinds made on the spot.
    for (const [name, content, test] of [['note.txt', 'line one\nline two', (v) => v.body.querySelectorAll('p').length >= 2], ['page.html', '<h2>Web</h2><p>text</p>', (v) => v.body.querySelector('h2')]]) {
      await a.openFile({ file: new File([content], name), path: name });
      await settle();
      expect(test(a.view()), `${name}: not read`);
    }
    const csv = await a.openFile({ file: new File(['a,b\n1,2'], 'data.csv'), path: 'data.csv' });
    await settle();
    expect(csv?.type === 'sheet' && (await contentOf(csv)).includes('"b"'), 'data.csv: not read as a workbook');
    await closeOffice();
  }],
  ['files › a Word table keeps its borders', async () => {
    const a = app();
    await a.openFile({ file: new File([fixture('word.docx')], 'borders.docx'), path: 'borders.docx' });
    await settle();
    const cell = a.view().body.querySelector('table td');
    expect(cell && getComputedStyle(cell).borderTopStyle !== 'none', () => `border: ${cell && getComputedStyle(cell).borderTopStyle}`);
  }],
  ['files › a template opens as a new document', async () => {
    const a = app();
    const before = a.state.docs.length;
    await a.newFromTemplate('report');
    await settle();
    expect(a.state.docs.length === before + 1, 'no new document');
    expect(a.view().body.querySelector('h1, .title'), 'the report template has no heading');
  }],

  // ── the window
  ['editing › AutoCorrect and AutoFormat as you type: symbols, dashes, quotes, lists, links, capitals', async () => {
    const a = app();
    const keep = { ...a.state.settings };
    a.updateSettings({ autoCorrect: true, autoLists: true, autoLinks: true, smartQuotes: true, capitalize: true }, { quiet: true });
    try {
      const type = async (text) => { for (const ch of text) document.execCommand('insertText', false, ch); await settle(); };
      let v = await setDoc('<p><br></p>');
      caretAt(v.body.querySelector('p'), 0);
      await type('(c) a->b well--known "quoted" it\'s 1/2 ');
      const text = v.body.querySelector('p').textContent;
      for (const want of ['©', 'a→b', 'well—known', '“quoted”', 'it’s', '½']) expect(text.includes(want), () => `"${want}" missing in: ${text}`);
      // A web address and a space: a link.
      await type('see www.example.com ok');
      const link = v.body.querySelector('p a');
      expect(link?.getAttribute('href') === 'https://www.example.com' && v.body.querySelector('p').textContent.replace(/ /g, ' ').endsWith('www.example.com ok'), () => `link: ${v.body.querySelector('p').innerHTML}`);
      // Sentence capitals.
      v = await setDoc('<p><br></p>');
      caretAt(v.body.querySelector('p'), 0);
      await type('first one. second ');
      expect(v.body.querySelector('p').textContent.startsWith('First one. Second'), () => `capitals: ${v.body.querySelector('p').textContent}`);
      // Lists from a marker at the start of a paragraph.
      for (const [marker, want] of [['1. ', 'ol'], ['* ', 'ul:not(.task-list)'], ['[ ] ', 'ul.task-list']]) {
        v = await setDoc('<p><br></p>');
        caretAt(v.body.querySelector('p'), 0);
        await type(marker + 'item');
        await until(() => v.body.querySelector(want), 2000, `a list from "${marker}"`);
        const li = v.body.querySelector(`${want} li`);
        expect(li?.textContent.trim() === 'Item' || li?.textContent.trim() === 'item', () => `list item: ${v.body.innerHTML}`);
      }
      // Off: nothing changes.
      a.updateSettings({ autoCorrect: false, autoLists: false, autoLinks: false, smartQuotes: false, capitalize: false }, { quiet: true });
      v = await setDoc('<p><br></p>');
      caretAt(v.body.querySelector('p'), 0);
      await type('1. (c) "x" ');
      expect(v.body.querySelector('p')?.textContent.includes('1. (c) "x"'), () => `changed while off: ${v.body.innerHTML}`);
    } finally {
      a.updateSettings({ autoCorrect: keep.autoCorrect, autoLists: keep.autoLists, autoLinks: keep.autoLinks, smartQuotes: keep.smartQuotes, capitalize: keep.capitalize }, { quiet: true });
    }
  }],
  ['layout › odd and even pages have their own header, kept in the document', async () => {
    const v = await setDoc('<p>Page one</p><p style="break-before:page">Page two</p><p style="break-before:page">Page three</p>');
    const a = app();
    a.changeModel('header', (m) => { m.differentOddEven = true; m.differentFirst = false; });
    v.parts.header = '<p>Odd side</p>';
    v.parts.evenHeader = '<p>Even side</p>';
    v.layout();
    a.commit('header');
    const headerOf = (i) => v.sheets.querySelector(`.sheet[data-page="${i}"] .sheet-header`);
    expect(v.pages >= 3, () => `pages: ${v.pages}`);
    expect(headerOf(0).textContent.includes('Odd side') && headerOf(1).textContent.includes('Even side') && headerOf(2).textContent.includes('Odd side'), () => `headers: ${[0, 1, 2].map((i) => headerOf(i)?.textContent).join(' | ')}`);
    expect(headerOf(1).dataset.part === 'evenHeader' && v.partFor(1, 'footer') === 'evenFooter', 'the even page does not edit its own header');
    const model = await a.modelOf(a.activeDoc());
    expect(model.differentOddEven && JSON.stringify(model.evenHeader).includes('Even side'), 'the document lost the even header');
    a.changeModel('header', (m) => { m.differentOddEven = false; });
    expect(headerOf(1).textContent.includes('Odd side'), 'the even header stayed after turning it off');
  }],
  ['layout › tab stops: the ruler adds, moves and removes them; decimal and center tabs line up', async () => {
    const a = app();
    const v = await setDoc('<p>Price<span class="tab" data-tab="1">\t</span>12.5</p><p>Left<span class="tab" data-tab="1">\t</span>Mid</p>');
    const PT = 96 / 72;
    const [p1, p2] = v.body.querySelectorAll('p');
    caretAt(p1, 0);
    a.api.rememberRange();
    a.api.renderRuler();
    const ruler = document.querySelector('#ruler');
    const down = (el, x, y) => el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y, pointerId: 1 }));
    // The kind button: left → center → right → decimal.
    for (let i = 0; i < 3; i += 1) down(ruler.querySelector('[data-ruler-tabkind]'), 0, 0);
    expect(ruler.querySelector('[data-ruler-tabkind]').classList.contains('decimal'), 'the kind button did not turn to decimal');
    // A click on the ruler at 100 pt from the left margin.
    const z = v.zoom;
    const page = v.pageSize();
    const stackLeft = v.stack.getBoundingClientRect().left + (page.x ?? 0) * z;
    const rect = ruler.getBoundingClientRect();
    down(ruler.querySelector('.ruler-marks'), stackLeft + (page.left + 100 * PT) * z, rect.top + rect.height / 2);
    await settle();
    expect(/^100(\.\d)?:decimal$/.test(p1.dataset.tabs ?? ''), () => `tabs after a click: ${p1.dataset.tabs}`);
    // Decimal: the point of 12.5 sits on the stop.
    const text = p1.querySelector('span[data-tab]').nextSibling;
    const r = document.createRange();
    r.setStart(text, 0); r.setEnd(text, text.data.indexOf('.'));
    const origin = v.flow.getBoundingClientRect().left;
    expect(Math.abs((r.getBoundingClientRect().right - origin) / z - 100 * PT) < 2, () => `decimal point at ${(r.getBoundingClientRect().right - origin) / z}, stop at ${100 * PT}`);
    // Drag the stop right, then off the ruler.
    caretAt(p1, 0); a.api.rememberRange(); a.api.renderRuler();
    let marker = ruler.querySelector('.ruler-tab');
    expect(marker, 'no tab marker on the ruler');
    let x = marker.getBoundingClientRect().left;
    down(marker, x, rect.top + 15);
    marker.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: x + 40 * z, clientY: rect.top + 15, pointerId: 1 }));
    marker.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: x + 40 * z, clientY: rect.top + 15, pointerId: 1 }));
    await settle();
    const moved = parseFloat(p1.dataset.tabs);
    expect(moved > 120 && moved < 135, () => `moved stop: ${p1.dataset.tabs}`);
    caretAt(p1, 0); a.api.rememberRange(); a.api.renderRuler();
    marker = ruler.querySelector('.ruler-tab');
    x = marker.getBoundingClientRect().left;
    down(marker, x, rect.top + 15);
    marker.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: x, clientY: rect.bottom + 60, pointerId: 1 }));
    marker.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: x, clientY: rect.bottom + 60, pointerId: 1 }));
    await settle();
    expect(!p1.hasAttribute('data-tabs'), () => `the stop was not removed: ${p1.dataset.tabs}`);
    // Without stops of its own a tab goes to the next 36 pt.
    const after = p1.querySelector('span[data-tab]').getBoundingClientRect().right;
    expect(Math.abs(((after - origin) / z) / (36 * PT) - Math.round((after - origin) / z / (36 * PT))) < 0.05, 'the default stop is not a multiple of 36 pt');
    // Center: the text after the tab is centred on the stop.
    caretAt(p2, 0);
    a.edit('tabs', () => { p2.setAttribute('data-tabs', '200:center'); });
    v.layout();
    const mid = p2.querySelector('span[data-tab]').nextSibling;
    const mr = document.createRange(); mr.selectNodeContents(mid);
    const box = mr.getBoundingClientRect();
    expect(Math.abs(((box.left + box.right) / 2 - origin) / z - 200 * PT) < 2, 'the centred text is not centred on its stop');
    for (let i = 0; i < 1; i += 1) down(ruler.querySelector('[data-ruler-tabkind]'), 0, 0);
  }],
  ['references › the citation style menu rewrites the citations and the bibliography', async () => {
    const v = await setDoc('<p>See <span class="field" data-field="cite:Smi20:12">x</span> and <span class="field" data-field="cite:Lee19">x</span>.</p><p>End</p>');
    Object.assign(app().activeDoc().model, { citationStyle: 'apa', sources: [
      { tag: 'Smi20', kind: 'book', author: 'Smith, John', title: 'Writing Well', year: '2020', publisher: 'Acme', city: 'Boston' },
      { tag: 'Lee19', kind: 'article', author: 'Lee, Min', title: 'On Words', year: '2019', journal: 'Language', volume: '12', issue: '3', pages: '45-67' },
    ] });
    caretAt(v.body.querySelectorAll('p')[1], -1);
    await exec('bibliography');
    await until(() => v.body.querySelectorAll('.bib').length === 2, 3000, 'two bibliography entries');
    document.querySelector('[data-menu="insert"]').click();
    (await menuItem(await tr('menu.set.refs'))).click();
    (await menuItem(await tr('submenu.references'))).click();
    const ieee = await menuItem(await tr('cite.style.ieee'));
    expect((await menuItem(await tr('cite.style.apa'))).getAttribute('aria-checked') === 'true', 'APA is not ticked');
    ieee.click();
    await until(() => app().activeDoc().model.citationStyle === 'ieee' && v.body.querySelector('.field').textContent === '[1, p. 12]', 3000, 'the IEEE citations');
    const texts = [...v.body.querySelectorAll('.field, .bib')].map((e) => e.textContent);
    expect(texts[1] === '[2]' && texts[2].startsWith('[1] J. Smith, Writing Well') && texts[3].startsWith('[2] M. Lee'), () => `texts: ${texts.join(' | ')}`);
    await exec('undo');
    await until(() => v.body.querySelector('.field').textContent.startsWith('(Smith'), 3000, 'the APA citations after undo');
    expect((app().activeDoc().model.citationStyle || 'apa') === 'apa', 'undo kept the IEEE style');
    // The menu is in the page only in the browser (a window of its own in the desktop app).
  }, { web: true }],
  ['window › no button of the tool bars is cut off, and the window has a least width', async () => {
    await settle();
    const cut = [...document.querySelectorAll('#menubar button, #toolbar button, #formatbar button, #formatbar input')].filter((b) => { const r = b.getBoundingClientRect(); return r.width && (r.right > innerWidth + 0.5 || r.left < -0.5); });
    expect(!cut.length, () => `cut off: ${cut.map((b) => b.dataset.command ?? b.id).join(', ')}`);
    expect(document.documentElement.scrollWidth <= innerWidth, () => `the page is ${document.documentElement.scrollWidth} px wide in ${innerWidth}`);
    // (In the browser the bars go on in a further row instead: checks-app.js looks at narrow windows.)
    const min = await until(() => app().state.minWidth, 3000, 'the least width');
    expect(min >= 640, () => `least width ${min}`);
  }],
  ['window › no native select shows, toolbar buttons have tooltips', async () => {
    const shown = [...document.querySelectorAll('select')].filter((s) => !s.classList.contains('native-hidden') && !s.hasAttribute('data-native') && s.offsetParent);
    expect(!shown.length, () => `native selects: ${shown.map((s) => s.id || s.dataset.insp || s.className).join(', ')}`);
    const bare = [...document.querySelectorAll('#toolbar button, #formatbar button')].filter((b) => b.offsetParent && !b.title);
    expect(!bare.length, () => `buttons without a tooltip: ${bare.map((b) => b.dataset.command).join(', ')}`);
  }],
  ['window › English and Korean redraw every word', async () => {
    const a = app();
    a.updateSettings({ language: 'en' }, { quiet: true });
    await sleep(60);
    expect(document.querySelector('#menubar').textContent.includes('Insert'), 'no English menu');
    const raw = document.body.innerText.match(/\b(cmd|insp|nav|status|settings|style)\.[a-zA-Z]+/);
    expect(!raw, () => `an untranslated key: ${raw[0]}`);
    a.updateSettings({ language: 'ko' }, { quiet: true });
    await sleep(60);
    expect(document.querySelector('#menubar').textContent.includes('삽입'), 'no Korean menu');
  }],
  ['left panel › every editor’s side panels are titled short (Tools, Properties) with the open tab’s icon, on one row; dragged as narrow as they go too, every tab whole', async () => {
    const a = app();
    const was = { leftWidth: a.state.settings.leftWidth, rightWidth: a.state.settings.rightWidth, language: a.state.settings.language, leftTab: a.state.settings.leftTab, leftOpen: a.state.settings.leftOpen, rightOpen: a.state.settings.rightOpen };
    const { t } = await mod('/src/i18n.js');
    const narrowest = [];
    /** A side panel's header (0: the panel is dragged as narrow as it goes first): the short name, the open tab's icon, every tab and the fold button whole inside the panel, on one row. */
    const look = (what, width) => {
      for (const side of ['left', 'right']) {
        if (width === 0) {
          const x = document.querySelector(`.splitter[data-split="${side}"]`).getBoundingClientRect().left;
          document.querySelector(`.splitter[data-split="${side}"]`).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: x, clientY: 300 }));
          dispatchEvent(new PointerEvent('pointermove', { clientX: side === 'left' ? x - 900 : x + 900, clientY: 300 }));
          dispatchEvent(new PointerEvent('pointerup', {}));
          narrowest.push(`${what} ${side} ${document.querySelector(`#${side}-panel`).offsetWidth}`);
        }
        const head = document.querySelector(`#${side}-panel .side-title`);
        expect(head, `${what} ${side}: no header`);
        const panel = document.querySelector(`#${side}-panel`).getBoundingClientRect();
        const seen = (el) => { const r = el?.getBoundingClientRect(); return r && r.width > 4 && r.height > 4 && r.left >= panel.left - 1 && r.right <= panel.right + 1; };
        const glyph = head.querySelector(':scope > .icon'); const name = head.querySelector(':scope > .panel-name');
        const short = t(side === 'left' ? 'panel.leftName' : 'panel.rightName');
        expect(seen(glyph) && seen(name) && name.scrollWidth <= name.clientWidth + 1, () => `${what} ${side}: the icon or the name is hidden or cut (“${name?.textContent}”)`);
        expect(name.textContent.trim() === short, () => `${what} ${side}: the title is “${name.textContent}”, not “${short}”`);
        const tabs = [...head.querySelectorAll('.panel-tab')];
        expect(tabs.length && tabs.every(seen) && seen(head.querySelector(':scope > .panel-fold')), () => `${what} ${side}: a tab or the fold button is hidden`);
        expect(tabs.every((x) => x.offsetWidth >= 24) && tabs.every((x, i) => !i || x.getBoundingClientRect().left >= tabs[i - 1].getBoundingClientRect().right - 1), () => `${what} ${side}: the tabs are squeezed (${tabs.map((x) => x.offsetWidth)})`);
        const active = head.querySelector('.panel-tab.active .icon');
        expect(!active || active.dataset.icon === glyph.dataset.icon, () => `${what} ${side}: the title shows “${glyph.dataset.icon}”, the open tab is “${active.dataset.icon}”`);
        const tops = [...head.querySelectorAll(':scope > .icon, :scope > .panel-name, .panel-tab, :scope > .panel-fold')].map((x) => Math.round(x.getBoundingClientRect().top + x.getBoundingClientRect().height / 2));
        expect(Math.max(...tops) - Math.min(...tops) <= 2, () => `${what} ${side} ${width}px: the header is not one row (${tops})`);
      }
    };
    try {
      for (const [width, language] of [[0, 'ko'], [0, 'en'], [240, was.language], [360, was.language]]) {
        a.updateSettings({ language, leftOpen: true, rightOpen: true, leftWidth: width, rightWidth: Math.max(width, 240), leftTab: 'outline' }, { quiet: true });
        await closeOffice();
        await setDoc('<h1>Title</h1><p>Text</p>');
        await settle();
        look(`document ${width}px`, width);
        await a.openOfficeBytes('look.pdf', textPdf(['One', 'Two']));
        await until(() => a.activeEditor('pdf'), 5000, 'the PDF');
        await settle();
        look(`PDF ${width}px`, width);
        await a.newOffice('sheet'); await until(() => a.activeEditor('sheet'), 6000, 'the sheet'); await settle();
        look(`spreadsheet ${width}px`, width);
        await a.newOffice('slide'); await until(() => a.activeEditor('slide'), 6000, 'the deck'); await settle();
        look(`presentation ${width}px`, width);
      }
      console.log(`narrowest panels: ${narrowest.join(', ')}`);
    } finally { a.updateSettings(was, { quiet: true }); await closeOffice(); }
  }],
  ['left panel › the Insert tab inserts symbols, emoji, icons, pictures and shapes, and its groups fold', async () => {
    const a = app();
    await fresh();
    const v = a.view();
    v.body.innerHTML = '<p>ab</p>';
    a.commit('edit');
    caretAt(v.body.querySelector('p'), 1);
    a.updateSettings({ leftOpen: true, leftTab: 'insert' }, { quiet: true });
    await settle();
    const panel = () => document.querySelector('#left-panel .insert-panel');
    expect(panel(), 'no Insert tab');
    const kind = async (id) => { panel().querySelector(`[data-insert-kind="${id}"]`).click(); await settle(); };
    // Tools: the Insert menu's commands, by group; a group folds and unfolds on its header.
    await kind('tools');
    expect(panel().querySelector('[data-insert-command="insertTable"]') && panel().querySelector('[data-insert-command="fieldDate"]'), 'no insert tools');
    const plain = [...panel().querySelectorAll('.insert-tool')];
    expect(plain.every((b) => !b.textContent.trim() && b.querySelector('svg') && b.title && b.getAttribute('aria-label')), 'a tool shows its name or has none');
    const grids = () => {
    // Every grid: six square buttons a row, the first row from edge to edge, one size in every group.
    const sizes = new Set();
    const short = [];
    for (const g of document.querySelectorAll('#left-panel :is(.insert-tools, .insert-shapes, .tool-shape-grid, .insert-grid)')) {
      const cells = [...g.children].filter((x) => x.getBoundingClientRect().width > 0);
      if (!cells.length) continue;
      const box = g.getBoundingClientRect(); const pad = parseFloat(getComputedStyle(g).paddingLeft) + parseFloat(getComputedStyle(g).paddingRight);
      const cols = getComputedStyle(g).gridTemplateColumns.split(' ').length;
      const row = cells.filter((x) => Math.abs(x.getBoundingClientRect().top - cells[0].getBoundingClientRect().top) < 1);
      const q = cells[0].getBoundingClientRect();
      expect(cols === 6 && row.length === Math.min(6, cells.length), () => `${g.className}: ${cols} columns, ${row.length} in the first row`);
      expect(cells.every((x) => { const r = x.getBoundingClientRect(); return Math.abs(r.width - r.height) < 1.5 && Math.abs(r.width - q.width) < 0.5; }), () => `${g.className}: buttons not square or not one size`);
      if (cells.length >= 6) expect(Math.abs(row[5].getBoundingClientRect().right - (box.right - parseFloat(getComputedStyle(g).paddingRight))) < 1.5 && Math.abs(row[0].getBoundingClientRect().left - (box.left + parseFloat(getComputedStyle(g).paddingLeft))) < 1.5, () => `${g.className}: the row does not reach its ends (${pad})`);
      sizes.add(Math.round(q.width)); if (cells.length % 6) short.push(`${g.closest('section')?.querySelector('button')?.textContent.trim() ?? g.className} ${cells.length}`);
    }
    expect(sizes.size === 1, () => `buttons of different sizes in the groups: ${[...sizes]}`);
    expect(!short.length, () => `rows not full (a group of six each): ${short.join(' | ')}`);
    };
    grids();
    for (const k of ['symbols', 'emoji', 'icons', 'clipart', 'shapes']) { await kind(k); grids(); }
    // The kinds' buttons all in the panel, none cut.
    const lp = document.querySelector('#left-panel').getBoundingClientRect();
    const kindsCut = [...panel().querySelectorAll('[data-insert-kind]')].filter((x) => { const r = x.getBoundingClientRect(); return r.width < 20 || r.right > lp.right + 1 || r.left < lp.left - 1; });
    expect(!kindsCut.length && panel().querySelectorAll('[data-insert-kind]').length === 6, () => `kinds cut: ${kindsCut.map((x) => x.dataset.insertKind)}`);
    await kind('tools');
    const head = () => panel().querySelector('[data-insert-group="tools.fields"]');
    if (head().getAttribute('aria-expanded') === 'false') { head().click(); await settle(); }
    head().click();
    await settle();
    expect(head().getAttribute('aria-expanded') === 'false' && !panel().querySelector('[data-insert-command="fieldDate"]'), 'the group did not fold');
    head().click();
    await settle();
    expect(panel().querySelector('[data-insert-command="fieldDate"]'), 'the group did not unfold');
    panel().querySelector('[data-insert-fold-all="1"]').click();
    await settle();
    expect(!panel().querySelector('.insert-section.open'), 'fold all left a group open');
    panel().querySelector('[data-insert-fold-all="0"]').click();
    await settle();
    expect(!panel().querySelector('.insert-section.folded'), 'unfold all left a group folded');
    // Symbols and emoji go in as text at the caret.
    await kind('symbols');
    panel().querySelector('[data-insert-char="©"]').click();
    await settle();
    expect(v.body.textContent === 'a©b', () => `after the symbol: ${v.body.textContent}`);
    await kind('emoji');
    panel().querySelector('[data-insert-char="😀"]').click();
    await settle();
    expect(v.body.textContent === 'a©😀b', () => `after the emoji: ${v.body.textContent}`);
    // A search filters the grid.
    const box = panel().querySelector('[data-insert-query]');
    box.value = 'zzzz-none';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(!panel().querySelector('[data-insert-char]') && panel().querySelector('.panel-empty'), 'the search did not filter');
    // Emoji are found by their words too (Korean and English).
    panel().querySelector('[data-insert-query]').value = '강아지';
    panel().querySelector('[data-insert-query]').dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(panel().querySelector('[data-insert-char="🐶"]'), 'the dog is not found by its word');
    panel().querySelector('[data-insert-query]').value = '';
    panel().querySelector('[data-insert-query]').dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    // Icons: a one-colour SVG picture in the chosen colour.
    await kind('icons');
    panel().querySelector('[data-insert-color="#c0392b"]').click();
    await settle();
    panel().querySelector('[data-insert-icon="table"]').click();
    await settle();
    const img = v.body.querySelector('img.inline-icon');
    expect(img && decodeURIComponent(img.src).includes('#c0392b') && !decodeURIComponent(img.src).includes('currentColor'), 'no coloured icon picture');
    // Pictures: a ready-made picture (a sign, a leaf …) in the chosen colour.
    await kind('clipart');
    panel().querySelector('[data-insert-color="#2e8b57"]').click();
    await settle();
    const clip = panel().querySelector('[data-insert-clipart]');
    expect(clip?.querySelector('svg') && panel().querySelectorAll('[data-insert-clipart]').length >= 120, () => `${panel().querySelectorAll('[data-insert-clipart]').length} pictures`);
    clip.click();
    await settle();
    const art = v.body.querySelector('img.clipart');
    const artSvg = art && decodeURIComponent(art.src);
    expect(art && artSvg.includes('#2e8b57') && !/currentFill|currentStroke|color-mix/.test(artSvg), () => `no coloured picture: ${artSvg?.slice(0, 200)}`);
    // Shapes.
    await kind('shapes');
    panel().querySelector('[data-insert-shape="star"]').click();
    await settle();
    expect(v.body.querySelector('.shape[data-shape="star"]'), 'no star shape');
    a.updateSettings({ leftTab: 'outline' }, { quiet: true });
  }],
  // ── objects: moved with the mouse, sized by the table's outer border, placed and captioned from the context menu
  ['objects › a shape dragged into the text goes where the drop caret shows', async () => {
    const v = await setDoc('<p>Alpha <span class="shape" data-shape="rect" data-w="40" data-h="20" style="display:inline-block;width:40pt;height:20pt;">S</span> beta.</p><p>Second line here.</p>');
    const shape = v.body.querySelector('.shape');
    const target = v.body.querySelectorAll('p')[1].firstChild;
    const spot = document.createRange();
    spot.setStart(target, 7); spot.setEnd(target, 8);
    const to = spot.getBoundingClientRect();
    const from = shape.getBoundingClientRect();
    const at = (type, el, x, y) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y, pointerId: 1 }));
    at('pointerdown', shape, from.left + from.width / 2, from.top + from.height / 2);
    at('pointermove', document.body, from.left + 30, from.top + 10);
    at('pointermove', document.body, to.left + 1, to.top + to.height / 2);
    const caret = document.querySelector('.drop-marker.caret');
    expect(caret && !caret.hidden, 'no drop caret while dragging');
    expect(Math.abs(parseFloat(caret.style.left) - to.left) < 12, () => `the caret is at x ${caret.style.left}, the spot at ${to.left}`);
    at('pointerup', document.body, to.left + 1, to.top + to.height / 2);
    await settle();
    expect(!document.querySelector('.drop-marker'), 'the drop caret stayed');
    const second = v.body.querySelectorAll('p')[1];
    expect(second.contains(shape), () => `the shape did not move: ${v.body.innerHTML.slice(0, 200)}`);
    expect(shape.previousSibling?.textContent === 'Second ' && shape.nextSibling?.textContent === 'line here.', () => `landed at: ${second.innerHTML}`);
    expect(app().activeDoc().history.canUndo?.() !== false, 'no undo step');
  }],
  ['objects › eight handles size a shape from every side and corner; the pointer shows which way', async () => {
    const a = app();
    const v = await setDoc('<p>Alpha beta gamma delta.</p><p>More text here.</p>');
    caretAt(v.body.querySelector('p'), -1);
    a.api.insertShape('star');
    await settle();
    const shape = v.body.querySelector('.shape[data-shape="star"]');
    expect(shape?.dataset.wrap === 'front' && v.object === shape, 'the new star is not in front of the text and selected');
    const handles = [...v.frame.querySelectorAll('.object-handle')];
    const cursors = Object.fromEntries(handles.map((h) => [h.dataset.handle, getComputedStyle(h).cursor]));
    const want = { nw: 'nwse-resize', n: 'ns-resize', ne: 'nesw-resize', e: 'ew-resize', se: 'nwse-resize', s: 'ns-resize', sw: 'nesw-resize', w: 'ew-resize' };
    expect(handles.length === 8 && Object.entries(want).every(([k, c]) => cursors[k] === c), () => `handles: ${JSON.stringify(cursors)}`);
    expect(getComputedStyle(shape).cursor === 'move', () => `the pointer over a shape: ${getComputedStyle(shape).cursor}`);
    const z = v.zoom;
    const PT = 4 / 3;
    const at = (type, el, x, y, extra = {}) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y, pointerId: 1, ...extra }));
    const drag = (name, dx, dy, extra) => {
      const h = v.frame.querySelector(`[data-handle="${name}"]`).getBoundingClientRect();
      const x = h.left + h.width / 2;
      const y = h.top + h.height / 2;
      at('pointerdown', v.frame.querySelector(`[data-handle="${name}"]`), x, y, extra);
      expect(document.documentElement.classList.contains('resizing-object'), 'no resize arrow while dragging a handle');
      at('pointermove', document.body, x + dx * PT * z, y + dy * PT * z, extra);
      at('pointerup', document.body, x + dx * PT * z, y + dy * PT * z, extra);
    };
    const size = () => [parseFloat(shape.dataset.w), parseFloat(shape.dataset.h), parseFloat(shape.dataset.x), parseFloat(shape.dataset.y)];
    const box = () => shape.getBoundingClientRect();
    // The top-left corner: wider and taller, the bottom-right corner stays where it was.
    let [w0, h0, x0, y0] = size();
    let r0 = box();
    drag('nw', -20, -10);
    await settle();
    let [w, h, x, y] = size();
    let r = box();
    expect(Math.abs(w - w0 - 20) < 0.6 && Math.abs(h - h0 - 10) < 0.6 && Math.abs(x - x0 + 20) < 0.6 && Math.abs(y - y0 + 10) < 0.6, () => `nw: ${[w0, h0, x0, y0]} → ${[w, h, x, y]}`);
    expect(Math.abs(r.right - r0.right) < 1.5 && Math.abs(r.bottom - r0.bottom) < 1.5, () => `the opposite corner moved: ${r0.right},${r0.bottom} → ${r.right},${r.bottom}`);
    // A side: only that side.
    [w0, h0, x0, y0] = size();
    r0 = box();
    drag('w', 15, 30);
    await settle();
    [w, h, x, y] = size();
    r = box();
    expect(Math.abs(w - w0 + 15) < 0.6 && h === h0 && Math.abs(x - x0 - 15) < 0.6 && y === y0 && Math.abs(r.right - r0.right) < 1.5, () => `w: ${[w0, h0, x0, y0]} → ${[w, h, x, y]}`);
    [w0, h0, x0, y0] = size();
    drag('s', 40, 12);
    await settle();
    [w, h, x, y] = size();
    expect(w === w0 && Math.abs(h - h0 - 12) < 0.6 && x === x0 && y === y0, () => `s: ${[w0, h0, x0, y0]} → ${[w, h, x, y]}`);
    // A shape's corner with Shift keeps its proportions.
    [w0, h0] = size();
    drag('se', 30, 2, { shiftKey: true });
    await settle();
    [w, h] = size();
    expect(Math.abs(w / h - w0 / h0) < 0.02 && w > w0, () => `se with Shift: ${w0}×${h0} → ${w}×${h}`);
    expect(!document.documentElement.classList.contains('resizing-object'), 'the resize arrow stayed');
    expect(v.frame.getBoundingClientRect().width - box().width < 2, 'the frame does not follow the shape');
    a.undo();
    await settle();
    expect(parseFloat(shape.dataset.w) === w0 || parseFloat(v.body.querySelector('.shape').dataset.w) === w0, 'undo did not take the size back');
  }],
  ['objects › a shape in front of the text goes anywhere with the mouse or the arrow keys; a text box by its border', async () => {
    const a = app();
    const v = await setDoc('<p>Alpha beta gamma delta.</p><p>More text here.</p>');
    caretAt(v.body.querySelector('p'), -1);
    a.api.insertShape('pentagon');
    await settle();
    const shape = v.body.querySelector('.shape[data-shape="pentagon"]');
    v.layout();
    expect(getComputedStyle(shape).backgroundImage.startsWith('url("data:image/svg+xml'), 'the pentagon is not drawn');
    const at = (type, el, x, y) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y, pointerId: 1 }));
    const PT = 4 / 3;
    const z = v.zoom;
    const x0 = parseFloat(shape.dataset.x);
    const y0 = parseFloat(shape.dataset.y);
    const r = shape.getBoundingClientRect();
    at('pointerdown', shape, r.left + r.width / 2, r.top + r.height / 2);
    expect(document.documentElement.classList.contains('dragging-object'), 'no move arrow while dragging');
    at('pointermove', document.body, r.left + r.width / 2 + 60 * PT * z, r.top + r.height / 2 + 45 * PT * z);
    at('pointerup', document.body, r.left + r.width / 2 + 60 * PT * z, r.top + r.height / 2 + 45 * PT * z);
    await settle();
    expect(Math.abs(parseFloat(shape.dataset.x) - x0 - 60) < 0.6 && Math.abs(parseFloat(shape.dataset.y) - y0 - 45) < 0.6, () => `moved to ${shape.dataset.x}, ${shape.dataset.y} from ${x0}, ${y0}`);
    // The arrow keys: 1 pt, with Shift 10 pt.
    const key = (k, shiftKey = false) => v.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey, bubbles: true, cancelable: true }));
    v.selectObject(shape);
    const x1 = parseFloat(shape.dataset.x);
    const y1 = parseFloat(shape.dataset.y);
    key('ArrowRight');
    key('ArrowDown', true);
    expect(Math.abs(parseFloat(shape.dataset.x) - x1 - 1) < 0.01 && Math.abs(parseFloat(shape.dataset.y) - y1 - 10) < 0.01, () => `arrow keys: ${shape.dataset.x}, ${shape.dataset.y} from ${x1}, ${y1}`);
    // A text box: typed in inside (an I-beam there), taken by its border.
    caretAt(v.body.querySelectorAll('p')[1], -1);
    await exec('textBox');
    const tb = v.body.querySelector('.shape[data-shape="textbox"]');
    expect(tb.dataset.wrap === 'front', 'the text box is not in front of the text');
    const t = tb.getBoundingClientRect();
    tb.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: t.left + t.width / 2, clientY: t.top + t.height / 2 }));
    expect(getComputedStyle(tb).cursor !== 'move', () => `inside a text box: ${getComputedStyle(tb).cursor}`);
    tb.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: t.left + 2, clientY: t.top + t.height / 2 }));
    expect(getComputedStyle(tb).cursor === 'move', () => `on a text box's border: ${getComputedStyle(tb).cursor}`);
    const bx = parseFloat(tb.dataset.x);
    at('pointerdown', tb, t.left + t.width / 2, t.top + t.height / 2);
    at('pointermove', document.body, t.left + t.width / 2 + 40, t.top + t.height / 2);
    at('pointerup', document.body, t.left + t.width / 2 + 40, t.top + t.height / 2);
    await settle();
    expect(parseFloat(tb.dataset.x) === bx, 'a drag inside the text box moved it');
    at('pointerdown', tb, t.left + 2, t.top + t.height / 2);
    at('pointermove', document.body, t.left + 42, t.top + t.height / 2);
    at('pointerup', document.body, t.left + 42, t.top + t.height / 2);
    await settle();
    expect(parseFloat(tb.dataset.x) > bx + 20, () => `the text box did not move by its border: ${tb.dataset.x} from ${bx}`);
  }],
  ['objects › a picture is sized from every handle: corners keep its proportions, sides stretch it', async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 40; canvas.height = 20;
    canvas.getContext('2d').fillRect(0, 0, 40, 20);
    const v = await setDoc(`<p>Before <img src="${canvas.toDataURL()}" alt="p" style="width:80pt;height:40pt"> after.</p>`);
    const img = v.body.querySelector('img');
    const at = (type, el, x, y, extra = {}) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y, pointerId: 1, ...extra }));
    const r0 = img.getBoundingClientRect();
    at('pointerdown', img, r0.left + 5, r0.top + 5);
    at('pointerup', document.body, r0.left + 5, r0.top + 5);
    await settle();
    expect(v.object === img && v.frame.querySelectorAll('.object-handle').length === 8, 'the picture has no eight handles');
    expect(getComputedStyle(img).cursor === 'move', () => `the pointer over a picture: ${getComputedStyle(img).cursor}`);
    const PT = 4 / 3;
    const z = v.zoom;
    const drag = (name, dx, dy, extra) => {
      const handle = v.frame.querySelector(`[data-handle="${name}"]`);
      const h = handle.getBoundingClientRect();
      at('pointerdown', handle, h.left + 4, h.top + 4, extra);
      at('pointermove', document.body, h.left + 4 + dx * PT * z, h.top + 4 + dy * PT * z, extra);
      at('pointerup', document.body, h.left + 4 + dx * PT * z, h.top + 4 + dy * PT * z, extra);
    };
    const size = () => [parseFloat(img.style.width), parseFloat(img.style.height)];
    drag('ne', 40, 0);
    await settle();
    let [w, h] = size();
    expect(Math.abs(w - 120) < 0.6 && Math.abs(h - 60) < 0.6, () => `ne corner: ${w}×${h} (want 120×60)`);
    drag('w', 20, 0);
    await settle();
    [w, h] = size();
    expect(Math.abs(w - 100) < 0.6 && Math.abs(h - 60) < 0.6, () => `w side: ${w}×${h} (want 100×60)`);
    drag('n', 0, -15);
    await settle();
    [w, h] = size();
    expect(Math.abs(w - 100) < 0.6 && Math.abs(h - 75) < 0.6, () => `n side: ${w}×${h} (want 100×75)`);
    drag('sw', -10, 30, { shiftKey: true });
    await settle();
    [w, h] = size();
    expect(Math.abs(w - 110) < 0.6 && Math.abs(h - 105) < 0.6, () => `sw corner with Shift (free): ${w}×${h} (want 110×105)`);
  }],
  ['objects › a table moves by its handle and takes its caption along', async () => {
    const a = app();
    const v = await setDoc('<p>One</p><table class="grid" data-borders="grid"><tr><td>a</td><td>b</td></tr></table><p class="caption">Table <span class="field" data-field="seq:Table" contenteditable="false">1</span>: T</p><p>Two</p><p>Three</p>');
    const table = v.body.querySelector('table');
    const cell = table.querySelector('td');
    const c = cell.getBoundingClientRect();
    cell.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: c.left + 5, clientY: c.top + 5, pointerId: 1 }));
    const handle = v.el.querySelector('.table-move-handle');
    expect(handle && !handle.hidden, 'no move handle over the table');
    expect(handle.title, 'the move handle has no tooltip');
    const h = handle.getBoundingClientRect();
    const three = [...v.body.querySelectorAll('p')].find((p) => p.textContent === 'Three').getBoundingClientRect();
    const at = (type, el, x, y) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y, pointerId: 1 }));
    at('pointerdown', handle, h.left + 4, h.top + 4);
    at('pointermove', document.body, h.left + 20, h.top + 20);
    at('pointermove', document.body, three.left + 10, three.bottom - 2);
    const line = document.querySelector('.drop-marker.line');
    expect(line && !line.hidden, 'no drop line while dragging the table');
    at('pointerup', document.body, three.left + 10, three.bottom - 2);
    await settle();
    const order = [...v.body.children].map((el) => (el.tagName === 'TABLE' ? 'table' : el.textContent));
    expect(order.join(' | ') === 'One | Two | Three | table | Table 1: T', () => `order after the move: ${order.join(' | ')}`);
    a.undo();
    await settle();
    expect(v.body.children[1].tagName === 'TABLE', 'undo did not bring the table back');
  }],
  ['objects › the table\'s outer border sizes every column and row in proportion', async () => {
    const v = await setDoc('<table class="grid" data-borders="grid" style="width:180pt;table-layout:fixed"><colgroup><col style="width:60pt"><col style="width:120pt"></colgroup><tr style="height:20pt"><td>a</td><td>b</td></tr><tr style="height:40pt"><td>c</td><td>d</td></tr></table><p>after</p>');
    const table = v.body.querySelector('table');
    const z = v.zoom;
    const PT = 4 / 3;
    const at = (type, el, x, y) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y, pointerId: 1 }));
    const widths = () => [...table.querySelectorAll('col')].map((col) => parseFloat(col.style.width));
    // The right edge: 90 pt wider, both columns ×1.5.
    let r = table.getBoundingClientRect();
    const lastCell = table.rows[0].cells[1];
    at('pointerdown', lastCell, r.right - 1, r.top + 8);
    at('pointermove', document.body, r.right - 1 + 90 * PT * z, r.top + 8);
    at('pointerup', document.body, r.right - 1 + 90 * PT * z, r.top + 8);
    await settle();
    const [w1, w2] = widths();
    expect(Math.abs(w1 - 90) < 2 && Math.abs(w2 - 180) < 3, () => `columns after the right edge: ${w1}, ${w2} (want 90, 180)`);
    // The bottom edge: 30 pt taller, both rows ×1.5.
    r = table.getBoundingClientRect();
    const h0 = [...table.rows].map((row) => row.getBoundingClientRect().height / z / PT);
    const bottomCell = table.rows[1].cells[0];
    at('pointerdown', bottomCell, r.left + 10, r.bottom - 1);
    at('pointermove', document.body, r.left + 10, r.bottom - 1 + 30 * PT * z);
    at('pointerup', document.body, r.left + 10, r.bottom - 1 + 30 * PT * z);
    await settle();
    const h1 = [...table.rows].map((row) => parseFloat(row.style.height));
    const k = (h0[0] + h0[1] + 30) / (h0[0] + h0[1]);
    expect(Math.abs(h1[0] - h0[0] * k) < 1.5 && Math.abs(h1[1] - h0[1] * k) < 1.5, () => `rows after the bottom edge: ${h1} (from ${h0.map((x) => x.toFixed(1))}, ×${k.toFixed(2)})`);
    expect(Math.abs(h1[1] / h1[0] - h0[1] / h0[0]) < 0.05, 'the rows did not keep their shares');
  }],
  ['objects › the context menu places pictures, shapes, equations and tables and adds their captions', async () => {
    const v = await setDoc('<p>Text <span class="shape" data-shape="rect" data-w="40" data-h="20" style="display:inline-block;width:40pt;height:20pt;">S</span> more.</p><p>Eq <span class="math" data-tex="x" contenteditable="false">x</span> end.</p><table class="grid" data-borders="grid"><tr><td>a</td><td>b</td></tr></table><p>last</p>');
    const menu = (el) => {
      const r = el.getBoundingClientRect();
      el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 3, clientY: r.top + 3, button: 2 }));
    };
    const wrapLabel = await tr('submenu.wrap');
    const captionLabel = await tr('cmd.caption');
    // A shape: text around it on the right.
    const shape = v.body.querySelector('.shape');
    menu(shape);
    await menuPick(await tr('wrap.square'));
    expect(shape.dataset.wrap === 'square' && shape.style.float === 'left', () => `shape placement: ${shape.dataset.wrap} ${shape.style.float}`);
    // Its caption goes under its paragraph.
    menu(shape);
    await menuPick(captionLabel);
    let box = await dialogBox();
    fill(box, { text: 'A box' });
    press(box, 'ok');
    await settle();
    const after = shape.closest('p').nextElementSibling;
    expect(after?.matches('p.caption') && after.textContent.includes('A box') && after.querySelector('[data-field^="seq:"]'), () => `no caption under the shape: ${after?.outerHTML}`);
    // An equation: on its own lines, centred; its caption says Equation.
    const math = v.body.querySelector('.math');
    menu(math);
    await menuPick(await tr('wrap.topBottom'));
    expect(math.dataset.wrap === 'topBottom' && math.style.display === 'block', () => `equation placement: ${math.dataset.wrap}`);
    menu(math);
    await menuPick(captionLabel);
    box = await dialogBox();
    expect(box.querySelector('[data-field="label"]').value === await tr('caption.equation'), 'the caption of an equation is not labelled Equation');
    press(box, 'cancel');
    await settle();
    // A table: the text around it, then on the right.
    const cell = v.body.querySelector('td');
    menu(cell);
    await menuPick(wrapLabel);
    await menuPick(await tr('wrap.square'));
    const table = v.body.querySelector('table');
    expect(table.dataset.wrap === 'square' && table.style.float === 'left', () => `table placement: ${table.dataset.wrap} ${table.style.float}`);
    menu(cell);
    await menuPick(wrapLabel);
    await menuPick(await tr('wrap.align.right'));
    expect(table.style.float === 'right', 'the table did not go right');
    menu(cell);
    await menuPick(captionLabel);
    box = await dialogBox();
    expect(box.querySelector('[data-field="label"]').value === await tr('caption.table'), 'the caption of a table is not labelled Table');
    fill(box, { text: 'Numbers' });
    press(box, 'ok');
    await settle();
    expect(table.nextElementSibling?.matches('p.caption') && table.nextElementSibling.textContent.includes('Numbers'), 'no caption under the table');
    // Insert is in the context menu too.
    menu(v.body.querySelector('p:last-child'));
    await menuPick(await tr('menu.insert'));
    await menuItem(await tr('cmd.shapes'));
    await menuItem(await tr('cmd.toc'));
    await menuItem(await tr('cmd.figureList'));
    app().api.closeMenu?.();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
  }, { web: true }],
  ['toc › contents and lists of figures fill in by themselves: entries, leader, page numbers', async () => {
    const a = app();
    a.updateSettings({ view: 'print', tocLeader: 'dots' }, { quiet: true });
    const label = await tr('caption.table');
    const v = await setDoc(`<p>start</p><h1>Alpha</h1><p>x</p><h2>Beta</h2><p class="caption">${label} <span class="field" data-field="seq:${label}" contenteditable="false">1</span>: Prices</p>`);
    caretAt(v.body.firstElementChild, 0);
    await exec('toc');
    const toc = v.body.querySelector('.toc[data-toc]:not([data-label])');
    expect(toc, 'no table of contents');
    const entry = [...toc.querySelectorAll('p.l1')].find((p) => p.textContent.includes('Alpha'));
    expect(entry, 'no entry for the heading');
    const page = entry.querySelector('.toc-page');
    expect(/^\d+$/.test(page?.textContent ?? ''), () => `no page number: "${page?.textContent}"`);
    const leader = getComputedStyle(page, '::before');
    expect(leader.borderBottomStyle === 'dotted' && parseFloat(leader.width) > 20, () => `the leader: ${leader.borderBottomStyle}, ${leader.width}`);
    // A new heading shows up without Update.
    a.edit('test', () => { v.body.insertAdjacentHTML('beforeend', '<h1>Gamma</h1>'); });
    await until(() => toc.textContent.includes('Gamma'), 3000, 'the new heading in the contents');
    // The leader setting.
    a.updateSettings({ tocLeader: 'dashes' }, { quiet: true });
    await settle();
    expect(toc.dataset.leader === 'dashes' && getComputedStyle(toc.querySelector('.toc-page'), '::before').borderBottomStyle === 'dashed', 'the dashes setting did not apply');
    a.updateSettings({ tocLeader: 'dots' }, { quiet: true });
    // A list of tables, made from the captions, titled for them.
    caretAt(v.body.lastElementChild, -1);
    const done = exec('figureList');
    const box = await dialogBox();
    box.querySelector('[data-field="label"]').value = label;
    press(box, 'ok');
    await done;
    const list = await until(() => v.body.querySelector(`.toc[data-label="${label}"]`), 2000, 'the list of tables');
    expect(list.querySelector('.toc-title').textContent === (await mod('/src/i18n.js')).t('figures.titleOf', { label }), () => `title: ${list.querySelector('.toc-title').textContent}`);
    expect(list.textContent.includes('Prices') && /\d$/.test(list.querySelector('p.l1').textContent), () => `list: ${list.textContent}`);
  }, { web: true }],
];

// ─────────────────────────────────────────────────────────────── every command, one check each
// Each command of the app (the menus, the toolbars and the keys all run these) is run on a small
// document and what it should do is checked. File pickers, the clipboard and the save picker are
// replaced by fakes that hand over files and catch the bytes written. A command that opens an
// in-page dialog or menu in the browser opens a window of its own in the desktop app: those checks
// run in the browser (the desktop category checks its windows separately).

const DESKTOP = Boolean(globalThis.window?.__TAURI_INTERNALS__);
const WEB = { web: true };
const BASE = '<h1>Heading one</h1><p>Alpha beta gamma delta.</p><p>Second paragraph here.</p>';

/** The active document (a new one when there is none) with `html` as its body, the caret at its start. */
async function setDoc(html = BASE) {
  const a = app();
  // (A spreadsheet, presentation or PDF in front: a new word-processing document.)
  if (!a.activeDoc() || a.state.showStart || !a.view()) await fresh();
  const v = a.view();
  v.body.focus();
  caretAt(v.body.firstElementChild ?? v.body, 0);
  a.edit('test', () => { v.body.innerHTML = html; });
  await settle();
  v.body.focus();
  caretAt(v.body.firstElementChild, 0);
  return v;
}

/** Runs a command as the menus do, but waits for it (and fails when it is disabled or throws). */
async function exec(id, anchor) {
  const command = app().commands[id];
  expect(command, `no command ${id}`);
  expect(!command.enabled || command.enabled(), `${id} is disabled`);
  await command.run(anchor);
  await settle();
}

const dialogBox = (id) => until(() => document.querySelector(`.dialog-overlay .popup${id ? `[data-dialog="${id}"]` : ''}`), 4000, `the ${id ?? ''} dialog`);
const press = (box, button) => box.querySelector(`[data-dialog-button="${button}"]`).click();
function fill(box, values) {
  for (const [key, value] of Object.entries(values)) {
    const el = box.querySelector(`[data-field="${key}"]`);
    expect(el, `no field ${key}`);
    if (el.type === 'checkbox') el.checked = Boolean(value); else el.value = String(value);
    if (el.type === 'color') el.dispatchEvent(new Event('input'));
  }
}
/** Answers a form the command opens: fills it and presses OK, then waits for the command. */
async function withForm(id, values, anchor) {
  const done = exec(id, anchor);
  const box = await dialogBox('form');
  fill(box, values);
  press(box, 'ok');
  await done;
}
const menuItem = (label) => until(() => [...document.querySelectorAll('.popup-menu .menu-item')].find((b) => b.querySelector('.menu-label')?.textContent.trim() === label), 3000, `the menu item "${label}"`);
async function menuPick(label) {
  const item = await until(() => [...document.querySelectorAll('.popup-menu .menu-item')].find((b) => b.querySelector('.menu-label')?.textContent.trim() === label), 3000, `the menu item "${label}"`);
  item.click();
  await settle();
}
const textOf = () => app().view().body.textContent;
const tr = async (key) => (await mod('/src/i18n.js')).t(key);

/** The save picker replaced: what is "saved" is kept here. */
function fakeSave() {
  const saved = [];
  globalThis.showSaveFilePicker = async (options) => {
    const file = { name: options.suggestedName, chunks: [] };
    saved.push(file);
    return { name: file.name, kind: 'file', createWritable: async () => ({ write: async (chunk) => { file.chunks.push(chunk); }, close: async () => {} }), getFile: async () => new File(file.chunks, file.name) };
  };
  const bytes = (file) => { const parts = file.chunks.map((c) => (c instanceof Uint8Array ? c : new Uint8Array(c))); const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
  return { saved, bytes, restore: () => { delete globalThis.showSaveFilePicker; } };
}
/** The next file chooser gets these files. */
function fakeOpen(files) {
  const original = HTMLInputElement.prototype.click;
  globalThis.showOpenFilePicker = undefined; // the browser's own window is not the one asked here
  HTMLInputElement.prototype.click = function click() {
    if (this.type !== 'file') return original.call(this);
    HTMLInputElement.prototype.click = original;
    delete globalThis.showOpenFilePicker;
    const transfer = new DataTransfer();
    for (const file of files) transfer.items.add(file);
    this.files = transfer.files;
    this.dispatchEvent(new Event('change'));
    return undefined;
  };
}
/** The clipboard holds `text` (and `html`) for the next read. */
function fakeClipboard(text, html = '', picture = '') {
  const c = navigator.clipboard;
  c.read = async () => [{ types: html ? ['text/html', 'text/plain'] : ['text/plain'], getType: async (type) => new Blob([type === 'text/html' ? html : text], { type }) }];
  c.readText = async () => text;
  // The app reads this before the OS clipboard (desktop), so a check never reads the user's.
  globalThis.__myomnidocsClipboard = { text, html, picture };
  return () => { delete c.read; delete c.readText; delete globalThis.__myomnidocsClipboard; };
}
/** Catches what the app writes to the clipboard: restore() → the items written ([{ type: text }]). */
function catchClipboardWrites() {
  const c = navigator.clipboard;
  const written = [];
  c.write = async (items) => {
    for (const item of items) {
      const entry = {};
      for (const type of item.types) entry[type] = type.startsWith('image/') ? (await item.getType(type)).size : await (await item.getType(type)).text();
      written.push(entry);
    }
  };
  return { written, restore: () => { delete c.write; } };
}
async function pngFile() {
  const canvas = document.createElement('canvas');
  canvas.width = 40; canvas.height = 30;
  const g = canvas.getContext('2d');
  g.fillStyle = '#2f5496'; g.fillRect(0, 0, 40, 30);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  return new File([blob], 'square.png', { type: 'image/png' });
}
async function reimport(name, bytes) {
  const native = await mod('/src/platform/native.js');
  return JSON.stringify(await native.core('import', { name, data: native.toBase64(bytes) }));
}
const markOn = (command) => document.queryCommandState(command);
const styleOf = (text, prop) => { const span = [...app().view().body.querySelectorAll('*')].reverse().find((el) => el.textContent === text || el.textContent.includes(text) && el.children.length === 0); return span ? getComputedStyle(span)[prop] : ''; };

async function exportCheck(id, ext) {
  await setDoc();
  const save = fakeSave();
  try {
    await exec(id);
    expect(save.saved.length === 1, () => `${save.saved.length} files written`);
    expect(save.saved[0].name.endsWith(`.${ext}`), () => `written as ${save.saved[0].name}`);
    const back = await reimport(save.saved[0].name, save.bytes(save.saved[0]));
    expect(back.includes('Alpha beta'), `the .${ext} file does not read back`);
  } finally { save.restore(); }
}

async function markCheck(id, command) {
  await setDoc();
  selectText(app().view().body, 'beta');
  await exec(id);
  selectText(app().view().body, 'beta');
  expect(markOn(command), `${command} is not on`);
  await exec(id);
  selectText(app().view().body, 'beta');
  expect(!markOn(command), `${command} did not toggle off`);
}

async function tableDoc() {
  const v = await setDoc('<p>Before</p>');
  const tables = await mod('/src/editor/tables.js');
  const fmt = await mod('/src/editor/format.js');
  caretAt(v.body.firstElementChild, -1);
  app().edit('table', (r) => fmt.insertBlockHtml(r, tables.tableHtml(3, 3, { header: false })));
  const table = v.body.querySelector('table');
  ['c', 'a', 'b'].forEach((text, i) => { table.rows[i].cells[0].textContent = text; });
  app().commit('test');
  caretAt(table.rows[1].cells[0], 0);
  return table;
}

async function viewToggle(id, key) {
  await setDoc();
  const a = app();
  const before = a.state.settings[key];
  await exec(id);
  expect(a.state.settings[key] === !before, `${key} did not change`);
  await exec(id);
  expect(a.state.settings[key] === before, `${key} did not change back`);
}

const fieldCheck = (field, id) => async () => {
  const v = await setDoc();
  caretAt(v.body.querySelector('p'), -1);
  await exec(id);
  const el = v.body.querySelector(`span.field[data-field="${field}"]`);
  expect(el && el.textContent.trim(), `no ${field} field`);
};

const commandChecks = [
  // ── file
  ['file', 'new', 'opens a new empty document in the editor', async () => {
    const a = app();
    const before = a.state.docs.length;
    await exec('new');
    await until(() => !a.transitionRunning() && document.querySelector('#start-page').hidden, 4000, 'the editor');
    expect(a.state.docs.length === before + 1, 'no new document');
  }],
  ['file', 'open', 'opens a chosen file in a tab of its own', async () => {
    await setDoc();
    fakeOpen([new File(['# Opened file\n\nSome text'], 'opened.md')]);
    await exec('open');
    const a = app();
    await until(() => a.activeDoc()?.name === 'opened.md', 4000, 'opened.md');
    const e = a.activeEditor('markdown');
    await until(() => e.page.querySelector('h1')?.textContent.includes('Opened file'), 3000, 'the file on the screen');
    await closeOffice();
  }, WEB],
  ['file', 'pasteNew', 'makes a new document of the clipboard', async () => {
    await setDoc();
    const restore = fakeClipboard('Clipboard words', '<p>Clipboard <b>words</b></p>');
    try {
      const before = app().state.docs.length;
      await exec('pasteNew');
      expect(app().state.docs.length === before + 1 && textOf().includes('Clipboard words'), () => `text: ${textOf()}`);
    } finally { restore(); }
  }],
  ['file', 'save', 'saves a new document as .odocx', async () => {
    await exec('new');
    await setDoc();
    const save = fakeSave();
    try {
      await exec('save');
      const doc = app().activeDoc();
      expect(save.saved[0]?.name.endsWith('.odocx'), 'not saved as .odocx');
      expect(doc.format === 'odocx' && doc.name === save.saved[0].name, () => `document ${doc.name} (${doc.format})`);
      expect((await reimport('x.odocx', save.bytes(save.saved[0]))).includes('Alpha beta'), 'the saved file does not read back');
    } finally { save.restore(); }
  }, WEB],
  ['file', 'saveAs', 'saves under a new name in the chosen default format', async () => {
    const a = app();
    await setDoc();
    a.updateSettings({ saveFormat: 'docx' }, { quiet: true });
    const save = fakeSave();
    try {
      await exec('saveAs');
      expect(save.saved[0]?.name.endsWith('.docx') && a.activeDoc().format === 'docx', () => `saved as ${save.saved[0]?.name}`);
      expect((await reimport('x.docx', save.bytes(save.saved[0]))).includes('Alpha beta'), 'the .docx does not read back');
    } finally { save.restore(); a.updateSettings({ saveFormat: 'odocx' }, { quiet: true }); }
  }, WEB],
  ['file', 'saveAll', 'saves every changed document', async () => {
    const a = app();
    const made = [];
    for (const n of [1, 2]) { await exec('new'); await setDoc(`<p>Document ${n}</p>`); made.push(a.activeDoc()); }
    const save = fakeSave();
    try {
      await exec('saveAll');
      expect(save.saved.length >= 2, () => `${save.saved.length} saved`);
      expect(made.every((d) => d.format), 'a new document is still unsaved');
    } finally { save.restore(); }
  }, WEB],
  ...[['exportDocx', 'docx'], ['exportOdt', 'odt'], ['exportRtf', 'rtf'], ['exportHtml', 'html'], ['exportMd', 'md'], ['exportTxt', 'txt'], ['exportEpub', 'epub'], ['exportDotx', 'dotx'], ['exportHwpx', 'hwpx'], ['exportHwp', 'hwp']]
    .map(([id, ext]) => ['file', id, `writes a .${ext} copy that reads back`, () => exportCheck(id, ext), WEB]),
  ['file', 'exportPdf', 'opens the print window with the document in its preview', async () => {
    await setDoc();
    const done = exec('exportPdf');
    const box = await dialogBox('print');
    await until(() => box.textContent.includes('Alpha beta') || [...box.querySelectorAll('iframe')].some((f) => f.contentDocument?.body?.textContent.includes('Alpha beta')), 4000, 'the preview');
    press(box, 'cancel');
    await done;
  }, WEB],
  ['file', 'print', 'opens the print window (printer, pages, preview)', async () => {
    app().updateSettings({ view: 'print' }, { quiet: true });
    await setDoc();
    await exec('toc');
    const done = exec('print');
    const box = await dialogBox('print');
    expect(box.querySelector('.print-setup'), 'no print settings');
    // The preview shows the document's pages: styled as the document, filling the printable area, never scrolling.
    const page = await until(() => [...box.querySelectorAll('iframe.pw-page')].find((f) => f.contentDocument?.body?.textContent.includes('Alpha beta')), 4000, 'a preview page');
    const pd = page.contentDocument;
    const cs = pd.defaultView.getComputedStyle(pd.body);
    expect(cs.maxWidth === 'none' && parseFloat(cs.marginLeft) === 0 && parseFloat(cs.paddingLeft) === 0, () => `the page body keeps a reading column (max-width ${cs.maxWidth}, margin ${cs.marginLeft}, padding ${cs.paddingLeft})`);
    for (const el of [pd.documentElement, pd.body]) {
      const o = pd.defaultView.getComputedStyle(el);
      expect(o.overflowX === 'hidden' && o.overflowY === 'hidden', () => `the preview page can scroll (${el.tagName} overflow ${o.overflowX}/${o.overflowY})`);
    }
    expect(pd.querySelector('style')?.textContent.includes('h1'), 'the document styles are missing from the print');
    // The table of contents prints as the editor shows it: entries, leader, page numbers.
    const tocPage = pd.querySelector('.toc .toc-page');
    expect(/^\d+$/.test(tocPage?.textContent ?? ''), () => `the printed contents have no page number: ${pd.querySelector('.toc')?.outerHTML.slice(0, 200)}`);
    expect(pd.defaultView.getComputedStyle(tocPage, '::before').borderBottomStyle === 'dotted', 'the printed contents have no leader');
    // The finer page setup: a gutter with mirrored margins, a custom header, nothing on the first page.
    const setField = (key, value) => {
      const el = box.querySelector(`[data-print="${key}"], [data-print-num="${key}"], [data-print-text="${key}"]`);
      expect(el, `no print option ${key}`);
      if (el.type === 'checkbox') el.checked = value; else el.value = String(value);
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    setField('gutter', 10);
    setField('mirror', true);
    setField('header', 'custom');
    setField('headerCustom', 'My header');
    setField('differentFirst', true);
    // A printer of this machine (not the system dialog): copies, collate, pages per sheet.
    if (box.querySelector('[data-print-num="copies"]')) expect(box.querySelector('[data-print="pagesPerSheet"]'), 'no pages-per-sheet choice');
    const style = await until(() => { const f = box.querySelector('iframe.pw-page'); return f?.srcdoc.includes('@page :left') && f.srcdoc; }, 4000, 'the mirrored page rule');
    expect(style.includes('@page :first') && style.includes('"My header"'), 'no first-page or custom header rule');
    const opts = (await mod('/src/ui/printwindow.js')).loadPrintOptions();
    const pm = (await mod('/src/ui/printwindow.js')).pageMargins;
    const [, r1, , l1] = pm({ ...opts, kind: 'document' }, 1);
    const [, r2, , l2] = pm({ ...opts, kind: 'document' }, 2);
    const [, mr, , ml] = (await mod('/src/ui/printwindow.js')).marginsOf(opts);
    expect(l1 === ml + 10 && r1 === mr && l2 === mr && r2 === ml + 10, () => `margins: page 1 ${l1}/${r1}, page 2 ${l2}/${r2} (paper ${ml}/${mr} + gutter 10)`);
    for (const [key, value] of [['gutter', 0], ['mirror', false], ['header', 'none'], ['differentFirst', false]]) setField(key, value);
    press(box, 'cancel');
    await done;
  }, WEB],
  ['file', 'docProps', 'shows the document properties in the inspector', async () => {
    await setDoc();
    await exec('docProps');
    const s = app().state.settings;
    expect(s.rightOpen && s.rightTab === 'document', 'the document tab is not open');
    expect(document.querySelector('#right-panel')?.offsetParent, 'the inspector is hidden');
  }],
  ['file', 'closeTab', 'closes the current document', async () => {
    const a = app();
    await exec('new');
    const before = a.state.docs.length;
    await exec('closeTab');
    expect(a.state.docs.length === before - 1, 'the document is still open');
  }],
  ['file', 'home', 'turns to the start page and back to the editor', async () => {
    const a = app();
    await setDoc();
    a.updateSettings({ transitionMs: 200 }, { quiet: true });
    await exec('home');
    await until(() => !a.transitionRunning() && !document.querySelector('#start-page').hidden, 3000, 'the start page');
    await exec('home');
    await until(() => !a.transitionRunning() && document.querySelector('#start-page').hidden, 3000, 'the editor');
    a.updateSettings({ transitionMs: 500 }, { quiet: true });
  }],
  ['file', 'exit', 'asks about unsaved changes before quitting (cancel keeps the app)', async () => {
    const a = app();
    await exec('new');
    await setDoc('<p>Unsaved</p>');
    const done = exec('exit');
    const box = await dialogBox('confirm');
    press(box, 'cancel');
    await done;
    expect(a.state.docs.length > 0 && a.activeDoc(), 'the documents are gone');
  }, WEB],
  ['file', 'closeAll', 'closes every document (unsaved ones ask) and shows the start page', async () => {
    const a = app();
    await exec('new');
    await setDoc('<p>Unsaved</p>');
    let finished = false;
    const done = exec('closeAll').finally(() => { finished = true; });
    while (!finished) {
      const box = document.querySelector('.dialog-overlay .popup[data-dialog="confirm"]');
      if (box) press(box, 'no');
      await sleep(40);
    }
    await done;
    await until(() => !a.transitionRunning(), 3000, 'the change');
    expect(a.state.docs.length === 0, () => `${a.state.docs.length} still open`);
    expect(!document.querySelector('#start-page').hidden, 'no start page');
  }, WEB],

  // ── edit
  ['edit', 'undo', 'takes back the last change', async () => {
    const v = await setDoc('<p>Start</p>');
    caretAt(v.body.firstElementChild, -1);
    await type(' typed');
    await settle();
    await exec('undo');
    expect(!textOf().includes('typed'), 'the typing is still there');
  }],
  ['edit', 'redo', 'puts back what undo took', async () => {
    const v = await setDoc('<p>Start</p>');
    caretAt(v.body.firstElementChild, -1);
    await type(' typed');
    await settle();
    await exec('undo');
    await exec('redo');
    expect(textOf().includes('typed'), 'redo did not restore the typing');
  }],
  ['edit', 'cut', 'removes the selection to the clipboard', async () => {
    const v = await setDoc();
    let cut = '';
    const on = () => { cut = getSelection().toString(); };
    document.addEventListener('cut', on, { once: true });
    selectText(v.body, 'gamma ');
    await exec('cut');
    document.removeEventListener('cut', on);
    expect(cut === 'gamma ' && !textOf().includes('gamma'), () => `cut "${cut}", text: ${textOf()}`);
  }],
  ['edit', 'copy', 'copies the selection to the clipboard', async () => {
    const v = await setDoc();
    let copied = '';
    const on = (e) => { copied = getSelection().toString(); };
    document.addEventListener('copy', on, { once: true });
    selectText(v.body, 'delta');
    await exec('copy');
    document.removeEventListener('copy', on);
    expect(copied === 'delta' && textOf().includes('delta'), () => `copied "${copied}"`);
  }],
  ['edit', 'paste', 'inserts the clipboard (formatted)', async () => {
    const v = await setDoc();
    caretAt(v.body.querySelector('p'), -1);
    const restore = fakeClipboard('Pasted words', '<p>Pasted <b>words</b></p>');
    try { await exec('paste'); } finally { restore(); }
    expect(textOf().includes('Pasted') && v.body.querySelector('b, strong'), () => `text: ${textOf()}`);
  }],
  ['edit', 'pasteText', 'inserts the clipboard as plain text', async () => {
    const v = await setDoc();
    caretAt(v.body.querySelector('p'), -1);
    const restore = fakeClipboard('Plain words', '<p><b>Plain words</b></p>');
    try { await exec('pasteText'); } finally { restore(); }
    expect(textOf().includes('Plain words') && !v.body.querySelector('b, strong'), () => `body: ${v.body.innerHTML}`);
  }],
  ['edit', 'copy', 'copies and cuts a selected picture or equation (HTML, text and a PNG), and pastes it back', async () => {
    const v = await setDoc();
    caretAt(v.body.querySelector('p'), -1);
    await app().api.insertPictureFile({ file: await pngFile(), path: 'square.png' });
    const img = await until(() => v.body.querySelector('img'), 3000, 'the picture');
    const clip = catchClipboardWrites();
    try {
      v.selectObject(img);
      await until(() => app().state.object === img, 1000, 'the picture selected');
      await exec('copy');
      await until(() => clip.written.length, 3000, 'the clipboard write');
      const item = clip.written[0];
      expect(item['image/png'] > 0 && item['text/html']?.includes('<img') && !item['text/html'].includes('object-selected'), () => `written: ${JSON.stringify(Object.keys(item))}`);
      // Cut takes it out of the document.
      v.selectObject(img);
      await exec('cut');
      expect(!v.body.querySelector('img'), 'cut left the picture');
      // Paste brings it back from the HTML (the DOCX layout puts a picture next to its HTML: the HTML wins).
      const restore = fakeClipboard('', item['text/html'], 'data:image/png;base64,AAAA');
      try { caretAt(v.body.querySelector('p'), -1); await exec('paste'); } finally { restore(); }
      await until(() => v.body.querySelector('img'), 3000, 'the pasted picture');
      // An equation goes as its TeX (and its HTML keeps it an equation).
      await app().api.insertEquationTex(String.raw`\sqrt{2}`);
      const math = await until(() => v.body.querySelector('.math'), 3000, 'the equation');
      v.selectObject(math);
      clip.written.length = 0;
      await exec('copy');
      await until(() => clip.written.length, 3000, 'the equation write');
      expect(clip.written[0]['text/plain'] === String.raw`\sqrt{2}` && clip.written[0]['text/html'].includes('data-tex'), () => `equation: ${JSON.stringify(clip.written[0])}`);
    } finally { clip.restore(); }
    // Which form a paste takes.
    const { pasteChoice } = await mod('/src/editor/clipboard.js');
    const cases = [
      [{ html: '<p>Word text</p>', text: 'Word text', picture: true }, 'html'],
      [{ html: '<img src="https://example.com/a.png">', text: '', picture: true }, 'picture'],
      [{ html: '<img src="data:image/png;base64,AAAA">', text: '', picture: true }, 'html'],
      [{ html: '', text: '', picture: true }, 'picture'],
      [{ html: '<!-- -->', text: 'plain', picture: false }, 'text'],
      [{ html: '', text: '', picture: false }, ''],
    ];
    for (const [clipData, want] of cases) expect(pasteChoice(clipData) === want, () => `${JSON.stringify(clipData)} → ${pasteChoice(clipData)}, not ${want}`);
  }],
  ['edit', 'selectAll', 'selects the whole text', async () => {
    await setDoc();
    await exec('selectAll');
    const s = getSelection().toString();
    expect(s.includes('Heading one') && s.includes('Second paragraph'), () => `selection: ${s}`);
  }],
  ['edit', 'find', 'opens the find panel with the selected text', async () => {
    const a = app();
    const v = await setDoc();
    selectText(v.body, 'gamma');
    await exec('find');
    expect(a.state.settings.leftOpen && a.state.settings.leftTab === 'find', 'the find panel is not open');
    expect(a.state.find.query === 'gamma' && a.state.find.matches.length === 1, () => `query "${a.state.find.query}", ${a.state.find.matches.length} matches`);
  }],
  ['edit', 'replace', 'opens find with the replace box', async () => {
    await setDoc();
    await exec('replace');
    await sleep(60);
    expect(document.activeElement?.matches('[data-find="replace"]'), 'the replace box has no focus');
  }],
  ['edit', 'findNext', 'goes to the next match', async () => {
    const a = app();
    await setDoc('<p>one x one y one</p>');
    a.state.find.query = 'one';
    a.api.runFind(false);
    const first = a.state.find.index;
    await exec('findNext');
    expect(a.state.find.index === (first + 1) % 3, () => `index ${a.state.find.index}`);
  }],
  ['edit', 'findPrev', 'goes to the previous match', async () => {
    const a = app();
    await setDoc('<p>one x one y one</p>');
    a.state.find.query = 'one';
    a.api.runFind(false);
    const first = a.state.find.index;
    await exec('findPrev');
    expect(a.state.find.index === (first + 2) % 3, () => `index ${a.state.find.index}`);
  }],
  ['edit', 'goToPage', 'scrolls to the page asked for', async () => {
    const v = await setDoc('<p>Page one</p><hr class="page-break"><p>Page two</p><hr class="page-break"><p>Page three</p>');
    await until(() => v.pages >= 3, 3000, 'three pages');
    await withForm('goToPage', { page: 3 });
    await until(() => v.currentPage() === 2, 3000, 'page 3');
  }, WEB],
  ['edit', 'formatPainter', 'copies the formatting of one text onto another', async () => {
    const a = app();
    const v = await setDoc('<p><b>Bold</b> plain words</p>');
    selectText(v.body, 'Bold');
    await exec('formatPainter');
    expect(a.state.painter?.bold && document.querySelector('#app').classList.contains('painting'), 'the painter is not loaded');
    selectText(v.body, 'plain');
    document.querySelector('#app').dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    await sleep(60);
    selectText(v.body, 'plain');
    expect(markOn('bold') && !a.state.painter, 'the formatting was not painted');
  }],
  ['edit', 'settings', 'opens the settings with every tab', async () => {
    const done = exec('settings');
    const box = await dialogBox('settings');
    expect(box.querySelectorAll('[data-settings-tab]').length === 16, 'not 16 tabs');
    for (const tab of box.querySelectorAll('[data-settings-tab]')) { tab.click(); await sleep(30); expect(box.querySelector('.settings-pane').children.length, `${tab.dataset.settingsTab} is empty`); }
    press(box, 'close');
    await done;
  }, WEB],

  // ── insert
  ['insert', 'pageBreak', 'starts a new page', async () => {
    const v = await setDoc();
    caretAt(v.body.querySelector('p'), -1);
    await exec('pageBreak');
    expect(v.body.querySelector('hr.page-break'), 'no page break');
    await until(() => v.pages >= 2, 3000, 'two pages');
  }],
  ['insert', 'sectionBreak', 'starts a new section with a page setup of its own', async () => {
    const a = app();
    const v = await setDoc('<p>Portrait section</p><p>Landscape section</p>');
    caretAt(v.body.querySelector('p'), -1);
    await exec('sectionBreak');
    const hr = v.body.querySelector('hr.section-break');
    expect(hr?.dataset.section, 'no section break with a page setup');
    // The caret in the second section: landscape there only.
    caretAt(v.body.querySelectorAll('p')[1], 0);
    a.setOrientation(true);
    await settle();
    const first = JSON.parse(v.body.querySelector('hr.section-break').dataset.section);
    expect(first.height > first.width, 'the first section turned too');
    expect(a.activeDoc().model.page.width > a.activeDoc().model.page.height, 'the second section is not landscape');
    await until(() => v.pages === 2, 3000, 'two pages');
    const sheets = v.sheets.querySelectorAll('.sheet');
    expect(sheets[0].offsetHeight > sheets[0].offsetWidth && sheets[1].offsetWidth > sheets[1].offsetHeight, 'the pages do not show the paper of each section');
    // Each section's text sits inside its own page's margins.
    const inside = (el, sheet) => { const r = el.getBoundingClientRect(); const s = sheet.getBoundingClientRect(); return r.left > s.left + 20 && r.right < s.right - 20 && r.top > s.top && r.bottom < s.bottom; };
    const [p1, p2] = v.body.querySelectorAll('p');
    expect(inside(p1, sheets[0]) && inside(p2, sheets[1]), 'text outside its page');
    // The right panel shows the caret's section.
    expect(v.caretSection() === 1 && v.pageSize().width > v.pageSize().height, 'page size is not that of the caret section');
    await setDoc();
    a.setOrientation(false);
  }],
  ['insert', 'sectionBreakContinuous', 'a continuous section of two columns: same page, a column break, columns ending even', async () => {
    const a = app();
    const words = (n) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');
    const v = await setDoc(`<p>Title across the page</p><p>${words(60)}</p><p>Second</p><hr class="column-break"><p>Right column</p><p>${words(40)}</p><p>Last of the columns</p><p>Below the columns</p>`);
    caretAt(v.body.querySelector('p'), -1);
    await exec('sectionBreakContinuous');
    // The section after the break has two columns, and the one after it goes on on the same page.
    caretAt([...v.body.querySelectorAll('p')].find((p) => p.textContent === 'Last of the columns'), -1);
    await exec('sectionBreakContinuous');
    caretAt(v.body.querySelectorAll('p')[1], 0);
    a.changeModel('columns', (m) => { m.page.columns = 2; m.page.columnGap = 10; });
    await settle();
    v.layout();
    const hr = v.body.querySelector('hr.section-break');
    expect(hr && !hr.classList.contains('page-break'), 'not a continuous break');
    expect(v.pages === 1, () => `${v.pages} pages`);
    const ps = [...v.body.querySelectorAll('p')];
    const box = (text) => ps.find((p) => p.textContent.startsWith(text)).getBoundingClientRect();
    const [title, first, right, after] = [box('Title'), box('word0'), box('Right column'), box('Below')];
    expect(first.top > title.bottom - 1, 'the columns start above the title');
    expect(first.width < title.width * 0.6, () => `a column is ${Math.round(first.width)} of ${Math.round(title.width)} px`);
    expect(right.left > first.right && Math.abs(right.top - first.top) < 2, () => `the column break did not start the right column: ${Math.round(right.left)}/${Math.round(right.top)} vs ${Math.round(first.right)}/${Math.round(first.top)}`);
    const lastLeft = box('Second');
    const lastRight = box('Last of the columns');
    expect(Math.abs(lastLeft.bottom - lastRight.bottom) < 120, () => `the columns do not end even: ${Math.round(lastLeft.bottom)} / ${Math.round(lastRight.bottom)}`);
    expect(after.top >= Math.max(lastLeft.bottom, lastRight.bottom) - 1 && after.width > first.width * 1.5, 'the section after the columns is not below them, across the page');
    const model = await a.modelOf(a.activeDoc());
    expect(JSON.stringify(model).includes('"continuous":true') && JSON.stringify(model).includes('"columns":2'), 'not in the model');
    await setDoc();
  }],
  ['format', 'modifyStyle', 'changes the look of every paragraph of a style', async () => {
    const a = app();
    const v = await setDoc('<h1>One</h1><p>Body</p><h1>Two</h1>');
    caretAt(v.body.querySelector('h1'), 0);
    await withForm('modifyStyle', { size: 30, color: '#c00000', italic: 'on', align: 'center' });
    await settle();
    for (const h of v.body.querySelectorAll('h1')) {
      const cs = getComputedStyle(h);
      expect(cs.fontSize === '40px' && cs.color === 'rgb(192, 0, 0)' && cs.fontStyle === 'italic' && cs.textAlign === 'center', () => `heading look: ${cs.fontSize} ${cs.color} ${cs.fontStyle} ${cs.textAlign}`);
    }
    expect(getComputedStyle(v.body.querySelector('p')).fontStyle !== 'italic', 'the body text changed too');
    const spec = a.activeDoc().model.styles.find((s) => s.id === 'h1');
    expect(spec?.size === 30 && spec.italic === true && spec.bold === null, () => `model: ${JSON.stringify(spec)}`);
    // Back to the built-in look.
    caretAt(v.body.querySelector('h1'), 0);
    await withForm('modifyStyle', { reset: true });
    expect(!a.activeDoc().model.styles.some((s) => s.id === 'h1') && getComputedStyle(v.body.querySelector('h1')).fontStyle !== 'italic', 'reset did not go back');
  }, WEB],
  ['format', 'updateStyle', 'gives a style the look of the selected paragraph', async () => {
    const a = app();
    const v = await setDoc('<h2 style="color: rgb(0, 128, 0); text-align: right;">First</h2><h2>Second</h2>');
    caretAt(v.body.querySelector('h2'), 0);
    await exec('updateStyle');
    await settle();
    const second = getComputedStyle(v.body.querySelectorAll('h2')[1]);
    expect(second.color === 'rgb(0, 128, 0)' && second.textAlign === 'right', () => `second heading: ${second.color} ${second.textAlign}`);
    const spec = a.activeDoc().model.styles.find((s) => s.id === 'h2');
    expect(spec?.color === '#008000' && spec.align === 'right' && !spec.size && spec.bold === null, () => `model: ${JSON.stringify(spec)}`);
    a.changeModel('style', (m) => { m.styles = []; });
  }],
  ['format', 'tabs', 'sets tab stops in the Tabs dialog and lines the text up to them', async () => {
    const v = await setDoc('<p>Total<span class="tab" data-tab="1">\t</span>1234.50</p><p>Next</p>');
    const p = v.body.querySelector('p');
    caretAt(p, 0);
    const per = { mm: 72 / 25.4, cm: 72 / 2.54, in: 72, pt: 1 }[app().state.settings.unit] ?? 72 / 25.4;
    const done = exec('tabs');
    const box = await dialogBox('tabs');
    box.querySelector('[data-tab-add]').click();
    await sleep(30);
    const row = box.querySelector('[data-tab-row]');
    row.querySelector('[data-tab-pos]').value = String(Math.round((300 / per) * 1000) / 1000);
    row.querySelector('[data-tab-kind]').value = 'right';
    row.querySelector('[data-tab-leader]').value = 'dot';
    press(box, 'ok');
    await done;
    await settle();
    expect(p.dataset.tabs === '300:right:dot', () => `tabs: ${p.dataset.tabs}`);
    const span = p.querySelector('span[data-tab]');
    const r = document.createRange();
    r.setStartAfter(span); r.setEnd(p, p.childNodes.length);
    const end = (r.getBoundingClientRect().right - v.flow.getBoundingClientRect().left) / v.zoom;
    expect(Math.abs(end - 300 * 96 / 72) < 2, () => `the text ends at ${end}, the stop is at ${300 * 96 / 72}`);
    expect(span.dataset.leader === 'dot', 'no dot leader');
    expect(!(await app().modelOf(app().activeDoc())).blocks?.length || JSON.stringify((await app().modelOf(app().activeDoc())).blocks).includes('"kind":"right"'), 'the model has no tab stop');
  }, WEB],
  ['insert', 'caption', 'adds a numbered caption and counts the numbers again', async () => {
    const v = await setDoc('<p>First picture</p><p>Second picture</p>');
    const label = app().state.settings.language === 'ko' ? '그림' : 'Figure';
    caretAt(v.body.querySelectorAll('p')[1], -1);
    await withForm('caption', { label, text: 'The second' });
    caretAt(v.body.querySelector('p'), -1);
    await withForm('caption', { label, text: 'The first' });
    await settle();
    const captions = [...v.body.querySelectorAll('p.caption')];
    expect(captions.length === 2, 'no two captions');
    expect(captions[0].textContent === `${label} 1: The first` && captions[1].textContent === `${label} 2: The second`, () => `captions: ${captions.map((c) => c.textContent).join(' | ')}`);
    expect(captions[0].querySelector('.field').dataset.field === `seq:${label}`, 'no caption number field');
  }, WEB],
  ['insert', 'figureList', 'lists the captions of a label with their pages', async () => {
    const label = app().state.settings.language === 'ko' ? '그림' : 'Figure';
    const v = await setDoc(`<p>Intro</p><p class="caption">${label} <span class="field" data-field="seq:${label}">1</span>: Cat</p><hr class="page-break"><p class="caption">${label} <span class="field" data-field="seq:${label}">1</span>: Dog</p>`);
    caretAt(v.body.querySelector('p'), -1);
    await withForm('figureList', { label });
    await settle();
    const toc = v.body.querySelector(`.toc[data-label="${label}"]`);
    expect(toc, 'no table of figures');
    const rows = [...toc.querySelectorAll('p.l1')].map((p) => `${p.querySelector('a').textContent}#${p.querySelector('.toc-page').textContent}`);
    expect(rows.join('|') === `${label} 1: Cat#1|${label} 2: Dog#2`, () => `rows: ${rows.join(' | ')}`);
    const model = await app().modelOf(app().activeDoc());
    expect(model.blocks.some((b) => b.type === 'toc' && b.label === label), 'the model has no table of figures');
  }, WEB],
  ['insert', 'markIndex', 'marks the selected word as an index entry', async () => {
    const v = await setDoc('<p>Apples are red.</p>');
    selectText(v.body, 'Apples');
    const done = exec('markIndex');
    const box = await dialogBox('form');
    expect(box.querySelector('[data-field="entry"]').value === 'Apples', 'the entry is not the selected word');
    fill(box, { entry: 'Apple', sub: 'Red' });
    press(box, 'ok');
    await done;
    await settle();
    const mark = v.body.querySelector('.field[data-field^="xe:"]');
    expect(mark?.dataset.field === 'xe:Apple:Red', () => `entry: ${mark?.dataset.field}`);
    expect(v.body.querySelector('p').textContent === 'Apples are red.' && mark.offsetWidth === 0, 'the entry shows in the text');
    const model = await app().modelOf(app().activeDoc());
    expect(JSON.stringify(model.blocks).includes('"xe:Apple:Red"'), 'the model has no entry');
  }, WEB],
  ['insert', 'insertIndex', 'lists the marked entries in order with their pages', async () => {
    const xe = (e) => `<span class="field" data-field="xe:${e}"></span>`;
    const v = await setDoc(`<p>Pears${xe('Pear')}</p><p>Intro</p><p>Apples${xe('Apple')}${xe('Fruit:Apple')}</p><hr class="page-break"><p>More apples${xe('apple')}</p>`);
    caretAt(v.body.querySelectorAll('p')[1], -1);
    await exec('insertIndex');
    await settle();
    const index = v.body.querySelector('.toc.index');
    expect(index, 'no index');
    const rows = [...index.querySelectorAll('p.l1, p.l2')].map((p) => `${p.className}:${p.querySelector('.index-term').textContent}#${p.querySelector('.toc-page').textContent}`);
    expect(rows.join('|') === 'l1:Apple#1, 2|l1:Fruit#|l2:Apple#1|l1:Pear#1', () => `rows: ${rows.join(' | ')}`);
    const model = await app().modelOf(app().activeDoc());
    expect(model.blocks.some((b) => b.type === 'toc' && b.label === ':index'), 'the model has no index');
  }],
  ['insert', 'manageSources', 'adds a source with a tag made from the author and year', async () => {
    await setDoc('<p>Text.</p>');
    const model = app().activeDoc().model;
    model.sources = [];
    const done = exec('manageSources');
    const box = await dialogBox('sources');
    box.querySelector('[data-src-add]').click();
    const set = (field, value) => { const el = box.querySelector(`[data-src-field="${field}"]`); expect(el, `no ${field} field`); el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); };
    set('author', 'Smith, John');
    set('title', 'Writing Well');
    set('year', '2020');
    expect(box.querySelector('.src-row.active span')?.textContent.startsWith('Smith, 2020'), 'the list does not follow the fields');
    press(box, 'ok');
    await done;
    const sources = app().activeDoc().model.sources;
    expect(sources.length === 1 && sources[0].tag === 'Smi20' && sources[0].title === 'Writing Well', () => `sources: ${JSON.stringify(sources)}`);
  }, WEB],
  ['insert', 'citation', 'cites a source with its pages in the document style', async () => {
    const v = await setDoc('<p>Text.</p>');
    Object.assign(app().activeDoc().model, { citationStyle: 'apa', sources: [{ tag: 'Smi20', kind: 'book', author: 'Smith, John', title: 'Writing Well', year: '2020', publisher: 'Acme' }] });
    caretAt(v.body.querySelector('p'), -1);
    await withForm('citation', { tag: 'Smi20', pages: '12' });
    const field = await until(() => v.body.querySelector('.field[data-field^="cite:"]'), 3000, 'the citation');
    expect(field.dataset.field === 'cite:Smi20:12', () => `field: ${field.dataset.field}`);
    await until(() => field.textContent === '(Smith, 2020, p. 12)', 3000, 'the APA text (Smith, 2020, p. 12)');
    const model = await app().modelOf(app().activeDoc());
    expect(JSON.stringify(model.blocks).includes('"cite:Smi20:12"') && model.sources.length === 1, 'the model has no citation');
  }, WEB],
  ['insert', 'bibliography', 'lists the cited sources', async () => {
    const v = await setDoc('<p>As shown <span class="field" data-field="cite:Smi20">(Smi20)</span>.</p><p>End</p>');
    Object.assign(app().activeDoc().model, { citationStyle: 'apa', sources: [{ tag: 'Smi20', kind: 'book', author: 'Smith, John', title: 'Writing Well', year: '2020', publisher: 'Acme' }, { tag: 'Unused', kind: 'book', author: 'Nobody', title: 'Not cited', year: '1999' }] });
    caretAt(v.body.querySelectorAll('p')[1], -1);
    await exec('bibliography');
    const bib = await until(() => v.body.querySelector('.toc.bibliography .bib'), 3000, 'the bibliography entries');
    const rows = [...v.body.querySelectorAll('.toc.bibliography .bib')].map((p) => p.textContent);
    expect(rows.join('|') === 'Smith, J. (2020). Writing Well. Acme.', () => `rows: ${rows.join(' | ')}`);
    expect(v.body.querySelector('.field[data-field="cite:Smi20"]').textContent === '(Smith, 2020)', 'the citation text was not refreshed');
    expect(bib.closest('.toc').dataset.label === ':bibliography', 'the block is not a bibliography');
    const model = await app().modelOf(app().activeDoc());
    expect(model.blocks.some((b) => b.type === 'toc' && b.label === ':bibliography'), 'the model has no bibliography');
  }],
  ['review', 'readAloud', 'reads from the caret paragraph on, marking the word being read; again stops', async () => {
    const v = await setDoc('<p>Zero</p><p>One two</p><p>안녕 세상</p>');
    // A stand-in speech engine: it records what it is given and is driven by the check.
    const spoken = [];
    const fake = { speak: (u) => spoken.push(u), cancel: () => { fake.cancelled = true; }, getVoices: () => [], cancelled: false };
    const own = Object.getOwnPropertyDescriptor(window, 'speechSynthesis');
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => fake });
    try {
      caretAt(v.body.querySelectorAll('p')[1], 1);
      await exec('readAloud');
      expect(spoken.length === 1 && spoken[0].text === 'One two', () => `first utterance: ${spoken.map((u) => u.text).join(' | ')}`);
      expect(app().commands.readAloud.checked(), 'the command is not shown as on');
      spoken[0].onboundary({ name: 'word', charIndex: 4, charLength: 3 });
      const marked = CSS.highlights.get('read-aloud');
      expect(marked && [...marked][0].toString() === 'two', 'the word being read is not marked');
      spoken[0].onend();
      expect(spoken[1]?.text === '안녕 세상' && spoken[1].lang === 'ko-KR', () => `second utterance: ${spoken[1]?.text} ${spoken[1]?.lang}`);
      await exec('readAloud');
      expect(fake.cancelled && !app().commands.readAloud.checked() && !CSS.highlights.has('read-aloud'), 'reading did not stop');
      expect(v.body.innerHTML === '<p>Zero</p><p>One two</p><p>안녕 세상</p>', 'reading changed the document');
    } finally {
      if (own) Object.defineProperty(window, 'speechSynthesis', own); else delete window.speechSynthesis;
    }
  }],
  ['insert', 'insertTable', 'asks the size and inserts the table', async () => {
    const v = await setDoc();
    caretAt(v.body.querySelector('p'), -1);
    await withForm('insertTable', { rows: 2, cols: 4, header: false });
    const table = v.body.querySelector('table');
    expect(table?.rows.length === 2 && table.rows[0].cells.length === 4, 'no 2 × 4 table');
    // As wide as the text (the page less its margins), its four columns alike.
    const page = v.doc.page ?? {};
    const textPt = ((page.width || 210) - (page.marginLeft ?? 25.4) - (page.marginRight ?? 25.4)) / 25.4 * 72;
    const cols = [...table.querySelectorAll(':scope > colgroup > col')].map((col) => parseFloat(col.style.width));
    expect(Math.abs(parseFloat(table.style.width) - textPt) < 1 && cols.length === 4 && cols.every((w) => Math.abs(w - textPt / 4) < 0.3), () => `table ${table.style.width}, columns ${cols} (text ${textPt.toFixed(1)}pt)`);
    const drawn = table.getBoundingClientRect().width / v.zoom;
    expect(Math.abs(drawn - textPt * 4 / 3) < 3, () => `the table is drawn ${drawn.toFixed(1)}px wide, the text ${(textPt * 4 / 3).toFixed(1)}px`);
    // The table button's grid: a drag from the first square chooses the size, letting go inserts it.
    const v2 = await setDoc('<p>Here</p>');
    caretAt(v2.body.querySelector('p'), -1);
    await exec('insertTable', document.querySelector('[data-command="insertTable"].split-arrow') ?? document.body);
    const grid = await until(() => document.querySelector('.table-grid-menu .table-grid'), 2000, 'the size grid');
    const square = (r, c) => grid.querySelector(`[data-r="${r}"][data-c="${c}"]`).getBoundingClientRect();
    const at = (type, el, x, y) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y, pointerId: 1 }));
    const a1 = square(1, 1);
    at('pointerdown', grid, a1.left + 4, a1.top + 4);
    let b = square(3, 5);
    at('pointermove', document.body, b.left + 4, b.top + 4);
    expect(grid.querySelectorAll('.on').length === 15 && document.querySelector('[data-grid-size]').textContent.includes('3') && document.querySelector('[data-grid-size]').textContent.includes('5'), () => `lit while dragging: ${grid.querySelectorAll('.on').length}, ${document.querySelector('[data-grid-size]').textContent}`);
    // To the edge: the grid grows.
    const cols0 = Number(grid.style.getPropertyValue('--cols'));
    b = square(4, cols0);
    at('pointermove', document.body, b.left + 4, b.top + 4);
    expect(Number(grid.style.getPropertyValue('--cols')) === cols0 + 1, 'the grid did not grow at its edge');
    b = square(4, 6);
    at('pointermove', document.body, b.left + 4, b.top + 4);
    at('pointerup', document.body, b.left + 4, b.top + 4);
    await settle();
    const made = v2.body.querySelector('table');
    expect(!document.querySelector('.table-grid-menu') && made?.rows.length === 4 && made.rows[0].cells.length === 6, () => `inserted ${made?.rows.length} × ${made?.rows[0]?.cells.length}`);
    expect(Math.abs(parseFloat(made.style.width) - textPt) < 1, 'the table from the grid is not as wide as the text');
  }, WEB],
  ['insert', 'picture', 'inserts a chosen picture', async () => {
    const v = await setDoc();
    caretAt(v.body.querySelector('p'), -1);
    fakeOpen([await pngFile()]);
    await exec('picture');
    await until(() => v.body.querySelector('img[src^="data:image/png"]'), 3000, 'the picture');
  }, WEB],
  ['insert', 'shapes', 'inserts the shape chosen in the menu', async () => {
    const v = await setDoc();
    caretAt(v.body.querySelector('p'), -1);
    await exec('shapes');
    // The shapes come in groups, each shape with a drawing of itself.
    const groups = [...document.querySelectorAll('.popup-menu .menu-item')].map((b) => b.querySelector('.menu-label')?.textContent.trim());
    const { SHAPE_GROUPS, SHAPE_KINDS } = await mod('/src/editor/shapes.js');
    // (The basic ones in two: the plain shapes, and the signs and solids.)
    expect(groups.length === SHAPE_GROUPS.length + 1 && SHAPE_KINDS.length >= 40, () => `groups ${groups.join(', ')}; ${SHAPE_KINDS.length} shapes`);
    await menuPick(await tr('shape.group.basic'));
    expect((await menuItem(await tr('shape.octagon'))).querySelector('.menu-icon .shape-preview path'), 'the octagon has no drawing in the menu');
    await menuPick(await tr('shape.ellipse'));
    const ellipse = v.body.querySelector('.shape[data-shape="ellipse"]');
    expect(ellipse, 'no ellipse');
    // In front of the text, selected, its handles shown (as the DOCX layout puts a new shape).
    expect(ellipse.dataset.wrap === 'front' && v.object === ellipse && !v.frame.hidden, () => `new shape: wrap ${ellipse.dataset.wrap}, selected ${v.object === ellipse}`);
    // A heart: its outline drawn all the way round behind its text (not a box, not clipped), in
    // the theme's colours with a line that reads on the paper.
    caretAt(v.body.querySelector('p'), -1);
    await exec('shapes');
    await menuPick(await tr('shape.group.signs'));
    await menuPick(await tr('shape.heart'));
    const heart = v.body.querySelector('.shape[data-shape="heart"]');
    expect(heart, 'no heart');
    v.layout();
    const cs = getComputedStyle(heart);
    expect(cs.backgroundImage.startsWith('url("data:image/svg+xml') && cs.clipPath === 'none' && cs.borderTopColor === 'rgba(0, 0, 0, 0)', () => `heart: ${cs.backgroundImage.slice(0, 40)} clip ${cs.clipPath} border ${cs.borderTopColor}`);
    const { contrast } = await mod('/src/themes.js');
    expect(contrast(heart.dataset.stroke, '#ffffff') >= 4.5 && heart.dataset.fill && heart.dataset.fill !== '#ffffff', () => `colours ${heart.dataset.fill} / ${heart.dataset.stroke}`);
  }, WEB],
  ['insert', 'textBox', 'inserts a text box', async () => {
    const v = await setDoc();
    caretAt(v.body.querySelector('p'), -1);
    await exec('textBox');
    expect(v.body.querySelector('.shape[data-shape="textbox"]'), 'no text box');
  }],
  ['insert', 'equation', 'the equation window draws the TeX as typed, inserts at the caret and stays open', async () => {
    const v = await setDoc();
    caretAt(v.body.querySelector('p'), -1);
    localStorage.removeItem('myomnidocs.equationRecent');
    await exec('equation');
    const box = await dialogBox('equation');
    expect(box.closest('.dialog-overlay').classList.contains('modeless'), 'the equation window blocks the page');
    const source = box.querySelector('[data-eq-source]');
    // The TeX input mode (the window opens in the mode last used: visual by default).
    box.querySelector('[data-eq-mode="tex"]').click();
    expect(box.querySelector('.eq-layout').dataset.mode === 'tex' && source.offsetWidth > 0, 'no TeX input');
    // Typed TeX is drawn as MathML at once.
    source.value = String.raw`\frac{a}{b} + \sqrt{x}`;
    source.dispatchEvent(new Event('input', { bubbles: true }));
    await until(() => box.querySelector('.eq-preview math mfrac') && box.querySelector('.eq-preview math msqrt'), 3000, 'the preview');
    // Insert: a MathML equation at the caret, the window still open.
    press(box, 'insert');
    const math = await until(() => v.body.querySelector('.math math mfrac')?.closest('.math'), 3000, 'the equation');
    expect(math.dataset.tex === String.raw`\frac{a}{b} + \sqrt{x}`, () => `tex ${math.dataset.tex}`);
    expect(math.closest('p') === v.body.querySelector('p'), 'not at the caret');
    expect(box.isConnected, 'the window closed after Insert');
    await until(() => box.querySelector('.eq-status.done'), 2000, 'the inserted notice');
    // The toolbar writes its snippet at the cursor; a ready-made equation replaces the text.
    source.value = ''; source.focus(); source.setSelectionRange(0, 0);
    box.querySelector('[data-eq-tab="greekLower"]').click();
    box.querySelector('[data-eq-sym="0"]').click();
    expect(source.value === String.raw`\alpha `, () => `toolbar gave ${source.value}`);
    box.querySelector('[data-eq-tab="fraction"]').click();
    source.setSelectionRange(0, 6);
    box.querySelector('[data-eq-tool="0"]').click();
    expect(source.value.startsWith(String.raw`\frac{\alpha}{}`), () => `fraction gave ${source.value}`);
    box.querySelector('[data-eq-item="0"]').click();
    expect(source.value.includes(String.raw`\sqrt{b^2 - 4ac}`), 'the preset was not loaded');
    // Every preset and toolbar piece is understood by the TeX reader.
    const { PRESETS, TOOL_GROUPS } = await mod('/src/ui/equationwindow.js');
    const native = await mod('/src/platform/native.js');
    const { SYMBOL_GROUPS } = await mod('/src/ui/mathedit.js');
    for (const tex of [...PRESETS.map(([, t]) => t), ...TOOL_GROUPS.flatMap(([, list]) => list).map((s) => s.replace('#', 'x')), ...SYMBOL_GROUPS.flatMap(([, list]) => list.map(([x]) => `${x} x`))]) {
      const m = await native.core('texToMathml', { tex });
      expect(!m.includes('math-error'), () => `not understood: ${tex}`);
    }
    // Inserted equations are kept as recent.
    expect(JSON.parse(localStorage.getItem('myomnidocs.equationRecent'))[0] === String.raw`\frac{a}{b} + \sqrt{x}`, 'no recent equation');
    // Editing an equation: the window takes it, and Apply changes that one in place.
    await app().api.insertEquation(math);
    await until(() => source.value === String.raw`\frac{a}{b} + \sqrt{x}`, 2000, 'the equation to edit');
    source.value = 'E = mc^2';
    press(box, 'insert');
    await until(() => math.dataset.tex === 'E = mc^2' && math.querySelector('msup'), 3000, 'the edited equation');
    expect(v.body.querySelectorAll('.math').length === 1, 'editing added another equation');
    // The document keeps the TeX; Close closes the window.
    await settle();
    const model = await app().modelOf(app().activeDoc());
    expect(JSON.stringify(model).includes('E = mc^2'), 'the model has no equation');
    press(box, 'cancel');
    await until(() => !box.isConnected, 2000, 'the window to close');
  }, WEB],
  ['insert', 'editEquation', 'the tool in the left panel opens the equation editor on the selected equation', async () => {
    const v = await setDoc();
    caretAt(v.body.querySelector('p'), -1);
    await app().api.insertEquationTex('a^2');
    const math = await until(() => v.body.querySelector('.math'), 3000, 'the equation');
    v.selectObject(math);
    app().updateSettings({ leftOpen: true, leftTab: 'insert' });
    // The tools, every group open (earlier checks may have left another kind or folded groups).
    (await until(() => document.querySelector('#left-panel [data-insert-kind="tools"]'), 3000, 'the Insert tab'))?.click();
    document.querySelector('#left-panel [data-insert-query]')?.value && (document.querySelector('#left-panel [data-insert-query]').value = '');
    document.querySelector('#left-panel [data-insert-fold-all="0"]')?.click();
    await until(() => document.querySelector('#left-panel [data-insert-command="editEquation"]'), 3000, 'the Edit equation tool in the left panel');
    // The right panel: the TeX with the editor's button beside it, no delete button (deleting is done in the text).
    app().updateSettings({ rightOpen: true, rightTab: 'format' }, { quiet: true });
    app().api.renderRightPanel();
    const section = await until(() => document.querySelector('[data-insp="mathTex"]')?.closest('section, .insp-section'), 2000, 'the equation in the right panel');
    expect(section.querySelector('[data-command="insp:mathEdit"]') && !section.querySelector('[data-command="insp:objDelete"]'), () => `panel buttons: ${[...section.querySelectorAll('[data-command]')].map((b) => b.dataset.command).join(', ')}`);
    await exec('editEquation');
    const box = await dialogBox('equation');
    const source = box.querySelector('[data-eq-source]');
    await until(() => source.value === 'a^2', 2000, 'the selected equation in the editor');
    source.value = 'b^3';
    press(box, 'insert');
    await until(() => math.dataset.tex === 'b^3', 3000, 'the equation changed in place');
    press(box, 'cancel');
    await until(() => !box.isConnected, 2000, 'the editor to close');
    // Selected in the text, the Delete key takes it out.
    v.selectObject(math);
    v.body.focus();
    v.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }));
    await settle();
    expect(!math.isConnected, 'Delete did not remove the selected equation');
  }, WEB],
  ['insert', 'symbol', 'inserts symbols from the Symbol window and keeps their history', async () => {
    const v = await setDoc();
    caretAt(v.body.querySelector('p'), -1);
    const first = () => v.body.querySelector('p').textContent;
    const before = first();
    localStorage.removeItem('myomnidocs.symbolHistory');
    const done = exec('symbol');
    const box = await dialogBox('symbols');
    box.querySelector('.sym-cell[data-sym="©"]').click();
    box.querySelector('[data-sym-group="symbols.arrows"]').click();
    box.querySelector('.sym-cell[data-sym="→"]').click();
    expect(box.querySelector('.sym-picked').textContent === '©→', () => `picked: ${box.querySelector('.sym-picked').textContent}`);
    press(box, 'insert');
    await done;
    expect(first() === `${before}©→`, () => `text: ${first()}`);
    expect(localStorage.getItem('myomnidocs.symbolHistory') === JSON.stringify(['→', '©']), () => `history: ${localStorage.getItem('myomnidocs.symbolHistory')}`);
    // Opened again, it starts on the history; a double click inserts at once.
    const again = exec('symbol');
    const box2 = await dialogBox('symbols');
    expect(box2.querySelector('.sym-group.on')?.dataset.symGroup === 'recent', 'the history is not shown first');
    const cell = box2.querySelector('.sym-cell[data-sym="©"]');
    cell.click();
    cell.click();
    cell.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await again;
    expect(first() === `${before}©→©`, () => `after the double click: ${first()}`);
  }, WEB],
  ['insert', 'link', 'makes the selection a link', async () => {
    const v = await setDoc();
    selectText(v.body, 'beta');
    await withForm('link', { url: 'https://example.com/' });
    const link = v.body.querySelector('a[href="https://example.com/"]');
    expect(link?.textContent === 'beta', () => `link: ${link?.outerHTML}`);
  }, WEB],
  ['insert', 'unlink', 'takes the link away, keeping the text', async () => {
    const v = await setDoc('<p>A <a href="https://example.com/">linked</a> word</p>');
    selectText(v.body, 'linked');
    await exec('unlink');
    expect(!v.body.querySelector('a') && textOf().includes('linked'), 'the link is still there');
  }],
  ['insert', 'bookmark', 'names the paragraph as a bookmark', async () => {
    const v = await setDoc();
    caretAt(v.body.querySelectorAll('p')[1], 2);
    await withForm('bookmark', { name: 'second part' });
    expect(v.body.querySelector('#second_part')?.textContent.includes('Second'), 'no bookmark');
  }, WEB],
  ['insert', 'crossRef', 'links to a bookmark', async () => {
    const v = await setDoc('<p id="target_one">Target paragraph</p><p>See here: </p>');
    caretAt(v.body.querySelectorAll('p')[1], -1);
    const done = exec('crossRef');
    const box = await dialogBox('form');
    box.querySelector('[data-field="target"]').value = 'target_one';
    press(box, 'ok');
    await done;
    expect(v.body.querySelector('a[href="#target_one"]'), 'no cross-reference');
  }, WEB],
  ['insert', 'footnote', 'adds a numbered note at the foot of the page', async () => {
    const v = await setDoc();
    caretAt(v.body.querySelector('p'), -1);
    await exec('footnote');
    await type('Note text');
    await settle();
    expect(v.body.querySelector('sup.fn-ref:not([data-endnote])') && v.notes.textContent.includes('Note text'), 'no footnote');
  }],
  ['insert', 'endnote', 'adds a note at the end of the document', async () => {
    const v = await setDoc();
    caretAt(v.body.querySelector('p'), -1);
    await exec('endnote');
    expect(v.body.querySelector('sup.fn-ref[data-endnote]') && v.notes.querySelector('.note[data-endnote]'), 'no endnote');
  }],
  ['insert', 'toc', 'inserts a table of contents of the headings', async () => {
    const v = await setDoc('<p>Top</p><h1>Chapter A</h1><h2>Part B</h2>');
    caretAt(v.body.firstElementChild, 0);
    await exec('toc');
    const toc = v.body.querySelector('.toc');
    expect(toc?.textContent.includes('Chapter A') && toc.textContent.includes('Part B'), 'the contents are missing headings');
  }],
  ['insert', 'updateToc', 'brings the table of contents up to date', async () => {
    const v = await setDoc('<p>Top</p><h1>Chapter A</h1>');
    caretAt(v.body.firstElementChild, 0);
    await exec('toc');
    app().edit('test', () => { v.body.insertAdjacentHTML('beforeend', '<h1>Chapter New</h1>'); });
    await exec('updateToc');
    expect(v.body.querySelector('.toc').textContent.includes('Chapter New'), 'the new heading is not listed');
  }],
  ['insert', 'hrule', 'inserts a horizontal line', async () => {
    const v = await setDoc();
    caretAt(v.body.querySelector('p'), -1);
    await exec('hrule');
    expect(v.body.querySelector('hr:not(.page-break)'), 'no line');
  }],
  ['insert', 'pageNumber', 'puts the page number in the footer', async () => {
    const v = await setDoc();
    await exec('pageNumber');
    expect(v.parts.footer.includes('data-field="page"'), 'no page number in the footer');
  }],
  ['insert', 'pageNumberTotal', 'puts "page / pages" in the footer', async () => {
    const v = await setDoc();
    await exec('pageNumberTotal');
    expect(v.parts.footer.includes('data-field="pages"'), 'no page count in the footer');
    await until(() => v.sheets.querySelector('.sheet-footer')?.textContent.includes('1 / 1'), 3000, 'the footer "1 / 1"');
  }],
  ['insert', 'fieldPage', 'inserts the page number field', fieldCheck('page', 'fieldPage')],
  ['insert', 'fieldPages', 'inserts the page count field', fieldCheck('pages', 'fieldPages')],
  ['insert', 'fieldDate', 'inserts the date field', fieldCheck('date', 'fieldDate')],
  ['insert', 'fieldTime', 'inserts the time field', fieldCheck('time', 'fieldTime')],
  ['insert', 'fieldTitle', 'inserts the title field', fieldCheck('title', 'fieldTitle')],
  ['insert', 'fieldAuthor', 'inserts the author field', fieldCheck('author', 'fieldAuthor')],
  ['insert', 'fieldFile', 'inserts the file name field', fieldCheck('filename', 'fieldFile')],
  ['insert', 'editHeader', 'edits the header in place', async () => {
    const v = await setDoc();
    app().updateSettings({ view: 'print' }, { quiet: true });
    await exec('editHeader');
    expect(v.editingPart && /header/i.test(v.editingPart.part ?? v.editingPart.name ?? JSON.stringify(Object.keys(v.editingPart))) || document.querySelector('.sheet-part.editing'), 'the header is not being edited');
    await exec('closeHeader');
  }],
  ['insert', 'editFooter', 'edits the footer in place', async () => {
    const v = await setDoc();
    await exec('editFooter');
    expect(v.editingPart && document.querySelector('.sheet-part.editing'), 'the footer is not being edited');
    await exec('closeHeader');
  }],
  ['insert', 'closeHeader', 'ends header and footer editing', async () => {
    const v = await setDoc();
    await exec('editHeader');
    await exec('closeHeader');
    expect(!v.editingPart && !document.querySelector('.sheet-part.editing'), 'still editing the header');
  }],

  // ── format: characters
  ['format', 'bold', 'turns bold on and off', () => markCheck('bold', 'bold')],
  ['format', 'italic', 'turns italic on and off', () => markCheck('italic', 'italic')],
  ['format', 'underline', 'turns underline on and off', () => markCheck('underline', 'underline')],
  ['format', 'strike', 'turns strikethrough on and off', () => markCheck('strike', 'strikeThrough')],
  ['format', 'superscript', 'turns superscript on and off', () => markCheck('superscript', 'superscript')],
  ['format', 'subscript', 'turns subscript on and off', () => markCheck('subscript', 'subscript')],
  ['format', 'dropCap', 'makes the first letter a drop cap three lines tall, and takes it away', async () => {
    const v = await setDoc('<p>Once upon a time, a long paragraph began with a large first letter.</p><p>Next</p>');
    caretAt(v.body.querySelector('p'), 2);
    await exec('dropCap');
    const p = v.body.querySelector('p');
    expect(p.dataset.dropCap === '3', () => `drop cap: ${p.outerHTML.slice(0, 80)}`);
    const big = parseFloat(getComputedStyle(p, '::first-letter').fontSize);
    const normal = parseFloat(getComputedStyle(p).fontSize);
    expect(big > normal * 3 && getComputedStyle(p, '::first-letter').float === 'left', () => `first letter ${big}px over ${normal}px`);
    const model = await app().modelOf(app().activeDoc());
    expect(JSON.stringify(model).includes('"dropCap":3'), 'the document has no drop cap');
    await exec('dropCap');
    expect(!p.dataset.dropCap, 'the drop cap stayed');
  }],
  ['format', 'keepNext', 'keeps a paragraph on the page of the next one (headings always)', async () => {
    const v = await setDoc('<p>Alpha</p><p>Beta</p>');
    caretAt(v.body.querySelector('p'), 1);
    await exec('keepNext');
    expect(v.body.querySelector('p').style.breakAfter === 'avoid', 'not kept with the next');
    const model = await app().modelOf(app().activeDoc());
    expect(JSON.stringify(model).includes('"keepWithNext":true'), 'the document does not keep it');
    // A heading at the foot of a page goes over with its paragraph.
    const { PAGE_GAP } = await mod('/src/editor/docview.js');
    await setDoc(Array.from({ length: 20 }, (_, i) => `<p>Line ${i}</p>`).join('') + '<h2>Heading</h2><p>Its text</p>');
    const pg = v.pageSize();
    const pageOf = (el) => Math.floor(((el.getBoundingClientRect().top - v.flow.getBoundingClientRect().top) / (v.zoom || 1) + pg.top) / (pg.height + PAGE_GAP));
    const h = v.body.querySelector('h2');
    const next = h.nextElementSibling;
    // More lines above, one at a time, until the paragraph first goes onto page 2.
    for (let n = 0; n < 120 && pageOf(next) === 0; n++) {
      v.body.insertBefore(document.createElement('p'), v.body.firstChild).textContent = `more ${n}`;
      v.layout();
    }
    expect(pageOf(next) === 1, 'the paragraph never reached page 2');
    expect(pageOf(h) === 1, 'the heading stayed at the foot of page 1');
  }],
  ['format', 'hyphenate', 'turns on automatic hyphenation for the document', async () => {
    const v = await setDoc();
    const before = Boolean(app().activeDoc().model.look?.hyphenate);
    await exec('hyphenate');
    expect(Boolean(app().activeDoc().model.look.hyphenate) === !before, 'hyphenation did not change');
    expect(getComputedStyle(v.body).hyphens === (before ? 'manual' : 'auto'), () => `hyphens: ${getComputedStyle(v.body).hyphens}`);
    await exec('hyphenate');
    expect(Boolean(app().activeDoc().model.look.hyphenate) === before, 'hyphenation did not go back');
  }],
  ['format', 'smallCaps', 'shows the selection in small capitals', async () => {
    const v = await setDoc();
    selectText(v.body, 'beta');
    await exec('smallCaps');
    expect(styleOf('beta', 'fontVariantCaps') === 'small-caps' || styleOf('beta', 'fontVariant').includes('small-caps'), 'no small caps');
  }],
  ['format', 'allCaps', 'shows the selection in capitals', async () => {
    const v = await setDoc();
    selectText(v.body, 'beta');
    await exec('allCaps');
    expect(styleOf('beta', 'textTransform') === 'uppercase', 'not upper case');
  }],
  ['format', 'caseUpper', 'changes the text to UPPER CASE', async () => {
    const v = await setDoc();
    selectText(v.body, 'gamma');
    await exec('caseUpper');
    expect(textOf().includes('GAMMA'), () => textOf());
  }],
  ['format', 'caseLower', 'changes the text to lower case', async () => {
    const v = await setDoc('<p>LOUD WORDS here</p>');
    selectText(v.body, 'LOUD WORDS');
    await exec('caseLower');
    expect(textOf().includes('loud words'), () => textOf());
  }],
  ['format', 'caseTitle', 'changes the text to Title Case', async () => {
    const v = await setDoc('<p>the quick fox</p>');
    selectText(v.body, 'the quick fox');
    await exec('caseTitle');
    expect(textOf().includes('The Quick Fox'), () => textOf());
  }],
  ['format', 'caseSentence', 'changes the text to Sentence case', async () => {
    const v = await setDoc('<p>THE QUICK FOX</p>');
    selectText(v.body, 'THE QUICK FOX');
    await exec('caseSentence');
    expect(textOf().includes('The quick fox'), () => textOf());
  }],
  ['format', 'fontGrow', 'makes the text larger', async () => {
    const v = await setDoc();
    selectText(v.body, 'beta');
    const before = parseFloat(styleOf('beta', 'fontSize'));
    await exec('fontGrow');
    expect(parseFloat(styleOf('beta', 'fontSize')) > before, () => `size ${styleOf('beta', 'fontSize')} (was ${before})`);
  }],
  ['format', 'fontShrink', 'makes the text smaller', async () => {
    const v = await setDoc();
    selectText(v.body, 'beta');
    const before = parseFloat(styleOf('beta', 'fontSize'));
    await exec('fontShrink');
    expect(parseFloat(styleOf('beta', 'fontSize')) < before, () => `size ${styleOf('beta', 'fontSize')} (was ${before})`);
  }],
  ['format', 'textColor', 'colours the text with the colour chosen', async () => {
    const v = await setDoc();
    selectText(v.body, 'beta');
    await exec('textColor');
    await menuPick('#c00000');
    expect(styleOf('beta', 'color') === 'rgb(192, 0, 0)', () => `colour ${styleOf('beta', 'color')}`);
  }, WEB],
  ['format', 'highlight', 'highlights the text with the colour chosen', async () => {
    const v = await setDoc();
    selectText(v.body, 'beta');
    await exec('highlight');
    await menuPick('#ffff00');
    expect(styleOf('beta', 'backgroundColor') === 'rgb(255, 255, 0)', () => `background ${styleOf('beta', 'backgroundColor')}`);
  }, WEB],
  ['format', 'clearFormat', 'removes the character formatting', async () => {
    const v = await setDoc('<p>Some <b><i>styled</i></b> text</p>');
    selectText(v.body, 'styled');
    await exec('clearFormat');
    selectText(v.body, 'styled');
    expect(!markOn('bold') && !markOn('italic'), 'still formatted');
  }],

  // ── format: paragraphs
  ...[['alignLeft', 'left'], ['alignCenter', 'center'], ['alignRight', 'right'], ['alignJustify', 'justify']].map(([id, value]) => ['paragraph', id, `aligns the paragraph ${value}`, async () => {
    const v = await setDoc();
    caretAt(v.body.querySelector('p'), 3);
    if (value === 'left') await exec('alignCenter');
    await exec(id);
    const align = getComputedStyle(v.body.querySelector('p')).textAlign;
    expect(align === value || value === 'left' && align === 'start', () => `aligned ${align}`);
  }]),
  ['paragraph', 'bullets', 'makes a bulleted list and back', async () => {
    const v = await setDoc();
    caretAt(v.body.querySelector('p'), 2);
    await exec('bullets');
    expect(v.body.querySelector('ul:not(.task-list) > li')?.textContent.includes('Alpha'), 'no bulleted list');
    await exec('bullets');
    expect(!v.body.querySelector('ul'), 'the list did not go back to a paragraph');
  }],
  ['paragraph', 'numbering', 'makes a numbered list and back', async () => {
    const v = await setDoc();
    caretAt(v.body.querySelector('p'), 2);
    await exec('numbering');
    expect(v.body.querySelector('ol > li')?.textContent.includes('Alpha'), 'no numbered list');
    await exec('numbering');
    expect(!v.body.querySelector('ol'), 'the list did not go back to a paragraph');
  }],
  ['paragraph', 'checklist', 'makes a checklist and back', async () => {
    const v = await setDoc();
    caretAt(v.body.querySelector('p'), 2);
    await exec('checklist');
    expect(v.body.querySelector('ul.task-list > li > input[type="checkbox"]'), 'no checklist');
    await exec('checklist');
    expect(!v.body.querySelector('ul, input'), 'the checklist did not go back to a paragraph');
  }],
  ['paragraph', 'indent', 'indents the paragraph', async () => {
    const v = await setDoc();
    caretAt(v.body.querySelector('p'), 2);
    await exec('indent');
    expect(parseFloat(v.body.querySelector('p').style.marginLeft) > 0, 'no indent');
  }],
  ['paragraph', 'outdent', 'takes the indent back', async () => {
    const v = await setDoc();
    caretAt(v.body.querySelector('p'), 2);
    await exec('indent');
    await exec('outdent');
    expect(!(parseFloat(v.body.querySelector('p').style.marginLeft) > 0), 'still indented');
  }],
  ['paragraph', 'lineSpacing', 'sets the line spacing chosen', async () => {
    const v = await setDoc();
    const fmt = await mod('/src/editor/format.js');
    caretAt(v.body.querySelector('p'), 2);
    await exec('lineSpacing');
    await menuPick('2');
    caretAt(v.body.querySelector('p'), 2);
    expect(Math.abs(fmt.currentLineSpacing(v.body) - 2) < 0.01, () => `spacing ${fmt.currentLineSpacing(v.body)}`);
    // "As the style" takes the paragraph's own spacing off.
    await exec('lineSpacing');
    await menuPick(await tr('lineSpacing.style'));
    const p = v.body.querySelector('p');
    expect(!p.style.lineHeight, () => `own spacing left: ${p.style.lineHeight}`);
  }, WEB],
  ['paragraph', 'lineSpacingUp', 'widens the line spacing by a tenth of a line', async () => {
    const v = await setDoc();
    const fmt = await mod('/src/editor/format.js');
    caretAt(v.body.querySelector('p'), 2);
    const before = fmt.currentLineSpacing(v.body);
    await exec('lineSpacingUp');
    caretAt(v.body.querySelector('p'), 2);
    expect(Math.abs(fmt.currentLineSpacing(v.body) - (before + 0.1)) < 0.011, () => `spacing ${fmt.currentLineSpacing(v.body)} (was ${before})`);
  }],
  ['paragraph', 'lineSpacingDown', 'narrows the line spacing by a tenth of a line', async () => {
    const v = await setDoc();
    const fmt = await mod('/src/editor/format.js');
    caretAt(v.body.querySelector('p'), 2);
    const before = fmt.currentLineSpacing(v.body);
    await exec('lineSpacingDown');
    caretAt(v.body.querySelector('p'), 2);
    expect(Math.abs(fmt.currentLineSpacing(v.body) - (before - 0.1)) < 0.011, () => `spacing ${fmt.currentLineSpacing(v.body)} (was ${before})`);
  }],
  ...[['styleNormal', 'p', ''], ['styleH1', 'h1', ''], ['styleH2', 'h2', ''], ['styleH3', 'h3', ''], ['styleTitle', 'p', 'title'], ['styleQuote', 'p', 'quote'], ['styleCode', 'p', 'code']].map(([id, tag, cls]) => ['paragraph', id, `gives the paragraph the ${cls || tag} style`, async () => {
    const v = await setDoc('<h2>Alpha beta gamma</h2><p>Other</p>');
    caretAt(v.body.firstElementChild, 2);
    await exec(id);
    const block = v.body.firstElementChild;
    expect(block.tagName.toLowerCase() === tag && (!cls || block.classList.contains(cls)) && block.textContent.includes('Alpha'), () => `block ${block.outerHTML.slice(0, 80)}`);
  }]),

  // ── table
  ['table', 'rowAbove', 'adds a row above', async () => { const t = await tableDoc(); await exec('rowAbove'); expect(t.rows.length === 4 && !t.rows[1].cells[0].textContent.trim(), 'no row above'); }],
  ['table', 'rowBelow', 'adds a row below', async () => { const t = await tableDoc(); await exec('rowBelow'); expect(t.rows.length === 4 && !t.rows[2].cells[0].textContent.trim(), 'no row below'); }],
  ['table', 'colLeft', 'adds a column on the left', async () => { const t = await tableDoc(); await exec('colLeft'); expect(t.rows[0].cells.length === 4 && t.rows[0].cells[1].textContent === 'c', 'no column on the left'); }],
  ['table', 'colRight', 'adds a column on the right', async () => { const t = await tableDoc(); await exec('colRight'); expect(t.rows[0].cells.length === 4 && t.rows[0].cells[0].textContent === 'c', 'no column on the right'); }],
  ['table', 'deleteRow', 'deletes the row', async () => { const t = await tableDoc(); await exec('deleteRow'); expect(t.rows.length === 2 && ![...t.rows].some((r) => r.cells[0].textContent === 'a'), 'the row is still there'); }],
  ['table', 'deleteCol', 'deletes the column', async () => { const t = await tableDoc(); await exec('deleteCol'); expect(t.rows[0].cells.length === 2, 'the column is still there'); }],
  ['table', 'deleteTable', 'deletes the table', async () => { await tableDoc(); await exec('deleteTable'); expect(!app().view().body.querySelector('table'), 'the table is still there'); }],
  ['table', 'cellTop', 'aligns the cell’s text to the top', async () => { const t = await tableDoc(); await exec('cellBottom'); await exec('cellTop'); expect(!t.rows[1].cells[0].style.verticalAlign && app().commands.cellTop.checked(), 'not at the top'); }],
  ['table', 'cellMiddle', 'centres the cell’s text vertically', async () => { const t = await tableDoc(); await exec('cellMiddle'); expect(t.rows[1].cells[0].style.verticalAlign === 'middle' && app().commands.cellMiddle.checked(), 'not in the middle'); }],
  ['table', 'cellBottom', 'aligns the cell’s text to the bottom', async () => { const t = await tableDoc(); await exec('cellBottom'); expect(t.rows[1].cells[0].style.verticalAlign === 'bottom' && app().commands.cellBottom.checked(), 'not at the bottom'); }],
  ['table', 'mergeCells', 'merges a block of cells chosen with the mouse (rows and columns)', async () => {
    const t = await tableDoc();
    const v = app().view();
    t.rows[0].cells[0].innerHTML = '<p>A</p>';
    t.rows[1].cells[1].innerHTML = '<p>B</p>';
    const at = (type, el, x, y, extra = {}) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y, pointerId: 1, ...extra }));
    // A drag from the top-left cell to the middle one chooses 2 × 2.
    const from = t.rows[0].cells[0].getBoundingClientRect();
    const to = t.rows[1].cells[1].getBoundingClientRect();
    at('pointerdown', t.rows[0].cells[0], from.left + 8, from.top + 8);
    at('pointermove', document.body, to.left + 8, to.top + 8);
    at('pointerup', document.body, to.left + 8, to.top + 8);
    await settle();
    expect(t.querySelectorAll('.cell-selected').length === 4, () => `chosen: ${t.querySelectorAll('.cell-selected').length}`);
    await exec('mergeCells');
    const big = t.rows[0].cells[0];
    expect(big.rowSpan === 2 && big.colSpan === 2 && big.textContent.includes('A') && big.textContent.includes('B'), () => `merged: ${big.rowSpan}×${big.colSpan} "${big.textContent}"`);
    expect(t.rows[0].cells.length === 2 && t.rows[1].cells.length === 1 && !t.querySelector('.cell-selected'), () => `cells: ${[...t.rows].map((r) => r.cells.length)}`);
    // Shift+click: a whole column, every row, into one cell; a block that would cut a merged cell grows round it.
    caretAt(t.rows[0].cells[1], 0);
    const last = t.rows[2].cells[t.rows[2].cells.length - 1];
    const l = last.getBoundingClientRect();
    at('pointerdown', last, l.left + 8, l.top + 8, { shiftKey: true });
    at('pointerup', document.body, l.left + 8, l.top + 8, { shiftKey: true });
    expect(t.querySelectorAll('.cell-selected').length === 3, () => `Shift+click chose ${t.querySelectorAll('.cell-selected').length}`);
    await exec('mergeCells');
    // (The middle row then has no cell of its own: it goes, and the cells over it are one row shorter.)
    expect(t.rows.length === 2 && t.rows[0].cells[1].rowSpan === 2 && big.rowSpan === 1, () => `the column: ${t.rows.length} rows, rowspan ${t.rows[0].cells[1].rowSpan}`);
    // The whole table into one cell: the rows left empty go.
    const first = t.rows[0].cells[0].getBoundingClientRect();
    const end = t.rows[0].cells[1].getBoundingClientRect(); // the column merged before: the table's right-hand side
    at('pointerdown', t.rows[0].cells[0], first.left + 8, first.top + 8);
    at('pointermove', document.body, end.left + end.width / 2, end.bottom - 4);
    at('pointerup', document.body, end.left + end.width / 2, end.bottom - 4);
    await exec('mergeCells');
    expect(t.rows.length === 1 && t.rows[0].cells.length === 1 && t.rows[0].cells[0].rowSpan === 1 && t.rows[0].cells[0].colSpan === 3, () => `whole table: ${t.rows.length} rows, ${t.outerHTML.slice(0, 160)}`);
    expect(!v.body.innerHTML.includes('cell-selected') && !app().api.documentHtml?.().includes?.('cell-selected'), 'the chosen mark stayed');
    app().undo();
    await settle();
    expect(v.body.querySelector('table').rows.length === 2, 'undo did not bring the rows back');
  }],
  ['table', 'mergeRight', 'merges the cell with the one on its right', async () => { const t = await tableDoc(); await exec('mergeRight'); expect(t.rows[1].cells[0].colSpan === 2, 'not merged'); }],
  ['table', 'mergeDown', 'merges the cell with the one below', async () => { const t = await tableDoc(); await exec('mergeDown'); expect(t.rows[1].cells[0].rowSpan === 2, 'not merged'); }],
  ['table', 'splitCell', 'splits a merged cell again', async () => { const t = await tableDoc(); await exec('mergeRight'); caretAt(t.rows[1].cells[0], 0); await exec('splitCell'); expect(t.rows[1].cells.length === 3 && t.rows[1].cells[0].colSpan === 1, 'not split'); }],
  ['table', 'sortAsc', 'sorts the rows A to Z', async () => { const t = await tableDoc(); await exec('sortAsc'); expect([...t.rows].map((r) => r.cells[0].textContent).join('') === 'abc', () => [...t.rows].map((r) => r.cells[0].textContent).join('')); }],
  ['table', 'sortDesc', 'sorts the rows Z to A', async () => { const t = await tableDoc(); await exec('sortDesc'); expect([...t.rows].map((r) => r.cells[0].textContent).join('') === 'cba', () => [...t.rows].map((r) => r.cells[0].textContent).join('')); }],
  ['table', 'textToTable', 'turns comma-separated lines into a table', async () => {
    const v = await setDoc('<p>name,age</p><p>Kim,30</p>');
    const range = document.createRange();
    range.selectNodeContents(v.body);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    app().api.rememberRange();
    await exec('textToTable');
    const table = v.body.querySelector('table');
    expect(table?.rows.length === 2 && table.rows[1].cells[1].textContent.includes('30'), () => `body: ${v.body.innerHTML.slice(0, 120)}`);
  }],

  // ── review
  ['review', 'trackChanges', 'turns change tracking on and off', () => viewToggle('trackChanges', 'trackChanges')],
  ['review', 'acceptChange', 'accepts the change at the caret', async () => {
    const v = await setDoc('<p>Kept <ins data-author="A" data-date="2026-01-01T00:00:00">new</ins> text</p>');
    caretAt(v.body.querySelector('ins'), 1);
    await exec('acceptChange');
    expect(!v.body.querySelector('ins') && textOf().includes('new'), 'not accepted');
  }],
  ['review', 'rejectChange', 'rejects the change at the caret', async () => {
    const v = await setDoc('<p>Kept <ins data-author="A" data-date="2026-01-01T00:00:00">new</ins> text</p>');
    caretAt(v.body.querySelector('ins'), 1);
    await exec('rejectChange');
    expect(!v.body.querySelector('ins') && !textOf().includes('new'), 'not rejected');
  }],
  ['review', 'acceptAll', 'accepts every change', async () => {
    const v = await setDoc('<p><ins data-author="A">added</ins> and <del data-author="A">removed</del></p>');
    await exec('acceptAll');
    expect(!v.body.querySelector('ins, del') && textOf().includes('added') && !textOf().includes('removed'), () => textOf());
  }],
  ['review', 'rejectAll', 'rejects every change', async () => {
    const v = await setDoc('<p><ins data-author="A">added</ins> and <del data-author="A">removed</del></p>');
    await exec('rejectAll');
    expect(!v.body.querySelector('ins, del') && !textOf().includes('added') && textOf().includes('removed'), () => textOf());
  }],
  ['review', 'nextChange', 'goes to the next change', async () => {
    const v = await setDoc('<p>Start <ins data-author="A">one</ins> middle <ins data-author="A">two</ins></p>');
    caretAt(v.body.firstElementChild, 0);
    await exec('nextChange');
    expect(getSelection().anchorNode && v.body.querySelectorAll('ins')[0].contains(getSelection().anchorNode), 'not at the first change');
  }],
  ['review', 'prevChange', 'goes to the previous change', async () => {
    const v = await setDoc('<p>Start <ins data-author="A">one</ins> middle <ins data-author="A">two</ins> end</p>');
    caretAt(v.body.firstElementChild, -1);
    await exec('prevChange');
    expect(getSelection().anchorNode && v.body.querySelectorAll('ins')[1].contains(getSelection().anchorNode), 'not at the last change');
  }],
  ['review', 'comment', 'adds a comment to the selection', async () => {
    const v = await setDoc();
    selectText(v.body, 'gamma');
    await withForm('comment', { text: 'Please check' });
    const span = v.body.querySelector('span[data-comment]');
    expect(span?.textContent === 'gamma', 'no comment on the selection');
  }, WEB],
  ['review', 'deleteComments', 'deletes every comment', async () => {
    const v = await setDoc('<p>Some <span data-comment="c1" data-comment-text="x" data-comment-author="A">noted</span> text</p>');
    await exec('deleteComments');
    expect(!v.body.querySelector('[data-comment]') && textOf().includes('noted'), 'the comment is still there');
  }],
  ['review', 'spellcheck', 'turns the spelling check on and off', async () => {
    await viewToggle('spellcheck', 'spellcheck');
    // (The app's own checker marks the text, or the system's: the setting says which; checks-spell.js has the rest.)
    const s = app().state.settings;
    expect(app().view().body.spellcheck === (s.spellcheck && s.spellEngine === 'system'), 'the editor does not follow');
  }],
  ['review', 'wordCount', 'shows the counts of the document', async () => {
    await setDoc('<p>one two three four five</p>');
    const done = exec('wordCount');
    const box = await dialogBox();
    expect(/\b5\b/.test(box.textContent), () => `counts: ${box.textContent.slice(0, 200)}`);
    press(box, box.querySelector('[data-dialog-button="ok"]') ? 'ok' : 'cancel');
    await done;
  }, WEB],

  // ── view
  ['view', 'zoomIn', 'zooms in one step', async () => { await setDoc(); app().setZoom(1); await exec('zoomIn'); expect(app().state.settings.zoom > 1, 'no zoom in'); }],
  ['view', 'zoomOut', 'zooms out one step', async () => { await setDoc(); app().setZoom(1); await exec('zoomOut'); expect(app().state.settings.zoom < 1, 'no zoom out'); }],
  ['view', 'zoom100', 'goes back to 100 %', async () => { await setDoc(); app().setZoom(1.5); await exec('zoom100'); expect(app().state.settings.zoom === 1, 'not 100 %'); }],
  ['view', 'fitWidth', 'fits the page width to the window', async () => {
    const v = await setDoc();
    app().setZoom(0.5);
    await exec('fitWidth');
    const z = app().state.settings.zoom;
    expect(Math.abs(z * v.pageSize().width - (v.el.clientWidth - 40)) < 12, () => `zoom ${z}`);
    app().setZoom(1);
  }],
  ['view', 'fitPage', 'fits the whole page in the window', async () => {
    const v = await setDoc();
    app().setZoom(2);
    await exec('fitPage');
    const z = app().state.settings.zoom;
    expect(z * v.pageSize().height <= v.el.clientHeight && z < 2, () => `zoom ${z}`);
    app().setZoom(1);
  }],
  ['view', 'viewWeb', 'shows the text without pages', async () => { await setDoc(); await exec('viewWeb'); expect(app().state.settings.view === 'web' && app().view().view === 'web', 'not the web layout'); }],
  ['view', 'viewPrint', 'shows the pages again', async () => { await setDoc(); await exec('viewWeb'); await exec('viewPrint'); expect(app().state.settings.view === 'print' && app().view().view === 'print', 'not the print layout'); }],
  ['view', 'focusMode', 'hides everything but the text, and back', async () => {
    await setDoc();
    await exec('focusMode');
    expect(document.querySelector('#app').classList.contains('focus-mode') && !document.querySelector('#toolbar').offsetParent, 'not in focus mode');
    await exec('focusMode');
    expect(!document.querySelector('#app').classList.contains('focus-mode') && document.querySelector('#toolbar').offsetParent, 'still in focus mode');
  }],
  ['view', 'showRuler', 'hides and shows the ruler', () => viewToggle('showRuler', 'showRuler')],
  ['view', 'showMarks', 'shows and hides formatting marks', async () => {
    await viewToggle('showMarks', 'showMarks');
    expect(document.querySelector('#app').classList.contains('show-marks') === app().state.settings.showMarks, 'the marks class does not follow');
  }],
  ['view', 'leftPanel', 'closes and opens the navigator', () => viewToggle('leftPanel', 'leftOpen')],
  ['view', 'rightPanel', 'closes and opens the inspector', () => viewToggle('rightPanel', 'rightOpen')],
  ['view', 'statusBar', 'hides and shows the status bar', () => viewToggle('statusBar', 'showStatusBar')],
  ['view', 'bottomPanel', 'folds and unfolds the bottom panel', async () => {
    await viewToggle('bottomPanel', 'bottomOpen');
    expect(document.querySelector('#bottom-panel [data-bottom-tab]'), 'no bottom panel tabs');
  }],
  ['view', 'theme', 'changes to another theme', async () => {
    const a = app();
    const before = a.state.settings.theme;
    await exec('theme');
    expect(a.state.settings.theme !== before, 'the same theme');
    a.updateSettings({ theme: before }, { quiet: true });
  }],
  ['view', 'themeMenu', 'picks a theme from the theme list', async () => {
    const a = app();
    const before = a.state.settings.theme;
    await exec('themeMenu');
    const item = await until(() => [...document.querySelectorAll('.theme-picker [data-pick-theme]')].find((b) => b.dataset.pickTheme !== before && b.dataset.pickTheme !== 'custom' && b.dataset.pickTheme !== 'system'), 3000, 'the theme list');
    item.click();
    await settle();
    expect(a.state.settings.theme === item.dataset.pickTheme, 'the theme was not picked');
    a.updateSettings({ theme: before }, { quiet: true });
  }, WEB],
  ['view', 'language', 'switches between Korean and English', async () => {
    const a = app();
    const before = a.state.settings.language;
    await exec('language');
    expect(a.state.settings.language !== before, 'the same language');
    await exec('language');
    expect(a.state.settings.language === before, 'not back');
  }],

  // ── help
  ['help', 'userGuide', 'opens the user\'s guide window', async () => {
    let url = '';
    const original = globalThis.open;
    globalThis.open = (u) => { url = String(u); return { focus() {} }; };
    try { await exec('userGuide'); } finally { globalThis.open = original; }
    expect(url.includes('view=guide'), () => `opened ${url}`);
  }, WEB],
  ['help', 'tutorial', 'opens the list of lessons; the written tutorial opens in a window of its own', async () => {
    let url = '';
    const original = globalThis.open;
    globalThis.open = (u) => { url = String(u); return { focus() {} }; };
    try {
      await exec('tutorial');
      expect(document.querySelectorAll('.tour-card .tour-course').length === 5, 'not five lessons');
      document.querySelector('[data-tour="guide"]').click(); await settle();
    } finally { globalThis.open = original; globalThis.__myomnidocs.tour().close(); }
    expect(url.includes('view=guide') && url.includes('doc=tutorial'), () => `opened ${url}`);
    const { loadHelp, helpText } = await mod('/src/help.js');
    await loadHelp('tutorial');
    expect(helpText('tutorial', 'ko').includes('튜토리얼') && helpText('tutorial', 'en').length > 500, 'the tutorial text is not there');
  }, WEB],
  ['help', 'shortcuts', 'lists every keyboard shortcut', async () => {
    const done = exec('shortcuts');
    const box = await dialogBox();
    expect(box.textContent.includes('Ctrl') && box.querySelectorAll('kbd, .key, .shortcut-key').length > 20, 'no shortcut list');
    press(box, box.querySelector('[data-dialog-button="close"]') ? 'close' : box.querySelector('[data-dialog-button="ok"]') ? 'ok' : 'cancel');
    await done;
  }, WEB],
  ['help', 'about', 'shows the version and the build', async () => {
    const done = exec('about');
    const box = await dialogBox('about');
    expect(box.querySelector('.about-version')?.textContent.startsWith('v'), 'no version');
    press(box, 'ok');
    await done;
  }, WEB],
  ['help', 'about', 'wide and low: the program and its build side by side, the formats below, nothing scrolls, it fits the 960 × 530 window', async () => {
    const done = exec('about');
    const box = await dialogBox('about');
    await settle();
    const [left, right] = ['.about-text', '.about-build'].map((q) => box.querySelector(q)?.getBoundingClientRect());
    expect(left && right && Math.abs(left.top - right.top) < 1 && right.left >= left.right, 'the program and its build are not side by side');
    const r = box.getBoundingClientRect();
    const inner = [...box.querySelectorAll('*')].filter((x) => x.scrollHeight > x.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(x).overflowY));
    expect(Math.abs(r.width - Math.min(960, innerWidth - 16)) < 20, () => `${r.width} px wide`);
    expect(r.height <= 530 && !inner.length, () => `${Math.round(r.width)} × ${Math.round(r.height)}, the content needs ${box.querySelector('.about')?.scrollHeight} px (top ${Math.round(box.querySelector('.about-top').getBoundingClientRect().height)}, text ${Math.round(left.height)}, build ${Math.round(right.height)}, formats ${Math.round(box.querySelector('.about-formats').getBoundingClientRect().height)}, head+foot ${Math.round(r.height - box.querySelector('.popup-body, .about').getBoundingClientRect().height)}); scrolls: ${inner.map((x) => x.className)}`);
    press(box, 'ok');
    await done;
  }, WEB],
];

// ───────────────────────── office documents: shared helpers

/** Closes every spreadsheet, presentation and PDF tab (unsaved changes dropped). */
async function closeOffice(type) {
  const a = app();
  for (const doc of [...a.state.docs]) {
    if (!doc.editor || (type && doc.type !== type)) continue;
    doc.editor.dirty = false;
    await a.closeDocument(doc);
  }
  await settle();
}
/** Runs an office command; a form it opens is answered with `values` (OK), a confirmation with yes. */
async function officeExec(id, { values = null, menu = null, anchor } = {}) {
  const command = app().commands[id];
  expect(command, `no command ${id}`);
  expect(!command.enabled || command.enabled(), `${id} is disabled`);
  const done = Promise.resolve(command.run(anchor));
  if (values || menu !== null) {
    const box = await until(() => document.querySelector('.dialog-overlay .popup') ?? document.querySelector('.popup-menu'), 4000, `what ${id} opens`);
    if (box.matches('.popup-menu')) {
      const items = [...box.querySelectorAll('.menu-item:not([disabled])')];
      const item = typeof menu === 'string' ? items.find((b) => b.textContent.includes(menu)) : items[typeof menu === 'number' ? menu : 0];
      expect(item, `${id}: no menu item ${menu}`);
      item.click();
      // A long list is in parts: the item is in the submenu of the part that names it.
      if (typeof menu === 'string' && item.matches('.has-sub')) {
        const sub = await until(() => document.querySelector('.popup-menu[data-depth="1"]'), 2000, `${id}: the part with ${menu}`);
        const inner = [...sub.querySelectorAll('.menu-item:not([disabled])')].find((b) => b.textContent.includes(menu));
        expect(inner, `${id}: no menu item ${menu} in its part`);
        inner.click();
      }
    } else {
      if (values && typeof values === 'object') fill(box, values);
      press(box, box.querySelector('[data-dialog-button="yes"]') ? 'yes' : 'ok');
    }
  }
  await done;
  await settle();
}
/** A PDF with real text: one page per entry of `texts` (Helvetica, 595×842). */
function textPdf(texts) {
  const objects = [];
  const add = (s) => { objects.push(s); return objects.length; };
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const kids = [];
  const pagesId = texts.length * 2 + 2;
  for (const text of texts) {
    const lines = text.split('\n').map((line, i) => `BT /F1 24 Tf 72 ${760 - i * 34} Td (${line}) Tj ET`).join('\n');
    const content = add(`<< /Length ${lines.length} >>\nstream\n${lines}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`));
  }
  add(`<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`);
  const catalog = add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  let out = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return btoa(out);
}
const PDF_TEXTS = ['Alpha page one\nbeta gamma', 'Second page delta\nalpha again', 'Third page omega'];
/** A new three-page PDF with text in its own tab; returns its editor. */
async function pdfFresh(texts = PDF_TEXTS) {
  await closeOffice('pdf');
  const a = app();
  await a.openOfficeBytes('check.pdf', textPdf(texts));
  const e = await until(() => a.activeEditor('pdf'), 5000, 'the PDF editor');
  await until(() => e.pagesEl?.querySelector('.pdf-img[src]'), 8000, 'the first page drawn');
  return e;
}
const pdfEd = () => app().activeEditor('pdf');
const pdfPages = async () => (await app().api?.core?.('pdf.info', { id: pdfEd().doc.id }).catch(() => null))?.pages ?? pdfEd().doc.pages;
/** The PDF's text, page by page, as the core reads it now. */
async function pdfText() {
  const native = await mod('/src/platform/native.js');
  const pages = await native.core('pdf.toText', { id: pdfEd().doc.id });
  return Array.isArray(pages) ? pages : [String(pages)];
}

const pdfToolChecks = ['select', 'hand', 'highlight', 'underline', 'strikeout', 'squiggly', 'note', 'freeText', 'ink', 'square', 'circle', 'line', 'arrow', 'stamp', 'redact', 'eraser', 'callout', 'caret', 'replaceText', 'polygon', 'polyLine', 'cloud', 'attachNote', 'measure', 'measureArea', 'redactText', 'pushButton', 'addText', 'fieldDesign', 'cropBox', 'copyArea']
  .map((tool) => ['pdf', `pdf.tool.${tool}`, `picks the ${tool} tool`, async () => {
    const e = pdfEd() ?? await pdfFresh();
    e.setTool('select');
    await exec(`pdf.tool.${tool}`);
    expect(pdfEd().tool === tool, () => `tool is ${pdfEd().tool}`);
    expect(tool === 'select' || pdfEd().el.dataset.tool === tool, 'the page does not show the tool');
    pdfEd().setTool('select');
  }]);

const pdfChecks = [
  ['file', 'newWord', 'opens a new empty document beside the office documents', async () => {
    const a = app();
    const before = a.state.docs.length;
    await exec('newWord');
    await until(() => a.state.docs.length === before + 1 && a.view() && !a.activeDoc().editor, 4000, 'the new document');
    expect(!a.view().body.textContent.trim(), 'not empty');
  }],
  ['pdf', 'newPdf', 'makes a PDF from chosen pictures', async () => {
    await closeOffice('pdf');
    fakeOpen([await pngFile(), await pngFile()]);
    await withForm('newPdf', { from: 'pictures' });
    const e = await until(() => pdfEd(), 6000, 'the new PDF');
    expect(e.pageCount === 2, () => `${e.pageCount} pages`);
  }, WEB],
  ['pdf', 'newPdf', 'makes empty pages of the chosen paper', async () => {
    await closeOffice('pdf');
    await app().newOffice('pdf', { values: { from: 'blank', paper: 'a5', landscape: true, pages: 3 } });
    const e = await until(() => pdfEd(), 6000, 'the new PDF');
    expect(e.pageCount === 3 && Math.abs(e.doc.pages[0].width - 595.3) < 1 && Math.abs(e.doc.pages[0].height - 419.5) < 1, () => JSON.stringify(e.doc.pages));
    await closeOffice('pdf');
  }],
  ...pdfToolChecks,
  ['pdf', 'pdf.toolColor', 'sets the colour of the current tool', async () => {
    const e = await pdfFresh();
    e.setTool('highlight');
    const before = e.toolColor.highlight;
    await officeExec('pdf.toolColor', { menu: 1 });
    const after = await until(() => (pdfEd().toolColor.highlight !== before ? pdfEd().toolColor.highlight : null), 2000, 'a new colour');
    expect(after, 'colour unchanged');
    e.setTool('select');
  }, WEB],
  ['pdf', 'pdf.strokeWidth', 'sets the line width', async () => {
    await officeExec('pdf.strokeWidth', { menu: '6 pt' });
    expect(pdfEd().strokeWidth === 6, () => `width ${pdfEd().strokeWidth}`);
  }, WEB],
  ['pdf', 'pdf.lastPage', 'goes to the last page', async () => {
    await pdfFresh();
    await exec('pdf.lastPage');
    expect(pdfEd().page === 2, () => `page ${pdfEd().page}`);
  }],
  ['pdf', 'pdf.prevPage', 'goes one page back', async () => {
    await exec('pdf.prevPage');
    expect(pdfEd().page === 1, () => `page ${pdfEd().page}`);
  }],
  ['pdf', 'pdf.firstPage', 'goes to the first page', async () => {
    await exec('pdf.firstPage');
    expect(pdfEd().page === 0, () => `page ${pdfEd().page}`);
  }],
  ['pdf', 'pdf.nextPage', 'goes one page on', async () => {
    await exec('pdf.nextPage');
    expect(pdfEd().page === 1, () => `page ${pdfEd().page}`);
  }],
  ['pdf', 'pdf.goToPage', 'goes to the page typed', async () => {
    await officeExec('pdf.goToPage', { values: { page: 3 } });
    expect(pdfEd().page === 2, () => `page ${pdfEd().page}`);
  }, WEB],
  ['pdf', 'pdf.rotateRight', 'turns the page a quarter right', async () => {
    const e = await pdfFresh();
    e.go(0);
    await exec('pdf.rotateRight');
    expect(pdfEd().doc.pages[0].rotation === 90, () => `rotation ${pdfEd().doc.pages[0].rotation}`);
  }],
  ['pdf', 'pdf.rotateLeft', 'turns the page back', async () => {
    await exec('pdf.rotateLeft');
    expect(pdfEd().doc.pages[0].rotation === 0, () => `rotation ${pdfEd().doc.pages[0].rotation}`);
  }],
  ['pdf', 'pdf.rotate180', 'turns the page upside down', async () => {
    await exec('pdf.rotate180');
    expect(pdfEd().doc.pages[0].rotation === 180, () => `rotation ${pdfEd().doc.pages[0].rotation}`);
    await exec('undo');
    expect(pdfEd().doc.pages[0].rotation === 0, 'undo kept the turn');
  }],
  ['pdf', 'pdf.insertBlank', 'adds an empty page after this one', async () => {
    const e = await pdfFresh();
    e.go(0);
    await exec('pdf.insertBlank');
    expect(pdfEd().pageCount === 4, () => `${pdfEd().pageCount} pages`);
    const text = await pdfText();
    expect(!text[1].trim() && text[2].includes('Second'), () => `pages: ${JSON.stringify(text)}`);
  }],
  ['pdf', 'pdf.deletePage', 'removes the page after asking', async () => {
    pdfEd().go(1);
    await officeExec('pdf.deletePage', { values: true });
    expect(pdfEd().pageCount === 3, () => `${pdfEd().pageCount} pages`);
    expect((await pdfText())[1].includes('Second'), 'the wrong page went');
  }, WEB],
  ['pdf', 'pdf.duplicatePage', 'copies the page', async () => {
    const e = await pdfFresh();
    e.go(0);
    await exec('pdf.duplicatePage');
    const text = await pdfText();
    expect(text.length === 4 && text[0].includes('Alpha') && text[1].includes('Alpha'), () => JSON.stringify(text));
  }],
  ['pdf', 'pdf.movePageDown', 'moves the page down', async () => {
    const e = await pdfFresh();
    e.go(0);
    await exec('pdf.movePageDown');
    const text = await pdfText();
    expect(text[0].includes('Second') && text[1].includes('Alpha') && pdfEd().page === 1, () => JSON.stringify(text));
  }],
  ['pdf', 'pdf.movePageUp', 'moves it back up', async () => {
    await exec('pdf.movePageUp');
    const text = await pdfText();
    expect(text[0].includes('Alpha') && pdfEd().page === 0, () => JSON.stringify(text));
  }],
  ['pdf', 'pdf.insertPdf', 'puts the pages of another PDF after this page', async () => {
    const e = await pdfFresh();
    e.go(0);
    const other = Uint8Array.from(atob(textPdf(['Inserted page'])), (c) => c.charCodeAt(0));
    fakeOpen([new File([other], 'other.pdf', { type: 'application/pdf' })]);
    await exec('pdf.insertPdf');
    const text = await until(async () => { const t = await pdfText(); return t.length === 4 ? t : null; }, 5000, 'four pages');
    expect(text[1].includes('Inserted'), () => JSON.stringify(text));
  }, WEB],
  ['pdf', 'pdf.insertImages', 'adds a page with the picture', async () => {
    fakeOpen([await pngFile()]);
    await exec('pdf.insertImages');
    await until(() => pdfEd().pageCount === 5, 5000, 'five pages');
  }, WEB],
  ['pdf', 'pdf.extract', 'opens the chosen pages as a new PDF', async () => {
    await pdfFresh();
    await officeExec('pdf.extract', { values: { pages: '2-3' } });
    const e = await until(() => (pdfEd()?.pageCount === 2 ? pdfEd() : null), 5000, 'the extracted PDF');
    expect((await pdfText())[0].includes('Second'), 'wrong pages');
    expect(e.doc.name !== 'check.pdf', 'same tab');
  }, WEB],
  ['pdf', 'pdf.split', 'cuts the PDF into one file per page', async () => {
    await pdfFresh();
    const before = app().state.docs.length;
    await officeExec('pdf.split', { values: { mode: 'every', n: 1 } });
    await until(() => app().state.docs.length === before + 3, 6000, 'three new PDFs');
  }, WEB],
  ['pdf', 'pdf.merge', 'joins this PDF and the chosen ones', async () => {
    await pdfFresh();
    const other = Uint8Array.from(atob(textPdf(['Merged page'])), (c) => c.charCodeAt(0));
    fakeOpen([new File([other], 'other.pdf', { type: 'application/pdf' })]);
    await exec('pdf.merge');
    const e = await until(() => (pdfEd()?.pageCount === 4 ? pdfEd() : null), 6000, 'the merged PDF');
    expect((await pdfText())[3].includes('Merged'), 'merged page missing');
    expect(e.doc.name !== 'check.pdf', 'same tab');
  }, WEB],
  ['pdf', 'pdf.crop', 'trims the page', async () => {
    const e = await pdfFresh();
    const w = e.doc.pages[0].width;
    await officeExec('pdf.crop', { values: { left: 50, right: 50, top: 0, bottom: 0, pages: '1' } });
    expect(Math.abs(pdfEd().doc.pages[0].width - (w - 100)) < 1, () => `width ${pdfEd().doc.pages[0].width}`);
  }, WEB],
  ['pdf', 'pdf.watermark', 'stamps text over every page', async () => {
    await pdfFresh();
    await officeExec('pdf.watermark', { values: { text: 'DRAFT COPY', pages: '' } });
    const text = await pdfText();
    expect(text.every((p) => p.includes('DRAFT COPY')), () => JSON.stringify(text));
  }, WEB],
  ['pdf', 'pdf.pageNumbers', 'numbers the pages', async () => {
    await pdfFresh();
    await officeExec('pdf.pageNumbers', { values: { format: 'Page {n} of {total}' } });
    const text = await pdfText();
    expect(text[1].includes('Page 2 of 3'), () => JSON.stringify(text));
  }, WEB],
  ['pdf', 'pdf.properties', 'sets the title and author', async () => {
    await pdfFresh();
    await officeExec('pdf.properties', { values: { title: 'Checked title', author: 'Checker' } });
    expect(pdfEd().doc.meta?.title === 'Checked title' && pdfEd().doc.meta?.author === 'Checker', () => JSON.stringify(pdfEd().doc.meta));
  }, WEB],
  ['pdf', 'pdf.exportText', 'writes the text as a .txt file', async () => {
    await pdfFresh();
    const save = fakeSave();
    try {
      await exec('pdf.exportText');
      const file = await until(() => save.saved[0], 4000, 'the saved file');
      expect(file.name.endsWith('.txt'), file.name);
      expect(new TextDecoder().decode(save.bytes(file)).includes('Second page delta'), 'text missing');
    } finally { save.restore(); }
  }, WEB],
  ['pdf', 'pdf.exportImage', 'writes the page as a PNG', async () => {
    await pdfFresh();
    const save = fakeSave();
    try {
      await officeExec('pdf.exportImage', { values: { pages: '1', type: 'png' } });
      const file = await until(() => save.saved[0], 6000, 'the saved picture');
      const bytes = save.bytes(file);
      expect(file.name.endsWith('.png') && bytes[1] === 0x50 && bytes[2] === 0x4e, file.name);
    } finally { save.restore(); }
  }, WEB],
  ['pdf', 'pdf.toWord', 'opens the text as an editable document', async () => {
    await pdfFresh();
    await officeExec('pdf.toWord', { values: { format: 'docx' } });
    await until(() => app().view() && app().view().body.textContent.includes('Second page delta'), 6000, 'the document');
  }, WEB],
  ['pdf', 'pdf.fitWidth', 'fits the page width', async () => {
    const e = await pdfFresh();
    e.setZoom(0.5);
    await exec('pdf.fitWidth');
    const page = e.pagesEl.children[0].getBoundingClientRect();
    expect(pdfEd().fit === 'width' && page.width > e.scroll.clientWidth * 0.8 && page.width <= e.scroll.clientWidth, () => `page ${page.width} in ${e.scroll.clientWidth}`);
  }],
  ['pdf', 'pdf.fitPage', 'fits the whole page', async () => {
    const e = pdfEd();
    await exec('pdf.fitPage');
    const page = e.pagesEl.children[0].getBoundingClientRect();
    expect(pdfEd().fit === 'page' && page.height <= e.scroll.clientHeight, () => `page ${page.height} in ${e.scroll.clientHeight}`);
  }],
  ['pdf', 'pdf.findNext', 'goes to the next match', async () => {
    const e = await pdfFresh();
    await e.search('alpha');
    expect(e.found.length === 2, () => `${e.found.length} matches`);
    await exec('pdf.findNext');
    expect(e.foundIndex === 1 && e.page === 1, () => `match ${e.foundIndex} page ${e.page}`);
  }],
  ['pdf', 'pdf.findPrev', 'goes back a match', async () => {
    const e = pdfEd();
    await exec('pdf.findPrev');
    expect(e.foundIndex === 0 && e.page === 0, () => `match ${e.foundIndex} page ${e.page}`);
    expect(e.pagesEl.querySelector('.pdf-found.current'), 'match not marked');
  }],
  ['pdf', 'pdf.editAnnot', 'opens the selected note to change it', async () => {
    const e = await pdfFresh();
    await e.addAnnot({ page: 0, type: 'text', rect: [100, 100, 24, 24], contents: 'first' });
    const done = exec('pdf.editAnnot');
    const box = await dialogBox();
    const area = box.querySelector('textarea, [data-field="contents"]');
    expect(area, 'no text field');
    area.value = 'changed note';
    area.dispatchEvent(new Event('input', { bubbles: true }));
    press(box, 'ok');
    await done;
    const list = await (await mod('/src/platform/native.js')).core('pdf.annots', { id: e.doc.id, page: 0 });
    expect(list.some((a) => a.contents === 'changed note'), () => JSON.stringify(list));
  }, WEB],
  ['pdf', 'pdf.deleteAnnot', 'removes the selected annotation', async () => {
    const e = pdfEd();
    const core = (await mod('/src/platform/native.js')).core;
    // The check before (browser only) leaves a note; elsewhere make one, and remove any others first.
    for (const a of (await core('pdf.annots', { id: e.doc.id, page: 0 })).filter((x) => x.type !== 'link')) { e.selectAnnot(a); await exec('pdf.deleteAnnot'); }
    await e.addAnnot({ page: 0, type: 'text', rect: [100, 100, 24, 24], contents: 'to delete' });
    if (!e.selectedAnnot) e.selectAnnot((await core('pdf.annots', { id: e.doc.id, page: 0 }))[0]);
    await exec('pdf.deleteAnnot');
    const list = await (await mod('/src/platform/native.js')).core('pdf.annots', { id: e.doc.id, page: 0 });
    expect(!list.length, () => JSON.stringify(list));
    await closeOffice();
  }],
  ...pdfFormChecks(),
];

/** Forms, signatures, protection, recognition, conversion, pictures, links and page tools of the PDF editor. */
function pdfFormChecks() {
  const core = async (method, args) => (await mod('/src/platform/native.js')).core(method, args);
  const fields = async () => core('pdf.fields', { id: pdfEd().doc.id });
  const field = async (name) => (await fields()).find((f) => f.name === name);
  /** Certificates go to memory, never to the app's storage. */
  const memoryCerts = () => { const m = new Map(); globalThis.__pdfCertStore = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, String(v)); } }; };
  const certs = async () => (await mod('/src/pdf/pdfui.js')).loadCerts();
  /** A font for Korean: the computer's (desktop), or one the page may read (browser). */
  const koreanFont = async () => {
    if ((await core('pdf.fontStatus', { text: '한글 漢字' })).available) return;
    const e = pdfEd() ?? await pdfFresh();
    expect(await e.ctx.needFont(e, '한글漢字'), 'no font for Korean');
  };
  /** A font file of the computer's with Hangul, as a chosen file would be (browser). */
  async function localKoreanFontFile() {
    expect(typeof globalThis.queryLocalFonts === 'function', 'the browser cannot read local fonts');
    const list = (await globalThis.queryLocalFonts()).filter((f) => /gothic|batang|gulim|dotum|myeongjo|[^\x00-\x7f]/i.test(`${f.family} ${f.fullName}`));
    for (const f of list) {
      const blob = await f.blob();
      const b = new Uint8Array(await blob.arrayBuffer());
      let s = ''; for (let k = 0; k < b.length; k += 0x8000) s += String.fromCharCode(...b.subarray(k, k + 0x8000));
      const faces = (await core('pdf.fontAdd', { data: btoa(s), text: '한글' }).catch(() => ({ faces: [] }))).faces;
      if (faces.length) return new File([b], `${f.postscriptName}.ttf`, { type: 'font/ttf' });
    }
    throw new Error('no font with Hangul among the local fonts');
  }
  const pngB64 = async () => { const b = new Uint8Array(await (await pngFile()).arrayBuffer()); return btoa(String.fromCharCode(...b)); };
  const control = (name) => until(() => pdfEd().pagesEl.querySelector(`.pdf-field[data-field-name="${CSS.escape(name)}"]`), 4000, `the control of ${name}`);
  /** A form with one field of each kind, made by the editor's tools. */
  async function formPdf() {
    const e = await pdfFresh();
    await e.placeBox('textField', 0, [72, 300, 180, 22]);
    await e.placeBox('checkBox', 0, [72, 340, 14, 14]);
    await e.placeBox('dropDown', 0, [72, 370, 140, 22]);
    return e;
  }
  /** A signed copy of the open PDF (a quick key made in memory). */
  async function signedPdf() {
    const e = await pdfFresh();
    const c = await core('pdf.certCreate', { name: 'Check Signer', password: 'pw', bits: 1024, seed: btoa('check'), time: Math.floor(Date.now() / 1000) });
    await e.sign({ p12: c.p12, password: 'pw', page: 0, rect: [300, 600, 200, 60], reason: 'Check' });
    return e;
  }
  return [
    ['pdf', 'pdf.tool.textField', 'draws a text field that takes typing', async () => {
      const e = await pdfFresh();
      await exec('pdf.tool.textField');
      expect(e.tool === 'textField', () => `tool ${e.tool}`);
      await e.placeBox('textField', 0, [72, 300, 180, 22]);
      const f = (await fields())[0];
      expect(f?.type === 'text', () => JSON.stringify(f));
      e.setTool('select');
      const el = await control(f.name);
      el.value = 'Typed value';
      el.dispatchEvent(new Event('change', { bubbles: true }));
      await until(async () => (await field(f.name))?.value === 'Typed value', 4000, 'the value in the file');
    }],
    ['pdf', 'pdf.tool.checkBox', 'draws a check box that ticks', async () => {
      const e = await pdfFresh();
      await exec('pdf.tool.checkBox');
      await e.placeBox('checkBox', 0, [72, 340, 14, 14]);
      const f = (await fields()).find((x) => x.type === 'checkbox');
      expect(f, 'no check box');
      e.setTool('select');
      (await control(f.name)).click();
      await until(async () => (await field(f.name))?.value === 'Yes', 4000, 'the box ticked');
    }],
    ['pdf', 'pdf.tool.radioButton', 'draws radio buttons of one group', async () => {
      const e = await pdfFresh();
      await exec('pdf.tool.radioButton');
      await e.placeBox('radioButton', 0, [72, 340, 14, 14]);
      await e.placeBox('radioButton', 0, [100, 340, 14, 14]);
      const list = (await fields()).filter((x) => x.type === 'radio');
      expect(list.length === 1 && list[0].widgets.length === 2, () => JSON.stringify(list));
      e.setTool('select');
    }],
    ['pdf', 'pdf.tool.dropDown', 'draws a drop-down list with choices', async () => {
      const e = await pdfFresh();
      await exec('pdf.tool.dropDown');
      await e.placeBox('dropDown', 0, [72, 370, 140, 22]);
      const f = (await fields()).find((x) => x.type === 'combo');
      expect(f?.options.length === 3, () => JSON.stringify(f));
      e.setTool('select');
      const el = await control(f.name);
      el.value = f.options[1].value;
      el.dispatchEvent(new Event('change', { bubbles: true }));
      await until(async () => (await field(f.name))?.value === f.options[1].value, 4000, 'the choice in the file');
    }],
    ['pdf', 'pdf.tool.listBox', 'draws a list box', async () => {
      const e = await pdfFresh();
      await exec('pdf.tool.listBox');
      await e.placeBox('listBox', 0, [72, 400, 140, 60]);
      expect((await fields()).some((x) => x.type === 'list'), 'no list box');
      e.setTool('select');
    }],
    ['pdf', 'pdf.tool.signatureField', 'draws an empty signature field', async () => {
      const e = await pdfFresh();
      await exec('pdf.tool.signatureField');
      await e.placeBox('signatureField', 0, [300, 600, 180, 50]);
      const f = (await fields()).find((x) => x.type === 'signature');
      expect(f && !f.signed, () => JSON.stringify(f));
      e.setTool('select');
      expect(await control(f.name), 'no signature box on the page');
    }],
    ['pdf', 'pdf.highlightFields', 'tints the form fields on and off', async () => {
      const e = await formPdf();
      const on = e.showFields;
      await exec('pdf.highlightFields');
      expect(e.showFields === !on && e.el.classList.contains('pdf-show-fields') === !on, 'not toggled');
      await exec('pdf.highlightFields');
      expect(e.showFields === on, 'not back');
    }],
    ['pdf', 'pdf.fieldProps', 'renames a field and makes it required', async () => {
      const e = await formPdf();
      e.selectedField = (await fields()).find((x) => x.type === 'text').name;
      await officeExec('pdf.fieldProps', { values: { name: 'Full name', required: true } });
      const f = await field('Full name');
      expect(f?.required === true, () => JSON.stringify(f));
    }, WEB],
    ['pdf', 'pdf.resetForm', 'empties every field', async () => {
      const e = await formPdf();
      const name = (await fields()).find((x) => x.type === 'text').name;
      await e.setFieldValues({ [name]: 'Something' });
      await exec('pdf.resetForm');
      expect((await field(name)).value === '', 'not emptied');
    }],
    ['pdf', 'pdf.deleteField', 'removes the selected field', async () => {
      const e = await formPdf();
      const name = (await fields())[0].name;
      e.selectedField = name;
      await exec('pdf.deleteField');
      expect(!(await field(name)), 'still there');
    }],
    ['pdf', 'pdf.flattenForm', 'makes the values part of the page', async () => {
      const e = await formPdf();
      const name = (await fields()).find((x) => x.type === 'text').name;
      await e.setFieldValues({ [name]: 'Flat value' });
      await officeExec('pdf.flattenForm', { values: true });
      expect(!(await fields()).length, 'fields left');
      expect((await pdfText())[0].includes('Flat value'), 'value not on the page');
    }, WEB],
    ['pdf', 'pdf.createCertificate', 'makes a certificate kept with its password', async () => {
      memoryCerts();
      await pdfFresh();
      await officeExec('pdf.createCertificate', { values: { name: 'Check Signer', organization: 'Checks', password: 'pw', password2: 'pw' } });
      const list = await certs();
      expect(list.length === 1 && list[0].name === 'Check Signer' && list[0].info.selfSigned, () => JSON.stringify(list.map((c) => c.info)));
    }, WEB],
    ['pdf', 'pdf.certificates', 'lists the certificates', async () => {
      const done = exec('pdf.certificates');
      const box = await dialogBox('certs');
      expect(box.querySelector('.pdf-cert-row')?.textContent.includes('Check Signer'), 'not listed');
      press(box, 'ok');
      await done;
    }, WEB],
    ['pdf', 'pdf.importCertificate', 'adds a .p12 file with its password', async () => {
      const [first] = await certs();
      const bytes = Uint8Array.from(atob(first.p12), (c) => c.charCodeAt(0));
      fakeOpen([new File([bytes], 'mine.p12', { type: 'application/x-pkcs12' })]);
      const done = exec('pdf.importCertificate');
      const box = await dialogBox('form');
      fill(box, { password: 'pw' });
      press(box, 'ok');
      await done;
      expect((await certs()).length === 2, 'not imported');
    }, WEB],
    ['pdf', 'pdf.sign', 'signs where a box is drawn', async () => {
      const e = await pdfFresh();
      await exec('pdf.sign');
      expect(e.tool === 'sign', () => `tool ${e.tool}`);
      const done = e.placeBox('sign', 0, [300, 600, 200, 60]);
      const box = await dialogBox('office');
      fill(box, { password: 'pw' });
      press(box, 'ok');
      await done;
      await until(() => pdfEd().doc.signatures === 1, 6000, 'the signature');
      const sigs = await core('pdf.signatures', { id: pdfEd().doc.id });
      expect(sigs[0].valid && sigs[0].signer.subject === 'Check Signer', () => JSON.stringify(sigs[0]));
      delete globalThis.__pdfCertStore;
    }, WEB],
    ['pdf', 'pdf.signatures', 'checks the signatures in the panel', async () => {
      await signedPdf();
      await exec('pdf.signatures');
      const ok = await tr('pdf.sig.valid');
      await until(() => document.querySelector('#left-panel')?.textContent.includes(ok), 8000, 'the signature checked');
    }],
    ['pdf', 'pdf.signHere', 'puts a typed signature on the page', async () => {
      const e = await pdfFresh();
      const done = exec('pdf.signHere');
      const box = await dialogBox('office');
      fill(box, { mode: 'type', name: 'Jane Roe' });
      press(box, 'ok');
      await done;
      expect(e.tool === 'place' && e.pending?.kind === 'picture', 'nothing to place');
      await e.placeBox('place', 0, [100, 100, 150, 50]);
      const list = await core('pdf.annots', { id: e.doc.id, page: 0 });
      expect(list.some((a) => a.type === 'image'), () => JSON.stringify(list));
    }, WEB],
    ['pdf', 'pdf.protect', 'saves with a password', async () => {
      const e = await pdfFresh();
      await officeExec('pdf.protect', { values: { userPassword: 'secret', ownerPassword: 'boss', copy: false } });
      expect(e.protection?.userPassword === 'secret', 'no protection');
      const data = await e.bytes('pdf');
      let refused = '';
      try { await core('pdf.open', { name: 'p.pdf', data }); } catch (error) { refused = String(error?.message ?? error); }
      expect(/password/.test(refused), () => `opened without a password (${refused})`);
      const doc = await core('pdf.open', { name: 'p.pdf', data, password: 'secret' });
      expect(doc.permissions?.copy === false, () => JSON.stringify(doc.permissions));
      await core('pdf.close', { id: doc.id });
    }, WEB],
    ['pdf', 'pdf.removeProtection', 'saves without the password again', async () => {
      const e = pdfEd() ?? await pdfFresh();
      e.protection ??= { userPassword: 'secret', ownerPassword: '', method: 'aes256', permissions: { print: true, copy: true, edit: true, annotate: true } };
      await exec('pdf.removeProtection');
      const doc = await core('pdf.open', { name: 'p.pdf', data: await e.bytes('pdf') });
      expect(!doc.encrypted, 'still encrypted');
      await core('pdf.close', { id: doc.id });
    }],
    ['pdf', 'pdf.ocr', 'makes the text of a scanned page searchable', async () => {
      await closeOffice('pdf');
      const src = await core('pdf.open', { name: 's.pdf', data: textPdf(['Recognized words here']) });
      const png = await core('pdf.render', { id: src.id, page: 0, scale: 300 / 72 });
      const scan = await core('pdf.fromImages', { pages: [{ data: png.png, kind: 'png', width: 595, height: 842 }] });
      await core('pdf.close', { id: src.id });
      await app().openOfficeBytes('scan.pdf', scan);
      await until(() => pdfEd()?.pagesEl.querySelector('.pdf-img[src]'), 8000, 'the scan drawn');
      expect(!(await pdfText())[0].trim(), 'the scan has text already');
      await officeExec('pdf.ocr', { values: { pages: 'all' } });
      const text = (await pdfText())[0];
      expect(/Recognized\s+words\s+here/.test(text), () => `read "${text}"`);
    }, WEB],
    ['pdf', 'pdf.toSheet', 'opens the text as a spreadsheet', async () => {
      await pdfFresh();
      await officeExec('pdf.toSheet', { values: true });
      await until(() => app().activeEditor('sheet'), 8000, 'the spreadsheet');
      await closeOffice('sheet');
    }, WEB],
    ['pdf', 'pdf.toSlides', 'opens the pages as slides', async () => {
      await pdfFresh();
      await officeExec('pdf.toSlides', { values: { background: true } });
      const s = await until(() => app().activeEditor('slide'), 8000, 'the presentation');
      expect(s.pres.slides.length === 3, () => `${s.pres.slides.length} slides`);
      await closeOffice('slide');
    }, WEB],
    ['pdf', 'pdf.tool.editText', 'changes a line of the page text', async () => {
      const e = await pdfFresh();
      await exec('pdf.tool.editText');
      expect(e.tool === 'editText', () => `tool ${e.tool}`);
      const items = await until(() => e.texts.get(0), 5000, 'the page text');
      const k = items.findIndex((it) => it.str.includes('Alpha page one'));
      expect(k >= 0, () => JSON.stringify(items.map((i) => i.str)));
      await e.editTextAt(0, k, 'Omega page one');
      const text = await pdfText();
      expect(text[0].includes('Omega page one') && !text[0].includes('Alpha page one'), () => JSON.stringify(text));
      e.setTool('select');
    }],
    ['pdf', 'pdf.addImage', 'places a picture on the page', async () => {
      const e = await pdfFresh();
      fakeOpen([await pngFile()]);
      await exec('pdf.addImage');
      expect(e.pending?.kind === 'image', 'no picture to place');
      await e.placeBox('place', 0, [100, 100, 80, 60]);
      const list = await core('pdf.images', { id: e.doc.id, page: 0 });
      expect(list.length === 1, () => JSON.stringify(list));
    }, WEB],
    ['pdf', 'pdf.tool.editImage', 'picks a picture of the page', async () => {
      const e = await pdfFresh();
      await e.edit('addImage', [{ op: 'addImage', page: 0, rect: [100, 100, 80, 60], data: await pngB64(), kind: 'png' }]);
      await exec('pdf.tool.editImage');
      await e.pickImage({ page: 0, x: 130, y: 120 });
      expect(e.selectedImage?.name, 'no picture picked');
    }],
    ['pdf', 'pdf.replaceImage', 'puts another picture in its place', async () => {
      const e = pdfEd();
      if (!e.selectedImage) await e.pickImage({ page: 0, x: 130, y: 120 });
      fakeOpen([await pngFile()]);
      await exec('pdf.replaceImage');
      expect(e.undoStack.at(-1)?.label === 'replaceImage', 'not replaced');
      expect((await core('pdf.images', { id: e.doc.id, page: 0 })).length === 1, 'pictures changed in number');
    }, WEB],
    ['pdf', 'pdf.deleteImage', 'removes the picked picture', async () => {
      const e = await pdfFresh();
      await e.edit('addImage', [{ op: 'addImage', page: 0, rect: [100, 100, 80, 60], data: await pngB64(), kind: 'png' }]);
      e.setTool('editImage');
      await e.pickImage({ page: 0, x: 130, y: 120 });
      await exec('pdf.deleteImage');
      expect(!(await core('pdf.images', { id: e.doc.id, page: 0 })).length, 'still there');
      e.setTool('select');
    }],
    ['pdf', 'pdf.tool.link', 'draws a link to a web address', async () => {
      const e = await pdfFresh();
      await exec('pdf.tool.link');
      expect(e.tool === 'link', () => `tool ${e.tool}`);
      const done = e.placeBox('link', 0, [72, 72, 120, 20]);
      const box = await dialogBox('form');
      fill(box, { target: 'url', uri: 'https://example.com/check' });
      press(box, 'ok');
      await done;
      const list = await core('pdf.annots', { id: e.doc.id, page: 0 });
      expect(list.some((a) => a.type === 'link' && a.uri === 'https://example.com/check'), () => JSON.stringify(list));
      e.setTool('select');
    }, WEB],
    ['pdf', 'pdf.headerFooter', 'puts a header and footer on every page', async () => {
      await pdfFresh();
      await officeExec('pdf.headerFooter', { values: { hc: 'Quarterly report', fc: 'Page {n} of {total}' } });
      const text = await pdfText();
      expect(text[1].includes('Quarterly report') && text[1].includes('Page 2 of 3'), () => JSON.stringify(text));
    }, WEB],
    ['pdf', 'pdf.bates', 'numbers the pages with a Bates number', async () => {
      await pdfFresh();
      await officeExec('pdf.bates', { values: { prefix: 'CASE-', start: 7, digits: 4 } });
      const text = await pdfText();
      expect(text[0].includes('CASE-0007') && text[2].includes('CASE-0009'), () => JSON.stringify(text));
    }, WEB],
    ['pdf', 'pdf.compare', 'lists and marks the differences with another PDF', async () => {
      const e = await pdfFresh();
      const other = Uint8Array.from(atob(textPdf(['Alpha page two\nbeta gamma', 'Second page delta\nalpha again', 'Third page omega'])), (c) => c.charCodeAt(0));
      fakeOpen([new File([other], 'other.pdf', { type: 'application/pdf' })]);
      await exec('pdf.compare');
      await until(() => e.changes, 6000, 'the comparison');
      expect(e.changes.changes.length === 1 && e.changes.changes[0].otherText === 'two', () => JSON.stringify(e.changes.changes));
      await until(() => e.pagesEl.querySelector('.pdf-change'), 4000, 'the difference marked');
    }, WEB],
    ['pdf', 'pdf.optimize', 'makes the file smaller', async () => {
      const e = await pdfFresh();
      await officeExec('pdf.optimize', { values: { quality: 60, compact: true } });
      expect(e.compact === true && e.undoStack.at(-1)?.label === 'optimize', 'not optimized');
      const doc = await core('pdf.open', { name: 'o.pdf', data: await e.bytes('pdf') });
      expect(doc.pages.length === 3, 'pages lost');
      await core('pdf.close', { id: doc.id });
    }, WEB],
    ['pdf', 'pdf.saveArchive', 'writes a PDF/A copy', async () => {
      await pdfFresh();
      const save = fakeSave();
      try {
        await officeExec('pdf.saveArchive', { values: true });
        const file = await until(() => save.saved[0], 6000, 'the saved file');
        const text = new TextDecoder('latin1').decode(save.bytes(file));
        expect(file.name.endsWith('.pdf') && text.includes('pdfaid:part') && text.includes('/OutputIntents'), file.name);
      } finally { save.restore(); }
      await closeOffice();
    }, WEB],
    ['pdf', 'pdf.saveArchive', 'the PDF/A copy keeps the rules checked (no dialog)', async () => {
      const e = await pdfFresh();
      const before = await core('pdf.archiveCheck', { id: e.doc.id });
      expect(['metadata', 'outputIntent', 'fontNotEmbedded'].every((c) => before.some((i) => i.code === c)), () => JSON.stringify(before));
      // The copy: fonts of the computer stand in for the standard ones, or those the program brings along.
      const after = await core('pdf.archiveCheck', { id: e.doc.id, converted: true });
      expect(!after.length, () => JSON.stringify(after));
    }],
    ['pdf', 'pdf.checkArchive', 'lists what breaks the PDF/A rules', async () => {
      await pdfFresh();
      const done = exec('pdf.checkArchive');
      press(await dialogBox('form'), 'ok');
      const box = await dialogBox('pdfa');
      const want = await tr('pdf.pdfa.outputIntent');
      expect(box.querySelectorAll('.pdf-pdfa-row').length >= 2 && box.textContent.includes(want), () => box.textContent);
      press(box, 'ok');
      await done;
    }, WEB],
    ['pdf', 'pdf.checkArchive', 'a PDF/A copy passes the check (no dialog)', async () => {
      const e = await pdfFresh();
      await koreanFont();
      // Korean text drawn with an embedded font, then the PDF/A copy checked as a file of its own.
      await e.edit('headerFooter', [{ op: 'headerFooter', header: ['', '보관 문서', ''], footer: ['', '', ''], size: 10 }]);
      const copy = await core('pdf.open', { name: 'a.pdf', data: await core('pdf.save', { id: e.doc.id, pdfa: true }) });
      try {
        const issues = await core('pdf.archiveCheck', { id: copy.id });
        expect(!issues.length, () => JSON.stringify(issues));
        expect((await core('pdf.toText', { id: copy.id }))[0].includes('보관 문서'), 'the Korean text is not in the copy');
      } finally { await core('pdf.close', { id: copy.id }); }
    }],
    ['pdf', 'pdf.addFont', 'adds a font file for text in other scripts', async () => {
      await pdfFresh();
      const file = await localKoreanFontFile();
      fakeOpen([file]);
      await exec('pdf.addFont');
      expect(app().state.notice?.kind === 'success', () => JSON.stringify(app().state.notice));
      expect((await core('pdf.fontStatus', { text: '한글 글꼴' })).available, 'no font for Korean');
    }, WEB],
    ['pdf', 'pdf.addFont', 'Korean text is written with an embedded font and stays searchable (no dialog)', async () => {
      const e = await pdfFresh();
      await koreanFont();
      await e.edit('headerFooter', [{ op: 'headerFooter', header: ['', '분기 보고서 漢字', ''], footer: ['', '쪽 {n} / {total}', ''], size: 10 }]);
      await e.edit('watermark', [{ op: 'watermark', text: '대외비', size: 60, color: '#c00000', opacity: 0.25, angle: 45, pages: [0] }]);
      const text = await pdfText();
      expect(text[1].includes('분기 보고서 漢字') && text[1].includes('쪽 2 / 3') && text[0].includes('대외비'), () => JSON.stringify(text));
      // A text box, a stamp and a form value in Korean draw with the same font.
      await e.addAnnot({ page: 0, type: 'freeText', rect: [72, 400, 220, 30], contents: '메모 상자', fontSize: 14, color: '#000000' });
      const raw = new TextDecoder('latin1').decode(Uint8Array.from(atob(await core('pdf.bytes', { id: e.doc.id })), (c) => c.charCodeAt(0)));
      expect(/\/Subtype\s*\/Type0/.test(raw) && /\/Identity-H/.test(raw) && /\/FontFile[23]/.test(raw), 'no embedded Type0 font');
    }],
    ['pdf', 'pdf.tool.editText', 'changes a line to Korean, keeping the rest of the page', async () => {
      const e = await pdfFresh();
      await koreanFont();
      e.setTool('editText');
      const items = await until(() => e.texts.get(0), 5000, 'the page text');
      const k = items.findIndex((it) => it.str.includes('Alpha page one'));
      expect(k >= 0, () => JSON.stringify(items.map((i) => i.str)));
      await e.editTextAt(0, k, '알파 페이지 하나');
      const text = await pdfText();
      expect(text[0].includes('알파 페이지 하나') && !text[0].includes('Alpha page one'), () => JSON.stringify(text));
      e.setTool('select');
    }],
    ['pdf', 'pdf.ocr', 'reads Korean on a scanned page (no dialog)', async () => {
      const lines = ['오늘 회의는 오후 3시에 열립니다', '문의 사항은 담당 부서로 연락해 주세요'];
      await koreanFont();
      await closeOffice('pdf');
      const src = await core('pdf.open', { name: 's.pdf', data: textPdf(['']) });
      const ops = lines.map((l, i) => ({ op: 'addAnnot', annot: { id: `k${i}`, page: 0, type: 'freeText', rect: [72, 300 + i * 34, 460, 30], contents: l, fontSize: 14, color: '#000000' } }));
      await core('pdf.edit', { id: src.id, ops });
      const png = await core('pdf.render', { id: src.id, page: 0, scale: 300 / 72 });
      const scan = await core('pdf.fromImages', { pages: [{ data: png.png, kind: 'png', width: 595, height: 842 }] });
      await core('pdf.close', { id: src.id });
      await app().openOfficeBytes('scan-ko.pdf', scan);
      const e = await until(() => pdfEd(), 5000, 'the PDF editor');
      await until(() => e.pagesEl.querySelector('.pdf-img[src]'), 8000, 'the scan drawn');
      const r = await e.recognize([0], null, 'ko');
      expect(r.done === 1, () => JSON.stringify(r));
      const got = (await pdfText())[0].replace(/\s+/g, ' ');
      const want = lines.join(' ');
      let same = 0;
      for (const c of want.replace(/\s/g, '')) if (got.includes(c)) same += 1;
      expect(lines.every((l) => got.includes(l)) || same / want.replace(/\s/g, '').length > 0.95, () => `read "${got}"`);
      await closeOffice('pdf');
    }],
    ['pdf', 'pdf.trustedCerts', 'adds a certificate file to the trusted list', async () => {
      memoryCerts();
      await pdfFresh();
      const c = await core('pdf.certCreate', { name: 'Trusted Root', password: 'pw', bits: 1024, seed: btoa('trust'), time: Math.floor(Date.now() / 1000), authority: true });
      fakeOpen([new File([Uint8Array.from(atob(c.cert), (x) => x.charCodeAt(0))], 'root.cer', { type: 'application/pkix-cert' })]);
      const done = exec('pdf.trustedCerts');
      const box = await dialogBox('trusted');
      press(box, 'add');
      await done;
      const list = (await mod('/src/pdf/pdfui.js')).loadTrusted();
      expect(list.length === 1 && list[0].info?.subject === 'Trusted Root', () => JSON.stringify(list));
      delete globalThis.__pdfCertStore;
    }, WEB],
    ['pdf', 'pdf.trustedCerts', 'a signature from a trusted issuer shows as trusted, with its chain in the file (no dialog)', async () => {
      memoryCerts();
      const e = await pdfFresh();
      const now = Math.floor(Date.now() / 1000);
      const root = await core('pdf.certCreate', { name: 'Check Root', password: 'pw', bits: 1024, seed: btoa('root'), time: now, authority: true });
      const user = await core('pdf.certCreate', { name: 'Check Person', password: 'pw', bits: 1024, seed: btoa('person'), time: now, issuerP12: root.p12, issuerPassword: 'pw' });
      await e.sign({ p12: user.p12, password: 'pw', page: 0, rect: [300, 600, 200, 60], reason: '승인' });
      const plain = await core('pdf.signatures', { id: e.doc.id });
      expect(plain[0].valid && !plain[0].trusted && plain[0].ltv, () => JSON.stringify(plain[0]));
      globalThis.__pdfCertStore.setItem('myomnidocs.pdf.trusted', JSON.stringify([{ id: 'r', der: root.cert, info: root.info }]));
      await exec('pdf.signatures');
      const ok = await tr('pdf.sig.trustedList');
      await until(() => document.querySelector('#left-panel')?.textContent.includes(ok), 8000, 'the signature shown as trusted');
      delete globalThis.__pdfCertStore;
    }],
    ['pdf', 'pdf.sign', 'asks the time-stamp server when one is given (no dialog)', async () => {
      const e = await pdfFresh();
      const c = await core('pdf.certCreate', { name: 'Stamp Signer', password: 'pw', bits: 1024, seed: btoa('stamp'), time: Math.floor(Date.now() / 1000) });
      // Nothing answers on port 9: the signing fails with the time stamp named, and the file stays unsigned.
      let error = '';
      try { await e.sign({ p12: c.p12, password: 'pw', page: 0, rect: [300, 600, 200, 60], timestampUrl: 'http://127.0.0.1:9/' }); } catch (err) { error = String(err?.message ?? err); }
      expect(/time.?stamp/i.test(error), () => `error: ${error}`);
      expect(!pdfEd().doc.signatures, 'signed anyway');
    }],
  ];
}

// The office editors' commands join the table above. The spreadsheet's and the presentation's checks
// live in files of their own (test/checks-sheet.js, checks-slide.js): each exports a function that
// takes these helpers and returns its checks. The desktop runner hands them over as blobs.
const partUrl = (name) => globalThis.__checkParts?.[name] ?? new URL(`./${name}`, import.meta.url).href;
const helpers = { partUrl, textPdf, app, mod, sleep, expect, until, settle, exec, officeExec, dialogBox, press, fill, withForm, menuItem, menuPick, fakeSave, fakeOpen, fakeClipboard, catchClipboardWrites, pngFile, closeOffice, tr, WEB, DESKTOP, setDoc, caretAt, selectText, fresh, reimport };
commandChecks.push(...pdfChecks);
for (const name of ['checks-diagram.js', 'checks-markdown.js', 'checks-latex.js', 'checks-sheet.js', 'checks-sheet-tbl.js', 'checks-sheet-fn.js', 'checks-sheet-chx.js', 'checks-sheet-ana.js', 'checks-sheet-aud.js', 'checks-sheet-misc.js', 'checks-sheet-pvt.js', 'checks-sheet-shp.js', 'checks-sheet-more.js', 'checks-sheet-nxt.js', 'checks-slide.js', 'checks-slide-draw.js', 'checks-slide-plus.js', 'checks-slide-more.js', 'checks-slide-charts.js', 'checks-slide-look.js', 'checks-slide-tools.js', 'checks-spell.js', 'checks-word.js', 'checks-wordplus.js', 'checks-wordtable.js', 'checks-wordpicture.js', 'checks-hwpobj.js', 'checks-wordreview.js', 'checks-wordformat.js', 'checks-flow.js', 'checks-tableflow.js', 'checks-tabledialogs.js', 'checks-share.js', 'checks-vba.js', 'checks-dictation.js', 'checks-pdfsig.js', 'checks-pdfview.js', 'checks-pdfdoc.js', 'checks-textbar.js', 'checks-app.js', 'checks-pdfjs.js', 'checks-pdfprod.js', 'checks-wordgap.js', 'checks-sheetgap.js', 'checks-sheetgap-dev.js', 'checks-sheetgap-quick.js', 'checks-sheetgap-win.js', 'checks-slidegap.js', 'checks-inkgap.js', 'checks-dggap.js', 'checks-tbgap.js', 'checks-slidefile.js', 'checks-sheetdata.js', 'checks-sheetdata-chart.js', 'checks-sheetdata-calc.js', 'checks-wordfile.js', 'checks-wordobj.js']) commandChecks.push(...(await import(partUrl(name))).default(helpers));
// Checks of the whole window (alignment) run after the commands' checks.
const layoutChecks = [...(await import(partUrl('checks-structure.js'))).default(helpers), ...(await import(partUrl('checks-align.js'))).default(helpers)];

/** Every command has its check: a new command without one fails here. */
const coverageCheck = ['commands › every command of the app has a check above', async () => {
  const ids = Object.keys(app().commands);
  const tested = new Set(commandChecks.map(([, id]) => id));
  const missing = ids.filter((id) => !tested.has(id));
  const unknown = [...tested].filter((id) => !ids.includes(id));
  expect(!missing.length, () => `commands without a check: ${missing.join(', ')}`);
  expect(!unknown.length, () => `checks of unknown commands: ${unknown.join(', ')}`);
}];

/** In each office editor (sh. · sl. · pdf.) every command has a picture of its own; the same action in
 *  two editors (bold, a new page…) keeps one picture, and a drop-down of a command (sameAs) shares its. */
const iconCheck = ['commands › no two commands of an office editor share an icon', async () => {
  const byIcon = new Map();
  for (const [id, command] of Object.entries(app().commands)) {
    // The extras (macros, AI, co-editing, cloud, sharing) are in every editor's menus: their icons are
    // checked against each editor's and against each other.
    const shared = /^(macro|ai|collab|cloud|share|dictation|app)(\.|$)/.test(id);
    const editors = shared ? ['sh', 'sl', 'pdf', 'dia', 'md', 'extras'] : /^diagram\./.test(id) ? ['sh', 'sl', 'pdf', 'md', 'extras'] : [id.match(/^(sh|sl|pdf|dia|md)\./)?.[1]].filter(Boolean);
    if (!editors.length || !command.icon || command.sameAs) continue;
    for (const editor of editors) {
      const key = `${editor}:${command.icon}`;
      if (!byIcon.has(key)) byIcon.set(key, []);
      byIcon.get(key).push(id);
    }
  }
  const shared = [...byIcon].filter(([, ids]) => ids.length > 1).map(([icon, ids]) => `${icon}: ${ids.join(' ')}`);
  expect(!shared.length, () => `${shared.length} shared: ${shared.join(' · ')}`);
}];

const allChecks = [
  ...checks,
  ...commandChecks.map(([group, id, what, fn, opts]) => [`cmd ${group} › ${id}: ${what}`, fn, opts]),
  ...layoutChecks,
  coverageCheck,
  iconCheck,
];

export const names = () => allChecks.map(([name]) => name);

/** Runs check `i`: { ok, ms, reason? } or { skipped } (a check of an in-page dialog, in the desktop app). */
export async function run(i) {
  const [, fn, opts] = allChecks[i];
  if (opts?.web && DESKTOP) return { skipped: 'browser only: in the desktop app this opens a window of its own' };
  if (opts?.desktop && !DESKTOP) return { skipped: 'desktop only: it reads and writes files by their paths' };
  const start = performance.now();
  // An assistant's tab left by the check before covers the right panel's own.
  if (document.querySelector('#right-panel [data-assist-host], #right-panel [data-assist-tab]:not([data-assist-tab="ai"])')) app().extras.openAssist(null);
  // (Dialogs and menus in the page, on the desktop too: the check works on what they hold.)
  globalThis.__MYOMNIDOCS_IN_PAGE__ = Boolean(opts?.inPage);
  try {
    await fn();
    return { ok: true, ms: performance.now() - start };
  } catch (error) {
    // A dialog or menu left open by a failed check is closed, so the next check starts clean.
    for (const box of document.querySelectorAll('.dialog-overlay .popup [data-dialog-button="cancel"]')) box.click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    return { ok: false, ms: performance.now() - start, reason: String(error?.message ?? error).split('\n')[0] };
  }
}
