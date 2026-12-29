//! What is drawn, as plain strokes, fills, words and pictures: for the screen, for paper and for SVG.
use crate::geom::*;
use crate::model::*;
use crate::modify::leader_parts;
use std::fmt::Write;

#[derive(Clone, Debug, PartialEq)]
pub struct Style {
    pub color: String,
    pub width: f64,
    pub line: String,
}
pub enum Mark {
    Stroke(Vec<Vec<P>>),
    Fill(Vec<Vec<P>>),
    Text(Text),
    Image(P, P, P, String),
    Point(P),
}
pub struct Item {
    pub id: u32,
    pub style: Style,
    pub mark: Mark,
}
pub struct Look {
    /// How far chords may stray from curves.
    pub tol: f64,
    /// Hatches only as their outline, texts and pictures as frames.
    pub draft: bool,
    /// Leaves out what is not printed.
    pub paper: bool,
}

pub fn style(doc: &Doc, e: &Entity, from: Option<&Style>) -> Style {
    let l = doc.layer(if e.layer.is_empty() { "0" } else { &e.layer });
    let pick = |own: Option<String>, lay: Option<String>, up: Option<String>| own.or(if e.layer.is_empty() || e.layer == "0" && up.is_some() { up } else { None }).or(lay);
    Style {
        color: pick(e.pen.color.clone(), l.map(|l| l.color.clone()), from.map(|f| f.color.clone())).unwrap_or_else(|| "#000000".into()),
        width: e.pen.width.or(l.map(|l| l.width)).unwrap_or(0.25),
        line: pick(e.pen.line.clone(), l.map(|l| l.line.clone()), from.map(|f| f.line.clone())).unwrap_or_else(|| "continuous".into()),
    }
}

pub fn items(doc: &Doc, look: &Look) -> Vec<Item> {
    let mut out = vec![];
    for e in &doc.entities {
        let layer = doc.layer(&e.layer);
        let construction = layer.is_some_and(|l| l.construction);
        if !doc.visible(e) || look.paper && layer.is_some_and(|l| !l.print || l.construction) { continue }
        entity(doc, e, look, &Map::ONE, None, e.id, construction, 0, &mut out);
    }
    out
}
#[allow(clippy::too_many_arguments)]
pub fn entity(doc: &Doc, e: &Entity, look: &Look, m: &Map, from: Option<&Style>, id: u32, endless: bool, depth: usize, out: &mut Vec<Item>) {
    let style = style(doc, e, from);
    let solid = Style { line: "continuous".into(), ..style.clone() };
    let mut put = |style: &Style, mark: Mark| out.push(Item { id, style: style.clone(), mark });
    let moved = if *m == Map::ONE { None } else { Some(e.shape.moved(m)) };
    let shape = moved.as_ref().unwrap_or(&e.shape);
    match shape {
        Shape::Point { p } => put(&solid, Mark::Point(*p)),
        Shape::Line { .. } if endless => put(&style, Mark::Stroke(vec![{ let Curve::Line(a, b) = shape.curves()[0] else { return }; let d = (b - a).unit() * 1e6; vec![a - d, b + d] }])),
        Shape::Text(t) if look.draft => put(&solid, Mark::Stroke(vec![ring(&t.corners())])),
        Shape::Text(t) => put(&solid, Mark::Text(t.clone())),
        Shape::Image { p, u, v, data, .. } => { if look.draft { put(&solid, Mark::Stroke(vec![ring(&[*p, *p + *u, *p + *u + *v, *p + *v])])) } else { put(&solid, Mark::Image(*p, *u, *v, data.clone())) } }
        Shape::Solid { points } => put(&solid, Mark::Fill(vec![points.clone()])),
        Shape::Leader { points, text } => {
            let (l, f, t) = leader_parts(points, text, doc);
            put(&style, Mark::Stroke(vec![l]));
            put(&solid, Mark::Fill(vec![f]));
            if let Some(t) = t { put(&solid, Mark::Text(t)) }
        }
        Shape::Dim(d) => {
            let p = d.parts(doc.look(d), doc);
            put(&solid, Mark::Stroke(p.curves.iter().map(|c| c.flat(look.tol)).collect()));
            if !p.filled.is_empty() { put(&solid, Mark::Fill(p.filled)) }
            if let Some(t) = p.text { put(&solid, Mark::Text(t)) }
        }
        Shape::Hatch { pattern, scale, angle, .. } => {
            let loops = shape.flat_loops(look.tol);
            if look.draft { put(&solid, Mark::Stroke(loops.iter().map(|l| ring(l)).collect())); return }
            if pattern == "solid" { put(&solid, Mark::Fill(loops)); return }
            match crate::hatch::fill(&loops, pattern, scale / doc.unit_mm(), *angle) {
                Some(l) => { let (dots, lines): (Vec<_>, Vec<_>) = l.into_iter().partition(|(a, b)| a.dist(*b) < EPS); let r = 0.12 * scale / doc.unit_mm(); if !lines.is_empty() { put(&solid, Mark::Stroke(lines.into_iter().map(|(a, b)| vec![a, b]).collect())) } if !dots.is_empty() { put(&solid, Mark::Fill(dots.into_iter().map(|(a, _)| (0..6).map(|i| a + P::polar(r, f64::from(i) * std::f64::consts::FRAC_PI_3)).collect()).collect())) } }
                None => put(&Style { color: pale(&style.color), ..solid }, Mark::Fill(loops)),
            }
        }
        Shape::Insert { block, .. } => {
            let Some(b) = doc.blocks.get(block).filter(|_| depth < 12) else { return };
            for place in places(shape, b.base) { for i in &b.entities { if doc.layer(&i.layer).is_none_or(|l| l.shown) { entity(doc, i, look, &place, Some(&style), id, false, depth + 1, out) } } }
        }
        s => { let c = s.curves(); if !c.is_empty() { let closed = matches!(s, Shape::Poly { closed: true, .. } | Shape::Circle { .. }); let mut l = flat_chain(&c, look.tol); // A chain that comes back to where it began has lost its last point on the way.
            let back = c[c.len() - 1].end().dist(c[0].start()) < 1e-6 && l.len() > 2; if (closed || back || c[0].closed() || matches!(s, Shape::Fit { closed: true, .. })) && l.len() > 1 { l.push(l[0]) } put(&style, Mark::Stroke(vec![l])) } }
    }
}
fn ring(l: &[P]) -> Vec<P> {
    let mut l = l.to_vec();
    if let Some(f) = l.first().copied() { l.push(f) }
    l
}
/// Half way to white.
fn pale(c: &str) -> String {
    let v = u32::from_str_radix(c.trim_start_matches('#'), 16).unwrap_or(0);
    let h = |s: u32| ((v >> s & 255) + 255) / 2;
    format!("#{:02x}{:02x}{:02x}", h(16), h(8), h(0))
}

fn xml(t: &str) -> String {
    t.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}
/// The drawing as SVG in millimetres; `scale`: units of the drawing for one unit on paper.
/// `area`: what to show, else everything. `mono`: black only.
pub fn svg(doc: &Doc, area: Option<Bounds>, scale: f64, mono: bool, background: Option<&str>) -> String {
    let mm = doc.unit_mm() / scale;
    let b = area.unwrap_or_else(|| { let b = doc.bounds(); if b.empty() { Bounds::of([P(0.0, 0.0), P(100.0, 100.0)]) } else { b.grown(2.0 / mm) } });
    let size = b.size() * mm;
    let mut o = String::new();
    let at = |p: P| P((p.0 - b.min.0) * mm, (b.max.1 - p.1) * mm);
    let n = |v: f64| { let s = format!("{v:.4}"); s.trim_end_matches('0').trim_end_matches('.').to_string() };
    let _ = write!(o, "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{0}mm\" height=\"{1}mm\" viewBox=\"0 0 {0} {1}\" stroke-linecap=\"round\" stroke-linejoin=\"round\">", n(size.0), n(size.1));
    if let Some(c) = background { let _ = write!(o, "<rect width=\"100%\" height=\"100%\" fill=\"{}\"/>", xml(c)); }
    let path = |l: &[Vec<P>], close: bool| { let mut d = String::new(); for r in l { for (i, p) in r.iter().enumerate() { let q = at(*p); let _ = write!(d, "{}{} {}", if i == 0 { 'M' } else { 'L' }, n(q.0), n(q.1)); } if close { d.push('Z') } } d };
    for i in items(doc, &Look { tol: 0.02 / mm, draft: false, paper: true }) {
        let c = if mono { "#000000".to_string() } else { xml(&i.style.color) };
        let w = n(i.style.width.max(0.05));
        match i.mark {
            Mark::Stroke(l) => { let dash: Vec<String> = dashes(&i.style.line).iter().map(|d| n(d.max(0.01))).collect(); let _ = write!(o, "<path d=\"{}\" fill=\"none\" stroke=\"{c}\" stroke-width=\"{w}\"{}/>", path(&l, false), if dash.is_empty() { String::new() } else { format!(" stroke-dasharray=\"{}\"", dash.join(" ")) }); }
            Mark::Fill(l) => { let _ = write!(o, "<path d=\"{}\" fill=\"{c}\" fill-rule=\"evenodd\"/>", path(&l, true)); }
            Mark::Point(p) => {
                let q = at(p);
                let r = doc.point_size / 2.0;
                let d = match doc.point.as_str() { "dot" => format!("M{} {}h0.01", n(q.0), n(q.1)), "circle" => format!("M{0} {1}a{2} {2} 0 1 0 {3} 0a{2} {2} 0 1 0 -{3} 0", n(q.0 - r), n(q.1), n(r), n(2.0 * r)), "square" => format!("M{} {}h{2}v{2}h-{2}z", n(q.0 - r), n(q.1 - r), n(2.0 * r)), "cross" => format!("M{} {}l{2} {2}m-{2} 0l{2} -{2}", n(q.0 - r), n(q.1 - r), n(2.0 * r)), "tick" => format!("M{} {}v-{}", n(q.0), n(q.1), n(r)), _ => format!("M{} {}h{2}M{3} {4}v{2}", n(q.0 - r), n(q.1), n(2.0 * r), n(q.0), n(q.1 - r)) };
                let _ = write!(o, "<path d=\"{d}\" fill=\"none\" stroke=\"{c}\" stroke-width=\"{w}\"/>");
            }
            Mark::Image(p, u, v, data) => { let q = at(p + v); let _ = write!(o, "<image width=\"1\" height=\"1\" preserveAspectRatio=\"none\" transform=\"matrix({} {} {} {} {} {})\" href=\"{}\"/>", n(u.0 * mm), n(-u.1 * mm), n(-v.0 * mm), n(v.1 * mm), n(q.0), n(q.1), xml(&data)); }
            Mark::Text(t) => {
                let q = at(t.p);
                let anchor = match t.along { Along::Left => "start", Along::Center => "middle", Along::Right => "end" };
                // The height of a drawing's letters is that of its capitals.
                let size = t.height * mm / 0.72;
                let _ = write!(o, "<g transform=\"translate({} {}) rotate({}) scale({} 1)\" font-family=\"{}\" font-size=\"{}\" text-anchor=\"{anchor}\" fill=\"{c}\">", n(q.0), n(q.1), n(-t.angle.to_degrees()), n(t.stretch), if t.font.is_empty() { "Segoe UI, Malgun Gothic, Noto Sans KR, sans-serif".into() } else { xml(&t.font) }, n(size));
                for (k, l) in t.lines().iter().enumerate() { let _ = write!(o, "<text y=\"{}\" xml:space=\"preserve\">{}</text>", n(-(t.first() - k as f64 * t.step()) * mm), xml(l)); }
                o.push_str("</g>");
            }
        }
    }
    o.push_str("</svg>");
    o
}
