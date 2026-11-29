// Source Insight projects into MySourceEditor projects:
//   · Source Insight 4 — the .siproj file (XML): the project's source folder and any file paths it lists;
//   · Source Insight 3.x — the .PR file (binary): the file paths stored in it (ASCII and UTF-16 strings);
//   · a file list (Source Insight "Add from list" / project file list export: one path per line).
// Relative paths are taken from the project file's folder. The result is a name, a root folder and the files;
// MySourceEditor indexes exactly those files (or the whole root when the project lists none).
const SOURCE_EXT = /\.(c|h|cc|cpp|cxx|hpp|hh|hxx|inl|ipp|m|mm|cs|java|kt|kts|scala|go|rs|swift|py|pyw|rb|php|js|jsx|mjs|cjs|ts|tsx|vue|lua|pl|pm|tcl|sh|bash|ps1|psm1|bat|cmd|asm|s|inc|v|vh|sv|svh|vhd|vhdl|f|f90|f95|for|pas|pp|dpr|bas|vb|vbs|sql|html|htm|xml|xsd|xaml|css|scss|less|json|yaml|yml|toml|ini|cfg|conf|md|txt|mk|cmake|make|mak|gradle|proto|idl|def|rc|r|jl|dart|ex|exs|erl|hrl|hs|ml|mli|clj|lisp|el|d|nim|zig)$/i;

const normal = (p) => String(p).trim().replace(/^"(.*)"$/, '$1').replace(/\\/g, '/');
const isAbs = (p) => /^([a-z]:\/|\/|\/\/)/i.test(p);

/** Joins and tidies a path (".." and "." parts); keeps the drive or leading slash. */
export function resolvePath(base, p) {
  const s = normal(p);
  const full = isAbs(s) || !base ? s : `${normal(base).replace(/\/+$/, '')}/${s}`;
  const lead = /^([a-z]:)?\/\/?/i.exec(full)?.[0] ?? '';
  const parts = [];
  for (const part of full.slice(lead.length).split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') { parts.pop(); continue; }
    parts.push(part);
  }
  return lead + parts.join('/');
}

/** The deepest folder every path is in. */
export function commonFolder(paths) {
  if (!paths.length) return '';
  let parts = normal(paths[0]).split('/').slice(0, -1);
  for (const p of paths.slice(1)) {
    const q = normal(p).split('/').slice(0, -1);
    let i = 0;
    while (i < parts.length && i < q.length && parts[i].toLowerCase() === q[i].toLowerCase()) i += 1;
    parts = parts.slice(0, i);
  }
  return parts.join('/');
}

const looksLikePath = (s) => s.length > 2 && s.length < 400 && !/[<>|*?"\u0000-\u001f]/.test(s) && SOURCE_EXT.test(s);

/** Text strings in a binary file: ASCII runs and UTF-16LE runs of printable characters. */
export function binaryStrings(bytes, min = 4) {
  const out = [];
  let run = '';
  for (const b of bytes) {
    if (b >= 0x20 && b < 0x7f) run += String.fromCharCode(b);
    else { if (run.length >= min) out.push(run); run = ''; }
  }
  if (run.length >= min) out.push(run);
  for (const start of [0, 1]) {
    run = '';
    for (let i = start; i + 1 < bytes.length; i += 2) {
      const c = bytes[i] | (bytes[i + 1] << 8);
      if (c >= 0x20 && c !== 0xfffe && c !== 0xffff && !(c >= 0x7f && c < 0xa0) && !(c >= 0xd800 && c < 0xe000)) run += String.fromCharCode(c);
      else { if (run.length >= min) out.push(run); run = ''; }
    }
    if (run.length >= min) out.push(run);
  }
  return out;
}

function xmlValues(text) {
  const values = [];
  const roots = [];
  for (const m of text.matchAll(/([\w:.-]+)\s*=\s*"([^"]*)"/g)) {
    const value = m[2].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&apos;/g, "'");
    if (/(source|src|project|root|base)?(dir|directory|folder|path|root)$/i.test(m[1]) && !SOURCE_EXT.test(value) && /[\\/]|^\.$/.test(value)) roots.push(value);
    values.push(value);
  }
  for (const m of text.matchAll(/>([^<>]+)</g)) values.push(m[1].trim());
  return { values, roots };
}

/**
 * Reads a Source Insight project (or a file list). `name` is the file's name, `folder` its folder (to resolve
 * relative paths), `bytes` its content. Returns { kind, name, root, files } (files resolved, without duplicates).
 */
export function parseSiProject(name, bytes, folder = '') {
  const lower = String(name).toLowerCase();
  const head = new TextDecoder('utf-8', { fatal: false }).decode(bytes.slice(0, 2048));
  let kind;
  let candidates = [];
  let roots = [];
  const text = () => {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.slice(2));
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.slice(2));
    return new TextDecoder('utf-8').decode(bytes).replace(/^﻿/, '');
  };
  if (lower.endsWith('.siproj') || lower.endsWith('.siwork') || /^\s*(﻿)?<\?xml|^\s*<SourceInsight/i.test(head)) {
    kind = 'si4';
    const x = xmlValues(text());
    candidates = x.values.filter(looksLikePath);
    roots = x.roots;
  } else if (/\.(pr|pri|pfi|po|ps)$/i.test(lower) || bytes.slice(0, 4096).includes(0)) {
    kind = 'si3';
    // a string may start with bytes that only look like text: a path starts at its drive (or a ./ ../ \\ part);
    // misread UTF-16 gives CJK noise, so a path keeps to ASCII, Latin-1 and Hangul
    candidates = binaryStrings(bytes).map((s) => {
      // the last drive letter or UNC start; else a leading ./ or ../
      const drive = [...s.matchAll(/[A-Za-z]:[\\/]|\\\\(?=\w)/g)];
      const rel = /(?:^|[^\w.])(\.{1,2}[\\/])/.exec(s);
      const from = drive.length ? drive.at(-1).index : rel ? rel.index + rel[0].length - rel[1].length : 0;
      return s.slice(from).trim();
    }).filter((s) => looksLikePath(s) && /^[ -~ -ÿㄱ-ㆎ가-힣]+$/.test(s));
  } else {
    kind = 'list';
    candidates = text().split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^[;#]/.test(l));
  }
  const seen = new Set();
  const files = [];
  for (const c of candidates) {
    const p = resolvePath(folder, c);
    const key = p.toLowerCase();
    if (!seen.has(key)) { seen.add(key); files.push(p); }
  }
  const root = roots.length ? resolvePath(folder, roots[0]) : files.length ? commonFolder(files) : normal(folder);
  const projectName = String(name).replace(/\.[^.]+$/, '') || 'project';
  return { kind, name: projectName, root, files };
}

/** A file list (Source Insight "Add from list"): one path per line. */
export const fileListText = (paths) => `${paths.map((p) => String(p)).join('\r\n')}\r\n`;
