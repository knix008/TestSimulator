// GitHub access: the repository's branch head, its whole file tree (one call,
// cached with ETag — a 304 does not count against the rate limit), raw files
// at a commit, and the source of one folder (git sparse checkout when Git is
// available, otherwise the codeload tarball with only that folder written).
'use strict';

const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const { USER_AGENT, runStream, childEnv, checkCancel, Cancelled } = require('./util');
const { extractTar } = require('./archive');

const API = 'https://api.github.com';

/**
 * Accepts https://github.com/owner/repo(.git)(/tree/<branch>/<path>),
 * git@github.com:owner/repo.git or owner/repo. Returns { owner, repo, branch, path } or null.
 */
function parseRepoUrl(input) {
  const s = String(input || '').trim();
  if (!s) return null;
  let m = /^git@github\.com:([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(s);
  if (m) return { owner: m[1], repo: m[2], branch: '', path: '' };
  m = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/(?:tree|blob)\/([^/]+)(?:\/(.*?))?)?\/?(?:[?#].*)?$/i.exec(s);
  if (m) return { owner: m[1], repo: m[2], branch: m[3] ? decodeURIComponent(m[3]) : '', path: m[4] ? decodeURIComponent(m[4]).replace(/\/+$/, '') : '' };
  m = /^([\w.-]+)\/([\w.-]+)$/.exec(s);
  if (m) return { owner: m[1], repo: m[2], branch: '', path: '' };
  return null;
}

function repoUrl(owner, repo) { return `https://github.com/${owner}/${repo}`; }
function folderUrl(owner, repo, branch, sub) { return sub ? `${repoUrl(owner, repo)}/tree/${encodeURIComponent(branch)}/${sub.split('/').map(encodeURIComponent).join('/')}` : repoUrl(owner, repo); }

function headersFor(token, extra = {}) {
  const h = { 'user-agent': USER_AGENT, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', ...extra };
  if (token) h.authorization = `Bearer ${token}`;
  return h;
}

function rateError(res, url) {
  const left = res.headers.get('x-ratelimit-remaining');
  const reset = Number(res.headers.get('x-ratelimit-reset')) * 1000;
  const e = new Error(left === '0'
    ? `GitHub API rate limit reached (resets at ${new Date(reset).toLocaleTimeString()}). Add a GitHub token in Settings.`
    : `GitHub ${res.status} for ${url}`);
  e.code = left === '0' ? 'ERATELIMIT' : res.status === 404 ? 'ENOTFOUND' : 'EGITHUB';
  e.status = res.status;
  e.resetAt = reset || 0;
  return e;
}

/** GET with retries: GitHub answers a large tree with 500 / 502 now and then. */
async function api(url, opts = {}) {
  let last;
  for (let attempt = 0; attempt < 4; attempt++) {
    try { return await apiOnce(url, opts); } catch (err) {
      last = err;
      const retry = err.code === 'ETIMEDOUT' || (err.status >= 500 && err.status < 600) || /fetch failed|ECONNRESET|socket/i.test(err.message);
      if (!retry) throw err;
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
  throw last;
}

async function apiOnce(url, { token = '', etag = '', accept, timeout = 60000 } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const extra = {};
    if (etag) extra['if-none-match'] = etag;
    if (accept) extra.accept = accept;
    const res = await fetch(url.startsWith('http') ? url : API + url, { headers: headersFor(token, extra), signal: ctl.signal });
    if (res.status === 304) return { status: 304, etag };
    if (!res.ok) throw rateError(res, url);
    const text = await res.text();
    let data = text;
    if (!accept || /json/.test(accept)) { try { data = JSON.parse(text); } catch { /* text */ } }
    return { status: res.status, data, etag: res.headers.get('etag') || '' };
  } catch (err) {
    if (err.name === 'AbortError') { const e = new Error(`GitHub did not answer in time (${url})`); e.code = 'ETIMEDOUT'; throw e; }
    throw err;
  } finally { clearTimeout(timer); }
}

async function repoInfo(owner, repo, token) {
  const r = await api(`/repos/${owner}/${repo}`, { token });
  return { defaultBranch: r.data.default_branch, description: r.data.description || '', private: !!r.data.private, htmlUrl: r.data.html_url };
}

/** The commit SHA the branch points at (cheap: plain-text answer, conditional on the ETag). */
async function headSha(owner, repo, branch, { token, etag } = {}) {
  const r = await api(`/repos/${owner}/${repo}/commits/${encodeURIComponent(branch)}`, { token, etag, accept: 'application/vnd.github.sha' });
  if (r.status === 304) return { changed: false, etag };
  return { changed: true, sha: String(r.data).trim(), etag: r.etag };
}

/** The commit's date and message (for the "what changed" line). */
async function commitInfo(owner, repo, sha, token) {
  const r = await api(`/repos/${owner}/${repo}/commits/${sha}`, { token });
  const c = r.data.commit || {};
  return { sha, date: (c.committer && c.committer.date) || (c.author && c.author.date) || '', message: String(c.message || '').split('\n')[0] };
}

/** The last commit that touched `sub` (for an app's "updated" date). */
async function lastCommitFor(owner, repo, branch, sub, token) {
  const q = new URLSearchParams({ sha: branch, per_page: '1' });
  if (sub) q.set('path', sub);
  const r = await api(`/repos/${owner}/${repo}/commits?${q}`, { token });
  const c = Array.isArray(r.data) && r.data[0];
  if (!c) return null;
  return { sha: c.sha, date: (c.commit.committer && c.commit.committer.date) || '', message: String(c.commit.message || '').split('\n')[0] };
}

/** Every path of the commit: [{ path, type: 'blob'|'tree', sha, size }]. */
async function tree(owner, repo, sha, { token, etag } = {}) {
  const r = await api(`/repos/${owner}/${repo}/git/trees/${sha}?recursive=1`, { token, etag, timeout: 180000 });
  if (r.status === 304) return { changed: false, etag };
  return {
    changed: true,
    etag: r.etag,
    truncated: !!r.data.truncated,
    entries: (r.data.tree || []).map((e) => ({ path: e.path, type: e.type, sha: e.sha, size: e.size || 0 })),
  };
}

/**
 * The same file list through Git, for when the API cannot give it (GitHub answers a very large recursive tree
 * with 500 now and then, or truncates it): a bare cache repository per source, a shallow fetch without blobs
 * (only the trees of one commit), then `git ls-tree -r -t`.
 */
async function treeViaGit({ git, owner, repo, branch, token, cacheDir, env }) {
  const dir = path.join(cacheDir, `${owner}-${repo}.git`);
  const run = async (args, cwd = dir) => {
    const lines = [];
    const code = await runStream(git, args, { cwd, env: { ...(env || childEnv()), GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' }, onLine: (l) => lines.push(l) });
    if (code !== 0) throw new Error(`git ${args[0]} failed (exit ${code}): ${lines.slice(-2).join(' ').replace(/x-access-token:[^@]+@/g, '')}`);
    return lines;
  };
  if (!fs.existsSync(path.join(dir, 'HEAD'))) {
    fs.mkdirSync(dir, { recursive: true });
    await run(['init', '--bare', '--quiet']);
  }
  await run(['fetch', '--quiet', '--depth', '1', '--filter=blob:none', '--no-tags', cloneUrl(owner, repo, token), branch]);
  const sha = (await run(['rev-parse', 'FETCH_HEAD']))[0].trim();
  const entries = [];
  for (const line of await run(['-c', 'core.quotepath=off', 'ls-tree', '-r', '-t', '--full-tree', 'FETCH_HEAD'])) {
    const m = /^\d+ (blob|tree|commit) ([0-9a-f]+)\t(.+)$/.exec(line);
    if (m && m[1] !== 'commit') entries.push({ path: m[3], type: m[1], sha: m[2], size: 0 });
  }
  return { changed: true, etag: '', truncated: false, entries, sha, viaGit: true };
}

/** A file at a commit (raw.githubusercontent.com is not rate limited like the API). */
async function raw(owner, repo, ref, file, { token, maxBytes = 2 << 20 } = {}) {
  const url = `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(ref)}/${file.split('/').map(encodeURIComponent).join('/')}`;
  const headers = { 'user-agent': USER_AGENT };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(url, { headers });
  if (!res.ok) { const e = new Error(`HTTP ${res.status} ${file}`); e.status = res.status; throw e; }
  const len = Number(res.headers.get('content-length')) || 0;
  if (len > maxBytes) throw new Error(`${file} is too large (${len} bytes)`);
  return Buffer.from(await res.arrayBuffer());
}

// ── Source checkout ──────────────────────────────────────

function cloneUrl(owner, repo, token) {
  return token ? `https://x-access-token:${token}@github.com/${owner}/${repo}.git` : `https://github.com/${owner}/${repo}.git`;
}

/**
 * Brings `dir` to `ref` of the repository with only `sub` checked out. The
 * folder is kept between builds, so ignored build output (node_modules,
 * target/) stays and the next build is incremental.
 */
async function gitCheckout({ git, owner, repo, branch, sha, sub, dir, token, env, log, signal }) {
  const run = async (args, cwd) => {
    checkCancel(signal);
    log(`$ git ${args.map((a) => (a.includes('x-access-token') ? '<url>' : a)).join(' ')}`);
    const code = await runStream(git, args, { cwd, env, onLine: (l) => log(l.replace(/x-access-token:[^@]+@/g, '')), signal });
    checkCancel(signal);
    if (code !== 0) throw new Error(`git ${args[0]} failed (exit ${code})`);
  };
  const url = cloneUrl(owner, repo, token);
  const gitEnv = { ...env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
  const fresh = !fs.existsSync(path.join(dir, '.git'));
  if (fresh) {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    env = gitEnv;
    await runIn(['clone', '--depth', '1', '--filter=blob:none', '--no-checkout', '--branch', branch, url, dir], path.dirname(dir));
  } else {
    env = gitEnv;
    await runIn(['remote', 'set-url', 'origin', url], dir);
    await runIn(['fetch', '--depth', '1', '--filter=blob:none', 'origin', branch], dir);
  }
  if (sub) {
    await runIn(['sparse-checkout', 'init', '--cone'], dir);
    await runIn(['sparse-checkout', 'set', sub], dir);
  } else {
    await runIn(['sparse-checkout', 'disable'], dir).catch(() => {});
  }
  await runIn(['-c', 'advice.detachedHead=false', 'checkout', '--force', fresh ? branch : 'FETCH_HEAD'], dir);
  if (!fresh) await runIn(['reset', '--hard', 'FETCH_HEAD'], dir);
  const r = { code: 0, out: '' };
  await runStream(git, ['rev-parse', 'HEAD'], { cwd: dir, env, onLine: (l) => { if (l.trim()) r.out = l.trim(); } });
  if (sha && r.out && r.out !== sha) log(`note: the branch moved on to ${r.out.slice(0, 7)} while checking out`);
  return { commit: r.out || sha, root: sub ? path.join(dir, sub) : dir };

  function runIn(args, cwd) { return run(args, cwd); }
}

/** Without Git: the codeload tarball, only `sub` written (keeps ignored build output of earlier builds). */
async function tarballCheckout({ owner, repo, sha, sub, dir, token, log, signal, onProgress }) {
  const url = `https://codeload.github.com/${owner}/${repo}/tar.gz/${sha}`;
  log(`GET ${url}`);
  const headers = { 'user-agent': USER_AGENT };
  if (token) headers.authorization = `Bearer ${token}`;
  const ctl = new AbortController();
  if (signal) signal.onCancel = () => ctl.abort();
  const target = sub ? path.join(dir, sub) : dir;
  try {
    const res = await fetch(url, { headers, signal: ctl.signal });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} ${url}`);
    // Tracked files are replaced: remove what the previous version had, but keep the usual build output folders.
    if (fs.existsSync(target)) {
      for (const name of fs.readdirSync(target)) {
        if (['node_modules', 'target', '.venv', 'bin', 'obj'].includes(name)) continue;
        fs.rmSync(path.join(target, name), { recursive: true, force: true });
      }
    }
    let got = 0;
    const body = Readable.fromWeb(res.body);
    body.on('data', (c) => { got += c.length; if (onProgress) onProgress(got); });
    const count = await extractTar(body, target, { strip: 1, prefix: sub || '' });
    log(`${count} files written`);
    return { commit: sha, root: target };
  } catch (err) {
    if (signal && signal.cancelled) throw new Cancelled();
    throw err;
  } finally { if (signal) signal.onCancel = null; }
}

module.exports = { parseRepoUrl, repoUrl, folderUrl, api, repoInfo, headSha, commitInfo, lastCommitFor, tree, treeViaGit, raw, gitCheckout, tarballCheckout };
