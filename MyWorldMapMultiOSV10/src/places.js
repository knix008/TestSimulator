// The forty places that come with the program, eight groups of five. Each: id, names, what it is, longitude, latitude, width and
// height in km, and what differs from the usual: map, date, minutes, turn, tilt, far, up, look.
const E = (id, ko, en, k, e, lon, lat, w, h = w, more = {}) => ({ id, ko, en, k, e, lon, lat, w, h, ...more });
/** How a city is seen: from low and near, so that its houses stand out. */
const CITY = { tilt: 23, far: 0.45 };
export const GROUPS = [
  ['korea', 'mountain', '한국', 'Korea', [
    E('seoul', '서울', 'Seoul', '경복궁, 남산, 한강', 'Palaces, Namsan, the Han', 126.983, 37.562, 7, 7, { ...CITY, turn: 340, date: '04-15', minutes: 990 }),
    E('seorak', '설악산', 'Seoraksan', '공룡능선과 천불동 계곡', 'Dinosaur Ridge and its gorge', 128.465, 38.120, 10, 10, { turn: 335, date: '10-15', minutes: 930 }),
    E('halla', '한라산', 'Hallasan', '백록담과 오름', 'A crater lake and its cones', 126.535, 33.362, 22, 18, { turn: 15, date: '05-20', minutes: 560, up: 1.5 }),
    E('ulleung', '울릉도', 'Ulleungdo', '동해의 화산섬', 'A volcano in the East Sea', 130.865, 37.500, 13, 13, { turn: 20, date: '06-10', minutes: 600 }),
    E('busan', '부산 해운대', 'Haeundae, Busan', '바다 앞의 높은 집들', 'Towers by the sea', 129.155, 35.165, 5, 5, { ...CITY, turn: 320, date: '08-01', minutes: 1050 }),
  ]],
  ['asia', 'skyline', '동·남아시아', 'East and Southeast Asia', [
    E('fuji', '후지산', 'Mount Fuji', '고른 원뿔', 'An even cone', 138.731, 35.363, 26, 26, { turn: 10, date: '12-10', minutes: 570 }),
    E('tokyo', '도쿄', 'Tokyo', '황궁과 도쿄만', 'The palace and the bay', 139.757, 35.677, 7, 7, { ...CITY, turn: 320, date: '03-28', minutes: 960 }),
    E('hongkong', '홍콩', 'Hong Kong', '빅토리아 피크와 항구', 'The Peak and the harbour', 114.160, 22.282, 7, 7, { ...CITY, turn: 200, date: '12-05', minutes: 950 }),
    E('halong', '하롱베이', 'Ha Long Bay', '바다의 석회암 숲', 'A limestone forest at sea', 107.060, 20.870, 9, 9, { turn: 340, date: '11-10', minutes: 900, tilt: 26, far: 0.8, up: 2 }),
    E('bromo', '브로모', 'Bromo', '모래 바다의 분화구', 'Cones in a sea of sand', 112.950, -7.945, 15, 15, { turn: 20, date: '08-15', minutes: 460 }),
  ]],
  ['west', 'sunrise', '히말라야·서아시아', 'Himalaya and West Asia', [
    E('everest', '에베레스트', 'Everest', '가장 높은 곳', 'The highest of all', 86.915, 27.975, 20, 20, { turn: 20, date: '05-15', minutes: 540, tilt: 34 }),
    E('k2', 'K2', 'K2', '카라코람의 피라미드', 'The pyramid of the Karakoram', 76.513, 35.870, 20, 20, { turn: 345, date: '07-25', minutes: 520, tilt: 34 }),
    E('dubai', '두바이', 'Dubai', '세계에서 가장 높은 탑', 'The tallest tower on earth', 55.274, 25.197, 4, 4, { ...CITY, turn: 30, date: '01-20', minutes: 960 }),
    E('petra', '페트라', 'Petra', '바위를 깎은 도시', 'A city cut from rock', 35.448, 30.325, 8, 8, { turn: 60, date: '03-15', minutes: 960 }),
    E('istanbul', '이스탄불', 'Istanbul', '두 대륙 사이의 도시', 'A city between two continents', 28.977, 41.015, 5, 5, { ...CITY, turn: 20, date: '09-15', minutes: 1060 }),
  ]],
  ['europe', 'address', '유럽', 'Europe', [
    E('paris', '파리', 'Paris', '별 모양의 길', 'Avenues like a star', 2.306, 48.862, 7, 6, { ...CITY, turn: 45, date: '05-05', minutes: 1110 }),
    E('rome', '로마', 'Rome', '콜로세움에서 바티칸까지', 'From the Colosseum to the Vatican', 12.475, 41.897, 4.5, 4.5, { ...CITY, turn: 320, date: '04-21', minutes: 1080 }),
    E('matterhorn', '마터호른', 'Matterhorn', '네 개의 벽', 'Four faces', 7.660, 45.985, 9, 9, { turn: 215, date: '09-01', minutes: 560, tilt: 28 }),
    E('geiranger', '게이랑에르 피오르', 'Geirangerfjord', '일곱 자매 폭포', 'The Seven Sisters', 7.120, 62.110, 16, 14, { turn: 100, date: '06-21', minutes: 1080 }),
    E('santorini', '산토리니', 'Santorini', '물에 잠긴 분화구', 'A drowned crater', 25.400, 36.405, 18, 18, { turn: 60, date: '09-15', minutes: 1040, up: 1.5 }),
  ]],
  ['africa', 'sun', '아프리카', 'Africa', [
    E('giza', '기자 피라미드', 'Pyramids of Giza', '사막 끝의 세 무덤', 'Three tombs at the desert', 31.133, 29.977, 4, 4, { turn: 40, date: '02-10', minutes: 960, tilt: 27, far: 0.7 }),
    E('kilimanjaro', '킬리만자로', 'Kilimanjaro', '초원 위의 눈', 'Snow above the savanna', 37.355, -3.070, 44, 40, { turn: 340, date: '02-01', minutes: 520, up: 1.5 }),
    E('victoria', '빅토리아 폭포', 'Victoria Falls', '땅이 갈라진 물길', 'Where a river drops into a crack', 25.857, -17.930, 7, 7, { turn: 20, date: '05-10', minutes: 930, up: 1.5 }),
    E('sossusvlei', '소수스블레이', 'Sossusvlei', '붉은 모래 언덕', 'Red dunes', 15.330, -24.735, 14, 11, { turn: 320, date: '06-15', minutes: 500, map: 's2', up: 2 }),
    E('table', '테이블마운틴', 'Table Mountain', '케이프타운의 평평한 산', 'The flat top above Cape Town', 18.410, -33.965, 12, 12, { turn: 170, date: '11-20', minutes: 540 }),
  ]],
  ['north', 'storeys', '북아메리카', 'North America', [
    E('manhattan', '맨해튼', 'Manhattan', '마천루의 그림자', 'Shadows of the towers', -73.992, 40.735, 9, 9, { ...CITY, turn: 30, date: '10-10', minutes: 1000 }),
    E('sanfrancisco', '샌프란시스코', 'San Francisco', '금문교와 언덕', 'Hills and the Golden Gate', -122.447, 37.792, 12, 10, { ...CITY, turn: 190, date: '09-20', minutes: 1020, up: 1.5 }),
    E('grand', '그랜드캐니언', 'Grand Canyon', '20억 년의 층', 'Two thousand million years', -112.110, 36.100, 22, 18, { turn: 15, date: '10-05', minutes: 980 }),
    E('yosemite', '요세미티', 'Yosemite', '빙하가 깎은 벽', 'Walls cut by ice', -119.580, 37.735, 13, 9, { turn: 75, date: '05-20', minutes: 1020, tilt: 30 }),
    E('denali', '디날리', 'Denali', '북미에서 가장 높은 산', 'The top of North America', -151.006, 63.069, 30, 30, { turn: 15, date: '06-10', minutes: 1020 }),
  ]],
  ['south', 'leaf', '남아메리카', 'South America', [
    E('rio', '리우데자네이루', 'Rio de Janeiro', '설탕빵산과 코르코바두', 'Sugarloaf and Corcovado', -43.185, -22.952, 10, 9, { turn: 290, date: '02-10', minutes: 1000 }),
    E('machu', '마추픽추', 'Machu Picchu', '구름 위의 잉카 도시', 'An Inca city in the clouds', -72.545, -13.163, 8, 8, { turn: 340, date: '07-10', minutes: 600 }),
    E('angel', '앙헬 폭포', 'Angel Falls', '가장 높은 폭포의 탁상 산', 'The tallest fall on its table', -62.535, 5.930, 26, 24, { turn: 200, date: '03-20', minutes: 660, up: 1.5 }),
    E('cotopaxi', '코토팍시', 'Cotopaxi', '적도의 눈 덮인 화산', 'Snow at the equator', -78.437, -0.682, 20, 20, { turn: 20, date: '12-01', minutes: 570 }),
    E('paine', '토레스델파이네', 'Torres del Paine', '파타고니아의 탑', 'Towers of Patagonia', -73.000, -50.975, 22, 20, { turn: 330, date: '12-25', minutes: 560 }),
  ]],
  ['ocean', 'anchor', '오세아니아·극지', 'Oceania and the Poles', [
    E('sydney', '시드니', 'Sydney', '오페라 하우스와 항구', 'The Opera House and its harbour', 151.211, -33.860, 4, 4, { ...CITY, turn: 200, date: '12-15', minutes: 1080 }),
    E('uluru', '울루루', 'Uluru', '평원의 붉은 바위', 'A red rock on the plain', 131.036, -25.345, 7, 6, { turn: 20, date: '07-01', minutes: 1020, up: 1.5 }),
    E('milford', '밀퍼드 사운드', 'Milford Sound', '바다로 떨어지는 산', 'Mountains into the sea', 167.880, -44.640, 16, 14, { turn: 140, date: '01-15', minutes: 1020 }),
    E('borabora', '보라보라', 'Bora Bora', '산호초에 둘러싸인 산', 'A peak inside its reef', -151.740, -16.500, 13, 13, { turn: 20, date: '07-10', minutes: 560 }),
    E('erebus', '에러버스', 'Mount Erebus', '남극의 살아 있는 화산', 'A live volcano in Antarctica', 167.170, -77.530, 50, 46, { turn: 20, date: '12-20', minutes: 540 }),
  ]],
];
export const PLACES = GROUPS.flatMap(([group, , , , l]) => l.map((e) => ({ ...e, group })));

/** What to begin for: id, icon, names, words, a place, and what is set. */
export const STARTS = [
  ['globe', 'globe', '지구본', 'The globe', '돌려 보고 나라 살피기', 'Turn it, look at countries'],
  ['world', 'map', '세계 지도', 'World map', '평평하게 한눈에', 'The whole world, flat'],
  ['pick', 'newarea', '영역 골라 3D', 'Area to 3D', '끌어서 고르면 입체로', 'Drag over it, see it in 3D'],
  ['photo', 'satellite', '위성 사진 3D', 'Satellite in 3D', '사진을 입힌 산', 'A photo over a mountain', 'halla', { map: 'esri-imagery' }],
  ['city', 'city', '3D 도시', 'City in 3D', '건물과 시간별 그늘', 'Houses and their shadows', 'manhattan', {}],
  ['hike', 'topo', '등산 지도', 'Hiking map', '등고선과 등산로', 'Contours and trails', 'seorak', { map: 'opentopo', overlays: ['hiking'], look: { contours: true } }],
  ['relief', 'colours', '높이 색 지도', 'Height colours', '낮은 곳에서 높은 곳까지', 'From low to high', 'kilimanjaro', { look: { mode: 'height', contours: true } }],
  ['light', 'hours', '햇빛 시간', 'Hours of sun', '하루에 해 드는 시간', 'How long the sun shines', 'yosemite', { after: 'hours' }],
  ['sight', 'viewshed', '보이는 범위', 'What is seen', '봉우리에서의 전망', 'The view from a peak', 'seorak', { after: 'sight' }],
  ['cut', 'profile', '산의 단면', 'Section of a mountain', '거리와 높이 그래프', 'Distance against height', 'fuji', { after: 'cut' }],
  ['gpx', 'route', '내 경로 파일', 'My track', 'GPX, KML, GeoJSON', 'GPX, KML, GeoJSON', '', { act: 'import-ways' }],
  ['own', 'import', '내 고도 파일', 'My heights', 'GeoTIFF, HGT, ASC', 'GeoTIFF, HGT, ASC', '', { act: 'import-heights' }],
];
