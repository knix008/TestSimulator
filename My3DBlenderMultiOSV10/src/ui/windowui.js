// What the window offers beyond its editors: the hub that connects the parts (areas, workspaces, files, menus, eyedroppers, presets) with the program, what the
// operators of the core ask of the interface (ctx.*), and the keys of the window.
import { findBlock } from '../core/datablocks.js';
import { comboFromEvent } from '../core/keymap.js';
import { getOp, register } from '../core/ops.js';
import { registerScriptOps, executeLine, namesIn } from '../core/scriptops.js';
import { isTauri } from '../platform/native.js';
import { createQuads } from './quadview.js';
import { connectAreas, registerAreaOps, spaceKey, SPACES } from './areaui.js';
import { connectCalls, registerCallOps } from './callui.js';
import { connectEyedroppers, registerEyedropperOps } from './eyedropui.js';
import { connectCaches } from './cachefiles.js';
import { connectFiles, filesPage, registerFileOps } from './filesui.js';
import { getLanguage, t } from './i18n.js';
import { openMenu } from './menus.js';
import { registerTransferOps } from './transferui.js';
import { connectDialogs, registerDialogOps } from './windowdialogs.js';
import { registerPresetOps } from './windowprefs.js';
import { registerDocFiles } from './docfilesui.js';
import { registerKeymapOps } from './keymapui.js';
import { registerStudioLights } from './studiolights.js';
import { nameChoices } from './windownames.js';
import { connectWorkspaceBar, registerWorkspaceOps } from './wsbar.js';

export { themePage } from './windowprefs.js';
export { openKeymapWindow } from './keymapui.js';

/** Keys of the window: [operator, settings]. Those in the first list come before the editors', the others after. */
const FIRST = {
  F9: ['screen.redo_last'], F5: ['screen.region_flip'], 'Alt+F5': ['screen.region_flip'], F1: ['wm.doc_view_manual_ui_context'], 'Ctrl+Alt+Space': ['screen.screen_full_area', { use_hide_panels: true }], 'Ctrl+Alt+Q': ['screen.region_quadview'],
  'Ctrl+PageDown': ['screen.workspace_cycle'], 'Ctrl+PageUp': ['screen.workspace_cycle', { direction: 'PREV' }], 'Ctrl+Shift+Space': ['screen.animation_play', { reverse: true }], 'Shift+Space': ['wm.toolbar'],
  'Ctrl+Q': ['wm.quit_blender'], 'Ctrl+F2': ['wm.batch_rename'], 'Ctrl+Alt+Z': ['ed.undo_history'], 'Ctrl+Alt+S': ['wm.save_mainfile', { incremental: true }], 'Ctrl+Shift+O': ['wm.call_menu', { name: 'TOPBAR_MT_file_open_recent' }], 'Ctrl+,': ['screen.userpref_show'],
  F4: ['wm.call_menu', { name: 'TOPBAR_MT_file' }],
};
const LAST = {
  'Shift+R': ['screen.repeat_last'], Up: ['screen.keyframe_jump'], Down: ['screen.keyframe_jump', { next: false }], 'Shift+Right': ['screen.frame_jump', { end: true }], 'Shift+Left': ['screen.frame_jump', { end: false }], 'Shift+Up': ['screen.frame_offset', { delta: 10 }], 'Shift+Down': ['screen.frame_offset', { delta: -10 }],
  Esc: ['screen.animation_cancel'], F2: ['wm.call_panel', { name: 'TOPBAR_PT_name' }], 'Alt+W': ['wm.toolbar_fallback_pie'], F: ['wm.radial_control'], 'Shift+F': ['wm.radial_control', { data_path_primary: 'strength' }], 'Alt+Space': ['wm.toolbar_prompt'],
  '.': ['wm.call_menu_pie', { name: 'VIEW3D_MT_pivot_pie' }], ',': ['wm.call_menu_pie', { name: 'VIEW3D_MT_orientations_pie' }], '`': ['wm.call_menu_pie', { name: 'VIEW3D_MT_view_pie' }], 'Shift+S': ['wm.call_menu_pie', { name: 'VIEW3D_MT_snap_pie' }], 'Shift+O': ['wm.call_menu_pie', { name: 'VIEW3D_MT_proportional_editing_falloff_pie' }],
};

export function connectWindow(app, tools) {
  const { ctx, settings } = app;
  app.tools = tools;
  /** Said after the operator that says it is done, which clears the status bar. */
  app.say = (text, error = false) => queueMicrotask(() => app.status(text, error));
  connectAreas(app);
  connectWorkspaceBar(app);
  connectDialogs(app);
  connectCalls(app);
  connectEyedroppers(app);
  connectCaches(app);
  connectFiles(app);
  app.filesPage = (check, number) => filesPage(app, check, number);
  const s = app.screens;

  // ─────────────── what the operators of the core ask of the interface
  ctx.clipboard = { text: '', write(x) { this.text = x; navigator.clipboard?.writeText(x).catch(() => {}); }, read() { return navigator.clipboard?.readText ? navigator.clipboard.readText().catch(() => this.text) : this.text; } };
  ctx.notify = (op) => { if (op?.places) app.invalidateSelection(); else app.invalidate(); };
  ctx.status = (text) => app.say(text);
  ctx.korean = () => getLanguage() === 'ko';
  /** report(en, ko), or report(kind, en, ko) with INFO, WARNING or ERROR first. */
  // What scripts print when no script is running (handlers, timers, operators of add-ons) goes to the Info log.
  ctx.print ??= (line) => app.log(String(line), 'info');
  ctx.report = (...said) => { const [kind, en, ko] = said.length > 2 ? said : ['INFO', ...said]; app.log(t(en, ko), kind === 'ERROR' ? 'error' : 'report'); app.say(t(en, ko)); };
  ctx.completeName = (path, language) => namesIn(ctx, path, language);
  ctx.runConsoleLine ??= () => { executeLine(ctx); app.invalidate(); };
  ctx.afterScript = (text, r) => {
    for (const line of r.output) app.log(line, 'info');
    if (r.ok) { app.log(t(`Ran ${text.name}`, `${text.name} 실행 완료`), 'report'); app.say(t(`Ran ${text.name}`, `${text.name} 실행 완료`)); } else { app.log(`${text.name}: ${r.error}`, 'error'); app.say(r.error, true); }
  };
  Object.defineProperty(ctx, 'reports', { get: () => app.logLines, set: () => {}, configurable: true });
  Object.defineProperty(ctx, 'store', { get: () => settings, set: () => {}, configurable: true });
  ctx.saveStore = () => tools.saveSettings();
  ctx.replaceDocument = (text) => tools.replaceDocument(text);
  ctx.blockAt = () => { const x = app.hoverBlock; const item = x && findBlock(app.doc, x[0], x[1]); return item ? [x[0], item] : null; };
  ctx.openTextPath = () => { app.say(t('No text here has this name', '이 이름을 가진 텍스트가 없습니다'), true); return true; };
  ctx.showPropertiesTab = (context) => {
    const e = s.mounted.find((m) => m.type === 'properties');
    const tab = { SCENE: 'scene', RENDER: 'render', OUTPUT: 'output', VIEW_LAYER: 'viewlayer', WORLD: 'world', COLLECTION: 'collection', TEXTURE: 'texture', OBJECT: 'object', MODIFIER: 'modifiers', PARTICLES: 'particles', PHYSICS: 'physics', CONSTRAINT: 'constraints', DATA: 'data', BONE: 'data', MATERIAL: 'material' }[context];
    const button = e?.root.querySelector(`[data-testid="tab-${tab}"]`);
    if (!button) return false;
    button.click();
    return true;
  };
  const held = () => s.holderOf(s.active);
  const field = (o, key, options = null) => ({ get: () => o[key], set: (v) => { o[key] = v; }, options });
  ctx.spaceData = () => {
    const e = held();
    const state = e?.instance.api?.state ?? e?.area.state;
    if (!state) return null;
    if (e.type !== 'view3d') return { __spec: Object.fromEntries(Object.keys(state).filter((k) => typeof state[k] !== 'object').map((k) => [k, field(state, k)])) };
    const shading = { __spec: { type: { get: () => (state.shading === 'WIRE' ? 'WIREFRAME' : state.shading), set: (v) => { state.shading = v === 'WIREFRAME' ? 'WIRE' : v; }, options: ['WIREFRAME', 'SOLID', 'MATERIAL', 'RENDERED'] }, show_xray: field(state, 'xray') } };
    const overlay = { __spec: { show_floor: field(state, 'grid'), show_stats: field(state, 'stats'), show_wireframes: field(state, 'wire') } };
    return { __spec: { show_region_ui: field(state, 'sidebar'), show_region_toolbar: field(state, 'toolbar'), shading: { get: () => shading }, overlay: { get: () => overlay } } };
  };
  ctx.areaData = () => {
    const node = s.active;
    if (!node) return null;
    const kind = () => Object.keys(SPACES).find((k) => SPACES[k].includes(node.editor));
    return { __spec: { type: { get: kind, set: (v) => s.setEditor(node, SPACES[v][0]), options: Object.keys(SPACES) }, ui_type: { get: () => node.editor, set: (v) => s.setEditor(node, v), options: Object.keys(s.EDITORS) } } };
  };
  ctx.preferences = () => ({
    __spec: {
      view: { get: () => ({ __spec: { ui_scale: field(settings, 'uiScale'), language: field(settings, 'language', ['ko', 'en']), show_statistics: field(settings, 'showStats') } }) },
      edit: { get: () => ({ __spec: { undo_steps: field(settings, 'undoSteps') } }) },
      filepaths: { get: () => ({ __spec: { use_auto_save_temporary_files: field(settings, 'autoSave'), auto_save_time: field(settings, 'autoSaveMinutes'), recent_files: field(settings, 'recentCount') } }) },
    },
  });

  // ─────────────── keys
  app.windowKeys = (e, early) => {
    const space = early && spaceKey(e);
    if (space) { app.op('screen.space_type_set_or_cycle', { space_type: space }); return true; }
    const hit = (early ? FIRST : LAST)[comboFromEvent(e)];
    if (!hit) return false;
    // In a browser F5 reads the page again: Alt+F5 does it everywhere.
    if (e.key === 'F5' && !e.altKey && !isTauri) return false;
    const [id, props] = hit;
    if (!getOp(id) || !app.canRun(id)) return false;
    app.op(id, props ?? {});
    return true;
  };
  /** A list to pick from at the pointer. */
  app.askList = (heading, rows) => { openMenu([{ heading }, ...rows], app.pointer.x, app.pointer.y); return true; };
}

export function registerWindowUi(app) {
  registerScriptOps(register);
  registerAreaOps(app);
  createQuads(app);
  registerWorkspaceOps(app);
  registerDialogOps(app);
  registerCallOps(app);
  registerEyedropperOps(app);
  registerFileOps(app);
  registerTransferOps(app);
  registerPresetOps(app);
  registerKeymapOps(app);
  registerStudioLights(app);
  registerDocFiles(app);
  nameChoices();
}
