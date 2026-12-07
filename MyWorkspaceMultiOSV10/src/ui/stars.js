// The star button (on an issue, a page, a workspace, a document, a project) and the "Starred" and
// "Recently viewed" lists of the navigation. See domain/favorites.js.
import { isStarred, resolveItems, starredItems } from '../domain/favorites.js';
import { esc, icon, L } from './bits.js';

/** A small star that stars the item or takes the star away. */
export function starButton(ctx, kind, id) {
  if (!ctx.user || !id) return '';
  const on = isStarred(ctx.user, kind, id);
  const label = on ? L('즐겨찾기에서 빼기', 'Remove from starred') : L('즐겨찾기에 추가', 'Add to starred');
  return `<button type="button" class="star-button${on ? ' on' : ''}" data-action="toggle-star" data-kind="${esc(kind)}" data-id="${esc(id)}" title="${esc(label)}" aria-label="${esc(label)}" aria-pressed="${on ? 'true' : 'false'}">${icon('star')}</button>`;
}

/** The action that opens an item (the same ones the rest of the program uses). */
function openAttrs(item) {
  if (item.kind === 'issue') return `data-action="open-starred-issue" data-id="${esc(item.id)}" data-project="${esc(item.projectId || '')}"`;
  if (item.kind === 'page') return `data-action="open-article" data-id="${esc(item.id)}" data-space="${esc(item.spaceId || '')}"`;
  if (item.kind === 'space') return `data-action="open-workspace" data-id="${esc(item.id)}"`;
  if (item.kind === 'document') return `data-action="open-doc" data-id="${esc(item.id)}"`;
  return `data-action="activate" data-id="${esc(item.id)}"`;
}

function itemRow(item) {
  const title = item.sub ? `${item.sub} · ${item.title}` : item.title;
  return `<button type="button" class="nav-button nav-item-row" ${openAttrs(item)} title="${esc(title)}">${icon(item.glyph)}<span>${item.kind === 'issue' ? `<small>${esc(item.sub)}</small> ` : ''}${esc(item.title || '')}</span></button>`;
}

/** "Starred" and "Recently viewed" groups for the navigation's "My work" section. */
export function favoritesNav(ctx, recent = []) {
  if (!ctx.user) return '';
  const starred = starredItems(ctx.ws, ctx.user.id);
  const seen = resolveItems(ctx.ws, ctx.user.id, recent).slice(0, 8);
  const group = (glyph, title, rows, none) => `<div class="nav-group"><div class="nav-section nav-group-head">${icon(glyph)}${esc(title)}</div><div class="nav-group-items">${rows || `<p class="muted nav-empty">${esc(none)}</p>`}</div></div>`;
  return group('star', L('즐겨찾기', 'Starred'), starred.map(itemRow).join(''), L('별표를 누른 항목이 여기 모입니다.', 'Items you star gather here.'))
    + group('clock', L('최근 본 항목', 'Recently viewed'), seen.map(itemRow).join(''), L('아직 없습니다.', 'Nothing yet.'));
}
