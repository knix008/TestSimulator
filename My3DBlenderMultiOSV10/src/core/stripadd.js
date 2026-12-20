// Adding strips: of what the document holds already, and of scenes made for them. Where a new strip goes is the same for all of them.
import { createDocument, newId } from './doc.js';
import { newScene, switchScene } from './scenes.js';
import { addStrip, newStrip, stripEnd } from './sequencer.js';
import { followInputs, liftStrips, selectStrips, settleOverlap } from './stripedit.js';

const MEDIA = { IMAGE: ['images', 'image'], MOVIE: ['clips', 'clip'], SOUND: ['clips', 'clip'], CLIP: ['clips', 'clip'], SCENE: ['scenes', 'scene'], MASK: ['masks', 'mask'] };
const NEW_SCENES = ['NEW', 'EMPTY', 'LINK_COPY', 'FULL_COPY'];
// A mask has no length of its own; this is what a new one gets.
export const MASK_LENGTH = 99;
export const sceneLength = (state) => Math.max(1, (state.frameEnd ?? 250) - (state.frameStart ?? 1) + 1);

/** A scene made beside the active one, which stays active. NEW has the settings of a new file, EMPTY those of the active scene; copies have its objects too. */
export function makeSceneBeside(doc, type) {
  const { mode, activeScene } = doc;
  const id = newScene(doc, { type });
  if (type === 'NEW') { const fresh = createDocument(); for (const k of ['render', 'world', 'frameStart', 'frameEnd', 'fps', 'gravity', 'unitScale', 'unitSystem']) if (fresh[k] !== undefined) doc[k] = fresh[k]; }
  if (doc.sequence?.strips?.length) doc.sequence = { strips: [], channels: 8 };
  // Until it was switched away from, the scene before had no id of its own.
  switchScene(doc, activeScene ?? doc.scenes.find((s) => s.id !== id).id);
  doc.mode = mode;
  return doc.scenes.find((s) => s.id === id);
}

export function registerStripAdding({ op, seqOf, now, picked, actOf, int, bool, choice, hidden }) {
  /** Where a new strip goes. No start means the playhead, no channel the lowest with room. */
  const PLACE = [hidden('frame_start'), int('channel', 'Channel', '채널', 0, 0, 128), bool('replace_sel', 'Replace Selection', '선택 바꾸기', true), { ...bool('overlap', 'Allow Overlap', '겹치게 두기'), hidden: true }, { ...bool('skip_locked_or_muted_channels', 'Skip Locked or Muted Channels', '잠그거나 끈 채널 건너뛰기', true), hidden: true }, { ...bool('overlap_shuffle_override', 'Override Overlap Shuffle', '정해 둔 겹침 방식 쓰기'), hidden: true }];
  const FIT = choice('fit_method', 'Fit', '맞춤', 'FIT', ['FIT', 'FILL', 'STRETCH', 'ORIGINAL']);
  const top = (seq) => Math.max(0, ...seq.strips.map((s) => s.channel));
  /** Puts strips in and settles where they lie. A channel that is named is taken even when it is locked, as long as it has room. */
  const put = (seq, made, p) => {
    if (p.overlap || p.settle) seq.strips.push(...made);
    if (p.settle) settleOverlap(seq, made, p.settle);
    else if (p.overlap) followInputs(seq);
    else for (const s of made) { const { channel } = s; addStrip(seq, s); if ((!p.channel || s.channel !== channel) && p.skip_locked_or_muted_channels !== false) liftStrips(seq, [s], { skip: true }); }
    seq.channels = Math.max(seq.channels ?? 8, ...made.map((s) => s.channel));
    if (p.replace_sel !== false) selectStrips(seq, made, { alone: true }); else { for (const s of made) s.sel = true; seq.active = made.at(-1).id; }
    return made;
  };

  function add(ctx, values) {
    // Strips that others are in the way of go by the choice made in the editor.
    const p = values.overlap_shuffle_override && !values.overlap ? { ...values, settle: ctx.overlapMode?.() ?? 'SHUFFLE' } : values;
    const seq = seqOf(ctx);
    const { doc } = ctx;
    const init = { start: p.frame_start ?? now(ctx), channel: p.channel || 1, length: Math.max(1, p.length) };
    const media = MEDIA[p.type];
    let item = null;
    if (media) {
      const own = (doc[media[0]] ?? []).filter((x) => !(p.type === 'MOVIE' || p.type === 'CLIP') || x.kind !== 'SOUND');
      item = own.find((x) => x.id === p.source || x.name === p.source) ?? (p.source ? null : p.type === 'SCENE' ? own.find((x) => x.id !== doc.activeScene) ?? own[0] : own[0]);
      if (!item) throw new Error('There is nothing of that kind to show');
      Object.assign(init, { [media[1]]: item.id, name: item.name });
    }
    if (p.type === 'MOVIE' || p.type === 'CLIP' || (p.type === 'SOUND' && item.length)) {
      const total = item.kind === 'IMAGES' ? item.frames.length : item.length ?? 100;
      // A movie made for another pace keeps its own, unless it is to go picture for picture.
      const speed = p.type === 'MOVIE' && item.kind !== 'IMAGES' && item.fps && p.adjust_playback_rate !== false ? item.fps / (doc.fps || 24) : 1;
      Object.assign(init, { total, length: Math.max(1, Math.round(total / speed)), ...(p.type === 'CLIP' ? {} : { speed }) });
    }
    if (p.type === 'SOUND') { init.total ??= init.length; if (p.mono) init.mono = true; }
    if (p.type === 'SCENE') init.total = init.length = sceneLength(item.state ?? doc);
    if (p.type === 'MULTICAM') { init.channel = p.channel || top(seq) + 1; init.source = 1; init.length = Math.max(p.length, Math.max(1, ...seq.strips.map(stripEnd)) - init.start); }
    if (p.type === 'ADJUSTMENT' && !p.channel) init.channel = top(seq) + 1;
    if (p.fit_method && media) init.fit = p.fit_method;
    if (p.type === 'COLOR' && p.color?.some((v) => v > 0)) init.color = [...p.color];
    if (p.set_view_transform) doc.render.viewTransform = 'STANDARD';
    const made = newStrip(p.type, init);
    if (p.type === 'MOVIE' && p.sound && item.kind !== 'IMAGES') {
      // Its sound goes on a strip of its own, joined to it.
      made.sound = false;
      made.link = newId('lk');
      const sound = newStrip('SOUND', { name: item.name, clip: item.id, start: made.start, channel: made.channel + 1, length: made.length, total: Math.round(made.total / made.speed), link: made.link });
      put(seq, [made], p);
      sound.channel = made.channel + 1;
      put(seq, [sound], { ...p, replace_sel: false });
      seq.active = made.id;
    } else put(seq, [made], p);
    return undefined;
  }

  const from = (id, en, ko, type, icon, named, length = 25) => op(id, en, ko, icon, () => true, (ctx, p) => add(ctx, { length, ...p, type, source: p[named] || null }), [{ name: named, type: 'string', def: '', hidden: true }, ...PLACE]);
  op('strip_add', 'Add Strip', '스트립 추가', 'add', () => true, add, [choice('type', 'Type', '종류', 'COLOR', ['COLOR', 'TEXT', 'ADJUSTMENT', 'MULTICAM', ...Object.keys(MEDIA)]), int('length', 'Length', '길이', 25, 1, 100000), bool('sound', 'Add Sound', '소리도 추가', true), hidden('source'), ...PLACE, { ...FIT, def: null, hidden: true }]);
  from('scene_strip_add', 'Add Scene Strip', '장면 스트립 추가', 'SCENE', 'ed-view3d', 'scene');
  from('movieclip_strip_add', 'Add Movie Clip Strip', '무비 클립 스트립 추가', 'CLIP', 'ed-clip', 'clip');
  from('mask_strip_add', 'Add Mask Strip', '마스크 스트립 추가', 'MASK', 'mask', 'mask', MASK_LENGTH);
  op('scene_strip_add_new', 'Add Strip with a New Scene', '새 장면으로 스트립 추가', 'add', () => true, (ctx, p) => {
    const scene = makeSceneBeside(ctx.doc, p.type);
    return add(ctx, { ...p, type: 'SCENE', source: scene.id, length: 1 });
  }, [...PLACE, choice('type', 'Type', '종류', 'NEW', NEW_SCENES)]);
  op('change_scene', 'Change Scene', '장면 바꾸기', 'ed-view3d', (ctx) => actOf(ctx)?.type === 'SCENE', (ctx, p) => {
    const s = actOf(ctx);
    const scene = (ctx.doc.scenes ?? []).find((x) => x.id === p.scene || x.name === p.scene);
    if (!scene) throw new Error('There is no such scene');
    if (scene.id === s.scene) return 'CANCELLED';
    const old = (ctx.doc.scenes ?? []).find((x) => x.id === s.scene)?.name;
    Object.assign(s, { scene: scene.id, total: sceneLength(scene.state ?? ctx.doc), ...(s.name === old ? { name: scene.name } : {}) });
    // It shows no more than the new scene has.
    const left = Math.max(1, s.total - Math.max(0, s.offset ?? 0));
    if (!s.retime && s.length > left) { s.length = left; followInputs(seqOf(ctx)); }
    return undefined;
  }, [hidden('scene', '')]);
  return { add, PLACE };
}
