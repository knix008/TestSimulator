// Operators on channels (selecting, grouping, muting, moving, baking …), on the frame ranges, and on markers.
import { autoHandles, evalFCurve } from './anim.js';
import { animRows, curveMeta, curveSelected, groupData, nlaRows, selectCurve, shownCurves, shownTargets, tidyMeta } from './animchannels.js';
import { SELECT, SELECT_MODES, dropCurve, hidden, insideRow } from './animops.js';
import { pickKey, resample } from './curvetools.js';
import { getObject, selectedObjects, setFrame } from './doc.js';
import { markerHolder, selectedMarkers, sortMarkers } from './markers.js';
import { nlaTracks, uniqueName } from './nla.js';
import { bool, choice, int, num, text } from './opprops.js';

const done = (any) => (any ? undefined : 'CANCELLED');
const refresh = (ctx) => { setFrame(ctx.doc, ctx.doc.frame); };
const quiet = { undo: false };

/** Moves the chosen of a list one place or all the way, runs of them together. Null when nothing moves. */
export function rearrange(list, chosen, direction) {
  const out = [...list];
  if (direction === 'TOP' || direction === 'BOTTOM') {
    const [a, b] = [out.filter(chosen), out.filter((x) => !chosen(x))];
    const next = direction === 'TOP' ? [...a, ...b] : [...b, ...a];
    return next.every((x, i) => x === list[i]) ? null : next;
  }
  const step = direction === 'UP' ? -1 : 1;
  let moved = false;
  for (let n = 0; n < out.length; n++) {
    const i = step < 0 ? n : out.length - 1 - n;
    const j = i + step;
    if (chosen(out[i]) && j >= 0 && j < out.length && !chosen(out[j])) { [out[i], out[j]] = [out[j], out[i]]; moved = true; }
  }
  return moved ? out : null;
}

const isOn = (r) => Boolean(r.type === 'curve' ? curveSelected(r.target.anim, r.path) : r.type === 'group' ? r.target.anim.groups?.[r.name]?.sel : r.type === 'track' ? r.track.sel : r.target.anim?.sel);
function turn(r, on) {
  const { anim } = r.target;
  if (r.type === 'curve') selectCurve(anim, r.path, on);
  else { const store = r.type === 'group' ? (on ? groupData(anim, r.name) : anim.groups?.[r.name]) : r.type === 'track' ? r.track : anim; if (store) { if (on) store.sel = true; else delete store.sel; } }
}
const FLAG = { PROTECT: 'lock', MUTE: 'mute' };
const readFlag = (r, f) => Boolean(r.type === 'curve' ? r.target.anim.meta?.[r.path]?.[f] : r.type === 'group' ? r.target.anim.groups?.[r.name]?.[f] : r.type === 'track' ? r.track[f] : f === 'lock' && r.target.anim?.locked);
function writeFlag(r, f, on) {
  const { anim } = r.target;
  const [store, key] = r.type === 'curve' ? [curveMeta(anim, r.path), f] : r.type === 'group' ? [groupData(anim, r.name), f] : r.type === 'track' ? [r.track, f] : [anim, 'locked'];
  if (!store) return;
  if (on) store[key] = true; else delete store[key];
  if (r.type === 'curve') tidyMeta(anim, r.path);
}

export function registerChannelOps(register) {
  // Which editor's rows are meant: the Dope Sheet's, the Graph Editor's or the NLA's.
  const AREA = hidden('area', 'DOPESHEET');
  const rowsOf = (ctx, p = {}, closed = true) => (p.area === 'NLA' ? nlaRows(ctx.doc) : animRows(ctx.doc, { graph: p.area === 'GRAPH', closed }));
  const everyRow = (ctx, p) => rowsOf(ctx, p, false).filter((r) => r.type !== 'action');
  const any = (ctx) => animRows(ctx.doc).length > 0 || nlaRows(ctx.doc).some((r) => r.type === 'track');
  const op = (id, en, ko, icon, exec, props = [], more = {}) => register({ id: `anim.${id}`, en, ko, icon, poll: any, props: [...props, AREA], exec, ...more });

  op('channels_select_all', 'Select All Channels', '채널 모두 선택', 'tool-select', (ctx, p) => {
    const rows = everyRow(ctx, p);
    const action = p.action === 'TOGGLE' ? (rows.some(isOn) ? 'DESELECT' : 'SELECT') : p.action;
    const next = rows.map((r) => action === 'SELECT' || (action === 'INVERT' && !isOn(r)));
    rows.forEach((r, i) => turn(r, next[i]));
  }, [choice('action', 'Action', '동작', 'TOGGLE', SELECT)], quiet);
  // ymin and ymax count rows from the top.
  op('channels_select_box', 'Box Select Channels', '채널 상자 선택', 'tool-box', (ctx, p) => {
    const [a, b] = [Math.min(p.ymin, p.ymax), Math.max(p.ymin, p.ymax)];
    if (!p.extend && !p.deselect) for (const r of everyRow(ctx, p)) turn(r, false);
    rowsOf(ctx, p).forEach((r, i) => { if (r.type !== 'action' && i + 1 > a && i < b) turn(r, !p.deselect); });
  }, [hidden('xmin', 0), hidden('xmax', 0), hidden('ymin', 0), hidden('ymax', 0), bool('deselect', 'Deselect', '빼기'), bool('extend', 'Extend', '더하기', true), hidden('wait_for_input', true)], quiet);

  const nameOfRow = (r) => ({ ref: r.ref, ...(r.path ? { path: r.path } : r.type === 'group' ? { group: r.name } : r.track ? { track: r.track.id } : {}) });
  const sameRow = (a, r) => { const n = nameOfRow(r); return a && a.ref === n.ref && a.path === n.path && a.group === n.group && a.track === n.track; };
  const click = (ctx, p) => {
    const rows = rowsOf(ctx, p);
    const at = p.row ?? rows.findIndex((r) => sameRow({ ref: p.ref ?? r.ref, path: p.path ?? undefined, group: p.group ?? undefined, track: p.track ?? undefined }, r));
    const row = rows[at];
    if (!row) return 'CANCELLED';
    if (p.extend_range) {
      const last = rows.findIndex((r) => sameRow(ctx.doc.animActive, r));
      const [a, b] = [Math.min(at, last < 0 ? at : last), Math.max(at, last)];
      for (const r of everyRow(ctx, p)) turn(r, false);
      rows.forEach((r, i) => { if (r.type !== 'action' && i >= a && i <= b) turn(r, true); });
      return undefined;
    }
    if (p.extend && !p.children_only) turn(row, !isOn(row)); else {
      for (const r of everyRow(ctx, p)) turn(r, false);
      if (!p.children_only || !row.paths) turn(row, true);
      // A group stands for its curves, a thing for everything of its own.
      if (row.type === 'group') for (const path of row.paths) selectCurve(row.target.anim, path);
      if (row.type === 'target') for (const r of everyRow(ctx, p)) if (r.target === row.target && r.type === 'curve') turn(r, true);
    }
    ctx.doc.animActive = nameOfRow(row);
    return undefined;
  };
  const WHERE = [hidden('row'), hidden('ref'), hidden('path'), hidden('group'), hidden('track')];
  const extend = bool('extend', 'Extend Select', '더하기');
  op('channels_click', 'Select Channel', '채널 선택', 'tool-select', click, [...WHERE, extend, bool('extend_range', 'Extend Range', '범위로'), bool('children_only', 'Select Children Only', '하위만')], quiet);
  register({ id: 'nla.channels_click', en: 'Select Track', ko: '트랙 선택', icon: 'tool-select', undo: false, props: [...WHERE, extend], exec: (ctx, p) => click(ctx, { ...p, area: 'NLA' }) });
  op('channel_select_keys', 'Select Channel Keyframes', '채널의 키 선택', 'tool-select', (ctx, p) => {
    const row = p.row != null ? rowsOf(ctx, p)[p.row] : everyRow(ctx, p).find((r) => (p.path ? r.path === p.path && (!p.ref || r.ref === p.ref) : sameRow(ctx.doc.animActive, r)));
    if (!row || row.type === 'track' || row.type === 'action') return 'CANCELLED';
    if (!p.extend) for (const c of shownCurves(ctx.doc, p.area === 'GRAPH')) for (const k of c.keys) pickKey(k, false);
    for (const c of insideRow(row)) for (const k of c.keys) pickKey(k);
    return undefined;
  }, [...WHERE, bool('extend', 'Extend', '더하기')], quiet);
  register({ id: 'anim.channels_select_filter', en: 'Filter Channels', ko: '채널 걸러 보기', icon: 'search', undo: false, props: [text('text', 'Name', '이름'), AREA], exec: (ctx, p) => { if (!p.text && ctx.focusChannelFilter) ctx.focusChannelFilter(); ctx.doc.animView = { ...ctx.doc.animView, text: p.text ?? '' }; } });

  const fold = (closed) => (ctx, p) => {
    const rows = everyRow(ctx, p).filter((r) => r.type === 'target' || r.type === 'group');
    let list = p.row != null ? [rowsOf(ctx, p)[p.row]].filter(Boolean) : p.all ? rows : rows.filter(isOn);
    // Folding up everything leaves the things themselves open, so that their groups can still be seen.
    if (closed && p.all && p.row == null && p.area !== 'NLA') list = list.filter((r) => r.type === 'group');
    for (const r of list) { const store = r.type === 'group' ? groupData(r.target.anim, r.name) : r.target.anim; if (!store) continue; if (closed) store.closed = true; else delete store.closed; }
    return done(list.length);
  };
  const all = bool('all', 'All', '모두', true);
  op('channels_collapse', 'Collapse Channels', '채널 접기', 'collapse', fold(true), [all, hidden('row')], quiet);
  op('channels_expand', 'Expand Channels', '채널 펼치기', 'down', fold(false), [all, hidden('row')], quiet);

  // ─────────────── switches
  const setting = (ctx, p) => {
    const f = FLAG[p.type];
    const list = (p.row != null ? [rowsOf(ctx, p)[p.row]].filter(Boolean) : everyRow(ctx, p).filter(isOn)).filter((r) => r.type !== 'target' || (f === 'lock' && r.target.anim));
    if (!list.length) return 'CANCELLED';
    const on = p.mode === 'ENABLE' ? true : p.mode === 'DISABLE' ? false : p.mode === 'TOGGLE' ? !list.some((r) => readFlag(r, f)) : null;
    for (const r of list) writeFlag(r, f, on ?? !readFlag(r, f));
    refresh(ctx);
    return undefined;
  };
  for (const [id, en, ko, icon, def] of [['channels_editable_toggle', 'Toggle Channel Editability', '채널 잠금 전환', 'lock', 'TOGGLE'], ['channels_setting_toggle', 'Toggle Channel Setting', '채널 설정 전환', 'lock', 'TOGGLE'], ['channels_setting_enable', 'Enable Channel Setting', '채널 설정 켜기', 'check', 'ENABLE'], ['channels_setting_disable', 'Disable Channel Setting', '채널 설정 끄기', 'close', 'DISABLE']]) {
    op(id, en, ko, icon, setting, [choice('mode', 'Mode', '방식', def, ['TOGGLE', 'DISABLE', 'ENABLE', 'INVERT']), choice('type', 'Type', '종류', 'PROTECT', ['PROTECT', 'MUTE']), hidden('row')]);
  }
  op('channels_delete', 'Delete Channels', '채널 삭제', 'delete', (ctx, p) => {
    let n = 0;
    for (const r of everyRow(ctx, p)) {
      if (r.type === 'curve' && isOn(r) && !r.lock) { dropCurve(r.target.anim, r.path); n++; }
      if (r.type === 'track' && isOn(r)) { dropTrack(r.target.anim, r.track); n++; }
    }
    if (n) refresh(ctx);
    return done(n);
  });

  // ─────────────── groups, order, names
  op('channels_group', 'Group Channels', '채널 묶기', 'group', (ctx, p) => {
    const rows = everyRow(ctx, p);
    const by = new Map();
    for (const r of rows) if (r.type === 'curve' && isOn(r)) by.set(r.target, [...(by.get(r.target) ?? []), r]);
    for (const [target, list] of by) {
      const name = uniqueName(rows.filter((r) => r.type === 'group' && r.target === target).map((r) => r.name), p.name || 'Group');
      for (const r of list) curveMeta(target.anim, r.path).group = name;
      groupData(target.anim, name).sel = true;
    }
    return done(by.size);
  }, [text('name', 'Name', '이름', 'New Group')]);
  op('channels_ungroup', 'Ungroup Channels', '채널 묶음 풀기', 'ungroup', (ctx, p) => {
    const list = everyRow(ctx, p).filter((r) => r.type === 'curve' && isOn(r) && r.group !== null);
    for (const r of list) curveMeta(r.target.anim, r.path).group = null;
    return done(list.length);
  });
  op('channels_move', 'Move Channels', '채널 옮기기', 'up', (ctx, p) => {
    let moved = false;
    if (p.area === 'NLA') {
      for (const { target: { anim } } of shownTargets(ctx.doc)) {
        const next = anim?.nlaTracks?.length ? rearrange([...nlaTracks(anim)].reverse(), (t) => Boolean(t.sel), p.direction) : null;
        if (next) { anim.nlaTracks = next.reverse(); moved = true; }
      }
      if (moved) refresh(ctx);
      return done(moved);
    }
    const rows = everyRow(ctx, p);
    for (const target of new Set(rows.map((r) => r.target))) {
      const { anim } = target;
      const groups = rows.filter((r) => r.type === 'group' && r.target === target);
      const byGroup = groups.some(isOn);
      const inner = (paths) => (byGroup ? paths : rearrange(paths, (path) => curveSelected(anim, path), p.direction) ?? paths);
      const order = (byGroup && rearrange(groups, isOn, p.direction)) || groups;
      const was = Object.keys(anim.fcurves);
      const next = [...order.flatMap((g) => inner(g.paths)), ...inner(was.filter((path) => !groups.some((g) => g.paths.includes(path))))];
      if (next.join('|') === was.join('|')) continue;
      anim.fcurves = Object.fromEntries(next.map((path) => [path, anim.fcurves[path]]));
      moved = true;
    }
    return done(moved);
  }, [choice('direction', 'Direction', '방향', 'DOWN', ['TOP', 'UP', 'DOWN', 'BOTTOM'])]);
  op('channels_rename', 'Rename Channel', '채널 이름 바꾸기', 'rename', (ctx, p) => {
    const row = p.row != null ? rowsOf(ctx, p)[p.row] : everyRow(ctx, p).find((r) => r.type !== 'curve' && isOn(r));
    const name = p.name?.trim();
    if (!row || !name) return 'CANCELLED';
    const { anim } = row.target;
    const free = (list, own) => uniqueName(list.filter((x) => x !== own).map((x) => x.name), name);
    if (row.type === 'track') row.track.name = free(anim.nlaTracks, row.track);
    else if (row.type === 'group') {
      const unique = uniqueName(everyRow(ctx, p).filter((r) => r.type === 'group' && r.target === row.target && r.name !== row.name).map((r) => r.name), name);
      if (unique === row.name) return 'CANCELLED';
      for (const path of row.paths) curveMeta(anim, path).group = unique;
      (anim.groups ??= {})[unique] = anim.groups[row.name] ?? {};
      delete anim.groups[row.name];
    } else if (row.type !== 'target') return 'CANCELLED';
    else if (row.kind === 'OBJECT') row.target.name = free(ctx.doc.objects, row.target);
    else if (row.kind === 'MATERIAL') row.target.name = free(ctx.doc.materials, row.target);
    else if (row.kind === 'DATA') row.target.name = name;
    else { const scene = row.kind === 'SCENE' && ctx.doc.scenes?.find((s) => s.id === ctx.doc.activeScene); if (!scene) return 'CANCELLED'; scene.name = free(ctx.doc.scenes, scene); }
    return undefined;
  }, [text('name', 'Name', '이름'), hidden('row')]);
  register({ id: 'anim.channels_clean_empty', en: 'Remove Empty Animation Data', ko: '빈 애니메이션 데이터 제거', icon: 'mod-decimate', exec: (ctx) => {
    let n = 0;
    for (const { target } of shownTargets(ctx.doc)) { const { anim } = target; if (anim && !Object.keys(anim.fcurves ?? {}).length && !anim.nla?.length && !anim.action && !target.drivers?.length) { delete target.anim; n++; } }
    return done(n);
  } });
  op('channels_bake', 'Bake Channels', '채널 굽기', 'keyframe', (ctx, p) => {
    const [from, to] = p.range && p.range[0] !== p.range[1] ? p.range : p.start !== p.end ? [p.start, p.end] : [ctx.doc.frameStart, ctx.doc.frameEnd];
    const list = shownCurves(ctx.doc, p.area === 'GRAPH').filter((c) => c.sel && !c.lock);
    for (const c of list) {
      const { anim } = c.target;
      const baked = resample({ from, to, step: p.step, interp: { BEZIER: 'BEZIER', LIN: 'LINEAR', CONST: 'CONSTANT' }[p.interpolation_type], read: (f) => evalFCurve(anim, c.path, f, { modifiers: p.bake_modifiers }) });
      for (const k of baked) pickKey(k);
      const kept = p.remove_outside_range ? [] : c.keys.filter((k) => k.f < from || k.f > to);
      if (p.bake_modifiers && anim.modifiers) delete anim.modifiers[c.path];
      if (anim.samples) delete anim.samples[c.path];
      anim.fcurves[c.path] = autoHandles([...kept, ...baked].sort((a, b) => a.f - b.f));
    }
    if (list.length) refresh(ctx);
    return done(list.length);
  }, [int('start', 'Start (0: the scene)', '시작 (0: 장면 범위)', 0), int('end', 'End', '끝', 0), hidden('range'), num('step', 'Subframe Step', '간격', 1, 0.01, undefined, 0.5), bool('remove_outside_range', 'Remove Outside Range', '범위 밖 키 삭제'), choice('interpolation_type', 'Interpolation Type', '보간 방식', 'BEZIER', ['BEZIER', 'LIN', 'CONST']), bool('bake_modifiers', 'Bake Modifiers', '모디파이어도 굽기', true)]);

  // ─────────────── frames and ranges
  register({ id: 'anim.change_frame', en: 'Change Frame', ko: '프레임 바꾸기', icon: 'ed-timeline', undo: false, props: [num('frame', 'Frame', '프레임', 0, undefined, undefined, 1), bool('snap', 'Snap to Seconds', '초 단위로 맞추기'), hidden('seq_solo_preview')], exec: (ctx, p) => { const fps = ctx.doc.fps || 24; setFrame(ctx.doc, Math.round(p.snap ? Math.round(p.frame / fps) * fps : p.frame)); } });
  register({ id: 'anim.previewrange_set', en: 'Set Preview Range', ko: '미리보기 범위 지정', icon: 'seq-range', props: [int('xmin', 'Start', '시작', 1), int('xmax', 'End', '끝', 250), hidden('ymin'), hidden('ymax'), hidden('wait_for_input', true)], exec: (ctx, p) => { ctx.doc.previewRange = [Math.round(Math.min(p.xmin, p.xmax)), Math.round(Math.max(p.xmin, p.xmax))]; } });
  register({ id: 'anim.previewrange_clear', en: 'Clear Preview Range', ko: '미리보기 범위 지우기', icon: 'close', poll: (ctx) => Boolean(ctx.doc.previewRange), exec: (ctx) => { ctx.doc.previewRange = null; } });
  const edge = (last) => ({ doc }) => {
    const f = Math.round(doc.frame);
    const [a, b] = doc.previewRange ?? [doc.frameStart, doc.frameEnd];
    const next = last ? [Math.min(a, f), f] : [f, Math.max(b, f)];
    if (doc.previewRange) doc.previewRange = next; else [doc.frameStart, doc.frameEnd] = next;
  };
  register({ id: 'anim.start_frame_set', en: 'Set Start Frame', ko: '현재를 시작 프레임으로', icon: 'first', exec: edge(false) });
  register({ id: 'anim.end_frame_set', en: 'Set End Frame', ko: '현재를 끝 프레임으로', icon: 'last', exec: edge(true) });
}

/** Takes a track away with its strips. */
export function dropTrack(anim, track) {
  anim.nla = (anim.nla ?? []).filter((s) => s.track !== track.id);
  anim.nlaTracks = anim.nlaTracks.filter((t) => t !== track);
}

export function registerMarkerOps(register) {
  // `local` means the markers the active action has of its own.
  const LOCAL = hidden('local', false);
  const held = (ctx) => [markerHolder(ctx.doc), markerHolder(ctx.doc, true)];
  const any = (ctx) => held(ctx).some((h) => h.markers.length > 0);
  const some = (ctx) => held(ctx).some((h) => selectedMarkers(h).length > 0);
  const pick = (m, on = true) => { if (on) m.sel = true; else delete m.sel; };
  const op = (id, en, ko, icon, poll, exec, props = [], more = {}) => register({ id: `marker.${id}`, en, ko, icon, poll, props: [...props, LOCAL], exec: (ctx, p) => exec(ctx, p, markerHolder(ctx.doc, p.local)), ...more });
  op('add', 'Add Marker', '마커 추가', 'marker', () => true, ({ doc }, p, h) => {
    for (const m of h.markers) pick(m, false);
    h.markers.push({ frame: doc.frame, name: `F_${String(doc.frame).padStart(2, '0')}`, sel: true });
    sortMarkers(h);
  }, [], { key: 'M' });
  op('select', 'Select Marker', '마커 선택', 'tool-select', any, ({ doc }, p, h) => {
    const list = h.markers;
    const hit = p.index != null ? list[p.index] : p.frame == null ? null : list.filter((m) => Math.abs(m.frame - p.frame) <= p.reach).sort((a, b) => Math.abs(a.frame - p.frame) - Math.abs(b.frame - p.frame))[0];
    if (!hit) return 'CANCELLED';
    const on = p.extend ? !hit.sel : true;
    for (const m of list) if (m.frame === hit.frame) pick(m, on); else if (!p.extend) pick(m, false);
    const cameras = p.camera ? list.filter((m) => m.frame === hit.frame && m.camera).map((m) => getObject(doc, m.camera)).filter(Boolean) : [];
    if (cameras.length) { doc.selected = [...new Set([...(p.extend ? doc.selected : []), ...cameras.map((o) => o.id)])]; doc.activeId = cameras[0].id; }
    return undefined;
  }, [hidden('frame'), hidden('index'), hidden('reach', 0.5), bool('extend', 'Extend', '더하기'), bool('camera', 'Camera', '카메라도 선택')], quiet);
  op('select_all', 'Select All Markers', '마커 모두 선택', 'tool-select', any, (ctx, p, h) => {
    const action = p.action === 'TOGGLE' ? (selectedMarkers(h).length ? 'DESELECT' : 'SELECT') : p.action;
    for (const m of h.markers) pick(m, action === 'SELECT' || (action === 'INVERT' && !m.sel));
  }, [choice('action', 'Action', '동작', 'TOGGLE', SELECT)], quiet);
  op('select_box', 'Box Select Markers', '마커 상자 선택', 'tool-box', any, (ctx, p, h) => {
    const [a, b] = [Math.min(p.xmin, p.xmax), Math.max(p.xmin, p.xmax)];
    for (const m of h.markers) { const inside = m.frame >= a && m.frame <= b; if (p.mode === 'SET') pick(m, inside); else if (inside) pick(m, p.mode === 'ADD'); }
  }, [hidden('xmin', 0), hidden('xmax', 0), hidden('ymin', 0), hidden('ymax', 0), hidden('wait_for_input', true), choice('mode', 'Mode', '방식', 'SET', SELECT_MODES), hidden('tweak')], quiet);
  op('select_leftright', 'Select Markers Before/After Current Frame', '현재 프레임 앞/뒤 마커 선택', 'tool-select', any, ({ doc }, p, h) => {
    for (const m of h.markers) if (p.mode === 'LEFT' ? m.frame <= doc.frame : m.frame >= doc.frame) pick(m); else if (!p.extend) pick(m, false);
  }, [choice('mode', 'Mode', '방식', 'LEFT', ['LEFT', 'RIGHT']), bool('extend', 'Extend Select', '더하기')], quiet);
  const frames = int('frames', 'Frames', '프레임', 0);
  op('move', 'Move Markers', '마커 이동', 'tool-move', some, (ctx, p, h) => { if (!p.frames) return 'CANCELLED'; for (const m of selectedMarkers(h)) m.frame += p.frames; sortMarkers(h); refresh(ctx); return undefined; }, [frames, hidden('tweak')]);
  op('duplicate', 'Duplicate Markers', '마커 복제', 'duplicate', some, (ctx, p, h) => { for (const m of selectedMarkers(h)) { h.markers.push({ ...m, frame: m.frame + p.frames }); pick(m, false); } sortMarkers(h); }, [frames]);
  op('delete', 'Delete Markers', '마커 삭제', 'delete', some, (ctx, p, h) => { h.markers = h.markers.filter((m) => !m.sel); refresh(ctx); }, [hidden('confirm', true)]);
  op('rename', 'Rename Marker', '마커 이름 바꾸기', 'rename', some, (ctx, p, h) => { const m = selectedMarkers(h)[0]; if (!m || !p.name) return 'CANCELLED'; m.name = p.name; return undefined; }, [text('name', 'Name', '이름', 'RenamedMarker')]);
  const cameraOf = (doc) => { const now = getObject(doc, doc.activeId); return now?.type === 'CAMERA' ? now : selectedObjects(doc).find((o) => o.type === 'CAMERA') ?? null; };
  op('camera_bind', 'Bind Camera to Markers', '카메라를 마커에 묶기', 'camera', (ctx) => Boolean(cameraOf(ctx.doc)), (ctx) => {
    const { doc } = ctx;
    const camera = cameraOf(doc);
    // A marker on this frame takes the camera; with none there one is made, and it is the only one selected.
    let here = doc.markers.filter((m) => m.frame === doc.frame);
    if (!here.length) {
      here = [{ frame: doc.frame, name: `F_${String(doc.frame).padStart(2, '0')}` }];
      doc.markers.push(...here);
      sortMarkers(doc);
      for (const m of doc.markers) pick(m, m === here[0]);
    }
    for (const m of here) m.camera = camera.id;
    refresh(ctx);
  });
  op('camera_unbind', 'Unbind Camera from Markers', '마커에서 카메라 풀기', 'camera', (ctx) => selectedMarkers(ctx.doc).some((m) => m.camera), (ctx) => { for (const m of selectedMarkers(ctx.doc)) delete m.camera; refresh(ctx); });
  const others = (doc) => (doc.scenes ?? []).filter((s) => s.id !== doc.activeScene);
  op('make_links_scene', 'Copy Markers to Scene', '마커를 다른 장면에 복사', 'scene', (ctx) => some(ctx) && others(ctx.doc).length > 0, ({ doc }, p) => {
    const scene = p.scene ? others(doc).find((s) => s.id === p.scene || s.name === p.scene) : others(doc)[0];
    if (!scene?.state) return 'CANCELLED';
    const list = (scene.state.markers ??= []);
    for (const m of selectedMarkers(doc)) list.push({ ...m });
    list.sort((a, b) => a.frame - b.frame);
    return undefined;
  }, [text('scene', 'Scene', '장면')]);
}
