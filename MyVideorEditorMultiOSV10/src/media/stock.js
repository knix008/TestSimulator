// Free online media: pictures, drawings, icons, videos, music and sound effects under free licenses,
// searched through public catalogues that need no key and allow cross-origin requests.
//
// - Pictures and music: the open catalogue at api.openverse.org (anonymous: 100 requests a minute,
//   1000 a day). Only licenses that allow changes (a video is a derived work), and only from sites
//   whose files allow cross-origin downloads (see SOURCES).
// - Videos (and pictures when the catalogue above does not answer): the media repository's API at
//   commons.wikimedia.org. Its own WebM (VP9) versions are used: they play and export everywhere.
//
// - Icons: the open icon collections at api.iconify.design, each under its own license.
// - With a key of the user's own (free of charge), two large photo and video libraries: PROVIDERS.
//
// Every item carries its credit (creator, license, link), which the project keeps (media.credit).
// The hosts here are also listed in the desktop app's content security policy (tauri.conf.json).
import { siteOf } from '../domain/credits.js';

export const STOCK_KINDS = ['image', 'illustration', 'icon', 'video', 'audio', 'sound'];
/** What an item of a search becomes in a project. */
export const MEDIA_KIND = { image: 'image', illustration: 'image', icon: 'image', video: 'video', audio: 'audio', sound: 'audio' };
const CATALOGUE = 'https://api.openverse.org/v1';
const REPOSITORY = 'https://commons.wikimedia.org/w/api.php';
// The catalogue's source ids of sites whose files the page can download (cross-origin allowed):
// two for pictures, three for music.
const SOURCES = { image: 'flickr,wikimedia', illustration: 'flickr,wikimedia', audio: 'freesound,jamendo,wikimedia_audio', sound: 'freesound' };
const ICONS = 'https://api.iconify.design';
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
  if (kind === 'illustration') params.set('category', 'illustration');
  if (kind === 'sound') params.set('length', 'shortest,short');
  return `${CATALOGUE}/${MEDIA_KIND[kind] === 'audio' ? 'audio' : 'images'}/?${params}`;
}

/** Items of a catalogue answer. */
export function fromCatalogue(wanted, json) {
  const kind = MEDIA_KIND[wanted];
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

// ───────────────────────── icons

export function iconsUrl(query, page = 1) { return `${ICONS}/search?${new URLSearchParams({ query, limit: String(PAGE_SIZE * 2), start: String((page - 1) * PAGE_SIZE * 2) })}`; }

/** Items of an icon search. One-colour icons take the colour given to iconColour(). */
export function fromIcons(json) {
  return (json?.icons ?? []).flatMap((id) => {
    const [set, name] = String(id).split(':');
    if (!/^[a-z0-9-]+$/.test(set) || !/^[a-z0-9-]+$/.test(name ?? '')) return [];
    const of = json.collections?.[set] ?? {};
    const url = `${ICONS}/${set}/${name}.svg?height=1024`;
    const title = name.replace(/-/g, ' ');
    return [{
      id: `ic:${id}`, kind: 'image', title, url, ext: 'svg', plain: !of.palette, thumb: `${ICONS}/${set}/${name}.svg?height=64${of.palette ? '' : '&color=%2364748b'}`, preview: '', width: 0, height: 0, duration: 0, size: 0,
      credit: { title, creator: plainText(of.author?.name), creatorUrl: of.author?.url ?? '', license: plainText(of.license?.title), licenseUrl: of.license?.url ?? '', source: of.name ?? set, url: `https://icon-sets.iconify.design/${set}/` },
    }];
  });
}
/** The address of an icon in a colour (icons of several colours keep theirs). */
export const iconColour = (item, colour) => (item.plain ? { ...item, url: `${item.url}&color=${encodeURIComponent(colour)}` } : item);

// ───────────────────────── libraries that ask for a key of the user's own

const pager = (total, page) => Number(total) > page * PAGE_SIZE;
export const PROVIDERS = {
  pexels: {
    name: 'Pexels', site: 'https://www.pexels.com/api/', kinds: ['image', 'video'],
    request: (kind, query, page, key) => ({ url: `https://api.pexels.com/${kind === 'video' ? 'videos' : 'v1'}/search?${new URLSearchParams({ query, page: String(page), per_page: String(PAGE_SIZE) })}`, headers: { Authorization: key } }),
    read(kind, json, page) {
      const credit = (title, creator, creatorUrl, url) => ({ title, creator, creatorUrl, license: 'Pexels License', licenseUrl: 'https://www.pexels.com/license/', source: 'pexels.com', url });
      const items = kind === 'video'
        ? (json?.videos ?? []).flatMap((v) => {
          const files = (v.video_files ?? []).filter((f) => f.file_type === 'video/mp4' && f.link);
          // Full HD if there is one, else the nearest to it.
          const file = files.sort((a, b) => Math.abs((a.height ?? 0) - 1080) - Math.abs((b.height ?? 0) - 1080))[0];
          const title = decodeURIComponent(String(v.url ?? '').replace(/\/$/, '').split('/').pop().replace(/-\d+$/, '').replace(/-/g, ' ')) || 'Video';
          return file ? [{ id: `px:${v.id}`, kind: 'video', title, url: file.link, ext: 'mp4', thumb: v.image ?? '', preview: '', width: file.width ?? 0, height: file.height ?? 0, duration: v.duration ?? 0, size: file.size ?? 0, credit: credit(title, v.user?.name ?? '', v.user?.url ?? '', v.url ?? '') }] : [];
        })
        : (json?.photos ?? []).filter((p) => p.src?.original).map((p) => ({ id: `px:${p.id}`, kind: 'image', title: plainText(p.alt) || 'Photo', url: p.src.large2x ?? p.src.original, ext: 'jpg', thumb: p.src.medium ?? '', preview: '', width: p.width ?? 0, height: p.height ?? 0, duration: 0, size: 0, credit: credit(plainText(p.alt), p.photographer ?? '', p.photographer_url ?? '', p.url ?? '') }));
      return { items, more: pager(json?.total_results, page) };
    },
  },
  pixabay: {
    name: 'Pixabay', site: 'https://pixabay.com/api/docs/', kinds: ['image', 'illustration', 'video'],
    request: (kind, query, page, key) => ({ url: `https://pixabay.com/api/${kind === 'video' ? 'videos/' : ''}?${new URLSearchParams({ key, q: query.slice(0, 100), page: String(page), per_page: String(PAGE_SIZE), safesearch: 'true', ...(kind === 'video' ? {} : { image_type: kind === 'illustration' ? 'illustration' : 'photo' }) })}`, headers: {} }),
    read(kind, json, page) {
      const items = (json?.hits ?? []).flatMap((h) => {
        const title = String(h.tags ?? '').split(',').slice(0, 3).join(', ') || 'Pixabay';
        const base = { id: `pb:${h.id}`, title, preview: '', credit: { title, creator: h.user ?? '', creatorUrl: '', license: 'Pixabay Content License', licenseUrl: 'https://pixabay.com/service/license-summary/', source: 'pixabay.com', url: h.pageURL ?? '' } };
        if (kind !== 'video') return h.largeImageURL ? [{ ...base, kind: 'image', url: h.largeImageURL, ext: extensionOf(h.largeImageURL) || 'jpg', thumb: h.webformatURL ?? h.previewURL ?? '', width: h.imageWidth ?? 0, height: h.imageHeight ?? 0, duration: 0, size: 0 }] : [];
        const file = ['large', 'medium', 'small', 'tiny'].map((s) => h.videos?.[s]).filter((f) => f?.url).sort((a, b) => Math.abs(a.height - 1080) - Math.abs(b.height - 1080))[0];
        return file ? [{ ...base, kind: 'video', url: file.url, ext: 'mp4', thumb: file.thumbnail ?? '', width: file.width ?? 0, height: file.height ?? 0, duration: h.duration ?? 0, size: file.size ?? 0 }] : [];
      });
      return { items, more: pager(json?.totalHits, page) };
    },
  },
};

// ───────────────────────── requests

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function getJson(url, { fetch = globalThis.fetch, signal, headers = {} } = {}) {
  if (globalThis.navigator?.onLine === false) throw failure('offline');
  let response;
  try {
    response = await fetch(url, { signal, headers: { Accept: 'application/json', ...headers }, credentials: 'omit', referrerPolicy: 'no-referrer' });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw failure(globalThis.navigator?.onLine === false ? 'offline' : 'failed', error?.message);
  }
  if (response.status === 429) throw failure('rateLimit');
  if (response.status === 401 || response.status === 403) throw failure('badKey');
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
 * Searches free media of `kind` (STOCK_KINDS), in the open collections or in a library of PROVIDERS with the
 * user's `key`. Returns { items, more } (more: there is a
 * next page). Throws an error with `code` 'stock.offline' | 'stock.busy' | 'stock.rateLimit' | 'stock.failed'.
 */
export async function searchStock(kind, query, { page = 1, fetch = globalThis.fetch, signal, source = 'open', key = '' } = {}) {
  const q = String(query ?? '').trim();
  if (!q) return { items: [], more: false };
  const provider = PROVIDERS[source];
  if (provider?.kinds.includes(kind)) {
    const { url, headers } = provider.request(kind, q, page, key);
    // One of them answers "400" to a wrong key.
    const json = await getJson(url, { fetch, signal, headers }).catch((error) => { throw source === 'pixabay' && /HTTP 400/.test(error?.message) ? failure('badKey') : error; });
    return provider.read(kind, json, page);
  }
  if (kind === 'icon') {
    const json = await getJson(iconsUrl(q, page), { fetch, signal });
    const items = fromIcons(json);
    return { items, more: items.length >= PAGE_SIZE * 2 };
  }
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
