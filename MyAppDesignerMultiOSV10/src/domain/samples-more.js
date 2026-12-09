// More sample designs of the start page (samples.js lists them with the first eight; 12 in each group): mobile apps,
// web pages, design-system pages and other kinds of work, each finished enough to look at and, where
// it has screens that follow one another, to play as a prototype.
import { createInteraction } from '../design/prototype.js';
import { solid } from '../design/model.js';
import { C, back, button, card, documentWith, ellipse, flow, frame, glyph, gradient, input, line, link, rect, star, statusBar, tabBar, text } from './build.js';

export const MORE_SAMPLE_PROJECTS = [
  // Mobile apps
  { id: 'music', group: 'apps', icon: 'play', ko: ['음악 플레이어', '라이브러리와 재생 화면'], en: ['Music player', 'Library and now playing'] },
  { id: 'food', group: 'apps', icon: 'cart', ko: ['음식 배달', '가게 목록·메뉴·주문'], en: ['Food delivery', 'Restaurants, menu and order'] },
  { id: 'chat', group: 'apps', icon: 'comment', ko: ['메신저', '대화 목록과 대화방'], en: ['Messenger', 'Chats and a conversation'] },
  { id: 'weather', group: 'apps', icon: 'sun', ko: ['날씨', '오늘·시간별·주간 예보'], en: ['Weather', 'Today, hourly and weekly'] },
  { id: 'recipe', group: 'apps', icon: 'bulb', ko: ['요리 레시피', '레시피 카드와 조리 단계'], en: ['Recipes', 'Recipe cards and steps'] },
  { id: 'meditation', group: 'apps', icon: 'moon', ko: ['명상', '세션 고르기와 타이머'], en: ['Meditation', 'Sessions and a timer'] },
  { id: 'tasks', group: 'apps', icon: 'check', ko: ['할 일', '오늘 할 일과 새 할 일 시트'], en: ['To-do list', 'Today and a new-task sheet'] },
  { id: 'social', group: 'apps', icon: 'user', ko: ['소셜 피드', '스토리·게시물·프로필'], en: ['Social feed', 'Stories, posts and a profile'] },
  { id: 'ride', group: 'apps', icon: 'position', ko: ['차량 호출', '지도·차종 고르기·배차'], en: ['Ride hailing', 'Map, ride choice and pickup'] },
  // Web
  { id: 'blog', group: 'web', icon: 'docText', ko: ['블로그', '글 목록과 글 읽기'], en: ['Blog', 'Posts and an article'] },
  { id: 'pricing', group: 'web', icon: 'money', ko: ['요금제 페이지', '세 가지 요금제와 FAQ'], en: ['Pricing page', 'Three plans and an FAQ'] },
  { id: 'signIn', group: 'web', icon: 'key', ko: ['로그인·가입', '로그인과 회원 가입 화면'], en: ['Sign in and sign up', 'Sign-in and sign-up screens'] },
  { id: 'portfolio', group: 'web', icon: 'imageLayer', ko: ['포트폴리오', '작품 그리드와 소개'], en: ['Portfolio', 'A work grid and an about'] },
  { id: 'helpCenter', group: 'web', icon: 'question', ko: ['도움말 센터', '검색과 주제 카드'], en: ['Help centre', 'Search and topic cards'] },
  { id: 'mail', group: 'web', icon: 'notes', ko: ['메일', '받은편지함과 메일 읽기'], en: ['Mail', 'Inbox and a message'] },
  { id: 'kanban', group: 'web', icon: 'columns', ko: ['칸반 보드', '세 열의 작업 카드'], en: ['Kanban board', 'Task cards in three columns'] },
  { id: 'restaurant', group: 'web', icon: 'star', ko: ['레스토랑', '소개·메뉴·예약'], en: ['Restaurant', 'About, menu and booking'] },
  { id: 'realEstate', group: 'web', icon: 'home', ko: ['부동산 매물', '필터와 매물 카드'], en: ['Real estate', 'Filters and listings'] },
  // Design systems
  { id: 'tokens', group: 'systems', icon: 'tokens', ko: ['색과 글꼴', '색 팔레트와 글자 크기 체계'], en: ['Colour and type', 'A palette and a type scale'] },
  { id: 'formKit', group: 'systems', icon: 'field', ko: ['폼 컨트롤', '입력란·체크박스·스위치·선택'], en: ['Form controls', 'Fields, checkboxes, switches, selects'] },
  { id: 'navKit', group: 'systems', icon: 'menu', ko: ['내비게이션', '탭·브레드크럼·페이지 번호·사이드바'], en: ['Navigation', 'Tabs, breadcrumbs, paging, sidebar'] },
  { id: 'iconSet', group: 'systems', icon: 'animIcons', ko: ['아이콘 세트', '24 px 격자의 아이콘'], en: ['Icon set', 'Icons on a 24 px grid'] },
  { id: 'feedbackKit', group: 'systems', icon: 'warning', ko: ['알림과 피드백', '배너·토스트·대화상자·배지'], en: ['Alerts and feedback', 'Banners, toasts, dialogs, badges'] },
  { id: 'buttonKit', group: 'systems', icon: 'cornerRadius', ko: ['버튼 세트', '종류·크기·상태·아이콘 버튼'], en: ['Button set', 'Kinds, sizes, states, icon buttons'] },
  { id: 'cardKit', group: 'systems', icon: 'layout', ko: ['카드', '상품·프로필·통계·글 카드'], en: ['Cards', 'Product, profile, stat and article cards'] },
  { id: 'dataKit', group: 'systems', icon: 'table', ko: ['표와 목록', '상태 태그가 있는 표·목록·페이지 번호'], en: ['Tables and lists', 'A table with status tags, a list, paging'] },
  { id: 'chartKit', group: 'systems', icon: 'chartBar', ko: ['차트 모음', '막대·꺾은선·도넛·지표 카드'], en: ['Chart kit', 'Bar, line, donut and KPI cards'] },
  { id: 'spacingKit', group: 'systems', icon: 'spacing', ko: ['간격과 그림자', '간격 단계·모서리·그림자 높이'], en: ['Spacing and shadows', 'Spacing scale, radius, elevation'] },
  { id: 'avatarKit', group: 'systems', icon: 'user', ko: ['아바타와 배지', '크기·상태 표시·묶음·칩'], en: ['Avatars and badges', 'Sizes, presence, groups, chips'] },
  // More
  { id: 'watch', group: 'more', icon: 'deviceWatch', ko: ['스마트워치', '시계 화면과 심박'], en: ['Smartwatch', 'Watch face and heart rate'] },
  { id: 'reader', group: 'more', icon: 'deviceTablet', ko: ['태블릿 리더', '책장과 읽기 화면'], en: ['Tablet reader', 'Bookshelf and reading'] },
  { id: 'slides', group: 'more', icon: 'presentation', ko: ['발표 슬라이드', '표지·내용·차트 슬라이드'], en: ['Slide deck', 'Cover, content and chart slides'] },
  { id: 'socialSet', group: 'more', icon: 'shareImage', ko: ['SNS 게시물 세트', '정사각형·세로·배너'], en: ['Social media set', 'Square, story and banner'] },
  { id: 'storeShots', group: 'more', icon: 'devicePhone', ko: ['앱 스토어 화면', '기기 목업과 홍보 문구'], en: ['App store shots', 'Device mock-ups and captions'] },
  { id: 'wireflow', group: 'more', icon: 'wireframe', ko: ['와이어플로', '회색 상자로 그린 화면 흐름'], en: ['Wireflow', 'A screen flow in grey boxes'] },
  { id: 'newsletter', group: 'more', icon: 'htmlFile', ko: ['뉴스레터', '600 px 메일 본문'], en: ['Newsletter', 'A 600 px email'] },
  { id: 'modalFlow', group: 'more', icon: 'interaction', ko: ['대화상자 프로토타입', '오버레이 열기·바꾸기·닫기'], en: ['Dialog prototype', 'Open, swap and close overlays'] },
  { id: 'tvApp', group: 'more', icon: 'deviceDesktop', ko: ['TV 앱', '10피트 화면의 콘텐츠 줄'], en: ['TV app', 'Content rows on a 10-foot screen'] },
  { id: 'poster', group: 'more', icon: 'print', ko: ['행사 포스터', 'A4 포스터와 가로 배너'], en: ['Event poster', 'An A4 poster and a wide banner'] },
  { id: 'desktopApp', group: 'more', icon: 'panelLeft', ko: ['데스크톱 앱', '파일 관리자 창과 새 폴더 대화상자'], en: ['Desktop app', 'A file manager window and a dialog'] },
];

/** Brand colours of each sample (furnish in samples.js makes styles and variables from them). */
export const MORE_FURNISH = {
  music: { primary: C.pink, accent: C.violet, dark: true },
  food: { primary: C.orange, accent: C.green, parts: ['Status bar'] },
  chat: { primary: C.blue, accent: C.green, parts: ['Status bar'] },
  weather: { primary: C.blue, accent: C.yellow },
  recipe: { primary: C.orange, accent: C.green },
  meditation: { primary: C.violet, accent: C.teal },
  tasks: { primary: C.blue, accent: C.violet, parts: ['Status bar'] },
  social: { primary: C.pink, accent: C.violet, parts: ['Status bar', 'Tab bar'] },
  ride: { primary: C.ink, accent: C.green },
  blog: { primary: C.violet, accent: C.pink, parts: ['Header'] },
  pricing: { primary: C.blue, accent: C.violet },
  signIn: { primary: C.blue, accent: C.violet },
  portfolio: { primary: C.ink, accent: C.orange },
  helpCenter: { primary: C.teal, accent: C.blue },
  mail: { primary: C.blue, accent: C.red },
  kanban: { primary: C.violet, accent: C.orange },
  restaurant: { primary: '#B0413E', accent: C.yellow },
  realEstate: { primary: C.green, accent: C.blue },
  tokens: { primary: C.violet, accent: C.teal },
  formKit: { primary: C.blue, accent: C.green },
  navKit: { primary: C.violet, accent: C.blue },
  iconSet: { primary: C.ink, accent: C.blue },
  feedbackKit: { primary: C.blue, accent: C.red },
  watch: { primary: C.red, accent: C.green, dark: true },
  reader: { primary: '#8A5A2B', accent: C.orange },
  slides: { primary: C.violet, accent: C.orange },
  socialSet: { primary: C.pink, accent: C.yellow },
  storeShots: { primary: C.blue, accent: C.violet },
  wireflow: { primary: C.dim, accent: C.blue },
  newsletter: { primary: C.teal, accent: C.orange },
  modalFlow: { primary: C.blue, accent: C.red },
  tvApp: { primary: C.red, accent: C.violet, dark: true },
  buttonKit: { primary: C.blue, accent: C.red },
  cardKit: { primary: C.blue, accent: C.violet },
  dataKit: { primary: C.blue, accent: C.green },
  chartKit: { primary: C.blue, accent: C.violet },
  spacingKit: { primary: C.violet, accent: C.blue },
  avatarKit: { primary: C.violet, accent: C.green },
  poster: { primary: C.violet, accent: C.pink, dark: true },
  desktopApp: { primary: C.blue, accent: C.violet },
};

// ── small shared parts ───────────────────────────────────────────────────────────────────────

const W = 393; // phone screen width
const H = 852; // phone screen height
const WEB = 1440;

/** A phone screen at column i of the page. */
const phone = (name, i, fill, children, dark = false) => frame(name, i * (W + 80), 0, W, H, { fill }, [statusBar(W, dark), ...children]);

/** A round back button at the top left of a phone screen. */
const backButton = (fill = C.soft, color = C.ink) => back(frame('Back', 16, 52, 40, 40, { fill, radius: 20 }, [glyph('Icon', 8, 8, 24, color)]));

/** A list row: glyph, title and caption, then a value on the right. */
const row = (title, caption, value, x, y, w, { fill = C.white, color = C.ink, sub = C.grey, mark = C.blue, h = 64, radius = 12 } = {}) => frame(title, x, y, w, h, { fill, radius, layout: 'horizontal', gap: 12, pad: { t: 10, r: 16, b: 10, l: 16 }, counter: 'center' }, [
  frame('Mark', 0, 0, 40, 40, { fill: mark, radius: 12, opacity: 0.9 }, [glyph('Icon', 8, 8, 24, C.white)]),
  frame('Texts', 0, 0, w - 160, 40, { fill: null, layout: 'vertical', gap: 2, layoutSizingH: 'fill' }, [text(title, 0, 0, { size: 16, weight: 600, color, name: 'Title' }), text(caption, 0, 0, { size: 13, color: sub, name: 'Caption' })]),
  text(value, 0, 0, { size: 15, weight: 600, color, name: 'Value' }),
]);

/** A web page header: brand, links and a call to action. */
const header = (brand, links, cta, { fill = C.white, color = C.ink, primary = C.blue } = {}) => frame('Header', 0, 0, WEB, 80, { fill, stroke: fill === C.white ? C.line : null }, [
  text(brand, 120, 24, { size: 24, weight: 800, color, name: 'Brand' }),
  ...links.map((l, i) => text(l, 560 + i * 120, 30, { size: 15, weight: 500, color, name: `Link ${i + 1}` })),
  cta ? button(cta, 1200, 20, { fill: primary, name: 'Call to action' }) : null,
]);

/** Vertical bars of a small chart. */
const bars = (name, x, y, w, h, values, color) => {
  const max = Math.max(...values);
  const step = w / values.length;
  return frame(name, x, y, w, h, { fill: null }, values.map((v, i) => rect(`Bar ${i + 1}`, Math.round(i * step + step * 0.2), Math.round(h - (h * v) / max), Math.round(step * 0.6), Math.round((h * v) / max), color, { radius: 4 })));
};

/** A picture placeholder: a gradient block. */
const picture = (name, x, y, w, h, from, to, radius = 12) => rect(name, x, y, w, h, gradient(from, to, 150), { radius });

/** A round avatar. */
const avatar = (name, x, y, size, from = C.violet, to = C.pink) => ellipse(name, x, y, size, size, gradient(from, to, 135));

/** An overlay opened on click (centre, dimmed background). */
const openOverlay = (from, to, position = 'center') => {
  from.interactions = [...(from.interactions ?? []), createInteraction('click', { type: 'openOverlay', destinationId: to.id, overlay: { position, closeOnOutside: true, background: 'rgba(0,0,0,0.4)' }, transition: { type: position === 'bottom' ? 'moveIn' : 'dissolve', direction: 'up', easing: 'easeOut', duration: 250 } })];
  return from;
};
const swapOverlay = (from, to) => {
  from.interactions = [...(from.interactions ?? []), createInteraction('click', { type: 'swapOverlay', destinationId: to.id, overlay: { position: 'center', closeOnOutside: true, background: 'rgba(0,0,0,0.4)' }, transition: { type: 'dissolve', direction: 'left', easing: 'easeOut', duration: 200 } })];
  return from;
};
const closeOverlay = (from) => {
  from.interactions = [...(from.interactions ?? []), createInteraction('click', { type: 'closeOverlay', transition: { type: 'dissolve', direction: 'down', easing: 'easeOut', duration: 200 } })];
  return from;
};

/** A white board frame around loose layers (design-system pages), so the page has a screen to show and play. */
const board = (name, children, pad = 64) => {
  const list = children.filter(Boolean);
  const x0 = Math.min(...list.map((c) => c.x)); const y0 = Math.min(...list.map((c) => c.y));
  const x1 = Math.max(...list.map((c) => c.x + (c.width ?? 0))); const y1 = Math.max(...list.map((c) => c.y + (c.height ?? 0)));
  for (const c of list) { c.x += pad - x0; c.y += pad - y0; }
  return frame(name, 0, 0, Math.ceil(x1 - x0 + pad * 2), Math.ceil(y1 - y0 + pad * 2), { fill: C.white, radius: 16 }, list);
};

/** A switch (on or off). */
const toggle = (name, x, y, on, color = C.blue) => frame(name, x, y, 52, 32, { fill: on ? color : C.line, radius: 16, control: { kind: 'toggle', onColor: color, offColor: C.line } }, [ellipse('Knob', on ? 24 : 4, 4, 24, 24, C.white)]);

/** A checkbox with a label. */
const checkbox = (label, x, y, on, color = C.blue) => frame(label, x, y, 220, 24, { fill: null, layout: 'horizontal', gap: 10, counter: 'center', control: { kind: 'toggle', onColor: color, offColor: C.white } }, [
  frame('Box', 0, 0, 20, 20, { fill: on ? color : C.white, radius: 5, stroke: on ? null : C.grey }, [text('✓', 0, 1, { size: 14, weight: 800, color: C.white, w: 20, align: 'center', name: 'Check', visible: on })]),
  text(label, 0, 0, { size: 15, name: 'Label' }),
]);

/** A small pill with a label. */
const chip = (label, x, y, { fill = C.soft, color = C.ink, name = null } = {}) => frame(name ?? label, x, y, 80, 32, { fill, radius: 16, layout: 'horizontal', pad: { t: 6, r: 14, b: 6, l: 14 }, counter: 'center', layoutSizingH: 'hug', layoutSizingV: 'hug' }, [text(label, 0, 0, { size: 14, weight: 500, color, name: 'Label' })]);

// ── the samples ──────────────────────────────────────────────────────────────────────────────

export const MORE_SAMPLES = {
  music: (L) => documentWith('Music', [[L('화면', 'Screens'), (doc, page) => {
    const dark = '#121212';
    const songs = [[L('밤하늘 산책', 'Night walk'), 'Lumen', '3:42'], [L('파도 소리', 'Waves'), 'Coastline', '4:05'], [L('새벽 기차', 'Dawn train'), 'Northbound', '3:18'], [L('여름의 끝', 'Summer ends'), 'Lumen', '2:57']];
    const library = phone(L('라이브러리', 'Library'), 0, dark, [
      text(L('라이브러리', 'Library'), 24, 64, { size: 30, weight: 800, color: C.white }),
      frame(L('추천 앨범', 'Featured album'), 24, 120, W - 48, 180, { fill: gradient(C.pink, C.violet), radius: 20 }, [text(L('이번 주 추천', 'This week'), 20, 20, { size: 14, color: '#FFE3F6' }), text('Lumen — Afterglow', 20, 44, { size: 24, weight: 800, color: C.white }), button(L('재생', 'Play'), 20, 120, { fill: C.white, color: C.pink, name: 'Play' })]),
      text(L('최근 재생', 'Recently played'), 24, 330, { size: 18, weight: 700, color: C.white }),
      ...songs.map(([title, artist, time], i) => row(title, artist, time, 24, 370 + i * 72, W - 48, { fill: '#1E1E1E', color: C.white, mark: [C.pink, C.violet, C.teal, C.orange][i] })),
      frame(L('미니 플레이어', 'Mini player'), 12, H - 92, W - 24, 64, { fill: '#2A2A2A', radius: 14 }, [rect('Cover', 10, 10, 44, 44, gradient(C.pink, C.violet), { radius: 8 }), text(L('밤하늘 산책', 'Night walk'), 66, 22, { size: 15, weight: 600, color: C.white }), ellipse('Play', W - 76, 14, 36, 36, C.white)]),
    ], true);
    const playing = phone(L('재생 중', 'Now playing'), 1, dark, [
      backButton('#2A2A2A', C.white),
      picture('Cover', 40, 120, W - 80, W - 80, C.pink, C.violet, 24),
      text(L('밤하늘 산책', 'Night walk'), 40, 460, { size: 28, weight: 800, color: C.white }),
      text('Lumen', 40, 500, { size: 17, color: C.grey }),
      rect('Track', 40, 560, W - 80, 4, '#3A3A3A', { radius: 2 }), rect('Progress', 40, 560, 140, 4, C.pink, { radius: 2 }), ellipse('Thumb', 172, 554, 16, 16, C.white),
      text('1:24', 40, 576, { size: 12, color: C.grey }), text('3:42', W - 72, 576, { size: 12, color: C.grey }),
      ellipse('Previous', 80, 640, 48, 48, '#2A2A2A'), ellipse('Play', W / 2 - 40, 624, 80, 80, C.pink), ellipse('Next', W - 128, 640, 48, 48, '#2A2A2A'),
    ], true);
    link(library.children.find((n) => n.name === L('미니 플레이어', 'Mini player')), playing, 'moveIn', 'up');
    flow(page, library, L('음악 듣기', 'Listen'));
    return [library, playing];
  }]]),

  food: (L) => documentWith('Food', [[L('주문', 'Order'), (doc, page) => {
    const places = [[L('한입 김밥', 'Roll House'), L('김밥 · 20분', 'Rolls · 20 min'), '4.8', C.orange], [L('화덕 피자', 'Stone Pizza'), L('피자 · 30분', 'Pizza · 30 min'), '4.6', C.red], [L('초록 샐러드', 'Green Bowl'), L('샐러드 · 15분', 'Salads · 15 min'), '4.9', C.green]];
    const home = phone(L('가게 목록', 'Restaurants'), 0, C.soft, [
      text(L('어디로 배달할까요?', 'Deliver to'), 24, 56, { size: 13, color: C.grey }), text(L('서울시 중구 세종대로', '221B Baker Street'), 24, 74, { size: 17, weight: 700 }),
      input(L('음식이나 가게 찾기', 'Search food or places'), 24, 112, W - 48),
      ...[L('전체', 'All'), L('한식', 'Korean'), L('피자', 'Pizza'), L('샐러드', 'Salad')].map((c, i) => chip(c, 24 + i * 88, 172, i === 0 ? { fill: C.orange, color: C.white } : {})),
      ...places.map(([name, caption, score, color], i) => frame(name, 24, 222 + i * 196, W - 48, 180, { fill: C.white, radius: 16, shadow: true }, [picture('Photo', 0, 0, W - 48, 110, color, '#FFFFFF', 0), text(name, 16, 122, { size: 17, weight: 700, name: 'Name' }), text(caption, 16, 148, { size: 13, color: C.grey, name: 'Caption' }), text(`★ ${score}`, W - 110, 124, { size: 15, weight: 700, color: C.orange, name: 'Score' })])),
    ]);
    const menu = phone(L('메뉴', 'Menu'), 1, C.white, [
      picture('Photo', 0, 0, W, 220, C.orange, '#FFE0B2', 0), backButton(C.white),
      text(L('한입 김밥', 'Roll House'), 24, 240, { size: 26, weight: 800 }), text(L('★ 4.8 · 배달 20분 · 배달비 2,000원', '★ 4.8 · 20 min · £1.50 delivery'), 24, 278, { size: 14, color: C.grey }),
      ...[[L('참치 김밥', 'Tuna roll'), L('고소한 참치와 채소', 'Tuna and greens'), L('4,500원', '£4.50')], [L('불고기 김밥', 'Bulgogi roll'), L('달콤한 불고기', 'Sweet beef'), L('5,000원', '£5.00')], [L('떡볶이', 'Tteokbokki'), L('매콤달콤 떡볶이', 'Spicy rice cakes'), L('6,000원', '£6.00')]].map(([n, c, p], i) => row(n, c, p, 24, 320 + i * 76, W - 48, { mark: C.orange, fill: C.soft })),
      button(L('장바구니 보기 · 9,500원', 'View basket · £9.50'), 24, H - 100, { fill: C.orange, name: 'Basket' }),
    ]);
    const done = phone(L('주문 완료', 'Ordered'), 2, C.white, [
      ellipse('Check', W / 2 - 60, 220, 120, 120, C.green), text(L('주문했어요!', 'Order placed!'), 0, 380, { size: 28, weight: 800, w: W, align: 'center' }),
      text(L('20분 뒤에 도착해요.', 'Arriving in about 20 minutes.'), 0, 424, { size: 16, color: C.grey, w: W, align: 'center' }),
      button(L('처음으로', 'Back to start'), 130, 500, { fill: C.soft, color: C.ink, name: 'Restart' }),
    ]);
    link(home.children[8], menu); link(menu.children.find((n) => n.name === 'Basket'), done, 'moveIn', 'up'); link(done.children.find((n) => n.name === 'Restart'), home, 'dissolve');
    flow(page, home, L('주문하기', 'Order food'));
    return [home, menu, done];
  }]]),

  chat: (L) => documentWith('Chat', [[L('화면', 'Screens'), (doc, page) => {
    const people = [[L('김하늘', 'Sky Kim'), L('내일 회의 몇 시예요?', 'What time is the meeting?'), '9:41'], [L('이바다', 'Sea Lee'), L('사진 보냈어요 📷', 'Sent a photo 📷'), '9:12'], [L('박들', 'Field Park'), L('좋아요!', 'Sounds good!'), L('어제', 'Yesterday')], [L('디자인 팀', 'Design team'), L('새 시안 올렸습니다', 'New mock-ups are up'), L('어제', 'Yesterday')]];
    const list = phone(L('대화', 'Chats'), 0, C.white, [
      text(L('대화', 'Chats'), 24, 64, { size: 30, weight: 800 }), input(L('검색', 'Search'), 24, 116, W - 48),
      ...people.map(([name, msg, time], i) => frame(name, 0, 180 + i * 80, W, 76, { fill: C.white }, [avatar('Avatar', 24, 12, 52, [C.blue, C.pink, C.green, C.violet][i], C.yellow), text(name, 92, 16, { size: 16, weight: 700, name: 'Name' }), text(msg, 92, 42, { size: 14, color: C.grey, name: 'Message' }), text(time, W - 80, 18, { size: 12, color: C.grey, name: 'Time' })])),
    ]);
    const bubble = (words, mine, y) => frame(mine ? L('내 말', 'Mine') : L('상대 말', 'Theirs'), mine ? W - 24 - 240 : 24, y, 240, 52, { fill: mine ? C.blue : C.soft, radius: 18 }, [text(words, 16, 15, { size: 15, color: mine ? C.white : C.ink, w: 208, name: 'Text' })]);
    const room = phone(L('김하늘', 'Sky Kim'), 1, C.white, [
      backButton(), text(L('김하늘', 'Sky Kim'), 72, 60, { size: 18, weight: 700 }),
      bubble(L('내일 회의 몇 시예요?', 'What time is the meeting?'), false, 130), bubble(L('오전 10시요!', '10 in the morning!'), true, 196), bubble(L('회의실은 3층이에요.', 'Room on the 3rd floor.'), true, 256), bubble(L('알겠어요, 고마워요 🙂', 'Got it, thanks 🙂'), false, 322),
      frame(L('입력', 'Composer'), 0, H - 84, W, 84, { fill: C.white, stroke: C.line }, [input(L('메시지 보내기', 'Message'), 16, 14, W - 88), ellipse('Send', W - 60, 16, 40, 40, C.blue)]),
    ]);
    link(list.children[3], room);
    flow(page, list, L('대화하기', 'Chat'));
    return [list, room];
  }]]),

  weather: (L) => documentWith('Weather', [[L('날씨', 'Weather'), (doc, page) => {
    const hours = ['10', '11', '12', '13', '14', '15'];
    const days = [[L('월', 'Mon'), '24° / 15°'], [L('화', 'Tue'), '22° / 14°'], [L('수', 'Wed'), '19° / 12°'], [L('목', 'Thu'), '21° / 13°'], [L('금', 'Fri'), '25° / 16°']];
    const today = phone(L('오늘', 'Today'), 0, gradient('#4F8BFF', '#A8D0FF', 180), [
      text(L('서울', 'Seoul'), 0, 80, { size: 30, weight: 700, color: C.white, w: W, align: 'center' }),
      text('23°', 0, 124, { size: 96, weight: 300, color: C.white, w: W, align: 'center' }),
      text(L('대체로 맑음 · 최고 24° 최저 15°', 'Mostly sunny · H 24° L 15°'), 0, 254, { size: 16, color: C.white, w: W, align: 'center' }),
      ellipse('Sun', W / 2 - 40, 300, 80, 80, C.yellow),
      frame(L('시간별', 'Hourly'), 24, 420, W - 48, 120, { fill: '#FFFFFF33', radius: 20, layout: 'horizontal', gap: 8, pad: 16, align: 'spaceBetween' }, hours.map((h, i) => frame(`${h}h`, 0, 0, 44, 88, { fill: null, layout: 'vertical', gap: 8, counter: 'center' }, [text(`${h}${L('시', ':00')}`, 0, 0, { size: 13, color: C.white, name: 'Hour' }), ellipse('Icon', 0, 0, 24, 24, i < 4 ? C.yellow : C.white), text(`${23 + (i % 3) - 1}°`, 0, 0, { size: 16, weight: 600, color: C.white, name: 'Temp' })]))),
      frame(L('주간', 'Week'), 24, 560, W - 48, 260, { fill: '#FFFFFF33', radius: 20, layout: 'vertical', gap: 4, pad: 16 }, days.map(([d, t]) => frame(d, 0, 0, W - 80, 40, { fill: null, layout: 'horizontal', align: 'spaceBetween', counter: 'center', layoutSizingH: 'fill' }, [text(d, 0, 0, { size: 16, weight: 600, color: C.white, name: 'Day' }), text(t, 0, 0, { size: 16, color: C.white, name: 'Range' })]))),
    ]);
    const radar = phone(L('강수 지도', 'Rain map'), 1, '#DCE6F2', [
      backButton(C.white), text(L('강수 지도', 'Rain map'), 72, 60, { size: 18, weight: 700 }),
      ellipse(L('비구름 1', 'Rain cloud 1'), 40, 220, 240, 160, '#4F8BFF', { opacity: 0.5 }), ellipse(L('비구름 2', 'Rain cloud 2'), 160, 360, 200, 200, '#2F6BFF', { opacity: 0.4 }),
      ellipse(L('현재 위치', 'You are here'), W / 2 - 10, 420, 20, 20, C.red),
      frame(L('안내', 'Legend'), 24, H - 140, W - 48, 100, { fill: C.white, radius: 16, shadow: true }, [text(L('1시간 뒤 약한 비', 'Light rain in 1 hour'), 20, 20, { size: 17, weight: 700 }), text(L('강수 확률 60%', '60% chance of rain'), 20, 52, { size: 14, color: C.grey })]),
    ]);
    link(today.children.find((n) => n.name === 'Sun'), radar);
    flow(page, today, L('날씨 보기', 'Forecast'));
    return [today, radar];
  }]]),

  recipe: (L) => documentWith('Recipes', [[L('레시피', 'Recipes'), (doc, page) => {
    const list = phone(L('레시피', 'Recipes'), 0, C.white, [
      text(L('오늘 뭐 먹지?', "What's cooking?"), 24, 64, { size: 30, weight: 800 }),
      ...[[L('토마토 파스타', 'Tomato pasta'), L('25분 · 쉬움', '25 min · Easy'), C.red], [L('연어 덮밥', 'Salmon bowl'), L('15분 · 쉬움', '15 min · Easy'), C.orange], [L('채소 카레', 'Veggie curry'), L('40분 · 보통', '40 min · Medium'), C.yellow], [L('팬케이크', 'Pancakes'), L('20분 · 쉬움', '20 min · Easy'), C.pink]].map(([title, caption, color], i) => card(title, caption, 24 + (i % 2) * 180, 120 + Math.floor(i / 2) * 250, 165, 230, color)),
    ]);
    const steps = [L('면을 소금물에 10분 삶아요.', 'Boil the pasta in salted water for 10 minutes.'), L('마늘과 토마토를 볶아요.', 'Fry the garlic and tomatoes.'), L('면과 소스를 섞고 바질을 올려요.', 'Toss the pasta in the sauce and add basil.')];
    const detail = phone(L('토마토 파스타', 'Tomato pasta'), 1, C.white, [
      picture('Photo', 0, 0, W, 260, C.red, '#FFD7C2', 0), backButton(C.white),
      text(L('토마토 파스타', 'Tomato pasta'), 24, 280, { size: 28, weight: 800 }),
      ...[L('25분', '25 min'), L('2인분', 'Serves 2'), L('쉬움', 'Easy')].map((c, i) => chip(c, 24 + i * 96, 326, { fill: '#FFF0E8', color: C.orange })),
      text(L('만드는 법', 'Method'), 24, 380, { size: 20, weight: 700 }),
      ...steps.map((s, i) => frame(`${L('단계', 'Step')} ${i + 1}`, 24, 420 + i * 84, W - 48, 72, { fill: C.soft, radius: 14, layout: 'horizontal', gap: 14, pad: 14, counter: 'center' }, [ellipse('Number', 0, 0, 32, 32, C.orange), text(s, 0, 0, { size: 15, w: W - 140, name: 'Text' })])),
    ]);
    link(list.children[2], detail);
    flow(page, list, L('요리하기', 'Cook'));
    return [list, detail];
  }]]),

  meditation: (L) => documentWith('Meditation', [[L('명상', 'Meditation'), (doc, page) => {
    const sessions = [[L('아침 호흡', 'Morning breath'), L('5분', '5 min'), C.teal], [L('깊은 잠', 'Deep sleep'), L('15분', '15 min'), C.violet], [L('집중', 'Focus'), L('10분', '10 min'), C.blue]];
    const pick = phone(L('세션', 'Sessions'), 0, '#F3F0FF', [
      text(L('안녕하세요, 하늘님', 'Good morning, Sky'), 24, 64, { size: 26, weight: 800 }), text(L('오늘은 어떤 기분인가요?', 'How are you feeling today?'), 24, 104, { size: 16, color: C.grey }),
      ...['😌', '🙂', '😐', '😟'].map((m, i) => frame(`Mood ${i + 1}`, 24 + i * 88, 150, 72, 72, { fill: C.white, radius: 20 }, [text(m, 20, 18, { size: 30, name: 'Face' })])),
      ...sessions.map(([title, length, color], i) => frame(title, 24, 260 + i * 150, W - 48, 134, { fill: gradient(color, '#FFFFFF', 120), radius: 24 }, [text(title, 24, 28, { size: 22, weight: 800, color: C.white, name: 'Title' }), text(length, 24, 64, { size: 15, color: C.white, name: 'Length' }), ellipse('Play', W - 120, 40, 52, 52, C.white)])),
    ]);
    const timer = phone(L('타이머', 'Timer'), 1, '#1F1B3A', [
      backButton('#2E2950', C.white),
      ellipse(L('호흡 원', 'Breath circle'), W / 2 - 140, 200, 280, 280, gradient(C.teal, C.violet, 135), { opacity: 0.9 }),
      text('04:32', 0, 310, { size: 52, weight: 300, color: C.white, w: W, align: 'center' }),
      text(L('천천히 들이쉬세요…', 'Breathe in slowly…'), 0, 540, { size: 18, color: '#CFC8FF', w: W, align: 'center' }),
      button(L('일시 정지', 'Pause'), 140, 640, { fill: '#FFFFFF22', name: 'Pause' }),
    ], true);
    link(pick.children[7], timer, 'dissolve');
    flow(page, pick, L('명상하기', 'Meditate'));
    return [pick, timer];
  }]]),

  tasks: (L) => documentWith('Tasks', [[L('할 일', 'Tasks'), (doc, page) => {
    const items = [[L('디자인 리뷰 준비', 'Prepare the design review'), true], [L('아이콘 내보내기', 'Export the icons'), true], [L('프로토타입 공유', 'Share the prototype'), false], [L('회의록 정리', 'Write up the notes'), false], [L('장보기', 'Groceries'), false]];
    const today = phone(L('오늘', 'Today'), 0, C.white, [
      text(L('오늘', 'Today'), 24, 64, { size: 32, weight: 800 }), text(L('12월 9일 수요일 · 5개 중 2개 완료', 'Wednesday 9 December · 2 of 5 done'), 24, 108, { size: 15, color: C.grey }),
      rect('Progress track', 24, 140, W - 48, 8, C.soft, { radius: 4 }), rect('Progress', 24, 140, (W - 48) * 0.4, 8, C.blue, { radius: 4 }),
      ...items.map(([label, done], i) => frame(label, 24, 176 + i * 64, W - 48, 56, { fill: C.soft, radius: 12, layout: 'horizontal', gap: 14, pad: { t: 16, r: 16, b: 16, l: 16 }, counter: 'center' }, [ellipse('Check', 0, 0, 24, 24, done ? C.blue : C.white, { strokes: [solid(done ? C.blue : C.grey)], strokeWeight: 2 }), text(label, 0, 0, { size: 16, color: done ? C.grey : C.ink, textDecoration: done ? 'strikethrough' : 'none', name: 'Label' })])),
      ellipse(L('새 할 일', 'New task'), W - 88, H - 120, 64, 64, C.blue),
    ]);
    const sheet = frame(L('새 할 일 시트', 'New task sheet'), W + 80, H - 360, W, 360, { fill: C.white, radius: 24, shadow: true }, [
      rect('Handle', W / 2 - 20, 10, 40, 5, C.line, { radius: 3 }), text(L('새 할 일', 'New task'), 24, 36, { size: 22, weight: 800 }),
      input(L('무엇을 해야 하나요?', 'What needs doing?'), 24, 84, W - 48),
      ...[L('오늘', 'Today'), L('내일', 'Tomorrow'), L('다음 주', 'Next week')].map((c, i) => chip(c, 24 + i * 100, 148, i === 0 ? { fill: C.blue, color: C.white } : {})),
      closeOverlay(button(L('추가', 'Add'), 24, 270, { name: 'Add' })),
    ]);
    openOverlay(today.children.find((n) => n.name === L('새 할 일', 'New task')), sheet, 'bottom');
    flow(page, today, L('할 일 추가', 'Add a task'));
    return [today, sheet];
  }]]),

  social: (L) => documentWith('Social', [[L('피드', 'Feed'), (doc, page) => {
    const stories = [L('내 스토리', 'Your story'), L('하늘', 'Sky'), L('바다', 'Sea'), L('들', 'Field'), L('숲', 'Wood')];
    const post = (who, caption, y, color) => frame(`${L('게시물', 'Post')} ${who}`, 0, y, W, 420, { fill: C.white }, [avatar('Avatar', 16, 12, 36, color, C.yellow), text(who, 62, 20, { size: 15, weight: 700, name: 'Name' }), picture('Photo', 0, 60, W, 280, color, '#FFFFFF', 0), text(`♥ 128   💬 12`, 16, 352, { size: 15, weight: 600, name: 'Counts' }), text(caption, 16, 380, { size: 14, color: C.dim, w: W - 32, name: 'Caption' })]);
    const feed = phone(L('홈', 'Home'), 0, C.white, [
      text('Moments', 24, 54, { size: 24, weight: 800 }),
      ...stories.map((s, i) => frame(s, 16 + i * 76, 96, 68, 92, { fill: null }, [ellipse('Ring', 0, 0, 68, 68, gradient(C.pink, C.yellow)), avatar('Avatar', 4, 4, 60, [C.blue, C.violet, C.green, C.orange, C.teal][i], C.pink), text(s, 0, 74, { size: 11, w: 68, align: 'center', name: 'Name' })])),
      post(L('하늘', 'Sky'), L('주말에 다녀온 바다 🌊', 'Weekend by the sea 🌊'), 200, C.blue),
      tabBar(W, [L('홈', 'Home'), L('검색', 'Search'), L('올리기', 'Post'), L('프로필', 'Profile')], 0, H - 84),
    ]);
    const profile = phone(L('프로필', 'Profile'), 1, C.white, [
      avatar('Avatar', W / 2 - 48, 70, 96, C.violet, C.pink), text(L('하늘', 'Sky'), 0, 180, { size: 22, weight: 800, w: W, align: 'center' }),
      ...[[L('게시물', 'Posts'), '42'], [L('팔로워', 'Followers'), '1.2k'], [L('팔로잉', 'Following'), '310']].map(([k, v], i) => frame(k, 40 + i * 110, 230, 100, 56, { fill: null }, [text(v, 0, 0, { size: 20, weight: 800, w: 100, align: 'center', name: 'Value' }), text(k, 0, 30, { size: 13, color: C.grey, w: 100, align: 'center', name: 'Label' })])),
      button(L('팔로우', 'Follow'), 150, 306, { fill: C.pink, name: 'Follow' }),
      ...Array.from({ length: 9 }, (_, i) => picture(`${L('사진', 'Photo')} ${i + 1}`, (i % 3) * 131, 380 + Math.floor(i / 3) * 131, 130, 130, [C.blue, C.pink, C.green, C.orange, C.violet, C.teal, C.yellow, C.red, C.blue][i], '#FFFFFF', 0)),
    ]);
    link(feed.children[6].children[0], profile); back(profile.children[1]);
    flow(page, feed, L('둘러보기', 'Browse'));
    return [feed, profile];
  }]]),

  ride: (L) => documentWith('Ride', [[L('호출', 'Ride'), (doc, page) => {
    const map = (children) => [rect('Map', 0, 0, W, H, '#E8ECEF'), ...[120, 300, 520].map((y, i) => rect(`Road ${i + 1}`, 0, y, W, 18, C.white)), ...[80, 260].map((x, i) => rect(`Avenue ${i + 1}`, x, 0, 18, H, C.white)), rect('Park', 120, 160, 120, 120, '#CDE8D4', { radius: 12 }), ...children];
    const where = frame(L('어디로', 'Where to'), 0, 0, W, H, { fill: C.white }, [...map([ellipse(L('현재 위치', 'You'), 180, 400, 24, 24, C.blue)]), statusBar(W),
      frame(L('목적지 시트', 'Destination sheet'), 0, H - 300, W, 300, { fill: C.white, radius: 24, shadow: true }, [text(L('어디로 갈까요?', 'Where to?'), 24, 28, { size: 24, weight: 800 }), input(L('목적지 입력', 'Enter a destination'), 24, 76, W - 48), row(L('회사', 'Work'), L('세종대로 110', '110 King Street'), '12 min', 24, 140, W - 48, { fill: C.soft, mark: C.ink }), row(L('집', 'Home'), L('한강로 25', '25 River Road'), '18 min', 24, 214, W - 48, { fill: C.soft, mark: C.ink })])]);
    const choose = frame(L('차종 고르기', 'Choose a ride'), W + 80, 0, W, H, { fill: C.white }, [...map([line('Route', 100, 400, 180, C.ink, { weight: 5, rotation: -30 })]), statusBar(W), backButton(C.white),
      frame(L('차종 시트', 'Ride sheet'), 0, H - 360, W, 360, { fill: C.white, radius: 24, shadow: true }, [
        ...[[L('일반', 'Standard'), L('4인 · 3분', '4 seats · 3 min'), L('12,400원', '£12.40')], [L('대형', 'XL'), L('6인 · 6분', '6 seats · 6 min'), L('17,800원', '£17.80')], [L('고급', 'Premium'), L('4인 · 8분', '4 seats · 8 min'), L('24,000원', '£24.00')]].map(([n, c, p], i) => row(n, c, p, 16, 20 + i * 76, W - 32, { fill: i === 0 ? C.soft : C.white, mark: C.ink })),
        button(L('일반 호출하기', 'Confirm Standard'), 16, 270, { fill: C.ink, name: 'Confirm' })])]);
    const coming = frame(L('배차 완료', 'Driver coming'), 2 * (W + 80), 0, W, H, { fill: C.white }, [...map([ellipse(L('차량', 'Car'), 90, 290, 28, 28, C.green), ellipse(L('현재 위치', 'You'), 180, 400, 24, 24, C.blue)]), statusBar(W),
      frame(L('기사 정보', 'Driver card'), 16, H - 220, W - 32, 190, { fill: C.white, radius: 20, shadow: true }, [avatar('Driver', 20, 20, 56, C.green, C.teal), text(L('김기사 · ★ 4.9', 'Sam · ★ 4.9'), 92, 28, { size: 17, weight: 700 }), text(L('흰색 쏘나타 · 12가 3456', 'White Prius · AB12 CDE'), 92, 56, { size: 14, color: C.grey }), text(L('3분 뒤 도착', 'Arriving in 3 min'), 20, 100, { size: 22, weight: 800, color: C.green }), button(L('취소', 'Cancel'), 20, 136, { fill: C.soft, color: C.red, name: 'Cancel' })])]);
    link(where.children.find((n) => n.name === L('목적지 시트', 'Destination sheet')).children[2], choose);
    link(choose.children.find((n) => n.name === L('차종 시트', 'Ride sheet')).children[3], coming, 'dissolve');
    link(coming.children.find((n) => n.name === L('기사 정보', 'Driver card')).children[4], where, 'dissolve');
    flow(page, where, L('차 부르기', 'Book a ride'));
    return [where, choose, coming];
  }]]),

  blog: (L) => documentWith('Blog', [[L('블로그', 'Blog'), (doc, page) => {
    const posts = [[L('색으로 위계 만들기', 'Hierarchy with colour'), L('디자인 · 6분', 'Design · 6 min'), C.violet], [L('자동 레이아웃 10가지 팁', '10 auto layout tips'), L('도구 · 8분', 'Tools · 8 min'), C.pink], [L('좋은 아이콘의 조건', 'What makes a good icon'), L('아이콘 · 5분', 'Icons · 5 min'), C.blue], [L('여백을 두려워하지 마세요', "Don't fear white space"), L('레이아웃 · 4분', 'Layout · 4 min'), C.teal], [L('디자인 토큰 시작하기', 'Getting started with tokens'), L('시스템 · 9분', 'Systems · 9 min'), C.orange], [L('프로토타입으로 설득하기', 'Persuade with prototypes'), L('프로토타입 · 7분', 'Prototyping · 7 min'), C.green]];
    const list = frame(L('글 목록', 'Posts'), 0, 0, WEB, 1300, { fill: C.white }, [
      header('Notes', [L('글', 'Posts'), L('주제', 'Topics'), L('소개', 'About')], L('구독', 'Subscribe'), { primary: C.violet }),
      text(L('디자인 노트', 'Design notes'), 120, 140, { size: 48, weight: 800 }), text(L('화면을 만드는 사람들을 위한 짧은 글', 'Short reads for people who make screens'), 120, 210, { size: 20, color: C.grey }),
      ...posts.map(([title, caption, color], i) => card(title, caption, 120 + (i % 3) * 408, 300 + Math.floor(i / 3) * 460, 384, 420, color)),
    ]);
    const article = frame(L('글 읽기', 'Article'), WEB + 120, 0, WEB, 1300, { fill: C.white }, [
      header('Notes', [L('글', 'Posts'), L('주제', 'Topics'), L('소개', 'About')], L('구독', 'Subscribe'), { primary: C.violet }),
      back(text(L('← 모든 글', '← All posts'), 360, 120, { size: 15, color: C.violet, name: 'Back' })),
      text(L('색으로 위계 만들기', 'Hierarchy with colour'), 360, 160, { size: 48, weight: 800, w: 720 }),
      frame(L('글쓴이', 'Author'), 360, 240, 400, 48, { fill: null }, [avatar('Avatar', 0, 0, 48), text(L('김하늘 · 12월 9일 · 6분', 'Sky Kim · 9 December · 6 min'), 64, 14, { size: 15, color: C.grey })]),
      picture('Cover', 360, 320, 720, 360, C.violet, C.pink, 16),
      text(L('색은 가장 먼저 눈에 띕니다. 중요한 버튼 하나에만 강한 색을 쓰고, 나머지는 회색 단계로 나누면 화면을 처음 보는 사람도 무엇을 해야 할지 바로 압니다.', 'Colour is the first thing people see. Give one important button the strong colour and keep the rest in steps of grey, and anyone new to the screen knows what to do next.'), 360, 720, { size: 19, w: 720, lineHeight: 170 }),
      text(L('한 화면에 강조색은 하나', 'One accent per screen'), 360, 880, { size: 28, weight: 700 }),
      text(L('강조색이 여러 개면 아무것도 강조되지 않습니다. 브랜드 색은 행동을 부르는 곳에 아껴 쓰세요.', 'When everything is accented nothing is. Save the brand colour for the places that ask people to act.'), 360, 930, { size: 19, w: 720, lineHeight: 170 }),
    ]);
    link(list.children[3], article, 'dissolve');
    flow(page, list, L('글 읽기', 'Read'));
    return [list, article];
  }]]),

  pricing: (L) => documentWith('Pricing', [[L('요금제', 'Pricing'), () => {
    const plans = [[L('무료', 'Free'), L('0원', '£0'), [L('프로젝트 3개', '3 projects'), L('기본 내보내기', 'Basic export'), L('커뮤니티 지원', 'Community support')], false], [L('프로', 'Pro'), L('월 12,000원', '£12 / month'), [L('프로젝트 무제한', 'Unlimited projects'), L('버전 기록', 'Version history'), L('공유 라이브러리', 'Shared libraries'), L('우선 지원', 'Priority support')], true], [L('팀', 'Team'), L('월 45,000원', '£45 / month'), [L('프로 기능 모두', 'Everything in Pro'), L('팀 관리', 'Team admin'), L('단일 로그인', 'Single sign-on')], false]];
    const plan = ([name, price, features, best], i) => frame(name, 180 + i * 372, 300, 340, 480, { fill: best ? C.blue : C.white, radius: 20, stroke: best ? null : C.line, shadow: best }, [
      text(name, 32, 32, { size: 22, weight: 700, color: best ? C.white : C.ink, name: 'Name' }),
      text(price, 32, 72, { size: 36, weight: 800, color: best ? C.white : C.ink, name: 'Price' }),
      ...features.map((f, j) => text(`✓  ${f}`, 32, 150 + j * 36, { size: 16, color: best ? C.white : C.dim, name: `Feature ${j + 1}` })),
      button(best ? L('프로 시작하기', 'Start Pro') : L('선택', 'Choose'), 32, 400, { fill: best ? C.white : C.blue, color: best ? C.blue : C.white, name: 'Choose' }),
    ]);
    const faq = [[L('언제든 해지할 수 있나요?', 'Can I cancel any time?'), L('네, 다음 결제일 전까지 쓸 수 있어요.', 'Yes, and you keep access until the next billing date.')], [L('학생 할인이 있나요?', 'Is there a student discount?'), L('학교 메일로 인증하면 프로가 무료예요.', 'Pro is free with a school email address.')], [L('결제 수단은 무엇인가요?', 'How can I pay?'), L('카드와 계좌 이체를 받아요.', 'By card or bank transfer.')]];
    return [frame(L('요금제', 'Pricing'), 0, 0, WEB, 1400, { fill: C.soft }, [
      header('Studio', [L('기능', 'Features'), L('요금제', 'Pricing'), L('고객 사례', 'Customers')], L('무료로 시작', 'Start free')),
      text(L('팀에 맞는 요금제를 고르세요', 'Pick the plan for your team'), 0, 150, { size: 48, weight: 800, w: WEB, align: 'center' }),
      text(L('모든 요금제는 14일 무료 체험을 포함합니다.', 'Every plan starts with a 14-day free trial.'), 0, 220, { size: 18, color: C.grey, w: WEB, align: 'center' }),
      ...plans.map(plan),
      text(L('자주 묻는 질문', 'Frequently asked questions'), 180, 860, { size: 32, weight: 800 }),
      ...faq.map(([q, a], i) => frame(q, 180, 920 + i * 120, 1080, 104, { fill: C.white, radius: 14 }, [text(q, 28, 24, { size: 18, weight: 700, name: 'Question' }), text(a, 28, 58, { size: 16, color: C.grey, name: 'Answer' })])),
    ])];
  }]]),

  signIn: (L) => documentWith('Sign in', [[L('로그인', 'Sign in'), (doc, page) => {
    const side = (title) => frame(L('그림', 'Artwork'), 0, 0, 640, 900, { fill: gradient(C.blue, C.violet, 160) }, [text(title, 80, 640, { size: 44, weight: 800, color: C.white, w: 480 }), ellipse('Blob 1', 120, 120, 280, 280, '#FFFFFF33'), ellipse('Blob 2', 300, 260, 200, 200, '#FFFFFF22')]);
    const signIn = frame(L('로그인', 'Sign in'), 0, 0, 1280, 900, { fill: C.white }, [side(L('다시 만나 반가워요', 'Welcome back')),
      text(L('로그인', 'Sign in'), 760, 200, { size: 36, weight: 800 }),
      text(L('이메일', 'Email'), 760, 280, { size: 14, weight: 600 }), input('name@example.com', 760, 304, 400, { name: 'Email' }),
      text(L('비밀번호', 'Password'), 760, 372, { size: 14, weight: 600 }), input('••••••••', 760, 396, 400, { name: 'Password' }),
      checkbox(L('로그인 상태 유지', 'Keep me signed in'), 760, 460, true),
      button(L('로그인', 'Sign in'), 760, 510, { name: 'Sign in' }),
      text(L('계정이 없나요? 가입하기', 'No account? Sign up'), 760, 580, { size: 15, color: C.blue, name: 'To sign up' })]);
    const signUp = frame(L('가입', 'Sign up'), 1400, 0, 1280, 900, { fill: C.white }, [side(L('몇 초면 시작할 수 있어요', 'Get started in seconds')),
      text(L('계정 만들기', 'Create an account'), 760, 180, { size: 36, weight: 800 }),
      ...[[L('이름', 'Name'), L('김하늘', 'Sky Kim')], [L('이메일', 'Email'), 'name@example.com'], [L('비밀번호', 'Password'), L('8자 이상', 'At least 8 characters')]].flatMap(([label, ph], i) => [text(label, 760, 260 + i * 92, { size: 14, weight: 600 }), input(ph, 760, 284 + i * 92, 400, { name: label })]),
      checkbox(L('약관에 동의합니다', 'I agree to the terms'), 760, 540, false),
      button(L('가입하기', 'Sign up'), 760, 590, { name: 'Sign up' }),
      text(L('이미 계정이 있나요? 로그인', 'Have an account? Sign in'), 760, 660, { size: 15, color: C.blue, name: 'To sign in' })]);
    link(signIn.children.find((n) => n.name === 'To sign up'), signUp, 'dissolve'); link(signUp.children.find((n) => n.name === 'To sign in'), signIn, 'dissolve');
    flow(page, signIn, L('로그인', 'Sign in'));
    return [signIn, signUp];
  }]]),

  portfolio: (L) => documentWith('Portfolio', [[L('포트폴리오', 'Portfolio'), () => {
    const works = [[L('은행 앱 리디자인', 'Banking app redesign'), C.blue], [L('카페 브랜딩', 'Café branding'), C.orange], [L('여행 웹사이트', 'Travel website'), C.teal], [L('운동 앱', 'Fitness app'), C.pink], [L('전시 포스터', 'Exhibition poster'), C.violet], [L('아이콘 세트', 'Icon set'), C.green]];
    return [frame(L('작품', 'Work'), 0, 0, WEB, 1500, { fill: '#FAFAF7' }, [
      header(L('김하늘', 'Sky Kim'), [L('작품', 'Work'), L('소개', 'About'), L('연락', 'Contact')], null, { fill: '#FAFAF7' }),
      text(L('제품 디자이너 김하늘입니다.\n쓰기 쉬운 화면을 만듭니다.', "I'm Sky, a product designer.\nI make screens that are easy to use."), 120, 160, { size: 52, weight: 800, lineHeight: 120, w: 1000 }),
      text(L('최근 작업', 'Recent work'), 120, 320, { size: 24, weight: 700 }),
      ...works.map(([title, color], i) => frame(title, 120 + (i % 2) * 612, 380 + Math.floor(i / 2) * 340, 588, 316, { fill: null }, [picture('Picture', 0, 0, 588, 260, color, '#FFFFFF', 16), text(title, 0, 280, { size: 18, weight: 700, name: 'Title' })])),
      frame(L('연락', 'Contact'), 120, 1420, 1200, 1, { fill: C.line }, []),
      text('hello@example.com', 120, 1440, { size: 18, weight: 600, color: C.orange }),
    ])];
  }]]),

  helpCenter: (L) => documentWith('Help', [[L('도움말', 'Help'), () => {
    const topics = [[L('시작하기', 'Getting started'), L('계정 만들기와 첫 프로젝트', 'Your account and first project')], [L('결제', 'Billing'), L('요금제·영수증·환불', 'Plans, receipts and refunds')], [L('팀', 'Teams'), L('초대와 권한', 'Invites and permissions')], [L('파일', 'Files'), L('가져오기와 내보내기', 'Import and export')], [L('보안', 'Security'), L('2단계 인증과 로그인', 'Two-step sign-in')], [L('문제 해결', 'Troubleshooting'), L('자주 생기는 문제', 'Common problems')]];
    return [frame(L('도움말 센터', 'Help centre'), 0, 0, WEB, 1200, { fill: C.white }, [
      frame(L('검색 영역', 'Search hero'), 0, 0, WEB, 380, { fill: gradient(C.teal, C.blue, 120) }, [
        text(L('무엇을 도와드릴까요?', 'How can we help?'), 0, 110, { size: 44, weight: 800, color: C.white, w: WEB, align: 'center' }),
        input(L('질문을 입력하세요', 'Search for answers'), 420, 200, 600, { name: 'Search' })]),
      ...topics.map(([title, caption], i) => frame(title, 120 + (i % 3) * 408, 460 + Math.floor(i / 3) * 200, 384, 176, { fill: C.white, radius: 16, stroke: C.line }, [frame('Mark', 28, 28, 48, 48, { fill: '#E6F6F8', radius: 14 }, [glyph('Icon', 12, 12, 24, C.teal)]), text(title, 28, 96, { size: 20, weight: 700, name: 'Title' }), text(caption, 28, 128, { size: 15, color: C.grey, name: 'Caption' })])),
      frame(L('문의', 'Contact'), 120, 920, 1200, 160, { fill: C.soft, radius: 20 }, [text(L('답을 찾지 못했나요?', "Can't find an answer?"), 48, 44, { size: 26, weight: 800 }), text(L('평일 9시–18시에 답해 드려요.', 'We reply on weekdays, 9 to 6.'), 48, 88, { size: 16, color: C.grey }), button(L('문의하기', 'Contact us'), 1000, 58, { fill: C.teal, name: 'Contact us' })]),
    ])];
  }]]),

  mail: (L) => documentWith('Mail', [[L('메일', 'Mail'), (doc, page) => {
    const mails = [[L('디자인 팀', 'Design team'), L('새 시안 검토 부탁드려요', 'Please review the new mock-ups'), '9:41', true], [L('김하늘', 'Sky Kim'), L('내일 회의 자료', "Slides for tomorrow's meeting"), '9:02', true], [L('청구서', 'Billing'), L('12월 영수증', 'Your December receipt'), L('어제', 'Yesterday'), false], [L('이바다', 'Sea Lee'), L('사진 공유', 'Shared photos'), L('어제', 'Yesterday'), false], [L('뉴스레터', 'Newsletter'), L('이번 주 디자인 소식', 'Design news this week'), L('월', 'Mon'), false]];
    const sidebar = frame(L('사이드바', 'Sidebar'), 0, 0, 240, 900, { fill: C.soft }, [button(L('편지 쓰기', 'Compose'), 24, 24, { name: 'Compose' }), ...[L('받은편지함', 'Inbox'), L('별표', 'Starred'), L('보낸편지함', 'Sent'), L('임시 보관', 'Drafts'), L('휴지통', 'Trash')].map((f, i) => frame(f, 12, 96 + i * 44, 216, 40, { fill: i === 0 ? '#DDE6FF' : null, radius: 10 }, [glyph('Icon', 12, 8, 24, i === 0 ? C.blue : C.dim), text(f, 48, 10, { size: 15, weight: i === 0 ? 700 : 400, name: 'Label' })]))]);
    const inboxRows = mails.map(([who, subject, time, unread], i) => frame(subject, 240, 72 + i * 72, 1200, 72, { fill: unread ? C.white : '#FAFBFC', stroke: C.line }, [ellipse('Unread', 20, 32, 8, 8, unread ? C.blue : null), text(who, 44, 14, { size: 15, weight: unread ? 700 : 400, name: 'From' }), text(subject, 44, 40, { size: 14, color: C.grey, name: 'Subject' }), text(time, 1110, 24, { size: 13, color: C.grey, name: 'Time' })]));
    const inbox = frame(L('받은편지함', 'Inbox'), 0, 0, WEB, 900, { fill: C.white }, [sidebar, frame(L('도구 막대', 'Toolbar'), 240, 0, 1200, 72, { fill: C.white, stroke: C.line }, [input(L('메일 검색', 'Search mail'), 24, 14, 520)]), ...inboxRows]);
    const read = frame(L('메일 읽기', 'Message'), WEB + 120, 0, WEB, 900, { fill: C.white }, [JSON.parse(JSON.stringify(sidebar)),
      back(text(L('← 받은편지함', '← Inbox'), 280, 28, { size: 15, color: C.blue, name: 'Back' })),
      text(L('새 시안 검토 부탁드려요', 'Please review the new mock-ups'), 280, 80, { size: 28, weight: 800 }),
      avatar('Avatar', 280, 140, 44), text(L('디자인 팀 · 오늘 9:41', 'Design team · today 9:41'), 336, 152, { size: 15, color: C.grey }),
      text(L('안녕하세요,\n\n홈 화면과 상세 화면 시안을 올렸습니다. 금요일까지 의견 부탁드려요.\n\n감사합니다.', 'Hello,\n\nThe home and detail mock-ups are up. Could you send comments by Friday?\n\nThanks.'), 280, 220, { size: 17, w: 760, lineHeight: 160 }),
      picture(L('첨부', 'Attachment'), 280, 440, 280, 180, C.blue, C.violet, 12),
      button(L('답장', 'Reply'), 280, 660, { name: 'Reply' })]);
    // The copied sidebar needs its own ids.
    const fresh = (n) => { n.id = `${n.id}c`; (n.children ?? []).forEach(fresh); };
    fresh(read.children[0]);
    link(inboxRows[0], read, 'dissolve');
    flow(page, inbox, L('메일 읽기', 'Read mail'));
    return [inbox, read];
  }]]),

  kanban: (L) => documentWith('Kanban', [[L('보드', 'Board'), () => {
    const columns = [[L('할 일', 'To do'), [[L('로그인 화면 시안', 'Sign-in mock-up'), C.blue], [L('아이콘 정리', 'Tidy the icons'), C.green], [L('색 토큰 이름 정하기', 'Name the colour tokens'), C.violet]]], [L('진행 중', 'In progress'), [[L('대시보드 차트', 'Dashboard charts'), C.orange], [L('온보딩 프로토타입', 'Onboarding prototype'), C.pink]]], [L('완료', 'Done'), [[L('스타일 가이드', 'Style guide'), C.teal], [L('사용자 인터뷰', 'User interviews'), C.blue], [L('경쟁 분석', 'Competitor review'), C.grey]]]];
    const task = ([title, color], i) => frame(title, 16, 64 + i * 128, 328, 112, { fill: C.white, radius: 12, shadow: true }, [rect('Tag', 16, 16, 48, 8, color, { radius: 4 }), text(title, 16, 36, { size: 16, weight: 600, w: 296, name: 'Title' }), avatar('Owner', 280, 68, 28, color, C.yellow), text(L('12월 12일', '12 Dec'), 16, 76, { size: 13, color: C.grey, name: 'Due' })]);
    return [frame(L('칸반 보드', 'Kanban board'), 0, 0, WEB, 900, { fill: '#F1F0F7' }, [
      header('Boards', [L('보드', 'Boards'), L('일정', 'Timeline'), L('보고서', 'Reports')], L('새 작업', 'New task'), { primary: C.violet }),
      text(L('웹사이트 개편', 'Website refresh'), 120, 116, { size: 32, weight: 800 }),
      ...columns.map(([name, tasks], i) => frame(name, 120 + i * 384, 180, 360, 680, { fill: '#E7E5F2', radius: 16 }, [text(`${name}  ${tasks.length}`, 16, 20, { size: 16, weight: 700, name: 'Title' }), ...tasks.map(task)])),
    ])];
  }]]),

  restaurant: (L) => documentWith('Restaurant', [[L('레스토랑', 'Restaurant'), (doc, page) => {
    const red = '#B0413E';
    const dishes = [[L('트러플 리조또', 'Truffle risotto'), L('28,000원', '£24')], [L('구운 문어', 'Grilled octopus'), L('32,000원', '£27')], [L('제철 샐러드', 'Seasonal salad'), L('16,000원', '£14')], [L('티라미수', 'Tiramisu'), L('12,000원', '£9')]];
    const home = frame(L('홈', 'Home'), 0, 0, WEB, 1500, { fill: '#FFF8F0' }, [
      header('Trattoria', [L('메뉴', 'Menu'), L('이야기', 'Story'), L('오시는 길', 'Visit')], L('예약하기', 'Book a table'), { fill: '#FFF8F0', primary: red }),
      picture('Hero', 120, 120, 1200, 520, red, C.yellow, 24),
      text(L('제철 재료로 만드는 이탈리아 가정식', 'Italian home cooking with seasonal food'), 180, 460, { size: 44, weight: 800, color: C.white, w: 800 }),
      text(L('메뉴', 'Menu'), 120, 720, { size: 36, weight: 800 }),
      ...dishes.map(([name, price], i) => frame(name, 120 + (i % 2) * 612, 800 + Math.floor(i / 2) * 120, 588, 96, { fill: C.white, radius: 14 }, [picture('Photo', 12, 12, 72, 72, red, C.yellow, 10), text(name, 104, 22, { size: 19, weight: 700, name: 'Name' }), text(price, 104, 54, { size: 15, color: C.grey, name: 'Price' }), star('Favourite', 540, 34, 24, 24, C.yellow)])),
      frame(L('찾아오는 길', 'Visit us'), 120, 1080, 1200, 300, { fill: C.white, radius: 20 }, [rect('Map', 600, 0, 600, 300, '#E8E2D6', { radius: 20 }), text(L('찾아오는 길', 'Visit us'), 48, 48, { size: 28, weight: 800 }), text(L('서울시 종로구 북촌로 12\n화–일 12:00–22:00', '12 Market Lane, London\nTue–Sun 12:00–22:00'), 48, 100, { size: 17, color: C.dim, lineHeight: 160 })]),
    ]);
    const booking = frame(L('예약', 'Booking'), WEB + 120, 300, 520, 560, { fill: C.white, radius: 20, shadow: true }, [
      text(L('테이블 예약', 'Book a table'), 32, 32, { size: 28, weight: 800 }),
      text(L('날짜', 'Date'), 32, 100, { size: 14, weight: 600 }), input(L('12월 24일 (목)', 'Thu 24 December'), 32, 124, 456, { name: 'Date' }),
      text(L('인원', 'Guests'), 32, 188, { size: 14, weight: 600 }), ...['2', '3', '4', '5+'].map((n, i) => chip(n, 32 + i * 72, 212, i === 0 ? { fill: red, color: C.white } : {})),
      text(L('시간', 'Time'), 32, 272, { size: 14, weight: 600 }), ...['18:00', '18:30', '19:00', '19:30'].map((n, i) => chip(n, 32 + i * 100, 296, i === 2 ? { fill: red, color: C.white } : {})),
      closeOverlay(button(L('예약 확정', 'Confirm booking'), 32, 470, { fill: red, name: 'Confirm' })),
    ]);
    openOverlay(home.children[0].children.find((n) => n.name === 'Call to action'), booking);
    flow(page, home, L('예약하기', 'Book'));
    return [home, booking];
  }]]),

  realEstate: (L) => documentWith('Homes', [[L('매물', 'Listings'), () => {
    const homes = [[L('한강 뷰 아파트', 'River-view flat'), L('3억 2천', '£320,000'), L('방 3 · 84㎡', '3 bed · 84 m²'), C.blue], [L('정원 있는 주택', 'House with a garden'), L('5억 8천', '£580,000'), L('방 4 · 132㎡', '4 bed · 132 m²'), C.green], [L('역세권 오피스텔', 'Studio by the station'), L('1억 9천', '£190,000'), L('방 1 · 32㎡', '1 bed · 32 m²'), C.orange], [L('복층 로프트', 'Loft with a mezzanine'), L('4억 1천', '£410,000'), L('방 2 · 76㎡', '2 bed · 76 m²'), C.violet]];
    return [frame(L('매물 찾기', 'Find a home'), 0, 0, WEB, 1100, { fill: C.white }, [
      header('Homes', [L('매매', 'Buy'), L('전월세', 'Rent'), L('중개사', 'Agents')], L('매물 내놓기', 'List a home'), { primary: C.green }),
      frame(L('필터', 'Filters'), 120, 112, 1200, 64, { fill: C.soft, radius: 14, layout: 'horizontal', gap: 12, pad: 12, counter: 'center' }, [input(L('지역, 역, 학교', 'Area, station, school'), 0, 0, 420, { name: 'Search' }), ...[L('가격', 'Price'), L('방 개수', 'Bedrooms'), L('면적', 'Size'), L('더 보기', 'More')].map((c) => chip(c, 0, 0, { fill: C.white }))]),
      ...homes.map(([title, price, facts, color], i) => frame(title, 120, 212 + i * 212, 700, 196, { fill: C.white, radius: 16, stroke: C.line }, [picture('Photo', 0, 0, 260, 196, color, '#FFFFFF', 16), text(price, 288, 28, { size: 24, weight: 800, name: 'Price' }), text(title, 288, 70, { size: 17, weight: 600, name: 'Title' }), text(facts, 288, 100, { size: 15, color: C.grey, name: 'Facts' }), chip(L('새 매물', 'New'), 288, 140, { fill: '#E3F6EC', color: C.green, name: 'Badge' })])),
      frame(L('지도', 'Map'), 860, 212, 460, 832, { fill: '#E6EEE6', radius: 16 }, homes.map(([title, price, , color], i) => frame(`${L('표시', 'Pin')} ${i + 1}`, [80, 260, 140, 300][i], [120, 260, 480, 620][i], 110, 36, { fill: color, radius: 18, layout: 'horizontal', pad: { t: 8, r: 12, b: 8, l: 12 }, counter: 'center', align: 'center' }, [text(price, 0, 0, { size: 13, weight: 700, color: C.white, name: 'Price' })]))),
    ])];
  }]]),

  tokens: (L) => documentWith('Tokens', [[L('색', 'Colour'), () => {
    const families = [['Blue', ['#EAF0FF', '#BFD1FF', '#7FA3FF', '#2F6BFF', '#1F4BC2', '#132E78']], ['Violet', ['#F1ECFF', '#D6C8FF', '#AC8DFF', '#7B4DFF', '#5733C2', '#341E78']], ['Pink', ['#FDEAF4', '#F8BFDC', '#EF85BC', '#E2459A', '#A8306F', '#651C43']], ['Green', ['#E6F6EE', '#B6E6CC', '#6CCB9A', '#1FAA6B', '#16784C', '#0C462C']], ['Grey', ['#F4F5F7', '#E3E5E8', '#B8BCC4', '#8A8F98', '#5B616E', '#1E1E1E']]];
    const steps = ['50', '100', '300', '500', '700', '900'];
    return [board(L('색 팔레트', 'Colour palette'), [text(L('색 팔레트', 'Colour palette'), 0, -80, { size: 32, weight: 800 }),
      ...families.map(([name, shades], r) => frame(name, 0, r * 130, 6 * 136, 110, { fill: null }, [text(name, 0, 0, { size: 16, weight: 700, name: 'Family' }), ...shades.map((hex, i) => frame(`${name}/${steps[i]}`, i * 136, 28, 124, 80, { fill: null }, [rect('Swatch', 0, 0, 124, 48, hex, { radius: 8, stroke: i === 0 ? C.line : null }), text(`${steps[i]} · ${hex}`, 0, 56, { size: 12, color: C.dim, name: 'Label' })]))]))])];
  }], [L('글꼴', 'Type'), () => {
    const scale = [['Display', 56, 800], ['Heading/H1', 40, 700], ['Heading/H2', 24, 700], ['Title', 20, 600], ['Body/Regular', 16, 400], ['Caption', 13, 400]];
    return [board(L('글자 크기 체계', 'Type scale'), [text(L('글자 크기 체계', 'Type scale'), 0, -80, { size: 32, weight: 800 }),
      ...scale.map(([name, size, weight], i) => frame(name, 0, i * 110, 1000, 96, { fill: null }, [text(`${name} · ${size}/${weight}`, 0, 0, { size: 13, color: C.grey, name: 'Spec' }), text(L('다람쥐 헌 쳇바퀴에 타고파', 'The quick brown fox jumps'), 0, 24, { size, weight, name: 'Sample' })]))])];
  }]]),

  formKit: (L) => documentWith('Forms', [[L('폼', 'Forms'), () => {
    const field = (label, ph, y, state) => frame(`${L('입력란', 'Field')} / ${state}`, 0, y, 360, 96, { fill: null }, [text(label, 0, 0, { size: 14, weight: 600, name: 'Label' }), frame('Input', 0, 24, 360, 44, { fill: state === 'disabled' ? C.soft : C.white, radius: 8, stroke: state === 'error' ? C.red : state === 'focus' ? C.blue : C.line, strokeWeight: state === 'focus' ? 2 : 1, layout: 'horizontal', pad: { t: 12, r: 14, b: 12, l: 14 }, counter: 'center', ...(state === 'disabled' ? {} : { control: { kind: 'input', placeholder: ph } }) }, [text(ph, 0, 0, { size: 15, color: C.grey, name: 'Placeholder' })]), state === 'error' ? text(L('올바른 이메일을 넣어 주세요', 'Enter a valid email'), 0, 74, { size: 12, color: C.red, name: 'Help' }) : null]);
    return [board(L('폼 컨트롤', 'Form controls'), [
      text(L('입력란', 'Text fields'), 0, -60, { size: 24, weight: 800 }),
      ...[['default', L('기본', 'Default')], ['focus', L('포커스', 'Focus')], ['error', L('오류', 'Error')], ['disabled', L('비활성', 'Disabled')]].map(([s, label], i) => field(`${L('이메일', 'Email')} (${label})`, 'name@example.com', i * 110, s)),
      text(L('선택 컨트롤', 'Selection'), 480, -60, { size: 24, weight: 800 }),
      ...[[L('뉴스레터 받기', 'Get the newsletter'), true], [L('약관 동의', 'Accept the terms'), false], [L('비공개 계정', 'Private account'), true]].map(([label, on], i) => checkbox(label, 480, i * 40, on)),
      frame(L('라디오 그룹', 'Radio group'), 480, 150, 220, 104, { fill: null, control: { kind: 'tabs', value: 0 } }, [0, 1, 2].map((i) => frame(`${L('라디오', 'Radio')} ${i + 1}`, 0, i * 40, 220, 24, { fill: null }, [ellipse('Circle', 0, 2, 20, 20, C.white, { strokes: [solid(i === 0 ? C.blue : C.grey)], strokeWeight: 1.5 }), ellipse('Dot', 5, 7, 10, 10, C.blue, { visible: i === 0 }), text([L('매일', 'Daily'), L('매주', 'Weekly'), L('매달', 'Monthly')][i], 30, 2, { size: 15, name: 'Label' })]))),
      ...[[L('알림', 'Notifications'), true], [L('어두운 테마', 'Dark theme'), false]].map(([label, on], i) => frame(label, 480, 290 + i * 48, 260, 32, { fill: null }, [text(label, 0, 6, { size: 15 }), toggle('Switch', 200, 0, on)])),
      text(L('드롭다운', 'Select'), 840, -60, { size: 24, weight: 800 }),
      frame(L('선택', 'Select'), 840, 0, 300, 44, { fill: C.white, radius: 8, stroke: C.line, control: { kind: 'dropdown', options: [L('대한민국', 'United Kingdom'), L('일본', 'Ireland'), L('미국', 'United States')].join(', ') } }, [text(L('대한민국', 'United Kingdom'), 14, 12, { size: 15 }), glyph('Chevron', 264, 10, 24)]),
      text(L('슬라이더', 'Slider'), 840, 100, { size: 24, weight: 800 }),
      frame(L('슬라이더', 'Slider'), 840, 151, 300, 24, { fill: null, clip: false, control: { kind: 'slider', min: 0, max: 100, step: 1, value: 60 } }, [rect('Track', 0, 9, 300, 6, C.line, { radius: 3 }), rect('Fill', 0, 9, 180, 6, C.blue, { radius: 3 }), ellipse('Thumb', 166, 0, 24, 24, C.white, { strokes: [solid(C.blue)], strokeWeight: 2 })]),
    ])];
  }]]),

  navKit: (L) => documentWith('Navigation', [[L('내비게이션', 'Navigation'), () => {
    const tabs = [L('개요', 'Overview'), L('활동', 'Activity'), L('설정', 'Settings')];
    return [board(L('내비게이션', 'Navigation'), [
      text(L('탭', 'Tabs'), 0, -60, { size: 24, weight: 800 }),
      frame(L('탭', 'Tabs'), 0, 0, 480, 48, { fill: C.white, stroke: C.line, control: { kind: 'tabs', value: 0 } }, [...tabs.map((label, i) => frame(label, i * 140, 0, 140, 48, { fill: null }, [text(label, 0, 14, { size: 15, weight: i === 0 ? 700 : 400, color: i === 0 ? C.violet : C.grey, w: 140, align: 'center', name: 'Label' })])), rect('Indicator', 20, 45, 100, 3, C.violet, { radius: 2 })]),
      frame(L('세그먼트', 'Segmented'), 0, 90, 360, 40, { fill: C.soft, radius: 10, control: { kind: 'tabs', value: 1 } }, [L('일', 'Day'), L('주', 'Week'), L('월', 'Month')].map((label, i) => frame(label, 4 + i * 118, 4, 116, 32, { fill: i === 1 ? C.white : null, radius: 8, shadow: i === 1 }, [text(label, 0, 7, { size: 14, weight: 600, w: 116, align: 'center' })]))),
      text(L('브레드크럼', 'Breadcrumbs'), 0, 180, { size: 24, weight: 800 }),
      text(L('홈  /  프로젝트  /  웹사이트 개편  /  디자인', 'Home  /  Projects  /  Website refresh  /  Design'), 0, 230, { size: 15, color: C.dim }),
      text(L('페이지 번호', 'Pagination'), 0, 290, { size: 24, weight: 800 }),
      frame(L('페이지 번호', 'Pagination'), 0, 340, 400, 40, { fill: null, layout: 'horizontal', gap: 8 }, ['‹', '1', '2', '3', '…', '9', '›'].map((p, i) => frame(`Page ${p}`, 0, 0, 40, 40, { fill: i === 2 ? C.violet : C.white, radius: 8, stroke: i === 2 ? null : C.line }, [text(p, 0, 10, { size: 15, weight: 600, color: i === 2 ? C.white : C.ink, w: 40, align: 'center' })]))),
      text(L('사이드바', 'Sidebar'), 600, -60, { size: 24, weight: 800 }),
      frame(L('사이드바', 'Sidebar'), 600, 0, 260, 520, { fill: '#1E1B2E', radius: 16 }, [text('Studio', 24, 24, { size: 20, weight: 800, color: C.white }), ...[L('대시보드', 'Dashboard'), L('프로젝트', 'Projects'), L('팀', 'Team'), L('보고서', 'Reports'), L('설정', 'Settings')].map((label, i) => frame(label, 12, 80 + i * 48, 236, 40, { fill: i === 1 ? '#3A3360' : null, radius: 10 }, [glyph('Icon', 12, 8, 24, i === 1 ? C.white : C.grey), text(label, 48, 10, { size: 15, color: i === 1 ? C.white : '#B9B5CC', name: 'Label' })]))]),
      text(L('아래 탭 막대', 'Bottom tab bar'), 940, -60, { size: 24, weight: 800 }),
      { ...tabBar(W, [L('홈', 'Home'), L('검색', 'Search'), L('알림', 'Alerts'), L('나', 'Me')], 0, 0), x: 940 },
    ])];
  }]]),

  iconSet: (L) => documentWith('Icons', [[L('아이콘', 'Icons'), () => {
    const names = ['home', 'search', 'user', 'heart', 'star', 'bell', 'mail', 'camera', 'calendar', 'clock', 'cart', 'gear', 'lock', 'map', 'play', 'plus'];
    const drawn = (name, i) => {
      const c = C.ink; const s = 24;
      const shapes = {
        home: [rect('Body', 5, 10, 14, 10, null, { stroke: c, strokeWeight: 2, radius: 1 }), line('Roof L', 3, 11, 12, c, { weight: 2, rotation: 40 }), line('Roof R', 11, 3, 12, c, { weight: 2, rotation: -40 })],
        search: [ellipse('Lens', 3, 3, 13, 13, null, { strokes: [solid(c)], strokeWeight: 2 }), line('Handle', 14, 15, 8, c, { weight: 2, rotation: -45 })],
        user: [ellipse('Head', 8, 3, 8, 8, null, { strokes: [solid(c)], strokeWeight: 2 }), rect('Body', 4, 14, 16, 7, null, { stroke: c, strokeWeight: 2, radius: 6 })],
        heart: [star('Heart', 3, 4, 18, 16, null, { strokes: [solid(c)], strokeWeight: 2, pointCount: 3, innerRadius: 0.7 })],
        star: [star('Star', 2, 2, 20, 20, null, { strokes: [solid(c)], strokeWeight: 2 })],
        bell: [rect('Bell', 5, 4, 14, 14, null, { stroke: c, strokeWeight: 2, radius: 7 }), line('Base', 3, 18, 18, c, { weight: 2 }), ellipse('Clapper', 10, 19, 4, 4, c)],
        mail: [rect('Envelope', 2, 5, 20, 14, null, { stroke: c, strokeWeight: 2, radius: 2 }), line('Flap L', 3, 6, 11, c, { weight: 2, rotation: -35 }), line('Flap R', 12, 12, 11, c, { weight: 2, rotation: 35 })],
        camera: [rect('Body', 2, 6, 20, 14, null, { stroke: c, strokeWeight: 2, radius: 3 }), ellipse('Lens', 8, 9, 8, 8, null, { strokes: [solid(c)], strokeWeight: 2 })],
        calendar: [rect('Page', 3, 5, 18, 16, null, { stroke: c, strokeWeight: 2, radius: 2 }), line('Top', 3, 10, 18, c, { weight: 2 }), rect('Ring L', 7, 2, 2, 5, c), rect('Ring R', 15, 2, 2, 5, c)],
        clock: [ellipse('Face', 2, 2, 20, 20, null, { strokes: [solid(c)], strokeWeight: 2 }), rect('Hour', 11, 6, 2, 7, c), rect('Minute', 11, 11, 6, 2, c)],
        cart: [rect('Basket', 5, 6, 16, 10, null, { stroke: c, strokeWeight: 2, radius: 2 }), ellipse('Wheel L', 7, 18, 4, 4, c), ellipse('Wheel R', 16, 18, 4, 4, c)],
        gear: [star('Gear', 2, 2, 20, 20, null, { strokes: [solid(c)], strokeWeight: 2, pointCount: 8, innerRadius: 0.8 }), ellipse('Hub', 9, 9, 6, 6, null, { strokes: [solid(c)], strokeWeight: 2 })],
        lock: [rect('Body', 4, 10, 16, 11, null, { stroke: c, strokeWeight: 2, radius: 2 }), rect('Shackle', 7, 3, 10, 10, null, { stroke: c, strokeWeight: 2, radius: 5 })],
        map: [rect('Paper', 3, 4, 18, 16, null, { stroke: c, strokeWeight: 2, radius: 1 }), line('Fold 1', 9, 4, 16, c, { weight: 2, rotation: 90 }), line('Fold 2', 15, 4, 16, c, { weight: 2, rotation: 90 })],
        play: [star('Play', 5, 3, 16, 18, null, { strokes: [solid(c)], strokeWeight: 2, pointCount: 3, innerRadius: 0.5, rotation: -90 })],
        plus: [rect('Bar H', 4, 11, 16, 2, c), rect('Bar V', 11, 4, 2, 16, c)],
      };
      return frame(`icon/${name}`, (i % 8) * 120, Math.floor(i / 8) * 140, 96, 116, { fill: null }, [
        frame('Grid', 24, 12, 48, 48, { fill: '#F4F0FF', radius: 8, clip: false }, [{ ...frame('Glyph', 0, 0, s, s, { fill: null, clip: false }, shapes[name]), x: 12, y: 12 }]),
        text(name, 0, 76, { size: 13, color: C.dim, w: 96, align: 'center', name: 'Name' }),
      ]);
    };
    return [board(L('아이콘 세트', 'Icon set'), [text(L('아이콘 세트 · 24 px · 선 2 px', 'Icon set · 24 px · 2 px stroke'), 0, -70, { size: 28, weight: 800 }), ...names.map(drawn)])];
  }]]),

  feedbackKit: (L) => documentWith('Feedback', [[L('피드백', 'Feedback'), (doc, page) => {
    const banner = (kind, color, bg, words, y) => frame(`${L('배너', 'Banner')} / ${kind}`, 0, y, 560, 56, { fill: bg, radius: 12, stroke: color, layout: 'horizontal', gap: 12, pad: { t: 16, r: 16, b: 16, l: 16 }, counter: 'center' }, [glyph('Icon', 0, 0, 24, color), text(words, 0, 0, { size: 15, color: C.ink, name: 'Message' })]);
    const dialog = frame(L('대화상자', 'Dialog'), 700, 0, 420, 240, { fill: C.white, radius: 16, shadow: true }, [
      text(L('프로젝트를 지울까요?', 'Delete this project?'), 28, 28, { size: 22, weight: 800 }),
      text(L('지운 프로젝트는 30일 동안 휴지통에 남아요.', 'Deleted projects stay in the trash for 30 days.'), 28, 72, { size: 15, color: C.grey, w: 364 }),
      closeOverlay(button(L('취소', 'Cancel'), 180, 170, { fill: C.soft, color: C.ink, name: 'Cancel' })),
      closeOverlay(button(L('지우기', 'Delete'), 290, 170, { fill: C.red, name: 'Delete' })),
    ]);
    const screen = frame(L('알림 모음', 'Feedback'), 0, 0, 640, 760, { fill: C.white }, [
      text(L('배너', 'Banners'), 40, 40, { size: 24, weight: 800 }),
      { ...banner('info', C.blue, '#EAF0FF', L('새 버전이 나왔어요.', 'A new version is available.'), 0), x: 40, y: 90 },
      { ...banner('success', C.green, '#E6F6EE', L('저장했어요.', 'Saved.'), 0), x: 40, y: 158 },
      { ...banner('warning', '#C98A00', '#FFF6DD', L('저장 공간이 거의 찼어요.', 'Storage is almost full.'), 0), x: 40, y: 226 },
      { ...banner('error', C.red, '#FDECEC', L('연결이 끊겼어요.', 'Connection lost.'), 0), x: 40, y: 294 },
      text(L('토스트와 배지', 'Toast and badges'), 40, 390, { size: 24, weight: 800 }),
      frame(L('토스트', 'Toast'), 40, 440, 340, 52, { fill: C.ink, radius: 12 }, [text(L('링크를 복사했어요', 'Link copied'), 20, 16, { size: 15, color: C.white }), text(L('실행 취소', 'Undo'), 260, 16, { size: 15, weight: 700, color: '#8FB0FF' })]),
      ...[['3', C.red], [L('새', 'New'), C.blue], ['99+', C.violet]].map(([label, color], i) => chip(label, 40 + i * 90, 520, { fill: color, color: C.white, name: `${L('배지', 'Badge')} ${i + 1}` })),
      text(L('대화상자', 'Dialog'), 40, 600, { size: 24, weight: 800 }),
      button(L('프로젝트 지우기…', 'Delete project…'), 40, 650, { fill: C.red, name: 'Open dialog' }),
    ]);
    openOverlay(screen.children.find((n) => n.name === 'Open dialog'), dialog);
    flow(page, screen, L('대화상자 열기', 'Open the dialog'));
    return [screen, dialog];
  }]]),

  watch: (L) => documentWith('Watch', [[L('워치', 'Watch'), (doc, page) => {
    const s = 198; const hh = 242;
    const face = frame(L('시계 화면', 'Watch face'), 0, 0, s, hh, { fill: C.black, radius: 44 }, [
      text('10:09', 0, 40, { size: 48, weight: 700, color: C.white, w: s, align: 'center' }),
      text(L('12월 9일 수', 'Wed 9 Dec'), 0, 104, { size: 14, color: C.grey, w: s, align: 'center' }),
      ellipse(L('활동', 'Activity'), 24, 150, 60, 60, null, { strokes: [solid(C.red)], strokeWeight: 7, arc: { start: -90, sweep: 250, inner: 0 } }),
      frame(L('심박', 'Heart'), 106, 150, 68, 60, { fill: '#2A1214', radius: 16 }, [text('♥ 72', 10, 20, { size: 15, weight: 700, color: C.red })]),
    ]);
    const heart = frame(L('심박', 'Heart rate'), s + 60, 0, s, hh, { fill: C.black, radius: 44 }, [
      back(text(L('‹ 심박', '‹ Heart'), 20, 20, { size: 14, weight: 600, color: C.red, name: 'Back' })),
      text('72', 20, 56, { size: 56, weight: 800, color: C.white }), text('BPM', 100, 86, { size: 14, color: C.grey }),
      bars(L('그래프', 'Graph'), 16, 140, s - 32, 70, [62, 70, 68, 75, 90, 84, 72, 70, 66, 72], C.red),
    ]);
    link(face.children[3], heart, 'push', 'left');
    flow(page, face, L('심박 보기', 'Heart rate'));
    return [face, heart];
  }]]),

  reader: (L) => documentWith('Reader', [[L('리더', 'Reader'), (doc, page) => {
    const w = 1024; const h = 768;
    const books = [[L('바다의 노래', 'Song of the Sea'), C.blue], [L('겨울 숲', 'Winter Wood'), C.teal], [L('오래된 지도', 'The Old Map'), '#8A5A2B'], [L('별을 세는 밤', 'Counting Stars'), C.violet], [L('작은 정원', 'A Small Garden'), C.green], [L('붉은 등대', 'The Red Lighthouse'), C.red]];
    const shelf = frame(L('책장', 'Bookshelf'), 0, 0, w, h, { fill: '#FBF7F1' }, [
      text(L('내 책장', 'My books'), 48, 48, { size: 34, weight: 800 }),
      frame(L('읽는 중', 'Reading now'), 48, 110, w - 96, 150, { fill: C.white, radius: 18, shadow: true }, [picture('Cover', 20, 15, 84, 120, C.blue, C.teal, 6), text(L('바다의 노래', 'Song of the Sea'), 128, 30, { size: 22, weight: 700 }), text(L('42% · 남은 시간 2시간', '42% · 2 h left'), 128, 66, { size: 15, color: C.grey }), rect('Track', 128, 100, 400, 6, C.soft, { radius: 3 }), rect('Progress', 128, 100, 168, 6, '#8A5A2B', { radius: 3 })]),
      ...books.map(([title, color], i) => frame(title, 48 + i * 156, 300, 140, 260, { fill: null }, [picture('Cover', 0, 0, 140, 200, color, '#FFFFFF', 8), text(title, 0, 212, { size: 14, weight: 600, w: 140, name: 'Title' })])),
    ]);
    const page1 = frame(L('읽기', 'Reading'), w + 80, 0, w, h, { fill: '#FBF7F1' }, [
      back(text(L('‹ 책장', '‹ Library'), 32, 28, { size: 15, color: '#8A5A2B', name: 'Back' })),
      text(L('1장 · 바닷가 마을', 'Chapter 1 · The harbour town'), 0, 90, { size: 15, color: C.grey, w, align: 'center' }),
      text(L('아침마다 안개가 마을을 덮었다. 사람들은 등대 불빛을 따라 부두로 나갔고, 아이들은 젖은 돌계단을 뛰어 내려갔다. 그날 아침, 바다는 유난히 조용했다.', 'Every morning the fog covered the town. People followed the lighthouse down to the harbour, and the children ran down the wet stone steps. That morning, the sea was unusually quiet.'), 112, 150, { size: 22, w: 360, lineHeight: 180, font: 'Georgia' }),
      text(L('할머니는 창가에 앉아 오래된 지도를 펼쳤다. 지도 한쪽 구석에는 아무도 가 보지 못한 섬이 그려져 있었다.', 'Grandmother sat at the window and unfolded an old map. In one corner was an island nobody had ever visited.'), 552, 150, { size: 22, w: 360, lineHeight: 180, font: 'Georgia' }),
      text('12 / 284', 0, h - 48, { size: 13, color: C.grey, w, align: 'center' }),
    ]);
    link(shelf.children[1], page1, 'dissolve');
    flow(page, shelf, L('읽기', 'Read'));
    return [shelf, page1];
  }]]),

  slides: (L) => documentWith('Slides', [[L('슬라이드', 'Slides'), (doc, page) => {
    const w = 1920; const h = 1080;
    const slide = (name, i, fill, children) => frame(name, 0, i * (h + 120), w, h, { fill }, children);
    const cover = slide(L('표지', 'Cover'), 0, gradient(C.violet, C.pink, 135), [text(L('2027 디자인 계획', 'Design plan 2027'), 160, 380, { size: 120, weight: 800, color: C.white }), text(L('제품 디자인 팀 · 12월 9일', 'Product design · 9 December'), 160, 560, { size: 40, color: '#F4E9FF' })]);
    const agenda = slide(L('목차', 'Agenda'), 1, C.white, [text(L('오늘 이야기할 것', 'Today'), 160, 140, { size: 72, weight: 800 }), ...[L('올해 돌아보기', 'Looking back'), L('디자인 시스템 2.0', 'Design system 2.0'), L('새 모바일 앱', 'The new mobile app'), L('일정', 'Timeline')].map((item, i) => frame(item, 160, 320 + i * 150, 1400, 120, { fill: null }, [text(`0${i + 1}`, 0, 20, { size: 56, weight: 800, color: C.violet, name: 'Number' }), text(item, 160, 30, { size: 48, name: 'Item' })]))]);
    const chart = slide(L('지표', 'Metrics'), 2, C.white, [text(L('사용자가 두 배로 늘었어요', 'Users doubled this year'), 160, 140, { size: 72, weight: 800 }), bars(L('막대 차트', 'Bar chart'), 160, 340, 1100, 560, [12, 15, 18, 22, 27, 31, 36, 42, 47, 55, 62, 70], C.violet), text('+118%', 1400, 520, { size: 120, weight: 800, color: C.orange }), text(L('작년 대비 월간 사용자', 'Monthly users vs last year'), 1400, 680, { size: 32, color: C.grey, w: 400 })]);
    const end = slide(L('끝', 'Thanks'), 3, C.ink, [text(L('고맙습니다', 'Thank you'), 0, 440, { size: 120, weight: 800, color: C.white, w, align: 'center' }), text(L('질문은 언제든 환영해요', 'Questions welcome'), 0, 600, { size: 40, color: C.grey, w, align: 'center' })]);
    const all = [cover, agenda, chart, end];
    all.forEach((s, i) => { if (i < all.length - 1) link(s, all[i + 1], 'dissolve'); });
    flow(page, cover, L('발표', 'Presentation'));
    return all;
  }]]),

  socialSet: (L) => documentWith('Social set', [[L('게시물', 'Posts'), () => [
    frame(L('정사각형 1080', 'Square 1080'), 0, 0, 1080, 1080, { fill: gradient(C.pink, C.yellow, 135) }, [text(L('겨울 세일', 'Winter sale'), 100, 300, { size: 140, weight: 800, color: C.white }), text(L('전 품목 30% 할인', '30% off everything'), 100, 520, { size: 64, weight: 700, color: C.white }), frame(L('기간', 'Dates'), 100, 840, 560, 100, { fill: C.white, radius: 50 }, [text(L('12월 20일 – 31일', '20 – 31 December'), 0, 26, { size: 40, weight: 700, color: C.pink, w: 560, align: 'center' })])]),
    frame(L('세로 스토리', 'Story 1080×1920'), 1200, 0, 1080, 1920, { fill: C.ink }, [picture('Photo', 0, 0, 1080, 1200, C.pink, C.violet, 0), text(L('새 컬렉션', 'New collection'), 80, 1300, { size: 120, weight: 800, color: C.white }), text(L('지금 둘러보세요', 'Have a look now'), 80, 1460, { size: 56, color: '#FFD7EC' }), frame(L('위로 밀기', 'Swipe up'), 340, 1700, 400, 100, { fill: C.white, radius: 50 }, [text(L('구경하기 ↑', 'Shop now ↑'), 0, 26, { size: 40, weight: 700, color: C.ink, w: 400, align: 'center' })])]),
    frame(L('배너 1500×500', 'Banner 1500×500'), 0, 2040, 1500, 500, { fill: C.white }, [rect('Band', 0, 0, 700, 500, gradient(C.yellow, C.pink, 120)), text(L('매주 새로운 디자인 팁', 'Design tips every week'), 760, 160, { size: 64, weight: 800, w: 680 }), text('@studio', 760, 340, { size: 36, color: C.grey })]),
  ]]]),

  storeShots: (L) => documentWith('Store', [[L('스토어', 'Store'), () => {
    const shot = (i, title, color, screenChildren) => frame(`${L('화면', 'Shot')} ${i + 1}`, i * 1360, 0, 1290, 2796, { fill: gradient(color, '#FFFFFF', 180) }, [
      text(title, 100, 180, { size: 110, weight: 800, color: C.white, w: 1090, lineHeight: 115 }),
      frame(L('기기', 'Device'), 195, 700, 900, 1950, { fill: C.black, radius: 120 }, [frame(L('화면', 'Screen'), 30, 30, 840, 1890, { fill: C.white, radius: 96 }, screenChildren)]),
    ]);
    return [
      shot(0, L('여행 계획을\n한곳에서', 'Plan every trip\nin one place'), C.blue, [picture('Hero', 40, 160, 760, 520, C.blue, C.teal, 40), text(L('제주 3박 4일', '4 days in Lisbon'), 60, 740, { size: 64, weight: 800 }), ...[0, 1, 2].map((i) => rect(`Row ${i + 1}`, 60, 880 + i * 200, 720, 160, C.soft, { radius: 32 }))]),
      shot(1, L('지도로 한눈에', 'See it all\non the map'), C.violet, [rect('Map', 0, 0, 840, 1890, '#E6EEF5', { radius: 96 }), ...[[200, 500], [520, 760], [340, 1100]].map(([x, y], i) => ellipse(`Pin ${i + 1}`, x, y, 72, 72, C.violet))]),
      shot(2, L('친구와\n함께 짜기', 'Plan it\nwith friends'), C.pink, [...[0, 1, 2, 3].map((i) => avatar(`Friend ${i + 1}`, 80 + i * 170, 200, 140, [C.pink, C.blue, C.green, C.orange][i], C.yellow)), ...[0, 1, 2].map((i) => rect(`Message ${i + 1}`, i % 2 ? 260 : 60, 460 + i * 220, 520, 160, i % 2 ? C.pink : C.soft, { radius: 48 }))]),
    ];
  }]]),

  wireflow: (L) => documentWith('Wireflow', [[L('와이어플로', 'Wireflow'), (doc, page) => {
    const box = (name, x, y, w, h, fill = '#E4E4E4') => rect(name, x, y, w, h, fill, { radius: 6 });
    const bar = (name, x, y, w) => rect(name, x, y, w, 12, '#C8C8C8', { radius: 6 });
    const screen = (name, i, children) => frame(name, i * (W + 120), 0, W, H, { fill: C.white, stroke: '#9A9A9A', radius: 24 }, children);
    const list = screen(L('목록', 'List'), 0, [bar('Title', 24, 56, 160), box('Search', 24, 88, W - 48, 44), ...[0, 1, 2, 3, 4].map((i) => frame(`${L('항목', 'Item')} ${i + 1}`, 24, 160 + i * 96, W - 48, 80, { fill: null, stroke: '#D0D0D0', radius: 8 }, [box('Thumb', 12, 12, 56, 56), bar('Line 1', 84, 20, 180), bar('Line 2', 84, 44, 120)]))]);
    const detail = screen(L('상세', 'Detail'), 1, [box('Back', 16, 48, 40, 40), box('Picture', 0, 100, W, 260), bar('Title', 24, 390, 240), bar('Line 1', 24, 420, 320), bar('Line 2', 24, 444, 280), box(L('버튼', 'Button'), 24, H - 100, W - 48, 52, '#9A9A9A')]);
    const done = screen(L('완료', 'Done'), 2, [ellipse('Check', W / 2 - 48, 280, 96, 96, '#C8C8C8'), bar('Title', W / 2 - 100, 420, 200), bar('Line', W / 2 - 140, 450, 280), box(L('처음으로', 'Restart'), 24, H - 100, W - 48, 52, '#9A9A9A')]);
    const note = (words, x, y) => frame(L('메모', 'Note'), x, y, 220, 120, { fill: '#FFF4B8', radius: 4, shadow: true }, [text(words, 14, 14, { size: 14, w: 192, name: 'Text' })]);
    link(list.children[2], detail); back(detail.children[0]); link(detail.children[5], done, 'dissolve'); link(done.children[3], list, 'dissolve');
    flow(page, list, L('와이어플로', 'Wireflow'));
    return [list, detail, done, note(L('목록은 최신순. 당겨서 새로고침.', 'Newest first. Pull to refresh.'), 0, H + 40), note(L('버튼은 화면 아래에 고정.', 'The button stays pinned to the bottom.'), W + 120, H + 40)];
  }]]),

  newsletter: (L) => documentWith('Newsletter', [[L('메일', 'Email'), () => {
    const w = 600;
    const article = (title, words, y, color) => frame(title, 0, y, w, 220, { fill: C.white }, [picture('Picture', 40, 20, 200, 180, color, '#FFFFFF', 10), text(title, 264, 30, { size: 20, weight: 700, w: 296, name: 'Title' }), text(words, 264, 70, { size: 15, color: C.dim, w: 296, lineHeight: 150, name: 'Body' }), text(L('더 읽기 →', 'Read more →'), 264, 160, { size: 14, weight: 700, color: C.teal, name: 'Link' })]);
    return [frame(L('뉴스레터', 'Newsletter'), 0, 0, w, 1500, { fill: C.soft }, [
      frame(L('머리', 'Masthead'), 0, 0, w, 100, { fill: C.white }, [text('Weekly Studio', 40, 34, { size: 26, weight: 800 }), text(L('12월 2주', 'Dec · week 2'), 450, 42, { size: 14, color: C.grey })]),
      frame(L('대표 이야기', 'Feature'), 0, 100, w, 460, { fill: C.white }, [picture('Hero', 40, 0, 520, 260, C.teal, C.blue, 14), text(L('올해의 디자인 트렌드 다섯 가지', 'Five design trends of the year'), 40, 290, { size: 30, weight: 800, w: 520 }), text(L('부드러운 3D, 굵은 글꼴, 그리고 다시 돌아온 그라데이션까지.', 'Soft 3D, bold type and the return of gradients.'), 40, 380, { size: 16, color: C.dim, w: 520 }), button(L('읽어 보기', 'Read the story'), 40, 412, { fill: C.teal, name: 'Read' })]),
      rect('Gap 1', 0, 560, w, 16, C.soft),
      article(L('색 대비 확인하는 법', 'Checking colour contrast'), L('글자가 잘 읽히는지 1분이면 확인할 수 있어요.', 'A one-minute check that your text is readable.'), 576, C.orange),
      article(L('컴포넌트 이름 짓기', 'Naming components'), L('찾기 쉬운 이름의 세 가지 규칙.', 'Three rules for names that are easy to find.'), 796, C.violet),
      article(L('이번 주의 작업', 'Work of the week'), L('독자가 보내 준 날씨 앱 시안.', 'A weather app sent in by a reader.'), 1016, C.pink),
      frame(L('바닥글', 'Footer'), 0, 1260, w, 240, { fill: C.ink }, [text('Weekly Studio', 0, 50, { size: 20, weight: 800, color: C.white, w, align: 'center' }), text(L('이 메일을 그만 받으려면 구독을 해지하세요.', 'Unsubscribe if you would rather not get these emails.'), 0, 100, { size: 13, color: C.grey, w, align: 'center' }), text(L('서울시 중구 세종대로 110', '110 King Street, London'), 0, 130, { size: 13, color: C.grey, w, align: 'center' })]),
    ])];
  }]]),

  modalFlow: (L) => documentWith('Dialogs', [[L('대화상자', 'Dialogs'), (doc, page) => {
    const base = frame(L('설정 화면', 'Settings'), 0, 0, 1280, 800, { fill: C.soft }, [
      text(L('계정 설정', 'Account settings'), 80, 64, { size: 36, weight: 800 }),
      ...[[L('프로필', 'Profile'), L('이름과 사진', 'Name and picture')], [L('알림', 'Notifications'), L('메일과 푸시', 'Email and push')], [L('보안', 'Security'), L('비밀번호와 2단계 인증', 'Password and two-step sign-in')]].map(([title, caption], i) => row(title, caption, '›', 80, 140 + i * 84, 640, { mark: C.blue })),
      button(L('계정 지우기…', 'Delete account…'), 80, 420, { fill: C.red, name: 'Delete account' }),
    ]);
    const confirm = frame(L('확인', 'Confirm'), 1400, 0, 440, 260, { fill: C.white, radius: 16, shadow: true }, [
      text(L('정말 지울까요?', 'Delete your account?'), 28, 28, { size: 24, weight: 800 }),
      text(L('모든 프로젝트와 파일이 지워지고 되돌릴 수 없어요.', 'All projects and files go, and this cannot be undone.'), 28, 74, { size: 15, color: C.grey, w: 384 }),
      closeOverlay(button(L('취소', 'Cancel'), 196, 188, { fill: C.soft, color: C.ink, name: 'Cancel' })),
      button(L('지우기', 'Delete'), 310, 188, { fill: C.red, name: 'Delete' }),
    ]);
    const password = frame(L('비밀번호 확인', 'Password check'), 1400, 340, 440, 280, { fill: C.white, radius: 16, shadow: true }, [
      text(L('비밀번호를 넣어 주세요', 'Enter your password'), 28, 28, { size: 24, weight: 800 }),
      input('••••••••', 28, 86, 384, { name: 'Password' }),
      closeOverlay(button(L('취소', 'Cancel'), 196, 206, { fill: C.soft, color: C.ink, name: 'Cancel' })),
      button(L('확인', 'Confirm'), 310, 206, { fill: C.red, name: 'Confirm' }),
    ]);
    const gone = frame(L('지움', 'Deleted'), 1400, 700, 440, 220, { fill: C.white, radius: 16, shadow: true }, [
      ellipse('Check', 186, 28, 68, 68, C.green), text(L('계정을 지웠어요', 'Your account is deleted'), 0, 120, { size: 20, weight: 800, w: 440, align: 'center' }),
      closeOverlay(button(L('닫기', 'Close'), 180, 160, { fill: C.soft, color: C.ink, name: 'Close' })),
    ]);
    openOverlay(base.children.find((n) => n.name === 'Delete account'), confirm);
    swapOverlay(confirm.children.find((n) => n.name === 'Delete'), password);
    swapOverlay(password.children.find((n) => n.name === 'Confirm'), gone);
    flow(page, base, L('계정 지우기', 'Delete account'));
    return [base, confirm, password, gone];
  }]]),

  tvApp: (L) => documentWith('TV', [[L('TV', 'TV'), (doc, page) => {
    const w = 1920; const h = 1080;
    const tile = (title, x, y, color, focused = false) => frame(title, x, y, 400, 225, { fill: gradient(color, '#000000', 160), radius: 12, stroke: focused ? C.white : null, strokeWeight: focused ? 6 : 1 }, [text(title, 20, 175, { size: 22, weight: 700, color: C.white, name: 'Title' })]);
    const rowOf = (label, y, items, focusFirst = false) => frame(label, 96, y, w - 96, 290, { fill: null }, [text(label, 0, 0, { size: 30, weight: 700, color: C.white, name: 'Label' }), ...items.map(([title, color], i) => tile(title, i * 430, 50, color, focusFirst && i === 0))]);
    const home = frame(L('홈', 'Home'), 0, 0, w, h, { fill: '#0E0E12' }, [
      picture('Hero', 0, 0, w, 560, C.red, '#0E0E12', 0),
      text(L('밤의 도시', 'City at Night'), 96, 200, { size: 84, weight: 800, color: C.white }),
      text(L('새 시즌 · 매주 금요일', 'New season · Fridays'), 96, 310, { size: 30, color: '#E0E0E0' }),
      button(L('▶ 재생', '▶ Play'), 96, 380, { fill: C.white, color: C.ink, size: 26, name: 'Play' }),
      rowOf(L('이어 보기', 'Continue watching'), 600, [[L('밤의 도시', 'City at Night'), C.red], [L('산으로', 'To the Hills'), C.green], [L('우주 정거장', 'Orbit'), C.violet], [L('요리 여행', 'Food Trip'), C.orange]], true),
    ]);
    const detail = frame(L('상세', 'Detail'), 0, h + 160, w, h, { fill: '#0E0E12' }, [
      picture('Backdrop', 800, 0, 1120, h, C.red, '#0E0E12', 0),
      back(text(L('‹ 뒤로', '‹ Back'), 96, 64, { size: 26, color: C.grey, name: 'Back' })),
      text(L('밤의 도시', 'City at Night'), 96, 260, { size: 84, weight: 800, color: C.white }),
      text(L('시즌 2 · 8화 · 15세', 'Season 2 · 8 episodes · 15'), 96, 370, { size: 28, color: C.grey }),
      text(L('불빛이 꺼지지 않는 도시에서 벌어지는 여덟 개의 밤 이야기.', 'Eight stories from a city where the lights never go out.'), 96, 430, { size: 30, color: '#E0E0E0', w: 700, lineHeight: 150 }),
      button(L('▶ 2화 이어 보기', '▶ Resume episode 2'), 96, 600, { fill: C.white, color: C.ink, size: 26, name: 'Resume' }),
    ]);
    link(home.children[4].children[1], detail, 'dissolve');
    flow(page, home, L('둘러보기', 'Browse'));
    return [home, detail];
  }]]),

  buttonKit: (L) => documentWith('Buttons', [[L('버튼', 'Buttons'), () => {
    const kinds = [[L('기본', 'Primary'), C.blue, C.white, null], [L('보조', 'Secondary'), C.white, C.blue, C.blue], [L('텍스트', 'Ghost'), null, C.blue, null], [L('위험', 'Danger'), C.red, C.white, null]];
    const sizes = [['S', 13, { t: 6, r: 12, b: 6, l: 12 }], ['M', 15, { t: 10, r: 18, b: 10, l: 18 }], ['L', 17, { t: 14, r: 24, b: 14, l: 24 }]];
    const states = [[L('기본', 'Default'), 1], [L('누름', 'Pressed'), 0.8], [L('비활성', 'Disabled'), 0.4]];
    return [board(L('버튼 세트', 'Button set'), [
      text(L('종류 × 크기', 'Kinds × sizes'), 0, -60, { size: 24, weight: 800 }),
      ...sizes.map(([s], c) => text(s, 160 + c * 170, -20, { size: 13, weight: 700, color: C.grey, name: `Size ${s}` })),
      ...kinds.flatMap(([label, fill, color, stroke], r) => [
        text(label, 0, 18 + r * 70, { size: 14, color: C.dim, name: 'Kind' }),
        ...sizes.map(([s, size, pad], c) => button(L('버튼', 'Button'), 160 + c * 170, r * 70 + (3 - c) * 4, { fill, color, stroke, size, pad, name: `${label}/${s}` })),
      ]),
      text(L('상태', 'States'), 0, 330, { size: 24, weight: 800 }),
      ...states.map(([label, opacity], i) => ({ ...button(label, i * 170, 390, { fill: C.blue, name: `State/${label}` }), opacity })),
      text(L('아이콘 버튼', 'Icon buttons'), 600, 330, { size: 24, weight: 800 }),
      ...[C.blue, C.soft, C.ink].map((fill, i) => frame(`${L('아이콘 버튼', 'Icon button')} ${i + 1}`, 600 + i * 64, 390, 48, 48, { fill, radius: 24 }, [glyph('Icon', 12, 12, 24, fill === C.soft ? C.ink : C.white)])),
      frame(L('불러오는 중', 'Loading'), 820, 390, 150, 44, { fill: C.blue, radius: 8 }, [ellipse('Spinner', 18, 12, 20, 20, null, { strokes: [solid(C.white)], strokeWeight: 3, arc: { start: 0, sweep: 270, inner: 0 } }), text(L('저장 중…', 'Saving…'), 50, 12, { size: 15, weight: 600, color: C.white, name: 'Label' })]),
    ])];
  }]]),

  cardKit: (L) => documentWith('Cards', [[L('카드', 'Cards'), () => {
    const product = (name, price, x, from, to) => frame(name, x, 0, 240, 320, { fill: C.white, radius: 16, shadow: true }, [
      picture('Picture', 0, 0, 240, 180, from, to, 0), text(name, 16, 196, { size: 17, weight: 700, name: 'Title' }), text(price, 16, 226, { size: 15, color: C.dim, name: 'Price' }),
      button(L('담기', 'Add'), 16, 262, { fill: C.blue, size: 14, pad: { t: 8, r: 16, b: 8, l: 16 }, name: 'Add' }),
    ]);
    const stat = (label, value, change, x, good) => frame(label, x, 380, 240, 120, { fill: C.white, radius: 16, stroke: C.line }, [
      text(label, 20, 20, { size: 14, color: C.grey, name: 'Label' }), text(value, 20, 44, { size: 30, weight: 800, name: 'Value' }),
      text(change, 20, 86, { size: 13, weight: 700, color: good ? C.green : C.red, name: 'Change' }),
    ]);
    return [board(L('카드', 'Cards'), [
      text(L('상품 카드', 'Product cards'), 0, -60, { size: 24, weight: 800 }),
      product(L('운동화', 'Sneakers'), '₩89,000', 0, C.orange, C.yellow), product(L('헤드폰', 'Headphones'), '₩159,000', 270, C.violet, C.pink), product(L('배낭', 'Backpack'), '₩64,000', 540, C.teal, C.green),
      frame(L('프로필 카드', 'Profile card'), 840, 0, 280, 320, { fill: C.white, radius: 16, shadow: true }, [
        picture('Cover', 0, 0, 280, 90, C.blue, C.violet, 0), avatar('Avatar', 100, 50, 80), text(L('김하늘', 'Sky Kim'), 0, 144, { size: 19, weight: 800, w: 280, align: 'center', name: 'Name' }),
        text(L('프로덕트 디자이너', 'Product designer'), 0, 174, { size: 14, color: C.grey, w: 280, align: 'center', name: 'Role' }),
        button(L('팔로우', 'Follow'), 96, 240, { fill: C.blue, name: 'Follow' }),
      ]),
      stat(L('매출', 'Revenue'), '₩4.8M', L('▲ 12% 지난달보다', '▲ 12% vs last month'), 0, true), stat(L('주문', 'Orders'), '1,284', L('▲ 8%', '▲ 8%'), 270, true), stat(L('반품', 'Returns'), '36', L('▼ 3%', '▼ 3%'), 540, false),
      frame(L('글 카드', 'Article card'), 840, 380, 280, 120, { fill: C.white, radius: 16, stroke: C.line }, [picture('Thumb', 16, 16, 88, 88, C.pink, C.orange, 10), text(L('새 기능 소개', 'What is new'), 120, 22, { size: 16, weight: 700, name: 'Title' }), text(L('5분 읽기', '5 min read'), 120, 52, { size: 13, color: C.grey, name: 'Meta' })]),
    ])];
  }]]),

  dataKit: (L) => documentWith('Data', [[L('표와 목록', 'Tables and lists'), () => {
    const cols = [[L('이름', 'Name'), 220], [L('역할', 'Role'), 180], [L('상태', 'Status'), 140], [L('최근 접속', 'Last seen'), 160]];
    const people = [[L('안나', 'Anna'), L('디자이너', 'Designer'), 'active'], [L('벤', 'Ben'), L('개발자', 'Engineer'), 'away'], [L('클로이', 'Chloe'), L('기획자', 'Product'), 'active'], [L('대니', 'Danny'), L('마케터', 'Marketing'), 'off'], [L('에바', 'Eva'), L('개발자', 'Engineer'), 'active']];
    const tagOf = { active: [L('활동 중', 'Active'), '#E6F6EE', C.green], away: [L('자리 비움', 'Away'), '#FFF6DD', '#C98A00'], off: [L('꺼짐', 'Offline'), C.soft, C.grey] };
    const xs = cols.reduce((list, [, w], i) => [...list, i ? list[i - 1] + cols[i - 1][1] : 0], []);
    const tableRow = ([name, role, state], r) => frame(`${L('행', 'Row')} ${r + 1}`, 0, 48 + r * 56, 700, 56, { fill: r % 2 ? C.soft : C.white }, [
      avatar('Avatar', 16, 14, 28), text(name, 54, 18, { size: 15, weight: 600, name: 'Name' }), text(role, xs[1] + 16, 18, { size: 15, color: C.dim, name: 'Role' }),
      frame('Status', xs[2] + 16, 15, 90, 26, { fill: tagOf[state][1], radius: 13 }, [text(tagOf[state][0], 0, 5, { size: 12, weight: 700, color: tagOf[state][2], w: 90, align: 'center', name: 'Label' })]),
      text(L(`${r + 1}시간 전`, `${r + 1} h ago`), xs[3] + 16, 18, { size: 14, color: C.grey, name: 'Seen' }),
    ]);
    return [board(L('표와 목록', 'Tables and lists'), [
      text(L('표', 'Table'), 0, -60, { size: 24, weight: 800 }),
      frame(L('표', 'Table'), 0, 0, 700, 48 + people.length * 56, { fill: C.white, radius: 12, stroke: C.line }, [
        frame(L('머리글', 'Header'), 0, 0, 700, 48, { fill: '#EEF2FF' }, cols.map(([label], i) => text(label, xs[i] + 16, 15, { size: 13, weight: 700, color: C.blue, name: label }))),
        ...people.map(tableRow),
      ]),
      frame(L('페이지 번호', 'Pagination'), 0, 380, 300, 36, { fill: null, layout: 'horizontal', gap: 6 }, ['‹', '1', '2', '3', '›'].map((p, i) => frame(`Page ${p}`, 0, 0, 36, 36, { fill: i === 1 ? C.blue : C.white, radius: 8, stroke: i === 1 ? null : C.line }, [text(p, 0, 9, { size: 14, weight: 600, color: i === 1 ? C.white : C.ink, w: 36, align: 'center', name: 'Label' })]))),
      text(L('목록', 'List'), 780, -60, { size: 24, weight: 800 }),
      ...[[L('받은 파일', 'Received files'), L('3개 새로 옴', '3 new'), '12'], [L('공유 폴더', 'Shared folders'), L('팀 5명', '5 people'), '8'], [L('휴지통', 'Trash'), L('30일 뒤 지움', 'Emptied after 30 days'), '4'], [L('보관함', 'Archive'), L('지난해', 'Last year'), '120']].map(([title, caption, value], i) => row(title, caption, value, 780, i * 76, 360, { fill: C.soft })),
    ])];
  }]]),

  chartKit: (L) => documentWith('Charts', [[L('차트', 'Charts'), () => {
    const panel = (title, x, y, w, h, children) => frame(title, x, y, w, h, { fill: C.white, radius: 16, stroke: C.line }, [text(title, 20, 18, { size: 16, weight: 700, name: 'Title' }), ...children]);
    const points = [40, 64, 52, 80, 70, 96, 88];
    const lineChart = points.flatMap((v, i) => [ellipse(`Point ${i + 1}`, 24 + i * 56 - 5, 190 - v - 5, 10, 10, C.violet), ...(i ? [rect(`Segment ${i}`, 24 + (i - 1) * 56, 190 - (points[i - 1] + v) / 2, 56, 2, C.violet, { rotation: -Math.atan2(v - points[i - 1], 56) * 180 / Math.PI })] : [])]);
    const slices = [[0, 160, C.blue], [160, 110, C.orange], [270, 90, C.green]];
    return [board(L('차트', 'Charts'), [
      text(L('차트 모음', 'Chart kit'), 0, -60, { size: 24, weight: 800 }),
      panel(L('막대 차트', 'Bar chart'), 0, 0, 400, 240, [bars('Bars', 20, 56, 360, 160, [30, 52, 41, 66, 58, 80, 72], C.blue)]),
      panel(L('꺾은선 차트', 'Line chart'), 430, 0, 400, 240, [frame('Plot', 0, 30, 400, 200, { fill: null, clip: false }, lineChart)]),
      panel(L('도넛 차트', 'Donut chart'), 860, 0, 300, 240, [...slices.map(([start, sweep, color], i) => ellipse(`Slice ${i + 1}`, 80, 56, 160, 160, color, { arc: { start, sweep, inner: 0.6 } })), text('64%', 80, 122, { size: 24, weight: 800, w: 160, align: 'center', name: 'Value' })]),
      ...[[L('방문', 'Visits'), '24.1K', C.blue, 0.72], [L('가입', 'Sign-ups'), '1,920', C.violet, 0.48], [L('전환율', 'Conversion'), '7.9%', C.green, 0.79]].map(([label, value, color, p], i) => panel(label, i * 390, 270, 370, 130, [
        text(value, 20, 46, { size: 28, weight: 800, name: 'Value' }), rect('Track', 20, 96, 330, 8, C.soft, { radius: 4 }), rect('Progress', 20, 96, Math.round(330 * p), 8, color, { radius: 4 }),
      ])),
    ])];
  }]]),

  spacingKit: (L) => documentWith('Spacing', [[L('간격과 그림자', 'Spacing and shadows'), () => {
    const space = [4, 8, 12, 16, 24, 32, 48, 64];
    const radii = [0, 4, 8, 12, 16, 24, 999];
    const shadows = [[0, 0, 0], [1, 2, 0.08], [2, 8, 0.1], [3, 16, 0.12], [4, 28, 0.16]];
    return [board(L('간격과 그림자', 'Spacing and shadows'), [
      text(L('간격 단계', 'Spacing scale'), 0, -60, { size: 24, weight: 800 }),
      ...space.flatMap((s, i) => [rect(`space/${s}`, i * 100, 64 - s, s, s, C.violet, { radius: 2, opacity: 0.85 }), text(`${s}`, i * 100, 76, { size: 14, weight: 700, name: `space/${s} value` }), text(`${s / 4}×`, i * 100, 94, { size: 12, color: C.grey, name: `space/${s} step` })]),
      text(L('모서리', 'Corner radius'), 0, 170, { size: 24, weight: 800 }),
      ...radii.flatMap((r, i) => [rect(`radius/${r === 999 ? 'full' : r}`, i * 110, 230, 80, 80, '#EDE6FF', { radius: Math.min(r, 40), stroke: C.violet }), text(r === 999 ? 'full' : `${r}`, i * 110, 322, { size: 14, weight: 700, name: `radius/${r === 999 ? 'full' : r} value` })]),
      text(L('그림자 높이', 'Elevation'), 0, 400, { size: 24, weight: 800 }),
      ...shadows.map(([level, blur, opacity], i) => frame(`elevation/${level}`, i * 180, 460, 150, 100, { fill: C.white, radius: 12, stroke: level ? null : C.line, effects: level ? [{ type: 'dropShadow', color: '#000000', opacity, x: 0, y: level * 2, blur, spread: 0, visible: true }] : [] }, [
        text(`${L('높이', 'Level')} ${level}`, 16, 16, { size: 15, weight: 700, name: 'Label' }), text(level ? `blur ${blur}` : L('그림자 없음', 'No shadow'), 16, 44, { size: 13, color: C.grey, name: 'Spec' }),
      ])),
    ])];
  }]]),

  avatarKit: (L) => documentWith('People', [[L('아바타와 배지', 'Avatars and badges'), () => {
    const sizes = [24, 32, 40, 56, 72, 96];
    const pairs = [[C.violet, C.pink], [C.blue, C.teal], [C.orange, C.yellow], [C.green, C.teal]];
    const presence = [[L('온라인', 'Online'), C.green], [L('자리 비움', 'Away'), C.yellow], [L('방해 금지', 'Busy'), C.red], [L('오프라인', 'Offline'), C.grey]];
    return [board(L('아바타와 배지', 'Avatars and badges'), [
      text(L('아바타 크기', 'Avatar sizes'), 0, -60, { size: 24, weight: 800 }),
      ...sizes.flatMap((s, i) => { const x = sizes.slice(0, i).reduce((a, b) => a + b + 28, 0); return [avatar(`avatar/${s}`, x, 96 - s, s, ...pairs[i % 4]), text(`${s}`, x, 104, { size: 12, color: C.grey, w: s, align: 'center', name: `avatar/${s} size` })]; }),
      text(L('상태 표시', 'Presence'), 0, 170, { size: 24, weight: 800 }),
      ...presence.map(([label, color], i) => frame(label, i * 150, 230, 130, 80, { fill: null, clip: false }, [avatar('Avatar', 0, 0, 56, ...pairs[i]), ellipse('Dot', 40, 40, 16, 16, color, { strokes: [solid(C.white)], strokeWeight: 3 }), text(label, 68, 18, { size: 14, weight: 600, name: 'Label' })])),
      text(L('아바타 묶음', 'Avatar group'), 0, 340, { size: 24, weight: 800 }),
      frame(L('아바타 묶음', 'Avatar group'), 0, 400, 240, 48, { fill: null, clip: false }, [...pairs.map((p, i) => ({ ...avatar(`Avatar ${i + 1}`, i * 34, 0, 48, ...p), strokes: [solid(C.white)], strokeWeight: 3 })), frame('More', 4 * 34, 0, 48, 48, { fill: C.soft, radius: 24 }, [text('+5', 0, 14, { size: 15, weight: 700, color: C.dim, w: 48, align: 'center', name: 'Label' })])]),
      text(L('배지와 칩', 'Badges and chips'), 640, 170, { size: 24, weight: 800 }),
      ...[['3', C.red], ['12', C.blue], ['99+', C.violet], [L('새', 'New'), C.green]].map(([label, color], i) => chip(label, 640 + i * 84, 230, { fill: color, color: C.white, name: `${L('배지', 'Badge')} ${i + 1}` })),
      ...[L('디자인', 'Design'), L('개발', 'Code'), L('기획', 'Product'), L('마케팅', 'Marketing')].map((label, i) => chip(label, 640 + (i % 2) * 130, 290 + Math.floor(i / 2) * 48, { fill: i === 0 ? '#EAF0FF' : C.soft, color: i === 0 ? C.blue : C.ink, name: `${L('칩', 'Chip')} ${label}` })),
    ])];
  }]]),

  poster: (L) => documentWith('Poster', [[L('포스터', 'Poster'), () => {
    const w = 595; const h = 842;
    const poster = frame(L('행사 포스터 (A4)', 'Event poster (A4)'), 0, 0, w, h, { fill: '#14112B' }, [
      ellipse('Glow', -120, -80, 520, 520, gradient(C.violet, '#14112B', 135), { opacity: 0.9 }),
      ellipse('Glow 2', 300, 420, 420, 420, gradient(C.pink, '#14112B', 315), { opacity: 0.7 }),
      text(L('디자인 위크 2027', 'DESIGN WEEK 2027'), 48, 64, { size: 15, weight: 700, color: '#B9A8FF', letterSpacing: { unit: 'percent', value: 12 }, name: 'Overline' }),
      text(L('모양이\n생각을\n바꾼다', 'Shapes\nchange\nminds'), 48, 120, { size: 84, weight: 800, color: C.white, lineHeight: 105, name: 'Title' }),
      text(L('3일 동안 40개의 강연과 워크숍', '40 talks and workshops over three days'), 48, 470, { size: 20, color: '#E6E1FF', w: 420, name: 'Subtitle' }),
      frame(L('일정', 'Dates'), 48, 560, 499, 120, { fill: null }, [[L('날짜', 'Dates'), L('5월 14–16일', '14–16 May')], [L('장소', 'Venue'), L('서울 디자인센터', 'Design Centre, Seoul')], [L('입장', 'Entry'), L('무료 · 사전 등록', 'Free · register first')]].flatMap(([k, v], i) => [text(k, 0, i * 40, { size: 13, color: '#9C93C9', name: 'Key' }), text(v, 110, i * 40 - 2, { size: 17, weight: 600, color: C.white, name: 'Value' })])),
      line('Rule', 48, 720, 499, '#3B3466'),
      text('designweek.example', 48, 752, { size: 15, weight: 600, color: '#B9A8FF', name: 'Link' }),
      frame('QR', 467, 732, 80, 80, { fill: C.white, radius: 8 }, [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => rect(`Cell ${i + 1}`, 10 + (i % 3) * 21, 10 + Math.floor(i / 3) * 21, 18, 18, (i * 5) % 3 ? C.ink : C.white))),
    ]);
    const banner = frame(L('가로 배너', 'Wide banner'), w + 80, 0, 1200, 400, { fill: '#14112B' }, [
      ellipse('Glow', 760, -200, 640, 640, gradient(C.violet, '#14112B', 135), { opacity: 0.9 }),
      text(L('디자인 위크 2027', 'DESIGN WEEK 2027'), 64, 72, { size: 16, weight: 700, color: '#B9A8FF', name: 'Overline' }),
      text(L('모양이 생각을 바꾼다', 'Shapes change minds'), 64, 120, { size: 64, weight: 800, color: C.white, name: 'Title' }),
      text(L('5월 14–16일 · 서울 디자인센터', '14–16 May · Design Centre, Seoul'), 64, 220, { size: 22, color: '#E6E1FF', name: 'Subtitle' }),
      button(L('사전 등록', 'Register'), 64, 290, { fill: C.violet, size: 17, name: 'Register' }),
    ]);
    return [poster, banner];
  }]]),

  desktopApp: (L) => documentWith('Desktop', [[L('데스크톱 앱', 'Desktop app'), (doc, page) => {
    const w = 1280; const h = 800;
    const files = [[L('기획서.pdf', 'Plan.pdf'), '2.4 MB', C.red], [L('로고.svg', 'Logo.svg'), '18 KB', C.orange], [L('화면 시안.mapd', 'Screens.mapd'), '6.1 MB', C.violet], [L('예산.xlsx', 'Budget.xlsx'), '84 KB', C.green], [L('회의록.docx', 'Notes.docx'), '32 KB', C.blue]];
    const win = frame(L('파일 관리자', 'File manager'), 0, 0, w, h, { fill: C.white, radius: 12, shadow: true }, [
      frame(L('제목 표시줄', 'Title bar'), 0, 0, w, 40, { fill: '#F0F1F4' }, [text(L('파일', 'Files'), 16, 11, { size: 14, weight: 700, name: 'Title' }), ...['—', '▢', '✕'].map((g, i) => text(g, w - 120 + i * 40, 10, { size: 14, color: C.dim, w: 40, align: 'center', name: `Window ${i + 1}` }))]),
      frame(L('사이드바', 'Sidebar'), 0, 40, 220, h - 40, { fill: '#F7F7FA' }, [L('최근', 'Recent'), L('문서', 'Documents'), L('그림', 'Pictures'), L('다운로드', 'Downloads'), L('휴지통', 'Trash')].map((label, i) => frame(label, 12, 16 + i * 40, 196, 34, { fill: i === 1 ? '#E4ECFF' : null, radius: 8 }, [glyph('Icon', 10, 7, 20, i === 1 ? C.blue : C.dim), text(label, 40, 8, { size: 14, weight: i === 1 ? 700 : 400, color: i === 1 ? C.blue : C.ink, name: 'Label' })]))),
      frame(L('도구 막대', 'Toolbar'), 220, 40, w - 220, 56, { fill: C.white, stroke: C.line }, [text(L('문서', 'Documents'), 24, 16, { size: 20, weight: 800, name: 'Folder' }), input(L('검색', 'Search'), w - 220 - 420, 8, 240), button(L('새 폴더', 'New folder'), w - 220 - 160, 8, { fill: C.blue, name: 'New folder' })]),
      ...files.map(([name, size, color], i) => frame(name, 236, 112 + i * 56, w - 252, 48, { fill: i === 2 ? '#F1ECFF' : null, radius: 8 }, [rect('Type', 12, 10, 28, 28, color, { radius: 6, opacity: 0.85 }), text(name, 56, 14, { size: 15, weight: 600, name: 'Name' }), text(size, w - 252 - 180, 14, { size: 14, color: C.grey, name: 'Size' })])),
    ]);
    const dialog = frame(L('새 폴더', 'New folder'), w + 120, 200, 420, 220, { fill: C.white, radius: 14, shadow: true }, [
      text(L('새 폴더', 'New folder'), 24, 24, { size: 20, weight: 800, name: 'Title' }),
      input(L('폴더 이름', 'Folder name'), 24, 70, 372),
      closeOverlay(button(L('취소', 'Cancel'), 196, 156, { fill: C.soft, color: C.ink, name: 'Cancel' })),
      closeOverlay(button(L('만들기', 'Create'), 300, 156, { fill: C.blue, name: 'Create' })),
    ]);
    openOverlay(win.children[2].children.find((n) => n.name === 'New folder'), dialog);
    flow(page, win, L('새 폴더 만들기', 'Make a folder'));
    return [win, dialog];
  }]]),
};
