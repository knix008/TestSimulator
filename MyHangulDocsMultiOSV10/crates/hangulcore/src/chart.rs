//! Charts: the XML part of a package, and the shapes a chart is drawn with.
use crate::model::*;
use crate::util::esc;
use std::sync::Arc;

pub const PALETTE: [&str; 10] = ["#3b6cf0", "#ee6c4d", "#2a9d8f", "#f4a825", "#8a5cf6", "#e0457b", "#4cb5e8", "#7bb342", "#a0683a", "#6b7a90"];

pub fn from_xml(x: &str) -> Option<Chart> {
    let d = roxmltree::Document::parse(x).ok()?;
    let named = |n: roxmltree::Node, s: &str| n.tag_name().name() == s;
    let plot = d.descendants().find(|n| named(*n, "plotArea"))?;
    let body = plot.children().find(|n| n.tag_name().name().ends_with("Chart"))?;
    let val = |n: roxmltree::Node, s: &str| n.children().find(|c| named(*c, s)).and_then(|c| c.attribute("val")).unwrap_or("").to_string();
    let mut c = Chart { kind: match body.tag_name().name() {
        "barChart" | "bar3DChart" => match (val(body, "barDir").as_str(), val(body, "grouping").contains("tacked")) { ("bar", _) => "hbar", (_, true) => "stacked", _ => "bar" },
        "lineChart" | "line3DChart" => "line",
        "pieChart" | "pie3DChart" | "ofPieChart" => "pie",
        "doughnutChart" => "donut",
        "areaChart" | "area3DChart" => "area",
        "scatterChart" | "bubbleChart" => "scatter",
        "radarChart" => "radar",
        _ => "bar",
    }.into(), ..Default::default() };
    let points = |n: roxmltree::Node| -> Vec<String> {
        n.descendants().filter(|p| named(*p, "pt")).map(|p| p.descendants().find(|v| named(*v, "v")).and_then(|v| v.text()).unwrap_or("").to_string()).collect()
    };
    for s in body.children().filter(|n| named(*n, "ser")) {
        let sub = |t: &str| s.children().find(|n| named(*n, t));
        let name = sub("tx").and_then(|t| t.descendants().find(|v| named(*v, "v"))).and_then(|v| v.text()).unwrap_or("").to_string();
        if let Some(cat) = sub("cat").or(sub("xVal")).filter(|_| c.cats.is_empty()) {
            c.cats = points(cat);
        }
        let v = sub("val").or(sub("yVal")).map(points).unwrap_or_default().iter().map(|v| v.parse().unwrap_or(0.0)).collect();
        c.series.push((name, v));
    }
    if let Some(t) = d.descendants().find(|n| named(*n, "chart")).and_then(|n| n.children().find(|t| named(*t, "title"))) {
        c.title = t.descendants().filter(|n| named(*n, "t")).filter_map(|n| n.text()).collect();
    }
    c.legend = match d.descendants().find(|n| named(*n, "legendPos")).and_then(|n| n.attribute("val")) { Some("b") => "bottom", Some("t") => "top", Some("l") => "left", Some(_) => "right", None => "none" }.into();
    c.labels = d.descendants().any(|n| named(n, "showVal") && n.attribute("val") == Some("1"));
    Some(c)
}

pub fn to_xml(c: &Chart) -> String {
    let list = |tag: &str, v: &[String], num: bool| {
        let pts: String = v.iter().enumerate().map(|(i, s)| format!(r#"<c:pt idx="{i}"><c:v>{}</c:v></c:pt>"#, esc(s))).collect();
        let (a, b) = if num { ("numRef", "numCache") } else { ("strRef", "strCache") };
        let f = if num { "<c:formatCode>General</c:formatCode>" } else { "" };
        format!(r#"<c:{tag}><c:{a}><c:f></c:f><c:{b}>{f}<c:ptCount val="{}"/>{pts}</c:{b}></c:{a}></c:{tag}>"#, v.len())
    };
    let round = c.kind == "pie" || c.kind == "donut";
    let fill = |i: usize| format!(r#"<a:solidFill><a:srgbClr val="{}"/></a:solidFill>"#, color_of(c, i).trim_start_matches('#'));
    let mut ser = String::new();
    for (i, (name, v)) in c.series.iter().enumerate() {
        ser += &format!(r#"<c:ser><c:idx val="{i}"/><c:order val="{i}"/>{}"#, list("tx", &[name.clone()], false));
        ser += &if c.kind == "line" || c.kind == "scatter" { format!(r#"<c:spPr><a:ln w="28575">{}</a:ln></c:spPr>"#, fill(i)) } else if round { String::new() } else { format!("<c:spPr>{}</c:spPr>", fill(i)) };
        if round {
            for k in 0..v.len() {
                ser += &format!(r#"<c:dPt><c:idx val="{k}"/><c:bubble3D val="0"/><c:spPr>{}</c:spPr></c:dPt>"#, fill(k));
            }
        }
        if c.labels {
            ser += r#"<c:dLbls><c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>"#;
        }
        let nums: Vec<String> = v.iter().map(|x| x.to_string()).collect();
        ser += &if c.kind == "scatter" { list("xVal", &c.cats, true) + &list("yVal", &nums, true) } else { list("cat", &c.cats, false) + &list("val", &nums, true) };
        ser += "</c:ser>";
    }
    let ax = r#"<c:axId val="111"/><c:axId val="222"/>"#;
    let body = match c.kind.as_str() {
        "pie" => format!(r#"<c:pieChart><c:varyColors val="1"/>{ser}<c:firstSliceAng val="0"/></c:pieChart>"#),
        "donut" => format!(r#"<c:doughnutChart><c:varyColors val="1"/>{ser}<c:firstSliceAng val="0"/><c:holeSize val="55"/></c:doughnutChart>"#),
        "line" => format!(r#"<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>{ser}<c:marker val="1"/>{ax}</c:lineChart>"#),
        "area" => format!(r#"<c:areaChart><c:grouping val="standard"/><c:varyColors val="0"/>{ser}{ax}</c:areaChart>"#),
        "scatter" => format!(r#"<c:scatterChart><c:scatterStyle val="lineMarker"/><c:varyColors val="0"/>{ser}{ax}</c:scatterChart>"#),
        "radar" => format!(r#"<c:radarChart><c:radarStyle val="marker"/><c:varyColors val="0"/>{ser}{ax}</c:radarChart>"#),
        k => format!(r#"<c:barChart><c:barDir val="{}"/><c:grouping val="{}"/><c:varyColors val="0"/>{ser}<c:gapWidth val="80"/>{}{ax}</c:barChart>"#, if k == "hbar" { "bar" } else { "col" }, if k == "stacked" { "stacked" } else { "clustered" }, if k == "stacked" { r#"<c:overlap val="100"/>"# } else { "" }),
    };
    let axes = if round { String::new() } else {
        let (a, b) = if c.kind == "hbar" { ("l", "b") } else { ("b", "l") };
        let first = if c.kind == "scatter" { "valAx" } else { "catAx" };
        format!(r#"<c:{first}><c:axId val="111"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="{a}"/><c:crossAx val="222"/></c:{first}><c:valAx><c:axId val="222"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="{b}"/><c:majorGridlines/><c:crossAx val="111"/></c:valAx>"#)
    };
    let title = if c.title.is_empty() { r#"<c:autoTitleDeleted val="1"/>"#.into() } else { format!(r#"<c:title><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:rPr lang="ko-KR"/><a:t>{}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>"#, esc(&c.title)) };
    let legend = match c.legend.as_str() { "none" => String::new(), p => format!(r#"<c:legend><c:legendPos val="{}"/><c:overlay val="0"/></c:legend>"#, match p { "bottom" => "b", "top" => "t", "left" => "l", _ => "r" }) };
    format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><c:chart>{title}<c:plotArea><c:layout/>{body}{axes}</c:plotArea>{legend}<c:plotVisOnly val="1"/></c:chart></c:chartSpace>"#)
}

fn color_of(c: &Chart, i: usize) -> String {
    c.colors.get(i).filter(|s| s.starts_with('#')).cloned().unwrap_or_else(|| PALETTE[i % PALETTE.len()].into())
}

/// Round steps for an axis: the step and the end.
fn scale(max: f64, min: f64) -> (f64, f64, f64) {
    let span = (max.max(0.0) - min.min(0.0)).max(1e-9);
    let raw = span / 5.0;
    let p = 10f64.powf(raw.log10().floor());
    let step = [1.0, 2.0, 2.5, 5.0, 10.0].iter().map(|m| m * p).find(|s| *s >= raw * 0.999).unwrap_or(p * 10.0);
    (step, (max.max(0.0) / step).ceil() * step, (min.min(0.0) / step).floor() * step)
}
fn num(v: f64) -> String {
    let s = if (v - v.round()).abs() < 1e-9 { format!("{}", v.round() as i64) } else { format!("{:.1}", v) };
    // Groups of three digits.
    let (sign, body) = s.strip_prefix('-').map_or(("", s.as_str()), |b| ("-", b));
    let (int, frac) = body.split_once('.').map_or((body, None), |(a, b)| (a, Some(b)));
    let mut o = String::new();
    for (i, ch) in int.chars().enumerate() {
        if i > 0 && (int.len() - i) % 3 == 0 {
            o.push(',');
        }
        o.push(ch);
    }
    format!("{sign}{o}{}", frac.map_or(String::new(), |f| format!(".{f}")))
}

struct Draw {
    parts: Vec<Comp>,
    font: (u32, u32),
}
impl Draw {
    fn part(&mut self, x: f64, y: f64, w: f64, h: f64, geom: Geom, fill: Option<u32>, line: Option<(u32, i32)>) -> &mut Comp {
        let (x, y, w, h) = (x as i32, y as i32, (w as i32).max(1), (h as i32).max(1));
        let mut l = DrawLine { color: line.map_or(0, |l| l.0), width: line.map_or(0, |l| l.1), attr: 0, outline: 0 };
        l.set_kind(line.is_some() as u32);
        self.parts.push(Comp {
            x, y, level: 1, ver: 1, ow: w, oh: h, w, h, cx: w / 2, cy: h / 2, trans: [1.0, 0.0, x as f64, 0.0, 1.0, y as f64], mats: vec![(IDENTITY, IDENTITY)],
            line: l, fill: fill.map(Fill::color).unwrap_or_default(), geom, ..Default::default()
        });
        self.parts.last_mut().unwrap()
    }
    fn rect(&mut self, x: f64, y: f64, w: f64, h: f64, color: u32) {
        let (a, b) = ((w as i32).max(1), (h as i32).max(1));
        self.part(x, y, w, h, Geom::Rect { round: 0, pts: [(0, 0), (a, 0), (a, b), (0, b)] }, Some(color), None);
    }
    fn line(&mut self, a: (f64, f64), b: (f64, f64), color: u32, width: i32) {
        let (x, y) = (a.0.min(b.0), a.1.min(b.1));
        let p = |q: (f64, f64)| ((q.0 - x) as i32, (q.1 - y) as i32);
        self.part(x, y, (a.0 - b.0).abs(), (a.1 - b.1).abs(), Geom::Line { a: p(a), b: p(b), attr: 0 }, None, Some((color, width)));
    }
    fn poly(&mut self, pts: &[(f64, f64)], fill: Option<u32>, line: Option<(u32, i32)>) {
        let f = |g: fn(f64, f64) -> f64, k: fn(&(f64, f64)) -> f64| pts.iter().map(k).reduce(g).unwrap_or(0.0);
        let (x0, y0, x1, y1) = (f(f64::min, |p| p.0), f(f64::min, |p| p.1), f(f64::max, |p| p.0), f(f64::max, |p| p.1));
        let v = pts.iter().map(|p| ((p.0 - x0) as i32, (p.1 - y0) as i32)).collect();
        self.part(x0, y0, x1 - x0, y1 - y0, Geom::Polygon(v), fill, line);
    }
    /// align: 1 left, 2 right, 3 centre — kept as paragraph shapes 0..2 of `looks`.
    fn text(&mut self, x: f64, y: f64, w: f64, h: f64, s: &str, big: bool, ps: u16) {
        let cs = if big { self.font.1 } else { self.font.0 };
        let (a, b) = ((w as i32).max(1), (h as i32).max(1));
        let c = self.part(x, y, w, h, Geom::Rect { round: 0, pts: [(0, 0), (a, 0), (a, b), (0, b)] }, None, None);
        c.text = Some(Box::new(TextBox { attr: 1 << 5, paras: vec![Arc::new(Para::with(s, ps, cs))], ..Default::default() }));
    }
}

/// The chart as a group of shapes. Looks for the letters are taken from the document when it has them.
pub fn shapes(c: &Chart, w: i32, h: i32, doc: &Document) -> Comp {
    let find = |f: &dyn Fn(&CharShape) -> bool| doc.info.chars.iter().position(f).unwrap_or(0) as u32;
    let plain = |s: &CharShape| s.color == 0 && s.attr == 0 && s.shade == NO_COLOR;
    let small = find(&|s| plain(s) && (800..=900).contains(&s.size));
    let big = doc.info.chars.iter().position(|s| s.bold() == 1 && s.color == 0 && (1100..=1400).contains(&s.size)).map_or(small, |v| v as u32);
    let align = |a: u32| doc.info.paras.iter().position(|p| p.align() == a && p.left == 0 && p.indent == 0 && p.head() == 0 && p.before == 0).unwrap_or(0) as u16;
    let (left, right, mid) = (align(1), align(2), align(3));
    let mut d = Draw { parts: vec![], font: (small, big) };
    let (wf, hf) = (w as f64, h as f64);
    let grid = rgb(0xD9, 0xDE, 0xE6);
    d.rect(0.0, 0.0, wf, hf, 0xFF_FFFF);
    let mut top = 400.0;
    if !c.title.is_empty() {
        d.text(0.0, 300.0, wf, 1700.0, &c.title, true, mid);
        top = 2200.0;
    }
    let round = c.kind == "pie" || c.kind == "donut";
    let names: Vec<String> = if round { c.cats.clone() } else { c.series.iter().map(|s| s.0.clone()).collect() };
    let (mut x0, mut x1, mut y1) = (400.0, wf - 600.0, hf - 400.0);
    let longest = |v: &[String]| v.iter().map(|s| s.chars().map(|c| if c.is_ascii() { 480.0 } else { 900.0 }).sum::<f64>()).fold(0.0, f64::max);
    let key = |d: &mut Draw, x: f64, y: f64, i: usize| {
        d.rect(x, y + 250.0, 600.0, 600.0, color_from(&color_of(c, i)).unwrap_or(0));
        d.text(x + 700.0, y, longest(&names) + 300.0, 1100.0, &names[i], false, left);
    };
    if c.legend == "right" || c.legend == "left" {
        let lw = longest(&names) + 1200.0;
        x1 -= lw;
        let start = (top + y1) / 2.0 - names.len() as f64 * 650.0;
        (0..names.len()).for_each(|i| key(&mut d, x1 + 300.0, start + i as f64 * 1300.0, i));
    } else if c.legend == "bottom" || c.legend == "top" {
        let each = longest(&names) + 1300.0;
        let total = each * names.len() as f64;
        let y = if c.legend == "top" { top } else { y1 - 1200.0 };
        (0..names.len()).for_each(|i| key(&mut d, (wf - total).max(0.0) / 2.0 + i as f64 * each, y, i));
        if c.legend == "top" { top += 1400.0 } else { y1 -= 1500.0 }
    }
    let col = |i: usize| color_from(&color_of(c, i)).unwrap_or(0);
    if round {
        let v: Vec<f64> = c.series.first().map(|s| s.1.iter().map(|x| x.max(0.0)).collect()).unwrap_or_default();
        let sum: f64 = v.iter().sum::<f64>().max(1e-9);
        let r = ((x1 - x0).min(y1 - top) / 2.0 - 300.0).max(100.0);
        let (cx, cy) = ((x0 + x1) / 2.0, (top + y1) / 2.0);
        let hole = if c.kind == "donut" { r * 0.55 } else { 0.0 };
        let mut a = -std::f64::consts::FRAC_PI_2;
        for (i, x) in v.iter().enumerate() {
            let b = a + x / sum * std::f64::consts::TAU;
            let n = ((b - a) / 0.06).ceil().max(2.0) as usize;
            let arc = |r: f64, back: bool| -> Vec<(f64, f64)> { (0..=n).map(|k| if back { n - k } else { k }).map(|k| { let t = a + (b - a) * k as f64 / n as f64; (cx + r * t.cos(), cy + r * t.sin()) }).collect() };
            let mut p = arc(r, false);
            if hole > 0.0 { p.extend(arc(hole, true)) } else { p.push((cx, cy)) }
            p.push(p[0]);
            d.poly(&p, Some(col(i)), Some((0xFF_FFFF, 56)));
            if c.labels && x / sum > 0.03 {
                let t = (a + b) / 2.0;
                let q = if hole > 0.0 { (r + hole) / 2.0 } else { r * 0.65 };
                d.text(cx + q * t.cos() - 1500.0, cy + q * t.sin() - 550.0, 3000.0, 1100.0, &format!("{}%", (x / sum * 100.0).round()), false, mid);
            }
            a = b;
        }
    } else if c.kind == "radar" {
        let n = c.cats.len().max(3);
        let r = ((x1 - x0).min(y1 - top) / 2.0 - 1300.0).max(100.0);
        let (cx, cy) = ((x0 + x1) / 2.0, (top + y1) / 2.0);
        let max = c.series.iter().flat_map(|s| &s.1).fold(0.0f64, |a, b| a.max(*b)).max(1e-9);
        let at = |i: usize, k: f64| { let t = i as f64 / n as f64 * std::f64::consts::TAU - std::f64::consts::FRAC_PI_2; (cx + r * k * t.cos(), cy + r * k * t.sin()) };
        for g in 1..=4 {
            let p: Vec<_> = (0..=n).map(|i| at(i, g as f64 / 4.0)).collect();
            d.poly(&p, None, Some((grid, 28)));
        }
        for i in 0..n {
            d.line((cx, cy), at(i, 1.0), grid, 28);
            let q = at(i, 1.0 + 900.0 / r);
            d.text(q.0 - 2500.0, q.1 - 550.0, 5000.0, 1100.0, c.cats.get(i).map_or("", |s| s), false, mid);
        }
        for (s, (_, v)) in c.series.iter().enumerate() {
            let p: Vec<_> = (0..=n).map(|i| at(i, v.get(i % n).copied().unwrap_or(0.0) / max)).collect();
            d.poly(&p, None, Some((col(s), 113)));
        }
    } else {
        let stacked = c.kind == "stacked";
        let n = c.cats.len().max(c.series.iter().map(|s| s.1.len()).max().unwrap_or(0)).max(1);
        let all = || c.series.iter().flat_map(|s| s.1.iter().copied());
        let top_v = if stacked { (0..n).map(|i| c.series.iter().map(|s| s.1.get(i).copied().unwrap_or(0.0).max(0.0)).sum::<f64>()).fold(0.0, f64::max) } else { all().fold(0.0, f64::max) };
        let (mut step, mut max, mut min) = scale(top_v, all().fold(0.0, f64::min));
        // Points and lines far from zero show their own stretch.
        let low = all().fold(f64::MAX, f64::min);
        if matches!(&c.kind[..], "scatter" | "line") && low > 0.0 && low < top_v && top_v - low < top_v * 0.3 {
            step = scale(top_v - low, 0.0).0;
            (min, max) = ((low / step - 0.2).floor() * step, (top_v / step + 0.2).ceil() * step);
        }
        let xs: Vec<f64> = if c.kind == "scatter" { c.cats.iter().filter_map(|s| s.trim().parse().ok()).collect() } else { vec![] };
        let by_x = xs.len() == n && n > 1 && xs.iter().any(|x| *x != xs[0]);
        let (sx, mx, nx) = scale(xs.iter().copied().fold(0.0, f64::max), xs.iter().copied().fold(0.0, f64::min));
        let ticks: Vec<f64> = (0..=((max - min) / step).round() as usize).map(|i| min + i as f64 * step).collect();
        let marks: Vec<String> = ticks.iter().map(|t| num(*t)).collect();
        let across = c.kind == "hbar";
        let lw = longest(if across { &c.cats } else { &marks }) + 500.0;
        x0 += lw;
        y1 -= 1400.0;
        top += 300.0;
        let (pw, ph) = (x1 - x0, y1 - top);
        for (t, s) in ticks.iter().zip(&marks) {
            let k = (t - min) / (max - min).max(1e-9);
            if across {
                d.line((x0 + pw * k, top), (x0 + pw * k, y1), grid, 28);
                d.text(x0 + pw * k - 2500.0, y1 + 200.0, 5000.0, 1100.0, s, false, mid);
            } else {
                d.line((x0, y1 - ph * k), (x1, y1 - ph * k), grid, 28);
                d.text(x0 - lw, y1 - ph * k - 550.0, lw - 250.0, 1100.0, s, false, right);
            }
        }
        let zero = (0.0 - min) / (max - min).max(1e-9);
        let slot = if across { ph } else { pw } / n as f64;
        if by_x { for i in 0..=((mx - nx) / sx).round() as usize {
            let (v, q) = (nx + i as f64 * sx, pw * i as f64 * sx / (mx - nx));
            d.line((x0 + q, top), (x0 + q, y1), grid, 28);
            d.text(x0 + q - 2500.0, y1 + 200.0, 5000.0, 1100.0, &num(v), false, mid);
        } }
        for i in 0..if by_x { 0 } else { n } {
            let name = c.cats.get(i).map_or("", |s| s);
            if across {
                d.text(x0 - lw, top + slot * (i as f64 + 0.5) - 550.0, lw - 250.0, 1100.0, name, false, right);
            } else {
                d.text(x0 + slot * i as f64, y1 + 200.0, slot, 1100.0, name, false, mid);
            }
        }
        let groups = if stacked { 1 } else { c.series.len().max(1) };
        let bar = slot * 0.7 / groups as f64;
        let mut base = vec![0.0; n];
        for (s, (_, v)) in c.series.iter().enumerate() {
            let y_of = |x: f64| y1 - ph * (x - min) / (max - min).max(1e-9);
            let pts: Vec<(f64, f64)> = v.iter().enumerate().map(|(i, x)| (if by_x { x0 + pw * (xs[i.min(n - 1)] - nx) / (mx - nx) } else { x0 + slot * (i as f64 + 0.5) }, y_of(*x))).collect();
            match c.kind.as_str() {
                "line" => {
                    pts.windows(2).for_each(|p| d.line(p[0], p[1], col(s), 170));
                    pts.iter().for_each(|p| d.rect(p.0 - 200.0, p.1 - 200.0, 400.0, 400.0, col(s)));
                }
                "scatter" => pts.iter().for_each(|p| d.rect(p.0 - 220.0, p.1 - 220.0, 440.0, 440.0, col(s))),
                "area" if pts.len() > 1 => {
                    let mut p = pts.clone();
                    p.push((pts[pts.len() - 1].0, y_of(0.0)));
                    p.push((pts[0].0, y_of(0.0)));
                    p.push(pts[0]);
                    d.poly(&p, Some(col(s)), None);
                    d.parts.last_mut().unwrap().fill.alpha = 90;
                }
                "hbar" => for (i, x) in v.iter().enumerate() {
                    let y = top + slot * i as f64 + slot * 0.15 + bar * s as f64;
                    let a = x0 + pw * zero;
                    let b = x0 + pw * (x - min) / (max - min).max(1e-9);
                    d.rect(a.min(b), y, (a - b).abs(), bar * 0.94, col(s));
                },
                _ => for (i, x) in v.iter().enumerate() {
                    let xx = x0 + slot * i as f64 + slot * 0.15 + if stacked { 0.0 } else { bar * s as f64 };
                    let from = if stacked { base[i] } else { 0.0 };
                    let (a, b) = (y_of(from), y_of(from + x));
                    base[i] += x;
                    d.rect(xx, a.min(b), bar * if stacked { 1.0 } else { 0.94 }, (a - b).abs(), col(s));
                },
            }
            if c.labels {
                for (i, x) in v.iter().enumerate() {
                    if across {
                        let y = top + slot * i as f64 + slot * 0.15 + bar * (s as f64 + 0.5);
                        d.text(x0 + pw * (x - min) / (max - min).max(1e-9) + 100.0, y - 550.0, 3000.0, 1100.0, &num(*x), false, left);
                    } else if !stacked {
                        let shift = if c.kind == "bar" { slot * 0.15 + bar * (s as f64 + 0.5) } else { slot * 0.5 };
                        d.text(x0 + slot * i as f64 + shift - 1500.0, y_of(*x) - 1200.0, 3000.0, 1100.0, &num(*x), false, mid);
                    }
                }
            }
        }
        if across { d.line((x0 + pw * zero, top), (x0 + pw * zero, y1), 0x808080, 40) } else { d.line((x0, y1 - ph * zero), (x1, y1 - ph * zero), 0x808080, 40) }
    }
    Comp { ow: w, oh: h, w, h, ver: 1, cx: w / 2, cy: h / 2, trans: IDENTITY, mats: vec![(IDENTITY, IDENTITY)], geom: Geom::Group(d.parts), ..Default::default() }
}
