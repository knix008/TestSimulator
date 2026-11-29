// The tool windows (each an OS window of its own, `popup-<kind>`; a frame on the web): find and replace, find in
// files, go to, project symbols, projects, compare, folder compare, sort, columns, encoding, statistics, the
// character map, checksums, macros, scripts, user tools, smart rename, snippets, and `form` — the general dialog
// the main window fills with fields.
//
// A tool never touches documents itself: it asks the main window (`call(op, args)` → action "tool" → src/tools/host.js
// → reply "tool-reply"), because on the web a popup is a separate page with its own core.
import { EXTRA_PER_PAGE, EXTRA_SIZES, NOT_MINE, extraBodies, extraClick, extraField, extraRowClick, extraState } from './toolwin-extra.js';
import { icon } from '../icons.js';
import { encIcon } from '../icons-enc.js';
import { ueRegex } from '../domain/wordfile.js';
import { t } from '../i18n.js';

export const TOOL_SIZES = {
  form: { width: 560, height: 300 },
  find: { width: 720, height: 560 },
  findfiles: { width: 820, height: 640 },
  goto: { width: 480, height: 300 },
  symbols: { width: 920, height: 660 },
  project: { width: 900, height: 640 },
  compare: { width: 700, height: 470 },
  foldercompare: { width: 980, height: 700 },
  sort: { width: 620, height: 540 },
  columns: { width: 620, height: 500 },
  encoding: { width: 660, height: 540 },
  stats: { width: 560, height: 560 },
  charmap: { width: 860, height: 640 },
  hash: { width: 760, height: 470 },
  macros: { width: 900, height: 640 },
  script: { width: 1000, height: 740 },
  usertools: { width: 960, height: 680 },
  rename: { width: 840, height: 620 },
  snippets: { width: 940, height: 660 },
  ...EXTRA_SIZES,
};
export const TOOL_KINDS = Object.keys(TOOL_SIZES);

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const PER_PAGE = { symbols: 14, project: 8, macros: 9, rename: 10, snippets: 10, usertools: 9, folders: 13, charmap: 1, ...EXTRA_PER_PAGE };

let ctx = null;
const st = {};
let seq = 0;
const waiting = new Map();
let bound = false;

/** Asks the main window (src/tools/host.js) to do `op`. */
function call(op, args = {}) {
  seq += 1;
  const id = seq;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    ctx.action('tool', { tool: ctx.kind, op, args, seq: id });
    setTimeout(() => { if (waiting.has(id)) { waiting.delete(id); reject(new Error(t('tool.timeout'))); } }, 600_000);
  });
}

/** A message from the main window for this tool. */
export function toolHostMessage(message) {
  if (message?.type === 'tool-reply') {
    const w = waiting.get(message.seq);
    if (!w) return true;
    waiting.delete(message.seq);
    if (message.error) w.reject(new Error(message.error)); else w.resolve(message.result);
    return true;
  }
  return false;
}

const busy = (on) => { st.busy = on; ctx.root.querySelector('.popup')?.classList.toggle('busy', on); };
async function guarded(work) {
  busy(true);
  st.error = '';
  try { return await work(); } catch (error) { st.error = String(error?.message ?? error); draw(); return null; } finally { busy(false); }
}

function pager(name, items) {
  const per = PER_PAGE[name] ?? 12;
  const pages = Math.max(1, Math.ceil(items.length / per));
  const page = Math.min(pages - 1, st.page?.[name] ?? 0);
  st.page = { ...(st.page ?? {}), [name]: page };
  const nav = pages > 1 ? `<span class="pager"><button class="icon-button" data-tw-page="${name}:-1" ${page ? '' : 'disabled'} title="${esc(t('common.prevPage'))}" aria-label="${esc(t('common.prevPage'))}">${icon('chevronLeft')}</button><span>${page + 1} / ${pages}</span><button class="icon-button" data-tw-page="${name}:1" ${page < pages - 1 ? '' : 'disabled'} title="${esc(t('common.nextPage'))}" aria-label="${esc(t('common.nextPage'))}">${icon('chevronRight')}</button></span>` : '';
  return [items.slice(page * per, (page + 1) * per), nav, page * per];
}

const sel = (key, options, current, label, glyph = '') => `<select data-tw="${key}" ${glyph ? `data-icon="${glyph}"` : ''} title="${esc(label)}" aria-label="${esc(label)}">${options.map(([v, l, g]) => `<option value="${esc(v)}" ${g ? `data-icon="${g}"` : ''} ${String(v) === String(current) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
const check = (key, label, on, glyph = '') => `<label class="tw-check" title="${esc(label)}"><input type="checkbox" data-tw="${key}" ${on ? 'checked' : ''} />${glyph ? icon(glyph) : ''}<span>${esc(label)}</span></label>`;
const input = (key, value, placeholder, extra = '') => `<input type="text" data-tw="${key}" value="${esc(value ?? '')}" placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}" spellcheck="false" ${extra} />`;
const area = (key, value, placeholder, rows = 8, extra = '') => `<textarea data-tw="${key}" rows="${rows}" placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}" spellcheck="false" ${extra}>${esc(value ?? '')}</textarea>`;
const btn = (action, label, glyph, cls = '', extra = '') => `<button class="button ${cls}" data-tw-act="${action}" title="${esc(label)}" ${extra}>${icon(glyph)}<span>${esc(label)}</span></button>`;
const seg = (key, options, current) => `<span class="segmented">${options.map(([v, l, g]) => `<button class="segment ${String(v) === String(current) ? 'active' : ''}" data-tw-set="${key}" data-value="${esc(v)}" title="${esc(l)}">${g ? icon(g) : ''}<span>${esc(l)}</span></button>`).join('')}</span>`;
const row = (glyph, label, control) => `<div class="row" title="${esc(label)}"><span class="row-label">${icon(glyph)}<span>${esc(label)}</span></span><span class="row-control">${control}</span></div>`;
const errorLine = () => (st.error ? `<div class="tw-error">${icon('error')}<span>${esc(st.error)}</span></div>` : '');
const status = (s) => (s ? `<div class="tw-status">${icon('check')}<span>${esc(s)}</span></div>` : '');
const datalist = (id, items) => `<datalist id="${id}">${(items ?? []).map((x) => `<option value="${esc(x)}"></option>`).join('')}</datalist>`;

function draw() {
  if (!ctx) return;
  const body = BODIES[ctx.kind]();
  const focus = document.activeElement?.dataset?.tw;
  const caretPos = document.activeElement?.selectionStart;
  const scrollers = [...ctx.root.querySelectorAll('[data-keep-scroll]')].map((el) => [el.dataset.keepScroll, el.scrollTop]);
  ctx.root.innerHTML = ctx.frame({ glyph: body.icon, title: body.title, body: `<div class="tw tw-${ctx.kind}">${body.html}</div>`, foot: body.foot ?? `<span class="grow"></span>${ctx.button('close', t('common.close'), 'close')}` });
  for (const [k, top] of scrollers) { const el = ctx.root.querySelector(`[data-keep-scroll="${k}"]`); if (el) el.scrollTop = top; }
  if (focus) { const el = ctx.root.querySelector(`[data-tw="${focus}"]`); if (el) { el.focus(); try { if (caretPos != null) el.setSelectionRange(caretPos, caretPos); } catch { /* not text */ } } }
  if (['form', 'goto', 'compare'].includes(ctx.kind)) ctx.fitHeight();
  ctx.ready();
}

// ───────── form (general dialog)

function formBody() {
  const p = ctx.params;
  st.values ??= Object.fromEntries((p.fields ?? []).filter((f) => f.key).map((f) => [f.key, f.value ?? (f.type === 'check' ? false : '')]));
  const v = st.values;
  const fieldHtml = (f) => {
    if (f.when && !Object.entries(f.when).every(([k, want]) => (Array.isArray(want) ? want.includes(v[k]) : v[k] === want))) return '';
    const label = `<span class="row-label">${icon(f.icon ?? 'edit')}<span>${esc(f.label)}</span></span>`;
    if (f.type === 'check') return `<label class="tw-check" title="${esc(f.label)}"><input type="checkbox" data-tw-field="${f.key}" ${v[f.key] ? 'checked' : ''} /><span>${esc(f.label)}</span></label>`;
    let control;
    if (f.type === 'select') control = `<select data-tw-field="${f.key}" ${f.icon ? `data-icon="${f.icon}"` : ''} aria-label="${esc(f.label)}">${f.options.map(([val, l, g]) => `<option value="${esc(val)}" ${g ? `data-icon="${g}"` : ''} ${String(val) === String(v[f.key]) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
    else if (f.type === 'segmented') control = `<span class="segmented">${f.options.map(([val, l]) => `<button class="segment ${String(val) === String(v[f.key]) ? 'active' : ''}" data-tw-seg="${f.key}" data-value="${esc(val)}" title="${esc(l)}">${esc(l)}</button>`).join('')}</span>`;
    else if (f.type === 'password') control = `<input type="password" data-tw-field="${f.key}" value="${esc(v[f.key])}" autocomplete="off" aria-label="${esc(f.label)}" data-autofocus />`;
    else if (f.type === 'textarea') control = `<textarea data-tw-field="${f.key}" rows="${f.rows ?? 4}" spellcheck="false">${esc(v[f.key])}</textarea>`;
    else control = `<input type="text" data-tw-field="${f.key}" value="${esc(v[f.key])}" placeholder="${esc(f.placeholder ?? '')}" spellcheck="false" aria-label="${esc(f.label)}" data-autofocus />`;
    return `<div class="row" title="${esc(f.hint ?? f.label)}">${label}<span class="row-control">${control}</span></div>`;
  };
  const html = `${p.message ? `<p class="tw-message">${esc(p.message)}</p>` : ''}<div class="tw-rows">${(p.fields ?? []).map(fieldHtml).join('')}</div>${errorLine()}`;
  const foot = `<span class="grow"></span>${ctx.button('close', t('common.cancel'), 'cancel')}${btn('form-ok', p.okLabel ?? t('common.ok'), p.okIcon ?? 'check', 'primary')}`;
  return { icon: p.icon ?? 'edit', title: p.title ?? '', html, foot };
}

// ───────── find and replace (UltraEdit)

function findState() {
  const p = ctx.params;
  const s = ctx.settings;
  st.find ??= { value: p.value ?? s.searchHistory?.[0] ?? '', replacement: s.replaceHistory?.[0] ?? '', caseSensitive: s.searchCase, wholeWord: s.searchWord, regex: s.searchRegex, wrap: s.searchWrap !== false, inSelection: false, replace: Boolean(p.replace) };
  return st.find;
}
// UltraEdit's own regular expressions (% ^ ? * + ++ [~ ] ^( ^) ^{ ^}) are turned into Perl-style ones first
const patternOf = (f) => ({ value: f.regex && f.ueSyntax ? ueRegex(f.value) : f.value, regex: Boolean(f.regex), caseSensitive: Boolean(f.caseSensitive), wholeWord: Boolean(f.wholeWord) });

function findBody() {
  const f = findState();
  const opts = `<div class="tw-line wrap">${check('caseSensitive', t('find.case'), f.caseSensitive, 'caseSensitive')}${check('wholeWord', t('find.word'), f.wholeWord, 'wholeWord')}${check('regex', t('find.regex'), f.regex, 'regex')}${f.regex ? check('ueSyntax', t('find.ueSyntax'), f.ueSyntax, 'findUeSyntax') : ''}${check('wrap', t('find.wrap'), f.wrap, 'findWrap')}${check('inSelection', t('find.inSelection'), f.inSelection, 'findInSelection')}</div>`;
  const html = `${seg('replace', [[false, t('tool.find'), 'search'], [true, t('action.replace'), 'replace']], f.replace)}
    ${row('findWhat', t('find.what'), `${input('value', f.value, t('find.what'), 'list="fh" data-autofocus')}${datalist('fh', ctx.settings.searchHistory)}`)}
    ${f.replace ? row('findWith', t('find.with'), `${input('replacement', f.replacement, t('find.with'), 'list="rh"')}${datalist('rh', ctx.settings.replaceHistory)}`) : ''}
    ${opts}
    ${f.regex ? `<p class="tw-message muted">${icon('info')} ${esc(t('find.regexHelp'))}</p>` : ''}
    <div class="tw-line">${btn('find-prev', t('action.findPrev'), 'findPrev')}${btn('find-next', t('action.findNext'), 'findNext', 'primary')}${btn('find-count', t('find.countBtn'), 'findCount')}${btn('find-mark', t('find.markAll'), 'findMarkAll')}${btn('find-all', t('find.listAll'), 'searchResults')}${btn('find-select', t('find.selectAll'), 'selectAllMatches')}</div>
    ${f.replace ? `<div class="tw-line">${btn('replace-one', t('find.replaceOne'), 'replace')}${btn('replace-all', t('find.replaceAll'), 'replaceAll', 'danger')}</div>` : ''}
    <div class="tw-line">${btn('find-clear', t('find.clearMarks'), 'clear')}<span class="grow"></span>${btn('open-fif', t('tool.findfiles'), 'findInFiles')}</div>
    ${status(st.status)}${errorLine()}`;
  return f.replace ? { icon: 'replace', title: t('action.replace'), html } : { icon: 'search', title: t('tool.find'), html };
}

// ───────── find in files

function fifState() {
  const p = ctx.params;
  const s = ctx.settings;
  st.fif ??= { value: p.value ?? s.searchHistory?.[0] ?? '', replacement: s.replaceHistory?.[0] ?? '', caseSensitive: s.searchCase, wholeWord: s.searchWord, regex: s.searchRegex, scope: p.scope ?? 'project', folder: p.folder ?? '', include: s.fifInclude ?? '', exclude: s.fifExclude ?? '', replace: Boolean(p.replace), backup: true };
  return st.fif;
}

function fifBody() {
  const f = fifState();
  const scopes = [['project', t('fif.project'), 'project'], ['open', t('fif.open'), 'filesList'], ...(ctx.desktop ? [['folder', t('fif.folder'), 'folder']] : [])];
  const html = `${seg('replace', [[false, t('tool.findfiles'), 'findInFiles'], [true, t('action.replaceInFiles'), 'replaceInFiles']], f.replace)}
    ${row('findWhat', t('find.what'), `${input('value', f.value, t('find.what'), 'list="fh" data-autofocus')}${datalist('fh', ctx.settings.searchHistory)}`)}
    ${f.replace ? row('findWith', t('find.with'), input('replacement', f.replacement, t('find.with'))) : ''}
    ${row('fifScope', t('fif.scope'), seg('scope', scopes, f.scope))}
    ${f.scope === 'folder' ? row('folder', t('fif.folder'), `${input('folder', f.folder, t('fif.folderHint'))}${btn('fif-pick', t('fif.browse'), 'browseFolder', 'small')}`) : ''}
    ${f.scope !== 'open' ? `${row('filter', t('fif.include'), input('include', f.include, t('fif.includeHint')))}${row('filterClear', t('fif.exclude'), input('exclude', f.exclude, t('fif.excludeHint')))}` : ''}
    <div class="tw-line wrap">${check('caseSensitive', t('find.case'), f.caseSensitive, 'caseSensitive')}${check('wholeWord', t('find.word'), f.wholeWord, 'wholeWord')}${check('regex', t('find.regex'), f.regex, 'regex')}${f.regex ? check('ueSyntax', t('find.ueSyntax'), f.ueSyntax, 'findUeSyntax') : ''}${f.replace && ctx.desktop ? check('backup', t('fif.backup'), f.backup, 'backup') : ''}</div>
    <p class="tw-message muted">${icon('info')} ${esc(t(ctx.desktop ? 'fif.hint' : 'fif.hintWeb'))}</p>
    <div class="tw-line"><span class="grow"></span>${f.replace ? btn('rif-run', t('find.replaceAll'), 'replaceAll', 'danger') : btn('fif-run', t('fif.run'), 'findInFiles', 'primary')}</div>
    ${status(st.status)}${errorLine()}`;
  return f.replace ? { icon: 'replaceInFiles', title: t('action.replaceInFiles'), html } : { icon: 'findInFiles', title: t('tool.findfiles'), html };
}

// ───────── go to

function gotoBody() {
  st.goto ??= { value: '', mode: 'line', info: null, loaded: false };
  const g = st.goto;
  if (!g.loaded) { g.loaded = true; call('gotoInfo').then((info) => { g.info = info; draw(); }).catch(() => {}); }
  const info = g.info;
  const hex = info?.kind === 'hex';
  const hint = hex ? t('goto.offsetHint', { n: info.length.toLocaleString() }) : info ? t('goto.lineHint', { line: info.line, lines: info.lines.toLocaleString() }) : '';
  const [fieldGlyph, fieldKey] = hex || g.mode !== 'line' ? ['gotoOffset', 'goto.offset'] : ['gotoLineCol', 'goto.lineCol'];
  const html = `${hex ? '' : row('gotoMode', t('goto.mode'), seg('mode', [['line', t('goto.line'), 'gotoLine'], ['offset', t('goto.offset'), 'gotoOffset']], g.mode))}
    ${row(fieldGlyph, t(fieldKey), input('value', g.value, hint, 'data-autofocus'))}
    <p class="tw-message muted">${icon('info')} ${esc(hint)}</p>${errorLine()}`;
  return { icon: 'goto', title: t('tool.goto'), html, foot: `<span class="grow"></span>${ctx.button('close', t('common.cancel'), 'cancel')}${btn('goto-run', t('goto.go'), 'goto', 'primary')}` };
}

// ───────── project symbols (Source Insight "browse project symbols")

function symbolsBody() {
  st.sym ??= { query: ctx.params.query ?? '', kind: '', path: '', items: null, total: 0, kinds: null };
  const g = st.sym;
  if (!g.kinds) { g.kinds = []; call('kinds').then((k) => { g.kinds = k; draw(); }).catch(() => {}); }
  if (!g.items && !g.loading) { g.loading = true; runSymbols(); }
  const [items, nav] = pager('symbols', g.items ?? []);
  const rows = items.map((s, i) => `<tr data-tw-sym="${(st.page.symbols ?? 0) * PER_PAGE.symbols + i}" title="${esc(s.signature)}"><td>${icon(symIcon(s.kind))}<b>${esc(s.name)}</b></td><td class="muted">${esc(t(`kind.${s.kind}`, null, s.kind))}</td><td class="muted">${esc(s.parent ?? '')}</td><td class="path">${esc(String(s.path).split('/').slice(-2).join('/'))}:${s.line}</td></tr>`).join('');
  const html = `<div class="tw-line">${input('query', g.query, t('symbols.searchHint'), 'data-autofocus')}${sel('kind', [['', t('symbols.allKinds'), 'symbolsKind'], ...(g.kinds ?? []).map((k) => [k, t(`kind.${k}`, null, k), symIcon(k)])], g.kind, t('symbols.kind'), 'symbolsKind')}${input('path', g.path, t('symbols.pathFilter'))}</div>
    <div class="tw-line"><span class="muted">${esc(g.items ? t('symbols.found', { n: g.total.toLocaleString() }) : t('relations.loading'))}</span><span class="grow"></span>${nav}</div>
    <table class="tw-table sym-table"><thead><tr><th>${esc(t('symbols.name'))}</th><th>${esc(t('symbols.kind'))}</th><th>${esc(t('symbols.parent'))}</th><th>${esc(t('symbols.where'))}</th></tr></thead><tbody>${rows || `<tr><td colspan="4" class="muted">${esc(t('symbols.noneFound'))}</td></tr>`}</tbody></table>${errorLine()}`;
  return { icon: 'symbolBrowse', title: t('tool.symbols'), html };
}
const SYM = { function: 'symFunction', method: 'symMethod', prototype: 'symPrototype', class: 'symClass', struct: 'symStruct', union: 'symStruct', enum: 'symEnum', enumerator: 'symEnumMember', interface: 'symInterface', trait: 'symInterface', impl: 'symImpl', namespace: 'symNamespace', module: 'symNamespace', package: 'symNamespace', macro: 'symMacro', typedef: 'symTypedef', variable: 'symVariable', constant: 'symConstant', field: 'symField', property: 'symProperty' };
const symIcon = (k) => SYM[k] ?? 'symVariable';
let symTimer = 0;
async function runSymbols() {
  const g = st.sym;
  const r = await guarded(() => call('symbolSearch', { query: g.query, kinds: g.kind ? [g.kind] : [], path: g.path, limit: 2000 }));
  g.loading = false;
  if (r) { g.items = r.items; g.total = r.total; st.page = { ...(st.page ?? {}), symbols: 0 }; }
  draw();
}

// ───────── projects

function projectBody() {
  st.proj ??= { data: null, name: '', roots: '', include: '', exclude: '', editing: null };
  const g = st.proj;
  if (!g.data && !g.loading) { g.loading = true; call('projects').then((d) => { g.data = d; g.loading = false; if (!g.exclude) { g.include = d.defaults.include; g.exclude = d.defaults.exclude; } draw(); }).catch((e) => { st.error = e.message; draw(); }); }
  const d = g.data;
  const [items, nav] = pager('project', d?.list ?? []);
  const list = items.map((p) => `<div class="tw-item ${d.current?.id === p.id ? 'active' : ''}"><div class="tw-item-head">${icon('project')}<b>${esc(p.name)}</b>${d.current?.id === p.id ? `<span class="badge ok">${esc(t('project.openNow'))}</span>` : ''}<span class="grow"></span>
    ${btn(`proj-open:${p.id}`, t('project.openBtn'), 'project', 'small primary')}${btn(`proj-edit:${p.id}`, t('project.edit'), 'edit', 'small')}${btn(`proj-remove:${p.id}`, t('project.remove'), 'listRemove', 'small danger')}</div>
    <div class="muted path">${esc(p.roots.join(' ; '))}</div></div>`).join('');
  const stats = d?.current && d.stats ? `<div class="tw-status">${icon('project')}<span>${esc(t('project.status', { files: d.stats.files.toLocaleString(), symbols: d.stats.symbols.toLocaleString() }))}</span><span class="grow"></span>${btn('proj-rebuild', t('project.rebuild'), 'rebuildIndex', 'small')}${btn('proj-close', t('project.close'), 'projectClose', 'small')}</div>` : '';
  const editing = g.editing;
  const form = `<h3 class="section-title">${editing ? `${icon('edit')}<span>${esc(t('project.editTitle'))}</span>` : `${icon('projectNew')}<span>${esc(t('project.new'))}</span>`}</h3>
    ${row('nameField', t('project.name'), input('name', g.name, t('project.name')))}
    ${ctx.desktop ? row('projRoots', t('project.roots'), `${input('roots', g.roots, t('project.rootsHint'))}${btn('proj-pick', t('fif.browse'), 'browseFolder', 'small')}`) : `<p class="tw-message muted">${icon('info')} ${esc(t('project.webHint'))}</p>`}
    ${row('filter', t('fif.include'), input('include', g.include, t('fif.includeHint')))}${row('filterClear', t('fif.exclude'), input('exclude', g.exclude, t('fif.excludeHint')))}
    <div class="tw-line"><span class="grow"></span>${editing ? `${btn('proj-cancel', t('common.cancel'), 'cancel')}${btn('proj-save', t('common.save'), 'save', 'primary')}` : btn('proj-create', t('project.create'), 'projectNew', 'primary')}</div>`;
  const html = `${stats}<div class="tw-line"><b>${esc(t('project.list'))}</b><span class="grow"></span>${nav}</div><div class="tw-list" data-keep-scroll="proj">${list || `<p class="muted">${esc(t('project.none'))}</p>`}</div>${form}${errorLine()}`;
  return { icon: 'project', title: t('project.title'), html };
}

// ───────── compare

function compareBody() {
  st.cmp ??= { docs: null, a: '', b: '', bFile: null, ignoreCase: ctx.settings.compareIgnoreCase, ignoreSpace: ctx.settings.compareIgnoreSpace, collapse: false };
  const g = st.cmp;
  if (!g.docs) { g.docs = []; call('compareDocs').then((list) => { g.docs = list; g.a ||= list.find((x) => x.active)?.id ?? list[0]?.id ?? ''; g.b ||= list.find((x) => x.id !== g.a)?.id ?? ''; draw(); }).catch(() => {}); }
  const docOptions = g.docs.map((d) => [d.id, d.name, 'file']);
  const options = [...docOptions, ...(g.bFile ? [['file', `${t('compare.file')}: ${g.bFile.name}`, 'pickFile']] : [])];
  const html = `${row('cmpLeft', t('compare.left'), sel('a', options, g.a, t('compare.left'), 'cmpLeft'))}
    ${row('cmpRight', t('compare.right'), `${sel('b', options, g.b, t('compare.right'), 'cmpRight')}${btn('cmp-file', t('compare.pickFile'), 'pickFile', 'small')}`)}
    <div class="tw-line wrap">${check('ignoreCase', t('compare.ignoreCase'), g.ignoreCase, 'cmpIgnoreCase')}${check('ignoreSpace', t('compare.ignoreSpace'), g.ignoreSpace, 'cmpIgnoreSpace')}${check('collapse', t('compare.collapse'), g.collapse, 'cmpFoldSame')}</div>
    <p class="tw-message muted">${icon('info')} ${esc(t('compare.hint'))}</p>${errorLine()}`;
  return { icon: 'compare', title: t('tool.compare'), html, foot: `<span class="grow"></span>${ctx.button('close', t('common.cancel'), 'cancel')}${btn('cmp-run', t('compare.run'), 'compare', 'primary')}` };
}

function folderCompareBody() {
  // The run button of the folder compare is that tool (its text is shared with the file compare).
  const fcRunLabel = t('compare.run');
  st.fc ??= { a: '', b: '', items: null, show: 'diff', include: '', exclude: ctx.settings.projectExclude };
  const g = st.fc;
  const shown = (g.items ?? []).filter((x) => g.show === 'all' || x.status !== 'same');
  const [items, nav] = pager('folders', shown);
  const ST = { same: ['check', 'ok'], different: ['compare', 'warn'], onlyA: ['arrowLeft', 'danger'], onlyB: ['arrowRight', 'danger'] };
  const rows = items.map((x) => `<tr ${x.status === 'different' ? `data-tw-fc="${esc(x.rel)}"` : ''} title="${esc(x.rel)}"><td>${icon(ST[x.status][0])}<span class="badge ${ST[x.status][1]}">${esc(t(`fc.${x.status}`))}</span></td><td class="path">${esc(x.rel)}</td><td>${x.sizeA ?? ''}</td><td>${x.sizeB ?? ''}</td></tr>`).join('');
  const counts = g.items ? ['same', 'different', 'onlyA', 'onlyB'].map((k) => `${t(`fc.${k}`)} ${g.items.filter((x) => x.status === k).length}`).join(' · ') : '';
  const html = `${row('fcFolderA', t('fc.a'), `${input('a', g.a, t('fc.a'))}${btn('fc-pick-a', t('fif.browse'), 'browseFolder', 'small')}`)}${row('fcFolderB', t('fc.b'), `${input('b', g.b, t('fc.b'))}${btn('fc-pick-b', t('fif.browse'), 'browseFolder', 'small')}`)}
    ${row('filter', t('fif.include'), input('include', g.include, t('fif.includeHint')))}
    <div class="tw-line">${seg('show', [['diff', t('fc.onlyDiff')], ['all', t('fc.all')]], g.show)}<span class="muted">${esc(counts)}</span><span class="grow"></span>${nav}
      ${btn('fc-run', fcRunLabel, 'compareFolders', 'primary')}</div>
    <table class="tw-table"><thead><tr><th>${esc(t('fc.state'))}</th><th>${esc(t('fc.file'))}</th><th>A</th><th>B</th></tr></thead><tbody>${rows || `<tr><td colspan="4" class="muted">${esc(g.items ? t('fc.none') : t('fc.hint'))}</td></tr>`}</tbody></table>${errorLine()}`;
  return { icon: 'compareFolders', title: t('tool.foldercompare'), html };
}

// ───────── sort, columns

function sortBody() {
  st.sort ??= { op: 'sortAsc', caseSensitive: false, unique: false, column: '', ignoreLeading: false, descending: false };
  const g = st.sort;
  const ops = [['sortAsc', t('textop.sortAsc'), 'sortAsc'], ['sortDesc', t('textop.sortDesc'), 'sortDesc'], ['sortNumeric', t('textop.sortNumeric'), 'sortNumeric'], ['sortNatural', t('textop.sortNatural'), 'sortNatural'], ['sortLength', t('textop.sortLength'), 'sortLength'], ['sortReverse', t('textop.sortReverse'), 'reverse'], ['shuffle', t('textop.shuffle'), 'shuffleLines'], ['uniqueLines', t('textop.uniqueLines'), 'uniqueLines']];
  const html = `${row('sortHow', t('sort.how'), sel('op', ops, g.op, t('sort.how'), 'sortHow'))}
    <div class="tw-line wrap">${check('caseSensitive', t('find.case'), g.caseSensitive, 'caseSensitive')}${check('unique', t('sort.unique'), g.unique, 'sortUnique')}${check('ignoreLeading', t('sort.ignoreLeading'), g.ignoreLeading, 'sortIgnoreLeading')}${check('descending', t('sort.descending'), g.descending, 'sortDescending')}</div>
    ${row('sortColumn', t('sort.column'), input('column', g.column, t('sort.columnHint')))}
    <p class="tw-message muted">${icon('info')} ${esc(t('sort.hint'))}</p>${status(st.status)}${errorLine()}`;
  return { icon: 'sortTool', title: t('tool.sort'), html, foot: `<span class="grow"></span>${ctx.button('close', t('common.close'), 'close')}${btn('sort-run', t('sort.run'), 'sortTool', 'primary')}` };
}

function columnsBody() {
  st.col ??= { op: 'insertColumn', column: 'caret', text: '', width: '1', start: '1', step: '1', zeroPad: false, hex: false, separator: '=' };
  const g = st.col;
  const ops = [['insertColumn', t('columns.insert'), 'columnInsert'], ['fillColumn', t('columns.fill'), 'fill'], ['numberColumn', t('columns.number'), 'columnNumber'], ['deleteColumn', t('columns.delete'), 'columnDelete'], ['alignColumns', t('textop.alignColumns'), 'alignTextLeft']];
  const html = `${row('columnOp', t('columns.op'), sel('op', ops, g.op, t('columns.op'), 'columnOp'))}
    ${g.op !== 'alignColumns' ? row('columnAt', t('columns.at'), `${input('column', g.column, t('columns.atHint'))}`) : row('columnSeparator', t('columns.separator'), input('separator', g.separator, '='))}
    ${['insertColumn', 'fillColumn'].includes(g.op) ? row('columnText', t('columns.text'), input('text', g.text, t('columns.text'))) : ''}
    ${['fillColumn', 'deleteColumn'].includes(g.op) ? row('columnWidth', t('columns.width'), input('width', g.width, '1')) : ''}
    ${g.op === 'numberColumn' ? `${row('columnStart', t('columns.start'), input('start', g.start, '1'))}${row('columnStep', t('columns.step'), input('step', g.step, '1'))}<div class="tw-line">${check('zeroPad', t('columns.zeroPad'), g.zeroPad)}${check('hex', t('columns.hex'), g.hex)}</div>` : ''}
    <p class="tw-message muted">${icon('info')} ${esc(t('columns.hint'))}</p>${status(st.status)}${errorLine()}`;
  return { icon: 'columns', title: t('tool.columns'), html, foot: `<span class="grow"></span>${ctx.button('close', t('common.close'), 'close')}${btn('col-run', t('common.apply'), 'apply', 'primary')}` };
}

// ───────── encoding, statistics, checksums

function encodingBody() {
  st.enc ??= { info: null, encoding: '', bom: false, eol: 'crlf', mode: 'convert' };
  const g = st.enc;
  if (!g.info && !g.loading) { g.loading = true; call('encodingInfo').then((info) => { g.info = info; if (info) { g.encoding = info.encoding; g.bom = info.bom; g.eol = info.eol; } draw(); }).catch(() => {}); }
  const info = g.info;
  if (!info) return { icon: 'encodingTool', title: t('tool.encoding'), html: `<p class="muted">${esc(t('tool.noDocument'))}</p>` };
  const html = `<div class="tw-status">${icon('encodingTool')}<span>${esc(t('encoding.current', { encoding: info.encoding, bom: info.bom ? ' + BOM' : '', eol: info.eol.toUpperCase() }))}</span></div>
    ${row('encMode', t('encoding.mode'), seg('mode', [['convert', t('encoding.convert'), 'encConvert'], ['reopen', t('encoding.reopen'), 'reopenAs']], g.mode))}
    ${row('encodingTool', t('info.encoding'), sel('encoding', info.list.map((e) => [e.id, e.label, encIcon(e.id)]), g.encoding, t('info.encoding'), 'encodingTool'))}
    ${g.mode === 'convert' ? `${row('encEol', t('info.eol'), seg('eol', [['crlf', 'CRLF (Windows)'], ['lf', 'LF (Unix)'], ['cr', 'CR (Mac)']], g.eol))}<div class="tw-line">${check('bom', t('encoding.bom'), g.bom, 'bom')}</div>` : ''}
    <p class="tw-message muted">${icon('info')} ${esc(t(g.mode === 'convert' ? 'encoding.convertHint' : 'encoding.reopenHint'))}</p>
    ${st.unmappable?.length ? `<div class="tw-error">${icon('warning')}<span>${esc(t('encoding.unmappable', { chars: st.unmappable.join(' ') }))}</span></div>` : ''}${status(st.status)}${errorLine()}`;
  return { icon: 'encodingTool', title: t('tool.encoding'), html, foot: `<span class="grow"></span>${ctx.button('close', t('common.close'), 'close')}${btn('enc-run', t('common.apply'), 'apply', 'primary')}` };
}

function statsBody() {
  st.stats ??= { scope: 'document', data: null };
  const g = st.stats;
  if (!g.data && !g.loading) { g.loading = true; guarded(() => call('stats', { scope: g.scope })).then((d) => { g.data = d; g.loading = false; draw(); }); }
  const d = g.data;
  const rows = d ? [['statsLines', 'stats.lines', d.lines], ['statsBlankLines', 'stats.blankLines', d.blankLines], ['statsWords', 'stats.words', d.words], ['statsChars', 'stats.chars', d.chars], ['statsCharsNoSpaces', 'stats.charsNoSpaces', d.charsNoSpaces], ['statsParagraphs', 'stats.paragraphs', d.paragraphs], ['statsCjk', 'stats.cjk', d.cjk], ['statsLongest', 'stats.longest', d.longestLine], ['statsBytes', 'stats.bytes', d.bytesUtf8], ['statsEols', 'stats.eols', `CRLF ${d.crlf} · LF ${d.lf} · CR ${d.cr}`]] : [];
  const html = `${row('statsScope', t('stats.scope'), seg('scope', [['document', t('stats.document')], ['selection', t('stats.selection')]], g.scope))}
    <table class="tw-table stats-table"><tbody>${rows.map(([gl, k, v]) => `<tr><th>${icon(gl)}<span>${esc(t(k))}</span></th><td>${esc(typeof v === 'number' ? v.toLocaleString() : v)}</td></tr>`).join('')}</tbody></table>${errorLine()}`;
  return { icon: 'wordCount', title: t('tool.stats'), html, foot: `<span class="grow"></span>${btn('stats-copy', t('action.copy'), 'copy')}${btn('stats-refresh', t('symbols.refresh'), 'refresh')}${ctx.button('close', t('common.close'), 'close')}` };
}

function hashBody() {
  st.hash ??= { scope: 'document', asSaved: true, data: null, text: '' };
  const g = st.hash;
  const rows = g.data ? Object.entries(g.data).map(([k, v]) => `<tr><th>${icon('hash')}<span>${esc(k.toUpperCase())}</span></th><td class="code">${esc(v)}</td><td>${btn(`hash-copy:${k}`, t('action.copy'), 'copy', 'small')}</td></tr>`).join('') : '';
  const html = `${row('statsScope', t('stats.scope'), seg('scope', [['document', t('stats.document')], ['selection', t('stats.selection')], ['text', t('hash.text')]], g.scope))}
    ${g.scope === 'text' ? row('hashText', t('hash.text'), input('text', g.text, t('hash.textHint'))) : `<div class="tw-line">${check('asSaved', t('hash.asSaved'), g.asSaved, 'hexFile')}</div>`}
    <div class="tw-line"><span class="grow"></span>${btn('hash-run', t('hash.run'), 'hash', 'primary')}</div>
    <table class="tw-table"><tbody>${rows}</tbody></table>${errorLine()}`;
  return { icon: 'hash', title: t('tool.hash'), html };
}

// ───────── character map (UltraEdit ASCII table)

const BLOCKS = [[0x0000, 'ASCII'], [0x0080, 'Latin-1'], [0x0100, 'Latin Ext-A'], [0x0370, 'Greek'], [0x0400, 'Cyrillic'], [0x2000, 'Punctuation'], [0x2190, 'Arrows'], [0x2200, 'Math'], [0x2500, 'Box drawing'], [0x25A0, 'Shapes'], [0x2600, 'Symbols'], [0x3000, 'CJK symbols'], [0x3130, 'Hangul Jamo'], [0xAC00, '한글'], [0xFF00, 'Fullwidth']];
function charmapBody() {
  st.cm ??= { block: 0, page: 0, hover: null, code: '' };
  const g = st.cm;
  const base = BLOCKS[g.block][0] + g.page * 256;
  const cells = [];
  for (let i = 0; i < 256; i += 1) {
    const cp = base + i;
    const ch = cp < 32 ? String.fromCharCode(0x2400 + cp) : cp === 127 ? '␡' : String.fromCodePoint(cp);
    cells.push(`<button class="cm-cell" data-tw-char="${cp}" title="U+${cp.toString(16).toUpperCase().padStart(4, '0')} · ${cp}">${esc(ch)}</button>`);
  }
  const hv = g.hover;
  const info = hv != null ? `U+${hv.toString(16).toUpperCase().padStart(4, '0')} · Dec ${hv} · Hex ${hv.toString(16).toUpperCase()} · HTML &amp;#${hv}; · UTF-8 ${[...new TextEncoder().encode(String.fromCodePoint(hv))].map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ')}` : esc(t('charmap.hint'));
  const html = `<div class="tw-line">${sel('block', BLOCKS.map(([cp, name], i) => [i, `${name} (U+${cp.toString(16).toUpperCase().padStart(4, '0')})`, 'charmapBlock']), g.block, t('charmap.block'), 'charmapBlock')}
      <button class="icon-button" data-tw-act="cm-prev" title="${esc(t('common.prevPage'))}">${icon('chevronLeft')}</button><span class="muted">U+${base.toString(16).toUpperCase().padStart(4, '0')}</span><button class="icon-button" data-tw-act="cm-next" title="${esc(t('common.nextPage'))}">${icon('chevronRight')}</button>
      ${input('code', g.code, t('charmap.codeHint'))}${btn('cm-insert-code', t('charmap.insert'), 'charmapInsert', 'small')}</div>
    <div class="cm-grid">${cells.join('')}</div><div class="tw-status">${icon('info')}<span>${info}</span></div>${errorLine()}`;
  return { icon: 'charmap', title: t('tool.charmap'), html };
}

// ───────── macros

function macrosBody() {
  st.mac ??= { data: null, name: '', text: '', times: '1' };
  const g = st.mac;
  if (!g.data && !g.loading) { g.loading = true; call('macros').then((d) => { g.data = d; g.loading = false; if (!g.text) g.text = d.last.text; draw(); }).catch(() => {}); }
  const d = g.data;
  const [items, nav] = pager('macros', d?.list ?? []);
  const list = items.map((m) => `<div class="tw-item"><div class="tw-item-head">${icon('macro')}<b>${esc(m.name)}</b><span class="muted">${esc(t('macro.summary', { keys: m.summary.key, texts: m.summary.text, commands: m.summary.command }))}</span><span class="grow"></span>${btn(`mac-play:${m.name}`, t('macro.play'), 'play', 'small primary')}${btn(`mac-edit:${m.name}`, t('macro.edit'), 'edit', 'small')}${btn(`mac-del:${m.name}`, t('macro.delete'), 'trash', 'small danger')}</div></div>`).join('');
  const html = `<div class="tw-line">${btn('mac-record', d?.recording ? t('macro.stop') : t('macro.record'), d?.recording ? 'macroStop' : 'record', d?.recording ? 'danger' : '')}${btn('mac-play-text', t('macro.playEdited'), 'play')}${row('macroCount', t('macro.count'), input('times', g.times, '1'))}${check('untilEnd', t('macro.untilEnd'), g.untilEnd)}</div>
    <div class="tw-split"><div class="tw-col"><div class="tw-line"><b>${esc(t('macro.saved'))}</b><span class="grow"></span>${nav}</div><div class="tw-list">${list || `<p class="muted">${esc(t('macro.noneSaved'))}</p>`}</div></div>
    <div class="tw-col"><b>${esc(t('macro.steps'))}</b>${area('text', g.text, t('macro.stepsHint'), 14, 'class="code"')}<div class="tw-line">${input('name', g.name, t('macro.name'))}${btn('mac-save', t('macro.save'), 'macroSave', 'primary')}</div></div></div>${status(st.status)}${errorLine()}`;
  return { icon: 'macro', title: t('tool.macros'), html };
}

// ───────── scripts (UltraEdit JavaScript)

const SCRIPT_SAMPLE = `// editor: text, selection, replaceSelection(s), insert(s), line, column, lineCount, lineText(n), gotoLine(n), find(v), replaceAll(v, r)
// app: run(commandId), notify(text), newDocument(text, lang), core(method, args), textOp(op, text, options)
// print(...) writes to the log below.
const lines = editor.text.split('\\n');
print('lines:', lines.length);
editor.text = lines.map((l, i) => l.trimEnd()).join('\\n');`;
function scriptBody() {
  st.scr ??= { list: null, id: null, name: 'script', source: SCRIPT_SAMPLE, log: [] };
  const g = st.scr;
  if (!g.list && !g.loading) { g.loading = true; call('scripts').then((l) => { g.list = l; draw(); }).catch(() => {}); }
  const html = `<div class="tw-line">${sel('pick', [['', t('script.new'), 'scriptNew'], ...(g.list ?? []).map((s) => [s.id, s.name, 'scriptPick'])], g.id ?? '', t('script.pick'), 'scriptPick')}${input('name', g.name, t('script.name'))}${btn('scr-save', t('common.save'), 'save')}${g.id ? btn('scr-delete', t('script.delete'), 'trash', 'danger') : ''}<span class="grow"></span>${btn('scr-run', t('script.run'), 'scriptRun', 'primary')}</div>
    ${area('source', g.source, t('script.sourceHint'), 18, 'class="code script-source"')}
    <pre class="tool-output script-log" data-keep-scroll="log">${esc(g.log.join('\n'))}</pre>${errorLine()}`;
  return { icon: 'script', title: t('tool.script'), html };
}

// ───────── user tools (UltraEdit tool configuration)

const EMPTY_TOOL = () => ({ id: null, name: '', program: '', args: '"%f"', cwd: '%p', shell: false, output: 'panel', save: true, stdin: 'none', reload: false });
function usertoolsBody() {
  st.ut ??= { data: null, tool: EMPTY_TOOL() };
  const g = st.ut;
  if (!g.data && !g.loading) { g.loading = true; call('userTools').then((d) => { g.data = d; draw(); }).catch(() => {}); }
  const [items, nav] = pager('usertools', g.data?.list ?? []);
  const list = items.map((x) => `<div class="tw-item"><div class="tw-item-head">${icon('terminal')}<b>${esc(x.name)}</b><span class="muted code">${esc(`${x.program} ${x.args}`)}</span><span class="grow"></span>${btn(`ut-run:${x.id}`, t('usertools.run'), 'utoolRun', 'small primary', ctx.desktop ? '' : 'disabled')}${btn(`ut-edit:${x.id}`, t('macro.edit'), 'edit', 'small')}${btn(`ut-del:${x.id}`, t('macro.delete'), 'trash', 'small danger')}</div></div>`).join('');
  const tool = g.tool;
  const html = `<div class="tw-split"><div class="tw-col"><div class="tw-line"><b>${esc(t('usertools.list'))}</b><span class="grow"></span>${nav}${btn('ut-new', t('usertools.new'), 'plus', 'small')}</div><div class="tw-list">${list || `<p class="muted">${esc(t('usertools.none'))}</p>`}</div></div>
    <div class="tw-col">${row('nameField', t('usertools.name'), input('name', tool.name, t('usertools.name')))}${row('utoolProgram', t('usertools.program'), input('program', tool.program, t('usertools.programHint')))}
      ${row('utoolArgs', t('usertools.args'), input('args', tool.args, '"%f"'))}${row('utoolCwd', t('usertools.cwd'), input('cwd', tool.cwd, '%p'))}
      ${row('utoolOutput', t('usertools.output'), sel('output', [['panel', t('usertools.outPanel'), 'utoolOutPanel'], ['newDoc', t('usertools.outNew'), 'utoolOutNew'], ['replace', t('usertools.outReplace'), 'utoolOutReplace'], ['insert', t('usertools.outInsert'), 'utoolOutInsert']], tool.output, t('usertools.output'), 'utoolOutput'))}
      ${row('utoolInput', t('usertools.stdin'), sel('stdin', [['none', t('usertools.inNone'), 'utoolInNone'], ['selection', t('usertools.inSelection'), 'utoolInSelection'], ['document', t('usertools.inDocument'), 'utoolInDocument']], tool.stdin, t('usertools.stdin'), 'utoolInput'))}
      <div class="tw-line wrap">${check('shell', t('usertools.shell'), tool.shell, 'utoolShell')}${check('save', t('usertools.save'), tool.save, 'utoolSaveFirst')}${check('reload', t('usertools.reload'), tool.reload, 'utoolReload')}</div>
      <p class="tw-message muted">${icon('info')} ${esc(t('usertools.vars'))}</p>
      <div class="tw-line"><span class="grow"></span>${btn('ut-save', t('common.save'), 'save', 'primary')}</div></div></div>
    ${ctx.desktop ? '' : `<p class="tw-message">${icon('info')} ${esc(t('devices.desktopOnly'))}</p>`}${status(st.status)}${errorLine()}`;
  return { icon: 'toolConfig', title: t('tool.usertools'), html };
}

// ───────── smart rename (Source Insight)

function renameBody() {
  st.ren ??= { name: ctx.params.name ?? '', newName: ctx.params.name ?? '', data: null, chosen: null, backup: true };
  const g = st.ren;
  const [items, nav] = pager('rename', g.data?.files ?? []);
  const list = items.map((f) => `<div class="tw-item"><label class="tw-check"><input type="checkbox" data-tw-ren="${esc(f.path)}" ${g.chosen?.has(f.path) ? 'checked' : ''} />${icon('file')}<b>${esc(f.path.split('/').pop())}</b><span class="badge">${f.count}</span><span class="muted path">${esc(f.path)}</span></label>${f.lines.map((l) => `<div class="muted code ren-line">${l.line}: ${esc(l.text)}</div>`).join('')}</div>`).join('');
  const html = `${row('renameOld', t('rename.old'), input('name', g.name, t('rename.old')))}${row('renameNew', t('rename.new'), input('newName', g.newName, t('rename.new'), 'data-autofocus'))}
    <div class="tw-line">${btn('ren-preview', t('rename.preview'), 'renamePreview')}${ctx.desktop ? check('backup', t('fif.backup'), g.backup, 'backup') : ''}<span class="grow"></span>${g.data ? `<span class="muted">${esc(t('rename.found', { n: g.data.total, files: g.data.files.length }))}</span>` : ''}${nav}</div>
    <div class="tw-list" data-keep-scroll="ren">${g.data ? list || `<p class="muted">${esc(t('find.notFound'))}</p>` : `<p class="muted">${esc(t('rename.hint'))}</p>`}</div>${status(st.status)}${errorLine()}`;
  return { icon: 'rename', title: t('tool.rename'), html, foot: `<span class="grow"></span>${ctx.button('close', t('common.close'), 'close')}${btn('ren-apply', t('rename.apply'), 'rename', 'primary', g.data ? '' : 'disabled')}` };
}

// ───────── snippets (clips, templates)

function snippetsBody() {
  st.snip ??= { list: null, cur: { id: null, name: '', trigger: '', text: ctx.params.add ?? '', lang: ctx.params.lang ?? '' } };
  const g = st.snip;
  if (!g.list && !g.loading) { g.loading = true; call('snippets').then((l) => { g.list = l; draw(); }).catch(() => {}); }
  const [items, nav] = pager('snippets', g.list ?? []);
  const list = items.map((x) => `<div class="tw-item ${g.cur.id === x.id ? 'active' : ''}"><div class="tw-item-head">${icon('clips')}<b>${esc(x.name)}</b>${x.trigger ? `<kbd>${esc(x.trigger)}</kbd>` : ''}<span class="grow"></span>${btn(`sn-insert:${x.id}`, t('clips.insert'), 'snipInsert', 'small primary')}${btn(`sn-edit:${x.id}`, t('macro.edit'), 'edit', 'small')}${btn(`sn-del:${x.id}`, t('macro.delete'), 'trash', 'small danger')}</div></div>`).join('');
  const c = g.cur;
  const html = `<div class="tw-split"><div class="tw-col"><div class="tw-line"><b>${esc(t('clips.list'))}</b><span class="grow"></span>${nav}${btn('sn-new', t('usertools.new'), 'plus', 'small')}</div><div class="tw-list">${list || `<p class="muted">${esc(t('clips.empty'))}</p>`}</div></div>
    <div class="tw-col">${row('nameField', t('clips.name'), input('sname', c.name, t('clips.name')))}${row('snipTrigger', t('clips.trigger'), input('trigger', c.trigger, t('clips.triggerHint')))}
      ${area('stext', c.text, t('clips.textHint'), 12, 'class="code"')}
      <p class="tw-message muted">${icon('info')} ${esc(t('clips.vars'))}</p>
      <div class="tw-line">${btn('sn-from-sel', t('clips.fromSelection'), 'snipFromSelection')}<span class="grow"></span>${btn('sn-save', t('common.save'), 'save', 'primary')}</div></div></div>${status(st.status)}${errorLine()}`;
  return { icon: 'clips', title: t('tool.snippets'), html };
}

// the helpers the windows of toolwin-extra.js draw with
const helpers = { ctx: () => ctx, st, call, draw: () => draw(), guarded, btn, input, sel, check, row, seg, area, esc, errorLine, status, pager };

const BODIES = { ...extraBodies(helpers), form: formBody, find: findBody, findfiles: fifBody, goto: gotoBody, symbols: symbolsBody, project: projectBody, compare: compareBody, foldercompare: folderCompareBody, sort: sortBody, columns: columnsBody, encoding: encodingBody, stats: statsBody, charmap: charmapBody, hash: hashBody, macros: macrosBody, script: scriptBody, usertools: usertoolsBody, rename: renameBody, snippets: snippetsBody };

// ───────── events

function stateOf() {
  const extra = extraState(helpers, ctx.kind);
  if (extra !== undefined) return extra;
  return { find: st.find, findfiles: st.fif, goto: st.goto, symbols: st.sym, project: st.proj, compare: st.cmp, foldercompare: st.fc, sort: st.sort, columns: st.col, encoding: st.enc, stats: st.stats, hash: st.hash, charmap: st.cm, macros: st.mac, script: st.scr, rename: st.ren, snippets: st.snip?.cur, usertools: st.ut?.tool }[ctx.kind];
}

async function onClick(event) {
  const target = event.target;
  const page = target.closest('[data-tw-page]');
  if (page) { const [name, step] = page.dataset.twPage.split(':'); st.page[name] += Number(step); return draw(); }
  const set = target.closest('[data-tw-set]');
  if (set) {
    const obj = stateOf();
    const raw = set.dataset.value;
    obj[set.dataset.twSet] = raw === 'true' ? true : raw === 'false' ? false : raw;
    if (ctx.kind === 'stats') { st.stats.data = null; st.stats.loading = false; }
    st.status = '';
    return draw();
  }
  const segB = target.closest('[data-tw-seg]');
  if (segB) { st.values[segB.dataset.twSeg] = segB.dataset.value; return draw(); }
  const symRow = target.closest('[data-tw-sym]');
  if (symRow) { const s = st.sym.items[Number(symRow.dataset.twSym)]; if (s) await guarded(() => call('openSymbol', s)); return undefined; }
  const ch = target.closest('[data-tw-char]');
  if (ch) return call('insert', { text: String.fromCodePoint(Number(ch.dataset.twChar)) });
  const fcRow = target.closest('[data-tw-fc]');
  if (fcRow) { const sep = st.fc.a.includes('\\') ? '\\' : '/'; return guarded(() => call('compareFolderFile', { a: `${st.fc.a}${sep}${fcRow.dataset.twFc}`, b: `${st.fc.b}${sep}${fcRow.dataset.twFc}` })); }
  const act = target.closest('[data-tw-act]');
  if (!act && await extraRowClick(helpers, target)) return undefined;
  if (!act || act.disabled) return undefined;
  const [name, arg] = act.dataset.twAct.split(/:(.*)/s);
  const say = (r) => { if (r) { st.status = r.message ?? ''; draw(); } return r; };
  switch (name) {
    case 'form-ok': readForm(); return ctx.close({ values: st.values });
    case 'find-next': return guarded(() => call('findNext', { pattern: patternOf(st.find), wrap: st.find.wrap, inSelection: st.find.inSelection })).then(say);
    case 'find-prev': return guarded(() => call('findPrev', { pattern: patternOf(st.find), wrap: st.find.wrap, inSelection: st.find.inSelection })).then(say);
    case 'find-count': return guarded(() => call('count', { pattern: patternOf(st.find), inSelection: st.find.inSelection })).then(say);
    case 'find-mark': return guarded(() => call('markAll', { pattern: patternOf(st.find), inSelection: st.find.inSelection })).then(say);
    case 'find-all': return guarded(() => call('findAll', { pattern: patternOf(st.find), inSelection: st.find.inSelection })).then(say);
    case 'find-select': return guarded(() => call('selectAll', { pattern: patternOf(st.find), inSelection: st.find.inSelection })).then(say);
    case 'replace-one': return guarded(() => call('replace', { pattern: patternOf(st.find), replacement: st.find.replacement, wrap: st.find.wrap })).then(say);
    case 'replace-all': return guarded(() => call('replaceAll', { pattern: patternOf(st.find), replacement: st.find.replacement, inSelection: st.find.inSelection })).then(say);
    case 'find-clear': await call('clearMarks'); st.status = ''; return draw();
    case 'open-fif': await call('openTool', { kind: 'findfiles', params: { value: st.find.value } }).catch(() => {}); return ctx.close();
    case 'fif-pick': { const r = await guarded(() => call('pickFolder')); if (r) { st.fif.folder = r; draw(); } return undefined; }
    case 'fif-run': { const f = st.fif; return guarded(() => call('findInFiles', { pattern: patternOf(f), scope: f.scope, folder: f.folder, include: f.include, exclude: f.exclude })).then(say); }
    case 'rif-run': { const f = st.fif; return guarded(() => call('replaceInFiles', { pattern: patternOf(f), replacement: f.replacement, scope: f.scope, folder: f.folder, include: f.include, exclude: f.exclude, backup: f.backup })).then(say); }
    case 'goto-run': { const r = await guarded(() => call('goto', { value: st.goto.value, mode: st.goto.mode })); if (r?.ok) return ctx.close(); if (r?.error) { st.error = r.error; draw(); } return undefined; }
    case 'proj-pick': { const r = await guarded(() => call('pickFolder')); if (r) { st.proj.roots = st.proj.roots ? `${st.proj.roots};${r}` : r; if (!st.proj.name) st.proj.name = r.split(/[\\/]/).pop(); draw(); } return undefined; }
    case 'proj-create': { const g = st.proj; const r = await guarded(() => call('projectCreate', { name: g.name, roots: g.roots.split(';').map((x) => x.trim()).filter(Boolean), include: g.include, exclude: g.exclude })); if (r) return ctx.close(); return undefined; }
    case 'proj-open': { const r = await guarded(() => call('projectOpen', { id: arg })); if (r) return ctx.close(); return undefined; }
    case 'proj-edit': { const p = st.proj.data.list.find((x) => x.id === arg); Object.assign(st.proj, { editing: arg, name: p.name, roots: p.roots.join(';'), include: p.include ?? '', exclude: p.exclude ?? '' }); return draw(); }
    case 'proj-cancel': Object.assign(st.proj, { editing: null, name: '', roots: '' }); return draw();
    case 'proj-save': { const g = st.proj; const r = await guarded(() => call('projectSave', { id: g.editing, name: g.name, roots: g.roots.split(';').map((x) => x.trim()).filter(Boolean), include: g.include, exclude: g.exclude })); if (r) { g.data = r; g.editing = null; draw(); } return undefined; }
    case 'proj-remove': { const r = await guarded(() => call('projectRemove', { id: arg })); if (r) { st.proj.data = r; draw(); } return undefined; }
    case 'proj-rebuild': { const r = await guarded(() => call('projectRebuild')); if (r) { st.proj.data = r; draw(); } return undefined; }
    case 'proj-close': { const r = await guarded(() => call('projectClose')); if (r) { st.proj.data = r; draw(); } return undefined; }
    case 'cmp-file': { const r = await guarded(() => call('pickFile')); if (r) { st.cmp.bFile = r; st.cmp.b = 'file'; draw(); } return undefined; }
    case 'cmp-run': {
      const g = st.cmp;
      const side = (v) => (v === 'file' ? (g.bFile.path ? { path: g.bFile.path } : { text: g.bFile.text, name: g.bFile.name }) : { tabId: v });
      const r = await guarded(() => call('compareRun', { left: side(g.a), right: side(g.b), ignoreCase: g.ignoreCase, ignoreSpace: g.ignoreSpace, collapse: g.collapse }));
      if (r) ctx.close();
      return undefined;
    }
    case 'fc-pick-a': { const r = await guarded(() => call('pickFolder')); if (r) { st.fc.a = r; draw(); } return undefined; }
    case 'fc-pick-b': { const r = await guarded(() => call('pickFolder')); if (r) { st.fc.b = r; draw(); } return undefined; }
    case 'fc-run': { const r = await guarded(() => call('compareFolders', { a: st.fc.a, b: st.fc.b, include: st.fc.include, exclude: st.fc.exclude })); if (r) { st.fc.items = r.items; st.page = {}; draw(); } return undefined; }
    case 'sort-run': { const g = st.sort; return guarded(() => call('sort', { op: g.op, options: { caseSensitive: g.caseSensitive, unique: g.unique, column: Number(g.column) || 0, ignoreLeading: g.ignoreLeading, descending: g.descending } })).then(say); }
    case 'col-run': { const g = st.col; return guarded(() => call('columns', { op: g.op, column: g.column === 'caret' || g.column === '' ? 'caret' : Number(g.column) - 1, options: { text: g.text, width: Number(g.width) || 1, start: Number(g.start) || 0, step: Number(g.step) || 1, zeroPad: g.zeroPad, hex: g.hex, separator: g.separator } })).then(say); }
    case 'enc-run': { const g = st.enc; const r = await guarded(() => call('setEncoding', { encoding: g.encoding, bom: g.bom, eol: g.eol, mode: g.mode })); if (r) { st.unmappable = r.unmappable ?? []; g.info = null; g.loading = false; say(r); } return undefined; }
    case 'stats-refresh': st.stats.data = null; st.stats.loading = false; return draw();
    case 'stats-copy': { const d = st.stats.data; if (d) call('copy', { text: Object.entries(d).map(([k, v]) => `${k}\t${v}`).join('\n') }); return undefined; }
    case 'hash-run': { const g = st.hash; const r = await guarded(() => call('hash', { scope: g.scope, asSaved: g.asSaved, text: g.scope === 'text' ? g.text : undefined })); if (r) { g.data = r; draw(); } return undefined; }
    case 'hash-copy': return call('copy', { text: st.hash.data?.[arg] ?? '' });
    case 'cm-prev': st.cm.page = Math.max(0, st.cm.page - 1); return draw();
    case 'cm-next': st.cm.page += 1; return draw();
    case 'cm-insert-code': { const s = st.cm.code.trim().replace(/^u\+|^0x/i, ''); const n = /^\d+$/.test(st.cm.code.trim()) && !/^0x/i.test(st.cm.code) && !/^u\+/i.test(st.cm.code) ? Number(s) : parseInt(s, 16); if (Number.isFinite(n) && n >= 0 && n <= 0x10ffff) return call('insert', { text: String.fromCodePoint(n) }); st.error = t('charmap.bad'); return draw(); }
    case 'mac-record': { const r = await guarded(() => call('macroRecord')); if (r) { st.mac.data = r; draw(); } return undefined; }
    case 'mac-play': { const r = await guarded(() => call('macroPlay', { name: arg, times: st.mac.untilEnd ? 'end' : st.mac.times })); if (r) { st.mac.data = r; draw(); } return undefined; }
    case 'mac-play-text': { const r = await guarded(() => call('macroPlay', { text: st.mac.text, times: st.mac.untilEnd ? 'end' : st.mac.times })); if (r) { st.mac.data = r; draw(); } return undefined; }
    case 'mac-edit': { const m = st.mac.data.list.find((x) => x.name === arg); if (m) { st.mac.text = m.text; st.mac.name = m.name; draw(); } return undefined; }
    case 'mac-del': { const r = await guarded(() => call('macroDelete', { name: arg })); if (r) { st.mac.data = r; draw(); } return undefined; }
    case 'mac-save': { if (!st.mac.name.trim()) { st.error = t('macro.needName'); return draw(); } const r = await guarded(() => call('macroSave', { name: st.mac.name, text: st.mac.text })); if (r) { st.mac.data = r; st.status = t('notice.saved', { name: st.mac.name }); draw(); } return undefined; }
    case 'scr-run': { const r = await guarded(() => call('scriptRun', { source: st.scr.source })); if (r) { st.scr.log = [...r.log, r.ok ? `✔ ${t('script.ok', { ms: r.ms })}` : `✖ ${r.error}`]; draw(); } return undefined; }
    case 'scr-save': { const r = await guarded(() => call('scriptSave', { id: st.scr.id, name: st.scr.name, source: st.scr.source })); if (r) { st.scr.list = r.list; st.scr.id = r.id; draw(); } return undefined; }
    case 'scr-delete': { const r = await guarded(() => call('scriptDelete', { id: st.scr.id })); if (r) { st.scr.list = r; st.scr.id = null; draw(); } return undefined; }
    case 'ut-new': st.ut.tool = EMPTY_TOOL(); return draw();
    case 'ut-edit': st.ut.tool = { ...EMPTY_TOOL(), ...st.ut.data.list.find((x) => x.id === arg) }; return draw();
    case 'ut-del': { const r = await guarded(() => call('userToolDelete', { id: arg })); if (r) { st.ut.data = { ...st.ut.data, list: r.list }; draw(); } return undefined; }
    case 'ut-save': { if (!st.ut.tool.name || !st.ut.tool.program) { st.error = t('usertools.need'); return draw(); } const r = await guarded(() => call('userToolSave', { tool: st.ut.tool })); if (r) { st.ut.data = { ...st.ut.data, list: r.list }; st.ut.tool.id = r.id; st.status = t('notice.saved', { name: st.ut.tool.name }); draw(); } return undefined; }
    case 'ut-run': return guarded(() => call('runUserTool', { id: arg })).then(() => { st.status = t('usertools.started'); draw(); });
    case 'ren-preview': { const g = st.ren; const r = await guarded(() => call('renamePreview', { name: g.name })); if (r) { g.data = r; g.chosen = new Set(r.files.map((f) => f.path)); st.page = {}; draw(); } return undefined; }
    case 'ren-apply': { const g = st.ren; const r = await guarded(() => call('renameApply', { name: g.name, newName: g.newName, files: [...g.chosen], backup: g.backup })); if (r) { st.status = r.message; if (r.errors?.length) st.error = r.errors.join('\n'); g.data = null; draw(); } return undefined; }
    case 'sn-new': st.snip.cur = { id: null, name: '', trigger: '', text: '', lang: '' }; return draw();
    case 'sn-edit': st.snip.cur = { ...st.snip.list.find((x) => x.id === arg) }; return draw();
    case 'sn-del': { const r = await guarded(() => call('snippetDelete', { id: arg })); if (r) { st.snip.list = r; draw(); } return undefined; }
    case 'sn-insert': return call('snippetInsert', { id: arg });
    case 'sn-from-sel': { const r = await guarded(() => call('selectionText')); if (r != null) { st.snip.cur.text = r; draw(); } return undefined; }
    case 'sn-save': { const c = st.snip.cur; if (!c.name.trim()) { st.error = t('clips.needName'); return draw(); } const r = await guarded(() => call('snippetSave', c)); if (r) { st.snip.list = r.list; c.id = r.id; st.status = t('notice.saved', { name: c.name }); draw(); } return undefined; }
    default: {
      const r = await extraClick(helpers, name, arg, target);
      return r === NOT_MINE ? undefined : r;
    }
  }
}

function readForm() {
  for (const el of ctx.root.querySelectorAll('[data-tw-field]')) st.values[el.dataset.twField] = el.type === 'checkbox' ? el.checked : el.value;
}

const FIELD_MAP = { snippets: { sname: 'name', stext: 'text' } };
function setField(key, value) {
  if (extraField(helpers, ctx.kind, key, value)) return;
  const obj = stateOf();
  if (!obj) return;
  obj[FIELD_MAP[ctx.kind]?.[key] ?? key] = value;
}

function onChange(event) {
  const el = event.target;
  if (el.dataset.twField) { st.values[el.dataset.twField] = el.type === 'checkbox' ? el.checked : el.value; if (el.tagName === 'SELECT' || el.type === 'checkbox') draw(); return; }
  if (el.dataset.twRen) { if (el.checked) st.ren.chosen.add(el.dataset.twRen); else st.ren.chosen.delete(el.dataset.twRen); return; }
  const key = el.dataset.tw;
  if (!key) return;
  const value = el.type === 'checkbox' ? el.checked : el.value;
  if (ctx.kind === 'symbols' && key === 'kind') { st.sym.kind = value; return runSymbols(); }
  if (ctx.kind === 'charmap' && key === 'block') { st.cm.block = Number(value); st.cm.page = 0; return draw(); }
  if (ctx.kind === 'script' && key === 'pick') { const s = st.scr.list?.find((x) => x.id === value); Object.assign(st.scr, s ? { id: s.id, name: s.name, source: s.source } : { id: null, name: 'script', source: SCRIPT_SAMPLE }); return draw(); }
  if (ctx.kind === 'macros' && key === 'untilEnd') { st.mac.untilEnd = value; return undefined; }
  if (ctx.kind === 'macros' && key === 'times') { st.mac.times = value; return undefined; }
  setField(key, value);
  if (el.tagName === 'SELECT' || el.type === 'checkbox') draw();
  return undefined;
}

function onInput(event) {
  const el = event.target;
  if (el.dataset.twField) { st.values[el.dataset.twField] = el.value; return; }
  const key = el.dataset.tw;
  if (!key) return;
  setField(key, el.value);
  if (ctx.kind === 'symbols' && (key === 'query' || key === 'path')) { clearTimeout(symTimer); symTimer = setTimeout(runSymbols, 200); }
}

function onKey(event) {
  if (event.isComposing) return;
  if (event.key === 'Enter' && event.target.tagName !== 'TEXTAREA') {
    if (ctx.kind === 'remote' && event.target.dataset.tw === 'rpath') { event.preventDefault(); ctx.root.querySelector('[data-tw-act="rem-go"]')?.click(); return; }
    const primary = { find: event.shiftKey ? 'find-prev' : 'find-next', findfiles: st.fif?.replace ? null : 'fif-run', goto: 'goto-run', form: 'form-ok', compare: 'cmp-run', rename: 'ren-preview', sort: 'sort-run', columns: 'col-run', hash: 'hash-run' }[ctx.kind];
    if (ctx.kind === 'symbols') { const s = st.sym.items?.[0]; if (s) { event.preventDefault(); call('openSymbol', s); } return; }
    if (!primary) return;
    event.preventDefault();
    if (ctx.kind === 'form') readForm();
    ctx.root.querySelector(`[data-tw-act="${primary}"]`)?.click();
  }
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && ctx.kind === 'script') { event.preventDefault(); ctx.root.querySelector('[data-tw-act="scr-run"]')?.click(); }
  // Tab in the script editor indents
  if (event.key === 'Tab' && event.target.matches('.script-source')) { event.preventDefault(); document.execCommand('insertText', false, '  '); }
}

/** Draws the tool popup (called by popup.js render). */
export function renderTool(context) {
  ctx = context;
  if (!bound) {
    bound = true;
    ctx.root.addEventListener('click', (event) => { onClick(event).catch((error) => { st.error = String(error?.message ?? error); draw(); }); });
    ctx.root.addEventListener('change', onChange);
    ctx.root.addEventListener('input', onInput);
    ctx.root.addEventListener('keydown', onKey);
    ctx.root.addEventListener('pointerover', (event) => { if (ctx.kind !== 'charmap') return; const c = event.target.closest('[data-tw-char]'); if (c && st.cm) { st.cm.hover = Number(c.dataset.twChar); const s = ctx.root.querySelector('.tw-status span'); if (s) { const hv = st.cm.hover; s.innerHTML = `U+${hv.toString(16).toUpperCase().padStart(4, '0')} · Dec ${hv} · HTML &amp;#${hv}; · UTF-8 ${[...new TextEncoder().encode(String.fromCodePoint(hv))].map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ')}`; } } });
  }
  draw();
  requestAnimationFrame(() => { const el = ctx.root.querySelector('[data-autofocus]'); el?.focus(); el?.select?.(); });
}

/** The popup was opened again (new parameters): start over. */
export function resetTool() {
  for (const key of Object.keys(st)) delete st[key];
}
