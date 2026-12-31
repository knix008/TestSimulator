// The panels: the document's structure, pages, tools, objects, marks and finding at the left; what the selection looks like,
// the page, the document and the assistant at the right; history, memos and changes, problems, counts and
// the log below. Each shows what belongs to the open document's kind, draws itself only while it can be
// seen, and changes the document through the same commands as the menus.
import { icon } from './icons.js';
import { T, getLanguage } from './i18n.js';
import { escapeHtml as esc } from './ui/dom.js';
import { row, num, text, select, color, toggle, seg, section, empty, bottomEmpty, sidePanel, bottomPanel } from './ui/panel.js';
import { ask } from './engine.js';
import { draw } from './paint.js';
import { usable, keyOf } from './commands.js';
import { shapeIcon } from './shapeicons.js';
import { mdTools, mdViews, pictureTools } from './markdownview.js';
import { markdownSettings, setMarkdownSetting } from './markdown/mdeditor.js';
import * as L from './lists.js';
import { makeSigns } from './signs.js';

const root = document.querySelector('#app');
const TOOLS = () => [
  ['insert', T('넣기', 'Insert'), ['table', 'picture', 'textBox', 'textArt', 'chart', 'equation', 'symbol', 'hanja', 'link', 'bookmark', 'crossRef', 'insertFile']],
  ['notes', T('주석과 필드', 'Notes and fields'), ['footnote', 'endnote', 'memo', 'caption', 'pressHere', 'dateTime', 'ruby', 'overlap', 'indexMark', 'toc', 'mergeField', 'fillFields']],
  ['letters', T('글자', 'Letters'), ['charShape', 'grow', 'shrink', 'spaceWider', 'spaceNarrower', 'widthWider', 'widthNarrower', 'outlineText', 'emboss', 'engrave', 'dropCap', 'copyLook']],
  ['paras', T('문단', 'Paragraph'), ['paraShape', 'linesWider', 'linesNarrower', 'indentMore', 'indentLess', 'hangIndent', 'bullets', 'numbering', 'outlineOn', 'levelDown', 'levelUp', 'styles']],
  ['page', T('쪽', 'Page'), ['pageSetup', 'columnsSetup', 'newPage', 'pageBreak', 'columnBreak', 'sectionBreak', 'header', 'footer', 'pageNumber', 'newNumber', 'hideOnPage', 'pageBorder', 'master_both']],
  ['table', T('표', 'Table'), ['tableProps', 'cellBorder', 'rowAbove', 'rowBelow', 'colLeft', 'colRight', 'merge', 'split', 'sameHeight', 'sameWidth', 'formula', 'tableStyle']],
  ['form', T('양식과 도구', 'Forms and tools'), ['form_button', 'form_check', 'form_radio', 'form_combo', 'form_edit', 'formMode', 'mailMerge', 'macroRecord', 'macroRun', 'track', 'compare', 'aiPanel']],
];
const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 72];
const mm = (v) => Math.round((v ?? 0) * 10) / 10;
const when = (v) => { const d = new Date(typeof v === 'number' ? v * 1000 : v); return Number.isNaN(d.getTime()) || !v ? '' : d.toLocaleString(getLanguage()); };

export function makePanels(app) {
  const signs = makeSigns(app);
  const el = {}; const html = { left: '', right: '', bottom: '' };
  const folded = new Set((() => { try { return JSON.parse(localStorage.getItem('myhanguldocs.groups')) ?? []; } catch { return []; } })());
  let late = 0; let watcher = null; let thumbs = new Map(); let found = { list: [], at: -1, key: '' };

  const STRUCTURE = () => ['outline', 'outline', T('문서 구조', 'Document structure')];
  const LEFT = () => ({
    hwp: [STRUCTURE(), ['pages', 'pagesPanel', T('쪽 보기', 'Pages')], ['insert', 'toolsMenu', T('도구 모음', 'Tools')], ['signs', 'signs', T('아이콘과 이모티콘', 'Icons and emoji')], ['objects', 'slObjects', T('개체', 'Objects')], ['marks', 'bookmark', T('책갈피와 필드', 'Bookmarks and fields')], ['find', 'search', T('찾기', 'Find')]],
    pdf: [STRUCTURE(), ['pages', 'pagesPanel', T('쪽 보기', 'Pages')], ['find', 'search', T('찾기', 'Find')]],
    md: [STRUCTURE(), ['insert', 'toolsMenu', T('도구 모음', 'Tools')], ['signs', 'signs', T('아이콘과 이모티콘', 'Icons and emoji')], ['find', 'search', T('찾기', 'Find')]],
  })[app.doc.kind];
  const RIGHT = () => ({
    hwp: [['format', 'letterShape', T('서식', 'Look')], ['object', 'objectProps', T('개체', 'Object')], ['page', 'pageSetup', T('쪽', 'Page')], ['info', 'docProps', T('문서', 'Document')], ['ai', 'aiPanel', T('AI 도우미', 'AI assistant')]],
    pdf: [['info', 'docProps', T('문서', 'Document')], ['ai', 'aiPanel', T('AI 도우미', 'AI assistant')]],
    md: [['object', 'objectProps', T('개체', 'Object')], ['info', 'docProps', T('문서', 'Document')], ['ai', 'aiPanel', T('AI 도우미', 'AI assistant')]],
  })[app.doc.kind];
  const BOTTOM = () => {
    const all = [['history', 'history', T('편집 기록', 'History')], ['comments', 'comment', T('메모와 변경 내용', 'Memos and changes')], ['problems', 'warning', T('문제', 'Problems')], ['stats', 'docStats', T('통계', 'Statistics')], ['log', 'console', T('기록', 'Log')]];
    return app.doc.kind === 'hwp' ? all : all.filter(([id]) => id === 'stats' || id === 'log');
  };
  const tabOf = (list, want) => (list.some(([id]) => id === want) ? want : list[0][0]);

  function mount() {
    el.left = root.querySelector('#left-panel'); el.right = root.querySelector('#right-panel'); el.bottom = root.querySelector('#bottom-panel');
    html.left = html.right = html.bottom = '';
    for (const side of ['left', 'right', 'bottom']) { const e = el[side]; e.addEventListener('click', (x) => click(side, x)); e.addEventListener('change', (x) => changed(side, x)); e.addEventListener('input', (x) => typed(x)); e.addEventListener('keydown', (x) => keys(x)); }
    thumbs = new Map();
  }
  /** Puts new contents in unless they are the same or a field in them is being written in. */
  function put(side, now) {
    const e = el[side];
    if (html[side] === now) return;
    const at = document.activeElement;
    if (e.contains(at) && at.matches('input:not([type="checkbox"]):not([type="color"]), textarea') && !at.dataset.done) return;
    const body = e.querySelector('.panel-body'); const top = body?.scrollTop ?? 0; const same = e.dataset.showing === e.dataset.next;
    html[side] = now; e.innerHTML = now; e.dataset.showing = e.dataset.next ?? '';
    const b = e.querySelector('.panel-body');
    if (b && same) b.scrollTop = top;
  }
  function render() {
    if (app.onStart || !app.doc || !el.left) return;
    left(); right(); bottom();
  }
  /** After a command: what is shown follows a moment later, so that typing never waits. */
  let edited = false;
  function changed_(what) { edited ||= what === 'edit' || what === 'counted'; clearTimeout(late); late = setTimeout(() => { late = 0; const anew = edited; edited = false; if (!app.onStart && app.doc) { left(); right(); if (anew || app.settings.bottomTab === 'comments') bottom(); } }, 90); }

  // ───────────────────────── left
  let showing = ''; // the tab that can be seen
  function left() {
    const list = LEFT(); const tab = tabOf(list, app.settings.leftTab); const open = app.settings.leftOpen && !app.focused;
    if (app.focused) return;
    showing = open ? tab : '';
    el.left.dataset.next = `${app.doc.id}.${tab}`;
    if (!open) { put('left', sidePanel({ side: 'left', open, tabs: list, tab, glyph: 'panelLeft' })); return; }
    const body = { insert: tools, signs: () => '<div class="signs-host"></div>', outline: structure, pages, objects, marks, find }[tab]();
    // (The finding panel keeps its fields: only its results are drawn anew.)
    if (tab === 'find' && el.left.querySelector('.nav-find') && el.left.dataset.showing === el.left.dataset.next) { results(); return; }
    put('left', sidePanel({ side: 'left', open, tabs: list, tab, glyph: 'panelLeft', body }));
    if (tab === 'pages') pictures();
    if (tab === 'signs') signs.mount(el.left.querySelector('.signs-host'));
    if (tab === 'outline') { lit = -1; titles(); }
    if (tab === 'outline' || tab === 'pages') scrolled();
    if (tab === 'find') results();
  }
  const group = (id, name, count, body) => { const open = !folded.has(id); return `<section class="insert-section ${open ? 'open' : 'folded'}"><button type="button" class="insert-group" data-group="${id}" aria-expanded="${open}">${icon(open ? 'chevronDown' : 'chevronRight', 'icon tiny')}<span>${esc(name)}</span><i>${count}</i></button>${open ? body : ''}</section>`; };
  const tool = (id) => { const c = app.commands[id]; if (!c) return ''; const off = !usable(app, c); const name = `${c.label.replace(/…$/, '')}${keyOf(c) ? ` (${keyOf(c)})` : ''}`; return `<button type="button" class="insert-tool ${!off && c.checked?.() ? 'on' : ''}" data-command="${id}" title="${esc(name)}" aria-label="${esc(name)}" ${off ? 'disabled' : ''}>${icon(c.icon)}</button>`; };
  function tools() {
    if (app.doc.kind === 'md') {
      const v = app.doc.view;
      return `<div class="insert-panel tool-panel md-tools"><div class="insert-scroll">${[...mdTools(), ['views', T('보기', 'View'), 'eye', mdViews()]].map(([id, name,, list]) => group(`md.${id}`, name, list.length, `<div class="insert-tools">${list.map(([x, label, glyph]) => `<button type="button" class="insert-tool ${v.isOn(x) ? 'on' : ''}" data-md="${x}" title="${esc(label)}" aria-label="${esc(label)}" ${v.allowed(x) ? '' : 'disabled'}>${icon(glyph)}</button>`).join('')}</div>`)).join('')}</div></div>`;
    }
    const shapes = L.shapes().map(([name, kinds], i) => group(`shape${i}`, name, kinds.length, `<div class="insert-shapes">${kinds.map(([k, label, glyph]) => `<button type="button" class="insert-shape" data-shape="${k}" title="${esc(label)}" aria-label="${esc(label)}">${i ? shapeIcon(k) : icon(glyph)}</button>`).join('')}</div>`));
    const g = TOOLS().map(([id, name, ids]) => group(id, name, ids.length, `<div class="insert-tools">${ids.map(tool).join('')}</div>`));
    return `<div class="insert-panel tool-panel"><div class="insert-scroll">${g[0]}${shapes.join('')}${g.slice(1).join('')}</div></div>`;
  }
  /** The document as a tree: { depth, kind, text, glyph, key, kids } and where each leads (pos, obj, line or page). */
  let tree = { key: '', nodes: [] }; let lit = -1; const twisted = new Map();
  const isOpen = (n) => twisted.get(n.key) ?? !n.obj; // (what stands inside a table is folded at first)
  function nodesOf(d) {
    if (d.kind === 'md') {
      const above = [];
      return d.view.ed.heads.map(([level, words,, line]) => { while (above.length && above.at(-1) >= level) above.pop(); above.push(level); return { depth: above.length - 1, kind: 'heading', text: words, line }; });
    }
    if (d.kind === 'pdf') {
      const marks = ask('pdf_outline', { pdf: d.engine }).value;
      if (marks.length) return marks.map((m) => ({ depth: m.depth, kind: 'heading', text: m.text, page: m.page, y: m.y }));
      // Without bookmarks: the pages, each with its largest line (titles).
      return d.view.sizes.map((_, page) => ({ depth: 0, kind: 'page', text: T(`${page + 1}쪽`, `Page ${page + 1}`), page }));
    }
    return d.view.call('structure');
  }
  function grow() {
    const d = app.doc; const key = `${d.id}.${getLanguage()}.${d.kind === 'hwp' ? d.view.version : ''}`;
    if (d.kind !== 'md' && tree.key === key) return tree.nodes;
    const nodes = nodesOf(d); const seen = new Map(); let sections = 0;
    nodes.forEach((n, i) => {
      const [name, glyph] = n.obj ? L.kindOf(n.kind) : n.kind === 'section' ? [T(`${sections += 1}구역`, `Section ${sections}`), 'sectionBreak'] : ['', { heading: `mdH${Math.min(n.depth + 1, 3)}`, page: 'pagesPanel' }[n.kind] ?? 'paragraphMark'];
      n.glyph = glyph; n.tip = [name, n.text].filter(Boolean).join(': ') || '—'; n.text ||= name || '—';
      n.kids = (nodes[i + 1]?.depth ?? 0) > n.depth;
      // Known by its words, so that writing elsewhere leaves it folded.
      const words = `${d.id}.${n.kind}.${n.text}`; const nth = seen.get(words) ?? 0; seen.set(words, nth + 1); n.key = `${words}.${nth}`;
    });
    tree = { key, nodes };
    return nodes;
  }
  function structure() {
    const nodes = grow();
    if (!nodes.length) return empty('outline', app.doc.kind === 'md' ? T('제목이 없습니다. # 으로 시작하는 줄이 여기에 나옵니다', 'No headings. Lines that begin with # are listed here') : T('아직 내용이 없습니다. 제목, 문단, 표, 그림이 여기에 나옵니다', 'Nothing here yet. Headings, paragraphs, tables and pictures are listed here'));
    const all = (what, label, glyph) => `<button type="button" class="icon-button" data-twist-all="${what}" title="${esc(label)}" aria-label="${esc(label)}">${icon(glyph)}</button>`;
    const some = nodes.some((n) => n.kids);
    let hidden = Infinity; let rows = '';
    nodes.forEach((n, i) => {
      if (n.depth > hidden) return;
      const open = isOpen(n); hidden = n.kids && !open ? n.depth : Infinity;
      const label = open ? T('접기', 'Fold') : T('펴기', 'Unfold');
      rows += `<div class="nav-node ${n.kind === 'heading' && !n.depth ? 'top' : ''} ${n.kind === 'text' || n.obj ? 'light' : ''}" style="--depth:${Math.min(n.depth, 8)}" data-at="${i}">${n.kids ? `<button type="button" class="nav-twist" data-twist="${i}" aria-expanded="${open}" title="${label}" aria-label="${esc(`${label}: ${n.text}`)}">${icon(open ? 'chevronDown' : 'chevronRight', 'icon tiny')}</button>` : some ? '<i class="nav-twist"></i>' : ''}<button type="button" class="nav-row" data-node="${i}" title="${esc(n.tip)}">${icon(n.glyph)}<span>${esc(n.text)}</span></button></div>`;
    });
    return `${some ? `<div class="nav-tools">${all('open', T('모두 펴기', 'Unfold all'), 'unfoldAll')}${all('shut', T('모두 접기', 'Fold all'), 'foldAll')}</div>` : ''}<div class="nav-outline">${rows}</div>`;
  }
  /** The pages of a PDF without bookmarks get their largest line when they come into sight: reading them all takes long. */
  function titles() {
    if (app.doc.kind !== 'pdf' || tree.nodes[0]?.kind !== 'page') return;
    const d = app.doc; const { nodes } = tree; watcher?.disconnect(); thumbs.key = '';
    watcher = new IntersectionObserver((list) => { for (const x of list) if (x.isIntersecting) {
      watcher.unobserve(x.target); const n = nodes[x.target.dataset.at];
      if (n.title === undefined) { let best = null; try { for (const r of d.view.rows(n.page)) if (r.text.trim() && (!best || r.size > best.size + 0.5)) best = r; } catch { /* the page cannot be read */ } n.title = best ? best.text.trim().slice(0, 80) : ''; }
      if (n.title) { const words = `${n.page + 1}. ${n.title}`; x.target.querySelector('.nav-row > span').textContent = words; x.target.querySelector('.nav-row').title = words; }
    } }, { root: el.left.querySelector('.panel-body') });
    for (const x of el.left.querySelectorAll('.nav-node')) watcher.observe(x);
  }
  function visit(n) {
    if (n.obj) app.run('select_objects', { objs: [n.obj] }, { quiet: true });
    else if (n.pos) go(n.pos);
    else if (n.line !== undefined) app.doc.view.ed.toLine(n.line);
    else if (Number.isInteger(n.page)) { const p = app.pager; p.showPage(n.page); if (n.y) p.el.scrollTop += n.y * 100 * p.k - 12; }
  }
  /** The line of the tree where the caret, or the page in sight, is. */
  function whereabouts() {
    const { nodes } = tree; const d = app.doc; let now = -1;
    if (d.kind === 'hwp') {
      const { head, objs } = app.view.state; const chosen = objs.length === 1 ? JSON.stringify(objs[0]) : '';
      if (chosen) now = nodes.findIndex((n) => JSON.stringify(n.obj) === chosen);
      if (now < 0) nodes.forEach((n, i) => { if (!n.obj && (n.pos[0] < head[0] || (n.pos[0] === head[0] && n.pos[1] <= head[1]))) now = i; });
    } else if (d.kind === 'pdf') { const v = d.view; const page = v.current ?? 0; const reach = v.el.scrollTop + 40; nodes.forEach((n, i) => { if (Number.isInteger(n.page) && (n.y ? v.at[n.page]?.y + n.y * 100 * v.k <= reach : n.page <= page)) now = i; }); }
    else { const e = d.view.ed; const line = e.box.value.slice(0, e.box.selectionStart).split('\n').length - 1; nodes.forEach((n, i) => { if (n.line <= line) now = i; }); }
    // Folded away: the nearest line above it that can be seen.
    for (let i = now, depth = nodes[now]?.depth; i >= 0; i -= 1) if (nodes[i].depth < depth) { depth = nodes[i].depth; if (!isOpen(nodes[i])) now = i; }
    return now;
  }
  function pages() {
    const p = app.pager; const s = p.sizes;
    return `<div class="nav-pages">${s.map(([w, h], i) => `<button type="button" class="nav-page" data-page="${i}" title="${T(`${i + 1}쪽`, `Page ${i + 1}`)}"><span class="nav-page-paper" style="aspect-ratio:${(w / h).toFixed(4)}"><canvas></canvas></span><span class="nav-page-number">${i + 1}</span></button>`).join('')}</div>`;
  }
  /** Small pictures of the pages, drawn when they come into sight. */
  function pictures() {
    const p = app.pager; const doc = app.doc;
    // Only what changed is drawn again: moving the caret costs nothing.
    const key = `${doc.id}.${p.version ?? 0}.${p.arrived ?? 0}`; const first = el.left.querySelector('.nav-page');
    if (thumbs.key === key && thumbs.first === first) return;
    thumbs.key = key; thumbs.first = first;
    watcher?.disconnect();
    watcher = new IntersectionObserver((list) => { for (const x of list) if (x.isIntersecting) { watcher.unobserve(x.target); small(doc, p, Number(x.target.dataset.page), x.target.querySelector('canvas')); } }, { root: el.left.querySelector('.panel-body'), rootMargin: '200px' });
    for (const x of el.left.querySelectorAll('.nav-page')) watcher.observe(x);
  }
  function small(doc, p, i, canvas) {
    const [w, h] = p.sizes[i] ?? [1, 1]; const wide = Math.round(150 * (devicePixelRatio || 1));
    canvas.width = wide; canvas.height = Math.round(wide * h / w);
    const c = canvas.getContext('2d', { alpha: false, willReadFrequently: true }); c.fillStyle = '#fff'; c.fillRect(0, 0, canvas.width, canvas.height);
    try {
      if (doc.kind === 'hwp') draw(c, ask('ops', { doc: doc.engine, page: i }).data ?? new Uint8Array(0), wide / w, p.pictures);
      else createImageBitmap(new Blob([ask('pdf_page', { pdf: doc.engine, page: i, scale: wide / (w / 100) }).data])).then((img) => c.drawImage(img, 0, 0, canvas.width, canvas.height)).catch(() => {});
    } catch { /* the page is gone meanwhile */ }
  }
  let things = [];
  function objects() {
    things = app.view.call('objects');
    if (!things.length) return empty('slObjects', T('표, 그림, 도형 같은 개체가 없습니다', 'There are no tables, pictures or shapes'));
    const chosen = new Set(app.view.state.objs.map((o) => JSON.stringify(o)));
    return `<div class="obj-list nav-objects">${things.map((o, i) => { const [name, glyph] = L.kindOf(o.kind); const words = (o.desc || o.text || '').trim(); return `<div class="obj-row ${chosen.has(JSON.stringify(o.obj)) ? 'active' : ''}" style="--depth:0"><button type="button" class="obj-name" data-obj="${i}" title="${esc(`${name} ${words}`)}">${icon(glyph)}<span>${esc(words || name)}</span><small>${mm(o.width)} × ${mm(o.height)}</small></button></div>`; }).join('')}</div>`;
  }
  let marked = [];
  function marks() {
    const books = app.view.call('bookmarks').map((b) => ({ name: b.name, pos: b.pos, glyph: 'bookmark' }));
    const fields = app.view.call('fields').map((f) => ({ name: f.name || f.guide || T('필드', 'Field'), more: f.text, pos: f.pos, glyph: f.kind === 'cell' ? 'cellOptions' : f.kind === 'merge' ? 'mergeField' : 'field' }));
    marked = [...books, ...fields];
    if (!marked.length) return empty('bookmark', T('책갈피와 누름틀, 이름 붙은 셀이 없습니다', 'There are no bookmarks or fields'));
    const list = (l, from) => `<div class="nav-results">${l.map((m, i) => `<button type="button" class="nav-result" data-mark="${from + i}" title="${esc(m.name)}">${icon(m.glyph)}<span>${esc(m.name)}</span>${m.more ? `<small>${esc(m.more.slice(0, 60))}</small>` : ''}</button>`).join('')}</div>`;
    return `${books.length ? section('bookmark', T('책갈피', 'Bookmarks'), list(books, 0)) : ''}${fields.length ? section('field', T('필드', 'Fields'), list(fields, books.length)) : ''}`;
  }
  /** Lights the heading and the page that are in sight. */
  function scrolled() {
    if (app.onStart || !el.left || !app.settings.leftOpen) return;
    const p = app.pager;
    if (showing === 'pages' && p) { const n = String(p.current ?? 0); for (const x of el.left.querySelectorAll('.nav-page')) { const on = x.dataset.page === n; if (on !== x.classList.contains('current')) { x.classList.toggle('current', on); if (on) x.scrollIntoView({ block: 'nearest' }); } } }
    if (showing === 'outline') { const now = whereabouts(); if (now !== lit) { lit = now; el.left.querySelector('.nav-node.current')?.classList.remove('current'); const x = el.left.querySelector(`.nav-node[data-at="${now}"]`); x?.classList.add('current'); x?.scrollIntoView({ block: 'nearest' }); } }
  }

  // ───────────────────────── finding
  const F = () => { app.finding ??= { text: '', with: '', case: false, word: false, regex: false }; return app.finding; };
  function find() {
    const f = F(); const can = app.doc.kind !== 'pdf';
    const opt = (id, label, glyph) => `<button type="button" class="icon-button ${f[id] ? 'active' : ''}" data-find-opt="${id}" aria-pressed="${f[id]}" title="${esc(label)}" aria-label="${esc(label)}">${icon(glyph)}</button>`;
    const act = (id, label, glyph) => `<button type="button" class="icon-button" data-find="${id}" title="${esc(label)}" aria-label="${esc(label)}">${icon(glyph)}</button>`;
    return `<div class="nav-find"><label class="nav-field">${icon('search')}<input type="search" id="find-text" value="${esc(f.text)}" placeholder="${T('찾을 말', 'Find')}" spellcheck="false"/></label>
      ${can ? `<label class="nav-field">${icon('replace')}<input type="text" id="find-with" value="${esc(f.with)}" placeholder="${T('바꿀 말', 'Replace with')}" spellcheck="false"/></label>` : ''}
      <div class="nav-find-tools">${can ? opt('case', T('대소문자 구별', 'Match case'), 'caseChange') + opt('word', T('온전한 낱말만', 'Whole words'), 'wordCount') + (app.doc.kind === 'hwp' ? opt('regex', T('정규식', 'Regular expression'), 'patternGallery') : '') : ''}<span class="grow"></span>${act('prev', T('이전', 'Previous'), 'chevronUp')}${act('next', T('다음', 'Next'), 'chevronDown')}${can ? act('one', T('바꾸기', 'Replace'), 'replace') + act('all', T('모두 바꾸기', 'Replace all'), 'proofApplyAll') : ''}</div>
      <p class="nav-count"></p><div class="nav-results"></div></div>`;
  }
  const query = () => { const f = F(); return { text: f.text, case: f.case, word: f.word, regex: f.regex }; };
  function search() {
    const f = F(); const d = app.doc;
    const key = JSON.stringify([d.id, d.kind === 'hwp' ? d.view.version : d.kind === 'md' ? d.view.ed.text : 0, query()]);
    if (found.key === key) return found;
    let list = [];
    try {
      if (!f.text) { if (d.kind === 'pdf') d.view.find(''); if (d.kind === 'md') d.view.ed.search(''); } else if (d.kind === 'hwp') list = d.view.call('find_all', query());
      else if (d.kind === 'pdf') list = d.view.find(f.text).map((x) => ({ ...x, text: '' }));
      else { const e = d.view.ed; list = e.search(f.text, { caseSensitive: f.case, wholeWord: f.word }).map(([a, b]) => ({ a, b, text: e.text.slice(Math.max(0, a - 12), b + 24).replace(/\n/g, ' ') })); }
      found = { list, at: -1, key, wrong: false };
    } catch { found = { list: [], at: -1, key, wrong: true }; }
    return found;
  }
  function results() {
    const host = el.left.querySelector('.nav-find'); if (!host) return;
    const { list, at, wrong } = search();
    host.querySelector('.nav-count').textContent = wrong ? T('정규식이 올바르지 않습니다', 'The expression is not valid') : F().text ? T(`${list.length}곳`, `${list.length} found`) + (at >= 0 ? ` · ${at + 1}` : '') : '';
    const words = (x, i) => { if (app.doc.kind === 'pdf') return T(`${x.page + 1}쪽`, `Page ${x.page + 1}`); const t = esc(x.text); const n = F().regex ? '' : esc(F().text); if (!n) return t; const k = t.toLowerCase().indexOf(n.toLowerCase()); return k < 0 ? t : `${t.slice(0, k)}<mark>${t.slice(k, k + n.length)}</mark>${t.slice(k + n.length)}`; };
    host.querySelector('.nav-results').innerHTML = list.slice(0, 300).map((x, i) => `<button type="button" class="nav-result ${i === at ? 'current' : ''}" data-found="${i}"><span>${words(x, i)}</span></button>`).join('');
  }
  function show(i) {
    const { list } = found; if (!list.length) return;
    found.at = (i + list.length) % list.length; const x = list[found.at]; const d = app.doc;
    if (d.kind === 'hwp') { const to = [...x.pos]; to[to.length - 1] = x.end; app.run('select', { from: x.pos, to }, { quiet: true }); } else if (d.kind === 'pdf') d.view.showFound(found.at); else d.view.ed.showFound(found.at);
    results();
    el.left.querySelector('.nav-result.current')?.scrollIntoView({ block: 'nearest' });
  }
  function findStep(dir) {
    const f = F();
    if (!f.text) { app.find(false); return; }
    search();
    if (!found.list.length) { app.notice(T(`"${f.text}"을(를) 찾지 못했습니다`, `"${f.text}" was not found`), 'warning'); return; }
    if (found.at < 0 && app.view) { const h = app.view.state.head; const after = (p) => { for (let i = 0; i < Math.max(p.length, h.length); i += 1) { const [a, b] = [JSON.stringify(p[i] ?? -1), JSON.stringify(h[i] ?? -1)]; if (a !== b) return (Array.isArray(p[i]) ? p[i][0] : p[i] ?? -1) >= (Array.isArray(h[i]) ? h[i][0] : h[i] ?? -1); } return true; }; const n = found.list.findIndex((x) => after(x.pos)); show(dir > 0 ? (n < 0 ? 0 : n) : (n < 0 ? found.list.length : n) - 1); return; }
    show(found.at + dir);
  }
  function replaceOne() {
    const f = F(); const d = app.doc; search();
    if (!found.list.length) return;
    if (found.at < 0) { findStep(1); return; }
    const at = found.at;
    if (d.kind === 'hwp') app.run('insert_text', { text: f.with }); else { d.view.ed.say(f.with); }
    search(); show(Math.min(at, found.list.length - 1));
  }
  function replaceAll() {
    const f = F(); const d = app.doc; search(); if (!f.text) return;
    let n = found.list.length;
    if (d.kind === 'hwp') { const r = app.run('replace', { ...query(), with: f.with, all: true }); if (r === null) return; n = r?.count ?? r?.replaced ?? (typeof r === 'number' ? r : n); } else n = d.view.ed.replaceAll(f.with);
    app.notice(T(`${n}곳을 바꿨습니다`, `${n} replaced`), 'success'); results();
  }
  function focusFind(replace) { left(); const x = el.left.querySelector(replace ? '#find-with' : '#find-text'); const t_ = el.left.querySelector('#find-text'); if (t_ && t_.value !== F().text) t_.value = F().text; x?.focus(); x?.select(); }

  // ───────────────────────── right
  function right() {
    const list = RIGHT(); let tab = tabOf(list, app.settings.rightTab); const open = app.settings.rightOpen && !app.focused;
    if (app.focused) return;
    el.right.dataset.next = `${app.doc.id}.${tab}`;
    if (!open) { put('right', sidePanel({ side: 'right', open, tabs: list, tab, glyph: 'panelRight' })); return; }
    if (tab === 'ai') {
      // The conversation is not drawn again with every key.
      if (el.right.dataset.showing !== el.right.dataset.next || !el.right.querySelector('.ai-panel')) { html.right = ''; put('right', sidePanel({ side: 'right', open, tabs: list, tab, glyph: 'panelRight', body: '<div class="ai-panel"></div>' })); app.assistant?.mount(el.right.querySelector('.ai-panel')); }
      return;
    }
    put('right', sidePanel({ side: 'right', open, tabs: list, tab, glyph: 'panelRight', body: { format, object, page, info: document_ }[tab]() }));
  }
  const cmds = (ids) => `<div class="insp-buttons compact">${ids.map((id) => { const c = app.commands[id]; const off = !usable(app, c); const on = !off && c.checked?.(); return `<button type="button" class="icon-button insp-cmd ${on ? 'active' : ''}" data-command="${id}" title="${esc(c.label)}" aria-label="${esc(c.label)}" aria-pressed="${Boolean(on)}" ${off ? 'disabled' : ''}>${icon(c.icon)}</button>`; }).join('')}</div>`;
  const wide = (ids) => `<div class="insp-buttons">${ids.map((id) => { const c = app.commands[id]; return `<button type="button" class="insp-cmd insp-button" data-command="${id}" title="${esc(c.label)}" ${usable(app, c) ? '' : 'disabled'}>${icon(c.icon)}<span>${esc(c.label.replace(/…$/, ''))}</span></button>`; }).join('')}</div>`;
  function format() {
    const f = app.view.state.format; const c = f.char; const p = f.para; const styles = app.styles();
    const mixed = f.char_mixed ?? []; const fonts = app.fonts(); const id = f.style?.id ?? f.style;
    return [
      section('styles', T('스타일', 'Style'), `<div class="insp-wide">${select('style.id', id, styles.map((s) => [s.id, s.label, s.kind === 'char' ? 'letterShape' : 'paraShape']))}</div>${wide(['newStyle', 'editStyle'].filter((x) => app.commands[x]))}`),
      section('letterShape', T('글자', 'Letters'), [
        row('font', T('글꼴', 'Font'), select('char.font', mixed.includes?.('font') ? '' : c.font, [...(mixed.includes?.('font') ? [['', '—']] : fonts.includes(c.font) ? [] : [[c.font, c.font]]), ...fonts.map((x) => [x, x])])),
        row('fontUp', T('크기 (pt)', 'Size (pt)'), num('char.size', c.size, 1, 4096, 1)),
        row('textColor', T('글자 색', 'Colour'), color('char.color', c.color, '#000000', false)), row('highlight', T('음영', 'Shade'), color('char.shade', c.shade, '#ffff00')),
        row('lettersWider', T('장평 (%)', 'Width (%)'), num('char.ratio', c.ratio?.[0] ?? c.ratio, 50, 200, 5)), row('letterSpacing', T('자간 (%)', 'Spacing (%)'), num('char.spacing', c.spacing?.[0] ?? c.spacing, -50, 50, 1)),
        cmds(['bold', 'italic', 'underline', 'strike', 'superscript', 'subscript', 'outlineText', 'emboss', 'engrave', 'clearFormat', 'copyLook', 'charShape']),
      ].join('')),
      section('paraShape', T('문단', 'Paragraph'), [
        seg('para.align', p.align, L.aligns().map(([v, name, glyph]) => [v, glyph, name])),
        row('indentMore', T('왼쪽 (pt)', 'Left (pt)'), num('para.left', p.left, -1000, 1000, 5)), row('indentLess', T('오른쪽 (pt)', 'Right (pt)'), num('para.right', p.right, -1000, 1000, 5)),
        row('hangingIndent', T('첫 줄 (pt)', 'First line (pt)'), num('para.indent', p.indent, -1000, 1000, 5)),
        row('lineSpacing', T('줄 간격', 'Line spacing'), num('para.line_spacing', p.line_spacing, 0, 1000, p.line_spacing_kind === 'percent' ? 10 : 1)), row('paraSpacing', T('간격 종류', 'Kind'), select('para.line_spacing_kind', p.line_spacing_kind, L.spacings())),
        row('spaceBefore', T('위 간격 (pt)', 'Before (pt)'), num('para.before', p.before, 0, 1000, 1)), row('spaceAfter', T('아래 간격 (pt)', 'After (pt)'), num('para.after', p.after, 0, 1000, 1)),
        cmds(['bullets', 'numbering', 'outlineOn', 'levelDown', 'levelUp', 'paraShape']),
      ].join('')),
    ].join('');
  }
  function object() {
    if (app.doc.kind === 'md') return markdownObject();
    const s = app.view.state; const o = s.object; const t_ = s.table;
    if (o && o.type !== 'table') {
      const [name, glyph] = L.kindOf(o.type); const size = o.type !== 'equation';
      return [
        section(glyph, name, [
          size ? row('sizeWidth', T('너비 (mm)', 'Width (mm)'), num('object.width', o.width, 0.5, 2000, 1)) + row('sizeHeight', T('높이 (mm)', 'Height (mm)'), num('object.height', o.height, 0.5, 2000, 1)) : row('fontUp', T('크기 (pt)', 'Size (pt)'), num('object.size', o.equation.size, 1, 200, 1)) + row('textColor', T('글자 색', 'Colour'), color('object.color', o.equation.color, '#000000', false)),
          o.angle !== undefined && size ? row('rotateRight', T('회전 (°)', 'Turn (°)'), num('object.angle', o.angle, 0, 359, 15)) : '',
          row('imageInline', T('글자처럼 취급', 'In the line'), toggle('object.inline', o.inline)),
          o.inline ? '' : row('imageWrap', T('배치', 'With text'), select('object.wrap', o.wrap, L.wraps())) + row('alignLeft', T('가로 (mm)', 'Across (mm)'), num('object.x', o.x, -2000, 2000, 1)) + row('alignTop', T('세로 (mm)', 'Down (mm)'), num('object.y', o.y, -2000, 2000, 1)),
        ].join('') + cmds(['editObject', 'caption', 'order_front', 'order_back', 'flipH', 'flipV'])),
        o.line ? section('lineStyle', T('선', 'Line'), row('linePattern', T('종류', 'Kind'), select('object.line.kind', o.line.kind, L.dashes())) + row('lineWeight', T('굵기 (mm)', 'Width (mm)'), num('object.line.width', o.line.width, 0, 50, 0.1)) + row('lineColor', T('색', 'Colour'), color('object.line.color', o.line.color, '#000000', false))) : '',
        o.fill && !o.picture ? section('fillColor', T('채우기', 'Fill'), row('fillColor', T('면 색', 'Colour'), color('object.fill.color', o.fill.color, '#ffffff')) + row('opacity', T('투명도 (0–255)', 'Clear (0–255)'), num('object.fill.alpha', o.fill.alpha ?? 0, 0, 255, 16))) : '',
        o.picture ? section('picture', T('그림', 'Picture'), row('brightness', T('밝기', 'Brightness'), num('object.picture.bright', o.picture.bright, -100, 100, 5)) + row('contrast', T('대비', 'Contrast'), num('object.picture.contrast', o.picture.contrast, -100, 100, 5)) + row('imageEffects', T('효과', 'Effect'), select('object.picture.effect', o.picture.effect, L.effects())) + row('altText', T('설명', 'Description'), text('object.desc', o.desc)) + cmds(['replacePicture', 'savePicture', 'realSize'])) : '',
        wide(['objectProps', 'delete']),
      ].join('');
    }
    if (t_) {
      const c = t_.cell ?? {};
      return [
        section('table', T('표', 'Table'), row('info', T('크기', 'Size'), `<b class="insp-value">${t_.rows} × ${t_.cols}</b>`) + row('pageBreak', T('쪽 경계', 'Page end'), select('table.split', t_.split, [['cell', T('나눔', 'Split')], ['row', T('셀 단위로 나눔', 'By rows')], ['none', T('나누지 않음', 'Keep together')]])) + row('heading', T('제목 줄 반복', 'Repeat header'), toggle('table.repeat_title', t_.repeat_title)) + cmds(['rowAbove', 'rowBelow', 'colLeft', 'colRight', 'rowDelete', 'colDelete', 'merge', 'split', 'sameHeight', 'sameWidth', 'tableStyle', 'tableDelete'])),
        section('cellOptions', T('셀', 'Cell'), row('sizeWidth', T('너비 (mm)', 'Width (mm)'), num('cell.width', c.width, 1, 1000, 1)) + row('sizeHeight', T('높이 (mm)', 'Height (mm)'), num('cell.height', c.height, 1, 1000, 1)) + row('fillColor', T('배경', 'Fill'), color('cell.fill', c.border?.fill?.color, '#ffffff')) + seg('cell.valign', c.valign, L.cellValigns().map(([v, name, glyph]) => [v, glyph ?? { top: 'valignTop', center: 'valignMiddle', bottom: 'valignBottom' }[v], name])) + row('textDirection', T('세로쓰기', 'Vertical'), toggle('cell.vertical', c.vertical)) + row('heading', T('제목 셀', 'Header cell'), toggle('cell.title', c.title)) + row('field', T('이름', 'Name'), text('cell.name', c.name))),
        section('tableFormula', T('계산', 'Sums'), cmds(['sumAuto', 'avgAuto', 'productAuto', 'formula', 'sortTable', 'fillSeries'])),
        wide(['tableProps', 'cellBorder']),
      ].join('');
    }
    return empty('objectProps', T('표나 그림, 도형을 선택하면 여기에서 바꿀 수 있습니다', 'Select a table, a picture or a shape to change it here'));
  }
  function markdownObject() {
    const v = app.doc.view; const e = v.ed;
    if (e.picked) { const { p } = e.picked; return section('picture', T('그림', 'Picture'), row('altText', T('설명', 'Description'), text('mdpic.alt', p.alt)) + row('comment', T('제목', 'Title'), text('mdpic.title', p.title)) + row('fitWidth', T('너비 (px, %)', 'Width (px, %)'), text('mdpic.width', p.width)) + `<div class="insp-buttons compact">${pictureTools().map(([id, name, glyph]) => `<button type="button" class="icon-button insp-cmd ${v.isOn(id) ? 'active' : ''}" data-md="${id}" title="${esc(name)}" aria-label="${esc(name)}">${icon(glyph)}</button>`).join('')}</div>`); }
    return empty('objectProps', T('미리보기에서 그림을 누르면 크기와 위치를 바꿀 수 있습니다', 'Press a picture in the preview to change it'));
  }
  function page() {
    const i = app.view.call('page_info');
    return [
      section('pageSetup', T('용지', 'Paper'), row('paperSize', T('종류', 'Size'), select('page.paper', i.paper ?? '', [...(i.paper ? [] : [['', T('사용자 정의', 'Custom')]]), ...L.papers()])) + row('sizeWidth', T('너비 (mm)', 'Width (mm)'), num('page.width', i.width, 20, 1500, 1)) + row('sizeHeight', T('높이 (mm)', 'Height (mm)'), num('page.height', i.height, 20, 1500, 1)) + row('orientation', T('가로 방향', 'Landscape'), toggle('page.landscape', i.landscape))),
      section('margins', T('여백 (mm)', 'Margins (mm)'), [['left', T('왼쪽', 'Left'), 'alignLeft'], ['right', T('오른쪽', 'Right'), 'alignRight'], ['top', T('위쪽', 'Top'), 'alignTop'], ['bottom', T('아래쪽', 'Bottom'), 'alignBottom'], ['header', T('머리말', 'Header'), 'header'], ['footer', T('꼬리말', 'Footer'), 'footer'], ['gutter', T('제본', 'Gutter'), 'bookFile']].map(([k, name, glyph]) => row(glyph, name, num(`page.${k}`, i[k], 0, 300, 1))).join('')),
      section('columns', T('단', 'Columns'), row('columns', T('단 수', 'Number'), num('page.columns.count', i.columns.count, 1, 10, 1)) + row('columnSettings', T('사이 (mm)', 'Gap (mm)'), num('page.columns.gap', i.columns.gap, 0, 100, 1))),
      section('header', T('머리말과 번호', 'Header and numbers'), cmds(['header', 'footer', 'pageNumber', 'newNumber', 'hideOnPage', 'pageBorder'])),
      wide(['pageSetup', 'sectionSetup'].filter((x) => app.commands[x])),
    ].join('');
  }
  function document_() {
    const d = app.doc; const path = d.path ?? ''; const fact = (glyph, name, value) => row(glyph, name, `<span class="insp-value" title="${esc(value)}">${esc(value)}</span>`);
    const file = section('file', T('파일', 'File'), fact('tag', T('이름', 'Name'), d.name) + fact('convertKind', T('형식', 'Format'), d.format.toUpperCase()) + (path ? fact('folderOpen', T('위치', 'Folder'), path) : '') + (d.kind === 'pdf' ? fact('pagesPanel', T('쪽', 'Pages'), String(d.view.sizes.length)) : ''));
    if (d.kind === 'hwp') {
      const { meta } = d.view.call('info');
      return file + section('docProps', T('문서 정보', 'Properties'), [['title', T('제목', 'Title'), 'heading'], ['subject', T('주제', 'Subject'), 'tag'], ['author', T('지은이', 'Author'), 'user'], ['keywords', T('키워드', 'Keywords'), 'key'], ['comments', T('설명', 'Comments'), 'comment']].map(([k, name, glyph]) => row(glyph, name, text(`meta.${k}`, meta[k]))).join('')) + section('convertKind', T('변환', 'Convert'), wide(['exportPdf', 'exportMd', 'exportDocx', 'exportHwpx', 'docInfo', 'password']));
    }
    if (d.kind === 'md') { const e = d.view.ed; return file + section('picture', T('그림 저장 방식', 'Pictures are kept'), row('mdPutFiles', T('방식', 'As'), select('md.put', e.put, [['link', T('파일 옆에 따로', 'Files beside the text')], ['text', T('글 안에 (Base64)', 'Within the text (Base64)')]])) + row('mdSync', T('함께 스크롤', 'Scroll together'), toggle('md.sync', markdownSettings().sync))) + section('convertKind', T('변환', 'Convert'), wide(['toHwp', 'exportHwp', 'exportPdf', 'exportHtml'])); }
    return file + section('convertKind', T('변환', 'Convert'), wide(['toHwp', 'toMarkdown', 'exportHwp', 'exportMd']));
  }

  // ───────────────────────── below
  let below = []; // what the rows of the list stand for
  function bottom() {
    if (app.focused) return;
    const list = BOTTOM(); const tab = tabOf(list, app.settings.bottomTab); const open = app.settings.bottomOpen;
    el.bottom.dataset.next = `${app.doc.id}.${tab}`;
    put('bottom', bottomPanel({ open, tabs: list, tab, body: open ? { history, comments, problems, stats, log }[tab]() : '' }));
    if (open && tab === 'log') { const b = el.bottom.querySelector('.panel-body'); b.scrollTop = b.scrollHeight; }
    if (open && tab === 'history') el.bottom.querySelector('.bottom-item.current')?.scrollIntoView({ block: 'nearest' });
  }
  const item = (i, glyph, n, words, { who = '', tag = '', cls = '', acts = '' } = {}) => `<div class="bottom-item ${cls}"><button type="button" class="bottom-go" data-row="${i}">${icon(glyph)}<span class="bottom-num">${n}</span><span class="bottom-text">${esc(words)}</span>${tag ? `<span class="bottom-tag">${esc(tag)}</span>` : ''}${who ? `<span class="bottom-who">${esc(who)}</span>` : ''}</button>${acts}</div>`;
  const small_ = (act, i, label, glyph) => `<button type="button" class="icon-button" data-act="${act}" data-n="${i}" title="${esc(label)}" aria-label="${esc(label)}">${icon(glyph)}</button>`;
  function history() {
    const h = app.view.call('history'); const all = [...h.undo, ...[...h.redo].reverse()];
    below = all.map((_, i) => ({ go: i + 1 - h.undo.length }));
    const first = item(-1, 'fileNew', 0, T('처음 상태', 'As it was'), { cls: h.undo.length ? '' : 'current' });
    const name = (x) => L.stepName(typeof x === 'string' ? x : x.name ?? x.label);
    return `<div class="bottom-list">${first}${all.map((x, i) => item(i, i < h.undo.length ? 'edit' : 'redo', i + 1, name(x), { cls: i === h.undo.length - 1 ? 'current' : i >= h.undo.length ? 'undone' : '' })).join('')}</div>`;
  }
  function comments() {
    const memos = app.view.call('memos').map((m) => ({ ...m, memo: true })); const changes = app.view.call('changes');
    below = [...memos, ...changes];
    if (!below.length) return bottomEmpty(T('메모와 변경 내용이 없습니다', 'There are no memos or changes'));
    return `<div class="bottom-list">${below.map((x, i) => (x.memo ? item(i, 'comment', i + 1, x.text, { tag: x.words, who: `${x.author ?? ''} ${when(x.date)}`.trim(), acts: small_('memoEdit', i, T('고치기', 'Edit'), 'edit') + small_('memoDrop', i, T('지우기', 'Delete'), 'trash') })
      : item(i, x.kind === 'insert' ? 'plus' : 'minus', i + 1, x.text, { tag: x.kind === 'insert' ? T('넣음', 'Inserted') : T('지움', 'Deleted'), who: `${x.author ?? ''} ${when(x.date)}`.trim(), cls: x.kind, acts: small_('accept', i, T('적용', 'Accept'), 'acceptChange') + small_('reject', i, T('되돌리기', 'Reject'), 'rejectChange') }))).join('')}</div>`;
  }
  let checked = { key: '', list: [] };
  function problems() {
    const v = app.view; const key = `${v.id}.${v.version}.${getLanguage()}`;
    if (checked.key !== key) checked = { key, list: check(v) };
    below = checked.list;
    if (!below.length) return bottomEmpty(T('문제를 찾지 못했습니다', 'No problems found'));
    return `<div class="bottom-list">${below.map((x, i) => item(i, x.glyph, i + 1, x.text, { tag: x.name })).join('')}</div>`;
  }
  /** Things a careful reader would mark. */
  function check(v) {
    const out = [];
    for (const f of v.call('font_wishes')) out.push({ glyph: 'font', name: T('없는 글꼴', 'Missing font'), text: f });
    let last = 0;
    for (const h of v.call('outline')) { if (!h.text.trim()) out.push({ glyph: 'heading', name: T('빈 제목', 'Empty heading'), text: `${h.level}`, pos: h.pos }); else if (last && h.level > last + 1) out.push({ glyph: 'outline', name: T('건너뛴 개요 수준', 'Outline level skipped'), text: `${last} → ${h.level}: ${h.text}`, pos: h.pos }); last = h.level; }
    for (const o of v.call('objects')) if (o.kind === 'picture' && !o.desc?.trim()) out.push({ glyph: 'altText', name: T('그림 설명 없음', 'Picture without a description'), text: `${mm(o.width)} × ${mm(o.height)} mm`, obj: o.obj });
    for (const f of v.call('fields')) if (f.kind === 'press_here' && !f.text) out.push({ glyph: 'field', name: T('빈 누름틀', 'Empty field'), text: f.name || f.guide || '', pos: f.pos });
    for (const [re, name, glyph] of [['\\S {2,}\\S', T('겹친 빈칸', 'Double spaces'), 'paragraphMark'], ['[,.]{2}(?![.])[^.]|[,?!][,]', T('겹친 문장 부호', 'Doubled marks'), 'textTool']]) try { for (const x of v.call('find_all', { text: re, regex: true }).slice(0, 40)) out.push({ glyph, name, text: x.text, pos: x.pos, end: x.end }); } catch { /* an expression this engine does not know */ }
    return out;
  }
  function stats() {
    const d = app.doc; const cell = (glyph, name, value) => `<span class="bottom-stat">${icon(glyph)}<span class="bottom-stat-name">${esc(name)}</span><b>${typeof value === 'number' ? value.toLocaleString() : esc(value)}</b></span>`;
    let list;
    if (d.kind === 'hwp') {
      const s = d.view.call('stats');
      list = [['pagesPanel', T('쪽', 'Pages'), s.pages], ['sectionBreak', T('구역', 'Sections'), s.sections], ['paragraphMark', T('문단', 'Paragraphs'), s.paragraphs], ['wordCount', T('낱말', 'Words'), s.words], ['textTool', T('글자', 'Letters'), s.chars], ['minus', T('글자 (공백 제외)', 'Without spaces'), s.chars_no_space], ['font', T('한글', 'Hangul'), s.hangul], ['hanja', T('한자', 'Hanja'), s.hanja], ['latinLetters', T('영문', 'Latin'), s.latin], ['listNumber', T('숫자', 'Digits'), s.digits], ['table', T('표', 'Tables'), s.tables], ['shapes', T('그림과 도형', 'Objects'), s.objects], ['equation', T('수식', 'Equations'), s.equations], ['footnote', T('주석', 'Notes'), s.notes], ['docStats', T('원고지 (200자)', 'Sheets of 200'), s.manuscript], ...(s.selection ? [['selectAll', T('선택한 글자', 'Letters selected'), s.selection.chars]] : [])];
    } else if (d.kind === 'md') { const c = d.view.ed.count ?? {}; list = [['lineNumbers', T('줄', 'Lines'), c.lines ?? 0], ['wordCount', T('낱말', 'Words'), c.words ?? 0], ['textTool', T('글자', 'Letters'), c.characters ?? 0], ['minus', T('글자 (공백 제외)', 'Without spaces'), c.letters ?? 0], ['link', T('링크', 'Links'), c.links ?? 0], ['picture', T('그림', 'Pictures'), c.pictures ?? 0], ['table', T('표', 'Tables'), c.tables ?? 0], ['listCheck', T('할 일', 'Tasks'), `${c.done ?? 0} / ${c.tasks ?? 0}`]]; } else { d.saidText ??= d.view.text(); const s = d.saidText; list = [['pagesPanel', T('쪽', 'Pages'), d.view.sizes.length], ['wordCount', T('낱말', 'Words'), s.split(/\s+/).filter(Boolean).length], ['textTool', T('글자', 'Letters'), [...s.replace(/\n/g, '')].length]]; }
    return `<div class="bottom-stats">${list.map((x) => cell(...x)).join('')}</div>`;
  }
  function log() {
    below = [];
    if (!app.log.length) return bottomEmpty(T('실행한 명령이 여기에 기록됩니다', 'Commands you run are listed here'));
    return `<div class="bottom-list bottom-log">${app.log.map((x) => `<div class="bottom-item ${x.what === 'error' ? 'error' : ''}">${icon(x.what === 'error' ? 'error' : 'check')}<span class="bottom-num">${new Date(x.time).toLocaleTimeString(getLanguage(), { hour12: false })}</span><span class="bottom-text">${esc(['open', 'save', 'error'].includes(x.what) ? `${{ open: T('열기', 'Open'), save: T('저장', 'Save'), error: T('오류', 'Error') }[x.what]}: ${x.detail}` : L.stepName(x.what))}</span>${x.n > 1 ? `<span class="bottom-tag">× ${x.n}</span>` : ''}</div>`).join('')}</div>`;
  }
  function logged() { if (el.bottom && !app.onStart && app.doc && app.settings.bottomOpen && app.settings.bottomTab === 'log') bottom(); }

  // ───────────────────────── what is pressed and changed
  function click(side, event) {
    const at = (q) => event.target.closest(q); let x;
    if ((x = at('[data-panel-tab]')) || (x = at('[data-panel-open]'))) { const [s, tab] = (x.dataset.panelTab ?? x.dataset.panelOpen).split(':'); app.panel(s, tab); return; }
    if ((x = at('[data-panel-fold]'))) { app.set({ [`${x.dataset.panelFold}Open`]: x.dataset.panelFold === 'bottom' ? !app.settings.bottomOpen : false }); return; }
    if ((x = at('[data-group]'))) { const id = x.dataset.group; if (folded.has(id)) folded.delete(id); else folded.add(id); localStorage.setItem('myhanguldocs.groups', JSON.stringify([...folded])); left(); return; }
    if ((x = at('[data-shape]'))) { app.place(x.dataset.shape); return; }
    if ((x = at('[data-line]'))) { app.doc.view.ed.toLine(Number(x.dataset.line)); return; }
    if ((x = at('[data-twist]'))) { const n = tree.nodes[x.dataset.twist]; twisted.set(n.key, !isOpen(n)); left(); el.left.querySelector(`[data-twist="${x.dataset.twist}"]`)?.focus(); return; }
    if ((x = at('[data-twist-all]'))) { for (const n of tree.nodes) if (n.kids) twisted.set(n.key, x.dataset.twistAll === 'open'); left(); return; }
    if ((x = at('[data-node]'))) { visit(tree.nodes[x.dataset.node]); return; }
    if ((x = at('[data-page]'))) { app.pager.showPage(Number(x.dataset.page)); if (app.view) app.run('goto', { page: Number(x.dataset.page) + 1 }, { quiet: true, reveal: false }); return; }
    if ((x = at('[data-obj]'))) { app.run('select_objects', { objs: [things[x.dataset.obj].obj] }, { quiet: true }); return; }
    if ((x = at('[data-mark]'))) { go(marked[x.dataset.mark].pos); return; }
    if ((x = at('[data-found]'))) { show(Number(x.dataset.found)); return; }
    if ((x = at('[data-find-opt]'))) { const f = F(); f[x.dataset.findOpt] = !f[x.dataset.findOpt]; x.classList.toggle('active', f[x.dataset.findOpt]); x.setAttribute('aria-pressed', String(f[x.dataset.findOpt])); results(); return; }
    if ((x = at('[data-find]'))) { ({ next: () => findStep(1), prev: () => findStep(-1), one: replaceOne, all: replaceAll })[x.dataset.find](); return; }
    if ((x = at('[data-seg]'))) { apply(x.dataset.seg, x.dataset.value); return; }
    if ((x = at('[data-act]'))) {
      const act = x.dataset.act;
      if (act.startsWith('clear:')) { apply(act.slice(6), null); return; }
      const b = below[x.dataset.n];
      if (act === 'memoEdit') app.dialogs.memo(b.id, b.text); else if (act === 'memoDrop') app.run('set_memo', { id: b.id }); else { app.run('select', { from: b.from, to: b.to }, { quiet: true }); app.run('settle', { accept: act === 'accept' }); }
      return;
    }
    if ((x = at('[data-row]'))) {
      const n = Number(x.dataset.row);
      if (app.settings.bottomTab === 'history') { const h = app.view.call('history'); const to = n < 0 ? -h.undo.length : below[n].go; if (to) app.run('history', { go: to }); return; }
      const b = below[n];
      if (b.obj) app.run('select_objects', { objs: [b.obj] }, { quiet: true }); else if (b.from) app.run('select', { from: b.from, to: b.to }, { quiet: true }); else if (b.pos && b.end !== undefined) app.run('select', { from: b.pos, to: [...b.pos.slice(0, -1), b.end] }, { quiet: true }); else if (b.pos) go(b.pos); else if (b.glyph === 'font') app.notice(T('비슷한 글꼴로 바꿔 보여 줍니다', 'Shown with a similar font'));
    }
  }
  function go(pos) { if (!pos) return; app.run('caret', { pos }, { quiet: true }); app.view.focus(); }
  function changed(side, event) {
    const x = event.target; const key = x.dataset.f;
    if (!key) return;
    x.dataset.done = '1';
    apply(key, x.type === 'checkbox' ? x.checked : x.type === 'number' ? (x.value === '' ? null : Number(x.value)) : x.value);
  }
  function typed(event) { if (event.target.id === 'find-text') { F().text = event.target.value; clearTimeout(typed.late); typed.late = setTimeout(results, 120); } if (event.target.id === 'find-with') F().with = event.target.value; }
  function keys(event) {
    if (event.isComposing) return;
    if (event.key === 'Enter' && event.target.id === 'find-text') { event.preventDefault(); findStep(event.shiftKey ? -1 : 1); el.left.querySelector('#find-text').focus(); }
    if (event.key === 'Enter' && event.target.id === 'find-with') { event.preventDefault(); replaceOne(); el.left.querySelector('#find-with')?.focus(); }
    if (event.key === 'Enter' && event.target.matches('input[data-f]')) event.target.blur();
    if (event.key === 'Escape' && event.target.matches('input, select, textarea')) { event.preventDefault(); event.stopPropagation(); event.target.dataset.done = '1'; app.doc.view.focus(); }
  }
  /** A field: 'char.size', 'object.line.width' … and its new value. */
  function apply(key, value) {
    const p = key.split('.'); const kind = p.shift();
    if (value === null && ['size', 'width', 'height', 'count'].includes(p[p.length - 1])) { render(); return; }
    if (kind === 'mdpic') { app.doc.view.ed.dress({ [p[0]]: value }); return; }
    if (kind === 'md') { if (p[0] === 'put') app.doc.view.setPut(value); else { setMarkdownSetting('sync', value); right(); } return; }
    if (kind === 'style') { app.run('apply_style', { id: Number(value) }, { reveal: false }); app.view.focus(); return; }
    const args = {}; let o = args;
    while (p.length > 1) o = o[p.shift()] = {};
    const last = p[0]; o[last] = value;
    if (kind === 'cell' && last === 'fill') args.fill = value ? { color: value } : null;
    if (kind === 'object' && key === 'object.picture.effect') args.picture.effect = Number(value);
    if (kind === 'object' && key === 'object.fill.color') args.fill.color = value;
    if (kind === 'para' && last === 'line_spacing_kind') args.line_spacing = app.view.state.format.para.line_spacing;
    if (kind === 'page' && (last === 'paper' && !value)) return;
    const method = { char: 'set_char', para: 'set_para', cell: 'set_cells', table: 'set_table', object: 'set_object', page: 'page_setup', meta: 'set_meta' }[kind];
    app.run(method, args, { reveal: false });
  }
  return { mount, render, changed: changed_, scrolled, logged, findStep, focusFind, tools: TOOLS };
}
