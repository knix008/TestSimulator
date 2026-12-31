// The panels: at the left what the document is made of, its files, what can be put in, its references, its pages and
// finding; at the right the properties of what the caret stands in, the sources, the document and the assistant;
// below what is wrong, the engine's log, earlier versions and counts.
import { icon } from './icons.js';
import { T, said, getLanguage, formatBytes } from './i18n.js';
import { escapeHtml as esc } from './ui/dom.js';
import { row, num, text, area, select, toggle, section, empty, bottomEmpty, sidePanel, bottomPanel } from './ui/panel.js';
import { showMenu } from './ui/menu.js';
import { bytesOf, call } from './engine.js';
import { ask as desk } from './platform/backend.js';
import { usable, keyOf } from './commands.js';
import { TEXT, MATH, SIGNS } from './inserts.js';
import { OFTEN_SIGNS } from './formulas.js';
import { openWindow } from './windows.js';
import * as native from './platform/native.js';
import { fileIcon, folderOf, joined, tidyPath, stem } from './files.js';
import { isText } from './project.js';

const root = document.querySelector('#app');
/** The pictures of the kinds of the outline. */
const KINDS = { part: 'bookFile', chapter: 'bookmark', section: 'mdH1', subsection: 'mdH2', subsubsection: 'mdH3', paragraph: 'heading', subparagraph: 'heading', frame: 'presentation' };
const LABELS = { figure: 'picture', table: 'table', equation: 'equation', align: 'equation', section: 'heading', theorem: 'bulb', listing: 'console' };
const FIELDS = { author: ['user', '저자', 'Authors'], editor: ['user', '엮은이', 'Editors'], title: ['edit', '제목', 'Title'], year: ['calendar', '연도', 'Year'], date: ['calendar', '날짜', 'Date'], journal: ['notes', '학술지', 'Journal'], booktitle: ['bookFile', '실린 책', 'Book'], publisher: ['home', '펴낸 곳', 'Publisher'], volume: ['layers', '권', 'Volume'], number: ['listNumber', '호', 'Number'], pages: ['pagesPanel', '쪽', 'Pages'], doi: ['hyperlink', 'DOI', 'DOI'], url: ['globe', '주소', 'Address'] };

export function makePanels(app) {
  const el = {}; const html = {}; let late = 0; let watcher = null; const drawn = {};
  const folded = new Set(JSON.parse(localStorage.getItem('mylatex.folded') ?? '[]'));
  let found = { list: [], at: -1, key: '' }; let picked = ''; let fields = []; let past = { key: '', list: null, gone: null }; let sourceText = '';

  const LEFT = () => {
    const pages = ['pages', 'pagesPanel', T('쪽 보기', 'Pages')]; const find_ = ['find', 'search', T('찾기', 'Find')]; const files_ = ['files', 'folderOpen', T('파일', 'Files')];
    if (app.doc.kind === 'pdf') return app.project ? [pages, files_, find_] : [pages, find_]; if (app.doc.kind === 'image') return app.project ? [files_] : [];
    const outline_ = ['outline', 'outline', T('문서 구조', 'Structure')]; if (app.mode !== 'tex') return [outline_, files_, pages, find_];
    return [outline_, files_, ['insert', 'toolsMenu', T('넣기', 'Insert')], ['math', 'equation', T('수식', 'Formulas')], ['signs', 'signs', T('기호', 'Signs')], ['refs', 'crossRef', T('이름표와 참조', 'Labels and references')], pages, find_];
  };
  const RIGHT = () => {
    const info_ = ['info', 'docProps', T('문서', 'Document')]; const ai = ['ai', 'aiPanel', T('AI 도우미', 'AI assistant')];
    if (app.doc.kind !== 'tex') return [info_, ai];
    return app.mode === 'tex' ? [['item', 'objectProps', T('선택한 것의 속성', 'Properties')], ['sources', 'database', T('참고 문헌', 'Sources')], info_, ai] : [['sources', 'database', T('참고 문헌', 'Sources')], info_, ai];
  };
  const BOTTOM = () => {
    const l = app.project ? app.problems() : []; const n = l.filter((x) => x.level !== 'info').length;
    return [...(app.project ? [['problems', 'warning', T('문제', 'Problems'), n], ['log', 'console', T('조판 기록', 'Log')]] : []), ...(app.doc.kind === 'tex' ? [['history', 'history', T('이전 버전', 'Earlier versions')]] : []), ['stats', 'docStats', T('통계', 'Statistics')]];
  };
  const tabOf = (list, want) => (list.some(([id]) => id === want) ? want : list[0]?.[0] ?? '');

  function mount() {
    el.left = root.querySelector('#left-panel'); el.right = root.querySelector('#right-panel'); el.bottom = root.querySelector('#bottom-panel');
    html.left = html.right = html.bottom = '';
    for (const side of ['left', 'right', 'bottom']) { const e = el[side]; e.addEventListener('click', (x) => click(side, x)); e.addEventListener('change', (x) => changed_(side, x)); e.addEventListener('input', (x) => typed(x)); e.addEventListener('keydown', (x) => keys(x)); e.addEventListener('contextmenu', (x) => menu(x)); e.addEventListener('dblclick', (x) => { const f = x.target.closest('[data-file]'); if (f && x.target.closest('.file-row')?.dataset.dir === undefined) renameFile(f.dataset.file); }); }
    drag();
  }
  /** Puts new contents in unless they are the same or a field in them is being written in. */
  function put(side, now) {
    const e = el[side]; if (html[side] === now) return;
    const at = document.activeElement;
    if (e.contains(at) && at.matches('input:not([type="checkbox"]):not([type="color"]), textarea') && !at.dataset.done && e.dataset.showing === e.dataset.next) return;
    const body = e.querySelector('.panel-body'); const top = body?.scrollTop ?? 0; const same = e.dataset.showing === e.dataset.next;
    html[side] = now; e.innerHTML = now; e.dataset.showing = e.dataset.next ?? '';
    const b = e.querySelector('.panel-body'); if (b && same) b.scrollTop = top;
  }
  function render() { if (app.onStart || !app.doc || !el.left) return; left(); right(); bottom(); }
  let edited = false;
  function changed(what) { edited ||= what === 'edit'; clearTimeout(late); late = setTimeout(() => { late = 0; const anew = edited; edited = false; if (app.onStart || !app.doc) return; if (anew || app.settings.leftTab === 'refs') left(); else scrolled(); right(); if (anew) bottom(); }, 90); }
  function filesChanged() { changed('edit'); }

  // ───────────────────────── left
  function left() {
    if (app.focused) return;
    const list = LEFT(); if (!list.length) list.push(['info', 'picture', T('그림', 'Picture')]); const tab = tabOf(list, app.settings.leftTab); const open = app.settings.leftOpen;
    el.left.dataset.next = `${['files', 'insert', 'math', 'signs'].includes(tab) ? app.project?.root : app.doc.id}.${tab}`;
    if (!open) { put('left', sidePanel({ side: 'left', open, tabs: list, tab, glyph: 'panelLeft' })); return; }
    // (The finding panel keeps its fields: only its results are drawn anew.)
    if (tab === 'find' && el.left.querySelector('.nav-find') && el.left.dataset.showing === el.left.dataset.next) { results(); return; }
    const body = { outline, files, insert: () => tools(TEXT), math: () => tools(MATH), signs, refs, pages, find, info: () => empty('picture', T('그림에는 도구가 없습니다', 'There are no tools for pictures')) }[tab]();
    put('left', sidePanel({ side: 'left', open, tabs: list, tab, glyph: 'panelLeft', body }));
    if (tab === 'pages') pictures(); if (tab === 'outline' || tab === 'pages') scrolled(); if (tab === 'find') results();
  }
  const group = (id, name, n, body) => { const open = !folded.has(id); return `<section class="insert-section ${open ? 'open' : 'folded'}"><button type="button" class="insert-group" data-group="${id}" aria-expanded="${open}">${icon(open ? 'chevronDown' : 'chevronRight', 'icon tiny')}<span>${esc(name)}</span><i>${n}</i></button>${open ? body : ''}</section>`; };
  const tool = (id) => { const c = app.commands[id]; const off = !usable(app, c); const name = `${c.label.replace(/…$/, '')}${keyOf(c) ? ` (${keyOf(c)})` : ''}`; return `<button type="button" class="insert-tool" data-command="${id}" title="${esc(name)}" aria-label="${esc(name)}" ${off ? 'disabled' : ''}>${icon(c.icon)}</button>`; };
  const tools = (all) => `<div class="insert-panel tool-panel"><div class="insert-scroll">${all.map(([id, ko, en, list]) => group(id, T(ko, en), list.length, `<div class="insert-tools">${list.map((x) => tool(`i_${x[0]}`)).join('')}</div>`)).join('')}</div></div>`;
  function signs() {
    const off = !app.view || app.view.readOnly;
    const often = group('s.often', T('자주 쓰는 기호', 'Used most'), OFTEN_SIGNS.length, `<div class="insert-tools sign-tools">${OFTEN_SIGNS.map(([id, i]) => { const [c, s] = SIGNS.find((g) => g[0] === id)[3][i]; return `<button type="button" class="insert-tool" data-sign="${id}:${i}" title="${esc(c)}" aria-label="${esc(c)}" ${off ? 'disabled' : ''}><b>${esc(s)}</b></button>`; }).join('')}</div>`);
    return `<div class="insert-panel tool-panel"><div class="insert-scroll">${often}${SIGNS.map(([id, ko, en, list]) => group(`s.${id}`, T(ko, en), list.length, `<div class="insert-tools sign-tools">${list.map(([c, s], i) => `<button type="button" class="insert-tool" data-sign="${id}:${i}" title="${esc(c)}" aria-label="${esc(c)}" ${off ? 'disabled' : ''}><b>${esc(s)}</b></button>`).join('')}</div>`)).join('')}</div></div>`;
  }
  let heads = [];
  function outline() {
    if (app.mode === 'tex') {
      const i = app.project.info(); const least = Math.min(...i.outline.map((h) => h.level)); const some = (l, glyph, name) => (l.length ? group(`o.${glyph}`, name, l.length, `<div class="nav-outline">${l.map((x) => line(x, glyph)).join('')}</div>`) : '');
      const line = (x, glyph) => { heads.push(x); return `<button type="button" class="nav-row" data-at="${heads.length - 1}" title="${esc(`${x.name || x.more || ''} — ${x.file}:${x.line}`)}">${icon(glyph, 'icon tiny')}<span>${esc(x.more || x.name || '—')}</span><small>${x.line}</small></button>`; }; heads = [];
      const list = i.outline.map((h) => { heads.push(h); return `<button type="button" class="nav-row level-${Math.min(6, h.level - least + 1)}" data-head data-at="${heads.length - 1}" title="${esc(`${h.name} — ${h.file}:${h.line}`)}">${icon(KINDS[h.kind] ?? 'heading', 'icon tiny')}<span>${esc(h.name || '—')}</span>${h.file !== app.doc.path ? `<small>${esc(stem(h.file))}</small>` : ''}</button>`; }).join('');
      const pics = i.floats.filter((x) => /fig/.test(x.kind)); const tabs = i.floats.filter((x) => /tab/.test(x.kind) && !i.floats.some((y) => y !== x && y.file === x.file && y.from < x.from && y.to >= x.to)); const maths = i.labels.filter((x) => /^eq/.test(x.name) || ['equation', 'align', 'gather'].includes(x.kind));
      const rest = some(pics, 'picture', T('그림', 'Figures')) + some(tabs, 'table', T('표', 'Tables')) + some(maths, 'equation', T('이름표 있는 수식', 'Labelled formulas')) + some(i.todos, 'flag', T('할 일', 'To do'));
      return list || rest ? `<div class="insert-panel outline-panel"><div class="insert-scroll">${list ? group('o.heads', T('제목', 'Headings'), i.outline.length, `<div class="nav-outline">${list}</div>`) : ''}${rest}</div></div>` : empty('outline', T('제목이 없습니다. 도구 모음의 제목 단계에서 장이나 절을 고르면 여기에 나옵니다', 'No headings yet. Choose a chapter or a section in the toolbar and it is listed here'));
    }
    if (app.mode === 'bib') { heads = call('bib_parse', { text: app.view.text() }).map((s) => ({ ...s, file: app.doc.path })); return heads.length ? `<div class="nav-outline">${heads.map((s, i) => `<button type="button" class="nav-row" data-at="${i}" title="${esc(s.fields?.title ?? '')}">${icon('bookFile', 'icon tiny')}<span>${esc(s.key)}</span><small>${esc(s.fields?.year ?? '')}</small></button>`).join('')}</div>` : empty('database', T('문헌이 없습니다', 'There are no sources')); }
    heads = app.mode === 'md' ? app.view.text().split('\n').flatMap((l, i) => { const m = /^(#{1,6})\s+(.+)/.exec(l); return m ? [{ level: m[1].length, name: m[2], line: i + 1, file: app.doc.path }] : []; }) : [];
    return heads.length ? `<div class="nav-outline">${heads.map((h, i) => `<button type="button" class="nav-row level-${h.level}" data-head data-at="${i}" title="${esc(h.name)}">${icon('heading', 'icon tiny')}<span>${esc(h.name)}</span></button>`).join('')}</div>` : empty('outline', T('제목이 없습니다', 'There are no headings'));
  }

  // ───────────────────────── files
  const small = (id, glyph, label, off = false) => `<button type="button" class="icon-button" data-do="${id}" title="${esc(label)}" aria-label="${esc(label)}" ${off ? 'disabled' : ''}>${icon(glyph)}</button>`;
  /** Files typesetting leaves behind are not worth a row. */
  const LEFT_BEHIND = /\.(aux|log|out|toc|lof|lot|bbl|blg|fls|fdb_latexmk|synctex\.gz|synctex|nav|snm|vrb|idx|ind|ilg|bcf|run\.xml|xdv)$/i;
  function files() {
    const p = app.project; if (!p) return empty('folderOpen', T('프로젝트가 없습니다', 'No project')); const main = p.main(app.doc.path); const off = p.readOnly;
    const shown = p.files.filter((f) => !LEFT_BEHIND.test(f.path)); const inside = new Map();
    for (const f of shown) { const d = folderOf(f.path); if (!inside.has(d)) inside.set(d, []); inside.get(d).push(f); }
    const list = (dir, depth) => (inside.get(dir) ?? []).sort((a, b) => Number(b.dir) - Number(a.dir) || a.path.localeCompare(b.path, undefined, { numeric: true })).map((f) => {
      const name = native.baseName(f.path); const open = !folded.has(`f.${f.path}`);
      return `<button type="button" class="nav-row file-row ${f.path === app.doc.path ? 'current' : ''} ${f.path === picked ? 'picked' : ''}" data-file="${esc(f.path)}" ${f.dir ? 'data-dir' : ''} draggable="${!off}" style="--depth:${depth}" title="${esc(f.path)}${f.dir ? '' : ` · ${formatBytes(f.size)}`}">${f.dir ? icon(open ? 'chevronDown' : 'chevronRight', 'icon tiny') : ''}${icon(f.dir ? 'folderOpen' : fileIcon(name), 'icon tiny')}<span>${esc(name)}</span>${f.path === main ? `<i class="file-main" title="${T('조판하는 파일', 'The file that is typeset')}">${icon('star', 'icon tiny')}</i>` : ''}</button>${f.dir && open ? list(f.path, depth + 1) : ''}`;
    }).join('');
    return `<div class="files-panel"><div class="nav-find-tools">${small('newFile', 'fileNew', T('새 파일', 'New file'), off)}${small('takeFiles', 'importFile', T('파일 가져오기', 'Bring files in'), off)}${small('renameFile', 'edit', T('이름 바꾸기 (F2)', 'Rename (F2)'), off || !picked)}${small('dropFile', 'trash', T('지우기 (Delete)', 'Delete (Delete)'), off || !picked)}${small('mainFile', 'star', T('조판할 주 파일로', 'Typeset this file'), !/\.tex$/i.test(picked))}<span class="grow"></span>${small('freshen', 'refresh', T('새로 읽기', 'Read again'))}</div><div class="nav-outline files-list">${list('', 0)}</div></div>`;
  }
  const chosenDir = () => { const f = app.project.files.find((x) => x.path === picked); return f?.dir ? f.path : f ? folderOf(f.path) : ''; };
  async function takeFiles(list, near = '') {
    const p = app.project; const f = p.files.find((x) => x.path === near); const dir = f?.dir ? f.path : near ? folderOf(near) : ''; let n = 0;
    for (const x of list) {
      const { name, bytes } = await native.openBytes(x, 'any'); const path = joined(dir, name);
      if (p.has(path) && await app.confirm({ title: T('같은 이름의 파일', 'A file of this name'), message: T(`"${path}"이(가) 이미 있습니다. 바꿀까요?`, `"${path}" is there already. Replace it?`), detail: T('이전 내용은 "이전 버전"에 남습니다.', 'What was in it stays under Earlier versions.'), icon: 'warning', yes: T('바꾸기', 'Replace'), no: T('건너뛰기', 'Skip') }) !== 'yes') continue;
      await p.ask('write', { path, mark: true }, bytes); n += 1;
    }
    if (n) { await app.freshen(p); app.notice(T(`파일 ${n}개를 가져왔습니다`, `${n} ${n === 1 ? 'file' : 'files'} brought in`), 'success'); }
  }
  async function renameFile(path) {
    const p = app.project; if (!path || p.readOnly) return; const was = p.files.find((x) => x.path === path); if (!was) return;
    const r = await app.form(T('이름 바꾸기', 'Rename'), 'edit', [{ id: 'name', label: T('이름 (폴더/이름)', 'Name (folder/name)'), icon: 'file', type: 'text', value: path, autofocus: true }, { id: 'follow', label: T('이 파일을 부르는 곳도 고치기', 'Also where it is named'), icon: 'crossRef', type: 'checkbox', value: true }]); const to = r && tidyPath(r.name.trim().replace(/\\/g, '/')); if (!to || to === path) return;
    await moveFile(path, to, r.follow);
  }
  async function moveFile(path, to, follow = true) {
    const p = app.project; const main = p.main(app.doc.path); const spoken = new Map();
    // Where the file is named is learnt before it moves.
    if (follow) for (const f of p.info().files) { const hits = [...p.text(f).matchAll(/\\(input|include|subfile|includegraphics|bibliography|addbibresource|lstinputlisting)\s*(?:\[[^\]]*\])?\{([^}]*)\}/g)].filter((m) => m[2].split(',').some((n) => { try { const t = p.say('project_target', { main, path: f, name: n.trim() }); return t === path || t?.startsWith(`${path}/`); } catch { return false; } })); if (hits.length) spoken.set(f, hits.map((m) => m[2])); }
    try { await p.ask('rename', { path, to }); } catch (error) { app.failed(error); return; }
    if (native.desktop || !app.live) for (const d of app.docs) if (d.project === p && (d.path === path || d.path.startsWith(`${path}/`))) app.moveDoc(d, to + d.path.slice(path.length));
    if (p.own.main === path) p.choose({ main: to });
    if (picked === path) picked = to; const names = (x) => app.fromMain(p, x);
    for (const [f, list] of spoken) { const at = f === path ? to : f; await app.editFile(p, at, (t) => { const c = []; for (const m of t.matchAll(/\\(input|include|subfile|includegraphics|bibliography|addbibresource|lstinputlisting)\s*(?:\[[^\]]*\])?\{([^}]*)\}/g)) if (list.includes(m[2])) { const base = m.index + m[0].length - 1 - m[2].length; let k = 0; for (const part of m[2].split(',')) { const n = part.trim(); const whole = names(path); const bare = whole.replace(/\.[^./]+$/, ''); const now = n === whole ? names(to) : n === bare ? names(to).replace(/\.[^./]+$/, '') : n.startsWith(`${whole}/`) ? names(to) + n.slice(whole.length) : null; if (now !== null) { const s = base + k + part.indexOf(n); c.push({ from: s, to: s + n.length, insert: now }); } k += part.length + 1; } } return c.length ? c : null; }).catch(() => {}); }
    await app.freshen(p); app.render();
  }
  async function dropFile(path) {
    const p = app.project; if (!path || p.readOnly) return; const f = p.files.find((x) => x.path === path); if (!f) return;
    if (await app.confirm({ title: T('지우기', 'Delete'), message: T(`"${path}"을(를) 지울까요?`, `Delete "${path}"?`), detail: T('아래쪽 패널의 "이전 버전"에서 되살릴 수 있습니다.', 'It can be brought back under Earlier versions in the bottom panel.'), icon: 'trash', yes: T('지우기', 'Delete'), danger: true }) !== 'yes') return;
    for (const d of [...app.docs]) if (d.project === p && (d.path === path || d.path.startsWith(`${path}/`))) app.drop(d);
    if (!app.projects.size) return;
    await p.ask('remove', { path }); picked = ''; past.key = ''; await app.freshen(p);
  }
  function menu(event) {
    const x = event.target.closest('[data-file]'); if (!x || !app.project) return; event.preventDefault(); event.stopPropagation(); picked = x.dataset.file; left(); const f = app.project.files.find((y) => y.path === picked); const off = app.project.readOnly;
    const it = (label, glyph, run) => ({ label, icon: glyph, run: () => Promise.resolve(run()).catch((error) => app.failed(error)) });
    showMenu([...(f.dir ? [] : [it(T('열기', 'Open'), 'openTarget', () => app.openIn(app.project, f.path))]), ...(/\.tex$/i.test(picked) ? [it(T('조판할 주 파일로', 'Typeset this file'), 'star', () => app.setMain(picked))] : []), ...(off ? [] : [...(!f.dir && app.mode === 'tex' && (native.isPicture(picked) || /\.tex$/i.test(picked)) ? [it(T('커서 자리에 넣기', 'Put at the caret'), 'iconInsert', () => (native.isPicture(picked) ? app.putPictures([picked]) : app.view.put(`\\input{${app.fromMain(app.project, picked).replace(/\.tex$/i, '')}}`, { block: true })))] : []), 'sep', it(T('새 파일', 'New file'), 'fileNew', () => app.newFile(chosenDir())), it(T('파일 가져오기', 'Bring files in'), 'importFile', async () => takeFiles(await native.chooseFiles([]), picked)), it(T('이름 바꾸기', 'Rename'), 'edit', () => renameFile(picked)), it(T('지우기', 'Delete'), 'trash', () => dropFile(picked))]), ...(f.dir ? [] : ['sep', it(T('컴퓨터에 저장', 'Save a copy'), 'saveAs', async () => native.saveBytes((await app.project.read(picked)).bytes, native.baseName(picked), native.extOf(picked).toUpperCase(), native.extOf(picked)))])], { left: event.clientX, top: event.clientY });
  }
  function drag() {
    let what = '';
    el.left.addEventListener('dragstart', (e) => { const x = e.target.closest?.('[data-file]'); if (!x) return; what = x.dataset.file; e.dataTransfer.setData('text/x-project-file', what); e.dataTransfer.effectAllowed = 'move'; });
    el.left.addEventListener('dragover', (e) => { if (what && e.target.closest('.files-list')) { e.preventDefault(); for (const r of el.left.querySelectorAll('.over')) r.classList.remove('over'); e.target.closest('[data-dir]')?.classList.add('over'); } });
    el.left.addEventListener('dragend', () => { what = ''; for (const r of el.left.querySelectorAll('.over')) r.classList.remove('over'); });
    el.left.addEventListener('drop', (e) => { if (!what || !e.target.closest('.files-list')) return; e.preventDefault(); e.stopPropagation(); const row_ = e.target.closest('[data-file]'); const over = row_?.dataset.file ?? ''; const dir = row_?.dataset.dir !== undefined ? over : folderOf(over); const from = what; what = ''; if (folderOf(from) === dir || from === dir || dir.startsWith(`${from}/`)) return; moveFile(from, joined(dir, native.baseName(from))).catch((error) => app.failed(error)); });
  }

  // ───────────────────────── references
  function refs() {
    const i = app.project.info(); const f = drawn.refs ?? ''; const has = (s) => !f || s.toLowerCase().includes(f); heads = [];
    const labels = i.labels.filter((l) => has(`${l.name} ${l.more}`)); const uses = i.labels.filter((l) => !l.used).length;
    const rows = labels.map((l) => { heads.push(l); return `<div class="nav-ref"><button type="button" class="nav-row" data-ref="${esc(l.name)}" title="${esc(T(`"${l.name}" 을(를) 가리키는 참조 넣기`, `Put a reference to "${l.name}" in`))}">${icon(LABELS[l.kind] ?? 'tag', 'icon tiny')}<span>${esc(l.name)}${l.more ? `<small class="ref-more">${esc(l.more)}</small>` : ''}</span></button>${l.used ? '' : `<i class="nav-note" title="${T('쓰이지 않음', 'Not used')}">${icon('dot', 'icon tiny')}</i>`}<button type="button" class="icon-button" data-at="${heads.length - 1}" title="${T('있는 곳으로', 'Go there')}" aria-label="${T('있는 곳으로', 'Go there')}">${icon('goTo', 'icon tiny')}</button></div>`; }).join('');
    return `<div class="insert-panel"><label class="nav-field ref-filter">${icon('filter')}<input type="search" id="ref-filter" value="${esc(f)}" placeholder="${T('이름표 거르기', 'Filter')}" spellcheck="false"/></label><p class="nav-count">${T(`이름표 ${i.labels.length}개 · 안 쓰이는 것 ${uses}개`, `${i.labels.length} labels · ${uses} not used`)}</p>${rows ? `<div class="nav-outline">${rows}</div>` : empty('tag', T('이름표가 없습니다. 그림, 표, 수식, 제목의 속성에서 이름표를 붙이면 참조할 수 있습니다', 'No labels. Give a figure, a table, a formula or a heading a label in its properties to refer to it'))}</div>`;
  }

  // ───────────────────────── pages
  const pdf = () => (app.doc.kind === 'pdf' ? { id: app.doc.engine, sizes: app.doc.view.sizes, view: app.doc.view } : app.project?.pdf ? { id: app.project.pdf.id, sizes: app.project.pdf.pages.map(([w, h]) => [w * 100, h * 100]), view: app.preview.view } : null);
  function pages() {
    const p = pdf(); if (!p) return empty('pagesPanel', T('조판하면(F5) 쪽이 여기에 나옵니다', 'Typeset the document (F5) and its pages are shown here'));
    return `<div class="nav-pages" data-pdf="${p.id}">${p.sizes.map(([w, h], i) => `<button type="button" class="nav-page" data-page="${i}" title="${T(`${i + 1}쪽`, `Page ${i + 1}`)}"><span class="nav-page-paper" style="aspect-ratio:${(w / h).toFixed(4)}"><canvas></canvas></span><span class="nav-page-number">${i + 1}</span></button>`).join('')}</div>`;
  }
  /** Small pictures of the pages, drawn when they come into sight. */
  function pictures() {
    const p = pdf(); const first = el.left.querySelector('.nav-page'); if (!p || !first || drawn.first === first) return; drawn.first = first; watcher?.disconnect();
    watcher = new IntersectionObserver((list) => { for (const x of list) if (x.isIntersecting) { watcher.unobserve(x.target); const i = Number(x.target.dataset.page); const canvas = x.target.querySelector('canvas'); const [w, h] = p.sizes[i]; const wide = Math.round(150 * (devicePixelRatio || 1)); canvas.width = wide; canvas.height = Math.round(wide * h / w); setTimeout(() => { try { createImageBitmap(new Blob([bytesOf('pdf_page', { pdf: p.id, page: i, scale: wide / (w / 100) })])).then((img) => canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height)).catch(() => {}); } catch { /* the pages were typeset anew meanwhile */ } }, 0); } }, { root: el.left.querySelector('.panel-body'), rootMargin: '200px' });
    for (const x of el.left.querySelectorAll('.nav-page')) watcher.observe(x);
  }
  /** Lights the heading and the page that are in sight. */
  function scrolled() {
    if (app.onStart || !app.doc || !el.left || !app.settings.leftOpen) return; const tab = app.settings.leftTab;
    if (tab === 'pages') { const n = String(pdf()?.view?.current ?? 0); for (const x of el.left.querySelectorAll('.nav-page')) { const on = x.dataset.page === n; if (on !== x.classList.contains('current')) { x.classList.toggle('current', on); if (on) x.scrollIntoView({ block: 'nearest' }); } } }
    if (tab === 'outline' && app.view) { const { line } = app.view.caret(); const rows = [...el.left.querySelectorAll('[data-head]')]; let now = null; for (const x of rows) { const h = heads[Number(x.dataset.at)]; if (h?.file === app.doc.path && h.line <= line) now = x; } for (const x of rows) if (x.classList.contains('current') !== (x === now)) { x.classList.toggle('current', x === now); if (x === now) x.scrollIntoView({ block: 'nearest' }); } }
  }

  // ───────────────────────── finding
  const F = () => { app.finding ??= { text: '', with: '', case: false, word: false, regex: false, all: false }; return app.finding; };
  function find() {
    const f = F(); const can = app.doc.kind === 'tex';
    const opt = (id, label, glyph) => `<button type="button" class="icon-button ${f[id] ? 'active' : ''}" data-find-opt="${id}" aria-pressed="${f[id]}" title="${esc(label)}" aria-label="${esc(label)}">${icon(glyph)}</button>`;
    const act = (id, label, glyph) => `<button type="button" class="icon-button" data-find="${id}" title="${esc(label)}" aria-label="${esc(label)}">${icon(glyph)}</button>`;
    return `<div class="nav-find"><label class="nav-field">${icon('search')}<input type="search" id="find-text" value="${esc(f.text)}" placeholder="${T('찾을 말', 'Find')}" spellcheck="false"/></label>
      ${can ? `<label class="nav-field">${icon('replace')}<input type="text" id="find-with" value="${esc(f.with)}" placeholder="${T('바꿀 말', 'Replace with')}" spellcheck="false"/></label>` : ''}
      <div class="nav-find-tools">${can ? opt('case', T('대소문자 구별', 'Match case'), 'caseChange') + opt('word', T('온전한 낱말만', 'Whole words'), 'wordCount') + opt('regex', T('정규식', 'Regular expression'), 'patternGallery') + opt('all', T('프로젝트의 모든 파일에서', 'In every file of the project'), 'folderOpen') : ''}<span class="grow"></span>${act('prev', T('이전', 'Previous'), 'chevronUp')}${act('next', T('다음', 'Next'), 'chevronDown')}${can ? act('one', T('바꾸기', 'Replace'), 'replace') + act('every', T('모두 바꾸기', 'Replace all'), 'checkAll') : ''}</div>
      <p class="nav-count"></p><div class="nav-results"></div></div>`;
  }
  function pattern() { const f = F(); let s = f.regex ? f.text : f.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); if (f.word) s = `(?<![\\p{L}\\p{N}_])(?:${s})(?![\\p{L}\\p{N}_])`; return new RegExp(s, `gmu${f.case ? '' : 'i'}`); }
  function search() {
    const f = F(); const d = app.doc; const key = JSON.stringify([d.id, d.kind === 'tex' ? (f.all ? app.project.version : 0) : 0, f]) + (d.kind === 'tex' ? d.view.text().length + d.view.rev : ''); if (found.key === key) return found; const at = found.at; let list = []; let wrong = false;
    try {
      if (!f.text) { if (d.kind === 'pdf') d.view.find(''); } else if (d.kind === 'pdf') list = d.view.find(f.text).map((x) => ({ ...x, text: '' })); else if (d.kind === 'tex') {
        const re = pattern(); const look = (path, t) => { let line = 1; let from = 0; for (const m of t.matchAll(re)) { if (!m[0]) continue; if (list.length >= 5000) break; for (let k = t.indexOf('\n', from); k >= 0 && k < m.index; k = t.indexOf('\n', from)) { line += 1; from = k + 1; } const e = t.indexOf('\n', m.index); const lead = Math.max(from, m.index - 18); list.push({ path, line, from: m.index, to: m.index + m[0].length, before: t.slice(lead, m.index), hit: m[0].replace(/\n/g, '⏎'), after: t.slice(m.index + m[0].length, Math.max(m.index + m[0].length, Math.min(e < 0 ? t.length : e, m.index + m[0].length + 60))) }); } };
        look(d.path, d.view.text()); if (f.all) for (const [path, x] of app.project.texts) if (path !== d.path) look(path, x.text);
      }
    } catch { wrong = true; list = []; }
    if (d.kind === 'tex') d.view.find(f);
    found = { list, at: Math.min(at, list.length - 1), key, wrong }; return found;
  }
  function results() {
    const host = el.left.querySelector('.nav-find'); if (!host) return; const { list, at, wrong } = search();
    host.querySelector('.nav-count').textContent = wrong ? T('정규식이 올바르지 않습니다', 'The expression is not valid') : F().text ? `${T(`${list.length}곳`, `${list.length} found`)}${at >= 0 ? ` · ${at + 1}` : ''}` : '';
    let file = ''; host.querySelector('.nav-results').innerHTML = list.slice(0, 400).map((x, i) => { const head = F().all && x.path !== file ? `<p class="nav-file">${icon(fileIcon(x.path), 'icon tiny')}<span>${esc(x.path)}</span></p>` : ''; file = x.path; return `${head}<button type="button" class="nav-result ${i === at ? 'current' : ''}" data-found="${i}">${x.page === undefined ? `<small>${x.line}</small><span>${esc(x.before)}<mark>${esc(x.hit)}</mark>${esc(x.after)}</span>` : `<span>${T(`${x.page + 1}쪽`, `Page ${x.page + 1}`)}</span>`}</button>`; }).join('');
  }
  async function show(i) {
    const { list } = found; if (!list.length) return; found.at = (i + list.length) % list.length; const x = list[found.at];
    if (x.page !== undefined) app.doc.view.showFound(found.at); else if (x.path !== app.doc.path) { const keep = found; await app.openIn(app.project, x.path, { from: x.from, to: x.to, focus: false }); found = { ...keep, key: '' }; search(); const n = found.list.findIndex((y) => y.path === x.path && y.from === x.from); found.at = n; } else app.view.go({ from: x.from, to: x.to, focus: false, mark: false });
    results(); el.left.querySelector('.nav-result.current')?.scrollIntoView({ block: 'nearest' });
  }
  function findStep(dir) {
    if (!F().text) { app.find(false); return; } search(); if (!found.list.length) { app.notice(T(`"${F().text}"을(를) 찾지 못했습니다`, `"${F().text}" was not found`), 'warning'); return; }
    if (app.doc.kind === 'tex') { const s = app.view.cm.state.selection.main; const mine = found.list.map((x, i) => [x, i]).filter(([x]) => x.path === app.doc.path); const n = dir > 0 ? mine.find(([x]) => x.from >= s.to && !(x.from === s.from && x.to === s.to))?.[1] : mine.findLast(([x]) => x.to <= s.from)?.[1]; show(n ?? (dir > 0 ? (mine.length ? mine[mine.length - 1][1] + 1 : 0) : (mine.length ? mine[0][1] - 1 : -1))); return; }
    show(found.at + dir);
  }
  const swap = (hit) => { const f = F(); return f.regex ? hit.replace(new RegExp(pattern().source, pattern().flags.replace('g', '')), f.with) : f.with; };
  function replaceOne() { search(); const v = app.view; const s = v.cm.state.selection.main; const x = found.list.find((y) => y.path === app.doc.path && y.from === s.from && y.to === s.to); if (!x) { findStep(1); return; } const w = swap(v.cm.state.sliceDoc(x.from, x.to)); v.edits([{ from: x.from, to: x.to, insert: w }], x.from + w.length); findStep(1); }
  async function replaceAll() {
    search(); if (!F().text || found.wrong || !found.list.length) return; const by = new Map(); for (const x of found.list) { if (!by.has(x.path)) by.set(x.path, []); by.get(x.path).push(x); }
    if (by.size > 1 && await app.confirm({ title: T('모두 바꾸기', 'Replace all'), message: T(`파일 ${by.size}개의 ${found.list.length}곳을 바꿀까요?`, `Replace ${found.list.length} places in ${by.size} files?`), icon: 'replace', yes: T('바꾸기', 'Replace') }) !== 'yes') return;
    const n = found.list.length; for (const [path, l] of by) await app.editFile(app.project, path, (t) => l.map((x) => ({ from: x.from, to: x.to, insert: swap(t.slice(x.from, x.to)) }))); app.notice(T(`${n}곳을 바꿨습니다`, `${n} replaced`), 'success'); found.key = ''; results();
  }
  function focusFind(replace) { left(); const t = el.left.querySelector('#find-text'); if (t && t.value !== F().text) t.value = F().text; const x = replace ? el.left.querySelector('#find-with') ?? t : t; x?.focus(); x?.select(); results(); }

  // ───────────────────────── right
  function right() {
    if (app.focused) return; const list = RIGHT(); const tab = tabOf(list, app.settings.rightTab); const open = app.settings.rightOpen; el.right.dataset.next = `${app.doc.id}.${tab}`;
    if (!open) { put('right', sidePanel({ side: 'right', open, tabs: list, tab, glyph: 'panelRight' })); return; }
    if (tab === 'ai') { if (el.right.dataset.showing !== el.right.dataset.next || !el.right.querySelector('.ai-panel')) { html.right = ''; put('right', sidePanel({ side: 'right', open, tabs: list, tab, glyph: 'panelRight', body: '<div class="ai-panel"></div>' })); app.assistant?.mount(el.right.querySelector('.ai-panel')); } return; }
    put('right', sidePanel({ side: 'right', open, tabs: list, tab, glyph: 'panelRight', body: { item, sources, info }[tab]() }));
  }
  const cmds = (ids) => { const l = ids.filter((id) => app.commands[id] && usable(app, app.commands[id])); return l.length ? `<div class="insp-buttons compact">${l.map((id) => { const c = app.commands[id]; return `<button type="button" class="icon-button insp-cmd" data-command="${id}" title="${esc(c.label)}" aria-label="${esc(c.label)}">${icon(c.icon)}</button>`; }).join('')}</div>` : ''; };
  /** The properties of what the caret stands in, the innermost thing first. */
  function item() {
    fields = []; const list = app.items(); const off = app.view.readOnly;
    const field = (f) => {
      fields.push(f); const key = `p.${fields.length - 1}`;
      const c = f.type === 'toggle' ? toggle(key, f.value) : f.type === 'select' ? select(key, f.value, f.options) : f.type === 'number' ? num(key, f.value === '' ? NaN : f.value, f.min, f.max, f.step) : f.type === 'fact' ? `<span class="insp-value">${esc(f.value)}</span>` : f.long ? area(key, f.value, f.hint, 3) : text(key, f.value, f.hint);
      return row(f.icon, f.label, c, f.long ? '' : String(f.value).length > 24 ? String(f.value) : '');
    };
    if (!list.length) {
      const i = app.project.info(); const main = i.main; const at = app.view.caret();
      return `${section('pointer', T('선택한 것', 'Selection'), `${empty('objectProps', T('제목, 그림, 표, 수식, 목록, 참조 안에 커서를 두면 그 속성을 여기에서 고칠 수 있습니다', 'Put the caret into a heading, picture, table, formula, list or reference and change its properties here'))}`)}${section('position', T('커서', 'Caret'), [row('listNumber', T('줄', 'Line'), `<span class="insp-value">${at.line}</span>`), ...(app.view.hasSelection() ? [row('wordCount', T('고른 글자', 'Selected'), `<span class="insp-value">${app.view.selection().length.toLocaleString()}</span>`)] : [])].join(''))}${main ? '' : `<p class="insp-note">${T('조판할 .tex 파일이 없습니다', 'There is no .tex file to typeset')}</p>`}`;
    }
    return `<div class="${off ? 'locked' : ''}">${list.map((x) => section(x.icon, x.name, `${x.fields.map(field).join('')}${off ? '' : cmds(x.tools)}`)).join('')}</div>`;
  }
  function sources() {
    const i = app.project.info(); const f = sourceText.toLowerCase(); const list = i.sources.filter((s) => !f || `${s.key} ${Object.values(s.fields).join(' ')}`.toLowerCase().includes(f)); const can = app.mode === 'tex' && !app.view.readOnly;
    return `<div class="sources-panel"><label class="nav-field">${icon('search')}<input type="search" id="source-text" value="${esc(sourceText)}" placeholder="${T('저자, 제목, 연도', 'Author, title, year')}" spellcheck="false"/></label><div class="nav-find-tools">${small('addSource', 'add', T('문헌 추가', 'Add a source'), app.project.readOnly)}<span class="nav-count">${T(`${i.sources.length}개`, `${i.sources.length}`)}</span></div>
      ${list.length ? list.slice(0, 300).map((s) => `<div class="source-card ${s.used ? 'used' : ''}"><button type="button" class="source-main" data-cite="${esc(s.key)}" title="${esc(can ? T('눌러서 인용 넣기', 'Press to cite it') : s.key)}" ${can ? '' : 'disabled'}><b>${esc(s.fields.title ?? s.key)}</b><small>${esc([s.fields.author ?? s.fields.editor, s.fields.year ?? s.fields.date].filter(Boolean).join(' · '))}</small><code>${esc(s.key)}</code></button><span class="source-tools" data-align-column><button type="button" class="icon-button" data-source="${esc(s.key)}" title="${T('고치기', 'Edit')}" aria-label="${T('고치기', 'Edit')}">${icon('edit', 'icon tiny')}</button><button type="button" class="icon-button" data-source-go="${esc(s.key)}" title="${T('있는 곳으로', 'Go there')}" aria-label="${T('있는 곳으로', 'Go there')}">${icon('goTo', 'icon tiny')}</button></span></div>`).join('') : empty('database', i.sources.length ? T('맞는 문헌이 없습니다', 'No source fits') : T('문헌이 없습니다. + 를 눌러 추가하면 refs.bib 에 저장됩니다', 'No sources. Press + to add one; it is kept in refs.bib'))}</div>`;
  }
  const fact = (glyph, label, value) => row(glyph, label, `<span class="insp-value" title="${esc(value)}">${esc(value)}</span>`);
  const pairs = (list) => list.filter((x) => x[2] !== '' && x[2] !== undefined && x[2] !== null).map((x) => fact(...x)).join('');
  function info() {
    const d = app.doc; const p = app.project; const file = [['file', T('이름', 'Name'), d.name], ['folderOpen', T('자리', 'Place'), d.file ? native.dirOf(d.file) : p ? `${p.name}/${folderOf(d.path)}` : '']];
    if (d.kind === 'pdf') { const [w, h] = d.view.sizes[0] ?? [0, 0]; const mm = (v) => Math.round(v / 100 / 72 * 25.4); return section('pdfFile', 'PDF', pairs([...file, ['pagesPanel', T('쪽', 'Pages'), String(d.view.sizes.length)], ['paperSize', T('쪽 크기', 'Page size'), `${mm(w)} × ${mm(h)} mm`], ['saveAs', T('파일 크기', 'File size'), formatBytes(d.bytes.length)]])); }
    if (d.kind === 'image') return section('picture', T('그림', 'Picture'), pairs([...file, ['resizeWidth', T('크기', 'Size'), d.view.about()], ['saveAs', T('파일 크기', 'File size'), formatBytes(d.bytes.length)]]));
    const i = p.info(); const r = p.report; const own = p.own.engine ?? ''; const engines = [['', T('설정대로', 'As in the settings')], ['tectonic', T('내장 (Tectonic)', 'Built in (Tectonic)')], ...['pdflatex', 'xelatex', 'lualatex'].filter((e) => own === e || app.engines.some((x) => x.id === e)).map((e) => [e, { pdflatex: 'pdfLaTeX', xelatex: 'XeLaTeX', lualatex: 'LuaLaTeX' }[e]])]; const said_ = p.engineOf(i.main);
    const texs = p.files.filter((f) => /\.tex$/i.test(f.path)).map((f) => [f.path, f.path]);
    return `${section('docProps', T('문서', 'Document'), [pairs([['file', T('이 파일', 'This file'), d.path], ['template', T('종류', 'Class'), i.class]]), row('star', T('주 파일', 'Main file'), select('main', p.own.main ?? '', [['', `${T('자동', 'Found')}${i.main ? ` (${i.main})` : ''}`], ...texs])), row('speed', T('엔진', 'Engine'), select('engine', own, engines)), said_ ? fact('info', T('파일이 정한 엔진', 'Engine the file asks for'), said_) : ''].join(''))}
      ${i.packages.length ? section('embedObject', T(`패키지 (${i.packages.length})`, `Packages (${i.packages.length})`), `<div class="chips">${i.packages.map((x) => `<button type="button" class="chip" data-package="${esc(x.name)}" title="${esc(`${x.name}${x.more ? ` [${x.more}]` : ''} — ${x.file}:${x.line}`)}">${esc(x.name)}</button>`).join('')}</div>`) : ''}
      ${r ? section('play', T('마지막 조판', 'The last run'), pairs([['speed', T('걸린 시간', 'Time'), `${r.seconds.toFixed(1)} s`], ['console', T('엔진', 'Engine'), r.engine], ['refresh', T('실행 횟수', 'Runs'), String(r.runs ?? '')], ['pagesPanel', T('쪽', 'Pages'), p.pdf ? String(p.pdf.pages.length) : ''], ['clock', T('때', 'When'), new Date(r.time).toLocaleTimeString(getLanguage())], ['downloads', T('설치한 패키지', 'Installed'), (r.installed ?? []).join(', ')]])) : ''}`;
  }

  // ───────────────────────── bottom
  function bottom() {
    if (app.focused) return; const list = BOTTOM(); const tab = tabOf(list, app.settings.bottomTab); const open = app.settings.bottomOpen; el.bottom.dataset.next = `${app.doc.id}.${tab}`;
    put('bottom', bottomPanel({ open, tabs: list, tab, body: open ? { problems, log, history, stats }[tab]() : '' })); if (tab === 'log') { const b = el.bottom.querySelector('.panel-body'); if (b) b.scrollTop = b.scrollHeight; }
  }
  let wrong = []; let wrongAt = -1;
  function problems() {
    wrong = app.problems(); if (!wrong.length) return bottomEmpty(app.project.report ? T('문제가 없습니다', 'There are no problems') : T('찾은 문제가 없습니다. 조판하면(F5) 엔진이 찾은 문제도 나옵니다', 'Nothing found. Typeset (F5) to see what the engine finds, too'));
    return `<div class="bottom-list problem-list">${wrong.map((x, i) => `<div class="bottom-item ${x.level} ${i === wrongAt ? 'current' : ''}"><button type="button" class="bottom-go" data-problem="${i}" title="${esc(x.more || x.text)}">${icon({ error: 'error', warning: 'warning' }[x.level] ?? 'info')}<span class="bottom-text">${esc(x.text)}</span><span class="bottom-tag">${x.file ? `${esc(x.file)}${x.line ? `:${x.line}` : ''}` : ''}</span></button>${x.wanted ? `<button type="button" class="small-button" data-wanted="${esc(x.wanted)}">${icon('downloads')}<span>${T('패키지 설치', 'Install')}</span></button>` : ''}${x.code === 'no_source' ? `<button type="button" class="small-button" data-do="addSource">${icon('add')}<span>${T('문헌 추가', 'Add')}</span></button>` : ''}</div>`).join('')}</div>`;
  }
  async function goProblem(i) { wrongAt = i; const x = wrong[i]; if (!x) return; if (x.file && app.project.has(x.file)) await app.openIn(app.project, x.file, x.from !== undefined ? { from: x.from, to: x.to } : { line: Math.max(1, x.line || 1) }); bottom(); }
  function nextProblem(dir) { wrong = app.problems().filter((x) => x.level !== 'info'); if (!wrong.length) { app.notice(T('문제가 없습니다', 'There are no problems'), 'success'); return; } app.panel('bottom', 'problems'); wrongAt = (wrongAt + dir + wrong.length) % wrong.length; goProblem(wrongAt).catch((error) => app.failed(error)); }
  function log() {
    const r = app.project.report; const own = app.log.filter((x) => x.what === 'error').slice(-5); if (!r && !own.length) return bottomEmpty(T('조판하면(F5) 엔진의 기록이 여기에 나옵니다', 'Typeset (F5) and the log of the engine is shown here'));
    return `${r ? `<pre class="tex-log selectable">${esc(r.log.length > 400000 ? `…\n${r.log.slice(-400000)}` : r.log).split('\n').map((l) => (/^!|^error/.test(l) ? `<b class="error">${l}</b>` : /[Ww]arning/.test(l) ? `<b class="warning">${l}</b>` : l)).join('\n')}</pre>` : ''}${own.map((x) => `<div class="bottom-item error">${icon('error')}<span class="bottom-num">${new Date(x.time).toLocaleTimeString(getLanguage(), { hour12: false })}</span><span class="bottom-text">${esc(said({ message: x.detail }))}</span></div>`).join('')}`;
  }
  const when = (t) => new Date(t).toLocaleString(getLanguage() === 'ko' ? 'ko-KR' : 'en-GB', { dateStyle: 'medium', timeStyle: 'medium' });
  function history() {
    const d = app.doc; const p = app.project; const key = `${p.root}|${d.path}|${d.time ?? ''}|${p.files.length}`;
    if (past.key !== key) { past = { key, list: null, gone: null }; Promise.all([p.ask('versions', { path: d.path }), p.ask('removed')]).then(([a, b]) => { if (past.key === key) { past.list = a.value; past.gone = b.value; if (app.settings.bottomTab === 'history') bottom(); } }).catch(() => { if (past.key === key) { past.list = []; past.gone = []; bottom(); } }); }
    if (!past.list) return bottomEmpty(T('읽는 중…', 'Reading…')); if (!past.list.length && !past.gone.length) return bottomEmpty(T('저장할 때마다 이전 내용이 여기에 남습니다', 'What was there before each save is kept here'));
    const off = p.readOnly; const act = (attr, glyph, name) => `<button type="button" class="small-button" ${attr} ${off ? 'disabled' : ''}>${icon(glyph)}<span>${esc(name)}</span></button>`;
    return `<div class="bottom-list">${past.list.map((v) => `<div class="bottom-item"><button type="button" class="bottom-go" data-version="${v.time}">${icon('clock')}<span class="bottom-text">${esc(when(v.time))}</span><span class="bottom-tag">${formatBytes(v.size)}</span></button></div>`).join('')}${past.gone.map((g) => `<div class="bottom-item">${icon('trash')}<span class="bottom-text">${esc(`${T('지운 파일', 'Deleted')}: ${g.path}`)}</span><span class="bottom-tag">${esc(when(g.time))}</span>${act(`data-restore="${g.time}"`, 'undo', T('되살리기', 'Bring back'))}</div>`).join('')}</div>`;
  }
  async function compare(time) {
    const d = app.doc; const { data } = await app.project.ask('version', { path: d.path, time }); const old = new TextDecoder().decode(data).replace(/\r\n?/g, '\n'); const r = await openWindow('versions', { name: d.path, when: when(time), diff: call('diff', { before: old, after: d.view.text() }), readOnly: d.view.readOnly });
    if (r?.restore) { d.view.replace(old); app.notice(T('이전 내용으로 되돌렸습니다. 되돌리기(Ctrl+Z)로 취소할 수 있습니다', 'The earlier text is back; undo (Ctrl+Z) takes it away again'), 'success'); }
  }
  function stats() {
    const d = app.doc; const cell = (glyph, name, value) => `<span class="bottom-stat">${icon(glyph)}<span class="bottom-stat-name">${esc(name)}</span><b>${typeof value === 'number' ? value.toLocaleString() : esc(value)}</b></span>`; let l;
    if (d.kind === 'pdf') { const w = call('count', { text: d.view.text() }); l = [['pagesPanel', T('쪽', 'Pages'), d.view.sizes.length], ['wordCount', T('낱말', 'Words'), w.words], ['letterShape', T('글자', 'Letters'), w.letters], ['saveAs', T('크기', 'Size'), formatBytes(d.bytes.length)]]; } else if (d.kind === 'image') l = [['picture', T('그림', 'Picture'), d.view.about()], ['saveAs', T('크기', 'Size'), formatBytes(d.bytes.length)]];
    else {
      const all = app.mode === 'tex' && app.project.info().main; const c = call('count', { text: all ? app.wholeText() : d.view.text() });
      l = [['wordCount', T('낱말', 'Words'), c.words], ['letterShape', T('글자', 'Letters'), c.letters], ['fontWidth', T('공백 빼고', 'Without spaces'), c.letters_no_space], ['language', T('한글', 'Hangul'), c.hangul], ['listNumber', T('줄', 'Lines'), c.lines], ...(app.mode === 'tex' ? [['heading', T('제목', 'Headings'), c.heads], ['equation', T('글 안의 수식', 'Formulas in the text'), c.inline], ['displayMath', T('따로 놓은 수식', 'Formulas on their own'), c.display], ['picture', T('그림', 'Figures'), c.figures], ['table', T('표', 'Tables'), c.tables], ['mergeField', T('인용', 'Citations'), c.cites], ['pagesPanel', T('쪽', 'Pages'), app.project.pdf?.pages.length ?? '—']] : [])];
    }
    return `<div class="bottom-stats">${l.map((x) => cell(...x)).join('')}</div>`;
  }

  // ───────────────────────── events
  const DO = {
    newFile: () => app.newFile(chosenDir()), takeFiles: async () => { const l = await native.chooseFiles([]); if (l.length) await takeFiles(l, picked); }, renameFile: () => renameFile(picked), dropFile: () => dropFile(picked), mainFile: () => app.setMain(picked), freshen: () => app.freshen(), addSource: () => app.source(),
  };
  function click(side, event) {
    const at = (q) => event.target.closest(q); let x; const go = (p) => Promise.resolve(p).catch((error) => app.failed(error));
    if ((x = at('[data-panel-tab], [data-panel-open]'))) { const [s, tab] = (x.dataset.panelTab ?? x.dataset.panelOpen).split(':'); app.panel(s, tab); if (tab === 'find') focusFind(false); return; }
    if ((x = at('[data-panel-fold]'))) { const k = `${x.dataset.panelFold}Open`; app.set({ [k]: !app.settings[k] }); return; }
    if ((x = at('[data-group]'))) { const id = x.dataset.group; if (!folded.delete(id)) folded.add(id); localStorage.setItem('mylatex.folded', JSON.stringify([...folded].slice(-300))); left(); return; }
    if ((x = at('[data-sign]'))) { const [id, i] = x.dataset.sign.split(':'); app.sign(SIGNS.find((g) => g[0] === id)[3][Number(i)]); return; }
    if ((x = at('[data-ref]'))) { if (app.view.readOnly) return; const l = app.project.info().labels.find((y) => y.name === x.dataset.ref); const it = app.items().find((i) => i.icon === 'crossRef'); if (it) app.apply(it.fields[0].set(l.name)); else app.view.insert(`${/^(equation|align|gather|multline)/.test(l.kind) ? '\\eqref' : '\\ref'}{${l.name}}`); if (/^(equation|align|gather|multline)/.test(l.kind)) app.need('amsmath'); return; }
    if ((x = at('[data-at]'))) { const h = heads[Number(x.dataset.at)]; if (h) go(app.openIn(app.project, h.file, h.from !== undefined ? { from: h.from } : { line: h.line })); return; }
    if ((x = at('[data-file]'))) { picked = x.dataset.file; if (x.dataset.dir !== undefined) { const id = `f.${picked}`; if (!folded.delete(id)) folded.add(id); left(); } else if (isText(picked) || native.isPicture(picked) || /\.(pdf|ps|eps)$/i.test(picked)) go(app.openIn(app.project, picked)); else left(); return; }
    if ((x = at('[data-do]'))) { go(DO[x.dataset.do]()); return; }
    if ((x = at('[data-page]'))) { pdf()?.view?.showPage(Number(x.dataset.page)); scrolled(); return; }
    if ((x = at('[data-find-opt]'))) { const f = F(); const k = x.dataset.findOpt; f[k] = !f[k]; x.classList.toggle('active', f[k]); x.setAttribute('aria-pressed', f[k]); results(); return; }
    if ((x = at('[data-find]'))) { go({ prev: () => findStep(-1), next: () => findStep(1), one: replaceOne, every: replaceAll }[x.dataset.find]()); return; }
    if ((x = at('[data-found]'))) { go(show(Number(x.dataset.found))); return; }
    if ((x = at('[data-cite]'))) { app.cite(x.dataset.cite); return; }
    if ((x = at('[data-source], [data-source-go]'))) { const s = app.project.info().sources.find((y) => y.key === (x.dataset.source ?? x.dataset.sourceGo)); if (s) go(x.dataset.source ? app.source(s) : app.openIn(app.project, s.file, { from: s.from })); return; }
    if ((x = at('[data-package]'))) { app.settingsWindow('packages', x.dataset.package); return; }
    if ((x = at('[data-problem]'))) { go(goProblem(Number(x.dataset.problem))); return; }
    if ((x = at('[data-wanted]'))) { x.disabled = true; go(install(x.dataset.wanted)); return; }
    if ((x = at('[data-version]'))) { go(compare(Number(x.dataset.version))); return; }
    if ((x = at('[data-restore]'))) go(app.project.ask('restore', { time: Number(x.dataset.restore) }).then(() => { past.key = ''; return app.freshen(); }));
  }
  /** Installs the package that has a file, and typesets again. */
  async function install(file) {
    app.notice(T(`${file} 이(가) 든 패키지를 찾는 중`, `Looking for the package of ${file}`)); const owner = await desk('package_owner', { file }); const name = owner?.name ?? owner;
    if (!name) { app.settingsWindow('packages', file.replace(/\.[^.]+$/, '')); return; } await desk('package_install', { name }); app.notice(T(`${name} 패키지를 설치했습니다`, `${name} was installed`), 'success'); await app.build();
  }
  function changed_(side, event) {
    const x = event.target; const key = x.dataset.f; if (!key) return;
    if (key === 'main') { app.project.choose({ main: x.value || undefined }); app.render(); return; } if (key === 'engine') { app.project.choose({ engine: x.value || undefined }); right(); return; }
    if (key.startsWith('p.')) { const f = fields[Number(key.slice(2))]; if (!f?.set) return; const v = x.type === 'checkbox' ? x.checked : x.type === 'number' ? (x.value === '' ? null : Number(x.value)) : x.value; if (v === f.value) return; x.dataset.done = '1'; app.apply(f.set(v)); html.right = ''; changed('edit'); }
  }
  function typed(event) {
    const x = event.target; if (x.id === 'find-text') { F().text = x.value; clearTimeout(typed.late); typed.late = setTimeout(results, 120); } if (x.id === 'find-with') F().with = x.value;
    const keep = (side, id, fn) => { clearTimeout(typed.late); typed.late = setTimeout(() => { const at = x.selectionStart; x.dataset.done = '1'; fn(); const y = el[side].querySelector(id); if (y && y !== x) { y.focus(); y.setSelectionRange(at, at); } else delete x.dataset.done; }, 150); };
    if (x.id === 'ref-filter') keep('left', '#ref-filter', () => { drawn.refs = x.value.toLowerCase(); left(); }); if (x.id === 'source-text') keep('right', '#source-text', () => { sourceText = x.value; right(); });
  }
  function keys(event) {
    const x = event.target;
    if (x.id === 'find-text' || x.id === 'find-with') { if (event.key === 'Enter') { event.preventDefault(); if (x.id === 'find-with' && !event.shiftKey) replaceOne(); else findStep(event.shiftKey ? -1 : 1); } if (event.key === 'Escape') { event.preventDefault(); app.doc.view.focus(); } return; }
    if (x.matches('[data-file]')) { const act = { F2: () => renameFile(x.dataset.file), Delete: () => dropFile(x.dataset.file) }[event.key]; if (act) { event.preventDefault(); event.stopPropagation(); act().catch((error) => app.failed(error)); } return; }
    if (event.key === 'Enter' && x.matches('input[data-f]')) x.blur(); if (event.key === 'Escape' && x.matches('input, textarea, select')) { event.preventDefault(); html.right = ''; x.dataset.done = '1'; right(); app.doc.view.focus(); }
  }
  return { mount, render, changed, filesChanged, scrolled, focusFind, findStep, nextProblem, takeFiles, FIELDS };
}
