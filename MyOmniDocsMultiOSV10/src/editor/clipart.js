// The pictures of the Insert panel's Pictures tab: ready-made shapes, icons, signs and decorations, each
// drawn in a 100 × 100 box; every group holds a multiple of 6 (the panel shows six to a row). A click
// puts one in the document as a picture in the chosen colour. `fill` / `stroke` in the markup are
// "currentFill" / "currentStroke": replaced by the colours when inserted.
const F = 'currentFill';
const S = 'currentStroke';
/** A line that must show even when the default stroke is none. */
const SB = 'currentStrokeOrBlack';

export const LIBRARY_GROUPS = [
  { id: 'basic', icon: 'shapeStar', ko: '기본 도형', en: 'Basic shapes' },
  { id: 'arrows', icon: 'arrowRight', ko: '화살표', en: 'Arrows' },
  { id: 'flow', icon: 'flowchart', ko: '순서도', en: 'Flowchart' },
  { id: 'callouts', icon: 'callout', ko: '말풍선·배너', en: 'Callouts & banners' },
  { id: 'icons', icon: 'iconGrid', ko: '아이콘', en: 'Icons' },
  { id: 'nature', icon: 'leaf', ko: '자연·날씨', en: 'Nature & weather' },
  { id: 'signs', icon: 'warning', ko: '표지', en: 'Signs' },
  { id: 'deco', icon: 'sparkles', ko: '장식', en: 'Decorations' },
  { id: 'emoji', icon: 'emoji', ko: '이모티콘', en: 'Emoji' },
];

const item = (group, id, ko, en, svg) => ({ group, id, ko, en, svg });

const r1 = (v) => Math.round(v * 10) / 10;
/** A point on a circle around (50, 50): angle in degrees, clockwise from 12 o'clock. */
const at = (radius, deg, cx = 50, cy = 50) => `${r1(cx + radius * Math.sin((deg * Math.PI) / 180))} ${r1(cy - radius * Math.cos((deg * Math.PI) / 180))}`;
/** A regular polygon with n corners in the box. */
const ngon = (n, radius = 46) => `M${Array.from({ length: n }, (_, i) => at(radius, (360 / n) * i)).join('L')}Z`;
/** A star with n points (outer and inner radius), centred on (cx, cy). */
const starD = (n, outer, inner, cx = 50, cy = 50) => `M${Array.from({ length: n * 2 }, (_, i) => at(i % 2 ? inner : outer, (180 / n) * i, cx, cy)).join('L')}Z`;
/** A ring sector (radiation sign blades). */
const sector = (a0, a1, inner, outer) => `M${at(inner, a0)}L${at(outer, a0)}A${outer} ${outer} 0 0 1 ${at(outer, a1)}L${at(inner, a1)}A${inner} ${inner} 0 0 0 ${at(inner, a0)}Z`;
/** An emoji in the system's colour emoji font. */
const emoji = (id, ko, en, ch) => item('emoji', id, ko, en, `<text x="50" y="54" font-size="78" text-anchor="middle" dominant-baseline="middle" font-family="Segoe UI Emoji, Apple Color Emoji, Noto Color Emoji, sans-serif">${ch}</text>`);

export const LIBRARY = [
  // basic
  item('basic', 'square', '정사각형', 'Square', `<rect x="5" y="5" width="90" height="90" fill="${F}" stroke="${S}"/>`),
  item('basic', 'rounded', '둥근 사각형', 'Rounded square', `<rect x="5" y="5" width="90" height="90" rx="18" fill="${F}" stroke="${S}"/>`),
  item('basic', 'circle', '원', 'Circle', `<circle cx="50" cy="50" r="45" fill="${F}" stroke="${S}"/>`),
  item('basic', 'triangle', '삼각형', 'Triangle', `<path d="M50 6L95 92H5Z" fill="${F}" stroke="${S}"/>`),
  item('basic', 'rightTriangle', '직각 삼각형', 'Right triangle', `<path d="M8 8V92H92Z" fill="${F}" stroke="${S}"/>`),
  item('basic', 'diamond', '마름모', 'Diamond', `<path d="M50 4L96 50L50 96L4 50Z" fill="${F}" stroke="${S}"/>`),
  item('basic', 'pentagon', '오각형', 'Pentagon', `<path d="M50 5L95 38L78 92H22L5 38Z" fill="${F}" stroke="${S}"/>`),
  item('basic', 'hexagon', '육각형', 'Hexagon', `<path d="M27 8H73L96 50L73 92H27L4 50Z" fill="${F}" stroke="${S}"/>`),
  item('basic', 'octagon', '팔각형', 'Octagon', `<path d="M32 4H68L96 32V68L68 96H32L4 68V32Z" fill="${F}" stroke="${S}"/>`),
  item('basic', 'star5', '별', 'Star', `<path d="M50 4L61.8 37.6L97.6 38.2L69 59.8L79.4 94L50 73.6L20.6 94L31 59.8L2.4 38.2L38.2 37.6Z" fill="${F}" stroke="${S}"/>`),
  item('basic', 'star6', '육각 별', 'Six-pointed star', `<path d="M50 4L61.5 30L90 27L73 50L90 73L61.5 70L50 96L38.5 70L10 73L27 50L10 27L38.5 30Z" fill="${F}" stroke="${S}"/>`),
  item('basic', 'heart', '하트', 'Heart', `<path d="M50 90C20 68 5 50 5 31C5 15 17 6 30 6C40 6 46 12 50 20C54 12 60 6 70 6C83 6 95 15 95 31C95 50 80 68 50 90Z" fill="${F}" stroke="${S}"/>`),
  item('basic', 'ring', '고리', 'Ring', `<path d="M50 5A45 45 0 1 1 49.9 5ZM50 27A23 23 0 1 0 50.1 27Z" fill="${F}" fill-rule="evenodd" stroke="${S}"/>`),
  item('basic', 'cross', '십자', 'Cross', `<path d="M36 5H64V36H95V64H64V95H36V64H5V36H36Z" fill="${F}" stroke="${S}"/>`),
  item('basic', 'crescent', '초승달', 'Crescent', `<path d="M60 6A44 44 0 1 0 94 70A36 36 0 1 1 60 6Z" fill="${F}" stroke="${S}"/>`),
  item('basic', 'parallelogram', '평행사변형', 'Parallelogram', `<path d="M25 20H95L75 80H5Z" fill="${F}" stroke="${S}"/>`),
  item('basic', 'trapezoid', '사다리꼴', 'Trapezoid', `<path d="M25 20H75L95 80H5Z" fill="${F}" stroke="${S}"/>`),
  item('basic', 'pie', '부채꼴', 'Pie', `<path d="M50 50L50 5A45 45 0 1 1 5 50Z" fill="${F}" stroke="${S}"/>`),
  item('basic', 'ellipse', '타원', 'Ellipse', `<ellipse cx="50" cy="50" rx="46" ry="30" fill="${F}" stroke="${S}"/>`),
  item('basic', 'semicircle', '반원', 'Semicircle', `<path d="M4 72A46 46 0 0 1 96 72Z" fill="${F}" stroke="${S}"/>`),
  item('basic', 'heptagon', '칠각형', 'Heptagon', `<path d="${ngon(7)}" fill="${F}" stroke="${S}"/>`),
  item('basic', 'decagon', '십각형', 'Decagon', `<path d="${ngon(10)}" fill="${F}" stroke="${S}"/>`),
  item('basic', 'star4', '네 꼭지 별', 'Four-pointed star', `<path d="${starD(4, 46, 16)}" fill="${F}" stroke="${S}"/>`),
  item('basic', 'star8', '여덟 꼭지 별', 'Eight-pointed star', `<path d="${starD(8, 46, 26)}" fill="${F}" stroke="${S}"/>`),
  // arrows
  item('arrows', 'arrowRight', '오른쪽 화살표', 'Right arrow', `<path d="M5 35H58V12L95 50L58 88V65H5Z" fill="${F}" stroke="${S}"/>`),
  item('arrows', 'arrowLeft', '왼쪽 화살표', 'Left arrow', `<path d="M95 35H42V12L5 50L42 88V65H95Z" fill="${F}" stroke="${S}"/>`),
  item('arrows', 'arrowUp', '위쪽 화살표', 'Up arrow', `<path d="M35 95V42H12L50 5L88 42H65V95Z" fill="${F}" stroke="${S}"/>`),
  item('arrows', 'arrowDouble', '양방향 화살표', 'Double arrow', `<path d="M5 50L30 22V38H70V22L95 50L70 78V62H30V78Z" fill="${F}" stroke="${S}"/>`),
  item('arrows', 'chevron', '갈매기 화살표', 'Chevron', `<path d="M5 10H60L95 50L60 90H5L40 50Z" fill="${F}" stroke="${S}"/>`),
  item('arrows', 'curvedArrow', '굽은 화살표', 'Curved arrow', `<path d="M10 85C10 40 40 22 70 22V8L95 32L70 56V42C48 42 30 55 30 85Z" fill="${F}" stroke="${S}"/>`),
  item('arrows', 'uturn', 'U턴 화살표', 'U-turn arrow', `<path d="M20 95V40C20 18 35 8 52 8C69 8 84 18 84 40V60H96L74 88L52 60H64V40C64 32 59 28 52 28C45 28 40 32 40 40V95Z" fill="${F}" stroke="${S}"/>`),
  item('arrows', 'circularArrow', '원형 화살표', 'Circular arrow', `<path d="M50 12A38 38 0 1 0 88 50H74A24 24 0 1 1 50 26V40L72 19L50 -2Z" transform="translate(0 6)" fill="${F}" stroke="${S}"/>`),
  item('arrows', 'lineArrow', '선 화살표', 'Line arrow', `<path d="M8 50H88M66 28L90 50L66 72" fill="none" stroke="${SB}" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>`),
  item('arrows', 'fourWay', '네 방향 화살표', 'Four-way arrow', `<path d="M50 3L66 20H57V43H80V34L97 50L80 66V57H57V80H66L50 97L34 80H43V57H20V66L3 50L20 34V43H43V20H34Z" fill="${F}" stroke="${S}"/>`),
  item('arrows', 'arrowDown', '아래 화살표', 'Down arrow', `<path d="M35 4H65V60H86L50 96L14 60H35Z" fill="${F}" stroke="${S}"/>`),
  item('arrows', 'arrowUpDown', '위아래 화살표', 'Up-down arrow', `<path d="M50 4L80 32H62V68H80L50 96L20 68H38V32H20Z" fill="${F}" stroke="${S}"/>`),
  item('arrows', 'arrowDiagonal', '대각선 화살표', 'Diagonal arrow', `<path d="M30 92L8 70L54 24L38 8H92V62L76 46Z" fill="${F}" stroke="${S}"/>`),
  item('arrows', 'arrowNotched', '홈 화살표', 'Notched arrow', `<path d="M4 30H60V12L96 50L60 88V70H4L18 50Z" fill="${F}" stroke="${S}"/>`),
  item('arrows', 'arrowPentagon', '오각 화살표', 'Pentagon arrow', `<path d="M4 24H70L96 50L70 76H4Z" fill="${F}" stroke="${S}"/>`),
  item('arrows', 'arrowhead', '화살촉', 'Arrowhead', `<path d="M10 10L94 50L10 90L30 50Z" fill="${F}" stroke="${S}"/>`),
  item('arrows', 'arrowTurn', '꺾인 화살표', 'Turn arrow', `<path d="M14 92V50C14 30 28 20 48 20H64V4L94 32L64 60V44H48C40 44 38 46 38 52V92Z" fill="${F}" stroke="${S}"/>`),
  item('arrows', 'chevronDouble', '이중 갈매기', 'Double chevron', `<path d="M6 14H34L62 50L34 86H6L34 50Z M42 14H70L98 50L70 86H42L70 50Z" fill="${F}" stroke="${S}"/>`),
  // flowchart
  item('flow', 'process', '처리', 'Process', `<rect x="5" y="22" width="90" height="56" fill="${F}" stroke="${S}"/>`),
  item('flow', 'decision', '판단', 'Decision', `<path d="M50 12L95 50L50 88L5 50Z" fill="${F}" stroke="${S}"/>`),
  item('flow', 'terminal', '시작/끝', 'Terminal', `<rect x="5" y="28" width="90" height="44" rx="22" fill="${F}" stroke="${S}"/>`),
  item('flow', 'data', '데이터', 'Data', `<path d="M22 25H95L78 75H5Z" fill="${F}" stroke="${S}"/>`),
  item('flow', 'document', '문서', 'Document', `<path d="M5 15H95V75C75 65 60 90 40 82C25 76 15 72 5 78Z" fill="${F}" stroke="${S}"/>`),
  item('flow', 'database', '데이터베이스', 'Database', `<path d="M10 22C10 10 90 10 90 22V78C90 90 10 90 10 78Z M10 22C10 34 90 34 90 22" fill="${F}" stroke="${S}"/>`),
  item('flow', 'predefined', '정의된 처리', 'Predefined process', `<path d="M5 22H95V78H5Z M17 22V78 M83 22V78" fill="${F}" stroke="${S}"/>`),
  item('flow', 'manual', '수동 입력', 'Manual input', `<path d="M5 40L95 22V78H5Z" fill="${F}" stroke="${S}"/>`),
  item('flow', 'delay', '지연', 'Delay', `<path d="M5 22H60A28 28 0 0 1 60 78H5Z" fill="${F}" stroke="${S}"/>`),
  item('flow', 'connector', '연결자', 'Connector', `<circle cx="50" cy="50" r="28" fill="${F}" stroke="${S}"/>`),
  item('flow', 'offPage', '다른 쪽 연결', 'Off-page connector', `<path d="M10 6H90V64L50 94L10 64Z" fill="${F}" stroke="${S}"/>`),
  item('flow', 'preparation', '준비', 'Preparation', `<path d="M24 22H76L96 50L76 78H24L4 50Z" fill="${F}" stroke="${S}"/>`),
  // callouts
  item('callouts', 'speech', '말풍선', 'Speech bubble', `<path d="M15 10H85A10 10 0 0 1 95 20V62A10 10 0 0 1 85 72H45L22 92L28 72H15A10 10 0 0 1 5 62V20A10 10 0 0 1 15 10Z" fill="${F}" stroke="${S}"/>`),
  item('callouts', 'thought', '생각 풍선', 'Thought bubble', `<path d="M30 70C12 70 5 55 14 45C4 32 18 15 32 22C38 8 62 8 68 22C82 14 96 30 86 44C96 56 84 72 68 68C62 78 42 80 30 70Z M22 82A6 6 0 1 1 22.1 82Z M10 94A4 4 0 1 1 10.1 94Z" fill="${F}" stroke="${S}"/>`),
  item('callouts', 'roundCallout', '둥근 설명선', 'Round callout', `<path d="M50 8C76 8 94 24 94 44C94 64 76 80 50 80C44 80 39 79 34 78L12 94L20 72C10 64 6 54 6 44C6 24 24 8 50 8Z" fill="${F}" stroke="${S}"/>`),
  item('callouts', 'ribbon', '리본 배너', 'Ribbon banner', `<path d="M15 30H85V65H15Z M15 38H2L10 52L2 66H15 M85 38H98L90 52L98 66H85" fill="${F}" stroke="${S}"/>`),
  item('callouts', 'tag', '꼬리표', 'Tag', `<path d="M5 30H70L95 50L70 70H5Z M74 50A5 5 0 1 0 73.9 50Z" fill="${F}" fill-rule="evenodd" stroke="${S}"/>`),
  item('callouts', 'badge', '배지', 'Badge', `<path d="M50 3L60 13L74 10L78 24L92 28L89 42L97 50L89 58L92 72L78 76L74 90L60 87L50 97L40 87L26 90L22 76L8 72L11 58L3 50L11 42L8 28L22 24L26 10L40 13Z" fill="${F}" stroke="${S}"/>`),
  item('callouts', 'scroll', '두루마리', 'Scroll', `<path d="M15 15H80A8 8 0 0 1 80 31V85H20A8 8 0 0 1 20 69V15A8 8 0 0 0 15 15Z" fill="${F}" stroke="${S}"/>`),
  item('callouts', 'rectCallout', '사각 말풍선', 'Rectangle callout', `<path d="M6 8H94V68H44L26 92L30 68H6Z" fill="${F}" stroke="${S}"/>`),
  item('callouts', 'ovalCallout', '타원 말풍선', 'Oval callout', `<path d="M30 82C14 76 4 62 4 46C4 22 25 6 50 6S96 22 96 46S75 86 50 86C46 86 42 86 38 85L16 96Z" fill="${F}" stroke="${S}"/>`),
  item('callouts', 'wavyBanner', '물결 배너', 'Wavy banner', `<path d="M4 22C24 10 36 34 52 22S80 10 96 22V78C76 90 64 66 48 78S20 90 4 78Z" fill="${F}" stroke="${S}"/>`),
  item('callouts', 'arrowLabel', '화살표 표지', 'Arrow label', `<path d="M6 20H62V8L94 50L62 92V80H6Z" fill="${F}" stroke="${S}"/>`),
  item('callouts', 'burstLabel', '터지는 표지', 'Burst label', `<path d="${starD(12, 47, 37)}" fill="${F}" stroke="${S}"/>`),
  // icons
  item('icons', 'home', '집', 'Home', `<path d="M50 8L94 46H80V92H58V64H42V92H20V46H6Z" fill="${F}" stroke="${S}"/>`),
  item('icons', 'user', '사람', 'Person', `<circle cx="50" cy="30" r="20" fill="${F}" stroke="${S}"/><path d="M12 94C12 70 30 56 50 56C70 56 88 70 88 94Z" fill="${F}" stroke="${S}"/>`),
  item('icons', 'gear', '톱니바퀴', 'Gear', `<path d="M43 4H57L59 16L69 20L79 12L89 22L81 32L85 42L97 44V58L85 60L81 70L89 80L79 90L69 82L59 86L57 97H43L41 86L31 82L21 90L11 80L19 70L15 60L3 58V44L15 42L19 32L11 22L21 12L31 20L41 16Z M50 33A17 17 0 1 0 50.1 33Z" fill="${F}" fill-rule="evenodd" stroke="${S}"/>`),
  item('icons', 'mail', '편지', 'Mail', `<rect x="5" y="20" width="90" height="62" rx="6" fill="${F}" stroke="${S}"/><path d="M8 24L50 56L92 24" fill="none" stroke="${SB}" stroke-width="4"/>`),
  item('icons', 'phone', '전화', 'Phone', `<path d="M28 6L40 30L30 38C36 52 48 64 62 70L70 60L94 72L90 88C88 94 82 96 76 95C42 90 10 58 5 24C4 18 6 12 12 10Z" fill="${F}" stroke="${S}"/>`),
  item('icons', 'search', '돋보기', 'Magnifier', `<path d="M42 6A36 36 0 1 1 41.9 6Z M42 20A22 22 0 1 0 42.1 20Z M66 60L94 88L86 96L58 68Z" fill="${F}" fill-rule="evenodd" stroke="${S}"/>`),
  item('icons', 'lock', '자물쇠', 'Lock', `<path d="M28 44V30A22 22 0 0 1 72 30V44H62V30A12 12 0 0 0 38 30V44Z" fill="${F}" stroke="${S}"/><rect x="18" y="44" width="64" height="50" rx="6" fill="${F}" stroke="${S}"/>`),
  item('icons', 'bell', '종', 'Bell', `<path d="M50 6C66 6 76 18 76 36V58L88 76H12L24 58V36C24 18 34 6 50 6Z M40 82H60A10 10 0 0 1 40 82Z" fill="${F}" stroke="${S}"/>`),
  item('icons', 'camera', '카메라', 'Camera', `<path d="M8 28H28L36 16H64L72 28H92V86H8Z M50 38A18 18 0 1 0 50.1 38Z" fill="${F}" fill-rule="evenodd" stroke="${S}"/>`),
  item('icons', 'music', '음표', 'Music note', `<path d="M38 12L88 4V68A14 12 0 1 1 78 56.5V24L48 29V78A14 12 0 1 1 38 66.5Z" fill="${F}" stroke="${S}"/>`),
  item('icons', 'cart', '장바구니', 'Cart', `<path d="M4 12H18L30 66H82L94 26H24" fill="none" stroke="${SB}" stroke-width="7" stroke-linejoin="round"/><circle cx="36" cy="84" r="8" fill="${F}" stroke="${S}"/><circle cx="76" cy="84" r="8" fill="${F}" stroke="${S}"/>`),
  item('icons', 'calendar', '달력', 'Calendar', `<rect x="8" y="16" width="84" height="78" rx="6" fill="${F}" stroke="${S}"/><path d="M8 36H92M28 6V24M72 6V24" fill="none" stroke="${SB}" stroke-width="6"/>`),
  item('icons', 'pin', '위치', 'Map pin', `<path d="M50 96C50 96 14 58 14 36A36 36 0 0 1 86 36C86 58 50 96 50 96Z M50 22A14 14 0 1 0 50.1 22Z" fill="${F}" fill-rule="evenodd" stroke="${S}"/>`),
  item('icons', 'chat', '대화', 'Chat', `<path d="M10 10H90V66H44L22 88V66H10Z" fill="${F}" stroke="${S}"/>`),
  item('icons', 'check', '확인 표시', 'Check mark', `<path d="M6 52L20 38L40 58L80 14L94 28L40 86Z" fill="${F}" stroke="${S}"/>`),
  item('icons', 'close', 'X 표시', 'Cross mark', `<path d="M18 4L50 36L82 4L96 18L64 50L96 82L82 96L50 64L18 96L4 82L36 50L4 18Z" fill="${F}" stroke="${S}"/>`),
  item('icons', 'play', '재생', 'Play', `<path d="M20 8L90 50L20 92Z" fill="${F}" stroke="${S}"/>`),
  item('icons', 'bolt', '번개', 'Lightning', `<path d="M58 4L14 56H44L36 96L86 38H54Z" fill="${F}" stroke="${S}"/>`),
  item('icons', 'cloudIcon', '클라우드', 'Cloud', `<path d="M26 82C12 82 4 72 4 60C4 48 14 40 25 41C28 25 40 16 54 16C70 16 82 28 83 42C93 43 98 52 98 61C98 72 90 82 78 82Z" fill="${F}" stroke="${S}"/>`),
  item('icons', 'flag', '깃발', 'Flag', `<path d="M14 96V6M14 10C40 -2 52 24 86 12V56C52 68 40 42 14 54" fill="${F}" stroke="${S}" stroke-width="3"/>`),
  item('icons', 'download', '내려받기', 'Download', `<path d="M40 6H60V44H78L50 74L22 44H40Z M10 80H90V94H10Z" fill="${F}" stroke="${S}"/>`),
  item('icons', 'upload', '올리기', 'Upload', `<path d="M50 6L78 36H60V70H40V36H22Z M10 80H90V94H10Z" fill="${F}" stroke="${S}"/>`),
  item('icons', 'trash', '휴지통', 'Trash', `<path d="M30 8H70V16H90V26H10V16H30Z M18 30H82L76 94H24Z" fill="${F}" stroke="${S}"/>`),
  item('icons', 'eye', '눈', 'Eye', `<path d="M4 50C20 22 80 22 96 50C80 78 20 78 4 50Z" fill="${F}" stroke="${S}"/><circle cx="50" cy="50" r="15" fill="#ffffff" stroke="${S}"/><circle cx="50" cy="50" r="7" fill="#222222"/>`),
  // nature
  item('nature', 'sun', '해', 'Sun', `<circle cx="50" cy="50" r="22" fill="${F}" stroke="${S}"/><path d="M50 4V18M50 82V96M4 50H18M82 50H96M17 17L27 27M73 73L83 83M83 17L73 27M27 73L17 83" fill="none" stroke="${SB}" stroke-width="6" stroke-linecap="round"/>`),
  item('nature', 'moon', '달', 'Moon', `<path d="M64 6A44 44 0 1 0 94 72A38 38 0 0 1 64 6Z" fill="${F}" stroke="${S}"/>`),
  item('nature', 'cloud', '구름', 'Cloud', `<path d="M26 80C12 80 5 70 5 59C5 47 15 40 26 41C29 26 41 18 54 18C69 18 80 29 81 42C92 43 96 52 96 60C96 71 88 80 76 80Z" fill="${F}" stroke="${S}"/>`),
  item('nature', 'rain', '비', 'Rain', `<path d="M26 60C12 60 5 52 5 42C5 32 15 26 26 27C29 14 41 6 54 6C69 6 80 16 81 28C92 29 96 36 96 43C96 52 88 60 76 60Z M28 70L22 88M50 70L44 88M72 70L66 88" fill="${F}" stroke="${S}" stroke-width="3"/>`),
  item('nature', 'snowflake', '눈송이', 'Snowflake', `<path d="M50 4V96M10 27L90 73M10 73L90 27M40 10L50 20L60 10M40 90L50 80L60 90" fill="none" stroke="${SB}" stroke-width="6" stroke-linecap="round"/>`),
  item('nature', 'leaf', '나뭇잎', 'Leaf', `<path d="M10 90C10 40 40 8 92 8C92 60 60 90 10 90Z M10 90L60 40" fill="${F}" stroke="${S}" stroke-width="3"/>`),
  item('nature', 'tree', '나무', 'Tree', `<path d="M50 4L86 56H66L90 80H58V96H42V80H10L34 56H14Z" fill="${F}" stroke="${S}"/>`),
  item('nature', 'flower', '꽃', 'Flower', `<path d="M50 30C44 6 56 6 50 30C66 10 74 20 54 36C78 32 76 46 54 46C72 62 62 70 50 52C38 70 28 62 46 46C24 46 22 32 46 36C26 20 34 10 50 30Z" fill="${F}" stroke="${S}"/><circle cx="50" cy="40" r="7" fill="#ffd54a" stroke="${S}"/><path d="M50 52V96" fill="none" stroke="#2e7d32" stroke-width="4"/>`),
  item('nature', 'drop', '물방울', 'Drop', `<path d="M50 4C50 4 16 46 16 64A34 34 0 0 0 84 64C84 46 50 4 50 4Z" fill="${F}" stroke="${S}"/>`),
  item('nature', 'flame', '불꽃', 'Flame', `<path d="M50 96C26 96 14 80 14 62C14 42 32 32 34 8C48 18 54 30 52 44C58 38 62 32 62 24C78 36 86 50 86 64C86 82 72 96 50 96Z" fill="${F}" stroke="${S}"/>`),
  item('nature', 'mountain', '산', 'Mountains', `<path d="M2 90L34 30L52 60L66 40L98 90Z" fill="${F}" stroke="${S}"/>`),
  item('nature', 'wave', '물결', 'Wave', `<path d="M2 60C14 44 26 44 38 60S62 76 74 60S90 44 98 52V90H2Z" fill="${F}" stroke="${S}"/>`),
  item('nature', 'rainbow', '무지개', 'Rainbow', `<path d="M6 82A44 44 0 0 1 94 82" fill="none" stroke="#e53935" stroke-width="8"/><path d="M14 82A36 36 0 0 1 86 82" fill="none" stroke="#fb8c00" stroke-width="8"/><path d="M22 82A28 28 0 0 1 78 82" fill="none" stroke="#fdd835" stroke-width="8"/><path d="M30 82A20 20 0 0 1 70 82" fill="none" stroke="#43a047" stroke-width="8"/><path d="M38 82A12 12 0 0 1 62 82" fill="none" stroke="#1e88e5" stroke-width="8"/>`),
  item('nature', 'storm', '폭풍', 'Storm', `<path d="M26 62C14 62 6 54 6 44C6 34 14 26 24 27C28 16 38 10 50 10C64 10 74 20 76 32C88 32 96 40 96 50C96 58 90 62 82 62Z" fill="${F}" stroke="${S}"/><path d="M52 56L38 80H50L44 98L66 70H54L60 56Z" fill="#ffca28" stroke="#8d6e00" stroke-width="2"/>`),
  item('nature', 'umbrella', '우산', 'Umbrella', `<path d="M4 50C4 24 26 6 50 6S96 24 96 50C88 44 80 44 72 50C66 44 58 44 50 50C42 44 34 44 28 50C20 44 12 44 4 50Z" fill="${F}" stroke="${S}"/><path d="M50 50V84C50 92 38 92 38 84" fill="none" stroke="${SB}" stroke-width="6" stroke-linecap="round"/>`),
  item('nature', 'apple', '사과', 'Apple', `<path d="M50 28C40 18 14 20 12 46C10 70 28 94 42 92C46 92 48 90 50 90C52 90 54 92 58 92C72 94 90 70 88 46C86 20 60 18 50 28Z" fill="${F}" stroke="${S}"/><path d="M52 26C52 14 60 6 70 6C70 18 62 26 52 26Z" fill="#43a047"/>`),
  item('nature', 'paw', '발자국', 'Paw print', `<ellipse cx="50" cy="68" rx="24" ry="20" fill="${F}" stroke="${S}"/><circle cx="20" cy="42" r="10" fill="${F}" stroke="${S}"/><circle cx="38" cy="22" r="10" fill="${F}" stroke="${S}"/><circle cx="62" cy="22" r="10" fill="${F}" stroke="${S}"/><circle cx="80" cy="42" r="10" fill="${F}" stroke="${S}"/>`),
  item('nature', 'mushroom', '버섯', 'Mushroom', `<path d="M38 50H62V88C62 94 38 94 38 88Z" fill="#f5e6c8" stroke="${S}"/><path d="M6 52C6 26 26 8 50 8S94 26 94 52Z" fill="${F}" stroke="${S}"/>`),
  // signs
  item('signs', 'warning', '주의', 'Warning', `<path d="M50 6L96 90H4Z" fill="#ffcc00" stroke="#222" stroke-width="4" stroke-linejoin="round"/><path d="M46 34H54L52 66H48Z M50 72A5 5 0 1 1 49.9 72Z" fill="#222"/>`),
  item('signs', 'noEntry', '진입 금지', 'No entry', `<circle cx="50" cy="50" r="45" fill="#d32f2f"/><rect x="18" y="42" width="64" height="16" fill="#fff"/>`),
  item('signs', 'info', '정보', 'Information', `<circle cx="50" cy="50" r="45" fill="#1976d2"/><path d="M44 42H56V80H44Z M50 18A7 7 0 1 1 49.9 18Z" fill="#fff"/>`),
  item('signs', 'ok', '확인', 'OK', `<circle cx="50" cy="50" r="45" fill="#2e7d32"/><path d="M26 52L42 68L76 32" fill="none" stroke="#fff" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>`),
  item('signs', 'stop', '정지', 'Stop', `<path d="M32 4H68L96 32V68L68 96H32L4 68V32Z" fill="#c62828" stroke="#fff" stroke-width="3"/><text x="50" y="60" font-family="Arial, sans-serif" font-size="26" font-weight="bold" fill="#fff" text-anchor="middle">STOP</text>`),
  item('signs', 'question', '물음', 'Question', `<circle cx="50" cy="50" r="45" fill="#6a1b9a"/><text x="50" y="68" font-family="Arial, sans-serif" font-size="52" font-weight="bold" fill="#fff" text-anchor="middle">?</text>`),
  item('signs', 'recycle', '재활용', 'Recycle', `<path d="M50 8L64 32H56L70 56L82 50L72 30L80 26L94 52L74 80V70H58V56H74L60 34H40L28 56L34 60L20 64L12 46L20 50L36 24H28Z" fill="#2e7d32"/>`),
  item('signs', 'power', '전원', 'Power', `<path d="M30 22A36 36 0 1 0 70 22" fill="none" stroke="${SB}" stroke-width="9" stroke-linecap="round"/><path d="M50 6V48" stroke="${SB}" stroke-width="9" stroke-linecap="round"/>`),
  item('signs', 'firstAid', '응급', 'First aid', `<rect x="5" y="5" width="90" height="90" rx="16" fill="#2e7d32"/><path d="M40 18H60V40H82V60H60V82H40V60H18V40H40Z" fill="#ffffff"/>`),
  item('signs', 'radiation', '방사능', 'Radiation', `<circle cx="50" cy="50" r="46" fill="#fdd835" stroke="#222222" stroke-width="3"/><path d="${sector(-30, 30, 12, 38)}${sector(90, 150, 12, 38)}${sector(210, 270, 12, 38)}" fill="#222222"/><circle cx="50" cy="50" r="8" fill="#222222"/>`),
  item('signs', 'exit', '비상구', 'Exit', `<rect x="5" y="18" width="90" height="64" rx="8" fill="#2e7d32"/><text x="50" y="60" font-family="Arial, sans-serif" font-size="28" font-weight="bold" fill="#ffffff" text-anchor="middle">EXIT</text>`),
  item('signs', 'wifi', '와이파이', 'Wi-Fi', `<path d="M14 42C34 22 66 22 86 42M26 56C40 42 60 42 74 56M38 70C46 62 54 62 62 70" fill="none" stroke="${SB}" stroke-width="8" stroke-linecap="round"/><circle cx="50" cy="84" r="7" fill="${SB}"/>`),
  // decorations
  item('deco', 'sparkle', '반짝임', 'Sparkle', `<path d="M50 4C54 38 62 46 96 50C62 54 54 62 50 96C46 62 38 54 4 50C38 46 46 38 50 4Z" fill="${F}" stroke="${S}"/>`),
  item('deco', 'burst', '폭발', 'Burst', `<path d="M50 2L58 30L84 14L70 40L98 44L72 58L90 82L62 72L58 98L46 74L22 92L30 64L2 62L26 46L8 22L36 30Z" fill="${F}" stroke="${S}"/>`),
  item('deco', 'swirl', '소용돌이', 'Swirl', `<path d="M50 50C50 44 58 44 58 50C58 60 42 60 42 50C42 36 66 36 66 50C66 68 34 68 34 50C34 28 74 28 74 50C74 76 26 76 26 50C26 20 82 20 82 50" fill="none" stroke="${SB}" stroke-width="5" stroke-linecap="round"/>`),
  item('deco', 'frame', '액자', 'Frame', `<path d="M4 4H96V96H4Z M16 16V84H84V16Z" fill="${F}" fill-rule="evenodd" stroke="${S}"/>`),
  item('deco', 'dots', '점 무늬', 'Dots', [10, 30, 50, 70, 90].flatMap((x) => [10, 30, 50, 70, 90].map((y) => `<circle cx="${x}" cy="${y}" r="5" fill="${F}"/>`)).join('')),
  item('deco', 'zigzag', '지그재그', 'Zigzag', `<path d="M4 60L20 40L36 60L52 40L68 60L84 40L96 55" fill="none" stroke="${SB}" stroke-width="7" stroke-linejoin="round"/>`),
  item('deco', 'flourish', '꽃 장식', 'Flourish', `<path d="M4 50C20 30 34 30 42 44C48 54 40 62 34 56C28 50 38 40 50 50C62 60 72 50 66 44C60 38 52 46 58 56C66 70 80 70 96 50" fill="none" stroke="${SB}" stroke-width="4" stroke-linecap="round"/>`),
  item('deco', 'laurel', '월계관', 'Laurel', [0, 1, 2, 3, 4, 5].map((i) => `<ellipse cx="${30 - i * 2}" cy="${20 + i * 12}" rx="5" ry="10" transform="rotate(${-40 + i * 12} ${30 - i * 2} ${20 + i * 12})" fill="${F}"/><ellipse cx="${70 + i * 2}" cy="${20 + i * 12}" rx="5" ry="10" transform="rotate(${40 - i * 12} ${70 + i * 2} ${20 + i * 12})" fill="${F}"/>`).join('')),
  item('deco', 'stars3', '별 셋', 'Three stars', `<path d="${starD(5, 20, 8, 22, 62)} ${starD(5, 26, 10, 50, 36)} ${starD(5, 20, 8, 78, 62)}" fill="${F}" stroke="${S}"/>`),
  item('deco', 'corner', '모서리 장식', 'Corner ornament', `<path d="M8 94V44C8 22 22 8 44 8H94" fill="none" stroke="${SB}" stroke-width="6" stroke-linecap="round"/><path d="M22 94V48C22 32 32 22 48 22H94" fill="none" stroke="${SB}" stroke-width="3" stroke-linecap="round"/><circle cx="22" cy="22" r="7" fill="${F}" stroke="${S}"/>`),
  item('deco', 'scallop', '물결 테두리', 'Scalloped band', `<path d="M4 70V38Q14 20 24 38Q34 20 44 38Q54 20 64 38Q74 20 84 38Q92 24 96 32V70Z" fill="${F}" stroke="${S}"/>`),
  item('deco', 'chevronBand', '갈매기 띠', 'Chevron band', `<path d="M4 30H20L36 50L20 70H4L20 50Z M36 30H52L68 50L52 70H36L52 50Z M68 30H84L98 50L84 70H68L84 50Z" fill="${F}" stroke="${S}"/>`),
  // emoji (the system's colour emoji font): 102, seventeen rows of six
  emoji('grinning', '활짝 웃음', 'Grinning', '😀'),
  emoji('smiley', '웃는 얼굴', 'Smiley', '😃'),
  emoji('smileEyes', '눈웃음', 'Smiling eyes', '😄'),
  emoji('beaming', '이 보이게 웃음', 'Beaming', '😁'),
  emoji('laughing', '크게 웃음', 'Laughing', '😆'),
  emoji('sweatSmile', '진땀 웃음', 'Sweat smile', '😅'),
  emoji('rolling', '데굴데굴 웃음', 'Rolling with laughter', '🤣'),
  emoji('joy', '기쁨의 눈물', 'Tears of joy', '😂'),
  emoji('slightSmile', '살짝 웃음', 'Slight smile', '🙂'),
  emoji('wink', '윙크', 'Wink', '😉'),
  emoji('blush', '수줍은 웃음', 'Blush', '😊'),
  emoji('halo', '천사', 'Halo', '😇'),
  emoji('hearts', '하트 얼굴', 'Smiling with hearts', '🥰'),
  emoji('heartEyes', '하트 눈', 'Heart eyes', '😍'),
  emoji('starStruck', '반한 눈', 'Star-struck', '🤩'),
  emoji('kiss', '뽀뽀', 'Blowing a kiss', '😘'),
  emoji('yum', '맛있다', 'Yum', '😋'),
  emoji('tongue', '메롱', 'Tongue out', '😛'),
  emoji('winkTongue', '윙크 메롱', 'Winking tongue', '😜'),
  emoji('zany', '엉뚱한 얼굴', 'Zany', '🤪'),
  emoji('hug', '포옹', 'Hugging', '🤗'),
  emoji('thinking', '생각 중', 'Thinking', '🤔'),
  emoji('shush', '쉿', 'Shushing', '🤫'),
  emoji('neutral', '무표정', 'Neutral', '😐'),
  emoji('expressionless', '덤덤', 'Expressionless', '😑'),
  emoji('smirk', '피식', 'Smirk', '😏'),
  emoji('eyeRoll', '눈 굴리기', 'Eye roll', '🙄'),
  emoji('grimace', '난처', 'Grimacing', '😬'),
  emoji('relieved', '안도', 'Relieved', '😌'),
  emoji('sleeping', '잠', 'Sleeping', '😴'),
  emoji('mask', '마스크', 'Face mask', '😷'),
  emoji('sick', '아픔', 'Thermometer face', '🤒'),
  emoji('partying', '파티', 'Partying', '🥳'),
  emoji('cool', '선글라스', 'Sunglasses', '😎'),
  emoji('nerd', '공부벌레', 'Nerd', '🤓'),
  emoji('confused', '갸우뚱', 'Confused', '😕'),
  emoji('worried', '걱정', 'Worried', '😟'),
  emoji('openMouth', '놀람', 'Open mouth', '😮'),
  emoji('astonished', '깜짝', 'Astonished', '😲'),
  emoji('flushed', '당황', 'Flushed', '😳'),
  emoji('pleading', '부탁해', 'Pleading', '🥺'),
  emoji('crying', '눈물', 'Crying', '😢'),
  emoji('sobbing', '엉엉', 'Sobbing', '😭'),
  emoji('scream', '비명', 'Screaming', '😱'),
  emoji('confounded', '괴로움', 'Confounded', '😖'),
  emoji('disappointed', '실망', 'Disappointed', '😞'),
  emoji('downcast', '식은땀', 'Downcast with sweat', '😓'),
  emoji('weary', '지침', 'Weary', '😩'),
  emoji('huff', '씩씩', 'Steam from nose', '😤'),
  emoji('angry', '화남', 'Angry', '😡'),
  emoji('cursing', '욕설', 'Cursing', '🤬'),
  emoji('mindBlown', '머리 폭발', 'Mind blown', '🤯'),
  emoji('cold', '추움', 'Cold', '🥶'),
  emoji('hot', '더움', 'Hot', '🥵'),
  emoji('thumbsUp', '좋아요', 'Thumbs up', '👍'),
  emoji('thumbsDown', '싫어요', 'Thumbs down', '👎'),
  emoji('clap', '박수', 'Clapping', '👏'),
  emoji('raisedHands', '만세', 'Raised hands', '🙌'),
  emoji('waving', '손 흔들기', 'Waving hand', '👋'),
  emoji('pray', '감사·부탁', 'Folded hands', '🙏'),
  emoji('okHand', '오케이', 'OK hand', '👌'),
  emoji('victory', '브이', 'Victory', '✌️'),
  emoji('fingersCrossed', '행운을 빌어', 'Fingers crossed', '🤞'),
  emoji('muscle', '힘', 'Flexed biceps', '💪'),
  emoji('eyes', '눈', 'Eyes', '👀'),
  emoji('handshake', '악수', 'Handshake', '🤝'),
  emoji('redHeart', '빨간 하트', 'Red heart', '❤️'),
  emoji('orangeHeart', '주황 하트', 'Orange heart', '🧡'),
  emoji('yellowHeart', '노란 하트', 'Yellow heart', '💛'),
  emoji('greenHeart', '초록 하트', 'Green heart', '💚'),
  emoji('blueHeart', '파란 하트', 'Blue heart', '💙'),
  emoji('purpleHeart', '보라 하트', 'Purple heart', '💜'),
  emoji('blackHeart', '검은 하트', 'Black heart', '🖤'),
  emoji('brokenHeart', '깨진 하트', 'Broken heart', '💔'),
  emoji('twoHearts', '두 하트', 'Two hearts', '💕'),
  emoji('hundred', '100점', 'Hundred points', '💯'),
  emoji('sparklesEmoji', '반짝반짝', 'Sparkles', '✨'),
  emoji('fire', '불', 'Fire', '🔥'),
  emoji('starEmoji', '별', 'Star', '⭐'),
  emoji('glowingStar', '빛나는 별', 'Glowing star', '🌟'),
  emoji('tada', '축하', 'Party popper', '🎉'),
  emoji('cake', '생일 케이크', 'Birthday cake', '🎂'),
  emoji('gift', '선물', 'Gift', '🎁'),
  emoji('balloon', '풍선', 'Balloon', '🎈'),
  emoji('trophy', '트로피', 'Trophy', '🏆'),
  emoji('note', '음표', 'Music notes', '🎵'),
  emoji('sunEmoji', '해', 'Sun', '☀️'),
  emoji('moonEmoji', '달', 'Crescent moon', '🌙'),
  emoji('rainbowEmoji', '무지개', 'Rainbow', '🌈'),
  emoji('cloudEmoji', '구름', 'Cloud', '☁️'),
  emoji('lightning', '번개', 'High voltage', '⚡'),
  emoji('snowEmoji', '눈송이', 'Snowflake', '❄️'),
  emoji('blossom', '벚꽃', 'Cherry blossom', '🌸'),
  emoji('clover', '네잎클로버', 'Four-leaf clover', '🍀'),
  emoji('dog', '강아지', 'Dog', '🐶'),
  emoji('catEmoji', '고양이', 'Cat', '🐱'),
  emoji('coffee', '커피', 'Coffee', '☕'),
  emoji('pizza', '피자', 'Pizza', '🍕'),
  emoji('checkEmoji', '확인', 'Check mark', '✅'),
  emoji('crossEmoji', '취소', 'Cross mark', '❌'),
  emoji('questionEmoji', '물음표', 'Question mark', '❓'),
  emoji('bulb', '아이디어', 'Light bulb', '💡'),
];

export const libraryItem = (id) => LIBRARY.find((i) => i.id === id) ?? null;

/** The markup of an item in the given default colours (each tag gets the stroke width unless it sets its own). */
export function libraryMarkup(entry, { fill = '#4f8ef7', stroke = '#1d3f8a', strokeWidth = 2 } = {}) {
  return entry.svg.replace(/<[^>]+>/g, (tag) => {
    let out = tag.replace(/currentStrokeOrBlack/g, stroke === 'none' ? '#222222' : stroke).replace(/currentFill/g, fill);
    if (out.includes('"currentStroke"')) {
      out = out.replace(/"currentStroke"/g, `"${stroke}"`);
      if (!/stroke-width=/.test(out) && stroke !== 'none') out = out.replace(/\s*(\/?>)$/, ` stroke-width="${strokeWidth}"$1`);
    }
    return out;
  });
}

// ───────────────────────── the pictures as they are inserted

/** The groups of pictures to insert (the emoji have a tab of their own): [group id, items]. */
export const CLIPART_GROUPS = LIBRARY_GROUPS.filter((g) => g.id !== 'emoji').map((g) => [g.id, LIBRARY.filter((x) => x.group === g.id)]);

/** 30 % of the colour on white: the fill of a picture whose line is the colour. */
const tint = (hex) => (/^#[0-9a-f]{6}$/i.test(hex) ? `#${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * 0.3 + 255 * 0.7).toString(16).padStart(2, '0')).join('')}` : '#dce6f5');

/** A picture as an SVG document `px` wide, in the colour: the line in it, the fill a light tint. */
export function clipartSvg(entry, color, px) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 100 100" aria-hidden="true">${libraryMarkup(entry, { fill: tint(color), stroke: color, strokeWidth: 3 })}</svg>`;
}

/** A picture as a data: URL (for an image element). */
export const clipartUrl = (entry, color, px = 240) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(clipartSvg(entry, color, px))}`;
