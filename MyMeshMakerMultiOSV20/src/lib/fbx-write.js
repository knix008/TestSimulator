// Binary FBX 7.4: meshes with normals, UVs, colours, a material each and the
// base colour pictures inside the file. Skeletons and motions are not written
// (glTF keeps them).
import { zlibSync } from 'three/examples/jsm/libs/fflate.module.js';

// Constants of the format: the file id goes with this creation time.
const FILE_ID = [0x28, 0xb3, 0x2a, 0xeb, 0xb6, 0x24, 0xcc, 0xc2, 0xbf, 0xc8, 0xb0, 0x2a, 0xa9, 0x2b, 0xfc, 0xf1];
const CREATED = '1970-01-01 10:00:00:000';
const FOOT_ID = [0xfa, 0xbc, 0xab, 0x09, 0xd0, 0xc8, 0xd4, 0x66, 0xb1, 0x76, 0xfb, 0x83, 0x1c, 0xf7, 0x26, 0x7e];
const FOOT_MAGIC = [0xf8, 0x5a, 0x8c, 0x6a, 0xde, 0xf5, 0xd9, 0x7e, 0xec, 0xe9, 0x0c, 0xe3, 0x75, 0x8f, 0x29, 0x0b];

const utf8 = new TextEncoder();
const join = (list) => {
  const out = new Uint8Array(list.reduce((n, a) => n + a.length, 0));
  let at = 0;
  for (const a of list) { out.set(a, at); at += a.length; }
  return out;
};
const packed = (size, write) => { const a = new Uint8Array(size); write(new DataView(a.buffer)); return a; };

// Property values: the letter is the type in the file.
const typed = {
  C: (v) => new Uint8Array([67, v ? 1 : 0]),
  I: (v) => packed(5, (d) => { d.setUint8(0, 73); d.setInt32(1, v, true); }),
  L: (v) => packed(9, (d) => { d.setUint8(0, 76); d.setBigInt64(1, BigInt(v), true); }),
  D: (v) => packed(9, (d) => { d.setUint8(0, 68); d.setFloat64(1, v, true); }),
  S: (v) => { const b = utf8.encode(v); return join([packed(5, (d) => { d.setUint8(0, 83); d.setUint32(1, b.length, true); }), b]); },
  R: (b) => join([packed(5, (d) => { d.setUint8(0, 82); d.setUint32(1, b.length, true); }), b]),
  d: (v) => array(100, v, v instanceof Float64Array ? v : Float64Array.from(v)),
  i: (v) => array(105, v, v instanceof Int32Array ? v : Int32Array.from(v)),
};
function array(letter, source, values) {
  const body = zlibSync(new Uint8Array(values.buffer, values.byteOffset, values.byteLength), { level: 4 });
  return join([packed(13, (d) => { d.setUint8(0, letter); d.setUint32(1, source.length, true); d.setUint32(5, 1, true); d.setUint32(9, body.length, true); }), body]);
}

// n('Name', ['S', 'text', 'I', 3], child, child …)
const n = (name, props = [], ...children) => {
  const values = [];
  for (let i = 0; i < props.length; i += 2) values.push(typed[props[i]](props[i + 1]));
  return { name: utf8.encode(name), values, children: children.flat().filter(Boolean) };
};
const P = (name, type, sub, flag, ...values) => n('P', ['S', name, 'S', type, 'S', sub, 'S', flag, ...values]);
const number = (name, v) => P(name, 'double', 'Number', '', 'D', v);
const int = (name, v) => P(name, 'int', 'Integer', '', 'I', v);
const colour = (name, c) => P(name, 'Color', '', 'A', 'D', c[0], 'D', c[1], 'D', c[2]);

function write(node, start) {
  const props = join(node.values);
  const head = 13 + node.name.length;
  const parts = [null, props];
  let at = start + head + props.length;
  for (const c of node.children) { const b = write(c, at); parts.push(b); at += b.length; }
  if (node.children.length) { parts.push(new Uint8Array(13)); at += 13; }
  parts[0] = packed(head, (d) => {
    d.setUint32(0, at, true);
    d.setUint32(4, node.values.length, true);
    d.setUint32(8, props.length, true);
    d.setUint8(12, node.name.length);
    new Uint8Array(d.buffer).set(node.name, 13);
  });
  return join(parts);
}

// `surfaces`: collectSurfaces() (exporters.js). `picture(texture)` gives
// { bytes, ext } or null.
export async function writeFBX(surfaces, { units = 'm', picture = async () => null } = {}) {
  if (!surfaces.length) throw new Error('FBX needs a mesh with triangles');
  let last = 1000000;
  const id = () => { last += 1; return last; };
  const objects = [];
  const links = [];
  const link = (child, parent, property) => links.push(property
    ? n('C', ['S', 'OP', 'L', child, 'L', parent, 'S', property]) : n('C', ['S', 'OO', 'L', child, 'L', parent]));
  const title = (name, kind) => `${name}\x00\x01${kind}`;
  const materials = new Map();
  const textures = new Map();
  const count = { Geometry: 0, Model: 0, Material: 0, Texture: 0, Video: 0 };

  const textureOf = async (map) => {
    if (textures.has(map)) return textures.get(map);
    const pic = await picture(map);
    let tex = 0;
    if (pic) {
      const name = `texture${textures.size + 1}`;
      const file = `${name}.${pic.ext}`;
      tex = id();
      const video = id();
      objects.push(n('Video', ['L', video, 'S', title(name, 'Video'), 'S', 'Clip'],
        n('Type', ['S', 'Clip']), n('Properties70', [], P('Path', 'KString', 'XRefUrl', '', 'S', file)),
        n('UseMipMap', ['I', 0]), n('Filename', ['S', file]), n('RelativeFilename', ['S', file]), n('Content', ['R', pic.bytes])));
      objects.push(n('Texture', ['L', tex, 'S', title(name, 'Texture'), 'S', ''],
        n('Type', ['S', 'TextureVideoClip']), n('Version', ['I', 202]), n('TextureName', ['S', title(name, 'Texture')]),
        n('Properties70', [], P('UVSet', 'KString', '', '', 'S', 'UVMap'), P('UseMaterial', 'bool', '', '', 'I', 1)),
        n('Media', ['S', title(name, 'Video')]), n('FileName', ['S', file]), n('RelativeFilename', ['S', file]),
        n('ModelUVTranslation', ['D', 0, 'D', 0]), n('ModelUVScaling', ['D', 1, 'D', 1]), n('Texture_Alpha_Source', ['S', 'None'])));
      link(video, tex);
      count.Texture += 1;
      count.Video += 1;
    }
    textures.set(map, tex);
    return tex;
  };

  for (const s of surfaces) {
    const geometry = id();
    const model = id();
    const corners = s.faces.length;
    const polygon = Int32Array.from(s.faces);
    for (let i = 2; i < corners; i += 3) polygon[i] = -polygon[i] - 1;
    const layer = (name, type) => n('LayerElement', [], n('Type', ['S', name]), n('TypedIndex', ['I', type]));
    const mapping = (how, ref) => [n('MappingInformationType', ['S', how]), n('ReferenceInformationType', ['S', ref])];
    const normals = new Float64Array(s.normals ? corners * 3 : 0);
    if (s.normals) for (let i = 0; i < corners; i++) for (let k = 0; k < 3; k++) normals[i * 3 + k] = s.normals[s.faces[i] * 3 + k];
    const colors = new Float64Array(s.colors ? (s.colors.length / 3) * 4 : 0).fill(1);
    if (s.colors) for (let i = 0; i < s.colors.length / 3; i++) for (let k = 0; k < 3; k++) colors[i * 4 + k] = s.colors[i * 3 + k];
    objects.push(n('Geometry', ['L', geometry, 'S', title(s.name, 'Geometry'), 'S', 'Mesh'],
      n('Properties70', []), n('GeometryVersion', ['I', 124]),
      n('Vertices', ['d', s.positions]), n('PolygonVertexIndex', ['i', polygon]),
      s.normals && n('LayerElementNormal', ['I', 0], n('Version', ['I', 101]), n('Name', ['S', '']), mapping('ByPolygonVertex', 'Direct'), n('Normals', ['d', normals])),
      s.colors && n('LayerElementColor', ['I', 0], n('Version', ['I', 101]), n('Name', ['S', 'Col']), mapping('ByPolygonVertex', 'IndexToDirect'), n('Colors', ['d', colors]), n('ColorIndex', ['i', s.faces])),
      s.uvs && n('LayerElementUV', ['I', 0], n('Version', ['I', 101]), n('Name', ['S', 'UVMap']), mapping('ByPolygonVertex', 'IndexToDirect'), n('UV', ['d', s.uvs]), n('UVIndex', ['i', s.faces])),
      n('LayerElementMaterial', ['I', 0], n('Version', ['I', 101]), n('Name', ['S', '']), mapping('AllSame', 'IndexToDirect'), n('Materials', ['i', [0]])),
      n('Layer', ['I', 0], n('Version', ['I', 100]),
        s.normals && layer('LayerElementNormal', 0), s.colors && layer('LayerElementColor', 0), s.uvs && layer('LayerElementUV', 0), layer('LayerElementMaterial', 0))));
    objects.push(n('Model', ['L', model, 'S', title(s.name, 'Model'), 'S', 'Mesh'],
      n('Version', ['I', 232]),
      n('Properties70', [], P('Lcl Translation', 'Lcl Translation', '', 'A', 'D', 0, 'D', 0, 'D', 0),
        P('Lcl Rotation', 'Lcl Rotation', '', 'A', 'D', 0, 'D', 0, 'D', 0), P('Lcl Scaling', 'Lcl Scaling', '', 'A', 'D', 1, 'D', 1, 'D', 1), int('DefaultAttributeIndex', 0)),
      n('Shading', ['C', true]), n('Culling', ['S', 'CullingOff'])));
    count.Geometry += 1;
    count.Model += 1;
    link(model, 0);
    link(geometry, model);
    if (!materials.has(s.source)) {
      const m = id();
      materials.set(s.source, m);
      const tex = s.map && s.uvs ? await textureOf(s.map) : 0;
      const shine = Math.max(0, 1 - s.roughness);
      objects.push(n('Material', ['L', m, 'S', title(s.material, 'Material'), 'S', ''],
        n('Version', ['I', 102]), n('ShadingModel', ['S', 'phong']), n('MultiLayer', ['I', 0]),
        n('Properties70', [], colour('DiffuseColor', s.color), number('DiffuseFactor', 1), colour('SpecularColor', [0.2, 0.2, 0.2]),
          number('SpecularFactor', shine), number('Shininess', (shine * 10) ** 2), number('ShininessExponent', (shine * 10) ** 2),
          number('ReflectionFactor', s.metalness), number('TransparencyFactor', 1 - s.opacity), number('Opacity', s.opacity))));
      count.Material += 1;
      if (tex) link(tex, m, 'DiffuseColor');
    }
    link(materials.get(s.source), model);
  }

  const time = new Date();
  const scale = { m: 100, cm: 1, mm: 0.1, in: 2.54 }[units] || 100;
  const top = [
    n('FBXHeaderExtension', [], n('FBXHeaderVersion', ['I', 1003]), n('FBXVersion', ['I', 7400]), n('EncryptionType', ['I', 0]),
      n('CreationTimeStamp', [], n('Version', ['I', 1000]), n('Year', ['I', time.getFullYear()]), n('Month', ['I', time.getMonth() + 1]), n('Day', ['I', time.getDate()]),
        n('Hour', ['I', time.getHours()]), n('Minute', ['I', time.getMinutes()]), n('Second', ['I', time.getSeconds()]), n('Millisecond', ['I', 0])),
      n('Creator', ['S', 'MyMeshMaker'])),
    n('FileId', ['R', new Uint8Array(FILE_ID)]), n('CreationTime', ['S', CREATED]), n('Creator', ['S', 'MyMeshMaker']),
    n('GlobalSettings', [], n('Version', ['I', 1000]), n('Properties70', [],
      int('UpAxis', 1), int('UpAxisSign', 1), int('FrontAxis', 2), int('FrontAxisSign', 1), int('CoordAxis', 0), int('CoordAxisSign', 1),
      int('OriginalUpAxis', -1), int('OriginalUpAxisSign', 1), number('UnitScaleFactor', scale), number('OriginalUnitScaleFactor', scale))),
    n('Documents', [], n('Count', ['I', 1]), n('Document', ['L', id(), 'S', 'Scene', 'S', 'Scene'], n('RootNode', ['L', 0]))),
    n('References'),
    n('Definitions', [], n('Version', ['I', 100]), n('Count', ['I', 1 + Object.values(count).reduce((a, b) => a + b, 0)]),
      n('ObjectType', ['S', 'GlobalSettings'], n('Count', ['I', 1])),
      Object.entries(count).filter(([, c]) => c).map(([k, c]) => n('ObjectType', ['S', k], n('Count', ['I', c])))),
    n('Objects', [], objects),
    n('Connections', [], links),
    n('Takes', [], n('Current', ['S', ''])),
  ];
  const parts = [join([utf8.encode('Kaydara FBX Binary  \x00'), new Uint8Array([0x1a, 0]), packed(4, (d) => d.setUint32(0, 7400, true))])];
  let at = parts[0].length;
  for (const node of top) { const b = write(node, at); parts.push(b); at += b.length; }
  parts.push(new Uint8Array(13), new Uint8Array(FOOT_ID), new Uint8Array(4));
  at += 13 + 16 + 4;
  parts.push(new Uint8Array(16 - (at % 16)), packed(4, (d) => d.setUint32(0, 7400, true)), new Uint8Array(120), new Uint8Array(FOOT_MAGIC));
  return join(parts);
}
