//! Bookmarks, page labels, and how the document opens: read as JSON, written back as a whole.

use crate::annot::dest_page;
use crate::geom::View;
use crate::obj::{decode_text, name, nums, text, Dict, Model, Obj};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashSet};

/// The bookmarks as a tree: `id`, `title`, `page`, `y` (view space), `uri`, `action` (another kind of
/// target, kept as it is), `bold`, `italic`, `color`, `open`, `children`.
pub fn read(m: &Model) -> Vec<Value> {
    let first = m.catalog().and_then(|c| m.rdict(c.get("Outlines")?)).and_then(|o| o.get("First")).and_then(|f| f.as_ref_id());
    items(m, first, &mut HashSet::new(), 0)
}

fn items(m: &Model, mut cur: Option<u32>, seen: &mut HashSet<u32>, depth: u32) -> Vec<Value> {
    let mut out = Vec::new();
    while let Some(id) = cur {
        if depth > 64 || !seen.insert(id) {
            break;
        }
        let Some(d) = m.dict(id) else { break };
        let title = d.get("Title").and_then(|o| m.resolve(o).as_str_bytes()).map(decode_text).unwrap_or_default();
        let act = d.get("A").and_then(|a| m.rdict(a));
        let dest = d.get("Dest").or_else(|| act.filter(|a| a.is_type("S", "GoTo")).and_then(|a| a.get("D")));
        let page = dest.and_then(|o| dest_page(m, o));
        let children = items(m, d.get("First").and_then(|f| f.as_ref_id()), seen, depth + 1);
        let mut v = json!({ "id": id, "title": title, "page": page, "children": children });
        if let Some(y) = dest.and_then(|o| dest_y(m, o, page?)) {
            v["y"] = json!(crate::text::r2(y));
        }
        if let Some(a) = act {
            if a.is_type("S", "URI") {
                v["uri"] = json!(a.get("URI").and_then(|o| m.resolve(o).as_str_bytes()).map(decode_text).unwrap_or_default());
            } else if page.is_none() {
                v["action"] = json!(String::from_utf8_lossy(a.name("S").unwrap_or_default()));
            }
        }
        let f = m.rnum(d.get("F")).unwrap_or(0.0) as i64;
        v["bold"] = json!(f & 2 != 0);
        v["italic"] = json!(f & 1 != 0);
        let c: Vec<f64> = m.rarray(d.get("C")).map(|a| a.iter().filter_map(|x| m.resolve(x).as_f64()).collect()).unwrap_or_default();
        if c.len() == 3 && c.iter().any(|x| *x > 0.0) {
            v["color"] = json!(crate::content::color_hex([c[0], c[1], c[2]]));
        }
        v["open"] = json!(m.rnum(d.get("Count")).unwrap_or(0.0) >= 0.0);
        out.push(v);
        cur = d.get("Next").and_then(|n| n.as_ref_id());
    }
    out
}

/// The place on the page an explicit destination goes to, from the top of the page as shown.
fn dest_y(m: &Model, o: &Obj, page: usize) -> Option<f64> {
    let o = match m.resolve(o) {
        Obj::Dict(d) => m.resolve(d.get("D")?),
        o => o,
    };
    let a = o.as_array()?;
    let view = View::of(m, *m.pages.get(page)?);
    let at = |i: usize| a.get(i).and_then(|x| m.resolve(x).as_f64());
    let (x, y) = match m.resolve(a.get(1)?) {
        Obj::Name(n) if n == b"XYZ" => (at(2).unwrap_or(view.bx[0]), at(3)?),
        Obj::Name(n) if n == b"FitH" || n == b"FitBH" => (view.bx[0], at(2)?),
        Obj::Name(n) if n == b"FitR" => (at(2)?, at(5)?),
        _ => return None,
    };
    Some(view.to_view(x, y).1.clamp(0.0, view.size().1))
}

/// `setOutline { items }`: the whole tree, as [`read`] gives it. An item with the `id` of one there keeps
/// its target when `page` and `uri` say nothing new.
pub fn set(m: &mut Model, v: &Value) -> Result<(), String> {
    let list = v.get("items").and_then(|x| x.as_array()).ok_or("setOutline.items missing")?.clone();
    let root = m.root;
    if list.is_empty() {
        if let Some(c) = m.dict_mut(root) {
            c.remove("Outlines");
            if c.is_type("PageMode", "UseOutlines") {
                c.remove("PageMode");
            }
        }
        return Ok(());
    }
    let top = m.add(Dict::new().with("Type", name("Outlines")));
    let (first, last, count) = put(m, &list, top, 0)?;
    if let Some(d) = m.dict_mut(top) {
        d.set("First", Obj::Ref(first));
        d.set("Last", Obj::Ref(last));
        d.set("Count", count);
    }
    if let Some(c) = m.dict_mut(root) {
        c.set("Outlines", Obj::Ref(top));
    }
    Ok(())
}

fn put(m: &mut Model, list: &[Value], parent: u32, depth: u32) -> Result<(u32, u32, i64), String> {
    if depth > 32 {
        return Err("the bookmarks are nested too deeply".into());
    }
    let ids: Vec<u32> = list.iter().map(|_| m.alloc()).collect();
    let mut shown = list.len() as i64;
    for (i, it) in list.iter().enumerate() {
        let old = it.get("id").and_then(|x| x.as_u64()).and_then(|id| m.dict(id as u32)).filter(|d| d.contains("Title")).cloned();
        let mut d = Dict::new().with("Title", text(it.get("title").and_then(|t| t.as_str()).unwrap_or(""))).with("Parent", Obj::Ref(parent));
        let page = it.get("page").and_then(|p| p.as_u64()).map(|p| p as usize);
        let uri = it.get("uri").and_then(|u| u.as_str()).filter(|u| !u.is_empty());
        let y = it.get("y").and_then(|y| y.as_f64());
        let kept = old.as_ref().filter(|o| {
            let dest = o.get("Dest").or_else(|| o.get("A").and_then(|a| m.rdict(a)).and_then(|a| a.get("D")));
            uri.is_none() && dest.and_then(|x| dest_page(m, x)) == page && (y.is_none() || page.is_none() || dest.and_then(|x| dest_y(m, x, page?)).is_some_and(|a| (a - y.unwrap_or(a)).abs() < 0.02))
        });
        if let Some(o) = kept {
            for k in ["Dest", "A", "SE"] {
                if let Some(x) = o.get(k) {
                    d.set(k, x.clone());
                }
            }
        } else if let Some(u) = uri {
            d.set("A", Dict::new().with("S", name("URI")).with("URI", text(u)));
        } else if let Some(&p) = page.and_then(|p| m.pages.get(p)) {
            let view = View::of(m, p);
            let (ux, uy) = view.to_user(0.0, y.unwrap_or(0.0));
            d.set("Dest", vec![Obj::Ref(p), name("XYZ"), Obj::Real(ux), Obj::Real(uy), Obj::Null]);
        }
        let on = |k: &str| it.get(k).and_then(|x| x.as_bool()).unwrap_or(false);
        let f = i64::from(on("italic")) | i64::from(on("bold")) << 1;
        if f != 0 {
            d.set("F", f);
        }
        if let Some(c) = it.get("color").and_then(|c| c.as_str()).and_then(crate::content::parse_color).filter(|c| *c != [0.0; 3]) {
            d.set("C", nums(&c));
        }
        if i > 0 {
            d.set("Prev", Obj::Ref(ids[i - 1]));
        }
        if i + 1 < ids.len() {
            d.set("Next", Obj::Ref(ids[i + 1]));
        }
        if let Some(kids) = it.get("children").and_then(|k| k.as_array()).filter(|k| !k.is_empty()) {
            let (a, b, n) = put(m, kids, ids[i], depth + 1)?;
            let open = it.get("open").and_then(|x| x.as_bool()).unwrap_or(true);
            d.set("First", Obj::Ref(a));
            d.set("Last", Obj::Ref(b));
            d.set("Count", if open { n } else { -n });
            if open {
                shown += n;
            }
        }
        m.objs.insert(ids[i], Obj::Dict(d));
    }
    Ok((ids[0], ids[ids.len() - 1], shown))
}

/// The bookmarks of `src` for the pages brought over, put after those of `dst` (under `title` when given).
pub fn append(dst: &mut Model, src: &Model, pages: &[usize], at: usize, title: Option<&str>) -> Result<(), String> {
    fn moved(list: &[Value], map: &BTreeMap<u64, usize>) -> Vec<Value> {
        list.iter()
            .filter_map(|it| {
                let kids = moved(it["children"].as_array()?, map);
                let page = it["page"].as_u64().and_then(|p| map.get(&p));
                if page.is_none() && kids.is_empty() && it.get("uri").is_none() {
                    return None;
                }
                let mut v = it.clone();
                v["page"] = json!(page);
                v["children"] = json!(kids);
                v.as_object_mut()?.remove("id");
                Some(v)
            })
            .collect()
    }
    let map: BTreeMap<u64, usize> = pages.iter().enumerate().map(|(i, p)| (*p as u64, at + i)).collect();
    let mut add = moved(&read(src), &map);
    if let Some(t) = title.filter(|t| !t.is_empty()) {
        add = vec![json!({ "title": t, "page": at, "children": add })];
    }
    if add.is_empty() {
        return Ok(());
    }
    let mut all = read(dst);
    all.extend(add);
    set(dst, &json!({ "items": all }))
}

/// Bookmarks to pages that are no longer there go (those under them that still lead somewhere move up).
pub fn prune(m: &mut Model) {
    fn left(list: &[Value], gone: &mut bool) -> Vec<Value> {
        let mut out = Vec::new();
        for it in list {
            let kids = left(it["children"].as_array().map(|a| a.as_slice()).unwrap_or_default(), gone);
            if it["page"].is_null() && it.get("uri").is_none() && it.get("action").is_none() {
                *gone = true;
                out.extend(kids);
            } else {
                let mut v = it.clone();
                v["children"] = json!(kids);
                out.push(v);
            }
        }
        out
    }
    let mut gone = false;
    let list = left(&read(m), &mut gone);
    if gone {
        let _ = set(m, &json!({ "items": list }));
    }
}

fn roman(mut n: i64) -> String {
    let mut s = String::new();
    if !(1..10000).contains(&n) {
        return n.to_string();
    }
    for (v, r) in [(1000, "m"), (900, "cm"), (500, "d"), (400, "cd"), (100, "c"), (90, "xc"), (50, "l"), (40, "xl"), (10, "x"), (9, "ix"), (5, "v"), (4, "iv"), (1, "i")] {
        while n >= v {
            s += r;
            n -= v;
        }
    }
    s
}

fn letters(n: i64) -> String {
    if n < 1 {
        return String::new();
    }
    let c = (b'a' + ((n - 1) % 26) as u8) as char;
    c.to_string().repeat(((n - 1) / 26 + 1).min(50) as usize)
}

/// Ranges of page labels: `page` (first page), `style` (`D`, `r`, `R`, `a`, `A` or ""), `prefix`, `start`.
pub fn label_ranges(m: &Model) -> Vec<Value> {
    let mut found = BTreeMap::new();
    fn walk(m: &Model, d: &Dict, out: &mut BTreeMap<i64, Value>, depth: u32) {
        for pair in m.rarray(d.get("Nums")).map(|a| a.as_slice()).unwrap_or_default().chunks_exact(2) {
            if let (Some(k), Some(l)) = (m.resolve(&pair[0]).as_f64(), m.rdict(&pair[1])) {
                out.insert(
                    k as i64,
                    json!({
                        "page": k as i64,
                        "style": String::from_utf8_lossy(l.name("S").unwrap_or_default()),
                        "prefix": l.get("P").and_then(|o| m.resolve(o).as_str_bytes()).map(decode_text).unwrap_or_default(),
                        "start": m.rnum(l.get("St")).unwrap_or(1.0) as i64,
                    }),
                );
            }
        }
        if depth < 16 {
            for k in m.rarray(d.get("Kids")).into_iter().flatten().filter_map(|k| m.rdict(k)) {
                walk(m, k, out, depth + 1);
            }
        }
    }
    if let Some(d) = m.catalog().and_then(|c| c.get("PageLabels")).and_then(|o| m.rdict(o)) {
        walk(m, d, &mut found, 0);
    }
    found.into_values().collect()
}

/// The label of every page; empty when the document has none.
pub fn labels(m: &Model) -> Vec<String> {
    let ranges = label_ranges(m);
    if ranges.is_empty() {
        return Vec::new();
    }
    (0..m.pages.len() as i64)
        .map(|p| {
            let Some(r) = ranges.iter().rev().find(|r| r["page"].as_i64().is_some_and(|a| a <= p)) else { return (p + 1).to_string() };
            let n = r["start"].as_i64().unwrap_or(1) + p - r["page"].as_i64().unwrap_or(0);
            let num = match r["style"].as_str().unwrap_or("") {
                "D" => n.to_string(),
                "r" => roman(n),
                "R" => roman(n).to_uppercase(),
                "a" => letters(n),
                "A" => letters(n).to_uppercase(),
                _ => String::new(),
            };
            format!("{}{num}", r["prefix"].as_str().unwrap_or(""))
        })
        .collect()
}

/// `setLabels { ranges }`: as [`label_ranges`] gives them; an empty list takes the labels out.
pub fn set_labels(m: &mut Model, v: &Value) -> Result<(), String> {
    let ranges = v.get("ranges").and_then(|x| x.as_array()).ok_or("setLabels.ranges missing")?;
    let mut by_page = BTreeMap::new();
    for r in ranges {
        let p = r.get("page").and_then(|p| p.as_u64()).ok_or("setLabels: page missing")? as usize;
        if p >= m.pages.len() {
            return Err(format!("page {p} out of range"));
        }
        let mut d = Dict::new();
        let style = r.get("style").and_then(|s| s.as_str()).unwrap_or("D");
        if ["D", "r", "R", "a", "A"].contains(&style) {
            d.set("S", name(style));
        }
        if let Some(x) = r.get("prefix").and_then(|s| s.as_str()).filter(|s| !s.is_empty()) {
            d.set("P", text(x));
        }
        let start = r.get("start").and_then(|s| s.as_i64()).unwrap_or(1).max(1);
        if start != 1 {
            d.set("St", start);
        }
        by_page.insert(p, d);
    }
    let root = m.root;
    if !by_page.is_empty() && !by_page.contains_key(&0) {
        // The first page must have a label; plain numbers until the first range.
        by_page.insert(0, Dict::new().with("S", name("D")));
    }
    if let Some(c) = m.dict_mut(root) {
        if by_page.is_empty() {
            c.remove("PageLabels");
        } else {
            let list: Vec<Obj> = by_page.into_iter().flat_map(|(p, d)| [Obj::from(p), Obj::Dict(d)]).collect();
            c.set("PageLabels", Dict::new().with("Nums", list));
        }
    }
    Ok(())
}

/// The labels after pages were added, taken out or moved: `from[i]` is the old place of page `i`, `None`
/// for a new page. Every page keeps the label it had.
pub fn relabel(m: &mut Model, old: &[String], from: &[Option<usize>]) {
    if old.is_empty() {
        return;
    }
    // Back into ranges: pages whose labels count on from the one before stay in its range.
    let ranges = label_ranges(m);
    let style_of = |p: usize| ranges.iter().rev().find(|r| r["page"].as_u64().is_some_and(|a| a as usize <= p)).cloned();
    let mut out: Vec<Value> = Vec::new();
    let mut last: Option<(Value, i64)> = None;
    for (i, f) in from.iter().enumerate() {
        let (r, num) = match f.filter(|&p| p < old.len()).and_then(|p| Some((style_of(p)?, p))) {
            Some((r, p)) => {
                let num = r["start"].as_i64().unwrap_or(1) + (p as i64 - r["page"].as_i64().unwrap_or(0));
                (r, num)
            }
            // A new page goes on counting.
            None => match &last {
                Some((r, n)) => (r.clone(), n + 1),
                None => (json!({ "style": "D", "prefix": "" }), 1),
            },
        };
        let goes_on = last.as_ref().is_some_and(|(lr, ln)| lr["style"] == r["style"] && lr["prefix"] == r["prefix"] && *ln + 1 == num);
        if !goes_on {
            out.push(json!({ "page": i, "style": r["style"], "prefix": r["prefix"], "start": num.max(1) }));
        }
        last = Some((r, num));
    }
    let _ = set_labels(m, &json!({ "ranges": out }));
}

/// How the document opens: `layout`, `mode`, `page`, `zoom` (a factor, or `fit`, `width`), and the window.
pub fn opening(m: &Model) -> Value {
    let Some(c) = m.catalog() else { return Value::Null };
    let nm = |k: &str| String::from_utf8_lossy(c.name(k).unwrap_or_default()).into_owned();
    let mut v = json!({ "layout": nm("PageLayout"), "mode": nm("PageMode") });
    let act = c.get("OpenAction").map(|o| m.resolve(o));
    let dest = match act {
        Some(Obj::Dict(d)) if d.is_type("S", "GoTo") => d.get("D"),
        Some(a @ Obj::Array(_)) => Some(a),
        _ => None,
    };
    if let Some(d) = dest {
        v["page"] = json!(dest_page(m, d));
        if let Some(a) = m.resolve(d).as_array() {
            v["zoom"] = match a.get(1).map(|x| m.resolve(x)) {
                Some(Obj::Name(n)) if n == b"Fit" || n == b"FitB" => json!("fit"),
                Some(Obj::Name(n)) if n == b"FitH" || n == b"FitBH" => json!("width"),
                _ => json!(a.get(4).and_then(|z| m.resolve(z).as_f64()).filter(|z| *z > 0.0)),
            };
        }
    }
    let p = c.get("ViewerPreferences").and_then(|o| m.rdict(o));
    let on = |k: &str| p.and_then(|p| p.get(k)).is_some_and(|o| matches!(m.resolve(o), Obj::Bool(true)));
    v["hideToolbar"] = json!(on("HideToolbar"));
    v["hideMenubar"] = json!(on("HideMenubar"));
    v["showTitle"] = json!(on("DisplayDocTitle"));
    v["fitWindow"] = json!(on("FitWindow"));
    v["rightToLeft"] = json!(p.is_some_and(|p| p.is_type("Direction", "R2L")));
    v["lang"] = json!(c.get("Lang").and_then(|o| m.resolve(o).as_str_bytes()).map(decode_text).unwrap_or_default());
    v
}

/// `setView { layout?, mode?, page?, zoom?, showTitle?, hideToolbar?, hideMenubar?, fitWindow?, rightToLeft?, lang? }`.
pub fn set_opening(m: &mut Model, v: &Value) -> Result<(), String> {
    let old = opening(m);
    let root = m.root;
    let mut prefs = m.catalog().and_then(|c| c.get("ViewerPreferences")).and_then(|o| m.rdict(o)).cloned().unwrap_or_default();
    for (k, pk) in [("hideToolbar", "HideToolbar"), ("hideMenubar", "HideMenubar"), ("showTitle", "DisplayDocTitle"), ("fitWindow", "FitWindow")] {
        match v.get(k).and_then(|x| x.as_bool()) {
            Some(true) => prefs.set(pk, true),
            Some(false) => {
                prefs.remove(pk);
            }
            None => {}
        }
    }
    match v.get("rightToLeft").and_then(|x| x.as_bool()) {
        Some(true) => prefs.set("Direction", name("R2L")),
        Some(false) => {
            prefs.remove("Direction");
        }
        None => {}
    }
    let mut open = None;
    if v.get("page").is_some() || v.get("zoom").is_some() {
        let page = v.get("page").or(old.get("page")).and_then(|p| p.as_u64()).unwrap_or(0) as usize;
        let p = *m.pages.get(page).ok_or("setView: page out of range")?;
        let zoom = v.get("zoom").or(old.get("zoom")).cloned().unwrap_or(Value::Null);
        let top = View::of(m, p).bx[3];
        open = Some(match zoom.as_str() {
            Some("fit") => vec![Obj::Ref(p), name("Fit")],
            Some("width") => vec![Obj::Ref(p), name("FitH"), Obj::Real(top)],
            _ if page == 0 && zoom.as_f64().is_none() => vec![],
            _ => vec![Obj::Ref(p), name("XYZ"), Obj::Null, Obj::Real(top), zoom.as_f64().map_or(Obj::Null, Obj::Real)],
        });
    }
    let Some(c) = m.dict_mut(root) else { return Ok(()) };
    for (k, pk, known) in [
        ("layout", "PageLayout", ["SinglePage", "OneColumn", "TwoColumnLeft", "TwoColumnRight", "TwoPageLeft", "TwoPageRight"]),
        ("mode", "PageMode", ["UseNone", "UseOutlines", "UseThumbs", "FullScreen", "UseOC", "UseAttachments"]),
    ] {
        match v.get(k).and_then(|x| x.as_str()) {
            Some(x) if known.contains(&x) => c.set(pk, name(x)),
            Some(_) => {
                c.remove(pk);
            }
            None => {}
        }
    }
    if let Some(l) = v.get("lang").and_then(|x| x.as_str()) {
        if l.is_empty() {
            c.remove("Lang");
        } else {
            c.set("Lang", text(l));
        }
    }
    if prefs.0.is_empty() {
        c.remove("ViewerPreferences");
    } else {
        c.set("ViewerPreferences", prefs);
    }
    match open {
        Some(a) if a.is_empty() => {
            c.remove("OpenAction");
        }
        Some(a) => c.set("OpenAction", a),
        None => {}
    }
    Ok(())
}
