// Package extras — DOM-free model helpers (Architecture.md § Extension: extras):
// online video elements, hyperlink objects (kinds, hrefs, mailto, ScreenTips), the followed-
// hyperlink theme colour. Imported by core/model.js (defaults / normalisation), render/text.js
// and render/render.js, so it must not import model.js (no cycles at load time).

// ───────────── online video ─────────────

export function onlineVideoDefaults() {
  return { w: 640, h: 360, url: '', embed: '', provider: 'other', videoId: '', title: '', poster: null, start: 0, end: null, startMode: 'click', loop: false, muted: false, controls: true, embedHtml: '' };
}

export function normalizeOnlineVideo(e) {
  const d = onlineVideoDefaults();
  for (const k of ['url', 'embed', 'provider', 'videoId', 'title', 'poster', 'start', 'end', 'startMode', 'loop', 'muted', 'controls', 'embedHtml']) if (e[k] === undefined) e[k] = d[k];
  if (!['click', 'auto'].includes(e.startMode)) e.startMode = 'click';
  e.start = Math.max(0, Number(e.start) || 0);
  if (e.end != null) { e.end = Number(e.end); if (!(e.end > e.start)) e.end = null; }
  return e;
}

/** "1:23", "1h2m3s", "83", "83s" → seconds (null when not a time). */
export function parseTime(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? Math.max(0, v) : null;
  const s = String(v).trim();
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  let m = /^(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/.exec(s);
  if (m) return (Number(m[1] || 0) * 3600) + Number(m[2]) * 60 + Number(m[3]);
  m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s?)?$/i.exec(s);
  if (m && (m[1] || m[2] || m[3])) return Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0);
  return null;
}
export function formatTime(sec) {
  if (sec == null || !Number.isFinite(sec)) return '';
  const s = Math.round(sec), hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  return hh ? `${hh}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${mm}:${String(ss).padStart(2, '0')}`;
}

const decodeHtml = (s) => String(s).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

/**
 * A video address or embed code → { url, embed, provider, videoId, start, end, embedHtml } or null.
 * YouTube (watch, youtu.be, shorts, embed, live, nocookie), Vimeo (vimeo.com/<id>, player.vimeo.com),
 * Dailymotion, any other http(s) address (used as the embed source as is) and <iframe> code.
 */
export function parseVideoInput(input) {
  let s = String(input || '').trim();
  if (!s) return null;
  let embedHtml = '';
  if (/<iframe[\s>]/i.test(s)) {
    const m = /\ssrc\s*=\s*(["'])(.*?)\1/i.exec(s) || /\ssrc\s*=\s*([^\s>]+)/i.exec(s);
    if (!m) return null;
    embedHtml = s;
    s = decodeHtml(m[2] ?? m[1]);
  }
  if (s.startsWith('//')) s = `https:${s}`;
  if (!/^https?:\/\//i.test(s)) {
    if (/^[\w-]+(\.[\w-]+)+(\/|$)/.test(s)) s = `https://${s}`;
    else return null;
  }
  let u;
  try { u = new URL(s); } catch { return null; }
  const host = u.hostname.replace(/^www\.|^m\./, '').toLowerCase();
  const out = { url: s, embed: s, provider: 'other', videoId: '', start: 0, end: null, embedHtml };
  const t = parseTime(u.searchParams.get('t') || u.searchParams.get('start') || (u.hash.match(/t=([\dhms:.]+)/)?.[1]) || '');
  if (t != null) out.start = t;
  const end = parseTime(u.searchParams.get('end') || '');
  if (end != null && end > out.start) out.end = end;
  let id = '';
  if (host === 'youtu.be') id = u.pathname.split('/')[1] || '';
  else if (/(^|\.)youtube(-nocookie)?\.com$/.test(host)) {
    const p = u.pathname.split('/').filter(Boolean);
    if (p[0] === 'watch') id = u.searchParams.get('v') || '';
    else if (['embed', 'shorts', 'live', 'v', 'e'].includes(p[0])) id = p[1] || '';
    else id = u.searchParams.get('v') || '';
  }
  if (id && /^[\w-]{6,20}$/.test(id)) {
    out.provider = 'youtube'; out.videoId = id;
    out.url = `https://www.youtube.com/watch?v=${id}`;
    out.embed = `https://www.youtube.com/embed/${id}`;
    return out;
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const m = /(?:^|\/)(\d{5,12})(?:\/([0-9a-f]{6,}))?/.exec(u.pathname);
    if (m) {
      out.provider = 'vimeo'; out.videoId = m[1];
      const hash = m[2] || u.searchParams.get('h') || '';
      out.url = `https://vimeo.com/${m[1]}${hash ? `/${hash}` : ''}`;
      out.embed = `https://player.vimeo.com/video/${m[1]}${hash ? `?h=${hash}` : ''}`;
      return out;
    }
  }
  if (host === 'dailymotion.com' || host === 'dai.ly') {
    const m = host === 'dai.ly' ? /^\/([\w]+)/.exec(u.pathname) : /\/(?:embed\/)?video\/([\w]+)/.exec(u.pathname);
    if (m) {
      out.provider = 'dailymotion'; out.videoId = m[1];
      out.url = `https://www.dailymotion.com/video/${m[1]}`;
      out.embed = `https://www.dailymotion.com/embed/video/${m[1]}`;
      return out;
    }
  }
  return out;
}

/** The iframe source for playing: start / end / autoplay / loop / mute per provider. */
export function embedSrc(e, { autoplay = true } = {}) {
  const st = Math.floor(e.start || 0), en = e.end != null ? Math.ceil(e.end) : null;
  let u;
  try { u = new URL(e.embed || e.url); } catch { return ''; }
  const set = (k, v) => u.searchParams.set(k, String(v));
  if (e.provider === 'youtube') {
    if (st) set('start', st);
    if (en) set('end', en);
    set('autoplay', autoplay ? 1 : 0);
    set('rel', 0); set('playsinline', 1);
    if (e.muted) set('mute', 1);
    if (e.loop) { set('loop', 1); set('playlist', e.videoId); }
    if (e.controls === false) set('controls', 0);
    return u.href;
  }
  if (e.provider === 'vimeo') {
    set('autoplay', autoplay ? 1 : 0);
    if (e.muted) set('muted', 1);
    if (e.loop) set('loop', 1);
    if (e.controls === false) set('controls', 0);
    let href = u.href;
    if (st) href += `#t=${st}s`;
    return href;
  }
  if (e.provider === 'dailymotion') {
    set('autoplay', autoplay ? 1 : 0);
    if (st) set('start', st);
    if (e.muted) set('mute', 1);
    return u.href;
  }
  return u.href;
}

/** Thumbnail candidates (in order of preference) for the poster frame. */
export function thumbnailUrls(e) {
  if (e.provider === 'youtube' && e.videoId) return ['maxresdefault', 'hqdefault', 'mqdefault', '0'].map((n) => `https://i.ytimg.com/vi/${e.videoId}/${n}.jpg`);
  if (e.provider === 'dailymotion' && e.videoId) return [`https://www.dailymotion.com/thumbnail/video/${e.videoId}`];
  return [];
}
/** oEmbed endpoint (JSON with thumbnail_url and title), if the provider has one. */
export function oembedUrl(e) {
  if (e.provider === 'vimeo') return `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(e.url)}&width=1280`;
  if (e.provider === 'youtube') return `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(e.url)}`;
  return '';
}

// ───────────── hyperlinks ─────────────

/** Kinds of `link` objects (element `link`, run `link` objects, Action Settings). */
export const LINK_KINDS = ['url', 'email', 'file', 'slide', 'first', 'last', 'next', 'prev', 'customShow', 'newDoc', 'end', 'lastViewed'];

/** A run link (string url or object) or element link → normalised object, or null. */
export function linkObject(l) {
  if (!l) return null;
  if (typeof l === 'string') return /^mailto:/i.test(l) ? { kind: 'url', url: l } : { kind: 'url', url: l };
  if (typeof l === 'object' && l.kind) return l;
  return null;
}

/** mailto:a@b.c?subject=… → { address, subject } (null for other urls). */
export function parseMailto(url) {
  const m = /^mailto:([^?]*)(?:\?(.*))?$/i.exec(String(url || '').trim());
  if (!m) return null;
  let subject = '';
  for (const part of (m[2] || '').split('&')) {
    const [k, v = ''] = part.split('=');
    if (k.toLowerCase() === 'subject') { try { subject = decodeURIComponent(v.replace(/\+/g, ' ')); } catch { subject = v; } }
  }
  let address = m[1];
  try { address = decodeURIComponent(address); } catch { /* */ }
  return { address, subject };
}
export function buildMailto(address, subject = '') {
  const a = String(address || '').trim().replace(/^mailto:/i, '');
  return `mailto:${a}${subject ? `?subject=${encodeURIComponent(subject)}` : ''}`;
}

/** A local path or file: url? (not http, mailto, …) */
export function isFilePath(s) {
  const v = String(s || '').trim();
  if (!v) return false;
  if (/^file:/i.test(v)) return true;
  if (/^[a-z]:[\\/]/i.test(v) || v.startsWith('\\\\') || v.startsWith('/')) return true;
  if (/^[a-z][\w+.-]*:/i.test(v)) return false;
  return /[\\/]|\.\w{1,5}$/.test(v);
}
/** What the user typed in "Address" → url (adds https:// to bare host names, mailto for e-mail). */
export function normalizeAddress(s) {
  const v = String(s || '').trim();
  if (!v) return '';
  if (/^[a-z][\w+.-]*:/i.test(v) && !/^[a-z]:[\\/]/i.test(v)) return v;
  if (/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(v)) return `mailto:${v}`;
  if (/^www\.|^[\w-]+(\.[\w-]+)+(\/|$)/i.test(v) && !/\.(spch|myspeech|pptx?|ppsx|potx|odp|docx?|xlsx?|pdf|txt|png|jpe?g|gif|mp4|mp3)$/i.test(v)) return `https://${v}`;
  return v;
}

/** A link → the string kept in data-href (show engine / editor); objects keep their JSON in data-link. */
export function linkHref(l) {
  const o = linkObject(l);
  if (!o) return '';
  if (o.kind === 'url') return o.url || '';
  if (o.kind === 'file') return o.path || '';
  if (o.kind === 'slide') return `#slide:${o.slide || ''}`;
  if (o.kind === 'customShow') return `#show:${o.show || ''}`;
  return `#${o.kind}`;
}

/** The followed-hyperlink colour of a theme: `colors.folLink`, else one derived from the link colour. */
export function followedColor(theme) {
  const c = theme?.colors || {};
  if (c.folLink) return c.folLink;
  const dark = luminance(c.bg || '#ffffff') < 0.4;
  return mix(c.link || '#0563c1', dark ? '#d8b4fe' : '#954f72', 0.65);
}
function hex3(c) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})/i.exec(String(c || ''));
  if (!m) return [0, 0, 0];
  const s = m[1].length === 3 ? m[1].split('').map((x) => x + x).join('') : m[1];
  return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16));
}
function luminance(c) { const [r, g, b] = hex3(c); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; }
function mix(a, b, k) {
  const x = hex3(a), y = hex3(b);
  return `#${x.map((v, i) => Math.round(v * (1 - k) + y[i] * k).toString(16).padStart(2, '0')).join('')}`;
}

/** Inline-link anchor of a run (render/text.js): theme hyperlink colour + underline, ScreenTip as title. */
export function linkAnchorAttrs(link, theme, esc) {
  const o = linkObject(link);
  if (!o) return '';
  const href = linkHref(o);
  const color = theme?.colors?.link || '#0563c1';
  const obj = typeof link === 'object' ? ` data-link="${esc(JSON.stringify(link))}"` : '';
  const tip = o.tip ? ` title="${esc(o.tip)}"` : (o.kind === 'url' || o.kind === 'file' ? ` title="${esc(href)}"` : '');
  return `class="tl" data-href="${esc(href)}"${obj}${tip} data-fol="${esc(followedColor(theme))}" style="color:${esc(color)};text-decoration:underline;text-decoration-color:currentColor"`;
}

/** Extension defaults on a whole document (called at the end of normalizeDoc). */
export function normalizeExtrasDoc(d) {
  const visit = (list) => { for (const e of list || []) { if (e.type === 'onlineVideo') normalizeOnlineVideo(e); if (e.type === 'group') visit(e.children); } };
  for (const s of d.slides || []) visit(s.elements);
  visit(d.master?.elements);
  return d;
}
