// The add-ons that come with the program (Tools › Add-on manager): macros (Python or JavaScript) and Python
// workbenches, each with its name and description in Korean and English, a version, an author, what it needs and
// its files. Installing one copies it into the program's add-on storage; nothing runs before the user trusts it.
//
// An add-on: { id, kind: 'macro' | 'workbench', language: 'python' | 'js', version, author, icon,
//              name: { ko, en }, description: { ko, en }, dependencies: [module or add-on id], main, files: { name: text } }

const AUTHOR = 'MyOpenCAD';

const GEAR_PY = `# Spur gear: an involute spur gear from its module, number of teeth and face width, with a bore.
# Change the numbers below and run the macro again.
__Name__ = 'Spur gear'
__Version__ = '1.0.0'
__Author__ = 'MyOpenCAD'
import math
import App
import Part

MODULE = 2.0           # tooth size, mm
TEETH = 24
WIDTH = 8.0            # face width, mm
PRESSURE_ANGLE = 20.0  # degrees
BORE = 8.0             # bore diameter, mm (0: none)


def involute_outline(module, teeth, pressure_angle, addendum=1.0, dedendum=1.25, steps=8):
    """Points (x, y) of an involute gear outline, tooth after tooth."""
    pa = math.radians(pressure_angle)
    rp = module * teeth / 2.0
    rb = rp * math.cos(pa)
    ra = rp + addendum * module
    rf = rp - dedendum * module
    half = math.pi / (2 * teeth) + (math.tan(pa) - pa)
    tmax = math.sqrt(max(ra * ra / (rb * rb) - 1.0, 0.0))
    flank = []
    for i in range(steps + 1):
        t = tmax * i / steps
        flank.append((rb * math.sqrt(1 + t * t), t - math.atan(t)))
    pts = []
    for k in range(teeth):
        c = 2 * math.pi * k / teeth
        pts.append((rf, c - half))
        pts += [(r, c - half + a) for r, a in flank]
        pts += [(r, c + half - a) for r, a in reversed(flank)]
        pts.append((rf, c + half))
    return [(r * math.cos(a), r * math.sin(a)) for r, a in pts]


doc = App.ActiveDocument or App.newDocument('Gear')
outline = [App.Vector(x, y, 0) for x, y in involute_outline(MODULE, TEETH, PRESSURE_ANGLE)]
face = Part.Face(Part.makePolygon(outline, True))
gear = face.extrude(App.Vector(0, 0, WIDTH))
if BORE > 0:
    gear = gear.cut(Part.makeCylinder(BORE / 2.0, WIDTH + 2, App.Vector(0, 0, -1)))
Part.show(gear, 'Gear')
doc.recompute()
print('Spur gear: module %g, %d teeth, pitch diameter %g mm, outside diameter %g mm' % (MODULE, TEETH, MODULE * TEETH, MODULE * (TEETH + 2)))
`;

const SPLINE_PY = `# Involute spline shaft: an external involute spline (30 degree pressure angle, flat root) on a round shaft.
# Change the numbers below and run the macro again.
__Name__ = 'Involute spline'
__Version__ = '1.0.0'
__Author__ = 'MyOpenCAD'
import math
import App
import Part

MODULE = 1.25          # mm
TEETH = 18
PRESSURE_ANGLE = 30.0  # degrees
SPLINE_LENGTH = 25.0   # mm
SHAFT_LENGTH = 40.0    # plain shaft after the spline, mm


def spline_outline(module, teeth, pressure_angle, steps=6):
    """Points (x, y) of an external involute spline: major diameter m(z+1), minor diameter m(z-1.5)."""
    pa = math.radians(pressure_angle)
    rp = module * teeth / 2.0
    rb = rp * math.cos(pa)
    ra = rp + 0.5 * module
    rf = rp - 0.75 * module
    half = math.pi / (2 * teeth) + (math.tan(pa) - pa)
    t0 = math.sqrt(max(rf * rf / (rb * rb) - 1.0, 0.0))
    t1 = math.sqrt(max(ra * ra / (rb * rb) - 1.0, 0.0))
    flank = []
    for i in range(steps + 1):
        t = t0 + (t1 - t0) * i / steps
        flank.append((rb * math.sqrt(1 + t * t), t - math.atan(t)))
    pts = []
    for k in range(teeth):
        c = 2 * math.pi * k / teeth
        pts += [(r, c - half + a) for r, a in flank]
        pts += [(r, c + half - a) for r, a in reversed(flank)]
    return [(r * math.cos(a), r * math.sin(a)) for r, a in pts], rf


doc = App.ActiveDocument or App.newDocument('Spline')
points, root = spline_outline(MODULE, TEETH, PRESSURE_ANGLE)
spline = Part.Face(Part.makePolygon([App.Vector(x, y, 0) for x, y in points], True)).extrude(App.Vector(0, 0, SPLINE_LENGTH))
shaft = Part.makeCylinder(root, SHAFT_LENGTH, App.Vector(0, 0, -SHAFT_LENGTH))
Part.show(spline.fuse(shaft), 'SplineShaft')
doc.recompute()
print('Involute spline: module %g, %d teeth, major diameter %g mm, minor diameter %g mm' % (MODULE, TEETH, MODULE * (TEETH + 1), MODULE * (TEETH - 1.5)))
`;

const FASTENERS_PY = `# Fasteners workbench: hex bolts, hex nuts and plain washers in metric sizes (M3 to M16).
# Next size picks the size the buttons make.
__Name__ = 'Fasteners'
__Version__ = '1.1.0'
__Author__ = 'MyOpenCAD'
import math
import App
import Gui
import Part

# size: (thread diameter d, across flats s, head height k, nut height m, washer outer diameter)
SIZES = {
    'M3': (3.0, 5.5, 2.0, 2.4, 7.0), 'M4': (4.0, 7.0, 2.8, 3.2, 9.0), 'M5': (5.0, 8.0, 3.5, 4.7, 10.0),
    'M6': (6.0, 10.0, 4.0, 5.2, 12.0), 'M8': (8.0, 13.0, 5.3, 6.8, 16.0), 'M10': (10.0, 16.0, 6.4, 8.4, 20.0),
    'M12': (12.0, 18.0, 7.5, 10.8, 24.0), 'M16': (16.0, 24.0, 10.0, 14.8, 30.0),
}
ORDER = ['M3', 'M4', 'M5', 'M6', 'M8', 'M10', 'M12', 'M16']
state = {'size': 'M8', 'length': 30.0, 'count': 0}


def hex_prism(across_flats, height, z=0.0):
    r = across_flats / math.sqrt(3.0)
    pts = [App.Vector(r * math.cos(math.radians(30 + 60 * i)), r * math.sin(math.radians(30 + 60 * i)), z) for i in range(6)]
    return Part.Face(Part.makePolygon(pts, True)).extrude(App.Vector(0, 0, height))


def place(shape):
    """Side by side along X, so new parts do not land on each other."""
    x = state['count'] * 40.0
    state['count'] += 1
    return shape.translate(App.Vector(x, 0, 0)) or shape


def doc():
    return App.ActiveDocument or App.newDocument('Fasteners')


def hex_bolt(size, length):
    d, s, k, m, dw = SIZES[size]
    head = hex_prism(s, k)
    shank = Part.makeCylinder(d / 2.0, length, App.Vector(0, 0, -length))
    return head.fuse(shank)


def hex_nut(size):
    d, s, k, m, dw = SIZES[size]
    return hex_prism(s, m).cut(Part.makeCylinder(d / 2.0, m + 2, App.Vector(0, 0, -1)))


def washer(size):
    d, s, k, m, dw = SIZES[size]
    h = max(0.5, round(d * 0.18, 1))
    return Part.makeCylinder(dw / 2.0, h).cut(Part.makeCylinder(d * 0.54, h + 2, App.Vector(0, 0, -1)))


class HexBolt:
    def GetResources(self):
        return {'MenuText': 'Hex bolt', 'ToolTip': 'A hex head bolt of the chosen size, 30 mm long', 'Pixmap': 'addonFastener'}

    def Activated(self):
        doc()
        shape = hex_bolt(state['size'], state['length'])
        Part.show(place(shape), 'Bolt_%s_%g' % (state['size'], state['length']))
        App.ActiveDocument.recompute()


class HexNut:
    def GetResources(self):
        return {'MenuText': 'Hex nut', 'ToolTip': 'A hex nut of the chosen size'}

    def Activated(self):
        doc()
        Part.show(place(hex_nut(state['size'])), 'Nut_%s' % state['size'])
        App.ActiveDocument.recompute()


class Washer:
    def GetResources(self):
        return {'MenuText': 'Washer', 'ToolTip': 'A plain washer of the chosen size'}

    def Activated(self):
        doc()
        Part.show(place(washer(state['size'])), 'Washer_%s' % state['size'])
        App.ActiveDocument.recompute()


class NextSize:
    def GetResources(self):
        return {'MenuText': 'Next size', 'ToolTip': 'Steps the fastener size M3, M4 … M16'}

    def Activated(self):
        state['size'] = ORDER[(ORDER.index(state['size']) + 1) % len(ORDER)]
        print('Fastener size: %s' % state['size'])


Gui.addCommand('Fastener_HexBolt', HexBolt())
Gui.addCommand('Fastener_HexNut', HexNut())
Gui.addCommand('Fastener_Washer', Washer())
Gui.addCommand('Fastener_NextSize', NextSize())


class FastenersWorkbench(Gui.Workbench):
    MenuText = 'Fasteners'
    ToolTip = 'Metric hex bolts, nuts and washers'

    def Initialize(self):
        items = ['Fastener_HexBolt', 'Fastener_HexNut', 'Fastener_Washer', 'Separator', 'Fastener_NextSize']
        self.appendToolbar('Fasteners', items)
        self.appendMenu('Fasteners', items)


Gui.addWorkbench(FastenersWorkbench())
`;

const BOX_PY = `# Box with lid: a parametric box and its lid with a lip, driven by a spreadsheet (BoxParams).
# Change a size in BoxParams and recompute: the parts follow (run the macro again after changing H, T, Gap or Lip).
__Name__ = 'Box with lid'
__Version__ = '1.0.0'
__Author__ = 'MyOpenCAD'
import App

doc = App.ActiveDocument or App.newDocument('Box')
sheet = doc.addObject('Spreadsheet::Sheet', 'BoxParams')
for row, (label, value, alias) in enumerate([('Length', '80', 'L'), ('Width', '50', 'W'), ('Height', '30', 'H'), ('Wall', '2', 'T'), ('Gap', '10', 'Gap'), ('Lip', '3', 'Lip')], start=1):
    sheet.set('A%d' % row, label)
    sheet.set('B%d' % row, value)
    sheet.setAlias('B%d' % row, alias)
doc.recompute()


v = dict((a, float(sheet.get(a))) for a in ('L', 'W', 'H', 'T', 'Gap', 'Lip'))


def box(name, length, width, height, at=(0, 0, 0)):
    # Sizes follow the sheet (expressions); positions are set from its values when the macro runs.
    b = doc.addObject('Part::Box', name)
    for key, expr in (('Length', length), ('Width', width), ('Height', height)):
        b.setExpression(key, expr)
    b.Placement = App.Placement(App.Vector(*at), App.Rotation())
    return b


outer = box('Outer', 'BoxParams.L', 'BoxParams.W', 'BoxParams.H')
inner = box('Inner', 'BoxParams.L - 2 * BoxParams.T', 'BoxParams.W - 2 * BoxParams.T', 'BoxParams.H', (v['T'], v['T'], v['T']))
body = doc.addObject('Part::Cut', 'BoxBody')
body.Base = outer
body.Tool = inner
plate = box('LidPlate', 'BoxParams.L', 'BoxParams.W', 'BoxParams.T', (0, 0, v['H'] + v['Gap']))
lip = box('LidLip', 'BoxParams.L - 2 * BoxParams.T - 0.4', 'BoxParams.W - 2 * BoxParams.T - 0.4', 'BoxParams.Lip', (v['T'] + 0.2, v['T'] + 0.2, v['H'] + v['Gap'] - v['Lip']))
lid = doc.addObject('Part::MultiFuse', 'Lid')
lid.Shapes = [plate, lip]
doc.recompute()
print('Box with lid: %g x %g x %g mm, wall %g mm' % (outer.Length.Value, outer.Width.Value, outer.Height.Value, float(sheet.get('T'))))
`;

const HONEYCOMB_PY = `# Honeycomb plate: a plate with a hexagonal pattern of holes (light and stiff).
# Change the numbers below and run the macro again.
__Name__ = 'Honeycomb pattern'
__Version__ = '1.0.0'
__Author__ = 'MyOpenCAD'
import math
import App
import Part

LENGTH = 120.0   # plate, mm
WIDTH = 80.0
THICKNESS = 4.0
CELL = 10.0      # hexagon across flats, mm
WALL = 2.0       # web between cells, mm
MARGIN = 6.0     # solid border, mm


def hexagon(cx, cy, across_flats, height):
    r = across_flats / math.sqrt(3.0)
    pts = [App.Vector(cx + r * math.cos(math.radians(60 * i)), cy + r * math.sin(math.radians(60 * i)), -1) for i in range(6)]
    return Part.Face(Part.makePolygon(pts, True)).extrude(App.Vector(0, 0, height + 2))


doc = App.ActiveDocument or App.newDocument('Honeycomb')
r = CELL / math.sqrt(3.0)
pitch_x = 1.5 * r + WALL * math.sqrt(3.0) / 2.0
pitch_y = CELL + WALL
holes = []
col = 0
x = MARGIN + r
while x + r <= LENGTH - MARGIN + 1e-9:
    y = MARGIN + CELL / 2.0 + (pitch_y / 2.0 if col % 2 else 0.0)
    while y + CELL / 2.0 <= WIDTH - MARGIN + 1e-9:
        holes.append(hexagon(x, y, CELL, THICKNESS))
        y += pitch_y
    x += pitch_x
    col += 1
plate = Part.makeBox(LENGTH, WIDTH, THICKNESS)
if holes:
    plate = plate.cut(Part.makeCompound(holes))
Part.show(plate, 'Honeycomb')
doc.recompute()
print('Honeycomb plate: %d cells' % len(holes))
`;

const BOM_PY = `# Bill of materials: a spreadsheet (BOM) listing every solid of the document with its volume, surface area and size.
__Name__ = 'Bill of materials'
__Version__ = '1.0.0'
__Author__ = 'MyOpenCAD'
import App

doc = App.ActiveDocument
if doc is None:
    raise RuntimeError('Open a document with solids first.')
doc.recompute()
rows = []
for obj in doc.Objects:
    if obj.TypeId.startswith('Spreadsheet'):
        continue
    try:
        shape = obj.Shape
        if shape is None or shape.isNull() or shape.Volume <= 1e-9 or not obj.ViewObject.Visibility:
            continue
        box = shape.BoundBox
        rows.append((obj.Label, obj.TypeId, shape.Volume, shape.Area, '%.1f × %.1f × %.1f' % (box.XLength, box.YLength, box.ZLength)))
    except Exception:
        continue
sheet = doc.getObject('BOM') or doc.addObject('Spreadsheet::Sheet', 'BOM')
for col, title in zip('ABCDEF', ['Item', 'Label', 'Type', 'Volume (mm3)', 'Area (mm2)', 'Size (mm)']):
    sheet.set(col + '1', title)
for i, (label, type_id, volume, area, size) in enumerate(rows, start=1):
    r = str(i + 1)
    sheet.set('A' + r, str(i))
    sheet.set('B' + r, label)
    sheet.set('C' + r, type_id)
    sheet.set('D' + r, '%.2f' % volume)
    sheet.set('E' + r, '%.2f' % area)
    sheet.set('F' + r, size)
total = str(len(rows) + 2)
sheet.set('C' + total, 'Total')
if rows:
    sheet.set('D' + total, '=sum(D2:D' + str(len(rows) + 1) + ')')
doc.recompute()
print('Bill of materials: %d solids' % len(rows))
`;

const EXPORT_STL_JS = `// Export all bodies as STL: every visible solid of the document as its own STL file, all in one ZIP.
// app: the program, doc: the active document.
const TOLERANCE = 0.05; // mm, how closely the triangles follow curved faces
if (!doc) throw new Error('Open a document with solids first.');
await app.recompute();
const solids = doc.list().filter((o) => o.view?.Visibility !== false && doc.results.get(o.name)?.shape?.faces?.length);
if (!solids.length) throw new Error('There is no visible solid to export.');
const table = [];
for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table.push(c >>> 0); }
const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = table[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const files = [];
const used = new Set();
for (const o of solids) {
  const blob = doc.results.get(o.name).shape.blobSTL({ tolerance: TOLERANCE, angularTolerance: 0.2, binary: true });
  let base = String(o.label || o.name).replace(/[^A-Za-z0-9._ -]+/g, '_');
  let name = base + '.stl'; let k = 2;
  while (used.has(name)) name = base + '_' + (k++) + '.stl';
  used.add(name);
  files.push({ name, data: new Uint8Array(await blob.arrayBuffer()) });
}
// A ZIP of stored files: local headers, the central directory and its end record.
const enc = new TextEncoder();
const parts = []; const central = []; let offset = 0;
const u16 = (v) => [v & 255, (v >>> 8) & 255];
const u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
for (const f of files) {
  const name = enc.encode(f.name); const crc = crc32(f.data);
  const head = [...u32(0x04034b50), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(f.data.length), ...u32(f.data.length), ...u16(name.length), ...u16(0)];
  parts.push(Uint8Array.from(head), name, f.data);
  central.push(Uint8Array.from([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(f.data.length), ...u32(f.data.length), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset)]), name);
  offset += head.length + name.length + f.data.length;
}
const size = central.reduce((s, p) => s + p.length, 0);
const all = [...parts, ...central, Uint8Array.from([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(size), ...u32(offset), ...u16(0)])];
const zip = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
let at = 0; for (const p of all) { zip.set(p, at); at += p.length; }
await app.saveFile((doc.label || 'bodies') + '-stl.zip', zip, 'application/zip', 'zip');
print('Exported ' + files.length + ' STL files: ' + files.map((f) => f.name).join(', '));
return files.length;
`;

const TEXT_PATH_JS = `// Text on a path: the letters of a text set along a circular arc, each turned to follow it.
// Change the values below and run the macro again. app: the program, doc: the active document.
const TEXT = 'MyOpenCAD';
const RADIUS = 40;   // mm, the arc the letters stand on
const SIZE = 8;      // mm, letter height
const SPACING = 0.75; // letter advance as a share of the size
const CENTER = [0, 0, 0];
if (!doc) throw new Error('Open a document first.');
const letters = [...TEXT];
const step = (SIZE * SPACING) / RADIUS; // radians per letter
const start = Math.PI / 2 + (step * (letters.length - 1)) / 2;
const made = [];
app.transact('Text on a path', () => {
  letters.forEach((ch, i) => {
    if (!ch.trim()) return;
    const a = start - i * step;
    const base = [CENTER[0] + RADIUS * Math.cos(a), CENTER[1] + RADIUS * Math.sin(a), CENTER[2]];
    const o = doc.addObject('draft.shapeString', { label: 'Letter ' + ch, props: { String: ch, Size: SIZE, Justification: 'Bottom-Center', Placement: { base, axis: [0, 0, 1], angle: (a * 180) / Math.PI - 90 } } });
    made.push(o.name);
  });
});
await app.recompute();
print('Text on a path: ' + made.length + ' letters on a ' + RADIUS + ' mm arc');
return made.length;
`;

export const CATALOGUE = [
  {
    id: 'spur-gear', kind: 'macro', language: 'python', version: '1.0.0', author: AUTHOR, icon: 'addonGear', dependencies: ['Part'],
    name: { ko: '평기어 만들기', en: 'Spur gear generator' },
    description: { ko: '모듈·잇수·폭으로 인벌류트 평기어를 만듭니다(축 구멍 포함).', en: 'Makes an involute spur gear from its module, number of teeth and face width, with a bore.' },
    main: 'spur_gear.py', files: { 'spur_gear.py': GEAR_PY },
  },
  {
    id: 'fasteners', kind: 'workbench', language: 'python', version: '1.1.0', author: AUTHOR, icon: 'addonFastener', dependencies: ['Part', 'Gui'],
    name: { ko: '체결 부품 워크벤치', en: 'Fasteners workbench' },
    description: { ko: '미터 육각 볼트·너트·평와셔(M3~M16)를 만드는 워크벤치. 다음 크기 단추로 크기를 고릅니다.', en: 'A workbench of metric hex bolts, nuts and plain washers (M3 to M16). Next size steps the size.' },
    main: 'init_gui.py', files: { 'init_gui.py': FASTENERS_PY },
  },
  {
    id: 'box-with-lid', kind: 'macro', language: 'python', version: '1.0.0', author: AUTHOR, icon: 'addonBox', dependencies: ['Part', 'Spreadsheet'],
    name: { ko: '뚜껑 있는 상자', en: 'Box with lid' },
    description: { ko: '스프레드시트(BoxParams)로 크기를 정하는 상자와 턱 있는 뚜껑. 값을 바꾸면 따라갑니다.', en: 'A box and a lid with a lip, sized by a spreadsheet (BoxParams): change a value and they follow.' },
    main: 'box_with_lid.py', files: { 'box_with_lid.py': BOX_PY },
  },
  {
    id: 'text-on-path', kind: 'macro', language: 'js', version: '1.0.0', author: AUTHOR, icon: 'addonTextPath', dependencies: ['draft'],
    name: { ko: '곡선 위 글자', en: 'Text on a path' },
    description: { ko: '글자를 원호를 따라 하나씩 놓고 곡선 방향으로 돌립니다(모양 글자).', en: 'Sets the letters of a text one by one along a circular arc, each turned to follow it (shape strings).' },
    main: 'text_on_path.js', files: { 'text_on_path.js': TEXT_PATH_JS },
  },
  {
    id: 'export-stl', kind: 'macro', language: 'js', version: '1.0.0', author: AUTHOR, icon: 'addonStlExport', dependencies: [],
    name: { ko: '모든 몸체를 STL 로', en: 'Export all bodies as STL' },
    description: { ko: '보이는 입체마다 STL 파일 하나씩 만들어 ZIP 하나로 저장합니다.', en: 'Saves every visible solid as its own STL file, all in one ZIP.' },
    main: 'export_all_stl.js', files: { 'export_all_stl.js': EXPORT_STL_JS },
  },
  {
    id: 'bom-sheet', kind: 'macro', language: 'python', version: '1.0.0', author: AUTHOR, icon: 'addonBom', dependencies: ['Spreadsheet'],
    name: { ko: '부품표를 스프레드시트로', en: 'BOM to spreadsheet' },
    description: { ko: '문서의 입체마다 이름·종류·부피·겉넓이·크기를 BOM 스프레드시트에 적습니다.', en: 'Writes every solid of the document with its label, type, volume, area and size into a BOM spreadsheet.' },
    main: 'bom_to_sheet.py', files: { 'bom_to_sheet.py': BOM_PY },
  },
  {
    id: 'honeycomb', kind: 'macro', language: 'python', version: '1.0.0', author: AUTHOR, icon: 'addonHoneycomb', dependencies: ['Part'],
    name: { ko: '벌집 무늬 판', en: 'Honeycomb pattern' },
    description: { ko: '판에 육각 구멍을 벌집 모양으로 뚫습니다(칸 크기·벽 두께·테두리).', en: 'Cuts a honeycomb of hexagonal holes through a plate (cell size, web and border).' },
    main: 'honeycomb.py', files: { 'honeycomb.py': HONEYCOMB_PY },
  },
  {
    id: 'involute-spline', kind: 'macro', language: 'python', version: '1.0.0', author: AUTHOR, icon: 'addonSpline', dependencies: ['Part'],
    name: { ko: '인벌류트 스플라인 축', en: 'Involute spline shaft' },
    description: { ko: '압력각 30° 인벌류트 외부 스플라인이 있는 축을 만듭니다.', en: 'Makes a shaft with an external involute spline (30° pressure angle).' },
    main: 'involute_spline.py', files: { 'involute_spline.py': SPLINE_PY },
  },
];

export const catalogueEntry = (id) => CATALOGUE.find((a) => a.id === id) ?? null;
