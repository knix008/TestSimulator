//! Everything about a form field beyond its name, kind and value: look, behaviour, what a button does,
//! the order of the Tab key, copies of a field, and the values calculated from others.

use crate::content::{color_hex, n, parse_color, rgb_op};
use crate::forms::{self, Field};
use crate::geom::View;
use crate::obj::{decode_text, name, nums, text, Dict, Model, Obj};
use serde_json::{json, Value};

const FF_COMB: i64 = 1 << 24;
const FF_EDIT: i64 = 1 << 18;
const FF_SORT: i64 = 1 << 19;
const FF_NO_SPELL: i64 = 1 << 22;
const FF_NO_SCROLL: i64 = 1 << 23;

/// Marks of check boxes and radio buttons, as the symbol font's letters a file names them by.
pub const MARKS: [(&str, &str); 6] = [("check", "4"), ("circle", "l"), ("cross", "8"), ("diamond", "u"), ("square", "n"), ("star", "H")];
const STYLES: [(&str, &str); 5] = [("solid", "S"), ("dashed", "D"), ("beveled", "B"), ("inset", "I"), ("underline", "U")];

/// The border of a widget: width and style name.
pub fn border(m: &Model, w: u32) -> (f64, &'static str) {
    let Some(bs) = m.dict(w).and_then(|d| d.get("BS")).and_then(|o| m.rdict(o)) else { return (1.0, "solid") };
    let width = m.rnum(bs.get("W")).unwrap_or(1.0).clamp(0.0, 20.0);
    let s = bs.name("S").map(|s| String::from_utf8_lossy(s).into_owned()).unwrap_or_default();
    (width, STYLES.iter().find(|x| x.1 == s).map_or("solid", |x| x.0))
}

/// The mark letter of a check box or radio button.
pub fn mark(m: &Model, w: u32) -> Option<&'static str> {
    let ca = m.dict(w)?.get("MK").and_then(|o| m.rdict(o))?.get("CA").and_then(|o| m.resolve(o).as_str_bytes()).map(decode_text)?;
    MARKS.iter().find(|x| x.1 == ca).map(|x| x.0)
}

/// Background and border of a widget, drawn as its properties say.
pub fn frame(m: &Model, w: u32, bw: f64, bh: f64, round: bool) -> String {
    let (lw, style) = border(m, w);
    let bg = forms::mk_color(m, w, "BG");
    let bc = forms::mk_color(m, w, "BC");
    let mut c = String::new();
    if round {
        let circle = |r: f64| {
            let (x, y, k) = (bw / 2.0, bh / 2.0, 0.5523 * r);
            format!(
                "{} {} m {} {} {} {} {} {} c {} {} {} {} {} {} c {} {} {} {} {} {} c {} {} {} {} {} {} c h ",
                n(x + r), n(y),
                n(x + r), n(y + k), n(x + k), n(y + r), n(x), n(y + r),
                n(x - k), n(y + r), n(x - r), n(y + k), n(x - r), n(y),
                n(x - r), n(y - k), n(x - k), n(y - r), n(x), n(y - r),
                n(x + k), n(y - r), n(x + r), n(y - k), n(x + r), n(y),
            )
        };
        let r = bw.min(bh) / 2.0;
        if let Some(bg) = bg {
            c += &format!("{} {}f\n", rgb_op(bg, false), circle(r));
        }
        if let (Some(bc), true) = (bc, lw > 0.0) {
            c += &format!("{} {} w {}S\n", rgb_op(bc, true), n(lw), circle((r - lw / 2.0).max(0.1)));
        }
        return c;
    }
    if let Some(bg) = bg {
        c += &format!("{} 0 0 {} {} re f\n", rgb_op(bg, false), n(bw), n(bh));
    }
    if lw > 0.0 && matches!(style, "beveled" | "inset") {
        // Two lit and two shaded edges inside the line.
        let base = bg.unwrap_or([1.0; 3]);
        let dark = base.map(|v| v * 0.5);
        let (a, b) = if style == "beveled" { ([1.0; 3], dark) } else { ([0.5; 3], [0.75; 3]) };
        let (i, o) = (lw, lw * 2.0);
        c += &format!("{} {i} {i} m {i} {t} l {r} {t} l {r2} {t2} l {o} {t2} l {o} {o} l f\n", rgb_op(a, false), i = n(i), o = n(o), t = n(bh - i), r = n(bw - i), r2 = n(bw - o), t2 = n(bh - o));
        c += &format!("{} {r} {t} m {r} {i} l {i} {i} l {o} {o} l {r2} {o} l {r2} {t2} l f\n", rgb_op(b, false), i = n(i), o = n(o), t = n(bh - i), r = n(bw - i), r2 = n(bw - o), t2 = n(bh - o));
    }
    if let (Some(bc), true) = (bc, lw > 0.0) {
        let h = lw / 2.0;
        c += &format!("q {} {} w ", rgb_op(bc, true), n(lw));
        if style == "underline" {
            c += &format!("0 {} m {} {} l S Q\n", n(h), n(bw), n(h));
        } else {
            if style == "dashed" {
                c += "[3] 0 d ";
            }
            c += &format!("{} {} {} {} re S Q\n", n(h), n(h), n((bw - lw).max(0.0)), n((bh - lw).max(0.0)));
        }
    }
    c
}

fn mk_text(m: &Model, w: u32, key: &str) -> Option<String> {
    m.dict(w)?.get("MK").and_then(|o| m.rdict(o))?.get(key).and_then(|o| m.resolve(o).as_str_bytes()).map(decode_text)
}

pub fn caption(m: &Model, w: u32) -> String {
    mk_text(m, w, "CA").unwrap_or_default()
}

/// What a button (or the widget's mouse-up trigger) does.
fn action(m: &Model, w: u32) -> Value {
    let Some(d) = m.dict(w) else { return Value::Null };
    let a = d.get("A").and_then(|o| m.rdict(o)).or_else(|| d.get("AA").and_then(|o| m.rdict(o)).and_then(|aa| aa.get("U")).and_then(|o| m.rdict(o)));
    let Some(a) = a else { return Value::Null };
    let s = |k: &str| a.get(k).and_then(|o| m.resolve(o).as_str_bytes()).map(decode_text).unwrap_or_default();
    let names = || -> Vec<String> {
        m.rarray(a.get("Fields"))
            .map(|l| {
                l.iter()
                    .filter_map(|o| match o {
                        Obj::Ref(r) => forms::fields(m).into_iter().find(|f| f.obj == *r || f.widgets.contains(r)).map(|f| f.name),
                        o => o.as_str_bytes().map(decode_text),
                    })
                    .collect()
            })
            .unwrap_or_default()
    };
    match a.name("S").unwrap_or(b"") {
        b"URI" => json!({ "kind": "url", "url": s("URI") }),
        b"GoTo" => json!({ "kind": "page", "page": a.get("D").and_then(|d| crate::annot::dest_page(m, d)) }),
        b"Named" => {
            let what = a.name("N").map(|x| String::from_utf8_lossy(x).into_owned()).unwrap_or_default();
            json!({ "kind": match what.as_str() { "NextPage" => "next", "PrevPage" => "prev", "FirstPage" => "first", "LastPage" => "last", "Print" => "print", _ => "other" } })
        }
        b"ResetForm" => json!({ "kind": "reset", "fields": names(), "except": m.rnum(a.get("Flags")).unwrap_or(0.0) as i64 & 1 != 0 }),
        b"SubmitForm" => {
            let url = match a.get("F").map(|o| m.resolve(o)) {
                Some(Obj::Dict(f)) => f.get("F").and_then(|o| m.resolve(o).as_str_bytes()).map(decode_text).unwrap_or_default(),
                Some(o) => o.as_str_bytes().map(decode_text).unwrap_or_default(),
                None => String::new(),
            };
            let fl = m.rnum(a.get("Flags")).unwrap_or(0.0) as i64;
            json!({ "kind": "submit", "url": url, "format": if fl & 4 != 0 { "html" } else if fl & 32 != 0 { "xfdf" } else if fl & 256 != 0 { "pdf" } else { "fdf" } })
        }
        b"Hide" => json!({ "kind": "hide", "hide": !matches!(a.get("H"), Some(Obj::Bool(false))) }),
        b"JavaScript" => {
            // A print button is usually the one-line script for it.
            let js = s("JS");
            let js = js.trim().trim_end_matches(';').trim();
            json!({ "kind": if matches!(js, "this.print()" | "print()" | "this.print(true)" | "this.print({bUI:true})") { "print" } else { "script" } })
        }
        _ => json!({ "kind": "other" }),
    }
}

fn write_action(m: &mut Model, w: u32, v: &Value) -> Result<(), String> {
    let kind = v.get("kind").and_then(|k| k.as_str()).unwrap_or("none");
    let a = |s: &str| Dict::new().with("Type", name("Action")).with("S", name(s));
    let d = match kind {
        "none" => None,
        "url" => {
            let url = v.get("url").and_then(|u| u.as_str()).map(str::trim).filter(|u| !u.is_empty()).ok_or("the address is missing")?;
            Some(a("URI").with("URI", Obj::Str(url.as_bytes().to_vec())))
        }
        "page" => {
            let p = *m.pages.get(v.get("page").and_then(|p| p.as_u64()).unwrap_or(0) as usize).ok_or("page out of range")?;
            Some(a("GoTo").with("D", Obj::Array(vec![Obj::Ref(p), name("Fit")])))
        }
        "next" | "prev" | "first" | "last" | "print" => {
            let n = match kind {
                "next" => "NextPage",
                "prev" => "PrevPage",
                "first" => "FirstPage",
                "last" => "LastPage",
                _ => "Print",
            };
            Some(a("Named").with("N", name(n)))
        }
        "reset" => {
            let mut d = a("ResetForm");
            let l: Vec<Obj> = v.get("fields").and_then(|f| f.as_array()).map(|l| l.iter().filter_map(|x| x.as_str()).map(text).collect()).unwrap_or_default();
            if !l.is_empty() {
                d.set("Fields", l);
                d.set("Flags", i64::from(v.get("except").and_then(|x| x.as_bool()).unwrap_or(false)));
            }
            Some(d)
        }
        "submit" => {
            let url = v.get("url").and_then(|u| u.as_str()).map(str::trim).filter(|u| !u.is_empty()).ok_or("the address is missing")?;
            let flags = match v.get("format").and_then(|f| f.as_str()).unwrap_or("fdf") {
                "html" => 4,
                "xfdf" => 32,
                "pdf" => 256,
                _ => 0,
            };
            Some(a("SubmitForm").with("F", Dict::new().with("FS", name("URL")).with("F", Obj::Str(url.as_bytes().to_vec()))).with("Flags", flags))
        }
        "hide" | "script" | "other" => return Ok(()), // kept as it is
        k => return Err(format!("unknown button action: {k}")),
    };
    let mut aa = m.dict(w).and_then(|d| d.get("AA")).and_then(|o| m.rdict(o)).cloned();
    if let Some(x) = &mut aa {
        x.remove("U");
    }
    if let Some(wd) = m.dict_mut(w) {
        match d {
            Some(d) => wd.set("A", d),
            None => {
                wd.remove("A");
            }
        }
        match aa {
            Some(x) if !x.0.is_empty() => wd.set("AA", x),
            Some(_) => {
                wd.remove("AA");
            }
            None => {}
        }
    }
    Ok(())
}

/// Adds the properties to a field's JSON.
pub fn read(m: &Model, f: &Field, flags: i64, v: &mut Value) {
    let Some(&w) = f.widgets.first() else { return };
    let get = |k: &str| forms::inherited(m, f.obj, k);
    if let Some(t) = get("TU").and_then(|o| o.as_str_bytes()) {
        v["tooltip"] = json!(decode_text(t));
    }
    let hex = |k: &str| forms::mk_color(m, w, k).map(color_hex);
    v["border"] = json!(hex("BC"));
    v["fill"] = json!(hex("BG"));
    let (bw, bs) = border(m, w);
    v["borderWidth"] = json!(bw);
    v["borderStyle"] = json!(bs);
    let fl = m.dict(w).and_then(|d| m.rnum(d.get("F"))).unwrap_or(0.0) as i64;
    v["visibility"] = json!(if fl & 2 != 0 {
        "hidden"
    } else if fl & 32 != 0 {
        "print"
    } else if fl & 4 == 0 {
        "screen"
    } else {
        "visible"
    });
    match f.kind {
        "text" => {
            v["comb"] = json!(flags & FF_COMB != 0);
            v["noSpell"] = json!(flags & FF_NO_SPELL != 0);
            v["noScroll"] = json!(flags & FF_NO_SCROLL != 0);
        }
        "combo" | "list" => {
            v["editable"] = json!(flags & FF_EDIT != 0);
            v["sort"] = json!(flags & FF_SORT != 0);
        }
        "checkbox" | "radio" => v["mark"] = json!(mark(m, w).unwrap_or(if f.kind == "radio" { "circle" } else { "check" })),
        "push" => {
            v["caption"] = json!(caption(m, w));
            v["action"] = action(m, w);
        }
        _ => {}
    }
    if let Some(d) = m.dict(f.obj).filter(|_| matches!(f.kind, "text" | "combo")) {
        if let Some(b) = crate::formjs::read(m, d).as_object().filter(|b| !b.is_empty()) {
            for (k, x) in b {
                v[k] = x.clone();
            }
            let raw = v["value"].as_str().unwrap_or("").to_string();
            v["shown"] = json!(crate::formjs::shown(&Value::Object(b.clone()), &raw));
        }
    }
}

/// Writes the properties present in `v`; the caller draws the look again.
pub fn write(m: &mut Model, f: &Field, v: &Value) -> Result<(), String> {
    let mut bits = forms::ff(m, f.obj);
    let text_like = matches!(f.kind, "text" | "combo" | "list" | "push");
    for (k, bit, kinds) in [
        ("readOnly", forms::FF_READONLY, ""),
        ("required", forms::FF_REQUIRED, ""),
        ("multiline", forms::FF_MULTILINE, "text"),
        ("password", forms::FF_PASSWORD, "text"),
        ("comb", FF_COMB, "text"),
        ("noSpell", FF_NO_SPELL, "text"),
        ("noScroll", FF_NO_SCROLL, "text"),
        ("editable", FF_EDIT, "combo"),
        ("sort", FF_SORT, "combo list"),
        ("multiSelect", forms::FF_MULTISELECT, "list"),
    ] {
        if !kinds.is_empty() && !kinds.split(' ').any(|x| x == f.kind) {
            continue;
        }
        match v.get(k).and_then(|x| x.as_bool()) {
            Some(true) => bits |= bit,
            Some(false) => bits &= !bit,
            None => {}
        }
    }
    let before = forms::ff(m, f.obj);
    if let Some(ml) = v.get("maxLen").and_then(|x| x.as_u64()).filter(|_| f.kind == "text") {
        if let Some(d) = m.dict_mut(f.obj) {
            if ml > 0 {
                d.set("MaxLen", ml as i64);
            } else {
                d.remove("MaxLen");
            }
        }
    }
    if bits & FF_COMB != 0 && forms::inherited(m, f.obj, "MaxLen").is_none() {
        return Err("a field with one box per letter needs a longest length".into());
    }
    if bits & FF_COMB != 0 {
        bits &= !(forms::FF_MULTILINE | forms::FF_PASSWORD);
    }
    if let Some(d) = m.dict_mut(f.obj) {
        if bits != before {
            d.set("Ff", bits);
        }
        if let Some(t) = v.get("tooltip").and_then(|t| t.as_str()) {
            if t.is_empty() {
                d.remove("TU");
            } else {
                d.set("TU", text(t));
            }
        }
        if let Some(q) = v.get("align").and_then(|q| q.as_i64()).filter(|_| text_like) {
            d.set("Q", q.clamp(0, 2));
        }
    }
    if let Some(dv) = v.get("defaultValue").and_then(|x| x.as_str()) {
        let o = match f.kind {
            "checkbox" | "radio" => name(if dv.is_empty() { "Off" } else { dv }),
            _ => text(dv),
        };
        if let Some(d) = m.dict_mut(f.obj).filter(|_| !matches!(f.kind, "signature" | "push")) {
            if dv.is_empty() {
                d.remove("DV");
            } else {
                d.set("DV", o);
            }
        }
    }
    // Text size and colour.
    let size = v.get("fontSize").and_then(|x| x.as_f64());
    let color = v.get("color").and_then(|x| x.as_str()).and_then(parse_color);
    if (size.is_some() || color.is_some()) && f.kind != "signature" {
        let (s0, c0) = forms::parse_da(&forms::da_of(m, f.widgets.first().copied().unwrap_or(f.obj)));
        let da = format!("/Helv {} Tf {}", n(size.unwrap_or(s0).clamp(0.0, 400.0)), rgb_op(color.unwrap_or(c0), false));
        for id in std::iter::once(f.obj).chain(f.widgets.iter().copied()) {
            if let Some(d) = m.dict_mut(id) {
                if id == f.obj || d.contains("DA") {
                    d.set("DA", Obj::Str(da.clone().into_bytes()));
                }
            }
        }
    }
    if matches!(f.kind, "combo" | "list") {
        if let Some(a) = v.get("options").and_then(|x| x.as_array()) {
            let mut opts: Vec<(String, String)> = a
                .iter()
                .filter_map(|o| match o {
                    Value::String(s) => Some((s.clone(), s.clone())),
                    o => {
                        let l = o.get("label").or_else(|| o.get("value"))?.as_str()?.to_string();
                        Some((o.get("value").and_then(|x| x.as_str()).filter(|x| !x.is_empty()).unwrap_or(&l).to_string(), l))
                    }
                })
                .collect();
            if bits & FF_SORT != 0 {
                opts.sort_by(|a, b| a.1.cmp(&b.1));
            }
            let opts: Vec<Obj> = opts.into_iter().map(|(e, l)| if e == l { text(&l) } else { Obj::Array(vec![text(&e), text(&l)]) }).collect();
            if let Some(d) = m.dict_mut(f.obj) {
                d.set("Opt", Obj::Array(opts));
            }
        }
    }
    if matches!(f.kind, "text" | "combo") {
        crate::formjs::write(m, f.obj, v)?;
        if v.get("calculate").is_some() {
            order(m, f.obj, v["calculate"].get("kind").and_then(|k| k.as_str()).is_some_and(|k| k != "none"));
        }
    }
    for &w in &f.widgets {
        let mut mk = m.dict(w).and_then(|d| d.get("MK")).and_then(|o| m.rdict(o)).cloned().unwrap_or_default();
        let mut touched = false;
        for (k, key) in [("border", "BC"), ("fill", "BG")] {
            match v.get(k) {
                Some(Value::String(s)) if !s.is_empty() && s != "none" => {
                    mk.set(key, nums(&parse_color(s).ok_or_else(|| format!("{s} is not a colour"))?));
                    touched = true;
                }
                Some(Value::Null | Value::String(_)) => touched |= mk.remove(key).is_some(),
                _ => {}
            }
        }
        if let Some(c) = v.get("mark").and_then(|x| x.as_str()).and_then(|k| MARKS.iter().find(|x| x.0 == k)).filter(|_| matches!(f.kind, "checkbox" | "radio")) {
            mk.set("CA", Obj::Str(c.1.as_bytes().to_vec()));
            touched = true;
        }
        if let Some(c) = v.get("caption").and_then(|x| x.as_str()).filter(|_| f.kind == "push") {
            mk.set("CA", text(c));
            touched = true;
        }
        let (w0, s0) = border(m, w);
        let width = v.get("borderWidth").and_then(|x| x.as_f64());
        let style = v.get("borderStyle").and_then(|x| x.as_str());
        let fl0 = m.dict(w).and_then(|d| m.rnum(d.get("F"))).unwrap_or(0.0) as i64;
        let Some(d) = m.dict_mut(w) else { continue };
        if touched {
            d.set("MK", mk);
        }
        if width.is_some() || style.is_some() {
            let s = style.unwrap_or(s0);
            let s = STYLES.iter().find(|x| x.0 == s).map_or("S", |x| x.1);
            let mut bs = Dict::new().with("W", width.unwrap_or(w0).clamp(0.0, 12.0)).with("S", name(s));
            if s == "D" {
                bs.set("D", nums(&[3.0]));
            }
            d.set("BS", bs);
        }
        if let Some(k) = v.get("visibility").and_then(|x| x.as_str()) {
            let f = fl0 & !(2 | 4 | 32);
            d.set(
                "F",
                f | match k {
                    "hidden" => 2,
                    "print" => 4 | 32,
                    "screen" => 0,
                    _ => 4,
                },
            );
        }
    }
    if f.kind == "push" {
        if let Some(a) = v.get("action") {
            for &w in &f.widgets {
                write_action(m, w, a)?;
            }
        }
    }
    Ok(())
}

/// Puts a calculated field into the form's order of calculation (last), or takes it out.
fn order(m: &mut Model, obj: u32, on: bool) {
    let af = forms::ensure_acroform(m);
    let mut co = m.dict(af).and_then(|d| m.rarray(d.get("CO"))).cloned().unwrap_or_default();
    let has = co.contains(&Obj::Ref(obj));
    if on == has {
        return;
    }
    if on {
        co.push(Obj::Ref(obj));
    } else {
        co.retain(|o| *o != Obj::Ref(obj));
    }
    if let Some(d) = m.dict_mut(af) {
        if co.is_empty() {
            d.remove("CO");
        } else {
            d.set("CO", co);
        }
    }
}

fn plain_value(m: &Model, f: &Field) -> String {
    match forms::inherited(m, f.obj, "V") {
        Some(Obj::Str(s)) => decode_text(s),
        Some(Obj::Name(n)) if n.as_slice() != b"Off" => String::from_utf8_lossy(n).into_owned(),
        _ => String::new(),
    }
}

/// Works out every calculated field; returns those whose value changed.
pub fn calculate(m: &mut Model) -> Vec<Field> {
    let all = forms::fields(m);
    let rules: Vec<(usize, Value)> = {
        let mut r: Vec<(usize, Value)> = all.iter().enumerate().filter_map(|(i, f)| Some((i, crate::formjs::read(m, m.dict(f.obj)?).get("calculate")?.clone()))).collect();
        if r.is_empty() {
            return Vec::new();
        }
        // The order the file sets, others after.
        let co: Vec<u32> = forms::acroform_id(m).and_then(|a| m.dict(a)).and_then(|d| m.rarray(d.get("CO"))).map(|a| a.iter().filter_map(|o| o.as_ref_id()).collect()).unwrap_or_default();
        r.sort_by_key(|(i, _)| co.iter().position(|c| *c == all[*i].obj).unwrap_or(usize::MAX));
        r
    };
    let mut changed: Vec<usize> = Vec::new();
    // A total of totals settles after a few rounds, whatever the order.
    for _ in 0..4 {
        let mut any = false;
        for (i, rule) in &rules {
            let got = {
                let get = |nm: &str| -> Option<f64> {
                    let mut hit = all.iter().filter(|f| f.name == nm || f.name.strip_prefix(nm).is_some_and(|r| r.starts_with('.')));
                    let first = hit.next()?;
                    let num = |f: &Field| crate::formjs::plain(&plain_value(m, f));
                    let rest: Vec<f64> = hit.filter_map(num).collect();
                    if rest.is_empty() { num(first) } else { Some(num(first).unwrap_or(0.0) + rest.iter().sum::<f64>()) }
                };
                crate::formjs::calculate(rule, &get)
            };
            let new = got.unwrap_or_default();
            if plain_value(m, &all[*i]) != new {
                if let Some(d) = m.dict_mut(all[*i].obj) {
                    d.set("V", text(&new));
                }
                any = true;
                if !changed.contains(i) {
                    changed.push(*i);
                }
            }
        }
        if !any {
            break;
        }
    }
    changed.into_iter().map(|i| all[i].clone()).collect()
}

/// `pdf.fieldCheck { name, value }`: whether a typed value suits the field, how it is stored and shown.
pub fn check(m: &Model, v: &Value) -> Result<Value, String> {
    let nm = v.get("name").and_then(|x| x.as_str()).ok_or("name missing")?;
    let f = forms::find(m, nm).ok_or_else(|| format!("no field {nm}"))?;
    let typed = v.get("value").and_then(|x| x.as_str()).unwrap_or("");
    let b = m.dict(f.obj).map(|d| crate::formjs::read(m, d)).unwrap_or(json!({}));
    Ok(match crate::formjs::accept(&b, typed) {
        Ok(s) => json!({ "ok": true, "value": s, "shown": crate::formjs::shown(&b, &s) }),
        Err(e) => json!({ "ok": false, "error": e, "validate": b.get("validate"), "format": b.get("format") }),
    })
}

/// `moveField { name, widget?, page?, rect }`: another place or size; its look is drawn anew for the size.
pub fn place(m: &mut Model, v: &Value) -> Result<Field, String> {
    let nm = v.get("name").and_then(|x| x.as_str()).ok_or("moveField.name missing")?;
    let f = forms::find(m, nm).ok_or_else(|| format!("no field {nm}"))?;
    let w = match v.get("widget").and_then(|x| x.as_str()).and_then(|s| s.parse::<u32>().ok()) {
        Some(w) if f.widgets.contains(&w) => w,
        Some(_) => return Err("that box is not one of the field's".into()),
        None => *f.widgets.first().ok_or("the field has no box")?,
    };
    let from = forms::widget_pages(m).get(&w).copied().ok_or("the field is on no page")?;
    let to = v.get("page").and_then(|x| x.as_u64()).map_or(from, |p| p as usize);
    let page = *m.pages.get(to).ok_or("page out of range")?;
    let r: Vec<f64> = v.get("rect").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|x| x.as_f64()).collect()).unwrap_or_default();
    if r.len() != 4 || r[2] < 2.0 || r[3] < 2.0 {
        return Err("moveField.rect must be [x, y, w, h]".into());
    }
    let user = View::of(m, page).rect_to_user([r[0], r[1], r[2], r[3]]);
    if to != from {
        forms::detach_widget(m, w);
        forms::attach_widget(m, to, w);
    }
    if let Some(d) = m.dict_mut(w) {
        d.set("Rect", nums(&user));
        d.set("P", Obj::Ref(page));
    }
    Ok(f)
}

/// `copyField { name, pages?, dx?, dy?, count?, across? }`: copies with names of their own, on other pages
/// or beside each other on the same one. Returns the new names.
pub fn duplicate(m: &mut Model, v: &Value) -> Result<Vec<String>, String> {
    let nm = v.get("name").and_then(|x| x.as_str()).ok_or("copyField.name missing")?;
    let f = forms::find(m, nm).ok_or_else(|| format!("no field {nm}"))?;
    let at = forms::widget_pages(m);
    let home = f.widgets.first().and_then(|w| at.get(w)).copied().ok_or("the field is on no page")?;
    let num = |k: &str| v.get(k).and_then(|x| x.as_f64()).unwrap_or(0.0);
    let mut places: Vec<(usize, f64, f64)> = Vec::new();
    if v.get("pages").is_some() {
        places.extend(crate::edit::pages_arg(m, v, "pages")?.into_iter().filter(|p| *p != home).map(|p| (p, 0.0, 0.0)));
    } else {
        let (rows, cols) = ((num("rows") as i64).clamp(1, 200), (num("cols") as i64).clamp(1, 200));
        if rows * cols > 1 {
            for r in 0..rows {
                for c in 0..cols {
                    if r + c > 0 {
                        places.push((home, c as f64 * num("dx"), r as f64 * num("dy")));
                    }
                }
            }
        } else {
            places.push((home, num("dx"), num("dy")));
        }
    }
    let mut made = Vec::new();
    for (p, dx, dy) in places {
        let new = forms::unique_name(m, &format!("{}_2", nm.replace('.', "_")));
        let mut field = Dict::new();
        for k in ["FT", "Ff", "DV", "DA", "Q", "Opt", "MaxLen", "TU", "AA"] {
            if let Some(x) = forms::inherited(m, f.obj, k) {
                field.set(k, x.clone());
            }
        }
        if matches!(f.kind, "checkbox" | "radio") {
            field.set("V", name("Off"));
        }
        field.set("T", text(&new));
        let parent = m.alloc();
        let mut kids = Vec::new();
        for &w in &f.widgets {
            let Some(wp) = at.get(&w).copied() else { continue };
            let Some(mut d) = m.dict(w).cloned() else { continue };
            for k in ["T", "FT", "Ff", "V", "DV", "Opt", "MaxLen", "TU", "Kids", "AA"] {
                d.remove(k);
            }
            if matches!(f.kind, "checkbox" | "radio") {
                d.set("AS", name("Off"));
            }
            let r = m.rect(d.get("Rect")).unwrap_or([0.0; 4]);
            let mut vr = View::of(m, m.pages[wp]).rect_to_view(r);
            vr[0] += dx;
            vr[1] += dy;
            d.set("Rect", nums(&View::of(m, m.pages[p]).rect_to_user(vr)));
            d.set("P", Obj::Ref(m.pages[p]));
            d.set("Parent", Obj::Ref(parent));
            let id = m.add(d);
            forms::attach_widget(m, p, id);
            kids.push(Obj::Ref(id));
        }
        field.set("Kids", kids);
        m.objs.insert(parent, Obj::Dict(field));
        forms::add_root_field(m, parent);
        made.push(new);
    }
    Ok(made)
}

/// The boxes of a page in the order the Tab key visits them.
pub fn tabs(m: &Model, pi: usize) -> Vec<u32> {
    let page = m.pages[pi];
    let mut list = forms::widgets_on(m, page);
    let how = m.dict(page).and_then(|d| d.name("Tabs").map(|t| t.to_vec())).unwrap_or_default();
    sort(m, page, &mut list, &how);
    list
}

fn sort(m: &Model, page: u32, list: &mut [u32], how: &[u8]) {
    let col = match how {
        b"R" => false,
        b"C" => true,
        _ => return,
    };
    let view = View::of(m, page);
    let at = |w: u32| m.dict(w).and_then(|d| m.rect(d.get("Rect"))).map(|r| view.rect_to_view(r)).unwrap_or([0.0; 4]);
    // Boxes side by side within half their height make a row (a column the other way round).
    let mut v: Vec<(u32, [f64; 4])> = list.iter().map(|&w| (w, at(w))).collect();
    let (a, b) = if col { (0, 1) } else { (1, 0) };
    v.sort_by(|x, y| x.1[a].total_cmp(&y.1[a]));
    let mut i = 0;
    let mut out: Vec<u32> = Vec::new();
    while i < v.len() {
        let edge = v[i].1[a] + (v[i].1[a + 2] * 0.5).max(3.0);
        let mut j = i;
        while j < v.len() && v[j].1[a] < edge {
            j += 1;
        }
        v[i..j].sort_by(|x, y| x.1[b].total_cmp(&y.1[b]));
        out.extend(v[i..j].iter().map(|x| x.0));
        i = j;
    }
    list.copy_from_slice(&out);
}

/// `tabOrder { pages?, by: "row" | "column" | "list", names? }`: `list` puts the fields of `names` first,
/// in that order.
pub fn tab_order(m: &mut Model, v: &Value) -> Result<(), String> {
    let by = v.get("by").and_then(|x| x.as_str()).unwrap_or("row");
    let key: &[u8] = match by {
        "row" => b"R",
        "column" => b"C",
        "list" => b"",
        o => return Err(format!("unknown order: {o}")),
    };
    let names: Vec<&str> = v.get("names").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|s| s.as_str()).collect()).unwrap_or_default();
    let of: std::collections::HashMap<u32, usize> = forms::fields(m).iter().flat_map(|f| f.widgets.iter().map(|w| (*w, names.iter().position(|x| *x == f.name).unwrap_or(usize::MAX))).collect::<Vec<_>>()).collect();
    for p in crate::edit::pages_arg(m, v, "pages")? {
        let page = m.pages[p];
        let mut list = tabs(m, p);
        if by == "list" {
            list.sort_by_key(|w| of.get(w).copied().unwrap_or(usize::MAX));
        } else {
            sort(m, page, &mut list, key);
        }
        // The order in the file says the same, for programs that go by it.
        let mut next = list.into_iter();
        let widgets = forms::widgets_on(m, page);
        let annots: Vec<Obj> = m
            .dict(page)
            .and_then(|d| m.rarray(d.get("Annots")))
            .cloned()
            .unwrap_or_default()
            .into_iter()
            .map(|o| if o.as_ref_id().is_some_and(|r| widgets.contains(&r)) { Obj::Ref(next.next().expect("widget")) } else { o })
            .collect();
        if let Some(d) = m.dict_mut(page) {
            if !annots.is_empty() {
                d.set("Annots", annots);
            }
            if by == "list" {
                d.remove("Tabs");
            } else {
                d.set("Tabs", name(if by == "row" { "R" } else { "C" }));
            }
        }
    }
    Ok(())
}
