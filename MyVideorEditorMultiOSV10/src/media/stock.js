// Free online media: pictures, videos and music under free licenses, searched through two public
// catalogues that need no key and allow cross-origin requests.
//
// - Pictures and music: the open catalogue at api.openverse.org (anonymous: 100 requests a minute,
//   1000 a day). Only licenses that allow changes (a video is a derived work), and only from sites
//   whose files allow cross-origin downloads (see SOURCES).
// - Videos (and pictures when the catalogue above does not answer): the media repository's API at
//   commons.wikimedia.org. Its own WebM (VP9) versions are used: they play and export everywhere.
//
// Every item carries its credit (creator, license, link), which the project keeps (media.credit).
// The hosts here are also listed in the desktop app's content security policy (tauri.conf.json).
import { siteOf } from '../domain/credits.js';

export const STOCK_KINDS = ['image', 'video', 'audio'];
const CATALOGUE = 'https://api.openverse.org/v1';
const REPOSITORY = 'https://commons.wikimedia.org/w/api.php';
// The catalogue's source ids of sites whose files the page can download (cross-origin allowed):
// two for pictures, three for music.
const SOURCES = { image: 'flickr,wikimedia', audio: 'freesound,jamendo,wikimedia_audio' };
// Anonymous catalogue requests may ask for at most 20 a page; 18 fills six rows of three.
export const PAGE_SIZE = 18;
/** Larger downloads are refused (a project is not the place for a 1 GB film). */
export const MAX_DOWNLOAD = 300 * 1024 * 1024;

/** An error with a code the UI turns into a message: offline, busy, rateLimit, failed, tooLarge. */
const failure = (code, detail = '') => Object.assign(new Error(detail || code), { code: `stock.${code}` });

const plainText = (html) => String(html ?? '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();

/** "CC BY-SA 2.0", "CC0 1.0", "Public domain". */
export function licenseName(code, version = '') {
  const c = String(code ?? '').toLowerCase();
  if (!c) return '';
  if (c === 'cc0') return `CC0${version ? ` ${version}` : ''}`;
  if (c === 'pdm') return 'Public Domain Mark';
  return `CC ${c.toUpperCase()}${version ? ` ${version}` : ''}`;
}

const extensionOf = (url, mime = '') => {
  const fromUrl = String(url ?? '').split(/[?#]/)[0].split('/').pop().split('.').pop().toLowerCase();
  if (/^[a-z0-9]{2,5}$/.test(fromUrl) && fromUrl !== 'php') return fromUrl === 'jpeg' ? 'jpg' : fromUrl;
  return { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'audio/mpeg': 'mp3', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'video/webm': 'webm' }[mime] ?? '';
};

/** A file name for an item: its title, made safe, with the file's extension. */
export function fileNameOf(item) {
  const base = String(item.title || 'media').replace(/^File:/i, '').replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[<>:"/\\|?*\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'media';
  const ext = item.ext || extensionOf(item.url) || (item.kind === 'audio' ? 'mp3' : item.kind === 'video' ? 'webm' : 'jpg');
  return `${base}.${ext}`;
}

// ───────────────────────── the catalogue (pictures, music)

export function catalogueUrl(kind, query, page = 1) {
  const params = new URLSearchParams({ q: query, page: String(page), page_size: String(PAGE_SIZE), license_type: 'modification', source: SOURCES[kind], mature: 'false' });
  return `${CATALOGUE}/${kind === 'audio' ? 'audio' : 'images'}/?${params}`;
}

/** Items of a catalogue answer. */
export function fromCatalogue(kind, json) {
  return (json?.results ?? []).filter((r) => r?.url && /^https:\/\//.test(r.url)).map((r) => ({
    id: `ov:${r.id}`,
    kind,
    title: plainText(r.title) || 'Untitled',
    url: r.url,
    ext: extensionOf(r.url, r.filetype ? `${kind === 'audio' ? 'audio' : 'image'}/${r.filetype}` : '') || (kind === 'audio' ? 'mp3' : 'jpg'),
    thumb: kind === 'image' ? r.thumbnail || '' : '',
    preview: kind === 'audio' ? r.url : '',
    width: r.width ?? 0,
    height: r.height ?? 0,
    duration: r.duration ? r.duration / 1000 : 0,
    size: r.filesize ?? 0,
    credit: {
      title: plainText(r.title), creator: plainText(r.creator), creatorUrl: r.creator_url ?? '', license: licenseName(r.license, r.license_version), licenseUrl: r.license_url ?? '',
      source: siteOf(r.foreign_landing_url || r.url), url: r.foreign_landing_url ?? '',
    },
  }));
}

// ───────────────────────── the media repository (videos, pictures)

export function repositoryUrl(kind, query, page = 1) {
  const video = kind === 'video';
  const p = video ? 'vi' : 'ii';
  const params = new URLSearchParams({
    action: 'query', format: 'json', formatversion: '2', origin: '*', generator: 'search',
    gsrsearch: `${query} filetype:${video ? 'video' : 'bitmap'}`, gsrnamespace: '6', gsrlimit: String(PAGE_SIZE), gsroffset: String((page - 1) * PAGE_SIZE),
    prop: video ? 'videoinfo' : 'imageinfo', [`${p}prop`]: `url|size|mime|extmetadata${video ? '|derivatives' : ''}`, [`${p}urlwidth`]: '320',
    [`${p}extmetadatafilter`]: 'LicenseShortName|LicenseUrl|Artist|ObjectName',
  });
  return `${REPOSITORY}?${params}`;
}

/** The version of a video to download: the repository's own VP9 WebM, 720p if there is one. */
export function pickDerivative(info) {
  const list = (info?.derivatives ?? []).filter((d) => /vp9\.webm$/.test(d.transcodekey ?? '') && /^https:\/\//.test(d.src ?? ''));
  const rank = (d) => {
    const h = d.height ?? 0;
    return h === 720 ? 0 : h === 480 ? 1 : h === 1080 ? 2 : h < 480 ? 4 - h / 1000 : 3;
  };
  list.sort((a, b) => rank(a) - rank(b));
  if (list[0]) return { url: list[0].src, width: list[0].width ?? 0, height: list[0].height ?? 0, size: Math.round(((list[0].bandwidth ?? 0) * (info.duration ?? 0)) / 8) };
  if (info?.mime === 'video/webm' && info.url) return { url: info.url, width: info.width ?? 0, height: info.height ?? 0, size: info.size ?? 0 };
  return null;
}

/** Items of a repository answer. */
export function fromRepository(kind, json) {
  const pages = [...(json?.query?.pages ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  const items = [];
  for (const page of pages) {
    const info = (kind === 'video' ? page.videoinfo : page.imageinfo)?.[0];
    if (!info?.url) continue;
    const meta = info.extmetadata ?? {};
    const title = plainText(meta.ObjectName?.value) || String(page.title ?? '').replace(/^File:/, '').replace(/\.[a-z0-9]+$/i, '');
    let file = { url: info.url, width: info.width ?? 0, height: info.height ?? 0, size: info.size ?? 0 };
    if (kind === 'video') {
      file = pickDerivative(info);
      if (!file) continue;
    } else if (!/^image\/(jpeg|png|webp|gif)$/.test(info.mime ?? '')) continue;
    items.push({
      id: `wm:${page.pageid}`,
      kind,
      title,
      url: file.url,
      ext: extensionOf(file.url, kind === 'video' ? 'video/webm' : info.mime),
      thumb: info.thumburl ?? '',
      preview: '',
      width: file.width,
      height: file.height,
      duration: info.duration ?? 0,
      size: file.size,
      credit: {
        title, creator: plainText(meta.Artist?.value), creatorUrl: '', license: plainText(meta.LicenseShortName?.value), licenseUrl: /^https?:/.test(meta.LicenseUrl?.value ?? '') ? meta.LicenseUrl.value : '',
        source: 'commons.wikimedia.org', url: info.descriptionurl ?? '',
      },
    });
  }
  return items;
}

// ───────────────────────── requests

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function getJson(url, { fetch = globalThis.fetch, signal } = {}) {
  if (globalThis.navigator?.onLine === false) throw failure('offline');
  let response;
  try {
    response = await fetch(url, { signal, headers: { Accept: 'application/json' }, credentials: 'omit', referrerPolicy: 'no-referrer' });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw failure(globalThis.navigator?.onLine === false ? 'offline' : 'failed', error?.message);
  }
  if (response.status === 429) throw failure('rateLimit');
  if (!response.ok) throw failure('failed', `HTTP ${response.status}`);
  const json = await response.json();
  if (json?.error) throw failure(/busy|lag|ratelimit/i.test(json.error.code ?? '') ? 'busy' : 'failed', json.error.info ?? json.error.code);
  return json;
}

async function repositoryJson(url, options) {
  // The repository's search often says "too busy" for a moment: try again twice.
  for (let attempt = 0; ; attempt++) {
    try {
      return await getJson(url, options);
    } catch (error) {
      if (error?.code !== 'stock.busy' || attempt >= 2) throw error;
      await wait(700 * (attempt + 1));
    }
  }
}

/**
 * Searches free media of `kind` ('image', 'video', 'audio'). Returns { items, more } (more: there is a
 * next page). Throws an error with `code` 'stock.offline' | 'stock.busy' | 'stock.rateLimit' | 'stock.failed'.
 */
export async function searchStock(kind, query, { page = 1, fetch = globalThis.fetch, signal } = {}) {
  const q = String(query ?? '').trim();
  if (!q) return { items: [], more: false };
  if (kind === 'video') {
    const json = await repositoryJson(repositoryUrl('video', q, page), { fetch, signal });
    return { items: fromRepository('video', json), more: Boolean(json?.continue) };
  }
  try {
    const json = await getJson(catalogueUrl(kind, q, page), { fetch, signal });
    return { items: fromCatalogue(kind, json), more: (json?.page_count ?? 0) > page };
  } catch (error) {
    // Pictures have a second source when the catalogue is limited or down.
    if (kind !== 'image' || error?.name === 'AbortError' || error?.code === 'stock.offline') throw error;
    const json = await repositoryJson(repositoryUrl('image', q, page), { fetch, signal });
    return { items: fromRepository('image', json), more: Boolean(json?.continue) };
  }
}

/** Downloads an item's file as a Blob (with its type). */
export async function downloadStock(item, { fetch = globalThis.fetch, signal, onProgress } = {}) {
  if (item.size > MAX_DOWNLOAD) throw failure('tooLarge');
  if (globalThis.navigator?.onLine === false) throw failure('offline');
  let response;
  try {
    response = await fetch(item.url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw failure(globalThis.navigator?.onLine === false ? 'offline' : 'failed', error?.message);
  }
  if (response.status === 429) throw failure('rateLimit');
  if (!response.ok) throw failure('failed', `HTTP ${response.status}`);
  const total = Number(response.headers.get('content-length')) || item.size || 0;
  if (total > MAX_DOWNLOAD) throw failure('tooLarge');
  const type = response.headers.get('content-type')?.split(';')[0] ?? '';
  if (!response.body?.getReader) return new Blob([await response.arrayBuffer()], { type });
  const reader = response.body.getReader();
  const parts = [];
  let done = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    parts.push(chunk.value);
    done += chunk.value.byteLength;
    if (done > MAX_DOWNLOAD) { reader.cancel().catch(() => {}); throw failure('tooLarge'); }
    onProgress?.(done, total);
  }
  return new Blob(parts, { type });
}
