//! Drawing sheets as SVG in paper millimetres: views at their scale, a title block, revisions.
use crate::geom::*;
use crate::model::*;
use crate::seen::{self, Look};
use crate::views::{self, Shape};
use crate::{notes, schedule};
use serde_json::Value;
use std::fmt::Write;

pub const SIZES: &[(&str, f64, f64)] = &[("A0", 1189., 841.), ("A1", 841., 594.), ("A2", 594., 420.), ("A3", 420., 297.), ("A4", 297., 210.)];

/// The lines of a view: {kind: plan|ceiling|elevation|section|draft|callout, …}, with its notes.
pub fn drawing(d: &Doc, v: &Value, over: &Look) -> Vec<Shape> {
    let text = |k: &str| v[k].as_str().unwrap_or("");
    let level = v["level"].as_u64().unwrap_or(0) as Id;
    // The template of the view, unless the view says it itself.
    let own = v.get("look").or_else(|| d.views.iter().find(|t| t["kind"] == "template" && !text("template").is_empty() && t["id"] == v["template"]).map(|t| &t["look"]));
    let look: Look = own.and_then(|l| serde_json::from_value(l.clone()).ok()).unwrap_or_else(|| over.clone());
    let see = seen::seen(d, &look);
    let point = |k: &str| serde_json::from_value::<P2>(v[k].clone()).unwrap_or_default();
    let mut out = match text("kind") {
        "elevation" => views::elevation(&see, text("side")),
        "section" => views::section(&see, point("a"), point("b"), v["depth"].as_f64().unwrap_or(20_000.0)),
        "draft" => vec![],
        "legend" => notes::legend(d, text("of")),
        "camera" => {
            let v3 = |k: &str| serde_json::from_value::<[f64; 3]>(v[k].clone()).ok();
            let limits = serde_json::from_value::<Option<([f64; 3], [f64; 3])>>(v["box"].clone()).ok().flatten();
            views::camera(&see, v3("eye").unwrap_or([-40_000., -40_000., 40_000.]), v3("look").unwrap_or_default(), v["fov"].as_f64().unwrap_or(0.0), limits)
        }
        "ceiling" => views::ceiling(&see, level),
        // Cut where the view, or the project for this level, wants it.
        _ => views::plan_at(&see, level, look.fine, v["cutAt"].as_f64().or_else(|| d.info.get("cutAt").and_then(|c| c[level.to_string()].as_f64())).filter(|z| (50.0..20_000.0).contains(z)).unwrap_or(views::CUT)),
    };
    let plan = !matches!(text("kind"), "ceiling" | "elevation" | "section" | "draft" | "legend" | "camera");
    // Another level drawn faintly below.
    if let (true, Some(l)) = (plan, v["under"].as_u64()) {
        let mut below: Vec<Shape> = views::plan_with(&see, l as Id, false).into_iter().filter(|s| matches!(s.kind, "cut" | "see") && s.cat != "asset").map(|s| Shape { kind: "under", fill: String::new(), text: String::new(), color: "#a9b4c2".into(), ..s }).collect();
        below.append(&mut out);
        out = below;
    }
    if plan {
        out.extend(notes::shapes(&see, "", level));
    }
    if !text("id").is_empty() {
        out.extend(notes::shapes(&see, text("id"), level));
    }
    seen::dress(d, &mut out, &look);
    if let Ok(Some([a, b])) = serde_json::from_value::<Option<[P2; 2]>>(v["crop"].clone()) {
        out = crop(out, a, b);
    }
    out
}

/// What lies inside a rectangle.
pub fn crop(shapes: Vec<Shape>, a: P2, b: P2) -> Vec<Shape> {
    let (lo, hi) = (p2(a.x.min(b.x), a.y.min(b.y)), p2(a.x.max(b.x), a.y.max(b.y)));
    let frame = [lo, p2(hi.x, lo.y), hi, p2(lo.x, hi.y)];
    let mut out = vec![];
    for s in shapes {
        if s.closed {
            let p = clip_convex(&s.pts, &frame);
            if p.len() > 2 {
                out.push(Shape { pts: p, ..s });
            }
        } else if s.kind == "points" {
            out.push(Shape { pts: s.pts.iter().copied().filter(|p| contains(&frame, *p)).collect(), ..s });
        } else if s.pts.len() == 1 {
            if contains(&frame, s.pts[0]) {
                out.push(s);
            }
        } else {
            for w in s.pts.windows(2) {
                // Liang and Barsky's way of cutting a line.
                let (p, d, mut t0, mut t1) = (w[0], w[1] - w[0], 0.0_f64, 1.0_f64);
                let mut inside = true;
                for (k, q) in [(-d.x, p.x - lo.x), (d.x, hi.x - p.x), (-d.y, p.y - lo.y), (d.y, hi.y - p.y)] {
                    if k.abs() < 1e-12 {
                        inside &= q >= 0.0;
                    } else if k < 0.0 {
                        t0 = t0.max(q / k);
                    } else {
                        t1 = t1.min(q / k);
                    }
                }
                if inside && t0 < t1 {
                    out.push(Shape { pts: vec![p + d * t0, p + d * t1], ..s.clone() });
                }
            }
        }
    }
    out
}

fn esc(t: &str) -> String {
    t.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

fn text(s: &mut String, x: f64, y: f64, size: f64, anchor: &str, bold: bool, t: &str) {
    let _ = write!(s, "<text x=\"{x:.2}\" y=\"{y:.2}\" font-size=\"{size}\" text-anchor=\"{anchor}\"{}>{}</text>", if bold { " font-weight=\"700\"" } else { "" }, esc(t));
}

/// Shapes around a middle point on the paper.
fn draw(s: &mut String, shapes: &[Shape], (cx, cy): (f64, f64), scale: f64) {
    let Some((lo, hi)) = bounds(shapes.iter().filter(|s| s.cat != "site" && s.cat != "terrain").flat_map(|s| s.pts.iter().copied())) else { return };
    let mid = lo.lerp(hi, 0.5);
    let to = |p: &P2| (cx + (p.x - mid.x) / scale, cy - (p.y - mid.y) / scale);
    let colour = |c: &str| if c.len() == 7 && c.starts_with('#') && c[1..].chars().all(|c| c.is_ascii_hexdigit()) { c.to_string() } else { String::new() };
    let trace = |h: &Shape| {
        let mut path = String::new();
        for (i, p) in h.pts.iter().enumerate() {
            let (x, y) = to(p);
            let _ = write!(path, "{}{x:.2} {y:.2}", if i == 0 { 'M' } else { 'L' });
        }
        if h.closed {
            path.push('Z');
        }
        path
    };
    // Cut walls run into each other: all their outlines first, all their fillings above.
    let joined = |h: &&Shape| h.kind == "cut" && h.closed && h.cat == "wall" && h.color.is_empty();
    let mut walls: String = shapes.iter().filter(joined).map(trace).collect();
    for h in shapes.iter().filter(|h| h.pts.len() > 1) {
        if h.kind == "points" {
            for p in &h.pts {
                let (x, y) = to(p);
                let _ = write!(s, "<rect x=\"{x:.2}\" y=\"{y:.2}\" width=\".15\" height=\".15\" fill=\"#5b7fa6\"/>");
            }
            continue;
        }
        if h.kind == "image" {
            let ((x, y), w, t) = (to(&h.pts[0].lerp(h.pts[2], 0.5)), h.pts[0].dist(h.pts[1]) / scale, (h.pts[1] - h.pts[0]).unit());
            let hh = h.pts[1].dist(h.pts[2]) / scale;
            if h.text.starts_with("data:image/") {
                let _ = write!(s, "<image href=\"{}\" x=\"{:.2}\" y=\"{:.2}\" width=\"{w:.2}\" height=\"{hh:.2}\" opacity=\".5\" preserveAspectRatio=\"none\" transform=\"rotate({:.2} {x:.2} {y:.2})\"/>", esc(&h.text), x - w / 2.0, y - hh / 2.0, -t.y.atan2(t.x).to_degrees());
            }
            continue;
        }
        if joined(&h) {
            if !walls.is_empty() {
                let _ = write!(s, "<path d=\"{walls}\" fill=\"none\" stroke=\"#111\" stroke-width=\".7\" stroke-linejoin=\"round\"/><path d=\"{walls}\" fill=\"#c9ccd1\" stroke=\"#c9ccd1\" stroke-width=\".06\"/>");
                walls.clear();
            }
            continue;
        }
        let path = trace(h);
        let cut = h.kind == "cut" && h.closed;
        let (width, dash) = match h.kind { "cut" => (0.35, ""), "hidden" => (0.15, "1.5 1"), "axis" => (0.15, "4 1 1 1"), "cloud" => (0.4, ""), "room" => continue, "lot" => (0.4, "5 1.2 .8 1.2 .8 1.2"), "match" => (0.7, "8 1.5 1.5 1.5"), "area" => (0.35, ""), "under" => (0.13, ""), _ => (0.13, "") };
        let ink = Some(colour(&h.color)).filter(|c| !c.is_empty()).unwrap_or_else(|| if h.kind == "cloud" { "#c03030".into() } else { "#111".into() });
        let fill = if cut { "#c9ccd1" } else if h.kind == "swatch" { &colour(&h.color) } else if h.kind == "region" { "#dfe2e6" } else if h.kind == "mask" { "#fff" } else if h.kind == "ink" { &ink } else { "none" };
        let _ = write!(s, "<path d=\"{path}\" fill=\"{fill}\" stroke=\"{}\" stroke-width=\"{width}\"{}/>", if h.kind == "mask" { "none" } else { &ink }, if dash.is_empty() { String::new() } else { format!(" stroke-dasharray=\"{dash}\"") });
    }
    for h in shapes.iter().filter(|h| !h.text.is_empty() && h.kind != "image") {
        let (x, y) = to(&if h.closed { centroid(&h.pts) } else if h.kind == "dim" { h.pts[0].lerp(h.pts[1], 0.5) } else { h.pts[0] });
        match h.kind {
            "words" => text(s, x, y + 1.0, 2.6, "start", false, &h.text),
            "axis" if h.cat == "grid" => {
                let _ = write!(s, "<circle cx=\"{x:.2}\" cy=\"{:.2}\" r=\"4\" fill=\"#fff\" stroke=\"#111\" stroke-width=\".2\"/>", y + 4.0);
                text(s, x, y + 5.1, 3.0, "middle", true, &h.text);
            }
            "axis" => text(s, x, y - 1.0, 2.5, "start", true, &format!("{}  {:+.2}", h.text, h.pts[0].y / 1000.0)),
            "dim" => {
                let (a, b) = (to(&h.pts[0]), to(&h.pts[1]));
                let mut turn = (b.1 - a.1).atan2(b.0 - a.0).to_degrees();
                if turn.abs() > 90.5 {
                    turn += 180.0;
                }
                let _ = write!(s, "<g transform=\"translate({x:.2} {y:.2}) rotate({turn:.1})\">");
                text(s, 0.0, -0.8, 2.2, "middle", false, &h.text);
                *s += "</g>";
                for (px, py) in [a, b] {
                    let _ = write!(s, "<path d=\"M{:.2} {:.2}l1.6 -1.6\" stroke=\"#111\" stroke-width=\".35\"/>", px - 0.8, py + 0.8);
                }
            }
            _ => {
                // A room is named only where the words have room.
                let wide = bounds(h.pts.iter().copied()).map_or(0.0, |(a, b)| (b.x - a.x) / scale);
                if h.kind == "room" && wide < 9.0 {
                    continue;
                }
                let size = if h.kind == "room" { (wide / 9.0).clamp(1.3, 2.4) } else { 2.4 };
                let n = h.text.lines().count() as f64;
                if h.kind == "tag" {
                    // Hangul is as wide as it is high, Latin letters about half of that.
                    let long = h.text.lines().map(|l| l.chars().map(|c| if c.is_ascii() { 0.56 } else { 0.95 }).sum::<f64>()).fold(0.0, f64::max) * size + 2.0;
                    let high = n * size * 1.3 + 1.2;
                    let _ = write!(s, "<rect x=\"{:.2}\" y=\"{:.2}\" width=\"{long:.2}\" height=\"{high:.2}\" rx=\".8\" fill=\"#fff\" stroke=\"#111\" stroke-width=\".18\"/>", x - long / 2.0, y - high / 2.0);
                }
                h.text.lines().enumerate().for_each(|(i, l)| text(s, x, y + (i as f64 - (n - 1.0) / 2.0) * size * 1.3 + size * 0.35, size, "middle", i == 0 && n > 1.0, l));
            }
        }
    }
}

/// A sheet: {number, name, size, places: [{view, x, y, scale}], revisions: [{no, date, text}]}.
pub fn svg(d: &Doc, sheet: &Value, look: &Look) -> Result<String, String> {
    let t = |v: &Value, k: &str| v[k].as_str().unwrap_or("").to_string();
    let (_, w, h) = *SIZES.iter().find(|s| sheet["size"] == s.0).unwrap_or(&SIZES[1]);
    let mut s = format!("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{w}mm\" height=\"{h}mm\" viewBox=\"0 0 {w} {h}\" font-family=\"Segoe UI, Malgun Gothic, Noto Sans KR, sans-serif\" fill=\"#111\"><rect width=\"{w}\" height=\"{h}\" fill=\"#fff\"/>");
    let block = (w * 0.17).clamp(48.0, 120.0);
    let m = 10.0;
    let _ = write!(s, "<path d=\"M{m} {m}H{}V{}H{m}ZM{} {m}V{}\" fill=\"none\" stroke=\"#111\" stroke-width=\".6\"/>", w - m, h - m, w - m - block, h - m);
    let mut scales = vec![];
    for (i, p) in sheet["places"].as_array().into_iter().flatten().enumerate() {
        // A view by its id, or described here.
        let v = p["view"].as_str().map_or_else(|| Some(p["view"].clone()), |id| d.views.iter().find(|v| v["id"] == id).cloned()).ok_or(format!("the view {} is not there", p["view"]))?;
        let (x, y, scale) = (p["x"].as_f64().unwrap_or(w / 3.0), p["y"].as_f64().unwrap_or(h / 2.0), p["scale"].as_f64().unwrap_or(100.0).clamp(1.0, 100_000.0));
        let title = Some(t(&v, "name")).filter(|n| !n.is_empty()).or_else(|| d.level(v["level"].as_u64()? as Id).map(|l| l.name.clone())).unwrap_or_else(|| t(&v, "side"));
        if v["kind"] == "schedule" {
            // A table with columns of the user, or a usual one.
            let (head, rows) = match serde_json::from_value::<crate::tables::Spec>(v["spec"].clone()) {
                Ok(s) if !s.columns.is_empty() => {
                    let g = crate::tables::grid(d, &s)?;
                    (g.columns.iter().map(|c| if c.name.is_empty() { c.id.clone() } else { c.name.clone() }).collect::<Vec<_>>(), g.rows.into_iter().map(|r| r.cells).collect())
                }
                _ => {
                    let tb = schedule::of(d, &t(&v, "cat"));
                    (tb.columns.iter().map(|c| c.to_string()).collect(), tb.rows)
                }
            };
            let cw = 26.0;
            for (r, row) in std::iter::once(head).chain(rows.into_iter().take(60)).enumerate() {
                let yy = y + r as f64 * 4.5;
                let _ = write!(s, "<path d=\"M{x:.2} {:.2}h{:.2}\" stroke=\"#111\" stroke-width=\".13\"/>", yy + 1.4, cw * row.len() as f64);
                row.iter().enumerate().for_each(|(c, v)| text(&mut s, x + cw * c as f64 + 1.0, yy, 2.2, "start", r == 0, &v.chars().take(16).collect::<String>()));
            }
            text(&mut s, x, y - 5.0, 3.2, "start", true, &title);
            continue;
        }
        let shapes = drawing(d, &v, look);
        draw(&mut s, &shapes, (x, y), scale);
        let low = bounds(shapes.iter().flat_map(|s| s.pts.iter().copied())).map_or(0.0, |(a, b)| (b.y - a.y) / scale / 2.0);
        let ty = (y + low + 9.0).min(h - m - 3.0);
        let _ = write!(s, "<circle cx=\"{:.2}\" cy=\"{:.2}\" r=\"3.4\" fill=\"none\" stroke=\"#111\" stroke-width=\".3\"/>", x - 30.0, ty - 1.2);
        text(&mut s, x - 30.0, ty, 3.0, "middle", true, &(i + 1).to_string());
        text(&mut s, x - 24.0, ty, 3.2, "start", true, &format!("{title}   1:{scale:.0}"));
        scales.push(format!("1:{scale:.0}"));
    }
    scales.dedup();
    let (x, r) = (w - m - block + 4.0, w - m);
    let info = |k: &str| d.info.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let fields = [("PROJECT", d.name.clone(), 4.2), ("CLIENT", info("client"), 3.2), ("ADDRESS", info("address"), 3.2), ("DRAWN BY", info("author"), 3.2), ("SCALE", scales.join(", "), 3.2), ("SHEET", t(sheet, "name"), 4.2)];
    let mut y = h - m - 22.0;
    text(&mut s, x, h - m - 5.0, 10.0, "start", true, &t(sheet, "number"));
    for (k, v, size) in fields.iter().rev() {
        let _ = write!(s, "<path d=\"M{:.2} {y:.2}H{r}\" stroke=\"#111\" stroke-width=\".2\"/>", x - 4.0);
        let fit = (block / size * 1.55) as usize;
        text(&mut s, x, y - 3.0, *size, "start", true, &v.chars().take(fit).collect::<String>());
        text(&mut s, x, y - 9.0, 2.0, "start", false, k);
        y -= 13.0;
    }
    text(&mut s, x, m + 7.0, 2.6, "start", true, "REVISIONS");
    for (i, v) in sheet["revisions"].as_array().into_iter().flatten().enumerate() {
        text(&mut s, x, m + 13.0 + i as f64 * 5.0, 2.4, "start", false, &format!("{}  {}  {}", t(v, "no"), t(v, "date"), t(v, "text")).chars().take((block / 1.3) as usize).collect::<String>());
    }
    Ok(s + "</svg>")
}
