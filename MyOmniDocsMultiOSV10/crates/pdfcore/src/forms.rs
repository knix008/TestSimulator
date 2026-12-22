//! Interactive forms: fields read as JSON, filled with regenerated appearance streams, reset,
//! flattened into the page, and new fields designed onto a page.

use crate::content::{font_dict, n, rgb_op, winansi};
use crate::edit::{add_resource, cm, overlay};
use crate::geom::View;
use crate::obj::{decode_text, flate_stream, name, nums, text, Dict, Model, Obj, Stream};
use crate::text::r2;
use serde_json::{json, Value};
use std::collections::HashMap;

pub const FF_READONLY: i64 = 1;
pub const FF_REQUIRED: i64 = 2;
pub const FF_MULTILINE: i64 = 1 << 12;
pub const FF_PASSWORD: i64 = 1 << 13;
const FF_NO_TOGGLE_OFF: i64 = 1 << 14;
const FF_RADIO: i64 = 1 << 15;
const FF_PUSH: i64 = 1 << 16;
const FF_COMBO: i64 = 1 << 17;
pub const FF_MULTISELECT: i64 = 1 << 21;

/// A terminal field: the dictionary holding its value and the widgets that show it.
#[derive(Clone, Debug)]
pub struct Field {
    pub obj: u32,
    pub name: String,
    pub kind: &'static str,
    pub widgets: Vec<u32>,
}

/// The catalog's form dictionary (made indirect so later edits find it), if any.
pub fn acroform_id(m: &Model) -> Option<u32> {
    m.catalog()?.get("AcroForm")?.as_ref_id()
}

fn acroform(m: &Model) -> Option<&Dict> {
    m.catalog().and_then(|c| c.get("AcroForm")).and_then(|o| m.rdict(o))
}

/// The form dictionary as an indirect object, created when missing (with the default font resource).
pub fn ensure_acroform(m: &mut Model) -> u32 {
    if let Some(id) = acroform_id(m) {
        if m.dict(id).is_some() {
            return id;
        }
    }
    let existing = acroform(m).cloned().unwrap_or_default();
    let id = m.add(existing);
    let root = m.root;
    if let Some(c) = m.dict_mut(root) {
        c.set("AcroForm", Obj::Ref(id));
    }
    let font = helv(m);
    let d = m.dict_mut(id).expect("acroform");
    if !d.contains("Fields") {
        d.set("Fields", Obj::Array(vec![]));
    }
    if !d.contains("DA") {
        d.set("DA", Obj::Str(b"/Helv 0 Tf 0 g".to_vec()));
    }
    let mut dr = d.get("DR").and_then(|o| o.as_dict()).cloned().unwrap_or_default();
    let mut fonts = dr.get("Font").and_then(|o| o.as_dict()).cloned().unwrap_or_default();
    if !fonts.contains("Helv") {
        fonts.set("Helv", Obj::Ref(font));
    }
    dr.set("Font", fonts);
    let d = m.dict_mut(id).expect("acroform");
    d.set("DR", dr);
    id
}

fn helv(m: &mut Model) -> u32 {
    m.add(font_dict(false))
}

/// An attribute of a field, looked up through its parents.
pub fn inherited<'a>(m: &'a Model, id: u32, key: &str) -> Option<&'a Obj> {
    let mut cur = id;
    for _ in 0..32 {
        let d = m.dict(cur)?;
        if let Some(v) = d.get(key) {
            return Some(m.resolve(v));
        }
        cur = d.get("Parent")?.as_ref_id()?;
    }
    None
}

pub fn ff(m: &Model, id: u32) -> i64 {
    inherited(m, id, "Ff").and_then(|o| o.as_f64()).unwrap_or(0.0) as i64
}

fn kind_of(m: &Model, id: u32) -> Option<&'static str> {
    let ft = match inherited(m, id, "FT") {
        Some(Obj::Name(n)) => n.clone(),
        _ => return None,
    };
    let f = ff(m, id);
    Some(match ft.as_slice() {
        b"Tx" => "text",
        b"Btn" if f & FF_PUSH != 0 => "push",
        b"Btn" if f & FF_RADIO != 0 => "radio",
        b"Btn" => "checkbox",
        b"Ch" if f & FF_COMBO != 0 => "combo",
        b"Ch" => "list",
        b"Sig" => "signature",
        _ => return None,
    })
}

fn partial_name(m: &Model, id: u32) -> Option<String> {
    m.dict(id)?.get("T").and_then(|o| m.resolve(o).as_str_bytes()).map(decode_text)
}

/// Every terminal field, in the order of the form's field tree.
pub fn fields(m: &Model) -> Vec<Field> {
    let mut out = Vec::new();
    let Some(af) = acroform(m) else { return out };
    let roots: Vec<u32> = m.rarray(af.get("Fields")).map(|a| a.iter().filter_map(|o| o.as_ref_id()).collect()).unwrap_or_default();
    for r in roots {
        walk(m, r, "", &mut out, 0);
    }
    out
}

fn walk(m: &Model, id: u32, prefix: &str, out: &mut Vec<Field>, depth: u32) {
    if depth > 24 {
        return;
    }
    let Some(d) = m.dict(id) else { return };
    let full = match partial_name(m, id) {
        Some(t) if prefix.is_empty() => t,
        Some(t) => format!("{prefix}.{t}"),
        None => prefix.to_string(),
    };
    let kids: Vec<u32> = m.rarray(d.get("Kids")).map(|a| a.iter().filter_map(|o| o.as_ref_id()).collect()).unwrap_or_default();
    let kid_fields = kids.iter().any(|&k| m.dict(k).is_some_and(|kd| kd.contains("T")));
    if kid_fields {
        for k in kids {
            walk(m, k, &full, out, depth + 1);
        }
        return;
    }
    let Some(kind) = kind_of(m, id) else { return };
    let widgets = if kids.is_empty() { vec![id] } else { kids };
    out.push(Field { obj: id, name: full, kind, widgets });
}

/// Which page shows each annotation.
pub fn widget_pages(m: &Model) -> HashMap<u32, usize> {
    let mut map = HashMap::new();
    for (pi, &p) in m.pages.iter().enumerate() {
        if let Some(a) = m.dict(p).and_then(|d| m.rarray(d.get("Annots"))) {
            for o in a {
                if let Some(r) = o.as_ref_id() {
                    map.insert(r, pi);
                }
            }
        }
    }
    map
}

/// The names of a button widget's appearance states other than Off.
pub fn on_state(m: &Model, w: u32) -> Option<String> {
    let ap = m.dict(w)?.get("AP").and_then(|o| m.rdict(o))?;
    let states = ap.get("N").and_then(|o| m.rdict(o))?;
    states.0.iter().map(|(k, _)| k).find(|k| k.as_slice() != b"Off").map(|k| String::from_utf8_lossy(k).into_owned())
}

pub(crate) fn value_json(m: &Model, f: &Field, key: &str) -> Value {
    match inherited(m, f.obj, key) {
        Some(Obj::Str(s)) => json!(decode_text(s)),
        Some(Obj::Name(n)) => json!(String::from_utf8_lossy(n)),
        Some(Obj::Array(a)) => json!(a
            .iter()
            .filter_map(|x| m.resolve(x).as_str_bytes().map(decode_text))
            .collect::<Vec<_>>()),
        Some(Obj::Dict(_)) if key == "V" => json!(true),
        _ => match f.kind {
            "checkbox" | "radio" => json!("Off"),
            _ => json!(""),
        },
    }
}

/// Options of a choice field: (export value, shown text).
pub(crate) fn options(m: &Model, id: u32) -> Vec<(String, String)> {
    let Some(Obj::Array(a)) = inherited(m, id, "Opt") else { return Vec::new() };
    a.iter()
        .filter_map(|o| match m.resolve(o) {
            Obj::Str(s) => {
                let t = decode_text(s);
                Some((t.clone(), t))
            }
            Obj::Array(p) if p.len() >= 2 => {
                let e = m.resolve(&p[0]).as_str_bytes().map(decode_text)?;
                let d = m.resolve(&p[1]).as_str_bytes().map(decode_text)?;
                Some((e, d))
            }
            _ => None,
        })
        .collect()
}

/// Font size and colour from a default-appearance string.
pub fn parse_da(da: &str) -> (f64, [f64; 3]) {
    let toks: Vec<&str> = da.split_whitespace().collect();
    let mut size = 0.0;
    let mut color = [0.0; 3];
    for (i, t) in toks.iter().enumerate() {
        let num = |k: usize| toks.get(i.wrapping_sub(k)).and_then(|s| s.parse::<f64>().ok());
        match *t {
            "Tf" => size = num(1).unwrap_or(0.0),
            "rg" => {
                if let (Some(r), Some(g), Some(b)) = (num(3), num(2), num(1)) {
                    color = [r, g, b];
                }
            }
            "g" => color = [num(1).unwrap_or(0.0); 3],
            _ => {}
        }
    }
    (size, color)
}

pub fn da_of(m: &Model, id: u32) -> String {
    inherited(m, id, "DA")
        .and_then(|o| o.as_str_bytes())
        .map(|b| String::from_utf8_lossy(b).into_owned())
        .or_else(|| acroform(m).and_then(|a| a.get("DA")).and_then(|o| m.resolve(o).as_str_bytes()).map(|b| String::from_utf8_lossy(b).into_owned()))
        .unwrap_or_else(|| "/Helv 0 Tf 0 g".into())
}

/// The form's fields as JSON.
pub fn read(m: &Model) -> Vec<Value> {
    let pages = widget_pages(m);
    let mut tabs: HashMap<usize, Vec<u32>> = HashMap::new();
    let mut out = Vec::new();
    for f in fields(m) {
        let flags = ff(m, f.obj);
        let mut widgets = Vec::new();
        for &w in &f.widgets {
            let Some(&pi) = pages.get(&w) else { continue };
            let Some(r) = m.dict(w).and_then(|d| m.rect(d.get("Rect"))) else { continue };
            let view = View::of(m, m.pages[pi]);
            let tab = tabs.entry(pi).or_insert_with(|| crate::formprops::tabs(m, pi)).iter().position(|&x| x == w).unwrap_or(0);
            let mut wj = json!({ "id": w.to_string(), "page": pi, "rect": view.rect_to_view(r).map(r2), "tab": tab });
            if matches!(f.kind, "checkbox" | "radio") {
                wj["on"] = json!(on_state(m, w).unwrap_or_else(|| "Yes".into()));
            }
            widgets.push(wj);
        }
        if widgets.is_empty() {
            continue;
        }
        let (size, color) = parse_da(&da_of(m, f.obj));
        let mut v = json!({
            "name": f.name,
            "type": f.kind,
            "value": value_json(m, &f, "V"),
            "defaultValue": value_json(m, &f, "DV"),
            "readOnly": flags & FF_READONLY != 0,
            "required": flags & FF_REQUIRED != 0,
            "fontSize": size,
            "color": crate::content::color_hex(color),
            "align": inherited(m, f.obj, "Q").and_then(|o| o.as_f64()).unwrap_or(0.0) as i64,
            "widgets": widgets,
        });
        match f.kind {
            "text" => {
                v["multiline"] = json!(flags & FF_MULTILINE != 0);
                v["password"] = json!(flags & FF_PASSWORD != 0);
                v["noSpell"] = json!(flags & (1 << 22) != 0);
                if let Some(ml) = inherited(m, f.obj, "MaxLen").and_then(|o| o.as_f64()) {
                    v["maxLen"] = json!(ml as i64);
                }
            }
            "combo" | "list" => {
                v["options"] = json!(options(m, f.obj).into_iter().map(|(e, d)| json!({ "value": e, "label": d })).collect::<Vec<_>>());
                v["multiSelect"] = json!(flags & FF_MULTISELECT != 0);
            }
            "signature" => {
                v["signed"] = json!(inherited(m, f.obj, "V").is_some_and(|o| matches!(o, Obj::Dict(_))));
                v["value"] = json!("");
            }
            _ => {}
        }
        crate::formprops::read(m, &f, flags, &mut v);
        out.push(v);
    }
    out
}

pub fn find(m: &Model, name_: &str) -> Option<Field> {
    fields(m).into_iter().find(|f| f.name == name_)
}

pub fn mk_color(m: &Model, w: u32, key: &str) -> Option<[f64; 3]> {
    let mk = m.dict(w)?.get("MK").and_then(|o| m.rdict(o))?;
    let a: Vec<f64> = m.rarray(mk.get(key))?.iter().filter_map(|x| m.resolve(x).as_f64()).collect();
    match a.len() {
        1 => Some([a[0]; 3]),
        3 => Some([a[0], a[1], a[2]]),
        4 => {
            let k = 1.0 - a[3];
            Some([(1.0 - a[0]) * k, (1.0 - a[1]) * k, (1.0 - a[2]) * k])
        }
        _ => None,
    }
}

/// Whether `s` can be drawn with the standard font (no characters outside its encoding).
pub fn drawable(s: &str) -> bool {
    winansi(s).iter().zip(s.chars()).all(|(&b, c)| b != b'?' || c == '?')
}

fn widget_box(m: &Model, w: u32) -> (f64, f64) {
    let r = m.dict(w).and_then(|d| m.rect(d.get("Rect"))).unwrap_or([0.0, 0.0, 100.0, 20.0]);
    ((r[2] - r[0]).max(1.0), (r[3] - r[1]).max(1.0))
}

fn put_ap(m: &mut Model, content: &str, bw: f64, bh: f64, fonts: Option<Dict>) -> u32 {
    let mut res = Dict::new();
    if let Some(f) = fonts {
        res.set("Font", f);
    }
    let form = Dict::new()
        .with("Type", name("XObject"))
        .with("Subtype", name("Form"))
        .with("BBox", nums(&[0.0, 0.0, bw, bh]))
        .with("Resources", res);
    m.add(flate_stream(form, content.as_bytes()))
}

/// Draw a text or choice widget's appearance for `shown` (the lines of a list box are the options).
fn text_appearance(m: &mut Model, f: &Field, w: u32, shown: &str, font: u32) {
    let (bw, bh) = widget_box(m, w);
    let (mut size, color) = parse_da(&da_of(m, f.obj));
    let flags = ff(m, f.obj);
    // Text that runs from the right stands at the right when nothing else is said.
    let leftward = crate::shape::from_right(shown);
    let q = inherited(m, f.obj, "Q").and_then(|o| o.as_f64()).map_or(if leftward { 2 } else { 0 }, |q| q as i64);
    let multiline = f.kind == "text" && flags & FF_MULTILINE != 0;
    let shown = if f.kind == "text" && flags & FF_PASSWORD != 0 { "*".repeat(shown.chars().count()) } else { shown.to_string() };
    if size <= 0.0 {
        size = if multiline || f.kind == "list" { 10.0 } else { (bh * 0.62).clamp(4.0, 12.0) };
    }
    let mut fw = crate::fonts::Writer::new(false).with_standard(font);
    let mut names = crate::fonts::FormFonts::with(font, "Helv");
    let mut c = crate::formprops::frame(m, w, bw, bh, false);
    let pad = match crate::formprops::border(m, w) {
        (lw, "beveled" | "inset") => lw * 2.0,
        (lw, _) => lw,
    }
    .max(1.0);
    c += "/Tx BMC\nq\n";
    c += &format!("{0} {0} {1} {2} re W n\n", n(pad), n((bw - pad * 2.0).max(0.0)), n((bh - pad * 2.0).max(0.0)));
    if f.kind == "list" {
        let opts = options(m, f.obj);
        let sel: Vec<String> = match inherited(m, f.obj, "V") {
            Some(Obj::Str(s)) => vec![decode_text(s)],
            Some(Obj::Array(a)) => a.iter().filter_map(|x| m.resolve(x).as_str_bytes().map(decode_text)).collect(),
            _ => vec![],
        };
        let lh = size * 1.15;
        // A selection further down is brought into the box.
        let fit = (((bh - 4.0) / lh).floor() as usize).max(1);
        let first = opts.iter().position(|(e, d)| sel.contains(e) || sel.contains(d)).map_or(0, |i| (i + 1).saturating_sub(fit));
        for (i, (e, d)) in opts.iter().skip(first).enumerate() {
            let top = bh - 2.0 - lh * i as f64;
            if top < 0.0 {
                break;
            }
            if sel.contains(e) || sel.contains(d) {
                c += &format!("0.6 0.75 0.95 rg 1 {} {} {} re f\n", n(top - lh), n(bw - 2.0), n(lh));
            }
            let s = fw.shape(m, d);
            c += &format!("BT /{} {} Tf {} 3 {} Td {} ET\n", names.name(s.font), n(size), rgb_op(color, false), n(top - size * 0.95), s.paint(size));
        }
    } else if multiline {
        let lines = crate::fonts::wrap(&shown, size, bw - pad * 2.0 - 2.0, &mut |s| fw.shape(m, s).w);
        c += &format!("BT {}\n", rgb_op(color, false));
        for (i, l) in lines.iter().enumerate() {
            let s = fw.shape(m, l);
            let x = match q {
                1 => (bw - s.width(size)) / 2.0,
                2 => bw - pad - 1.0 - s.width(size),
                _ => pad + 1.0,
            };
            c += &format!("/{} {} Tf 1 0 0 1 {} {} Tm {}\n", names.name(s.font), n(size), n(x), n(bh - pad - 1.0 - size * 0.9 - size * 1.15 * i as f64), s.paint(size));
        }
        c += "ET\n";
    } else if let Some(cells) = (f.kind == "text" && flags & (1 << 24) != 0).then(|| inherited(m, f.obj, "MaxLen").and_then(|o| o.as_f64())).flatten().filter(|&l| l >= 1.0) {
        // One box for each letter.
        let cell = bw / cells;
        if let (Some(bc), (lw, _)) = (mk_color(m, w, "BC"), crate::formprops::border(m, w)) {
            c += &format!("{} {} w ", rgb_op(bc, true), n(lw));
            for i in 1..(cells as usize).min(500) {
                c += &format!("{0} 0 m {0} {1} l ", n(cell * i as f64), n(bh));
            }
            c += "S\n";
        }
        let count = shown.chars().count() as f64;
        let lead = match q {
            1 => ((cells - count) / 2.0).floor(),
            2 => cells - count,
            _ => 0.0,
        };
        c += &format!("BT {}\n", rgb_op(color, false));
        for (i, ch) in shown.chars().enumerate() {
            let s = fw.shape(m, &ch.to_string());
            let i = if leftward { count - 1.0 - i as f64 } else { i as f64 };
            let x = cell * (lead + i + 0.5) - s.width(size) / 2.0;
            c += &format!("/{} {} Tf 1 0 0 1 {} {} Tm {}\n", names.name(s.font), n(size), n(x), n((bh - size * 0.72) / 2.0), s.paint(size));
        }
        c += "ET\n";
    } else {
        let s = fw.shape(m, &shown.replace('\n', " "));
        let tw = s.width(size);
        let x = match q {
            1 => (bw - tw) / 2.0,
            2 => bw - pad - 1.0 - tw,
            _ => pad + 1.0,
        };
        let y = (bh - size * 0.72) / 2.0;
        c += &format!("BT /{} {} Tf {} {} {} Td {} ET\n", names.name(s.font), n(size), rgb_op(color, false), n(x), n(y), s.paint(size));
    }
    c += "Q\nEMC\n";
    let ap = put_ap(m, &c, bw, bh, Some(names.dict()));
    if let Some(d) = m.dict_mut(w) {
        d.set("AP", Dict::new().with("N", Obj::Ref(ap)));
        d.remove("AS");
    }
}

/// The mark of a check box or radio button, in a box of side `s` at (`x`, `y`).
fn mark_path(kind: &str, x: f64, y: f64, s: f64, color: [f64; 3]) -> String {
    let p = |a: f64, b: f64| format!("{} {}", n(x + s * a), n(y + s * b));
    match kind {
        "circle" => {
            let (cx, cy, r) = (x + s / 2.0, y + s / 2.0, s * 0.28);
            let k = 0.5523 * r;
            format!(
                "{} {} {} m {} {} {} {} {} {} c {} {} {} {} {} {} c {} {} {} {} {} {} c {} {} {} {} {} {} c f\n",
                rgb_op(color, false), n(cx + r), n(cy),
                n(cx + r), n(cy + k), n(cx + k), n(cy + r), n(cx), n(cy + r),
                n(cx - k), n(cy + r), n(cx - r), n(cy + k), n(cx - r), n(cy),
                n(cx - r), n(cy - k), n(cx - k), n(cy - r), n(cx), n(cy - r),
                n(cx + k), n(cy - r), n(cx + r), n(cy - k), n(cx + r), n(cy),
            )
        }
        "square" => format!("{} {} {} {} re f\n", rgb_op(color, false), p(0.25, 0.25), n(s * 0.5), n(s * 0.5)),
        "diamond" => format!("{} {} m {} l {} l {} l f\n", rgb_op(color, false), p(0.5, 0.15), p(0.85, 0.5), p(0.5, 0.85), p(0.15, 0.5)),
        "cross" => format!("{} {} w 1 J {} m {} l {} m {} l S\n", rgb_op(color, true), n(s * 0.1), p(0.22, 0.22), p(0.78, 0.78), p(0.22, 0.78), p(0.78, 0.22)),
        "star" => {
            let mut o = rgb_op(color, false) + " ";
            for i in 0..10 {
                let a = std::f64::consts::PI * (0.5 + i as f64 * 0.2);
                let r = if i % 2 == 0 { 0.4 } else { 0.16 };
                o += &format!("{} {} ", p(0.5 + a.cos() * r, 0.48 + a.sin() * r), if i == 0 { "m" } else { "l" });
            }
            o + "f\n"
        }
        _ => format!("{} {} w 1 J 1 j {} m {} l {} l S\n", rgb_op(color, true), n(s * 0.12), p(0.2, 0.52), p(0.42, 0.28), p(0.8, 0.76)),
    }
}

/// Appearance states (on and Off) of a check box or radio button.
fn button_appearance(m: &mut Model, w: u32, on: &str, radio: bool) {
    if radio && m.dict(w).is_some_and(|d| !d.contains("MK")) {
        if let Some(d) = m.dict_mut(w) {
            d.set("MK", Dict::new().with("BC", nums(&[0.25, 0.25, 0.25])).with("BG", nums(&[1.0, 1.0, 1.0])).with("CA", Obj::Str(b"l".to_vec())));
        }
    }
    let (bw, bh) = widget_box(m, w);
    let kind = crate::formprops::mark(m, w).unwrap_or(if radio { "circle" } else { "check" });
    let base = crate::formprops::frame(m, w, bw, bh, radio && kind == "circle");
    let s = bw.min(bh);
    let (_, color) = parse_da(&da_of(m, w));
    let mark = mark_path(kind, (bw - s) / 2.0, (bh - s) / 2.0, s, color);
    let on_ap = put_ap(m, &format!("{base}{mark}"), bw, bh, None);
    let off_ap = put_ap(m, &base, bw, bh, None);
    let mut states = Dict::new();
    states.0.push((on.as_bytes().to_vec(), Obj::Ref(on_ap)));
    states.set("Off", Obj::Ref(off_ap));
    if let Some(d) = m.dict_mut(w) {
        d.set("AP", Dict::new().with("N", states));
    }
}

/// The face of a push button: its caption in the middle (or the picture it has).
fn push_appearance(m: &mut Model, w: u32, font: u32) {
    let (bw, bh) = widget_box(m, w);
    let (mut size, color) = parse_da(&da_of(m, w));
    let t = crate::formprops::caption(m, w);
    let mut fw = crate::fonts::Writer::new(false).with_standard(font);
    let mut names = crate::fonts::FormFonts::with(font, "Helv");
    let s = fw.shape(m, &t);
    if size <= 0.0 {
        size = (bh * 0.55).clamp(4.0, 14.0);
        let w1 = s.width(1.0);
        if w1 > 0.0 {
            size = size.min((bw - 6.0).max(4.0) / w1);
        }
    }
    let mut c = crate::formprops::frame(m, w, bw, bh, false);
    c += &format!("BT /{} {} Tf {} {} {} Td {} ET\n", names.name(s.font), n(size), rgb_op(color, false), n((bw - s.width(size)) / 2.0), n((bh - size * 0.72) / 2.0), s.paint(size));
    let ap = put_ap(m, &c, bw, bh, Some(names.dict()));
    if let Some(d) = m.dict_mut(w) {
        d.set("AP", Dict::new().with("N", Obj::Ref(ap)));
    }
}

/// Draws a field's boxes anew after its properties changed (marks too, which values alone leave).
fn restyle(m: &mut Model, f: &Field, font: u32) {
    match f.kind {
        "checkbox" | "radio" => {
            for &w in &f.widgets {
                let on = on_state(m, w).unwrap_or_else(|| "Yes".into());
                button_appearance(m, w, &on, f.kind == "radio");
            }
        }
        "push" => {
            for &w in &f.widgets {
                push_appearance(m, w, font);
            }
        }
        "signature" => {
            let signed = matches!(inherited(m, f.obj, "V"), Some(Obj::Dict(_)));
            for &w in f.widgets.iter().filter(|_| !signed) {
                let (bw, bh) = widget_box(m, w);
                let c = crate::formprops::frame(m, w, bw, bh, false);
                let ap = put_ap(m, &c, bw, bh, None);
                if let Some(d) = m.dict_mut(w) {
                    d.set("AP", Dict::new().with("N", Obj::Ref(ap)));
                }
            }
        }
        _ => {}
    }
    refresh(m, f, font);
}

fn shown_text(m: &Model, f: &Field) -> String {
    let v = match inherited(m, f.obj, "V") {
        Some(Obj::Str(s)) => decode_text(s),
        Some(Obj::Array(a)) => a.first().and_then(|x| m.resolve(x).as_str_bytes()).map(decode_text).unwrap_or_default(),
        _ => String::new(),
    };
    if f.kind == "combo" {
        // Show the option's text for its export value.
        if let Some((_, d)) = options(m, f.obj).into_iter().find(|(e, _)| *e == v) {
            return d;
        }
    }
    match m.dict(f.obj).filter(|d| d.contains("AA")) {
        Some(d) => {
            let b = crate::formjs::read(m, d);
            // A format of its own is a script: what it leaves is shown (the value when it fails).
            match b["format"]["format"].as_str().filter(|_| b["format"]["kind"] == "custom" && !v.is_empty()) {
                Some(js) if !js.trim().is_empty() => crate::scripts::format(m, f, js, &v).unwrap_or(v),
                _ => crate::formjs::shown(&b, &v),
            }
        }
        None => v,
    }
}

/// Rebuild the appearance of every widget of a field from its value.
fn refresh(m: &mut Model, f: &Field, font: u32) {
    match f.kind {
        "text" | "combo" | "list" => {
            let shown = shown_text(m, f);
            for &w in &f.widgets {
                text_appearance(m, f, w, &shown, font);
            }
        }
        "checkbox" | "radio" => {
            let v = match inherited(m, f.obj, "V") {
                Some(Obj::Name(n)) => String::from_utf8_lossy(n).into_owned(),
                _ => "Off".into(),
            };
            for &w in &f.widgets {
                let on = on_state(m, w);
                if on.is_none() {
                    button_appearance(m, w, "Yes", f.kind == "radio");
                }
                let on = on_state(m, w).unwrap_or_else(|| "Yes".into());
                if let Some(d) = m.dict_mut(w) {
                    d.set("AS", name(if on == v { &on } else { "Off" }));
                }
            }
        }
        _ => {}
    }
}

/// Mark whether other programs must rebuild appearances (characters the standard font cannot show).
fn set_need_appearances(m: &mut Model) {
    let all_ok = fields(m).iter().all(|f| {
        let t = shown_text(m, f);
        drawable(&t) || crate::fonts::available(&t)
    });
    let id = ensure_acroform(m);
    if let Some(d) = m.dict_mut(id) {
        if all_ok {
            d.remove("NeedAppearances");
        } else {
            d.set("NeedAppearances", true);
        }
    }
    drop_xfa(m);
}

/// The second description some forms carry beside their fields (XFA, withdrawn from the standard) holds
/// the old values, and programs that know it would show those: gone once the fields are changed.
fn drop_xfa(m: &mut Model) {
    if acroform(m).is_some_and(|a| a.contains("XFA")) && !fields(m).is_empty() {
        let id = ensure_acroform(m);
        if let Some(d) = m.dict_mut(id) {
            d.remove("XFA");
        }
    }
}

/// On open: files that ask for new appearances get them, so every program shows the values.
pub fn fix_needed_appearances(m: &mut Model) {
    let need = acroform(m).and_then(|a| a.get("NeedAppearances")).map(|o| matches!(m.resolve(o), Obj::Bool(true))).unwrap_or(false);
    if !need {
        return;
    }
    let font = helv(m);
    for f in fields(m) {
        refresh(m, &f, font);
    }
    set_need_appearances(m);
}

fn set_value(m: &mut Model, f: &Field, v: &Value) -> Result<(), String> {
    let obj = match (f.kind, v) {
        ("text", Value::String(s)) | ("combo", Value::String(s)) => text(s),
        ("text", Value::Number(x)) => text(&x.to_string()),
        ("list", Value::String(s)) => text(s),
        ("list", Value::Array(a)) => Obj::Array(a.iter().filter_map(|x| x.as_str()).map(text).collect()),
        ("checkbox", Value::Bool(b)) => {
            let on = f.widgets.first().and_then(|&w| on_state(m, w)).unwrap_or_else(|| "Yes".into());
            name(if *b { &on } else { "Off" })
        }
        ("checkbox" | "radio", Value::String(s)) => name(if s.is_empty() { "Off" } else { s }),
        ("radio", Value::Null) | ("checkbox", Value::Null) => name("Off"),
        ("text" | "combo" | "list", Value::Null) => text(""),
        ("signature", _) => return Err(format!("{}: a signature field is filled by signing", f.name)),
        (k, v) => return Err(format!("{}: {v} is not a value for a {k} field", f.name)),
    };
    if let Some(d) = m.dict_mut(f.obj) {
        d.set("V", obj);
    }
    Ok(())
}

/// `setFields { values: { name: value } }`.
pub fn set_fields(m: &mut Model, v: &Value) -> Result<(), String> {
    let values = v.get("values").and_then(|x| x.as_object()).ok_or("setFields.values missing")?;
    let font = helv(m);
    for (k, val) in values {
        let f = find(m, k).ok_or_else(|| format!("no field {k}"))?;
        set_value(m, &f, val)?;
        refresh(m, &f, font);
    }
    recalculate(m, font);
    set_need_appearances(m);
    Ok(())
}

fn recalculate(m: &mut Model, font: u32) {
    for f in crate::formprops::calculate(m) {
        refresh(m, &f, font);
    }
}

/// `moveField`, see [`crate::formprops::place`].
pub fn move_field(m: &mut Model, v: &Value) -> Result<(), String> {
    let f = crate::formprops::place(m, v)?;
    let font = helv(m);
    restyle(m, &f, font);
    Ok(())
}

/// `copyField`, see [`crate::formprops::duplicate`].
pub fn copy_field(m: &mut Model, v: &Value) -> Result<(), String> {
    let made = crate::formprops::duplicate(m, v)?;
    let font = helv(m);
    for f in fields(m).iter().filter(|f| made.contains(&f.name)) {
        refresh(m, f, font);
    }
    Ok(())
}

/// `resetFields { names? }`: back to each field's default value (or empty).
pub fn reset_fields(m: &mut Model, v: &Value) -> Result<(), String> {
    let only: Option<Vec<String>> = v.get("names").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|s| s.as_str().map(String::from)).collect());
    let font = helv(m);
    for f in fields(m) {
        if f.kind == "signature" || f.kind == "push" || only.as_ref().is_some_and(|o| !o.contains(&f.name)) {
            continue;
        }
        let dv = m.dict(f.obj).and_then(|d| d.get("DV")).cloned();
        if let Some(d) = m.dict_mut(f.obj) {
            match dv {
                Some(x) => d.set("V", x),
                None => {
                    d.remove("V");
                }
            }
        }
        refresh(m, &f, font);
    }
    recalculate(m, font);
    set_need_appearances(m);
    Ok(())
}

pub fn detach_widget(m: &mut Model, w: u32) {
    for p in m.pages.clone() {
        let list: Option<Vec<Obj>> = m
            .dict(p)
            .and_then(|d| m.rarray(d.get("Annots")))
            .map(|a| a.iter().filter(|o| o.as_ref_id() != Some(w)).cloned().collect());
        if let (Some(list), Some(d)) = (list, m.dict_mut(p)) {
            d.set("Annots", Obj::Array(list));
        }
    }
}

/// Take a field out of the form tree (its parent's kids or the form's field list).
fn unlink_field(m: &mut Model, f: u32) {
    let parent = m.dict(f).and_then(|d| d.get("Parent")).and_then(|o| o.as_ref_id());
    let holder = match parent {
        Some(p) => p,
        None => match acroform_id(m) {
            Some(a) => a,
            None => return,
        },
    };
    let key = if parent.is_some() { "Kids" } else { "Fields" };
    let list: Option<Vec<Obj>> = m.dict(holder).and_then(|d| m.rarray(d.get(key))).map(|a| a.iter().filter(|o| o.as_ref_id() != Some(f)).cloned().collect());
    if let Some(list) = list {
        let empty = list.is_empty();
        if let Some(d) = m.dict_mut(holder) {
            d.set(key, Obj::Array(list));
        }
        if empty && parent.is_some() {
            unlink_field(m, holder);
        }
    }
}

/// `removeField { name }`.
pub fn remove_field(m: &mut Model, v: &Value) -> Result<(), String> {
    let nm = v.get("name").and_then(|x| x.as_str()).ok_or("removeField.name missing")?;
    let f = find(m, nm).ok_or_else(|| format!("no field {nm}"))?;
    for &w in &f.widgets {
        detach_widget(m, w);
    }
    unlink_field(m, f.obj);
    Ok(())
}

/// The normal appearance stream of a widget, by its current state.
fn normal_ap(m: &Model, w: u32) -> Option<u32> {
    let d = m.dict(w)?;
    let ap = d.get("AP").and_then(|o| m.rdict(o))?;
    match ap.get("N")? {
        Obj::Ref(r) if matches!(m.get(*r), Some(Obj::Stream(_))) => Some(*r),
        o => {
            let states = m.rdict(o)?;
            let st = d.name("AS").unwrap_or(b"Off");
            states.0.iter().find(|(k, _)| k.as_slice() == st).and_then(|(_, v)| v.as_ref_id())
        }
    }
}

/// Draw an annotation's appearance into its page's content (as the renderer places it) and return
/// whether something was drawn.
pub fn stamp_appearance(m: &mut Model, page: u32, w: u32) -> bool {
    let Some(ap) = normal_ap(m, w) else { return false };
    let hidden = m.dict(w).and_then(|d| m.rnum(d.get("F"))).unwrap_or(0.0) as i64 & 2 != 0;
    let Some(rect) = m.dict(w).and_then(|d| m.rect(d.get("Rect"))) else { return false };
    if hidden {
        return false;
    }
    let (bbox, mx) = match m.get(ap) {
        Some(Obj::Stream(s)) => {
            let b = m.rect(s.dict.get("BBox")).unwrap_or([0.0, 0.0, 1.0, 1.0]);
            let mx: Vec<f64> = m.rarray(s.dict.get("Matrix")).map(|a| a.iter().filter_map(|x| m.resolve(x).as_f64()).collect()).unwrap_or_default();
            let mx = if mx.len() == 6 { [mx[0], mx[1], mx[2], mx[3], mx[4], mx[5]] } else { [1.0, 0.0, 0.0, 1.0, 0.0, 0.0] };
            (b, mx)
        }
        _ => return false,
    };
    // The form's box after its matrix, fitted onto the annotation's rectangle.
    let pts = [(bbox[0], bbox[1]), (bbox[2], bbox[1]), (bbox[0], bbox[3]), (bbox[2], bbox[3])].map(|(x, y)| (mx[0] * x + mx[2] * y + mx[4], mx[1] * x + mx[3] * y + mx[5]));
    let x0 = pts.iter().map(|p| p.0).fold(f64::MAX, f64::min);
    let y0 = pts.iter().map(|p| p.1).fold(f64::MAX, f64::min);
    let x1 = pts.iter().map(|p| p.0).fold(f64::MIN, f64::max);
    let y1 = pts.iter().map(|p| p.1).fold(f64::MIN, f64::max);
    if x1 - x0 < 1e-6 || y1 - y0 < 1e-6 {
        return false;
    }
    let sx = (rect[2] - rect[0]) / (x1 - x0);
    let sy = (rect[3] - rect[1]) / (y1 - y0);
    if let Some(Obj::Stream(s)) = m.objs.get_mut(&ap) {
        s.dict.set("Type", name("XObject"));
        s.dict.set("Subtype", name("Form"));
    }
    let xo = add_resource(m, page, "XObject", "OmniFlat", Obj::Ref(ap));
    let content = format!("q {} /{xo} Do Q\n", cm([sx, 0.0, 0.0, sy, rect[0] - sx * x0, rect[1] - sy * y0]));
    overlay(m, page, &content);
    true
}

/// `flatten { names? }`: the fields' current look becomes part of the page; the fields go.
/// Signature fields are kept (flattening them would break the signature).
pub fn flatten(m: &mut Model, v: &Value) -> Result<(), String> {
    let only: Option<Vec<String>> = v.get("names").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|s| s.as_str().map(String::from)).collect());
    let pages = widget_pages(m);
    for f in fields(m) {
        if f.kind == "signature" || only.as_ref().is_some_and(|o| !o.contains(&f.name)) {
            continue;
        }
        for &w in &f.widgets {
            if let Some(&pi) = pages.get(&w) {
                let page = m.pages[pi];
                stamp_appearance(m, page, w);
            }
            detach_widget(m, w);
        }
        unlink_field(m, f.obj);
    }
    if fields(m).is_empty() {
        let root = m.root;
        if let Some(c) = m.dict_mut(root) {
            c.remove("AcroForm");
        }
    }
    Ok(())
}

/// Takes the widgets in `gone` out of the form tree; fields left without one go.
pub fn prune(m: &mut Model, gone: &std::collections::HashSet<u32>) {
    if gone.is_empty() {
        return;
    }
    let Some(af) = acroform_id(m) else {
        if acroform(m).is_some() {
            ensure_acroform(m);
            prune(m, gone);
        }
        return;
    };
    fn keep(m: &mut Model, id: u32, gone: &std::collections::HashSet<u32>, depth: u32) -> bool {
        if gone.contains(&id) {
            return false;
        }
        let Some(kids) = m.dict(id).and_then(|d| m.rarray(d.get("Kids"))).cloned() else { return true };
        if kids.is_empty() || depth > 24 {
            return true;
        }
        let left: Vec<Obj> = kids.iter().filter(|k| k.as_ref_id().is_none_or(|k| keep(m, k, gone, depth + 1))).cloned().collect();
        let any = !left.is_empty();
        if left.len() != kids.len() {
            if let Some(d) = m.dict_mut(id) {
                d.set("Kids", left);
            }
        }
        any
    }
    let Some(list) = m.dict(af).and_then(|d| m.rarray(d.get("Fields"))).cloned() else { return };
    let left: Vec<Obj> = list.into_iter().filter(|f| f.as_ref_id().is_some_and(|f| keep(m, f, gone, 0))).collect();
    if let Some(d) = m.dict_mut(af) {
        d.set("Fields", left);
    }
}

/// Widgets of a page.
pub fn widgets_on(m: &Model, page: u32) -> Vec<u32> {
    m.dict(page).and_then(|d| m.rarray(d.get("Annots"))).into_iter().flatten().filter_map(|o| o.as_ref_id()).filter(|&a| m.dict(a).is_some_and(|d| d.is_type("Subtype", "Widget"))).collect()
}

/// The fields of pages brought over from `src` join this document's form; a name already taken gets a number.
pub fn join(m: &mut Model, pages: &[u32], src: &Model) {
    let widgets: Vec<u32> = pages.iter().flat_map(|&p| widgets_on(m, p)).collect();
    if widgets.is_empty() {
        return;
    }
    let mut roots = Vec::new();
    let mut within: std::collections::HashSet<u32> = std::collections::HashSet::new();
    for &w in &widgets {
        let mut cur = w;
        within.insert(cur);
        for _ in 0..24 {
            match m.dict(cur).and_then(|d| d.get("Parent")).and_then(|o| o.as_ref_id()).filter(|p| m.dict(*p).is_some()) {
                Some(p) => cur = p,
                None => break,
            }
            within.insert(cur);
        }
        if !roots.contains(&cur) && inherited(m, w, "FT").is_some() {
            roots.push(cur);
        }
    }
    let af = ensure_acroform(m);
    // Parts of those fields on pages that stayed behind.
    for &id in &within {
        let Some(kids) = m.dict(id).and_then(|d| m.rarray(d.get("Kids"))).cloned() else { continue };
        let left: Vec<Obj> = kids.into_iter().filter(|k| k.as_ref_id().is_some_and(|k| within.contains(&k))).collect();
        if let Some(d) = m.dict_mut(id) {
            d.set("Kids", left);
        }
    }
    let src_af = acroform(src).cloned().unwrap_or_default();
    // The look the other document gives its fields by default.
    let src_dr = src_af.get("DR").and_then(|o| src.rdict(o)).and_then(|d| d.get("Font")).and_then(|o| src.rdict(o)).cloned().unwrap_or_default();
    let mut dr = m.dict(af).and_then(|d| d.get("DR")).and_then(|o| m.rdict(o)).cloned().unwrap_or_default();
    let mut fonts = dr.get("Font").and_then(|o| m.rdict(o)).cloned().unwrap_or_default();
    let mut missing = Dict::new();
    for (k, v) in src_dr.0 {
        if !fonts.0.iter().any(|(n, _)| *n == k) {
            missing.0.push((k, v));
        }
    }
    if let Obj::Dict(d) = crate::edit::copy_value(m, src, &Obj::Dict(missing)) {
        fonts.0.extend(d.0);
    }
    dr.set("Font", fonts);
    let mut list = m.dict(af).and_then(|d| m.rarray(d.get("Fields"))).cloned().unwrap_or_default();
    let mut names: Vec<String> = list.iter().filter_map(|o| partial_name(m, o.as_ref_id()?)).collect();
    let da = src_af.get("DA").map(|o| src.resolve(o).clone());
    for r in roots {
        if list.contains(&Obj::Ref(r)) {
            continue;
        }
        let nm = partial_name(m, r).unwrap_or_else(|| "Field".into());
        let new = if names.contains(&nm) { (2..).map(|i| format!("{nm}_{i}")).find(|c| !names.contains(c)).unwrap_or(nm) } else { nm };
        let signed = inherited(m, r, "FT") == Some(&Obj::Name(b"Sig".to_vec()));
        if let Some(d) = m.dict_mut(r) {
            d.set("T", text(&new));
            d.remove("Parent");
            if signed {
                // A signature covers the file it was made in, not this one.
                d.remove("V");
            }
            if let Some(da) = da.as_ref().filter(|_| !d.contains("DA")) {
                d.set("DA", da.clone());
            }
        }
        names.push(new);
        list.push(Obj::Ref(r));
    }
    if let Some(d) = m.dict_mut(af) {
        d.set("DR", dr);
        d.set("Fields", list);
    }
}

/// A page copied inside its document: its fields get copies too, under names of their own.
pub fn clone_fields(m: &mut Model, from: u32, to: u32) {
    let here = widgets_on(m, from);
    for f in fields(m) {
        let mine: Vec<u32> = f.widgets.iter().copied().filter(|w| here.contains(w)).collect();
        if mine.is_empty() {
            continue;
        }
        let mut field = Dict::new();
        for k in ["FT", "Ff", "V", "DV", "DA", "Q", "Opt", "MaxLen", "TU", "AA"] {
            if let Some(v) = inherited(m, f.obj, k).filter(|_| f.kind != "signature" || k != "V") {
                field.set(k, v.clone());
            }
        }
        field.set("T", text(&unique_name(m, &format!("{}_", f.name.replace('.', "_")))));
        let parent = m.alloc();
        let mut kids = Vec::new();
        for w in mine {
            let Some(mut d) = m.dict(w).cloned() else { continue };
            for k in ["T", "FT", "Ff", "V", "DV", "Opt", "MaxLen", "TU", "Kids"] {
                d.remove(k);
            }
            d.set("Parent", Obj::Ref(parent));
            d.set("P", Obj::Ref(to));
            let id = m.add(d);
            kids.push(Obj::Ref(id));
            let mut list = m.dict(to).and_then(|d| m.rarray(d.get("Annots"))).cloned().unwrap_or_default();
            list.push(Obj::Ref(id));
            if let Some(d) = m.dict_mut(to) {
                d.set("Annots", list);
            }
        }
        field.set("Kids", kids);
        m.objs.insert(parent, Obj::Dict(field));
        add_root_field(m, parent);
    }
}

pub fn unique_name(m: &Model, base: &str) -> String {
    let names: Vec<String> = fields(m).into_iter().map(|f| f.name).collect();
    if !names.iter().any(|n| n == base) {
        return base.to_string();
    }
    // A name that ends in a number counts on.
    let stem = base.trim_end_matches(|c: char| c.is_ascii_digit());
    let from = base[stem.len()..].parse::<u32>().map_or(2, |i| i.saturating_add(1));
    (from..).map(|i| format!("{stem}{i}")).find(|c| !names.contains(c)).expect("name")
}

/// Hang a widget on a page.
pub fn attach_widget(m: &mut Model, pi: usize, w: u32) {
    let page = m.pages[pi];
    let mut list: Vec<Obj> = m.dict(page).and_then(|d| m.rarray(d.get("Annots"))).cloned().unwrap_or_default();
    list.push(Obj::Ref(w));
    if let Some(d) = m.dict_mut(page) {
        d.set("Annots", Obj::Array(list));
    }
}

/// Add a field to the form's top-level list.
pub fn add_root_field(m: &mut Model, f: u32) {
    let af = ensure_acroform(m);
    let mut list: Vec<Obj> = m.dict(af).and_then(|d| m.rarray(d.get("Fields"))).cloned().unwrap_or_default();
    list.push(Obj::Ref(f));
    if let Some(d) = m.dict_mut(af) {
        d.set("Fields", Obj::Array(list));
    }
}

/// `addField { type, name?, page, rect, options?, value?, multiline?, fontSize?, exportValue?, readOnly?, required?, maxLen? }`.
/// Returns the field's (possibly made unique) name.
pub fn add_field(m: &mut Model, v: &Value) -> Result<String, String> {
    let kind = v.get("type").and_then(|x| x.as_str()).ok_or("addField.type missing")?;
    let pi = v.get("page").and_then(|x| x.as_u64()).ok_or("addField.page missing")? as usize;
    let page = *m.pages.get(pi).ok_or("addField.page out of range")?;
    let r: Vec<f64> = v.get("rect").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|x| x.as_f64()).collect()).unwrap_or_default();
    if r.len() != 4 || r[2].abs() < 2.0 || r[3].abs() < 2.0 {
        return Err("addField.rect must be [x, y, w, h]".into());
    }
    let view = View::of(m, page);
    let user = view.rect_to_user([r[0].min(r[0] + r[2]), r[1].min(r[1] + r[3]), r[2].abs(), r[3].abs()]);
    let (ft, flags) = match kind {
        "text" => ("Tx", if v.get("multiline").and_then(|x| x.as_bool()).unwrap_or(false) { FF_MULTILINE } else { 0 }),
        "checkbox" => ("Btn", 0),
        "radio" => ("Btn", FF_RADIO | FF_NO_TOGGLE_OFF),
        "combo" => ("Ch", FF_COMBO),
        "list" => ("Ch", 0),
        "signature" => ("Sig", 0),
        "push" => ("Btn", FF_PUSH),
        other => return Err(format!("unknown field type: {other}")),
    };
    let flags = flags
        | if v.get("readOnly").and_then(|x| x.as_bool()).unwrap_or(false) { FF_READONLY } else { 0 }
        | if v.get("required").and_then(|x| x.as_bool()).unwrap_or(false) { FF_REQUIRED } else { 0 };
    let base = v.get("name").and_then(|x| x.as_str()).filter(|s| !s.trim().is_empty()).map(|s| s.trim().replace('.', "_")).unwrap_or_else(|| {
        match kind {
            "text" => "Text",
            "checkbox" => "Check",
            "radio" => "Choice",
            "combo" => "Dropdown",
            "list" => "List",
            "push" => "Button",
            _ => "Signature",
        }
        .to_string()
    });
    let fs = v.get("fontSize").and_then(|x| x.as_f64()).unwrap_or(0.0).max(0.0);
    let mut w = Dict::new()
        .with("Type", name("Annot"))
        .with("Subtype", name("Widget"))
        .with("Rect", nums(&user))
        .with("P", Obj::Ref(page))
        .with("F", 4);
    let mk = if kind == "push" {
        Dict::new().with("BC", nums(&[0.45, 0.45, 0.45])).with("BG", nums(&[0.9, 0.9, 0.9])).with("CA", text(v.get("caption").and_then(|x| x.as_str()).unwrap_or(&base)))
    } else if kind == "signature" {
        Dict::new().with("BC", nums(&[0.45, 0.45, 0.45]))
    } else {
        Dict::new().with("BC", nums(&[0.25, 0.25, 0.25])).with("BG", nums(&[1.0, 1.0, 1.0]))
    };
    w.set("MK", mk);
    let font = helv(m);
    ensure_acroform(m);
    // Radio buttons of one name are one field with several widgets.
    if kind == "radio" {
        let group = find(m, &base).filter(|f| f.kind == "radio");
        let export = v
            .get("exportValue")
            .and_then(|x| x.as_str())
            .filter(|s| !s.is_empty())
            .map(String::from)
            .unwrap_or_else(|| format!("Choice{}", group.as_ref().map(|g| g.widgets.len() + 1).unwrap_or(1)));
        let export = export.replace(' ', "_");
        let parent = match group {
            Some(g) => g.obj,
            None => {
                let nm = unique_name(m, &base);
                let p = m.add(
                    Dict::new()
                        .with("FT", name("Btn"))
                        .with("Ff", flags)
                        .with("T", text(&nm))
                        .with("Kids", Obj::Array(vec![]))
                        .with("V", name("Off"))
                        .with("DA", Obj::Str(b"/Helv 0 Tf 0 g".to_vec())),
                );
                add_root_field(m, p);
                p
            }
        };
        w.set("Parent", Obj::Ref(parent));
        let wid = m.add(w);
        if let Some(d) = m.dict_mut(wid).and_then(|d| d.get_mut("MK")).and_then(|o| o.as_dict_mut()) {
            d.set("CA", Obj::Str(b"l".to_vec()));
        }
        button_appearance(m, wid, &export, true);
        if let Some(d) = m.dict_mut(wid) {
            d.set("AS", name("Off"));
        }
        let mut kids: Vec<Obj> = m.dict(parent).and_then(|d| m.rarray(d.get("Kids"))).cloned().unwrap_or_default();
        kids.push(Obj::Ref(wid));
        if let Some(d) = m.dict_mut(parent) {
            d.set("Kids", Obj::Array(kids));
        }
        attach_widget(m, pi, wid);
        let f = fields(m).into_iter().find(|f| f.obj == parent).ok_or("radio group lost")?;
        if v.get("value").and_then(|x| x.as_bool()).unwrap_or(false) {
            set_value(m, &f, &json!(export))?;
            refresh(m, &f, font);
        }
        crate::formprops::write(m, &Field { widgets: vec![wid], ..f.clone() }, v)?;
        restyle(m, &f, font);
        return Ok(f.name);
    }
    if find(m, &base).is_some() && v.get("name").is_some() {
        return Err(format!("a field named {base} exists"));
    }
    let nm = unique_name(m, &base);
    w.set("FT", name(ft));
    w.set("T", text(&nm));
    if flags != 0 {
        w.set("Ff", flags);
    }
    if kind != "signature" && kind != "checkbox" {
        w.set("DA", Obj::Str(format!("/Helv {} Tf 0 g", n(fs)).into_bytes()));
    }
    if let Some(ml) = v.get("maxLen").and_then(|x| x.as_u64()).filter(|&x| x > 0) {
        w.set("MaxLen", ml as i64);
    }
    if matches!(kind, "combo" | "list") {
        let opts: Vec<Obj> = v.get("options").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|s| s.as_str()).map(text).collect()).unwrap_or_default();
        w.set("Opt", Obj::Array(opts));
    }
    let wid = m.add(w);
    add_root_field(m, wid);
    attach_widget(m, pi, wid);
    let f = Field { obj: wid, name: nm.clone(), kind: match kind {
        "text" => "text",
        "checkbox" => "checkbox",
        "combo" => "combo",
        "list" => "list",
        "push" => "push",
        _ => "signature",
    }, widgets: vec![wid] };
    match kind {
        "checkbox" => {
            button_appearance(m, wid, "Yes", false);
            let on = v.get("value").and_then(|x| x.as_bool()).unwrap_or(false);
            set_value(m, &f, &json!(on))?;
        }
        "signature" => {
            let (bw, bh) = widget_box(m, wid);
            let c = crate::formprops::frame(m, wid, bw, bh, false);
            let ap = put_ap(m, &c, bw, bh, None);
            if let Some(d) = m.dict_mut(wid) {
                d.set("AP", Dict::new().with("N", Obj::Ref(ap)));
            }
            if let Some(af) = acroform_id(m) {
                if let Some(d) = m.dict_mut(af) {
                    d.set("SigFlags", 1);
                }
            }
        }
        "push" => {}
        _ => {
            if let Some(val) = v.get("value").filter(|x| !x.is_null()) {
                set_value(m, &f, val)?;
            }
        }
    }
    if let Err(e) = crate::formprops::write(m, &f, v) {
        remove_field(m, &json!({ "name": nm }))?;
        return Err(e);
    }
    restyle(m, &f, font);
    recalculate(m, font);
    set_need_appearances(m);
    Ok(nm)
}

/// `updateField { name, newName?, … }` with the properties of [`crate::formprops`]:
/// a field's properties as the form designer edits them; its look is drawn again.
pub fn update_field(m: &mut Model, v: &Value) -> Result<(), String> {
    let nm = v.get("name").and_then(|x| x.as_str()).ok_or("updateField.name missing")?;
    let mut f = find(m, nm).ok_or_else(|| format!("no field {nm}"))?;
    if let Some(new) = v.get("newName").and_then(|x| x.as_str()).map(|s| s.trim().replace('.', "_")).filter(|s| !s.is_empty() && s != nm) {
        if find(m, &new).is_some() {
            return Err(format!("a field named {new} exists"));
        }
        if let Some(d) = m.dict_mut(f.obj) {
            d.set("T", text(&new));
        }
        f = fields(m).into_iter().find(|x| x.obj == f.obj).ok_or("field lost")?;
    }
    crate::formprops::write(m, &f, v)?;
    let font = helv(m);
    restyle(m, &f, font);
    recalculate(m, font);
    set_need_appearances(m);
    Ok(())
}

/// A widget's stream, for callers that draw signature appearances.
pub fn appearance_stream(content: &str, bw: f64, bh: f64, res: Dict) -> Stream {
    let form = Dict::new()
        .with("Type", name("XObject"))
        .with("Subtype", name("Form"))
        .with("BBox", nums(&[0.0, 0.0, bw, bh]))
        .with("Resources", res);
    flate_stream(form, content.as_bytes())
}
