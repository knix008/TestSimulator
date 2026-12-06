// File formats the app can import and export. Each format module registers itself with defineFormat;
// src/io/index.js imports them all. The app picks the format from the file extension.
//
// defineFormat(id, {
//   ext: ['step', 'stp'], ko, en,                 // extensions (lower case, no dot) and the format's name
//   binary: true | false,                          // import gets a Uint8Array (true) or a string (false)
//   kind: '3d' | 'mesh' | '2d' | 'points' | 'document' | 'script' | 'sheet',
//   import: async (data, { doc, R, name, language, options }) => [names of the objects made],
//   export: async (names, { doc, R, name, language, options }) => string | Uint8Array,
//   mime: 'model/step',
// })

export const FORMATS = new Map();

export function defineFormat(id, def) {
  FORMATS.set(id, { id, binary: false, kind: '3d', mime: 'application/octet-stream', ...def, ext: def.ext.map((e) => e.toLowerCase()) });
  return FORMATS.get(id);
}

export const extensionOf = (name) => (/\.([^./\\]+)$/.exec(String(name ?? '')) ?? [])[1]?.toLowerCase() ?? '';

/** The format that imports a file name (null when none does). */
export const importerFor = (name) => [...FORMATS.values()].find((f) => f.import && f.ext.includes(extensionOf(name))) ?? null;
/** The format that exports to an extension. */
export const exporterFor = (ext) => [...FORMATS.values()].find((f) => f.export && f.ext.includes(String(ext).toLowerCase())) ?? null;

export const importFormats = () => [...FORMATS.values()].filter((f) => f.import);
export const exportFormats = () => [...FORMATS.values()].filter((f) => f.export);
export const formatLabel = (f, language = 'ko') => (language === 'ko' ? f.ko : f.en) ?? f.en ?? f.id;

/** Text from file data (bytes or text), UTF-8 with a BOM dropped. */
export function asText(data) {
  if (typeof data === 'string') return data.replace(/^﻿/, '');
  return new TextDecoder('utf-8').decode(data).replace(/^﻿/, '');
}

/** Bytes from file data. */
export const asBytes = (data) => (typeof data === 'string' ? new TextEncoder().encode(data) : data instanceof Uint8Array ? data : new Uint8Array(data));

/** The base name of a file without its extension ("parts/bracket.step" → "bracket"). */
export const stemOf = (name) => String(name ?? '').split(/[\\/]/).pop().replace(/\.[^.]+$/, '') || 'Import';
