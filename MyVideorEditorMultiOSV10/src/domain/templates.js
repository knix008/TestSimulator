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
  ['endScreen', 'skipEnd', '16:9', (p, lang) => {
    background(p, 'gradient8', 0, 10, { motion: 'zoomIn' });
    text(p, 'bold', L(lang, '시청해 주셔서 감사합니다', 'Thanks for watching'), 0.3, 9.4, { y: 0.2, size: 80, animIn: 'slideDown' });
    shape(p, 'rounded', 1, 9, { x: 0.3, y: 0.58, scale: 0.7, fill: 'rgba(255,255,255,0.14)', stroke: '#ffffff', strokeWidth: 3 });
    shape(p, 'rounded', 1.3, 8.7, { x: 0.7, y: 0.58, scale: 0.7, fill: 'rgba(255,255,255,0.14)', stroke: '#ffffff', strokeWidth: 3 });
    text(p, 'subtitle', L(lang, '다음 영상', 'Next video'), 1.5, 8.5, { x: 0.3, y: 0.58, size: 44 });
    text(p, 'subtitle', L(lang, '추천 영상', 'Recommended'), 1.8, 8.2, { x: 0.7, y: 0.58, size: 44 });
    sticker(p, 'subscribe', 3, 7, { x: 0.5, y: 0.88, scale: 0.9 });
    sticker(p, 'bell', 3.5, 6.5, { x: 0.68, y: 0.88, scale: 0.6 });
  }],
  // ── intros and outros
  ['logoReveal', 'logo', '16:9', (p, lang) => {
    background(p, 'stars', 0, 6, { motion: 'zoomIn' });
    shape(p, 'ring', 0.3, 5.4, { x: 0.5, y: 0.42, scale: 0.9, fill: 'rgba(0,0,0,0)', stroke: '#ffd60a', strokeWidth: 6 });
    sticker(p, 'starBurst', 0.6, 2, { x: 0.5, y: 0.42, scale: 1.4 });
    text(p, 'decoMetalGold', L(lang, '로고', 'LOGO'), 1, 4.6, { y: 0.42, size: 120, animIn: 'zoomIn' });
    text(p, 'subSpacedWhite', L(lang, '브랜드 이름', 'Brand name'), 2, 3.6, { y: 0.7, animIn: 'blur' });
    overlay(p, 'lightLeak', 0, 6);
  }],
  ['minimalIntro', 'clapper', '16:9', (p, lang) => {
    background(p, 'solid0', 0, 5);
    shape(p, 'line', 0.5, 4.2, { x: 0.5, y: 0.58, scale: 0.6, fill: '#ffffff', stroke: '#ffffff', strokeWidth: 3 });
    text(p, 'titleWideWhite', L(lang, '새로운 시작', 'A new beginning'), 0.4, 4.2, { y: 0.47 });
    text(p, 'subSmallWhite', L(lang, '2026 · 짧은 영상', '2026 · A short film'), 1.4, 3.2, { y: 0.66, animIn: 'fade' });
  }],
  ['outroSubscribe', 'share', '9:16', (p, lang) => {
    background(p, 'flow', 0, 8);
    text(p, 'titleHeavyWhite', L(lang, '봐 주셔서 고마워요', 'Thanks for watching'), 0.3, 7.4, { y: 0.28, size: 110, animIn: 'slideDown' });
    sticker(p, 'subscribe', 1.2, 6.5, { x: 0.5, y: 0.55, scale: 1.4 });
    sticker(p, 'bell', 1.8, 5.9, { x: 0.78, y: 0.55, scale: 0.9 });
    text(p, 'socialSwipePink', L(lang, '다음 영상도 기대해 주세요', 'See you in the next one'), 2.5, 5.2, { y: 0.78 });
  }],
  // ── social stories (9:16)
  ['storyProduct', 'star', '9:16', (p, lang) => {
    background(p, 'gradient3', 0, 4, { motion: 'zoomIn' });
    background(p, 'gradient10', 4, 4, { transition: 'slideUp', motion: 'zoomOut' });
    text(p, 'socialBadgeYellow', L(lang, '신제품', 'NEW'), 0.2, 3.6, { x: 0.5, y: 0.14 });
    text(p, 'titleGradientWhite', L(lang, '드디어 나왔어요', 'It is finally here'), 0.4, 3.4, { y: 0.4 });
    sticker(p, 'new', 0.8, 3, { x: 0.78, y: 0.25 });
    text(p, 'subGlassWhite', L(lang, '여기에 제품 사진을 넣으세요', 'Put your product photo here'), 4.2, 3.6, { y: 0.55 });
    text(p, 'socialActionYellow', L(lang, '프로필 링크에서 확인', 'Link in bio'), 5, 2.8, { y: 0.82 });
  }],
  ['storyPoll', 'question', '9:16', (p, lang) => {
    background(p, 'gradient1', 0, 9);
    text(p, 'socialQuestionBlue', L(lang, '여러분의 선택은?', 'Which one do you pick?'), 0.3, 8.4, { y: 0.22, size: 84 });
    shape(p, 'rounded', 1, 7.8, { x: 0.5, y: 0.48, scale: 0.75, fill: 'rgba(255,255,255,0.18)', stroke: '#ffffff', strokeWidth: 3 });
    shape(p, 'rounded', 1.3, 7.5, { x: 0.5, y: 0.7, scale: 0.75, fill: 'rgba(255,255,255,0.18)', stroke: '#ffffff', strokeWidth: 3 });
    text(p, 'titleHeavyWhite', L(lang, 'A. 커피', 'A. Coffee'), 1.4, 7.4, { y: 0.48, size: 80 });
    text(p, 'titleHeavyYellow', L(lang, 'B. 차', 'B. Tea'), 1.7, 7.1, { y: 0.7, size: 80 });
    sticker(p, 'emojiWow', 3, 5.5, { x: 0.82, y: 0.88, scale: 0.9 });
  }],
  ['storyTips', 'bulb', '9:16', (p, lang) => {
    background(p, 'solid10', 0, 12);
    text(p, 'socialHypeYellow', L(lang, '꿀팁 3가지', '3 quick tips'), 0, 3, { y: 0.35, size: 130 });
    sticker(p, 'emojiRocket', 0.3, 2.6, { x: 0.5, y: 0.58, scale: 1.3 });
    [1, 2, 3].forEach((n) => {
      text(p, 'socialNumberYellow', String(n), n * 3, 3, { y: 0.3 });
      text(p, 'subSolidWhite', L(lang, `${n}번째 팁을 여기에 쓰세요`, `Write tip ${n} here`), n * 3 + 0.3, 2.6, { y: 0.6, size: 72 });
    });
  }],
  ['reelHook', 'speed', '9:16', (p, lang) => {
    background(p, 'noise', 0, 0.5);
    background(p, 'gradient9', 0.5, 6.5, { motion: 'kenBurns' });
    text(p, 'socialGlitchRed', L(lang, '잠깐! 이거 모르면 손해', 'Wait! You need this'), 0.5, 3, { y: 0.4 });
    text(p, 'subKaraokeYellow', L(lang, '끝까지 보면 알게 돼요', 'Watch till the end'), 3.5, 3.5, { y: 0.7 });
    sticker(p, 'emojiFire', 0.7, 2.5, { x: 0.5, y: 0.6, scale: 1.2 });
    sticker(p, 'arrowBounce', 4, 3, { x: 0.5, y: 0.86 });
  }],
  // ── products and sales
  ['productLaunch', 'launcher', '16:9', (p, lang) => {
    background(p, 'particles', 0, 4);
    background(p, 'rays', 4, 6, { transition: 'flash' });
    text(p, 'titleTechSky', L(lang, '공개합니다', 'Introducing'), 0.4, 3.2, { y: 0.45 });
    text(p, 'titleStackedWhite', L(lang, '제품 이름', 'Product name'), 4.3, 5.4, { y: 0.32 });
    text(p, 'subCleanWhite', L(lang, '더 가볍게, 더 빠르게', 'Lighter. Faster.'), 5, 4.6, { y: 0.52, color: '#111111', shadow: false });
    text(p, 'socialActionBlue', L(lang, '지금 예약하기', 'Pre-order now'), 6, 3.6, { y: 0.78 });
  }],
  ['flashSale', 'money', '9:16', (p, lang) => {
    background(p, 'stripes', 0, 8);
    shape(p, 'burst', 0.2, 7.6, { x: 0.5, y: 0.38, scale: 1.6, fill: '#e5484d' });
    text(p, 'socialTrendingYellow', L(lang, '반짝 세일', 'FLASH SALE'), 0.4, 7.2, { y: 0.36, size: 120 });
    text(p, 'socialPriceYellow', '-70%', 1.2, 6.4, { y: 0.58 });
    text(p, 'socialLiveRed', L(lang, '오늘만', 'Today only'), 1.8, 5.8, { x: 0.5, y: 0.14 });
    sticker(p, 'countdown', 2.5, 5, { x: 0.5, y: 0.8, scale: 1.2 });
  }],
  ['bigSale', 'tag', '1:1', (p, lang) => {
    background(p, 'solid0', 0, 8);
    overlay(p, 'confetti', 0, 8, 'confetti');
    text(p, 'decoExtrudedGold', L(lang, '연말 대방출', 'YEAR-END SALE'), 0.3, 7.4, { y: 0.32, size: 110 });
    text(p, 'socialTiltedRed', L(lang, '최대 80% 할인', 'Up to 80% off'), 1, 6.6, { y: 0.55 });
    text(p, 'subSpacedWhite', L(lang, '11월 27일 ~ 12월 1일', 'Nov 27 – Dec 1'), 2, 5.6, { y: 0.74 });
    sticker(p, 'sale', 2.5, 5, { x: 0.82, y: 0.12, scale: 0.9 });
  }],
  ['couponCode', 'percent', '4:5', (p, lang) => {
    background(p, 'gradient11', 0, 8);
    shape(p, 'rounded', 0.5, 7, { x: 0.5, y: 0.56, fill: '#ffffff', stroke: '#111111', strokeWidth: 4, w: 0.8, h: 0.26 });
    text(p, 'titleBoxedRed', L(lang, '쿠폰 선물', 'A gift for you'), 0.3, 7.4, { y: 0.2, size: 90 });
    text(p, 'quoteTypedWhite', 'WELCOME15', 1, 6.5, { y: 0.5, color: '#111111', size: 90 });
    text(p, 'subCleanWhite', L(lang, '첫 주문 15% 할인', '15% off your first order'), 1.5, 6, { y: 0.62, color: '#111111', shadow: false });
    text(p, 'socialSubscribeRed', L(lang, '지금 사용하기', 'Use it now'), 2, 5.5, { y: 0.86 });
  }],
  // ── recipes and how-tos
  ['recipe', 'notes', '16:9', (p, lang) => {
    background(p, 'gradient11', 0, 16);
    text(p, 'quoteScriptLineCream', L(lang, '오늘의 요리', "Today's recipe"), 0, 4, { y: 0.4, color: '#3b2f2f' });
    text(p, 'lowerCardOrange', L(lang, '재료: 달걀 2개 · 우유 · 버터', 'Eggs ×2 · Milk · Butter'), 1, 3, { animIn: 'slideRight' });
    ['재료를 준비해요', '섞어 주세요', '약불에 익혀요'].forEach((ko, i) => {
      const en = ['Get everything ready', 'Mix it well', 'Cook on low heat'][i];
      text(p, 'lowerSquareOrange', L(lang, `${i + 1}단계 · ${ko}`, `Step ${i + 1} · ${en}`), 4 + i * 4, 3.8);
    });
    sticker(p, 'emojiThumbs', 13, 3, { x: 0.82, y: 0.3, scale: 1.2 });
  }],
  ['recipeShort', 'list', '9:16', (p, lang) => {
    background(p, 'solid15', 0, 10);
    text(p, 'quoteMarkerGold', L(lang, '1분 레시피', '1-minute recipe'), 0, 3, { y: 0.2 });
    text(p, 'subMarkerYellow', L(lang, '여기에 요리 영상을 넣으세요', 'Put your cooking clip here'), 0.5, 9.5, { y: 0.5 });
    text(p, 'socialCommentGreen', L(lang, '저장해 두고 따라 해 보세요', 'Save it and try it later'), 6, 4, { y: 0.82 });
    sticker(p, 'emojiLove', 6.5, 3.5, { x: 0.82, y: 0.7 });
  }],
  ['stepByStep', 'listTool', '16:9', (p, lang) => {
    background(p, 'solid1', 0, 16);
    shape(p, 'rect', 0, 16, { x: 0.5, y: 0.04, fill: '#2563eb', w: 1, h: 0.08 });
    text(p, 'titleHeavyWhite', L(lang, '따라 하기', 'Step by step'), 0, 3.5, { y: 0.42, color: '#111827', shadow: false });
    [1, 2, 3].forEach((n) => {
      text(p, 'socialNumberPurple', String(n), 3.5 + (n - 1) * 4, 4, { x: 0.18, y: 0.5, size: 200 });
      text(p, 'subCleanWhite', L(lang, `${n}단계를 설명하세요`, `Describe step ${n}`), 3.7 + (n - 1) * 4, 3.8, { x: 0.58, y: 0.5, color: '#111827', shadow: false, align: 'left' });
    });
  }],
  ['unboxing', 'packageFile', '16:9', (p, lang) => {
    background(p, 'bokeh', 0, 10);
    text(p, 'socialStickerYellow', L(lang, '언박싱!', 'Unboxing!'), 0.3, 3.5, { y: 0.4 });
    sticker(p, 'emojiParty', 0.6, 3, { x: 0.75, y: 0.3 });
    text(p, 'lowerPillPurple', L(lang, '여기에 개봉 영상을 넣으세요', 'Put your unboxing clip here'), 3.8, 6);
    text(p, 'socialCommentPurple', L(lang, '별점: ★★★★☆', 'Rating: ★★★★☆'), 6, 3.8, { x: 0.75, y: 0.25 });
  }],
  ['beforeAfter', 'columns', '16:9', (p, lang) => {
    background(p, 'solid2', 0, 8);
    shape(p, 'rect', 0, 8, { x: 0.5, y: 0.5, fill: '#ffffff', w: 0.006, h: 1 });
    text(p, 'socialBadgeBlue', L(lang, '전', 'BEFORE'), 0.3, 7.4, { x: 0.25, y: 0.12 });
    text(p, 'socialBadgeGreen', L(lang, '후', 'AFTER'), 0.6, 7.1, { x: 0.75, y: 0.12 });
    text(p, 'subGlassWhite', L(lang, '왼쪽에 전, 오른쪽에 후 영상을 넣으세요', 'Put "before" on the left and "after" on the right'), 1, 6.6, { y: 0.88 });
  }],
  // ── news and sports
  ['breakingNews', 'warning', '16:9', (p, lang) => {
    background(p, 'gradient8', 0, 10);
    shape(p, 'rect', 0, 10, { x: 0.5, y: 0.86, fill: '#111827', w: 1, h: 0.12 });
    text(p, 'socialLiveRed', L(lang, '속보', 'BREAKING'), 0.2, 9.6, { x: 0.1, y: 0.1 });
    text(p, 'titleBoxedWhite', L(lang, '여기에 머리기사를 쓰세요', 'Your headline here'), 0.5, 9.3, { y: 0.45, size: 90 });
    text(p, 'lowerNewsRed', L(lang, '자세한 소식은 잠시 뒤에 전해 드립니다', 'More details in a moment'), 1, 8.8);
  }],
  ['weeklyNews', 'globe', '16:9', (p, lang) => {
    background(p, 'waves', 0, 12);
    text(p, 'titleFramedSky', L(lang, '이번 주 소식', 'This week'), 0, 3.5, { y: 0.45 });
    ['첫 번째 소식', '두 번째 소식', '세 번째 소식'].forEach((ko, i) => {
      text(p, 'lowerBarBlue', L(lang, ko, ['First story', 'Second story', 'Third story'][i]), 3.5 + i * 2.8, 2.6);
    });
    text(p, 'subTopWhite', L(lang, '매주 월요일 업데이트', 'New every Monday'), 3.5, 8.5);
  }],
  ['sportsHighlight', 'flag', '16:9', (p, lang) => {
    background(p, 'grid', 0, 10, { motion: 'zoomIn' });
    text(p, 'titleImpactYellow', L(lang, '오늘의 하이라이트', "Today's highlights"), 0.2, 3.4, { y: 0.42 });
    text(p, 'socialNumberGreen', '3 : 1', 3.6, 3, { y: 0.45 });
    text(p, 'lowerRaisedGreen', L(lang, '여기에 경기 장면을 넣으세요', 'Put your match clips here'), 6.6, 3.4);
    sticker(p, 'fire', 3.8, 2.6, { x: 0.82, y: 0.3 });
  }],
  ['matchDay', 'calendar', '1:1', (p, lang) => {
    background(p, 'gradient2', 0, 8);
    text(p, 'socialTrendingGreen', L(lang, '경기 날', 'MATCH DAY'), 0.3, 7.4, { y: 0.24 });
    text(p, 'titleHeavyWhite', L(lang, '우리 팀 vs 상대 팀', 'Home vs Away'), 1, 6.6, { y: 0.48, size: 90 });
    text(p, 'subSolidYellow', L(lang, '토요일 오후 3시 · 시민 경기장', 'Sat 3 PM · City Stadium'), 1.6, 6, { y: 0.68 });
    sticker(p, 'emojiClap', 2.5, 5, { x: 0.5, y: 0.86 });
  }],
  // ── wedding and real estate
  ['wedding', 'trHeart', '16:9', (p, lang) => {
    background(p, 'gradient7', 0, 10, { motion: 'zoomIn' });
    overlay(p, 'lightLeak', 0, 10);
    text(p, 'quoteCalligraphyPink', L(lang, '우리 결혼합니다', 'We are getting married'), 0.5, 5, { y: 0.42 });
    text(p, 'quoteElegantWhite', L(lang, '민준 & 서연', 'James & Emily'), 1.5, 4, { y: 0.62 });
    text(p, 'quoteSerifWhite', L(lang, '2026년 5월 16일 토요일', 'Saturday, May 16, 2026'), 5.5, 4.5, { y: 0.5 });
    sticker(p, 'hearts', 1, 9, { x: 0.5, y: 0.75 });
  }],
  ['saveTheDate', 'calendar', '4:5', (p, lang) => {
    background(p, 'solid12', 0, 8);
    shape(p, 'frame', 0, 8, { x: 0.5, y: 0.5, scale: 0.92, fill: '#c08a3e' });
    text(p, 'quoteElegantGold', L(lang, '날짜를 비워 두세요', 'Save the date'), 0.4, 7.4, { y: 0.28, color: '#7c4a03' });
    text(p, 'quoteScriptPink', L(lang, '지우 & 하준', 'Mia & Leo'), 1, 6.8, { y: 0.47, color: '#9d174d' });
    text(p, 'quotePoemCream', L(lang, '10월 10일 · 서울', 'October 10 · Seoul'), 1.8, 6, { y: 0.66, color: '#3b2f2f' });
  }],
  ['realEstate', 'home', '16:9', (p, lang) => {
    background(p, 'gradient5', 0, 4, { motion: 'kenBurns' });
    background(p, 'gradient2', 4, 4, { motion: 'panLeft', transition: 'wipeLeft' });
    background(p, 'gradient0', 8, 4, { motion: 'zoomIn', transition: 'crossfade' });
    text(p, 'lowerCardGreen', L(lang, '햇살 가득한 3룸 아파트', 'Sunny 3-bedroom flat'), 0.4, 3.4);
    text(p, 'lowerCornerGreen', L(lang, '거실 · 34평', 'Living room · 110 m²'), 4.3, 3.4);
    text(p, 'socialPriceGreen', L(lang, '5억 2천', '$520,000'), 8.3, 3.4, { y: 0.45 });
    sticker(p, 'pin', 8.5, 3.2, { x: 0.25, y: 0.42 });
  }],
  ['openHouse', 'key', '1:1', (p, lang) => {
    background(p, 'solid14', 0, 8);
    text(p, 'titleBoxedSky', L(lang, '오픈 하우스', 'OPEN HOUSE'), 0.3, 7.4, { y: 0.25 });
    text(p, 'subCleanWhite', L(lang, '일요일 오후 1시 ~ 4시', 'Sunday 1 – 4 PM'), 1, 6.6, { y: 0.5, color: '#1f2937', shadow: false });
    text(p, 'lowerPlaceGreen', L(lang, '행복로 12', '12 Maple Street'), 1.5, 6, { x: 0.5, y: 0.68, align: 'center' });
    sticker(p, 'pin', 2, 5.6, { x: 0.5, y: 0.86 });
  }],
  // ── education
  ['lecture', 'presentation', '16:9', (p, lang) => {
    background(p, 'solid2', 0, 15);
    text(p, 'titleSerifWhite', L(lang, '1강 · 들어가며', 'Lesson 1 · Introduction'), 0, 4, { y: 0.42 });
    text(p, 'lowerCodePurple', L(lang, '김교수 · 컴퓨터공학', 'Prof. Lee · Computer Science'), 0.8, 3.2);
    text(p, 'subCleanWhite', L(lang, '• 오늘 배울 것\n• 핵심 개념\n• 연습 문제', '• What we will learn\n• Key ideas\n• Practice'), 4, 11, { y: 0.5, align: 'left' });
  }],
  ['quiz', 'question', '16:9', (p, lang) => {
    background(p, 'gradient1', 0, 12);
    text(p, 'socialQuestionYellow', L(lang, '퀴즈! 정답은?', 'Quiz! Can you answer?'), 0.3, 5.5, { y: 0.3 });
    text(p, 'subSolidWhite', L(lang, '한국의 수도는 어디일까요?', 'What is the capital of Korea?'), 0.8, 5, { y: 0.55 });
    text(p, 'socialNumberYellow', '3', 6, 1, { y: 0.5 });
    text(p, 'socialNumberYellow', '2', 7, 1, { y: 0.5 });
    text(p, 'socialNumberYellow', '1', 8, 1, { y: 0.5 });
    text(p, 'socialStickerGreen', L(lang, '정답: 서울', 'Answer: Seoul'), 9, 3, { y: 0.5 });
    sticker(p, 'emojiCheck', 9.2, 2.8, { x: 0.8, y: 0.3 });
  }],
  ['vocabulary', 'font', '1:1', (p, lang) => {
    background(p, 'solid13', 0, 9);
    text(p, 'quoteNoteSky', L(lang, '오늘의 단어', 'Word of the day'), 0, 9, { y: 0.15, size: 60 });
    text(p, 'titleSerifSky', 'serendipity', 0.5, 8.5, { y: 0.42, color: '#0c4a6e' });
    text(p, 'subSmallWhite', L(lang, '[세렌디피티] 뜻밖의 행운', '[ser-uhn-DIP-i-tee] a happy accident'), 1.5, 7.5, { y: 0.58, color: '#334155', shadow: false });
    text(p, 'quoteTypedSky', L(lang, '예: 그 만남은 세렌디피티였다.', 'e.g. Meeting her was pure serendipity.'), 3, 6, { y: 0.78, color: '#1f2937' });
  }],
  // ── gaming and music
  ['gaming', 'dice', '16:9', (p, lang) => {
    background(p, 'grid', 0, 8);
    overlay(p, 'recFrame', 0, 8);
    text(p, 'decoNeonGreen', L(lang, '게임 시작', 'GAME ON'), 0.3, 3.5, { y: 0.42 });
    text(p, 'decoComicOrange', L(lang, '레벨 업!', 'LEVEL UP!'), 4, 3.6, { y: 0.4 });
    text(p, 'lowerNeonPurple', L(lang, '플레이어 1 · 닉네임', 'Player 1 · Nickname'), 0.8, 7);
    sticker(p, 'emojiCool', 4.2, 3.2, { x: 0.82, y: 0.25 });
  }],
  ['streamStarting', 'recordDot', '16:9', (p, lang) => {
    background(p, 'aurora', 0, 30);
    text(p, 'decoFlickerSky', L(lang, '곧 방송을 시작합니다', 'Stream starting soon'), 0, 30, { y: 0.4 });
    sticker(p, 'loading', 0, 30, { x: 0.5, y: 0.62, scale: 0.8 });
    text(p, 'subSpacedWhite', L(lang, '음료를 준비하세요', 'Grab a drink'), 0, 30, { y: 0.78 });
  }],
  ['lyricVideo', 'music', '16:9', (p, lang) => {
    background(p, 'bokeh', 0, 16, { motion: 'zoomIn' });
    overlay(p, 'vignetteOverlay', 0, 16);
    const lines = L(lang, ['첫 줄 가사를 여기에', '두 번째 줄 가사', '후렴을 크게', '마지막 한 줄'], ['First line of the song', 'The second line', 'The chorus, big', 'And the last line']);
    lines.forEach((line, i) => text(p, i === 2 ? 'decoGlowPink' : 'subKaraokeWhite', line, i * 4, 4, { y: i === 2 ? 0.5 : 0.75, animIn: i === 2 ? 'pop' : 'wipe' }));
    text(p, 'lowerUnderlinePurple', L(lang, '노래 제목 · 가수', 'Song title · Artist'), 0.3, 3.4, { y: 0.12 });
  }],
  ['albumTeaser', 'waveform', '1:1', (p, lang) => {
    background(p, 'flow', 0, 10);
    shape(p, 'rounded', 0, 10, { x: 0.5, y: 0.42, scale: 1.1, fill: 'rgba(0,0,0,0.35)', stroke: '#ffffff', strokeWidth: 3 });
    sticker(p, 'emojiMusic', 0.5, 9, { x: 0.5, y: 0.4, scale: 1.8 });
    text(p, 'decoDreamyPurple', L(lang, '새 앨범', 'New album'), 1, 8.5, { y: 0.74 });
    text(p, 'socialBadgePink', L(lang, '12월 20일 공개', 'Out Dec 20'), 2, 7.5, { x: 0.5, y: 0.88 });
  }],
  // ── travel
  ['travelVlog', 'globe', '9:16', (p, lang) => {
    background(p, 'gradient4', 0, 4, { motion: 'kenBurns' });
    background(p, 'gradient6', 4, 4, { motion: 'panUp', transition: 'slideUp' });
    background(p, 'gradient0', 8, 4, { motion: 'zoomIn', transition: 'slideUp' });
    text(p, 'quoteScriptWhite', L(lang, '여행 일기', 'Travel diary'), 0.3, 3.5, { y: 0.3 });
    text(p, 'lowerPlaceBlue', L(lang, '1일째 · 부산', 'Day 1 · Busan'), 4.2, 3.6, { x: 0.5, y: 0.85, align: 'center' });
    text(p, 'lowerPlaceGreen', L(lang, '2일째 · 경주', 'Day 2 · Gyeongju'), 8.2, 3.6, { x: 0.5, y: 0.85, align: 'center' });
    sticker(p, 'pin', 0.5, 3, { x: 0.5, y: 0.5, scale: 1.2 });
  }],
  ['cityGuide', 'marker', '16:9', (p, lang) => {
    background(p, 'gradient8', 0, 14, { motion: 'panRight' });
    text(p, 'titleCinematicGold', L(lang, '도시 안내서', 'City guide'), 0, 3.5, { y: 0.45 });
    ['카페 거리', '야시장', '전망대'].forEach((ko, i) => {
      text(p, 'socialNumberYellow', String(i + 1), 3.5 + i * 3.5, 3.5, { x: 0.15, y: 0.5, size: 180 });
      text(p, 'lowerBarOrange', L(lang, ko, ['Café street', 'Night market', 'Lookout'][i]), 3.7 + i * 3.5, 3.3);
    });
    sticker(p, 'pin', 3.5, 10.5, { x: 0.85, y: 0.2 });
  }],
  // ── birthdays and holidays
  ['birthdayKids', 'animConfetti', '1:1', (p, lang) => {
    background(p, 'stripes', 0, 8);
    overlay(p, 'confetti', 0, 8, 'confetti');
    text(p, 'decoCandyPink', L(lang, '생일 축하해!', 'Happy birthday!'), 0.3, 7.4, { y: 0.35 });
    text(p, 'socialStickerBlue', L(lang, '다섯 살', 'You are 5!'), 1.2, 6.5, { y: 0.6 });
    sticker(p, 'emojiParty', 0.8, 7, { x: 0.2, y: 0.82, scale: 1.1 });
    sticker(p, 'hearts', 1.5, 6.5, { x: 0.78, y: 0.8 });
  }],
  ['birthdayElegant', 'sparkles', '4:5', (p, lang) => {
    background(p, 'solid0', 0, 8);
    overlay(p, 'dust', 0, 8);
    text(p, 'quoteCalligraphyCream', L(lang, '생일을 축하합니다', 'Happy Birthday'), 0.5, 7, { y: 0.4 });
    text(p, 'quoteElegantGold', L(lang, '언제나 빛나기를', 'Keep shining'), 1.5, 6, { y: 0.58 });
    sticker(p, 'sparkle', 0.5, 7.5, { x: 0.5, y: 0.22 });
  }],
  ['newYear', 'sparkles', '16:9', (p, lang) => {
    background(p, 'stars', 0, 10);
    for (let i = 0; i < 3; i += 1) text(p, 'titleGlowingGold', String(3 - i), i, 1, { y: 0.45, size: 300, animIn: 'zoomIn' });
    text(p, 'decoMetalGold', L(lang, '새해 복 많이 받으세요', 'Happy New Year'), 3, 7, { y: 0.42, size: 120, animIn: 'pop' });
    text(p, 'subSpacedWhite', '2027', 3.6, 6.4, { y: 0.62 });
    sticker(p, 'starBurst', 3, 3, { x: 0.2, y: 0.25 });
    sticker(p, 'starBurst', 3.4, 3, { x: 0.8, y: 0.25 });
  }],
  ['christmas', 'star', '16:9', (p, lang) => {
    background(p, 'gradient2', 0, 10, { motion: 'zoomIn' });
    overlay(p, 'snow', 0, 10);
    text(p, 'quoteCalligraphyWhite', L(lang, '메리 크리스마스', 'Merry Christmas'), 0.5, 9, { y: 0.4 });
    text(p, 'quoteSerifCream', L(lang, '따뜻한 연말 보내세요', 'Warm wishes for the holidays'), 1.5, 8, { y: 0.6 });
    sticker(p, 'emojiStar', 0.5, 9, { x: 0.5, y: 0.18, scale: 1.2 });
  }],
  ['harvest', 'moon', '16:9', (p, lang) => {
    background(p, 'gradient8', 0, 9);
    shape(p, 'circle', 0, 9, { x: 0.78, y: 0.3, scale: 0.7, fill: '#fde68a' });
    text(p, 'quoteCalligraphyGold', L(lang, '풍성한 한가위 되세요', 'Happy harvest festival'), 0.5, 8, { y: 0.48 });
    text(p, 'quotePoemCream', L(lang, '가족과 함께 따뜻한 명절 보내세요', 'Warm days with your family'), 1.5, 7, { y: 0.68 });
  }],
  ['valentine', 'trHeart', '1:1', (p, lang) => {
    background(p, 'gradient3', 0, 8);
    sticker(p, 'hearts', 0, 8, { x: 0.5, y: 0.5, scale: 1.4 });
    shape(p, 'heart', 0.3, 7.4, { x: 0.5, y: 0.45, scale: 1.2, fill: 'rgba(255,255,255,0.2)' });
    text(p, 'quoteGlowScriptPink', L(lang, '사랑해요', 'Be mine'), 0.5, 7, { y: 0.45 });
    text(p, 'subSerifPink', L(lang, '2월 14일', 'February 14'), 1.5, 6, { y: 0.72, color: '#ffffff' });
  }],
  // ── quote cards
  ['quoteMinimal', 'quoteTool', '1:1', (p, lang) => {
    background(p, 'solid1', 0, 8);
    shape(p, 'line', 0.5, 7, { x: 0.5, y: 0.66, scale: 0.3, fill: '#111111', stroke: '#111111', strokeWidth: 3 });
    text(p, 'quoteBoldWhite', L(lang, '“단순함이 궁극의 정교함이다.”', '“Simplicity is the ultimate sophistication.”'), 0.4, 7.4, { y: 0.45, color: '#111111', shadow: false, animIn: 'fade' });
    text(p, 'quoteElegantWhite', L(lang, '레오나르도 다 빈치', 'Leonardo da Vinci'), 2, 5.8, { y: 0.74, color: '#4b5563' });
  }],
  ['motivation', 'sun', '9:16', (p, lang) => {
    background(p, 'rays', 0, 8);
    text(p, 'socialBigYellow', L(lang, '오늘도', 'TODAY'), 0.3, 7.4, { y: 0.3 });
    text(p, 'titleHeavyWhite', L(lang, '할 수 있다', 'YOU CAN'), 1, 6.6, { y: 0.45, color: '#111111', shadow: false });
    text(p, 'quoteSignatureGold', L(lang, '— 나에게', '— to me'), 2.5, 5, { y: 0.62, color: '#3d2a00' });
    sticker(p, 'emojiHundred', 3, 4.5, { x: 0.5, y: 0.8, scale: 1.2 });
  }],
  // ── podcast and events
  ['audiogram', 'recordMic', '1:1', (p, lang) => {
    background(p, 'solid2', 0, 20);
    background(p, 'waves', 0, 20);
    text(p, 'lowerCornerPurple', L(lang, '팟캐스트 · 34화', 'Podcast · Ep. 34'), 0, 20, { x: 0.3, y: 0.1 });
    text(p, 'titleSerifWhite', L(lang, '좋은 습관 만들기', 'Building good habits'), 0, 20, { y: 0.35, size: 90 });
    text(p, 'subGlassWhite', L(lang, '여기에 녹음과 자막을 넣으세요', 'Add your recording and captions'), 0, 20, { y: 0.86 });
  }],
  ['eventCountdown', 'animCountdown', '16:9', (p, lang) => {
    background(p, 'particles', 0, 7);
    text(p, 'titleTechSky', L(lang, '행사까지', 'Starting in'), 0, 7, { y: 0.22, size: 80 });
    for (let i = 0; i < 5; i += 1) text(p, 'decoNeonSky', String(5 - i), 0.5 + i, 1, { y: 0.52, size: 300, animIn: 'zoomIn' });
    text(p, 'decoExtrudedSky', L(lang, '시작!', 'GO!'), 5.5, 1.5, { y: 0.5, animIn: 'pop' });
    sticker(p, 'progress', 0, 7, { x: 0.5, y: 0.86, scale: 1.2 });
  }],
  ['launchCountdown', 'hourglass', '9:16', (p, lang) => {
    background(p, 'gradient10', 0, 8);
    text(p, 'socialLivePurple', L(lang, 'D-3', 'D-3'), 0.3, 7.4, { x: 0.5, y: 0.14 });
    text(p, 'titleGradientPurple', L(lang, '출시까지 3일', '3 days to launch'), 0.6, 7, { y: 0.38 });
    text(p, 'subPillWhite', L(lang, '알림 설정하고 가장 먼저 만나세요', 'Turn on alerts to be first'), 1.5, 6, { y: 0.6 });
    sticker(p, 'bell', 2, 5.5, { x: 0.5, y: 0.78, scale: 1.1 });
  }],
  ['testimonial', 'comment', '16:9', (p, lang) => {
    background(p, 'gradient11', 0, 9);
    shape(p, 'speech', 0.3, 8.4, { x: 0.5, y: 0.42, scale: 2.2, fill: '#ffffff' });
    text(p, 'quoteSerifWhite', L(lang, '“덕분에 일이 두 배 빨라졌어요!”', '“It made our work twice as fast!”'), 0.6, 8, { y: 0.38, size: 58, color: '#1f2937', shadow: false });
    text(p, 'lowerCardPurple', L(lang, '김지민 · 디자이너', 'Jamie Park · Designer'), 1.5, 7.2, { x: 0.3, y: 0.85 });
    sticker(p, 'emojiStar', 2, 6.5, { x: 0.82, y: 0.15 });
  }],
];

export const templateById = (id) => TEMPLATES.find(([key]) => key === id) ?? TEMPLATES[0];

/** The templates in groups (for menus, where sixty in one list would not fit): [id, icon, template ids]. */
export const TEMPLATE_GROUPS = [
  ['start', 'clapper', ['blank', 'channelIntro', 'logoReveal', 'minimalIntro', 'endScreen', 'outroSubscribe', 'vlog', 'countdown']],
  ['social', 'aspectTall', ['story', 'storyProduct', 'storyPoll', 'storyTips', 'reelHook', 'motivation', 'travelVlog', 'launchCountdown']],
  ['business', 'money', ['promo', 'productLaunch', 'flashSale', 'bigSale', 'couponCode', 'testimonial', 'unboxing', 'realEstate', 'openHouse']],
  ['learn', 'presentation', ['tutorial', 'presentation', 'lecture', 'quiz', 'vocabulary', 'stepByStep', 'recipe', 'recipeShort', 'beforeAfter', 'breakingNews', 'weeklyNews']],
  ['events', 'sparkles', ['birthday', 'birthdayKids', 'birthdayElegant', 'wedding', 'saveTheDate', 'event', 'eventCountdown', 'newYear', 'christmas', 'harvest', 'valentine']],
  ['media', 'music', ['podcast', 'audiogram', 'lyricVideo', 'albumTeaser', 'gaming', 'streamStarting', 'sportsHighlight', 'matchDay', 'travel', 'cityGuide', 'slideshow', 'quote', 'quoteMinimal']],
];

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

function text(project, styleId, content, start, duration, { y = null, x = null, color, size, align, shadow, animIn, animOut } = {}) {
  const style = textStyleById(styleId);
  if (style.id !== styleId) throw new Error(`template text style ${styleId}`);
  const fields = {
    start, duration, name: content.split('\n')[0],
    text: { ...(style.text ?? {}), content, ...(color ? { color } : {}), ...(size ? { size } : {}), ...(align ? { align } : {}), ...(shadow === false ? { shadow: false } : {}) },
    // Where the style puts it (a lower third low on the left), unless the template says.
    transform: { y: 0.5, ...(style.transform ?? {}), ...(y !== null ? { y } : {}), ...(x !== null ? { x } : {}) },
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
