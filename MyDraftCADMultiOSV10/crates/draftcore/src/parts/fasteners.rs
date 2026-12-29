//! Bolts, screws, nuts, washers, pins, keys and rings by their standard sizes.
use super::*;

/// Size, pitch, across the flats and height of a hexagon head, height of a nut and of a thin one.
const HEX: [(f64, f64, f64, f64, f64, f64); 12] = [(3.0, 0.5, 5.5, 2.0, 2.4, 1.8), (4.0, 0.7, 7.0, 2.8, 3.2, 2.2), (5.0, 0.8, 8.0, 3.5, 4.7, 2.7), (6.0, 1.0, 10.0, 4.0, 5.2, 3.2), (8.0, 1.25, 13.0, 5.3, 6.8, 4.0), (10.0, 1.5, 16.0, 6.4, 8.4, 5.0), (12.0, 1.75, 18.0, 7.5, 10.8, 6.0), (16.0, 2.0, 24.0, 10.0, 14.8, 8.0), (20.0, 2.5, 30.0, 12.5, 18.0, 10.0), (24.0, 3.0, 36.0, 15.0, 21.5, 12.0), (30.0, 3.5, 46.0, 18.7, 25.6, 15.0), (36.0, 4.0, 55.0, 22.5, 31.0, 18.0)];
fn pitch(d: f64) -> f64 {
    HEX.iter().find(|h| h.0 == d).map_or(d * 0.17, |h| h.1)
}
/// A shank from x = 0 to `l`, threaded over the last `b`.
fn shank(d: f64, l: f64, b: f64) -> String {
    let (r, c) = (d / 2.0, r3(pitch(d) * 0.6));
    let core = r3(r - pitch(d) * 0.6134);
    let from = (l - b).max(0.0);
    let end = if from > 0.0 { format!("/L {from},{r} {from},-{r}") } else { String::new() };
    format!("L 0,{r} {x},{r} {l},{y} {l},-{y} {x},-{r} 0,-{r}/L {x},{r} {x},-{r}{end}/~L {from},{core} {l},{core}/~L {from},-{core} {l},-{core}/.L {},0 {},0", -d, l + d * 0.6, x = l - c, y = r3(r - c))
}
fn hex_side(s: f64, k: f64) -> String {
    let e = r3(s / 3f64.sqrt());
    format!("R -{k},-{e} 0,{e}/L -{k},{h} 0,{h}/L -{k},-{h} 0,-{h}/", h = r3(e / 2.0))
}
fn hex_top(s: f64) -> String {
    format!("K 0,0 {} 6 0/C 0,0 {}", r3(s / 3f64.sqrt()), r3(s * 0.475))
}
fn thread_in(d: f64) -> String {
    format!("/C 0,0 {}/~A 0,0 {} 100 10", r3(d / 2.0 - pitch(d) * 0.5413), d / 2.0)
}

fn bolts() -> Group {
    let lengths: [(f64, &[f64]); 11] = [(3.0, &[10.0, 16.0, 20.0]), (4.0, &[10.0, 16.0, 20.0, 30.0]), (5.0, &[12.0, 16.0, 20.0, 30.0, 40.0]), (6.0, &[16.0, 20.0, 25.0, 30.0, 40.0, 50.0, 60.0]), (8.0, &[20.0, 25.0, 30.0, 40.0, 50.0, 60.0, 80.0]), (10.0, &[25.0, 30.0, 40.0, 50.0, 60.0, 80.0, 100.0]), (12.0, &[30.0, 40.0, 50.0, 60.0, 80.0, 100.0]), (16.0, &[40.0, 50.0, 60.0, 80.0, 100.0, 120.0]), (20.0, &[50.0, 60.0, 80.0, 100.0, 120.0]), (24.0, &[60.0, 80.0, 100.0, 120.0]), (30.0, &[80.0, 100.0, 120.0])];
    let hex = |d: f64| HEX.into_iter().find(|h| h.0 == d).unwrap_or(HEX[4]);
    let side = lengths.iter().flat_map(|(d, l)| l.iter().map(move |l| (*d, *l))).map(|(d, l)| { let h = hex(d); item(format!("bolt_m{d}x{l}"), format!("육각 볼트 M{d} × {l}"), format!("Hexagon bolt M{d} × {l}"), hex_side(h.2, h.3) + &shank(d, l, 2.0 * d + 6.0)) });
    let top = HEX.iter().map(|h| item(format!("bolthead_m{}", h.0), format!("육각 볼트 머리 M{}", h.0), format!("Hexagon bolt head M{}", h.0), hex_top(h.2) + &cross(r3(h.2 * 0.72))));
    // Size, across the flats, flange, height.
    let flange: [(f64, f64, f64, f64); 7] = [(5.0, 8.0, 11.8, 5.4), (6.0, 10.0, 14.2, 6.6), (8.0, 13.0, 18.0, 8.1), (10.0, 15.0, 22.3, 9.2), (12.0, 16.0, 26.6, 11.5), (14.0, 18.0, 30.5, 12.8), (16.0, 21.0, 35.0, 14.4)];
    let flanged = flange.iter().map(|(d, s, dc, k)| { let c = r3(k * 0.22); let e = r3(s / 3f64.sqrt()); item(format!("flangebolt_m{d}"), format!("플랜지 볼트 M{d} × {}", d * 4.0), format!("Flange bolt M{d} × {}", d * 4.0), format!("R -{c},-{r} 0,{r}/L -{c},{e} -{k},{e} -{k},-{e} -{c},-{e}/L -{c},{h} -{k},{h}/L -{c},-{h} -{k},-{h}/", r = dc / 2.0, h = r3(e / 2.0)) + &shank(*d, d * 4.0, 2.0 * d + 6.0)) });
    let flanged_top = flange.iter().map(|(d, s, dc, _)| item(format!("flangebolthead_m{d}"), format!("플랜지 볼트 머리 M{d}"), format!("Flange bolt head M{d}"), format!("C 0,0 {}/", dc / 2.0) + &hex_top(*s) + &cross(r3(dc * 0.62))));
    let studs = [6.0f64, 8.0, 10.0, 12.0, 16.0, 20.0].into_iter().flat_map(|d| [6.0, 10.0].map(|k| (d, d * k))).map(|(d, l)| {
        let (r, c, core) = (d / 2.0, r3(pitch(d) * 0.6), r3(d / 2.0 - pitch(d) * 0.6134));
        let (a, b) = (d * 1.5, l - 2.0 * d - 6.0);
        let b = b.max(a + d);
        item(format!("stud_m{d}x{l}"), format!("스터드 볼트 M{d} × {l}"), format!("Stud M{d} × {l}"), format!("G 0,{y} {c},{r} {x},{r} {l},{y} {l},-{y} {x},-{r} {c},-{r} 0,-{y}/L {a},{r} {a},-{r}/L {b},{r} {b},-{r}/~L 0,{core} {a},{core}/~L 0,-{core} {a},-{core}/~L {b},{core} {l},{core}/~L {b},-{core} {l},-{core}/.L -{d},0 {},0", l + d, y = r3(r - c), x = l - c))
    });
    // Size, inner and outer diameter of the ring, its foot, thread length.
    let eyes = [(8.0, 20.0, 36.0, 20.0, 13.0), (10.0, 25.0, 45.0, 25.0, 17.0), (12.0, 30.0, 54.0, 30.0, 20.5), (16.0, 35.0, 63.0, 35.0, 27.0), (20.0, 40.0, 72.0, 40.0, 30.0), (24.0, 50.0, 90.0, 50.0, 36.0), (30.0, 60.0, 108.0, 65.0, 45.0), (36.0, 70.0, 126.0, 75.0, 54.0)].map(|(d, i, o, f, l): (f64, f64, f64, f64, f64)| {
        let y = o / 2.0 + f * 0.25;
        item(format!("eyebolt_m{d}"), format!("아이볼트 M{d}"), format!("Eye bolt M{d}"), format!("C 0,{y} {}/C 0,{y} {}/R -{h},0 {h},{t}/L -{r},0 -{r},-{l} {r},-{l} {r},0/~L -{core},0 -{core},-{l}/~L {core},0 {core},-{l}/.L 0,{} 0,{}", i / 2.0, o / 2.0, -l - 5.0, y + o / 2.0 + 5.0, h = f / 2.0, t = r3(f * 0.2), r = d / 2.0, core = r3(d / 2.0 - pitch(d) * 0.6134)))
    });
    // For pipes: bore, outside diameter, thread.
    let bows = [("15A", 21.7, 8.0), ("20A", 27.2, 8.0), ("25A", 34.0, 8.0), ("32A", 42.7, 10.0), ("40A", 48.6, 10.0), ("50A", 60.5, 10.0), ("65A", 76.3, 10.0), ("80A", 89.1, 12.0), ("100A", 114.3, 12.0), ("125A", 139.8, 12.0), ("150A", 165.2, 16.0)].map(|(n, o, d): (&str, f64, f64)| {
        let (r, k) = (o / 2.0 + 1.0, o / 2.0 + 1.0 + d);
        let l = r3(o * 0.6 + 30.0);
        item(format!("ubolt_{}", n.to_lowercase()), format!("U 볼트 {n}"), format!("U-bolt {n}"), format!("A 0,0 {r} 0 180/A 0,0 {k} 0 180/L -{r},0 -{r},-{l} -{k},-{l} -{k},0/L {r},0 {r},-{l} {k},-{l} {k},0/~L -{a},-{m} -{a},-{l}/~L {a},-{m} {a},-{l}/L -{r},-{m} -{k},-{m}/L {r},-{m} {k},-{m}{}", cross(k + 6.0), a = r3(r + d * 0.12), m = l - 25.0))
    });
    let anchors = [(10.0, 150.0), (12.0, 200.0), (16.0, 250.0), (16.0, 400.0), (20.0, 300.0), (20.0, 500.0), (24.0, 400.0), (24.0, 600.0), (30.0, 600.0), (36.0, 800.0)].map(|(d, l): (f64, f64)| {
        let r = d / 2.0;
        item(format!("anchor_m{d}x{l}"), format!("기초 앵커 볼트 M{d} × {l}"), format!("Anchor bolt M{d} × {l}"), format!("L -{r},0 -{r},-{l}/L {r},0 {r},-{l}/L -{r},0 {r},0/A {c},-{l} {o} 180 0/A {c},-{l} {i} 180 0/L {a},-{l} {b},-{l}/L -{r},-{t} {r},-{t}/~L -{k},0 -{k},-{t}/~L {k},0 {k},-{t}/.L 0,10 0,-{}", l + d * 2.5, c = d * 1.5, o = d * 2.0, i = d, a = d * 2.5, b = d * 3.5, t = d * 3.0, k = r3(r - pitch(d) * 0.6134)))
    });
    Group { id: "bolts", field: "machine", ko: "볼트", en: "Bolts", sets: vec![set("육각 볼트", "Hexagon bolts", side), set("육각 볼트 머리 (위에서)", "Hexagon heads from above", top.chain(list(&[("m8head", "볼트 머리 M8 (간략)", "Bolt head M8, simple", "G 7.506,0 3.753,6.5 -3.753,6.5 -7.506,0 -3.753,-6.5 3.753,-6.5/C 0,0 6"), ("m8side", "볼트 M8 × 40 (간략)", "Bolt M8 × 40, simple", "R -5.3,-7.506 0,7.506/L -5.3,3.753 0,3.753/L -5.3,-3.753 0,-3.753/L 0,4 39,4 40,3 40,-3 39,-4 0,-4/L 18,4 18,-4/L 18,3.4 39.4,3.4/L 18,-3.4 39.4,-3.4")]))), set("플랜지 볼트", "Flange bolts", flanged.chain(flanged_top)), set("스터드 볼트", "Studs", studs), set("아이볼트", "Eye bolts", eyes), set("U 볼트", "U-bolts", bows), set("앵커 볼트", "Anchor bolts", anchors)] }
}

fn screws() -> Group {
    // Size, head, height, key.
    let socket: [(f64, f64, f64, f64); 10] = [(3.0, 5.5, 3.0, 2.5), (4.0, 7.0, 4.0, 3.0), (5.0, 8.5, 5.0, 4.0), (6.0, 10.0, 6.0, 5.0), (8.0, 13.0, 8.0, 6.0), (10.0, 16.0, 10.0, 8.0), (12.0, 18.0, 12.0, 10.0), (16.0, 24.0, 16.0, 14.0), (20.0, 30.0, 20.0, 17.0), (24.0, 36.0, 24.0, 19.0)];
    let recess = |k: f64, s: f64, deep: f64| { let e = r3(s / 3f64.sqrt()); format!("-L -{k},{e} -{x},{e} -{x},-{e} -{k},-{e}/", x = r3(k - deep)) };
    let caps = socket.iter().flat_map(|s| [2.0, 3.0, 4.0, 5.0, 8.0].map(|n| (s, (s.0 * n / 5.0).round() * 5.0))).map(|((d, h, k, s), l)| item(format!("cap_m{d}x{l}"), format!("렌치 볼트 M{d} × {l}"), format!("Socket head screw M{d} × {l}"), format!("R -{k},-{r} 0,{r}/", r = h / 2.0) + &recess(*k, *s, k * 0.5) + &shank(*d, l, 2.0 * d + 12.0)));
    let mut seen = std::collections::BTreeSet::new();
    let caps: Vec<Item> = caps.filter(|i| seen.insert(i.id.clone())).collect();
    let top = |id: &str, ko: &str, en: &str, d: f64, h: f64, s: f64| item(format!("{id}_m{d}"), format!("{ko} M{d}"), format!("{en} M{d}"), format!("C 0,0 {}/K 0,0 {} 6 30{}", h / 2.0, r3(s / 3f64.sqrt()), cross(r3(h * 0.65))));
    let tops = socket.iter().map(|(d, h, _, s)| top("captop", "렌치 볼트 머리", "Socket head", *d, *h, *s));
    let flat: [(f64, f64, f64, f64); 7] = [(3.0, 6.0, 1.7, 2.0), (4.0, 8.0, 2.3, 2.5), (5.0, 10.0, 2.8, 3.0), (6.0, 12.0, 3.3, 4.0), (8.0, 16.0, 4.4, 5.0), (10.0, 20.0, 5.5, 6.0), (12.0, 24.0, 6.5, 8.0)];
    // Countersunk: the length counts from the top of the head.
    let sunk = flat.iter().flat_map(|f| [3.0, 5.0].map(|n| (f, f.0 * n))).map(|((d, h, k, s), l)| item(format!("flat_m{d}x{l}"), format!("접시머리 볼트 M{d} × {l}"), format!("Countersunk screw M{d} × {l}"), format!("G 0,{r} -{k},{h} -{k},-{h} 0,-{r}/", r = d / 2.0, h = h / 2.0) + &recess(*k, *s, k * 0.6) + &shank(*d, l - k, l - k)));
    let sunk_top = flat.iter().map(|(d, h, _, s)| top("flattop", "접시머리 (위에서)", "Countersunk head", *d, *h, *s));
    let button: [(f64, f64, f64, f64); 7] = [(3.0, 5.7, 1.65, 2.0), (4.0, 7.6, 2.2, 2.5), (5.0, 9.5, 2.75, 3.0), (6.0, 10.5, 3.3, 4.0), (8.0, 14.0, 4.4, 5.0), (10.0, 17.5, 5.5, 6.0), (12.0, 21.0, 6.6, 8.0)];
    let round = button.iter().flat_map(|f| [2.0, 4.0].map(|n| (f, f.0 * n))).map(|((d, h, k, s), l)| {
        let (a, b) = (h / 2.0, r3(h * 0.29));
        let y = a - b;
        item(format!("button_m{d}x{l}"), format!("둥근머리 볼트 M{d} × {l}"), format!("Button head screw M{d} × {l}"), format!("S -{k},{b} -{m},{n} 0,{a}/S -{k},-{b} -{m},-{n} 0,-{a}/L -{k},{b} -{k},-{b}/L 0,{a} 0,-{a}/", m = r3(k * 0.68), n = r3(b + y * 0.68)) + &recess(*k, *s, k * 0.6) + &shank(*d, l, l))
    });
    let round_top = button.iter().map(|(d, h, _, s)| top("buttontop", "둥근머리 (위에서)", "Button head", *d, *h, *s));
    let grub = [(3.0, 1.5), (4.0, 2.0), (5.0, 2.5), (6.0, 3.0), (8.0, 4.0), (10.0, 5.0), (12.0, 6.0)].into_iter().flat_map(|(d, s): (f64, f64)| [1.0, 2.0].map(|n| (d, s, d * n))).map(|(d, s, l)| {
        let (r, c, e) = (d / 2.0, r3(pitch(d) * 0.6), r3(s / 3f64.sqrt()));
        item(format!("grub_m{d}x{l}"), format!("멈춤 나사 M{d} × {l}"), format!("Set screw M{d} × {l}"), format!("G 0,{y} {c},{r} {x},{r} {l},{y} {l},-{y} {x},-{r} {c},-{r} 0,-{y}/-L 0,{e} {q},{e} {q},-{e} 0,-{e}/~L 0,{k} {l},{k}/~L 0,-{k} {l},-{k}/.L -{d},0 {},0", l + d, y = r3(r - c), x = l - c, q = r3(l * 0.45), k = r3(r - pitch(d) * 0.6134)))
    });
    // Pan heads with a cross.
    let pan = [(2.0, 4.0, 1.6), (2.5, 5.0, 2.1), (3.0, 5.6, 2.4), (4.0, 8.0, 3.1), (5.0, 9.5, 3.7), (6.0, 12.0, 4.6)];
    let pans = pan.iter().flat_map(|p: &(f64, f64, f64)| [(p, p.0 * 3.0), (p, p.0 * 6.0)]).map(|((d, h, k), l)| item(format!("pan_m{}x{}", tag(*d), tag(l)), format!("십자 둥근 작은 나사 M{d} × {l}"), format!("Pan head screw M{d} × {l}"), format!("L 0,{a} -{e},{a}/S -{e},{a} -{m},{b} -{k},{c}/L -{k},{c} -{k},-{c}/S -{k},-{c} -{m},-{b} -{e},-{a}/L -{e},-{a} 0,-{a} 0,{a}/", a = h / 2.0, e = r3(k * 0.4), m = r3(k * 0.85), b = r3(h * 0.42), c = r3(h * 0.3)) + &shank(*d, l, l)));
    let pan_top = pan.iter().map(|(d, h, _)| { let (a, b) = (r3(h * 0.27), r3(h * 0.06)); item(format!("pantop_m{}", tag(*d)), format!("십자 둥근머리 M{d} (위에서)"), format!("Pan head M{d} from above"), format!("C 0,0 {}/G {a},{b} {b},{b} {b},{a} -{b},{a} -{b},{b} -{a},{b} -{a},-{b} -{b},-{b} -{b},-{a} {b},-{a} {b},-{b} {a},-{b}", h / 2.0)) });
    let wood = [(3.0, 16.0), (3.0, 25.0), (3.5, 30.0), (4.0, 30.0), (4.0, 40.0), (4.0, 50.0), (5.0, 50.0), (5.0, 60.0), (5.0, 80.0), (6.0, 60.0), (6.0, 100.0), (8.0, 120.0)].map(|(d, l): (f64, f64)| {
        let (r, core, k) = (d / 2.0, r3(d * 0.32), r3(d * 0.55));
        let from = l * 0.4;
        let n = ((l - from - d) / (d * 0.55)) as usize;
        let threads: String = (0..n).map(|i| { let x = from + i as f64 * d * 0.55; format!("/~L {},-{r} {},{r}", r3(x), r3(x + d * 0.28)) }).collect();
        item(format!("wood_{}x{l}", tag(d)), format!("나사못 {d} × {l}"), format!("Wood screw {d} × {l}"), format!("G 0,{d} {k},{core} {t},{core} {l},0 {t},-{core} {k},-{core} 0,-{d}/.L -{d},0 {},0{threads}", l + d, t = r3(l - d * 1.2)))
    });
    Group { id: "screws", field: "machine", ko: "렌치 볼트와 작은 나사", en: "Socket screws and small screws", sets: vec![set("렌치 볼트", "Socket head screws", caps), set("렌치 볼트 머리 (위에서)", "Socket heads from above", tops.chain(list(&[("socket", "렌치 볼트 머리 M8 (간략)", "Socket head M8, simple", "C 0,0 6.5/G 3.464,0 1.732,3 -1.732,3 -3.464,0 -1.732,-3 1.732,-3")]))), set("접시머리 볼트", "Countersunk screws", sunk.chain(sunk_top)), set("둥근머리 볼트", "Button heads", round.chain(round_top)), set("멈춤 나사", "Set screws", grub), set("십자 작은 나사", "Pan head screws", pans.chain(pan_top)), set("나사못", "Wood screws", wood)] }
}

fn nuts() -> Group {
    let top = HEX.iter().map(|h| item(format!("nut_m{}", h.0), format!("육각 너트 M{}", h.0), format!("Hexagon nut M{}", h.0), hex_top(h.2) + &thread_in(h.0) + &cross(r3(h.2 * 0.72))));
    let side = |id: &str, ko: &str, en: &str, d: f64, s: f64, m: f64| { let e = r3(s / 3f64.sqrt()); item(format!("{id}_m{d}"), format!("{ko} M{d}"), format!("{en} M{d}"), format!("R 0,-{e} {m},{e}/L 0,{h} {m},{h}/L 0,-{h} {m},-{h}/.L -{d},0 {},0", r3(m + d), h = r3(e / 2.0))) };
    let sides = HEX.iter().map(|h| side("nutside", "육각 너트 옆모습", "Hexagon nut, side", h.0, h.2, h.4));
    let thin = HEX.iter().map(|h| side("thinnut", "낮은 육각 너트 옆모습", "Thin nut, side", h.0, h.2, h.5));
    let lock = [(3.0, 5.5, 4.0), (4.0, 7.0, 5.0), (5.0, 8.0, 5.0), (6.0, 10.0, 6.0), (8.0, 13.0, 8.0), (10.0, 17.0, 10.0), (12.0, 19.0, 12.0), (16.0, 24.0, 16.0), (20.0, 30.0, 20.0), (24.0, 36.0, 24.0)].map(|(d, s, h): (f64, f64, f64)| {
        let (e, m, r) = (r3(s / 3f64.sqrt()), r3(h * 0.72), r3(s * 0.44));
        item(format!("locknut_m{d}"), format!("풀림 방지 너트 M{d}"), format!("Lock nut M{d}"), format!("R 0,-{e} {m},{e}/L 0,{q} {m},{q}/L 0,-{q} {m},-{q}/L {m},{r} {x},{r} {h},{y} {h},-{y} {x},-{r} {m},-{r}/.L -{d},0 {},0", h + d, q = r3(e / 2.0), x = r3(h * 0.9), y = r3(r * 0.86)))
    });
    let flange: [(f64, f64, f64, f64); 7] = [(5.0, 8.0, 11.8, 5.0), (6.0, 10.0, 14.2, 6.0), (8.0, 13.0, 17.9, 8.0), (10.0, 15.0, 21.8, 10.0), (12.0, 18.0, 26.0, 12.0), (14.0, 21.0, 29.9, 14.0), (16.0, 24.0, 34.5, 16.0)];
    let flanged = flange.iter().flat_map(|(d, s, c, m)| { let e = r3(s / 3f64.sqrt()); let t = r3(m * 0.2); [item(format!("flangenut_m{d}"), format!("플랜지 너트 M{d}"), format!("Flange nut M{d}"), format!("C 0,0 {}/", c / 2.0) + &hex_top(*s) + &thread_in(*d) + &cross(r3(c * 0.62))), item(format!("flangenutside_m{d}"), format!("플랜지 너트 옆모습 M{d}"), format!("Flange nut, side M{d}"), format!("R 0,-{r} {t},{r}/L {t},{e} {m},{e} {m},-{e} {t},-{e}/L {t},{h} {m},{h}/L {t},-{h} {m},-{h}/.L -{d},0 {},0", m + d, r = c / 2.0, h = r3(e / 2.0)))] });
    // Cap nuts: across the flats, hexagon height, total height.
    let cap = [(4.0, 7.0, 3.2, 8.0), (5.0, 8.0, 4.0, 10.0), (6.0, 10.0, 5.0, 12.0), (8.0, 13.0, 6.5, 15.0), (10.0, 17.0, 8.0, 18.0), (12.0, 19.0, 10.0, 22.0), (16.0, 24.0, 13.0, 28.0)].map(|(d, s, m, h): (f64, f64, f64, f64)| {
        let (e, r) = (r3(s / 3f64.sqrt()), r3(s * 0.475));
        let c = r3(h - r);
        item(format!("capnut_m{d}"), format!("캡 너트 M{d}"), format!("Cap nut M{d}"), format!("R 0,-{e} {m},{e}/L 0,{q} {m},{q}/L 0,-{q} {m},-{q}/A {c},0 {r} 270 90/L {m},{r} {c},{r}/L {m},-{r} {c},-{r}/.L -{d},0 {},0", h + d, q = r3(e / 2.0)))
    });
    let wing = [(4.0, 20.0), (5.0, 26.0), (6.0, 33.0), (8.0, 39.0), (10.0, 51.0), (12.0, 65.0)].map(|(d, e): (f64, f64)| {
        let r = d;
        item(format!("wingnut_m{d}"), format!("나비 너트 M{d}"), format!("Wing nut M{d}"), format!("C 0,0 {r}{}/L {a},{b} {x},{t}/L {a},-{b} {x},-{t}/A {x},0 {t} 270 90/L -{a},{b} -{x},{t}/L -{a},-{b} -{x},-{t}/A -{x},0 {t} 90 270{}", thread_in(d), cross(r3(e * 0.6)), a = r3(r * 0.96), b = r3(r * 0.28), t = r3(d * 0.35), x = r3(e / 2.0 - d * 0.35)))
    });
    let washers: [(f64, f64, f64, f64); 12] = [(3.0, 3.2, 7.0, 0.5), (4.0, 4.3, 9.0, 0.8), (5.0, 5.3, 10.0, 1.0), (6.0, 6.4, 12.0, 1.6), (8.0, 8.4, 16.0, 1.6), (10.0, 10.5, 20.0, 2.0), (12.0, 13.0, 24.0, 2.5), (16.0, 17.0, 30.0, 3.0), (20.0, 21.0, 37.0, 3.0), (24.0, 25.0, 44.0, 4.0), (30.0, 31.0, 56.0, 4.0), (36.0, 37.0, 66.0, 5.0)];
    let flat = washers.iter().map(|(m, d, o, _)| item(format!("washer_m{m}"), format!("평와셔 M{m}"), format!("Washer M{m}"), format!("C 0,0 {}/C 0,0 {}{}", o / 2.0, d / 2.0, cross(r3(o * 0.62)))));
    let cuts = washers.iter().map(|(m, d, o, h)| item(format!("washercut_m{m}"), format!("평와셔 단면 M{m}"), format!("Washer, section M{m}"), format!("R 0,-{r} {h},{r}/L 0,{i} {h},{i}/L 0,-{i} {h},-{i}/H {k} 0,{i} {h},{i} {h},{r} 0,{r}/H {k} 0,-{i} {h},-{i} {h},-{r} 0,-{r}/.L -{h},0 {},0", 2.0 * h, r = o / 2.0, i = d / 2.0, k = r3(h * 0.2))));
    let spring = [(3.0, 3.1, 6.2, 0.8), (4.0, 4.1, 7.6, 0.9), (5.0, 5.1, 9.2, 1.2), (6.0, 6.1, 11.8, 1.6), (8.0, 8.1, 14.8, 2.0), (10.0, 10.2, 18.1, 2.2), (12.0, 12.2, 21.1, 2.5), (16.0, 16.2, 27.4, 3.5), (20.0, 20.2, 33.6, 4.0), (24.0, 24.5, 40.0, 5.0)].map(|(m, d, o, _): (f64, f64, f64, f64)| { let (i, r) = (d / 2.0, o / 2.0); let (p, q) = (polar(i, 90.0 - 8.0), polar(r, 90.0 - 8.0)); item(format!("springwasher_m{m}"), format!("스프링 와셔 M{m}"), format!("Spring washer M{m}"), format!("A 0,0 {i} 98 82/A 0,0 {r} 98 82/L {},{} {},{}/L -{},{} -{},{}{}", p.0, p.1, q.0, q.1, p.0, p.1, q.0, q.1, cross(r3(o * 0.62)))) });
    let old = list(&[("m8nut", "너트 M8 (간략)", "Nut M8, simple", "G 7.506,0 3.753,6.5 -3.753,6.5 -7.506,0 -3.753,-6.5 3.753,-6.5/C 0,0 3.4/A 0,0 4 100 10"), ("washer", "와셔 M8 (간략)", "Washer M8, simple", "C 0,0 8/C 0,0 4.2")]);
    Group { id: "nuts", field: "machine", ko: "너트와 와셔", en: "Nuts and washers", sets: vec![set("육각 너트", "Hexagon nuts", top.chain(sides)), set("낮은 너트", "Thin nuts", thin), set("풀림 방지 너트", "Lock nuts", lock), set("플랜지 너트", "Flange nuts", flanged), set("캡 너트와 나비 너트", "Cap and wing nuts", cap.into_iter().chain(wing)), set("평와셔", "Washers", flat.chain(cuts)), set("스프링 와셔", "Spring washers", spring.into_iter().chain(old))] }
}

/// Shaft up to, width and height of the key, depth in the shaft and in the hub.
const KEYS: [(f64, f64, f64, f64, f64); 12] = [(12.0, 4.0, 4.0, 2.5, 1.8), (17.0, 5.0, 5.0, 3.0, 2.3), (22.0, 6.0, 6.0, 3.5, 2.8), (30.0, 8.0, 7.0, 4.0, 3.3), (38.0, 10.0, 8.0, 5.0, 3.3), (44.0, 12.0, 8.0, 5.0, 3.3), (50.0, 14.0, 9.0, 5.5, 3.8), (58.0, 16.0, 10.0, 6.0, 4.3), (65.0, 18.0, 11.0, 7.0, 4.4), (75.0, 20.0, 12.0, 7.5, 4.9), (85.0, 22.0, 14.0, 9.0, 5.4), (95.0, 25.0, 14.0, 9.0, 5.4)];
fn key_for(d: f64) -> (f64, f64, f64, f64, f64) {
    KEYS.into_iter().find(|k| d <= k.0).unwrap_or(KEYS[11])
}
fn pins() -> Group {
    let straight = [3.0f64, 4.0, 5.0, 6.0, 8.0, 10.0, 12.0, 16.0].into_iter().flat_map(|d| [3.0, 5.0, 8.0].map(|n| (d, d * n))).map(|(d, l)| { let (r, c) = (d / 2.0, r3(d * 0.12)); item(format!("pin_{d}x{l}"), format!("평행 핀 {d} × {l}"), format!("Parallel pin {d} × {l}"), format!("G 0,{y} {c},{r} {x},{r} {l},{y} {l},-{y} {x},-{r} {c},-{r} 0,-{y}/L {c},{r} {c},-{r}/L {x},{r} {x},-{r}/.L -{d},0 {},0", l + d, y = r3(r - c), x = l - c)) });
    // 1 : 50
    let taper = [(3.0, 30.0), (4.0, 40.0), (5.0, 50.0), (6.0, 60.0), (8.0, 80.0), (10.0, 100.0), (12.0, 100.0), (16.0, 120.0)].map(|(d, l): (f64, f64)| { let (a, b) = (d / 2.0, r3(d / 2.0 + l / 100.0)); item(format!("taperpin_{d}x{l}"), format!("테이퍼 핀 {d} × {l}"), format!("Taper pin {d} × {l}"), format!("G 0,{a} {l},{b} {l},-{b} 0,-{a}/.L -{d},0 {},0", l + d)) });
    let split = [(1.6, 20.0), (2.0, 25.0), (2.5, 32.0), (3.2, 40.0), (4.0, 50.0), (5.0, 63.0), (6.3, 80.0), (8.0, 100.0)].map(|(d, l): (f64, f64)| { let r = d / 2.0; item(format!("cotter_{}x{l}", tag(d)), format!("분할 핀 {d} × {l}"), format!("Split pin {d} × {l}"), format!("L 0,{r} {l},{r} {l},0 0,0/L 0,0 {m},0 {m},-{r} 0,-{r}/C -{c},0 {d}/C -{c},0 {r}", m = r3(l - d * 1.5), c = r3(d * 0.86))) });
    let roll = [(3.0, 20.0), (4.0, 24.0), (5.0, 30.0), (6.0, 40.0), (8.0, 50.0), (10.0, 60.0), (12.0, 80.0), (16.0, 100.0)].into_iter().flat_map(|(d, l): (f64, f64)| { let (r, i, c) = (d / 2.0, r3(d * 0.32), r3(d * 0.15)); let (a, b) = (polar(r, 80.0), polar(i, 74.0)); [item(format!("rollpin_{d}x{l}"), format!("스프링 핀 {d} × {l}"), format!("Spring pin {d} × {l}"), format!("G 0,{y} {c},{r} {x},{r} {l},{y} {l},-{y} {x},-{r} {c},-{r} 0,-{y}/L 0,{g} {l},{g}/L 0,-{g} {l},-{g}/.L -{d},0 {},0", l + d, y = r3(r - c * 0.5), x = l - c, g = r3(d * 0.07))), item(format!("rollpinend_{d}"), format!("스프링 핀 {d} 끝 모습"), format!("Spring pin {d}, end"), format!("A 0,0 {r} 100 80/A 0,0 {i} 106 74/L {},{} {},{}/L -{},{} -{},{}", a.0, a.1, b.0, b.1, a.0, a.1, b.0, b.1))] });
    let keys = KEYS.iter().flat_map(|k| [3.0, 5.0].map(|n| (k, (k.1 * n / 2.0).round() * 2.0))).map(|((_, b, h, ..), l)| { let r = b / 2.0; item(format!("key_{b}x{h}x{l}"), format!("평행 키 {b} × {h} × {l}"), format!("Parallel key {b} × {h} × {l}"), format!("L {r},{r} {x},{r}/L {r},-{r} {x},-{r}/A {r},0 {r} 90 270/A {x},0 {r} 270 90/.L -{r},0 {},0", l + r, x = l - r)) });
    let sections = KEYS.iter().map(|(_, b, h, ..)| item(format!("keysection_{b}x{h}"), format!("키 단면 {b} × {h}"), format!("Key section {b} × {h}"), format!("R -{r},0 {r},{h}/H {k} -{r},0 {r},0 {r},{h} -{r},{h}", r = b / 2.0, k = r3(b * 0.06))));
    let shafts: Vec<(f64, bool)> = [10.0, 12.0, 15.0, 16.0, 20.0, 25.0, 30.0, 35.0, 40.0, 45.0, 50.0, 60.0, 70.0, 80.0].into_iter().flat_map(|d| [(d, false), (d, true)]).collect();
    let ways = shafts.into_iter().map(|(d, hub)| {
        let ((_, b, _, t, u), r): (_, f64) = (key_for(d), d / 2.0);
        let y = r3((r * r - b * b / 4.0).sqrt());
        let a = r3((b / 2.0 / r).asin().to_degrees());
        let (from, to, h) = (90.0 + a, 90.0 - a, b / 2.0);
        if hub { item(format!("keyhub_{d}"), format!("키 홈이 있는 구멍 {d}"), format!("Bore {d} with keyway"), format!("A 0,0 {r} {from} {to}/L -{h},{y} -{h},{q} {h},{q} {h},{y}{}", cross(r3(r + d * 0.3)), q = r3(r + u))) } else { item(format!("keyshaft_{d}"), format!("키 홈이 있는 축 {d}"), format!("Shaft {d} with keyway"), format!("A 0,0 {r} {from} {to}/L -{h},{y} -{h},{q} {h},{q} {h},{y}{}", cross(r3(r + d * 0.2)), q = r3(r - t))) }
    });
    // Circlips: the ring as it lies in the groove; only the groove follows the standard.
    let ring = |id: &str, ko: &str, en: &str, d: f64, g: f64, s: f64, out: bool| {
        let w = r3(d * 0.09 + 0.8);
        let (a, b) = if out { (g / 2.0, r3(g / 2.0 + w)) } else { (g / 2.0, r3(g / 2.0 - w)) };
        let (gap, ear) = (if d < 20.0 { 24.0 } else { 14.0 }, r3(w * 0.95));
        let on = if out { r3(b + ear * 0.35) } else { r3(b - ear * 0.35) };
        let (l, r) = (polar(on, 90.0 + gap + 4.0), polar(on, 90.0 - gap - 4.0));
        let ends: String = [90.0 + gap, 90.0 - gap].map(|k| { let (p, q) = (polar(a, k), polar(if out { b + ear } else { b - ear }, k)); format!("/L {},{} {},{}", p.0, p.1, q.0, q.1) }).concat();
        item(format!("{id}_{d}"), format!("{ko} {d}"), format!("{en} {d}"), format!("A 0,0 {a} {f} {t}/A 0,0 {b} {} {}{ends}/C {},{} {h}/C {},{} {h}/A {},{} {ear} {} {}/A {},{} {ear} {} {}/T 0,0 {} t{s}", 90.0 + gap + 14.0, 90.0 - gap - 14.0, l.0, l.1, r.0, r.1, l.0, l.1, if out { 80.0 } else { 160.0 }, if out { 215.0 } else { 330.0 }, r.0, r.1, if out { 325.0 } else { 210.0 }, if out { 100.0 } else { 20.0 }, r3(d * 0.16), f = 90.0 + gap, t = 90.0 - gap, h = r3(w * 0.28)))
    };
    let outer = [(10.0, 9.6, 1.0), (12.0, 11.5, 1.0), (15.0, 14.3, 1.0), (17.0, 16.2, 1.0), (20.0, 19.0, 1.2), (25.0, 23.9, 1.2), (30.0, 28.6, 1.5), (35.0, 33.0, 1.5), (40.0, 37.5, 1.75), (45.0, 42.5, 1.75), (50.0, 47.0, 2.0), (60.0, 57.0, 2.0)].map(|(d, g, s)| ring("circlip", "축용 멈춤링", "Circlip for shaft", d, g, s, true));
    let inner = [(19.0, 20.0, 1.0), (22.0, 23.0, 1.0), (26.0, 27.2, 1.2), (32.0, 33.7, 1.2), (35.0, 37.0, 1.5), (40.0, 42.5, 1.75), (42.0, 44.5, 1.75), (47.0, 49.5, 1.75), (52.0, 55.0, 2.0), (62.0, 65.0, 2.0), (72.0, 75.0, 2.5), (80.0, 83.5, 2.5)].map(|(d, g, s)| ring("circlipbore", "구멍용 멈춤링", "Circlip for bore", d, g, s, false));
    let old = list(&[("keyway", "축의 키 홈 (간략)", "Keyway, simple", "A 0,0 12 109.471 70.529/L -4,11.3137 -4,7 4,7 4,11.3137")]);
    Group { id: "pins", field: "machine", ko: "핀, 키, 멈춤링", en: "Pins, keys and circlips", sets: vec![set("평행 핀", "Parallel pins", straight), set("테이퍼 핀과 분할 핀", "Taper and split pins", taper.into_iter().chain(split)), set("스프링 핀", "Spring pins", roll), set("평행 키", "Parallel keys", keys.chain(sections)), set("키 홈", "Keyways", ways.chain(old)), set("멈춤링", "Circlips", outer.into_iter().chain(inner))] }
}

pub fn groups() -> Vec<Group> {
    vec![bolts(), screws(), nuts(), pins()]
}
