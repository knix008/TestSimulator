// A help document (doc/UsersGuide.html, doc/Tutorial.html) as the document model of content.js, so the print window
// lays it out, previews, prints and saves it exactly like a report. The chapters (h2) are the sections to choose from.
//
// Texts are lists of runs [{ s, b, i, code }] (paginate.js). Lists: { t: 'bullets', ordered, items: [{ text, mark, depth }] }.

const LISTS = new Set(['UL', 'OL']);

/** The text of an element as runs; anchors ("#"), pictures and nested lists are left out. */
export function inlineRuns(node, style = {}, out = []) {
  for (const child of node.childNodes) {
    if (child.nodeType === 3) {
      const s = child.data.replace(/\s+/g, ' ');
      if (s) out.push({ s, ...style });
    } else if (child.nodeType === 1) {
      const tag = child.tagName.toUpperCase();
      if (tag === 'BR') out.push({ s: '\n', ...style });
      else if (tag === 'IMG' || LISTS.has(tag) || child.classList.contains('anchor')) continue;
      else inlineRuns(child, tag === 'STRONG' || tag === 'B' ? { ...style, b: true } : tag === 'EM' || tag === 'I' ? { ...style, i: true } : tag === 'CODE' ? { ...style, code: true } : style, out);
    }
  }
  return out;
}

/** Runs without the white space around them; [] when there is no text. */
function trimRuns(runs) {
  const out = runs.map((r) => ({ ...r }));
  while (out.length) { out[0].s = out[0].s.trimStart(); if (out[0].s) break; out.shift(); }
  while (out.length) { const last = out[out.length - 1]; last.s = last.s.trimEnd(); if (last.s) break; out.pop(); }
  return out;
}
const textOf = (node) => trimRuns(inlineRuns(node));
const plain = (runs) => runs.map((r) => r.s).join('');

function listItems(list, depth, out) {
  const ordered = list.tagName.toUpperCase() === 'OL';
  let n = Number(list.getAttribute('start')) || 1;
  for (const li of list.children) {
    out.push({ text: textOf(li), mark: ordered ? `${n}.` : depth ? '–' : '•', depth });
    n += 1;
    for (const inner of li.children) if (LISTS.has(inner.tagName.toUpperCase())) listItems(inner, depth + 1, out);
  }
  return out;
}

/**
 * `doc`: the parsed page; `base`: its address (pictures are given relative to it).
 * Returns { title, blocks, sections: [ids], labels: { id: text }, compactPictures } (compactPictures: paginate.js).
 */
export function documentModel(doc, base) {
  const main = doc.querySelector('main') ?? doc.body;
  const title = plain(textOf(doc.querySelector('h1') ?? doc.querySelector('title')));
  const blocks = []; const sections = []; const labels = {};
  let section = null;
  const open = (label) => { section = `c${sections.length}`; sections.push(section); labels[section] = label; };
  const add = (block) => { if (!section) open(title); blocks.push({ section, ...block }); };
  const picture = (img) => add({ t: 'image', src: new URL(img.getAttribute('src'), base).href, caption: img.getAttribute('alt') || '' });
  const walk = (parent) => {
    for (const el of parent.children) {
      const tag = el.tagName.toUpperCase();
      if (tag === 'H1') continue;
      if (tag === 'H2') { const runs = textOf(el); open(plain(runs)); add({ t: 'h2', text: runs }); } else if (/^H[3-6]$/.test(tag)) add({ t: 'h3', text: textOf(el) });
      else if (LISTS.has(tag)) { add({ t: 'bullets', ordered: tag === 'OL', items: listItems(el, 0, []) }); el.querySelectorAll('img').forEach(picture); } else if (tag === 'TABLE') {
        const rows = [...el.querySelectorAll('tr')].map((tr) => [...tr.children].map(textOf));
        if (rows.length) add({ t: 'table', head: rows[0], align: [], rows: rows.slice(1) });
      } else if (tag === 'IMG') picture(el);
      else if (tag === 'PRE') add({ t: 'p', text: [{ s: el.textContent.replace(/\n$/, ''), code: true }] });
      else if (tag === 'P' || tag === 'BLOCKQUOTE') {
        const runs = textOf(el);
        if (runs.length) add({ t: tag === 'P' ? 'p' : 'note', text: runs });
        el.querySelectorAll('img').forEach(picture);
      } else if (!['HR', 'NAV', 'SCRIPT', 'STYLE'].includes(tag)) walk(el);
    }
  };
  walk(main);
  return { title, blocks, sections, labels, compactPictures: true };
}
