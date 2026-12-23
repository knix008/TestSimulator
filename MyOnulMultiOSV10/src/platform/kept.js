/**
 * What the cards showed last, for a page that has no program behind it to remember it: in
 * the browser's own store. The desktop keeps this in keeper.rs.
 */
const KEY = "myonul.cache.v2";
const MAX_AGE = 24 * 3600_000;

export function createKept(now = () => Date.now()) {
  return {
    async keptAreas(keys) {
      try {
        const saved = JSON.parse(localStorage.getItem(KEY) || "null") || {};
        return Object.fromEntries(keys.filter((key) => now() - saved[key]?.time < MAX_AGE).map((key) => [key, saved[key]]));
      } catch {
        // A broken or blocked store only means an empty start.
        return {};
      }
    },
    async keepAreas({ cards, entries }) {
      try {
        const good = cards.filter((card) => entries[card.area] && !entries[card.area].error);
        localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(good.map((card) => [card.key, entries[card.area]]))));
      } catch {
        /* full or blocked: the next start reads everything anew */
      }
    },
  };
}
