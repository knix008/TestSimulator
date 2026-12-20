// The Korean names of the choices in the Edit Mode and UV operators, with the English one where the plain title of the value reads badly.
import { addEnumNames } from './i18n.js';

addEnumNames({
  MINIMUM_STRETCH: '늘어남 최소', CUT_OPEN: ['Cut Open', '잘라서 펴기'], LEAVE_CLOSED: ['Leave as They Are', '그대로 두기'], VIEW_ON_EQUATOR: ['View on Equator', '적도에서 보기'], VIEW_ON_POLES: ['View on Poles', '극에서 보기'], ALIGN_TO_OBJECT: ['Align to Object', '오브젝트에 맞춤'],
  POLAR_ZX: ['Polar ZX', '극 ZX'], POLAR_ZY: ['Polar ZY', '극 ZY'], ALIGN_AUTO: ['Align Auto', '자동 정렬'], ALIGN_X: ['Align Vertically', '세로로 한 줄 (X 같게)'], ALIGN_Y: ['Align Horizontally', '가로로 한 줄 (Y 같게)'],
  ALIGN_S: ['Straighten', '곧게 펴기'], ALIGN_T: ['Straighten X', 'X로 곧게 펴기'], ALIGN_U: ['Straighten Y', 'Y로 곧게 펴기'],
  ANGLE_BASED: '각도 기준', CONFORMAL: '등각', UV: ['UVs', 'UV 이음매'], NOTEQUAL: ['Not Equal', '같지 않음'], GIMBAL: '짐벌', POS: ['Positive', '+ 쪽'], NEG: ['Negative', '− 쪽'], BEVEL: '베벨 가중치', FREESTYLE: '프리스타일 표시',
  VERT_NORMAL: ['Normal', '노멀'], VERT_FACES: ['Number of Faces', '붙은 면 수'], VERT_GROUPS: ['Vertex Groups', '꼭짓점 그룹'], VERT_EDGES: ['Number of Edges', '붙은 엣지 수'], VERT_CREASE: ['Vertex Crease', '꼭짓점 크리스'],
  EDGE_LENGTH: ['Length', '길이'], EDGE_DIR: ['Direction', '방향'], EDGE_FACES: ['Number of Faces Around', '둘레의 면 수'], EDGE_FACE_ANGLE: ['Face Angles', '면 사이 각도'], EDGE_CREASE: ['Crease', '크리스'], EDGE_BEVEL: ['Bevel', '베벨 가중치'], EDGE_SEAM: ['Seam', '씸'], EDGE_SHARP: ['Sharpness', '샤프'], EDGE_FREESTYLE: ['Freestyle Marks', '프리스타일 표시'],
  FACE_MATERIAL: ['Material', '재질'], FACE_SIDES: ['Polygon Sides', '변의 수'], FACE_PERIMETER: ['Perimeter', '둘레'], FACE_NORMAL: ['Normal', '노멀'], FACE_COPLANAR: ['Coplanar', '같은 평면'], FACE_SMOOTH: ['Flat/Smooth', '각지게/부드럽게'], FACE_FREESTYLE: ['Freestyle Marks', '프리스타일 표시'],
  INNERVERT: ['Inner Vertex', '안쪽 꼭짓점'], STRAIGHT_CUT: '곧게 자르기', BEAUTY: '고르게', FIXED: '고정', FIXED_ALTERNATE: '고정 (반대쪽)', SHORTEST_DIAGONAL: '짧은 대각선', LONGEST_DIAGONAL: '긴 대각선',
  NEGATIVE_X: ['−X to +X', '−X에서 +X로'], POSITIVE_X: ['+X to −X', '+X에서 −X로'], NEGATIVE_Y: ['−Y to +Y', '−Y에서 +Y로'], POSITIVE_Y: ['+Y to −Y', '+Y에서 −Y로'], NEGATIVE_Z: ['−Z to +Z', '−Z에서 +Z로'], POSITIVE_Z: ['+Z to −Z', '+Z에서 −Z로'],
  VIEW_ZAXIS: ['View Z Axis', '뷰 Z축'], VIEW_XAXIS: ['View X Axis', '뷰 X축'], CURSOR_DISTANCE: '커서와의 거리', RANDOMIZE: '무작위', REVERSE: '거꾸로', COORDINATES: '좌표', RESET: '초기화', WEAK: '약하게', STRONG: '강하게',
  SELECT_UNSELECT: ['Selected / Unselected', '선택한 것과 나머지'], FAST: '빠르게', EXACT: '정확하게', DISTANCE: '거리', ANGLE: '각도', PIN: ['Pinned', '고정'], LENGTH_3D: ['Length 3D', '3D 길이'], AREA_3D: ['Area 3D', '3D 넓이'], SIDES: ['Polygon Sides', '변의 수'], WINDING: '감긴 방향',
  LOOSE: ['By Loose Parts', '떨어진 조각마다'],
  INDIVIDUAL_ORIGINS: '아일랜드마다', SHARED_LOCATION: '같은 자리', SHARED_VERTEX: '같은 꼭짓점', PIXELS: '픽셀', ORIGIN: '원점', CURSOR_OFFSET: ['Cursor (Offset)', '커서 (모양 유지)'], ADJACENT_UNSELECTED: '이웃한 선택 안 된 것',
  CLOSEST_UDIM: ['Closest UDIM', '가장 가까운 UDIM'], ACTIVE_UDIM: ['Active UDIM', '활성 UDIM'], ORIGINAL_AABB: ['Original Bounds', '원래 범위'], ANY: '자유롭게', CARDINAL: '90도씩', AXIS_ALIGNED: '축에 맞춰', AXIS_ALIGNED_X: ['Axis-aligned (Horizontal)', '축에 맞춰 (가로)'], AXIS_ALIGNED_Y: ['Axis-aligned (Vertical)', '축에 맞춰 (세로)'],
  SCALED: '크기에 비례', FRACTION: '전체의 비율', ROTATION_SCALE: ['Rotation and Scale', '회전과 크기'], LOCKED: '모두 고정', CONCAVE: ['Exact Shape (Concave)', '정확한 모양 (오목)'], CONVEX: ['Boundary Shape (Convex)', '바깥 모양 (볼록)'], AABB: ['Bounding Box', '경계 상자'],
  EVEN: '똑같이', LENGTH_AVERAGE: ['Length Average', '평균 길이'], SEL_FACES: ['Selected Faces', '선택한 면'], ALL_FACES: '모든 면', UDIM: ['UDIM', 'UDIM'], SVG: ['SVG', 'SVG'], EPS: ['EPS', 'EPS'], PNG: ['PNG', 'PNG'],
});
