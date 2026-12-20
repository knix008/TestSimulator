// Operators of the window that need no screen: jumps in time, doing things again, the undo history, the list of reports, data-blocks by name, presets,
// and what is said about the program itself. The editors put what they show into ctx: ctx.reports, ctx.store (kept between runs).
import { ANAGLYPHS, defaultStereo, DISPLAYS, INTERLACES } from './views.js';
import { batchRename, renameTargets, RENAME_KINDS } from './batchrename.js';
import { blockName, findBlock, ID_KINDS, remapBlock } from './datablocks.js';
import { activeObject, deserialize, getMaterial, setFrame } from './doc.js';
import { keyFrames } from './anim.js';
import { toScene } from './animchannels.js';
import { contextValue, registerContextOps } from './contextops.js';
import { registerConsoleOps } from './consoleops.js';
import { registerCustomPropOps } from './customprops.js';
import { bool, choice, given, text as words } from './opprops.js';
import { registerPropertyButtonOps } from './propops.js';
import { registerSheetOps } from './sheetops.js';
import { clipboardOf, newText, registerTextOps } from './textbufferops.js';

/** Frames with keys on what is active: the object, its data, its shape keys, its materials, and the scene. */
export function activeKeyFrames(doc) {
  const o = activeObject(doc);
  const targets = [doc, o, o?.data, ...(o?.materials ?? []).map((id) => getMaterial(doc, id))].filter(Boolean);
  return [...new Set(targets.flatMap((x) => [...keyFrames(x)].map((f) => Math.round(toScene(x, f)))))].sort((a, b) => a - b);
}
const nextOf = (list, frame, next) => (next ? list.find((f) => f > frame) : [...list].reverse().find((f) => f < frame));

// ─────────────── reports: { text, kind ('info' | 'report' | 'warning' | 'error'), op?, props?, sel? }
const pyValue = (v) => (typeof v === 'boolean' ? (v ? 'True' : 'False') : v == null ? 'None' : Array.isArray(v) ? `(${v.map(pyValue).join(', ')}${v.length === 1 ? ',' : ''})` : typeof v === 'object' ? `{${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${pyValue(x)}`).join(', ')}}` : typeof v === 'string' ? `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'` : Number.isInteger(v) ? String(v) : String(Math.round(v * 1e6) / 1e6));
/** An operator and its settings as a script says them. */
export const pyCall = (id, props = {}) => `bpy.ops.${id}(${Object.entries(props).filter(([k]) => /^[A-Za-z_]\w*$/.test(k)).map(([k, v]) => `${k}=${pyValue(v)}`).join(', ')})`;
export const reportText = (r) => (r.op ? pyCall(r.op, r.props) : r.text);
export const reportsOf = (ctx) => (ctx.reports ??= []);

// ─────────────── presets: ctx.store.presets = { [operator]: { [name]: settings } }
const storeOf = (ctx) => (ctx.store ??= {});
export const presetsOf = (ctx, op) => storeOf(ctx).presets?.[op] ?? {};
const saved = (ctx) => ctx.saveStore?.();
/** What an operator's settings are now, without those that are only said by the interface. */
export function presetValues(getOp, id, props) {
  const op = getOp(id);
  return Object.fromEntries((op?.props ?? []).filter((p) => !p.hidden && props[p.name] !== undefined).map((p) => [p.name, structuredClone(props[p.name])]));
}

/** How much the parts of a document take, in characters of its file: [[name, count, size]]. */
export function memoryOf(doc) {
  const size = (x) => { let n = 0; const seen = new Set(); JSON.stringify(x, (k, v) => { if (k[0] === '_') return undefined; if (v && typeof v === 'object') { if (seen.has(v)) return undefined; seen.add(v); if (ArrayBuffer.isView(v)) { n += v.byteLength; return undefined; } } if (typeof v === 'number') n += 8; else if (typeof v === 'string') n += v.length; return v; }); return n; };
  const rows = Object.entries(ID_KINDS).flatMap(([kind, k]) => { if (kind === 'SCENE' || kind === 'COLLECTION') return []; const list = k.list(doc); if (!list.length) return []; return [[kind, list.length, list.reduce((sum, x) => sum + (k.data ? size(x.data) : kind === 'OBJECT' ? size({ ...x, data: null }) : size(x)), 0)]]; });
  return rows.sort((a, b) => b[2] - a[2]);
}
/** Texts in the document with half of a character in them, which no file can hold: how many, put right when `fix`. */
export function brokenStrings(doc, fix = true) {
  let n = 0;
  const seen = new Set();
  const bad = (s) => /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);
  const walk = (x) => {
    if (!x || typeof x !== 'object' || ArrayBuffer.isView(x) || seen.has(x)) return;
    seen.add(x);
    for (const [k, v] of Object.entries(x)) if (typeof v === 'string') { if (v.length < 1e6 && bad(v)) { n++; if (fix) x[k] = v.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '?'); } } else walk(v);
  };
  walk(doc);
  return n;
}
const PREVIEW_KINDS = { ALL: null, GEOMETRY: ['MESH', 'CURVE', 'SURFACE', 'TEXT', 'META', 'CURVES', 'POINTCLOUD', 'VOLUME', 'GPENCIL', 'ARMATURE', 'LATTICE'], SHADING: ['MATERIAL', 'LIGHT', 'WORLD', 'TEXTURE', 'IMAGE', 'NODETREE'], SCENE: ['SCENE'], COLLECTION: ['COLLECTION'], OBJECT: ['OBJECT'], MATERIAL: ['MATERIAL'], LIGHT: ['LIGHT'], WORLD: ['WORLD'], TEXTURE: ['TEXTURE'], IMAGE: ['IMAGE'] };

export function registerWindowOps(register, { run, getOp, allOps, adjustLast }) {
  registerTextOps(register);
  registerConsoleOps(register);
  registerSheetOps(register);
  registerContextOps(register);
  registerCustomPropOps(register);
  registerPropertyButtonOps(register);
  const op = (id, en, ko, icon, exec, props = [], more = {}) => register({ id, en, ko, icon, props, exec, ...more });
  const quiet = { undo: false };

  // ─────────────── time
  op('screen.keyframe_jump', 'Jump to Keyframe', '키프레임으로 이동', 'keyframe', (ctx, p) => { const f = nextOf(activeKeyFrames(ctx.doc), ctx.doc.frame, p.next); if (f === undefined) return 'CANCELLED'; setFrame(ctx.doc, f); return undefined; }, [bool('next', 'Next Keyframe', '다음 키프레임', true)], quiet);
  op('screen.marker_jump', 'Jump to Marker', '마커로 이동', 'marker', (ctx, p) => { const f = nextOf([...(ctx.doc.markers ?? [])].map((m) => m.frame).sort((a, b) => a - b), ctx.doc.frame, p.next); if (f === undefined) return 'CANCELLED'; setFrame(ctx.doc, f); return undefined; }, [bool('next', 'Next Marker', '다음 마커', true)], quiet);

  // ─────────────── a pair of pictures as one
  op('wm.set_stereo_3d', 'Set Stereo 3D', '스테레오 3D 표시 설정', 'stereo', (ctx, p) => {
    const m = ctx.doc.render.multiview;
    m.stereo = { ...defaultStereo(), ...m.stereo, display: p.display_mode, anaglyph: p.anaglyph_type, interlace: p.interlace_type, swap: p.use_interlace_swap, crosseyed: p.use_sidebyside_crosseyed };
    return undefined;
  }, [choice('display_mode', 'Display Mode', '표시 방식', 'ANAGLYPH', DISPLAYS), choice('anaglyph_type', 'Glasses', '안경', 'RED_CYAN', ANAGLYPHS), choice('interlace_type', 'Pattern', '무늬', 'ROW_INTERLEAVED', INTERLACES), bool('use_interlace_swap', 'Swap Left and Right', '좌우 바꾸기'), bool('use_sidebyside_crosseyed', 'Cross-Eyed', '교차 보기')], { poll: (ctx) => Boolean(ctx.doc.render.multiview?.enabled) });

  // ─────────────── again
  const again = (ctx, r) => { if (!r || !getOp(r.id)) return 'CANCELLED'; return run(ctx, r.id, structuredClone(r.props)) === 'CANCELLED' ? 'CANCELLED' : undefined; };
  op('screen.repeat_last', 'Repeat Last', '마지막 작업 반복', 'refresh', (ctx) => again(ctx, ctx.ran?.at(-1)), [], { ...quiet, key: 'Shift+R', poll: (ctx) => Boolean(ctx.ran?.length) });
  op('screen.repeat_history', 'Repeat History', '작업 기록에서 반복', 'history', (ctx, p) => { if (p.index < 0) return ctx.openRepeatHistory?.() ? undefined : 'CANCELLED'; return again(ctx, ctx.ran?.[ctx.ran.length - 1 - p.index]); }, [given('index', -1)], { ...quiet, poll: (ctx) => Boolean(ctx.ran?.length) });
  op('wm.operator_defaults', 'Restore Operator Defaults', '작업 기본값으로', 'reset', (ctx) => { const o = getOp(ctx.lastOp.id); const { props } = ctx.lastOp; adjustLast(ctx, Object.fromEntries(o.props.filter((p) => !p.hidden && p.name in props).map((p) => [p.name, typeof p.def === 'function' ? p.def() : structuredClone(p.def)]))); }, [], { ...quiet, poll: (ctx) => Boolean(ctx.lastOp) });
  const show = (ctx, moved) => { if (!moved) return 'CANCELLED'; if (ctx.showStep) ctx.showStep(); else ctx.doc = ctx.history.document(); ctx.lastOp = null; return undefined; };
  const recorded = (test) => ({ ...quiet, poll: (ctx) => Boolean(ctx.history) && test(ctx.history) });
  op('ed.undo', 'Undo', '실행 취소', 'undo', (ctx) => show(ctx, ctx.history.back()), [], { ...recorded((h) => h.canUndo), key: 'Ctrl+Z' });
  op('ed.redo', 'Redo', '다시 실행', 'redo', (ctx) => show(ctx, ctx.history.forth()), [], { ...recorded((h) => h.canRedo), key: 'Ctrl+Shift+Z' });
  op('ed.undo_redo', 'Undo and Redo', '취소하고 다시 실행', 'refresh', (ctx) => (ctx.history.back() ? show(ctx, ctx.history.forth()) : 'CANCELLED'), [], recorded((h) => h.canUndo));
  op('ed.undo_history', 'Undo History', '실행 취소 기록', 'history', (ctx, p) => { if (p.item < 0) return ctx.openUndoHistory?.() ? undefined : 'CANCELLED'; return show(ctx, ctx.history.go(p.item)); }, [given('item', -1)], { ...recorded((h) => h.canUndo || h.canRedo), key: 'Ctrl+Alt+Z' });
  op('ed.undo_push', 'Undo Push', '실행 취소 단계 넣기', 'add', (ctx, p) => (ctx.history.push(ctx.doc, p.message) ? undefined : 'CANCELLED'), [words('message', 'Undo Message', '단계 이름', 'Add an undo step')], recorded(() => true));

  // ─────────────── reports
  const reports = (id, en, ko, icon, exec, props = [], more = {}) => op(`info.${id}`, en, ko, icon, (ctx, p) => exec(reportsOf(ctx), p, ctx), props, { ...quiet, ...more });
  const some = { poll: (ctx) => reportsOf(ctx).some((r) => r.sel) };
  reports('select_pick', 'Select Report', '보고 선택', 'tool-select', (list, p) => { const r = list[p.report_index]; if (!r) return 'CANCELLED'; const was = r.sel; if (!p.extend) for (const x of list) delete x.sel; if (p.extend && was) delete r.sel; else r.sel = true; return undefined; }, [given('report_index', 0), given('extend', false)]);
  reports('select_all', '(De)select All', '모두 선택/해제', 'select-all', (list, p) => { const on = p.action === 'TOGGLE' ? !list.some((r) => r.sel) : p.action === 'SELECT'; for (const r of list) { if (p.action === 'INVERT' ? !r.sel : on) r.sel = true; else delete r.sel; } }, [choice('action', 'Action', '동작', 'SELECT', ['TOGGLE', 'SELECT', 'DESELECT', 'INVERT'])]);
  reports('select_box', 'Box Select', '상자 선택', 'tool-box', (list, p, ctx) => {
    const rows = ctx.reportRows?.(p.ymin, p.ymax) ?? list.map((_, i) => i).filter((i) => i >= p.ymin && i <= p.ymax);
    if (p.mode === 'SET') for (const r of list) delete r.sel;
    for (const i of rows) if (list[i]) { if (p.mode === 'SUB') delete list[i].sel; else list[i].sel = true; }
  }, [given('xmin', 0), given('xmax', 0), given('ymin', 0), given('ymax', 0), choice('mode', 'Mode', '방식', 'SET', ['SET', 'ADD', 'SUB'])]);
  reports('report_delete', 'Delete Reports', '보고 삭제', 'delete', (list) => { for (let i = list.length - 1; i >= 0; i--) if (list[i].sel) list.splice(i, 1); }, [], some);
  reports('report_copy', 'Copy Reports to Clipboard', '보고 복사', 'copy', (list, p, ctx) => { clipboardOf(ctx).write(list.filter((r) => r.sel).map(reportText).join('\n')); }, [], some);
  reports('report_replay', 'Replay Operators', '작업 다시 실행', 'run', (list, p, ctx) => { let n = 0; for (const r of list.filter((x) => x.sel && x.op)) { try { if (getOp(r.op) && run(ctx, r.op, structuredClone(r.props ?? {})) !== 'CANCELLED') n++; } catch (error) { list.push({ text: `${r.op}: ${error.message}`, kind: 'error' }); } } return n ? undefined : 'CANCELLED'; }, [], { poll: (ctx) => reportsOf(ctx).some((r) => r.sel && r.op) });

  // ─────────────── data-blocks
  const idOf = (ctx, p) => {
    if (p.kind) { const item = findBlock(ctx.doc, p.kind, p.id) ?? ID_KINDS[p.kind]?.list(ctx.doc).find((x) => blockName(p.kind, x) === p.id); return item ? [p.kind, item] : null; }
    const held = ctx.blockAt?.();
    if (held) return held;
    const o = activeObject(ctx.doc);
    return o ? ['OBJECT', o] : null;
  };
  const block = (id, en, ko, icon, exec, more = {}) => op(`ed.lib_id_${id}`, en, ko, icon, (ctx, p) => { const at = idOf(ctx, p); return at ? exec(ctx, ...at) : 'CANCELLED'; }, [given('kind', ''), given('id', '')], more);
  const holderOf = (kind, item) => (ID_KINDS[kind].data ? item.data : item);
  block('fake_user_toggle', 'Toggle Fake User', '가짜 사용자 전환', 'lock', (ctx, kind, item) => { const x = holderOf(kind, item); if (x.fakeUser) delete x.fakeUser; else x.fakeUser = true; });
  block('remove_preview', 'Remove Preview', '미리보기 제거', 'delete', (ctx, kind, item) => { const x = holderOf(kind, item); if (!x.preview) return 'CANCELLED'; delete x.preview; return undefined; });
  block('unlink', 'Unlink Data-Block', '데이터 블록 연결 끊기', 'seq-unlink', ({ doc }, kind, item) => {
    // From what is being worked on, not from the file.
    const o = activeObject(doc);
    if (kind === 'MATERIAL') { const i = o?.materials?.indexOf(item.id) ?? -1; if (i < 0) return 'CANCELLED'; o.materials[i] = null; return undefined; }
    if (kind === 'ACTION') { if (o?.anim?.action !== item.id) return 'CANCELLED'; o.anim = null; return undefined; }
    if (ID_KINDS[kind].data || ['OBJECT', 'WORLD', 'SCENE', 'COLLECTION'].includes(kind)) return 'CANCELLED';
    return remapBlock(doc, kind, item, null) ? undefined : 'CANCELLED';
  });
  op('wm.previews_clear', 'Clear Data-Block Previews', '데이터 블록 미리보기 지우기', 'clear', ({ doc }, p) => {
    const kinds = PREVIEW_KINDS[p.id_type] ?? Object.keys(ID_KINDS);
    let n = 0;
    for (const kind of kinds) for (const item of ID_KINDS[kind].list(doc)) { const x = holderOf(kind, item); if (x?.preview) { delete x.preview; n++; } }
    return n ? undefined : 'CANCELLED';
  }, [choice('id_type', 'Data-Block Type', '데이터 블록 종류', 'ALL', Object.keys(PREVIEW_KINDS))]);
  op('wm.batch_rename', 'Batch Rename', '한꺼번에 이름 바꾸기', 'rename', (ctx, p) => {
    if (!p.actions?.length) return ctx.openBatchRename?.(p) ? undefined : 'CANCELLED';
    const n = batchRename(ctx, p.data_type, p.data_source === 'ALL', p.actions);
    if (n < 0) throw new Error('The pattern to find cannot be read');
    ctx.report?.(`Renamed ${n} of ${renameTargets(ctx, p.data_type, p.data_source === 'ALL').length} names`, `이름 ${n}개를 바꿨습니다`);
    return n ? undefined : 'CANCELLED';
  }, [{ ...choice('data_type', 'Type', '종류', 'OBJECT', RENAME_KINDS), hidden: true }, { ...choice('data_source', 'Source', '대상', 'SELECT', ['SELECT', 'ALL']), hidden: true }, { name: 'actions', type: 'any', def: () => [], hidden: true }], { key: 'Ctrl+F2' });
  op('wm.blend_strings_utf8_validate', 'Validate Text Encoding', '글자 부호 검사', 'check', (ctx) => { const n = brokenStrings(ctx.doc); ctx.report?.(n ? `${n} texts had broken characters and were put right` : 'All texts are sound', n ? `깨진 글자가 있는 글 ${n}개를 고쳤습니다` : '모든 글이 정상입니다'); return n ? undefined : 'CANCELLED'; });
  op('wm.memory_statistics', 'Memory Statistics', '메모리 통계', 'scope', (ctx) => {
    const rows = memoryOf(ctx.doc);
    reportsOf(ctx).push(...rows.map(([kind, n, size]) => ({ text: `${kind}: ${n}, ${(size / 1024).toFixed(1)} KB`, kind: 'report' })));
    ctx.showMemory?.(rows);
  }, [], quiet);
  op('wm.operator_cheat_sheet', 'Operator Cheat Sheet', '작업 목록 만들기', 'ed-text', (ctx) => {
    const list = allOps().sort((a, b) => (a.id < b.id ? -1 : 1));
    newText(ctx.doc, { name: 'OperatorList.txt', body: `# ${list.length} Operators\n\n${list.map((o) => `${pyCall(o.id, Object.fromEntries((o.props ?? []).filter((p) => !p.hidden).map((p) => [p.name, typeof p.def === 'function' ? p.def() : p.def])))}\n    # ${o.en}`).join('\n')}\n` });
    ctx.report?.('The list is a text in the Text editor: OperatorList.txt', '텍스트 편집기에 OperatorList.txt 로 만들었습니다');
  });

  // ─────────────── presets
  const PRESET = [words('name', 'Name', '이름'), given('remove_active', false), given('remove_name', false)];
  op('wm.operator_preset_add', 'Operator Preset', '작업 프리셋', 'save', (ctx, p) => {
    const id = p.operator || ctx.lastOp?.id;
    if (!id || !getOp(id) || !p.name.trim()) return 'CANCELLED';
    const all = (storeOf(ctx).presets ??= {});
    if (p.remove_active || p.remove_name) { if (!all[id]?.[p.name]) return 'CANCELLED'; delete all[id][p.name]; if (!Object.keys(all[id]).length) delete all[id]; } else (all[id] ??= {})[p.name.trim()] = presetValues(getOp, id, p.values ?? (ctx.lastOp?.id === id ? ctx.lastOp.props : {}));
    saved(ctx);
    return undefined;
  }, [...PRESET, given('operator', ''), { name: 'values', type: 'any', def: null, hidden: true }], quiet);
  op('wm.operator_presets_cleanup', 'Clean Up Operator Presets', '작업 프리셋 정리', 'clear', (ctx, p) => {
    let n = 0;
    for (const [id, list] of Object.entries(storeOf(ctx).presets ?? {})) {
      if (p.operator && id !== p.operator) continue;
      const known = new Set((getOp(id)?.props ?? []).map((x) => x.name));
      for (const values of Object.values(list)) for (const k of Object.keys(values)) if (!known.has(k) || p.properties?.includes?.(k)) { delete values[k]; n++; }
    }
    if (n) saved(ctx);
    return n ? undefined : 'CANCELLED';
  }, [given('operator', ''), { name: 'properties', type: 'any', def: () => [], hidden: true }], quiet);
  op('script.execute_preset', 'Apply a Preset', '프리셋 적용', 'check', (ctx, p) => {
    const id = p.menu_idname || ctx.lastOp?.id;
    const values = presetsOf(ctx, id)[p.filepath];
    if (!values) return 'CANCELLED';
    if (ctx.lastOp?.id === id) { adjustLast(ctx, structuredClone(values)); return undefined; }
    return run(ctx, id, structuredClone(values)) === 'CANCELLED' ? 'CANCELLED' : undefined;
  }, [given('filepath', ''), given('menu_idname', '')], quiet);

  // ─────────────── lists by path
  const LIST = [{ ...words('list_path', 'List Path', '목록 경로'), hidden: true }, { ...words('active_index_path', 'Active Index Path', '활성 번호 경로'), hidden: true }];
  const listOp = (id, en, ko, icon, exec, props = []) => op(`uilist.entry_${id}`, en, ko, icon, (ctx, p) => {
    const list = contextValue(ctx, p.list_path)?.value;
    const at = p.active_index_path ? contextValue(ctx, p.active_index_path) : null;
    if (!Array.isArray(list)) return 'CANCELLED';
    const to = exec(list, at ? Number(at.value) || 0 : list.length - 1, p);
    if (to === null) return 'CANCELLED';
    if (at && !at.readOnly) at.set(to);
    return undefined;
  }, [...LIST, ...props]);
  listOp('add', 'Add Entry', '항목 추가', 'add', (list) => {
    const like = list.at(-1);
    const fresh = like && typeof like === 'object' ? structuredClone(like) : like ?? { name: 'Item' };
    if (fresh && typeof fresh === 'object' && 'name' in fresh) { let name = fresh.name; for (let i = 1; list.some((x) => x.name === name); i++) name = `${String(fresh.name).replace(/\.\d{3}$/, '')}.${String(i).padStart(3, '0')}`; fresh.name = name; }
    list.push(fresh);
    return list.length - 1;
  });
  listOp('remove', 'Remove Selected Entry', '선택한 항목 제거', 'remove', (list, i) => { if (!list.length || !(i in list)) return null; list.splice(i, 1); return Math.max(0, Math.min(i, list.length - 1)); });
  listOp('move', 'Move Entry', '항목 옮기기', 'move4', (list, i, p) => { if (list.length < 2 || !(i in list)) return null; const to = (i + (p.direction === 'UP' ? -1 : 1) + list.length) % list.length; list.splice(to, 0, list.splice(i, 1)[0]); return to; }, [choice('direction', 'Direction', '방향', 'UP', ['UP', 'DOWN'])]);
}
