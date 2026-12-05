// Package collab E2E: comments (threads, @mentions, resolve, filter, navigation, markers, pin drag,
// delete), Version History (versions, viewer window, restore), co-authoring between two browser
// pages (presence avatars, sync, three-way merge conflict dialog), Compare (accept / reject / end),
// protection (encrypted file save + open with password, mark as final, password to modify),
// Inspect Document, compatibility, properties and File › Info — driven through the real UI.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, page, sleep } from './cdp.mjs';

const ok = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

export async function run(url, test) {
  const b = await launch({ width: 1500, height: 950 });
  const downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-collab-dl-'));
  let p, pb;
  try {
    p = await page(b);
    await p.goto(url);
    await p.eval(`localStorage.clear(); localStorage.setItem('msm.settings', JSON.stringify({ welcomeSeen: true, showStart: false, lang: 'en', autosaveMin: 1, db: { owner: 'kim' }, collab: { pollSec: 1 } })); indexedDB.deleteDatabase('myspeechmaster'); indexedDB.deleteDatabase('myspeechmaster-collab'); Storage.prototype.setItem = () => {}; 1`);
    await p.goto(url);
    const E = (expr) => p.eval(expr);
    // (errors raised inside other packages' modules that are still being written are not ours to fail on)
    const errorsOf = (pg) => { const e = pg.errors.filter((x) => !/favicon|help\/.*\.md/.test(x) && !/\/js\/proof\//.test(x)); pg.errors.length = 0; return e; };
    const settle = async (pg = p) => {
      await sleep(1500);
      await pg.eval(`(() => { __msm.settings.set('welcomeSeen', true); document.querySelectorAll('.dialog-overlay.visible .dialog-close-btn').forEach((b) => b.click()); return 1; })()`);
      await sleep(300);
    };
    const noErrors = (pg = p) => { const e = errorsOf(pg); ok(!e.length, `page errors:\n${e.join('\n')}`); };
    const mouse = (pg, type, x, y, extra = {}) => pg.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });
    /** A real mouse click on the centre of the first element matching `sel`. */
    const click = async (sel, pg = p, { count = 1 } = {}) => {
      const r = await pg.eval(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const b = el.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()`);
      ok(r, `no element ${sel}`);
      await mouse(pg, 'mouseMoved', r[0], r[1], { buttons: 0 });
      for (let i = 1; i <= count; i++) { await mouse(pg, 'mousePressed', r[0], r[1], { clickCount: i }); await mouse(pg, 'mouseReleased', r[0], r[1], { clickCount: i }); }
      await sleep(120);
    };
    const typeIn = async (sel, text, pg = p) => { await click(sel, pg); await pg.type(text); await sleep(80); };
    const menu = async (menuId, label, pg = p) => {
      await pg.eval(`(document.getElementById('menubar-${menuId}') ? (document.getElementById('menubar-${menuId}').dispatchEvent(new MouseEvent('mousedown', { bubbles: true })), 1) : import('/js/editor/menubarFit.js').then((f) => (f.openMenuById('${menuId}'), 1)))`);
      await sleep(250);
      const found = await pg.eval(`(() => { const it = [...document.querySelectorAll('#context-menu .ctx-item, .ctx-submenu .ctx-item')].find((x) => x.querySelector('.ctx-label')?.textContent.trim() === ${JSON.stringify(label)}); if (!it) return false; it.setAttribute('data-test-pick', '1'); return true; })()`);
      ok(found, `menu item ${label}`);
      await click('[data-test-pick="1"]', pg);
      await pg.eval(`document.querySelector('[data-test-pick]')?.removeAttribute('data-test-pick')`);
      await sleep(200);
    };
    const screenOf = (sx, sy, pg = p) => pg.eval(`(() => { const r = document.getElementById('canvas-slide-host').getBoundingClientRect(); const z = __msm.canvas.zoom; return [r.left + ${sx} * z, r.top + ${sy} * z]; })()`);
    const dialogVisible = (id, pg = p) => pg.eval(`!!document.querySelector('#${id}-overlay.visible')`);
    const diag = (pg) => pg.eval(`JSON.stringify({ doc: !!__msm.store.doc, title: __msm.store.doc?.title, home: __msm.ui.homeOpen, ro: __msm.store.readOnly, dirty: __msm.store.dirty, rev: __msm.store.dbRef?.revision, dialogs: [...document.querySelectorAll('.dialog-overlay')].map((d) => d.id + (d.classList.contains('visible') ? '+' : '')), toasts: [...document.querySelectorAll('#toast-host .toast')].map((x) => x.textContent) })`).catch((e) => String(e));
    const waitFor = async (pg, expr, ms = 15000) => { try { return await pg.waitFor(expr, ms); } catch (e) { throw new Error(`${e.message} | state: ${await diag(pg)} | errors: ${pg.errors.slice(-4).join(' ; ')}`); } };

    await test('setup', 'the page boots with the collab package', async () => {
      await p.waitFor('document.body.dataset.ready === "1"', 20000);
      await settle();
      await E(`__msm.settings.patch('db', { owner: 'kim' })`);
      if (await E('!__msm.store.doc')) { await E('__msm.run("new")'); await sleep(500); }
      ok(await E('!!document.querySelector("#bottom-tabs [data-tab=versions]")'), 'versions tab');
      ok(await E(`import('/js/editor/menus.js').then((m) => m.allMenuDefs().some((d) => d.id === 'review') && m.ADVANCED_MENUS.includes('review'))`) && await E('!!document.getElementById("menubar-advanced")'), 'review menu (under Advanced)');
      noErrors();
    });
    await test('setup', 'a new presentation with three slides', async () => {
      await E(`(async () => { await __msm.files.newDocument?.(); })()`);
      await sleep(400);
      await E(`(() => { const o = __msm.ops; o.addSlide('title-content'); o.addSlide('blank'); __msm.store.goto(__msm.store.doc.slides[0].id); __msm.store.change('t', (d) => { d.title = 'Collab Deck'; const t = d.slides[0].elements.find((e) => e.placeholder === 'title'); t.text.paragraphs[0].runs[0].text = 'Hello team'; }); })()`);
      ok(await E('__msm.store.doc.slides.length') === 3, 'slides');
      noErrors();
    });

    // ── comments ──
    await test('comments', 'a comment on a selected object with an @mention picked from the suggestions', async () => {
      const t0 = await E(`(() => { const e = __msm.store.slide.elements.find((x) => x.placeholder === 'title'); return [e.x + e.w / 2, e.y + e.h / 2]; })()`);
      const [x, y] = await screenOf(t0[0], t0[1]);
      await mouse(p, 'mousePressed', x, y); await mouse(p, 'mouseReleased', x, y);
      await sleep(150);
      ok(await E('__msm.store.selection.length') === 1, 'title selected');
      await E(`__msm.store.change('people', (d) => { d.author = 'Lee Min'; })`);
      await menu('review', 'Add Memo');
      await sleep(200);
      ok(await E('!document.getElementById("comments-pane").hidden'), 'comments pane open');
      await typeIn('#comments-pane .cm-new textarea', 'Please check this @Le');
      await waitFor(p, '!document.querySelector("#comments-pane .cm-new .cm-suggest").hidden');
      await p.key('Enter', 'Enter');
      await p.type('thanks');
      await click('#comments-pane .cm-post');
      const c = await E('__msm.store.slide.comments[0]');
      ok(c && c.target && c.text.includes('@Lee Min'), JSON.stringify(c));
      ok(c.mentions.includes('Lee Min'), `mentions ${c.mentions}`);
      ok(await E('document.querySelectorAll("#overlay-layer .comment-pin.anchored").length') === 1, 'anchored pin');
      ok(await E('!!document.querySelector("#comments-pane .cm-mention")'), 'mention highlighted');
      noErrors();
    });
    await test('comments', 'reply, resolve, filter and reopen a thread', async () => {
      await typeIn('#comments-pane .cm-thread .cm-reply-row textarea', 'Done @kim');
      await click('#comments-pane .cm-thread .cm-reply-row .ibtn.primary');
      ok(await E('__msm.store.slide.comments[0].replies.length') === 1, 'reply');
      await click('#comments-pane .cm-thread .cm-resolve');
      ok(await E('__msm.store.slide.comments[0].resolved') === true, 'resolved');
      ok(await E('!!document.querySelector("#overlay-layer .comment-pin.resolved")'), 'faded pin');
      await E(`(() => { const s = document.querySelectorAll('#comments-pane .cm-toolbar select')[1]; s.value = 'open'; s.dispatchEvent(new Event('change')); })()`);
      ok(await E('document.querySelectorAll("#comments-pane .cm-thread").length') === 0, 'filter open hides it');
      await E(`(() => { const s = document.querySelectorAll('#comments-pane .cm-toolbar select')[1]; s.value = 'resolved'; s.dispatchEvent(new Event('change')); })()`);
      ok(await E('document.querySelectorAll("#comments-pane .cm-thread").length') === 1, 'filter resolved shows it');
      await click('#comments-pane .cm-thread .cm-resolve');
      ok(await E('__msm.store.slide.comments[0].resolved') === false, 'reopened');
      await E(`(() => { const s = document.querySelectorAll('#comments-pane .cm-toolbar select')[1]; s.value = 'all'; s.dispatchEvent(new Event('change')); })()`);
      noErrors();
    });
    await test('comments', 'previous / next go across slides; a point comment pin can be dragged', async () => {
      await E(`__msm.store.goto(__msm.store.doc.slides[2].id); __msm.store.select([])`);
      await sleep(150);
      await typeIn('#comments-pane .cm-new textarea', 'Second slide note');
      await click('#comments-pane .cm-post');
      const c2 = await E('__msm.store.slide.comments[0]');
      ok(c2 && !c2.target, 'point comment');
      // drag the pin with the mouse
      const r = await E(`(() => { const b = document.querySelector('#overlay-layer .comment-pin').getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()`);
      const z = await E('__msm.canvas.zoom');
      await mouse(p, 'mousePressed', r[0], r[1]);
      for (let i = 1; i <= 8; i++) await mouse(p, 'mouseMoved', r[0] + (200 * z * i) / 8, r[1] + (100 * z * i) / 8);
      await mouse(p, 'mouseReleased', r[0] + 200 * z, r[1] + 100 * z);
      await sleep(200);
      const moved = await E('__msm.store.slide.comments[0]');
      ok(Math.abs(moved.x - (c2.x + 200)) < 8 && Math.abs(moved.y - (c2.y + 100)) < 8, `moved ${c2.x},${c2.y} → ${moved.x},${moved.y}`);
      await E(`(() => { const s = document.querySelectorAll('#comments-pane .cm-toolbar select')[0]; s.value = 'all'; s.dispatchEvent(new Event('change')); })()`);
      ok(await E('document.querySelectorAll("#comments-pane .cm-thread").length') === 2, 'all slides list');
      await menu('review', 'Next Memo');
      const at1 = await E('__msm.store.slideIndex');
      await menu('review', 'Next Memo');
      const at2 = await E('__msm.store.slideIndex');
      ok(at1 !== at2 && [0, 2].includes(at1) && [0, 2].includes(at2), `navigation ${at1} → ${at2}`);
      await click('#comments-pane .cm-toolbar .ibtn[title="Previous memo"]');
      ok(await E('__msm.store.slideIndex') === at1, 'previous');
      noErrors();
    });
    await test('comments', 'markers hide and show; delete all on the slide from the pane menu', async () => {
      await E(`__msm.store.goto(__msm.store.doc.slides[2].id)`);
      await sleep(100);
      await click('#comments-pane .cm-markers');
      ok(await E('document.querySelectorAll("#overlay-layer .comment-pin").length') === 0, 'hidden markers');
      await click('#comments-pane .cm-markers');
      ok(await E('document.querySelectorAll("#overlay-layer .comment-pin").length') === 1, 'shown again');
      await click('#comments-pane .cm-delete');
      await sleep(200);
      const pick = await E(`(() => { const it = [...document.querySelectorAll('#context-menu .ctx-item')].find((x) => x.textContent.includes('Delete All on This Slide')); if (!it) return false; it.setAttribute('data-test-pick', '1'); return true; })()`);
      ok(pick, 'delete menu');
      await E(`document.querySelector('[data-test-pick="1"]').click()`);
      await waitFor(p, '!!document.querySelector(".dialog-overlay.visible .dlg-msg")');
      await E('[...document.querySelectorAll(".dialog-overlay.visible .dialog-footer button")].at(-1).click()');
      await sleep(200);
      ok(await E('__msm.store.slide.comments.length') === 0, 'deleted on slide');
      ok(await E('__msm.store.doc.slides[0].comments.length') === 1, 'other slide kept');
      noErrors();
    });

    // ── memos attached to objects (right-click › Add Memo / View Memos / Delete Memos, the Memo List) ──
    // memo rows of the object menu are under its More (hovered with the mouse, like a person would)
    const MORE_ROWS = new Set(['Add Memo', 'View Memos', 'Delete Memos']);
    const ctxPick = async (label) => {
      await sleep(250);
      if (MORE_ROWS.has(label)) {
        const m = await E(`(() => { const it = [...document.querySelectorAll('#context-menu .ctx-item')].find((x) => x.querySelector('.ctx-label')?.textContent.trim() === 'More'); if (!it) return null; const q = it.getBoundingClientRect(); return [q.left + 30, q.top + q.height / 2]; })()`);
        ok(m, 'context menu More');
        // the sub-menu opens after a short hover; a busy machine takes longer: hover again until it is there
        let sub = null;
        for (let i = 0; i < 8 && !sub; i++) {
          await mouse(p, 'mouseMoved', m[0] - 4, m[1], { buttons: 0 }); await mouse(p, 'mouseMoved', m[0], m[1], { buttons: 0 });
          await sleep(400);
          sub = await E(`(() => { const it = [...document.querySelectorAll('.ctx-submenu .ctx-item')].find((x) => x.getClientRects().length && x.querySelector('.ctx-label')?.textContent.trim() === ${JSON.stringify(label)}); if (!it) return null; it.setAttribute('data-test-ctx', '1'); return true; })()`);
        }
        ok(sub, `More › ${label}`);
        await click('[data-test-ctx="1"]');
        await E(`document.querySelector('[data-test-ctx]')?.removeAttribute('data-test-ctx')`);
        await sleep(250);
        return;
      }
      const found = await E(`(() => { const it = [...document.querySelectorAll('#context-menu .ctx-item')].find((x) => x.querySelector('.ctx-label')?.textContent.trim() === ${JSON.stringify(label)}); if (!it) return false; it.setAttribute('data-test-ctx', '1'); return !it.classList.contains('disabled'); })()`);
      ok(found, `context menu item ${label}`);
      await click('[data-test-ctx="1"]');
      await E(`document.querySelector('[data-test-ctx]')?.removeAttribute('data-test-ctx')`);
      await sleep(250);
    };
    const rightClick = async (sx, sy) => {
      const [x, y] = await screenOf(sx, sy);
      await mouse(p, 'mouseMoved', x, y, { buttons: 0 });
      await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'right', buttons: 2, clickCount: 1 });
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'right', buttons: 0, clickCount: 1 });
    };
    const confirmOk = async () => {
      await waitFor(p, '!!document.querySelector(".dialog-overlay.visible .dlg-msg")');
      await E('[...document.querySelectorAll(".dialog-overlay.visible .dialog-footer button")].at(-1).click()');
      await sleep(250);
    };
    const boxMemos = () => E(`__msm.store.slide.comments.filter((c) => { const e = __msm.store.slide.elements.find((x) => x.name === 'Box Memo'); return e && c.target === e.id; }).map((c) => c.text)`);
    await test('memo', 'right-click a shape › Add Memo attaches a memo to it; the marker follows the shape; inline edit', async () => {
      await E(`(() => { __msm.store.goto(__msm.store.doc.slides[0].id); const e = __msm.ops.insertShape('rect', { x: 760, y: 420, w: 220, h: 130 }); __msm.store.change('n', () => { __msm.store.slide.elements.find((x) => x.id === e.id).name = 'Box Memo'; }); __msm.store.select([]); })()`);
      await sleep(200);
      await rightClick(870, 485);
      await ctxPick('Add Memo');
      await waitFor(p, '!!document.querySelector("#comments-pane .cm-new textarea")');
      ok(await E('document.querySelector("#comments-pane .cm-new textarea").placeholder.includes("Box Memo")'), 'the new memo goes to the shape');
      await typeIn('#comments-pane .cm-new textarea', 'Check these figures');
      await click('#comments-pane .cm-post');
      ok(JSON.stringify(await boxMemos()) === JSON.stringify(['Check these figures']), JSON.stringify(await boxMemos()));
      const pin0 = await E(`(() => { const p = [...document.querySelectorAll('#overlay-layer .comment-pin.anchored')].at(-1).getBoundingClientRect(); return [p.left, p.top]; })()`);
      await E(`__msm.store.change('m', () => { __msm.store.slide.elements.find((x) => x.name === 'Box Memo').x -= 200; })`);
      await sleep(200);
      const pin1 = await E(`(() => { const p = [...document.querySelectorAll('#overlay-layer .comment-pin.anchored')].at(-1).getBoundingClientRect(); return [p.left, p.top]; })()`);
      ok(pin1[0] < pin0[0] - 50 && Math.abs(pin1[1] - pin0[1]) < 2, `marker moved with the shape ${pin0} → ${pin1}`);
      // the row shows the object name and the slide number; edit it inline
      ok(await E('[...document.querySelectorAll("#comments-pane .cm-thread .cm-meta")].some((m) => m.textContent.includes("Box Memo") && m.textContent.includes("Slide 1"))'), 'row: object name + slide number');
      await E(`[...document.querySelectorAll('#comments-pane .cm-thread')].find((x) => x.textContent.includes('Check these figures')).querySelector('.cm-acts .ibtn').setAttribute('data-test-edit', '1')`);
      await click('[data-test-edit="1"]');
      await E(`(() => { const t = document.querySelector('#comments-pane .cm-thread .cm-reply-row textarea[data-draft^="edit:"]'); t.value = ''; return 1; })()`);
      await typeIn('#comments-pane .cm-thread textarea[data-draft^="edit:"]', 'Check these figures again');
      await E(`document.querySelector('#comments-pane .cm-thread textarea[data-draft^="edit:"]').closest('.cm-reply-row').querySelector('.ibtn.primary').setAttribute('data-test-save', '1')`);
      await click('[data-test-save="1"]');
      ok(JSON.stringify(await boxMemos()) === JSON.stringify(['Check these figures again']), JSON.stringify(await boxMemos()));
      noErrors();
    });
    await test('memo', 'memos survive saving and reopening (.spch and PPTX, anchored to the shape)', async () => {
      const r = JSON.parse(await E(`(async () => {
        const P = await import('/js/io/platform.js'); const { docToBundle, bundleToDoc } = await import('/js/io/document.js');
        const spch = await P.packBundle(docToBundle(__msm.store.doc, __msm.store.media));
        const a = bundleToDoc(await P.openDocumentBytes(spch, 'memo.spch')).doc;
        const pptx = await P.packBundle(docToBundle(__msm.store.doc, __msm.store.media), 'pptx');
        const b = bundleToDoc(await P.openDocumentBytes(pptx, 'memo.pptx')).doc;
        const find = (d) => { for (const s of d.slides) for (const c of s.comments) if (c.text === 'Check these figures again') { const e = s.elements.find((x) => x.id === c.target); return { target: e ? e.name : null }; } return null; };
        return JSON.stringify({ spch: find(a), pptx: find(b) });
      })()`));
      ok(r.spch && r.spch.target === 'Box Memo', `.spch: ${JSON.stringify(r.spch)}`);
      ok(r.pptx && r.pptx.target === 'Box Memo', `.pptx: ${JSON.stringify(r.pptx)}`);
      // and through the real open path: the reopened document still has the memo on the shape
      const b64 = await E(`(async () => { const P = await import('/js/io/platform.js'); const { docToBundle } = await import('/js/io/document.js'); const bytes = await P.packBundle(docToBundle(__msm.store.doc, __msm.store.media)); let s = ''; for (const x of bytes) s += String.fromCharCode(x); return btoa(s); })()`);
      const file = path.join(downloads, 'Memo Deck.spch');
      fs.writeFileSync(file, Buffer.from(b64, 'base64'));
      await p.send('Page.setInterceptFileChooserDialog', { enabled: true });
      const chooser = new Promise((res) => p.on('Page.fileChooserOpened', res));
      E('__msm.run("open")').catch(() => {});
      const ev = await chooser;
      await p.send('DOM.setFileInputFiles', { files: [file], backendNodeId: ev.backendNodeId });
      await waitFor(p, '__msm.store.doc && __msm.store.doc.slides[0].comments.some((c) => c.text === "Check these figures again")', 20000);
      await p.send('Page.setInterceptFileChooserDialog', { enabled: false });
      await E(`__msm.store.goto(__msm.store.doc.slides[0].id)`);
      ok(JSON.stringify(await boxMemos()) === JSON.stringify(['Check these figures again']), 'reopened: on the shape');
      noErrors();
    });
    await test('memo', 'View Memos lists the object\'s memos; delete one, delete all of the object (undo), delete all memos (undo)', async () => {
      const at = await E(`(() => { const e = __msm.store.slide.elements.find((x) => x.name === 'Box Memo'); return [e.x + e.w / 2, e.y + e.h / 2]; })()`);
      // a second memo on the shape (the document reopened by the test before is still settling: open the menu
      // again until it stays open with the shape selected)
      for (let i = 0; i < 4; i++) {
        await rightClick(at[0], at[1]);
        await sleep(300);
        if (await E(`getComputedStyle(document.getElementById('context-menu')).display !== 'none' && __msm.store.selection.length === 1`)) break;
        await E('(window.ContextMenu?.hide?.(), 1)'); await sleep(300);
      }
      await ctxPick('Add Memo');
      await typeIn('#comments-pane .cm-new textarea', 'Second memo');
      await click('#comments-pane .cm-post');
      ok((await boxMemos()).length === 2, 'two memos');
      await rightClick(at[0], at[1]);
      await ctxPick('View Memos');
      ok(await E('document.querySelectorAll("#comments-pane .cm-toolbar select")[0].value') === 'object', 'list narrowed to the object');
      ok(await E('document.querySelectorAll("#comments-pane .cm-thread").length') === 2, 'its two memos');
      // delete one row
      await E(`[...document.querySelectorAll('#comments-pane .cm-thread')].find((x) => x.textContent.includes('Second memo')).querySelector('.cm-entry .cm-acts .ibtn.danger').setAttribute('data-test-del', '1')`);
      await click('[data-test-del="1"]');
      ok(JSON.stringify(await boxMemos()) === JSON.stringify(['Check these figures again']), 'one deleted');
      // context menu › Delete Memos (all of the object), with a question; undo brings them back
      await rightClick(at[0], at[1]);
      await ctxPick('Delete Memos');
      await confirmOk();
      ok((await boxMemos()).length === 0, 'object memos deleted');
      await E('__msm.run("undo")');
      ok((await boxMemos()).length === 1, 'undo');
      // the pane's Delete › Delete All in Document, with a question; undo
      await E('__msm.ui.setBottomTab("comments")');
      await click('#comments-pane .cm-delete');
      await sleep(200);
      await E(`[...document.querySelectorAll('#context-menu .ctx-item')].find((x) => x.textContent.includes('Delete All in Document')).click()`);
      await confirmOk();
      ok(await E('__msm.store.doc.slides.every((s) => !s.comments.length)'), 'all memos deleted');
      await E('__msm.run("undo")');
      ok((await boxMemos()).length === 1, 'undo restores them');
      noErrors();
    });

    await test('memo', 'anyone can edit a memo; each edit records who changed it and the history lists editors and the earlier text', async () => {
      const memo = () => E(`JSON.stringify(__msm.store.doc.slides.flatMap((s) => s.comments).find((c) => c.text.startsWith('Check these figures')))`).then(JSON.parse);
      const before = await memo();
      ok(before && before.author === 'kim', `memo by kim: ${JSON.stringify(before)}`);
      const n0 = (before.edits || []).length;
      // lee (another user) edits kim's memo through the pane
      await E(`__msm.settings.set('db', { ...(__msm.settings.get('db') || {}), owner: 'lee' })`);
      await E('__msm.ui.setBottomTab("comments")');
      await E(`(() => { const s = document.querySelectorAll('#comments-pane .cm-toolbar select')[0]; s.value = 'all'; s.dispatchEvent(new Event('change')); return 1; })()`);
      await sleep(150);
      const markEdit = `(() => { const card = [...document.querySelectorAll('#comments-pane .cm-thread')].find((x) => x.querySelector('.cm-text')?.textContent.startsWith('Check these figures')); const b = card && card.querySelector('.cm-entry .cm-acts .ibtn:not(.danger)'); if (!b) return false; b.setAttribute('data-test-edit2', '1'); return b.title; })()`;
      ok(await E(markEdit) === 'Edit', 'lee sees Edit on kim\'s memo');
      await click('[data-test-edit2="1"]');
      await E(`(() => { const t = document.querySelector('#comments-pane .cm-thread textarea[data-draft^="edit:"]'); t.value = ''; return 1; })()`);
      await typeIn('#comments-pane .cm-thread textarea[data-draft^="edit:"]', 'Check these figures with Lee');
      await E(`document.querySelector('#comments-pane .cm-thread textarea[data-draft^="edit:"]').closest('.cm-reply-row').querySelector('.ibtn.primary').setAttribute('data-test-save2', '1')`);
      await click('[data-test-save2="1"]');
      const after = await memo();
      ok(after.text === 'Check these figures with Lee', `text: ${after.text}`);
      ok(after.author === 'kim', 'the author stays kim');
      ok(after.edits.length === n0 + 1, `one more edit: ${JSON.stringify(after.edits)}`);
      const last = after.edits.at(-1);
      ok(last.by === 'lee' && last.prev === before.text && !Number.isNaN(Date.parse(last.time)), `edit record: ${JSON.stringify(last)}`);
      // the row says who edited it; clicking it shows the history (newest first, then the creator)
      const label = await E(`[...document.querySelectorAll('#comments-pane .cm-thread .cm-edited')].map((b) => b.textContent).find((x) => x.includes('lee')) || ''`);
      ok(/Edited by lee/.test(label) && label.includes(`${n0 + 1} edits`), `label: ${label}`);
      await E(`[...document.querySelectorAll('#comments-pane .cm-thread .cm-edited')].find((b) => b.textContent.includes('lee')).setAttribute('data-test-hist', '1')`);
      await click('[data-test-hist="1"]');
      const hist = JSON.parse(await E(`JSON.stringify([...document.querySelectorAll('#comments-pane .cm-history .cm-hist-row')].map((r) => ({ who: r.querySelector('.cm-author').textContent, prev: r.querySelector('.cm-hist-prev')?.textContent || null, origin: r.classList.contains('origin') })))`));
      ok(hist.length === n0 + 2, `history rows: ${JSON.stringify(hist)}`);
      ok(hist[0].who === 'lee' && hist[0].prev === before.text, `newest first: ${JSON.stringify(hist[0])}`);
      ok(hist.at(-1).origin && hist.at(-1).who === 'kim', `creator last: ${JSON.stringify(hist.at(-1))}`);
      // the same text again is not an edit; undo removes lee's edit and its record
      await E(`(async () => { const m = await import('/js/db/comments.js'); const c = __msm.store.doc.slides.flatMap((s) => s.comments).find((x) => x.text === 'Check these figures with Lee'); m.editText(c.id, null, c.text); return 1; })()`);
      ok((await memo()).edits.length === n0 + 1, 'unchanged text: no record');
      // the history is saved with the document (.spch)
      const kept = await E(`(async () => { const P = await import('/js/io/platform.js'); const { docToBundle, bundleToDoc } = await import('/js/io/document.js'); const bytes = await P.packBundle(docToBundle(__msm.store.doc, __msm.store.media)); const d = bundleToDoc(await P.openDocumentBytes(bytes, 'h.spch')).doc; const c = d.slides.flatMap((s) => s.comments).find((x) => x.text === 'Check these figures with Lee'); return c && c.edits ? c.edits.at(-1).by : null; })()`);
      ok(kept === 'lee', `.spch keeps the history: ${kept}`);
      await E('__msm.run("undo")');
      const undone = await memo();
      ok(undone.text === before.text && (undone.edits || []).length === n0, `undo: ${JSON.stringify(undone)}`);
      await E(`__msm.settings.set('db', { ...(__msm.settings.get('db') || {}), owner: 'kim' })`);
      noErrors();
    });

    // ── version history ──
    await test('versions', 'saved versions are listed; the viewer window shows one read-only; restore brings it back', async () => {
      await E('__msm.run("saveVersion")');
      await sleep(300);
      await E(`__msm.store.change('t', (d) => { d.title = 'Changed later'; d.slides.push(JSON.parse(JSON.stringify(d.slides[1]))); d.slides.at(-1).id = 'extra'; })`);
      await E('__msm.run("saveVersion")');
      await sleep(300);
      await E('__msm.run("versionHistory")');
      await waitFor(p, 'document.querySelectorAll("#versions-pane .ver-item").length >= 2');
      // the older version (bottom of the list) opens in the viewer
      await E(`[...document.querySelectorAll('#versions-pane .ver-item')].at(-1).querySelector('.ver-preview').setAttribute('data-test-pick', '1')`);
      await click('[data-test-pick="1"]');
      await waitFor(p, '!!document.querySelector("#version-view-overlay.visible .ver-stage > *")');
      ok(await E('document.querySelectorAll("#version-view-overlay .ver-thumb").length') === 3, 'viewer shows the 3 slides of that version');
      await click('#version-view-overlay .ver-thumb:nth-child(2)');
      ok(await E('document.querySelector("#version-view-overlay .ver-count").textContent.startsWith("2")'), 'viewer navigation');
      // restore from the viewer
      await E(`[...document.querySelectorAll('#version-view-overlay .dialog-footer button')].find((b) => b.textContent.includes('Restore')).setAttribute('data-test-pick2', '1')`);
      await click('[data-test-pick2="1"]');
      await waitFor(p, '!!document.querySelector("#dlg1-overlay.visible, .dialog-overlay.visible .dlg-msg")');
      await E(`[...document.querySelectorAll('.dialog-overlay.visible .dialog-footer button')].at(-1).click()`);
      await waitFor(p, '__msm.store.doc.title === "Collab Deck"');
      ok(await E('__msm.store.doc.slides.length') === 3, 'restored slide count');
      await sleep(300);
      ok(await E('[...document.querySelectorAll("#versions-pane .ver-title")].some((x) => x.textContent.includes("Before restore"))'), 'the replaced state was kept as a version');
      await E('__msm.run("undo")');
      ok(await E('__msm.store.doc.title') === 'Changed later', 'restore is undoable');
      await E('__msm.run("redo")');
      noErrors();
    });

    // ── co-authoring with two pages ──
    let deckId = null;
    await test('coauthor', 'kim saves to the library and shares it for editing', async () => {
      await E(`import('/js/db/library.js').then((m) => m.saveToLibrary({ quiet: true }))`);
      deckId = await E('__msm.store.dbRef.id');
      ok(deckId, 'saved');
      await E('__msm.run("share")');
      await waitFor(p, '!!document.querySelector("#share-overlay.visible select")');
      await E(`(() => { const s = document.querySelector('#share-overlay select'); s.value = '2'; s.dispatchEvent(new Event('change')); })()`);
      await click('#share-overlay .dialog-footer button.primary');
      await sleep(300);
      ok(await E('__msm.store.dbRef.shared') === 2, 'shared for editing');
      noErrors();
    });
    await test('coauthor', 'lee opens the deck in a second page; both see each other as avatars', async () => {
      await E(`(async () => { const P = await import('/js/io/platform.js'); for (const r of await P.recoveryList()) await P.recoveryDelete(r.id); })()`);
      await E(`(() => { const s = JSON.parse(localStorage.getItem('msm.settings')); s.db = { ...(s.db || {}), owner: 'lee' }; s.collab = { pollSec: 1 }; localStorage.setItem('msm.settings', JSON.stringify(s)); })()`);
      await fetch(`http://127.0.0.1:${b.port}/json/new?${encodeURIComponent(`${url}?b=1`)}`, { method: 'PUT' });
      pb = await page(b, /\?b=1/);
      await pb.send('Page.bringToFront');
      await pb.waitFor('document.body.dataset.ready === "1"', 20000);
      await settle(pb);
      await pb.eval(`__msm.settings.patch('db', { owner: 'lee' })`);
      await pb.eval('__msm.run("library")');
      await waitFor(pb, 'document.querySelectorAll("#library-overlay .lib-item").length >= 1');
      await click('#library-overlay .lib-item', pb, { count: 2 });
      await waitFor(pb, `__msm.store.dbRef && __msm.store.dbRef.id === ${JSON.stringify(deckId)}`);
      // kim's page in front again (a background tab draws no new frames: dialogs wait for one)
      await p.send('Page.bringToFront');
      // the DB setting is off by default: co-authoring is idle (no heartbeats, no automatic saves)
      ok(await E('__msm.settings.get("saveAlsoToDb") === false') && await pb.eval('__msm.settings.get("saveAlsoToDb") === false'), 'both off by default');
      const revBefore = await E(`import('/js/io/platform.js').then((P) => P.idbGet('library', ${JSON.stringify(deckId)})).then((r) => r.revision)`);
      await pb.eval(`__msm.store.change('edit', (d) => { d.slides[1].notes = 'idle change'; })`);
      await sleep(6000);
      ok(await E(`import('/js/io/platform.js').then((P) => P.idbGet('library', ${JSON.stringify(deckId)})).then((r) => r.revision)`) === revBefore, 'no automatic DB write although the deck is shared for editing');
      const rows = await E(`(async () => { const r = await new Promise((res) => { const q = indexedDB.open('myspeechmaster-collab'); q.onsuccess = () => { const t = q.result.transaction('presence').objectStore('presence').getAll(); t.onsuccess = () => res(t.result); }; }); return r.length; })()`);
      ok(rows === 0, `no heartbeats written (${rows})`);
      ok(await E('!document.querySelector("#collab-avatars .co-avatar-btn")'), 'no avatars');
      // the Review menu's AutoSave toggle is disabled, with the reason as its tooltip
      await E(`import('/js/editor/menubarFit.js').then((f) => f.openMenuById('review'))`);   // Review is under menu bar › Advanced
      await sleep(250);
      const toggle = await E(`(() => { const it = [...document.querySelectorAll('#context-menu .ctx-item')].find((x) => x.textContent.includes('Co-authoring AutoSave')); return it ? { disabled: it.classList.contains('disabled'), title: it.title } : null; })()`);
      await E('ContextMenu.hide()');
      ok(toggle && toggle.disabled && /Also save to the database/.test(toggle.title), JSON.stringify(toggle));
      // turning the setting on in both windows starts co-authoring
      await E(`__msm.settings.set('saveAlsoToDb', true)`);
      await pb.eval(`__msm.settings.set('saveAlsoToDb', true)`);
      await waitFor(p, 'document.querySelectorAll("#collab-avatars .co-avatar-btn").length === 1', 20000);
      await waitFor(pb, 'document.querySelectorAll("#collab-avatars .co-avatar-btn").length === 1', 20000);
      ok((await E('document.querySelector("#collab-avatars .co-avatar").title')) === 'lee', 'kim sees lee');
      ok((await pb.eval('document.querySelector("#collab-avatars .co-avatar").title')) === 'kim', 'lee sees kim');
      // lee selects the box title on slide 1 → kim sees "lee is editing" on it and on the thumbnail
      await E('__msm.store.goto(__msm.store.doc.slides[0].id)');
      await pb.eval(`(() => { __msm.store.goto(__msm.store.doc.slides[0].id); const t = __msm.store.slide.elements.find((e) => e.placeholder === 'title'); __msm.store.select([t.id]); })()`);
      await waitFor(p, '!!document.querySelector("#overlay-layer .co-frame")', 15000);
      ok(await E('!!document.querySelector("#slides-list .thumb-row .thumb-avatars")'), 'thumbnail avatar');
      ok(await E('!!document.getElementById("co-slide-badge")'), 'slide badge');
      noErrors(); noErrors(pb);
    });
    await test('coauthor', 'kim switching to another tab keeps her presence (heartbeats from inactive tabs)', async () => {
      const deckTab = await E(`import('/js/core/sessions.js').then((m) => m.sessions.active.id)`);
      await E('__msm.run("new")');
      await waitFor(p, '!__msm.store.dbRef');
      const t0 = Math.floor(Date.now() / 1000);
      await sleep(4500);
      const probe = (leave) => pb.eval(`import('/js/db/collabStore.js').then((CS) => CS.presence({ deck: ${JSON.stringify(deckId)}, session: 'probe', name: 'probe', color: '', slide: '', leave: ${leave} })).then((rows) => JSON.stringify(rows))`);
      const rows = JSON.parse(await probe(false));
      await probe(true);
      const kim = rows.find((r) => r.name === 'kim');
      ok(kim && kim.beat >= t0, `kim still beating from the inactive tab: ${JSON.stringify(rows)}`);
      ok(await pb.eval('[...document.querySelectorAll("#collab-avatars .co-avatar")].some((x) => x.title === "kim")'), 'lee still sees kim');
      ok(await E('!document.querySelector("#collab-avatars .co-avatar-btn")'), 'the blank tab shows no co-authors');
      await E(`import('/js/core/sessions.js').then((m) => m.sessions.activate(m.sessions.byId(${JSON.stringify(deckTab)})))`);
      await waitFor(p, `__msm.store.dbRef && __msm.store.dbRef.id === ${JSON.stringify(deckId)}`);
      await waitFor(p, 'document.querySelectorAll("#collab-avatars .co-avatar-btn").length === 1', 15000);
      noErrors(); noErrors(pb);
    });
    await test('coauthor', 'a change lee makes is saved automatically and appears for kim', async () => {
      await pb.eval(`__msm.store.change('edit', (d) => { d.slides[1].notes = 'Notes from lee'; })`);
      await waitFor(p, '__msm.store.doc.slides[1].notes === "Notes from lee"', 20000);
      ok(await E('__msm.store.dirty') === false, 'kim has nothing unsaved');
      noErrors(); noErrors(pb);
    });
    await test('coauthor', 'kim and lee change different things: merged without questions', async () => {
      await E(`__msm.settings.patch('collab', { autoSync: false, pollSec: 1 })`);
      await E(`__msm.store.change('edit', (d) => { d.slides[2].notes = 'kim notes'; })`);
      await pb.eval(`__msm.store.change('edit', (d) => { d.slides[0].notes = 'lee notes'; })`);
      await waitFor(p, '__msm.store.doc.slides[0].notes === "lee notes"', 20000);
      ok(await E('__msm.store.doc.slides[2].notes') === 'kim notes', 'kim keeps own change');
      ok(await E('__msm.store.dirty') === true, 'still to save');
      ok(!(await dialogVisible('co-conflict')), 'no conflict dialog');
      noErrors(); noErrors(pb);
    });
    await test('coauthor', 'both change the same title: the conflict dialog lets kim take lee\'s', async () => {
      await E(`__msm.store.change('edit', (d) => { d.slides[0].elements.find((e) => e.placeholder === 'title').text.paragraphs[0].runs[0].text = 'Kim title'; })`);
      await pb.eval(`__msm.store.change('edit', (d) => { d.slides[0].elements.find((e) => e.placeholder === 'title').text.paragraphs[0].runs[0].text = 'Lee title'; })`);
      await waitFor(p, '!!document.querySelector("#co-conflict-overlay.visible")', 20000);
      ok(await E('document.querySelectorAll("#co-conflict-overlay .co-conflict").length') >= 1, 'conflict rows');
      await click('#co-conflict-overlay .co-conflict input[value="theirs"]');
      await click('#co-conflict-overlay .dialog-footer button.primary');
      await waitFor(p, `__msm.store.doc.slides[0].elements.find((e) => e.placeholder === 'title').text.paragraphs[0].runs[0].text === 'Lee title'`);
      ok(await E('__msm.store.doc.slides[2].notes') === 'kim notes', 'kim\'s other change kept');
      // kim saves; lee gets kim's notes
      ok(await E(`import('/js/db/library.js').then((m) => m.saveToLibrary({ quiet: true }))`) === true, 'kim saved');
      await waitFor(pb, '__msm.store.doc.slides[2].notes === "kim notes"', 20000);
      noErrors(); noErrors(pb);
    });
    await test('coauthor', 'every library save is a version with its author', async () => {
      await E('__msm.run("versionHistory")');
      await waitFor(p, 'document.querySelectorAll("#versions-pane .ver-item.db").length >= 3');
      const authors = await E('[...document.querySelectorAll("#versions-pane .ver-item.db .ver-meta")].map((x) => x.textContent).join("|")');
      ok(/lee/.test(authors) && /kim/.test(authors), authors);
      ok(await E('!!document.querySelector("#versions-pane .ver-item.db.current")'), 'current revision marked');
      await pb.eval(`window.dispatchEvent(new Event('pagehide'))`);
      await sleep(300);
      pb.close(); pb = null;
      await E(`__msm.settings.patch('collab', { autoSync: true, pollSec: 3 })`);
      await E(`__msm.settings.set('saveAlsoToDb', false)`);   // back to the default for the tests below
      noErrors();
    });

    // ── compare ──
    await test('compare', 'Compare lists the differences; accept, reject, accept all and end review', async () => {
      await E(`(async () => {
        const d = JSON.parse(JSON.stringify(__msm.store.doc));
        d.slides[0].elements.find((e) => e.placeholder === 'title').text.paragraphs[0].runs[0].text = 'Revised title';
        d.slides[1].notes = 'revised notes';
        d.slides.push({ ...JSON.parse(JSON.stringify(d.slides[2])), id: 'revAdded' });
        const m = await import('/js/db/compare.js');
        await m.startReview(d, new Map(), 'revised.myspeech');
      })()`);
      await waitFor(p, 'document.querySelectorAll("#revisions-pane .rev-item").length >= 3');
      await sleep(400);
      ok(await E('!document.querySelector("#bottom-tabs [data-tab=revisions]").hidden'), 'revisions tab shown');
      await E(`document.querySelector('#revisions-pane .rev-item[data-kind="textChanged"] .rev-accept').setAttribute('data-test-pick3', '1')`);
      await click('[data-test-pick3="1"]');
      ok(await E(`__msm.store.doc.slides[0].elements.find((e) => e.placeholder === 'title').text.paragraphs[0].runs[0].text`) === 'Revised title', 'accepted text');
      await E(`document.querySelector('#revisions-pane .rev-item[data-kind="textChanged"] .rev-reject').setAttribute('data-test-pick4', '1')`);
      await click('[data-test-pick4="1"]');
      ok(await E(`__msm.store.doc.slides[0].elements.find((e) => e.placeholder === 'title').text.paragraphs[0].runs[0].text`) === 'Lee title', 'rejected again');
      await click('#revisions-pane .rev-accept-all');
      ok(await E('__msm.store.doc.slides.some((s) => s.id === "revAdded")'), 'added slide accepted');
      ok(await E('__msm.store.doc.slides[1].notes') === 'revised notes', 'notes accepted');
      await click('#revisions-pane .rev-end');
      await sleep(300);
      ok(await E('document.querySelector("#bottom-tabs [data-tab=revisions]").hidden'), 'review ended');
      noErrors();
    });

    // ── protection ──
    await test('protect', 'Mark as Final: banner, edits refused, Edit Anyway', async () => {
      await E('__msm.run("markFinal")');
      await sleep(200);
      ok(await E('!!document.querySelector("#prot-banner.final")'), 'final banner');
      const before = await E('__msm.store.doc.slides.length');
      await E('__msm.ops.addSlide("blank")');
      ok(await E('__msm.store.doc.slides.length') === before, 'edit refused');
      await click('#prot-banner .prot-edit-anyway');
      ok(await E('!document.querySelector("#prot-banner") && __msm.store.doc.protection.final === false && __msm.store.readOnly === false'), 'editable again');
      noErrors();
    });
    await test('protect', 'password to modify: opens read-only until the password is given', async () => {
      await E('__msm.run("modifyPassword")');
      await waitFor(p, '!!document.querySelector("#prot-modify-overlay.visible")');
      await typeIn('#prot-modify-overlay .prot-mpw1', 'write-pw');
      await typeIn('#prot-modify-overlay .prot-mpw2', 'write-pw');
      await click('#prot-modify-overlay .dialog-footer button.primary');
      await waitFor(p, '!!__msm.store.doc.protection.modify');
      ok(!(await E('JSON.stringify(__msm.store.doc)')).includes('write-pw'), 'the password is not stored');
      // open it again (a copy of the document)
      await E(`(async () => { const d = JSON.parse(JSON.stringify(__msm.store.doc)); d.id = 'reopen1'; await __msm.files.openBuilt(d); })()`);
      await waitFor(p, '!!document.querySelector("#prot-ask-modify-overlay.visible")');
      await click('#prot-ask-modify-overlay .dialog-footer button');   // "Read Only" (left)
      await waitFor(p, '__msm.store.readOnly === true && !!document.querySelector("#prot-banner.modify")');
      await click('#prot-banner .prot-edit-anyway');
      await waitFor(p, '!!document.querySelector("#prot-ask-modify-overlay.visible")');
      await typeIn('#prot-ask-modify-overlay .prot-modify-pw', 'nope');
      await click('#prot-ask-modify-overlay .dialog-footer button.primary');
      await sleep(400);
      ok(await E('document.querySelector("#prot-ask-modify-overlay .prot-msg").classList.contains("bad")'), 'wrong password message');
      await E(`document.querySelector('#prot-ask-modify-overlay .prot-modify-pw').value = ''`);
      await typeIn('#prot-ask-modify-overlay .prot-modify-pw', 'write-pw');
      await click('#prot-ask-modify-overlay .dialog-footer button.primary');
      await waitFor(p, '__msm.store.readOnly === false');
      noErrors();
    });
    await test('protect', 'Encrypt with Password: the saved file is encrypted and opens only with the password', async () => {
      await p.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
      await E(`__msm.store.change('t', (d) => { d.title = 'Secret Deck'; d.protection.modify = null; })`);
      await E('__msm.run("encrypt")');
      await waitFor(p, '!!document.querySelector("#prot-encrypt-overlay.visible")');
      await typeIn('#prot-encrypt-overlay .prot-pw1', 'open sesame');
      await typeIn('#prot-encrypt-overlay .prot-pw2', 'open sesame');
      await click('#prot-encrypt-overlay .dialog-footer button.primary');
      await waitFor(p, '__msm.store.encryptPassword === "open sesame"');
      await E('__msm.files.saveAs("myspeech")');
      const file = path.join(downloads, 'Secret Deck.spch');
      for (let i = 0; i < 60 && !fs.existsSync(file); i++) await sleep(200);
      ok(fs.existsSync(file), 'downloaded');
      const bytes = fs.readFileSync(file);
      ok(bytes.subarray(0, 7).toString() === 'MSPENC1', 'encrypted header');
      ok(!bytes.includes(Buffer.from('Secret Deck')), 'no plain text inside');
      // open it through the real file chooser
      await p.send('DOM.enable');
      await p.send('Page.setInterceptFileChooserDialog', { enabled: true });
      const chooser = (() => { const pr = new Promise((res, rej) => { p.on('Page.fileChooserOpened', res); setTimeout(() => rej(new Error('the file chooser did not open')), 15000); }); pr.catch(() => {}); return pr; })();
      E('__msm.run("open")').catch(() => {});
      const ev = await chooser;
      await p.send('DOM.setFileInputFiles', { files: [file], backendNodeId: ev.backendNodeId });
      await waitFor(p, '!!document.querySelector("#prot-open-overlay.visible")');
      await typeIn('#prot-open-overlay .prot-open-pw', 'wrong');
      await click('#prot-open-overlay .dialog-footer button.primary');
      await waitFor(p, '!!document.querySelector("#prot-open-overlay.visible .prot-msg.bad")', 20000);
      await E(`document.querySelector('#prot-open-overlay .prot-open-pw').value = ''`);
      await typeIn('#prot-open-overlay .prot-open-pw', 'open sesame');
      await click('#prot-open-overlay .dialog-footer button.primary');
      await waitFor(p, '__msm.store.doc && __msm.store.doc.title === "Secret Deck" && __msm.store.encryptPassword === "open sesame"', 20000);
      ok(await E('!!document.querySelector("#prot-banner.enc")'), 'encrypted banner');
      noErrors();
    });
    await test('protect', 'an encrypted deck saved to the library is stored encrypted with a blurred thumbnail and opens with the password', async () => {
      ok(await E(`import('/js/db/library.js').then((m) => m.saveToLibrary({ quiet: true }))`) === true, 'saved');
      const id = await E('__msm.store.dbRef.id');
      const row = JSON.parse(await E(`(async () => { const P = await import('/js/io/platform.js'); const c = await import('/js/db/crypto.js'); const r = await P.idbGet('library', __msm.store.dbRef.id); const text = new TextDecoder('latin1').decode(r.data); return JSON.stringify({ enc: c.isEncrypted(r.data), plainTitle: text.includes('Secret Deck'), thumb: r.thumb.slice(0, 23) }); })()`));
      ok(row.enc && !row.plainTitle, JSON.stringify(row));
      ok(row.thumb.startsWith('data:image/jpeg'), `blurred thumbnail ${row.thumb}`);
      // loading it without the password asks for it
      E(`import('/js/db/library.js').then((m) => m.loadDeck(${JSON.stringify(id)})).then((b) => { window.__loaded = b ? b.length : -1; })`).catch(() => {});
      await waitFor(p, '!!document.querySelector("#prot-open-overlay.visible")');
      await sleep(300);
      await typeIn('#prot-open-overlay .prot-open-pw', 'open sesame');
      await click('#prot-open-overlay .dialog-footer button.primary');
      await waitFor(p, 'window.__loaded > 0', 20000);
      // co-authoring / version history read it with the window's password, without asking
      ok(await E(`import('/js/db/collabStore.js').then((CS) => CS.dbVersionLoad(${JSON.stringify(id)}, __msm.store.dbRef.revision, { password: __msm.store.encryptPassword })).then((b) => b.length > 0)`), 'version opens with the password');
      ok(!(await dialogVisible('prot-open')), 'no question');
      noErrors();
    });
    await test('compare', 'Review › Compare… opens a real file (here the encrypted one) and lists its differences', async () => {
      await E(`__msm.store.change('t', (d) => { d.slides[0].notes = 'changed after saving'; d.title = 'Secret Deck 2'; })`);
      const chooser = (() => { const pr = new Promise((res, rej) => { p.on('Page.fileChooserOpened', res); setTimeout(() => rej(new Error('the file chooser did not open')), 15000); }); pr.catch(() => {}); return pr; })();
      E('__msm.run("compare")').catch(() => {});
      const ev = await chooser;
      await p.send('DOM.setFileInputFiles', { files: [path.join(downloads, 'Secret Deck.spch')], backendNodeId: ev.backendNodeId });
      await waitFor(p, '!!document.querySelector("#prot-open-overlay.visible")');
      await typeIn('#prot-open-overlay .prot-open-pw', 'open sesame');
      await click('#prot-open-overlay .dialog-footer button.primary');
      await waitFor(p, '!!document.querySelector("#revisions-pane .rev-item[data-kind=title]")', 20000);
      const kinds = await E('[...document.querySelectorAll("#revisions-pane .rev-item")].map((x) => x.dataset.kind)');
      ok(kinds.includes('notes') && kinds.includes('title'), kinds.join());
      await click('#revisions-pane .rev-reject-all');
      await click('#revisions-pane .rev-end');
      await p.send('Page.setInterceptFileChooserDialog', { enabled: false });
      noErrors();
    });

    // ── inspect / compatibility / properties / info ──
    await test('inspect', 'Inspect Document finds notes, hidden slides and comments and removes them', async () => {
      await E(`(() => { const o = __msm.ops; __msm.store.change('t', (d) => { d.slides[0].notes = 'private'; d.slides[1].hidden = true; d.slides[0].comments.push({ id: 'cx', author: 'kim', text: 'x', time: '', x: 0, y: 0, target: null, resolved: false, mentions: [], replies: [] }); }); })()`);
      await E('__msm.run("inspectDoc")');
      await waitFor(p, '!!document.querySelector("#inspect-doc-overlay.visible")');
      await click('#insp-run');
      await waitFor(p, 'document.querySelectorAll("#inspect-doc-overlay .insp-row.found").length >= 3');
      await click('#inspect-doc-overlay .insp-row[data-cat="notes"] .insp-remove');
      ok(await E('__msm.store.doc.slides.every((s) => !s.notes)'), 'notes removed');
      ok(await E('!!document.querySelector("#inspect-doc-overlay .insp-row[data-cat=notes].clean")'), 'row now clean');
      await click('#inspect-doc-overlay .insp-row[data-cat="hiddenSlides"] .insp-remove');
      ok(await E('__msm.store.doc.slides.every((s) => !s.hidden)'), 'hidden slides removed');
      await click('#inspect-doc-overlay .dialog-close-btn');
      noErrors();
    });
    await test('inspect', 'Check Compatibility lists icons lost in a PPTX file', async () => {
      await E('__msm.ops.insertIcon("star")');
      await E('__msm.run("checkCompat")');
      await waitFor(p, '!!document.querySelector("#compat-overlay.visible .compat-row[data-feature=icon]")');
      await click('#compat-overlay .dialog-close-btn');
      noErrors();
    });
    await test('inspect', 'Properties: summary fields, a custom property and statistics', async () => {
      await E('__msm.run("properties")');
      await waitFor(p, '!!document.querySelector("#props-overlay.visible")');
      await sleep(400);
      await typeIn('#props-overlay [data-prop="subject"]', 'Quarterly plan');
      await typeIn('#props-overlay [data-prop="company"]', 'ACME');
      await click('#props-overlay .dlg-tab[data-tab="custom"]');
      await click('#props-overlay .props-add');
      await typeIn('#props-overlay .pc-row .pc-val input', 'Apollo');
      await click('#props-overlay .dlg-tab[data-tab="stats"]');
      ok(await E('document.querySelector("#props-overlay .props-stats").textContent.includes("Slides")'), 'statistics');
      await click('#props-overlay .dialog-footer button.primary');
      await sleep(200);
      const pr = await E('__msm.store.doc.properties');
      ok(pr.subject === 'Quarterly plan' && pr.company === 'ACME' && pr.custom.length === 1 && pr.custom[0].value === 'Apollo', JSON.stringify(pr));
      noErrors();
    });
    await test('inspect', 'File › Info shows protection, inspection, versions and properties', async () => {
      await menu('file', 'Info');
      await sleep(150);
      const pick = await E(`(() => { const it = [...document.querySelectorAll('.ctx-submenu .ctx-item')].find((x) => x.querySelector('.ctx-label')?.textContent.trim() === 'Info'); if (!it) return false; it.setAttribute('data-test-pick5', '1'); return true; })()`);
      if (pick) await click('[data-test-pick5="1"]'); else await E('__msm.run("info")');
      await waitFor(p, 'document.querySelectorAll("#doc-info-overlay.visible .info-card").length === 4');
      ok(await E('document.querySelector("#doc-info-overlay").textContent.includes("Encrypted")'), 'protection state');
      await click('#doc-info-overlay .dialog-close-btn');
      noErrors();
    });

    // ── .spch file extension, older .myspeech files, Save = file (+ library) ──
    const filesLike = (stem) => fs.readdirSync(downloads).filter((f) => f.startsWith(stem) && !f.endsWith('.crdownload'));
    // every download the page starts (a file of the same name is overwritten on disk, so count events)
    const downloadsSeen = [];
    p.on('Page.downloadWillBegin', (e) => downloadsSeen.push(e.suggestedFilename));
    const waitFiles = async (stem, n) => { for (let i = 0; i < 75 && downloadsSeen.filter((f) => f.startsWith(stem)).length < n; i++) await sleep(200); return downloadsSeen.filter((f) => f.startsWith(stem)); };
    const toastLog = () => E(`(() => { if (!window.__toastLog) { window.__toastLog = []; new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) window.__toastLog.push(n.textContent); }).observe(document.getElementById('toast-host'), { childList: true }); } return window.__toastLog; })()`);
    const libraryRows = (title) => E(`(async () => { const P = await import('/js/io/platform.js'); return (await P.idbAll('library')).filter((r) => r.title === ${JSON.stringify(title)} && !r.deleted).map((r) => ({ id: r.id, revision: r.revision })); })()`);
    await test('files', 'documents are saved as .spch; an older .myspeech file still opens', async () => {
      ok(filesLike('Secret Deck').some((f) => f.endsWith('.spch')), `saved as .spch: ${filesLike('Secret Deck')}`);
      // an older file: the same zip, named .myspeech
      const b64 = await E(`(async () => { const P = await import('/js/io/platform.js'); const { docToBundle } = await import('/js/io/document.js'); const { newDoc } = await import('/js/core/model.js'); const d = newDoc({ title: 'Old Deck' }); const bytes = await P.packBundle(docToBundle(d, new Map())); let s = ''; for (const x of bytes) s += String.fromCharCode(x); return btoa(s); })()`);
      const old = path.join(downloads, 'Old Deck.myspeech');
      fs.writeFileSync(old, Buffer.from(b64, 'base64'));
      await p.send('Page.setInterceptFileChooserDialog', { enabled: true });
      const chooser = (() => { const pr = new Promise((res, rej) => { p.on('Page.fileChooserOpened', res); setTimeout(() => rej(new Error('the file chooser did not open')), 15000); }); pr.catch(() => {}); return pr; })();
      E('__msm.run("open")').catch(() => {});
      const ev = await chooser;
      ok(/spch/.test(await E(`(() => { const i = [...document.querySelectorAll('input[type=file]')].at(-1); return i ? i.accept : '.spch'; })()`)), 'the open dialog offers .spch');
      await p.send('DOM.setFileInputFiles', { files: [old], backendNodeId: ev.backendNodeId });
      await waitFor(p, '__msm.store.doc && __msm.store.doc.title === "Old Deck"', 20000);
      await p.send('Page.setInterceptFileChooserDialog', { enabled: false });
      noErrors();
    });
    await test('save', 'by default Save writes only the file; the library stays untouched', async () => {
      await p.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
      ok(await E('__msm.settings.get("saveAlsoToDb")') === false, 'default off');
      await toastLog();
      await E('__msm.run("new")');
      await sleep(300);
      await E(`__msm.store.change('t', (d) => { d.title = 'Policy Deck'; })`);
      await E('__msm.run("save")');
      const f = await waitFiles('Policy Deck', 1);
      ok(f.length === 1 && f[0].endsWith('.spch'), `file ${f}`);
      await sleep(300);
      ok((await libraryRows('Policy Deck')).length === 0, 'no library row');
      ok(await E('!__msm.store.dbRef && __msm.store.dirty === false'), 'saved, not bound to the library');
      noErrors();
    });
    await test('save', 'with "Also save to the database" on, Save writes the file and a library row; the next Save updates that row', async () => {
      await E('__msm.run("settings")');
      await waitFor(p, '!!document.querySelector("#settings-overlay.visible")');
      await E(`[...document.querySelectorAll('#settings-overlay .dlg-tab')].find((b) => b.textContent.includes('Database')).setAttribute('data-test-db', '1')`);
      await click('[data-test-db="1"]');
      await waitFor(p, '!!document.querySelector("#settings-overlay .set-save-also-db input:not([disabled])")');
      await sleep(300);
      await click('#settings-overlay .set-save-also-db input');
      ok(await E('__msm.settings.get("saveAlsoToDb")') === true, 'setting on');
      await click('#settings-overlay .dialog-close-btn');
      await E(`__msm.store.change('t', (d) => { d.slides[0].notes = 'second save'; })`);
      await E('__msm.run("save")');
      await waitFiles('Policy Deck', 2);
      await waitFor(p, '!!__msm.store.dbRef');
      let rows = await libraryRows('Policy Deck');
      ok(rows.length === 1 && rows[0].revision === 1, JSON.stringify(rows));
      const log = await toastLog();
      ok(log.some((x) => x.includes('Also saved to the database')) && log.some((x) => x.includes('Policy Deck.spch')), `both results shown: ${log.join(' | ')}`);
      await E(`__msm.store.change('t', (d) => { d.slides[0].notes = 'third save'; })`);
      await E('__msm.run("save")');
      await waitFiles('Policy Deck', 3);
      await waitFor(p, '__msm.store.dbRef.revision === 2');
      rows = await libraryRows('Policy Deck');
      ok(rows.length === 1 && rows[0].revision === 2, `the same row updated: ${JSON.stringify(rows)}`);
      noErrors();
    });
    await test('save', 'a database error does not lose the file save: a warning is shown', async () => {
      await E(`(() => { window.__put = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function (v) { if (this.name === 'library') throw new Error('disk full (test)'); return window.__put.call(this, v); }; })()`);
      await E(`__msm.store.change('t', (d) => { d.slides[0].notes = 'fourth save'; })`);
      await E('__msm.run("save")');
      const f = await waitFiles('Policy Deck', 4);
      ok(f.length === 4, `the file was still written: ${f}`);
      await waitFor(p, 'window.__toastLog.some((x) => x.includes("saving to the database failed"))');
      ok(await E('__msm.store.dirty') === false, 'the file save counts');
      ok((await libraryRows('Policy Deck'))[0].revision === 2, 'library unchanged');
      await E(`IDBObjectStore.prototype.put = window.__put; __msm.settings.set('saveAlsoToDb', false); 1`);
      // page errors here are the test's own thrown error being logged
      errorsOf(p);
    });
    await test('save', 'setting off: Save on a library deck writes only the file; the status bar says the library copy is older; a click saves it there', async () => {
      ok(await E('__msm.settings.get("saveAlsoToDb") === false && !!__msm.store.dbRef'), 'library-bound deck, setting off');
      const before = (await libraryRows('Policy Deck'))[0].revision;
      const n = (await waitFiles('Policy Deck', 0)).length;
      await E(`__msm.store.change('t', (d) => { d.slides[0].notes = 'file only'; })`);
      await E('__msm.run("save")');
      await waitFiles('Policy Deck', n + 1);
      await waitFor(p, '!!document.getElementById("st-libstale")');
      ok((await libraryRows('Policy Deck'))[0].revision === before, 'the database was not written');
      ok((await E('document.getElementById("st-libstale").title')).includes('older than the file'), 'tooltip');
      ok(await E('!!document.querySelector("#st-libstale svg")'), 'icon');
      // the status bar lays itself out again when the icon appears: a click that lands mid-move is tried again
      for (let i = 0; i < 3; i++) {
        await sleep(300);
        if (!(await E('!!document.getElementById("st-libstale")'))) break;
        await click('#st-libstale');
        try { await waitFor(p, '!document.getElementById("st-libstale")', 5000); break; } catch { /* again */ }
      }
      await waitFor(p, '!document.getElementById("st-libstale")');
      ok((await libraryRows('Policy Deck'))[0].revision === before + 1, 'Save to Library from the status bar');
      noErrors();
    });
  } finally {
    try { pb?.close(); } catch { /* */ }
    try { p?.close(); } catch { /* */ }
    await b.close();
    try { fs.rmSync(downloads, { recursive: true, force: true }); } catch { /* */ }
  }
}
