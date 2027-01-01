//! Printing: pages of a PDF file on sheets of paper — several on one, booklets, other sizes, a watermark.
use crate::pdf::{png, Pdf};
use crate::util::Args;
use flate2::{write::ZlibEncoder, Compression};
use serde_json::{json, Value};
use std::io::Write;

/// Units of the print window: 1/7200 inch.
const MM: f64 = 7200.0 / 25.4;
/// A page on a sheet: which, scale, left, top.
pub struct Part { pub page: usize, pub scale: f64, pub x: f64, pub y: f64 }
pub struct Sheet { pub w: f64, pub h: f64, pub parts: Vec<Part> }

/// "1-3, 5" as numbers from 0; empty = all.
pub fn pick(s: &str, n: usize) -> Result<Vec<usize>, String> {
    if s.trim().is_empty() { return Ok((0..n).collect()) }
    let mut out = vec![];
    for p in s.split([',', ';']).map(str::trim).filter(|p| !p.is_empty()) {
        let (a, b) = p.split_once(['-', '~', '–']).map_or((p, p), |x| (x.0.trim(), x.1.trim()));
        let num = |s: &str, d: usize| if s.is_empty() { Ok(d) } else { s.parse::<usize>().map_err(|_| "the page range is not understood, for example 1-3, 5".to_string()) };
        let (a, b) = (num(a, 1)?.max(1), num(b, n)?.min(n));
        if a <= b { out.extend(a - 1..b) } else { out.extend((b.max(1) - 1..a.min(n)).rev()) }
    }
    Ok(out)
}
pub fn sheets(pdf: &Pdf, v: &Value) -> Result<Vec<Sheet>, String> {
    let sizes: Vec<(f64, f64)> = pdf.sizes().iter().map(|s| (s.0 as f64 * 100.0, s.1 as f64 * 100.0)).collect();
    let mut pages: Vec<Option<usize>> = pick(v.s("pages"), sizes.len())?.into_iter().map(Some).collect();
    match v.s("odd_even") { "odd" => pages.retain(|p| p.unwrap() % 2 == 0), "even" => pages.retain(|p| p.unwrap() % 2 == 1), _ => {} }
    if pages.is_empty() { return Err("no pages are chosen".into()) }
    if v.b("reverse") { pages.reverse() }
    let mut n = v.i("per_sheet").unwrap_or(1).clamp(1, 16) as usize;
    let booklet = v.b("booklet");
    if booklet {
        // Folded in the middle: last and first page stand side by side.
        while pages.len() % 4 != 0 { pages.push(None) }
        let k = pages.len();
        pages = (0..k / 2).flat_map(|i| if i % 2 == 0 { [pages[k - 1 - i], pages[i]] } else { [pages[i], pages[k - 1 - i]] }).collect();
        n = 2;
    }
    let first = sizes[pages.iter().flatten().next().copied().unwrap_or(0)];
    let paper = v.get("paper").filter(|p| p.is_object()).and_then(|p| Some((p.n("w")? * MM, p.n("h")? * MM)));
    let (cols, rows) = match n { 1 => (1, 1), 2 => (2, 1), 3 => (3, 1), 4 => (2, 2), 5 | 6 => (3, 2), 7 | 8 => (4, 2), 9 => (3, 3), 10..=12 => (4, 3), _ => (4, 4) };
    let mut out = vec![];
    for chunk in pages.chunks(n) {
        let own = chunk.iter().flatten().next().map_or(first, |p| sizes[*p]);
        let (mut w, mut h) = paper.unwrap_or(own);
        let (mut c, mut r) = (cols as f64, rows as f64);
        if n > 1 {
            // The sheet turns so that the pages come out as large as possible.
            let size = |w: f64, h: f64, c: f64, r: f64| (w / c / own.0).min(h / r / own.1);
            let all = [(w, h, c, r), (h, w, c, r), (w, h, r, c), (h, w, r, c)];
            (w, h, c, r) = *all.iter().take(if booklet { 2 } else { 4 }).enumerate().filter(|x| !v.b("turned") || x.0 % 2 == 0).map(|x| x.1).max_by(|a, b| size(a.0, a.1, a.2, a.3).total_cmp(&size(b.0, b.1, b.2, b.3))).unwrap();
        } else if paper.is_some() && !v.b("turned") && (w > h) != (own.0 > own.1) { (w, h) = (h, w) }
        let g = |k: &str| v["margins"].n(k).unwrap_or(0.0) * MM;
        let (iw, ih) = ((w - g("left") - g("right")).max(100.0), (h - g("top") - g("bottom")).max(100.0));
        let gap = if n > 1 { 3.0 * MM } else { 0.0 };
        let (cw, ch) = ((iw - gap * (c - 1.0)) / c, (ih - gap * (r - 1.0)) / r);
        let mut parts = vec![];
        for (i, p) in chunk.iter().enumerate() {
            let Some(p) = *p else { continue };
            let (pw, ph) = sizes[p];
            let fit = (cw / pw).min(ch / ph);
            let scale = match v.get("scale") { Some(Value::Number(k)) if n == 1 => k.as_f64().unwrap_or(100.0) / 100.0, Some(Value::String(s)) if s == "fit" => fit, _ => if n > 1 { fit } else { fit.min(1.0) } };
            let (cx, cy) = if v.b("down_first") { ((i / r as usize) as f64, (i % r as usize) as f64) } else { ((i % c as usize) as f64, (i / c as usize) as f64) };
            let mid = v["center"].as_bool() != Some(false) || n > 1;
            let (dx, dy) = if mid { ((cw - pw * scale) / 2.0, (ch - ph * scale) / 2.0) } else { (0.0, 0.0) };
            parts.push(Part { page: p, scale, x: g("left") + cx * (cw + gap) + dx, y: g("top") + cy * (ch + gap) + dy });
        }
        out.push(Sheet { w, h, parts });
    }
    let copies = v.i("copies").unwrap_or(1).clamp(1, 999) as usize;
    if copies > 1 && v.b("spread_copies") {
        let again = |s: &Sheet| Sheet { w: s.w, h: s.h, parts: s.parts.iter().map(|p| Part { ..*p }).collect() };
        out = if v["collate"].as_bool() != Some(false) { (0..copies).flat_map(|_| out.iter().map(again).collect::<Vec<_>>()).collect() } else { out.iter().flat_map(|s| (0..copies).map(|_| again(s)).collect::<Vec<_>>()).collect() };
    }
    Ok(out)
}
pub fn told(s: &[Sheet]) -> Value { json!(s.iter().map(|s| json!({ "w": s.w, "h": s.h, "pages": s.parts.iter().map(|p| p.page).collect::<Vec<_>>() })).collect::<Vec<_>>()) }

/// A sheet as RGBA; `dots` to a point.
fn paint(pdf: &Pdf, s: &Sheet, v: &Value, dots: f64) -> Result<(u32, u32, Vec<u8>), String> {
    let k = dots / 100.0;
    let (w, h) = ((s.w * k).round().max(1.0) as usize, (s.h * k).round().max(1.0) as usize);
    if w * h > 160_000_000 { return Err("the sheet is too large".into()) }
    let mut out = vec![255u8; w * h * 4];
    for p in &s.parts {
        let (pw, ph, d) = pdf.dots(p.page, (p.scale * dots) as f32).ok_or("no such page")?;
        let (x0, y0) = ((p.x * k).round() as i64, (p.y * k).round() as i64);
        for y in 0..ph as i64 {
            let ty = y + y0;
            if ty < 0 || ty >= h as i64 { continue }
            let (a, z) = (x0.max(0), (x0 + pw as i64).min(w as i64));
            if a >= z { continue }
            let from = (y as usize * pw as usize + (a - x0) as usize) * 4;
            let to = (ty as usize * w + a as usize) * 4;
            let n = (z - a) as usize * 4;
            out[to..to + n].copy_from_slice(&d[from..from + n]);
        }
        if v.b("border") {
            let (x1, y1) = (x0 + pw as i64 - 1, y0 + ph as i64 - 1);
            let mut dot = |x: i64, y: i64| if x >= 0 && y >= 0 && x < w as i64 && y < h as i64 { let i = (y as usize * w + x as usize) * 4; out[i..i + 3].fill(128) };
            for t in 0..(dots * 0.5).ceil() as i64 { for x in x0..=x1 { dot(x, y0 + t); dot(x, y1 - t) } for y in y0..=y1 { dot(x0 + t, y); dot(x1 - t, y) } }
        }
    }
    if !v.s("watermark").trim().is_empty() { mark(&mut out, w, h, v.s("watermark").trim()) }
    Ok((w as u32, h as u32, out))
}
static FONT: &[u8] = include_bytes!("../../../assets/fonts/NanumGothic-Bold.ttf");
/// Grey words from corner to corner, mixed into the dots.
fn mark(out: &mut [u8], w: usize, h: usize, text: &str) {
    use hayro::kurbo::{BezPath, Shape};
    let Ok(f) = ttf_parser::Face::parse(FONT, 0) else { return };
    struct Path(BezPath);
    impl ttf_parser::OutlineBuilder for Path {
        fn move_to(&mut self, x: f32, y: f32) { self.0.move_to((x as f64, y as f64)) }
        fn line_to(&mut self, x: f32, y: f32) { self.0.line_to((x as f64, y as f64)) }
        fn quad_to(&mut self, a: f32, b: f32, x: f32, y: f32) { self.0.quad_to((a as f64, b as f64), (x as f64, y as f64)) }
        fn curve_to(&mut self, a: f32, b: f32, c: f32, d: f32, x: f32, y: f32) { self.0.curve_to((a as f64, b as f64), (c as f64, d as f64), (x as f64, y as f64)) }
        fn close(&mut self) { self.0.close_path() }
    }
    let em = f.units_per_em() as f64;
    let glyphs: Vec<_> = text.chars().filter_map(|c| f.glyph_index(c)).collect();
    let wide: f64 = glyphs.iter().map(|g| f.glyph_hor_advance(*g).unwrap_or(500) as f64).sum::<f64>().max(1.0);
    let (fw, fh) = (w as f64, h as f64);
    let size = (fw.hypot(fh) * 0.7 / wide * em).min(fw * 0.3);
    let a = -(fh / fw).atan();
    let k = size / em; let (sn, cs) = a.sin_cos();
    let mut pen = -wide * k / 2.0;
    for g in glyphs {
        let mut p = Path(BezPath::new());
        f.outline_glyph(g, &mut p);
        let m = hayro::kurbo::Affine::new([cs * k, sn * k, sn * k, -cs * k, fw / 2.0 + pen * cs - size * 0.35 * -sn * -1.0, fh / 2.0 + pen * sn + size * 0.35 * cs]);
        let path = m * p.0;
        let b = path.bounding_box();
        // Crossings of every line of dots, two to a dot high.
        let lines: Vec<_> = path.path_segments(0.25).flat_map(|s| { let mut v = vec![]; hayro::kurbo::flatten([hayro::kurbo::PathEl::MoveTo(hayro::kurbo::ParamCurve::start(&s)), s.as_path_el()], 0.25, |e| v.push(e)); let mut last = hayro::kurbo::Point::ZERO; let mut out = vec![]; for e in v { match e { hayro::kurbo::PathEl::MoveTo(q) => last = q, hayro::kurbo::PathEl::LineTo(q) => { out.push((last, q)); last = q } _ => {} } } out }).collect();
        for y in (b.y0.max(0.0) as usize)..(b.y1.min(fh - 1.0).max(0.0) as usize) {
            let yy = y as f64 + 0.5;
            let mut x: Vec<(f64, i32)> = lines.iter().filter(|(p, q)| (p.y <= yy) != (q.y <= yy)).map(|(p, q)| (p.x + (yy - p.y) / (q.y - p.y) * (q.x - p.x), if q.y > p.y { 1 } else { -1 })).collect();
            x.sort_by(|a, b| a.0.total_cmp(&b.0));
            let mut wind = 0;
            for i in 0..x.len().saturating_sub(1) { wind += x[i].1; if wind != 0 { for d in (x[i].0.max(0.0) as usize)..(x[i + 1].0.min(fw).max(0.0) as usize) { let o = (y * w + d) * 4; for c in &mut out[o..o + 3] { *c = (*c as u32 * 78 / 100 + 150 * 22 / 100) as u8 } } } }
        }
        pen += f.glyph_hor_advance(g).unwrap_or(500) as f64 * k;
    }
}
pub fn sheet_png(pdf: &Pdf, s: &Sheet, v: &Value, dots: f64) -> Result<Vec<u8>, String> { let (w, h, d) = paint(pdf, s, v, dots)?; Ok(png(w, h, &d)) }

/// The sheets as a PDF file of pictures.
pub fn write(pdf: &Pdf, list: &[Sheet], v: &Value) -> Result<Vec<u8>, String> {
    let dots = v.n("dpi").unwrap_or(200.0) / 72.0;
    let mut out = b"%PDF-1.5\n%\xe2\xe3\xcf\xd3\n".to_vec(); let mut at = vec![];
    let mut put = |out: &mut Vec<u8>, head: String, body: Option<&[u8]>| { at.push(out.len()); let n = at.len(); let _ = write!(out, "{n} 0 obj\n{head}"); if let Some(b) = body { out.extend(b"\nstream\n"); out.extend(b); out.extend(b"\nendstream") } out.extend(b"\nendobj\n") };
    put(&mut out, "<< /Type /Catalog /Pages 2 0 R >>".into(), None);
    put(&mut out, format!("<< /Type /Pages /Count {} /Kids [{}] >>", list.len(), (0..list.len()).map(|i| format!("{} 0 R", 3 + i * 3)).collect::<Vec<_>>().join(" ")), None);
    for (i, s) in list.iter().enumerate() {
        let (w, h, d) = paint(pdf, s, v, dots)?;
        let rgb: Vec<u8> = d.chunks_exact(4).flat_map(|c| [c[0], c[1], c[2]]).collect();
        let mut z = ZlibEncoder::new(vec![], Compression::fast());
        z.write_all(&rgb).map_err(|e| e.to_string())?;
        let z = z.finish().map_err(|e| e.to_string())?;
        let (pw, ph) = (s.w / 100.0, s.h / 100.0); let id = 3 + i * 3;
        put(&mut out, format!("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {pw:.2} {ph:.2}] /Contents {} 0 R /Resources << /XObject << /P {} 0 R >> >> >>", id + 1, id + 2), None);
        let c = format!("q {pw:.2} 0 0 {ph:.2} 0 0 cm /P Do Q");
        put(&mut out, format!("<< /Length {} >>", c.len()), Some(c.as_bytes()));
        put(&mut out, format!("<< /Type /XObject /Subtype /Image /Width {w} /Height {h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length {} >>", z.len()), Some(&z));
    }
    let x = out.len();
    let _ = write!(out, "xref\n0 {}\n0000000000 65535 f \n", at.len() + 1);
    for a in &at { let _ = writeln!(out, "{a:010} 00000 n "); }
    let _ = write!(out, "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{x}\n%%EOF\n", at.len() + 1);
    Ok(out)
}
