//! The text looks of a chart's parts, in the classic chart part.
//!
//! A chart keeps them under `fonts`: `{ all?, title?, legend?, category?, value?, secondary?, labels?,
//! categoryTitle?, valueTitle?, secondaryTitle?: { font?, size?, bold?, italic?, underline?, color? } }`;
//! sizes are points. `all` holds for every part that says nothing of its own.

use crate::model::Chart;
use crate::util::{attr, child, xml_escape, Node};
use serde_json::{json, Map, Value as Json};
use std::fmt::Write;

/// The attributes and the inside of a run's or default run's properties.
fn look(f: &Json) -> (String, String) {
    let mut a = String::new();
    if let Some(n) = f["size"].as_f64() {
        let _ = write!(a, " sz=\"{}\"", (n * 100.0).round().clamp(100.0, 400_000.0));
    }
    for (k, x) in [("bold", "b"), ("italic", "i")] {
        if let Some(on) = f[k].as_bool() {
            let _ = write!(a, " {x}=\"{}\"", u8::from(on));
        }
    }
    if let Some(on) = f["underline"].as_bool() {
        let _ = write!(a, " u=\"{}\"", if on { "sng" } else { "none" });
    }
    let mut x = String::new();
    if let Some(c) = f["color"].as_str() {
        let _ = write!(x, "<a:solidFill><a:srgbClr val=\"{}\"/></a:solidFill>", xml_escape(c.trim_start_matches('#')).to_uppercase());
    }
    if let Some(n) = f["font"].as_str() {
        let n = xml_escape(n);
        let _ = write!(x, "<a:latin typeface=\"{n}\"/><a:ea typeface=\"{n}\"/>");
    }
    (a, x)
}

fn props(f: &Json) -> String {
    let (a, x) = look(f);
    format!("<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr{a}>{x}</a:defRPr></a:pPr><a:endParaRPr lang=\"en-US\"/></a:p></c:txPr>")
}

const PLAIN: &str = "<a:p><a:r><a:t>";

fn title(piece: &str, f: &Json) -> String {
    let (a, x) = look(f);
    piece.replacen(PLAIN, &format!("<a:p><a:pPr><a:defRPr{a}>{x}</a:defRPr></a:pPr><a:r><a:rPr lang=\"en-US\"{a}>{x}</a:rPr><a:t>"), 1)
}

/// Puts the looks into a chart part as `chartx::classic_xml` writes it.
pub(crate) fn dress(xml: String, chart: &Chart) -> String {
    let Some(fonts) = chart.extra.get("fonts").filter(|f| f.as_object().is_some_and(|m| !m.is_empty())) else { return xml };
    let of = |k: &str| fonts.get(k).filter(|f| f.is_object());
    // What is written out of our own JSON stays as it is.
    let (mut head, tail) = match xml.find("<c:extLst>") {
        Some(i) => (xml[..i].to_string(), xml[i..].to_string()),
        None => (xml, String::new()),
    };
    if let Some(f) = of("all") {
        head.push_str(&if head.ends_with("</c:chartSpace>") { String::new() } else { props(f) });
    }
    if let Some(f) = of("labels") {
        let mut out = String::new();
        for (i, piece) in head.split("<c:dLbls>").enumerate() {
            if i > 0 {
                out.push_str("<c:dLbls>");
                let at = if piece.starts_with("<c:numFmt ") { piece.find("/>").map_or(0, |e| e + 2) } else { 0 };
                out.push_str(&piece[..at]);
                out.push_str(&props(f));
                out.push_str(&piece[at..]);
            } else {
                out.push_str(piece);
            }
        }
        head = out;
    }
    if let Some(f) = of("legend") {
        head = head.replacen("</c:legend>", &format!("{}</c:legend>", props(f)), 1);
    }
    // The chart's own title comes before the plot area.
    if let (Some(f), Some(plot)) = (of("title"), head.find("<c:plotArea>")) {
        head = format!("{}{}", title(&head[..plot], f), &head[plot..]);
    }
    let flat = !head.contains("<c:catAx>");
    for tag in ["c:catAx", "c:valAx"] {
        let (open, close) = (format!("<{tag}>"), format!("</{tag}>"));
        let mut out = String::new();
        let mut rest = head.as_str();
        while let Some((a, b)) = rest.find(&open).and_then(|a| rest[a..].find(&close).map(|b| (a, a + b))) {
            let mut piece = rest[a..b].to_string();
            let key = if tag == "c:catAx" || flat && piece.contains("<c:axPos val=\"b\"/>") { "category" } else if piece.contains("<c:crosses val=\"max\"/>") { "secondary" } else { "value" };
            if !piece.contains("<c:delete val=\"1\"/>") {
                if let Some(f) = of(&format!("{key}Title")) {
                    piece = title(&piece, f);
                }
                if let Some(f) = of(key) {
                    piece = piece.replacen("<c:crossAx ", &format!("{}<c:crossAx ", props(f)), 1);
                }
            }
            out.push_str(&rest[..a]);
            out.push_str(&piece);
            rest = &rest[b..];
        }
        out.push_str(rest);
        head = out;
    }
    head + &tail
}

/// The look a text element says (`txPr`, or the rich text of a title).
fn read_look(n: Node) -> Option<Json> {
    let mut m = Map::new();
    for p in n.descendants().filter(|x| matches!(x.tag_name().name(), "defRPr" | "rPr")) {
        if let Some(v) = attr(p, "sz").and_then(|v| v.parse::<f64>().ok()) {
            m.insert("size".into(), json!(v / 100.0));
        }
        for (a, k) in [("b", "bold"), ("i", "italic")] {
            if let Some(v) = attr(p, a) {
                m.insert(k.into(), json!(v == "1" || v == "true"));
            }
        }
        if let Some(v) = attr(p, "u") {
            m.insert("underline".into(), json!(v != "none"));
        }
        if let Some(c) = child(p, "solidFill").and_then(|f| child(f, "srgbClr")).and_then(|c| attr(c, "val")) {
            m.insert("color".into(), json!(format!("#{}", c.to_lowercase())));
        }
        // A name that points into the theme says nothing here.
        if let Some(f) = child(p, "latin").and_then(|f| attr(f, "typeface")).filter(|f| !f.starts_with('+') && !f.is_empty()) {
            m.insert("font".into(), json!(f));
        }
    }
    (!m.is_empty()).then_some(Json::Object(m))
}

/// The looks of a chart part another program wrote.
pub(crate) fn read(root: Node) -> Option<Json> {
    let chart = child(root, "chart")?;
    let mut out = Map::new();
    let mut put = |k: &str, n: Option<Node>| {
        if let Some(f) = n.and_then(read_look) {
            out.insert(k.into(), f);
        }
    };
    put("all", child(root, "txPr"));
    put("title", child(chart, "title"));
    put("legend", child(chart, "legend").and_then(|l| child(l, "txPr")));
    if let Some(plot) = child(chart, "plotArea") {
        put("labels", plot.descendants().find(|n| n.tag_name().name() == "dLbls").and_then(|d| child(d, "txPr")));
        let axes: Vec<Node> = plot.children().filter(|n| matches!(n.tag_name().name(), "catAx" | "dateAx" | "valAx")).collect();
        let flat = axes.iter().all(|a| a.tag_name().name() == "valAx");
        let val = |a: Node, k: &str| child(a, k).and_then(|c| attr(c, "val")).unwrap_or("").to_string();
        for a in axes {
            if val(a, "delete") == "1" {
                continue;
            }
            let key = if a.tag_name().name() != "valAx" || flat && matches!(val(a, "axPos").as_str(), "b" | "t") { "category" } else if val(a, "crosses") == "max" { "secondary" } else { "value" };
            put(key, child(a, "txPr"));
            put(&format!("{key}Title"), child(a, "title"));
        }
    }
    (!out.is_empty()).then_some(Json::Object(out))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn looks_go_round() {
        let fonts = json!({
            "all": { "size": 9.0 }, "title": { "font": "Malgun Gothic", "size": 18.0, "bold": true, "color": "#c00000" }, "legend": { "italic": true },
            "category": { "size": 8.0 }, "value": { "color": "#0070c0" }, "labels": { "bold": true }, "categoryTitle": { "underline": true }, "valueTitle": { "size": 14.0 }
        });
        let mut chart = Chart { id: "c1".into(), kind: "column".into(), title: "Sales".into(), data: "A1:B3".into(), headers: true, legend: "right".into(), w: 400.0, h: 300.0, ..Default::default() };
        chart.extra.insert("fonts".into(), fonts.clone());
        chart.extra.insert("axes".into(), json!({ "category": { "title": "Month" }, "value": { "title": "Won" } }));
        chart.extra.insert("dataLabels".into(), json!({ "value": true, "numFmt": "0.0" }));
        let mut wb = crate::Workbook::new("en");
        for (r, c, t) in [(0, 1, "x"), (1, 0, "a"), (1, 1, "3"), (2, 0, "b"), (2, 1, "4")] {
            wb.set_input(0, r, c, t).unwrap();
        }
        wb.doc.sheet_mut(0).charts.push(chart);
        let bytes = super::super::write(&wb).unwrap();
        let mut zip = crate::util::ZipIn::open(&bytes).unwrap();
        let text = zip.text("xl/charts/chart1.xml").unwrap();
        assert!(text.contains("<c:numFmt formatCode=\"0.0\" sourceLinked=\"0\"/><c:txPr>"), "{text}");
        let xml = crate::util::parse_xml(&text).unwrap();
        assert_eq!(read(xml.root_element()), Some(fonts.clone()));
        let back = super::super::read(&bytes).unwrap();
        assert_eq!(back.doc.sheets[0].charts[0].extra["fonts"], fonts);
    }
}
