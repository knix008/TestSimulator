// The lessons of the tutorial: for each kind of document, the steps that make a real one.
// A step: id (its words are tour.<course>.<id>.* in i18n/*-tour.js), target (what is outlined: the
// first of the selectors that is on the screen), and any of
//   done(c)  whether the reader has done it (looked at a few times a second),
//   act(c)   does it for the reader,
//   open     a command that opens the menu, dialog, panel or tool of the step; prep(c) selects what it needs.
// `c` is the lesson's context (tour.js): the editor of the practice document and helpers.
const cmd = (id) => `[data-command="${id}"]`;
const menu = (name) => `#menubar [data-menu="${name}"]`;

// ───────────────────────── word processor
const words = (el) => (el?.textContent ?? '').replace(/[\u200b\s]+/g, ' ').trim();
const body = (c) => c.view().body;
const plain = (c) => [...body(c).querySelectorAll('p')].filter((p) => !p.closest('table, .toc, .shape'));
const longest = (c) => plain(c).sort((a, b) => words(b).length - words(a).length)[0];
const isBold = (el) => {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.textContent.trim() && Number(getComputedStyle(n.parentElement).fontWeight) >= 600) return true;
  return false;
};
/** Selects the first `n` letters of an element (0: only the caret). */
async function pickText(c, el, n) {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const node = walk.nextNode(); const range = document.createRange();
  body(c).focus();
  if (node) { range.setStart(node, 0); range.setEnd(node, Math.min(n, node.length)); } else range.selectNodeContents(el);
  const s = getSelection(); s.removeAllRanges(); s.addRange(range);
  await c.wait(60);
}
/** Adds paragraphs at the end (over an empty last one). */
const append = (c, html) => c.app.edit('tutorial', () => {
  const last = body(c).lastElementChild;
  if (last?.matches('p') && !words(last) && !last.querySelector('img, .shape')) last.remove();
  body(c).insertAdjacentHTML('beforeend', html);
});
const word = [
  { id: 'screen', target: ['#toolbar'] },
  { id: 'title', target: ['#fb-style'], done: (c) => [...body(c).querySelectorAll('h1')].some(words), act: (c) => append(c, `<h1>${c.x('title')}</h1><p><br></p>`) },
  { id: 'body', target: ['#doc-host'], done: (c) => plain(c).some((p) => words(p).length >= 15), act: (c) => append(c, `<p>${c.x('body')}</p>`) },
  { id: 'bold', target: [cmd('bold')], done: (c) => plain(c).some(isBold), act: async (c) => { await pickText(c, longest(c), 6); c.app.run('bold'); } },
  { id: 'center', target: [cmd('alignCenter')], done: (c) => [...body(c).querySelectorAll('h1')].some((h) => getComputedStyle(h).textAlign === 'center'), act: async (c) => { await pickText(c, body(c).querySelector('h1'), 0); c.app.run('alignCenter'); } },
  { id: 'list', target: [cmd('bullets')], done: (c) => [...body(c).querySelectorAll('li')].filter(words).length >= 3, act: (c) => append(c, `<h2>${c.x('listHead')}</h2><ul>${c.x('list').split('|').map((x) => `<li>${x}</li>`).join('')}</ul><p><br></p>`) },
  { id: 'table', target: [menu('insert')], open: 'insertTable', done: (c) => Boolean(body(c).querySelector('table')) },
  { id: 'cells', target: ['#doc-host table', '#doc-host'], done: (c) => [...body(c).querySelectorAll('td, th')].filter(words).length >= 4,
    act: (c) => { const rows = c.x('cells').split('/').map((r) => r.split('|')); const table = body(c).querySelector('table');
      if (!table) return append(c, `<table><tbody>${rows.map((r) => `<tr>${r.map((x) => `<td><p>${x}</p></td>`).join('')}</tr>`).join('')}</tbody></table><p><br></p>`);
      const flat = rows.flat(); return c.app.edit('tutorial', () => [...table.querySelectorAll('td, th')].slice(0, flat.length).forEach((td, i) => { if (!words(td)) td.innerHTML = `<p>${flat[i]}</p>`; })); } },
  { id: 'shape', target: [menu('insert')], open: 'shapes', prep: (c) => pickText(c, longest(c) ?? body(c).lastElementChild, 0), done: (c) => Boolean(body(c).querySelector('.shape, img')) },
  { id: 'number', target: [menu('insert')], done: (c) => [...c.view().sheets.querySelectorAll('.sheet-footer')].some(words), act: (c) => c.app.run('pageNumber') },
  { id: 'toc', target: [cmd('toc')], done: (c) => Boolean(body(c).querySelector('.toc')), act: async (c) => { await pickText(c, longest(c), 0); c.app.run('toc'); } },
  { id: 'comment', target: [cmd('comment')], open: 'comment', prep: (c) => pickText(c, longest(c), 6), done: (c) => Boolean(body(c).querySelector('[data-comment]')) },
  { id: 'find', target: [cmd('find')], open: 'find' },
  { id: 'save', target: [cmd('save')] },
  { id: 'print', target: [cmd('print')] },
];

// ───────────────────────── spreadsheet
const at = (c, r, k) => c.ed().cell(r, k);
const shown = (c, r, k) => String(at(c, r, k)?.d ?? '').trim();
const put = (c, r, k, rows) => c.ed().apply('tutorial', [{ op: 'setMany', sheet: c.ed().sheetIndex, r, c: k, rows }]);
const grid = (c, key) => c.x(key).split('/').map((r) => r.split('|'));
function block(c, r1, c1, r2, c2) { const e = c.ed(); e.select(r1, c1); if (r2 > r1 || c2 > c1) { e.sel.ranges = [e.expandMerges({ r1, c1, r2, c2 })]; e.afterSelect(); e.draw(); } }
const sheet = [
  { id: 'screen', target: ['#toolbar'] },
  { id: 'head', target: ['#doc-host'], done: (c) => [0, 1, 2, 3].every((k) => shown(c, 0, k)), act: (c) => put(c, 0, 0, grid(c, 'head')) },
  { id: 'data', target: ['#doc-host'], done: (c) => [1, 2, 3, 4, 5].every((r) => [0, 1, 2, 3].every((k) => shown(c, r, k))), act: (c) => put(c, 1, 0, grid(c, 'data')) },
  { id: 'bold', target: [cmd('sh.bold'), '#formatbar'], done: (c) => Boolean(c.ed().style(at(c, 0, 0))?.bold), act: (c) => { block(c, 0, 0, 0, 3); return c.ed().styleSelection('bold', { bold: true, fill: '#dbe7ff' }); } },
  { id: 'sum', target: [cmd('sh.autoSum')], done: (c) => Boolean(shown(c, 6, 1)) && shown(c, 6, 1) !== '0', act: (c) => put(c, 6, 0, [[c.x('total'), '=SUM(B2:B6)']]) },
  { id: 'fill', target: ['#doc-host'], done: (c) => Boolean(shown(c, 6, 2) && shown(c, 6, 3)), act: (c) => { block(c, 6, 1, 6, 3); return c.ed().fillDirection('right'); } },
  { id: 'func', target: [cmd('sh.insertFunction')], done: (c) => [1, 2, 3, 4, 5].every((r) => shown(c, r, 4)), act: (c) => put(c, 0, 4, [[c.x('average')], ...[2, 3, 4, 5, 6].map((r) => [`=AVERAGE(B${r}:D${r})`])]) },
  { id: 'format', target: [cmd('sh.numFmtMenu'), '#formatbar'], done: (c) => { const f = c.ed().style(at(c, 1, 1))?.numFmt; return Boolean(f) && f !== 'General'; }, act: (c) => { block(c, 1, 1, 6, 4); return c.ed().styleSelection('numFmt', { numFmt: '#,##0' }); } },
  { id: 'cond', target: [cmd('sh.conditional'), menu('format')], open: 'sh.conditional', prep: (c) => block(c, 1, 1, 5, 3), done: (c) => Boolean(c.ed().sheet.conditional?.length) },
  { id: 'chart', target: [menu('insert')], open: 'sh.chart', prep: (c) => block(c, 0, 0, 5, 3), done: (c) => Boolean(c.ed().sheet.charts?.length) },
  { id: 'filter', target: [cmd('sh.filter')], done: (c) => Boolean(c.ed().sheet.filter), act: (c) => { block(c, 0, 0, 5, 3); c.app.run('sh.filter'); } },
  { id: 'freeze', target: [cmd('sh.freeze')], done: (c) => { const f = c.ed().frozen(); return Boolean(f.rows || f.cols); }, act: (c) => c.app.run('sh.freezeRow') },
  { id: 'sheets', target: ['.sheet-tabs', '#doc-host'], done: (c) => c.ed().book.sheets.length > 1, act: (c) => c.app.run('sh.insertSheet') },
  { id: 'save', target: [cmd('save')] },
];

// ───────────────────────── presentation
const textOf = (el) => (el?.text?.paragraphs ?? []).map((p) => (p.runs ?? []).map((r) => r.text).join('')).filter((x) => x.trim());
const slides = (c) => c.ed().pres.slides;
const holder = (s, title) => s?.elements.find((x) => x.placeholder && /title/i.test(x.placeholder) === title && !/^(date|footer|slideNumber|sldNum|dt|ftr)$/i.test(x.placeholder));
const write = (c, i, title, lines) => { const e = c.ed(); e.finishEditing(); e.go(i); e.change('tutorial', () => { const el = holder(slides(c)[i], title); if (el) { const p = el.text?.paragraphs?.[0] ?? {}; const run = p.runs?.[0] ?? {}; el.text = { ...(el.text ?? {}), paragraphs: lines.map((text) => ({ ...p, runs: [{ ...run, text }] })) }; } }); };
const every = (c) => slides(c).flatMap((s) => s.elements);
const slide = [
  { id: 'screen', target: ['#toolbar'] },
  { id: 'title', target: ['#doc-host'], done: (c) => textOf(holder(slides(c)[0], true)).length > 0, act: (c) => write(c, 0, true, [c.x('title')]) },
  { id: 'add', target: [cmd('sl.newSlide')], done: (c) => slides(c).length > 1, act: (c) => c.ed().addSlide('titleContent', 1) },
  { id: 'content', target: ['#doc-host'], done: (c) => slides(c).slice(1).some((s) => textOf(holder(s, false)).length >= 3), act: (c) => { write(c, 1, true, [c.x('contentHead')]); write(c, 1, false, c.x('content').split('|')); } },
  { id: 'theme', target: [cmd('sl.theme')], open: 'sl.theme', done: (c) => c.themeOf() !== c.base.theme },
  { id: 'shape', target: [menu('insert')], open: 'sl.shape', done: (c) => every(c).some((x) => x.type === 'shape' && !x.placeholder) },
  { id: 'chart', target: [menu('insert')], open: 'sl.chart', done: (c) => every(c).some((x) => x.type === 'chart') },
  { id: 'diagram', target: [menu('insert')], open: 'sl.diagram', done: (c) => every(c).some((x) => x.type === 'diagram') },
  { id: 'notes', target: ['#bottom-panel', '#statusbar'], open: 'sl.notes', done: (c) => slides(c).some((s) => s.notes?.trim()), act: (c) => { c.ed().change('tutorial', () => { c.ed().slide.notes = c.x('notes'); }); c.app.refresh?.(); } },
  { id: 'transition', target: ['#right-panel'], open: 'sl.transition', done: (c) => slides(c).some((s) => s.transition?.type && s.transition.type !== 'none') },
  { id: 'animation', target: ['#right-panel'], open: 'sl.animation', prep: (c) => { const el = holder(c.ed().slide, true) ?? c.ed().slide.elements[0]; if (el) c.ed().select(el.id); }, done: (c) => every(c).some((x) => x.anim?.length) },
  { id: 'show', target: [cmd('sl.showStart')], open: 'sl.showStart', done: (c) => c.saw('.slideshow') },
  { id: 'save', target: [cmd('save')] },
];

// ───────────────────────── PDF
const notes = (c) => [...c.ed().annots.values()].flat();
const pdf = [
  { id: 'screen', target: ['#toolbar'] },
  { id: 'pages', target: [cmd('pdf.nextPage')], done: (c) => c.ed().page > 0, act: (c) => c.app.run('pdf.nextPage') },
  { id: 'highlight', target: [cmd('pdf.tool.highlight')], open: 'pdf.tool.highlight', done: (c) => notes(c).some((a) => a.type === 'highlight') },
  { id: 'note', target: [cmd('pdf.tool.note')], open: 'pdf.tool.note', done: (c) => notes(c).some((a) => a.type === 'note' || a.type === 'text') },
  { id: 'box', target: [cmd('pdf.tool.freeText')], open: 'pdf.tool.freeText', done: (c) => notes(c).some((a) => a.type === 'freeText') },
  { id: 'edit', target: [cmd('pdf.tool.editText')], open: 'pdf.tool.editText' },
  { id: 'bookmark', target: [menu('edit')], open: 'pdf.addBookmark', done: (c) => Boolean(c.ed().doc.outline?.length) },
  { id: 'insert', target: [cmd('pdf.insertBlank')], done: (c) => c.ed().doc.pages.length > c.base.pages, act: (c) => c.app.run('pdf.insertBlank') },
  { id: 'rotate', target: [cmd('pdf.rotateRight')], open: 'pdf.rotateRight' },
  { id: 'numbers', target: [menu('pages')], open: 'pdf.pageNumbers' },
  { id: 'form', target: [menu('forms')], open: 'pdf.tool.textField' },
  { id: 'merge', target: [cmd('pdf.merge')], open: 'pdf.merge' },
  { id: 'split', target: [cmd('pdf.split')], open: 'pdf.split' },
  { id: 'protect', target: [menu('tools')], open: 'pdf.protect' },
  { id: 'save', target: [cmd('save')] },
];

// ───────────────────────── diagram
const shapesIn = (c) => c.ed().page().shapes;
const boxes = (c) => shapesIn(c).filter((s) => s.type !== 'connector');
const diagram = [
  { id: 'screen', target: ['#left-panel'] },
  { id: 'quick', target: ['[data-act="dgRun:dia.make.flow"]', '[data-panel-tab="left:tools"]', '#left-panel'], open: 'dia.make.flow', done: (c) => boxes(c).length >= 3, act: (c) => c.ed().insertBlocks([{ type: 'table', rows: [[{ text: c.x('first') }], [{ text: c.x('second') }], [{ text: c.x('third') }]] }]) },
  { id: 'text', target: ['#doc-host'], done: (c) => boxes(c).some((s) => s.text === c.x('words')), act: (c) => { const [s] = boxes(c); if (s) c.ed().setShapeText(s.id, c.x('words')); } },
  { id: 'connect', target: [cmd('dia.tool.connector')], open: 'dia.tool.connector' },
  { id: 'layout', target: [cmd('dia.layout')], open: 'dia.layout' },
  { id: 'design', target: [cmd('dia.design')], open: 'dia.design' },
  { id: 'gallery', target: [menu('insert')], open: 'dia.gallery' },
  { id: 'into', target: [cmd('copy')] },
  { id: 'save', target: [cmd('save')] },
];

export const COURSES = [
  { id: 'word', icon: 'wordFile', steps: word },
  { id: 'sheet', icon: 'sheetFile', steps: sheet },
  { id: 'slide', icon: 'slideFile', steps: slide },
  { id: 'pdf', icon: 'pdfFile', steps: pdf },
  { id: 'diagram', icon: 'diagramFile', steps: diagram },
];
