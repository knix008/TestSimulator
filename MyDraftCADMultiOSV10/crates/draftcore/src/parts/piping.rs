//! Pipe fittings and flanges to size, symbols of plant diagrams, symbols of fluid power.
use super::*;

/// Name, outside diameter, wall.
pub(super) const PIPES: [(&str, f64, f64); 12] = [("15A", 21.7, 2.8), ("20A", 27.2, 2.8), ("25A", 34.0, 3.2), ("32A", 42.7, 3.5), ("40A", 48.6, 3.5), ("50A", 60.5, 3.8), ("65A", 76.3, 4.2), ("80A", 89.1, 4.2), ("100A", 114.3, 4.5), ("125A", 139.8, 4.5), ("150A", 165.2, 5.0), ("200A", 216.3, 5.8)];
/// Radius of a long elbow, middle to end of a tee, length of a cap, of a reducer.
const FITS: [(f64, f64, f64, f64); 12] = [(38.1, 25.4, 25.4, 38.0), (38.1, 28.6, 25.4, 38.1), (38.1, 38.1, 38.1, 50.8), (47.6, 47.6, 38.1, 50.8), (57.2, 57.2, 38.1, 63.5), (76.2, 63.5, 38.1, 76.2), (95.3, 76.2, 38.1, 88.9), (114.3, 85.7, 50.8, 88.9), (152.4, 104.8, 63.5, 101.6), (190.5, 123.8, 76.2, 127.0), (228.6, 142.9, 88.9, 139.7), (304.8, 177.8, 101.6, 152.4)];

/// A bend about the origin from the direction of x on through `a` degrees.
fn bend(r: f64, o: f64, a: f64) -> String {
    let (i, u) = (r3(r - o / 2.0), r3(r + o / 2.0));
    let (p, q) = (polar(i, a), polar(u, a));
    format!("A 0,0 {i} 0 {a}/A 0,0 {u} 0 {a}/L {i},0 {u},0/L {},{} {},{}/.A 0,0 {r} 0 {a}", p.0, p.1, q.0, q.1)
}
fn fittings() -> Group {
    let rows = || PIPES.iter().zip(FITS.iter());
    let id = |n: &str| n.to_lowercase();
    let long = rows().map(|((n, o, _), f)| item(format!("elbow90_{}", id(n)), format!("엘보 90° 롱 {n}"), format!("Elbow 90° long {n}"), bend(f.0, *o, 90.0)));
    let short = rows().filter(|(p, _)| p.1 > 30.0).map(|((n, o, _), f)| item(format!("elbow90s_{}", id(n)), format!("엘보 90° 숏 {n}"), format!("Elbow 90° short {n}"), bend(r3((f.0 / 1.5).max(o / 2.0 + 1.0)), *o, 90.0)));
    let half = rows().map(|((n, o, _), f)| item(format!("elbow45_{}", id(n)), format!("엘보 45° {n}"), format!("Elbow 45° {n}"), bend(f.0, *o, 45.0)));
    let back = rows().map(|((n, o, _), f)| item(format!("return_{}", id(n)), format!("리턴 벤드 180° {n}"), format!("Return bend 180° {n}"), bend(f.0, *o, 180.0)));
    let tee = rows().map(|((n, o, _), f)| { let (r, c) = (o / 2.0, f.1); item(format!("tee_{}", id(n)), format!("티 {n}"), format!("Tee {n}"), format!("L -{c},-{r} {c},-{r} {c},{r} {r},{r} {r},{c} -{r},{c} -{r},{r} -{c},{r} -{c},-{r}/~L -{r},{r} 0,0 {r},{r}/.L -{k},0 {k},0/.L 0,0 0,{k}", c = c.max(r + 4.0), k = c.max(r + 4.0) + 5.0)) });
    let cap = rows().map(|((n, o, _), f)| { let r = o / 2.0; let e = f.2; let s = (e - o / 4.0).max(e * 0.3); item(format!("cap_{}", id(n)), format!("캡 {n}"), format!("Cap {n}"), format!("L {s},{r} 0,{r} 0,-{r} {s},-{r}/S {s},{r} {},{} {e},0 {},-{} {s},-{r}/L {s},-{r} {s},{r}/.L -5,0 {},0", r3(s + (e - s) * 0.72), r3(r * 0.69), r3(s + (e - s) * 0.72), r3(r * 0.69), e + 5.0, s = r3(s))) });
    let reducer = (1..12).map(|i| { let ((n, o, _), (m, u, _), l) = (PIPES[i], PIPES[i - 1], FITS[i].3); let (a, b) = (o / 2.0, u / 2.0); item(format!("reducer_{}x{}", id(n), id(m)), format!("리듀서 {n} × {m}"), format!("Reducer {n} × {m}"), format!("L 0,-{a} 0,{a} {p},{a} {q},{b} {l},{b} {l},-{b} {q},-{b} {p},-{a} 0,-{a}/.L -5,0 {},0", l + 5.0, p = r3(l * 0.2), q = r3(l * 0.8))) });
    let socket = rows().map(|((n, o, t), _)| { let (r, l) = (o / 2.0, r3(o * 0.6 + 14.0)); let u = r3(r + t * 1.3); item(format!("socket_{}", id(n)), format!("소켓 {n}"), format!("Coupling {n}"), format!("R 0,-{u} {l},{u}/-L 0,{r} {l},{r}/-L 0,-{r} {l},-{r}/.L -5,0 {},0", l + 5.0)) });
    let pipe = rows().map(|((n, o, _), _)| { let (r, l) = (o / 2.0, r3(o * 3.0 + 60.0)); let h = r / 2.0; item(format!("pipe_run_{}", id(n)), format!("관 (파단) {n}"), format!("Pipe, broken {n}"), format!("L {l},{r} 0,{r} 0,-{r} {l},-{r}/S {l},{r} {a},{h} {l},0/S {l},0 {b},{h} {l},{r}/S {l},0 {b},-{h} {l},-{r}/.L -5,0 {},0", l + o * 0.4, a = r3(l - o * 0.12), b = r3(l + o * 0.12))) });
    let clamp = rows().map(|((n, o, _), _)| { let r = o / 2.0; let (u, w) = (r + 4.0, r3(r + 32.0)); let y = r3((u * u - 16.0).sqrt()); item(format!("clamp_{}", id(n)), format!("파이프 클램프 {n}"), format!("Pipe clamp {n}"), format!("C 0,0 {r}/A 0,0 {u} {a} {b}/A 0,0 {u} {c} {d}/L {y},4 {w},4 {w},1 {q},1/L {y},-4 {w},-4 {w},-1 {q},-1/L -{y},4 -{w},4 -{w},1 -{q},1/L -{y},-4 -{w},-4 -{w},-1 -{q},-1/.L {x},-9 {x},9/.L -{x},-9 -{x},9", a = r3((4.0 / u).asin().to_degrees()), b = r3(180.0 - (4.0 / u).asin().to_degrees()), c = r3(180.0 + (4.0 / u).asin().to_degrees()), d = r3(360.0 - (4.0 / u).asin().to_degrees()), q = r3(r + 0.1), x = r3(r + 19.0))) });
    Group { id: "fittings", field: "piping", ko: "배관 이음쇠", en: "Pipe fittings", sets: vec![set("엘보", "Elbows", long.chain(short).chain(half)), set("리턴 벤드", "Return bends", back), set("티", "Tees", tee), set("리듀서", "Reducers", reducer), set("캡과 소켓", "Caps and couplings", cap.chain(socket)), set("관과 클램프", "Pipes and clamps", pipe.chain(clamp))] }
}

/// Name, outside, pitch circle, holes, their diameter, thickness, pipe.
type Flange = (&'static str, f64, f64, usize, f64, f64, f64);
const TEN: [Flange; 14] = [("15A", 95.0, 70.0, 4, 15.0, 12.0, 21.7), ("20A", 100.0, 75.0, 4, 15.0, 14.0, 27.2), ("25A", 125.0, 90.0, 4, 19.0, 14.0, 34.0), ("32A", 135.0, 100.0, 4, 19.0, 16.0, 42.7), ("40A", 140.0, 105.0, 4, 19.0, 16.0, 48.6), ("50A", 155.0, 120.0, 4, 19.0, 16.0, 60.5), ("65A", 175.0, 140.0, 4, 19.0, 18.0, 76.3), ("80A", 185.0, 150.0, 8, 19.0, 18.0, 89.1), ("100A", 210.0, 175.0, 8, 19.0, 18.0, 114.3), ("125A", 250.0, 210.0, 8, 23.0, 20.0, 139.8), ("150A", 280.0, 240.0, 8, 23.0, 22.0, 165.2), ("200A", 330.0, 290.0, 12, 23.0, 22.0, 216.3), ("250A", 400.0, 355.0, 12, 25.0, 24.0, 267.4), ("300A", 445.0, 400.0, 16, 25.0, 24.0, 318.5)];
const CLASS: [Flange; 14] = [("DN15", 88.9, 60.3, 4, 15.9, 11.1, 21.3), ("DN20", 98.4, 69.9, 4, 15.9, 12.7, 26.7), ("DN25", 108.0, 79.4, 4, 15.9, 14.3, 33.4), ("DN32", 117.5, 88.9, 4, 15.9, 15.9, 42.2), ("DN40", 127.0, 98.4, 4, 15.9, 17.5, 48.3), ("DN50", 152.4, 120.7, 4, 19.1, 19.1, 60.3), ("DN65", 177.8, 139.7, 4, 19.1, 22.2, 73.0), ("DN80", 190.5, 152.4, 4, 19.1, 23.8, 88.9), ("DN100", 228.6, 190.5, 8, 19.1, 23.8, 114.3), ("DN125", 254.0, 215.9, 8, 22.2, 23.8, 141.3), ("DN150", 279.4, 241.3, 8, 22.2, 25.4, 168.3), ("DN200", 342.9, 298.5, 8, 22.2, 28.6, 219.1), ("DN250", 406.4, 362.0, 12, 25.4, 30.2, 273.0), ("DN300", 482.6, 431.8, 12, 25.4, 31.8, 323.8)];
fn flanges() -> Group {
    let face = |f: &Flange, kind: &str, k: &str| { let (n, o, p, c, h, _, d) = *f; let id = n.to_lowercase(); item(format!("flange_{kind}_{id}"), format!("플랜지 {k} {n} 정면"), format!("Flange {k} {n}, front"), format!("C 0,0 {}/C 0,0 {}/C 0,0 {}/.C 0,0 {}{}{}", o / 2.0, d / 2.0, r3(d / 2.0 - d * 0.04 - 2.0), p / 2.0, holes(c, p / 2.0, h / 2.0, 90.0 + 180.0 / c as f64), cross(r3(o * 0.55)))) };
    let gasket = |f: &Flange, kind: &str, k: &str| { let (n, _, p, _, h, _, d) = *f; let id = n.to_lowercase(); item(format!("gasket_{kind}_{id}"), format!("가스켓 {k} {n}"), format!("Gasket {k} {n}"), format!("C 0,0 {}/C 0,0 {}{}", r3((p - h) / 2.0), d / 2.0, cross(r3(p * 0.55)))) };
    let slip = TEN.iter().map(|&(n, o, p, _, h, t, d)| { let (a, b, c) = (d / 2.0, r3(p / 2.0 - h / 2.0), r3(p / 2.0 + h / 2.0)); let k = r3(t * 0.12); item(format!("slipon_{}", n.to_lowercase()), format!("슬립온 플랜지 10K {n} 단면"), format!("Slip-on flange 10K {n}, section"), both(&format!("R 0,{a} {t},{}/L 0,{b} {t},{b}/L 0,{c} {t},{c}/H {k} 0,{a} {t},{a} {t},{b} 0,{b}/H {k} 0,{c} {t},{c} {t},{o2} 0,{o2}/.L -4,{m} {},{m}", o / 2.0, t + 4.0, m = p / 2.0, o2 = o / 2.0)) + &format!("/.L -8,0 {},0", t + 8.0)) });
    let neck = TEN.iter().map(|&(n, o, p, _, h, t, d)| { let (a, i, b, c) = (d / 2.0, r3(d * 0.46 - 2.0), r3(p / 2.0 - h / 2.0), r3(p / 2.0 + h / 2.0)); let (k, l, hub) = (r3(t * 0.12), r3(t + 18.0 + d * 0.12), r3((d / 2.0 + t * 0.4).min(b - 1.0))); item(format!("weldneck_{}", n.to_lowercase()), format!("웰드넥 플랜지 10K {n} 단면"), format!("Weld neck flange 10K {n}, section"), both(&format!("G 0,{i} {l},{i} {l},{a} {m},{a} {t},{hub} {t},{o2} 0,{o2}/L 0,{b} {t},{b}/L 0,{c} {t},{c}/H {k} 0,{i} {l},{i} {l},{a} {m},{a} {t},{hub} {t},{b} 0,{b}/H {k} 0,{c} {t},{c} {t},{o2} 0,{o2}/.L -4,{q} {},{q}", t + 4.0, o2 = o / 2.0, m = r3(l - (l - t) * 0.35), q = p / 2.0)) + &format!("/.L -8,0 {},0", l + 8.0)) });
    let blind = TEN.iter().map(|&(n, o, p, _, h, t, _)| { let (y, b, c) = (o / 2.0, r3(p / 2.0 - h / 2.0), r3(p / 2.0 + h / 2.0)); let k = r3(t * 0.12); item(format!("blind_{}", n.to_lowercase()), format!("블라인드 플랜지 10K {n} 단면"), format!("Blind flange 10K {n}, section"), format!("R 0,-{y} {t},{y}/L 0,{b} {t},{b}/L 0,{c} {t},{c}/L 0,-{b} {t},-{b}/L 0,-{c} {t},-{c}/H {k} 0,-{b} {t},-{b} {t},{b} 0,{b}/H {k} 0,{c} {t},{c} {t},{y} 0,{y}/H {k} 0,-{c} {t},-{c} {t},-{y} 0,-{y}/.L -8,0 {},0/.L -4,{q} {},{q}/.L -4,-{q} {},-{q}", t + 8.0, t + 4.0, t + 4.0, q = p / 2.0)) });
    let joint = TEN.iter().map(|&(n, o, p, _, h, t, d)| { let (a, i, g, q) = (r3(d / 2.0), r3(d * 0.46 - 2.0), 1.5, p / 2.0); let l = r3(t + 20.0 + d * 0.15); let (e, m) = (r3(h * 0.42), r3(h * 0.75)); let w = r3(h * 0.55); let far = r3(t + w); item(format!("joint_{}", n.to_lowercase()), format!("플랜지 접합 10K {n} 단면"), format!("Flanged joint 10K {n}, section"), both(&format!("R {g},{a} {},{y}/R -{},{a} -{g},{y}/L {l},{a} {},{a}/L -{l},{a} -{},{a}/L {l},{i} {g},{i}/L -{l},{i} -{g},{i}/R -{g},{i} {g},{}/R -{},{} {},{}/R {},{} {},{}/R -{},{} -{},{}/.L -{},{q} {},{q}", r3(t + g), r3(t + g), r3(t + g), r3(t + g), r3(q - h / 2.0), r3(far + g + h * 0.4), r3(q - e), r3(far + g + h * 0.4), r3(q + e), r3(t + g), r3(q - m), r3(far + g), r3(q + m), r3(far + g), r3(q - m), r3(t + g), r3(q + m), r3(far + h), r3(far + h), y = o / 2.0)) + &format!("/.L -{},0 {},0", l + 8.0, l + 8.0)) });
    Group { id: "flanges", field: "piping", ko: "배관 플랜지와 가스켓", en: "Pipe flanges and gaskets", sets: vec![set("플랜지 10K 정면", "Flanges 10K, front", TEN.iter().map(|f| face(f, "10k", "10K"))), set("슬립온 플랜지 10K", "Slip-on flanges 10K", slip), set("웰드넥 플랜지 10K", "Weld neck flanges 10K", neck), set("블라인드 플랜지 10K", "Blind flanges 10K", blind), set("플랜지 접합 10K", "Flanged joints 10K", joint), set("플랜지 150 lb 정면", "Flanges 150 lb, front", CLASS.iter().map(|f| face(f, "150", "150 lb"))), set("가스켓", "Gaskets", TEN.iter().map(|f| gasket(f, "10k", "10K")).chain(CLASS.iter().map(|f| gasket(f, "150", "150 lb"))))] }
}

fn plant() -> Group {
    // Bodies 20 long between the pipes at -14 and 14.
    let bodies = [("gate", "게이트 밸브", "Gate valve", "G -8,-5 -8,5 8,-5 8,5"), ("globe", "글로브 밸브", "Globe valve", "G -8,-5 -8,5 8,-5 8,5/C 0,0 2.2"), ("ball", "볼 밸브", "Ball valve", "L -2.6,1.6 -8,5 -8,-5 -2.6,-1.6/L 2.6,1.6 8,5 8,-5 2.6,-1.6/C 0,0 3"), ("butterfly", "버터플라이 밸브", "Butterfly valve", "L -5,-5 -5,5/L 5,-5 5,5/L -4,-5 4,5/C 0,0 1"), ("plug", "플러그 밸브", "Plug valve", "G -8,-5 -8,5 8,-5 8,5/G -2.4,0 0,-2.4 2.4,0 0,2.4"), ("needle", "니들 밸브", "Needle valve", "G -8,-5 -8,5 8,-5 8,5/F -1.6,4 1.6,4 0,0"), ("diaphragmvalve", "다이어프램 밸브", "Diaphragm valve", "G -8,-5 -8,5 8,-5 8,5/A 0,0 4 0 180"), ("threeway", "3방 밸브", "Three-way valve", "G -8,-5 -8,5 8,-5 8,5/G 0,0 -5,-8 5,-8/L 0,-8 0,-14")];
    let drives = [("", "", "", ""), ("hand", "수동", "manual", "L 0,0 0,10/L -4,10 4,10"), ("motor", "전동", "motor", "L 0,0 0,9/C 0,13 4/T 0,13 4.5 M"), ("solenoid", "솔레노이드", "solenoid", "L 0,0 0,9/R -3.5,9 3.5,16/T 0,12.5 4.5 S"), ("air", "공압 다이어프램", "air diaphragm", "L 0,0 0,9/A 0,9 5 0 180/L -5,9 5,9"), ("piston", "피스톤", "piston", "L 0,0 0,13/R -4,9 4,17/L -4,13 4,13"), ("float", "플로트", "float", "L 0,0 0,9 9,9/C 12,9 3")];
    let valves = bodies.into_iter().flat_map(|b| drives.map(|d| (b, d))).map(|(b, d)| { let ends = if b.0 == "butterfly" { "L -14,0 -5,0/L 5,0 14,0" } else { "L -14,0 -8,0/L 8,0 14,0" }; let more = if d.0.is_empty() { String::new() } else { format!("/{}", d.3) }; if d.0.is_empty() { item(format!("pid_{}", b.0), format!("{} 기호", b.1), format!("{} symbol", b.2), format!("{ends}/{}", b.3)) } else { item(format!("pid_{}_{}", b.0, d.0), format!("{} 기호, {}", b.1, d.1), format!("{} symbol, {}", b.2, d.2), format!("{ends}/{}{more}", b.3)) } });
    let more = list(&[
        ("pid_check", "체크 밸브 기호", "Check valve symbol", "L -14,0 -8,0/L 8,0 14,0/L -8,-5 -8,5 8,-5 8,5/F 3,-1.9 6.4,-4 5.4,-1.4"),
        ("pid_swingcheck", "스윙 체크 밸브 기호", "Swing check valve symbol", "L -14,0 -8,0/L 8,0 14,0/L -8,-5 -8,5/L 8,-5 8,5/L -8,5 8,-5/C -8,5 1"),
        ("pid_angle", "앵글 밸브 기호", "Angle valve symbol", "L -14,0 -8,0/G 0,0 -8,5 -8,-5/G 0,0 -5,-8 5,-8/L 0,-8 0,-14"),
        ("pid_relief", "안전 밸브 기호", "Safety valve symbol", "G 0,0 -5,-8 5,-8/G 0,0 8,5 8,-5/L 0,-8 0,-14/L 8,0 14,0/L 0,0 0,3 3,4.5 -3,6 3,7.5 -3,9 0,10.5"),
        ("pid_reducing", "감압 밸브 기호", "Reducing valve symbol", "L -14,0 -8,0/L 8,0 14,0/G -8,-5 -8,5 8,-5 8,5/L 0,0 0,9/A 0,9 5 0 180/L -5,9 5,9/-L 5,11 12,11 12,0"),
        ("pid_fourway", "4방 밸브 기호", "Four-way valve symbol", "G -8,-5 -8,5 8,-5 8,5/G -5,-8 5,-8 -5,8 5,8/L -14,0 -8,0/L 8,0 14,0/L 0,8 0,14/L 0,-8 0,-14"),
        ("pid_reducer", "리듀서 기호", "Reducer symbol", "L -12,0 -6,0/G -6,-5 -6,5 6,2.5 6,-2.5/L 6,0 12,0"),
        ("pid_eccentric", "편심 리듀서 기호", "Eccentric reducer symbol", "L -12,0 -6,0/G -6,-5 -6,5 6,0 6,-5/L 6,-2.5 12,-2.5"),
        ("pid_strainer", "Y형 스트레이너 기호", "Y-strainer symbol", "L -12,0 12,0/L -3,0 5,-8/L 3.6,-9.4 6.4,-6.6/-L 0,0 6,-6"),
        ("pid_basket", "바스켓 스트레이너 기호", "Basket strainer symbol", "R -6,-6 6,6/-L -6,6 6,-6/L -12,0 -6,0/L 6,0 12,0"),
        ("pid_flange", "플랜지 이음 기호", "Flanged joint symbol", "L -12,0 -0.8,0/L 0.8,0 12,0/L -0.8,-4 -0.8,4/L 0.8,-4 0.8,4"),
        ("pid_blind", "막음 플랜지 기호", "Blind flange symbol", "L -12,0 -1,0/L -1,-4 -1,4/L 0.6,-4 0.6,4"),
        ("pid_union", "유니언 기호", "Union symbol", "L -12,0 -2,0/L 2,0 12,0/L -2,-4 -2,4/L 2,-4 2,4/L 0,-4 0,4"),
        ("pid_cap", "캡 기호", "Pipe cap symbol", "L -12,0 0,0/A -3,0 4 270 90"),
        ("pid_flexible", "신축 이음 기호", "Expansion joint symbol", "L -12,0 -6,0/L 6,0 12,0/R -6,-3 6,3/L -4,-5 -4,5/L -1.3,-5 -1.3,5/L 1.3,-5 1.3,5/L 4,-5 4,5"),
        ("pid_hose", "플렉시블 호스 기호", "Flexible hose symbol", "L -12,0 -8,0/S -8,0 -6,2.5 -4,0 -2,-2.5 0,0 2,2.5 4,0 6,-2.5 8,0/L 8,0 12,0"),
        ("pid_trap", "증기 트랩 기호", "Steam trap symbol", "L -12,0 -5,0/L 5,0 12,0/C 0,0 5/F -3.54,3.54 3.54,3.54 3.54,-3.54 0,0"),
        ("pid_orifice", "오리피스 기호", "Orifice plate symbol", "L -12,0 12,0/L -1,1.5 -1,6/L 1,1.5 1,6/L -1,-1.5 -1,-6/L 1,-1.5 1,-6"),
        ("pid_sight", "사이트 글라스 기호", "Sight glass symbol", "L -12,0 -5,0/L 5,0 12,0/R -5,-5 5,5/C 0,0 3.4"),
        ("pid_drain", "배수구 기호", "Drain symbol", "L 0,8 0,0/L -5,0 5,0 0,-5 -5,0"),
        ("pid_vent", "대기 배출 기호", "Vent symbol", "L 0,0 0,10/L -4,6 0,10 4,6"),
        ("pid_silencer", "소음기 기호", "Silencer symbol", "L -12,0 -7,0/L 7,0 12,0/R -7,-4 7,4/L -7,-4 7,4/L -7,4 7,-4"),
        ("pid_flamearrest", "화염 방지기 기호", "Flame arrester symbol", "L -12,0 -5,0/L 5,0 12,0/R -5,-5 5,5/L -2.5,-5 -2.5,5/L 0,-5 0,5/L 2.5,-5 2.5,5"),
        ("pid_rupture", "파열판 기호", "Rupture disc symbol", "L -12,0 -2,0/L 2,0 12,0/L -2,-5 -2,5/L 2,-5 2,5/A -5.5,0 6.1 304.9 55.1"),
    ]);
    let machines = list(&[
        ("pid_pump", "원심 펌프 기호", "Centrifugal pump symbol", "C 0,0 8/L 0,8 14,8/L -14,0 0,0/L -5,-6.25 -8,-11 8,-11 5,-6.25"),
        ("pid_gearpump", "기어 펌프 기호", "Gear pump symbol", "C 0,0 8/C 0,3 3/C 0,-3 3/L -14,0 -8,0/L 8,0 14,0"),
        ("pid_piston", "왕복 펌프 기호", "Reciprocating pump symbol", "R -8,-5 8,5/L 2,-5 2,5/L 2,0 14,0/L -5,5 -5,10/L -5,-5 -5,-10"),
        ("pid_screwpump", "스크루 펌프 기호", "Screw pump symbol", "C 0,0 8/S -6,0 -4,3 -2,0 0,-3 2,0 4,3 6,0/L -14,0 -8,0/L 8,0 14,0"),
        ("pid_vacuum", "진공 펌프 기호", "Vacuum pump symbol", "C 0,0 8/T 0,0 6 V/L -14,0 -8,0/L 0,8 0,13"),
        ("pid_submerged", "수중 펌프 기호", "Submersible pump symbol", "C 0,0 6/L 0,6 0,20/F -2.6,1 2.6,1 0,5/~L -12,12 -4,12/~L 4,12 12,12"),
        ("pid_compressor", "압축기 기호", "Compressor symbol", "C 0,0 8/L -5.8,5.5 6.9,3.9/L -5.8,-5.5 6.9,-3.9/L -14,0 -8,0/L 8,0 14,0"),
        ("pid_turbine", "터빈 기호", "Turbine symbol", "G -7,-3 -7,3 7,8 7,-8/L -7,0 -14,0/L 7,0 14,0"),
        ("pid_fan", "송풍기 기호", "Fan symbol", "C 0,0 8/L 0,8 13,8 13,3 7.4,3/O 0,0 2,3 0,6 -2,3/O 0,0 2.6,-1.5 5.2,-3 1.6,-3.2/O 0,0 -2.6,-1.5 -5.2,-3 -1.6,-3.2"),
        ("pid_mixer", "교반기 기호", "Agitator symbol", "C 0,14 3/T 0,14 3.5 M/L 0,11 0,-6/G 0,-6 6,-4 6,-8 -6,-4 -6,-8"),
        ("pid_exchanger", "열교환기 기호", "Heat exchanger symbol", "C 0,0 8/L -14,0 -5,0 -2.5,4 2.5,-4 5,0 14,0"),
        ("pid_shelltube", "원통다관식 열교환기 기호", "Shell and tube exchanger symbol", "R -14,-5 14,5/L -10,-5 -10,5/L 10,-5 10,5/L -10,2.5 10,2.5/L -10,0 10,0/L -10,-2.5 10,-2.5/L -12,5 -12,9/L -12,-5 -12,-9/L 7,5 7,9/L -7,-5 -7,-9"),
        ("pid_plate", "판형 열교환기 기호", "Plate exchanger symbol", "R -7,-8 7,8/L -5,-8 -5,8/L -3,-8 -3,8/L -1,-8 -1,8/L 1,-8 1,8/L 3,-8 3,8/L 5,-8 5,8/L -12,5 -7,5/L -12,-5 -7,-5/L 7,5 12,5/L 7,-5 12,-5"),
        ("pid_aircooler", "공랭식 냉각기 기호", "Air cooler symbol", "R -10,0 10,6/L -10,3 -7,3 -5,5 -1,1 3,5 7,1 8,3 10,3/L 0,0 0,-4/O 0,-4 3,-2.6 6,-4 3,-5.4/O 0,-4 -3,-2.6 -6,-4 -3,-5.4"),
        ("pid_furnace", "가열로 기호", "Fired heater symbol", "G -9,-10 9,-10 9,4 3,10 3,16 -3,16 -3,10 -9,4/L -14,0 -5,0 -5,-6 5,-6 5,0 14,0"),
        ("pid_coolingtower", "냉각탑 기호", "Cooling tower symbol", "L -9,-10 9,-10/S -9,-10 -5.5,0 -6,10/S 9,-10 5.5,0 6,10/L -6,10 6,10/L -13,4 0,4/L -3,4 -4,1/L 0,4 0,1/L 3,4 4,1/L 0,4 3,4"),
        ("pid_tank", "저장 탱크 기호", "Storage tank symbol", "L -10,-8 10,-8 10,7 0,11 -10,7 -10,-8/L -10,7 10,7"),
        ("pid_opentank", "개방 탱크 기호", "Open tank symbol", "L -10,8 -10,-8 10,-8 10,8/~L -10,4 10,4/F -1.6,6.6 1.6,6.6 0,4"),
        ("pid_vessel", "세로 압력 용기 기호", "Vertical vessel symbol", "L -5,-10 -5,10/L 5,-10 5,10/L -5,10 5,10/L -5,-10 5,-10/S -5,10 -3.6,12 0,13 3.6,12 5,10/S -5,-10 -3.6,-12 0,-13 3.6,-12 5,-10"),
        ("pid_drum", "가로 압력 용기 기호", "Horizontal vessel symbol", "L -10,-5 10,-5/L -10,5 10,5/L -10,-5 -10,5/L 10,-5 10,5/S 10,-5 12,-3.6 13,0 12,3.6 10,5/S -10,-5 -12,-3.6 -13,0 -12,3.6 -10,5"),
        ("pid_sphere", "구형 탱크 기호", "Spherical tank symbol", "C 0,0 10/L -7.07,-7.07 -9,-14/L 7.07,-7.07 9,-14/L -11,-14 11,-14/~L -10,0 10,0"),
        ("pid_column", "증류탑 기호", "Column symbol", "L -4,-16 -4,16/L 4,-16 4,16/A 0,16 4 0 180/A 0,-16 4 180 0/-L -4,12 4,12/-L -4,8 4,8/-L -4,4 4,4/-L -4,0 4,0/-L -4,-4 4,-4/-L -4,-8 4,-8/-L -4,-12 4,-12"),
        ("pid_reactor", "반응기 기호", "Reactor symbol", "L -6,-8 -6,8/L 6,-8 6,8/A 0,8 6 0 180/A 0,-8 6 180 0/L 0,20 0,-7/C 0,23 3/T 0,23 3.5 M/L -4,-5 4,-9/L -4,-9 4,-5"),
        ("pid_silo", "사일로 기호", "Silo symbol", "G -8,12 8,12 8,-4 1.5,-13 -1.5,-13 -8,-4/L -8,-4 8,-4"),
        ("pid_filter", "필터 기호", "Filter symbol", "R -6,-8 6,8/-L -6,0 6,0/L 0,8 0,13/L 0,-8 0,-13"),
        ("pid_cyclone", "사이클론 기호", "Cyclone symbol", "G -6,8 6,8 6,0 1,-12 -1,-12 -6,0/L -6,0 6,0/R -13,3 -6,8/L 0,4 0,14/L 0,-12 0,-16"),
        ("pid_centrifuge", "원심 분리기 기호", "Centrifuge symbol", "R -8,-6 8,6/G -5,-3 5,-3 3,3 -3,3/L 0,-3 0,-11/C 0,-13 2"),
        ("pid_dryer", "회전 건조기 기호", "Rotary dryer symbol", "R -14,-4 14,4/R -9,-5.5 -7,5.5/R 7,-5.5 9,5.5/L -18,0 -14,0/L 14,0 18,0"),
        ("pid_conveyor", "벨트 컨베이어 기호", "Belt conveyor symbol", "C -12,0 3/C 12,0 3/L -12,3 12,3/L -12,-3 12,-3"),
        ("pid_elevator", "버킷 엘리베이터 기호", "Bucket elevator symbol", "C 0,-10 3/C 0,10 3/L -3,-10 -3,10/L 3,-10 3,10/R 3,-6 5,-4/R 3,0 5,2/R 3,6 5,8"),
        ("pid_ejector", "이젝터 기호", "Ejector symbol", "L -12,0 -6,0/G -6,-3 -6,3 0,1 8,3 8,-3 0,-1/L 8,0 14,0/L -3,2 -3,8"),
        ("pid_scale", "계량 저울 기호", "Weighing scale symbol", "R -8,-2 8,0/L 0,-2 0,-5/L -4,-9 0,-5 4,-9 -4,-9/T 0,3 4 W"),
    ]);
    let gauges = [("PI", "압력 지시계", "Pressure indicator"), ("TI", "온도 지시계", "Temperature indicator"), ("FI", "유량 지시계", "Flow indicator"), ("LI", "액위 지시계", "Level indicator"), ("PT", "압력 전송기", "Pressure transmitter"), ("TT", "온도 전송기", "Temperature transmitter"), ("FT", "유량 전송기", "Flow transmitter"), ("LT", "액위 전송기", "Level transmitter"), ("PIC", "압력 조절계", "Pressure controller"), ("TIC", "온도 조절계", "Temperature controller"), ("FIC", "유량 조절계", "Flow controller"), ("LIC", "액위 조절계", "Level controller"), ("PSH", "압력 스위치", "Pressure switch"), ("LSH", "액위 스위치", "Level switch"), ("AT", "분석 전송기", "Analysis transmitter")].into_iter().flat_map(|(c, ko, en)| [item(format!("pid_{}", c.to_lowercase()), format!("{ko} {c}, 현장"), format!("{en} {c}, field"), format!("C 0,0 6/T 0,0 3.6 {c}/L 0,-6 0,-12")), item(format!("pid_{}_panel", c.to_lowercase()), format!("{ko} {c}, 제어반"), format!("{en} {c}, panel"), format!("C 0,0 6/L -6,0 6,0/T 0,2.6 2.6 {c}/L 0,-6 0,-12"))]);
    Group { id: "plant", field: "piping", ko: "배관 계장 기호", en: "Plant diagram symbols", sets: vec![set("밸브", "Valves", valves), set("배관 부품", "Pipeline parts", more), set("기기", "Equipment", machines), set("계기", "Instruments", gauges)] }
}

fn fluid() -> Group {
    // A box holds: a arrow up at 3, A down; b and B the same at 7; x crossed; t and T closed ports below and above; o all joined; f working ports to the tank.
    let boxed = |x: f64, how: &str| -> String {
        let head = |fx: f64, fy: f64, tx: f64, ty: f64| { let l = (tx - fx).hypot(ty - fy); let (u, v) = ((tx - fx) / l, (ty - fy) / l); format!("/L {},{fy} {},{ty}/F {},{ty} {},{} {},{}", x + fx, x + tx, x + tx, r3(x + tx - 2.4 * u - 0.8 * v), r3(ty - 2.4 * v + 0.8 * u), r3(x + tx - 2.4 * u + 0.8 * v), r3(ty - 2.4 * v - 0.8 * u)) };
        let stop = |p: f64, up: bool| { let (y, z) = if up { (10.0, 7.4) } else { (0.0, 2.6) }; format!("/L {},{y} {},{z}/L {},{z} {},{z}", x + p, x + p, x + p - 1.2, x + p + 1.2) };
        let mut s = format!("/R {x},0 {},10", x + 10.0);
        for c in how.chars() { s += &match c { 'a' => head(3.0, 0.0, 3.0, 10.0), 'b' => head(7.0, 10.0, 7.0, 0.0), 'x' => head(3.0, 0.0, 7.0, 10.0) + &head(3.0, 10.0, 7.0, 0.0), 'p' => stop(3.0, false), 't' => stop(7.0, false), 'A' => stop(3.0, true), 'B' => stop(7.0, true), 'o' => format!("/L {a},0 {a},10/L {b},0 {b},10/L {a},5 {b},5", a = x + 3.0, b = x + 7.0), 'f' => format!("/L {a},10 {a},5 {b},5/L {b},0 {b},10", a = x + 3.0, b = x + 7.0), 'n' => format!("/L {a},0 {a},5 {b},5 {b},0", a = x + 3.0, b = x + 7.0), 'e' => head(3.0, 10.0, 7.0, 0.0), 'c' => head(5.0, 0.0, 5.0, 10.0), 'k' => stop(5.0, false) + &stop(5.0, true), _ => String::new() }; }
        s
    };
    // Five ports: 4 and 2 above, 5, 1 and 3 below.
    let five = |x: f64, side: usize| -> String {
        let ar = |fx: f64, fy: f64, tx: f64, ty: f64| { let l = (tx - fx).hypot(ty - fy); let (u, v) = ((tx - fx) / l, (ty - fy) / l); format!("/L {},{fy} {},{ty}/F {},{ty} {},{} {},{}", x + fx, x + tx, x + tx, r3(x + tx - 2.2 * u - 0.7 * v), r3(ty - 2.2 * v + 0.7 * u), r3(x + tx - 2.2 * u + 0.7 * v), r3(ty - 2.2 * v - 0.7 * u)) };
        let stop = |p: f64, up: bool| { let (y, z) = if up { (10.0, 7.8) } else { (0.0, 2.2) }; format!("/L {},{y} {},{z}/L {},{z} {},{z}", x + p, x + p, x + p - 0.9, x + p + 0.9) };
        let w = format!("/R {x},0 {},10", x + 12.0);
        w + &match side { 0 => ar(6.0, 0.0, 3.0, 10.0) + &ar(9.0, 10.0, 10.0, 0.0) + &stop(2.0, false), 1 => ar(6.0, 0.0, 9.0, 10.0) + &ar(3.0, 10.0, 2.0, 0.0) + &stop(10.0, false), 2 => [stop(2.0, false), stop(6.0, false), stop(10.0, false), stop(3.0, true), stop(9.0, true)].concat(), _ => ar(3.0, 10.0, 2.0, 0.0) + &ar(9.0, 10.0, 10.0, 0.0) + &stop(6.0, false) }
    };
    // Drawn to the left of x = 0; mirrored on the right.
    let acts = |k: &str| match k { "solenoid" => "R -7,2 0,8/L -7,2 0,8", "push" => "L 0,3.6 -5,3.6/L 0,6.4 -5,6.4/A -5,5 2 90 270", "lever" => "L 0,3.6 -4,3.6/L 0,6.4 -4,6.4/L -4,3.6 -4,6.4/L -4,5 -8,11/C -8,11 0.8", "pilot" => "-L 0,5 -9,5/G 0,3.6 0,6.4 -3,5", "pedal" => "L 0,3.6 -4,3.6/L 0,6.4 -4,6.4/L -4,3.6 -4,6.4/L -3.4,3 -4,5 -9,7", "roller" => "L 0,3.6 -4,3.6/L 0,6.4 -4,6.4/C -5.4,5 1.4", _ => "L 0,5 -1.4,7.4 -2.8,2.6 -4.2,7.4 -5.6,2.6 -7,7.4 -8,5" };
    let kinds: [(&str, &str, &str, f64, bool); 10] = [("22nc", "2포트 2위치 (상시 닫힘)", "2-port 2-position closed", 10.0, false), ("22no", "2포트 2위치 (상시 열림)", "2-port 2-position open", 10.0, false), ("32nc", "3포트 2위치", "3-port 2-position", 10.0, false), ("42", "4포트 2위치", "4-port 2-position", 10.0, false), ("43closed", "4포트 3위치, 클로즈드 센터", "4-port 3-position closed centre", 10.0, true), ("43open", "4포트 3위치, 오픈 센터", "4-port 3-position open centre", 10.0, true), ("43tandem", "4포트 3위치, 탠덤 센터", "4-port 3-position tandem centre", 10.0, true), ("43float", "4포트 3위치, 플로트 센터", "4-port 3-position float centre", 10.0, true), ("52", "5포트 2위치", "5-port 2-position", 12.0, false), ("53", "5포트 3위치", "5-port 3-position", 12.0, true)];
    let valves = kinds.into_iter().flat_map(|k| [("solenoid", "솔레노이드", "solenoid"), ("push", "누름 버튼", "push button"), ("lever", "레버", "lever"), ("pilot", "파일럿", "pilot"), ("pedal", "페달", "pedal")].map(|a| (k, a))).map(|((id, ko, en, w, three), (a, ak, ae))| {
        let body = match id { "22nc" => boxed(0.0, "c") + &boxed(10.0, "k"), "22no" => boxed(0.0, "k") + &boxed(10.0, "c"), "32nc" => boxed(0.0, "at") + &boxed(10.0, "ep"), "42" => boxed(0.0, "ab") + &boxed(10.0, "x"), "43closed" => boxed(0.0, "ab") + &boxed(10.0, "ptAB") + &boxed(20.0, "x"), "43open" => boxed(0.0, "ab") + &boxed(10.0, "o") + &boxed(20.0, "x"), "43tandem" => boxed(0.0, "ab") + &boxed(10.0, "nAB") + &boxed(20.0, "x"), "43float" => boxed(0.0, "ab") + &boxed(10.0, "fp") + &boxed(20.0, "x"), "52" => five(0.0, 0) + &five(12.0, 1), _ => five(0.0, 0) + &five(12.0, 2) + &five(24.0, 1) };
        let end = w * if three { 3.0 } else { 2.0 };
        // The lines leave from the position at rest: the middle one, or the right one.
        let rest = w;
        let ports: String = if w > 11.0 { [(3.0, true), (9.0, true), (2.0, false), (6.0, false), (10.0, false)].iter().map(|(x, up)| if *up { format!("/L {x},10 {x},14", x = rest + x) } else { format!("/L {x},0 {x},-4", x = rest + x) }).collect() } else if id.starts_with("22") { format!("/L {x},10 {x},14/L {x},0 {x},-4", x = rest + 5.0) } else if id == "32nc" { format!("/L {a},10 {a},14/L {a},0 {a},-4/L {b},0 {b},-4", a = rest + 3.0, b = rest + 7.0) } else { format!("/L {a},10 {a},14/L {b},10 {b},14/L {a},0 {a},-4/L {b},0 {b},-4", a = rest + 3.0, b = rest + 7.0) };
        let right = if three { a } else { "spring" };
        item(format!("fluid_{id}_{a}"), format!("방향 제어 밸브 {ko}, {ak}"), format!("Directional valve {en}, {ae}"), format!("{}{ports}/{}/@ {end},0 0 -1/{}/@", &body[1..], acts(a), acts(right)))
    });
    let work = list(&[
        ("fluid_single", "단동 실린더 (스프링 복귀)", "Single-acting cylinder, spring return", "R 0,0 30,10/L 9,0 9,10/L 11,0 11,10/L 11,4 42,4 42,6 11,6/L 12,8 14,2.5 16,8 18,2.5 20,8 22,2.5 24,8 26,2.5 28,8/L 4,0 4,-5"),
        ("fluid_double", "복동 실린더", "Double-acting cylinder", "R 0,0 30,10/L 9,0 9,10/L 12,0 12,10/L 12,4 42,4 42,6 12,6/L 4,0 4,-5/L 26,0 26,-5"),
        ("fluid_cushion", "쿠션 붙이 복동 실린더", "Double-acting cylinder, cushioned", "R 0,0 30,10/R 9,0 12,10/R 7,3 9,7/R 12,2.6 14,7.4/L 14,4 42,4 42,6 14,6/L 4,0 4,-5/L 26,0 26,-5/L 5,-2 14,12/F 14,12 12,10.6 13.6,9.6"),
        ("fluid_through", "양로드 실린더", "Double-rod cylinder", "R 0,0 30,10/R 13.5,0 16.5,10/L 16.5,4 42,4 42,6 16.5,6/L 13.5,4 -12,4 -12,6 13.5,6/L 4,0 4,-5/L 26,0 26,-5"),
        ("fluid_rodless", "로드리스 실린더", "Rodless cylinder", "R 0,0 36,8/R 14,0 20,8/R 12,8 22,12/L 4,0 4,-5/L 32,0 32,-5"),
        ("fluid_telescopic", "텔레스코픽 실린더", "Telescopic cylinder", "R 0,0 24,12/L 8,0 8,12/L 8,2.5 32,2.5 32,9.5 8,9.5/L 32,4.4 40,4.4 40,7.6 32,7.6/L 4,0 4,-5"),
        ("fluid_ram", "램 실린더", "Ram cylinder", "L 24,0 0,0 0,10 24,10/L 24,0 24,2/L 24,10 24,8/R 6,2 40,8/L 3,0 3,-5"),
        ("fluid_rotary", "요동 액추에이터", "Rotary actuator", "A 0,0 7 270 90/L 0,-7 0,7/L 7,-0.8 12,-0.8/L 7,0.8 12,0.8/L -5,3 0,3/L -5,-3 0,-3"),
        ("fluid_gripper", "공압 그리퍼", "Pneumatic gripper", "R 0,0 14,10/L 5,0 5,10/L 5,5 14,5/L 14,8 22,8 22,6/L 14,2 22,2 22,4/L 2,0 2,-5"),
        ("fluid_pump", "정용량 유압 펌프", "Fixed hydraulic pump", "C 0,0 8/F -2.8,4 2.8,4 0,8/L 0,8 0,14/L 0,-8 0,-14/L 8,-0.9 14,-0.9/L 8,0.9 14,0.9"),
        ("fluid_varpump", "가변 용량 유압 펌프", "Variable hydraulic pump", "C 0,0 8/F -2.8,4 2.8,4 0,8/L 0,8 0,14/L 0,-8 0,-14/L 8,-0.9 14,-0.9/L 8,0.9 14,0.9/L -9,-9 9.5,9.5/F 9.5,9.5 7.6,6 6,7.6"),
        ("fluid_bipump", "양방향 유압 펌프", "Reversible hydraulic pump", "C 0,0 8/F -2.8,4 2.8,4 0,8/F -2.8,-4 2.8,-4 0,-8/L 0,8 0,14/L 0,-8 0,-14/L 8,-0.9 14,-0.9/L 8,0.9 14,0.9"),
        ("fluid_motor", "유압 모터", "Hydraulic motor", "C 0,0 8/F -2.8,8 2.8,8 0,4/L 0,8 0,14/L 0,-8 0,-14/L 8,-0.9 14,-0.9/L 8,0.9 14,0.9"),
        ("fluid_bimotor", "양방향 유압 모터", "Reversible hydraulic motor", "C 0,0 8/F -2.8,7.5 2.8,7.5 0,4/F -2.8,-7.5 2.8,-7.5 0,-4/L 0,8 0,14/L 0,-8 0,-14/L 8,-0.9 14,-0.9/L 8,0.9 14,0.9"),
        ("fluid_aircompressor", "공기 압축기", "Air compressor", "C 0,0 8/G -2.8,4 2.8,4 0,8/L 0,8 0,14/L 0,-8 0,-14/L 8,-0.9 14,-0.9/L 8,0.9 14,0.9"),
        ("fluid_airmotor", "공압 모터", "Air motor", "C 0,0 8/G -2.8,7.5 2.8,7.5 0,4/L 0,8 0,14/L 0,-8 0,-14/L 8,-0.9 14,-0.9/L 8,0.9 14,0.9"),
        ("fluid_vacuum", "진공 발생기", "Vacuum generator", "R 0,0 16,8/L -5,4 3,4 6,5.5 10,5.5 16,7/L 3,4 6,2.5 10,2.5 16,1/L 8,2.5 8,-5/G 16,2.4 16,5.6 20,4"),
        ("fluid_suction", "흡착 패드", "Suction pad", "L 0,10 0,4/L -2,4 2,4 6,0/L -2,4 -6,0/L -7,0 7,0"),
        ("fluid_emotor", "전동기 (펌프용)", "Electric motor for a pump", "C 0,0 8/T 0,0 7 M/L 8,-0.9 14,-0.9/L 8,0.9 14,0.9"),
        ("fluid_engine", "내연 기관", "Engine", "R -8,-6 8,6/R -4,-3 4,3/L 8,-0.9 14,-0.9/L 8,0.9 14,0.9"),
    ]);
    let control = list(&[
        ("fluid_checkfree", "체크 밸브 (스프링 없음)", "Check valve, free", "C 0,0 2.4/L -5,-5 0,3.4 5,-5/L 0,2.4 0,10/L 0,-2.4 0,-10"),
        ("fluid_checkspring", "체크 밸브 (스프링 붙이)", "Check valve, spring", "C 0,0 2.4/L -5,5 0,-3.4 5,5/L 0,-3.4 0,-10/L 0,2.4 -2,3.4 2,5 -2,6.6 2,8.2 0,9.2/L 0,9.2 0,13"),
        ("fluid_checkpilot", "파일럿 체크 밸브", "Pilot-operated check valve", "R -7,-7 7,7/C 0,0 2.4/L -5,5 0,-3.4 5,5/L 0,2.4 0,12/L 0,-3.4 0,-12/-L -7,-5 -3,-5 0,-3.4/-L -12,-5 -7,-5"),
        ("fluid_shuttle", "셔틀 밸브 (OR)", "Shuttle valve (OR)", "R -9,-4 9,4/C -3,0 2.4/L -7,4 -5,0 -7,-4/L 7,4 5,0 7,-4/L -14,0 -5.4,0/L 5,0 14,0/L 0,4 0,10"),
        ("fluid_twin", "2압 밸브 (AND)", "Two-pressure valve (AND)", "R -9,-4 9,4/L -4,-3 -4,3/L 4,-3 4,3/L -4,0 4,0/L -14,0 -9,0/L 9,0 14,0/L 0,4 0,10"),
        ("fluid_quick", "급속 배기 밸브", "Quick exhaust valve", "R -9,-5 9,5/C 0,0 2.4/L -4,4 -1,0 -4,-4/L 4,4 1,0 4,-4/L -14,0 -2.4,0/L 0,5 0,10/L 9,0 13,0/G 13,-2 13,2 16,0"),
        ("fluid_throttle", "교축 밸브", "Throttle valve", "A -6.2,0 5 320 40/A 6.2,0 5 140 220/L 0,-10 0,10"),
        ("fluid_varthrottle", "가변 교축 밸브", "Adjustable throttle valve", "A -6.2,0 5 320 40/A 6.2,0 5 140 220/L 0,-10 0,10/L -6,-6 7,7/F 7,7 5.6,4.2 4.2,5.6"),
        ("fluid_speed", "속도 제어 밸브 (일방향 교축)", "One-way flow control", "R -9,-8 9,8/A -10.2,0 5 320 40/A 2.2,0 5 140 220/L -4,-13 -4,13/L -9,-5 1,5/F 1,5 -0.4,2.6 -1.6,4/C 5,0 1.6/L 2,3.4 5,-2.4 8,3.4/L -4,-7 5,-7 5,-2.4/L -4,7 5,7 5,1.6"),
        ("fluid_flowcontrol", "유량 조정 밸브 (압력 보상)", "Compensated flow control", "R -8,-6 8,6/A -6.2,0 5 320 40/A 6.2,0 5 140 220/L 0,-12 0,12/L -7,-5 7,5/F 7,5 5.2,2.6 4.2,4.2/L 5,-4 5,-1/F 5,0 4.2,-2 5.8,-2"),
        ("fluid_relief", "릴리프 밸브", "Relief valve", "R -5,-5 5,5/L 2,5 2,-5/F 2,-5 1.1,-2.6 2.9,-2.6/L 0,5 0,11/L 0,-5 0,-11/-L 0,8 -8,8 -8,0 -5,0/L 5,0 6,2 7.4,-2 8.8,2 10.2,-2 11.6,2 12.4,0"),
        ("fluid_reducing", "감압 밸브", "Pressure reducing valve", "R -5,-5 5,5/L 0,5 0,-5/F 0,-5 -0.9,-2.6 0.9,-2.6/L 0,5 0,11/L 0,-5 0,-11/-L 0,-8 -8,-8 -8,0 -5,0/L 5,0 6,2 7.4,-2 8.8,2 10.2,-2 11.6,2 12.4,0"),
        ("fluid_sequence", "시퀀스 밸브", "Sequence valve", "R -5,-5 5,5/L 2,5 2,-5/F 2,-5 1.1,-2.6 2.9,-2.6/L 0,5 0,11/L 0,-5 0,-11/-L 0,8 -8,8 -8,0 -5,0/L 5,2 6,4 7.4,0 8.8,4 10.2,0 11.6,4 12.4,2/-L 5,-3 12,-3 12,-6"),
        ("fluid_unloading", "언로드 밸브", "Unloading valve", "R -5,-5 5,5/L 2,5 2,-5/F 2,-5 1.1,-2.6 2.9,-2.6/L 0,5 0,11/L 0,-5 0,-11/-L -12,0 -5,0/L 5,0 6,2 7.4,-2 8.8,2 10.2,-2 11.6,2 12.4,0"),
        ("fluid_counterbalance", "카운터 밸런스 밸브", "Counterbalance valve", "R -11,-9 11,9/R -8,-5 2,5/L -1,5 -1,-5/F -1,-5 -1.9,-2.6 -0.1,-2.6/L -3,5 -3,14/L -3,-5 -3,-14/C 7,0 1.6/L 4,3.4 7,-2.4 10,3.4/L -3,7 7,7 7,1.6/L -3,-7 7,-7 7,-2.4"),
        ("fluid_shutoff", "스톱 밸브", "Shut-off valve", "G -6,-4 -6,4 6,-4 6,4/L -12,0 -6,0/L 6,0 12,0"),
        ("fluid_proportional", "비례 제어 밸브", "Proportional valve", "R 0,0 10,10/R 10,0 20,10/R 20,0 30,10/L 0,11.5 30,11.5/L 0,-1.5 30,-1.5/L 3,0 3,10/L 7,0 7,10/L 23,0 27,10/L 23,10 27,0/L 13,0 13,2.6/L 17,0 17,2.6/L 13,10 13,7.4/L 17,10 17,7.4/R -7,2 0,8/L -7,2 0,8/L -7,0 1,9/R 30,2 37,8/L 30,8 37,2/L 37,0 29,9"),
        ("fluid_softstart", "소프트 스타트 밸브", "Soft-start valve", "R 0,0 10,10/R 10,0 20,10/L 3,0 3,10/F 3,10 2.2,7.6 3.8,7.6/L 13,0 13,2.6/L 11.8,2.6 14.2,2.6/L 17,10 17,0/R -7,2 0,8/L -7,2 0,8/A 25,5 4 320 40/A 34.4,5 4 140 220/L 29.6,0 29.6,10"),
    ]);
    let unit = list(&[
        ("fluid_filter", "필터", "Filter", "G -7,0 0,-7 7,0 0,7/-L 0,7 0,-7/L -13,0 -7,0/L 7,0 13,0"),
        ("fluid_filterdrain", "수분 분리 필터", "Filter with drain", "G -7,0 0,-7 7,0 0,7/-L 0,7 0,-7/L -4,-3 4,-3/L 0,-7 0,-11/L -13,0 -7,0/L 7,0 13,0"),
        ("fluid_dryer", "에어 드라이어", "Air dryer", "G -7,0 0,-7 7,0 0,7/L -4,3 4,3/L -13,0 -7,0/L 7,0 13,0"),
        ("fluid_lubricator", "윤활기", "Lubricator", "G -7,0 0,-7 7,0 0,7/L 0,7 0,4/L -13,0 -7,0/L 7,0 13,0"),
        ("fluid_regulator", "레귤레이터", "Pressure regulator", "R -5,-5 5,5/L -5,0 5,0/F 5,0 2.6,0.9 2.6,-0.9/L -11,0 -5,0/L 5,0 11,0/L 0,5 2,6 -2,7.4 2,8.8 -2,10.2 0,11/L -4,5.6 4,10.6/F 4,10.6 1.8,10.2 2.8,8.7"),
        ("fluid_frl", "공기 조정 유닛 (FRL)", "Air service unit (FRL)", "R -14,-6 14,6/G -11,0 -7,-4 -3,0 -7,4/-L -7,4 -7,-4/G 3,0 7,-4 11,0 7,4/L 7,4 7,2/L -20,0 -11,0/L -3,0 3,0/L 11,0 20,0/C 0,3 1.8"),
        ("fluid_cooler", "냉각기", "Cooler", "G -7,0 0,-7 7,0 0,7/L -13,0 -7,0/L 7,0 13,0/L 0,1 0,-1/L 0,7 0,11/F 0,11 -1,8.6 1,8.6/L 0,-7 0,-11/F 0,-11 -1,-8.6 1,-8.6"),
        ("fluid_heater", "가열기", "Heater", "G -7,0 0,-7 7,0 0,7/L -13,0 -7,0/L 7,0 13,0/L 0,11 0,3/F 0,3 -1,5.4 1,5.4/L 0,-11 0,-3/F 0,-3 -1,-5.4 1,-5.4"),
        ("fluid_accumulator", "축압기", "Accumulator", "L -4,-4 -4,4/L 4,-4 4,4/A 0,4 4 0 180/A 0,-4 4 180 0/L 0,-8 0,-13/L -4,0 4,0"),
        ("fluid_gasaccumulator", "가스 축압기", "Gas accumulator", "L -4,-4 -4,4/L 4,-4 4,4/A 0,4 4 0 180/A 0,-4 4 180 0/L 0,-8 0,-13/L -4,0 4,0/G -1.6,5.6 1.6,5.6 0,2.6"),
        ("fluid_receiver", "공기 탱크", "Air receiver", "L -8,-4 8,-4/L -8,4 8,4/A -8,0 4 90 270/A 8,0 4 270 90/L -17,0 -12,0/L 12,0 17,0"),
        ("fluid_tank", "유압 탱크", "Reservoir", "L -7,5 -7,0 7,0 7,5/L 0,12 0,2"),
        ("fluid_tankabove", "유압 탱크 (유면 위 관)", "Reservoir, line above the oil", "L -7,5 -7,0 7,0 7,5/L 0,12 0,6"),
        ("fluid_gauge", "압력계", "Pressure gauge", "C 0,0 6/L -3.4,-3.4 3.4,3.4/F 3.4,3.4 0.9,2.2 2.2,0.9/L 0,-6 0,-12"),
        ("fluid_thermometer", "온도계", "Thermometer", "C 0,0 6/L 0,4 0,-2/C 0,-2.8 0.8/L 0,-6 0,-12"),
        ("fluid_flowmeter", "유량계", "Flow meter", "C 0,0 6/L -12,0 -6,0/L 6,0 12,0/S -3,1.2 0,2.4 3,1.2/S -3,-1.2 0,-2.4 3,-1.2"),
        ("fluid_level", "유면계", "Level gauge", "C 0,0 6/L -4,0 4,0/F -1.2,2.6 1.2,2.6 0,0/L 0,-6 0,-12"),
        ("fluid_switch", "압력 스위치", "Pressure switch", "R -6,-5 6,5/L -3,-5 -3,-10/L -3,-1 3,3/L 6,0 10,0/L 3,0 6,0/L 1,-5 2,-2 3,-5"),
        ("fluid_sensor", "압력 센서", "Pressure sensor", "R -6,-6 6,6/L -6,-6 6,6/T -2.6,2.8 4 P/T 2.8,-3 4 U/L 0,-6 0,-11"),
        ("fluid_silencer", "소음기 (공압)", "Exhaust silencer", "R 0,-3 8,3/L 0,-3 8,3/L 0,3 8,-3/L -6,0 0,0/G 8,-1.6 8,1.6 11,0"),
        ("fluid_exhaust", "배기구", "Exhaust port", "L 0,8 0,3/G -2,3 2,3 0,0"),
        ("fluid_supply", "공압원", "Air supply", "G -4,0 4,0 0,6/L 0,6 0,12"),
        ("fluid_oilsupply", "유압원", "Oil supply", "F -4,0 4,0 0,6/L 0,6 0,12"),
        ("fluid_coupling", "퀵 커플링", "Quick coupling", "L -10,0 -2,0/L 2,0 10,0/L -4,2.6 -2,0 -4,-2.6/L 4,2.6 2,0 4,-2.6"),
        ("fluid_couplingcheck", "퀵 커플링 (체크 붙이)", "Quick coupling with checks", "L -14,0 -7.6,0/L 7.6,0 14,0/C -5.2,0 2.4/C 5.2,0 2.4/L -5,4 -1.6,0 -5,-4/L 5,4 1.6,0 5,-4/L 0,-5 0,5"),
        ("fluid_joint", "회전 이음", "Rotary joint", "C 0,0 4/L -10,0 -4,0/L 4,0 10,0/C 0,0 1.4"),
        ("fluid_hose", "유압 호스", "Flexible hose", "C -10,0 0.7/C 10,0 0.7/S -10,0 -5,-3.4 0,-4.6 5,-3.4 10,0"),
        ("fluid_plug", "막음 플러그", "Plugged port", "L 0,0 0,8/L -1.6,-1.6 1.6,1.6/L -1.6,1.6 1.6,-1.6"),
        ("fluid_joined", "관로 접속", "Joined lines", "L -8,0 8,0/L 0,-8 0,8/F -0.9,-0.9 0.9,-0.9 0.9,0.9 -0.9,0.9"),
        ("fluid_crossed", "관로 교차", "Crossing lines", "L 0,-8 0,8/L -8,0 -2,0/A 0,0 2 0 180/L 2,0 8,0"),
        ("fluid_shock", "쇼크 업소버", "Shock absorber", "R 0,-3 14,3/L 6,-3 6,3/L 6,0 22,0/L 22,-2.4 22,2.4"),
        ("fluid_booster", "증압기", "Pressure booster", "R 0,-5 12,5/R 12,-2.5 22,2.5/L 5,-5 5,5/L 5,0 16,0/L 16,-2.5 16,2.5/L 2,-5 2,-9/L 20,-2.5 20,-9"),
    ]);
    Group { id: "fluid", field: "piping", ko: "유압과 공압 기호", en: "Hydraulic and pneumatic symbols", sets: vec![set("방향 제어 밸브", "Directional valves", valves), set("실린더, 펌프, 모터", "Cylinders, pumps and motors", work), set("압력과 유량 제어", "Pressure and flow control", control), set("보조 기기", "Accessories", unit)] }
}

pub fn groups() -> Vec<Group> {
    vec![fittings(), flanges(), plant(), fluid()]
}
