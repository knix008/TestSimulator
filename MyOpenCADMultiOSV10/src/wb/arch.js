// BIM workbench: walls (joined to each other at L and T junctions), columns and beams, reinforcing bars, windows
// and doors that cut their host walls, roofs, slabs, ceilings, panels, stairs, railings, equipment, spaces, the
// building structure (site, building, levels that move their members), axes and grids, section planes and the
// cut view, quantity schedules (a table view, CSV) and IFC files (IFC2X3 / IFC4, written and read).
//
// The types live in arch-types.js (geometry helpers in arch-geom.js); the IFC format in io/ifc.js, registered
// here so that it joins the app's file formats with this workbench.
import { defineCommand, defineWorkbench, createCommand } from './registry.js';
import { workingPlacement, workingPlane } from './draft-geom.js';
import { placementOnWall, OPENING_TYPES, scheduleRows, scheduleCsv, REBAR_HOSTS, hostFrame, hostBox, rebarDefaults, sideOfFace } from './arch-types.js';
import { writeIfc, importIfc, IFC_SCHEMAS } from '../io/ifc.js';
import { stemOf } from '../io/formats.js';

export { writeIfc, importIfc };

// ───────────────────────── helpers

const T = (app, ko, en) => ((app.lang?.() ?? 'ko') === 'ko' ? ko : en);
const sel = (app) => app.selectedObjects();
const typeOfName = (app, n) => app.doc()?.get(n)?.type ?? '';
const selOf = (app, ...types) => sel(app).filter((n) => types.includes(typeOfName(app, n)));
const selShapes = (app) => sel(app).filter((n) => app.hasShape(n) && !typeOfName(app, n).startsWith('arch.'));
const errorText = (error) => error?.detail || error?.message || String(error);
const onPlane = (app, extra = {}) => ({ Placement: workingPlacement(app.doc()), ...extra });
const raised = (app, z) => { const p = workingPlacement(app.doc()); return { ...p, base: [p.base[0], p.base[1], p.base[2] + z] }; };

/** The first selected line / wire / sketch (not an arch object) as a Base, or null. */
const baseFrom = (app) => { const b = selShapes(app)[0]; return b ? { Base: b } : null; };

// ───────────────────────── elements

createCommand('arch.wall', 'arch.wall', {
  icon: 'archWall', ko: '벽', en: 'Wall', tipKo: '선택한 선·와이어·스케치를 따라 벽을 만듭니다(없으면 작업 평면에 직선 벽).', tipEn: 'Makes a wall along the selected line, wire or sketch (or a straight wall on the working plane).',
  props: (app) => onPlane(app), from: (app) => baseFrom(app) ?? {}, hide: (p) => [p.Base].filter(Boolean),
});
createCommand('arch.column', 'arch.structure', {
  icon: 'archColumn', ko: '기둥', en: 'Column', tipKo: '단면(사각·I/H·C·L·원형)을 고른 기둥을 만듭니다. 선을 선택하면 그 선을 따릅니다.', tipEn: 'Makes a column with a profile (rectangular, I/H, C, L, round); along the selected line if there is one.',
  props: (app) => onPlane(app, { Role: 'Column' }), from: (app) => baseFrom(app) ?? {},
});
createCommand('arch.beam', 'arch.structure', {
  icon: 'archBeam', ko: '보', en: 'Beam', tipKo: '선택한 선을 따라(없으면 X 방향으로) 보를 만듭니다.', tipEn: 'Makes a beam along the selected line (or along X).',
  props: (app) => onPlane(app, { Role: 'Beam', Profile: 'I', Width: 200, Depth: 400, Length: 5000 }), from: (app) => baseFrom(app) ?? {},
});

/** An opening on the selected wall (it becomes the host and the opening sits in its middle). */
function openingCommand(id, type, { icon, ko, en, tipKo, tipEn, sill }) {
  createCommand(id, type, {
    icon, ko, en, tipKo, tipEn,
    props: (app) => ({ Placement: raised(app, sill) }),
    from: (app) => {
      const wall = selOf(app, 'arch.wall')[0];
      return wall ? { Hosts: [wall], Placement: placementOnWall(app.doc(), wall, 0.5, sill) } : {};
    },
  });
}
openingCommand('arch.window', 'arch.window', { icon: 'archWindow', ko: '창', en: 'Window', tipKo: '창(여닫이·붙박이·미닫이)을 만듭니다. 벽을 선택하면 그 벽 가운데에 두고 벽을 뚫습니다.', tipEn: 'Makes a window (casement, fixed, sliding); with a wall selected it sits in its middle and cuts it.', sill: 900 });
openingCommand('arch.door', 'arch.door', { icon: 'archDoor', ko: '문', en: 'Door', tipKo: '외여닫이·양여닫이 문을 만듭니다. 벽을 선택하면 그 벽을 뚫습니다.', tipEn: 'Makes a single or double door; with a wall selected it cuts the wall.', sill: 0 });

const closedBase = (app) => baseFrom(app) ?? {};
createCommand('arch.roof', 'arch.roof', { icon: 'archRoof', ko: '지붕', en: 'Roof', tipKo: '닫힌 와이어 위에 변마다 경사를 줄 수 있는 지붕을 만듭니다(90° = 박공).', tipEn: 'Makes a roof over a closed wire with a slope per edge (90° = gable).', props: (app) => onPlane(app), from: closedBase, hide: (p) => [p.Base].filter(Boolean) });
createCommand('arch.floor', 'arch.floor', { icon: 'archFloor', ko: '바닥 슬래브', en: 'Slab', tipKo: '닫힌 와이어(또는 사각형)로 바닥 슬래브를 만듭니다. 윗면이 외곽 높이에 맞습니다.', tipEn: 'Makes a floor slab from a closed wire (or a rectangle); its top is at the outline.', props: (app) => onPlane(app), from: closedBase, hide: (p) => [p.Base].filter(Boolean) });
createCommand('arch.ceiling', 'arch.ceiling', { icon: 'archCeiling', ko: '천장', en: 'Ceiling', tipKo: '외곽 위 천장 높이에 천장판을 만듭니다.', tipEn: 'Makes a ceiling board at a height above an outline.', props: (app) => onPlane(app), from: closedBase });
createCommand('arch.panel', 'arch.panel', { icon: 'archPanel', ko: '패널', en: 'Panel', tipKo: '두께가 있는 판(외곽 또는 사각형)을 만듭니다.', tipEn: 'Makes a board of a thickness (an outline or a rectangle).', props: (app) => onPlane(app), from: closedBase, hide: (p) => [p.Base].filter(Boolean) });
createCommand('arch.stairs', 'arch.stairs', { icon: 'archStairs', ko: '계단', en: 'Stairs', tipKo: '곧은 계단을 만듭니다. 단 높이·디딤 너비는 전체 높이와 길이로 계산하며 가운데 참을 둘 수 있습니다.', tipEn: 'Makes a straight flight; riser and tread follow from the total rise and run, with an optional landing.', props: (app) => onPlane(app) });
createCommand('arch.railing', 'arch.railing', { icon: 'archRailing', ko: '난간', en: 'Railing', tipKo: '선택한 선을 따라 기둥과 손잡이로 된 난간을 만듭니다.', tipEn: 'Makes a railing of posts and a top rail along the selected line.', props: (app) => onPlane(app), from: (app) => baseFrom(app) ?? {} });
createCommand('arch.equipment', 'arch.equipment', { icon: 'archEquipment', ko: '가구·설비', en: 'Equipment', tipKo: '탁자·의자·침대·수납장·책상 같은 간단한 가구를 놓습니다.', tipEn: 'Places simple furniture: tables, chairs, beds, cabinets, desks.', props: (app) => onPlane(app) });
createCommand('arch.space', 'arch.space', { icon: 'archSpace', ko: '공간', en: 'Space', tipKo: '닫힌 외곽으로 공간을 만들고 면적과 부피를 계산합니다.', tipEn: 'Makes a space from a closed outline and computes its area and volume.', props: (app) => onPlane(app), from: closedBase });

// ───────────────────────── building structure

for (const [id, icon, ko, en, tipKo, tipEn] of [
  ['arch.site', 'archSite', '대지', 'Site', '선택한 건물들을 담는 대지를 만듭니다.', 'Makes a site holding the selected buildings.'],
  ['arch.building', 'archBuilding', '건물', 'Building', '선택한 층들을 담는 건물을 만듭니다.', 'Makes a building holding the selected levels.'],
  ['arch.level', 'archLevel', '층', 'Level', '선택한 요소들을 담는 층(기준 높이 포함)을 만듭니다.', 'Makes a level (with an elevation) holding the selected elements.'],
  ['arch.buildingPart', 'archBuildingPart', '건물 부분', 'Building part', '선택한 요소들을 하나의 건물 부분으로 묶습니다.', 'Groups the selected elements into a building part.'],
]) createCommand(id, id, { icon, ko, en, tipKo, tipEn, from: (app) => ({ Group: sel(app) }), task: false });

createCommand('arch.axis', 'arch.axis', { icon: 'archAxis', ko: '축선', en: 'Axis', tipKo: '간격 목록대로 번호 붙은 축선을 만듭니다.', tipEn: 'Makes numbered axes at a list of spacings.', props: (app) => onPlane(app) });
createCommand('arch.grid', 'arch.grid', { icon: 'archGrid', ko: '축 체계', en: 'Axis system', tipKo: 'X 방향(숫자)과 Y 방향(문자) 축선 격자를 만듭니다.', tipEn: 'Makes a grid of axes: numbers along X, letters along Y.', props: (app) => onPlane(app) });

// ───────────────────────── section planes and the cut view

createCommand('arch.sectionPlane', 'arch.sectionPlane', {
  icon: 'archSectionPlane', ko: '단면 평면', en: 'Section plane', tipKo: '선택한 객체(없으면 보이는 모두)를 자른 단면 선을 만듭니다. 기본은 1200 높이의 평면도 단면입니다.', tipEn: 'Makes the section lines of the selected objects (or of everything shown); by default a plan cut at 1200.',
  props: (app) => ({ Placement: raised(app, 1200) }), from: (app) => ({ Objects: sel(app).filter((n) => !typeOfName(app, n).startsWith('arch.section')) }),
});

/** The app's section (clipping) state: the same one the View menu's clipping plane turns on and off. */
const sectionOn = (app) => Boolean(app.sectionOn ? app.sectionOn() : app.viewport?.section);
const setSection = (app, section) => (app.setSection ? app.setSection(section) : app.viewport?.setSection(section));

defineCommand('arch.cutView', {
  icon: 'archCutView', ko: '단면으로 보기', en: 'Cut view', tipKo: '선택한 단면 평면으로 3D 화면을 잘라 보여 줍니다(다시 누르면 끕니다). 보기 메뉴의 단면 보기와 같은 상태입니다.', tipEn: 'Clips the 3D view at the selected section plane (again to turn it off); the same state as the View menu’s clipping plane.',
  enabled: (app) => app.hasDoc() && (sectionOn(app) || selOf(app, 'arch.sectionPlane').length === 1),
  checked: (app) => sectionOn(app),
  run: (app) => {
    if (sectionOn(app)) { setSection(app, null); return false; }
    const plane = app.result(selOf(app, 'arch.sectionPlane')[0])?.plane;
    if (!plane) return null;
    const n = plane.normal; const o = plane.origin;
    setSection(app, { normal: [...n], offset: n[0] * o[0] + n[1] * o[1] + n[2] * o[2] });
    return true;
  },
});

// ───────────────────────── reinforcing bars

/** The selected object that can hold bars (a column, beam, slab, wall …). */
const rebarHost = (app) => sel(app).find((n) => REBAR_HOSTS.has(typeOfName(app, n)) && app.hasShape(n)) ?? null;

/** The host's frame and its box in that frame. */
function hostGeometry(app, host) {
  const doc = app.doc();
  const frame = hostFrame(doc, host);
  const shape = app.result(host)?.shape;
  return { frame, box: shape ? hostBox(shape.clone(), frame) : null };
}

/** Bars of a shape in the selected host, first values from its size; the task panel opens to adjust them. */
function rebarCommand(id, { icon, ko, en, tipKo, tipEn, shape, extra = {} }) {
  defineCommand(id, {
    icon, ko, en, tipKo, tipEn,
    enabled: (app) => app.hasDoc() && Boolean(rebarHost(app)),
    run: async (app) => {
      const host = rebarHost(app);
      if (!host) return null;
      const { box } = hostGeometry(app, host);
      return app.create('arch.rebar', { props: { Host: host, ...rebarDefaults(app.doc(), host, box, shape), ...extra }, task: true });
    },
  });
}
rebarCommand('arch.rebarStraight', { icon: 'archRebar', ko: '곧은 철근', en: 'Straight rebar', tipKo: '선택한 기둥·보·슬래브·벽 안에 피복을 두고 곧은 철근을 간격대로 넣습니다(모양을 L 갈고리·U자로 바꿀 수 있습니다).', tipEn: 'Puts straight bars at a spacing inside the selected column, beam, slab or wall, keeping the cover (the shape can be changed to an L hook or a U).', shape: 'Straight' });
rebarCommand('arch.rebarStirrup', { icon: 'archRebarStirrup', ko: '띠철근', en: 'Stirrups', tipKo: '선택한 기둥·보를 감싸는 닫힌 띠철근을 길이 방향으로 간격대로 넣습니다.', tipEn: 'Puts closed stirrups around the selected column or beam, spaced along its length.', shape: 'ClosedStirrup' });

defineCommand('arch.rebarLayer', {
  icon: 'archRebarLayer', ko: '면 따라 철근 층', en: 'Rebar layer on a face', tipKo: '고른 면(기둥·보·슬래브·벽의 한 면)을 따라 피복만큼 안쪽에 곧은 철근 한 층을 넣습니다.', tipEn: 'Puts one layer of straight bars along the picked face of a column, beam, slab or wall, the cover inside it.',
  enabled: (app) => app.hasDoc() && Boolean(rebarHost(app)),
  run: async (app) => {
    const face = app.selectionLink?.('Face');
    const host = face && REBAR_HOSTS.has(typeOfName(app, face.obj)) ? face.obj : rebarHost(app);
    if (!host) return null;
    const { frame, box } = hostGeometry(app, host);
    let props = rebarDefaults(app.doc(), host, box, 'Straight');
    const index = Number(/^Face(\d+)$/.exec(face?.obj === host ? face.subs[0] ?? '' : '')?.[1]);
    if (index > 0) {
      try {
        const f = app.result(host).shape.faces[index - 1];
        const n = f.normalAt();
        props = { ...props, ...sideOfFace([n.x, n.y, n.z], frame, box) };
      } catch { /* a face without a normal keeps the defaults */ }
    }
    return app.create('arch.rebar', { props: { Host: host, ...props }, task: true });
  },
});

// ───────────────────────── openings and hosts

defineCommand('arch.addHost', {
  icon: 'archAddHost', ko: '벽에 끼우기', en: 'Add host', tipKo: '선택한 창·문이 선택한 벽을 뚫도록 합니다.', tipEn: 'Makes the selected windows and doors cut the selected walls.',
  enabled: (app) => app.hasDoc() && selOf(app, 'arch.window', 'arch.door').length >= 1 && selOf(app, 'arch.wall').length >= 1,
  run: async (app) => {
    const walls = selOf(app, 'arch.wall'); const doc = app.doc();
    app.transact('arch.addHost', () => { for (const n of selOf(app, 'arch.window', 'arch.door')) doc.setProp(n, 'Hosts', [...new Set([...doc.get(n).props.Hosts, ...walls])]); });
    await app.recompute?.();
    return walls;
  },
});

defineCommand('arch.removeHost', {
  icon: 'archRemoveHost', ko: '벽에서 빼기', en: 'Remove host', tipKo: '선택한 창·문이 더는 선택한 벽(없으면 모든 벽)을 뚫지 않게 합니다.', tipEn: 'Stops the selected windows and doors cutting the selected walls (all walls when none is selected).',
  enabled: (app) => app.hasDoc() && selOf(app, 'arch.window', 'arch.door').length >= 1,
  run: async (app) => {
    const walls = new Set(selOf(app, 'arch.wall')); const doc = app.doc();
    app.transact('arch.removeHost', () => { for (const n of selOf(app, 'arch.window', 'arch.door')) doc.setProp(n, 'Hosts', walls.size ? doc.get(n).props.Hosts.filter((h) => !walls.has(h)) : []); });
    await app.recompute?.();
    return [...walls];
  },
});

// ───────────────────────── schedules

/** Writes a schedule's rows into the report panel. */
function reportSchedule(app, table) {
  const f = (v, d) => (Math.round(v * 10 ** d) / 10 ** d).toFixed(d);
  app.report?.(T(app, `수량표: ${table.rows.length}개 요소`, `Schedule: ${table.rows.length} elements`), 'log');
  for (const t of table.totals) app.report?.(`${t.type} × ${t.count} · ${T(app, '길이', 'length')} ${f(t.length / 1000, 2)} m · ${T(app, '면적', 'area')} ${f(t.area / 1e6, 2)} m² · ${T(app, '부피', 'volume')} ${f(t.volume / 1e9, 3)} m³`, 'log');
}

defineCommand('arch.schedule', {
  icon: 'archSchedule', ko: '수량표', en: 'Schedule', tipKo: '선택한 요소(없으면 모든 요소)의 개수·길이·면적·부피·철근 무게 수량표를 만들어 표로 엽니다.', tipEn: 'Makes a quantity schedule (count, length, area, volume, rebar weight) of the selected elements (or of all) and opens it as a table.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const name = await app.create('arch.schedule', { props: { Objects: sel(app).filter((n) => typeOfName(app, n) !== 'arch.schedule') }, task: false });
    const table = app.result(name)?.table;
    if (table) reportSchedule(app, table);
    if (name) app.openSheet?.(name);
    return name;
  },
});

defineCommand('arch.scheduleCsv', {
  icon: 'archScheduleCsv', ko: '수량표 CSV 저장', en: 'Save schedule as CSV', tipKo: '선택한 수량표(없으면 모든 요소의 수량)를 CSV 파일로 저장합니다.', tipEn: 'Saves the selected schedule (or the quantities of all elements) as a CSV file.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const doc = app.doc();
    const sch = selOf(app, 'arch.schedule')[0];
    let csv = sch ? app.result(sch)?.csv : null;
    if (!csv) {
      await app.recompute?.();
      const names = doc.list().map((o) => o.name);
      csv = scheduleCsv(scheduleRows(doc, names, 'All', app.lang?.() ?? 'en'), app.lang?.() ?? 'en');
    }
    return app.saveFile(`${stemOf(sch ? doc.get(sch).label : doc.label)}.csv`, csv, 'text/csv', 'csv');
  },
});

// ───────────────────────── IFC

defineCommand('arch.importIfc', {
  icon: 'archImportIfc', ko: 'IFC 가져오기', en: 'Import IFC', tipKo: 'IFC 파일의 벽·슬래브·문·창·공간·층을 편집할 수 있는 객체로 가져옵니다.', tipEn: 'Imports the walls, slabs, doors, windows, spaces and levels of an IFC file as editable objects.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const files = await app.openFiles({ accept: '.ifc', multiple: true });
    if (!files?.length) return null;
    await app.kernel?.();
    const doc = app.doc(); const made = [];
    for (const f of files) {
      try {
        const text = typeof f.text === 'function' ? await f.text() : new TextDecoder().decode(f.bytes);
        made.push(...app.transact(`import ${f.name}`, () => importIfc(doc, app.R(), text, { name: stemOf(f.name) })));
      } catch (error) { app.notify?.('error', T(app, `IFC를 읽을 수 없습니다: ${errorText(error)}`, `Cannot read the IFC file: ${errorText(error)}`)); }
    }
    await app.recompute?.();
    if (made.length) { app.select?.(made); app.notify?.('success', T(app, `${made.length}개 객체를 가져왔습니다.`, `Imported ${made.length} objects.`)); }
    return made;
  },
});

defineCommand('arch.exportIfc', {
  icon: 'archExportIfc', ko: 'IFC 내보내기', en: 'Export IFC', tipKo: '모델(또는 선택)을 IFC4 / IFC2X3 파일로 내보냅니다.', tipEn: 'Exports the model (or the selection) as an IFC4 or IFC2X3 file.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const v = await app.form({
      title: T(app, 'IFC 내보내기', 'Export IFC'),
      fields: [
        { key: 'schema', kind: 'enum', label: T(app, '스키마', 'Schema'), value: 'IFC4', options: IFC_SCHEMAS },
        { key: 'selection', kind: 'bool', label: T(app, '선택한 객체만', 'Selection only'), value: sel(app).length > 0 },
      ],
    });
    if (!v) return null;
    await app.recompute?.();
    const doc = app.doc();
    const { text, count } = writeIfc(doc, v.selection ? sel(app) : [], { schema: v.schema, author: doc.meta?.author ?? '', organization: doc.meta?.company ?? '' });
    if (!count) app.notify?.('warning', T(app, '내보낼 건물 요소가 없습니다.', 'There are no building elements to export.'));
    return app.saveFile(`${stemOf(doc.label)}.ifc`, text, 'application/x-step', 'ifc');
  },
});

// ───────────────────────── workbench

const ELEMENTS = ['arch.wall', 'arch.column', 'arch.beam', 'arch.floor', 'arch.roof', 'arch.stairs', 'arch.railing', 'arch.ceiling', 'arch.panel'];
const REBAR = ['arch.rebarStraight', 'arch.rebarStirrup', 'arch.rebarLayer'];
const OPENINGS = ['arch.window', 'arch.door', 'arch.addHost', 'arch.removeHost'];
const BUILDING = ['arch.site', 'arch.building', 'arch.level', 'arch.buildingPart'];

defineWorkbench('arch', {
  icon: 'archWorkbench', ko: '건축 BIM', en: 'BIM', order: 35,
  toolbars: [
    {
      id: 'arch.elements', ko: '건물 요소', en: 'Building elements', items: [
        'arch.wall', { flyout: ['arch.column', 'arch.beam'], icon: 'archColumn', ko: '기둥·보', en: 'Columns and beams' }, 'arch.floor', 'arch.roof',
        { flyout: ['arch.stairs', 'arch.railing'], icon: 'archStairs', ko: '계단·난간', en: 'Stairs and railings' }, { flyout: ['arch.ceiling', 'arch.panel'], icon: 'archCeiling', ko: '천장·패널', en: 'Ceilings and panels' },
      ],
    },
    { id: 'arch.rebarBar', ko: '철근', en: 'Rebar', items: [{ flyout: REBAR, icon: 'archRebar', ko: '철근', en: 'Rebar' }] },
    { id: 'arch.openings', ko: '창·문', en: 'Openings', items: ['arch.window', 'arch.door', { flyout: ['arch.addHost', 'arch.removeHost'], icon: 'archAddHost', ko: '벽에 끼우기·빼기', en: 'Hosts' }] },
    { id: 'arch.spaces', ko: '공간·설비', en: 'Spaces and equipment', items: ['arch.space', 'arch.equipment'] },
    { id: 'arch.buildingBar', ko: '건물 구성', en: 'Building structure', items: [{ flyout: BUILDING, icon: 'archBuilding', ko: '대지·건물·층', en: 'Site, building, levels' }, 'arch.level', { flyout: ['arch.axis', 'arch.grid'], icon: 'archGrid', ko: '축선', en: 'Axes' }] },
    { id: 'arch.views', ko: '단면·수량', en: 'Sections and quantities', items: ['arch.sectionPlane', 'arch.cutView', 'arch.schedule', 'arch.scheduleCsv'] },
    { id: 'arch.ifc', ko: 'IFC', en: 'IFC', items: ['arch.importIfc', 'arch.exportIfc'] },
  ],
  menus: [{
    id: 'arch', ko: 'BIM', en: 'BIM', items: [
      { sub: { ko: '건물 요소', en: 'Building elements', icon: 'archWall', items: ELEMENTS } },
      { sub: { ko: '철근', en: 'Rebar', icon: 'archRebar', items: REBAR } },
      { sub: { ko: '창·문', en: 'Openings', icon: 'archWindow', items: OPENINGS } },
      'arch.space', 'arch.equipment',
      '-',
      { sub: { ko: '건물 구성', en: 'Building structure', icon: 'archBuilding', items: BUILDING } },
      { sub: { ko: '축선', en: 'Axes', icon: 'archAxis', items: ['arch.axis', 'arch.grid'] } },
      '-',
      'arch.sectionPlane', 'arch.cutView', 'arch.schedule', 'arch.scheduleCsv',
      '-',
      'arch.importIfc', 'arch.exportIfc',
    ],
  }],
});

export const ARCH_LOADED = true;
void OPENING_TYPES; void workingPlane;
