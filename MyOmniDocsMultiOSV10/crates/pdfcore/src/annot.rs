//! Annotations: read them as JSON, write them as real annotation dictionaries with appearance streams.

use crate::content::{color_hex, n, parse_color, rgb_op};
use crate::geom::View;
use crate::obj::{decode_text, flate_stream, name, nums, text, Dict, Model, Obj};
use crate::text::r2;
use serde_json::{json, Value};

const TYPES: [(&str, &str); 14] = [
    ("highlight", "Highlight"),
    ("underline", "Underline"),
    ("strikeout", "StrikeOut"),
    ("squiggly", "Squiggly"),
    ("text", "Text"),
    ("freeText", "FreeText"),
    ("ink", "Ink"),
    ("square", "Square"),
    ("circle", "Circle"),
    ("line", "Line"),
    ("arrow", "Line"),
    ("stamp", "Stamp"),
    ("image", "Stamp"),
    ("link", "Link"),
];

/// Make every entry of every page's `/Annots` an indirect object so it has a stable id.
pub fn normalize(m: &mut Model) {
    for p in m.pages.clone() {
        let annots = match m.dict(p).and_then(|d| d.get("Annots")) {
            Some(Obj::Array(a)) => a.clone(),
            Some(Obj::Ref(r)) => match m.get(*r) {
                Some(Obj::Array(a)) => a.clone(),
                _ => continue,
            },
            _ => continue,
        };
        let mut out = Vec::new();
        for a in annots {
            match a {
                Obj::Dict(d) => out.push(Obj::Ref(m.add(d))),
                Obj::Ref(_) => out.push(a),
                _ => {}
            }
        }
        if let Some(d) = m.dict_mut(p) {
            d.set("Annots", Obj::Array(out));
        }
    }
}

fn annot_refs(m: &Model, page: u32) -> Vec<u32> {
    m.dict(page)
        .and_then(|d| m.rarray(d.get("Annots")))
        .map(|a| a.iter().filter_map(|o| o.as_ref_id()).collect())
        .unwrap_or_default()
}

fn annot_id(m: &Model, id: u32) -> String {
    m.dict(id)
        .and_then(|d| d.get("NM"))
        .and_then(|o| m.resolve(o).as_str_bytes())
        .map(decode_text)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| id.to_string())
}

/// Locate an annotation by id: (page index, object number).
pub fn find(m: &Model, id: &str) -> Option<(usize, u32)> {
    for (pi, &p) in m.pages.iter().enumerate() {
        for a in annot_refs(m, p) {
            if annot_id(m, a) == id {
                return Some((pi, a));
            }
        }
    }
    None
}

fn str_of(m: &Model, d: &Dict, k: &str) -> String {
    d.get(k).and_then(|o| m.resolve(o).as_str_bytes()).map(decode_text).unwrap_or_default()
}

fn color_of(m: &Model, o: Option<&Obj>) -> Option<[f64; 3]> {
    let a = m.rarray(o)?;
    let v: Vec<f64> = a.iter().filter_map(|x| m.resolve(x).as_f64()).collect();
    match v.len() {
        1 => Some([v[0]; 3]),
        3 => Some([v[0], v[1], v[2]]),
        4 => {
            let k = 1.0 - v[3];
            Some([(1.0 - v[0]) * k, (1.0 - v[1]) * k, (1.0 - v[2]) * k])
        }
        _ => None,
    }
}

/// Font size and fill color from a default-appearance string.
fn parse_da(da: &str) -> (Option<f64>, Option<[f64; 3]>) {
    let toks: Vec<&str> = da.split_whitespace().collect();
    let mut size = None;
    let mut color = None;
    for (i, t) in toks.iter().enumerate() {
        let num = |k: usize| toks.get(i.wrapping_sub(k)).and_then(|s| s.parse::<f64>().ok());
        match *t {
            "Tf" => size = num(1),
            "rg" => {
                if let (Some(r), Some(g), Some(b)) = (num(3), num(2), num(1)) {
                    color = Some([r, g, b]);
                }
            }
            "g" => color = num(1).map(|g| [g; 3]),
            _ => {}
        }
    }
    (size, color)
}

/// Resolve a destination (explicit array or a name) to a page index.
pub fn dest_page(m: &Model, o: &Obj) -> Option<usize> {
    match m.resolve(o) {
        Obj::Array(a) => match a.first()? {
            Obj::Ref(r) => m.pages.iter().position(|p| p == r),
            Obj::Int(i) => usize::try_from(*i).ok(),
            _ => None,
        },
        Obj::Dict(d) => dest_page(m, d.get("D")?),
        Obj::Name(nm) => {
            let dests = m.catalog().and_then(|c| m.rdict(c.get("Dests")?))?;
            dest_page(m, dests.0.iter().find(|(k, _)| k == nm).map(|(_, v)| v)?)
        }
        Obj::Str(s) => {
            let tree = m.catalog().and_then(|c| m.rdict(c.get("Names")?)).and_then(|n| m.rdict(n.get("Dests")?))?;
            let v = name_tree_get(m, tree, s, 0)?;
            dest_page(m, &v)
        }
        _ => None,
    }
}

fn name_tree_get(m: &Model, node: &Dict, key: &[u8], depth: u32) -> Option<Obj> {
    if depth > 32 {
        return None;
    }
    if let Some(names) = m.rarray(node.get("Names")) {
        for pair in names.chunks(2) {
            if pair.len() == 2 && m.resolve(&pair[0]).as_str_bytes() == Some(key) {
                return Some(pair[1].clone());
            }
        }
    }
    for kid in m.rarray(node.get("Kids")).into_iter().flatten() {
        if let Some(k) = m.rdict(kid) {
            if let Some(v) = name_tree_get(m, k, key, depth + 1) {
                return Some(v);
            }
        }
    }
    None
}

fn nums_of(m: &Model, o: Option<&Obj>) -> Vec<f64> {
    m.rarray(o).map(|a| a.iter().filter_map(|x| m.resolve(x).as_f64()).collect()).unwrap_or_default()
}

/// Annotations of one page as JSON.
pub fn read(m: &Model, pi: usize) -> Vec<Value> {
    let Some(&page) = m.pages.get(pi) else { return Vec::new() };
    let view = View::of(m, page);
    let mut out = Vec::new();
    for a in annot_refs(m, page) {
        let Some(d) = m.dict(a) else { continue };
        let Some(sub) = d.name("Subtype") else { continue };
        let Some(&(mut ty, _)) = TYPES.iter().find(|(_, s)| s.as_bytes() == sub) else { continue };
        if ty == "stamp" && d.name("Name") == Some(b"Picture".as_slice()) {
            ty = "image";
        }
        if ty == "line" {
            let le = m.rarray(d.get("LE")).map(|a| a.iter().any(|x| matches!(m.resolve(x), Obj::Name(n) if n != b"None")));
            if le == Some(true) {
                ty = "arrow";
            }
        }
        let Some(rect) = m.rect(d.get("Rect")) else { continue };
        let mut v = json!({
            "id": annot_id(m, a),
            "page": pi,
            "type": ty,
            "rect": view.rect_to_view(rect).map(r2),
            "opacity": m.rnum(d.get("CA")).unwrap_or(1.0),
            "contents": str_of(m, d, "Contents"),
            "author": str_of(m, d, "T"),
        });
        let mut color = color_of(m, d.get("C"));
        if ty == "freeText" {
            let (size, c) = parse_da(&str_of(m, d, "DA"));
            if let Some(s) = size {
                v["fontSize"] = json!(s);
            }
            color = c.or(color);
        }
        v["color"] = json!(color.map(color_hex).unwrap_or_else(|| "#000000".into()));
        let w = d
            .get("BS")
            .and_then(|b| m.rdict(b))
            .and_then(|b| m.rnum(b.get("W")))
            .or_else(|| m.rarray(d.get("Border")).and_then(|a| a.get(2)).and_then(|x| m.resolve(x).as_f64()));
        if let Some(w) = w {
            v["width"] = json!(w);
        }
        let q = nums_of(m, d.get("QuadPoints"));
        if !q.is_empty() {
            let quads: Vec<[f64; 4]> = q
                .chunks_exact(8)
                .map(|c| {
                    let pts: Vec<(f64, f64)> = (0..4).map(|i| view.to_view(c[i * 2], c[i * 2 + 1])).collect();
                    let x0 = pts.iter().map(|p| p.0).fold(f64::MAX, f64::min);
                    let y0 = pts.iter().map(|p| p.1).fold(f64::MAX, f64::min);
                    let x1 = pts.iter().map(|p| p.0).fold(f64::MIN, f64::max);
                    let y1 = pts.iter().map(|p| p.1).fold(f64::MIN, f64::max);
                    [r2(x0), r2(y0), r2(x1 - x0), r2(y1 - y0)]
                })
                .collect();
            v["quads"] = json!(quads);
        }
        if let Some(ink) = m.rarray(d.get("InkList")) {
            let strokes: Vec<Vec<[f64; 2]>> = ink
                .iter()
                .map(|s| {
                    nums_of(m, Some(s))
                        .chunks_exact(2)
                        .map(|p| {
                            let (x, y) = view.to_view(p[0], p[1]);
                            [r2(x), r2(y)]
                        })
                        .collect()
                })
                .collect();
            v["points"] = json!(strokes);
        }
        let l = nums_of(m, d.get("L"));
        if l.len() == 4 {
            let (x1, y1) = view.to_view(l[0], l[1]);
            let (x2, y2) = view.to_view(l[2], l[3]);
            v["points"] = json!([[[r2(x1), r2(y1)], [r2(x2), r2(y2)]]]);
        }
        if let Some(act) = d.get("A").and_then(|o| m.rdict(o)) {
            if act.is_type("S", "URI") {
                v["uri"] = json!(str_of(m, act, "URI"));
            } else if act.is_type("S", "GoTo") {
                if let Some(p) = act.get("D").and_then(|o| dest_page(m, o)) {
                    v["dest"] = json!(p);
                }
            }
        }
        if let Some(p) = d.get("Dest").and_then(|o| dest_page(m, o)) {
            v["dest"] = json!(p);
        }
        out.push(v);
    }
    out
}

fn f(v: &Value, k: &str) -> Option<f64> {
    v.get(k).and_then(|x| x.as_f64())
}

fn rect4(v: &Value) -> Option<[f64; 4]> {
    let a = v.as_array()?;
    if a.len() < 4 {
        return None;
    }
    Some([a[0].as_f64()?, a[1].as_f64()?, a[2].as_f64()?, a[3].as_f64()?])
}

fn norm(r: [f64; 4]) -> [f64; 4] {
    let (x0, x1) = (r[0].min(r[0] + r[2]), r[0].max(r[0] + r[2]));
    let (y0, y1) = (r[1].min(r[1] + r[3]), r[1].max(r[1] + r[3]));
    [x0, y0, x1 - x0, y1 - y0]
}

fn strokes(v: &Value) -> Vec<Vec<(f64, f64)>> {
    v.get("points")
        .and_then(|p| p.as_array())
        .map(|ss| {
            ss.iter()
                .filter_map(|s| s.as_array())
                .map(|s| {
                    s.iter()
                        .filter_map(|p| {
                            let p = p.as_array()?;
                            Some((p.first()?.as_f64()?, p.get(1)?.as_f64()?))
                        })
                        .collect::<Vec<_>>()
                })
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default()
}

fn bbox_of(points: impl Iterator<Item = (f64, f64)>, pad: f64) -> Option<[f64; 4]> {
    let (mut x0, mut y0, mut x1, mut y1) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
    for (x, y) in points {
        x0 = x0.min(x);
        y0 = y0.min(y);
        x1 = x1.max(x);
        y1 = y1.max(y);
    }
    (x0 <= x1).then_some([x0 - pad, y0 - pad, x1 - x0 + 2.0 * pad, y1 - y0 + 2.0 * pad])
}

fn ellipse(x: f64, y: f64, w: f64, h: f64) -> String {
    let k = 0.5523;
    let (cx, cy, rx, ry) = (x + w / 2.0, y + h / 2.0, w / 2.0, h / 2.0);
    format!(
        "{} {} m {} {} {} {} {} {} c {} {} {} {} {} {} c {} {} {} {} {} {} c {} {} {} {} {} {} c h ",
        n(cx + rx), n(cy),
        n(cx + rx), n(cy + ry * k), n(cx + rx * k), n(cy + ry), n(cx), n(cy + ry),
        n(cx - rx * k), n(cy + ry), n(cx - rx), n(cy + ry * k), n(cx - rx), n(cy),
        n(cx - rx), n(cy - ry * k), n(cx - rx * k), n(cy - ry), n(cx), n(cy - ry),
        n(cx + rx * k), n(cy - ry), n(cx + rx), n(cy - ry * k), n(cx + rx), n(cy),
    )
}

/// Build (or rebuild into `base`) the annotation dictionary for `v` on page `pi`.
fn build(m: &mut Model, pi: usize, v: &Value, nm: &str, base: Option<Dict>) -> Result<Dict, String> {
    let page = *m.pages.get(pi).ok_or("page out of range")?;
    let view = View::of(m, page);
    let ty = v.get("type").and_then(|t| t.as_str()).ok_or("annot.type missing")?;
    let sub = TYPES.iter().find(|(t, _)| *t == ty).ok_or_else(|| format!("unknown annotation type: {ty}"))?.1;
    let default_color = match ty {
        "highlight" => "#ffeb3b",
        "freeText" | "link" => "#000000",
        "text" => "#ffd54f",
        "underline" | "squiggly" => "#1e88e5",
        _ => "#e53935",
    };
    let color = v
        .get("color")
        .and_then(|c| c.as_str())
        .and_then(parse_color)
        .unwrap_or_else(|| parse_color(default_color).unwrap_or([0.0; 3]));
    let opacity = f(v, "opacity").unwrap_or(1.0).clamp(0.0, 1.0);
    let lw = f(v, "width").unwrap_or(match ty {
        "ink" | "line" | "arrow" | "square" | "circle" => 2.0,
        _ => 1.0,
    });
    let fs = f(v, "fontSize").unwrap_or(12.0).max(1.0);
    let contents = v.get("contents").and_then(|c| c.as_str()).unwrap_or("");
    let rect_in = v.get("rect").and_then(rect4).map(norm);
    let mut quads: Vec<[f64; 4]> = v
        .get("quads")
        .and_then(|q| q.as_array())
        .map(|a| a.iter().filter_map(rect4).map(norm).collect())
        .unwrap_or_default();
    let ink = strokes(v);

    // The annotation's box in view space.
    let vr = match ty {
        "highlight" | "underline" | "strikeout" | "squiggly" => {
            if quads.is_empty() {
                quads.push(rect_in.ok_or("annot.quads or annot.rect required")?);
            }
            bbox_of(quads.iter().flat_map(|q| [(q[0], q[1]), (q[0] + q[2], q[1] + q[3])]), 0.0).unwrap_or([0.0; 4])
        }
        "ink" => bbox_of(ink.iter().flatten().copied(), lw / 2.0 + 1.0).or(rect_in).ok_or("annot.points required")?,
        "line" | "arrow" => {
            let pts = ink.first().filter(|s| s.len() >= 2).ok_or("annot.points needs two points")?;
            let pad = lw * 2.0 + if ty == "arrow" { (lw * 4.0).max(8.0) } else { 1.0 };
            bbox_of(pts.iter().take(2).copied(), pad).unwrap_or([0.0; 4])
        }
        "text" => {
            let r = rect_in.ok_or("annot.rect required")?;
            [r[0], r[1], if r[2] < 4.0 { 24.0 } else { r[2] }, if r[3] < 4.0 { 24.0 } else { r[3] }]
        }
        _ => rect_in.ok_or("annot.rect required")?,
    };
    let vr = [vr[0], vr[1], vr[2].max(1.0), vr[3].max(1.0)];
    let (bw, bh) = (vr[2], vr[3]);
    let lx = |x: f64| x - vr[0];
    let ly = |y: f64| vr[1] + vr[3] - y;

    // Appearance stream in a y-up space aligned with the view.
    let mut res = Dict::new();
    let mut gs = Dict::new().with("Type", name("ExtGState")).with("CA", opacity).with("ca", opacity);
    if ty == "highlight" {
        gs.set("BM", name("Multiply"));
    }
    res.set("ExtGState", Dict::new().with("GS0", gs));
    let mut c = String::from("/GS0 gs\n");
    match ty {
        "highlight" => {
            c += &rgb_op(color, false);
            c.push('\n');
            for q in &quads {
                c += &format!("{} {} {} {} re f\n", n(lx(q[0])), n(ly(q[1] + q[3])), n(q[2]), n(q[3]));
            }
        }
        "underline" | "strikeout" | "squiggly" => {
            c += &rgb_op(color, true);
            c.push('\n');
            for q in &quads {
                let t = (q[3] / 16.0).max(0.6);
                c += &format!("{} w\n", n(t));
                let (x0, x1) = (lx(q[0]), lx(q[0] + q[2]));
                match ty {
                    "underline" => {
                        let y = ly(q[1] + q[3]) + t;
                        c += &format!("{} {} m {} {} l S\n", n(x0), n(y), n(x1), n(y));
                    }
                    "strikeout" => {
                        let y = ly(q[1] + q[3] * 0.55);
                        c += &format!("{} {} m {} {} l S\n", n(x0), n(y), n(x1), n(y));
                    }
                    _ => {
                        let base = ly(q[1] + q[3]) + t;
                        let step = (t * 2.5).max(1.5);
                        let mut x = x0;
                        let mut up = true;
                        c += &format!("{} {} m ", n(x), n(base));
                        while x < x1 {
                            x = (x + step).min(x1);
                            c += &format!("{} {} l ", n(x), n(if up { base + step } else { base }));
                            up = !up;
                        }
                        c += "S\n";
                    }
                }
            }
        }
        "text" => {
            c += &format!(
                "{}\n0.3 0.3 0.3 RG 1 w\n0.5 0.5 {} {} re B\n",
                rgb_op(color, false),
                n(bw - 1.0),
                n(bh - 1.0)
            );
            for i in 1..4 {
                let y = bh * (1.0 - i as f64 * 0.22);
                c += &format!("{} {} m {} {} l S\n", n(bw * 0.2), n(y), n(bw * 0.8), n(y));
            }
        }
        "freeText" => {
            let mut fw = crate::fonts::Writer::new(false);
            let mut names = crate::fonts::FormFonts::default();
            let lines = crate::fonts::wrap(contents, fs, bw - 4.0, &mut |s| fw.shape(m, s).w);
            c += &format!("0 0 {} {} re W n\nBT\n{}\n", n(bw), n(bh), rgb_op(color, false));
            c += &format!("2 {} Td\n{} TL\n", n(bh - 2.0 - fs * 0.85), n(fs * 1.2));
            for (i, l) in lines.iter().enumerate() {
                if i > 0 {
                    c += "T*\n";
                }
                let s = fw.shape(m, l);
                c += &format!("/{} {} Tf {} Tj\n", names.name(s.font), n(fs), s.show());
            }
            c += "ET\n";
            res.set("Font", names.dict());
        }
        "ink" => {
            c += &format!("{} {} w 1 J 1 j\n", rgb_op(color, true), n(lw));
            for s in &ink {
                for (i, (x, y)) in s.iter().enumerate() {
                    c += &format!("{} {} {} ", n(lx(*x)), n(ly(*y)), if i == 0 { "m" } else { "l" });
                }
                if s.len() == 1 {
                    c += &format!("{} {} l ", n(lx(s[0].0) + 0.01), n(ly(s[0].1)));
                }
                c += "S\n";
            }
        }
        "square" => {
            let h = lw / 2.0;
            c += &format!(
                "{} {} w\n{} {} {} {} re S\n",
                rgb_op(color, true),
                n(lw),
                n(h),
                n(h),
                n((bw - lw).max(0.0)),
                n((bh - lw).max(0.0))
            );
        }
        "circle" => {
            let h = lw / 2.0;
            c += &format!("{} {} w\n", rgb_op(color, true), n(lw));
            c += &ellipse(h, h, (bw - lw).max(0.0), (bh - lw).max(0.0));
            c += "S\n";
        }
        "line" | "arrow" => {
            let p = &ink[0];
            let (x1, y1, x2, y2) = (lx(p[0].0), ly(p[0].1), lx(p[1].0), ly(p[1].1));
            c += &format!("{} {} w 1 J 1 j\n{} {} m {} {} l S\n", rgb_op(color, true), n(lw), n(x1), n(y1), n(x2), n(y2));
            if ty == "arrow" {
                let ang = (y2 - y1).atan2(x2 - x1);
                let len = (lw * 4.0).max(8.0);
                let a1 = ang + std::f64::consts::PI * 5.0 / 6.0;
                let a2 = ang - std::f64::consts::PI * 5.0 / 6.0;
                c += &format!(
                    "{} {} m {} {} l {} {} l S\n",
                    n(x2 + len * a1.cos()),
                    n(y2 + len * a1.sin()),
                    n(x2),
                    n(y2),
                    n(x2 + len * a2.cos()),
                    n(y2 + len * a2.sin())
                );
            }
        }
        "image" => {
            // A picture (a hand-drawn or typed signature, initials, a scanned seal): the new picture,
            // or the one the annotation already shows.
            let img = match v.get("image").and_then(|i| i.as_str()).filter(|s| !s.is_empty()) {
                Some(s) => {
                    use base64::Engine as _;
                    let s = s.find(";base64,").map(|i| &s[i + 8..]).unwrap_or(s);
                    let data = base64::engine::general_purpose::STANDARD.decode(s.trim()).map_err(|e| format!("annot.image: {e}"))?;
                    crate::images::image_object(m, &data, "")?.0
                }
                None => base
                    .as_ref()
                    .and_then(|b| b.get("AP"))
                    .and_then(|ap| m.rdict(ap))
                    .and_then(|ap| ap.get("N"))
                    .and_then(|o| o.as_ref_id())
                    .and_then(|s| m.dict(s))
                    .and_then(|sd| sd.get("Resources").and_then(|r| m.rdict(r)))
                    .and_then(|r| r.get("XObject").and_then(|x| m.rdict(x)))
                    .and_then(|x| x.get("Im0"))
                    .and_then(|o| o.as_ref_id())
                    .ok_or("annot.image missing")?,
            };
            c += &format!("q {} 0 0 {} 0 0 cm /Im0 Do Q\n", n(bw), n(bh));
            res.set("XObject", Dict::new().with("Im0", Obj::Ref(img)));
        }
        "stamp" => {
            let label = if contents.trim().is_empty() { "STAMP".to_string() } else { contents.trim().to_uppercase() };
            let mut fw = crate::fonts::Writer::new(true);
            let shaped = fw.shape(m, &label);
            let tw = shaped.w.max(1.0);
            let size = (bh * 0.55).min((bw - 16.0).max(4.0) * 1000.0 / tw).max(4.0);
            let x = (bw - tw * size / 1000.0) / 2.0;
            let y = (bh - size * 0.7) / 2.0;
            c += &format!(
                "{} 2.5 w\n2 2 {} {} re S\nBT /F1 {} Tf {} {} {} Td {} Tj ET\n",
                rgb_op(color, true),
                n(bw - 4.0),
                n(bh - 4.0),
                n(size),
                rgb_op(color, false),
                n(x),
                n(y),
                shaped.show()
            );
            res.set("Font", Dict::new().with("F1", Obj::Ref(shaped.font)));
        }
        _ => {}
    }

    let user = view.rect_to_user(vr);
    let mut d = base.unwrap_or_default();
    d.set("Type", name("Annot"));
    d.set("Subtype", name(sub));
    d.set("Rect", nums(&user));
    d.set("P", Obj::Ref(page));
    d.set("NM", text(nm));
    d.set("F", 4);
    d.set("Contents", text(contents));
    if let Some(a) = v.get("author").and_then(|a| a.as_str()) {
        d.set("T", text(a));
    }
    if opacity < 1.0 {
        d.set("CA", opacity);
    } else {
        d.remove("CA");
    }
    if ty == "freeText" {
        d.remove("C");
        d.remove("RC");
        d.set("DA", Obj::Str(format!("/Helv {} Tf {}", n(fs), rgb_op(color, false)).into_bytes()));
    } else if ty != "link" {
        d.set("C", nums(&color));
    }
    if matches!(ty, "ink" | "line" | "arrow" | "square" | "circle") {
        d.set("BS", Dict::new().with("W", lw).with("S", name("S")));
    }
    if !quads.is_empty() && matches!(ty, "highlight" | "underline" | "strikeout" | "squiggly") {
        let mut qp = Vec::new();
        for q in &quads {
            for (x, y) in [(q[0], q[1]), (q[0] + q[2], q[1]), (q[0], q[1] + q[3]), (q[0] + q[2], q[1] + q[3])] {
                let (ux, uy) = view.to_user(x, y);
                qp.push(ux);
                qp.push(uy);
            }
        }
        d.set("QuadPoints", nums(&qp));
    }
    match ty {
        "ink" => {
            let list: Vec<Obj> = ink
                .iter()
                .map(|s| {
                    nums(&s.iter().flat_map(|&(x, y)| {
                        let (a, b) = view.to_user(x, y);
                        [a, b]
                    }).collect::<Vec<_>>())
                })
                .collect();
            d.set("InkList", Obj::Array(list));
        }
        "line" | "arrow" => {
            let p = &ink[0];
            let (a, b) = view.to_user(p[0].0, p[0].1);
            let (cx, cy) = view.to_user(p[1].0, p[1].1);
            d.set("L", nums(&[a, b, cx, cy]));
            d.set("LE", Obj::Array(vec![name("None"), name(if ty == "arrow" { "OpenArrow" } else { "None" })]));
        }
        "image" => {
            d.set("Name", name("Picture"));
        }
        "text" => {
            d.set("Name", name("Comment"));
            d.set("Open", false);
        }
        "link" => {
            d.set("Border", Obj::Array(vec![Obj::Int(0), Obj::Int(0), Obj::Int(0)]));
            d.remove("A");
            d.remove("Dest");
            if let Some(u) = v.get("uri").and_then(|u| u.as_str()).filter(|u| !u.is_empty()) {
                d.set("A", Dict::new().with("S", name("URI")).with("URI", Obj::Str(u.as_bytes().to_vec())));
            } else if let Some(p) = v.get("dest").and_then(|p| p.as_u64()) {
                let target = *m.pages.get(p as usize).ok_or("annot.dest out of range")?;
                d.set("Dest", Obj::Array(vec![Obj::Ref(target), name("XYZ"), Obj::Null, Obj::Null, Obj::Null]));
            }
        }
        _ => {}
    }
    if ty == "link" {
        d.remove("AP");
    } else {
        let form = Dict::new()
            .with("Type", name("XObject"))
            .with("Subtype", name("Form"))
            .with("BBox", nums(&[0.0, 0.0, bw, bh]))
            .with("Matrix", nums(&view.rot_matrix()))
            .with("Resources", res);
        let ap = m.add(flate_stream(form, c.as_bytes()));
        d.set("AP", Dict::new().with("N", Obj::Ref(ap)));
        d.remove("AS");
    }
    Ok(d)
}

fn page_of(m: &Model, v: &Value) -> Result<usize, String> {
    let p = v.get("page").and_then(|p| p.as_u64()).ok_or("annot.page missing")? as usize;
    if p >= m.pages.len() {
        return Err("annot.page out of range".into());
    }
    Ok(p)
}

/// Add an annotation; returns its id.
pub fn add(m: &mut Model, v: &Value) -> Result<String, String> {
    let pi = page_of(m, v)?;
    let id = m.alloc();
    let nm = match v.get("id").and_then(|i| i.as_str()).filter(|s| !s.is_empty()) {
        Some(s) if find(m, s).is_none() => s.to_string(),
        _ => format!("annot-{id}"),
    };
    let d = build(m, pi, v, &nm, None)?;
    m.objs.insert(id, Obj::Dict(d));
    let page = m.pages[pi];
    let mut list: Vec<Obj> = annot_refs(m, page).into_iter().map(Obj::Ref).collect();
    list.push(Obj::Ref(id));
    if let Some(pd) = m.dict_mut(page) {
        pd.set("Annots", Obj::Array(list));
    }
    Ok(nm)
}

/// Update an annotation in place (it may move to another page).
pub fn update(m: &mut Model, v: &Value) -> Result<(), String> {
    let id = v.get("id").and_then(|i| i.as_str()).ok_or("annot.id missing")?;
    let (old_pi, obj) = find(m, id).ok_or_else(|| format!("no annotation {id}"))?;
    let pi = v.get("page").and_then(|p| p.as_u64()).map(|p| p as usize).unwrap_or(old_pi);
    if pi >= m.pages.len() {
        return Err("annot.page out of range".into());
    }
    let base = m.dict(obj).cloned();
    let d = build(m, pi, v, id, base)?;
    m.objs.insert(obj, Obj::Dict(d));
    if pi != old_pi {
        detach(m, old_pi, obj);
        let page = m.pages[pi];
        let mut list: Vec<Obj> = annot_refs(m, page).into_iter().map(Obj::Ref).collect();
        list.push(Obj::Ref(obj));
        if let Some(pd) = m.dict_mut(page) {
            pd.set("Annots", Obj::Array(list));
        }
    }
    Ok(())
}

fn detach(m: &mut Model, pi: usize, obj: u32) {
    let page = m.pages[pi];
    let popup = m.dict(obj).and_then(|d| d.get("Popup")).and_then(|p| p.as_ref_id());
    let list: Vec<Obj> = annot_refs(m, page)
        .into_iter()
        .filter(|&a| a != obj && Some(a) != popup)
        .map(Obj::Ref)
        .collect();
    if let Some(pd) = m.dict_mut(page) {
        pd.set("Annots", Obj::Array(list));
    }
}

pub fn remove(m: &mut Model, id: &str) -> Result<(), String> {
    let (pi, obj) = find(m, id).ok_or_else(|| format!("no annotation {id}"))?;
    detach(m, pi, obj);
    Ok(())
}

/// Give annotations copied onto a new page their own objects and ids.
pub fn clone_for_page(m: &mut Model, from_page: u32, to_page: u32) {
    let mut list = Vec::new();
    for a in annot_refs(m, from_page) {
        let Some(mut d) = m.dict(a).cloned() else { continue };
        if d.is_type("Subtype", "Popup") || d.is_type("Subtype", "Widget") {
            continue;
        }
        d.remove("Popup");
        d.remove("Parent");
        d.set("P", Obj::Ref(to_page));
        let id = m.alloc();
        d.set("NM", text(&format!("annot-{id}")));
        m.objs.insert(id, Obj::Dict(d));
        list.push(Obj::Ref(id));
    }
    if let Some(pd) = m.dict_mut(to_page) {
        if list.is_empty() {
            pd.remove("Annots");
        } else {
            pd.set("Annots", Obj::Array(list));
        }
    }
}
