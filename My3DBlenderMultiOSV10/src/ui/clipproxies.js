// Proxies of movie clips: smaller pictures of every frame, kept as Motion JPEG files beside the project, shown in place of the clip's own while
// its tracks are looked at. Following markers and solving always read the clip itself. They share the sequencer's files and folder.
import { pickProxy, PROXY_SIZES, proxySize, readAVI } from '../core/stripproxy.js';
import { muxAVI } from '../core/videofile.js';
import { deleteProxy, proxyFolder, readProxy, writeProxy } from '../platform/proxies.js';
import { clipLength } from '../core/clipops.js';
import { clipCamera, distortImage, isDistorted } from '../core/lensdist.js';
import { clipFrame } from './clipframes.js';

/** What a clip asks for: the sizes made, how good, whether what is there is made anew, and whether and at which size it is shown. */
export const clipProxySettings = (clip) => ({ sizes: [25], quality: 50, overwrite: true, use: false, show: 25, undistorted: false, ...(clip?.proxy ?? {}) });
const plain = (name) => String(name || 'clip').normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/^\.+|[. ]+$/g, '').slice(0, 80) || 'clip';
/** `flat`: the one with the lens undone. */
export const clipProxyPath = (clip, size, flat = false) => `${plain(clip.name)}_${plain(clip.id)}/clip_${size}${flat ? '_undistorted' : ''}.avi`;
const folderOf = (app) => proxyFolder({ path: app.projectPath, name: app.projectName }, '');

const files = new Map(); // folder/path → a promise of { pictures } or null
const ROOM = 80;
const pictures = new Map(); // decoded, the least lately used first
let made = 0;
/** Goes up whenever proxies were made or deleted. */
export const clipProxyRevision = () => made;
const forget = (key) => { made++; files.delete(key); for (const k of pictures.keys()) if (k.startsWith(`${key}|`)) pictures.delete(k); };
const fileOf = (folder, clip, size, flat) => {
  const key = `${folder}/${clipProxyPath(clip, size, flat)}`;
  if (!files.has(key)) files.set(key, readProxy(folder, clipProxyPath(clip, size, flat)).then((bytes) => bytes && readAVI(bytes)).catch(() => null));
  return files.get(key);
};

/** The sizes of a clip there are proxies of. */
export async function clipProxySizes(app, clip, flat = false) {
  const folder = await folderOf(app);
  const there = [];
  for (const size of PROXY_SIZES) if (await fileOf(folder, clip, size, flat)) there.push(size);
  return there;
}
/** A frame from a clip's proxy, as { width, height, rgba, flat }; null where it shows its own pictures. `flat` asks for one with the lens undone. */
export async function clipProxyFrame(app, clip, n, flat = false) {
  const s = clipProxySettings(clip);
  if (!s.use) return null;
  const folder = await folderOf(app);
  const there = [];
  for (const size of PROXY_SIZES) if (size >= s.show && await fileOf(folder, clip, size, flat)) { there.push(size); break; }
  const size = pickProxy(there, s.show);
  const jpeg = size && (await fileOf(folder, clip, size, flat)).pictures[n];
  if (!jpeg) return flat ? clipProxyFrame(app, clip, n) : null;
  const key = `${folder}/${clipProxyPath(clip, size, flat)}|${n}`;
  if (!pictures.has(key)) {
    const image = await createImageBitmap(new Blob([jpeg], { type: 'image/jpeg' }));
    const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
    const g = canvas.getContext('2d', { willReadFrequently: true });
    g.drawImage(image, 0, 0);
    pictures.set(key, { width: image.width, height: image.height, flat, rgba: g.getImageData(0, 0, image.width, image.height).data });
    if (pictures.size > ROOM) pictures.delete(pictures.keys().next().value);
  }
  return pictures.get(key);
}

/** Makes the proxies a clip asks for. Gives how many files were written; none when `stopped()` says so on the way. */
export async function buildClipProxies(app, clip, { onFrame = () => {}, stopped = () => false } = {}) {
  const wish = clipProxySettings(clip);
  const folder = await folderOf(app);
  const lens = clipCamera(clip);
  const flats = wish.undistorted && isDistorted(lens) ? [false, true] : [false];
  const sizes = [];
  for (const flat of flats) { const there = wish.overwrite ? [] : await clipProxySizes(app, clip, flat); for (const size of wish.sizes) if (!there.includes(size)) sizes.push({ size, flat }); }
  if (!sizes.length) return 0;
  const pages = sizes.map(() => []);
  const canvas = document.createElement('canvas');
  const whole = document.createElement('canvas');
  const count = clipLength(clip);
  for (let n = 0; n < count; n++) {
    if (stopped()) return 0;
    const picture = await clipFrame(clip, n);
    if (!picture) throw new Error('A frame of the clip cannot be read');
    Object.assign(whole, { width: picture.width, height: picture.height });
    const own = { width: picture.width, height: picture.height, data: new Uint8ClampedArray(picture.rgba) };
    let laid = null;
    for (const [i, { size, flat }] of sizes.entries()) {
      if (laid !== flat) { laid = flat; whole.getContext('2d').putImageData(new ImageData(flat ? new Uint8ClampedArray(distortImage(own, lens, 'UNDISTORT', { width: clip.width, height: clip.height }).data) : own.data, own.width, own.height), 0, 0); }
      [canvas.width, canvas.height] = proxySize(picture.width, picture.height, size);
      const g = canvas.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(whole, 0, 0, canvas.width, canvas.height);
      pages[i].push(new Uint8Array(await (await new Promise((done) => { canvas.toBlob(done, 'image/jpeg', wish.quality / 100); })).arrayBuffer()));
    }
    onFrame(n + 1, count);
    await new Promise((done) => { setTimeout(done); });
  }
  for (const [i, { size, flat }] of sizes.entries()) {
    const [width, height] = proxySize(clip.width, clip.height, size);
    await writeProxy(folder, clipProxyPath(clip, size, flat), muxAVI({ pictures: pages[i], width, height, fps: clip.fps || 24 }));
    forget(`${folder}/${clipProxyPath(clip, size, flat)}`);
  }
  return sizes.length;
}
/** Deletes every proxy of a clip; gives how many there were. */
export async function deleteClipProxies(app, clip) {
  const folder = await folderOf(app);
  let count = 0;
  for (const size of PROXY_SIZES) for (const flat of [false, true]) { if (await deleteProxy(folder, clipProxyPath(clip, size, flat))) count++; forget(`${folder}/${clipProxyPath(clip, size, flat)}`); }
  return count;
}
