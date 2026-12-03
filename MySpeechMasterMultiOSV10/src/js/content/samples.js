// Finished example documents (real content, Korean / English). 8 categories × 5 samples,
// same categories as the templates. Each build(lang) returns a new Doc (DOM-free).
import {
  Deck, tr, trans, anim, text, shape, line, icon, chart, group, grad, rgrad, scene, person,
  letterPage, noticePage, certificatePage, newsletterPages,
  posterEvent, posterSale, posterAcademic, posterConcert, posterCampaign,
  cardNewYear, cardBirthday, cardWedding, cardThanks, cardChristmas, infographic,
} from './build.js';

export { TEMPLATE_CATS as SAMPLE_CATS } from './templates.js';

const deck = (lang, title, theme, o = {}) => new Deck({ title, theme, lang, animate: true, autoNotes: true, ...o });

// ── custom slides ──

/** Planets on orbits (solar system lecture). */
function orbitSlide(d, t) {
  const { W, H } = d;
  const cx = 250, cy = H / 2 + 30;
  const els = [
    text(64, 36, W - 128, 70, t('태양계의 행성들', 'The planets of the Solar System'), { size: 34, b: true, heading: true, color: 'theme:title', name: 'Title' }),
    shape('ellipse', cx - 70, cy - 70, 140, 140, { fill: rgrad('#fff7ad', '#f59e0b'), shadow: { color: '#f59e0b88', blur: 30, dx: 0, dy: 0 }, name: 'Sun' }),
  ];
  const planets = [
    [t('수성', 'Mercury'), 14, '#a8a29e'], [t('금성', 'Venus'), 20, '#fcd34d'], [t('지구', 'Earth'), 22, '#38bdf8'], [t('화성', 'Mars'), 16, '#f87171'],
    [t('목성', 'Jupiter'), 52, '#fdba74'], [t('토성', 'Saturn'), 44, '#fde68a'], [t('천왕성', 'Uranus'), 30, '#99f6e4'], [t('해왕성', 'Neptune'), 30, '#818cf8'],
  ];
  const ps = [];
  planets.forEach(([nm, r, c], i) => {
    const R = 120 + i * 112;
    els.push(shape('ellipse', cx - R, cy - R * 0.42, 2 * R, 2 * R * 0.42, { fill: 'none', line: { color: '#ffffff40', width: 1.5 }, bleed: true, name: `Orbit ${i + 1}` }));
    const px = cx + R * 0.94, py = cy - R * 0.42 * 0.34;
    const g = [shape('ellipse', px - r, py - r, 2 * r, 2 * r, { fill: c, name: `Planet ${i + 1}` })];
    if (i === 5) g.push(shape('ellipse', px - r * 1.7, py - r * 0.35, r * 3.4, r * 0.7, { fill: 'none', line: { color: '#fde68a', width: 3 }, rot: -12, name: 'Saturn ring' }));
    g.push(text(px - 60, py + r + 4, 120, 30, nm, { size: 13, b: true, align: 'center', color: '#ffffff', name: `Planet name ${i + 1}` }));
    ps.push(group(g, { name: `Planet group ${i + 1}` }));
  });
  els.push(...ps);
  const s = d.page({ elements: els, notes: t('안쪽 네 행성은 암석형, 바깥쪽 네 행성은 거대 행성입니다. 크기 비율은 실제와 다릅니다.', 'The inner four are rocky planets, the outer four are giants. Sizes are not to scale.'), transition: trans('zoom') });
  ps.forEach((p, i) => s.animations.push(anim(p, 'zoom', { start: i ? 'after' : 'click', dur: 0.3 })));
  return s;
}

/** Fraction pies (math quiz intro). */
function fractionSlide(d, t) {
  const { W } = d;
  const els = d.header(t('분수를 그림으로 보기', 'Seeing fractions'));
  const fr = [[1, 2], [1, 3], [3, 4], [2, 5]];
  const parts = fr.map(([a, b], i) => {
    const x = 90 + i * 290, y = 210;
    return group([
      shape('ellipse', x, y, 220, 220, { fill: '#ffffff', line: { color: 'theme:text', width: 3 }, name: `Whole ${i + 1}` }),
      shape('pie', x, y, 220, 220, { fill: d.acc(i), adj: [0.75, (0.75 + a / b) % 1 || 0.7499], line: { color: 'theme:text', width: 3 }, name: `Part ${i + 1}` }),
      text(x, y + 240, 220, 90, `${a}/${b}`, { size: 44, b: true, align: 'center', color: d.acc(i), heading: true, name: `Fraction ${i + 1}` }),
    ], { name: `Pie ${i + 1}` });
  });
  els.push(...parts);
  els.push(text(90, 600, W - 180, 60, t('색칠한 부분 ÷ 전체 조각 수 = 분수', 'Coloured pieces ÷ all pieces = the fraction'), { max: 24, align: 'center', b: true, name: 'Rule' }));
  const s = d.page({ elements: els, notes: t('피자를 나누어 먹는 상황으로 설명하면 쉽습니다.', 'Use sharing a pizza as the example.'), transition: trans('push') });
  return d.build(s, parts, 'spin');
}

/** Company pitch: big number + transform to a detail view. */
function pitchTransform(d, t) {
  const s = d.bigNumber({ value: '1.2억', label: t('매년 버려지는 배달 용기 (개)', 'takeaway containers thrown away every year'), sub: t('국내 배달 시장 기준 추정치', 'Estimate for the Korean delivery market'), icon: 'recycle', notes: t('숫자를 말하고 잠시 멈추세요.', 'Say the number, then pause.') });
  if (d.lang !== 'ko') s.elements.find((e) => e.name === 'Number').text.paragraphs[0].runs[0].text = '120M';
  d.transform(s, (by, c) => {
    Object.assign(by.Number, { x: 64, y: 60, w: 520, h: 200 });
    by.Number.text.paragraphs[0].align = 'left';
    by.Number.text.paragraphs[0].runs[0].size = 96;
    Object.assign(by.Label, { x: 64, y: 260, w: 520, h: 90 });
    by.Label.text.paragraphs[0].align = 'left';
    by.Label.text.paragraphs[0].runs[0].size = 22;
    Object.assign(by.Detail, { x: 64, y: 350, w: 520, h: 60 });
    by.Detail.text.paragraphs[0].align = 'left';
    Object.assign(by.Glow, { x: 700, y: 120, w: 520, h: 520, opacity: 0.35 });
    Object.assign(by.Icon, { x: 880, y: 300, w: 160, h: 160 });
    c.elements.push(text(64, 440, 560, 200, [t('- 재사용률 3% 미만', '- Under 3% are reused'), t('- 1개 처리 비용 약 80원', '- About ₩80 to dispose of each'), t('- 소비자 72%가 대안을 원함', '- 72% of customers want an alternative')], { max: 22, bullets: true, after: 8, name: 'Facts' }));
  }, { notes: t('같은 숫자가 왼쪽으로 이동하며 근거가 나타납니다 (변형 전환).', 'The number glides left and the facts appear (Transform transition).') });
}

/** Character sheet for the comic sample. */
function characterSheet(d, t) {
  const els = d.header(t('등장인물', 'Characters'));
  const cast = [
    [t('도윤', 'Doyun'), t('월요일이 제일 싫은 회사원', 'An office worker who hates Mondays'), 'theme:accent1', '#111827'],
    [t('나비', 'Nabi'), t('알람 끄기가 취미인 고양이', 'A cat whose hobby is switching off alarms'), '#f59e0b', '#f59e0b'],
    [t('팀장님', 'The boss'), t('늘 정시에 출근하는 사람', 'Always on time, every time'), 'theme:accent3', '#7c2d12'],
  ];
  const parts = cast.map(([nm, desc, c, hair], i) => {
    const x = 100 + i * 380;
    return group([
      shape('roundRect', x - 30, 170, 330, 500, { fill: '#f8fafc', line: { color: '#111827', width: 3 }, adj: [0.06], name: `Card ${i + 1}` }),
      person(x + 75, 210, 110, c, { hair, name: `Figure ${i + 1}` }),
      text(x - 10, 470, 290, 56, nm, { size: 28, b: true, align: 'center', color: 'theme:title', name: `Name ${i + 1}` }),
      text(x - 10, 530, 290, 120, desc, { max: 20, align: 'center', name: `About ${i + 1}` }),
    ], { name: `Character ${i + 1}` });
  });
  els.push(...parts);
  const s = d.page({ elements: els, notes: t('세 인물을 짧게 소개하세요.', 'Introduce the three characters.'), transition: trans('fade') });
  return d.build(s, parts, 'bounce');
}

export const SAMPLES = [
  // ───────────────────────── business ─────────────────────────
  {
    id: 'smp-company-pitch', cat: 'business', ko: '스타트업 투자 피치', en: 'Startup Pitch Deck', size: '16:9', theme: 'aurora',
    descKo: '재사용 용기 플랫폼 그린루프의 10장 투자 발표 (차트·표·변형 전환)', descEn: 'GreenLoop reusable-packaging pitch: 10 slides with charts, table and Transform transitions',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('그린루프 투자 피치', 'GreenLoop Pitch'), 'aurora', { cover: 'split', transition: trans('push') });
      d.cover({ kicker: t('시리즈 A 투자 제안', 'Series A pitch'), title: t('그린루프', 'GreenLoop'), subtitle: t('배달 용기를 버리지 않고 돌려쓰는 도시', 'A city where takeaway boxes come back'), icon: 'recycle', date: t('2026년 12월 · 대표 한지수', 'December 2026 · Jisoo Han, CEO'), notes: t('안녕하세요, 그린루프 대표 한지수입니다. 오늘 3분 동안 배달 용기 문제를 해결하는 방법을 말씀드리겠습니다.', 'Hi, I am Jisoo, CEO of GreenLoop. In three minutes I will show how we fix takeaway waste.') });
      pitchTransform(d, t);
      d.cards({ title: t('해결책: 돌려쓰는 용기', 'Solution: boxes that return'), items: [{ icon: 'phone-mobile', head: t('앱에서 선택', 'Choose in the app'), body: t('주문할 때 재사용 용기를 고르면 보증금 0원', 'Pick a reusable box at checkout — no deposit') }, { icon: 'recycle', head: t('어디서나 반납', 'Return anywhere'), body: t('편의점·지하철역 1,200곳의 반납함', '1,200 drop boxes at stores and stations') }, { icon: 'shield-check', head: t('위생 세척', 'Certified washing'), body: t('7단계 세척과 검사, 추적 QR', '7-step wash, inspection and a tracking QR') }], notes: t('고객은 앱에서 한 번 누르면 끝입니다.', 'For customers it is one tap.') });
      d.kpis({ title: t('시장 규모', 'Market size'), items: [{ value: t('2.1조', '$1.6B'), label: t('국내 배달 용기 시장', 'Korean takeaway packaging'), icon: 'globe' }, { value: t('6,800억', '$520M'), label: t('수도권 유효 시장', 'Seoul metro (serviceable)'), icon: 'map-pin' }, { value: t('420억', '$32M'), label: t('3년 목표 매출', '3-year revenue target'), icon: 'target' }], foot: t('출처: 2025 포장재 산업 보고서, 자체 추정', 'Source: 2025 packaging industry report, our estimates'), notes: t('수도권부터 시작해 전국으로 확장합니다.', 'We start in Seoul and expand nationwide.') });
      d.chartSlide({ title: t('성장 지표', 'Traction'), chart: { kind: 'column', categories: [t('1월', 'Jan'), t('3월', 'Mar'), t('5월', 'May'), t('7월', 'Jul'), t('9월', 'Sep'), t('11월', 'Nov')], series: [{ name: t('월간 회수 용기 (천 개)', 'Boxes returned (k/month)'), values: [12, 26, 48, 81, 130, 196] }, { name: t('제휴 식당 (곳)', 'Partner restaurants'), values: [40, 85, 140, 210, 320, 450] }], legend: 'bottom', labels: false }, points: [t('11개월 만에 회수량 16배', '16× more returns in 11 months'), t('반납률 94%', '94% return rate'), t('식당 이탈률 2% 미만', 'Under 2% restaurant churn')], notes: t('반납률 94%가 핵심입니다.', 'The 94% return rate is the key number.') });
      d.tableSlide({ title: t('경쟁 비교', 'Competition'), rows: [['', t('그린루프', 'GreenLoop'), t('일회용 용기', 'Single-use'), t('보증금 컵', 'Deposit cups')], [t('고객 비용', 'Customer cost'), t('0원', 'Free'), t('0원', 'Free'), t('1,000원 보증금', '₩1,000 deposit')], [t('반납 장소', 'Return points'), '1,200', '—', '300'], [t('용기 종류', 'Container types'), '14', '—', '1'], [t('탄소 감축', 'CO₂ saved'), '−71%', '0%', '−40%']], cols: [1.4, 1, 1, 1], note: t('탄소 감축은 일회용 대비 전 과정 평가 값', 'CO₂ figures are life-cycle estimates versus single-use'), notes: t('보증금이 없다는 점이 가장 큰 차이입니다.', 'No deposit is the biggest difference.') });
      d.team({ title: t('팀', 'Team'), people: [{ name: t('한지수', 'Jisoo Han'), role: t('대표', 'CEO'), bio: t('前 물류 스타트업 운영 총괄, 8년', 'Ex-COO of a logistics start-up, 8 years') }, { name: t('오민재', 'Minjae Oh'), role: t('기술 책임자', 'CTO'), bio: t('IoT 추적 시스템 개발 10년', '10 years building IoT tracking') }, { name: t('박서연', 'Seoyeon Park'), role: t('사업 책임자', 'COO'), bio: t('외식 프랜차이즈 제휴 300건', '300 restaurant partnerships closed') }], notes: t('물류, 기술, 외식 영업 경험이 모두 모였습니다.', 'Logistics, tech and restaurant sales in one team.') });
      d.timeline({ title: t('로드맵', 'Roadmap'), events: [{ date: '2027 Q1', head: t('서울 전역 3,000개 반납함', '3,000 drop boxes across Seoul') }, { date: '2027 Q3', head: t('부산·대구 진출', 'Launch in Busan and Daegu') }, { date: '2028 Q1', head: t('카페 컵 서비스', 'Café cup service') }, { date: '2028 Q4', head: t('흑자 전환', 'Break-even') }], notes: t('투자금은 반납함 확대에 가장 많이 씁니다.', 'Most of the funds go into drop boxes.') });
      d.closing({ title: t('50억 원 투자 요청', 'Raising $4M'), sub: t('반납함 60% · 인력 25% · 마케팅 15%', 'Drop boxes 60% · Team 25% · Marketing 15%'), contact: 'hello@greenloop.example · 02-000-0000', icon: 'handshake', notes: t('감사합니다. 질문 받겠습니다.', 'Thank you — happy to take questions.') });
      return d.done();
    },
  },
  {
    id: 'smp-quarterly-results', cat: 'business', ko: '3분기 실적 보고', en: 'Q3 Results Review', size: '16:9', theme: 'slate',
    descKo: '가상의 가전 회사 3분기 실적: 지표, 추세·지역 차트, 표', descEn: 'Q3 review of a fictional appliance maker: KPIs, trend and regional charts, table',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('3분기 실적 보고', 'Q3 Results Review'), 'slate', { cover: 'band', style: 'side', transition: trans('fade') });
      d.cover({ kicker: t('2026년 3분기', 'Q3 2026'), title: t('한빛전자 3분기 실적', 'Hanbit Electronics Q3 Results'), subtitle: t('경영기획팀 · 2026년 10월 15일', 'Corporate Planning · October 15, 2026'), icon: 'chart-line', notes: t('3분기 실적을 15분 동안 보고드립니다.', 'A 15-minute review of the third quarter.') });
      d.kpis({ title: t('한눈에 보는 3분기', 'Q3 at a glance'), items: [{ value: t('3,420억', '₩342B'), label: t('매출 (+12% 전년비)', 'Revenue (+12% YoY)'), icon: 'money' }, { value: '9.8%', label: t('영업이익률', 'Operating margin'), icon: 'trend-up' }, { value: t('18.4만', '184K'), label: t('신규 고객', 'New customers'), icon: 'users' }, { value: '4.6', label: t('고객 만족도 (5점)', 'CSAT (of 5)'), icon: 'smile' }], foot: t('모든 수치는 잠정치이며 연결 기준입니다.', 'All figures are preliminary and consolidated.'), notes: t('매출과 이익 모두 목표를 넘었습니다.', 'Both revenue and profit beat the plan.') });
      d.chartSlide({ title: t('월별 매출 (억 원)', 'Monthly revenue (₩100M)'), chart: { kind: 'line', categories: [t('1월', 'Jan'), t('2월', 'Feb'), t('3월', 'Mar'), t('4월', 'Apr'), t('5월', 'May'), t('6월', 'Jun'), t('7월', 'Jul'), t('8월', 'Aug'), t('9월', 'Sep')], series: [{ name: '2026', values: [920, 880, 1010, 1040, 1090, 1120, 1080, 1150, 1190] }, { name: '2025', values: [850, 820, 900, 930, 960, 990, 970, 1010, 1060] }], legend: 'bottom' }, points: [t('여름 에어컨 판매 호조', 'Strong summer A/C sales'), t('9월 신제품 효과', 'September launch effect'), t('전년 대비 매달 성장', 'Growth every month YoY')], notes: t('9월은 분기 최고 기록입니다.', 'September was the best month of the quarter.') });
      d.chartSlide({ title: t('지역별 매출 비중', 'Revenue by region'), chart: { kind: 'pie', categories: [t('국내', 'Korea'), t('북미', 'North America'), t('유럽', 'Europe'), t('동남아', 'SE Asia')], series: [{ name: t('비중', 'Share'), values: [46, 24, 18, 12] }], legend: 'right', labels: true }, points: [t('해외 비중 54%로 처음 절반 넘음', 'Overseas over half (54%) for the first time'), t('동남아 +31% 성장', 'SE Asia grew 31%')], notes: t('해외 매출이 처음으로 절반을 넘었습니다.', 'Overseas revenue passed 50% for the first time.') });
      d.tableSlide({ title: t('사업부별 실적 (억 원)', 'Results by division (₩100M)'), rows: [[t('사업부', 'Division'), t('목표', 'Target'), t('실적', 'Actual'), t('달성률', 'vs target')], [t('생활가전', 'Home appliances'), '1,500', '1,610', '107%'], [t('냉난방', 'Climate'), '1,100', '1,240', '113%'], [t('소형가전', 'Small appliances'), '420', '390', '93%'], [t('서비스', 'Services'), '170', '180', '106%'], [t('합계', 'Total'), '3,190', '3,420', '107%']], cols: [1.6, 1, 1, 1], notes: t('소형가전만 목표에 못 미쳤습니다. 원인은 다음 장에서.', 'Only small appliances missed — causes on the next slide.') });
      d.compare({ title: t('잘된 점과 위험 요인', 'Wins and risks'), left: { head: t('잘된 점', 'Wins'), items: [t('에어컨 점유율 1위 탈환', 'No. 1 in air-conditioner share again'), t('물류비 8% 절감', 'Logistics cost down 8%'), t('구독 서비스 가입 2배', 'Subscriptions doubled')] }, right: { head: t('위험 요인', 'Risks'), items: [t('원자재 가격 상승', 'Rising raw-material prices'), t('소형가전 경쟁 심화', 'Fierce small-appliance competition'), t('환율 변동', 'Currency swings')] }, notes: t('위험 요인마다 대응 계획이 있습니다.', 'Each risk has a mitigation plan.') });
      d.closing({ title: t('4분기 목표 3,600억 원', 'Q4 target: ₩360B'), sub: t('연말 성수기 판매와 구독 확대에 집중', 'Focus on holiday sales and subscriptions'), contact: t('문의: 경영기획팀 내선 2140', 'Questions: Corporate Planning, ext. 2140'), icon: 'flag' });
      return d.done();
    },
  },
  {
    id: 'smp-product-launch', cat: 'business', ko: '신제품 출시 발표', en: 'Product Launch Presentation', size: '16:9', theme: 'showroom',
    descKo: '무선 이어폰 출시 발표: 큰 숫자, 기능 카드, 사전 예약 차트', descEn: 'Wireless earbuds launch: big number, feature cards, pre-order chart',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('신제품 출시', 'Product Launch'), 'showroom', { cover: 'center', transition: trans('fadeBlack', { dur: 1 }) });
      d.cover({ kicker: t('새로운 소리', 'Introducing'), title: 'Aero Buds 2', subtitle: t('하루 종일 잊고 지내는 이어폰', 'Earbuds you forget you are wearing'), icon: 'headphones', notes: t('조명을 낮추고 제품 이름을 천천히 말하세요.', 'Lights down; say the name slowly.') });
      d.bigNumber({ value: '4.1g', label: t('한쪽 무게', 'per earbud'), sub: t('동전 한 개보다 가볍습니다', 'Lighter than a coin'), icon: 'sparkles', notes: t('무게를 강조합니다.', 'Stress the weight.') });
      d.cards({ title: t('세 가지 핵심', 'Three things'), items: [{ icon: 'battery', head: t('36시간', '36 hours'), body: t('케이스 포함 재생 시간, 10분 충전에 3시간', 'With the case; 10 min charge = 3 h') }, { icon: 'volume', head: t('적응형 소음 차단', 'Adaptive ANC'), body: t('주변 소리에 따라 초당 200번 조정', 'Adjusts 200 times a second') }, { icon: 'water', head: 'IP57', body: t('땀과 비에도 걱정 없이', 'Sweat and rain proof') }], notes: t('하나씩 클릭하며 소개합니다.', 'Click through one at a time.') });
      d.process({ shape: 'flowChartAlternateProcess', title: t('출시 일정', 'Launch plan'), steps: [{ head: t('공개', 'Reveal'), body: t('12월 3일 온라인 공개', 'Online reveal on Dec 3') }, { head: t('사전 예약', 'Pre-order'), body: t('12월 3–10일, 사은품 증정', 'Dec 3–10 with a gift') }, { head: t('출시', 'Launch'), body: t('12월 12일 전국 매장', 'In stores Dec 12') }, { head: t('해외', 'Global'), body: t('1월 미국·일본', 'US and Japan in January') }], notes: t('사전 예약 혜택을 꼭 언급하세요.', 'Mention the pre-order gift.') });
      d.chartSlide({ title: t('사전 예약 반응 (첫 7일, 천 대)', 'Pre-orders, first 7 days (k units)'), chart: { kind: 'bar', categories: ['Aero Buds 1', 'Aero Buds 2'], series: [{ name: t('사전 예약', 'Pre-orders'), values: [21, 58] }], legend: 'none', labels: true }, points: [t('이전 모델의 2.8배', '2.8× the previous model'), t('구매자 41%가 첫 구매', '41% first-time buyers')], notes: t('예상보다 빠른 반응입니다.', 'Faster than we expected.') });
      d.quote({ text: t('“귀에 꽂은 걸 잊고 잠들었어요.”', '“I fell asleep forgetting they were in.”'), by: t('— 베타 테스터, 직장인 이수진', '— Beta tester Sujin Lee'), notes: t('실제 사용자 후기입니다.', 'A real beta tester quote.') });
      d.closing({ title: t('12월 12일 출시', 'Available Dec 12'), sub: t('199,000원 · 세 가지 색상', '$149 · three colours'), contact: 'aero.example.com', icon: 'headphones' });
      return d.done();
    },
  },
  {
    id: 'smp-team-onboarding', cat: 'business', ko: '신규 입사자 온보딩', en: 'New Hire Onboarding', size: '16:9', theme: 'fresh',
    descKo: '첫날 안내: 팀 소개, 업무 주기(순환도), 도구, 90일 계획', descEn: 'Day-one guide: team, weekly cycle diagram, tools and 90-day plan',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('온보딩', 'Onboarding'), 'fresh', { cover: 'corner', transition: trans('push') });
      d.cover({ kicker: t('환영합니다', 'Welcome aboard'), title: t('디자인팀 첫날 안내', 'Your First Day on the Design Team'), subtitle: t('2026년 12월 입사자를 위한 안내서', 'Guide for the December 2026 cohort'), icon: 'handshake', notes: t('긴장을 풀어 주는 인사로 시작하세요.', 'Start with a relaxed welcome.') });
      d.agenda({ title: t('오늘 할 일', 'Today'), items: [t('팀 소개와 자리 안내', 'Meet the team and your desk'), t('노트북과 계정 설정', 'Laptop and account setup'), t('점심: 팀 환영 식사', 'Lunch: team welcome meal'), t('업무 방식 설명', 'How we work'), t('첫 과제 받기', 'Your first task')], notes: t('하루 일정을 먼저 보여 줍니다.', 'Show the shape of the day first.') });
      d.team({ title: t('함께 일할 사람들', 'Your teammates'), people: [{ name: t('정다은', 'Daeun Jung'), role: t('팀장', 'Team lead'), bio: t('브랜드와 제품 디자인 총괄', 'Leads brand and product design') }, { name: t('김태호', 'Taeho Kim'), role: t('멘토', 'Your mentor'), bio: t('UX 리서치, 매주 1:1', 'UX research, weekly 1:1') }, { name: t('이유나', 'Yuna Lee'), role: t('디자이너', 'Designer'), bio: t('디자인 시스템 담당', 'Owns the design system') }, { name: t('최준', 'Jun Choi'), role: t('개발 파트너', 'Dev partner'), bio: t('프론트엔드 개발', 'Front-end engineering') }], notes: t('멘토는 첫 90일 동안 매주 만납니다.', 'The mentor meets you weekly for 90 days.') });
      d.cycle({ title: t('우리 팀의 한 주', 'Our weekly rhythm'), center: t('한 주', 'Week'), steps: [{ head: t('월: 계획', 'Mon: Plan'), body: t('주간 목표 정하기', 'Set weekly goals') }, { head: t('화–목: 제작', 'Tue–Thu: Make'), body: t('집중 시간 오전 10–12시', 'Focus time 10–12') }, { head: t('금: 리뷰', 'Fri: Review'), body: t('디자인 크리틱', 'Design critique') }, { head: t('금 오후: 회고', 'Fri pm: Retro'), body: t('좋았던 점·바꿀 점', 'Keep / change') }], notes: t('순환도는 클릭할 때마다 한 단계씩 나타납니다.', 'Each click reveals one step of the cycle.') });
      d.grid({ title: t('사용하는 도구', 'Tools we use'), cells: [{ head: t('디자인', 'Design'), items: [t('벡터 디자인 도구', 'Vector design tool'), t('디자인 시스템 라이브러리', 'Design system library')], icon: 'palette' }, { head: t('소통', 'Chat'), items: [t('메신저 #design 채널', 'Messenger #design channel'), t('화상 회의', 'Video calls')], icon: 'chat' }, { head: t('업무 관리', 'Tasks'), items: [t('칸반 보드', 'Kanban board'), t('주간 목표 문서', 'Weekly goals doc')], icon: 'checklist' }, { head: t('자료', 'Docs'), items: [t('팀 위키', 'Team wiki'), t('브랜드 가이드', 'Brand guide')], icon: 'book' }], notes: t('계정은 오늘 오후까지 모두 열립니다.', 'All accounts will be ready this afternoon.') });
      d.timeline({ title: t('첫 90일', 'Your first 90 days'), events: [{ date: t('1주', 'Week 1'), head: t('환경 설정, 제품 둘러보기', 'Setup and product tour') }, { date: t('30일', 'Day 30'), head: t('작은 개선 과제 완료', 'Ship a small improvement') }, { date: t('60일', 'Day 60'), head: t('기능 하나 맡아 디자인', 'Own a feature design') }, { date: t('90일', 'Day 90'), head: t('회고와 목표 설정', 'Review and next goals') }], notes: t('90일 뒤 함께 돌아봅니다.', 'We review together at day 90.') });
      d.closing({ title: t('함께해서 기뻐요!', 'Glad you are here!'), sub: t('궁금한 건 언제든 멘토에게', 'Ask your mentor anything, anytime'), contact: t('#design-onboarding 채널', '#design-onboarding channel'), icon: 'smile' });
      return d.done();
    },
  },
  {
    id: 'smp-esg-report', cat: 'business', ko: 'ESG 지속가능성 보고', en: 'Sustainability Report', size: '16:9', theme: 'forest',
    descKo: '탄소 배출 영역 차트, 전략 피라미드, 목표 표', descEn: 'Emissions area chart, strategy pyramid and targets table',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('지속가능성 보고', 'Sustainability Report'), 'forest', { cover: 'split', style: 'plain', transition: trans('wipe', { dir: 'up' }) });
      d.cover({ kicker: t('2026 지속가능성 보고서', '2026 Sustainability Report'), title: t('2030\n탄소 절반 줄이기', 'Halving Our Carbon by 2030'), subtitle: t('푸른숲 식품 · 이사회 보고', 'Purunsup Foods · Board update'), icon: 'leaf', notes: t('올해 성과와 2030 목표를 보고합니다.', 'This year’s progress toward the 2030 goal.') });
      d.kpis({ title: t('2026년 성과', '2026 highlights'), items: [{ value: '−18%', label: t('탄소 배출 (2022 대비)', 'CO₂ vs 2022'), icon: 'cloud' }, { value: '64%', label: t('재생에너지 비율', 'Renewable power'), icon: 'bolt' }, { value: '91%', label: t('폐기물 재활용률', 'Waste recycled'), icon: 'recycle' }], notes: t('재생에너지 비율이 가장 크게 올랐습니다.', 'Renewables made the biggest jump.') });
      d.chartSlide({ title: t('온실가스 배출량 (천 톤 CO₂e)', 'Emissions (kt CO₂e)'), chart: { kind: 'area', categories: ['2022', '2023', '2024', '2025', '2026', '2030'], series: [{ name: t('공장', 'Plants'), values: [42, 40, 37, 35, 33, 20] }, { name: t('물류', 'Logistics'), values: [18, 18, 17, 15, 14, 10] }, { name: t('사무실', 'Offices'), values: [6, 6, 5, 5, 4, 3] }], stacked: true, legend: 'bottom' }, points: [t('공장 태양광 3곳 가동', 'Solar at three plants'), t('전기 트럭 40대 도입', '40 electric trucks'), t('2030은 목표치', '2030 is the target')], notes: t('2030 막대는 목표입니다.', 'The 2030 values are targets.') });
      d.pyramid({ title: t('전략 구조', 'Strategy'), levels: [{ head: t('비전', 'Vision'), body: t('2040 탄소 중립', 'Net zero by 2040') }, { head: t('목표', 'Goals'), body: t('2030 배출 50% 감축', 'Cut emissions 50% by 2030') }, { head: t('실행', 'Actions'), body: t('재생에너지·전기 물류·포장 혁신', 'Renewables, e-logistics, packaging') }, { head: t('기반', 'Foundation'), body: t('측정·공시·임직원 교육', 'Measure, disclose, train') }], notes: t('피라미드는 아래에서 위로 쌓입니다.', 'Build the pyramid from the bottom up.') });
      d.tableSlide({ title: t('2027 목표', '2027 targets'), rows: [[t('분야', 'Area'), '2026', t('2027 목표', '2027 target'), t('담당', 'Owner')], [t('재생에너지', 'Renewables'), '64%', '75%', t('설비팀', 'Facilities')], [t('전기 트럭', 'E-trucks'), t('40대', '40'), t('90대', '90'), t('물류팀', 'Logistics')], [t('플라스틱 포장', 'Plastic packaging'), t('1,200톤', '1,200 t'), t('900톤', '900 t'), t('구매팀', 'Procurement')], [t('여성 관리자', 'Women managers'), '31%', '35%', t('인사팀', 'HR')]], cols: [1.4, 1, 1, 1], notes: t('사회(S) 지표도 함께 관리합니다.', 'We track social metrics too.') });
      d.closing({ title: t('함께 만드는 푸른 내일', 'A greener tomorrow, together'), sub: t('보고서 전문은 웹사이트에 공개', 'Full report on our website'), contact: 'esg@purunsup.example', icon: 'tree' });
      return d.done();
    },
  },
  // ───────────────────────── education ─────────────────────────
  {
    id: 'smp-photosynthesis', cat: 'education', ko: '광합성 수업', en: 'Photosynthesis Lesson', size: '16:9', theme: 'mint',
    descKo: '과정 도식(다이어그램 그래픽 스타일), 순환도, 실험 차트, 퀴즈', descEn: 'Diagram-style process, cycle, experiment chart and quiz',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('광합성', 'Photosynthesis'), 'mint', { cover: 'split', style: 'side', transition: trans('reveal') });
      d.cover({ kicker: t('중학교 과학 2학년', 'Middle school science'), title: t('식물은 어떻게\n양분을 만들까?', 'How Do Plants Make Food?'), subtitle: t('광합성의 원리와 실험', 'Photosynthesis: idea and experiment'), icon: 'sprout', notes: t('창가의 화분을 보여 주며 시작하세요.', 'Start by pointing at a plant on the windowsill.') });
      d.bullets({ title: t('광합성이란?', 'What is photosynthesis?'), items: [t('- 빛에너지를 이용해 양분(포도당)을 만드는 과정', '- Using light energy to make food (glucose)'), t('- 잎의 엽록체에서 일어남', '- Happens in chloroplasts in leaves'), t('- 재료: 물 + 이산화 탄소', '- Inputs: water + carbon dioxide'), t('- 결과: 포도당 + 산소', '- Outputs: glucose + oxygen')], side: { icon: 'sun', caption: t('6CO₂ + 6H₂O → C₆H₁₂O₆ + 6O₂', '6CO₂ + 6H₂O → C₆H₁₂O₆ + 6O₂') }, notes: t('화학식은 외우기보다 재료와 결과를 짝지어 보게 하세요.', 'Pair inputs with outputs rather than memorising the formula.') });
      d.process({ shape: 'rightArrow', title: t('광합성의 단계', 'Steps of photosynthesis'), steps: [{ head: t('빛 흡수', 'Absorb light'), body: t('엽록소가 빛에너지를 흡수', 'Chlorophyll captures light') }, { head: t('물 분해', 'Split water'), body: t('물이 나뉘며 산소 발생', 'Water splits, oxygen released') }, { head: t('에너지 저장', 'Store energy'), body: t('ATP 같은 에너지 물질 생성', 'Energy carriers like ATP form') }, { head: t('포도당 합성', 'Make glucose'), body: t('이산화 탄소로 포도당 생성', 'CO₂ is built into glucose') }], notes: t('화살표 방향으로 에너지가 흐릅니다.', 'Energy flows in the arrow direction.') });
      d.cycle({ title: t('광합성과 호흡의 순환', 'Photosynthesis–respiration cycle'), center: t('생명의 순환', 'Cycle of life'), steps: [{ head: t('식물의 광합성', 'Plants photosynthesise'), body: t('산소와 포도당 생산', 'Make oxygen and glucose') }, { head: t('동물의 호흡', 'Animals breathe'), body: t('산소를 사용', 'Use the oxygen') }, { head: t('이산화 탄소 배출', 'CO₂ released'), body: t('호흡의 결과', 'Product of respiration') }, { head: t('식물이 다시 흡수', 'Plants take it in'), body: t('순환이 이어짐', 'The cycle continues') }], notes: t('식물도 호흡한다는 점을 덧붙이세요.', 'Add that plants also respire.') });
      d.chartSlide({ title: t('실험: 빛의 세기와 기포 수', 'Experiment: light vs bubbles'), chart: { kind: 'line', categories: ['10cm', '20cm', '30cm', '40cm', '50cm'], series: [{ name: t('1분 동안 기포 수', 'Bubbles per minute'), values: [42, 31, 19, 11, 6] }], legend: 'none', labels: true }, points: [t('전등에서 멀수록 기포 감소', 'Farther lamp → fewer bubbles'), t('빛이 강할수록 광합성 활발', 'More light → more photosynthesis'), t('검정말 사용', 'Using pondweed')], notes: t('기포가 산소라는 것을 확인시킵니다.', 'Confirm the bubbles are oxygen.') });
      d.quiz({ num: 1, q: t('광합성의 결과로 생기는 기체는?', 'Which gas does photosynthesis release?'), options: [t('이산화 탄소', 'Carbon dioxide'), t('산소', 'Oxygen'), t('질소', 'Nitrogen'), t('수소', 'Hydrogen')], answer: 1, explain: t('정답은 산소! 물이 분해되며 산소가 나옵니다.', 'Oxygen! It comes from splitting water.') });
      d.closing({ title: t('오늘의 핵심', 'Key takeaway'), sub: t('빛 + 물 + 이산화 탄소 → 포도당 + 산소', 'Light + water + CO₂ → glucose + oxygen'), contact: t('과제: 집 화분 잎 관찰 일지 쓰기', 'Homework: keep a leaf observation log'), icon: 'leaf' });
      return d.done();
    },
  },
  {
    id: 'smp-solar-system', cat: 'education', ko: '태양계 탐험', en: 'Exploring the Solar System', size: '16:9', theme: 'blueprint',
    descKo: '행성 궤도 그림, 행성 비교 표, 지름 차트, 퀴즈', descEn: 'Orbit illustration, planet table, diameter chart and quiz',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('태양계 탐험', 'Exploring the Solar System'), 'blueprint', { cover: 'center', style: 'plain', transition: trans('zoom') });
      d.cover({ kicker: t('초등 과학 5학년', 'Grade 5 science'), title: t('태양계 탐험', 'Exploring the Solar System'), subtitle: t('태양과 여덟 행성 이야기', 'The Sun and its eight planets'), icon: 'rocket', notes: t('교실 불을 끄고 시작하면 분위기가 좋습니다.', 'Dim the lights for atmosphere.') });
      orbitSlide(d, t);
      d.tableSlide({ title: t('행성 비교', 'Planet facts'), rows: [[t('행성', 'Planet'), t('지름 (지구=1)', 'Diameter (Earth=1)'), t('공전 주기', 'Year length'), t('위성 수', 'Moons')], [t('수성', 'Mercury'), '0.38', t('88일', '88 days'), '0'], [t('지구', 'Earth'), '1', t('365일', '365 days'), '1'], [t('화성', 'Mars'), '0.53', t('687일', '687 days'), '2'], [t('목성', 'Jupiter'), '11.2', t('12년', '12 years'), '95'], [t('토성', 'Saturn'), '9.4', t('29년', '29 years'), '146']], cols: [1, 1.3, 1.2, 0.8], note: t('위성 수는 2024년 기준 확인된 수', 'Moon counts as confirmed in 2024'), notes: t('토성의 위성이 가장 많다는 점이 놀라운 포인트.', 'Saturn having the most moons surprises students.') });
      d.chartSlide({ title: t('행성의 지름 (지구 = 1)', 'Planet diameters (Earth = 1)'), chart: { kind: 'bar', categories: [t('수성', 'Mercury'), t('금성', 'Venus'), t('지구', 'Earth'), t('화성', 'Mars'), t('목성', 'Jupiter'), t('토성', 'Saturn'), t('천왕성', 'Uranus'), t('해왕성', 'Neptune')], series: [{ name: t('지름', 'Diameter'), values: [0.38, 0.95, 1, 0.53, 11.2, 9.4, 4, 3.9] }], legend: 'none', labels: true }, points: [t('목성에 지구 1,300개가 들어감', 'Jupiter could hold 1,300 Earths'), t('가장 작은 행성은 수성', 'Mercury is the smallest')], notes: t('목성과 지구를 비교해 보세요.', 'Compare Jupiter with Earth.') });
      d.cards({ title: t('알아 두면 재미있는 사실', 'Fun facts'), items: [{ icon: 'thermometer', head: t('가장 뜨거운 행성', 'Hottest planet'), body: t('금성 — 두꺼운 대기 때문에 460°C', 'Venus — 460°C under thick clouds') }, { icon: 'wind', head: t('가장 센 바람', 'Strongest winds'), body: t('해왕성 — 시속 2,000km', 'Neptune — 2,000 km/h') }, { icon: 'clock', head: t('가장 짧은 하루', 'Shortest day'), body: t('목성 — 약 10시간', 'Jupiter — about 10 hours') }], notes: t('학생들에게 먼저 맞혀 보게 하세요.', 'Let students guess first.') });
      d.quiz({ num: 1, q: t('태양계에서 가장 큰 행성은?', 'Which is the largest planet?'), options: [t('토성', 'Saturn'), t('지구', 'Earth'), t('목성', 'Jupiter'), t('해왕성', 'Neptune')], answer: 2, explain: t('목성! 지름이 지구의 11배입니다.', 'Jupiter — 11 times wider than Earth.') });
      return d.done();
    },
  },
  {
    id: 'smp-hangul-history', cat: 'education', ko: '한글의 역사', en: 'The Story of Hangul', size: '16:9', theme: 'hanji',
    descKo: '훈민정음 창제 연표, 제자 원리 카드, 인용과 표', descEn: 'Timeline of Hunminjeongeum, design principles, quote and table',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('한글의 역사', 'The Story of Hangul'), 'hanji', { cover: 'band', style: 'plain', transition: trans('fade') });
      d.cover({ kicker: t('한글날 특별 수업', 'Hangul Day lesson'), title: t('한글, 백성을 위한 글자', 'Hangul: Letters for the People'), subtitle: t('훈민정음 창제부터 오늘까지', 'From 1443 to today'), icon: 'pencil', notes: t('한글날(10월 9일)의 의미를 먼저 묻습니다.', 'Ask what Hangul Day (Oct 9) celebrates.') });
      d.timeline({ title: t('한글이 걸어온 길', 'Hangul through time'), events: [{ date: '1443', head: t('세종대왕 훈민정음 창제', 'King Sejong creates the script') }, { date: '1446', head: t('훈민정음 반포', 'Script proclaimed') }, { date: '1894', head: t('공문서에 국문 사용', 'Used in official papers') }, { date: '1933', head: t('맞춤법 통일안', 'Unified spelling rules') }, { date: '1997', head: t('유네스코 세계기록유산', 'UNESCO Memory of the World') }], notes: t('1997년 훈민정음 해례본이 세계기록유산이 되었습니다.', 'The Haerye edition joined UNESCO’s register in 1997.') });
      d.quote({ text: t('“나라의 말이 중국과 달라 문자로 서로 통하지 아니하니…”', '“Our speech differs from China’s and cannot be written with its characters…”'), by: t('— 훈민정음 서문, 1446', '— Preface to Hunminjeongeum, 1446'), notes: t('서문 전체를 함께 읽어 보세요.', 'Read the full preface together.') });
      d.cards({ title: t('글자를 만든 원리', 'How the letters were designed'), items: [{ icon: 'chat', head: t('자음: 발음 기관', 'Consonants: the mouth'), body: t('ㄱ은 혀뿌리가 목구멍을 막는 모양', 'ㄱ shows the tongue root blocking the throat') }, { icon: 'sun', head: t('모음: 하늘·땅·사람', 'Vowels: sky, earth, person'), body: t('·, ㅡ, ㅣ 세 기본자를 합침', 'Built from ·, ㅡ and ㅣ') }, { icon: 'plus', head: t('가획: 획 더하기', 'Add strokes'), body: t('ㄱ → ㅋ 소리가 세지면 획 추가', 'ㄱ → ㅋ: a stroke for a stronger sound') }], notes: t('자음 ㄴ, ㅁ, ㅅ, ㅇ의 모양도 설명하세요.', 'Also explain ㄴ, ㅁ, ㅅ and ㅇ.') });
      d.tableSlide({ title: t('기본 자음과 가획', 'Basic consonants and added strokes'), rows: [[t('기본자', 'Base'), t('가획 1', '+1 stroke'), t('가획 2', '+2 strokes'), t('본뜬 모양', 'Modelled on')], ['ㄱ', 'ㅋ', '—', t('혀뿌리', 'tongue root')], ['ㄴ', 'ㄷ', 'ㅌ', t('혀끝', 'tongue tip')], ['ㅁ', 'ㅂ', 'ㅍ', t('입술', 'lips')], ['ㅅ', 'ㅈ', 'ㅊ', t('이', 'teeth')], ['ㅇ', 'ㆆ', 'ㅎ', t('목구멍', 'throat')]], cols: [1, 1, 1, 1.4], align: ['center', 'center', 'center', 'center'], notes: t('ㆆ은 지금은 쓰지 않는 글자입니다.', 'ㆆ is no longer used today.') });
      d.closing({ title: t('한글은 과학입니다', 'Hangul is a science'), sub: t('24개 글자로 1만 개 넘는 음절', '24 letters, over 10,000 syllables'), contact: t('활동: 내 이름의 자음 원리 찾기', 'Activity: find the design in your name'), icon: 'book-open' });
      return d.done();
    },
  },
  {
    id: 'smp-fractions-quiz', cat: 'education', ko: '분수 퀴즈', en: 'Fractions Quiz', size: '16:9', theme: 'kids',
    descKo: '원 그림으로 보는 분수와 정답 공개 변형 전환 퀴즈 4문제', descEn: 'Fraction pies and four quiz questions with transform reveals',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('분수 퀴즈', 'Fractions Quiz'), 'kids', { cover: 'center' });
      d.cover({ kicker: t('수학 놀이 시간', 'Math game time'), title: t('분수 탐험대', 'Fraction Explorers'), subtitle: t('초등 3학년 · 4문제 도전!', 'Grade 3 · four questions!'), icon: 'puzzle', notes: t('모둠별로 점수를 기록하세요.', 'Keep score by team.') });
      fractionSlide(d, t);
      const qs = [
        [t('피자 8조각 중 3조각을 먹었어요. 먹은 양은?', 'You ate 3 of 8 pizza slices. How much did you eat?'), ['3/5', '8/3', '3/8', '5/8'], 2, t('먹은 조각 3 ÷ 전체 8 = 3/8', '3 eaten out of 8 = 3/8')],
        [t('1/2과 크기가 같은 분수는?', 'Which equals 1/2?'), ['2/4', '1/3', '2/3', '3/5'], 0, t('2/4는 4조각 중 2조각 = 절반', '2/4 is 2 of 4 pieces = a half')],
        [t('가장 큰 분수는?', 'Which is the largest?'), ['1/5', '1/2', '1/4', '1/3'], 1, t('분자가 같으면 분모가 작을수록 큽니다', 'Same top: the smaller bottom wins')],
        [t('1/4 + 2/4 = ?', '1/4 + 2/4 = ?'), ['3/8', '2/4', '3/4', '1/2'], 2, t('분모가 같으면 분자끼리 더해요: 3/4', 'Same bottom: add the tops → 3/4')],
      ];
      qs.forEach(([q, options, answer, explain], i) => d.quiz({ num: i + 1, q, options, answer, explain, notes: t('30초 동안 생각할 시간을 주세요.', 'Give 30 seconds to think.') }));
      d.closing({ title: t('모두 잘했어요!', 'Great job, everyone!'), sub: t('맞힌 개수만큼 별 스티커', 'One star sticker per right answer'), icon: 'star' });
      return d.done();
    },
  },
  {
    id: 'smp-climate-data', cat: 'education', ko: '데이터로 보는 기후 변화', en: 'Climate Change in Data', size: '16:9', theme: 'ocean',
    descKo: '기온·해수면·배출원 차트와 비교 슬라이드', descEn: 'Temperature, sea level and emissions charts plus a comparison',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('기후 변화', 'Climate Change'), 'ocean', { cover: 'corner', style: 'side', transition: trans('cover') });
      d.cover({ kicker: t('고등학교 통합과학', 'High school science'), title: t('데이터로 보는 기후 변화', 'Climate Change in Data'), subtitle: t('그래프를 읽고 원인과 해결책을 생각해 봅시다', 'Read the charts, then think about causes and fixes'), icon: 'earth', notes: t('각 차트에서 학생이 먼저 경향을 말하게 하세요.', 'Let students describe each trend first.') });
      d.chartSlide({ title: t('지구 평균 기온 편차 (°C, 1951–1980 대비)', 'Global temperature anomaly (°C vs 1951–1980)'), chart: { kind: 'line', categories: ['1900', '1920', '1940', '1960', '1980', '2000', '2020'], series: [{ name: t('기온 편차', 'Anomaly'), values: [-0.08, -0.27, 0.12, -0.03, 0.26, 0.39, 1.01] }], legend: 'none', labels: true }, points: [t('120년 동안 약 1.1°C 상승', 'About +1.1°C in 120 years'), t('1980년 이후 상승 가속', 'Faster rise since 1980')], notes: t('출처: NASA GISS 자료를 단순화.', 'Simplified from NASA GISS data.') });
      d.chartSlide({ title: t('배출원별 온실가스 비중', 'Greenhouse gas sources'), chart: { kind: 'doughnut', categories: [t('에너지·전기', 'Energy & power'), t('산업', 'Industry'), t('농업·토지', 'Agriculture & land'), t('수송', 'Transport'), t('건물', 'Buildings')], series: [{ name: t('비중', 'Share'), values: [34, 24, 22, 15, 5] }], legend: 'right', labels: true }, points: [t('에너지 부문이 가장 큼', 'Energy is the biggest share'), t('수송도 15%', 'Transport is 15%')], notes: t('IPCC 2022 보고서 기준 근사치.', 'Approximate, from IPCC 2022.') });
      d.chartSlide({ title: t('해수면 상승 (mm, 1993년 기준)', 'Sea-level rise (mm since 1993)'), chart: { kind: 'area', categories: ['1993', '2000', '2005', '2010', '2015', '2020', '2024'], series: [{ name: t('해수면', 'Sea level'), values: [0, 20, 35, 50, 70, 95, 111] }], legend: 'none' }, points: [t('30년간 약 11cm', 'About 11 cm in 30 years'), t('해안 도시 침수 위험', 'Flood risk for coastal cities')], notes: t('위성 측정 자료입니다.', 'Satellite measurements.') });
      d.compare({ title: t('우리가 할 수 있는 일', 'What we can do'), left: { head: t('개인', 'Individuals'), items: [t('대중교통·자전거 이용', 'Take transit or cycle'), t('전기 아껴 쓰기', 'Save electricity'), t('음식물 쓰레기 줄이기', 'Waste less food')] }, right: { head: t('사회', 'Society'), items: [t('재생에너지 확대', 'More renewable power'), t('탄소 가격제', 'Carbon pricing'), t('건물 단열 기준 강화', 'Better insulation rules')] }, notes: t('모둠별로 실천 계획 한 가지를 정하게 하세요.', 'Each group picks one action.') });
      d.closing({ title: t('1.5°C를 지키자', 'Keep 1.5°C alive'), sub: t('데이터는 행동을 요구합니다', 'The data calls for action'), contact: t('과제: 우리 집 에너지 사용량 조사', 'Homework: audit your home energy use'), icon: 'thermometer' });
      return d.done();
    },
  },
  // ───────────────────────── personal ─────────────────────────
  {
    id: 'smp-portfolio', cat: 'personal', ko: 'UX 디자이너 포트폴리오', en: 'UX Designer Portfolio', size: '16:9', theme: 'mono',
    descKo: '경력 타임라인, 역량 카드, 프로젝트 사진, 성과 지표', descEn: 'Career timeline, skill cards, project frames and results',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('포트폴리오', 'Portfolio'), 'mono', { cover: 'split', style: 'side', transition: trans('push') });
      d.cover({ kicker: t('UX 디자이너', 'UX Designer'), title: t('김하늘', 'Haneul Kim'), subtitle: t('사람의 하루를 조금 더 쉽게 만드는 디자인', 'Design that makes someone’s day a little easier'), icon: 'palette', date: 'haneul.design · 2026', notes: t('30초 자기소개로 시작합니다.', 'Open with a 30-second intro.') });
      d.bullets({ title: t('안녕하세요', 'Hello'), items: [t('- 7년 차 UX 디자이너, 핀테크와 헬스케어 경험', '- UX designer for 7 years in fintech and health'), t('- 사용자 인터뷰 300회 이상 진행', '- Ran 300+ user interviews'), t('- 디자인 시스템 2개 구축', '- Built two design systems'), t('- 접근성(WCAG) 전문', '- Accessibility (WCAG) specialist')], side: { stat: '7', label: t('년의 경력', 'years of experience') } });
      d.timeline({ title: t('경력', 'Experience'), events: [{ date: '2019', head: t('시각디자인 학사', 'BFA, Visual Design') }, { date: '2019', head: t('페이랩 · 주니어 디자이너', 'PayLab · Junior designer') }, { date: '2022', head: t('메디온 · 프로덕트 디자이너', 'Medion · Product designer') }, { date: '2025', head: t('메디온 · 디자인 리드', 'Medion · Design lead') }] });
      d.cards({ title: t('역량', 'Skills'), items: [{ icon: 'search', head: t('리서치', 'Research'), body: t('인터뷰, 사용성 테스트, 설문', 'Interviews, usability tests, surveys') }, { icon: 'layers', head: t('인터랙션', 'Interaction'), body: t('벡터 디자인, 프로토타입, 모션', 'Vector design, prototyping, motion') }, { icon: 'accessibility', head: t('접근성', 'Accessibility'), body: t('스크린 리더 검증, 대비 기준', 'Screen-reader checks, contrast') }, { icon: 'code', head: t('협업', 'Collaboration'), body: t('HTML/CSS, 개발자와 페어링', 'HTML/CSS, pairing with devs') }] });
      d.photo({ layout: 'trio', title: t('대표 프로젝트', 'Selected work'), pictures: ['city', 'field', 'night'], caption: [t('송금 앱 리디자인 — 완료율 +23%', 'Money transfer redesign — +23% completion'), t('병원 예약 — 전화 문의 −40%', 'Clinic booking — calls −40%'), t('야간 모드 — 눈 피로 불만 −60%', 'Night mode — eye-strain complaints −60%')] });
      d.kpis({ title: t('숫자로 보는 성과', 'Impact in numbers'), items: [{ value: '+23%', label: t('송금 완료율', 'Transfer completion'), icon: 'trend-up' }, { value: '−40%', label: t('콜센터 문의', 'Call-centre calls'), icon: 'phone' }, { value: '4.8', label: t('앱 평점', 'App rating'), icon: 'star' }] });
      d.closing({ title: t('함께 일하고 싶어요', 'Let’s work together'), sub: 'haneul@example.com · 010-0000-0000', contact: 'haneul.design · linkedin.com/in/haneul', icon: 'mail' });
      return d.done();
    },
  },
  {
    id: 'smp-jeju-trip', cat: 'personal', ko: '제주 여행 일지', en: 'Jeju Travel Journal', size: '16:9', theme: 'summer',
    descKo: '3박 4일 제주 여행: 그림 사진, 일정, 경비 차트', descEn: 'Four days in Jeju: drawn photos, itinerary and spending chart',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('제주 여행 일지', 'Jeju Travel Journal'), 'summer', { cover: 'band', transition: trans('dissolve') });
      d.cover({ kicker: t('2026년 9월 · 3박 4일', 'September 2026 · 4 days'), title: t('바람의 섬, 제주', 'Jeju, Island of Wind'), subtitle: t('가족과 함께한 가을 여행', 'An autumn trip with family'), icon: 'plane', notes: t('여행 사진 대신 그린 그림입니다.', 'Drawn pictures stand in for photos.') });
      d.photo({ layout: 'full', picture: 'sea', title: t('협재 해변의 노을', 'Sunset at Hyeopjae Beach'), caption: t('첫날 저녁, 바다가 주황빛으로 물들었다', 'Day one: the sea turned orange') });
      d.photo({ layout: 'left', picture: 'mountain', title: t('한라산 영실 코스', 'Hallasan via Yeongsil'), caption: t('왕복 5시간. 윗세오름에서 먹은 컵라면이 여행 최고의 맛이었다. 구름이 발아래로 흘렀다.', 'Five hours up and down. Instant noodles at Witse-oreum were the best meal of the trip, with clouds below our feet.') });
      d.photo({ layout: 'trio', title: t('기억에 남는 장면', 'Favourite moments'), pictures: ['field', 'forest', 'night'], caption: [t('가을 억새 오름', 'Silver grass on an oreum'), t('비자림 숲길', 'Bijarim forest path'), t('제주시 야경', 'Jeju City at night')] });
      d.timeline({ title: t('일정', 'Itinerary'), events: [{ date: t('1일', 'Day 1'), head: t('공항 → 협재 해변', 'Airport → Hyeopjae') }, { date: t('2일', 'Day 2'), head: t('한라산 등반', 'Hike Hallasan') }, { date: t('3일', 'Day 3'), head: t('오름·비자림', 'Oreum & forest') }, { date: t('4일', 'Day 4'), head: t('동문시장 → 귀가', 'Market → home') }] });
      d.chartSlide({ title: t('여행 경비 (4인, 만 원)', 'Trip spending (family of 4, ₩10k)'), chart: { kind: 'pie', categories: [t('항공', 'Flights'), t('숙소', 'Stay'), t('식비', 'Food'), t('렌터카', 'Car'), t('기타', 'Other')], series: [{ name: t('경비', 'Cost'), values: [72, 54, 48, 22, 14] }], legend: 'right', labels: true }, points: [t('총 210만 원', 'Total ₩2.1M'), t('비수기 항공권 덕분에 절약', 'Off-peak flights saved money')] });
      d.bullets({ title: t('다음 여행을 위한 팁', 'Tips for next time'), items: [t('- 렌터카는 한 달 전 예약', '- Book the car a month ahead'), t('- 한라산은 입산 시간 확인', '- Check Hallasan trail hours'), t('- 바람막이 필수', '- Pack a windbreaker'), t('- 시장은 오전에 가야 한산', '- Go to markets in the morning')], side: { icon: 'suitcase', caption: t('다음엔 우도에!', 'Udo island next!') } });
      return d.done();
    },
  },
  {
    id: 'smp-family-2026', cat: 'personal', ko: '우리 가족 2026', en: 'Our Family 2026', size: '16:9', theme: 'cherry-blossom',
    descKo: '계절별 가족 앨범: 전체 화면 그림, 세 장 배치, 가족의 한마디', descEn: 'Seasonal family album: full-bleed scenes, trios and family quotes',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('우리 가족 2026', 'Our Family 2026'), 'cherry-blossom', { cover: 'center', transition: trans('fade', { dur: 1.2 }) });
      d.cover({ kicker: t('가족 앨범', 'Family album'), title: t('우리 가족의 2026년', 'Our Family’s 2026'), subtitle: t('봄부터 겨울까지, 함께라서 행복했던 순간들', 'Spring to winter — happy because we were together'), icon: 'home', notes: t('연말 가족 모임에서 함께 보세요.', 'Show it at the year-end family dinner.') });
      d.photo({ layout: 'full', picture: 'field', title: t('봄 · 할머니 댁 꽃밭', 'Spring · Grandma’s garden'), caption: t('4월, 할머니가 심은 튤립이 활짝 피었어요', 'In April, Grandma’s tulips were in full bloom') });
      d.photo({ layout: 'trio', title: t('여름의 추억', 'Summer memories'), pictures: ['sea', 'forest', 'mountain'], caption: [t('강릉 바다 물놀이', 'Swimming at Gangneung'), t('캠핑장 숲속 산책', 'Forest walk at camp'), t('아빠와 첫 등산', 'First hike with Dad')] });
      d.photo({ layout: 'left', picture: 'city', title: t('가을 · 민준이의 첫 발표회', 'Autumn · Minjun’s first recital'), caption: t('떨린다던 민준이는 무대에서 피아노를 끝까지 멋지게 쳤어요. 온 가족이 손바닥이 빨개지도록 박수를 쳤답니다.', 'Minjun said he was nervous, but he played the piano beautifully to the end. We clapped until our hands were red.') });
      d.quote({ text: t('“내년에도 이렇게 다 같이 웃자!”', '“Let’s all laugh like this again next year!”'), by: t('— 막내 서아 (7살)', '— Seoa, our youngest (7)') });
      d.photo({ layout: 'full', picture: 'night', title: t('겨울 · 크리스마스 이브', 'Winter · Christmas Eve'), caption: t('반짝이는 불빛 아래 한 해를 마무리했어요', 'We closed the year under twinkling lights') });
      d.closing({ title: t('사랑해요, 우리 가족', 'Love you, family'), sub: t('2027년에도 함께', 'Together in 2027 too'), icon: 'heart' });
      return d.done();
    },
  },
  {
    id: 'smp-bibimbap-recipe', cat: 'personal', ko: '전주식 비빔밥 레시피', en: 'Bibimbap Recipe', size: '16:9', theme: 'terracotta',
    descKo: '요리 정보 타일, 재료, 6단계 조리법, 영양 차트', descEn: 'Info tiles, ingredients, six-step method and nutrition chart',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('비빔밥 레시피', 'Bibimbap Recipe'), 'terracotta', { cover: 'split', transition: trans('wipe') });
      d.cover({ kicker: t('우리 집 레시피', 'Family recipe'), title: t('전주식 비빔밥', 'Jeonju-Style Bibimbap'), subtitle: t('다섯 가지 나물과 고추장 양념', 'Five vegetables and gochujang sauce'), icon: 'utensils', notes: t('재료 준비가 반입니다.', 'Prep is half the work.') });
      d.kpis({ title: t('요리 정보', 'At a glance'), items: [{ value: t('40분', '40 min'), label: t('조리 시간', 'Total time'), icon: 'clock' }, { value: t('2인분', 'Serves 2'), label: t('분량', 'Servings'), icon: 'users' }, { value: '620', label: t('1인분 열량 (kcal)', 'kcal per serving'), icon: 'fire' }, { value: t('보통', 'Medium'), label: t('난이도', 'Difficulty'), icon: 'star' }] });
      d.bullets({ title: t('재료 (2인분)', 'Ingredients (2 servings)'), items: [t('- 밥 2공기', '- 2 bowls cooked rice'), t('- 소고기 다짐육 100g', '- 100 g minced beef'), t('- 시금치·콩나물·애호박·당근·고사리 각 50g', '- 50 g each: spinach, bean sprouts, zucchini, carrot, fernbrake'), t('- 달걀 2개', '- 2 eggs'), t('- 고추장 2큰술, 참기름 1큰술, 설탕 1작은술', '- 2 tbsp gochujang, 1 tbsp sesame oil, 1 tsp sugar')], side: { icon: 'cart', caption: t('나물은 시장에서 데친 것을 사도 좋아요', 'Pre-blanched vegetables save time') } });
      d.process({ title: t('만드는 법 ①', 'Method ①'), steps: [{ head: t('데치기', 'Blanch'), body: t('시금치·콩나물을 살짝 데쳐 소금·참기름에 무침', 'Blanch spinach and sprouts; season with salt and sesame oil') }, { head: t('볶기', 'Sauté'), body: t('애호박·당근을 채 썰어 각각 볶음', 'Julienne zucchini and carrot; stir-fry separately') }, { head: t('고기', 'Beef'), body: t('간장·마늘로 양념해 볶음', 'Stir-fry with soy sauce and garlic') }] });
      d.process({ title: t('만드는 법 ②', 'Method ②'), shape: 'roundRect', steps: [{ head: t('양념장', 'Sauce'), body: t('고추장·참기름·설탕·물 1큰술 섞기', 'Mix gochujang, sesame oil, sugar, 1 tbsp water') }, { head: t('담기', 'Arrange'), body: t('밥 위에 나물을 색깔별로 둘러 담기', 'Arrange vegetables by colour on the rice') }, { head: t('완성', 'Finish'), body: t('달걀 프라이를 올리고 양념장 곁들이기', 'Top with a fried egg; serve with sauce') }] });
      d.chartSlide({ title: t('1인분 영양 구성 (g)', 'Nutrition per serving (g)'), chart: { kind: 'doughnut', categories: [t('탄수화물', 'Carbs'), t('단백질', 'Protein'), t('지방', 'Fat'), t('식이섬유', 'Fibre')], series: [{ name: 'g', values: [88, 26, 18, 7] }], legend: 'right', labels: true }, points: [t('채소 250g으로 하루 권장량의 절반', '250 g of veg — half your daily need'), t('현미밥으로 바꾸면 식이섬유 2배', 'Brown rice doubles the fibre')] });
      d.bullets({ title: t('맛있게 만드는 팁', 'Tips'), items: [t('- 나물은 각각 따로 간해야 맛이 살아요', '- Season each vegetable separately'), t('- 돌솥에 담아 누룽지를 만들면 더 고소해요', '- Use a hot stone bowl for a crispy crust'), t('- 남은 나물은 냉장 2일까지', '- Leftover vegetables keep 2 days chilled')] });
      return d.done();
    },
  },
  {
    id: 'smp-fitness-plan', cat: 'personal', ko: '10km 달리기 도전 계획', en: '10K Running Plan', size: '16:9', theme: 'coral',
    descKo: '목표 카드, 주간 훈련 표, 거리 추이 차트, 습관 체크', descEn: 'Goal cards, weekly schedule table, distance chart and habits',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('10km 달리기 계획', '10K Running Plan'), 'coral', { cover: 'corner', style: 'band', transition: trans('push', { dir: 'up' }) });
      d.cover({ kicker: t('2027 봄 마라톤', 'Spring 2027 race'), title: t('12주 만에 10km 완주', '10K in 12 Weeks'), subtitle: t('초보 러너의 단계별 훈련 계획', 'A step-by-step plan for new runners'), icon: 'stopwatch', notes: t('목표 대회는 2027년 3월 서울 봄 마라톤.', 'Target race: Seoul Spring Run, March 2027.') });
      d.cards({ title: t('세 가지 목표', 'Three goals'), items: [{ icon: 'flag', head: t('완주', 'Finish'), body: t('10km를 걷지 않고 완주', 'Run the full 10K without walking') }, { icon: 'stopwatch', head: t('기록', 'Time'), body: t('65분 안에 들어오기', 'Finish under 65 minutes') }, { icon: 'heart-pulse', head: t('건강', 'Health'), body: t('부상 없이, 주 3회 꾸준히', 'Injury-free, 3 runs a week') }] });
      d.tableSlide({ title: t('주간 훈련', 'Weekly schedule'), rows: [[t('요일', 'Day'), t('1–4주', 'Weeks 1–4'), t('5–8주', 'Weeks 5–8'), t('9–12주', 'Weeks 9–12')], [t('화', 'Tue'), t('달리기 3km', 'Run 3 km'), t('달리기 5km', 'Run 5 km'), t('인터벌 6×400m', 'Intervals 6×400 m')], [t('목', 'Thu'), t('근력 30분', 'Strength 30 min'), t('근력 + 3km', 'Strength + 3 km'), t('템포 5km', 'Tempo 5 km')], [t('토', 'Sat'), t('걷기·달리기 4km', 'Walk–run 4 km'), t('장거리 7km', 'Long run 7 km'), t('장거리 9–10km', 'Long run 9–10 km')], [t('일', 'Sun'), t('휴식·스트레칭', 'Rest & stretch'), t('휴식', 'Rest'), t('휴식', 'Rest')]], cols: [0.7, 1.3, 1.3, 1.5] });
      d.chartSlide({ title: t('주간 누적 거리 (km)', 'Weekly distance (km)'), chart: { kind: 'column', categories: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'], series: [{ name: t('계획', 'Plan'), values: [8, 9, 10, 8, 13, 14, 15, 12, 18, 19, 20, 12] }], legend: 'none' }, points: [t('4주마다 회복 주간', 'Recovery week every 4th week'), t('주간 증가는 10% 이내', 'Add no more than 10% a week'), t('12주차는 대회 전 휴식', 'Taper in week 12')] });
      d.bullets({ title: t('매일의 습관', 'Daily habits'), items: [t('- 물 2리터 마시기', '- Drink 2 litres of water'), t('- 밤 11시 전에 잠들기', '- Sleep before 11 pm'), t('- 달리기 전후 스트레칭 10분', '- Stretch 10 min before and after'), t('- 러닝 일지 쓰기', '- Log every run')], side: { icon: 'checklist', caption: t('체크리스트를 냉장고에!', 'Stick the checklist on the fridge!') } });
      d.closing({ title: t('출발선에서 만나요!', 'See you at the start line!'), sub: t('2027년 3월 15일 · 서울 봄 마라톤', 'March 15, 2027 · Seoul Spring Run'), icon: 'flag' });
      return d.done();
    },
  },
  // ───────────────────────── posters ─────────────────────────
  {
    id: 'smp-poster-film-festival', cat: 'poster', ko: '영화제 포스터 (세로)', en: 'Film Festival Poster (Portrait)', size: 'poster-portrait', theme: 'midnight-gold',
    descKo: '한강 야외 영화제 세로 포스터', descEn: 'Portrait poster for an open-air riverside film festival',
    build(lang) {
      const t = tr(lang), d = new Deck({ title: t('한강 야외 영화제', 'Riverside Film Festival'), theme: 'midnight-gold', size: 'poster-portrait', lang });
      posterEvent(d, { kicker: t('제5회 야외 영화제', '5th Open-Air Festival'), title: t('별빛 아래\n한강 영화제', 'Cinema\nUnder the Stars'), sub: t('강바람과 함께 즐기는 세계의 단편 영화 24편, 무료 상영', '24 short films from around the world by the river — free entry'), picture: 'night', info: [['calendar', t('2027. 6. 18–20', 'June 18–20, 2027')], ['clock', t('저녁 7시 30분', '7:30 PM')], ['map-pin', t('여의도 한강공원', 'Yeouido Park')]], org: t('주최 서울영상협회 · 후원 서울시', 'Hosted by Seoul Film Society · Supported by Seoul City'), cta: t('좌석 예약', 'Reserve a seat'), notes: t('돗자리를 준비하라는 안내를 SNS에 함께 올리세요.', 'Remind people on social media to bring a mat.') });
      return d.done();
    },
  },
  {
    id: 'smp-poster-summer-sale', cat: 'poster', ko: '여름 세일 포스터 (가로)', en: 'Summer Sale Poster (Landscape)', size: 'poster-landscape', theme: 'candy',
    descKo: '최대 50% 할인 가로 포스터', descEn: 'Landscape poster for an up-to-50% summer sale',
    build(lang) {
      const t = tr(lang), d = new Deck({ title: t('여름 세일', 'Summer Sale'), theme: 'candy', size: 'poster-landscape', lang });
      posterSale(d, { kicker: t('여름 정기 세일', 'SUMMER SALE'), big: '50%', bigSub: 'OFF', title: t('더위를 날릴\n여름 필수템 최대 50%', 'Beat the Heat —\nUp to 50% Off'), items: [{ name: t('휴대용 선풍기', 'Handy fan'), was: '29,000', price: t('14,500원', '$11'), icon: 'wind' }, { name: t('비치 타월', 'Beach towel'), was: '35,000', price: t('19,000원', '$15'), icon: 'waves' }, { name: t('선글라스', 'Sunglasses'), was: '89,000', price: t('49,000원', '$38'), icon: 'sun' }, { name: t('텀블러', 'Tumbler'), was: '25,000', price: t('15,000원', '$12'), icon: 'coffee' }], period: t('7월 1일 – 7월 14일\n2주간만!', 'July 1 – 14\nTwo weeks only!'), place: t('전국 매장 · 온라인 몰 동시 진행', 'All stores and online'), cta: t('지금 쇼핑', 'Shop now') });
      return d.done();
    },
  },
  {
    id: 'smp-poster-research', cat: 'poster', ko: '학술 포스터: 미세플라스틱', en: 'Research Poster: Microplastics', size: 'a3-portrait', theme: 'winter',
    descKo: '한강 미세플라스틱 조사 A3 학술 포스터 (차트·표 포함)', descEn: 'A3 academic poster on microplastics in the Han River (chart and table)',
    build(lang) {
      const t = tr(lang), d = new Deck({ title: t('미세플라스틱 연구 포스터', 'Microplastics Poster'), theme: 'winter', size: 'a3-portrait', lang });
      posterAcademic(d, {
        icon: 'water', title: t('한강 지류별 미세플라스틱 농도와 계절 변화', 'Microplastic Concentrations Across Han River Tributaries by Season'), authors: t('이서윤, 박도현, 정민아 교수', 'Seoyun Lee, Dohyun Park, Prof. Mina Jung'), affil: t('한빛대학교 환경공학과', 'Dept. of Environmental Engineering, Hanbit University'),
        intro: t('미세플라스틱(5mm 미만)은 하천을 거쳐 바다로 흘러간다. 본 연구는 한강 4개 지류에서 계절에 따른 농도 차이를 측정하여, 도시화 정도와 강우가 농도에 미치는 영향을 확인하고자 하였다.', 'Microplastics (<5 mm) travel through rivers to the sea. We measured seasonal concentrations in four Han River tributaries to test how urbanisation and rainfall affect them.'),
        methods: [t('채수 (계절별)', 'Seasonal sampling'), t('필터·염색', 'Filter & stain'), t('현미경 계수', 'Microscope count')], methodsText: t('2025년 3월부터 12월까지 4개 지점에서 계절마다 20L씩 채수하였다. 0.3mm 필터로 거른 뒤 나일레드 염색 후 형광 현미경으로 입자를 세었고, 성분은 FT-IR로 확인하였다.', 'From March to December 2025 we took 20 L per site per season, filtered at 0.3 mm, stained with Nile red and counted particles under a fluorescence microscope; polymers were confirmed by FT-IR.'),
        chart: { kind: 'column', categories: [t('봄', 'Spring'), t('여름', 'Summer'), t('가을', 'Autumn'), t('겨울', 'Winter')], series: [{ name: t('중랑천', 'Jungnang'), values: [3.1, 5.8, 3.6, 2.2] }, { name: t('안양천', 'Anyang'), values: [2.8, 5.1, 3.2, 2.0] }, { name: t('탄천', 'Tan'), values: [1.9, 3.4, 2.1, 1.5] }, { name: t('홍제천', 'Hongje'), values: [1.2, 2.6, 1.4, 1.0] }], legend: 'bottom' },
        results: t('여름(장마철) 농도가 평균 1.8배 높았으며, 도시화율이 높은 지류일수록 농도가 높았다 (단위: 개/L).', 'Concentrations were on average 1.8× higher in summer (monsoon), and higher in more urbanised tributaries (particles/L).'),
        table: [[t('성분', 'Polymer'), t('비율', 'Share'), t('주요 출처', 'Likely source')], ['PE', '38%', t('포장재', 'Packaging')], ['PP', '27%', t('용기·뚜껑', 'Containers')], ['PET', '19%', t('섬유·병', 'Fibres, bottles')], [t('기타', 'Other'), '16%', t('타이어 등', 'Tyres etc.')]],
        conclusion: [t('강우량과 미세플라스틱 농도는 강한 양의 상관 (r = 0.82)', 'Rainfall correlates strongly with concentration (r = 0.82)'), t('도시 지류의 농도가 자연 지류의 2.4배', 'Urban tributaries show 2.4× the level of natural ones'), t('장마 전 하수 처리 강화가 효과적일 것으로 기대', 'Better stormwater treatment before monsoon season should help')],
        refs: [t('[1] 김OO 외 (2023). 국내 하천 미세플라스틱 분포. 환경과학지 32(4).', '[1] Kim et al. (2023). Microplastics in Korean rivers. J. Env. Sci. 32(4).'), '[2] Hidalgo-Ruz, V. et al. (2012). Microplastics in the marine environment. Environ. Sci. Technol. 46.'], contact: t('연락처: seoyun.lee@hanbit.example · 포스터 번호 P-27', 'Contact: seoyun.lee@hanbit.example · Poster P-27'),
      });
      return d.done();
    },
  },
  {
    id: 'smp-poster-jazz-night', cat: 'poster', ko: '재즈 나이트 공연 포스터', en: 'Jazz Night Concert Poster', size: 'poster-portrait', theme: 'royal',
    descKo: '어두운 보랏빛 재즈 공연 세로 포스터', descEn: 'Dark purple portrait poster for a jazz night',
    build(lang) {
      const t = tr(lang), d = new Deck({ title: t('재즈 나이트', 'Jazz Night'), theme: 'royal', size: 'poster-portrait', lang });
      posterConcert(d, { kicker: 'Live Jazz', title: t('한여름 밤의\n재즈', 'Midsummer\nJazz Night'), sub: t('도시의 밤을 채우는 스윙과 블루스', 'Swing and blues to fill the city night'), lineup: [t('윤서린 트리오', 'Seorin Yun Trio'), t('블루노트 빅밴드', 'Blue Note Big Band'), t('강민 색소폰', 'Min Kang, sax')], date: '8.22', time: t('토요일 저녁 8시', 'Saturday 8 PM'), venue: t('세종 야외극장', 'Sejong Open-Air Stage'), price: t('전석 30,000원', 'All seats $25'), cta: t('예매하기', 'Tickets') });
      return d.done();
    },
  },
  {
    id: 'smp-poster-earth-day', cat: 'poster', ko: '지구의 날 캠페인 포스터 (가로)', en: 'Earth Day Campaign Poster (Landscape)', size: 'a3-landscape', theme: 'forest',
    descKo: '불 끄기 캠페인 A3 가로 포스터', descEn: 'A3 landscape poster for a lights-off campaign',
    build(lang) {
      const t = tr(lang), d = new Deck({ title: t('지구의 날 캠페인', 'Earth Day Campaign'), theme: 'forest', size: 'a3-landscape', lang });
      posterCampaign(d, { kicker: t('4월 22일 지구의 날', 'Earth Day · April 22'), slogan: t('10분 불을 끄면\n별이 켜집니다', 'Switch Off for 10,\nSwitch On the Stars'), sub: t('저녁 8시부터 10분 동안 전국이 함께 소등합니다. 작은 실천이 큰 변화를 만듭니다.', 'At 8 PM the whole country turns off the lights for 10 minutes. Small actions, big change.'), icon: 'lightbulb', facts: [{ value: t('52만 kWh', '520 MWh'), label: t('10분 소등으로 아끼는 전력', 'Power saved in 10 minutes') }, { value: '240t', label: t('줄어드는 이산화 탄소', 'CO₂ avoided') }, { value: t('3.4만', '34K'), label: t('참여한 건물 (2026)', 'Buildings joined in 2026') }], cta: t('함께 소등하기', 'Join the switch-off'), org: t('주최 기후행동네트워크\nearthday.example', 'Climate Action Network\nearthday.example') });
      return d.done();
    },
  },
  // ───────────────────────── cards ─────────────────────────
  {
    id: 'smp-newyear-2027', cat: 'card', ko: '2027 정미년 연하장', en: '2027 New Year Card', size: 'card-landscape', theme: 'hanji',
    descKo: '해돋이·산·구름 장식의 2027년(양의 해) 연하장, 안쪽 인사말 포함', descEn: '2027 (Year of the Sheep) greeting card with sunrise, mountains and clouds, plus inside message',
    build(lang) {
      const t = tr(lang), d = new Deck({ title: t('2027 연하장', 'New Year Card 2027'), theme: 'hanji', size: 'card-landscape', lang });
      cardNewYear(d, { greet: t('근하신년\n謹賀新年', 'Happy\nNew Year'), sub: t('2027 정미년, 양의 해', '2027 · Year of the Sheep'), year: '2027', insideTitle: t('새해 복 많이 받으세요', 'Wishing you a wonderful 2027'), message: [t('존경하는 선생님께', 'Dear Mr. and Mrs. Park,'), t('지난 한 해 베풀어 주신 따뜻한 마음에 깊이 감사드립니다.', 'Thank you for all the warmth and kindness you shared with us this past year.'), t('2027년 정미년 새해에는 온화한 양처럼 평안하고, 가정에 건강과 웃음이 가득하시기를 기원합니다.', 'May the gentle Year of the Sheep bring you peace, good health and a home full of laughter.'), t('새해 복 많이 받으세요.', 'Happy New Year!')], from: t('2027년 1월 1일\n김민수·이지은 올림', 'January 1, 2027\nMinsu & Jieun Kim'), notes: t('봉투에는 받는 분의 성함을 세로로 쓰면 더 정중합니다.', 'Handwrite the name on the envelope for a personal touch.') });
      return d.done();
    },
  },
  {
    id: 'smp-birthday-card', cat: 'card', ko: '엄마 생신 카드', en: 'Birthday Card for Mom', size: 'card-portrait', theme: 'pastel-dream',
    descKo: '풍선과 케이크 그림의 생일 카드, 안쪽 편지 포함', descEn: 'Balloons-and-cake birthday card with a letter inside',
    build(lang) {
      const t = tr(lang), d = new Deck({ title: t('엄마 생신 카드', 'Birthday Card for Mom'), theme: 'pastel-dream', size: 'card-portrait', lang });
      cardBirthday(d, { title: t('생신\n축하드려요!', 'Happy\nBirthday, Mom!'), name: t('사랑하는 엄마께', 'To the best mom'), sub: t('엄마, 늘 고마워요', 'Thank you for everything'), message: [t('엄마, 생신 진심으로 축하드려요!', 'Mom, happy birthday!'), t('매일 아침 따뜻한 밥을 차려 주시고, 힘들 때마다 제 편이 되어 주셔서 고마워요.', 'Thank you for every warm breakfast and for always being on my side when things get hard.'), t('올해는 제가 맛있는 저녁을 대접할게요. 건강하게 오래오래 함께해요.', 'This year dinner is on me. Stay healthy and let’s have many more birthdays together.')], from: t('사랑하는 딸 수빈 올림', 'Love, Subin') });
      return d.done();
    },
  },
  {
    id: 'smp-wedding-invitation', cat: 'card', ko: '모바일 청첩장', en: 'Wedding Invitation', size: 'card-portrait', theme: 'classic',
    descKo: '반지·나뭇잎 장식의 청첩장과 약도·회신 안내', descEn: 'Rings-and-leaves invitation with map sketch and RSVP',
    build(lang) {
      const t = tr(lang), d = new Deck({ title: t('청첩장', 'Wedding Invitation'), theme: 'classic', size: 'card-portrait', lang });
      cardWedding(d, { kicker: t('저희 결혼합니다', 'Together with their families'), names: [t('정우진', 'Woojin Jung'), t('한소희', 'Sohee Han')], date: t('2027년 5월 15일 토요일', 'Saturday, May 15, 2027'), time: t('오후 1시', 'at 1:00 PM'), venue: t('그랜드 가든홀 3층', 'Grand Garden Hall, 3F'), address: t('서울시 중구 정동길 00', '00 Jeongdong-gil, Jung-gu, Seoul'), inviteTitle: t('소중한 분들을 초대합니다', 'Please join us'), message: [t('서로의 웃음이 되어 준 두 사람이', 'Two people who became each other’s smile'), t('이제 같은 길을 함께 걸으려 합니다.', 'are about to walk the same road together.'), t('귀한 걸음 하시어 축복해 주시면', 'Your presence would be'), t('더없는 기쁨으로 간직하겠습니다.', 'the greatest gift of all.')], map: t('시청역 1번 출구', 'City Hall Stn. Exit 1'), rsvp: t('참석 여부를 5월 1일까지 알려 주세요\n신랑 010-0000-0000 · 신부 010-0000-0000', 'Kindly reply by May 1\nWoojin 010-0000-0000 · Sohee 010-0000-0000') });
      return d.done();
    },
  },
  {
    id: 'smp-thankyou-teacher', cat: 'card', ko: '선생님께 감사 엽서', en: 'Thank-You Postcard to a Teacher', size: 'postcard', theme: 'sunset',
    descKo: '꽃다발 그림과 손편지가 있는 스승의 날 엽서', descEn: 'Teacher’s Day postcard with a bouquet and handwritten note',
    build(lang) {
      const t = tr(lang), d = new Deck({ title: t('감사 엽서', 'Thank-You Postcard'), theme: 'sunset', size: 'postcard', lang });
      cardThanks(d, { title: t('감사합니다\n선생님', 'Thank\nyou!'), sub: t('스승의 날을 맞아', 'Happy Teacher’s Day'), message: [t('김선영 선생님께', 'Dear Ms. Kim,'), t('1년 동안 저희 반을 따뜻하게 이끌어 주셔서 감사합니다. 수학이 재미있어진 건 모두 선생님 덕분이에요.', 'Thank you for leading our class so warmly this year. Math became fun because of you.'), t('늘 건강하세요!', 'Stay well!')], from: t('6학년 2반 제자 윤도윤', 'Doyun Yun, Class 6-2'), to: [t('김선영 선생님', 'Ms. Sunyoung Kim'), t('한빛초등학교 교무실', 'Hanbit Elementary, Staff Room'), t('서울시 마포구', 'Mapo-gu, Seoul'), '04000'] });
      return d.done();
    },
  },
  {
    id: 'smp-christmas-card', cat: 'card', ko: '크리스마스 카드', en: 'Christmas Card', size: 'card-landscape', theme: 'christmas',
    descKo: '트리·장식·눈송이 크리스마스 카드와 안쪽 메시지', descEn: 'Tree, ornaments and snowflakes card with inside message',
    build(lang) {
      const t = tr(lang), d = new Deck({ title: t('크리스마스 카드', 'Christmas Card'), theme: 'christmas', size: 'card-landscape', lang });
      cardChristmas(d, { title: t('메리\n크리스마스', 'Merry\nChristmas'), sub: t('따뜻하고 행복한 연말 보내세요', 'Warm wishes for a happy holiday'), year: '2026', insideTitle: t('사랑하는 친구 지민에게', 'Dear Jimin,'), message: [t('올해도 내 곁에 있어 줘서 정말 고마워.', 'Thank you for being there for me again this year.'), t('같이 본 첫눈, 밤새 나눈 이야기 모두 소중한 선물이었어.', 'The first snow we watched and our late-night talks were the best gifts.'), t('2027년에도 우리 더 많이 웃자. 메리 크리스마스!', 'Let’s laugh even more in 2027. Merry Christmas!')], from: t('너의 친구 하윤', 'Your friend, Hayun') });
      return d.done();
    },
  },
  // ───────────────────────── letters & documents ─────────────────────────
  {
    id: 'smp-letter-partnership', cat: 'letter', ko: '업무 제휴 제안서한', en: 'Partnership Proposal Letter', size: 'a4-portrait', theme: 'navy-executive',
    descKo: '레터헤드가 있는 A4 공식 제휴 제안 서한', descEn: 'A4 formal partnership proposal on letterhead',
    build(lang) {
      const t = tr(lang), d = new Deck({ title: t('업무 제휴 제안', 'Partnership Proposal'), theme: 'navy-executive', size: 'a4-portrait', lang });
      letterPage(d, { variant: 'band', logo: 'recycle', org: t('(주)그린루프', 'GreenLoop Inc.'), orgSub: t('서울시 성동구 왕십리로 00 · 02-000-0000 · greenloop.example', '00 Wangsimni-ro, Seongdong-gu, Seoul · +82 2 000 0000 · greenloop.example'), date: t('2026년 12월 1일', 'December 1, 2026'), to: t('(주)한끼푸드\n대표이사 최영훈 귀하\n서울시 강남구 테헤란로 00', 'Hankki Foods Co.\nMr. Younghoon Choi, CEO\n00 Teheran-ro, Gangnam-gu, Seoul'), subject: t('제목: 재사용 배달 용기 시범 사업 제휴 제안', 'Subject: Proposal for a reusable delivery container pilot'), salutation: t('최영훈 대표님께', 'Dear Mr. Choi,'), body: [t('귀사의 무궁한 발전을 기원합니다. 저희 그린루프는 배달 용기를 회수·세척하여 다시 사용하는 서비스를 서울 450개 식당과 함께 운영하고 있습니다.', 'GreenLoop runs a service that collects, washes and reuses takeaway containers with 450 restaurants across Seoul.'), t('귀사의 도시락 브랜드 매장 30곳에서 2027년 2월부터 3개월간 시범 사업을 제안드립니다. 용기와 반납함, 세척 비용은 시범 기간 동안 저희가 부담하며, 귀사는 주문 화면에 재사용 용기 선택 버튼만 추가하시면 됩니다.', 'We propose a three-month pilot from February 2027 in 30 of your lunch-box stores. During the pilot we cover containers, drop boxes and washing; you only add a “reusable container” option at checkout.'), t('기존 제휴 식당은 포장재 비용이 평균 22% 줄었고, 재주문율이 9% 높아졌습니다. 자세한 내용을 12월 중 직접 뵙고 설명드리고자 하오니 편하신 일정을 알려 주시면 감사하겠습니다.', 'Partner restaurants cut packaging costs by 22% on average and saw 9% more repeat orders. We would welcome a meeting in December — please let us know a convenient time.')], closing: t('감사합니다.', 'Yours sincerely,'), sign: t('(주)그린루프 대표이사 한지수', 'Jisoo Han\nCEO, GreenLoop Inc.'), stamp: t('대표\n이사', 'SEAL'), footer: t('첨부: 시범 사업 계획서 1부, 회사 소개서 1부', 'Enclosures: pilot plan, company profile') });
      return d.done();
    },
  },
  {
    id: 'smp-cover-letter', cat: 'letter', ko: '데이터 분석가 커버 레터', en: 'Data Analyst Cover Letter', size: 'letter-portrait', theme: 'startup',
    descKo: '지원자 이름 머리글의 레터 크기 커버 레터', descEn: 'Letter-size cover letter with the applicant name as header',
    build(lang) {
      const t = tr(lang), d = new Deck({ title: t('커버 레터', 'Cover Letter'), theme: 'startup', size: 'letter-portrait', lang });
      letterPage(d, { variant: 'person', org: t('이도현', 'Dohyun Lee'), role: t('데이터 분석가 지원', 'Applying for Data Analyst'), orgSub: t('010-0000-0000\ndohyun.lee@example.com\ngithub.com/dohyun', '+82 10 0000 0000\ndohyun.lee@example.com\ngithub.com/dohyun'), date: t('2026년 12월 1일', 'December 1, 2026'), to: t('채용 담당자님\n(주)모아커머스 인사팀\n서울시 마포구', 'Hiring Manager\nMoa Commerce, People Team\nMapo-gu, Seoul'), subject: t('데이터 분석가(고객 인사이트) 지원', 'Application: Data Analyst, Customer Insights'), salutation: t('채용 담당자님께', 'Dear Hiring Manager,'), body: [t('모아커머스가 고객 데이터로 추천 서비스를 개선해 온 과정을 인상 깊게 보았습니다. 그 여정에 데이터 분석가로 함께하고 싶어 지원합니다.', 'I have followed how Moa Commerce uses customer data to improve recommendations, and I would love to join that journey as a data analyst.'), t('현재 직장에서 3년간 SQL과 Python으로 구매 데이터를 분석하며, 이탈 예측 모델을 만들어 재구매율을 14% 높였습니다. 또한 매주 대시보드를 운영해 마케팅팀이 스스로 데이터를 보고 결정하도록 도왔습니다.', 'For three years I have analysed purchase data with SQL and Python. My churn model raised repeat purchases by 14%, and my weekly dashboards helped marketing make decisions on their own.'), t('숫자를 이야기로 바꾸어 동료가 행동하게 만드는 일을 가장 좋아합니다. 면접 기회를 주신다면 제가 기여할 수 있는 점을 더 자세히 말씀드리겠습니다.', 'I love turning numbers into stories that help colleagues act. I would welcome the chance to discuss how I can contribute.')], closing: t('감사합니다.', 'Sincerely,'), sign: t('이도현', 'Dohyun Lee'), footer: t('첨부: 이력서, 프로젝트 포트폴리오', 'Enclosures: résumé, project portfolio') });
      return d.done();
    },
  },
  {
    id: 'smp-notice-maintenance', cat: 'letter', ko: '아파트 승강기 점검 안내', en: 'Elevator Maintenance Notice', size: 'a4-portrait', theme: 'winter',
    descKo: '일시·대상·문의 표가 있는 관리사무소 공지문', descEn: 'Building notice with a details table, instructions and seal',
    build(lang) {
      const t = tr(lang), d = new Deck({ title: t('승강기 점검 안내', 'Elevator Maintenance'), theme: 'winter', size: 'a4-portrait', lang });
      noticePage(d, { kicker: t('안내', 'NOTICE'), title: t('승강기 정기 점검\n안내', 'Scheduled Elevator\nMaintenance'), icon: 'wrench', intro: t('입주민 여러분의 안전을 위해 승강기 법정 정기 점검을 실시합니다. 점검 시간에는 해당 동 승강기 운행이 중지되오니 양해 부탁드립니다.', 'For your safety, the legally required elevator inspection will take place. Elevators in the listed buildings will stop during these hours.'), facts: [[t('일시', 'When'), t('2026년 12월 10일(목) 오전 10시 – 오후 3시', 'Thu, Dec 10, 2026 · 10 AM – 3 PM')], [t('대상', 'Where'), t('101동 · 102동 승강기 (각 2대)', 'Buildings 101 & 102 (2 cars each)')], [t('작업', 'Work'), t('안전 장치 검사, 로프 교체', 'Safety device check, rope replacement')], [t('문의', 'Contact'), t('관리사무소 02-000-0000', 'Management office +82 2 000 0000')]], body: [t('점검 중에는 계단을 이용해 주세요.', 'Please use the stairs during the inspection.'), t('거동이 불편하신 분은 하루 전까지 관리사무소에 알려 주시면 도와드립니다.', 'If you need help moving, tell the office by the day before.'), t('택배와 이사 일정은 점검 시간을 피해 주세요.', 'Please avoid deliveries and moves during these hours.'), t('작업이 일찍 끝나면 즉시 운행을 재개합니다.', 'Service resumes as soon as work is done.')], date: t('2026년 12월 1일', 'December 1, 2026'), org: t('한빛마을아파트 관리사무소장', 'Hanbit Village Apartments, Management Office'), seal: t('관리\n소장', 'SEAL') });
      return d.done();
    },
  },
  {
    id: 'smp-certificate-award', cat: 'letter', ko: '과학 경진대회 상장', en: 'Science Fair Certificate', size: 'a4', theme: 'classic',
    descKo: '가로 A4 상장: 테두리, 인장 리본, 서명란', descEn: 'Landscape A4 award: border, seal ribbon and signatures',
    build(lang) {
      const t = tr(lang), d = new Deck({ title: t('상장', 'Certificate'), theme: 'classic', size: 'a4', lang });
      certificatePage(d, { icon: 'trophy', title: t('상   장', 'CERTIFICATE'), sub: t('제12회 청소년 과학 경진대회 금상', 'GOLD AWARD · 12TH YOUTH SCIENCE FAIR'), lead: t('한빛중학교 2학년', 'This certificate is presented to'), name: t('윤서아', 'Seoa Yun'), body: t('위 학생은 「빗물로 움직이는 정원 관수 장치」 연구로 창의성과 탐구 능력이 특히 뛰어나 이 상장을 수여합니다.', 'for the outstanding project “A Rain-Powered Garden Watering System”, showing exceptional creativity and scientific inquiry.'), date: t('2026년 11월 28일', 'November 28, 2026'), signers: [[t('김태준', 'Taejun Kim'), t('대회 심사위원장', 'Chair of Judges')], [t('박은정', 'Eunjung Park'), t('과학교육재단 이사장', 'President, Science Education Foundation')]], seal: t('금상', 'GOLD') });
      return d.done();
    },
  },
  {
    id: 'smp-newsletter-school', cat: 'letter', ko: '학교 소식지 12월호', en: 'School Newsletter — December', size: 'a4-portrait', theme: 'cherry-blossom',
    descKo: '2쪽 학교 소식지: 주요 기사, 기사 상자, 일정 표, 알림', descEn: 'Two-page school newsletter: lead story, boxes, events and notes',
    build(lang) {
      const t = tr(lang), d = new Deck({ title: t('한빛 소식 12월호', 'Hanbit News — December'), theme: 'cherry-blossom', size: 'a4-portrait', lang });
      newsletterPages(d, {
        name: t('한빛 소식', 'Hanbit News'), issue: t('제48호 · 2026년 12월 · 한빛초등학교', 'Issue 48 · December 2026 · Hanbit Elementary'),
        lead: { picture: 'field', title: t('학교 텃밭, 첫 수확의 기쁨', 'Our School Garden’s First Harvest'), body: [t('지난 봄 4학년 학생들이 운동장 옆 빈터에 만든 텃밭에서 11월 둘째 주 첫 수확이 있었습니다. 학생들은 배추 40포기와 무 60개를 거두었고, 이 채소로 직접 김장 체험을 했습니다.', 'In the second week of November, fourth graders harvested 40 cabbages and 60 radishes from the garden they planted beside the playground last spring, then made kimchi themselves.'), t('담근 김치 200kg은 지역 복지관에 기부되었습니다. 텃밭 동아리 김하린 학생은 “직접 키운 채소로 이웃을 도울 수 있어 뿌듯했다”고 말했습니다. 내년에는 3학년도 텃밭 활동에 함께합니다.', '200 kg of kimchi went to the local community centre. “It felt great to help neighbours with vegetables we grew,” said garden club member Harin Kim. Third graders will join next year.')] },
        articles: [
          { icon: 'trophy', title: t('과학 경진대회 금상', 'Gold at the Science Fair'), body: t('6학년 윤서아 학생이 빗물로 움직이는 관수 장치로 청소년 과학 경진대회 금상을 받았습니다. 작품은 12월 한 달 동안 중앙 현관에 전시됩니다.', 'Sixth grader Seoa Yun won gold with her rain-powered watering system. It is on display in the main lobby all December.') },
          { icon: 'book', title: t('겨울 독서 마라톤', 'Winter Reading Marathon'), body: t('12월 15일부터 방학 동안 책 10권 읽기에 도전합니다. 완주한 학생에게는 도서관 명예의 전당 이름표를 드립니다.', 'From Dec 15, read 10 books over the break. Finishers get a name plate on the library wall of fame.') },
          { icon: 'music', title: t('학예회 무대 뒤 이야기', 'Behind the Scenes of the Talent Show'), body: [t('올해 학예회는 학생들이 직접 무대 조명과 음향을 맡았습니다. 방송반 학생 8명이 두 달 동안 연습한 덕분에 공연은 한 번의 실수도 없이 끝났습니다.', 'This year students ran the lights and sound. Eight broadcasting club members practised for two months and the show ran without a single slip.'), t('관객 설문에서 92%가 “내년에도 보고 싶다”고 답했습니다.', 'In the audience survey 92% said they want to come again next year.')] },
          { icon: 'shield-check', title: t('겨울철 안전 수칙', 'Winter Safety'), body: [t('빙판길에서는 주머니에서 손을 빼고 걷기, 난방기 주변 물건 치우기, 외출 후 손 씻기를 꼭 지켜 주세요.', 'Keep your hands out of your pockets on icy paths, keep heaters clear, and wash hands after going out.'), t('독감 예방 접종은 보건실에서 상담할 수 있습니다.', 'The school nurse can advise on flu shots.')] },
        ],
        events: [['12/10', t('학부모 상담 주간', 'Parent conferences')], ['12/18', t('학예회 (강당)', 'Talent show (hall)')], ['12/24', t('겨울 방학식', 'Winter break begins')], ['1/2', t('도서관 방학 개방', 'Library open over break')]],
        sideTitle: t('알림', 'Notes'), side: [t('방과후 신청: 12월 12일까지', 'After-school sign-up by Dec 12'), t('분실물 보관함은 1층 행정실 앞', 'Lost & found: next to the 1F office'), t('겨울 방학 급식은 없습니다', 'No school lunch during the break')],
        footer: t('한빛초등학교 · 02-000-0000 · hanbit-es.example', 'Hanbit Elementary · +82 2 000 0000 · hanbit-es.example'),
      });
      return d.done();
    },
  },
  // ───────────────────────── events ─────────────────────────
  {
    id: 'smp-year-end-party', cat: 'event', ko: '송년회 초대', en: 'Year-End Party Invitation', size: '16:9', theme: 'gradient-dusk',
    descKo: '회사 송년회 초대 슬라이드: 일시, 순서, 드레스 코드, 회신', descEn: 'Company year-end party: when, programme, dress code and RSVP',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('송년회 초대', 'Year-End Party'), 'gradient-dusk', { cover: 'center', transition: trans('zoom') });
      d.cover({ kicker: t('2026 송년의 밤', '2026 Year-End Night'), title: t('반짝이는 한 해, 고마웠어요', 'Thanks for a Sparkling Year'), subtitle: t('디자인랩 전 직원 송년회에 초대합니다', 'All DesignLab staff are invited'), icon: 'sparkles', notes: t('밝은 목소리로 초대하세요.', 'Invite with energy!') });
      d.kpis({ title: t('언제, 어디서', 'When and where'), items: [{ value: '12.19', label: t('금요일', 'Friday'), icon: 'calendar' }, { value: '18:30', label: t('입장 시작', 'Doors open'), icon: 'clock' }, { value: t('루프톱', 'Rooftop'), label: t('본사 15층 라운지', 'HQ 15F lounge'), icon: 'map-pin' }], notes: t('엘리베이터는 15층 직행입니다.', 'Take the express elevator to 15F.') });
      d.timeline({ title: t('진행 순서', 'Programme'), events: [{ date: '18:30', head: t('웰컴 드링크', 'Welcome drinks') }, { date: '19:00', head: t('뷔페 저녁', 'Buffet dinner') }, { date: '20:00', head: t('올해의 동료 시상', 'Colleague awards') }, { date: '20:40', head: t('행운권 추첨', 'Lucky draw') }, { date: '21:30', head: t('마무리', 'Wrap-up') }] });
      d.cards({ title: t('드레스 코드: 반짝이', 'Dress code: Sparkle'), items: [{ icon: 'star', head: t('반짝이는 소품 하나', 'One shiny accessory'), body: t('넥타이, 머리띠, 양말 무엇이든!', 'A tie, hairband or socks!') }, { icon: 'gift', head: t('3만 원 선물 교환', '$25 gift swap'), body: t('포장해서 가져오세요', 'Bring it wrapped') }, { icon: 'camera', head: t('포토 부스', 'Photo booth'), body: t('즉석 사진 무제한', 'Unlimited instant photos') }] });
      d.closing({ title: t('12월 12일까지 회신!', 'RSVP by Dec 12!'), sub: t('사내 메신저 #송년회 채널에 이모지로 답해 주세요', 'React with an emoji in #year-end-party'), contact: t('문의: 총무팀 박지호', 'Questions: Jiho Park, General Affairs'), icon: 'heart' });
      return d.done();
    },
  },
  {
    id: 'smp-design-workshop', cat: 'event', ko: '디자인 씽킹 워크숍', en: 'Design Thinking Workshop', size: '16:9', theme: 'retro',
    descKo: '하루 워크숍 진행 자료: 목표, 일정표, 5단계 과정, 회고', descEn: 'One-day workshop deck: goals, schedule, five-stage process and retro',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('디자인 씽킹 워크숍', 'Design Thinking Workshop'), 'retro', { cover: 'split', style: 'band', transition: trans('push') });
      d.cover({ kicker: t('하루 워크숍', 'One-day workshop'), title: t('디자인 씽킹으로\n출근길 바꾸기', 'Redesigning the Commute with Design Thinking'), subtitle: t('진행 오하늘 · 2027년 1월 14일 · 3층 대회의실', 'Facilitator Haneul Oh · Jan 14, 2027 · Room 3A'), icon: 'idea', notes: t('참가자 24명, 6명씩 네 팀으로 나눕니다. 포스트잇과 마커를 테이블마다 준비하세요.', '24 people in four teams of six. Put sticky notes and markers on every table.') });
      d.cards({ title: t('오늘의 목표', 'Goals for today'), items: [{ icon: 'users', head: t('공감', 'Empathy'), body: t('출근하는 사람 5명을 인터뷰', 'Interview five commuters') }, { icon: 'lightbulb', head: t('아이디어 50개', '50 ideas'), body: t('판단은 나중에, 양을 먼저', 'Quantity first, judge later') }, { icon: 'cube', head: t('시제품', 'Prototype'), body: t('종이로 만든 시제품 1개', 'One paper prototype per team') }] });
      d.process({ shape: 'hexagon', title: t('디자인 씽킹 5단계', 'Five stages'), steps: [{ head: t('공감', 'Empathise'), body: t('관찰과 인터뷰', 'Observe and interview') }, { head: t('정의', 'Define'), body: t('핵심 문제 한 문장', 'One problem statement') }, { head: t('발상', 'Ideate'), body: t('아이디어 쏟아내기', 'Brainstorm widely') }, { head: t('시제품', 'Prototype'), body: t('빠르고 싸게', 'Quick and cheap') }, { head: t('테스트', 'Test'), body: t('사용자 피드백', 'User feedback') }] });
      d.tableSlide({ title: t('일정', 'Schedule'), rows: [[t('시간', 'Time'), t('세션', 'Session'), t('형식', 'Format')], ['09:30', t('여는 말, 팀 나누기', 'Welcome, teams'), t('전체', 'Plenary')], ['10:00', t('현장 인터뷰', 'Field interviews'), t('팀', 'Teams')], ['12:00', t('점심', 'Lunch'), '—'], ['13:00', t('문제 정의·발상', 'Define & ideate'), t('팀', 'Teams')], ['15:00', t('시제품 만들기', 'Prototyping'), t('팀', 'Teams')], ['16:30', t('발표와 피드백', 'Share & feedback'), t('전체', 'Plenary')]], cols: [0.8, 2, 1] });
      d.compare({ title: t('회고', 'Retro'), left: { head: t('좋았던 점', 'Went well'), items: [t('인터뷰에서 예상 못 한 불편 발견', 'Interviews revealed surprises'), t('팀원 모두 아이디어 제시', 'Everyone contributed ideas')] }, right: { head: t('바꿀 점', 'To change'), items: [t('시제품 시간 30분 더 필요', 'Need 30 more minutes for prototypes'), t('발표 시간 엄수', 'Keep share-outs to time')] } });
      d.closing({ title: t('수고하셨습니다!', 'Great work today!'), sub: t('결과물은 팀 위키에 정리됩니다', 'Outputs will be posted on the wiki'), icon: 'thumbs-up' });
      return d.done();
    },
  },
  {
    id: 'smp-award-night', cat: 'event', ko: '올해의 직원 시상식', en: 'Employee Awards Night', size: '16:9', theme: 'midnight-gold',
    descKo: '부문별 수상자 발표 (큰 글씨, 확대 애니메이션)', descEn: 'Winners by category with big type and zoom builds',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('올해의 직원 시상식', 'Employee Awards Night'), 'midnight-gold', { cover: 'center', transition: trans('fadeBlack', { dur: 1 }) });
      d.cover({ kicker: t('2026 어워즈', '2026 Awards'), title: t('올해의 빛나는 동료들', 'Our Brightest Stars of 2026'), subtitle: t('한빛전자 임직원 시상식 · 12월 20일', 'Hanbit Electronics Staff Awards · Dec 20'), icon: 'trophy', notes: t('사회자 인사 후 시작합니다.', 'Start after the host’s welcome.') });
      d.agenda({ title: t('시상 순서', 'Award categories'), items: [t('올해의 신인상', 'Rookie of the Year'), t('고객 감동상', 'Customer Hero'), t('혁신상', 'Innovation Award'), t('팀워크상', 'Teamwork Award'), t('올해의 직원 대상', 'Employee of the Year')] });
      d.section({ num: '01', title: t('올해의 신인상', 'Rookie of the Year'), sub: t('입사 1년 차, 가장 빠르게 성장한 동료', 'The fastest-growing colleague in their first year') });
      d.bigNumber({ value: t('김예린', 'Yerin Kim'), label: t('품질관리팀', 'Quality Assurance'), sub: t('불량률을 0.8%에서 0.3%로 낮춘 검사 자동화 아이디어', 'Her test automation idea cut defects from 0.8% to 0.3%'), icon: 'medal', notes: t('수상자가 무대로 나오면 박수를 유도하세요.', 'Lead the applause as she comes up.') });
      d.section({ num: '05', title: t('올해의 직원 대상', 'Employee of the Year'), sub: t('모두가 추천한 단 한 사람', 'The one everyone nominated') });
      d.bigNumber({ value: t('박정민', 'Jungmin Park'), label: t('냉난방 사업부', 'Climate Division'), sub: t('신제품 에어컨 출시를 이끌어 사업부 매출 113% 달성', 'Led the new A/C launch — division hit 113% of target'), icon: 'crown' });
      d.closing({ title: t('모두 축하합니다!', 'Congratulations, everyone!'), sub: t('이어서 축하 공연과 만찬이 있습니다', 'Dinner and live music follow'), icon: 'sparkles' });
      return d.done();
    },
  },
  {
    id: 'smp-ai-webinar', cat: 'event', ko: '업무용 AI 웨비나', en: 'AI at Work Webinar', size: '16:9', theme: 'neon',
    descKo: '발표자 소개, 목차, 사례 차트, 실습 단계, 질의응답', descEn: 'Speakers, agenda, adoption chart, hands-on steps and Q&A',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('업무용 AI 웨비나', 'AI at Work Webinar'), 'neon', { cover: 'band', style: 'side', transition: trans('push') });
      d.cover({ kicker: t('무료 웨비나', 'Free webinar'), title: t('업무에 바로 쓰는 생성형 AI', 'Generative AI You Can Use Tomorrow'), subtitle: t('2027년 1월 21일 오후 2시 · 온라인 (60분)', 'Jan 21, 2027 · 2 PM KST · Online (60 min)'), icon: 'robot', notes: t('시작 전 마이크와 화면 공유를 확인하세요.', 'Check mic and screen share before starting.') });
      d.team({ title: t('발표자', 'Speakers'), people: [{ name: t('서지훈', 'Jihoon Seo'), role: t('AI 컨설턴트', 'AI consultant'), bio: t('기업 120곳 AI 도입 자문', 'Advised 120 companies on AI') }, { name: t('문채원', 'Chaewon Moon'), role: t('업무 혁신 리드', 'Productivity lead'), bio: t('사내 AI 교육 2,000명 진행', 'Trained 2,000 staff on AI') }] });
      d.agenda({ title: t('오늘의 순서', 'Agenda'), items: [t('왜 지금 AI인가', 'Why AI now'), t('잘 묻는 법: 프롬프트 기초', 'Asking well: prompt basics'), t('실습: 회의록 요약', 'Hands-on: meeting notes'), t('보안과 주의 사항', 'Security and caveats'), t('질의응답', 'Q&A')] });
      d.chartSlide({ title: t('직무별 AI 활용률 (%)', 'AI use by role (%)'), chart: { kind: 'bar', categories: [t('마케팅', 'Marketing'), t('개발', 'Engineering'), t('영업', 'Sales'), t('인사', 'HR'), t('재무', 'Finance')], series: [{ name: '2025', values: [48, 61, 33, 27, 22] }, { name: '2026', values: [72, 84, 55, 46, 38] }], legend: 'bottom' }, points: [t('1년 사이 모든 직무에서 증가', 'Up in every role in one year'), t('가장 많이 쓰는 일: 요약과 초안', 'Top uses: summaries and drafts')], notes: t('가상의 사내 설문 결과입니다.', 'Figures from a fictional internal survey.') });
      d.process({ shape: 'snip2SameRect', title: t('실습: 좋은 프롬프트 4단계', 'Hands-on: a good prompt in 4 steps'), steps: [{ head: t('역할', 'Role'), body: t('“너는 회의 서기야”', '“You are a meeting scribe”') }, { head: t('맥락', 'Context'), body: t('회의 목적과 참석자', 'Purpose and attendees') }, { head: t('형식', 'Format'), body: t('“결정·할 일·기한 표로”', '“Table of decisions, tasks, dates”') }, { head: t('검토', 'Check'), body: t('사실 확인 후 공유', 'Verify, then share') }] });
      d.bullets({ title: t('보안 체크리스트', 'Security checklist'), items: [t('- 개인정보와 고객 정보는 입력하지 않기', '- Never paste personal or customer data'), t('- 회사가 승인한 도구만 사용', '- Use only approved tools'), t('- 결과물의 사실 관계는 반드시 확인', '- Always fact-check the output'), t('- 출처가 필요한 문서는 원문 인용', '- Cite originals where sources matter')], side: { icon: 'shield-check', caption: t('AI는 초안, 책임은 사람', 'AI drafts, people decide') } });
      d.closing({ title: t('질문해 주세요', 'Your questions'), sub: t('채팅 창에 질문을 남겨 주세요', 'Drop them in the chat'), contact: t('발표 자료: ai-webinar.example/slides', 'Slides: ai-webinar.example/slides'), icon: 'chat-dots' });
      return d.done();
    },
  },
  {
    id: 'smp-school-festival', cat: 'event', ko: '한빛 축제 안내', en: 'Hanbit School Festival', size: '16:9', theme: 'candy',
    descKo: '학교 축제 프로그램 카드, 부스 배치도, 시간표', descEn: 'Festival programme cards, booth map and timetable',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('한빛 축제', 'Hanbit Festival'), 'candy', { cover: 'corner', transition: trans('push') });
      d.cover({ kicker: t('제20회 한빛 축제', '20th Hanbit Festival'), title: t('우리들의 별빛 축제', 'Our Starlight Festival'), subtitle: t('2027년 5월 21일(금) · 한빛중학교 운동장과 강당', 'Fri, May 21, 2027 · Hanbit Middle School'), icon: 'flag' });
      d.cards({ title: t('프로그램', 'Programme'), items: [{ icon: 'music', head: t('무대 공연', 'Stage shows'), body: t('밴드·댄스·뮤지컬 12팀', '12 bands, dance and musical acts') }, { icon: 'utensils', head: t('먹거리 장터', 'Food market'), body: t('학부모회 떡볶이·주먹밥', 'Parents’ tteokbokki and rice balls') }, { icon: 'palette', head: t('작품 전시', 'Art show'), body: t('미술·사진 동아리 작품 80점', '80 works by art and photo clubs') }, { icon: 'trophy', head: t('반 대항 게임', 'Class games'), body: t('줄다리기, 이어달리기', 'Tug of war, relay') }] });
      d.grid({ title: t('부스 배치', 'Booth map'), cols: 3, cells: [{ head: t('1구역 체험', 'Zone 1 · Try it'), items: [t('VR 체험 (2-3반)', 'VR (class 2-3)'), t('페이스 페인팅', 'Face painting')], icon: 'sparkles' }, { head: t('2구역 놀이', 'Zone 2 · Games'), items: [t('방탈출 (3-1반)', 'Escape room (3-1)'), t('다트', 'Darts')], icon: 'puzzle' }, { head: t('3구역 과학', 'Zone 3 · Science'), items: [t('슬라임 만들기', 'Make slime'), t('로봇 축구', 'Robot soccer')], icon: 'atom' }, { head: t('4구역 먹거리', 'Zone 4 · Food'), items: [t('떡볶이·음료', 'Tteokbokki, drinks')], icon: 'coffee' }, { head: t('5구역 전시', 'Zone 5 · Art'), items: [t('강당 로비', 'Hall lobby')], icon: 'image' }, { head: t('본부', 'HQ'), items: [t('분실물·응급', 'Lost & found, first aid')], icon: 'medical' }] });
      d.tableSlide({ title: t('시간표', 'Timetable'), rows: [[t('시간', 'Time'), t('강당 무대', 'Hall stage'), t('운동장', 'Field')], ['10:00', t('개막식', 'Opening'), t('부스 운영 시작', 'Booths open')], ['11:00', t('밴드부 공연', 'School band'), t('반 대항 줄다리기', 'Tug of war')], ['13:00', t('댄스 경연', 'Dance contest'), t('이어달리기', 'Relay')], ['15:00', t('뮤지컬 「별」', 'Musical “Star”'), t('보물찾기', 'Treasure hunt')], ['16:30', t('시상·폐막', 'Awards & closing'), t('정리', 'Clean-up')]], cols: [0.8, 1.6, 1.6] });
      d.closing({ title: t('함께 즐겨요!', 'Come and have fun!'), sub: t('가족과 이웃 모두 환영합니다', 'Families and neighbours welcome'), contact: t('문의: 학생회 · 교무실 02-000-0000', 'Info: Student council · +82 2 000 0000'), icon: 'smile' });
      return d.done();
    },
  },
  // ───────────────────────── creative ─────────────────────────
  {
    id: 'smp-photo-story-seasons', cat: 'creative', ko: '사계절 사진 이야기', en: 'Four Seasons Photo Story', size: '16:9', theme: 'basic-black',
    descKo: '그림으로 그린 사계절 풍경과 짧은 글 (디졸브 전환)', descEn: 'Drawn four-season scenes with short texts (dissolve transitions)',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('사계절 이야기', 'Four Seasons'), 'basic-black', { cover: 'center' });
      d.cover({ kicker: t('사진 이야기', 'A photo story'), title: t('한 동네의 사계절', 'Four Seasons in One Town'), subtitle: t('같은 자리에서 1년 동안 바라본 풍경', 'One year, watched from the same spot'), icon: 'camera', notes: t('음악을 깔고 자동 넘김으로 보여 주면 좋습니다.', 'Play music and let it auto-advance.') });
      const sl = [
        ['field', t('봄', 'Spring'), t('언덕마다 들꽃이 피고, 아이들의 웃음소리가 바람을 타고 왔다.', 'Wildflowers on every hill, and children’s laughter on the wind.')],
        ['sea', t('여름', 'Summer'), t('해 질 녘 바다는 하루의 열기를 천천히 식혀 주었다.', 'At sunset the sea slowly cooled the heat of the day.')],
        ['forest', t('가을', 'Autumn'), t('숲길은 바스락거리는 소리로 가득했다. 걸음이 저절로 느려졌다.', 'The forest path was full of rustling. My steps slowed by themselves.')],
        ['night', t('겨울', 'Winter'), t('긴 밤, 창문마다 불빛이 켜지고 동네는 별처럼 반짝였다.', 'Long nights: every window lit, the town twinkling like stars.')],
      ];
      sl.forEach(([pic, title, cap], i) => {
        const s = d.photo({ layout: i % 2 ? 'left' : 'full', picture: pic, title, caption: cap, notes: cap });
        s.transition.advance.after = 6;
      });
      d.photo({ layout: 'trio', title: t('다시, 봄을 기다리며', 'Waiting for spring again'), pictures: ['mountain', 'city', 'field'], caption: [t('새벽', 'Dawn'), t('한낮', 'Noon'), t('저녁', 'Dusk')] });
      return d.done();
    },
  },
  {
    id: 'smp-storyboard-ad', cat: 'creative', ko: '30초 광고 스토리보드', en: '30-Second Ad Storyboard', size: '16:9', theme: 'paper',
    descKo: '텀블러 광고 9컷 스토리보드: 샷, 동작, 대사', descEn: 'Nine-frame tumbler ad storyboard: shots, action and lines',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('광고 스토리보드', 'Ad Storyboard'), 'paper', { cover: 'band', style: 'plain', transition: trans('push') });
      d.cover({ kicker: t('30초 TV·온라인 광고', '30-second TV & online spot'), title: t('「하루 종일 따뜻하게」', '“Warm All Day”'), subtitle: t('루미 텀블러 · 시안 2 · 감독 장도윤', 'Lumi Tumbler · Draft 2 · Dir. Doyun Jang'), icon: 'film' });
      d.storyboard({ title: t('1막 · 아침 (0–10초)', 'Act 1 · Morning (0–10 s)'), start: 1, frames: [
        { picture: 'city', shot: t('원경 · 3초', 'Wide · 3 s'), desc: t('겨울 아침 도시. 사람들이 바쁘게 걷는다.', 'Winter morning city; people rush by.') },
        { picture: 'placeholder', shot: t('클로즈업 · 3초', 'Close-up · 3 s'), desc: t('주인공이 텀블러에 커피를 붓는다. 김이 오른다.', 'Hero pours coffee into the tumbler; steam rises.') },
        { picture: 'placeholder', shot: t('중경 · 4초', 'Medium · 4 s'), desc: t('가방에 텀블러를 넣고 문을 나선다.', 'Tumbler into the bag; out the door.') },
      ] });
      d.storyboard({ title: t('2막 · 하루 (10–22초)', 'Act 2 · The day (10–22 s)'), start: 4, frames: [
        { picture: 'mountain', shot: t('원경 · 4초', 'Wide · 4 s'), desc: t('눈 덮인 산길 출장. 바람이 분다.', 'Snowy mountain site visit; wind blows.') },
        { picture: 'placeholder', shot: t('인서트 · 3초', 'Insert · 3 s'), desc: t('시계: 오후 3시. 텀블러 뚜껑을 연다.', 'Clock: 3 PM. She opens the lid.') },
        { picture: 'placeholder', shot: t('클로즈업 · 5초', 'Close-up · 5 s'), desc: t('여전히 김이 난다. 미소. 대사: “아직 따뜻해.”', 'Still steaming. Smile. Line: “Still warm.”') },
      ] });
      d.storyboard({ title: t('3막 · 저녁 (22–30초)', 'Act 3 · Evening (22–30 s)'), start: 7, frames: [
        { picture: 'night', shot: t('원경 · 3초', 'Wide · 3 s'), desc: t('퇴근길 야경. 불빛이 켜진다.', 'Night commute; lights come on.') },
        { picture: 'placeholder', shot: t('제품 · 3초', 'Product · 3 s'), desc: t('텀블러 회전 샷, 로고 등장.', 'Rotating product shot, logo appears.') },
        { picture: 'placeholder', shot: t('엔드 카드 · 2초', 'End card · 2 s'), desc: t('자막: “하루 종일 따뜻하게, 루미”', 'Super: “Warm all day. Lumi.”') },
      ] });
      return d.done();
    },
  },
  {
    id: 'smp-moodboard-cafe', cat: 'creative', ko: '동네 카페 브랜드 무드 보드', en: 'Neighbourhood Café Mood Board', size: '16:9', theme: 'autumn',
    descKo: '카페 브랜딩 무드 보드: 장면, 색상 견본, 키워드, 글꼴 방향', descEn: 'Café branding board: scenes, swatches, keywords and type direction',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('카페 무드 보드', 'Café Mood Board'), 'autumn', { cover: 'split', transition: trans('fade') });
      d.cover({ kicker: t('브랜드 무드 보드', 'Brand mood board'), title: t('카페 「느린 오후」', 'Café “Slow Afternoon”'), subtitle: t('햇살, 나무, 오래 머물고 싶은 동네 카페', 'Sunlight, wood, a café you want to stay in'), icon: 'coffee' });
      d.moodboard({ title: t('느린 오후의 분위기', 'The Slow Afternoon mood'), pictures: ['forest', 'field', 'sea'], swatches: ['#8b5e3c', '#d9a066', '#f3e3c3', '#556b2f', '#2f2a26'], words: [t('따뜻함', 'Warm'), t('나무 결', 'Wood grain'), t('햇살', 'Sunlit'), t('조용함', 'Quiet'), t('손글씨', 'Handwritten')], quote: t('“시계를 보지 않아도 되는 곳”', '“A place where you forget the clock”') });
      d.grid({ title: t('브랜드 방향', 'Brand direction'), cells: [{ head: t('색', 'Colour'), items: [t('나무색 + 크림, 포인트는 올리브', 'Wood + cream, olive accents')], icon: 'palette' }, { head: t('글꼴', 'Type'), items: [t('제목은 세리프, 메뉴는 손글씨', 'Serif headings, handwritten menus')], icon: 'pencil' }, { head: t('재질', 'Materials'), items: [t('원목, 리넨, 도자기', 'Oak, linen, ceramics')], icon: 'layers' }, { head: t('소리', 'Sound'), items: [t('어쿠스틱 재즈, 작은 볼륨', 'Soft acoustic jazz')], icon: 'music' }] });
      d.cards({ title: t('피해야 할 것', 'What to avoid'), items: [{ icon: 'ban', head: t('형광색', 'Neon colours'), body: t('차분함을 깨뜨림', 'Breaks the calm') }, { icon: 'ban', head: t('차가운 금속', 'Cold metal'), body: t('나무 소재와 충돌', 'Clashes with wood') }, { icon: 'ban', head: t('큰 음악', 'Loud music'), body: t('대화를 방해', 'Kills conversation') }] });
      return d.done();
    },
  },
  {
    id: 'smp-comic-cat', cat: 'creative', ko: '네 컷 만화: 고양이와 월요일', en: 'Comic: The Cat and Monday', size: '16:9', theme: 'basic-white',
    descKo: '말풍선·생각 풍선과 배경 그림이 있는 네 컷 만화 2편', descEn: 'Two four-panel comics with speech and thought balloons',
    build(lang) {
      const t = tr(lang), d = deck(lang, t('고양이와 월요일', 'The Cat and Monday'), 'basic-white', { cover: 'corner' });
      d.cover({ kicker: t('네 컷 만화', 'Four-panel comic'), title: t('고양이와 월요일', 'The Cat and Monday'), subtitle: t('글·그림 한도윤 · 2화 연재', 'Story & art by Doyun Han · 2 episodes'), icon: 'pet', notes: t('작가 소개 후 시작합니다.', 'Introduce the author first.') });
      characterSheet(d, t);
      d.comic({ title: t('고양이와 월요일 ① 알람', 'The Cat and Monday ① The Alarm'), notes: t('컷마다 클릭하면 하나씩 나타납니다.', 'Each click reveals the next panel.'), panels: [
        { bg: 'city', caption: t('월요일 아침 7시', 'Monday, 7 AM'), people: [{ x: 0.5, hair: '#111827' }], say: [{ text: t('5분만 더…', 'Five more minutes…') }] },
        { bg: 'plain', people: [{ x: 0.1, hair: '#111827' }, { x: 0.9, color: '#f59e0b', hair: '#f59e0b' }], say: [{ text: t('야옹!', 'Meow!'), right: true }, { text: t('나비야, 조용히…', 'Shh, Nabi…') }] },
        { bg: 'plain', people: [{ x: 0.5, hair: '#111827', sad: true }], say: [{ text: t('알람을 고양이가 껐다고?', 'The cat turned off my alarm?'), think: true }] },
        { bg: 'night', caption: t('결국…', 'In the end…'), people: [{ x: 0.2, hair: '#111827' }, { x: 0.85, color: '#f59e0b', hair: '#f59e0b' }], say: [{ text: t('지각이다!!', 'I’m late!!') }] },
      ] });
      d.comic({ title: t('고양이와 월요일 ② 출근길', 'The Cat and Monday ② The Commute'), panels: [
        { bg: 'city', people: [{ x: 0.4, hair: '#111827' }], say: [{ text: t('뛰자!', 'Run!') }] },
        { bg: 'forest', caption: t('지름길', 'A shortcut'), people: [{ x: 0.6, hair: '#111827' }], say: [{ text: t('여긴 어디지?', 'Where am I?'), think: true }] },
        { bg: 'plain', people: [{ x: 0.1, hair: '#111827' }, { x: 0.9, color: 'theme:accent3', hair: '#7c2d12' }], say: [{ text: t('늦었네요?', 'Late again?'), right: true }, { text: t('고양이가…', 'My cat…') }] },
        { bg: 'field', caption: t('그날 저녁', 'That evening'), people: [{ x: 0.5, hair: '#111827' }], say: [{ text: t('알람 두 개 맞춤!', 'Two alarms now!') }] },
      ] });
      return d.done();
    },
  },
  {
    id: 'smp-infographic-coffee', cat: 'creative', ko: '인포그래픽: 우리는 커피를 얼마나 마실까', en: 'Infographic: How Much Coffee We Drink', size: '9:16', theme: 'retro',
    descKo: '세로형 인포그래픽: 숫자 요약, 막대 차트, 건강한 커피 습관', descEn: 'Tall infographic: stats, bar chart and healthy coffee habits',
    build(lang) {
      const t = tr(lang), d = new Deck({ title: t('커피 인포그래픽', 'Coffee Infographic'), theme: 'retro', size: '9:16', lang });
      infographic(d, { icon: 'coffee', title: t('우리는 커피를\n얼마나 마실까?', 'How Much Coffee\nDo We Drink?'), sub: t('성인 1인 기준, 2025년 추정치', 'Per adult, 2025 estimates'), stats: [{ value: t('405잔', '405 cups'), label: t('1년에 마시는 커피', 'Coffee per year'), icon: 'coffee' }, { value: '1.1', label: t('하루 평균 잔 수', 'Cups per day'), icon: 'clock' }, { value: '68%', label: t('아이스 선호', 'Prefer iced'), icon: 'snowflake' }], chartTitle: t('가장 많이 마시는 커피 (%)', 'Most popular drinks (%)'), chart: { kind: 'bar', categories: [t('아메리카노', 'Americano'), t('카페라테', 'Latte'), t('믹스커피', 'Instant mix'), t('콜드브루', 'Cold brew'), t('기타', 'Other')], series: [{ name: '%', values: [46, 21, 17, 9, 7] }], legend: 'none', labels: true }, stepsTitle: t('건강한 커피 습관', 'Healthy coffee habits'), steps: [{ head: t('하루 400mg 이하', 'Under 400 mg a day'), body: t('아메리카노 약 3잔', 'About three americanos') }, { head: t('오후 2시 이후 줄이기', 'Cut back after 2 PM'), body: t('잠을 깊이 자려면', 'For deeper sleep') }, { head: t('물 한 잔 같이', 'Add a glass of water'), body: t('카페인은 이뇨 작용', 'Caffeine dehydrates') }, { head: t('시럽은 반만', 'Half the syrup'), body: t('당 섭취 줄이기', 'Less sugar') }], tip: t('디카페인으로 바꿔도 맛과 향은 거의 같아요.', 'Decaf keeps almost all the flavour.'), source: t('자료: 가상의 소비자 조사 (예시용)', 'Source: fictional consumer survey (example only)') });
      return d.done();
    },
  },
];
