// The numbered tiles of a picture side by side in one, for plain materials: 1001 lies lower left, ten to a row. One tile in floating point makes the
// whole of it so.
import * as THREE from 'three';
import { toLight } from '../core/paintcolor.js';

const MOST = 8192;
export const manyTiles = (entry) => Object.keys(entry.tiles ?? {}).length > 1;
/** A texture whose place 0 to 1 is the first tile, 1 to 2 the next one to the right and so on; where no tile is, it is magenta. */
export function tileTexture(entry) {
  const tiles = Object.entries(entry.tiles).map(([n, tile]) => ({ x: (n - 1001) % 10, y: Math.floor((n - 1001) / 10), tile }));
  const [nx, ny] = [Math.max(...tiles.map((t) => t.x)) + 1, Math.max(...tiles.map((t) => t.y)) + 1];
  const w = Math.max(1, Math.min(Math.floor(MOST / nx), Math.max(...tiles.map((t) => t.tile.width))));
  const h = Math.max(1, Math.min(Math.floor(MOST / ny), Math.max(...tiles.map((t) => t.tile.height))));
  const light = tiles.some(({ tile }) => tile.data);
  const out = light ? new Float32Array(w * nx * h * ny * 4) : new Uint8Array(w * nx * h * ny * 4);
  if (light) for (let i = 0; i < out.length; i++) out[i] = i % 4 === 1 ? 0 : 1;
  const words = light ? null : new Uint32Array(out.buffer).fill(0xffff00ff);
  if (light) for (const { x, y, tile } of tiles) {
    const at = tile.data ? (i) => tile.data[i] : (i) => (i % 4 === 3 ? tile.rgba[i] / 255 : toLight(tile.rgba[i] / 255));
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const from = (Math.floor(((j + 0.5) * tile.height) / h) * tile.width + Math.floor(((i + 0.5) * tile.width) / w)) * 4;
      const to = (((ny - 1 - y) * h + j) * w * nx + x * w + i) * 4;
      for (let c = 0; c < 4; c++) out[to + c] = at(from + c);
    }
  } else for (const { x, y, tile } of tiles) {
    const from = new Uint32Array(tile.rgba.buffer, tile.rgba.byteOffset, tile.width * tile.height);
    for (let j = 0; j < h; j++) {
      const row = Math.floor(((j + 0.5) * tile.height) / h) * tile.width;
      const to = ((ny - 1 - y) * h + j) * w * nx + x * w;
      if (tile.width === w) words.set(from.subarray(row, row + w), to); else for (let i = 0; i < w; i++) words[to + i] = from[row + Math.floor(((i + 0.5) * tile.width) / w)];
    }
  }
  const texture = new THREE.DataTexture(out, w * nx, h * ny, THREE.RGBAFormat, light ? THREE.FloatType : THREE.UnsignedByteType);
  texture.colorSpace = light ? THREE.LinearSRGBColorSpace : THREE.SRGBColorSpace;
  texture.flipY = true;
  texture.repeat.set(1 / nx, 1 / ny);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
