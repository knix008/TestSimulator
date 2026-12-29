//! Rolled and formed sections, bars and tubes; holes, slots and other machined features.
use super::*;

/// The outline of a section as a polyline whose corners may be round: x, y, radius.
fn round(l: &[(f64, f64, f64)]) -> Vec<(f64, f64)> {
    let n = l.len();
    let mut out = vec![];
    for i in 0..n {
        let (p, q, s) = (l[(i + n - 1) % n], l[i], l[(i + 1) % n]);
        if q.2 <= 0.0 { out.push((q.0, q.1)); continue; }
        let u = |a: (f64, f64, f64)| { let (x, y) = (a.0 - q.0, a.1 - q.1); let k = x.hypot(y); (x / k, y / k) };
        let (a, b) = (u(p), u(s));
        let half = ((a.0 * b.0 + a.1 * b.1).clamp(-1.0, 1.0).acos()) / 2.0;
        let t = q.2 / half.tan();
        let (m, k) = ((a.0 + b.0, a.1 + b.1), q.2 / half.sin());
        let len = m.0.hypot(m.1);
        let c = (q.0 + m.0 / len * k, q.1 + m.1 / len * k);
        let (from, to) = ((q.1 + a.1 * t - c.1).atan2(q.0 + a.0 * t - c.0), (q.1 + b.1 * t - c.1).atan2(q.0 + b.0 * t - c.0));
        let turn = (to - from + 3.0 * std::f64::consts::PI).rem_euclid(TAU) - std::f64::consts::PI;
        for j in 0..=6 { let g = from + turn * j as f64 / 6.0; out.push((c.0 + q.2 * g.cos(), c.1 + q.2 * g.sin())); }
    }
    out
}
fn poly(kind: &str, l: &[(f64, f64)]) -> String {
    l.iter().fold(kind.to_string(), |s, p| format!("{s} {},{}", r3(p.0), r3(p.1)))
}
fn section(l: &[(f64, f64, f64)]) -> String {
    poly("G", &round(l))
}
/// Both halves of an outline that is alike left and right: the right half from the bottom up.
fn twin(l: &[(f64, f64, f64)]) -> Vec<(f64, f64, f64)> {
    l.iter().copied().chain(l.iter().rev().filter(|p| p.0 != 0.0).map(|p| (-p.0, p.1, p.2))).collect()
}
fn frame(w: f64, h: f64, t: f64) -> String {
    let (a, b, r) = (w / 2.0, h / 2.0, r3(t * 1.5));
    format!("B -{a},-{b} {a},{b} {r}/B -{},-{} {},{} {}{}", a - t, b - t, a - t, b - t, r3((r - t).max(0.2)), cross(r3(a.max(b) + t * 2.0)))
}

fn steel() -> Group {
    let h = [(100.0, 50.0, 5.0, 7.0, 8.0), (100.0, 100.0, 6.0, 8.0, 8.0), (125.0, 60.0, 6.0, 8.0, 8.0), (125.0, 125.0, 6.5, 9.0, 8.0), (150.0, 75.0, 5.0, 7.0, 8.0), (148.0, 100.0, 6.0, 9.0, 8.0), (150.0, 150.0, 7.0, 10.0, 8.0), (175.0, 90.0, 5.0, 8.0, 8.0), (175.0, 175.0, 7.5, 11.0, 13.0), (200.0, 100.0, 5.5, 8.0, 8.0), (194.0, 150.0, 6.0, 9.0, 8.0), (200.0, 200.0, 8.0, 12.0, 13.0), (250.0, 125.0, 6.0, 9.0, 8.0), (244.0, 175.0, 7.0, 11.0, 13.0), (250.0, 250.0, 9.0, 14.0, 13.0), (300.0, 150.0, 6.5, 9.0, 13.0), (294.0, 200.0, 8.0, 12.0, 13.0), (300.0, 300.0, 10.0, 15.0, 13.0), (350.0, 175.0, 7.0, 11.0, 13.0), (350.0, 350.0, 12.0, 19.0, 13.0), (400.0, 200.0, 8.0, 13.0, 13.0), (400.0, 400.0, 13.0, 21.0, 22.0), (500.0, 200.0, 10.0, 16.0, 13.0), (600.0, 200.0, 11.0, 17.0, 13.0)].map(|(h, b, t, f, r): (f64, f64, f64, f64, f64)| {
        let (y, x, w) = (h / 2.0, b / 2.0, t / 2.0);
        item(format!("h_{h}x{b}"), format!("H형강 {h}×{b}×{t}×{f}"), format!("H section {h}×{b}×{t}×{f}"), section(&twin(&[(x, -y, 0.0), (x, f - y, 0.0), (w, f - y, r), (w, y - f, r), (x, y - f, 0.0), (x, y, 0.0)])) + &cross(r3(y * 1.12)))
    });
    let i = [(100.0, 75.0, 5.0, 8.0), (125.0, 75.0, 5.5, 9.5), (150.0, 75.0, 5.5, 9.5), (180.0, 100.0, 6.0, 10.0), (200.0, 100.0, 7.0, 10.0), (250.0, 125.0, 7.5, 12.5), (300.0, 150.0, 8.0, 13.0)].map(|(h, b, t, f): (f64, f64, f64, f64)| {
        let (y, x, w) = (h / 2.0, b / 2.0, t / 2.0);
        let s = 0.14 * (x - w) / 2.0;
        item(format!("i_{h}x{b}"), format!("I형강 {h}×{b}×{t}×{f}"), format!("I section {h}×{b}×{t}×{f}"), section(&twin(&[(x, -y, 0.0), (x, f - s - y, r3(f * 0.4)), (w, f + s - y, f), (w, y - f - s, f), (x, y - f + s, r3(f * 0.4)), (x, y, 0.0)])) + &cross(r3(y * 1.12)))
    });
    let c = [(75.0, 40.0, 5.0, 7.0), (100.0, 50.0, 5.0, 7.5), (125.0, 65.0, 6.0, 8.0), (150.0, 75.0, 6.5, 10.0), (200.0, 80.0, 7.5, 11.0), (200.0, 90.0, 8.0, 13.5), (250.0, 90.0, 9.0, 13.0), (300.0, 90.0, 9.0, 13.0), (380.0, 100.0, 10.5, 16.0)].map(|(h, b, t, f): (f64, f64, f64, f64)| {
        let y = h / 2.0;
        let s = 0.0875 * (b - t) / 2.0;
        item(format!("c_{h}x{b}"), format!("ㄷ형강 {h}×{b}×{t}×{f}"), format!("Channel {h}×{b}×{t}×{f}"), section(&[(0.0, -y, 0.0), (b, -y, 0.0), (b, f - s - y, r3(f * 0.5)), (t, f + s - y, f), (t, y - f - s, f), (b, y - f + s, r3(f * 0.5)), (b, y, 0.0), (0.0, y, 0.0)]) + &format!("/.L -{k},0 {},0", b + h * 0.06, k = h * 0.06))
    });
    let angle = |a: f64, b: f64, t: f64| item(format!("l_{a}x{b}x{t}"), format!("ㄱ형강 {a}×{b}×{t}"), format!("Angle {a}×{b}×{t}"), section(&[(0.0, 0.0, 0.0), (b, 0.0, 0.0), (b, t, r3(t * 0.6)), (t, t, r3(t * 1.1)), (t, a, r3(t * 0.6)), (0.0, a, 0.0)]));
    let equal = [(25.0, 3.0), (30.0, 3.0), (40.0, 3.0), (40.0, 5.0), (45.0, 4.0), (50.0, 4.0), (50.0, 5.0), (50.0, 6.0), (60.0, 4.0), (60.0, 5.0), (65.0, 6.0), (65.0, 8.0), (70.0, 6.0), (75.0, 6.0), (75.0, 9.0), (80.0, 6.0), (90.0, 7.0), (90.0, 10.0), (100.0, 7.0), (100.0, 10.0), (100.0, 13.0), (130.0, 9.0), (130.0, 12.0), (150.0, 12.0), (150.0, 15.0), (200.0, 20.0)].map(|(a, t)| angle(a, a, t));
    let unequal = [(90.0, 75.0, 9.0), (100.0, 75.0, 7.0), (100.0, 75.0, 10.0), (125.0, 75.0, 7.0), (125.0, 90.0, 10.0), (150.0, 90.0, 9.0), (150.0, 100.0, 12.0)].map(|(a, b, t)| angle(a, b, t));
    let lip = [(60.0, 30.0, 10.0, 2.3), (75.0, 45.0, 15.0, 2.3), (100.0, 50.0, 20.0, 2.3), (100.0, 50.0, 20.0, 3.2), (125.0, 50.0, 20.0, 3.2), (150.0, 50.0, 20.0, 3.2), (150.0, 65.0, 20.0, 3.2), (150.0, 75.0, 20.0, 3.2), (200.0, 75.0, 20.0, 3.2)].map(|(h, b, l, t): (f64, f64, f64, f64)| {
        let (y, o, r) = (h / 2.0, r3(t * 2.0), t);
        item(format!("lipc_{h}x{b}x{}", tag(t)), format!("C형강 {h}×{b}×{l}×{t}"), format!("Lipped channel {h}×{b}×{l}×{t}"), section(&[(0.0, -y, o), (b, -y, o), (b, l - y, 0.0), (b - t, l - y, 0.0), (b - t, t - y, r), (t, t - y, r), (t, y - t, r), (b - t, y - t, r), (b - t, y - l, 0.0), (b, y - l, 0.0), (b, y, o), (0.0, y, o)]))
    });
    let square = [(20.0, 1.6), (25.0, 1.6), (30.0, 1.6), (40.0, 2.3), (50.0, 2.3), (50.0, 3.2), (60.0, 2.3), (75.0, 3.2), (100.0, 3.2), (100.0, 4.5), (125.0, 4.5), (150.0, 4.5), (150.0, 6.0), (200.0, 6.0)].map(|(a, t)| item(format!("sq_{a}x{}", tag(t)), format!("각관 {a}×{a}×{t}"), format!("Square tube {a}×{a}×{t}"), frame(a, a, t)));
    let oblong = [(50.0, 25.0, 1.6), (50.0, 30.0, 2.3), (60.0, 30.0, 2.3), (75.0, 45.0, 2.3), (100.0, 50.0, 3.2), (125.0, 75.0, 3.2), (150.0, 100.0, 4.5), (200.0, 100.0, 4.5)].map(|(a, b, t)| item(format!("rect_{a}x{b}"), format!("직사각관 {a}×{b}×{t}"), format!("Rectangular tube {a}×{b}×{t}"), frame(b, a, t)));
    let pipes = piping::PIPES.iter().map(|(n, o, t)| item(format!("pipe_{}", n.to_lowercase()), format!("강관 단면 {n} ({o}×{t})"), format!("Pipe section {n} ({o}×{t})"), format!("C 0,0 {}/C 0,0 {}{}", o / 2.0, r3(o / 2.0 - t), cross(r3(o * 0.6)))));
    let bars = [10.0, 16.0, 20.0, 25.0, 30.0, 40.0, 50.0, 60.0].into_iter().map(|d: f64| { let (r, y) = (d / 2.0, |a: f64| polar(d / 2.0, a)); let l: String = (0..24).map(|i| { let q = y(15.0 * i as f64); format!(" {},{}", q.0, q.1) }).collect(); item(format!("bar_{d}"), format!("환봉 단면 {d}"), format!("Round bar {d}"), format!("C 0,0 {r}/H {}{l}{}", r3(d * 0.03), cross(r3(d * 0.6)))) });
    let flats = [(25.0, 6.0), (32.0, 6.0), (38.0, 6.0), (50.0, 6.0), (50.0, 9.0), (65.0, 9.0), (75.0, 9.0), (100.0, 9.0), (100.0, 12.0), (150.0, 12.0)].map(|(w, t): (f64, f64)| item(format!("flat_{w}x{t}"), format!("평강 단면 {w}×{t}"), format!("Flat bar {w}×{t}"), format!("R 0,0 {w},{t}/H {} 0,0 {w},0 {w},{t} 0,{t}", r3(t * 0.08))));
    // Aluminium frames: a cell with a groove on each side, again and again.
    let frames = [(20.0, 1, 1), (20.0, 1, 2), (20.0, 1, 3), (30.0, 1, 1), (30.0, 1, 2), (40.0, 1, 1), (40.0, 1, 2), (40.0, 2, 2)].map(|(a, nx, ny): (f64, usize, usize)| {
        let (w, h) = (a * nx as f64, a * ny as f64);
        let (slot, wide, lip, deep) = (a * 0.15, a * 0.29, a * 0.08, a * 0.3);
        let side = |n: usize, turn: usize| -> Vec<(f64, f64)> {
            let (long, half) = if turn % 2 == 0 { (w, h / 2.0) } else { (h, w / 2.0) };
            let mut l = vec![(-long / 2.0, -half)];
            for i in 0..n { let c = -long / 2.0 + a * (i as f64 + 0.5); l.extend([(c - slot, -half), (c - slot, lip - half), (c - wide, lip - half), (c - wide, deep * 0.55 - half), (c - slot, deep - half), (c + slot, deep - half), (c + wide, deep * 0.55 - half), (c + wide, lip - half), (c + slot, lip - half), (c + slot, -half)]); }
            l.into_iter().map(|p| match turn { 0 => p, 1 => (-p.1, p.0), 2 => (-p.0, -p.1), _ => (p.1, -p.0) }).collect()
        };
        let l: Vec<(f64, f64)> = [side(nx, 0), side(ny, 1), side(nx, 2), side(ny, 3)].concat();
        let bores: String = (0..nx).flat_map(|i| (0..ny).map(move |j| format!("/C {},{} {}", a * (i as f64 + 0.5) - w / 2.0, a * (j as f64 + 0.5) - h / 2.0, r3(a * 0.105)))).collect();
        item(format!("frame_{w}{h}"), format!("알루미늄 프로파일 {w}×{h}"), format!("Aluminium profile {w}×{h}"), poly("G", &l) + &bores)
    });
    Group { id: "steel", field: "machine", ko: "형강과 관 단면", en: "Steel sections and tubes", sets: vec![set("H형강과 I형강", "H and I sections", h.into_iter().chain(i)), set("ㄷ형강과 C형강", "Channels", c.into_iter().chain(lip)), set("ㄱ형강", "Angles", equal.into_iter().chain(unequal)), set("각관", "Square and rectangular tubes", square.into_iter().chain(oblong)), set("강관", "Pipes", pipes), set("환봉과 평강", "Bars", bars.chain(flats)), set("알루미늄 프로파일", "Aluminium profiles", frames)] }
}

/// Thread, drill for tapping, clearance hole, counterbore, its depth, countersink.
const TAPS: [(f64, f64, f64, f64, f64, f64); 10] = [(3.0, 2.5, 3.4, 6.5, 3.4, 6.7), (4.0, 3.3, 4.5, 8.0, 4.4, 9.0), (5.0, 4.2, 5.5, 9.5, 5.4, 11.2), (6.0, 5.0, 6.6, 11.0, 6.5, 13.4), (8.0, 6.8, 9.0, 14.0, 8.6, 17.9), (10.0, 8.5, 11.0, 17.5, 10.8, 22.4), (12.0, 10.2, 13.5, 20.0, 13.0, 26.9), (16.0, 14.0, 17.5, 26.0, 17.5, 33.6), (20.0, 17.5, 22.0, 33.0, 21.5, 40.3), (24.0, 21.0, 26.0, 39.0, 25.5, 48.0)];
fn features() -> Group {
    let tapped = TAPS.iter().flat_map(|(m, k, ..)| { let (r, q) = (m / 2.0, k / 2.0); let (a, b) = (m * 2.0, r3(m * 2.0 + m * 0.6)); [item(format!("tap_m{m}"), format!("탭 구멍 M{m} (위에서)"), format!("Tapped hole M{m} from above"), format!("C 0,0 {q}/~A 0,0 {r} 100 10{}", cross(r3(m * 0.8)))), item(format!("tapcut_m{m}"), format!("탭 막힌 구멍 M{m} 단면"), format!("Blind tapped hole M{m}, section"), format!("L -{q},0 -{q},-{b} 0,-{} {q},-{b} {q},0/L -{q},-{b} {q},-{b}/~L -{r},0 -{r},-{a}/~L {r},0 {r},-{a}/L -{r},-{a} {r},-{a}/.L 0,{m} 0,-{}", r3(b + q * 0.577), r3(b + m)))] });
    let clear = TAPS.iter().map(|(m, _, d, ..)| item(format!("hole_m{m}"), format!("볼트 구멍 M{m}용 (지름 {d})"), format!("Clearance hole for M{m} (diameter {d})"), format!("C 0,0 {}{}", d / 2.0, cross(r3(d * 0.75)))));
    let bored = TAPS.iter().flat_map(|(m, _, d, c, t, _)| [item(format!("cbore_m{m}"), format!("카운터보어 M{m} (위에서)"), format!("Counterbore M{m} from above"), format!("C 0,0 {}/C 0,0 {}{}", d / 2.0, c / 2.0, cross(r3(c * 0.65)))), item(format!("cborecut_m{m}"), format!("카운터보어 M{m} 단면"), format!("Counterbore M{m}, section"), format!("L -{a},0 -{a},-{t} -{b},-{t} -{b},-{l}/L {a},0 {a},-{t} {b},-{t} {b},-{l}/L -{a},-{t} {a},-{t}/.L 0,{b} 0,-{}", r3(m * 3.0 + d / 2.0), a = c / 2.0, b = d / 2.0, l = m * 3.0))]);
    let sunk = TAPS.iter().flat_map(|(m, _, d, _, _, c)| { let t = r3((c - d) / 2.0); [item(format!("csink_m{m}"), format!("카운터싱크 M{m} (위에서)"), format!("Countersink M{m} from above"), format!("C 0,0 {}/C 0,0 {}{}", d / 2.0, c / 2.0, cross(r3(c * 0.65)))), item(format!("csinkcut_m{m}"), format!("카운터싱크 M{m} 단면"), format!("Countersink M{m}, section"), format!("L -{a},0 -{b},-{t} -{b},-{l}/L {a},0 {b},-{t} {b},-{l}/L -{b},-{t} {b},-{t}/.L 0,{b} 0,-{}", r3(m * 2.0 + d / 2.0), a = c / 2.0, b = d / 2.0, l = m * 2.0))] });
    let slots = [(6.0, 20.0), (6.0, 30.0), (8.0, 25.0), (8.0, 40.0), (10.0, 30.0), (10.0, 50.0), (12.0, 40.0), (12.0, 60.0), (14.0, 50.0), (16.0, 60.0), (18.0, 70.0), (20.0, 80.0), (25.0, 100.0), (30.0, 120.0)].map(|(w, l): (f64, f64)| { let (r, x) = (w / 2.0, (l - w) / 2.0); item(format!("slot_{w}x{l}"), format!("장공 {w} × {l}"), format!("Slot {w} × {l}"), format!("L -{x},{r} {x},{r}/L -{x},-{r} {x},-{r}/A -{x},0 {r} 90 270/A {x},0 {r} 270 90/.L -{k},0 {k},0/.L -{x},-{w} -{x},{w}/.L {x},-{w} {x},{w}", k = l / 2.0 + r)) });
    let circles = [(3, 40.0, 5.5), (3, 60.0, 6.6), (3, 100.0, 9.0), (4, 40.0, 5.5), (4, 60.0, 6.6), (4, 80.0, 9.0), (4, 100.0, 9.0), (4, 120.0, 11.0), (4, 160.0, 13.5), (5, 100.0, 13.5), (5, 114.3, 13.5), (6, 60.0, 6.6), (6, 80.0, 9.0), (6, 100.0, 9.0), (6, 120.0, 11.0), (6, 160.0, 13.5), (8, 80.0, 6.6), (8, 100.0, 9.0), (8, 120.0, 11.0), (8, 160.0, 13.5), (8, 200.0, 17.5), (12, 160.0, 11.0), (12, 200.0, 13.5), (12, 250.0, 17.5)].map(|(n, p, d): (usize, f64, f64)| {
        let marks: String = (0..n).map(|i| { let a = 90.0 + 360.0 * i as f64 / n as f64; let (u, v) = (polar(p / 2.0 - d, a), polar(p / 2.0 + d, a)); format!("/.L {},{} {},{}", u.0, u.1, v.0, v.1) }).collect();
        item(format!("pcd_{n}x{}", tag(p)), format!("원주 구멍 {n}개, 피치원 {p}, 지름 {d}"), format!("{n} holes on a {p} circle, diameter {d}"), format!(".C 0,0 {}{}{marks}/.L -{d},0 {d},0/.L 0,-{d} 0,{d}", p / 2.0, holes(n, p / 2.0, d / 2.0, 90.0)))
    });
    let grids = [(20.0, 5.5), (30.0, 6.6), (40.0, 6.6), (50.0, 9.0), (60.0, 9.0), (80.0, 11.0), (100.0, 13.5), (150.0, 17.5)].map(|(p, d): (f64, f64)| { let h = p / 2.0; item(format!("grid_{p}"), format!("사각 배열 구멍 {p} × {p}, 지름 {d}"), format!("4 holes {p} × {p}, diameter {d}"), [(-h, -h), (h, -h), (h, h), (-h, h)].iter().map(|(x, y)| format!("C {x},{y} {}/.L {},{y} {},{y}/.L {x},{} {x},{}/", d / 2.0, x - d, x + d, y - d, y + d)).collect::<String>()) });
    // Centre holes, form A: pilot, mouth.
    let centres = [(1.0, 2.12), (1.6, 3.35), (2.0, 4.25), (2.5, 5.3), (3.15, 6.7), (4.0, 8.5), (5.0, 10.6), (6.3, 13.2)].map(|(d, o): (f64, f64)| { let (r, q) = (d / 2.0, o / 2.0); let a = r3((q - r) * 3f64.sqrt()); let l = r3(a + d * 1.0); item(format!("centre_{}", tag(d)), format!("센터 구멍 A형 {d} × {o}"), format!("Centre hole A {d} × {o}"), format!("L 0,{q} {a},{r} {l},{r} {},0 {l},-{r} {a},-{r} 0,-{q}/L {a},{r} {a},-{r}/L {l},{r} {l},-{r}/.L -{d},0 {},0", r3(l + r * 0.577), r3(l + d * 1.5))) });
    // Width of the slot, of the foot, its height, the whole depth.
    let tees = [(8.0, 14.5, 7.0, 15.0), (10.0, 16.0, 7.0, 17.0), (12.0, 19.0, 8.0, 20.0), (14.0, 23.0, 9.0, 23.0), (18.0, 30.0, 12.0, 30.0), (22.0, 37.0, 16.0, 38.0), (28.0, 46.0, 20.0, 48.0)].map(|(w, b, h, t): (f64, f64, f64, f64)| item(format!("tslot_{w}"), format!("T홈 {w}"), format!("T-slot {w}"), format!("L -{b},0 -{a},0 -{a},-{y} -{c},-{y} -{c},-{t} {c},-{t} {c},-{y} {a},-{y} {a},0 {b},0/.L 0,{a} 0,-{}", t + w / 2.0, a = w / 2.0, c = b / 2.0, y = t - h)));
    let tails = [(20.0, 5.0), (30.0, 8.0), (40.0, 10.0), (60.0, 15.0)].map(|(w, h): (f64, f64)| { let s = r3(h / 60f64.to_radians().tan()); item(format!("dovetail_{w}"), format!("더브테일 홈 {w}, 60°"), format!("Dovetail groove {w}, 60°"), format!("L -{w},0 -{a},0 -{b},-{h} {b},-{h} {a},0 {w},0/.L 0,{h} 0,-{}", h * 2.0, a = w / 2.0, b = w / 2.0 + s)) });
    Group { id: "features", field: "machine", ko: "구멍과 가공 형상", en: "Holes and machined features", sets: vec![set("탭 구멍", "Tapped holes", tapped), set("볼트 구멍", "Clearance holes", clear), set("카운터보어", "Counterbores", bored), set("카운터싱크", "Countersinks", sunk), set("장공", "Slots", slots), set("구멍 배열", "Hole patterns", circles.into_iter().chain(grids)), set("센터 구멍", "Centre holes", centres), set("T홈과 더브테일", "T-slots and dovetails", tees.into_iter().chain(tails))] }
}

pub fn groups() -> Vec<Group> {
    vec![steel(), features()]
}
