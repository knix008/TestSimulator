// The operators of the Video Sequence Editor. They work on the strips picked (strip.sel) in the meta strip that is open (sequence.inside), at the playhead.
import { newId, setFrame } from './doc.js';
import { insertKey } from './anim.js';
import { upgradeStrip } from './stripcomp.js';
import { SEQ_MODIFIERS, createSeqModifier } from './stripmods.js';
import { STRIP_MODIFIERS, createStripModifier } from './stripfx.js';
import { STRIP_TAGS, activeStrip, addFades, clearFades, clearOffsets, copyStrips, deleteSources, followInputs, insertGap, isLocked, liftStrips, movedAlong, pasteStrips, removeGaps, removeStrips, rippleDelete, selectStrips, selectedStrips, setEnd, setStart, settleOverlap, slipStrip, splitStrips, swapWith } from './stripedit.js';
import { HANDLE_FRAMES, clearKeys, pickedKeys, selectAllStrips, selectAt, selectChain, selectGrouped, selectHandles, selectInBox, selectLess, selectMore, selectSide, selectSideOfFrame, stripAtPoint } from './stripselect.js';
import { registerStripAdding } from './stripadd.js';
import { registerStripTyping } from './striptyping.js';
import { addEffect, addStrip, addTransition, inputsOf, isEffect, makeMeta, metaFrame, newStrip, separateMeta, stripEnd, switchCamera } from './sequencer.js';
import { addFreeze, addRetimeKey, addRetimeTransition, contentTime, deleteRetimeKey, ensureRetime, moveRetimeKey, resetRetime, setSegmentSpeed } from './striptime.js';

export const sequenceOf = (doc) => (doc.sequence ??= { strips: [], channels: 8 });
/** The meta strips that are open, outermost first. */
export function openMetas(doc) {
  const path = [];
  let at = sequenceOf(doc);
  for (const id of at.inside ?? []) { const s = at.strips.find((x) => x.id === id && x.type === 'META'); if (!s) break; path.push(s); at = s; }
  return path;
}
/** What the timeline shows. */
export const openSequence = (doc) => openMetas(doc).at(-1) ?? sequenceOf(doc);
/** A frame of the scene in the time of what is open, and back. */
export const innerFrame = (doc, frame = doc.frame) => openMetas(doc).reduce((f, s) => metaFrame(s, f), frame);
export const outerFrame = (doc, frame) => Math.round(openMetas(doc).reduceRight((f, s) => (f - (s.origin ?? 0) - (s.offset ?? 0)) / (s.speed ?? 1) + s.start, frame));

/** Makes an older strip one of the new kind, in its place; nothing about its picture changes. */
export function modernize(s) { if (s.v !== 2) Object.assign(s, upgradeStrip(s)); return s; }

let clipboard = [];

export const STRIP_EFFECTS = ['CROSS', 'GAMMA_CROSS', 'WIPE', 'ADD', 'SUBTRACT', 'MULTIPLY', 'ALPHA_OVER', 'ALPHA_UNDER', 'OVER_DROP', 'COLORMIX', 'GLOW', 'TRANSFORM', 'SPEED', 'GAUSSIAN_BLUR'];
const ONE_INPUT = new Set(['GLOW', 'TRANSFORM', 'SPEED', 'GAUSSIAN_BLUR']);
/** The kinds that make a picture of nothing, or of whatever lies below. */
export const ZERO_INPUT = new Set(['COLOR', 'TEXT', 'ADJUSTMENT', 'MULTICAM']);

const FLAT_EQ = '0,0.5 1,0.5';
export const SOUND_MODIFIERS = { SOUND_EQUALIZER: { en: 'Equalizer', ko: '이퀄라이저', curves: 'EQ', props: { eq: { def: FLAT_EQ } } } };
/** The stretches (Hz) an equalizer with more than one graph is split into. */
export const EQ_BANDS = { DOUBLE: [[30, 2000], [2000, 20000]], TRIPLE: [[30, 1000], [1000, 5000], [5000, 20000]] };
/** The kinds of modifiers a strip can be given; the last few of a picture are this program's own. */
export const modifierKinds = (s) => (s.type === 'SOUND' ? SOUND_MODIFIERS : { ...SEQ_MODIFIERS, ...Object.fromEntries(['HUE_SATURATION', 'BLUR', 'SHARPEN', 'GLOW'].map((k) => [k, STRIP_MODIFIERS[k]])) });
export function newModifier(type) {
  if (SOUND_MODIFIERS[type]) return { type, v: 2, mute: false, eq: SOUND_MODIFIERS[type].props.eq.def };
  return SEQ_MODIFIERS[type] ? createSeqModifier(type) : createStripModifier(type);
}
/** What a modifier is called: its own name, or its kind with a number where there are more of them. */
export function modifierName(s, i) {
  const m = s.modifiers[i];
  if (m.name) return m.name;
  const before = s.modifiers.slice(0, i).filter((x) => x.type === m.type && !x.name).length;
  return `${modifierSpec(m).en}${before ? `.${String(before).padStart(3, '0')}` : ''}`;
}
export const modifierSpec = (m) => (m.v === 2 ? SEQ_MODIFIERS[m.type] ?? SOUND_MODIFIERS[m.type] : STRIP_MODIFIERS[m.type]);

export function registerSequencerOps(register) {
  const seqOf = (ctx) => openSequence(ctx.doc);
  const now = (ctx) => innerFrame(ctx.doc);
  const picked = (ctx) => selectedStrips(seqOf(ctx));
  const free = (ctx) => picked(ctx).filter((s) => !isLocked(seqOf(ctx), s));
  const some = (ctx) => picked(ctx).length > 0;
  const any = (ctx) => seqOf(ctx).strips.length > 0;
  const actOf = (ctx) => activeStrip(seqOf(ctx)) ?? picked(ctx)[0] ?? null;
  const int = (name, en, ko, def, min, max) => ({ name, en, ko, type: 'int', def, min, max, step: 1 });
  const num = (name, en, ko, def, min, max, step = 0.1) => ({ name, en, ko, type: 'number', def, min, max, step });
  const bool = (name, en, ko, def = false) => ({ name, en, ko, type: 'bool', def });
  const choice = (name, en, ko, def, options) => ({ name, en, ko, type: 'enum', def, options });
  const hidden = (name, def = null) => ({ name, type: 'string', def, hidden: true });
  const op = (id, en, ko, icon, poll, exec, props = [], more = {}) => register({ id: `sequencer.${id}`, en, ko, icon, poll, props, exec, ...more });
  const each = (list, fn) => { let n = 0; for (const s of list) if (fn(s) !== false) n++; return n ? undefined : 'CANCELLED'; };
  const quiet = { undo: false };

  // ─────────────── selecting
  const done = (good) => (good ? undefined : 'CANCELLED');
  op('select_all', 'Select All Strips', '모든 스트립 선택', 'tool-select', any, (ctx, p) => { clearKeys(seqOf(ctx)); selectAllStrips(seqOf(ctx), p.action); }, [choice('action', 'Action', '동작', 'TOGGLE', ['TOGGLE', 'SELECT', 'DESELECT', 'INVERT'])], quiet);
  op('select_more', 'Select More Strips', '스트립 더 선택', 'tool-select', some, (ctx) => done(selectMore(seqOf(ctx))), [], quiet);
  op('select_less', 'Select Fewer Strips', '스트립 덜 선택', 'tool-select', some, (ctx) => done(selectLess(seqOf(ctx))), [], quiet);
  op('select_linked', 'Select Touching Strips', '맞닿은 스트립 선택', 'tool-select', some, (ctx) => done(selectChain(seqOf(ctx), picked(ctx))), [], quiet);
  const ignore = bool('ignore_connections', 'Ignore Connections', '연결 무시');
  // Where a pointer is: the strip by name, or a frame and a channel with how many frames from its end still mean its handle.
  const AT = [hidden('frame'), hidden('channel'), hidden('reach', HANDLE_FRAMES), hidden('strip'), hidden('handle')];
  const spot = (ctx, p) => (p.strip ? { strip: seqOf(ctx).strips.find((s) => s.id === p.strip || s.name === p.strip) ?? null, side: p.handle ? p.handle[0] : null, frame: p.frame ?? now(ctx) } : { ...stripAtPoint(seqOf(ctx), { frame: p.frame ?? now(ctx), channel: p.channel ?? 0, reach: p.reach }), frame: p.frame ?? now(ctx) });
  op('select', 'Select Strip', '스트립 선택', 'tool-select', any, (ctx, p) => { clearKeys(seqOf(ctx)); return done(selectAt(seqOf(ctx), spot(ctx, p), p, now(ctx))); }, [...AT, bool('extend', 'Extend', '더하기'), bool('deselect', 'Deselect', '빼기'), bool('toggle', 'Toggle', '뒤집기'), bool('deselect_all', 'Deselect on Nothing', '빈 곳이면 해제'), bool('linked_handle', 'Linked Handle', '맞닿은 핸들도'), bool('linked_time', 'Linked Time', '같은 시간의 핸들도'), bool('side_of_frame', 'Side of Frame', '재생 헤드 한쪽'), ignore], quiet);
  op('select_handle', 'Select Strip Handle', '스트립 핸들만 선택', 'tool-select', any, (ctx, p) => { const at = spot(ctx, p); return done(at.side && !isEffect(at.strip) && selectAt(seqOf(ctx), at, p, now(ctx))); }, [...AT, ignore], quiet);
  op('select_linked_pick', 'Select Touching Strips at a Point', '가리킨 스트립과 맞닿은 것 선택', 'tool-select', any, (ctx, p) => { const { strip } = spot(ctx, p); return done(strip && selectChain(seqOf(ctx), [strip], p.extend)); }, [...AT, bool('extend', 'Extend', '더하기')], quiet);
  op('select_box', 'Box Select Strips', '스트립 상자 선택', 'tool-box', any, (ctx, p) => done(selectInBox(seqOf(ctx), { x0: p.xmin, x1: p.xmax, y0: p.ymin, y1: p.ymax }, { mode: p.mode, handles: p.include_handles, alone: p.ignore_connections, reach: p.reach })), [num('xmin', 'First Frame', '첫 프레임', 0, -1e6, 1e6, 1), num('xmax', 'Last Frame', '끝 프레임', 0, -1e6, 1e6, 1), num('ymin', 'Lowest Channel', '맨 아래 채널', 0, 0, 129, 1), num('ymax', 'Highest Channel', '맨 위 채널', 0, 0, 129, 1), choice('mode', 'Mode', '방식', 'SET', ['SET', 'ADD', 'SUB']), bool('include_handles', 'Select Handles', '핸들 선택'), ignore, num('reach', 'Handle Size', '핸들 폭', HANDLE_FRAMES, 0, 1e6, 1)], quiet);
  op('select_side', 'Select Strips to the Side', '옆쪽 스트립 선택', 'tool-select', some, (ctx, p) => done(selectSide(seqOf(ctx), p.side, p.frame)), [choice('side', 'Side', '쪽', 'BOTH', ['MOUSE', 'LEFT', 'RIGHT', 'BOTH', 'NO_CHANGE']), hidden('frame')], quiet);
  op('select_side_of_frame', 'Select Side of Frame', '재생 헤드 한쪽 선택', 'tool-select', any, (ctx, p) => { selectSideOfFrame(seqOf(ctx), p.side, now(ctx), p.extend); }, [bool('extend', 'Extend', '더하기'), choice('side', 'Side', '쪽', 'LEFT', ['LEFT', 'RIGHT', 'CURRENT'])], quiet);
  op('select_grouped', 'Select Grouped Strips', '묶음으로 선택', 'group', (ctx) => Boolean(actOf(ctx)), (ctx, p) => done(selectGrouped(seqOf(ctx), actOf(ctx), p.type, { extend: p.extend, sameChannel: p.use_active_channel })), [choice('type', 'Type', '같은 것', 'TYPE', ['TYPE', 'TYPE_BASIC', 'TYPE_EFFECT', 'DATA', 'EFFECT', 'EFFECT_LINK', 'OVERLAP', 'CHANNEL']), bool('extend', 'Extend', '더하기'), bool('use_active_channel', 'Same Channel', '같은 채널만')], quiet);
  op('select_handles', 'Select Strip Handles', '스트립 핸들 선택', 'seq-handles', some, (ctx, p) => done(selectHandles(seqOf(ctx), p.side)), [choice('side', 'Side', '쪽', 'BOTH', ['LEFT', 'RIGHT', 'BOTH', 'LEFT_NEIGHBOR', 'RIGHT_NEIGHBOR', 'BOTH_NEIGHBORS'])], quiet);

  // ─────────────── taking apart and out
  op('split', 'Split Strips', '스트립 나누기', 'tool-knife', any, (ctx, p) => {
    const seq = seqOf(ctx);
    const at = p.frame ?? now(ctx);
    const under = (s) => at > s.start && at < stripEnd(s);
    const all = p.ignore_selection || p.use_cursor_position || !some(ctx);
    const list = all ? seq.strips.filter((s) => under(s) && (!p.use_cursor_position || !p.channel || s.channel === p.channel)) : picked(ctx).filter(under);
    return splitStrips(seq, list, at, { type: p.type, side: p.side, alone: p.ignore_connections, keep: p.ignore_selection }).length ? undefined : 'CANCELLED';
  }, [hidden('frame'), int('channel', 'Channel', '채널', 0, 0, 128), choice('type', 'Type', '종류', 'SOFT', ['SOFT', 'HARD']), bool('use_cursor_position', 'Use Cursor Position', '가리킨 채널만'), choice('side', 'Keep Selected', '선택 유지', 'MOUSE', ['MOUSE', 'LEFT', 'RIGHT', 'BOTH', 'NO_CHANGE']), bool('ignore_selection', 'Ignore Selection', '선택 무시'), ignore], { key: 'K' });
  op('delete', 'Delete Strips', '스트립 삭제', 'delete', (ctx) => some(ctx) || pickedKeys(seqOf(ctx)).length > 0, (ctx, p) => {
    const seq = seqOf(ctx);
    // Picked retiming keys go first, the strips stay.
    const keys = pickedKeys(seq);
    if (keys.length) return each(keys.reverse().filter((k) => !isLocked(seq, k.strip)), (k) => deleteRetimeKey(k.strip, k.index));
    const gone = free(ctx);
    if (!gone.length) return 'CANCELLED';
    removeStrips(seq, gone);
    if (p.delete_data) deleteSources(ctx.doc, gone);
    return undefined;
  }, [bool('delete_data', 'Delete Data', '원본 데이터도 삭제')]);
  op('ripple_delete', 'Ripple Delete', '지우고 당기기', 'seq-ripple', some, (ctx) => (free(ctx).length && rippleDelete(seqOf(ctx), free(ctx)) ? undefined : 'CANCELLED'));
  op('copy', 'Copy Strips', '스트립 복사', 'copy', some, (ctx) => { clipboard = copyStrips(seqOf(ctx), picked(ctx)); return clipboard.length ? undefined : 'CANCELLED'; }, [], quiet);
  op('paste', 'Paste Strips', '스트립 붙여넣기', 'paste', () => clipboard.length > 0, (ctx, p) => (pasteStrips(seqOf(ctx), clipboard, p.keep_offset ? null : now(ctx), { mode: p.insert ? 'EXPAND' : null }).length ? undefined : 'CANCELLED'), [bool('keep_offset', 'Keep Offset', '원래 시간에'), bool('insert', 'Push the Rest', '뒤를 밀어내고 넣기')]);
  /** Copies of the picked strips, moved on; returns them. */
  const copies = (ctx, frames, channels = 0) => {
    const seq = seqOf(ctx);
    const list = movedAlong(seq, picked(ctx));
    if (!list.length) return [];
    const data = copyStrips(seq, list);
    const up = Math.max(channels, 1 - Math.min(...data.map((s) => s.channel)));
    for (const s of data) s.channel = Math.min(128, s.channel + up);
    return pasteStrips(seq, data, Math.min(...list.map((s) => s.start)) + frames);
  };
  const AWAY = [int('frames', 'Frames', '프레임', 0, -100000, 100000), int('channels', 'Channels', '채널', 0, -128, 128)];
  op('duplicate', 'Duplicate Strips', '스트립 복제', 'duplicate', some, (ctx, p) => done(copies(ctx, p.offset).length), [int('offset', 'Offset', '간격', 0, -100000, 100000)]);
  op('duplicate_move', 'Duplicate and Move Strips', '스트립 복제해 옮기기', 'duplicate', some, (ctx, p) => done(copies(ctx, p.frames, p.channels).length), AWAY);
  op('preview_duplicate_move', 'Duplicate and Move on the Picture', '화면에서 복제해 옮기기', 'duplicate', some, (ctx, p) => {
    const made = copies(ctx, 0);
    for (const s of made) { s.x = (s.x ?? 0) + p.x / ctx.doc.render.width; s.y = (s.y ?? 0) + p.y / ctx.doc.render.height; }
    return done(made.length);
  }, [num('x', 'X (px)', 'X (px)', 0, -100000, 100000, 1), num('y', 'Y (px)', 'Y (px)', 0, -100000, 100000, 1)]);

  // ─────────────── on the timeline
  op('move', 'Move Strips', '스트립 옮기기', 'tool-move', some, (ctx, p) => {
    const seq = seqOf(ctx);
    const list = movedAlong(seq, free(ctx));
    if (!list.length || (!p.frames && !p.channels)) return 'CANCELLED';
    const up = Math.max(p.channels, 1 - Math.min(...list.map((s) => s.channel)));
    for (const s of list) { s.start += p.frames; s.channel = Math.min(128, s.channel + up); }
    settleOverlap(seq, list, p.mode);
    return undefined;
  }, [int('frames', 'Frames', '프레임', 10, -100000, 100000), int('channels', 'Channels', '채널', 0, -128, 128), choice('mode', 'Overlap', '겹칠 때', 'SHUFFLE', ['SHUFFLE', 'OVERWRITE', 'EXPAND'])]);
  op('snap', 'Snap Strips to the Playhead', '스트립을 재생 헤드에 맞추기', 'snap', some, (ctx, p) => {
    const seq = seqOf(ctx);
    const at = p.frame ?? now(ctx);
    const list = free(ctx).filter((s) => !isEffect(s));
    if (!list.length) return 'CANCELLED';
    for (const s of list) if (s.selL || s.selR) { if (s.selL) setStart(s, at); if (s.selR && at > s.start) setEnd(s, at); } else s.start = at;
    liftStrips(seq, list);
    return undefined;
  }, [hidden('frame')]);
  op('slip', 'Slip Strip Contents', '스트립 내용 밀기', 'seq-slip', some, (ctx, p) => each(free(ctx), (s) => slipStrip(s, p.offset, { keys: p.slip_keyframes })), [int('offset', 'Offset', '프레임', 0, -100000, 100000), bool('slip_keyframes', 'Slip Keyframes', '키프레임도 함께')]);
  op('offset_clear', 'Clear Strip Offset', '잘라낸 부분 되살리기', 'restore', some, (ctx) => { const r = each(free(ctx), clearOffsets); settleOverlap(seqOf(ctx), free(ctx)); return r; });
  op('swap', 'Swap Strips', '스트립 자리 바꾸기', 'seq-swap', some, (ctx, p) => (swapWith(seqOf(ctx), actOf(ctx), p.side) ? undefined : 'CANCELLED'), [choice('side', 'Side', '쪽', 'RIGHT', ['LEFT', 'RIGHT'])]);
  op('gap_remove', 'Remove Gaps', '빈틈 없애기', 'seq-gap-close', any, (ctx, p) => { const seq = seqOf(ctx); const n = removeGaps(seq, now(ctx), p.all, openMetas(ctx.doc).length ? Math.min(...seq.strips.map((s) => s.start)) : ctx.doc.frameStart); followInputs(seq); return n ? undefined : 'CANCELLED'; }, [bool('all', 'All Gaps', '모두')]);
  op('gap_insert', 'Insert Gaps', '빈틈 넣기', 'seq-gap-open', any, (ctx, p) => (insertGap(seqOf(ctx), now(ctx), p.frames) ? undefined : 'CANCELLED'), [int('frames', 'Frames', '프레임', 10, 1, 100000)]);
  op('connect', 'Connect Strips', '스트립 연결', 'link', (ctx) => picked(ctx).length > 1, (ctx, p) => {
    const list = picked(ctx);
    const first = list[0].link;
    // Strips that are one group already come apart.
    if (p.toggle && first && list.every((s) => s.link === first)) { for (const s of seqOf(ctx).strips) if (s.link === first) delete s.link; return; }
    const id = newId('lk');
    for (const s of list) s.link = id;
  }, [bool('toggle', 'Toggle', '이미 연결되어 있으면 끊기', true)]);
  op('disconnect', 'Disconnect Strips', '스트립 연결 끊기', 'seq-unlink', (ctx) => picked(ctx).some((s) => s.link), (ctx) => {
    const gone = new Set(picked(ctx).map((s) => s.link).filter(Boolean));
    for (const s of seqOf(ctx).strips) if (gone.has(s.link)) delete s.link;
  });
  const flag = (id, en, ko, icon, key, value) => op(id, en, ko, icon, any, (ctx, p) => each(seqOf(ctx).strips.filter((s) => (p.unselected ? !s.sel : s.sel)), (s) => { if (Boolean(s[key]) === value) return false; s[key] = value; return true; }), [bool('unselected', 'Unselected', '선택하지 않은 것')]);
  flag('mute', 'Mute Strips', '스트립 끄기', 'eye-off', 'mute', true);
  flag('unmute', 'Unmute Strips', '스트립 켜기', 'eye', 'mute', false);
  flag('lock', 'Lock Strips', '스트립 잠그기', 'lock', 'lock', true);
  flag('unlock', 'Unlock Strips', '스트립 잠금 풀기', 'unlock', 'lock', false);
  op('strip_color_tag_set', 'Set Color Tag', '색 표 달기', 'color', some, (ctx, p) => each(picked(ctx), (s) => { if (p.color === 'NONE') delete s.tag; else s.tag = p.color; return true; }), [choice('color', 'Color Tag', '색 표', 'NONE', STRIP_TAGS)]);
  const lane = (ctx, channel) => ((seqOf(ctx).lanes ??= {})[channel] ??= {});
  op('rename_channel', 'Rename Channel', '채널 이름 바꾸기', 'rename', () => true, (ctx, p) => { const l = lane(ctx, p.channel); if (p.name) l.name = p.name; else delete l.name; }, [int('channel', 'Channel', '채널', 1, 1, 128), { name: 'name', en: 'Name', ko: '이름', type: 'string', def: '' }]);
  op('channel_toggle', 'Toggle Channel Setting', '채널 끄기·잠그기', 'eye', () => true, (ctx, p) => { const l = lane(ctx, p.channel); const key = p.what.toLowerCase(); l[key] = !l[key]; }, [int('channel', 'Channel', '채널', 1, 1, 128), choice('what', 'Setting', '설정', 'MUTE', ['MUTE', 'LOCK'])]);

  // ─────────────── metas
  op('meta_make', 'Make Meta Strip', '메타 스트립 만들기', 'join', some, (ctx) => { const seq = seqOf(ctx); const meta = makeMeta(seq, picked(ctx).map((s) => s.id)); if (!meta) throw new Error('Take along everything that an effect works on'); for (const s of meta.strips) s.sel = false; selectStrips(seq, [meta]); }, [], { key: 'Ctrl+G' });
  op('meta_separate', 'Separate Meta Strip', '메타 스트립 풀기', 'restore', (ctx) => picked(ctx).some((s) => s.type === 'META'), (ctx) => { const seq = seqOf(ctx); const out = picked(ctx).filter((s) => s.type === 'META').flatMap((m) => separateMeta(seq, m)); selectStrips(seq, out); }, [], { key: 'Ctrl+Alt+G' });
  op('meta_toggle', 'Open or Leave Meta Strip', '메타 스트립 열기·나가기', 'import', (ctx) => actOf(ctx)?.type === 'META' || openMetas(ctx.doc).length > 0, (ctx) => {
    const root = sequenceOf(ctx.doc);
    const meta = actOf(ctx);
    const path = openMetas(ctx.doc).map((s) => s.id);
    if (meta?.type === 'META') { root.inside = [...path, meta.id]; return; }
    const left = path.pop();
    root.inside = path;
    const seq = seqOf(ctx);
    selectStrips(seq, seq.strips.filter((s) => s.id === left));
  }, [], quiet);

  // ─────────────── adding: stripadd.js
  const placing = registerStripAdding({ op, seqOf, now, actOf, int, bool, choice, hidden });

  // ─────────────── effects
  const pair = (ctx) => {
    const seq = seqOf(ctx);
    const list = picked(ctx).filter((s) => s.type !== 'SOUND');
    if (!list.length) return null;
    const near = (s) => seq.strips.filter((x) => x !== s && x.type !== 'SOUND' && !inputsOf(s).includes(x.id) && !inputsOf(x).includes(s.id) && x.start < stripEnd(s) && s.start < stripEnd(x)).sort((a, b) => Math.abs(a.channel - s.channel) - Math.abs(b.channel - s.channel))[0];
    // With one strip picked, the other is whichever it shares time with.
    const two = list.length > 1 ? list.slice(0, 2) : [list[0], near(list[0])];
    if (!two[1]) return null;
    const last = actOf(ctx);
    return two.sort((a, b) => a.start - b.start || (list.length > 1 ? Number(a === last) - Number(b === last) : a.channel - b.channel));
  };
  op('effect_strip_add', 'Add Effect Strip', '효과 스트립 추가', 'add', () => true, (ctx, p) => {
    const seq = seqOf(ctx);
    if (ZERO_INPUT.has(p.type)) return placing.add(ctx, { ...p, length: p.frame_end && p.frame_start !== null ? p.frame_end - p.frame_start : 25 });
    let made;
    if (ONE_INPUT.has(p.type)) {
      const s = [actOf(ctx), ...picked(ctx)].find((x) => x && x.type !== 'SOUND');
      if (!s) throw new Error('Select a strip with a picture');
      made = addEffect(seq, s, p.type);
    } else {
      const two = pair(ctx);
      if (!two) throw new Error('Select two strips');
      const [a, b] = two;
      made = addTransition(seq, a, b, p.type) ?? addEffect(seq, a, p.type, { b: b.id, channel: Math.max(a.channel, b.channel) + 1, start: stripEnd(a), length: Math.max(1, b.start - stripEnd(a)) });
    }
    followInputs(seq);
    if (p.replace_sel) selectStrips(seq, [made], { alone: true });
    if (p.channel) { made.channel = p.channel; liftStrips(seq, [made]); }
    return undefined;
  }, [choice('type', 'Type', '종류', 'CROSS', [...STRIP_EFFECTS, ...ZERO_INPUT]), ...placing.PLACE, hidden('frame_end'), { name: 'color', en: 'Color', ko: '색', type: 'vec3', color: true, def: [0, 0, 0], step: 0.05 }]);
  op('change_effect_type', 'Change Effect Type', '효과 종류 바꾸기', 'refresh', (ctx) => { const s = actOf(ctx); return Boolean(s) && (isEffect(s) || ZERO_INPUT.has(s.type)); }, (ctx, p) => {
    const s = modernize(actOf(ctx));
    if (s.type === p.type) return undefined;
    const works = (type) => (ZERO_INPUT.has(type) ? 0 : ONE_INPUT.has(type) ? 1 : 2);
    if (works(p.type) !== works(s.type)) throw new Error('The new effect works on another number of strips');
    const { id, start, length, channel, a, b, opacity, name, blend, anim, animOffset, modifiers } = s;
    const own = name !== newStrip(s.type).name;
    for (const k of Object.keys(s)) delete s[k];
    Object.assign(s, newStrip(p.type, { ...(own ? { name } : {}), id, start, length, channel, a, opacity, blend, modifiers: modifiers ?? [], sel: true }), b ? { b } : {}, anim ? { anim, animOffset } : {});
    return undefined;
  }, [choice('type', 'Type', '종류', 'CROSS', [...STRIP_EFFECTS, ...ZERO_INPUT])]);
  op('swap_inputs', 'Swap Effect Inputs', '효과 입력 맞바꾸기', 'seq-swap', (ctx) => inputsOf(actOf(ctx) ?? {}).length === 2, (ctx) => { const s = actOf(ctx); [s.a, s.b] = [s.b, s.a]; });
  op('reassign_inputs', 'Reassign Effect Inputs', '효과 입력 다시 잡기', 'link', (ctx) => inputsOf(actOf(ctx) ?? {}).length > 0 && picked(ctx).length > 1, (ctx) => {
    const seq = seqOf(ctx);
    const s = actOf(ctx);
    const others = picked(ctx).filter((x) => x !== s && x.type !== 'SOUND');
    const need = ONE_INPUT.has(s.type) ? 1 : 2;
    if (others.length < need) throw new Error(`Select ${need} more strips for the effect to work on`);
    const reaches = (x) => x === s || inputsOf(x).some((id) => { const q = seq.strips.find((o) => o.id === id); return q && reaches(q); });
    if (others.slice(0, need).some(reaches)) throw new Error('An effect cannot work on itself');
    s.a = others[0].id;
    if (need === 2) s.b = others[1].id;
    followInputs(seq);
  });
  op('swap_data', 'Swap Strip Contents', '스트립 내용 맞바꾸기', 'seq-swap', (ctx) => picked(ctx).length === 2, (ctx) => {
    const [a, b] = picked(ctx);
    if (a.type !== b.type) throw new Error('Both strips must be of one type');
    const keep = ['id', 'start', 'length', 'channel', 'sel', 'link', 'mute', 'lock'];
    const own = [a, b].map((s) => Object.fromEntries(keep.filter((k) => k in s).map((k) => [k, s[k]])));
    const copy = [structuredClone(a), structuredClone(b)];
    [a, b].forEach((s, i) => { for (const k of Object.keys(s)) delete s[k]; Object.assign(s, copy[1 - i]); for (const k of keep) delete s[k]; Object.assign(s, own[i]); });
  });
  op('split_multicam', 'Cut Multicam', '멀티캠 자르기', 'camera', (ctx) => actOf(ctx)?.type === 'MULTICAM', (ctx, p) => {
    const seq = seqOf(ctx);
    const s = actOf(ctx);
    const at = now(ctx);
    const part = seq.strips.find((x) => x.type === 'MULTICAM' && x.channel === s.channel && at >= x.start && at < stripEnd(x));
    const made = part && switchCamera(seq, part, at, p.camera);
    if (!made) throw new Error('The playhead is not inside the strip');
    selectStrips(seq, [made]);
  }, [int('camera', 'Channel', '채널', 1, 1, 127)]);

  // ─────────────── pictures
  const shown = (ctx) => picked(ctx).filter((s) => s.type !== 'SOUND');
  op('strip_transform_clear', 'Clear Strip Transform', '스트립 위치·크기 되돌리기', 'reset', (ctx) => shown(ctx).length > 0, (ctx, p) => each(shown(ctx), (s) => {
    const all = p.property === 'ALL';
    if (all || p.property === 'POSITION') { s.x = 0; s.y = 0; }
    if (all || p.property === 'SCALE') { s.scale = 1; if (s.v === 2) { s.scaleX = 1; s.scaleY = 1; } }
    if (all || p.property === 'ROTATION') s.rotation = 0;
    return true;
  }), [choice('property', 'Property', '속성', 'ALL', ['POSITION', 'SCALE', 'ROTATION', 'ALL'])]);
  op('strip_transform_fit', 'Scale Strip to Fit', '스트립을 화면에 맞추기', 'fullscreen', (ctx) => shown(ctx).length > 0, (ctx, p) => each(shown(ctx), (s) => { Object.assign(modernize(s), { fit: p.fit_method, x: 0, y: 0, scale: 1, scaleX: 1, scaleY: 1 }); return true; }), [choice('fit_method', 'Fit', '맞춤', 'FIT', ['FIT', 'FILL', 'STRETCH', 'ORIGINAL'])]);
  op('fades_add', 'Add Fades', '페이드 넣기', 'seq-fade', some, (ctx, p) => each(picked(ctx), (s) => addFades(modernize(s), Math.max(1, Math.round(p.duration_seconds * (ctx.doc.fps || 24))), p.type, now(ctx))), [num('duration_seconds', 'Seconds', '초', 1, 0.01, 1000), choice('type', 'Fade Type', '페이드 종류', 'IN_OUT', ['IN_OUT', 'IN', 'OUT', 'CURSOR_FROM', 'CURSOR_TO'])]);
  op('fades_clear', 'Clear Fades', '페이드 지우기', 'delete', some, (ctx) => each(picked(ctx), clearFades));
  const sounds = (ctx) => picked(ctx).filter((s) => s.type === 'SOUND');
  op('crossfade_sounds', 'Crossfade Sounds', '소리 크로스페이드', 'seq-fade', (ctx) => sounds(ctx).length === 2, (ctx) => {
    const [a, b] = sounds(ctx).sort((x, y) => x.start - y.start).map(modernize);
    const [from, to] = [b.start, stripEnd(a)];
    if (to <= from) throw new Error('The two sounds do not overlap');
    const at = (s, f) => f - s.start + (s.animOffset ?? 0);
    insertKey(a, 'volume', at(a, from), a.volume ?? 1); insertKey(a, 'volume', at(a, to), 0);
    insertKey(b, 'volume', at(b, from), 0); insertKey(b, 'volume', at(b, to), b.volume ?? 1);
  });
  op('deinterlace_selected_movies', 'Deinterlace Movies', '동영상 인터레이스 풀기', 'ed-clip', (ctx) => picked(ctx).some((s) => s.type === 'MOVIE'), (ctx) => each(picked(ctx).filter((s) => s.type === 'MOVIE'), (s) => { modernize(s).deinterlace = true; return true; }));
  const runs = (ctx) => picked(ctx).filter((s) => s.type === 'MOVIE' && (ctx.doc.clips ?? []).find((c) => c.id === s.clip)?.kind === 'IMAGES');
  op('images_separate', 'Separate Images', '이미지 낱장으로 나누기', 'ed-image', (ctx) => runs(ctx).length > 0, (ctx, p) => {
    const seq = seqOf(ctx);
    const made = [];
    for (const s of runs(ctx)) {
      modernize(s);
      const parts = Array.from({ length: s.length }, (_, i) => {
        const part = Object.assign(structuredClone(s), { id: newId('st'), name: `${s.name}.${String(i + 1).padStart(3, '0')}`, start: s.start + i * p.length, length: p.length, skip: (s.skip ?? 0) + Math.max(0, Math.round(s.offset ?? 0) + i), offset: 0, total: 1 });
        delete part.retime;
        return part;
      });
      removeStrips(seq, [s]);
      seq.strips.push(...parts);
      settleOverlap(seq, parts, 'PUSH');
      made.push(...parts);
    }
    selectStrips(seq, made, { alone: true });
  }, [int('length', 'Length', '길이', 1, 1, 10000)]);

  // ─────────────── retiming
  const TIMED = new Set(['MOVIE', 'SOUND', 'SCENE', 'IMAGE', 'META', 'CLIP', 'MASK']);
  const timed = (ctx) => picked(ctx).some((s) => TIMED.has(s.type));
  /** The keys meant: the one named, those picked, or the one nearest to the playhead. */
  const keysAt = (ctx, s, p) => {
    const keys = ensureRetime(s);
    if (p.key !== null && p.key !== undefined) return [Number(p.key)];
    const marked = keys.flatMap((k, i) => (k.sel ? [i] : []));
    if (marked.length) return marked;
    const t = now(ctx) - s.start;
    return [keys.reduce((best, k, i) => (Math.abs(k.f - t) < Math.abs(keys[best].f - t) ? i : best), 0)];
  };
  const keyAt = (ctx, s, p) => keysAt(ctx, s, p)[0];
  const retime = (id, en, ko, icon, exec, props = []) => op(`retiming_${id}`, en, ko, icon, (ctx) => timed(ctx) || pickedKeys(seqOf(ctx)).length > 0, (ctx, p) => {
    const seq = seqOf(ctx);
    const marked = new Set(pickedKeys(seq).map((k) => k.strip));
    const list = (marked.size ? [...marked].filter((s) => !isLocked(seq, s)) : free(ctx)).filter((s) => TIMED.has(s.type));
    const r = each(list, (s) => exec(ctx, modernize(s), p));
    if (r !== 'CANCELLED') settleOverlap(seq, list, 'PUSH');
    return r;
  }, [...props, hidden('key')]);
  const mark = (s, ...keys) => { for (const k of s.retime) delete k.sel; for (const key of keys) if (key) key.sel = true; };
  retime('key_add', 'Add Retiming Key', '속도 키 넣기', 'key', (ctx, s, p) => { const key = addRetimeKey(s, p.timeline_frame ?? now(ctx)); if (!key) return false; mark(s, key); return true; }, [hidden('timeline_frame')]);
  retime('key_delete', 'Delete Retiming Key', '속도 키 삭제', 'delete', (ctx, s, p) => Boolean(s.retime) && keysAt(ctx, s, p).reverse().filter((i) => deleteRetimeKey(s, i)).length > 0);
  const freeze = (ctx, s, p) => {
    // With no key meant, one is made where the playhead is.
    if (p.key == null && !s.retime?.some((k) => k.sel)) mark(s, addRetimeKey(s, now(ctx)) ?? ensureRetime(s)[keyAt(ctx, s, p)]);
    const i = keyAt(ctx, s, p);
    if (!addFreeze(s, i, p.duration)) return false;
    // Its end is what a drag goes on with.
    mark(s, s.retime[i + 1]);
    return true;
  };
  const shift = (ctx, s, p) => { const i = keyAt(ctx, s, p); if (!addRetimeTransition(s, i, p.duration)) return false; mark(s, s.retime[i]); return true; };
  const frames = int('duration', 'Duration', '길이', 1, 1, 100000);
  retime('freeze_frame_add', 'Add Freeze Frame', '정지 화면 넣기', 'seq-freeze', freeze, [frames]);
  retime('transition_add', 'Add Speed Transition', '속도 전환 넣기', 'mod-curves', shift, [frames]);
  retime('add_freeze_frame_slide', 'Add Freeze Frame and Slide', '정지 화면 넣고 끌기', 'seq-freeze', freeze, [frames]);
  retime('add_transition_slide', 'Add Speed Transition and Slide', '속도 전환 넣고 끌기', 'mod-curves', shift, [frames]);
  retime('segment_speed_set', 'Set Retiming Speed', '재생 속도 설정', 'seq-speed', (ctx, s, p) => {
    const keys = ensureRetime(s);
    const marked = keys.flatMap((k, i) => (k.sel && i > 0 ? [i - 1] : []));
    // The stretch named, those that end at picked keys, or the last one.
    const list = p.key != null ? [Math.min(Number(p.key), keys.length - 2)] : marked.length ? marked : [keys.length - 2];
    return list.filter((i) => setSegmentSpeed(s, i, p.speed / 100, p.keep_retiming)).length > 0;
  }, [num('speed', 'Speed (%)', '속도 (%)', 100, 0.1, 10000, 5), bool('keep_retiming', 'Keep Other Speeds', '나머지 속도 유지', true)]);
  retime('reset', 'Reset Retiming', '속도 되돌리기', 'reset', (ctx, s) => resetRetime(s));
  op('retiming_show', 'Show Retiming Keys', '속도 키 보이기', 'seq-speed', timed, (ctx) => {
    const list = picked(ctx).filter((s) => TIMED.has(s.type));
    const on = !list.every((s) => s.retime && s.showRetime !== false);
    for (const s of list) { if (on) ensureRetime(modernize(s)); s.showRetime = on; if (!on) for (const k of s.retime ?? []) delete k.sel; }
  });
  op('retiming_key_select', 'Select Retiming Keys', '속도 키 선택', 'key', any, (ctx, p) => {
    const seq = seqOf(ctx);
    if (!p.extend) clearKeys(seq);
    let n = 0;
    for (const s of seq.strips) if (s.showRetime !== false) (s.retime ?? []).forEach((k, i) => {
      const f = s.start + k.f;
      if (p.strip ? (s.id === p.strip || s.name === p.strip) && Number(p.key) === i : f >= p.xmin && f <= p.xmax && s.channel < p.ymax && s.channel + 1 > p.ymin) { n++; if (p.extend && p.strip && k.sel) delete k.sel; else k.sel = true; }
    });
    return done(n);
  }, [num('xmin', 'First Frame', '첫 프레임', 0, -1e6, 1e6, 1), num('xmax', 'Last Frame', '끝 프레임', 0, -1e6, 1e6, 1), num('ymin', 'Lowest Channel', '맨 아래 채널', 0, 0, 129, 1), num('ymax', 'Highest Channel', '맨 위 채널', 129, 0, 129, 1), bool('extend', 'Extend', '더하기'), hidden('strip'), hidden('key')], quiet);
  op('retiming_key_move', 'Move Retiming Keys', '속도 키 옮기기', 'tool-move', (ctx) => pickedKeys(seqOf(ctx)).length > 0, (ctx, p) => {
    const seq = seqOf(ctx);
    const keys = pickedKeys(seq);
    for (const k of p.frames > 0 ? keys.reverse() : keys) moveRetimeKey(k.strip, k.index, k.key.f + p.frames);
    settleOverlap(seq, [...new Set(keys.map((k) => k.strip))], 'PUSH');
  }, [int('frames', 'Frames', '프레임', 1, -100000, 100000)]);

  // ─────────────── modifiers
  op('strip_modifier_add', 'Add Strip Modifier', '스트립 모디파이어 추가', 'add', (ctx) => Boolean(actOf(ctx)), (ctx, p) => {
    const s = actOf(ctx);
    if (!modifierKinds(s)[p.type]) throw new Error('This strip cannot have that modifier');
    (modernize(s).modifiers ??= []).push(newModifier(p.type));
  }, [choice('type', 'Type', '종류', 'COLOR_BALANCE', [...Object.keys(SEQ_MODIFIERS), 'HUE_SATURATION', 'BLUR', 'SHARPEN', 'GLOW', 'SOUND_EQUALIZER'])]);
  /** A modifier by its name or number; the last one when none is said. */
  const modifierAt = (s, p) => { if (p.name) { const i = s.modifiers.findIndex((m, k) => modifierName(s, k) === p.name); return i; } return p.index < 0 ? s.modifiers.length - 1 : p.index; };
  const WHICH = [{ name: 'name', en: 'Name', ko: '이름', type: 'string', def: '' }, int('index', 'Index', '번호', -1, -1, 100)];
  op('strip_modifier_remove', 'Remove Strip Modifier', '스트립 모디파이어 제거', 'delete', (ctx) => actOf(ctx)?.modifiers?.length > 0, (ctx, p) => { const s = actOf(ctx); const i = modifierAt(s, p); if (!s.modifiers[i]) return 'CANCELLED'; s.modifiers.splice(i, 1); return undefined; }, WHICH);
  op('strip_modifier_move', 'Move Strip Modifier', '스트립 모디파이어 옮기기', 'up', (ctx) => actOf(ctx)?.modifiers?.length > 1, (ctx, p) => { const s = actOf(ctx); const list = s.modifiers; const i = modifierAt(s, p); const to = i + (p.direction === 'UP' ? -1 : 1); if (!list[i] || !list[to]) return 'CANCELLED'; list.splice(to, 0, list.splice(i, 1)[0]); return undefined; }, [...WHICH, choice('direction', 'Direction', '방향', 'UP', ['UP', 'DOWN'])]);
  op('strip_modifier_equalizer_redefine', 'Set Up the Equalizer Graphs', '이퀄라이저 그래프 나누기', 'mod-equalizer', (ctx) => Boolean(actOf(ctx)?.modifiers?.some((m) => m.type === 'SOUND_EQUALIZER')), (ctx, p) => {
    const s = actOf(ctx);
    const m = p.name || p.index >= 0 ? s.modifiers[modifierAt(s, p)] : s.modifiers.find((x) => x.type === 'SOUND_EQUALIZER');
    if (m?.type !== 'SOUND_EQUALIZER') return 'CANCELLED';
    m.eq = FLAT_EQ;
    if (p.graphs === 'SIMPLE') delete m.bands; else m.bands = EQ_BANDS[p.graphs].map(([low, high]) => ({ low, high, eq: FLAT_EQ }));
    return undefined;
  }, [choice('graphs', 'Graphs', '그래프', 'SIMPLE', ['SIMPLE', 'DOUBLE', 'TRIPLE']), ...WHICH]);
  op('strip_modifier_copy', 'Copy Modifiers to Selected Strips', '선택한 스트립에 모디파이어 복사', 'copy', (ctx) => actOf(ctx)?.modifiers?.length > 0 && picked(ctx).length > 1, (ctx, p) => {
    const from = actOf(ctx);
    return each(picked(ctx).filter((s) => s !== from && (s.type === 'SOUND') === (from.type === 'SOUND')), (s) => { const copies = structuredClone(from.modifiers); modernize(s).modifiers = p.type === 'REPLACE' ? copies : [...(s.modifiers ?? []), ...copies]; return true; });
  }, [choice('type', 'Type', '방식', 'REPLACE', ['REPLACE', 'APPEND'])]);

  // ─────────────── playhead and ranges
  op('strip_jump', 'Jump to Strip Edge', '스트립 경계로 가기', 'next', any, (ctx, p) => {
    const at = now(ctx);
    const spots = seqOf(ctx).strips.flatMap((s) => (p.center ? [Math.round(s.start + s.length / 2)] : [s.start, stripEnd(s)]));
    const next = p.next ? Math.min(...spots.filter((f) => f > at)) : Math.max(...spots.filter((f) => f < at));
    if (!Number.isFinite(next)) return 'CANCELLED';
    setFrame(ctx.doc, outerFrame(ctx.doc, next));
    return undefined;
  }, [bool('next', 'Next', '다음', true), bool('center', 'Use Strip Center', '스트립 가운데로', true)], quiet);
  op('set_range_to_strips', 'Set Range to Strips', '범위를 스트립에 맞추기', 'seq-range', some, (ctx, p) => {
    const [a, b] = [Math.min(...picked(ctx).map((s) => s.start)), Math.max(...picked(ctx).map(stripEnd)) - 1].map((f) => outerFrame(ctx.doc, f));
    if (p.preview) sequenceOf(ctx.doc).previewRange = [a, b]; else { ctx.doc.frameStart = a; ctx.doc.frameEnd = b; }
  }, [bool('preview', 'Preview', '미리보기 범위')]);
  op('preview_range_clear', 'Clear Preview Range', '미리보기 범위 지우기', 'delete', (ctx) => Boolean(sequenceOf(ctx.doc).previewRange), (ctx) => { delete sequenceOf(ctx.doc).previewRange; });
  op('scene_frame_range_update', 'Update Scene Frame Range', '장면 프레임 범위 맞추기', 'scene', (ctx) => picked(ctx).some((s) => s.type === 'SCENE'), (ctx) => each(picked(ctx).filter((s) => s.type === 'SCENE'), (s) => {
    const state = (ctx.doc.scenes ?? []).find((x) => x.id === s.scene)?.state ?? ctx.doc;
    modernize(s);
    delete s.retime;
    Object.assign(s, { total: Math.max(1, (state.frameEnd ?? 250) - (state.frameStart ?? 1) + 1), offset: 0, speed: 1 });
    s.length = s.total;
    return true;
  }));
  op('cursor_set', 'Set 2D Cursor', '2D 커서 놓기', 'tool-cursor', () => true, (ctx, p) => { sequenceOf(ctx.doc).cursor2d = [...p.location]; }, [{ name: 'location', en: 'Cursor Location', ko: '커서 위치', type: 'vec3', def: [0, 0], step: 0.05 }], quiet);

  // ─────────────── keys
  const PATH = { name: 'path', en: 'Property', ko: '속성', type: 'string', def: 'opacity' };
  op('keyframe_insert', 'Insert Strip Keyframe', '스트립 키프레임 삽입', 'keyframe', (ctx) => Boolean(actOf(ctx)), (ctx, p) => {
    const s = actOf(ctx);
    const value = p.path.split('.').reduce((v, k) => v?.[k], s);
    if (typeof value !== 'number') throw new Error(`There is no number at ${p.path}`);
    modernize(s);
    insertKey(s, p.path, now(ctx) - s.start + (s.animOffset ?? 0), value);
  }, [PATH]);
  op('keyframe_delete', 'Delete Strip Keyframe', '스트립 키프레임 삭제', 'delete', (ctx) => Object.keys(actOf(ctx)?.anim?.fcurves ?? {}).length > 0, (ctx, p) => {
    const s = actOf(ctx);
    const at = now(ctx) - s.start + (s.animOffset ?? 0);
    const keys = s.anim.fcurves[p.path];
    const i = keys?.findIndex((k) => Math.abs(k.f - at) < 0.5) ?? -1;
    if (i < 0) return 'CANCELLED';
    keys.splice(i, 1);
    if (!keys.length) delete s.anim.fcurves[p.path];
    return undefined;
  }, [PATH]);
  registerStripTyping({ op, seqOf, picked, actOf, now, bool, choice });
}
