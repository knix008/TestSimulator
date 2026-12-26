// The fields of a 3D command, made from what the engine says about it: what kind each one is, its
// name in words, which come first and how what was picked in the view is told to the engine.
import { L, lang } from '../i18n.js';
import { RARE } from './rare.js';

/** Names of fields: key → Korean. In English the key itself is spelled out. */
const KO = Object.fromEntries(`${RARE}|distance 거리|distance2 다른 쪽 거리|distance3 셋째 거리|radius 반지름|radius2 끝 반지름|diameter 지름|height 높이|width 너비|length 길이|depth 깊이|thickness 두께|thickness2 다른 쪽 두께|angle 각도|angle2 다른 쪽 각도|taper 옆면 기울기|taper2 다른 쪽 기울기|operation 만드는 방법|direction 방향|profiles 윤곽|sketch 스케치|face 면|faces 면|edges 모서리|edge 모서리|body 바디|bodies 바디|target 대상 바디|targets 대상 바디|tools 도구 바디|tool 도구|axis 축|plane 평면|base 기준|offset 띄우기|offset2 다른 쪽 띄우기|name 이름|body_name 새 바디 이름|component_name 새 부품 이름|new_component 새 부품으로|center 중심|corner 모서리 처리|position 자리|at 자리|point 점|points 점|a 첫째|b 둘째|c 셋째|p0 첫 점|p1 둘째 점|p2 셋째 점|start 시작|end 끝|through 지나는 점|sweep 도는 각도|sides 변의 수|count 개수|count1 첫 방향 개수|count2 둘째 방향 개수|spacing1 첫 방향 간격|spacing2 둘째 방향 간격|dir1 첫 방향|dir2 둘째 방향|features 피처|path 경로|path_sketch 경로 스케치|path_edges 경로 모서리|path_body 경로 바디|rails 안내선|sections 단면|orientation 놓이는 방향|twist 비틀기|scale 배율|factor 배율|factors 축마다 배율|major 큰 반지름|minor 작은 반지름|top_radius 윗 반지름|top_diameter 윗 지름|pitch 피치|revolutions 감은 수|section 단면 모양|section_size 단면 크기|section_position 단면 자리|wall 벽 두께|translate 옮기기|origin 돌리는 중심|copy 복사하기|keep_tools 도구 남기기|tangent_chain 이어진 모서리도|type 종류|kind 종류|mode 방식|flip 뒤집기|reverse 거꾸로|reversed 거꾸로|symmetric 양쪽으로 같게|through_all 모두 통과|to_next 다음 면까지|to 여기까지|to_offset 여기서 더|start_offset 시작 자리 띄우기|thin 얇은 벽|side 쪽|neutral 고정면|pull 빼는 방향|draft 구배|extend 늘여서 자르기|cb_diameter 자리 파기 지름|cb_depth 자리 파기 깊이|cs_diameter 접시 지름|cs_angle 접시 각도|tip_angle 끝 각도|size 규격|designation 규격|class 등급|modeled 실제로 깎기|hand 감는 방향|thread 나사산|clearance 틈새|fit 끼움|continuity 이어지는 정도|tolerance 허용 오차|closed 닫기|construction 보조선으로|periodic 닫힌 곡선|text 글|font 글꼴|bold 굵게|italic 기울임|align 맞춤|letter_spacing 글자 간격|line_spacing 줄 간격|curve 곡선|curve2 둘째 곡선|curves 곡선|line 선|lines 선|entities 객체|entity 객체|value 값|driven 잰 값만 보이기|equal 정사각형|infer 수평·수직 알아채기|rho 볼록한 정도|degree 차수|knots 매듭|weights 가중치|minor_radius 짧은 반지름|chain 이어진 것 모두|instances 겹 수|segments 조각 수|dimensions 치수도|angle_tolerance 각도 허용 오차|datum 기준점|value2 둘째 값|parent 윗 부품|grounded 고정하기|activate 이 부품에서 작업|occurrence 부품|occurrences 부품|components 부품|component 부품|joint 관절|joints 관절|limits 움직임 한계|values 값|offset_x 가로 띄우기|offset_y 세로 띄우기|expression 식|unit 단위|comment 설명|favorite 즐겨찾기|color 색|opacity 불투명도|appearance 겉모습|material 재질|margin 여유|reverse_normal 뒤집기|refs 기준|refs1 기준|of 대상|t 위치 (0–1)|other_side 반대쪽|centred 가운데로|profile 단면|rule 규칙|bend_radius 굽힘 반지름|gap 틈|gauge 판 두께|k_factor K 값|ribs 보강살 수|rib_length 보강살 길이|rib_thickness 보강살 두께|hole_diameter 구멍 지름|hole_depth 구멍 깊이|fillet 모깎기|chamfer 모따기|leg1 첫 다리|leg2 둘째 다리|supports 받치는 면|clip 귀 자르기|relief 홈|groups 묶음|members 부재|weld_type 용접 종류|style 모양|along 따라갈 방향|reference 기준|bore_diameter 구멍 지름|module 모듈|teeth 잇수|pressure_angle 압력각|helix_angle 나선각|face_width 이 너비|internal 안쪽 기어|family 종류|stripes 줄무늬 수|density 촘촘함|samples 표본 수|clear 지우기|add 더하기|bulge 부푼 정도|from 시작|center_faces 가운데 맞추기|levels 단계|format 형식|group_by 묶는 기준|mass 무게도|min 최소|max 최대|steps 단계 수|participants 영향 받는 바디|exact_regions 고른 칸만|touching 닿기만 한 조각|keep_removed 지워진 바디 남기기|all_bodies_touched 닿는 바디 모두|if_redundant 이미 정해졌을 때|connect 겹친 점 잇기|convention 거리 재는 법|extent 어디까지|tangent 이어진 면도|smooth 매끈하게|setbacks 모서리 물리기|overflow 넘칠 때|turn 꺾이는 곳|mid 중간 반지름|radii 반지름들|distance1 재는 법|alignment 정렬|alignment2 둘째 정렬|skip 뺄 자리|as 만드는 것|combine 원본과 합치기|follow 원본 따라가기|image 그림|resolution 해상도|locked 잠그기|visible 보이기|plane_faces 평면|curved_faces 곡면 정밀도|flat_faces 평면 정밀도|units 단위|layers 레이어|dpi 해상도|group 묶기|fixed 고정|simplify 점 줄이기|path_body 경로 바디|summary 요약만|reattach 다시 붙이기|quality 품질|from_face 옮길 면|to_face 맞출 면|from_plane 옮길 평면|to_plane 맞출 평면|coaxial 축 맞추기|match_axes 축 방향 맞추기|merge 합치기|stitch 꿰매기|keep 남길 쪽|with 자르는 것|spans 구간 수|projection 투영법|template 틀|standard_views 정면·평면·측면·입체 그리기|language 도면의 언어|title 제목|cells 칸|planes 평면|remove_tools 도구 지우기|crown 볼록함|u 가로 곡선|v 세로 곡선|max_thickness 가장 두꺼운 곳|min_thickness 가장 얇은 곳|spacing 간격|spacing_measured 재는 법|even_spacing 고르게 놓기|start_fraction 시작 자리 (0–1)|chord 시위 길이|knife_edge 뾰족한 끝|nominal_radius 기본 반지름|catch_depth 걸리는 깊이|catch_length 걸리는 길이|hook 걸리는 방향|base_height 밑 높이|shape 모양|solution 몇째 답|alternate 다른 답|near 가까운 점|preserve 남기기`.split('|').map((l) => { const i = l.indexOf(' '); return [l.slice(0, i), l.slice(i + 1)]; }));
const WORDS = Object.fromEntries('new 새로 만들기|new_body 새로 만들기|join 붙이기|cut 깎아 내기|intersect 겹친 곳만|positive 앞으로|negative 뒤로|symmetric 양쪽으로|inside 안쪽|outside 바깥쪽|both 양쪽|constant 일정하게|variable 변하게|chord 시위 너비로|full_round 완전히 둥글게|curvature 곡률까지|two_distance 두 거리|spline 스플라인|natural 자연스럽게|right 오른쪽|left 왼쪽|center 가운데|full 전체|length 길이만큼|up_to 여기까지|separate 따로|one_body 한 바디로|rigid 고정|revolute 돌기|slider 미끄러지기|cylindrical 돌며 미끄러지기|pin_slot 핀과 홈|planar 면 위에서|ball 구면|parallel 평행|perpendicular 직각|angle 각도|tangent 접함|position 자리만|round 둥글게|square 네모|triangle 세모|circle 원|circular 원|sharp 뾰족하게|mitre 연귀|rolling 굴린 공|exact 그대로|reduce 줄여서|taper 가늘게|keep_edges 모서리 지키기|roll_past 넘어가기|auto 자동|total_distance 전체 거리|legacy_per_side 한쪽 거리|simple 보통|counterbore 자리 파기|countersink 접시|part_number 부품 번호|definition 정의|top 맨 위만|flat 모두 펼쳐|all 모두|all_levels 모두|g0 만나기만|g1 접하게|g2 곡률까지|connected 만나기만|smooth 매끈하게|first 제1각법|third 제3각법|count_spacing 개수와 간격|count_extent 개수와 전체 길이|spacing_extent 간격과 전체 길이|features 피처|bodies 바디|ansi ANSI|iso ISO'.split('|').map((l) => { const i = l.indexOf(' '); return [l.slice(0, i), l.slice(i + 1)]; }));
const spell = (k) => { const w = k.replace(/_/g, ' ').replace(/(\d)$/, ' $1'); return w[0].toUpperCase() + w.slice(1); };
export const label = (k) => L(KO[k] ?? spell(k), spell(k));
export const choice = (v) => L(WORDS[v] ?? spell(String(v)), spell(String(v)));

/** The names of the shapes a field may have, and all its choices. */
function look(s, defs, deep = 0, out = { refs: [], types: new Set(), choices: null }) {
  if (!s || typeof s !== 'object' || deep > 4) return out;
  if (s.$ref) { const n = s.$ref.split('/').pop(); out.refs.push(n); return look(defs[n], defs, deep + 1, out); }
  for (const t of [].concat(s.type ?? [])) if (t !== 'null') out.types.add(deep ? t : `.${t}`).add(t);
  if (s.enum) out.choices ??= s.enum.filter((x) => x !== null);
  for (const k of ['anyOf', 'oneOf', 'allOf']) for (const x of s[k] ?? []) look(x, defs, deep + 1, out);
  if (s.items && typeof s.items === 'object') { out.list = true; const inner = look(s.items, defs, deep + 1, { refs: [], types: new Set(), choices: null }); out.refs.push(...inner.refs.map((r) => `${r}[]`)); out.of = inner.types; out.each = inner.choices; }
  return out;
}
const EDGE = /^(edges?|path_edges)$/;
const FACE = /^(faces?|.*_faces?|neutral_face|.*face\d?)$/;
const BODY = /^(body|bodies|targets?|tools?|tool_bodies|participants|path_body|face_body)$/;
const CURVE = /^(curves?|curve2|lines?|path|entities|entity|rails?|wires)$/;
const STEEL = ['tube 20x20x2', 'tube 30x30x2', 'tube 40x40x3', 'tube 50x50x3', 'tube 60x40x3', 'tube 80x80x4', 'tube 100x100x5', 'pipe 21.3x2.6', 'pipe 33.7x3.2', 'pipe 42.4x3.2', 'pipe 48.3x3.2', 'pipe 60.3x3.6', 'bar 40x10', 'bar 50x6', 'rod 12', 'rod 20', 'angle 30x30x3', 'angle 50x50x5', 'angle 75x75x6', 'channel 100x50x6x8', 'beam 100x50x4.5x7', 'PFC 100x50x10', 'PFC 150x75x18', 'PFC 200x75x23', 'RSA 50x50x5', 'RSA 80x80x8', 'RSA 100x100x10'];
const POINT = /^(position|at|point|center|corner|base|origin|anchor|start|end|through|to|from|p\d|major|near|mid|apex|side|start_point|keep|text_at)$/;
const GONE = new Set(['InsidePlane']);

/** { k, kind, many, unit, choices, need, help } of every field. Kinds: length, angle, number, whole,
 *  check, choice, text, sketch, component, and what is picked: edge, face, body, plane, axis, way,
 *  thing, curve, profile, spot, uv, feature, section; `code` is what has no field of its own. */
const dot = (i) => i.point.map((n) => (Math.abs(n) < 1e-9 ? 0 : +n.toFixed(9)));
const chain = (l) => ({ body: l[0].body, edges: l.map(dot) });
const spotOn = ([i]) => ({ body: i.body, point: dot(i) });
const seams = (l) => ({ line: l.map((i) => ({ [i.type]: dot(i), body: i.body, index: i.index })) });
/** Every curve is a way of its own. */
const lone = (l) => l.map((i) => ({ sketch: i.sketch, curves: [i.id] }));
/** What the engine calls the edges, for the few commands that want their names: "body|index" → name. */
export const EDGES = new Map();
const rim = ([i]) => EDGES.get(`${i.body}|${i.index}`) ?? '';
/** Fields whose value is put together from several picks (make) or from words (wrap). */
const SHAPES = {
  'surface.trim.with': { kind: 'body', many: true }, 'surface.trim.keep': { kind: 'spot', need: true },
  'surface.trim.tool': { kind: 'body', many: false, make: ([i]) => ({ body: i.body }) }, 'surface.trim.curves': { kind: 'curve', many: true, make: (l) => ({ sketch: l[0].sketch, curves: l.map((i) => i.id) }) },
  'surface.untrim.face': { kind: 'face', many: false, make: spotOn }, 'surface.match.order': { kind: 'choice', choices: ['g1', 'g2', 'g3'] },
  'surface.boundary.u': { kind: 'curve', many: true, make: lone }, 'surface.boundary.v': { kind: 'curve', many: true, make: lone },
  'surface.morph.base': { kind: 'body', many: false }, 'surface.morph.control': { kind: 'body', many: false },
  'sheet.corner_join.covering': { kind: 'edge', many: false, make: rim }, 'sheet.corner_join.covered': { kind: 'edge', many: false, make: rim },
  'sheet.fold.curve': { kind: 'curve', many: false }, 'sheet.fold.fixed': { kind: 'spot', many: false }, 'sheet.unfold.fixed': { kind: 'spot', many: false }, 'sheet.refold.fixed': { kind: 'spot', many: false },
  'surface.blend.from': { kind: 'edge', many: true, make: chain }, 'surface.blend.to': { kind: 'edge', many: true, make: chain },
  'surface.offset_curve.from': { kind: 'edge', many: false, make: ([i]) => ({ body: i.body, edge: dot(i) }) },
  'surface.fillet.a': { kind: 'face', many: false, make: spotOn }, 'surface.fillet.b': { kind: 'face', many: false, make: spotOn }, 'surface.chamfer.a': { kind: 'face', many: false, make: spotOn }, 'surface.chamfer.b': { kind: 'face', many: false, make: spotOn },
  'surface.patch.continuity': { kind: 'choice', choices: ['g0', 'g1', 'g2'] },
  'solid.loft.rails': { kind: 'curve', many: true, make: bySketch }, 'surface.loft.rails': { kind: 'curve', many: true, make: bySketch },
  'joint.cam.profile': { kind: 'edge', many: true, make: (l) => ({ edges: l.map(dot) }) },
  'frame.trim.members': { kind: 'body', many: true }, 'frame.trim.to': { kind: 'body', many: true },
  'frame.member.profile': { kind: 'text', need: true, wrap: steel, list: STEEL },
  'weld.create.picks': { kind: 'thing', many: true, need: true, only: ['face', 'edge'], make: (l, v) => (/spot|plug|stud/.test(v.weld_type) ? { point: seams(l).line } : seams(l)) },
  'weld.create.size': { kind: 'length', unit: 'mm', wrap: (v, all) => ({ [{ spot: 'd', plug: 'd', stud: 'd', butt: 's', seam: 'w' }[all.weld_type] ?? 'a']: v }) },
  'weld.create.path': { kind: 'curve', many: true, make: (l) => ({ sketch: l[0].sketch, curves: l.map((i) => i.id) }) },
  'motion.study.keys': { kind: 'text', wrap: keysOf, hint: 'Revolute1: 0 0, 100 360' },
  'scan.align.path': { kind: 'file' },
};
function bySketch(l) { const out = []; for (const i of l) { const o = out.find((x) => x.sketch === i.sketch); if (o) o.curves.push(i.id); else out.push({ sketch: i.sketch, curves: [i.id] }); } return out; }
/** "Name: step value, step value; Name: …" */
function keysOf(v) { return String(v).split(';').map((p) => { const [joint, l] = p.split(':'); return { joint: joint.trim(), points: (l ?? '').split(',').map((q) => q.trim().split(/\s+/).map(Number)) }; }); }
const BARS = { tube: ['rect_tube', 'width', 'height', 'wall'], pipe: ['round_tube', 'diameter', 'wall'], bar: ['bar', 'width', 'height'], rod: ['round_bar', 'diameter'], angle: ['angle', 'width', 'height', 'thickness'], channel: ['channel', 'height', 'width', 'web', 'flange'], beam: ['i_beam', 'height', 'width', 'web', 'flange'] };
/** tube 40x40x3 → the shape and its sizes; anything else is the name of a standard size. */
function steel(v) { const [word, sizes] = String(v).trim().split(/\s+/); const b = BARS[word.toLowerCase()]; if (!b) return { size: String(v).trim() }; return Object.fromEntries([['kind', b[0]], ...b.slice(1).map((k, i) => [k, Number(sizes?.split(/[x×]/i)[i])])]); }
export function fieldsOf(command) {
  const s = command.schema;
  if (!s) return [];
  const need = new Set(s.required ?? []);
  const inside = command.id.startsWith('sketch.') && !['sketch.create'].includes(command.id);
  return Object.entries(s.properties ?? {}).map(([k, v]) => {
    const l = look(v, s.$defs ?? {});
    const has = (re) => l.refs.some((r) => re.test(r));
    const f = { k, need: need.has(k), numbered: has(/^FacePick(\[\])?$/) && Boolean(s.$defs?.FacePick?.properties?.index), help: (v.description ?? '').split(/(?<=\.)\s/)[0], refs: l.refs, many: Boolean(l.list) };
    if (has(/^InsidePlane$/) || [...GONE].some((g) => l.refs[0] === g)) return null;
    // One place is a list of three numbers, but still one place.
    const single = l.of?.has('number') && !l.refs.some((r) => r.endsWith('[]'));
    const as = (kind, more) => ({ ...f, kind, ...more });
    if (k === 'sketch' || k === 'path_sketch' || k === 'profile_sketch') return as('sketch');
    if (has(/Operation/) || l.choices && !l.types.has('object') && !l.types.has('number')) return as('choice', { choices: [...new Set(l.choices ?? [])].filter((x) => !/^(newbody|new_component|newcomponent|union|add|subtract|difference|intersection|new_body)$/.test(x) || !(l.choices ?? []).includes('new')) });
    if (l.types.has('.boolean') && l.types.size <= 2) return as('check');
    if (l.refs[0] === 'LengthExpr' && !l.list) return as('length', { unit: 'mm' });
    if (l.refs[0] === 'AngleExpr' && !l.list) return as('angle', { unit: '°' });
    if (l.refs[0] === 'NumberExpr') return as('number');
    if (/Profiles/.test(l.refs[0] ?? '') || k === 'profiles') return as('profile', { many: true });
    if (k === 'sections') return as('section', { many: true });
    if (EDGE.test(k)) return as('edge', { many: f.many && !single });
    if (has(/GeoRef|JointOriginArg|PlaneAxis$/) && !(has(/PlaneAxis/))) return as('thing');
    if (has(/Plane(OrFace)?$|OffsetBase|PlaneTarget/) || k === 'plane') return as('plane');
    if (has(/Axis/) && !has(/AxisDir/) || k === 'axis') return as('axis');
    if (has(/Direction[23]?$|PatternDir|AxisDir|HoleDirection|RibDirection/) && !l.choices || k === 'pull') return as('way');
    if (FACE.test(k) || has(/^Face(Ref|Pick|Spot)s?(\[\])?$/)) return as('face', { many: f.many && !single });
    if (k === 'features' || k === 'feature') return as('feature', { many: k === 'features' });
    if (k === 'study') return as('study');
    if (k === 'component' || k === 'parent' || k === 'occurrence' || k === 'components' || k === 'occurrences') return as('component', { many: f.many || /s$/.test(k) });
    if (BODY.test(k) && (l.types.has('string') || l.of?.has('string'))) return as('body', { many: f.many });
    if (inside && (CURVE.test(k) || /^(a|b)$/.test(k) && !has(/^SketchPoint$/) || has(/CurveId|SketchOperand|LineIds/))) return as('curve', { many: f.many });
    if (CURVE.test(k) && (l.types.has('string') || l.of?.has('string'))) return as('curve', { many: true });
    if (inside && (POINT.test(k) || k === 'points' || has(/Point2|SnapPoint|CornerPoint|SketchPoint/)) && k !== 'side') return as('uv', { many: k === 'points' || f.many && !has(/Point2/) && !POINT.test(k) });
    if (has(/Point(Expr)?3|WorldPoint/) || POINT.test(k) && l.types.has('array')) return as('spot', { many: has(/Point3\[\]/) });
    if (has(/Color/) || k === 'color') return as('colour');
    if (l.types.has('string') && (l.types.has('number') || l.types.has('integer'))) return as('number', { words: true });
    if (l.types.has('number') || l.types.has('integer')) if (!l.list && !l.types.has('object')) return as(l.types.has('integer') && !l.types.has('number') ? 'whole' : 'number', { unit: /angle/.test(k) ? '°' : undefined });
    if (l.types.has('string') && !l.list && !l.types.has('object')) return as('text');
    return as('code');
  }).filter(Boolean).map((f) => Object.assign(f, SHAPES[`${command.id}.${f.k}`]));
}

/** The fields that come first, in order; the rest are under "More". Without a line here the needed
 *  ones and the common ones come first. */
const FIRST = {
  'sketch.create': 'plane offset name', 'solid.extrude': 'profiles face distance direction operation taper through_all to distance2 start_offset', 'solid.revolve': 'profiles axis angle operation symmetric angle2', 'solid.sweep': 'profiles path path_edges operation orientation twist', 'solid.loft': 'sections operation rails', 'solid.rib': 'curves thickness depth symmetric flip operation', 'solid.web': 'curves thickness depth symmetric flip operation',
  'solid.box': 'length width height center operation', 'solid.cylinder': 'diameter height base axis operation', 'solid.cone': 'diameter top_diameter height base axis operation', 'solid.sphere': 'diameter center operation', 'solid.torus': 'major minor center operation', 'solid.coil': 'diameter height revolutions section section_size base operation', 'solid.pipe': 'path path_edges diameter wall operation',
  'solid.hole': 'position diameter depth to type cb_diameter cb_depth cs_diameter cs_angle tip_angle direction', 'solid.thread': 'faces designation length extent hand modeled', 'solid.fillet': 'edges radius tangent_chain type radius2', 'solid.chamfer': 'edges distance distance2 angle flip tangent_chain', 'solid.shell': 'faces thickness direction', 'solid.draft': 'faces neutral angle', 'solid.press_pull': 'face edges distance',
  'solid.combine': 'target tools operation keep_tools', 'solid.split_body': 'body plane tool_bodies extend', 'solid.split_face': 'faces plane direction', 'solid.move': 'bodies translate axis angle origin copy', 'solid.align': 'from_face to_face flip angle offset', 'solid.scale': 'bodies factor origin', 'solid.mirror': 'bodies features plane combine', 'solid.pattern.rectangular': 'bodies features dir1 count1 spacing1 dir2 count2 spacing2', 'solid.pattern.circular': 'bodies features axis count angle', 'solid.pattern.path': 'bodies features path path_edges count distance orientation',
  'solid.emboss': 'profiles face depth mode', 'solid.offset_face': 'faces distance', 'solid.transform_face': 'face translate angle axis', 'solid.replace_face': 'faces target target_face', 'solid.dome': 'face height shape reverse', 'solid.dogbone': 'edges diameter side style', 'solid.finger_joint': 'bodies count clearance', 'solid.bounding_solid': 'bodies shape margin', 'solid.boundary_fill': 'tools planes cells operation', 'face.delete': 'faces',
  'surface.extrude': 'curves profiles distance direction taper', 'surface.revolve': 'curves profiles axis angle', 'surface.loft': 'sections rails', 'surface.sweep': 'curves path path_edges twist', 'surface.patch': 'profiles edges continuity', 'surface.trim': 'body plane tool curves keep with keep_with', 'surface.untrim': 'face outer', 'surface.boundary': 'curves u v crown', 'surface.match': 'body target edges order', 'surface.morph': 'body base control scale keep_original', 'sheet.corner_join': 'covering covered kind gap', 'sheet.unfold': 'body fixed', 'sheet.refold': 'body fixed', 'frame.rotate_member': 'face angle', 'surface.thicken': 'bodies thickness symmetric operation',
  'motion.trace': 'point occurrence study',
  'frame.member': 'profile lines angle corner gap flip', 'frame.trim': 'members to gap', 'frame.end_cap': 'faces thickness offset', 'frame.gusset': 'supports leg1 leg2 thickness placement', 'weld.create': 'weld_type picks size side both_sides process', 'joint.cam': 'a b profile follower radius flip', 'surface.blend': 'from to continuity stitch', 'surface.offset_curve': 'from distance', 'motion.study': 'name steps keys', 'joint.create': 'type a b flip offset angle', 'joint.origin': 'face circle edge point name', 'component.create': 'name grounded activate', 'assembly.constraint.create': 'type a b offset angle flip', 'joint.drive': 'joint value', 'sketch.text': 'text at height font angle bold italic', 'sketch.dimension': 'entities value driven', 'sketch.offset': 'curves distance side flip symmetric chain', 'sketch.fillet': 'point radius', 'sketch.chamfer.equal_distance': 'point distance', 'sketch.chamfer.two_distance': 'point distance distance2', 'sketch.chamfer.distance_angle': 'point distance angle',
  'sketch.pattern.rectangular': 'entities count spacing count2 spacing2', 'sketch.pattern.circular': 'entities center count angle', 'sketch.move': 'entities translate angle center copy', 'sketch.transform': 'entities translate angle factor center', 'sketch.scale': 'entities factor base', 'sketch.mirror': 'entities line', 'sketch.equation_curve': 'x y start end', 'appearance.assign': 'bodies faces color opacity', 'material.assign': 'bodies material', 'parameters.change': 'name expression comment', 'drawing.create': 'name projection standard_views', 'construct.plane.offset': 'base offset reverse',
};
const COMMON = new Set('sketch profiles faces edges face body bodies distance radius diameter thickness height width length depth angle axis plane base count direction operation target tools position point a b c path type'.split(' '));
const LATE = new Set('sketch body_name body_names participants keep_removed touching all_bodies_touched exact_regions component_name new_component'.split(' '));
export function order(command, fields) {
  const want = FIRST[command.id]?.split(' ');
  const first = want ? want.map((k) => fields.find((f) => f.k === k)).filter(Boolean) : fields.filter((f) => f.need || COMMON.has(f.k) && !LATE.has(f.k)).slice(0, 8);
  if (want) for (const f of fields) if (f.need && !first.includes(f)) first.push(f);
  return [first, fields.filter((f) => !first.includes(f))];
}
/** What a field starts with, so that there is something to see at once. */
const START = { distance: '10', radius: '2', thickness: '2', height: '10', diameter: '10', length: '20', width: '20', depth: '5', count: '3', count1: '3', spacing1: '20', count2: '1', spacing2: '20', major: '15', minor: '4', factor: '2', margin: '0', revolutions: '3', section_size: '2', sides: '6', major_radius: '15', operation: 'new', standard_views: true, projection: 'third', type: undefined };
const OWN = {
  'frame.member': { profile: 'tube 40x40x3' }, 'weld.create': { weld_type: 'fillet', size: '4' }, 'frame.gusset': { leg1: '40', leg2: '40', thickness: '5' }, 'frame.end_cap': { thickness: '3' }, 'motion.study': { steps: '100' }, 'surface.offset_curve': { distance: '5' }, 'surface.match': { order: 'g2' }, 'frame.rotate_member': { angle: '90' }, 'frame.plate': { diameter: undefined, width: '60', height: '40', thickness: '5' }, 'plastic.snap_fit': { length: '12', width: '6', thickness: '2', catch_depth: '1.5', catch_length: '3', hook: '1, 0, 0' },
  'solid.box': { length: '30', width: '20', height: '10' }, 'solid.fillet': { type: undefined }, 'solid.combine': { operation: 'join' }, 'solid.draft': { angle: '3' }, 'solid.revolve': { angle: '360' }, 'solid.pattern.circular': { count: '6', angle: '360' }, 'solid.rib': { operation: undefined, depth: undefined }, 'solid.web': { operation: undefined, depth: undefined }, 'solid.hole': { diameter: '6', depth: '10' }, 'joint.create': { type: 'revolute' }, 'assembly.constraint.create': { type: 'mate' }, 'solid.cone': { top_diameter: '0' }, 'solid.emboss': { depth: '1' }, 'solid.pipe': { diameter: '4' }, 'solid.dome': { height: '3' },
  'solid.pattern.path': { distance: undefined }, 'solid.thread': { length: undefined }, 'solid.chamfer': { distance: '2', angle: undefined }, 'solid.press_pull': { distance: '5' }, 'construct.plane.offset': { offset: '10' }, 'construct.plane.at_angle': { angle: '45' }, 'solid.offset_face': { distance: '2' }, 'solid.move': { translate: '0, 0, 10', angle: undefined }, 'solid.sweep': { path: undefined }, 'sketch.text': { text: 'ABC', height: '5', at: '0, 0', angle: undefined }, 'sketch.offset': { distance: '3' }, 'sketch.pattern.rectangular': { count: '3', spacing: '10' }, 'sketch.pattern.circular': { count: '6', center: '0, 0' }, 'sketch.create': { plane: undefined }, 'sketch.fillet': { radius: '3' }, 'component.create': { grounded: false },
  'sketch.equation_curve': { x: '10 * t', y: '10 * sin(t * 360 deg)', start: '0', end: '1' }, 'inspect.section': { plane: undefined }, 'surface.thicken': { operation: 'new' }, 'solid.coil': { pitch: undefined, height: '20', diameter: '20' }, 'solid.align': { angle: undefined }, 'solid.bounding_solid': { margin: '0' }, 'solid.transform_face': { translate: '0, 0, 2' }, 'sketch.dimension': { value: '' }, 'sketch.scale': { factor: 2 },
};
export function starts(command, fields, first) {
  const out = {};
  const own = OWN[command.id] ?? {};
  for (const f of fields) {
    const v = f.k in own ? own[f.k] : first.includes(f) && !['edge', 'face', 'body', 'plane', 'axis', 'way', 'thing', 'curve', 'profile', 'section', 'feature', 'component', 'sketch'].includes(f.kind) ? START[f.k] : undefined;
    if (v === undefined || f.kind === 'choice' && !f.choices.includes(v)) { if (f.kind === 'choice' && f.need) out[f.k] = f.choices[0]; continue; }
    out[f.k] = v;
  }
  return out;
}

// ───────────── what was picked, for the engine

const PICKED = { edge: ['edge'], face: ['face'], body: ['face', 'edge', 'body'], plane: ['plane', 'face'], axis: ['axis', 'edge', 'face', 'curve'], way: ['axis', 'edge', 'face', 'plane'], thing: ['point', 'construction_point', 'vertex', 'axis', 'edge', 'curve', 'face', 'plane'], curve: ['curve', 'point'], profile: ['profile'], section: ['profile', 'face'], spot: ['face', 'vertex', 'edge', 'point', 'construction_point'], uv: ['point', 'curve'] };
export const takes = (f) => f.only ?? PICKED[f.kind] ?? [];
const plain = (n) => (Math.abs(n) < 1e-9 ? 0 : +n.toFixed(9));
const at = (p) => p.map(plain);
/** One picked item as the field wants it. */
export function told(f, i) {
  const name = i.name ?? '';
  const ref = f.refs.join(' ');
  switch (f.kind) {
    case 'edge': return /EdgeRef/.test(ref) ? { body: i.body, index: i.index } : at(i.point);
    case 'face': return f.numbered ? { face: at(i.point), body: i.body, index: i.index } : /FacePick|EndPick/.test(ref) ? { body: i.body, point: at(i.point) } : /FilletFace|ToolFace/.test(ref) ? { body: i.body, point: at(i.point) } : at(i.point);
    case 'body': return i.body ?? name;
    case 'plane': return i.type === 'plane' ? name : { face: at(i.point), body: i.body, ...(/^(Sketch|Canvas)?Plane|PlaneOrFace/.test(ref) ? { index: i.index } : {}) };
    case 'axis': return i.type === 'axis' ? name : i.type === 'curve' ? { sketch: i.sketch, curve: i.id } : /AxisDir/.test(ref) ? i.dir ?? i.normal : { [i.type]: at(i.point) };
    case 'way': return i.type === 'axis' ? { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] }[name] ?? i.dir : i.dir ?? i.normal;
    case 'thing': return { edge: { edge: at(i.point ?? [0, 0, 0]) }, face: { face: at(i.point ?? [0, 0, 0]) }, vertex: { vertex: at(i.point ?? [0, 0, 0]) }, curve: { sketch: i.sketch, curve: i.id }, point: { sketch: i.sketch, point: i.id }, plane: { plane: name }, axis: { axis: name }, construction_point: { point: name } }[i.type];
    case 'curve': return i.id;
    case 'profile': return i.index;
    case 'section': return i.type === 'profile' ? { sketch: i.sketch, profiles: i.index } : { face: at(i.point), body: i.body };
    case 'spot': return at(i.point);
    case 'uv': return i.type === 'point' ? i.id : at(i.uv ?? [0, 0]);
    default: return name;
  }
}
/** Typed words as the field wants them; undefined leaves the field out. */
export function typed(f, v) {
  if (v === undefined || v === null || v === '') return undefined;
  if (f.kind === 'check') return Boolean(v);
  if (f.kind === 'whole') return Math.round(Number(v));
  if (f.kind === 'number') return f.words || f.refs.length ? (Number.isFinite(Number(v)) ? Number(v) : String(v)) : Number(v);
  if (f.kind === 'length' || f.kind === 'angle') return Number.isFinite(Number(v)) ? Number(v) : String(v);
  if (['spot', 'uv', 'way'].includes(f.kind) && typeof v === 'string') { if (/^[a-z]+\d+(\.\w+)?$/i.test(v.trim())) return v.trim(); return v.split(',').map((x) => (Number.isFinite(Number(x)) ? Number(x) : x.trim())); }
  // Chosen from a list: ids are numbers.
  if (['sketch', 'feature', 'component', 'study'].includes(f.kind)) return /^\d+$/.test(v) ? Number(v) : v;
  if (f.kind === 'colour') return v;
  if (f.kind === 'code') { try { return JSON.parse(v); } catch { const l = String(v).split(',').map((x) => x.trim()).filter(Boolean); return l.length < 2 ? String(v) : l.every((x) => Number.isFinite(Number(x))) ? l.map(Number) : l; } }
  return v;
}
/** An item in a few words. */
const KIND = { edge: ['모서리', 'Edge'], face: ['면', 'Face'], body: ['바디', 'Body'], curve: ['곡선', 'Curve'], point: ['점', 'Point'], profile: ['윤곽', 'Profile'], plane: ['평면', 'Plane'], axis: ['축', 'Axis'], vertex: ['꼭짓점', 'Vertex'], construction_point: ['기준점', 'Datum point'], weld: ['용접', 'Weld'] };
export const kindOf = (t) => L(...(KIND[t] ?? [t, t]));
export function sayItem(i, called = (x) => x) {
  if (!i) return '';
  const where = i.body ? `${called(i.body)} · ` : '';
  const which = i.type === 'plane' || i.type === 'axis' || i.type === 'body' || i.type === 'construction_point' ? i.name ?? i.body : i.id ?? (i.index === undefined ? '' : i.index + 1);
  return i.type === 'body' ? called(i.name ?? i.body) : `${where}${kindOf(i.type)} ${which}`;
}
/** Names of the materials the engine knows. */
const STUFF = { Default: '기본', Steel: '강철', 'Stainless Steel': '스테인리스강', Aluminum: '알루미늄', Brass: '황동', Copper: '구리', Titanium: '티타늄', 'Cast Iron': '주철', 'ABS Plastic': 'ABS 수지', PLA: 'PLA', Nylon: '나일론', Polycarbonate: '폴리카보네이트', Oak: '참나무', Glass: '유리' };
export const stuff = (name) => L(STUFF[name] ?? name, name);
export { lang };
