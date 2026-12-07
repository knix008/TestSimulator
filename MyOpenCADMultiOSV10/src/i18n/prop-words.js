// Words for the property editor: the names of property groups ("Linear pattern") and of enum choices
// ("TwoDistances", "H_Axis") in Korean and English. Korean comes from the dictionaries below (every group and
// choice the workbenches define is listed, test/unit/propwords.test.js checks that); English humanizes the id
// ("TwoDistances" → "Two distances", "H_Axis" → "H axis", "ObjectXY" → "Object XY") with a few overrides.
// A property's own optionLabels still win over these (props.js / task.js look there first).

/** Property group names in Korean (the ids are already English words). */
const GROUP_KO = {
  Base: '기본', Display: '표시', 'Object style': '객체 모양', Selection: '선택', Link: '링크', Curves: '곡선', Attachment: '부착', Sketch: '스케치', Data: '데이터',
  // Part primitives and features
  Box: '상자', Cylinder: '원기둥', Sphere: '구', Cone: '원뿔', Torus: '토러스', Tube: '관', Prism: '각기둥', Wedge: '쐐기',
  Ellipsoid: '타원체', Plane: '평면', Polygon: '다각형', Circle: '원', Ellipse: '타원', Line: '선', Point: '점', Helix: '나선',
  Spiral: '소용돌이선', Boolean: '불리언', Section: '단면', Compound: '복합체', Extrude: '돌출', Revolve: '회전', Mirror: '대칭',
  Fillet: '모깎기', Chamfer: '모따기', Loft: '로프트', Sweep: '스윕', Offset: '오프셋', Thickness: '두께', Refine: '정리',
  Scale: '축척', Ruled: '룰드 곡면', Face: '면', Reverse: '뒤집기', Shape: '형상',
  // Part design
  Body: '몸체', 'Part Design': '파트 설계', Draft: '구배', Transformation: '변환', Mirrored: '대칭 복사', 'Linear pattern': '선형 패턴',
  'Polar pattern': '원형 패턴', 'Multi transform': '다중 변환', Datum: '기준 요소', Binder: '형상 바인더', Clone: '복제', Pad: '패드',
  Direction: '방향', Pocket: '포켓', Revolution: '회전 돌출', Groove: '회전 홈', Hole: '구멍', 'Drill point': '드릴 끝',
  'Hole cut': '구멍 머리 가공', Thread: '나사', Taper: '테이퍼', Pipe: '파이프',
  // Spreadsheet, mesh, CSG, points
  Spreadsheet: '스프레드시트', Mesh: '메시', Cube: '정육면체', Tessellation: '삼각형 분할', Conversion: '변환', Decimate: '단순화',
  Smooth: '매끄럽게', 'Fill holes': '구멍 메우기', Components: '구성 요소', Sections: '단면들', Curvature: '곡률', CSG: 'CSG',
  Output: '출력', Resize: '크기 조절', Points: '점군',
  // Draft (2D drafting)
  Grid: '격자', Style: '스타일', Dimension: '치수', Label: '라벨', Hatch: '해치', Array: '배열', Orthogonal: '직교 배열',
  Polar: '극좌표 배열', Circular: '원형 배열', '2D view': '2D 뷰', Layer: '레이어', 'Working plane': '작업 평면',
  // Surface
  Filling: '채우기', Extend: '연장', 'Blend curve': '연결 곡선', Sew: '꿰매기', Projection: '투영', 'Cut faces': '면 자르기',
  // Architecture
  Wall: '벽', IFC: 'IFC', Structure: '구조', Window: '창', Door: '문', Roof: '지붕', Slab: '슬래브', Ceiling: '천장', Panel: '패널',
  Stairs: '계단', Result: '결과', Railing: '난간', Equipment: '설비', Space: '공간', Site: '대지', Building: '건물', Level: '층',
  'Building part': '건물 부분', Axis: '축', 'Axis system': '축 체계', Component: '구성 요소', 'Cut plane': '자르는 평면', 'Structural system': '구조 체계', Schedule: '일람표', Element: '요소', Rebar: '철근',
  // Reverse engineering
  Fit: '맞춤', Region: '영역', Surface: '곡면', Segmentation: '분할', Reconstruction: '재구성',
  Normals: '법선', 'Ball pivoting': '공 굴리기', 'Implicit surface': '음함수 표면', Outliers: '튀는 점', Downsampling: '점 줄이기',
  // Assembly
  Assembly: '조립품', Part: '부품', Joint: '조인트', 'Exploded view': '분해도', Interference: '간섭',
  // Technical drawing
  Page: '페이지', Template: '양식', 'Title block': '표제란', 'Drawing view': '도면 뷰', Position: '위치', Lines: '선',
  Detail: '상세도', Format: '형식', Tolerance: '공차', Annotation: '주석', Balloon: '풍선', Target: '대상', Leader: '지시선',
  'Centre line': '중심선', Symbol: '기호', Table: '표',
  // Machining
  Job: '작업', Stock: '소재', Setup: '설정', Heights: '높이', Machine: '기계', Tool: '공구', Feeds: '이송', Operation: '가공',
  Depths: '깊이', Pattern: '패턴', Tabs: '탭', Drilling: '드릴링', Engrave: '각인', Dressup: '경로 보정', Ramp: '경사 진입',
  Lead: '진입·진출', Simulation: '시뮬레이션',
  // FEM and materials
  Analysis: '해석', Material: '재료', 'Custom values': '사용자 값', Constraint: '구속 조건', Displacement: '변위', Force: '힘',
  Pressure: '압력', Gravity: '중력', Temperature: '온도', 'Heat flux': '열유속', Convection: '대류', Solver: '해석기',
  Mechanical: '기계적 성질', Thermal: '열적 성질', Appearance: '모양', Assignment: '적용 대상',
  'Nonlinear material': '비선형 재료', Electromagnetic: '전자기 성질', Transient: '과도 해석', Nonlinear: '비선형 해석', Harmonic: '조화 응답',
  // FEM (fem-gaps.js)
  Mesher: '메시 생성기', Magnetodynamic: '자기 동역학', Bearing: '베어링', Pulley: '풀리', 'Rigid body': '강체 연결', 'Initial flow': '초기 유동', 'Fluid section': '유체 구간',
  'Network result': '배관망 결과', 'Fluid boundary': '유체 경계', Magnetization: '자화', Coil: '코일', Field: '자기장', Constants: '상수', 'Reinforced material': '보강 재료', 'Boundary layer': '경계층',
  'Node set': '절점 집합', 'Element set': '요소 집합', Branch: '가지', Function: '함수', 'Clip region': '영역 자르기', 'Function cut': '함수 단면', Linearization: '선형화',
  Histogram: '히스토그램', Flux: '플럭스', 'External solver': '외부 해석기', Run: '실행',
  Contact: '접촉', Spring: '스프링', 'Heat source': '발열', Rotation: '회전', Load: '하중', Transform: '좌표계', Electric: '전기',
  Magnetic: '자기', Velocity: '속도', Flow: '유동', Fluid: '유체', Beam: '보', Shell: '셸', Group: '그룹', Clip: '자르기', Cut: '단면',
  Contours: '등값면', Arrows: '화살표', Warp: '변형 형상', Probe: '점 값', Calculator: '수식', Combination: '조합',
  // Inspection, robot
  Deviation: '편차', Check: '검사', Robot: '로봇', Joints: '관절', Kinematics: '기구학', Limits: '한계', Waypoint: '경유점',
  Trajectory: '궤적',
  // Sheet metal
  'Sheet metal': '판금', Bend: '굽힘', Relief: '릴리프', Unfold: '펼치기', Hem: '헤밍', Corner: '모서리', 'Form tool': '성형 도구', Jog: '단차', Junction: '이음매',
  // Render
  Camera: '카메라', Picture: '그림', Background: '배경', 'Sun and sky': '해와 하늘', Ground: '바닥', Turntable: '턴테이블', Contents: '구성 요소',
  Look: '겉모습', Emission: '발광', Texture: '텍스처', Light: '조명', Lens: '렌즈',
  // Image, plot
  Image: '그림', 'Real size': '실제 크기', Labels: '이름표', Axes: '축', Legend: '범례', Series: '계열',
  // Part, Part Design additions
  Fragments: '조각', Slice: '자르기', Join: '벽 잇기', Filter: '거르기', 'Shape builder': '모양 만들기', Solid: '입체', 'Cross sections': '여러 단면',
  Defeaturing: '특징 제거', Measure: '측정', Gear: '기어', Sprocket: '스프로킷', Shaft: '축', 'Shaft loads': '축 하중', Split: '평면 자르기',
};

/** Enum choices in Korean. Values that stay as they are (axes, planes, units, sizes) are in KEEP below. */
const OPTION_KO = {
  // Directions, modes, attachment
  Normal: '법선', Custom: '사용자 지정', custom: '사용자 지정', Transformed: '변형', 'Right corner': '직각 모서리',
  'Round corner': '둥근 모서리', Arc: '호', Intersection: '교차', Deactivated: '사용 안 함', FlatFace: '평평한 면',
  ObjectXY: '객체 XY', EqualDistance: '같은 거리', TwoDistances: '두 거리', DistanceAndAngle: '거리와 각도', Skin: '외피',
  Pipe: '파이프', RectoVerso: '양면', H_Axis: '가로 축', V_Axis: '세로 축', N_Axis: '법선 축', Reference: '참조',
  OverallLength: '전체 길이', Offset: '간격', ThreePoints: '세 점', TwoPoints: '두 점', Edge: '모서리', PlaneNormal: '평면 법선',
  Origin: '원점', Vertex: '꼭짓점', Center: '가운데', Fuse: '합치기', Cut: '빼기', Common: '공통 부분',
  // Pad, pocket, revolution, hole
  Length: '길이', TwoLengths: '두 길이', ThroughAll: '관통', UpToFirst: '첫 면까지', UpToLast: '마지막 면까지',
  UpToFace: '지정한 면까지', Angle: '각도', TwoAngles: '두 각도', Dimension: '치수', Flat: '평평하게', Angled: '각진 끝',
  None: '없음', Counterbore: '카운터보어', Countersink: '카운터싱크',
  // Pipe, helix
  Standard: '표준', Frenet: '프레네', 'pitch-height': '피치와 높이', 'pitch-turns': '피치와 회전수', 'height-turns': '높이와 회전수',
  // Mesh, CSG, points
  Union: '합집합', Difference: '차집합', Laplace: '라플라스', Taubin: '타우빈', Mean: '평균', Gaussian: '가우스', Maximum: '최대',
  Minimum: '최소', Absolute: '절댓값', Solid: '솔리드', Mesh: '메시', Sampled: '표본 추출', Vertices: '꼭짓점 전체',
  Centroids: '중심점',
  // Draft
  inscribed: '내접', circumscribed: '외접', 'Top-Left': '위 왼쪽', 'Top-Center': '위 가운데', 'Top-Right': '위 오른쪽',
  'Middle-Left': '가운데 왼쪽', 'Middle-Center': '정가운데', 'Middle-Right': '가운데 오른쪽', 'Bottom-Left': '아래 왼쪽',
  'Bottom-Center': '아래 가운데', 'Bottom-Right': '아래 오른쪽', Left: '왼쪽', Right: '오른쪽', Arrow: '화살표', Tick: '사선',
  Name: '이름', Label: '라벨', Area: '면적', Volume: '부피', Position: '위치', Lines: '선', Cross: '십자', ortho: '직교',
  polar: '극좌표', circular: '원형', 'Individual faces': '개별 면', Cutlines: '절단선', Cutfaces: '절단면', Dashed: '파선',
  Dotted: '점선', Dashdot: '일점 쇄선',
  // Surface
  Auto: '자동', Start: '시작', End: '끝', All: '전체', Inside: '안쪽', Outside: '바깥쪽',
  // Architecture
  Column: '기둥', Beam: '보', Rectangular: '직사각형', Round: '원형 봉', Tube: '원형 관', Fixed: '고정', Casement: '여닫이',
  Sliding: '미닫이', Single: '외짝', Double: '양짝', Middle: '중간', Box: '상자', Table: '탁자', Chair: '의자', Bed: '침대',
  Cabinet: '수납장', Desk: '책상', Numbers: '숫자', Letters: '문자', Walls: '벽', Openings: '개구부', Structure: '구조',
  Slabs: '슬래브', Spaces: '공간', Other: '기타',
  // Reverse engineering
  Plane: '평면', Cylinder: '원기둥', Sphere: '구', Cone: '원뿔',
  // Assembly joints
  fixed: '고정', revolute: '회전', cylindrical: '원통', slider: '슬라이더', ball: '볼', planar: '평면', distance: '거리',
  parallel: '평행', perpendicular: '수직', angle: '각도',
  // Technical drawing
  Letter: '레터', Landscape: '가로', Portrait: '세로', 'First angle': '제1각법', 'Third angle': '제3각법', 'Title block': '표제란',
  'Frame only': '테두리만', Front: '정면', Top: '위', Rear: '뒤', Bottom: '아래', Isometric: '등각', Page: '페이지 기준',
  Automatic: '자동', Up: '위', Down: '아래', Distance: '거리', DistanceX: '가로 거리', DistanceY: '세로 거리', Radius: '반지름',
  Diameter: '지름', Circle: '원', Rectangle: '직사각형', Triangle: '삼각형', Hexagon: '육각형', Dot: '점',
  'Between lines': '두 선 사이', Face: '면', Points: '점', SurfaceFinish: '표면 거칠기', SurfaceMachined: '제거 가공',
  SurfaceNoRemoval: '제거 가공 금지', WeldFillet: '필릿 용접', WeldSquare: 'I형 맞대기 용접', WeldV: 'V형 용접', Datum: '데이텀',
  // Machining
  box: '직육면체', cylinder: '원기둥', stockTopCenter: '소재 윗면 중심', stockTopCorner: '소재 윗면 모서리',
  stockBottomCorner: '소재 아랫면 모서리', model: '모델 원점', inch: '인치', generic: '일반', hobby: '취미용',
  printer: '프린터 방식', endmill: '엔드밀', bullnose: '불노즈', drill: '드릴', chamfer: '모따기', vbit: 'V 비트',
  outside: '바깥쪽', inside: '안쪽', climb: '하향 절삭', conventional: '상향 절삭', offset: '오프셋', zigzag: '지그재그',
  dropCutter: '드롭 커터', waterline: '등고선', internal: '암나사', external: '수나사', right: '오른쪽', left: '왼쪽',
  // FEM
  Library: '라이브러리', 'Material object': '재료 객체', Static: '정적', Frequency: '고유 진동수', Thermal: '열',
  Bonded: '접착', Contact: '접촉', 'von Mises stress': '폰 미제스 응력', Displacement: '변위', 'Displacement X': '변위 X',
  'Displacement Y': '변위 Y', 'Displacement Z': '변위 Z', 'Max principal stress': '최대 주응력',
  'Min principal stress': '최소 주응력', 'Safety factor': '안전율', Temperature: '온도', 'Mode shape': '모드 형상',
  Buckling: '선형 좌굴', 'Transient thermal': '과도 열', 'Thermo-mechanical': '열-구조 연성', Nonlinear: '비선형', Harmonic: '조화 응답',
  'Electric force': '전기력', 'Magnetostatic 3D': '정자기 3D', 'Magnetodynamic 2D': '자기 동역학 2D', 'Magnetodynamic 3D': '자기 동역학 3D (와전류)', 'Transient flow': '과도 유동',
  Electrostatic: '정전기', 'Current flow': '전류 흐름', Flow: '점성 유동', Magnetostatic: '정자기 (2D)', Cylindrical: '원통 좌표계',
  'Plane stress': '평면 응력', 'Plane strain': '평면 변형률', Axisymmetric: '축대칭', Linear: '선형 합', 'Envelope max': '최대 포락선',
  'Envelope min': '최소 포락선', SRSS: '제곱합 제곱근', 'Magnetic potential': '자기 벡터 퍼텐셜', 'Magnetic flux density': '자속 밀도',
  // Render: texture projections
  uv: '면 좌표 (없으면 세 방향)', triplanar: '세 방향 투영', spherical: '구면 투영',
  // Robot
  generic6: '일반 6축', compact6: '소형 6축', joint: '관절 이동', linear: '직선 이동',
  // View
  'Flat Lines': '면과 선', Shaded: '음영', Wireframe: '와이어프레임',
  // Attachment modes (the attacher), pattern, pad, pipe and helix modes
  Translate: '원점만 옮기기', ObjectXZ: '객체 XZ', ObjectYZ: '객체 YZ', TangentPlane: '면에 접하는 평면', NormalToEdge: '곡선에 수직',
  FrenetNB: '프레네 NB', FrenetTN: '프레네 TN', FrenetTB: '프레네 TB', Concentric: '원과 동심', SectionOfRevolution: '회전 단면',
  ThreePointsPlane: '세 점 평면', ThreePointsNormal: '세 점에 수직', InertialCS: '관성 좌표계', OZX: '원점·Z·X 맞춤', OZY: '원점·Z·Y 맞춤',
  OXY: '원점·X·Y 맞춤', OXZ: '원점·X·Z 맞춤', OYZ: '원점·Y·Z 맞춤', OYX: '원점·Y·X 맞춤', OverallAngle: '전체 각도', UpToShape: '모양까지',
  Auxiliary: '보조 경로', Binormal: '고정 종법선', Synchronized: '동기화', Frozen: '고정 복사', Detached: '분리', Bearings: '베어링 두 개', Cantilever: '외팔보', 'Profile frame': '단면 그대로', 'Custom frame': '방향 지정', 'Reference frame': '참조 좌표계', Constant: '그대로', Multisection: '여러 단면', 'height-turns-growth': '높이·바퀴 수·반지름 증가',
};

/** Length units shown as they are in both languages. */
const UNITS = new Set(['mm', 'cm', 'm', 'in', 'ft', 'um', 'µm', 'km', 'yd', 'mil']);

/**
 * Choices that stay as they are in both languages: single letters and axis/plane names (X, XY, I, H …),
 * all-capital ids with digits (A4, IFC4, IFC2X3, C0, G1), thread sizes (M6, M1.6) and units.
 */
export const isKeptAsIs = (value) => {
  const s = String(value);
  return UNITS.has(s) || /^[A-Z]{1,3}$/.test(s) || /^[A-Z][A-Z0-9.]*\d[A-Z0-9.]*$/.test(s);
};

/** English labels where humanizing the id reads wrong. */
const OPTION_EN = {
  'von Mises stress': 'von Mises stress', generic6: 'Generic 6-axis', compact6: 'Compact 6-axis', vbit: 'V-bit',
  endmill: 'End mill', Cutlines: 'Cut lines', Cutfaces: 'Cut faces', Dashdot: 'Dash-dot', RectoVerso: 'Both sides',
  ortho: 'Orthogonal', FlatFace: 'Flat face', H_Axis: 'Horizontal axis', V_Axis: 'Vertical axis', N_Axis: 'Normal axis',
  'pitch-height': 'Pitch and height', 'pitch-turns': 'Pitch and turns', 'height-turns': 'Height and turns', 'height-turns-growth': 'Height, turns and growth',
  DistanceX: 'Horizontal distance', DistanceY: 'Vertical distance', 'Middle-Center': 'Middle center',
  model: 'Model origin', stockTopCenter: 'Stock top center', stockTopCorner: 'Stock top corner',
  stockBottomCorner: 'Stock bottom corner', SurfaceFinish: 'Surface finish (basic)', SurfaceMachined: 'Material removal',
  SurfaceNoRemoval: 'No material removal', WeldFillet: 'Fillet weld', WeldSquare: 'Square butt weld', WeldV: 'V-groove weld',
  joint: 'Joint move', linear: 'Linear move',
};

/** "TwoDistances" → "Two distances", "H_Axis" → "H axis", "ObjectXY" → "Object XY", "Top-Left" → "Top left". */
export function humanize(value) {
  const s = String(value);
  if (isKeptAsIs(s)) return s;
  const words = s
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .trim()
    .split(/\s+/);
  return words
    .map((w, i) => (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : /^[A-Z][a-z]+$/.test(w) ? w.toLowerCase() : w))
    .join(' ');
}

const isKo = (lang) => lang === 'ko';

/** A property group's name in the language ('ko' | 'en'); unknown groups show as they are. */
export function groupName(group, lang) {
  const g = String(group ?? '');
  return isKo(lang) ? GROUP_KO[g] ?? g : g;
}

/** Whether a choice has a word here (a Korean entry or a value kept as it is). */
export const hasOptionWord = (value) => Object.hasOwn(OPTION_KO, String(value)) || isKeptAsIs(value);

/** An enum choice's name in the language ('ko' | 'en'). */
export function optionName(value, lang) {
  const s = String(value ?? '');
  if (isKo(lang)) return OPTION_KO[s] ?? s;
  return OPTION_EN[s] ?? humanize(s);
}

// Drawing, BIM, assembly, CAM, surface, robot, inspection, reverse engineering and material additions.
Object.assign(GROUP_KO, {
  Break: '끊기', Cosmetic: '보조 도형', Highlight: '강조', Area: '면적', 'Curtain wall': '커튼월', Profile: '단면 형상', Frame: '골조', Fence: '울타리',
  Truss: '트러스', Layers: '층', Terrain: '지형', Project: '프로젝트', Reference: '참조', 'Panel cut': '패널 재단', Sheet: '시트', Coupling: '연동',
  Motion: '동작', Slot: '슬롯', 'V-carve': 'V 조각', Custom: '사용자 정의', Boundary: '경계', 'Axis map': '회전축 매핑', 'Z correction': '높이 보정',
  Curve: '곡선', Inspection: '검사', Components: '구성 요소', Polygon: '다각형', Fluid: '유체', Electromagnetic: '전자기',
  Probe: '탐침', Array: '배열', Trajectory: '궤적', Site: '대지',
  'Area cut': '영역 가공', 'Start point': '시작점', Workplane: '작업 평면', Path: '경로', 'Drag knife': '드래그 나이프', Toolbit: '공구 비트', File: '파일',
});
Object.assign(OPTION_KO, {
  'ANSI A': 'ANSI A 용지', 'ANSI B': 'ANSI B 용지', 'ANSI C': 'ANSI C 용지', 'ANSI D': 'ANSI D 용지', 'ANSI E': 'ANSI E 용지',
  Angle3: '세 점 각도', ArcLength: '호 길이', ExtentX: '가로 전체 길이', ExtentY: '세로 전체 길이',
  threadmill: '나사 밀', tap: '탭', heavy6: '대형 6축', light6: '경량 6축',
  IPE200: 'I형강 IPE200', IPE300: 'I형강 IPE300', HEA200: 'H형강 HEA200', HEA300: 'H형강 HEA300', UPN200: '채널 UPN200', L100x10: '앵글 L100x10', T100: 'T형강 T100', CHS168x8: '원형 강관 CHS168x8',
  Round100: '원형 100', Rect200x300: '사각 200x300', Pratt: '프랫', Howe: '하우', Warren: '워런', Millimetre: '밀리미터', Metre: '미터',
  Gears: '기어', Belt: '벨트', RackPinion: '랙과 피니언', Screw: '나사', on: '선 위', Stretch: '늘림', Coons: '쿤스', Curved: '곡면',
  Spline: '스플라인', Polyline: '꺾은선', Keep: '그대로',
});
Object.assign(OPTION_EN, { heavy6: 'Heavy 6-axis', light6: 'Light 6-axis', Angle3: 'Angle by three points', ArcLength: 'Arc length', ExtentX: 'Horizontal extent', ExtentY: 'Vertical extent', RackPinion: 'Rack and pinion', threadmill: 'Thread mill', on: 'On the line', Round100: 'Round 100', Rect200x300: 'Rectangle 200x300' });

// Stock from an existing solid (CAM) and robots read from a URDF file.
Object.assign(OPTION_KO, { solid: '기존 입체', urdf: 'URDF 로봇' });
Object.assign(OPTION_EN, { solid: 'Existing solid', urdf: 'URDF robot' });

/** The dictionaries, for the tests. */
export const PROP_WORDS = { GROUP_KO, OPTION_KO, OPTION_EN };
