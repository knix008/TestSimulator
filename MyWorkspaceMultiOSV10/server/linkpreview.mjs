// Bookmark cards: the title, description and picture of a web page, read by the service (a page in the
// program cannot read other sites itself). Only public addresses are read: a name that points into this
// computer or the local network is refused, at every redirect, so a card cannot be used to look inside.
// The web clipper reads whole pages the same way, and database automations post their webhooks only to
// public addresses too.

import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { clipArticle } from '../src/domain/clip.js';

const TIMEOUT_MS = 6000;
const MAX_BYTES = 512 * 1024;
const CLIP_BYTES = 3 * 1024 * 1024;
const CLIP_TIMEOUT_MS = 15000;
const MAX_REDIRECTS = 3;

/** True for addresses inside this computer or a private network (IPv4 and IPv6). */
export function privateAddress(address) {
  const ip = String(address || '').replace(/^\[|\]$/g, '').toLowerCase();
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  if (isIP(ip) === 6) {
    if (ip === '::' || ip === '::1') return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
    if (mapped) return privateAddress(mapped[1]);
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(ip);
  }
  return true;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
function decode(text) {
  return String(text || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, name) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : match;
    }
    return ENTITIES[name.toLowerCase()] ?? match;
  }).replace(/\s+/g, ' ').trim();
}

/** The title, description and picture a page's HTML gives (Open Graph first, then the plain tags). */
export function pageMeta(html, base) {
  const head = String(html || '').slice(0, MAX_BYTES);
  const metas = [...head.matchAll(/<meta\b[^>]*>/gi)].map((match) => {
    const attrs = {};
    for (const part of match[0].matchAll(/([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/g)) attrs[part[1].toLowerCase()] = part[3] ?? part[4] ?? part[5] ?? '';
    return attrs;
  });
  const meta = (...names) => {
    for (const name of names) {
      const found = metas.find((item) => String(item.property || item.name || '').toLowerCase() === name);
      if (found?.content) return decode(found.content);
    }
    return '';
  };
  const titleTag = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1] || '';
  const title = meta('og:title', 'twitter:title') || decode(titleTag);
  const description = meta('og:description', 'twitter:description', 'description');
  let image = meta('og:image', 'og:image:url', 'twitter:image');
  try { image = image ? new URL(image, base).href : ''; } catch { image = ''; }
  if (!/^https?:/i.test(image)) image = '';
  return { title: title.slice(0, 200), description: description.slice(0, 400), image };
}

async function publicTarget(url) {
  if (!/^https?:$/.test(url.protocol)) throw new Error('url-invalid');
  if (url.username || url.password) throw new Error('url-invalid');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  if (!addresses.length || addresses.some((item) => privateAddress(item.address))) throw new Error('url-private');
}

/**
 * Reads a public page (following at most MAX_REDIRECTS redirects, each checked) and returns
 * { url, type, html } — html is '' when the answer is not HTML. At most maxBytes are read.
 */
async function readPublic(address, { fetchImpl = fetch, check = publicTarget, maxBytes = MAX_BYTES, timeout = TIMEOUT_MS, agent = 'link preview' } = {}) {
  let url;
  try { url = new URL(String(address || '').trim()); } catch { throw new Error('url-invalid'); }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    let response;
    for (let hop = 0; ; hop += 1) {
      await check(url);
      response = await fetchImpl(url.href, { redirect: 'manual', signal: controller.signal, headers: { 'user-agent': `Mozilla/5.0 (${agent})`, accept: 'text/html,application/xhtml+xml' } });
      const next = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && next) {
        if (hop >= MAX_REDIRECTS) throw new Error('url-unreachable');
        url = new URL(next, url);
        continue;
      }
      break;
    }
    if (!response.ok) throw new Error('url-unreachable');
    const type = response.headers.get('content-type') || '';
    if (!/html|xml/i.test(type)) return { url: url.href, type, html: '' };
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    while (size < maxBytes) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.length;
    }
    reader.cancel().catch(() => {});
    const bytes = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
    const charset = /charset=([\w-]+)/i.exec(type)?.[1] || /<meta[^>]+charset=["']?([\w-]+)/i.exec(bytes.subarray(0, 4096).toString('latin1'))?.[1] || 'utf-8';
    let html;
    try { html = new TextDecoder(charset.toLowerCase()).decode(bytes); } catch { html = bytes.toString('utf8'); }
    return { url: url.href, type, html };
  } catch (error) {
    if (['url-invalid', 'url-private', 'url-unreachable'].includes(error?.message)) throw error;
    throw new Error('url-unreachable');
  } finally {
    clearTimeout(timer);
  }
}

/** Reads a public page and returns { url, title, description, image }. */
export async function linkPreview(address, options = {}) {
  // The head is all a card needs.
  const { url, type, html } = await readPublic(address, options);
  if (!html) return { url, title: '', description: '', image: /^image\//i.test(type) ? url : '' };
  return { url, ...pageMeta(html, url) };
}

/** A public web page's article as Markdown (the web clipper): { url, title, markdown, description, image, site }. */
export async function clipPage(address, { english = false, ...options } = {}) {
  const { url, html } = await readPublic(address, { maxBytes: CLIP_BYTES, timeout: CLIP_TIMEOUT_MS, agent: 'web clipper', ...options });
  if (!html) throw new Error('clip-not-html');
  return { url, ...clipArticle(html, url, { english }) };
}

/**
 * Sends a database automation's webhook: a POST of JSON to a public address (never into this computer or the
 * local network, and no redirects, which could lead there). Returns the answer's status.
 */
export async function postWebhook(address, payload, { fetchImpl = fetch, check = publicTarget } = {}) {
  let url;
  try { url = new URL(String(address || '').trim()); } catch { throw new Error('url-invalid'); }
  await check(url);
  try {
    const response = await fetchImpl(url.href, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { 'content-type': 'application/json', 'user-agent': 'MyWorkspace automation' },
      body: JSON.stringify(payload ?? {}),
    });
    return { status: response.status };
  } catch {
    throw new Error('url-unreachable');
  }
}
