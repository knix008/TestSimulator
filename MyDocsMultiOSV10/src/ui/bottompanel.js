// The bottom panel of the main window, under the pages: the document's edit history (a click goes
// back or forward to that step), its comments, the problems a check finds in it (empty headings,
// skipped heading levels, pictures without a description, links that lead nowhere, double spaces,
// runs of empty paragraphs, empty tables) and its statistics. It folds to a thin bar that keeps its
// tabs; the red panel button folds and unfolds it, like the side panels.
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { commentsIn, changesIn } from '../editor/review.js';

export const BOTTOM_TABS = [['history', 'history'], ['comments', 'comment'], ['problems', 'warning'], ['stats', 'docStats']];

const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu;

/** What a history step is called: the command's name, else a name of its own, else the label. */
function stepName(label) {
  const own = t(`history.${label}`, null, '');
  if (own) return own;
  return t(`cmd.${label}`, null, label);
}

// ───────────────────────── the problems a check finds

/** [{ kind, text, el }] in the order they come in the text. */
export function findProblems(v) {
  const out = [];
  const roots = [v.body, v.notes].filter(Boolean);
  for (const root of roots) {
    let lastLevel = 0;
    for (const h of root.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
      if (h.closest('.toc')) continue;
      const level = Number(h.tagName[1]);
      if (!h.textContent.trim()) out.push({ kind: 'emptyHeading', el: h, text: `H${level}` });
      else if (lastLevel && level > lastLevel + 1) out.push({ kind: 'headingSkip', el: h, text: `H${lastLevel} → H${level}: ${h.textContent.trim().slice(0, 60)}` });
      lastLevel = level;
    }
    for (const img of root.querySelectorAll('img')) if (!img.getAttribute('alt')?.trim()) out.push({ kind: 'pictureAlt', el: img, text: (img.getAttribute('src') ?? '').startsWith('data:') ? t('bottom.embeddedPicture') : (img.getAttribute('src') ?? '').split('/').pop().slice(0, 60) });
    for (const a of root.querySelectorAll('a')) {
      const href = a.getAttribute('href') ?? '';
      if (!href || href === '#') out.push({ kind: 'emptyLink', el: a, text: a.textContent.trim().slice(0, 60) });
      else if (href.startsWith('#')) {
        const id = decodeURIComponent(href.slice(1));
        if (!v.body.querySelector(`[id="${CSS.escape(id)}"], a[name="${CSS.escape(id)}"], [data-bookmark="${CSS.escape(id)}"]`)) out.push({ kind: 'brokenLink', el: a, text: `${a.textContent.trim().slice(0, 40)} → #${id}` });
      }
    }
    for (const block of root.querySelectorAll('p, li, td, th, h1, h2, h3, h4, h5, h6')) {
      if (block.querySelector('p, li, td, th')) continue;
      const text = block.textContent;
      const at = text.search(/\S {2,}\S/);
      if (at >= 0) out.push({ kind: 'doubleSpace', el: block, text: `…${text.slice(Math.max(0, at - 20), at + 24).trim()}…` });
    }
    let run = [];
    const flush = () => { if (run.length >= 3) out.push({ kind: 'emptyParagraphs', el: run[0], text: t('bottom.count', { n: run.length }) }); run = []; };
    for (const el of root.children) {
      if (el.tagName === 'P' && !el.textContent.trim() && !el.querySelector('img, .shape, .field, br + br, input')) run.push(el); else flush();
    }
    flush();
    for (const table of root.querySelectorAll('table')) {
      if (![...table.querySelectorAll('td, th')].some((cell) => cell.textContent.trim() || cell.querySelector('img'))) out.push({ kind: 'emptyTable', el: table, text: `${table.rows.length} × ${table.rows[0]?.cells.length ?? 0}` });
    }
  }
  out.sort((a, b) => (a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  return out;
}

const PROBLEM_ICONS = { emptyHeading: 'heading', headingSkip: 'outline', pictureAlt: 'picture', emptyLink: 'hyperlink', brokenLink: 'hyperlink', doubleSpace: 'paragraphMark', emptyParagraphs: 'paragraphMark', emptyTable: 'table' };

// ───────────────────────── statistics

export function documentStats(v) {
  const body = v.body.innerText ?? v.body.textContent;
  const notes = v.notes?.innerText ?? '';
  const text = `${body}\n${notes}`;
  const words = text.match(WORD)?.length ?? 0;
  const chars = text.replace(/\n/g, '').length;
  const charsNoSpaces = text.replace(/\s/g, '').length;
  const paragraphs = [...v.body.querySelectorAll('p, li, h1, h2, h3, h4, h5, h6')].filter((el) => !el.closest('.toc') && el.textContent.trim()).length;
  return [
    ['pages', 'pagesPanel', v.pages],
    ['words', 'wordCount', words],
    ['characters', 'textBox', chars],
    ['charactersNoSpaces', 'textBox', charsNoSpaces],
    ['paragraphs', 'paragraphMark', paragraphs],
    ['headings', 'heading', [...v.body.querySelectorAll('h1, h2, h3, h4, h5, h6')].filter((h) => !h.closest('.toc')).length],
    ['tables', 'table', v.body.querySelectorAll('table').length],
    ['pictures', 'picture', v.body.querySelectorAll('img').length],
    ['notes', 'footnote', v.notes?.querySelectorAll('[data-note-body]').length ?? 0],
    ['comments', 'comment', commentsIn(v.body).length],
    ['changes', 'trackChanges', changesIn(v.body).length],
    ['readingMinutes', 'clock', Math.max(words ? 1 : 0, Math.round(words / 230))],
  ];
}

// ───────────────────────── drawing

function tabsHtml(tab, counts, open) {
  return BOTTOM_TABS.map(([id, glyph]) => `<button class="ptab ${open && tab === id ? 'active' : ''}" data-bottom-tab="${id}" role="tab" aria-selected="${open && tab === id}" title="${escapeHtml(t(`bottom.${id}`))}">${icon(glyph)}<span class="ptab-name">${escapeHtml(t(`bottom.${id}`))}</span>${counts[id] ? `<i class="ptab-count">${counts[id]}</i>` : ''}</button>`).join('');
}

const empty = (key) => `<div class="panel-empty bottom-empty">${icon('info')}<span>${escapeHtml(t(key))}</span></div>`;

function historyBody(doc) {
  const list = doc.history.list();
  return `<ol class="bottom-list bottom-history">${list.map((step) => `<li><button class="bottom-item ${step.current ? 'current' : ''} ${step.index > list.find((s) => s.current).index ? 'undone' : ''}" data-history-step="${step.index}" title="${escapeHtml(t('bottom.historyTip'))}">
    <span class="bottom-num">${step.index}</span>${icon(step.index === 0 ? 'fileNew' : step.label === 'typing' ? 'keyboard' : 'edit')}<span class="bottom-text">${escapeHtml(stepName(step.label))}</span>${step.current ? `<span class="bottom-tag">${escapeHtml(t('bottom.now'))}</span>` : ''}</button></li>`).reverse().join('')}</ol>`;
}

function commentsBody(v) {
  const list = commentsIn(v.body);
  if (!list.length) return empty('bottom.noComments');
  return `<ul class="bottom-list">${list.map((c) => `<li><button class="bottom-item ${c.done ? 'done' : ''}" data-bottom-comment="${escapeHtml(c.id)}" title="${escapeHtml(c.text)}">
    ${icon(c.done ? 'check' : 'comment')}<b class="bottom-who">${escapeHtml(c.author || t('review.defaultAuthor'))}</b><span class="bottom-text">${escapeHtml(c.text)}</span><span class="bottom-quote">“${escapeHtml(c.quote)}”</span>${c.replies.length ? `<span class="bottom-tag">${escapeHtml(t('bottom.replies', { n: c.replies.length }))}</span>` : ''}</button></li>`).join('')}</ul>`;
}

function problemsBody(problems) {
  if (!problems.length) return `<div class="panel-empty bottom-empty ok">${icon('check')}<span>${escapeHtml(t('bottom.noProblems'))}</span></div>`;
  return `<ul class="bottom-list">${problems.map((p, i) => `<li><button class="bottom-item problem" data-bottom-problem="${i}" title="${escapeHtml(t(`problem.${p.kind}Tip`))}">
    ${icon(PROBLEM_ICONS[p.kind] ?? 'warning')}<b class="bottom-who">${escapeHtml(t(`problem.${p.kind}`))}</b><span class="bottom-text">${escapeHtml(p.text)}</span></button></li>`).join('')}</ul>`;
}

function statsBody(v) {
  return `<div class="bottom-stats">${documentStats(v).map(([key, glyph, n]) => `<div class="bottom-stat" data-stat="${key}">${icon(glyph)}<span class="bottom-stat-name">${escapeHtml(t(`bottom.stat.${key}`))}</span><b>${Number(n).toLocaleString()}</b></div>`).join('')}</div>`;
}

let lastProblems = [];

export function renderBottomPanel(app, host) {
  const s = app.settings();
  const doc = app.onDoc() ? app.doc() : null;
  const v = doc ? app.view() : null;
  const tab = BOTTOM_TABS.some(([id]) => id === s.bottomTab) ? s.bottomTab : 'history';
  lastProblems = v ? findProblems(v) : [];
  const counts = v ? { comments: commentsIn(v.body).length, problems: lastProblems.length } : {};
  const fold = s.bottomOpen
    ? `<button class="icon-button panel-fold" data-bottom-fold title="${escapeHtml(t('tip.foldPanel'))}" aria-label="${escapeHtml(t('tip.foldPanel'))}">${icon('bottomPanel')}</button>`
    : `<button class="icon-button panel-fold" data-bottom-unfold title="${escapeHtml(t('tip.unfoldPanel'))}" aria-label="${escapeHtml(t('tip.unfoldPanel'))}">${icon('bottomPanel')}</button>`;
  const head = `<div class="panel-header panel-tabbar ${s.bottomOpen ? '' : 'folded'}"><span class="ptabs" role="tablist" aria-label="${escapeHtml(t('panel.bottom'))}">${tabsHtml(tab, counts, s.bottomOpen)}</span><span class="ptab-extra">${fold}</span></div>`;
  if (!s.bottomOpen) { host.innerHTML = head; return; }
  let body = '';
  if (!v) body = empty('bottom.noDocument');
  else if (tab === 'history') body = historyBody(doc);
  else if (tab === 'comments') body = commentsBody(v);
  else if (tab === 'problems') body = problemsBody(lastProblems);
  else body = statsBody(v);
  const scroll = host.querySelector('.panel-body')?.scrollTop ?? 0;
  host.innerHTML = `${head}<div class="panel-body bottom-body" data-bottom-body="${tab}">${body}</div>`;
  host.querySelector('.panel-body').scrollTop = scroll;
}

/** A click in the bottom panel; true when it was the panel's. */
export function bottomPanelClick(app, event) {
  const target = event.target;
  const tabButton = target.closest('[data-bottom-tab]');
  if (tabButton) { app.updateSettings({ bottomOpen: true, bottomTab: tabButton.dataset.bottomTab }, { quiet: true }); return true; }
  if (target.closest('[data-bottom-fold]')) { app.updateSettings({ bottomOpen: false }, { quiet: true }); return true; }
  if (target.closest('[data-bottom-unfold]')) { app.updateSettings({ bottomOpen: true }, { quiet: true }); return true; }
  const step = target.closest('[data-history-step]');
  if (step) { app.goHistory(Number(step.dataset.historyStep)); return true; }
  const comment = target.closest('[data-bottom-comment]');
  if (comment) { app.showComment(comment.dataset.bottomComment); return true; }
  const problem = target.closest('[data-bottom-problem]');
  if (problem) {
    const p = lastProblems[Number(problem.dataset.bottomProblem)];
    if (p?.el?.isConnected) app.revealElement(p.el);
    return true;
  }
  return false;
}
