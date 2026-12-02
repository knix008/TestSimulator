//! Package draw: `ink` elements ⇄ PowerPoint ink.
//!
//! PowerPoint 2010+ stores ink as `mc:AlternateContent` with a `p14:contentPart` in the Choice
//! (its `r:id` points to an InkML part, `/ppt/ink/inkN.xml`, content type
//! `application/inkml+xml`, relationship type `…/relationships/customXml`) and a picture in the
//! Fallback for older readers. The InkML traces carry X / Y (1/1000 cm), F (pressure 0…32767) and
//! T (ms); each stroke has its brush (width / height in cm, colour, transparency, rectangle tip +
//! `maskPen` for highlighters, `inkEffects` for pencil and effect pens).
//!
//! Element model (Architecture.md § Extension: draw): `{ type: 'ink', x, y, w, h, rot, flipH,
//! flipV, view: { w, h }, strokes: [{ tool, color, width, opacity, effect, pts: [[x, y, p, t]] }] }`.

use crate::json::*;
use crate::xml::{esc, Node};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fmt::Write as _;

pub const RT_INK: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXml";
pub const CT_INK: &str = "application/inkml+xml";
/// 1/1000 cm per CSS px (96 dpi).
pub const UNITS_PER_PX: f64 = 2540.0 / 96.0;
const PX_PER_CM: f64 = 96.0 / 2.54;
const F_MAX: f64 = 32767.0;

/// A stroke in element pixels (scaled to w × h, before rotation / flips).
#[derive(Debug, Clone)]
pub struct Stroke {
    pub tool: String,
    pub color: String, // #RRGGBB (resolved)
    pub width: f64,    // px at pressure 0.5
    pub opacity: f64,
    pub effect: String,
    pub pts: Vec<[f64; 4]>,
}

/// The strokes of an ink element in element pixels; `color` maps theme references to hex.
pub fn strokes_of(el: &Value, color: &dyn Fn(&str) -> String) -> Vec<Stroke> {
    let w = fd(el, "w", 1.0).max(0.01);
    let h = fd(el, "h", 1.0).max(0.01);
    let view = el.get("view");
    let vw = view.map(|v| fd(v, "w", w)).unwrap_or(w).max(0.01);
    let vh = view.map(|v| fd(v, "h", h)).unwrap_or(h).max(0.01);
    let (sx, sy) = (w / vw, h / vh);
    let k = (sx * sy).abs().sqrt().max(1e-6);
    arr(el, "strokes")
        .iter()
        .filter_map(|s| {
            let pts: Vec<[f64; 4]> = arr(s, "pts")
                .iter()
                .filter_map(|q| {
                    let a = q.as_array()?;
                    let g = |i: usize, d: f64| a.get(i).and_then(|v| v.as_f64()).unwrap_or(d);
                    Some([g(0, 0.0) * sx, g(1, 0.0) * sy, g(2, 0.5), g(3, 0.0)])
                })
                .collect();
            if pts.is_empty() {
                return None;
            }
            let tool = sd(s, "tool", "pen").to_string();
            Some(Stroke {
                opacity: fd(s, "opacity", if tool == "highlighter" { 0.5 } else { 1.0 }).clamp(0.0, 1.0),
                color: color(sd(s, "color", "#000000")),
                width: fd(s, "width", 3.0).max(0.05) * k,
                effect: sd(s, "effect", "none").to_string(),
                tool,
                pts,
            })
        })
        .collect()
}

fn pressure_width(base: f64, p: f64, tool: &str) -> f64 {
    if tool == "highlighter" {
        base
    } else {
        base * (0.35 + 1.3 * p.clamp(0.0, 1.0))
    }
}

/// Bounds of the trace points alone (element px) → (x0, y0, x1, y1): PowerPoint fits these into
/// the content part's frame.
pub fn point_box(strokes: &[Stroke]) -> (f64, f64, f64, f64) {
    let (mut x0, mut y0, mut x1, mut y1) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
    for s in strokes {
        for q in &s.pts {
            x0 = x0.min(q[0]);
            y0 = y0.min(q[1]);
            x1 = x1.max(q[0]);
            y1 = y1.max(q[1]);
        }
    }
    if x0 > x1 {
        return (0.0, 0.0, 1.0, 1.0);
    }
    (x0, y0, x1, y1)
}

/// The InkML part (X / Y = the points moved by (dx, dy) px — slide positions — in 1/1000 cm).
pub fn inkml(strokes: &[Stroke], dx: f64, dy: f64) -> String {
    let mut defs = String::new();
    let mut traces = String::new();
    for (i, s) in strokes.iter().enumerate() {
        let wcm = (s.width / PX_PER_CM * 1000.0).round() / 1000.0;
        let hl = s.tool == "highlighter";
        let _ = write!(defs, "<inkml:brush xml:id=\"br{i}\"><inkml:brushProperty name=\"width\" value=\"{wcm}\" units=\"cm\"/><inkml:brushProperty name=\"height\" value=\"{wcm}\" units=\"cm\"/><inkml:brushProperty name=\"color\" value=\"{}\"/>", esc(&s.color));
        if s.opacity < 0.995 && !hl {
            let _ = write!(defs, "<inkml:brushProperty name=\"transparency\" value=\"{}\"/>", ((1.0 - s.opacity) * 255.0).round() as i64);
        }
        if hl {
            defs.push_str("<inkml:brushProperty name=\"tip\" value=\"rectangle\"/><inkml:brushProperty name=\"rasterOp\" value=\"maskPen\"/><inkml:brushProperty name=\"ignorePressure\" value=\"1\"/>");
        } else if s.tool == "pencil" {
            // A pencil goes out as a pen; the fidelity stash keeps the pencil for this app.
            // package limits (investigated 2026-12): PowerPoint's own pencil brush is a bare
            // `inkEffects="pencil"` (PowerPoint 365 16.0.20625 re-saves our file with exactly that and
            // drops anchorX / anchorY / scaleFactor), but that build exits while drawing ANY pencil
            // ink — also the file it saved itself, opened normally — while galaxy / rainbow … inks
            // open fine. Writing pencil would make users' PowerPoint crash, so it stays a pen.
        } else if s.effect != "none" && !s.effect.is_empty() {
            let _ = write!(defs, "<inkml:brushProperty name=\"inkEffects\" value=\"{}\"/>", esc(&s.effect));
        }
        defs.push_str("</inkml:brush>");
        let t0 = s.pts.first().map(|q| q[3]).unwrap_or(0.0);
        let body: Vec<String> = s
            .pts
            .iter()
            .map(|q| format!("{} {} {} {}", ((q[0] + dx) * UNITS_PER_PX).round() as i64, ((q[1] + dy) * UNITS_PER_PX).round() as i64, (q[2].clamp(0.0, 1.0) * F_MAX).round() as i64, (q[3] - t0).round().max(0.0) as i64))
            .collect();
        let _ = write!(traces, "<inkml:trace contextRef=\"#ctx0\" brushRef=\"#br{i}\" timeOffset=\"{}\">{}</inkml:trace>", t0.round().max(0.0) as i64, body.join(", "));
    }
    format!(
        "<inkml:ink xmlns:inkml=\"http://www.w3.org/2003/InkML\"><inkml:definitions><inkml:context xml:id=\"ctx0\"><inkml:inkSource xml:id=\"inkSrc0\"><inkml:traceFormat><inkml:channel name=\"X\" type=\"integer\" max=\"100000\" units=\"cm\"/><inkml:channel name=\"Y\" type=\"integer\" max=\"100000\" units=\"cm\"/><inkml:channel name=\"F\" type=\"integer\" max=\"32767\" units=\"dev\"/><inkml:channel name=\"T\" type=\"integer\" max=\"2.14748E9\" units=\"dev\"/></inkml:traceFormat><inkml:channelProperties><inkml:channelProperty channel=\"X\" name=\"resolution\" value=\"1000\" units=\"1/cm\"/><inkml:channelProperty channel=\"Y\" name=\"resolution\" value=\"1000\" units=\"1/cm\"/><inkml:channelProperty channel=\"F\" name=\"resolution\" value=\"0\" units=\"1/dev\"/><inkml:channelProperty channel=\"T\" name=\"resolution\" value=\"1\" units=\"1/dev\"/></inkml:channelProperties></inkml:inkSource><inkml:timestamp xml:id=\"ts0\" timeString=\"2026-01-01T00:00:00.000\"/></inkml:context>{defs}</inkml:definitions>{traces}</inkml:ink>"
    )
}

// ----------------------------------------------------------------------------- fallback picture

/// An RGBA PNG of the strokes (the Fallback picture when the page sent none): w × h px at `scale`.
pub fn raster_png(strokes: &[Stroke], ox: f64, oy: f64, w: f64, h: f64) -> Vec<u8> {
    let scale = (1200.0 / w.max(h).max(1.0)).clamp(0.25, 2.0);
    let (iw, ih) = (((w * scale).ceil() as usize).clamp(1, 4096), ((h * scale).ceil() as usize).clamp(1, 4096));
    let mut px = vec![0f32; iw * ih * 4];
    for s in strokes {
        let (r, g, b) = hex_rgb(&s.color);
        let a = if s.tool == "highlighter" { 0.5 } else { s.opacity } as f32;
        // coverage mask of this stroke (max over stamps), then composited once
        let mut cov = vec![0f32; iw * ih];
        let stamp = |cov: &mut Vec<f32>, cx: f64, cy: f64, rad: f64| {
            let (cx, cy, rad) = ((cx - ox) * scale, (cy - oy) * scale, (rad * scale).max(0.6));
            let (x0, x1) = (((cx - rad - 1.0).floor().max(0.0)) as usize, ((cx + rad + 1.0).ceil().max(0.0) as usize).min(iw));
            let (y0, y1) = (((cy - rad - 1.0).floor().max(0.0)) as usize, ((cy + rad + 1.0).ceil().max(0.0) as usize).min(ih));
            for y in y0..y1 {
                for x in x0..x1 {
                    let d = ((x as f64 + 0.5 - cx).powi(2) + (y as f64 + 0.5 - cy).powi(2)).sqrt();
                    let c = (rad + 0.5 - d).clamp(0.0, 1.0) as f32;
                    let i = y * iw + x;
                    if c > cov[i] {
                        cov[i] = c;
                    }
                }
            }
        };
        for (i, q) in s.pts.iter().enumerate() {
            let r0 = pressure_width(s.width, q[2], &s.tool) / 2.0;
            if i == 0 {
                stamp(&mut cov, q[0], q[1], r0);
                continue;
            }
            let p = s.pts[i - 1];
            let r1 = pressure_width(s.width, p[2], &s.tool) / 2.0;
            let len = ((q[0] - p[0]).powi(2) + (q[1] - p[1]).powi(2)).sqrt();
            let n = ((len * scale) / 0.7).ceil().max(1.0) as usize;
            for k in 1..=n {
                let u = k as f64 / n as f64;
                stamp(&mut cov, p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u, r1 + (r0 - r1) * u);
            }
        }
        for (i, c) in cov.iter().enumerate() {
            if *c <= 0.0 {
                continue;
            }
            let sa = a * c;
            let o = i * 4;
            let da = px[o + 3];
            let oa = sa + da * (1.0 - sa);
            for (ch, v) in [(0, r), (1, g), (2, b)] {
                px[o + ch] = if oa > 0.0 { (v as f32 * sa + px[o + ch] * da * (1.0 - sa)) / oa } else { 0.0 };
            }
            px[o + 3] = oa;
        }
    }
    let rgba: Vec<u8> = px.chunks(4).flat_map(|c| [c[0].round().clamp(0.0, 255.0) as u8, c[1].round().clamp(0.0, 255.0) as u8, c[2].round().clamp(0.0, 255.0) as u8, (c[3] * 255.0).round().clamp(0.0, 255.0) as u8]).collect();
    encode_rgba(iw as u32, ih as u32, &rgba)
}

fn hex_rgb(c: &str) -> (u8, u8, u8) {
    let h = c.trim_start_matches('#');
    let g = |i: usize| h.get(i..i + 2).and_then(|x| u8::from_str_radix(x, 16).ok()).unwrap_or(0);
    if h.len() >= 6 {
        (g(0), g(2), g(4))
    } else {
        (0, 0, 0)
    }
}

pub fn encode_rgba(w: u32, h: u32, rgba: &[u8]) -> Vec<u8> {
    fn chunk(out: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]) {
        out.extend_from_slice(&(data.len() as u32).to_be_bytes());
        let mut c = Vec::with_capacity(4 + data.len());
        c.extend_from_slice(kind);
        c.extend_from_slice(data);
        out.extend_from_slice(&c);
        out.extend_from_slice(&crate::zip::crc32(&c).to_be_bytes());
    }
    let mut raw = Vec::with_capacity((w as usize * 4 + 1) * h as usize);
    for y in 0..h as usize {
        raw.push(0);
        raw.extend_from_slice(&rgba[y * w as usize * 4..(y + 1) * w as usize * 4]);
    }
    let mut out = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
    let mut ihdr = Vec::new();
    ihdr.extend_from_slice(&w.to_be_bytes());
    ihdr.extend_from_slice(&h.to_be_bytes());
    ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
    chunk(&mut out, b"IHDR", &ihdr);
    chunk(&mut out, b"IDAT", &miniz_oxide::deflate::compress_to_vec_zlib(&raw, 6));
    chunk(&mut out, b"IEND", &[]);
    out
}

// ----------------------------------------------------------------------------- import

fn local(n: &str) -> &str {
    n.rsplit(':').next().unwrap_or(n)
}
fn all_named<'a>(n: &'a Node, name: &str, out: &mut Vec<&'a Node>) {
    for c in n.elements() {
        if local(&c.name) == name {
            out.push(c);
        }
        all_named(c, name, out);
    }
}
fn attr_any<'a>(n: &'a Node, name: &str) -> Option<&'a str> {
    n.attrs.iter().find(|(k, _)| local(k) == name).map(|(_, v)| v.as_str())
}

#[derive(Clone)]
struct Channel {
    name: String,
    max: f64,
    /// multiply raw values by this to get 1/1000 cm (X, Y) or ms (T)
    k: f64,
}

#[derive(Clone, Default)]
struct Brush {
    width_cm: f64,
    color: String,
    transparency: f64,
    highlighter: bool,
    effect: String,
}

/// Values of one InkML trace (explicit, ' first-difference and " second-difference values).
pub fn parse_trace(text: &str, nch: usize) -> Vec<Vec<f64>> {
    let mut out: Vec<Vec<f64>> = Vec::new();
    let mut mode = vec![0u8; nch];
    let mut last = vec![0f64; nch];
    let mut diff = vec![0f64; nch];
    for (pi, point) in text.split(',').enumerate() {
        let p = point.trim();
        if p.is_empty() {
            continue;
        }
        // tokens: [prefix] number | ? | *
        let mut vals: Vec<(Option<char>, Option<f64>)> = Vec::new();
        let ch: Vec<char> = p.chars().collect();
        let mut i = 0;
        while i < ch.len() {
            let c = ch[i];
            if c.is_whitespace() {
                i += 1;
                continue;
            }
            let mut pre = None;
            if c == '!' || c == '\'' || c == '"' {
                pre = Some(c);
                i += 1;
                while i < ch.len() && ch[i].is_whitespace() {
                    i += 1;
                }
            }
            if i < ch.len() && (ch[i] == '?' || ch[i] == '*') {
                vals.push((pre, None));
                i += 1;
                continue;
            }
            let st = i;
            if i < ch.len() && (ch[i] == '-' || ch[i] == '+') {
                i += 1;
            }
            while i < ch.len() && (ch[i].is_ascii_digit() || ch[i] == '.' || ((ch[i] == 'e' || ch[i] == 'E') && i + 1 < ch.len() && (ch[i + 1].is_ascii_digit() || ch[i + 1] == '-'))) {
                if ch[i] == 'e' || ch[i] == 'E' {
                    i += 1;
                }
                i += 1;
            }
            let s: String = ch[st..i].iter().collect();
            if s.is_empty() {
                i += 1; // unknown character
                continue;
            }
            vals.push((pre, s.parse::<f64>().ok()));
        }
        let mut row = vec![0f64; nch];
        for k in 0..nch {
            let (pre, v) = vals.get(k).cloned().unwrap_or((None, None));
            if let Some(pc) = pre {
                mode[k] = match pc {
                    '\'' => 1,
                    '"' => 2,
                    _ => 0,
                };
            }
            if pi == 0 && pre.is_none() {
                mode[k] = 0;
            }
            let x = v.unwrap_or(0.0);
            let val = match (v.is_some(), mode[k]) {
                (false, _) => last[k],
                (true, 1) => {
                    diff[k] = x;
                    last[k] + x
                }
                (true, 2) => {
                    diff[k] += x;
                    last[k] + diff[k]
                }
                _ => {
                    diff[k] = if out.is_empty() { 0.0 } else { x - last[k] };
                    x
                }
            };
            last[k] = val;
            row[k] = val;
        }
        out.push(row);
    }
    out
}

/// An InkML part → strokes (1/1000 cm, F 0..1, ms) and the brushes' widths (1/1000 cm).
fn read_inkml(root: &Node) -> Vec<(Brush, Vec<[f64; 4]>)> {
    let mut chans: Vec<Channel> = Vec::new();
    let mut fmts = Vec::new();
    all_named(root, "traceFormat", &mut fmts);
    let mut props = Vec::new();
    all_named(root, "channelProperty", &mut props);
    let res = |ch: &str| -> Option<(f64, String)> {
        props.iter().find(|p| p.attr("channel") == Some(ch) && p.attr("name") == Some("resolution")).map(|p| (p.attr_f("value").unwrap_or(0.0), p.attr("units").unwrap_or("").to_string()))
    };
    if let Some(f) = fmts.first() {
        let mut cs = Vec::new();
        all_named(f, "channel", &mut cs);
        for c in cs {
            let name = c.attr("name").unwrap_or("").to_string();
            let units = c.attr("units").unwrap_or("");
            let k = match name.as_str() {
                "X" | "Y" => {
                    let per = match res(&name) {
                        Some((r, u)) if r > 0.0 && (u == "1/cm" || u.is_empty()) => 1000.0 / r,
                        Some((r, u)) if r > 0.0 && u == "1/mm" => 100.0 / r,
                        Some((r, u)) if r > 0.0 && u == "1/in" => 2540.0 / r,
                        _ => match units {
                            "mm" => 100.0,
                            "in" => 2540.0,
                            "cm" => 1.0,
                            _ => 1.0, // himetric
                        },
                    };
                    per
                }
                "T" => match units {
                    "s" => 1000.0,
                    _ => 1.0,
                },
                _ => 1.0,
            };
            cs_push(&mut chans, Channel { name, max: c.attr_f("max").unwrap_or(F_MAX), k });
        }
    }
    if chans.is_empty() {
        chans = vec![Channel { name: "X".into(), max: 0.0, k: 1.0 }, Channel { name: "Y".into(), max: 0.0, k: 1.0 }];
    }
    let mut brushes: HashMap<String, Brush> = HashMap::new();
    let mut bl = Vec::new();
    all_named(root, "brush", &mut bl);
    for b in bl {
        let id = attr_any(b, "id").unwrap_or("").to_string();
        let mut br = Brush { width_cm: 0.05, color: "#000000".into(), ..Default::default() };
        let mut ps = Vec::new();
        all_named(b, "brushProperty", &mut ps);
        for p in ps {
            let v = p.attr("value").unwrap_or("");
            match p.attr("name").unwrap_or("") {
                "width" => {
                    let x: f64 = v.parse().unwrap_or(0.05);
                    br.width_cm = match p.attr("units").unwrap_or("cm") {
                        "mm" => x / 10.0,
                        "in" => x * 2.54,
                        "himetric" => x / 1000.0,
                        _ => x,
                    };
                }
                "color" => br.color = v.to_string(),
                "transparency" => br.transparency = v.parse().unwrap_or(0.0),
                "tip" if v == "rectangle" => br.highlighter = true,
                "rasterOp" if v == "maskPen" => br.highlighter = true,
                "inkEffects" => br.effect = v.to_string(),
                _ => {}
            }
        }
        brushes.insert(id, br);
    }
    let ix = |n: &str| chans.iter().position(|c| c.name == n);
    let (xi, yi, fi, ti) = (ix("X"), ix("Y"), ix("F"), ix("T"));
    let mut traces = Vec::new();
    all_named(root, "trace", &mut traces);
    let mut out = Vec::new();
    for tr in traces {
        let rows = parse_trace(&tr.text(), chans.len());
        if rows.is_empty() {
            continue;
        }
        let bref = tr.attr("brushRef").unwrap_or("").trim_start_matches('#').to_string();
        let br = brushes.get(&bref).cloned().or_else(|| brushes.values().next().cloned()).unwrap_or(Brush { width_cm: 0.05, color: "#000000".into(), ..Default::default() });
        let off = tr.attr_f("timeOffset").unwrap_or(0.0);
        let pts: Vec<[f64; 4]> = rows
            .iter()
            .map(|r| {
                let g = |i: Option<usize>, d: f64| i.and_then(|i| r.get(i)).copied().unwrap_or(d);
                let fmax = fi.map(|i| chans[i].max).filter(|m| *m > 0.0).unwrap_or(F_MAX);
                [
                    g(xi, 0.0) * xi.map(|i| chans[i].k).unwrap_or(1.0),
                    g(yi, 0.0) * yi.map(|i| chans[i].k).unwrap_or(1.0),
                    fi.map(|i| (r.get(i).copied().unwrap_or(fmax / 2.0) / fmax).clamp(0.0, 1.0)).unwrap_or(0.5),
                    g(ti, 0.0) * ti.map(|i| chans[i].k).unwrap_or(1.0) + off,
                ]
            })
            .collect();
        out.push((br, pts));
    }
    out
}
fn cs_push(v: &mut Vec<Channel>, c: Channel) {
    v.push(c);
}

/// An InkML part fitted into the element box `w × h` (px) → ink element fields (`view`, `strokes`).
pub fn ink_fields(inkml: &Node, w: Option<f64>, h: Option<f64>) -> Option<Value> {
    let traces = read_inkml(inkml);
    if traces.is_empty() {
        return None;
    }
    // PowerPoint fits the bounds of the points into the frame; the element box is then grown by
    // half the drawn width of the strokes (as this app draws ink)
    let (mut x0, mut y0, mut x1, mut y1) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
    let mut t0 = f64::MAX;
    for (_, pts) in &traces {
        for q in pts {
            x0 = x0.min(q[0]);
            y0 = y0.min(q[1]);
            x1 = x1.max(q[0]);
            y1 = y1.max(q[1]);
            t0 = t0.min(q[3]);
        }
    }
    let (bw, bh) = (x1 - x0, y1 - y0);
    let natural = 1.0 / UNITS_PER_PX;
    let fw = w.filter(|v| *v > 0.0).unwrap_or(bw * natural);
    let fh = h.filter(|v| *v > 0.0).unwrap_or(bh * natural);
    // a straight horizontal / vertical stroke has no extent on one axis: the natural scale there
    let sx = if bw * natural > 0.5 { fw / bw } else { natural };
    let sy = if bh * natural > 0.5 { fh / bh } else { natural };
    let k = (sx * sy).sqrt();
    let r2 = |v: f64| (v * 100.0).round() / 100.0;
    let (mut ex0, mut ey0, mut ex1, mut ey1) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
    let px: Vec<(Brush, Vec<[f64; 4]>)> = traces
        .iter()
        .map(|(b, pts)| {
            let ps: Vec<[f64; 4]> = pts.iter().map(|q| [(q[0] - x0) * sx, (q[1] - y0) * sy, q[2], q[3] - t0]).collect();
            let wpx = b.width_cm * 1000.0 * k;
            for q in &ps {
                let r = pressure_width(wpx, q[2], if b.highlighter { "highlighter" } else { "pen" }) / 2.0;
                ex0 = ex0.min(q[0] - r);
                ey0 = ey0.min(q[1] - r);
                ex1 = ex1.max(q[0] + r);
                ey1 = ey1.max(q[1] + r);
            }
            (b.clone(), ps)
        })
        .collect();
    let (ew, eh) = ((ex1 - ex0).max(1.0), (ey1 - ey0).max(1.0));
    let strokes: Vec<Value> = px
        .iter()
        .map(|(b, pts)| {
            let tool = if b.highlighter {
                "highlighter"
            } else if b.effect == "pencil" {
                "pencil"
            } else {
                "pen"
            };
            let effect = if tool == "pen" && !b.effect.is_empty() { b.effect.as_str() } else { "none" };
            let width = r2((b.width_cm * 1000.0 * k).max(0.1));
            let opacity = if tool == "highlighter" { 0.5 } else { r2(1.0 - (b.transparency / 255.0).clamp(0.0, 0.95)) };
            let color = crate::pptx::parse_hex_color(&b.color).map(|(h, _)| format!("#{}", h.to_ascii_lowercase())).unwrap_or_else(|| "#000000".into());
            json!({ "tool": tool, "color": color, "width": width, "opacity": opacity, "effect": effect,
                "pts": pts.iter().map(|q| json!([r2(q[0] - ex0), r2(q[1] - ey0), r2(q[2]), q[3].round()])).collect::<Vec<_>>() })
        })
        .collect();
    Some(json!({ "dx": r2(ex0), "dy": r2(ey0), "w": r2(ew), "h": r2(eh), "view": { "w": r2(ew), "h": r2(eh) }, "strokes": strokes }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inkml_trace_differences() {
        // explicit, first differences ('), second differences (") and omitted separators
        let r = parse_trace("10 20 100 0, '1'2'0'5, '1'2'0'5, \"0\"1\"0\"0", 4);
        assert_eq!(r.len(), 4);
        assert_eq!(r[0], vec![10.0, 20.0, 100.0, 0.0]);
        assert_eq!(r[1], vec![11.0, 22.0, 100.0, 5.0]);
        assert_eq!(r[2], vec![12.0, 24.0, 100.0, 10.0]);
        assert_eq!(r[3], vec![13.0, 27.0, 100.0, 15.0]);
        let n = parse_trace("5 5, -3 7, 1 -2", 2);
        assert_eq!(n[1], vec![-3.0, 7.0]);
        assert_eq!(n[2], vec![1.0, -2.0]);
    }

    #[test]
    fn ink_round_trip_fields() {
        let el = json!({ "type": "ink", "x": 10, "y": 20, "w": 200, "h": 100, "view": { "w": 100, "h": 50 },
            "strokes": [{ "tool": "pen", "color": "#ff0000", "width": 2, "opacity": 1, "effect": "galaxy", "pts": [[1, 1, 0.2, 0], [99, 49, 0.9, 400]] },
                        { "tool": "highlighter", "color": "#ffff00", "width": 6, "opacity": 0.5, "effect": "none", "pts": [[3, 25, 0.5, 600], [97, 25, 0.5, 900]] }] });
        let s = strokes_of(&el, &|c| c.to_string());
        assert!((s[0].width - 4.0).abs() < 1e-9, "widths scale with the box");
        let (x0, y0, _, _) = point_box(&s);
        let xml = inkml(&s, -x0, -y0);
        assert!(xml.contains("name=\"inkEffects\" value=\"galaxy\"") && xml.contains("value=\"maskPen\""));
        let node = crate::xml::parse(xml.as_bytes()).unwrap();
        let f = ink_fields(&node, Some(200.0), Some(100.0)).unwrap();
        let st = f["strokes"].as_array().unwrap();
        assert_eq!(st.len(), 2);
        assert_eq!(st[0]["effect"], "galaxy");
        assert_eq!(st[1]["tool"], "highlighter");
        assert_eq!(st[0]["pts"][1][3].as_f64().unwrap(), 400.0);
        assert!((st[0]["pts"][0][2].as_f64().unwrap() - 0.2).abs() < 0.01, "pressure");
        let png = raster_png(&s, 0.0, 0.0, 200.0, 100.0);
        assert_eq!(&png[1..4], b"PNG");
    }
}
