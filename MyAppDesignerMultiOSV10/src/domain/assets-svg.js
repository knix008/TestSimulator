// Drawings of the insert library that are made as SVG: odd shapes, arrows, illustrations,
// patterns and made-up logos. Each entry is [id, English name, Korean name, svg]. The editor
// shows the SVG as the tile picture and imports it (design/svgimport.js) when it is inserted,
// so every drawing becomes ordinary vector layers. Colours are plain, so a fill change works.

const svg = (w, h, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
const fill = (d, color = '#D9D9D9') => svg(100, 100, `<path d="${d}" fill="${color}"/>`);

export const SVG_SHAPES = [
  ['heart', 'Heart', '하트', fill('M50 88 C20 66 6 50 6 32 C6 18 17 8 30 8 C39 8 46 13 50 20 C54 13 61 8 70 8 C83 8 94 18 94 32 C94 50 80 66 50 88 Z', '#E5484D')],
  ['cloud', 'Cloud', '구름', fill('M28 78 C14 78 6 68 6 57 C6 46 15 38 26 38 C28 24 40 14 54 14 C69 14 80 25 82 39 C92 41 96 50 96 58 C96 69 87 78 76 78 Z', '#BFD7FF')],
  ['diamond', 'Diamond', '마름모', fill('M50 4 L96 50 L50 96 L4 50 Z', '#7B4DFF')],
  ['parallelogram', 'Parallelogram', '평행사변형', fill('M24 20 H96 L76 80 H4 Z', '#12A4B5')],
  ['trapezoid', 'Trapezoid', '사다리꼴', fill('M24 20 H76 L96 80 H4 Z', '#FF7A45')],
  ['cross', 'Cross', '십자', fill('M36 6 H64 V36 H94 V64 H64 V94 H36 V64 H6 V36 H36 Z', '#1FAA6B')],
  ['speech', 'Speech bubble', '말풍선', fill('M14 10 H86 C92 10 96 14 96 20 V62 C96 68 92 72 86 72 H40 L22 90 V72 H14 C8 72 4 68 4 62 V20 C4 14 8 10 14 10 Z', '#FFFFFF" stroke="#1E1E1E" stroke-width="2')],
  ['thought', 'Thought bubble', '생각 풍선', svg(100, 100, '<ellipse cx="52" cy="40" rx="44" ry="30" fill="#FFFFFF" stroke="#1E1E1E" stroke-width="2"/><circle cx="24" cy="80" r="8" fill="#FFFFFF" stroke="#1E1E1E" stroke-width="2"/><circle cx="12" cy="94" r="4" fill="#FFFFFF" stroke="#1E1E1E" stroke-width="2"/>')],
  ['shield', 'Shield', '방패', fill('M50 4 L90 18 V46 C90 70 72 88 50 96 C28 88 10 70 10 46 V18 Z', '#2F6BFF')],
  ['drop', 'Drop', '물방울', fill('M50 4 C62 26 84 46 84 64 C84 83 68 96 50 96 C32 96 16 83 16 64 C16 46 38 26 50 4 Z', '#12A4B5')],
  ['moon', 'Moon', '달', fill('M62 6 C42 12 30 30 30 50 C30 72 46 90 68 94 C60 97 54 98 48 98 C22 98 2 76 2 50 C2 24 24 2 50 2 C54 2 58 3 62 6 Z', '#FFC53D')],
  ['bolt', 'Lightning', '번개', fill('M58 2 L14 58 H46 L38 98 L86 38 H54 Z', '#FFC53D')],
  ['burst', 'Burst badge', '버스트 배지', fill('M50 2 L60 18 L78 10 L80 30 L98 36 L86 52 L98 68 L78 72 L76 92 L58 84 L50 98 L40 84 L22 92 L20 72 L2 66 L14 50 L2 34 L22 30 L24 10 L40 18 Z', '#FF7A45')],
  ['ribbon', 'Ribbon', '리본', fill('M2 30 H98 L88 50 L98 70 H2 L12 50 Z', '#E2459A')],
  ['tag', 'Tag', '태그', svg(100, 100, '<path d="M8 8 H52 L94 50 L52 92 L8 48 Z" fill="#1FAA6B"/><circle cx="28" cy="28" r="7" fill="#FFFFFF"/>')],
  ['cylinder', 'Cylinder', '원기둥', svg(100, 100, '<path d="M10 20 V80 C10 90 90 90 90 80 V20" fill="#BFD7FF" stroke="#2F6BFF" stroke-width="2"/><ellipse cx="50" cy="20" rx="40" ry="12" fill="#E6EEFF" stroke="#2F6BFF" stroke-width="2"/>')],
  ['arc', 'Half circle', '반원', fill('M4 70 C4 44 24 24 50 24 C76 24 96 44 96 70 Z', '#7B4DFF')],
  ['ring', 'Ring', '고리', svg(100, 100, '<path d="M50 4 A46 46 0 1 1 49.9 4 Z M50 26 A24 24 0 1 0 50.1 26 Z" fill="#2F6BFF" fill-rule="evenodd"/>')],
  ['blob', 'Blob', '블롭', fill('M54 6 C76 6 96 22 94 46 C92 70 78 94 50 94 C24 94 4 78 6 52 C8 28 30 6 54 6 Z', '#E2459A')],
  ['wave', 'Wave', '물결', fill('M0 50 C17 30 33 30 50 50 C67 70 83 70 100 50 V100 H0 Z', '#12A4B5')],
];

const arrow = (d, extra = '') => svg(100, 60, `<path d="${d}" fill="none" stroke="#1E1E1E" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>${extra}`);
const solidArrow = (d, color = '#2F6BFF') => svg(100, 60, `<path d="${d}" fill="${color}"/>`);
export const SVG_ARROWS = [
  ['right', 'Arrow right', '오른쪽 화살표', arrow('M6 30 H92 M74 12 L92 30 L74 48')],
  ['left', 'Arrow left', '왼쪽 화살표', arrow('M94 30 H8 M26 12 L8 30 L26 48')],
  ['both', 'Double arrow', '양방향 화살표', arrow('M8 30 H92 M24 14 L8 30 L24 46 M76 14 L92 30 L76 46')],
  ['up', 'Arrow up', '위쪽 화살표', svg(60, 100, '<path d="M30 94 V8 M12 26 L30 8 L48 26" fill="none" stroke="#1E1E1E" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>')],
  ['down', 'Arrow down', '아래쪽 화살표', svg(60, 100, '<path d="M30 6 V92 M12 74 L30 92 L48 74" fill="none" stroke="#1E1E1E" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>')],
  ['curve', 'Curved arrow', '곡선 화살표', arrow('M8 50 C30 4 70 4 90 40 M90 18 V40 H68')],
  ['uturn', 'U-turn arrow', '유턴 화살표', arrow('M90 52 V24 C90 12 82 6 70 6 H30 C18 6 10 12 10 24 V40 M0 30 L10 42 L20 30')],
  ['zigzag', 'Zigzag arrow', '지그재그 화살표', arrow('M4 50 L30 14 L52 46 L84 10 M66 10 H84 V28')],
  ['circular', 'Circular arrow', '순환 화살표', svg(100, 100, '<path d="M82 50 A32 32 0 1 1 72 26 M74 6 V28 H52" fill="none" stroke="#1E1E1E" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>')],
  ['elbow', 'Elbow connector', '꺾인 연결선', arrow('M6 8 H50 V52 H90 M76 40 L90 52 L76 64')],
  ['dashedHead', 'Dashed arrow', '점선 화살표', svg(100, 60, '<path d="M6 30 H90" fill="none" stroke="#1E1E1E" stroke-width="4" stroke-dasharray="8 6"/><path d="M74 14 L92 30 L74 46" fill="none" stroke="#1E1E1E" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>')],
  ['block', 'Block arrow', '블록 화살표', solidArrow('M4 20 H60 V4 L96 30 L60 56 V40 H4 Z')],
  ['blockBoth', 'Block double arrow', '양방향 블록 화살표', solidArrow('M4 30 L30 4 V18 H70 V4 L96 30 L70 56 V42 H30 V56 Z', '#7B4DFF')],
  ['chevron', 'Chevron', '셰브론', solidArrow('M4 4 H66 L96 30 L66 56 H4 L34 30 Z', '#1FAA6B')],
  ['pentArrow', 'Process step', '프로세스 단계', solidArrow('M4 4 H74 L96 30 L74 56 H4 Z', '#FF7A45')],
  ['triangleRight', 'Play triangle', '재생 삼각형', solidArrow('M30 4 L82 30 L30 56 Z', '#E5484D')],
  ['upRight', 'Arrow up right', '오른쪽 위 화살표', svg(100, 100, '<path d="M14 86 L86 14 M44 14 H86 V56" fill="none" stroke="#1E1E1E" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>')],
  ['downRight', 'Arrow down right', '오른쪽 아래 화살표', svg(100, 100, '<path d="M14 14 L86 86 M86 44 V86 H44" fill="none" stroke="#1E1E1E" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>')],
  ['blockUp', 'Block arrow up', '위쪽 블록 화살표', svg(60, 100, '<path d="M30 4 L56 40 H40 V96 H20 V40 H4 Z" fill="#12A4B5"/>')],
  ['swap', 'Swap arrows', '교환 화살표', arrow('M8 18 H90 M74 4 L90 18 L74 32 M92 44 H10 M26 30 L10 44 L26 58')],
];

export const SVG_ILLUSTRATIONS = [
  ['mountains', 'Mountains', '산', svg(240, 160, '<rect width="240" height="160" fill="#DDEBFF"/><circle cx="186" cy="40" r="18" fill="#FFC53D"/><path d="M0 160 L70 60 L120 120 L160 80 L240 160 Z" fill="#5B8DEF"/><path d="M0 160 L50 110 L90 140 L140 100 L240 160 Z" fill="#2F6BFF"/>')],
  ['sunrise', 'Sunrise', '일출', svg(240, 160, '<rect width="240" height="160" fill="#FFE7D1"/><circle cx="120" cy="120" r="44" fill="#FF7A45"/><rect y="118" width="240" height="42" fill="#FFB38A"/><path d="M0 136 H240 M20 148 H220" stroke="#FFFFFF" stroke-width="3"/>')],
  ['plant', 'Plant', '화분', svg(160, 200, '<path d="M80 120 C80 80 50 60 30 66 C40 96 60 112 80 120 Z" fill="#1FAA6B"/><path d="M80 120 C80 70 110 46 134 50 C126 88 102 112 80 120 Z" fill="#46C98A"/><path d="M80 120 V60" stroke="#1FAA6B" stroke-width="4"/><path d="M48 120 H112 L102 190 H58 Z" fill="#FF7A45"/>')],
  ['city', 'City', '도시', svg(240, 160, '<rect width="240" height="160" fill="#EEF0FF"/><rect x="16" y="70" width="40" height="90" fill="#7B4DFF"/><rect x="62" y="40" width="44" height="120" fill="#5B3BD1"/><rect x="112" y="90" width="34" height="70" fill="#9D7BFF"/><rect x="152" y="54" width="36" height="106" fill="#7B4DFF"/><rect x="194" y="96" width="32" height="64" fill="#5B3BD1"/><path d="M72 54 h8 M90 54 h8 M72 70 h8 M90 70 h8 M72 86 h8 M90 86 h8 M162 70 h6 M176 70 h6 M162 86 h6 M176 86 h6" stroke="#FFC53D" stroke-width="6"/>')],
  ['desk', 'Workspace', '작업 공간', svg(240, 160, '<rect width="240" height="160" fill="#F4F5F7"/><rect x="60" y="30" width="120" height="76" rx="6" fill="#1E1E1E"/><rect x="66" y="36" width="108" height="64" rx="3" fill="#2F6BFF"/><rect x="110" y="106" width="20" height="18" fill="#8A8F98"/><rect x="20" y="124" width="200" height="8" rx="4" fill="#8A8F98"/><circle cx="200" cy="112" r="10" fill="#FF7A45"/>')],
  ['rocket', 'Rocket', '로켓', svg(160, 200, '<path d="M80 10 C110 40 116 90 104 140 H56 C44 90 50 40 80 10 Z" fill="#E6EEFF" stroke="#2F6BFF" stroke-width="4"/><circle cx="80" cy="78" r="14" fill="#2F6BFF"/><path d="M56 120 L30 150 L58 146 Z M104 120 L130 150 L102 146 Z" fill="#E5484D"/><path d="M66 144 L80 190 L94 144 Z" fill="#FFC53D"/>')],
  ['chartUp', 'Growth', '성장', svg(240, 160, '<rect width="240" height="160" fill="#E9F8F0"/><path d="M20 140 H220 M20 140 V20" stroke="#1E1E1E" stroke-width="3"/><path d="M30 120 L80 96 L120 108 L170 56 L210 40" fill="none" stroke="#1FAA6B" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/><path d="M190 36 H212 V58" fill="none" stroke="#1FAA6B" stroke-width="6" stroke-linecap="round"/>')],
  ['mail', 'Mail', '편지', svg(240, 160, '<rect width="240" height="160" fill="#FFF4D6"/><rect x="40" y="30" width="160" height="100" rx="8" fill="#FFFFFF" stroke="#FF7A45" stroke-width="4"/><path d="M42 34 L120 92 L198 34" fill="none" stroke="#FF7A45" stroke-width="4" stroke-linejoin="round"/>')],
  ['empty', 'Empty box', '빈 상자', svg(240, 160, '<rect width="240" height="160" fill="#F4F5F7"/><path d="M60 70 L120 50 L180 70 V120 L120 140 L60 120 Z" fill="#D9DCE3"/><path d="M60 70 L120 90 L180 70 M120 90 V140" fill="none" stroke="#8A8F98" stroke-width="3"/><path d="M60 70 L40 92 L100 112 L120 90 Z M180 70 L200 92 L140 112 L120 90 Z" fill="#E8EAEE" stroke="#8A8F98" stroke-width="3"/>')],
  ['people', 'Team', '팀', svg(240, 160, '<rect width="240" height="160" fill="#FCE8F2"/><circle cx="80" cy="64" r="22" fill="#E2459A"/><path d="M40 140 C40 108 60 94 80 94 C100 94 120 108 120 140 Z" fill="#E2459A"/><circle cx="160" cy="64" r="22" fill="#7B4DFF"/><path d="M120 140 C120 108 140 94 160 94 C180 94 200 108 200 140 Z" fill="#7B4DFF"/>')],
  ['map', 'Map', '지도', svg(240, 160, '<rect width="240" height="160" fill="#E6F6F8"/><path d="M20 30 L80 14 L160 34 L220 18 V130 L160 146 L80 126 L20 142 Z" fill="#FFFFFF" stroke="#12A4B5" stroke-width="3"/><path d="M80 14 V126 M160 34 V146" stroke="#12A4B5" stroke-width="3"/><path d="M120 50 C104 50 96 62 96 72 C96 90 120 110 120 110 C120 110 144 90 144 72 C144 62 136 50 120 50 Z" fill="#E5484D"/><circle cx="120" cy="72" r="8" fill="#FFFFFF"/>')],
  ['calendar', 'Calendar', '달력', svg(240, 160, '<rect width="240" height="160" fill="#EEF3FF"/><rect x="60" y="24" width="120" height="116" rx="10" fill="#FFFFFF" stroke="#2F6BFF" stroke-width="4"/><rect x="60" y="24" width="120" height="30" rx="10" fill="#2F6BFF"/><path d="M84 14 V34 M156 14 V34" stroke="#1E1E1E" stroke-width="5" stroke-linecap="round"/><path d="M80 74 h14 M112 74 h14 M144 74 h14 M80 98 h14 M112 98 h14 M144 98 h14 M80 120 h14 M112 120 h14" stroke="#8A8F98" stroke-width="8"/>')],
];

const tile = (body) => svg(160, 160, body);
export const SVG_PATTERNS = [
  ['dots', 'Dot pattern', '점 무늬', tile(`<rect width="160" height="160" fill="#FFFFFF"/>${Array.from({ length: 64 }, (_, i) => `<circle cx="${10 + (i % 8) * 20}" cy="${10 + Math.floor(i / 8) * 20}" r="3" fill="#2F6BFF"/>`).join('')}`)],
  ['stripes', 'Stripes', '줄무늬', tile(`<rect width="160" height="160" fill="#FFF4D6"/>${Array.from({ length: 8 }, (_, i) => `<rect y="${i * 20}" width="160" height="10" fill="#FFC53D"/>`).join('')}`)],
  ['checker', 'Checkerboard', '체크무늬', tile(`<rect width="160" height="160" fill="#FFFFFF"/>${Array.from({ length: 32 }, (_, i) => { const r = Math.floor(i / 4); const c = (i % 4) * 2 + (r % 2); return `<rect x="${c * 20}" y="${r * 20}" width="20" height="20" fill="#1E1E1E"/>`; }).join('')}`)],
  ['grid', 'Grid paper', '모눈종이', tile(`<rect width="160" height="160" fill="#FFFFFF"/>${Array.from({ length: 9 }, (_, i) => `<path d="M${i * 20} 0 V160 M0 ${i * 20} H160" stroke="#BFD7FF" stroke-width="1"/>`).join('')}`)],
  ['waves', 'Waves', '물결 무늬', tile(`<rect width="160" height="160" fill="#E6F6F8"/>${Array.from({ length: 6 }, (_, i) => `<path d="M0 ${20 + i * 26} C20 ${8 + i * 26} 40 ${8 + i * 26} 60 ${20 + i * 26} C80 ${32 + i * 26} 100 ${32 + i * 26} 120 ${20 + i * 26} C140 ${8 + i * 26} 160 ${8 + i * 26} 160 ${20 + i * 26}" fill="none" stroke="#12A4B5" stroke-width="3"/>`).join('')}`)],
  ['triangles', 'Triangles', '삼각 무늬', tile(`<rect width="160" height="160" fill="#F1ECFF"/>${Array.from({ length: 16 }, (_, i) => { const x = (i % 4) * 40; const y = Math.floor(i / 4) * 40; return `<path d="M${x + 20} ${y + 6} L${x + 36} ${y + 34} H${x + 4} Z" fill="#7B4DFF"/>`; }).join('')}`)],
  ['circles', 'Rings', '동심원', tile(`<rect width="160" height="160" fill="#FCE8F2"/>${[70, 56, 42, 28, 14].map((r) => `<circle cx="80" cy="80" r="${r}" fill="none" stroke="#E2459A" stroke-width="4"/>`).join('')}`)],
  ['confetti', 'Confetti', '색종이', tile(`<rect width="160" height="160" fill="#FFFFFF"/>${[[20, 20, '#E5484D'], [70, 34, '#2F6BFF'], [120, 18, '#FFC53D'], [40, 76, '#1FAA6B'], [96, 84, '#7B4DFF'], [136, 70, '#FF7A45'], [24, 128, '#12A4B5'], [80, 136, '#E2459A'], [130, 124, '#2F6BFF']].map(([x, y, c], i) => `<rect x="${x}" y="${y}" width="12" height="6" rx="2" fill="${c}" transform="rotate(${i * 37} ${x + 6} ${y + 3})"/>`).join('')}`)],
];

const logo = (mark, name, color) => svg(200, 60, `${mark}<text x="64" y="39" font-family="Inter" font-size="24" font-weight="700" fill="${color}">${name}</text>`);
export const SVG_LOGOS = [
  ['northwind', 'Northwind', 'Northwind', logo('<path d="M10 50 L30 10 L50 50 Z" fill="#2F6BFF"/><path d="M22 50 L30 34 L38 50 Z" fill="#FFFFFF"/>', 'Northwind', '#1E1E1E')],
  ['bluepeak', 'Bluepeak', 'Bluepeak', logo('<circle cx="30" cy="30" r="22" fill="#12A4B5"/><path d="M16 38 L26 24 L32 32 L38 26 L46 38 Z" fill="#FFFFFF"/>', 'Bluepeak', '#12A4B5')],
  ['orbitly', 'Orbitly', 'Orbitly', logo('<circle cx="30" cy="30" r="10" fill="#7B4DFF"/><ellipse cx="30" cy="30" rx="24" ry="10" fill="none" stroke="#7B4DFF" stroke-width="3" transform="rotate(-25 30 30)"/>', 'Orbitly', '#1E1E1E')],
  ['leafly', 'Leafwork', 'Leafwork', logo('<path d="M10 50 C10 24 28 10 52 10 C52 34 38 50 10 50 Z" fill="#1FAA6B"/><path d="M14 46 L40 20" stroke="#FFFFFF" stroke-width="3"/>', 'Leafwork', '#1FAA6B')],
  ['sunbox', 'Sunbox', 'Sunbox', logo('<rect x="8" y="8" width="44" height="44" rx="12" fill="#FFC53D"/><circle cx="30" cy="30" r="10" fill="#FF7A45"/>', 'Sunbox', '#1E1E1E')],
  ['hexa', 'Hexalab', 'Hexalab', logo('<path d="M30 6 L51 18 V42 L30 54 L9 42 V18 Z" fill="#E2459A"/><path d="M30 20 L40 26 V36 L30 42 L20 36 V26 Z" fill="#FFFFFF"/>', 'Hexalab', '#E2459A')],
  ['wavecast', 'Wavecast', 'Wavecast', logo('<path d="M6 30 C14 14 22 14 30 30 C38 46 46 46 54 30" fill="none" stroke="#2F6BFF" stroke-width="6" stroke-linecap="round"/>', 'Wavecast', '#1E1E1E')],
  ['pinpoint', 'Pinpoint', 'Pinpoint', logo('<path d="M30 6 C18 6 10 15 10 25 C10 40 30 56 30 56 C30 56 50 40 50 25 C50 15 42 6 30 6 Z" fill="#E5484D"/><circle cx="30" cy="25" r="8" fill="#FFFFFF"/>', 'Pinpoint', '#1E1E1E')],
  ['stackr', 'Stackwise', 'Stackwise', logo('<rect x="10" y="10" width="40" height="10" rx="3" fill="#FF7A45"/><rect x="10" y="25" width="40" height="10" rx="3" fill="#FFC53D"/><rect x="10" y="40" width="40" height="10" rx="3" fill="#1FAA6B"/>', 'Stackwise', '#1E1E1E')],
  ['lumen', 'Lumen', 'Lumen', logo('<circle cx="30" cy="30" r="22" fill="#1E1E1E"/><path d="M30 14 V30 L42 38" fill="none" stroke="#FFC53D" stroke-width="5" stroke-linecap="round"/>', 'Lumen', '#1E1E1E')],
  ['quill', 'Quillpad', 'Quillpad', logo('<path d="M50 8 C30 12 16 28 12 52 C24 40 36 34 46 30 C40 28 36 28 32 28 C40 24 46 18 50 8 Z" fill="#7B4DFF"/>', 'Quillpad', '#7B4DFF')],
  ['cubic', 'Cubic', 'Cubic', logo('<path d="M30 6 L52 18 V42 L30 54 L8 42 V18 Z" fill="#12A4B5"/><path d="M8 18 L30 30 L52 18 M30 30 V54" fill="none" stroke="#FFFFFF" stroke-width="3"/>', 'Cubic', '#1E1E1E')],
];
