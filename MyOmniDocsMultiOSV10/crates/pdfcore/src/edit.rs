//! Page operations on the [`Model`].

use crate::annot;
use crate::content::{n, parse_color, rgb_op};
use crate::geom::View;
use crate::meta;
use crate::obj::{collect_refs, flate_stream, name, nums, Dict, Model, Obj, Stream};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

pub(crate) fn pages_arg(m: &Model, v: &Value, key: &str) -> Result<Vec<usize>, String> {
    let Some(a) = v.get(key) else {
        return Ok((0..m.pages.len()).collect());
    };
    let a = a.as_array().ok_or_else(|| format!("{key} must be an array"))?;
    let mut out = Vec::new();
    for p in a {
        let p = p.as_u64().ok_or_else(|| format!("{key}: page index expected"))? as usize;
        if p >= m.pages.len() {
            return Err(format!("page {p} out of range"));
        }
        if !out.contains(&p) {
            out.push(p);
        }
    }
    Ok(out)
}

pub(crate) fn usize_arg(v: &Value, key: &str) -> Result<usize, String> {
    v.get(key).and_then(|x| x.as_u64()).map(|x| x as usize).ok_or_else(|| format!("{key} missing"))
}

pub(crate) fn f64_arg(v: &Value, key: &str, def: f64) -> f64 {
    v.get(key).and_then(|x| x.as_f64()).unwrap_or(def)
}

/// Replace references to removed objects with null so they are not written.
fn scrub(m: &mut Model, gone: &HashSet<u32>) {
    fn walk(o: &mut Obj, gone: &HashSet<u32>) {
        match o {
            Obj::Ref(r) if gone.contains(r) => *o = Obj::Null,
            Obj::Array(a) => a.iter_mut().for_each(|x| walk(x, gone)),
            Obj::Dict(d) => d.0.iter_mut().for_each(|(_, x)| walk(x, gone)),
            Obj::Stream(s) => s.dict.0.iter_mut().for_each(|(_, x)| walk(x, gone)),
            _ => {}
        }
    }
    for (id, o) in m.objs.iter_mut() {
        if !gone.contains(id) {
            walk(o, gone);
        }
    }
}

pub fn delete(m: &mut Model, pages: &[usize]) -> Result<(), String> {
    if pages.len() >= m.pages.len() {
        return Err("cannot delete every page".into());
    }
    let gone: HashSet<u32> = pages.iter().map(|&i| m.pages[i]).collect();
    m.pages.retain(|p| !gone.contains(p));
    scrub(m, &gone);
    m.sync_pages();
    Ok(())
}

/// Keep only the given pages, in the given order (for extract / split).
pub fn keep(m: &mut Model, pages: &[usize]) -> Result<(), String> {
    if pages.is_empty() {
        return Err("no pages".into());
    }
    let mut seen = HashSet::new();
    let mut new = Vec::new();
    for &p in pages {
        let id = *m.pages.get(p).ok_or_else(|| format!("page {p} out of range"))?;
        if seen.insert(p) {
            new.push(id);
        } else {
            // A page listed twice gets its own copy.
            let copy = m.add(m.dict(id).cloned().unwrap_or_default());
            annot::clone_for_page(m, id, copy);
            new.push(copy);
        }
    }
    let gone: HashSet<u32> = m.pages.iter().copied().filter(|p| !new.contains(p)).collect();
    m.pages = new;
    scrub(m, &gone);
    m.sync_pages();
    Ok(())
}

/// Copy pages of `src` into `dst` before index `at`.
pub fn import(dst: &mut Model, src: &Model, pages: &[usize], at: usize) -> Result<(), String> {
    let mut map: HashMap<u32, u32> = HashMap::new();
    let mut new_pages = Vec::new();
    for &p in pages {
        let sp = *src.pages.get(p).ok_or_else(|| format!("page {p} out of range in inserted file"))?;
        if map.contains_key(&sp) {
            continue;
        }
        let id = dst.alloc();
        map.insert(sp, id);
        new_pages.push(id);
    }
    let mut queue: Vec<u32> = map.keys().copied().collect();
    let mut done = HashSet::new();
    while let Some(s) = queue.pop() {
        if !done.insert(s) {
            continue;
        }
        let mut o = src.get(s).cloned().unwrap_or(Obj::Null);
        if let Some(d) = o.as_dict_mut() {
            if d.is_type("Type", "Page") {
                d.remove("Parent");
            }
        }
        let mut refs = Vec::new();
        collect_refs(&o, &mut refs);
        for r in refs {
            if map.contains_key(&r) {
                continue;
            }
            // Never pull in pages that were not asked for (link targets, page tree nodes).
            let is_page = src
                .dict(r)
                .is_some_and(|d| d.is_type("Type", "Page") || d.is_type("Type", "Pages"));
            if is_page {
                continue;
            }
            let id = dst.alloc();
            map.insert(r, id);
            queue.push(r);
        }
        remap(&mut o, &map);
        dst.objs.insert(map[&s], o);
    }
    let at = at.min(dst.pages.len());
    for (i, id) in new_pages.into_iter().enumerate() {
        dst.pages.insert(at + i, id);
    }
    dst.sync_pages();
    Ok(())
}

fn remap(o: &mut Obj, map: &HashMap<u32, u32>) {
    match o {
        Obj::Ref(r) => *o = map.get(r).map(|&n| Obj::Ref(n)).unwrap_or(Obj::Null),
        Obj::Array(a) => a.iter_mut().for_each(|x| remap(x, map)),
        Obj::Dict(d) => d.0.iter_mut().for_each(|(_, x)| remap(x, map)),
        Obj::Stream(s) => s.dict.0.iter_mut().for_each(|(_, x)| remap(x, map)),
        _ => {}
    }
}

/// A new empty document.
pub fn empty_model() -> Model {
    let mut m = Model { version: (1, 7), ..Default::default() };
    m.pages_root = m.add(Dict::new().with("Type", name("Pages")).with("Kids", Obj::Array(vec![])).with("Count", 0));
    m.root = m.add(Dict::new().with("Type", name("Catalog")).with("Pages", Obj::Ref(m.pages_root)));
    m
}

/// Unique resource name in a page's resources (inlined so shared dictionaries are not touched).
pub(crate) fn add_resource(m: &mut Model, page: u32, cat: &str, prefix: &str, value: Obj) -> String {
    let res = m.dict(page).and_then(|d| d.get("Resources")).map(|o| m.resolve(o).clone());
    let mut res = res.and_then(|o| o.as_dict().cloned()).unwrap_or_default();
    let mut sub = res.get(cat).map(|o| m.resolve(o).clone()).and_then(|o| o.as_dict().cloned()).unwrap_or_default();
    let mut i = 1;
    let key = loop {
        let k = format!("{prefix}{i}");
        if !sub.contains(&k) {
            break k;
        }
        i += 1;
    };
    sub.set(&key, value);
    res.set(cat, sub);
    if let Some(d) = m.dict_mut(page) {
        d.set("Resources", res);
    }
    key
}

/// Append drawing on top of a page, isolating the existing content's graphics state.
pub(crate) fn overlay(m: &mut Model, page: u32, content: &str) {
    let old = m.dict(page).and_then(|d| d.get("Contents")).cloned();
    let mut list = Vec::new();
    match old.as_ref().map(|o| (o, m.resolve(o))) {
        Some((_, Obj::Array(a))) => list.extend(a.iter().cloned()),
        Some((o @ Obj::Ref(_), _)) => list.push(o.clone()),
        _ => {}
    }
    if !list.is_empty() {
        let pre = m.add(Stream { dict: Dict::new(), data: Arc::new(b"q\n".to_vec()) });
        list.insert(0, Obj::Ref(pre));
    }
    let body = if list.is_empty() { content.to_string() } else { format!("Q\n{content}") };
    let post = m.add(flate_stream(Dict::new(), body.as_bytes()));
    list.push(Obj::Ref(post));
    if let Some(d) = m.dict_mut(page) {
        d.set("Contents", Obj::Array(list));
    }
}

pub(crate) fn cm(mx: [f64; 6]) -> String {
    format!("{} {} {} {} {} {} cm", n(mx[0]), n(mx[1]), n(mx[2]), n(mx[3]), n(mx[4]), n(mx[5]))
}

fn watermark(m: &mut Model, v: &Value) -> Result<(), String> {
    let txt = v.get("text").and_then(|t| t.as_str()).unwrap_or("").to_string();
    if txt.trim().is_empty() {
        return Err("watermark.text missing".into());
    }
    let size = f64_arg(v, "size", 48.0).max(1.0);
    let color = v.get("color").and_then(|c| c.as_str()).and_then(parse_color).unwrap_or([0.6, 0.6, 0.6]);
    let opacity = f64_arg(v, "opacity", 0.3).clamp(0.0, 1.0);
    let angle = f64_arg(v, "angle", 45.0).to_radians();
    let mut fonts = crate::fonts::Writer::new(true);
    let shaped = fonts.shape(m, &txt);
    let gs = m.add(Dict::new().with("Type", name("ExtGState")).with("ca", opacity).with("CA", opacity));
    let tw = shaped.width(size);
    for pi in pages_arg(m, v, "pages")? {
        let page = m.pages[pi];
        let view = View::of(m, page);
        let (vw, vh) = view.size();
        let f = crate::fonts::page_font(m, page, shaped.font);
        let g = add_resource(m, page, "ExtGState", "OmniGS", Obj::Ref(gs));
        let (c, s) = (angle.cos(), angle.sin());
        let content = format!(
            "q {} /{g} gs {} BT /{f} {} Tf {} {} {} {} {} {} Tm {} {} Td {} Tj ET Q\n",
            cm(view.up_matrix()),
            rgb_op(color, false),
            n(size),
            n(c),
            n(s),
            n(-s),
            n(c),
            n(vw / 2.0),
            n(vh / 2.0),
            n(-tw / 2.0),
            n(-size * 0.35),
            shaped.show()
        );
        overlay(m, page, &content);
    }
    Ok(())
}

fn page_numbers(m: &mut Model, v: &Value) -> Result<(), String> {
    let format = v.get("format").and_then(|t| t.as_str()).unwrap_or("{n}").to_string();
    let pos = v.get("position").and_then(|t| t.as_str()).unwrap_or("bottomCenter").to_string();
    let size = f64_arg(v, "size", 10.0).max(1.0);
    let start = v.get("start").and_then(|s| s.as_i64()).unwrap_or(1);
    let color = v.get("color").and_then(|c| c.as_str()).and_then(parse_color).unwrap_or([0.0; 3]);
    let margin = f64_arg(v, "margin", 24.0);
    let mut fonts = crate::fonts::Writer::new(false);
    let total = m.pages.len() as i64 + start - 1;
    for pi in pages_arg(m, v, "pages")? {
        let page = m.pages[pi];
        let view = View::of(m, page);
        let (vw, vh) = view.size();
        let label = format.replace("{n}", &(pi as i64 + start).to_string()).replace("{total}", &total.to_string());
        let shaped = fonts.shape(m, &label);
        let tw = shaped.width(size);
        let lower = pos.to_ascii_lowercase();
        let x = if lower.ends_with("left") {
            margin
        } else if lower.ends_with("right") {
            vw - margin - tw
        } else {
            (vw - tw) / 2.0
        };
        let y = if lower.starts_with("top") { vh - margin - size * 0.75 } else { margin };
        let f = crate::fonts::page_font(m, page, shaped.font);
        let content = format!(
            "q {} {} BT /{f} {} Tf {} {} Td {} Tj ET Q\n",
            cm(view.up_matrix()),
            rgb_op(color, false),
            n(size),
            n(x),
            n(y),
            shaped.show()
        );
        overlay(m, page, &content);
    }
    Ok(())
}

/// Headers and footers (left, centre, right on each), with page numbers, the date, the title and
/// Bates numbers: `{n}`, `{total}`, `{date}`, `{title}`, `{bates}`.
fn header_footer(m: &mut Model, v: &Value) -> Result<(), String> {
    let three = |k: &str| -> [String; 3] {
        let a = v.get(k).and_then(|x| x.as_array());
        let at = |i: usize| a.and_then(|a| a.get(i)).and_then(|x| x.as_str()).unwrap_or("").to_string();
        [at(0), at(1), at(2)]
    };
    let header = three("header");
    let footer = three("footer");
    if header.iter().chain(footer.iter()).all(|s| s.trim().is_empty()) {
        return Err("headerFooter: no text".into());
    }
    let size = f64_arg(v, "size", 10.0).max(1.0);
    let color = v.get("color").and_then(|c| c.as_str()).and_then(parse_color).unwrap_or([0.0; 3]);
    let margin = f64_arg(v, "margin", 24.0);
    let start = v.get("start").and_then(|s| s.as_i64()).unwrap_or(1);
    let date = v.get("date").and_then(|s| s.as_str()).unwrap_or("").to_string();
    let title = meta::read(m)["title"].as_str().unwrap_or("").to_string();
    let bates = v.get("bates");
    let bprefix = bates.and_then(|b| b.get("prefix")).and_then(|x| x.as_str()).unwrap_or("").to_string();
    let bsuffix = bates.and_then(|b| b.get("suffix")).and_then(|x| x.as_str()).unwrap_or("").to_string();
    let bstart = bates.and_then(|b| b.get("start")).and_then(|x| x.as_i64()).unwrap_or(1);
    let bdigits = bates.and_then(|b| b.get("digits")).and_then(|x| x.as_u64()).unwrap_or(6).min(12) as usize;
    let mut fonts = crate::fonts::Writer::new(false);
    let pages = pages_arg(m, v, "pages")?;
    let total = m.pages.len() as i64 + start - 1;
    for (k, &pi) in pages.iter().enumerate() {
        let page = m.pages[pi];
        let view = View::of(m, page);
        let (vw, vh) = view.size();
        let fill = |s: &str| {
            s.replace("{n}", &(pi as i64 + start).to_string())
                .replace("{total}", &total.to_string())
                .replace("{date}", &date)
                .replace("{title}", &title)
                .replace("{bates}", &format!("{bprefix}{:0bdigits$}{bsuffix}", bstart + k as i64))
        };
        let mut c = format!("q {} {} BT\n", cm(view.up_matrix()), rgb_op(color, false));
        for (texts, top) in [(&header, true), (&footer, false)] {
            for (i, t) in texts.iter().enumerate() {
                if t.trim().is_empty() {
                    continue;
                }
                let shaped = fonts.shape(m, &fill(t));
                let tw = shaped.width(size);
                let f = crate::fonts::page_font(m, page, shaped.font);
                let x = match i {
                    0 => margin,
                    1 => (vw - tw) / 2.0,
                    _ => vw - margin - tw,
                };
                let y = if top { vh - margin - size * 0.75 } else { margin };
                c += &format!("/{f} {} Tf 1 0 0 1 {} {} Tm {} Tj\n", n(size), n(x), n(y), shaped.show());
            }
        }
        c += "ET Q\n";
        overlay(m, page, &c);
    }
    Ok(())
}

fn redact(m: &mut Model, v: &Value) -> Result<(), String> {
    let pi = usize_arg(v, "page")?;
    let page = *m.pages.get(pi).ok_or("page out of range")?;
    let view = View::of(m, page);
    let (_, vh) = view.size();
    let mut c = format!("q {} 0 0 0 rg\n", cm(view.up_matrix()));
    for r in v.get("rects").and_then(|r| r.as_array()).into_iter().flatten() {
        let a: Vec<f64> = r.as_array().map(|a| a.iter().filter_map(|x| x.as_f64()).collect()).unwrap_or_default();
        if a.len() == 4 {
            c += &format!("{} {} {} {} re f\n", n(a[0]), n(vh - a[1] - a[3]), n(a[2]), n(a[3]));
        }
    }
    c += "Q\n";
    overlay(m, page, &c);
    Ok(())
}

fn crop(m: &mut Model, v: &Value) -> Result<(), String> {
    let b: Vec<f64> = v
        .get("box")
        .and_then(|b| b.as_array())
        .map(|a| a.iter().filter_map(|x| x.as_f64()).collect())
        .unwrap_or_default();
    if b.len() != 4 || b[2] <= 0.0 || b[3] <= 0.0 {
        return Err("crop.box must be [x, y, w, h]".into());
    }
    for pi in pages_arg(m, v, "pages")? {
        let page = m.pages[pi];
        let view = View::of(m, page);
        let u = view.rect_to_user([b[0], b[1], b[2], b[3]]);
        let media = m.dict(page).and_then(|d| m.rect(d.get("MediaBox"))).unwrap_or(view.bx);
        let r = [u[0].max(media[0]), u[1].max(media[1]), u[2].min(media[2]), u[3].min(media[3])];
        if r[2] - r[0] < 1.0 || r[3] - r[1] < 1.0 {
            return Err("crop box is outside the page".into());
        }
        if let Some(d) = m.dict_mut(page) {
            d.set("CropBox", nums(&r));
        }
    }
    Ok(())
}

/// Apply one operation. `load` parses another file's bytes into a model (for insertPdf).
pub fn apply(m: &mut Model, op: &Value, load: &dyn Fn(&[u8]) -> Result<Model, String>) -> Result<(), String> {
    let kind = op.get("op").or_else(|| op.get("type")).and_then(|k| k.as_str()).ok_or("op missing")?;
    match kind {
        "rotate" => {
            let angle = op.get("angle").and_then(|a| a.as_i64()).unwrap_or(90);
            if angle.rem_euclid(90) != 0 {
                return Err("rotate.angle must be a multiple of 90".into());
            }
            for pi in pages_arg(m, op, "pages")? {
                let page = m.pages[pi];
                let cur = m.dict(page).and_then(|d| m.rnum(d.get("Rotate"))).unwrap_or(0.0) as i64;
                let r = (cur + angle).rem_euclid(360);
                if let Some(d) = m.dict_mut(page) {
                    if r == 0 {
                        d.remove("Rotate");
                    } else {
                        d.set("Rotate", r);
                    }
                }
            }
        }
        "delete" => {
            let p = pages_arg(m, op, "pages")?;
            if op.get("pages").is_none() {
                return Err("delete.pages missing".into());
            }
            delete(m, &p)?;
        }
        "reorder" => {
            let order = pages_arg(m, op, "order")?;
            if op.get("order").is_none() || order.len() != m.pages.len() {
                return Err("reorder.order must list every page once".into());
            }
            m.pages = order.iter().map(|&i| m.pages[i]).collect();
            m.sync_pages();
        }
        "insertPdf" => {
            use base64::Engine as _;
            let at = op.get("at").and_then(|a| a.as_u64()).map(|a| a as usize).unwrap_or(m.pages.len());
            let data = op.get("data").and_then(|d| d.as_str()).ok_or("insertPdf.data missing")?;
            let bytes = base64::engine::general_purpose::STANDARD.decode(data.trim()).map_err(|e| e.to_string())?;
            let src = load(&bytes)?;
            let pages = pages_arg(&src, op, "pages")?;
            import(m, &src, &pages, at)?;
        }
        "insertBlank" => {
            let at = op.get("at").and_then(|a| a.as_u64()).map(|a| a as usize).unwrap_or(m.pages.len());
            let (w, h) = match m.pages.get(at.min(m.pages.len().saturating_sub(1))) {
                Some(&p) => View::of(m, p).size(),
                None => (595.0, 842.0),
            };
            let w = f64_arg(op, "width", w).max(1.0);
            let h = f64_arg(op, "height", h).max(1.0);
            let id = m.add(
                Dict::new()
                    .with("Type", name("Page"))
                    .with("MediaBox", nums(&[0.0, 0.0, w, h]))
                    .with("Resources", Dict::new()),
            );
            let at = at.min(m.pages.len());
            m.pages.insert(at, id);
            m.sync_pages();
        }
        "duplicate" => {
            let pi = usize_arg(op, "page")?;
            let page = *m.pages.get(pi).ok_or("page out of range")?;
            let copy = m.add(m.dict(page).cloned().unwrap_or_default());
            annot::clone_for_page(m, page, copy);
            m.pages.insert(pi + 1, copy);
            m.sync_pages();
        }
        "addAnnot" => {
            annot::add(m, op.get("annot").ok_or("addAnnot.annot missing")?)?;
        }
        "updateAnnot" => annot::update(m, op.get("annot").ok_or("updateAnnot.annot missing")?)?,
        "removeAnnot" => {
            let id = match op.get("id") {
                Some(Value::String(s)) => s.clone(),
                Some(Value::Number(n)) => n.to_string(),
                _ => return Err("removeAnnot.id missing".into()),
            };
            annot::remove(m, &id)?;
        }
        "setMeta" => meta::set(m, op.get("meta").ok_or("setMeta.meta missing")?),
        "watermark" => watermark(m, op)?,
        "pageNumbers" => page_numbers(m, op)?,
        "crop" => crop(m, op)?,
        "redact" => redact(m, op)?,
        "headerFooter" => header_footer(m, op)?,
        "setFields" => crate::forms::set_fields(m, op)?,
        "resetFields" => crate::forms::reset_fields(m, op)?,
        "flatten" => crate::forms::flatten(m, op)?,
        "addField" => {
            crate::forms::add_field(m, op)?;
        }
        "removeField" => crate::forms::remove_field(m, op)?,
        "updateField" => crate::forms::update_field(m, op)?,
        "editText" => crate::cstream::edit_text(m, op)?,
        "addImage" => crate::cstream::add_image(m, op)?,
        "replaceImage" => crate::cstream::replace_image(m, op)?,
        "removeImage" => crate::cstream::remove_image(m, op)?,
        "optimize" => crate::optimize::optimize(m, op)?,
        "textLayer" => crate::ocr_layer::text_layer(m, op)?,
        other => return Err(format!("unknown op: {other}")),
    }
    Ok(())
}
