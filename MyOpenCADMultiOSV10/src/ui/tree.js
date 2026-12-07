// The model tree (left panel, "Model" tab): the document, then its objects — each under the object that
// uses or holds it (a cut under its base and tool, a body's features under the body), with the type's icon,
// the label, an eye to show/hide, and marks for an error (red), an out-of-date result (blue) and the active
// body (bold). Rows carry data-* fields; the app handles the clicks.
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { typeOf } from '../core/types.js';
import { errorText } from '../i18n/error-words.js';

/** Rows of the tree in display order: [{ obj, depth, hasChildren, path }]. */
export function treeRows(doc, expanded, { filter = '' } = {}) {
  const rows = [];
  if (!doc) return rows;
  const q = filter.trim().toLowerCase();
  const seen = new Set();
  const visit = (obj, depth, path) => {
    if (seen.has(`${path}/${obj.name}`) || depth > 30) return;
    seen.add(`${path}/${obj.name}`);
    const kids = doc.childrenOf(obj).map((n) => doc.get(n)).filter(Boolean);
    const key = `${path}/${obj.name}`;
    const match = !q || obj.label.toLowerCase().includes(q) || obj.name.toLowerCase().includes(q);
    if (match) rows.push({ obj, depth: q ? 0 : depth, hasChildren: kids.length > 0 && !q, key });
    if (q || expanded.has(key)) for (const k of kids) visit(k, depth + 1, key);
  };
  for (const o of doc.roots()) visit(o, 0, '');
  return rows;
}

export function treeHtml(doc, { expanded, selected = new Set(), L = 'ko', activeBody = null, filter = '', editing = null } = {}) {
  if (!doc) return `<div class="tree-empty">${icon('info')}<span>${escapeHtml(L === 'ko' ? '열린 문서가 없습니다.' : 'No document is open.')}</span></div>`;
  const rows = treeRows(doc, expanded, { filter });
  const head = `<div class="tree-row tree-doc ${selected.size ? '' : 'current'}" data-tree-doc role="treeitem" aria-level="1" title="${escapeHtml(doc.label)}">${icon('document')}<span class="tree-label">${escapeHtml(doc.label)}</span><span class="tree-count">${doc.list().length}</span></div>`;
  const body = rows.map(({ obj, depth, hasChildren, key }) => {
    const def = typeOf(obj.type);
    const state = doc.state.get(obj.name);
    const result = doc.results.get(obj.name);
    const error = state === 'error' || result?.error;
    const touched = state === 'touched';
    const visible = obj.view?.Visibility !== false;
    const open = expanded.has(key);
    const tip = [obj.label, `${obj.name} · ${(L === 'ko' ? def?.ko : def?.en) ?? obj.type}`, error ? `⚠ ${errorText(result?.error, L)}` : '', result?.warnings?.length ? `△ ${result.warnings.join('; ')}` : ''].filter(Boolean).join('\n');
    return `<div class="tree-row ${selected.has(obj.name) ? 'selected' : ''} ${visible ? '' : 'hidden-obj'} ${error ? 'error' : ''} ${touched ? 'touched' : ''} ${obj.name === activeBody || (obj.name === doc?.meta?.activeAssembly && obj.type === 'asm.assembly') ? 'active-body' : ''} ${obj.name === editing ? 'editing' : ''}" role="treeitem" aria-level="${depth + 2}" aria-selected="${selected.has(obj.name)}" ${hasChildren ? `aria-expanded="${open}"` : ''} data-tree-obj="${escapeHtml(obj.name)}" data-tree-key="${escapeHtml(key)}" draggable="true" style="--depth:${depth}" title="${escapeHtml(tip)}">
      ${hasChildren ? `<button class="tree-twist" data-tree-toggle="${escapeHtml(key)}" tabindex="-1" aria-label="${escapeHtml(open ? (L === 'ko' ? '접기' : 'Collapse') : (L === 'ko' ? '펼치기' : 'Expand'))}">${icon(open ? 'chevronDown' : 'chevronRight')}</button>` : '<span class="tree-twist-pad"></span>'}
      ${icon(def?.icon ?? 'cube')}
      <span class="tree-label">${escapeHtml(obj.label)}</span>
      ${doc.meta?.frozen?.includes(obj.name) ? `<span class="tree-mark frozen" title="${escapeHtml(L === 'ko' ? '고정됨 (다시 계산하지 않음)' : 'Frozen (not recomputed)')}">${icon('freeze')}</span>` : ''}
      ${error ? `<span class="tree-mark error" title="${escapeHtml(errorText(result?.error, L))}">${icon('warning')}</span>` : touched ? `<span class="tree-mark touched" title="${escapeHtml(L === 'ko' ? '다시 계산 필요' : 'Needs recompute')}">${icon('recompute')}</span>` : ''}
      <button class="tree-eye" data-tree-eye="${escapeHtml(obj.name)}" tabindex="-1" title="${escapeHtml(visible ? (L === 'ko' ? '숨기기 (Space)' : 'Hide (Space)') : (L === 'ko' ? '보이기 (Space)' : 'Show (Space)'))}">${icon(visible ? 'eye' : 'eyeOff')}</button>
    </div>`;
  }).join('');
  return `<div class="tree" role="tree" aria-label="${escapeHtml(L === 'ko' ? '모델 트리' : 'Model tree')}">${head}${body}</div>`;
}
