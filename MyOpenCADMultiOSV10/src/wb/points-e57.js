// E57 point clouds (ASTM E2807): the file is pages of 1020 bytes plus a CRC-32C each; a 48-byte header points to
// an XML description and binary sections. Each scan is a "points" CompressedVector whose records are packed in
// data packets, one byte stream per field (floats raw, integers bit-packed). Reading takes Cartesian or spherical
// coordinates (Float, ScaledInteger or Integer), the colour fields and the scan pose; writing stores x, y, z as
// doubles and the colour as 8-bit integers, one scan per cloud.

const PAGE = 1024; const DATA = 1020;
const enc = (s) => new TextEncoder().encode(s);
const dec = (b) => new TextDecoder().decode(b);

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0x82f63b78 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
/** CRC-32C (Castagnoli) of bytes. */
export function crc32c(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Physical file offset of a logical offset (pages carry 4 CRC bytes). */
export const physicalOf = (logical) => Math.floor(logical / DATA) * PAGE + (logical % DATA);
/** Logical bytes of a paged file (the CRCs dropped). */
function unpage(bytes) {
  const pages = Math.ceil(bytes.length / PAGE);
  const out = new Uint8Array(pages * DATA);
  for (let p = 0; p < pages; p++) out.set(bytes.subarray(p * PAGE, Math.min(bytes.length, p * PAGE + DATA)), p * DATA);
  return out;
}
const logicalOf = (physical) => Math.floor(physical / PAGE) * DATA + (physical % PAGE);

// ───────────────────────── reading

const attrOf = (tag, name) => new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`).exec(tag)?.[1];
const numberIn = (xml, name) => { const m = new RegExp(`<${name}\\b[^>]*>\\s*([^<\\s]+)\\s*</${name}>`).exec(xml); return m ? Number(m[1]) : null; };

/** Fields of a prototype: [{ name, type, precision, min, max, scale, offset }]. */
function prototypeFields(xml) {
  const body = /<prototype\b[^>]*>([\s\S]*?)<\/prototype>/.exec(xml)?.[1] ?? '';
  const out = [];
  for (const m of body.matchAll(/<([A-Za-z0-9_]+)\b([^>]*?)(\/>|>[\s\S]*?<\/\1>)/g)) {
    const tag = m[2];
    out.push({ name: m[1], type: attrOf(tag, 'type'), precision: attrOf(tag, 'precision') ?? 'double', min: Number(attrOf(tag, 'minimum') ?? 0), max: Number(attrOf(tag, 'maximum') ?? 0), scale: Number(attrOf(tag, 'scale') ?? 1), offset: Number(attrOf(tag, 'offset') ?? 0) });
  }
  return out;
}

/** Values of one byte stream: n records of a field. */
function decodeStream(buf, f, n) {
  const out = new Float64Array(n);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (f.type === 'Float') {
    const size = f.precision === 'single' ? 4 : 8;
    for (let i = 0; i < n && (i + 1) * size <= buf.length; i++) out[i] = size === 4 ? dv.getFloat32(i * size, true) : dv.getFloat64(i * size, true);
    return out;
  }
  const range = Math.max(0, f.max - f.min);
  const bits = range > 0 ? Math.ceil(Math.log2(range + 1)) : 0;
  for (let i = 0; i < n; i++) {
    let raw = 0;
    if (bits) {
      let bit = i * bits; let got = 0; let mul = 1;
      while (got < bits) {
        const byte = buf[bit >> 3] ?? 0; const off = bit & 7; const take = Math.min(8 - off, bits - got);
        raw += ((byte >> off) & ((1 << take) - 1)) * mul;
        mul *= 2 ** take; got += take; bit += take;
      }
    }
    const v = raw + f.min;
    out[i] = f.type === 'ScaledInteger' ? v * f.scale + f.offset : v;
  }
  return out;
}

/** Rotation of a quaternion (w, x, y, z) applied to [x, y, z]. */
function rotateQ([w, x, y, z], p) {
  const ix = w * p[0] + y * p[2] - z * p[1]; const iy = w * p[1] + z * p[0] - x * p[2]; const iz = w * p[2] + x * p[1] - y * p[0]; const iw = -x * p[0] - y * p[1] - z * p[2];
  return [ix * w + iw * -x + iy * -z - iz * -y, iy * w + iw * -y + iz * -x - ix * -z, iz * w + iw * -z + ix * -y - iy * -x];
}

/** The scans of an E57 file: [{ name, points: Float32Array (x y z), colors: Uint8Array | null }]. */
export function readE57(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (dec(b.subarray(0, 8)) !== 'ASTM-E57') throw Object.assign(new Error('not an E57 file'), { code: 'format.badE57' });
  const hv = new DataView(b.buffer, b.byteOffset, 48);
  const xmlPhysical = Number(hv.getBigUint64(24, true)); const xmlLength = Number(hv.getBigUint64(32, true));
  const L = unpage(b);
  const xml = dec(L.subarray(logicalOf(xmlPhysical), logicalOf(xmlPhysical) + xmlLength));
  const scans = [];
  const data3D = /<data3D\b[^>]*>([\s\S]*?)<\/data3D>/.exec(xml)?.[1] ?? '';
  for (const child of data3D.matchAll(/<vectorChild\b[^>]*>([\s\S]*?)<\/vectorChild>/g)) {
    const scan = child[1];
    const pointsTag = /<points\b[^>]*>/.exec(scan)?.[0];
    if (!pointsTag) continue;
    const fileOffset = Number(attrOf(pointsTag, 'fileOffset')); const count = Number(attrOf(pointsTag, 'recordCount'));
    const fields = prototypeFields(scan);
    const lv = new DataView(L.buffer);
    const sec = logicalOf(fileOffset);
    let at = logicalOf(Number(lv.getBigUint64(sec + 16, true)));
    const streams = fields.map(() => []);
    const end = sec + Number(lv.getBigUint64(sec + 8, true));
    while (at < end && at + 4 <= L.length) {
      const type = L[at]; const length = lv.getUint16(at + 2, true) + 1;
      if (type === 1) {
        const n = lv.getUint16(at + 4, true);
        let p = at + 6 + 2 * n;
        for (let s = 0; s < n; s++) { const l = lv.getUint16(at + 6 + 2 * s, true); if (streams[s]) streams[s].push(L.subarray(p, p + l)); p += l; }
      }
      at += length;
    }
    const values = {};
    fields.forEach((f, i) => { const total = streams[i].reduce((s, x) => s + x.length, 0); const buf = new Uint8Array(total); let o = 0; for (const x of streams[i]) { buf.set(x, o); o += x.length; } values[f.name] = decodeStream(buf, f, count); });
    const P = new Float32Array(count * 3);
    const quat = /<rotation\b[\s\S]*?<\/rotation>/.exec(scan)?.[0]; const trans = /<translation\b[\s\S]*?<\/translation>/.exec(scan)?.[0];
    const q = quat ? ['w', 'x', 'y', 'z'].map((k) => numberIn(quat, k) ?? (k === 'w' ? 1 : 0)) : null; const t = trans ? ['x', 'y', 'z'].map((k) => numberIn(trans, k) ?? 0) : [0, 0, 0];
    for (let i = 0; i < count; i++) {
      let p;
      if (values.cartesianX) p = [values.cartesianX[i], values.cartesianY?.[i] ?? 0, values.cartesianZ?.[i] ?? 0];
      else { const r = values.sphericalRange?.[i] ?? 0; const az = values.sphericalAzimuth?.[i] ?? 0; const el = values.sphericalElevation?.[i] ?? 0; p = [r * Math.cos(el) * Math.cos(az), r * Math.cos(el) * Math.sin(az), r * Math.sin(el)]; }
      if (q) p = rotateQ(q, p);
      P[3 * i] = (p[0] + t[0]) * E57_UNIT; P[3 * i + 1] = (p[1] + t[1]) * E57_UNIT; P[3 * i + 2] = (p[2] + t[2]) * E57_UNIT;
    }
    let colors = null;
    if (values.colorRed && values.colorGreen && values.colorBlue) {
      const fr = fields.find((f) => f.name === 'colorRed'); const span = Math.max(1, fr.max - fr.min);
      colors = new Uint8Array(count * 3);
      for (let i = 0; i < count; i++) for (const [k, key] of ['colorRed', 'colorGreen', 'colorBlue'].entries()) colors[3 * i + k] = Math.round(((values[key][i] - fr.min) / span) * 255);
    }
    scans.push({ name: /<name\b[^>]*>(?:<!\[CDATA\[)?([^<\]]*)/.exec(scan)?.[1] ?? '', points: P, colors });
  }
  return scans;
}

// ───────────────────────── writing

const guid = () => `{${Array.from({ length: 16 }, () => Math.floor(Math.random() * 256).toString(16).padStart(2, '0')).join('').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')}}`;

/** E57 bytes of clouds [{ name, points (x y z, mm), colors (0…255 rgb) | null }]; coordinates are written in metres. */
export function writeE57(clouds) {
  const parts = []; let logical = 48; const scansXml = [];
  for (const c of clouds) {
    const n = c.points.length / 3; const colored = Boolean(c.colors && c.colors.length === c.points.length);
    while (logical % 4) logical++;
    const sectionStart = logical;
    const perRecord = 24 + (colored ? 3 : 0); const ns = colored ? 6 : 3;
    const perPacket = Math.max(1, Math.floor((60000 - 6 - 2 * ns) / perRecord));
    const packets = [];
    for (let s = 0; s < n; s += perPacket) {
      const k = Math.min(perPacket, n - s);
      const lens = [k * 8, k * 8, k * 8, ...(colored ? [k, k, k] : [])];
      let size = 6 + 2 * ns + lens.reduce((a, x) => a + x, 0); while (size % 4) size++;
      const pk = new Uint8Array(size); const dv = new DataView(pk.buffer);
      pk[0] = 1; dv.setUint16(2, size - 1, true); dv.setUint16(4, ns, true);
      lens.forEach((l, i) => dv.setUint16(6 + 2 * i, l, true));
      let o = 6 + 2 * ns;
      for (let axis = 0; axis < 3; axis++) for (let i = 0; i < k; i++) { dv.setFloat64(o, c.points[3 * (s + i) + axis] / 1000, true); o += 8; }
      if (colored) for (let ch = 0; ch < 3; ch++) for (let i = 0; i < k; i++) pk[o++] = c.colors[3 * (s + i) + ch];
      packets.push(pk);
    }
    const header = new Uint8Array(32); const hv = new DataView(header.buffer);
    const sectionLength = 32 + packets.reduce((a, p) => a + p.length, 0);
    header[0] = 1; hv.setBigUint64(8, BigInt(sectionLength), true); hv.setBigUint64(16, BigInt(physicalOf(sectionStart + 32)), true); hv.setBigUint64(24, 0n, true);
    parts.push({ at: sectionStart, bytes: header }); let p = sectionStart + 32;
    for (const pk of packets) { parts.push({ at: p, bytes: pk }); p += pk.length; }
    logical = p;
    const lim = (axis) => { let lo = Infinity; let hi = -Infinity; for (let i = axis; i < c.points.length; i += 3) { const v = c.points[i] / 1000; if (v < lo) lo = v; if (v > hi) hi = v; } return n ? [lo, hi] : [0, 0]; };
    const [x, y, z] = [0, 1, 2].map(lim);
    const field = (name, [lo, hi]) => `<${name} type="Float" precision="double" minimum="${lo}" maximum="${hi}"/>`;
    scansXml.push(`    <vectorChild type="Structure">
      <guid type="String"><![CDATA[${guid()}]]></guid>
      <name type="String"><![CDATA[${String(c.name ?? 'scan').replace(/]]>/g, '')}]]></name>
      <description type="String"><![CDATA[MyOpenCAD point cloud]]></description>
      <points type="CompressedVector" fileOffset="${physicalOf(sectionStart)}" recordCount="${n}">
        <prototype type="Structure">${field('cartesianX', x)}${field('cartesianY', y)}${field('cartesianZ', z)}${colored ? '<colorRed type="Integer" minimum="0" maximum="255"/><colorGreen type="Integer" minimum="0" maximum="255"/><colorBlue type="Integer" minimum="0" maximum="255"/>' : ''}</prototype>
        <codecs type="Vector" allowHeterogeneousChildren="1"></codecs>
      </points>
      <cartesianBounds type="Structure"><xMinimum type="Float">${x[0]}</xMinimum><xMaximum type="Float">${x[1]}</xMaximum><yMinimum type="Float">${y[0]}</yMinimum><yMaximum type="Float">${y[1]}</yMaximum><zMinimum type="Float">${z[0]}</zMinimum><zMaximum type="Float">${z[1]}</zMaximum></cartesianBounds>
      ${colored ? '<colorLimits type="Structure"><colorRedMinimum type="Integer">0</colorRedMinimum><colorRedMaximum type="Integer">255</colorRedMaximum><colorGreenMinimum type="Integer">0</colorGreenMinimum><colorGreenMaximum type="Integer">255</colorGreenMaximum><colorBlueMinimum type="Integer">0</colorBlueMinimum><colorBlueMaximum type="Integer">255</colorBlueMaximum></colorLimits>' : ''}
    </vectorChild>`);
  }
  while (logical % 4) logical++;
  const xml = enc(`<?xml version="1.0" encoding="UTF-8"?>
<e57Root type="Structure" xmlns="http://www.astm.org/COMMIT/E57/2010-e57-v1.0">
  <formatName type="String"><![CDATA[ASTM E57 3D Imaging Data File]]></formatName>
  <guid type="String"><![CDATA[${guid()}]]></guid>
  <versionMajor type="Integer">1</versionMajor>
  <versionMinor type="Integer">0</versionMinor>
  <e57LibraryVersion type="String"><![CDATA[MyOpenCAD]]></e57LibraryVersion>
  <coordinateMetadata type="String"><![CDATA[]]></coordinateMetadata>
  <creationDateTime type="Structure"><dateTimeValue type="Float">${(Date.now() / 1000).toFixed(3)}</dateTimeValue></creationDateTime>
  <data3D type="Vector" allowHeterogeneousChildren="1">
${scansXml.join('\n')}
  </data3D>
  <images2D type="Vector" allowHeterogeneousChildren="1"></images2D>
</e57Root>
`);
  const xmlAt = logical; parts.push({ at: xmlAt, bytes: xml }); logical += xml.length;
  const pages = Math.ceil(logical / DATA);
  const L = new Uint8Array(pages * DATA);
  for (const part of parts) L.set(part.bytes, part.at);
  const head = new DataView(L.buffer, 0, 48);
  L.set(enc('ASTM-E57'), 0); head.setUint32(8, 1, true); head.setUint32(12, 0, true);
  head.setBigUint64(16, BigInt(pages * PAGE), true); head.setBigUint64(24, BigInt(physicalOf(xmlAt)), true); head.setBigUint64(32, BigInt(xml.length), true); head.setBigUint64(40, BigInt(PAGE), true);
  const out = new Uint8Array(pages * PAGE); const ov = new DataView(out.buffer);
  for (let p = 0; p < pages; p++) { const page = L.subarray(p * DATA, (p + 1) * DATA); out.set(page, p * PAGE); ov.setUint32(p * PAGE + DATA, crc32c(page), false); }
  return out;
}

/** Points read back in millimetres (E57 stores metres). */
export const E57_UNIT = 1000;
