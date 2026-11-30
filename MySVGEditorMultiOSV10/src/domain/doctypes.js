// What a file is (an SVG drawing, a picture to place, something else), and the file name helpers.

export const KINDS = {
  svg: { ext: ['svg'], icon: 'svgFile' },
  svgz: { ext: ['svgz'], icon: 'svgFile' },
  image: { ext: ['png', 'jpg', 'jpeg', 'jfif', 'gif', 'webp', 'bmp', 'avif', 'ico'], icon: 'imageFile' },
  other: { ext: [], icon: 'file' },
};

export const IMAGE_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', jfif: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', avif: 'image/avif', ico: 'image/x-icon', svg: 'image/svg+xml' };

export function formatSize(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(2)} GB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${n} B`;
}

/** The extensions the Open dialog offers, grouped like its filter list. */
export const OPEN_FILTERS = [
  { id: 'all', ext: [...KINDS.svg.ext, ...KINDS.svgz.ext, ...KINDS.image.ext] },
  { id: 'svg', ext: [...KINDS.svg.ext, ...KINDS.svgz.ext] },
  { id: 'image', ext: KINDS.image.ext },
];

export const extOf = (name) => {
  const base = baseName(name);
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
};

export function baseName(path) {
  const text = String(path ?? '');
  const parts = text.split(/[\\/]/);
  return parts[parts.length - 1] || text;
}

export function dirName(path) {
  const text = String(path ?? '');
  const index = Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\'));
  return index > 0 ? text.slice(0, index) : '';
}

export const stem = (name) => baseName(name).replace(/\.[^.]+$/, '');

export function kindOf(name) {
  const ext = extOf(name);
  for (const [kind, def] of Object.entries(KINDS)) if (def.ext.includes(ext)) return kind;
  return 'other';
}

export const isImageFile = (name, type = '') => kindOf(name) === 'image' || /^image\/(?!svg)/.test(type);

/** "Untitled-3.svg" — the first number no open document uses. */
export function untitledName(taken, word = 'Untitled') {
  const names = new Set(taken);
  for (let n = 1; ; n += 1) {
    const name = `${word}-${n}.svg`;
    if (!names.has(name)) return name;
  }
}

/** The name with another extension. */
export function withExt(name, ext) {
  return `${stem(name)}.${ext}`;
}

export const defaultExt = (kind) => (kind === 'svgz' ? 'svgz' : kind === 'image' ? 'png' : 'svg');
