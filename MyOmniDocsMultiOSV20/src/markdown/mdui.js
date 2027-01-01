// The Markdown editor's commands, menus, bars and panels. Left: the tools and the headings. Right: what the
// caret or the pointer has (a picture, a cell, a paragraph) and the document. Below: the pictures, what was found.
import { MarkdownEditor, MODES, SIDES, SIDE_ICONS, markdownSettings, setMarkdownSetting } from './mdeditor.js';
import { DEEDS, write } from './table.js';
import * as pics from './pictures.js';
import { MARKDOWN_FORMATS, openMarkdown, printPlan, saving, slidesOf, writeMarkdown } from './mdfiles.js';
import { sidePanel, bottomPanel, bottomEmpty, section, row, num, text, select, toggle, seg, buttons, empty } from '../office/panel.js';
import { showTableGrid } from '../ui/tablegrid.js';
import { formDialog } from '../ui/dialog.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { nested, structureBody, structureTab } from '../office/structure.js';
import { dirOf, extOf, fromBase64, isPicture, toBase64 } from '../platform/native.js';
import { t, getLanguage } from '../i18n.js';

const LINES = ['para', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'task', 'quote'];
const WIDTHS = [25, 50, 75, 100];
const TABLE = ['rowAbove', 'rowBelow', 'colLeft', 'colRight', 'rowUp', 'rowDown', 'colBack', 'colOn', 'sideLeft', 'sideCenter', 'sideRight', 'tidy', 'sortUp', 'sortDown', 'rowDrop', 'colDrop'];
const GROUPS = [
  ['letters', ['bold', 'italic', 'strike', 'code', 'sup', 'sub']],
  ['lines', ['h1', 'h2', 'h3', 'para', 'ul', 'ol', 'task', 'quote', 'fence', 'hint', 'indent', 'outdent']],
  ['insert', ['picture', 'pictureUrl', 'link', 'table', 'rule', 'footnote', 'date', 'contents', 'equation', 'comment', 'details', '*insertFromFile']],
  ['table', [...TABLE, 'copyTable', 'dropTable']],
];
const cid = (id) => (id[0] === '*' ? id.slice(1) : `md.${id}`);
const given = (arg) => (arg && typeof arg === 'object' && !(arg instanceof Element) && arg.values ? arg.values : null);
const base = (name) => String(name).split(/[\\/]/).pop();

export function markdownKind(app) {
  const ed = () => app.activeEditor('markdown');
  const has = () => Boolean(ed());
  const pic = () => ed()?.picked ?? null;
  const cell = () => (ed() && !pic() ? ed().inTable() : null);
  const panelState = app.panelState('markdown', { left: 'outline', right: 'object', bottom: 'pictures' });
  const C = (id, glyph, run, extra = {}) => [`md.${id}`, { label: `markdown.cmd.${id}`, icon: glyph, run, enabled: has, ...extra }];
  const letters = (id, glyph, sign, end = sign, key = undefined) => C(id, glyph, () => ed().around(sign, end), { key, checked: () => has() && ed().within(sign, end) });
  const line = (id, glyph, key) => C(id, glyph, () => ed().lineAs(id), { key, checked: () => has() && id !== 'para' && ed().lineKind() === id });
  const deed = (id) => C(id, DEEDS[id].icon, () => ed().cell(id), { enabled: () => { const g = cell(); return Boolean(g) && DEEDS[id].can?.(g) !== false; }, ...(id.startsWith('side') ? { checked: () => cell()?.sides[cell().col] === id.slice(4).toLowerCase() } : {}) });
  const picture = (id, glyph, act, more = {}) => C(id, glyph, typeof act === 'string' ? () => ed().pictureDeed(act) : act, { enabled: () => Boolean(pic()), ...more });
  const mode = (id, glyph, key) => C(`view${id[0].toUpperCase()}${id.slice(1)}`, glyph, () => ed().setMode(id), { key, checked: () => markdownSettings().mode === id });
  const putAs = (put, glyph) => C(put === 'link' ? 'putLink' : 'putText', glyph, () => { const e = ed(); setMarkdownSetting('pictures', put); if (e.put !== put) { e.put = put; e.dirty = true; } e.asked = true; e.ctx.changed(e); app.renderPanels('right'); }, { checked: () => ed()?.put === put });

  const commands = Object.fromEntries([
    letters('bold', 'bold', '**', '**', 'Ctrl+B'), letters('italic', 'italic', '*', '*', 'Ctrl+I'), letters('strike', 'strike', '~~'), letters('code', 'mdCode', '`', '`', 'Ctrl+E'),
    letters('sup', 'superscript', '<sup>', '</sup>'), letters('sub', 'subscript', '<sub>', '</sub>'),
    line('h1', 'mdH1', 'Ctrl+1'), line('h2', 'mdH2', 'Ctrl+2'), line('h3', 'mdH3', 'Ctrl+3'), line('para', 'paragraphMark', 'Ctrl+0'),
    line('ul', 'listBullet', 'Ctrl+Shift+8'), line('ol', 'listNumber', 'Ctrl+Shift+7'), line('task', 'listCheck', 'Ctrl+Shift+9'), line('quote', 'mdQuote'),
    C('fence', 'mdFence', () => ed().wrap('fence')), C('hint', 'mdHint', () => ed().wrap('hint')),
    line('indent', 'indentMore', 'Ctrl+]'), line('outdent', 'indentLess', 'Ctrl+['),
    C('picture', 'picture', async () => { const e = ed(); const files = await app.choosePictures(); if (files.length) await e.takeFiles(files); }),
    C('pictureUrl', 'mdPictureWeb', async (arg) => {
      const e = ed();
      const v = given(arg) ?? await formDialog({ title: t('markdown.cmd.pictureUrl'), icon: 'mdPictureWeb', fields: [{ id: 'src', label: t('markdown.f.address'), icon: 'link', value: '', autofocus: true }, { id: 'alt', label: t('markdown.f.alt'), icon: 'altText', value: '' }] });
      if (v?.src?.trim()) { e.say(pics.words({ src: v.src.trim(), alt: v.alt ?? '' })); await e.preview(); }
    }),
    C('link', 'link', async (arg) => {
      const e = ed();
      const v = given(arg) ?? await formDialog({ title: t('markdown.cmd.link'), icon: 'link', fields: [{ id: 'words', label: t('markdown.f.words'), icon: 'textTool', value: e.selected.replace(/\s*\n\s*/g, ' '), autofocus: true }, { id: 'to', label: t('markdown.f.to'), icon: 'link', value: '' }] });
      if (v?.to?.trim()) e.link(v.words, v.to.trim());
    }, { key: 'Ctrl+K' }),
    C('table', 'table', (arg) => {
      const e = ed(); const v = given(arg);
      if (v) { e.newTable(v.cols, v.rows); return; }
      showTableGrid(arg instanceof Element ? arg : app.anchor('md.table'), (rows, cols) => e.newTable(cols, Math.max(1, rows - 1)));
    }),
    C('rule', 'hrule', () => ed().block('---')),
    C('footnote', 'footnote', () => ed().footnote()),
    C('date', 'calendar', () => ed().say(new Intl.DateTimeFormat(getLanguage() === 'en' ? 'en' : 'ko', { dateStyle: 'long' }).format(new Date()))),
    C('contents', 'toc', async () => { if (!(await ed().contents())) app.notify('info', t('markdown.noHeads')); }),
    C('equation', 'equation', (arg) => {
      const e = ed();
      const put = (tex) => { const { box } = e; const at = box.selectionStart; const from = box.value.lastIndexOf('\n', at - 1) + 1; const words = box.value.slice(from).split('\n')[0].trim(); if (words) e.say(`$${tex}$`); else e.block(`$$\n${tex}\n$$`); };
      const v = given(arg);
      return v ? put(v.tex) : app.openEquation({ insert: put });
    }),
    C('comment', 'comment', () => ed().wrap('comment')),
    C('details', 'mdFold', () => ed().wrap('details')),
    ...TABLE.map(deed),
    C('copyTable', 'mdCopyTable', async () => { const g = cell(); await app.writeClipboard(g.rows.map((r) => r.map((c) => c.replace(/<br\s*\/?>/gi, ' ').replace(/\\\|/g, '|')).join('\t')).join('\n'), (await ed().standing(write({ ...g, lead: '' }).text)).html); app.notify('success', t('markdown.copied')); }, { enabled: () => Boolean(cell()) }),
    C('dropTable', 'tableDelete', () => ed().dropTable(), { enabled: () => Boolean(cell()) }),
    ...SIDES.map((v) => picture(`pic${v ? v[0].toUpperCase() + v.slice(1) : 'Inline'}`, SIDE_ICONS[v], `side:${v}`, { checked: () => pic()?.p.side === v })),
    ...WIDTHS.map((n) => picture(`pic${n}`, `mdWidth${n}`, `width:${n}%`, { checked: () => pic()?.p.width === `${n}%` })),
    picture('picWhole', 'resetSize', 'whole'), picture('picUp', 'moveUp', 'up'), picture('picDown', 'moveDown', 'down'),
    picture('picAlt', 'altText', async (arg) => {
      const e = ed(); const { p } = pic();
      const v = given(arg) ?? await formDialog({ title: t('markdown.cmd.picAlt'), icon: 'altText', fields: [{ id: 'alt', label: t('markdown.f.alt'), icon: 'altText', value: p.alt, autofocus: true }, { id: 'title', label: t('markdown.f.title'), icon: 'comment', value: p.title }] });
      if (v && e.picked) await e.dress(v);
    }),
    picture('picReplace', 'imageReplace', async (arg) => {
      const e = ed(); const file = given(arg)?.file ?? await app.choosePicture();
      if (!file || !e.picked) return;
      const name = e.pictures.add(new Uint8Array(await file.arrayBuffer()), file.type || pics.TYPES[extOf(file.name)], file.name, e.text);
      await e.dress({ src: name });
    }),
    picture('picSave', 'mdPicSave', async () => { const url = ed().pickedUrl(); const { src } = pic().p; const name = pics.inText(src) ? `picture.${/^data:image\/(\w+)/.exec(src)?.[1].replace('jpeg', 'jpg') ?? 'png'}` : base(pics.plain(src)); const made = pics.ofData(url); await app.saveBytesAs(name, toBase64(made.bytes), [{ name: t('filter.pictures') }]); }, { enabled: () => Boolean(ed()?.pickedUrl()) }),
    picture('picDrop', 'trash', 'drop'),
    // The preview on or off; the preview alone, and pressed once more the text beside it again.
    C('preview', 'eye', () => ed().setMode(markdownSettings().mode === 'edit' ? 'both' : 'edit'), { key: 'Ctrl+Alt+P', checked: () => markdownSettings().mode !== 'edit' }),
    mode('edit', 'mdWrite'), mode('both', 'mdBoth'),
    C('viewShow', 'mdShow', () => ed().setMode(markdownSettings().mode === 'show' ? 'both' : 'show'), { checked: () => markdownSettings().mode === 'show' }),
    C('sync', 'mdSync', () => { setMarkdownSetting('sync', !markdownSettings().sync); app.refresh(); app.renderPanels('right'); }, { checked: () => markdownSettings().sync }),
    putAs('link', 'mdPutFiles'), putAs('text', 'mdPutText'),
    C('toWord', 'wordFile', async () => { const e = ed(); await app.openBytes(`${stem()}.odocx`, await writeMarkdown(e, 'odocx')); }),
    C('toSlides', 'slideFile', async () => app.addSlides(await slidesOf(ed(), stem()), stem())),
    C('copyHtml', 'mdCopyHtml', async () => { const e = ed(); const { html } = await e.standing(e.selected || e.text); await app.writeClipboard(html, html); app.notify('success', t('markdown.copied')); }),
  ]);
  const stem = () => app.activeName().replace(/\.[^.]+$/, '');
  const ids = Object.fromEntries(GROUPS.map(([g, list]) => [g, list.map(cid)]));
  const sides = SIDES.map((v) => `md.pic${v ? v[0].toUpperCase() + v.slice(1) : 'Inline'}`);
  const pictureIds = [...sides, 'sep', ...WIDTHS.map((n) => `md.pic${n}`), 'md.picWhole', 'sep', 'md.picUp', 'md.picDown', 'sep', 'md.picAlt', 'md.picReplace', 'md.picSave', 'md.picDrop'];
  const views = MODES.map((m) => `md.view${m[0].toUpperCase()}${m.slice(1)}`);

  // ───────────────────────── menus and bars

  const menus = (menuItems) => ({
    edit: menuItems(['undo', 'redo', 'sep', 'cut', 'copy', 'paste', 'pasteText', 'md.copyHtml', 'sep', 'selectAll', 'sep', 'find', 'replace', 'findNext', 'findPrev', 'sep', 'settings']),
    insert: menuItems(ids.insert.filter((x) => x !== 'insertFromFile')),
    tools: menuItems(['md.toLatex']),
    format: [...menuItems([...ids.letters, 'sep']), { label: t('markdown.group.lines'), icon: 'mdH1', items: menuItems(ids.lines) }],
    table: menuItems([...ids.table.slice(0, 8), 'sep', ...ids.table.slice(8, 14), 'sep', ...ids.table.slice(14)]),
    picture: menuItems(pictureIds),
    view: [
      ...menuItems(['md.preview', 'sep', ...views, 'sep', 'md.sync', 'sep']),
      { label: t('submenu.zoom'), icon: 'zoomIn', items: menuItems(['zoomIn', 'zoomOut', 'zoom100']) },
      ...menuItems(['sep', 'leftPanel', 'rightPanel', 'bottomPanel', 'statusBar', 'sep']),
      { label: `${t('cmd.themeMenu')}…`, icon: 'palette', run: () => app.run('themeMenu') },
      ...menuItems(['language', 'sep', 'home']),
    ],
  });
  const toolbar = [['new', 'open', 'save', 'print'], ['undo', 'redo'], ['cut', 'copy', 'paste'], ['md.picture', 'md.table', 'md.link', 'find'], ['md.preview', 'md.viewShow'], ['zoom']];
  function renderFormatbar(host, h) {
    const sep = '<span class="tool-sep" aria-hidden="true"></span>';
    host.innerHTML = `<div class="toolbar-inner"><div class="toolbar-left">
      <div class="tool-group format-fields"><select id="md-line" class="fb-style" data-icon="styles" title="${escapeHtml(t('markdown.lineKind'))}" aria-label="${escapeHtml(t('markdown.lineKind'))}">${LINES.map((k) => `<option value="${k}">${escapeHtml(t(`markdown.line.${k}`))}</option>`).join('')}</select></div>
      ${sep}${h.group(ids.letters)}${sep}${h.group(['md.ul', 'md.ol', 'md.task', 'md.quote', 'md.fence', 'md.hint'])}${sep}${h.group(['md.indent', 'md.outdent'])}${sep}${h.group(['md.rule', 'md.footnote', 'md.equation', 'md.contents'])}
    </div></div>`;
  }
  function formatbarState(host) {
    const e = ed();
    const el = host.querySelector('#md-line');
    if (!e || !el) return;
    const kind = e.lineKind();
    app.setSelect(el, LINES.includes(kind) ? kind : 'para');
    // The tools of the left panel follow the caret without being drawn again.
    for (const b of document.querySelectorAll('#left-panel .md-tools [data-act^="mdRun:"]')) { const c = app.command(b.dataset.act.slice(6)); b.disabled = Boolean(c.enabled && !c.enabled()); b.classList.toggle('on', !b.disabled && Boolean(c.checked?.())); }
  }
  function formatbarChange(el) {
    const e = ed();
    if (!e || el.id !== 'md-line') return false;
    const now = e.lineKind();
    if (el.value !== now) { if (el.value === 'para' || !/^h[1-6]$/.test(el.value)) e.lineAs('para'); if (el.value !== 'para') e.lineAs(el.value); }
    e.focus();
    return true;
  }

  /** Right click: what suits the thing under the pointer. */
  async function contextMenu(e, event) {
    event.preventDefault(); event.stopPropagation();
    const at = { left: event.clientX, top: event.clientY };
    const inShow = e.show.contains(event.target);
    if (inShow && !event.target.closest('.md-frame')) {
      const img = event.target.closest('img[data-at]'); const td = event.target.closest('th, td');
      if (e.shown !== e.text) await e.preview();
      if (img?.isConnected) e.hold(img);
      else {
        e.free();
        const g = td?.isConnected && e.tableOf(td);
        if (g) { const w = e.box.value.slice(g.from, g.to).split('\n')[g.row ? g.row + 1 : 0]; const from = e.startOf(g.line + (g.row ? g.row + 1 : 0)); let n = -1; let i = 0; for (; i < w.length; i += 1) { if (w[i] === '|' && w[i - 1] !== '\\') n += 1; if (n === g.col + (w.trimStart()[0] === '|' ? 0 : -1)) break; } const c = Math.min(from + w.length, from + i + 2); e.box.setSelectionRange(c, c); e.caret(); } else {
          const block = event.target.closest('.block');
          if (block && getSelection().isCollapsed) { const n = e.startOf(Number(block.dataset.line)); e.box.setSelectionRange(n, n); }
        }
      }
    }
    let list;
    const picked = e.sel[0] !== e.sel[1] || (inShow && !getSelection().isCollapsed);
    if (e.picked) list = ['cut', 'copy', 'sep', ...pictureIds];
    else if (e.inTable()) list = [...(picked ? ['cut', 'copy'] : []), 'paste', 'sep', ...ids.table, 'sep', ...ids.letters.slice(0, 4), 'md.link'];
    else if (picked) list = ['cut', 'copy', 'paste', 'md.copyHtml', 'sep', ...ids.letters, 'md.link', 'md.comment', 'sep', ...ids.lines];
    else list = ['paste', 'pasteText', 'selectAll', 'sep', ...ids.lines, 'sep', ...ids.insert];
    app.contextMenu([...app.menuItems(list.filter((id) => id === 'sep' || !app.command(id).enabled || app.command(id).enabled())), ...(app.extraMenu?.('markdown') ?? [])], at);
  }

  function status(e) {
    const c = e.count ?? {};
    const before = e.text.slice(0, e.sel[0]);
    const n = (before.match(/\n/g)?.length ?? 0) + 1;
    return [
      `<span class="status-item" title="${escapeHtml(t('markdown.place'))}">${icon('textTool')}<span>${n} : ${before.length - before.lastIndexOf('\n')}</span></span>`,
      `<button class="status-item" data-panel-open="right:document" title="${escapeHtml(t('markdown.tab.document'))}">${icon('wordCount')}<span>${escapeHtml(t('markdown.count', { words: c.words ?? 0, letters: c.letters ?? 0 }))}</span></button>`,
      ...(e.selected ? [`<span class="status-item">${icon('selectAll')}<span>${escapeHtml(t('markdown.selected', { n: [...e.selected].length }))}</span></span>`] : []),
      `<span class="status-item">${icon(e.put === 'link' ? 'mdPutFiles' : 'mdPutText')}<span>${escapeHtml(t(e.put === 'link' ? 'markdown.short.link' : 'markdown.short.text'))}</span></span>`,
    ].join('');
  }

  // ───────────────────────── panels

  const folded = new Set((() => { try { return JSON.parse(localStorage.getItem('myomnidocs.markdownGroups')) ?? []; } catch { return []; } })());
  const LEFT = () => [structureTab('outline'), ['tools', 'iconInsert', t('panel.tools')]];
  function toolsBody() {
    const tool = (id) => { const c = app.command(id); const label = t(c.label); const off = c.enabled && !c.enabled(); return `<button type="button" class="insert-tool ${!off && c.checked?.() ? 'on' : ''}" data-act="mdRun:${id}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" ${off ? 'disabled' : ''}>${icon(c.icon)}</button>`; };
    return `<div class="insert-panel tool-panel md-tools"><p class="panel-note">${icon('info')}<span>${escapeHtml(t('markdown.toolsTip'))}</span></p><div class="insert-scroll">${GROUPS.map(([g]) => { const open = !folded.has(g); return `<section class="insert-section ${open ? 'open' : 'folded'}"><button type="button" class="insert-group" data-act="mdFold:${g}" aria-expanded="${open}">${icon(open ? 'chevronDown' : 'chevronRight', 'icon tiny')}<span>${escapeHtml(t(`markdown.group.${g}`))}</span><small>${ids[g].length}</small></button>${open ? `<div class="insert-tools">${ids[g].map(tool).join('')}</div>` : ''}</section>`; }).join('')}</div></div>`;
  }
  /** The headings as a tree, then the tables, pictures and code blocks, each by the line it is on. */
  function outlineBody(e) {
    const tables = []; const images = []; const code = [];
    let fence = '';
    e.lines.forEach((line, at) => {
      const mark = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/.exec(line);
      if (fence) { if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2]) fence = ''; return; }
      if (mark) { fence = mark[1]; code.push({ at, text: mark[2] || e.lines[at + 1]?.trim() || '' }); return; }
      for (const m of line.matchAll(/!\[([^\]]*)\]\(\s*(<[^>]*>|[^)\s]*)|<img\b[^>]*>/gi)) images.push({ at, text: (m[1] ?? /\balt="([^"]*)"/i.exec(m[0])?.[1] ?? '').trim() || (/^data:/i.test(m[2] ?? '') ? '' : base(pics.plain((m[2] ?? '').replace(/^<|>$/g, '')))) || t('markdown.picture') });
      if (at && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(line) && line.includes('|') && e.lines[at - 1].includes('|')) tables.push({ at: at - 1, text: e.lines[at - 1].replace(/^\s*\||\|\s*$/g, '').split('|').map((x) => x.trim()).filter(Boolean).join(' · ') });
    });
    const rows = (list, glyph) => list.map((x) => ({ text: x.text, icon: glyph, act: `mdLine:${x.at}`, meta: x.at + 1 }));
    return structureBody([
      { id: 'md.heads', name: t('panel.structure.headings'), count: e.heads.length, rows: nested(e.heads.map(([level, words, , at]) => ({ level, id: `md.${at}.${words}`, text: words, icon: 'heading', act: `mdLine:${at}` }))) },
      { id: 'md.tables', name: t('panel.structure.tables'), rows: rows(tables, 'table') },
      { id: 'md.pictures', name: t('panel.structure.pictures'), rows: rows(images, 'picture') },
      { id: 'md.code', name: t('panel.structure.code'), rows: rows(code, 'mdCode') },
    ], { none: t('markdown.noHeads') });
  }
  function same(host, html) { if (host.mdHtml === html && host.firstElementChild) return true; host.mdHtml = html; return false; }
  function put(host, html, sel) {
    if (same(host, html)) return;
    const top = host.querySelector(sel)?.scrollTop ?? 0; const was = host.dataset.shownPanel;
    host.innerHTML = html;
    const now = host.querySelector(sel);
    if (now && was === host.dataset.nextPanel) now.scrollTop = top;
    host.dataset.shownPanel = host.dataset.nextPanel ?? '';
  }
  function renderLeft(host, open) {
    const e = ed();
    host.dataset.nextPanel = `md-${panelState.left}`;
    if (!host.querySelector('.md-tools, .structure, .panel-empty, .panel-rail-thin')) host.mdHtml = '';
    put(host, sidePanel({ side: 'left', open, tabs: LEFT(), tab: panelState.left, body: !e ? empty('info', t('bottom.noDocument')) : panelState.left === 'outline' ? outlineBody(e) : toolsBody(), glyph: 'panelLeft' }), panelState.left === 'outline' ? '.insp-body' : '.insert-scroll');
  }

  const RIGHT = () => [['object', 'formatShape', t('markdown.tab.object')], ['document', 'mdFile', t('markdown.tab.document')]];
  const compact = (list) => buttons(list.map((id) => [id, commands[id].icon, t(commands[id].label)]), { compact: true });
  function objectBody(e) {
    if (e.picked) {
      const { p, img } = e.picked;
      const percent = p.width.endsWith('%');
      return section('picture', t('markdown.picture'), [
        row('altText', t('markdown.f.alt'), text('pic.alt', p.alt)),
        row('comment', t('markdown.f.title'), text('pic.title', p.title)),
        row('fitWidth', t('markdown.f.width'), `${num('pic.width', parseFloat(p.width) || (percent ? 100 : Math.round(img.offsetWidth)), percent ? 1 : 16, percent ? 100 : 4000, percent ? 5 : 10)}`),
        row('ruler', t('markdown.f.unit'), select('pic.unit', percent ? '%' : 'px', [['px', t('markdown.unit.px')], ['%', t('markdown.unit.percent')]])),
        row('alignMenu', t('markdown.f.place'), seg('pic.side', p.side || 'inline', SIDES.map((v) => [v || 'inline', SIDE_ICONS[v], t(`markdown.side.${v || 'inline'}`)]))),
        row('file', t('markdown.f.file'), `<span class="md-name" title="${escapeHtml(pics.inText(p.src) ? '' : pics.plain(p.src))}">${escapeHtml(pics.inText(p.src) ? 'Base64' : base(pics.plain(p.src)))}</span>`),
        row('info', t('markdown.f.real'), `<span class="md-name">${img.naturalWidth ? `${img.naturalWidth} × ${img.naturalHeight}` : escapeHtml(t('markdown.missing'))}</span>`),
        buttons(['md.picWhole', 'md.picReplace', 'md.picSave', 'md.picDrop'].map((id) => [id, commands[id].icon, t(commands[id].label)])),
      ].join(''));
    }
    const g = e.inTable();
    const kind = e.lineKind();
    const words = section('paragraphMark', t('markdown.words'), row('styles', t('markdown.lineKind'), select('line', LINES.includes(kind) ? kind : 'para', LINES.map((k) => [k, t(`markdown.line.${k}`)]))) + compact([...ids.letters, 'md.link', 'md.comment']));
    if (!g) return words;
    return section('table', t('markdown.table'), [
      row('grid', t('markdown.f.size'), `<span class="md-name">${g.sides.length} × ${g.rows.length}</span>`),
      row('tableSelect', t('markdown.f.cell'), text('cell', g.rows[g.row][g.col])),
      row('alignMenu', t('markdown.f.side'), seg('cell.side', g.sides[g.col], ['left', 'center', 'right'].map((v) => [v, { left: 'textAlignLeft', center: 'textAlignCenter', right: 'textAlignRight' }[v], t(`markdown.cmd.side${v[0].toUpperCase()}${v.slice(1)}`)]))),
      compact(ids.table.filter((id) => !id.startsWith('md.side')).slice(0, 15)),
    ].join('')) + words;
  }
  function documentBody(e) {
    const c = e.count ?? {};
    const s = markdownSettings();
    const n = (key, glyph, value) => row(glyph, t(`markdown.n.${key}`), `<span class="md-name">${Number(value ?? 0).toLocaleString()}</span>`);
    return [
      section('picture', t('markdown.put.title'), `${row(e.put === 'link' ? 'mdPutFiles' : 'mdPutText', t('markdown.put.label'), select('put', e.put, [['link', t('markdown.short.link')], ['text', t('markdown.short.text')]]))}<p class="panel-note">${icon('info')}<span>${escapeHtml(t(e.put === 'link' ? 'markdown.put.linkTip' : 'markdown.put.textTip'))}</span></p>`),
      section('eye', t('markdown.window'), row('sideBySide', t('markdown.f.mode'), seg('mode', s.mode, MODES.map((m, i) => [m, commands[views[i]].icon, t(commands[views[i]].label)]))) + row('mdSync', t('markdown.cmd.sync'), toggle('sync', s.sync))),
      section('wordCount', t('markdown.counts'), n('words', 'wordCount', c.words) + n('letters', 'textTool', c.letters) + n('lines', 'list', e.lines.length) + n('heads', 'heading', e.heads.length) + n('pictures', 'picture', e.page.querySelectorAll('img').length) + n('tables', 'table', e.page.querySelectorAll('table').length)),
    ].join('');
  }
  function renderRight(host, open) {
    const e = ed();
    if (host.contains(document.activeElement) && document.activeElement.matches('input[type=text], input[type=number]') && host.dataset.shownPanel === `md-${panelState.right}` && open && e) { if (host.querySelector(e.picked ? '[data-f="pic.alt"]' : e.inTable() ? '[data-f="cell"]' : '[data-none]')) return; }
    host.dataset.nextPanel = `md-${panelState.right}`;
    if (!host.dataset.shownPanel?.startsWith('md-')) host.mdHtml = '';
    put(host, sidePanel({ side: 'right', open, tabs: RIGHT(), tab: panelState.right, body: !e ? empty('info', t('bottom.noDocument')) : panelState.right === 'document' ? documentBody(e) : objectBody(e), glyph: 'panelRight' }), '.insp-body');
  }
  function renderBottom(host, open) {
    const e = ed();
    const list = e ? [...e.page.querySelectorAll('img')] : [];
    const found = e?.found ?? [];
    let body = bottomEmpty(t('bottom.noDocument'));
    if (e && panelState.bottom === 'found') body = found.length ? `<div class="dg-list">${found.slice(0, 500).map(([a, b], i) => { const n = e.lineAt(a); const from = e.startOf(n); const l = e.lines[n] ?? ''; const x = a - from; return `<button type="button" class="dg-list-row md-found ${i === e.foundIndex ? 'active' : ''}" data-act="mdFound:${i}">${icon('search')}<span>${n + 1}</span><span>${escapeHtml(l.slice(Math.max(0, x - 40), x))}<mark>${escapeHtml(l.slice(x, x + b - a))}</mark>${escapeHtml(l.slice(x + b - a, x + 120))}</span></button>`; }).join('')}</div>` : bottomEmpty(t('markdown.notFound'));
    else if (e) body = list.length ? `<div class="dg-list">${list.map((img, i) => { const lost = img.classList.contains('missing'); const src = img.dataset.src; return `<button type="button" class="dg-list-row md-picture-row ${e.picked?.img === img ? 'active' : ''} ${lost ? 'lost' : ''}" data-act="mdPicture:${i}">${icon(lost ? 'warning' : 'picture')}<span>${escapeHtml(pics.inText(src) ? 'Base64' : base(pics.plain(src)))}</span><span>${escapeHtml(lost ? t('markdown.missing') : img.alt)}</span><span>${lost || !img.naturalWidth ? '' : `${img.naturalWidth} × ${img.naturalHeight}`}</span></button>`; }).join('')}</div>` : bottomEmpty(t('markdown.noPictures'));
    host.innerHTML = bottomPanel({ open, tabs: [['pictures', 'picture', t('markdown.tab.pictures'), list.length], ['found', 'search', t('sheet.panel.found'), found.length]], tab: panelState.bottom, body });
  }

  function onAct(act) {
    const e = ed();
    const at = act.indexOf(':'); const [kind, arg] = [act.slice(0, at), act.slice(at + 1)];
    if (kind === 'mdFold') { if (!folded.delete(arg)) folded.add(arg); try { localStorage.setItem('myomnidocs.markdownGroups', JSON.stringify([...folded])); } catch { /* no storage */ } app.renderPanels('left'); return; }
    if (!e) return;
    if (kind === 'mdRun') app.run(arg);
    if (kind === 'mdLine') e.toLine(Number(arg));
    if (kind === 'mdFound') e.showFound(Number(arg));
    if (kind === 'mdPicture') { if (markdownSettings().mode === 'edit') e.setMode('both'); const img = e.page.querySelectorAll('img')[Number(arg)]; if (img) { e.hold(img); img.scrollIntoView({ block: 'nearest' }); } }
  }
  function onField(key, value) {
    const e = ed();
    if (!e) return undefined;
    if (key === 'line') { if (value !== e.lineKind()) { e.lineAs('para'); if (value !== 'para') e.lineAs(value); } return undefined; }
    if (key === 'put') { app.run(value === 'link' ? 'md.putLink' : 'md.putText'); return undefined; }
    if (key === 'mode') { e.setMode(value); return undefined; }
    if (key === 'sync') { app.run('md.sync'); return undefined; }
    if (key === 'cell') { const g = e.inTable(); if (g) { g.rows[g.row][g.col] = value.trim().replace(/\\?\|/g, '\\|'); e.cells(g); } return undefined; }
    if (key === 'cell.side') { e.cell(`side${value[0].toUpperCase()}${value.slice(1)}`); return undefined; }
    if (!e.picked) return undefined;
    if (key === 'pic.side') return e.dress({ side: value === 'inline' ? '' : value });
    if (key === 'pic.alt') return e.dress({ alt: value });
    if (key === 'pic.title') return e.dress({ title: value });
    const { p, img } = e.picked;
    const most = img.closest('.block')?.clientWidth || 800;
    if (key === 'pic.unit') return e.dress({ width: value === '%' ? `${Math.min(100, Math.max(1, Math.round((img.offsetWidth / most) * 100)))}%` : String(Math.round(img.offsetWidth)) });
    if (key === 'pic.width') { const n = Number(value); if (!(n > 0)) return undefined; const percent = p.width.endsWith('%'); return e.dress({ width: percent ? `${Math.min(100, Math.round(n))}%` : String(Math.round(Math.min(4000, n))) }); }
    return undefined;
  }

  // ───────────────────────── finding, files

  async function find(query, opts = {}) {
    const e = ed();
    const found = e ? e.search(query, opts) : [];
    if (found.length) { panelState.bottom = 'found'; app.renderPanels('bottom'); }
    return found;
  }
  function replaceAll(query, words, opts = {}) { const e = ed(); if (!e) return 0; e.search(query, opts); return e.replaceAll(words); }

  const hooks = {
    writeFormat: writeMarkdown,
    menuAt: contextMenu,
    fromHtml: async (html) => new TextDecoder().decode(fromBase64(await app.core('export', { doc: await app.core('fromHtml', { html }), format: 'md' }))),
    writePicture: async (url, p) => { const img = new Image(); img.src = url; await img.decode(); await app.writePicture({ src: url, width: img.naturalWidth, height: img.naturalHeight, text: p.alt }); },
    /** A link of the text: another place, a page of the web, or a file beside it. */
    follow: (e, to) => {
      if (/^(https?|mailto):/i.test(to)) { app.openLink(to); return; }
      if (!e.path) { app.notify('info', t('markdown.noBeside')); return; }
      const name = pics.plain(to.replace(/[?#].*$/, ''));
      app.openRecent(/^([\\/]|[a-z]:)/i.test(name) ? name : `${dirOf(e.path)}/${name}`);
    },
  };

  return {
    type: 'markdown',
    commands,
    menuIcons: { edit: 'edit', insert: 'iconInsert', format: 'font', table: 'table', picture: 'picture', view: 'eye' },
    menuOrder: ['file', 'edit', 'insert', 'format', 'table', 'picture', 'view', 'help'],
    menus, toolbar, renderFormatbar, formatbarState, formatbarChange,
    renderLeft, renderRight, renderBottom, leftTabs: LEFT, rightTabs: RIGHT, onAct, onField, onSeg: (key, value) => onField(key, value),
    showFound: (i) => ed()?.showFound(i),
    status, find, replaceAll,
    formats: MARKDOWN_FORMATS,
    ownFormats: ['md'],
    defaultFormat: 'md',
    exportCommands: ['md.toWord', 'md.toSlides', 'md.copyHtml'],
    fileCommands: ['md.putLink', 'md.putText'],
    printPlan: (e) => printPlan(e, app.settings().paper),
    open: openMarkdown,
    saving,
    isPicture,
    hooks,
    create: (host, ctx, data) => new MarkdownEditor(host, ctx, data),
  };
}
