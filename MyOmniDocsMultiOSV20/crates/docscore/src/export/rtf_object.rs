//! Pictures, drawn shapes and groups of an .rtf file, as the shapes and pictures other programs know;
//! beside each, what only our own programs read (glow, reflection, an equation's script …).

use super::{blocks, encode, Tables};
use crate::model::*;
use crate::officeart::{self, Props, Spot, Value};
use crate::util;

/// What the objects need while they are written.
#[derive(Default)]
pub struct Objects {
    /// The pictures written since the outermost object began, in order.
    there: Vec<String>,
    deep: u32,
    count: i32,
}

fn tw(pt: f32) -> i64 {
    util::pt_to_twips(pt)
}

fn hex(out: &mut String, bytes: &[u8]) {
    use std::fmt::Write;
    for line in bytes.chunks(64) {
        for b in line {
            let _ = write!(out, "{b:02x}");
        }
        out.push('\n');
    }
}

fn say(tables: &mut Tables, out: &mut String, p: &Props) {
    for (name, v) in &p.0 {
        out.push_str(&format!("{{\\sp{{\\sn {name}}}{{\\sv "));
        match v {
            Value::Int(n) => out.push_str(&n.to_string()),
            Value::Points(l) | Value::Colors(l) => {
                out.push_str(&format!("8;{}", l.len()));
                l.iter().for_each(|[x, y]| out.push_str(&format!(";({x},{y})")));
            }
            Value::Parts(l) => {
                out.push_str(&format!("2;{}", l.len()));
                l.iter().for_each(|n| out.push_str(&format!(";{n}")));
            }
            Value::Text(t) => out.push_str(&encode(t)),
            Value::Picture(src) => {
                if let Some(found) = officeart::plain_picture(src) {
                    file(tables, out, found, (0.0, 0.0), [0.0; 4], None);
                }
            }
        }
        out.push_str("}}\n");
    }
}

/// A picture's bytes with its size and what is cut away (fractions).
fn file(tables: &mut Tables, out: &mut String, (src, bytes, kind): (String, Vec<u8>, &str), (w, h): (f32, f32), cut: [f32; 4], look: Option<&Props>) {
    let (pw, ph) = util::image_size(&bytes).unwrap_or((100, 100));
    let (w, h) = (if w > 0.0 { w } else { pw as f32 * 0.75 }, if h > 0.0 { h } else { ph as f32 * 0.75 });
    // (Its whole size: what is cut away counts.)
    let (w, h) = (w / (1.0 - cut[1] - cut[3]), h / (1.0 - cut[0] - cut[2]));
    out.push_str("{\\pict");
    if let Some(look) = look.filter(|l| !l.0.is_empty()) {
        out.push_str("{\\*\\picprop{\\sp{\\sn shapeType}{\\sv 75}}");
        say(tables, out, look);
        out.push('}');
    }
    let word = match kind {
        "png" => "\\pngblip",
        "jpeg" => "\\jpegblip",
        "emf" => "\\emfblip",
        _ => "\\wmetafile8",
    };
    let (pw, ph) = if matches!(kind, "emf" | "wmf") { ((w * 2540.0 / 72.0) as u32, (h * 2540.0 / 72.0) as u32) } else { (pw, ph) };
    out.push_str(&format!("{word}\\picw{pw}\\pich{ph}\\picwgoal{}\\pichgoal{}", tw(w), tw(h)));
    for (name, part) in [("piccropt", cut[0] * h), ("piccropr", cut[1] * w), ("piccropb", cut[2] * h), ("piccropl", cut[3] * w)] {
        if part > 0.0 {
            out.push_str(&format!("\\{name}{}", tw(part)));
        }
    }
    out.push('\n');
    hex(out, &bytes);
    out.push('}');
    tables.objects.there.push(src);
}

/// What other programs can show of a picture: its bytes and their kind.
fn bytes_of(i: &Image) -> Option<(String, Vec<u8>, &'static str)> {
    officeart::plain_picture(&i.src).or_else(|| officeart::calls(i).map(|(kind, b)| (String::from("-"), b, kind)))
}

/// An object of a paragraph.
pub(super) fn object(doc: &Document, tables: &mut Tables, out: &mut String, one: &Inline, size: f32) {
    let plain = matches!(one, Inline::Image(i) if !officeart::more_than_plain(i) && bytes_of(i).is_some());
    let own = tables.objects.deep == 0 && !plain;
    let clean;
    let one = if own {
        tables.objects.there.clear();
        clean = officeart::without_notes(one);
        &clean
    } else {
        one
    };
    tables.objects.deep += 1;
    let mut text = String::new();
    match one {
        Inline::Image(i) if crate::embedded::of(i).is_some() => {
            let Some(e) = crate::embedded::of(i) else { return };
            let found = bytes_of(i).or_else(|| officeart::plain_picture(&crate::embedded::icon()));
            let (w, h) = (if i.width > 0.0 { i.width } else { 96.0 }, if i.height > 0.0 { i.height } else { 96.0 });
            text.push_str(&format!("{{\\object\\objemb\\objw{}\\objh{}{{\\*\\objclass {}}}{{\\*\\objdata\n", tw(w), tw(h), encode(&e.prog)));
            hex(&mut text, &e.rtf_data());
            text.push_str("}{\\result ");
            tables.objects.there.push(crate::embedded::url(&e.storage));
            if let Some(found) = found {
                file(tables, &mut text, found, (i.width, i.height), i.fx.cut().unwrap_or_default(), Some(&officeart::picture(i)));
            }
            text.push_str("}}");
        }
        Inline::Image(i) if officeart::in_line(one) => {
            if let Some(found) = bytes_of(i) {
                let look = officeart::picture(i);
                file(tables, &mut text, found, (i.width, i.height), i.fx.cut().unwrap_or_default(), Some(&look));
            } else {
                text.push_str(&encode(&i.alt));
            }
        }
        Inline::Equation { tex, .. } => text.push_str(&encode(tex)),
        Inline::Image(_) | Inline::Shape(_) => {
            let mut shape = String::new();
            shp(doc, tables, &mut shape, one, None, size);
            if officeart::in_line(one) {
                // (As a letter of the text: the result of a field made for this.)
                text.push_str(&format!("{{\\field{{\\*\\fldinst SHAPE  \\\\* MERGEFORMAT }}{{\\fldrslt {shape}}}}}"));
            } else {
                text = shape;
            }
        }
        _ => {}
    }
    tables.objects.deep -= 1;
    if own {
        let kept = officeart::kept(one, &tables.objects.there);
        out.push_str(&format!("{{\\*\\omdobj {}}}{{\\omdold {text}}}", encode(&kept)));
    } else {
        out.push_str(&text);
    }
}

/// A shape, a group or a placed picture; `at`: its place in the group it is in.
fn shp(doc: &Document, tables: &mut Tables, out: &mut String, one: &Inline, at: Option<(f32, f32)>, size: f32) {
    let mut p = Props::default();
    let (kind, look) = match one {
        Inline::Image(i) => (officeart::PICTURE, officeart::picture(i)),
        Inline::Shape(s) if s.kind == "group" => {
            let mut p = Props::default();
            p.turned(&s.fx);
            (-1, p)
        }
        Inline::Shape(s) => officeart::shape(s),
        _ => return,
    };
    let group = kind < 0;
    let n = tables.objects.count;
    tables.objects.count += 1;
    out.push_str(if group { "{\\shpgrp{\\*\\shpinst" } else { "{\\shp{\\*\\shpinst" });
    if let Some((x, y)) = at {
        let (w, h) = officeart::placed(one).map_or((0.0, 0.0), |p| p.0);
        for (name, v) in [("relLeft", x), ("relTop", y), ("relRight", x + w), ("relBottom", y + h)] {
            out.push_str(&format!("{{\\sp{{\\sn {name}}}{{\\sv {}}}}}", tw(v)));
        }
    } else {
        let s: Spot = officeart::spot(one, &mut p);
        let (l, t) = (tw(s.left), tw(s.top));
        out.push_str(&format!(
            "\\shpleft{l}\\shptop{t}\\shpright{}\\shpbottom{}\\shpfhdr0\\shpbx{}\\shpbxignore\\shpby{}\\shpbyignore\\shpwr{}\\shpwrk{}\\shpfblwtxt{}\\shpz{}\\shplid{}\n",
            l + tw(s.width),
            t + tw(s.height),
            ["margin", "page", "column"][usize::from(s.by[0])],
            ["margin", "page", "para"][usize::from(s.by[1])],
            s.wrap,
            s.side,
            u8::from(s.below),
            officeart::placed(one).map_or(0, |p| p.5.order).clamp(0, 9999) * 1000 + n,
            1026 + n
        ));
    }
    if group {
        let Inline::Shape(g) = one else { return };
        for (name, v) in [("groupLeft", 0.0), ("groupTop", 0.0), ("groupRight", g.width), ("groupBottom", g.height)] {
            out.push_str(&format!("{{\\sp{{\\sn {name}}}{{\\sv {}}}}}", tw(v)));
        }
    } else {
        out.push_str(&format!("{{\\sp{{\\sn shapeType}}{{\\sv {kind}}}}}"));
    }
    // (In a group the turn has another name.)
    if let Some(a) = look.number("rotation").filter(|_| at.is_some()) {
        p.int("relRotation", a);
    }
    p.0.extend(look.0.into_iter().filter(|(n, _)| at.is_none() || *n != "rotation"));
    say(tables, out, &p);
    match one {
        Inline::Image(i) => {
            if let Some(found) = bytes_of(i) {
                out.push_str("{\\sp{\\sn pib}{\\sv ");
                file(tables, out, found, (i.width, i.height), [0.0; 4], None);
                out.push_str("}}");
            }
        }
        Inline::Shape(s) if group => {
            for part in &s.parts {
                if let Some((.., at, _, _)) = officeart::placed(part) {
                    shp(doc, tables, out, part, Some(at), size);
                }
            }
        }
        Inline::Shape(s) => {
            let words: Vec<Block> = if s.blocks.is_empty() { s.text.lines().map(|l| Block::Paragraph(Paragraph { align: "center".into(), ..Paragraph::text("p", l) })).collect() } else { super::super::docx::without_shapes(&s.blocks) };
            if !words.is_empty() {
                out.push_str("{\\shptxt ");
                blocks(doc, tables, out, &words, size);
                out.push('}');
            }
        }
        _ => {}
    }
    out.push_str("}}");
}
