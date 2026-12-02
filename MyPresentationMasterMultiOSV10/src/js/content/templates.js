// Document templates: reusable starting structures with guidance text in the chosen language.
// 8 categories × 5 templates. Each build(lang) returns a new Doc (DOM-free).
import {
  Deck, tr, trans, text, shape, icon, letterPage, noticePage, certificatePage, newsletterPages,
  posterEvent, posterSale, posterAcademic, posterConcert, posterCampaign,
  cardNewYear, cardBirthday, cardWedding, cardThanks, cardChristmas, infographic,
} from './build.js';

export const TEMPLATE_CATS = [
  { id: 'business', ko: '비즈니스', en: 'Business' },
  { id: 'education', ko: '교육', en: 'Education' },
  { id: 'personal', ko: '개인', en: 'Personal' },
  { id: 'poster', ko: '포스터', en: 'Posters' },
  { id: 'card', ko: '카드', en: 'Cards' },
  { id: 'letter', ko: '편지·문서', en: 'Letters & Documents' },
  { id: 'event', ko: '행사', en: 'Events' },
  { id: 'creative', ko: '크리에이티브', en: 'Creative' },
];

const deck = (lang, title, theme, o = {}) => new Deck({ title, theme, lang, ...o });
const sampleSeries = (t) => ({
  kind: 'column', categories: [t('1분기', 'Q1'), t('2분기', 'Q2'), t('3분기', 'Q3'), t('4분기', 'Q4')],
  series: [{ name: t('계열 1', 'Series 1'), values: [40, 55, 62, 78] }, { name: t('계열 2', 'Series 2'), values: [30, 38, 45, 52] }],
  legend: 'bottom', labels: true,
});

export const TEMPLATES = [
  // ───────────────────────── business ─────────────────────────
  {
    id: 'tpl-business-pitch', cat: 'business', ko: '사업 피치', en: 'Business Pitch', size: '16:9', theme: 'startup',
    descKo: '문제·해결·시장·성과·팀·투자 요청으로 이어지는 투자 제안 덱', descEn: 'Investor deck: problem, solution, market, traction, team and the ask',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('사업 피치', 'Business Pitch'), 'startup', { cover: 'split', transition: trans('push') });
      d.cover({ kicker: t('투자 제안서', 'Investor pitch'), title: t('회사 이름', 'Company Name'), subtitle: t('한 문장으로 설명하는 우리의 비전', 'Your vision in one sentence'), icon: 'rocket', date: t('발표자 · 날짜', 'Presenter · Date'), notes: t('회사와 자신을 30초 안에 소개하세요.', 'Introduce the company and yourself in 30 seconds.') });
      d.bullets({ title: t('문제', 'The problem'), items: [t('- 고객이 겪는 가장 큰 불편은 무엇인가요?', '- What is the biggest pain your customer feels?'), t('- 지금은 어떻게 해결하고 있나요?', '- How do they solve it today?'), t('- 왜 기존 방법으로는 부족한가요?', '- Why is that not good enough?')], side: { icon: 'warning', caption: t('핵심 문제를 한 줄로', 'The core problem in one line') } });
      d.cards({ title: t('해결책', 'Our solution'), items: [{ icon: 'lightbulb', head: t('핵심 기능 1', 'Key feature 1'), body: t('고객이 얻는 이점을 적으세요', 'Describe the benefit') }, { icon: 'gear', head: t('핵심 기능 2', 'Key feature 2'), body: t('어떻게 동작하는지 간단히', 'How it works, briefly') }, { icon: 'shield-check', head: t('차별점', 'Why us'), body: t('경쟁사와 다른 점', 'What competitors cannot do') }] });
      d.kpis({ title: t('시장 규모', 'Market size'), items: [{ value: t('00조 원', '$00B'), label: t('전체 시장 (TAM)', 'Total market (TAM)'), icon: 'globe' }, { value: t('0조 원', '$0B'), label: t('유효 시장 (SAM)', 'Serviceable market (SAM)'), icon: 'target' }, { value: t('000억 원', '$000M'), label: t('목표 시장 (SOM)', 'Obtainable market (SOM)'), icon: 'flag' }], foot: t('출처와 산정 방법을 적으세요.', 'Note your sources and how you estimated.') });
      d.chartSlide({ title: t('성과 (트랙션)', 'Traction'), chart: { ...sampleSeries(t), kind: 'line' }, points: [t('월간 사용자 수', 'Monthly users'), t('매출 성장률', 'Revenue growth'), t('주요 고객사', 'Key customers')] });
      d.team({ title: t('팀', 'Team'), people: [{ name: t('이름', 'Name'), role: t('대표', 'CEO'), bio: t('주요 경력 한 줄', 'One line of experience') }, { name: t('이름', 'Name'), role: t('기술 책임자', 'CTO'), bio: t('주요 경력 한 줄', 'One line of experience') }, { name: t('이름', 'Name'), role: t('사업 책임자', 'COO'), bio: t('주요 경력 한 줄', 'One line of experience') }] });
      d.closing({ title: t('투자 요청', 'The ask'), sub: t('필요한 금액과 사용 계획', 'Amount and use of funds'), contact: t('이메일 · 전화 · 웹사이트', 'Email · Phone · Website'), icon: 'handshake' });
      return d.done();
    },
  },
  {
    id: 'tpl-quarterly-report', cat: 'business', ko: '분기 보고서', en: 'Quarterly Report', size: '16:9', theme: 'corporate',
    descKo: '핵심 지표, 추세 차트, 부서별 실적 표와 다음 분기 계획', descEn: 'KPIs, trend chart, results by unit and next-quarter plan',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('분기 보고서', 'Quarterly Report'), 'corporate', { cover: 'band', style: 'side', transition: trans('fade') });
      d.cover({ kicker: t('20XX년 X분기', 'QX 20XX'), title: t('분기 실적 보고', 'Quarterly Business Review'), subtitle: t('부서 이름 · 보고자', 'Department · Presenter'), icon: 'chart-line' });
      d.kpis({ title: t('핵심 지표', 'Key metrics'), items: [{ value: '000', label: t('매출 (단위)', 'Revenue (unit)'), icon: 'money' }, { value: '00%', label: t('성장률', 'Growth'), icon: 'trend-up' }, { value: '00', label: t('신규 고객', 'New customers'), icon: 'users' }, { value: '0.0', label: t('만족도', 'Satisfaction'), icon: 'smile' }] });
      d.chartSlide({ title: t('월별 추세', 'Monthly trend'), chart: sampleSeries(t), points: [t('주요 변화 1', 'Key change 1'), t('주요 변화 2', 'Key change 2'), t('원인 분석', 'Root cause')] });
      d.tableSlide({ title: t('부서별 실적', 'Results by unit'), rows: [[t('부서', 'Unit'), t('목표', 'Target'), t('실적', 'Actual'), t('달성률', 'Rate')], [t('부서 A', 'Unit A'), '000', '000', '00%'], [t('부서 B', 'Unit B'), '000', '000', '00%'], [t('부서 C', 'Unit C'), '000', '000', '00%'], [t('합계', 'Total'), '000', '000', '00%']], cols: [2, 1, 1, 1], note: t('단위와 기준일을 적으세요.', 'State units and the reference date.') });
      d.bullets({ title: t('다음 분기 계획', 'Next quarter'), items: [t('- 우선 과제 1', '- Priority 1'), t('- 우선 과제 2', '- Priority 2'), t('- 필요한 지원', '- Support needed')] });
      d.closing({ title: t('감사합니다', 'Thank you'), sub: t('질문과 의견', 'Questions & feedback'), icon: 'chat' });
      return d.done();
    },
  },
  {
    id: 'tpl-project-proposal', cat: 'business', ko: '프로젝트 제안서', en: 'Project Proposal', size: '16:9', theme: 'navy-executive',
    descKo: '배경, 목표·범위, 일정, 예산을 담은 제안서', descEn: 'Background, goals and scope, schedule and budget',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('프로젝트 제안서', 'Project Proposal'), 'navy-executive', { cover: 'corner', transition: trans('wipe') });
      d.cover({ kicker: t('제안서', 'Proposal'), title: t('프로젝트 이름', 'Project Name'), subtitle: t('제안 기관 · 제출일', 'Submitted by · Date'), icon: 'clipboard' });
      d.bullets({ title: t('배경', 'Background'), items: [t('- 지금 이 프로젝트가 필요한 이유', '- Why this project is needed now'), t('- 현재 상황과 문제점', '- Current situation and issues'), t('- 해결하지 않으면 생길 일', '- What happens if we do nothing')], side: { stat: '00%', label: t('문제를 보여 주는 숫자', 'A number that shows the problem') } });
      d.grid({ title: t('목표와 범위', 'Goals and scope'), cells: [{ head: t('목표', 'Goals'), items: [t('측정 가능한 목표', 'Measurable goal')], icon: 'target' }, { head: t('범위', 'In scope'), items: [t('포함하는 일', 'What we will do')], icon: 'checklist' }, { head: t('제외', 'Out of scope'), items: [t('하지 않는 일', 'What we will not do')], icon: 'ban' }, { head: t('성공 기준', 'Success criteria'), items: [t('완료를 판단하는 기준', 'How we know we are done')], icon: 'trophy' }] });
      d.timeline({ title: t('일정', 'Schedule'), events: [{ date: t('1단계', 'Phase 1'), head: t('착수·분석', 'Kick-off & analysis') }, { date: t('2단계', 'Phase 2'), head: t('설계', 'Design') }, { date: t('3단계', 'Phase 3'), head: t('구축', 'Build') }, { date: t('4단계', 'Phase 4'), head: t('시험·오픈', 'Test & launch') }] });
      d.tableSlide({ title: t('예산', 'Budget'), rows: [[t('항목', 'Item'), t('내용', 'Details'), t('금액', 'Amount')], [t('인건비', 'People'), t('투입 인원', 'Team'), '0,000'], [t('장비', 'Equipment'), t('구매·임대', 'Buy or lease'), '0,000'], [t('운영', 'Operations'), t('기타 비용', 'Other costs'), '0,000'], [t('합계', 'Total'), '', '00,000']], cols: [1, 2, 1] });
      d.closing({ title: t('검토 요청', 'Next steps'), sub: t('승인이 필요한 사항과 기한', 'Decisions needed and deadline'), icon: 'check-circle' });
      return d.done();
    },
  },
  {
    id: 'tpl-marketing-plan', cat: 'business', ko: '마케팅 계획', en: 'Marketing Plan', size: '16:9', theme: 'coral',
    descKo: '고객 페르소나, SWOT, 퍼널 전략, 예산 배분', descEn: 'Personas, SWOT, funnel strategy and budget split',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('마케팅 계획', 'Marketing Plan'), 'coral', { cover: 'center', style: 'band', transition: trans('push') });
      d.cover({ kicker: t('마케팅 계획', 'Marketing plan'), title: t('캠페인 또는 제품 이름', 'Campaign or Product'), subtitle: t('기간 · 담당 팀', 'Period · Team'), icon: 'megaphone' });
      d.cards({ title: t('목표 고객', 'Target customers'), items: [{ icon: 'user', head: t('페르소나 1', 'Persona 1'), body: t('나이, 관심사, 고민', 'Age, interests, pains') }, { icon: 'users', head: t('페르소나 2', 'Persona 2'), body: t('나이, 관심사, 고민', 'Age, interests, pains') }, { icon: 'briefcase', head: t('페르소나 3', 'Persona 3'), body: t('나이, 관심사, 고민', 'Age, interests, pains') }] });
      d.grid({ title: 'SWOT', cells: [{ head: t('강점', 'Strengths'), items: [t('우리가 잘하는 것', 'What we do well')] }, { head: t('약점', 'Weaknesses'), items: [t('보완할 점', 'What to improve')] }, { head: t('기회', 'Opportunities'), items: [t('시장의 기회', 'Market openings')] }, { head: t('위협', 'Threats'), items: [t('경쟁과 위험', 'Competition and risks')] }] });
      d.process({ title: t('고객 여정 (퍼널)', 'Funnel'), steps: [{ head: t('인지', 'Awareness'), body: t('채널과 메시지', 'Channels & message') }, { head: t('관심', 'Interest'), body: t('콘텐츠', 'Content') }, { head: t('구매', 'Purchase'), body: t('전환 방법', 'Conversion') }, { head: t('충성', 'Loyalty'), body: t('재구매 유도', 'Retention') }] });
      d.chartSlide({ title: t('예산 배분', 'Budget split'), chart: { kind: 'doughnut', categories: [t('검색 광고', 'Search'), t('소셜', 'Social'), t('콘텐츠', 'Content'), t('행사', 'Events')], series: [{ name: t('예산', 'Budget'), values: [35, 30, 20, 15] }], legend: 'right', labels: true }, points: [t('채널별 비율을 바꾸세요', 'Adjust the split per channel'), t('측정 지표 (KPI)', 'Metrics (KPIs)')] });
      d.closing({ title: t('실행합시다', "Let's go"), sub: t('일정과 담당자', 'Owners and dates'), icon: 'rocket' });
      return d.done();
    },
  },
  {
    id: 'tpl-meeting-agenda', cat: 'business', ko: '회의 안건', en: 'Meeting Agenda', size: '16:9', theme: 'minimal',
    descKo: '안건 목록, 결정 사항, 실행 항목 표', descEn: 'Agenda list, decisions and an action-item table',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('회의 안건', 'Meeting Agenda'), 'minimal', { cover: 'center', style: 'plain' });
      d.cover({ kicker: t('정기 회의', 'Team meeting'), title: t('회의 제목', 'Meeting Title'), subtitle: t('날짜 · 시간 · 장소', 'Date · Time · Room'), icon: 'calendar' });
      d.agenda({ title: t('안건', 'Agenda'), items: [t('지난 회의 확인 (5분)', 'Review last meeting (5 min)'), t('안건 1 (15분)', 'Topic 1 (15 min)'), t('안건 2 (15분)', 'Topic 2 (15 min)'), t('안건 3 (10분)', 'Topic 3 (10 min)'), t('결정 사항 정리 (5분)', 'Decisions (5 min)'), t('다음 회의 (5분)', 'Next meeting (5 min)')] });
      d.bullets({ title: t('결정할 사항', 'Decisions needed'), items: [t('- 결정 1: 선택지와 추천안', '- Decision 1: options and recommendation'), t('- 결정 2: 선택지와 추천안', '- Decision 2: options and recommendation'), t('- 참고 자료 링크', '- Links to background material')] });
      d.tableSlide({ title: t('실행 항목', 'Action items'), rows: [[t('할 일', 'Action'), t('담당', 'Owner'), t('기한', 'Due'), t('상태', 'Status')], [t('할 일 1', 'Action 1'), t('이름', 'Name'), 'MM/DD', t('진행 중', 'Open')], [t('할 일 2', 'Action 2'), t('이름', 'Name'), 'MM/DD', t('진행 중', 'Open')], [t('할 일 3', 'Action 3'), t('이름', 'Name'), 'MM/DD', t('완료', 'Done')]], cols: [3, 1, 1, 1] });
      return d.done();
    },
  },
  // ───────────────────────── education ─────────────────────────
  {
    id: 'tpl-lesson-plan', cat: 'education', ko: '수업 지도안', en: 'Lesson Plan', size: '16:9', theme: 'fresh',
    descKo: '학습 목표, 수업 흐름, 활동 시간표와 평가 기준', descEn: 'Objectives, lesson flow, activity timetable and assessment',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('수업 지도안', 'Lesson Plan'), 'fresh', { cover: 'split' });
      d.cover({ kicker: t('수업 지도안', 'Lesson plan'), title: t('단원 이름', 'Unit Title'), subtitle: t('학년 · 과목 · 차시', 'Grade · Subject · Lesson'), icon: 'book-open' });
      d.grid({ title: t('수업 개요', 'Overview'), cells: [{ head: t('학습 목표', 'Objectives'), items: [t('학생은 ~을 할 수 있다', 'Students will be able to…')], icon: 'target' }, { head: t('준비물', 'Materials'), items: [t('교구, 학습지', 'Tools, worksheets')], icon: 'clipboard' }, { head: t('핵심 개념', 'Key ideas'), items: [t('꼭 알아야 할 개념', 'Essential concepts')], icon: 'lightbulb' }, { head: t('평가', 'Assessment'), items: [t('관찰, 퀴즈, 발표', 'Observation, quiz, presentation')], icon: 'check-circle' }] });
      d.process({ title: t('수업 흐름', 'Lesson flow'), steps: [{ head: t('도입 (5분)', 'Warm-up (5 min)'), body: t('동기 유발 질문', 'A hook question') }, { head: t('전개 (30분)', 'Main (30 min)'), body: t('탐구와 활동', 'Explore and practise') }, { head: t('정리 (10분)', 'Wrap-up (10 min)'), body: t('배운 내용 확인', 'Check understanding') }] });
      d.tableSlide({ title: t('활동 계획', 'Activities'), rows: [[t('시간', 'Time'), t('활동', 'Activity'), t('교사', 'Teacher'), t('학생', 'Students')], ['0–5', t('도입', 'Hook'), t('질문하기', 'Ask'), t('생각 나누기', 'Share ideas')], ['5–35', t('탐구', 'Explore'), t('안내하기', 'Guide'), t('모둠 활동', 'Group work')], ['35–45', t('정리', 'Review'), t('피드백', 'Feedback'), t('발표', 'Present')]], cols: [1, 1.5, 1.5, 1.5] });
      d.bullets({ title: t('평가 기준', 'Assessment criteria'), items: [t('- 상: 개념을 설명하고 적용한다', '- Excellent: explains and applies the idea'), t('- 중: 개념을 설명한다', '- Good: explains the idea'), t('- 하: 도움을 받아 설명한다', '- Developing: explains with help')] });
      return d.done();
    },
  },
  {
    id: 'tpl-lecture', cat: 'education', ko: '강의', en: 'Lecture', size: '16:9', theme: 'chalkboard',
    descKo: '목차, 구역 머리글, 핵심 내용, 과정 도식과 질의응답', descEn: 'Agenda, section header, key points, process and Q&A',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('강의', 'Lecture'), 'chalkboard', { cover: 'center', style: 'side', transition: trans('fade') });
      d.cover({ kicker: t('강의', 'Lecture'), title: t('강의 제목', 'Lecture Title'), subtitle: t('강사 이름 · 과목', 'Instructor · Course'), icon: 'graduation' });
      d.agenda({ title: t('오늘 배울 내용', 'Today'), items: [t('주제 1', 'Topic 1'), t('주제 2', 'Topic 2'), t('주제 3', 'Topic 3'), t('정리와 질문', 'Summary and questions')] });
      d.section({ num: '01', title: t('첫 번째 주제', 'First topic'), sub: t('이 부분에서 다룰 내용을 한 줄로', 'What this part covers, in one line') });
      d.bullets({ title: t('핵심 내용', 'Key points'), items: [t('- 정의', '- Definition'), t('  - 예시', '  - Example'), t('- 원리', '- How it works'), t('  - 예시', '  - Example'), t('- 자주 하는 오해', '- Common misconception')] });
      d.process({ title: t('과정', 'Process'), steps: [{ head: t('단계 1', 'Step 1'), body: t('설명', 'Description') }, { head: t('단계 2', 'Step 2'), body: t('설명', 'Description') }, { head: t('단계 3', 'Step 3'), body: t('설명', 'Description') }, { head: t('단계 4', 'Step 4'), body: t('설명', 'Description') }] });
      d.quote({ text: t('기억할 만한 문장을 넣으세요', 'Add a memorable quotation'), by: t('— 인물 이름', '— Author') });
      d.closing({ title: t('질문 있나요?', 'Questions?'), sub: t('과제와 다음 시간 예고', 'Homework and next class'), icon: 'question' });
      return d.done();
    },
  },
  {
    id: 'tpl-science-report', cat: 'education', ko: '과학 탐구 보고서', en: 'Science Report', size: '16:9', theme: 'winter',
    descKo: '가설, 실험 방법, 결과 차트와 표, 결론', descEn: 'Hypothesis, method, results chart and table, conclusion',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('과학 탐구 보고서', 'Science Report'), 'winter', { cover: 'corner' });
      d.cover({ kicker: t('탐구 보고서', 'Lab report'), title: t('탐구 주제', 'Research Question'), subtitle: t('이름 · 학년 반 · 날짜', 'Name · Class · Date'), icon: 'flask' });
      d.bullets({ title: t('가설', 'Hypothesis'), items: [t('- 만약 ~라면, ~일 것이다', '- If …, then …'), t('- 그렇게 생각한 이유', '- Why I think so'), t('- 독립 변인 / 종속 변인', '- Independent / dependent variable')], side: { icon: 'question', caption: t('궁금한 점', 'What I wondered') } });
      d.process({ title: t('실험 방법', 'Method'), steps: [{ head: t('준비', 'Prepare'), body: t('재료와 도구', 'Materials and tools') }, { head: t('실험', 'Test'), body: t('조건을 바꾸며 측정', 'Change one variable, measure') }, { head: t('기록', 'Record'), body: t('3번 반복', 'Repeat three times') }, { head: t('분석', 'Analyse'), body: t('평균 계산', 'Average the results') }] });
      d.chartSlide({ title: t('결과', 'Results'), chart: { ...sampleSeries(t), kind: 'line', categories: ['1', '2', '3', '4'] }, points: [t('관찰한 경향', 'Trend you observed'), t('예상과 다른 점', 'Surprises')] });
      d.tableSlide({ title: t('측정 자료', 'Data'), rows: [[t('조건', 'Condition'), t('1회', 'Trial 1'), t('2회', 'Trial 2'), t('3회', 'Trial 3'), t('평균', 'Mean')], ['A', '0.0', '0.0', '0.0', '0.0'], ['B', '0.0', '0.0', '0.0', '0.0'], ['C', '0.0', '0.0', '0.0', '0.0']] });
      d.bullets({ title: t('결론', 'Conclusion'), items: [t('- 가설은 맞았나요?', '- Was the hypothesis supported?'), t('- 오차의 원인', '- Sources of error'), t('- 더 알아보고 싶은 것', '- What to investigate next')] });
      return d.done();
    },
  },
  {
    id: 'tpl-book-report', cat: 'education', ko: '독서 감상문', en: 'Book Report', size: '16:9', theme: 'paper',
    descKo: '책 정보, 줄거리, 인상 깊은 문장, 좋았던 점과 아쉬운 점', descEn: 'Book facts, plot, a favourite quote, likes and dislikes',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('독서 감상문', 'Book Report'), 'paper', { cover: 'band', style: 'plain' });
      d.cover({ kicker: t('독서 감상문', 'Book report'), title: t('책 제목', 'Book Title'), subtitle: t('지은이 · 발표자 이름', 'Author · Your name'), icon: 'book' });
      d.cards({ title: t('책 정보', 'About the book'), items: [{ icon: 'pencil', head: t('지은이', 'Author'), body: t('작가 소개 한 줄', 'One line about the author') }, { icon: 'bookmark', head: t('장르', 'Genre'), body: t('소설, 과학, 역사…', 'Novel, science, history…') }, { icon: 'calendar', head: t('출판', 'Published'), body: t('출판사 · 연도', 'Publisher · Year') }] });
      d.bullets({ title: t('줄거리', 'Plot'), items: [t('- 처음: 배경과 인물', '- Beginning: setting and characters'), t('- 가운데: 사건과 갈등', '- Middle: events and conflict'), t('- 끝: 해결과 결말', '- End: resolution')] });
      d.quote({ text: t('가장 인상 깊었던 문장을 옮겨 적으세요', 'Copy the sentence that moved you most'), by: t('— 쪽 번호', '— page number') });
      d.compare({ title: t('나의 생각', 'My thoughts'), left: { head: t('좋았던 점', 'What I liked'), items: [t('이유와 함께', 'With reasons')] }, right: { head: t('아쉬운 점', 'What I missed'), items: [t('이유와 함께', 'With reasons')] } });
      d.closing({ title: t('추천합니다', 'I recommend it'), sub: t('이런 친구에게 권하고 싶어요', 'Who should read it'), icon: 'thumbs-up' });
      return d.done();
    },
  },
  {
    id: 'tpl-quiz', cat: 'education', ko: '퀴즈', en: 'Quiz', size: '16:9', theme: 'kids',
    descKo: '4지선다 문제와 정답 공개 (변형 전환)', descEn: 'Multiple-choice questions with a transform answer reveal',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('퀴즈', 'Quiz'), 'kids', { cover: 'center', animate: true });
      d.cover({ kicker: t('퀴즈 시간', 'Quiz time'), title: t('퀴즈 제목', 'Quiz Title'), subtitle: t('문제 수 · 제한 시간', 'Questions · Time limit'), icon: 'question' });
      for (let i = 1; i <= 3; i++) d.quiz({ num: i, q: t(`${i}번 문제를 입력하세요`, `Type question ${i} here`), options: [t('보기 1', 'Choice 1'), t('보기 2', 'Choice 2'), t('보기 3', 'Choice 3'), t('보기 4', 'Choice 4')], answer: (i + 1) % 4, explain: t('정답 해설을 적으세요', 'Explain the answer here') });
      d.closing({ title: t('수고했어요!', 'Well done!'), sub: t('점수를 세어 보세요', 'Count your score'), icon: 'trophy' });
      return d.done();
    },
  },
  // ───────────────────────── personal ─────────────────────────
  {
    id: 'tpl-resume', cat: 'personal', ko: '이력서·포트폴리오', en: 'Resume & Portfolio', size: '16:9', theme: 'minimal',
    descKo: '자기소개, 경력 타임라인, 역량, 대표 프로젝트, 연락처', descEn: 'Profile, career timeline, skills, projects and contact',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('포트폴리오', 'Portfolio'), 'minimal', { cover: 'corner', style: 'side' });
      d.cover({ kicker: t('포트폴리오', 'Portfolio'), title: t('이름', 'Your Name'), subtitle: t('직무 · 한 줄 소개', 'Role · One-line intro'), icon: 'user' });
      d.bullets({ title: t('자기소개', 'About me'), items: [t('- 나를 설명하는 세 단어', '- Three words that describe me'), t('- 가장 자신 있는 일', '- What I do best'), t('- 일하는 방식', '- How I work')], side: { stat: '0+', label: t('경력 연수', 'Years of experience') } });
      d.timeline({ title: t('경력', 'Experience'), events: [{ date: '20XX', head: t('학교 · 전공', 'School · Major') }, { date: '20XX', head: t('회사 · 직무', 'Company · Role') }, { date: '20XX', head: t('회사 · 직무', 'Company · Role') }, { date: t('현재', 'Now'), head: t('회사 · 직무', 'Company · Role') }] });
      d.cards({ title: t('역량', 'Skills'), items: [{ icon: 'code', head: t('기술', 'Technical'), body: t('도구와 언어', 'Tools and languages') }, { icon: 'palette', head: t('디자인', 'Design'), body: t('강점', 'Strengths') }, { icon: 'team', head: t('협업', 'Teamwork'), body: t('사례', 'Examples') }, { icon: 'globe', head: t('언어', 'Languages'), body: t('수준', 'Level') }] });
      d.photo({ layout: 'trio', title: t('대표 프로젝트', 'Selected work'), caption: [t('프로젝트 1 — 역할과 성과', 'Project 1 — role and result'), t('프로젝트 2 — 역할과 성과', 'Project 2 — role and result'), t('프로젝트 3 — 역할과 성과', 'Project 3 — role and result')] });
      d.closing({ title: t('함께 일해요', "Let's work together"), sub: t('이메일 · 전화', 'Email · Phone'), contact: t('웹사이트 · 깃허브 · 링크드인', 'Website · GitHub · LinkedIn'), icon: 'mail' });
      return d.done();
    },
  },
  {
    id: 'tpl-travel-journal', cat: 'personal', ko: '여행 일지', en: 'Travel Journal', size: '16:9', theme: 'summer',
    descKo: '여행지 소개, 사진 페이지, 일정 타임라인, 여행 팁', descEn: 'Destination, photo pages, itinerary timeline and tips',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('여행 일지', 'Travel Journal'), 'summer', { cover: 'band', transition: trans('dissolve') });
      d.cover({ kicker: t('여행 일지', 'Travel journal'), title: t('여행지 이름', 'Destination'), subtitle: t('기간 · 함께한 사람', 'Dates · Travel buddies'), icon: 'plane' });
      d.photo({ layout: 'left', title: t('첫째 날', 'Day 1'), caption: t('어디에 갔고 무엇을 느꼈는지 적어 보세요.', 'Where you went and how it felt.') });
      d.photo({ layout: 'trio', title: t('기억에 남는 장면', 'Favourite moments'), caption: [t('장소', 'Place'), t('음식', 'Food'), t('사람', 'People')] });
      d.timeline({ title: t('일정', 'Itinerary'), events: [{ date: t('1일', 'Day 1'), head: t('도착 · 숙소', 'Arrive · Check in') }, { date: t('2일', 'Day 2'), head: t('명소 탐방', 'Sightseeing') }, { date: t('3일', 'Day 3'), head: t('자유 시간', 'Free day') }, { date: t('4일', 'Day 4'), head: t('귀가', 'Fly home') }] });
      d.bullets({ title: t('여행 팁', 'Tips'), items: [t('- 교통', '- Getting around'), t('- 맛집', '- Where to eat'), t('- 준비물', '- What to pack')], side: { icon: 'suitcase', caption: t('다음 여행지는?', 'Where next?') } });
      return d.done();
    },
  },
  {
    id: 'tpl-family-album', cat: 'personal', ko: '가족 앨범', en: 'Family Album', size: '16:9', theme: 'blush',
    descKo: '전체 화면 사진, 사진 세 장, 가족의 한마디', descEn: 'Full-bleed photos, photo trios and family quotes',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('가족 앨범', 'Family Album'), 'blush', { cover: 'center', transition: trans('fade', { dur: 1.2 }) });
      d.cover({ kicker: t('우리 가족', 'Our family'), title: t('앨범 제목', 'Album Title'), subtitle: t('연도 · 가족 이름', 'Year · Family name'), icon: 'heart' });
      d.photo({ layout: 'full', title: t('사진 제목', 'Photo title'), caption: t('날짜와 장소', 'Date and place') });
      d.photo({ layout: 'trio', title: t('함께한 순간', 'Moments together'), caption: [t('봄', 'Spring'), t('여름', 'Summer'), t('가을', 'Autumn')] });
      d.photo({ layout: 'left', title: t('특별한 날', 'A special day'), caption: t('그날의 이야기를 적어 보세요.', 'Write the story of that day.') });
      d.quote({ text: t('가족에게 하고 싶은 말', 'A message to the family'), by: t('— 이름', '— Name') });
      d.closing({ title: t('사랑해요', 'Love you all'), sub: t('다음 해에도 함께', 'Together next year too'), icon: 'home' });
      return d.done();
    },
  },
  {
    id: 'tpl-recipe', cat: 'personal', ko: '레시피', en: 'Recipe', size: '16:9', theme: 'autumn',
    descKo: '요리 정보, 재료 목록, 조리 순서, 요리 팁', descEn: 'Dish facts, ingredients, steps and cooking tips',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('레시피', 'Recipe'), 'autumn', { cover: 'split' });
      d.cover({ kicker: t('레시피', 'Recipe'), title: t('요리 이름', 'Dish Name'), subtitle: t('한 줄 소개', 'One-line description'), icon: 'utensils' });
      d.kpis({ title: t('요리 정보', 'At a glance'), items: [{ value: t('00분', '00 min'), label: t('조리 시간', 'Cook time'), icon: 'clock' }, { value: t('0인분', '0 servings'), label: t('분량', 'Serves'), icon: 'users' }, { value: t('쉬움', 'Easy'), label: t('난이도', 'Difficulty'), icon: 'star' }] });
      d.bullets({ title: t('재료', 'Ingredients'), items: [t('- 재료 1 — 분량', '- Ingredient 1 — amount'), t('- 재료 2 — 분량', '- Ingredient 2 — amount'), t('- 재료 3 — 분량', '- Ingredient 3 — amount'), t('- 양념 — 분량', '- Seasoning — amount')], side: { icon: 'cart', caption: t('장보기 목록', 'Shopping list') } });
      d.process({ title: t('만드는 법', 'Method'), steps: [{ head: t('손질', 'Prep'), body: t('재료 손질', 'Wash and cut') }, { head: t('익히기', 'Cook'), body: t('불 세기와 시간', 'Heat and time') }, { head: t('간 맞추기', 'Season'), body: t('맛 보며 조절', 'Taste and adjust') }, { head: t('담기', 'Serve'), body: t('그릇과 장식', 'Plate and garnish') }] });
      d.bullets({ title: t('요리 팁', 'Tips'), items: [t('- 더 맛있게 만드는 비결', '- The secret to make it better'), t('- 바꿔 쓸 수 있는 재료', '- Substitutions'), t('- 보관 방법', '- How to store')] });
      return d.done();
    },
  },
  {
    id: 'tpl-personal-goals', cat: 'personal', ko: '올해의 목표', en: 'Personal Goals', size: '16:9', theme: 'lavender',
    descKo: '분야별 목표, 분기 계획, 진행률 차트, 습관 목록', descEn: 'Goal areas, quarterly plan, progress chart and habits',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('올해의 목표', 'Personal Goals'), 'lavender', { cover: 'corner', style: 'side' });
      d.cover({ kicker: t('20XX 목표', '20XX goals'), title: t('올해의 나', 'My Year Ahead'), subtitle: t('한 단어로 정한 올해의 주제', 'My word of the year'), icon: 'target' });
      d.cards({ title: t('목표 분야', 'Goal areas'), items: [{ icon: 'heart-pulse', head: t('건강', 'Health'), body: t('측정 가능한 목표', 'A measurable goal') }, { icon: 'book', head: t('배움', 'Learning'), body: t('측정 가능한 목표', 'A measurable goal') }, { icon: 'wallet', head: t('재정', 'Money'), body: t('측정 가능한 목표', 'A measurable goal') }] });
      d.timeline({ title: t('분기별 계획', 'Quarterly plan'), events: [{ date: t('1분기', 'Q1'), head: t('시작하기', 'Start') }, { date: t('2분기', 'Q2'), head: t('습관 만들기', 'Build habits') }, { date: t('3분기', 'Q3'), head: t('점검하기', 'Review') }, { date: t('4분기', 'Q4'), head: t('마무리', 'Finish strong') }] });
      d.chartSlide({ title: t('진행률', 'Progress'), chart: { kind: 'bar', categories: [t('건강', 'Health'), t('배움', 'Learning'), t('재정', 'Money')], series: [{ name: t('달성률 %', 'Done %'), values: [25, 50, 75] }], legend: 'none', labels: true }, points: [t('매달 숫자를 고치세요', 'Update the numbers monthly')] });
      d.bullets({ title: t('매일의 습관', 'Daily habits'), items: [t('- 아침 습관', '- Morning habit'), t('- 저녁 습관', '- Evening habit'), t('- 주간 점검', '- Weekly review')] });
      return d.done();
    },
  },
  // ───────────────────────── posters ─────────────────────────
  {
    id: 'tpl-event-poster', cat: 'poster', ko: '행사 포스터 (세로)', en: 'Event Poster (Portrait)', size: 'poster-portrait', theme: 'gradient-dusk',
    descKo: '큰 제목, 행사 그림, 날짜·시간·장소, 참가 신청 버튼', descEn: 'Huge headline, artwork, date/time/place and a call to action',
    build(lang) {
      const t = tr(lang), d = new Deck({ title: t('행사 포스터', 'Event Poster'), theme: 'gradient-dusk', size: 'poster-portrait', lang });
      posterEvent(d, { kicker: t('행사 종류', 'EVENT TYPE'), title: t('행사 이름을\n크게 쓰세요', 'Your Event\nHeadline'), sub: t('행사를 소개하는 한두 줄의 문장', 'One or two lines that describe the event'), info: [['calendar', t('날짜', 'Date')], ['clock', t('시간', 'Time')], ['map-pin', t('장소', 'Place')]], org: t('주최 · 후원 · 문의', 'Host · Sponsors · Contact'), cta: t('지금 신청', 'Register now') });
      return d.done();
    },
  },
  {
    id: 'tpl-sale-poster', cat: 'poster', ko: '할인 포스터 (가로)', en: 'Sale Poster (Landscape)', size: 'poster-landscape', theme: 'sunset',
    descKo: '할인율 배지, 상품 4개, 기간과 장소', descEn: 'Discount burst, four products, period and place',
    build(lang) {
      const t = tr(lang), d = new Deck({ title: t('할인 포스터', 'Sale Poster'), theme: 'sunset', size: 'poster-landscape', lang });
      posterSale(d, { kicker: t('행사 이름', 'SALE NAME'), big: '00%', bigSub: 'SALE', title: t('할인 문구를 쓰세요', 'Write your sale headline'), items: [1, 2, 3, 4].map((i) => ({ name: t(`상품 ${i}`, `Product ${i}`), was: t('정가 00,000원', 'Was $00'), price: t('00,000원', '$00'), icon: ['bag', 'gift', 'tag', 'cart'][i - 1] })), period: t('기간\nMM.DD – MM.DD', 'Period\nMM/DD – MM/DD'), place: t('매장 이름 · 주소 · 온라인 몰', 'Store · Address · Online shop'), cta: t('쇼핑하기', 'Shop now') });
      return d.done();
    },
  },
  {
    id: 'tpl-conference-poster', cat: 'poster', ko: '학술 포스터 (A3 세로)', en: 'Conference Poster (A3)', size: 'a3-portrait', theme: 'basic-white',
    descKo: '서론·방법·결과·비교·결론·참고문헌 구성의 연구 포스터', descEn: 'Academic poster: introduction, methods, results, comparison, conclusion, references',
    build(lang) {
      const t = tr(lang), d = new Deck({ title: t('학술 포스터', 'Conference Poster'), theme: 'basic-white', size: 'a3-portrait', lang });
      posterAcademic(d, {
        title: t('연구 제목을 두 줄 이내로 쓰세요', 'Write your research title in two lines or less'), authors: t('저자 1, 저자 2, 저자 3', 'Author 1, Author 2, Author 3'), affil: t('소속 기관 · 학과', 'Institution · Department'),
        intro: t('연구의 배경과 문제, 연구 질문을 간결하게 적습니다. 왜 이 연구가 중요한지 한 문단으로 설명하세요.', 'State the background, the problem and your research question. Explain in one paragraph why it matters.'),
        methods: [t('자료 수집', 'Collect'), t('처리', 'Process'), t('분석', 'Analyse')], methodsText: t('참가자, 재료, 절차, 분석 방법을 적습니다. 다른 사람이 따라 할 수 있을 만큼 구체적으로 쓰세요.', 'Describe participants, materials, procedure and analysis — clearly enough to be repeated.'),
        chart: { kind: 'column', categories: ['A', 'B', 'C', 'D'], series: [{ name: t('조건 1', 'Condition 1'), values: [12, 19, 15, 23] }, { name: t('조건 2', 'Condition 2'), values: [9, 14, 18, 16] }], legend: 'bottom' },
        results: t('그래프가 보여 주는 핵심 결과를 한두 문장으로 요약하세요.', 'Summarise the key result shown in the chart in one or two sentences.'),
        table: [[t('항목', 'Measure'), t('조건 1', 'Cond. 1'), t('조건 2', 'Cond. 2')], [t('평균', 'Mean'), '0.0', '0.0'], [t('표준편차', 'SD'), '0.0', '0.0'], ['p', '0.00', '0.00']],
        conclusion: [t('핵심 발견 1', 'Key finding 1'), t('핵심 발견 2', 'Key finding 2'), t('한계와 향후 연구', 'Limitations and future work')],
        refs: [t('[1] 저자. (연도). 제목. 학술지.', '[1] Author. (Year). Title. Journal.'), t('[2] 저자. (연도). 제목. 학술지.', '[2] Author. (Year). Title. Journal.')], contact: t('연락처: 이메일 주소', 'Contact: email address'),
      });
      return d.done();
    },
  },
  {
    id: 'tpl-concert-poster', cat: 'poster', ko: '공연 포스터 (세로)', en: 'Concert Poster (Portrait)', size: 'poster-portrait', theme: 'neon',
    descKo: '어두운 배경의 공연 포스터: 출연진, 날짜 배지, 예매 버튼', descEn: 'Dark concert poster: line-up, date badge and tickets button',
    build(lang) {
      const t = tr(lang), d = new Deck({ title: t('공연 포스터', 'Concert Poster'), theme: 'neon', size: 'poster-portrait', lang });
      posterConcert(d, { kicker: t('공연 장르', 'Live music'), title: t('공연\n이름', 'Concert\nName'), sub: t('공연을 소개하는 한 줄', 'A one-line teaser'), lineup: [t('출연자 1', 'Artist 1'), t('출연자 2', 'Artist 2'), t('출연자 3', 'Artist 3')], date: 'MM.DD', time: t('시간 · 오후 0시', 'Time · 0 PM'), venue: t('공연장 이름', 'Venue name'), price: t('입장료 · 예매처', 'Price · Box office'), cta: t('예매하기', 'Tickets') });
      return d.done();
    },
  },
  {
    id: 'tpl-campaign-poster', cat: 'poster', ko: '캠페인 포스터 (가로)', en: 'Campaign Poster (Landscape)', size: 'poster-landscape', theme: 'fresh',
    descKo: '큰 아이콘, 표어, 숫자로 보는 사실 3개, 행동 촉구', descEn: 'Big icon, slogan, three facts and a call to action',
    build(lang) {
      const t = tr(lang), d = new Deck({ title: t('캠페인 포스터', 'Campaign Poster'), theme: 'fresh', size: 'poster-landscape', lang });
      posterCampaign(d, { kicker: t('캠페인 이름', 'Campaign name'), slogan: t('짧고 강한\n표어를 쓰세요', 'A Short,\nBold Slogan'), sub: t('왜 참여해야 하는지 한두 문장으로 설명합니다.', 'Explain in one or two sentences why people should join.'), icon: 'recycle', facts: [{ value: '00%', label: t('사실 1', 'Fact 1') }, { value: '0,000', label: t('사실 2', 'Fact 2') }, { value: t('0배', '0×'), label: t('사실 3', 'Fact 3') }], cta: t('함께해요', 'Join us'), org: t('주최 기관 · 웹사이트', 'Organiser · Website') });
      return d.done();
    },
  },
  // ───────────────────────── cards ─────────────────────────
  {
    id: 'tpl-newyear-card', cat: 'card', ko: '연하장', en: 'New Year Card', size: 'card-landscape', theme: 'hanji',
    descKo: '해돋이와 산을 그린 연하장 (앞면 + 안쪽 인사말)', descEn: 'New Year greeting card with sunrise and mountains (front + inside)',
    build(lang) {
      const t = tr(lang), d = new Deck({ title: t('연하장', 'New Year Card'), theme: 'hanji', size: 'card-landscape', lang });
      cardNewYear(d, { greet: t('새해 복\n많이 받으세요', 'Happy\nNew Year'), sub: t('받는 분 이름을 넣으세요', 'Add the recipient’s name'), year: '20XX', message: [t('받는 분께 전하는 새해 인사를 적으세요.', 'Write your New Year wishes here.'), t('지난 한 해 고마웠던 일을 함께 적으면 좋아요.', 'Mention something you were thankful for last year.')], from: t('보내는 사람 드림', 'With love, your name') });
      return d.done();
    },
  },
  {
    id: 'tpl-birthday-card', cat: 'card', ko: '생일 카드', en: 'Birthday Card', size: 'card-portrait', theme: 'candy',
    descKo: '풍선·케이크·색종이 장식의 세로 생일 카드', descEn: 'Portrait birthday card with balloons, cake and confetti',
    build(lang) {
      const t = tr(lang), d = new Deck({ title: t('생일 카드', 'Birthday Card'), theme: 'candy', size: 'card-portrait', lang });
      cardBirthday(d, { title: t('생일\n축하해!', 'Happy\nBirthday!'), name: t('받는 사람 이름', 'Recipient name'), sub: t('특별한 하루 되길', 'Have a wonderful day'), message: [t('축하 메시지를 적으세요.', 'Write your birthday message here.'), t('함께한 추억을 한 가지 떠올려 보세요.', 'Recall one favourite memory together.')], from: t('보내는 사람', 'From') });
      return d.done();
    },
  },
  {
    id: 'tpl-wedding-invitation', cat: 'card', ko: '청첩장', en: 'Wedding Invitation', size: 'card-portrait', theme: 'blush',
    descKo: '두 사람의 이름, 일시와 장소, 약도와 회신 안내', descEn: 'Names, date and venue, a map sketch and RSVP',
    build(lang) {
      const t = tr(lang), d = new Deck({ title: t('청첩장', 'Wedding Invitation'), theme: 'blush', size: 'card-portrait', lang });
      cardWedding(d, { kicker: t('결혼합니다', 'We are getting married'), names: [t('신랑 이름', 'Name One'), t('신부 이름', 'Name Two')], date: t('20XX년 MM월 DD일 토요일', 'Saturday, Month DD, 20XX'), time: t('오후 0시', 'at 0 PM'), venue: t('예식장 이름', 'Venue name'), address: t('주소', 'Address'), message: [t('초대의 글을 적으세요.', 'Write your invitation message.'), t('두 사람의 앞날을 축복해 주세요.', 'Please come and celebrate with us.')], map: t('가까운 역', 'Nearest station'), rsvp: t('참석 여부 회신: 연락처', 'RSVP: contact details') });
      return d.done();
    },
  },
  {
    id: 'tpl-thankyou-card', cat: 'card', ko: '감사 카드 (엽서)', en: 'Thank-You Card (Postcard)', size: 'postcard', theme: 'mint',
    descKo: '꽃다발 그림과 메시지·주소 칸이 있는 엽서', descEn: 'Postcard with a bouquet, message area and address lines',
    build(lang) {
      const t = tr(lang), d = new Deck({ title: t('감사 카드', 'Thank-You Card'), theme: 'mint', size: 'postcard', lang });
      cardThanks(d, { title: t('고맙습니다', 'Thank\nyou'), sub: t('마음을 담아', 'From the heart'), message: [t('감사한 이유를 구체적으로 적어 보세요.', 'Say exactly what you are grateful for.'), t('앞으로의 바람을 덧붙이세요.', 'Add a wish for the future.')], from: t('보내는 사람', 'From'), to: [t('받는 사람', 'To'), t('주소', 'Address'), t('우편번호', 'Postcode')] });
      return d.done();
    },
  },
  {
    id: 'tpl-christmas-card', cat: 'card', ko: '크리스마스 카드', en: 'Christmas Card', size: 'card-landscape', theme: 'christmas',
    descKo: '트리와 눈송이 장식의 카드 (앞면 + 안쪽 메시지)', descEn: 'Tree and snowflakes card (front + inside message)',
    build(lang) {
      const t = tr(lang), d = new Deck({ title: t('크리스마스 카드', 'Christmas Card'), theme: 'christmas', size: 'card-landscape', lang });
      cardChristmas(d, { title: t('메리\n크리스마스', 'Merry\nChristmas'), sub: t('받는 분 이름', 'Recipient name'), year: '20XX', message: [t('크리스마스 인사를 적으세요.', 'Write your Christmas greeting here.'), t('새해 소망도 함께 전해 보세요.', 'Add a wish for the new year.')], from: t('보내는 사람', 'From') });
      return d.done();
    },
  },
  // ───────────────────────── letters & documents ─────────────────────────
  {
    id: 'tpl-formal-letter', cat: 'letter', ko: '공식 서한', en: 'Formal Letter', size: 'a4-portrait', theme: 'classic',
    descKo: '레터헤드, 수신인, 제목, 본문, 서명란이 있는 A4 서한', descEn: 'A4 letter with letterhead, recipient, subject, body and signature',
    build(lang) {
      const t = tr(lang), d = new Deck({ title: t('공식 서한', 'Formal Letter'), theme: 'classic', size: 'a4-portrait', lang });
      letterPage(d, { variant: 'rule', logo: 'building', org: t('기관 이름', 'Organisation Name'), orgSub: t('주소 · 전화 · 이메일 · 웹사이트', 'Address · Phone · Email · Website'), date: t('20XX년 MM월 DD일', 'Month DD, 20XX'), to: t('받는 분 이름\n직함 · 기관\n주소', 'Recipient name\nTitle · Organisation\nAddress'), subject: t('제목: 서한의 목적을 한 줄로', 'Subject: the purpose in one line'), salutation: t('○○○ 님께', 'Dear Name,'), body: [t('[첫 문단] 서한을 보내는 목적을 밝히세요.', '[First paragraph] State why you are writing.'), t('[둘째 문단] 필요한 세부 내용과 근거를 적으세요.', '[Second paragraph] Give the details and reasons.'), t('[마지막 문단] 요청하는 일과 기한, 연락 방법을 적으세요.', '[Last paragraph] Say what you ask for, by when, and how to reply.')], closing: t('감사합니다.', 'Yours sincerely,'), sign: t('이름\n직함', 'Name\nTitle'), stamp: t('직인', 'SEAL'), footer: t('기관 이름 · 주소 · 대표 전화', 'Organisation · Address · Main phone') });
      return d.done();
    },
  },
  {
    id: 'tpl-cover-letter', cat: 'letter', ko: '자기소개서 편지', en: 'Cover Letter', size: 'letter-portrait', theme: 'basic-white',
    descKo: '지원자 이름이 크게 들어간 레터 크기 커버 레터', descEn: 'Letter-size cover letter with the applicant’s name as header',
    build(lang) {
      const t = tr(lang), d = new Deck({ title: t('커버 레터', 'Cover Letter'), theme: 'basic-white', size: 'letter-portrait', lang });
      letterPage(d, { variant: 'person', org: t('지원자 이름', 'Your Name'), role: t('지원 직무', 'Position applied for'), orgSub: t('전화번호\n이메일\n포트폴리오 주소', 'Phone\nEmail\nPortfolio URL'), date: t('20XX년 MM월 DD일', 'Month DD, 20XX'), to: t('채용 담당자\n회사 이름\n주소', 'Hiring Manager\nCompany\nAddress'), subject: t('○○ 직무 지원', 'Application for the ○○ role'), salutation: t('채용 담당자님께', 'Dear Hiring Manager,'), body: [t('[지원 동기] 이 회사와 직무에 지원하는 이유', '[Why] Why this company and this role'), t('[역량] 직무와 관련된 경험과 성과 두세 가지', '[Fit] Two or three relevant achievements'), t('[마무리] 면접 기회 요청과 감사 인사', '[Close] Ask for an interview and thank them')], closing: t('감사합니다.', 'Sincerely,'), sign: t('지원자 이름', 'Your Name'), footer: t('첨부: 이력서, 포트폴리오', 'Enclosures: résumé, portfolio') });
      return d.done();
    },
  },
  {
    id: 'tpl-notice', cat: 'letter', ko: '공지문', en: 'Notice', size: 'a4-portrait', theme: 'corporate',
    descKo: '눈에 띄는 머리글, 일시·장소 표, 안내 사항, 기관 직인', descEn: 'Bold header, details table, instructions and organisation seal',
    build(lang) {
      const t = tr(lang), d = new Deck({ title: t('공지문', 'Notice'), theme: 'corporate', size: 'a4-portrait', lang });
      noticePage(d, { kicker: t('공지', 'NOTICE'), title: t('공지 제목을 쓰세요', 'Write the notice title'), icon: 'megaphone', intro: t('무엇을, 왜 알리는지 두세 문장으로 설명하세요.', 'Explain in two or three sentences what you announce and why.'), facts: [[t('일시', 'When'), t('20XX년 MM월 DD일 00:00', 'Month DD, 20XX, 00:00')], [t('장소', 'Where'), t('장소 이름', 'Place')], [t('대상', 'Who'), t('대상', 'Audience')], [t('문의', 'Contact'), t('담당자 · 전화', 'Person · Phone')]], body: [t('안내 사항 1', 'Instruction 1'), t('안내 사항 2', 'Instruction 2'), t('협조 부탁 말씀', 'Thank you for your cooperation')], date: t('20XX년 MM월 DD일', 'Month DD, 20XX'), org: t('기관 이름', 'Organisation Name'), seal: t('직인', 'SEAL') });
      return d.done();
    },
  },
  {
    id: 'tpl-certificate', cat: 'letter', ko: '상장·수료증', en: 'Certificate', size: 'a4', theme: 'navy-executive',
    descKo: '테두리와 인장이 있는 가로 A4 상장', descEn: 'Landscape A4 certificate with border and seal',
    build(lang) {
      const t = tr(lang), d = new Deck({ title: t('상장', 'Certificate'), theme: 'navy-executive', size: 'a4', lang });
      d.doc.master.elements = [];
      certificatePage(d, { title: t('상   장', 'CERTIFICATE'), sub: t('상 이름', 'OF ACHIEVEMENT'), lead: t('위 사람은', 'This is to certify that'), name: t('받는 사람 이름', 'Recipient Name'), body: t('수상 이유를 적으세요. 위와 같이 그 공로를 인정하여 이 상장을 드립니다.', 'has successfully … (write the reason). Presented in recognition of outstanding work.'), date: t('20XX년 MM월 DD일', 'Month DD, 20XX'), signers: [[t('이름', 'Name'), t('직함', 'Title')], [t('이름', 'Name'), t('직함', 'Title')]], seal: t('인증', 'SEAL') });
      return d.done();
    },
  },
  {
    id: 'tpl-newsletter', cat: 'letter', ko: '소식지', en: 'Newsletter', size: 'a4-portrait', theme: 'fresh',
    descKo: '제호, 주요 기사, 기사 상자, 일정 표, 사이드바가 있는 2쪽 소식지', descEn: 'Two-page newsletter: masthead, lead story, boxes, events and sidebar',
    build(lang) {
      const t = tr(lang), d = new Deck({ title: t('소식지', 'Newsletter'), theme: 'fresh', size: 'a4-portrait', lang });
      d.doc.master.elements = [];
      const body = t('기사 본문을 여기에 쓰세요. 누가, 언제, 어디서, 무엇을, 왜, 어떻게 했는지 순서대로 적으면 읽기 쉽습니다. 문단은 짧게 나누고 중요한 숫자는 앞에 두세요.', 'Write the story here. Cover who, what, when, where, why and how. Keep paragraphs short and put the important numbers first.');
      newsletterPages(d, { name: t('소식지 이름', 'Newsletter Name'), issue: t('제00호 · 20XX년 MM월', 'Issue 00 · Month 20XX'), lead: { title: t('이번 호의 주요 기사 제목', 'Headline of the lead story'), body: [body, body] }, articles: [{ title: t('기사 제목 1', 'Story 1'), body, icon: 'star' }, { title: t('기사 제목 2', 'Story 2'), body, icon: 'calendar' }, { title: t('기사 제목 3', 'Story 3'), body: [body, body], icon: 'users' }, { title: t('기사 제목 4', 'Story 4'), body: [body, body], icon: 'lightbulb' }], events: [['MM/DD', t('행사 1', 'Event 1')], ['MM/DD', t('행사 2', 'Event 2')], ['MM/DD', t('행사 3', 'Event 3')], ['MM/DD', t('행사 4', 'Event 4')]], sideTitle: t('알림', 'Notes'), side: [t('짧은 알림 1', 'Short note 1'), t('짧은 알림 2', 'Short note 2'), t('짧은 알림 3', 'Short note 3')], footer: t('발행처 · 연락처 · 웹사이트', 'Publisher · Contact · Website') });
      return d.done();
    },
  },
  // ───────────────────────── events ─────────────────────────
  {
    id: 'tpl-party-invitation', cat: 'event', ko: '파티 초대', en: 'Party Invitation', size: '16:9', theme: 'neon',
    descKo: '초대 표지, 일시·장소, 진행 순서, 참석 회신', descEn: 'Invitation cover, when and where, programme and RSVP',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('파티 초대', 'Party Invitation'), 'neon', { cover: 'center', animate: true, transition: trans('zoom') });
      d.cover({ kicker: t('초대합니다', "You're invited"), title: t('파티 이름', 'Party Name'), subtitle: t('파티를 소개하는 한 줄', 'A one-line teaser'), icon: 'sparkles' });
      d.kpis({ title: t('언제, 어디서', 'When and where'), items: [{ value: 'MM.DD', label: t('날짜', 'Date'), icon: 'calendar' }, { value: '00:00', label: t('시간', 'Time'), icon: 'clock' }, { value: t('장소', 'Place'), label: t('주소', 'Address'), icon: 'map-pin' }] });
      d.timeline({ title: t('진행 순서', 'Programme'), events: [{ date: '00:00', head: t('입장', 'Doors open') }, { date: '00:00', head: t('식사', 'Dinner') }, { date: '00:00', head: t('게임', 'Games') }, { date: '00:00', head: t('마무리', 'Wrap-up') }] });
      d.bullets({ title: t('준비물과 드레스 코드', 'Bring & dress code'), items: [t('- 드레스 코드', '- Dress code'), t('- 가져올 것', '- What to bring'), t('- 주차 안내', '- Parking')], side: { icon: 'gift' } });
      d.closing({ title: t('꼭 와 주세요!', 'See you there!'), sub: t('참석 여부를 알려 주세요', 'Please RSVP'), contact: t('연락처 · 회신 기한', 'Contact · RSVP by'), icon: 'heart' });
      return d.done();
    },
  },
  {
    id: 'tpl-workshop', cat: 'event', ko: '워크숍', en: 'Workshop', size: '16:9', theme: 'mint',
    descKo: '목표, 일정표, 활동 순서, 그룹 활동 안내, 회고', descEn: 'Goals, schedule table, activity flow, group work and retro',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('워크숍', 'Workshop'), 'mint', { cover: 'split', style: 'band' });
      d.cover({ kicker: t('워크숍', 'Workshop'), title: t('워크숍 주제', 'Workshop Topic'), subtitle: t('진행자 · 날짜 · 장소', 'Facilitator · Date · Place'), icon: 'puzzle' });
      d.cards({ title: t('오늘의 목표', 'Goals for today'), items: [{ icon: 'target', head: t('목표 1', 'Goal 1') }, { icon: 'idea', head: t('목표 2', 'Goal 2') }, { icon: 'team', head: t('목표 3', 'Goal 3') }] });
      d.tableSlide({ title: t('일정', 'Schedule'), rows: [[t('시간', 'Time'), t('세션', 'Session'), t('형식', 'Format')], ['09:00', t('여는 말', 'Welcome'), t('전체', 'Plenary')], ['09:30', t('세션 1', 'Session 1'), t('강의', 'Talk')], ['10:30', t('세션 2', 'Session 2'), t('그룹 활동', 'Groups')], ['12:00', t('정리', 'Wrap-up'), t('전체', 'Plenary')]], cols: [1, 2, 1.4] });
      d.process({ title: t('활동 순서', 'Activity flow'), steps: [{ head: t('이해', 'Understand'), body: t('문제 정의', 'Define the problem') }, { head: t('발상', 'Ideate'), body: t('아이디어 내기', 'Generate ideas') }, { head: t('선택', 'Choose'), body: t('투표', 'Vote') }, { head: t('계획', 'Plan'), body: t('다음 단계', 'Next steps') }] });
      d.compare({ title: t('회고', 'Retro'), left: { head: t('좋았던 점', 'Went well'), items: [t('메모', 'Notes')] }, right: { head: t('바꿀 점', 'To change'), items: [t('메모', 'Notes')] } });
      return d.done();
    },
  },
  {
    id: 'tpl-award-ceremony', cat: 'event', ko: '시상식', en: 'Award Ceremony', size: '16:9', theme: 'royal',
    descKo: '시상식 표지, 순서, 부문별 수상자 발표, 축하 마무리', descEn: 'Ceremony cover, order of events, winners by category and finale',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('시상식', 'Award Ceremony'), 'royal', { cover: 'center', animate: true, transition: trans('fade') });
      d.cover({ kicker: t('20XX 시상식', '20XX Awards'), title: t('시상식 이름', 'Awards Night'), subtitle: t('주최 · 날짜', 'Host · Date'), icon: 'trophy' });
      d.agenda({ title: t('진행 순서', 'Order of events'), items: [t('개회사', 'Opening'), t('부문별 시상', 'Awards by category'), t('공로상', 'Lifetime award'), t('축하 공연', 'Performance'), t('폐회', 'Closing')] });
      d.section({ num: '01', title: t('부문 이름', 'Category'), sub: t('부문 소개', 'About this award') });
      d.bigNumber({ value: t('수상자', 'Winner'), label: t('수상자 이름', 'Winner name'), sub: t('수상 이유를 한두 줄로', 'Why they won, in a line or two'), icon: 'medal' });
      d.closing({ title: t('축하합니다!', 'Congratulations!'), sub: t('모든 수상자에게 박수를', 'A round of applause for all winners'), icon: 'sparkles' });
      return d.done();
    },
  },
  {
    id: 'tpl-webinar', cat: 'event', ko: '웨비나', en: 'Webinar', size: '16:9', theme: 'tech-dark',
    descKo: '발표자 소개, 목차, 핵심 내용, 데모, 질의응답', descEn: 'Speakers, agenda, key content, demo and Q&A',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('웨비나', 'Webinar'), 'tech-dark', { cover: 'band', style: 'side', transition: trans('push') });
      d.cover({ kicker: t('온라인 세미나', 'Webinar'), title: t('웨비나 제목', 'Webinar Title'), subtitle: t('날짜 · 시간 · 접속 링크', 'Date · Time · Join link'), icon: 'laptop' });
      d.team({ title: t('발표자', 'Speakers'), people: [{ name: t('이름', 'Name'), role: t('직함', 'Title'), bio: t('소개 한 줄', 'One-line bio') }, { name: t('이름', 'Name'), role: t('직함', 'Title'), bio: t('소개 한 줄', 'One-line bio') }] });
      d.agenda({ title: t('목차', 'Agenda'), items: [t('소개', 'Intro'), t('주제 1', 'Topic 1'), t('주제 2', 'Topic 2'), t('데모', 'Demo'), t('질의응답', 'Q&A')] });
      d.bullets({ title: t('핵심 내용', 'Key ideas'), items: [t('- 아이디어 1', '- Idea 1'), t('- 아이디어 2', '- Idea 2'), t('- 아이디어 3', '- Idea 3')], side: { icon: 'monitor', caption: t('데모 화면', 'Demo screen') } });
      d.closing({ title: t('질문해 주세요', 'Your questions'), sub: t('채팅 창에 질문을 남겨 주세요', 'Type in the chat'), contact: t('자료 링크 · 연락처', 'Slides link · Contact'), icon: 'chat-dots' });
      return d.done();
    },
  },
  {
    id: 'tpl-school-festival', cat: 'event', ko: '학교 축제', en: 'School Festival', size: '16:9', theme: 'candy',
    descKo: '축제 표지, 프로그램 카드, 부스 배치, 시간표, 안내', descEn: 'Festival cover, programme cards, booth map, timetable and notes',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('학교 축제', 'School Festival'), 'candy', { cover: 'corner', animate: true, transition: trans('push') });
      d.cover({ kicker: t('20XX 학교 축제', '20XX School Festival'), title: t('축제 이름', 'Festival Name'), subtitle: t('날짜 · 장소', 'Date · Place'), icon: 'flag' });
      d.cards({ title: t('프로그램', 'Programme'), items: [{ icon: 'music', head: t('공연', 'Shows'), body: t('설명', 'Details') }, { icon: 'utensils', head: t('먹거리', 'Food'), body: t('설명', 'Details') }, { icon: 'palette', head: t('전시', 'Exhibition'), body: t('설명', 'Details') }, { icon: 'trophy', head: t('대회', 'Contests'), body: t('설명', 'Details') }] });
      d.grid({ title: t('부스 배치', 'Booth map'), cols: 3, cells: [1, 2, 3, 4, 5, 6].map((i) => ({ head: t(`부스 ${i}`, `Booth ${i}`), items: [t('반 · 내용', 'Class · Activity')] })) });
      d.tableSlide({ title: t('시간표', 'Timetable'), rows: [[t('시간', 'Time'), t('무대', 'Stage'), t('운동장', 'Field')], ['10:00', t('개막식', 'Opening'), t('체험', 'Activities')], ['12:00', t('공연', 'Shows'), t('먹거리', 'Food')], ['14:00', t('대회', 'Contest'), t('게임', 'Games')], ['16:00', t('폐막', 'Closing'), '—']] });
      d.closing({ title: t('함께 즐겨요!', 'Enjoy!'), sub: t('안전 수칙과 문의', 'Safety rules and help desk'), icon: 'smile' });
      return d.done();
    },
  },
  // ───────────────────────── creative ─────────────────────────
  {
    id: 'tpl-photo-story', cat: 'creative', ko: '사진 이야기', en: 'Photo Story', size: '16:9', theme: 'showroom',
    descKo: '사진 중심의 이야기 구성: 전체 화면, 사진+글, 사진 세 장', descEn: 'Photo-led story: full bleed, photo + text and photo trios',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('사진 이야기', 'Photo Story'), 'showroom', { cover: 'center', animate: true });
      d.cover({ kicker: t('사진 이야기', 'Photo story'), title: t('이야기 제목', 'Story Title'), subtitle: t('사진가 · 장소 · 연도', 'Photographer · Place · Year'), icon: 'camera' });
      d.photo({ layout: 'full', title: t('첫 장면', 'Opening shot'), caption: t('장면을 소개하는 한 줄', 'One line about this scene') });
      d.photo({ layout: 'left', title: t('장면 제목', 'Scene title'), caption: t('사진 뒤의 이야기를 적어 보세요.', 'Tell the story behind the photo.') });
      d.photo({ layout: 'trio', title: t('세 장면', 'Three frames'), caption: [t('캡션', 'Caption'), t('캡션', 'Caption'), t('캡션', 'Caption')] });
      d.photo({ layout: 'full', title: t('마지막 장면', 'Final shot'), caption: t('이야기를 마무리하는 한 줄', 'A closing line') });
      return d.done();
    },
  },
  {
    id: 'tpl-storyboard', cat: 'creative', ko: '스토리보드', en: 'Storyboard', size: '16:9', theme: 'mono',
    descKo: '장면 번호, 샷 종류, 동작·대사 설명이 있는 스토리보드', descEn: 'Storyboard with frame numbers, shot types and action notes',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('스토리보드', 'Storyboard'), 'mono', { cover: 'center', style: 'plain' });
      d.cover({ kicker: t('스토리보드', 'Storyboard'), title: t('영상 제목', 'Video Title'), subtitle: t('길이 · 감독 · 버전', 'Length · Director · Version'), icon: 'film' });
      const f = (n) => ({ shot: t(`샷 종류 (예: 원경)`, 'Shot type (e.g. wide)'), desc: t(`장면 ${n}: 동작, 대사, 소리`, `Scene ${n}: action, dialogue, sound`) });
      d.storyboard({ title: t('1막', 'Act 1'), frames: [f(1), f(2), f(3)], start: 1 });
      d.storyboard({ title: t('2막', 'Act 2'), frames: [f(4), f(5), f(6)], start: 4 });
      d.storyboard({ title: t('3막', 'Act 3'), frames: [f(7), f(8), f(9)], start: 7 });
      return d.done();
    },
  },
  {
    id: 'tpl-mood-board', cat: 'creative', ko: '무드 보드', en: 'Mood Board', size: '16:9', theme: 'terracotta',
    descKo: '대표 이미지, 색상 견본, 키워드, 문구 카드', descEn: 'Key images, colour swatches, keywords and a quote card',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('무드 보드', 'Mood Board'), 'terracotta', { cover: 'split' });
      d.cover({ kicker: t('무드 보드', 'Mood board'), title: t('프로젝트 이름', 'Project Name'), subtitle: t('원하는 분위기를 한 줄로', 'The feeling you want, in one line'), icon: 'palette' });
      d.moodboard({ title: t('분위기', 'Mood'), swatches: ['#c8553d', '#f28f3b', '#ffd5c2', '#588b8b', '#2d3047'], words: [t('키워드 1', 'Keyword 1'), t('키워드 2', 'Keyword 2'), t('키워드 3', 'Keyword 3'), t('키워드 4', 'Keyword 4')], quote: t('“분위기를 표현하는 문장”', '“A line that captures the mood”') });
      d.cards({ title: t('스타일 방향', 'Style direction'), items: [{ icon: 'brush', head: t('색', 'Colour') }, { icon: 'grid', head: t('질감', 'Texture') }, { icon: 'document', head: t('글꼴', 'Type') }] });
      return d.done();
    },
  },
  {
    id: 'tpl-comic-strip', cat: 'creative', ko: '네 컷 만화', en: 'Comic Strip', size: '16:9', theme: 'basic-white',
    descKo: '말풍선과 인물 그림이 있는 네 컷 만화 틀', descEn: 'Four-panel comic with speech balloons and characters',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('네 컷 만화', 'Comic Strip'), 'basic-white', { cover: 'corner' });
      d.cover({ kicker: t('만화', 'Comic'), title: t('만화 제목', 'Comic Title'), subtitle: t('글·그림 작가 이름', 'Story & art by Name'), icon: 'pencil' });
      d.comic({ title: t('세 컷 만화', 'Three-panel strip'), panels: [
        { bg: 'plain', people: [{ x: 0.5 }], say: [{ text: t('시작', 'Set-up') }] },
        { bg: 'plain', people: [{ x: 0.1 }, { x: 0.9, color: 'theme:accent2' }], say: [{ text: t('전개', 'Build-up') }] },
        { bg: 'plain', people: [{ x: 0.5, color: 'theme:accent2' }], say: [{ text: t('반전', 'Twist') }] },
      ] });
      d.comic({ title: t('만화 제목', 'Comic Title'), panels: [
        { bg: 'plain', people: [{ x: 0.3 }], say: [{ text: t('대사 1', 'Line 1') }], caption: t('어느 날…', 'One day…') },
        { bg: 'plain', people: [{ x: 0.1 }, { x: 0.9, color: 'theme:accent2' }], say: [{ text: t('대사 2', 'Line 2') }, { text: t('대사 3', 'Line 3'), right: true }] },
        { bg: 'plain', people: [{ x: 0.5, color: 'theme:accent2', sad: true }], say: [{ text: t('생각', 'Thought'), think: true }] },
        { bg: 'plain', people: [{ x: 0.1 }, { x: 0.9, color: 'theme:accent2' }], say: [{ text: t('마지막 대사', 'Punchline') }], caption: t('끝', 'The end') },
      ] });
      return d.done();
    },
  },
  {
    id: 'tpl-infographic', cat: 'creative', ko: '인포그래픽', en: 'Infographic', size: '9:16', theme: 'summer',
    descKo: '세로형 인포그래픽: 숫자 요약, 차트, 단계, 팁', descEn: 'Tall infographic: stats, chart, steps and a tip',
    build(lang) {
      const t = tr(lang), d = new Deck({ title: t('인포그래픽', 'Infographic'), theme: 'summer', size: '9:16', lang });
      infographic(d, { title: t('인포그래픽 제목', 'Infographic Title'), sub: t('주제를 한 줄로 설명하세요', 'Describe the topic in one line'), stats: [{ value: '00%', label: t('핵심 숫자 1', 'Key number 1'), icon: 'chart-pie' }, { value: '0.0', label: t('핵심 숫자 2', 'Key number 2'), icon: 'trend-up' }, { value: '000', label: t('핵심 숫자 3', 'Key number 3'), icon: 'users' }], chartTitle: t('차트 제목', 'Chart title'), chart: { kind: 'bar', categories: ['A', 'B', 'C', 'D'], series: [{ name: t('값', 'Value'), values: [42, 31, 18, 9] }], legend: 'none', labels: true }, steps: [{ head: t('단계 1', 'Step 1'), body: t('설명', 'Description') }, { head: t('단계 2', 'Step 2'), body: t('설명', 'Description') }, { head: t('단계 3', 'Step 3'), body: t('설명', 'Description') }], tip: t('읽는 사람에게 주는 한 줄 팁', 'A one-line tip for the reader'), source: t('출처: 자료 이름, 연도', 'Source: dataset, year') });
      return d.done();
    },
  },
];
