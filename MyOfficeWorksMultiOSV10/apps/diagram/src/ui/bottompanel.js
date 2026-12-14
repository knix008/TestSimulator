// The bottom panel (MyOfficeWorks: the same panel as MyDocs, MySpeechMaster and MyChartMaster have):
// History (the undo steps, click one to go there), Comments (every memo of the drawing), Problems
// (connectors with a loose end, empty pages, shapes lying on one another) and Statistics.
import * as D from '../domain/diagram.js';
import { getLanguage, t } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml } from './dom.js';

export const BOTTOM_TABS = [
  ['history', 'history'],
  ['comments', 'comment'],
  ['problems', 'warning'],
  ['stats', 'statistics'],
];

const shapeName = (shape) => shape.name || (shape.text ?? '').split('\n')[0].trim().slice(0, 40) || t(D.isConnector(shape) ? 'bottom.connector' : 'bottom.shape');

/** Every memo of the drawing: [{ pageId, pageName, shapeId (null: the page's), shapeName, comment }]. */
export function commentsOf(doc) {
  const list = [];
  for (const page of doc?.pages ?? []) {
    for (const comment of page.comments ?? []) list.push({ pageId: page.id, pageName: page.name, shapeId: null, shapeName: '', comment });
    for (const shape of page.shapes) for (const comment of shape.comments ?? []) list.push({ pageId: page.id, pageName: page.name, shapeId: shape.id, shapeName: shapeName(shape), comment });
  }
  return list;
}

/** What may be wrong in the drawing: [{ kind, pageId, pageName, shapeId, text }]. */
export function problemsOf(doc) {
  const list = [];
  for (const page of doc?.pages ?? []) {
    // An empty page is worth a note only next to other pages (a new drawing starts with one empty page).
    if (!page.shapes.length && doc.pages.length > 1) list.push({ kind: 'emptyPage', pageId: page.id, pageName: page.name, shapeId: null, text: t('bottom.problem.emptyPage') });
    const seen = new Map();
    for (const shape of page.shapes) {
      if (D.isConnector(shape)) {
        const loose = [!shape.from?.id, !shape.to?.id].filter(Boolean).length;
        if (loose) list.push({ kind: 'looseConnector', pageId: page.id, pageName: page.name, shapeId: shape.id, text: t(loose === 2 ? 'bottom.problem.freeConnector' : 'bottom.problem.looseConnector', { name: shapeName(shape) }) });
        continue;
      }
      if (D.isGroup(shape) || shape.groupId) continue;
      const key = [shape.x, shape.y, shape.w, shape.h].map((n) => Math.round(Number(n) || 0)).join(':');
      const other = seen.get(key);
      if (other) list.push({ kind: 'stacked', pageId: page.id, pageName: page.name, shapeId: shape.id, text: t('bottom.problem.stacked', { name: shapeName(shape), other: shapeName(other) }) });
      else seen.set(key, shape);
    }
  }
  return list;
}

/** The numbers of the Statistics tab: [[key, icon, n]]. */
export function statsOf(doc) {
  const s = D.statistics(doc);
  return [
    ['pages', 'page', s.pages], ['shapes', 'rectTool', s.shapes], ['connectors', 'connectorTool', s.connectors], ['groups', 'group', s.groups],
    ['texts', 'textTool', s.texts], ['data', 'shapeData', s.data], ['comments', 'comment', s.comments], ['kinds', 'stBasic', s.byMaster.size],
  ];
}

const empty = (key) => `<p class="panel-hint bottom-empty">${icon('info')}<span>${escapeHtml(t(key))}</span></p>`;

function historyBody(tab) {
  const undo = tab.history.undoStack;
  const redo = tab.history.redoStack;
  // Oldest first: the opened drawing, every step that can be undone, now, and the steps that can be redone.
  const rows = [`<button class="bottom-row ${undo.length ? '' : 'current'}" data-history-step="${-undo.length}">${icon('folderOpen')}<span>${escapeHtml(t('bottom.opened'))}</span>${undo.length ? '' : `<small class="bottom-badge">${escapeHtml(t('bottom.now'))}</small>`}</button>`];
  undo.forEach((entry, i) => {
    const steps = i + 1 - undo.length;
    rows.push(`<button class="bottom-row ${steps === 0 ? 'current' : ''}" data-history-step="${steps}">${icon('edit')}<span>${escapeHtml(entry.label)}</span>${steps === 0 ? `<small class="bottom-badge">${escapeHtml(t('bottom.now'))}</small>` : ''}</button>`);
  });
  [...redo].reverse().forEach((entry, i) => rows.push(`<button class="bottom-row redo" data-history-step="${i + 1}">${icon('redo')}<span>${escapeHtml(entry.label)}</span></button>`));
  return rows.join('');
}

function commentsBody(list) {
  if (!list.length) return empty('bottom.noComments');
  const locale = getLanguage() === 'en' ? 'en-US' : 'ko-KR';
  return list.map((c, i) => `<button class="bottom-row comment-row ${c.comment.done ? 'done' : ''}" data-bottom-comment="${i}">${icon(c.comment.done ? 'check' : 'comment')}<b>${escapeHtml(c.shapeName || c.pageName)}</b><span class="bottom-text">${escapeHtml(c.comment.text)}</span><small class="muted">${escapeHtml(c.comment.author || t('comment.me'))} · ${escapeHtml(new Date(c.comment.at).toLocaleString(locale))}</small></button>`).join('');
}

function problemsBody(list) {
  if (!list.length) return empty('bottom.noProblems');
  return list.map((p, i) => `<button class="bottom-row problem-row" data-bottom-problem="${i}">${icon('warning')}<span class="bottom-text">${escapeHtml(p.text)}</span><small class="muted">${escapeHtml(p.pageName)}</small></button>`).join('');
}

function statsBody(doc) {
  return `<div class="bottom-stats">${statsOf(doc).map(([key, glyph, n]) => `<div class="bottom-stat" data-stat="${key}">${icon(glyph)}<span class="bottom-stat-name">${escapeHtml(t(`bottom.stat.${key}`))}</span><b>${Number(n).toLocaleString()}</b></div>`).join('')}</div>`;
}

let lastComments = [];
let lastProblems = [];

/** app: { settings(), tab() } */
export function renderBottomPanel(app, host) {
  const s = app.settings();
  const tab = app.tab();
  const doc = tab?.doc ?? null;
  const current = BOTTOM_TABS.some(([id]) => id === s.bottomTab) ? s.bottomTab : 'history';
  lastComments = commentsOf(doc);
  lastProblems = problemsOf(doc);
  const counts = { comments: lastComments.length, problems: lastProblems.length };
  const tabs = BOTTOM_TABS.map(([id, glyph]) => `<button class="ptab ${id === current ? 'active' : ''}" data-bottom-tab="${id}" role="tab" aria-selected="${id === current}" title="${escapeHtml(t(`bottom.${id}`))}">${icon(glyph)}<span>${escapeHtml(t(`bottom.${id}`))}</span>${counts[id] ? `<small class="ptab-count">${counts[id]}</small>` : ''}</button>`).join('');
  const close = `<button class="icon-button" data-command="bottomPanel" title="${escapeHtml(t('panel.collapseBottom'))}" aria-label="${escapeHtml(t('panel.collapseBottom'))}">${icon('panelBottom')}</button>`;
  const head = `<div class="panel-header bottom-tabbar"><span class="ptabs" role="tablist" aria-label="${escapeHtml(t('panel.bottomTitle'))}">${tabs}</span><span class="grow"></span>${close}</div>`;
  let body;
  if (!tab) body = empty('bottom.noDocument');
  else if (current === 'history') body = historyBody(tab);
  else if (current === 'comments') body = commentsBody(lastComments);
  else if (current === 'problems') body = problemsBody(lastProblems);
  else body = statsBody(doc);
  const scroll = host.querySelector('.bottom-body')?.scrollTop ?? 0;
  host.innerHTML = `${head}<div class="panel-body bottom-body" data-bottom-body="${current}">${body}</div>`;
  host.querySelector('.bottom-body').scrollTop = scroll;
}

/** A click in the bottom panel; true when it was the panel's.
 *  app: { updateSettings(patch, options), goHistory(steps), reveal(pageId, shapeId) } */
export function bottomPanelClick(app, event) {
  const target = event.target;
  const tabButton = target.closest('[data-bottom-tab]');
  if (tabButton) { app.updateSettings({ bottomTab: tabButton.dataset.bottomTab }, { quiet: true }); return true; }
  const step = target.closest('[data-history-step]');
  if (step) { app.goHistory(Number(step.dataset.historyStep)); return true; }
  const comment = target.closest('[data-bottom-comment]');
  if (comment) { const c = lastComments[Number(comment.dataset.bottomComment)]; if (c) app.reveal(c.pageId, c.shapeId); return true; }
  const problem = target.closest('[data-bottom-problem]');
  if (problem) { const p = lastProblems[Number(problem.dataset.bottomProblem)]; if (p) app.reveal(p.pageId, p.shapeId); return true; }
  return false;
}
