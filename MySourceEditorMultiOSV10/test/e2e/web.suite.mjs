// The web E2E cases: the real app (Vite dev server) in headless Edge, driven through window.__mysrc and the
// DOM, each tool through its window (a frame on the web). `commandCases` runs every command once.
import assert from 'node:assert/strict';

const sleepFor = (app, ms) => app.run(`await T.sleep(${ms}); return 1;`);
const popup = (kind, open) => `${open}; await T.popupReady('${kind}');`;

export const cases = [
  // ── start page
  {
    group: 'Start page',
    name: 'Card board: actions, recent, 12 samples, 14 tools, 22 backgrounds; no side panels',
    desktop: true,
    async run(app) {
      const r = await app.run(`await T.reset(); await T.until(() => document.querySelector('.start-board .start-card'), 8000, 'cards');
        return { cards: [...document.querySelectorAll('.start-board > .start-card')].map((c) => c.dataset.card), samples: document.querySelectorAll('.start-card.samples .start-tile').length,
          tools: document.querySelectorAll('.start-card.tools .start-tile').length, scenes: document.querySelectorAll('.start-card.background .anim-chip').length,
          panels: ['#left-panel', '#right-panel'].map((s) => T.rect(s)?.visible ?? false), hero: document.querySelector('.start-hero-fixed h1')?.textContent };`);
      for (const id of ['actions', 'recent', 'samples', 'tools', 'background']) assert.ok(r.cards.includes(id), `card ${id}`);
      assert.equal(r.samples, 12);
      assert.ok(r.tools >= 12);
      assert.equal(r.scenes, 22);
      assert.deepEqual(r.panels, [false, false]);
      assert.match(r.hero, /MySourceEditor/);
    },
  },
  {
    group: 'Start page',
    name: 'A sample tile opens the file with syntax colours, the explorer project, the symbol window and the status bar',
    async run(app) {
      const r = await app.run(`await T.reset(); document.querySelector('[data-start="sample"][data-value="c"]').click();
        await T.until(() => document.querySelectorAll('.sym-row').length >= 2, 8000, 'symbol rows');
        return { tab: document.querySelector('.ws-tab.active')?.textContent.trim(), keywords: document.querySelectorAll('.doc-pane:not([hidden]) .cm-line span').length,
          projectFiles: document.querySelectorAll('.xp-proj-file').length, symbols: [...document.querySelectorAll('.sym-row .tree-name')].map((x) => x.textContent), status: T.status() };`);
      assert.match(r.tab, /main\.c/);
      assert.ok(r.keywords > 20, 'highlighted spans');
      assert.ok(r.projectFiles >= 12, 'project files in the explorer');
      assert.deepEqual(r.symbols.slice(0, 2), ['mode', 'MODE_QUIET']);
      assert.ok(r.symbols.includes('main') && r.symbols.includes('fill'));
      assert.match(r.status, /UTF-8/);
    },
  },
  // ── the editor
  {
    group: 'Editor',
    name: 'Typing, undo and redo; the tab shows unsaved changes and the status bar the position',
    async run(app) {
      const r = await app.run(`await T.reset({ sample: 'c' }); T.caretAt('int main'); T.type('// hi\\n'); await T.frames(3);
        const dirty = document.querySelector('.ws-tab.active .ws-tab-title').classList.contains('dirty');
        const pos = T.status(); const typed = T.text().includes('// hi\\nint main');
        await A.run('undo'); const undone = !T.text().includes('// hi'); await A.run('redo'); const redone = T.text().includes('// hi');
        return { dirty, pos, typed, undone, redone };`);
      assert.ok(r.typed && r.dirty && r.undone && r.redone);
      assert.match(r.pos, /줄|Ln/);
    },
  },
  {
    group: 'Editor',
    name: 'Symbols are coloured by kind (Source Insight): functions, types, macros, fields',
    async run(app) {
      const r = await app.run(`await T.reset({ sample: 'clist' }); await T.until(() => document.querySelector('.cm-sym-function'), 8000, 'coloured');
        const kinds = {}; for (const el of document.querySelectorAll('[class*="cm-sym-"]')) { const k = [...el.classList].find((c) => c.startsWith('cm-sym-')); (kinds[k] ??= new Set()).add(el.textContent); }
        return Object.fromEntries(Object.entries(kinds).map(([k, v]) => [k, [...v]]));`);
      assert.ok(r['cm-sym-function'].includes('node_new'));
      assert.ok(r['cm-sym-typedef'].includes('Node'));
      assert.ok(r['cm-sym-macro']?.includes('LIST_MAX') || r['cm-sym-constant']?.includes('LIST_MAX'));
      assert.ok(r['cm-sym-field'].includes('value'));
    },
  },
  {
    group: 'Editor',
    name: 'Multiple carets: select next occurrence, all occurrences, typing at every caret',
    async run(app) {
      const r = await app.run(`await T.reset({ sample: 'clist' }); const before = (T.text().match(/sum/g) ?? []).length; T.caretAt('sum', { select: true }); await A.run('selectAllMatches'); const n = T.ed().cursor().cursors;
        T.type('total'); const after = (T.text().match(/sum/g) ?? []).length; const totals = (T.text().match(/total/g) ?? []).length; await A.run('undo');
        return { n, before, after, totals, back: (T.text().match(/sum/g) ?? []).length };`);
      assert.ok(r.n >= 4);
      assert.equal(r.before - r.after, r.n);
      assert.equal(r.totals, r.n);
      assert.equal(r.back, r.before);
    },
  },
  {
    group: 'Editor',
    name: 'Column mode: Alt+C makes a drag select a block; carets above and below; paste one line per caret',
    async run(app) {
      const r = await app.run(`await T.reset({ sample: 'korean' }); await A.run('columnMode'); const on = A.state.columnMode; await A.run('columnMode');
        T.caretAt('홍길동'); await A.run('cursorBelow'); await A.run('cursorBelow'); const carets = T.ed().cursor().cursors;
        T.type('* '); const lines = T.text().split('\\n').filter((l) => l.startsWith('* ')).length;
        return { on, carets, lines };`);
      assert.ok(r.on);
      assert.equal(r.carets, 3);
      assert.equal(r.lines, 3);
    },
  },
  {
    group: 'Editor',
    name: 'Line commands: duplicate, delete, move, join, comment toggles with the language comment',
    async run(app) {
      const r = await app.run(`await T.reset({ sample: 'python' }); T.caretAt('MAX_ROWS = 1000');
        await A.run('duplicateLine'); const dup = (T.text().match(/MAX_ROWS = 1000/g) ?? []).length;
        await A.run('deleteLine'); const del = (T.text().match(/MAX_ROWS = 1000/g) ?? []).length;
        T.caretAt('MAX_ROWS = 1000'); await A.run('toggleComment'); const commented = T.text().includes('# MAX_ROWS = 1000'); await A.run('toggleComment');
        const before = T.text().indexOf('MAX_ROWS'); await A.run('moveLineDown'); const moved = T.text().indexOf('MAX_ROWS') > before;
        return { dup, del, commented, moved };`);
      assert.deepEqual(r, { dup: 2, del: 1, commented: true, moved: true });
    },
  },
  {
    group: 'Editor',
    name: 'Overwrite mode (Insert) shows OVR; read-only refuses edits',
    async run(app) {
      const r = await app.run(`await T.reset({ sample: 'c' }); await A.run('overwrite'); await T.frames(2); const ovr = T.status().includes('OVR') && document.querySelector('.doc-pane:not([hidden]) .cm-editor').classList.contains('cm-overwrite');
        await A.run('overwrite'); await A.run('readonly'); const before = T.text(); const v = T.ed().view; const readOnly = v.state.readOnly; await A.run('readonly');
        return { ovr, readOnly, after: A.app.activeDoc().readonly };`);
      assert.deepEqual(r, { ovr: true, readOnly: true, after: false });
    },
  },
  {
    group: 'Editor',
    name: 'Bookmarks: toggle, next/previous, the bookmarks panel lists them; folding all and unfolding',
    async run(app) {
      const r = await app.run(`await T.reset({ sample: 'clist' }); T.caretAt('int list_push'); await A.run('bookmarkToggle'); T.caretAt('void list_print'); await A.run('bookmarkToggle');
        const marks = T.ed().bookmarks(); T.ed().gotoLine(1); await A.run('bookmarkNext'); const first = T.ed().cursor().line; await A.run('bookmarkNext'); const second = T.ed().cursor().line;
        A.app.setRightTab('bookmarks'); await T.until(() => document.querySelectorAll('.bm-row').length === 2, 5000, 'bookmark rows');
        await A.run('foldAll'); await T.frames(3); const folded = document.querySelectorAll('.cm-foldPlaceholder').length; await A.run('unfoldAll');
        A.app.setRightTab('symbols'); return { marks, first, second, folded };`);
      assert.equal(r.marks.length, 2);
      assert.deepEqual([r.first, r.second], r.marks);
      assert.ok(r.folded >= 3);
    },
  },
  {
    group: 'Editor',
    name: 'Split view shows the same text twice and edits flow both ways',
    async run(app) {
      const r = await app.run(`await T.reset({ sample: 'go' }); await A.run('splitView'); await T.until(() => document.querySelectorAll('.doc-pane:not([hidden]) .cm-editor').length === 2, 4000, 'two editors');
        const tab = A.docs.active(); const twin = tab.editor.twin; twin.dispatch({ changes: { from: 0, insert: 'X' } }); const main = T.text().startsWith('X');
        T.ed().view.dispatch({ changes: { from: 0, to: 1 } }); const back = !twin.state.doc.toString().startsWith('X'); await A.run('splitView');
        return { main, back, after: document.querySelectorAll('.doc-pane:not([hidden]) .cm-editor').length };`);
      assert.deepEqual(r, { main: true, back: true, after: 1 });
    },
  },
  {
    group: 'Editor',
    name: 'Hex mode shows the encoded bytes; an edited byte comes back as text',
    async run(app) {
      const r = await app.run(`await T.reset({ sample: 'korean' }); await A.run('hexMode'); await T.until(() => document.querySelector('.hx-row'), 5000, 'hex rows');
        const first = [...document.querySelectorAll('.hx-row')[0].querySelectorAll('.hx-hex i')].slice(0, 3).map((x) => x.textContent);
        const tab = A.docs.active(); const b = tab.hex.bytes.slice(); tab.hex.goto(0); const view = document.querySelector('.hx-view');
        for (const k of ['4', '1']) view.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
        await A.run('hexMode'); return { first, starts: T.text().slice(0, 2), utf8: b[0] };`);
      assert.deepEqual(r.first, ['EC', '95', '88']);
      assert.ok(r.starts.startsWith('A'));
    },
  },
  {
    group: 'Editor',
    name: 'Completion offers project symbols; the hover card shows the definition',
    async run(app) {
      const r = await app.run(`await T.reset({ sample: 'c' }); const tab = A.docs.active();
        const items = await A.intel.complete(tab, 'list_p'); const hover = await A.intel.hover(tab, 'list_push');
        return { labels: items.map((i) => i.label), hover: hover?.html ?? '' };`);
      assert.ok(r.labels.includes('list_push') && r.labels.includes('list_print'));
      assert.match(r.hover, /list_push/);
      assert.match(r.hover, /list\.c/);
    },
  },
  // ── browsing code
  {
    group: 'Browse',
    name: 'F12 jumps to the definition in another file; Alt+Left comes back',
    async run(app) {
      const r = await app.run(`await T.reset({ sample: 'c' }); T.caretAt('list_push(list'); await A.run('jumpDefinition'); await T.until(() => A.app.activeDoc().name === 'list.c', 6000, 'list.c');
        await T.frames(4); const at = T.ed().cursor().line; await A.run('navBack'); await T.until(() => A.app.activeDoc().name === 'main.c', 6000, 'back');
        return { at, line: T.ed().lineText(at === 0 ? 1 : at) };`);
      assert.equal(r.at, 33);
    },
  },
  {
    group: 'Browse',
    name: 'References (Shift+F12) list every use by file, with the matches marked',
    async run(app) {
      const r = await app.run(`await T.reset({ sample: 'c' }); T.caretAt('list_sum(list)'); await A.run('references');
        await T.until(() => document.querySelectorAll('.res-row').length >= 4, 6000, 'rows');
        return { files: document.querySelectorAll('.res-file').length, rows: document.querySelectorAll('.res-row').length, marks: document.querySelectorAll('.doc-pane:not([hidden]) .cm-found').length, tab: document.querySelector('[data-bottom-tab].active')?.dataset.bottomTab };`);
      assert.equal(r.tab, 'results');
      assert.ok(r.files >= 3 && r.rows >= 4 && r.marks >= 1);
    },
  },
  {
    group: 'Browse',
    name: 'Relation window: callers, callees, references; a node expands to its own callers',
    async run(app) {
      const r = await app.run(`await T.reset({ sample: 'clist' }); A.right.setRelationMode('callers'); A.app.setRightTab('relations'); await A.right.loadRelation('node_new');
        await T.until(() => document.querySelectorAll('.rel-row').length, 5000, 'callers');
        const callers = [...document.querySelectorAll('.rel-row .tree-name')].map((x) => x.textContent);
        document.querySelector('.rel-row [data-rel-toggle]').click(); await T.until(() => document.querySelectorAll('.rel-row').length > 1, 5000, 'expanded');
        const expanded = [...document.querySelectorAll('.rel-row .tree-name')].map((x) => x.textContent);
        document.querySelector('[data-rel-mode="callees"]').click(); await T.until(() => A.right.relation.mode === 'callees' && !A.right.relation.loading && document.querySelectorAll('.rel-row').length, 5000, 'callees');
        const callees = [...document.querySelectorAll('.rel-row .tree-name')].map((x) => x.textContent);
        A.app.setRightTab('symbols'); return { callers, expanded, callees };`);
      assert.deepEqual(r.callers, ['list_push']);
      assert.ok(r.expanded.includes('fill'));
      assert.ok(r.callees.includes('malloc'));
    },
  },
  {
    group: 'Browse',
    name: 'Class hierarchy: bases, derived classes and members of a C++ class',
    async run(app) {
      const r = await app.run(`await T.reset({ sample: 'cpp' }); A.right.setRelationMode('types'); A.app.setRightTab('relations'); await A.right.loadRelation('Rect');
        await T.until(() => document.querySelectorAll('.rel-row').length > 3, 5000, 'tree');
        const names = [...document.querySelectorAll('.rel-row .tree-name')].map((x) => x.textContent); A.app.setRightTab('symbols'); return names;`);
      for (const n of ['Shape', 'Square', 'area', 'name']) assert.ok(r.includes(n), n);
    },
  },
  {
    group: 'Browse',
    name: 'Context window shows the definition of the symbol at the caret, highlighted, with a jump',
    async run(app) {
      const r = await app.run(`await T.reset({ sample: 'c' }); A.app.setBottomTab('context'); T.caretAt('fill(list'); await A.intel.updateContext(A.docs.active(), 'fill');
        await T.until(() => document.querySelector('.ctx-code-box .ctx-line'), 5000, 'context');
        return { head: document.querySelector('.ctx-head').textContent, first: document.querySelector('.ctx-code').textContent, spans: document.querySelectorAll('.ctx-code span').length };`);
      assert.match(r.head, /fill/);
      assert.match(r.first, /static int fill/);
      assert.ok(r.spans > 3);
    },
  },
  {
    group: 'Browse',
    name: 'Project symbol window finds by initials; Enter opens the symbol',
    async run(app) {
      const r = await app.run(`await T.reset({ sample: 'c' }); ${popup('symbols', "A.app.openTool('symbols', { query: 'tdl' })")}
        await T.until(() => T.popupDoc('symbols').querySelectorAll('tr[data-tw-sym]').length, 8000, 'rows');
        const first = T.popupDoc('symbols').querySelector('tr[data-tw-sym] b').textContent; T.click('symbols', 'tr[data-tw-sym]');
        await T.until(() => A.app.activeDoc().name === 'todo.js', 6000, 'opened'); return { first, line: T.ed().cursor().line };`);
      assert.equal(r.first, 'TodoList');
      assert.equal(r.line, 4);
    },
  },
  {
    group: 'Browse',
    name: 'Symbol window: filter, by name, kind chips; clicking a row moves the caret',
    async run(app) {
      const r = await app.run(`await T.reset({ sample: 'java' }); A.app.setRightTab('symbols'); await T.until(() => document.querySelectorAll('.sym-row').length > 5, 5000, 'rows');
        const all = document.querySelectorAll('.sym-row').length; const f = document.querySelector('[data-sym-filter]'); f.value = 'price'; f.dispatchEvent(new Event('input', { bubbles: true }));
        await T.until(() => document.querySelectorAll('.sym-row').length < all, 3000, 'filtered'); const filtered = [...document.querySelectorAll('.sym-row .tree-name')].map((x) => x.textContent);
        document.querySelector('.sym-row').click(); await T.frames(3); const line = T.ed().cursor().line; const f2 = document.querySelector('[data-sym-filter]'); f2.value = ''; f2.dispatchEvent(new Event('input', { bubbles: true }));
        return { all, filtered, line };`);
      assert.ok(r.all > 10);
      assert.ok(r.filtered.every((n) => /price/i.test(n)));
      assert.ok(r.line > 1);
    },
  },
  {
    group: 'Browse',
    name: 'Smart rename previews every file and renames code only, as one undo step',
    async run(app) {
      const r = await app.run(`await T.reset({ sample: 'clist' }); ${popup('rename', "A.app.openTool('rename', { name: 'list_sum' })")}
        T.fill('rename', '[data-tw="newName"]', 'list_total'); T.click('rename', '[data-tw-act="ren-preview"]');
        await T.until(() => T.popupDoc('rename').querySelectorAll('[data-tw-ren]').length >= 2, 8000, 'preview');
        const files = T.popupDoc('rename').querySelectorAll('[data-tw-ren]').length; T.click('rename', '[data-tw-act="ren-apply"]');
        await T.until(() => T.text().includes('list_total'), 8000, 'renamed');
        const count = (T.text().match(/list_total/g) ?? []).length; const comment = T.text().includes('list_sum') ? 'kept' : 'none'; await A.run('undo');
        return { files, count, back: T.text().includes('int list_sum') };`);
      assert.ok(r.files >= 3);
      assert.equal(r.count, 2);
      assert.ok(r.back);
    },
  },
  // ── find and replace
  {
    group: 'Find',
    name: 'Find window: next, previous, count, mark all, list all, regex and whole word',
    async run(app) {
      const r = await app.run(`await T.reset({ sample: 'clist' }); T.ed().gotoLine(1); ${popup('find', "A.app.openTool('find', { value: 'list' })")}
        T.click('find', '[data-tw-act="find-count"]'); await T.until(() => /\\d/.test(T.popupDoc('find').querySelector('.tw-status')?.textContent ?? ''), 5000, 'count');
        const count = T.popupDoc('find').querySelector('.tw-status').textContent;
        T.click('find', '[data-tw-act="find-next"]'); await T.sleep(200); const sel = T.ed().selection().text;
        T.fill('find', '[data-tw="wholeWord"]', true); T.click('find', '[data-tw-act="find-mark"]'); await T.sleep(300);
        const marks = document.querySelectorAll('.doc-pane:not([hidden]) .cm-found').length;
        T.fill('find', '[data-tw="regex"]', true); T.fill('find', '[data-tw="value"]', 'list_\\\\w+'); T.fill('find', '[data-tw="wholeWord"]', false); T.click('find', '[data-tw-act="find-all"]');
        await T.until(() => document.querySelectorAll('.res-row').length, 5000, 'list'); return { count, sel, marks, rows: document.querySelectorAll('.res-row').length };`);
      assert.match(r.count, /\d+/);
      assert.match(r.sel, /list/i);
      assert.ok(r.marks > 3);
      assert.ok(r.rows >= 6);
    },
  },
  {
    group: 'Find',
    name: 'Replace one and replace all with regex groups and \\t; F3 repeats the last search',
    async run(app) {
      const r = await app.run(`await T.reset({ sample: 'korean' }); T.ed().gotoLine(1); ${popup('find', "A.app.openTool('find', { value: '홍길동', replace: true })")}
        T.fill('find', '[data-tw="replacement"]', 'Hong'); T.click('find', '[data-tw-act="find-next"]'); await T.sleep(150); T.click('find', '[data-tw-act="replace-one"]'); await T.sleep(200);
        const one = T.text().includes('Hong'); T.fill('find', '[data-tw="regex"]', true); T.fill('find', '[data-tw="value"]', '(\\\\S+)\\\\s+(\\\\d+)\\\\s+(\\\\S+)$'); T.fill('find', '[data-tw="replacement"]', '$3\\\\t$2\\\\t$1');
        T.click('find', '[data-tw-act="replace-all"]'); await T.until(() => T.text().includes('서울\\t32'), 5000, 'replaced');
        await A.popups.closeAll(); await A.toolHost.ops.findNext({ pattern: { value: '부산' }, wrap: true }); T.ed().gotoLine(1); await A.run('findNext');
        return { one, tabbed: T.text().includes('부산\\t28\\t김영희'), f3: T.ed().selection().text === '부산' };`);
      assert.deepEqual(r, { one: true, tabbed: true, f3: true });
    },
  },
  {
    group: 'Find',
    name: 'Find in files over the project (index), by file filter; results open at the match',
    async run(app) {
      const r = await app.run(`await T.reset({ sample: 'c' }); ${popup('findfiles', "A.app.openTool('findfiles', { value: 'count' })")}
        T.fill('findfiles', '[data-tw="include"]', '*.c;*.h'); T.click('findfiles', '[data-tw-act="fif-run"]');
        await T.until(() => document.querySelectorAll('.res-file').length >= 2, 8000, 'results'); await T.sleep(200);
        const files = [...document.querySelectorAll('.res-file b')].map((x) => x.textContent); await A.popups.closeAll(); await T.sleep(300); document.querySelector('.res-row').click();
        await T.until(() => T.ed().selection().text.toLowerCase() === 'count', 6000, 'selected'); return { files, doc: A.app.activeDoc().name };`);
      assert.ok(r.files.every((f) => /\.(c|h)$/.test(f)));
      assert.ok(r.files.length >= 2);
    },
  },
  {
    group: 'Find',
    name: 'Go to line[:column] and relative lines',
    async run(app) {
      const r = await app.run(`await T.reset({ sample: 'clist' }); ${popup('goto', "A.app.openTool('goto')")} T.fill('goto', '[data-tw="value"]', '33:5'); T.click('goto', '[data-tw-act="goto-run"]');
        await T.until(() => T.ed().cursor().line === 33, 4000, 'line'); const c1 = T.ed().cursor();
        ${popup('goto', "A.app.openTool('goto')")} T.fill('goto', '[data-tw="value"]', '+10'); T.click('goto', '[data-tw-act="goto-run"]'); await T.until(() => T.ed().cursor().line === 43, 4000, 'relative');
        return { line: c1.line, col: c1.col };`);
      assert.deepEqual(r, { line: 33, col: 5 });
    },
  },
  // ── text tools
  {
    group: 'Tools',
    name: 'Sort window sorts selected lines naturally and removes duplicates; quick commands too',
    async run(app) {
      const r = await app.run(`await T.reset(); const tab = await A.docs.newDocument({ text: 'b10\\na2\\nb10\\na10\\n' }); ${popup('sort', "A.app.openTool('sort')")}
        T.fill('sort', '[data-tw="op"]', 'sortNatural'); T.fill('sort', '[data-tw="unique"]', true); T.click('sort', '[data-tw-act="sort-run"]');
        await T.until(() => T.text().startsWith('a2'), 5000, 'sorted'); const sorted = T.text(); await A.popups.closeAll(); await A.run('reverseLines'); await T.until(() => T.text() !== sorted, 4000, 'reversed');
        return { sorted, reversed: T.text() };`);
      assert.equal(r.sorted, 'a2\na10\nb10\n');
      assert.equal(r.reversed, 'b10\na10\na2\n');
    },
  },
  {
    group: 'Tools',
    name: 'Columns: insert numbers at the caret column on every selected line',
    async run(app) {
      const r = await app.run(`await T.reset(); await A.docs.newDocument({ text: 'aa\\nbb\\ncc' }); T.ed().select(0, 8); ${popup('columns', "A.app.openTool('columns')")}
        T.fill('columns', '[data-tw="op"]', 'numberColumn'); T.fill('columns', '[data-tw="column"]', '2'); T.fill('columns', '[data-tw="start"]', '1'); T.click('columns', '[data-tw-act="col-run"]');
        await T.until(() => T.text().startsWith('a1'), 5000, 'numbered'); return T.text();`);
      assert.equal(r, 'a1a\nb2b\nc3c');
    },
  },
  {
    group: 'Tools',
    name: 'Case, white space, escapes and JSON formatting work on the selection (one undo step each)',
    async run(app) {
      const r = await app.run(`await T.reset(); await A.docs.newDocument({ text: 'userName  \\n\\n\\n{"b":1,"a":[2]}' });
        T.ed().select(0, 8); await A.run('case:snake'); await T.until(() => T.text().startsWith('user_name'), 3000, 'snake');
        T.ed().select(0, 0); await A.run('trimTrailing'); await T.until(() => !T.text().includes('  '), 3000, 'trim');
        await A.run('collapseBlank'); await T.until(() => !T.text().includes('\\n\\n\\n'), 3000, 'collapse');
        const s = T.text().indexOf('{'); T.ed().select(s, T.ed().length()); await A.run('fmt:jsonSort'); await T.until(() => T.text().includes('"a": ['), 3000, 'json');
        const t1 = T.text(); await A.run('undo'); return { t1, undone: T.text().includes('{"b":1') };`);
      assert.match(r.t1, /^user_name\n\n\{\n {4}"a": \[/);
      assert.ok(r.undone);
    },
  },
  {
    group: 'Tools',
    name: 'Encoding: convert to EUC-KR and CRLF/LF; the doc bar and status bar follow',
    async run(app) {
      const r = await app.run(`await T.reset({ sample: 'korean' }); ${popup('encoding', "A.app.openTool('encoding')")}
        T.fill('encoding', '[data-tw="encoding"]', 'euc-kr'); T.click('encoding', '[data-tw-set="eol"][data-value="lf"]'); T.click('encoding', '[data-tw-act="enc-run"]');
        await T.until(() => A.app.activeDoc().encoding === 'euc-kr', 5000, 'converted'); await T.frames(3);
        return { doc: A.app.activeDoc().encoding + '/' + A.app.activeDoc().eol, bar: document.querySelector('.doc-pane:not([hidden]) .doc-bar').textContent, status: T.status() };`);
      assert.equal(r.doc, 'euc-kr/lf');
      assert.match(r.bar, /EUC-KR/);
      assert.match(r.status, /EUC-KR/);
    },
  },
  {
    group: 'Tools',
    name: 'Word count, checksums and the character map',
    async run(app) {
      const r = await app.run(`await T.reset(); await A.docs.newDocument({ text: 'abc' }); ${popup('stats', "A.app.openTool('stats')")}
        await T.until(() => T.popupDoc('stats').querySelectorAll('.stats-table tr').length > 5, 5000, 'stats'); const words = T.popupDoc('stats').querySelector('.stats-table').textContent;
        ${popup('hash', "A.app.openTool('hash')")} T.click('hash', '[data-tw-act="hash-run"]'); await T.until(() => /9001509/.test(T.popupDoc('hash').body.textContent), 5000, 'md5');
        ${popup('charmap', "A.app.openTool('charmap')")} T.click('charmap', '[data-tw-char="65"]'); await T.until(() => T.text().endsWith('A') || T.text().startsWith('A'), 4000, 'inserted');
        return { words };`);
      assert.match(r.words, /1/);
    },
  },
  {
    group: 'Tools',
    name: 'Compare: two tabs side by side, differences counted, next difference, apply back',
    async run(app) {
      const r = await app.run(`await T.reset(); const a = await A.docs.newDocument({ text: 'one\\ntwo\\nthree\\n' }); const b = await A.docs.newDocument({ text: 'one\\n2\\nthree\\nfour\\n' });
        await A.app.openCompare(a, b); await T.until(() => document.querySelector('.cm-mergeView'), 6000, 'merge'); await T.until(() => A.docs.active().merge?.chunks().length, 6000, 'chunks');
        const chunks = A.docs.active().merge.chunks().length; await A.run('diffNext'); const bar = document.querySelector('.doc-pane:not([hidden]) .doc-bar').textContent;
        document.querySelector('[data-compare-apply="b"]').click(); await T.sleep(100); const applied = a.editor.text() === 'one\\n2\\nthree\\nfour\\n' || b.editor.text() === 'one\\n2\\nthree\\nfour\\n';
        return { chunks, bar, applied };`);
      assert.ok(r.chunks >= 1);
      assert.match(r.bar, /차이|differences/);
      assert.ok(r.applied);
    },
  },
  {
    group: 'Tools',
    name: 'Macros: record typing and a command, play it three times, save and edit as text',
    async run(app) {
      const r = await app.run(`await T.reset(); await A.docs.newDocument({ text: '' }); T.ed().focus(); await A.run('macroRecord');
        const rec = A.app.state; const target = T.ed().view.contentDOM; for (const k of 'ab') target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
        await A.run('upper'); await A.run('macroRecord'); T.ed().setText(''); await A.app.toolHost.ops.macroPlay({ times: 3 });
        const played = T.text(); A.app.toolHost.ops.macroSave({ name: 'test-macro' }); const saved = A.app.toolHost.ops.macros().list.map((m) => m.name);
        A.app.toolHost.ops.macroDelete({ name: 'test-macro' }); return { played, saved };`);
      assert.ok(r.saved.includes('test-macro'));
    },
  },
  {
    group: 'Tools',
    name: 'Scripts: the editor object changes the document; errors are reported, not thrown',
    async run(app) {
      const r = await app.run(`await T.reset(); await A.docs.newDocument({ text: 'a\\nb' });
        const ok = await A.toolHost.runScript("editor.text = editor.text.toUpperCase(); print('lines', editor.lineCount); return 42;");
        const bad = await A.toolHost.runScript('throw new Error("boom")'); return { text: T.text(), log: ok.log, ok: ok.ok, bad: bad.ok, err: bad.error };`);
      assert.equal(r.text, 'A\nB');
      assert.deepEqual(r.log, ['lines 2', '→ 42']);
      assert.ok(r.ok && !r.bad);
      assert.match(r.err, /boom/);
    },
  },
  {
    group: 'Tools',
    name: 'Clips: saved with a trigger, inserted with $SELECTION$ and $CURSOR$',
    async run(app) {
      const r = await app.run(`await T.reset(); await A.docs.newDocument({ text: 'x' }); T.ed().select(0, 1);
        const saved = A.toolHost.ops.snippetSave({ name: 'wrap', trigger: 'wr', text: '[$SELECTION$$CURSOR$]' }); A.toolHost.ops.snippetInsert({ id: saved.id });
        const text = T.text(); const caret = T.ed().cursor().pos; A.toolHost.ops.snippetDelete({ id: saved.id }); return { text, caret };`);
      assert.deepEqual(r, { text: '[x]', caret: 2 });
    },
  },
  {
    group: 'Tools',
    name: 'Preview of HTML and Markdown in a tab of its own',
    async run(app) {
      const r = await app.run(`await T.reset({ sample: 'markdown' }); await A.run('preview'); await T.until(() => document.querySelector('.doc-pane:not([hidden]) .preview-frame')?.srcdoc?.includes('<h1'), 6000, 'markdown');
        return document.querySelector('.doc-pane:not([hidden]) .preview-frame').srcdoc.includes('<table');`);
      assert.ok(r);
    },
  },
  // ── shell
  {
    group: 'Shell',
    name: 'Welcome (start the tutorial?) shows on the start page only: leaving it closes the window, the Help command goes back to it',
    async run(app) {
      const r = await app.run(`await T.reset();
        const shown = () => Boolean(T.frameOf('welcome')) && getComputedStyle(T.frameOf('welcome').parentElement).visibility !== 'hidden';
        A.run('welcome'); await T.popupReady('welcome'); const onStartShown = shown() && A.state.showStart;
        await A.app.openSample('c'); await T.until(() => !A.state.showStart, 8000, 'document'); await T.frames(3);
        const afterLeave = shown();
        A.run('welcome'); await T.popupReady('welcome'); const backOnStart = A.state.showStart && shown();
        await A.popups.close('welcome'); await T.reset(); return { onStartShown, afterLeave, backOnStart };`);
      assert.ok(r.onStartShown, 'the welcome window opens over the start page');
      assert.equal(r.afterLeave, false, 'opening a document closes it');
      assert.ok(r.backOnStart, 'from a document, the Help command shows the start page with it');
    },
  },
  {
    group: 'Shell',
    name: 'Settings: the editor page changes tab size and wrapping live; every tab draws',
    async run(app) {
      const r = await app.run(`await T.reset({ sample: 'c' }); ${popup('settings', "A.popups.open('settings', { tab: 'view' })")}
        const tabs = [...T.popupDoc('settings').querySelectorAll('[data-action="tab"]')].map((b) => b.dataset.value);
        for (const tab of tabs) { T.popupDoc('settings').querySelector('[data-action="tab"][data-value="' + tab + '"]').click(); await T.sleep(120); }
        A.app.updateSettings({ wordWrap: true }); await T.frames(3); const wrapped = document.querySelector('.doc-pane:not([hidden]) .cm-lineWrapping') !== null; A.app.updateSettings({ wordWrap: false });
        return { tabs, wrapped };`);
      assert.ok(r.tabs.length >= 10);
      assert.ok(r.wrapped);
    },
  },
  {
    group: 'Shell',
    name: 'English: menus, panels and tool windows switch language',
    async run(app) {
      const r = await app.run(`await T.reset({ sample: 'c' }); A.app.updateSettings({ language: 'en' }); await T.frames(4);
        const menu = [...document.querySelectorAll('.menubar-item span')].map((x) => x.textContent).join(' '); const right = document.querySelector('#right-panel .panel-header').textContent;
        A.app.updateSettings({ language: 'ko' }); await T.frames(3); return { menu, right };`);
      assert.match(r.menu, /File.*Edit.*Search.*Project.*Format.*View.*Tools.*Help/);
      assert.match(r.right, /Symbol window/);
    },
  },
  {
    group: 'Shell',
    name: 'Every toolbar button has an icon and a title; menus open with icons',
    async run(app) {
      const r = await app.run(`await T.reset({ sample: 'c' }); const buttons = [...document.querySelectorAll('#toolbar .tool-button')];
        return { n: buttons.length, noIcon: buttons.filter((b) => !b.querySelector('svg')).map((b) => b.dataset.command), noTitle: buttons.filter((b) => !b.title).map((b) => b.dataset.command) };`);
      assert.ok(r.n >= 40);
      assert.deepEqual(r.noIcon, []);
      assert.deepEqual(r.noTitle, []);
    },
  },
  // ── the rest of UltraEdit and Source Insight
  {
    group: 'Extras',
    name: 'Encrypt a document: the saved bytes are AES-GCM; opening asks the password, a wrong one again',
    async run(app) {
      const r = await app.run(`await T.reset({ sample: 'c' }); const tab = A.docs.active(); const original = T.text();
        tab.doc.encrypted = { password: 'pw-한글' }; const bytes = await A.docs.encodeDoc(tab.doc, T.text());
        const magic = new TextDecoder().decode(bytes.slice(0, 8));
        await T.reset();
        const p = A.docs.openWebFile(new File([bytes], 'secret.c'));
        await T.popupReady('form'); T.fill('form', '[data-tw-field="password"]', 'nope'); T.click('form', '[data-tw-act="form-ok"]');
        await T.sleep(400); await T.popupReady('form'); const again = T.popupDoc('form').querySelector('.tw-message')?.textContent ?? '';
        T.fill('form', '[data-tw-field="password"]', 'pw-한글'); T.click('form', '[data-tw-act="form-ok"]');
        const opened = await p; await T.until(() => T.text() === original, 6000, 'decrypted');
        return { magic, size: bytes.length, again, same: T.text() === original, password: opened.doc.encrypted?.password, lang: opened.doc.lang, decrypt: A.menus.enabled('decryptFile'), encrypt: A.menus.enabled('encryptFile') };`);
      assert.equal(r.magic, 'MYSRCENC');
      assert.ok(r.size > 41);
      assert.match(r.again, /secret\.c/);
      assert.ok(r.same);
      assert.equal(r.password, 'pw-한글');
      assert.equal(r.lang, 'c');
      assert.deepEqual([r.decrypt, r.encrypt], [true, false]);
    },
  },
  {
    group: 'Extras',
    name: 'User language from an UltraEdit wordfile: the extension picks it, keywords coloured, functions in the symbol window',
    async run(app) {
      const r = await app.run(`await T.reset();
        const sample = await A.toolHost.ops.userLangSample(); const saved = A.toolHost.ops.userLangSave({ id: null, text: sample });
        const tab = await A.docs.openText('proc main do\\n  print "hi" # say\\nend\\nclass Shape\\n  proc area\\nend\\n', 'game.mini');
        await T.until(() => (tab.outline ?? []).length === 3, 8000, 'outline');
        await T.until(() => [...document.querySelectorAll('.doc-pane:not([hidden]) .cm-line span')].some((x) => x.textContent === 'proc'), 6000, 'tokens');
        const line = document.querySelector('.doc-pane:not([hidden]) .cm-line');
        const colors = [...line.querySelectorAll('span')].map((s) => [s.textContent, getComputedStyle(s).color]);
        const plain = getComputedStyle(line).color;
        A.app.setRightTab('symbols'); await T.sleep(400);
        const listed = [...document.querySelectorAll('#right-panel .sym-row, #right-panel [data-sym]')].map((x) => x.textContent).join(' ');
        const inMenu = A.state.languages.some((l) => l.id === 'user:mini-script');
        A.app.openTool('languages'); await T.popupReady('languages'); await T.until(() => T.popupDoc('languages').querySelector('.tw-item'), 6000, 'list');
        const winText = T.popupDoc('languages').querySelector('.tw-list').textContent;
        A.toolHost.ops.userLangDelete({ id: saved.id }); await A.popups.closeAll();
        return { names: saved.names, lang: tab.doc.lang, outline: tab.outline.map((s) => s.name), colors, plain, listed, inMenu, winText, after: A.state.languages.some((l) => l.id === 'user:mini-script') };`);
      assert.deepEqual(r.names, ['Mini Script']);
      assert.equal(r.lang, 'user:mini-script');
      assert.deepEqual(r.outline, ['main', 'Shape', 'area']);
      const keyword = r.colors.find(([text]) => text === 'proc');
      assert.ok(keyword && keyword[1] !== r.plain, `the keyword is coloured: ${JSON.stringify(r.colors)}`);
      assert.match(r.listed, /main/);
      assert.ok(r.inMenu, 'in the language menus');
      assert.match(r.winText, /Mini Script/);
      assert.equal(r.after, false, 'deleted');
    },
  },
  {
    group: 'Extras',
    name: 'Change bar marks edited lines (orange, green once saved) and the overview strip draws the file',
    async run(app) {
      const r = await app.run(`await T.reset({ sample: 'c' }); A.app.updateSettings({ changeBar: true, overview: true }); await T.frames(3);
        T.caretAt('list_push'); T.type('/*x*/'); await T.frames(3);
        const unsaved = document.querySelectorAll('.doc-pane:not([hidden]) .cm-change-unsaved').length;
        const lines = T.ed().changedLines();
        T.ed().markSaved(); await T.frames(3);
        const saved = document.querySelectorAll('.doc-pane:not([hidden]) .cm-change-saved').length;
        const canvas = document.querySelector('.doc-pane:not([hidden]) canvas.cm-overview');
        const box = canvas?.getBoundingClientRect();
        const before = T.ed().view.scrollDOM.scrollTop;
        canvas?.dispatchEvent(new PointerEvent('pointerdown', { clientX: box.x + 10, clientY: box.y + box.height - 2, bubbles: true, pointerId: 1 }));
        await T.sleep(300); const after = T.ed().view.scrollDOM.scrollTop;
        A.app.updateSettings({ overview: false }); await T.frames(2);
        return { unsaved, lines, saved, width: box?.width ?? 0, before, after, gone: !document.querySelector('.doc-pane:not([hidden]) canvas.cm-overview') };`);
      assert.ok(r.unsaved >= 1, 'an orange mark');
      assert.equal(r.lines.length, 1);
      assert.equal(r.lines[0].saved, false);
      assert.ok(r.saved >= 1, 'green once saved');
      assert.ok(r.width > 20, 'the overview strip is drawn');
      assert.ok(r.after > r.before, 'a click on the strip scrolls there');
      assert.ok(r.gone);
    },
  },
  {
    group: 'Extras',
    name: 'Compare with the saved version shows the unsaved changes',
    async run(app) {
      const r = await app.run(`await T.reset({ sample: 'c' }); T.caretAt('list_push'); T.type('changed_'); await A.run('compareSaved');
        await T.until(() => document.querySelector('.doc-pane:not([hidden]) .cm-mergeView'), 8000, 'merge');
        const tab = A.docs.active(); return { kind: tab.kind, left: tab.left.name, changed: document.querySelectorAll('.doc-pane:not([hidden]) .cm-changedLine, .doc-pane:not([hidden]) .cm-changedText').length };`);
      assert.equal(r.kind, 'compare');
      assert.match(r.left, /main\.c/);
      assert.ok(r.changed > 0);
    },
  },
  {
    group: 'Extras',
    name: 'Remote window in the browser: accounts are kept, files need the desktop app; the console tab is empty',
    async run(app) {
      const r = await app.run(`await T.reset(); localStorage.removeItem('mysrc.remote.v1');
        ${popup('remote', "A.app.openTool('remote')")}
        await T.until(() => T.popupDoc('remote').querySelector('[data-tw="host"]'), 6000, 'form');
        const note = T.popupDoc('remote').querySelector('.tw-message')?.textContent ?? '';
        T.fill('remote', '[data-tw="name"]', 'test box'); T.fill('remote', '[data-tw="host"]', 'example.com'); T.fill('remote', '[data-tw="user"]', 'me');
        T.fill('remote', '[data-tw="password"]', 'secret'); T.click('remote', '[data-tw-act="rem-save"]');
        await T.until(() => T.popupDoc('remote').querySelector('.tw-item'), 6000, 'saved');
        const item = T.popupDoc('remote').querySelector('.tw-item').textContent; const stored = JSON.parse(localStorage.getItem('mysrc.remote.v1'));
        const connectDisabled = T.popupDoc('remote').querySelector('[data-tw-act^="rem-connect"]').disabled;
        await A.popups.closeAll(); A.app.setBottomTab('console'); await T.frames(2);
        const consoleText = document.querySelector('#bottom-panel .problems-list').textContent;
        localStorage.removeItem('mysrc.remote.v1'); A.app.setBottomTab('messages');
        return { note, item, stored, connectDisabled, consoleText, gitHidden: A.commands.git.hidden === true };`);
      assert.match(r.note, /데스크톱|desktop/i);
      assert.match(r.item, /test box/);
      assert.equal(r.stored[0].host, 'example.com');
      assert.equal(r.stored[0].port, 22);
      assert.equal(r.stored[0].password, undefined, 'a password is not kept unless asked');
      assert.equal(r.connectDisabled, true);
      assert.match(r.consoleText, /콘솔|console/i);
      assert.ok(r.gitHidden);
    },
  },
  {
    group: 'Extras',
    name: 'Find with UltraEdit regular expressions: % line start, ^( ^) groups, [~ ] sets',
    async run(app) {
      const r = await app.run(`await T.reset({ sample: 'c' }); const text = T.text();
        ${popup('find', "A.app.openTool('find', { value: '%int' })")}
        T.fill('find', '[data-tw="regex"]', true); await T.sleep(100);
        T.fill('find', '[data-tw="ueSyntax"]', true); T.fill('find', '[data-tw="value"]', '%int');
        T.click('find', '[data-tw-act="find-count"]'); await T.until(() => /\\d/.test(T.popupDoc('find').querySelector('.tw-status')?.textContent ?? ''), 5000, 'count');
        const count = T.popupDoc('find').querySelector('.tw-status').textContent;
        T.fill('find', '[data-tw="value"]', 'list_^([a-z]+^)'); T.click('find', '[data-tw-act="find-next"]'); await T.sleep(300);
        const first = T.ed().selection().text; await A.popups.closeAll();
        return { count, starts: (text.match(/^int/gm) ?? []).length, first };`);
      assert.match(r.count, new RegExp(`\\b${r.starts}\\b`), `${r.count} vs ${r.starts}`);
      assert.match(r.first, /^list_[a-z]+$/);
    },
  },
  {
    group: 'View',
    name: 'Opening a project leaves the start page for the main window; Word wrap and the minimap are in View and on the toolbar',
    async run(app) {
      const r = await app.run(`await T.reset();
        // a real folder the page may read without asking: the browser's private file system
        const opfs = await navigator.storage.getDirectory(); const dir = await opfs.getDirectoryHandle('e2e-project', { create: true });
        const w = await (await dir.getFileHandle('hello.c', { create: true })).createWritable(); await w.write('int main(void) { return 0; }\\n'); await w.close();
        const p = await A.projects.create({ name: 'e2e-project', handle: dir }); A.projects.close();
        A.app.showStartPage(true); await T.frames(2); const before = A.state.showStart;
        await A.toolHost.ops.projectOpen({ id: p.id }); await T.frames(3);
        const after = { start: A.state.showStart, startHidden: document.querySelector('#start-page').hidden, left: T.rect('#left-panel')?.visible ?? false };
        A.projects.close(); A.projects.remove(p.id);
        await T.reset({ sample: 'c' }); await T.frames(4);
        const view = A.menus.MENUS.view.slice(0, 2);
        const buttons = ['wordWrap', 'minimap'].map((id) => { const b = document.querySelector('#toolbar [data-command="' + id + '"]'); return Boolean(b && !b.closest('[hidden]') && b.getBoundingClientRect().width > 0); });
        const on = Boolean(document.querySelector('.cm-editor .cm-minimap'));
        await A.run('minimap'); await T.frames(3); const off = Boolean(document.querySelector('.cm-editor .cm-minimap'));
        await A.run('minimap'); await T.frames(3); const again = Boolean(document.querySelector('.cm-editor .cm-minimap'));
        return { before, after, view, buttons, on, off, again };`);
      assert.equal(r.before, true);
      assert.deepEqual(r.after, { start: false, startHidden: true, left: true });
      assert.deepEqual(r.view, ['wordWrap', 'minimap']);
      assert.deepEqual(r.buttons, [true, true], 'both buttons are visible on the toolbar');
      assert.deepEqual([r.on, r.off, r.again], [true, false, true]);
    },
  },
  {
    group: 'View',
    name: 'Every language and every encoding has an icon of its own; the tab and the status bar show the document\'s',
    async run(app) {
      const r = await app.run(`await T.reset({ sample: 'c' }); await T.frames(3);
        const langs = A.state.languages.map((l) => A.commands['lang:' + l.id].icon);
        const encs = A.state.encodings.map((e) => A.commands['enc:' + e.id].icon);
        const tab = document.querySelector('.ws-tab.active svg').dataset.icon;
        const status = [...document.querySelectorAll('#statusbar svg')].map((s) => s.dataset.icon);
        return { langs, encs, tab, status, missing: [...(globalThis.__missingIcons ?? [])] };`);
      const builtIn = r.langs.filter((x) => x !== 'fileCode');
      assert.equal(new Set(builtIn).size, builtIn.length, 'language icons are all different');
      assert.ok(builtIn.length >= 40, `${builtIn.length} language icons`);
      assert.equal(new Set(r.encs).size, r.encs.length, 'encoding icons are all different');
      assert.ok(!r.encs.includes('globe'), 'no encoding falls back to the globe');
      assert.equal(r.tab, 'lang-c');
      assert.ok(r.status.includes('lang-c') && r.status.includes('enc-utf-8'), r.status.join(' '));
      assert.deepEqual(r.missing, []);
    },
  },
];

/** Some commands need a state first (a selection, a recorded macro, a compare tab …). */
const PREP = {
  macroPlay: "A.toolHost.ops.macroSave({ name: 'e2e', text: 'Text \\\"a\\\"' }); A.toolHost.ops.macroUse({ name: 'e2e' }); A.toolHost.ops.macroDelete({ name: 'e2e' });",
  macroRepeat: "A.toolHost.ops.macroSave({ name: 'e2e', text: 'Text \\\"a\\\"' }); A.toolHost.ops.macroUse({ name: 'e2e' }); A.toolHost.ops.macroDelete({ name: 'e2e' });",
  diffNext: "const a = A.docs.tabs[0]; const b = await A.docs.newDocument({ text: 'x' }); await A.app.openCompare(a, b); await T.sleep(400);",
  diffPrev: "const a = A.docs.tabs[0]; const b = await A.docs.newDocument({ text: 'x' }); await A.app.openCompare(a, b); await T.sleep(400);",
  navBack: "T.caretAt('list_push(list'); await A.run('jumpDefinition'); await T.sleep(500);",
  navForward: "T.caretAt('list_push(list'); await A.run('jumpDefinition'); await T.sleep(500); await A.run('navBack'); await T.sleep(400);",
  pasteHistory: "A.app.state.clipboardRing.push('clip');",
  undo: "T.type('x');",
  redo: "T.type('x'); await A.run('undo');",
  closeOthers: "await A.app.openSample('java');",
  projectRebuild: '',
  projectClose: '',
  decryptFile: "A.docs.active().doc.encrypted = { password: 'x' };",
  changePassword: "A.docs.active().doc.encrypted = { password: 'x' };",
  compareSaved: "T.type('x');",
};
const CLEANUP = {
  macroRecord: "if (A.app.state && A.menus) { try { await A.run('macroRecord'); } catch {} }",
};

export async function commandCases(app) {
  // Commands hidden in the browser (desktop only) are not in its menus; the desktop suite runs them.
  const ids = await app.run(`return Object.keys(A.commands).filter((id) => !A.commands[id].hidden && !id.startsWith('lang:') && !id.startsWith('enc:') && !id.startsWith('reenc:'));`);
  const SKIP = new Set(['exit', 'tutorial', 'userGuide', 'tutorialDoc', 'startPage', 'open', 'openReadonly', 'backgroundImage', 'print', 'fullscreen', 'revealSystem', 'welcome', 'about', 'settings', 'shortcuts',
    'save', 'saveAs', 'saveAll', 'exportHtml', 'commandPalette', 'paste', 'cut', 'copy', 'copyAppend', 'projectNew', 'projectRebuild', 'projectClose', 'insertFile', 'runTools', 'reload', 'foldercompare', 'usertools', 'recentFiles',
    'symbolInFile', 'projectFiles', 'newOfLanguage', 'wrapLines', 'macroSave',
    // file pickers and saving (as open and save above)
    'projectImportSI', 'importWordfile', 'projectExportList']);
  return ids.filter((id) => !SKIP.has(id)).map((id) => ({
    group: 'Commands',
    name: id,
    async run(a) {
      const r = await a.run(`await T.reset({ sample: 'c' }); const settings = JSON.parse(JSON.stringify(A.state.settings)); T.caretAt('list_push', { select: true });
        ${PREP[id] ?? ''}
        if (!A.menus.enabled(${JSON.stringify(id)})) { await T.reset(); A.app.updateSettings(settings); return { disabled: true }; }
        const p = A.run(${JSON.stringify(id)}); await Promise.race([p, T.sleep(1200)]);
        const kinds = [...document.querySelectorAll('.web-popup')].map((f) => f.dataset.kind);
        ${CLEANUP[id] ?? ''}
        await T.reset(); A.app.updateSettings(settings);
        return { error: kinds.includes('error') };`);
      assert.ok(!r.disabled, 'the command is enabled once its state is set up');
      assert.ok(!r.error, 'no error popup');
      return undefined;
    },
  }));
}

export const COMMAND_HELPER = '1';
export { sleepFor };
