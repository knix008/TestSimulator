// Document information (meta): title, subtitle, author, department, organization, version, dates,
// document number, status, keywords, summary. Kept in the file itself where the format has a place
// for it — Markdown: a YAML front matter block at the top; HTML: <title> and <meta name> tags in the
// head — and, for plain text and code (no place in the file), by the app under the file's path.
// Pure functions (no DOM): parse, write, defaults, the save-time update.

export const META_FIELDS = ['title', 'subtitle', 'author', 'department', 'organization', 'version', 'date', 'modified', 'docNumber', 'status', 'keywords', 'description'];

/** The names in a front matter block / an HTML <meta name>. */
const YAML_KEY = { docNumber: 'doc-number' };
const HTML_NAME = { docNumber: 'doc-number' };
const yamlKey = (field) => YAML_KEY[field] ?? field;
const htmlName = (field) => HTML_NAME[field] ?? field;
const FIELD_OF_YAML = Object.fromEntries(META_FIELDS.map((f) => [yamlKey(f), f]));
const FIELD_OF_HTML = Object.fromEntries(META_FIELDS.map((f) => [htmlName(f), f]));

export const emptyMeta = () => Object.fromEntries(META_FIELDS.map((f) => [f, '']));
const clean = (v) => String(v ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 500);
export function normalizeMeta(meta) {
  const out = emptyMeta();
  for (const f of META_FIELDS) out[f] = clean(meta?.[f]);
  return out;
}
export const hasMeta = (meta) => META_FIELDS.some((f) => meta?.[f]);

/** "2026-12-05" (local date). */
export function today(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

// ───────────────────────── Markdown: YAML front matter

const FRONT = /^(?:﻿)?---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;

/** The front matter block at the very top: { start, end, lines, body } or null. */
export function frontMatterRange(text) {
  const m = FRONT.exec(String(text ?? ''));
  if (!m) return null;
  // Only "key: value" lines (or comments, blank lines, list items under a key) make it front matter.
  const lines = m[1].split(/\r?\n/);
  if (!lines.some((l) => /^[A-Za-z_][\w-]*\s*:/.test(l))) return null;
  if (lines.some((l) => l.trim() && !/^([A-Za-z_][\w-]*\s*:.*|\s+.*|#.*)$/.test(l))) return null;
  return { start: 0, end: m[0].length, lines, lineCount: m[0].split(/\n/).length - (m[0].endsWith('\n') ? 1 : 0) };
}

const unquote = (v) => {
  const s = v.trim();
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) { try { return JSON.parse(s); } catch { return s.slice(1, -1); } }
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) return s.slice(1, -1).replace(/''/g, "'");
  if (s.startsWith('[') && s.endsWith(']')) return s.slice(1, -1).split(',').map((x) => unquote(x)).filter(Boolean).join(', ');
  return s;
};
const yamlValue = (v) => (v === '' || /^[\w가-힣ㄱ-ㅎㅏ-ㅣ][^:#"'\n\[\]{}&*!|>%@`]*$/.test(v) && !/\s$/.test(v) && !/^(true|false|null|yes|no|on|off|~)$/i.test(v) && !/^[\d.\-+]+$/.test(v) ? v : JSON.stringify(v));

export function parseFrontMatter(text) {
  const range = frontMatterRange(text);
  const meta = emptyMeta();
  if (!range) return { meta, range: null };
  let listOf = null;
  for (const line of range.lines) {
    const kv = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (kv) {
      const field = FIELD_OF_YAML[kv[1]] ?? FIELD_OF_YAML[kv[1].toLowerCase()];
      listOf = null;
      if (!field) continue;
      if (kv[2].trim() === '') { listOf = field; continue; }
      meta[field] = clean(unquote(kv[2]));
      continue;
    }
    const item = /^\s+-\s+(.*)$/.exec(line);
    if (item && listOf) meta[listOf] = [meta[listOf], clean(unquote(item[1]))].filter(Boolean).join(', ');
  }
  return { meta, range };
}

/** The text with its front matter set to `meta` (other keys in the block are kept, empty fields dropped). */
export function writeFrontMatter(text, meta, eol = '\n') {
  const src = String(text ?? '');
  const { range } = parseFrontMatter(src);
  const kept = [];
  if (range) {
    let skipping = false;
    for (const line of range.lines) {
      const kv = /^([A-Za-z_][\w-]*)\s*:/.exec(line);
      if (kv) skipping = Boolean(FIELD_OF_YAML[kv[1]] ?? FIELD_OF_YAML[kv[1].toLowerCase()]);
      else if (!/^\s/.test(line)) skipping = false;
      if (!skipping) kept.push(line);
    }
  }
  const m = normalizeMeta(meta);
  const ours = META_FIELDS.filter((f) => m[f]).map((f) => `${yamlKey(f)}: ${yamlValue(m[f])}`);
  const body = range ? src.slice(range.end) : src.replace(/^﻿/, '');
  if (!ours.length && !kept.some((l) => l.trim())) return body;
  const block = ['---', ...ours, ...kept, '---'].join(eol) + eol;
  return block + (range ? body : (body.startsWith('\n') || body.startsWith('\r\n') || !body ? body : eol + body));
}

// ───────────────────────── HTML: <title> and <meta name>

const attr = (tag, name) => new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
const decode = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const encode = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function parseHtmlMeta(text) {
  const src = String(text ?? '');
  const meta = emptyMeta();
  const head = /<head[\s>][\s\S]*?<\/head>/i.exec(src)?.[0] ?? src.slice(0, 20000);
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1];
  if (title) meta.title = clean(decode(title.replace(/<[^>]+>/g, '')));
  for (const tag of head.match(/<meta\b[^>]*>/gi) ?? []) {
    const name = attr(tag, 'name');
    const content = attr(tag, 'content');
    if (!name || !content) continue;
    const field = FIELD_OF_HTML[(name[2] ?? name[3] ?? name[4]).toLowerCase()] ?? FIELD_OF_HTML[name[2] ?? name[3] ?? name[4]];
    if (field && field !== 'title') meta[field] = clean(decode(content[2] ?? content[3] ?? content[4]));
  }
  return { meta };
}

/** The HTML with <title> and our <meta name> tags set to `meta` (other tags untouched). */
export function writeHtmlMeta(text, meta, eol = '\n') {
  let src = String(text ?? '');
  const m = normalizeMeta(meta);
  // Our <meta name> tags go away first (with the line they stood on), then come back together.
  src = src.replace(/[ \t]*<meta\b[^>]*>[ \t]*(\r?\n)?/gi, (tag) => {
    const name = attr(tag, 'name');
    const n = name ? (name[2] ?? name[3] ?? name[4]) : '';
    return n && (FIELD_OF_HTML[n] || FIELD_OF_HTML[n.toLowerCase()]) && FIELD_OF_HTML[n] !== 'title' ? '' : tag;
  });
  const tags = META_FIELDS.filter((f) => f !== 'title' && m[f]).map((f) => `<meta name="${htmlName(f)}" content="${encode(m[f])}">`);
  if (/<title[^>]*>[\s\S]*?<\/title>/i.test(src)) {
    if (m.title) src = src.replace(/(<title[^>]*>)[\s\S]*?(<\/title>)/i, (_, a, b) => `${a}${encode(m.title).replace(/"/g, '"')}${b}`);
  } else if (m.title) tags.unshift(`<title>${encode(m.title)}</title>`);
  if (!tags.length) return src;
  const indent = /\n([ \t]*)<(meta|title|link|style)\b/i.exec(src)?.[1] ?? '  ';
  const block = tags.map((tg) => indent + tg).join(eol) + eol;
  if (/<\/head>/i.test(src)) {
    return src.replace(/([ \t]*)<\/head>/i, (all) => block + all);
  }
  if (/<html[^>]*>/i.test(src)) return src.replace(/(<html[^>]*>)(\r?\n)?/i, (all, open) => `${open}${eol}<head>${eol}${block}</head>${eol}`);
  return `<head>${eol}${block}</head>${eol}${src}`;
}

// ───────────────────────── one entry point for the app

/** Where a kind keeps its information: in the file ('markdown' | 'html') or in the app ('store'). */
export const metaPlace = (kind) => (kind === 'markdown' ? 'markdown' : kind === 'html' ? 'html' : 'store');

export function readMeta(kind, text) {
  if (kind === 'markdown') return parseFrontMatter(text).meta;
  if (kind === 'html') return parseHtmlMeta(text).meta;
  return emptyMeta();
}

export function writeMeta(kind, text, meta, eol = '\n') {
  if (kind === 'markdown') return writeFrontMatter(text, meta, eol);
  if (kind === 'html') return writeHtmlMeta(text, meta, eol);
  return text;
}

/** The fields the settings fill in for a document that has none yet (defaults and today's date). */
export function defaultMeta(settings, { title = '', date = today() } = {}) {
  return normalizeMeta({
    title,
    author: settings?.metaAuthor,
    department: settings?.metaDepartment,
    organization: settings?.metaOrganization,
    version: settings?.metaVersion,
    status: settings?.metaStatus,
    date,
    modified: date,
  });
}

/**
 * What saving does to the information (settings.metaOnSave): a document that has some gets today's
 * "modified" date (and the defaults for empty author / department / organization when that is on);
 * one that has none gets the defaults only when `create` (a new document, or the user asked for it).
 * Returns the new meta, or null when nothing changes.
 */
export function metaForSave(meta, settings, { create = false, title = '', date = today() } = {}) {
  const m = normalizeMeta(meta);
  if (!hasMeta(m)) return create ? defaultMeta(settings, { title, date }) : null;
  const next = { ...m, modified: date };
  if (!next.date) next.date = date;
  if (settings?.metaFillDefaults) {
    for (const [f, key] of [['author', 'metaAuthor'], ['department', 'metaDepartment'], ['organization', 'metaOrganization'], ['version', 'metaVersion']]) if (!next[f] && settings[key]) next[f] = clean(settings[key]);
  }
  return META_FIELDS.every((f) => next[f] === m[f]) ? null : next;
}

// ───────────────────────── the app's own store (plain text and code files)

const STORE_KEY = 'mytextmaster.docMeta';
const STORE_MAX = 500;

export function loadStoredMeta(storage, path) {
  if (!path) return emptyMeta();
  try { return normalizeMeta(JSON.parse(storage?.getItem(STORE_KEY) ?? '{}')?.[path]); } catch { return emptyMeta(); }
}

export function storeMeta(storage, path, meta) {
  if (!path) return;
  let all = {};
  try { all = JSON.parse(storage?.getItem(STORE_KEY) ?? '{}') ?? {}; } catch { all = {}; }
  delete all[path];
  if (hasMeta(meta)) all[path] = Object.fromEntries(META_FIELDS.filter((f) => meta[f]).map((f) => [f, clean(meta[f])]));
  const keys = Object.keys(all);
  for (const k of keys.slice(0, Math.max(0, keys.length - STORE_MAX))) delete all[k];
  try { storage?.setItem(STORE_KEY, JSON.stringify(all)); } catch { /* private mode */ }
}
