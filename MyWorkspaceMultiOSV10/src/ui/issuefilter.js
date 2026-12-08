// The filter bar over the issue list: a drop-down per condition whose choices are what the project's issues
// hold (issue-filter.js filterOptions, each with how many issues have it), a box for words, the saved filters,
// and buttons to clear, save or update. Nothing is typed in a special form.

import { cleanFilter, filterOptions, isEmptyFilter } from '../domain/issue-filter.js';
import { visibleFilters } from '../domain/store.js';
import { esc, icon, L, nameOf } from './bits.js';

/** This project's filter state in the issue list: { conditions, filterId } (filterId: the saved filter in use). */
export function issueFilterState(ctx, projectId = ctx.project?.id) {
  const state = ctx.ui.issueFilters?.[projectId] || {};
  return { conditions: cleanFilter(state.conditions), filterId: state.filterId || '' };
}

const word = (item) => L(item.ko || item.name || item.en || item.id, item.en || item.name || item.ko || item.id);

function fieldSelect(field, chosen) {
  const values = chosen || [];
  const known = new Set(field.options.map((option) => option.id));
  const label = word(field);
  let html = `<option value="">${esc(`${label}: ${L('모두', 'All')}`)}</option>`;
  // A saved filter may hold more than one value for a condition: they show as one entry until another is chosen.
  if (values.length > 1 || (values.length === 1 && !known.has(values[0]))) {
    const names = values.map((value) => { const option = field.options.find((item) => item.id === value); return option ? word(option) : value; });
    html += `<option value="__keep__" selected>${esc(`${label}: ${names.join(', ')}`)}</option>`;
  }
  html += field.options.map((option) => `<option value="${esc(option.id)}"${values.length === 1 && values[0] === option.id ? ' selected' : ''}>${esc(`${label}: ${word(option)} (${option.count})`)}</option>`).join('');
  return `<select class="finder-facet${values.length ? ' on' : ''}" data-filter-field="${esc(field.id)}" title="${esc(label)}" aria-label="${esc(label)}">${html}</select>`;
}

/** The bar: saved filters, words, the main conditions; "More" opens the rest. The buttons are issueFilterTools. */
export function issueFilterBar(ctx) {
  const project = ctx.project;
  const { conditions, filterId } = issueFilterState(ctx);
  const fields = filterOptions(ctx.ws, project, { user: ctx.user, now: ctx.now });
  const more = Boolean(ctx.ui.filterMore);
  const main = fields.filter((field) => field.main);
  const rest = fields.filter((field) => !field.main);
  const saved = visibleFilters(project, ctx.user?.id);
  const current = saved.find((filter) => filter.id === filterId) || null;
  const savedSelect = `<select class="finder-facet${current ? ' on' : ''}" data-choose="saved-filter" title="${esc(L('저장한 필터', 'Saved filters'))}" aria-label="${esc(L('저장한 필터', 'Saved filters'))}">
      <option value="">${esc(L('저장한 필터: 없음', 'Saved filter: none'))}</option>
      ${saved.map((filter) => `<option value="${esc(filter.id)}"${filter.id === filterId ? ' selected' : ''}>${esc(nameOf(filter))}</option>`).join('')}
    </select>`;
  return `<div class="issue-filter" role="search" aria-label="${esc(L('이슈 필터', 'Issue filter'))}">
    <div class="finder">${savedSelect}<label class="quick-search">${icon('search')}<input id="issue-filter-text" value="${esc(conditions.text || '')}" placeholder="${esc(L('낱말로 찾기', 'Find by words'))}" aria-label="${esc(L('낱말로 찾기', 'Find by words'))}"></label>${main.map((field) => fieldSelect(field, conditions[field.id])).join('')}</div>
    ${more ? `<div class="finder filter-more">${rest.map((field) => fieldSelect(field, conditions[field.id])).join('') || `<span class="muted">${L('더 고를 조건이 없습니다.', 'No other conditions to choose.')}</span>`}</div>` : ''}
  </div>`;
}

/** The bar's buttons (they sit on the line under it, beside the count): More, Clear, Update filter, Save as filter. */
export function issueFilterTools(ctx) {
  const { conditions, filterId } = issueFilterState(ctx);
  const fields = filterOptions(ctx.ws, ctx.project, { user: ctx.user, now: ctx.now });
  const more = Boolean(ctx.ui.filterMore);
  const restOn = fields.filter((field) => !field.main && conditions[field.id]).length;
  const current = visibleFilters(ctx.project, ctx.user?.id).find((filter) => filter.id === filterId) || null;
  const changed = current && JSON.stringify(cleanFilter(current.conditions)) !== JSON.stringify(conditions);
  const mayUpdate = current && current.ownerId && (current.ownerId === ctx.user?.id);
  return `<span class="filter-tools">
      <button type="button" class="button${more ? ' on' : ''}" data-action="filter-more" aria-pressed="${more}">${icon('filter')}<span>${L('더 보기', 'More')}${restOn ? ` (${restOn})` : ''}</span></button>
      <button type="button" class="button" data-action="filter-clear"${isEmptyFilter(conditions) && !filterId ? ' disabled' : ''}>${icon('close')}<span>${L('지우기', 'Clear')}</span></button>
      ${changed && mayUpdate ? `<button type="button" class="button" data-action="update-filter-conditions" data-id="${esc(current.id)}">${icon('save')}<span>${L('필터 고치기', 'Update filter')}</span></button>` : ''}
      <button type="button" class="button" data-action="save-filter"${isEmptyFilter(conditions) ? ' disabled' : ''}>${icon('save')}<span>${L('필터로 저장', 'Save as filter')}</span></button>
    </span>`;
}
