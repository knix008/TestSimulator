// The colour of every icon, by what it means: green runs / is done, blue is a document or information, amber a
// folder or a build, red removes or stops, violet is new or a theme … Icon (components/Icons.jsx) hands it over as
// --ic and styles.css mixes it with the text colour, so one colour reads on the dark and on the light themes.
const GREEN = '#22a55b', BLUE = '#3b82f6', SKY = '#0ea5e9', TEAL = '#14a89a', AMBER = '#e59a0c', ORANGE = '#f0722a';
const RED = '#e5484d', PINK = '#e0499a', VIOLET = '#8b5cf6', INDIGO = '#6574f2', SLATE = '#5b8db8';

const GROUPS = {
  [GREEN]: 'play check checkSquare installed plus plusBox filePlus shield kindNode gitBranch rocket sceneTree sceneTokens save',
  [BLUE]: 'info file fileText log apps grid windows packageDown download panelLeft kindPython home wrap sceneApi layoutTiles text',
  [SKY]: 'refresh reload update search zoomIn zoomOut zoomReset fullscreen kindGo chevronDown chevronUp chevronLeft chevronRight kindElectron sceneNetwork sceneFiber up',
  [TEAL]: 'eye list layoutDetails statusbar database kindTauri panelBottom sceneMemory sceneRain copy clipboard paste properties',
  [AMBER]: 'folder folderOpen folderNew folderUp star bell warning package sun sceneBox explorer keyboard',
  [ORANGE]: 'hammer wrench kindRust eraser edit rename sceneChip scenePipeline sceneHex',
  [RED]: 'close trash delete stop stopFill uninstall exit minus minusBox unplug heart',
  [PINK]: 'palette fileImage calendar sceneStack sceneGlyphs comment shuffle',
  [VIOLET]: 'sparkle github bookOpen kindDotnet moon panelRight sceneRepo',
  [INDIGO]: 'layers undo redo reset sortAsc sortDesc filter toolbar terminal code kindCmake sceneCircuit moreH help',
  [SLATE]: 'settings clock eyeOff circle print server drive plug',
};
const COLORS = Object.fromEntries(Object.entries(GROUPS).flatMap(([color, names]) => names.split(' ').map((n) => [n, color])));
const REST = [BLUE, TEAL, ORANGE, VIOLET, GREEN, PINK, INDIGO, SKY];

export function iconColor(name) {
  if (COLORS[name]) return COLORS[name];
  let h = 0;
  for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return REST[h % REST.length];
}
