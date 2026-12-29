//! Bearings, gears, pulleys, sprockets, springs and seals.
use super::*;

/// Bore, outside, width of the common ball bearings, by the last two figures of their number.
const LIGHT: [(&str, f64, f64, f64); 11] = [("00", 10.0, 26.0, 8.0), ("01", 12.0, 28.0, 8.0), ("02", 15.0, 32.0, 9.0), ("03", 17.0, 35.0, 10.0), ("04", 20.0, 42.0, 12.0), ("05", 25.0, 47.0, 12.0), ("06", 30.0, 55.0, 13.0), ("07", 35.0, 62.0, 14.0), ("08", 40.0, 68.0, 15.0), ("09", 45.0, 75.0, 16.0), ("10", 50.0, 80.0, 16.0)];
const MIDDLE: [(&str, f64, f64, f64); 11] = [("00", 10.0, 30.0, 9.0), ("01", 12.0, 32.0, 10.0), ("02", 15.0, 35.0, 11.0), ("03", 17.0, 40.0, 12.0), ("04", 20.0, 47.0, 14.0), ("05", 25.0, 52.0, 15.0), ("06", 30.0, 62.0, 16.0), ("07", 35.0, 72.0, 17.0), ("08", 40.0, 80.0, 18.0), ("09", 45.0, 85.0, 19.0), ("10", 50.0, 90.0, 20.0)];
const HEAVY: [(&str, f64, f64, f64); 11] = [("00", 10.0, 35.0, 11.0), ("01", 12.0, 37.0, 12.0), ("02", 15.0, 42.0, 13.0), ("03", 17.0, 47.0, 14.0), ("04", 20.0, 52.0, 15.0), ("05", 25.0, 62.0, 17.0), ("06", 30.0, 72.0, 19.0), ("07", 35.0, 80.0, 21.0), ("08", 40.0, 90.0, 23.0), ("09", 45.0, 100.0, 25.0), ("10", 50.0, 110.0, 27.0)];

fn poly(kind: &str, l: &[(f64, f64)]) -> String {
    l.iter().fold(kind.to_string(), |s, p| format!("{s} {},{}", r3(p.0), r3(p.1)))
}
/// A closed outline with its cut face hatched.
fn cut(k: f64, l: &[(f64, f64)]) -> String {
    format!("{}/{}", poly("G", l), poly(&format!("H {}", r3(k)), l))
}
/// Places along an arc.
fn arc(c: (f64, f64), r: f64, from: f64, to: f64, n: usize) -> Vec<(f64, f64)> {
    (0..=n).map(|i| { let q = polar(r, from + (to - from) * i as f64 / n as f64); (c.0 + q.0, c.1 + q.1) }).collect()
}
fn axis(from: f64, to: f64) -> String {
    format!("/.L {},0 {},0", r3(from), r3(to))
}

/// Ball bearing cut along its axis; `lean`: of the shoulders of an angular contact bearing.
fn ball(d: f64, o: f64, b: f64, lean: f64) -> String {
    let (ri, ro) = (d / 2.0, o / 2.0);
    let (h, m, x) = (ro - ri, (ro + ri) / 2.0, b / 2.0);
    let (q, s) = (h * 0.3, h * 0.2);
    let a = (s / q).asin().to_degrees();
    let low = q * a.to_radians().cos();
    let mut inner = vec![(0.0, ri), (b, ri), (b, m - s - lean * h), (x + low, m - s)];
    inner.extend(arc((x, m), q, -a, -180.0 + a, 8).into_iter().skip(1));
    inner.push((0.0, m - s));
    let mut outer = vec![(b, ro), (0.0, ro), (0.0, m + s + lean * h), (x - low, m + s)];
    outer.extend(arc((x, m), q, 180.0 - a, a, 8).into_iter().skip(1));
    outer.push((b, m + s));
    both(&format!("{}/{}/C {x},{m} {}", cut(h * 0.06, &inner), cut(h * 0.06, &outer), r3(q))) + &axis(-b * 0.4, b * 1.4)
}
fn front(d: f64, o: f64) -> String {
    let (ri, ro) = (d / 2.0, o / 2.0);
    let (h, m) = (ro - ri, (ro + ri) / 2.0);
    let n = ((TAU * m / (h * 0.78)) as usize).max(6);
    let mut s = format!("C 0,0 {ro}/C 0,0 {ri}/C 0,0 {}/C 0,0 {}", r3(m - h * 0.2), r3(m + h * 0.2));
    // Between the shoulders only the two flanks of each ball show.
    let e = (0.2f64 / 0.3).asin().to_degrees();
    for i in 0..n { let a = 360.0 * i as f64 / n as f64; let (c, r) = (polar(m, a), r3(h * 0.3)); for side in [90.0, 270.0] { s += &format!("/A {},{} {r} {} {}", c.0, c.1, r3(a + side - e), r3(a + side + e)); } }
    s + &cross(r3(ro * 1.15))
}
fn bearings() -> Group {
    let deep: Vec<(String, f64, f64, f64)> = [("60", &LIGHT), ("62", &MIDDLE), ("63", &HEAVY)].into_iter().flat_map(|(s, t)| t.iter().map(move |b| (format!("{s}{}", b.0), b.1, b.2, b.3))).collect();
    let sections = deep.iter().map(|(n, d, o, b)| item(format!("bearing_{n}"), format!("볼 베어링 {n} 단면 ({d}×{o}×{b})"), format!("Ball bearing {n}, section ({d}×{o}×{b})"), ball(*d, *o, *b, 0.0)));
    let fronts = deep.iter().map(|(n, d, o, _)| item(format!("bearingfront_{n}"), format!("볼 베어링 {n} 정면 ({d}×{o})"), format!("Ball bearing {n}, front ({d}×{o})"), front(*d, *o)));
    let simple = MIDDLE.iter().map(|(n, d, o, b)| { let (ri, ro) = (d / 2.0, o / 2.0); let m = r3((ri + ro) / 2.0); let k = r3((ro - ri) * 0.18); item(format!("bearingsimple_62{n}"), format!("볼 베어링 62{n} 간략 도시"), format!("Ball bearing 62{n}, simplified"), both(&format!("R 0,{ri} {b},{ro}/L {x},{} {x},{}/L {},{m} {},{m}", m - k, m + k, b / 2.0 - k, b / 2.0 + k, x = b / 2.0)) + &axis(-b * 0.4, b * 1.4)) });
    let angular = MIDDLE.iter().map(|(n, d, o, b)| item(format!("bearing_72{n}"), format!("앵귤러 볼 베어링 72{n} ({d}×{o}×{b})"), format!("Angular contact bearing 72{n} ({d}×{o}×{b})"), ball(*d, *o, *b, 0.1)));
    let roller = MIDDLE[3..].iter().map(|(n, d, o, b)| {
        let (ri, ro) = (d / 2.0, o / 2.0);
        let (h, m, x) = (ro - ri, (ro + ri) / 2.0, b / 2.0);
        let q = h * 0.25;
        item(format!("bearing_nu2{n}"), format!("원통 롤러 베어링 NU2{n} ({d}×{o}×{b})"), format!("Cylindrical roller bearing NU2{n} ({d}×{o}×{b})"), both(&format!("{}/{}/R {},{} {},{}", cut(h * 0.06, &[(0.0, ri), (*b, ri), (*b, m - q), (0.0, m - q)]), cut(h * 0.06, &[(*b, ro), (0.0, ro), (0.0, m + q * 0.5), (x - q, m + q * 0.5), (x - q, m + q), (x + q, m + q), (x + q, m + q * 0.5), (*b, m + q * 0.5)]), r3(x - q), r3(m - q), r3(x + q), r3(m + q))) + &axis(-b * 0.4, b * 1.4))
    });
    // Bore, outside, total width, inner ring, outer ring.
    let taper = [("03", 17.0, 40.0, 13.25, 12.0, 11.0), ("04", 20.0, 47.0, 15.25, 14.0, 12.0), ("05", 25.0, 52.0, 16.25, 15.0, 13.0), ("06", 30.0, 62.0, 17.25, 16.0, 14.0), ("07", 35.0, 72.0, 18.25, 17.0, 15.0), ("08", 40.0, 80.0, 19.75, 18.0, 16.0), ("09", 45.0, 85.0, 20.75, 19.0, 16.0), ("10", 50.0, 90.0, 21.75, 20.0, 17.0)].map(|(n, d, o, t, b, c): (&str, f64, f64, f64, f64, f64)| {
        let (ri, ro) = (d / 2.0, o / 2.0);
        let h = ro - ri;
        let w = 14f64.to_radians().tan();
        let (at, up) = (|x: f64| ri + h * 0.24 + x * w, |x: f64| ri + h * 0.66 + x * w);
        let (x0, x1) = (t - b, t);
        let inner = [(x0, ri), (x1, ri), (x1, at(x1) + h * 0.14), (x1 - b * 0.12, at(x1) + h * 0.14), (x1 - b * 0.12, at(x1 - b * 0.12)), (x0 + b * 0.12, at(x0 + b * 0.12)), (x0, at(x0) + h * 0.05)];
        let outer = [(0.0, ro), (c, ro), (c, up(c)), (0.0, up(0.0))];
        let (a, z) = (x0 + b * 0.16, x1 - b * 0.16);
        item(format!("bearing_302{n}"), format!("테이퍼 롤러 베어링 302{n} ({d}×{o}×{t})"), format!("Taper roller bearing 302{n} ({d}×{o}×{t})"), both(&format!("{}/{}/{}", cut(h * 0.06, &inner), cut(h * 0.06, &outer), poly("G", &[(a, at(a)), (z, at(z)), (z, up(z)), (a, up(a))]))) + &axis(-t * 0.4, t * 1.4))
    });
    let thrust = [("00", 10.0, 24.0, 9.0), ("01", 12.0, 26.0, 9.0), ("02", 15.0, 28.0, 9.0), ("03", 17.0, 30.0, 9.0), ("04", 20.0, 35.0, 10.0), ("05", 25.0, 42.0, 11.0), ("06", 30.0, 47.0, 11.0), ("07", 35.0, 52.0, 12.0), ("08", 40.0, 60.0, 13.0), ("09", 45.0, 65.0, 14.0), ("10", 50.0, 70.0, 14.0)].map(|(n, d, o, h): (&str, f64, f64, f64)| {
        let (ri, ro) = (d / 2.0, o / 2.0);
        let (m, q, x) = ((ri + ro) / 2.0, h * 0.28, h / 2.0);
        let e = h * 0.36;
        let a = ((x - e) / q).acos().to_degrees();
        let mut one = vec![(0.0, ro), (0.0, ri), (e, ri)];
        one.extend(arc((x, m), q, 180.0 + a, 180.0 - a, 6));
        one.push((e, ro));
        let two: Vec<(f64, f64)> = one.iter().map(|p| (h - p.0, p.1)).collect();
        item(format!("bearing_511{n}"), format!("스러스트 볼 베어링 511{n} ({d}×{o}×{h})"), format!("Thrust ball bearing 511{n} ({d}×{o}×{h})"), both(&format!("{}/{}/C {x},{m} {}", cut(h * 0.05, &one), cut(h * 0.05, &two), r3(q))) + &axis(-h * 0.4, h * 1.4))
    });
    let needle = [("0810", 8.0, 12.0, 10.0), ("1010", 10.0, 14.0, 10.0), ("1212", 12.0, 18.0, 12.0), ("1512", 15.0, 21.0, 12.0), ("1612", 16.0, 22.0, 12.0), ("2012", 20.0, 26.0, 12.0), ("2512", 25.0, 32.0, 12.0), ("3012", 30.0, 37.0, 12.0)].map(|(n, d, o, b): (&str, f64, f64, f64)| {
        let (ri, ro, t) = (d / 2.0, o / 2.0, 0.8);
        item(format!("bearing_hk{n}"), format!("니들 베어링 HK{n} ({d}×{o}×{b})"), format!("Needle bearing HK{n} ({d}×{o}×{b})"), both(&format!("{}/R {},{ri} {},{}", cut(0.2, &[(0.0, ro), (b, ro), (b, ri + 0.4), (b - t, ri + 0.4), (b - t, ro - t), (t, ro - t), (t, ri + 0.4), (0.0, ri + 0.4)]), r3(b * 0.18), r3(b * 0.82), r3(ro - t))) + &axis(-b * 0.4, b * 1.4))
    });
    // Bore, height of the axis, length and hole distance of the foot, its height.
    let housed = [("204", 20.0, 33.3, 127.0, 95.0, 14.0), ("205", 25.0, 36.5, 140.0, 105.0, 15.0), ("206", 30.0, 42.9, 165.0, 121.0, 17.0), ("207", 35.0, 47.6, 167.0, 126.0, 18.0), ("208", 40.0, 49.2, 184.0, 136.0, 18.0), ("209", 45.0, 54.0, 190.0, 146.0, 20.0), ("210", 50.0, 57.2, 206.0, 159.0, 21.0)].map(|(n, d, h, a, e, g): (&str, f64, f64, f64, f64, f64)| {
        let r = r3(h * 0.94);
        let y = r3(g - h);
        let x = r3((r * r - y * y).max(1.0).sqrt());
        let t = r3((-y).atan2(x).to_degrees());
        item(format!("housing_{n}"), format!("베어링 유닛 필로우형 {n} (축 {d})"), format!("Pillow block {n} (shaft {d})"), format!("L -{x},{y} -{a},{y} -{a},-{h} {a},-{h} {a},{y} {x},{y}/A 0,0 {r} -{t} {}/C 0,0 {}/C 0,0 {}/C 0,0 {}/-L -{p},{y} -{p},-{h}/-L -{q},{y} -{q},-{h}/-L {p},{y} {p},-{h}/-L {q},{y} {q},-{h}{}", 180.0 + t, r3(r * 0.78), r3(d * 0.66), d / 2.0, cross(r3(h * 1.1)), a = a / 2.0, p = r3(e / 2.0 - d * 0.14 - 3.0), q = r3(e / 2.0 + d * 0.14 + 3.0)))
    });
    let old = list(&[("bearing", "볼 베어링 단면 (간략)", "Ball bearing section, simple", "R 0,0 15,42/R 0,10 15,17/R 0,35 15,42/R 0,0 15,10/C 7.5,26 6/L 0,20 3,20/L 12,20 15,20/L 0,32 3,32/L 12,32 15,32")]);
    Group { id: "bearings", field: "machine", ko: "베어링", en: "Bearings", sets: vec![set("깊은 홈 볼 베어링 단면", "Ball bearings, section", sections), set("깊은 홈 볼 베어링 정면", "Ball bearings, front", fronts), set("간략 도시", "Simplified", simple.chain(old)), set("앵귤러 볼 베어링", "Angular contact bearings", angular), set("원통 롤러 베어링", "Cylindrical roller bearings", roller), set("테이퍼 롤러 베어링", "Taper roller bearings", taper), set("스러스트 볼 베어링", "Thrust bearings", thrust), set("니들 베어링", "Needle bearings", needle), set("베어링 유닛", "Bearing housings", housed)] }
}

fn bore(d: f64) -> f64 {
    [5.0, 6.0, 8.0, 10.0, 12.0, 15.0, 20.0, 25.0, 30.0, 35.0, 40.0, 50.0, 60.0].into_iter().rev().find(|b| *b <= d).unwrap_or(d)
}
/// A hole with a keyway from 12 mm on.
fn hole(d: f64) -> String {
    let r = d / 2.0;
    if d < 12.0 { return format!("/C 0,0 {r}"); }
    let (b, t) = if d <= 12.0 { (4.0, 1.8) } else if d <= 17.0 { (5.0, 2.3) } else if d <= 22.0 { (6.0, 2.8) } else if d <= 30.0 { (8.0, 3.3) } else if d <= 38.0 { (10.0, 3.3) } else if d <= 44.0 { (12.0, 3.3) } else if d <= 50.0 { (14.0, 3.8) } else { (18.0, 4.4) };
    let a = r3((b / 2.0f64 / r).asin().to_degrees());
    let y = r3((r * r - b * b / 4.0f64).sqrt());
    format!("/A 0,0 {r} {} {}/L -{h},{y} -{h},{q} {h},{q} {h},{y}", 90.0 + a, 90.0 - a, h = b / 2.0, q = r3(r + t))
}
fn gears() -> Group {
    let spur = [1.0f64, 1.5, 2.0, 3.0, 4.0].into_iter().flat_map(|m| [12, 15, 18, 20, 24, 30, 36, 40, 48, 60].map(|z| (m, z))).map(|(m, z)| {
        let (p, root) = (m * z as f64, m * (z as f64 - 2.5));
        let b = bore((root * 0.42).min(60.0));
        let hub = if root > b * 3.2 { format!("/C 0,0 {}", r3(b * 0.85)) } else { String::new() };
        item(format!("gear_{}x{z}", tag(m)), format!("평기어 모듈 {m}, 잇수 {z}"), format!("Spur gear module {m}, {z} teeth"), format!("Z 0,0 {m} {z}/.C 0,0 {}{}{hub}{}", r3(p / 2.0), hole(b), cross(r3(p / 2.0 + m * 3.0))))
    });
    let sections = [(1.0, 24.0), (1.0, 40.0), (1.5, 24.0), (1.5, 40.0), (2.0, 20.0), (2.0, 30.0), (2.0, 48.0), (3.0, 20.0), (3.0, 30.0), (3.0, 48.0), (4.0, 24.0), (4.0, 40.0)].map(|(m, z): (f64, f64)| {
        let (ra, rp, rf, w) = (m * (z + 2.0) / 2.0, m * z / 2.0, m * (z - 2.5) / 2.0, m * 10.0);
        let b = bore((rf * 0.8).min(60.0)) / 2.0;
        let hub = (b * 1.7).min(rf * 0.8);
        item(format!("gearcut_{}x{z}", tag(m)), format!("평기어 단면 모듈 {m}, 잇수 {z}"), format!("Spur gear section, module {m}, {z} teeth"), both(&format!("{}/R 0,{} {w},{}/.L -{m},{rp} {},{rp}", cut(m * 0.4, &[(0.0, b), (w * 1.4, b), (w * 1.4, hub), (w, hub), (w, rf), (0.0, rf)]), r3(rf), r3(ra), w + m)) + &axis(-w * 0.3, w * 1.8))
    });
    let racks = [1.0f64, 1.5, 2.0, 3.0, 4.0, 5.0].into_iter().flat_map(|m| [10, 20].map(|n| (m, n))).map(|(m, n)| {
        let p = m * std::f64::consts::PI;
        let (t, half) = (20f64.to_radians().tan(), p / 4.0);
        let mut l = vec![(0.0, -m * 1.25)];
        for i in 0..n { let c = p * (i as f64 + 0.5); l.extend([(c - half - 1.25 * m * t, -1.25 * m), (c - half + m * t, m), (c + half - m * t, m), (c + half + 1.25 * m * t, -1.25 * m)]); }
        let long = p * n as f64;
        l.extend([(long, -m * 1.25), (long, -m * 5.0), (0.0, -m * 5.0)]);
        item(format!("rack_{}x{n}", tag(m)), format!("랙 모듈 {m}, 이 {n}개"), format!("Rack module {m}, {n} teeth"), poly("G", &l) + &format!("/.L {},0 {},0", -m, r3(long + m)))
    });
    // The teeth of an inner gear are the spaces of an outer one.
    let inner = [(1.0, 40), (1.0, 60), (1.5, 40), (1.5, 60), (2.0, 36), (2.0, 48), (2.0, 60), (3.0, 36), (3.0, 48), (4.0, 36)].map(|(m, z): (f64, usize)| {
        let r = m * z as f64 / 2.0;
        let a = 360.0 / z as f64;
        let l: Vec<(f64, f64)> = (0..z).flat_map(|i| { let c = a * i as f64; [(r + 1.25 * m, c - a * 0.33), (r - m, c - a * 0.67 + a * 0.29), (r - m, c - a * 0.67 + a * 0.05), (r + 1.25 * m, c - a * 0.67)].map(|(r, q)| polar(r, -q)) }).collect();
        item(format!("ringgear_{}x{z}", tag(m)), format!("내접 기어 모듈 {m}, 잇수 {z}"), format!("Internal gear module {m}, {z} teeth"), format!("{}/C 0,0 {}/.C 0,0 {r}{}", poly("G", &l), r + 5.0 * m, cross(r + 7.0 * m)))
    });
    let ratchets = [(40.0, 12), (40.0, 16), (60.0, 12), (60.0, 20), (80.0, 16), (80.0, 24), (100.0, 20), (100.0, 30), (120.0, 24), (150.0, 30)].map(|(d, z): (f64, usize)| {
        let r = d / 2.0;
        let deep = d * 1.9 / z as f64;
        let l: Vec<(f64, f64)> = (0..z).flat_map(|i| { let a = 360.0 * i as f64 / z as f64; [polar(r, a), polar(r - deep, a)] }).collect();
        item(format!("ratchet_{d}x{z}"), format!("래칫 휠 {d}, 이 {z}개"), format!("Ratchet wheel {d}, {z} teeth"), poly("G", &l) + &hole(bore(d * 0.3)) + &cross(r3(r * 1.12)))
    });
    let bevel = [(2.0, 20.0, 20.0), (2.0, 20.0, 30.0), (2.0, 20.0, 40.0), (2.5, 20.0, 20.0), (3.0, 20.0, 20.0), (3.0, 20.0, 30.0), (3.0, 20.0, 40.0), (4.0, 20.0, 20.0)].map(|(m, z, w): (f64, f64, f64)| {
        // The wheel with `w` teeth, meeting at x = 0, its axis along x.
        let (r, cone) = (m * w / 2.0, (w / z).atan());
        let far = r / cone.sin();
        let face = far * 0.3;
        let at = |along: f64, across: f64| (along * cone.cos() - across * cone.sin(), along * cone.sin() + across * cone.cos());
        let k = (far - face) / far;
        let (tip, foot, tip2, foot2) = (at(far, m), at(far, -1.2 * m), at(far - face, m * k), at(far - face, -1.2 * m * k));
        let b = bore(r * 0.6) / 2.0;
        let back = foot.0 + m * 5.0;
        let hub = (b * 1.7).min(foot.1 * 0.9);
        let body = [foot, foot2, (foot2.0, b), (back, b), (back, hub), (foot.0 + m, hub)];
        item(format!("bevel_{}x{w}_{z}", tag(m)), format!("베벨 기어 단면 모듈 {m}, 잇수 {w} (상대 {z})"), format!("Bevel gear section, module {m}, {w} teeth (mate {z})"), both(&format!("{}/{}/.L 0,0 {},{}", cut(m * 0.4, &body), poly("G", &[foot, tip, tip2, foot2]), r3(far * 1.06 * cone.cos()), r3(far * 1.06 * cone.sin()))) + &axis(0.0, back + m * 3.0))
    });
    let worm = [(1.0, 16.0), (1.5, 20.0), (2.0, 22.4), (2.5, 28.0), (3.0, 35.5), (4.0, 40.0), (5.0, 50.0), (6.0, 63.0)].map(|(m, d): (f64, f64)| {
        let p = m * std::f64::consts::PI;
        let n = 6;
        let (r, w) = (d / 2.0, p * n as f64);
        let edge = |up: f64, shift: f64| -> Vec<(f64, f64)> { let mut l = vec![(0.0, up * (r - 1.2 * m))]; for i in 0..n { let c = p * (i as f64 + 0.5 + shift); l.extend([(c - p * 0.36, up * (r - 1.2 * m)), (c - p * 0.14, up * (r + m)), (c + p * 0.14, up * (r + m)), (c + p * 0.36, up * (r - 1.2 * m))]); } l.push((w, up * (r - 1.2 * m))); l };
        let slants: String = (0..n - 1).flat_map(|i| [-0.14, 0.14].map(|k| { let c = p * (i as f64 + 0.5 + k); format!("/L {},{} {},{}", r3(c + p * 0.25), r3(r + m), r3(c + p * 0.5 + p * 0.25), r3(-r - m)) })).collect();
        let s = r3(r * 0.55);
        item(format!("worm_{}", tag(m)), format!("웜 모듈 {m}, 피치원 {d}"), format!("Worm module {m}, pitch circle {d}"), format!("{}/{}{slants}/L 0,-{e} 0,{e}/L {w},-{e} {w},{e}/L 0,{s} -{x},{s} -{x},-{s} 0,-{s}/L {w},{s} {y},{s} {y},-{s} {w},-{s}{}", poly("L", &edge(1.0, 0.25)), poly("L", &edge(-1.0, -0.25)), axis(-w * 0.45, w * 1.45), e = r3(r - 1.2 * m), w = r3(w), x = r3(w * 0.35), y = r3(w * 1.35)))
    });
    Group { id: "gears", field: "machine", ko: "기어", en: "Gears", sets: vec![set("평기어", "Spur gears", spur), set("평기어 단면", "Spur gear sections", sections), set("랙", "Racks", racks), set("내접 기어", "Internal gears", inner), set("래칫 휠", "Ratchet wheels", ratchets), set("베벨 기어", "Bevel gears", bevel), set("웜", "Worms", worm)] }
}

fn pulleys() -> Group {
    // Type, pitch width of a groove, spacing, edge, depth below and above the pitch line.
    let types = [("A", 8.7, 15.0, 10.0, 8.0, 4.5), ("B", 11.5, 19.0, 12.5, 9.5, 5.5)];
    let v = types.into_iter().flat_map(|t| [75.0f64, 90.0, 100.0, 125.0, 150.0, 200.0].into_iter().flat_map(move |d| [1usize, 2, 3].map(|n| (t, if t.0 == "B" { d + 50.0 } else { d }, n)))).map(|((name, w, e, f, deep, up), d, n)| {
        let (r, t) = (d / 2.0, 17f64.to_radians().tan());
        let width = 2.0 * f + e * (n as f64 - 1.0);
        let b = bore((d * 0.28).min(50.0)) / 2.0;
        let mut l = vec![(0.0, b), (0.0, r + up)];
        for i in 0..n { let c = f + e * i as f64; l.extend([(c - w / 2.0 - up * t, r + up), (c - w / 2.0 + deep * t, r - deep), (c + w / 2.0 - deep * t, r - deep), (c + w / 2.0 + up * t, r + up)]); }
        l.extend([(width, r + up), (width, b)]);
        item(format!("vpulley_{}{d}x{n}", name.to_lowercase()), format!("V 벨트 풀리 {name}형 {d}, 홈 {n}줄"), format!("V-belt pulley {name} {d}, {n} grooves"), both(&format!("{}/.L -3,{r} {},{r}", cut(1.5, &l), width + 3.0)) + &axis(-8.0, width + 8.0))
    });
    // Pitch, tooth height, width of a space at the top.
    let timing = [(5.0, 1.9, 1.8), (10.0, 3.4, 3.5)].into_iter().flat_map(|t: (f64, f64, f64)| [10, 12, 15, 18, 20, 24, 30, 36, 40, 48].map(|z| (t, z))).map(|((p, h, s), z)| {
        let r = p * z as f64 / TAU;
        let ro = r - p * 0.1;
        let a = 360.0 / z as f64;
        let half = (s / 2.0 / ro).to_degrees();
        let l: Vec<(f64, f64)> = (0..z).flat_map(|i| { let c = a * i as f64; [polar(ro, c - half * 1.25), polar(ro - h, c - half), polar(ro - h, c + half), polar(ro, c + half * 1.25), polar(ro, c + a / 2.0)] }).collect();
        item(format!("timing_t{p}x{z}"), format!("타이밍 벨트 풀리 T{p}, 이 {z}개"), format!("Timing pulley T{p}, {z} teeth"), format!("{}/C 0,0 {}/C 0,0 {}{}", poly("G", &l), r3(ro + p * 0.35), bore((ro - h) * 0.8) / 2.0, cross(r3(ro + p * 0.9))))
    });
    let chain: [(&str, f64, f64); 5] = [("35", 9.525, 5.08), ("40", 12.7, 7.92), ("50", 15.875, 10.16), ("60", 19.05, 11.91), ("80", 25.4, 15.88)];
    let sprockets = chain.iter().flat_map(|c| [11, 13, 15, 17, 19, 21, 25, 30, 40].map(|z| (c, z))).map(|((n, p, d), z)| {
        let half = std::f64::consts::PI / z as f64;
        let (r, seat) = (p / (2.0 * half.sin()), d * 0.505);
        let tip = p * (0.54 + 1.0 / half.tan()) / 2.0;
        let l: Vec<(f64, f64)> = (0..z).flat_map(|i| {
            let a = 360.0 * i as f64 / z as f64;
            let c = polar(r, a);
            let mut q = arc(c, seat, a + 180.0 + 62.0, a + 180.0 - 62.0, 6);
            let mid = a + half.to_degrees();
            q.extend([polar(tip, mid - half.to_degrees() * 0.3), polar(tip, mid + half.to_degrees() * 0.3)]);
            q
        }).collect();
        item(format!("sprocket_{n}x{z}"), format!("스프로킷 {n}번, 잇수 {z}"), format!("Sprocket no. {n}, {z} teeth"), format!("{}/.C 0,0 {}{}{}", poly("G", &l), r3(r), hole(bore((r * 0.55).min(50.0))), cross(r3(tip * 1.1))))
    });
    let links = chain.iter().map(|(n, p, d)| {
        let h = p * 0.46;
        let one = |x: f64, k: f64| { let r = h * k; format!("L {x},{r} {},{r}/L {x},-{r} {},-{r}/A {x},0 {r} 90 270/A {},0 {r} 270 90", x + p, x + p, x + p, r = r3(r)) };
        let rolls: String = (0..4).map(|i| format!("/C {},0 {}/C {},0 {}", r3(p * i as f64), d / 2.0, r3(p * i as f64), r3(d * 0.3))).collect();
        item(format!("chain_{n}"), format!("롤러 체인 {n}번 (피치 {p})"), format!("Roller chain no. {n} (pitch {p})"), format!("{}/{}/{}{rolls}{}", one(0.0, 1.0), one(*p, 0.86), one(2.0 * p, 1.0), axis(-p * 0.8, p * 3.8)))
    });
    let belts = [("M", 10.0, 5.5), ("A", 12.5, 9.0), ("B", 16.5, 11.0), ("C", 22.0, 14.0), ("D", 31.5, 19.0), ("E", 38.0, 25.5)].map(|(n, w, h): (&str, f64, f64)| { let t = h * 20f64.to_radians().tan(); item(format!("vbelt_{}", n.to_lowercase()), format!("V 벨트 단면 {n}형"), format!("V-belt section {n}"), cut(h * 0.08, &[(-w / 2.0, 0.0), (w / 2.0, 0.0), (w / 2.0 - t, -h), (t - w / 2.0, -h)]) + &format!("/~L {},{} {},{}", r3(-w / 2.0 + t * 0.3), r3(-h * 0.3), r3(w / 2.0 - t * 0.3), r3(-h * 0.3))) });
    Group { id: "pulleys", field: "machine", ko: "풀리, 스프로킷, 체인", en: "Pulleys, sprockets and chains", sets: vec![set("V 벨트 풀리", "V-belt pulleys", v), set("타이밍 벨트 풀리", "Timing pulleys", timing), set("스프로킷", "Sprockets", sprockets), set("롤러 체인", "Roller chains", links), set("V 벨트", "V-belts", belts)] }
}

/// Turns of wire seen from the side, from y = 0; they rise by `p` a turn.
fn coils(w: f64, d: f64, p: f64, n: usize) -> String {
    let (r, q) = (d / 2.0, w / 2.0);
    (0..n).map(|i| {
        let (y0, y1) = (p * i as f64 + q, p * (i as f64 + 0.5) + q);
        let a = ((y1 - y0) / d).atan();
        let (nx, ny) = (-q * a.sin(), q * a.cos());
        let g = a.to_degrees();
        let back = if i + 1 < n { let y2 = y0 + p; format!("/~L {},{} {},{}/~L {},{} {},{}", r3(r + nx), r3(y1 + ny), r3(-r + nx * 0.4), r3(y2 + ny * 0.4), r3(r - nx), r3(y1 - ny + q * 0.6), r3(-r), r3(y2 - q)) } else { String::new() };
        format!("/L {},{} {},{}/L {},{} {},{}/A -{r},{} {q} {} {}/A {r},{} {q} {} {}{back}", r3(-r + nx), r3(y0 + ny), r3(r + nx), r3(y1 + ny), r3(-r - nx), r3(y0 - ny), r3(r - nx), r3(y1 - ny), r3(y0), r3(g + 90.0), r3(g + 270.0), r3(y1), r3(g - 90.0), r3(g + 90.0))
    }).collect()
}
fn springs() -> Group {
    // Wire, mean diameter.
    let wires = [(0.5, 5.0), (0.8, 7.0), (1.0, 9.0), (1.2, 10.0), (1.6, 14.0), (2.0, 18.0), (2.5, 22.0), (3.0, 27.0), (4.0, 32.0), (5.0, 45.0)];
    let press = wires.into_iter().flat_map(|w| [6, 10, 14].map(|n| (w, n))).map(|((w, d), n): ((f64, f64), usize)| { let p = d * 0.32; let l = r3(p * (n as f64 - 0.5) + w); item(format!("spring_{}x{d}x{n}", tag(w)), format!("압축 스프링 선 {w}, 지름 {}, 길이 {}", d + w, l.round()), format!("Compression spring wire {w}, diameter {}, length {}", d + w, l.round()), format!("{}/.L 0,-{w} 0,{}", &coils(w, d, p, n)[1..], l + w)) });
    let pull = wires.into_iter().flat_map(|w| [8, 16].map(|n| (w, n))).map(|((w, d), n): ((f64, f64), usize)| {
        let l = r3(w * (n as f64 + 0.5));
        let (r, q) = (r3(d / 2.0 - w / 2.0), r3(d / 2.0 + w / 2.0));
        item(format!("tension_{}x{d}x{n}", tag(w)), format!("인장 스프링 선 {w}, 지름 {}, 길이 {}", d + w, r3(l + 2.0 * d + w).round()), format!("Extension spring wire {w}, diameter {}, length {}", d + w, r3(l + 2.0 * d + w).round()), format!("{}/A 0,{t} {r} 300 200/A 0,{t} {q} 300 200/A 0,-{b} {r} 120 20/A 0,-{b} {q} 120 20/.L 0,-{} 0,{}", &coils(w, d, w, n)[1..], d * 1.5, r3(l + d * 1.5), t = r3(l + d / 2.0), b = r3(d / 2.0)))
    });
    let twist = wires.map(|(w, d): (f64, f64)| { let (r, q) = (r3((d - w) / 2.0), r3((d + w) / 2.0)); let l = r3(d * 1.6); item(format!("torsion_{}x{d}", tag(w)), format!("비틀림 스프링 선 {w}, 지름 {}", d + w), format!("Torsion spring wire {w}, diameter {}", d + w), format!("C 0,0 {r}/A 0,0 {q} 90 0/L 0,{q} {l},{q} {l},{r} 0,{r}/L {q},0 {q},-{l} {r},-{l} {r},0{}", cross(r3(d * 0.75)))) });
    let discs: [(f64, f64, f64, f64); 9] = [(8.0, 4.2, 0.4, 0.6), (10.0, 5.2, 0.5, 0.75), (12.5, 6.2, 0.7, 1.0), (16.0, 8.2, 0.9, 1.25), (20.0, 10.2, 1.1, 1.55), (25.0, 12.2, 1.5, 2.05), (31.5, 16.3, 1.75, 2.45), (40.0, 20.4, 2.25, 3.15), (50.0, 25.4, 3.0, 4.1)];
    let disc = discs.iter().flat_map(|(o, i, t, h)| [item(format!("disc_{}", tag(*o)), format!("접시 스프링 단면 {o} × {i} × {t}"), format!("Disc spring section {o} × {i} × {t}"), { let up = h - t; let one = cut(t * 0.25, &[(i / 2.0, up), (o / 2.0, 0.0), (o / 2.0, *t), (i / 2.0, up + t)]); format!("{one}/@ 0,0 0 -1/{one}/@/L -{x},{} {x},{}/L -{x},{} {x},{}/.L 0,-{h} 0,{}", r3(up), r3(up), h, h, r3(2.0 * h), x = i / 2.0) }), item(format!("disctop_{}", tag(*o)), format!("접시 스프링 {o} (위에서)"), format!("Disc spring {o} from above"), format!("C 0,0 {}/C 0,0 {}{}", o / 2.0, i / 2.0, cross(r3(o * 0.6))))]);
    let rings: Vec<(String, f64, f64)> = [(1.9, &[("3", 2.8), ("4", 3.8), ("5", 4.8), ("6", 5.8), ("7", 6.8), ("8", 7.8), ("9", 8.8), ("10", 9.8)][..]), (2.4, &[("10A", 9.8), ("11", 10.8), ("12", 11.8), ("14", 13.8), ("15", 14.8), ("16", 15.8), ("18", 17.8), ("20", 19.8), ("21", 20.8), ("22", 21.8)][..]), (3.5, &[("22A", 21.7), ("24", 23.7), ("25", 24.7), ("26", 25.7), ("28", 27.7), ("30", 29.7), ("32", 31.7), ("34", 33.7), ("35", 34.7), ("36", 35.7), ("38", 37.7), ("40", 39.7), ("42", 41.7), ("44", 43.7), ("45", 44.7), ("46", 45.7), ("48", 47.7), ("50", 49.7)][..])].into_iter().flat_map(|(w, l)| l.iter().map(move |(n, d)| (n.to_string(), *d, w))).collect();
    let oring = rings.into_iter().map(|(n, d, w)| item(format!("oring_p{}", n.to_lowercase()), format!("O링 P{n} (안지름 {d}, 굵기 {w})"), format!("O-ring P{n} (inside {d}, thickness {w})"), format!("C 0,0 {}/C 0,0 {}{}", d / 2.0, r3(d / 2.0 + w), cross(r3(d / 2.0 + w * 1.8)))));
    let seals = [(10.0, 22.0, 7.0), (15.0, 30.0, 7.0), (17.0, 35.0, 7.0), (20.0, 35.0, 7.0), (25.0, 40.0, 7.0), (30.0, 45.0, 8.0), (35.0, 52.0, 8.0), (40.0, 62.0, 8.0), (45.0, 62.0, 8.0), (50.0, 72.0, 8.0), (60.0, 80.0, 8.0)].map(|(d, o, b): (f64, f64, f64)| {
        let (ri, ro) = (d / 2.0, o / 2.0);
        let h = ro - ri;
        item(format!("oilseal_{d}x{o}"), format!("오일 실 단면 {d} × {o} × {b}"), format!("Oil seal section {d} × {o} × {b}"), both(&format!("{}/C {},{} {}", cut(h * 0.06, &[(0.0, ro), (b, ro), (b, ro - h * 0.2), (b * 0.25, ro - h * 0.2), (b * 0.25, ri + h * 0.45), (b * 0.6, ri + h * 0.3), (b * 0.85, ri + h * 0.32), (b * 0.7, ri), (b * 0.45, ri + h * 0.14), (0.0, ri + h * 0.3)]), r3(b * 0.74), r3(ri + h * 0.42), r3(h * 0.07))) + &axis(-b * 0.4, b * 1.4))
    });
    let old = list(&[("spring", "압축 스프링 (간략)", "Compression spring, simple", "L 0,0 20,0 0,4 20,8 0,12 20,16 0,20 20,24 0,28 20,32 0,36 20,36")]);
    Group { id: "springs", field: "machine", ko: "스프링, O링, 실", en: "Springs, O-rings and seals", sets: vec![set("압축 스프링", "Compression springs", press.chain(old)), set("인장 스프링", "Extension springs", pull), set("비틀림 스프링", "Torsion springs", twist), set("접시 스프링", "Disc springs", disc), set("O링", "O-rings", oring), set("오일 실", "Oil seals", seals)] }
}

pub fn groups() -> Vec<Group> {
    vec![bearings(), gears(), pulleys(), springs()]
}
