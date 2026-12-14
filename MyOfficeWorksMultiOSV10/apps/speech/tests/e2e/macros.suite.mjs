// E2E for the 'macros' package (Developer menu): the Developer menu, the Macros dialog
// (Create / Run / Delete), the macro editor (typing BASIC and JavaScript, Run, MsgBox answered with the
// mouse, breakpoints from the gutter, Step Into, Locals, Immediate window, compile errors with line),
// Record Macro (real edits → code → replay), the security message bar for a .pptm with macros
// (Enable Content), Macro Security levels and the time limit, Action Settings › Run macro in the
// slide show, and the macro-project prompt when saving a deck with macros as .pptx.
// The macros run in the sandbox Web Worker of the real page. Real mouse clicks over CDP.
import { launch, page, sleep } from './cdp.mjs';

const ok = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

export async function run(url, runTest) {
  const b = await launch({ width: 1600, height: 1000 });
  let p;
  try {
    p = await page(b);
    await p.goto(url);
    await p.eval(`localStorage.clear(); localStorage.setItem('msm.settings', JSON.stringify({ welcomeSeen: true, lang: 'en', autosaveMin: 0 })); Storage.prototype.setItem = () => {}; 1`);
    await p.goto(url);
    const E = (expr) => p.eval(expr);
    const errorsSince = () => { const e = p.errors.filter((x) => !/favicon|help\/.*\.md|11434|ERR_CONNECTION_REFUSED/.test(x)); p.errors.length = 0; return e; };
    const noErrors = () => { const e = errorsSince(); ok(!e.length, `page errors:\n${e.join('\n')}`); };
    const mouse = (type, x, y, buttons = 0, extra = {}) => p.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : (extra.button || 'left'), buttons, clickCount: type === 'mouseMoved' ? 0 : 1, ...extra });
    const click = async (x, y, wait = 250) => { await mouse('mouseMoved', x, y); await mouse('mousePressed', x, y, 1); await sleep(40); await mouse('mouseReleased', x, y, 0); await sleep(wait); };
    const rect = (sel) => E(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return r.width ? { cx: r.left + r.width / 2, cy: r.top + r.height / 2, x: r.left, y: r.top, w: r.width, h: r.height } : null; })()`);
    const clickSel = async (sel, wait) => { await p.waitFor(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return !!e && e.getBoundingClientRect().width > 0; })()`, 8000); await E(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: 'center' }); 1`); await sleep(60); const r = await rect(sel); await click(r.cx, r.cy, wait); };
    const visible = (id) => E(`!!document.querySelector('#${id}-overlay.visible')`);
    const dlgBtn = async (dlgId, text) => {
      const sel = `#${dlgId}-overlay.visible .dialog-footer button`;
      await p.waitFor(`!!document.querySelector(${JSON.stringify(`#${dlgId}-overlay.visible`)})`, 8000);
      await sleep(150);
      const r = await E(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.textContent.trim() === ${JSON.stringify(text)}); if (!b) return null; const q = b.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; })()`);
      ok(r, `button "${text}" in ${dlgId}: ${await E(`[...document.querySelectorAll(${JSON.stringify(sel)})].map((b) => b.textContent.trim()).join('|')`)}`);
      await click(r.x, r.y, 400);
    };
    const macBtn = (scope, id) => clickSel(`${scope} [data-mac="${id}"]`, 300);
    const typeCode = async (code) => {
      // the editor's textarea: select all, then type like a user (insertText)
      await clickSel('#mac-editor-overlay .mac-ta', 150);
      await E(`(() => { const ta = document.querySelector('#mac-editor-overlay .mac-ta'); ta.focus(); ta.select(); return 1; })()`);
      await p.type(code);
      await sleep(500);
    };
    const output = () => E(`[...document.querySelectorAll('#mac-editor-overlay .mac-out-line')].map((l) => l.textContent).join('\\n')`);
    const title = () => E(`(() => { const s = __msm.store.doc.slides[0]; const t = s.elements.find((e) => e.placeholder === 'title'); return t.text.paragraphs.map((p) => p.runs.map((r) => r.text).join('')).join('\\n'); })()`);
    const pickMenu = async (menuId, label) => {
      for (let i = 0; i < 4; i++) {
        await E(`(document.getElementById('menubar-${menuId}') ? (document.getElementById('menubar-${menuId}').dispatchEvent(new MouseEvent('mousedown', { bubbles: true })), 1) : import('/js/editor/menubarFit.js').then((f) => (f.openMenuById('${menuId}'), 1))); 1`);
        await sleep(250);
        const r = await E(`(() => { const row = [...document.querySelectorAll('#context-menu .ctx-item')].filter((x) => x.getClientRects().length).find((x) => (x.querySelector('.ctx-label')?.textContent || '').trim() === ${JSON.stringify(label)}); if (!row) return null; const q = row.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; })()`);
        if (!r) { await E(`ContextMenu.hide(); 1`); continue; }
        const under = await E(`(document.elementFromPoint(${r.x}, ${r.y})?.closest('.ctx-item')?.querySelector('.ctx-label')?.textContent || '').trim()`);
        if (under === label) { await click(r.x, r.y, 400); return; }
        await E(`ContextMenu.hide(); 1`);
      }
      ok(false, `menu row ${label}`);
    };
    const closeDialogs = async () => { await E(`document.querySelectorAll('.dialog-overlay.visible .dialog-close-btn').forEach((b) => b.click()); 1`); await sleep(250); };
    const setTitle = (t) => E(`(() => { __msm.store.change('t', (d) => { const e = d.slides[0].elements.find((x) => x.placeholder === 'title'); e.text.paragraphs = [{ ...e.text.paragraphs[0], runs: [{ ...e.text.paragraphs[0].runs[0], text: ${JSON.stringify(t)} }] }]; }); return 1; })()`);

    // every case starts clean: no dialog, no slide show, no recording, no running macro
    const reset = async () => {
      await E(`(async () => { try { const H = await import('./js/macros/macroHost.js'); if (H.isRunning()) H.stop(); const R = await import('./js/macros/macroRecorder.js'); R.cancelRecording?.(); const L = await import('./js/show/launch.js'); if (L.showActive()) L.sendShowCommand({ cmd: 'end' }); } catch (e) { /* */ } return 1; })()`);
      await sleep(200);
      for (let i = 0; i < 3; i++) { await E(`document.querySelectorAll('.dialog-overlay.visible .dialog-close-btn').forEach((b) => b.click()); 1`); await sleep(150); }
      errorsSince();
    };
    const test = (g, name, fn) => runTest(g, name, g === 'setup' ? fn : async () => { await reset(); await fn(); });
    await test('setup', 'the page starts and a new document opens', async () => {
      await p.waitFor('document.body.dataset.ready === "1"', 25000);
      await E('__msm.run("new")');
      await p.waitFor('!!__msm.store.doc && document.getElementById("start-page").hidden', 10000);
      await sleep(400);
      noErrors();
    });

    await test('macros', '[F:MAC-001] the Developer menu lists Macros, Macro Editor, Record Macro and Macro Security with colour icons; the menu bar is not clipped', async () => {
      await E(`import('/js/editor/menubarFit.js').then((f) => f.openMenuById('developer'))`);   // Developer is under menu bar › Advanced
      await sleep(300);
      const rows = await E(`[...document.querySelectorAll('#context-menu .ctx-item')].filter((r) => r.getClientRects().length).map((r) => [(r.querySelector('.ctx-label')?.textContent || '').trim(), !!r.querySelector('.ctx-icon svg')])`);
      const labels = rows.map((r) => r[0]);
      for (const l of ['Macros…', 'Macro Editor…', 'Record Macro…', 'Macro Security…', 'Save as Macro-Enabled Presentation (.pptm)…']) ok(labels.includes(l), `${l} in ${labels}`);
      ok(rows.every((r) => r[1]), 'icons');
      await E('ContextMenu.hide(); 1');
      const clip = await E(`(() => { const m = document.getElementById('menubar-menus'); return m.scrollWidth - m.clientWidth; })()`);
      ok(clip <= 1, `menu bar overflow ${clip}px`);
      noErrors();
    });

    await test('macros', '[F:MAC-002] [F:MAC-003] Macros › Create opens the editor; a typed BASIC macro runs, its MsgBox is answered with the mouse and the slide changes', async () => {
      await pickMenu('developer', 'Macros…');
      await p.waitFor(`!!document.querySelector('#mac-macros-overlay.visible')`, 6000);
      await clickSel('#mac-macros-overlay .mac-name', 100);
      await p.type('SetTitle');
      await macBtn('#mac-macros-overlay', 'create');
      await p.waitFor(`!!document.querySelector('#mac-editor-overlay.visible .mac-ta')`, 6000);
      ok(await E(`/Sub SetTitle\\(\\)/.test(document.querySelector('#mac-editor-overlay .mac-ta').value)`), 'the new Sub is in the module');
      await typeCode('Option Explicit\n\nSub SetTitle()\nDim n As Integer\nn = ActivePresentation.Slides.Count\nActivePresentation.Slides(1).Shapes.Title.TextFrame.TextRange.Text = "Set by BASIC " & n\nIf MsgBox("Add a slide?", vbYesNo + vbQuestion, "Macro") = vbYes Then ActivePresentation.Slides.Add 2, ppLayoutText\nDebug.Print "slides:"; ActivePresentation.Slides.Count\nEnd Sub\n');
      ok(await E(`document.querySelector('#mac-editor-overlay .mac-pre .tk-k')?.textContent === 'Option'`), 'syntax colours');
      ok(await E(`/Set by BASIC/.test(__msm.store.doc.macros.modules[0].source)`), 'the source is saved into the document');
      await E(`(() => { const ta = document.querySelector('#mac-editor-overlay .mac-ta'); ta.focus(); ta.setSelectionRange(60, 60); return 1; })()`);
      await macBtn('#mac-editor-overlay', 'run');
      await p.waitFor(`!!document.querySelector('#mac-msgbox-overlay.visible')`, 8000);
      ok(/Add a slide\?/.test(await E(`document.querySelector('#mac-msgbox-overlay .mac-msg').textContent`)), 'MsgBox prompt');
      ok(await E(`document.querySelector('#mac-msgbox-overlay .dlg-title-text').textContent`) === 'Macro', 'MsgBox title');
      ok(await title() === 'Set by BASIC 1', `the change shows while the MsgBox waits: ${await title()}`);
      await dlgBtn('mac-msgbox', 'Yes');
      await p.waitFor(`/Finished/.test([...document.querySelectorAll('#mac-editor-overlay .mac-out-line')].map((l) => l.textContent).join(' '))`, 8000);
      ok(await E('__msm.store.doc.slides.length') === 2, 'slide added');
      ok(/slides: 2/.test(await output()), `Debug.Print: ${await output()}`);
      // one undo step for the whole run
      await closeDialogs();
      await E('__msm.store.undo(); 1');
      ok(await E('__msm.store.doc.slides.length') === 1 && await title() !== 'Set by BASIC 1', 'one undo step');
      await E('__msm.store.redo(); 1');
      noErrors();
    });

    await test('macros', '[F:MAC-004] [F:MAC-007] a JavaScript module: the macro runs with callable collections and await MsgBox', async () => {
      await E('__msm.run("basicEditor")');
      await p.waitFor(`!!document.querySelector('#mac-editor-overlay.visible')`, 6000);
      await macBtn('#mac-editor-overlay', 'addjs');
      await p.waitFor(`document.querySelector('#mac-editor-overlay .mac-langtag').textContent === 'JavaScript'`, 4000);
      await typeCode("async function AddDots() {\nconst s = ActivePresentation.Slides(1);\nfor (let i = 0; i < 3; i++) {\nconst d = s.Shapes.AddShape(msoShapeOval, 100 + i * 60, 400, 40, 40);\nd.Fill.ForeColor.RGB = RGB(255, 0, 0);\nd.Name = 'Dot' + i;\n}\nawait MsgBox('dots: ' + s.Shapes.Count);\n}\n");
      await macBtn('#mac-editor-overlay', 'run');
      await p.waitFor(`!!document.querySelector('#mac-msgbox-overlay.visible')`, 8000);
      ok(/dots: \d+/.test(await E(`document.querySelector('#mac-msgbox-overlay .mac-msg').textContent`)), 'MsgBox from JavaScript');
      await dlgBtn('mac-msgbox', 'OK');
      await p.waitFor(`__msm.store.doc.slides[0].elements.filter((e) => /^Dot/.test(e.name)).length === 3`, 6000);
      ok(await E(`__msm.store.doc.slides[0].elements.find((e) => e.name === 'Dot0').fill.color`) === '#ff0000', 'colour');
      ok(await E(`document.querySelectorAll('#mac-editor-overlay .mac-mod').length`) === 2, 'two modules listed');
      await closeDialogs();
      noErrors();
    });

    await test('macros', '[F:MAC-009] breakpoint from the gutter, Step Into, Locals, Continue; the Immediate window evaluates', async () => {
      await E('__msm.run("basicEditor")');
      await p.waitFor(`!!document.querySelector('#mac-editor-overlay.visible')`, 6000);
      await clickSel(`#mac-editor-overlay .mac-mod[data-module="Module1"]`, 300);
      await typeCode('Sub Counter()\nDim i As Integer, total As Integer\nFor i = 1 To 3\ntotal = total + i\nNext\nDebug.Print "total"; total\nEnd Sub\n');
      await clickSel(`#mac-editor-overlay .mac-ln[data-line="4"]`, 200);
      ok(await E(`document.querySelector('#mac-editor-overlay .mac-ln[data-line="4"]').classList.contains('bp')`), 'breakpoint dot');
      await macBtn('#mac-editor-overlay', 'run');
      await p.waitFor(`document.querySelector('#mac-editor-overlay .mac-ln[data-line="4"]')?.classList.contains('cur')`, 8000);
      ok(/Paused: Module1 line 4/.test(await E(`document.querySelector('#mac-editor-overlay .mac-status').textContent`)), 'status');
      ok(await E(`[...document.querySelectorAll('#mac-editor-overlay .mac-local')].some((r) => r.textContent.startsWith('i1'))`), `locals: ${await E(`document.querySelector('#mac-editor-overlay .mac-locals').textContent`)}`);
      // Immediate window in the paused scope
      await clickSel('#mac-editor-overlay .mac-imm-input', 100);
      await p.type('? i * 100');
      await p.key('Enter');
      await p.waitFor(`/^ 100 $/m.test([...document.querySelectorAll('#mac-editor-overlay .mac-out-line')].map((l) => l.textContent).join('\\n'))`, 6000);
      await macBtn('#mac-editor-overlay', 'step');
      // one step: the loop comes back to line 4 with i = 2 (the For loop's Next is not a statement here)
      await p.waitFor(`[...document.querySelectorAll('#mac-editor-overlay .mac-local')].some((r) => r.textContent.startsWith('i2'))`, 6000);
      ok(await E(`document.querySelector('#mac-editor-overlay .mac-ln[data-line="4"]').classList.contains('cur')`), 'paused again on line 4');
      await clickSel(`#mac-editor-overlay .mac-ln[data-line="4"]`, 200);   // breakpoint off
      await macBtn('#mac-editor-overlay', 'run');   // Continue
      await p.waitFor(`/total 6/.test([...document.querySelectorAll('#mac-editor-overlay .mac-out-line')].map((l) => l.textContent).join('\\n'))`, 8000);
      // Immediate window without a running macro
      await clickSel('#mac-editor-overlay .mac-imm-input', 100);
      await p.type('? ActivePresentation.Slides.Count * 10');
      await p.key('Enter');
      await p.waitFor(`/^ 20 $/m.test([...document.querySelectorAll('#mac-editor-overlay .mac-out-line')].map((l) => l.textContent).join('\\n'))`, 8000);
      noErrors();
    });

    await test('macros', '[F:MAC-005] compile and run-time errors are reported with their line, which the editor marks', async () => {
      await E('__msm.run("basicEditor")');
      await p.waitFor(`!!document.querySelector('#mac-editor-overlay.visible')`, 6000);
      await clickSel(`#mac-editor-overlay .mac-mod[data-module="Module1"]`, 300);
      await typeCode('Sub Broken()\nDim x\nx = 1\nIf x Then\nx = 2\nEnd Sub\n');
      await macBtn('#mac-editor-overlay', 'compile');
      await p.waitFor(`!!document.querySelector('#mac-editor-overlay .mac-ln.err')`, 4000);
      ok(await E(`document.querySelector('#mac-editor-overlay .mac-ln.err').dataset.line`) === '6', 'compile error line');
      ok(/Expected: .*End If/.test(await output()), await output());
      await typeCode('Sub Oops()\nDim a\na = 1\nActivePresentation.Slides(42).Delete\nEnd Sub\n');
      await macBtn('#mac-editor-overlay', 'run');
      await p.waitFor(`!!document.querySelector('#mac-editor-overlay .mac-ln.err')`, 8000);
      ok(await E(`document.querySelector('#mac-editor-overlay .mac-ln.err').dataset.line`) === '4', 'run-time error line');
      ok(/Run-time error '9'.*line 4/.test(await output()), await output());
      await typeCode('Sub Forever()\nDo\nLoop\nEnd Sub\n');
      await E(`__msm.settings.set('macroTimeLimit', 2); 1`);
      await macBtn('#mac-editor-overlay', 'run');
      await p.waitFor(`/longer than 2 seconds/.test([...document.querySelectorAll('#mac-editor-overlay .mac-out-line')].map((l) => l.textContent).join(' '))`, 10000);
      await E(`__msm.settings.set('macroTimeLimit', 30); 1`);
      // the Stop button ends a running macro at once
      await macBtn('#mac-editor-overlay', 'run');
      await sleep(400);
      await macBtn('#mac-editor-overlay', 'stop');
      await p.waitFor(`/stopped/.test([...document.querySelectorAll('#mac-editor-overlay .mac-out-line')].map((l) => l.textContent).join(' '))`, 5000);
      await typeCode('Sub Counter()\nActivePresentation.Slides(1).Shapes.Title.TextFrame.TextRange.Text = "From Macros dialog"\nEnd Sub\n');
      await closeDialogs();
      noErrors();
    });

    await test('macros', '[F:MAC-002] Macros dialog: the list, Run, Step Into opens the editor paused, Delete', async () => {
      await E('__msm.run("macros")');
      await p.waitFor(`!!document.querySelector('#mac-macros-overlay.visible .mac-row')`, 6000);
      const names = await E(`[...document.querySelectorAll('#mac-macros-overlay .mac-row')].map((r) => r.dataset.macro)`);
      ok(names.includes('Module1.Counter') && names.includes('JsModule1.AddDots'), `list ${names}`);
      await clickSel(`#mac-macros-overlay .mac-row[data-macro="Module1.Counter"]`, 150);
      await macBtn('#mac-macros-overlay', 'run');
      await p.waitFor(`(() => { const t = __msm.store.doc.slides[0].elements.find((e) => e.placeholder === 'title'); return t.text.paragraphs[0].runs.map((r) => r.text).join('') === 'From Macros dialog'; })()`, 8000);
      await E('__msm.run("macros")');
      await p.waitFor(`!!document.querySelector('#mac-macros-overlay.visible .mac-row')`, 6000);
      await clickSel(`#mac-macros-overlay .mac-row[data-macro="Module1.Counter"]`, 150);
      await macBtn('#mac-macros-overlay', 'step');
      await p.waitFor(`!!document.querySelector('#mac-editor-overlay.visible .mac-ln.cur')`, 8000);
      ok(await E(`document.querySelector('#mac-editor-overlay .mac-ln.cur').dataset.line`) !== '', 'paused at the first statement');
      await macBtn('#mac-editor-overlay', 'stop');
      await sleep(400);
      await closeDialogs();
      await E('__msm.run("macros")');
      await p.waitFor(`!!document.querySelector('#mac-macros-overlay.visible .mac-row')`, 6000);
      await clickSel(`#mac-macros-overlay .mac-row[data-macro="JsModule1.AddDots"]`, 150);
      await macBtn('#mac-macros-overlay', 'delete');
      await p.waitFor(`[...document.querySelectorAll('.dialog-overlay.visible .dialog-footer button')].some((x) => x.textContent.trim() === 'Delete')`, 6000);
      const del = await E(`(() => { const b = [...document.querySelectorAll('.dialog-overlay.visible .dialog-footer button')].find((x) => x.textContent.trim() === 'Delete'); const q = b.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; })()`);
      await click(del.x, del.y, 400);
      await p.waitFor(`!__msm.store.doc.macros.modules.find((m) => m.lang === 'js').source.includes('AddDots')`, 6000);
      await closeDialogs();
      noErrors();
    });

    await test('macros', '[F:MAC-010] [F:MAC-011] Record Macro: edits made while recording become a BASIC macro that replays them', async () => {
      await pickMenu('developer', 'Record Macro…');
      await p.waitFor(`!!document.querySelector('#mac-record-overlay.visible')`, 6000);
      await E(`(() => { const i = document.querySelector('#mac-record-overlay .mac-rec-name'); i.value = 'RecBox'; return 1; })()`);
      await dlgBtn('mac-record', 'Start Recording');
      await p.waitFor(`!!document.getElementById('st-macro-rec')`, 4000);
      await E(`(() => { __msm.ops.insertShape('ellipse'); return 1; })()`);
      await sleep(200);
      await E(`(() => { const id = __msm.store.selection[0]; __msm.ops.updateEl(id, 'move', (e) => { e.x = 600; e.name = 'RecShape'; e.fill = { type: 'solid', color: '#123456' }; }); return 1; })()`);
      await sleep(200);
      await clickSel('#st-macro-rec', 600);
      ok(!(await E(`!!document.getElementById('st-macro-rec')`)), 'indicator gone');
      const src = await E(`__msm.store.doc.macros.modules.find((m) => /Sub RecBox/.test(m.source)).source`);
      ok(/AddShape\(msoShapeOval/.test(src) && /RGB\(18, 52, 86\)/.test(src), src);
      // undo the edits, then replay the macro
      await E(`(() => { __msm.store.change('x', (d) => { d.slides[0].elements = d.slides[0].elements.filter((e) => e.type !== 'shape' || !/Rec|Oval/.test(e.name || '')); }); return 1; })()`);
      ok(!(await E(`__msm.store.doc.slides[0].elements.some((e) => e.name === 'RecShape')`)), 'removed');
      const r = await E(`import('./js/macros/macroHost.js').then((h) => h.run('RecBox')).then((r) => r.ok || JSON.stringify(r.error))`);
      ok(r === true, `replay ran: ${r}
${src}`);
      ok(await E(`__msm.store.doc.slides[0].elements.find((e) => e.name === 'RecShape')?.fill.color`) === '#123456', 'replayed shape');
      noErrors();
    });

    await test('macros', '[F:MAC-008] [F:MAC-012] [F:MAC-015] a .pptm with macros opens with the security bar; macros stay disabled until Enable Content', async () => {
      const opened = await E(`(async () => {
        const P = await import('./js/io/platform.js');
        const { docToBundle } = await import('./js/io/document.js');
        const { macrosForFormat } = await import('./js/macros/macroModel.js');
        const d = JSON.parse(JSON.stringify(__msm.store.doc));
        d.macros = { modules: [{ name: 'Module1', lang: 'basic', kind: 'standard', source: 'Sub Hello()\\n    ActivePresentation.Slides(1).Shapes.Title.TextFrame.TextRange.Text = "Hello from pptm"\\nEnd Sub\\n' }], vbaProject: null, projectName: 'VBAProject', codepage: 1252 };
        const bytes = await P.packBundle(docToBundle(macrosForFormat(d, 'pptm'), __msm.store.media), 'pptm');
        return __msm.files.openBytes(bytes, 'downloaded.pptm');
      })()`);
      ok(opened, 'opened');
      await p.waitFor(`!!document.querySelector('#macro-bar')`, 6000);
      ok(/SECURITY WARNING/.test(await E(`document.querySelector('#macro-bar').textContent`)), 'bar text');
      ok(await E(`__msm.store.doc.macros.modules[0].source.includes('Hello from pptm')`), 'the BASIC module came out of vbaProject.bin');
      ok(await E(`!!__msm.store.media.get(__msm.store.doc.macros.vbaProject)`), 'vbaProject.bin kept as a binary part');
      const blocked = await E(`import('./js/macros/macroHost.js').then((h) => h.run('Hello')).then((r) => r.error?.kind || 'ran')`);
      ok(blocked === 'security', `blocked: ${blocked}`);
      await clickSel('#macro-bar [data-mac="enable"]', 400);
      ok(!(await E(`!!document.querySelector('#macro-bar')`)), 'bar gone');
      const ran = await E(`import('./js/macros/macroHost.js').then((h) => h.run('Hello')).then((r) => r.ok)`);
      ok(ran && await title() === 'Hello from pptm', 'runs after Enable Content');
      noErrors();
    });

    await test('macros', '[F:MAC-008] Macro Security: "Disable all without notification" blocks without a bar, "Enable all" runs', async () => {
      await pickMenu('developer', 'Macro Security…');
      await p.waitFor(`!!document.querySelector('#mac-security-overlay.visible')`, 6000);
      await clickSel(`#mac-security-overlay .mac-sec-level[data-level="disableAll"] input`, 150);
      await clickSel('#mac-security-overlay [data-mac="cleartrusted"]', 150);
      await dlgBtn('mac-security', 'OK');
      ok(await E(`__msm.settings.get('macroSecurity')`) === 'disableAll', 'saved');
      // a fresh tab with the same macros: no bar, blocked
      const opened = await E(`(async () => { const P = await import('./js/io/platform.js'); const { docToBundle } = await import('./js/io/document.js'); const { macrosForFormat } = await import('./js/macros/macroModel.js'); const d = JSON.parse(JSON.stringify(__msm.store.doc)); return __msm.files.openBytes(await P.packBundle(docToBundle(macrosForFormat(d, 'pptm'), __msm.store.media), 'pptm'), 'other.pptm'); })()`);
      ok(opened, 'opened');
      await sleep(500);
      ok(!(await E(`!!document.querySelector('#macro-bar')`)), 'no bar');
      ok(await E(`import('./js/macros/macroHost.js').then((h) => h.run('Hello')).then((r) => r.error?.kind)`) === 'security', 'blocked');
      await E(`__msm.settings.set('macroSecurity', 'enableAll'); 1`);
      ok(await E(`import('./js/macros/macroHost.js').then((h) => h.run('Hello')).then((r) => r.ok)`), 'enable all');
      await E(`__msm.settings.set('macroSecurity', 'disableNotify'); 1`);
      noErrors();
    });

    await test('macros', '[F:MAC-013] Action Settings › Run macro: clicking the shape in the slide show runs the macro', async () => {
      await E(`import('./js/macros/macroHost.js').then((h) => { h.enableContent(); return 1; })`);   // this tab came from a .pptm
      await E(`(() => { __msm.store.change('m', (d) => { d.macros ||= { modules: [{ name: 'Module1', lang: 'basic', kind: 'standard', source: '' }], vbaProject: null, projectName: 'VBAProject', codepage: 1252 }; d.macros.modules[0].source += '\\nSub NextSlide()\\n    ActivePresentation.Slides(1).Shapes.Title.TextFrame.TextRange.Text = "clicked in show " & SlideShowWindows.Count\\nEnd Sub\\n'; }); __msm.store.goto(__msm.store.doc.slides[0].id); __msm.store.change('button', (d) => { d.slides[0].elements.push({ ...d.slides[0].elements[0], id: 'macbtn', type: 'shape', shape: 'rect', placeholder: undefined, name: 'Macro Button', x: 40, y: 40, w: 160, h: 70, actions: undefined, fill: { type: 'solid', color: '#22c55e' }, line: { color: '#000000', width: 0 }, text: { ...d.slides[0].elements[0].text, paragraphs: [{ ...d.slides[0].elements[0].text.paragraphs[0], runs: [{ text: 'Run' }] }] } }); }); __msm.store.selection = ['macbtn']; __msm.store.emit('selection'); return 1; })()`);
      await E('__msm.run("actionSettings")');
      await p.waitFor(`!!document.querySelector('#actionsettings-overlay.visible')`, 6000);
      // the dialog may still be settling into place: click until the choice is taken
      for (let i = 0; i < 6 && !(await E(`document.querySelector('#actionsettings-overlay input[type=radio][value="macro"]').checked`)); i++) { await sleep(i ? 200 : 0); await clickSel(`#actionsettings-overlay input[type=radio][value="macro"]`, 150); }
      await E(`(() => { const s = document.querySelector('#actionsettings-overlay .act-macro'); s.value = 'Module1.NextSlide'; s.dispatchEvent(new Event('change')); return 1; })()`);
      ok(await E(`document.querySelector('#actionsettings-overlay input[type=radio][value="macro"]').checked`), 'Run macro chosen');
      await dlgBtn('actionsettings', 'OK');
      ok(await E(`JSON.stringify(__msm.store.slide.elements.find((e) => e.id === 'macbtn').actions.click)`) === JSON.stringify({ kind: 'macro', macro: 'Module1.NextSlide', highlight: false }), 'action saved');
      await E('__msm.run("playStart")');
      await p.waitFor(`!!document.getElementById('inline-show')`, 6000);
      await sleep(900);
      const r = await E(`(() => { const host = document.getElementById('inline-show'); const el = host.querySelector('[data-id="macbtn"]'); if (!el) return null; const q = el.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; })()`);
      ok(r, 'title in the show');
      await E(`import('./js/macros/macroHost.js').then((h) => { window.__macLog = []; h.bus.on('done', (x) => window.__macLog.push(JSON.stringify(x))); return 1; })`);
      await click(r.x, r.y, 800);
      await sleep(1500);
      const diag = await E(`JSON.stringify({ log: window.__macLog, title: __msm.store.doc.slides[0].elements.find((e) => e.placeholder === 'title').text.paragraphs[0].runs.map((x) => x.text).join(''), toast: document.getElementById('toast-host')?.textContent, under: document.elementFromPoint(${r.x}, ${r.y})?.closest('[data-id]')?.dataset.id, show: !!document.getElementById('inline-show'), acts: JSON.stringify(__msm.store.doc.slides[0].elements.map((e) => [e.id, e.placeholder, e.actions?.click?.kind])), hidden: __msm.store.doc.slides.map((s) => s.hidden) })`);
      ok(/clicked in show 1/.test(diag), diag);
      await p.waitFor(`(() => { const t = __msm.store.doc.slides[0].elements.find((e) => e.placeholder === 'title'); return /clicked in show 1/.test(t.text.paragraphs[0].runs.map((x) => x.text).join('')); })()`, 8000);
      await p.key('Escape');
      await sleep(600);
      await E(`(() => { const s = document.getElementById('inline-show'); if (s) import('./js/show/launch.js').then((m) => m.sendShowCommand({ cmd: 'end' })); return 1; })()`);
      await sleep(500);
      noErrors();
    });

    await test('macros', '[F:MAC-012] saving a deck with macros as .pptx asks first (macro-enabled format or without macros)', async () => {
      const pending = E(`__msm.files.saveAs('pptx').then((r) => r)`);
      await p.waitFor(`!!document.querySelector('#mac-savecheck-overlay.visible')`, 6000);
      ok(/macro-free presentation/.test(await E(`document.querySelector('#mac-savecheck-overlay').textContent`)), 'prompt text');
      ok(await E(`!!document.querySelector('#mac-save-macro') && !!document.querySelector('#mac-save-without')`), 'both choices');
      await dlgBtn('mac-savecheck', 'Cancel');
      ok(await Promise.race([pending, sleep(5000).then(() => 'timeout')]) === false, 'cancelled');
      ok(await E(`import('./js/macros/macroUi.js').then((m) => m.macroSaveCheck('pptm'))`) === 'pptm', 'no prompt for .pptm');
      noErrors();
    });

    await test('macros', '[F:MAC-017] [F:MAC-018] a class module made in the editor: New, Property Get / Let, Class_Initialize; a Type and GoSub in the caller', async () => {
      await E('__msm.run("basicEditor")');
      await p.waitFor(`!!document.querySelector('#mac-editor-overlay.visible')`, 6000);
      await macBtn('#mac-editor-overlay', 'addclass');
      await p.waitFor(`[...document.querySelectorAll('#mac-editor-overlay .mac-mod')].some((m) => /^Class[0-9]/.test(m.dataset.module))`, 4000);
      const cls = await E(`[...document.querySelectorAll('#mac-editor-overlay .mac-mod')].map((m) => m.dataset.module).find((n) => /^Class[0-9]/.test(n))`);
      ok(await E(`__msm.store.doc.macros.modules.find((m) => m.name === '${cls}').kind`) === 'class', 'class module');
      await typeCode('Private mCount As Long\nPrivate Sub Class_Initialize()\nmCount = 10\nEnd Sub\nPublic Property Get Count() As Long\nCount = mCount\nEnd Property\nPublic Property Let Count(v As Long)\nmCount = v\nEnd Property\nPublic Function Twice() As Long\nTwice = Me.Count * 2\nEnd Function\n');
      await macBtn('#mac-editor-overlay', 'addbasic');
      await p.waitFor(`document.querySelector('#mac-editor-overlay .mac-mod.on')?.dataset.module !== '${cls}'`, 4000);
      await typeCode(`Type Pair\nA As Long\nB As String\nEnd Type\nSub UseClass()\nDim c As ${cls}, pr As Pair, n As Long\nSet c = New ${cls}\nc.Count = c.Count + 1\npr.A = c.Twice\nGoSub Bump\npr.B = "ok"\nActivePresentation.Slides(1).Shapes.Title.TextFrame.TextRange.Text = pr.B & " " & pr.A & " " & n\nExit Sub\nBump:\nn = n + 5\nReturn\nEnd Sub\n`);
      await macBtn('#mac-editor-overlay', 'run');
      await p.waitFor(`/Finished|✖/.test([...document.querySelectorAll('#mac-editor-overlay .mac-out-line')].map((l) => l.textContent).join(' '))`, 8000);
      ok(await title() === 'ok 22 5', `${await title()} / ${await output()}`);
      noErrors();
    });

    await test('macros', '[F:MAC-019] JavaScript debugging in the editor: the Immediate window reads the paused function\'s locals; Step Over skips the called function', async () => {
      await E('__msm.run("basicEditor")');
      await p.waitFor(`!!document.querySelector('#mac-editor-overlay.visible')`, 6000);
      await macBtn('#mac-editor-overlay', 'addjs');
      await p.waitFor(`document.querySelector('#mac-editor-overlay .mac-langtag').textContent === 'JavaScript'`, 4000);
      await typeCode("async function Outer() {\nlet total = 40;\nawait Inner(2);\ntotal += 2;\nDebug.Print('total', total);\n}\nasync function Inner(k) {\nconst v = k * 3;\nDebug.Print('inner', v);\n}\n");
      await clickSel(`#mac-editor-overlay .mac-ln[data-line="3"]`, 200);
      await E(`(() => { const ta = document.querySelector('#mac-editor-overlay .mac-ta'); ta.focus(); ta.setSelectionRange(5, 5); return 1; })()`);
      await macBtn('#mac-editor-overlay', 'run');
      await p.waitFor(`document.querySelector('#mac-editor-overlay .mac-ln[data-line="3"]')?.classList.contains('cur')`, 8000);
      ok(await E(`[...document.querySelectorAll('#mac-editor-overlay .mac-local')].some((r) => /^total40/.test(r.textContent))`), `locals ${await E(`document.querySelector('#mac-editor-overlay .mac-locals').textContent`)}`);
      await clickSel('#mac-editor-overlay .mac-imm-input', 100);
      await p.type('? total + 1');
      await p.key('Enter');
      await p.waitFor(`/^41$/m.test([...document.querySelectorAll('#mac-editor-overlay .mac-out-line')].map((l) => l.textContent).join('\\n'))`, 6000);
      await clickSel(`#mac-editor-overlay .mac-ln[data-line="3"]`, 200);   // breakpoint off
      await macBtn('#mac-editor-overlay', 'over');
      await p.waitFor(`document.querySelector('#mac-editor-overlay .mac-ln[data-line="4"]')?.classList.contains('cur')`, 6000);
      ok(/inner 6/.test(await output()), 'Inner ran during Step Over');
      await macBtn('#mac-editor-overlay', 'run');
      await p.waitFor(`/total 42/.test([...document.querySelectorAll('#mac-editor-overlay .mac-out-line')].map((l) => l.textContent).join('\\n'))`, 6000);
      noErrors();
    });

    await test('macros', '[F:MAC-020] a picture added by a macro during the slide show reaches the show (and its bytes go with the doc update for the audience window)', async () => {
      await E(`import('./js/macros/macroHost.js').then((h) => { h.enableContent(); return 1; })`);
      const png = await E(`(() => { const c = document.createElement('canvas'); c.width = 40; c.height = 20; const g = c.getContext('2d'); g.fillStyle = '#e11d48'; g.fillRect(0, 0, 40, 20); return c.toDataURL('image/png'); })()`);
      await E(`(() => { __msm.store.change('m', (d) => { d.macros ||= { modules: [{ name: 'Module1', lang: 'basic', kind: 'standard', source: '' }], vbaProject: null, projectName: 'VBAProject', codepage: 1252 }; d.macros.modules[0].source += '\\nSub AddPic()\\n    ActivePresentation.Slides(1).Shapes.AddPicture("${png}", msoFalse, msoTrue, 10, 10, 60, 30).Name = "MacroPic"\\nEnd Sub\\n'; }); __msm.store.goto(__msm.store.doc.slides[0].id); return 1; })()`);
      await E('__msm.run("playStart")');
      await p.waitFor(`!!document.getElementById('inline-show')`, 6000);
      await sleep(800);
      // what the audience window receives: the doc and the picture bytes
      const sent = await E(`(async () => { const L = await import('./js/show/launch.js'); const H = await import('./js/macros/macroHost.js'); const got = []; const orig = L.sendShowCommand; const r = await H.run('AddPic'); const pic = __msm.store.doc.slides[0].elements.find((e) => e.name === 'MacroPic'); const cmd = H.showDocCommand({ addedMedia: new Set([pic.media]) }); const fake = { addMedia: (l) => got.push(...l), doc: null, index: 0, enter: async () => {} }; L.command(fake, cmd, () => {}); return JSON.stringify({ ok: r.ok, n: got.length, b64: (got[0]?.b64 || '').length, mime: got[0]?.mime, docHas: !!fake.doc?.slides[0].elements.find((e) => e.name === 'MacroPic') }); })()`);
      const o = JSON.parse(sent);
      ok(o.ok && o.n === 1 && o.b64 > 50 && o.mime === 'image/png' && o.docHas, sent);
      await p.waitFor(`(() => { const pic = __msm.store.doc.slides[0].elements.find((e) => e.name === 'MacroPic'); return !!document.querySelector('#inline-show [data-id="' + pic.id + '"]'); })()`, 6000);
      noErrors();
    });
  } finally {
    try { p?.close?.(); } catch { /* */ }
    await b.close();
  }
}
