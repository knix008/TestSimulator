//! Work on whole pages: resizing, replacing, several on a sheet, booklets, posters, and where to split.

use crate::content::n;
use crate::cstream::{self, Mat};
use crate::edit::{self, cm, f64_arg, pages_arg};
use crate::geom::View;
use crate::obj::{collect_refs, flate_stream, name, nums, Dict, Model, Obj};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

/// Moves and scales a page's content and its annotations by `mx` (user space), and gives it the box `bx`.
fn transform(m: &mut Model, page: u32, mx: Mat, bx: [f64; 4]) {
    let old = match m.dict(page).and_then(|d| d.get("Contents")).map(|o| (o.clone(), m.resolve(o))) {
        Some((_, Obj::Array(a))) => a.clone(),
        Some((o, Obj::Stream(_))) => vec![o],
        _ => Vec::new(),
    };
    if !old.is_empty() {
        let a = m.add(flate_stream(Dict::new(), format!("q {}\n", cm(mx)).as_bytes()));
        let b = m.add(flate_stream(Dict::new(), b"\nQ\n"));
        let list: Vec<Obj> = [Obj::Ref(a)].into_iter().chain(old).chain([Obj::Ref(b)]).collect();
        if let Some(d) = m.dict_mut(page) {
            d.set("Contents", list);
        }
    }
    let map = |v: &[f64]| -> Vec<f64> { v.chunks_exact(2).flat_map(|p| [mx[0] * p[0] + mx[2] * p[1] + mx[4], mx[1] * p[0] + mx[3] * p[1] + mx[5]]).collect() };
    let list: Vec<u32> = m.dict(page).and_then(|d| m.rarray(d.get("Annots"))).map(|a| a.iter().filter_map(|o| o.as_ref_id()).collect()).unwrap_or_default();
    for a in list {
        let Some(mut d) = m.dict(a).cloned() else { continue };
        let nums_of = |o: Option<&Obj>| -> Vec<f64> { m.rarray(o).map(|a| a.iter().filter_map(|x| m.resolve(x).as_f64()).collect()).unwrap_or_default() };
        if let Some(r) = m.rect(d.get("Rect")) {
            let p = map(&r);
            d.set("Rect", nums(&[p[0].min(p[2]), p[1].min(p[3]), p[0].max(p[2]), p[1].max(p[3])]));
        }
        for k in ["QuadPoints", "L", "Vertices", "CL"] {
            let v = nums_of(d.get(k));
            if !v.is_empty() {
                d.set(k, nums(&map(&v)));
            }
        }
        if let Some(ink) = m.rarray(d.get("InkList")).cloned() {
            d.set("InkList", ink.iter().map(|s| nums(&map(&nums_of(Some(s))))).collect::<Vec<_>>());
        }
        m.objs.insert(a, Obj::Dict(d));
    }
    if let Some(d) = m.dict_mut(page) {
        for k in ["CropBox", "BleedBox", "TrimBox", "ArtBox"] {
            d.remove(k);
        }
        d.set("MediaBox", nums(&bx));
    }
}

/// `resizePages { width, height, pages?, mode?: "fit"|"keep", autoRotate? }`: the paper becomes that size; the content
/// is scaled into it, or keeps its size in the middle.
pub fn resize(m: &mut Model, v: &Value) -> Result<(), String> {
    let (w, h) = (f64_arg(v, "width", 0.0), f64_arg(v, "height", 0.0));
    if !(10.0..=14400.0).contains(&w) || !(10.0..=14400.0).contains(&h) {
        return Err("resizePages: a width and a height from 10 to 14400 points are needed".into());
    }
    let fit = v.get("mode").and_then(|x| x.as_str()).unwrap_or("fit") == "fit";
    let turn = v.get("autoRotate").and_then(|x| x.as_bool()).unwrap_or(true);
    for pi in pages_arg(m, v, "pages")? {
        let page = m.pages[pi];
        let view = View::of(m, page);
        let (vw, vh) = view.size();
        // The paper lies as the page does.
        let (w, h) = if turn && (vw > vh) != (w > h) && (vw - vh).abs() > 1.0 { (h, w) } else { (w, h) };
        // In user space, before the page's own turning.
        let (uw, uh) = if view.rot % 180 == 0 { (w, h) } else { (h, w) };
        let (bw, bh) = view.base();
        let k = if fit { (uw / bw).min(uh / bh) } else { 1.0 };
        let mx = [k, 0.0, 0.0, k, (uw - bw * k) / 2.0 - view.bx[0] * k, (uh - bh * k) / 2.0 - view.bx[1] * k];
        transform(m, page, mx, [0.0, 0.0, uw, uh]);
    }
    Ok(())
}

/// `replacePages { pages, data, from? }`: the content of pages of another file takes the place of these;
/// notes, links, fields and bookmarks stay where they are.
pub fn replace(m: &mut Model, v: &Value, src: &Model) -> Result<(), String> {
    let pages = pages_arg(m, v, "pages")?;
    let from = pages_arg(src, v, "from")?;
    if from.is_empty() {
        return Err("replacePages: no pages to take".into());
    }
    for (i, pi) in pages.into_iter().enumerate() {
        let Some(&s) = from.get(i) else { break };
        let Some(sd) = src.dict(src.pages[s]).cloned() else { continue };
        let mut part = Dict::new();
        for k in ["Contents", "Resources", "MediaBox", "CropBox", "Rotate", "BleedBox", "TrimBox", "ArtBox", "Group", "UserUnit"] {
            if let Some(o) = sd.get(k) {
                part.set(k, o.clone());
            }
        }
        let Obj::Dict(new) = edit::copy_value(m, src, &Obj::Dict(part)) else { continue };
        let page = m.pages[pi];
        if let Some(d) = m.dict_mut(page) {
            for k in ["Contents", "Resources", "MediaBox", "CropBox", "Rotate", "BleedBox", "TrimBox", "ArtBox", "Group", "UserUnit", "Thumb", "StructParents"] {
                d.remove(k);
            }
            for (k, o) in new.0 {
                d.0.push((k, o));
            }
        }
    }
    Ok(())
}

/// A page as a drawing object of `out`, upright, its box at (0, 0); its notes drawn in when asked.
pub fn page_form(out: &mut Model, src: &Model, pi: usize, notes: bool) -> Result<(u32, f64, f64), String> {
    let mut one;
    let (src, page) = if notes && src.dict(src.pages[pi]).is_some_and(|d| d.contains("Annots")) {
        one = src.clone();
        let page = one.pages[pi];
        let list: Vec<u32> = one.dict(page).and_then(|d| one.rarray(d.get("Annots"))).map(|a| a.iter().filter_map(|o| o.as_ref_id()).collect()).unwrap_or_default();
        for a in list {
            if !one.dict(a).is_some_and(|d| d.is_type("Subtype", "Popup") || d.contains("IRT")) {
                crate::forms::stamp_appearance(&mut one, page, a);
            }
        }
        (&one, page)
    } else {
        (src, src.pages[pi])
    };
    let view = View::of(src, page);
    let (w, h) = view.size();
    let up = crate::redact::invert(view.up_matrix()).ok_or("the page has no size")?;
    let res = src.dict(page).and_then(|d| d.get("Resources")).cloned().unwrap_or(Obj::Dict(Dict::new()));
    let res = edit::copy_value(out, src, &res);
    let group = src.dict(page).and_then(|d| d.get("Group")).cloned().map(|g| edit::copy_value(out, src, &g));
    let data = cstream::page_content(src, page)?;
    let mut d = Dict::new().with("Type", name("XObject")).with("Subtype", name("Form")).with("BBox", nums(&view.bx)).with("Matrix", nums(&up)).with("Resources", res);
    if let Some(g) = group {
        d.set("Group", g);
    }
    Ok((out.add(flate_stream(d, &data)), w, h))
}

fn sheet(out: &mut Model, w: f64, h: f64, content: &str, forms: &[(String, u32)]) {
    let mut x = Dict::new();
    for (k, id) in forms {
        x.set(k, Obj::Ref(*id));
    }
    let c = out.add(flate_stream(Dict::new(), content.as_bytes()));
    let p = out.add(Dict::new().with("Type", name("Page")).with("MediaBox", nums(&[0.0, 0.0, w, h])).with("Resources", Dict::new().with("XObject", x)).with("Contents", Obj::Ref(c)));
    out.pages.push(p);
}

/// `pdf.impose { mode: "nup"|"booklet"|"poster", … }` → a new document. Printing uses it too.
pub fn impose(m: &Model, v: &Value) -> Result<Model, String> {
    let mut out = edit::empty_model();
    let pages = pages_arg(m, v, "pages")?;
    if pages.is_empty() {
        return Err("no pages".into());
    }
    let notes = v.get("notes").and_then(|x| x.as_bool()).unwrap_or(true);
    let mut made: HashMap<usize, (u32, f64, f64)> = HashMap::new();
    let first = View::of(m, m.pages[pages[0]]).size();
    let (pw, ph) = (f64_arg(v, "width", first.0).clamp(36.0, 14400.0), f64_arg(v, "height", first.1).clamp(36.0, 14400.0));
    let margin = f64_arg(v, "margin", 18.0).clamp(0.0, pw.min(ph) / 3.0);
    let gap = f64_arg(v, "gap", 8.0).max(0.0);
    let border = v.get("border").and_then(|x| x.as_bool()).unwrap_or(false);
    let put = |out: &mut Model, made: &mut HashMap<usize, (u32, f64, f64)>, forms: &mut Vec<(String, u32)>, pi: usize, cell: [f64; 4]| -> Result<String, String> {
        let (id, w, h) = match made.get(&pi) {
            Some(f) => *f,
            None => {
                let f = page_form(out, m, pi, notes)?;
                made.insert(pi, f);
                f
            }
        };
        let k = (cell[2] / w).min(cell[3] / h);
        let (x, y) = (cell[0] + (cell[2] - w * k) / 2.0, cell[1] + (cell[3] - h * k) / 2.0);
        let nm = format!("P{}", forms.len());
        let mut s = format!("q {} /{nm} Do Q\n", cm([k, 0.0, 0.0, k, x, y]));
        if border {
            s += &format!("q 0.5 w 0.4 G {} {} {} {} re S Q\n", n(x), n(y), n(w * k), n(h * k));
        }
        forms.push((nm, id));
        Ok(s)
    };
    match v.get("mode").and_then(|x| x.as_str()).unwrap_or("nup") {
        "nup" => {
            let cols = v.get("cols").and_then(|x| x.as_u64()).unwrap_or(2).clamp(1, 20) as usize;
            let rows = v.get("rows").and_then(|x| x.as_u64()).unwrap_or(1).clamp(1, 20) as usize;
            let order = v.get("order").and_then(|x| x.as_str()).unwrap_or("across");
            let (cw, ch) = ((pw - 2.0 * margin - gap * (cols - 1) as f64) / cols as f64, (ph - 2.0 * margin - gap * (rows - 1) as f64) / rows as f64);
            if cw < 4.0 || ch < 4.0 {
                return Err("the pages do not fit on the sheet".into());
            }
            for part in pages.chunks(cols * rows) {
                let mut c = String::new();
                let mut forms = Vec::new();
                for (i, &pi) in part.iter().enumerate() {
                    let (mut col, row) = if order.starts_with("down") { (i / rows, i % rows) } else { (i % cols, i / cols) };
                    if order.ends_with("Rtl") {
                        col = cols - 1 - col;
                    }
                    let cell = [margin + col as f64 * (cw + gap), ph - margin - ch - row as f64 * (ch + gap), cw, ch];
                    c += &put(&mut out, &mut made, &mut forms, pi, cell)?;
                }
                sheet(&mut out, pw, ph, &c, &forms);
            }
        }
        "booklet" => {
            // Sheets folded in the middle; `rtl` binds at the right.
            let rtl = v.get("rtl").and_then(|x| x.as_bool()).unwrap_or(false);
            let total = pages.len().div_ceil(4) * 4;
            let (pw, ph) = if pw < ph { (ph, pw) } else { (pw, ph) };
            let half = pw / 2.0;
            let sides = v.get("sides").and_then(|x| x.as_str()).unwrap_or("both");
            for s in 0..total / 2 {
                if (sides == "front" && s % 2 == 1) || (sides == "back" && s % 2 == 0) {
                    continue;
                }
                let (mut l, mut r) = if s % 2 == 0 { (total - 1 - s, s) } else { (s, total - 1 - s) };
                if rtl {
                    std::mem::swap(&mut l, &mut r);
                }
                let mut c = String::new();
                let mut forms = Vec::new();
                for (slot, at) in [(l, 0.0), (r, half)] {
                    if let Some(&pi) = pages.get(slot) {
                        c += &put(&mut out, &mut made, &mut forms, pi, [at + margin, margin, half - 2.0 * margin, ph - 2.0 * margin])?;
                    }
                }
                sheet(&mut out, pw, ph, &c, &forms);
            }
        }
        "poster" => {
            let scale = f64_arg(v, "scale", 2.0).clamp(0.1, 20.0);
            let overlap = f64_arg(v, "overlap", 18.0).clamp(0.0, pw.min(ph) / 3.0);
            let marks = v.get("marks").and_then(|x| x.as_bool()).unwrap_or(true);
            for &pi in &pages {
                let (id, w, h) = page_form(&mut out, m, pi, notes)?;
                let (tw, th) = (w * scale, h * scale);
                let (iw, ih) = (pw - 2.0 * margin, ph - 2.0 * margin);
                let count = |t: f64, i: f64| if t <= i + 0.5 { 1 } else { ((t - overlap) / (i - overlap)).ceil() as usize };
                let (nx, ny) = (count(tw, iw), count(th, ih));
                if nx * ny > 400 {
                    return Err("the poster would need more than 400 sheets".into());
                }
                for j in 0..ny {
                    for i in 0..nx {
                        let (ox, oy) = (i as f64 * (iw - overlap), th - ih - j as f64 * (ih - overlap));
                        let mut c = format!("q {} {} {} {} re W n {} /P0 Do Q\n", n(margin), n(margin), n(iw), n(ih), cm([scale, 0.0, 0.0, scale, margin - ox, margin - oy]));
                        if marks {
                            c += "q 0.4 w 0.3 G ";
                            let (x0, y0, x1, y1) = (margin, margin, margin + iw, margin + ih);
                            let len = (margin * 0.7).min(12.0);
                            for (x, y, dx, dy) in [(x0, y0, -1.0, -1.0), (x1, y0, 1.0, -1.0), (x0, y1, -1.0, 1.0), (x1, y1, 1.0, 1.0)] {
                                c += &format!("{} {} m {} {} l {} {} m {} {} l ", n(x), n(y), n(x + dx * len), n(y), n(x), n(y), n(x), n(y + dy * len));
                            }
                            c += "S Q\n";
                        }
                        sheet(&mut out, pw, ph, &c, &[("P0".into(), id)]);
                    }
                }
            }
        }
        o => return Err(format!("unknown mode: {o}")),
    }
    out.sync_pages();
    Ok(out)
}

/// Every object a page needs, with its written size, shared ones counted once by the caller.
fn needs(m: &Model, page: u32, sizes: &mut HashMap<u32, usize>) -> HashSet<u32> {
    let mut seen = HashSet::new();
    let mut stack = vec![page];
    while let Some(id) = stack.pop() {
        let is_page = m.dict(id).is_some_and(|d| d.is_type("Type", "Page") || d.is_type("Type", "Pages"));
        if (is_page && id != page) || !seen.insert(id) {
            continue;
        }
        if let Some(o) = m.get(id) {
            collect_refs(o, &mut stack);
            sizes.entry(id).or_insert_with(|| {
                let mut b = Vec::new();
                crate::obj::write_direct(&mut b, &o.as_dict().map_or_else(|| o.clone(), |d| Obj::Dict(d.clone())));
                b.len() + 45 + if let Obj::Stream(s) = o { s.data.len() + 20 } else { 0 }
            });
        }
    }
    seen
}

/// `pdf.splitPlan { by: "pages"|"size"|"outline", every?, bytes?, level? }` → `[{ from, to, name }]`.
pub fn split_plan(m: &Model, v: &Value) -> Result<Vec<Value>, String> {
    let total = m.pages.len();
    let mut starts: Vec<(usize, String)> = Vec::new();
    match v.get("by").and_then(|x| x.as_str()).unwrap_or("pages") {
        "pages" => {
            let every = v.get("every").and_then(|x| x.as_u64()).unwrap_or(1).max(1) as usize;
            starts.extend((0..total).step_by(every).map(|p| (p, String::new())));
        }
        "size" => {
            let limit = v.get("bytes").and_then(|x| x.as_u64()).filter(|b| *b > 0).ok_or("splitPlan.bytes missing")? as usize;
            let mut sizes = HashMap::new();
            // What every part carries besides its pages.
            let mut bare = m.clone();
            if let Some(c) = bare.dict_mut(m.root) {
                c.remove("Outlines");
                c.remove("Pages");
            }
            let base = 900 + needs(&bare, m.root, &mut sizes).iter().chain(m.info.iter()).map(|i| sizes.get(i).copied().unwrap_or(0)).sum::<usize>();
            let (mut have, mut sum) = (HashSet::new(), base);
            for (pi, &p) in m.pages.iter().enumerate() {
                let need = needs(m, p, &mut sizes);
                let more: usize = need.iter().filter(|i| !have.contains(*i)).map(|i| sizes[i]).sum();
                if pi == 0 || sum + more > limit {
                    starts.push((pi, String::new()));
                    sum = base + need.iter().map(|i| sizes.get(i).copied().unwrap_or(0)).sum::<usize>();
                    have = need;
                } else {
                    sum += more;
                    have.extend(need);
                }
            }
        }
        "outline" => {
            let level = v.get("level").and_then(|x| x.as_u64()).unwrap_or(1).max(1);
            fn walk(list: &[Value], depth: u64, level: u64, out: &mut Vec<(usize, String)>) {
                for i in list {
                    if let Some(p) = i["page"].as_u64() {
                        if depth <= level && !out.iter().any(|o| o.0 == p as usize) {
                            out.push((p as usize, i["title"].as_str().unwrap_or("").to_string()));
                        }
                    }
                    if depth < level {
                        walk(i["children"].as_array().map(|a| a.as_slice()).unwrap_or_default(), depth + 1, level, out);
                    }
                }
            }
            walk(&crate::outline::read(m), 1, level, &mut starts);
            if starts.is_empty() {
                return Err("the document has no bookmarks to split at".into());
            }
            starts.sort_by_key(|s| s.0);
            if starts[0].0 > 0 {
                starts.insert(0, (0, String::new()));
            }
        }
        o => return Err(format!("unknown way to split: {o}")),
    }
    Ok(starts.iter().enumerate().map(|(i, (p, t))| json!({ "from": p, "to": starts.get(i + 1).map_or(total, |x| x.0) - 1, "name": t })).collect())
}
