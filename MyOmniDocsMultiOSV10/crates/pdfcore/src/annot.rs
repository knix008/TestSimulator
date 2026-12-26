//! Annotations: read them as JSON, write them as real annotation dictionaries with appearance streams.

use crate::content::{color_hex, n, parse_color, rgb_op};
use crate::geom::View;
use crate::obj::{decode_text, flate_stream, name, nums, text, Dict, Model, Obj};
use crate::text::r2;
use serde_json::{json, Value};

/// Marks an annotation whose look this module made: the editor draws such ones itself, the others
/// (made elsewhere) are drawn with the look they came with.
const OWN: &str = "OmniLook";

/// Annotations that are no notes: not listed.
const UNLISTED: [&[u8]; 5] = [b"Popup", b"Widget", b"TrapNet", b"PrinterMark", b"Screen"];

const TYPES: [(&str, &str); 20] = [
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
    ("polygon", "Polygon"),
    ("polyLine", "PolyLine"),
    ("caret", "Caret"),
    ("redact", "Redact"),
    ("file", "FileAttachment"),
    ("sound", "Sound"),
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

pub(crate) fn annot_id(m: &Model, id: u32) -> String {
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

/// Whether an annotation is drawn with the page, with the look it has in the file.
pub fn drawn(m: &Model, id: u32) -> bool {
    let Some(d) = m.dict(id) else { return false };
    let flags = m.rnum(d.get("F")).unwrap_or(0.0) as i64;
    if flags & (2 | 32) != 0 || d.contains(OWN) || d.contains("IRT") && !d.is_type("RT", "Group") {
        return false;
    }
    let sub = d.name("Subtype").unwrap_or_default();
    let look = d.get("AP").and_then(|o| m.rdict(o)).and_then(|ap| ap.get("N")).is_some_and(|o| !matches!(m.resolve(o), Obj::Null));
    look && sub != b"Link" && sub != b"Redact" && (sub == b"Screen" || !UNLISTED.contains(&sub))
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
    annot_refs(m, page).into_iter().filter_map(|a| read_one(m, pi, &view, a)).collect()
}

fn read_one(m: &Model, pi: usize, view: &View, a: u32) -> Option<Value> {
    {
        let d = m.dict(a)?;
        let sub = d.name("Subtype")?;
        if UNLISTED.contains(&sub) {
            return None;
        }
        let mut ty = TYPES.iter().find(|(_, s)| s.as_bytes() == sub).map_or("other", |t| t.0);
        if ty == "stamp" && d.name("Name") == Some(b"Picture".as_slice()) {
            ty = "image";
        }
        if ty == "line" {
            let le = m.rarray(d.get("LE")).map(|a| a.iter().any(|x| matches!(m.resolve(x), Obj::Name(n) if n != b"None")));
            if le == Some(true) {
                ty = "arrow";
            }
        }
        let rect = m.rect(d.get("Rect"))?;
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
            // The text's colour is in the default appearance; `C` is the box's background.
            if let (Some(_), Some(bg)) = (c, color) {
                v["fill"] = json!(color_hex(bg));
            }
            color = c.or(color);
            let q = m.rnum(d.get("Q")).unwrap_or(0.0) as i64;
            if q != 0 {
                v["align"] = json!(q);
            }
            for (key, flag) in [("bold", "OmniBold"), ("italic", "OmniItalic")] {
                if matches!(d.get(flag), Some(Obj::Bool(true))) {
                    v[key] = json!(true);
                }
            }
            if let Some(f) = d.name("OmniFont") {
                v["font"] = json!(String::from_utf8_lossy(f));
            }
            if let Some(b) = color_of(m, d.get("OmniBorder")) {
                v["borderColor"] = json!(color_hex(b));
            }
            // A note written elsewhere tells its style in the default style string.
            if !d.contains(OWN) {
                let ds = style_of(&str_of(m, d, "DS"));
                for (k, x) in ds {
                    if v.get(k).is_none() {
                        v[k] = x;
                    }
                }
                if let Some(c) = v.get("dsColor").and_then(|x| x.as_str()).and_then(parse_color) {
                    color = Some(c);
                }
                if let Some(o) = v.as_object_mut() {
                    o.remove("dsColor");
                }
            }
            let cl = nums_of(m, d.get("CL"));
            if cl.len() >= 4 {
                v["callout"] = json!(points_view(view, &cl));
                let rd = nums_of(m, d.get("RD"));
                if rd.len() == 4 {
                    // The box without the line that leads to it.
                    let inner = [rect[0] + rd[0], rect[1] + rd[1], rect[2] - rd[2], rect[3] - rd[3]];
                    v["rect"] = json!(view.rect_to_view(inner).map(r2));
                }
            }
        } else if let Some(c) = color_of(m, d.get("IC")) {
            v["fill"] = json!(color_hex(c));
        }
        if ty == "redact" {
            v["label"] = json!(str_of(m, d, "OverlayText"));
            v["labelColor"] = json!(parse_da(&str_of(m, d, "DA")).1.map_or_else(|| "#ffffff".to_string(), color_hex));
            v["repeat"] = json!(matches!(d.get("Repeat").map(|o| m.resolve(o)), Some(Obj::Bool(true))));
        }
        if ty == "other" {
            v["subtype"] = json!(String::from_utf8_lossy(sub));
        }
        if ty == "file" {
            if let Some(fs) = d.get("FS").and_then(|o| m.rdict(o)) {
                let nm = str_of(m, fs, "UF");
                v["file"] = json!(if nm.is_empty() { str_of(m, fs, "F") } else { nm });
            }
        }
        if d.contains(DIAGRAM) {
            v["diagram"] = json!(true);
        }
        if drawn(m, a) {
            v["drawn"] = json!(true);
        }
        for (key, k) in [("created", "CreationDate"), ("modified", "M")] {
            let s = str_of(m, d, k);
            if !s.is_empty() {
                v[key] = json!(crate::meta::pdf_date_to_iso(&s));
            }
        }
        for (key, k) in [("subject", "Subj"), ("state", "State"), ("stateModel", "StateModel")] {
            let s = str_of(m, d, k);
            if !s.is_empty() {
                v[key] = json!(s);
            }
        }
        let flags = m.rnum(d.get("F")).unwrap_or(0.0) as i64;
        for (key, bit) in [("hidden", 2), ("locked", 128), ("noPrint", 4)] {
            if (flags & bit != 0) != (key == "noPrint") {
                v[key] = json!(true);
            }
        }
        if let Some(r) = d.get("IRT").and_then(|o| o.as_ref_id()) {
            v["replyTo"] = json!(annot_id(m, r));
            v["group"] = json!(d.is_type("RT", "Group"));
        }
        if let Some(bs) = d.get("BS").and_then(|b| m.rdict(b)).filter(|b| b.is_type("S", "D")) {
            let dash = nums_of(m, bs.get("D"));
            v["dash"] = json!(if dash.is_empty() { vec![3.0] } else { dash });
        }
        if d.get("BE").and_then(|b| m.rdict(b)).is_some_and(|b| b.is_type("S", "C")) {
            v["cloud"] = json!(true);
        }
        if let Some(le) = m.rarray(d.get("LE")).filter(|a| a.len() == 2) {
            let nm = |i: usize| match m.resolve(&le[i]) {
                Obj::Name(n) => String::from_utf8_lossy(n).into_owned(),
                _ => "None".into(),
            };
            v["ends"] = json!([nm(0), nm(1)]);
        }
        if matches!(d.name("IT"), Some(b"LineDimension" | b"PolyLineDimension" | b"PolygonDimension")) {
            v["measure"] = json!(true);
        }
        let verts = nums_of(m, d.get("Vertices"));
        if verts.len() >= 4 {
            v["points"] = json!([points_view(view, &verts)]);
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
        Some(v)
    }
}

fn points_view(view: &View, v: &[f64]) -> Vec<[f64; 2]> {
    v.chunks_exact(2).map(|p| { let (x, y) = view.to_view(p[0], p[1]); [r2(x), r2(y)] }).collect()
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
/// Where a picture note keeps the diagram it shows.
const DIAGRAM: &str = "OmniDiagram";

/// The diagram in a picture: the private part of the PNG that MyOmniDocs writes (compressed text).
fn diagram_of(png: &[u8]) -> Option<&[u8]> {
    let mut at = 8;
    while png.starts_with(b"\x89PNG") && at + 12 <= png.len() {
        let len = u32::from_be_bytes(png[at..at + 4].try_into().ok()?) as usize;
        match &png[at + 4..at + 8] {
            b"mdGm" => return png.get(at + 8..at + 8 + len),
            b"IDAT" | b"IEND" => return None,
            _ => at = at.checked_add(12)?.checked_add(len)?,
        }
    }
    None
}

/// The compressed diagram of a picture note.
pub fn diagram(m: &Model, id: &str) -> Option<Vec<u8>> {
    let d = m.dict(find(m, id)?.1)?;
    match m.resolve(d.get(DIAGRAM)?) {
        Obj::Stream(s) => crate::filters::decode(m, s),
        _ => None,
    }
}

fn build(m: &mut Model, pi: usize, v: &Value, nm: &str, base: Option<Dict>) -> Result<Dict, String> {
    let mut drawing = None;
    let page = *m.pages.get(pi).ok_or("page out of range")?;
    let view = View::of(m, page);
    let ty = v.get("type").and_then(|t| t.as_str()).ok_or("annot.type missing")?;
    let sub = TYPES.iter().find(|(t, _)| *t == ty).ok_or_else(|| format!("unknown annotation type: {ty}"))?.1;
    let default_color = match ty {
        "highlight" => "#ffeb3b",
        "freeText" | "link" | "redact" => "#000000",
        "text" | "file" => "#ffd54f",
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
        "ink" | "line" | "arrow" | "square" | "circle" | "polygon" | "polyLine" => 2.0,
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
    let fill = v.get("fill").and_then(|c| c.as_str()).and_then(parse_color);
    let dash: Vec<f64> = v.get("dash").and_then(|d| d.as_array()).map(|a| a.iter().filter_map(|x| x.as_f64()).collect()).unwrap_or_default();
    let cloud = v.get("cloud").and_then(|c| c.as_bool()).unwrap_or(false);
    let ends: [String; 2] = {
        let given = v.get("ends").and_then(|e| e.as_array());
        let at = |i: usize, def: &str| given.and_then(|a| a.get(i)).and_then(|x| x.as_str()).unwrap_or(def).to_string();
        [at(0, "None"), at(1, if ty == "arrow" { "OpenArrow" } else { "None" })]
    };
    let measure = v.get("measure").and_then(|c| c.as_bool()).unwrap_or(false);
    let callout: Vec<(f64, f64)> = v.get("callout").and_then(|c| c.as_array()).map(|a| a.iter().filter_map(|p| Some((p.get(0)?.as_f64()?, p.get(1)?.as_f64()?))).collect()).unwrap_or_default();

    // The annotation's box in view space.
    let vr = match ty {
        "highlight" | "underline" | "strikeout" | "squiggly" | "redact" => {
            if quads.is_empty() {
                quads.push(rect_in.ok_or("annot.quads or annot.rect required")?);
            }
            bbox_of(quads.iter().flat_map(|q| [(q[0], q[1]), (q[0] + q[2], q[1] + q[3])]), 0.0).unwrap_or([0.0; 4])
        }
        "ink" => bbox_of(ink.iter().flatten().copied(), lw / 2.0 + 1.0).or(rect_in).ok_or("annot.points required")?,
        "line" | "arrow" => {
            let pts = ink.first().filter(|s| s.len() >= 2).ok_or("annot.points needs two points")?;
            let pad = lw * 2.0 + if ends.iter().any(|e| e != "None") { (lw * 4.0).max(8.0) } else { 1.0 } + if measure { 12.0 } else { 0.0 };
            bbox_of(pts.iter().take(2).copied(), pad).unwrap_or([0.0; 4])
        }
        "polygon" | "polyLine" => {
            let pts = ink.first().filter(|s| s.len() >= 2).ok_or("annot.points needs two points or more")?;
            let pad = lw / 2.0 + 1.0 + if cloud { 6.0 + lw } else { 0.0 } + if ends.iter().any(|e| e != "None") { (lw * 4.0).max(8.0) } else { 0.0 };
            bbox_of(pts.iter().copied(), pad).unwrap_or([0.0; 4])
        }
        "freeText" if callout.len() >= 2 => {
            let r = rect_in.ok_or("annot.rect required")?;
            bbox_of(callout.iter().copied().chain([(r[0], r[1]), (r[0] + r[2], r[1] + r[3])]), lw * 4.0 + 4.0).unwrap_or(r)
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
            // The text's own box: the whole annotation, or without the line that leads to it.
            let tb = rect_in.filter(|_| callout.len() >= 2).unwrap_or(vr);
            let (tx, ty0, tw, th) = (lx(tb[0]), ly(tb[1] + tb[3]), tb[2], tb[3]);
            let border = f(v, "width").unwrap_or(0.0);
            if border > 0.0 || fill.is_some() || callout.len() >= 2 {
                let h = border / 2.0;
                let line = f(v, "width").unwrap_or(1.0).max(if callout.len() >= 2 { 1.0 } else { 0.0 });
                if callout.len() >= 2 {
                    c += &format!("{} {} w\n", rgb_op(color, true), n(line));
                    for (i, (x, y)) in callout.iter().enumerate() {
                        c += &format!("{} {} {} ", n(lx(*x)), n(ly(*y)), if i == 0 { "m" } else { "l" });
                    }
                    c += "S\n";
                    let tip = (lx(callout[0].0), ly(callout[0].1));
                    c += &line_end("ClosedArrow", tip, (lx(callout[1].0), ly(callout[1].1)), line, Some(color));
                }
                let paint = if fill.is_some() && border > 0.0 { "B" } else if fill.is_some() { "f" } else { "S" };
                if let Some(bg) = fill {
                    c += &format!("{}\n", rgb_op(bg, false));
                }
                if border > 0.0 || fill.is_some() {
                    let edge = v.get("borderColor").and_then(|x| x.as_str()).and_then(parse_color).unwrap_or(color);
                    c += &format!("{} {} w {}{} {} {} {} re {paint}\n", rgb_op(edge, true), n(border), dash_op(&dash), n(tx + h), n(ty0 + h), n((tw - border).max(0.0)), n((th - border).max(0.0)));
                }
            }
            let (bold, italic) = (v.get("bold").and_then(|b| b.as_bool()).unwrap_or(false), v.get("italic").and_then(|b| b.as_bool()).unwrap_or(false));
            let mut fw = crate::fonts::Writer::new(bold);
            let mut names = crate::fonts::FormFonts::default();
            let pad = 2.0 + border;
            // Serif and fixed-width letters come from the standard fonts when the text is in Western letters.
            let family = v.get("font").and_then(|x| x.as_str()).unwrap_or("sans");
            let face = crate::press::standard_base(family, bold).filter(|_| crate::fonts::standard_can_show(contents));
            let face_font = face.map(|b| crate::press::standard_font(m, b));
            let lines = match face {
                Some(b) => crate::fonts::wrap(contents, fs, tw - pad * 2.0, &mut |s| crate::press::standard_text_width(b, s)),
                None => crate::fonts::wrap(contents, fs, tw - pad * 2.0, &mut |s| fw.shape(m, s).w),
            };
            c += &format!("q {} {} {} {} re W n\nBT\n{}\n", n(tx), n(ty0), n(tw), n(th), rgb_op(color, false));
            let align = f(v, "align").map_or(if crate::shape::from_right(contents) { 2 } else { 0 }, |q| q as i64);
            for (i, l) in lines.iter().enumerate() {
                let (font, w, show) = match (face, face_font) {
                    (Some(b), Some(fid)) => (fid, crate::press::standard_text_width(b, l) * fs / 1000.0, format!("{} Tj", crate::content::lit(&crate::content::winansi(l)))),
                    _ => {
                        let s = fw.shape(m, l);
                        (s.font, s.width(fs), s.paint(fs))
                    }
                };
                let x = tx + match align {
                    1 => (tw - w) / 2.0,
                    2 => tw - pad - w,
                    _ => pad,
                };
                let y = ty0 + th - pad - fs * 0.85 - fs * 1.2 * i as f64;
                c += &format!("/{} {} Tf 1 0 {} 1 {} {} Tm {show}\n", names.name(font), n(fs), if italic { "0.2" } else { "0" }, n(x), n(y));
            }
            c += "ET Q\n";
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
            c += &format!("{} {} w {}\n", rgb_op(color, true), n(lw), dash_op(&dash));
            if let Some(bg) = fill {
                c += &format!("{}\n", rgb_op(bg, false));
            }
            if cloud {
                let (x0, y0, x1, y1) = (h + 5.0, h + 5.0, (bw - h - 5.0).max(h + 6.0), (bh - h - 5.0).max(h + 6.0));
                c += &cloud_path(&[(x0, y0), (x0, y1), (x1, y1), (x1, y0)]);
            } else {
                c += &format!("{} {} {} {} re ", n(h), n(h), n((bw - lw).max(0.0)), n((bh - lw).max(0.0)));
            }
            c += if fill.is_some() { "B\n" } else { "S\n" };
        }
        "circle" => {
            let h = lw / 2.0;
            c += &format!("{} {} w {}\n", rgb_op(color, true), n(lw), dash_op(&dash));
            if let Some(bg) = fill {
                c += &format!("{}\n", rgb_op(bg, false));
            }
            c += &ellipse(h, h, (bw - lw).max(0.0), (bh - lw).max(0.0));
            c += if fill.is_some() { "B\n" } else { "S\n" };
        }
        "line" | "arrow" => {
            let p = &ink[0];
            let (a, b) = ((lx(p[0].0), ly(p[0].1)), (lx(p[1].0), ly(p[1].1)));
            c += &format!("{} {} w 1 J 1 j {}\n{} {} m {} {} l S [] 0 d\n", rgb_op(color, true), n(lw), dash_op(&dash), n(a.0), n(a.1), n(b.0), n(b.1));
            c += &line_end(&ends[0], a, b, lw, fill.or(Some(color)));
            c += &line_end(&ends[1], b, a, lw, fill.or(Some(color)));
            if measure && !contents.is_empty() {
                c += &caption(m, &mut res, contents, a, b, fs.min(12.0), color);
            }
        }
        "polygon" | "polyLine" => {
            let pts: Vec<(f64, f64)> = ink[0].iter().map(|p| (lx(p.0), ly(p.1))).collect();
            c += &format!("{} {} w 1 J 1 j {}\n", rgb_op(color, true), n(lw), dash_op(&dash));
            let closed = ty == "polygon";
            if let Some(bg) = fill.filter(|_| closed) {
                c += &format!("{}\n", rgb_op(bg, false));
            }
            if cloud && closed {
                c += &cloud_path(&pts);
            } else {
                for (i, p) in pts.iter().enumerate() {
                    c += &format!("{} {} {} ", n(p.0), n(p.1), if i == 0 { "m" } else { "l" });
                }
                if closed {
                    c += "h ";
                }
            }
            c += if closed && fill.is_some() { "B\n" } else { "S\n" };
            if !closed {
                let k = pts.len();
                c += "[] 0 d\n";
                c += &line_end(&ends[0], pts[0], pts[1], lw, fill.or(Some(color)));
                c += &line_end(&ends[1], pts[k - 1], pts[k - 2], lw, fill.or(Some(color)));
            }
            if measure && !contents.is_empty() {
                let (cx, cy) = pts.iter().fold((0.0, 0.0), |s, p| (s.0 + p.0 / pts.len() as f64, s.1 + p.1 / pts.len() as f64));
                c += &caption(m, &mut res, contents, (cx - 1.0, cy), (cx + 1.0, cy), fs.min(12.0), color);
            }
        }
        "caret" => {
            c += &format!("{} {} 0 m {} {} {} {} {} {} c {} {} {} {} {} 0 c h f\n", rgb_op(color, false), n(0.0), n(bw * 0.3), n(bh * 0.1), n(bw * 0.45), n(bh * 0.5), n(bw / 2.0), n(bh), n(bw * 0.55), n(bh * 0.5), n(bw * 0.7), n(bh * 0.1), n(bw));
        }
        "redact" => {
            c += &format!("{} 1 w\n", rgb_op([0.85, 0.1, 0.1], true));
            for q in &quads {
                c += &format!("{} {} {} {} re S\n", n(lx(q[0]) + 0.5), n(ly(q[1] + q[3]) + 0.5), n((q[2] - 1.0).max(0.5)), n((q[3] - 1.0).max(0.5)));
            }
        }
        "sound" => {
            // A loudspeaker.
            let k = bw.min(bh) / 20.0;
            c += &format!("{} 0.25 0.25 0.25 RG {} w 1 J 1 j {} 0 0 {} 0 0 cm\n", rgb_op(color, false), n(1.0), n(k), n(k));
            c += "1 1 18 18 re B 0.2 0.2 0.2 rg 4 7.5 m 7 7.5 l 11 4 l 11 16 l 7 12.5 l 4 12.5 l h f 13 7 m 14.5 8.5 14.5 11.5 13 13 c S 15 5 m 18 8 18 12 15 15 c S\n";
        }
        "file" => {
            // A paper clip.
            let k = bw.min(bh) / 20.0;
            c += &format!("{} 0.25 0.25 0.25 RG {} w 1 J 1 j {} 0 0 {} 0 0 cm\n", rgb_op(color, false), n(1.0), n(k), n(k));
            c += "1 1 18 18 re B 1.6 w 13 6 m 13 13.5 l 13 17 7 17 7 13.5 c 7 5.5 l 7 3.2 11 3.2 11 5.5 c 11 12 l S\n";
        }
        "image" => {
            // A picture (a hand-drawn or typed signature, initials, a scanned seal): the new picture,
            // or the one the annotation already shows.
            let img = match v.get("image").and_then(|i| i.as_str()).filter(|s| !s.is_empty()) {
                Some(s) => {
                    use base64::Engine as _;
                    let s = s.find(";base64,").map(|i| &s[i + 8..]).unwrap_or(s);
                    let data = base64::engine::general_purpose::STANDARD.decode(s.trim()).map_err(|e| format!("annot.image: {e}"))?;
                    drawing = diagram_of(&data).map(|c| m.add(flate_stream(Dict::new(), c)));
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
                "{} 2.5 w\n2 2 {} {} re S\nBT /F1 {} Tf {} {} {} Td {} ET\n",
                rgb_op(color, true),
                n(bw - 4.0),
                n(bh - 4.0),
                n(size),
                rgb_op(color, false),
                n(x),
                n(y),
                shaped.paint(size)
            );
            res.set("Font", Dict::new().with("F1", Obj::Ref(shaped.font)));
        }
        _ => {}
    }

    let user = view.rect_to_user(vr);
    let mut d = base.unwrap_or_default();
    let flags = m.rnum(d.get("F")).unwrap_or(4.0) as i64;
    if d.get("Contents").and_then(|o| m.resolve(o).as_str_bytes()).map(decode_text).as_deref() != Some(contents) {
        d.remove("RC"); // Formatted text that says something else now.
    }
    d.set("Type", name("Annot"));
    d.set("Subtype", name(sub));
    d.set("Rect", nums(&user));
    d.set("P", Obj::Ref(page));
    d.set("NM", text(nm));
    d.set("F", flags_of(v, flags));
    common(&mut d, v);
    if ty == "image" {
        d.remove(OWN);
    } else {
        d.set(OWN, 1);
    }
    if opacity < 1.0 {
        d.set("CA", opacity);
    } else {
        d.remove("CA");
    }
    if ty == "freeText" {
        d.remove("C");
        d.remove("RC");
        d.remove("DS");
        if let Some(bg) = fill {
            d.set("C", nums(&bg));
        }
        match f(v, "align").unwrap_or(0.0) as i64 {
            0 => {
                d.remove("Q");
            }
            q => d.set("Q", q),
        }
        for (key, flag) in [("bold", "OmniBold"), ("italic", "OmniItalic")] {
            if v.get(key).and_then(|b| b.as_bool()).unwrap_or(false) {
                d.set(flag, true);
            } else {
                d.remove(flag);
            }
        }
        let family = v.get("font").and_then(|x| x.as_str()).filter(|x| matches!(*x, "serif" | "mono")).unwrap_or("sans");
        if family == "sans" {
            d.remove("OmniFont");
        } else {
            d.set("OmniFont", name(family));
        }
        match v.get("borderColor").and_then(|x| x.as_str()).and_then(parse_color) {
            Some(b) => d.set("OmniBorder", nums(&b)),
            None => {
                d.remove("OmniBorder");
            }
        }
        // The style written out as well, for programs that read formatted text.
        let (ds, rc) = rich_text(contents, fs, color, family, v.get("bold").and_then(|b| b.as_bool()).unwrap_or(false), v.get("italic").and_then(|b| b.as_bool()).unwrap_or(false), f(v, "align").unwrap_or(0.0) as i64);
        d.set("DS", text(&ds));
        d.set("RC", text(&rc));
        d.set("BS", border_style(f(v, "width").unwrap_or(0.0), &dash));
        if callout.len() >= 2 {
            let pts: Vec<f64> = callout.iter().flat_map(|&(x, y)| { let (a, b) = view.to_user(x, y); [a, b] }).collect();
            d.set("CL", nums(&pts));
            d.set("IT", name("FreeTextCallout"));
            d.set("LE", name("ClosedArrow"));
            let inner = view.rect_to_user(rect_in.unwrap_or(vr));
            d.set("RD", nums(&[inner[0] - user[0], inner[1] - user[1], user[2] - inner[2], user[3] - inner[3]]));
        } else {
            for k in ["CL", "IT", "LE", "RD"] {
                d.remove(k);
            }
        }
        d.set("DA", Obj::Str(format!("/Helv {} Tf {}", n(fs), rgb_op(color, false)).into_bytes()));
    } else if ty != "link" {
        d.set("C", nums(&color));
    }
    if matches!(ty, "ink" | "line" | "arrow" | "square" | "circle" | "polygon" | "polyLine") {
        d.set("BS", border_style(lw, &dash));
    }
    if matches!(ty, "square" | "circle" | "polygon" | "line" | "arrow" | "polyLine" | "redact") {
        match fill.or((ty == "redact" && v.get("fill").and_then(|f| f.as_str()) != Some("none")).then_some([0.0; 3])) {
            Some(bg) => d.set("IC", nums(&bg)),
            None => {
                d.remove("IC");
            }
        }
    }
    if matches!(ty, "square" | "polygon") {
        if cloud {
            d.set("BE", Dict::new().with("S", name("C")).with("I", 1));
        } else {
            d.remove("BE");
        }
    }
    if !quads.is_empty() && matches!(ty, "highlight" | "underline" | "strikeout" | "squiggly" | "redact") {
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
            d.set("LE", Obj::Array(vec![name(&ends[0]), name(&ends[1])]));
            measure_keys(&mut d, v, measure, "LineDimension", "D");
            if measure {
                d.set("Cap", true);
            } else {
                d.remove("Cap");
            }
        }
        "polygon" | "polyLine" => {
            let pts: Vec<f64> = ink[0].iter().flat_map(|&(x, y)| { let (a, b) = view.to_user(x, y); [a, b] }).collect();
            d.set("Vertices", nums(&pts));
            if ty == "polyLine" {
                d.set("LE", Obj::Array(vec![name(&ends[0]), name(&ends[1])]));
                measure_keys(&mut d, v, measure, "PolyLineDimension", "D");
            } else {
                measure_keys(&mut d, v, measure, "PolygonDimension", "A");
                if cloud {
                    d.set("IT", name("PolygonCloud"));
                }
            }
        }
        "redact" => {
            let label = v.get("label").and_then(|s| s.as_str()).unwrap_or("").trim();
            if label.is_empty() {
                d.remove("OverlayText");
            } else {
                d.set("OverlayText", text(label));
            }
            let lc = v.get("labelColor").and_then(|c| c.as_str()).and_then(parse_color).unwrap_or([1.0; 3]);
            d.set("DA", Obj::Str(format!("/Helv 0 Tf {}", rgb_op(lc, false)).into_bytes()));
            d.set("Repeat", v.get("repeat").and_then(|r| r.as_bool()).unwrap_or(false));
        }
        "file" => d.set("Name", name("Paperclip")),
        "image" => {
            d.set("Name", name("Picture"));
            // The diagram the picture shows (a picture without one put in its place takes it away).
            match drawing {
                Some(o) => d.set(DIAGRAM, Obj::Ref(o)),
                None if v.get("image").and_then(|i| i.as_str()).is_some_and(|s| !s.is_empty()) => {
                    d.remove(DIAGRAM);
                }
                None => {}
            }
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

/// Flags from the JSON (`hidden`, `locked`, `noPrint`), the rest as they were.
/// The default style string and the formatted text (XHTML) of a text box.
fn rich_text(contents: &str, fs: f64, color: [f64; 3], family: &str, bold: bool, italic: bool, align: i64) -> (String, String) {
    let fam = match family {
        "serif" => "Times New Roman,serif",
        "mono" => "Courier New,monospace",
        _ => "Helvetica,sans-serif",
    };
    let al = match align {
        1 => "center",
        2 => "right",
        _ => "left",
    };
    let style = format!(
        "font-family:{fam};font-size:{}pt;font-weight:{};font-style:{};text-align:{al};color:{}",
        crate::content::n(fs),
        if bold { "bold" } else { "normal" },
        if italic { "italic" } else { "normal" },
        color_hex(color)
    );
    let esc = |s: &str| s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
    let paras: String = contents.split('\n').map(|l| format!("<p>{}</p>", if l.is_empty() { "<br/>".to_string() } else { esc(l) })).collect();
    (style.clone(), format!("<?xml version=\"1.0\"?><body xmlns=\"http://www.w3.org/1999/xhtml\" style=\"{style}\">{paras}</body>"))
}

/// What a default style string says: size, colour, alignment, bold, italic, family.
fn style_of(ds: &str) -> Vec<(&'static str, Value)> {
    let mut out = Vec::new();
    for part in ds.split(';') {
        let Some((k, x)) = part.split_once(':') else { continue };
        let (k, x) = (k.trim().to_ascii_lowercase(), x.trim());
        let size = |s: &str| s.trim_end_matches("pt").trim_end_matches("px").trim().parse::<f64>().ok();
        match k.as_str() {
            "font-size" => {
                if let Some(s) = size(x) {
                    out.push(("fontSize", json!(s)));
                }
            }
            "color" => out.push(("dsColor", json!(x))),
            "text-align" => match x {
                "center" => out.push(("align", json!(1))),
                "right" => out.push(("align", json!(2))),
                _ => {}
            },
            "font-weight" if x == "bold" || x.parse::<u32>().is_ok_and(|w| w >= 600) => out.push(("bold", json!(true))),
            "font-style" if x == "italic" || x == "oblique" => out.push(("italic", json!(true))),
            "font-family" => {
                let l = x.to_ascii_lowercase();
                if l.contains("mono") || l.contains("courier") {
                    out.push(("font", json!("mono")));
                } else if l.contains("times") || l.contains("serif") && !l.contains("sans") {
                    out.push(("font", json!("serif")));
                }
            }
            "font" => {
                // The short form: [style] [weight] size family.
                for w in x.split_whitespace() {
                    match w {
                        "bold" => out.push(("bold", json!(true))),
                        "italic" => out.push(("italic", json!(true))),
                        w if w.ends_with("pt") => {
                            if let Some(s) = size(w) {
                                out.push(("fontSize", json!(s)));
                            }
                        }
                        _ => {}
                    }
                }
            }
            _ => {}
        }
    }
    out
}

fn flags_of(v: &Value, old: i64) -> i64 {
    let mut fl = old;
    for (k, bit, on) in [("hidden", 2, true), ("locked", 128, true), ("noPrint", 4, false)] {
        if let Some(b) = v.get(k).and_then(|b| b.as_bool()) {
            if b == on { fl |= bit } else { fl &= !bit }
        }
    }
    fl
}

/// What every kind has: text, author, subject, dates, state.
fn common(d: &mut Dict, v: &Value) {
    for (k, pk) in [("contents", "Contents"), ("author", "T"), ("subject", "Subj"), ("state", "State"), ("stateModel", "StateModel")] {
        if let Some(s) = v.get(k).and_then(|a| a.as_str()) {
            if s.is_empty() && pk != "Contents" && pk != "T" {
                d.remove(pk);
            } else {
                d.set(pk, text(s));
            }
        }
    }
    for (k, pk) in [("created", "CreationDate"), ("modified", "M")] {
        if let Some(s) = v.get(k).and_then(|a| a.as_str()).filter(|s| !s.is_empty()) {
            d.set(pk, Obj::Str(crate::meta::iso_to_pdf_date(s).into_bytes()));
        }
    }
}

fn border_style(w: f64, dash: &[f64]) -> Dict {
    let d = Dict::new().with("W", w);
    if dash.is_empty() { d.with("S", name("S")) } else { d.with("S", name("D")).with("D", nums(dash)) }
}

fn dash_op(dash: &[f64]) -> String {
    if dash.is_empty() {
        return String::new();
    }
    format!("[{}] 0 d ", dash.iter().map(|v| n(v.max(0.1))).collect::<Vec<_>>().join(" "))
}

/// A measuring annotation says what it measures (`scale`: units a point, `unit`).
fn measure_keys(d: &mut Dict, v: &Value, on: bool, intent: &str, kind: &str) {
    if !on {
        d.remove("Measure");
        d.remove("IT");
        return;
    }
    let scale = f(v, "scale").filter(|s| *s > 0.0).unwrap_or(25.4 / 72.0);
    let unit = v.get("unit").and_then(|u| u.as_str()).unwrap_or("mm");
    let fmt = |c: f64, u: &str| Obj::Array(vec![Obj::Dict(Dict::new().with("Type", name("NumberFormat")).with("U", text(u)).with("C", c).with("D", 100))]);
    d.set("IT", name(intent));
    d.set("Measure", Dict::new().with("Type", name("Measure")).with("R", text(&format!("1 pt = {} {unit}", n(scale)))).with("X", fmt(scale, unit)).with("D", fmt(1.0, unit)).with("A", fmt(1.0, &format!("{unit}\u{b2}"))));
    let _ = kind;
}

/// The end of a line at `p`, coming from `q`.
fn line_end(kind: &str, p: (f64, f64), q: (f64, f64), lw: f64, fill: Option<[f64; 3]>) -> String {
    let ang = (p.1 - q.1).atan2(p.0 - q.0);
    let len = (lw * 4.0).max(8.0);
    let to = |a: f64, l: f64| (p.0 + l * (ang + a).cos(), p.1 + l * (ang + a).sin());
    let spread = std::f64::consts::PI * 5.0 / 6.0;
    let paint = if fill.is_some() { "B" } else { "S" };
    let head = fill.map(|c| format!("{} ", rgb_op(c, false))).unwrap_or_default();
    let poly = |pts: &[(f64, f64)], end: &str| {
        let mut s = String::new();
        for (i, a) in pts.iter().enumerate() {
            s += &format!("{} {} {} ", n(a.0), n(a.1), if i == 0 { "m" } else { "l" });
        }
        s + end + "\n"
    };
    match kind {
        "OpenArrow" => poly(&[to(spread, len), p, to(-spread, len)], "S"),
        "ClosedArrow" => head + &poly(&[to(spread, len), p, to(-spread, len)], &format!("h {paint}")),
        "ROpenArrow" => poly(&[to(std::f64::consts::PI - spread, len), p, to(spread - std::f64::consts::PI, len)], "S"),
        "RClosedArrow" => head + &poly(&[to(std::f64::consts::PI - spread, len), p, to(spread - std::f64::consts::PI, len)], &format!("h {paint}")),
        "Butt" => poly(&[to(std::f64::consts::FRAC_PI_2, len / 2.0), to(-std::f64::consts::FRAC_PI_2, len / 2.0)], "S"),
        "Slash" => poly(&[to(std::f64::consts::FRAC_PI_3, len / 2.0), to(std::f64::consts::FRAC_PI_3 + std::f64::consts::PI, len / 2.0)], "S"),
        "Circle" => head + &ellipse(p.0 - len / 2.5, p.1 - len / 2.5, len / 1.25, len / 1.25) + paint + "\n",
        "Square" => head + &poly(&[to(0.785, len / 2.0), to(2.356, len / 2.0), to(3.927, len / 2.0), to(5.498, len / 2.0)], &format!("h {paint}")),
        "Diamond" => head + &poly(&[to(0.0, len / 2.0), to(1.5708, len / 2.0), to(3.1416, len / 2.0), to(4.7124, len / 2.0)], &format!("h {paint}")),
        _ => String::new(),
    }
}

/// A closed outline of half circles (a revision cloud).
fn cloud_path(pts: &[(f64, f64)]) -> String {
    let area: f64 = (0..pts.len()).map(|i| { let (a, b) = (pts[i], pts[(i + 1) % pts.len()]); a.0 * b.1 - b.0 * a.1 }).sum();
    // Bumps go outwards whichever way the outline runs.
    let side = if area > 0.0 { -1.0 } else { 1.0 };
    let mut s = String::new();
    for i in 0..pts.len() {
        let (a, b) = (pts[i], pts[(i + 1) % pts.len()]);
        let len = (b.0 - a.0).hypot(b.1 - a.1);
        let k = (len / 10.0).round().max(1.0);
        let (ux, uy) = ((b.0 - a.0) / k, (b.1 - a.1) / k);
        let (nx, ny) = (-uy * side * 0.66, ux * side * 0.66);
        if i == 0 {
            s += &format!("{} {} m ", n(a.0), n(a.1));
        }
        for j in 0..k as usize {
            let (x, y) = (a.0 + ux * j as f64, a.1 + uy * j as f64);
            s += &format!("{} {} {} {} {} {} c ", n(x + nx), n(y + ny), n(x + ux + nx), n(y + uy + ny), n(x + ux), n(y + uy));
        }
    }
    s + "h "
}

/// A measured length beside its line.
fn caption(m: &mut Model, res: &mut Dict, label: &str, a: (f64, f64), b: (f64, f64), size: f64, color: [f64; 3]) -> String {
    let mut fw = crate::fonts::Writer::new(false);
    let s = fw.shape(m, label);
    res.set("Font", Dict::new().with("F1", Obj::Ref(s.font)));
    let mut ang = (b.1 - a.1).atan2(b.0 - a.0);
    if ang.abs() > std::f64::consts::FRAC_PI_2 + 1e-6 {
        ang += std::f64::consts::PI;
    }
    let (co, si) = (ang.cos(), ang.sin());
    let (cx, cy) = ((a.0 + b.0) / 2.0, (a.1 + b.1) / 2.0);
    let w = s.width(size);
    format!("{} BT /F1 {} Tf {} {} {} {} {} {} Tm {} 3 Td {} ET\n", rgb_op(color, false), n(size), n(co), n(si), n(-si), n(co), n(cx), n(cy), n(-w / 2.0), s.paint(size))
}

/// Changes a foreign annotation without losing its look: the new place, size, text, author and state go
/// in, the appearance stays. `None` when the change needs a new look.
fn patch(m: &Model, pi: usize, obj: u32, v: &Value) -> Option<Dict> {
    let view = View::of(m, m.pages[pi]);
    let old = read_one(m, pi, &view, obj)?;
    let same = |k: &str| v.get(k).is_none_or(|x| x.is_null() || old.get(k).unwrap_or(&Value::Null) == x || matches!((old.get(k).and_then(|o| o.as_f64()), x.as_f64()), (Some(a), Some(b)) if (a - b).abs() < 1e-6));
    let ty = old["type"].as_str()?;
    let needs = match ty {
        "freeText" | "stamp" => ["contents", "color", "opacity", "width", "fontSize", "fill", "align", "bold", "italic", "font", "borderColor"].iter().all(|k| same(k)),
        "other" | "sound" => true,
        "link" => return None,
        _ => ["color", "opacity", "width", "fill", "dash", "ends", "cloud", "label", "labelColor"].iter().all(|k| same(k)),
    };
    if !needs || v.get("image").is_some() {
        return None;
    }
    let (a, b) = (rect4(&old["rect"])?, v.get("rect").and_then(rect4).map(norm)?);
    let mut d = m.dict(obj)?.clone();
    let user = m.rect(d.get("Rect"))?;
    if (0..4).any(|i| (a[i] - b[i]).abs() > 0.005) {
        let (k, l) = (if a[2] > 0.01 { b[2] / a[2] } else { 1.0 }, if a[3] > 0.01 { b[3] / a[3] } else { 1.0 });
        let map = |x: f64, y: f64| {
            let (vx, vy) = view.to_view(x, y);
            view.to_user(b[0] + (vx - a[0]) * k, b[1] + (vy - a[1]) * l)
        };
        let moved = |c: &[f64]| -> Vec<f64> { c.chunks_exact(2).flat_map(|p| { let (x, y) = map(p[0], p[1]); [x, y] }).collect() };
        let r = moved(&user);
        d.set("Rect", nums(&[r[0].min(r[2]), r[1].min(r[3]), r[0].max(r[2]), r[1].max(r[3])]));
        for key in ["QuadPoints", "L", "Vertices", "CL"] {
            let c = nums_of(m, d.get(key));
            if !c.is_empty() {
                d.set(key, nums(&moved(&c)));
            }
        }
        if let Some(ink) = m.rarray(d.get("InkList")).cloned() {
            d.set("InkList", Obj::Array(ink.iter().map(|s| nums(&moved(&nums_of(m, Some(s))))).collect()));
        }
    }
    if !same("contents") {
        d.remove("RC");
    }
    common(&mut d, v);
    d.set("NM", text(&annot_id(m, obj)));
    d.set("F", flags_of(v, m.rnum(d.get("F")).unwrap_or(4.0) as i64));
    Some(d)
}

/// The annotations (and fields) that stand in the box `frame` (as the page is seen) go down by `dy`.
pub fn shift(m: &mut Model, pi: usize, frame: [f64; 4], dy: f64) {
    let Some(&page) = m.pages.get(pi) else { return };
    let view = View::of(m, page);
    let list: Vec<u32> = m.dict(page).and_then(|d| m.rarray(d.get("Annots"))).map(|a| a.iter().filter_map(|o| if let Obj::Ref(r) = o { Some(*r) } else { None }).collect()).unwrap_or_default();
    let down = |c: &[f64]| -> Vec<f64> {
        c.chunks_exact(2).flat_map(|p| { let (x, y) = view.to_view(p[0], p[1]); let (x, y) = view.to_user(x, y + dy); [x, y] }).collect()
    };
    for id in list {
        let Some(mut d) = m.dict(id).cloned() else { continue };
        let Some(user) = m.rect(d.get("Rect")) else { continue };
        let r = view.rect_to_view(user);
        if r[0] < frame[0] || r[0] + r[2] > frame[2] || r[1] < frame[1] || r[1] + r[3] > frame[3] {
            continue;
        }
        let q = down(&user);
        d.set("Rect", nums(&[q[0].min(q[2]), q[1].min(q[3]), q[0].max(q[2]), q[1].max(q[3])]));
        for key in ["QuadPoints", "L", "Vertices", "CL"] {
            let c = nums_of(m, d.get(key));
            if !c.is_empty() {
                d.set(key, nums(&down(&c)));
            }
        }
        if let Some(ink) = m.rarray(d.get("InkList")).cloned() {
            d.set("InkList", Obj::Array(ink.iter().map(|s| nums(&down(&nums_of(m, Some(s))))).collect()));
        }
        if let Some(x) = m.dict_mut(id) {
            *x = d;
        }
    }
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
    let mut d = build(m, pi, v, &nm, None)?;
    if !d.contains("CreationDate") {
        if let Some(t) = d.get("M").cloned() {
            d.set("CreationDate", t);
        }
    }
    if let Some((_, to)) = v.get("replyTo").and_then(|r| r.as_str()).and_then(|r| find(m, r)) {
        d.set("IRT", Obj::Ref(to));
        d.set("RT", name(if v.get("group").and_then(|g| g.as_bool()).unwrap_or(false) { "Group" } else { "R" }));
        d.remove("AP");
    }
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
    let kept = if pi == old_pi && (drawn(m, obj) || v.get("replyTo").is_some()) { patch(m, pi, obj, v) } else { None };
    let d = match kept {
        Some(d) => d,
        None => build(m, pi, v, id, base)?,
    };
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

pub fn detach(m: &mut Model, pi: usize, obj: u32) {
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
    // The answers to it, and the answers to them, go with it.
    let mut gone = vec![obj];
    let mut at = 0;
    while at < gone.len() {
        for a in annot_refs(m, m.pages[pi]) {
            if !gone.contains(&a) && m.dict(a).and_then(|d| d.get("IRT")).and_then(|o| o.as_ref_id()) == Some(gone[at]) {
                gone.push(a);
            }
        }
        at += 1;
    }
    for a in gone {
        detach(m, pi, a);
    }
    Ok(())
}

/// `flattenAnnots { pages?, ids? }`: notes become part of the page's drawing; replies and links stay out of
/// it (replies go with what they answer).
pub fn flatten(m: &mut Model, v: &Value) -> Result<(), String> {
    let only: Option<Vec<String>> = v.get("ids").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|s| s.as_str().map(String::from)).collect());
    for p in crate::edit::pages_arg(m, v, "pages")? {
        for a in read(m, p) {
            let id = a["id"].as_str().unwrap_or("").to_string();
            if a["type"] == "link" || a["type"] == "file" || a["type"] == "redact" || !a["replyTo"].is_null() || only.as_ref().is_some_and(|o| !o.contains(&id)) {
                continue;
            }
            let Some((_, obj)) = find(m, &id) else { continue };
            let page = m.pages[p];
            crate::forms::stamp_appearance(m, page, obj);
            remove(m, &id)?;
        }
    }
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
    crate::forms::clone_fields(m, from_page, to_page);
}

#[cfg(test)]
mod style_tests {
    use super::*;

    #[test]
    fn default_style_strings_are_read() {
        let s = style_of("font: italic bold 14pt Helvetica; text-align:center; color:#ff0000; font-family: Courier New");
        let get = |k: &str| s.iter().find(|x| x.0 == k).map(|x| x.1.clone());
        assert_eq!(get("fontSize"), Some(json!(14.0)));
        assert_eq!(get("bold"), Some(json!(true)));
        assert_eq!(get("italic"), Some(json!(true)));
        assert_eq!(get("align"), Some(json!(1)));
        assert_eq!(get("font"), Some(json!("mono")));
        let (ds, rc) = rich_text("a<b\n\nc", 12.0, [0.0, 0.0, 1.0], "serif", true, false, 2);
        assert!(ds.contains("font-weight:bold") && ds.contains("text-align:right") && ds.contains("#0000ff"), "{ds}");
        assert!(rc.contains("<p>a&lt;b</p><p><br/></p><p>c</p>"), "{rc}");
        assert_eq!(style_of(&ds).iter().find(|x| x.0 == "font").map(|x| x.1.clone()), Some(json!("serif")));
    }
}

#[cfg(test)]
mod diagram_tests {
    use super::*;

    #[test]
    fn the_diagram_of_a_picture() {
        let chunk = |t: &[u8], b: &[u8]| [&(b.len() as u32).to_be_bytes()[..], t, b, &[0; 4]].concat();
        let png = [b"\x89PNG\r\n\x1a\n".to_vec(), chunk(b"IHDR", &[0; 13]), chunk(b"mdGm", b"words"), chunk(b"IDAT", b"x")].concat();
        assert_eq!(diagram_of(&png), Some(&b"words"[..]));
        let plain = [b"\x89PNG\r\n\x1a\n".to_vec(), chunk(b"IHDR", &[0; 13]), chunk(b"IDAT", b"x"), chunk(b"mdGm", b"late")].concat();
        assert_eq!(diagram_of(&plain), None);
        assert_eq!(diagram_of(b"\x89PNG\r\n\x1a\n\xff\xff\xff\xffmdGm1234"), None, "a broken file");
        assert_eq!(diagram_of(b"\xff\xd8"), None);
    }
}
