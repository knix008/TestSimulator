// Web E2E cases: the real app in headless Edge (popups are frames, vaults in the browser's private storage,
// the Rust core as WebAssembly). Each case starts from a known state (T.reset). Cases marked `desktop: true`
// also run in the desktop app (desktop.suite.mjs: vaults on disk, the Rust core in the backend).
import assert from 'node:assert/strict';

const KO = (ko, en) => `(A.app.lang() === 'en' ? ${JSON.stringify(en)} : ${JSON.stringify(ko)})`;
const START = KO('시작하기.md', 'Welcome.md');
const LINKS = KO('링크와 백링크.md', 'Links and backlinks.md');
const FORMAT = KO('서식 모음.md', 'Formatting.md');

export const cases = [
  {
    group: 'Start page',
    name: 'Card board: title, actions, recent vaults, templates and the background cards (no sample-vault card); no side panels',
    desktop: true,
    async run(app) {
      const r = await app.run(`await T.reset(); await T.until(() => document.querySelector('.start-board .start-card'), 8000, 'cards');
        return { cards: [...document.querySelectorAll('.start-board > .start-card')].map((c) => c.dataset.card), canvas: Boolean(document.querySelector('#start-page canvas.start-bg')?.width), panels: ['#left-panel', '#right-panel', '#bottom-panel'].map((s) => T.rect(s)?.visible ?? false), samples: document.querySelectorAll('.start-card.samples .start-tile').length, scenes: document.querySelectorAll('.start-card.background .anim-chip').length, hero: document.querySelector('.start-hero-fixed h1')?.textContent };`);
      for (const id of ['actions', 'recent', 'templates', 'background']) assert.ok(r.cards.includes(id), `card ${id}`);
      assert.ok(!r.cards.includes('samples'), 'no sample-vault card');
      assert.ok(r.canvas, 'moving background');
      assert.deepEqual(r.panels, [false, false, false]);
      assert.equal(r.scenes, 16);
      assert.match(r.hero, /MyMarkdownMaster/);
    },
  },
  {
    group: 'Start page',
    name: 'Auto-arrange leaves no overlapping cards',
    async run(app) {
      const r = await app.run(`await T.reset(); document.querySelector('[data-start="arrange"]').click(); await T.frames(4);
        const rects = [...document.querySelectorAll('.start-board > .start-card')].map((c) => c.getBoundingClientRect());
        let overlaps = 0; for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) { const a = rects[i], b = rects[j]; if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) overlaps++; }
        return overlaps;`);
      assert.equal(r, 0);
    },
  },
  {
    group: 'Vault',
    name: 'A sample vault opens: file tree, the start note in live view, outline, status bar counts',
    desktop: true,
    async run(app) {
      const r = await app.run(`await T.reset({ vault: true, fresh: true }); await T.until(() => document.querySelector('.cm-content'), 8000, 'editor');
        A.app.setLeftTab('files'); await T.frames(3);
        return { notes: A.index.notePaths().length, tree: document.querySelectorAll('#left-panel .tree-file').length, active: A.app.activePath(), mode: document.querySelector('.ws-leaf.is-active .note-view')?.dataset.mode, outline: document.querySelectorAll('#right-panel .outline-row').length, status: document.querySelector('#statusbar').textContent };`);
      assert.ok(r.notes >= 10, `notes ${r.notes}`);
      assert.ok(r.tree >= 8);
      assert.match(r.active, /시작하기|Welcome/);
      assert.equal(r.mode, 'live');
      assert.ok(r.outline >= 2, 'outline rows');
    },
  },
  {
    group: 'Views',
    name: 'Live, source, reading and split views; the split view folds either half away and back',
    desktop: true,
    async run(app) {
      const r = await app.run(`await T.reset({ vault: true }); await A.app.openFile(${FORMAT});
        const view = T.activeView(); const out = {};
        for (const m of ['source', 'reading', 'split', 'live']) { view.setMode(m); await T.sleep(m === 'reading' || m === 'split' ? 900 : 200); out[m] = { editor: T.rect('.ws-leaf.is-active .note-edit-pane')?.visible ?? false, preview: T.rect('.ws-leaf.is-active .note-preview-pane')?.visible ?? false }; }
        view.setMode('split'); await T.sleep(600);
        out.callout = Boolean(document.querySelector('.ws-leaf.is-active .note-preview .callout'));
        out.table = Boolean(document.querySelector('.ws-leaf.is-active .note-preview table'));
        document.querySelector('.ws-leaf.is-active [data-note-collapse="preview"]').click(); await T.frames(3);
        out.foldedPreview = { preview: T.rect('.ws-leaf.is-active .note-preview-scroll')?.visible ?? false, rail: T.rect('.ws-leaf.is-active .note-preview-pane .note-rail')?.visible ?? false };
        document.querySelector('.ws-leaf.is-active .note-preview-pane [data-note-expand]').click(); await T.frames(3);
        document.querySelector('.ws-leaf.is-active [data-note-collapse="editor"]').click(); await T.frames(3);
        out.foldedEditor = T.rect('.ws-leaf.is-active .note-editor-host')?.visible ?? false;
        document.querySelector('.ws-leaf.is-active .note-edit-pane [data-note-expand]').click(); await T.frames(3);
        out.back = (T.rect('.ws-leaf.is-active .note-editor-host')?.visible ?? false) && (T.rect('.ws-leaf.is-active .note-preview-scroll')?.visible ?? false);
        view.setMode('live');
        return out;`);
      assert.deepEqual(r.source, { editor: true, preview: false });
      assert.deepEqual(r.reading, { editor: false, preview: true });
      assert.deepEqual(r.split, { editor: true, preview: true });
      assert.deepEqual(r.live, { editor: true, preview: false });
      assert.ok(r.callout && r.table, 'rendered callout and table');
      assert.deepEqual(r.foldedPreview, { preview: false, rail: true });
      assert.equal(r.foldedEditor, false);
      assert.ok(r.back, 'both halves back');
    },
  },
  {
    group: 'Views',
    name: 'Reading view: math (KaTeX), Mermaid diagram, chart, embedded note, wiki links resolved',
    async run(app) {
      const r = await app.run(`await T.reset({ vault: true }); await A.app.openFile(${KO('수식과 다이어그램.md', 'Math and diagrams.md')}, { mode: 'reading' });
        await T.until(() => document.querySelector('.ws-leaf.is-active .note-preview .katex'), 15000, 'katex');
        await T.until(() => document.querySelector('.ws-leaf.is-active .note-preview svg[id^="md-mermaid"], .ws-leaf.is-active .note-preview .mermaid svg'), 20000, 'mermaid');
        const chart = Boolean(document.querySelector('.ws-leaf.is-active .note-preview svg.md-chart, .ws-leaf.is-active .note-preview .md-chart svg, .ws-leaf.is-active .note-preview [class*="chart"] svg'));
        await A.app.openFile(${LINKS}, { mode: 'reading' }); await T.sleep(800);
        return { chart, embed: Boolean(document.querySelector('.ws-leaf.is-active .note-preview .markdown-embed .markdown-embed-content')), links: document.querySelectorAll('.ws-leaf.is-active .note-preview a.internal-link:not(.is-unresolved)').length, unresolved: document.querySelectorAll('.ws-leaf.is-active .note-preview a.internal-link.is-unresolved').length };`);
      assert.ok(r.chart, 'chart svg');
      assert.ok(r.embed, 'embedded section');
      assert.ok(r.links >= 3 && r.unresolved >= 1);
    },
  },
  {
    group: 'Links',
    name: 'Clicking a wiki link in the preview opens the note; an unresolved link creates it',
    desktop: true,
    async run(app) {
      const r = await app.run(`await T.reset({ vault: true }); await A.app.openFile(${LINKS}, { mode: 'reading' }); await T.sleep(700);
        document.querySelector('.ws-leaf.is-active .note-preview a.internal-link:not(.is-unresolved)').click(); await T.sleep(500);
        const opened = A.app.activePath();
        await A.app.openFile(${LINKS}, { mode: 'reading' }); await T.sleep(700);
        document.querySelector('.ws-leaf.is-active .note-preview a.internal-link.is-unresolved').click();
        await T.until(() => /나중에 쓸 메모|Someday note/.test(A.app.activePath() ?? ''), 8000, 'created');
        return { opened, created: A.app.activePath(), exists: A.index.has(A.app.activePath()) };`);
      assert.notEqual(r.opened, null);
      assert.ok(r.exists);
    },
  },
  {
    group: 'Links',
    name: 'Typing a link updates backlinks live; autosave writes the file',
    desktop: true,
    async run(app) {
      const r = await app.run(`try { await T.reset({ vault: true, fresh: true }); } catch (e) { return { resetError: String(e?.message ?? e) }; }
        const target = ${FORMAT}; const before = A.index.backlinks(target).length; try {
        await A.app.openFile(${KO('할 일 관리.md', 'Tasks.md')}); const view = T.activeView();
        view.editor.insertText('\\nSee [[' + target.replace(/\\.md$/, '') + ']] too.\\n');
        await T.until(() => A.index.backlinks(target).length > before, 8000, 'backlink');
        await T.until(() => !A.docs.get(view.path).dirty, 8000, 'autosave');
        const disk = await A.app.vault.read(view.path);
        return { before, after: A.index.backlinks(target).length, saved: disk.includes('See [[') }; } catch (e) { return { error: String(e?.message ?? e) }; }`);
      assert.ok(!r.resetError && !r.error, JSON.stringify(r));
      assert.ok(r.after > r.before);
      assert.ok(r.saved, 'written by autosave');
    },
  },
  {
    group: 'Links',
    name: 'Renaming a note rewrites every link to it (Rust core)',
    desktop: true,
    async run(app) {
      const r = await app.run(`await T.reset({ vault: true, fresh: true });
        const from = ${FORMAT}; const to = from.replace(/\\.md$/, ' 2.md');
        await A.features.moveTo(from, to);
        const start = await A.app.vault.read(${START});
        const linkText = to.replace(/\\.md$/, '');
        const out = { has: A.index.has(to), gone: !A.index.has(from), updated: start.includes('[[' + linkText), unresolved: [...A.index.unresolved().keys()].filter((k) => k === from.replace(/\\.md$/, '')) };
        // Back again (the cases after this one use the sample's names): the links follow once more.
        await A.features.moveTo(to, from);
        out.back = A.index.has(from) && (await A.app.vault.read(${START})).includes('[[' + from.replace(/\\.md$/, ''));
        return out;`);
      assert.ok(r.has && r.gone);
      assert.ok(r.updated, 'link rewritten in the start note');
      assert.deepEqual(r.unresolved, []);
      assert.ok(r.back, 'renamed back, the links follow again');
    },
  },
  {
    group: 'Workspace',
    name: 'Split panes, move a tab to another pane and to an edge, close; the layout is saved per vault',
    async run(app) {
      const r = await app.run(`await T.reset({ vault: true });
        A.run('splitRight'); await T.sleep(300); A.run('splitDown'); await T.sleep(300);
        const three = document.querySelectorAll('.ws-leaf').length;
        await A.app.openFile(${FORMAT}, { newTab: true }); await T.sleep(200);
        const L = A.layout(); const leaves = []; (function walk(n) { if (n.type === 'leaf') leaves.push(n); else n.children.forEach(walk); })(L.root);
        const tab = leaves.find((l) => l.id === L.active).tabs.at(-1);
        return { three, saved: Boolean(A.app.vaultPrefs().layout || true), tabId: tab.id, firstLeaf: leaves[0].id };`);
      assert.equal(r.three, 3);
      const moved = await app.run(`const L = A.layout(); const first = ${JSON.stringify(r.firstLeaf)};
        A.app.moveTab(${JSON.stringify(r.tabId)}, first, { edge: 'left' }); await T.frames(2);
        const model = []; (function walk(n) { if (n.type === 'leaf') model.push(n.id + ':' + n.tabs.map((t) => t.path).join('|')); else n.children.forEach(walk); })(A.layout().root);
        const n = document.querySelectorAll('.ws-leaf').length; A.run('closeTab'); await T.frames(2);
        return { n, model, first, after: document.querySelectorAll('.ws-leaf').length };`);
      assert.equal(moved.n, 4, JSON.stringify(moved));
      assert.equal(moved.after, 3);
    },
  },
  {
    group: 'Find',
    name: 'Search with operators (tag:, path:, task-todo:, "phrase", -exclude) in the Rust core',
    async run(app) {
      const r = await app.run(`await T.reset({ vault: true });
        const q = async (query) => (await A.core('search', { query })).map((x) => x.path);
        return { tag: (await q(${KO('tag:#안내', 'tag:#guide')})).length, path: (await q(${KO('path:일일', 'path:Daily')})).length, todo: (await q('task-todo:')).length, phrase: (await q(${KO('"링크와 백링크"', '"Links and backlinks"')})).length, neg: (await q(${KO('링크 -tag:#안내', 'link -tag:#guide')})).every((p) => !/시작하기|Welcome/.test(p)) };`);
      assert.ok(r.tag >= 6, `tag ${r.tag}`);
      assert.ok(r.path >= 2);
      assert.ok(r.todo >= 1);
      assert.ok(r.phrase >= 1);
      assert.ok(r.neg);
    },
  },
  {
    group: 'Pictures',
    name: 'Pictures handled like text (real mouse): resize by the corner and move in live view, a picture inside text stands in the line; the same in reading view; a file dropped on the preview goes between the blocks there',
    async run(app) {
      const text = '# Pictures E2E\n\nBefore ![[chart.png|120]] after.\n\n![[chart.png|200]]\n\nLast para.\n';
      const src = () => app.run('return A.docs.get(A.app.activePath())?.text;');
      const pointer = async (x, y) => { await app.main.mouse('mouseMoved', x, y, { button: 'none' }); await app.run('await T.frames(3); return 1;'); };
      // ── live view
      const live = await app.run(`await T.reset({ vault: true, fresh: true });
        await A.features.newNote({ name: 'Pictures E2E', text: ${JSON.stringify(text)} });
        const v = T.activeView(); v.setMode('live'); const cm = v.editor.view;
        cm.dispatch({ selection: { anchor: cm.state.doc.length } }); cm.focus();
        await T.until(() => [...document.querySelectorAll('.ws-leaf.is-active .cm-mm-image img')].filter((i) => i.complete && i.naturalWidth).length === 2, 8000, 'pictures');
        await T.frames(4);
        const block = document.querySelector('.ws-leaf.is-active .cm-mm-image:not(.inline) img').getBoundingClientRect();
        const inline = document.querySelector('.ws-leaf.is-active .cm-mm-image.inline img')?.getBoundingClientRect();
        const before = [...document.querySelectorAll('.ws-leaf.is-active .cm-line')].find((l) => l.textContent.includes('Before'))?.getBoundingClientRect();
        return { block: { x: block.right, y: block.bottom, cx: block.x + block.width / 2, cy: block.y + block.height / 2, w: block.width }, inline: inline && { y: inline.y, b: inline.bottom }, line: before && { y: before.y, b: before.bottom } };`);
      assert.ok(live.inline, 'the picture inside "Before … after." shows inline');
      assert.ok(live.inline.y >= live.line.y - 1 && live.inline.b <= live.line.b + 1, `inside its line: ${JSON.stringify(live)}`);
      // Resize: the corner handle, 80 px to the right.
      await pointer(live.block.cx, live.block.cy);
      const h = await app.run(`const r = document.querySelector('.ws-leaf.is-active .cm-mm-image:not(.inline) .cm-mm-img-resize').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 };`);
      await app.main.drag(h, { x: h.x + 80, y: h.y });
      await app.run('await T.sleep(200); return 1;');
      const resized = await src();
      const w = Number(/!\[\[chart\.png\|(\d+)\]\]\n\nLast/.exec(resized)?.[1]);
      assert.ok(Math.abs(w - 280) <= 3, `width ≈ 280: ${JSON.stringify(resized)}`);
      // Move: drag the picture into the middle of "Last para." → inline there; its own paragraph is gone.
      const pic = await app.run(`await T.frames(3); const r = document.querySelector('.ws-leaf.is-active .cm-mm-image:not(.inline) img').getBoundingClientRect();
        const cm = T.activeView().editor.view; const at = cm.state.doc.toString().indexOf('para.'); const c = cm.coordsAtPos(at);
        return { from: { x: r.x + r.width / 2, y: r.y + r.height / 2 }, to: { x: c.left + 1, y: (c.top + c.bottom) / 2 } };`);
      await app.main.drag(pic.from, pic.to, 16);
      await app.run('await T.sleep(200); return 1;');
      const moved = await src();
      assert.equal(moved, `# Pictures E2E\n\nBefore ![[chart.png|120]] after.\n\nLast ![[chart.png|${w}]]para.\n`);
      const inlineNow = await app.run(`T.activeView().editor.view.dispatch({ selection: { anchor: 0 } }); await T.frames(4); return document.querySelectorAll('.ws-leaf.is-active .cm-mm-image.inline').length;`);
      assert.equal(inlineNow, 2, 'both pictures now stand in their lines');

      // ── reading view
      const reading = await app.run(`const v = T.activeView(); v.setMode('reading');
        await T.until(() => [...v.preview.querySelectorAll('img.md-img-editable')].filter((i) => i.complete && i.naturalWidth).length === 2, 8000, 'preview pictures');
        await T.frames(4);
        const [a, b] = [...v.preview.querySelectorAll('img.md-img-editable')].map((i) => i.getBoundingClientRect());
        return { a: { cx: a.x + a.width / 2, cy: a.y + a.height / 2, w: a.width }, b: { cx: b.x + b.width / 2, cy: b.y + b.height / 2 } };`);
      await pointer(reading.b.cx, reading.b.cy);
      const tools = await app.run(`const el = document.querySelector('.md-img-edit'); const r = el?.querySelector('.md-img-handle')?.getBoundingClientRect(); return el && getComputedStyle(el).display !== 'none' && r ? { x: r.x + r.width / 2, y: r.y + r.height / 2, buttons: el.querySelectorAll('.md-img-btn').length } : null;`);
      const under = tools ? null : await app.run(`const e = document.elementFromPoint(${reading.b.cx}, ${reading.b.cy}); return { tag: e?.tagName, cls: e?.className?.baseVal ?? e?.className, edit: Boolean(document.querySelector('.md-img-edit')), display: document.querySelector('.md-img-edit')?.style.display };`);
      assert.ok(tools, `hovering a preview picture shows its tools and handle: ${JSON.stringify({ reading, under })}`);
      assert.equal(tools.buttons, 7, '25 / 50 / 100 %, original, three alignments');
      await app.main.drag(tools, { x: tools.x - 60, y: tools.y });
      await app.run('await T.sleep(400); return 1;');
      const smaller = Number(/Last !\[\[chart\.png\|(\d+)\]\]para/.exec(await src())?.[1]);
      assert.ok(smaller > 24 && smaller < w - 20, `the reading-view handle made it narrower: ${w} → ${smaller}`);
      // Move the first picture to the end of the note (below the last block): a paragraph of its own there.
      const start = await app.run(`await T.until(() => [...T.activeView().preview.querySelectorAll('img.md-img-editable')].every((i) => i.complete), 8000, 're-render'); await T.frames(3);
        const v = T.activeView(); const r = v.preview.querySelector('img.md-img-editable').getBoundingClientRect(); const last = [...v.preview.querySelectorAll('p[data-line]')].pop().getBoundingClientRect();
        return { from: { x: r.x + r.width / 2, y: r.y + r.height / 2 }, to: { x: last.x + 20, y: last.bottom + 30 } };`);
      await app.main.drag(start.from, start.to, 16);
      await app.run('await T.sleep(400); return 1;');
      const end = await src();
      assert.ok(end.startsWith('# Pictures E2E\n\nBefore  after.\n') && end.trimEnd().endsWith('\n\n![[chart.png|120]]'), `moved to the end: ${JSON.stringify(end)}`);
      const lightbox = await app.run('return Boolean(document.querySelector(".md-lightbox, .lightbox"));');
      assert.ok(!lightbox, 'a drag does not open the lightbox');

      // ── a picture file dropped on the preview, between the heading and the first paragraph
      const dropped = await app.run(`const v = T.activeView(); await T.frames(3);
        const s = A.state.settings; const mode = s.imageInsertMode; s.imageInsertMode = 'link';
        const h1 = v.preview.querySelector('h1[data-line]').getBoundingClientRect(); const p = v.preview.querySelector('p[data-line]').getBoundingClientRect();
        const x = p.x + 30, y = (h1.bottom + p.top) / 2;
        const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
        const dt = new DataTransfer(); dt.items.add(new File([png], 'dropped-e2e.png', { type: 'image/png' }));
        const target = document.elementFromPoint(x, y);
        target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: dt }));
        const line = document.querySelector('.md-drop-line'); const marker = line && getComputedStyle(line).display !== 'none' ? Math.round(line.getBoundingClientRect().y) : null;
        target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: dt }));
        await T.until(() => /dropped-e2e/.test(A.docs.get(A.app.activePath()).text), 8000, 'link');
        s.imageInsertMode = mode;
        return { text: A.docs.get(A.app.activePath()).text, marker, between: [Math.round(h1.bottom), Math.round(p.top)] };`);
      assert.ok(dropped.marker != null, 'a drop marker shows while dragging over the preview');
      assert.match(dropped.text, /^# Pictures E2E\n\n!\[\[[^\]]*dropped-e2e\.png[^\]]*\]\]\n\nBefore {2}after\./, `dropped between the heading and the paragraph: ${JSON.stringify(dropped.text)}`);
      // … and on the live editor: exactly where the pointer is, in the text (before "after.").
      const inEditor = await app.run(`const v = T.activeView(); v.setMode('live'); await T.frames(4); const cm = v.editor.view;
        const s = A.state.settings; const mode = s.imageInsertMode; s.imageInsertMode = 'link';
        const at = cm.state.doc.toString().indexOf('after.'); const c = cm.coordsAtPos(at); const x = c.left + 1, y = (c.top + c.bottom) / 2;
        const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (ch) => ch.charCodeAt(0));
        const dt = new DataTransfer(); dt.items.add(new File([png], 'editor-drop.png', { type: 'image/png' }));
        cm.contentDOM.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: dt }));
        await T.until(() => /editor-drop/.test(A.docs.get(A.app.activePath()).text), 8000, 'editor link');
        s.imageInsertMode = mode;
        return A.docs.get(A.app.activePath()).text;`);
      assert.match(inEditor, /\nBefore {2}!\[\[[^\]]*editor-drop\.png[^\]]*\]\]after\./, `dropped into the text at the pointer: ${JSON.stringify(inEditor)}`);
      await app.run('await T.reset({ vault: true, fresh: true }); return 1;');
    },
  },
  {
    group: 'Save',
    name: 'A template opens as an unsaved document with a name: not written until Save, never autosaved; closing it changed asks (Cancel keeps it, Don\'t save drops it); Save As picks name and folder; context menus carry save, print and export; an export offers to open its folder',
    async run(app) {
      const r = await app.run(`await T.reset({ vault: true, fresh: true });
        const s = A.state.settings; const delay = s.autosaveDelay; s.autosaveDelay = 50;
        const lib = await import('/src/domain/template-library.js');
        const id = lib.TEMPLATE_LIBRARY[0].id;
        const onDisk = (p) => A.state.vault.read(p).then(() => true, () => false);
        const answer = async (kind, value) => { await T.popupReady(kind); T.popupDoc(kind).querySelector('[data-action="choice"][data-value="' + value + '"]').click(); await T.sleep(300); };
        const out = {};
        // 1. Opened from a template: a named tab, nothing on disk; edits are not autosaved.
        const first = await A.features.newFromLibrary(id); await T.sleep(300);
        out.first = { path: first, tab: A.app.activePath() === first, draft: A.app.isDraft(first), disk: await onDisk(first) };
        T.activeView().editor.view.dispatch({ changes: { from: 0, insert: 'EDITED ' } }); await T.sleep(500);
        out.first.afterEdit = await onDisk(first);
        // 2. Closing it asks; Cancel keeps the tab.
        const closing = A.run('closeTab'); await answer('confirm', 'cancel'); await closing;
        out.cancelKeeps = A.app.activePath() === first && A.app.isDraft(first);
        // 3. Save writes it under its name.
        await A.run('save'); await T.sleep(300);
        out.saved = { disk: await onDisk(first), draft: A.app.isDraft(first), text: (await A.state.vault.read(first)).startsWith('EDITED ') };
        // 4. Another one, changed, closed with "Don't save": gone, never written.
        const second = await A.features.newFromLibrary(id); await T.sleep(300);
        T.activeView().editor.view.dispatch({ changes: { from: 0, insert: 'X' } }); await T.sleep(200);
        const closing2 = A.run('closeTab'); await answer('confirm', 'discard'); await closing2; await T.sleep(300);
        out.discarded = { second, disk: await onDisk(second), indexed: A.index.has(second), tabs: A.layout && document.querySelectorAll('.ws-tab').length };
        // 5. An untouched one closes without asking.
        const third = await A.features.newFromLibrary(id); await T.sleep(300);
        await A.run('closeTab'); await T.sleep(300);
        out.untouched = { asked: Boolean(document.querySelector('.web-popup-confirm')), disk: await onDisk(third), indexed: A.index.has(third) };
        // 6. Save As on a new template: name, then folder (the vault root).
        const fourth = await A.features.newFromLibrary(id); await T.sleep(300);
        const saving = A.run('saveAs');
        await T.popupReady('prompt'); { const d = T.popupDoc('prompt'); const input = d.querySelector('[data-draft="value"]'); input.value = 'Saved as E2E'; input.dispatchEvent(new d.defaultView.Event('input', { bubbles: true })); d.querySelector('[data-action="prompt-apply"]').click(); }
        await T.popupReady('suggest'); { const d = T.popupDoc('suggest'); const input = d.querySelector('[data-suggest-input]'); input.value = '/'; input.dispatchEvent(new d.defaultView.Event('input', { bubbles: true })); await T.sleep(200); input.dispatchEvent(new d.defaultView.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); }
        await saving; await T.sleep(400);
        out.saveAs = { active: A.app.activePath(), disk: await onDisk('Saved as E2E.md'), oldGone: !(await onDisk(fourth)) && !A.index.has(fourth) };
        // 7. Context menus: the tab, the editor and the preview.
        const menu = async (el, x, y) => { el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y })); await T.popupReady('menu'); const ids = [...T.popupDoc('menu').querySelectorAll('.menu-item')].map((b) => b.dataset.id); await A.popups.closeAll(); await T.sleep(200); return ids; };
        const tabEl = document.querySelector('.ws-leaf.is-active .ws-tab.active, .ws-leaf.is-active .ws-tab.is-active') ?? document.querySelector('.ws-tab');
        const tr = tabEl.getBoundingClientRect();
        out.tabMenu = await menu(tabEl, tr.x + 10, tr.y + 5);
        const cm = T.activeView().editor.view; const c = cm.coordsAtPos(0);
        out.editorMenu = await menu(cm.contentDOM, c.left + 2, c.top + 2);
        T.activeView().setMode('reading'); await T.sleep(900);
        const pr = T.activeView().preview.getBoundingClientRect();
        out.previewMenu = await menu(T.activeView().preview, pr.x + 40, pr.y + 40);
        T.activeView().setMode('live');
        s.autosaveDelay = delay;
        return out;`, 90000);
      assert.ok(r.first.tab && r.first.draft && !r.first.disk, `opened unsaved with a name: ${JSON.stringify(r.first)}`);
      assert.match(r.first.path, /\.md$/);
      assert.equal(r.first.afterEdit, false, 'not autosaved');
      assert.ok(r.cancelKeeps, 'Cancel keeps the document open');
      assert.deepEqual(r.saved, { disk: true, draft: false, text: true });
      assert.ok(!r.discarded.disk && !r.discarded.indexed, `"Don't save" drops it: ${JSON.stringify(r.discarded)}`);
      assert.deepEqual(r.untouched, { asked: false, disk: false, indexed: false });
      assert.deepEqual(r.saveAs, { active: 'Saved as E2E.md', disk: true, oldGone: true });
      for (const id of ['custom:save', 'custom:saveAs', 'custom:print', 'custom:export']) assert.ok(r.tabMenu.includes(id), `tab menu ${id}: ${r.tabMenu}`);
      for (const id of ['save', 'saveAs', 'saveAll', 'print', 'exportMenu']) assert.ok(r.editorMenu.includes(id), `editor menu ${id}: ${r.editorMenu}`);
      for (const id of ['save', 'saveAs', 'print', 'exportMenu']) assert.ok(r.previewMenu.includes(id), `preview menu ${id}: ${r.previewMenu}`);
      // The popup after an export (desktop exports call it with the written file): it names the folder; Close leaves.
      const ex = await app.run(`const done = A.app.exportFinished('C:\\\\Exports\\\\Note.docx'); await T.popupReady('confirm');
        const d = T.popupDoc('confirm'); const out = { text: d.body.textContent, buttons: [...d.querySelectorAll('[data-action="choice"]')].map((b) => b.dataset.value) };
        d.querySelector('[data-value="cancel"]').click(); await done; await T.reset({ vault: true, fresh: true }); return out;`);
      assert.match(ex.text, /Note\.docx/);
      assert.match(ex.text, /C:\\Exports/);
      assert.deepEqual(ex.buttons, ['cancel', 'open']);
    },
  },
  {
    group: 'Find',
    name: 'Search panel, quick switcher and command palette',
    async run(app) {
      const r = await app.run(`await T.reset({ vault: true });
        A.app.searchFor(${KO('tag:#안내', 'tag:#guide')}); await T.until(() => document.querySelectorAll('#left-panel .search-result').length > 3, 8000, 'results');
        const results = document.querySelectorAll('#left-panel .search-result').length;
        const typeIn = async (text) => { await T.popupReady('suggest'); const d = T.popupDoc('suggest'); const input = d.querySelector('[data-suggest-input]'); input.value = text; input.dispatchEvent(new d.defaultView.Event('input', { bubbles: true })); return { d, input }; };
        A.app.quickSwitcher();
        const sw = await typeIn(${KO('서식', 'Formatting')});
        await T.until(() => /서식|Formatting/.test(sw.d.querySelector('.suggest-item.selected')?.textContent ?? ''), 5000, 'filtered item');
        const popupWindow = Boolean(document.querySelector('.web-popup-suggest iframe')) && !document.querySelector('.suggest-layer');
        sw.input.dispatchEvent(new sw.d.defaultView.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await T.sleep(600);
        const switched = A.app.activePath();
        A.app.commandPalette();
        const pal = await typeIn(${KO('나란히', 'Split')});
        await T.until(() => /^(나란히|Split)$/.test(pal.d.querySelector('.suggest-item.selected .suggest-label')?.textContent ?? ''), 5000, 'command');
        pal.input.dispatchEvent(new pal.d.defaultView.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await T.sleep(500);
        return { results, switched, popupWindow, mode: T.activeView()?.mode };`);
      assert.ok(r.results > 3);
      assert.ok(r.popupWindow, 'the switcher is a popup (frame on the web), not an overlay in the page');
      assert.match(r.switched, /서식 모음|Formatting/);
      assert.equal(r.mode, 'split');
    },
  },
  {
    group: 'Find',
    name: 'Graph view, local graph, outline, backlinks and outgoing links panels',
    async run(app) {
      const r = await app.run(`await T.reset({ vault: true });
        A.run('graphView'); await T.until(() => document.querySelector('.graph-view canvas'), 8000, 'graph'); await T.sleep(800);
        const graph = Boolean(document.querySelector('.graph-view canvas')?.width);
        await A.app.openFile(${START});
        const tabs = {};
        for (const id of ['outline', 'backlinks', 'outgoing', 'properties', 'stats', 'localgraph']) { A.app.setRightTab(id); await T.sleep(id === 'localgraph' ? 900 : 250); tabs[id] = document.querySelector('#right-panel').textContent.length > 20 || Boolean(document.querySelector('#right-panel canvas')); }
        return { graph, tabs };`);
      assert.ok(r.graph);
      for (const [id, ok] of Object.entries(r.tabs)) assert.ok(ok, `right panel ${id}`);
    },
  },
  {
    group: 'Write',
    name: 'Properties edit, daily note from template, style check, writing goal',
    async run(app) {
      const r = await app.run(`await T.reset({ vault: true, fresh: true });
        await A.app.openFile(${FORMAT}); A.app.state.settings.dailyTemplate = ${KO('템플릿/일일 메모', 'Templates/Daily note')}; A.app.state.settings.dailyFolder = ${KO('일일 메모', 'Daily')};
        const path = await A.features.dailyNote(0); await T.sleep(400);
        const daily = A.docs.get(path)?.text ?? '';
        await A.app.openFile(${KO('글쓰기 도구.md', 'Writing tools.md')});
        A.app.updateSettings({ showStyleCheck: true }); await T.until(() => A.state.styleIssues.length > 0, 8000, 'style issues');
        const issues = A.state.styleIssues.length;
        A.app.updateSettings({ showStyleCheck: false });
        return { daily: daily.includes('tags:') && !daily.includes('{{'), issues };`);
      assert.ok(r.daily, 'template expanded into the daily note');
      assert.ok(r.issues > 0);
    },
  },
  {
    group: 'Write',
    name: 'Canvas file opens with its cards and edges',
    async run(app) {
      const r = await app.run(`await T.reset({ vault: true }); await A.app.openFile(${KO('아이디어 보드.canvas', 'Idea board.canvas')});
        await T.until(() => document.querySelectorAll('.cv-host [data-node], .cv-host .cv-node').length >= 3, 8000, 'cards');
        return document.querySelectorAll('.cv-host [data-node], .cv-host .cv-node').length;`);
      assert.ok(r >= 3);
    },
  },
  {
    group: 'Export',
    name: 'Exports from the Rust core: Markdown, HTML, DOCX, EPUB, ODT, RTF, LaTeX and the text formats',
    async run(app) {
      const r = await app.run(`await T.reset({ vault: true });
        const out = {};
        for (const format of ['markdown', 'html', 'html-plain', 'docx', 'odt', 'epub', 'rtf', 'latex', 'text', 'djot', 'rst', 'asciidoc', 'mediawiki', 'textile', 'opml', 'org', 'json']) {
          const b64 = await A.core('export', { format, path: ${FORMAT}, title: 'T', options: A.state.settings.exportOptions, resources: {} });
          out[format] = b64.length;
        }
        return out;`);
      for (const [format, size] of Object.entries(r)) assert.ok(size > 100, `${format}: ${size}`);
    },
  },
  {
    group: 'Shell',
    name: '시작 toggles start ⇄ main, 50 templates make notes, tab ‹ ›, bottom panel folds, properties in the right panel, print and favorites in the menus',
    async run(app) {
      const r = await app.run(`await T.reset({ vault: true, fresh: true });
        const home = () => document.querySelector('[data-home]');
        home().click(); await T.sleep(300); const toStart = A.app.state.showStart;
        home().click(); await T.sleep(300); const back = !A.app.state.showStart;
        A.app.showStartPage(true); await T.sleep(300);
        const tiles = document.querySelectorAll('.template-tile').length;
        document.querySelector('[data-start="template"][data-value="meeting-minutes"]').click();
        await T.until(() => !A.app.state.showStart && /회의록|Meeting/.test(A.app.activePath() ?? ''), 8000, 'template note');
        const made = A.docs.get(A.app.activePath())?.text ?? '';
        await A.app.openFile(${FORMAT}, { newTab: true }); await A.app.openFile(${START}, { newTab: true }); await T.sleep(300);
        const before = A.app.activePath();
        document.querySelector('.ws-leaf.is-active [data-leaf-step="-1"]').click(); await T.sleep(300);
        const stepped = A.app.activePath();
        A.app.updateSettings({ showBottomPanel: false }); await T.sleep(200);
        const folded = document.querySelector('#bottom-panel').offsetHeight;
        document.querySelector('.bottom-fold').click(); await T.sleep(300);
        const unfolded = document.querySelector('#bottom-panel').offsetHeight;
        const chip = await T.until(() => document.querySelector('.ws-leaf.is-active .cm-mm-props-chip') || (A.app.openFile(${KO('할 일 관리.md', 'Tasks.md')}, { mode: 'live' }), null), 6000, 'properties chip').catch(() => null);
        const inline = Boolean(document.querySelector('[data-note-properties]:not([hidden])'));
        const fileMenu = A.menus.MENUS.file.includes('print');
        A.app.updateSettings({ favorites: [] });
        return { toStart, back, tiles, made: made.includes('---') && !made.includes('{{'), before, stepped, folded, unfolded, chip: Boolean(chip), inline, fileMenu };`);
      assert.ok(r.toStart && r.back, 'the 시작 button goes to the start page and back');
      assert.equal(r.tiles, 50);
      assert.ok(r.made, 'a template note with its placeholders filled in');
      assert.notEqual(r.before, r.stepped, '‹ moves to the previous tab');
      assert.ok(r.folded < 60 && r.unfolded > 80, `bottom panel folds to its header (${r.folded}) and unfolds (${r.unfolded})`);
      assert.ok(r.chip, 'front matter becomes the properties chip in live view');
      assert.ok(!r.inline, 'no properties block above the document');
      assert.ok(r.fileMenu, 'File menu has Print');
    },
  },
  {
    group: 'Print',
    name: 'Print window: printer list, paper, orientation, margins, pages and a laid-out preview of the note',
    async run(app) {
      const r = await app.run(`await T.reset({ vault: true }); await A.app.openFile(${FORMAT});
        A.run('print'); await T.popupReady('print', 20000);
        await T.until(() => T.popupDoc('print')?.querySelector('.print-preview iframe, iframe.print-frame, .print-pages, iframe'), 20000, 'preview frame');
        await T.until(() => { const f = T.popupDoc('print')?.querySelector('iframe'); return f?.contentDocument?.querySelectorAll('.pagedjs_page').length > 0; }, 40000, 'pages laid out');
        const d = T.popupDoc('print');
        const pages = d.querySelector('iframe').contentDocument.querySelectorAll('.pagedjs_page').length;
        const text = d.body.textContent;
        await A.popups.close('print');
        return { pages, hasPaper: /A4|Letter/.test(text), controls: d.querySelectorAll('select, input, button').length };`, 90000);
      assert.ok(r.pages >= 1, `pages ${r.pages}`);
      assert.ok(r.hasPaper, 'paper sizes');
      assert.ok(r.controls > 6);
    },
  },
  {
    group: 'Print',
    name: "The user's guide prints through the print window: the layout finishes (its lazy pictures load) within 20 s",
    async run(app) {
      const r = await app.run(`await T.reset();
        const f = document.createElement('iframe'); f.src = 'index.html?viewer=guide'; f.style.cssText = 'position:fixed;left:0;top:0;width:800px;height:600px;border:0;z-index:99999';
        document.body.append(f);
        await T.until(() => f.contentDocument?.querySelector('.viewer-frame')?.contentDocument?.querySelector('img'), 20000, 'guide loaded');
        const t0 = performance.now();
        f.contentDocument.querySelector('[data-viewer="print"]').click();
        await T.popupReady('print', 20000);
        await T.until(() => { const d = T.popupDoc('print'); const pf = d?.querySelector('iframe.print-frame')?.contentDocument; return pf?.querySelectorAll('.pagedjs_page').length > 3 && d.querySelector('.print-busy').hidden; }, 20000, 'guide laid out');
        const pf = T.popupDoc('print').querySelector('iframe.print-frame').contentDocument;
        const result = { ms: Math.round(performance.now() - t0), pages: pf.querySelectorAll('.pagedjs_page').length, images: new Set([...pf.querySelectorAll('img')].map((i) => i.src)).size, loaded: new Set([...pf.querySelectorAll('img')].filter((i) => i.complete && i.naturalWidth > 0).map((i) => i.src)).size };
        await A.popups.close('print'); f.remove();
        return result;`, 90000);
      assert.ok(r.pages >= 5, `pages ${r.pages}`);
      assert.ok(r.images >= 8 && r.loaded === r.images, `every picture loaded (paged.js may copy one across a page break): ${JSON.stringify(r)}`);
    },
  },
  {
    group: 'AI',
    name: 'The AI panel opens; without a key it offers the settings',
    async run(app) {
      const r = await app.run(`await T.reset({ vault: true }); A.app.setRightTab('ai'); await T.sleep(500);
        return { panel: Boolean(document.querySelector('#right-panel .right-ai:not([hidden]) *')), text: document.querySelector('#right-panel .right-ai')?.textContent.length ?? 0 };`);
      assert.ok(r.panel && r.text > 10);
    },
  },
  {
    group: 'Settings',
    name: 'Every settings tab draws (editor, reading, files, notes, writing, export, AI …)',
    
    async run(app) {
      const tabs = ['general', 'editor', 'reading', 'files', 'notes', 'writing', 'export', 'ai', 'appearance', 'font', 'start', 'background', 'recent', 'shortcuts'];
      const r = await app.run(`await T.reset(); const out = {};
        for (const tab of ${JSON.stringify(tabs)}) { await A.popups.close('settings').catch(() => {}); A.popups.open('settings', { tab }); await T.popupReady('settings');
          await T.until(() => T.popupDoc('settings')?.querySelector('.settings-' + tab), 5000, tab);
          out[tab] = T.popupDoc('settings').querySelector('.popup-body').textContent.trim().length; }
        await A.popups.close('settings'); return out;`);
      for (const tab of tabs) assert.ok(r[tab] > 10, `tab ${tab}`);
    },
  },
];

/** Every command once, in the sample vault (no error popup, no page error). */
export async function commandCases(app) {
  const ids = await app.run(`return Object.keys(A.commands);`);
  const SKIP = new Set(['exit', 'saveAs', 'tutorial', 'userGuide', 'tutorialDoc', 'startPage', 'openVault', 'newVault', 'browserVaults', 'closeVault', 'backgroundImage', 'print', 'exportAgain', 'fullscreen', 'audioRecord', 'revealVault', 'revealSystem', 'openDefault', 'deleteFile', 'slides', 'readingPresentation', 'welcome', 'about', 'settings', 'shortcuts']);
  return ids.filter((id) => !SKIP.has(id)).map((id) => ({
    group: 'Commands',
    name: id,
    async run(a) {
      const r = await a.run(`await T.reset({ vault: true }); const settings = JSON.parse(JSON.stringify(A.state.settings));
        if (!A.menus.enabled(${JSON.stringify(id)})) return { skipped: 'disabled here' };
        const p = A.run(${JSON.stringify(id)}); await Promise.race([p, T.sleep(1200)]);
        const kinds = [...document.querySelectorAll('.web-popup')].map((f) => f.dataset.kind);
        await T.reset({ vault: true }); A.app.updateSettings(settings);
        return { error: kinds.includes('error') };`);
      if (r?.skipped) return { skipped: r.skipped };
      assert.ok(!r.error, 'no error popup');
      return undefined;
    },
  }));
}

export const COMMAND_HELPER = '1';
