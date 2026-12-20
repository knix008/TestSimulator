// What simulations give to other programs: the particles of a liquid or a particle system as point clouds, and the surface of a liquid (or
// any object) frame by frame, as a numbered sequence of files.
import { evaluatedMesh, setFrame } from './doc.js';
import { particleSize } from './particleinst.js';
import { writeVDB } from './vdb.js';
import { particleGrid } from './volumepoints.js';
import { exportOBJ, exportPLYBinary, exportSTLBinary } from './io.js';
import { particlesAt } from './physics.js';
import { domainCloud, liquidMeshAt, simCache, worldVerts } from './simulation.js';

export const SEQUENCE_FORMATS = ['PLY', 'OBJ', 'STL'];
/** What particles can be written as: a point cloud, or an OpenVDB file with a grid of points. */
export const CLOUD_FORMATS = ['PLY', 'VDB'];

/**
 * A point cloud as a binary PLY file: where each point is, how fast it moves (`speeds`: three numbers a point) and what it is
 * (`kinds`: 0 liquid, 1 spray, 2 foam, 3 bubble).
 */
export function cloudPLY({ points, speeds = null, kinds = null }) {
  const names = ['x', 'y', 'z', ...(speeds ? ['vx', 'vy', 'vz'] : [])];
  const head = new TextEncoder().encode(`${['ply', 'format binary_little_endian 1.0', 'comment My3DBlender', `element vertex ${points.length}`, ...names.map((n) => `property float ${n}`), ...(kinds ? ['property uchar kind'] : []), 'end_header'].join('\n')}\n`);
  const row = names.length * 4 + (kinds ? 1 : 0);
  const out = new Uint8Array(head.length + row * points.length);
  out.set(head);
  const view = new DataView(out.buffer, head.length);
  points.forEach((p, i) => {
    const o = i * row;
    for (let k = 0; k < 3; k++) { view.setFloat32(o + k * 4, p[k], true); if (speeds) view.setFloat32(o + 12 + k * 4, speeds[i * 3 + k], true); }
    if (kinds) view.setUint8(o + names.length * 4, kinds[i]);
  });
  return out;
}

const numbered = (name, frame, ext) => `${String(name).replace(/[\\/:*?"<>|\s]+/g, '_')}_${String(frame).padStart(4, '0')}.${ext}`;

/** The particles of a baked liquid domain, a file a frame: [{ frame, name, bytes }]. `kind` is one of FLUID_PARTICLES. */
export function cloudSequence(domain, { kind = 'ALL', share = 1, format = 'PLY' } = {}) {
  const cache = simCache.get(domain.id);
  if (cache?.kind !== 'LIQUID') return [];
  const out = [];
  const size = domain.fluid?.particleSize ?? null;
  for (let frame = cache.start; frame <= cache.end; frame++) {
    const cloud = domainCloud(domain, kind, frame, share);
    out.push({ frame, name: numbered(`${domain.name}_particles`, frame, format.toLowerCase()), bytes: format === 'VDB' ? writeVDB([particleGrid(cloud.points, { ...cloud, frame, size })]) : cloudPLY(cloud) });
  }
  return out;
}

/** A particle system's particles, a file a frame. Their speeds come from where they were a frame before, as far as they can be told apart. */
export function particleSequence(doc, obj, index, { start = doc.frameStart, end = doc.frameEnd, format = 'PLY' } = {}) {
  const system = obj.particles?.[index];
  if (!system || system.kind === 'HAIR') return [];
  const back = doc.frame;
  const out = [];
  for (let frame = start; frame <= end; frame++) {
    setFrame(doc, frame);
    const points = particlesAt(doc, obj, system, frame);
    if (format === 'VDB') points.forEach((p, i) => { p.size = particleSize(system, p.index ?? i, p); });
    out.push({ frame, name: numbered(`${obj.name}_${system.name}`, frame, format.toLowerCase()), bytes: format === 'VDB' ? writeVDB([particleGrid(points, { name: system.name || 'particles', frame })]) : cloudPLY({ points }) });
  }
  setFrame(doc, back);
  return out;
}

/** An object's shape in world space, a file a frame; a baked liquid gives its surface. `format` is one of SEQUENCE_FORMATS. */
export function meshSequence(doc, obj, { format = 'PLY', start = null, end = null } = {}) {
  const cache = simCache.get(obj.id);
  const liquid = cache?.kind === 'LIQUID';
  const [from, to] = [start ?? (liquid ? cache.start : doc.frameStart), end ?? (liquid ? cache.end : doc.frameEnd)];
  const write = { PLY: exportPLYBinary, OBJ: exportOBJ, STL: exportSTLBinary }[format];
  const back = doc.frame;
  const out = [];
  for (let frame = from; frame <= to; frame++) {
    setFrame(doc, frame);
    const mesh = liquid ? liquidMeshAt(doc, obj, frame) : { ...(evaluatedMesh(doc, obj, { frame }) ?? { faces: [] }), verts: worldVerts(doc, obj, frame) };
    const bytes = write([{ name: obj.name, mesh: mesh ?? { verts: [], faces: [] } }]);
    out.push({ frame, name: numbered(`${obj.name}_mesh`, frame, format.toLowerCase()), bytes: typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes });
  }
  setFrame(doc, back);
  return out;
}

const CRC = Uint32Array.from({ length: 256 }, (_, i) => { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; return c; });
const crc32 = (bytes) => { let c = 0xffffffff; for (const b of bytes) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

/** Files [{ name, bytes }] in one uncompressed archive, for where only one file can be saved at a time. */
export function zipFiles(files) {
  const names = files.map((f) => new TextEncoder().encode(f.name));
  const size = files.reduce((s, f, i) => s + 76 + names[i].length * 2 + f.bytes.length, 22);
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  let at = 0;
  const places = files.map((f, i) => {
    const place = { offset: at, crc: crc32(f.bytes) };
    view.setUint32(at, 0x04034b50, true); view.setUint16(at + 4, 20, true); view.setUint16(at + 6, 0x800, true); view.setUint16(at + 12, 33, true); view.setUint32(at + 14, place.crc, true); view.setUint32(at + 18, f.bytes.length, true); view.setUint32(at + 22, f.bytes.length, true); view.setUint16(at + 26, names[i].length, true);
    out.set(names[i], at + 30);
    out.set(f.bytes, at + 30 + names[i].length);
    at += 30 + names[i].length + f.bytes.length;
    return place;
  });
  const central = at;
  files.forEach((f, i) => {
    view.setUint32(at, 0x02014b50, true); view.setUint16(at + 4, 20, true); view.setUint16(at + 6, 20, true); view.setUint16(at + 8, 0x800, true); view.setUint16(at + 14, 33, true); view.setUint32(at + 16, places[i].crc, true); view.setUint32(at + 20, f.bytes.length, true); view.setUint32(at + 24, f.bytes.length, true); view.setUint16(at + 28, names[i].length, true); view.setUint32(at + 42, places[i].offset, true);
    out.set(names[i], at + 46);
    at += 46 + names[i].length;
  });
  view.setUint32(at, 0x06054b50, true); view.setUint16(at + 8, files.length, true); view.setUint16(at + 10, files.length, true); view.setUint32(at + 12, at - central, true); view.setUint32(at + 16, central, true);
  return out;
}
