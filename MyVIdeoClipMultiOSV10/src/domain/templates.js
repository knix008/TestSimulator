// Video templates: ready-made projects to start from (titles, backgrounds, stickers and transitions
// already placed; the user drops in their own clips and changes the words). Pure: each builds a new
// project in the language asked for.
import { createProject, makeClip } from './project.js';
import { addTrack } from './timeline.js';
import { backgroundById, textStyleById } from './presets.js';

const L = (language, ko, en) => (language === 'en' ? en : ko);

/** [id, icon, aspect, build(project, language)]. */
export const TEMPLATES = [
  ['blank', 'newVideo', '16:9', () => {}],
  ['channelIntro', 'textTitle', '16:9', (p, lang) => {
    background(p, 'aurora', 0, 6);
    text(p, 'bold', L(lang, '내 채널', 'My Channel'), 0.5, 1.5, { y: 0.45, animIn: 'pop', animOut: 'zoomOut' });
    text(p, 'subtitle', L(lang, '새 영상이 올라왔어요', 'A new video is out'), 1.2, 1.2, { y: 0.62, animIn: 'slideUp', animOut: 'fade' }, 3.6);
    sticker(p, 'subscribe', 2.5, 3.5, { x: 0.5, y: 0.83, scale: 0.9 });
  }],
  ['story', 'aspectTall', '9:16', (p, lang) => {
    background(p, 'gradient3', 0, 3, { transition: 'slideUp' });
    background(p, 'gradient4', 3, 3, { transition: 'slideUp' });
    background(p, 'gradient10', 6, 3, { transition: 'slideUp' });
    text(p, 'kinetic', L(lang, '오늘의 이야기', "Today's story"), 0.2, 2.6, { y: 0.4 });
    text(p, 'tag', L(lang, '#일상', '#daily'), 3.3, 2.5, { y: 0.3, animIn: 'pop' });
    text(p, 'social', L(lang, '끝까지 보세요!', 'Watch to the end!'), 6.3, 2.5, { y: 0.5, animIn: 'bounce' });
    sticker(p, 'emojiParty', 6.6, 2.2, { x: 0.5, y: 0.7, scale: 1.2 });
  }],
  ['slideshow', 'fileImage', '16:9', (p, lang) => {
    const colors = ['gradient0', 'gradient1', 'gradient2', 'gradient6', 'gradient9'];
    colors.forEach((id, i) => {
      background(p, id, i * 4, 4, { transition: i ? 'crossfade' : null, motion: ['zoomIn', 'panLeft', 'zoomOut', 'panRight', 'kenBurns'][i] });
      text(p, i ? 'subtitle' : 'cinema', i ? L(lang, `사진 ${i}을 여기에 놓으세요`, `Drop photo ${i} here`) : L(lang, '추억 앨범', 'Memories'), i * 4 + 0.4, 3.2, { y: i ? 0.85 : 0.5, animIn: 'fade', animOut: 'fade' });
    });
  }],
  ['promo', 'stickers', '1:1', (p, lang) => {
    background(p, 'solid4', 0, 8);
    shape(p, 'burst', 0.3, 7.5, { x: 0.5, y: 0.42, scale: 1.4, fill: '#facc15' });
    text(p, 'bold', L(lang, '대 할인', 'BIG SALE'), 0.5, 3.5, { y: 0.4, color: '#111111', animIn: 'pop' });
    text(p, 'banner', L(lang, '최대 50% 할인', 'Up to 50% off'), 1.5, 6, { y: 0.66, animIn: 'slideUp' });
    sticker(p, 'sale', 4, 4, { x: 0.78, y: 0.18, scale: 0.9 });
    text(p, 'tag', L(lang, '지금 구매하기', 'Shop now'), 4.5, 3.5, { y: 0.84, animIn: 'bounce' });
  }],
  ['tutorial', 'textLowerThird', '16:9', (p, lang) => {
    background(p, 'gradient8', 0, 10);
    text(p, 'plain', L(lang, '따라 하기: 1단계', 'How to: step 1'), 0.3, 4, { y: 0.42, animIn: 'fade', animOut: 'fade' });
    text(p, 'lowerThird', L(lang, '홍길동 · 강사', 'Alex Kim · Instructor'), 1, 5, { animIn: 'slideRight', animOut: 'slideLeft' });
    text(p, 'callout', L(lang, '여기에 화면 녹화를 넣으세요', 'Put your screen recording here'), 5, 4.5, { y: 0.5, animIn: 'pop' });
    sticker(p, 'arrowBounce', 5.2, 4, { x: 0.5, y: 0.7 });
  }],
  ['countdown', 'hourglass', '16:9', (p) => {
    background(p, 'noise', 0, 0.6);
    background(p, 'solid2', 0.6, 5.4);
    for (let i = 0; i < 5; i += 1) text(p, 'countdown', String(5 - i), 0.6 + i, 1, { animIn: 'zoomIn' });
    sticker(p, 'countdown', 0.6, 5, { scale: 2.2 });
    overlay(p, 'dust', 0, 6);
  }],
  ['quote', 'textStyle', '1:1', (p, lang) => {
    background(p, 'gradient11', 0, 7);
    text(p, 'quote', L(lang, '“시작이 반이다.”', '“Well begun is half done.”'), 0.5, 6, { y: 0.45, color: '#3b2f2f', animIn: 'typewriter' });
    text(p, 'minimal', L(lang, '— 속담', '— Proverb'), 3, 3.5, { y: 0.66, color: '#3b2f2f', animIn: 'fade' });
  }],
  ['birthday', 'sparkles', '16:9', (p, lang) => {
    background(p, 'gradient4', 0, 8);
    overlay(p, 'confetti', 0, 8, 'confetti');
    text(p, 'handwritten', L(lang, '생일 축하해요!', 'Happy Birthday!'), 0.5, 7, { y: 0.45, animIn: 'pop' });
    sticker(p, 'hearts', 2, 6, { x: 0.5, y: 0.7 });
    sticker(p, 'emojiParty', 1, 6.5, { x: 0.18, y: 0.25 });
  }],
  ['travel', 'motionPan', '21:9', (p, lang) => {
    background(p, 'gradient5', 0, 5, { motion: 'kenBurns' });
    background(p, 'gradient2', 5, 5, { motion: 'panLeft', transition: 'wipeLeft' });
    overlay(p, 'letterbox', 0, 10);
    text(p, 'cinema', L(lang, '여름 여행', 'Summer Trip'), 0.8, 4, { y: 0.5 });
    text(p, 'minimal', L(lang, '제주 · 2026', 'Jeju · 2026'), 5.5, 4, { y: 0.78, animIn: 'fade' });
    sticker(p, 'pin', 5.6, 3.8, { x: 0.3, y: 0.5 });
  }],
  ['presentation', 'templateVideo', '16:9', (p, lang) => {
    background(p, 'solid1', 0, 12);
    shape(p, 'rect', 0, 12, { x: 0.5, y: 0.04, scale: 1, fill: '#2563eb', w: 1, h: 0.08 });
    text(p, 'plain', L(lang, '분기 보고', 'Quarterly review'), 0, 4, { y: 0.45, color: '#111827', shadow: false, animIn: 'slideUp' });
    text(p, 'subtitle', L(lang, '• 매출 20% 성장\n• 신규 고객 1,200명\n• 다음 목표', '• Revenue up 20%\n• 1,200 new customers\n• Next goals'), 4, 8, { y: 0.5, color: '#1f2937', shadow: false, align: 'left', animIn: 'fade' });
  }],
  ['podcast', 'speech', '1:1', (p, lang) => {
    background(p, 'waves', 0, 15);
    shape(p, 'circle', 0, 15, { x: 0.5, y: 0.4, scale: 1.1, fill: 'rgba(255,255,255,0.12)', stroke: '#ffffff', strokeWidth: 4 });
    sticker(p, 'emojiMusic', 0, 15, { x: 0.5, y: 0.4, scale: 1.6 });
    text(p, 'bold', L(lang, '팟캐스트 12화', 'Podcast ep. 12'), 0, 15, { y: 0.72, size: 90 });
    text(p, 'subtitle', L(lang, '여기에 녹음을 넣으세요', 'Add your recording here'), 0, 15, { y: 0.82, size: 44 });
  }],
  ['event', 'calendar', '4:5', (p, lang) => {
    background(p, 'grid', 0, 9);
    text(p, 'neon', L(lang, '여름 파티', 'Summer Party'), 0.4, 8.4, { y: 0.32, animIn: 'flicker' });
    text(p, 'tag', L(lang, '8월 15일 · 오후 7시', 'Aug 15 · 7 PM'), 1.5, 7.3, { y: 0.55, animIn: 'slideUp' });
    text(p, 'subtitle', L(lang, '모두 초대합니다', 'Everyone is welcome'), 2.5, 6.3, { y: 0.68, animIn: 'fade' });
    sticker(p, 'sparkle', 0.5, 8.5, { x: 0.8, y: 0.15 });
  }],
  ['vlog', 'recordCamera', '16:9', (p, lang) => {
    background(p, 'gradient7', 0, 6);
    overlay(p, 'recFrame', 0, 6);
    text(p, 'social', L(lang, '브이로그 #1', 'VLOG #1'), 0.4, 5, { y: 0.45, animIn: 'pop' });
    sticker(p, 'like', 2, 3.5, { x: 0.82, y: 0.75 });
  }],
];

export const templateById = (id) => TEMPLATES.find(([key]) => key === id) ?? TEMPLATES[0];

/** A new project from a template (`name` defaults to the template's name). */
export function buildTemplate(id, { language = 'ko', name = '', fps = 30 } = {}) {
  const [, , aspect, build] = templateById(id);
  const project = createProject({ name, aspect, fps });
  build(project, language);
  delete project.layers;
  return project;
}

// ───────────────────────── helpers (each puts one clip on a track of its layer)

const LAYERS = ['text', 'graphic', 'overlay', 'background'];

function layerTrack(project, layer, start, end) {
  project.layers ??= {};
  const ids = project.layers[layer] ?? [];
  for (const id of ids) {
    if (!project.clips.some((c) => c.trackId === id && c.start < end - 1e-6 && start < c.start + c.duration - 1e-6)) return id;
  }
  // New visual tracks keep the layer order: text over graphics over overlays over backgrounds.
  const order = LAYERS.indexOf(layer);
  const above = project.tracks.findIndex((tr) => tr.kind === 'visual' && LAYERS.indexOf(trackLayer(project, tr.id)) > order);
  let track;
  const first = project.tracks.find((tr) => tr.kind === 'visual');
  if (!project.clips.some((c) => c.trackId === first.id) && !Object.values(project.layers).flat().includes(first.id)) track = first;
  else track = addTrack(project, 'visual', above >= 0 ? above : project.tracks.filter((tr) => tr.kind === 'visual').length);
  project.layers[layer] = [...ids, track.id];
  return track.id;
}

function trackLayer(project, trackId) {
  for (const [layer, ids] of Object.entries(project.layers ?? {})) if (ids.includes(trackId)) return layer;
  return 'background';
}

function put(project, layer, clip) {
  clip.trackId = layerTrack(project, layer, clip.start, clip.start + clip.duration);
  project.clips.push(clip);
  return clip;
}

function background(project, id, start, duration, { transition = null, motion = 'none' } = {}) {
  const bg = backgroundById(id);
  return put(project, 'background', makeClip('background', {
    start, duration, generator: { ...bg.generator }, motion,
    transition: transition ? { kind: transition, duration: 0.8 } : null,
  }));
}

function overlay(project, id, start, duration, generatorId = null) {
  const bg = backgroundById(generatorId ?? id);
  return put(project, 'overlay', makeClip('background', { start, duration, generator: { ...bg.generator } }));
}

function text(project, styleId, content, start, duration, { y = 0.5, x = null, color, size, align, shadow, animIn, animOut } = {}) {
  const style = textStyleById(styleId);
  const fields = {
    start, duration, name: content.split('\n')[0],
    text: { ...(style.text ?? {}), content, ...(color ? { color } : {}), ...(size ? { size } : {}), ...(align ? { align } : {}), ...(shadow === false ? { shadow: false } : {}) },
    transform: { ...(style.transform ?? {}), y, ...(x !== null ? { x } : {}) },
    animIn: animIn ?? style.animIn ?? 'fade', animOut: animOut ?? style.animOut ?? 'fade',
  };
  return put(project, 'text', makeClip('text', fields));
}

function shape(project, kind, start, duration, { x = 0.5, y = 0.5, scale = 1, fill = '#ffffff', stroke = '', strokeWidth = 0, w = null, h = null } = {}) {
  return put(project, 'graphic', makeClip('shape', {
    start, duration, shape: { kind, fill, stroke, strokeWidth, ...(w ? { w, h } : {}) }, transform: { x, y, scale }, animIn: 'fade', animOut: 'fade',
  }));
}

function sticker(project, kind, start, duration, { x = 0.5, y = 0.5, scale = 1 } = {}) {
  return put(project, 'graphic', makeClip('sticker', { start, duration, sticker: { kind }, transform: { x, y, scale }, animIn: 'pop', animOut: 'fade' }));
}
