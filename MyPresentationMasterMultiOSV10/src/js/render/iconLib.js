// Slide icon library for MySpeechMaster (DOM-free).
// Original simple line icons on a 24 × 24 grid. `svg` is the inner markup; the wrapper made by
// iconSvg() sets stroke="currentColor", fill="none", stroke-width 2, round caps and joins.
// Solid bits use fill="currentColor" explicitly.

export const ICON_CATS = [
  { id: 'people', ko: '사람', en: 'People' },
  { id: 'communication', ko: '커뮤니케이션', en: 'Communication' },
  { id: 'business', ko: '비즈니스', en: 'Business' },
  { id: 'charts', ko: '차트', en: 'Charts' },
  { id: 'tech', ko: '기술', en: 'Technology' },
  { id: 'media', ko: '미디어', en: 'Media' },
  { id: 'office', ko: '문서·교육', en: 'Documents & Education' },
  { id: 'travel', ko: '여행·교통', en: 'Travel & Transport' },
  { id: 'nature', ko: '자연·날씨', en: 'Nature & Weather' },
  { id: 'symbols', ko: '기호', en: 'Symbols' },
  { id: 'arrows', ko: '화살표', en: 'Arrows' },
  { id: 'health', ko: '건강·생활', en: 'Health & Life' },
];

const r1 = (v) => Math.round(v * 100) / 100;
function starPoints(cx, cy, R, r, n = 5) {
  const pts = [];
  for (let i = 0; i < n * 2; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / n, rad = i % 2 ? r : R;
    pts.push(`${r1(cx + rad * Math.cos(a))},${r1(cy + rad * Math.sin(a))}`);
  }
  return pts.join(' ');
}
function rays(cx, cy, r0, r1_, n, offDeg = 0) {
  let d = '';
  for (let i = 0; i < n; i++) {
    const a = ((offDeg + (360 * i) / n) * Math.PI) / 180;
    d += `M${r1(cx + r0 * Math.cos(a))} ${r1(cy + r0 * Math.sin(a))}L${r1(cx + r1_ * Math.cos(a))} ${r1(cy + r1_ * Math.sin(a))}`;
  }
  return d;
}
function gearPath(cx, cy, R, r, teeth) {
  const pts = [];
  const step = (2 * Math.PI) / teeth;
  for (let i = 0; i < teeth; i++) {
    const a = i * step;
    const q = step / 4;
    for (const [ang, rad] of [[a - q * 1.1, r], [a - q * 0.6, R], [a + q * 0.6, R], [a + q * 1.1, r]]) {
      pts.push(`${r1(cx + rad * Math.cos(ang))},${r1(cy + rad * Math.sin(ang))}`);
    }
  }
  return `<polygon points="${pts.join(' ')}"/>`;
}
const dot = (x, y, r = 1) => `<circle cx="${x}" cy="${y}" r="${r}" fill="currentColor" stroke="none"/>`;

const I = (cat, ko, en, svg) => ({ cat, ko, en, svg });

export const ICONS = {
  // people
  user: I('people', '사용자', 'User', '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/>'),
  users: I('people', '사용자들', 'Users', '<circle cx="9" cy="8" r="3.5"/><path d="M2 20c0-3.9 3.1-6 7-6s7 2.1 7 6"/><circle cx="17" cy="7.5" r="2.5"/><path d="M17.5 12.5c2.6.2 4.5 1.9 4.5 4.5"/>'),
  team: I('people', '팀', 'Team', '<circle cx="12" cy="7" r="3"/><circle cx="5" cy="10" r="2.2"/><circle cx="19" cy="10" r="2.2"/><path d="M7 20c0-3 2.2-5 5-5s5 2 5 5"/><path d="M1.5 19c0-2.2 1.5-3.8 3.5-3.8M22.5 19c0-2.2-1.5-3.8-3.5-3.8"/>'),
  'user-plus': I('people', '사용자 추가', 'Add User', '<circle cx="10" cy="8" r="4"/><path d="M2 21c0-4.4 3.6-7 8-7 1.8 0 3.4.5 4.6 1.3"/><path d="M19 14v6M16 17h6"/>'),
  'user-check': I('people', '사용자 확인', 'User Check', '<circle cx="10" cy="8" r="4"/><path d="M2 21c0-4.4 3.6-7 8-7 1.8 0 3.4.5 4.6 1.3"/><path d="M15.5 18l2 2 4-4.5"/>'),
  presenter: I('people', '발표자', 'Presenter', '<rect x="10" y="3" width="12" height="9" rx="1"/><circle cx="5" cy="8" r="2.5"/><path d="M1 21v-4c0-2.2 1.8-4 4-4s4 1.8 4 4v4"/><path d="M8 14.5l5-3"/>'),
  handshake: I('people', '악수', 'Handshake', '<path d="M2 8l4-2 3 1.5M22 8l-4-2-5 2-3 3c-.6.6-.6 1.4 0 2s1.4.6 2 0l2-1.5 4.5 4"/><path d="M2 8v7l2 .5 5 4c.7.5 1.6.4 2.1-.2l.4-.5"/><path d="M22 8v7l-2.5 1"/><path d="M8 17l1.5-1.5M10.5 18.5l1.5-1.5"/>'),
  'id-card': I('people', '신분증', 'ID Card', '<rect x="2" y="5" width="20" height="14" rx="2"/><circle cx="8" cy="11" r="2"/><path d="M5 16c.5-1.5 1.6-2.2 3-2.2s2.5.7 3 2.2M14 10h5M14 14h4"/>'),
  person: I('people', '사람', 'Person', '<circle cx="12" cy="4.5" r="2.5"/><path d="M8 9h8l-1 6h-2l-1 7-1-7H9z"/>'),
  org: I('people', '조직도', 'Org Chart', '<rect x="9" y="2" width="6" height="5" rx="1"/><rect x="2" y="17" width="6" height="5" rx="1"/><rect x="16" y="17" width="6" height="5" rx="1"/><path d="M12 7v5M5 17v-5h14v5"/>'),

  // communication
  chat: I('communication', '대화', 'Chat', '<path d="M5 3h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 4v-4a2 2 0 0 1-1-1.7V5a2 2 0 0 1 2-2z"/>'),
  'chat-dots': I('communication', '메시지', 'Message', '<path d="M5 3h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 4v-4a2 2 0 0 1-1-1.7V5a2 2 0 0 1 2-2z"/>' + dot(8, 10) + dot(12, 10) + dot(16, 10)),
  mail: I('communication', '메일', 'Mail', '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M3 6.5l9 6.5 9-6.5"/>'),
  phone: I('communication', '전화', 'Phone', '<path d="M5 3h3l2 5-2.5 1.5a11 11 0 0 0 7 7L16 14l5 2v3a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2z"/>'),
  'phone-mobile': I('communication', '휴대폰', 'Mobile Phone', '<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18.5h2"/>'),
  bell: I('communication', '알림', 'Bell', '<path d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>'),
  megaphone: I('communication', '확성기', 'Megaphone', '<path d="M3 10v4h3l9 5V5l-9 5z"/><path d="M6 14l1.2 5h3l-1-4.2M18.5 9a3.5 3.5 0 0 1 0 6"/>'),
  share: I('communication', '공유', 'Share', '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.7 10.6l6.6-4.2M8.7 13.4l6.6 4.2"/>'),
  link: I('communication', '링크', 'Link', '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.5 1.5"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.5-1.5"/>'),
  send: I('communication', '보내기', 'Send', '<path d="M21 3L3 10.5l7 3 3 7z"/><path d="M21 3L10 13.5"/>'),
  wifi: I('communication', '와이파이', 'Wi-Fi', '<path d="M2 9a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0"/>' + dot(12, 19.5, 1.2)),
  quote: I('communication', '인용', 'Quote', '<path d="M4 11h5v7H4zM4 11c0-3 1.5-5.2 4-6"/><path d="M14 11h5v7h-5zM14 11c0-3 1.5-5.2 4-6"/>'),
  globe: I('communication', '지구', 'Globe', '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3z"/>'),
  at: I('communication', '골뱅이', 'At Sign', '<circle cx="12" cy="12" r="4"/><path d="M16 8v5.5a2.5 2.5 0 0 0 5 0V12a9 9 0 1 0-3.5 7.1"/>'),

  // business
  briefcase: I('business', '서류 가방', 'Briefcase', '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M3 12.5h18"/>'),
  building: I('business', '건물', 'Building', '<path d="M4 21V3h11v18M15 9h5v12M2 21h20"/><path d="M8 7h3M8 11h3M8 15h3M18 13h0M18 17h0"/>'),
  home: I('business', '집', 'Home', '<path d="M3 11l9-8 9 8"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/>'),
  factory: I('business', '공장', 'Factory', '<path d="M2 21V10l5 3v-3l5 3v-3l5 3V3h3v18zM2 21h20"/><path d="M6 17h2M11 17h2"/>'),
  store: I('business', '상점', 'Store', '<path d="M3 9l2-5h14l2 5"/><path d="M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0"/><path d="M5 11.5V21h14v-9.5M10 21v-5h4v5"/>'),
  money: I('business', '지폐', 'Money', '<rect x="2" y="6" width="20" height="12" rx="1.5"/><circle cx="12" cy="12" r="3"/><path d="M6 9.5v0M18 14.5v0"/>'),
  coin: I('business', '동전', 'Coin', '<circle cx="12" cy="12" r="9"/><path d="M15 9.5c-.5-1-1.6-1.5-3-1.5-1.7 0-3 .8-3 2s1.3 1.7 3 2 3 .8 3 2-1.3 2-3 2c-1.4 0-2.5-.5-3-1.5M12 6.5v11"/>'),
  wallet: I('business', '지갑', 'Wallet', '<path d="M3 7a2 2 0 0 1 2-2h13v4"/><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M16 13.5h5"/>' + dot(17, 13.5)),
  'credit-card': I('business', '신용카드', 'Credit Card', '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20M6 15h4"/>'),
  cart: I('business', '장바구니', 'Cart', '<path d="M2 3h3l2.5 12h11l2.5-8H6.4"/><circle cx="9" cy="19.5" r="1.5"/><circle cx="17" cy="19.5" r="1.5"/>'),
  bag: I('business', '쇼핑백', 'Shopping Bag', '<path d="M5 7h14l1 14H4z"/><path d="M9 10V6a3 3 0 0 1 6 0v4"/>'),
  tag: I('business', '가격표', 'Price Tag', '<path d="M3 3h8l10 10-8 8L3 11z"/><circle cx="7.5" cy="7.5" r="1.5"/>'),
  percent: I('business', '퍼센트', 'Percent', '<path d="M19 5L5 19"/><circle cx="7" cy="7" r="2.5"/><circle cx="17" cy="17" r="2.5"/>'),
  scale: I('business', '저울', 'Balance', '<path d="M12 3v18M7 21h10M4 7h16"/><path d="M4 7l-2.5 6a2.5 2.5 0 0 0 5 0zM20 7l-2.5 6a2.5 2.5 0 0 0 5 0z"/>'),
  target: I('business', '목표', 'Target', '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/>' + dot(12, 12, 1.5)),
  trophy: I('business', '트로피', 'Trophy', '<path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8 21h8M10 17h4v4h-4z"/>'),
  rocket: I('business', '로켓', 'Rocket', '<path d="M12 2c3 2 5 5.5 5 10l-2 4H9l-2-4c0-4.5 2-8 5-10z"/><circle cx="12" cy="9" r="2"/><path d="M9 16l-3 2v-4l1.5-2M15 16l3 2v-4l-1.5-2M10.5 19l1.5 3 1.5-3"/>'),
  presentation: I('business', '프레젠테이션', 'Presentation', '<rect x="3" y="3" width="18" height="12" rx="1"/><path d="M12 15v3M8 21l4-3 4 3M7 11l3-3 2 2 4-4"/>'),
  calculator: I('business', '계산기', 'Calculator', '<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M8 6h8v3H8z"/>' + dot(9, 13) + dot(12, 13) + dot(15, 13) + dot(9, 17) + dot(12, 17) + dot(15, 17)),
  contract: I('business', '계약', 'Contract', '<path d="M6 2h9l4 4v16H6z"/><path d="M9 8h5M9 12h7M9 18c1-1.5 2-1.5 2.5 0s1.5 1.5 2.5 0 1.5-1 3 0"/>'),
  funnel: I('business', '깔때기', 'Funnel', '<path d="M3 4h18l-7 8v7l-4 2v-9z"/>'),
  crown: I('business', '왕관', 'Crown', '<path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z"/>'),
  gem: I('business', '보석', 'Gem', '<path d="M6 3h12l4 6-10 12L2 9z"/><path d="M2 9h20M8 9l4 12 4-12M9 3l-1 6M15 3l1 6"/>'),
  stairs: I('business', '계단', 'Steps', '<path d="M3 21h5v-5h5v-5h5V6h3"/>'),

  // charts
  'chart-bar': I('charts', '막대 차트', 'Bar Chart', '<path d="M3 3v18h18"/><path d="M7 17v-5M11 17V7M15 17v-8M19 17v-3"/>'),
  'chart-line': I('charts', '선 차트', 'Line Chart', '<path d="M3 3v18h18"/><path d="M6 15l4-5 4 3 6-7"/>'),
  'chart-pie': I('charts', '원형 차트', 'Pie Chart', '<path d="M11 4a8 8 0 1 0 9 9h-9z"/><path d="M14 2v8h8a8 8 0 0 0-8-8z"/>'),
  'chart-donut': I('charts', '도넛 차트', 'Donut Chart', '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="M12 3v5M20.6 14.5l-4.7-1.3"/>'),
  'chart-area': I('charts', '영역 차트', 'Area Chart', '<path d="M3 3v18h18"/><path d="M3 17l5-6 4 3 5-7 4 4v10H3z"/>'),
  'trend-up': I('charts', '상승', 'Trend Up', '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>'),
  'trend-down': I('charts', '하락', 'Trend Down', '<path d="M3 7l6 6 4-4 8 8"/><path d="M15 17h6v-6"/>'),
  dashboard: I('charts', '대시보드', 'Dashboard', '<path d="M3 17a9 9 0 1 1 18 0"/><path d="M12 17l4-6"/>' + dot(12, 17, 1.5)),
  table: I('charts', '표', 'Table', '<rect x="3" y="4" width="18" height="16" rx="1.5"/><path d="M3 9h18M3 14.5h18M9 9v11M15 9v11"/>'),

  // technology
  gear: I('tech', '설정', 'Gear', gearPath(12, 12, 10, 7.6, 8) + '<circle cx="12" cy="12" r="3"/>'),
  sliders: I('tech', '조정', 'Sliders', '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>'),
  lock: I('tech', '자물쇠', 'Lock', '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
  unlock: I('tech', '잠금 해제', 'Unlock', '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.6-1.7"/>'),
  key: I('tech', '열쇠', 'Key', '<circle cx="7.5" cy="15.5" r="4.5"/><path d="M10.7 12.3L20 3M16 7l3 3M13.5 9.5l2 2"/>'),
  shield: I('tech', '방패', 'Shield', '<path d="M12 3l8 3v6c0 5-3.5 8-8 9.5C7.5 20 4 17 4 12V6z"/>'),
  'shield-check': I('tech', '보안', 'Security', '<path d="M12 3l8 3v6c0 5-3.5 8-8 9.5C7.5 20 4 17 4 12V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>'),
  cloud: I('tech', '클라우드', 'Cloud', '<path d="M7 19a4.5 4.5 0 0 1-.6-9A6 6 0 0 1 18 9a4.5 4.5 0 0 1-.5 10z"/>'),
  database: I('tech', '데이터베이스', 'Database', '<ellipse cx="12" cy="5.5" rx="8" ry="3"/><path d="M4 5.5v13c0 1.7 3.6 3 8 3s8-1.3 8-3v-13M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>'),
  server: I('tech', '서버', 'Server', '<rect x="3" y="3" width="18" height="8" rx="1.5"/><rect x="3" y="13" width="18" height="8" rx="1.5"/>' + dot(7, 7) + dot(7, 17) + '<path d="M11 7h6M11 17h6"/>'),
  laptop: I('tech', '노트북', 'Laptop', '<rect x="4" y="4" width="16" height="11" rx="1"/><path d="M2 19h20l-2-4H4z"/>'),
  monitor: I('tech', '모니터', 'Monitor', '<rect x="2" y="3" width="20" height="13" rx="1.5"/><path d="M8 21h8M12 16v5"/>'),
  tablet: I('tech', '태블릿', 'Tablet', '<rect x="4" y="2" width="16" height="20" rx="2"/>' + dot(12, 18.5)),
  cpu: I('tech', '프로세서', 'Processor', '<rect x="6" y="6" width="12" height="12" rx="1.5"/><rect x="9.5" y="9.5" width="5" height="5"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>'),
  code: I('tech', '코드', 'Code', '<path d="M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16"/>'),
  terminal: I('tech', '터미널', 'Terminal', '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M6 9l3 3-3 3M12 15h6"/>'),
  robot: I('tech', '로봇', 'Robot', '<rect x="4" y="8" width="16" height="12" rx="2"/><path d="M12 4v4M9 17h6M2 12v4M22 12v4"/><circle cx="12" cy="3" r="1"/>' + dot(9, 13, 1.5) + dot(15, 13, 1.5)),
  battery: I('tech', '배터리', 'Battery', '<rect x="2" y="7" width="17" height="10" rx="2"/><path d="M22 10.5v3M5.5 10v4M9 10v4M12.5 10v4"/>'),
  plug: I('tech', '플러그', 'Plug', '<path d="M9 2v5M15 2v5M6 7h12v4a6 6 0 0 1-12 0zM12 17v5"/>'),
  printer: I('tech', '프린터', 'Printer', '<path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M6 14h12v7H6z"/>'),
  sparkles: I('tech', 'AI', 'AI Sparkles', '<path d="M11 3l1.8 5.2L18 10l-5.2 1.8L11 17l-1.8-5.2L4 10l5.2-1.8z"/><path d="M19 14l.8 2.2L22 17l-2.2.8L19 20l-.8-2.2L16 17l2.2-.8z"/>'),
  network: I('tech', '네트워크', 'Network', '<circle cx="12" cy="5" r="2.5"/><circle cx="5" cy="19" r="2.5"/><circle cx="19" cy="19" r="2.5"/><path d="M10.8 7.2l-4.6 9.6M13.2 7.2l4.6 9.6M7.5 19h9"/>'),

  // media
  camera: I('media', '카메라', 'Camera', '<path d="M3 8a2 2 0 0 1 2-2h2.5L9 4h6l1.5 2H19a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><circle cx="12" cy="13" r="4"/>'),
  image: I('media', '그림', 'Image', '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M21 16l-5-5-9 9"/>'),
  video: I('media', '비디오', 'Video', '<rect x="2" y="6" width="14" height="12" rx="2"/><path d="M16 10l6-3v10l-6-3z"/>'),
  film: I('media', '필름', 'Film', '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M7 3v18M17 3v18M3 8h4M3 12h4M3 16h4M17 8h4M17 12h4M17 16h4"/>'),
  music: I('media', '음악', 'Music', '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>'),
  mic: I('media', '마이크', 'Microphone', '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4M8 22h8"/>'),
  headphones: I('media', '헤드폰', 'Headphones', '<path d="M3 18v-6a9 9 0 0 1 18 0v6"/><rect x="2" y="14" width="5" height="7" rx="1.5"/><rect x="17" y="14" width="5" height="7" rx="1.5"/>'),
  volume: I('media', '소리', 'Volume', '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>'),
  play: I('media', '재생', 'Play', '<path d="M7 4l13 8-13 8z"/>'),
  pause: I('media', '일시 정지', 'Pause', '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>'),
  stop: I('media', '정지', 'Stop', '<rect x="5" y="5" width="14" height="14" rx="1.5"/>'),
  'play-circle': I('media', '재생 버튼', 'Play Button', '<circle cx="12" cy="12" r="9"/><path d="M10 8l6 4-6 4z"/>'),
  palette: I('media', '팔레트', 'Palette', '<path d="M12 3a9 9 0 0 0 0 18c1.5 0 2-1 2-2s-1-1.5-1-2.5 1-1.5 2-1.5h2a4 4 0 0 0 4-4c0-4.4-4-8-9-8z"/>' + dot(7.5, 11, 1.2) + dot(10, 7, 1.2) + dot(15, 7.5, 1.2)),
  brush: I('media', '붓', 'Brush', '<path d="M20 3L10 13"/><path d="M10 13c-2-1-5 0-5 3 0 2-1 3-3 4 4 1 9 0 9-4z"/>'),

  // documents & education
  book: I('office', '책', 'Book', '<path d="M4 4.5A1.5 1.5 0 0 1 5.5 3H20v15H5.5A1.5 1.5 0 0 0 4 19.5z"/><path d="M4 19.5A1.5 1.5 0 0 0 5.5 21H20v-3"/>'),
  'book-open': I('office', '펼친 책', 'Open Book', '<path d="M2 5h6a4 4 0 0 1 4 4v12a3 3 0 0 0-3-3H2zM22 5h-6a4 4 0 0 0-4 4v12a3 3 0 0 1 3-3h7z"/>'),
  graduation: I('office', '졸업', 'Graduation', '<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c2 2 10 2 12 0v-5M22 9v6"/>'),
  pencil: I('office', '연필', 'Pencil', '<path d="M4 20l1-5L16 4l4 4L9 19z"/><path d="M14 6l4 4M4 20l5-1"/>'),
  document: I('office', '문서', 'Document', '<path d="M6 2h8l5 5v15H6z"/><path d="M14 2v5h5M9 13h7M9 17h7"/>'),
  folder: I('office', '폴더', 'Folder', '<path d="M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/>'),
  clipboard: I('office', '클립보드', 'Clipboard', '<rect x="5" y="4" width="14" height="18" rx="2"/><path d="M9 2.5h6v3H9zM8 10h8M8 14h8M8 18h5"/>'),
  checklist: I('office', '체크리스트', 'Checklist', '<path d="M3 6l1.5 1.5L7 5M3 12l1.5 1.5L7 11M3 18l1.5 1.5L7 17M10 6h11M10 12h11M10 18h11"/>'),
  search: I('office', '검색', 'Search', '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/>'),
  paperclip: I('office', '클립', 'Paperclip', '<path d="M20 11l-8.5 8.5a5 5 0 0 1-7-7L13 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L14 7"/>'),
  bookmark: I('office', '책갈피', 'Bookmark', '<path d="M6 3h12v18l-6-4.5L6 21z"/>'),
  calendar: I('office', '달력', 'Calendar', '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
  'calendar-check': I('office', '일정 확인', 'Scheduled', '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M9 15l2 2 4-4"/>'),
  clock: I('office', '시계', 'Clock', '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  hourglass: I('office', '모래시계', 'Hourglass', '<path d="M6 3h12M6 21h12M7 3v3l5 6 5-6V3M7 21v-3l5-6 5 6v3"/>'),
  stopwatch: I('office', '스톱워치', 'Stopwatch', '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2M10 2h4M12 2v3"/>'),
  flask: I('office', '실험', 'Science', '<path d="M9 2h6M10 2v6L4 19a2 2 0 0 0 1.8 3h12.4a2 2 0 0 0 1.8-3L14 8V2"/><path d="M7 15h10"/>'),
  atom: I('office', '원자', 'Atom', '<ellipse cx="12" cy="12" rx="10" ry="4"/><ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(60 12 12)"/><ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(120 12 12)"/>' + dot(12, 12, 1.5)),
  idea: I('office', '아이디어', 'Idea', '<path d="M9.5 21h5M10 18h4"/><path d="M9 15.5c-1.3-1-2-2.4-2-4a5 5 0 0 1 10 0c0 1.6-.7 3-2 4v2.5H9z"/><path d="M12 1.5v1.5M4 4l1 1M20 4l-1 1M1.5 11.5H3M21 11.5h1.5"/>'),
  lightbulb: I('office', '전구', 'Light Bulb', '<path d="M9 18h6M10 21h4"/><path d="M8 15c-1.8-1.4-3-3.4-3-5.8a7 7 0 0 1 14 0c0 2.4-1.2 4.4-3 5.8v1H8z"/>'),
  puzzle: I('office', '퍼즐', 'Puzzle', '<path d="M4 7h4a2 2 0 1 1 4 0h4v4a2 2 0 1 1 0 4v4h-4a2 2 0 1 0-4 0H4v-4a2 2 0 1 0 0-4z"/>'),

  // travel & transport
  car: I('travel', '자동차', 'Car', '<path d="M3 16v-4l2-5a2 2 0 0 1 1.9-1.4h10.2A2 2 0 0 1 19 7l2 5v4a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zM3 12h18"/><circle cx="7.5" cy="17.5" r="2"/><circle cx="16.5" cy="17.5" r="2"/>'),
  truck: I('travel', '트럭', 'Truck', '<path d="M2 6h12v10H2zM14 9h4l3 4v3h-7"/><circle cx="6" cy="17.5" r="2"/><circle cx="17" cy="17.5" r="2"/>'),
  bus: I('travel', '버스', 'Bus', '<rect x="4" y="3" width="16" height="15" rx="2.5"/><path d="M4 11h16M7 18v3M17 18v3"/>' + dot(8, 14.5) + dot(16, 14.5)),
  bike: I('travel', '자전거', 'Bicycle', '<circle cx="5.5" cy="16.5" r="3.5"/><circle cx="18.5" cy="16.5" r="3.5"/><path d="M5.5 16.5l4-7h6l3 7M9.5 9.5l3 7M14 6h3"/>'),
  plane: I('travel', '비행기', 'Airplane', '<path d="M12 2c1 0 1.5 1 1.5 2v5l8 5v2l-8-2.5V18l2.5 2v1.5L12 20.5l-4 1V20l2.5-2v-4.5L2.5 16v-2l8-5V4c0-1 .5-2 1.5-2z"/>'),
  ship: I('travel', '배', 'Ship', '<path d="M3 14h18l-2.5 6h-13z"/><path d="M6 14V9h12v5M12 9V4M9 6h6"/>'),
  train: I('travel', '기차', 'Train', '<rect x="5" y="3" width="14" height="14" rx="3"/><path d="M5 10h14M8 21l2-4M16 21l-2-4"/>' + dot(9, 13.5) + dot(15, 13.5)),
  'map-pin': I('travel', '위치', 'Map Pin', '<path d="M12 22s7-6.5 7-12a7 7 0 0 0-14 0c0 5.5 7 12 7 12z"/><circle cx="12" cy="10" r="2.5"/>'),
  map: I('travel', '지도', 'Map', '<path d="M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3z"/><path d="M9 3v15M15 6v15"/>'),
  compass: I('travel', '나침반', 'Compass', '<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>'),
  flag: I('travel', '깃발', 'Flag', '<path d="M5 21V4"/><path d="M5 4h12l-2 4 2 4H5"/>'),
  suitcase: I('travel', '여행 가방', 'Suitcase', '<rect x="5" y="7" width="14" height="13" rx="2"/><path d="M9 7V4h6v3M9 11v5M15 11v5M8 20v1.5M16 20v1.5"/>'),
  mountain: I('travel', '산', 'Mountain', '<path d="M2 20l7-12 4 6 3-4 6 10z"/>'),

  // nature & weather
  sun: I('nature', '해', 'Sun', '<circle cx="12" cy="12" r="4"/>' + `<path d="${rays(12, 12, 6.5, 9.5, 8)}"/>`),
  moon: I('nature', '달', 'Moon', '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>'),
  'cloud-rain': I('nature', '비', 'Rain', '<path d="M7 15a4 4 0 0 1-.5-8A5.5 5.5 0 0 1 17 6.5 4 4 0 0 1 17.5 15z"/><path d="M8 18l-1 3M12 18l-1 3M16 18l-1 3"/>'),
  snowflake: I('nature', '눈', 'Snowflake', `<path d="${rays(12, 12, 0, 10, 6, 90)}M12 5l-2-2M12 5l2-2M12 19l-2 2M12 19l2 2"/>`),
  umbrella: I('nature', '우산', 'Umbrella', '<path d="M3 12a9 9 0 0 1 18 0z"/><path d="M12 12v7a2 2 0 0 1-4 0M12 2v1"/>'),
  water: I('nature', '물', 'Water Drop', '<path d="M12 3C9 7.5 6 10.5 6 14.5a6 6 0 0 0 12 0C18 10.5 15 7.5 12 3z"/>'),
  waves: I('nature', '파도', 'Waves', '<path d="M2 9c2.5 0 2.5-2 5-2s2.5 2 5 2 2.5-2 5-2 2.5 2 5 2M2 15c2.5 0 2.5-2 5-2s2.5 2 5 2 2.5-2 5-2 2.5 2 5 2"/>'),
  wind: I('nature', '바람', 'Wind', '<path d="M3 8h11a3 3 0 1 0-3-3M3 12h16a3 3 0 1 1-3 3M3 16h7"/>'),
  fire: I('nature', '불', 'Fire', '<path d="M12 22c-4 0-7-2.7-7-6.5 0-3.5 2.5-5.5 4-8 .5 2 1.5 3 3 3.5C12 8 13 5 12 2c4 2.5 7 7 7 12.5 0 4.5-3 7.5-7 7.5z"/>'),
  bolt: I('nature', '번개', 'Bolt', '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>'),
  leaf: I('nature', '잎', 'Leaf', '<path d="M5 19C5 10 10 4 20 4c0 10-6 15-13 15z"/><path d="M5 19l9-9"/>'),
  tree: I('nature', '나무', 'Tree', '<path d="M12 22v-6M12 2L5 11h3l-4 5h16l-4-5h3z"/>'),
  sprout: I('nature', '새싹', 'Sprout', '<path d="M12 21v-9"/><path d="M12 12c0-4-3-6-7-6 0 4 3 6 7 6zM12 10c0-3.5 2.5-6 7-6 0 4-3 6-7 6z"/>'),
  flower: I('nature', '꽃', 'Flower', '<circle cx="12" cy="9" r="2.5"/><path d="M12 6.5a3 3 0 1 1 2.4-1.2M14.4 8.2a3 3 0 1 1 .2 3.6M12.9 11.4a3 3 0 1 1-3.4 1M9.6 10.8a3 3 0 1 1-.9-3.5M9.8 7.6a3 3 0 1 1 2.2-1.1"/><path d="M12 11.5V22M12 18c-2 0-3.5-1-4-3M12 17c1.5 0 3-1 3.5-2.5"/>'),
  earth: I('nature', '지구 환경', 'Earth', '<circle cx="12" cy="12" r="9"/><path d="M5 7c2 1 3 1 4 3s-1 3 0 5 3 1 3 4M14 3.5c-1 2 0 3 2 3.5s3 2 2 4-2 1.5-1 4 2 1 3 1"/>'),
  thermometer: I('nature', '온도', 'Temperature', '<path d="M14 14.8V4a2 2 0 0 0-4 0v10.8a4 4 0 1 0 4 0z"/><path d="M12 10v7"/>'),
  recycle: I('nature', '재활용', 'Recycle', '<path d="M7 19H4.5a1.5 1.5 0 0 1-1.3-2.2L6 12M9.5 6.5l1.2-2a1.5 1.5 0 0 1 2.6 0L16 9M17 19h2.5a1.5 1.5 0 0 0 1.3-2.2L19.5 14"/><path d="M4 9l2 3 3-1.5M14.5 9.5L16 9l.5-3.5M14 16.5l-3 2.5 3 2.5M11 19h6"/>'),

  // symbols
  check: I('symbols', '확인', 'Check', '<path d="M4 12.5l5 5L20 6.5"/>'),
  'check-circle': I('symbols', '완료', 'Done', '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l3 3 5-6"/>'),
  cross: I('symbols', '취소', 'Cross', '<path d="M6 6l12 12M18 6L6 18"/>'),
  'cross-circle': I('symbols', '오류', 'Error', '<circle cx="12" cy="12" r="9"/><path d="M9 9l6 6M15 9l-6 6"/>'),
  plus: I('symbols', '더하기', 'Plus', '<path d="M12 5v14M5 12h14"/>'),
  minus: I('symbols', '빼기', 'Minus', '<path d="M5 12h14"/>'),
  star: I('symbols', '별', 'Star', `<polygon points="${starPoints(12, 12.6, 10, 4.2)}"/>`),
  heart: I('symbols', '하트', 'Heart', '<path d="M12 20s-8-4.8-8-10.5A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 8 2.5C20 15.2 12 20 12 20z"/>'),
  'thumbs-up': I('symbols', '좋아요', 'Thumbs Up', '<path d="M7 10v11H3V10zM7 10l4-7c1.5 0 2.5 1 2.5 2.5V9h5.5a2 2 0 0 1 2 2.3l-1.4 7.5a2 2 0 0 1-2 1.7H7"/>'),
  smile: I('symbols', '미소', 'Smile', '<circle cx="12" cy="12" r="9"/><path d="M8 14.5c1 1.4 2.4 2 4 2s3-.6 4-2"/>' + dot(9, 9.5, 1.2) + dot(15, 9.5, 1.2)),
  warning: I('symbols', '경고', 'Warning', '<path d="M12 3L2 20h20z"/><path d="M12 10v4"/>' + dot(12, 17, 1.1)),
  info: I('symbols', '정보', 'Info', '<circle cx="12" cy="12" r="9"/><path d="M12 11v6"/>' + dot(12, 7.5, 1.2)),
  question: I('symbols', '질문', 'Question', '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6"/>' + dot(12, 17, 1.1)),
  ban: I('symbols', '금지', 'Prohibited', '<circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/>'),
  medal: I('symbols', '메달', 'Medal', '<circle cx="12" cy="15" r="6"/><path d="M8 3h3l1.5 6M16 3h-3l-1.5 6"/><path d="M12 12.5l.8 1.6 1.7.2-1.2 1.2.3 1.7-1.6-.8-1.6.8.3-1.7-1.2-1.2 1.7-.2z"/>'),
  gift: I('symbols', '선물', 'Gift', '<rect x="3" y="9" width="18" height="4"/><path d="M5 13v8h14v-8M12 9v12"/><path d="M12 9c-1-3-5-5-6-3s2 3 6 3zM12 9c1-3 5-5 6-3s-2 3-6 3z"/>'),
  infinity: I('symbols', '무한', 'Infinity', '<path d="M12 12c-2-2.7-3.5-4-5.5-4a4 4 0 0 0 0 8c2 0 3.5-1.3 5.5-4s3.5-4 5.5-4a4 4 0 0 1 0 8c-2 0-3.5-1.3-5.5-4z"/>'),
  hashtag: I('symbols', '해시태그', 'Hashtag', '<path d="M9 3L7 21M17 3l-2 18M4 8.5h17M3 15.5h17"/>'),
  layers: I('symbols', '레이어', 'Layers', '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 12.5l9 5 9-5M3 17l9 5 9-5"/>'),
  grid: I('symbols', '격자', 'Grid', '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>'),
  cube: I('symbols', '제품', 'Package', '<path d="M12 2l9 5v10l-9 5-9-5V7z"/><path d="M3 7l9 5 9-5M12 12v10"/>'),
  eye: I('symbols', '보기', 'Eye', '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  magnet: I('symbols', '자석', 'Magnet', '<path d="M5 3v9a7 7 0 0 0 14 0V3h-4v9a3 3 0 0 1-6 0V3z"/><path d="M5 7h4M15 7h4"/>'),
  wrench: I('symbols', '도구', 'Tool', '<path d="M15 3a5 5 0 0 0-4.6 6.9L3 17.3 6.7 21l7.4-7.4A5 5 0 0 0 21 9l-3 3-3-1-1-3 3-3a5 5 0 0 0-2-2z"/>'),
  scissors: I('symbols', '가위', 'Scissors', '<circle cx="6" cy="7" r="3"/><circle cx="6" cy="17" r="3"/><path d="M8.5 8.5L20 18M8.5 15.5L20 6"/>'),
  filter: I('symbols', '필터', 'Filter', '<path d="M4 6h16M7 12h10M10 18h4"/>'),

  // arrows
  'arrow-right': I('arrows', '오른쪽 화살표', 'Arrow Right', '<path d="M4 12h16M14 6l6 6-6 6"/>'),
  'arrow-left': I('arrows', '왼쪽 화살표', 'Arrow Left', '<path d="M20 12H4M10 6l-6 6 6 6"/>'),
  'arrow-up': I('arrows', '위쪽 화살표', 'Arrow Up', '<path d="M12 20V4M6 10l6-6 6 6"/>'),
  'arrow-down': I('arrows', '아래쪽 화살표', 'Arrow Down', '<path d="M12 4v16M6 14l6 6 6-6"/>'),
  refresh: I('arrows', '새로 고침', 'Refresh', '<path d="M20 11a8 8 0 0 0-14.5-4.5L4 8M4 3v5h5M4 13a8 8 0 0 0 14.5 4.5L20 16M20 21v-5h-5"/>'),
  download: I('arrows', '다운로드', 'Download', '<path d="M12 3v12M7 10l5 5 5-5M4 20h16"/>'),
  upload: I('arrows', '업로드', 'Upload', '<path d="M12 15V3M7 8l5-5 5 5M4 20h16"/>'),
  exchange: I('arrows', '교환', 'Exchange', '<path d="M4 8h15l-3.5-3.5M20 16H5l3.5 3.5"/>'),
  expand: I('arrows', '확대', 'Expand', '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>'),
  cycle: I('arrows', '순환', 'Cycle', '<path d="M12 4a8 8 0 0 1 7.5 5.2M20 15a8 8 0 0 1-6.5 4.8M8 19a8 8 0 0 1-3.6-9.5"/><path d="M17 9.5h3V6.5M15.5 22l-2-2 2-2M2.5 12l2-2.5 2.5 1.5"/>'),
  'external-link': I('arrows', '외부 링크', 'External Link', '<path d="M14 3h7v7M21 3l-9 9"/><path d="M19 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5"/>'),

  // health & life
  medical: I('health', '의료', 'Medical', '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M12 7v10M7 12h10"/>'),
  pulse: I('health', '맥박', 'Pulse', '<path d="M2 12h4l2-5 4 10 2-5h8"/>'),
  'heart-pulse': I('health', '건강', 'Health', '<path d="M12 20s-8-4.8-8-10.5A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 8 2.5C20 15.2 12 20 12 20z"/><path d="M5 12h3l1.5-2.5 2 4.5 1.5-2h6"/>'),
  pill: I('health', '알약', 'Pill', '<rect x="2.5" y="8.5" width="19" height="7" rx="3.5" transform="rotate(-45 12 12)"/><path d="M8.5 8.5l7 7"/>'),
  coffee: I('health', '커피', 'Coffee', '<path d="M4 9h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z"/><path d="M17 10h1.5a2.5 2.5 0 0 1 0 5H17M8 2c0 2 1 2 1 4M12 2c0 2 1 2 1 4M3 22h15"/>'),
  utensils: I('health', '식사', 'Dining', '<path d="M7 2v20M4 2v5a3 3 0 0 0 6 0V2M17 22V2c-2.5 1-4 4-4 8h4"/>'),
  dumbbell: I('health', '운동', 'Fitness', '<path d="M6 7v10M18 7v10M3 9.5v5M21 9.5v5M6 12h12"/>'),
  bed: I('health', '침대', 'Bed', '<path d="M3 5v15M3 16h18v4M21 16v-4a3 3 0 0 0-3-3h-7v7"/><circle cx="7" cy="11.5" r="2"/>'),
  accessibility: I('health', '접근성', 'Accessibility', '<circle cx="12" cy="4" r="2"/><path d="M4 8l8 1.5L20 8M12 9.5V15l-3 6M12 15l3 6"/>'),
  baby: I('health', '아기', 'Baby', '<circle cx="12" cy="12" r="9"/><path d="M9.5 15c.7.7 1.5 1 2.5 1s1.8-.3 2.5-1M12 3c-1 1.5-.5 3 1 3"/>' + dot(9, 11, 1) + dot(15, 11, 1)),
  pet: I('health', '반려동물', 'Pet', '<ellipse cx="12" cy="16" rx="4.5" ry="3.8"/><circle cx="5" cy="11" r="2"/><circle cx="19" cy="11" r="2"/><circle cx="9" cy="6" r="2"/><circle cx="15" cy="6" r="2"/>'),
};

/** Full SVG markup for an icon (unknown names render a question mark). */
export function iconSvg(name, color = 'currentColor', size = 24) {
  const ic = ICONS[name] || ICONS.question;
  const sz = typeof size === 'number' && Number.isFinite(size) ? String(size) : String(size ?? 24).replace(/[^0-9.%a-z]/gi, '') || '24';
  const col = String(color || 'currentColor').replace(/["<>]/g, '');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="none" stroke="${col}" color="${col}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ic.svg}</svg>`;
}
