// Templates: ready-made pages and databases (the template gallery, the start page, new workspaces).
// A template builds a spec; installTemplate() turns the spec into pages of a workspace.
//
//   spec = { title, icon, cover, blocks: [blockSpec], db?: dbSpec, children?: [spec] }
//   blockSpec = createBlock(...) | { inlineDb: dbSpec } | { subpage: spec }
//   dbSpec = { title, icon, props: [{ key, type, name, options?, … }], views: [{ type, name, group?, … }], rows: [{ title, icon, values: { key: value }, blocks }] }
//   values use option names, member keys ('me'), ISO dates ("+3" = today + 3 days), row titles for relations.
import { createBlock } from './blocks.js';
import { createDatabase, createProperty, createView, option, VIEW_TYPES } from './database.js';
import { addDays, isoDate } from './dates.js';
import { escapeHtml, markdownInline } from './richtext.js';

const md = (text) => markdownInline(text);
export const B = {
  text: (t = '', props) => createBlock('text', md(t), props),
  h1: (t) => createBlock('h1', md(t)),
  h2: (t) => createBlock('h2', md(t)),
  h3: (t) => createBlock('h3', md(t)),
  todo: (t, checked = false) => createBlock('todo', md(t), { checked }),
  bullet: (t, children = []) => Object.assign(createBlock('bulleted', md(t)), { children }),
  number: (t, children = []) => Object.assign(createBlock('numbered', md(t)), { children }),
  toggle: (t, children = [], open = false) => Object.assign(createBlock('toggle', md(t), { open }), { children }),
  quote: (t) => createBlock('quote', md(t)),
  callout: (t, icon = '💡', color = 'gray_bg', children = []) => Object.assign(createBlock('callout', md(t), { icon, color }), { children }),
  divider: () => createBlock('divider'),
  code: (code, language = 'plain') => createBlock('code', code, { language }),
  equation: (tex) => createBlock('equation', '', { tex }),
  table: (rows, headerRow = true) => createBlock('table', '', { rows: rows.map((r) => r.map((c) => md(String(c)))), headerRow, headerCol: false }),
  toc: () => createBlock('toc'),
  bookmark: (url, title = '', description = '') => createBlock('bookmark', '', { url, title, description }),
  columns: (...cols) => ({ ...createBlock('columns2'), children: cols.map((blocks) => ({ ...createBlock('text'), type: 'column', children: blocks })) }),
  button: (label, children) => Object.assign(createBlock('button', '', { label }), { children }),
};

const day = (offset) => isoDate(addDays(new Date(), offset));

// ───────────────────────── the gallery

const T = (language) => (ko, en) => (language === 'ko' ? ko : en);

export const TEMPLATES = [
  {
    id: 'getting-started', icon: '👋', category: 'basic', ko: '시작하기', en: 'Getting started',
    descKo: 'MyConcept의 블록, 단축키, 데이터베이스를 한 페이지에서 익힙니다.', descEn: 'Learn blocks, shortcuts and databases on one page.',
    build: (language) => {
      const t = T(language);
      return {
        title: t('시작하기', 'Getting started'), icon: '👋', cover: { type: 'gradient', value: 'linear-gradient(135deg,#a8c0ff 0%,#3f2b96 100%)' },
        blocks: [
          B.text(t('👋 MyConcept에 오신 것을 환영합니다!', '👋 Welcome to MyConcept!')),
          B.text(t('여기는 **페이지**입니다. 페이지는 **블록**으로 이루어집니다. 아래의 기본 사용법을 따라 해 보세요.', 'This is a **page**. Pages are made of **blocks**. Try the basics below.')),
          B.toc(),
          B.h2(t('기본 사용법', 'The basics')),
          B.todo(t('아무 곳이나 클릭하고 글을 입력하세요', 'Click anywhere and just start typing')),
          B.todo(t('`/` 를 입력해서 넣을 수 있는 모든 블록을 보세요 (제목, 할 일, 표, 데이터베이스 …)', 'Type `/` to see every block you can add (headings, to-dos, tables, databases …)')),
          B.todo(t('글을 선택하면 굵게·기울임·링크·색 도구 막대가 나타납니다', 'Select text to bold, italicize, link or color it')),
          B.todo(t('블록 왼쪽의 `⋮⋮` 손잡이를 끌어 순서를 바꾸거나 눌러서 메뉴를 여세요', 'Drag the `⋮⋮` handle left of a block to move it, or click it for its menu')),
          B.todo(t('`Tab` 으로 들여쓰고 `Shift+Tab` 으로 내어 씁니다', 'Press `Tab` to indent, `Shift+Tab` to outdent')),
          B.todo(t('`Ctrl+P` 로 모든 페이지를 빠르게 찾습니다', 'Press `Ctrl+P` to find any page quickly')),
          B.toggle(t('▶ 마크다운 단축키도 됩니다 (펼쳐 보기)', '▶ Markdown shortcuts work too (open me)'), [
            B.bullet(t('`#` `##` `###` + 스페이스 → 제목', '`#` `##` `###` + space → headings')),
            B.bullet(t('`-` 또는 `*` + 스페이스 → 글머리 기호', '`-` or `*` + space → bulleted list')),
            B.bullet(t('`1.` + 스페이스 → 번호 목록', '`1.` + space → numbered list')),
            B.bullet(t('`[]` + 스페이스 → 할 일', '`[]` + space → to-do')),
            B.bullet(t('`>` + 스페이스 → 토글, `"` + 스페이스 → 인용', '`>` + space → toggle, `"` + space → quote')),
            B.bullet(t('` ``` ` → 코드, `---` → 구분선, `$$` → 수식', '` ``` ` → code, `---` → divider, `$$` → equation')),
            B.bullet(t('`**굵게**` `*기울임*` `~~취소선~~` `` `코드` `` 는 입력하는 대로 서식이 됩니다', '`**bold**` `*italic*` `~~strike~~` `` `code` `` format as you type')),
          ]),
          B.h2(t('블록 예시', 'Block examples')),
          B.callout(t('콜아웃은 중요한 내용을 돋보이게 합니다. 아이콘을 눌러 바꿀 수 있습니다.', 'Callouts make important notes stand out. Click the icon to change it.'), '💡', 'yellow_bg'),
          B.quote(t('“단순함은 궁극의 정교함이다.” — 레오나르도 다 빈치', '“Simplicity is the ultimate sophistication.” — Leonardo da Vinci')),
          B.columns(
            [B.h3(t('왼쪽 열', 'Left column')), B.text(t('블록을 끌어 옆에 놓으면 열이 생깁니다.', 'Drop a block beside another to make columns.'))],
            [B.h3(t('오른쪽 열', 'Right column')), B.text(t('열의 너비는 경계를 끌어 조절합니다.', 'Drag the gap between columns to resize them.'))],
          ),
          B.code(t('// 코드 블록: 언어를 고르면 구문이 강조됩니다\nfunction hello(name) {\n  return `안녕하세요, ${name}!`;\n}', '// Code block: pick a language for highlighting\nfunction hello(name) {\n  return `Hello, ${name}!`;\n}'), 'javascript'),
          B.equation('e^{i\\pi} + 1 = 0 \\qquad \\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}'),
          B.table([[t('기능', 'Feature'), t('단축키', 'Shortcut')], [t('굵게', 'Bold'), 'Ctrl+B'], [t('기울임', 'Italic'), 'Ctrl+I'], [t('링크', 'Link'), 'Ctrl+K'], [t('인라인 코드', 'Inline code'), 'Ctrl+E']]),
          B.h2(t('데이터베이스', 'Databases')),
          B.text(t('데이터베이스는 각 행이 페이지인 표입니다. 같은 데이터를 표·보드·캘린더·갤러리·타임라인·차트로 볼 수 있습니다.', 'A database is a table whose rows are pages. Show the same data as a table, board, calendar, gallery, timeline or chart.')),
          { inlineDb: tasksDb(language, { title: t('할 일', 'Tasks'), views: ['table', 'board', 'calendar'] }) },
          B.divider(),
          B.text(t('💬 질문이 있으면 메뉴의 **도움말 › 사용 설명서**를 보세요.', '💬 Questions? See **Help › User guide** in the menu.')),
        ],
      };
    },
  },
  {
    id: 'todo', icon: '✅', category: 'basic', ko: '할 일 목록', en: 'To-do list', descKo: '상태별 보드와 마감일로 할 일을 관리합니다.', descEn: 'Manage tasks on a board by status, with due dates.',
    build: (language) => ({ title: T(language)('할 일 목록', 'To-do list'), icon: '✅', db: tasksDb(language, { views: ['board', 'table', 'calendar', 'chart'] }) }),
  },
  {
    id: 'projects', icon: '🚀', category: 'work', ko: '프로젝트와 작업', en: 'Projects & tasks', descKo: '관계형·롤업으로 프로젝트 진행률을 자동으로 계산합니다.', descEn: 'Relations and rollups compute project progress for you.',
    build: (language) => projectsTemplate(language),
  },
  {
    id: 'meeting-notes', icon: '🗓️', category: 'work', ko: '회의록', en: 'Meeting notes', descKo: '회의 종류, 날짜, 참석자와 템플릿이 있는 회의록 데이터베이스.', descEn: 'Meeting notes database with type, date, attendees and a template.',
    build: (language) => {
      const t = T(language);
      const agenda = () => [B.h2(t('안건', 'Agenda')), B.bullet(''), B.h2(t('논의 내용', 'Notes')), B.text(''), B.h2(t('결정 사항', 'Decisions')), B.bullet(''), B.h2(t('후속 조치', 'Action items')), B.todo('')];
      return {
        title: t('회의록', 'Meeting notes'), icon: '🗓️',
        db: {
          props: [
            { key: 'type', type: 'select', name: t('종류', 'Type'), options: [[t('주간 회의', 'Weekly sync'), 'blue'], [t('기획', 'Planning'), 'purple'], [t('회고', 'Retro'), 'orange'], ['1:1', 'green']] },
            { key: 'date', type: 'date', name: t('날짜', 'Date') },
            { key: 'who', type: 'person', name: t('참석자', 'Attendees') },
            { key: 'created', type: 'created_time', name: t('생성 일시', 'Created') },
          ],
          views: [{ type: 'table', name: t('모든 회의', 'All meetings'), sorts: [{ prop: 'date', dir: 'desc' }] }, { type: 'calendar', name: t('캘린더', 'Calendar'), dateProp: 'date' }, { type: 'board', name: t('종류별', 'By type'), group: 'type' }],
          templates: [{ title: t('새 회의', 'New meeting'), icon: '📝', values: { date: day(0), who: ['me'] }, blocks: agenda() }],
          rows: [
            { title: t('주간 팀 회의', 'Weekly team sync'), icon: '👥', values: { type: t('주간 회의', 'Weekly sync'), date: day(-7), who: ['me'] }, blocks: [B.h2(t('안건', 'Agenda')), B.bullet(t('지난주 진행 상황', 'Last week’s progress')), B.bullet(t('이번 주 우선순위', 'This week’s priorities')), B.h2(t('후속 조치', 'Action items')), B.todo(t('릴리스 노트 정리', 'Write the release notes'), true), B.todo(t('디자인 검토 일정 잡기', 'Schedule the design review'))] },
            { title: t('4분기 기획', 'Q4 planning'), icon: '🎯', values: { type: t('기획', 'Planning'), date: day(-3), who: ['me'] }, blocks: agenda() },
            { title: t('스프린트 회고', 'Sprint retro'), icon: '🔁', values: { type: t('회고', 'Retro'), date: day(0), who: ['me'] }, blocks: [B.columns([B.h3(t('👍 잘된 점', '👍 Went well')), B.bullet('')], [B.h3(t('👎 아쉬운 점', '👎 To improve')), B.bullet('')], [B.h3(t('💡 시도할 것', '💡 Try next')), B.bullet('')])] },
          ],
        },
      };
    },
  },
  {
    id: 'roadmap', icon: '🗺️', category: 'work', ko: '제품 로드맵', en: 'Product roadmap', descKo: '타임라인으로 기능 일정을 계획하고 분기별로 묶습니다.', descEn: 'Plan features on a timeline and group them by quarter.',
    build: (language) => {
      const t = T(language);
      return {
        title: t('제품 로드맵', 'Product roadmap'), icon: '🗺️', cover: { type: 'gradient', value: 'linear-gradient(135deg,#43cea2 0%,#185a9d 100%)' },
        db: {
          props: [
            { key: 'status', type: 'status', name: t('상태', 'Status') },
            { key: 'dates', type: 'date', name: t('기간', 'Dates') },
            { key: 'team', type: 'select', name: t('팀', 'Team'), options: [[t('프런트엔드', 'Frontend'), 'blue'], [t('백엔드', 'Backend'), 'green'], [t('디자인', 'Design'), 'pink'], [t('모바일', 'Mobile'), 'orange']] },
            { key: 'priority', type: 'select', name: t('우선순위', 'Priority'), options: [['P0', 'red'], ['P1', 'orange'], ['P2', 'yellow']] },
            { key: 'owner', type: 'person', name: t('담당자', 'Owner') },
          ],
          views: [{ type: 'timeline', name: t('타임라인', 'Timeline'), dateProp: 'dates' }, { type: 'board', name: t('상태별', 'By status'), group: 'status' }, { type: 'table', name: t('전체', 'All'), group: 'team' }],
          rows: [
            { title: t('새 온보딩 화면', 'New onboarding flow'), icon: '✨', values: { status: 1, dates: { start: day(-10), end: day(5) }, team: t('디자인', 'Design'), priority: 'P0', owner: ['me'] } },
            { title: t('검색 성능 개선', 'Faster search'), icon: '⚡', values: { status: 1, dates: { start: day(-3), end: day(14) }, team: t('백엔드', 'Backend'), priority: 'P1', owner: ['me'] } },
            { title: t('다크 모드', 'Dark mode'), icon: '🌙', values: { status: 2, dates: { start: day(-25), end: day(-8) }, team: t('프런트엔드', 'Frontend'), priority: 'P1' } },
            { title: t('모바일 위젯', 'Mobile widgets'), icon: '📱', values: { status: 0, dates: { start: day(12), end: day(35) }, team: t('모바일', 'Mobile'), priority: 'P2' } },
            { title: t('결제 API v2', 'Payments API v2'), icon: '💳', values: { status: 0, dates: { start: day(20), end: day(45) }, team: t('백엔드', 'Backend'), priority: 'P0' } },
          ],
        },
      };
    },
  },
  {
    id: 'reading-list', icon: '📚', category: 'personal', ko: '독서 목록', en: 'Reading list', descKo: '책과 글을 갤러리로 모으고 평점과 상태를 기록합니다.', descEn: 'Collect books and articles in a gallery with ratings and status.',
    build: (language) => {
      const t = T(language);
      const cover = (a, b) => ({ type: 'gradient', value: `linear-gradient(135deg,${a} 0%,${b} 100%)` });
      return {
        title: t('독서 목록', 'Reading list'), icon: '📚',
        db: {
          props: [
            { key: 'author', type: 'text', name: t('저자', 'Author') },
            { key: 'status', type: 'select', name: t('상태', 'Status'), options: [[t('읽을 책', 'To read'), 'gray'], [t('읽는 중', 'Reading'), 'blue'], [t('다 읽음', 'Finished'), 'green']] },
            { key: 'kind', type: 'multi_select', name: t('분류', 'Genre'), options: [[t('소설', 'Fiction'), 'purple'], [t('과학', 'Science'), 'blue'], [t('자기계발', 'Self-help'), 'orange'], [t('역사', 'History'), 'brown'], [t('기술', 'Tech'), 'green']] },
            { key: 'score', type: 'select', name: t('평점', 'Rating'), options: [['⭐⭐⭐⭐⭐', 'yellow'], ['⭐⭐⭐⭐', 'yellow'], ['⭐⭐⭐', 'yellow']] },
            { key: 'done', type: 'date', name: t('완독일', 'Finished on') },
          ],
          views: [{ type: 'gallery', name: t('책장', 'Bookshelf'), card: { preview: 'cover', size: 'medium' }, show: ['author', 'status', 'score'] }, { type: 'board', name: t('상태별', 'By status'), group: 'status' }, { type: 'table', name: t('표', 'Table') }],
          rows: [
            { title: t('사피엔스', 'Sapiens'), icon: '🦴', cover: cover('#f6d365', '#fda085'), values: { author: t('유발 하라리', 'Yuval Noah Harari'), status: t('다 읽음', 'Finished'), kind: [t('역사', 'History'), t('과학', 'Science')], score: '⭐⭐⭐⭐⭐', done: day(-40) } },
            { title: t('클린 코드', 'Clean Code'), icon: '🧹', cover: cover('#84fab0', '#8fd3f4'), values: { author: 'Robert C. Martin', status: t('읽는 중', 'Reading'), kind: [t('기술', 'Tech')], score: '⭐⭐⭐⭐' } },
            { title: t('아주 작은 습관의 힘', 'Atomic Habits'), icon: '🌱', cover: cover('#a1c4fd', '#c2e9fb'), values: { author: 'James Clear', status: t('다 읽음', 'Finished'), kind: [t('자기계발', 'Self-help')], score: '⭐⭐⭐⭐⭐', done: day(-12) } },
            { title: t('삼체', 'The Three-Body Problem'), icon: '🪐', cover: cover('#30cfd0', '#330867'), values: { author: t('류츠신', 'Liu Cixin'), status: t('읽을 책', 'To read'), kind: [t('소설', 'Fiction'), t('과학', 'Science')] } },
          ],
        },
      };
    },
  },
  {
    id: 'journal', icon: '📔', category: 'personal', ko: '일기', en: 'Journal', descKo: '날짜와 기분으로 하루를 기록합니다. 캘린더로 한 달을 봅니다.', descEn: 'Record each day with a date and mood; see the month in a calendar.',
    build: (language) => {
      const t = T(language);
      return {
        title: t('일기', 'Journal'), icon: '📔',
        db: {
          props: [{ key: 'date', type: 'date', name: t('날짜', 'Date') }, { key: 'mood', type: 'select', name: t('기분', 'Mood'), options: [['😄', 'green'], ['🙂', 'blue'], ['😐', 'gray'], ['😢', 'purple']] }, { key: 'tags', type: 'multi_select', name: t('태그', 'Tags'), options: [[t('일', 'Work'), 'blue'], [t('가족', 'Family'), 'pink'], [t('운동', 'Exercise'), 'green'], [t('여행', 'Travel'), 'orange']] }],
          views: [{ type: 'calendar', name: t('캘린더', 'Calendar'), dateProp: 'date' }, { type: 'list', name: t('리스트', 'List'), sorts: [{ prop: 'date', dir: 'desc' }], show: ['date', 'mood'] }],
          templates: [{ title: '', icon: '✍️', values: { date: day(0) }, blocks: [B.h3(t('오늘 감사한 일', 'Grateful for')), B.bullet(''), B.h3(t('오늘 있었던 일', 'What happened')), B.text(''), B.h3(t('내일 할 일', 'Tomorrow')), B.todo('')] }],
          rows: [
            { title: t('새로운 시작', 'A fresh start'), icon: '🌅', values: { date: day(-2), mood: '😄', tags: [t('일', 'Work')] }, blocks: [B.text(t('새 프로젝트를 시작했다. 계획을 세우고 첫 할 일을 끝냈다.', 'Started a new project. Made a plan and finished the first task.'))] },
            { title: t('주말 산책', 'Weekend walk'), icon: '🌳', values: { date: day(-1), mood: '🙂', tags: [t('가족', 'Family'), t('운동', 'Exercise')] }, blocks: [B.text(t('가족과 공원을 한 시간 걸었다.', 'Walked in the park with family for an hour.'))] },
          ],
        },
      };
    },
  },
  {
    id: 'wiki', icon: '📖', category: 'basic', ko: '팀 위키', en: 'Team wiki', descKo: '팀 소개, 업무 방식, 온보딩 문서를 하위 페이지로 정리합니다.', descEn: 'Team intro, ways of working and onboarding docs as sub-pages.',
    build: (language) => {
      const t = T(language);
      return {
        title: t('팀 위키', 'Team wiki'), icon: '📖', cover: { type: 'gradient', value: 'linear-gradient(135deg,#667eea 0%,#764ba2 100%)' },
        blocks: [
          B.callout(t('팀이 알아야 할 모든 것이 여기에 있습니다. 새로 온 동료는 **온보딩**부터 읽어 주세요.', 'Everything the team needs to know lives here. New teammates: start with **Onboarding**.'), '📌', 'blue_bg'),
          B.columns(
            [B.h3(t('🧭 시작하기', '🧭 Start here')), { subpage: { title: t('온보딩', 'Onboarding'), icon: '🎒', blocks: [B.h2(t('첫 주', 'Week one')), B.todo(t('계정 만들기', 'Set up your accounts')), B.todo(t('팀원과 1:1', '1:1s with teammates')), B.todo(t('첫 작업 고르기', 'Pick a first task'))] } }, { subpage: { title: t('업무 방식', 'How we work'), icon: '🤝', blocks: [B.bullet(t('문서로 먼저 쓰고 회의는 짧게', 'Write first, keep meetings short')), B.bullet(t('결정은 위키에 기록', 'Record decisions in the wiki'))] } }],
            [B.h3(t('📚 참고', '📚 Reference')), { subpage: { title: t('도구와 계정', 'Tools & accounts'), icon: '🛠️', blocks: [B.table([[t('도구', 'Tool'), t('용도', 'Use')], ['MyConcept', t('문서·위키', 'Docs & wiki')], ['Git', t('코드', 'Code')]])] } }, { subpage: { title: t('자주 묻는 질문', 'FAQ'), icon: '❓', blocks: [B.toggle(t('휴가는 어떻게 신청하나요?', 'How do I request time off?'), [B.text(t('팀 캘린더에 적고 리더에게 알려 주세요.', 'Add it to the team calendar and tell your lead.'))])] } }],
          ),
          B.h2(t('최근 결정', 'Recent decisions')),
          B.bullet(t('매주 화요일 오전 10시에 주간 회의', 'Weekly sync on Tuesdays at 10:00')),
          B.bullet(t('모든 기획 문서는 이 위키에', 'All planning docs live in this wiki')),
        ],
      };
    },
  },
  {
    id: 'weekly', icon: '📅', category: 'basic', ko: '주간 계획', en: 'Weekly planner', descKo: '요일별 열에 할 일을 적는 한 주 계획표.', descEn: 'A week at a glance with a column of to-dos per day.',
    build: (language) => {
      const t = T(language);
      const days = language === 'ko' ? ['월', '화', '수', '목', '금'] : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
      const col = (name) => [B.h3(name), B.todo(''), B.todo('')];
      const week = { ...createBlock('columns2'), children: days.map((d) => ({ ...createBlock('text'), type: 'column', children: col(d) })) };
      return {
        title: t('주간 계획', 'Weekly planner'), icon: '📅',
        blocks: [B.callout(t('이번 주 목표를 세 가지만 적어 보세요.', 'Write down just three goals for this week.'), '🎯', 'green_bg'), B.number(''), B.number(''), B.number(''), B.divider(), week, B.divider(), B.h3(t('메모', 'Notes')), B.text('')],
      };
    },
  },
  {
    id: 'habits', icon: '🔥', category: 'personal', ko: '습관 기록', en: 'Habit tracker', descKo: '매일 체크하면 수식이 달성률을 계산합니다.', descEn: 'Check off habits daily; a formula computes your score.',
    build: (language) => {
      const t = T(language);
      const habits = [['run', t('운동', 'Exercise')], ['read', t('독서', 'Read')], ['water', t('물 2L', 'Water 2L')], ['sleep', t('7시간 수면', 'Sleep 7h')]];
      return {
        title: t('습관 기록', 'Habit tracker'), icon: '🔥',
        db: {
          props: [
            { key: 'date', type: 'date', name: t('날짜', 'Date') },
            ...habits.map(([key, name]) => ({ key, type: 'checkbox', name })),
            { key: 'score', type: 'formula', name: t('달성률', 'Score'), expression: `round((${habits.map(([, name]) => `toNumber(prop("${name}"))`).join(' + ')}) / ${habits.length} * 100) + "%"` },
          ],
          views: [{ type: 'table', name: t('기록', 'Log'), sorts: [{ prop: 'date', dir: 'desc' }], calc: { run: 'percent_checked', read: 'percent_checked', water: 'percent_checked', sleep: 'percent_checked' } }, { type: 'chart', name: t('차트', 'Chart'), chart: { kind: 'bar', x: 'date', y: 'count' } }],
          rows: [-3, -2, -1, 0].map((offset, i) => ({ title: t(`${offset === 0 ? '오늘' : `${-offset}일 전`}`, offset === 0 ? 'Today' : `${-offset} day${offset === -1 ? '' : 's'} ago`), values: { date: day(offset), run: i % 2 === 0, read: true, water: i !== 1, sleep: i > 1 } })),
        },
      };
    },
  },
  {
    id: 'budget', icon: '💰', category: 'personal', ko: '가계부', en: 'Budget', descKo: '수입·지출을 분류하고 합계와 차트로 봅니다.', descEn: 'Track income and spending by category, with totals and a chart.',
    build: (language) => {
      const t = T(language);
      const won = language === 'ko';
      return {
        title: t('가계부', 'Budget'), icon: '💰',
        db: {
          props: [
            { key: 'amount', type: 'number', name: t('금액', 'Amount'), format: won ? 'won' : 'dollar' },
            { key: 'kind', type: 'select', name: t('구분', 'Type'), options: [[t('수입', 'Income'), 'green'], [t('지출', 'Expense'), 'red']] },
            { key: 'cat', type: 'select', name: t('분류', 'Category'), options: [[t('식비', 'Food'), 'orange'], [t('교통', 'Transport'), 'blue'], [t('주거', 'Housing'), 'brown'], [t('여가', 'Leisure'), 'purple'], [t('급여', 'Salary'), 'green']] },
            { key: 'date', type: 'date', name: t('날짜', 'Date') },
            { key: 'signed', type: 'formula', name: t('수지', 'Net'), expression: `if(prop("${t('구분', 'Type')}") == "${t('수입', 'Income')}", prop("${t('금액', 'Amount')}"), -prop("${t('금액', 'Amount')}"))` },
          ],
          views: [{ type: 'table', name: t('거래 내역', 'Transactions'), sorts: [{ prop: 'date', dir: 'desc' }], calc: { amount: 'sum', signed: 'sum' } }, { type: 'chart', name: t('분류별 지출', 'Spending by category'), chart: { kind: 'donut', x: 'cat', y: 'sum', yProp: 'amount' }, filter: { op: 'and', rules: [{ prop: 'kind', cond: 'is', value: t('지출', 'Expense') }] } }, { type: 'board', name: t('분류별', 'By category'), group: 'cat' }],
          rows: [
            { title: t('월급', 'Salary'), values: { amount: won ? 3200000 : 4200, kind: t('수입', 'Income'), cat: t('급여', 'Salary'), date: day(-20) } },
            { title: t('월세', 'Rent'), values: { amount: won ? 800000 : 1400, kind: t('지출', 'Expense'), cat: t('주거', 'Housing'), date: day(-18) } },
            { title: t('장보기', 'Groceries'), values: { amount: won ? 120000 : 160, kind: t('지출', 'Expense'), cat: t('식비', 'Food'), date: day(-6) } },
            { title: t('교통카드 충전', 'Transit card'), values: { amount: won ? 50000 : 60, kind: t('지출', 'Expense'), cat: t('교통', 'Transport'), date: day(-4) } },
            { title: t('영화', 'Movie'), values: { amount: won ? 28000 : 30, kind: t('지출', 'Expense'), cat: t('여가', 'Leisure'), date: day(-2) } },
          ],
        },
      };
    },
  },
  {
    id: 'content-calendar', icon: '✍️', category: 'work', ko: '콘텐츠 캘린더', en: 'Content calendar', descKo: '게시 날짜별로 글·영상 기획을 캘린더에 배치합니다.', descEn: 'Plan posts and videos on a calendar by publish date.',
    build: (language) => {
      const t = T(language);
      return {
        title: t('콘텐츠 캘린더', 'Content calendar'), icon: '✍️',
        db: {
          props: [{ key: 'publish', type: 'date', name: t('게시일', 'Publish date') }, { key: 'status', type: 'status', name: t('상태', 'Status') }, { key: 'channel', type: 'multi_select', name: t('채널', 'Channel'), options: [[t('블로그', 'Blog'), 'blue'], [t('유튜브', 'YouTube'), 'red'], [t('뉴스레터', 'Newsletter'), 'yellow'], ['SNS', 'pink']] }, { key: 'author', type: 'person', name: t('작성자', 'Author') }, { key: 'link', type: 'url', name: 'URL' }],
          views: [{ type: 'calendar', name: t('캘린더', 'Calendar'), dateProp: 'publish' }, { type: 'board', name: t('진행 상황', 'Pipeline'), group: 'status' }, { type: 'table', name: t('표', 'Table') }],
          rows: [
            { title: t('출시 발표 글', 'Launch announcement'), icon: '📣', values: { publish: day(2), status: 1, channel: [t('블로그', 'Blog'), t('뉴스레터', 'Newsletter')], author: ['me'] } },
            { title: t('사용법 영상', 'How-to video'), icon: '🎬', values: { publish: day(6), status: 0, channel: [t('유튜브', 'YouTube')] } },
            { title: t('고객 사례', 'Customer story'), icon: '🤝', values: { publish: day(-5), status: 2, channel: [t('블로그', 'Blog')], link: 'https://example.com/story' } },
          ],
        },
      };
    },
  },
  {
    id: 'crm', icon: '🤝', category: 'work', ko: '인맥 관리', en: 'Personal CRM', descKo: '연락처, 회사, 마지막 연락일을 한눈에 관리합니다.', descEn: 'Keep contacts, companies and last-contacted dates in one place.',
    build: (language) => {
      const t = T(language);
      return {
        title: t('인맥 관리', 'Personal CRM'), icon: '🤝',
        db: {
          props: [{ key: 'company', type: 'text', name: t('회사', 'Company') }, { key: 'email', type: 'email', name: t('이메일', 'Email') }, { key: 'phone', type: 'phone', name: t('전화', 'Phone') }, { key: 'tags', type: 'multi_select', name: t('관계', 'Relationship'), options: [[t('고객', 'Client'), 'green'], [t('동료', 'Colleague'), 'blue'], [t('친구', 'Friend'), 'pink']] }, { key: 'last', type: 'date', name: t('마지막 연락', 'Last contacted') }, { key: 'since', type: 'formula', name: t('경과일', 'Days since'), expression: `if(empty(prop("${t('마지막 연락', 'Last contacted')}")), "", dateBetween(now(), prop("${t('마지막 연락', 'Last contacted')}"), "days") + "${t('일', ' days')}")` }],
          views: [{ type: 'table', name: t('연락처', 'Contacts'), sorts: [{ prop: 'last', dir: 'asc' }] }, { type: 'gallery', name: t('카드', 'Cards'), card: { preview: 'none', size: 'small' }, show: ['company', 'tags'] }],
          rows: [
            { title: t('김하늘', 'Alex Kim'), icon: '🧑‍💼', values: { company: 'Acme', email: 'alex@example.com', phone: '010-1234-5678', tags: [t('고객', 'Client')], last: day(-30) } },
            { title: t('이서준', 'Sam Lee'), icon: '👩‍💻', values: { company: 'Globex', email: 'sam@example.com', tags: [t('동료', 'Colleague')], last: day(-3) } },
          ],
        },
      };
    },
  },
  {
    id: 'bugs', icon: '🐞', category: 'work', ko: '버그 추적', en: 'Bug tracker', descKo: '심각도·상태·담당자로 버그를 보드에서 관리합니다.', descEn: 'Triage bugs on a board by severity, status and assignee.',
    build: (language) => {
      const t = T(language);
      return {
        title: t('버그 추적', 'Bug tracker'), icon: '🐞',
        db: {
          props: [{ key: 'id', type: 'unique_id', name: 'ID', prefix: 'BUG' }, { key: 'status', type: 'status', name: t('상태', 'Status') }, { key: 'sev', type: 'select', name: t('심각도', 'Severity'), options: [[t('치명적', 'Critical'), 'red'], [t('높음', 'High'), 'orange'], [t('보통', 'Medium'), 'yellow'], [t('낮음', 'Low'), 'gray']] }, { key: 'who', type: 'person', name: t('담당자', 'Assignee') }, { key: 'reported', type: 'created_time', name: t('보고일', 'Reported') }],
          views: [{ type: 'board', name: t('보드', 'Board'), group: 'status' }, { type: 'table', name: t('심각도순', 'By severity'), sorts: [{ prop: 'sev', dir: 'asc' }] }],
          templates: [{ title: t('새 버그', 'New bug'), icon: '🐞', blocks: [B.h3(t('재현 방법', 'Steps to reproduce')), B.number(''), B.h3(t('예상 결과', 'Expected')), B.text(''), B.h3(t('실제 결과', 'Actual')), B.text('')] }],
          rows: [
            { title: t('로그인 버튼이 두 번 눌림', 'Login button fires twice'), values: { status: 1, sev: t('높음', 'High'), who: ['me'] } },
            { title: t('다크 모드에서 표 테두리가 안 보임', 'Table borders invisible in dark mode'), values: { status: 0, sev: t('보통', 'Medium') } },
            { title: t('CSV 내보내기 한글 깨짐', 'CSV export breaks accents'), values: { status: 2, sev: t('치명적', 'Critical'), who: ['me'] } },
          ],
        },
      };
    },
  },
  {
    id: 'travel', icon: '🧳', category: 'personal', ko: '여행 계획', en: 'Travel planner', descKo: '일정표, 준비물 체크리스트, 예산을 한 페이지에.', descEn: 'Itinerary, packing checklist and budget on one page.',
    build: (language) => {
      const t = T(language);
      return {
        title: t('여행 계획', 'Travel planner'), icon: '🧳', cover: { type: 'gradient', value: 'linear-gradient(135deg,#f093fb 0%,#f5576c 100%)' },
        blocks: [
          B.callout(t('📍 목적지: 제주도 · 3박 4일', '📍 Destination: Lisbon · 4 days'), '✈️', 'blue_bg'),
          B.h2(t('일정', 'Itinerary')),
          B.table([[t('날짜', 'Day'), t('오전', 'Morning'), t('오후', 'Afternoon'), t('저녁', 'Evening')], ['1', t('도착·체크인', 'Arrive, check in'), t('해변 산책', 'Beach walk'), t('흑돼지', 'Seafood dinner')], ['2', t('한라산', 'Old town tour'), t('카페', 'Café'), t('야시장', 'Night market')], ['3', t('우도', 'Day trip'), t('자전거', 'Bike ride'), t('숙소', 'Rest')]]),
          B.h2(t('준비물', 'Packing list')),
          B.columns([B.todo(t('여권·신분증', 'Passport / ID')), B.todo(t('충전기', 'Chargers')), B.todo(t('상비약', 'Medicine'))], [B.todo(t('옷', 'Clothes')), B.todo(t('선크림', 'Sunscreen')), B.todo(t('우산', 'Umbrella'))]),
          B.h2(t('예약', 'Bookings')),
          B.toggle(t('✈️ 항공권', '✈️ Flights'), [B.text(t('예약 번호: ABC123', 'Confirmation: ABC123'))]),
          B.toggle(t('🏨 숙소', '🏨 Hotel'), [B.text(t('체크인 15:00 · 체크아웃 11:00', 'Check-in 3 pm · check-out 11 am'))]),
        ],
      };
    },
  },
  {
    id: 'lecture', icon: '🎓', category: 'basic', ko: '강의 노트', en: 'Lecture notes', descKo: '과목별 강의 노트 데이터베이스와 코넬식 노트 템플릿.', descEn: 'Lecture notes by course with a Cornell-style template.',
    build: (language) => {
      const t = T(language);
      return {
        title: t('강의 노트', 'Lecture notes'), icon: '🎓',
        db: {
          props: [{ key: 'course', type: 'select', name: t('과목', 'Course'), options: [[t('선형대수', 'Linear algebra'), 'blue'], [t('자료구조', 'Data structures'), 'green'], [t('경제학', 'Economics'), 'orange']] }, { key: 'date', type: 'date', name: t('날짜', 'Date') }, { key: 'review', type: 'checkbox', name: t('복습 완료', 'Reviewed') }],
          views: [{ type: 'table', name: t('전체', 'All'), group: 'course' }, { type: 'calendar', name: t('캘린더', 'Calendar'), dateProp: 'date' }],
          templates: [{ title: t('새 강의', 'New lecture'), icon: '📓', values: { date: day(0) }, blocks: [B.columns([B.h3(t('핵심 질문', 'Cues')), B.bullet('')], [B.h3(t('노트', 'Notes')), B.text('')]), B.h3(t('요약', 'Summary')), B.text('')] }],
          rows: [{ title: t('고유값과 고유벡터', 'Eigenvalues and eigenvectors'), icon: '📐', values: { course: t('선형대수', 'Linear algebra'), date: day(-1) }, blocks: [B.text(t('정의:', 'Definition:')), B.equation('A\\mathbf{v} = \\lambda \\mathbf{v}'), B.text(t('특성방정식:', 'Characteristic equation:')), B.equation('\\det(A - \\lambda I) = 0')] }],
        },
      };
    },
  },
  {
    id: 'recipes', icon: '🍳', category: 'personal', ko: '레시피', en: 'Recipes', descKo: '요리 사진 갤러리와 재료·조리 순서.', descEn: 'A gallery of dishes with ingredients and steps.',
    build: (language) => {
      const t = T(language);
      return {
        title: t('레시피', 'Recipes'), icon: '🍳',
        db: {
          props: [{ key: 'kind', type: 'select', name: t('종류', 'Type'), options: [[t('한식', 'Korean'), 'red'], [t('양식', 'Western'), 'blue'], [t('디저트', 'Dessert'), 'pink']] }, { key: 'time', type: 'number', name: t('조리 시간(분)', 'Time (min)') }, { key: 'fav', type: 'checkbox', name: t('즐겨찾기', 'Favorite') }],
          views: [{ type: 'gallery', name: t('갤러리', 'Gallery'), card: { preview: 'cover', size: 'medium' }, show: ['kind', 'time'] }, { type: 'table', name: t('표', 'Table') }],
          rows: [
            { title: t('김치찌개', 'Kimchi stew'), icon: '🍲', cover: { type: 'gradient', value: 'linear-gradient(135deg,#ff9a9e 0%,#fecfef 100%)' }, values: { kind: t('한식', 'Korean'), time: 30, fav: true }, blocks: [B.h3(t('재료', 'Ingredients')), B.bullet(t('김치 2컵', '2 cups kimchi')), B.bullet(t('돼지고기 200g', '200 g pork')), B.h3(t('만들기', 'Steps')), B.number(t('고기를 볶는다', 'Stir-fry the pork')), B.number(t('김치와 물을 넣고 끓인다', 'Add kimchi and water, simmer'))] },
            { title: t('파스타', 'Pasta'), icon: '🍝', cover: { type: 'gradient', value: 'linear-gradient(135deg,#fddb92 0%,#d1fdff 100%)' }, values: { kind: t('양식', 'Western'), time: 20 } },
            { title: t('티라미수', 'Tiramisu'), icon: '🍰', cover: { type: 'gradient', value: 'linear-gradient(135deg,#c79081 0%,#dfa579 100%)' }, values: { kind: t('디저트', 'Dessert'), time: 45, fav: true } },
          ],
        },
      };
    },
  },
  {
    id: 'blank-db', icon: '🗃️', category: 'basic', ko: '빈 데이터베이스', en: 'Empty database', descKo: '속성 하나로 시작하는 빈 표 데이터베이스.', descEn: 'An empty table database to start from scratch.',
    build: (language) => ({ title: T(language)('데이터베이스', 'Database'), icon: '🗃️', db: { props: [{ key: 'tags', type: 'multi_select', name: T(language)('태그', 'Tags'), options: [] }], views: [{ type: 'table' }], rows: [{ title: '' }, { title: '' }, { title: '' }] } }),
  },
];

export const TEMPLATE_CATEGORIES = ['all', 'basic', 'personal', 'work'];

function tasksDb(language, { title = null, views = ['board', 'table'] } = {}) {
  const t = T(language);
  const viewSpecs = { board: { type: 'board', name: t('보드', 'Board'), group: 'status' }, table: { type: 'table', name: t('모든 작업', 'All tasks'), sorts: [{ prop: 'due', dir: 'asc' }] }, calendar: { type: 'calendar', name: t('캘린더', 'Calendar'), dateProp: 'due' }, chart: { type: 'chart', name: t('차트', 'Chart'), chart: { kind: 'bar', x: 'status', y: 'count' } }, list: { type: 'list', name: t('리스트', 'List') } };
  return {
    title,
    props: [
      { key: 'status', type: 'status', name: t('상태', 'Status') },
      { key: 'due', type: 'date', name: t('마감일', 'Due') },
      { key: 'priority', type: 'select', name: t('우선순위', 'Priority'), options: [[t('높음', 'High'), 'red'], [t('중간', 'Medium'), 'yellow'], [t('낮음', 'Low'), 'gray']] },
      { key: 'who', type: 'person', name: t('담당자', 'Assignee') },
    ],
    views: views.map((v) => viewSpecs[v]),
    rows: [
      { title: t('기획안 작성', 'Write the proposal'), icon: '📝', values: { status: 2, due: day(-2), priority: t('높음', 'High'), who: ['me'] } },
      { title: t('디자인 검토', 'Review the design'), icon: '🎨', values: { status: 1, due: day(1), priority: t('중간', 'Medium'), who: ['me'] } },
      { title: t('출시 준비', 'Prepare the launch'), icon: '🚀', values: { status: 0, due: day(5), priority: t('높음', 'High') } },
      { title: t('회고 일정 잡기', 'Schedule the retro'), icon: '🔁', values: { status: 0, due: day(8), priority: t('낮음', 'Low') } },
    ],
  };
}

function projectsTemplate(language) {
  const t = T(language);
  const projects = {
    title: t('프로젝트', 'Projects'), icon: '📁', key: 'projects',
    props: [
      { key: 'status', type: 'status', name: t('상태', 'Status') },
      { key: 'dates', type: 'date', name: t('기간', 'Dates') },
      { key: 'owner', type: 'person', name: t('책임자', 'Owner') },
      { key: 'tasks', type: 'relation', name: t('작업', 'Tasks'), relationTo: 'tasks', twoWay: 'project' },
      { key: 'progress', type: 'rollup', name: t('진행률', 'Progress'), relationProp: 'tasks', targetProp: 'done', fn: 'percent_checked' },
      { key: 'count', type: 'rollup', name: t('작업 수', 'Task count'), relationProp: 'tasks', targetProp: 'title', fn: 'count_all' },
    ],
    views: [{ type: 'table', name: t('전체 프로젝트', 'All projects') }, { type: 'timeline', name: t('타임라인', 'Timeline'), dateProp: 'dates' }, { type: 'gallery', name: t('갤러리', 'Gallery'), show: ['status', 'progress'] }],
    rows: [
      { title: t('웹사이트 개편', 'Website redesign'), icon: '🌐', values: { status: 1, dates: { start: day(-14), end: day(10) }, owner: ['me'] } },
      { title: t('모바일 앱 출시', 'Mobile app launch'), icon: '📱', values: { status: 0, dates: { start: day(5), end: day(40) }, owner: ['me'] } },
    ],
  };
  const tasks = {
    title: t('작업', 'Tasks'), icon: '☑️', key: 'tasks',
    props: [
      { key: 'done', type: 'checkbox', name: t('완료', 'Done') },
      { key: 'due', type: 'date', name: t('마감일', 'Due') },
      { key: 'project', type: 'relation', name: t('프로젝트', 'Project'), relationTo: 'projects', twoWay: 'tasks' },
    ],
    views: [{ type: 'table', name: t('모든 작업', 'All tasks'), group: 'project' }, { type: 'board', name: t('완료 여부', 'By done'), group: 'done' }],
    rows: [
      { title: t('사이트맵 정리', 'Sitemap'), values: { done: true, due: day(-10), project: [t('웹사이트 개편', 'Website redesign')] } },
      { title: t('시안 3종', 'Three mockups'), values: { done: true, due: day(-4), project: [t('웹사이트 개편', 'Website redesign')] } },
      { title: t('개발', 'Build'), values: { done: false, due: day(6), project: [t('웹사이트 개편', 'Website redesign')] } },
      { title: t('스토어 등록', 'Store listing'), values: { done: false, due: day(20), project: [t('모바일 앱 출시', 'Mobile app launch')] } },
    ],
  };
  return {
    title: t('프로젝트와 작업', 'Projects & tasks'), icon: '🚀',
    blocks: [
      B.callout(t('프로젝트의 **진행률**은 연결된 작업의 완료 비율을 롤업으로 계산합니다. 작업의 체크박스를 눌러 보세요.', '**Progress** is a rollup of the linked tasks that are done. Try ticking a task.'), '📊', 'purple_bg'),
      { inlineDb: projects },
      { inlineDb: tasks },
    ],
  };
}

// ───────────────────────── installing

const resolveDay = (value) => (typeof value === 'string' && /^[+-]\d+$/.test(value) ? day(Number(value)) : value);

/**
 * Creates the template's pages in the workspace under `parent` (one undo step).
 * Returns the top page. Relations between databases of one template resolve by row title.
 */
export function installTemplate(ws, template, { parent = { type: 'workspace', section: 'private' }, language = 'ko', afterBlockId = null, title = null } = {}) {
  const spec = typeof template === 'function' ? template(language) : template.build ? template.build(language) : template;
  return ws.change('op.template', () => {
    const databases = new Map(); // key → { page, spec }
    const pending = []; // relation values to fill once every database exists
    const makeDb = (dbSpec, pageFields) => {
      const db = createDatabase({ language, viewType: 'table', properties: [] });
      db.inline = Boolean(pageFields.inline);
      const keyToId = { title: 'title' };
      for (const p of dbSpec.props ?? []) {
        const prop = createProperty(p.type, p.name, { language, ...(p.format ? { format: p.format } : {}), ...(p.expression ? { expression: p.expression } : {}), ...(p.prefix ? { prefix: p.prefix } : {}), ...(p.fn ? { fn: p.fn } : {}) });
        if (p.options) prop.options = p.options.map(([name, color]) => option(name, color, p.type === 'status' ? { group: 'todo' } : {}));
        db.properties[prop.id] = prop;
        db.propertyOrder.push(prop.id);
        keyToId[p.key] = prop.id;
      }
      // Rollups name their relation and target by key; resolved after the related database exists.
      db.views = (dbSpec.views ?? [{ type: 'table' }]).map((v) => {
        const view = createView(v.type, { database: db }, { language, name: v.name ?? VIEW_TYPES[v.type][language] });
        const map = (key) => keyToId[key] ?? key;
        if (v.group) view.group = { prop: map(v.group), hideEmpty: false, hidden: [], collapsed: [] };
        if (v.sorts) view.sorts = v.sorts.map((s) => ({ prop: map(s.prop), dir: s.dir }));
        if (v.dateProp) view.dateProp = map(v.dateProp);
        if (v.card) view.card = { ...view.card, ...v.card };
        if (v.calc) view.calc = Object.fromEntries(Object.entries(v.calc).map(([k, fn]) => [map(k), fn]));
        if (v.show) view.hidden = db.propertyOrder.filter((id) => id !== 'title' && !v.show.map(map).includes(id));
        if (v.chart) view.chart = { ...view.chart, ...v.chart, x: map(v.chart.x), yProp: v.chart.yProp ? map(v.chart.yProp) : null };
        if (v.filter) view.filter = { op: v.filter.op, rules: v.filter.rules.map((r) => ({ ...r, prop: map(r.prop) })) };
        return view;
      });
      const page = ws.createPage({ ...pageFields, database: db });
      if (dbSpec.key) databases.set(dbSpec.key, { page, keyToId, spec: dbSpec });
      const filterValues = [];
      const addRow = (row, isTemplate = false) => {
        const rowPage = ws.createPage({ parent: { type: 'database', id: page.id }, title: row.title ?? '', icon: row.icon ?? null, cover: row.cover ?? null, blocks: materialize(row.blocks ?? []), isTemplate });
        for (const [key, raw] of Object.entries(row.values ?? {})) {
          const prop = db.properties[keyToId[key]];
          if (!prop) continue;
          const value = resolveDay(raw);
          if (prop.type === 'relation') { pending.push({ row: rowPage, prop, titles: value }); continue; }
          rowPage.props[prop.id] = specValue(ws, prop, value);
        }
        return rowPage;
      };
      for (const row of dbSpec.rows ?? []) addRow(row);
      for (const row of dbSpec.templates ?? []) addRow(row, true);
      // Status values given by index (0 not started, 1 in progress, 2 done).
      void filterValues;
      // Filters that name option values by name.
      for (const view of db.views) for (const rule of view.filter.rules) {
        const prop = db.properties[rule.prop];
        if (prop?.options && typeof rule.value === 'string') rule.value = prop.options.find((o) => o.name === rule.value)?.id ?? rule.value;
      }
      return page;
    };
    const materialize = (blocks) => (blocks ?? []).map((block) => {
      if (block.inlineDb || block.subpage) return block;
      if (block.children?.length) block.children = materialize(block.children);
      return block;
    });
    const placeChildren = (page) => {
      // Inline databases and sub-pages in the blocks become real pages placed where they were.
      const visit = (list) => {
        for (let i = 0; i < list.length; i++) {
          const block = list[i];
          if (block.inlineDb) {
            const placeholder = createBlock('text');
            list[i] = placeholder;
            const dbPage = makeDb(block.inlineDb, { parent: { type: 'page', id: page.id }, title: block.inlineDb.title ?? '', icon: block.inlineDb.icon ?? null, inline: true, afterBlockId: placeholder.id, blockType: 'database' });
            const at = list.findIndex((b) => b.props?.pageId === dbPage.id);
            if (at >= 0 && list[at - 1] === placeholder) list.splice(at - 1, 1);
            else { const p = list.indexOf(placeholder); if (p >= 0) list.splice(p, 1); }
            i = Math.max(-1, i - 1);
            continue;
          }
          if (block.subpage) {
            const placeholder = createBlock('text');
            list[i] = placeholder;
            const sub = build(block.subpage, { type: 'page', id: page.id }, placeholder.id);
            void sub;
            continue;
          }
          if (block.children?.length) visit(block.children);
        }
      };
      visit(page.blocks);
    };
    const build = (s, parentRef, afterBlock = null) => {
      const pageTitle = s.title ?? '';
      if (s.db) {
        const page = makeDb(s.db, { parent: parentRef, title: pageTitle, icon: s.icon ?? null, cover: s.cover ?? null, afterBlockId: afterBlock, blocks: [] });
        return page;
      }
      const page = ws.createPage({ parent: parentRef, title: pageTitle, icon: s.icon ?? null, cover: s.cover ?? null, blocks: materialize(s.blocks ?? []), afterBlockId: afterBlock });
      ws.touch(page.id);
      placeChildren(page);
      for (const child of s.children ?? []) build(child, { type: 'page', id: page.id });
      return page;
    };
    const top = build({ ...spec, title: title ?? spec.title }, parent, afterBlockId);
    // Relations and rollups between the template's databases.
    for (const { page, keyToId, spec: dbSpec } of databases.values()) {
      for (const p of dbSpec.props ?? []) {
        const prop = page.database.properties[keyToId[p.key]];
        if (p.type === 'relation') {
          const other = databases.get(p.relationTo);
          prop.databaseId = other?.page.id ?? null;
          prop.twoWay = Boolean(p.twoWay);
          prop.relatedPropId = p.twoWay && other ? other.keyToId[p.twoWay] : null;
        }
        if (p.type === 'rollup') {
          prop.relationProp = keyToId[p.relationProp];
          const relSpec = dbSpec.props.find((x) => x.key === p.relationProp);
          const other = databases.get(relSpec?.relationTo);
          prop.targetProp = other?.keyToId[p.targetProp] ?? 'title';
        }
      }
    }
    for (const { row, prop, titles } of pending) {
      const target = ws.page(prop.databaseId);
      if (!target) continue;
      const rows = ws.rows(target.id);
      row.props[prop.id] = (titles ?? []).map((name) => rows.find((r) => r.title === name)?.id).filter(Boolean);
    }
    // Two-way relations: fill the other side.
    for (const { row, prop } of pending) {
      if (!prop.twoWay || !prop.relatedPropId) continue;
      for (const id of row.props[prop.id] ?? []) {
        const other = ws.page(id);
        if (!other) continue;
        const list = new Set(other.props[prop.relatedPropId] ?? []);
        list.add(row.id);
        other.props[prop.relatedPropId] = [...list];
      }
    }
    return top;
  });
}

function specValue(ws, prop, value) {
  switch (prop.type) {
    case 'select': return prop.options.find((o) => o.name === value)?.id ?? null;
    case 'status': return typeof value === 'number' ? prop.options[value]?.id ?? null : prop.options.find((o) => o.name === value)?.id ?? null;
    case 'multi_select': return (value ?? []).map((name) => prop.options.find((o) => o.name === name)?.id).filter(Boolean);
    case 'person': return (value ?? []).map((who) => (who === 'me' ? ws.me : who));
    case 'date': return typeof value === 'string' ? { start: value } : { start: resolveDay(value.start), ...(value.end ? { end: resolveDay(value.end) } : {}) };
    case 'text': return escapeHtml(String(value));
    default: return value;
  }
}

/** A fresh workspace's first pages: Getting started (and a to-do list). */
export function seedWorkspace(ws, language = 'ko') {
  const start = TEMPLATES.find((x) => x.id === 'getting-started');
  const page = installTemplate(ws, start, { language });
  ws.undoStack = [];
  ws.redoStack = [];
  ws.dirty = false;
  return page;
}
