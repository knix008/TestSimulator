//! Actions: what a link, a button, a page or the document does — go to a page (with a view), to a
//! place named in the file, to another file, open a file or an address, run a script, show or hide
//! fields, reset or send the form, or a named command of the viewer — and the actions that follow
//! one another (`/Next`).

use crate::geom::View;
use crate::obj::{decode_text, name, text, Dict, Model, Obj};
use serde_json::{json, Value};

/// Named commands of the viewer that actions may ask for.
pub const NAMED: [&str; 16] = [
    "NextPage", "PrevPage", "FirstPage", "LastPage", "Print", "GoBack", "GoForward", "FullScreen", "Find", "SaveAs", "Close", "ZoomIn", "ZoomOut", "FitPage", "FitWidth", "SinglePage",
];

/// The text of a script (a string or a stream).
pub fn script_text(m: &Model, o: &Obj) -> Option<String> {
    match m.resolve(o) {
        Obj::Str(s) => Some(decode_text(s)),
        o @ Obj::Stream(_) => crate::cstream::decoded(o).map(|b| decode_text(&b)),
        _ => None,
    }
}

fn str_of(m: &Model, d: &Dict, k: &str) -> String {
    d.get(k).and_then(|o| m.resolve(o).as_str_bytes()).map(decode_text).unwrap_or_default()
}

/// A file specification: a string or a dictionary with `/UF` or `/F`.
pub fn file_spec(m: &Model, o: Option<&Obj>) -> String {
    match o.map(|o| m.resolve(o)) {
        Some(Obj::Dict(f)) => {
            let uf = str_of(m, f, "UF");
            if uf.is_empty() {
                str_of(m, f, "F")
            } else {
                uf
            }
        }
        Some(o) => o.as_str_bytes().map(decode_text).unwrap_or_default(),
        None => String::new(),
    }
}

/// Names of the fields an action lists (by reference or by name).
fn field_names(m: &Model, list: Option<&Obj>) -> Vec<String> {
    let all = crate::forms::fields(m);
    m.rarray(list)
        .map(|l| {
            l.iter()
                .filter_map(|o| match o {
                    Obj::Ref(r) => all.iter().find(|f| f.obj == *r || f.widgets.contains(r)).map(|f| f.name.clone()),
                    o => o.as_str_bytes().map(decode_text),
                })
                .collect()
        })
        .unwrap_or_default()
}

/// What a destination shows: the page, and how (`fit`, `fitH`, `fitV`, `xyz` with `left`/`top` in view space and `zoom`).
fn dest_view(m: &Model, d: &Obj) -> Value {
    let arr = match m.resolve(d) {
        Obj::Array(a) => a.clone(),
        Obj::Dict(x) => match x.get("D").map(|o| m.resolve(o)) {
            Some(Obj::Array(a)) => a.clone(),
            _ => Vec::new(),
        },
        _ => Vec::new(),
    };
    let page = crate::annot::dest_page(m, d);
    let mut v = json!({ "page": page });
    let kind = arr.get(1).and_then(|o| match o {
        Obj::Name(n) => Some(String::from_utf8_lossy(n).into_owned()),
        _ => None,
    });
    let num = |i: usize| arr.get(i).and_then(|o| m.resolve(o).as_f64());
    let view = page.and_then(|p| m.pages.get(p)).map(|&p| View::of(m, p));
    match kind.as_deref() {
        Some("XYZ") => {
            v["view"] = json!("xyz");
            if let Some(vw) = view {
                let (x, y) = vw.to_view(num(2).unwrap_or(vw.bx[0]), num(3).unwrap_or(vw.bx[3]));
                if num(2).is_some() {
                    v["left"] = json!(crate::text::r2(x));
                }
                if num(3).is_some() {
                    v["top"] = json!(crate::text::r2(y));
                }
            }
            if let Some(z) = num(4).filter(|z| *z > 0.0) {
                v["zoom"] = json!(z);
            }
        }
        Some("FitH" | "FitBH") => {
            v["view"] = json!("fitH");
            if let (Some(vw), Some(t)) = (view, num(2)) {
                v["top"] = json!(crate::text::r2(vw.to_view(vw.bx[0], t).1));
            }
        }
        Some("FitV" | "FitBV") => v["view"] = json!("fitV"),
        _ => v["view"] = json!("fit"),
    }
    v
}

/// One action (without what follows it) as JSON.
pub(crate) fn one(m: &Model, a: &Dict) -> Value {
    match a.name("S").unwrap_or(b"") {
        b"URI" => json!({ "kind": "url", "url": str_of(m, a, "URI") }),
        b"GoTo" => {
            let Some(d) = a.get("D") else { return json!({ "kind": "page", "page": null }) };
            match m.resolve(d) {
                Obj::Name(n) => json!({ "kind": "dest", "name": String::from_utf8_lossy(n), "page": crate::annot::dest_page(m, d) }),
                Obj::Str(s) => json!({ "kind": "dest", "name": decode_text(s), "page": crate::annot::dest_page(m, d) }),
                _ => {
                    let mut v = dest_view(m, d);
                    v["kind"] = json!("page");
                    v
                }
            }
        }
        b"GoToR" => {
            let mut v = json!({ "kind": "file", "file": file_spec(m, a.get("F")), "newWindow": matches!(a.get("NewWindow"), Some(Obj::Bool(true))) });
            match a.get("D").map(|o| m.resolve(o)) {
                Some(Obj::Array(d)) => {
                    v["page"] = json!(d.first().and_then(|o| m.resolve(o).as_f64()).map(|p| p as i64));
                }
                Some(Obj::Name(n)) => v["dest"] = json!(String::from_utf8_lossy(n)),
                Some(Obj::Str(s)) => v["dest"] = json!(decode_text(s)),
                _ => {}
            }
            v
        }
        b"Launch" => {
            let win = a.get("Win").and_then(|o| m.rdict(o)).map(|w| str_of(m, w, "F")).unwrap_or_default();
            let f = file_spec(m, a.get("F"));
            json!({ "kind": "launch", "file": if f.is_empty() { win } else { f } })
        }
        b"Named" => {
            let what = a.name("N").map(|x| String::from_utf8_lossy(x).into_owned()).unwrap_or_default();
            match what.as_str() {
                "NextPage" => json!({ "kind": "next" }),
                "PrevPage" => json!({ "kind": "prev" }),
                "FirstPage" => json!({ "kind": "first" }),
                "LastPage" => json!({ "kind": "last" }),
                "Print" => json!({ "kind": "print" }),
                _ => json!({ "kind": "named", "name": what }),
            }
        }
        b"ResetForm" => json!({ "kind": "reset", "fields": field_names(m, a.get("Fields")), "except": m.rnum(a.get("Flags")).unwrap_or(0.0) as i64 & 1 != 0 }),
        b"SubmitForm" => {
            let url = file_spec(m, a.get("F"));
            let fl = m.rnum(a.get("Flags")).unwrap_or(0.0) as i64;
            json!({ "kind": "submit", "url": url, "format": if fl & 4 != 0 { "html" } else if fl & 32 != 0 { "xfdf" } else if fl & 256 != 0 { "pdf" } else { "fdf" }, "fields": field_names(m, a.get("Fields")) })
        }
        b"Hide" => {
            let names = match a.get("T").map(|o| m.resolve(o)) {
                Some(Obj::Array(_)) => field_names(m, a.get("T")),
                Some(Obj::Str(s)) => vec![decode_text(s)],
                Some(Obj::Dict(_)) => a.get("T").and_then(|t| t.as_ref_id()).and_then(|r| crate::forms::fields(m).into_iter().find(|f| f.obj == r || f.widgets.contains(&r))).map(|f| vec![f.name]).unwrap_or_default(),
                _ => Vec::new(),
            };
            json!({ "kind": "hide", "fields": names, "hide": !matches!(a.get("H"), Some(Obj::Bool(false))) })
        }
        b"JavaScript" => {
            let js = a.get("JS").and_then(|o| script_text(m, o)).unwrap_or_default();
            let t = js.trim().trim_end_matches(';').trim();
            // A print button is usually the one-line script for it.
            if matches!(t, "this.print()" | "print()" | "this.print(true)" | "this.print({bUI:true})") {
                json!({ "kind": "print", "script": js })
            } else {
                json!({ "kind": "script", "script": js })
            }
        }
        _ => json!({ "kind": "other" }),
    }
}

/// An action and those that follow it, as `{ kind, …, then?: [actions] }`; `null` when there is none.
pub fn read(m: &Model, o: Option<&Obj>) -> Value {
    let Some(a) = o.and_then(|o| m.rdict(o)) else { return Value::Null };
    let mut v = one(m, a);
    let mut then = Vec::new();
    let mut next = a.get("Next").cloned();
    let mut guard = 0;
    while let Some(n) = next.take() {
        guard += 1;
        if guard > 32 {
            break;
        }
        let list: Vec<Obj> = match m.resolve(&n) {
            Obj::Array(l) => l.clone(),
            Obj::Dict(_) => vec![n.clone()],
            _ => Vec::new(),
        };
        for x in &list {
            if let Some(d) = m.rdict(x) {
                then.push(one(m, d));
                if let Some(nn) = d.get("Next") {
                    next = Some(nn.clone());
                }
            }
        }
    }
    if !then.is_empty() {
        v["then"] = json!(then);
    }
    v
}

/// The actions of a chain in order, as dictionaries.
pub fn chain(m: &Model, o: Option<&Obj>) -> Vec<Dict> {
    let mut out = Vec::new();
    let mut todo: Vec<Obj> = o.cloned().into_iter().collect();
    while let Some(x) = todo.pop() {
        if out.len() > 64 {
            break;
        }
        match m.resolve(&x) {
            Obj::Dict(d) => {
                out.push(d.clone());
                if let Some(n) = d.get("Next") {
                    match m.resolve(n) {
                        Obj::Array(l) => todo.extend(l.iter().rev().cloned()),
                        _ => todo.push(n.clone()),
                    }
                }
            }
            Obj::Array(l) => todo.extend(l.iter().rev().cloned()),
            _ => {}
        }
    }
    out
}

fn act(s: &str) -> Dict {
    Dict::new().with("Type", name("Action")).with("S", name(s))
}

fn names_obj(v: &Value, key: &str) -> Vec<Obj> {
    v.get(key).and_then(|f| f.as_array()).map(|l| l.iter().filter_map(|x| x.as_str()).filter(|s| !s.trim().is_empty()).map(|s| text(s.trim())).collect()).unwrap_or_default()
}

/// The destination array for a page and a view (`left`, `top` in view space).
pub fn dest_array(m: &Model, v: &Value) -> Result<Obj, String> {
    let pi = v.get("page").and_then(|p| p.as_u64()).unwrap_or(0) as usize;
    let p = *m.pages.get(pi).ok_or("page out of range")?;
    let vw = View::of(m, p);
    let f = |k: &str| v.get(k).and_then(|x| x.as_f64());
    Ok(match v.get("view").and_then(|x| x.as_str()).unwrap_or("fit") {
        "xyz" => {
            let (ux, uy) = vw.to_user(f("left").unwrap_or(0.0), f("top").unwrap_or(0.0));
            let zoom = f("zoom").filter(|z| *z > 0.0).map_or(Obj::Null, Obj::Real);
            Obj::Array(vec![
                Obj::Ref(p),
                name("XYZ"),
                if f("left").is_some() { Obj::Real(crate::text::r2(ux)) } else { Obj::Null },
                if f("top").is_some() { Obj::Real(crate::text::r2(uy)) } else { Obj::Null },
                zoom,
            ])
        }
        "fitH" => Obj::Array(vec![Obj::Ref(p), name("FitH"), f("top").map_or(Obj::Null, |t| Obj::Real(crate::text::r2(vw.to_user(0.0, t).1)))]),
        "fitV" => Obj::Array(vec![Obj::Ref(p), name("FitV"), Obj::Null]),
        _ => Obj::Array(vec![Obj::Ref(p), name("Fit")]),
    })
}

/// One action from JSON; `None` for `none`. Kinds `other` and unknown ones cannot be written.
fn build(m: &Model, v: &Value) -> Result<Option<Dict>, String> {
    let s = |k: &str| v.get(k).and_then(|x| x.as_str()).map(str::trim).unwrap_or("").to_string();
    let kind = v.get("kind").and_then(|k| k.as_str()).unwrap_or("none");
    Ok(Some(match kind {
        "none" => return Ok(None),
        "url" => {
            let url = s("url");
            if url.is_empty() {
                return Err("the address is missing".into());
            }
            act("URI").with("URI", Obj::Str(url.into_bytes()))
        }
        "page" => act("GoTo").with("D", dest_array(m, v)?),
        "dest" => {
            let nm = s("name");
            if nm.is_empty() {
                return Err("the destination's name is missing".into());
            }
            act("GoTo").with("D", text(&nm))
        }
        "file" => {
            let f = s("file");
            if f.is_empty() {
                return Err("the file is missing".into());
            }
            let fs = Dict::new().with("Type", name("Filespec")).with("F", text(&f)).with("UF", text(&f));
            let d = if !s("dest").is_empty() {
                text(&s("dest"))
            } else {
                Obj::Array(vec![Obj::Int(v.get("page").and_then(|p| p.as_i64()).unwrap_or(0).max(0)), name("Fit")])
            };
            let mut a = act("GoToR").with("F", fs).with("D", d);
            if v.get("newWindow").and_then(|x| x.as_bool()).unwrap_or(false) {
                a.set("NewWindow", true);
            }
            a
        }
        "launch" => {
            let f = s("file");
            if f.is_empty() {
                return Err("the file is missing".into());
            }
            act("Launch").with("F", Dict::new().with("Type", name("Filespec")).with("F", text(&f)).with("UF", text(&f)))
        }
        "next" | "prev" | "first" | "last" | "print" | "named" => {
            let n = match kind {
                "next" => "NextPage".to_string(),
                "prev" => "PrevPage".into(),
                "first" => "FirstPage".into(),
                "last" => "LastPage".into(),
                "print" => "Print".into(),
                _ => s("name"),
            };
            if !NAMED.contains(&n.as_str()) {
                return Err(format!("unknown command: {n}"));
            }
            act("Named").with("N", name(&n))
        }
        "reset" => {
            let mut d = act("ResetForm");
            let l = names_obj(v, "fields");
            if !l.is_empty() {
                d.set("Fields", l);
                d.set("Flags", i64::from(v.get("except").and_then(|x| x.as_bool()).unwrap_or(false)));
            }
            d
        }
        "submit" => {
            let url = s("url");
            if url.is_empty() {
                return Err("the address is missing".into());
            }
            let flags = match v.get("format").and_then(|f| f.as_str()).unwrap_or("fdf") {
                "html" => 4,
                "xfdf" => 32,
                "pdf" => 256,
                _ => 0,
            };
            let mut d = act("SubmitForm").with("F", Dict::new().with("FS", name("URL")).with("F", Obj::Str(url.into_bytes()))).with("Flags", flags);
            let l = names_obj(v, "fields");
            if !l.is_empty() {
                d.set("Fields", l);
            }
            d
        }
        "hide" => {
            let l = names_obj(v, "fields");
            if l.is_empty() {
                return Err("no fields to show or hide".into());
            }
            act("Hide").with("T", if l.len() == 1 { l[0].clone() } else { Obj::Array(l) }).with("H", v.get("hide").and_then(|x| x.as_bool()).unwrap_or(true))
        }
        "script" => {
            let js = v.get("script").and_then(|x| x.as_str()).unwrap_or("");
            // Checked before it is kept: a script that cannot be read would fail later without a word.
            crate::js::parse::Parser::program(js).map_err(|e| format!("script: {e}"))?;
            act("JavaScript").with("JS", text(js))
        }
        k => return Err(format!("unknown action: {k}")),
    }))
}

/// Writes an action and those following it (`then`); `None` for `none`.
pub fn write(m: &mut Model, v: &Value) -> Result<Option<Obj>, String> {
    let Some(mut first) = build(m, v)? else { return Ok(None) };
    let mut rest = Vec::new();
    for x in v.get("then").and_then(|t| t.as_array()).into_iter().flatten() {
        if let Some(d) = build(m, x)? {
            rest.push(Obj::Ref(m.add(d)));
        }
    }
    if !rest.is_empty() {
        first.set("Next", if rest.len() == 1 { rest.remove(0) } else { Obj::Array(rest) });
    }
    Ok(Some(Obj::Dict(first)))
}

/// Names of the destinations the document names (for links and buttons that go to one).
pub fn destinations(m: &Model) -> Vec<Value> {
    let mut out = Vec::new();
    if let Some(d) = m.catalog().and_then(|c| c.get("Dests")).and_then(|o| m.rdict(o)) {
        for (k, v) in &d.0 {
            out.push(json!({ "name": String::from_utf8_lossy(k), "page": crate::annot::dest_page(m, v) }));
        }
    }
    let tree = m.catalog().and_then(|c| c.get("Names")).and_then(|o| m.rdict(o)).and_then(|n| n.get("Dests")).and_then(|o| m.rdict(o)).cloned();
    if let Some(t) = tree {
        name_tree(m, &t, 0, &mut |k, v| out.push(json!({ "name": k, "page": crate::annot::dest_page(m, v) })));
    }
    out
}

/// Every entry of a name tree.
pub fn name_tree(m: &Model, node: &Dict, depth: u32, f: &mut dyn FnMut(String, &Obj)) {
    if depth > 32 {
        return;
    }
    if let Some(names) = m.rarray(node.get("Names")) {
        for pair in names.chunks(2) {
            if let [k, v] = pair {
                if let Some(s) = m.resolve(k).as_str_bytes() {
                    f(decode_text(s), v);
                }
            }
        }
    }
    if let Some(kids) = m.rarray(node.get("Kids")) {
        for k in kids.clone() {
            if let Some(d) = m.rdict(&k).cloned() {
                name_tree(m, &d, depth + 1, f);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn doc() -> Model {
        let mut m = Model::default();
        let pages = m.add(Dict::new().with("Type", name("Pages")));
        let p0 = m.add(Dict::new().with("Type", name("Page")).with("MediaBox", crate::obj::nums(&[0.0, 0.0, 600.0, 800.0])));
        let p1 = m.add(Dict::new().with("Type", name("Page")).with("MediaBox", crate::obj::nums(&[0.0, 0.0, 600.0, 800.0])));
        m.root = m.add(Dict::new().with("Type", name("Catalog")).with("Pages", Obj::Ref(pages)));
        m.pages_root = pages;
        m.pages = vec![p0, p1];
        m.sync_pages();
        m
    }

    #[test]
    fn round_trips() {
        let mut m = doc();
        for v in [
            json!({ "kind": "page", "page": 1, "view": "xyz", "left": 10.0, "top": 100.0, "zoom": 2.0 }),
            json!({ "kind": "page", "page": 0, "view": "fitH", "top": 50.0 }),
            json!({ "kind": "dest", "name": "Chapter2" }),
            json!({ "kind": "file", "file": "other.pdf", "page": 3, "newWindow": true }),
            json!({ "kind": "launch", "file": "notes.txt" }),
            json!({ "kind": "named", "name": "FullScreen" }),
            json!({ "kind": "hide", "fields": ["a", "b"], "hide": false }),
            json!({ "kind": "script", "script": "app.alert('hi');" }),
        ] {
            let a = write(&mut m, &v).unwrap().unwrap();
            let back = read(&m, Some(&a));
            for (k, x) in v.as_object().unwrap() {
                assert_eq!(&back[k], x, "{k} of {v}");
            }
        }
        let a = write(&mut m, &json!({ "kind": "script", "script": "x = 1;", "then": [{ "kind": "next" }, { "kind": "url", "url": "https://example.com" }] })).unwrap().unwrap();
        let back = read(&m, Some(&a));
        assert_eq!(back["then"].as_array().unwrap().len(), 2);
        assert_eq!(chain(&m, Some(&a)).len(), 3);
        assert!(write(&mut m, &json!({ "kind": "script", "script": "if (" })).is_err());
        assert!(write(&mut m, &json!({ "kind": "named", "name": "Format C:" })).is_err());
    }
}
