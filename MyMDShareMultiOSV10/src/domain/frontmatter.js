// Properties: the YAML front matter at the top of a note (--- … ---). A small YAML reader and writer
// for what notes use: scalars (text, numbers, true/false, dates), lists (block "- a" and flow "[a, b]"),
// quoted strings and nested maps one level deep. Unknown constructs are kept as text.

/** { frontmatter: object | null, raw, body, bodyStart (line of the body), end (char offset of the body) }. */
export function splitFrontmatter(text) {
  const s = String(text ?? '');
  const m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n(---|\.\.\.)[ \t]*(\r?\n|$)/.exec(s);
  if (!m) {
    if (/^---[ \t]*\r?\n---[ \t]*(\r?\n|$)/.test(s)) {
      const end = s.indexOf('\n', s.indexOf('\n') + 1);
      const cut = end < 0 ? s.length : end + 1;
      return { frontmatter: {}, raw: '', body: s.slice(cut), bodyStart: 2, end: cut };
    }
    return { frontmatter: null, raw: '', body: s, bodyStart: 0, end: 0 };
  }
  const raw = m[1];
  let frontmatter;
  try { frontmatter = parseYaml(raw); } catch { frontmatter = {}; }
  const end = m.index + m[0].length;
  return { frontmatter, raw, body: s.slice(end), bodyStart: s.slice(0, end).split('\n').length - (m[3] ? 1 : 0), end };
}

const unquote = (v) => {
  if (v.length >= 2 && ((v[0] === '"' && v.endsWith('"')) || (v[0] === "'" && v.endsWith("'")))) {
    return v[0] === '"' ? v.slice(1, -1).replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\') : v.slice(1, -1).replace(/''/g, "'");
  }
  return null;
};

function scalar(raw) {
  const v = raw.trim();
  if (v === '' || v === '~' || v === 'null') return null;
  const q = unquote(v);
  if (q != null) return q;
  if (v === 'true' || v === 'True') return true;
  if (v === 'false' || v === 'False') return false;
  if (/^[-+]?\d+(\.\d+)?$/.test(v) && !/^0\d/.test(v)) return Number(v);
  if (v.startsWith('[') && v.endsWith(']')) return splitFlow(v.slice(1, -1)).map(scalar).filter((x) => x !== null);
  if (v.startsWith('{') && v.endsWith('}')) {
    const out = {};
    for (const part of splitFlow(v.slice(1, -1))) {
      const k = part.indexOf(':');
      if (k > 0) out[part.slice(0, k).trim()] = scalar(part.slice(k + 1));
    }
    return out;
  }
  return v.replace(/\s+#.*$/, '');
}

function splitFlow(text) {
  const out = [];
  let cur = '';
  let depth = 0;
  let quote = '';
  for (const c of text) {
    if (quote) { cur += c; if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'") { quote = c; cur += c; continue; }
    if (c === '[' || c === '{') depth++;
    if (c === ']' || c === '}') depth--;
    if (c === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** Parses the YAML subset described above. */
export function parseYaml(text) {
  const lines = String(text).replace(/\t/g, '  ').split(/\r?\n/);
  let i = 0;
  const indent = (l) => l.length - l.trimStart().length;
  const skip = () => { while (i < lines.length && (!lines[i].trim() || lines[i].trim().startsWith('#'))) i++; };

  function block(level) {
    skip();
    if (i >= lines.length) return null;
    const first = lines[i];
    if (first.trimStart().startsWith('- ') || first.trim() === '-') return list(indent(first));
    return map(Math.max(level, indent(first)));
  }

  function list(level) {
    const out = [];
    while (i < lines.length) {
      skip();
      if (i >= lines.length) break;
      const line = lines[i];
      if (indent(line) < level || !(line.trimStart().startsWith('- ') || line.trim() === '-')) break;
      const rest = line.trimStart().slice(1).trim();
      i++;
      if (!rest) out.push(block(level + 1));
      else if (/^[\w\s"'-]+:(\s|$)/.test(rest) && !/^["']/.test(rest)) {
        // "- key: value" item (a map).
        lines[--i] = ' '.repeat(level + 2) + rest;
        out.push(map(level + 2));
      } else out.push(scalar(rest));
    }
    return out;
  }

  function map(level) {
    const out = {};
    while (i < lines.length) {
      skip();
      if (i >= lines.length) break;
      const line = lines[i];
      if (indent(line) < level) break;
      if (indent(line) > level) { i++; continue; }
      const m = /^\s*("[^"]*"|'[^']*'|[^:]+?)\s*:(?:\s+(.*))?\s*$/.exec(line);
      if (!m) { i++; continue; }
      const key = unquote(m[1]) ?? m[1].trim();
      const value = m[2] ?? '';
      i++;
      if (value === '' ) {
        skip();
        const next = lines[i];
        if (next != null && (indent(next) > level || ((next.trimStart().startsWith('- ') || next.trim() === '-') && indent(next) >= level))) out[key] = block(indent(next));
        else out[key] = null;
      } else if (value === '|' || value === '>' || value === '|-' || value === '>-') {
        const body = [];
        while (i < lines.length && (!lines[i].trim() || indent(lines[i]) > level)) body.push(lines[i++]);
        const cut = Math.min(...body.filter((l) => l.trim()).map(indent));
        const joined = body.map((l) => l.slice(Number.isFinite(cut) ? cut : 0));
        out[key] = (value[0] === '|' ? joined.join('\n') : joined.join(' ')).replace(/\s+$/, '');
      } else out[key] = scalar(value);
    }
    return out;
  }

  const result = block(0);
  return result && typeof result === 'object' && !Array.isArray(result) ? result : {};
}

const needsQuotes = (s) => s === '' || /^[\s]|[\s]$|^[-?:,[\]{}#&*!|>'"%@`]|: | #|^(true|false|null|~|yes|no)$/i.test(s) || /^[-+]?\d+(\.\d+)?$/.test(s);
const quote = (s) => (needsQuotes(s) ? JSON.stringify(s) : s);

function yamlValue(v, level) {
  const pad = '  '.repeat(level);
  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) return v.length ? `\n${v.map((x) => `${pad}  - ${typeof x === 'object' && x ? JSON.stringify(x) : quote(String(x))}`).join('\n')}` : '[]';
  if (typeof v === 'object') return `\n${Object.entries(v).map(([k, x]) => `${pad}  ${quote(k)}: ${yamlValue(x, level + 1)}`.replace(/: $/, ':')).join('\n')}`;
  if (typeof v === 'boolean' || typeof v === 'number') return String(v);
  if (String(v).includes('\n')) return `|\n${String(v).split('\n').map((l) => `${pad}  ${l}`).join('\n')}`;
  return quote(String(v));
}

/** Writes properties back as YAML (key order kept). */
export function stringifyYaml(data) {
  return Object.entries(data ?? {}).map(([k, v]) => `${quote(k)}: ${yamlValue(v, 0)}`.replace(/: $/, ':')).join('\n');
}

/** The note with its properties replaced (null or {} removes the block). */
export function setFrontmatter(text, data) {
  const { body, frontmatter } = splitFrontmatter(text);
  const empty = !data || !Object.keys(data).length;
  if (empty) return frontmatter === null ? text : body;
  return `---\n${stringifyYaml(data)}\n---\n${body}`;
}

/** The kind of a property for the properties editor. */
export const PROPERTY_TYPES = ['text', 'list', 'number', 'checkbox', 'date', 'datetime', 'tags'];

export function guessType(key, value) {
  if (key === 'tags' || key === 'tag') return 'tags';
  if (key === 'aliases' || key === 'alias' || key === 'cssclasses') return 'list';
  if (Array.isArray(value)) return 'list';
  if (typeof value === 'boolean') return 'checkbox';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return 'datetime';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return 'date';
  return 'text';
}

/** Tags of the properties ("tags: a, b", a list, with or without #). */
export function propertyTags(frontmatter) {
  if (!frontmatter) return [];
  const raw = frontmatter.tags ?? frontmatter.tag;
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,\s]+/) : [];
  return list.filter((t) => t != null && String(t).trim()).map((t) => String(t).trim().replace(/^#/, ''));
}

export function propertyAliases(frontmatter) {
  if (!frontmatter) return [];
  const raw = frontmatter.aliases ?? frontmatter.alias;
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/,/) : [];
  return list.filter((a) => a != null && String(a).trim()).map((a) => String(a).trim());
}
