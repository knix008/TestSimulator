// Reactions on a comment: a small set of emoji, each with the people who chose it.
//   comment.reactions = { '👍': ['u1', 'u3'], '🎉': ['u2'] }

export const REACTIONS = ['👍', '❤️', '🎉', '😄', '👀', '🙏'];

/** Turns one person's reaction on or off. Returns true when it is now on. */
export function toggleReactionOn(comment, emoji, userId) {
  if (!REACTIONS.includes(emoji)) throw new Error('not-found');
  if (!userId) throw new Error('permission');
  const all = comment.reactions && typeof comment.reactions === 'object' ? comment.reactions : {};
  const people = Array.isArray(all[emoji]) ? all[emoji] : [];
  const on = !people.includes(userId);
  const next = on ? [...people, userId] : people.filter((id) => id !== userId);
  if (next.length) all[emoji] = next;
  else delete all[emoji];
  if (Object.keys(all).length) comment.reactions = all;
  else delete comment.reactions;
  return on;
}

/** The reactions a comment has, in the set's order: [{ emoji, people }]. */
export function reactionsOf(comment) {
  const all = comment?.reactions || {};
  return REACTIONS.filter((emoji) => (all[emoji] || []).length).map((emoji) => ({ emoji, people: all[emoji] }));
}
