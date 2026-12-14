// E2E for the 'textmore' package, driven with real keyboard and mouse events over CDP: the outline
// editor (typing, Enter / Tab / Shift+Tab / Alt+Shift+arrows / Backspace, collapse, Show Formatting,
// paste, drag), rich speaker notes and their bar, Paste Options and Paste Special, Reuse Slides,
// sections, Date & Time / slide number fields, the Symbol browser, UnicodeMath and inline equations,
// AutoCorrect / AutoFit, named styles and the Diagram Graphic Design / Text Pane. No page errors anywhere.
import { launch, page, sleep } from './cdp.mjs';
import { AUDIT_JS } from './paneAudit.mjs';

const ok = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

const HELPERS = `
window.__tm = {
  s() { return __msm.store.slide; },
  byId(id) { return __msm.store.slide.elements.find((e) => e.id === id) || null; },
  node(id) { return document.querySelector('#canvas-slide-host .slide-layer > .el[data-id="' + id + '"]'); },
  rect(sel) { const el = typeof sel === 'string' ? document.querySelector(sel) : sel; if (!el) return null; el.scrollIntoView?.({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2, r: r.right, b: r.bottom }; },
  elRect(id) { return this.rect(this.node(id)); },
  text(str, opts = {}) {
    const el = __msm.ops.insertText('');
    __msm.store.change('t', () => { const e = __tm.byId(el.id); Object.assign(e, { x: 120, y: 160, w: 560, ...opts }); const p0 = e.text.paragraphs[0]; e.text.paragraphs = str.split('\\n').map((line) => ({ ...JSON.parse(JSON.stringify(p0)), runs: [{ ...p0.runs[0], text: line, size: 24 }] })); if (opts.autofit) e.text.autofit = opts.autofit; });
    __msm.store.select([el.id]);
    return el.id;
  },
  plain(id) { const e = __tm.byId(id); return e.text.paragraphs.map((p) => p.runs.map((r) => r.text).join('')).join('\\n'); },
  menuRow(text) { const rows = [...document.querySelectorAll('#context-menu .ctx-item, .ctx-submenu .ctx-item')].filter((r) => r.getClientRects().length && getComputedStyle(r).visibility !== 'hidden'); const hit = rows.reverse().find((r) => (r.querySelector('.ctx-label')?.textContent || '').trim() === text); if (!hit) return null; hit.scrollIntoView({ block: 'nearest' }); const r = hit.getBoundingClientRect(); return { x: r.left + Math.min(40, r.width / 2), y: r.top + r.height / 2 }; },
  labels() { return [...document.querySelectorAll('#context-menu .ctx-item .ctx-label, .ctx-submenu .ctx-item .ctx-label')].filter((r) => r.getClientRects().length).map((x) => x.textContent.trim()); },
  visible(id) { return !!document.querySelector('#' + id + '-overlay.visible'); },
  titles() { return __msm.store.doc.slides.map((s) => { const t = s.elements.find((e) => e.placeholder === 'title'); return t ? t.text.paragraphs.map((p) => p.runs.map((r) => r.text).join('')).join('/') : ''; }); },
};
1`;

const VK = { Enter: 13, Tab: 9, Backspace: 8, Escape: 27, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, Delete: 46, Control: 17, Home: 36, End: 35 };
const MOD = { alt: 1, ctrl: 2, meta: 4, shift: 8 };

export async function run(url, test) {
  const b = await launch({ width: 1500, height: 950 });
  let p;
  try {
    p = await page(b);
    await p.goto(url);
    await p.eval(`localStorage.clear(); localStorage.setItem('msm.settings', JSON.stringify({ welcomeSeen: true, lang: 'en', autosaveMin: 0, showStart: false })); Storage.prototype.setItem = () => {}; 1`);
    await p.goto(url);
    const E = (expr) => p.eval(expr);
    const errorsSince = () => { const e = p.errors.filter((x) => !/favicon|help\/.*\.md|11434|ERR_CONNECTION_REFUSED|requestIdleCallback/.test(x)); p.errors.length = 0; return e; };
    const noErrors = () => { const e = errorsSince(); ok(!e.length, `page errors:\n${e.join('\n')}`); };
    const mouse = async (type, x, y, buttons = 0, extra = {}) => p.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? (buttons ? 'left' : 'none') : extra.button || 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : extra.clickCount || 1, modifiers: extra.modifiers || 0 });
    const click = async (x, y, extra = {}) => { await mouse('mouseMoved', x, y); await mouse('mousePressed', x, y, extra.button === 'right' ? 2 : 1, extra); await sleep(40); await mouse('mouseReleased', x, y, 0, extra); await sleep(extra.wait ?? 180); };
    const dblclick = async (x, y) => { await click(x, y, { wait: 30 }); await mouse('mousePressed', x, y, 1, { clickCount: 2 }); await mouse('mouseReleased', x, y, 0, { clickCount: 2 }); await sleep(260); };
    const clickSel = async (sel, extra = {}) => { const r = await E(`__tm.rect(${JSON.stringify(sel)})`); ok(r, `missing ${sel}`); await click(r.cx, r.cy, extra); return r; };
    const drag = async (x0, y0, x1, y1, steps = 14) => {
      await mouse('mouseMoved', x0, y0); await mouse('mousePressed', x0, y0, 1);
      for (let i = 1; i <= steps; i++) { await mouse('mouseMoved', x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps, 1); await sleep(16); }
      await mouse('mouseReleased', x1, y1, 0); await sleep(300);
    };
    const key = async (k, mods = []) => {
      const modifiers = mods.reduce((a, m) => a | MOD[m], 0);
      const code = k.length === 1 ? (/[a-z]/i.test(k) ? `Key${k.toUpperCase()}` : /\d/.test(k) ? `Digit${k}` : k === '=' ? 'Equal' : k === '-' ? 'Minus' : '') : k;
      const vk = VK[k] ?? (k.length === 1 ? (k === '=' ? 187 : k === '-' ? 189 : k.toUpperCase().charCodeAt(0)) : 0);
      const text = k === 'Enter' ? '\r' : (k.length === 1 && !(modifiers & (MOD.ctrl | MOD.alt | MOD.meta)) ? k : undefined);
      await p.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers, ...(text ? { text, unmodifiedText: text } : {}) });
      await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers });
      await sleep(60);
    };
    // polls an expression (slow machines: the page may still be busy with the previous step)
    const until = async (expr, ms = 3000) => { const t0 = Date.now(); for (;;) { try { if (await E(expr)) return true; } catch { /* */ } if (Date.now() - t0 > ms) return false; await sleep(100); } };
    const type = async (s, delay = 25) => { for (const ch of s) { await p.send('Input.insertText', { text: ch }); await sleep(delay); } };
    let lastMenuAt = null;
    const openMenuAt = async (x, y) => { lastMenuAt = { x, y }; for (let i = 0; i < 3; i++) { await click(x, y, { button: 'right', wait: 350 }); if ((await E('__tm.labels().length')) > 0) return; await E(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); 1`); await sleep(150); } };
    const openMenubar = async (id) => { if (await E(`!document.getElementById('menubar-${id}') && import('/js/editor/menubarFit.js').then((f) => f.openMenuById('${id}'))`)) { await sleep(350); lastMenuAt = null; return; } const r = await E(`__tm.rect('#menubar-${id}')`); await mouse('mouseMoved', r.cx, r.cy); await mouse('mousePressed', r.cx, r.cy, 1); await mouse('mouseReleased', r.cx, r.cy, 0); await sleep(350); lastMenuAt = null; };
    const pickMenu = async (text, { hover = false } = {}) => {
      await sleep(150);
      for (let i = 0; i < 5; i++) {
        let r = await E(`__tm.menuRow(${JSON.stringify(text)})`);
        if (!r && lastMenuAt && i > 1) { await openMenuAt(lastMenuAt.x, lastMenuAt.y); r = await E(`__tm.menuRow(${JSON.stringify(text)})`); }
        if (!r) { await sleep(200); continue; }
        const under = await E(`(() => { const el = document.elementFromPoint(${r.x}, ${r.y}); return (el?.closest('.ctx-item')?.querySelector('.ctx-label')?.textContent || '').trim(); })()`);
        if (under === text) { if (hover) { await mouse('mouseMoved', r.x, r.y); await sleep(450); } else await click(r.x, r.y, { wait: 320 }); return; }
        await sleep(150);
      }
      ok(false, `menu row "${text}" not found: ${(await E('__tm.labels()')).join(' | ')}`);
    };
    const menuPath = async (bar, ...path) => { await openMenubar(bar); for (let i = 0; i < path.length; i++) await pickMenu(path[i], { hover: i < path.length - 1 }); };
    const dialogBtn = async (id, label) => {
      const sel = await E(`(() => { const b = [...document.querySelectorAll('#${id}-overlay .dialog-footer button')].find((x) => (x.querySelector('span:last-child')?.textContent || x.textContent).trim() === ${JSON.stringify(label)}); if (!b) return null; b.dataset.tmBtn = '1'; return '#${id}-overlay [data-tm-btn="1"]'; })()`);
      ok(sel, `button ${label} in ${id}`);
      await clickSel(sel);
      await E(`document.querySelectorAll('[data-tm-btn]').forEach((x) => delete x.dataset.tmBtn); 1`);
    };
    // a failed case must not leave a dialog or an editor open for the next one
    const tidy = async () => { await E(`document.querySelectorAll('.dialog-overlay.visible .dialog-close-btn').forEach((b) => b.click()); window.ContextMenu?.hide?.(); __msm.canvas.editing && __msm.canvas.endEdit(); 1`); await sleep(200); };
    const freshDeck = async () => {
      await tidy();
      await E(`__msm.run('new')`); await sleep(500);
      await E(HELPERS);
      if (await E(`!document.getElementById('start-page').hidden`)) await E(`__msm.ui.toggleHome?.(); 1`);
      await sleep(200);
    };

    await test('setup', 'the page starts, a new presentation is open', async () => {
      await p.waitFor('document.body.dataset.ready === "1"', 20000);
      await sleep(400);
      await freshDeck();
      ok(await E('!!__msm.store.doc'), 'document');
      ok(await E('Array.isArray(__msm.store.doc.namedStyles.paragraph)'), 'named styles in the model');
      noErrors();
    });

    // ───────────── outline ─────────────
    const outlineDeck = `(() => {
      const s = __msm.store, d = s.doc, ops = __msm.ops;
      s.change('deck', (doc) => {
        doc.slides = [];
        for (const [title, items] of [['Alpha', ['a1', 'a2']], ['Beta', ['b1', 'b2']], ['Gamma', ['g1']]]) {
          const sl = __msmTm.makeSlide(doc, 'title-content');
          const t = sl.elements.find((e) => e.placeholder === 'title');
          t.text.paragraphs[0].runs = [{ ...t.text.paragraphs[0].runs[0], text: title }];
          const b = sl.elements.find((e) => e.placeholder === 'body');
          const p0 = b.text.paragraphs[0];
          b.text.paragraphs = items.map((x) => ({ ...JSON.parse(JSON.stringify(p0)), runs: [{ ...p0.runs[0], text: x }] }));
          doc.slides.push(sl);
        }
        const bb = doc.slides[1].elements.find((e) => e.placeholder === 'body');
        bb.text.paragraphs[0].runs = [{ ...bb.text.paragraphs[0].runs[0], text: 'b1', b: true, color: '#c00000' }];
      });
      s.goto(d.slides[0].id);
      return 1;
    })()`;
    const olRow = (k) => E(`__tm.rect('#outline-view .olx-row[data-key="${k}"] > .olx-text')`);
    const keyOf = (si, kind, pi = 0) => E(`(() => { const s = __msm.store.doc.slides[${si}]; if ('${kind}' === 't') return 't:' + s.id; const b = s.elements.find((e) => e.placeholder === 'body'); return 'p:' + s.id + ':' + b.id + ':${pi}'; })()`);
    const bodyOf = (si) => E(`(() => { const s = __msm.store.doc.slides[${si}]; const b = s.elements.find((e) => e.placeholder === 'body'); return b ? b.text.paragraphs.map((p) => '-'.repeat(p.level || 0) + p.runs.map((r) => r.text).join('')) : []; })()`);

    await test('outline', '[F:TXM-047] the outline shows every title and bullet as rich rows; typing keeps the runs\' formatting', async () => {
      await E(`import('/js/core/model.js').then((m) => { window.__msmTm = m; })`);
      await sleep(100);
      await E(outlineDeck);
      await clickSel('#left-tabs .panel-tab[data-tab="outline"]');
      await sleep(300);
      ok(await E(`document.querySelectorAll('#outline-view .olx-row.olx-title').length`) === 3, 'three title rows');
      ok(await E(`document.querySelectorAll('#outline-view .olx-row.olx-body').length`) === 5, 'five bullet rows');
      const k = await keyOf(1, 'p', 0);
      const r = await olRow(k);
      await click(r.x + r.w - 4, r.cy);
      await key('End');
      await type('X');
      await key('Escape');
      await sleep(700);
      const run0 = await E(`__msm.store.doc.slides[1].elements.find((e) => e.placeholder === 'body').text.paragraphs[0].runs[0]`);
      ok(run0.text === 'b1X' && run0.b === true && run0.color === '#c00000', `formatting kept: ${JSON.stringify(run0)}`);
      noErrors();
    });

    await test('outline', '[F:TXM-047] Enter at the end of a title makes a new slide; Enter in a bullet a new bullet', async () => {
      const k = await keyOf(0, 't');
      const r = await olRow(k);
      await click(r.x + r.w - 4, r.cy);
      await key('End');
      await key('Enter');
      await sleep(300);
      await type('Delta');
      await key('Escape'); await sleep(600);
      ok(JSON.stringify(await E('__tm.titles()')) === JSON.stringify(['Alpha', 'Delta', 'Beta', 'Gamma']), `titles ${await E('__tm.titles()')}`);
      const kb = await keyOf(0, 'p', 0);
      const rb = await olRow(kb);
      await click(rb.x + rb.w - 4, rb.cy); await key('End'); await key('Enter'); await sleep(250); await type('new');
      await key('Escape'); await sleep(600);
      ok(JSON.stringify(await bodyOf(0)) === JSON.stringify(['a1', 'new', 'a2']), `bullets ${await bodyOf(0)}`);
      noErrors();
    });

    await test('outline', '[F:TXM-002][F:TXM-001] Tab on a title merges the slide into the one before; Shift+Tab on its bullet splits it out again', async () => {
      const k = await keyOf(1, 't');   // Delta
      const r = await olRow(k);
      await click(r.x + 4, r.cy);
      await key('Tab'); await sleep(400);
      ok(JSON.stringify(await E('__tm.titles()')) === JSON.stringify(['Alpha', 'Beta', 'Gamma']), `merged: ${await E('__tm.titles()')}`);
      ok((await bodyOf(0)).includes('Delta'), `Delta is a bullet: ${await bodyOf(0)}`);
      await key('Tab', ['shift']); await sleep(400);
      ok(JSON.stringify(await E('__tm.titles()')) === JSON.stringify(['Alpha', 'Delta', 'Beta', 'Gamma']), `split: ${await E('__tm.titles()')}`);
      // Tab on a bullet: one level deeper
      const kb = await keyOf(0, 'p', 1);
      const rb = await olRow(kb);
      await click(rb.x + 4, rb.cy); await key('Tab'); await sleep(300);
      ok((await bodyOf(0))[1] === '-new', `demoted bullet ${await bodyOf(0)}`);
      await key('Tab', ['shift']); await sleep(300);
      ok((await bodyOf(0))[1] === 'new', 'promoted back');
      noErrors();
    });

    await test('outline', '[F:TXM-003][F:TXM-004] Alt+Shift+Up / Down move a bullet and a whole slide', async () => {
      const kb = await keyOf(0, 'p', 2);   // a2
      const rb = await olRow(kb);
      await click(rb.x + 4, rb.cy);
      await key('ArrowUp', ['alt', 'shift']); await sleep(300);
      ok(JSON.stringify(await bodyOf(0)) === JSON.stringify(['a1', 'a2', 'new']), `moved up ${await bodyOf(0)}`);
      const kt = await keyOf(3, 't');   // Gamma
      const rt = await olRow(kt);
      await click(rt.x + 4, rt.cy);
      await key('ArrowUp', ['alt', 'shift']); await sleep(300);
      ok(JSON.stringify(await E('__tm.titles()')) === JSON.stringify(['Alpha', 'Delta', 'Gamma', 'Beta']), `slide moved ${await E('__tm.titles()')}`);
      await key('ArrowDown', ['alt', 'shift']); await sleep(300);
      ok(JSON.stringify(await E('__tm.titles()')) === JSON.stringify(['Alpha', 'Delta', 'Beta', 'Gamma']), 'and back');
      noErrors();
    });

    await test('outline', '[F:TXM-005][F:TXM-006][F:TXM-007][F:TXM-008][F:TXM-009] collapse / expand a slide and all; structure only (no formatting shown or added)', async () => {
      await clickSel('#outline-view .olx-btn[data-cmd="olCollapseAll"]'); await sleep(300);
      ok(await E(`document.querySelectorAll('#outline-view .olx-row.olx-body').length`) === 0, 'titles only');
      await clickSel('#outline-view .olx-btn[data-cmd="olExpandAll"]'); await sleep(300);
      ok(await E(`document.querySelectorAll('#outline-view .olx-row.olx-body').length`) > 0, 'all again');
      const sid = await E('__msm.store.doc.slides[0].id');
      await clickSel(`#outline-view .olx-row[data-key="t:${sid}"] .olx-chev`); await sleep(300);
      ok(await E(`document.querySelector('#outline-view .olx-slide[data-sid="${sid}"]').classList.contains('collapsed')`), 'one slide collapsed');
      await clickSel(`#outline-view .olx-row[data-key="t:${sid}"] .olx-chev`); await sleep(300);
      ok(!(await E(`document.querySelector('#outline-view .olx-slide[data-sid="${sid}"]').classList.contains('collapsed')`)), 'expanded');
      // the context menu has the commands too
      const r = await olRow(`t:${sid}`);
      await openMenuAt(r.cx, r.cy);
      await pickMenu('Collapse'); await sleep(250);
      ok(await E(`document.querySelector('#outline-view .olx-slide[data-sid="${sid}"]').classList.contains('collapsed')`), 'Collapse from the menu');
      await openMenuAt(r.cx, r.cy); await pickMenu('Expand'); await sleep(250);
      // structure only: no Show Formatting switch; every run is drawn alike (size, colour, bold, italic, underline, font)
      ok(!(await E(`!!document.querySelector('#outline-view [data-cmd="olShowFormatting"]')`)), 'no Show Formatting button');
      ok(await E(`document.querySelector('#outline-view .olx-list').classList.contains('olx-plain')`), 'plain');
      const looks = await E(`(async () => {
        const m = await import('/js/core/model.js');
        const s = __msm.store.doc.slides.find((x) => x.id === '${sid}');
        const ph = s.elements.find((e) => e.text && e.placeholder !== 'title') || s.elements.find((e) => e.text);
        __msm.store.change('fmt', () => { const f = m.findElement(__msm.store.doc.slides.find((x) => x.id === '${sid}'), ph.id).el; f.text.paragraphs[0].runs = [{ text: 'Plain ', size: 60, color: '#ff0000', b: true, i: true, u: 'sng', font: 'Georgia' }, { text: 'look', size: 10, color: '#00ff00' }]; });
        await new Promise((r) => setTimeout(r, 200));
        (await import('/js/textmore/outlineView.js')).renderOutlineView({ force: true });
        const spans = [...document.querySelectorAll('#outline-view .olx-text *')].filter((sp) => sp.children.length === 0 && /^(Plain |look)$/.test(sp.textContent));
        return spans.map((sp) => { const c = getComputedStyle(sp); return [c.fontSize, c.color, c.fontWeight, c.fontStyle, c.textDecorationLine, c.fontFamily].join('|'); });
      })()`);
      ok(looks.length >= 2 && new Set(looks).size === 1 && !/italic|underline/.test(looks[0]), `all runs look the same: ${JSON.stringify(looks)}`);
      const kept = await E(`(() => { const s = __msm.store.doc.slides.find((x) => x.id === '${sid}'); const ph = s.elements.find((e) => e.text && e.text.paragraphs[0].runs[0]?.text === 'Plain '); return ph && ph.text.paragraphs[0].runs[0].size === 60 && ph.text.paragraphs[0].runs[0].b; })()`);
      ok(kept, 'the slide keeps its formatting');
      await E('__msm.run("undo")'); await sleep(300);
      noErrors();
    });

    await test('outline', '[F:TXM-047] Backspace at the start of a bullet joins it to the line above; outline text pasted makes bullets and slides', async () => {
      const kb = await keyOf(0, 'p', 1);   // a2
      const rb = await olRow(kb);
      await click(rb.x + 2, rb.cy); await key('Home'); await key('Backspace'); await sleep(300);
      ok(JSON.stringify(await bodyOf(0)) === JSON.stringify(['a1a2', 'new']), `joined ${await bodyOf(0)}`);
      const k = await keyOf(0, 'p', 1);
      const r = await olRow(k);
      await click(r.x + r.w - 4, r.cy); await key('End');
      await E(`(() => { const dt = new DataTransfer(); dt.setData('text/plain', 'p1\\n  p2\\n# Epsilon\\n- e1'); document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); return 1; })()`);
      await sleep(400);
      ok((await bodyOf(0)).includes('p1') && (await bodyOf(0)).includes('-p2'), `pasted bullets ${await bodyOf(0)}`);
      ok((await E('__tm.titles()')).includes('Epsilon'), `pasted slide ${await E('__tm.titles()')}`);
      noErrors();
    });

    await test('outline', '[F:TXM-047] dragging a slide icon (real mouse) moves the slide', async () => {
      await clickSel('#outline-view .olx-btn[data-cmd="olCollapseAll"]'); await sleep(300);
      const before = await E('__tm.titles()');
      const s0 = await E('__msm.store.doc.slides[0].id'), s2 = await E('__msm.store.doc.slides[2].id');
      await E(`document.querySelector('#outline-view .olx-list').scrollTop = 0; 1`);
      const a = await E(`(() => { const r = document.querySelector('#outline-view .olx-row[data-key="t:${s0}"] .olx-ico').getBoundingClientRect(); return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; })()`);
      const z = await E(`(() => { const r = document.querySelector('#outline-view .olx-row[data-key="t:${s2}"]').getBoundingClientRect(); return { y: r.top }; })()`);
      await drag(a.cx, a.cy, a.cx, z.y + 2);
      const after = await E('__tm.titles()');
      ok(after[1] === before[0] && after[0] === before[1], `moved below the second slide: ${after}`);
      await clickSel('#outline-view .olx-btn[data-cmd="olExpandAll"]'); await sleep(200);
      noErrors();
    });

    // ───────────── notes ─────────────
    await test('notes', '[F:TXM-048] the notes pane is rich text with a formatting bar (bold, bullets, size)', async () => {
      await clickSel('#left-tabs .panel-tab[data-tab="slides"]');
      await freshDeck();
      await E(`__msm.ui.setBottomTab?.('notes'); 1`);
      await sleep(200);
      ok(await E(`!!document.querySelector('#notes-pane .tm-notes-bar')`), 'bar');
      await clickSel('#notes-editor');
      await key('a', ['ctrl']);
      await type('Speak slowly');
      await key('a', ['ctrl']);
      ok(await until(`getSelection().toString() === 'Speak slowly'`), `all selected: ${await E('getSelection().toString()')}`);
      await clickSel('#notes-pane .tm-nb-btn[data-act="bold"]');
      ok(await until(`__msm.store.slide.notes === 'Speak slowly'`), `plain mirror ${await E('JSON.stringify(__msm.store.slide.notes)')}`);
      ok(await until(`__msm.store.slide.notesBody.paragraphs[0].runs.some((r) => r.b)`), `bold run ${await E('JSON.stringify(__msm.store.slide.notesBody.paragraphs[0]) + document.getElementById("notes-editor").innerHTML')}`);
      const bb = await E(`__tm.rect('#notes-pane .tm-nb-btn[data-act="bullets"]')`);
      ok(await E(`document.elementFromPoint(${bb.cx}, ${bb.cy})?.closest('.tm-nb-btn')?.dataset.act`) === 'bullets', `bullets button under the pointer ${JSON.stringify(bb)} ${await E(`document.elementFromPoint(${bb.cx}, ${bb.cy})?.outerHTML.slice(0, 120)`)}`);
      await E(`window.__tmClicks = []; document.addEventListener('click', (e) => window.__tmClicks.push(String(e.target.className?.baseVal ?? e.target.className) + '<' + (e.target.closest?.('[data-act]')?.dataset.act || '')), true); document.addEventListener('mousedown', (e) => window.__tmClicks.push('down:' + (e.target.closest?.('[data-act]')?.dataset.act || e.target.tagName)), true); 1`);
      await click(bb.cx, bb.cy); await sleep(300);
      ok(await until('!!__msm.store.slide.notesBody.paragraphs[0].bullet'), `bulleted clicks=${await E('JSON.stringify(window.__tmClicks)')} ${await E('JSON.stringify(__msm.store.slide.notesBody.paragraphs) + document.getElementById("notes-editor").innerHTML')}`);
      await clickSel('#notes-editor');
      await key('a', ['ctrl']);
      await key('i', ['ctrl']); await sleep(500);
      ok(await until('__msm.store.slide.notesBody.paragraphs[0].runs.some((r) => r.i)'), 'Ctrl+I');
      noErrors();
    });

    await test('notes', '[F:TXM-048][F:TXM-049] Notes Page view edits the same rich notes; presenter view and printed pages draw them formatted', async () => {
      await E(`__msm.run('viewNotes')`); await sleep(500);
      ok(await E(`!!document.querySelector('#notes-page-view .np-notes-ed .tp span[data-r*="\\\\"b\\\\":true"]')`), 'bold in the Notes Page editor');
      ok(await E(`!!document.querySelector('#notes-page-view .tm-notes-bar')`), 'bar on the notes page');
      const html = await E(`import('/js/textmore/notesRender.js').then((m) => m.slideNotesHtml(__msm.store.slide, { theme: __msm.store.doc.theme }))`);
      ok(/font-weight:700/.test(html) && /list-style-type/.test(html), `presenter HTML ${html}`);
      const pages = await E(`import('/js/textmore/notesRender.js').then((m) => { const b = { paragraphs: Array.from({ length: 40 }, (_, i) => ({ align: 'left', level: 0, bullet: null, runs: [{ text: 'line ' + i, b: i % 2 === 0 }] })) }; return m.splitRichNotes(document, b, 400, 'font-size:12pt;line-height:1.45', 200, 600, __msm.store.doc.theme).length; })`);
      ok(pages >= 2, `long formatted notes continue on more pages (${pages})`);
      await E(`__msm.run('viewNotes')`); await sleep(300);
      noErrors();
    });

    // ───────────── paste ─────────────
    await test('paste', '[F:TXM-012] Ctrl+C / Ctrl+V of an object shows Paste Options: Keep Source Formatting, Picture, Keep Text Only, Embed', async () => {
      await freshDeck();
      await E(`__msm.store.change('blank', (d) => { d.slides[0].elements = []; }); 1`);
      const id = await E(`(() => { const el = __msm.ops.insertShape('rect', { x: 200, y: 200, w: 200, h: 120 }); return el.id; })()`);
      await E(`__msm.store.change('txt', () => { const e = __tm.byId('${id}'); e.text.paragraphs[0].runs = [{ text: 'Box', color: 'theme:accent2' }]; }); 1`);
      await sleep(250);
      const r = await E(`__tm.elRect('${id}')`);
      await click(r.cx, r.cy);
      await key('c', ['ctrl']); await key('v', ['ctrl']); await sleep(500);
      ok(await E(`!!document.getElementById('tm-paste-options')`), 'Paste Options button');
      const n0 = await E('__tm.s().elements.length');
      await clickSel('#tm-paste-options'); await sleep(300);
      const labels = await E('__tm.labels()');
      ok(['Use Destination Theme', 'Keep Source Formatting', 'Picture', 'Keep Text Only', 'Embed'].every((x) => labels.includes(x)), `options ${labels}`);
      lastMenuAt = null;
      await pickMenu('Keep Source Formatting'); await sleep(400);
      const el = await E('__msm.store.selected()[0]');
      ok(el.fill.color.startsWith('#') && el.text.paragraphs[0].runs[0].color.startsWith('#'), `theme colours resolved ${JSON.stringify(el.fill)}`);
      ok(await E('__tm.s().elements.length') === n0, 'replaced, not added');
      await clickSel('#tm-paste-options'); await sleep(250); await pickMenu('Picture'); await sleep(800);
      ok(await E('__msm.store.selected()[0]?.type') === 'image', 'picture');
      await clickSel('#tm-paste-options'); await sleep(250); await pickMenu('Keep Text Only'); await sleep(400);
      ok(await E('__msm.store.selected()[0]?.type') === 'text' && await E(`__tm.plain(__msm.store.selection[0])`) === 'Box', 'text only');
      await clickSel('#tm-paste-options'); await sleep(250); await pickMenu('Embed'); await sleep(400);
      await p.waitFor('__msm.store.selected()[0]?.type === "attachment"', 6000).catch(() => {});
      ok(await E('__msm.store.selected()[0]?.type') === 'attachment' && await E('__msm.store.selected()[0]?.embedKind') === 'presentation', 'embedded presentation object (package limits)');
      noErrors();
    });

    await test('paste', 'Paste takes the newer clipboard: what another program copied after the app\'s own copy (text, formatted text, a picture), the app\'s copy while the system clipboard still holds it', async () => {
      await E(`(window.ContextMenu?.hide?.(), 1)`);
      const r = await E(`(async () => {
        const P = await import('/js/textmore/paste.js'); const st = __msm.store, o = __msm.ops;
        st.change('blank', (d) => { d.slides[0].elements = []; });
        const box = o.insertShape('rect', { x: 100, y: 100, w: 200, h: 100 });
        st.change('txt', () => { box.text.paragraphs[0].runs = [{ text: 'Mine' }]; });
        st.select([box.id]); o.copySel();
        const clip = o.getClip(); const n = () => st.slide.elements.length; const out = {};
        // the system clipboard still holds the app's copy (its marker) → the app's objects
        await P.smartPaste({ files: [], html: '<meta name="msm-clip" content="' + clip.id + '"><pre>Mine</pre>', text: 'Mine' });
        out.own = [n(), st.selected()[0]?.type];
        // the same text without the marker (a reader that drops HTML) → still the app's copy
        await P.smartPaste({ files: [], html: '', text: 'Mine' }); out.ownText = n();
        // an unreadable clipboard → the app's copy
        await P.smartPaste({ files: [], html: '', text: '' }); out.unreadable = n();
        // text copied in another program afterwards → a text box with it
        await P.smartPaste({ files: [], html: '', text: 'From elsewhere' });
        out.text = [n(), st.selected()[0]?.type, st.selected()[0]?.text?.paragraphs.map((p) => p.runs.map((x) => x.text).join('')).join('|')];
        // formatted text from another program
        await P.smartPaste({ files: [], html: '<p><b>Bold</b> line</p><p>Second</p>', text: 'Bold line\\nSecond' });
        out.html = st.selected()[0]?.text?.paragraphs.map((p) => p.runs.map((x) => x.text).join('')).join('|');
        // a picture copied in another program
        const c = document.createElement('canvas'); c.width = 40; c.height = 30; c.getContext('2d').fillRect(0, 0, 40, 30);
        const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
        await P.smartPaste({ files: [new File([blob], 'image.png', { type: 'image/png' })], html: '', text: '' });
        await new Promise((res) => setTimeout(res, 600));
        out.pic = st.selected()[0]?.type;
        // another app's marker (an older copy) → the system clipboard
        await P.smartPaste({ files: [], html: '<meta name="msm-clip" content="clip-old"><pre>Old</pre>', text: 'Old' });
        out.old = st.selected()[0]?.text?.paragraphs[0]?.runs.map((x) => x.text).join('');
        return out;
      })()`);
      ok(r.own[0] === 2 && r.own[1] === 'shape', `own copy ${JSON.stringify(r)}`);
      ok(r.ownText === 3 && r.unreadable === 4, `own copy by text / unreadable ${JSON.stringify(r)}`);
      ok(r.text[0] === 5 && r.text[1] === 'text' && r.text[2] === 'From elsewhere', `system text ${JSON.stringify(r.text)}`);
      ok(r.html === 'Bold line|Second', `system html ${r.html}`);
      ok(r.pic === 'image', `system picture ${r.pic}`);
      ok(r.old === 'Old', `older marker ${r.old}`);
      // Ctrl+V on the slide (no paste event in the headless browser): the command reads the clipboard itself
      await E(`(window.__tmPasteOptions?.hide?.(), __msm.store.select([__msm.store.slide.elements[0].id]), __msm.ops.copySel(), 1)`);
      const n0 = await E('__msm.store.slide.elements.length');
      await E(`(document.activeElement?.blur?.(), 1)`);
      const t0 = Date.now(); await key('v', ['ctrl']);
      await p.waitFor(`__msm.store.slide.elements.length === ${n0 + 1}`, 4000).catch(() => {});
      const took = Date.now() - t0;
      ok(took < 1500, `Ctrl+V took ${took} ms`);
      ok(await E('__msm.store.slide.elements.length') === n0 + 1, `Ctrl+V pastes ${await E('__msm.store.slide.elements.length')} / ${n0}`);
      noErrors();
    });

    await test('paste', '[F:TXM-010][F:TXM-011] Edit › Paste Special: Unformatted Text, Picture (PNG) and Picture (SVG)', async () => {
      await menuPath('edit', 'Paste Special…');
      await p.waitFor('__tm.visible("paste-special")', 4000);
      const opts = await E(`[...document.querySelectorAll('#paste-special-overlay .tm-ps-opt')].map((b) => b.dataset.as)`);
      ok(['app', 'text', 'png', 'svg'].every((x) => opts.includes(x)), `options ${opts}`);
      await clickSel('#paste-special-overlay .tm-ps-opt[data-as="svg"]');
      await dialogBtn('paste-special', 'OK'); await sleep(900);
      const img = await E('__msm.store.selected()[0]');
      ok(img?.type === 'image' && (await E(`__msm.store.doc.media['${img.media}'].mime`)) === 'image/svg+xml', 'SVG picture');
      await menuPath('edit', 'Paste Special…');
      await p.waitFor('__tm.visible("paste-special")', 4000);
      await clickSel('#paste-special-overlay .tm-ps-opt[data-as="text"]');
      await dialogBtn('paste-special', 'OK'); await sleep(500);
      ok(await E('__msm.store.selected()[0]?.type') === 'text', 'unformatted text box');
      const nText = await E('__tm.s().elements.length');
      await menuPath('edit', 'Paste as Text Only'); await sleep(500);
      ok(await E('__tm.s().elements.length') === nText + 1 && await E('__msm.store.selected()[0]?.type') === 'text', 'Paste as Text Only');
      noErrors();
    });

    await test('paste', '[F:TXM-059] a pasted slide offers Use Destination Theme / Keep Source Formatting / Picture', async () => {
      await E(`__msm.ops.copySlides([__msm.store.slideId]); 1`);
      await E(`__msm.run('paste')`); await sleep(500);
      const n = await E('__msm.store.doc.slides.length');
      ok(n === 2, 'slide pasted');
      ok(await E(`!!document.getElementById('tm-paste-options')`), 'button for slides');
      await clickSel('#tm-paste-options'); await sleep(250);
      await pickMenu('Keep Source Formatting'); await sleep(500);
      ok(await E('__msm.store.doc.slides.length') === 2, 'replaced');
      ok(await E('!!__msm.store.slide.background && __msm.store.slide.keepSource === true'), 'source background kept');
      noErrors();
    });

    await test('paste', '[F:TXM-012] text pasted while typing: Keep Text Only, Use Destination Theme, Keep Source Formatting', async () => {
      const id = await E(`__tm.text('Start')`);
      await sleep(200);
      await E(`__msm.canvas.beginEdit('${id}'); (() => { const r = document.createRange(); r.selectNodeContents(__msm.canvas.editing.el); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); })(); 1`);
      await E(`(() => { const dt = new DataTransfer(); dt.setData('text/html', '<p><b style="color:#ff0000;font-family:Georgia">Bold</b> words</p>'); dt.setData('text/plain', 'Bold words'); __msm.canvas.editing.el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); return 1; })()`);
      await sleep(400);
      ok(await E(`!!document.getElementById('tm-paste-options')`), 'button while typing');
      await clickSel('#tm-paste-options'); await sleep(250);
      await pickMenu('Keep Source Formatting'); await sleep(300);
      await E(`__msm.canvas.endEdit(); 1`); await sleep(200);
      const runs = await E(`__tm.byId('${id}').text.paragraphs[0].runs`);
      const bold = runs.find((r) => r.text.includes('Bold'));
      ok(bold?.b && bold.color === '#ff0000' && bold.font === 'Georgia', `source formatting ${JSON.stringify(runs)}`);
      noErrors();
    });

    // ───────────── reuse slides ─────────────
    await test('reuse', '[F:TXM-013] Reuse Slides: another open document as the source, thumbnails, insert one, insert all with Keep Source Formatting', async () => {
      await freshDeck();
      await E(`(() => { const d = __msm.store.doc; __msm.store.change('src', (doc) => { doc.title = 'Source deck'; doc.theme.colors.accent1 = '#123456'; const t = doc.slides[0].elements.find((e) => e.placeholder === 'title'); t.text.paragraphs[0].runs[0].text = 'From source'; t.text.paragraphs[0].runs[0].color = 'theme:accent1'; doc.slides.push(__msmTm.makeSlide(doc, 'title-content')); }); return 1; })()`);
      await freshDeck();
      const n0 = await E('__msm.store.doc.slides.length');
      await menuPath('insert', 'New Slide', 'Reuse Slides…'); await sleep(500);
      ok(await E(`!!document.querySelector('#inspector [data-testid="reuse-tabs"]')`), 'open documents listed');
      await E(`(() => { const s = document.querySelector('#inspector [data-testid="reuse-tabs"]'); s.value = s.options[s.options.length - 1].value; s.dispatchEvent(new Event('change')); return 1; })()`);
      await sleep(500);
      ok(await E(`document.querySelectorAll('#inspector .tm-reuse-cell').length`) >= 2, 'thumbnails');
      await clickSel('#inspector .tm-reuse-cell[data-index="0"]'); await sleep(400);
      ok(await E('__msm.store.doc.slides.length') === n0 + 1, 'one slide inserted');
      ok((await E('__tm.titles()')).includes('From source'), 'its text');
      await clickSel('#inspector [data-testid="reuse-keep"]'); await sleep(150);
      const all = await E(`[...document.querySelectorAll('#inspector .ibtn')].find((b) => /Insert All/.test(b.textContent)) ? 1 : 0`);
      ok(all, 'Insert All button');
      await E(`[...document.querySelectorAll('#inspector .ibtn')].find((b) => /Insert All/.test(b.textContent)).dataset.tmAll = '1'; 1`);
      await clickSel('#inspector .ibtn[data-tm-all="1"]'); await sleep(500);
      ok(await E('__msm.store.doc.slides.length') === n0 + 3, 'all inserted');
      const kept = await E(`__msm.store.doc.slides.some((s) => s.elements.some((e) => e.text?.paragraphs?.[0]?.runs?.[0]?.color === '#123456'))`);
      ok(kept, 'source theme colour kept');
      noErrors();
    });

    // ───────────── sections ─────────────
    const secDeck = `(() => { __msm.store.change('secs', (d) => { while (d.slides.length < 6) d.slides.push(__msmTm.makeSlide(d, 'title-only')); d.slides.forEach((s, i) => { const t = s.elements.find((e) => e.placeholder === 'title'); if (t) t.text.paragraphs[0].runs[0].text = 'S' + (i + 1); }); d.sections = [{ id: 'A', name: 'Intro', start: d.slides[0].id }, { id: 'B', name: 'Body', start: d.slides[2].id }, { id: 'C', name: 'End', start: d.slides[4].id }]; }); return 1; })()`;
    await test('sections', '[F:TXM-016][F:TXM-017][F:TXM-020] the section menu: Move Section Down / Up with its slides', async () => {
      await freshDeck();
      await E(secDeck); await sleep(400);
      const r = await E(`__tm.rect('#slides-list .section-row[data-sec="A"]')`);
      ok(r, 'section header');
      await openMenuAt(r.cx, r.cy);
      const labels = await E('__tm.labels()');
      ok(['Remove Section & Slides', 'Remove All Sections', 'Move Section Up', 'Move Section Down', 'Collapse All', 'Expand All'].every((x) => labels.includes(x)), `menu ${labels}`);
      await pickMenu('Move Section Down'); await sleep(400);
      ok(JSON.stringify(await E('__tm.titles()')) === JSON.stringify(['S3', 'S4', 'S1', 'S2', 'S5', 'S6']), `moved ${await E('__tm.titles()')}`);
      const r2 = await E(`__tm.rect('#slides-list .section-row[data-sec="A"]')`);
      await openMenuAt(r2.cx, r2.cy);
      await pickMenu('Move Section Up'); await sleep(400);
      ok(JSON.stringify(await E('__tm.titles()')) === JSON.stringify(['S1', 'S2', 'S3', 'S4', 'S5', 'S6']), 'back');
      noErrors();
    });

    await test('sections', '[F:TXM-057][F:TXM-018][F:TXM-019] dragging a section header (real mouse), Collapse All / Expand All, colours in the slide sorter', async () => {
      // folded, the three headers sit together at the top of the list (the image library may cover its lower part)
      await E(`__msm.run('collapseAllSections')`); await sleep(300);
      ok(await E(`document.querySelectorAll('#slides-list .thumb-row[data-id]').length`) === 0, 'all collapsed');
      const a = await E(`__tm.rect('#slides-list .section-row[data-sec="C"]')`);
      const t = await E(`__tm.rect('#slides-list .section-row[data-sec="A"]')`);
      ok(await E(`document.elementFromPoint(${a.cx}, ${a.cy})?.closest('.section-row')?.dataset.sec`) === 'C', 'header under the pointer');
      await drag(a.cx, a.cy, t.cx, t.y + 2);
      ok(JSON.stringify(await E('__tm.titles()')) === JSON.stringify(['S5', 'S6', 'S1', 'S2', 'S3', 'S4']), `dragged ${await E('__tm.titles()')}`);
      await E(`__msm.run('expandAllSections')`); await sleep(300);
      ok(await E(`document.querySelectorAll('#slides-list .thumb-row[data-id]').length`) === 6, 'all expanded');
      await E(`__msm.ui.setView('sorter')`); await sleep(500);
      ok(await E(`document.querySelectorAll('#sorter-view .tm-sorter-sec').length`) === 3, 'section headers in the sorter');
      const colors = await E(`[...document.querySelectorAll('#sorter-view .tm-sorter-sec')].map((x) => x.style.getPropertyValue('--sec-color'))`);
      ok(new Set(colors).size === 3, `three colours ${colors}`);
      await E(`__msm.ui.setView('normal')`); await sleep(300);
      noErrors();
    });

    await test('sections', '[F:TXM-014][F:TXM-015][F:TXM-021] Remove Section & Slides (asks), Remove Section, Remove All Sections', async () => {
      const r = await E(`__tm.rect('#slides-list .section-row[data-sec="C"]')`);
      await openMenuAt(r.cx, r.cy);
      await pickMenu('Remove Section & Slides'); await sleep(400);
      ok(await E(`!!document.querySelector('.dialog-overlay.visible')`), 'asks first');
      await E(`(() => { const b = [...document.querySelectorAll('.dialog-overlay.visible .dialog-footer button')].find((x) => /Delete/.test(x.textContent)); b.dataset.tmBtn = '1'; return 1; })()`);
      await clickSel('[data-tm-btn="1"]'); await sleep(400);
      ok(await E('__msm.store.doc.slides.length') === 4 && !(await E(`__msm.store.doc.sections.some((s) => s.id === 'C')`)), 'section and its 2 slides gone');
      await E(`__msm.store.goto(__msm.store.doc.slides[0].id); __msm.run('removeSection')`); await sleep(200);
      ok(await E('__msm.store.doc.sections.length') === 1, 'one section removed (slides stay)');
      await E(`__msm.run('removeAllSections')`); await sleep(200);
      ok(await E('__msm.store.doc.sections.length') === 0 && await E('__msm.store.doc.slides.length') === 4, 'all sections removed');
      noErrors();
    });

    // ───────────── fields ─────────────
    await test('fields', '[F:TXM-051] Insert › Date & Time: a format, the language, Update automatically → a date field', async () => {
      await freshDeck();
      const id = await E(`__tm.text('Date: ')`);
      await sleep(200);
      await menuPath('insert', 'Text', 'Date & Time');
      await p.waitFor('__tm.visible("datetime")', 4000);
      ok(await E(`document.querySelectorAll('#datetime-overlay .tm-dt-opt').length`) === 13, '13 formats');
      await clickSel('#datetime-overlay .tm-dt-lang[data-lang="ko-KR"]'); await sleep(150);
      ok(/년/.test(await E(`document.querySelector('#datetime-overlay .tm-dt-opt[data-format="datetime3"]').textContent`)), 'Korean formats');
      await clickSel('#datetime-overlay .tm-dt-opt[data-format="datetime3"]');
      await dialogBtn('datetime', 'Insert'); await sleep(400);
      const run = await E(`__tm.byId('${id}').text.paragraphs[0].runs.find((r) => r.field)`);
      ok(run?.field.kind === 'datetime' && run.field.format === 'datetime3' && run.field.lang === 'ko-KR', `field ${JSON.stringify(run)}`);
      ok(await E(`!!__tm.node('${id}').querySelector('.tp-field[data-field="datetime"]')`), 'drawn as a field');
      noErrors();
    });

    await test('fields', '[F:TXM-023][F:TXM-022] slide number and slide count fields at the caret show live values', async () => {
      await E(`__msm.store.change('s', (d) => { d.slides.push(__msmTm.makeSlide(d, 'blank')); d.slides.push(__msmTm.makeSlide(d, 'blank')); }); 1`);
      const id = await E(`__tm.text('Page ')`);
      const r = await E(`__tm.elRect('${id}')`);
      await dblclick(r.x + r.w - 10, r.cy); await key('End');
      await E(`__msm.run('slideNumberField')`); await sleep(250);
      await type(' of ');
      await E(`__msm.run('slideCountField')`); await sleep(250);
      await key('Escape'); await sleep(300);
      ok(await E(`__tm.byId('${id}').text.paragraphs[0].runs.filter((r) => r.field).map((r) => r.field.kind).join()`) === 'slidenum,slidecount', 'two fields');
      const shown = await E(`__tm.node('${id}').textContent`);
      ok(/Page 1 of 3/.test(shown), `live values "${shown}"`);
      // on slide 3 a copy shows 3
      await E(`(() => { const e = JSON.parse(JSON.stringify(__tm.byId('${id}'))); e.id = 'copyF'; __msm.store.change('cp', (d) => d.slides[2].elements.push(e)); __msm.store.goto(__msm.store.doc.slides[2].id); return 1; })()`);
      await sleep(400);
      ok(/Page 3 of 3/.test(await E(`__tm.node('copyF').textContent`)), 'the number follows the slide');
      noErrors();
    });

    // ───────────── symbols ─────────────
    await test('symbol', '[F:TXM-053] Insert › Symbol: search by name, character code, subsets, insert, recent symbols, special characters', async () => {
      await freshDeck();
      const id = await E(`__tm.text('Sym ')`);
      await menuPath('insert', 'Equations & Symbols', 'Symbol…');
      await p.waitFor('__tm.visible("symbol")', 4000);
      await sleep(400);
      await clickSel('#symbol-overlay [data-testid="sym-search"]');
      await type('copyright', 10); await sleep(300);
      await clickSel('#symbol-overlay .tm-sym-cell[data-cp="a9"]');
      ok(/COPYRIGHT SIGN/.test(await E(`document.querySelector('#symbol-overlay [data-testid="sym-name"]').textContent`)), 'name shown');
      await dialogBtn('symbol', 'Insert'); await sleep(300);
      ok((await E(`__tm.plain('${id}')`)).includes('©'), `inserted © ${await E(`__tm.plain('${id}')`)}`);
      // character code
      await E(`(() => { const i = document.querySelector('#symbol-overlay [data-testid="sym-search"]'); i.value = ''; i.dispatchEvent(new Event('input')); return 1; })()`);
      await clickSel('#symbol-overlay [data-testid="sym-code"]');
      await E(`document.querySelector('#symbol-overlay [data-testid="sym-code"]').select(); 1`);
      await type('2192', 10); await key('Enter'); await sleep(250);
      ok(await E(`document.querySelector('#symbol-overlay [data-testid="sym-subset"]').selectedOptions[0].textContent`) === 'Arrows', 'subset follows the code');
      await dialogBtn('symbol', 'Insert'); await sleep(300);
      ok((await E(`__tm.plain('${id}')`)).includes('→'), 'arrow inserted');
      ok(await E(`document.querySelectorAll('#symbol-overlay [data-testid="sym-recent"] .tm-sym-rcell').length`) >= 2, 'recently used');
      await clickSel('#symbol-overlay .tm-sym-tabs button[data-tab="special"]');
      const row = await E(`__tm.rect('#symbol-overlay .tm-sp-row[data-i="0"]')`);
      await dblclick(row.cx, row.cy); await sleep(300);
      ok((await E(`__tm.plain('${id}')`)).includes('—'), 'em dash from Special Characters');
      await dialogBtn('symbol', 'Close');
      noErrors();
    });

    // ───────────── equations ─────────────
    await test('equation', '[F:TXM-054][F:TXM-025][F:TXM-026] the equation editor takes UnicodeMath; Linear / Professional', async () => {
      await tidy();
      await menuPath('insert', 'Equations & Symbols', 'Equation');
      await p.waitFor('__tm.visible("equation")', 4000);
      await clickSel('#equation-overlay [data-testid="eq-input-format"] button:nth-child(2)');
      await clickSel('#equation-overlay .eq-input');
      await E(`document.querySelector('#equation-overlay .eq-input').value = ''; 1`);
      await type('(a+b)/c', 15); await sleep(200);
      ok(await E(`!!document.querySelector('#equation-overlay .eq-preview mfrac')`), 'built-up preview');
      await clickSel('#equation-overlay [data-testid="eq-input-format"] button:nth-child(1)'); await sleep(150);
      ok(await E(`document.querySelector('#equation-overlay .eq-input').value`) === '\\frac{a+b}{c}', 'converted to LaTeX');
      await dialogBtn('equation', 'Insert'); await sleep(400);
      const eq = await E('__msm.store.selected()[0]');
      ok(eq?.type === 'equation' && eq.latex === '\\frac{a+b}{c}', `equation ${JSON.stringify(eq?.latex)}`);
      await menuPath('format', 'Equation Conversions', 'Linear'); await sleep(300);
      ok(await E(`__msm.store.selected()[0].format`) === 'linear' && await E(`!!__tm.node(__msm.store.selection[0]).querySelector('.eq-linear')`), 'linear');
      await menuPath('format', 'Equation Conversions', 'Professional'); await sleep(300);
      ok(await E(`!__msm.store.selected()[0].format`) && await E(`!!__tm.node(__msm.store.selection[0]).querySelector('math')`), 'professional');
      await E(`__msm.store.change('eq', () => { const e = __msm.store.selected()[0]; e.y = 520; }); 1`);
      noErrors();
    });

    await test('equation', '[F:TXM-024] Alt+= in a text box inserts an inline equation (UnicodeMath) drawn as MathML inside the paragraph', async () => {
      await tidy();
      const id = await E(`__tm.text('Area is ')`);
      const r = await E(`__tm.elRect('${id}')`);
      await dblclick(r.x + r.w - 10, r.cy); await key('End');
      await key('=', ['alt']);
      await p.waitFor('__tm.visible("equation")', 4000);
      await E(`(() => { const s = document.querySelector('#equation-overlay [data-testid="eq-input-format"] button:nth-child(2)'); if (!s.classList.contains('on')) s.click(); return 1; })()`);
      await clickSel('#equation-overlay .eq-input');
      await E(`document.querySelector('#equation-overlay .eq-input').value = ''; 1`);
      await type('πr^2', 15);
      await dialogBtn('equation', 'Insert'); await sleep(400);
      await key('Escape'); await sleep(300);
      const run = await E(`__tm.byId('${id}').text.paragraphs[0].runs.find((r) => r.math)`);
      ok(run && /\\pi/.test(run.math.latex) && /r\^\{2\}/.test(run.math.latex), `math run ${JSON.stringify(run)}`);
      ok(await E(`!!__tm.node('${id}').querySelector('.tp-math math msup')`), 'MathML in the paragraph');
      noErrors();
    });

    // ───────────── AutoCorrect / AutoFit ─────────────
    await test('autocorrect', '[F:TXM-055] typing: smart quotes, (c), --, 1/2, sentence capital, automatic bullets, URL → link', async () => {
      await freshDeck();
      const id = await E(`__tm.text('')`);
      const r = await E(`__tm.elRect('${id}')`);
      await dblclick(r.cx, r.cy);
      await type('he said "hi" (c) a--b 1/2 www.example.com done. next ', 20);
      await sleep(200);
      await key('Escape'); await sleep(300);
      const txt = await E(`__tm.plain('${id}')`);
      ok(txt.startsWith('He said “hi” © a—b ½ www.example.com done. Next'), `corrected: ${txt}`);
      ok(await E(`__tm.byId('${id}').text.paragraphs[0].runs.some((r) => r.link && /example\\.com/.test(typeof r.link === 'string' ? r.link : r.link.url))`), 'hyperlink');
      const id2 = await E(`__tm.text('')`);
      const r2 = await E(`__tm.elRect('${id2}')`);
      await dblclick(r2.cx, r2.cy);
      await type('- item', 25); await sleep(200);
      await key('Escape'); await sleep(300);
      const p0 = await E(`__tm.byId('${id2}').text.paragraphs[0]`);
      ok(p0.bullet?.type === 'char' && p0.runs.map((x) => x.text).join('') === 'item', `automatic bullet ${JSON.stringify(p0)}`);
      noErrors();
    });

    await test('autocorrect', '[F:TXM-027][F:TXM-060] Settings › Proofing › AutoCorrect: options and a replacement added to the list', async () => {
      await E(`__msm.run('autoCorrectOptions')`); await sleep(600);
      ok(await E(`document.querySelector('#settings-overlay .set-tab.active')?.dataset.tab`) === 'autocorrect', 'opens on the AutoCorrect tab');
      await E(`document.querySelector('#settings-overlay .set-tab[data-tab=acList]').click()`); await sleep(300);   // the replacement list is the next tab
      ok(await E(`!!document.querySelector('[data-testid="ac-list"]')`), 'list in Settings');
      ok(Number((await E(`document.querySelector('.tm-ac-count').textContent`)).match(/[0-9]+/)[0]) > 50, 'Korean and English entries');
      ok(await E(`document.querySelectorAll('[data-testid="ac-list"] .tm-ac-row').length`) >= 12, 'a page of entries');
      // the whole list box is visible: columns and pages, no scroll bar inside it or the tab
      ok(await E(`(() => { const l = document.querySelector('[data-testid="ac-list"]'); return l.scrollWidth <= l.clientWidth + 1 && l.scrollHeight <= l.clientHeight + 1; })()`), 'list box: nothing cut off');
      ok(await E(`(() => { const p = document.querySelector('#settings-overlay .set-pane:not(.set-probe)'); return p.scrollHeight <= p.clientHeight + 1; })()`), 'tab: no scroll bar');
      ok(await E(`document.querySelectorAll('[data-testid="ac-list"] .tm-ac-col').length`) >= 3, 'several columns');
      ok(await E(`[...document.querySelectorAll('[data-testid="ac-list"] .tm-ac-from, [data-testid="ac-list"] .tm-ac-to')].every((x) => x.scrollWidth <= x.clientWidth + 1)`), 'no entry cut short');
      const page1 = await E(`document.querySelector('[data-testid="ac-list"] .tm-ac-from').textContent`);
      ok(/^1 [/] [2-9]/.test(await E(`document.querySelector('.tm-ac-page-info').textContent`)), 'pages');
      await clickSel('.tm-ac-next'); await sleep(150);
      ok(/^2 [/]/.test(await E(`document.querySelector('.tm-ac-page-info').textContent`)) && (await E(`document.querySelector('[data-testid="ac-list"] .tm-ac-from').textContent`)) !== page1, 'next page');
      await clickSel('.tm-ac-prev'); await sleep(150);
      // a click on an entry puts it in the boxes above to change it
      await clickSel('[data-testid="ac-list"] .tm-ac-row'); await sleep(150);
      ok(await E(`document.querySelector('.tm-ac-new-from').value`) === page1, 'click fills the boxes');
      await E(`document.querySelector('.tm-ac-new-from').value = ''; document.querySelector('.tm-ac-new-to').value = ''; 1`);
      await clickSel('.tm-ac-new-from'); await type('qqq', 10);
      await clickSel('.tm-ac-new-to'); await type('Quick brown', 10);
      await key('Enter'); await sleep(200);
      ok(await E(`__msm.settings.get('autoCorrect').list[0][0]`) === 'qqq', 'saved');
      await E(`document.querySelectorAll('.dialog-overlay.visible .dialog-close-btn').forEach((b) => b.click()); 1`); await sleep(300);
      const id = await E(`__tm.text('')`);
      const r = await E(`__tm.elRect('${id}')`);
      await dblclick(r.cx, r.cy);
      await type('qqq ', 25); await key('Escape'); await sleep(300);
      ok((await E(`__tm.plain('${id}')`)).startsWith('Quick brown'), `replaced: ${await E(`__tm.plain('${id}')`)}`);
      await E(`__msm.settings.set('autoCorrect', {}); 1`);
      noErrors();
    });

    await test('autocorrect', '[F:TXM-056] the AutoFit Options button on overflowing text: Change to Two Columns, Split Text Between Two Slides', async () => {
      await freshDeck();
      await E(`__msm.store.change('layout', (d) => { const s = __msmTm.makeSlide(d, 'title-content'); d.slides = [s]; }); __msm.store.goto(__msm.store.doc.slides[0].id); 1`);
      await sleep(300);
      const id = await E(`(() => { const b = __msm.store.slide.elements.find((e) => e.placeholder === 'body'); __msm.store.change('long', () => { const p0 = b.text.paragraphs[0]; b.text.autofit = 'none'; b.text.paragraphs = Array.from({ length: 14 }, (_, i) => ({ ...JSON.parse(JSON.stringify(p0)), runs: [{ ...p0.runs[0], text: 'Point number ' + (i + 1) }] })); }); return b.id; })()`);
      await sleep(300);
      const r = await E(`__tm.elRect('${id}')`);
      await dblclick(r.cx, r.y + 30); await type('!'); await sleep(400);
      ok(await E(`!!document.getElementById('tm-autofit-btn')`), 'AutoFit Options button');
      await clickSel('#tm-autofit-btn'); await sleep(300);
      const labels = await E('__tm.labels()');
      ok(['AutoFit Text to Placeholder', 'Stop Fitting Text to This Placeholder', 'Split Text Between Two Slides', 'Continue on a New Slide', 'Change to Two Columns'].every((x) => labels.includes(x)), `menu ${labels}`);
      await pickMenu('Change to Two Columns'); await sleep(300);
      ok(await E(`__tm.byId('${id}').text.columns`) === 2, 'two columns');
      await dblclick(r.cx, r.y + 30); await type('!'); await sleep(400);
      if (await E(`!!document.getElementById('tm-autofit-btn')`)) { await clickSel('#tm-autofit-btn'); await sleep(250); await pickMenu('Split Text Between Two Slides'); }
      else { await E(`import('/js/textmore/autocorrectUi.js').then((m) => m.splitBetweenSlides('${id}'))`); }
      await sleep(500);
      ok(await E('__msm.store.doc.slides.length') === 2, 'split over two slides');
      noErrors();
    });

    // ───────────── named styles ─────────────
    await test('styles', '[F:TXM-028][F:TXM-029][F:TXM-030][F:TXM-031] Styles pane: apply a paragraph style, create, update, delete', async () => {
      await freshDeck();
      const id = await E(`__tm.text('Styled text\\nSecond')`);
      await sleep(200);
      await menuPath('format', 'Styles', 'Styles Pane'); await sleep(500);
      ok(await E(`document.querySelectorAll('#inspector .tm-style-list').length`) === 3, 'paragraph, character and list styles');
      await clickSel('#inspector .tm-style-list[data-kind="paragraph"] .tm-style-item[data-style="ps-heading"]'); await sleep(300);
      ok(await E(`__tm.byId('${id}').text.paragraphs.every((p) => p.pStyle === 'ps-heading' && p.runs[0].b)`), 'Heading applied');
      await clickSel('#inspector .tm-style-list[data-kind="list"] .tm-style-item[data-style="ls-numbered"]'); await sleep(300);
      ok(await E(`__tm.byId('${id}').text.paragraphs[0].bullet?.type`) === 'num', 'list style');
      await E(`__msm.store.change('c', () => { for (const p of __tm.byId('${id}').text.paragraphs) p.runs[0].color = '#00aa00'; }); 1`);
      await sleep(400);
      await E(`[...document.querySelectorAll('#inspector .tm-style-list[data-kind="paragraph"] ~ .ibtn-row .ibtn')].find((b) => /Update/.test(b.textContent)).dataset.tmU = '1'; 1`);
      await clickSel('#inspector [data-tm-u="1"]'); await sleep(300);
      ok(await E(`__msm.store.doc.namedStyles.paragraph.find((s) => s.id === 'ps-heading').run.color`) === '#00aa00', 'style updated from the selection');
      await E(`[...document.querySelectorAll('#inspector .tm-style-list[data-kind="character"] ~ .ibtn-row .ibtn')].find((b) => /New/.test(b.textContent)).dataset.tmN = '1'; 1`);
      await clickSel('#inspector [data-tm-n="1"]'); await sleep(400);
      await E(`(() => { const i = document.querySelector('.dialog-overlay.visible input'); i.value = 'Green words'; return 1; })()`);
      await key('Enter'); await sleep(400);
      ok(await E(`__msm.store.doc.namedStyles.character.some((s) => s.name === 'Green words')`), 'character style created');
      const n = await E('__msm.store.doc.namedStyles.paragraph.length');
      await E(`import('/js/textmore/stylesUi.js').then((m) => m.deleteStyle('paragraph', 'ps-heading', { ask: false }))`); await sleep(200);
      ok(await E('__msm.store.doc.namedStyles.paragraph.length') === n - 1 && await E(`__tm.byId('${id}').text.paragraphs[0].pStyle`) === undefined, 'deleted, formatting kept');
      noErrors();
    });

    // ───────────── Diagram Graphic ─────────────
    await test('diagram', '[F:TXM-032][F:TXM-033][F:TXM-034][F:TXM-035][F:TXM-036][F:TXM-041] Diagram Graphic Design from the context menu: add shapes after / before / above / below / assistant', async () => {
      await freshDeck();
      await E(`__msm.store.change('blank', (d) => { d.slides[0].elements = []; }); 1`);
      const id = await E(`__tm.text('CEO\\nCTO\\nCFO')`);
      await E(`(() => { const e = __tm.byId('${id}'); __msm.store.change('lv', () => { e.text.paragraphs[1].level = 1; e.text.paragraphs[2].level = 1; }); __msm.store.select([e.id]); return 1; })()`);
      await E(`import('/js/extras/diagramUi.js').then((m) => { m.convertToDiagram('orgChart'); })`); await sleep(400);
      const g = await E('__msm.store.selected()[0]');
      ok(g?.diagram?.variant === 'orgChart', 'diagram graphic');
      const count = () => E(`__msm.store.slide.elements.find((e) => e.diagram).diagram.items.length`);
      const n0 = await count();
      const r = await E(`__tm.elRect(__msm.store.slide.elements.find((e) => e.diagram).id)`);
      await openMenuAt(r.cx, r.cy);
      await pickMenu('Diagram Graphic Design', { hover: true });
      await pickMenu('Add Shape After'); await sleep(400);
      ok(await count() === n0 + 1, 'Add Shape After');
      for (const [label, cmd] of [['Add Shape Before', 'saAddBefore'], ['Add Shape Above', 'saAddAbove'], ['Add Shape Below', 'saAddBelow'], ['Add Assistant', 'saAddAssistant']]) {
        const before = await count();
        await E(`__msm.run('${cmd}')`); await sleep(300);
        ok(await count() === before + 1, label);
      }
      ok(await E(`(__msm.store.slide.elements.find((e) => e.diagram).diagram.assist || []).length`) === 1, 'assistant marked');
      const before = await count();
      await E(`__msm.run('saDeleteShape')`); await sleep(300);
      ok(await count() === before - 1, 'Delete Shape');
      noErrors();
    });

    await test('diagram', '[F:TXM-043][F:TXM-037][F:TXM-038][F:TXM-039][F:TXM-040] the Text Pane: type, Enter adds, Tab demotes, Shift+Tab promotes, Alt+Shift+arrows move', async () => {
      await tidy();
      const gid = await E(`__msm.store.slide.elements.find((e) => e.diagram).id`);
      await E(`__msm.store.select(['${gid}']); 1`); await sleep(500);
      await E(`__msm.run('saTextPane')`); await sleep(500);
      ok(await E(`!!document.querySelector('#inspector [data-testid="sa-textpane"]')`), `Text Pane ${await E(`JSON.stringify([__msm.store.selection, __msm.store.selected()[0]?.type, !!__msm.store.selected()[0]?.diagram, document.querySelector('#inspector')?.textContent.slice(0, 200)])`)}`);
      const levels = () => E(`__msm.store.slide.elements.find((e) => e.diagram).diagram.levels`);
      const items = () => E(`__msm.store.slide.elements.find((e) => e.diagram).diagram.items`);
      await clickSel('#inspector .tm-sa-row:first-child input');
      await key('a', ['ctrl']); await type('Boss', 15); await sleep(700);
      ok((await items())[0] === 'Boss', `typed ${await items()}`);
      const n = (await items()).length;
      await key('Enter');
      ok(await until(`__msm.store.slide.elements.find((e) => e.diagram).diagram.items.length === ${n + 1}`), `Enter adds a shape: items=${await items()} focus=${await E('document.activeElement?.tagName + "/" + document.activeElement?.dataset?.i + "/" + document.activeElement?.value')} tab=${await E('document.querySelector("#inspector").textContent.slice(0, 80)')}`);
      await sleep(300);
      await type('Deputy', 15); await sleep(700);
      const i = (await items()).indexOf('Deputy');
      await key('Tab'); await sleep(500);
      ok((await levels())[i] === 1, `Tab demotes ${await levels()} i=${i} items=${await items()} focus=${await E('document.activeElement?.dataset?.i + "/" + document.activeElement?.value')}`);
      await key('Tab', ['shift']); await sleep(500);
      ok((await levels())[(await items()).indexOf('Deputy')] === 0, 'Shift+Tab promotes');
      const before = (await items()).indexOf('Deputy');
      await key('ArrowUp', ['alt', 'shift']); await sleep(500);
      ok((await items()).indexOf('Deputy') < before, `moved up ${await items()}`);
      await key('ArrowDown', ['alt', 'shift']); await sleep(500);
      ok((await items()).indexOf('Deputy') === before, 'moved down');
      noErrors();
    });

    await test('diagram', '[F:TXM-044][F:TXM-045][F:TXM-042][F:TXM-046][F:TXM-058] Change Colors / Diagram Graphic Styles galleries, Right to Left, layouts, Reset Graphic', async () => {
      const gid = await E(`__msm.store.slide.elements.find((e) => e.diagram).id`);
      await E(`__msm.store.select(['${gid}']); __msm.ui.showInspector('format'); 1`);
      try { await p.waitFor(`!!document.querySelector('#inspector .tm-sa-design')`, 4000); } catch { /* checked below */ }
      ok(await E(`!!document.querySelector('#inspector .tm-sa-design')`), 'Diagram Graphic Design section in the Format pane');
      await E(`[...document.querySelectorAll('#inspector .tm-sa-design .ibtn')].find((b) => /Colors/.test(b.textContent)).dataset.tmC = '1'; 1`);
      await clickSel('#inspector [data-tm-c="1"]');
      await p.waitFor('__tm.visible("sa-colors")', 4000);
      await clickSel('#sa-colors-overlay .tm-sa-cell[data-id="accent3"]'); await sleep(400);
      const sa = () => E(`__msm.store.slide.elements.find((e) => e.diagram).diagram`);
      ok((await sa()).colors === 'accent3', 'colours');
      await E(`__msm.run('saStyles')`);
      await p.waitFor('__tm.visible("sa-styles")', 4000);
      await clickSel('#sa-styles-overlay .tm-sa-cell[data-id="polished"]'); await sleep(400);
      ok((await sa()).style === 'polished', 'style');
      ok(await E(`__msm.store.slide.elements.find((e) => e.diagram).children.filter((c) => c.saItem != null).every((c) => c.fill.color === 'theme:accent3' && c.format3d)`), 'drawn with both');
      await E(`__msm.store.select([__msm.store.slide.elements.find((e) => e.diagram).id]); 1`);
      await E(`__msm.run('saRtl')`); await sleep(300);
      ok((await sa()).rtl === true, 'right to left');
      await E(`__msm.store.select([__msm.store.slide.elements.find((e) => e.diagram).id]); __msm.ui.showInspector('format'); 1`); await sleep(400);
      await E(`(() => { const s = document.querySelector('#inspector .tm-sa-design select'); s.value = 'basicCycle'; s.dispatchEvent(new Event('change')); return 1; })()`); await sleep(400);
      ok((await sa()).variant === 'basicCycle' && (await sa()).colors === 'accent3', 'layout switched, colours kept');
      await E(`__msm.store.select([__msm.store.slide.elements.find((e) => e.diagram).id]); __msm.run('saReset')`); await sleep(300);
      ok(!(await sa()).colors && !(await sa()).style && !(await sa()).rtl, 'reset');
      noErrors();
    });

    await test('panes', 'Task Pane audit of the textmore panes: Diagram Graphic Design, Text Pane, Styles, Reuse Slides (labels, columns, 26 px controls, nothing cut)', async () => {
      await tidy();
      const audit = async (what) => { await sleep(500); const r = await E(AUDIT_JS); ok(!r.problems.length, `${what}: ${r.problems.slice(0, 6).join(' | ')}`); };
      await E(`__msm.store.select([__msm.store.slide.elements.find((e) => e.diagram).id]); __msm.ui.showInspector('format'); 1`);
      await audit('Format › Diagram Graphic Design');
      await E(`__msm.ui.showInspector('saText'); 1`);
      await audit('Diagram Graphic Text Pane');
      await E(`__msm.ui.showInspector('styles'); 1`);
      await audit('Styles');
      await E(`__msm.ui.showInspector('reuse'); 1`);
      await audit('Reuse Slides');
      noErrors();
    });
  } finally {
    try { p?.close(); } catch { /* */ }
    await b.close();
  }
}
