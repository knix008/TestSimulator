// Templates of the New menu and the start page: a document to start from (saved under a new name).
// [id, group, icon]; buildTemplate(id, { language }) makes the document.
import { createDocument } from '../design/model.js';
import { C, back, brandStyles, button, buttonSet, card, documentWith, ellipse, flow, frame, glyph, gradient, input, line, link, rect, statusBar, tabBar, text } from './build.js';

export const TEMPLATES = [
  ['blank', 'basic', 'fileNew'],
  ['mobileApp', 'app', 'devicePhone'],
  ['website', 'web', 'deviceDesktop'],
  ['dashboard', 'web', 'dashboard'],
  ['tabletApp', 'app', 'deviceTablet'],
  ['wireframe', 'basic', 'wireframe'],
  ['designSystem', 'system', 'componentSetLayer'],
  ['prototypeFlow', 'app', 'interaction'],
  ['presentation', 'other', 'presentation'],
  ['socialPost', 'other', 'imageLayer'],
];

const words = (language) => (ko, en) => (language === 'ko' ? ko : en);

export function buildTemplate(id, { language = 'ko' } = {}) {
  const L = words(language);
  const make = BUILDERS[id] ?? BUILDERS.blank;
  const doc = make(L);
  doc.name = L(TEMPLATE_NAMES[id]?.[0] ?? '새 디자인', TEMPLATE_NAMES[id]?.[1] ?? 'New design');
  return doc;
}

export const TEMPLATE_NAMES = {
  blank: ['새 디자인', 'New design'], mobileApp: ['모바일 앱', 'Mobile app'], website: ['웹사이트', 'Website'], dashboard: ['대시보드', 'Dashboard'],
  tabletApp: ['태블릿 앱', 'Tablet app'], wireframe: ['와이어프레임', 'Wireframe'], designSystem: ['디자인 시스템', 'Design system'], prototypeFlow: ['프로토타입 흐름', 'Prototype flow'],
  presentation: ['발표 슬라이드', 'Presentation'], socialPost: ['소셜 게시물', 'Social post'],
};

/** One line under each template's name on the start page. */
export const TEMPLATE_DESCRIPTIONS = {
  blank: ['빈 페이지 하나로 시작합니다', 'Start from one empty page'],
  mobileApp: ['휴대폰 화면 세 개와 탭 막대', 'Three phone screens and a tab bar'],
  website: ['12열 격자의 랜딩 페이지', 'A landing page on a 12-column grid'],
  dashboard: ['사이드바, 카드, 차트, 표', 'Sidebar, cards, charts and a table'],
  tabletApp: ['가로 태블릿의 목록과 상세', 'List and detail on a landscape tablet'],
  wireframe: ['회색 상자로 빠르게 구성합니다', 'Quick layouts in grey boxes'],
  designSystem: ['색, 글자, 효과 스타일과 버튼 변형', 'Colour, text and effect styles, button variants'],
  prototypeFlow: ['화면이 이어진 클릭 프로토타입', 'A click-through prototype of linked screens'],
  presentation: ['16:9 슬라이드 여러 장', 'Several 16:9 slides'],
  socialPost: ['게시물과 스토리 크기의 화면', 'Post and story sized artboards'],
};

const BUILDERS = {
  blank: (L) => { const doc = createDocument(L('새 디자인', 'New design'), { page: L('페이지 1', 'Page 1') }); return doc; },

  mobileApp: (L) => documentWith('Mobile app', [[L('화면', 'Screens'), (doc, page) => {
    const w = 393; const h = 852;
    const home = frame(L('홈', 'Home'), 0, 0, w, h, { fill: C.soft }, [
      statusBar(w),
      text(L('안녕하세요 👋', 'Hello 👋'), 24, 64, { size: 15, color: C.grey, name: 'Greeting' }),
      text(L('오늘의 추천', 'Picks for today'), 24, 88, { size: 28, weight: 700, name: 'Title' }),
      input(L('검색', 'Search'), 24, 140, w - 48),
      card(L('바다 여행', 'Seaside trip'), L('3박 4일 · 부산', '4 days · Busan'), 24, 208, w - 48, 240, C.blue),
      card(L('산책 코스', 'Forest walk'), L('2시간 · 서울', '2 hours · Seoul'), 24, 468, w - 48, 240, C.green),
      tabBar(w, [L('홈', 'Home'), L('찾기', 'Explore'), L('저장', 'Saved'), L('나', 'Me')], 0, h - 84),
    ]);
    const detail = frame(L('상세', 'Detail'), w + 80, 0, w, h, { fill: C.white }, [
      rect('Cover', 0, 0, w, 360, gradient(C.blue, '#9EC1FF')),
      statusBar(w, true),
      frame('Back', 16, 52, 40, 40, { fill: C.white, radius: 20, shadow: true }, [glyph('Icon', 8, 8, 24, C.ink)]),
      text(L('바다 여행', 'Seaside trip'), 24, 384, { size: 28, weight: 700, name: 'Title' }),
      text(L('파도 소리를 들으며 쉬는 3박 4일.\n숙소, 식사, 체험이 포함되어 있습니다.', 'Four days by the sea with the sound of waves.\nStay, meals and activities included.'), 24, 428, { size: 15, color: C.dim, w: w - 48, name: 'Body' }),
      button(L('예약하기', 'Book now'), 24, h - 88, { name: 'Book' }),
    ]);
    const profile = frame(L('프로필', 'Profile'), (w + 80) * 2, 0, w, h, { fill: C.soft }, [
      statusBar(w),
      ellipse('Avatar', w / 2 - 48, 80, 96, 96, gradient(C.violet, C.pink)),
      text(L('김하늘', 'Sky Kim'), 0, 192, { size: 22, weight: 700, w, align: 'center', name: 'Name' }),
      ...[L('계정', 'Account'), L('알림', 'Notifications'), L('결제', 'Payments'), L('도움말', 'Help')].map((label, i) => frame(label, 24, 248 + i * 64, w - 48, 52, { fill: C.white, radius: 12, layout: 'horizontal', pad: { t: 14, r: 16, b: 14, l: 16 }, gap: 12, counter: 'center' }, [glyph('Icon', 0, 0, 24, C.blue), text(label, 0, 0, { size: 16, name: 'Label' })])),
      tabBar(w, [L('홈', 'Home'), L('찾기', 'Explore'), L('저장', 'Saved'), L('나', 'Me')], 3, h - 84),
    ]);
    link(home.children[4], detail);
    back(detail.children[2]);
    link(home.children[6].children[3], profile, 'dissolve');
    link(profile.children.at(-1).children[0], home, 'dissolve');
    flow(page, home, L('앱 둘러보기', 'App tour'));
    return [home, detail, profile];
  }]]),

  website: (L) => documentWith('Website', [[L('데스크톱', 'Desktop'), () => {
    const w = 1440;
    const page = frame(L('랜딩 페이지', 'Landing page'), 0, 0, w, 1800, { fill: C.white, layoutGrids: [{ pattern: 'columns', count: 12, gutter: 24, margin: 120, align: 'stretch', color: '#FF000019', visible: false }] }, [
      frame('Header', 0, 0, w, 80, { fill: C.white, stroke: C.line }, [
        text('Brand', 120, 26, { size: 22, weight: 800, name: 'Logo' }),
        ...[L('제품', 'Product'), L('가격', 'Pricing'), L('블로그', 'Blog'), L('회사', 'Company')].map((label, i) => text(label, 760 + i * 110, 30, { size: 16, color: C.dim, name: label })),
        button(L('시작하기', 'Get started'), 1190, 20, { name: 'CTA' }),
      ]),
      frame('Hero', 0, 80, w, 640, { fill: gradient('#F1EDFF', '#FFFFFF', 180) }, [
        text(L('아이디어를 화면으로,\n몇 분 만에.', 'From idea to screen,\nin minutes.'), 120, 160, { size: 64, weight: 800, w: 640, lineHeight: 110, name: 'Headline' }),
        text(L('팀과 함께 디자인하고 프로토타입을 만들고 개발자에게 넘기세요.', 'Design, prototype and hand off with your team.'), 120, 340, { size: 20, color: C.dim, w: 560, name: 'Subhead' }),
        button(L('무료로 시작', 'Start for free'), 120, 420, { name: 'Primary CTA', size: 17 }),
        button(L('데모 보기', 'Watch demo'), 300, 420, { fill: C.white, color: C.ink, stroke: C.line, name: 'Secondary CTA', size: 17 }),
        rect('Product shot', 800, 120, 520, 420, gradient(C.violet, C.pink), { radius: 24 }),
      ]),
      frame('Features', 0, 720, w, 560, { fill: C.white }, [
        text(L('모든 것이 한 곳에', 'Everything in one place'), 0, 80, { size: 40, weight: 800, w, align: 'center', name: 'Title' }),
        ...[[L('디자인', 'Design'), C.blue], [L('프로토타입', 'Prototype'), C.violet], [L('개발 전달', 'Hand-off'), C.green]].map(([title, color], i) => frame(title, 120 + i * 412, 200, 376, 280, { fill: C.soft, radius: 20 }, [
          rect('Icon', 32, 32, 56, 56, color, { radius: 14 }), text(title, 32, 116, { size: 24, weight: 700, name: 'Title' }),
          text(L('빠르고 정확하게, 팀 전체가 같은 파일에서.', 'Fast and precise, the whole team in one file.'), 32, 160, { size: 16, color: C.dim, w: 312, name: 'Body' }),
        ])),
      ]),
      frame('Footer', 0, 1580, w, 220, { fill: C.ink }, [text('© Brand', 120, 96, { size: 15, color: '#A0A4AB', name: 'Copyright' })]),
    ]);
    return [page];
  }]]),

  dashboard: (L) => documentWith('Dashboard', [[L('대시보드', 'Dashboard'), () => {
    const w = 1440; const h = 1024;
    const stat = (label, value, x, color) => frame(label, x, 120, 260, 120, { fill: C.white, radius: 16, shadow: true }, [text(label, 20, 20, { size: 14, color: C.grey }), text(value, 20, 48, { size: 32, weight: 800 }), rect('Trend', 180, 60, 56, 24, color, { radius: 12, opacity: 0.2 })]);
    const bars = [120, 180, 140, 220, 260, 200, 300, 240, 280, 320, 260, 340].map((v, i) => rect(`Bar ${i + 1}`, 40 + i * 64, 360 - v, 36, v, i === 11 ? C.violet : '#D6CCFF', { radius: 6 }));
    return [frame(L('관리자', 'Admin'), 0, 0, w, h, { fill: C.soft }, [
      frame('Sidebar', 0, 0, 240, h, { fill: C.ink }, [text('Brand', 32, 32, { size: 22, weight: 800, color: C.white }), ...[L('개요', 'Overview'), L('주문', 'Orders'), L('고객', 'Customers'), L('보고서', 'Reports'), L('설정', 'Settings')].map((label, i) => frame(label, 16, 100 + i * 52, 208, 44, { fill: i === 0 ? '#2C2C2C' : null, radius: 10, layout: 'horizontal', gap: 12, pad: { t: 10, r: 12, b: 10, l: 12 }, counter: 'center' }, [glyph('Icon', 0, 0, 22, i === 0 ? C.white : '#9AA0A6'), text(label, 0, 0, { size: 15, color: i === 0 ? C.white : '#9AA0A6' })]))]),
      text(L('개요', 'Overview'), 280, 48, { size: 28, weight: 800, name: 'Title' }),
      stat(L('매출', 'Revenue'), '₩12.4M', 280, C.green), stat(L('주문', 'Orders'), '1,284', 560, C.blue), stat(L('방문자', 'Visitors'), '48.2K', 840, C.violet), stat(L('전환율', 'Conversion'), '3.6%', 1120, C.orange),
      frame(L('월별 매출', 'Monthly revenue'), 280, 280, 820, 420, { fill: C.white, radius: 16, shadow: true }, [text(L('월별 매출', 'Monthly revenue'), 24, 20, { size: 18, weight: 700 }), frame('Chart', 0, 40, 820, 380, { fill: null }, bars)]),
      frame(L('최근 주문', 'Recent orders'), 1120, 280, 280, 420, { fill: C.white, radius: 16, shadow: true }, [text(L('최근 주문', 'Recent orders'), 20, 20, { size: 18, weight: 700 }), ...[1, 2, 3, 4, 5].map((n) => frame(`Order ${n}`, 20, 60 + (n - 1) * 68, 240, 56, { fill: null }, [ellipse('Avatar', 0, 8, 40, 40, gradient(C.blue, C.teal)), text(`#10${n}2`, 52, 8, { size: 15, weight: 600 }), text(L('결제 완료', 'Paid'), 52, 30, { size: 13, color: C.grey })]))]),
    ])];
  }]]),

  tabletApp: (L) => documentWith('Tablet app', [[L('화면', 'Screens'), () => {
    const w = 834; const h = 1194;
    return [frame(L('읽기', 'Reader'), 0, 0, w, h, { fill: C.white }, [
      statusBar(w), text(L('서재', 'Library'), 40, 70, { size: 34, weight: 800 }),
      ...[0, 1, 2, 3, 4, 5].map((i) => frame(`Book ${i + 1}`, 40 + (i % 3) * 256, 150 + Math.floor(i / 3) * 400, 228, 360, { fill: null }, [rect('Cover', 0, 0, 228, 300, gradient([C.blue, C.pink, C.green, C.orange, C.violet, C.teal][i], '#FFFFFF', 160), { radius: 12 }), text(L(`책 ${i + 1}`, `Book ${i + 1}`), 0, 316, { size: 17, weight: 700 })])),
    ])];
  }]]),

  wireframe: (L) => documentWith('Wireframe', [[L('와이어프레임', 'Wireframes'), () => {
    const box = (name, x, y, w, h) => rect(name, x, y, w, h, '#E6E6E6', { stroke: '#BDBDBD', radius: 4 });
    const screen = (name, x) => frame(name, x, 0, 375, 812, { fill: C.white, stroke: '#BDBDBD' }, [box('Header', 16, 48, 343, 44), box('Hero', 16, 108, 343, 200), box('Row 1', 16, 324, 343, 72), box('Row 2', 16, 412, 343, 72), box('Row 3', 16, 500, 343, 72), box('Button', 16, 732, 343, 48), text(name, 16, 16, { size: 13, color: C.grey })]);
    return [screen(L('시작', 'Start'), 0), screen(L('목록', 'List'), 455), screen(L('상세', 'Detail'), 910)];
  }]]),

  designSystem: (L) => {
    const doc = documentWith('Design system', [
      [L('컴포넌트', 'Components'), () => [
        text(L('버튼', 'Buttons'), 0, -60, { size: 28, weight: 800 }),
        buttonSet(0, 0),
        text(L('카드', 'Cards'), 0, 360, { size: 28, weight: 800 }),
        frame(L('카드', 'Card'), 0, 420, 320, 260, { type: 'COMPONENT', fill: C.white, radius: 16, shadow: true, description: L('사진, 제목, 설명이 있는 카드', 'A card with a picture, a title and a caption') }, card(L('제목', 'Title'), L('설명 글', 'Caption text'), 0, 0, 320, 260).children),
        frame(L('입력', 'Input'), 380, 420, 320, 44, { type: 'COMPONENT', fill: C.white, radius: 8, stroke: C.line, layout: 'horizontal', pad: { t: 12, r: 14, b: 12, l: 14 }, counter: 'center' }, [text(L('입력하세요', 'Type here'), 0, 0, { size: 15, color: C.grey, name: 'Placeholder' })]),
      ]],
      [L('색과 글자', 'Colours & type'), () => [
        ...[['Primary', C.blue], ['Accent', C.pink], ['Success', C.green], ['Warning', C.yellow], ['Danger', C.red], ['Ink', C.ink]].map(([name, color], i) => frame(name, i * 140, 0, 120, 150, { fill: C.white, radius: 12, stroke: C.line }, [rect('Swatch', 0, 0, 120, 96, color, { radius: 12 }), text(name, 12, 106, { size: 14, weight: 600 }), text(color, 12, 126, { size: 12, color: C.grey })])),
        text('Heading 1 — 40/48 Bold', 0, 220, { size: 40, weight: 700 }), text('Heading 2 — 24/32 Bold', 0, 290, { size: 24, weight: 700 }), text('Body — 16/24 Regular', 0, 340, { size: 16 }),
      ]],
    ]);
    brandStyles(doc);
    return doc;
  },

  prototypeFlow: (L) => documentWith('Prototype flow', [[L('흐름', 'Flow'), (doc, page) => {
    const w = 393; const h = 852;
    const signIn = frame(L('로그인', 'Sign in'), 0, 0, w, h, { fill: C.white }, [
      statusBar(w), text(L('다시 오셨네요', 'Welcome back'), 24, 120, { size: 30, weight: 800 }),
      input(L('이메일', 'Email'), 24, 200, w - 48), input(L('비밀번호', 'Password'), 24, 260, w - 48),
      button(L('로그인', 'Sign in'), 24, 340, { name: 'Sign in' }),
    ]);
    const welcome = frame(L('환영', 'Welcome'), w + 120, 0, w, h, { fill: gradient(C.violet, C.pink, 160) }, [
      statusBar(w, true), text('🎉', 0, 280, { size: 72, w, align: 'center' }), text(L('환영합니다!', 'You are in!'), 0, 400, { size: 32, weight: 800, color: C.white, w, align: 'center' }),
      button(L('처음으로', 'Start over'), 120, 700, { fill: C.white, color: C.violet, name: 'Back' }),
    ]);
    link(signIn.children[4], welcome, 'push', 'left');
    back(welcome.children[3]);
    flow(page, signIn, L('로그인 흐름', 'Sign-in flow'));
    return [signIn, welcome];
  }]]),

  presentation: (L) => documentWith('Presentation', [[L('슬라이드', 'Slides'), (doc, page) => {
    const slide = (title, sub, i, color) => frame(`${L('슬라이드', 'Slide')} ${i + 1}`, i * 2020, 0, 1920, 1080, { fill: i === 0 ? gradient(color, C.ink, 135) : C.white }, [
      text(title, 160, i === 0 ? 400 : 140, { size: i === 0 ? 96 : 64, weight: 800, color: i === 0 ? C.white : C.ink, w: 1600, name: 'Title' }),
      text(sub, 160, i === 0 ? 560 : 260, { size: 36, color: i === 0 ? '#E0E0E0' : C.dim, w: 1600, name: 'Subtitle' }),
      ...(i ? [rect('Visual', 160, 380, 1600, 560, gradient(color, '#FFFFFF', 160), { radius: 24 })] : []),
    ]);
    const slides = [slide(L('새 프로젝트', 'New project'), L('2026년 계획', 'Plans for 2026'), 0, C.violet), slide(L('문제', 'The problem'), L('지금 무엇이 어려운가', 'What is hard today'), 1, C.blue), slide(L('해결', 'Our answer'), L('어떻게 바꿀 것인가', 'How we change it'), 2, C.green)];
    link(slides[0], slides[1], 'push'); link(slides[1], slides[2], 'push'); link(slides[2], slides[0], 'dissolve');
    flow(page, slides[0], L('발표', 'Presentation'));
    return slides;
  }]]),

  socialPost: (L) => documentWith('Social post', [[L('게시물', 'Posts'), () => [
    frame('Instagram post', 0, 0, 1080, 1350, { fill: gradient(C.orange, C.pink, 160) }, [
      text(L('여름 세일', 'Summer sale'), 80, 120, { size: 120, weight: 900, color: C.white, w: 920 }),
      text(L('모든 상품 30% 할인', '30% off everything'), 80, 420, { size: 56, weight: 600, color: C.white, w: 920 }),
      ellipse('Sun', 640, 760, 360, 360, C.yellow),
      button(L('지금 구매', 'Shop now'), 80, 1180, { fill: C.white, color: C.pink, size: 34, pad: { t: 24, r: 48, b: 24, l: 48 }, radius: 48 }),
    ]),
    frame('Story', 1180, 0, 1080, 1920, { fill: gradient(C.blue, C.violet, 180) }, [text(L('곧 공개', 'Coming soon'), 0, 860, { size: 110, weight: 900, color: C.white, w: 1080, align: 'center' }), line('Rule', 340, 1040, 400, C.white, { weight: 6 })]),
  ]]]),
};
