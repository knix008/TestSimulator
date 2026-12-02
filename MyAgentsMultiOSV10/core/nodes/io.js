// The Read (input source) and Save (output target) nodes (ARCHITECTURE.md §3.4).
//
// Read from: a work-folder file · several files of a folder · a full path · a URL · a web API (method,
// headers, body) · the clipboard · a command's output · typed text · base64 / data: URL · the previous step.
// Save to:   a work-folder file · a full path · the next step only · the clipboard · a web address (webhook);
//            files can also go out in more formats at once, and an existing file is overwritten, kept (new
//            numbered name), stamped with the time, or appended to.
// Full paths and commands need "Allow commands" (Settings), like the Run command node; the clipboard is the
// machine's own, so it is there only when the app runs locally (not on a web server).
// MYAGENTS_CLIPBOARD_FILE (tests) makes a file the clipboard.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { AppError } from '../errors.js';
import { toText } from '../expr.js';
import * as formats from '../formats.js';
import { APPEND_FORMATS } from './defs-more.js';
import { runCommand, workPathOf } from './runtime.js';

const BINARY = new Set(['pdf', 'docx', 'xlsx', 'image', 'odt', 'pptx']);
const TEXTUAL = new Set(['text', 'markdown', 'html', 'csv', 'json', 'tsv', 'jsonl', 'xml', 'yaml']);
const rel = (ctx, full) => path.relative(ctx.services.workDir(), full).split(path.sep).join('/');

function needShell(ctx, what) {
  if (!ctx.services.allowShell()) throw new AppError('SHELL_DISABLED', `${what} needs "Allow commands" (Settings › Agents)`, 403);
}
function needLocal(ctx) {
  if (ctx.services.isLocal && !ctx.services.isLocal()) throw new AppError('NOT_LOCAL', 'The clipboard is there only when MyAgents runs on this computer (not on a web server)', 403);
}

/** A full path typed by the user (~ for the home folder), made absolute. */
function fullPathOf(ctx, text) {
  const raw = toText(text).trim().replace(/^~(?=$|[\\/])/, os.homedir());
  if (!raw) throw new AppError('NO_PATH', 'The full path is empty', 400);
  if (!path.isAbsolute(raw)) return path.resolve(ctx.services.workDir(), raw);
  return path.resolve(raw);
}

// ───────────────────────── clipboard

const run = (cmd, args, input) => new Promise((resolve, reject) => {
  const child = execFile(cmd, args, { windowsHide: true, maxBuffer: 32 * 1024 * 1024, encoding: 'buffer', timeout: 15000, env: { ...process.env, LANG: process.env.LANG || 'en_US.UTF-8' } }, (err, stdout) => {
    if (err) reject(err); else resolve(stdout);
  });
  if (input !== undefined) { child.stdin.on('error', () => {}); child.stdin.end(input); }
});

export async function readClipboard() {
  const file = process.env.MYAGENTS_CLIPBOARD_FILE;
  if (file) return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  try {
    if (process.platform === 'win32') {
      const out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding = [Text.Encoding]::UTF8; $t = Get-Clipboard -Raw; if ($t) { [Console]::Out.Write($t) }']);
      return out.toString('utf8');
    }
    if (process.platform === 'darwin') return (await run('pbpaste', [])).toString('utf8');
    for (const [cmd, args] of [['wl-paste', ['--no-newline']], ['xclip', ['-selection', 'clipboard', '-o']], ['xsel', ['--clipboard', '--output']]]) {
      try { return (await run(cmd, args)).toString('utf8'); } catch { /* the next tool */ }
    }
  } catch (err) {
    throw new AppError('CLIPBOARD_FAILED', `Could not read the clipboard: ${err.message}`, 500);
  }
  throw new AppError('CLIPBOARD_FAILED', 'No clipboard tool (wl-paste, xclip or xsel)', 500);
}

export async function writeClipboard(text) {
  const file = process.env.MYAGENTS_CLIPBOARD_FILE;
  if (file) { fs.writeFileSync(file, text, 'utf8'); return; }
  try {
    if (process.platform === 'win32') {
      // through a UTF-8 file: a pipe into PowerShell would go through the console code page
      const tmp = path.join(os.tmpdir(), `myagents-clip-${process.pid}-${Date.now()}.txt`);
      fs.writeFileSync(tmp, text, 'utf8');
      try { await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Set-Clipboard -Value ([IO.File]::ReadAllText('${tmp.replace(/'/g, "''")}', [Text.Encoding]::UTF8))`]); } finally { fs.rmSync(tmp, { force: true }); }
      return;
    }
    if (process.platform === 'darwin') { await run('pbcopy', [], Buffer.from(text, 'utf8')); return; }
    for (const [cmd, args] of [['wl-copy', []], ['xclip', ['-selection', 'clipboard']], ['xsel', ['--clipboard', '--input']]]) {
      try { await run(cmd, args, Buffer.from(text, 'utf8')); return; } catch { /* the next tool */ }
    }
  } catch (err) {
    throw new AppError('CLIPBOARD_FAILED', `Could not write the clipboard: ${err.message}`, 500);
  }
  throw new AppError('CLIPBOARD_FAILED', 'No clipboard tool (wl-copy, xclip or xsel)', 500);
}

// ───────────────────────── web

const headersOf = (rows) => Object.fromEntries((Array.isArray(rows) ? rows : []).filter((r) => r && String(r.key ?? '').trim()).map((r) => [String(r.key).trim(), toText(r.value)]));

async function request(url, { method = 'GET', headers = {}, body, signal } = {}) {
  if (!/^https?:\/\//i.test(String(url))) throw new AppError('BAD_URL', `Not a web address: ${url}`, 400);
  let res;
  try { res = await fetch(url, { method, signal, body, headers: { 'user-agent': 'Mozilla/5.0 (compatible; MyAgents/1.0)', ...headers } }); } catch (err) {
    if (signal?.aborted) throw new AppError('CANCELLED', 'Cancelled', 499);
    throw new AppError('FETCH_FAILED', `${new URL(url).host}: ${err?.cause?.code ?? err.message}`, 502);
  }
  const bytes = Buffer.from(await res.arrayBuffer());
  if (!res.ok) throw new AppError(`HTTP_${res.status}`, `${url} answered ${res.status} ${res.statusText}`, 502, { body: bytes.toString('utf8').slice(0, 500) });
  return { bytes, mime: res.headers.get('content-type') ?? '', status: res.status };
}

/** A request body from a value: objects as JSON, text as text. → { body, type } */
function bodyOf(v) {
  if (v == null || v === '') return { body: undefined, type: '' };
  if (typeof v === 'object' && !Buffer.isBuffer(v)) return { body: JSON.stringify(v), type: 'application/json' };
  const s = toText(v);
  return { body: s, type: /^\s*[[{]/.test(s) ? 'application/json' : 'text/plain; charset=utf-8' };
}

// ───────────────────────── reading

const isBinary = (b) => b.subarray(0, 2).toString('latin1') === 'PK' || b.subarray(0, 5).toString('latin1') === '%PDF-' || Boolean(formats.imageInfo(b));

/** Bytes in another text encoding → UTF-8 bytes (binary files and UTF-8 stay as they are). */
export function decodeText(bytes, encoding, format = 'auto', name = '') {
  const enc = String(encoding || 'utf-8').toLowerCase();
  if (enc === 'utf-8' || enc === 'utf8') return bytes;
  const f = format !== 'auto' ? format : formats.formatOf(name);
  if (BINARY.has(f) || (f === 'auto' && isBinary(bytes))) return bytes;
  let decoder;
  try { decoder = new TextDecoder(enc); } catch { throw new AppError('BAD_ENCODING', `Unknown text encoding: ${encoding}`, 400); }
  return Buffer.from(decoder.decode(bytes), 'utf8');
}

const globRe = (pattern) => {
  const parts = String(pattern || '*').split(/[;,]/).map((p) => p.trim()).filter(Boolean);
  return new RegExp(`^(?:${(parts.length ? parts : ['*']).map((p) => p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')).join('|')})$`, 'i');
};

/** Files of a folder matching the pattern (sorted by name), at most `limit`. */
export function listFolder(root, pattern, { recursive = false, limit = 50 } = {}) {
  const re = globRe(pattern);
  const out = [];
  const walk = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (out.length >= limit) return;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (recursive && !e.name.startsWith('.')) walk(full); } else if (e.isFile() && re.test(e.name)) out.push(full);
    }
  };
  walk(root);
  return out;
}

async function readSource(ctx, source, format) {
  const v = (key) => ctx.value(key);
  switch (source) {
    case 'file': {
      const full = workPathOf(ctx, toText(v('path')).trim());
      if (!fs.existsSync(full) || !fs.statSync(full).isFile()) throw new AppError('FILE_NOT_FOUND', `No file ${full}`, 404);
      return { bytes: fs.readFileSync(full), name: full, file: rel(ctx, full) };
    }
    case 'path': {
      needShell(ctx, 'Reading a full path');
      const full = fullPathOf(ctx, v('fullPath'));
      if (!fs.existsSync(full) || !fs.statSync(full).isFile()) throw new AppError('FILE_NOT_FOUND', `No file ${full}`, 404);
      return { bytes: fs.readFileSync(full), name: full, fullPath: full };
    }
    case 'url': {
      const url = toText(v('url')).trim();
      const r = await request(url, { signal: ctx.signal });
      return { bytes: r.bytes, mime: r.mime, name: new URL(url).pathname };
    }
    case 'api': {
      const url = toText(v('url')).trim();
      const method = String(ctx.config.method || 'GET').toUpperCase();
      const headers = headersOf(v('headers'));
      const { body, type } = method === 'GET' || method === 'HEAD' ? { body: undefined, type: '' } : bodyOf(v('body'));
      if (type && !Object.keys(headers).some((h) => h.toLowerCase() === 'content-type')) headers['content-type'] = type;
      const r = await request(url, { method, headers, body, signal: ctx.signal });
      ctx.log('info', `${method} ${url} → ${r.status}`);
      return { bytes: r.bytes, mime: r.mime, name: new URL(url).pathname, status: r.status };
    }
    case 'clipboard': {
      needLocal(ctx);
      const text = await readClipboard();
      const pic = formats.imageBytes(text.trim());
      return pic && (format === 'auto' || format === 'image') ? { bytes: pic.bytes, mime: pic.mime } : { bytes: Buffer.from(text, 'utf8') };
    }
    case 'command': {
      needShell(ctx, 'Reading a command\'s output');
      const r = await runCommand(ctx, toText(v('command')).trim());
      if (r.code !== 0) ctx.log('warning', `The command ended with code ${r.code}${r.stderr ? `: ${r.stderr.trim().slice(0, 300)}` : ''}`);
      return { bytes: Buffer.from(r.stdout, 'utf8'), exitCode: r.code };
    }
    case 'text': return { bytes: Buffer.from(toText(v('text')), 'utf8') };
    case 'base64': {
      const raw = v('data');
      const s = raw && typeof raw === 'object' && typeof raw.dataUrl === 'string' ? raw.dataUrl : toText(raw).trim();
      const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(s);
      if (m) return { bytes: m[2] ? Buffer.from(m[3], 'base64') : Buffer.from(decodeURIComponent(m[3]), 'utf8'), mime: m[1] ?? '' };
      if (!/^[A-Za-z0-9+/=_\-\s]*$/.test(s)) throw new AppError('BAD_BASE64', 'Not base64 or a data: URL', 400);
      return { bytes: Buffer.from(s.replace(/\s+/g, ''), s.includes('-') || s.includes('_') ? 'base64url' : 'base64') };
    }
    default: {
      const value = v('value');
      const pic = formats.imageBytes(value);
      if (pic && (format === 'auto' || format === 'image')) return { bytes: pic.bytes, mime: pic.mime };
      return { bytes: Buffer.from(value && typeof value === 'object' && !Buffer.isBuffer(value) ? (typeof value.text === 'string' ? value.text : JSON.stringify(value)) : toText(value), 'utf8') };
    }
  }
}

/** A path with mode applied: number → "name (2).ext" while taken, timestamp → "name-YYYYMMDD-HHMMSS.ext". */
function targetPath(stem, ext, mode, stamp) {
  let p = `${stem}${mode === 'timestamp' ? stamp : ''}.${ext}`;
  if (mode === 'number') for (let n = 2; fs.existsSync(p); n += 1) p = `${stem} (${n}).${ext}`;
  return p;
}
const timeStamp = () => `-${new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)}`;

/** What a Convert node converts: a value, or the file a Save / File step wrote (read and parsed). */
function convertSource(ctx) {
  const source = ctx.config.source || 'input';
  const fromFile = (full) => {
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) throw new AppError('FILE_NOT_FOUND', `No file ${full}`, 404);
    return { value: formats.parse(fs.readFileSync(full), 'auto', { name: full, maxChars: 5_000_000 }), name: path.basename(full).replace(/\.[^.]+$/, '') };
  };
  if (source === 'file') return fromFile(workPathOf(ctx, toText(ctx.value('path')).trim()));
  if (source === 'path') { needShell(ctx, 'Reading a full path'); return fromFile(fullPathOf(ctx, ctx.value('fullPath'))); }
  const v = ctx.value('value');
  // the output of a Save step: convert the file it wrote, not its summary
  if (v && typeof v === 'object' && !Array.isArray(v) && typeof v.path === 'string' && v.format && fs.existsSync(v.path)) return fromFile(v.path);
  return { value: v, name: '' };
}

export const IO_EXECUTORS = {
  async 'io.convert'(ctx) {
    const list = [...new Set(Array.isArray(ctx.config.formats) ? ctx.config.formats : [])].filter((f) => formats.FORMATS.includes(f) && f !== 'auto');
    if (!list.length) throw new AppError('NO_FORMATS', 'Choose at least one format to save', 400);
    const { value, name: original } = convertSource(ctx);
    const title = toText(ctx.value('title'));
    const mode = ctx.config.mode === 'append' ? 'overwrite' : ctx.config.mode || 'overwrite';
    const folder = workPathOf(ctx, toText(ctx.value('folder')).trim() || 'output/converted');
    const name = (toText(ctx.value('name')).trim() || original || 'result').replace(/[\\/:*?"<>|]+/g, '_');
    fs.mkdirSync(folder, { recursive: true });
    const stem = path.join(folder, name);
    const stamp = timeStamp();
    const rendered = list.map((f) => ({ format: f, ...formats.render(value, f, { title: title || name }) }));
    if (ctx.config.zip) {
      const p = targetPath(stem, 'zip', mode, stamp);
      const bytes = formats.zip(rendered.map((r) => ({ name: `${name}.${r.ext}`, data: r.bytes })));
      fs.writeFileSync(p, bytes);
      ctx.log('info', `Bundled ${rendered.length} format(s) → ${p}`);
      return { output: { path: p, file: rel(ctx, p), format: 'zip', bytes: bytes.length, formats: list, entries: rendered.map((r) => ({ name: `${name}.${r.ext}`, format: r.format, bytes: r.bytes.length })) } };
    }
    const files = rendered.map((r) => {
      const p = targetPath(stem, r.ext, mode, stamp);
      fs.writeFileSync(p, r.bytes);
      ctx.log('info', `${r.format} · ${r.bytes.length} bytes → ${p}`);
      return { path: p, file: rel(ctx, p), format: r.format, bytes: r.bytes.length };
    });
    return { output: { path: files[0].path, file: files[0].file, files, formats: list, count: files.length, folder: rel(ctx, folder) } };
  },

  async 'io.read'(ctx) {
    const source = ctx.config.source || 'file';
    const format = ctx.config.format || 'auto';
    const maxChars = Number(ctx.config.maxChars) || 200000;
    const encoding = ctx.config.encoding || 'utf-8';
    if (source === 'folder') {
      const root = workPathOf(ctx, toText(ctx.value('folder')).trim());
      if (!fs.existsSync(root)) throw new AppError('FOLDER_NOT_FOUND', `No folder ${root}`, 404);
      const list = listFolder(root, ctx.config.pattern, { recursive: Boolean(ctx.config.recursive), limit: Math.max(1, Number(ctx.config.limit) || 50) });
      const files = list.map((full) => {
        const name = path.basename(full);
        try {
          const bytes = decodeText(fs.readFileSync(full), encoding, format, full);
          const out = formats.parse(bytes, format, { name: full, maxChars });
          return { ...out, name, file: rel(ctx, full) };
        } catch (err) { return { name, file: rel(ctx, full), error: err.message }; }
      });
      const failed = files.filter((f) => f.error).length;
      ctx.log(failed ? 'warning' : 'info', `${files.length} file(s) from ${rel(ctx, root) || '.'}${failed ? ` · ${failed} could not be read` : ''}`);
      const text = files.filter((f) => !f.error).map((f) => `## ${f.name}\n\n${f.markdown ?? f.text ?? ''}`).join('\n\n').slice(0, maxChars);
      return { output: { source, folder: rel(ctx, root), files, items: files, count: files.length, text } };
    }
    const got = await readSource(ctx, source, format);
    const bytes = decodeText(got.bytes, encoding, format, got.name ?? '');
    const out = formats.parse(bytes, format, { name: got.name ?? '', mime: got.mime ?? '', maxChars });
    ctx.log('info', `${source} · ${out.format} · ${bytes.length} bytes${out.pages ? ` · ${out.pages} page(s)` : ''}${out.count != null ? ` · ${out.count} row(s)` : ''}`);
    const extra = Object.fromEntries(['file', 'fullPath', 'status', 'exitCode'].filter((k) => got[k] !== undefined).map((k) => [k, got[k]]));
    return { output: { ...out, source, ...extra, name: got.name ? path.basename(got.name) : out.name } };
  },

  async 'io.write'(ctx) {
    const format = ctx.config.format || 'pdf';
    const value = ctx.value('value');
    const title = toText(ctx.value('title'));
    const target = ctx.config.target || 'file';
    const mode = ctx.config.mode || 'overwrite';
    const bom = Boolean(ctx.config.bom);
    const rendered = (f) => {
      const r = formats.render(value, f, { title });
      return bom && TEXTUAL.has(f) && r.bytes.subarray(0, 3).toString('hex') !== 'efbbbf' ? { ...r, bytes: Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), r.bytes]) } : r;
    };
    const out = rendered(format);
    const dataUrl = () => `data:${out.mime.split(';')[0]};base64,${out.bytes.toString('base64')}`;
    const preview = TEXTUAL.has(format) || format === 'rtf' || out.mime === 'image/svg+xml' ? out.bytes.toString('utf8').replace(/^﻿/, '').slice(0, 200000) : '';
    const base = { format, mime: out.mime, ext: out.ext, bytes: out.bytes.length, text: preview };
    if (target === 'output') return { output: { ...base, dataUrl: dataUrl() } };
    if (target === 'clipboard') {
      needLocal(ctx);
      const text = preview || (out.mime.startsWith('image/') ? dataUrl() : formats.render(value, 'markdown', { title }).bytes.toString('utf8'));
      await writeClipboard(text);
      ctx.log('info', `Copied ${text.length} characters to the clipboard`);
      return { output: { ...base, target, chars: text.length } };
    }
    if (target === 'http') {
      const url = toText(ctx.value('url')).trim();
      const method = String(ctx.config.method || 'POST').toUpperCase();
      const headers = headersOf(ctx.value('headers'));
      if (!Object.keys(headers).some((h) => h.toLowerCase() === 'content-type')) headers['content-type'] = out.mime;
      const r = await request(url, { method, headers, body: out.bytes, signal: ctx.signal });
      ctx.log('info', `${method} ${url} (${format}, ${out.bytes.length} bytes) → ${r.status}`);
      let answer = r.bytes.toString('utf8').slice(0, 20000);
      try { answer = JSON.parse(answer); } catch { /* text */ }
      return { output: { ...base, target, url, status: r.status, response: answer } };
    }
    // a file: in the work folder, or a full path
    let full;
    if (target === 'path') { needShell(ctx, 'Saving to a full path'); full = fullPathOf(ctx, ctx.value('fullPath')); } else full = workPathOf(ctx, toText(ctx.value('path')).trim() || 'output/result');
    if (mode === 'append' && !APPEND_FORMATS.includes(format)) throw new AppError('CANNOT_APPEND', `A ${format} file cannot be appended to (only ${APPEND_FORMATS.join(', ')})`, 400);
    const stem = full.replace(/\.[a-z0-9]{1,5}$/i, '');
    const stamp = mode === 'timestamp' ? `-${new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)}` : '';
    const pathFor = (ext) => {
      let p = `${stem}${stamp}.${ext}`;
      if (mode === 'number') for (let n = 2; fs.existsSync(p); n += 1) p = `${stem} (${n}).${ext}`;
      return p;
    };
    const writeOne = (f, r) => {
      const p = pathFor(r.ext);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      if (mode === 'append' && fs.existsSync(p) && fs.statSync(p).size > 0) {
        let add = r.bytes.toString('utf8').replace(/^﻿/, '');
        if (f === 'csv' || f === 'tsv') add = add.split('\n').slice(1).join('\n'); // the header is in the file already
        const old = fs.readFileSync(p, 'utf8');
        const sep = old.endsWith('\n') ? '' : '\n';
        fs.appendFileSync(p, `${sep}${f === 'markdown' || f === 'text' ? (sep ? '\n' : '') : ''}${add}`, 'utf8');
      } else fs.writeFileSync(p, r.bytes);
      ctx.log('info', `${mode === 'append' ? 'Appended' : 'Wrote'} ${f} · ${r.bytes.length} bytes → ${p}`);
      return { path: p, file: target === 'file' ? rel(ctx, p) : undefined, format: f, bytes: fs.statSync(p).size };
    };
    const files = [writeOne(format, out)];
    for (const f of [...new Set(Array.isArray(ctx.config.also) ? ctx.config.also : [])].filter((x) => x && x !== format)) {
      if (mode === 'append' && !APPEND_FORMATS.includes(f)) { ctx.log('warning', `${f} cannot be appended to: skipped`); continue; }
      files.push(writeOne(f, rendered(f)));
    }
    const main = files[0];
    return { output: { ...base, path: main.path, ...(main.file ? { file: main.file } : {}), op: mode === 'append' ? 'append' : 'write', files, ...(out.bytes.length < 2_000_000 && format === 'image' ? { dataUrl: dataUrl() } : {}) } };
  },
};
