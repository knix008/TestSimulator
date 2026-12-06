// No two different menu items share a picture (the user's rule; test: desktop "Menus" group).
// A command that is a variant of another keeps the other's picture with a badge that says how it
// differs (icons.js: "save+stack" = save all); a submenu shows its first item's picture with the
// list badge; the menus of the menu bar have pictures of their own.

/** The menu bar's menus. */
export const MENU_ICONS = {
  file: 'file', edit: 'edit', view: 'eye', draw: 'pencil', modify: 'modifyMenu', parts: 'part', solid: 'solidBox+t:3D',
  arch: 'archRoof+t:BIM', tools: 'wrench', help: 'help', test: 'checklist+gear',
};

/** Commands whose own picture another command already uses. */
export const ITEM_ICONS = {
  // File
  saveAll: 'save+stack',
  exportDxf: 'export+t:DXF', exportDxf2000: 'export+t:2000', exportIges: 'export+t:IGS',
  exportSvg: 'image+t:SVG', exportPng: 'image+t:PNG', exportHpgl: 'print+t:PLT',
  'camjob:toolSaveAs': 'camToolSave+copy',
  closeOthers: 'close+stack',
  // Edit
  clearSelection: 'selectAll+x',
  properties: 'sliders', renameDrawing: 'rename',
  treeSelectAllInstances: 'clone+select',
  inspectAppearance: 'appearance+find', inspectMaterial: 'material+find',
  treeDrag: 'group+arrowR',
  newPart: 'part+plus', editPart: 'part+edit', 'partCategory:gears': 'part-gear', addons: 'puzzle',
  linkMakeRelative: 'link+t:SUB', linkReplace: 'link+swap', linkSelectLinked: 'link+select', linkSelectLinkedFinal: 'link+t:END', linkSelectAllLinks: 'link+stack',
  linkImportAll: 'linkImport+stack',
  userEditMode: 'editMode+gear', transformManip: 'transform+select',
  boxSelect3d: 'boxElements+t:3D',
  // View
  extrude2d: 'solidExtrude+eye',
  storeWorkingView: 'cameraSave+doc', recallWorkingView: 'cameraRestore+doc',
  'stereo:off': 'stereo+x', 'stereo:anaglyph': 'stereo+t:RC', 'stereo:rows': 'stereo+t:ROW', 'stereo:columns': 'stereo+t:COL', 'stereo:sideBySide': 'stereo+t:L|R',
  snapGrid: 'grid+snap', lineWeights: 'lineWeights',
  sendToConsole: 'console+arrowR',
  dockOverlayAll: 'overlay+stack', dockOverlayToggle: 'overlay+eye',
  'dockOverlay:left': 'overlay+arrowL', 'dockOverlay:right': 'overlay+arrowR', 'dockOverlay:top': 'overlay+arrowU', 'dockOverlay:bottom': 'overlay+arrowD',
  dockOverlayTransparent: 'overlay+half', dockOverlayTransparentAll: 'overlay+t:ALL', dockOverlayMouseTransparent: 'overlay+select',
  treeCollapseDocument: 'tree+doc', 'tree:syncSelection': 'tree+select', 'tree:syncView': 'tree+eye', 'tree:syncPlacement': 'tree+pin',
  'tree:preSelection': 'tree+t:PRE', 'tree:recordSelection': 'tree+clock', treeMultiDocument: 'tree+stack',
  // Draw · modify
  'td:selectLineAttributes': 'tdLineAttr+gear',
  'workPlaneFace': 'workPlane+select', workPlaneReset: 'workPlane+x',
  'draft:pathTwistedLinkArray': 'draftPathTwisted+link', 'draft:pointLinkArray': 'draftPointArray+link',
  // 3D solids
  insertTestFeature: 'solidBox+check',
  'pd:migrate': 'pdBody+arrowR', 'pd:activeBody': 'pdBody+check',
  'part:pickCurveNet': 'partCurveNet+select',
  'femx:eq:heat': 'femxTemperature+t:EQ', 'femx:eq:flux': 'femxHeatflux+t:EQ', 'femx:eq:electrostatic': 'femxPotential+t:EQ',
  'femx:eq:electricforce': 'femxCharge+t:EQ', 'femx:eq:staticCurrent': 'femxCurrent+t:EQ',
  'femx:eq:magnetodynamic': 'femxMagnetization+t:EQ', 'femx:eq:magnetodynamic2D': 'femxMagnetization+t:2D',
  'femx:eq:flow': 'femxFlowVelocity+t:EQ', 'femx:eq:deformation': 'femxNonlinear+t:EQ',
  'femx:meshNetgen': 'femxMesh+t:N', 'femx:meshGmsh': 'femxMesh+t:G',
  'femx:nodesByPolygon': 'femxNodesSet+select',
  'femx:solverElmer': 'femxSolver+t:SIF', 'femx:solverMystran': 'femxSolver+t:BDF', 'femx:solverZ88': 'femxSolver+t:Z88',
  // Architecture
  panelNest: 'archPanel+stack', scheduleCsv: 'archSchedule+t:CSV', 'bim:ifcDiff': 'bimDiff+t:IFC',
  // Tools · help
  leaveSafeMode: 'safeMode+x',
  tutorialDoc: 'book+pic', devHandbook: 'book+t:</>',
  selfTest: 'checklist+play', 'selfTest:all': 'checklist+t:ALL', 'selfTest:base': 'checklist+t:B', 'selfTest:doc': 'checklist+t:D', 'selfTest:work': 'checklist+t:C',
  'selfTest:allText': 'console+t:ALL', 'selfTest:baseText': 'console+t:B', 'selfTest:docText': 'console+t:D', 'selfTest:workText': 'console+t:C',
  testMenuShow: 'checklist+eye', testMenuHide: 'checklist+eyeOff',
};

/** Submenus whose first item is itself the first item of another submenu around them. */
const GROUP_ICONS = {
  techDraw: 'tdActiveView+gear', sketchTools: 'skDimension+gear', draftTools: 'draftStretch+gear', femTools: 'femxDisplacement+gear', bimTools: 'bimAdd+gear',
};

/** A submenu's picture: its own, or its first item's with the list badge. */
export const groupIcon = (key, firstIcon) => GROUP_ICONS[key] ?? `${firstIcon ?? 'dot'}+list`;

/** Gives the commands above their own pictures (a getter stays a getter: it is replaced). */
export function applyItemIcons(commands) {
  for (const [id, name] of Object.entries(ITEM_ICONS)) {
    if (commands[id]) Object.defineProperty(commands[id], 'icon', { value: name, writable: true, configurable: true, enumerable: true });
  }
}
