// MySolidAnalyzer: the main window. A project holds the geometry, the engineering data and analysis
// systems; the Project tab shows them as a schematic, the Model tab sets one up in 3D (outline,
// details, picked faces) and shows its results, Engineering Data edits the materials, Design
// Exploration varies parameters. Solving runs the Rust solver (natively on the desktop, as
// WebAssembly in the browser).
import './styles-sim.css';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import APP_ICON from '../assets/icon-256.png';
import { BCS, SYSTEMS, SYSTEM_IDS, FOLLOW_UPS, GROUPS, BC_CATS, stepFactorOf } from './sim/catalog.js';
import { addBc, addBody, addLight, addSizing, addSystem, buildJob, createProject, ensureMaterial, newId, outputsOf, packProject, pathGet, pathSet, unpackProject, EXTENSION, OUTPUT_KINDS, PROJECT_FILE, UNIT } from './sim/project.js';
import { TEMPLATES, TEMPLATE_GROUPS, parseStl, writeStl } from './sim/shapes.js';
import { MATERIALS, materialName } from './sim/materials.js';
import { SAMPLES, SAMPLE_GROUPS, buildSample } from './sim/samples.js';
import { resultItems, chartsOf, displayOf, pathChart, stepView } from './sim/results.js';
import { CAD_EXTENSIONS, cadBodies, cadKind, readCad } from './sim/cad/index.js';
import { runJob, solverInfo } from './sim/engine.js';
import { reportHtml, reportContent } from './sim/report.js';
import { fmt, toDisplay, toSI, unitLabel, SYSTEMS as UNIT_SYSTEMS, SYSTEM_SHORT } from './sim/units.js';
import { createModel, viewBackground } from './app-model.js';
import { outlineHtml, detailsHtml, toolboxHtml, schematicHtml, dataTabHtml, studyTabHtml, dataListHtml, studyTreeHtml, contactLabel, sizingName } from './ui/simpanels.js';
import { watchUnitWidths } from './ui/unitwidth.js';
import { lineChart, heatMap, scatterChart } from './ui/charts.js';
import { startPageHtml } from './ui/startpage.js';
import { startBoard } from './ui/startboard.js';
import { AnimatedBackground } from './ui/background.js';
import { ANIMATIONS, loadSettings, RECENT_DIRS_KEY, RECENT_KEY, SESSION_KEY, STORAGE_KEY, storeSettings } from './domain/settings.js';
import { addRecent, loadRecent, loadRecentDirs, removeRecent, storeRecent, storeRecentDirs } from './domain/recent.js';
import { baseName, directoryOf, fileSafe, stripExtension, withExtension } from './domain/paths.js';
import { History } from './domain/history.js';
import { switchFlag, flagFor } from './flags.js';
import { getLanguage, setLanguage, t } from './i18n.js';
import { icon } from './icons.js';
import * as native from './platform/native.js';
import { PopupHost } from './platform/popups.js';
import { createPrintHost } from './print/host.js';
import { applyFont, applyTheme, resolveTheme, themeName } from './themes.js';
import { escapeHtml, frameThrottle, keyLabel, pointerDrag } from './ui/dom.js';
import { bindSteppers } from './stepper.js';
import { DOC_KINDS, docLabel, docWindowTitle } from './domain/helpdocs.js';
import { PROGRESS_ICONS } from './ui/progressicons.js';

const root = document.querySelector('#app');
const desktop = native.isDesktop();
const appWindow = desktop ? getCurrentWindow() : null;
const popups = new PopupHost();
const VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '1.0.0';
const prefersDark = () => Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches);
const lang = () => (getLanguage() === 'en' ? 'en' : 'ko');

const state = {
  settings: loadSettings(globalThis.localStorage),
  project: null,
  path: null,
  handle: null,
  dirty: false,
  history: new History(150),
  tab: 'project',
  sel: { kind: 'project', id: null },
  setupMesh: null,
  solving: null,
  log: [],
  notice: null,
  bottomTab: 'messages',
  chartIndex: 0,
  // The load step each system's results show (system id → 0-based step; the last step when unset).
  loadStep: {},
  showStart: true,
  recent: loadRecent(globalThis.localStorage),
  recentDirs: loadRecentDirs(globalThis.localStorage),
  maximized: false,
  cmTab: 'geometry',
  animate: false,
  probe: null,
  /** Section plane of the 3D view (results): on/off, axis, offset across the model (0-1), clip, flip. */
  section: { enabled: false, axis: 'x', offset: 0.5, clip: true, flip: false },
  /** The next click in the 3D view places a probe. */
  pickProbe: false,
  info: null,
  untitled: 0,
};

// ───────────────────────── context shared with the panels and the 3D view

const units = () => state.settings.unitSystem ?? 'mm';
const activeSystem = () => state.project?.systems.find((s) => s.id === state.project.active) ?? state.project?.systems[0] ?? null;
const systemById = (id) => state.project?.systems.find((s) => s.id === id) ?? null;
const selected = () => state.sel;

function resultTitle(sys, item) {
  if (item.mode && item.quantity === 'modePotential') return t('res.modePotentialN', { n: item.index + 1, f: fmt(item.mode.frequency, 4) });
  if (item.mode && item.quantity === 'modePressure') return t('res.modePressureN', { n: item.index + 1, f: fmt(item.mode.frequency, 4) });
  if (item.mode) {
    if (item.quantity === 'bucklingMode') return t('res.bucklingModeN', { n: item.index + 1, f: item.mode.factor === null ? '—' : fmt(item.mode.factor, 4) });
    if (item.mode.harmonic !== undefined) return t('res.modeHarmonicN', { n: item.index + 1, f: fmt(item.mode.frequency, 4), k: item.mode.harmonic });
    return t('res.modeN', { n: item.index + 1, f: fmt(item.mode.frequency, 4) });
  }
  if (item.expression) return item.expression.name || t('res.expression');
  return t(`res.${item.quantity}`);
}

const ctx = {
  state, t, lang, units, activeSystem, systemById, selected, resultTitle, commands: null, model: null,
  errorText: (e) => errorText(e),
  showError: (k, e) => showError(k, e),
  renderSome: (parts) => renderSome(parts),
  facePicked: (hit, ev) => facePicked(hit, ev),
  parameterCandidates: () => parameterCandidates(),
  addProbeAt: (p) => addProbeAt(p),
  addPathAt: (a, b) => addPathAt(a, b),
  notifyKey: (kind, key) => notify(kind, t(key)),
  pathCharts: (sys) => pathChartsOf(sys),
  moveBody: (id, d) => moveBody(id, d),
  noteText: (k) => noteText(k),
  studyChart: () => studyChart(),
};
const model = createModel(ctx);
ctx.model = model;

// ───────────────────────── notices, errors

let noticeTimer = 0;
function notify(kind, text, detail = '') {
  state.notice = { kind, text };
  state.log.unshift({ kind, text, detail, at: new Date() });
  state.log.length = Math.min(state.log.length, 300);
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { state.notice = null; renderStatus(); }, 6000);
  renderStatus();
  if (state.bottomTab === 'messages') renderBottom();
}

function errorText(error) {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  const [key, ...rest] = raw.split(':');
  const text = t(`err.${key}`, { detail: rest.join(':') }, null);
  return text ?? raw;
}

function showError(titleKey, error, context = '') {
  const text = errorText(error);
  notify('error', `${t(titleKey)}: ${text}`, String(error?.stack ?? ''));
  if (String(error?.message ?? error) === 'cancelled') return;
  popups.open('error', { title: t(titleKey), message: text, detail: String(error?.stack ?? context ?? ''), context }).catch(() => {});
}

// ───────────────────────── project changes (undo / redo)

function snapshot() { return packProject(state.project); }

function change(labelKey, mutate, { geometry = false, keepResults = false } = {}) {
  if (!state.project) return;
  state.history.record(snapshot(), labelKey);
  mutate(state.project);
  state.dirty = true;
  if (!keepResults) for (const s of state.project.systems) if (s.status === 'solved') s.status = 'outdated';
  if (geometry) state.setupMesh = null;
  afterChange();
}

function afterChange() {
  renderAll();
  if (state.tab === 'model') { model.refreshSetupMesh(); model.overlays(); }
}

function restore(text) {
  const keep = new Map(state.project.systems.map((s) => [s.id, { result: s.result, status: s.status }]));
  state.project = unpackProject(text);
  for (const s of state.project.systems) { const k = keep.get(s.id); if (k?.result) { s.result = k.result; s.status = k.status === 'solved' ? 'outdated' : s.status; } }
  state.dirty = true;
  state.setupMesh = null;
  afterChange();
}

function undo() { const e = state.history.undo(snapshot()); if (e) { restore(e.snapshot); notify('info', t('notice.undo', { op: t(e.label) })); } }
function redo() { const e = state.history.redo(snapshot()); if (e) { restore(e.snapshot); notify('info', t('notice.redo', { op: t(e.label) })); } }

// ───────────────────────── documents

async function setProject(project, { path = null, handle = null, dirty = false } = {}) {
  model.stopAnimation();
  state.project = project;
  state.path = path;
  state.handle = handle;
  state.dirty = dirty;
  state.history.clear();
  state.setupMesh = null;
  model.resetSetup();
  state.sel = { kind: 'project', id: null };
  state.showStart = false;
  state.tab = project.systems.length ? 'project' : 'model';
  persistSession();
  renderAll();
}

// ───────────────────────── session (Settings › General › Restore the last session)

// Only the first copy of the program keeps and restores the session; a second copy started beside it
// (instance_info) leaves it alone, so it never takes the first one's project away.
let sessionOwner = true;

/** Remembers the project that is open (desktop: its file), for the next start. */
function persistSession() {
  if (!desktop || !sessionOwner) return;
  try { globalThis.localStorage?.setItem(SESSION_KEY, JSON.stringify({ files: state.path ? [state.path] : [], at: Date.now() })); } catch { /* storage full or blocked */ }
}

/** At start: the project that was open last time, when the setting asks for it and it still exists. */
async function restoreSession() {
  if (!desktop || !sessionOwner || !state.settings.restoreSession || state.project) return false;
  let files = [];
  try { files = JSON.parse(globalThis.localStorage?.getItem(SESSION_KEY) ?? '{}')?.files ?? []; } catch { /* none kept */ }
  files = files.filter((f) => typeof f === 'string' && f);
  if (!files.length) return false;
  const exists = await native.pathsExist(files).catch(() => files.map(() => false));
  const path = files.find((f, i) => exists[i]);
  if (!path) return false;
  await openPath(path);
  return Boolean(state.project);
}

async function newProject() {
  if (!(await confirmReplace())) return;
  state.untitled += 1;
  const p = createProject(t('new.projectName', { n: state.untitled }));
  await setProject(p);
  notify('info', t('notice.newProject'));
}

async function confirmReplace() {
  if (!state.project || !state.dirty) return true;
  const choice = await ask({ title: t('confirm.unsavedTitle'), message: t('confirm.unsaved', { name: projectName() }), icon: 'warning', buttons: [{ id: 'save', label: t('action.save'), primary: true }, { id: 'discard', label: t('confirm.discard'), danger: true }, { id: 'cancel', label: t('confirm.cancel') }] });
  if (choice === 'save') return saveProject();
  return choice === 'discard';
}

async function ask(params) { const r = await popups.open('confirm', params); return r?.choice ?? 'cancel'; }

const projectName = () => (state.path ? baseName(state.path) : state.project?.name || t('tabs.untitled', { n: 1 }));
const safeName = () => fileSafe(state.path ? stripExtension(baseName(state.path)) : state.project?.name || 'project');

async function openSample(id) {
  if (!(await confirmReplace())) return;
  const p = buildSample(id, lang());
  if (!p) return;
  await setProject(p);
  state.tab = 'model';
  const s = activeSystem();
  state.sel = s ? { kind: 'system', id: s.id } : { kind: 'project' };
  renderAll();
  model.refreshSetupMesh();
  notify('info', t('notice.sampleOpened', { name: p.name }));
}

/** File › Open…; `folder` (a recent folder) is where the dialog starts, else the last folder. */
async function openWithDialog(folder = null) {
  if (!(await confirmReplace())) return;
  try {
    if (desktop) {
      const [path] = await native.chooseDiagramsToOpen(typeof folder === 'string' && folder ? folder : state.settings.lastDirectory);
      if (path) await openPath(path);
    } else {
      const [file] = await native.pickDiagramFilesWeb();
      if (file) await openContent(file.name, file.content, file.handle);
    }
  } catch (error) { showError('error.open', error); }
}

async function openPath(path) {
  try {
    if (/\.stl$/i.test(path)) { const b64 = await native.readBase64File(path); const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); return importStlBytes(baseName(path), bytes); }
    if (cadKind(path)) return importCadText(baseName(path), await native.readTextFile(path, 'open'));
    const text = await native.readTextFile(path, 'open');
    await setProject(unpackProject(text), { path });
    rememberRecent({ path });
    notify('success', t('notice.opened', { name: baseName(path) }));
  } catch (error) { showError('error.open', error); }
}

async function openContent(name, content, handle = null) {
  if (/\.stl$/i.test(name)) return importStlBytes(name, content instanceof Uint8Array ? content : new TextEncoder().encode(content));
  if (cadKind(name)) return importCadText(name, typeof content === 'string' ? content : new TextDecoder().decode(content));
  const text = typeof content === 'string' ? content : new TextDecoder().decode(content);
  await setProject(unpackProject(text), { path: null, handle });
  state.project.name ||= stripExtension(name);
  rememberRecent({ path: name, web: true });
  notify('success', t('notice.opened', { name }));
  renderAll();
}

async function openRecent(path) {
  if (!(await confirmReplace())) return;
  if (!desktop) { notify('info', t('notice.recentWeb')); return openWithDialog(); }
  const [exists] = await native.pathsExist([path]);
  if (!exists) { state.recent = removeRecent(state.recent, path); storeRecent(globalThis.localStorage, state.recent); notify('warning', t('notice.missingFile', { name: baseName(path) })); return renderAll(); }
  return openPath(path);
}

function rememberRecent(entry) {
  state.recent = addRecent(loadRecent(globalThis.localStorage), entry);
  storeRecent(globalThis.localStorage, state.recent);
  if (!entry.web) {
    const dir = directoryOf(entry.path);
    if (dir) { state.recentDirs = addRecent(loadRecentDirs(globalThis.localStorage), { path: dir }); storeRecentDirs(globalThis.localStorage, state.recentDirs); updateSettings({ lastDirectory: dir }, { quiet: true }); }
  }
}

async function saveProject({ saveAs = false } = {}) {
  if (!state.project) return false;
  const text = packProject(state.project);
  try {
    if (desktop) {
      let path = saveAs ? null : state.path;
      if (!path) path = await native.chooseSavePath(`${state.settings.lastDirectory ? `${state.settings.lastDirectory}/` : ''}${safeName()}.${EXTENSION}`, [EXTENSION]);
      if (!path) return false;
      // A project of an earlier version is saved beside it under this version's extension.
      path = withExtension(path.replace(/\.my3d$/i, ''), EXTENSION);
      await native.writeTextFile(path, text, 'save');
      state.path = path;
      rememberRecent({ path });
      persistSession();
    } else {
      const r = await native.saveFileWeb(text, { name: `${safeName()}.${EXTENSION}`, handle: /\.my3d$/i.test(state.handle?.name ?? '') ? null : state.handle, saveAs });
      if (!r) return false;
      state.handle = r.handle;
      rememberRecent({ path: r.name, web: true });
    }
    state.dirty = false;
    notify('success', t('notice.saved', { name: projectName() }));
    renderAll();
    return true;
  } catch (error) { showError('error.save', error); return false; }
}

async function closeProject() {
  if (!(await confirmReplace())) return;
  model.stopAnimation();
  state.project = null;
  state.path = null;
  state.dirty = false;
  state.showStart = true;
  persistSession();
  renderAll();
}

async function saveExport(name, type, content, mime = 'application/octet-stream') {
  if (desktop) {
    const path = await native.chooseSavePath(`${state.settings.lastDirectory ? `${state.settings.lastDirectory}/` : ''}${name}`, [type]);
    if (!path) return;
    if (typeof content === 'string') await native.writeTextFile(path, content, 'export');
    else {
      const bytes = content instanceof Uint8Array ? content : new Uint8Array(content);
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      await native.writeBase64File(path, btoa(bin), 'export');
    }
    notify('success', t('notice.exported', { name: baseName(path) }));
  } else {
    await native.saveFileWeb(typeof content === 'string' ? content : new Blob([content], { type: mime }), { name, saveAs: true, mime });
    notify('success', t('notice.exported', { name }));
  }
}

// ───────────────────────── geometry

function addTemplateBody(template) {
  if (!state.project) return;
  let id = null;
  change('op.addBody', (p) => {
    // A new body sits beside the others (along +X), unless it is the first.
    let x = 0;
    if (p.bodies.length) { const boxes = p.bodies.map((b) => ctxBox(b)); x = Math.max(...boxes.map((b) => b[1][0])) + 20; }
    const b = addBody(p, template, { name: `${t(`tpl.${template}`)} ${p.bodies.length + 1}`, material: template === 'coil' ? 'copper' : template === 'magnetDisc' ? 'magnetNdFeB' : template === 'duct' || template === 'bentChannel' ? 'water' : 'steel', position: [x, 0, 0] });
    if (p.bodies.length > 1) { const w = ctxBox(b); b.position[0] += x - w[0][0]; }
    id = b.id;
  }, { geometry: true });
  select({ kind: 'body', id });
  state.tab = 'model';
  renderAll();
}

function ctxBox(b) { return boxOf(b); }
import { boxOfBody as boxOf } from './sim/project.js';

async function importStl() {
  try {
    if (desktop) {
      const [path] = await native.chooseFiles(state.settings.lastDirectory, [{ name: 'STL (*.stl)', extensions: ['stl'] }], false);
      if (!path) return;
      const b64 = await native.readBase64File(path);
      await importStlBytes(baseName(path), Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
    } else {
      const [file] = await native.pickWithInput('.stl');
      if (file) await importStlBytes(file.name, new Uint8Array(await file.arrayBuffer()));
    }
  } catch (error) { showError('error.import', error); }
}

/** File › Import CAD: STEP or IGES solids as bodies (an assembly keeps its arrangement). */
async function importCad() {
  try {
    if (desktop) {
      const [path] = await native.chooseFiles(state.settings.lastDirectory, [{ name: 'STEP · IGES (*.step, *.stp, *.iges, *.igs)', extensions: CAD_EXTENSIONS }], false);
      if (!path) return;
      await importCadText(baseName(path), await native.readTextFile(path, 'open'));
    } else {
      const [file] = await native.pickWithInput(CAD_EXTENSIONS.map((e) => `.${e}`).join(','));
      if (file) await importCadText(file.name, await file.text());
    }
  } catch (error) { showError('error.import', error); }
}

async function importCadText(name, text) {
  notify('info', t('notice.cadReading', { name }));
  await new Promise((r) => setTimeout(r, 30)); // the notice shows before the work
  let result;
  try { result = readCad(name, text, { quality: state.settings.cadQuality ?? 'normal' }); } catch (error) { showError('error.import', error); return; }
  const bodies = cadBodies(result, stripExtension(name));
  if (!state.project) await setProject(createProject(stripExtension(name)));
  const ids = [];
  change('op.importCad', (p) => { for (const b of bodies) ids.push(addBody(p, 'stl', { name: b.name, stl: b.stl, position: b.position }).id); }, { geometry: true });
  select({ kind: 'body', id: ids[0] });
  state.tab = 'model';
  renderAll();
  const tris = bodies.reduce((n, b) => n + b.triangles, 0);
  const failed = bodies.reduce((n, b) => n + b.failed, 0);
  notify(failed ? 'warning' : 'success', t(failed ? 'notice.cadPartial' : 'notice.cadImported', { name, n: bodies.length, tris: tris.toLocaleString(), failed }));
  return ids;
}

async function importStlBytes(name, bytes) {
  const tris = parseStl(bytes);
  if (!state.project) await setProject(createProject(stripExtension(name)));
  let id = null;
  change('op.importStl', (p) => {
    // Centre the mesh on the origin (its own coordinates stay in the body's parameters).
    const lo = [Infinity, Infinity, Infinity]; const hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < tris.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], tris[i + k]); hi[k] = Math.max(hi[k], tris[i + k]); }
    const c = lo.map((v, k) => (v + hi[k]) / 2);
    const centred = tris.map((v, i) => Number((v - c[i % 3]).toFixed(5)));
    const b = addBody(p, 'stl', { name: stripExtension(name), stl: centred });
    id = b.id;
  }, { geometry: true });
  select({ kind: 'body', id });
  state.tab = 'model';
  renderAll();
  notify('success', t('notice.stlImported', { name, n: Math.round(tris.length / 9).toLocaleString() }));
}

// ───────────────────────── systems and conditions

function addSystemOf(type, from = null) {
  if (!state.project) return;
  let id = null;
  change('op.addSystem', (p) => { const s = addSystem(p, type, { from }); s.mesh.order = SYSTEMS[type].linearOnly ? 1 : Number(state.settings.defaultOrder) || 2; id = s.id; }, { keepResults: true });
  state.sel = { kind: 'system', id };
  renderAll();
  notify('info', t('notice.systemAdded', { name: t(`sys.${type}`) }));
}

function activate(sysId) {
  if (!state.project || state.project.active === sysId) return;
  state.project.active = sysId;
  model.stopAnimation();
  if (state.tab === 'model') model.showSetup();
  renderAll();
}

function addCondition(type) {
  const sys = activeSystem();
  if (!sys) return notify('warning', t('notice.noSystem'));
  let id = null;
  change('op.addBc', () => { const bc = addBc(sys, type, { name: '' }); id = bc.id; }, { keepResults: true });
  state.tab = 'model';
  select({ kind: 'bc', id });
  notify('info', t(BCS[type].target === 'none' ? 'notice.bcAddedNone' : BCS[type].target === 'bodies' ? 'notice.bcAddedBodies' : 'notice.bcAddedFaces', { name: t(`bc.${type}`) }));
}

function addContact() {
  const sys = activeSystem();
  const p = state.project;
  if (!sys || p.bodies.length < 2) return notify('warning', t('notice.contactNeedsTwo'));
  let id = null;
  change('op.addContact', () => { const c = { id: newId('k'), type: 'bonded', a: p.bodies[0].id, b: p.bodies[1].id, friction: 0.2, suppressed: false }; sys.contacts.push(c); id = c.id; });
  select({ kind: 'contact', id });
}

function autoContacts() {
  const sys = activeSystem();
  const info = state.setupMesh?.info;
  if (!sys || !info) return notify('warning', t('notice.meshFirst'));
  const pairs = new Set();
  for (const f of info.faces) if (f.other && f.other !== 'air' && f.body < f.other) pairs.add(`${f.body}|${f.other}`);
  let n = 0;
  change('op.addContact', () => {
    for (const key of pairs) {
      const [a, b] = key.split('|');
      if (sys.contacts.some((c) => (c.a === a && c.b === b) || (c.a === b && c.b === a))) continue;
      sys.contacts.push({ id: newId('k'), type: 'bonded', a, b, friction: 0.2, suppressed: false });
      n++;
    }
  });
  notify(n ? 'success' : 'info', t('notice.autoContacts', { n }));
}

function facePicked(hit, event) {
  const sys = activeSystem();
  const sel = state.sel;
  if (sel.kind === 'sizing' && sys) {
    const z = sys.mesh?.sizings?.find((x) => x.id === sel.id);
    const info = state.setupMesh?.info;
    if (!z || !hit || !info) return;
    const extend = event?.ctrlKey || event?.shiftKey || event?.metaKey || !state.settings.pickReplace;
    if (z.kind === 'edges') {
      // The edge nearest the click between the clicked face and a neighbouring face of the body.
      const other = model.edgeNear(hit.face, hit.point, info);
      if (other < 0) return notify('warning', t('notice.noEdge'));
      const pair = [hit.sig, model.sigOf(other, info)];
      change('op.pickEdge', () => {
        z.edges ??= [];
        const same = (e) => { const f = e.map((s) => model.faceOf(s, info)); return (f[0] === hit.face && f[1] === other) || (f[1] === hit.face && f[0] === other); };
        const i = z.edges.findIndex(same);
        if (i >= 0) z.edges.splice(i, 1); else { if (!extend) z.edges = []; z.edges.push(pair); }
      });
      return;
    }
    change('op.pickFace', () => {
      z.faces ??= [];
      const i = z.faces.findIndex((f) => model.faceOf(f, info) === hit.face);
      if (i >= 0) z.faces.splice(i, 1); else { if (!extend) z.faces = []; z.faces.push(hit.sig); }
    });
    return;
  }
  if (sel.kind === 'bc' && sys) {
    const bc = sys.bcs.find((b) => b.id === sel.id);
    const def = BCS[bc?.type];
    if (!bc || !hit) return;
    if (def.target.includes('faces')) {
      change('op.pickFace', () => {
        const i = bc.faces.findIndex((f) => model.faceOf(f, state.setupMesh?.info) === hit.face);
        if (i >= 0) bc.faces.splice(i, 1);
        else { if (!(event?.ctrlKey || event?.shiftKey || event?.metaKey) && state.settings.pickReplace) bc.faces = []; bc.faces.push(hit.sig); }
      }, { keepResults: false });
      return;
    }
    if (def.target === 'bodies') {
      change('op.pickBody', () => { bc.bodies = bc.bodies.includes(hit.body) ? bc.bodies.filter((b) => b !== hit.body) : [...bc.bodies, hit.body]; });
      return;
    }
  }
  if (hit) select({ kind: 'body', id: hit.body });
}

// ───────────────────────── probes, section plane, booleans

/** Moves a body (dragged with the handles in the 3D view) by d (model units), rounded to 0.1 mm. */
function moveBody(id, d) {
  const b = state.project?.bodies.find((x) => x.id === id);
  if (!b) return;
  change('op.moveBody', () => { b.position = b.position.map((v, k) => Number((v + d[k]).toFixed(1))); }, { geometry: true });
  notify('info', t('notice.moved', { name: b.name, x: fmt(d[0], 4), y: fmt(d[1], 4), z: fmt(d[2], 4) }));
}

/** A solver note (message key, optionally "key:argument") in the user's language. */
function noteText(note) {
  const [key, ...rest] = String(note).split(':');
  return t(`note.${key}`, { detail: rest.join(':') }, String(note));
}

/** A probe at a point (model units) of the active system: its histories come with the next solution. */
function addProbeAt(point) {
  const sys = activeSystem();
  if (!sys || !point) return;
  let id = null;
  let name = '';
  change('op.addProbe', () => {
    sys.probes ??= [];
    name = `P${sys.probes.length + 1}`;
    const q = { id: newId('p'), name, point: point.map((v) => Number(Number(v).toFixed(3))) };
    sys.probes.push(q);
    id = q.id;
  }, { keepResults: true });
  state.pickProbe = false;
  notify('info', t('notice.probeAdded', { name }));
  if (state.sel.kind !== 'result') select({ kind: 'probe', id });
  else { model.overlays(); renderSome(['outline', 'details', 'bottom', 'toolbar']); }
}

/** Starts (or cancels) picking a path: its start, then its end, clicked on the model. */
function startPathPick() {
  state.pickPath = state.pickPath ? null : { start: null };
  state.pickProbe = false;
  if (state.tab !== 'model') setTab('model');
  notify('info', t(state.pickPath ? 'notice.pickPathStart' : 'notice.pickPathOff'));
  model.overlays();
  renderToolbarState();
  renderRibbon();
}

/** A path from a to b (model units) on the active system: its chart shows the shown result along it. */
function addPathAt(a, b) {
  const sys = activeSystem();
  if (!sys || !a || !b) return;
  let id = null;
  let name = '';
  change('op.addPath', () => {
    sys.paths ??= [];
    name = `L${sys.paths.length + 1}`;
    const round = (v) => v.map((x) => Number(Number(x).toFixed(3)));
    const q = { id: newId('l'), name, start: round(a), end: round(b), points: 60 };
    sys.paths.push(q);
    id = q.id;
  }, { keepResults: true });
  state.pickPath = null;
  notify('info', t('notice.pathAdded', { name }));
  select({ kind: 'path', id });
  if (sys.result) { state.bottomTab = 'graph'; const charts = [...chartsOf(sys, sys.result), ...pathChartsOf(sys)]; state.chartIndex = Math.max(0, charts.findIndex((c) => c.id === `path:${id}`)); renderSome(['bottom']); }
}

/** The charts of a system's paths for the result shown now (none when another system's or none is shown). */
function pathChartsOf(sys) {
  const shown = model.shown;
  if (!sys?.paths?.length || shown?.kind !== 'result' || shown.sysId !== sys.id || !shown.display?.values) return [];
  const title = resultTitle(sys, shown.item);
  return sys.paths.map((q, i) => pathChart({ ...q, name: q.name || `L${i + 1}` }, shown.display, shown.meshInfo, title)).filter(Boolean);
}

/** The selected path's chart (null without a shown result). */
function selectedPathChart() {
  const sys = activeSystem();
  return pathChartsOf(sys).find((c) => c.id === `path:${state.sel.id}`) ?? null;
}

async function exportPathCsv() {
  const c = selectedPathChart();
  if (!c) return notify('warning', t('notice.noPathValues'));
  const us = units();
  const kind = c.y;
  const lines = [`s (${unitLabel('length', us)}),x (mm),y (mm),z (mm),${c.yLabel} (${unitLabel(kind, us)})`];
  const r = c.samples;
  for (let i = 0; i < r.s.length; i++) lines.push([toDisplay('length', c.series[0].x[i], us), ...r.points[i].map((v) => Number(v.toFixed(4))), Number.isFinite(r.values[i]) ? toDisplay(kind, r.values[i], us) : ''].join(','));
  await saveExport(`${safeName()}-${fileSafe(c.title)}.csv`, 'csv', lines.join('\n'), 'text/csv');
}

/** A new user expression of the active system (shown with its results), selected for editing. */
function addExpressionOf() {
  const sys = activeSystem();
  if (!sys) return;
  let id = null;
  change('op.addExpression', () => {
    sys.expressions ??= [];
    const x = { id: newId('x'), name: `${t('res.expression')} ${sys.expressions.length + 1}`, expr: defaultExpression(sys), kind: 'ratio' };
    sys.expressions.push(x);
    id = x.id;
  }, { keepResults: true });
  if (sys.result?.result?.fields) select({ kind: 'result', id: `${sys.id}:expr:${id}` });
  else select({ kind: 'expression', id });
}

/** A first formula that works for the system's results (its first result quantity). */
function defaultExpression(sys) {
  const f = sys.result?.result?.fields ?? {};
  for (const k of ['vonMises', 'temperature', 'potential', 'flux', 'displacement', 'pressure', 'spl']) if (f[k]) return `${k} * 1`;
  const first = Object.keys(f).find((k) => f[k]?.length === (sys.result?.mesh?.positions?.length ?? 0) / 3);
  return first ? `${first} * 1` : 'x * 1000';
}

/** A new light above and in front of the model (or at a picked point), selected for editing. */
function addLightNear(point = null) {
  const info = state.setupMesh?.info ?? activeSystem()?.result?.mesh;
  let c = [0, 0, 0]; let r = 100;
  if (info?.positions) {
    const pos = info.positions; const lo = [Infinity, Infinity, Infinity]; const hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], pos[i + k]); hi[k] = Math.max(hi[k], pos[i + k]); }
    c = lo.map((v, k) => (v + hi[k]) / 2); r = Math.max(10, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2);
  }
  const round = (v) => Number(v.toFixed(1));
  let id = null;
  change('op.addLight', (p) => {
    const n = (p.lights ?? []).length;
    const angle = (-Math.PI / 4) + n * (Math.PI / 3);
    const position = point ?? [c[0] + 1.4 * r * Math.cos(angle), c[1] + 1.4 * r * Math.sin(angle), c[2] + 1.6 * r];
    id = addLight(p, { position: position.map(round), target: c.map(round), name: `${t('light.name')} ${n + 1}` }).id;
  }, { keepResults: true });
  select({ kind: 'light', id });
}

/** A new sizing control (on faces or edges) of the active system's mesh, selected for picking. */
function addSizingOf(kind) {
  const sys = activeSystem();
  if (!sys) return;
  let id = null;
  change('op.addSizing', () => { id = addSizing(sys, kind).id; });
  if (state.tab !== 'model') setTab('model');
  select({ kind: 'sizing', id });
  notify('info', t(kind === 'edges' ? 'help.pickEdges' : 'help.pickSizingFaces'));
}

function startProbePick() {
  state.pickProbe = !state.pickProbe;
  notify('info', t(state.pickProbe ? 'notice.pickProbe' : 'notice.pickProbeOff'));
  renderToolbarState();
  renderRibbon();
}

/** Changes the section plane (view state, not part of the project). */
function setSection(patch) {
  state.section = { ...state.section, ...patch };
  if (patch.enabled && state.tab !== 'model') setTab('model');
  model.overlays();
  renderToolbarState();
  if ('enabled' in patch || 'axis' in patch || 'clip' in patch || 'flip' in patch) renderSome(['details', 'ribbon']);
}

/** Combines the selected body with a tool body: the tool is used up (not meshed on its own). */
function addBooleanOp(bodyId, op, toolId) {
  const p = state.project;
  const b = p?.bodies.find((x) => x.id === bodyId);
  const tool = p?.bodies.find((x) => x.id === toolId);
  if (!b || !tool || b.id === tool.id) return;
  if (usesBody(p, tool.id, b.id)) return notify('warning', t('notice.boolCycle'));
  change('op.boolean', (pr) => {
    const bb = pr.bodies.find((x) => x.id === bodyId);
    const tt = pr.bodies.find((x) => x.id === toolId);
    bb.ops = [...(bb.ops ?? []), { op, tool: toolId }];
    tt.tool = true;
    // Conditions on the tool's faces no longer apply.
    for (const s of pr.systems) for (const bc of s.bcs) { bc.faces = bc.faces.filter((f) => f.body !== toolId); bc.bodies = bc.bodies.filter((x) => x !== toolId); }
  }, { geometry: true });
  notify('success', t('notice.boolDone', { op: t(`cmd.bool${op[0].toUpperCase()}${op.slice(1)}`), a: b.name, b: tool.name }));
  // Bodies apart: nothing changes until the tool is moved onto the body (its placement stays editable).
  const [ba, bb] = [ctxBox(b), ctxBox(tool)];
  if ([0, 1, 2].some((k) => ba[1][k] <= bb[0][k] || bb[1][k] <= ba[0][k])) notify('warning', t('notice.boolApart', { b: tool.name }));
}

/** Whether body `id` (or a tool of it) uses body `target`. */
function usesBody(p, id, target) {
  const b = p.bodies.find((x) => x.id === id);
  return (b?.ops ?? []).some((o) => o.tool === target || usesBody(p, o.tool, target));
}

function removeBooleanOp(bodyId, index) {
  change('op.boolean', (pr) => {
    const b = pr.bodies.find((x) => x.id === bodyId);
    const op = b?.ops?.[index];
    if (!op) return;
    b.ops.splice(index, 1);
    const tool = pr.bodies.find((x) => x.id === op.tool);
    if (tool && !pr.bodies.some((x) => (x.ops ?? []).some((o) => o.tool === tool.id))) tool.tool = false;
  }, { geometry: true });
}

/** The tool menu of a boolean: the other bodies (not already tools). */
function booleanMenu(op, anchor) {
  const p = state.project;
  const b = p.bodies.find((x) => x.id === state.sel.id);
  if (!b) return undefined;
  const others = p.bodies.filter((x) => x.id !== b.id && !x.tool && !usesBody(p, x.id, b.id));
  if (!others.length) return notify('warning', t('notice.boolNoTool'));
  const handlers = {};
  const items = others.map((x) => { const id = `custom:tool:${x.id}`; handlers[id] = () => addBooleanOp(b.id, op, x.id); return { id, label: x.name, icon: TEMPLATES[x.template]?.icon ?? 'body' }; });
  const at = anchor ?? (() => { const el = root.querySelector(`[data-command="bool:${op}"]`); return el ? anchorBelow(el) : { x: window.screenX + 200, y: window.screenY + 200 }; })();
  return showMenu(items, at, 'context', { handlers, header: t('menu.boolTool', { name: b.name }) });
}

/**
 * Settings › General › Ask before deleting: a body (its conditions lose its faces, its booleans go),
 * an analysis system (with its results), a material or a study parameter (the design points go) is
 * deleted only after a yes. Smaller items (a condition, a probe …) go at once — Undo brings them back.
 */
async function confirmDelete(kind, name) {
  if (!state.settings.confirmDelete) return true;
  const choice = await ask({ title: t('confirm.deleteTitle'), message: t(`confirm.delete.${kind}`, { name }), icon: 'trash', buttons: [{ id: 'delete', label: t('cmd.delete'), primary: true, danger: true }, { id: 'cancel', label: t('confirm.cancel') }] });
  return choice === 'delete';
}

async function deleteSelection() {
  const sel = state.sel;
  const p = state.project;
  if (!p) return;
  const sys = activeSystem();
  if (sel.kind === 'body' && !(await confirmDelete('body', p.bodies.find((b) => b.id === sel.id)?.name ?? ''))) return;
  if (sel.kind === 'system') { const s = p.systems.find((x) => x.id === sel.id); if (!s || !(await confirmDelete('system', s.name || t(`sys.${s.type}`)))) return; }
  switch (sel.kind) {
    case 'body': change('op.delete', () => { for (const b of p.bodies) { if ((b.ops ?? []).some((o) => o.tool === sel.id)) b.ops = b.ops.filter((o) => o.tool !== sel.id); } const gone = p.bodies.find((b) => b.id === sel.id); for (const o of gone?.ops ?? []) { const tb = p.bodies.find((b) => b.id === o.tool); if (tb) tb.tool = false; } p.bodies = p.bodies.filter((b) => b.id !== sel.id); for (const s of p.systems) { for (const bc of s.bcs) { bc.faces = bc.faces.filter((f) => f.body !== sel.id); bc.bodies = bc.bodies.filter((b) => b !== sel.id); } s.contacts = s.contacts.filter((c) => c.a !== sel.id && c.b !== sel.id); } }, { geometry: true }); break;
    case 'bc': change('op.delete', () => { sys.bcs = sys.bcs.filter((b) => b.id !== sel.id); }); break;
    case 'contact': change('op.delete', () => { sys.contacts = sys.contacts.filter((c) => c.id !== sel.id); }); break;
    case 'probe': change('op.delete', () => { sys.probes = (sys.probes ?? []).filter((q) => q.id !== sel.id); }, { keepResults: true }); break;
    case 'sizing': change('op.delete', () => { sys.mesh.sizings = (sys.mesh.sizings ?? []).filter((z) => z.id !== sel.id); }); break;
    case 'path': change('op.delete', () => { sys.paths = (sys.paths ?? []).filter((q) => q.id !== sel.id); }, { keepResults: true }); break;
    case 'expression': change('op.delete', () => { sys.expressions = (sys.expressions ?? []).filter((x) => x.id !== sel.id); }, { keepResults: true }); break;
    case 'result': { const id = String(sel.id).split(':expr:')[1]; if (!id) return; change('op.delete', () => { sys.expressions = (sys.expressions ?? []).filter((x) => x.id !== id); }, { keepResults: true }); break; }
    case 'light': change('op.delete', () => { p.lights = (p.lights ?? []).filter((l) => l.id !== sel.id); }, { keepResults: true }); break;
    case 'system': change('op.delete', () => { p.systems = p.systems.filter((s) => s.id !== sel.id); p.links = p.links.filter((l) => l.from !== sel.id && l.to !== sel.id); p.active = p.systems[0]?.id ?? null; }); break;
    default: return;
  }
  state.sel = { kind: 'project', id: null };
  renderAll();
}

function duplicateBody() {
  const b = state.project?.bodies.find((x) => x.id === state.sel.id);
  if (!b) return;
  let id = null;
  change('op.duplicate', (p) => { const c = structuredClone(b); c.id = newId('b'); c.name = `${b.name} (2)`; const box = boxOf(b); c.position = [b.position[0] + (box[1][0] - box[0][0]) + 10, b.position[1], b.position[2]]; p.bodies.push(c); id = c.id; }, { geometry: true });
  select({ kind: 'body', id });
}

function select(sel) {
  state.sel = sel;
  state.probe = null;
  if (sel.kind === 'system' || sel.kind === 'settings' || sel.kind === 'mesh' || sel.kind === 'solution' || sel.kind === 'enclosure' || sel.kind === 'contacts' || sel.kind === 'probes' || sel.kind === 'paths') activate(sel.id);
  if (sel.kind === 'result') {
    const [sid, key] = sel.id.split(/:(.+)/);
    activate(sid);
    const sys = systemById(sid);
    const item = resultItems(sys, sys?.result).find((i) => i.key === key);
    if (item && state.tab === 'model') { model.ensureView(root.querySelector('#view-host')); model.showResult(sys, item); }
  } else if (model.shown?.kind === 'result' && state.tab === 'model' && !((sel.kind === 'path' || sel.kind === 'paths') && model.shown.sysId === activeSystem()?.id)) {
    // (A path keeps the shown result: its chart is of that result.)
    model.stopAnimation();
    model.showSetup();
  } else if (model.shown?.kind === 'result') model.overlays();
  if (state.tab === 'model') model.paintSetup();
  renderSome(['outline', 'details', 'status', 'ribbon', 'bottom']);
}

// ───────────────────────── solving

async function solve(sys = activeSystem(), { quiet = false } = {}) {
  if (!sys) return notify('warning', t('notice.noSystem'));
  if (state.solving) return notify('warning', t('notice.busy'));
  const p = state.project;
  if (!p.bodies.some((b) => !b.suppressed)) return notify('warning', t('notice.noBodies'));
  const missing = sys.bcs.filter((b) => !b.suppressed && BCS[b.type]?.target !== 'none' && !(b.faces?.length || b.bodies?.length));
  if (missing.length) notify('warning', t('notice.bcNoScope', { name: missing.map((b) => b.name || t(`bc.${b.type}`)).join(', ') }));
  const job = buildJob(p, sys);
  const signal = {};
  state.solving = { sysId: sys.id, fraction: 0, key: 'progress.mesh', signal, started: Date.now() };
  sys.status = 'solving';
  model.stopAnimation();
  renderSome(['outline', 'schematic', 'status', 'toolbar', 'ribbon']);
  try {
    const result = await withProgress('progress.solveTitle', sys.name || t(`sys.${sys.type}`), (op, report) => runJob(job, {
      signal,
      onProgress: (f, key) => { state.solving.fraction = f; state.solving.key = key; report({ fraction: f, text: t(key, null, key) }); renderStatusThrottled(); },
    }), { cancellable: true, onCancel: () => signal.cancel?.() });
    // The browser's solver has no clock: the time is measured here.
    if (!result.elapsedMs) result.elapsedMs = Date.now() - state.solving.started;
    sys.result = result;
    sys.status = 'solved';
    sys.error = null;
    for (const n of result.notes ?? []) notify('warning', `${sys.name || t(`sys.${sys.type}`)}: ${noteText(n)}`);
    const items = resultItems(sys, result);
    if (!quiet) {
      notify('success', t('notice.solved', { name: sys.name || t(`sys.${sys.type}`), s: fmt((result.elapsedMs ?? Date.now() - state.solving.started) / 1000, 3) }));
      state.tab = 'model';
      if (items.length) state.sel = { kind: 'result', id: `${sys.id}:${items[0].key}` };
    }
    return result;
  } catch (error) {
    sys.status = String(error?.message ?? error) === 'cancelled' ? 'setup' : 'error';
    sys.error = error?.message ?? String(error);
    if (!quiet) { if (sys.status === 'error') showError('error.solve', error); else notify('info', t('notice.cancelled')); }
    throw error;
  } finally {
    state.solving = null;
    renderAll();
    if (state.sel.kind === 'result' && !quiet) select(state.sel);
  }
}

async function solveAll() {
  for (const s of state.project?.systems ?? []) {
    try { await solve(s); } catch { break; }
  }
}

function stopSolve() { state.solving?.signal?.cancel?.(); }

// Progress popup (the shell's): delayed, cancellable.
async function withProgress(titleKey, name, task, { delay = 300, cancellable = false, onCancel = null } = {}) {
  const op = `op-${newId()}`;
  let shown = false;
  let last = null;
  const show = () => { shown = true; popups.open('progress', { title: t(titleKey), icon: PROGRESS_ICONS[titleKey] ?? 'solve', nameIcon: 'simSystems', name, op, last, cancellable, delay: 0 }).then((r) => { if (r?.cancel) onCancel?.(); }); };
  const timer = setTimeout(show, delay);
  popups.on(`cancel:${op}`, () => onCancel?.());
  try {
    return await task(op, (progress) => {
      last = { op, done: Math.round((progress.fraction ?? 0) * 1000), total: 1000, text: progress.text ?? '' };
      if (shown) popups.post('progress', { type: 'progress', ...last });
    });
  } finally {
    clearTimeout(timer);
    if (shown) { popups.post('progress', { type: 'done' }); setTimeout(() => popups.hide('progress'), 300); }
  }
}

// ───────────────────────── results: export

function currentResult() {
  if (state.sel.kind !== 'result') return null;
  const [sid, key] = state.sel.id.split(/:(.+)/);
  const sys = systemById(sid);
  const item = resultItems(sys, sys?.result).find((i) => i.key === key);
  return item ? { sys, item } : null;
}

async function exportCsv() {
  const cur = currentResult();
  const sys = cur?.sys ?? activeSystem();
  const r = sys?.result;
  if (!r) return notify('warning', t('notice.noResult'));
  const us = units();
  const lines = [];
  if (cur) {
    const d = displayOf(cur.item, r, 1);
    const pos = r.mesh.positions;
    const kind = d.kind;
    lines.push(`node,x (mm),y (mm),z (mm),${resultTitle(sys, cur.item)} (${unitLabel(kind, us)})`);
    const vals = d.values;
    if (vals) for (let i = 0; i < vals.length; i++) lines.push(`${i + 1},${pos[3 * i]},${pos[3 * i + 1]},${pos[3 * i + 2]},${toDisplay(kind, vals[i], us)}`);
  }
  for (const c of [...chartsOf(sys, r), ...pathChartsOf(sys)]) {
    lines.push('', `# ${c.title ?? t(c.titleKey)}`, [c.xLabel ?? t(`axis.${c.x}`), ...c.series.map((s) => s.name)].join(','));
    const n = c.series[0].x.length;
    for (let i = 0; i < n; i++) lines.push([c.series[0].x[i], ...c.series.map((s) => s.y[i])].join(','));
  }
  const outs = outputsOf(sys, r);
  lines.push('', `# ${t('report.results')}`);
  for (const [k, v] of Object.entries(outs)) lines.push(`${t(`out.${k}`)},${toDisplay(OUTPUT_KINDS[k] ?? 'ratio', v, us)},${unitLabel(OUTPUT_KINDS[k] ?? 'ratio', us)}`);
  await saveExport(`${safeName()}-${fileSafe(sys.name || sys.type)}.csv`, 'csv', lines.join('\n'), 'text/csv');
}

async function exportImage() {
  if (!model.view) return;
  const url = model.view.snapshot();
  const bytes = Uint8Array.from(atob(url.split(',')[1]), (c) => c.charCodeAt(0));
  await saveExport(`${safeName()}.png`, 'png', bytes, 'image/png');
}

async function exportStl() {
  const sys = activeSystem();
  const tris = sys?.result?.topology?.surface;
  if (!tris?.length) return notify('warning', t('notice.noTopology'));
  await saveExport(`${safeName()}-optimized.stl`, 'stl', writeStl(tris, 'MySolidAnalyzer topology'), 'model/stl');
}

async function exportReport() {
  const sys = activeSystem();
  const image = state.tab === 'model' && model.view ? model.view.snapshot('image/png') : null;
  await saveExport(`${safeName()}-report.html`, 'html', reportHtml(ctx, sys, { image }), 'text/html');
}

let printHost = null;
function printReport() {
  if (!state.project) return undefined;
  if (!printHost) {
    printHost = createPrintHost({
      popups, safeName, saveExport, showError,
      viewport: () => null,
      // The report is laid out in the print window on the paper chosen there, over as many pages as it needs.
      info: () => ({ mode: 'report', kind: 'report', name: state.project?.name ?? '', kindLabel: t('print.kindReport') }),
      report: async () => {
        const sys = activeSystem();
        let image = null; let legend = null; let aspect = 1.6;
        if (model.view && model.view.mesh) {
          image = model.view.snapshot('image/png');
          const r = model.view.canvas?.getBoundingClientRect();
          if (r?.width && r?.height) aspect = r.width / r.height;
          const c = model.view.contour;
          const d = model.shown?.display;
          if (c && d) legend = { title: model.shown.item ? resultTitle(systemById(model.shown.sysId), model.shown.item) : '', unit: unitLabel(d.kind, units()), min: c.min, max: c.max, colormap: c.colormap, bands: c.bands, reverse: d.reverse, format: (v) => fmt(toDisplay(d.kind, v, units())) };
        }
        return reportContent(ctx, sys, { image, aspect, legend });
      },
    });
    popups.on('print-render', (data) => printHost.render(data));
    popups.on('print-save-pdf', (data) => printHost.savePdf(data));
  }
  return printHost.open();
}

// ───────────────────────── design exploration

function parameterCandidates() {
  const p = state.project;
  if (!p) return [];
  const out = [];
  for (const b of p.bodies) for (const q of TEMPLATES[b.template]?.params ?? []) out.push({ path: `bodies.${b.id}.params.${q.key}`, label: `${b.name} · ${t(`param.${q.key}`, null, q.key)}`, kind: 'length', model: true, value: b.params[q.key] });
  const sys = activeSystem();
  if (sys) {
    for (const bc of sys.bcs) for (const f of BCS[bc.type].fields) {
      if (f.type === 'number') out.push({ path: `systems.${sys.id}.bcs.${bc.id}.${f.key}`, label: `${bc.name || t(`bc.${bc.type}`)} · ${t(`bcf.${f.key}`)}`, kind: f.kind, value: bc[f.key] });
      if (f.type === 'vector') bc[f.key]?.forEach((v, i) => { if (v !== 0) out.push({ path: `systems.${sys.id}.bcs.${bc.id}.${f.key}.${i}`, label: `${bc.name || t(`bc.${bc.type}`)} · ${t(`bcf.${f.key}`)} ${'XYZ'[i]}`, kind: f.kind, value: v }); });
    }
  }
  return out.filter((c) => !p.parameters.some((q) => q.path === c.path));
}

function addParameter(path) {
  const c = parameterCandidates().find((x) => x.path === path);
  if (!c) return;
  change('op.addParam', (p) => { const v = Number(c.value) || 1; p.parameters.push({ id: newId('q'), path, label: c.label, kind: c.kind, model: c.model, base: v, min: v * 0.8, max: v * 1.2, levels: 3, step: Math.abs(v) / 20 || 1 }); }, { keepResults: true });
}

async function runStudy() {
  const p = state.project;
  const sys = activeSystem();
  if (!sys || !p.parameters.length) return notify('warning', t('notice.studyNeeds'));
  const st = p.study;
  try {
    const doe = await runJob({ analysis: 'doe', parameters: p.parameters.map((q) => ({ name: q.label, min: q.min, max: q.max, levels: q.levels ?? 3 })), method: st.method, samples: st.samples ?? 12, seed: 7 });
    st.rows = doe.points.map((x) => ({ inputs: x, outputs: null }));
    st.fit = null;
    renderAll();
    const base = packProject(p);
    const signal = { cancelled: false };
    await withProgress('progress.studyTitle', sys.name || t(`sys.${sys.type}`), async (op, report) => {
      for (let i = 0; i < st.rows.length; i++) {
        if (signal.cancelled) break;
        const row = st.rows[i];
        const variant = unpackProject(base);
        p.parameters.forEach((q, j) => pathSet(variant, q.path, row.inputs[j]));
        const vsys = variant.systems.find((s) => s.id === sys.id);
        try {
          const r = await runJob(buildJob(variant, vsys), { onProgress: (f) => report({ fraction: (i + f) / st.rows.length, text: t('progress.studyPoint', { i: i + 1, n: st.rows.length }) }) });
          row.outputs = outputsOf(vsys, r);
        } catch (error) { row.error = errorText(error); }
        renderSome(['tab']);
      }
    }, { cancellable: true, onCancel: () => { signal.cancelled = true; } });
    state.dirty = true;
    await fitStudy({ quiet: true });
    notify('success', t('notice.studyDone', { n: st.rows.filter((r) => r.outputs).length }));
  } catch (error) { showError('error.study', error); }
  renderAll();
}

async function fitStudy({ quiet = false } = {}) {
  const p = state.project;
  const st = p.study;
  const rows = (st.rows ?? []).filter((r) => r.outputs);
  if (rows.length < p.parameters.length + 2) { if (!quiet) notify('warning', t('notice.fitNeeds')); return; }
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r.outputs)))];
  const outputs = Object.fromEntries(keys.map((k) => [k, rows.map((r) => r.outputs[k] ?? NaN)]));
  const sys = activeSystem();
  const goals = studyGoals(st, sys);
  const first = goals[0] ?? { output: SYSTEMS[sys?.type]?.outputs?.[0] ?? keys[0], goal: 'min' };
  // Constraints: "at most" an upper bound, "at least" a lower one.
  const constraints = (st.constraints ?? []).filter((c) => Number.isFinite(c.value)).map((c) => (c.op === 'ge' ? { output: c.output, min: c.value } : { output: c.output, max: c.value }));
  try {
    st.fit = await runJob({ analysis: 'fit', parameters: p.parameters.map((q) => ({ name: q.label, min: q.min, max: q.max })), inputs: rows.map((r) => r.inputs), outputs,
      objective: { output: first.output, goal: first.goal ?? 'min', target: first.target ?? 0 }, constraints,
      objectives: goals.map((g) => ({ output: g.output, goal: g.goal ?? 'min', target: g.target ?? 0, importance: Number(g.importance ?? 3) })) });
    // The solved points behind the fit (the Pareto marks index them).
    st.fit.rowIds = rows.map((r) => st.rows.indexOf(r));
    renderAll();
  } catch (error) { showError('error.study', error); }
}

/** The goals of a study (an older single objective becomes one goal). */
function studyGoals(st, sys) {
  if (st.objectives?.length) return st.objectives;
  const output = st.objective ?? SYSTEMS[sys?.type]?.outputs?.[0];
  return output ? [{ id: 'g0', output, goal: st.goal ?? 'min', target: 0, importance: 3 }] : [];
}

function addGoal(output) {
  change('op.edit', (p) => { const st = p.study; st.objectives = [...studyGoals(st, activeSystem()).filter((g) => g.output !== output), { id: newId('g'), output, goal: 'min', target: 0, importance: 3 }]; }, { keepResults: true });
}

function addConstraint(output) {
  const st = state.project.study;
  const vals = (st.rows ?? []).map((r) => r.outputs?.[output]).filter(Number.isFinite);
  const value = vals.length ? Math.max(...vals) : 0;
  change('op.edit', (p) => { p.study.constraints = [...(p.study.constraints ?? []), { id: newId('c'), output, op: 'le', value }]; }, { keepResults: true });
}

/** Solves the model at a candidate design and adds it to the points (marked as verified). */
async function verifyCandidate(i) {
  const p = state.project;
  const sys = activeSystem();
  const cand = p.study.fit?.pareto?.candidates?.[i] ?? (i === 0 && p.study.fit?.optimum ? p.study.fit.optimum : null);
  if (!sys || !cand) return;
  const variant = unpackProject(packProject(p));
  p.parameters.forEach((q, j) => pathSet(variant, q.path, cand.inputs[j]));
  const vsys = variant.systems.find((s) => s.id === sys.id);
  try {
    await withProgress('progress.studyTitle', t('study.verifying', { n: i + 1 }), async (op, report) => {
      const r = await runJob(buildJob(variant, vsys), { onProgress: (f) => report({ fraction: f, text: t('study.verifying', { n: i + 1 }) }) });
      p.study.rows = [...(p.study.rows ?? []), { inputs: cand.inputs, outputs: outputsOf(vsys, r), verified: i + 1 }];
    });
    state.dirty = true;
    notify('success', t('notice.candidateVerified', { n: i + 1 }));
    await fitStudy({ quiet: true });
  } catch (error) { showError('error.study', error); }
  renderAll();
}

/** Puts a candidate's parameter values into the model (one undo step). */
function applyCandidate(i) {
  const p = state.project;
  const cand = p.study.fit?.pareto?.candidates?.[i] ?? (i === 0 ? p.study.fit?.optimum : null);
  if (!cand) return;
  const geometry = p.parameters.some((q) => q.model);
  change('op.applyCandidate', (pr) => { pr.parameters.forEach((q, j) => pathSet(pr, q.path, cand.inputs[j])); }, { geometry });
  notify('success', t('notice.candidateApplied', { n: i + 1 }));
}

function studyChart() {
  const p = state.project;
  const fit = p?.study?.fit;
  const goals = studyGoals(p?.study ?? {}, activeSystem());
  // Several goals: the first two against each other — the solved points, those on the front, the front on
  // the surfaces and the candidates.
  if (fit?.pareto?.front && goals.length >= 2) {
    const [a, b] = goals;
    const pt = (o) => [o[a.output], o[b.output]];
    const rows = p.study.rows ?? [];
    const onFront = new Set((fit.pareto.rows ?? []).map((k) => fit.rowIds?.[k] ?? k));
    return scatterChart({
      title: t('study.pareto'), xLabel: t(`out.${a.output}`), yLabel: t(`out.${b.output}`), x: OUTPUT_KINDS[a.output] ?? 'ratio', y: OUTPUT_KINDS[b.output] ?? 'ratio',
      groups: [
        { name: t('study.points'), color: '#9aa4b1', points: rows.filter((r, k) => r.outputs && !onFront.has(k)).map((r) => pt(r.outputs)) },
        { name: t('study.onFront'), color: '#3e63dd', size: 4, points: rows.filter((r, k) => r.outputs && onFront.has(k)).map((r) => pt(r.outputs)) },
        { name: t('study.frontSurface'), color: '#30a46c', size: 2, line: true, points: fit.pareto.front.map((f) => pt(f.outputs)) },
        { name: t('study.candidates'), color: '#e5484d', size: 5, hollow: true, points: fit.pareto.candidates.map((f, i) => [...pt(f.outputs), `#${i + 1}`]) },
      ],
    }, { units: units() });
  }
  const c = fit?.chart;
  if (!c || p.parameters.length < 2) return '';
  return heatMap(c.values, c.size, { xLabel: p.parameters[0].label, yLabel: p.parameters[1].label, xr: c.x, yr: c.y });
}

// ───────────────────────── commands

const sysOpen = () => Boolean(state.project) && !state.showStart;
const hasSystem = () => Boolean(activeSystem());
/** The selected body (null: none selected). */
const selectedBody = () => (state.sel.kind === 'body' ? state.project?.bodies.find((b) => b.id === state.sel.id) ?? null : null);
/** The selected body, condition or contact (what can be suppressed), else null. */
const suppressible = () => {
  const { kind, id } = state.sel;
  const sys = activeSystem();
  if (kind === 'body') return selectedBody();
  if (kind === 'bc') return sys?.bcs.find((b) => b.id === id) ?? null;
  if (kind === 'contact') return sys?.contacts.find((c) => c.id === id) ?? null;
  return null;
};
const solvedNow = () => Boolean(activeSystem()?.result);
const tabCmd = (tab, glyph) => ({ icon: glyph, label: `tab.${tab}`, enabled: sysOpen, checked: () => sysOpen() && state.tab === tab, run: () => setTab(tab) });
const tplCmd = (id) => ({ icon: TEMPLATES[id].icon, label: `tpl.${id}`, enabled: sysOpen, run: () => (id === 'stl' ? importStl() : addTemplateBody(id)) });
const bcCmd = (id) => ({ icon: BCS[id].icon, label: `bc.${id}`, enabled: () => Boolean(activeSystem() && SYSTEMS[activeSystem().type].bcs.includes(id)), run: () => addCondition(id) });
const sysCmd = (id) => ({ icon: SYSTEMS[id].icon, label: `sys.${id}`, enabled: sysOpen, run: () => addSystemOf(id) });
const viewCmd = (name, glyph) => ({ icon: glyph, label: `view.${name}`, enabled: () => sysOpen() && state.tab === 'model', run: () => model.view?.setView(name) });
const styleCmd = (style, glyph) => ({ icon: glyph, label: `style.${style}`, enabled: () => sysOpen() && state.tab === 'model', checked: () => (state.settings.displayStyle ?? 'shadedEdges') === style, run: () => { updateSettings({ displayStyle: style }); model.view?.setStyle(style); } });

const commands = {
  newProject: { icon: 'fileNew', label: 'action.new', key: 'Ctrl+N', run: newProject },
  open: { icon: 'folderOpen', label: 'action.open', key: 'Ctrl+O', run: openWithDialog },
  save: { icon: 'save', label: 'action.save', key: 'Ctrl+S', enabled: sysOpen, run: () => saveProject() },
  saveAs: { icon: 'saveAs', label: 'action.saveAs', key: 'Ctrl+Shift+S', enabled: sysOpen, run: () => saveProject({ saveAs: true }) },
  openExample: { icon: 'samples', label: 'action.openExample', run: (c) => examplesMenu(c?.anchor) },
  importStl: { icon: 'stlFile', label: 'cmd.importStl', run: importStl },
  importCad: { icon: 'stepFile', label: 'cmd.importCad', run: importCad },
  exportReport: { icon: 'exportFile', label: 'cmd.exportReport', enabled: sysOpen, run: exportReport },
  exportCsv: { icon: 'csvFile', label: 'cmd.exportCsv', enabled: solvedNow, run: exportCsv },
  exportImage: { icon: 'exportImage', label: 'cmd.exportImage', enabled: () => sysOpen() && state.tab === 'model', run: exportImage },
  exportStl: { icon: 'stlFile', label: 'cmd.exportStl', enabled: () => Boolean(activeSystem()?.result?.topology), run: exportStl },
  print: { icon: 'print', label: 'cmd.report', key: 'Ctrl+P', enabled: sysOpen, run: printReport },
  closeProject: { icon: 'closeTab', label: 'action.closeProject', enabled: sysOpen, run: closeProject },
  exit: { icon: 'exit', label: 'action.exit', run: () => (desktop ? appWindow.close() : undefined), enabled: () => desktop },
  startPage: { icon: 'home', label: 'menu.home', run: () => showStartPage(true) },
  undo: { icon: 'undo', label: 'action.undo', key: 'Ctrl+Z', enabled: () => state.history.canUndo, run: undo },
  redo: { icon: 'redo', label: 'action.redo', key: 'Ctrl+Y', enabled: () => state.history.canRedo, run: redo },
  deleteSelection: { icon: 'trash', label: 'cmd.delete', key: 'Delete', enabled: () => ['body', 'bc', 'contact', 'system', 'probe', 'light', 'sizing', 'path', 'expression'].includes(state.sel.kind) || (state.sel.kind === 'result' && String(state.sel.id).includes(':expr:')), run: deleteSelection },
  addLight: { icon: 'sun', label: 'cmd.addLight', enabled: () => Boolean(state.project), run: () => addLightNear() },
  addProbe: { icon: 'probe', label: 'cmd.addProbe', enabled: () => hasSystem() && state.tab === 'model', checked: () => state.pickProbe, run: startProbePick },
  addPath: { icon: 'resultPath', label: 'cmd.addPath', enabled: () => hasSystem() && state.tab === 'model', checked: () => Boolean(state.pickPath), run: startPathPick },
  showPaths: { icon: 'resultPath', label: 'cmd.showPaths', enabled: () => state.tab === 'model', checked: () => state.settings.showPaths !== false, run: () => { updateSettings({ showPaths: state.settings.showPaths === false }, { quiet: true }); model.overlays(); renderAll(); } },
  addExpression: { icon: 'formula', label: 'cmd.addExpression', enabled: hasSystem, run: () => addExpressionOf() },
  exportPathCsv: { icon: 'csvFile', label: 'cmd.exportPathCsv', enabled: () => state.sel.kind === 'path' && Boolean(selectedPathChart()), run: () => exportPathCsv() },
  sectionPlane: { icon: 'sectionPlane', label: 'cmd.sectionPlane', enabled: () => state.tab === 'model', checked: () => Boolean(state.section.enabled), run: () => setSection({ enabled: !state.section.enabled }) },
  showArrows: { icon: 'arrowField', label: 'cmd.showArrows', checked: () => state.settings.showArrows !== false, run: () => { updateSettings({ showArrows: state.settings.showArrows === false }, { quiet: true }); model.overlays(); renderSome(['toolbar', 'details']); } },
  showProbes: { icon: 'probe', label: 'cmd.showProbes', checked: () => state.settings.showProbes !== false, run: () => { updateSettings({ showProbes: state.settings.showProbes === false }, { quiet: true }); model.overlays(); renderSome(['toolbar']); } },
  'bool:subtract': { icon: 'solidSubtract', label: 'cmd.boolSubtract', enabled: () => state.sel.kind === 'body' && (state.project?.bodies.length ?? 0) > 1, run: (c) => booleanMenu('subtract', c?.anchor) },
  'bool:union': { icon: 'solidUnion', label: 'cmd.boolUnion', enabled: () => state.sel.kind === 'body' && (state.project?.bodies.length ?? 0) > 1, run: (c) => booleanMenu('union', c?.anchor) },
  'bool:intersect': { icon: 'solidIntersect', label: 'cmd.boolIntersect', enabled: () => state.sel.kind === 'body' && (state.project?.bodies.length ?? 0) > 1, run: (c) => booleanMenu('intersect', c?.anchor) },
  duplicateBody: { icon: 'copy', label: 'cmd.duplicateBody', key: 'Ctrl+D', enabled: () => state.sel.kind === 'body', run: duplicateBody },
  tabProject: tabCmd('project', 'simSystems'),
  tabModel: tabCmd('model', 'geometry'),
  tabData: tabCmd('data', 'material'),
  tabStudy: tabCmd('study', 'simDoe'),
  addBox: tplCmd('box'), addCylinder: tplCmd('cylinder'), addTube: tplCmd('tube'), addSphere: tplCmd('sphere'),
  generateMesh: { icon: 'mesh', label: 'cmd.generateMesh', enabled: hasSystem, run: () => meshActive() },
  addFaceSizing: { icon: 'meshFaceSizing', label: 'cmd.addFaceSizing', enabled: hasSystem, run: () => addSizingOf('faces') },
  addEdgeSizing: { icon: 'meshEdgeSizing', label: 'cmd.addEdgeSizing', enabled: hasSystem, run: () => addSizingOf('edges') },
  solve: { icon: 'solve', label: 'cmd.solve', key: 'F5', enabled: () => hasSystem() && !state.solving, run: () => solve().catch(() => {}) },
  solveAll: { icon: 'solveAll', label: 'cmd.solveAll', enabled: () => hasSystem() && !state.solving, run: solveAll },
  stopSolve: { icon: 'stop', label: 'cmd.stopSolve', enabled: () => Boolean(state.solving), run: stopSolve },
  addContact: { icon: 'simContact', label: 'cmd.addContact', enabled: () => Boolean(activeSystem() && SYSTEMS[activeSystem().type].contacts), run: addContact },
  autoContacts: { icon: 'magic', label: 'cmd.autoContacts', enabled: () => Boolean(activeSystem() && SYSTEMS[activeSystem().type].contacts), run: autoContacts },
  // The selected body: hidden, shown alone, all shown again (as on its right-click menu).
  hideBody: { icon: 'eyeOff', label: 'action.hideBody', enabled: () => state.sel.kind === 'body', checked: () => Boolean(selectedBody()?.hidden), run: () => { const b = selectedBody(); if (b) { b.hidden = !b.hidden; model.paintSetup(); model.rescale(); renderLeft(); renderToolbarState(); } } },
  isolateBody: { icon: 'target', label: 'ctx.isolateBody', enabled: () => state.sel.kind === 'body', run: () => { const b = selectedBody(); if (!b) return; for (const x of state.project.bodies) x.hidden = x.id !== b.id; model.paintSetup(); model.rescale(); renderLeft(); renderToolbarState(); } },
  showAllBodies: { icon: 'eye', label: 'ctx.showAllBodies', enabled: () => Boolean(state.project?.bodies.some((b) => b.hidden)), run: () => { for (const b of state.project.bodies) b.hidden = false; model.paintSetup(); model.rescale(); renderLeft(); renderToolbarState(); } },
  // The selected body, condition or contact switched off (kept, but left out of the analysis) and on again.
  suppressSel: { icon: 'suppress', label: 'ctx.suppress', enabled: () => Boolean(suppressible()), checked: () => Boolean(suppressible()?.suppressed), run: () => { const kind = state.sel.kind; const id = state.sel.id; const sysId = activeSystem()?.id; change('op.edit', (p) => { const list = kind === 'body' ? p.bodies : kind === 'bc' ? p.systems.find((s) => s.id === sysId)?.bcs : p.systems.find((s) => s.id === sysId)?.contacts; const x = list?.find((y) => y.id === id); if (x) x.suppressed = !x.suppressed; }, { geometry: kind === 'body' }); } },
  // The active system's analysis settings and mesh settings in the properties panel.
  analysisSettings: { icon: 'analysisSettings', label: 'cmd.analysisSettings', enabled: hasSystem, checked: () => state.sel.kind === 'settings', run: () => select({ kind: 'settings', id: activeSystem().id }) },
  meshSettings: { icon: 'gear', label: 'cmd.meshSettings', enabled: hasSystem, checked: () => state.sel.kind === 'mesh', run: () => select({ kind: 'mesh', id: activeSystem().id }) },
  ...Object.fromEntries([1, 2].map((k) => [`meshOrder:${k}`, { icon: k === 1 ? 'meshLinear' : 'meshQuadratic', label: k === 1 ? 'mesh.linear' : 'mesh.quadratic',
    enabled: () => { const s = activeSystem(); return Boolean(s) && !(k === 2 && SYSTEMS[s.type].linearOnly) && s.mesh.method !== 'hex'; },
    checked: () => activeSystem()?.mesh.order === k,
    run: () => { const id = activeSystem().id; change('op.edit', (p) => { const s = p.systems.find((x) => x.id === id); if (s) s.mesh.order = k; }); } }])),
  clearFaces: { icon: 'eraser', label: 'cmd.clearFaces', enabled: () => state.sel.kind === 'bc' || state.sel.kind === 'sizing', run: () => {
    const sys = activeSystem();
    if (state.sel.kind === 'sizing') { const z = sys?.mesh?.sizings?.find((x) => x.id === state.sel.id); if (z) change('op.pickFace', () => { z.faces = []; z.edges = []; }); return; }
    const bc = sys?.bcs.find((b) => b.id === state.sel.id); if (bc) change('op.pickFace', () => { bc.faces = []; });
  } },
  animate: { icon: 'play', label: 'cmd.animate', enabled: () => model.shown?.kind === 'result', checked: () => state.animate, run: () => (state.animate ? model.stopAnimation() : model.startAnimation()) },
  zoomFit: { icon: 'zoomFit', label: 'view.fit', key: 'F', enabled: () => state.tab === 'model', run: () => model.view?.setView('iso') },
  perspective: { icon: 'perspective', label: 'view.perspective', enabled: () => state.tab === 'model', checked: () => Boolean(state.settings.perspectiveView), run: () => { updateSettings({ perspectiveView: !state.settings.perspectiveView }); model.view?.setPerspective(state.settings.perspectiveView); } },
  showGrid: { icon: 'grid', label: 'cmd.showGrid', key: 'F7', checked: () => state.settings.showGrid !== false, run: () => updateSettings({ showGrid: state.settings.showGrid === false }) },
  showRulers: { icon: 'ruler', label: 'cmd.showRulers', key: 'Ctrl+R', checked: () => state.settings.showRulers !== false, run: () => updateSettings({ showRulers: state.settings.showRulers === false }) },
  showMaxMin: { icon: 'maxMin', label: 'cmd.showMaxMin', checked: () => Boolean(state.settings.showMaxMin), run: () => { updateSettings({ showMaxMin: !state.settings.showMaxMin }); model.rescale(); } },
  showUndeformed: { icon: 'deform', label: 'cmd.showUndeformed', checked: () => Boolean(state.settings.showUndeformed), run: () => { updateSettings({ showUndeformed: !state.settings.showUndeformed }); model.rescale(); } },
  leftPanel: { icon: 'panelLeft', label: 'cmd.leftPanel', checked: () => state.settings.showLeftPanel, run: () => updateSettings({ showLeftPanel: !state.settings.showLeftPanel }) },
  rightPanel: { icon: 'panelRight', label: 'cmd.rightPanel', checked: () => state.settings.showRightPanel, run: () => updateSettings({ showRightPanel: !state.settings.showRightPanel }) },
  bottomPanel: { icon: 'panelBottom', label: 'cmd.bottomPanel', checked: () => state.settings.showBottomPanel, run: () => updateSettings({ showBottomPanel: !state.settings.showBottomPanel }) },
  statusBar: { icon: 'statusBar', label: 'cmd.statusBar', checked: () => state.settings.showStatusBar, run: () => updateSettings({ showStatusBar: !state.settings.showStatusBar }) },
  units: { icon: 'units', label: 'settings.unitSystem', run: (c) => unitsMenu(c?.anchor) },
  ...Object.fromEntries(UNIT_SYSTEMS.map((k) => [`units:${k}`, { icon: 'units', label: `units.${k}`, checked: () => units() === k, run: () => updateSettings({ unitSystem: k }) }])),
  theme: { icon: 'palette', label: 'action.theme', run: () => updateSettings({ theme: resolveTheme(state.settings.theme, prefersDark()).dark ? 'light' : 'dark' }) },
  themeMenu: { icon: 'chevronDown', label: 'action.themeChoose', run: (c) => openThemePicker(c?.anchor) },
  language: { icon: 'language', label: 'action.language', run: () => updateSettings({ language: lang() === 'ko' ? 'en' : 'ko' }) },
  settings: { icon: 'gear', label: 'action.settings', key: 'Ctrl+,', run: () => popups.open('settings', { tab: 'general' }) },
  about: { icon: 'info', label: 'action.about', run: () => popups.open('about', { solver: state.solver }) },
  userGuide: { icon: 'userGuide', label: 'action.userGuide', key: 'F1', run: () => openDocWindow('guide') },
  tutorialDoc: { icon: 'tutorialDoc', label: 'action.tutorialDoc', run: () => openDocWindow('tutorial') },
  shortcuts: { icon: 'keyboard', label: 'action.shortcuts', run: () => showShortcuts() },
  newMenu: { icon: 'chevronDown', label: 'cmd.newMenu', run: (c) => newMenu(c?.anchor) },
  viewsMenu: { icon: 'chevronDown', label: 'cmd.viewsMenu', run: (c) => showMenu(menuItems(['view:iso', 'view:front', 'view:back', 'view:top', 'view:bottom', 'view:right', 'view:left']), c?.anchor) },
  'view:iso': viewCmd('iso', 'viewIso'), 'view:front': viewCmd('front', 'viewFront'), 'view:back': viewCmd('back', 'viewBack'), 'view:top': viewCmd('top', 'viewTop'),
  'view:bottom': viewCmd('bottom', 'viewBottom'), 'view:right': viewCmd('right', 'viewRight'), 'view:left': viewCmd('left', 'viewLeft'),
  'style:shadedEdges': styleCmd('shadedEdges', 'styleShaded'), 'style:shaded': styleCmd('shaded', 'styleWhite'), 'style:mesh': styleCmd('mesh', 'mesh'),
  'style:wireframe': styleCmd('wireframe', 'styleWireframe'), 'style:translucent': styleCmd('translucent', 'styleTranslucent'),
  runStudy: { icon: 'play', label: 'cmd.runStudy', enabled: () => Boolean(state.project?.parameters.length && hasSystem()), run: runStudy },
  fitStudy: { icon: 'chartLine', label: 'cmd.fitStudy', enabled: () => Boolean(state.project?.study.rows?.length), run: () => fitStudy() },
  clearStudy: { icon: 'trash', label: 'cmd.clearStudy', enabled: () => Boolean(state.project?.study.rows?.length), run: () => change('op.clearStudy', (p) => { p.study.rows = []; p.study.fit = null; }, { keepResults: true }) },
};
for (const id of Object.keys(TEMPLATES)) commands[`tpl:${id}`] = tplCmd(id);
for (const id of Object.keys(BCS)) commands[`bc:${id}`] = bcCmd(id);
for (const id of SYSTEM_IDS) commands[`sys:${id}`] = sysCmd(id);
ctx.commands = commands;

async function meshActive() {
  const sys = activeSystem();
  if (!sys) return;
  try {
    const r = await withProgress('progress.meshTitle', sys.name, (op, report) => runJob({ ...buildJob(state.project, sys), analysis: 'mesh' }, { onProgress: (f, key) => report({ fraction: f, text: t(key, null, key) }) }));
    // Show it like a result (a mesh only): the outline's Mesh row gets its counts.
    sys.result = sys.result ?? null;
    state.lastMesh = { sysId: sys.id, info: r.mesh };
    state.setupMesh = { key: model.setupKey(), info: r.mesh };
    model.showSetup();
    model.view?.setStyle('mesh');
    notify('success', t('notice.meshed', { nodes: r.mesh.nodes.toLocaleString(), elements: r.mesh.elements.toLocaleString(), q: fmt(r.mesh.quality.min, 3) }));
    state.sel = { kind: 'mesh', id: sys.id };
    renderAll();
  } catch (error) { showError('error.mesh', error); }
}

function commandEnabled(id) { const c = commands[id]; return Boolean(c) && (c.enabled ? Boolean(c.enabled()) : true); }
function commandTip(id) { const c = commands[id]; if (!c) return id; return `${t(c.label)}${c.key ? ` (${keyLabel(c.key)})` : ''}`; }
async function run(id, context) {
  const c = commands[id];
  if (!c || !commandEnabled(id)) return undefined;
  try { return await c.run(context); } catch (error) { return showError('error.command', error); }
}

// ───────────────────────── menus

const SUBMENUS = {
  newGeometry: () => TEMPLATE_GROUPS.flatMap((g, i) => [...(i ? ['-'] : []), ...Object.keys(TEMPLATES).filter((k) => TEMPLATES[k].group === g).map((k) => `tpl:${k}`)]),
  newSystem: () => GROUPS.flatMap((g, i) => [...(i ? ['-'] : []), ...SYSTEM_IDS.filter((s) => SYSTEMS[s].group === g).map((s) => `sys:${s}`)]),
  conditions: () => { const sys = activeSystem(); const allowed = sys ? SYSTEMS[sys.type].bcs : []; return BC_CATS.flatMap((c) => { const ids = allowed.filter((b) => BCS[b].cat === c).map((b) => `bc:${b}`); return ids.length ? [`#bccat.${c}`, ...ids] : []; }); },
  views: () => ['view:iso', 'view:front', 'view:back', 'view:top', 'view:bottom', 'view:right', 'view:left'],
  styles: () => ['style:shadedEdges', 'style:shaded', 'style:mesh', 'style:wireframe', 'style:translucent'],
  exportTo: () => ['exportReport', 'exportCsv', 'exportImage', 'exportStl'],
  unitSystems: () => UNIT_SYSTEMS.map((k) => `units:${k}`),
};
const SUB_ICONS = { unitSystems: 'units', newGeometry: 'geometry', newSystem: 'simSystems', conditions: 'bcForce', views: 'viewIso', styles: 'styleShaded', exportTo: 'exportFile' };
const sub = (key) => ({ sub: key });
const MENUS = {
  file: ['newProject', 'open', 'openExample', '-', 'save', 'saveAs', '-', 'importCad', 'importStl', sub('exportTo'), '-', 'print', '-', 'closeProject', 'exit'],
  edit: ['undo', 'redo', '-', 'deleteSelection', 'duplicateBody'],
  view: ['tabProject', 'tabModel', 'tabData', 'tabStudy', '-', sub('views'), 'zoomFit', 'perspective', sub('styles'), 'showGrid', 'showRulers', '-', 'leftPanel', 'bottomPanel', 'rightPanel', 'statusBar', '-', 'theme', 'language', sub('unitSystems')],
  insert: [sub('newGeometry'), sub('newSystem'), sub('conditions'), 'addContact', 'autoContacts', 'addProbe', 'addLight', '-', 'bool:subtract', 'bool:union', 'bool:intersect'],
  solve: ['generateMesh', 'solve', 'solveAll', 'stopSolve', '-', 'animate', 'showMaxMin', 'showUndeformed', '-', 'sectionPlane', 'showArrows', 'addProbe', 'showProbes'],
  tools: ['tabStudy', 'runStudy', 'fitStudy', '-', 'settings'],
  help: ['userGuide', 'tutorialDoc', 'shortcuts', '-', 'about'],
};
const MENU_ICONS = { file: 'file', edit: 'edit', view: 'eye', insert: 'plus', solve: 'solve', tools: 'tools', help: 'question' };

function menuItems(ids, depth = 0) {
  return ids.map((id) => {
    if (id === '-') return { separator: true };
    // '#key': a heading over the items that follow (its text).
    if (typeof id === 'string' && id.startsWith('#')) return { heading: t(id.slice(1)) };
    if (typeof id === 'object' && id.sub) return { id: `sub:${id.sub}`, label: t(`submenu.${id.sub}`), icon: SUB_ICONS[id.sub] ?? 'dot', children: depth < 2 ? menuItems(SUBMENUS[id.sub](), depth + 1) : [] };
    const c = commands[id];
    if (!c) return null;
    return { id, label: t(c.label), icon: c.icon, key: c.key ? keyLabel(c.key) : '', disabled: !commandEnabled(id), checked: c.checked ? Boolean(c.checked()) : undefined };
  }).filter(Boolean);
}

async function showMenu(items, anchor, name = 'context', options = {}) {
  const result = await popups.open('menu', { items, name, ...options }, { anchor });
  const id = result?.id;
  if (!id) return;
  if (options.handlers?.[id]) return options.handlers[id]();
  if (commands[id]) return run(id);
  return undefined;
}

function toScreen(x, y) { if (popups.useFrames) return { x: window.screenX + x, y: window.screenY + y }; return { x: window.screenX + x, y: window.screenY + y + (window.outerHeight - window.innerHeight > 0 && !desktop ? window.outerHeight - window.innerHeight : 0) }; }
function anchorBelow(el) { const r = el.getBoundingClientRect(); const p = toScreen(r.left, r.bottom + 2); return { ...p, flipY: toScreen(r.left, r.top - 2).y }; }
function anchorAt(ev) { const p = toScreen(ev.clientX, ev.clientY); return { x: p.x + 1, y: p.y + 1, flipY: p.y }; }

function openMenubarMenu(name) { const el = root.querySelector(`[data-menu="${name}"]`); if (el) showMenu(menuItems(MENUS[name]), anchorBelow(el), name); }

function examplesMenu(anchor) {
  const at = anchor ?? anchorBelow(root.querySelector('[data-menu="file"]'));
  const handlers = {};
  const items = SAMPLE_GROUPS.map((g) => ({ id: `group:${g.id}`, label: g[lang()], icon: g.icon, children: SAMPLES.filter((s) => s.group === g.id).map((s) => { handlers[`sample:${s.id}`] = () => openSample(s.id); return { id: `sample:${s.id}`, label: s[lang()][0], icon: s.icon }; }) }));
  return showMenu(items, at, 'context', { handlers, header: { icon: 'samples', title: t('action.openExample') } });
}

/** The unit systems as a drop-down (toolbar, status bar). */
function unitsMenu(anchor) {
  const at = anchor ?? (() => { const el = root.querySelector('#toolbar [data-command="units"]'); return el ? anchorBelow(el) : undefined; })();
  return showMenu(menuItems(UNIT_SYSTEMS.map((k) => `units:${k}`)), at, 'units');
}

function newMenu(anchor) {
  const handlers = { 'custom:project': () => newProject() };
  const items = [{ id: 'custom:project', label: t('action.new'), icon: 'fileNew' }, { separator: true }, ...menuItems([sub('newSystem'), sub('newGeometry')])];
  return showMenu(items, anchor, 'context', { handlers });
}

function systemMenu(sysId, anchor) {
  const sys = systemById(sysId);
  if (!sys) return;
  const handlers = {
    'custom:solve': () => solve(sys).catch(() => {}),
    'custom:open': () => { activate(sys.id); setTab('model'); },
    'custom:rename': async () => { const r = await popups.open('prompt', { title: t('cmd.rename'), value: sys.name, icon: 'rename' }); if (r?.value) change('op.rename', () => { sys.name = r.value; }, { keepResults: true }); },
    'custom:duplicate': () => change('op.duplicate', (p) => { const c = structuredClone({ ...sys, result: undefined }); c.id = newId('s'); c.name = `${sys.name} (2)`; c.status = 'setup'; p.systems.push(c); }, { keepResults: true }),
    'custom:delete': () => { state.sel = { kind: 'system', id: sys.id }; deleteSelection(); },
  };
  const follow = (FOLLOW_UPS[sys.type] ?? []).map((f) => { handlers[`custom:follow:${f}`] = () => addSystemOf(f, sys.id); return { id: `custom:follow:${f}`, label: t('cmd.followUp', { name: t(`sys.${f}`) }), icon: SYSTEMS[f].icon }; });
  const items = [{ id: 'custom:open', label: t('cmd.editSystem'), icon: 'geometry' }, { id: 'custom:solve', label: t('cmd.solve'), icon: 'solve' }, { separator: true }, ...follow, ...(follow.length ? [{ separator: true }] : []), { id: 'custom:rename', label: t('cmd.rename'), icon: 'rename' }, { id: 'custom:duplicate', label: t('cmd.duplicateSystem'), icon: 'copy' }, { id: 'custom:delete', label: t('cmd.delete'), icon: 'trash' }];
  return showMenu(items, anchor, 'context', { handlers, header: { icon: SYSTEMS[sys.type].icon, title: sys.name || t(`sys.${sys.type}`) } });
}

async function openThemePicker(anchor) {
  const el = root.querySelector('[data-command="themeMenu"]');
  const r = await popups.open('theme', { current: state.settings.theme }, { anchor: anchor ?? (el ? anchorBelow(el) : null) });
  if (r?.theme) updateSettings({ theme: r.theme });
}

async function openDocWindow(kind) {
  const name = t(DOC_KINDS[kind]?.title ?? `doc.${kind}`, null, kind);
  try {
    if (desktop) await native.invoke('open_doc_window', { kind, title: docWindowTitle(name), width: 1060, height: 820, dark: resolveTheme(state.settings.theme, prefersDark()).dark });
    else globalThis.open(`./index.html?viewer=${kind}`, docLabel(kind));
  } catch (error) { showError('error.unexpected', error); }
}

function showShortcuts() {
  const list = Object.entries(commands).filter(([, c]) => c.key).map(([id, c]) => `${keyLabel(c.key)} — ${t(c.label)}`);
  popups.open('confirm', { title: t('action.shortcuts'), icon: 'keyboard', message: list.join('\n'), buttons: [{ id: 'ok', label: t('confirm.ok'), primary: true }] });
}

// ───────────────────────── shell

function renderShell() {
  root.innerHTML = `
    <nav id="menubar" role="menubar"></nav>
    <div id="toolbar" role="toolbar"></div>
    <main id="workspace">
      <aside id="left-panel" class="side-panel"></aside>
      <div class="splitter vertical panel-split" data-split="left" role="separator"></div>
      <section id="center">
        <div id="ws-tabs" class="ws-tabs"></div>
        <div id="palette-host" class="command-manager"></div>
        <div id="center-body">
          <div id="view-backdrop" class="view-backdrop" hidden aria-hidden="true"><div class="backdrop-image" hidden></div><canvas class="backdrop-anim" hidden></canvas></div>
          <div id="view-host" class="view-host sim-view" hidden></div>
          <div id="tab-host" class="tab-host"></div>
          <div id="start-page" hidden></div>
        </div>
        <div class="splitter horizontal bottom-split" data-split="bottom" role="separator"></div>
        <section id="bottom-panel"></section>
      </section>
      <div class="splitter vertical panel-split" data-split="right" role="separator"></div>
      <aside id="right-panel" class="side-panel"></aside>
    </main>
    <footer id="statusbar" role="status"></footer>
    ${desktop ? `<div class="resize-grip" data-resize-grip title="${escapeHtml(t('tip.resize'))}">${icon('grip')}</div>` : `<div class="resize-grip static" aria-hidden="true">${icon('grip')}</div>`}`;
}

function renderMenubar() {
  const bar = root.querySelector('#menubar');
  const onStart = state.showStart || !state.project;
  const brand = `<div class="app-brand" data-window-drag title="MySolidAnalyzer v${VERSION}"><img class="app-brand-icon" src="${APP_ICON}" alt="" data-window-drag /><span class="app-brand-name" data-window-drag>MySolidAnalyzer</span><span class="app-brand-version" data-window-drag>v${VERSION}</span></div>`;
  const home = `<button class="menubar-item menubar-home ${onStart ? 'current' : ''}" data-home title="${escapeHtml(t('tip.home'))}">${icon('home')}<span>${escapeHtml(t('menu.home'))}</span></button><span class="menubar-sep"></span>`;
  const btn = (id, glyph, key) => `<button class="window-button ${id === 'close' ? 'close' : ''}" data-window="${id}" title="${escapeHtml(t(key))}" aria-label="${escapeHtml(t(key))}">${icon(glyph)}</button>`;
  const controls = desktop ? `<div class="window-controls">${btn('minimize', 'winMinimize', 'window.minimize')}${state.maximized ? btn('maximize', 'winRestore', 'window.restore') : btn('maximize', 'winMaximize', 'window.maximize')}${btn('close', 'winClose', 'window.close')}</div>` : '';
  const name = state.project && !onStart ? `<span class="menubar-project ${state.dirty ? 'dirty' : ''}" data-window-drag title="${escapeHtml(state.path ?? projectName())}"><span class="app-brand-project-name" data-window-drag>${escapeHtml(projectName())}</span><span class="app-brand-dirty" data-window-drag>●</span></span>` : '<span class="menubar-project empty"></span>';
  // Left · bottom · right panel switches, just left of the window buttons (always shown).
  const panelBtn = (id, cmd, on, glyph) => `<button class="window-button panel-toggle ${on ? 'on' : ''}" data-command="${cmd}" title="${escapeHtml(t(`panel.${on ? 'collapse' : 'expand'}${id}`))}" aria-pressed="${on}">${icon(glyph)}</button>`;
  const panels = onStart ? '' : `<div class="panel-toggles">${panelBtn('Left', 'leftPanel', state.settings.showLeftPanel, 'panelLeft')}${panelBtn('Bottom', 'bottomPanel', state.settings.showBottomPanel, 'panelBottom')}${panelBtn('Right', 'rightPanel', state.settings.showRightPanel, 'panelRight')}</div>`;
  bar.innerHTML = brand + home + Object.keys(MENUS).map((m) => `<button class="menubar-item" data-menu="${m}" title="${escapeHtml(t(`menu.${m}`))}">${icon(MENU_ICONS[m])}<span>${escapeHtml(t(`menu.${m}`))}</span></button>`).join('') + name + `<div class="menubar-drag" data-window-drag></div>${panels}${controls}`;
  if (desktop) appWindow.setTitle(state.project && !onStart ? `${projectName()}${state.dirty ? ' *' : ''} — MySolidAnalyzer` : `MySolidAnalyzer v${VERSION}`).catch(() => {});
}

const TOOLBAR = [
  ['newSplit', 'open', 'save', 'print', 'exportReport'],
  ['undo', 'redo'],
  ['generateMesh', 'solve', 'stopSolve'],
  ['viewsSplit', 'zoomFit', 'perspective', 'style:shadedEdges', 'style:mesh', 'style:translucent'],
  ['showGrid', 'showRulers'],
  ['animate', 'showMaxMin', 'units'],
];
const TOOLBAR_RIGHT = ['themeSplit', 'language', 'settings', 'about'];
const LABELLED = new Set(['newProject', 'open', 'save', 'generateMesh', 'solve', 'animate', 'units', 'showGrid', 'showRulers']);

function renderToolbar() {
  const bar = root.querySelector('#toolbar');
  const plain = (id) => {
    const c = commands[id];
    const glyph = id === 'language' ? switchFlag(getLanguage()) : icon(c.icon);
    const label = id === 'units' ? SYSTEM_SHORT[units()] ?? units() : t(c.label);
    if (!LABELLED.has(id)) return `<button class="tool-button" data-command="${id}" title="${escapeHtml(commandTip(id))}" aria-label="${escapeHtml(t(c.label))}">${glyph}</button>`;
    return `<button class="tool-button labeled" data-command="${id}" title="${escapeHtml(commandTip(id))}" aria-label="${escapeHtml(t(c.label))}">${glyph}<span class="tool-label">${escapeHtml(label)}</span></button>`;
  };
  const split = (main, arrow) => `<span class="split-button">${plain(main)}<button class="tool-button split-arrow" data-command="${arrow}" title="${escapeHtml(commandTip(arrow))}" aria-haspopup="true">${icon('chevronDown')}</button></span>`;
  const button = (id) => (id === 'newSplit' ? split('newProject', 'newMenu') : id === 'themeSplit' ? split('theme', 'themeMenu') : id === 'viewsSplit' ? split('view:iso', 'viewsMenu') : plain(id));
  bar.innerHTML = `<div class="toolbar-inner"><div class="toolbar-left">${TOOLBAR.map((g, i) => `${i ? '<span class="tool-sep"></span>' : ''}<div class="tool-group">${g.map(button).join('')}</div>`).join('')}</div><span class="grow"></span><div class="toolbar-right tool-group">${TOOLBAR_RIGHT.map(button).join('')}</div></div>`;
  renderToolbarState();
  requestAnimationFrame(fitToolbar);
}

/** Labels go when the toolbar is too narrow (icons stay; language, theme and the window buttons always show). */
function fitToolbar() {
  const bar = root.querySelector('#toolbar');
  const inner = bar?.querySelector('.toolbar-inner');
  if (!inner) return;
  bar.classList.remove('compact');
  if (inner.scrollWidth > inner.clientWidth + 2) bar.classList.add('compact');
  const min = Math.ceil([...root.querySelectorAll('.app-brand, .menubar-item, .window-controls')].reduce((s, el) => s + el.offsetWidth + 2, 60));
  native.setMinimumSize(Math.max(1000, min), 640).catch(() => {});
}

function renderToolbarState() {
  root.classList.toggle('pick-probe', Boolean(state.pickProbe));
  for (const el of root.querySelectorAll('[data-command]')) {
    const id = el.dataset.command;
    if (!commands[id]) continue;
    el.disabled = !commandEnabled(id);
    const on = commands[id].checked?.();
    el.classList.toggle('active', Boolean(on));
  }
  const anim = root.querySelector('#toolbar [data-command="animate"]');
  if (anim) anim.querySelector('svg')?.replaceWith(document.createRange().createContextualFragment(icon(state.animate ? 'pause' : 'play')));
}

const WS_TABS = [['project', 'simSystems'], ['model', 'geometry'], ['data', 'material'], ['study', 'simDoe']];

function renderWsTabs() {
  const host = root.querySelector('#ws-tabs');
  if (!state.project || state.showStart) { host.innerHTML = ''; return; }
  host.innerHTML = tabStrip(WS_TABS.map(([id, glyph]) => `<button class="ws-tab ${state.tab === id ? 'active' : ''}" data-ws-tab="${id}" title="${escapeHtml(t(`tabTip.${id}`))}">${icon(glyph)}<span>${escapeHtml(t(`tab.${id}`))}</span></button>`).join(''), 'ws-strip') + `${activeSystem() ? `<span class="ws-active" title="${escapeHtml(t('status.activeSystem'))}">${icon(SYSTEMS[activeSystem().type].icon)}<span>${escapeHtml(activeSystem().name || t(`sys.${activeSystem().type}`))}</span></span>` : ''}`;
}

/** The ribbon above the 3D view (Model tab): tabs of command buttons. */
const RIBBON = {
  // (Groups that fill the five-to-a-row grid of the left panel: shapes and profiles, parts, beams and shells
  // with the fluid and electromagnetic bodies, import with the booleans, and the selected body's tools.)
  geometry: () => {
    const of = (...groups) => Object.keys(TEMPLATES).filter((k) => groups.includes(TEMPLATES[k].group)).map((k) => `tpl:${k}`);
    return [...of('primitive', 'profile'), '|', ...of('part'), '|', ...of('member', 'fluid', 'electromagnetic'), '|', 'importStl', 'importCad', 'bool:subtract', 'bool:union', 'bool:intersect', '|', 'duplicateBody', 'deleteSelection', 'hideBody', 'isolateBody', 'showAllBodies'];
  },
  // Conditions by category, then the setup actions; a separator only where a row of five ends, and the last
  // row filled with the next steps' actions (mesh, solve…) so every row is full.
  setup: () => {
    const sys = activeSystem();
    if (!sys) return [];
    const allowed = SYSTEMS[sys.type].bcs;
    const out = [];
    let n = 0;
    const push = (ids) => { if (!ids.length) return; if (n && n % 5 === 0) out.push('|'); out.push(...ids); n += ids.length; };
    for (const c of BC_CATS) push(allowed.filter((b) => BCS[b].cat === c).map((b) => `bc:${b}`));
    push([...(SYSTEMS[sys.type].contacts ? ['addContact', 'autoContacts'] : []), 'analysisSettings', 'clearFaces', 'suppressSel']);
    for (const extra of ['generateMesh', 'meshSettings', 'solve', 'sectionPlane']) { if (n % 5 === 0) break; out.push(extra); n += 1; }
    return out;
  },
  mesh: () => ['generateMesh', 'meshSettings', 'meshOrder:1', 'meshOrder:2', 'sectionPlane', '|', 'style:shadedEdges', 'style:shaded', 'style:mesh', 'style:wireframe', 'style:translucent'],
  solution: () => ['solve', 'solveAll', 'stopSolve', 'animate', 'showMaxMin', '|', 'showUndeformed', 'sectionPlane', 'showArrows', 'addProbe', 'showProbes', '|', 'exportCsv', 'exportImage', 'exportStl', 'print', 'exportReport'],
  display: () => ['view:iso', 'view:front', 'view:top', 'view:right', 'zoomFit', '|', 'perspective', 'showGrid', 'showRulers', 'addLight', 'units', '|', 'style:shadedEdges', 'style:shaded', 'style:mesh', 'style:wireframe', 'style:translucent'],
};

/** Icons of the ribbon tabs. */
const RIBBON_ICONS = { geometry: 'geometry', setup: 'bcFixed', mesh: 'mesh', solution: 'contour', display: 'eye' };

/** Whether the Model tab's tools sit in the left panel (above the outline); with the left panel
 * collapsed they go back above the 3D view, so they are always at hand. */
/** The least height of the left panel's tools (the tab row and a row of buttons). */
const TOOLS_MIN_HEIGHT = 90;

const toolsInLeft = () => state.tab === 'model' && state.settings.showLeftPanel;

/** The tool tabs and their buttons: `side` the left panel's compact form (small icons in a grid, the
 * tabs as an icon row with the open tab's name), else the ribbon above the view. */
function paletteHtml(side) {
  const tabs = Object.keys(RIBBON);
  if (!tabs.includes(state.cmTab)) state.cmTab = 'geometry';
  const ids = RIBBON[state.cmTab]();
  const button = (id) => `<button class="cm-button" data-command="${id}" title="${escapeHtml(commandTip(id))}">${icon(commands[id].icon)}<span>${escapeHtml(t(commands[id].label))}</span></button>`;
  const buttons = ids.map((id) => (id === '|' ? '<span class="cm-sep"></span>' : commands[id] ? button(id) : '')).join('');
  if (side) {
    const tabRow = tabs.map((id) => `<button class="lt-tab ${state.cmTab === id ? 'active' : ''}" data-cm-tab="${id}" title="${escapeHtml(t(`cm.${id}`))}" aria-label="${escapeHtml(t(`cm.${id}`))}">${icon(RIBBON_ICONS[id] ?? 'dot')}<span>${escapeHtml(t(`cm.${id}`))}</span></button>`).join('');
    return `<div class="lt-tabs" role="tablist">${tabRow}</div><div class="lt-buttons">${buttons || `<p class="lt-empty">${escapeHtml(t('tools.noneHere'))}</p>`}</div>`;
  }
  return `<div class="cm-tab-row">${tabStrip(tabs.map((id) => `<button class="cm-tab ${state.cmTab === id ? 'active' : ''}" data-cm-tab="${id}">${icon(RIBBON_ICONS[id] ?? 'dot')}<span>${escapeHtml(t(`cm.${id}`))}</span></button>`).join(''), 'cm-strip')}</div>
    <div class="cm-buttons">${buttons}</div>`;
}

function renderRibbon() {
  requestAnimationFrame(updateTabStrips);
  const host = root.querySelector('#palette-host');
  host.hidden = !state.project || state.showStart || state.tab !== 'model' || toolsInLeft();
  host.innerHTML = host.hidden ? '' : paletteHtml(false);
  // In the left panel (when it is already drawn; renderLeft draws it otherwise).
  const side = root.querySelector('#left-panel .lt-body');
  if (side && toolsInLeft() && state.project && !state.showStart) side.innerHTML = paletteHtml(true);
  renderToolbarState();
}

/** A panel's head: its icon and title, its own tools, and the collapse button. */
function panelHead(glyph, title, collapseCmd, collapseIcon, collapseTip, tools = '') {
  return `<div class="lp-head" data-panel-head>${icon(glyph)}<b>${escapeHtml(title)}</b><span class="grow"></span>${tools}<button class="icon-button" data-command="${collapseCmd}" title="${escapeHtml(t(collapseTip))}" aria-label="${escapeHtml(t(collapseTip))}">${icon(collapseIcon)}</button></div>`;
}

/** A collapsed side panel: the expand button, then its icon and title written downwards. */
function panelRail(cmd, openIcon, glyph, title, tip) {
  return `<div class="panel-rail"><button class="rail-button expand" data-command="${cmd}" title="${escapeHtml(t(tip))}" aria-label="${escapeHtml(t(tip))}">${icon(openIcon)}</button><div class="rail-title" data-command="${cmd}" title="${escapeHtml(t(tip))}">${icon(glyph)}<span>${escapeHtml(title)}</span></div></div>`;
}

const leftInfo = () => (state.tab === 'project' ? ['toolbox', t('panel.toolbox')] : state.tab === 'data' ? ['material', t('panel.materials')] : state.tab === 'study' ? ['simDoe', t('panel.study')] : ['outline', t('panel.outline')]);

function renderLeft() {
  const panel = root.querySelector('#left-panel');
  if (!state.project || state.showStart) { panel.innerHTML = ''; return; }
  const [glyph, title] = leftInfo();
  if (!state.settings.showLeftPanel) { panel.innerHTML = panelRail('leftPanel', 'panelLeftOpen', glyph, title, 'panel.expandLeft'); return; }
  const body = state.tab === 'project' ? toolboxHtml(ctx) : state.tab === 'model' ? outlineHtml(ctx) : state.tab === 'data' ? dataListHtml(ctx) : studyTreeHtml(ctx);
  const scroll = panel.querySelector('.lp-body')?.scrollTop ?? 0;
  const toolScroll = panel.querySelector('.lt-body')?.scrollTop ?? 0;
  if (toolsInLeft()) {
    // Model tab: the tools above (their own head with the panel's collapse button, a fold toggle and a
    // splitter for the most height they take — a tab with fewer tools takes less, no empty rows), the
    // outline below.
    const open = state.settings.leftToolsOpen !== false;
    const fold = `<button class="icon-button" data-left-tools-fold title="${escapeHtml(t(open ? 'tools.fold' : 'tools.unfold'))}" aria-label="${escapeHtml(t(open ? 'tools.fold' : 'tools.unfold'))}" aria-expanded="${open}">${icon(open ? 'chevronUp' : 'chevronDown')}</button>`;
    panel.innerHTML = `${panelHead('toolbox', t('panel.tools'), 'leftPanel', 'panelLeftClose', 'panel.collapseLeft', fold)}`
      + (open ? `<div class="lt-body" style="max-height:${state.settings.leftToolsHeight}px">${paletteHtml(true)}</div><div class="splitter horizontal tools-split" data-split="tools" role="separator" aria-label="${escapeHtml(t('tools.resize'))}"></div>` : '')
      + `<div class="lp-head lp-subhead">${icon(glyph)}<b>${escapeHtml(title)}</b></div><div class="lp-body" data-panel="left">${body}</div>`;
    const lt = panel.querySelector('.lt-body');
    if (lt) lt.scrollTop = toolScroll;
    renderToolbarState();
  } else {
    panel.innerHTML = `${panelHead(glyph, title, 'leftPanel', 'panelLeftClose', 'panel.collapseLeft')}<div class="lp-body" data-panel="left">${body}</div>`;
  }
  panel.querySelector('.lp-body').scrollTop = scroll;
}

/** The right panel: the properties and settings of what is selected. */
function renderRight() {
  const panel = root.querySelector('#right-panel');
  if (!panel) return;
  if (!state.project || state.showStart) { panel.innerHTML = ''; return; }
  const title = t('panel.properties');
  if (!state.settings.showRightPanel) { panel.innerHTML = panelRail('rightPanel', 'panelRightOpen', 'details', title, 'panel.expandRight'); return; }
  const body = state.tab === 'model' || state.tab === 'project' ? detailsHtml(ctx) : state.tab === 'data' ? `<div class="sd-help pad">${icon('material', 'icon tiny')}${escapeHtml(t('data.help'))}</div>` : `<div class="sd-help pad">${icon('simDoe', 'icon tiny')}${escapeHtml(t('study.leftHelp'))}</div>`;
  const scroll = panel.querySelector('.lp-body')?.scrollTop ?? 0;
  panel.innerHTML = `${panelHead('details', title, 'rightPanel', 'panelRightClose', 'panel.collapseRight')}<div class="lp-body rp-body" data-panel="right">${body}</div>`;
  panel.querySelector('.lp-body').scrollTop = scroll;
}

function renderTab() {
  const host = root.querySelector('#tab-host');
  const viewHost = root.querySelector('#view-host');
  const onStart = state.showStart || !state.project;
  viewHost.hidden = onStart || state.tab !== 'model';
  host.hidden = onStart || state.tab === 'model';
  applyBackdrop();
  if (host.hidden) host.innerHTML = '';
  else if (state.tab === 'project') host.innerHTML = schematicHtml(ctx);
  else if (state.tab === 'data') host.innerHTML = dataTabHtml(ctx);
  else if (state.tab === 'study') host.innerHTML = studyTabHtml(ctx);
  if (!viewHost.hidden) {
    model.ensureView(viewHost);
    if (!model.shown) model.showSetup();
    model.view?.resize();
    model.refreshSetupMesh();
  }
}

function renderBottom() {
  requestAnimationFrame(updateTabStrips);
  const host = root.querySelector('#bottom-panel');
  if (!state.project || state.showStart) { host.innerHTML = ''; return; }
  const sys = activeSystem();
  const charts = [...chartsOf(sys, sys?.result), ...pathChartsOf(sys)];
  const tabs = [['messages', 'info', t('bottom.messages'), state.log.length], ['graph', 'chartLine', t('bottom.graph'), charts.length], ['table', 'table', t('bottom.table'), null]];
  if (!state.settings.showBottomPanel) {
    host.innerHTML = `<div class="problems-header bottom-rail"><span class="bp-title">${icon('outputPanel')}<b>${escapeHtml(t('panel.output'))}</b></span>${tabs.map(([id, g, label]) => `<button class="small-button flat" data-bottom-show="${id}">${icon(g)}<span>${escapeHtml(label)}</span></button>`).join('')}<span class="grow"></span><button class="icon-button rail-button expand" data-command="bottomPanel" title="${escapeHtml(t('panel.expandBottom'))}" aria-label="${escapeHtml(t('panel.expandBottom'))}">${icon('panelBottomOpen')}</button></div>`;
    return;
  }
  let body = '';
  let tools = '';
  if (state.bottomTab === 'messages') {
    tools = `<span class="grow"></span><button class="small-button danger" data-bottom-clear ${state.log.length ? '' : 'disabled'}>${icon('clearHistory')}<span>${escapeHtml(t('action.clearMessages'))}</span></button>`;
    body = state.log.length ? state.log.map((e) => `<div class="problem-row bottom-row ${e.kind}" title="${escapeHtml(e.detail || e.text)}"><span class="cell sev">${icon({ error: 'error', warning: 'warning', success: 'check' }[e.kind] ?? 'info')}</span><span class="cell">${escapeHtml(e.text)}</span><span class="cell muted">${escapeHtml(e.at.toLocaleTimeString(lang() === 'en' ? 'en-US' : 'ko-KR'))}</span></div>`).join('') : `<p class="problems-empty">${icon('info')}<span>${escapeHtml(t('bottom.noMessages'))}</span></p>`;
  } else if (state.bottomTab === 'graph') {
    if (!charts.length) body = `<p class="problems-empty">${icon('chartLine')}<span>${escapeHtml(t('bottom.noGraph'))}</span></p>`;
    else {
      const i = Math.min(state.chartIndex, charts.length - 1);
      tools = tabStrip(`<span class="segmented">${charts.map((c, k) => `<button class="segment ${k === i ? 'active' : ''}" data-chart="${k}">${escapeHtml(c.title ?? t(c.titleKey))}</button>`).join('')}</span>`, 'chart-strip');
      body = `<div class="bottom-chart">${lineChart(charts[i], { t, units: units(), width: 900, height: Math.max(160, (state.settings.bottomHeight ?? 170) - 50) })}</div>`;
    }
  } else {
    body = tableHtml(sys);
  }
  host.innerHTML = `<div class="problems-header" data-panel-head><span class="bp-title">${icon('outputPanel')}<b>${escapeHtml(t('panel.output'))}</b></span>${tabStrip(`<span class="segmented">${tabs.map(([id, g, label, n]) => `<button class="segment ${state.bottomTab === id ? 'active' : ''}" data-bottom-tab="${id}">${icon(g)}<span>${escapeHtml(label)}</span>${n !== null && n !== undefined ? `<i class="bottom-count">${n}</i>` : ''}</button>`).join('')}</span>`, 'bottom-strip')}${tools}<button class="icon-button" data-command="bottomPanel" title="${escapeHtml(t('panel.collapseBottom'))}">${icon('panelBottomClose')}</button></div><div class="problems-list bottom-${state.bottomTab}" data-panel="bottom">${body}</div>`;
}

function tableHtml(sys) {
  // Reactions and bolts of the load step shown (the last step unless one is picked).
  const r = stepView(sys?.result, state.loadStep?.[sys?.id]);
  const us = units();
  if (!r) return `<p class="problems-empty">${icon('table')}<span>${escapeHtml(t('bottom.noTable'))}</span></p>`;
  const tbl = (head, rows) => `<table class="data-table"><thead><tr>${head.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  const parts = [];
  // Modes: frequency, effective masses (structural), the coupling factor (piezoelectric), the fluid's share (structure–acoustic).
  if (r.modes?.length && r.modes[0].frequency !== undefined) {
    const m0 = r.modes[0];
    parts.push(tbl([t('col.mode'), `${t('res.frequency')} (Hz)`, ...(m0.effectiveMass ? ['Mx', 'My', 'Mz', 'ΣMx', 'ΣMy', 'ΣMz'] : []), ...(m0.coupling !== undefined ? [t('col.coupling')] : []), ...(m0.fluidShare !== undefined ? [t('col.fluidShare')] : [])],
      r.modes.map((m) => [m.mode, fmt(m.frequency, 5), ...(m.effectiveMass ? [...m.effectiveMass.map((v) => fmt(v, 3)), ...m.cumulative.map((v) => `${fmt(100 * v, 3)} %`)] : []), ...(m0.coupling !== undefined ? [fmt(m.coupling, 3)] : []), ...(m0.fluidShare !== undefined ? [`${fmt(100 * m.fluidShare, 3)} %`] : [])])));
  }
  if (r.modes?.length && r.modes[0].factor !== undefined) parts.push(tbl([t('col.mode'), t('res.loadFactor')], r.modes.map((m) => [m.mode, m.factor === null ? '—' : fmt(m.factor, 5)])));
  const ls = r.loadSteps;
  if (ls?.max?.length > 1) parts.push(tbl([t('axis.step'), `${t('col.time')} (s)`, `${t('out.maxDisplacement')} (${unitLabel('displacement', us)})`, `${t('out.maxVonMises')} (${unitLabel('stress', us)})`, t('out.minSafety')], ls.max.map((m, i) => [i + 1, fmt(m.time), fmt(toDisplay('displacement', m.displacement, us)), fmt(toDisplay('stress', m.vonMises, us)), fmt(m.safety, 3)])));
  const nl = r.nonlinear;
  if (nl?.arcLength) {
    const rows = [[t('res.limitLoad'), nl.limitLoad === null || nl.limitLoad === undefined ? t('res.noLimit') : fmt(nl.limitLoad, 4)], [t('res.finalLoad'), `${fmt(nl.finalLoad, 4)}${nl.complete ? '' : ` (${t('res.arcStopped')})`}`]];
    if (nl.imperfection) rows.push([t('set.imperfection'), `${fmt(toDisplay('displacement', nl.imperfection.amplitude * UNIT, us))} ${unitLabel('displacement', us)}`], [t('out.loadFactor1'), nl.imperfection.bucklingFactor === null ? '—' : fmt(nl.imperfection.bucklingFactor, 4)]);
    parts.push(tbl([t('col.quantity'), t('col.value')], rows));
  }
  if (r.rotor?.critical?.length) parts.push(tbl([t('col.mode'), t('col.whirl'), `${t('col.criticalSpeed')} (rpm)`, `${t('res.frequency')} (Hz)`], r.rotor.critical.map((c) => [c.mode, t(`whirl.${c.whirl}`), fmt(c.rpm, 5), fmt(c.frequency, 4)])));
  if (r.reactions?.length) parts.push(tbl([t('col.support'), `Fx (${unitLabel('force', us)})`, `Fy`, `Fz`, `|F|`], r.reactions.map((x, i) => { const bc = sys.bcs.find((b) => b.id === x.id); return [bc?.name || t(`bc.${bc?.type ?? 'fixed'}`) || `#${i + 1}`, ...x.force.map((v) => fmt(v)), fmt(Math.hypot(...x.force))]; })));
  if (r.bolts?.length) parts.push(tbl([t('col.bolt'), `${t('col.boltForce')} (${unitLabel('force', us)})`, `${t('col.boltAdjustment')} (${unitLabel('displacement', us)})`], r.bolts.map((x) => { const bc = sys.bcs.find((b) => b.id === x.id); return [bc?.name || t('bc.boltPretension'), fmt(toDisplay('force', x.force, us)), x.adjustment === undefined ? '—' : fmt(toDisplay('displacement', x.adjustment, us))]; })));
  // Surface-to-surface radiation: the view factors between the conditions and to the surroundings.
  if (r.radiation?.viewFactors?.length) {
    const nameOf = (id) => { const bc = sys.bcs.find((b) => b.id === id); return bc?.name || t('bc.surfaceRadiation'); };
    const names = r.radiation.conditions.map((id, i) => `${nameOf(id)}${r.radiation.conditions.length > 1 ? ` #${i + 1}` : ''}`);
    parts.push(tbl([t('col.viewFactorFrom'), ...names.map((n) => `→ ${n}`), `→ ${t('col.surroundings')}`, `${t('col.heatOut')} (W)`], r.radiation.viewFactors.map((row, i) => [names[i], ...row.map((v) => fmt(v, 4)), fmt(r.radiation.open[i], 4), fmt(r.radiation.heatOut[i])])));
  }
  if (r.heatBalance?.length) parts.push(tbl([t('col.condition'), `${t('col.heatOut')} (W)`], r.heatBalance.map((x) => { const bc = sys.bcs.find((b) => b.id === x.id); return [bc?.name || t(`bc.${x.type}`), fmt(x.heatOut)]; })));
  if (r.fluid?.forces?.length) parts.push(tbl([t('col.body'), `${t('out.drag')} (N)`, `${t('out.lift')} (N)`, 'Cd', 'Cl', `${t('col.heat')} (W)`], r.fluid.forces.map((f) => [state.project.bodies.find((b) => b.id === f.body)?.name ?? f.body, fmt(f.drag), fmt(f.lift), fmt(f.cd, 3), fmt(f.cl, 3), fmt(f.heat)])));
  const tu = r.fluid?.turbulence;
  const spc = r.fluid?.species;
  if (spc?.combustion) parts.push(tbl([t('set.fuel'), t('col.fuelIn'), t('col.fuelBurned'), t('col.combustionEfficiency'), t('col.heatRelease')], [[t(`opt.${spc.fuel}`), fmt(spc.fuelIn, 4), fmt(spc.burned, 4), `${fmt(100 * spc.efficiency, 4)} %`, fmt(spc.heatRelease, 4)]]));
  if (tu?.yPlusMax > 0) parts.push(tbl([t('col.turbulenceModel'), 'y⁺ min', 'y⁺ mean', 'y⁺ max', t('col.yPlusNote')], [[t(`opt.${tu.model}`), fmt(tu.yPlusMin, 3), fmt(tu.yPlusMean, 3), fmt(tu.yPlusMax, 3), t(tu.yPlusMin < 11 ? 'yplus.low' : tu.yPlusMax > 300 ? 'yplus.high' : 'yplus.ok')]]));
  if (r.magnetic?.forces?.length) parts.push(tbl([t('col.body'), 'Fx (N)', 'Fy (N)', 'Fz (N)'], r.magnetic.forces.map((f) => [state.project.bodies.find((b) => b.id === f.body)?.name ?? f.body, ...f.force.map((v) => fmt(v))])));
  if (r.piezo?.electrodes?.length) parts.push(tbl([t('col.electrode'), t('col.electrodeKind'), 'V', `${t('col.charge')} (${unitLabel('electricCharge', us)})`], r.piezo.electrodes.map((x) => { const bc = sys.bcs.find((b) => b.id === x.id); return [bc?.name || t(`bc.${bc?.type ?? 'voltage'}`), t(`electrodeKind.${x.kind}`), fmt(x.voltage), fmt(toDisplay('electricCharge', x.charge, us))]; })));
  if (r.vibro) parts.push(tbl([t('col.mode'), `${t('col.inVacuo')} (Hz)`, `${t('col.rigidCavity')} (Hz)`], Array.from({ length: Math.max(r.vibro.inVacuo.length, r.vibro.rigidCavity.length) }, (_, i) => [i + 1, r.vibro.inVacuo[i] === undefined ? '—' : fmt(r.vibro.inVacuo[i], 5), r.vibro.rigidCavity[i] === undefined ? '—' : fmt(r.vibro.rigidCavity[i], 5)])));
  if (r.electric?.terminals?.length) parts.push(tbl([t('col.terminal'), 'V', 'A'], r.electric.terminals.map((x) => { const bc = sys.bcs.find((b) => b.id === x.id); return [bc?.name || t('bc.voltage'), fmt(x.voltage), fmt(x.current)]; })));
  const pv = model.probeValues();
  if (pv.length) parts.push(tbl([t('outline.probes'), 'X (mm)', 'Y (mm)', 'Z (mm)', `${t('res.probeValue')} (${unitLabel(pv[0].kind, us)})`], pv.map((v, i) => [v.probe.name || `P${i + 1}`, ...v.probe.point.map((c) => fmt(c, 5)), fmt(toDisplay(v.kind, v.value, us))])));
  if (r.spectrum?.modes?.length) parts.push(tbl([t('col.mode'), `${t('res.frequency')} (Hz)`, `${t('col.acceleration')} (m/s²)`, t('col.participation')], r.spectrum.modes.map((m) => [m.mode, fmt(m.frequency, 5), fmt(m.acceleration, 4), fmt(m.participation, 4)])));
  const outs = Object.entries(outputsOf(sys, r));
  if (outs.length) parts.push(tbl([t('col.quantity'), t('col.value')], outs.map(([k, v]) => [t(`out.${k}`), `${fmt(toDisplay(OUTPUT_KINDS[k] ?? 'ratio', v, us))} ${unitLabel(OUTPUT_KINDS[k] ?? 'ratio', us)}`])));
  return `<div class="bottom-tables">${parts.join('')}</div>`;
}

const renderStatusThrottled = frameThrottle(() => renderStatus());
function renderStatus() {
  const bar = root.querySelector('#statusbar');
  if (!bar) return;
  const n = state.notice;
  const items = [`<span class="status-notice ${n?.kind ?? 'hint'}" title="${escapeHtml(n?.text ?? '')}">${icon(n?.kind === 'error' ? 'error' : n?.kind === 'success' ? 'check' : 'info')}<span>${escapeHtml(n?.text ?? (state.tab === 'model' && state.sel.kind === 'bc' ? t('help.pickFaces') : t('status.ready')))}</span></span>`];
  if (state.solving) items.push(`<span class="status-item solving">${icon('hourglass')}<span>${escapeHtml(t(state.solving.key, null, state.solving.key))} ${Math.round(state.solving.fraction * 100)}%</span><span class="status-progress"><i style="width:${Math.round(state.solving.fraction * 100)}%"></i></span></span>`);
  const sys = activeSystem();
  if (state.project && !state.showStart) {
    if (sys) items.push(`<span class="status-item">${icon(SYSTEMS[sys.type].icon)}<span>${escapeHtml(sys.name || t(`sys.${sys.type}`))} · ${escapeHtml(t(`status.sys.${sys.status}`))}</span></span>`);
    const m = sys?.result?.mesh ?? state.setupMesh?.info;
    if (m) items.push(`<span class="status-item" title="${escapeHtml(t('mesh.statistics'))}">${icon('mesh')}<span>${m.nodes.toLocaleString()} ${escapeHtml(t('mesh.nodesShort'))} · ${m.elements.toLocaleString()} ${escapeHtml(t('mesh.elementsShort'))}</span></span>`);
    if (state.probe) items.push(`<span class="status-item probe">${icon('cursor')}<span>${fmt(toDisplay(state.probe.kind, state.probe.value, units()))} ${escapeHtml(unitLabel(state.probe.kind, units()))}</span></span>`);
    items.push(`<button class="status-item" data-command="units" title="${escapeHtml(t('settings.unitSystem'))}">${icon('units')}<span>${escapeHtml(SYSTEM_SHORT[units()] ?? units())}</span></button>`);
  }
  items.push(`<span class="status-item solver" title="${escapeHtml(t('status.solver'))}">${icon('chip')}<span>${escapeHtml(desktop ? t('status.native') : t('status.wasm'))}</span></span>`);
  items.push(`<span class="status-item">${icon('palette')}<span>${escapeHtml(themeName(state.settings.theme, getLanguage()))}</span></span>`);
  items.push(`<button class="status-item status-lang" data-command="language"><span class="flag-slot">${flagFor(getLanguage())}</span><span>${escapeHtml(t('status.language'))}</span></button>`);
  if (state.settings.statusClock) items.push(`<span class="status-item clock">${icon('clock')}<span>${new Date().toLocaleTimeString(lang() === 'en' ? 'en-US' : 'ko-KR', { hour: '2-digit', minute: '2-digit' })}</span></span>`);
  bar.innerHTML = items.join('');
}

function renderSome(parts) {
  for (const p of parts) {
    if (p === 'outline' || p === 'left') renderLeft();
    else if (p === 'details' || p === 'right') renderRight();
    else if (p === 'schematic' || p === 'tab') { if (state.tab !== 'model') renderTab(); }
    else if (p === 'status') renderStatus();
    else if (p === 'toolbar') renderToolbarState();
    else if (p === 'ribbon') renderRibbon();
    else if (p === 'bottom') renderBottom();
  }
}

/**
 * A row of tabs that scrolls sideways: "‹" and "›" buttons appear when the tabs do not fit (more tabs,
 * a narrow window). The active tab is scrolled into view.
 */
function tabStrip(items, cls = '') {
  return `<div class="tab-strip ${cls}"><button type="button" class="tab-scroll" data-tab-scroll="-1" title="${escapeHtml(t('tabs.scrollLeft'))}" aria-label="${escapeHtml(t('tabs.scrollLeft'))}">${icon('chevronLeft')}</button><div class="tab-strip-items">${items}</div><button type="button" class="tab-scroll" data-tab-scroll="1" title="${escapeHtml(t('tabs.scrollRight'))}" aria-label="${escapeHtml(t('tabs.scrollRight'))}">${icon('chevronRight')}</button></div>`;
}

function updateTabStrips() {
  for (const strip of root.querySelectorAll('.tab-strip')) {
    const items = strip.querySelector('.tab-strip-items');
    const over = items.scrollWidth > items.clientWidth + 1;
    strip.classList.toggle('overflowing', over);
    if (!over) continue;
    const active = items.querySelector('.active');
    if (active && !strip.dataset.placed) { active.scrollIntoView({ block: 'nearest', inline: 'nearest' }); strip.dataset.placed = '1'; }
    strip.querySelector('[data-tab-scroll="-1"]').disabled = items.scrollLeft <= 0;
    strip.querySelector('[data-tab-scroll="1"]').disabled = items.scrollLeft + items.clientWidth >= items.scrollWidth - 1;
  }
}

// The welcome popup belongs to the start page: it closes as soon as the start page goes (an example or a
// file opened, a tab chosen, a new project).
let welcomeOpen = false;

function renderAll() {
  if (welcomeOpen && !state.showStart) { welcomeOpen = false; popups.close('welcome'); }
  root.classList.toggle('no-status', !state.settings.showStatusBar);
  root.classList.toggle('no-left', !state.settings.showLeftPanel);
  root.classList.toggle('no-right', !state.settings.showRightPanel);
  root.classList.toggle('no-bottom', !state.settings.showBottomPanel);
  const onStart = state.showStart || !state.project;
  root.classList.toggle('on-start', onStart);
  root.style.setProperty('--bottom-height', `${state.settings.bottomHeight}px`);
  root.style.setProperty('--left-width', `${Math.max(240, state.settings.leftWidth)}px`);
  root.style.setProperty('--right-width', `${Math.max(300, state.settings.rightWidth)}px`);
  root.style.setProperty('--zoom', String(state.settings.zoom / 100));
  renderMenubar();
  renderToolbar();
  renderWsTabs();
  renderRibbon();
  renderLeft();
  renderRight();
  renderTab();
  renderBottom();
  renderStatus();
  requestAnimationFrame(updateTabStrips);
  const start = root.querySelector('#start-page');
  start.hidden = !onStart;
  if (onStart) renderStartPage(); else { startCards?.destroy(); startCards = null; startBackground?.stop(); start.innerHTML = ''; }
}

function setTab(tab) {
  state.tab = tab;
  if (tab !== 'model') model.stopAnimation();
  renderAll();
  if (tab === 'model' && state.sel.kind === 'result') select(state.sel);
}

function showStartPage(show = true) {
  state.showStart = show || !state.project;
  model.stopAnimation();
  renderAll();
}

// ───────────────────────── start page

let startCards = null;
let startBackground = null;
const panelApi = { state, commands, commandTip, commandEnabled, t, settings: () => state.settings, version: () => state.info?.version ?? VERSION };

function renderStartPage() {
  const host = root.querySelector('#start-page');
  const scroll = host.querySelector('.start-scroll')?.scrollTop ?? 0;
  startCards?.destroy();
  host.innerHTML = startPageHtml(panelApi);
  startCards = startBoard(host.querySelector('.start-board'), { saved: state.settings.startLayout, reduced: Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches), onSave: (layout) => { state.settings.startLayout = layout; storeSettings(globalThis.localStorage, state.settings); } });
  host.querySelector('.start-scroll').scrollTop = scroll;
  const canvas = host.querySelector('.start-bg');
  startBackground?.destroy?.();
  startBackground = new AnimatedBackground(canvas, backgroundOptions(true));
  // Settings › Background: the moving background, the user's picture (when one is chosen) or nothing.
  const kind = state.settings.backgroundKind;
  if (kind === 'image' && backgroundSrc) {
    canvas.style.display = 'none';
    canvas.insertAdjacentHTML('afterend', '<div class="start-image" aria-hidden="true"></div>');
  } else if (kind === 'none') canvas.style.display = 'none';
  else if (kind === 'animated') startBackground.start();
  else startBackground.draw();
  applyStartBgOpacity();
}

function applyStartBgOpacity() {
  const opacity = (state.settings.startBgOpacity ?? 100) / 100;
  const canvas = root.querySelector('#start-page .start-bg');
  if (canvas) canvas.style.opacity = String(opacity);
  const image = root.querySelector('#start-page .start-image');
  if (image) pictureStyle(image, opacity);
}

// ───────────────────────── background picture and the layer behind the 3D view

/** Colours and speed of a moving background (the start page's is vivid, the one behind the view calm). */
function backgroundOptions(vivid) {
  const theme = () => resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme);
  return { colors: () => { const th = theme(); return { bg: th.colors.bg, accent: th.colors.accent, text: th.colors.text, dark: th.dark, danger: '#e5484d' }; }, speed: () => state.settings.animationSpeed / 100, kind: state.settings.animation, vivid };
}

// The picture's URL (desktop: the copy in the app's data folder; web: kept in IndexedDB), or null.
let backgroundSrc = null;
let backdropAnim = null;

/** The picture as an element's background, laid out as Settings › Background › Fit says. */
function pictureStyle(el, opacity) {
  const fit = state.settings.backgroundFit;
  el.style.backgroundImage = backgroundSrc ? `url("${backgroundSrc}")` : 'none';
  el.style.backgroundSize = { cover: 'cover', contain: 'contain', tile: 'auto', center: 'auto', stretch: '100% 100%' }[fit] ?? 'cover';
  el.style.backgroundRepeat = fit === 'tile' ? 'repeat' : 'no-repeat';
  el.style.backgroundPosition = fit === 'tile' ? 'left top' : 'center';
  el.style.opacity = String(opacity);
}

/** Reads the stored picture again (after it changed) and shows it where it belongs. */
async function loadBackground() {
  try { backgroundSrc = await native.backgroundUrl(state.settings); } catch (error) { backgroundSrc = null; showError('error.background', error); }
  applyBackdrop();
  if (state.showStart || !state.project) renderStartPage();
}

/**
 * Behind the 3D view (Settings › Background › opacity behind the views): the picture, or the moving
 * background unless it is for the start page only. The view then leaves its own gradient out and this
 * layer draws it, with the picture or animation over it at the chosen opacity.
 */
function applyBackdrop() {
  const layer = root.querySelector('#view-backdrop');
  if (!layer) return;
  const s = state.settings;
  const viewShown = !root.querySelector('#view-host')?.hidden;
  const image = s.backgroundKind === 'image' && Boolean(backgroundSrc);
  const animated = s.backgroundKind === 'animated' && !s.animationOnStartOnly;
  const on = viewShown && s.backgroundOpacity > 0 && (image || animated);
  layer.hidden = !on;
  model.setTransparent(on);
  const picture = layer.querySelector('.backdrop-image');
  const canvas = layer.querySelector('.backdrop-anim');
  picture.hidden = !(on && image);
  canvas.hidden = !(on && animated);
  if (!on) { backdropAnim?.stop(); return; }
  const { bg, bg2 } = viewBackground(document.documentElement.classList.contains('dark'));
  layer.style.background = `linear-gradient(to bottom, ${bg2}, ${bg})`;
  if (image) pictureStyle(picture, s.backgroundOpacity / 100);
  if (animated) {
    canvas.style.opacity = String(s.backgroundOpacity / 100);
    if (!backdropAnim) backdropAnim = new AnimatedBackground(canvas, backgroundOptions(false));
    else if (backdropAnim.kind !== s.animation) backdropAnim.setKind(s.animation);
    backdropAnim.resize?.();
    backdropAnim.start();
  } else backdropAnim?.stop();
}

/** Settings › Background › Choose…: a picture file (desktop: copied into the app's data folder). */
async function chooseBackground() {
  try {
    if (desktop) {
      const path = await native.chooseImage(state.settings.lastDirectory);
      if (path) await setBackgroundFromPath(path);
    } else {
      const [file] = await native.pickWithInput('image/*');
      if (file) await setBackgroundFromFile(file);
    }
  } catch (error) { showError('error.background', error); }
}

async function setBackgroundFromPath(path) {
  const stored = await withProgress('progress.background', baseName(path), (op) => native.importBackground(path, op));
  updateSettings({ backgroundImage: stored, backgroundName: baseName(path), backgroundKind: 'image' }, { quiet: true });
  await loadBackground();
  notify('success', t('notice.backgroundSet', { name: baseName(path) }));
}

async function setBackgroundFromFile(file) {
  await native.storeWebBackground(file);
  updateSettings({ backgroundImage: `web:${file.name}`, backgroundName: file.name, backgroundKind: 'image' }, { quiet: true });
  await loadBackground();
  notify('success', t('notice.backgroundSet', { name: file.name }));
}

/** Settings › Background › Remove: the picture goes; a picture background falls back to the moving one. */
async function removeBackground() {
  try {
    await native.clearBackground();
    updateSettings({ backgroundImage: null, backgroundName: '', backgroundKind: state.settings.backgroundKind === 'image' ? 'animated' : state.settings.backgroundKind }, { quiet: true });
    await loadBackground();
    notify('success', t('notice.backgroundCleared'));
  } catch (error) { showError('error.background', error); }
}

/** A random moving background other than the current one (Settings › Background › Shuffle). */
function shuffleBackground() {
  const others = ANIMATIONS.filter((a) => a !== state.settings.animation);
  updateSettings({ animation: others[Math.floor(Math.random() * others.length)] ?? state.settings.animation, backgroundKind: 'animated' });
}

const IMAGE_FILE = /\.(png|jpe?g|gif|webp|bmp|svg|avif|ico)$/i;

/** Files dropped on the window: a picture becomes the background; a project opens; models are imported. */
async function openDropped(items) {
  const picture = items.find((x) => IMAGE_FILE.test(x.name));
  const rest = items.filter((x) => !IMAGE_FILE.test(x.name));
  if (picture) await (picture.path ? setBackgroundFromPath(picture.path) : setBackgroundFromFile(picture.file)).catch((error) => showError('error.background', error));
  // One project at a time (it replaces the open one, after asking); models are all imported.
  const project = rest.find((x) => PROJECT_FILE.test(x.name));
  if (project && !(await confirmReplace())) return;
  if (project) await (project.path ? openPath(project.path) : openContent(project.name, new Uint8Array(await project.file.arrayBuffer())));
  for (const x of rest.filter((y) => y !== project && (/\.stl$/i.test(y.name) || cadKind(y.name)))) {
    await (x.path ? openPath(x.path) : openContent(x.name, new Uint8Array(await x.file.arrayBuffer())));
  }
}

// The start page's background changes by itself every animationInterval seconds (random or in turn).
let startBgChangedAt = Date.now();
function rotateStartBackground() {
  startBgChangedAt = Date.now();
  const list = ANIMATIONS;
  const i = list.indexOf(state.settings.animation);
  let next = list[(i + 1) % list.length];
  if (state.settings.animationRandom) { do { next = list[Math.floor(Math.random() * list.length)]; } while (list.length > 1 && next === state.settings.animation); }
  state.settings = { ...state.settings, animation: next, backgroundKind: 'animated' };
  storeSettings(globalThis.localStorage, state.settings);
  if (startBackground?.setKind) { startBackground.setKind(next); renderStartChips(); } else renderStartPage();
}
function renderStartChips() {
  for (const chip of root.querySelectorAll('#start-page [data-start="animation"]')) chip.classList.toggle('active', chip.dataset.value === state.settings.animation);
}
setInterval(() => {
  const s = state.settings;
  const showing = (state.showStart || !state.project) && s.backgroundKind === 'animated' && s.animationInterval > 0 && !document.hidden;
  if (!showing) { startBgChangedAt = Math.max(startBgChangedAt, Date.now() - s.animationInterval * 1000 + 2000); return; }
  if (Date.now() - startBgChangedAt >= s.animationInterval * 1000) rotateStartBackground();
}, 1000);

async function onStartAction(target) {
  const v = target.dataset.value;
  switch (target.dataset.start) {
    case 'new': return newProject();
    case 'new-system': { if (!state.project || state.showStart) { if (!(await confirmReplace())) return undefined; state.untitled += 1; await setProject(createProject(t('new.projectName', { n: state.untitled }))); } addSystemOf(v); return setTab('project'); }
    case 'open': return openWithDialog();
    case 'import': return importStl();
    case 'open-recent': return openRecent(v);
    case 'remove-recent': state.recent = removeRecent(state.recent, v); storeRecent(globalThis.localStorage, state.recent); return renderStartPage();
    case 'clear-recent': state.recent = []; storeRecent(globalThis.localStorage, []); return renderStartPage();
    case 'open-folder': return openWithDialog(v);
    case 'remove-folder': state.recentDirs = removeRecent(state.recentDirs, v); storeRecentDirs(globalThis.localStorage, state.recentDirs); return renderStartPage();
    case 'clear-folders': state.recentDirs = []; storeRecentDirs(globalThis.localStorage, []); return renderStartPage();
    case 'sample': return openSample(v);
    case 'continue': return v ? openRecent(v) : openWithDialog();
    case 'back': return state.project ? showStartPage(false) : undefined;
    case 'arrange': return startCards?.arrange();
    case 'settings': return run('settings');
    case 'start-settings': return popups.open('settings', { tab: 'start' });
    case 'about': return run('about');
    case 'exit': return run('exit');
    case 'guide': return openDocWindow('guide');
    case 'tutorial': return openDocWindow('tutorial');
    case 'shortcuts': return showShortcuts();
    case 'animation': return updateSettings({ animation: v, backgroundKind: 'animated' });
    case 'shuffle': { const next = ANIMATIONS[Math.floor(Math.random() * ANIMATIONS.length)]; return updateSettings({ animation: next, backgroundKind: 'animated' }); }
    default: return undefined;
  }
}

// ───────────────────────── settings

function updateSettings(patch, { quiet = false } = {}) {
  const previous = state.settings;
  state.settings = { ...state.settings, ...patch };
  storeSettings(globalThis.localStorage, state.settings);
  if (quiet) return;
  applySettings(previous);
}

function applySettings(previous = {}) {
  const s = state.settings;
  const theme = resolveTheme(s.theme, prefersDark(), s.customTheme);
  applyTheme(theme);
  applyFont(s);
  native.setWindowTheme(theme.dark);
  document.documentElement.classList.toggle('dark', Boolean(theme.dark));
  if (s.language !== getLanguage()) { setLanguage(s.language); native.setBackendLanguage(s.language); }
  if (s.theme !== previous.theme || s.customTheme !== previous.customTheme) model.applyTheme();
  if (['colormap', 'contourBands', 'deformScale', 'unitSystem', 'showMaxMin', 'showUndeformed', 'sliceOpacity'].some((k) => s[k] !== previous[k])) model.rescale();
  else if (['showArrows', 'arrowCount', 'showProbes'].some((k) => s[k] !== previous[k])) model.overlays();
  if (s.startBgOpacity !== previous.startBgOpacity) applyStartBgOpacity();
  if (s.showGrid !== previous.showGrid || s.showRulers !== previous.showRulers) model.view?.setGuides({ grid: s.showGrid !== false, rulers: s.showRulers !== false });
  if (s.showAllBcs !== previous.showAllBcs) model.paintSetup();
  renderAll();
}

// ───────────────────────── field edits from the panels

function onFieldStep(key, displayValue) {
  const [mode, kind, path] = key.split('|');
  if (path === '$section.offset') return setSection({ offset: Number(displayValue) / 100 });
  if (path === '$bgSpeed' || path === '$bgOpacity') {
    const range = root.querySelector(`[data-bg-range="${path}"]`);
    if (range) range.value = String(displayValue);
    if (path === '$bgSpeed') return updateSettings({ animationSpeed: Number(displayValue) }, { quiet: true });
    updateSettings({ startBgOpacity: Number(displayValue) }, { quiet: true });
    return applyStartBgOpacity();
  }
  if (path === '$arrowCount') { updateSettings({ arrowCount: Math.round(Number(displayValue)) }, { quiet: true }); return model.overlays(); }
  if (path.startsWith('study.')) return change('op.edit', (p) => pathSet(p, path, Number(displayValue)), { keepResults: true });
  const si = mode === 'm' ? Number(displayValue) : toSI(kind, Number(displayValue), units());
  const stepAt = /^(.*)\.stepFactors\.(\d+)$/.exec(path);
  if (stepAt) {
    // A condition's load-step multipliers: the table filled up to the step with what the earlier steps show.
    const k = Number(stepAt[2]);
    return change('op.edit', (p) => { const bc = pathGet(p, stepAt[1]); if (!bc) return; const a = Array.from({ length: Math.max(k + 1, bc.stepFactors?.length ?? 0) }, (_, i) => stepFactorOf(bc, i + 1)); a[k] = si; bc.stepFactors = a; });
  }
  const geometry = path.startsWith('bodies.');
  const keep = path.startsWith('parameters.') || path.startsWith('study.') || path.includes('.probes.') || path.includes('.paths.') || path.startsWith('lights.');
  change('op.edit', (p) => pathSet(p, path, path.endsWith('.levels') || kind === 'count' ? Math.round(si) : si), { geometry, keepResults: keep });
}

function onSelect(path, value) {
  if (path === '$units') return updateSettings({ unitSystem: value });
  if (path === '$deform') return updateSettings({ deformScale: value });
  if (path === '$colormap') return updateSettings({ colormap: value });
  if (path === '$bands') return updateSettings({ contourBands: Number(value) });
  if (path === '$loadStep') { const sys = activeSystem(); if (sys) state.loadStep = { ...state.loadStep, [sys.id]: Number(value) }; model.rescale(); return renderAll(); }
  if (path === '$addParam') return value ? addParameter(value) : undefined;
  if (path === '$addGoal') return value ? addGoal(value) : undefined;
  if (path === '$addConstraint') return value ? addConstraint(value) : undefined;
  if (path === '$section.axis') return setSection({ axis: value });
  if (path === '$bgInterval') { startBgChangedAt = Date.now(); return updateSettings({ animationInterval: Number(value) }, { quiet: true }); }
  const numeric = /\.order$|\.importance$/.test(path);
  change('op.edit', (p) => { pathSet(p, path, numeric ? Number(value) : value); if (/\.material$/.test(path)) ensureMaterial(p, value); }, { geometry: path.startsWith('bodies.'), keepResults: path.startsWith('study.') || path.startsWith('lights.') || path.includes('.expressions.') });
  if (path.includes('.expressions.')) model.rescale();
  return undefined;
}

function onToggle(path, on) {
  if (path.startsWith('$section.')) return setSection({ [path.slice(9)]: on });
  if (path === '$bgRandom') return updateSettings({ animationRandom: on }, { quiet: true });
  if (path === '$bgAuto') { startBgChangedAt = Date.now(); updateSettings({ animationInterval: on ? (state.settings.lastInterval || 30) : 0, lastInterval: state.settings.animationInterval || state.settings.lastInterval || 30 }, { quiet: true }); return renderStartPage(); }
  if (path === '$showArrows') { updateSettings({ showArrows: on }, { quiet: true }); return model.overlays(); }
  if (path.endsWith('#on')) {
    const real = path.slice(0, -3);
    return change('op.edit', (p) => pathSet(p, real, on ? 0 : null));
  }
  return change('op.edit', (p) => pathSet(p, path, on), { geometry: path.startsWith('bodies.') && path.endsWith('.suppressed'), keepResults: path.startsWith('lights.') });
}

function onText(path, value) {
  if (path === 'name') return change('op.rename', (p) => { p.name = value; }, { keepResults: true });
  change('op.rename', (p) => pathSet(p, path, value), { keepResults: true });
  // A formula changed: the shown expression is computed again.
  if (path.includes('.expressions.')) model.rescale();
  return undefined;
}

function onCell(spec, value) {
  const [path, i, c, kind] = spec.split('|');
  const v = Number(String(value).replace(',', '.'));
  if (!Number.isFinite(v)) return renderLeft();
  // Profile points of a body are model units (mm); other tables are SI.
  const modelUnits = kind === 'model';
  return change('op.edit', (p) => { const rows = pathGet(p, path); if (rows?.[Number(i)]) rows[Number(i)][Number(c)] = modelUnits ? v : toSI(kind, v, units()); }, { geometry: path.startsWith('bodies.') });
}

// ───────────────────────── context menus (each panel its own)

let rightDown = null;

/** A menu at the pointer: items made of command ids ('-' separators, sub(...) submenus) and custom entries. */
function contextMenu(event, entries, header = null) {
  const handlers = {};
  const items = [];
  for (const e of entries) {
    if (e === '-') { if (items.length && !items.at(-1).separator) items.push({ separator: true }); continue; }
    if (typeof e === 'string' || e?.sub) { items.push(...menuItems([e])); continue; }
    const id = `custom:${e.id}`;
    handlers[id] = e.run;
    items.push({ id, label: e.label, icon: e.icon, disabled: Boolean(e.disabled), checked: e.checked, children: e.children });
    for (const c of e.children ?? []) if (c.run) { handlers[c.id] = c.run; }
  }
  while (items.at(-1)?.separator) items.pop();
  return showMenu(items, anchorAt(event), 'context', { handlers, header });
}

async function renameItem(current, apply) {
  const r = await popups.open('prompt', { title: t('cmd.rename'), value: current ?? '', icon: 'rename' });
  if (r?.value !== undefined && r.value !== null) change('op.rename', () => apply(String(r.value)), { keepResults: true });
}

const collapse = (side) => ({ id: `collapse-${side}`, label: t(`panel.collapse${side}`), icon: `panel${side}Close`, run: () => run(`${side.toLowerCase()}Panel`) });

function materialChildren(body) {
  const p = state.project;
  const list = [...p.materials, ...MATERIALS.filter((m) => !p.materials.some((x) => x.id === m.id))];
  return list.map((m) => ({ id: `custom:mat:${m.id}`, label: materialName(m, lang()), icon: 'material', checked: body.material === m.id, run: () => change('op.edit', (pr) => { ensureMaterial(pr, m.id); pr.bodies.find((b) => b.id === body.id).material = m.id; }, { keepResults: false }) }));
}

function outlineMenu(event, kind, id) {
  const p = state.project;
  const sys = activeSystem();
  select({ kind, id });
  let entries = [];
  switch (kind) {
    case 'project': entries = [{ id: 'rename', label: t('cmd.rename'), icon: 'rename', run: () => renameItem(p.name, (v) => { p.name = v; }) }, '-', 'solveAll', sub('newSystem'), sub('newGeometry'), '-', sub('unitSystems'), 'save']; break;
    case 'geometry': entries = [sub('newGeometry'), 'importCad', 'importStl', '-', { id: 'showAll', label: t('ctx.showAllBodies'), icon: 'eye', run: () => { for (const b of p.bodies) b.hidden = false; model.paintSetup(); model.rescale(); renderLeft(); } }]; break;
    case 'body': {
      const b = p.bodies.find((x) => x.id === id);
      if (!b) return undefined;
      entries = [
        { id: 'rename', label: t('cmd.rename'), icon: 'rename', run: () => renameItem(b.name, (v) => { p.bodies.find((x) => x.id === id).name = v; }) },
        { id: 'material', label: t('details.material'), icon: 'material', children: materialChildren(b) },
        '-',
        { id: 'hide', label: t(b.hidden ? 'action.showBody' : 'action.hideBody'), icon: b.hidden ? 'eye' : 'eyeOff', run: () => { b.hidden = !b.hidden; model.paintSetup(); model.rescale(); renderLeft(); } },
        { id: 'isolate', label: t('ctx.isolateBody'), icon: 'eye', run: () => { for (const x of p.bodies) x.hidden = x.id !== id; model.paintSetup(); model.rescale(); renderLeft(); } },
        { id: 'suppress', label: t(b.suppressed ? 'ctx.unsuppress' : 'ctx.suppress'), icon: 'suppress', run: () => change('op.edit', (pr) => { const x = pr.bodies.find((y) => y.id === id); x.suppressed = !x.suppressed; }, { geometry: true }) },
        '-', 'bool:subtract', 'bool:union', 'bool:intersect',
        '-', 'duplicateBody', 'deleteSelection',
      ];
      break;
    }
    case 'materials': entries = ['tabData']; break;
    case 'lights': entries = ['addLight']; break;
    case 'light': {
      const l = (p.lights ?? []).find((x) => x.id === id);
      if (!l) return undefined;
      entries = [
        { id: 'rename', label: t('cmd.rename'), icon: 'rename', run: () => renameItem(l.name, (v) => { p.lights.find((x) => x.id === id).name = v; }) },
        { id: 'enabled', label: t('light.enabled'), icon: 'sun', checked: l.enabled !== false, run: () => change('op.edit', (pr) => { const x = pr.lights.find((y) => y.id === id); x.enabled = x.enabled === false; }, { keepResults: true }) },
        '-', 'deleteSelection',
      ];
      break;
    }
    case 'system': case 'settings': case 'solution': {
      const s = systemById(id);
      if (!s) return undefined;
      entries = ['solve', 'generateMesh', ...(kind === 'solution' && s.result ? ['-', 'exportCsv', 'print', 'exportReport'] : []), '-',
        ...(FOLLOW_UPS[s.type] ?? []).map((f) => ({ id: `follow-${f}`, label: t('cmd.followUp', { name: t(`sys.${f}`) }), icon: SYSTEMS[f].icon, run: () => addSystemOf(f, s.id) })), '-',
        { id: 'rename', label: t('cmd.rename'), icon: 'rename', run: () => renameItem(s.name || t(`sys.${s.type}`), (v) => { p.systems.find((x) => x.id === id).name = v; }) },
        { id: 'delete', label: t('cmd.delete'), icon: 'trash', run: () => { state.sel = { kind: 'system', id }; deleteSelection(); } }];
      break;
    }
    case 'mesh': entries = ['generateMesh', 'addFaceSizing', 'addEdgeSizing', '-', 'style:mesh', 'style:shadedEdges']; break;
    case 'enclosure': { const s = systemById(id); entries = [{ id: 'encl', label: t('enclosure.enabled'), icon: 'enclosure', checked: Boolean(s?.enclosure.enabled), run: () => change('op.edit', () => { s.enclosure.enabled = !s.enclosure.enabled; }) }]; break; }
    case 'contacts': entries = ['addContact', 'autoContacts']; break;
    case 'contact': {
      const c = sys?.contacts.find((x) => x.id === id);
      if (!c) return undefined;
      entries = [{ id: 'type', label: t('contact.type'), icon: 'simContact', children: ['bonded', 'noSeparation', 'frictionless', 'rough', 'frictional'].map((k) => ({ id: `custom:ct:${k}`, label: t(`opt.${k}`), icon: 'simContact', checked: c.type === k, run: () => change('op.edit', () => { c.type = k; }) })) },
        { id: 'suppress', label: t(c.suppressed ? 'ctx.unsuppress' : 'ctx.suppress'), icon: 'suppress', run: () => change('op.edit', () => { c.suppressed = !c.suppressed; }) }, '-', 'deleteSelection'];
      break;
    }
    case 'bc': {
      const bc = sys?.bcs.find((x) => x.id === id);
      if (!bc) return undefined;
      entries = [
        { id: 'rename', label: t('cmd.rename'), icon: 'rename', run: () => renameItem(bc.name || t(`bc.${bc.type}`), (v) => { bc.name = v; }) },
        { id: 'suppress', label: t(bc.suppressed ? 'ctx.unsuppress' : 'ctx.suppress'), icon: 'suppress', run: () => change('op.edit', () => { bc.suppressed = !bc.suppressed; }) },
        { id: 'duplicate', label: t('ctx.duplicateBc'), icon: 'copy', run: () => change('op.addBc', () => { sys.bcs.push({ ...structuredClone(bc), id: newId('c'), name: '' }); }) },
        ...(BCS[bc.type].target.includes('faces') ? ['clearFaces'] : []),
        '-', 'deleteSelection',
      ];
      break;
    }
    case 'probes': entries = ['addProbe', 'showProbes']; break;
    case 'paths': entries = ['addPath', 'showPaths']; break;
    case 'path': {
      const q = sys?.paths?.find((x) => x.id === id);
      if (!q) return undefined;
      entries = [{ id: 'rename', label: t('cmd.rename'), icon: 'rename', run: () => renameItem(q.name, (v) => { q.name = v; }) }, 'exportPathCsv', '-', 'deleteSelection'];
      break;
    }
    case 'expression': {
      const x = sys?.expressions?.find((y) => y.id === id);
      if (!x) return undefined;
      entries = [{ id: 'rename', label: t('cmd.rename'), icon: 'rename', run: () => renameItem(x.name, (v) => { x.name = v; }) }, '-', 'deleteSelection'];
      break;
    }
    case 'sizing': {
      const z = sys?.mesh?.sizings?.find((x) => x.id === id);
      if (!z) return undefined;
      entries = [
        { id: 'rename', label: t('cmd.rename'), icon: 'rename', run: () => renameItem(sizingName({ t }, z), (v) => { z.name = v; }) },
        { id: 'suppress', label: t(z.suppressed ? 'ctx.unsuppress' : 'ctx.suppress'), icon: 'suppress', run: () => change('op.edit', () => { z.suppressed = !z.suppressed; }) },
        'clearFaces', 'generateMesh', '-', 'deleteSelection',
      ];
      break;
    }
    case 'probe': {
      const q = sys?.probes?.find((x) => x.id === id);
      if (!q) return undefined;
      entries = [{ id: 'rename', label: t('cmd.rename'), icon: 'rename', run: () => renameItem(q.name, (v) => { q.name = v; }) }, '-', 'deleteSelection'];
      break;
    }
    case 'result': {
      entries = ['animate', 'showMaxMin', 'showUndeformed', '-', 'sectionPlane', 'showArrows', 'addProbe', '-', 'exportCsv', 'exportImage', ...(activeSystem()?.result?.topology ? ['exportStl'] : []), 'print'];
      break;
    }
    default: break;
  }
  return contextMenu(event, [...entries, '-', collapse('Left')]);
}

function toolboxMenu(event, type) {
  const sys = activeSystem();
  return contextMenu(event, [
    { id: 'add', label: t('ctx.addSystem', { name: t(`sys.${type}`) }), icon: SYSTEMS[type].icon, run: () => addSystemOf(type) },
    { id: 'addLinked', label: t('cmd.followUp', { name: t(`sys.${type}`) }), icon: 'simSystems', disabled: !sys, run: () => addSystemOf(type, sys.id) },
    '-', collapse('Left'),
  ]);
}

function rightPanelMenu(event) {
  const entries = ['undo', 'redo', '-'];
  if (['body', 'bc', 'contact', 'system', 'probe', 'light'].includes(state.sel.kind)) entries.push('deleteSelection');
  if (state.sel.kind === 'body') entries.push('duplicateBody');
  if (['system', 'settings', 'solution', 'mesh'].includes(state.sel.kind)) entries.push('solve', 'generateMesh');
  if (state.sel.kind === 'result') entries.push('animate', 'exportCsv', 'exportImage');
  entries.push('-', sub('unitSystems'), collapse('Right'));
  return contextMenu(event, entries);
}

function bottomPanelMenu(event) {
  const row = event.target.closest('.problem-row');
  const sys = activeSystem();
  const entries = [];
  if (state.bottomTab === 'messages') {
    const i = row ? [...row.parentElement.querySelectorAll('.problem-row')].indexOf(row) : -1;
    const entry = i >= 0 ? state.log[i] : null;
    entries.push(
      { id: 'copy', label: t('ctx.copyMessage'), icon: 'copy', disabled: !entry, run: () => copyText(`${entry.text}${entry.detail ? `\n${entry.detail}` : ''}`) },
      { id: 'copyAll', label: t('ctx.copyAll'), icon: 'copy', disabled: !state.log.length, run: () => copyText(state.log.map((e) => `${e.at.toLocaleTimeString()}  ${e.kind}  ${e.text}`).join('\n')) },
      { id: 'clear', label: t('action.clearMessages'), icon: 'clearHistory', disabled: !state.log.length, run: () => { state.log = []; renderBottom(); } },
    );
  } else if (state.bottomTab === 'graph') {
    const charts = chartsOf(sys, sys?.result);
    const c = charts[Math.min(state.chartIndex, charts.length - 1)];
    entries.push(
      { id: 'svg', label: t('ctx.saveChart'), icon: 'exportImage', disabled: !c, run: () => saveExport(`${safeName()}-${c.id}.svg`, 'svg', lineChart(c, { t, units: units(), width: 900, height: 360 }).replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" '), 'image/svg+xml') },
      { id: 'copyData', label: t('ctx.copyData'), icon: 'copy', disabled: !c, run: () => copyText([[t(`axis.${c.x}`), ...c.series.map((x) => x.name)].join('\t'), ...Array.from(c.series[0].x, (x, k) => [x, ...c.series.map((s) => s.y[k])].join('\t'))].join('\n')) },
      'exportCsv',
    );
  } else {
    entries.push({ id: 'copyTable', label: t('ctx.copyTable'), icon: 'copy', disabled: !root.querySelector('.bottom-tables table'), run: () => copyText([...root.querySelectorAll('.bottom-tables table')].map((tb) => [...tb.rows].map((r) => [...r.cells].map((c) => c.textContent.trim()).join('\t')).join('\n')).join('\n\n')) }, 'exportCsv');
  }
  entries.push('-', { id: 'collapse', label: t('panel.collapseBottom'), icon: 'panelBottomClose', run: () => run('bottomPanel') });
  return contextMenu(event, entries);
}

/** The display name of the selected item that can be deleted (null: nothing deletable is selected). */
function selectedItem() {
  const { kind, id } = state.sel;
  const p = state.project;
  const sys = activeSystem();
  if (!p || !commands.deleteSelection.enabled()) return null;
  switch (kind) {
    case 'body': return p.bodies.find((b) => b.id === id)?.name ?? null;
    case 'bc': { const bc = sys?.bcs.find((b) => b.id === id); return bc ? bc.name || t(`bc.${bc.type}`) : null; }
    case 'contact': { const c = sys?.contacts.find((x) => x.id === id); return c ? contactLabel({ state, t }, c) : null; }
    case 'probe': return sys?.probes?.find((q) => q.id === id)?.name ?? null;
    case 'sizing': { const z = sys?.mesh?.sizings?.find((x) => x.id === id); return z ? sizingName({ t }, z) : null; }
    case 'path': { const q = sys?.paths?.find((x) => x.id === id); return q ? q.name || 'L' : null; }
    case 'expression': return sys?.expressions?.find((x) => x.id === id)?.name ?? null;
    case 'result': { const xid = String(id).split(':expr:')[1]; return xid ? sys?.expressions?.find((x) => x.id === xid)?.name ?? null : null; }
    case 'light': return (p.lights ?? []).find((l) => l.id === id)?.name ?? null;
    case 'system': { const x = systemById(id); return x ? x.name || t(`sys.${x.type}`) : null; }
    default: return null;
  }
}

function viewMenu(event) {
  const hit = model.view?.pickAt(event);
  const result = model.shown?.kind === 'result';
  const entries = [];
  // The selected item can be deleted (a body also duplicated) wherever the view is right-clicked — over
  // empty space, another body or a hole in it — not only over the item itself (that body's own entries
  // follow below).
  const sel = state.sel;
  const picked = selectedItem();
  if (picked && !(sel.kind === 'body' && !result && hit?.body === sel.id)) {
    if (sel.kind === 'body') entries.push({ id: 'duplicateSel', label: t('cmd.duplicateBody'), icon: 'copy', run: () => run('duplicateBody') });
    entries.push({ id: 'deleteSel', label: t(sel.kind === 'body' ? 'ctx.deleteBody' : 'ctx.deleteItem', { name: picked }), icon: 'trash', run: () => deleteSelection() });
    entries.push('-');
  }
  if (result) {
    entries.push('animate', 'showMaxMin', 'showUndeformed', '-', 'sectionPlane', 'showArrows');
    if (hit) entries.push({ id: 'probeHere', label: t('ctx.probeHere'), icon: 'probe', run: () => addProbeAt(hit.point) });
    entries.push('-', 'exportCsv', 'exportImage', '-');
  }
  else if (hit) {
    const b = state.project.bodies.find((x) => x.id === hit.body);
    const bc = sel.kind === 'bc' ? activeSystem()?.bcs.find((x) => x.id === sel.id) : null;
    if (bc && BCS[bc.type].target.includes('faces')) {
      const has = bc.faces.some((f) => model.faceOf(f, state.setupMesh?.info) === hit.face);
      entries.push({ id: 'face', label: t(has ? 'ctx.removeFace' : 'ctx.addFace', { name: bc.name || t(`bc.${bc.type}`) }), icon: 'cursor', run: () => facePicked({ face: hit.face, body: hit.body, sig: model.sigOf(hit.face, state.setupMesh?.info) }) });
    }
    if (b) {
      entries.push({ id: 'selectBody', label: t('ctx.selectBody', { name: b.name }), icon: 'body', run: () => select({ kind: 'body', id: b.id }) });
      entries.push({ id: 'hide', label: t('action.hideBody'), icon: 'eyeOff', run: () => { b.hidden = true; model.paintSetup(); renderLeft(); } });
      entries.push({ id: 'material', label: t('details.material'), icon: 'material', children: materialChildren(b) });
      entries.push({ id: 'suppress', label: t(b.suppressed ? 'ctx.unsuppress' : 'ctx.suppress'), icon: 'suppress', run: () => change('op.edit', (pr) => { const x = pr.bodies.find((y) => y.id === b.id); x.suppressed = !x.suppressed; }, { geometry: true }) });
      entries.push({ id: 'duplicateHere', label: t('cmd.duplicateBody'), icon: 'copy', run: () => { select({ kind: 'body', id: b.id }); run('duplicateBody'); } });
      entries.push({ id: 'deleteHere', label: t('ctx.deleteBody', { name: b.name }), icon: 'trash', run: () => { select({ kind: 'body', id: b.id }); deleteSelection(); } });
    }
    const sys = activeSystem();
    if (sys) entries.push({ id: 'probeHere', label: t('ctx.probeHere'), icon: 'probe', run: () => addProbeAt(hit.point) });
    entries.push('addLight');
    if (sys) entries.push({ id: 'bcs', label: t('ctx.addCondition'), icon: 'bcForce', children: SYSTEMS[sys.type].bcs.filter((k) => BCS[k].target !== 'none').map((k) => ({ id: `custom:bcAt:${k}`, label: t(`bc.${k}`), icon: BCS[k].icon, run: () => { addCondition(k); const nb = activeSystem().bcs.at(-1); if (BCS[k].target.includes('faces')) facePicked({ face: hit.face, body: hit.body, sig: model.sigOf(hit.face, state.setupMesh?.info) }); else if (BCS[k].target === 'bodies') change('op.pickBody', () => { nb.bodies = [hit.body]; }); } })) });
    entries.push('-');
  }
  entries.push(sub('views'), 'zoomFit', 'perspective', sub('styles'), 'showGrid', 'showRulers');
  if (state.project.bodies.some((b) => b.hidden)) entries.push({ id: 'showAll', label: t('ctx.showAllBodies'), icon: 'eye', run: () => { for (const b of state.project.bodies) b.hidden = false; model.paintSetup(); model.rescale(); renderLeft(); } });
  entries.push('-', 'solve');
  return contextMenu(event, entries);
}

function schematicMenu(event) {
  return contextMenu(event, [sub('newSystem'), 'solveAll', '-', 'tabModel', 'tabData', 'tabStudy']);
}

function copyText(text) {
  native.clipboardWrite(text).then(() => notify('success', t('notice.copiedText'))).catch((error) => showError('error.unexpected', error));
}

function onContextMenu(event) {
  const target = event.target;
  if (target.closest('input, textarea, select')) return undefined;
  event.preventDefault();
  if (!state.project || state.showStart) return undefined;
  const block = target.closest('.sys-block');
  if (block) return systemMenu(block.dataset.system, anchorAt(event));
  const row = target.closest('[data-sel]');
  if (row) { const [kind, ...rest] = row.dataset.sel.split(':'); return outlineMenu(event, kind, rest.join(':') || null); }
  const tool = target.closest('[data-add-system]');
  if (tool) return toolboxMenu(event, tool.dataset.addSystem);
  if (target.closest('#left-panel')) return contextMenu(event, state.tab === 'project' ? [sub('newSystem'), '-', collapse('Left')] : [sub('newGeometry'), sub('newSystem'), '-', collapse('Left')]);
  if (target.closest('#right-panel')) return rightPanelMenu(event);
  if (target.closest('#bottom-panel')) return bottomPanelMenu(event);
  if (target.closest('#view-host')) {
    // A right drag pans the view: only a right click without moving opens the menu.
    if (rightDown && Math.hypot(event.clientX - rightDown.x, event.clientY - rightDown.y) > 4) return undefined;
    return viewMenu(event);
  }
  if (target.closest('.schematic')) return schematicMenu(event);
  return undefined;
}

// ───────────────────────── events

function bindEvents() {
  bindSteppers(root, (key, value) => onFieldStep(key, value));
  root.addEventListener('click', (event) => {
    const target = event.target;
    const menu = target.closest('[data-menu]');
    if (menu) return openMenubarMenu(menu.dataset.menu);
    if (target.closest('[data-home]')) return showStartPage(!state.showStart);
    const start = target.closest('[data-start]');
    if (start && !start.disabled) return onStartAction(start);
    const win = target.closest('[data-window]');
    if (win && desktop) { const id = win.dataset.window; if (id === 'minimize') appWindow.minimize(); else if (id === 'maximize') appWindow.toggleMaximize(); else appWindow.close(); return undefined; }
    const wsTab = target.closest('[data-ws-tab]');
    if (wsTab) return setTab(wsTab.dataset.wsTab);
    const tabScroll = target.closest('[data-tab-scroll]');
    if (tabScroll) { const items = tabScroll.parentElement.querySelector('.tab-strip-items'); items.scrollBy({ left: Number(tabScroll.dataset.tabScroll) * Math.max(120, items.clientWidth * 0.6), behavior: 'smooth' }); setTimeout(updateTabStrips, 350); return undefined; }
    const cmTab = target.closest('[data-cm-tab]');
    if (cmTab) { state.cmTab = cmTab.dataset.cmTab; return renderRibbon(); }
    if (target.closest('[data-left-tools-fold]')) { updateSettings({ leftToolsOpen: state.settings.leftToolsOpen === false }, { quiet: true }); return renderLeft(); }
    const eye = target.closest('[data-eye]');
    if (eye) { event.stopPropagation(); const b = state.project.bodies.find((x) => x.id === eye.dataset.eye); if (b) { b.hidden = !b.hidden; model.paintSetup(); if (model.shown?.kind === 'result') model.rescale(); renderLeft(); } return undefined; }
    const selRow = target.closest('[data-sel]');
    if (selRow) {
      const [kind, ...rest] = selRow.dataset.sel.split(':');
      return select({ kind, id: rest.join(':') || null });
    }
    const addSys = target.closest('[data-add-system]');
    if (addSys) return addSystemOf(addSys.dataset.addSystem);
    const sysMenu = target.closest('[data-system-menu]');
    if (sysMenu) { event.stopPropagation(); return systemMenu(sysMenu.dataset.systemMenu, anchorBelow(sysMenu)); }
    const cell = target.closest('.sys-cell');
    if (cell) {
      const sid = cell.dataset.system;
      activate(sid);
      const c = cell.dataset.cell;
      if (c === 'engineeringData') return setTab('data');
      state.tab = 'model';
      if (c === 'geometry') state.sel = { kind: 'geometry' };
      else if (c === 'model') state.sel = { kind: 'mesh', id: sid };
      else if (c === 'setup') state.sel = { kind: 'settings', id: sid };
      else if (c === 'solution') { state.sel = { kind: 'solution', id: sid }; if (systemById(sid).status !== 'solved') solve(systemById(sid)).catch(() => {}); }
      else if (c === 'results') { const s = systemById(sid); const items = resultItems(s, s.result); state.sel = items.length ? { kind: 'result', id: `${sid}:${items[0].key}` } : { kind: 'solution', id: sid }; }
      renderAll();
      return select(state.sel);
    }
    const block = target.closest('.sys-block');
    if (block) { activate(block.dataset.system); state.sel = { kind: 'system', id: block.dataset.system }; return renderAll(); }
    const follow = target.closest('[data-follow]');
    if (follow) return addSystemOf(follow.dataset.follow, activeSystem()?.id);
    const command = target.closest('[data-command]');
    if (command && !command.disabled && command.tagName !== 'INPUT') {
      const id = command.dataset.command;
      const anchored = ['newMenu', 'themeMenu', 'viewsMenu', 'openExample', 'units', 'bool:subtract', 'bool:union', 'bool:intersect'].includes(id);
      return run(id, { anchor: anchored ? anchorBelow(command.closest('.split-button') ?? command) : undefined });
    }
    const bottomTab = target.closest('[data-bottom-tab]');
    if (bottomTab) { state.bottomTab = bottomTab.dataset.bottomTab; return renderBottom(); }
    const bottomShow = target.closest('[data-bottom-show]');
    if (bottomShow) { state.bottomTab = bottomShow.dataset.bottomShow; return updateSettings({ showBottomPanel: true }); }
    if (target.closest('[data-bottom-clear]')) { state.log = []; return renderBottom(); }
    const chart = target.closest('[data-chart]');
    if (chart) { state.chartIndex = Number(chart.dataset.chart); return renderBottom(); }
    const mat = target.closest('[data-mat]');
    if (mat) { state.dataSel = mat.dataset.mat; renderLeft(); return renderTab(); }
    const addMat = target.closest('[data-add-mat]');
    if (addMat) { state.dataSel = addMat.dataset.addMat; change('op.addMaterial', (p) => ensureMaterial(p, addMat.dataset.addMat), { keepResults: true }); return undefined; }
    const studyParam = target.closest('[data-study-param]');
    if (studyParam) { root.querySelector('.param-table')?.scrollIntoView({ block: 'nearest' }); return undefined; }
    const matDel = target.closest('[data-mat-del]');
    if (matDel) {
      const mat = state.project.materials.find((m) => m.id === matDel.dataset.matDel);
      return confirmDelete('material', mat ? materialName(mat, lang()) : '').then((yes) => yes && change('op.delete', (p) => { p.materials = p.materials.filter((m) => m.id !== matDel.dataset.matDel); state.dataSel = null; }));
    }
    const matReset = target.closest('[data-mat-reset]');
    if (matReset) return change('op.edit', (p) => { const lib = MATERIALS.find((m) => m.id === matReset.dataset.matReset); const i = p.materials.findIndex((m) => m.id === matReset.dataset.matReset); if (lib && i >= 0) p.materials[i] = structuredClone(lib); });
    const goalDel = target.closest('[data-goal-del]');
    if (goalDel) return change('op.delete', (p) => { p.study.objectives = studyGoals(p.study, activeSystem()).filter((g) => g.id !== goalDel.dataset.goalDel); }, { keepResults: true });
    const conDel = target.closest('[data-con-del]');
    if (conDel) return change('op.delete', (p) => { p.study.constraints = (p.study.constraints ?? []).filter((c) => c.id !== conDel.dataset.conDel); }, { keepResults: true });
    const candVerify = target.closest('[data-cand-verify]');
    if (candVerify) return verifyCandidate(Number(candVerify.dataset.candVerify));
    const candApply = target.closest('[data-cand-apply]');
    if (candApply) return applyCandidate(Number(candApply.dataset.candApply));
    const paramDel = target.closest('[data-param-del]');
    if (paramDel) {
      const q = state.project.parameters.find((x) => x.id === paramDel.dataset.paramDel);
      return confirmDelete('parameter', q?.label ?? q?.path ?? '').then((yes) => yes && change('op.delete', (p) => { p.parameters = p.parameters.filter((x) => x.id !== paramDel.dataset.paramDel); p.study.rows = []; p.study.fit = null; }, { keepResults: true }));
    }
    const tAdd = target.closest('[data-table-add]');
    // A shell's plies: a new ply as thick as the last, turned 45° on (the list made when there is none).
    if (tAdd && tAdd.dataset.tableAdd.endsWith('.layup')) return change('op.edit', (p) => { const path = tAdd.dataset.tableAdd; let rows = pathGet(p, path); if (!Array.isArray(rows)) { rows = []; pathSet(p, path, rows); } const last = rows.at(-1); rows.push(last ? [last[0], ((last[1] + 45 + 90) % 180) - 90] : [0.25, 0]); }, { geometry: true });
    // A B-H curve: the next point at twice the field, a little more flux (from the origin when empty).
    if (tAdd && tAdd.dataset.tableAdd.endsWith('.bh')) return change('op.edit', (p) => { const path = tAdd.dataset.tableAdd; let rows = pathGet(p, path); if (!Array.isArray(rows)) { rows = [[0, 0]]; pathSet(p, path, rows); } const last = rows.at(-1); rows.push([last[0] > 0 ? last[0] * 2 : 100, last[1] + 0.1]); });
    if (tAdd) return change('op.edit', (p) => { const rows = pathGet(p, tAdd.dataset.tableAdd); const last = rows.at(-1) ?? [0, 0]; const first = rows[0] ?? [0, 0]; rows.push(tAdd.dataset.tableAdd.startsWith('bodies.') ? [(last[0] + first[0]) / 2, (last[1] + first[1]) / 2 + 5] : [last[0] * 1.5 || 1, last[1]]); }, { geometry: tAdd.dataset.tableAdd.startsWith('bodies.') });
    const tDel = target.closest('[data-table-del]');
    if (tDel) { const [path, i] = tDel.dataset.tableDel.split('|'); return change('op.edit', (p) => { const rows = pathGet(p, path); if (!path.startsWith('bodies.') || rows.length > 3) rows.splice(Number(i), 1); }, { geometry: path.startsWith('bodies.') }); }
    const opDel = target.closest('[data-op-del]');
    if (opDel) { const [bid, i] = opDel.dataset.opDel.split('|'); return removeBooleanOp(bid, Number(i)); }
    return undefined;
  });
  root.addEventListener('dblclick', (event) => {
    const block = event.target.closest('.sys-block');
    if (block && !event.target.closest('.sys-cell')) { activate(block.dataset.system); return setTab('model'); }
    return undefined;
  });
  root.addEventListener('contextmenu', onContextMenu);
  root.addEventListener('pointerdown', (event) => { if (event.button === 2) rightDown = { x: event.clientX, y: event.clientY }; }, true);
  // Start page sliders (speed, opacity): live while dragging; the number box beside follows.
  root.addEventListener('input', (event) => {
    const el = event.target;
    if (el.dataset?.bgRange === undefined) return;
    const v = Number(el.value);
    const box = el.parentElement.querySelector('.stepper-value');
    if (box) box.value = String(v);
    if (el.dataset.bgRange === '$bgSpeed') updateSettings({ animationSpeed: v }, { quiet: true });
    else { updateSettings({ startBgOpacity: v }, { quiet: true }); applyStartBgOpacity(); }
  });
  root.addEventListener('change', (event) => {
    const el = event.target;
    if (el.dataset.select !== undefined) return onSelect(el.dataset.select, el.value);
    if (el.dataset.toggleField !== undefined) return onToggle(el.dataset.toggleField, el.checked);
    if (el.dataset.text !== undefined) return onText(el.dataset.text, el.value);
    if (el.dataset.cell !== undefined) return onCell(el.dataset.cell, el.value);
    if (el.dataset.lightColor !== undefined) return change('op.edit', (p) => { const l = (p.lights ?? []).find((x) => x.id === el.dataset.lightColor); if (l) l.color = el.value; }, { keepResults: true });
    if (el.dataset.matColor !== undefined) return change('op.edit', (p) => { const m = p.materials.find((x) => x.id === el.dataset.matColor); if (m) m.color = el.value; }, { keepResults: true });
    if (el.dataset.bcBody !== undefined) { const bc = activeSystem()?.bcs.find((b) => b.id === state.sel.id); if (bc) change('op.pickBody', () => { bc.bodies = el.checked ? [...new Set([...bc.bodies, el.dataset.bcBody])] : bc.bodies.filter((b) => b !== el.dataset.bcBody); }); return undefined; }
    if (el.dataset.startToggle !== undefined) return updateSettings({ showStartPage: el.checked }, { quiet: true });
    return undefined;
  });
  root.addEventListener('pointerdown', (event) => {
    const split = event.target.closest('[data-split]');
    if (!split) return;
    const which = split.dataset.split;
    if ((which === 'left' && !state.settings.showLeftPanel) || (which === 'right' && !state.settings.showRightPanel)) return;
    const start = { x: event.clientX, y: event.clientY, left: state.settings.leftWidth, right: state.settings.rightWidth, bottom: state.settings.bottomHeight };
    if (which === 'tools') {
      // The left panel's tools against the outline below them (the outline keeps at least a few rows). The
      // height is the most the tools take: a tab with fewer tools takes only what it needs.
      const box = split.previousElementSibling;
      const panel = root.querySelector('#left-panel');
      const startH = box.getBoundingClientRect().height;
      return pointerDrag(event, {
        cursor: 'ns-resize',
        move: (e) => {
          const max = Math.max(TOOLS_MIN_HEIGHT, panel.getBoundingClientRect().height - 140);
          const h = Math.round(Math.max(TOOLS_MIN_HEIGHT, Math.min(max, startH + e.clientY - start.y)));
          box.style.maxHeight = `${h}px`;
          updateSettings({ leftToolsHeight: h }, { quiet: true });
        },
      });
    }
    pointerDrag(event, {
      cursor: which === 'bottom' ? 'ns-resize' : 'ew-resize',
      move: (e) => {
        if (which === 'left') updateSettings({ leftWidth: Math.max(240, Math.min(600, start.left + e.clientX - start.x)) }, { quiet: true });
        else if (which === 'right') updateSettings({ rightWidth: Math.max(300, Math.min(700, start.right - (e.clientX - start.x))) }, { quiet: true });
        else updateSettings({ bottomHeight: Math.max(90, Math.min(window.innerHeight * 0.6, start.bottom - (e.clientY - start.y))) }, { quiet: true });
        root.style.setProperty('--left-width', `${state.settings.leftWidth}px`);
        root.style.setProperty('--right-width', `${state.settings.rightWidth}px`);
        root.style.setProperty('--bottom-height', `${state.settings.bottomHeight}px`);
        model.view?.resize();
      },
      end: () => renderBottom(),
    });
  });
  if (desktop) {
    root.addEventListener('mousedown', (event) => {
      if (event.button !== 0 || !event.target.closest('[data-window-drag]')) return;
      if (event.detail === 2) appWindow.toggleMaximize(); else native.invoke('window_drag', {}).catch(() => appWindow.startDragging());
    });
    root.addEventListener('pointerdown', (event) => {
      if (!event.target.closest('[data-resize-grip]')) return;
      event.preventDefault();
      native.invoke('window_drag', { edge: 'bottomRight' }).catch(() => appWindow.startResizeDragging?.('SouthEast'));
    });
  }
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('resize', frameThrottle(() => { fitToolbar(); model.view?.resize(); updateTabStrips(); }));
  window.addEventListener('beforeunload', (event) => { if (!desktop && state.dirty) { event.preventDefault(); event.returnValue = ''; } });
  window.addEventListener('error', (event) => { if (/ResizeObserver/.test(String(event.message))) return; notify('error', String(event.message)); });
  window.addEventListener('unhandledrejection', (event) => notify('error', errorText(event.reason)));
}

function onKeyDown(event) {
  if (event.target.closest?.('input, textarea, select, [contenteditable]')) return;
  const key = `${event.ctrlKey || event.metaKey ? 'Ctrl+' : ''}${event.shiftKey ? 'Shift+' : ''}${event.key.length === 1 ? event.key.toUpperCase() : event.key}`;
  for (const [id, c] of Object.entries(commands)) {
    if (c.key && c.key.toUpperCase() === key.toUpperCase()) { event.preventDefault(); run(id); return; }
  }
  if (event.key === 'Escape' && state.animate) model.stopAnimation();
  if (event.key === 'Escape' && state.pickProbe) { state.pickProbe = false; renderToolbarState(); }
}

function bindPopupActions() {
  popups.on('report-error', (d) => showError(d.titleKey ?? 'error.unexpected', Object.assign(new Error(d.message), { stack: d.detail ?? '' }), d.context ?? ''));
  popups.on('open-recent', (d) => openRecent(d.path));
  popups.on('open-folder', (d) => openWithDialog(d.path));
  popups.on('choose-background', () => chooseBackground());
  popups.on('clear-background', () => removeBackground());
  popups.on('shuffle-background', () => shuffleBackground());
  popups.on('notice', (d) => notify(d.kind ?? 'info', d.text));
  popups.on('open-settings', (d) => popups.open('settings', { tab: d.tab ?? 'general', themeGroup: d.themeGroup }));
  popups.on('start-tutorial', () => openDocWindow('tutorial'));
  popups.on('show-start', () => showStartPage(true));
  popups.on('progress-cancel', (d) => popups.actions.get(`cancel:${d.op}`)?.());
  popups.on('copy-text', (d) => native.clipboardWrite(d.text).then(() => notify('success', t('notice.copiedText'))).catch(() => {}));
  // Settings changed in the settings window: read them back.
  window.addEventListener('storage', (event) => {
    // Recent files and folders edited in the settings or recent window.
    if (event.key === RECENT_KEY || event.key === RECENT_DIRS_KEY) {
      state.recent = loadRecent(globalThis.localStorage);
      state.recentDirs = loadRecentDirs(globalThis.localStorage);
      if (state.showStart) renderStartPage();
      return;
    }
    if (event.key !== STORAGE_KEY) return;
    const previous = state.settings;
    state.settings = loadSettings(globalThis.localStorage);
    applySettings(previous);
  });
}

// ───────────────────────── start-up

async function start() {
  renderShell();
  bindEvents();
  // Unit columns of the number inputs: as wide as each panel's longest unit.
  watchUnitWidths();
  bindPopupActions();
  await popups.init();
  state.info = await native.appInfo().catch(() => null);
  state.solver = await solverInfo().catch(() => null);
  document.title = `MySolidAnalyzer v${state.info?.version ?? VERSION}`;
  native.setBackendLanguage(state.settings.language);
  applySettings({});
  await loadBackground();
  if (desktop) {
    appWindow.onCloseRequested(async (event) => {
      if (state.quitting) return;
      event.preventDefault();
      if (await confirmReplace()) { state.quitting = true; await native.quitApp(); }
    });
    appWindow.onResized(async () => { const m = await appWindow.isMaximized().catch(() => false); if (m !== state.maximized) { state.maximized = m; renderMenubar(); } }).catch(() => {});
    getCurrentWebview().onDragDropEvent((event) => { if (event.payload.type === 'drop') openDropped((event.payload.paths ?? []).map((path) => ({ name: baseName(path), path }))); });
    // A serious error in the program's back end (a Rust panic): its message, where, and the log file.
    native.listen('fatal-error', (fatal) => {
      const error = new Error(fatal.message);
      error.stack = [`${t('error.location')}: ${fatal.location}`, `${t('error.thread')}: ${fatal.thread}`, fatal.log ? `${t('error.log')}: ${fatal.log}` : '', '', fatal.backtrace ?? ''].join('\n');
      showError('error.fatal', error, fatal.location);
    });
  } else {
    // Web: files dropped on the page.
    root.addEventListener('dragover', (event) => { if ([...(event.dataTransfer?.types ?? [])].includes('Files')) event.preventDefault(); });
    root.addEventListener('drop', (event) => {
      const files = [...(event.dataTransfer?.files ?? [])];
      if (!files.length) return;
      event.preventDefault();
      openDropped(files.map((file) => ({ name: file.name, file })));
    });
  }
  sessionOwner = (await native.instanceInfo().catch(() => ({ first: true }))).first !== false;
  for (const path of await native.startupFiles().catch(() => [])) await openPath(path);
  // Files given on the command line win; otherwise the last session, when asked for.
  if (!state.project) await restoreSession();
  state.showStart = !state.project;
  renderAll();
  setInterval(() => { if (state.settings.statusClock) renderStatus(); }, 30000);
  if (desktop) await appWindow.show();
  if (state.settings.showWelcome && state.showStart && !new URLSearchParams(location.search).has('nowelcome') && !globalThis.__MYSOLIDANALYZER_NO_WELCOME) {
    welcomeOpen = true;
    const r = await popups.open('welcome', {});
    welcomeOpen = false;
    if (r?.choice === 'tutorial') openDocWindow('tutorial');
    else if (r?.choice === 'sample') openSample('cantilever');
  }
  if (desktop) setTimeout(() => popups.prewarm('menu').then(() => popups.prewarm('progress', { warm: true })), 400);
}

// Test hook (E2E and smoke scripts).
window.__mysolidanalyzer = {
  state, commands, run, popups, t,
  get model() { return model; },
  actions: { deleteSelection, showStartPage, setBackgroundFromFile, removeBackground, shuffleBackground, openDropped, addLightNear, moveBody, openSample, importCadText, newProject, addSystemOf, addCondition, addTemplateBody, solve, select, setTab, change, undo, redo, saveProject, openContent, updateSettings, facePicked, runStudy, fitStudy, addParameter, addGoal, addConstraint, verifyCandidate, applyCandidate, parameterCandidates, meshActive, addProbeAt, addPathAt, addExpressionOf, addSizingOf, setSection, addBooleanOp, removeBooleanOp },
  menus: { MENUS, SUBMENUS: Object.fromEntries(Object.entries(SUBMENUS).map(([k, f]) => [k, f()])) },
};

start()
  .catch((error) => showError('error.unexpected', error, 'start'))
  .finally(() => { if (desktop) appWindow.show().then(() => appWindow.setFocus()).catch(() => {}); });

