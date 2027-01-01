//! Writes rough HTML previews of every template (run with --ignored) for eyeballing layouts.
use slidecore::model::*;
use slidecore::{geom, templates};
use std::fmt::Write;

fn fill_css(f: &Option<Fill>) -> String {
    match f {
        Some(Fill::Solid { color, alpha, .. }) => format!("fill:{color};fill-opacity:{alpha}"),
        Some(Fill::Gradient { stops, .. }) => format!("fill:{}", stops.first().map(|s| s.color.as_str()).unwrap_or("#888")),
        _ => "fill:none".into(),
    }
}

fn text_html(t: &TextBody) -> String {
    let mut s = String::new();
    for p in &t.paragraphs {
        let ml = p.margin_left;
        let _ = write!(s, "<div style='text-align:{};margin-left:{ml}px;text-indent:{}px;margin-top:{}px;line-height:{}'>", p.align.replace("ctr", "center"), p.indent, p.space_before, p.line_spacing * 1.2);
        if p.bullet.is_some() {
            s.push_str("• ");
        }
        for r in &p.runs {
            let _ = write!(s, "<span style='font-size:{}px;color:{};font-weight:{};font-style:{}'>{}</span>", r.size, r.color, if r.bold { 700 } else { 400 }, if r.italic { "italic" } else { "normal" }, r.text.replace('<', "&lt;").replace('\n', "<br>"));
        }
        s.push_str("</div>");
    }
    let j = match t.v_align.as_str() {
        "middle" => "center",
        "bottom" => "flex-end",
        _ => "flex-start",
    };
    format!("<div xmlns='http://www.w3.org/1999/xhtml' style='display:flex;flex-direction:column;justify-content:{j};height:100%;box-sizing:border-box;padding:{}px {}px {}px {}px;font-family:Malgun Gothic,sans-serif'>{s}</div>", t.insets[1], t.insets[2], t.insets[3], t.insets[0])
}

fn el_svg(e: &El, out: &mut String) {
    let (x, y, w, h) = (e.x, e.y, e.w, e.h);
    let _ = write!(out, "<g transform='translate({x} {y}) rotate({} {} {})'>", e.rot, w / 2.0, h / 2.0);
    match e.kind.as_str() {
        "line" => {
            let l = e.line.clone().unwrap_or_default();
            let _ = write!(out, "<line x1='0' y1='0' x2='{w}' y2='{h}' stroke='{}' stroke-width='{}'/>", l.color, l.width);
        }
        "table" => {
            let t = e.table.as_ref().unwrap();
            let mut cy = 0.0;
            for (ri, row) in t.rows.iter().enumerate() {
                let rh = t.row_heights.get(ri).copied().unwrap_or(30.0);
                let mut cx = 0.0;
                for (ci, c) in row.iter().enumerate() {
                    let cw = t.col_widths.get(ci).copied().unwrap_or(80.0);
                    let bg = if ri == 0 { "#4472c4" } else if ri % 2 == 1 { "#cfd5ea" } else { "#e9ebf5" };
                    let _ = write!(out, "<rect x='{cx}' y='{cy}' width='{cw}' height='{rh}' fill='{bg}' stroke='#fff'/><foreignObject x='{cx}' y='{cy}' width='{cw}' height='{rh}'>{}</foreignObject>", text_html(&c.text));
                    cx += cw;
                }
                cy += rh;
            }
        }
        "chart" => {
            let c = e.chart.as_ref().unwrap();
            let _ = write!(out, "<rect width='{w}' height='{h}' fill='#8881' stroke='#888'/><text x='10' y='24' font-size='16'>{} chart: {} series, {} categories</text>", c.kind, c.series.len(), c.categories.len());
        }
        _ => {
            let shape = e.shape.clone().unwrap_or_else(|| "rect".into());
            let g = geom::preset_or_rect(&shape, w, h, &e.adj.clone().unwrap_or_default());
            let stroke = e.line.as_ref().map(|l| format!("stroke:{};stroke-width:{}", l.color, l.width)).unwrap_or_default();
            let _ = write!(out, "<path d='{}' style='{};{stroke}'/>", g.fill_path(), fill_css(&e.fill));
            if let Some(t) = &e.text {
                let _ = write!(out, "<foreignObject x='0' y='0' width='{w}' height='{h}'>{}</foreignObject>", text_html(t));
            }
        }
    }
    for c in &e.children {
        el_svg(c, out);
    }
    out.push_str("</g>");
}

#[test]
#[ignore]
fn write_template_previews() {
    let dir = std::env::temp_dir().join("slidecore-preview");
    std::fs::create_dir_all(&dir).unwrap();
    for lang in ["ko", "en"] {
        for t in templates::list(lang) {
            let p = templates::build(&t.id, lang).unwrap();
            let mut html = String::from("<html><body style='background:#555;margin:0'>");
            for s in &p.slides {
                let bg = match s.background.as_ref().unwrap_or(&p.theme.background) {
                    Fill::Solid { color, .. } => color.clone(),
                    Fill::Gradient { stops, .. } => stops[0].color.clone(),
                    _ => "#fff".into(),
                };
                let _ = write!(html, "<svg width='480' height='270' viewBox='0 0 {} {}' style='margin:4px;background:{bg}'>", p.width, p.height);
                for e in &s.elements {
                    el_svg(e, &mut html);
                }
                html.push_str("</svg>");
            }
            html.push_str("</body></html>");
            std::fs::write(dir.join(format!("{}-{lang}.html", t.id)), html).unwrap();
        }
    }
}
