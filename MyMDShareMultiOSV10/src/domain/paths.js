// Vault paths: relative, "/"-separated, no leading slash ("Folder/Note.md").

export const basename = (path) => String(path).split('/').pop();
export const dirname = (path) => { const i = String(path).lastIndexOf('/'); return i < 0 ? '' : path.slice(0, i); };
export const extname = (path) => { const b = basename(path); const i = b.lastIndexOf('.'); return i <= 0 ? '' : b.slice(i + 1).toLowerCase(); };
export const stem = (path) => { const b = basename(path); const i = b.lastIndexOf('.'); return i <= 0 ? b : b.slice(0, i); };
export const join = (...parts) => normalize(parts.filter((p) => p != null && p !== '').join('/'));

export function normalize(path) {
  const out = [];
  for (const part of String(path).replace(/\\/g, '/').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

export const NOTE_EXTENSIONS = ['md'];
export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'svg', 'webp', 'avif', 'ico'];
export const AUDIO_EXTENSIONS = ['mp3', 'wav', 'm4a', 'ogg', 'flac', 'webm', '3gp'];
export const VIDEO_EXTENSIONS = ['mp4', 'webm', 'ogv', 'mov', 'mkv'];

export const isNote = (path) => extname(path) === 'md';
export const isCanvas = (path) => extname(path) === 'canvas';
export const isBase = (path) => extname(path) === 'base';
export const isImage = (path) => IMAGE_EXTENSIONS.includes(extname(path));
export const isAudio = (path) => AUDIO_EXTENSIONS.includes(extname(path)) && !(extname(path) === 'webm' && /video/i.test(path));
export const isVideo = (path) => VIDEO_EXTENSIONS.includes(extname(path)) && extname(path) !== 'webm';
export const isPdf = (path) => extname(path) === 'pdf';
/** Files the app opens in a tab of its own. */
export const isViewable = (path) => isNote(path) || isCanvas(path) || isBase(path) || isImage(path) || isAudio(path) || isVideo(path) || isPdf(path);
export const isTextFile = (path) => isNote(path) || isCanvas(path) || isBase(path) || ['txt', 'json', 'css', 'js', 'csv'].includes(extname(path));

/** Characters a file name cannot have on some system, and characters that break links. */
export const BAD_NAME_CHARS = /[\\/:*?"<>|#^[\]]/;
export const cleanName = (name) => String(name).replace(/[\\/:*?"<>|]/g, '-').replace(/[#^[\]]/g, '').replace(/\s+/g, ' ').trim();

/** `desired` or "name 1.ext", "name 2.ext" … — the first that is not in `taken` (compared without case). */
export function uniquePath(desired, taken) {
  const has = (p) => (taken instanceof Set ? taken.has(p.toLowerCase()) || taken.has(p) : taken(p));
  if (!has(desired)) return desired;
  const dir = dirname(desired);
  const ext = extname(desired);
  const base = stem(desired);
  for (let n = 1; ; n++) {
    const candidate = join(dir, `${base} ${n}${ext ? `.${ext}` : ''}`);
    if (!has(candidate)) return candidate;
  }
}

/** a/b/c → ['a', 'a/b'] (the folders a path lies in). */
export const parentsOf = (path) => {
  const parts = dirname(path).split('/').filter(Boolean);
  return parts.map((_, i) => parts.slice(0, i + 1).join('/'));
};

/** Relative Markdown link path from one note to another (spaces encoded). */
export function relativePath(from, to) {
  const a = dirname(from).split('/').filter(Boolean);
  const b = to.split('/');
  let k = 0;
  while (k < a.length && k < b.length - 1 && a[k] === b[k]) k++;
  return [...a.slice(k).map(() => '..'), ...b.slice(k)].join('/');
}
