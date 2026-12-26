//! Every drawing tool: its names, what it asks for, and its settings. The page builds its buttons
//! and its option row from this table, the command line its words.
use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Want {
    Point,
    /// Any entity.
    Any,
    /// Anything made of curves.
    Curve,
    Line,
    Round,
    Text,
    Poly,
    Dim,
    Insert,
    Hatch,
}
#[derive(Clone, Copy, Debug, Serialize)]
pub struct Step(pub Want, pub &'static str, pub &'static str);

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(tag = "type", content = "with", rename_all = "lowercase")]
pub enum Kind {
    /// The usual value.
    Length(f64),
    /// Degrees.
    Angle(f64),
    Factor(f64),
    Count(f64),
    Check(bool),
    Choice(&'static [(&'static str, &'static str, &'static str)]),
    Words(&'static str),
    /// A block of the drawing, a pattern: the page offers what there is.
    Block,
    Pattern,
}
#[derive(Clone, Copy, Debug, Serialize)]
pub struct Opt {
    pub k: &'static str,
    pub ko: &'static str,
    pub en: &'static str,
    pub kind: Kind,
}
#[derive(Clone, Copy, Debug, Serialize)]
pub struct Tool {
    pub id: &'static str,
    pub group: &'static str,
    pub ko: &'static str,
    pub en: &'static str,
    /// Words of the command line.
    pub keys: &'static [&'static str],
    /// Works on what is selected, and asks for it first.
    pub sel: bool,
    pub steps: &'static [Step],
    /// The last step repeats until Enter; this many of it are needed.
    pub many: Option<usize>,
    pub opts: &'static [Opt],
}

const fn o(k: &'static str, ko: &'static str, en: &'static str, kind: Kind) -> Opt {
    Opt { k, ko, en, kind }
}
const fn t(group: &'static str, id: &'static str, ko: &'static str, en: &'static str, keys: &'static [&'static str], steps: &'static [Step], opts: &'static [Opt]) -> Tool {
    Tool { id, group, ko, en, keys, sel: false, steps, many: None, opts }
}
const fn s(group: &'static str, id: &'static str, ko: &'static str, en: &'static str, keys: &'static [&'static str], steps: &'static [Step], opts: &'static [Opt]) -> Tool {
    Tool { id, group, ko, en, keys, sel: true, steps, many: None, opts }
}
const fn m(least: usize, group: &'static str, id: &'static str, ko: &'static str, en: &'static str, keys: &'static [&'static str], steps: &'static [Step], opts: &'static [Opt]) -> Tool {
    Tool { id, group, ko, en, keys, sel: false, steps, many: Some(least), opts }
}
use Kind::*;
use Want::{Any, Hatch, Insert, Line, Point, Poly, Round, Text};
const fn p(ko: &'static str, en: &'static str) -> Step {
    Step(Point, ko, en)
}
const FIRST: Step = p("첫 점", "First point");
const SECOND: Step = p("둘째 점", "Second point");
const THIRD: Step = p("셋째 점", "Third point");
const NEXT: Step = p("다음 점", "Next point");
const CENTRE: Step = p("중심", "Centre");
const PLACE: Step = p("놓을 곳", "Where to put it");
const BASE: Step = p("기준점", "Reference point");
const TARGET: Step = p("옮길 곳", "Target point");
const ONLINE: Step = Step(Line, "직선 고르기", "Pick a line");
const CURVE: Step = Step(Want::Curve, "선 고르기", "Pick a line or curve");
const CIRCLE: Step = Step(Round, "원이나 호 고르기", "Pick a circle or an arc");
const TOUCH: Step = Step(Want::Curve, "닿을 선이나 원 고르기", "Pick a line or circle to touch");
const LENGTH: Opt = o("length", "길이", "Length", Length(50.0));
const RADIUS: Opt = o("radius", "반지름", "Radius", Length(10.0));
const ANGLE: Opt = o("angle", "각도", "Angle", Angle(45.0));
const TURN: Opt = o("angle", "회전", "Rotation", Angle(0.0));
const COUNT: Opt = o("count", "개수", "Number", Count(1.0));
const SIDES: Opt = o("sides", "변의 수", "Sides", Count(6.0));
const DISTANCE: Opt = o("distance", "거리", "Distance", Length(10.0));
const SNAP: Opt = o("from", "기준", "Placed by", Choice(&[("start", "시작점", "Start"), ("middle", "가운데", "Middle"), ("end", "끝점", "End")]));
const CLOSED: Opt = o("closed", "닫기", "Closed", Check(false));
const CLOCK: Opt = o("reverse", "시계 방향", "Clockwise", Check(false));
const KEEP: Opt = o("keep", "원본 남기기", "Keep the original", Check(false));
const COPIES: Opt = o("copies", "복사 개수", "Copies", Count(1.0));
const PEN: Opt = o("pen", "현재 속성으로", "Use the current pen", Check(false));
const TO_LAYER: Opt = o("layer", "현재 레이어로", "To the current layer", Check(false));
const CUT: Opt = o("cut", "모서리 다듬기", "Trim the corner", Check(true));
const LABEL: Opt = o("label", "글 (<> = 잰 값)", "Text (<> = measured)", Words(""));

pub const TOOLS: &[Tool] = &[
    // ───────────── lines
    m(2, "line", "line", "선", "Line", &["l", "li", "line"], &[NEXT], &[CLOSED]),
    t("line", "line_angle", "각도로 긋는 선", "Line at an angle", &["la", "lineangle"], &[PLACE], &[ANGLE, LENGTH, SNAP]),
    t("line", "line_h", "수평선", "Horizontal line", &["hor", "horizontal"], &[PLACE], &[LENGTH, SNAP]),
    t("line", "line_v", "수직선", "Vertical line", &["ver", "vertical"], &[PLACE], &[LENGTH, SNAP]),
    t("line", "rect", "사각형", "Rectangle", &["rec", "rect", "rectangle"], &[p("한 모서리", "First corner"), p("맞은편 모서리", "Opposite corner")], &[TURN, o("corner", "모서리", "Corners", Choice(&[("sharp", "그대로", "Sharp"), ("round", "둥글게", "Rounded"), ("cut", "비스듬히", "Cut")])), o("size", "모서리 크기", "Corner size", Length(5.0))]),
    t("line", "rect_size", "크기로 사각형", "Rectangle by size", &["rectsize"], &[PLACE], &[o("width", "너비", "Width", Length(100.0)), o("height", "높이", "Height", Length(50.0)), TURN, o("middle", "가운데에 놓기", "Placed by its middle", Check(false))]),
    t("line", "parallel_point", "점을 지나는 평행선", "Parallel through a point", &["pp", "ptp"], &[CURVE, p("지날 점", "Point to pass")], &[COUNT]),
    t("line", "parallel", "평행선", "Parallel", &["o", "pa", "offset", "parallel"], &[Step(Want::Curve, "선 고르기 (누른 쪽에 놓임)", "Pick a line, on the side where it goes")], &[DISTANCE, COUNT]),
    t("line", "bisector", "각의 이등분선", "Bisector", &["bi", "bisect"], &[ONLINE, Step(Line, "둘째 직선 고르기", "Pick the second line")], &[LENGTH, COUNT]),
    t("line", "tangent_pc", "점에서 원에 접선", "Tangent from a point", &["tanpc", "tangentpc"], &[FIRST, Step(Want::Curve, "닿을 원 고르기", "Pick the circle to touch")], &[]),
    t("line", "tangent_cc", "두 원의 접선", "Tangent of two circles", &["tancc", "tangentcc"], &[Step(Want::Curve, "첫 원 고르기", "Pick the first circle"), Step(Want::Curve, "둘째 원 고르기", "Pick the second circle")], &[]),
    t("line", "tangent_orth", "직선에 수직인 접선", "Tangent at a right angle", &["tanortho"], &[ONLINE, Step(Round, "닿을 원 고르기", "Pick the circle to touch")], &[LENGTH]),
    t("line", "perpendicular", "수직선 내리기", "Perpendicular", &["ortho", "perp"], &[CURVE, PLACE], &[LENGTH]),
    t("line", "drop", "점에서 수선", "Perpendicular from a point", &["drop"], &[FIRST, CURVE], &[]),
    t("line", "relative_angle", "선에 대한 각도", "Line at a relative angle", &["relangle"], &[CURVE, PLACE], &[ANGLE, LENGTH]),
    t("line", "polygon", "정다각형 (중심·꼭짓점)", "Polygon (centre, corner)", &["poly", "polygon"], &[CENTRE, p("꼭짓점", "Corner")], &[SIDES]),
    t("line", "polygon_side", "정다각형 (중심·변)", "Polygon (centre, side)", &["polyct", "polygonct"], &[CENTRE, p("변의 가운데", "Middle of a side")], &[SIDES]),
    t("line", "polygon_two", "정다각형 (두 꼭짓점)", "Polygon (two corners)", &["poly2", "polygon2v"], &[FIRST, SECOND], &[SIDES]),
    t("line", "star", "별", "Star", &["star"], &[CENTRE, p("바깥 꼭짓점", "Outer corner")], &[o("sides", "꼭짓점 수", "Points", Count(5.0)), o("ratio", "안쪽 비율", "Inner ratio", Factor(0.4))]),
    m(2, "line", "freehand", "자유선", "Freehand line", &["fhl", "free"], &[NEXT], &[]),
    t("line", "cross_line", "중심 표시선", "Centre mark", &["cl", "cross"], &[CIRCLE], &[o("over", "밖으로", "Overhang", Length(3.0))]),
    // ───────────── circles
    t("circle", "circle", "원 (중심·점)", "Circle (centre, point)", &["ci", "circle"], &[CENTRE, p("둘레의 점", "Point on the circle")], &[]),
    t("circle", "circle_r", "원 (중심·반지름)", "Circle (centre, radius)", &["cc", "circlecr"], &[CENTRE], &[RADIUS]),
    t("circle", "circle_2p", "원 (두 점)", "Circle (2 points)", &["c2", "circle2"], &[FIRST, SECOND], &[]),
    t("circle", "circle_2pr", "원 (두 점·반지름)", "Circle (2 points, radius)", &["c2pr"], &[FIRST, SECOND, p("중심이 있는 쪽", "Side of the centre")], &[RADIUS]),
    t("circle", "circle_3p", "원 (세 점)", "Circle (3 points)", &["c3", "circle3"], &[FIRST, SECOND, THIRD], &[]),
    t("circle", "circle_same", "동심원", "Concentric circle", &["cco"], &[CIRCLE, p("지날 점", "Point to pass")], &[]),
    t("circle", "circle_t1", "접하는 원 (하나·두 점)", "Touching one, through 2 points", &["ct2p"], &[TOUCH, FIRST, SECOND], &[]),
    t("circle", "circle_t2", "접하는 원 (둘·점)", "Touching two, through a point", &["ct2", "tan2"], &[TOUCH, TOUCH, p("지날 점", "Point to pass")], &[]),
    t("circle", "circle_ttr", "접하는 원 (둘·반지름)", "Touching two, with a radius", &["ctr", "ttr"], &[TOUCH, TOUCH], &[RADIUS]),
    t("circle", "circle_t3", "접하는 원 (셋)", "Touching three", &["ct3", "tan3"], &[TOUCH, TOUCH, TOUCH], &[]),
    t("circle", "circle_in", "다각형에 내접하는 원", "Circle inside a polygon", &["ic"], &[Step(Poly, "다각형 고르기", "Pick a polygon")], &[]),
    // ───────────── arcs and curves
    t("curve", "arc", "호 (중심·점·각)", "Arc (centre, point, angles)", &["arcc"], &[CENTRE, p("시작점", "Start"), p("끝나는 방향", "Direction of the end")], &[CLOCK]),
    t("curve", "arc_3p", "호 (세 점)", "Arc (3 points)", &["a", "ar", "arc"], &[FIRST, SECOND, THIRD], &[]),
    t("curve", "arc_2pr", "호 (두 점·반지름)", "Arc (2 points, radius)", &["a2r"], &[FIRST, SECOND], &[RADIUS, CLOCK]),
    t("curve", "arc_2pa", "호 (두 점·각도)", "Arc (2 points, angle)", &["a2a"], &[FIRST, SECOND], &[o("angle", "각도", "Angle", Angle(90.0)), CLOCK]),
    t("curve", "arc_2pl", "호 (두 점·길이)", "Arc (2 points, length)", &["a2l"], &[FIRST, SECOND], &[o("length", "호의 길이", "Length of the arc", Length(50.0)), CLOCK]),
    t("curve", "arc_2ph", "호 (두 점·높이)", "Arc (2 points, height)", &["a2h"], &[FIRST, SECOND], &[o("height", "높이", "Height", Length(10.0)), CLOCK]),
    t("curve", "arc_same", "동심호", "Concentric arc", &["aco"], &[Step(Round, "호 고르기 (누른 쪽에 놓임)", "Pick an arc, on the side where it goes")], &[DISTANCE]),
    t("curve", "arc_tangent", "이어지는 호", "Arc tangent to a line", &["at"], &[Step(Want::Curve, "이을 끝 근처를 고르기", "Pick near the end to go on from"), p("끝점", "End point")], &[o("by", "정하는 법", "Set by", Choice(&[("point", "끝점", "End point"), ("radius", "반지름", "Radius"), ("angle", "각도", "Angle")])), RADIUS, o("angle", "각도", "Angle", Angle(90.0))]),
    m(3, "curve", "spline", "스플라인 (조절점)", "Spline (control points)", &["spl", "spline"], &[NEXT], &[o("degree", "차수", "Degree", Count(3.0)), CLOSED]),
    m(2, "curve", "spline_fit", "점을 지나는 스플라인", "Spline through points", &["stp", "spline2"], &[NEXT], &[CLOSED]),
    t("curve", "ellipse_arc", "타원호", "Ellipse arc", &["ea"], &[CENTRE, p("긴 축의 끝", "End of the major axis"), p("짧은 축 쪽", "On the minor side"), p("시작 방향", "Start direction"), p("끝 방향", "End direction")], &[CLOCK]),
    t("curve", "plot", "함수 그래프", "Plot of a function", &["plot"], &[p("원점", "Origin")], &[o("x", "x(t)", "x(t)", Words("t")), o("y", "y(t)", "y(t)", Words("20*sin(t/10)")), o("first", "t 처음", "t from", Factor(0.0)), o("last", "t 끝", "t to", Factor(100.0)), o("steps", "나누기", "Steps", Count(100.0)), o("as", "모양", "As", Choice(&[("spline", "스플라인", "Spline"), ("poly", "폴리라인", "Polyline"), ("lines", "선", "Lines")]))]),
    t("curve", "gear", "기어", "Gear", &["gear"], &[CENTRE], &[o("module", "모듈", "Module", Length(2.0)), o("teeth", "잇수", "Teeth", Count(20.0)), o("pressure", "압력각", "Pressure angle", Angle(20.0)), TURN, o("pitch", "피치원", "Pitch circle", Check(true))]),
    // ───────────── ellipses
    t("ellipse", "ellipse", "타원 (축)", "Ellipse (axes)", &["el", "ellipse"], &[CENTRE, p("긴 축의 끝", "End of the major axis"), p("짧은 축 쪽", "On the minor side")], &[]),
    t("ellipse", "ellipse_foci", "타원 (초점·점)", "Ellipse (foci, point)", &["ef"], &[p("첫 초점", "First focus"), p("둘째 초점", "Second focus"), p("둘레의 점", "Point on the ellipse")], &[]),
    t("ellipse", "ellipse_4p", "타원 (네 점)", "Ellipse (4 points)", &["e4"], &[FIRST, SECOND, THIRD, p("넷째 점", "Fourth point")], &[]),
    t("ellipse", "ellipse_c3p", "타원 (중심·세 점)", "Ellipse (centre, 3 points)", &["ec3"], &[CENTRE, FIRST, SECOND, THIRD], &[]),
    t("ellipse", "ellipse_in", "네 선에 내접하는 타원", "Ellipse inside 4 lines", &["ei", "ie"], &[ONLINE, ONLINE, ONLINE, ONLINE], &[]),
    // ───────────── polylines
    m(2, "poly", "polyline", "폴리라인", "Polyline", &["pl", "polyline"], &[NEXT], &[o("seg", "구간", "Segment", Choice(&[("line", "직선", "Line"), ("tangent", "이어지는 호", "Tangent arc"), ("radius", "반지름 호", "Arc by radius"), ("angle", "각도 호", "Arc by angle")])), RADIUS, o("angle", "각도", "Angle", Angle(90.0)), CLOCK, CLOSED]),
    t("poly", "node_add", "꼭짓점 넣기", "Add a node", &["pna"], &[Step(Poly, "폴리라인에서 넣을 구간", "Pick the segment of a polyline"), p("꼭짓점이 놓일 곳", "Where the node goes")], &[]),
    m(2, "poly", "node_append", "꼭짓점 잇기", "Append nodes", &["pne"], &[Step(Poly, "폴리라인의 끝 근처", "Pick a polyline near its end"), NEXT], &[]),
    t("poly", "node_delete", "꼭짓점 지우기", "Delete a node", &["pnd"], &[Step(Poly, "지울 꼭짓점 근처", "Pick near the node to delete")], &[]),
    t("poly", "node_between", "두 꼭짓점 사이 지우기", "Delete between two nodes", &["pnb"], &[Step(Poly, "첫 꼭짓점 근처", "Pick near the first node"), p("둘째 꼭짓점", "Second node")], &[]),
    t("poly", "segments_trim", "구간 늘여 잇기", "Join two segments", &["pst"], &[Step(Poly, "첫 구간", "First segment"), Step(Poly, "둘째 구간", "Second segment")], &[]),
    t("poly", "poly_parallel", "평행 폴리라인", "Parallel polylines", &["ppa"], &[Step(Poly, "폴리라인 고르기 (누른 쪽에 놓임)", "Pick a polyline, on the side where they go")], &[DISTANCE, COUNT]),
    s("poly", "poly_join", "선을 폴리라인으로", "Polyline from pieces", &["pj", "join"], &[], &[o("reach", "벌어짐 허용", "Largest gap", Length(0.01))]),
    // ───────────── writing and filling
    t("draw", "point", "점", "Point", &["po", "point"], &[PLACE], &[]),
    t("draw", "text", "한 줄 글", "Text", &["txt", "text"], &[PLACE], &[o("text", "글", "Text", Words("Text")), o("height", "높이", "Height", Length(5.0)), TURN, o("along", "맞춤", "Aligned", Choice(&[("left", "왼쪽", "Left"), ("center", "가운데", "Centre"), ("right", "오른쪽", "Right")])), o("up", "세로", "Vertical", Choice(&[("base", "밑줄", "Baseline"), ("bottom", "아래", "Bottom"), ("middle", "가운데", "Middle"), ("top", "위", "Top")])), o("stretch", "너비 비율", "Letter width", Factor(1.0)), o("font", "글꼴", "Font", Words(""))]),
    t("draw", "mtext", "여러 줄 글", "Text block", &["mtxt", "mtext"], &[PLACE], &[o("text", "글", "Text", Words("Text")), o("height", "높이", "Height", Length(5.0)), o("width", "줄 너비", "Line width", Length(0.0)), TURN, o("along", "맞춤", "Aligned", Choice(&[("left", "왼쪽", "Left"), ("center", "가운데", "Centre"), ("right", "오른쪽", "Right")])), o("up", "세로", "Vertical", Choice(&[("top", "위", "Top"), ("middle", "가운데", "Middle"), ("bottom", "아래", "Bottom")])), o("spacing", "줄 간격", "Line spacing", Factor(1.0)), o("font", "글꼴", "Font", Words(""))]),
    t("draw", "hatch", "해치 (안쪽 점)", "Hatch (inside point)", &["ha", "hatch"], &[p("채울 곳의 안쪽", "A point inside the area")], &[o("pattern", "무늬", "Pattern", Pattern), o("scale", "축척", "Scale", Factor(1.0)), TURN]),
    s("draw", "hatch_sel", "해치 (고른 테두리)", "Hatch (selected boundary)", &["hs"], &[], &[o("pattern", "무늬", "Pattern", Pattern), o("scale", "축척", "Scale", Factor(1.0)), TURN]),
    t("draw", "image", "그림 넣기", "Picture", &["image"], &[PLACE], &[o("width", "너비", "Width", Length(100.0)), TURN]),
    m(2, "draw", "solid", "채운 다각형", "Filled polygon", &["so", "solid"], &[NEXT], &[]),
    // ───────────── dimensions
    t("dim", "dim_aligned", "나란한 치수", "Aligned dimension", &["da"], &[FIRST, SECOND, PLACE], &[LABEL]),
    t("dim", "dim_linear", "기울인 치수", "Linear dimension", &["dr"], &[FIRST, SECOND, PLACE], &[TURN, LABEL]),
    t("dim", "dim_h", "수평 치수", "Horizontal dimension", &["dh"], &[FIRST, SECOND, PLACE], &[LABEL]),
    t("dim", "dim_v", "수직 치수", "Vertical dimension", &["dv"], &[FIRST, SECOND, PLACE], &[LABEL]),
    t("dim", "dim_radius", "반지름 치수", "Radial dimension", &["dimradial"], &[CIRCLE, PLACE], &[LABEL]),
    t("dim", "dim_diameter", "지름 치수", "Diametric dimension", &["dimdiameter"], &[CIRCLE, PLACE], &[LABEL]),
    t("dim", "dim_angle", "각도 치수", "Angular dimension", &["dimangular"], &[ONLINE, Step(Line, "둘째 직선 고르기", "Pick the second line"), PLACE], &[LABEL]),
    t("dim", "dim_arc", "호 길이 치수", "Arc length dimension", &["dimarc"], &[CIRCLE, PLACE], &[LABEL]),
    t("dim", "dim_ordinate", "좌표 치수", "Ordinate dimension", &["dor"], &[p("잴 점", "Point to measure"), PLACE], &[o("ox", "원점 X", "Origin X", Length(0.0)), o("oy", "원점 Y", "Origin Y", Length(0.0)), LABEL]),
    m(2, "dim", "dim_baseline", "나란히 쌓는 치수", "Baseline dimensions", &["dbl"], &[Step(Want::Dim, "시작할 치수", "Pick a dimension to begin with"), NEXT], &[o("distance", "줄 간격", "Distance", Length(8.0))]),
    m(2, "dim", "dim_continue", "이어지는 치수", "Continued dimensions", &["dco"], &[Step(Want::Dim, "시작할 치수", "Pick a dimension to begin with"), NEXT], &[]),
    m(2, "dim", "leader", "지시선", "Leader", &["ld", "leader"], &[p("화살표 끝, 그다음 점들", "Tip of the arrow, then the bends")], &[o("text", "글", "Text", Words(""))]),
    // ───────────── changing
    s("modify", "move", "이동·복사", "Move / copy", &["mv", "move"], &[BASE, TARGET], &[KEEP, COPIES, PEN, TO_LAYER]),
    s("modify", "rotate", "회전", "Rotate", &["ro", "rotate"], &[p("회전 중심", "Centre of rotation")], &[ANGLE, KEEP, COPIES, PEN, TO_LAYER]),
    s("modify", "rotate_to", "끌어서 회전", "Rotate by pointing", &["rp"], &[p("회전 중심", "Centre of rotation"), BASE, TARGET], &[KEEP, PEN, TO_LAYER]),
    s("modify", "scale", "크기 바꾸기", "Scale", &["sz", "scale"], &[BASE], &[o("x", "가로 배율", "Factor X", Factor(2.0)), o("y", "세로 배율", "Factor Y", Factor(2.0)), KEEP, COPIES, PEN, TO_LAYER]),
    s("modify", "mirror", "대칭", "Mirror", &["mi", "mirror"], &[p("축의 첫 점", "First point of the axis"), p("축의 둘째 점", "Second point of the axis")], &[o("keep", "원본 남기기", "Keep the original", Check(true)), PEN, TO_LAYER]),
    s("modify", "move_rotate", "이동하며 회전", "Move and rotate", &["mr"], &[BASE, TARGET], &[ANGLE, KEEP, COPIES, PEN, TO_LAYER]),
    s("modify", "rotate_two", "두 중심으로 회전", "Rotate about two centres", &["r2"], &[p("큰 회전의 중심", "Centre of the orbit"), p("제자리 회전의 중심", "Centre of the spin")], &[ANGLE, o("spin", "제자리 회전", "Spin", Angle(-45.0)), KEEP, COPIES, PEN, TO_LAYER]),
    s("modify", "array", "격자 배열", "Rectangular array", &["arr", "array"], &[], &[o("cols", "열", "Columns", Count(3.0)), o("rows", "행", "Rows", Count(2.0)), o("dx", "가로 간격", "Distance X", Length(50.0)), o("dy", "세로 간격", "Distance Y", Length(50.0)), TURN]),
    s("modify", "array_polar", "원형 배열", "Polar array", &["arp"], &[CENTRE], &[o("copies", "전체 개수", "In all", Count(6.0)), o("angle", "전체 각도", "Whole angle", Angle(360.0)), o("turn", "함께 돌리기", "Turn them", Check(true))]),
    s("modify", "align", "두 점 맞추기", "Align by two points", &["al", "align"], &[p("첫 기준점", "First reference"), p("첫 목표", "First target"), p("둘째 기준점", "Second reference"), p("둘째 목표", "Second target")], &[o("scale", "크기도 맞추기", "Scale as well", Check(false)), KEEP]),
    s("modify", "revert", "방향 뒤집기", "Reverse the direction", &["revert"], &[], &[]),
    t("modify", "trim", "자르기·늘이기", "Trim / extend", &["tm", "trim"], &[Step(Want::Curve, "경계가 될 선", "Pick the limit"), Step(Want::Curve, "자를 선 (남길 쪽)", "Pick what to trim, on the side that stays")], &[]),
    t("modify", "trim_two", "둘 다 자르기", "Trim both", &["t2", "tm2"], &[Step(Want::Curve, "첫 선 (남길 쪽)", "Pick the first, on the side that stays"), Step(Want::Curve, "둘째 선 (남길 쪽)", "Pick the second, on the side that stays")], &[]),
    t("modify", "lengthen", "길이 바꾸기", "Lengthen", &["le", "lengthen"], &[Step(Want::Curve, "늘일 끝 근처", "Pick near the end to move")], &[o("amount", "길이", "Amount", Length(10.0)), o("total", "전체 길이로", "As the whole length", Check(false))]),
    s("modify", "offset", "간격 띄우기", "Offset", &["of"], &[p("놓일 쪽", "Side where it goes")], &[DISTANCE, COUNT]),
    t("modify", "bevel", "모따기", "Bevel", &["ch", "bevel"], &[Step(Want::Curve, "첫 변", "Pick the first side"), Step(Want::Curve, "둘째 변", "Pick the second side")], &[o("a", "첫 길이", "Length 1", Length(5.0)), o("b", "둘째 길이", "Length 2", Length(5.0)), CUT]),
    t("modify", "fillet", "모깎기", "Fillet", &["fi", "fillet"], &[Step(Want::Curve, "첫 변", "Pick the first side"), Step(Want::Curve, "둘째 변", "Pick the second side")], &[o("radius", "반지름", "Radius", Length(5.0)), CUT]),
    t("modify", "divide", "점에서 나누기", "Divide at a point", &["di", "divide", "cut"], &[CURVE, p("나눌 점", "Where to cut")], &[]),
    t("modify", "split", "똑같이 나누기", "Divide evenly", &["dive"], &[CURVE], &[o("count", "조각 수", "Pieces", Count(4.0)), o("as", "결과", "Make", Choice(&[("pieces", "조각", "Pieces"), ("points", "점", "Points"), ("ticks", "눈금", "Ticks")])), o("size", "눈금 크기", "Tick size", Length(5.0))]),
    t("modify", "break_out", "교점 사이 지우기", "Cut out between crossings", &["bo"], &[Step(Want::Curve, "지울 부분", "Pick the part to take out")], &[]),
    s("modify", "stretch", "늘이기", "Stretch", &["ss", "stretch"], &[p("창의 한 모서리", "Corner of the window"), p("맞은편 모서리", "Opposite corner"), BASE, TARGET], &[]),
    s("modify", "same_pen", "속성 복사", "Same properties", &["sp", "matchprop"], &[Step(Any, "본보기 고르기", "Pick the model")], &[]),
    s("modify", "to_pen", "현재 속성 주기", "Give the current pen", &["cp"], &[], &[o("layer", "현재 레이어로", "To the current layer", Check(true))]),
    s("modify", "explode", "풀기", "Explode", &["xp", "explode"], &[], &[]),
    s("modify", "explode_text", "글자로 풀기", "Text into letters", &["xt"], &[], &[]),
    s("modify", "delete", "지우기", "Delete", &["er", "delete"], &[], &[]),
    s("modify", "order_top", "맨 앞으로", "To the front", &["top"], &[], &[]),
    s("modify", "order_bottom", "맨 뒤로", "To the back", &["bot"], &[], &[]),
    s("modify", "order_over", "이것보다 앞으로", "In front of", &["raise"], &[Step(Any, "기준이 될 객체", "Pick the other one")], &[]),
    s("modify", "order_under", "이것보다 뒤로", "Behind", &["lower"], &[Step(Any, "기준이 될 객체", "Pick the other one")], &[]),
    // ───────────── blocks and the clipboard
    s("block", "block_make", "블록 만들기", "Make a block", &["bc", "block"], &[BASE], &[o("name", "이름", "Name", Words("")), o("keep", "블록으로 바꾸기", "Replace by the block", Check(true))]),
    t("block", "insert", "블록 넣기", "Insert a block", &["in", "insert"], &[PLACE], &[o("block", "블록", "Block", Block), o("x", "가로 배율", "Factor X", Factor(1.0)), o("y", "세로 배율", "Factor Y", Factor(1.0)), TURN, o("cols", "열", "Columns", Count(1.0)), o("rows", "행", "Rows", Count(1.0)), o("dx", "가로 간격", "Distance X", Length(50.0)), o("dy", "세로 간격", "Distance Y", Length(50.0))]),
    s("block", "clip_copy", "기준점으로 복사", "Copy with a reference point", &["cb"], &[BASE], &[]),
    s("block", "clip_cut", "기준점으로 잘라내기", "Cut with a reference point", &["cx"], &[BASE], &[]),
    t("block", "paste", "붙여넣기", "Paste", &["pt", "paste"], &[PLACE], &[TURN, o("scale", "배율", "Factor", Factor(1.0))]),
    // ───────────── measuring
    t("info", "info_point", "점 좌표", "Coordinates", &["id"], &[p("잴 점", "Point")], &[]),
    t("info", "info_distance", "두 점 거리", "Distance of points", &["dpp", "dist"], &[FIRST, SECOND], &[]),
    t("info", "info_to", "점과 객체 거리", "Distance to an entity", &["dpe"], &[Step(Want::Curve, "객체 고르기", "Pick an entity"), p("잴 점", "Point")], &[]),
    t("info", "info_angle", "두 선 각도", "Angle of lines", &["ang", "angle"], &[ONLINE, Step(Line, "둘째 직선 고르기", "Pick the second line")], &[]),
    t("info", "info_angle3", "세 점 각도", "Angle of points", &["ang3"], &[p("꼭짓점", "Corner"), FIRST, SECOND], &[]),
    s("info", "info_length", "전체 길이", "Total length", &["le2", "totallength"], &[], &[]),
    m(3, "info", "info_area", "넓이와 둘레", "Area and circumference", &["ar2", "area"], &[NEXT], &[]),
    s("info", "info_area_sel", "고른 도형의 넓이", "Area of the selection", &["as"], &[], &[]),
    s("info", "info_list", "객체 정보", "Data of entities", &["ls", "list"], &[], &[]),
];

pub fn tool(id: &str) -> Option<&'static Tool> {
    TOOLS.iter().find(|t| t.id == id)
}
/// The tool of a word typed on the command line.
pub fn named(word: &str) -> Option<&'static Tool> {
    TOOLS.iter().find(|t| t.keys.contains(&word)).or_else(|| tool(word))
}
/// The same for the user's words. These go before everything else a word can mean.
pub fn own(word: &str) -> Option<&'static Tool> {
    OWN.with_borrow(|own| own.iter().find(|w| w.0 == word).map(|w| w.1))
}
thread_local! {
    static OWN: std::cell::RefCell<Vec<(String, &'static Tool)>> = const { std::cell::RefCell::new(vec![]) };
}
/// Takes the user's words, (word, tool), in place of those before. A word that cannot be typed as one, or
/// stands twice, is an error and changes nothing.
pub fn own_words(list: &[(String, String)]) -> Result<(), String> {
    let mut own: Vec<(String, &'static Tool)> = vec![];
    for (word, id) in list {
        let w = word.trim().to_lowercase();
        let fits = w.chars().next().is_some_and(char::is_alphabetic) && w.chars().all(|c| c.is_alphanumeric() || c == '_');
        match tool(id) { Some(t) if fits && !own.iter().any(|o| o.0 == w) => own.push((w, t)), _ => return Err(word.clone()) }
    }
    OWN.set(own);
    Ok(())
}
#[allow(unused)]
const KINDS: [Want; 3] = [Text, Insert, Hatch];

/// The groups in the order of the page, with their names.
pub const GROUPS: &[(&str, &str, &str)] = &[
    ("line", "선", "Lines"), ("circle", "원", "Circles"), ("curve", "호·곡선", "Curves"), ("ellipse", "타원", "Ellipses"), ("poly", "폴리라인", "Polylines"),
    ("draw", "글·해치", "Text, hatch"), ("dim", "치수", "Dimensions"), ("modify", "수정", "Modify"), ("block", "블록", "Blocks"), ("info", "재기", "Measure"),
];
/// The tables of every tool as they stand in the user's guide.
pub fn guide(ko: bool) -> String {
    GROUPS.iter().map(|(id, k, e)| {
        let rows: String = TOOLS.iter().filter(|t| t.group == *id).map(|t| {
            let keys = t.keys.iter().map(|k| format!("`{k}`")).collect::<Vec<_>>().join(", ");
            let opts = t.opts.iter().map(|o| format!("{} `{}`", if ko { o.ko } else { o.en }, o.k)).collect::<Vec<_>>().join(", ");
            format!("| {} | {keys} | {opts} |\n", if ko { t.ko } else { t.en })
        }).collect();
        format!("### {}\n\n{}\n|---|---|---|\n{rows}\n", if ko { k } else { e }, if ko { "| 도구 | 명령어 | 설정 |" } else { "| Tool | Words | Settings |" })
    }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn names_are_their_own() {
        let (mut ids, mut keys, mut names) = (HashSet::new(), HashSet::new(), HashSet::new());
        for t in TOOLS {
            assert!(ids.insert(t.id), "{} is there twice", t.id);
            assert!(names.insert(t.ko) && names.insert(t.en) || t.ko == t.en, "{} shares its name", t.id);
            assert!(t.keys.iter().all(|k| keys.insert(*k)), "{} shares a word", t.id);
            let k: HashSet<&str> = t.opts.iter().map(|o| o.k).collect();
            assert_eq!(k.len(), t.opts.len(), "{}: an option twice", t.id);
        }
    }

    /// After a change of the tools: put the output of `mdc tools ko` and `mdc tools en` into doc/.
    #[test]
    fn the_guides_name_every_tool() {
        assert!(TOOLS.iter().all(|t| GROUPS.iter().any(|g| g.0 == t.group)), "a tool in no group");
        for (ko, text) in [(true, include_str!("../../../doc/UsersGuide.md")), (false, include_str!("../../../doc/UsersGuide.en.md"))] {
            let text = text.replace('\r', "");
            for row in guide(ko).lines().filter(|l| !l.is_empty()) { assert!(text.contains(row), "not in the guide: {row}") }
        }
    }
}
