// Git (UltraEdit's integrated version control; desktop: the git program): the repository of the active file, its
// status, compare with HEAD (or any revision) in the compare view, the file's log, blame per line, stage / unstage,
// commit, and pull / push. Revisions are read as bytes and decoded in the document's own encoding.
import * as native from '../platform/native.js';
import { call as core } from '../core/core.js';
import { t } from '../i18n.js';

const posix = (p) => String(p).replace(/\\/g, '/');
const dirOf = (p) => { const s = posix(p); const i = s.lastIndexOf('/'); return i > 0 ? s.slice(0, i) : s; };

/** Parses `git status --porcelain=v1 -b`: the branch line and the files (index state, work tree state). */
export function parseStatus(text) {
  const lines = String(text).split('\n').filter(Boolean);
  let branch = '';
  let ahead = 0;
  let behind = 0;
  const files = [];
  for (const l of lines) {
    if (l.startsWith('## ')) {
      const m = /^## (?:No commits yet on )?([^.\s]+)(?:\.\.\.(\S+))?(?: \[(?:ahead (\d+))?,? ?(?:behind (\d+))?\])?/.exec(l);
      branch = m?.[1] ?? l.slice(3);
      ahead = Number(m?.[3] ?? 0);
      behind = Number(m?.[4] ?? 0);
      continue;
    }
    const x = l[0];
    const y = l[1];
    let path = l.slice(3);
    let from = null;
    if (path.includes(' -> ')) [from, path] = path.split(' -> ');
    files.push({ path: path.replace(/^"|"$/g, ''), from, index: x, work: y, staged: x !== ' ' && x !== '?', untracked: x === '?' });
  }
  return { branch, ahead, behind, files };
}

/** Parses `git blame --line-porcelain`: one entry per line { line, hash, author, time, summary, text }. */
export function parseBlame(text) {
  const out = [];
  const meta = new Map();
  let cur = null;
  for (const l of String(text).split('\n')) {
    const head = /^([0-9a-f]{40}) (\d+) (\d+)/.exec(l);
    if (head) { cur = { hash: head[1], line: Number(head[3]) }; continue; }
    if (!cur) continue;
    if (l.startsWith('\t')) {
      const m = meta.get(cur.hash) ?? {};
      out.push({ ...m, ...cur, text: l.slice(1) });
      cur = null;
      continue;
    }
    const sp = l.indexOf(' ');
    const key = sp < 0 ? l : l.slice(0, sp);
    const value = sp < 0 ? '' : l.slice(sp + 1);
    const m = meta.get(cur.hash) ?? {};
    if (key === 'author') m.author = value;
    else if (key === 'author-time') m.time = Number(value) * 1000;
    else if (key === 'summary') m.summary = value;
    meta.set(cur.hash, m);
    Object.assign(cur, m);
  }
  return out;
}

/** Parses the log format below: { hash, short, author, time, subject }. */
export function parseLog(text) {
  return String(text).split('\x1e').map((r) => r.trim()).filter(Boolean).map((r) => { const [hash, author, time, subject] = r.split('\x1f'); return { hash, short: hash.slice(0, 8), author, time: Number(time) * 1000, subject }; });
}

/** app: { docs, activeTab(), notify, openCompare(left, right, options), settings() } */
export function createGit(app) {
  async function git(cwd, args, input) {
    if (!native.isDesktop()) throw new Error(t('devices.desktopOnly'));
    const r = await native.invoke('src_git', { cwd, args, input: input ?? null });
    return r;
  }
  async function ok(cwd, args, input) {
    const r = await git(cwd, args, input);
    if (r.code !== 0) throw new Error((r.stderr || r.stdout || `git ${args[0]}: ${r.code}`).trim());
    return r;
  }

  /** The repository folder of a path (or null). */
  async function rootOf(path) {
    if (!path) return null;
    const r = await git(dirOf(path), ['rev-parse', '--show-toplevel']).catch(() => null);
    return r && r.code === 0 ? posix(r.stdout.trim()) : null;
  }

  const relative = (root, path) => { const p = posix(path); return p.toLowerCase().startsWith(`${root.toLowerCase()}/`) ? p.slice(root.length + 1) : p; };

  async function context(path = app.activeTab()?.doc?.path) {
    const root = await rootOf(path);
    if (!root) throw new Error(t('git.noRepo'));
    return { root, rel: path ? relative(root, path) : null };
  }

  async function status(path) {
    const { root } = await context(path);
    const r = await ok(root, ['status', '--porcelain=v1', '-b', '--untracked-files=all']);
    return { root, ...parseStatus(r.stdout) };
  }

  /** The file at a revision (HEAD by default) as text in `encoding`. */
  async function show(root, rel, rev = 'HEAD', encoding = 'auto') {
    const r = await ok(root, ['show', `${rev}:${rel}`]);
    const d = await core('decode', { data: r.data, encoding, fallback: app.settings().fallbackEncoding });
    return d.text;
  }

  /** Compare view: the file at a revision ↔ the document (or the file on disk). */
  async function compareWith(tab = app.activeTab(), rev = 'HEAD') {
    if (tab?.kind !== 'text' || !tab.doc.path) throw new Error(t('git.needFile'));
    const { root, rel } = await context(tab.doc.path);
    const old = await show(root, rel, rev, tab.doc.encoding);
    const left = await app.docs.openText(old, `${tab.doc.name} @ ${rev.length > 12 ? rev.slice(0, 8) : rev}`, { lang: tab.doc.lang, readonly: true });
    return app.openCompare(left, tab, {});
  }

  async function log(path, limit = 200) {
    const { root, rel } = await context(path);
    const r = await ok(root, ['log', `-n${limit}`, '--format=%H%x1f%an%x1f%at%x1f%s%x1e', '--', ...(rel ? [rel] : [])]);
    return { root, rel, commits: parseLog(r.stdout) };
  }

  async function blame(tab = app.activeTab()) {
    if (tab?.kind !== 'text' || !tab.doc.path) throw new Error(t('git.needFile'));
    const { root, rel } = await context(tab.doc.path);
    // the document as it is now (unsaved edits count as "not committed")
    const r = await ok(root, ['blame', '--line-porcelain', '--contents', '-', '--', rel], tab.editor.text());
    return { root, rel, lines: parseBlame(r.stdout) };
  }

  const stage = async (root, rel) => ok(root, ['add', '--', rel]);
  const unstage = async (root, rel) => ok(root, ['restore', '--staged', '--', rel]).catch(() => ok(root, ['reset', '-q', 'HEAD', '--', rel]));
  async function commit(root, message, { all = false } = {}) {
    if (!String(message).trim()) throw new Error(t('git.needMessage'));
    const r = await ok(root, ['commit', ...(all ? ['-a'] : []), '-F', '-'], message);
    return r.stdout.trim().split('\n')[0];
  }
  const pull = async (root) => (await ok(root, ['pull', '--ff-only'])).stdout.trim();
  const push = async (root) => { const r = await ok(root, ['push']); return (r.stderr || r.stdout).trim(); };

  return { git, rootOf, context, status, show, compareWith, log, blame, stage, unstage, commit, pull, push };
}
