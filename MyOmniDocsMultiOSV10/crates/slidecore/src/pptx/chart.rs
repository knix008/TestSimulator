//! DrawingML charts (c:chartSpace): written with literal data, read from caches or literals.

use super::dml;
use crate::model::*;
use crate::util::{self, attr, child, children, descendant, esc, Node};
use std::fmt::Write;

const PALETTE: [&str; 6] = ["accent1", "accent2", "accent3", "accent4", "accent5", "accent6"];

fn str_lit(values: &[String]) -> String {
    let mut s = format!(r#"<c:strLit><c:ptCount val="{}"/>"#, values.len());
    for (i, v) in values.iter().enumerate() {
        let _ = write!(s, r#"<c:pt idx="{i}"><c:v>{}</c:v></c:pt>"#, esc(v));
    }
    s.push_str("</c:strLit>");
    s
}

fn num_lit(values: &[f64]) -> String {
    let mut s = format!(r#"<c:numLit><c:formatCode>General</c:formatCode><c:ptCount val="{}"/>"#, values.len());
    for (i, v) in values.iter().enumerate() {
        if v.is_finite() {
            let _ = write!(s, r#"<c:pt idx="{i}"><c:v>{}</c:v></c:pt>"#, util::fmt(*v));
        }
    }
    s.push_str("</c:numLit>");
    s
}

fn text_props(size: f64, color: &str) -> String {
    format!(
        r#"<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="{}">{}<a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/></a:defRPr></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>"#,
        (size * 100.0).round() as i64,
        dml::solid(color, None, 1.0)
    )
}

/// The chart part for a chart element.
pub fn write(chart: &Chart, theme: &Theme) -> String {
    let text = crate::themes::text_color(theme);
    let grid = util::mix(&text, &crate::themes::resolve(theme, "bg1").map(|c| c.0).unwrap_or_else(|| "#ffffff".into()), 0.8);
    let kind = chart.kind.as_str();
    let mut s = format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="{}" xmlns:a="{}" xmlns:r="{}"><c:date1904 val="0"/><c:roundedCorners val="0"/><c:chart>"#, super::NS_C, super::NS_A, super::NS_R);
    if chart.title.is_empty() {
        s.push_str(r#"<c:autoTitleDeleted val="1"/>"#);
    } else {
        let _ = write!(
            s,
            r#"<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1600" b="0">{}</a:defRPr></a:pPr><a:r><a:rPr lang="{}" sz="1600" b="0">{}</a:rPr><a:t>{}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>"#,
            dml::solid(&text, None, 1.0),
            if util::has_hangul(&chart.title) { "ko-KR" } else { "en-US" },
            dml::solid(&text, None, 1.0),
            esc(&chart.title)
        );
    }
    s.push_str("<c:plotArea><c:layout/>");
    let grouping = if chart.percent {
        "percentStacked"
    } else if chart.stacked {
        "stacked"
    } else {
        "clustered"
    };
    let pie = matches!(kind, "pie" | "doughnut");
    let (open, close) = match kind {
        "bar" | "column" => (format!(r#"<c:barChart><c:barDir val="{}"/><c:grouping val="{grouping}"/><c:varyColors val="0"/>"#, if kind == "bar" { "bar" } else { "col" }), "</c:barChart>"),
        "line" => (format!(r#"<c:lineChart><c:grouping val="{}"/><c:varyColors val="0"/>"#, if grouping == "clustered" { "standard" } else { grouping }), "</c:lineChart>"),
        "area" => (format!(r#"<c:areaChart><c:grouping val="{}"/><c:varyColors val="0"/>"#, if grouping == "clustered" { "standard" } else { grouping }), "</c:areaChart>"),
        "pie" => (r#"<c:pieChart><c:varyColors val="1"/>"#.to_string(), "</c:pieChart>"),
        "doughnut" => (r#"<c:doughnutChart><c:varyColors val="1"/>"#.to_string(), "</c:doughnutChart>"),
        "scatter" => (r#"<c:scatterChart><c:scatterStyle val="lineMarker"/><c:varyColors val="0"/>"#.to_string(), "</c:scatterChart>"),
        "radar" => (r#"<c:radarChart><c:radarStyle val="marker"/><c:varyColors val="0"/>"#.to_string(), "</c:radarChart>"),
        _ => (format!(r#"<c:barChart><c:barDir val="col"/><c:grouping val="{grouping}"/><c:varyColors val="0"/>"#), "</c:barChart>"),
    };
    s.push_str(&open);
    for (i, ser) in chart.series.iter().enumerate() {
        let scheme = PALETTE[i % 6];
        let c = ser.color.clone().unwrap_or_else(|| theme.colors.slot(scheme).unwrap_or("#4472c4").to_string());
        let _ = write!(s, r#"<c:ser><c:idx val="{i}"/><c:order val="{i}"/><c:tx><c:v>{}</c:v></c:tx>"#, esc(&ser.name));
        match kind {
            "line" | "scatter" | "radar" => {
                let _ = write!(s, r#"<c:spPr><a:ln w="28575" cap="rnd">{}<a:round/></a:ln></c:spPr><c:marker><c:symbol val="{}"/>{}</c:marker>"#, dml::solid(&c, None, 1.0), if kind == "radar" { "none" } else { "circle" }, if kind == "radar" { "" } else { r#"<c:size val="5"/>"# });
            }
            "pie" | "doughnut" => {
                s.push_str(r#"<c:spPr><a:ln w="19050"><a:solidFill><a:schemeClr val="bg1"/></a:solidFill></a:ln></c:spPr>"#);
                for (j, _) in ser.values.iter().enumerate() {
                    let pc = theme.colors.slot(PALETTE[j % 6]).unwrap_or("#4472c4").to_string();
                    let pc = if j >= 6 { util::apply_mods(&pc, &[("lumMod".into(), 60000.0)]).0 } else { pc };
                    let _ = write!(s, r#"<c:dPt><c:idx val="{j}"/><c:bubble3D val="0"/><c:spPr>{}<a:ln w="19050"><a:solidFill><a:schemeClr val="bg1"/></a:solidFill></a:ln></c:spPr></c:dPt>"#, dml::solid(&pc, None, 1.0));
                }
            }
            "area" => {
                let _ = write!(s, r#"<c:spPr>{}<a:ln><a:noFill/></a:ln></c:spPr>"#, dml::solid(&c, None, 0.85));
            }
            _ => {
                let _ = write!(s, r#"<c:spPr>{}<a:ln><a:noFill/></a:ln></c:spPr><c:invertIfNegative val="0"/>"#, dml::solid(&c, None, 1.0));
            }
        }
        if chart.data_labels {
            s.push_str(&data_labels(pie, &text));
        }
        if kind == "scatter" {
            let xs: Vec<f64> = if ser.x_values.is_empty() { (1..=ser.values.len()).map(|v| v as f64).collect() } else { ser.x_values.clone() };
            let _ = write!(s, "<c:xVal>{}</c:xVal><c:yVal>{}</c:yVal><c:smooth val=\"0\"/>", num_lit(&xs), num_lit(&ser.values));
        } else {
            let _ = write!(s, "<c:cat>{}</c:cat><c:val>{}</c:val>", str_lit(&chart.categories), num_lit(&ser.values));
            if kind == "line" {
                s.push_str(r#"<c:smooth val="0"/>"#);
            }
        }
        s.push_str("</c:ser>");
    }
    match kind {
        "bar" | "column" => {
            let overlap = if chart.stacked || chart.percent { r#"<c:overlap val="100"/>"# } else { r#"<c:overlap val="-27"/>"# };
            let _ = write!(s, r#"<c:gapWidth val="{}"/>{overlap}<c:axId val="111111111"/><c:axId val="222222222"/>"#, if chart.stacked { 150 } else { 219 });
        }
        "line" => s.push_str(r#"<c:marker val="1"/><c:axId val="111111111"/><c:axId val="222222222"/>"#),
        "area" | "scatter" | "radar" => s.push_str(r#"<c:axId val="111111111"/><c:axId val="222222222"/>"#),
        "pie" => s.push_str(r#"<c:firstSliceAng val="0"/>"#),
        "doughnut" => s.push_str(r#"<c:firstSliceAng val="0"/><c:holeSize val="55"/>"#),
        _ => s.push_str(r#"<c:gapWidth val="219"/><c:axId val="111111111"/><c:axId val="222222222"/>"#),
    }
    s.push_str(close);
    if !pie {
        let axis_line = format!(r#"<c:spPr><a:noFill/><a:ln w="9525">{}</a:ln></c:spPr>"#, dml::solid(&grid, None, 1.0));
        let gridlines = format!(r#"<c:majorGridlines><c:spPr><a:ln w="9525">{}</a:ln></c:spPr></c:majorGridlines>"#, dml::solid(&grid, None, 1.0));
        let (cat_pos, val_pos) = if kind == "bar" { ("l", "b") } else { ("b", "l") };
        if kind == "scatter" {
            let _ = write!(s, r#"<c:valAx><c:axId val="111111111"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>{axis_line}{}<c:crossAx val="222222222"/><c:crosses val="autoZero"/><c:crossBetween val="midCat"/></c:valAx>"#, text_props(12.0, &text));
        } else {
            let _ = write!(s, r#"<c:catAx><c:axId val="111111111"/><c:scaling><c:orientation val="{}"/></c:scaling><c:delete val="0"/><c:axPos val="{cat_pos}"/><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>{axis_line}{}<c:crossAx val="222222222"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>"#, if kind == "bar" { "maxMin" } else { "minMax" }, text_props(12.0, &text));
        }
        let _ = write!(
            s,
            r#"<c:valAx><c:axId val="222222222"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="{val_pos}"/>{gridlines}<c:numFmt formatCode="{}" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>{}<c:crossAx val="111111111"/><c:crosses val="{}"/><c:crossBetween val="{}"/></c:valAx>"#,
            if chart.percent { "0%" } else { "General" },
            text_props(12.0, &text),
            if kind == "bar" { "max" } else { "autoZero" },
            if matches!(kind, "area" | "scatter") { "midCat" } else { "between" }
        );
    }
    s.push_str("<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr></c:plotArea>");
    if chart.legend != "none" {
        let pos = match chart.legend.as_str() {
            "right" => "r",
            "left" => "l",
            "top" => "t",
            _ => "b",
        };
        let _ = write!(s, r#"<c:legend><c:legendPos val="{pos}"/><c:overlay val="0"/>{}</c:legend>"#, text_props(12.0, &text));
    }
    s.push_str(r#"<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>"#);
    s.push_str(&text_props(12.0, &text));
    s.push_str("</c:chartSpace>");
    s
}

fn data_labels(pie: bool, text: &str) -> String {
    format!(
        r#"<c:dLbls><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>{}<c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/>{}</c:dLbls>"#,
        text_props(11.0, text),
        if pie { "<c:showLeaderLines val=\"1\"/>" } else { "" }
    )
}

// ───────────────────────── reading

fn points(node: Option<Node>) -> Vec<(usize, String)> {
    let Some(node) = node else { return Vec::new() };
    let mut out: Vec<(usize, String)> = node
        .descendants()
        .filter(|n| n.is_element() && n.tag_name().name() == "pt")
        .filter_map(|pt| {
            let idx = attr(pt, "idx")?.parse().ok()?;
            let v = child(pt, "v").and_then(|v| v.text()).unwrap_or("").to_string();
            Some((idx, v))
        })
        .collect();
    out.sort_by_key(|p| p.0);
    // Multi-level categories repeat indexes: keep the first level.
    out.dedup_by_key(|p| p.0);
    out
}

fn count(node: Option<Node>) -> usize {
    node.and_then(|n| descendant(n, "ptCount")).and_then(|c| attr(c, "val")).and_then(|v| v.parse().ok()).unwrap_or(0)
}

fn strings(node: Option<Node>) -> Vec<String> {
    let pts = points(node);
    let n = count(node).max(pts.last().map_or(0, |p| p.0 + 1));
    let mut out = vec![String::new(); n];
    for (i, v) in pts {
        if i < n {
            out[i] = v;
        }
    }
    out
}

fn numbers(node: Option<Node>) -> Vec<f64> {
    let pts = points(node);
    let n = count(node).max(pts.last().map_or(0, |p| p.0 + 1));
    let mut out = vec![0.0; n];
    for (i, v) in pts {
        if i < n {
            out[i] = v.trim().parse().unwrap_or(0.0);
        }
    }
    out
}

/// Reads a chart part; `resolve`: colour of a DrawingML colour node.
pub fn read(xml: &str, resolve: &dyn Fn(Node) -> Option<String>) -> Option<Chart> {
    let doc = util::parse_xml(xml).ok()?;
    let root = doc.root_element();
    let chart_node = child(root, "chart")?;
    let plot = child(chart_node, "plotArea")?;
    let group = plot.children().find(|n| n.is_element() && n.tag_name().name().ends_with("Chart"))?;
    let gname = group.tag_name().name();
    let mut chart = Chart { kind: String::new(), ..Default::default() };
    chart.kind = match gname {
        "barChart" | "bar3DChart" => {
            if child(group, "barDir").and_then(|n| attr(n, "val")) == Some("bar") {
                "bar"
            } else {
                "column"
            }
        }
        "lineChart" | "line3DChart" | "stockChart" => "line",
        "areaChart" | "area3DChart" => "area",
        "pieChart" | "pie3DChart" | "ofPieChart" => "pie",
        "doughnutChart" => "doughnut",
        "scatterChart" | "bubbleChart" => "scatter",
        "radarChart" => "radar",
        _ => "column",
    }
    .into();
    let grouping = child(group, "grouping").and_then(|n| attr(n, "val")).unwrap_or("");
    chart.stacked = grouping == "stacked" || grouping == "percentStacked";
    chart.percent = grouping == "percentStacked";
    if let Some(t) = child(chart_node, "title") {
        chart.title = t.descendants().filter(|n| n.is_element() && n.tag_name().name() == "t").filter_map(|n| n.text()).collect::<Vec<_>>().join("");
        if chart.title.is_empty() {
            chart.title = descendant(t, "v").and_then(|v| v.text()).unwrap_or("").to_string();
        }
    }
    chart.legend = match child(chart_node, "legend").and_then(|l| child(l, "legendPos")).and_then(|p| attr(p, "val")) {
        Some("r") => "right",
        Some("l") => "left",
        Some("t") => "top",
        Some(_) => "bottom",
        None if child(chart_node, "legend").is_some() => "right",
        None => "none",
    }
    .into();
    chart.data_labels = descendant(group, "dLbls").and_then(|d| child(d, "showVal")).and_then(|v| attr(v, "val")).is_some_and(|v| v == "1" || v == "true");
    for ser in children(group, "ser") {
        let name = child(ser, "tx").map(|tx| descendant(tx, "v").and_then(|v| v.text()).unwrap_or("").to_string()).unwrap_or_default();
        let cats = child(ser, "cat").or_else(|| child(ser, "xVal"));
        let vals = child(ser, "val").or_else(|| child(ser, "yVal"));
        let mut s = Series { name, values: numbers(vals), ..Default::default() };
        if chart.kind == "scatter" {
            s.x_values = numbers(child(ser, "xVal"));
        } else if chart.categories.is_empty() {
            chart.categories = strings(cats);
        }
        if !matches!(chart.kind.as_str(), "pie" | "doughnut") {
            if let Some(sp) = child(ser, "spPr") {
                let fill = child(sp, "solidFill").or_else(|| child(sp, "ln").and_then(|l| child(l, "solidFill")));
                s.color = fill.and_then(|f| f.children().find(|n| n.is_element())).and_then(resolve);
            }
        }
        chart.series.push(s);
    }
    if chart.categories.is_empty() && chart.kind != "scatter" {
        let n = chart.series.iter().map(|s| s.values.len()).max().unwrap_or(0);
        chart.categories = (1..=n).map(|i| i.to_string()).collect();
    }
    Some(chart)
}
