// Proxies: smaller stand-ins for movies and pictures, kept as Motion JPEG files, for a preview that keeps up. Also when each picture of a movie file
// is shown, which time codes are made of. Plain bytes and numbers; where the files are kept is src/platform/proxies.js.

export const PROXY_SIZES = [25, 50, 75, 100];
export const TIME_CODES = ['NONE', 'RECORD_RUN', 'RECORD_RUN_NO_GAPS'];
export const PROXY_STORAGES = ['PROJECT', 'PER_STRIP'];
export const PROXY_FOLDER = 'BL_proxy';

/** What a strip asks for when its proxies are made: which sizes, how good, when its pictures are, and whether what is there is made anew. */
export const defaultProxy = () => ({ sizes: [25], quality: 50, timecode: 'NONE', overwrite: true, folder: '' });

/** What a strip's proxies are made from; null for strips without pictures from a file. */
export const proxySource = (strip) => (strip.type === 'MOVIE' && strip.clip ? `clip:${strip.clip}` : strip.type === 'IMAGE' && strip.image ? `image:${strip.image}` : null);

const plain = (name) => String(name || 'proxy').normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/^\.+|[. ]+$/g, '').slice(0, 80) || 'proxy';

/** The path of a proxy under the folder all of them are in. Kept per project, strips that show one movie share it. */
export function proxyPath(strip, name, size, storage = 'PROJECT') {
  const source = proxySource(strip);
  if (!source) return null;
  const folder = plain(`${name}_${source.split(':')[1]}`);
  return storage === 'PER_STRIP' ? `${plain(strip.id)}/${folder}_${size}.avi` : `${folder}/proxy_${size}.avi`;
}

/** The proxy to show for a size asked for: that one, else the smallest that is larger, of those there are; null to show the movie itself. */
export function pickProxy(there, wanted) {
  if (!wanted) return null;
  return there.filter((s) => s >= wanted).sort((a, b) => a - b)[0] ?? null;
}

/** The size of a proxy's pictures. */
export const proxySize = (width, height, size) => [width, height].map((x) => Math.max(2, Math.round((x * size) / 100)));

/** Reads a Motion JPEG AVI back: { width, height, fps, pictures: [JPEG bytes] }. Throws when it is not one. */
export function readAVI(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at) => String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
  if (bytes.length < 12 || tag(0) !== 'RIFF' || tag(8) !== 'AVI ') throw new Error('This is not an AVI file');
  const out = { width: 0, height: 0, fps: 24, pictures: [] };
  const walk = (at, end) => {
    while (at + 8 <= end) {
      const id = tag(at);
      const size = view.getUint32(at + 4, true);
      const body = at + 8;
      if (body + size > bytes.length) throw new Error('The AVI file is cut short');
      if (id === 'LIST') walk(body + 4, body + size);
      else if (id === 'avih') { out.width = view.getUint32(body + 32, true); out.height = view.getUint32(body + 36, true); } else if (id === 'strh' && tag(body) === 'vids') out.fps = view.getUint32(body + 24, true) / Math.max(1, view.getUint32(body + 20, true));
      else if (id.endsWith('dc')) out.pictures.push(bytes.subarray(body, body + size));
      at = body + size + (size & 1);
    }
  };
  walk(12, Math.min(bytes.length, 8 + view.getUint32(4, true)));
  return out;
}

// ─────────────── when the pictures of a movie are shown

function mp4Times(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const name = (at) => String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
  const boxes = (from, to) => {
    const list = [];
    for (let at = from; at + 8 <= to;) {
      let size = view.getUint32(at);
      let head = 8;
      if (size === 1) { size = Number(view.getBigUint64(at + 8)); head = 16; } else if (size === 0) size = to - at;
      if (size < head || at + size > to) break;
      list.push({ name: name(at + 4), from: at + head, to: at + size });
      at += size;
    }
    return list;
  };
  const inside = (box, ...path) => path.reduce((b, n) => b && boxes(b.from, b.to).find((x) => x.name === n), box);
  const moov = boxes(0, bytes.length).find((b) => b.name === 'moov');
  if (!moov) return null;
  for (const trak of boxes(moov.from, moov.to).filter((b) => b.name === 'trak')) {
    const hdlr = inside(trak, 'mdia', 'hdlr');
    if (!hdlr || name(hdlr.from + 8) !== 'vide') continue;
    const mdhd = inside(trak, 'mdia', 'mdhd');
    const scale = view.getUint32(mdhd.from + (bytes[mdhd.from] === 1 ? 20 : 12));
    const stbl = inside(trak, 'mdia', 'minf', 'stbl');
    const stts = inside(stbl, 'stts');
    const ctts = inside(stbl, 'ctts');
    const times = [];
    let at = 0;
    let last = 0;
    for (let i = 0, n = view.getUint32(stts.from + 4); i < n; i++) {
      const [count, delta] = [view.getUint32(stts.from + 8 + i * 8), view.getUint32(stts.from + 12 + i * 8)];
      for (let k = 0; k < count; k++) { times.push(at); at += delta; last = delta; }
    }
    if (!times.length) return null; // its pictures come in fragments
    if (ctts) {
      let k = 0;
      for (let i = 0, n = view.getUint32(ctts.from + 4); i < n; i++) { const count = view.getUint32(ctts.from + 8 + i * 8); const by = view.getInt32(ctts.from + 12 + i * 8); for (let j = 0; j < count && k < times.length; j++) times[k++] += by; }
    }
    // Shown from 0 on, whatever the file counts from.
    times.sort((a, b) => a - b);
    const first = times[0];
    return { times: times.map((t) => (t - first) / scale), end: (times.at(-1) + last - first) / scale };
  }
  return null;
}

function webmTimes(bytes) {
  let scale = 1e6;
  let video = null;
  const found = [];
  const size = (at) => { const b = bytes[at]; let n = 1; while (n <= 8 && !(b & (0x80 >> (n - 1)))) n++; let v = b & (0xff >> n); let unknown = v === (0xff >> n); for (let i = 1; i < n; i++) { v = v * 256 + bytes[at + i]; if (bytes[at + i] !== 0xff) unknown = false; } return [n, unknown ? -1 : v]; };
  const idOf = (at) => { const b = bytes[at]; let n = 1; while (n <= 4 && !(b & (0x80 >> (n - 1)))) n++; let v = 0; for (let i = 0; i < n; i++) v = v * 256 + bytes[at + i]; return [n, v]; };
  const number = (at, n) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + bytes[at + i]; return v; };
  let cluster = 0;
  let track = null;
  const walk = (at, end) => {
    while (at < end) {
      const [a, id] = idOf(at);
      const [b, given] = size(at + a);
      const body = at + a + b;
      const stop = given < 0 ? end : Math.min(end, body + given);
      if ([0x18538067, 0x1549a966, 0x1654ae6b, 0x1f43b675, 0xa0].includes(id)) walk(body, stop);
      else if (id === 0xae) { track = {}; walk(body, stop); if (track.type === 1 && video === null) video = track.number; track = null; } else if (id === 0xd7 && track) track.number = number(body, given);
      else if (id === 0x83 && track) track.type = number(body, given);
      else if (id === 0x2ad7b1) scale = number(body, given);
      else if (id === 0xe7) cluster = number(body, given);
      else if (id === 0xa3 || id === 0xa1) { const [n, t] = size(body); const by = ((bytes[body + n] << 8) | bytes[body + n + 1]) << 16 >> 16; if (t === video) found.push(cluster + by); }
      if (stop <= at) break;
      at = stop;
    }
  };
  walk(0, bytes.length);
  if (!found.length) return null;
  found.sort((x, y) => x - y);
  const times = found.map((t) => ((t - found[0]) * scale) / 1e9);
  return { times, end: times.at(-1) + (times.length > 1 ? times.at(-1) / (times.length - 1) : 0) };
}

/** When each picture of an MP4, MOV or WebM file is shown (seconds, from the first), and when the last one ends; null when the file does not say. */
export function pictureTimes(bytes) {
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return webmTimes(bytes);
  try { return mp4Times(bytes); } catch { return null; }
}

/** How many frames a movie has under a time code. */
export const codedLength = (index, code, fps, plain_) => (!index || code === 'NONE' ? plain_ : code === 'RECORD_RUN_NO_GAPS' ? index.times.length : Math.max(1, Math.round(index.end * fps)));

/**
 * The moment to look a frame up at, by a time code. RECORD_RUN_NO_GAPS: frame n is the n-th picture, however long each lasts. RECORD_RUN: frame n is what is
 * shown n / fps seconds in, but taken from the middle of that picture, so that a picture next to it is never hit by rounding.
 */
export function codedMoment(index, code, fps, n) {
  if (!index || code === 'NONE') return (n + 0.5) / fps;
  const { times, end } = index;
  let i = Math.max(0, Math.min(times.length - 1, n));
  if (code === 'RECORD_RUN') { const t = n / fps + 1e-4; let [lo, hi] = [0, times.length - 1]; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (times[m] <= t) lo = m; else hi = m - 1; } i = lo; }
  return (times[i] + (times[i + 1] ?? Math.max(end, times[i] + 1 / fps))) / 2;
}
