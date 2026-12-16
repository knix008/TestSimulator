// Makes disc images: the desktop app through Rust, the browser with the same code as WebAssembly. And
// the two files of an audio CD image: the sound (BIN) and its list (CUE).
import * as native from '../platform/native.js';
import { t } from '../i18n.js';

const line = (key, value) => `${key} ${String(value === true ? 1 : value === false ? 0 : value).replace(/[\r\n]+/g, ' ')}\n`;

/** The job as the module reads it (disc/src/wasm.rs); the files go along in the same order. */
export function jobText({ video, label, clock, files = [], vobs = [], pages = [], ...options }) {
  let text = line('video', video) + line('label', label) + line('clock', Math.floor(clock));
  for (const [key, value] of Object.entries(options)) text += line(key, value);
  for (const file of files) text += line('file', `${file.blob.size} ${file.path}`);
  for (const blob of vobs) text += line('vob', blob.size);
  for (const page of pages) { text += line('page', page.blob.size); for (const b of page.buttons) text += line('button', b.join(' ')); }
  return text;
}

const REASONS = { empty: 'burner.noFiles', 'too-long': 'burner.tooLong', unfit: 'burner.unfit' };

async function inBrowser(job, onProgress, signal) {
  const wasm = await (await fetch(new URL('./disc.wasm', import.meta.url))).arrayBuffer();
  const worker = new Worker(new URL('./disc-worker.js', import.meta.url));
  try {
    return await new Promise((resolve, reject) => {
      signal?.addEventListener('abort', () => reject(Object.assign(new Error('stopped'), { name: 'AbortError' })), { once: true });
      worker.onerror = (event) => reject(new Error(event.message));
      worker.onmessage = ({ data }) => {
        if (data.type === 'progress') onProgress?.(data.part);
        else if (data.type === 'done') resolve(data.blob);
        else { const key = REASONS[data.reason.split(':')[0]]; reject(new Error(key ? t(key) : data.reason)); }
      };
      worker.postMessage({ wasm, job: jobText(job), files: [...(job.files ?? []).map((f) => f.blob), ...(job.vobs ?? []), ...(job.pages ?? []).map((p) => p.blob)] });
    });
  } finally { worker.terminate(); }
}

const now = () => Date.now() / 1000;

/** A data disc in the browser: `files` are { path, blob }. */
export const dataImage = ({ files, label }, { onProgress, signal } = {}) => inBrowser({ video: false, label, clock: now(), files }, onProgress, signal);

/**
 * A DVD-Video image. `vobs` and the pages' `vob` are paths (desktop, written to `out`) or blobs
 * (browser, answers a blob). A button is [x, y, w, h, title, chapter, page].
 */
export async function dvdImage({ vobs, pages = [], label, pal, wide, chapters = 0, repeat = false, plays = false, out = '' }, { onProgress, signal } = {}) {
  if (!out) return inBrowser({ video: true, label, clock: now(), pal, wide, chapters, repeat, plays, vobs, pages: pages.map((p) => ({ blob: p.vob, buttons: p.buttons })) }, onProgress, signal);
  const unlisten = await native.listen('ffmpeg-progress', (p) => { if (p.job === 'dvd') onProgress?.(p.seconds); });
  try { await native.invoke('dvd_image', { job: { vobs, pages, label, pal, wide, chapterMinutes: chapters, repeat, menuPlays: plays, out } }); } finally { unlisten?.(); }
  return out;
}

/**
 * A Blu-ray image, as `dvdImage`. `picture` is one of BD_PICTURES (disc.js).
 */
export async function bdImage({ videos, pages = [], label, picture, surround = false, chapters = 0, repeat = false, plays = false, out = '' }, { onProgress, signal } = {}) {
  const { format, rate } = picture;
  if (!out) return inBrowser({ video: true, bluray: true, label, clock: now(), format, rate, surround, chapters, repeat, plays, vobs: videos, pages: pages.map((p) => ({ blob: p.vob, buttons: p.buttons })) }, onProgress, signal);
  const unlisten = await native.listen('ffmpeg-progress', (p) => { if (p.job === 'bd') onProgress?.(p.seconds); });
  try { await native.invoke('bd_image', { job: { videos, pages, label, format, rate, surround, chapterMinutes: chapters, repeat, menuPlays: plays, out } }); } finally { unlisten?.(); }
  return out;
}

/** CD sound: 2352 bytes a sector, 75 sectors a second; a track lasts at least four seconds. */
export const CD_SECTOR = 2352;
export const cdSectors = (bytes) => Math.max(300, Math.ceil(bytes / CD_SECTOR));

/** The list of an audio CD image: where each track starts in the BIN file. */
export function cueText(bin, tracks) {
  const two = (n) => String(n).padStart(2, '0');
  const clean = (text) => String(text).replace(/["\r\n]/g, "'").slice(0, 80);
  let at = 0;
  return [`FILE "${clean(bin)}" BINARY`, ...tracks.flatMap(({ name, sectors }, i) => {
    const from = at;
    at += sectors;
    return [`  TRACK ${two(i + 1)} AUDIO`, `    TITLE "${clean(name)}"`, `    INDEX 01 ${two(Math.floor(from / 4500))}:${two(Math.floor(from / 75) % 60)}:${two(from % 75)}`];
  }), ''].join('\r\n');
}

/** The tracks as one BIN, each filled up to a whole sector (browser). */
export const joinTracks = (blobs) => new Blob(blobs.flatMap((b) => [b, new Uint8Array(cdSectors(b.size) * CD_SECTOR - b.size)]), { type: 'application/octet-stream' });
