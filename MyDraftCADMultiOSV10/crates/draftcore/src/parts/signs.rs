//! Marks a drawing carries: north, sections, levels, grids, arrows, scales. Sizes are those on paper.
use super::*;

const DISC: &str = "D 0,0 1";

fn marks() -> Group {
    let north = list(&[
        ("north", "북쪽 (원)", "North, circle", "C 0,0 10/F 0,9 4,-7 0,-4/G 0,9 -4,-7 0,-4/T 0,14 5 N"),
        ("north_arrow", "북쪽 (화살표)", "North, arrow", "L 0,-10 0,10/F 0,12 -2.4,5 0,6.4 2.4,5/T 0,16 5 N"),
        ("north_half", "북쪽 (반쪽 화살표)", "North, half arrow", "F 0,12 0,-8 -4,-10/G 0,12 0,-8 4,-10/T 0,16 5 N"),
        ("north_cross", "북쪽 (십자)", "North, cross", "C 0,0 8/L -11,0 11,0/L 0,-11 0,11/F 0,11 -2,5 2,5/T 0,15 5 N"),
        ("north_star", "나침반 (별)", "Compass star", "G 0,12 2,2 12,0 2,-2 0,-12 -2,-2 -12,0 -2,2/F 0,12 2,2 0,0/F 12,0 2,-2 0,0/F 0,-12 -2,-2 0,0/F -12,0 -2,2 0,0/T 0,16 5 N"),
        ("north_rose", "나침반 (8방위)", "Compass rose", "C 0,0 8/G 0,12 2,2 12,0 2,-2 0,-12 -2,-2 -12,0 -2,2/L 1.9,4.6 6,6 4.6,1.9/L -1.9,4.6 -6,6 -4.6,1.9/L 1.9,-4.6 6,-6 4.6,-1.9/L -1.9,-4.6 -6,-6 -4.6,-1.9/T 0,15.4 4 N/T 0,-15.4 4 S/T 15,0 4 E/T -15.4,0 4 W"),
        ("north_triangle", "북쪽 (삼각형)", "North, triangle", "F 0,10 0,-6 -5,-8/G 0,10 0,-6 5,-8/C 0,0 11/T 0,15 5 N"),
        ("north_simple", "북쪽 (선)", "North, line", "L 0,-8 0,12/L 0,12 -3,4/T -4,-6 5 N"),
        ("north_letter", "북쪽 (N 화살표)", "North, letter arrow", "L -4,-6 -4,6 4,-6 4,6/L 4,6 4,13/F 4,13 2.4,8.4 5.6,8.4"),
        ("north_true", "진북과 도북", "True and grid north", "L 0,-8 0,12/F 0,12 -1.6,7 1.6,7/L 0,-8 5,11/F 5,11 2.2,6.6 5.3,5.8/T -1.6,15 3.5 TN/T 8.4,13.4 3.5 GN"),
        ("north_wind", "북쪽과 바람", "North with wind", "C 0,0 7/F 0,11 -3,3 3,3/T 0,15 5 N/S 9,-3 12,-1 15,-3 18,-1/S 9,-6 12,-4 15,-6 18,-4"),
        ("north_ring", "북쪽 (고리)", "North, ring", "C 0,0 9/C 0,0 7.4/F 0,12 -2.6,-5 0,-3 2.6,-5/T 0,16 5 N"),
    ]);
    let letters = ["A", "B", "C", "D"];
    let old = list(&[
        ("section", "단면 표시 (간략)", "Section mark, simple", "C 0,0 6/L -6,0 6,0/F 6,0 0,-6 0,-9 9,0/T 0,2.6 4 A"),
        ("levelmark", "높이 표시 (간략)", "Level mark, simple", "G 0,0 -3,5 3,5/L -3,5 18,5/L -8,0 8,0"),
        ("axisbubble", "축 번호 (간략)", "Grid bubble, simple", "C 0,0 5/T 0,0 5 1/L 0,-5 0,-20"),
        ("breakline", "파단선 (간략)", "Break line, simple", "L -20,0 -3,0 -1.5,6 1.5,-6 3,0 20,0"),
    ]);
    let sections = letters.into_iter().flat_map(|c| { let l = c.to_lowercase(); [
        item(format!("sec_circle_{l}"), format!("단면 표시 {c} (원)"), format!("Section mark {c}, circle"), format!("C 0,0 6/L -6,0 6,0/T 0,2.8 4 {c}/T 0,-2.4 2.4 A-01/D 0,0 6 180 360 8.485,0 0,-8.485 -8.485,0")),
        item(format!("sec_arrow_{l}"), format!("절단선 끝 {c} (왼쪽)"), format!("Cutting line end {c}, left"), format!("F -0.35,0 0.35,0 0.35,8 -0.35,8/L 0,7 10,7/F 0,7 4,8.2 4,5.8/T 5,11 5 {c}")),
        item(format!("sec_arrowr_{l}"), format!("절단선 끝 {c} (오른쪽)"), format!("Cutting line end {c}, right"), format!("F -0.35,0 0.35,0 0.35,8 -0.35,8/L 0,7 -10,7/F 0,7 -4,8.2 -4,5.8/T -5,11 5 {c}")),
        item(format!("sec_title_{l}"), format!("단면 제목 {c} - {c}"), format!("Section title {c} - {c}"), format!("T 0,3 5 {c} - {c}/L -10,-1 10,-1/F -10,-2.2 10,-2.2 10,-1.8 -10,-1.8")),
        item(format!("sec_view_{l}"), format!("화살표 보기 {c}"), format!("View arrow {c}"), format!("L 0,0 14,0/F 0,0 4.5,1.5 4.5,-1.5/T 9,4 5 {c}")),
        item(format!("sec_detail_{l}"), format!("상세 원 {c}"), format!("Detail circle {c}"), format!("C 0,0 10/L 7.07,7.07 13,13 22,13/T 17.5,16 4 {c}")),
    ] });
    let elevation = list(&[
        ("elev_one", "입면 표시 1방향", "Elevation mark, one way", "C 0,0 6/T 0,0 5 1/D 0,0 6 45 135 0,8.485"),
        ("elev_four", "입면 표시 4방향", "Elevation mark, four ways", "C 0,0 6/L -4.243,-4.243 4.243,4.243/L -4.243,4.243 4.243,-4.243/T 0,3.8 3 1/T 3.8,0 3 2/T 0,-3.8 3 3/T -3.8,0 3 4/D 0,0 6 45 135 0,8.485/D 0,0 6 -45 45 8.485,0/D 0,0 6 225 315 0,-8.485/D 0,0 6 135 225 -8.485,0"),
        ("elev_square", "입면 표시 (사각)", "Elevation mark, square", "G 0,8.485 8.485,0 0,-8.485 -8.485,0/C 0,0 6/T 0,0 5 A/D 0,0 6 45 135 0,8.485"),
        ("elev_detail", "상세 번호", "Detail number", "C 0,0 7/L -7,0 7,0/T 0,3.2 4 1/T 0,-3.2 3 A-01"),
        ("elev_drawing", "도면 제목 표시", "Drawing title mark", "C 0,0 7/T 0,0 5 1/L 7,0 60,0/T 30,4 5 TITLE/T 26,-3.4 3 SCALE 1 : 100"),
        ("elev_room", "실 이름표", "Room tag", "B -12,-5 12,5 2/L -12,0 12,0/T 0,2.5 3 ROOM/T 0,-2.5 3 101"),
        ("elev_door", "문 번호", "Door tag", "K 0,0 5.5 6 0/T 0,0 3.5 D1"),
        ("elev_window", "창 번호", "Window tag", "C 0,0 5/T 0,0 3.5 W1"),
        ("elev_wall", "벽 종류 표시", "Wall type tag", "G 0,5.5 5.5,0 0,-5.5 -5.5,0/T 0,0 3.5 1"),
        ("elev_finish", "마감 표시", "Finish tag", "G -7,-4 7,-4 7,4 -7,4/L -7,0 7,0/T 0,2 2.6 F1/T 0,-2 2.6 W1"),
    ]);
    let levels = [("0", "±0", "±0"), ("ff", "FL", "FL"), ("gl", "GL", "GL"), ("sl", "SL", "SL"), ("ch", "CH", "CH")].into_iter().flat_map(|(id, t, e)| [item(format!("level_{id}"), format!("높이 표시 {t} (단면)"), format!("Level {e}, section"), format!("F 0,0 0,3.6 3,3.6/G 0,0 -3,3.6 3,3.6/L 0,3.6 20,3.6/T 11,6.2 3.5 {t}/L -6,0 6,0")), item(format!("levelplan_{id}"), format!("높이 표시 {t} (평면)"), format!("Level {e}, on plan"), format!("C 0,0 3/L -5,0 5,0/L 0,-5 0,5/D 0,0 3 0 90 0,0/D 0,0 3 180 270 0,0/T 11,3 3.5 {t}"))]);
    let grid = (1..=12).map(|i| i.to_string()).chain("ABCDEFGH".chars().map(|c| c.to_string())).map(|c| item(format!("grid_mark{}", c.to_lowercase()), format!("축 번호 {c}"), format!("Grid bubble {c}"), format!("C 0,0 5/T 0,0 {} {c}/.L 0,-5 0,-30", if c.len() > 1 { 4.0 } else { 5.0 })));
    let balloons = (1..=10).map(|i| item(format!("balloon_{i}"), format!("부품 번호 풍선 {i}"), format!("Item balloon {i}"), format!("C 0,0 5/T 0,0 {} {i}/L -3.536,-3.536 -14,-14/D -14,-14 0.8", if i > 9 { 4.0 } else { 5.0 })));
    let revisions = (1..=6).map(|i| item(format!("revision_{i}"), format!("개정 표시 {i}"), format!("Revision triangle {i}"), format!("G -5,-3 5,-3 0,5.66/T 0,-0.4 3.5 {i}")));
    let clouds = [(20.0, 12.0), (30.0, 20.0), (50.0, 30.0), (80.0, 50.0)].map(|(w, h): (f64, f64)| { let (nx, ny) = ((w / 5.0) as usize, (h / 5.0) as usize); let (a, b) = (w / nx as f64, h / ny as f64); let s: String = (0..nx).map(|i| format!("/A {},0 {} 180 0/A {},{h} {} 0 180", r3(a * (i as f64 + 0.5)), r3(a / 2.0), r3(a * (i as f64 + 0.5)), r3(a / 2.0))).chain((0..ny).map(|i| format!("/A 0,{} {} 90 270/A {w},{} {} 270 90", r3(b * (i as f64 + 0.5)), r3(b / 2.0), r3(b * (i as f64 + 0.5)), r3(b / 2.0)))).collect(); item(format!("cloud_{w}"), format!("개정 구름 {w} × {h}"), format!("Revision cloud {w} × {h}"), &s[1..]) });
    let breaks = list(&[
        ("break_double", "이중 파단선", "Double break line", "L -20,1.5 -3,1.5 -1.5,7.5 1.5,-4.5 3,1.5 20,1.5/L -20,-1.5 -3,-1.5 -1.5,4.5 1.5,-7.5 3,-1.5 20,-1.5"),
        ("break_free", "자유 파단선", "Freehand break line", "S -20,0 -16,1.2 -11,-1 -6,0.8 0,-0.6 5,1.2 10,-1 15,0.6 20,0"),
        ("break_round", "환봉 파단", "Round bar break", "S 0,10 -3,5 0,0 3,5 0,10/S 0,0 3,-5 0,-10"),
        ("break_pipe", "관 파단", "Tube break", "S 0,10 -3,5 0,0 3,5 0,10/S 0,0 3,-5 0,-10/S 0,7 -1.6,4.4 0,2 1.6,4.4 0,7"),
    ]);
    let projection = list(&[
        ("proj_third", "제3각법", "Third angle projection", "C 0,0 5/C 0,0 2.5/.L -7,0 7,0/.L 0,-7 0,7/G 12,-2.5 12,2.5 24,5 24,-5/.L 10,0 26,0"),
        ("proj_first", "제1각법", "First angle projection", "G -24,-5 -24,5 -12,2.5 -12,-2.5/.L -26,0 -10,0/C 0,0 5/C 0,0 2.5/.L -7,0 7,0/.L 0,-7 0,7"),
        ("mark_centre", "중심 표시", "Centre mark", ".L -10,0 10,0/.L 0,-10 0,10"),
        ("mark_symmetry", "대칭 표시", "Symmetry mark", "L -3,1 3,1/L -3,-1 3,-1/.L 0,-14 0,14/L -3,12 3,12/L -3,10 3,10/L -3,-10 3,-10/L -3,-12 3,-12"),
        ("mark_origin", "원점 표시", "Origin mark", "C 0,0 3/D 0,0 3 0 90 0,0/D 0,0 3 180 270 0,0/L -6,0 6,0/L 0,-6 0,6"),
        ("mark_gravity", "무게 중심", "Centre of gravity", "C 0,0 4/D 0,0 4 0 90 0,0/D 0,0 4 180 270 0,0"),
        ("mark_datum", "기준점 표고", "Bench mark", "G -4,0 4,0 0,6/C 0,2.4 0.6/T 9,3 3.5 BM"),
        ("mark_borehole", "시추 위치", "Borehole", "C 0,0 4/D 0,0 4 0 90 0,0/D 0,0 4 180 270 0,0/T 9,3 3.5 BH-1"),
        ("mark_coord", "좌표축", "Coordinate axes", "L 0,0 14,0/F 14,0 11,1 11,-1/L 0,0 0,14/F 0,14 -1,11 1,11/T 17,0 4 X/T 0,17 4 Y"),
        ("mark_coord3", "좌표축 (입체)", "Coordinate axes, 3D", "L 0,0 12.124,-7/F 12.124,-7 9,-6.4 10,-4.6/L 0,0 -12.124,-7/F -12.124,-7 -9,-6.4 -10,-4.6/L 0,0 0,14/F 0,14 -1,11 1,11/T 15,-8.6 4 X/T -15,-8.6 4 Y/T 0,17 4 Z"),
    ]);
    Group { id: "marks", field: "drawing", ko: "도면 표시", en: "Drawing marks", sets: vec![set("방위", "North", north), set("단면과 상세", "Sections and details", sections.chain(old)), set("입면과 이름표", "Elevations and tags", elevation), set("높이", "Levels", levels), set("축 번호", "Grid bubbles", grid), set("부품 번호와 개정", "Balloons and revisions", balloons.chain(revisions).chain(clouds)), set("파단과 투상", "Breaks and projection", breaks.into_iter().chain(projection))] }
}

fn arrows() -> Group {
    let heads = [("filled", "채운 화살표", "Arrow, filled", "F 0,0 -5,1.6 -5,-1.6", 5.0), ("open", "열린 화살표", "Arrow, open", "L -5,1.8 0,0 -5,-1.8", 0.0), ("closed", "빈 화살표", "Arrow, hollow", "G 0,0 -5,1.6 -5,-1.6", 5.0), ("barb", "미늘 화살표", "Arrow, barbed", "F 0,0 -6,2.2 -4.4,0 -6,-2.2", 4.4), ("slim", "가는 화살표", "Arrow, slim", "F 0,0 -7,1 -7,-1", 7.0), ("tick", "빗금", "Tick", "L -1.8,-1.8 1.8,1.8", 0.0), ("dot", "점", "Dot", "@DOT", 0.0), ("ring", "고리", "Ring", "C 0,0 1.6", 1.6), ("squarehead", "네모", "Square", "F -2,-1 0,-1 0,1 -2,1", 2.0), ("diamond", "마름모", "Diamond", "F 0,0 -3,1.6 -6,0 -3,-1.6", 6.0), ("half", "반쪽 화살표", "Half arrow", "F 0,0 -5,1.8 -5,0", 0.0), ("double", "겹화살표", "Double-headed arrow", "F 0,0 -4,1.5 -4,-1.5/F -4,0 -8,1.5 -8,-1.5", 8.0)];
    let straight = heads.iter().flat_map(|(id, ko, en, s, x)| { let s = if *s == "@DOT" { DISC.to_string() } else { s.to_string() }; [
        item(format!("arrow_{id}"), *ko, *en, format!("{s}/L -{x},0 -20,0")),
        item(format!("arrow_{id}2"), format!("{ko}, 양쪽"), format!("{en}, both ends"), format!("{s}/L -{x},0 {},0/@ -30,0 0 -1/{s}/@", x - 30.0)),
        item(format!("arrow_{id}l"), format!("{ko}, 지시선"), format!("{en}, leader"), format!("@ 0,0 225/{s}/@/L {q},{q} 12,12 24,12", q = r3(x * 0.7071))),
    ] });
    let old = list(&[("arrow", "화살표 (간략)", "Arrow, simple", "F 0,0 -5,1.6 -5,-1.6/L -5,0 -20,0")]);
    let blocks = [("right", "오른쪽", "right", 0.0), ("upright", "오른쪽 위", "up right", 45.0), ("up", "위", "up", 90.0), ("upleft", "왼쪽 위", "up left", 135.0), ("left", "왼쪽", "left", 180.0), ("downleft", "왼쪽 아래", "down left", 225.0), ("down", "아래", "down", 270.0), ("downright", "오른쪽 아래", "down right", 315.0)].into_iter().flat_map(|(id, ko, en, a)| [item(format!("block_{id}"), format!("굵은 화살표 {ko}"), format!("Block arrow {en}"), format!("@ 0,0 {a}/G -10,-3 2,-3 2,-7 11,0 2,7 2,3 -10,3/@")), item(format!("blockf_{id}"), format!("채운 굵은 화살표 {ko}"), format!("Solid block arrow {en}"), format!("@ 0,0 {a}/F -10,-3 2,-3 2,3 -10,3/F 2,-7 11,0 2,7/@"))]);
    let special = list(&[
        ("arrow_twoway", "굵은 양방향 화살표", "Block arrow, two ways", "G -14,0 -6,6 -6,2.6 6,2.6 6,6 14,0 6,-6 6,-2.6 -6,-2.6 -6,-6"),
        ("arrow_fourway", "굵은 4방향 화살표", "Block arrow, four ways", "G 14,0 9,5 9,2 2,2 2,9 5,9 0,14 -5,9 -2,9 -2,2 -9,2 -9,5 -14,0 -9,-5 -9,-2 -2,-2 -2,-9 -5,-9 0,-14 5,-9 2,-9 2,-2 9,-2 9,-5"),
        ("arrow_bend", "꺾인 화살표", "Bent arrow", "G -10,-10 -4,-10 -4,2 4,2 4,-2 12,5 4,12 4,8 -10,8"),
        ("arrow_uturn", "되돌이 화살표", "U-turn arrow", "L -10,-10 -10,2/A -2,2 8 0 180/A -2,2 4 0 180/L -6,2 -6,-10 -10,-10/L 2,2 2,-2/L 6,2 6,-2/G -1,-2 9,-2 4,-9"),
        ("arrow_turncw", "시계 방향 회전", "Turning clockwise", "A 0,0 8 60 0/F 8,-3.4 6,1.4 10,1.4"),
        ("arrow_turnccw", "반시계 방향 회전", "Turning anticlockwise", "A 0,0 8 180 120/F -8,-3.4 -6,1.4 -10,1.4"),
        ("arrow_turnboth", "양방향 회전", "Turning both ways", "A 0,0 8 30 150/F -8.6,0.6 -4.6,3.4 -7.8,6/F 8.6,0.6 4.6,3.4 7.8,6"),
        ("arrow_cycle", "순환 화살표", "Cycle", "A 0,0 8 20 160/A 0,0 8 200 340/F -9,-0.6 -9.8,4.2 -5.6,2.6/F 9,0.6 9.8,-4.2 5.6,-2.6"),
        ("arrow_curve", "굽은 화살표", "Curved arrow", "S -14,-6 -8,4 2,6 10,2/F 13,0 8.6,4.4 7.4,0.4"),
        ("arrow_s", "S자 화살표", "S-shaped arrow", "S -14,-6 -7,-6 0,0 7,6 11,6/F 15,6 10.6,7.6 10.6,4.4"),
        ("arrow_zigzag", "번개 화살표", "Zigzag arrow", "L -14,6 0,-1 -4,-4 9,-9/F 13,-11 8.4,-10.6 9.6,-7.6"),
        ("arrow_break", "파단 화살표", "Broken arrow", "L -20,0 -8,0 -6.5,3 -3.5,-3 -2,0 9,0/F 14,0 9,1.6 9,-1.6"),
        ("arrow_dashed", "점선 화살표", "Dashed arrow", "-L -20,0 -5,0/F 0,0 -5,1.6 -5,-1.6"),
        ("arrow_flow", "흐름 방향", "Flow direction", "L -15,0 15,0/F 4,0 -3,2.6 -3,-2.6"),
        ("arrow_slope", "기울기 화살표", "Slope arrow", "L 0,0 30,0/F 30,0 25,1.6 25,-1.6/T 14,3 3.5 1 : 100"),
        ("arrow_load", "집중 하중", "Point load", "L 0,20 0,5/F 0,0 -1.8,5 1.8,5/T 4,17 4 P"),
        ("arrow_loads", "분포 하중", "Distributed load", "L 0,14 60,14/L 0,14 0,4/F 0,0 -1.4,4 1.4,4/L 12,14 12,4/F 12,0 10.6,4 13.4,4/L 24,14 24,4/F 24,0 22.6,4 25.4,4/L 36,14 36,4/F 36,0 34.6,4 37.4,4/L 48,14 48,4/F 48,0 46.6,4 49.4,4/L 60,14 60,4/F 60,0 58.6,4 61.4,4/T 30,18 4 w"),
        ("arrow_loadtri", "삼각 분포 하중", "Triangular load", "L 0,0 60,16 60,0/L 15,4 15,2/F 15,0 14,2.6 16,2.6/L 30,8 30,4/F 30,0 28.6,4 31.4,4/L 45,12 45,4/F 45,0 43.6,4 46.4,4/L 60,16 60,4/F 60,0 58.6,4 61.4,4"),
        ("arrow_moment", "모멘트", "Moment", "A 0,0 10 300 120/F -8.4,7.4 -3.4,7 -4.8,10.4/T 14,0 4 M"),
        ("support_pin", "핀 지점", "Pinned support", "G 0,0 -5,-8 5,-8/C 0,1.4 1.4/L -8,-8 8,-8/L -7,-8 -9,-11/L -3,-8 -5,-11/L 1,-8 -1,-11/L 5,-8 3,-11"),
        ("support_roller", "이동 지점", "Roller support", "G 0,0 -5,-8 5,-8/C 0,1.4 1.4/C -3,-9.6 1.6/C 3,-9.6 1.6/L -8,-11.2 8,-11.2"),
        ("support_fixed", "고정 지점", "Fixed support", "L 0,-9 0,9/L 0,-9 -4,-12/L 0,-5 -4,-8/L 0,-1 -4,-4/L 0,3 -4,0/L 0,7 -4,4/L 0,0 20,0"),
        ("support_spring", "스프링 지점", "Spring support", "L 0,0 0,-2 3,-3 -3,-5 3,-7 -3,-9 0,-10 0,-12/L -6,-12 6,-12/L -5,-12 -7,-15/L 0,-12 -2,-15/L 5,-12 3,-15"),
        ("support_hinge", "힌지", "Hinge", "C 0,0 1.4/L -20,0 -1.4,0/L 1.4,0 20,0"),
    ]);
    let bars = [(20u32, 5u32), (50, 10), (100, 20), (200, 50), (500, 100), (1000, 200)].into_iter().flat_map(|(s, step)| { let unit = step as f64 * 1000.0 / s as f64 / 10.0; let k = [1.0, 2.0, 5.0, 10.0].into_iter().find(|k| unit * k * 0.1 >= 1.0 && unit * k >= 10.0).unwrap_or(1.0); let (l, m) = (r3(unit * k), step as f64 * k / 10.0); let body: String = (0..4).map(|i| { let (a, b) = (l * i as f64, l * (i + 1) as f64); if i % 2 == 0 { format!("/F {a},0 {b},0 {b},2 {a},2") } else { format!("/L {a},0 {b},0 {b},2 {a},2") } }).collect(); let words: String = (0..=4).map(|i| format!("/T {},5 3 {}", r3(l * i as f64), r3(m * i as f64))).collect(); [item(format!("scale_{s}"), format!("축척 막대 1:{s}"), format!("Scale bar 1:{s}"), format!("R 0,0 {},2{body}{words}/T {},1 3 m", 4.0 * l, 4.0 * l + 5.0)), item(format!("scaleline_{s}"), format!("축척 눈금 1:{s}"), format!("Scale line 1:{s}"), format!("L 0,0 {},0{}{words}/T {},0 3 m", 4.0 * l, (0..=4).map(|i| format!("/L {x},0 {x},2.4", x = r3(l * i as f64))).collect::<String>(), 4.0 * l + 5.0))] });
    let stamps = [("approved", "승인", "APPROVED"), ("checked", "검토", "CHECKED"), ("draft", "초안", "DRAFT"), ("revised", "개정", "REVISED"), ("void", "폐기", "VOID"), ("copy", "사본", "COPY"), ("construction", "시공용", "FOR CONSTRUCTION"), ("reference", "참고용", "FOR REFERENCE")].map(|(id, ko, en)| { let w = r3(en.chars().count() as f64 * 2.5 + 8.0); item(format!("stamp_{id}"), format!("도장 {ko}"), format!("Stamp {}", en.to_lowercase()), format!("B -{w},-6 {w},6 2/B -{},-5 {},5 1.4/T 0,0 5 {en}", w - 1.0, w - 1.0)) });
    let brackets = list(&[
        ("brace_curly", "중괄호", "Curly brace", "S 0,20 3,19 3.6,15/L 3.6,15 3.6,4/S 3.6,4 4,1 7,0/S 7,0 4,-1 3.6,-4/L 3.6,-4 3.6,-15/S 3.6,-15 3,-19 0,-20"),
        ("brace_square", "대괄호", "Square bracket", "L 0,20 4,20 4,-20 0,-20"),
        ("mark_check", "체크 표시", "Check mark", "L -4,0 -1,-4 6,6"),
        ("mark_xmark", "X 표시", "X mark", "L -4,-4 4,4/L -4,4 4,-4"),
        ("mark_star", "별표", "Star", "G 0,6 1.4,1.9 5.7,1.9 2.3,-0.7 3.5,-4.9 0,-2.4 -3.5,-4.9 -2.3,-0.7 -5.7,1.9 -1.4,1.9"),
        ("mark_info", "정보 표시", "Information mark", "C 0,0 5/C 0,2.6 0.5/L 0,1.2 0,-3"),
        ("mark_question", "물음 표시", "Question mark", "C 0,0 5/T 0,0 6 ?"),
        ("mark_note", "메모 상자", "Note box", "L 0,0 30,0 30,16 0,16 0,0/L 24,16 24,10 30,10/~L 3,12 20,12/~L 3,8 27,8/~L 3,4 27,4"),
    ]);
    Group { id: "arrows", field: "drawing", ko: "화살표, 축척, 도장", en: "Arrows, scales and stamps", sets: vec![set("화살표", "Arrows", straight.chain(old)), set("굵은 화살표", "Block arrows", blocks), set("특별한 화살표와 하중", "Special arrows, loads and supports", special), set("축척 막대", "Scale bars", bars), set("도장", "Stamps", stamps), set("괄호와 표시", "Brackets and marks", brackets)] }
}

pub fn groups() -> Vec<Group> {
    vec![marks(), arrows()]
}
