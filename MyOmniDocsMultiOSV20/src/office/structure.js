// "Structure": the tab the left panel of every editor opens with. It shows what the document is made of,
// as groups that fold (headings, sheets, slides, pages, tables, pictures…) with a tree of rows in each.
// A row: { text, icon, act, meta, tip, current, id, children }. A row with children folds by its id
// (or by `foldAct`, when the editor itself knows what is folded: `shut`).
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { empty } from './panel.js';

export const structureTab = (id = 'structure') => [id, 'outline', t('panel.structure')];

/** What was folded (or unfolded, for a row that starts folded): kept while the program runs. */
const turned = new Set();
const MOST = 400;

const attrs = (row) => (row.data ? Object.entries(row.data).map(([k, v]) => ` data-${k}="${escapeHtml(String(v))}"`).join('') : '');

function rowHtml(row, depth) {
  const kids = row.children ?? [];
  const shut = kids.length > 0 && (row.foldAct ? Boolean(row.shut) : turned.has(row.id) !== Boolean(row.shut));
  const words = row.text || '—';
  const fold = kids.length
    ? `<button type="button" class="st-fold" ${row.foldAct ? `data-act="${escapeHtml(row.foldAct)}"` : `data-structure-fold="${escapeHtml(row.id)}"`} aria-expanded="${!shut}" title="${escapeHtml(t('panel.structure.fold'))}" aria-label="${escapeHtml(t('panel.structure.fold'))}">${icon('chevronDown', 'icon tiny')}</button>`
    : '<span class="st-fold" aria-hidden="true"></span>';
  return `<div class="st-node ${shut ? 'shut' : ''}"><div class="st-row ${row.current ? 'current' : ''}" style="--depth:${depth}">${fold}<button type="button" class="st-name"${row.act ? ` data-act="${escapeHtml(row.act)}"` : ''}${attrs(row)} title="${escapeHtml(row.tip ?? words)}">${icon(row.icon)}<span>${escapeHtml(words)}</span>${row.meta ? `<small>${escapeHtml(String(row.meta))}</small>` : ''}</button></div>${kids.length ? `<div class="st-kids">${rowsHtml(kids, depth + 1)}</div>` : ''}</div>`;
}
/** Very long lists are cut, and say so. */
const rowsHtml = (rows, depth) => rows.slice(0, MOST).map((r) => rowHtml(r, depth)).join('') + (rows.length > MOST ? `<div class="st-more">${escapeHtml(t('panel.structure.more', { n: (rows.length - MOST).toLocaleString() }))}</div>` : '');

/** A group with its name and count; `body` stands in for the rows when the editor draws them itself. */
function groupHtml(g) {
  const id = `group.${g.id}`;
  const shut = turned.has(id);
  return `<section class="st-node st-group ${shut ? 'shut' : ''}"><button type="button" class="insert-group" data-structure-fold="${escapeHtml(id)}" aria-expanded="${!shut}">${icon('chevronDown', 'icon tiny')}<span>${escapeHtml(g.name)}</span><small>${(g.count ?? g.rows.length).toLocaleString()}</small></button><div class="st-kids">${g.body ?? rowsHtml(g.rows, 0)}</div></section>`;
}

/** The body of the tab; groups without rows are left out. */
export function structureBody(groups, { none, after = '' } = {}) {
  const shown = groups.filter((g) => g && (g.body ? g.count : g.rows.length));
  return `<div class="structure">${shown.map(groupHtml).join('') || empty('outline', none ?? t('panel.structure.none'))}</div>${after}`;
}

/** Rows with a level (headings, bookmarks) as a tree. */
export function nested(rows) {
  const top = [];
  const stack = [{ level: -1, children: top }];
  for (const { level, ...row } of rows) {
    while (stack.length > 1 && stack[stack.length - 1].level >= level) stack.pop();
    row.children = [];
    stack[stack.length - 1].children.push(row);
    stack.push({ level, children: row.children });
  }
  return top;
}

// Folding changes the page only: the panel is drawn the same way the next time.
document.addEventListener('click', (event) => {
  const at = event.target.closest?.('[data-structure-fold]');
  if (!at) return;
  const id = at.dataset.structureFold;
  if (!turned.delete(id)) turned.add(id);
  const shut = at.closest('.st-node').classList.toggle('shut');
  at.setAttribute('aria-expanded', String(!shut));
});

/** The panel keeps its place when it is drawn again; the row of what is current stays in sight when it changed. */
export function keepPlace(host, key, draw) {
  const scroller = () => host.querySelector('.structure')?.closest('.panel-body');
  const words = () => host.querySelector('.structure .st-row.current .st-name')?.title ?? '';
  const before = scroller() && host.structureKey === key ? { top: scroller().scrollTop, current: words() } : null;
  draw();
  const now = scroller();
  host.structureKey = now ? key : '';
  if (!now) return;
  if (before) now.scrollTop = before.top;
  const row = host.querySelector('.structure .st-row.current');
  if (row && words() !== before?.current) row.scrollIntoView({ block: 'nearest' });
}
