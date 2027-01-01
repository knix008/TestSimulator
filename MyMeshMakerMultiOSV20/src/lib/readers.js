// Readers for the 3D formats three.js has no loader for: OFF, DXF and X3D.
// Each returns plain three.js objects; coordinates are kept as written, as
// for every other format.
import * as THREE from 'three';

const surface = (o = {}) => new THREE.MeshStandardMaterial({ color: 0xc8c8c8, roughness: 0.7, metalness: 0.05, ...o });
const srgb = (r, g, b) => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);

function geometryOf({ positions, index = null, colors = null, uvs = null }) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  if (colors) g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  if (uvs) g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  if (index) g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

// ── OFF: (ST)(C)(N)OFF text, colours 0..255 or 0..1 ───────
export function readOFF(source) {
  const lines = source.split(/\r?\n/).map((l) => l.replace(/#.*$/, '').trim()).filter(Boolean);
  const head = /^(ST)?(C)?(N)?(4)?OFF\b\s*(.*)$/i.exec(lines[0] || '');
  if (head && /BINARY/i.test(head[5])) throw new Error('Binary OFF files are not supported');
  if (head) { lines.shift(); if (head[5]) lines.unshift(head[5]); }
  const [nv, nf] = (lines.shift() || '').split(/\s+/).map(Number);
  if (!(nv > 0) || !(nf >= 0) || lines.length < nv + nf) throw new Error('Not a readable OFF file');
  const rgb = (v) => { const k = v.some((x) => x > 1) ? 255 : 1; return srgb(v[0] / k, v[1] / k, v[2] / k); };
  const points = [];
  const tint = [];
  const normal = head?.[3] ? 3 : 0;
  const size = head?.[4] ? 4 : 3;
  for (let i = 0; i < nv; i++) {
    const v = lines[i].split(/\s+/).map(Number);
    points.push(v.slice(0, 3));
    // "COFF" says so, but many writers add colours to plain OFF too.
    const c = v.slice(size + normal);
    tint.push(c.length >= 3 ? rgb(c.slice(0, 3)) : null);
  }
  const faces = [];
  for (let i = 0; i < nf; i++) {
    const v = lines[nv + i].split(/\s+/).map(Number);
    const ids = v.slice(1, 1 + v[0]);
    if (ids.some((k) => !(k >= 0 && k < nv))) throw new Error('Not a readable OFF file');
    const c = v.slice(1 + v[0]);
    for (let k = 1; k + 1 < ids.length; k++) faces.push({ ids: [ids[0], ids[k], ids[k + 1]], color: c.length >= 3 ? rgb(c.slice(0, 3)) : null });
  }
  const vertexColors = tint.some(Boolean);
  if (!vertexColors && faces.some((f) => f.color)) {
    // Colours per face: the corners are not shared.
    const positions = [];
    const colors = [];
    for (const f of faces) for (const k of f.ids) { positions.push(...points[k]); colors.push(...(f.color || srgb(0.78, 0.78, 0.78)).toArray()); }
    return new THREE.Mesh(geometryOf({ positions, colors }), surface({ color: 0xffffff, vertexColors: true }));
  }
  const geometry = geometryOf({
    positions: points.flat(),
    index: faces.flatMap((f) => f.ids),
    colors: vertexColors ? tint.flatMap((c) => (c || srgb(0.78, 0.78, 0.78)).toArray()) : null,
  });
  if (!faces.length) {
    geometry.setIndex(null);
    geometry.deleteAttribute('normal');
    geometry.computeBoundingSphere();
    return new THREE.Points(geometry, new THREE.PointsMaterial({ size: (geometry.boundingSphere.radius || 1) / 300, vertexColors, color: vertexColors ? 0xffffff : 0xcfcfcf }));
  }
  return new THREE.Mesh(geometry, surface({ color: vertexColors ? 0xffffff : 0xc8c8c8, vertexColors }));
}

// ── DXF ───────────────────────────────────────────────────
// The DXF colour index as sRGB 0..255: nine named colours, 24 hues in ten
// shades each, and six greys.
export function aciColor(i) {
  const named = [null, [255, 0, 0], [255, 255, 0], [0, 255, 0], [0, 255, 255], [0, 0, 255], [255, 0, 255], [255, 255, 255], [128, 128, 128], [192, 192, 192]];
  if (i >= 1 && i <= 9) return named[i];
  if (i >= 250 && i <= 255) { const g = [51, 80, 105, 130, 190, 255][i - 250]; return [g, g, g]; }
  if (!(i >= 10 && i < 250)) return [200, 200, 200];
  const hue = Math.floor((i - 10) / 10) * 15;
  const value = [255, 189, 129, 104, 79][Math.floor((i % 10) / 2)];
  const low = i % 2 ? 0.5 : 0;
  return [0, 120, 240].map((shift) => {
    const d = Math.abs(((hue - shift + 540) % 360) - 180);
    const on = Math.min(1, Math.max(0, 2 - d / 60));
    return Math.round(value * (low + (1 - low) * on));
  });
}

// 3DFACE, polyface and polygon meshes, MESH, and blocks placed by INSERT.
export function readDXF(source) {
  if (source.startsWith('AutoCAD Binary DXF')) throw new Error('Binary DXF files are not supported');
  const lines = source.split(/\r\n|\r|\n/);
  const pairs = [];
  for (let i = 0; i + 1 < lines.length; i += 2) pairs.push([parseInt(lines[i], 10), lines[i + 1].trim()]);
  // Records: each starts at a group 0.
  const records = [];
  for (const [code, value] of pairs) {
    if (code === 0) records.push({ type: value.toUpperCase(), codes: [] });
    else if (records.length) records[records.length - 1].codes.push([code, value]);
  }
  const get = (r, code, fallback = 0) => { const p = r.codes.find((x) => x[0] === code); return p ? Number(p[1]) : fallback; };
  const name = (r, code) => r.codes.find((x) => x[0] === code)?.[1] ?? '';
  const layers = new Map();
  const blocks = new Map();
  const model = [];
  let section = '';
  let list = null;
  for (let i = 0; i < records.length; i++) {
    const r = records[i];
    if (r.type === 'SECTION') { section = name(r, 2).toUpperCase(); list = section === 'ENTITIES' ? model : null; continue; }
    if (r.type === 'ENDSEC') { section = ''; list = null; continue; }
    if (r.type === 'LAYER') layers.set(name(r, 2), r);
    if (section === 'BLOCKS' && r.type === 'BLOCK') {
      list = [];
      blocks.set(name(r, 2), { list, base: [get(r, 10), get(r, 20), get(r, 30)] });
      continue;
    }
    if (r.type === 'ENDBLK') { list = null; continue; }
    if (!list) continue;
    if (r.type === 'POLYLINE') {
      r.vertices = [];
      while (records[i + 1]?.type === 'VERTEX') r.vertices.push(records[++i]);
      if (records[i + 1]?.type === 'SEQEND') i++;
    }
    list.push(r);
  }
  const colourOf = (r, parent) => {
    const full = get(r, 420, -1);
    if (full >= 0) return [(full >> 16) & 255, (full >> 8) & 255, full & 255];
    let index = get(r, 62, 256);
    if (index === 0 && parent) return parent;
    if (index === 256) {
      const layer = layers.get(name(r, 8));
      if (layer) return colourOf(layer, null);
      index = 7;
    }
    return aciColor(Math.abs(index));
  };
  const positions = [];
  const colors = [];
  const face = (corners, rgb, matrix) => {
    const c = srgb(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255);
    for (let k = 1; k + 1 < corners.length; k++) {
      const tri = [corners[0], corners[k], corners[k + 1]].map((p) => new THREE.Vector3(...p));
      if (tri[0].equals(tri[1]) || tri[1].equals(tri[2]) || tri[0].equals(tri[2])) continue;
      for (const p of tri) { positions.push(...p.applyMatrix4(matrix).toArray()); colors.push(c.r, c.g, c.b); }
    }
  };
  const draw = (entities, matrix, parent, depth) => {
    for (const r of entities) {
      const rgb = colourOf(r, parent);
      if (r.type === '3DFACE') {
        face([0, 1, 2, 3].filter((k) => r.codes.some((x) => x[0] === 10 + k)).map((k) => [get(r, 10 + k), get(r, 20 + k), get(r, 30 + k)]), rgb, matrix);
      } else if (r.type === 'POLYLINE') {
        const flags = get(r, 70);
        const at = (v) => [get(v, 10), get(v, 20), get(v, 30)];
        if (flags & 64) {
          const pts = r.vertices.filter((v) => get(v, 70) & 64).map(at);
          for (const v of r.vertices) {
            if (get(v, 70) & 64) continue;
            const ids = [71, 72, 73, 74].map((c) => Math.abs(get(v, c))).filter(Boolean);
            if (ids.every((k) => pts[k - 1])) face(ids.map((k) => pts[k - 1]), v.codes.some((x) => x[0] === 62 || x[0] === 420) ? colourOf(v, rgb) : rgb, matrix);
          }
        } else if (flags & 16) {
          const pts = r.vertices.map(at);
          const m = get(r, 71);
          const n = get(r, 72);
          for (let a = 0; a < (flags & 1 ? m : m - 1); a++) {
            for (let b = 0; b < (flags & 32 ? n : n - 1); b++) {
              const q = [[a, b], [(a + 1) % m, b], [(a + 1) % m, (b + 1) % n], [a, (b + 1) % n]].map(([x, y]) => pts[x * n + y]);
              if (q.every(Boolean)) face(q, rgb, matrix);
            }
          }
        }
      } else if (r.type === 'MESH') {
        // 92: vertex count, then 10/20/30; 93: length of the face list, then 90s.
        const at = r.codes.findIndex((x) => x[0] === 92);
        const pts = [];
        const ids = [];
        let left = 0;
        for (const [code, value] of r.codes.slice(at + 1)) {
          if (code === 10) pts.push([Number(value), 0, 0]);
          else if (code === 20 && pts.length) pts[pts.length - 1][1] = Number(value);
          else if (code === 30 && pts.length) pts[pts.length - 1][2] = Number(value);
          else if (code === 93) left = Number(value);
          else if (code === 90 && left > 0) { ids.push(Number(value)); left--; }
        }
        for (let k = 0; k < ids.length; k += ids[k] + 1) {
          const q = ids.slice(k + 1, k + 1 + ids[k]).map((j) => pts[j]);
          if (q.length > 2 && q.every(Boolean)) face(q, rgb, matrix);
        }
      } else if (r.type === 'INSERT' && depth < 16) {
        const block = blocks.get(name(r, 2));
        if (!block) continue;
        const m = new THREE.Matrix4().makeTranslation(get(r, 10), get(r, 20), get(r, 30))
          .multiply(new THREE.Matrix4().makeRotationZ(THREE.MathUtils.degToRad(get(r, 50))))
          .multiply(new THREE.Matrix4().makeScale(get(r, 41, 1), get(r, 42, 1), get(r, 43, 1)))
          .multiply(new THREE.Matrix4().makeTranslation(-block.base[0], -block.base[1], -block.base[2]));
        draw(block.list, matrix.clone().multiply(m), rgb, depth + 1);
      }
    }
  };
  draw(model, new THREE.Matrix4(), null, 0);
  if (!positions.length) throw new Error('This DXF file holds no surfaces (3DFACE, polyface mesh or MESH)');
  return new THREE.Mesh(geometryOf({ positions, colors }), surface({ color: 0xffffff, vertexColors: true, side: THREE.DoubleSide }));
}

// ── X3D (XML): shapes, groups, transforms, DEF / USE ──────
export function readX3D(source, manager) {
  const doc = new DOMParser().parseFromString(source, 'text/xml');
  const scene = [...doc.getElementsByTagName('*')].find((e) => e.localName === 'Scene');
  if (!scene) throw new Error('Not a readable X3D file');
  const defs = new Map();
  for (const e of doc.getElementsByTagName('*')) if (e.getAttribute('DEF') && !defs.has(e.getAttribute('DEF'))) defs.set(e.getAttribute('DEF'), e);
  const real = (e) => defs.get(e?.getAttribute('USE')) || e;
  const kids = (e) => [...(e?.children || [])].map(real);
  const kid = (e, ...names) => kids(e).find((k) => names.includes(k.localName));
  const nums = (e, attr, fallback = []) => {
    const v = e?.getAttribute(attr);
    return v ? v.split(/[\s,]+/).filter(Boolean).map(Number) : fallback;
  };
  const triples = (v, n = 3) => { const out = []; for (let i = 0; i + n <= v.length; i += n) out.push(v.slice(i, i + n)); return out; };
  const polygons = (v) => { const out = [[]]; for (const k of v) { if (k < 0) out.push([]); else out[out.length - 1].push(k); } return out.filter((p) => p.length); };

  const mesh = (e) => {
    const points = triples(nums(kid(e, 'Coordinate', 'CoordinateDouble'), 'point'));
    const paint = kid(e, 'Color', 'ColorRGBA');
    const tints = triples(nums(paint, 'color'), paint?.localName === 'ColorRGBA' ? 4 : 3).map((c) => srgb(c[0], c[1], c[2]).toArray());
    const coords = triples(nums(kid(e, 'TextureCoordinate'), 'point'), 2);
    let faces;
    if (e.localName === 'IndexedFaceSet') faces = polygons(nums(e, 'coordIndex'));
    else if (e.localName === 'IndexedTriangleSet') faces = triples(nums(e, 'index'));
    else faces = triples(points.map((_, i) => i));
    const indexed = e.localName === 'IndexedFaceSet';
    const perVertex = e.getAttribute('colorPerVertex') !== 'false';
    const colorIndex = indexed && nums(e, 'colorIndex').length ? (perVertex ? polygons(nums(e, 'colorIndex')) : nums(e, 'colorIndex')) : null;
    const uvIndex = indexed && nums(e, 'texCoordIndex').length ? polygons(nums(e, 'texCoordIndex')) : null;
    const turned = e.getAttribute('ccw') === 'false';
    const sharp = indexed && !(Number(e.getAttribute('creaseAngle')) > 0.5);
    if (faces.some((f) => f.some((k) => !points[k]))) throw new Error('Not a readable X3D file');
    const corner = [];
    faces.forEach((f, fi) => {
      for (let k = 1; k + 1 < f.length; k++) for (const c of (turned ? [0, k + 1, k] : [0, k, k + 1])) corner.push([fi, c]);
    });
    const shared = !sharp && !colorIndex && !uvIndex && (perVertex || !tints.length);
    if (shared) {
      return geometryOf({
        positions: points.flat(),
        index: corner.map(([fi, c]) => faces[fi][c]),
        colors: tints.length >= points.length ? tints.slice(0, points.length).flat() : null,
        uvs: coords.length >= points.length ? coords.slice(0, points.length).flat() : null,
      });
    }
    const tintAt = (fi, c) => tints[colorIndex ? (perVertex ? colorIndex[fi]?.[c] : colorIndex[fi]) : (perVertex ? faces[fi][c] : fi)] || [1, 1, 1];
    return geometryOf({
      positions: corner.flatMap(([fi, c]) => points[faces[fi][c]]),
      colors: tints.length ? corner.flatMap(([fi, c]) => tintAt(fi, c)) : null,
      uvs: coords.length ? corner.flatMap(([fi, c]) => coords[uvIndex ? uvIndex[fi]?.[c] : faces[fi][c]] || [0, 0]) : null,
    });
  };
  const num = (e, attr, fallback) => (e.getAttribute(attr) ? Number(e.getAttribute(attr)) : fallback);
  const geometry = (shape) => {
    for (const e of kids(shape)) {
      switch (e.localName) {
        case 'IndexedFaceSet': case 'IndexedTriangleSet': case 'TriangleSet': return mesh(e);
        case 'Box': return new THREE.BoxGeometry(...nums(e, 'size', [2, 2, 2]));
        case 'Sphere': return new THREE.SphereGeometry(num(e, 'radius', 1), 32, 20);
        case 'Cylinder': return new THREE.CylinderGeometry(num(e, 'radius', 1), num(e, 'radius', 1), num(e, 'height', 2), 32);
        case 'Cone': return new THREE.ConeGeometry(num(e, 'bottomRadius', 1), num(e, 'height', 2), 32);
        default:
      }
    }
    return null;
  };
  const material = (shape, g) => {
    const look = kid(shape, 'Appearance', 'PhysicalAppearance');
    const m = kid(look, 'Material', 'PhysicalMaterial');
    const painted = !!g.getAttribute('color');
    const c = nums(m, m?.localName === 'PhysicalMaterial' ? 'baseColor' : 'diffuseColor', [0.8, 0.8, 0.8]);
    const out = surface({ vertexColors: painted });
    out.color.copy(painted ? new THREE.Color(1, 1, 1) : srgb(c[0], c[1], c[2]));
    const clear = m ? num(m, 'transparency', 0) : 0;
    if (clear > 0) { out.transparent = true; out.opacity = 1 - clear; }
    const url = /"([^"]+)"/.exec(kid(look, 'ImageTexture')?.getAttribute('url') || '')?.[1] || kid(look, 'ImageTexture')?.getAttribute('url')?.trim();
    if (url && !/^https?:/i.test(url) && g.getAttribute('uv')) {
      out.map = new THREE.TextureLoader(manager).load(url);
      out.map.colorSpace = THREE.SRGBColorSpace;
      out.map.wrapS = out.map.wrapT = THREE.RepeatWrapping;
      out.color.set(0xffffff);
    }
    const solid = kids(shape).find((k) => k.getAttribute('solid'))?.getAttribute('solid');
    if (solid === 'false') out.side = THREE.DoubleSide;
    return out;
  };
  const build = (e, parent, depth) => {
    if (depth > 64) return;
    for (const k of kids(e)) {
      if (k.localName === 'Shape') {
        const g = geometry(k);
        if (!g) continue;
        const o = new THREE.Mesh(g, material(k, g));
        o.name = k.getAttribute('DEF') || '';
        parent.add(o);
      } else if (['Transform', 'Group', 'StaticGroup', 'Collision', 'Anchor', 'Switch', 'LOD', 'Billboard'].includes(k.localName)) {
        const o = new THREE.Group();
        o.name = k.getAttribute('DEF') || '';
        if (k.localName === 'Transform') {
          const [x, y, z, a] = nums(k, 'rotation', [0, 0, 1, 0]);
          const axis = new THREE.Vector3(x, y, z);
          const center = new THREE.Vector3(...nums(k, 'center', [0, 0, 0]));
          o.scale.set(...nums(k, 'scale', [1, 1, 1]));
          if (axis.lengthSq() > 0) o.quaternion.setFromAxisAngle(axis.normalize(), a);
          o.position.set(...nums(k, 'translation', [0, 0, 0])).add(center).sub(center.clone().multiply(o.scale).applyQuaternion(o.quaternion));
        }
        parent.add(o);
        build(k, o, depth + 1);
      }
    }
  };
  const root = new THREE.Group();
  build(scene, root, 0);
  let found = false;
  root.traverse((o) => { if (o.isMesh) found = true; });
  if (!found) throw new Error('This X3D file holds no shape that can be shown');
  return root;
}
