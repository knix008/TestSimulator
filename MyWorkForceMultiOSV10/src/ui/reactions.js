// The reaction row under a comment: the emoji people chose (with counts) and a small picker to add one.
import { REACTIONS, reactionsOf } from '../domain/reactions.js';
import { esc, L } from './bits.js';

/**
 * scope: 'issue' or 'page' (which comment list the action changes); may: whether this person may react.
 * Each chosen emoji is a button that turns the reaction on or off; its title lists who chose it.
 */
export function reactionBar(ctx, comment, scope, may, pageId = '') {
  const page = pageId ? ` data-page="${esc(pageId)}"` : '';
  const userId = ctx.user?.id || '';
  const nameOf = (id) => (ctx.ws.users || []).find((user) => user.id === id)?.name || '';
  const chips = reactionsOf(comment).map(({ emoji, people }) => {
    const mine = people.includes(userId);
    const who = people.map(nameOf).filter(Boolean).join(', ');
    return `<button type="button" class="reaction${mine ? ' mine' : ''}" data-action="react" data-scope="${scope}"${page} data-id="${esc(comment.id)}" data-emoji="${esc(emoji)}" title="${esc(who)}"${may ? '' : ' disabled'}><span class="reaction-emoji">${emoji}</span><span>${people.length}</span></button>`;
  }).join('');
  const picker = may ? `<details class="reaction-pick"><summary title="${esc(L('반응 남기기', 'Add a reaction'))}" aria-label="${esc(L('반응 남기기', 'Add a reaction'))}">☺+</summary><div class="reaction-menu">${REACTIONS.map((emoji) => `<button type="button" data-action="react" data-scope="${scope}"${page} data-id="${esc(comment.id)}" data-emoji="${esc(emoji)}">${emoji}</button>`).join('')}</div></details>` : '';
  if (!chips && !picker) return '';
  return `<div class="reactions">${chips}${picker}</div>`;
}
