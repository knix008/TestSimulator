// Left panel › Structure: the whole structure of the open note as a tree. Headings nest by level; under each
// heading its blocks in order — properties, paragraphs, lists (bullet, numbered, tasks with done/total),
// tables (rows × columns), code (language), math, callouts (type), quotes, pictures, embeds, diagrams and
// charts, rules, footnotes. Every node folds (state.structureFolded, per note) and jumps to its line
// (data-goto-line, 0-based like the outline).
import { t } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml as h } from '../ui/dom.js';

const short = (text, n = 48) => { const s = String(text).replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const plain = (text) => text.replace(/!?\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g, (_, a, b) => b || a).replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_~=`>#]+/g, '').trim();

/**
 * The note's structure: a root { kind: 'root', children } whose children are blocks and heading nodes
 * ({ kind: 'heading', level, text, line, children }). Each block: { kind, label, line, detail?, children? }.
 */
export function parseStructure(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const root = { kind: 'root', level: 0, children: [] };
  const stack = [root];
  const parent = () => stack[stack.length - 1];
  const add = (node) => { parent().children.push(node); return node; };
  let i = 0;
  // Properties (front matter).
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((l, n) => n > 0 && (l.trim() === '---' || l.trim() === '...'));
    if (end > 0) {
      const keys = lines.slice(1, end).map((l) => /^([\p{L}\p{N}_-]+):/u.exec(l)?.[1]).filter(Boolean);
      add({ kind: 'properties', label: t('structure.properties', { n: keys.length }), line: 0, children: keys.map((key) => ({ kind: 'property', label: key, line: lines.findIndex((l) => l.startsWith(`${key}:`)) })) });
      i = end + 1;
    }
  }
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) { i++; continue; }
    // Headings: close deeper or equal levels, then open this one.
    const heading = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      while (stack.length > 1 && parent().level >= level) stack.pop();
      const node = add({ kind: 'heading', level, label: plain(heading[2]) || '…', line: i, children: [] });
      stack.push(node);
      i++; continue;
    }
    // Fenced code, diagrams, charts.
    const fence = /^(`{3,}|~{3,})\s*([\w+-]*)/.exec(trimmed);
    if (fence) {
      const start = i;
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) i++;
      const lang = fence[2].toLowerCase();
      const body = lines.slice(start + 1, i);
      i++;
      if (lang === 'mermaid') add({ kind: 'diagram', label: t('structure.diagram', { type: (body.find((l) => l.trim())?.trim().split(/\s+/)[0]) || 'mermaid' }), line: start });
      else if (lang === 'chart') add({ kind: 'chart', label: t('structure.chart', { type: (/type:\s*(\w+)/.exec(body.join('\n'))?.[1]) || '' }), line: start });
      else add({ kind: 'code', label: t('structure.code', { lang: lang || t('structure.codePlain'), n: body.length }), line: start });
      continue;
    }
    // Math block.
    if (trimmed.startsWith('$$')) {
      const start = i;
      if (!(trimmed.length > 2 && trimmed.endsWith('$$') && trimmed !== '$$')) { i++; while (i < lines.length && !lines[i].trim().endsWith('$$')) i++; }
      i++;
      add({ kind: 'math', label: t('structure.math'), line: start });
      continue;
    }
    // Callout or quote.
    if (trimmed.startsWith('>')) {
      const start = i;
      while (i < lines.length && lines[i].trim().startsWith('>')) i++;
      const callout = /^>\s*\[!(\w+)\][+-]?\s*(.*)$/.exec(trimmed);
      if (callout) add({ kind: 'callout', label: `${callout[1]}${callout[2] ? ` · ${short(plain(callout[2]), 36)}` : ''}`, line: start });
      else add({ kind: 'quote', label: short(plain(trimmed.replace(/^>\s*/, ''))) || t('structure.quote'), line: start });
      continue;
    }
    // Table.
    if (trimmed.startsWith('|')) {
      const start = i;
      while (i < lines.length && lines[i].trim().startsWith('|')) i++;
      const rows = lines.slice(start, i).filter((l) => !/^\s*\|?\s*:?-{2,}/.test(l));
      const cols = rows[0] ? rows[0].trim().replace(/^\||\|$/g, '').split('|').length : 0;
      add({ kind: 'table', label: t('structure.table', { rows: rows.length, cols }), line: start, detail: short((rows[0] ?? '').trim().replace(/^|||$/g, '').split('|').map((c) => plain(c)).filter(Boolean).join(' · '), 40) });
      continue;
    }
    // Lists (bullet, numbered, tasks) with their items.
    if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
      const start = i;
      const items = [];
      while (i < lines.length && (/^\s*([-*+]|\d+[.)])\s+/.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && items.length))) {
        const m = /^(\s*)([-*+]|\d+[.)])\s+(\[([ xX/-])\]\s+)?(.*)$/.exec(lines[i]);
        if (m) items.push({ depth: Math.floor(m[1].replace(/\t/g, '  ').length / 2), task: m[3] != null, done: m[4] && m[4] !== ' ', text: m[5], line: i, numbered: /\d/.test(m[2]) });
        i++;
      }
      const tasks = items.filter((x) => x.task);
      const kind = tasks.length ? 'tasks' : items[0]?.numbered ? 'numbered' : 'bullets';
      const label = tasks.length ? t('structure.tasks', { done: tasks.filter((x) => x.done).length, n: tasks.length }) : t(`structure.${kind}`, { n: items.length });
      add({ kind, label, line: start, children: items.map((x) => ({ kind: x.task ? (x.done ? 'taskDone' : 'taskTodo') : 'item', label: short(plain(x.text)) || '…', line: x.line, depth: x.depth })) });
      continue;
    }
    // Rule.
    if (/^([-*_])(\s*\1){2,}$/.test(trimmed)) { add({ kind: 'rule', label: t('structure.rule'), line: i }); i++; continue; }
    // Footnote definition.
    if (/^\[\^[^\]]+\]:/.test(trimmed)) { add({ kind: 'footnote', label: short(trimmed), line: i }); i++; continue; }
    // A picture or an embed alone on its line.
    const media = /^!\[\[([^\]|#]+)[^\]]*\]\]$|^!\[([^\]]*)\]\(([^)\s]+)[^)]*\)$/.exec(trimmed);
    if (media) {
      const target = media[1] ?? media[3] ?? '';
      const picture = /\.(png|jpe?g|gif|webp|avif|bmp|svg|ico)$/i.test(target) || target.startsWith('data:image');
      add({ kind: picture ? 'picture' : 'embed', label: short(target.startsWith('data:') ? (media[2] || t('structure.embedded')) : target, 40), line: i });
      i++; continue;
    }
    // Paragraph: until a blank line or another block.
    const start = i;
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|~~~|\$\$|>|\||\s*([-*+]|\d+[.)])\s)/.test(lines[i])) i++;
    if (i === start) i++;
    add({ kind: 'paragraph', label: short(plain(lines.slice(start, i).join(' '))) || '…', line: start });
  }
  return root;
}

const KIND_ICON = {
  heading: 'structureTree', properties: 'docProperties', property: 'tag', paragraph: 'paragraph', bullets: 'listBullet', numbered: 'listNumbered',
  tasks: 'taskList', item: 'dot', taskTodo: 'uncheckAll', taskDone: 'checkAll', table: 'insertTable', code: 'codeBlock', math: 'math', diagram: 'diagram',
  chart: 'chart', callout: 'callout', quote: 'quote', picture: 'picture', embed: 'embed', rule: 'rule', footnote: 'footnote',
};

/** Counts of the kinds, for the summary line. */
function tally(node, out = {}) {
  for (const c of node.children ?? []) { out[c.kind] = (out[c.kind] ?? 0) + 1; if (c.kind === 'heading') tally(c, out); }
  return out;
}

/** The tree's HTML for the open note (or a hint when no note is open). */
export function structureHtml(app) {
  const path = app.activePath();
  const text = path ? app.docText(path) : null;
  if (text == null) return `<p class="panel-hint">${icon('info')}<span>${h(t('structure.noNote'))}</span></p>`;
  const tree = parseStructure(text);
  const folded = new Set((app.state.structureFolded ?? []).filter((k) => k.startsWith(`${path}:`)).map((k) => k.slice(path.length + 1)));
  const rows = [];
  const walk = (node, depth) => {
    for (const child of node.children ?? []) {
      const key = String(child.line);
      const kids = child.children?.length ? child.children : null;
      const isFolded = folded.has(key);
      const name = child.kind === 'heading' ? `<span class="outline-level">H${child.level}</span><span class="tree-name">${h(child.label)}</span>` : `<span class="tree-name">${h(child.label)}</span>${child.detail ? `<span class="structure-detail">${h(child.detail)}</span>` : ''}`;
      rows.push(`<div class="tree-row structure-row kind-${child.kind}" data-goto-line="${child.line}" style="--depth:${depth + (child.depth ?? 0)}" title="${h(child.label)}">${kids ? `<span class="tree-twisty" data-structure-fold="${key}">${icon(isFolded ? 'chevronRight' : 'chevronDown')}</span>` : '<span class="tree-twisty"></span>'}${icon(KIND_ICON[child.kind] ?? 'dot')}${name}${child.kind === 'heading' && kids ? `<span class="tree-count">${kids.length}</span>` : ''}</div>`);
      if (kids && !isFolded) walk(child, depth + 1);
    }
  };
  walk(tree, 0);
  const counts = tally(tree);
  const summary = t('structure.summary', { headings: counts.heading ?? 0, blocks: Object.entries(counts).filter(([k]) => k !== 'heading').reduce((n, [, v]) => n + v, 0) });
  return `<div class="panel-tools structure-tools"><span class="muted structure-summary">${icon('markdownFile')}<span>${h(summary)}</span></span>
      <button class="small-button" data-structure-fold-all="open" title="${h(t('palette.openAll'))}">${icon('chevronDown')}<span>${h(t('palette.openAll'))}</span></button><button class="small-button" data-structure-fold-all="close" title="${h(t('palette.closeAll'))}">${icon('chevronUp')}<span>${h(t('palette.closeAll'))}</span></button></div>
    <div class="tree structure-tree">${rows.join('') || `<p class="panel-hint">${icon('info')}<span>${h(t('structure.empty'))}</span></p>`}</div>`;
}

/** Every foldable node's key in the note (for fold all). */
export function structureKeys(text) {
  const keys = [];
  const walk = (node) => { for (const c of node.children ?? []) { if (c.children?.length) { keys.push(String(c.line)); walk(c); } } };
  walk(parseStructure(text));
  return keys;
}
