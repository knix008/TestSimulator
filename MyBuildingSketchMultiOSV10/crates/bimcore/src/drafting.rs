//! What drawings are made of besides the model: units, coordinates of the survey, symbols, details
//! from a library, and large plans that go out in parts.
use crate::geom::*;
use crate::model::*;
use serde_json::{json, Value};

/// A length as the project writes it (`info.units`: mm, m or ft).
pub fn length(d: &Doc, mm: f64) -> String {
    match d.info.get("units").and_then(Value::as_str) {
        Some("m") => format!("{:.3}", mm / 1000.0),
        Some("ft") => {
            // Feet, inches and sixteenths.
            let n = (mm.abs() / 25.4 * 16.0).round() as i64;
            let (ft, inch, mut part) = (n / 192, n % 192 / 16, n % 16);
            let mut of = 16;
            while part > 0 && part % 2 == 0 {
                (part, of) = (part / 2, of / 2);
            }
            let small = if part > 0 { format!(" {part}/{of}") } else { String::new() };
            format!("{}{ft}'-{inch}{small}\"", if mm < 0.0 && n > 0 { "−" } else { "" })
        }
        _ => format!("{mm:.0}"),
    }
}

/// Where the project lies in the survey: `info.base` = {x, y: the point in the model, e, n, h: the same
/// point outside, m}; north is `info.north`.
pub fn survey(d: &Doc, p: P2) -> (f64, f64) {
    let b = |k: &str| d.info.get("base").and_then(|b| b[k].as_f64()).unwrap_or(0.0);
    // North is turned clockwise from up by `north`; so east and north are read in turned axes.
    let v = (p - p2(b("x"), b("y"))).rotated(north(d));
    (b("e") + v.x / 1000.0, b("n") + v.y / 1000.0)
}
/// The height of the model's zero over the sea, m.
pub fn datum(d: &Doc) -> f64 {
    d.info.get("base").and_then(|b| b["h"].as_f64()).unwrap_or(0.0)
}
fn north(d: &Doc) -> f64 {
    d.info.get("north").and_then(Value::as_f64).unwrap_or(0.0).to_radians()
}

/// A line of a symbol: how it is drawn, closed or not, its material, its points.
type Stroke = (&'static str, bool, &'static str, Vec<P2>);

/// Details to draw with: id, names, usual width and height.
pub const DETAILS: &[(&str, &str, &str, f64, f64)] = &[
    ("h-section", "H형강", "I-section", 200., 400.),
    ("channel", "ㄷ형강", "Channel", 75., 150.),
    ("angle", "ㄱ형강", "Angle", 75., 75.),
    ("tee", "T형강", "Tee", 150., 150.),
    ("tube", "각형 강관", "Square tube", 100., 100.),
    ("round-tube", "원형 강관", "Round tube", 100., 100.),
    ("plate", "강판", "Plate", 200., 10.),
    ("bolt", "볼트 (옆)", "Bolt from the side", 30., 90.),
    ("bolt-head", "볼트 머리", "Bolt head", 30., 30.),
    ("anchor", "앵커 볼트", "Anchor bolt", 60., 300.),
    ("bar", "철근 단면", "Bar, cut", 22., 22.),
    ("bar-hook", "갈고리 철근", "Bar with a hook", 600., 120.),
    ("stud-wood", "목재 단면", "Timber, cut", 38., 140.),
    ("stud-steel", "경량 철골 샛기둥", "Metal stud", 45., 65.),
    ("board", "석고 보드", "Gypsum board", 12.5, 400.),
    ("plywood", "합판", "Plywood", 18., 400.),
    ("brick", "벽돌", "Brick", 90., 57.),
    ("brick-wall", "벽돌 쌓기", "Brickwork", 90., 402.),
    ("block", "콘크리트 블록", "Concrete block", 190., 190.),
    ("tile", "타일과 붙임 모르타르", "Tile on mortar", 300., 20.),
    ("glazing", "복층 유리", "Double glazing", 24., 400.),
    ("sealant", "실링재", "Sealant and backer rod", 15., 30.),
    ("membrane", "방수층", "Waterproof layer", 600., 6.),
    ("rigid", "판형 단열재", "Rigid insulation", 100., 400.),
    ("gravel", "자갈", "Gravel", 600., 150.),
    ("earth", "다진 흙", "Compacted earth", 600., 150.),
    ("concrete", "콘크리트 단면", "Concrete, cut", 400., 200.),
    ("drain", "루프 드레인", "Roof drain", 250., 200.),
    ("screw", "나사못", "Screw", 8., 45.),
    ("flashing", "물끊기 판", "Flashing", 120., 60.),
];

/// A detail around its middle.
pub fn detail(id: &str, w: f64, h: f64) -> Vec<Stroke> {
    let bx = |x0: f64, y0: f64, x1: f64, y1: f64| vec![p2(x0, y0), p2(x1, y0), p2(x1, y1), p2(x0, y1)];
    let (a, b) = (w / 2.0, h / 2.0);
    let whole = || bx(-a, -b, a, b);
    let line = |x0: f64, y0: f64, x1: f64, y1: f64| ("line", false, "", vec![p2(x0, y0), p2(x1, y1)]);
    // Numbers that look like chance and are always the same.
    let mut seed = 7u32;
    let mut any = move || {
        seed = seed.wrapping_mul(1_103_515_245).wrapping_add(12_345);
        (seed >> 16) as f64 % 1000.0 / 1000.0
    };
    match id {
        "h-section" => {
            let (tw, tf) = ((w * 0.04).max(5.0), (h * 0.0325).max(7.0));
            vec![("cut", true, "steel", [(-a, -b), (a, -b), (a, tf - b), (tw / 2., tf - b), (tw / 2., b - tf), (a, b - tf), (a, b), (-a, b), (-a, b - tf), (-tw / 2., b - tf), (-tw / 2., tf - b), (-a, tf - b)].map(|p| p2(p.0, p.1)).to_vec())]
        }
        "channel" | "stud-steel" => {
            let t = if id == "channel" { (h * 0.055).max(5.0) } else { 1.6 };
            let lip = if id == "channel" { 0.0 } else { 9.0 };
            let mut v = vec![(a, b), (-a, b), (-a, -b), (a, -b)];
            if lip > 0.0 {
                v.extend([(a, lip - b), (a - t, lip - b)]);
                v.insert(0, (a, b - lip));
                v.insert(0, (a - t, b - lip));
            }
            v.extend([(a - if lip > 0.0 { t } else { 0.0 }, t - b), (t - a, t - b), (t - a, b - t), (a - if lip > 0.0 { t } else { 0.0 }, b - t)]);
            vec![("cut", true, "steel", v.into_iter().map(|p| p2(p.0, p.1)).collect())]
        }
        "angle" => { let t = (w * 0.1).max(4.0); vec![("cut", true, "steel", [(-a, -b), (a, -b), (a, t - b), (t - a, t - b), (t - a, b), (-a, b)].map(|p| p2(p.0, p.1)).to_vec())] }
        "tee" => { let t = (h * 0.07).max(6.0); vec![("cut", true, "steel", [(-a, b), (-a, b - t), (-t / 2., b - t), (-t / 2., -b), (t / 2., -b), (t / 2., b - t), (a, b - t), (a, b)].map(|p| p2(p.0, p.1)).to_vec())] }
        "tube" => { let t = (w * 0.06).max(3.0); vec![("cut", true, "steel", whole()), ("mask", true, "", bx(t - a, t - b, a - t, b - t))] }
        "round-tube" => { let t = (w * 0.06).max(3.0); vec![("cut", true, "steel", circle(P2::default(), a, 32)), ("mask", true, "", circle(P2::default(), a - t, 32))] }
        "plate" => vec![("cut", true, "steel", whole())],
        "bolt" => {
            let r = w * 0.31;
            vec![("see", true, "", bx(-a, b - w * 0.4, a, b)), ("see", true, "", bx(-r, -b, r, b - w * 0.4)), ("see", true, "", bx(-a, w * 0.35 - b, a, w * 0.85 - b)), line(-r, b - w * 0.4, -r, b), line(r, b - w * 0.4, r, b), ("axis", false, "", vec![p2(0., -b - w * 0.4), p2(0., b + w * 0.4)])]
        }
        "bolt-head" => vec![("see", true, "", (0..6).map(|i| p2(a, 0.).rotated(i as f64 * std::f64::consts::FRAC_PI_3)).collect()), ("see", true, "", circle(P2::default(), a * 0.8, 24)), ("axis", false, "", vec![p2(-w, 0.), p2(w, 0.)]), ("axis", false, "", vec![p2(0., -w), p2(0., w)])],
        "anchor" => { let r = w * 0.17; vec![("see", true, "", bx(-r, -b, r, b)), ("see", true, "", bx(-r * 2., b - w * 0.8, r * 2., b - w * 0.4)), ("see", true, "", bx(-a, -b, a, w * 0.12 - b))] }
        "bar" => vec![("ink", true, "", circle(P2::default(), a, 20))],
        "bar-hook" => { let r = h / 3.0; let mut v = vec![p2(-a, h * 0.5), p2(-a, -b + r)]; v.extend((0..=6).map(|i| p2(-a + r, -b + r) + p2(-r, 0.).rotated(i as f64 * std::f64::consts::FRAC_PI_2 / 6.))); v.push(p2(a, -b)); vec![("cut", false, "", v)] }
        "stud-wood" => vec![("cut", true, "wood", whole()), line(-a, -b, a, b), line(-a, b, a, -b)],
        "board" | "plywood" => {
            let mut v = vec![("cut", true, if id == "board" { "board" } else { "wood" }, whole())];
            if id == "plywood" { v.extend((1..5).map(|i| line(-a + w * i as f64 / 5., -b, -a + w * i as f64 / 5., b))); } else { v.extend((0..12).map(|_| { let q = p2((any() - 0.5) * w * 0.8, (any() - 0.5) * h * 0.95); line(q.x, q.y, q.x + w * 0.08, q.y + w * 0.08) })); }
            v
        }
        "brick" => vec![("cut", true, "brick", whole()), line(-a, -b, a, b)],
        "brick-wall" => { let n = (h / 67.0).round().max(1.0); let s = h / n; (0..n as usize).flat_map(|i| { let y = -b + s * i as f64; [("cut", true, "brick", bx(-a, y, a, y + s - 10.0)), line(-a, y, a, y + s - 10.0), ("line", true, "", bx(4. - a, y + s - 10.0, a - 4., y + s))] }).collect() }
        "block" => { let t = w * 0.16; vec![("cut", true, "block", whole()), ("mask", true, "", bx(t - a, t - b, a - t, b - t))] }
        "tile" => { let t = h * 0.45; let n = (w / 300.0).round().max(1.0); let s = w / n; let mut v = vec![("cut", true, "board", bx(-a, -b, a, b - t))]; v.extend((0..n as usize).map(|i| ("cut", true, "white", bx(-a + s * i as f64 + 1.5, b - t, -a + s * (i + 1) as f64 - 1.5, b)))); v }
        "glazing" => { let t = w * 0.25; vec![("cut", true, "glass", bx(-a, -b, t - a, b)), ("cut", true, "glass", bx(a - t, -b, a, b)), ("cut", true, "steel", bx(t - a, -b, a - t, w * 0.5 - b))] }
        "sealant" => { let mut v: Vec<P2> = (0..=8).map(|i| { let t = i as f64 / 8.; p2(-a + w * t, b - (t * std::f64::consts::PI).sin() * h * 0.12) }).collect(); v.extend([p2(a, 0.), p2(-a, 0.)]); vec![("ink", true, "", v), ("see", true, "", circle(p2(0., -a), a, 20)), line(-a * 0.7, -a - a * 0.7, a * 0.7, -a + a * 0.7), line(-a * 0.7, -a + a * 0.7, a * 0.7, -a - a * 0.7)] }
        "membrane" => { let s = 80.0_f64.min(w); let n = (w / s) as usize; let mut v = vec![("see", true, "", whole())]; v.extend((0..n).filter(|i| i % 2 == 0).map(|i| ("ink", true, "", bx(-a + s * i as f64, -b, -a + s * (i + 1) as f64, b)))); v }
        "rigid" => { let mut v = vec![("see", true, "", whole())]; let n = (h / w).ceil().max(1.0); let s = h / n; v.extend((0..n as usize).flat_map(|i| { let y = -b + s * i as f64; [line(-a, y, a, y + s), line(a, y, -a, y + s)] })); v }
        "gravel" | "concrete" => {
            let mut v = vec![if id == "gravel" { ("line", true, "", whole()) } else { ("cut", true, "concrete", whole()) }];
            let r = if id == "gravel" { h * 0.12 } else { (w * h).sqrt() * 0.035 };
            let n = ((w * h) / (r * r * if id == "gravel" { 7. } else { 40. })).clamp(6.0, 160.0) as usize;
            for i in 0..n {
                // Evenly over the field, moved a little.
                let across = ((n as f64 * w / h).sqrt()).ceil().max(1.0) as usize;
                let down = n.div_ceil(across);
                let q = p2(-a + w * ((i % across) as f64 + 0.25 + 0.5 * any()) / across as f64, -b + h * ((i / across) as f64 + 0.25 + 0.5 * any()) / down as f64);
                let (r, turn) = (r * (0.6 + 0.5 * any()), any() * 3.0);
                let k = if id == "gravel" { 6 } else { 3 };
                let ring: Vec<P2> = (0..k).map(|j| q + p2(r, 0.).rotated(turn + j as f64 * std::f64::consts::TAU / k as f64)).map(|p| p2(p.x.clamp(-a, a), p.y.clamp(-b, b))).collect();
                v.push(("line", true, "", ring));
            }
            v
        }
        "earth" => { let mut v = vec![("cut", false, "", vec![p2(-a, b), p2(a, b)])]; let n = (w / h).ceil().max(1.0) as usize; let s = w / n as f64; for i in 0..n { let x = -a + s * i as f64; for k in 0..3 { let t = s * 0.15 * k as f64; if i % 2 == 0 { v.push(line(x + t, b, x + t - s * 0.5, b - s * 0.5)); } else { v.push(line(x + t - s * 0.5, b - s * 0.1, x + t, b - s * 0.6)); } } } v }
        "drain" => { let r = w * 0.2; vec![("see", true, "", [(-a, b * 0.4), (-r, -b * 0.1), (-r, -b), (r, -b), (r, -b * 0.1), (a, b * 0.4)].map(|p| p2(p.0, p.1)).to_vec()), ("see", false, "", (0..=10).map(|i| p2(0., b * 0.4) + p2(a * 0.6, 0.).rotated(i as f64 * std::f64::consts::PI / 10.)).collect()), line(-a * 0.3, b * 0.4, -a * 0.3, b * 0.9), line(0., b * 0.4, 0., b), line(a * 0.3, b * 0.4, a * 0.3, b * 0.9)] }
        "screw" => { let mut v = vec![("ink", true, "", [(-a, b), (a, b), (a * 0.35, b - w * 0.5), (-a * 0.35, b - w * 0.5)].map(|p| p2(p.0, p.1)).to_vec()), ("see", true, "", [(-a * 0.35, b - w * 0.5), (a * 0.35, b - w * 0.5), (a * 0.35, w * 0.6 - b), (0., -b), (-a * 0.35, w * 0.6 - b)].map(|p| p2(p.0, p.1)).to_vec())]; let n = (h / w * 1.6) as usize; v.extend((0..n).map(|i| { let y = w * 0.6 - b + i as f64 * (h * 0.8 / n as f64); line(-a * 0.5, y, a * 0.5, y + w * 0.12) })); v }
        "flashing" => vec![("cut", false, "", [(-a, b), (-a, -b * 0.2), (a * 0.8, -b * 0.5), (a * 0.8, -b), (a, -b * 0.85)].map(|p| p2(p.0, p.1)).to_vec())],
        _ => vec![("see", true, "", whole())],
    }
}

/// The library for the page, every detail with its lines.
pub fn details() -> Value {
    DETAILS.iter().map(|(id, ko, en, w, h)| json!({"id": id, "ko": ko, "en": en, "width": w, "depth": h, "shapes": detail(id, *w, *h).into_iter().map(|s| json!({"kind": s.0, "closed": s.1, "fill": s.2, "pts": s.3})).collect::<Vec<_>>()})).collect()
}

/// Symbols among the notes: detail, north, scalebar, batting, break, match, viewref, spot, mask.
/// Gives nothing for other kinds.
pub fn symbol(d: &Doc, e: &Elem, pts: &[P2]) -> Option<Vec<(&'static str, Vec<P2>, bool, String, &'static str)>> {
    let first = *pts.first()?;
    let own = |k: &str, or: f64| Some(d.num(e, k)).filter(|v| *v > 0.0).unwrap_or(or);
    let mut out = vec![];
    match d.text(e, "kind") {
        "mask" if pts.len() > 2 => out.push(("mask", pts.to_vec(), true, String::new(), "")),
        "detail" => {
            let id = d.text(e, "part");
            let (_, _, _, w, h) = DETAILS.iter().find(|x| x.0 == id).copied().unwrap_or(("", "", "", 100., 100.));
            let turn = d.num(e, "rot").to_radians();
            for (kind, closed, mat, p) in detail(id, own("width", w), own("depth", h)) {
                out.push((kind, p.into_iter().map(|p| first + if d.flag(e, "mirror") { p2(-p.x, p.y) } else { p }.rotated(turn)).collect(), closed, String::new(), mat));
            }
        }
        "north" => {
            let r = own("size", 1200.0) / 2.0;
            let up = p2(0., 1.).rotated(-north(d));
            let side = up.left();
            out.push(("line", circle(first, r, 36), true, String::new(), ""));
            out.push(("ink", vec![first + up * r, first - up * (r * 0.7) + side * (r * 0.5), first - up * (r * 0.35)], true, String::new(), ""));
            out.push(("line", vec![first + up * r, first - up * (r * 0.7) - side * (r * 0.5), first - up * (r * 0.35)], true, String::new(), ""));
            out.push(("text", vec![first + up * (r * 1.3)], false, "N".into(), ""));
        }
        "scalebar" => {
            // 0, 1, 2 and 5 of a unit that comes out round.
            let ft = d.info.get("units").and_then(Value::as_str) == Some("ft");
            let one = own("size", 1000.0) * if ft { 0.3048 } else { 1.0 };
            let h = one * 0.12;
            for (i, (a, b)) in [(0., 1.), (1., 2.), (2., 5.)].into_iter().enumerate() {
                let q = |x: f64, y: f64| first + p2(x * one, y);
                out.push((if i % 2 == 0 { "ink" } else { "line" }, vec![q(a, 0.), q(b, 0.), q(b, h), q(a, h)], true, String::new(), ""));
            }
            let unit = own("size", 1000.0) / 1000.0;
            for x in [0., 1., 2., 5.] {
                let v = format!("{}", (x * unit * 100.0_f64).round() / 100.0);
                out.push(("text", vec![first + p2(x * one, h * 3.2)], false, if x == 5. { format!("{v} {}", if ft { "ft" } else { "m" }) } else { v }, ""));
            }
        }
        "batting" if pts.len() > 1 => {
            // Loops that lean over each other, like wool.
            let w = own("width", 100.0);
            for s in pts.windows(2) {
                let (u, l) = ((s[1] - s[0]).unit(), s[0].dist(s[1]));
                let n = (l / (w * 0.45)).round().clamp(1.0, 2000.0);
                let pitch = l / n;
                let k = (n * 16.0) as usize;
                let wave = (0..=k).map(|i| {
                    let t = i as f64 / 16.0;
                    let a = t * std::f64::consts::TAU;
                    s[0] + u * (t * pitch - (2.0 * a).sin() * pitch * 0.22).clamp(0.0, l) + u.left() * (a.cos() * -w / 2.0)
                });
                out.push(("line", wave.collect(), false, String::new(), ""));
                for y in [-w / 2.0, w / 2.0] {
                    out.push(("line", vec![s[0] + u.left() * y, s[1] + u.left() * y], false, String::new(), ""));
                }
            }
        }
        "break" if pts.len() > 1 => {
            let (a, b) = (pts[0], pts[1]);
            let (u, l) = ((b - a).unit(), a.dist(b));
            let k = own("size", (l * 0.1).clamp(60.0, 600.0));
            let m = a.lerp(b, 0.5);
            out.push(("line", vec![a - u * k, m - u * (k / 2.0), m - u * (k / 6.0) + u.left() * k, m + u * (k / 6.0) - u.left() * k, m + u * (k / 2.0), b + u * k], false, String::new(), ""));
        }
        "match" if pts.len() > 1 => {
            out.push(("match", vec![pts[0], pts[1]], false, String::new(), ""));
            let t = d.text(e, "text");
            out.push(("text", vec![pts[0].lerp(pts[1], 0.5)], false, if t.is_empty() { "MATCHLINE".into() } else { t.into() }, ""));
        }
        "viewref" => {
            let key = d.text(e, "to");
            let name = d.views.iter().find(|v| v["id"] == key).and_then(|v| v["name"].as_str()).unwrap_or("?");
            let on = d.views.iter().find(|s| s["kind"] == "sheet" && s["places"].as_array().into_iter().flatten().any(|p| p["key"] == format!("view:{key}") || p["view"] == key)).and_then(|s| s["number"].as_str());
            out.push(("tag", vec![first], false, on.map_or(name.to_string(), |n| format!("{name}\n{n}")), ""));
        }
        "spot" => {
            let to = pts.get(1).copied().unwrap_or(first + p2(700., 700.));
            let (x, y) = survey(d, first);
            out.push(("leader", vec![to, first], false, String::new(), ""));
            out.push(("text", vec![to], false, format!("N {y:.3}\nE {x:.3}"), ""));
        }
        _ => return None,
    }
    Some(out)
}

/// Dimensions from one origin: `mode` base puts a line for each point, further out every time; ord
/// writes only how far each point is.
pub fn from_origin(d: &Doc, e: &Elem, pts: &[P2], u: P2) -> Vec<(&'static str, Vec<P2>, String)> {
    let n = u.left();
    let off = d.num(e, "off");
    let base = pts[0].dot(n) + off;
    let foot = |p: P2, k: f64| u * p.dot(u) + n * (base + k);
    let mut out = vec![];
    let around = |v: f64| format!("{}{}{}", d.text(e, "prefix"), length(d, v), d.text(e, "suffix"));
    if d.text(e, "mode") == "ord" {
        for (i, p) in pts.iter().enumerate() {
            let f = foot(*p, 0.0);
            out.push(("ext", vec![*p, f], String::new()));
            out.push(("text", vec![f + n * (250.0 * if off < 0.0 { -1.0 } else { 1.0 })], if i == 0 { "0".into() } else { around((*p - pts[0]).dot(u)) }));
        }
        return out;
    }
    let step = Some(d.num(e, "gap")).filter(|g| *g > 0.0).unwrap_or(600.0) * if off < 0.0 { -1.0 } else { 1.0 };
    let mut far: Vec<P2> = pts[1..].to_vec();
    far.sort_by(|a, b| (*a - pts[0]).dot(u).abs().total_cmp(&(*b - pts[0]).dot(u).abs()));
    for (i, p) in far.iter().enumerate() {
        let k = step * i as f64;
        let (a, b) = (foot(pts[0], k), foot(*p, k));
        if a.dist(b) > 1.0 {
            out.push(("dim", vec![a, b], around(a.dist(b))));
            out.push(("ext", vec![*p, b], String::new()));
        }
    }
    if let Some(k) = far.len().checked_sub(1) {
        out.push(("ext", vec![pts[0], foot(pts[0], step * k as f64)], String::new()));
    }
    out
}

/// A plan in parts that fit their sheets: views with a part of the level each, matchlines where they
/// meet, and what lies on the other side.
pub fn split(d: &mut Doc, level: Id, cols: usize, rows: usize) -> Result<Vec<String>, String> {
    let (cols, rows) = (cols.clamp(1, 12), rows.clamp(1, 12));
    if cols * rows < 2 {
        return Err("two parts or more".into());
    }
    let name = d.level(level).ok_or("no such level")?.name.clone();
    let model = d.elems.values().filter(|e| e.level == level && !matches!(e.cat.as_str(), "site" | "terrain" | "lot" | "image" | "note")).flat_map(|e| e.path.iter().copied());
    let (lo, hi) = bounds(model).ok_or("there is nothing on this level")?;
    let (lo, hi) = (lo - p2(3000., 3000.), hi + p2(3000., 3000.));
    // Parts from before make room.
    let old: Vec<Value> = d.views.iter().filter(|v| v["partOf"] == level).map(|v| v["id"].clone()).collect();
    d.views.retain(|v| v["partOf"] != level);
    d.elems.retain(|_, e| !(e.cat == "note" && e.p.get("view").is_some_and(|v| old.contains(v))));
    let (w, h) = ((hi.x - lo.x) / cols as f64, (hi.y - lo.y) / rows as f64);
    let id = |x: usize, y: usize| format!("part-{level}-{}", y * cols + x + 1);
    let over = 400.0;
    let mut made = vec![];
    for y in 0..rows {
        for x in 0..cols {
            // The first part is the one at the top left.
            let a = p2(lo.x + w * x as f64, hi.y - h * (y + 1) as f64);
            let b = a + p2(w, h);
            let me = id(x, y);
            d.views.push(json!({"id": me, "kind": "callout", "level": level, "partOf": level, "name": format!("{name} {}/{}", y * cols + x + 1, cols * rows), "crop": [[a.x - over, a.y - over], [b.x + over, b.y + over]]}));
            let mut edge = |p: P2, q: P2, to: String, side: P2| {
                let mut note = |kind: &str, path: Vec<P2>, more: Value| {
                    let mut p = more.as_object().cloned().unwrap_or_default();
                    p.extend([("kind".into(), kind.into()), ("view".into(), me.clone().into())]);
                    d.add(Elem { cat: "note".into(), level, path, p, ..Default::default() });
                };
                note("match", vec![p, q], json!({}));
                note("viewref", vec![p.lerp(q, 0.25) - side * 900.0], json!({ "to": to }));
            };
            if x + 1 < cols { edge(p2(b.x, a.y), b, id(x + 1, y), p2(1., 0.)); }
            if x > 0 { edge(a, p2(a.x, b.y), id(x - 1, y), p2(-1., 0.)); }
            if y > 0 { edge(p2(a.x, b.y), b, id(x, y - 1), p2(0., 1.)); }
            if y + 1 < rows { edge(a, p2(b.x, a.y), id(x, y + 1), p2(0., -1.)); }
            made.push(id(x, y));
        }
    }
    Ok(made)
}

/// Pictures on walls for the 3D view: the element, its picture and its four corners (from below left).
pub fn decals(d: &Doc) -> Vec<Value> {
    d.elems.values().filter(|e| e.cat == "decal").filter_map(|e| {
        let w = e.host.and_then(|h| d.elems.get(&h)).filter(|w| w.path.len() > 1)?;
        let t = d.track(w);
        let (s, half) = (d.num(e, "at"), d.num(e, "width") / 2.0);
        let side = if d.flag(e, "flip") { -1.0 } else { 1.0 };
        let out = d.thickness(w) / 2.0 + 8.0;
        let q = |s: f64, z: f64| { let (p, u) = t.at(s); let p = p + u.left() * (out * side); [p.x, p.y, z] };
        let (z0, z1) = (d.base(w) + d.num(e, "sill"), d.base(w) + d.num(e, "sill") + d.num(e, "height"));
        // Seen from its side, the left comes first.
        let (a, b) = if side > 0.0 { (s + half, s - half) } else { (s - half, s + half) };
        Some(json!({"id": e.id, "level": w.level, "image": d.text(e, "image"), "quad": [q(a, z0), q(b, z0), q(b, z1), q(a, z1)]}))
    }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(d: &mut Doc, path: Vec<P2>, p: Value) -> Id {
        d.add(Elem { cat: "note".into(), level: 1, path, p: p.as_object().cloned().unwrap(), ..Default::default() })
    }

    #[test]
    fn lengths_are_written_in_the_units_of_the_project() {
        let mut d = Doc::default();
        assert_eq!(length(&d, 1234.4), "1234");
        d.info.insert("units".into(), json!("m"));
        assert_eq!(length(&d, 1234.4), "1.234");
        d.info.insert("units".into(), json!("ft"));
        for (mm, want) in [(3048., "10'-0\""), (1219.2 + 15.875, "4'-0 5/8\""), (304.79, "1'-0\""), (12.7, "0'-0 1/2\"")] {
            assert_eq!(length(&d, mm), want);
        }
    }

    #[test]
    fn points_are_read_in_the_survey() {
        let mut d = Doc::default();
        d.info.insert("base".into(), json!({"x": 1000, "y": 2000, "e": 200000, "n": 550000, "h": 34.5}));
        assert_eq!(survey(&d, p2(4000., 6000.)), (200003., 550004.));
        // North a quarter turn clockwise from up is to the right: what lies right lies north.
        d.info.insert("north".into(), json!(90));
        let (e, n) = survey(&d, p2(4000., 2000.));
        assert!((e - 200000.).abs() < 1e-6 && (n - 550003.).abs() < 1e-6, "{e} {n}");
        assert_eq!(datum(&d), 34.5);
    }

    #[test]
    fn dimensions_run_from_an_origin() {
        let mut d = Doc::default();
        note(&mut d, vec![p2(0., 0.), p2(5000., 0.), p2(2000., 0.)], json!({"kind": "dim", "along": "x", "off": -1000, "mode": "base", "suffix": " ±5"}));
        let s = crate::notes::shapes(&d, "", 1);
        let dims: Vec<_> = s.iter().filter(|s| s.kind == "dim").collect();
        assert_eq!(dims.iter().map(|s| s.text.as_str()).collect::<Vec<_>>(), ["2000 ±5", "5000 ±5"]);
        assert_eq!((dims[0].pts[0].y, dims[1].pts[0].y), (-1000., -1600.));
        let mut d = Doc::default();
        note(&mut d, vec![p2(0., 0.), p2(2000., 0.), p2(5000., 0.)], json!({"kind": "dim", "along": "x", "off": 1000, "mode": "ord"}));
        let t: Vec<String> = crate::notes::shapes(&d, "", 1).into_iter().map(|s| s.text).filter(|t| !t.is_empty()).collect();
        assert_eq!(t, ["0", "2000", "5000"]);
    }

    #[test]
    fn every_detail_and_symbol_is_drawn() {
        for (id, _, _, w, h) in DETAILS {
            let s = detail(id, *w, *h);
            assert!(!s.is_empty() && s.iter().all(|s| s.3.iter().all(|p| p.x.is_finite() && p.y.is_finite())), "{id}");
            let (lo, hi) = bounds(s.iter().filter(|s| s.0 != "axis").flat_map(|s| s.3.iter().copied())).unwrap();
            assert!(hi.x - lo.x > w * 0.5 && hi.x - lo.x < w * 1.7 && hi.y - lo.y > h * 0.4 && hi.y - lo.y < h * 1.7, "{id} {lo:?} {hi:?}");
        }
        let mut d = Doc::default();
        for (kind, n) in [("north", 1), ("scalebar", 1), ("batting", 2), ("break", 2), ("match", 2), ("viewref", 1), ("spot", 1), ("mask", 3), ("detail", 1)] {
            let id = note(&mut d, vec![p2(0., 0.), p2(3000., 0.), p2(3000., 3000.)][..n].to_vec(), json!({ "kind": kind, "part": "brick" }));
            assert!(crate::notes::shapes(&d, "", 1).iter().any(|s| s.id == id), "{kind}");
        }
        // What hides the model lies under the other notes.
        assert_eq!(crate::notes::shapes(&d, "", 1)[0].kind, "mask");
    }

    #[test]
    fn a_plan_goes_out_in_parts() {
        let mut d = Doc::default();
        d.add(Elem { cat: "wall".into(), ty: "w-ext".into(), level: 1, path: vec![p2(0., 0.), p2(60000., 0.)], ..Default::default() });
        d.add(Elem { cat: "wall".into(), ty: "w-ext".into(), level: 1, path: vec![p2(0., 0.), p2(0., 20000.)], ..Default::default() });
        let made = split(&mut d, 1, 2, 1).unwrap();
        assert_eq!(made.len(), 2);
        let v = d.views[0].clone();
        let s = crate::sheet::drawing(&d, &v, &Default::default());
        assert!(s.iter().any(|s| s.kind == "match") && s.iter().any(|s| s.text.contains("2/2")));
        let (lo, hi) = bounds(s.iter().flat_map(|s| s.pts.iter().copied())).unwrap();
        assert!(lo.x >= -3400. && hi.x <= 30400.1, "{lo:?} {hi:?}");
        // Again: the old ones go.
        split(&mut d, 1, 3, 2).unwrap();
        assert_eq!(d.views.len(), 6);
        assert_eq!(d.elems.values().filter(|e| e.cat == "note").count(), 2 * 14);
        assert!(split(&mut d, 1, 1, 1).is_err());
    }
}
