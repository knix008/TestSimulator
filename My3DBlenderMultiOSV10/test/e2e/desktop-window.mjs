// Desktop steps about the program's own window, its files and its end. Every file is written under the suite's scratch folder, and no file dialog is ever
// opened: a path is given to the operators, and the folder to write into comes from `app.chooseFolder`. The program that is closed with unsaved work is a
// copy of its own, with its own profile.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Cdp, freePort, sleep, waitFor } from './cdp.mjs';

const A = 'window.__my3d';
const q = (id) => `${A}.query('[data-testid="${id}"]')`;
const slashes = (p) => p.replaceAll('\\', '/');
const lit = JSON.stringify;
/** A program that hangs never answers: that is a failure, not a wait without end. */
const within = (promise, ms, what) => { let timer; return Promise.race([promise, new Promise((_, no) => { timer = setTimeout(() => no(new Error(`no answer in ${ms / 1000} s: ${what}`)), ms); })]).finally(() => clearTimeout(timer)); };

export async function windowSteps({ step, js: ask, scratch, targets, assert, eq, exe, env }) {
  const js = (e) => within(ask(e), 30000, e.slice(0, 80));
  const home = path.join(scratch, 'window');
  fs.mkdirSync(home, { recursive: true });
  const at = (name) => slashes(path.join(home, name));
  const op = (id, props = {}) => js(`${A}.op(${lit(id)}, ${lit(props)})`);
  const press = async (id, run = js) => { await waitFor(() => run(`Boolean(${q(id)})`), 8000); await run(`${q(id)}.click()`); };
  const names = () => js(`${A}.doc.objects.map((o) => o.name)`);
  const fresh = async () => { await js(`${A}.fileSaved()`); await op('wm.new'); await waitFor(() => js(`!${A}.isDirty() && ${A}.projectPath === null && ${A}.doc.objects.length === 3`), 8000); };
  const windows = async () => (await targets()).filter((url) => /popout-dialog-window-\d/.test(url)).length;

  await step('a second window: a real one, with an area that follows the document, and it closes', async () => {
    await js(`document.querySelector('[data-testid=ws-layout]').click()`);
    await fresh();
    eq(await windows(), 0, 'none at first');
    await op('wm.window_new_main');
    await waitFor(async () => (await windows()) === 1, 10000);
    await waitFor(() => js(`(${q('area-window')}?.querySelectorAll('.area-header').length ?? 0) >= 3`), 8000);
    const seen = await js(`(() => { const root = ${q('area-window')}; const cut = [...root.querySelectorAll('.area-header')].filter((e) => e.scrollWidth > e.clientWidth + 1 && !e.querySelector('.scroll')).length; return { own: root.ownerDocument !== document, canvas: root.querySelectorAll('canvas').length, cut }; })()`);
    assert(seen.own && seen.canvas > 0, lit(seen));
    eq(seen.cut, 0, 'headers cut off');
    // The pointer over it (its moves are passed on to the main window), and a button held down in it while the scene changes.
    eq(await js(`(() => { const c = ${q('area-window')}.querySelector('canvas'); const r = c.getBoundingClientRect(); const W = c.ownerDocument.defaultView; c.dispatchEvent(new W.PointerEvent('pointermove', { bubbles: true, clientX: r.left + 7, clientY: r.bottom - 9 })); return ${A}.ctx.pointer.mouse.map(Math.round); })()`), [7, 9], 'the view under the pointer');
    const press = (type) => js(`(() => { const b = window.__held ??= ${q('area-window')}.querySelector('.props-tab'); const W = b.ownerDocument.defaultView; b.dispatchEvent(new W.PointerEvent('${type}', { bubbles: true })); })()`);
    await press('pointerdown');
    await op('mesh.primitive_torus_add');
    await waitFor(() => js(`${q('area-window')}.textContent.includes('Torus')`), 8000);
    eq(await js('window.__held.isConnected'), true, 'a button is not replaced while it is held down');
    await press('pointerup');
    await waitFor(() => js('!window.__held.isConnected'), 8000);
    await js('delete window.__held');
    await op('wm.window_close');
    await waitFor(async () => (await windows()) === 0, 8000);
    eq(await js(`Boolean(${q('area-window')})`), false, 'nothing of it is left');
  });

  await step('dialogs closed and opened in the same breath: none is left, and the program goes on', async () => {
    const dialogs = async () => (await targets()).filter((url) => url.includes('popout-dialog')).length;
    for (let i = 0; i < 12; i++) {
      await within(js(`(() => { const a = ${A}; a.closeAllDialogs(); a.op(${lit(i % 2 ? 'wm.splash_about' : 'wm.recover_auto_save')}); })()`), 10000, 'a dialog');
      // Now and then the one before is still being made when the next is asked for.
      await waitFor(() => within(js(`Boolean(${q(i % 2 ? 'dialog-close' : 'copies')})`), 10000, 'a dialog'), 10000, i % 3 ? 5 : 60);
    }
    await js(`${A}.closeAllDialogs()`);
    await waitFor(async () => (await dialogs()) === 0, 10000);
  });

  await step('full screen with F11, and back to the window it was', async () => {
    const full = () => js("window.__TAURI_INTERNALS__.invoke('plugin:window|is_fullscreen', { label: 'main' })");
    const size = () => js('[innerWidth, innerHeight]');
    const f11 = () => js("document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'F11', code: 'F11', bubbles: true, cancelable: true }))");
    const before = await size();
    eq(await full(), false, 'a window at first');
    await f11();
    await waitFor(full, 8000);
    await waitFor(() => js('Math.abs(innerWidth - screen.width) < 3 && Math.abs(innerHeight - screen.height) < 3'), 8000);
    await f11();
    await waitFor(async () => !(await full()), 8000);
    await waitFor(async () => { const now = await size(); return Math.abs(now[0] - before[0]) < 3 && Math.abs(now[1] - before[1]) < 3; }, 8000);
  });

  await step('saving: under a name, again over it, a copy, and the next number; each file opens again', async () => {
    await fresh();
    await op('mesh.primitive_torus_add');
    await op('wm.save_as_mainfile', { filepath: at('work.my3d') });
    await waitFor(() => js(`!${A}.isDirty() && ${A}.projectName === 'work.my3d'`), 8000);
    const count = (name) => JSON.parse(fs.readFileSync(path.join(home, name), 'utf8')).objects.length;
    eq(count('work.my3d'), 4, 'objects in the file');
    await op('mesh.primitive_cone_add');
    eq(await js(`${A}.isDirty()`), true, 'changed');
    await op('wm.save');
    await waitFor(() => js(`!${A}.isDirty()`), 8000);
    eq(count('work.my3d'), 5, 'saved over it');
    await op('wm.save_as_mainfile', { filepath: at('copy.my3d'), copy: true });
    await waitFor(() => fs.existsSync(path.join(home, 'copy.my3d')), 8000);
    eq(await js(`${A}.projectName`), 'work.my3d', 'a copy does not change what is being worked on');
    await op('wm.save_mainfile', { incremental: true });
    await waitFor(() => js(`${A}.projectName !== 'work.my3d'`), 8000);
    const next = await js(`${A}.projectName`);
    assert(/^work.*1\.my3d$/.test(next) && fs.existsSync(path.join(home, next)), `next number: ${next}`);
    await fresh();
    await op('wm.open_mainfile', { filepath: at('work.my3d') });
    await waitFor(() => js(`${A}.doc.objects.length === 5`), 8000);
    eq((await names()).slice(-2), ['Torus', 'Cone'], 'opened');
  });

  await step('an export of several files puts them side by side in the folder chosen', async () => {
    const folder = path.join(home, 'out');
    fs.mkdirSync(folder, { recursive: true });
    await fresh();
    await js(`(() => { const a = ${A}; a.askedFolder = 0; a.chooseFolder = async () => { a.askedFolder += 1; return ${lit(slashes(folder))}; }; })()`);
    try {
      await js(`(() => { const a = ${A}; a.doc.selected = [a.doc.objects.find((o) => o.type === 'MESH').id]; a.doc.activeId = a.doc.selected[0]; })()`);
      await op('material.new');
      await op('wm.obj_export', { export_materials: true });
      await waitFor(() => fs.readdirSync(folder).length === 2, 8000);
      eq(await js(`${A}.askedFolder`), 1, 'asked once');
      const files = fs.readdirSync(folder).sort();
      eq(files.map((f) => path.extname(f)), ['.mtl', '.obj'], 'the files');
      const obj = fs.readFileSync(path.join(folder, files[1]), 'utf8');
      assert(obj.includes(`mtllib ${files[0]}`), 'the one names the other');
      // Again: what is there is replaced only when the user says so.
      fs.writeFileSync(path.join(folder, files[1]), 'mine');
      await op('wm.obj_export', { export_materials: true });
      await press('ask-cancel');
      await sleep(300);
      eq(fs.readFileSync(path.join(folder, files[1]), 'utf8'), 'mine', 'left alone');
      await op('wm.obj_export', { export_materials: true });
      await press('ask-write');
      await waitFor(() => fs.readFileSync(path.join(folder, files[1]), 'utf8') === obj, 8000);
    } finally { await js(`(() => { delete ${A}.chooseFolder; delete ${A}.askedFolder; })()`); }
  });

  await step('a text whose file changed outside: ignored, read again, gone, and written again', async () => {
    const file = path.join(home, 'note.py');
    fs.writeFileSync(file, 'a = 1\r\n');
    await js(`document.querySelector('[data-testid=ws-scripting]').click()`);
    await js(`${A}.addTextFile({ name: 'note.py', path: ${lit(slashes(file))}, text: 'a = 1\\r\\n' }); 0`);
    const look = () => js(`(() => { const a = ${A}; return a.textFiles.check(a.doc.texts.find((x) => x.id === a.doc.activeText)); })()`);
    const body = () => js(`(() => { const a = ${A}; return a.doc.texts.find((x) => x.id === a.doc.activeText).body; })()`);
    eq(await look(), null, 'the same at first, whatever its line ends are');
    fs.writeFileSync(file, 'a = 2\n');
    eq(await look(), 'CHANGED', 'changed outside');
    await press('text-resolve-IGNORE');
    await waitFor(async () => (await look()) === null, 5000);
    eq(await body(), 'a = 1\n', 'ignored: the text stays');
    fs.writeFileSync(file, 'a = 3\n');
    eq(await look(), 'CHANGED', 'changed once more: said again');
    await press('text-resolve-RELOAD');
    await waitFor(async () => (await body()) === 'a = 3\n', 5000);
    eq(await look(), null, 'read again');
    fs.rmSync(file);
    eq(await look(), 'GONE', 'deleted outside');
    await press('text-resolve-SAVE');
    await waitFor(() => fs.existsSync(file) && fs.readFileSync(file, 'utf8') === 'a = 3\n', 5000);
    eq(await look(), null, 'written again');
  });

  await step('auto-save keeps a copy of unsaved work, and Recover brings it back', async () => {
    await js(`document.querySelector('[data-testid=ws-layout]').click()`);
    await fresh();
    eq(await js(`${A}.autoSave()`), false, 'nothing to keep when nothing changed');
    await op('mesh.primitive_monkey_add');
    const kept = await names();
    eq(await js(`${A}.autoSave()`), true, 'a copy is kept');
    const key = await js(`${A}.keptCopies().then((list) => list.filter((x) => x.key.startsWith('auto-')).sort((a, b) => b.time - a.time)[0].key)`);
    await fresh();
    await op('wm.recover_auto_save');
    await press(`copy-${key}`);
    await waitFor(() => js(`${A}.doc.objects.length === ${kept.length}`), 8000);
    eq(await names(), kept, 'the objects are back');
    eq(await js(`${A}.isDirty()`), true, 'and still to be saved');
    await js(`${A}.closeAllDialogs(); ${A}.fileSaved()`);
  });

  /** A copy of the program with a config folder of its own: returns what starts it once, looks, and closes it again. */
  const programIn = (own) => {
    const marker = path.join(own, 'config', 'install-language');
    fs.mkdirSync(path.dirname(marker), { recursive: true });
    // One run of the program: the language it shows, then (optionally) the language button and a reload.
    const run = async (chosen, { change = false, reset = false, act = null, args = [] } = {}) => {
      if (reset) fs.writeFileSync(path.join(own, 'config', 'install-reset'), '123');
      if (chosen) fs.writeFileSync(marker, chosen);
      const port = await freePort();
      const child = spawn(exe, args, { stdio: 'ignore', env: { ...env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`, WEBVIEW2_USER_DATA_FOLDER: path.join(own, 'webview'), MY3DBLENDER_CONFIG_DIR: path.join(own, 'config'), MY3DBLENDER_LOCK_DIR: path.join(own, 'lock') } });
      const ended = new Promise((done) => { child.on('exit', done); });
      const gone = ended.then(() => { throw new Error('the program has ended'); });
      gone.catch(() => {});
      try {
        const page = await waitFor(async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((x) => x.type === 'page' && /localhost/.test(x.url)), 60000, 300);
        const cdp = await new Cdp(page.webSocketDebuggerUrl).open();
        await cdp.send('Runtime.enable');
        const ask = (e) => within(Promise.race([cdp.evaluate(e), gone]), 20000, e.slice(0, 80));
        const shown = async () => {
          await waitFor(() => ask(`Boolean(${A}?.doc && ${A}.query)`), 30000);
          return ask(`[document.documentElement.lang, document.querySelector('[data-testid=language]').title === '한국어' ? 'en' : 'ko', JSON.parse(localStorage.getItem('my3d.settings') ?? '{}').language]`);
        };
        const result = [await shown(), fs.existsSync(marker)];
        if (change) {
          await ask(`document.querySelector('[data-testid=language]').click(); window.__old = true; setTimeout(() => location.reload(), 300)`);
          await waitFor(() => ask('!window.__old').catch(() => false), 15000);
          result.push(await shown());
        }
        if (act) result.push(await ask(act));
        await sleep(800);
        await ask("void document.querySelector('[data-testid=win-close]').click()").catch(() => {});
        await Promise.race([ended, sleep(10000)]);
        cdp.close();
        return result;
      } finally { child.kill(); await sleep(500); }
    };
    return run;
  };

  await step('the first start after installing: the language chosen in the installer, and preferences back to their defaults', async () => {
    const run = programIn(path.join(scratch, 'installed'));
    eq(await run('en'), [['en', 'en', 'en'], false], 'English chosen');
    eq((await run(null))[0], ['en', 'en', 'en'], 'and it stays at the next start');
    eq(await run('ko'), [['ko', 'ko', 'ko'], false], 'installed again in Korean over the kept settings');
    eq(await run('en', { change: true }), [['en', 'en', 'en'], false, ['ko', 'ko', 'ko']], 'the user changes it: a reload does not bring the installer language back');
    const look = `(() => { const s = ${A}.settings; const kept = JSON.parse(localStorage.getItem('my3d.settings')); return [s.theme, kept.theme, s.undoSteps, s.clipPresets?.mine ?? null, localStorage.getItem('my3d.recent')]; })()`;
    const mine = await run(null, { act: `(() => { Object.assign(${A}.settings, { theme: 'nord', undoSteps: 8, clipPresets: { mine: 1 } }); ${A}.saveSettings(); localStorage.setItem('my3d.recent', '["C:/a.my3d"]'); return ${look}; })()` });
    eq(mine[2], ['nord', 'nord', 8, 1, '["C:/a.my3d"]'], 'settings of the user');
    eq((await run(null, { act: look }))[2], mine[2], 'an ordinary start keeps them');
    eq(await run('en', { reset: true, act: look }), [['en', 'en', 'en'], false, ['studio', 'studio', 64, 1, '["C:/a.my3d"]']], 'installed again, data kept: preferences reset, own presets and recent files stay');
  });

  await step('the tutorial question comes on the start screen only: not in the workspace, and not over a file opened at the start', async () => {
    const run = programIn(path.join(scratch, 'asking'));
    const file = at('asked.my3d');
    // Long enough for the question to come; then whether it is there, and whether the start screen is.
    const look = `await new Promise((r) => setTimeout(r, 2500)); return [Boolean(${A}.query('[data-testid="tutorial-ask"]')), document.querySelector('[data-testid=start-screen]').style.display !== 'none'];`;
    const start = async (more = '', args = []) => (await run(null, { args, act: `(async () => { ${look.replace('return', 'const seen =')} ${more}; return seen; })()` }))[2];
    eq(await start(`await ${A}.op('wm.save_as_mainfile', { filepath: ${lit(file)} })`), [true, true], 'the start screen asks');
    eq(await start(`${A}.settings.showStart = false; ${A}.saveSettings()`, [file]), [false, false], 'opened with a file');
    eq(await start(), [false, false], 'the start screen is switched off');
  });

  await step('quitting with unsaved work asks: cancel stays, save writes the file, and not saving leaves it as it was', async () => {
    const own = path.join(scratch, 'second');
    const running = new Set();
    const start = async () => {
      const port = await freePort();
      const child = spawn(exe, [], { stdio: 'ignore', env: { ...env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`, WEBVIEW2_USER_DATA_FOLDER: path.join(own, 'webview'), MY3DBLENDER_CONFIG_DIR: path.join(own, 'config'), MY3DBLENDER_LOCK_DIR: path.join(own, 'lock') } });
      running.add(child);
      const p = { code: null };
      child.on('exit', (code) => { p.code = code ?? 0; running.delete(child); });
      const page = await waitFor(async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((x) => x.type === 'page' && /localhost/.test(x.url)), 60000, 300);
      const cdp = await new Cdp(page.webSocketDebuggerUrl).open();
      await cdp.send('Runtime.enable');
      const gone = new Promise((_, no) => { child.on('exit', () => no(new Error('the program has ended'))); });
      gone.catch(() => {});
      p.js = (e) => within(Promise.race([cdp.evaluate(e), gone]), 20000, e.slice(0, 80));
      p.end = async () => { await waitFor(() => p.code !== null, 15000, 200); cdp.close(); eq(p.code, 0, 'exit code'); };
      p.close = () => p.js("void document.querySelector('[data-testid=win-close]').click()");
      await waitFor(() => p.js(`Boolean(${A}?.doc && ${A}.query)`), 30000);
      await waitFor(() => p.js('!document.hidden'), 20000);
      await sleep(600);
      await p.js(`${A}.closeAllDialogs(); ${A}.hideStart()`);
      return p;
    };
    const count = () => JSON.parse(fs.readFileSync(path.join(home, 'quit.my3d'), 'utf8')).objects.length;
    const add = (p, id) => p.js(`${A}.op(${lit(id)})`);
    const answer = (p, id) => press(id, p.js).catch((error) => { if (p.code === null) throw error; });
    try {
      let p = await start();
      await p.js(`${A}.op('wm.save_as_mainfile', { filepath: ${lit(at('quit.my3d'))} })`);
      await waitFor(() => p.js(`${A}.projectName === 'quit.my3d' && !${A}.isDirty()`), 8000);
      eq(count(), 3, 'saved');
      await add(p, 'mesh.primitive_torus_add');
      await p.close();
      await answer(p, 'ask-cancel');
      await sleep(600);
      eq([p.code, count(), await p.js(`${A}.doc.objects.length`)], [null, 3, 4], 'cancel: still running, nothing written');
      await p.close();
      await answer(p, 'ask-save');
      await p.end();
      eq(count(), 4, 'save: written, then closed');
      // The next time it starts, the last session can be brought back.
      p = await start();
      await p.js(`${A}.op('wm.recover_last_session')`);
      await waitFor(() => p.js(`${A}.doc.objects.some((o) => o.name === 'Torus')`), 8000);
      await add(p, 'mesh.primitive_cone_add');
      await p.close();
      await answer(p, 'ask-discard');
      await p.end();
      eq(count(), 4, 'not saving: the file is as it was');
    } finally { for (const child of running) child.kill(); }
  });
  await fresh();
}
