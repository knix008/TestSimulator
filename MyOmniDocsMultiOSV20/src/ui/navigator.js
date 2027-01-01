// The left panel: the document's outline (its headings), its pages, find and replace, and the Insert tab.
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { OUTLINE, outlineLevel } from '../editor/numbers.js';
import { masterPanel, masterPanelClick } from './masterpanel.js';
import { showPageThumbs } from './pagethumbs.js';
import { insertPanelHtml, insertPanelClick, insertPanelInput } from './insertpanel.js';
import { isHeading, moveSection, sectionOf } from '../editor/sections.js';
import { structureBody } from '../office/structure.js';

const TABS = [['outline', 'outline'], ['master', 'masterDoc'], ['pages', 'pagesPanel'], ['objects', 'slObjects'], ['find', 'search'], ['insert', 'iconInsert']];

// ───────────────────────── the objects of the document (the selection pane)

/** The pictures, shapes and equations of the body in order (not the parts of a group). */
export function documentObjects(v) {
  return [...(v?.body.querySelectorAll('img, .shape, .math') ?? [])].filter((el) => !el.parentElement?.closest('.shape, .math'));
}
function objectName(el, i) {
  if (el.matches('img')) return el.alt?.trim() || t('nav.objPicture', { n: i + 1 });
  if (el.matches('.math')) return t('nav.objEquation', { n: i + 1 });
  return el.dataset.name?.trim() || el.querySelector('.shape-text, .tb-text')?.textContent.trim().slice(0, 40) || t('nav.objShape', { n: i + 1 });
}
function objects(app) {
  const v = app.view();
  const list = documentObjects(v);
  if (!list.length) return `<div class="panel-empty">${icon('info')}<span>${escapeHtml(t('nav.noObjects'))}</span></div>`;
  const kinds = { img: 0, shape: 0, math: 0 };
  return `<div class="obj-list nav-objects" data-objects>${list.map((el, i) => {
    const kind = el.matches('img') ? 'img' : el.matches('.math') ? 'math' : 'shape';
    const name = objectName(el, kinds[kind]++);
    const hidden = el.hasAttribute('data-hidden');
    const eye = escapeHtml(t(hidden ? 'nav.showObject' : 'nav.hideObject'));
    return `<div class="obj-row ${v.object === el ? 'active' : ''} ${hidden ? 'off' : ''}" data-nav-obj="${i}" style="--depth:0"><button type="button" class="icon-button" data-nav-obj-eye title="${eye}" aria-label="${eye}" aria-pressed="${!hidden}">${icon(hidden ? 'slHide' : 'eye')}</button><button type="button" class="obj-name" data-nav-obj-pick title="${escapeHtml(t('nav.objectTip'))}">${icon({ img: 'picture', math: 'equation', shape: 'shapes' }[kind])}<span>${escapeHtml(name)}</span></button></div>`;
  }).join('')}</div>`;
}
/** A click in the objects tab: the eye hides or shows the object, the name selects it. */
function objectsClick(app, target) {
  const row = target.closest('[data-nav-obj]');
  if (!row) return false;
  const v = app.view();
  const el = documentObjects(v)[Number(row.dataset.navObj)];
  if (!el) return true;
  if (target.closest('[data-nav-obj-eye]')) {
    app.edit('objectHide', () => { if (el.hasAttribute('data-hidden')) el.removeAttribute('data-hidden'); else el.setAttribute('data-hidden', ''); return true; });
    app.renderLeftPanel();
    return true;
  }
  if (el.hasAttribute('data-hidden')) return true;
  v.reveal(el);
  v.selectObject(el);
  app.renderLeftPanel();
  return true;
}

function head(app, tab) {
  // A short name for the panel and the icon of the tab shown (as in the other editors).
  const [id, glyph] = TABS.find(([x]) => x === tab) ?? TABS[0];
  return `<div class="panel-title side-title" title="${escapeHtml(t(`nav.${id}`))}">${icon(glyph)}<span class="panel-name">${escapeHtml(t('panel.leftName'))}</span>
    <span class="panel-tabs" role="tablist">${TABS.map(([id, glyph]) => `<button class="panel-tab ${tab === id ? 'active' : ''}" data-nav-tab="${id}" role="tab" aria-selected="${tab === id}" title="${escapeHtml(t(`nav.${id}`))}" aria-label="${escapeHtml(t(`nav.${id}`))}">${icon(glyph)}</button>`).join('')}</span>
    <button class="icon-button panel-fold" data-nav-fold title="${escapeHtml(t('tip.foldPanel'))}" aria-label="${escapeHtml(t('tip.foldPanel'))}">${icon('navigator')}</button></div>`;
}

function outline(app) {
  const v = app.view();
  const headings = [...v.body.querySelectorAll(`${OUTLINE}, p.title`)].filter((h) => !h.closest('.toc') && h.textContent.trim());
  const range = app.lastRange();
  let current = -1;
  if (range) headings.forEach((h, i) => { if (h.compareDocumentPosition(range.startContainer) & Node.DOCUMENT_POSITION_FOLLOWING || h.contains(range.startContainer)) current = i; });
  const list = headings.length && `<ol class="nav-outline">${headings.map((h, i) => {
    const level = h.classList.contains('title') ? 0 : outlineLevel(h);
    // A heading of the text itself can be dragged: its part of the document goes with it.
    const drag = isHeading(h, v.body) ? ' draggable="true"' : '';
    return `<li><button class="nav-row level-${level} ${i === current ? 'current' : ''}" data-nav-heading="${i}"${drag} style="padding-left:${8 + Math.max(0, level - 1) * 14}px" title="${escapeHtml(h.textContent.trim())}">${icon(level <= 1 ? 'heading' : 'caretRight', 'icon tiny')}<span>${escapeHtml(h.textContent.trim())}</span></button></li>`;
  }).join('')}</ol>`;
  return structureBody([
    { id: 'word.heads', name: t('panel.structure.headings'), count: headings.length, body: list, rows: [] },
    ...parts(v).map(({ id, glyph, rows }) => ({ id: `word.${id}`, name: t(`panel.structure.${id}`), rows: rows.map((r) => ({ text: r.text, icon: glyph, meta: r.page, data: { 'nav-part': `${id}:${r.n}` }, current: v.object === r.el })) })),
  ], { none: t('nav.noHeadings') });
}

const short = (el) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
/** What the text holds besides its headings, in order; a text without headings shows its paragraphs. */
function parts(v) {
  const own = (el) => !el.closest('.toc') && !el.parentElement.closest('table');
  const heads = v.body.querySelector(`:is(${OUTLINE}, p.title):not(.toc *)`);
  const lists = {
    paragraphs: heads ? [] : [...v.body.children].filter((el) => !el.matches('table, .toc, .shape') && short(el)),
    tables: [...v.body.querySelectorAll('table')].filter(own),
  };
  const kinds = { pictures: 'img', shapes: '.shape', equations: '.math' };
  const objects = documentObjects(v);
  for (const [id, sel] of Object.entries(kinds)) lists[id] = objects.filter((el) => el.matches(sel));
  const glyphs = { paragraphs: 'paragraphMark', tables: 'table', pictures: 'picture', shapes: 'slShapes', equations: 'equation' };
  const name = (id, el, n) => (id === 'paragraphs' ? short(el) : id === 'tables' ? short(el.querySelector('caption')) || short([...el.querySelectorAll('td, th')].find(short)) || t('panel.structure.table', { n: n + 1 }) : objectName(el, n));
  return Object.entries(lists).map(([id, els]) => ({ id, glyph: glyphs[id], els, rows: els.map((el, n) => ({ el, n, text: name(id, el, n), page: v.pageLabel(v.pageOf(el)) })) }));
}
function partClick(app, value) {
  const v = app.view();
  const [id, n] = value.split(':');
  const el = parts(v).find((p) => p.id === id)?.els[Number(n)];
  if (!el) return true;
  v.reveal(el);
  if (id !== 'paragraphs' && id !== 'tables') { if (!el.hasAttribute('data-hidden')) v.selectObject(el); app.renderLeftPanel(); return true; }
  const range = document.createRange();
  range.selectNodeContents(id === 'tables' ? el.querySelector('td, th') ?? el : el);
  range.collapse(true);
  v.body.focus({ preventScroll: true });
  getSelection().removeAllRanges();
  getSelection().addRange(range);
  app.rememberRange();
  return true;
}

const navHeadings = (v) => [...v.body.querySelectorAll(`${OUTLINE}, p.title`)].filter((h) => !h.closest('.toc') && h.textContent.trim());

/** Headings dragged in the outline: the dragged one's part goes before the row under the pointer, or after its part. */
function wireDrag(app, list) {
  if (!list) return;
  let from = null;
  const clear = () => list.querySelectorAll('.nav-drop-before, .nav-drop-after, .nav-dragging').forEach((el) => el.classList.remove('nav-drop-before', 'nav-drop-after', 'nav-dragging'));
  const target = (event) => {
    const row = event.target.closest('[data-nav-heading][draggable]');
    if (!row || row === from) return null;
    const r = row.getBoundingClientRect();
    return { row, after: event.clientY > r.top + r.height / 2 };
  };
  list.addEventListener('dragstart', (event) => {
    from = event.target.closest('[data-nav-heading][draggable]');
    if (!from) return;
    from.classList.add('nav-dragging');
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', from.textContent.trim());
  });
  list.addEventListener('dragover', (event) => {
    const at = from && target(event);
    clear();
    from?.classList.add('nav-dragging');
    if (!at) return;
    const headings = navHeadings(app.view());
    const moved = headings[Number(from.dataset.navHeading)];
    const onto = headings[Number(at.row.dataset.navHeading)];
    if (!moved || !onto || sectionOf(moved).includes(onto)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    at.row.classList.add(at.after ? 'nav-drop-after' : 'nav-drop-before');
  });
  list.addEventListener('dragleave', (event) => { if (!list.contains(event.relatedTarget)) { clear(); from?.classList.add('nav-dragging'); } });
  list.addEventListener('dragend', () => { clear(); from = null; });
  list.addEventListener('drop', (event) => {
    const at = from && target(event);
    clear();
    if (!at) return;
    event.preventDefault();
    dropHeading(app, Number(from.dataset.navHeading), Number(at.row.dataset.navHeading), at.after);
    from = null;
  });
}

/** Moves the part of the outline's heading `from` before the heading `onto` (or after its part). Undoable. */
export function dropHeading(app, from, onto, after) {
  const v = app.view();
  const headings = navHeadings(v);
  const moved = headings[from];
  const there = headings[onto];
  if (!moved || !there || moved === there || !isHeading(moved, v.body) || !isHeading(there, v.body) || sectionOf(moved).includes(there)) return false;
  const before = after ? sectionOf(there).at(-1).nextElementSibling : there;
  return app.edit('moveSection', () => moveSection(moved, before));
}

function pages(app) {
  const v = app.view();
  const firstText = new Map();
  for (const el of v.body.children) {
    const page = v.pageOf(el);
    if (!firstText.has(page) && el.textContent.trim()) firstText.set(page, el.textContent.trim().slice(0, 80));
  }
  const current = v.currentPage();
  return `<div class="nav-pages">${Array.from({ length: v.pages }, (_, i) => { const p = v.pageSize(i); const ratio = p.height / p.width; return `<button class="nav-page ${i === current ? 'current' : ''}" data-nav-page="${i}" title="${escapeHtml(t('status.page', { n: v.pageLabel(i), total: v.pages }))}">
      <span class="nav-page-paper" style="aspect-ratio:${(1 / ratio).toFixed(4)}"><span class="nav-page-lines">${escapeHtml(firstText.get(i) ?? '')}</span></span>
      <span class="nav-page-number">${escapeHtml(v.pageLabel(i))}</span></button>`; }).join('')}</div>`;
}

function find(app) {
  const f = app.state.find;
  const toggle = (key, glyph, label) => `<button class="icon-button ${f[key] ? 'active' : ''}" data-find-toggle="${key}" aria-pressed="${f[key]}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${icon(glyph)}</button>`;
  const results = f.matches.slice(0, 300).map((range, i) => {
    const text = range.startContainer.textContent ?? '';
    const block = (range.startContainer.nodeType === 3 ? range.startContainer.parentElement : range.startContainer).closest('p, h1, h2, h3, h4, h5, h6, li, td, th') ?? range.startContainer.parentElement;
    const whole = block?.textContent ?? text;
    const at = Math.max(0, whole.indexOf(range.toString()));
    const before = whole.slice(Math.max(0, at - 24), at);
    const after = whole.slice(at + range.toString().length, at + range.toString().length + 40);
    return `<button class="nav-result ${i === f.index ? 'current' : ''}" data-find-result="${i}">${escapeHtml(before)}<mark>${escapeHtml(range.toString())}</mark>${escapeHtml(after)}</button>`;
  }).join('');
  return `<div class="nav-find">
    <label class="nav-field">${icon('search')}<input type="text" data-find="query" value="${escapeHtml(f.query)}" placeholder="${escapeHtml(t('find.placeholder'))}" aria-label="${escapeHtml(t('find.placeholder'))}" spellcheck="false"/></label>
    <div class="nav-find-tools">${toggle('caseSensitive', 'caseChange', t('find.case'))}${toggle('wholeWord', 'textTool', t('find.word'))}${toggle('regex', 'symbol', t('find.regex'))}${toggle('wildcards', 'findSpecial', t('find.wildcards'))}
      <span class="grow"></span><span class="nav-count">${f.query ? escapeHtml(t('find.count', { n: f.matches.length, i: f.index + 1 })) : ''}</span>
      <button class="icon-button" data-find-step="-1" title="${escapeHtml(t('cmd.findPrev'))} (Shift+F3)" aria-label="${escapeHtml(t('cmd.findPrev'))}">${icon('chevronUp')}</button>
      <button class="icon-button" data-find-step="1" title="${escapeHtml(t('cmd.findNext'))} (F3)" aria-label="${escapeHtml(t('cmd.findNext'))}">${icon('chevronDown')}</button></div>
    <label class="nav-field">${icon('replace')}<input type="text" data-find="replace" value="${escapeHtml(f.replace)}" placeholder="${escapeHtml(t('find.replacePlaceholder'))}" aria-label="${escapeHtml(t('find.replacePlaceholder'))}" spellcheck="false"/></label>
    <div class="nav-find-tools"><button class="small-button" data-find-action="replace" title="${escapeHtml(t('find.replaceOne'))}">${icon('replace')}<span>${escapeHtml(t('find.replaceOne'))}</span></button>
      <button class="small-button" data-find-action="replaceAll" title="${escapeHtml(t('find.replaceAll'))}">${icon('selectAll')}<span>${escapeHtml(t('find.replaceAll'))}</span></button></div>
    <div class="nav-results">${results || (f.query ? `<div class="panel-empty">${icon('info')}<span>${escapeHtml(t('find.none'))}</span></div>` : '')}</div>
  </div>`;
}

export function renderNavigator(app, host) {
  const s = app.settings();
  const tab = s.leftTab;
  if (!s.leftOpen) {
    // Folded: the same red panel button unfolds it, then a button per tab.
    host.innerHTML = `<div class="panel-rail-thin"><button class="icon-button panel-fold" data-nav-open="${tab}" title="${escapeHtml(t('tip.unfoldPanel'))}" aria-label="${escapeHtml(t('tip.unfoldPanel'))}">${icon('navigator')}</button><span class="rail-sep" aria-hidden="true"></span>${TABS.map(([id, glyph]) => `<button class="icon-button" data-nav-open="${id}" title="${escapeHtml(t(`nav.${id}`))}" aria-label="${escapeHtml(t(`nav.${id}`))}">${icon(glyph)}</button>`).join('')}</div>`;
    return;
  }
  const body = tab === 'insert' ? insertPanelHtml(app) : !app.onDoc() ? '' : tab === 'master' ? masterPanel(app) : tab === 'pages' ? pages(app) : tab === 'objects' ? objects(app) : tab === 'find' ? find(app) : outline(app);
  const scroll = host.dataset.navShown === tab ? host.querySelector('.panel-body')?.scrollTop ?? 0 : 0;
  host.dataset.navShown = tab;
  host.innerHTML = `${head(app, tab)}<div class="panel-body">${body}</div>`;
  if (tab === 'pages' && app.onDoc()) showPageThumbs(host, app.doc(), app.pagesOf);
  if (tab === 'outline' && app.onDoc()) wireDrag(app, host.querySelector('.nav-outline'));
  if (scroll) host.querySelector('.panel-body').scrollTop = scroll;
}

export function navigatorClick(app, event) {
  const target = event.target;
  const tab = target.closest('[data-nav-tab]');
  if (tab) { app.updateSettings({ leftTab: tab.dataset.navTab }, { quiet: true }); return true; }
  const open = target.closest('[data-nav-open]');
  if (open) { app.updateSettings({ leftOpen: true, leftTab: open.dataset.navOpen }, { quiet: true }); return true; }
  if (target.closest('[data-nav-fold]')) { app.updateSettings({ leftOpen: false }, { quiet: true }); return true; }
  if (target.closest('.insert-panel') && insertPanelClick(app, target)) return true;
  if (target.closest('.master-panel')) return masterPanelClick(app, target);
  if (target.closest('.nav-objects')) return objectsClick(app, target);
  const part = target.closest('[data-nav-part]');
  if (part) return partClick(app, part.dataset.navPart);
  const heading = target.closest('[data-nav-heading]');
  if (heading) {
    const v = app.view();
    const list = [...v.body.querySelectorAll(`${OUTLINE}, p.title`)].filter((h) => !h.closest('.toc') && h.textContent.trim());
    const el = list[Number(heading.dataset.navHeading)];
    if (el) {
      v.reveal(el);
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(true);
      v.body.focus({ preventScroll: true });
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      app.rememberRange();
    }
    return true;
  }
  const page = target.closest('[data-nav-page]');
  if (page) { app.view().scrollToPage(Number(page.dataset.navPage)); return true; }
  const toggle = target.closest('[data-find-toggle]');
  if (toggle) {
    const f = app.state.find;
    const key = toggle.dataset.findToggle;
    f[key] = !f[key];
    // Wildcards and regular expressions are two ways of one thing: one at a time.
    if (f[key] && key === 'wildcards') f.regex = false;
    if (f[key] && key === 'regex') f.wildcards = false;
    app.runFind(false);
    return true;
  }
  const step = target.closest('[data-find-step]');
  if (step) { app.findStep(Number(step.dataset.findStep)); return true; }
  const action = target.closest('[data-find-action]');
  if (action) { if (action.dataset.findAction === 'replace') app.replaceOne(); else app.replaceAll(); return true; }
  const result = target.closest('[data-find-result]');
  if (result) {
    const f = app.state.find;
    f.index = Number(result.dataset.findResult);
    app.findStep(0);
    return true;
  }
  return false;
}

let findTimer = 0;
export function navigatorInput(app, event) {
  const el = event.target;
  if (event.type === 'input' && insertPanelInput(app, el)) return;
  if (el.matches('[data-find="query"]')) {
    app.state.find.query = el.value;
    app.state.find.index = -1;
    clearTimeout(findTimer);
    findTimer = setTimeout(() => app.runFind(false), 200);
  } else if (el.matches('[data-find="replace"]')) app.state.find.replace = el.value;
}
