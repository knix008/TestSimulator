//! What is put over or under every page: watermarks, backgrounds, headers, footers and numbers. Each is a
//! marked artifact, so it can be found again and taken out (also when another program put it there).

use crate::content::{n, parse_color, rgb_op};
use crate::cstream;
use crate::edit::{add_resource, cm, f64_arg, overlay, pages_arg};
use crate::geom::View;
use crate::obj::{flate_stream, name, Dict, Model, Obj};
use serde_json::{json, Value};

/// Drawing marked as an artifact of `kind` (`Watermark`, `Background`, `Header`, `Footer`).
pub fn wrap(kind: &str, content: &str) -> String {
    let ty = if kind == "Background" { "Page" } else { "Pagination" };
    format!("/Artifact <</Type /{ty} /Subtype /{kind}>> BDC\n{content}EMC\n")
}

/// Puts drawing under a page's own.
fn underlay(m: &mut Model, page: u32, content: &str) {
    let mut list = match m.dict(page).and_then(|d| d.get("Contents")).map(|o| (o.clone(), m.resolve(o))) {
        Some((_, Obj::Array(a))) => a.clone(),
        Some((o, Obj::Stream(_))) => vec![o],
        _ => Vec::new(),
    };
    let id = m.add(flate_stream(Dict::new(), content.as_bytes()));
    list.insert(0, Obj::Ref(id));
    if let Some(d) = m.dict_mut(page) {
        d.set("Contents", list);
    }
}

fn state(m: &mut Model, page: u32, opacity: f64) -> String {
    if opacity >= 0.999 {
        return String::new();
    }
    let g = add_resource(m, page, "ExtGState", "OmniGS", Obj::Dict(Dict::new().with("Type", name("ExtGState")).with("ca", opacity).with("CA", opacity)));
    format!("/{g} gs ")
}

/// Where boxes of `w`×`h` go on a page of `vw`×`vh` (lower left corners of their middles): a named place, or tiles.
fn places(v: &Value, vw: f64, vh: f64, w: f64, h: f64) -> Vec<(f64, f64)> {
    let pos = v.get("position").and_then(|p| p.as_str()).unwrap_or("center").to_ascii_lowercase();
    let margin = f64_arg(v, "margin", 24.0);
    let (dx, dy) = (f64_arg(v, "dx", 0.0), f64_arg(v, "dy", 0.0));
    if pos == "tile" {
        let gap = f64_arg(v, "gap", 60.0).max(0.0);
        let (sx, sy) = ((w + gap).max(20.0), (h + gap).max(20.0));
        let (nx, ny) = (((vw / sx).ceil() as i64 + 1).min(60), ((vh / sy).ceil() as i64 + 1).min(60));
        return (0..ny).flat_map(|j| (0..nx).map(move |i| (i as f64 * sx + if j % 2 == 1 { sx / 2.0 } else { 0.0 }, vh - j as f64 * sy))).collect();
    }
    let x = if pos.ends_with("left") { margin + w / 2.0 } else if pos.ends_with("right") { vw - margin - w / 2.0 } else { vw / 2.0 };
    let y = if pos.starts_with("top") { vh - margin - h / 2.0 } else if pos.starts_with("bottom") { margin + h / 2.0 } else { vh / 2.0 };
    vec![(x + dx, y - dy)]
}

/// `watermark { text | data, kind?, pages?, size?, scale?, color?, opacity?, angle?, position?, margin?, under? }`.
pub fn watermark(m: &mut Model, v: &Value) -> Result<(), String> {
    let txt = v.get("text").and_then(|t| t.as_str()).unwrap_or("").trim_end().to_string();
    let picture = v.get("data").and_then(|d| d.as_str()).filter(|d| !d.is_empty());
    if txt.trim().is_empty() && picture.is_none() {
        return Err("watermark.text missing".into());
    }
    let size = f64_arg(v, "size", 48.0).max(1.0);
    let color = v.get("color").and_then(|c| c.as_str()).and_then(parse_color).unwrap_or([0.6, 0.6, 0.6]);
    let opacity = f64_arg(v, "opacity", 0.3).clamp(0.0, 1.0);
    let angle = f64_arg(v, "angle", if picture.is_some() { 0.0 } else { 45.0 }).to_radians();
    let under = v.get("under").and_then(|u| u.as_bool()).unwrap_or(false);
    let pic = match picture {
        Some(d) => Some(crate::images::image_object(m, &crate::api::decode_b64(d)?, v.get("kind").and_then(|k| k.as_str()).unwrap_or(""))?),
        None => None,
    };
    let mut fonts = crate::fonts::Writer::new(v.get("bold").and_then(|b| b.as_bool()).unwrap_or(true));
    let lines: Vec<_> = if pic.is_none() { txt.lines().map(|l| fonts.shape(m, l)).collect() } else { Vec::new() };
    let (c, s) = (angle.cos(), angle.sin());
    for pi in pages_arg(m, v, "pages")? {
        let page = m.pages[pi];
        let view = View::of(m, page);
        let (vw, vh) = view.size();
        let mut body = String::new();
        let (w, h) = match pic {
            Some((_, iw, ih)) => {
                // `scale` is a share of the page's width.
                let w = vw * f64_arg(v, "scale", 0.5).clamp(0.01, 4.0);
                (w, w * ih as f64 / iw.max(1) as f64)
            }
            None => (lines.iter().map(|l| l.width(size)).fold(1.0, f64::max), size * 1.2 * lines.len() as f64),
        };
        let gs = state(m, page, opacity);
        body += &format!("q {} {gs}", cm(view.up_matrix()));
        // The room the turned box takes.
        let (bw, bh) = (w * c.abs() + h * s.abs(), w * s.abs() + h * c.abs());
        let at = places(v, vw, vh, bw, bh);
        match pic {
            Some((img, _, _)) => {
                let x = add_resource(m, page, "XObject", "OmniIm", Obj::Ref(img));
                for (cx, cy) in at {
                    body += &format!("q {} {} 0 0 {} {} {} cm /{x} Do Q\n", cm([c, s, -s, c, cx, cy]), n(w), n(h), n(-w / 2.0), n(-h / 2.0));
                }
            }
            None => {
                let names: Vec<String> = lines.iter().map(|l| crate::fonts::page_font(m, page, l.font)).collect();
                body += &format!("{}\n", rgb_op(color, false));
                for (cx, cy) in at {
                    for (i, l) in lines.iter().enumerate() {
                        let y = h / 2.0 - size * 1.2 * i as f64 - size * 0.95;
                        body += &format!(
                            "BT /{} {} Tf {} {} {} {} {} {} Tm {} {} Td {} ET\n",
                            names[i],
                            n(size),
                            n(c),
                            n(s),
                            n(-s),
                            n(c),
                            n(cx),
                            n(cy),
                            n(-l.width(size) / 2.0),
                            n(y),
                            l.paint(size)
                        );
                    }
                }
            }
        }
        body += "Q\n";
        let body = wrap("Watermark", &body);
        if under {
            underlay(m, page, &body);
        } else {
            overlay(m, page, &body);
        }
    }
    Ok(())
}

/// `background { color | data, kind?, opacity?, fit?: "fill"|"fit"|"stretch", pages? }`.
pub fn background(m: &mut Model, v: &Value) -> Result<(), String> {
    let color = v.get("color").and_then(|c| c.as_str()).and_then(parse_color);
    let pic = match v.get("data").and_then(|d| d.as_str()).filter(|d| !d.is_empty()) {
        Some(d) => Some(crate::images::image_object(m, &crate::api::decode_b64(d)?, v.get("kind").and_then(|k| k.as_str()).unwrap_or(""))?),
        None => None,
    };
    if color.is_none() && pic.is_none() {
        return Err("background: a colour or a picture is needed".into());
    }
    let opacity = f64_arg(v, "opacity", 1.0).clamp(0.0, 1.0);
    let fit = v.get("fit").and_then(|f| f.as_str()).unwrap_or("fill");
    for pi in pages_arg(m, v, "pages")? {
        let page = m.pages[pi];
        let view = View::of(m, page);
        let (vw, vh) = view.size();
        let gs = state(m, page, opacity);
        let mut body = format!("q {} {gs}0 0 {} {} re W n\n", cm(view.up_matrix()), n(vw), n(vh));
        if let Some(c) = color {
            body += &format!("{} 0 0 {} {} re f\n", rgb_op(c, false), n(vw), n(vh));
        }
        if let Some((img, iw, ih)) = pic {
            let (kx, ky) = (vw / iw.max(1) as f64, vh / ih.max(1) as f64);
            let (w, h) = match fit {
                "stretch" => (vw, vh),
                "fit" => (iw as f64 * kx.min(ky), ih as f64 * kx.min(ky)),
                _ => (iw as f64 * kx.max(ky), ih as f64 * kx.max(ky)),
            };
            let x = add_resource(m, page, "XObject", "OmniIm", Obj::Ref(img));
            body += &format!("{} 0 0 {} {} {} cm /{x} Do\n", n(w), n(h), n((vw - w) / 2.0), n((vh - h) / 2.0));
        }
        body += "Q\n";
        underlay(m, page, &wrap("Background", &body));
    }
    Ok(())
}

/// The artifact kind of a marked part, if it is one: a watermark, a background, a header or a footer.
fn kind_of(m: &Model, res: &Dict, i: &cstream::Inst) -> Option<&'static str> {
    if !matches!(i.args.first(), Some(Obj::Name(n)) if n == b"Artifact") {
        return None;
    }
    let d = match i.args.get(1) {
        Some(Obj::Dict(d)) => d.clone(),
        Some(Obj::Name(nm)) => {
            let props = res.get("Properties").and_then(|o| m.rdict(o))?;
            m.rdict(props.0.iter().find(|(k, _)| k == nm).map(|(_, v)| v)?)?.clone()
        }
        _ => return None,
    };
    match d.name("Subtype") {
        Some(b"Watermark") => Some("watermark"),
        Some(b"Background") => Some("background"),
        Some(b"Header") => Some("header"),
        Some(b"Footer") => Some("footer"),
        _ => None,
    }
}

fn scan(m: &Model, page: u32) -> Result<(Vec<cstream::Inst>, Dict), String> {
    let res = m.dict(page).and_then(|d| d.get("Resources")).and_then(|r| m.rdict(r)).cloned().unwrap_or_default();
    Ok((cstream::parse(&cstream::page_content(m, page)?), res))
}

/// How many pages carry each kind.
pub fn read(m: &Model) -> Value {
    let mut v = json!({ "watermark": 0, "background": 0, "header": 0, "footer": 0 });
    for &p in &m.pages {
        let Ok((insts, res)) = scan(m, p) else { continue };
        let mut seen = Vec::new();
        for k in insts.iter().filter(|i| i.op == "BDC").filter_map(|i| kind_of(m, &res, i)) {
            if !seen.contains(&k) {
                seen.push(k);
                v[k] = json!(v[k].as_u64().unwrap_or(0) + 1);
            }
        }
    }
    v
}

/// `removeArtifacts { kinds, pages? }`: returns how many were taken out.
pub fn remove(m: &mut Model, v: &Value) -> Result<usize, String> {
    let kinds: Vec<&str> = v.get("kinds").and_then(|k| k.as_array()).map(|a| a.iter().filter_map(|x| x.as_str()).collect()).unwrap_or_default();
    let mut gone = 0;
    for pi in pages_arg(m, v, "pages")? {
        let page = m.pages[pi];
        let (insts, res) = scan(m, page)?;
        let mut out = Vec::with_capacity(insts.len());
        // Marked parts open now; `skip` is how many of them are being taken out.
        let mut open: Vec<bool> = Vec::new();
        let before = gone;
        for i in insts {
            let skipping = open.iter().any(|s| *s);
            match i.op.as_str() {
                "BDC" | "BMC" => {
                    let hit = !skipping && kind_of(m, &res, &i).is_some_and(|k| kinds.contains(&k));
                    gone += usize::from(hit);
                    open.push(hit);
                    if hit || skipping {
                        continue;
                    }
                }
                "EMC" => {
                    let _ = open.pop();
                    if skipping {
                        continue;
                    }
                }
                _ if skipping => continue,
                _ => {}
            }
            out.push(i);
        }
        if gone != before {
            cstream::set_page_content(m, page, &cstream::serialize(&out));
        }
    }
    Ok(gone)
}
