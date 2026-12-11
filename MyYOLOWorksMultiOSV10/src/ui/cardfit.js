// Things that must fit the space they get, watched as the page changes and the window resizes:
// - rows of number cards (.metric-cards) as an even grid: every card in one row when they fit at their
//   smallest width, otherwise as few rows as needed with the cards spread evenly (8 cards in 4 + 4, not 6 + 2);
// - the work views' button bars (.view-bar) and the view tabs (.tab-strip) are never cut off: when they do
//   not fit, buttons lose their labels one by one from the right end (the tooltip still names them),
//   the main button and the open tab last.

const MIN_CARD = 124;
const MAX_CARD = 260;
const GAP = 8;

function fitCards(cards) {
  const n = cards.childElementCount;
  if (!n) return;
  const width = cards.parentElement?.clientWidth || cards.clientWidth;
  if (!width) return;
  const fits = Math.max(1, Math.floor((width + GAP) / (MIN_CARD + GAP)));
  const columns = n <= fits ? n : Math.ceil(n / Math.ceil(n / fits));
  const template = `repeat(${columns}, minmax(0, 1fr))`;
  if (cards.style.gridTemplateColumns !== template) cards.style.gridTemplateColumns = template;
  const max = `${columns * MAX_CARD + (columns - 1) * GAP}px`;
  if (cards.style.maxWidth !== max) cards.style.maxWidth = max;
}

const overflows = (bar) => bar.scrollWidth > bar.clientWidth + 1;

/** The fewest labels taken away so that the bar fits: from the right end, the main button's and the open tab's last. */
function fitBar(bar) {
  if (!bar.isConnected || !bar.clientWidth) return;
  const items = [...bar.querySelectorAll('.view-button, .tab')].filter((e) => e.querySelector(':scope > span'));
  for (const item of items) item.classList.remove('bare');
  if (!overflows(bar)) return;
  const order = [...items.filter((e) => !e.matches('.primary, .active')).reverse(), ...items.filter((e) => e.matches('.primary, .active'))];
  for (const item of order) {
    item.classList.add('bare');
    if (!overflows(bar)) return;
  }
}

/** Starts fitting everything under `root`, now and whenever something appears or its space changes. */
export function watchCards(root = document.body) {
  const seen = new WeakSet();
  const sizes = new ResizeObserver((entries) => {
    for (const entry of entries) {
      const element = entry.target;
      if (element.matches('.view-bar, .tab-strip')) fitBar(element);
      else for (const cards of element.querySelectorAll(':scope > .metric-cards')) fitCards(cards);
    }
  });
  const scan = () => {
    for (const cards of root.querySelectorAll('.metric-cards')) {
      if (seen.has(cards)) continue;
      seen.add(cards);
      fitCards(cards);
      const parent = cards.parentElement;
      if (parent && !seen.has(parent)) { seen.add(parent); sizes.observe(parent); }
    }
    for (const bar of root.querySelectorAll('.view-bar, .tab-strip')) {
      if (seen.has(bar)) continue;
      seen.add(bar);
      fitBar(bar);
      sizes.observe(bar);
    }
  };
  new MutationObserver((records) => { if (records.some((r) => r.addedNodes.length)) scan(); }).observe(root, { childList: true, subtree: true });
  scan();
  // Fonts and the language change label widths without a new element.
  return { refit: () => { for (const bar of root.querySelectorAll('.view-bar, .tab-strip')) fitBar(bar); } };
}
