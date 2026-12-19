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

/**
 * The repository's refs through Git's smart HTTP (`info/refs`), which is not counted against the API rate
 * limit: { defaultBranch, refs: { 'refs/heads/main': sha, … } }. A missing (or private, without token)
 * repository answers 401 / 404.
 */
async function lsRemote(owner, repo, token, { timeout = 30000 } = {}) {
  const url = `https://github.com/${owner}/${repo}.git/info/refs?service=git-upload-pack`;
  const headers = { 'user-agent': `git/2.45 ${USER_AGENT}` };
  if (token) headers.authorization = `Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await fetch(url, { headers, signal: ctl.signal });
    if (!res.ok) {
      const e = new Error(res.status === 401 || res.status === 404 ? `Repository ${owner}/${repo} not found (or private: add a GitHub token in Settings)` : `GitHub ${res.status} for ${url}`);
      e.code = res.status === 401 || res.status === 404 ? 'ENOTFOUND' : 'EGITHUB';
      e.status = res.status;
      throw e;
    }
    const text = Buffer.from(await res.arrayBuffer()).toString('latin1');
    const refs = {};
    let defaultBranch = '';
    for (const line of text.split('\n')) {
      const m = /^(?:0000)?[0-9a-f]{4}([0-9a-f]{40}) ([^\0\s]+)(?:\0(.*))?$/.exec(line);
      if (!m) continue;
      refs[m[2]] = m[1];
      const sym = m[3] && /symref=HEAD:refs\/heads\/(\S+)/.exec(m[3]);
      if (sym) defaultBranch = sym[1];
    }
    return { defaultBranch, refs };
  } catch (err) {
    if (err.name === 'AbortError') { const e = new Error(`GitHub did not answer in time (${url})`); e.code = 'ETIMEDOUT'; throw e; }
    throw err;
  } finally { clearTimeout(timer); }
}

async function repoInfo(owner, repo, token) {
  try {
    const r = await api(`/repos/${owner}/${repo}`, { token });
    return { defaultBranch: r.data.default_branch, description: r.data.description || '', private: !!r.data.private, htmlUrl: r.data.html_url };
  } catch (err) {
    // Rate limited (60 an hour without a token): the refs answer the default branch just as well.
    if (err.code !== 'ERATELIMIT' && !(err.status >= 500) && err.code !== 'ETIMEDOUT') throw err;
    const ls = await lsRemote(owner, repo, token);
    if (!ls.defaultBranch) throw err;
    return { defaultBranch: ls.defaultBranch, description: '', private: false, htmlUrl: repoUrl(owner, repo) };
  }
}

// ── Commit feeds (github.com/<owner>/<repo>/commits/<ref>[/<path>].atom) ──
// The web feed is not counted against the API rate limit (60 requests an hour without a token, per IP), so
// the branch head, a commit's date and each folder's last change are read from it first; the API is the
// fallback (a private repository answers the feed with 404 and needs the token anyway).

function decodeXml(s) {
  return String(s).replace(/&(lt|gt|quot|apos|amp|#\d+|#x[0-9a-f]+);/gi, (m, e) => {
    const k = e.toLowerCase();
    if (k[0] === '#') return String.fromCodePoint(k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10));
    return { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[k];
  });
}

/** The newest commit of a feed: { sha, date, message }, null for a feed without entries or a 404. */
async function feedHead(owner, repo, ref, sub = '', { timeout = 30000 } = {}) {
  const seg = (s) => s.split('/').map(encodeURIComponent).join('/');
  const url = `https://github.com/${owner}/${repo}/commits/${seg(ref)}${sub ? `/${seg(sub)}` : ''}.atom`;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await fetch(url, { headers: { 'user-agent': USER_AGENT, accept: 'application/atom+xml' }, signal: ctl.signal });
    if (res.status === 404) return null;
    if (!res.ok) { const e = new Error(`HTTP ${res.status} ${url}`); e.status = res.status; if (res.status === 429) e.code = 'ERATELIMIT'; throw e; }
    const xml = await res.text();
    const entry = /<entry>([\s\S]*?)<\/entry>/.exec(xml);
    if (!entry) return null;
    const sha = (/Commit\/([0-9a-f]{40})/.exec(entry[1]) || [])[1];
    if (!sha) throw new Error(`Unexpected feed answer from ${url}`);
    const date = ((/<updated>([^<]+)<\/updated>/.exec(entry[1]) || [])[1] || '').trim();
    const title = decodeXml(((/<title>([\s\S]*?)<\/title>/.exec(entry[1]) || [])[1] || '').trim());
    return { sha, date, message: title.split('\n')[0].trim() };
  } catch (err) {
    if (err.name === 'AbortError') { const e = new Error(`GitHub did not answer in time (${url})`); e.code = 'ETIMEDOUT'; throw e; }
    throw err;
  } finally { clearTimeout(timer); }
}

/**
 * The commit SHA the branch points at. Without a token Git's refs answer (a conditional API request is free
 * only when authenticated); the "etag" is then `ref:<sha>`, so an unchanged head still reports changed: false.
 */
async function headSha(owner, repo, branch, { token, etag } = {}) {
  if (!token) {
    const ls = await lsRemote(owner, repo, '').catch(() => null);
    const sha = ls && ls.refs[`refs/heads/${branch}`];
    if (sha) {
      const tag = `ref:${sha}`;
      return tag === etag ? { changed: false, etag } : { changed: true, sha, etag: tag };
    }
  }
  const r = await api(`/repos/${owner}/${repo}/commits/${encodeURIComponent(branch)}`, { token, etag: String(etag || '').startsWith('ref:') ? '' : etag, accept: 'application/vnd.github.sha' });
  if (r.status === 304) return { changed: false, etag };
  return { changed: true, sha: String(r.data).trim(), etag: r.etag };
}

/** The commit's date and message (for the "what changed" line). */
async function commitInfo(owner, repo, sha, token) {
  const c0 = await feedHead(owner, repo, sha).catch(() => null);
  if (c0 && c0.sha === sha) return c0;
  const r = await api(`/repos/${owner}/${repo}/commits/${sha}`, { token });
  const c = r.data.commit || {};
  return { sha, date: (c.committer && c.committer.date) || (c.author && c.author.date) || '', message: String(c.message || '').split('\n')[0] };
}

/** The last commit that touched `sub` (for an app's "updated" date). */
async function lastCommitFor(owner, repo, branch, sub, token) {
  try {
    const c = await feedHead(owner, repo, branch, sub);
    if (c || !token) return c;
  } catch (err) {
    if (!token) throw err;
  }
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

module.exports = { parseRepoUrl, repoUrl, folderUrl, api, lsRemote, feedHead, repoInfo, headSha, commitInfo, lastCommitFor, tree, treeViaGit, raw, gitCheckout, tarballCheckout };
