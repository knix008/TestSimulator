// E2E for the package "remote": a presenter remote (USB pointer) is a HID keyboard + mouse, so its
// buttons are sent here as real CDP key events (Input.dispatchKeyEvent, autoRepeat for a held
// button) and its pointer as real mouse / wheel events. Covers the default keys in the show,
// F5 / Shift+F5 in the editor and as the start-stop button, held-key debounce, media / volume keys,
// the laser gesture, wheel advance, Settings › Presenter Remote (Learn with real clicks + a key
// press, Clear, test box, reset) and the presenter view.
import { launch, page, sleep } from './cdp.mjs';

const ok = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

const HELPERS = `
window.__rm = {
  rect(sel) { const el = typeof sel === 'string' ? document.querySelector(sel) : sel; this.last = el; if (!el) return null; el.scrollIntoView?.({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, w: r.width, h: r.height }; },
  async l() { return import('/js/show/launch.js'); },
};
1`;

export async function run(url, test) {
  const b = await launch({ width: 1500, height: 950 });
  let p;
  try {
    p = await page(b);
    await p.goto(url);
    await p.eval(`localStorage.clear(); localStorage.setItem('msm.settings', JSON.stringify({ welcomeSeen: true, showStart: false, lang: 'en', autosaveMin: 0, autoSave: false })); Storage.prototype.setItem = () => {}; 1`);
    await p.goto(url);
    const E = (expr) => p.eval(expr);
    const errorsSince = () => { const e = p.errors.filter((x) => !/favicon|help\/.*\.md|11434|ERR_CONNECTION_REFUSED|Permissions check failed|fullscreen/i.test(x)); p.errors.length = 0; return e; };
    const noErrors = () => { const e = errorsSince(); ok(!e.length, `page errors:\n${e.join('\n')}`); };
    const mouse = (type, x, y, extra = {}) => p.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' || type === 'mouseWheel' ? 'none' : 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: type === 'mouseMoved' || type === 'mouseWheel' ? 0 : 1, ...extra });
    const click = async (x, y) => { await mouse('mouseMoved', x, y); await mouse('mousePressed', x, y); await sleep(40); await mouse('mouseReleased', x, y); await sleep(200); };
    // measure, then click only when the element really is under the pointer
    const clickQ = async (sel, what) => {
      for (let i = 0; i < 20; i++) {
        const r = await E(`__rm.rect(${JSON.stringify(sel)})`);
        ok(r || i < 19, `not found: ${what}`);
        await sleep(i ? 120 : 60);
        const hit = await E(`(() => { const el = __rm.last; if (!el || !el.isConnected) return null; const b = el.getBoundingClientRect(); const x = b.left + b.width / 2, y = b.top + b.height / 2; const h = document.elementFromPoint(x, y); return h && (h === el || el.contains(h)) ? { cx: x, cy: y } : null; })()`);
        if (r && hit && Math.abs(hit.cx - r.cx) < 1 && Math.abs(hit.cy - r.cy) < 1) { await click(hit.cx, hit.cy); return; }
      }
      throw new Error(`could not click ${what}`);
    };
    const MOD = { alt: 1, ctrl: 2, meta: 4, shift: 8 };
    const VK = { PageDown: 34, PageUp: 33, ArrowRight: 39, ArrowLeft: 37, Home: 36, End: 35, Escape: 27, Enter: 13, F5: 116, F7: 118, F9: 120, '.': 190, ',': 188, Tab: 9, MediaTrackNext: 176, MediaTrackPrevious: 177, MediaPlayPause: 179, AudioVolumeDown: 174, AudioVolumeUp: 175 };
    const vk = (k) => VK[k] ?? (k.length === 1 ? k.toUpperCase().charCodeAt(0) : undefined);
    const down = (k, code, mods = 0, autoRepeat = false) => p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, modifiers: mods, windowsVirtualKeyCode: vk(k), autoRepeat });
    const up = (k, code, mods = 0) => p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, modifiers: mods, windowsVirtualKeyCode: vk(k) });
    /** one press of a remote button */
    const press = async (k, code = k, mods = 0, wait = 300) => { await down(k, code, mods); await up(k, code, mods); await sleep(wait); };
    /** a held button: key down, then auto-repeat every 33 ms for ms, then up */
    const hold = async (k, code, ms) => { await down(k, code); const t0 = Date.now(); while (Date.now() - t0 < ms) { await sleep(33); await down(k, code, 0, true); } await up(k, code); await sleep(300); };
    const eng = (expr) => E(`(async () => { const l = await __rm.l(); const e = l.activeEngine(); return e ? (${expr}) : null; })()`);
    const showing = () => E('!!document.getElementById("inline-show")');
    const endShow = async () => { if (await showing()) { await E(`__rm.l().then((l) => l.sendShowCommand({ cmd: 'end' }))`); await sleep(500); } if (await E('!!document.querySelector(".dialog-overlay.visible")')) await E('document.querySelectorAll(".dialog-overlay.visible .dialog-close-btn").forEach((x) => x.click())'); };
    const focusEditor = async () => { await E('document.activeElement?.blur?.(); __msm.store.select([]); 1'); };
    const setRemote = (obj) => E(`__msm.settings.set('remote', ${obj === null ? 'null' : JSON.stringify(obj)}); 1`);
    /** a case starts with no show, no dialog and the default remote settings (a failed case leaves none behind) */
    const fresh = async () => { await endShow(); await setRemote(null); await focusEditor(); };

    await test('setup', 'boot, a deck of 12 slides; slide 2 has one click build', async () => {
      await p.waitFor('document.body.dataset.ready === "1"', 20000);
      await sleep(300);
      await E(HELPERS);
      if (!(await E('!!__msm.store.doc'))) await E('__msm.run("new")');
      await p.waitFor('!!__msm.store.doc', 8000);
      await E('document.querySelectorAll(".dialog-overlay.visible .dialog-close-btn").forEach((b) => b.click()); 1');
      await E(`(async () => {
        const M = await import('/js/core/model.js');
        for (let i = 0; i < 11; i++) __msm.run('newSlide');
        __msm.store.change('remote test', (d) => {
          d.slides.forEach((s, i) => { s.transition = { ...s.transition, effect: 'none' }; s.animations = []; s.elements = s.elements.filter((x) => !x.placeholder || x.placeholder === 'title'); });
          const el = M.makeElement('shape', { x: 200, y: 200, w: 200, h: 120 });
          d.slides[1].elements.push(el);
          d.slides[1].animations.push({ id: 'rmA', target: el.id, kind: 'entrance', effect: 'appear', start: 'click', duration: 0.2, delay: 0 });
        });
        __msm.store.goto(__msm.store.doc.slides[0].id);
      })()`);
      ok(await E('__msm.store.doc.slides.length') === 12, 'twelve slides');
      noErrors();
    });

    await test('editor', '[F:RMT-003] editor: Page Down / Page Up move between slides, but not while typing in a text box', async () => {
      await fresh();
      await focusEditor();
      await press('PageDown');
      ok(await E('__msm.store.slideIndex') === 1, 'Page Down → slide 2');
      await press('PageUp');
      ok(await E('__msm.store.slideIndex') === 0, 'Page Up → slide 1');
      const tid = await E('__msm.store.slide.elements.find((x) => x.text)?.id || null');
      ok(tid, 'a text placeholder');
      await E(`(async () => { const { canvas } = await import('/js/editor/canvas.js'); canvas.beginEdit(${JSON.stringify(tid)}); })()`);
      await sleep(200);
      await press('PageDown');
      ok(await E('__msm.store.slideIndex') === 0, 'typing: Page Down stays in the text');
      await E(`import('/js/editor/canvas.js').then(({ canvas }) => canvas.endEdit())`);
      await sleep(150);
      noErrors();
    });

    await test('keys', '[F:RMT-002] [F:RMT-003] default remote keys in the show: F5 starts, Page Down runs the build then the next slide, Page Up, . / B black, W / , white, Home / End, Tab, Esc ends', async () => {
      await fresh();
      await focusEditor();
      await press('F5', 'F5', 0, 700);
      ok(await showing(), 'F5 starts the show');
      ok(await eng('e.index') === 0, 'from the first slide');
      await press('PageDown');
      ok(await eng('e.index') === 1, `Page Down → slide 2 (${await eng('e.index')})`);
      await press('PageDown');
      ok(await eng('e.index + ":" + e.step') === '1:1', `the click build runs first (${await eng('e.index + ":" + e.step')})`);
      await press('PageDown');
      ok(await eng('e.index') === 2, 'then the next slide');
      await press('PageUp');
      ok(await eng('e.index') === 1, 'Page Up → back');
      await press('.', 'Period');
      ok(await eng('e.mode') === 'black', '"." black screen');
      await press('.', 'Period');
      ok(await eng('e.mode') === null, '"." again: back');
      await press('b', 'KeyB');
      ok(await eng('e.mode') === 'black', 'B black screen');
      await press('w', 'KeyW');
      ok(await eng('e.mode') === 'white', 'W white screen');
      await press(',', 'Comma');
      ok(await eng('e.mode') === null, '"," white off');
      await press('End');
      ok(await eng('e.index') === 11, 'End → last');
      await press('Home');
      ok(await eng('e.index') === 0, 'Home → first');
      await press('Tab');
      ok(await eng('e.index') === 1, 'Tab → next');
      await press('Tab', 'Tab', MOD.shift);
      ok(await eng('e.index') === 0, 'Shift+Tab → previous');
      await press('ArrowRight'); await press('ArrowLeft');
      ok(await eng('e.index') === 0, 'arrows');
      await press('Escape');
      ok(!(await showing()), 'Esc ends the show');
      noErrors();
    });

    await test('keys', '[F:RMT-003] Shift+F5 starts from the current slide; the start-stop button (F5 / Shift+F5) ends a running show', async () => {
      await fresh();
      await E('__msm.store.goto(__msm.store.doc.slides[3].id)');
      await focusEditor();
      await press('F5', 'F5', MOD.shift, 700);
      ok(await showing(), 'Shift+F5 starts');
      ok(await eng('e.index') === 3, `from slide 4 (${await eng('e.index')})`);
      await press('F5', 'F5', 0, 500);
      ok(!(await showing()), 'F5 in the show ends it (the start / stop button)');
      ok(await E('__msm.store.slideIndex') === 3, 'back on the slide where it ended');
      await press('F5', 'F5', 0, 700);
      ok(await showing(), 'and starts again');
      await press('F5', 'F5', MOD.shift, 500);
      ok(!(await showing()), 'Shift+F5 ends it too');
      noErrors();
    });

    await test('repeat', '[F:RMT-004] a held Page Down (auto-repeat key events) advances once per repeat window instead of racing through the deck', async () => {
      await fresh();
      await setRemote({ repeatMs: 600 });
      await E('__msm.store.goto(__msm.store.doc.slides[2].id)');
      await focusEditor();
      await press('F5', 'F5', MOD.shift, 700);
      ok(await eng('e.index') === 2, 'at slide 3');
      const t0 = Date.now();
      await hold('PageDown', 'PageDown', 1300);
      const held = Date.now() - t0 - 300;
      const moved = (await eng('e.index')) - 2;
      const most = Math.floor(held / 600) + 1;
      ok(moved >= 2 && moved <= most, `held ${held} ms → ${moved} slides (1 + one per 600 ms, at most ${most}; ~40 repeats were sent)`);
      await endShow();
      await setRemote({ repeatMs: 0 });   // a show takes the settings it starts with
      await E('__msm.store.goto(__msm.store.doc.slides[2].id)');
      await focusEditor();
      await press('F5', 'F5', MOD.shift, 700);
      await hold('PageDown', 'PageDown', 200);
      ok((await eng('e.index')) - 2 >= 3, `repeat window 0 → every repeat advances (${(await eng('e.index')) - 2})`);
      await endShow();
      await setRemote(null);
      noErrors();
    });

    await test('media', '[F:RMT-005] media keys: next / previous track move, play/pause; volume keys only when switched on', async () => {
      await fresh();
      await E('__msm.store.goto(__msm.store.doc.slides[4].id)');
      await focusEditor();
      await press('F5', 'F5', MOD.shift, 700);
      await press('MediaTrackNext');
      ok(await eng('e.index') === 5, 'next track → next slide');
      await press('MediaTrackPrevious');
      ok(await eng('e.index') === 4, 'previous track → previous slide');
      await press('MediaPlayPause');
      ok(await showing(), 'play/pause keeps the show');
      await press('AudioVolumeDown');
      ok(await eng('e.index') === 4, 'volume keys off by default');
      await setRemote({ volumeKeys: true });
      await endShow();
      await press('F5', 'F5', MOD.shift, 700);
      await press('AudioVolumeDown');
      ok(await eng('e.index') === 5, 'volume down → next when switched on');
      await press('AudioVolumeUp');
      ok(await eng('e.index') === 4, 'volume up → previous');
      await setRemote({ mediaKeys: false });
      await endShow();
      await press('F5', 'F5', MOD.shift, 700);
      await press('MediaTrackNext');
      ok(await eng('e.index') === 4, 'media keys off');
      await endShow();
      await setRemote(null);
      noErrors();
    });

    await test('gesture', '[F:RMT-006] laser gesture: holding "." toggles the laser (no black screen); a short press is still the black screen; double press variant', async () => {
      await fresh();
      await setRemote({ gesture: 'long', gestureAction: 'black', holdMs: 600 });
      await E('__msm.store.goto(__msm.store.doc.slides[0].id)');
      await focusEditor();
      await press('F5', 'F5', 0, 700);
      await hold('.', 'Period', 900);
      ok(await eng('e.tool') === 'laser', `held "." → laser (${await eng('e.tool')})`);
      ok(await eng('e.mode') === null, 'no black screen');
      await hold('.', 'Period', 900);
      ok(await eng('e.tool') === null, 'held again → laser off');
      await press('.', 'Period');
      ok(await eng('e.mode') === 'black', 'short press → black screen (on release)');
      await press('.', 'Period');
      await endShow();
      // the widest double-press window: a busy machine may handle the second key a few hundred ms late
      await setRemote({ gesture: 'double', gestureAction: 'black', doubleMs: 1000 });
      await press('F5', 'F5', 0, 700);
      // the show must be up and taking keys before the two quick presses (a busy machine starts it later)
      for (let i = 0; i < 40 && !(await eng('e.index === 0 && !e.busy')); i++) await sleep(100);
      await sleep(250);
      await down('.', 'Period'); await up('.', 'Period'); await sleep(90); await down('.', 'Period'); await up('.', 'Period'); await sleep(1300);
      ok(await eng('e.tool') === 'laser' && (await eng('e.mode')) === null, 'double press → laser');
      await press('.', 'Period', 0, 1400);
      ok(await eng('e.mode') === 'black', 'single press → black after the double-press window');
      await endShow();
      await setRemote(null);
      noErrors();
    });

    await test('pointer', '[F:RMT-007] air-mouse pointer: a burst of wheel events moves one slide per window; moving shows the pointer and the laser', async () => {
      await fresh();
      await setRemote({ repeatMs: 500 });
      await E('__msm.store.goto(__msm.store.doc.slides[2].id)');   // past the slide with the click build
      await focusEditor();
      await press('F5', 'F5', MOD.shift, 700);
      const st = await E('__rm.rect("#inline-show .show-stage") || __rm.rect("#inline-show")');
      ok(st, 'show stage');
      for (let i = 0; i < 8; i++) { await mouse('mouseWheel', st.cx, st.cy, { deltaX: 0, deltaY: 120 }); await sleep(30); }
      await sleep(300);
      ok(await eng('e.index') === 3, `one burst → one slide (${await eng('e.index')})`);
      await sleep(400);
      await mouse('mouseWheel', st.cx, st.cy, { deltaX: 0, deltaY: 120 }); await sleep(300);
      ok(await eng('e.index') === 4, 'the next turn → the next slide');
      await sleep(400);
      await mouse('mouseWheel', st.cx, st.cy, { deltaX: 0, deltaY: -120 }); await sleep(600);
      await mouse('mouseWheel', st.cx, st.cy, { deltaX: 0, deltaY: -120 }); await sleep(300);
      ok(await eng('e.index') === 2, `wheel up → back (${await eng('e.index')})`);
      await mouse('mouseMoved', st.cx - 50, st.cy); await mouse('mouseMoved', st.cx, st.cy); await sleep(150);
      ok(await E('getComputedStyle(document.getElementById("inline-show")).cursor') !== 'none', 'moving shows the pointer');
      await press('l', 'KeyL');
      ok(await eng('e.tool') === 'laser', 'L → laser');
      await mouse('mouseMoved', st.cx + 40, st.cy + 10); await mouse('mouseMoved', st.cx + 60, st.cy + 20); await sleep(150);
      ok(await eng('e.laser.style.display') === 'block', 'the laser follows the pointer');
      await press('l', 'KeyL');
      await setRemote({ wheel: false });
      await endShow();
      await focusEditor();
      await press('F5', 'F5', MOD.shift, 700);
      await mouse('mouseWheel', st.cx, st.cy, { deltaX: 0, deltaY: 120 }); await sleep(400);
      ok(await eng('e.index') === 2, 'wheel advance off');
      await endShow();
      await setRemote(null);
      noErrors();
    });

    await test('settings', '[F:RMT-001] Settings › Presenter Remote: Learn by real clicks + a key press stores the key, the test box shows key → action, Clear, the learned key works in the show, reset', async () => {
      await fresh();
      await setRemote(null);
      await focusEditor();
      await E('__msm.run("remoteSettings")');
      await p.waitFor('!!document.querySelector(".dialog-overlay.visible .rmt-enabled")', 8000);
      await sleep(300);
      ok(await E('document.querySelector(".dialog-overlay.visible .dlg-tab.active")?.textContent.includes("Presenter Remote")'), 'opens on its tab');
      // the buttons and their keys are the next tab (Buttons and Actions)
      await clickQ('.set-tab[data-tab=remoteKeys]', 'Buttons and Actions tab');
      await p.waitFor('!!document.querySelector(".dialog-overlay.visible .rmt-actions")', 8000);
      ok(await E('document.querySelectorAll(".rmt-action").length') === 13, 'every action listed');
      ok(await E('[...document.querySelectorAll(".rmt-keys[data-action=next] .rmt-key")].map((x) => x.dataset.token).includes("PageDown")'), 'Page Down listed for Next');
      // one-line labels, icons on every button
      ok(await E('[...document.querySelectorAll(".rmt-learn, .rmt-clear, .rmt-reset")].every((b) => b.querySelector("svg") && b.getBoundingClientRect().height < 40)'), 'buttons: icon + one line');
      await clickQ('.rmt-learn[data-action="black"]', 'Learn (Black Screen)');
      ok(await E('document.querySelector(".rmt-learn[data-action=black]").classList.contains("on")'), 'listening');
      await press('F7', 'F7');
      ok(await E('[...document.querySelectorAll(".rmt-keys[data-action=black] .rmt-key")].some((x) => x.dataset.token === "F7")'), 'F7 chip in the Black Screen row');
      ok(await E('__msm.settings.get("remote").keys.black.includes("F7")'), 'stored in the settings');
      // learning a key that another action has moves it
      await clickQ('.rmt-learn[data-action="first"]', 'Learn (First Slide)');
      await press('F9', 'F9');
      await clickQ('.rmt-learn[data-action="start"]', 'Learn (Start)');
      await press('F9', 'F9');
      ok(await E('JSON.stringify([__msm.settings.get("remote").keys.first.includes("F9"), __msm.settings.get("remote").keys.start.includes("F9")])') === '[false,true]', 'F9 moved from First Slide to Start');
      // Esc can be learned (a remote's stop button) without closing the window
      await clickQ('.rmt-learn[data-action="pause"]', 'Learn (Play / Pause)');
      await press('Escape');
      ok(await E('!!document.querySelector(".dialog-overlay.visible .rmt-actions")'), 'Esc learned, the window stays');
      ok(await E('__msm.settings.get("remote").keys.pause.includes("Escape") && !__msm.settings.get("remote").keys.end.includes("Escape")'), 'Esc → Play / Pause');
      await clickQ('.rmt-key[data-token="Escape"] .rmt-key-del', 'remove Esc');
      await clickQ('.rmt-learn[data-action="end"]', 'Learn (End)');
      await press('Escape');
      ok(await E('__msm.settings.get("remote").keys.end.includes("Escape") && !__msm.settings.get("remote").keys.pause.includes("Escape")'), 'Esc back on End');
      // test box
      await clickQ('.rmt-test', 'test box');
      await press('PageDown');
      ok(await E('document.querySelector(".rmt-test-key").textContent') === 'Page Down' && (await E('document.querySelector(".rmt-test-action").textContent')) === 'Next', 'test: Page Down → Next');
      await press('F7', 'F7');
      ok(await E('document.querySelector(".rmt-test-action").textContent') === 'Black Screen', 'test: F7 → Black Screen');
      await press('Escape');
      ok(await E('!!document.querySelector(".dialog-overlay.visible .rmt-actions")'), 'Esc in the test box does not close the window');
      ok(await E('document.querySelector(".rmt-test-action").textContent') === 'End Show', 'test: Esc → End Show');
      // Clear
      await clickQ('.rmt-clear[data-action="eraseInk"]', 'Clear (Erase All Ink)');
      ok(await E('__msm.settings.get("remote").keys.eraseInk.length') === 0 && await E('!!document.querySelector(".rmt-keys[data-action=eraseInk] .rmt-nokey")'), 'cleared');
      await E('document.querySelector(".dialog-overlay.visible .dialog-close-btn").click()');
      await sleep(300);
      // the learned keys in the editor and the show
      await focusEditor();
      await E('__msm.store.goto(__msm.store.doc.slides[2].id)');
      await press('F9', 'F9', 0, 700);
      ok(await showing() && (await eng('e.index')) === 0, 'learned F9 starts the show from the beginning (editor)');
      await press('F7', 'F7');
      ok(await eng('e.mode') === 'black', 'learned F7 → black screen in the show');
      await press('F7', 'F7');
      await press('F9', 'F9', 0, 500);
      ok(!(await showing()), 'F9 (start / stop) ends it');
      // reset
      await E('__msm.run("remoteSettings")');
      await p.waitFor('!!document.querySelector(".dialog-overlay.visible .rmt-enabled")', 8000);
      await clickQ('.set-tab[data-tab=remoteKeys]', 'Buttons and Actions tab');
      await p.waitFor('!!document.querySelector(".dialog-overlay.visible .rmt-actions")', 8000);
      await clickQ('.rmt-reset', 'Reset to Defaults');
      await sleep(300);
      ok(await E('__msm.settings.get("remote")') === null && !(await E('[...document.querySelectorAll(".rmt-keys[data-action=black] .rmt-key")].some((x) => x.dataset.token === "F7")')), 'defaults back');
      // remote off: a learned key does nothing
      await clickQ('.set-tab[data-tab=remote]', 'Presenter Remote tab');
      await clickQ('.rmt-enabled input', 'Use a Presenter Remote');
      ok(await E('__msm.settings.get("remote").enabled') === false, 'switched off');
      await E('document.querySelector(".dialog-overlay.visible .dialog-close-btn").click()');
      await sleep(300);
      await focusEditor();
      await press('F5', 'F5', 0, 700);
      ok(await showing(), 'F5 (the command) still starts the show');
      await press('Tab');
      ok(await showing() && (await eng('e.index')) === 0, 'remote off: its Tab mapping is gone');
      await endShow();
      await setRemote(null);
      noErrors();
    });

    await test('presenter', '[F:RMT-008] presenter view: the remote\'s keys pressed there drive the audience show; a button forwarded from the main window', async () => {
      await fresh();
      await setRemote(null);
      await E('__msm.store.goto(__msm.store.doc.slides[0].id)');
      await p.send('Runtime.evaluate', { expression: `import('/js/show/launch.js').then((l) => l.startShow({ from: 0, presenter: true }))`, userGesture: true, awaitPromise: true });
      await sleep(2000);
      const pv = await page(b, /presenter\.html/);
      try {
        await pv.waitFor('!!document.querySelector("#pv-current .slide")', 10000);
        const pk = async (k, code = k) => { await pv.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk(k) }); await pv.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk(k) }); await sleep(400); };
        await pk('PageDown');
        ok(await eng('e.index') === 1, `presenter Page Down → audience slide 2 (${await eng('e.index')})`);
        await pk('.', 'Period');
        ok(await eng('e.mode') === 'black', 'presenter "." → black');
        await pk('.', 'Period');
        await pk('MediaTrackPrevious');
        ok(await eng('e.index') === 0, 'presenter previous track → back');
      } finally { pv.close(); }
      await E(`__rm.l().then((l) => l.sendShowCommand({ cmd: 'remote', action: 'next' }))`); await sleep(300);
      ok(await eng('e.index') === 1, 'a remote action forwarded as a show command');
      await E(`__rm.l().then((l) => l.sendShowCommand({ cmd: 'remote', action: 'end' }))`); await sleep(500);
      ok(!(await showing()), 'End forwarded');
      await endShow();
      noErrors();
    });
  } finally {
    try { p?.close(); } catch { /* */ }
    await b.close();
  }
}
