// What a note contains, read once per change: properties, links and embeds, tags, headings, block ids,
// tasks and list items. Code blocks, inline code, math and comments are not searched for links.
import { parseWikiTarget } from './markdown.js';
import { propertyAliases, propertyTags, splitFrontmatter } from './frontmatter.js';

const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const ATX = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const TAG = /(^|[\s(（,.;:!?'"“‘])#([\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/gu;
const TASK = /^(\s*)([-+*]|\d+[.)])\s+\[(.)\]\s?(.*)$/;
const LIST = /^(\s*)([-+*]|\d+[.)])\s+(.*)$/;
const BLOCK = /\s\^([A-Za-z0-9-]+)\s*$/;

/** Blanks out inline code and inline math (same length, so columns stay right). */
const blankCode = (line) => line.replace(/(`+)[\s\S]*?\1/g, (m) => ' '.repeat(m.length)).replace(/%%.*?%%/g, (m) => ' '.repeat(m.length));

export function parseNote(text) {
  const source = String(text ?? '').replace(/\r\n?/g, '\n');
  const { frontmatter, bodyStart } = splitFrontmatter(source);
  const lines = source.split('\n');
  const links = [];
  const tags = [];
  const headings = [];
  const blocks = [];
  const tasks = [];
  const listItems = [];
  let fence = null;
  let comment = false;
  let math = false;
  for (let line = bodyStart; line < lines.length; line++) {
    const raw = lines[line];
    const f = FENCE.exec(raw);
    if (fence) { if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !raw.trim().slice(f[1].length).trim()) fence = null; continue; }
    if (f) { fence = f[1]; continue; }
    if (comment) { if (raw.includes('%%')) comment = false; continue; }
    if (/^\s*%%/.test(raw) && !/%%.*%%/.test(raw.trim().slice(2))) { comment = true; continue; }
    if (math) { if (/\$\$\s*$/.test(raw)) math = false; continue; }
    if (/^\s*\$\$/.test(raw)) {
      if (!raw.trim().slice(2).includes('$$')) math = true;
      continue;
    }
    const clean = blankCode(raw);
    const h = ATX.exec(clean);
    if (h) headings.push({ level: h[1].length, text: h[2].replace(BLOCK, '').replace(/\[\[([^\]|]*\|)?([^\]]+)\]\]/g, '$2').trim(), line });
    const b = BLOCK.exec(clean);
    if (b) blocks.push({ id: b[1], line });
    const t = TASK.exec(clean);
    if (t) tasks.push({ line, mark: t[3], done: t[3] !== ' ', text: t[4].replace(BLOCK, ''), indent: t[1].length });
    const li = LIST.exec(clean);
    if (li) listItems.push({ line, indent: li[1].length, task: Boolean(t) });
    let m;
    const wiki = /(!?)\[\[([^\]\n]+?)\]\]/g;
    while ((m = wiki.exec(clean))) {
      const parsed = parseWikiTarget(m[2]);
      links.push({ ...parsed, original: m[0], embed: m[1] === '!', kind: 'wiki', line, col: m.index });
    }
    const md = /(!?)\[([^\]\n]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
    while ((m = md.exec(clean))) {
      const href = m[3];
      if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('#')) continue;
      let target = href;
      try { target = decodeURI(href); } catch { /* keep */ }
      const hash = target.indexOf('#');
      const path = (hash >= 0 ? target.slice(0, hash) : target);
      const sub = hash >= 0 ? target.slice(hash + 1) : '';
      links.push({ path, sub, alias: m[2], heading: sub && !sub.startsWith('^') ? sub : '', block: sub.startsWith('^') ? sub.slice(1) : '', original: m[0], embed: m[1] === '!', kind: 'md', line, col: m.index });
    }
    if (!/^\s{0,3}#{1,6}\s*$/.test(clean)) {
      const tagLine = clean.replace(/\[\[[^\]]*\]\]|\]\([^)]*\)|https?:\/\/\S+/g, (s) => ' '.repeat(s.length));
      while ((m = TAG.exec(tagLine))) {
        if (h && m.index + m[1].length === tagLine.indexOf('#')) { /* "# Heading" is not a tag */ }
        tags.push({ tag: m[2], line, col: m.index + m[1].length });
      }
    }
  }
  // Property links ("related: [[Note]]").
  if (frontmatter) {
    const visit = (value, key) => {
      if (Array.isArray(value)) value.forEach((v) => visit(v, key));
      else if (typeof value === 'string') {
        for (const m of value.matchAll(/\[\[([^\]\n]+?)\]\]/g)) links.push({ ...parseWikiTarget(m[1]), original: m[0], embed: false, kind: 'property', key, line: 0, col: 0 });
      }
    };
    for (const [key, value] of Object.entries(frontmatter)) visit(value, key);
  }
  const allTags = [...propertyTags(frontmatter).map((tag) => ({ tag, line: 0, col: 0, property: true })), ...tags];
  return { frontmatter, aliases: propertyAliases(frontmatter), links, tags: allTags, headings, blocks, tasks, listItems, bodyStart, lineCount: lines.length };
}

/** Tag "a/b/c" counts for "a", "a/b" and "a/b/c" in the tag tree. */
export const tagParents = (tag) => tag.split('/').map((_, i, parts) => parts.slice(0, i + 1).join('/'));
