// Packs the interior library of a MySketchBook project next to this one into crates/bimcore/library.bin.
//   node tools/library.mjs [folder of MySketchBook]
// Its pieces are made by code there; here they become a few kinds of solids that the engine builds
// again (library.rs reads this file). Run it only when that library has changed.
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const from = resolve(process.argv[2] ?? '../MySketchBookMultiOSV10');
const open = (p) => import(pathToFileURL(resolve(from, p)).href);
const { PARAMETRIC_ITEMS } = await open('src/library/parametric/index.js');
const { Kit, THREE } = await open('src/library/parametric/helpers.js');
const { presetOf } = await open('src/engine/materials.js');

/** The materials of the engine a preset may become, by the first words of its name. */
const KINDS = [
  [/^(light|led|lampshade|wax|neon)/, 'lamp'],
  [/^(screen)/, 'screen'],
  [/^mirror/, 'chrome'],
  [/^(glass|plastic-(acrylic-(clear|smoke)|pc-clear|pvc-clear))/, 'glass'],
  [/^water/, 'water'],
  [/^(wood|plywood|floor-(oak|deck|wood)|wall-wood|rattan|cork|plant-(bark|birch-bark|stem$|straw)|rope|paper-(kraft|cardboard))/, 'oak walnut pine darkwood ash rattan whitewood blackwood'],
  [/^metal/, 'chrome brass copper blackmetal whitemetal steel corten greymetal'],
  [/^(marble|stone|granite|travertine|quartz|concrete|tile|wall-brick|floor)/, 'marble blackmarble granite travertine terracotta concrete stone'],
  [/^ceramic/, 'ceramic terracotta plastic-black'],
  [/^leather/, 'leather-black leather-brown leather-white'],
  [/^(fabric|rug|linen|carpet)/, 'fabric-beige fabric-grey fabric-charcoal fabric-green fabric-navy fabric-rose fabric-mustard fabric-white'],
  [/^plant-(petal|fruit)/, 'flower-pink flower-red flower-yellow flower-purple flower-white plastic-orange'],
  [/^(plant|grass|moss)/, 'leaf leaf-light leaf-dark flower-red flower-yellow'],
  [/^soil/, 'soil'],
  [/./, 'plastic-white plastic-grey plastic-black plastic-red plastic-yellow plastic-green plastic-blue plastic-orange paper'],
];
const TONES = {
  oak: 0xb88a5a, walnut: 0x6b4630, pine: 0xd9b07a, darkwood: 0x3e2a1e, ash: 0xd8c3a0, rattan: 0xc79a5b, whitewood: 0xf1eee8, blackwood: 0x1d1c1b, chrome: 0xe0e3e6, brass: 0xc9a24a, copper: 0xc27a4b, blackmetal: 0x232325, whitemetal: 0xecebe8, steel: 0x8b9198, corten: 0x8a4a2b, greymetal: 0x4a4e53,
  marble: 0xeceae6, blackmarble: 0x232326, granite: 0x77777a, travertine: 0xd8c9ad, terracotta: 0xb0603d, concrete: 0xb9b7b0, stone: 0xc9c2b4, ceramic: 0xfafaf8, 'leather-black': 0x1b1a19, 'leather-brown': 0x8a5230, 'leather-white': 0xe8e3da,
  'fabric-beige': 0xcbb89d, 'fabric-grey': 0x8d8a86, 'fabric-charcoal': 0x3d3e41, 'fabric-green': 0x2f5a45, 'fabric-navy': 0x2c3f6b, 'fabric-rose': 0xb7787a, 'fabric-mustard': 0xc9962e, 'fabric-white': 0xece8df,
  'flower-pink': 0xe48aa0, 'flower-red': 0xb8152e, 'flower-yellow': 0xf3cf2a, 'flower-purple': 0x8a74b4, 'flower-white': 0xf5f2ea, leaf: 0x5d8f4a, 'leaf-light': 0x86ad55, 'leaf-dark': 0x3a5f33,
  'plastic-white': 0xf0f0ee, 'plastic-grey': 0x8c8e91, 'plastic-black': 0x1c1c1e, 'plastic-red': 0xc22a26, 'plastic-yellow': 0xf0c419, 'plastic-green': 0x2e8b4e, 'plastic-blue': 0x1f5bb4, 'plastic-orange': 0xe8721f, paper: 0xf2ecdc,
};
const NAMES = [];
const code = (m) => { let i = NAMES.indexOf(m); if (i < 0) i = NAMES.push(m) - 1; return i; };
const known = new Map();
function material(id, over) {
  const key = `${id}|${over?.color ?? ''}`;
  if (!known.has(key)) {
    const c = new THREE.Color(over?.color ?? presetOf(id)?.color ?? '#999999').getHex();
    const list = KINDS.find(([r]) => r.test(id))[1].split(' ');
    const far = (m) => [16, 8, 0].reduce((s, k) => s + (((TONES[m] >> k) & 255) - ((c >> k) & 255)) ** 2, 0);
    known.set(key, code(list.length === 1 ? list[0] : list.reduce((a, b) => (far(b) < far(a) ? b : a))));
  }
  return known.get(key);
}

// ───────────── the pieces are caught while they are put together

let parts = [];
Kit.prototype.add = function add(role, mat, geo, o = {}) {
  if (geo) { parts.push({ mat: material(mat, o?.overrides), geo }); geo.computeVertexNormals?.(); }
  return geo;
};
const soft = (radius) => function box(role, mat, w, h, d, ...rest) {
  const at = radius ? 1 : 0;
  const r = radius ? rest[0] : rest[3]?.r ?? 0;
  const [x = 0, y = 0, z = 0, o = {}] = rest.slice(at);
  const g = new THREE.BoxGeometry(w, h, d);
  g.soft = Math.min(r, w / 2.2, h / 2.2, d / 2.2);
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(o.rx ?? 0, o.ry ?? 0, o.rz ?? 0)), new THREE.Vector3(1, 1, 1)));
  return this.add(role, mat, g, o);
};
Kit.prototype.box = soft(false);
Kit.prototype.rbox = soft(true);
Kit.prototype.soft = soft(true);

/** The transform that carries the unit solid of a kind onto a geometry: [middle, x, y, z half axes]. */
function frame(g) {
  const p = g.attributes.position;
  const at = (i) => new THREE.Vector3().fromBufferAttribute(p, i);
  const type = g.type;
  if (type === 'BoxGeometry' && p.count === 24) {
    // Its corners by the order in which three.js makes them: +x face first, then −x …
    const c = new THREE.Vector3();
    for (let i = 0; i < 24; i++) c.add(at(i));
    c.divideScalar(24);
    const face = (k) => at(k * 4).add(at(k * 4 + 1)).add(at(k * 4 + 2)).add(at(k * 4 + 3)).divideScalar(4).sub(c);
    return [c, face(0), face(2), face(4)];
  }
  if (type === 'CylinderGeometry' && g.parameters.heightSegments === 1 && !g.parameters.openEnded && g.parameters.thetaLength > 6.28) {
    const { radiusTop: a, radiusBottom: b, radialSegments: n } = g.parameters;
    const big = Math.max(a, b);
    const ring = a >= b ? 0 : n + 1;
    const mid = (o) => { const c = new THREE.Vector3(); for (let i = 0; i < n; i++) c.add(at(o + i)); return c.divideScalar(n); };
    const [top, low] = [mid(0), mid(n + 1)];
    const from2 = a >= b ? top : low;
    const e = (k) => at(ring + k).sub(from2);
    const z = e(0);
    const t = (Math.PI * 2 * Math.round(n / 4)) / n;
    const x = e(Math.round(n / 4)).sub(z.clone().multiplyScalar(Math.cos(t))).divideScalar(Math.sin(t));
    return big ? [top.clone().add(low).multiplyScalar(0.5), x, top.clone().sub(low).multiplyScalar(0.5), z] : null;
  }
  if (type === 'SphereGeometry' && g.parameters.thetaLength > 3.14 && g.parameters.phiLength > 6.28) {
    const { widthSegments: n, heightSegments: k } = g.parameters;
    const top = at(0); const low = at((n + 1) * k);
    const c = top.clone().add(low).multiplyScalar(0.5);
    if (k % 2 || n % 4) { const s = new THREE.Vector3(); g.computeBoundingBox(); g.boundingBox.getSize(s).multiplyScalar(0.5); return [c, new THREE.Vector3(s.x, 0, 0), new THREE.Vector3(0, s.y, 0), new THREE.Vector3(0, 0, s.z)]; }
    const o = (n + 1) * (k / 2);
    return [c, at(o).sub(c), top.sub(c), at(o + n / 4).sub(c)];
  }
  return null;
}

/** Whether the unit solid carried by `f` really is the geometry: many were bent after they were made. */
function same(g, [c, x, y, z]) {
  const m = new THREE.Matrix4().makeBasis(x, y, z).setPosition(c);
  if (Math.abs(m.determinant()) < 1e-15) return false;
  m.invert();
  const p = g.attributes.position; const v = new THREE.Vector3();
  const { radiusTop: a, radiusBottom: b } = g.parameters; const big = Math.max(a, b);
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).applyMatrix4(m);
    const out = g.type === 'SphereGeometry' ? Math.abs(v.length() - 1)
      : g.type === 'CylinderGeometry' ? Math.max(Math.abs(Math.abs(v.y) - 1), Math.hypot(v.x, v.z) - (v.y > 0 ? a : b) / big)
        : Math.max(...v.toArray().map((q) => Math.abs(Math.abs(q) - 1)));
    if (out > 0.05) return false;
  }
  return true;
}

/** A surface with points nearer than `cell` drawn together: [points, triangles]. */
function thin(g, cell) {
  const p = g.attributes.position;
  const ix = g.index?.array ?? Array.from({ length: p.count }, (_, i) => i);
  const map = new Map(); const pts = []; const to = [];
  for (let i = 0; i < p.count; i++) {
    const v = [p.getX(i), p.getY(i), p.getZ(i)];
    const k = v.map((q) => Math.round(q / cell)).join();
    if (!map.has(k)) { map.set(k, pts.length); pts.push([0, 0, 0, 0]); }
    const j = map.get(k); to.push(j);
    pts[j][0] += v[0]; pts[j][1] += v[1]; pts[j][2] += v[2]; pts[j][3]++;
  }
  const tris = []; const seen = new Set();
  for (let i = 0; i < ix.length; i += 3) {
    const t = [to[ix[i]], to[ix[i + 1]], to[ix[i + 2]]];
    if (t[0] === t[1] || t[1] === t[2] || t[0] === t[2]) continue;
    const k = [...t].sort((a, b) => a - b).join();
    if (seen.has(k)) continue;
    seen.add(k); tris.push(t);
  }
  const used = [...new Set(tris.flat())];
  const at = new Map(used.map((u, i) => [u, i]));
  return [used.map((u) => pts[u].slice(0, 3).map((v) => v / pts[u][3])), tris.map((t) => t.map((u) => at.get(u)))];
}

// ───────────── packing

const GROUP = { bathroom: 'bath', lighting: 'light', officeprops: 'props', structure: 'fixed', workplace: 'work' };
const chunks = []; let size = 0; let count = 0; let triangles = 0;
const put = (b) => { chunks.push(b); size += b.length; };
const lines = [];
const ctx = { quality: 'low', material: () => new THREE.MeshBasicMaterial() };
for (const item of PARAMETRIC_ITEMS) {
  if (['doors', 'windows'].includes(item.category)) continue; // walls have their own
  parts = [];
  item.build({}, ctx);
  const box = new THREE.Box3();
  for (const q of parts) { q.geo.computeBoundingBox(); box.union(q.geo.boundingBox); }
  if (!parts.length || box.isEmpty()) { console.warn('empty:', item.id); continue; }
  const s = box.getSize(new THREE.Vector3()).max(new THREE.Vector3(0.002, 0.002, 0.002));
  const m = box.getCenter(new THREE.Vector3());
  const big = Math.max(s.x, s.y, s.z);
  // x to the right, y to the back, z up; every measure as a share of the size, 1 = 16000.
  const point = (v) => [(v.x - m.x) / s.x, -(v.z - m.z) / s.z, (v.y - box.min.y) / s.y];
  const way = (v) => [v.x / s.x, -v.z / s.z, v.y / s.y];
  const start = size; let n = 0; const head = Buffer.alloc(2); put(head);
  const i16 = (list) => { const b = Buffer.alloc(list.length * 2); list.forEach((v, i) => b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v * 16000))), i * 2)); return b; };
  for (const { mat, geo } of parts) {
    const extent = geo.boundingBox.getSize(new THREE.Vector3());
    if (Math.max(extent.x, extent.y, extent.z) < big / 160) continue; // too small to be seen
    const f = frame(geo);
    if (f && same(geo, f)) {
      const kind = { BoxGeometry: geo.soft > big / 130 ? 1 : 0, CylinderGeometry: 2, SphereGeometry: 3 }[geo.type];
      put(Buffer.from([kind, mat]));
      put(i16([...point(f[0]), ...way(f[1]), ...way(f[2]), ...way(f[3])]));
      if (kind === 1) put(Buffer.from([Math.min(255, Math.max(1, Math.round((geo.soft * 1000) / 2)))])); // 2 mm
      if (kind === 2) { const { radiusTop: a, radiusBottom: b, radialSegments: k } = geo.parameters; const r = Math.max(a, b); const w = f[1].length(); put(Buffer.from([Math.round((a / r) * 255), Math.round((b / r) * 255), Math.max(4, Math.min(k, w < big / 60 ? 5 : w < big / 25 ? 7 : 14))])); }
      n++;
      continue;
    }
    const [pts, tris] = thin(geo, Math.min(0.03, Math.max(0.0014, big / 72)));
    if (!tris.length) continue;
    const wide = pts.length > 255;
    const h = Buffer.alloc(6); h[0] = 4; h[1] = mat; h.writeUInt16LE(pts.length, 2); h.writeUInt16LE(tris.length, 4);
    put(h); put(i16(pts.flatMap((v) => point(new THREE.Vector3(...v)))));
    const ix = Buffer.alloc(tris.length * 3 * (wide ? 2 : 1));
    tris.flat().forEach((v, i) => (wide ? ix.writeUInt16LE(v, i * 2) : (ix[i] = v)));
    put(ix); triangles += tris.length; n++;
  }
  head.writeUInt16LE(n);
  const mm = [s.x, s.z, s.y].map((v) => Math.max(2, Math.round(v * 1000)));
  const lift = Math.max(0, Math.round(item.placement === 'ceiling' ? 2600 - mm[2] : item.placement === 'surface' ? 740 : ((item.elevation ?? 0) + (item.placement === 'wall' ? box.min.y : 0)) * 1000));
  const clean = (t) => String(t).replace(/[\t\r\n]/g, ' ').trim();
  lines.push([`lib-${item.id}`, GROUP[item.category] ?? item.category, clean(item.ko), clean(item.en), ...mm, lift, start, (item.tags ?? []).map(clean).join(',')].join('\t'));
  count++;
}
const names = Buffer.from(`${NAMES.join(' ')}\n${lines.join('\n')}`);
const top = Buffer.alloc(4); top.writeUInt32LE(names.length);
const all = Buffer.concat([top, names, ...chunks]);
writeFileSync(new URL('../crates/bimcore/library.bin', import.meta.url), all);
console.log(`${count} pieces, ${(all.length / 1048576).toFixed(2)} MB (${triangles.toLocaleString('en')} free triangles, names ${(names.length / 1024).toFixed(0)} KB), materials: ${NAMES.join(' ')}`);
