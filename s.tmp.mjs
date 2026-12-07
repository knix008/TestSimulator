import fs from 'node:fs';
const f = 'src/domain/settings.js';
let s = fs.readFileSync(f, 'utf8');
const dead = ['startShowPlanSamples', 'leftPmRatio', 'dateFormat', 'showTime', 'showAxes', 'showLampMarkers', 'showSunMarker', 'showSunLine', 'showScaleBar', 'planWallFill', 'planWallColor', 'showPlanDims', 'scaleBarPos', 'leftDrag', 'gridSize', 'snapToGrid', 'inference', 'renderQuality', 'ambientOcclusion', 'shadows', 'shadowQuality', 'environment', 'pixelRatio', 'maxFps', 'showFps', 'showEdges', 'showProfiles', 'fieldOfView', 'orbitSpeed', 'orbitMode', 'arrowStep', 'zoomSpeed', 'invertZoom', 'panelView', 'librarySize', 'defaultWallHeight', 'defaultWallThickness', 'renderWidth', 'renderHeight', 'renderSamples', 'imageFormat', 'imageQuality', 'explorerHeight', 'autoSaveMinutes', 'tutorialOffered', 'tutorialDone', 'autoRelations', 'editDimOnCreate', 'dwgVersion', 'showPlanes', 'showOrigin', 'showSketches', 'meshQuality', 'modelledThreads', 'largeAssembly', 'largeAssemblyThreshold', 'largeHideSmall', 'holeAlignTolerance', 'clearanceMin', 'magneticDistance', 'clearanceIgnoreTouching', 'meshResolution', 'leftTab', 'workspaceTab', 'antialias', 'decimals', 'projection', 'units', 'explorerSort', 'toolboxCompact'];
const lines = s.split('\n');
const out = [];
let i = 0;
for (; i < lines.length; i++) {
  const l = lines[i];
  // a default "    key: value," line, with its own comment lines just above
  const m = l.match(/^    ([a-zA-Z]+): .*,\s*$/);
  if (m && dead.includes(m[1])) { while (out.length && /^    (\/\/|\/\*\*)/.test(out[out.length - 1])) out.pop(); continue; }
  // a normalize line "  s.key = ...;"
  const n = l.match(/^  s\.([a-zA-Z]+) = /);
  if (n && dead.includes(n[1])) continue;
  if (/^  const sp = s\.scaleBarPos;$/.test(l)) continue;
  out.push(l);
}
s = out.join('\n');
// the boolean list
s = s.replace(/for \(const key of \[([\s\S]*?)\]\) \{\n    s\[key\] = typeof s\[key\] === 'boolean'/, (all, list) => {
  const keys = [...list.matchAll(/'([a-zA-Z]+)'/g)].map((m) => m[1]).filter((k) => !dead.includes(k));
  const rows = []; let row = [];
  for (const k of keys) { row.push(`'${k}'`); if (row.join(', ').length > 120) { rows.push(row.join(', ')); row = []; } }
  if (row.length) rows.push(row.join(', '));
  return `for (const key of [${rows.join(',\n    ')}]) {\n    s[key] = typeof s[key] === 'boolean'`;
});
// constants only the removed settings used
for (const c of ['DATE_FORMATS', 'UNITS', 'RENDER_QUALITIES', 'SHADOW_QUALITIES', 'PAPERS', 'CANVAS_ZOOM', 'BOTTOM_MAX_SHARE', 'DISPLAY_STYLES']) {
  s = s.replace(new RegExp(`^(/\*\*[^\n]*\*/\n)?export const ${c} = [^\n]*\n`, 'm'), '');
}
s = s.replace(/\n\/\*\* The next drawing zoom step[\s\S]*?\n\}\n/, '\n');
s = s.replace("const KEEP_SETTINGS = ['backgroundImage', 'backgroundName', 'lastDirectory', 'tutorialOffered', 'tutorialDone'];", "const KEEP_SETTINGS = ['backgroundImage', 'backgroundName', 'lastDirectory'];");
s = s.replace("/** Settings that are the user's data rather than preferences: database connection, background image, tutorial history. */", "/** Settings that are the user's data rather than preferences: the background image and the last folder. */");
s = s.replace("key?.startsWith('mysolidanalyzer.')", "key?.startsWith('my3dmaker.')");
s = s.replace(' * recent files and folders, the open-plan session, the database connection and the background\n * image stay.', ' * recent files and folders, the session (the project that was open), the background image and the\n * last folder stay.');
s = s.replace(/\n{3,}/g, '\n\n');
fs.writeFileSync(f, s);
