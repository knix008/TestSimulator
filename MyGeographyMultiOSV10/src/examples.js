// Places to begin with. From this list `cargo xtask samples` makes the files in samples/. Each: id, names, what it is, longitude, latitude, width and height in km, and
// what differs from the usual: map, date, minutes, turn, tilt, far, up, look.
const E = (id, ko, en, k, e, lon, lat, w, h = w, more = {}) => ({ id, ko, en, k, e, lon, lat, w, h, ...more });
export const GROUPS = [
  ['korea', 'mountain', '한국의 산', 'Mountains of Korea', [
    E('seorak', '설악산', 'Seoraksan', '공룡능선과 천불동 계곡', 'Dinosaur Ridge and its gorge', 128.465, 38.120, 10, 10, { turn: 335, date: '10-15', minutes: 930 }),
    E('halla', '한라산', 'Hallasan', '백록담과 오름', 'A crater lake and its cones', 126.535, 33.362, 22, 18, { turn: 15, date: '05-20', minutes: 560, up: 1.5 }),
    E('jiri', '지리산 천왕봉', 'Jirisan', '가장 긴 능선', 'The longest ridge', 127.700, 35.320, 20, 14, { turn: 340, date: '10-20', minutes: 510 }),
    E('bukhan', '북한산', 'Bukhansan', '서울을 내려다보는 바위', 'Granite above Seoul', 126.985, 37.660, 9, 9, { turn: 20, date: '10-25', minutes: 960 }),
    E('baekdu', '백두산 천지', 'Baekdusan', '하늘 아래 호수', 'The lake under the sky', 128.060, 42.005, 14, 14, { turn: 200, date: '07-20', minutes: 600 }),
  ]],
  ['towns', 'city', '한국의 도시와 섬', 'Cities and islands of Korea', [
    E('seoul', '서울 도심', 'Central Seoul', '경복궁, 남산, 한강', 'Palaces, Namsan, the Han', 126.983, 37.562, 7, 7, { turn: 340, date: '04-15', minutes: 990, tilt: 25, far: 0.45 }),
    E('haeundae', '부산 해운대', 'Haeundae, Busan', '바다 앞의 높은 집들', 'Towers by the sea', 129.155, 35.165, 5, 5, { turn: 320, date: '08-01', minutes: 1050, tilt: 21, far: 0.45 }),
    E('ulleung', '울릉도', 'Ulleungdo', '동해의 화산섬', 'A volcano in the East Sea', 130.865, 37.500, 13, 13, { turn: 20, date: '06-10', minutes: 600 }),
    E('seongsan', '성산일출봉', 'Seongsan Ilchulbong', '해 뜨는 분화구', 'The sunrise crater', 126.940, 33.460, 3.6, 3.6, { turn: 300, date: '01-01', minutes: 560, up: 1.5 }),
    E('songdo', '인천 송도', 'Songdo, Incheon', '바다 위의 새 도시', 'A new city on the sea', 126.640, 37.390, 5, 5, { turn: 25, date: '09-10', minutes: 1020, tilt: 23, far: 0.45 }),
  ]],
  ['bigcities', 'facade', '한국의 큰 도시', 'Big cities of Korea', [
    E('yeouido', '서울 여의도', 'Yeouido, Seoul', '한강의 금융 섬', 'An island of offices in the Han', 126.927, 37.525, 4, 4, { turn: 330, date: '04-10', minutes: 1000, tilt: 23, far: 0.45 }),
    E('jamsil', '서울 잠실', 'Jamsil, Seoul', '가장 높은 탑과 호수', 'The tallest tower and its lake', 127.100, 37.513, 4, 4, { turn: 20, date: '10-05', minutes: 960, tilt: 21, far: 0.45 }),
    E('gangnam', '서울 강남', 'Gangnam, Seoul', '테헤란로의 고층 건물', 'Towers along Teheran-ro', 127.035, 37.502, 4, 4, { turn: 340, date: '09-20', minutes: 1010, tilt: 23, far: 0.45 }),
    E('centum', '부산 센텀·광안리', 'Gwangalli, Busan', '바다 위의 다리와 마천루', 'A bridge at sea and its towers', 129.125, 35.160, 5, 5, { turn: 330, date: '05-20', minutes: 1060, tilt: 23, far: 0.45 }),
    E('daegu', '대구 도심', 'Central Daegu', '분지 속의 큰 도시', 'A big city in a basin', 128.595, 35.870, 5, 5, { turn: 15, date: '04-25', minutes: 980, tilt: 23, far: 0.45 }),
  ]],
  ['kcities', 'block', '한국의 여러 도시', 'More cities of Korea', [
    E('daejeon', '대전 둔산', 'Dunsan, Daejeon', '정부 청사와 공원', 'Government towers and parks', 127.385, 36.353, 4, 4, { turn: 20, date: '05-10', minutes: 980, tilt: 23, far: 0.45 }),
    E('gwangju', '광주 도심', 'Central Gwangju', '무등산 아래 도시', 'A city below Mudeungsan', 126.918, 35.149, 5, 5, { turn: 300, date: '05-18', minutes: 1000, tilt: 23, far: 0.45 }),
    E('suwon', '수원 화성', 'Hwaseong, Suwon', '성곽이 두른 옛 도심', 'An old town inside its walls', 127.015, 37.283, 4, 4, { turn: 340, date: '10-08', minutes: 970, tilt: 23, far: 0.45 }),
    E('jeonju', '전주 한옥마을', 'Jeonju Hanok Village', '기와지붕 골목', 'Lanes of tiled roofs', 127.151, 35.816, 3.6, 3.6, { turn: 15, date: '04-20', minutes: 990, tilt: 25, far: 0.45 }),
    E('jejucity', '제주시', 'Jeju City', '한라산 앞의 항구', 'A harbour before Hallasan', 126.525, 33.508, 5, 5, { turn: 180, date: '06-01', minutes: 1020, tilt: 23, far: 0.45 }),
  ]],
  ['world', 'up', '세계의 산', 'Mountains of the world', [
    E('fuji', '후지산', 'Mount Fuji', '고른 원뿔', 'An even cone', 138.731, 35.363, 26, 26, { turn: 10, date: '12-10', minutes: 570 }),
    E('matterhorn', '마터호른', 'Matterhorn', '네 개의 벽', 'Four faces', 7.660, 45.985, 9, 9, { turn: 215, date: '09-01', minutes: 560, tilt: 28 }),
    E('everest', '에베레스트', 'Everest', '가장 높은 곳', 'The highest of all', 86.915, 27.975, 20, 20, { turn: 20, date: '05-15', minutes: 540, tilt: 34 }),
    E('k2', 'K2', 'K2', '카라코람의 피라미드', 'The pyramid of the Karakoram', 76.513, 35.870, 20, 20, { turn: 345, date: '07-25', minutes: 520, tilt: 34 }),
    E('kilimanjaro', '킬리만자로', 'Kilimanjaro', '초원 위의 눈', 'Snow above the savanna', 37.355, -3.070, 44, 40, { turn: 340, date: '02-01', minutes: 520, up: 1.5 }),
  ]],
  ['fire', 'heat', '화산과 분화구', 'Volcanoes and craters', [
    E('vesuvius', '베수비오', 'Vesuvius', '폼페이를 덮은 산', 'The mountain of Pompeii', 14.427, 40.822, 13, 13, { turn: 30, date: '10-01', minutes: 960 }),
    E('crater', '크레이터 레이크', 'Crater Lake', '무너진 산의 호수', 'A lake in a fallen mountain', -122.110, 42.940, 16, 16, { turn: 15, date: '08-10', minutes: 620 }),
    E('helens', '세인트헬렌스', 'Mount St Helens', '옆으로 터진 화산', 'The one that burst sideways', -122.188, 46.205, 14, 14, { turn: 170, date: '08-01', minutes: 560 }),
    E('etna', '에트나', 'Etna', '늘 연기를 뿜는 산', 'Never quite asleep', 15.000, 37.750, 30, 30, { turn: 340, date: '04-20', minutes: 530 }),
    E('bromo', '브로모', 'Bromo', '모래 바다의 분화구', 'Cones in a sea of sand', 112.950, -7.945, 15, 15, { turn: 20, date: '08-15', minutes: 420, map: 's2' }),
  ]],
  ['dry', 'bars', '협곡과 사막', 'Canyons and deserts', [
    E('grand', '그랜드캐니언', 'Grand Canyon', '20억 년의 층', 'Two thousand million years', -112.110, 36.100, 22, 18, { turn: 15, date: '10-05', minutes: 980 }),
    E('monument', '모뉴먼트밸리', 'Monument Valley', '홀로 선 바위들', 'Rocks that stand alone', -110.090, 36.975, 12, 12, { turn: 30, date: '11-01', minutes: 960 }),
    E('yosemite', '요세미티', 'Yosemite', '빙하가 깎은 벽', 'Walls cut by ice', -119.580, 37.735, 13, 9, { turn: 75, date: '05-20', minutes: 1020, tilt: 30 }),
    E('sossusvlei', '소수스블레이', 'Sossusvlei', '붉은 모래 언덕', 'Red dunes', 15.330, -24.735, 14, 11, { turn: 320, date: '06-15', minutes: 500, map: 's2', up: 2 }),
    E('zion', '자이언', 'Zion', '좁고 깊은 골짜기', 'Narrow and deep', -112.950, 37.265, 10, 10, { turn: 10, date: '10-20', minutes: 900 }),
  ]],
  ['ice', 'winter', '빙하와 피오르', 'Glaciers and fjords', [
    E('geiranger', '게이랑에르 피오르', 'Geirangerfjord', '일곱 자매 폭포', 'The Seven Sisters', 7.120, 62.110, 16, 14, { turn: 100, date: '06-21', minutes: 1080 }),
    E('milford', '밀퍼드 사운드', 'Milford Sound', '바다로 떨어지는 산', 'Mountains into the sea', 167.880, -44.640, 16, 14, { turn: 140, date: '01-15', minutes: 1020 }),
    E('aletsch', '알레치 빙하', 'Aletsch Glacier', '알프스의 가장 긴 얼음', 'The longest ice of the Alps', 8.035, 46.480, 20, 20, { turn: 350, date: '08-20', minutes: 620 }),
    E('paine', '토레스델파이네', 'Torres del Paine', '파타고니아의 탑', 'Towers of Patagonia', -73.000, -50.975, 22, 20, { turn: 330, date: '12-25', minutes: 560 }),
    E('denali', '디날리', 'Denali', '북미에서 가장 높은 산', 'The top of North America', -151.006, 63.069, 30, 30, { turn: 15, date: '06-10', minutes: 1020 }),
  ]],
  ['sea', 'anchor', '바다와 섬', 'Sea and islands', [
    E('santorini', '산토리니', 'Santorini', '물에 잠긴 분화구', 'A drowned crater', 25.400, 36.405, 18, 18, { turn: 60, date: '09-15', minutes: 1040, up: 1.5 }),
    E('borabora', '보라보라', 'Bora Bora', '산호초에 둘러싸인 산', 'A peak inside its reef', -151.740, -16.500, 13, 13, { turn: 20, date: '07-10', minutes: 560 }),
    E('rio', '리우데자네이루', 'Rio de Janeiro', '설탕빵산과 코르코바두', 'Sugarloaf and Corcovado', -43.185, -22.952, 10, 9, { turn: 290, date: '02-10', minutes: 1000 }),
    E('halong', '하롱베이', 'Ha Long Bay', '바다의 석회암 숲', 'A limestone forest at sea', 107.060, 20.870, 14, 14, { turn: 340, date: '11-10', minutes: 940, map: 's2', up: 1.5 }),
    E('madeira', '마데이라', 'Madeira', '대서양의 벼랑', 'Cliffs in the Atlantic', -16.960, 32.755, 30, 24, { turn: 20, date: '04-10', minutes: 620 }),
  ]],
  ['cities', 'storeys', '세계의 도시', 'Cities of the world', [
    E('manhattan', '맨해튼', 'Manhattan', '마천루의 그림자', 'Shadows of the towers', -73.992, 40.735, 9, 9, { turn: 30, date: '10-10', minutes: 1000, tilt: 23, far: 0.45 }),
    E('sanfrancisco', '샌프란시스코', 'San Francisco', '금문교와 언덕', 'Hills and the Golden Gate', -122.447, 37.792, 12, 10, { turn: 190, date: '09-20', minutes: 1020, up: 1.5, tilt: 25, far: 0.45 }),
    E('hongkong', '홍콩', 'Hong Kong', '빅토리아 피크와 항구', 'The Peak and the harbour', 114.160, 22.282, 7, 7, { turn: 200, date: '12-05', minutes: 950, tilt: 23, far: 0.45 }),
    E('paris', '파리', 'Paris', '별 모양의 길', 'Avenues like a star', 2.306, 48.862, 7, 6, { turn: 45, date: '05-05', minutes: 1110, tilt: 25, far: 0.45 }),
    E('tokyo', '도쿄', 'Tokyo', '황궁과 도쿄만', 'The palace and the bay', 139.757, 35.677, 8, 8, { turn: 320, date: '03-28', minutes: 960, tilt: 25, far: 0.45 }),
  ]],
  ['asia', 'skyline', '아시아·오세아니아의 도시', 'Cities of Asia and Oceania', [
    E('singapore', '싱가포르', 'Singapore', '마리나 베이의 마천루', 'Towers around Marina Bay', 103.856, 1.285, 4, 4, { turn: 330, date: '02-15', minutes: 1050, tilt: 23, far: 0.45 }),
    E('dubai', '두바이', 'Dubai', '세계에서 가장 높은 탑', 'The tallest tower on earth', 55.274, 25.197, 4, 4, { turn: 30, date: '01-20', minutes: 960, tilt: 20, far: 0.45 }),
    E('shanghai', '상하이', 'Shanghai', '황푸강을 사이에 둔 두 도시', 'Two cities across the Huangpu', 121.497, 31.238, 4, 4, { turn: 300, date: '10-20', minutes: 970, tilt: 21, far: 0.45 }),
    E('sydney', '시드니', 'Sydney', '오페라 하우스와 항구', 'The Opera House and its harbour', 151.211, -33.860, 4, 4, { turn: 200, date: '12-15', minutes: 1080, tilt: 23, far: 0.45 }),
    E('taipei', '타이베이', 'Taipei', '대나무 마디 같은 탑', 'A tower like bamboo', 121.562, 25.035, 4, 4, { turn: 20, date: '11-10', minutes: 940, tilt: 23, far: 0.45 }),
  ]],
  ['europe', 'address', '유럽의 도시', 'Cities of Europe', [
    E('london', '런던', 'London', '템스강과 시티', 'The Thames and the City', -0.088, 51.511, 4, 4, { turn: 330, date: '06-10', minutes: 1140, tilt: 23, far: 0.45 }),
    E('rome', '로마', 'Rome', '콜로세움에서 바티칸까지', 'From the Colosseum to the Vatican', 12.475, 41.897, 4.5, 4.5, { turn: 320, date: '04-21', minutes: 1080, tilt: 27, far: 0.45 }),
    E('barcelona', '바르셀로나', 'Barcelona', '모서리를 깎은 네모 구역', 'Blocks with their corners cut', 2.168, 41.397, 4, 4, { turn: 315, date: '05-15', minutes: 1120, tilt: 27, far: 0.45 }),
    E('istanbul', '이스탄불', 'Istanbul', '두 대륙 사이의 도시', 'A city between two continents', 28.977, 41.015, 5, 5, { turn: 20, date: '09-15', minutes: 1060, tilt: 25, far: 0.45 }),
    E('prague', '프라하', 'Prague', '다리와 성의 옛 도시', 'An old town of bridges', 14.412, 50.088, 3.6, 3.6, { turn: 300, date: '05-01', minutes: 1100, tilt: 27, far: 0.45 }),
  ]],
  ['america', 'street', '아메리카의 도시', 'Cities of the Americas', [
    E('chicago', '시카고', 'Chicago', '마천루가 태어난 곳', 'Where skyscrapers were born', -87.630, 41.883, 4, 4, { turn: 300, date: '09-10', minutes: 1020, tilt: 21, far: 0.45 }),
    E('losangeles', '로스앤젤레스', 'Los Angeles', '넓은 평지의 도심', 'Towers on a wide plain', -118.255, 34.050, 4, 4, { turn: 30, date: '03-10', minutes: 1000, tilt: 23, far: 0.45 }),
    E('vancouver', '밴쿠버', 'Vancouver', '산과 바다 사이', 'Between mountains and sea', -123.118, 49.285, 4, 4, { turn: 20, date: '07-15', minutes: 1140, tilt: 23, far: 0.45 }),
    E('toronto', '토론토', 'Toronto', '호숫가의 높은 탑', 'A tall tower by the lake', -79.383, 43.646, 4, 4, { turn: 345, date: '08-20', minutes: 1080, tilt: 21, far: 0.45 }),
    E('seattle', '시애틀', 'Seattle', '언덕 위의 항구 도시', 'A harbour city on its hills', -122.337, 47.609, 4, 4, { turn: 60, date: '07-20', minutes: 1140, tilt: 23, far: 0.45 }),
  ]],
];
export const EXAMPLES = GROUPS.flatMap(([group, , , , l]) => l.map((e) => ({ ...e, group })));
/** The map itself is a file, as users save them: this is what the start page opens. */
export const fileOf = (e) => `./samples/${e.group}/${e.id}.mygeo`;

/** What to begin for: id, icon, names, words, an example's place, and what is set. */
export const STARTS = [
  ['blank', 'file', '새 지도', 'New map', '내 위치에서 시작', 'From the usual place'],
  ['hike', 'topo', '등산 지도', 'Hiking map', '등고선과 등산로', 'Contours and trails', 'seorak', { map: 'opentopo', overlays: ['hiking'], look: { contours: true } }],
  ['photo', 'satellite', '위성 사진', 'Satellite view', '사진을 입힌 3D', 'A photo over the land', 'halla', { map: 'esri-imagery' }],
  ['relief', 'colours', '높이 색 지도', 'Height colours', '낮은 곳에서 높은 곳까지', 'From low to high', 'jiri', { look: { mode: 'height', contours: true } }],
  ['steep', 'slope', '경사 분석', 'Steepness', '가파른 곳 찾기', 'Where it is steep', 'bukhan', { look: { mode: 'slope' } }],
  ['light', 'hours', '햇빛 시간', 'Hours of sun', '하루에 해 드는 시간', 'How long the sun shines', 'yosemite', { after: 'hours' }],
  ['shadow', 'shadow', '도시의 그림자', 'City shadows', '건물과 시간별 그늘', 'Buildings through the day', 'haeundae', { map: 'carto' }],
  ['flood', 'flood', '물 높이', 'Water level', '물이 차오르면', 'When the water rises', 'songdo', { map: 'osm', look: { water: true, level: 6 } }],
  ['sight', 'viewshed', '보이는 범위', 'What is seen', '봉우리에서의 전망', 'The view from a peak', 'seorak', { after: 'sight' }],
  ['cut', 'profile', '능선 단면', 'Section of a ridge', '거리와 높이 그래프', 'Distance against height', 'jiri', { after: 'cut' }],
  ['gpx', 'route', '내 경로 파일', 'My track', 'GPX, KML, GeoJSON', 'GPX, KML, GeoJSON', '', { act: 'import-ways' }],
  ['own', 'import', '내 고도 파일', 'My heights', 'GeoTIFF, HGT, ASC', 'GeoTIFF, HGT, ASC', '', { act: 'import-heights' }],
];
