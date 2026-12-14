// Chat pictures: a file sent in the chat whose name says it is a picture (PNG, JPEG, GIF, WebP, BMP, AVIF;
// at most 16 MB) shows as a preview in the chat, and large on a click. The bytes come from the meeting
// server like any chat file (desktop: the meet_file_bytes command; browser: /files/<id>?token=…), and are
// shown from a blob of the picture's type (the server sends every file as application/octet-stream).
import { host, isDesktop } from '../platform/api.js';
import { t, formatBytes } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml as h } from '../ui/dom.js';
import { openPopup } from '../ui/popups.js';

const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', avif: 'image/avif' };
export const PREVIEW_MAX = 16 * 1048576;

const typeOf = (name) => TYPES[String(name ?? '').split('.').pop().toLowerCase()] ?? '';

/** Whether a chat file shows as a picture. */
export const isImage = (file) => Boolean(file?.id && typeOf(file.name) && Number(file.size ?? 0) <= PREVIEW_MAX);

/** Picture addresses by file id: a blob URL, a pending load, or false (it could not be loaded). */
const urls = new Map();

async function load(file, token) {
  let bytes;
  if (isDesktop()) bytes = await host('meet_file_bytes', { id: file.id, token });
  else {
    const r = await fetch(`/files/${encodeURIComponent(file.id)}?token=${encodeURIComponent(token)}`);
    if (!r.ok) throw new Error(`http.${r.status}`);
    bytes = await r.arrayBuffer();
  }
  return URL.createObjectURL(new Blob([bytes], { type: typeOf(file.name) }));
}

/**
 * The picture's address now, or '' while it loads (then `onReady(id, url)` runs, once) or when it could
 * not be loaded.
 */
export function imageSrc(file, token, onReady) {
  const known = urls.get(file.id);
  if (typeof known === 'string') return known;
  if (known === undefined) {
    urls.set(file.id, load(file, token).then((url) => { urls.set(file.id, url); onReady?.(file.id, url); }, () => urls.set(file.id, false)));
  }
  return '';
}

/** Puts a loaded picture into every preview of it in `doc`. */
export function showLoaded(doc, id, url) {
  for (const img of doc.querySelectorAll(`img[data-chat-img="${CSS.escape(String(id))}"]`)) {
    img.src = url;
    img.closest('.chat-image')?.classList.remove('loading');
  }
}

/** The preview in a chat message (a button: a click opens it large). */
export function previewHtml(file, src) {
  return `<button class="chat-image ${src ? '' : 'loading'}" data-act="chat-image" data-value="${h(JSON.stringify(file))}" title="${h(t('chat.openImage'))}" aria-label="${h(t('chat.openImage'))}">
    <img data-chat-img="${h(file.id)}" ${src ? `src="${h(src)}"` : ''} alt="${h(file.name)}" draggable="false" /></button>`;
}

/** The picture large, with its name and size; `download()` saves it. */
export function imagePopup(file, token, download) {
  const src = imageSrc(file, token, (id, url) => { const img = document.querySelector('.popup-kind-chat-image img'); if (img) img.src = url; });
  openPopup({
    kind: 'chat-image',
    title: file.name,
    glyph: 'imageBg',
    width: 900,
    body: `<div class="chat-image-full"><img ${src ? `src="${h(src)}"` : ''} alt="${h(file.name)}" /></div><p class="muted small">${h(formatBytes(file.size))}</p>`,
    foot: `<span class="grow"></span><button class="button" data-save-image>${icon('download')}<span>${h(t('chat.download'))}</span></button><button class="button primary" data-action="close">${icon('check')}<span>${h(t('action.close'))}</span></button>`,
    onMount(el) { el.querySelector('[data-save-image]').addEventListener('click', () => download(file)); },
  });
}
