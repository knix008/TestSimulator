// Names of sketch constraints and sketch elements as the user sees them (task panel, dimension tips).
// The sketch data keeps the ids ('horizontal', 'pointOnLine', 'ellipseArc' …); these are the words.

const CONSTRAINTS = {
  coincident: ['일치', 'Coincident'],
  pointOnLine: ['선 위의 점', 'Point on line'],
  pointOnCircle: ['원 위의 점', 'Point on circle'],
  pointOnObject: ['객체 위의 점', 'Point on object'],
  horizontal: ['수평', 'Horizontal'],
  vertical: ['수직', 'Vertical'],
  parallel: ['평행', 'Parallel'],
  perpendicular: ['직각', 'Perpendicular'],
  tangent: ['접선', 'Tangent'],
  smooth: ['매끄럽게', 'Smooth'],
  equalCurvature: ['같은 곡률', 'Equal curvature'],
  equal: ['같음', 'Equal'],
  symmetric: ['대칭', 'Symmetric'],
  midpoint: ['중점', 'Midpoint'],
  collinear: ['한 직선 위', 'Collinear'],
  concentric: ['동심', 'Concentric'],
  coradial: ['같은 원', 'Coradial'],
  merge: ['합침', 'Merge'],
  pierce: ['관통점', 'Pierce'],
  fix: ['고정', 'Fix'],
  distance: ['거리', 'Distance'],
  hdistance: ['수평 거리', 'Horizontal distance'],
  vdistance: ['수직 거리', 'Vertical distance'],
  radius: ['반지름', 'Radius'],
  diameter: ['지름', 'Diameter'],
  angle: ['각도', 'Angle'],
  arcLength: ['호 길이', 'Arc length'],
  block: ['블록', 'Block'],
  snell: ['굴절 (스넬 법칙)', 'Refraction (Snell\'s law)'],
  internalAlignment: ['내부 정렬', 'Internal alignment'],
};

const ELEMENTS = {
  point: ['점', 'Point'],
  line: ['선', 'Line'],
  circle: ['원', 'Circle'],
  arc: ['호', 'Arc'],
  spline: ['B-스플라인', 'B-spline'],
  ellipse: ['타원', 'Ellipse'],
  ellipseArc: ['타원 호', 'Elliptical arc'],
  conic: ['원뿔 곡선', 'Conic'],
  equation: ['수식 곡선', 'Equation curve'],
  text: ['글자', 'Text'],
};

const TOOLS = { select: ['고르기', 'Select'] };

const pick = (table, id, lang) => (table[id] ? table[id][lang === 'ko' ? 0 : 1] : String(id ?? ''));

export const constraintName = (type, lang) => pick(CONSTRAINTS, type, lang);
export const elementName = (type, lang) => pick(ELEMENTS, type, lang);
export const sketchToolName = (tool, lang) => (TOOLS[tool] ? pick(TOOLS, tool, lang) : null);
export const SKETCH_WORDS = { CONSTRAINTS, ELEMENTS, TOOLS };
