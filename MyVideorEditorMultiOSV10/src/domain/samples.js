// Sample projects on the start page. "Showcase" samples are made of generated pictures and music only
// (they work anywhere); "Media" samples use the files of samples/media (one per codec) — their media
// path is "sample:<file>", which the app resolves to the bundled folder (desktop: the resource folder,
// web: ./samples/media/). Pure: each builds a new project in the language asked for.
import { createProject, makeClip } from './project.js';
import { addMarker, placeClip } from './timeline.js';
import { backgroundById, MUSIC, textStyleById, TRANSITIONS } from './presets.js';

const L = (language, ko, en) => (language === 'en' ? en : ko);

export const SAMPLE_GROUPS = [
  { id: 'showcase', icon: 'sparkles', ko: '기능 둘러보기', en: 'Feature tour' },
  { id: 'media', icon: 'filmStrip', ko: '미디어·코덱', en: 'Media and codecs' },
];

/** The files of samples/media: [file, kind, seconds, width, height, has sound]. */
export const SAMPLE_MEDIA = [
  ['h264-aac-720p30.mp4', 'video', 8, 1280, 720, true],
  ['h264-aac-1080p60.mp4', 'video', 5, 1920, 1080, true],
  ['h264-aac.mov', 'video', 5, 1280, 720, true],
  ['h264-vertical-9x16.mp4', 'video', 6, 720, 1280, true],
  ['hevc-aac-720p25.mp4', 'video', 6, 1280, 720, true],
  ['vp9-opus-720p30.webm', 'video', 6.008, 1280, 720, true],
  ['vp8-vorbis-360p30.webm', 'video', 6.003, 640, 360, true],
  ['av1-opus-360p24.webm', 'video', 4.008, 640, 360, true],
  ['av1-silent-360p24.mp4', 'video', 4, 640, 360, false],
  ['vp9-alpha-overlay.webm', 'video', 4, 640, 360, false],
  ['greenscreen-h264.mp4', 'video', 6, 1280, 720, false],
  ['mpeg4-mp3.avi', 'video', 5.04, 640, 360, true],
  ['prores-proxy.mov', 'video', 3, 640, 360, false],
  ['animated.gif', 'image', 3, 320, 180, false],
  ['still-1080p.png', 'image', 0, 1920, 1080, false],
  ['still-4x3.jpg', 'image', 0, 1600, 1200, false],
  ['still-4x5.webp', 'image', 0, 1080, 1350, false],
  ['bars.bmp', 'image', 0, 800, 600, false],
  ['music-mp3.mp3', 'audio', 20, 0, 0, true],
  ['music-aac.m4a', 'audio', 12, 0, 0, true],
  ['music-opus.ogg', 'audio', 12.0065, 0, 0, true],
  ['music-vorbis.oga', 'audio', 10, 0, 0, true],
  ['music-flac.flac', 'audio', 8, 0, 0, true],
  ['tone-pcm16.wav', 'audio', 3, 0, 0, true],
];
export const SAMPLE_PREFIX = 'sample:';

// ───────────────────────── helpers

function media(p, file) {
  const found = SAMPLE_MEDIA.find(([name]) => name === file);
  const [name, kind, duration, width, height, hasAudio] = found;
  const existing = p.media.find((m) => m.path === SAMPLE_PREFIX + name);
  if (existing) return existing;
  const item = { id: `m${p.media.length + 1}${name.replace(/\W/g, '').slice(0, 10)}`, kind, name, path: SAMPLE_PREFIX + name, webId: null, duration: kind === 'image' ? 5 : duration, width, height, hasAudio, size: 0, thumb: null, generated: null, recorded: false };
  p.media.push(item);
  return item;
}

function music(p, id) {
  const def = MUSIC.find((m) => m.id === id) ?? MUSIC[0];
  const item = { id: `mmusic${id}`, kind: 'audio', name: def.en, path: null, webId: null, duration: def.seconds, width: 0, height: 0, hasAudio: true, size: 0, thumb: null, generated: `music:${id}`, recorded: false };
  if (!p.media.some((m) => m.id === item.id)) p.media.push(item);
  return item;
}

/** The track of a layer: visual layer 0 is the back-most (visual tracks are listed front first), audio layer 0 the first. */
function track(p, kind, layer) {
  const list = () => p.tracks.filter((tr) => tr.kind === kind);
  while (list().length <= layer) {
    const tr = { id: `t${p.tracks.length + 1}${kind[0]}`, kind, name: '', muted: false, hidden: false, locked: false, volume: 1 };
    if (kind === 'visual') p.tracks.unshift(tr); else p.tracks.push(tr);
  }
  const all = list();
  return kind === 'visual' ? all[all.length - 1 - layer] : all[layer];
}

function put(p, clip, layer = 0) {
  return placeClip(p, clip, { at: clip.start, trackId: track(p, clip.type === 'audio' ? 'audio' : 'visual', layer).id });
}

function mediaClip(p, file, start, { duration = null, from = 0, layer = 0, ...fields } = {}) {
  const m = media(p, file);
  const d = duration ?? (m.kind === 'image' ? 4 : m.duration - from);
  const type = m.kind === 'audio' ? 'audio' : m.kind === 'image' ? 'image' : 'video';
  return put(p, makeClip(type, { mediaId: m.id, start, duration: d, in: from, out: from + d * (fields.speed ?? 1), name: file, ...fields }), layer);
}

function background(p, id, start, duration, fields = {}, layer = 0) {
  return put(p, makeClip('background', { start, duration, generator: { ...backgroundById(id).generator }, ...fields }), layer);
}

function text(p, styleId, content, start, duration, { y = 0.5, x = null, layer = 3, ...more } = {}) {
  const style = textStyleById(styleId);
  const { color, size, align, ...rest } = more;
  return put(p, makeClip('text', {
    start, duration, name: content.split('\n')[0],
    text: { ...(style.text ?? {}), content, ...(color ? { color } : {}), ...(size ? { size } : {}), ...(align ? { align } : {}) },
    transform: { ...(style.transform ?? {}), y, ...(x !== null ? { x } : {}) },
    animIn: style.animIn ?? 'fade', animOut: style.animOut ?? 'fade', ...rest,
  }), layer);
}

const sticker = (p, kind, start, duration, { x = 0.5, y = 0.5, scale = 1, layer = 2 } = {}) => put(p, makeClip('sticker', { start, duration, sticker: { kind }, transform: { x, y, scale }, animIn: 'pop', animOut: 'fade' }), layer);
const shape = (p, kind, start, duration, { x = 0.5, y = 0.5, scale = 1, fill = '#ffffff', stroke = '', strokeWidth = 0, layer = 2, ...rest } = {}) => put(p, makeClip('shape', { start, duration, shape: { kind, fill, stroke, strokeWidth }, transform: { x, y, scale }, animIn: 'fade', animOut: 'fade', ...rest }), layer);

function musicClip(p, id, duration, { volume = 0.6, fadeOut = 2, start = 0 } = {}) {
  const m = music(p, id);
  return put(p, makeClip('audio', { mediaId: m.id, start, duration: Math.min(duration, m.duration), in: 0, out: Math.min(duration, m.duration), volume, audioFadeIn: 0.5, audioFadeOut: fadeOut, name: m.name }), 0);
}

// ───────────────────────── the samples: { id, group, icon, aspect, ko: [name, description], en, build(p, lang) }

/** One short scene for each of the first transitions; showing all of them would take too long. */
const SHOWN_TRANSITIONS = TRANSITIONS.filter((tr) => !tr.fam);

export const SAMPLE_PROJECTS = [
  {
    id: 'transitions', group: 'showcase', icon: 'trCross', aspect: '16:9',
    ko: ['전환 효과 27종', '대표 장면 전환을 차례로 보여 줍니다'], en: ['27 transitions', 'The main scene transitions, one after another'],
    build(p, lang) {
      const colors = ['gradient0', 'gradient1', 'gradient2', 'gradient3', 'gradient4', 'gradient5', 'gradient6', 'gradient7', 'gradient8', 'gradient9', 'gradient10', 'gradient11'];
      SHOWN_TRANSITIONS.forEach((tr, i) => {
        background(p, colors[i % colors.length], i * 2, 2, { transition: i ? { kind: tr.id, duration: 0.8 } : null });
        text(p, 'bold', lang === 'en' ? tr.en : tr.ko, i * 2 + 0.3, 1.4, { y: 0.5, size: 110, animIn: 'pop', animOut: 'fade' });
      });
      musicClip(p, 'electro', SHOWN_TRANSITIONS.length * 2);
    },
  },
  {
    id: 'textStyles', group: 'showcase', icon: 'textStyle', aspect: '16:9',
    ko: ['글자 스타일', '제목·자막·하단 자막 스타일과 애니메이션'], en: ['Text styles', 'Titles, subtitles and lower thirds with animation'],
    build(p, lang) {
      background(p, 'aurora', 0, 30);
      const styles = ['bold', 'neon', 'outline', 'banner', 'lowerThird', 'typewriter', 'kinetic', 'handwritten', 'retro', 'cinema'];
      const anims = ['pop', 'flicker', 'zoomIn', 'slideRight', 'slideRight', 'typewriter', 'bounce', 'fade', 'drop', 'blur'];
      styles.forEach((id, i) => {
        const style = textStyleById(id);
        text(p, id, lang === 'en' ? style.en : style.ko, i * 3, 2.8, { y: id === 'lowerThird' ? 0.82 : 0.5, animIn: anims[i] });
      });
      musicClip(p, 'chill', 30);
    },
  },
  {
    id: 'effects', group: 'showcase', icon: 'fxGlitch', aspect: '16:9',
    ko: ['필터와 효과', '색 필터·특수 효과·움직임'], en: ['Filters and effects', 'Colour filters, special effects and motion'],
    build(p, lang) {
      const looks = [['vivid', null], ['cinematic', 'vignette'], ['bw', 'grain'], ['retro', 'vhs'], ['cyber', 'glitch'], ['dream', 'glow'], ['none', 'kaleido'], ['comic', 'halftone']];
      looks.forEach(([filter, effect], i) => {
        background(p, 'particles', i * 3, 3, { filter, effects: effect ? [{ id: effect, amount: 0.6 }] : [], motion: i % 2 ? 'zoomIn' : 'kenBurns', transition: i ? { kind: 'crossfade', duration: 0.6 } : null });
        text(p, 'tag', `${filter}${effect ? ` + ${effect}` : ''}`, i * 3 + 0.3, 2.4, { y: 0.85, animIn: 'slideUp' });
      });
      text(p, 'cinema', L(lang, '필터와 효과', 'Filters and effects'), 0, 2.6, { y: 0.45 });
      musicClip(p, 'retro', 24);
    },
  },
  {
    id: 'graphics', group: 'showcase', icon: 'stickers', aspect: '1:1',
    ko: ['도형과 스티커', '도형·움직이는 스티커·이모지'], en: ['Shapes and stickers', 'Shapes, animated stickers and emoji'],
    build(p, lang) {
      background(p, 'gradient4', 0, 12);
      const shapes = ['star', 'heart', 'burst', 'hexagon', 'speech', 'ring'];
      const fills = ['#facc15', '#e5484d', '#f97316', '#22c55e', '#ffffff', '#0ea5e9'];
      shapes.forEach((kind, i) => shape(p, kind, i * 0.5, 12 - i * 0.5, { x: 0.2 + (i % 3) * 0.3, y: i < 3 ? 0.25 : 0.55, scale: 0.6, fill: fills[i], animIn: 'pop', motion: 'zoomIn' }));
      ['subscribe', 'like', 'bell', 'emojiParty', 'emojiRocket', 'emojiFire'].forEach((kind, i) => sticker(p, kind, 4 + i * 1.2, 7.5 - i, { x: 0.2 + (i % 3) * 0.3, y: i < 3 ? 0.78 : 0.92, scale: 0.7, layer: 3 }));
      text(p, 'bold', L(lang, '그래픽', 'Graphics'), 0, 4, { y: 0.4, size: 120, layer: 4 });
      musicClip(p, 'happy', 12);
    },
  },
  {
    id: 'musicVideo', group: 'showcase', icon: 'music', aspect: '9:16',
    ko: ['뮤직 숏폼', '세로 영상, 장면 전환, 배경 음악'], en: ['Music short', 'Vertical video, transitions and music'],
    build(p, lang) {
      const scenes = ['flow', 'bokeh', 'stars', 'rays', 'bubbles', 'waves'];
      scenes.forEach((id, i) => background(p, id, i * 2.5, 2.5, { transition: i ? { kind: ['zoomIn', 'spin', 'flash', 'slideUp', 'circleOpen'][i - 1], duration: 0.6 } : null, effects: [{ id: 'pulse', amount: 0.3 }] }));
      overlay(p, 'lightLeak', 0, 15);
      ['ONE', 'TWO', 'THREE', 'GO!'].forEach((word, i) => text(p, 'kinetic', word, i * 2.5 + 0.2, 2.2, { y: 0.45, size: 150, animIn: 'zoomIn' }));
      text(p, 'social', L(lang, '좋아요·구독!', 'Like & subscribe!'), 10.5, 4.5, { y: 0.7, animIn: 'bounce' });
      musicClip(p, 'upbeat', 15, { fadeOut: 1.5 });
      addMarker(p, 7.5, L(lang, '후렴', 'Chorus'));
    },
  },
  {
    id: 'brandPromo', group: 'showcase', icon: 'brandKit', aspect: '16:9',
    ko: ['브랜드 홍보', '로고 자리·브랜드 색·하단 자막'], en: ['Brand promo', 'Logo spot, brand colours and lower third'],
    build(p, lang) {
      background(p, 'solid8', 0, 10, { motion: 'kenBurns' });
      shape(p, 'rounded', 0.2, 9.6, { x: 0.5, y: 0.36, scale: 0.9, fill: '#2563eb', animIn: 'zoomIn' });
      text(p, 'bold', L(lang, '회사 이름', 'Company'), 0.6, 9, { y: 0.36, animIn: 'pop' });
      text(p, 'lowerThird', L(lang, '더 나은 내일을 만듭니다', 'Building a better tomorrow'), 2, 7.5, { animIn: 'slideRight' });
      sticker(p, 'starBurst', 4, 5, { x: 0.82, y: 0.2, scale: 0.8 });
      musicClip(p, 'corporate', 10);
    },
  },
  {
    id: 'colorGrading', group: 'showcase', icon: 'adjustSliders', aspect: '16:9',
    ko: ['색 보정', '밝기·대비·채도·색온도를 장면마다 다르게'], en: ['Colour grading', 'Brightness, contrast, saturation and temperature per scene'],
    build(p, lang) {
      const grades = [
        [L(lang, '원본', 'Original'), {}],
        [L(lang, '따뜻하게', 'Warm'), { temperature: 0.6, saturation: 0.2 }],
        [L(lang, '차갑게', 'Cool'), { temperature: -0.6, tint: 0.1 }],
        [L(lang, '강한 대비', 'High contrast'), { contrast: 0.6, shadows: -0.3 }],
        [L(lang, '바랜 필름', 'Faded film'), { fade: 0.5, saturation: -0.4, grain: 0.4 }],
        [L(lang, '비네트', 'Vignette'), { vignette: 0.8, exposure: 0.2 }],
      ];
      grades.forEach(([name, adjust], i) => {
        background(p, 'bokeh', i * 3, 3, { adjust, motion: 'kenBurns', transition: i ? { kind: 'crossfade', duration: 0.5 } : null });
        text(p, 'tag', name, i * 3 + 0.3, 2.4, { y: 0.85, animIn: 'slideUp' });
      });
      musicClip(p, 'ambient', 18);
    },
  },
  {
    id: 'motionTour', group: 'showcase', icon: 'motionPan', aspect: '16:9',
    ko: ['움직임 효과', '확대·축소·이동·켄 번스와 등장 애니메이션'], en: ['Motion tour', 'Zoom, pan, Ken Burns and entrance animations'],
    build(p, lang) {
      const moves = ['zoomIn', 'zoomOut', 'panLeft', 'panRight', 'panUp', 'panDown', 'kenBurns'];
      const anims = ['pop', 'bounce', 'slideLeft', 'slideRight', 'drop', 'spin', 'wipe'];
      moves.forEach((motion, i) => {
        background(p, ['gradient1', 'gradient3', 'gradient5', 'gradient7', 'gradient9', 'gradient11', 'stripes'][i], i * 2.5, 2.5, { motion, transition: i ? { kind: 'slideLeft', duration: 0.5 } : null });
        text(p, 'bold', motion, i * 2.5 + 0.3, 2, { y: 0.45, size: 110, animIn: anims[i] });
      });
      text(p, 'subtitle', L(lang, '장면마다 다른 움직임', 'A different move on every scene'), 0, 2.4, { y: 0.8 });
      musicClip(p, 'upbeat', 17.5);
    },
  },
  {
    id: 'captionsShow', group: 'showcase', icon: 'captions', aspect: '9:16',
    ko: ['자막 쇼', '대사 자막, 강조 글자, 이모지'], en: ['Caption show', 'Spoken captions, highlights and emoji'],
    build(p, lang) {
      background(p, 'flow', 0, 12, { motion: 'zoomIn' });
      const lines = L(lang, ['안녕하세요!', '오늘은 자막을 보여 드릴게요', '한 줄씩 차례로 나타나요', '끝까지 봐 주셔서 고마워요'], ['Hello there!', "Today we're showing captions", 'They appear one line at a time', 'Thanks for watching to the end']);
      lines.forEach((line, i) => put(p, makeClip('caption', { start: i * 3, duration: 3, name: line, text: { content: line }, transform: { y: 0.82 }, animIn: 'fade', animOut: 'fade' }), 4));
      text(p, 'kinetic', L(lang, '자막', 'CAPTIONS'), 0.3, 5, { y: 0.3, size: 140, animIn: 'zoomIn' });
      ['emojiSmile', 'emojiWow', 'emojiClap', 'emojiLove'].forEach((kind, i) => sticker(p, kind, i * 3 + 0.4, 2.4, { x: 0.5, y: 0.55, scale: 1.2 }));
      musicClip(p, 'happy', 12);
    },
  },
  {
    id: 'splitScreen', group: 'showcase', icon: 'layoutPip', aspect: '16:9',
    ko: ['분할 화면', '네 칸·두 칸 배치와 테두리 도형'], en: ['Split screen', 'Four-up and side-by-side layouts with frames'],
    build(p, lang) {
      background(p, 'solid0', 0, 12);
      const quads = [[0.25, 0.25, 'gradient0'], [0.75, 0.25, 'gradient2'], [0.25, 0.75, 'gradient4'], [0.75, 0.75, 'gradient6']];
      quads.forEach(([x, y, id], i) => background(p, id, i * 0.4, 6 - i * 0.4, { transform: { x, y, scale: 0.48 }, animIn: 'zoomIn', animOut: 'fade' }, 1 + i));
      background(p, 'aurora', 6, 6, { transform: { x: 0.25, y: 0.5, scale: 0.48 }, animIn: 'slideRight' }, 1);
      background(p, 'stars', 6, 6, { transform: { x: 0.75, y: 0.5, scale: 0.48 }, animIn: 'slideLeft' }, 2);
      text(p, 'banner', L(lang, '네 칸', 'Four-up'), 0.5, 5, { y: 0.5, layer: 6 });
      text(p, 'banner', L(lang, '두 칸', 'Side by side'), 6.5, 5, { y: 0.88, layer: 6 });
      musicClip(p, 'corporate', 12);
    },
  },
  {
    id: 'codecTour', group: 'media', icon: 'fileVideo', aspect: '16:9',
    ko: ['코덱 둘러보기', 'H.264·HEVC·VP8·VP9·AV1·MOV·AVI 를 이어 붙임'], en: ['Codec tour', 'H.264, HEVC, VP8, VP9, AV1, MOV and AVI in a row'],
    build(p, lang) {
      const files = ['h264-aac-720p30.mp4', 'h264-aac-1080p60.mp4', 'hevc-aac-720p25.mp4', 'vp9-opus-720p30.webm', 'vp8-vorbis-360p30.webm', 'av1-opus-360p24.webm', 'h264-aac.mov', 'mpeg4-mp3.avi', 'prores-proxy.mov'];
      let at = 0;
      files.forEach((file, i) => {
        const clip = mediaClip(p, file, at, { duration: Math.min(4, media(p, file).duration), transition: i ? { kind: 'crossfade', duration: 0.5 } : null, transform: { fit: 'fit' } });
        text(p, 'tag', file, at + 0.2, clip.duration - 0.4, { y: 0.9, size: 44, animIn: 'fade' });
        at += clip.duration;
      });
      text(p, 'subtitle', L(lang, '재생되지 않는 형식에는 표시가 붙습니다', 'Formats this system cannot play are marked'), 0.3, 3.4, { y: 0.1, size: 40 });
    },
  },
  {
    id: 'greenScreen', group: 'media', icon: 'chromaKey', aspect: '16:9',
    ko: ['그린 스크린', '초록 배경을 지우고 다른 배경 위에 합성'], en: ['Green screen', 'Removes the green and composites over a background'],
    build(p, lang) {
      background(p, 'stars', 0, 6);
      mediaClip(p, 'greenscreen-h264.mp4', 0, { layer: 1, chroma: { color: '#00ff00', similarity: 0.4, smoothness: 0.1, spill: 0.3 } });
      text(p, 'lowerThird', L(lang, '크로마 키', 'Chroma key'), 0.5, 5, { animIn: 'slideRight' });
    },
  },
  {
    id: 'pictureInPicture', group: 'media', icon: 'layoutBR', aspect: '16:9',
    ko: ['화면 속 화면', '투명 VP9 오버레이와 작은 화면'], en: ['Picture in picture', 'Transparent VP9 overlay and a small inset'],
    build(p, lang) {
      mediaClip(p, 'h264-aac-720p30.mp4', 0, { duration: 8 });
      mediaClip(p, 'vp9-opus-720p30.webm', 1, { layer: 1, duration: 6, volume: 0, transform: { x: 0.8, y: 0.78, scale: 0.32 }, animIn: 'zoomIn', animOut: 'zoomOut' });
      mediaClip(p, 'vp9-alpha-overlay.webm', 2, { layer: 2, duration: 4 });
      text(p, 'tag', L(lang, '투명 영상', 'Alpha video'), 2.2, 3.6, { y: 0.1, size: 40 });
    },
  },
  {
    id: 'photoStory', group: 'media', icon: 'fileImage', aspect: '4:5',
    ko: ['사진 이야기', 'PNG·JPEG·WebP·BMP·GIF 와 켄 번스 움직임'], en: ['Photo story', 'PNG, JPEG, WebP, BMP and GIF with Ken Burns motion'],
    build(p, lang) {
      const files = ['still-4x5.webp', 'still-1080p.png', 'still-4x3.jpg', 'bars.bmp', 'animated.gif'];
      files.forEach((file, i) => mediaClip(p, file, i * 3.5, { duration: 3.5, motion: ['kenBurns', 'zoomIn', 'panLeft', 'zoomOut', 'none'][i], transition: i ? { kind: ['slideLeft', 'wipeUp', 'circleOpen', 'barnDoor'][i - 1], duration: 0.7 } : null, transform: { fit: 'fill' } }));
      text(p, 'handwritten', L(lang, '우리의 하루', 'Our day'), 0.3, 3, { y: 0.15 });
      mediaClip(p, 'music-mp3.mp3', 0, { duration: 17.5, volume: 0.7, audioFadeOut: 2 });
    },
  },
  {
    id: 'verticalShort', group: 'media', icon: 'aspectTall', aspect: '9:16',
    ko: ['세로 숏폼', '세로 H.264 영상, 속도 조절, 자막'], en: ['Vertical short', 'Vertical H.264, speed change and captions'],
    build(p, lang) {
      mediaClip(p, 'h264-vertical-9x16.mp4', 0, { duration: 3, transform: { fit: 'fill' } });
      mediaClip(p, 'h264-vertical-9x16.mp4', 3, { from: 3, duration: 6, speed: 0.5, transform: { fit: 'fill' }, transition: { kind: 'zoomIn', duration: 0.4 } });
      const cues = L(lang, ['오늘의 한 장면', '천천히 다시 보기'], ['Moment of the day', 'Once more, slowly']);
      cues.forEach((line, i) => put(p, makeClip('caption', { start: i * 4.5, duration: 4.5, name: line, text: { content: line, size: 56, weight: 600, box: '#000000', boxOpacity: 0.6, shadow: false, style: 'caption' }, transform: { y: 0.86 }, animIn: 'fade', animOut: 'fade' }), 4));
    },
  },
  {
    id: 'audioMix', group: 'media', icon: 'music', aspect: '16:9',
    ko: ['오디오 믹스', 'MP3·AAC·Opus·Vorbis·FLAC·WAV, 페이드와 음량'], en: ['Audio mix', 'MP3, AAC, Opus, Vorbis, FLAC and WAV with fades and volume'],
    build(p, lang) {
      background(p, 'waves', 0, 20);
      const files = ['music-aac.m4a', 'music-opus.ogg', 'music-vorbis.oga', 'music-flac.flac'];
      let at = 0;
      files.forEach((file, i) => {
        const m = media(p, file);
        const d = Math.min(5, m.duration);
        put(p, makeClip('audio', { mediaId: m.id, start: at, duration: d, in: 0, out: d, volume: 0.8, audioFadeIn: 0.5, audioFadeOut: 0.5, name: file }), i % 2);
        text(p, 'tag', file, at + 0.2, d - 0.4, { y: 0.8, size: 48, animIn: 'fade' });
        at += d;
      });
      const beep = media(p, 'tone-pcm16.wav');
      put(p, makeClip('audio', { mediaId: beep.id, start: 0, duration: 1, in: 0, out: 1, volume: 0.4, name: beep.name }), 2);
      text(p, 'bold', L(lang, '오디오 믹스', 'Audio mix'), 0, 3, { y: 0.4 });
    },
  },
  {
    id: 'slowMotion', group: 'media', icon: 'speedClip', aspect: '16:9',
    ko: ['슬로 모션', '60 fps 영상을 0.5배·0.25배로 느리게'], en: ['Slow motion', 'A 60 fps video at 0.5× and 0.25×'],
    build(p, lang) {
      mediaClip(p, 'h264-aac-1080p60.mp4', 0, { duration: 2, from: 0 });
      mediaClip(p, 'h264-aac-1080p60.mp4', 2, { duration: 4, from: 2, speed: 0.5, volume: 0, transition: { kind: 'crossfade', duration: 0.4 } });
      mediaClip(p, 'h264-aac-1080p60.mp4', 6, { duration: 4, from: 4, speed: 0.25, volume: 0, transition: { kind: 'crossfade', duration: 0.4 } });
      text(p, 'tag', '1×', 0.2, 1.6, { y: 0.1, size: 56 });
      text(p, 'tag', '0.5×', 2.2, 3.6, { y: 0.1, size: 56 });
      text(p, 'tag', '0.25×', 6.2, 3.6, { y: 0.1, size: 56 });
      text(p, 'cinema', L(lang, '슬로 모션', 'Slow motion'), 0, 2, { y: 0.5 });
    },
  },
  {
    id: 'quadVideo', group: 'media', icon: 'layoutTL', aspect: '16:9',
    ko: ['네 영상 동시에', 'H.264·HEVC·VP9·AV1 을 한 화면에'], en: ['Four videos at once', 'H.264, HEVC, VP9 and AV1 on one screen'],
    build(p, lang) {
      background(p, 'solid0', 0, 6);
      const files = [['h264-aac-720p30.mp4', 0.25, 0.25], ['hevc-aac-720p25.mp4', 0.75, 0.25], ['vp9-opus-720p30.webm', 0.25, 0.75], ['av1-opus-360p24.webm', 0.75, 0.75]];
      files.forEach(([file, x, y], i) => {
        mediaClip(p, file, 0, { duration: Math.min(6, media(p, file).duration), layer: 1 + i, volume: i ? 0 : 1, transform: { x, y, scale: 0.48 }, animIn: 'zoomIn' });
        text(p, 'tag', file.split('-')[0].toUpperCase(), 0.3, 3.5, { x, y: y - 0.2, size: 36, layer: 6 });
      });
    },
  },
  {
    id: 'reverseLoop', group: 'media', icon: 'reverseClip', aspect: '16:9',
    ko: ['거꾸로 재생', 'MOV·AVI 를 앞으로, 다시 거꾸로'], en: ['Reverse loop', 'MOV and AVI forwards, then backwards'],
    build(p, lang) {
      mediaClip(p, 'h264-aac.mov', 0, { duration: 4 });
      mediaClip(p, 'h264-aac.mov', 4, { duration: 4, reverse: true, volume: 0, transition: { kind: 'flash', duration: 0.3 } });
      mediaClip(p, 'mpeg4-mp3.avi', 8, { duration: 4, transition: { kind: 'crossfade', duration: 0.5 } });
      mediaClip(p, 'mpeg4-mp3.avi', 12, { duration: 4, reverse: true, volume: 0, transition: { kind: 'flash', duration: 0.3 } });
      text(p, 'tag', L(lang, '앞으로 ▶', 'Forwards ▶'), 0.2, 3.6, { y: 0.1, size: 48 });
      text(p, 'tag', L(lang, '◀ 거꾸로', '◀ Backwards'), 4.2, 3.6, { y: 0.1, size: 48 });
      text(p, 'tag', L(lang, '앞으로 ▶', 'Forwards ▶'), 8.2, 3.6, { y: 0.1, size: 48 });
      text(p, 'tag', L(lang, '◀ 거꾸로', '◀ Backwards'), 12.2, 3.6, { y: 0.1, size: 48 });
    },
  },
  {
    id: 'beatSlides', group: 'media', icon: 'waveform', aspect: '1:1',
    ko: ['박자 슬라이드', '사진을 음악 박자에 맞춰 바꾸고 마커 표시'], en: ['Beat slides', 'Pictures cut to the beat of the music, with markers'],
    build(p, lang) {
      const files = ['still-1080p.png', 'still-4x3.jpg', 'still-4x5.webp', 'bars.bmp', 'animated.gif', 'still-1080p.png', 'still-4x3.jpg', 'still-4x5.webp'];
      files.forEach((file, i) => {
        mediaClip(p, file, i * 1.5, { duration: 1.5, motion: i % 2 ? 'zoomIn' : 'zoomOut', transition: i ? { kind: ['flash', 'zoomIn', 'slideLeft', 'glitch'][i % 4], duration: 0.3 } : null, transform: { fit: 'fill' } });
        addMarker(p, i * 1.5, `${i + 1}`);
      });
      text(p, 'neon', L(lang, '박자에 맞춰!', 'On the beat!'), 0.2, 3, { y: 0.5 });
      mediaClip(p, 'music-aac.m4a', 0, { duration: 12, volume: 0.8, audioFadeOut: 1.5 });
    },
  },
];

function overlay(p, id, start, duration) {
  return background(p, id, start, duration, {}, 1);
}

export const sampleById = (id) => SAMPLE_PROJECTS.find((s) => s.id === id) ?? null;

/** A new project from a sample. */
export function buildSample(id, { language = 'ko' } = {}) {
  const sample = sampleById(id);
  if (!sample) return null;
  const project = createProject({ name: sample[language === 'en' ? 'en' : 'ko'][0], aspect: sample.aspect });
  sample.build(project, language);
  return project;
}
