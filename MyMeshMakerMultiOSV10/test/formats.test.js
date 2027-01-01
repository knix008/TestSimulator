// @vitest-environment node
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { JSDOM } from 'jsdom';

// The XML formats (3MF, AMF, COLLADA) are read with the browser's DOMParser.
globalThis.DOMParser ??= new JSDOM().window.DOMParser;
import {
  extOf, baseOf, formatOf, isModelFile, isImageFile, exportName, exportFormat, references, gatherFiles,
  loadModel, exportModel, modelStats, EXPORT_FORMATS, IMPORT_FORMATS, MODEL_EXTENSIONS, formatTable, exportFormatOf,
} from '../src/lib/formats.js';

const enc = (s) => new TextEncoder().encode(s);

// PLYExporter hands its result over in the next animation frame.
globalThis.requestAnimationFrame ??= (cb) => setTimeout(cb, 0);

describe('file names', () => {
  it('reads extensions and base names', () => {
    expect(extOf('C:\\3D\\Chair.GLB')).toBe('glb');
    expect(extOf('noext')).toBe('');
    expect(baseOf('/a/b/c.obj')).toBe('c.obj');
    expect(baseOf('C:\\a\\b.stl')).toBe('b.stl');
  });

  it('knows models from images', () => {
    expect(isModelFile('x.fbx')).toBe(true);
    expect(isModelFile('x.usdz')).toBe(true);
    expect(isModelFile('x.png')).toBe(false);
    expect(isImageFile('x.JPEG')).toBe(true);
    expect(formatOf('x.vrml').id).toBe('wrl');
  });

  it('names the saved file after the model and the format', () => {
    expect(exportName('chair.glb', 'obj')).toBe('chair.obj');
    expect(exportName('C:\\x\\raccoon.png', 'stl-ascii')).toBe('raccoon.stl');
    expect(exportName('', 'usdz')).toBe('model.usdz');
    expect(exportFormat('nope').id).toBe('glb');
  });

  it('every import format has a loader and every export format a unique id', () => {
    expect(new Set(IMPORT_FORMATS.map((f) => f.id)).size).toBe(IMPORT_FORMATS.length);
    expect(new Set(EXPORT_FORMATS.map((f) => f.id)).size).toBe(EXPORT_FORMATS.length);
  });
});

describe('references between files', () => {
  it('finds the MTL of an OBJ and the textures of an MTL', () => {
    expect(references('a.obj', enc('mtllib my mat.mtl\nv 0 0 0\n'))).toEqual(['my mat.mtl']);
    expect(references('a.mtl', enc('newmtl m\nmap_Kd -s 1 1 1 tex/albedo.png\nbump normal.jpg\n')).sort())
      .toEqual(['normal.jpg', 'tex/albedo.png']);
  });

  it('finds the buffers and pictures of a .gltf but not embedded data', () => {
    const gltf = { buffers: [{ uri: 'scene.bin' }, { uri: 'data:application/octet-stream;base64,AAA=' }], images: [{ uri: 'tex%20a.png' }] };
    expect(references('s.gltf', enc(JSON.stringify(gltf))).sort()).toEqual(['scene.bin', 'tex a.png']);
  });

  it('gathers a whole chain (OBJ → MTL → texture)', async () => {
    const files = { 'a.mtl': enc('newmtl m\nmap_Kd t.png\n'), 't.png': new Uint8Array([1, 2, 3]) };
    const got = await gatherFiles({ name: 'a.obj', data: enc('mtllib a.mtl\n') }, async (rel) => files[rel] || null);
    expect([...got.keys()].sort()).toEqual(['a.mtl', 'a.obj', 't.png']);
  });
});

describe('saving and reading back', () => {
  const cube = () => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 3), new THREE.MeshStandardMaterial({ color: 0xff0000 }));
    const g = new THREE.Group();
    g.add(mesh);
    return g;
  };

  it('counts what a model holds', () => {
    const s = modelStats(cube());
    expect(s.meshes).toBe(1);
    expect(s.triangles).toBe(12);
    expect(s.size.map((n) => Math.round(n))).toEqual([1, 2, 3]);
  });

  for (const id of ['obj', 'stl', 'stl-ascii', 'ply', 'ply-ascii', '3mf', 'amf', 'dae', 'wrl', 'vtk', 'off', 'x3d', 'dxf', 'fbx', 'obj-zip']) {
    it(`round-trips ${id}`, async () => {
      const bytes = await exportModel(cube(), id);
      expect(bytes.length).toBeGreaterThan(50);
      const back = await loadModel(`x.${exportFormat(id).ext}`, bytes);
      const s = modelStats(back.object);
      expect(s.triangles).toBe(12);
      // Same size as saved: no unit conversion on the way back in.
      expect(s.size.map((n) => Math.round(n))).toEqual([1, 2, 3]);
    });
  }

  for (const id of ['pcd', 'xyz']) {
    it(`round-trips ${id} as points`, async () => {
      const bytes = await exportModel(cube(), id);
      const back = await loadModel(`x.${exportFormat(id).ext}`, bytes);
      expect(modelStats(back.object).points).toBe(cube().children[0].geometry.getAttribute('position').count);
    });
  }

  it('keeps colours in 3MF: the material, and per vertex when there are some', async () => {
    const back = await loadModel('x.3mf', await exportModel(cube(), '3mf'));
    let color = null;
    back.object.traverse((o) => { if (o.isMesh && !color) color = [].concat(o.material)[0].color; });
    expect(color.getHexString()).toBe('ff0000');

    const painted = cube();
    const geo = painted.children[0].geometry;
    const n = geo.getAttribute('position').count;
    geo.setAttribute('color', new THREE.Float32BufferAttribute(new Array(n).fill([0, 0, 1]).flat(), 3));
    // jsdom's selectors miss the prefixed <m:colorgroup> that browsers find
    // (the smoke test reads it back there), so look at the file itself.
    const { unzipSync, strFromU8 } = await import('three/examples/jsm/libs/fflate.module.js');
    const files = unzipSync(await exportModel(painted, '3mf'));
    const xml = strFromU8(files['3D/3dmodel.model']);
    expect(xml).toMatch(/<m:colorgroup id="2"><m:color color="#0000FF"\/>/);
    expect(xml).toMatch(/<triangle v1="\d+" v2="\d+" v3="\d+" pid="2" p1=/);
  });

  it('gives a glTF primitive without a material a plain one, not the metallic default', async () => {
    // One triangle, used by two primitives: one bare, one explicitly metallic.
    const tri = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer);
    const gltf = {
      asset: { version: '2.0' },
      buffers: [{ byteLength: 36 }],
      bufferViews: [{ buffer: 0, byteLength: 36 }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
      materials: [{ pbrMetallicRoughness: { metallicFactor: 1, roughnessFactor: 0.2 } }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }, { attributes: { POSITION: 0 }, material: 0 }] }],
      nodes: [{ mesh: 0 }],
      scenes: [{ nodes: [0] }],
    };
    let json = Buffer.from(JSON.stringify(gltf));
    json = Buffer.concat([json, Buffer.alloc(-json.length & 3, 0x20)]);
    const chunk = (type, data) => {
      const head = Buffer.alloc(8);
      head.writeUInt32LE(data.length, 0);
      head.writeUInt32LE(type, 4);
      return Buffer.concat([head, data]);
    };
    const body = Buffer.concat([chunk(0x4e4f534a, json), chunk(0x004e4942, tri)]);
    const head = Buffer.alloc(12);
    head.writeUInt32LE(0x46546c67, 0);
    head.writeUInt32LE(2, 4);
    head.writeUInt32LE(12 + body.length, 8);
    const back = await loadModel('x.glb', new Uint8Array(Buffer.concat([head, body])));
    const mats = [];
    back.object.traverse((o) => { if (o.isMesh) mats.push(o.material); });
    expect(mats.map((m) => [m.metalness, m.roughness])).toEqual([[0.05, 0.7], [1, 0.2]]);
  });

  for (const id of ['off', 'x3d', 'dxf', 'fbx', 'obj', 'obj-zip', 'dae', 'wrl', 'amf']) {
    it(`keeps the colour and the facing in ${id}`, async () => {
      const root = cube();
      root.children[0].scale.x = -1;             // mirrored: still facing out
      root.children[0].material.color.set('#3366cc');
      const back = (await loadModel(`x.${exportFormat(id).ext}`, await exportModel(root, id))).object;
      back.updateMatrixWorld(true);
      const colors = new Set();
      let volume = 0;
      back.traverse((o) => {
        if (!o.isMesh) return;
        const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry;
        const col = g.getAttribute('color');
        const m = [].concat(o.material)[0];
        for (let i = 0; i < g.getAttribute('position').count; i += 3) {
          const [a, b, c] = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(g.getAttribute('position'), i + k).applyMatrix4(o.matrixWorld));
          volume += a.dot(b.cross(c)) / 6;
          const tint = m.color.clone();
          if (col && m.vertexColors) tint.multiply(new THREE.Color(col.getX(i), col.getY(i), col.getZ(i)));
          colors.add(tint.getHexString());
        }
      });
      expect(volume).toBeCloseTo(6, 2);
      expect([...colors]).toEqual(['3366cc']);
    });
  }

  it('reads what other programs write in OFF, DXF and X3D', async () => {
    const off = await loadModel('a.off', enc('OFF # a comment\n\n4 2 0\n0 0 0\n1 0 0\n1 1 0\n0 1 0\n4 0 1 2 3 255 0 0\n3 0 1 2\n'));
    expect(modelStats(off.object).triangles).toBe(3);

    const pair = (...v) => v.join('\r\n');
    const dxf = pair(0, 'SECTION', 2, 'TABLES', 0, 'LAYER', 2, 'Blue', 62, 5, 0, 'ENDSEC',
      0, 'SECTION', 2, 'BLOCKS', 0, 'BLOCK', 2, 'B', 10, 1, 20, 0, 30, 0,
      0, 'POLYLINE', 8, 'Blue', 70, 64, 0, 'VERTEX', 10, 1, 20, 0, 30, 0, 70, 192, 0, 'VERTEX', 10, 2, 20, 0, 30, 0, 70, 192, 0, 'VERTEX', 10, 1, 20, 1, 30, 0, 70, 192,
      0, 'VERTEX', 70, 128, 71, 1, 72, -2, 73, 3, 0, 'SEQEND', 0, 'ENDBLK', 0, 'ENDSEC',
      0, 'SECTION', 2, 'ENTITIES', 0, 'INSERT', 2, 'B', 10, 5, 20, 0, 30, 0, 41, 2, 0, 'ENDSEC', 0, 'EOF');
    const d = (await loadModel('a.dxf', enc(dxf))).object;
    const box = new THREE.Box3().setFromObject(d);
    expect([box.min.x, box.max.x, box.max.y]).toEqual([5, 7, 1]);
    expect(new THREE.Color().fromBufferAttribute(d.geometry.getAttribute('color'), 0).getHexString()).toBe('0000ff');
    await expect(loadModel('a.dxf', enc(pair(0, 'SECTION', 2, 'ENTITIES', 0, 'LINE', 0, 'ENDSEC')))).rejects.toThrow(/no surfaces/);

    const x3d = (await loadModel('a.x3d', enc(`<X3D><Scene><Transform translation="1 2 3" rotation="0 0 1 1.5708" scale="2 1 1">
      <Shape DEF="S"><Appearance><Material diffuseColor="0 1 0"/></Appearance><Box size="2 1 1"/></Shape></Transform>
      <Shape USE="S"/></Scene></X3D>`))).object;
    expect(modelStats(x3d).meshes).toBe(2);
    const size = new THREE.Box3().setFromObject(x3d.children[0]).getSize(new THREE.Vector3());
    expect(size.toArray().map((n) => Number(n.toFixed(2)))).toEqual([1, 4, 1]);
  });

  it('opens a zip with the model in a folder, and says when there is none', async () => {
    const { zipSync, unzipSync } = await import('three/examples/jsm/libs/fflate.module.js');
    const files = unzipSync(await exportModel(cube(), 'obj-zip', { name: 'my box.glb' }));
    expect(Object.keys(files).sort()).toEqual(['my box.mtl', 'my box.obj']);
    const back = await loadModel('a.zip', zipSync(Object.fromEntries([...Object.entries(files).map(([k, v]) => [`deep/er/${k}`, v]), ['__MACOSX/a.glb', enc('x')]])));
    expect(back.format).toBe('zip');
    expect(modelStats(back.object).triangles).toBe(12);
    await expect(loadModel('a.zip', zipSync({ 'readme.txt': enc('x') }))).rejects.toThrow(/No 3D file/);
  });

  it('keeps each material of a mesh in FBX and OBJ', async () => {
    const g = new THREE.BoxGeometry(1, 1, 1);      // six groups
    const root = new THREE.Group().add(new THREE.Mesh(g, ['red', 'lime', 'blue', 'red', 'lime', 'blue'].map((c) => new THREE.MeshStandardMaterial({ color: c }))));
    for (const id of ['fbx', 'obj-zip']) {
      const colors = new Set();
      const back = (await loadModel(`x.${exportFormat(id).ext}`, await exportModel(root, id))).object;
      back.traverse((o) => { if (o.isMesh) for (const m of [].concat(o.material)) colors.add(m.color.getHexString()); });
      expect([...colors].sort(), id).toEqual(['0000ff', '00ff00', 'ff0000']);
      expect(modelStats(back).triangles).toBe(12);
    }
  });

  it('lists every format once in the program information, and the shell hands over the same files', async () => {
    const table = formatTable();
    expect(table.map((f) => f.id).sort()).toEqual(IMPORT_FORMATS.map((f) => f.id).sort());
    for (const f of EXPORT_FORMATS) expect(table.find((r) => r.ext.includes(f.ext))?.save, f.id).toBe(true);
    expect(table.find((f) => f.id === 'lwo').save).toBe(false);
    expect(exportFormatOf('C:\\a\\Chair.FBX').id).toBe('fbx');
    expect(exportFormatOf('chair')).toBeNull();
    const { readFileSync } = await import('node:fs');
    const rust = readFileSync('src-tauri/src/files.rs', 'utf8').split('OPENABLE')[1].split('];')[0];
    for (const e of MODEL_EXTENSIONS) expect(rust, e).toContain(`"${e}"`);
  });

  it('writes the unit it is told', async () => {
    const dae = new TextDecoder().decode(await exportModel(cube(), 'dae', { units: 'mm' }));
    expect(dae).toMatch(/<unit name="millimeter" meter="0.001"\/>/);
    const amf = new TextDecoder().decode(await exportModel(cube(), 'amf', { units: 'in' }));
    expect(amf).toMatch(/<amf unit="inch"/);
  });

  it('rejects unknown files', async () => {
    await expect(loadModel('x.txt', new Uint8Array(1))).rejects.toThrow(/Unsupported/);
  });
});
