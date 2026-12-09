// The bottom panel: lists of the document, one tab each — Variables, Styles, Components, Prototype,
// Checks, Find, Code, Export and Log. The bottom panel lists and finds; properties are changed in the
// right panel (a row's pencil opens it there, a click shows the layer on the canvas).
import { icon } from '../icons.js';
import { escapeHtml as h } from '../ui/dom.js';
import { components, walk } from '../design/model.js';
import { paintSwatchColor } from '../design/paint.js';
import { groupedStyles } from '../design/styles.js';
import { collectionById, resolveVariable, variablesIn } from '../design/variables.js';
import { connections, topFrames } from '../design/prototype.js';
import { CODE_LANGUAGES, codeFor } from '../design/inspect.js';
import { runChecks } from '../design/checks.js';

/** The tabs: id, icon and the literal label key. */
export const BOTTOM_TAB_LIST = [
  ['variables', 'variableBind', 'bottom.variables'], ['styles', 'styleColor', 'bottom.styles'], ['components', 'componentLayer', 'bottom.components'],
  ['prototype', 'prototypePanel', 'bottom.prototype'], ['checks', 'checkList', 'bottom.checks'], ['find', 'search', 'bottom.find'],
  ['code', 'inspectPanel', 'bottom.code'], ['export', 'exportFile', 'bottom.export'], ['log', 'logList', 'bottom.log'],
];
const CHECK_LABELS = {
  smallText: 'check.smallText', lowContrast: 'check.lowContrast', emptyText: 'check.emptyText', hidden: 'check.hidden', defaultName: 'check.defaultName',
  emptyFrame: 'check.emptyFrame', missingImage: 'check.missingImage', outside: 'check.outside', brokenLink: 'check.brokenLink', unreached: 'check.unreached',
};
const LEVEL_ICONS = { error: 'error', warning: 'warning', info: 'info' };
const LEVEL_LABELS = { error: 'bottom.level.error', warning: 'bottom.level.warning', info: 'bottom.level.info' };
const TYPE_ICONS = { color: 'styleColor', number: 'percent', string: 'textLayer', boolean: 'check' };

const empty = (t, key) => `<p class="panel-hint">${icon('info')}<span>${h(t(key))}</span></p>`;
const row = (cells, attrs = '') => `<tr ${attrs}>${cells.map((c) => `<td${String(c).startsWith('<button') ? ' class="actions"' : ''}>${c}</td>`).join('')}</tr>`;
const table = (heads, rows, cls = '') => `<table class="dz-list-table ${cls}"><thead><tr>${heads.map((x) => `<th>${x}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
const goto = (ref, pageId) => `data-act="gotoLayer" data-arg="${h(ref)}" data-page="${h(pageId ?? '')}"`;
const editBtn = (t, act, arg, title = 'bottom.editRight') => `<button class="icon-button" data-act="${act}" data-arg="${h(arg)}" title="${h(t(title))}">${icon('edit', 'icon tiny')}</button>`;

function variablesTab(api) {
  const { t } = api;
  const doc = api.tab().doc;
  const cols = doc.variables?.collections ?? [];
  if (!cols.length) return empty(t, 'bottom.noVariables') + `<div class="dz-bottom-actions"><button class="button small" data-act="editVariablesRight">${icon('edit', 'icon tiny')}<span>${h(t('bottom.editRight'))}</span></button></div>`;
  return cols.map((col) => {
    const vars = variablesIn(doc, col.id);
    const value = (v, m) => {
      const raw = v.values[m.id];
      if (raw && typeof raw === 'object' && raw.alias) return `${icon('variableBind', 'icon tiny')} ${h(doc.variables.vars[raw.alias]?.name ?? '?')}`;
      const x = resolveVariable(doc, v.id, { [col.id]: m.id });
      if (v.type === 'color') return `<span class="dz-swatch-mini" style="background:${h(x)}"></span><code>${h(String(x).toUpperCase())}</code>`;
      if (v.type === 'boolean') return x ? '✓' : '—';
      return h(String(x ?? ''));
    };
    return `<section class="dz-list-group"><div class="dz-list-title">${icon('variables', 'icon tiny')}<span>${h(col.name)}</span><span class="count">${vars.length}</span>${editBtn(t, 'editVariablesRight', col.id)}</div>
      ${table([h(t('bottom.name')), ...col.modes.map((m) => h(m.name))], vars.map((v) => row([`${icon(TYPE_ICONS[v.type], 'icon tiny')}<span>${h(v.name)}</span>`, ...col.modes.map((m) => value(v, m))], `data-act="editVariablesRight" data-arg="${h(col.id)}" title="${h(t('bottom.editRight'))}"`)))}</section>`;
  }).join('');
}

function stylesTab(api) {
  const { t } = api;
  const doc = api.tab().doc;
  const sw = (s) => {
    const v = s.value;
    if (s.type === 'paint') { const p = (v ?? []).find((x) => x.visible !== false); return `<span class="dz-swatch-mini" style="background:${h(p ? paintSwatchColor(p) : 'transparent')}"></span>`; }
    if (s.type === 'text') return `<span class="dz-swatch-mini text">Ag</span>`;
    return `<span class="dz-swatch-mini">${icon(s.type === 'effect' ? 'effectShadow' : 'layoutGrid', 'icon tiny')}</span>`;
  };
  const detail = (s) => {
    const v = s.value;
    if (s.type === 'text') return `${h(v.fontFamily)} ${v.fontWeight} · ${v.fontSize}px`;
    if (s.type === 'paint') return h((v ?? []).map((p) => (p.type === 'solid' ? String(p.color).toUpperCase() : p.type)).join(', '));
    if (s.type === 'effect') return h((v ?? []).map((e) => e.type).join(', '));
    return h((v ?? []).map((g) => `${g.pattern} ${g.count ?? ''}`).join(', '));
  };
  let used = new Map();
  walk(doc, (n) => { for (const id of Object.values(n.styles ?? {})) used.set(id, (used.get(id) ?? 0) + 1); });
  const groups = ['paint', 'text', 'effect', 'grid'].map((type) => [type, groupedStyles(doc, type).flatMap((g) => g.styles)]).filter(([, list]) => list.length);
  if (!groups.length) return empty(t, 'bottom.noStyles');
  return groups.map(([type, list]) => `<section class="dz-list-group"><div class="dz-list-title">${icon(type === 'paint' ? 'styleColor' : type === 'text' ? 'styleText' : type === 'effect' ? 'styleEffect' : 'styleGrid', 'icon tiny')}<span>${h(t(`styles.${type}`))}</span><span class="count">${list.length}</span></div>
    ${table([h(t('bottom.name')), h(t('bottom.value')), h(t('bottom.used')), ''], list.map((s) => row([`${sw(s)}<span>${h(s.name)}</span>`, detail(s), String(used.get(s.id) ?? 0),
      `<button class="icon-button" data-act="applyStyle" data-arg="${h(s.id)}" title="${h(t('styles.apply'))}">${icon('check', 'icon tiny')}</button>${editBtn(t, 'editStyle', s.id)}`])))}</section>`).join('');
}

function componentsTab(api) {
  const { t } = api;
  const doc = api.tab().doc;
  const list = components(doc);
  if (!list.length) return empty(t, 'assets.noComponents');
  const count = new Map();
  walk(doc, (n) => { if (n.type === 'INSTANCE') count.set(n.mainId, (count.get(n.mainId) ?? 0) + 1); });
  return table([h(t('bottom.name')), h(t('bottom.set')), h(t('bottom.page')), h(t('bottom.instances')), ''], list.map(({ node, page, set }) => row([
    `<span class="dz-list-thumb">${api.thumbnail(node)}</span><span>${h(node.name)}</span>`, h(set?.name ?? '—'), h(page.name), String(count.get(node.id) ?? 0),
    `<button class="icon-button" data-act="insertComponent" data-arg="${h(node.id)}" title="${h(t('bottom.insert'))}">${icon('insertPanel', 'icon tiny')}</button>`,
  ], goto(node.id, page.id))));
}

function prototypeTab(api) {
  const { t } = api;
  const tab = api.tab();
  const page = tab.page;
  const frames = new Map(topFrames(page).map((f) => [f.id, f]));
  const names = new Map();
  walk(page, (n) => { names.set(n.id, n.name); });
  const flows = (page.flows ?? []).map((f) => row([`${icon('flowStart', 'icon tiny')}<span>${h(f.name)}</span>`, h(frames.get(f.startId)?.name ?? '?'),
    `<button class="icon-button" data-act="playFlow" data-arg="${h(f.id)}" title="${h(t('bottom.runFlow'))}">${icon('play', 'icon tiny')}</button>`], goto(f.startId, page.id)));
  const links = connections(page).map((c) => row([h(names.get(c.from) ?? '?'), h(t(`trigger.${c.interaction.trigger.type}`)), h(t(`action.proto.${c.action.type}`)), h(c.to ? names.get(c.to) ?? '?' : '—'), h(t(`transition.${c.action.transition?.type ?? 'instant'}`))], goto(c.from, page.id)));
  return `<section class="dz-list-group"><div class="dz-list-title">${icon('flow', 'icon tiny')}<span>${h(t('bottom.flows'))}</span><span class="count">${flows.length}</span>
      <button class="icon-button" data-act="screenAdd" title="${h(t('bottom.addScreen'))}">${icon('screenTool', 'icon tiny')}</button></div>
      ${flows.length ? table([h(t('bottom.name')), h(t('bottom.start')), ''], flows) : empty(t, 'bottom.noFlows')}</section>
    <section class="dz-list-group"><div class="dz-list-title">${icon('interaction', 'icon tiny')}<span>${h(t('bottom.links'))}</span><span class="count">${links.length}</span></div>
      ${links.length ? table([h(t('bottom.from')), h(t('bottom.trigger')), h(t('bottom.action')), h(t('bottom.to')), h(t('bottom.transition'))], links) : empty(t, 'bottom.noLinks')}</section>`;
}

function checksTab(api) {
  const { t } = api;
  const doc = api.tab().doc;
  const pages = new Map(doc.pages.map((p) => [p.id, p.name]));
  const found = runChecks(doc);
  if (!found.length) return `<p class="panel-hint ok">${icon('check')}<span>${h(t('bottom.noProblems'))}</span></p>`;
  const counts = { error: 0, warning: 0, info: 0 };
  for (const f of found) counts[f.level] += 1;
  return `<div class="dz-check-summary">${['error', 'warning', 'info'].map((l) => `<span class="dz-level ${l}">${icon(LEVEL_ICONS[l], 'icon tiny')}${counts[l]} ${h(t(LEVEL_LABELS[l]))}</span>`).join('')}</div>
    ${table([h(t('bottom.severity')), h(t('bottom.problem')), h(t('bottom.layer')), h(t('bottom.page')), h(t('bottom.detail'))], found.slice(0, 400).map((f) => row([
      `<span class="dz-level ${f.level}">${icon(LEVEL_ICONS[f.level], 'icon tiny')}</span>`, h(t(CHECK_LABELS[f.code])), h(f.name), h(pages.get(f.pageId) ?? ''), h(f.detail)], goto(f.ref, f.pageId))))}`;
}

function findTab(api) {
  const { t } = api;
  const q = api.bottomQuery();
  const results = q.trim() ? api.findResults({ text: q, inNames: true, inText: true, allPages: true }) : [];
  return `<div class="dz-subhead"><label class="search-box small grow">${icon('search', 'icon tiny')}<input type="search" id="bottom-search" value="${h(q)}" placeholder="${h(t('bottom.findPlaceholder'))}" aria-label="${h(t('bottom.findPlaceholder'))}"/></label>
      <span class="dz-count">${q.trim() ? h(t('bottom.found', { count: results.length })) : ''}</span>
      <button class="button small" data-command="find">${icon('search', 'icon tiny')}<span>${h(t('bottom.replace'))}</span></button></div>
    ${!q.trim() ? empty(t, 'bottom.findHint') : results.length ? table([h(t('bottom.layer')), h(t('bottom.text')), h(t('bottom.path'))], results.map((r) => row([`${icon(r.icon, 'icon tiny')}<span>${h(r.name)}</span>`, h(r.snippet), h(r.path)], goto(r.ref, r.pageId)))) : empty(t, 'insert.noResults')}`;
}

function codeTab(api) {
  const { t } = api;
  const sel = api.selNodes();
  const lang = api.settings().codeLanguage ?? 'css';
  // The languages as tabs, drawn like the panel's own tabs.
  const langs = `<div class="dz-code-tabs" role="tablist">${CODE_LANGUAGES.map((l) => `<button class="dz-tab ${l === lang ? 'active' : ''}" data-act="codeLanguage" data-arg="${l}" role="tab" aria-selected="${l === lang}" title="${h(t(`code.${l}`))}"><span>${h(t(`code.${l}`))}</span></button>`).join('')}</div>`;
  if (!sel.length) return `<div class="dz-subhead">${langs}</div>${empty(t, 'inspect.select')}`;
  const code = sel.slice(0, 8).map((n) => codeFor(n, lang)).join('\n\n');
  return `<div class="dz-subhead">${langs}<span class="grow"></span><button class="button small" data-act="copyCode">${icon('copy', 'icon tiny')}<span>${h(t('bottom.copyCode'))}</span></button></div>
    <pre class="dz-code-block"><code>${h(code)}</code></pre>`;
}

function exportTab(api) {
  const { t } = api;
  const doc = api.tab().doc;
  const rows = [];
  walk(doc, (n, parent, depth, page) => { for (const e of n.exports ?? []) rows.push(row([`${icon('exportFile', 'icon tiny')}<span>${h(n.name)}</span>`, h(String(e.format).toUpperCase()), `${e.scale ?? 1}×`, h(e.suffix || '—'), h(page.name)], goto(n.id, page.id))); });
  const frames = topFrames(api.tab().page).length;
  return `<div class="dz-subhead"><span class="dz-count">${h(t('bottom.exportCount', { count: rows.length }))}</span><span class="grow"></span>
      <button class="button small" data-command="exportLayers">${icon('exportAll', 'icon tiny')}<span>${h(t('action.exportLayers'))}</span></button>
      <button class="button small" data-command="exportAllFrames">${icon('exportFrames', 'icon tiny')}<span>${h(t('bottom.exportFrames', { count: frames }))}</span></button></div>
    ${rows.length ? table([h(t('bottom.layer')), h(t('bottom.format')), h(t('bottom.scale')), h(t('bottom.suffix')), h(t('bottom.page'))], rows) : empty(t, 'bottom.noExports')}`;
}

function logTab(api) {
  const { t } = api;
  const log = api.noticeLog().slice(-200).reverse();
  const undo = api.tab().history.undoStack.slice(-50).reverse();
  const when = (at) => new Date(at).toLocaleTimeString();
  return `<div class="dz-log-columns">
    <section class="dz-list-group"><div class="dz-list-title">${icon('logList', 'icon tiny')}<span>${h(t('bottom.messages'))}</span><span class="count">${log.length}</span><button class="icon-button" data-act="clearLog" title="${h(t('bottom.clearLog'))}">${icon('clearHistory', 'icon tiny')}</button></div>
      ${log.length ? table([h(t('bottom.time')), h(t('bottom.message'))], log.map((m) => row([h(when(m.at)), `<span class="dz-level ${h(m.kind)}">${icon(LEVEL_ICONS[m.kind] ?? 'info', 'icon tiny')}</span><span>${h(m.text)}</span>`]))) : empty(t, 'bottom.noMessages')}</section>
    <section class="dz-list-group"><div class="dz-list-title">${icon('undo', 'icon tiny')}<span>${h(t('history.recent'))}</span><span class="count">${undo.length}</span></div>
      ${undo.length ? table([h(t('bottom.step'))], undo.map((e) => row([h(e.label)]))) : empty(t, 'history.noUndo')}</section></div>`;
}

const RENDER = { variables: variablesTab, styles: stylesTab, components: componentsTab, prototype: prototypeTab, checks: checksTab, find: findTab, code: codeTab, export: exportTab, log: logTab };

/** The body of a bottom tab. */
export function bottomHtml(api, tabId) {
  if (!api.tab()) return '';
  return `<div class="dz-bottom-list dz-bottom-${tabId}">${(RENDER[tabId] ?? variablesTab)(api)}</div>`;
}

/** The commands of a bottom tab's context menu. */
export function bottomMenuIds(tabId) {
  return {
    variables: ['variablesTab', 'exportTokens'], styles: ['copyProperties', 'pasteProperties'], components: ['createComponent', 'combineVariants', 'libraries'],
    prototype: ['addFlow', 'play', 'showAllLinks'], checks: ['selectAll'], find: ['find'], code: ['copyAsCss', 'exportCss', 'exportHtml'],
    export: ['exportLayers', 'exportAllFrames', 'exportImage'], log: ['undo', 'redo'],
  }[tabId] ?? [];
}
