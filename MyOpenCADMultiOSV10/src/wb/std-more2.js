// More common commands: look straight at a selected face, a demo spin of the live view, the raw settings
// editor, the toolbar list, panels floating over the 3D view, the dependency graph as a picture, expression
// actions, merging a project file, the macro folder and recent macros, What's this? help, the open-document
// list, aligning an object by point pairs, and variable sets (named values for expressions).
import { defineCommand } from './registry.js';
import { defineType, P } from '../core/types.js';
import { CadDocument } from '../core/document.js';
import { compose, matrixPlacement, normalizePlacement } from '../core/placement.js';
import { normalizeSettings } from '../domain/settings.js';
import { commandLabel, commandTipText, command } from './registry.js';
import { STD_MENUS } from './std.js';
import * as native from '../platform/native.js';

const hasDoc = (app) => app.hasDoc();
const hasSel = (app) => app.hasDoc() && app.selectedObjects().length > 0;
const hasView = (app) => app.hasDoc() && Boolean(app.viewport);
const tr = (app, ko, en) => (app.language() === 'ko' ? ko : en);
const C = (id, icon, ko, en, run, extra = {}) => defineCommand(id, { icon, ko, en, run, ...extra });
const desktop = () => Boolean(globalThis.__TAURI_INTERNALS__);

// ───────────────────────── align to selection, demo spin

C('view.alignToSelection', 'alignToSelection', '선택을 정면으로', 'Align to selection', (app) => {
  const vp = app.viewport; const doc = app.doc();
  const s = app.selection()[0];
  let normal = null;
  const m = /^Face(\d+)$/.exec(s?.sub ?? '');
  if (m) normal = vp.faceNormal(s.obj, Number(m[1]) - 1)?.normal ?? null;
  else if (doc.get(s?.obj)?.props?.Placement) {
    normal = matrixFrom(normalizePlacement(doc.get(s.obj).props.Placement)).normal;
  }
  if (!normal) { app.notify('info', tr(app, '면이나 배치가 있는 객체를 고르세요.', 'Select a face or an object with a placement.')); return null; }
  const up = Math.abs(normal[2]) > 0.95 ? [0, 1, 0] : [0, 0, 1];
  vp.setView(null, { frameOf: { normal, yDir: up }, fit: false });
  return normal;
}, { enabled: hasSel, tipKo: '고른 면(또는 객체의 배치 평면)을 똑바로 마주 보게 보기를 돌립니다.', tipEn: 'Turns the view to look straight at the selected face (or the object’s placement plane).' });

/** The local Z axis of a placement as { normal }. */
function matrixFrom(p) {
  const a = p.axis; const t = (p.angle * Math.PI) / 180; const c = Math.cos(t); const s = Math.sin(t); const k = 1 - c;
  const [x, y, z] = a;
  return { normal: [k * x * z + s * y, k * y * z - s * x, k * z * z + c] };
}

const demo = { frame: 0, on: false, speed: 30, axis: 'z' };
function stopDemo(app) {
  cancelAnimationFrame(demo.frame); demo.on = false;
  app.viewport?.canvas.removeEventListener('pointerdown', demo.stop);
  app.renderToolbarState?.();
}
async function demoMode(app) {
  if (demo.on) { stopDemo(app); return false; }
  const v = await app.form({ ko: '보기 돌리기', en: 'View turntable', icon: 'demoMode', fields: [
    { key: 'speed', kind: 'float', ko: '속도 (°/초)', en: 'Speed (°/s)', value: demo.speed, min: -360, max: 360 },
    { key: 'axis', kind: 'enum', ko: '축', en: 'Axis', value: demo.axis, options: [{ value: 'z', ko: '세계 Z (위)', en: 'World Z (up)' }, { value: 'screen', ko: '화면 세로', en: 'Screen vertical' }] },
    { key: 'note', kind: 'note', ko: '3D 보기를 누르거나 이 명령을 다시 실행하면 멈춥니다.', en: 'A click in the 3D view or this command again stops it.' },
  ] });
  if (!v) return false;
  demo.speed = Number(v.speed) || 30; demo.axis = v.axis;
  const vp = app.viewport;
  demo.on = true;
  demo.stop = () => stopDemo(app);
  vp.canvas.addEventListener('pointerdown', demo.stop, { once: true });
  let last = performance.now();
  const step = (now) => {
    if (!demo.on) return;
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    vp.spinStep(demo.axis === 'z' ? [0, 0, 1] : vp.up.toArray(), (demo.speed * dt * Math.PI) / 180);
    demo.frame = requestAnimationFrame(step);
  };
  demo.frame = requestAnimationFrame(step);
  app.renderToolbarState?.();
  return true;
}
C('view.demoMode', 'demoMode', '보기 돌리기(데모)', 'View turntable', (app) => demoMode(app), { enabled: hasView, checked: () => demo.on, tipKo: '모델을 정한 속도로 계속 돌려 보여 줍니다(전시·발표용).', tipEn: 'Keeps turning the model at a set speed (for shows and talks).' });

// ───────────────────────── settings editor, toolbars

C('std.paramEditor', 'paramEditor', '설정 값 편집기…', 'Parameter editor…', async (app) => {
  const current = app.settings();
  const v = await app.form({ ko: '설정 값 편집기', en: 'Parameter editor', icon: 'paramEditor', fields: [
    { key: 'note', kind: 'note', ko: '모든 설정 값을 그대로 고칩니다. 잘못된 값은 기본값으로 돌아갑니다.', en: 'Edits every setting as it is stored; values out of range go back to their defaults.' },
    { key: 'json', kind: 'json', rows: 24, ko: '설정', en: 'Settings', value: current },
  ] });
  if (!v || !v.json || typeof v.json !== 'object') return null;
  const next = normalizeSettings({ ...current, ...v.json }, current.language);
  app.updateSettings(next);
  return next;
}, { tipKo: '저장된 모든 설정 값을 한 화면에서 직접 고칩니다(고급).', tipEn: 'Edits every stored setting directly (advanced).' });

C('view.toolbars', 'toolbarsMenu', '도구 모음…', 'Toolbars…', async (app, ctx) => {
  const hidden = new Set(app.settings().hiddenToolbars ?? []);
  const handlers = {};
  const items = app.toolbarList().map((tb) => {
    const id = `custom:toolbar:${tb.id}`;
    handlers[id] = () => { if (hidden.has(tb.id)) hidden.delete(tb.id); else hidden.add(tb.id); app.updateSettings({ hiddenToolbars: [...hidden] }); app.renderToolbar(); };
    return { id, label: app.language() === 'ko' ? tb.ko : tb.en, icon: 'toolbarRow', checked: !hidden.has(tb.id) };
  });
  const el = document.querySelector('#toolbar');
  const r = el?.getBoundingClientRect() ?? { left: 40, bottom: 80 };
  const at = app.toScreen(ctx?.x ?? r.left + 40, ctx?.y ?? r.bottom);
  return app.showMenu(items, { x: at.x, y: at.y }, 'toolbars', { handlers, header: { icon: 'toolbarsMenu', title: tr(app, '보일 도구 모음', 'Toolbars to show') } });
}, { tipKo: '도구 모음을 하나씩 보이거나 감춥니다.', tipEn: 'Shows or hides each toolbar.' });

// ───────────────────────── panels over the 3D view

const overlay = (app) => ({ ...(app.settings().overlay ?? {}) });
const setOverlay = (app, patch) => { app.updateSettings({ overlay: { ...overlay(app), ...patch } }); setTimeout(() => app.viewport?.resize(), 50); };
/** The panel the pointer was last over (left, right, bottom or the toolbar = top). */
let lastPanel = 'left';
globalThis.document?.addEventListener('pointerover', (e) => {
  const t = e.target;
  if (t?.closest?.('#left-panel')) lastPanel = 'left';
  else if (t?.closest?.('#right-panel')) lastPanel = 'right';
  else if (t?.closest?.('#bottom-panel')) lastPanel = 'bottom';
  else if (t?.closest?.('#toolbar')) lastPanel = 'top';
}, { passive: true });

for (const [side, icon, ko, en] of [['left', 'overlayLeft', '왼쪽 패널 띄우기', 'Overlay left panel'], ['right', 'overlayRight', '오른쪽 패널 띄우기', 'Overlay right panel'], ['bottom', 'overlayBottom', '아래 패널 띄우기', 'Overlay bottom panel'], ['top', 'overlayTop', '도구 모음 띄우기', 'Overlay toolbar']]) {
  C(`dock.overlay.${side}`, icon, ko, en, (app) => setOverlay(app, { [side]: !overlay(app)[side] }), { checked: (app) => Boolean(overlay(app)[side]), tipKo: `${side === 'top' ? '도구 모음' : '패널'}을 3D 보기 위에 반투명하게 띄워 보기 공간을 넓힙니다.`, tipEn: `Floats the ${side === 'top' ? 'toolbar' : 'panel'} over the 3D view, see-through, so the view gets the room.` });
}
C('dock.overlayAll', 'overlayAll', '모든 패널 띄우기', 'Overlay all panels', (app) => { const o = overlay(app); const on = !(o.left && o.right && o.bottom); setOverlay(app, { left: on, right: on, bottom: on }); }, { checked: (app) => { const o = overlay(app); return Boolean(o.left && o.right && o.bottom); }, tipKo: '왼쪽·오른쪽·아래 패널을 한꺼번에 3D 보기 위로 띄우거나 되돌립니다.', tipEn: 'Floats the left, right and bottom panels over the 3D view at once, or docks them again.' });
C('dock.overlayToggle', 'overlayHere', '포인터 아래 패널 띄우기', 'Toggle overlay', (app) => setOverlay(app, { [lastPanel]: !overlay(app)[lastPanel] }), { key: 'F3', tipKo: '포인터가 마지막에 있던 패널을 띄우거나 되돌립니다.', tipEn: 'Floats or docks the panel the pointer was last over.' });
C('dock.transparent', 'overlayTransparent', '띄운 패널 투명', 'Transparent overlay', (app) => setOverlay(app, { transparent: !overlay(app).transparent }), { checked: (app) => Boolean(overlay(app).transparent), tipKo: '띄운 패널의 배경을 완전히 투명하게 합니다.', tipEn: 'Makes the background of the floating panels fully transparent.' });
C('dock.transparentAll', 'overlayTransparentAll', '모두 띄우고 투명하게', 'Transparent overlay for all', (app) => { const on = !overlay(app).transparent; setOverlay(app, { left: true, right: true, bottom: true, transparent: on }); }, { checked: (app) => { const o = overlay(app); return Boolean(o.left && o.right && o.bottom && o.transparent); }, tipKo: '모든 패널을 띄우고 배경을 투명하게 합니다.', tipEn: 'Floats every panel with a transparent background.' });
C('dock.mouseThrough', 'overlayMouseThrough', '띄운 패널 너머로 누르기', 'Bypass mouse events', (app) => setOverlay(app, { mouseThrough: !overlay(app).mouseThrough }), { key: 'Ctrl+Shift+T', checked: (app) => Boolean(overlay(app).mouseThrough), tipKo: '띄운 패널이 마우스를 받지 않고 그 밑의 3D 보기로 넘깁니다(다시 누르면 되돌림).', tipEn: 'The floating panels let the mouse through to the 3D view under them (again to undo).' });

// ───────────────────────── dependency graph as a picture

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The dependency graph of a document: Graphviz text and an SVG drawing (layers by depth, arrows to inputs). */
export function dependencyGraph(doc) {
  const objs = doc.list();
  const deps = new Map(objs.map((o) => [o.name, doc.dependencies(o)]));
  const depth = new Map();
  const depthOf = (n, seen = new Set()) => {
    if (depth.has(n)) return depth.get(n);
    if (seen.has(n)) return 0;
    seen.add(n);
    const d = Math.max(-1, ...(deps.get(n) ?? []).map((x) => depthOf(x, seen))) + 1;
    depth.set(n, d);
    return d;
  };
  for (const o of objs) depthOf(o.name);
  const dot = ['digraph G {', '  rankdir=BT;', '  node [shape=box, style=rounded, fontname="Segoe UI"];',
    ...objs.map((o) => `  "${o.name}" [label="${esc(o.label).replace(/&quot;/g, '\\"')}\\n${o.type}"];`),
    ...objs.flatMap((o) => (deps.get(o.name) ?? []).map((d) => `  "${o.name}" -> "${d}";`)), '}'].join('\n');
  const layers = [];
  for (const o of objs) (layers[depth.get(o.name)] ??= []).push(o);
  const W = 170; const H = 40; const GX = 30; const GY = 60;
  const width = Math.max(1, ...layers.map((l) => l.length)) * (W + GX) + GX;
  const height = layers.length * (H + GY) + GY;
  const pos = new Map();
  layers.forEach((layer, i) => layer.forEach((o, j) => pos.set(o.name, { x: GX + j * (W + GX) + ((width - GX - layer.length * (W + GX)) / 2), y: height - GY - (i + 1) * (H + GY) + GY })));
  const edges = objs.flatMap((o) => (deps.get(o.name) ?? []).filter((d) => pos.has(d)).map((d) => {
    const a = pos.get(o.name); const b = pos.get(d);
    return `<line x1="${a.x + W / 2}" y1="${a.y + H}" x2="${b.x + W / 2}" y2="${b.y}" stroke="#5b6472" stroke-width="1.4" marker-end="url(#arrow)"/>`;
  }));
  const nodes = objs.map((o) => { const p = pos.get(o.name); return `<g><rect x="${p.x}" y="${p.y}" width="${W}" height="${H}" rx="8" fill="#eef3fb" stroke="#2f6fed"/><text x="${p.x + W / 2}" y="${p.y + 17}" text-anchor="middle" font-size="13" font-family="Segoe UI, sans-serif">${esc(o.label)}</text><text x="${p.x + W / 2}" y="${p.y + 32}" text-anchor="middle" font-size="10" fill="#5b6472" font-family="Segoe UI, sans-serif">${esc(o.type)}</text></g>`; });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><defs><marker id="arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#5b6472"/></marker></defs><rect width="100%" height="100%" fill="#ffffff"/>${edges.join('')}${nodes.join('')}</svg>`;
  return { dot, svg, layers: layers.length };
}

C('tools.exportDepGraph', 'exportDepGraph', '의존 관계 그림 내보내기…', 'Export dependency graph…', async (app) => {
  const v = await app.form({ ko: '의존 관계 그림', en: 'Dependency graph', icon: 'exportDepGraph', fields: [{ key: 'format', kind: 'enum', ko: '형식', en: 'Format', value: 'svg', options: [{ value: 'svg', ko: 'SVG 그림', en: 'SVG picture' }, { value: 'dot', ko: 'Graphviz (DOT)', en: 'Graphviz (DOT)' }] }] });
  if (!v) return null;
  const g = dependencyGraph(app.doc());
  const base = (app.doc().label || 'document').replace(/[\\/:*?"<>|]+/g, '_');
  return v.format === 'dot' ? app.saveFile(`${base}-dependencies.dot`, g.dot, 'text/vnd.graphviz', 'dot') : app.saveFile(`${base}-dependencies.svg`, g.svg, 'image/svg+xml', 'svg');
}, { enabled: hasDoc, tipKo: '객체가 무엇으로 만들어지는지 보여 주는 의존 관계 그림을 SVG 나 Graphviz 로 저장합니다.', tipEn: 'Saves the graph of what each object is built from as SVG or Graphviz.' });

// ───────────────────────── expression actions

/** The expressions of objects: { objectName: { property: text } } (only objects that have some). */
export function collectExpressions(doc, names = null) {
  const out = {};
  for (const o of doc.list()) {
    if (names && !names.includes(o.name)) continue;
    if (o.expr && Object.keys(o.expr).length) out[o.name] = { ...o.expr };
  }
  return out;
}

/** Sets expressions onto the objects of the same name: → { set, skipped } (unknown objects are skipped). */
export function applyExpressions(doc, data) {
  let set = 0; const skipped = [];
  doc.transact('paste expressions', () => {
    for (const [name, exprs] of Object.entries(data ?? {})) {
      if (!doc.get(name)) { skipped.push(name); continue; }
      for (const [key, text] of Object.entries(exprs ?? {})) { try { doc.setExpression(name, key, text); set++; } catch { skipped.push(`${name}.${key}`); } }
    }
  });
  return { set, skipped };
}

const exprClip = { data: null };
async function copyExpressions(app, names) {
  const data = collectExpressions(app.doc(), names);
  exprClip.data = data;
  const n = Object.values(data).reduce((a, x) => a + Object.keys(x).length, 0);
  try { await navigator.clipboard?.writeText(JSON.stringify({ myopencadExpressions: data })); } catch { /* kept inside */ }
  app.notify('info', tr(app, `수식 ${n}개를 복사했습니다.`, `Copied ${n} expressions.`));
  return n;
}
C('expr.copySelected', 'exprCopySel', '고른 객체의 수식 복사', 'Copy selected expressions', (app) => copyExpressions(app, app.selectedObjects()), { enabled: hasSel, tipKo: '고른 객체에 걸린 수식을 모두 복사합니다.', tipEn: 'Copies every expression of the selected objects.' });
C('expr.copyAll', 'exprCopyAll', '문서의 수식 모두 복사', 'Copy document expressions', (app) => copyExpressions(app, null), { enabled: hasDoc, tipKo: '이 문서의 모든 수식을 복사합니다.', tipEn: 'Copies every expression of this document.' });
C('expr.paste', 'exprPaste', '수식 붙여넣기', 'Paste expressions', async (app) => {
  let data = exprClip.data;
  try { const t = await navigator.clipboard?.readText(); const j = JSON.parse(t); if (j?.myopencadExpressions) data = j.myopencadExpressions; } catch { /* the copy kept inside */ }
  if (!data) return null;
  const r = applyExpressions(app.doc(), data);
  app.scheduleRecompute(0);
  app.notify('info', tr(app, `수식 ${r.set}개를 넣었습니다${r.skipped.length ? ` (없는 객체 ${r.skipped.length}개 건너뜀)` : ''}.`, `Set ${r.set} expressions${r.skipped.length ? ` (${r.skipped.length} not found)` : ''}.`));
  return r;
}, { enabled: (app) => app.hasDoc() && Boolean(exprClip.data || navigator.clipboard), tipKo: '복사한 수식을 이름이 같은 객체에 넣습니다.', tipEn: 'Sets the copied expressions on the objects of the same name.' });
C('expr.export', 'exprExport', '수식 내보내기…', 'Export expressions…', (app) => app.saveFile(`${(app.doc().label || 'document').replace(/[\\/:*?"<>|]+/g, '_')}-expressions.json`, JSON.stringify({ myopencadExpressions: collectExpressions(app.doc()) }, null, 1), 'application/json', 'json'), { enabled: hasDoc, tipKo: '문서의 모든 수식을 JSON 파일로 저장합니다.', tipEn: 'Saves every expression of the document to a JSON file.' });
C('expr.import', 'exprImport', '수식 가져오기…', 'Import expressions…', async (app) => {
  const [f] = await app.openFilesWith({ accept: '.json' });
  if (!f) return null;
  let data;
  try { data = JSON.parse(f.text()).myopencadExpressions; } catch { data = null; }
  if (!data) { app.notify('error', tr(app, '수식 파일이 아닙니다.', 'Not an expressions file.')); return null; }
  const r = applyExpressions(app.doc(), data);
  app.scheduleRecompute(0);
  return r;
}, { enabled: hasDoc, tipKo: '수식 파일(JSON)의 수식을 이름이 같은 객체에 넣습니다.', tipEn: 'Sets the expressions of a file (JSON) on the objects of the same name.' });

// ───────────────────────── merge a project, macros

C('std.mergeProject', 'mergeProject', '문서 합치기…', 'Merge document…', async (app) => {
  const [f] = await app.openFilesWith({ accept: '.myocad,.json' });
  if (!f) return null;
  let src;
  try { src = CadDocument.fromJSON(JSON.parse(f.text()), { language: app.language() }); } catch { app.notify('error', tr(app, 'MyOpenCAD 문서 파일이 아닙니다.', 'Not a MyOpenCAD document.')); return null; }
  const objects = src.list().map((o) => JSON.parse(JSON.stringify({ name: o.name, type: o.type, label: o.label, props: o.props, view: o.view, expr: o.expr })));
  const rename = app.insertObjects(app.doc(), objects, 'merge');
  app.select([...rename.values()]);
  app.scheduleRecompute(0);
  app.notify('info', tr(app, `${f.name}의 객체 ${rename.size}개를 합쳤습니다(매개변수 그대로).`, `Merged ${rename.size} objects of ${f.name} (still parametric).`));
  return rename.size;
}, { enabled: hasDoc, tipKo: '다른 문서 파일의 모든 객체를 매개변수 그대로 이 문서에 넣습니다.', tipEn: 'Brings every object of another document file into this one, still parametric.' });

C('macro.openFolder', 'macroFolder', '매크로 폴더 열기', 'Open macros folder', async (app) => {
  const folder = app.settings().macroFolder;
  if (!desktop() || !folder) return app.python?.openMacroList();
  try { await native.openExternal(folder); } catch (error) { app.notify('error', String(error?.message ?? error)); }
  return folder;
}, { tipKo: '매크로 폴더를 파일 탐색기로 엽니다(웹 판은 매크로 목록).', tipEn: 'Opens the macro folder in the file manager (the web version shows the macro list).' });

C('macro.recent', 'macroRecent', '최근 매크로', 'Recent macros', (app, ctx) => {
  const list = app.settings().recentMacros ?? [];
  if (!list.length) { app.notify('info', tr(app, '최근에 실행한 매크로가 없습니다.', 'No macro has been run yet.')); return null; }
  const handlers = {};
  const items = list.map((p, i) => { const id = `custom:recentMacro:${i}`; handlers[id] = () => app.python?.runMacroPath(p); return { id, label: `${i + 1}  ${String(p).split(/[\\/]/).pop()}`, icon: /\.m?js$/i.test(p) ? 'code' : 'pyConsole' }; });
  const r = document.querySelector('#menubar')?.getBoundingClientRect() ?? { left: 200, bottom: 30 };
  const at = app.toScreen(ctx?.x ?? r.left + 200, ctx?.y ?? r.bottom);
  return app.showMenu(items, { x: at.x, y: at.y }, 'recentMacros', { handlers, header: { icon: 'macroRecent', title: tr(app, '최근 매크로', 'Recent macros') } });
}, { enabled: (app) => Boolean(app.settings().recentMacros?.length), tipKo: '최근에 실행한 매크로를 다시 실행합니다.', tipEn: 'Runs one of the macros run lately again.' });

// ───────────────────────── What's this?

function whatsThis(app) {
  document.documentElement.classList.add('whats-this');
  app.notify('info', tr(app, '도움말을 볼 단추나 화면을 누르세요 (Esc: 취소).', 'Click a button or an area to see its help (Esc cancels).'));
  return new Promise((resolve) => {
    const done = (value) => { document.documentElement.classList.remove('whats-this'); document.removeEventListener('click', onClick, true); document.removeEventListener('keydown', onKey, true); resolve(value); };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(null); } };
    const onClick = (e) => {
      e.preventDefault(); e.stopPropagation();
      const el = e.target.closest?.('[data-command], [title], [aria-label]');
      const id = el?.dataset?.command;
      const c = id ? command(id) : null;
      const text = c ? `${commandLabel(c, app.language())}${c.key ? `  (${c.key})` : ''}\n${commandTipText(c, app.language()) || ''}` : (el?.getAttribute('title') || el?.getAttribute('aria-label') || tr(app, '이 부분에는 따로 도움말이 없습니다.', 'No help for this part.'));
      app.notify('info', text);
      app.report(text.replace(/\n/g, ' — '), 'log');
      done({ id: id ?? null, text });
    };
    setTimeout(() => { document.addEventListener('click', onClick, true); document.addEventListener('keydown', onKey, true); }, 0);
  });
}
C('help.whatsThis', 'whatsThis', '이것은 무엇?', "What's this?", (app) => whatsThis(app), { key: 'Shift+F1', tipKo: '다음에 누르는 단추나 화면의 도움말을 보여 줍니다.', tipEn: 'Shows the help of the next button or area clicked.' });

// ───────────────────────── open documents

C('window.documents', 'docList', '열린 문서', 'Open documents', (app, ctx) => {
  const docs = app.openDocs();
  const handlers = {};
  const items = docs.map((d, i) => { const id = `custom:doc:${i}`; handlers[id] = () => app.activateDoc(d.doc); return { id, label: `${i + 1}  ${d.name}`, icon: 'docEntry', checked: d.active }; });
  const r = document.querySelector('#menubar')?.getBoundingClientRect() ?? { left: 300, bottom: 30 };
  const at = app.toScreen(ctx?.x ?? r.left + 300, ctx?.y ?? r.bottom);
  return app.showMenu(items, { x: at.x, y: at.y }, 'documents', { handlers, header: { icon: 'docList', title: tr(app, '열린 문서', 'Open documents') } });
}, { enabled: (app) => app.docCount() > 0, tipKo: '열린 문서 목록에서 하나를 골라 앞으로 가져옵니다.', tipEn: 'Brings one of the open documents to the front.' });
C('window.manage', 'docManage', '창 관리…', 'Windows…', async (app) => {
  const docs = app.openDocs();
  const v = await app.form({ ko: '창 관리', en: 'Windows', icon: 'docManage', fields: [
    { key: 'doc', kind: 'enum', ko: '문서', en: 'Document', value: String(docs.findIndex((d) => d.active)), options: docs.map((d, i) => ({ value: String(i), ko: d.name, en: d.name })) },
    { key: 'action', kind: 'enum', ko: '할 일', en: 'Action', value: 'activate', options: [{ value: 'activate', ko: '앞으로', en: 'Activate' }, { value: 'save', ko: '저장', en: 'Save' }, { value: 'close', ko: '닫기', en: 'Close' }] },
  ] });
  if (!v) return null;
  const d = docs[Number(v.doc)];
  if (!d) return null;
  app.activateDoc(d.doc);
  if (v.action === 'save') return app.save();
  if (v.action === 'close') return app.closeActive();
  return d.name;
}, { enabled: (app) => app.docCount() > 0, tipKo: '열린 문서를 골라 앞으로 가져오거나 저장하거나 닫습니다.', tipEn: 'Activates, saves or closes one of the open documents.' });

// ───────────────────────── alignment by point pairs

const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/** Largest eigenvector of a symmetric 4×4 matrix (Jacobi rotations). */
function topEigen4(A) {
  const a = A.map((r) => [...r]); const v = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]];
  for (let sweep = 0; sweep < 60; sweep++) {
    let off = 0;
    for (let p = 0; p < 4; p++) for (let q = p + 1; q < 4; q++) off += a[p][q] ** 2;
    if (off < 1e-22) break;
    for (let p = 0; p < 4; p++) for (let q = p + 1; q < 4; q++) {
      if (Math.abs(a[p][q]) < 1e-30) continue;
      const th = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
      const c = 1 / Math.sqrt(t * t + 1); const s = t * c;
      for (let k = 0; k < 4; k++) { const akp = a[k][p]; const akq = a[k][q]; a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq; }
      for (let k = 0; k < 4; k++) { const apk = a[p][k]; const aqk = a[q][k]; a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk; }
      for (let k = 0; k < 4; k++) { const vkp = v[k][p]; const vkq = v[k][q]; v[k][p] = c * vkp - s * vkq; v[k][q] = s * vkp + c * vkq; }
    }
  }
  let best = 0;
  for (let i = 1; i < 4; i++) if (a[i][i] > a[best][best]) best = i;
  return [v[0][best], v[1][best], v[2][best], v[3][best]];
}

/**
 * The rigid motion (rotation + translation, as a 4×4 row-major matrix) that best moves points `from` onto `to`
 * (Horn's quaternion method). One pair: a translation; two pairs: the line through them is matched as well.
 */
export function rigidFromPairs(from, to) {
  const n = Math.min(from.length, to.length);
  if (!n) return null;
  const mean = (ps) => ps.slice(0, n).reduce((s, p) => [s[0] + p[0] / n, s[1] + p[1] / n, s[2] + p[2] / n], [0, 0, 0]);
  const cf = mean(from); const ct = mean(to);
  let R = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  if (n >= 2) {
    const S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (let i = 0; i < n; i++) { const a = sub3(from[i], cf); const b = sub3(to[i], ct); for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) S[r][c] += a[r] * b[c]; }
    const [[xx, xy, xz], [yx, yy, yz], [zx, zy, zz]] = S;
    const N = [
      [xx + yy + zz, yz - zy, zx - xz, xy - yx],
      [yz - zy, xx - yy - zz, xy + yx, zx + xz],
      [zx - xz, xy + yx, -xx + yy - zz, yz + zy],
      [xy - yx, zx + xz, yz + zy, -xx - yy + zz],
    ];
    const [w, x, y, z] = topEigen4(N);
    R = [
      [w * w + x * x - y * y - z * z, 2 * (x * y - w * z), 2 * (x * z + w * y)],
      [2 * (x * y + w * z), w * w - x * x + y * y - z * z, 2 * (y * z - w * x)],
      [2 * (x * z - w * y), 2 * (y * z + w * x), w * w - x * x - y * y + z * z],
    ];
  }
  const rc = [0, 1, 2].map((r) => R[r][0] * cf[0] + R[r][1] * cf[1] + R[r][2] * cf[2]);
  const t = sub3(ct, rc);
  return [R[0][0], R[0][1], R[0][2], t[0], R[1][0], R[1][1], R[1][2], t[1], R[2][0], R[2][1], R[2][2], t[2], 0, 0, 0, 1];
}

C('tools.align', 'alignPairs', '점 짝으로 맞추기…', 'Alignment…', async (app) => {
  const doc = app.doc();
  const name = app.selectedObjects()[0];
  if (!doc.get(name)?.props?.Placement) { app.notify('info', tr(app, '옮길 객체(배치가 있는 것) 하나를 고르세요.', 'Select the one object to move (one with a placement).')); return null; }
  const v = await app.form({ ko: '점 짝으로 맞추기', en: 'Alignment', icon: 'alignPairs', fields: [
    { key: 'pairs', kind: 'int', ko: '점 짝 수', en: 'Point pairs', value: 3, min: 1, max: 6 },
    { key: 'note', kind: 'note', ko: '짝마다 옮길 객체의 점을 먼저, 그 점이 갈 다른 객체의 점을 다음에 누릅니다. 1짝은 옮기기, 2짝은 선 맞추기, 3짝 이상은 위치와 방향을 모두 맞춥니다.', en: 'For each pair, click the point on the object to move first, then the point on another object where it goes. One pair moves, two match a line, three or more match place and direction.' },
  ] });
  if (!v) return null;
  const n = Math.max(1, Math.min(6, Number(v.pairs) || 1));
  const from = []; const to = [];
  for (let i = 0; i < n; i++) {
    const a = await app.pickModelPoints(1, { objects: [name], message: tr(app, `${i + 1}번째 짝: 옮길 객체의 점을 누르세요 (Esc: 취소).`, `Pair ${i + 1}: click a point on the object to move (Esc cancels).`) });
    if (!a) return null;
    const b = await app.pickModelPoints(1, { objects: doc.list().map((o) => o.name).filter((x) => x !== name), message: tr(app, `${i + 1}번째 짝: 그 점이 갈 곳을 다른 객체에서 누르세요.`, `Pair ${i + 1}: click where it goes, on another object.`) });
    if (!b) return null;
    from.push(a[0].point); to.push(b[0].point);
  }
  const m = rigidFromPairs(from, to);
  const moved = compose(matrixPlacement(m), normalizePlacement(doc.get(name).props.Placement));
  app.transact('alignment', () => doc.setProp(name, 'Placement', moved));
  app.notify('info', tr(app, `${n}짝으로 맞췄습니다.`, `Aligned by ${n} pairs.`));
  return moved;
}, { enabled: (app) => app.selectedObjects().length === 1, tipKo: '고른 객체의 점들을 다른 객체의 점들에 맞춰 옮기고 돌립니다.', tipEn: 'Moves and turns the selected object so its picked points land on points of another object.' });

// ───────────────────────── variable sets

const VAR_KINDS = ['float', 'length', 'angle', 'int', 'bool', 'string'];
/** A variable set's value by name (expressions: VarSet.width). */
export function varSetValue(obj, name) {
  const v = (obj.props.Variables ?? []).find((x) => x.name === name);
  if (!v) return undefined;
  if (v.kind === 'bool') return Boolean(v.value);
  if (v.kind === 'string') return String(v.value ?? '');
  return Number(v.value) || 0;
}

defineType('app.varSet', {
  wb: 'part', icon: 'varSet', ko: '변수 모음', en: 'Variable set', base: 'VarSet', kind: 'data', placement: false,
  tipKo: '이름 붙은 값(길이·각도·수·참거짓·글)을 모아 두고 수식에서 VarSet.이름 으로 씁니다. 두 번 누르면 편집합니다.', tipEn: 'Named values (length, angle, number, true/false, text) used in expressions as VarSet.name; double click to edit.',
  props: [P('Variables', 'data', [], { group: 'Base', ko: '변수', en: 'Variables' })],
  resolve: (obj, rest) => (rest.length && typeof rest[0] === 'string' ? varSetValue(obj, rest[0]) : undefined),
  onOpen: (obj, app) => editVarSet(app, obj.name),
  build: () => ({}),
});

async function editVarSet(app, name) {
  const doc = app.doc(); const obj = doc.get(name);
  const vars = obj.props.Variables ?? [];
  const fields = vars.map((x, i) => ({ key: `v${i}`, kind: x.kind === 'bool' ? 'bool' : x.kind === 'string' ? 'string' : x.kind, ko: `${x.name}`, en: `${x.name}`, value: x.value }));
  const v = await app.form({ ko: '변수 모음', en: 'Variable set', icon: 'varSet', fields: [
    ...fields,
    { key: 'h', kind: 'heading', ko: '새 변수 (이름을 비우면 넣지 않음)', en: 'New variable (leave the name empty for none)' },
    { key: 'newName', kind: 'string', ko: '이름', en: 'Name', value: '' },
    { key: 'newKind', kind: 'enum', ko: '종류', en: 'Kind', value: 'length', options: VAR_KINDS },
    { key: 'newValue', kind: 'string', ko: '값', en: 'Value', value: '0' },
    { key: 'remove', kind: 'string', ko: '지울 변수 이름', en: 'Variable to delete', value: '' },
  ] });
  if (!v) return null;
  let next = vars.map((x, i) => ({ ...x, value: v[`v${i}`] ?? x.value }));
  const nn = String(v.newName ?? '').trim();
  if (nn) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(nn)) { app.notify('error', tr(app, '변수 이름은 영문자·숫자·_ 로 씁니다.', 'A variable name uses letters, digits and _.')); return null; }
    const raw = v.newValue;
    const value = v.newKind === 'bool' ? /^(1|true|yes|on)$/i.test(String(raw)) : v.newKind === 'string' ? String(raw) : Number(String(raw).replace(',', '.')) || 0;
    next = [...next.filter((x) => x.name !== nn), { name: nn, kind: v.newKind, value }];
  }
  if (v.remove) next = next.filter((x) => x.name !== String(v.remove).trim());
  app.transact('variables', () => doc.setProp(name, 'Variables', next));
  for (const o of doc.list()) if (Object.values(o.expr ?? {}).some((e) => e.includes(name) || e.includes(obj.label))) doc.touch(o.name);
  app.scheduleRecompute(0);
  return next;
}
C('std.varSet', 'varSet', '변수 모음', 'Variable set', async (app) => { const n = await app.create('app.varSet'); if (n) await editVarSet(app, n); return n; }, { enabled: hasDoc, tipKo: '수식에서 쓸 이름 붙은 값들을 모아 두는 객체를 만듭니다.', tipEn: 'Makes an object holding named values for expressions.' });

// ───────────────────────── menus

const menu = (id) => [...STD_MENUS.before, ...STD_MENUS.after].find((m) => m.id === id);
const after = (items, anchor, add) => { const i = items.indexOf(anchor); items.splice(i < 0 ? items.length : i + 1, 0, ...add); };
const subOf = (items, en) => items.find((x) => x?.sub?.en === en)?.sub.items;

after(menu('file').items, 'std.import', ['std.mergeProject']);
after(menu('edit').items, 'std.expression', [{ sub: { ko: '수식 동작', en: 'Expression actions', icon: 'exprCopyAll', items: ['expr.copySelected', 'expr.copyAll', 'expr.paste', '-', 'expr.export', 'expr.import'] } }]);
after(menu('edit').items, 'std.settings', ['std.paramEditor']);
subOf(menu('view').items, 'Standard views').push('-', 'view.alignToSelection');
after(menu('view').items, 'view.fullscreen', ['view.demoMode']);
after(menu('view').items, 'view.scaleBar', ['view.toolbars', { sub: { ko: '패널 띄우기', en: 'Overlay', icon: 'overlayAll', items: ['dock.overlayAll', 'dock.overlayToggle', '-', 'dock.overlay.left', 'dock.overlay.right', 'dock.overlay.bottom', 'dock.overlay.top', '-', 'dock.transparent', 'dock.transparentAll', 'dock.mouseThrough'] } }]);
after(menu('tools').items, 'tools.dependency', ['tools.exportDepGraph']);
after(menu('tools').items, 'tools.unitsCalc', ['tools.align']);
after(menu('tools').items, 'std.textDocument', ['std.varSet']);
after(menu('macro').items, 'macro.macros', ['macro.recent', 'macro.openFolder']);
after(menu('window').items, 'window.prev', ['-', 'window.documents', 'window.manage']);
after(menu('help').items, 'help.scripting', ['help.whatsThis']);
