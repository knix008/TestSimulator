// A long list of plain entries in a menu (fonts, a document's own styles) is cut into parts named after
// their first and last entry, so that no menu runs down the whole screen. The menus themselves are
// written with at most MOST rows a level (commands.js).

/** The rows a menu may have. */
export const MOST = 18;

const row = (item) => item !== 'sep' && !item.bar && !item.look;
export const rows = (items) => items.filter(row).length;

/** A long run of plain entries in parts, "first – last"; the part with the current one is ticked. */
function parts(items) {
  // (Colours are chosen by eye, not by name: they stay together.)
  const plain = (x) => row(x) && !x.items && !x.flag && !x.id;
  let best = [0, 0];
  for (let i = 0, from = 0; i <= items.length; i += 1) if (i === items.length || !plain(items[i])) { if (i - from > best[1] - best[0]) best = [from, i]; from = i + 1; }
  const run = items.slice(...best);
  const others = rows(items) - run.length;
  if (run.length < 8 || others > MOST - 2) return items;
  const count = Math.ceil(run.length / Math.min(MOST, Math.max(12, Math.ceil(run.length / (MOST - others)))));
  if (count > MOST - others) return [...items.slice(0, best[0]), ...bundle(run, MOST - others), ...items.slice(best[1])];
  return [...items.slice(0, best[0]), ...bundle(run, count), ...items.slice(best[1])];
}
function bundle(run, count) {
  const size = run.length / count;
  return Array.from({ length: count }, (_, i) => run.slice(Math.round(i * size), Math.round((i + 1) * size))).map((part) => ({
    label: `${part[0].label} – ${part[part.length - 1].label}`, icon: part[0].icon, inline: false,
    checked: part.some((x) => x.checked !== undefined) ? part.some((x) => x.checked) : undefined,
    items: part,
  }));
}

/** The items with every level at most MOST rows, as far as the subjects and plain lists allow. */
export function foldMenu(items) {
  let list = items;
  if (rows(list) > MOST) list = parts(list);
  return list.map((x) => (x === 'sep' || x.bar || x.look || !x.items ? x : { ...x, items: foldMenu(x.items) }));
}
