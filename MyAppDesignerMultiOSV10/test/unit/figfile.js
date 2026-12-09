// Test helper (not a test): writes small .fig design files the way the design tool does, so the
// importer is tested against real bytes: a binary "kiwi" schema and a message encoded by it, both
// raw-deflate compressed, behind the 8-byte header and a version. `zipArchive` wraps a canvas with
// meta.json and pictures like the tool's own archives.

/** A growing byte buffer with the kiwi encodings. */
class Writer {
  constructor() { this.parts = []; }
  byte(v) { this.parts.push(v & 255); }
  varUint(v) {
    let value = v >>> 0;
    do {
      let b = value & 127;
      value >>>= 7;
      if (value) b |= 128;
      this.byte(b);
    } while (value);
  }
  varInt(v) { this.varUint((v << 1) ^ (v >> 31)); }
  varFloat(v) {
    const view = new DataView(new ArrayBuffer(4));
    view.setFloat32(0, v, true);
    let bits = view.getUint32(0, true);
    if (!bits) { this.byte(0); return; }
    // The exponent goes first (the decoder rotates it back).
    bits = ((bits >>> 23) | (bits << 9)) >>> 0;
    this.byte(bits); this.byte(bits >>> 8); this.byte(bits >>> 16); this.byte(bits >>> 24);
  }
  string(s) { for (const b of new TextEncoder().encode(s)) this.byte(b); this.byte(0); }
  bytes() { return Uint8Array.from(this.parts); }
}

const PRIMITIVES = ['bool', 'byte', 'int', 'uint', 'float', 'string', 'int64', 'uint64'];
const KINDS = ['ENUM', 'STRUCT', 'MESSAGE'];

/**
 * A schema from a compact description: { Name: { kind, fields: [[name, type, isArray?]] } }.
 * Enum fields are value names (numbered from 0); message fields are numbered from 1.
 */
export function schemaOf(spec) {
  const names = Object.keys(spec);
  return {
    definitions: names.map((name) => {
      const { kind, fields } = spec[name];
      return { name, kind, fields: fields.map((f, i) => (kind === 'ENUM' ? { name: f, type: 'uint', isArray: false, value: i } : { name: f[0], type: f[1], isArray: Boolean(f[2]), value: kind === 'MESSAGE' ? i + 1 : i })) };
    }),
  };
}

export function encodeSchema(schema) {
  const w = new Writer();
  const index = new Map(schema.definitions.map((d, i) => [d.name, i]));
  w.varUint(schema.definitions.length);
  for (const def of schema.definitions) {
    w.string(def.name);
    w.byte(KINDS.indexOf(def.kind));
    w.varUint(def.fields.length);
    for (const f of def.fields) {
      w.string(f.name);
      const prim = PRIMITIVES.indexOf(f.type);
      w.varInt(def.kind === 'ENUM' ? 0 : prim >= 0 ? ~prim : index.get(f.type));
      w.byte(f.isArray ? 1 : 0);
      w.varUint(f.value);
    }
  }
  return w.bytes();
}

export function encodeMessage(schema, value, rootName = 'Message') {
  const byName = new Map(schema.definitions.map((d) => [d.name, d]));
  const w = new Writer();
  const one = (type, v) => {
    switch (type) {
      case 'bool': w.byte(v ? 1 : 0); return;
      case 'byte': w.byte(v); return;
      case 'int': w.varInt(v); return;
      case 'uint': w.varUint(v); return;
      case 'float': w.varFloat(v); return;
      case 'string': w.string(v); return;
      default: def(type, v);
    }
  };
  const field = (f, v) => {
    if (!f.isArray) { one(f.type, v); return; }
    w.varUint(v.length);
    for (const item of v) one(f.type, item);
  };
  const def = (name, v) => {
    const d = byName.get(name);
    if (d.kind === 'ENUM') { const f = d.fields.find((x) => x.name === v); if (!f) throw new Error(`${name} has no ${v}`); w.varUint(f.value); return; }
    if (d.kind === 'STRUCT') { for (const f of d.fields) field(f, v[f.name]); return; }
    for (const f of d.fields) if (v[f.name] !== undefined) { w.varUint(f.value); field(f, v[f.name]); }
    for (const key of Object.keys(v)) if (!d.fields.some((f) => f.name === key)) throw new Error(`${name} has no field ${key}`);
    w.varUint(0);
  };
  def(rootName, value);
  return w.bytes();
}

async function deflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];

/** The schema of the test files: the fields the importer reads for the layers made here. */
export const FIG_SCHEMA = schemaOf({
  NodeType: { kind: 'ENUM', fields: ['NONE', 'DOCUMENT', 'CANVAS', 'FRAME', 'GROUP', 'RECTANGLE', 'ROUNDED_RECTANGLE', 'ELLIPSE', 'TEXT', 'SYMBOL', 'INSTANCE', 'STAR', 'REGULAR_POLYGON', 'LINE', 'VARIABLE_SET', 'VARIABLE', 'BOOLEAN_OPERATION'] },
  PaintType: { kind: 'ENUM', fields: ['SOLID', 'GRADIENT_LINEAR', 'GRADIENT_RADIAL', 'IMAGE'] },
  StackMode: { kind: 'ENUM', fields: ['NONE', 'HORIZONTAL', 'VERTICAL'] },
  ConstraintType: { kind: 'ENUM', fields: ['MIN', 'CENTER', 'MAX', 'STRETCH', 'SCALE'] },
  VariableResolvedType: { kind: 'ENUM', fields: ['BOOLEAN', 'FLOAT', 'STRING', 'COLOR'] },
  BooleanOperation: { kind: 'ENUM', fields: ['UNION', 'INTERSECT', 'SUBTRACT', 'XOR'] },
  GUID: { kind: 'STRUCT', fields: [['sessionID', 'uint'], ['localID', 'uint']] },
  Color: { kind: 'STRUCT', fields: [['r', 'float'], ['g', 'float'], ['b', 'float'], ['a', 'float']] },
  Vector: { kind: 'STRUCT', fields: [['x', 'float'], ['y', 'float']] },
  Matrix: { kind: 'STRUCT', fields: [['m00', 'float'], ['m01', 'float'], ['m02', 'float'], ['m10', 'float'], ['m11', 'float'], ['m12', 'float']] },
  ParentIndex: { kind: 'MESSAGE', fields: [['guid', 'GUID'], ['position', 'string']] },
  ColorStop: { kind: 'MESSAGE', fields: [['color', 'Color'], ['position', 'float']] },
  Image: { kind: 'MESSAGE', fields: [['hash', 'byte', true], ['name', 'string']] },
  Paint: { kind: 'MESSAGE', fields: [['type', 'PaintType'], ['color', 'Color'], ['opacity', 'float'], ['visible', 'bool'], ['stops', 'ColorStop', true], ['transform', 'Matrix'], ['image', 'Image'], ['originalImageWidth', 'uint'], ['originalImageHeight', 'uint']] },
  FontName: { kind: 'MESSAGE', fields: [['family', 'string'], ['style', 'string'], ['postscript', 'string']] },
  TextData: { kind: 'MESSAGE', fields: [['characters', 'string']] },
  GUIDPath: { kind: 'MESSAGE', fields: [['guids', 'GUID', true]] },
  SymbolOverride: { kind: 'MESSAGE', fields: [['guidPath', 'GUIDPath'], ['textData', 'TextData'], ['fillPaints', 'Paint', true], ['visible', 'bool']] },
  SymbolData: { kind: 'MESSAGE', fields: [['symbolID', 'GUID'], ['symbolOverrides', 'SymbolOverride', true]] },
  VariableSetMode: { kind: 'MESSAGE', fields: [['id', 'GUID'], ['name', 'string']] },
  VariableAnyValue: { kind: 'MESSAGE', fields: [['boolValue', 'bool'], ['textValue', 'string'], ['floatValue', 'float'], ['colorValue', 'Color']] },
  VariableData: { kind: 'MESSAGE', fields: [['value', 'VariableAnyValue']] },
  VariableDataValuesEntry: { kind: 'MESSAGE', fields: [['modeID', 'GUID'], ['variableData', 'VariableData']] },
  VariableDataValues: { kind: 'MESSAGE', fields: [['entries', 'VariableDataValuesEntry', true]] },
  VariableID: { kind: 'MESSAGE', fields: [['guid', 'GUID']] },
  PrototypeStartingPoint: { kind: 'MESSAGE', fields: [['name', 'string'], ['description', 'string']] },
  NodeChange: {
    kind: 'MESSAGE',
    fields: [
      ['guid', 'GUID'], ['parentIndex', 'ParentIndex'], ['type', 'NodeType'], ['name', 'string'], ['visible', 'bool'], ['opacity', 'float'],
      ['size', 'Vector'], ['transform', 'Matrix'], ['fillPaints', 'Paint', true], ['strokePaints', 'Paint', true], ['strokeWeight', 'float'],
      ['cornerRadius', 'float'], ['fontSize', 'float'], ['fontName', 'FontName'], ['textData', 'TextData'],
      ['stackMode', 'StackMode'], ['stackSpacing', 'float'], ['stackPadding', 'float'],
      ['horizontalConstraint', 'ConstraintType'], ['verticalConstraint', 'ConstraintType'], ['symbolData', 'SymbolData'], ['isStateGroup', 'bool'],
      ['count', 'uint'], ['booleanOperation', 'BooleanOperation'],
      ['variableSetModes', 'VariableSetMode', true], ['variableSetID', 'VariableID'], ['variableResolvedType', 'VariableResolvedType'], ['variableDataValues', 'VariableDataValues'],
      ['prototypeStartingPoint', 'PrototypeStartingPoint'], ['internalOnly', 'bool'],
    ],
  },
  Message: { kind: 'MESSAGE', fields: [['nodeChanges', 'NodeChange', true]] },
});

/** The bare canvas bytes of a design file with these node changes. */
export async function figCanvas(nodeChanges, { version = 48, schema = FIG_SCHEMA } = {}) {
  const chunks = [await deflate(encodeSchema(schema)), await deflate(encodeMessage(schema, { nodeChanges }))];
  const out = [...new TextEncoder().encode('fig-kiwi'), ...u32(version)];
  for (const c of chunks) out.push(...u32(c.length), ...c);
  return Uint8Array.from(out);
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (bytes) => { let c = 0xffffffff; for (const b of bytes) c = CRC_TABLE[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const u16 = (v) => [v & 255, (v >>> 8) & 255];

/** A ZIP archive (stored entries) of { name: bytes }. */
export function zipArchive(files) {
  const local = [];
  const central = [];
  let offset = 0;
  for (const [name, data] of Object.entries(files)) {
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
    const nameBytes = [...new TextEncoder().encode(name)];
    const crc = crc32(bytes);
    const head = [0x50, 0x4b, 3, 4, ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(crc), ...u32(bytes.length), ...u32(bytes.length), ...u16(nameBytes.length), ...u16(0), ...nameBytes];
    local.push(...head, ...bytes);
    central.push(0x50, 0x4b, 1, 2, ...u16(20), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(crc), ...u32(bytes.length), ...u32(bytes.length), ...u16(nameBytes.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset), ...nameBytes);
    offset += head.length + bytes.length;
  }
  const count = Object.keys(files).length;
  const end = [0x50, 0x4b, 5, 6, ...u16(0), ...u16(0), ...u16(count), ...u16(count), ...u32(central.length), ...u32(offset), ...u16(0)];
  return Uint8Array.from([...local, ...central, ...end]);
}

// ───────────────────────── building node changes

const guid = (localID) => ({ sessionID: 1, localID });
const matrix = (x = 0, y = 0) => ({ m00: 1, m01: 0, m02: x, m10: 0, m11: 1, m12: y });
const rgb = (hex, a = 1) => ({ r: parseInt(hex.slice(1, 3), 16) / 255, g: parseInt(hex.slice(3, 5), 16) / 255, b: parseInt(hex.slice(5, 7), 16) / 255, a });
export const solidPaint = (hex, opacity = 1) => ({ type: 'SOLID', color: rgb(hex), opacity, visible: true });

/** A node change: node(id, parentId, position, type, { name, x, y, w, h, …extra fields }). */
export function node(id, parentId, position, type, { name = type, x = 0, y = 0, w = 100, h = 100, ...extra } = {}) {
  const out = { guid: guid(id), type, name, visible: true, opacity: 1, size: { x: w, y: h }, transform: matrix(x, y), ...extra };
  if (parentId !== null) out.parentIndex = { guid: guid(parentId), position };
  return out;
}

/** A sample design: two pages, a card frame with auto layout, text, shapes, a component and two instances, a colour variable. */
export function sampleNodes() {
  return [
    node(0, null, '', 'DOCUMENT', { name: 'Document' }),
    node(1, 0, 'a', 'CANVAS', { name: 'Screens' }),
    node(2, 0, 'b', 'CANVAS', { name: 'Parts' }),
    node(10, 1, 'a', 'FRAME', { name: 'Home', x: 0, y: 0, w: 390, h: 844, fillPaints: [solidPaint('#FFFFFF')], prototypeStartingPoint: { name: 'Main flow', description: '' } }),
    node(11, 10, 'a', 'TEXT', { name: 'Title', x: 24, y: 64, w: 200, h: 34, fontSize: 28, fontName: { family: 'Inter', style: 'Bold', postscript: '' }, textData: { characters: 'Hello' }, fillPaints: [solidPaint('#1E1E1E')] }),
    node(12, 10, 'b', 'ROUNDED_RECTANGLE', { name: 'Card', x: 24, y: 120, w: 342, h: 180, cornerRadius: 16, fillPaints: [{ type: 'GRADIENT_LINEAR', opacity: 1, visible: true, stops: [{ color: rgb('#2F6BFF'), position: 0 }, { color: rgb('#FFFFFF'), position: 1 }], transform: matrix() }] }),
    node(13, 10, 'c', 'ELLIPSE', { name: 'Dot', x: 40, y: 340, w: 48, h: 48, fillPaints: [solidPaint('#E2459A')], strokePaints: [solidPaint('#000000')], strokeWeight: 2 }),
    node(14, 10, 'd', 'FRAME', { name: 'Row', x: 24, y: 420, w: 342, h: 56, stackMode: 'HORIZONTAL', stackSpacing: 12, stackPadding: 8, fillPaints: [] }),
    node(15, 14, 'a', 'RECTANGLE', { name: 'A', w: 40, h: 40, fillPaints: [solidPaint('#1FAA6B')] }),
    node(16, 14, 'b', 'RECTANGLE', { name: 'B', w: 40, h: 40, fillPaints: [solidPaint('#FFC53D')] }),
    node(17, 10, 'e', 'STAR', { name: 'Star', x: 300, y: 340, w: 40, h: 40, count: 5, fillPaints: [solidPaint('#FFC53D')] }),
    node(30, 2, 'a', 'SYMBOL', { name: 'Button', x: 0, y: 0, w: 120, h: 44, cornerRadius: 8, fillPaints: [solidPaint('#2F6BFF')] }),
    node(31, 30, 'a', 'TEXT', { name: 'Label', x: 16, y: 12, w: 88, h: 20, fontSize: 15, fontName: { family: 'Inter', style: 'Regular', postscript: '' }, textData: { characters: 'Go' }, fillPaints: [solidPaint('#FFFFFF')] }),
    node(18, 10, 'f', 'INSTANCE', { name: 'Button', x: 24, y: 760, w: 120, h: 44, symbolData: { symbolID: guid(30), symbolOverrides: [] } }),
    node(19, 10, 'g', 'INSTANCE', { name: 'Button 2', x: 200, y: 760, w: 120, h: 44, symbolData: { symbolID: guid(30), symbolOverrides: [{ guidPath: { guids: [guid(31)] }, textData: { characters: 'Stop' } }] } }),
    node(40, 0, 'c', 'VARIABLE_SET', { name: 'Theme', variableSetModes: [{ id: guid(41), name: 'Light' }, { id: guid(42), name: 'Dark' }] }),
    node(43, 40, 'a', 'VARIABLE', {
      name: 'color/bg', variableSetID: { guid: guid(40) }, variableResolvedType: 'COLOR',
      variableDataValues: { entries: [{ modeID: guid(41), variableData: { value: { colorValue: rgb('#FFFFFF') } } }, { modeID: guid(42), variableData: { value: { colorValue: rgb('#121212') } } }] },
    }),
  ];
}

/**
 * The example design file of samples/ (cargo xtask samples → example.<language>.fig): a sign-in screen and a
 * home screen with auto layout, cards, chips and a tab bar, a parts page with two components used as
 * instances (one with a text override), and a colour variable set with light and dark modes.
 */
export function exampleNodes(language = 'en') {
  const ko = language === 'ko';
  const L = (k, e) => (ko ? k : e);
  const font = (style = 'Regular') => ({ family: 'Inter', style, postscript: '' });
  const text = (id, parent, pos, characters, { size = 15, style = 'Regular', color = '#1E1E1E', ...rest } = {}) =>
    node(id, parent, pos, 'TEXT', { name: characters, w: rest.w ?? Math.ceil(Math.max(40, [...characters].reduce((sum, ch) => sum + (/[\u1100-\u11ff\uac00-\ud7af]/.test(ch) ? 1.05 : 0.62), 0) * size + 8)), h: rest.h ?? Math.round(size * 1.35), fontSize: size, fontName: font(style), textData: { characters }, fillPaints: [solidPaint(color)], ...rest });
  const gradient = (from, to) => [{ type: 'GRADIENT_LINEAR', opacity: 1, visible: true, stops: [{ color: rgb(from), position: 0 }, { color: rgb(to), position: 1 }], transform: matrix() }];
  const instance = (id, parent, pos, name, symbol, x, y, w, h, overrides = []) => node(id, parent, pos, 'INSTANCE', { name, x, y, w, h, symbolData: { symbolID: guid(symbol), symbolOverrides: overrides } });
  const label = (symbolText, characters) => [{ guidPath: { guids: [guid(symbolText)] }, textData: { characters } }];
  return [
    node(0, null, '', 'DOCUMENT', { name: 'Document' }),
    node(1, 0, 'a', 'CANVAS', { name: L('화면', 'Screens') }),
    node(2, 0, 'b', 'CANVAS', { name: L('부품', 'Parts') }),

    // ── sign in
    node(10, 1, 'a', 'FRAME', { name: L('로그인', 'Sign in'), x: 0, y: 0, w: 390, h: 844, fillPaints: [solidPaint('#FFFFFF')], prototypeStartingPoint: { name: L('시작', 'Start'), description: '' } }),
    node(11, 10, 'a', 'ELLIPSE', { name: L('로고', 'Logo'), x: 163, y: 96, w: 64, h: 64, fillPaints: gradient('#2F6BFF', '#8A5CF6') }),
    text(12, 10, 'b', L('다시 오신 걸 환영해요', 'Welcome back'), { size: 28, style: 'Bold', x: 24, y: 192, w: 342 }),
    text(13, 10, 'c', L('계정에 로그인해 여행을 이어 가세요.', 'Sign in to pick up your trips.'), { size: 15, color: '#6B7280', x: 24, y: 236, w: 342 }),
    node(14, 10, 'd', 'ROUNDED_RECTANGLE', { name: L('이메일 칸', 'Email field'), x: 24, y: 300, w: 342, h: 52, cornerRadius: 12, fillPaints: [solidPaint('#F7F8FA')], strokePaints: [solidPaint('#D9DFEA')], strokeWeight: 1 }),
    text(15, 10, 'e', L('이메일', 'Email'), { color: '#9AA3B2', x: 40, y: 316 }),
    node(16, 10, 'f', 'ROUNDED_RECTANGLE', { name: L('비밀번호 칸', 'Password field'), x: 24, y: 368, w: 342, h: 52, cornerRadius: 12, fillPaints: [solidPaint('#F7F8FA')], strokePaints: [solidPaint('#D9DFEA')], strokeWeight: 1 }),
    text(17, 10, 'g', L('비밀번호', 'Password'), { color: '#9AA3B2', x: 40, y: 384 }),
    instance(18, 10, 'h', L('로그인 버튼', 'Sign in button'), 30, 24, 452, 342, 52, label(31, L('로그인', 'Sign in'))),
    text(19, 10, 'i', L('계정 만들기', 'Create an account'), { color: '#2F6BFF', style: 'Bold', x: 24, y: 532, w: 342 }),

    // ── home
    node(50, 1, 'b', 'FRAME', { name: L('홈', 'Home'), x: 450, y: 0, w: 390, h: 844, fillPaints: [solidPaint('#F4F6FB')] }),
    text(51, 50, 'a', L('안녕하세요', 'Hello'), { color: '#6B7280', x: 24, y: 64 }),
    text(52, 50, 'b', L('오늘의 추천', 'Picked for today'), { size: 26, style: 'Bold', x: 24, y: 88, w: 342 }),
    node(53, 50, 'c', 'FRAME', { name: L('칩', 'Chips'), x: 24, y: 140, w: 342, h: 36, stackMode: 'HORIZONTAL', stackSpacing: 8, fillPaints: [] }),
    instance(54, 53, 'a', L('칩 전체', 'Chip all'), 33, 0, 0, 72, 32, label(34, L('전체', 'All'))),
    instance(55, 53, 'b', L('칩 바다', 'Chip sea'), 33, 0, 0, 72, 32, label(34, L('바다', 'Sea'))),
    instance(56, 53, 'c', L('칩 산', 'Chip hills'), 33, 0, 0, 72, 32, label(34, L('산', 'Hills'))),
    node(57, 50, 'd', 'FRAME', { name: L('카드 목록', 'Cards'), x: 24, y: 196, w: 342, h: 520, stackMode: 'VERTICAL', stackSpacing: 16, fillPaints: [] }),
    node(58, 57, 'a', 'FRAME', { name: L('카드 1', 'Card 1'), w: 342, h: 240, cornerRadius: 16, fillPaints: [solidPaint('#FFFFFF')] }),
    node(59, 58, 'a', 'ROUNDED_RECTANGLE', { name: L('사진', 'Photo'), x: 0, y: 0, w: 342, h: 150, cornerRadius: 16, fillPaints: gradient('#2F6BFF', '#BFD3FF') }),
    text(60, 58, 'b', L('바다 여행', 'Seaside trip'), { size: 18, style: 'Bold', x: 16, y: 166, w: 300 }),
    text(61, 58, 'c', L('3박 4일 · 부산', '4 days · Busan'), { size: 13, color: '#6B7280', x: 16, y: 196, w: 300 }),
    node(62, 57, 'b', 'FRAME', { name: L('카드 2', 'Card 2'), w: 342, h: 240, cornerRadius: 16, fillPaints: [solidPaint('#FFFFFF')] }),
    node(63, 62, 'a', 'ROUNDED_RECTANGLE', { name: L('사진', 'Photo'), x: 0, y: 0, w: 342, h: 150, cornerRadius: 16, fillPaints: gradient('#1FAA6B', '#C9F2DF') }),
    text(64, 62, 'b', L('산책 코스', 'Forest walk'), { size: 18, style: 'Bold', x: 16, y: 166, w: 300 }),
    text(65, 62, 'c', L('2시간 · 서울', '2 hours · Seoul'), { size: 13, color: '#6B7280', x: 16, y: 196, w: 300 }),
    node(66, 50, 'e', 'FRAME', { name: L('탭 막대', 'Tab bar'), x: 0, y: 764, w: 390, h: 80, stackMode: 'HORIZONTAL', stackSpacing: 64, stackPadding: 28, fillPaints: [solidPaint('#FFFFFF')], strokePaints: [solidPaint('#E5E7EB')], strokeWeight: 1 }),
    node(67, 66, 'a', 'ELLIPSE', { name: L('홈 탭', 'Home tab'), w: 24, h: 24, fillPaints: [solidPaint('#2F6BFF')] }),
    node(68, 66, 'b', 'ELLIPSE', { name: L('찾기 탭', 'Search tab'), w: 24, h: 24, fillPaints: [solidPaint('#C4CAD4')] }),
    node(69, 66, 'c', 'STAR', { name: L('저장 탭', 'Saved tab'), w: 24, h: 24, count: 5, fillPaints: [solidPaint('#C4CAD4')] }),
    node(70, 66, 'd', 'ELLIPSE', { name: L('나 탭', 'Me tab'), w: 24, h: 24, fillPaints: [solidPaint('#C4CAD4')] }),

    // ── parts: the components
    node(30, 2, 'a', 'SYMBOL', { name: L('버튼', 'Button'), x: 0, y: 0, w: 342, h: 52, cornerRadius: 12, fillPaints: [solidPaint('#2F6BFF')] }),
    text(31, 30, 'a', L('버튼', 'Button'), { color: '#FFFFFF', style: 'Bold', x: 24, y: 15, w: 294 }),
    node(33, 2, 'b', 'SYMBOL', { name: L('칩', 'Chip'), x: 0, y: 100, w: 72, h: 32, cornerRadius: 16, fillPaints: [solidPaint('#FFFFFF')], strokePaints: [solidPaint('#D9DFEA')], strokeWeight: 1 }),
    text(34, 33, 'a', L('칩', 'Chip'), { size: 13, x: 16, y: 7, w: 40 }),

    // ── colour variables, light and dark
    node(40, 0, 'c', 'VARIABLE_SET', { name: L('테마', 'Theme'), variableSetModes: [{ id: guid(41), name: L('라이트', 'Light') }, { id: guid(42), name: L('다크', 'Dark') }] }),
    ...[[43, 'color/bg', '#FFFFFF', '#121212'], [44, 'color/text', '#1E1E1E', '#F2F2F2'], [45, 'color/primary', '#2F6BFF', '#6C9BFF']].map(([id, name, light, dark], i) => node(id, 40, String.fromCharCode(97 + i), 'VARIABLE', {
      name, variableSetID: { guid: guid(40) }, variableResolvedType: 'COLOR',
      variableDataValues: { entries: [{ modeID: guid(41), variableData: { value: { colorValue: rgb(light) } } }, { modeID: guid(42), variableData: { value: { colorValue: rgb(dark) } } }] },
    })),
  ];
}
