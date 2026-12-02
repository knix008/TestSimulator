// More file formats for the Read / Save nodes and "Save result as…", with no dependencies (ARCHITECTURE.md §3.4):
//
//   tsv · jsonl (JSON Lines) · xml · yaml · rtf · odt (OpenDocument text) · pptx (PowerPoint slides)
//
// readMore(format, bytes, base, cut) → a plain value or null (not one of these); renderMore(value, format, opts)
// → { bytes, mime, ext } or null. formats.js calls both, so parse() / render() know every format.
import { AppError } from './errors.js';
import { zip, unzip, parseCsv, toCsv, markdownTable, xmlEncode, xmlDecode, textOf, rowsOf } from './formats.js';

export const MORE_FORMATS = ['tsv', 'jsonl', 'xml', 'yaml', 'rtf', 'odt', 'pptx'];
export const MORE_TEXT_FORMATS = ['tsv', 'jsonl', 'xml', 'yaml', 'rtf'];
export const MORE_EXT = { tsv: 'tsv', jsonl: 'jsonl', xml: 'xml', yaml: 'yaml', rtf: 'rtf', odt: 'odt', pptx: 'pptx' };
export const MORE_MIME = {
  tsv: 'text/tab-separated-values; charset=utf-8', jsonl: 'application/jsonl; charset=utf-8', xml: 'application/xml; charset=utf-8', yaml: 'application/yaml; charset=utf-8',
  rtf: 'application/rtf', odt: 'application/vnd.oasis.opendocument.text', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

/** The format of a file name of these formats ('' when none). */
export function moreFormatOf(name = '', mime = '') {
  const m = String(mime).toLowerCase();
  const ext = String(name).toLowerCase().split(/[?#]/)[0].match(/\.([a-z0-9]+)$/)?.[1] ?? '';
  if (ext === 'tsv' || m.includes('tab-separated')) return 'tsv';
  if (['jsonl', 'ndjson'].includes(ext) || m.includes('jsonl') || m.includes('ndjson')) return 'jsonl';
  if (['yaml', 'yml'].includes(ext) || m.includes('yaml')) return 'yaml';
  if (['xml', 'rss', 'atom', 'svgz'].includes(ext) || /[/+]xml\b/.test(m)) return 'xml';
  if (ext === 'rtf' || m.includes('rtf')) return 'rtf';
  if (ext === 'odt' || m.includes('opendocument.text')) return 'odt';
  if (ext === 'pptx' || m.includes('presentationml')) return 'pptx';
  return '';
}

/** A ZIP's kind from its entries (sniff) → 'odt' | 'pptx' | ''. */
export function sniffZip(names) {
  if (names.includes('ppt/presentation.xml')) return 'pptx';
  if (names.includes('content.xml') && names.includes('mimetype')) return 'odt';
  return '';
}

// ───────────────────────── read

export function readMore(format, bytes, base, cut) {
  const utf8 = () => bytes.toString('utf8').replace(/^﻿/, '');
  switch (format) {
    case 'tsv': { const text = utf8(); const items = parseCsv(text, '\t'); return { ...base, items, count: items.length, columns: Object.keys(items[0] ?? {}), text: cut(text) }; }
    case 'jsonl': {
      const text = utf8();
      const items = [];
      text.split(/\r?\n/).forEach((line, i) => {
        if (!line.trim()) return;
        try { items.push(JSON.parse(line)); } catch (err) { throw new AppError('BAD_JSONL', `Line ${i + 1} is not JSON: ${err.message}`, 400); }
      });
      return { ...base, items, count: items.length, data: items, text: cut(text) };
    }
    case 'xml': { const text = utf8(); const data = parseXml(text); return { ...base, data, text: cut(xmlPlainText(text)), xml: cut(text) }; }
    case 'yaml': { const text = utf8(); const data = parseYaml(text); return { ...base, data, ...(Array.isArray(data) ? { items: data, count: data.length } : {}), text: cut(text) }; }
    case 'rtf': { const text = rtfText(bytes.toString('latin1')); return { ...base, text: cut(text), markdown: cut(text) }; }
    case 'odt': { const r = readOdt(bytes); return { ...base, ...r, text: cut(r.text), markdown: cut(r.markdown) }; }
    case 'pptx': { const r = readPptx(bytes); return { ...base, ...r, text: cut(r.text), markdown: cut(r.markdown) }; }
    default: return null;
  }
}

// ───────────────────────── render

export function renderMore(value, format, { title = '', md }) {
  const v = value;
  const rows = rowsOf(v);
  const plain = v && typeof v === 'object' && !Array.isArray(v) && 'data' in v && !rows ? v.data : rows ?? v;
  const out = (bytes) => ({ bytes, mime: MORE_MIME[format], ext: MORE_EXT[format] });
  switch (format) {
    case 'tsv': return out(Buffer.from(rows ? toCsv(rows, '\t') : textOf(v), 'utf8'));
    case 'jsonl': {
      const list = rows ?? (Array.isArray(plain) ? plain : [plain]);
      return out(Buffer.from(`${list.map((x) => JSON.stringify(x ?? null)).join('\n')}\n`, 'utf8'));
    }
    case 'xml': return out(Buffer.from(toXml(plain && typeof plain === 'object' ? plain : { text: textOf(v) }, title), 'utf8'));
    case 'yaml': return out(Buffer.from(toYaml(typeof plain === 'string' ? { text: plain } : plain), 'utf8'));
    case 'rtf': return out(Buffer.from(writeRtf(md(), { title }), 'latin1'));
    case 'odt': return out(writeOdt(md(), { title }));
    case 'pptx': return out(writePptx(md(), { title }));
    default: return null;
  }
}

// ───────────────────────── XML

/** XML text → a plain object: { root: { '@attr': …, child: value | [values], '#text': … } }. */
export function parseXml(text) {
  const src = String(text ?? '').replace(/<\?[\s\S]*?\?>/g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<!DOCTYPE[^>[]*(\[[\s\S]*?\])?\s*>/gi, '');
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<\/([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'))?)*)\s*(\/?)>|([^<]+)/g;
  const root = { name: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  for (let m = re.exec(src); m; m = re.exec(src)) {
    const top = stack.at(-1);
    if (m[1] !== undefined) top.text += m[1];
    else if (m[2]) { if (stack.length > 1) stack.pop(); }
    else if (m[3]) {
      const attrs = {};
      for (const a of (m[4] ?? '').matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g)) attrs[a[1]] = xmlDecode(a[2] ?? a[3] ?? '');
      const el = { name: m[3], attrs, children: [], text: '' };
      top.children.push(el);
      if (!m[5]) stack.push(el);
    } else if (m[6]) top.text += xmlDecode(m[6]);
  }
  const value = (el) => {
    const attrs = Object.entries(el.attrs);
    const text = el.text.trim();
    if (!el.children.length && !attrs.length) return scalar(text);
    const o = {};
    for (const [k, v] of attrs) o[`@${k}`] = v;
    for (const c of el.children) {
      const v = value(c);
      if (c.name in o) o[c.name] = Array.isArray(o[c.name]) ? [...o[c.name], v] : [o[c.name], v];
      else o[c.name] = v;
    }
    if (text) o['#text'] = scalar(text);
    return o;
  };
  const out = {};
  for (const c of root.children) out[c.name] = value(c);
  return out;
}

const scalar = (s) => (/^-?\d+(\.\d+)?$/.test(s) && s.length < 16 && !/^-?0\d/.test(s) ? Number(s) : s === 'true' ? true : s === 'false' ? false : s);
const xmlPlainText = (xml) => xmlDecode(String(xml).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, ' ')).replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
const xmlName = (k) => { const s = String(k).replace(/[^\p{L}\p{N}_.-]/gu, '_'); return /^[\p{L}_]/u.test(s) && !/^xml/i.test(s) ? s : `_${s}`; };

/** A value → XML (arrays repeat the element; '@x' keys are attributes; rows become <items><item>). */
export function toXml(value, title = '') {
  const el = (name, v, depth) => {
    const pad = '  '.repeat(depth);
    if (Array.isArray(v)) return v.map((x) => el(name, x, depth)).join('');
    if (v && typeof v === 'object') {
      const attrs = Object.entries(v).filter(([k]) => k.startsWith('@')).map(([k, x]) => ` ${xmlName(k.slice(1))}="${xmlEncode(x)}"`).join('');
      const kids = Object.entries(v).filter(([k]) => !k.startsWith('@') && k !== '#text');
      const text = v['#text'] != null ? xmlEncode(v['#text']) : '';
      if (!kids.length) return `${pad}<${name}${attrs}${text ? `>${text}</${name}>` : '/>'}\n`;
      return `${pad}<${name}${attrs}>${text}\n${kids.map(([k, x]) => el(xmlName(k), x, depth + 1)).join('')}${pad}</${name}>\n`;
    }
    return `${pad}<${name}>${xmlEncode(v ?? '')}</${name}>\n`;
  };
  let body;
  if (Array.isArray(value)) body = `<items>\n${value.map((x) => el('item', x, 1)).join('')}</items>\n`;
  else {
    const keys = Object.keys(value ?? {});
    body = keys.length === 1 && !Array.isArray(value[keys[0]]) ? el(xmlName(keys[0]), value[keys[0]], 0) : el(title ? xmlName(title) : 'document', value ?? {}, 0);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n${body}`;
}

// ───────────────────────── YAML (the common subset: maps, lists, scalars, quotes, | and > blocks, flow [] {})

export function parseYaml(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n')
    .map((raw, i) => ({ raw, i, indent: /^ */.exec(raw)[0].length, text: stripComment(raw).trimEnd() }))
    .filter((l) => l.text.trim() && !/^\s*(---|\.\.\.)\s*$/.test(l.text) && !/^%/.test(l.text));
  let pos = 0;
  const fail = (l, why) => { throw new AppError('BAD_YAML', `YAML line ${l.i + 1}: ${why}`, 400); };

  function block(indent) {
    const first = lines[pos];
    if (!first || first.indent < indent) return null;
    return first.text.trim().startsWith('- ') || first.text.trim() === '-' ? list(first.indent) : map(first.indent);
  }
  function blockScalar(style, indent) {
    const out = [];
    let minIndent = Infinity;
    // block scalar lines were filtered for comments: read raw lines again
    const startRaw = lines[pos]?.i;
    if (startRaw === undefined) return '';
    const raws = String(text).replace(/\r\n?/g, '\n').split('\n');
    let r = startRaw;
    for (; r < raws.length; r += 1) {
      const raw = raws[r];
      if (raw.trim() && /^ */.exec(raw)[0].length <= indent) break;
      out.push(raw);
      if (raw.trim()) minIndent = Math.min(minIndent, /^ */.exec(raw)[0].length);
    }
    while (pos < lines.length && lines[pos].i < r) pos += 1;
    const body = out.map((l) => l.slice(Number.isFinite(minIndent) ? minIndent : 0));
    while (body.length && !body.at(-1).trim()) body.pop();
    const end = style.includes('-') ? '' : '\n';
    return style.startsWith('|') ? `${body.join('\n')}${end}` : `${body.join(' ').replace(/\s+/g, ' ').trim()}${end}`;
  }
  function valueAfter(rest, l) {
    const v = rest.trim();
    if (v === '') { pos += 1; const next = lines[pos]; return next && next.indent > l.indent ? block(next.indent) : next && next.indent === l.indent && next.text.trim().startsWith('- ') ? list(next.indent) : null; }
    if (/^[|>][+-]?$/.test(v)) { pos += 1; return blockScalar(v, l.indent); }
    pos += 1;
    return flow(v, l);
  }
  function map(indent) {
    const o = {};
    while (pos < lines.length && lines[pos].indent === indent && !lines[pos].text.trim().startsWith('- ')) {
      const l = lines[pos];
      const m = /^\s*("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^:]+?)\s*:(?:\s+|$)(.*)$/.exec(l.text);
      if (!m) fail(l, 'expected "key: value"');
      o[unquote(m[1])] = valueAfter(m[2], l);
    }
    if (pos < lines.length && lines[pos].indent > indent) fail(lines[pos], 'unexpected indentation');
    return o;
  }
  function list(indent) {
    const a = [];
    while (pos < lines.length && lines[pos].indent === indent && (lines[pos].text.trim().startsWith('- ') || lines[pos].text.trim() === '-')) {
      const l = lines[pos];
      const rest = l.text.trim().slice(1);
      const inner = rest.trim();
      if (!inner) { pos += 1; a.push(lines[pos] && lines[pos].indent > indent ? block(lines[pos].indent) : null); continue; }
      if (/^[^"'[{][^:]*:(\s|$)/.test(inner) || /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*')\s*:(\s|$)/.test(inner)) {
        // "- key: value" starts a map indented at the key
        const keyIndent = indent + (l.text.length - l.text.trimStart().length - indent) + 2 + (rest.length - rest.trimStart().length - 1);
        lines[pos] = { ...l, indent: keyIndent, text: `${' '.repeat(keyIndent)}${inner}` };
        a.push(map(keyIndent));
      } else { a.push(valueAfter(rest, l)); }
    }
    return a;
  }
  function flow(v, l) {
    if (/^[[{]/.test(v)) {
      const json = v.replace(/'((?:[^']|'')*)'/g, (_, s) => JSON.stringify(s.replace(/''/g, "'")))
        .replace(/([{,]\s*)([^\s"{}[\],:][^{}[\],:]*?)\s*:/g, (_, a, k) => `${a}${JSON.stringify(k.trim())}:`)
        .replace(/([[,:]\s*)([^\s"{}[\],][^{}[\],]*?)(\s*[\]},])/g, (_, a, s, b) => `${a}${JSON.stringify(scalarYaml(s.trim()))}${b}`);
      try { return JSON.parse(json); } catch { fail(l, 'bad flow value'); }
    }
    return scalarYaml(v);
  }
  if (!lines.length) return null;
  const top = lines[0].text.trim();
  if (lines.length === 1 && !/^- |^-$/.test(top) && !/^[^"'[{][^:]*:(\s|$)/.test(top)) return flow(top, lines[0]);
  const result = block(lines[0].indent);
  if (pos < lines.length) fail(lines[pos], 'unexpected content');
  return result;
}

function stripComment(raw) {
  let q = '';
  for (let i = 0; i < raw.length; i += 1) {
    const c = raw[i];
    if (q) { if (c === q && raw[i - 1] !== '\\') q = ''; continue; }
    if (c === '"' || c === "'") { if (i === 0 || /[\s:[{,-]/.test(raw[i - 1])) q = c; continue; }
    if (c === '#' && (i === 0 || /\s/.test(raw[i - 1]))) return raw.slice(0, i);
  }
  return raw;
}
const unquote = (s) => { const t = s.trim(); if (/^"/.test(t)) { try { return JSON.parse(t); } catch { return t.slice(1, -1); } } if (/^'/.test(t)) return t.slice(1, -1).replace(/''/g, "'"); return t; };
function scalarYaml(s) {
  const t = s.trim();
  if (/^["']/.test(t)) return unquote(t);
  if (/^(null|~)$/i.test(t) || t === '') return null;
  if (/^(true|yes|on)$/i.test(t)) return true;
  if (/^(false|no|off)$/i.test(t)) return false;
  if (/^[-+]?(\d[\d_]*)(\.\d+)?([eE][-+]?\d+)?$/.test(t) && !/^[-+]?0\d/.test(t)) return Number(t.replace(/_/g, ''));
  if (/^0x[0-9a-f]+$/i.test(t)) return parseInt(t, 16);
  return t;
}

/** A value → YAML. */
export function toYaml(value, depth = 0) {
  const pad = '  '.repeat(depth);
  const str = (s) => {
    if (s === '') return "''";
    if (/\n/.test(s) && !/\n\n$/.test(s)) return `|${s.endsWith('\n') ? '' : '-'}\n${s.replace(/\n$/, '').split('\n').map((l) => `${pad}  ${l}`).join('\n')}`;
    if (/\n/.test(s)) return JSON.stringify(s);
    if (/^[\s-?:,[\]{}#&*!|>'"%@`]|[:#]\s|\s$|^(true|false|yes|no|on|off|null|~)$/i.test(s) || /^[-+]?\d/.test(s)) return JSON.stringify(s);
    return s;
  };
  const sc = (v) => (v === null || v === undefined ? 'null' : typeof v === 'string' ? str(v) : typeof v === 'object' ? JSON.stringify(v) : String(v));
  if (Array.isArray(value)) {
    if (!value.length) return `${pad}[]\n`;
    return value.map((v) => {
      if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length) {
        const inner = toYaml(v, depth + 1);
        return `${pad}- ${inner.slice(pad.length + 2)}`;
      }
      if (Array.isArray(v) && v.length) return `${pad}-\n${toYaml(v, depth + 1)}`;
      return `${pad}- ${sc(v)}\n`;
    }).join('');
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value);
    if (!entries.length) return `${pad}{}\n`;
    return entries.map(([k, v]) => {
      const key = /^[\w.-]+$/.test(k) && !/^\d/.test(k) ? k : JSON.stringify(k);
      if (v && typeof v === 'object' && (Array.isArray(v) ? v.length : Object.keys(v).length)) return `${pad}${key}:\n${toYaml(v, depth + 1)}`;
      return `${pad}${key}: ${sc(v)}\n`;
    }).join('');
  }
  return `${pad}${sc(value)}\n`;
}

// ───────────────────────── RTF

/** RTF → plain text (paragraphs, \uN, \'hh, groups of fonts / colours / pictures skipped). */
export function rtfText(rtf) {
  let out = '';
  let i = 0;
  const skip = [];
  let depth = 0;
  let uc = 1;
  let pendingSkip = 0;
  const src = String(rtf);
  const skipping = () => skip.length && skip.at(-1) <= depth;
  while (i < src.length) {
    const c = src[i];
    if (c === '{') { depth += 1; i += 1; if (/^\{\\\*/.test(src.slice(i - 1, i + 2)) || /^\{\\(fonttbl|colortbl|stylesheet|info|pict|header|footer|listtable|listoverridetable|generator|themedata|latentstyles|datastore|xmlnstbl|rsidtbl)\b/.test(src.slice(i - 1, i + 24))) { if (!skipping()) skip.push(depth); } continue; }
    if (c === '}') { if (skip.length && skip.at(-1) === depth) skip.pop(); depth -= 1; i += 1; continue; }
    if (c === '\\') {
      const m = /^\\([a-z]+)(-?\d+)? ?|^\\'([0-9a-f]{2})|^\\([^a-z])/i.exec(src.slice(i, i + 40));
      if (!m) { i += 1; continue; }
      i += m[0].length;
      if (skipping()) continue;
      if (m[3]) { if (pendingSkip) { pendingSkip -= 1; continue; } out += String.fromCharCode(parseInt(m[3], 16)); continue; }
      if (m[4]) { if (m[4] === '~') out += ' '; else if ('{}\\'.includes(m[4])) out += m[4]; else if (m[4] === '\n' || m[4] === '\r') out += '\n'; continue; }
      const word = m[1];
      const n = m[2] === undefined ? null : Number(m[2]);
      if (word === 'uc') uc = n ?? 1;
      else if (word === 'u') { out += String.fromCharCode(n < 0 ? n + 65536 : n); pendingSkip = uc; }
      else if (word === 'par' || word === 'line' || word === 'sect' || word === 'page') out += '\n';
      else if (word === 'tab') out += '\t';
      else if (word === 'cell') out += '\t';
      else if (word === 'row') out += '\n';
      continue;
    }
    if (c === '\r' || c === '\n') { i += 1; continue; }
    if (!skipping()) { if (pendingSkip) pendingSkip -= 1; else out += c; }
    i += 1;
  }
  return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

const rtfEscape = (s) => [...String(s)].map((ch) => {
  const code = ch.codePointAt(0);
  if (ch === '\\' || ch === '{' || ch === '}') return `\\${ch}`;
  if (ch === '\t') return '\\tab ';
  if (code < 128) return ch;
  if (code > 0xffff) { const hi = Math.floor((code - 0x10000) / 0x400) + 0xd800; const lo = ((code - 0x10000) % 0x400) + 0xdc00; return `\\u${hi - 65536}?\\u${lo - 65536}?`; }
  return `\\u${code > 32767 ? code - 65536 : code}?`;
}).join('');
const rtfInline = (line) => line.split(/(\*\*[^*]+\*\*)/).filter(Boolean).map((p) => (/^\*\*[^*]+\*\*$/.test(p) ? `{\\b ${rtfEscape(p.slice(2, -2))}}` : rtfEscape(p.replace(/`([^`]+)`/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')))).join('');

/** Markdown → RTF (headings, lists, code, tables as tab lines; Korean as \uN). */
export function writeRtf(markdown, { title = '' } = {}) {
  const out = ['{\\rtf1\\ansi\\ansicpg949\\deff0\\uc1{\\fonttbl{\\f0\\fswiss\\fcharset129 Malgun Gothic;}{\\f1\\fmodern\\fcharset0 Consolas;}}', title ? `{\\info{\\title ${rtfEscape(title)}}}` : '', '\\viewkind4\\f0\\fs22\\sa120'];
  let code = false;
  for (const raw of String(markdown ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    if (/^```/.test(raw)) { code = !code; continue; }
    if (code) { out.push(`{\\pard\\f1\\fs19\\sa0 ${rtfEscape(raw)}\\par}`); continue; }
    const h = /^(#{1,6})\s+(.*)$/.exec(raw);
    if (h) { out.push(`{\\pard\\sb240\\sa120\\b\\fs${[0, 36, 30, 26, 24, 22, 22][h[1].length]} ${rtfInline(h[2])}\\par}`); continue; }
    if (/^\s*\|?\s*:?-{3,}/.test(raw) && raw.includes('-')) continue;
    if (/^\s*\|.*\|\s*$/.test(raw)) { out.push(`{\\pard ${rtfInline(raw.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()).join('\t'))}\\par}`); continue; }
    const li = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(raw);
    if (li) { out.push(`{\\pard\\li${360 + li[1].length * 180}\\fi-240 ${rtfEscape(/\d/.test(li[2]) ? li[2] : '•')} ${rtfInline(li[3])}\\par}`); continue; }
    out.push(raw.trim() ? `{\\pard ${rtfInline(raw)}\\par}` : '{\\pard\\par}');
  }
  out.push('}');
  return out.filter(Boolean).join('\n');
}

// ───────────────────────── ODT

export function readOdt(bytes) {
  const files = unzip(bytes);
  const content = files.get('content.xml')?.();
  if (!content) throw new AppError('BAD_ODT', 'No content.xml: not an OpenDocument file', 400);
  const xml = content.toString('utf8');
  const body = xml.slice(xml.indexOf('<office:text'));
  const paragraphs = [];
  const inner = (s) => xmlDecode(s.replace(/<text:tab\/>/g, '\t').replace(/<text:line-break\/>/g, '\n').replace(/<text:s(?: text:c="(\d+)")?\/>/g, (_, n) => ' '.repeat(Number(n) || 1)).replace(/<[^>]+>/g, ''));
  for (const m of body.matchAll(/<text:(h|p)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/text:\1>)/g)) {
    const level = m[1] === 'h' ? Number(/text:outline-level="(\d)"/.exec(m[2])?.[1] ?? 1) : 0;
    const before = body.slice(Math.max(0, m.index - 200), m.index);
    const list = /<text:list-item>\s*$/.test(before);
    paragraphs.push({ text: inner(m[3] ?? ''), heading: level, list });
  }
  const markdown = paragraphs.map((p) => (p.heading ? `${'#'.repeat(Math.min(6, p.heading))} ${p.text}` : p.list ? `- ${p.text}` : p.text)).join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
  return { text: paragraphs.map((p) => p.text).join('\n').trim(), markdown, paragraphs: paragraphs.filter((p) => p.text.trim()).length };
}

const odtSpan = (line) => line.split(/(\*\*[^*]+\*\*)/).filter(Boolean).map((p) => (/^\*\*[^*]+\*\*$/.test(p) ? `<text:span text:style-name="B">${odtText(p.slice(2, -2))}</text:span>` : odtText(p.replace(/`([^`]+)`/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')))).join('');
const odtText = (s) => xmlEncode(s).replace(/\t/g, '<text:tab/>').replace(/ {2,}/g, (m) => ` <text:s text:c="${m.length - 1}"/>`);

/** Markdown → an OpenDocument text file (headings, lists, code, tables). */
export function writeOdt(markdown, { title = '' } = {}) {
  const body = [];
  let code = false;
  let list = false;
  let table = null;
  const closeList = () => { if (list) { body.push('</text:list>'); list = false; } };
  const closeTable = () => {
    if (!table) return;
    const cols = Math.max(...table.map((r) => r.length));
    body.push(`<table:table table:name="Table${body.length}"><table:table-column table:number-columns-repeated="${cols}"/>${table.map((r, i) => `<table:table-row>${Array.from({ length: cols }, (_, c) => `<table:table-cell office:value-type="string"><text:p${i === 0 ? ' text:style-name="TH"' : ''}>${odtSpan(r[c] ?? '')}</text:p></table:table-cell>`).join('')}</table:table-row>`).join('')}</table:table>`);
    table = null;
  };
  for (const raw of String(markdown ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    if (/^```/.test(raw)) { closeList(); closeTable(); code = !code; continue; }
    if (code) { body.push(`<text:p text:style-name="Code">${odtText(raw)}</text:p>`); continue; }
    if (/^\s*\|?\s*:?-{3,}/.test(raw) && raw.includes('-') && table) continue;
    if (/^\s*\|.*\|\s*$/.test(raw)) { closeList(); (table ??= []).push(raw.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())); continue; }
    closeTable();
    const h = /^(#{1,6})\s+(.*)$/.exec(raw);
    if (h) { closeList(); body.push(`<text:h text:style-name="H${Math.min(3, h[1].length)}" text:outline-level="${h[1].length}">${odtSpan(h[2])}</text:h>`); continue; }
    const li = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(raw);
    if (li) { if (!list) { body.push('<text:list>'); list = true; } body.push(`<text:list-item><text:p>${odtSpan(`${/\d/.test(li[2]) ? `${li[2]} ` : '• '}${li[3]}`)}</text:p></text:list-item>`); continue; }
    closeList();
    body.push(raw.trim() ? `<text:p>${odtSpan(raw)}</text:p>` : '<text:p/>');
  }
  closeList();
  closeTable();
  const ns = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0"';
  const styles = `<office:automatic-styles>
<style:style style:name="H1" style:family="paragraph"><style:paragraph-properties fo:margin-top="0.4cm" fo:margin-bottom="0.2cm"/><style:text-properties fo:font-size="18pt" fo:font-weight="bold" style:font-size-asian="18pt" style:font-weight-asian="bold"/></style:style>
<style:style style:name="H2" style:family="paragraph"><style:paragraph-properties fo:margin-top="0.35cm" fo:margin-bottom="0.15cm"/><style:text-properties fo:font-size="15pt" fo:font-weight="bold" style:font-size-asian="15pt" style:font-weight-asian="bold"/></style:style>
<style:style style:name="H3" style:family="paragraph"><style:paragraph-properties fo:margin-top="0.3cm" fo:margin-bottom="0.1cm"/><style:text-properties fo:font-size="13pt" fo:font-weight="bold" style:font-size-asian="13pt" style:font-weight-asian="bold"/></style:style>
<style:style style:name="Code" style:family="paragraph"><style:text-properties style:font-name="Consolas" fo:font-family="Consolas" fo:font-size="9.5pt"/></style:style>
<style:style style:name="TH" style:family="paragraph"><style:text-properties fo:font-weight="bold" style:font-weight-asian="bold"/></style:style>
<style:style style:name="B" style:family="text"><style:text-properties fo:font-weight="bold" style:font-weight-asian="bold"/></style:style>
</office:automatic-styles>`;
  const content = `<?xml version="1.0" encoding="UTF-8"?>\n<office:document-content ${ns} office:version="1.2">${styles}<office:body><office:text>${body.join('')}</office:text></office:body></office:document-content>`;
  const meta = `<?xml version="1.0" encoding="UTF-8"?>\n<office:document-meta ${ns} office:version="1.2"><office:meta><dc:title>${xmlEncode(title)}</dc:title><meta:generator>MyAgents</meta:generator></office:meta></office:document-meta>`;
  const manifest = '<?xml version="1.0" encoding="UTF-8"?>\n<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text" manifest:version="1.2"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/></manifest:manifest>';
  return zip([
    { name: 'mimetype', data: 'application/vnd.oasis.opendocument.text', store: true },
    { name: 'content.xml', data: content },
    { name: 'meta.xml', data: meta },
    { name: 'META-INF/manifest.xml', data: manifest },
  ]);
}

// ───────────────────────── PPTX

export function readPptx(bytes) {
  const files = unzip(bytes);
  const names = [...files.keys()].filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => Number(/(\d+)\.xml$/.exec(a)[1]) - Number(/(\d+)\.xml$/.exec(b)[1]));
  if (!files.has('ppt/presentation.xml')) throw new AppError('BAD_PPTX', 'No ppt/presentation.xml: not a PowerPoint file', 400);
  const slides = names.map((name, i) => {
    const xml = files.get(name)().toString('utf8');
    const paras = [...xml.matchAll(/<a:p>([\s\S]*?)<\/a:p>/g)].map((m) => [...m[1].matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((t) => xmlDecode(t[1])).join('')).filter((s) => s.trim());
    const titleShape = /<p:sp>(?:(?!<\/p:sp>)[\s\S])*?<p:ph type="(?:title|ctrTitle)"[\s\S]*?<\/p:sp>/.exec(xml)?.[0];
    const title = titleShape ? [...titleShape.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((t) => xmlDecode(t[1])).join('') : paras[0] ?? '';
    const body = paras.filter((p, k) => !(k === 0 && p === title));
    return { n: i + 1, title, text: body.join('\n') };
  });
  const markdown = slides.map((s) => `## ${s.title || `Slide ${s.n}`}\n\n${s.text.split('\n').filter(Boolean).map((l) => `- ${l}`).join('\n')}`).join('\n\n');
  return { slides, count: slides.length, text: slides.map((s) => [s.title, s.text].filter(Boolean).join('\n')).join('\n\n'), markdown };
}

/** Markdown → slides: every # / ## heading starts a slide (its title); the lines under it are the bullets. */
export function slidesOf(markdown, title = '') {
  const slides = [];
  let cur = null;
  let code = false;
  for (const raw of String(markdown ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    if (/^```/.test(raw)) { code = !code; continue; }
    const h = !code && /^(#{1,2})\s+(.*)$/.exec(raw);
    if (h) { cur = { title: h[2].replace(/\*\*/g, ''), lines: [] }; slides.push(cur); continue; }
    if (!raw.trim() || (/^\s*\|?\s*:?-{3,}/.test(raw) && raw.includes('-'))) continue;
    if (!cur) { cur = { title: title || '', lines: [] }; slides.push(cur); }
    const li = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(raw);
    const h3 = /^#{3,6}\s+(.*)$/.exec(raw);
    const text = (li ? li[3] : h3 ? h3[1] : /^\s*\|.*\|\s*$/.test(raw) ? raw.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()).join('  ·  ') : raw.trim())
      .replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
    cur.lines.push({ text, level: li ? Math.min(4, Math.floor(li[1].length / 2)) : 0, bold: Boolean(h3) });
  }
  // long slides go on: at most 12 lines a slide
  const out = [];
  for (const s of slides) {
    if (s.lines.length <= 12) { out.push(s); continue; }
    for (let i = 0; i < s.lines.length; i += 12) out.push({ title: i ? `${s.title} (${i / 12 + 1})` : s.title, lines: s.lines.slice(i, i + 12) });
  }
  return out.length ? out : [{ title: title || ' ', lines: [] }];
}

const P_NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const rels = (list) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${type.startsWith('http') ? type : `${REL}/${type}`}" Target="${target}"/>`).join('')}</Relationships>`;
const latin = '<a:latin typeface="Segoe UI"/><a:ea typeface="Malgun Gothic"/><a:cs typeface="Segoe UI"/>';

/** Markdown → a PowerPoint file (16:9, title + bullets a slide, no template needed). */
export function writePptx(markdown, { title = '' } = {}) {
  const slides = slidesOf(markdown, title);
  const W = 12192000;
  const H = 6858000;
  const slideXml = (s) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<p:sld ${P_NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="609600" y="365760"/><a:ext cx="${W - 1219200}" cy="1005840"/></a:xfrm></p:spPr><p:txBody><a:bodyPr anchor="b"><a:normAutofit/></a:bodyPr><a:lstStyle/><a:p><a:r><a:rPr lang="ko-KR" sz="3200" b="1" dirty="0">${latin}</a:rPr><a:t>${xmlEncode(s.title)}</a:t></a:r></a:p></p:txBody></p:sp>
<p:sp><p:nvSpPr><p:cNvPr id="3" name="Content"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="609600" y="1554480"/><a:ext cx="${W - 1219200}" cy="${H - 2103120}"/></a:xfrm></p:spPr><p:txBody><a:bodyPr><a:normAutofit/></a:bodyPr><a:lstStyle/>${s.lines.length ? s.lines.map((l) => `<a:p><a:pPr marL="${342900 + l.level * 342900}" lvl="${l.level}" indent="-342900"><a:buFont typeface="Arial"/><a:buChar char="•"/></a:pPr><a:r><a:rPr lang="ko-KR" sz="${l.level ? 1800 : 2000}"${l.bold ? ' b="1"' : ''} dirty="0">${latin}</a:rPr><a:t>${xmlEncode(l.text)}</a:t></a:r></a:p>`).join('') : '<a:p><a:endParaRPr lang="ko-KR"/></a:p>'}</p:txBody></p:sp>
</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
  const layout = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<p:sldLayout ${P_NS} type="obj" preserve="1"><p:cSld name="Title and Content"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>
<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="ko-KR"/></a:p></p:txBody></p:sp>
<p:sp><p:nvSpPr><p:cNvPr id="3" name="Content"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="ko-KR"/></a:p></p:txBody></p:sp>
</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
  const master = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<p:sldMaster ${P_NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>
<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="609600" y="365760"/><a:ext cx="${W - 1219200}" cy="1005840"/></a:xfrm></p:spPr><p:txBody><a:bodyPr anchor="b"/><a:lstStyle/><a:p><a:endParaRPr lang="ko-KR"/></a:p></p:txBody></p:sp>
<p:sp><p:nvSpPr><p:cNvPr id="3" name="Content"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="609600" y="1554480"/><a:ext cx="${W - 1219200}" cy="${H - 2103120}"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="ko-KR"/></a:p></p:txBody></p:sp>
</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>
<p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="3200" b="1"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mj-lt"/><a:ea typeface="+mj-ea"/></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr marL="342900" indent="-342900"><a:buChar char="•"/><a:defRPr sz="2000"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/></a:defRPr></a:lvl1pPr></p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>`;
  const scheme = (name, list) => `<a:${name}>${list}</a:${name}>`;
  const theme = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="MyAgents"><a:themeElements>
<a:clrScheme name="MyAgents">${scheme('dk1', '<a:srgbClr val="1B1F24"/>')}${scheme('lt1', '<a:srgbClr val="FFFFFF"/>')}${scheme('dk2', '<a:srgbClr val="2B3A55"/>')}${scheme('lt2', '<a:srgbClr val="EEF1F5"/>')}${scheme('accent1', '<a:srgbClr val="7048E8"/>')}${scheme('accent2', '<a:srgbClr val="1C7ED6"/>')}${scheme('accent3', '<a:srgbClr val="0CA678"/>')}${scheme('accent4', '<a:srgbClr val="F08C00"/>')}${scheme('accent5', '<a:srgbClr val="E64980"/>')}${scheme('accent6', '<a:srgbClr val="868E96"/>')}${scheme('hlink', '<a:srgbClr val="1C7ED6"/>')}${scheme('folHlink', '<a:srgbClr val="7048E8"/>')}</a:clrScheme>
<a:fontScheme name="MyAgents"><a:majorFont><a:latin typeface="Segoe UI"/><a:ea typeface="Malgun Gothic"/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Segoe UI"/><a:ea typeface="Malgun Gothic"/><a:cs typeface=""/></a:minorFont></a:fontScheme>
<a:fmtScheme name="MyAgents"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>
</a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`;
  const presentation = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<p:presentation ${P_NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 3}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${W}" cy="${H}"/><p:notesSz cx="6858000" cy="9144000"/><p:defaultTextStyle><a:lvl1pPr><a:defRPr lang="ko-KR"/></a:lvl1pPr></p:defaultTextStyle></p:presentation>`;
  const ct = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>${slides.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('')}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`;
  return zip([
    { name: '[Content_Types].xml', data: ct },
    { name: '_rels/.rels', data: rels([['rId1', 'officeDocument', 'ppt/presentation.xml'], ['rId2', 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', 'docProps/core.xml']]) },
    { name: 'docProps/core.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xmlEncode(title)}</dc:title><dc:creator>MyAgents</dc:creator></cp:coreProperties>` },
    { name: 'ppt/presentation.xml', data: presentation },
    { name: 'ppt/_rels/presentation.xml.rels', data: rels([['rId1', 'slideMaster', 'slideMasters/slideMaster1.xml'], ['rId2', 'theme', 'theme/theme1.xml'], ...slides.map((_, i) => [`rId${i + 3}`, 'slide', `slides/slide${i + 1}.xml`])]) },
    { name: 'ppt/slideMasters/slideMaster1.xml', data: master },
    { name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels', data: rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId2', 'theme', '../theme/theme1.xml']]) },
    { name: 'ppt/slideLayouts/slideLayout1.xml', data: layout },
    { name: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels', data: rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']]) },
    { name: 'ppt/theme/theme1.xml', data: theme },
    ...slides.flatMap((s, i) => [
      { name: `ppt/slides/slide${i + 1}.xml`, data: slideXml(s) },
      { name: `ppt/slides/_rels/slide${i + 1}.xml.rels`, data: rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml']]) },
    ]),
  ]);
}

/** Rows → Markdown when a format needs text (re-exported for the callers of this module). */
export { markdownTable };
