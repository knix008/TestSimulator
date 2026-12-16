// Ready-made blocks: small groups of clips (an intro, a countdown, a name bar, breaking news, a collage,
// an outro …) put at the playhead and changed like anything else. Blocks for pictures and videos take
// what is given (the selection, else the project's media) and show a backdrop where there is nothing.
// Pure: a block is { duration, clips, media } for pasteClips. Names are [Korean, English].
import { coverPart, LAYOUTS, placeCells } from './collage.js';
import { backgroundById, textStyleById } from './presets.js';
import { makeClip } from './project.js';

const L = (language, ko, en) => (language === 'en' ? en : ko);

/** Collects clips; layers count from the back (0). Asset packs (packs.js) make their blocks with it too. */
export class Maker {
  constructor({ language, width, height, media }) { Object.assign(this, { language, width, height, media, clips: [] }); this.wide = width / height; this.next = 0; }

  say(ko, en) { return L(this.language, ko, en); }

  add(type, start, duration, layer, fields) { const clip = makeClip(type, { start, duration, ...fields }); this.clips.push({ clip, layer }); return clip; }

  text(style, content, start, duration, { x = 0.5, y = 0.5, size, color, align, animIn = 'fade', animOut = 'fade', layer = 5, width, ...text } = {}) {
    const s = textStyleById(style);
    // Upright and square videos are narrower: the letters follow.
    const k = this.wide < 1 ? 0.72 : this.wide < 1.4 ? 0.85 : 1;
    return this.add('text', start, duration, layer, {
      name: content.split('\n')[0], animIn, animOut, transform: { x, y },
      text: { ...(s.text ?? {}), ...text, content, size: Math.round((size ?? s.text?.size ?? 96) * k), ...(color ? { color } : {}), ...(align ? { align } : {}), ...(width ? { width } : {}) },
    });
  }

  box(x, y, w, h, fill, start, duration, { kind = 'rect', stroke = '', strokeWidth = 0, animIn = 'slideLeft', animOut = 'fade', layer = 3, opacity = 1 } = {}) {
    return this.add('shape', start, duration, layer, { shape: { kind, fill, stroke, strokeWidth, w, h }, transform: { x, y, opacity }, animIn, animOut });
  }

  backdrop(id, start, duration, fields = {}, layer = 0) { return this.add('background', start, duration, layer, { generator: { ...backgroundById(id).generator }, ...fields }); }

  sticker(kind, start, duration, { x = 0.5, y = 0.5, scale = 1, animIn = 'pop', animOut = 'fade', layer = 6 } = {}) { return this.add('sticker', start, duration, layer, { sticker: { kind }, transform: { x, y, scale }, animIn, animOut }); }

  /** The next picture or video in `cell` (fractions of the frame); a backdrop when there is none. */
  picture(start, duration, cell, fields = {}, layer = 1) {
    const { width: W, height: H } = this;
    const m = this.media.length ? this.media[this.next % this.media.length] : null;
    const n = this.next;
    this.next += 1;
    const box = { x: cell.x * W, y: cell.y * H, w: cell.w * W, h: cell.h * H };
    const size = m && m.width && m.height ? m : { width: W, height: H };
    const part = coverPart(size, box);
    const crop = { l: Math.min(0.45, part.x / size.width), t: Math.min(0.45, part.y / size.height) };
    crop.r = crop.l; crop.b = crop.t;
    const transform = { x: (box.x + box.w / 2) / W, y: (box.y + box.h / 2) / H, ...cellScale(size, crop, box, W, H), crop, ...(fields.transform ?? {}) };
    if (!m) return this.add('background', start, duration, layer, { generator: { ...backgroundById(`gradient${(n * 3) % 12}`).generator }, ...fields, transform: { x: transform.x, y: transform.y, scale: Math.min(cell.w, cell.h), fit: 'fit' } });
    const whole = m.kind === 'image' ? 0 : Math.max(0, m.duration - duration);
    const from = whole * 0.2;
    return this.add(m.kind === 'image' ? 'image' : 'video', start, m.kind === 'image' ? duration : Math.min(duration, m.duration || duration), layer, { name: m.name, mediaId: m.id, in: from, out: from + duration, muted: true, ...fields, transform });
  }

  done() {
    const duration = Math.max(...this.clips.map(({ clip }) => clip.start + clip.duration));
    return { duration, clips: this.clips.sort((a, b) => a.layer - b.layer).map(({ clip, layer }) => ({ ...clip, layer })), media: [] };
  }
}

/** The scale (with fit "fit") that makes the cropped picture as wide as the cell. */
export function cellScale(size, crop, box, W, H) {
  const [sw, sh] = [size.width * (1 - crop.l - crop.r), size.height * (1 - crop.t - crop.b)];
  const k = Math.min(W / sw, H / sh);
  return { fit: 'fit', scale: Math.max(box.w / (sw * k), box.h / (sh * k)) };
}

export const BLOCK_GROUPS = [
  { id: 'intro', ko: '인트로', en: 'Intros', icon: 'clapper' }, { id: 'count', ko: '카운트다운', en: 'Countdowns', icon: 'clock' }, { id: 'card', ko: '제목 카드', en: 'Title cards', icon: 'textTitle' },
  { id: 'name', ko: '이름 자막', en: 'Name bars', icon: 'user' }, { id: 'news', ko: '뉴스', en: 'News', icon: 'recordDot' }, { id: 'social', ko: '구독·알림', en: 'Subscribe', icon: 'bell' },
  { id: 'media', ko: '사진·영상 묶음', en: 'Pictures and videos', icon: 'collage' }, { id: 'end', ko: '아웃트로', en: 'Outros', icon: 'flagEnd' },
];
const B = (group, id, ko, en, icon, make) => ({ group, id, ko, en, icon, make });
const full = { x: 0, y: 0, w: 1, h: 1 };

const collage = (index, seconds = 6) => (m) => {
  const cells = placeCells(index, m.width, m.height, 0.02);
  m.backdrop('gradient1', 0, seconds, { transition: null });
  cells.forEach((c, i) => m.picture(0.18 * i, seconds - 0.18 * i, { x: c.x / m.width, y: c.y / m.height, w: c.w / m.width, h: c.h / m.height }, { animIn: ['zoomIn', 'slideUp', 'slideRight', 'slideLeft'][i % 4], animOut: 'fade' }, 1 + i));
};
const countdown = (from, style, look) => (m) => {
  look(m, from);
  for (let i = 0; i < from; i += 1) m.text(style, String(from - i), i, 1, { size: 420, animIn: 'zoomIn', animOut: 'fade' });
};

export const READY_BLOCKS = [
  B('intro', 'introBold', '굵은 제목 인트로', 'Bold title intro', 'trZoomIn', (m) => {
    m.backdrop('flow', 0, 4);
    m.box(0.5, 0.5, 0.62, 0.3, '#111827', 0.2, 3.8, { animIn: 'wipe', opacity: 0.8 });
    m.text('titleHeavyWhite', m.say('제목을 쓰세요', 'YOUR TITLE'), 0.5, 3.5, { y: 0.47, size: 130, animIn: 'slideUp' });
    m.text('plain', m.say('한 줄 설명', 'A short subtitle'), 0.9, 3.1, { y: 0.59, size: 46, animIn: 'fade' });
  }),
  B('intro', 'introCinema', '영화 인트로', 'Cinema intro', 'clapper', (m) => {
    m.backdrop('solid0', 0, 5);
    m.backdrop('particles', 0, 5, { transform: { opacity: 0.5 } }, 1);
    m.text('titleWideGold', m.say('제작 · 내 이름', 'A FILM BY ME'), 0.3, 2, { size: 54, animIn: 'blur' });
    m.text('cinema', m.say('영화 제목', 'THE TITLE'), 2.2, 2.8, { size: 170, animIn: 'blur' });
    m.backdrop('letterbox', 0, 5, {}, 7);
  }),
  B('intro', 'introLogo', '로고 나타내기', 'Logo reveal', 'logo', (m) => {
    m.backdrop('gradient4', 0, 3.6);
    m.box(0.5, 0.45, 0.34, 0.34 * m.wide, '', 0, 3.6, { kind: 'ellipse', stroke: '#ffffff', strokeWidth: 5, animIn: 'zoomIn' });
    m.box(0.5, 0.45, 0.26, 0.26 * m.wide, '#ffffff', 0.25, 3.35, { kind: 'circle', animIn: 'pop' });
    m.text('titleHeavyPurple', 'LOGO', 0.6, 3, { y: 0.45, size: 100, color: '#4c1d95', animIn: 'pop' });
    m.text('plain', m.say('채널 이름', 'Channel name'), 1, 2.6, { y: 0.84, size: 60, animIn: 'slideUp' });
  }),
  B('intro', 'introGlitch', '글리치 인트로', 'Glitch intro', 'fxGlitch', (m) => {
    m.backdrop('noise', 0, 3);
    const title = m.text('titleImpactSky', m.say('지금 시작', 'START NOW'), 0.2, 2.8, { size: 170, animIn: 'flicker' });
    title.effects = [{ id: 'glitch', amount: 0.7 }];
    m.backdrop('overlay-scanlines-blue', 0, 3, {}, 7);
  }),
  B('intro', 'introPictures', '사진 세 장 인트로', 'Three-picture intro', 'trSlideL', (m) => {
    for (let i = 0; i < 3; i += 1) m.picture(i * 0.8, i === 2 ? 2.4 : 0.8, full, { motion: 'zoomIn', transition: i ? { kind: 'whipLeft', duration: 0.3 } : null });
    m.box(0.5, 0.5, 1.2, 1.2, '#000000', 1.6, 2.4, { animIn: 'fade', opacity: 0.4 });
    m.text('titleHeavyYellow', m.say('오늘의 이야기', "TODAY'S STORY"), 1.8, 2.2, { size: 140, animIn: 'bounce' });
  }),
  B('count', 'count3', '3초 카운트다운', '3-second countdown', 'clock', countdown(3, 'titleHeavyWhite', (m, n) => { m.backdrop('gradient7', 0, n); m.sticker('circleDraw', 0, n, { scale: 3, layer: 2 }); })),
  B('count', 'count5', '5초 카운트다운', '5-second countdown', 'clock', countdown(5, 'titleHeavyYellow', (m, n) => { m.backdrop('rays', 0, n); })),
  B('count', 'countFilm', '필름 카운트다운', 'Film leader', 'filmStrip', countdown(5, 'titleSerifWhite', (m, n) => {
    m.backdrop('solid-amber-pale', 0, n, { effects: [{ id: 'oldFilm', amount: 0.9 }] });
    for (const k of [0.62, 0.74]) m.box(0.5, 0.5, k / m.wide, k, '', 0, n, { kind: 'ellipse', stroke: '#3f2e1c', strokeWidth: 1.5, animIn: 'none' });
    m.box(0.5, 0.5, 1.2, 0.006, '#3f2e1c', 0, n, { animIn: 'none' });
    m.box(0.5, 0.5, 0.004, 1.2, '#3f2e1c', 0, n, { animIn: 'none' });
  })),
  B('card', 'chapter', '장 제목', 'Chapter card', 'bookmark', (m) => {
    m.backdrop('solid14', 0, 3);
    m.text('titleWideYellow', m.say('제 1 장', 'CHAPTER 1'), 0.1, 2.9, { y: 0.4, size: 56, animIn: 'fade' });
    m.box(0.5, 0.48, 0.16, 0.008, '#facc15', 0.3, 2.7, { animIn: 'wipe' });
    m.text('titleSerifWhite', m.say('장 제목', 'The chapter title'), 0.5, 2.5, { y: 0.58, size: 110, animIn: 'slideUp' });
  }),
  B('card', 'quote', '인용문', 'Quote', 'speech', (m) => {
    m.backdrop('gradient2', 0, 5);
    m.text('titleSerifWhite', '“', 0, 5, { x: 0.18, y: 0.3, size: 360, animIn: 'pop' });
    m.text('titleSerifWhite', m.say('마음에 남는 한마디를\n여기에 적으세요', 'Write the words\nthat stay with you'), 0.4, 4.6, { size: 84, animIn: 'blur' });
    m.text('plain', m.say('— 말한 사람', '— Who said it'), 1, 4, { y: 0.76, size: 46 });
  }),
  B('card', 'fact', '숫자 강조', 'Big number', 'charts', (m) => {
    m.backdrop('gradient9', 0, 4);
    m.text('titleHeavyWhite', '87%', 0.2, 3.8, { y: 0.44, size: 300, animIn: 'zoomIn' });
    m.text('plain', m.say('이 숫자가 뜻하는 것', 'What this number means'), 0.8, 3.2, { y: 0.7, size: 60, animIn: 'slideUp' });
  }),
  B('card', 'question', '질문 카드', 'Question', 'question', (m) => {
    m.backdrop('gradient6', 0, 4);
    m.text('titleHeavyYellow', '?', 0, 4, { y: 0.34, size: 320, animIn: 'bounce' });
    m.text('titleHeavyWhite', m.say('여러분이라면\n어떻게 하시겠어요?', 'What would\nyou do?'), 0.4, 3.6, { y: 0.7, size: 92, animIn: 'slideUp' });
  }),
  B('name', 'nameBar', '이름 막대', 'Name bar', 'user', (m) => {
    m.box(0.24, 0.83, 0.4, 0.13, '#2563eb', 0, 5, { animIn: 'wipe' });
    m.box(0.045, 0.83, 0.012, 0.13, '#facc15', 0, 5, { animIn: 'slideUp' });
    m.text('plain', m.say('홍길동', 'Alex Kim'), 0.3, 4.7, { x: 0.245, y: 0.805, size: 58, align: 'left', width: 0.36, weight: 800, animIn: 'slideLeft' });
    m.text('plain', m.say('직책 또는 설명', 'Role or description'), 0.45, 4.55, { x: 0.245, y: 0.865, size: 34, align: 'left', width: 0.36, weight: 500, animIn: 'slideLeft' });
  }),
  B('name', 'nameBox', '이름 상자', 'Name box', 'user', (m) => {
    m.box(0.22, 0.82, 0.34, 0.16, '#ffffff', 0, 5, { kind: 'rounded', animIn: 'pop' });
    m.text('plain', m.say('홍길동', 'Alex Kim'), 0.25, 4.75, { x: 0.22, y: 0.795, size: 56, color: '#111827', shadow: false, width: 0.32, weight: 800 });
    m.text('plain', m.say('직책 또는 설명', 'Role or description'), 0.35, 4.65, { x: 0.22, y: 0.865, size: 32, color: '#6b7280', shadow: false, width: 0.32, weight: 500 });
  }),
  B('name', 'nameLine', '밑줄 이름', 'Underlined name', 'lineTool', (m) => {
    m.text('plain', m.say('홍길동', 'Alex Kim'), 0.1, 4.9, { x: 0.28, y: 0.78, size: 72, align: 'left', width: 0.44, weight: 800, animIn: 'slideUp' });
    m.box(0.2, 0.83, 0.28, 0.008, '#22d3ee', 0.3, 4.7, { animIn: 'wipe' });
    m.text('plain', m.say('직책 또는 설명', 'Role or description'), 0.5, 4.5, { x: 0.28, y: 0.875, size: 36, align: 'left', width: 0.44, weight: 500 });
  }),
  B('name', 'namePlace', '장소 자막', 'Place caption', 'flag', (m) => {
    m.sticker('pin', 0, 5, { x: 0.08, y: 0.16, scale: 0.6, animIn: 'drop' });
    m.text('plain', m.say('서울, 대한민국', 'Seoul, Korea'), 0.4, 4.6, { x: 0.36, y: 0.16, size: 56, align: 'left', width: 0.46, weight: 800, animIn: 'typewriter' });
  }),
  B('news', 'breaking', '뉴스 속보', 'Breaking news', 'recordDot', (m) => {
    m.box(0.5, 0.88, 1.02, 0.16, '#0f172a', 0, 6, { animIn: 'slideUp' });
    m.box(0.14, 0.775, 0.24, 0.07, '#dc2626', 0.15, 5.85, { animIn: 'wipe' });
    m.text('plain', m.say('속보', 'BREAKING NEWS'), 0.3, 5.7, { x: 0.14, y: 0.775, size: 40, width: 0.24, weight: 900, shadow: false, animIn: 'flicker' });
    m.text('plain', m.say('여기에 뉴스 제목을 쓰세요', 'Write the headline here'), 0.4, 5.6, { x: 0.5, y: 0.865, size: 62, width: 0.94, align: 'left', weight: 800, animIn: 'slideLeft' });
    m.text('plain', m.say('자세한 내용을 한 줄로 적습니다', 'One more line with the details'), 0.6, 5.4, { x: 0.5, y: 0.93, size: 34, width: 0.94, align: 'left', weight: 500 });
  }),
  B('news', 'ticker', '흐르는 자막', 'Ticker', 'trSlideL', (m) => {
    m.box(0.5, 0.95, 1.02, 0.08, '#b91c1c', 0, 10, { animIn: 'slideUp' });
    const line = m.text('plain', m.say('첫 번째 소식을 여기에 쓰세요   ●   두 번째 소식   ●   세 번째 소식', 'The first item goes here   ●   The second item   ●   The third item'), 0, 10, { y: 0.95, size: 40, width: 1.5, weight: 700, shadow: false, animIn: 'none', animOut: 'none' });
    line.keyframes = { x: [{ t: 0, v: 1.7, ease: 'linear' }, { t: 10, v: -0.7, ease: 'linear' }] };
  }),
  B('news', 'liveBadge', '생방송 표시', 'Live badge', 'recordDot', (m) => {
    m.box(0.1, 0.1, 0.13, 0.075, '#dc2626', 0, 8, { kind: 'rounded', animIn: 'pop' });
    m.text('plain', m.say('● 생방송', '● LIVE'), 0.1, 7.9, { x: 0.1, y: 0.1, size: 38, width: 0.14, weight: 900, shadow: false });
  }),
  B('social', 'subscribe', '구독 버튼', 'Subscribe', 'bell', (m) => {
    m.sticker('subscribe', 0, 4, { x: 0.5, y: 0.82 });
    m.sticker('bell', 0.6, 3.4, { x: 0.72, y: 0.82, scale: 0.7 });
  }),
  B('social', 'likeBell', '좋아요·구독·알림', 'Like, subscribe, bell', 'bell', (m) => {
    m.sticker('like', 0, 5, { x: 0.32, y: 0.48 });
    m.sticker('subscribe', 0.4, 4.6, { x: 0.5, y: 0.48, scale: 0.9 });
    m.sticker('bell', 0.8, 4.2, { x: 0.68, y: 0.48 });
    m.text('titleHeavyWhite', m.say('잊지 마세요!', "Don't forget!"), 0.2, 4.8, { y: 0.74, size: 90, animIn: 'bounce' });
  }),
  B('social', 'follow', '소셜 계정', 'Social account', 'link', (m) => {
    m.box(0.5, 0.85, 0.36, 0.11, '#111827', 0, 5, { kind: 'rounded', animIn: 'slideUp', opacity: 0.88 });
    m.text('plain', '@my_channel', 0.3, 4.7, { y: 0.85, size: 54, width: 0.34, weight: 800, animIn: 'typewriter' });
  }),
  B('media', 'collageTwo', '콜라주 2칸', 'Collage of two', 'collage', collage(LAYOUTS[2][0])),
  B('media', 'collageThree', '콜라주 3칸', 'Collage of three', 'collage', collage(LAYOUTS[3][2])),
  B('media', 'collageFour', '콜라주 4칸', 'Collage of four', 'collage', collage(LAYOUTS[4][0])),
  B('media', 'collageSix', '콜라주 6칸', 'Collage of six', 'collage', collage(LAYOUTS[6][4])),
  B('media', 'quickCut', '빠른 컷', 'Quick cuts', 'scissors', (m) => { for (let i = 0; i < 10; i += 1) m.picture(i * 0.4, 0.4, full, { motion: i % 2 ? 'zoomOut' : 'zoomIn', ...(i % 3 === 2 ? { transition: { kind: 'zoomBlur', duration: 0.2 } } : {}) }); }),
  B('media', 'photoDrop', '사진 떨어뜨리기', 'Dropping photos', 'picture', (m) => {
    m.backdrop('gradient3', 0, 6);
    [[0.3, 0.45, -8], [0.7, 0.4, 7], [0.42, 0.62, 4], [0.62, 0.6, -5]].forEach(([x, y, rotation], i) => {
      m.box(x, y, 0.4, 0.44, '#ffffff', i * 0.9, 6 - i * 0.9, { animIn: 'drop', layer: 1 + i * 2 }).transform.rotation = rotation;
      m.picture(i * 0.9, 6 - i * 0.9, { x: x - 0.185, y: y - 0.195, w: 0.37, h: 0.39 }, { animIn: 'drop', animOut: 'fade' }, 2 + i * 2).transform.rotation = rotation;
    });
  }),
  B('media', 'beforeAfter', '전후 비교', 'Before and after', 'trDoors', (m) => {
    for (const [i, word] of [m.say('전', 'BEFORE'), m.say('후', 'AFTER')].entries()) {
      m.picture(0, 6, { x: i * 0.5, y: 0, w: 0.5, h: 1 }, { animIn: i ? 'slideRight' : 'slideLeft' });
      m.text('titleBoxedWhite', word, 0.5, 5.5, { x: 0.25 + i * 0.5, y: 0.9, size: 56, width: 0.4 });
    }
    m.box(0.5, 0.5, 0.005, 1.02, '#ffffff', 0, 6, { animIn: 'fade' });
  }),
  B('end', 'endThanks', '감사 인사', 'Thank you', 'heart', (m) => {
    m.backdrop('gradient5', 0, 4);
    m.text('titleHeavyWhite', m.say('시청해 주셔서 감사합니다', 'Thanks for watching'), 0.3, 3.7, { y: 0.48, size: 110, animIn: 'zoomIn' });
    m.sticker('hearts', 0.8, 3.2, { y: 0.75 });
  }),
  B('end', 'endNext', '다음 영상 자리', 'End screen', 'skipEnd', (m) => {
    m.backdrop('gradient8', 0, 10);
    m.text('titleHeavyWhite', m.say('다음 영상도 보세요', 'Watch next'), 0.2, 9.8, { y: 0.14, size: 84, animIn: 'slideDown' });
    for (const x of [0.27, 0.73]) m.box(x, 0.52, 0.38, 0.38, '#000000', 0.4, 9.6, { kind: 'rounded', stroke: '#ffffff', strokeWidth: 5, animIn: 'pop', opacity: 0.55 });
    m.sticker('subscribe', 1, 9, { y: 0.88, scale: 0.8 });
  }),
  B('end', 'credits', '올라가는 크레딧', 'Rolling credits', 'captions', (m) => {
    m.backdrop('solid0', 0, 12);
    const roll = m.text('plain', m.say('감독\n내 이름\n\n출연\n이름 하나\n이름 둘\n\n촬영 · 편집\n내 이름\n\n음악\n내 라이브러리\n\n감사합니다', 'Directed by\nMy name\n\nCast\nFirst name\nSecond name\n\nCamera · Editing\nMy name\n\nMusic\nMy library\n\nThank you'), 0, 12, { size: 52, lineHeight: 1.5, weight: 500, animIn: 'none', animOut: 'none' });
    roll.keyframes = { y: [{ t: 0, v: 1.6, ease: 'linear' }, { t: 12, v: -0.6, ease: 'linear' }] };
  }),
];
export const readyBlockById = (id) => READY_BLOCKS.find((b) => b.id === id) ?? null;

/** A block for a project of this size. `media`: pictures and videos to show in it. */
export function makeReadyBlock(id, { language = 'ko', width = 1920, height = 1080, media = [] } = {}) {
  const def = readyBlockById(id);
  if (!def) return null;
  const maker = new Maker({ language, width, height, media: media.filter((m) => m.kind === 'image' || (m.kind === 'video' && m.duration > 0.1)) });
  def.make(maker);
  return maker.done();
}
