//! Office 2016 charts (package charts): histogram, Pareto, box & whisker, waterfall, funnel,
//! treemap, sunburst and region map ⇄ `cx:chartSpace` parts (chartex, content type
//! `application/vnd.ms-office.chartex+xml`). The data sits in `cx:chartData` (string / number
//! dimensions with the embedded workbook formulas, several `cx:lvl` for hierarchies, leaf first);
//! one `cx:series` per data series with its `layoutId` and `cx:layoutPr` (binning, statistics,
//! subtotals, parent label layout, geography). Model reference: Architecture.md § Extension: charts.

use super::chart::{cat_col, cat_strings, cell_text, cells_of_ref, col_letter, n_cats, num_str, val_col, value_of};
use crate::json::*;
use crate::xlsx::Cell;
use crate::xml::{esc, Node};
use serde_json::{json, Map, Value};
use std::fmt::Write as _;

pub const NS_CX: &str = "http://schemas.microsoft.com/office/drawing/2014/chartex";
pub const CT_CHARTEX: &str = "application/vnd.ms-office.chartex+xml";
pub const RT_CHARTEX: &str = "http://schemas.microsoft.com/office/2014/relationships/chartEx";

pub const CT_STYLE: &str = "application/vnd.ms-office.chartstyle+xml";
pub const CT_COLORS: &str = "application/vnd.ms-office.chartcolorstyle+xml";
pub const RT_STYLE: &str = "http://schemas.microsoft.com/office/2011/relationships/chartStyle";
pub const RT_COLORS: &str = "http://schemas.microsoft.com/office/2011/relationships/chartColorStyle";

/// The chart style part PowerPoint requires next to a chartex part (plain style entries).
pub fn style_xml() -> String {
    let names = [
        "axisTitle", "categoryAxis", "chartArea", "dataLabel", "dataLabelCallout", "dataPoint", "dataPoint3D", "dataPointLine", "dataPointMarker", "dataPointWireframe", "dataTable", "downBar", "dropLine", "errorBar", "floor", "gridlineMajor",
        "gridlineMinor", "hiLoLine", "leaderLine", "legend", "plotArea", "plotArea3D", "seriesAxis", "seriesLine", "title", "trendline", "trendlineLabel", "upBar", "valueAxis", "wall",
    ];
    let mut s = String::from("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>
<cs:chartStyle xmlns:cs=\"http://schemas.microsoft.com/office/drawing/2012/chartStyle\" xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" id=\"410\">");
    for n in names {
        let _ = write!(s, "<cs:{n}><cs:lnRef idx=\"0\"/><cs:fillRef idx=\"0\"/><cs:effectRef idx=\"0\"/><cs:fontRef idx=\"minor\"><a:schemeClr val=\"tx1\"/></cs:fontRef></cs:{n}>");
        if n == "dataPointMarker" {
            s.push_str("<cs:dataPointMarkerLayout symbol=\"circle\" size=\"5\"/>");
        }
    }
    s.push_str("</cs:chartStyle>");
    s
}
/// The chart colour style part (theme accents, cycled).
pub fn colors_xml() -> String {
    "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>
<cs:colorStyle xmlns:cs=\"http://schemas.microsoft.com/office/drawing/2012/chartStyle\" xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" meth=\"cycle\" id=\"10\"><a:schemeClr val=\"accent1\"/><a:schemeClr val=\"accent2\"/><a:schemeClr val=\"accent3\"/><a:schemeClr val=\"accent4\"/><a:schemeClr val=\"accent5\"/><a:schemeClr val=\"accent6\"/><cs:variation/><cs:variation><a:lumMod val=\"60000\"/></cs:variation></cs:colorStyle>".to_string()
}

/// Kinds written as chartex.
pub fn is_chartex(kind: &str) -> bool {
    matches!(kind, "histogram" | "pareto" | "boxWhisker" | "waterfall" | "funnel" | "treemap" | "sunburst" | "map")
}
/// The mc:Choice requirement (namespace prefix, uri) a PowerPoint version needs to show the kind.
pub fn requires(kind: &str) -> (&'static str, &'static str) {
    match kind {
        "funnel" => ("cx2", "http://schemas.microsoft.com/office/drawing/2015/10/21/chartex"),
        "map" => ("cx4", "http://schemas.microsoft.com/office/drawing/2016/5/10/chartex"),
        _ => ("cx1", "http://schemas.microsoft.com/office/drawing/2015/9/8/chartex"),
    }
}

type Clr<'a> = &'a dyn Fn(&str) -> String;
fn solid(c: &str, clr: Clr) -> String {
    format!("<a:solidFill>{}</a:solidFill>", clr(c))
}
fn b01(v: bool) -> &'static str {
    if v {
        "1"
    } else {
        "0"
    }
}
fn tx_data(f: &str, v: &str) -> String {
    format!("<cx:tx><cx:txData><cx:f>{}</cx:f><cx:v>{}</cx:v></cx:txData></cx:tx>", esc(f), esc(v))
}
fn rich(text: &str, size_px: Option<f64>, clr_el: Option<String>, bold: bool) -> String {
    let sz = size_px.map(|p| (p * 75.0).round() as i64).unwrap_or(1400);
    let col = clr_el.map(|c| format!("<a:solidFill>{c}</a:solidFill>")).unwrap_or_default();
    format!("<cx:tx><cx:rich><a:bodyPr spcFirstLastPara=\"1\" vertOverflow=\"ellipsis\" wrap=\"square\" lIns=\"0\" tIns=\"0\" rIns=\"0\" bIns=\"0\" anchor=\"ctr\" anchorCtr=\"1\"/><a:lstStyle/><a:p><a:pPr algn=\"ctr\"><a:defRPr sz=\"{sz}\" b=\"{}\">{col}</a:defRPr></a:pPr><a:r><a:rPr lang=\"en-US\" sz=\"{sz}\" b=\"{}\">{col}</a:rPr><a:t>{}</a:t></a:r></a:p></cx:rich></cx:tx>", b01(bold), b01(bold), esc(text))
}

fn str_lvl(items: &[String]) -> String {
    let mut s = format!("<cx:lvl ptCount=\"{}\">", items.len());
    for (i, t) in items.iter().enumerate() {
        let _ = write!(s, "<cx:pt idx=\"{i}\">{}</cx:pt>", esc(t));
    }
    s.push_str("</cx:lvl>");
    s
}
fn num_lvl(items: &[Option<f64>], fmt: &str) -> String {
    let mut s = format!("<cx:lvl ptCount=\"{}\" formatCode=\"{}\">", items.len(), esc(if fmt.is_empty() { "General" } else { fmt }));
    for (i, v) in items.iter().enumerate() {
        if let Some(v) = v {
            let _ = write!(s, "<cx:pt idx=\"{i}\">{}</cx:pt>", num_str(*v));
        }
    }
    s.push_str("</cx:lvl>");
    s
}
fn get_s<'a>(v: &'a Value, path: &[&str]) -> Option<&'a str> {
    let mut c = v;
    for k in path {
        c = c.get(*k)?;
    }
    c.as_str().filter(|s| !s.is_empty())
}
fn get_f(v: &Value, path: &[&str]) -> Option<f64> {
    let mut c = v;
    for k in path {
        c = c.get(*k)?;
    }
    value_of(c).filter(|x| x.is_finite())
}

/// The chartex part of a chart.
pub fn chartex_xml(chart: &Value, color_xml: &dyn Fn(&str) -> String, workbook_rid: Option<&str>) -> String {
    let clr: Clr = color_xml;
    let kind = sd(chart, "kind", "histogram");
    let series = arr(chart, "series");
    let ncat = n_cats(chart);
    let cats = cat_strings(chart);
    let levels = if matches!(kind, "treemap" | "sunburst") { arr(chart, "catLevels").len() } else { 0 };
    let cc = cat_col(chart);
    let last = ncat + 1;
    let y_fmt = get_s(chart, &["axes", "y", "numFmt"]).unwrap_or("General").to_string();
    // data: one cx:data per series (each with the categories and its values)
    let mut data = String::new();
    let used: Vec<usize> = match kind {
        "histogram" | "pareto" | "waterfall" | "funnel" | "treemap" | "sunburst" | "map" => (0..series.len().min(1)).collect(),
        _ => (0..series.len()).collect(),
    };
    for (di, &i) in used.iter().enumerate() {
        let se = &series[i];
        let _ = write!(data, "<cx:data id=\"{di}\">");
        if kind != "histogram" || !cats.iter().all(|c| c.trim().is_empty() || c.trim().parse::<f64>().is_ok()) {
            // categories (the leaf first, then the parents inner → outer)
            let f = format!("Sheet1!${}$2:${}${last}", col_letter(0), col_letter(cc));
            let _ = write!(data, "<cx:strDim type=\"cat\"><cx:f>{}</cx:f>", esc(&f));
            let leaf: Vec<String> = (0..ncat).map(|k| cats.get(k).cloned().unwrap_or_default()).collect();
            data.push_str(&str_lvl(&leaf));
            for l in (0..levels).rev() {
                let lv: Vec<String> = (0..ncat).map(|k| arr(chart, "catLevels").get(l).and_then(|a| a.as_array()).and_then(|a| a.get(k)).map(|v| match v { Value::String(s) => s.clone(), Value::Null => String::new(), o => o.to_string() }).unwrap_or_default()).collect();
                data.push_str(&str_lvl(&lv));
            }
            data.push_str("</cx:strDim>");
        }
        let vc = col_letter(val_col(chart, i));
        let vals: Vec<Option<f64>> = (0..ncat).map(|k| arr(se, "values").get(k).and_then(value_of)).collect();
        let dim = if matches!(kind, "treemap" | "sunburst") { "size" } else { "val" };
        let _ = write!(data, "<cx:numDim type=\"{dim}\"><cx:f>Sheet1!${vc}$2:${vc}${last}</cx:f>{}</cx:numDim></cx:data>", num_lvl(&vals, &y_fmt));
    }
    // series
    let dl = chart_labels(chart);
    let mut ser = String::new();
    let layout = match kind {
        "histogram" | "pareto" => "clusteredColumn",
        "boxWhisker" => "boxWhisker",
        "waterfall" => "waterfall",
        "funnel" => "funnel",
        "treemap" => "treemap",
        "sunburst" => "sunburst",
        _ => "regionMap",
    };
    for (di, &i) in used.iter().enumerate() {
        let se = &series[i];
        let col = col_letter(val_col(chart, i));
        let name = sd(se, "name", "");
        let _ = write!(ser, "<cx:series layoutId=\"{layout}\" uniqueId=\"{{{:08X}-0000-4000-8000-00000000000{}}}\" formatIdx=\"{i}\">", 0x4D53_0000u32 + i as u32, i % 10);
        ser.push_str(&tx_data(&format!("Sheet1!${col}$1"), name));
        let color = s(se, "color").filter(|c| !c.is_empty()).map(|c| c.to_string()).unwrap_or_else(|| format!("theme:accent{}", i % 6 + 1));
        if kind != "map" && !matches!(kind, "treemap" | "sunburst") || s(se, "color").is_some() {
            let _ = write!(ser, "<cx:spPr>{}</cx:spPr>", solid(&color, clr));
        }
        if kind == "map" {
            let m = obj(chart, "map").cloned().unwrap_or(Value::Null);
            let mn = get_s(&m, &["minColor"]).map(|c| clr(c)).unwrap_or_else(|| "<a:sysClr val=\"window\" lastClr=\"FFFFFF\"/>".into());
            let mx = get_s(&m, &["maxColor"]).map(|c| clr(c)).unwrap_or_else(|| clr(&color));
            let _ = write!(ser, "<cx:valueColors><cx:minColor>{mn}</cx:minColor><cx:maxColor>{mx}</cx:maxColor></cx:valueColors><cx:valueColorPositions count=\"2\"/>");
        }
        if let Some(p) = se.get("points").and_then(|p| p.as_object()) {
            let mut keys: Vec<(usize, &Value)> = p.iter().filter_map(|(k, v)| k.parse::<usize>().ok().map(|k| (k, v))).collect();
            keys.sort_by_key(|k| k.0);
            for (k, pv) in keys {
                if let Some(c) = s(pv, "color").filter(|c| !c.is_empty()) {
                    let _ = write!(ser, "<cx:dataPt idx=\"{k}\"><cx:spPr>{}</cx:spPr></cx:dataPt>", solid(c, clr));
                }
            }
        }
        let sdl = merged(&dl, obj(se, "labels"));
        if b(&sdl, "show") {
            let pos = match sd(&sdl, "position", "auto") {
                "ctr" => Some("ctr"),
                "inEnd" => Some("inEnd"),
                "inBase" => Some("inBase"),
                "outEnd" => Some("outEnd"),
                "t" => Some("t"),
                "b" => Some("b"),
                "l" => Some("l"),
                "r" => Some("r"),
                _ => None,
            };
            let _ = write!(ser, "<cx:dataLabels{}>", pos.map(|p| format!(" pos=\"{p}\"")).unwrap_or_default());
            if let Some(f) = s(&sdl, "numFmt").filter(|x| !x.is_empty()) {
                let _ = write!(ser, "<cx:numFmt formatCode=\"{}\" sourceLinked=\"0\"/>", esc(f));
            }
            let _ = write!(ser, "<cx:visibility seriesName=\"{}\" categoryName=\"{}\" value=\"{}\"/>", b01(b(&sdl, "series")), b01(b(&sdl, "category")), b01(sdl.get("value").and_then(|v| v.as_bool()).unwrap_or(true)));
            if let Some(sep) = s(&sdl, "sep").filter(|x| *x != ", ") {
                let _ = write!(ser, "<cx:separator>{}</cx:separator>", esc(sep));
            }
            ser.push_str("</cx:dataLabels>");
        }
        let _ = write!(ser, "<cx:dataId val=\"{di}\"/>");
        // layout properties
        let mut lp = String::new();
        match kind {
            "histogram" | "pareto" => {
                let h = obj(chart, "hist").cloned().unwrap_or(Value::Null);
                let mode = sd(&h, "mode", if kind == "pareto" && !cats.iter().all(|c| c.trim().parse::<f64>().is_ok()) { "category" } else { "auto" });
                if mode == "category" {
                    lp.push_str("<cx:aggregation/>");
                } else {
                    let mut attrs = String::from(" intervalClosed=\"r\"");
                    if let Some(u) = f(&h, "underflow") {
                        let _ = write!(attrs, " underflow=\"{}\"", num_str(u));
                    }
                    if let Some(o) = f(&h, "overflow") {
                        let _ = write!(attrs, " overflow=\"{}\"", num_str(o));
                    }
                    let inner = match mode {
                        "width" => f(&h, "width").map(|w| format!("<cx:binSize val=\"{}\"/>", num_str(w))).unwrap_or_default(),
                        "count" => f(&h, "count").map(|c| format!("<cx:binCount val=\"{}\"/>", c.round() as i64)).unwrap_or_default(),
                        _ => String::new(),
                    };
                    let _ = write!(lp, "<cx:binning{attrs}>{inner}</cx:binning>");
                }
            }
            "boxWhisker" => {
                let bx = obj(chart, "box").cloned().unwrap_or(Value::Null);
                let _ = write!(
                    lp,
                    "<cx:visibility meanLine=\"{}\" meanMarker=\"{}\" nonoutliers=\"{}\" outliers=\"{}\"/><cx:statistics quartileMethod=\"{}\"/>",
                    b01(b(&bx, "meanLine")),
                    b01(bx.get("mean").and_then(|v| v.as_bool()).unwrap_or(true)),
                    b01(b(&bx, "inner")),
                    b01(bx.get("outliers").and_then(|v| v.as_bool()).unwrap_or(true)),
                    if sd(&bx, "quartile", "exclusive") == "inclusive" { "inclusive" } else { "exclusive" }
                );
            }
            "waterfall" => {
                let w = obj(chart, "waterfall").cloned().unwrap_or(Value::Null);
                let _ = write!(lp, "<cx:visibility connectorLines=\"{}\"/>", b01(w.get("connectors").and_then(|v| v.as_bool()).unwrap_or(true)));
                let tot: Vec<i64> = arr(&w, "totals").iter().filter_map(|v| v.as_f64()).map(|v| v as i64).collect();
                if !tot.is_empty() {
                    lp.push_str("<cx:subtotals>");
                    for t in tot {
                        let _ = write!(lp, "<cx:idx val=\"{t}\"/>");
                    }
                    lp.push_str("</cx:subtotals>");
                }
            }
            "treemap" => {
                let v = if sd(chart, "treemapLabels", "banner") == "overlap" { "overlapping" } else { "banner" };
                let _ = write!(lp, "<cx:parentLabelLayout val=\"{v}\"/>");
            }
            "map" => {
                let m = obj(chart, "map").cloned().unwrap_or(Value::Null);
                let lbl = if sd(&m, "labels", "none") == "best" { "bestFitOnly" } else { "none" };
                let lvl = if sd(&m, "region", "auto") == "korea" { "state" } else { "countryRegion" };
                let _ = write!(lp, "<cx:regionLabelLayout val=\"{lbl}\"/><cx:geography projectionType=\"miller\" viewedRegionType=\"{}\" cultureLanguage=\"en-US\" cultureRegion=\"{}\" attribution=\"Powered by Bing\"/>", if lvl == "state" { "dataOnly" } else { "world" }, if lvl == "state" { "KR" } else { "US" });

            }
            _ => {}
        }
        if !lp.is_empty() {
            let _ = write!(ser, "<cx:layoutPr>{lp}</cx:layoutPr>");
        }
        if kind == "pareto" {
            // nothing: the line series follows
        }
        ser.push_str("</cx:series>");
        if kind == "pareto" && di == 0 {
            let _ = write!(ser, "<cx:series layoutId=\"paretoLine\" ownerIdx=\"0\" uniqueId=\"{{4D530100-0000-4000-8000-000000000001}}\" formatIdx=\"1\"><cx:axisId val=\"2\"/></cx:series>");
        }
    }
    // axes
    let axes = obj(chart, "axes").cloned().unwrap_or(Value::Null);
    let mut ax = String::new();
    let has_axes = matches!(kind, "histogram" | "pareto" | "boxWhisker" | "waterfall" | "funnel");
    if has_axes {
        let x = axes.get("x").cloned().unwrap_or(Value::Null);
        let y = axes.get("y").cloned().unwrap_or(Value::Null);
        let gap = f(chart, "gapWidth").unwrap_or(match kind { "histogram" | "pareto" => 0.0, "funnel" => 6.0, _ => 150.0 }) / 100.0;
        let hidden_x = x.get("show").and_then(|v| v.as_bool()) == Some(false);
        let _ = write!(ax, "<cx:axis id=\"0\"{}><cx:catScaling gapWidth=\"{}\"/>", if hidden_x { " hidden=\"1\"" } else { "" }, num_str((gap * 100.0).round() / 100.0));
        if let Some(t) = get_s(&x, &["title"]) {
            let _ = write!(ax, "<cx:title>{}</cx:title>", rich(t, Some(13.0), None, true));
        }
        if b(&x, "majorGrid") {
            ax.push_str("<cx:majorGridlines/>");
        }
        ax.push_str("<cx:tickLabels/>");
        ax.push_str("</cx:axis>");
        if kind != "funnel" {
            let hidden_y = y.get("show").and_then(|v| v.as_bool()) == Some(false);
            let mut sc = String::new();
            if let Some(v) = get_f(&y, &["max"]) {
                let _ = write!(sc, " max=\"{}\"", num_str(v));
            }
            if let Some(v) = get_f(&y, &["min"]) {
                let _ = write!(sc, " min=\"{}\"", num_str(v));
            }
            if let Some(v) = get_f(&y, &["major"]) {
                let _ = write!(sc, " majorUnit=\"{}\"", num_str(v));
            }
            if let Some(v) = get_f(&y, &["minor"]) {
                let _ = write!(sc, " minorUnit=\"{}\"", num_str(v));
            }
            let _ = write!(ax, "<cx:axis id=\"1\"{}><cx:valScaling{sc}/>", if hidden_y { " hidden=\"1\"" } else { "" });
            if let Some(t) = get_s(&y, &["title"]) {
                let _ = write!(ax, "<cx:title>{}</cx:title>", rich(t, Some(13.0), None, true));
            }
            let grid = y.get("majorGrid").and_then(|v| v.as_bool()).unwrap_or(chart.get("gridlines").and_then(|v| v.as_bool()).unwrap_or(true));
            if grid {
                ax.push_str("<cx:majorGridlines/>");
            }
            if b(&y, "minorGrid") {
                ax.push_str("<cx:minorGridlines/>");
            }
            ax.push_str("<cx:tickLabels/>");
            if let Some(fm) = get_s(&y, &["numFmt"]).filter(|f| *f != "General") {
                let _ = write!(ax, "<cx:numFmt formatCode=\"{}\" sourceLinked=\"0\"/>", esc(fm));
            }
            ax.push_str("</cx:axis>");
        }
        if kind == "pareto" {
            ax.push_str("<cx:axis id=\"2\"><cx:valScaling max=\"1\" min=\"0\"/><cx:units unit=\"percentage\"/><cx:tickLabels/></cx:axis>");
        }
    }
    let title = s(chart, "title").unwrap_or("");
    let tf = obj(chart, "titleFont").cloned().unwrap_or(Value::Null);
    let title_xml = if title.is_empty() {
        String::new()
    } else {
        format!("<cx:title pos=\"t\" align=\"ctr\" overlay=\"{}\">{}</cx:title>", b01(b(chart, "titleOverlay")), rich(title, f(&tf, "size"), s(&tf, "color").filter(|c| !c.is_empty()).map(|c| clr(c)), tf.get("b").and_then(|v| v.as_bool()).unwrap_or(true)))
    };
    let legend = sd(chart, "legend", if matches!(kind, "histogram" | "funnel" | "sunburst") { "none" } else { "bottom" });
    let legend_xml = match legend {
        "none" => String::new(),
        l => {
            let (pos, align) = match l {
                "right" => ("r", "ctr"),
                "left" => ("l", "ctr"),
                "top" => ("t", "ctr"),
                "topRight" => ("r", "min"),
                _ => ("b", "ctr"),
            };
            format!("<cx:legend pos=\"{pos}\" align=\"{align}\" overlay=\"{}\"/>", b01(b(chart, "legendOverlay")))
        }
    };
    let ca = obj(chart, "chartArea").cloned().unwrap_or(Value::Null);
    let ca_sp = s(&ca, "fill").filter(|c| !c.is_empty()).map(|c| format!("<cx:spPr>{}</cx:spPr>", solid(c, clr))).unwrap_or_default();
    let pa = obj(chart, "plotArea").cloned().unwrap_or(Value::Null);
    let pa_sp = s(&pa, "fill").filter(|c| !c.is_empty()).map(|c| format!("<cx:plotSurface><cx:spPr>{}</cx:spPr></cx:plotSurface>", solid(c, clr))).unwrap_or_default();
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<cx:chartSpace xmlns:a=\"{}\" xmlns:r=\"{}\" xmlns:cx=\"{NS_CX}\"><cx:chartData>{}{data}</cx:chartData><cx:chart>{title_xml}<cx:plotArea><cx:plotAreaRegion>{pa_sp}{ser}</cx:plotAreaRegion>{ax}</cx:plotArea>{legend_xml}</cx:chart>{ca_sp}</cx:chartSpace>",
        super::NS_A,
        super::NS_R,
        workbook_rid.map(|r| format!("<cx:externalData r:id=\"{r}\" cx:autoUpdate=\"0\"/>")).unwrap_or_default()
    )
}

fn chart_labels(chart: &Value) -> Value {
    let mut dl = json!({ "show": b(chart, "labels"), "value": true, "category": false, "series": false });
    if let Some(o) = obj(chart, "dataLabels").and_then(|o| o.as_object()) {
        for (k, v) in o {
            dl[k] = v.clone();
        }
    }
    dl
}
fn merged(base: &Value, over: Option<&Value>) -> Value {
    let mut o = base.clone();
    if let Some(m) = over.and_then(|x| x.as_object()) {
        for (k, v) in m {
            o[k] = v.clone();
        }
    }
    o
}

// ───────────────────────────────────────────────────────────────────────────── import

fn lvl_strings(l: &Node) -> Vec<String> {
    let n = l.attr_f("ptCount").unwrap_or(0.0) as usize;
    let mut v = vec![String::new(); n.min(100_000)];
    for pt in l.children_named("cx:pt") {
        let i = pt.attr_f("idx").unwrap_or(0.0) as usize;
        if i >= v.len() {
            v.resize(i + 1, String::new());
        }
        v[i] = pt.text();
    }
    v
}
fn dim_levels(d: &Node, grid: Option<&[Vec<Cell>]>) -> Vec<Vec<String>> {
    let lv: Vec<Vec<String>> = d.children_named("cx:lvl").map(lvl_strings).collect();
    if lv.iter().any(|l| !l.is_empty()) {
        return lv;
    }
    // no cache: read the workbook through the formula (columns right → left = leaf first)
    let (Some(f), Some(g)) = (d.child("cx:f").map(|f| f.text()), grid) else { return lv };
    let Some((a, b_)) = super::chart::ref_bounds(&f) else { return lv };
    let mut out = Vec::new();
    for col in (a.0.min(b_.0)..=a.0.max(b_.0)).rev() {
        out.push((a.1.min(b_.1)..=a.1.max(b_.1)).map(|r| g.get(r).and_then(|row| row.get(col)).map(cell_text).unwrap_or_default()).collect());
    }
    let _ = cells_of_ref;
    out
}

/// chartex part → model `chart`.
pub fn chartex_from_xml(root: &Node, color: &dyn Fn(&Node) -> Option<String>, grid: Option<&[Vec<Cell>]>) -> Option<Value> {
    let chart = root.child("cx:chart")?;
    let region = chart.path("cx:plotArea/cx:plotAreaRegion")?;
    let sers: Vec<&Node> = region.children_named("cx:series").collect();
    let main: Vec<&Node> = sers.iter().copied().filter(|s| s.attr("layoutId") != Some("paretoLine")).collect();
    let first = *main.first()?;
    let has_pareto = sers.iter().any(|s| s.attr("layoutId") == Some("paretoLine"));
    let kind = match first.attr("layoutId").unwrap_or("") {
        "clusteredColumn" if has_pareto => "pareto",
        "clusteredColumn" => "histogram",
        "boxWhisker" => "boxWhisker",
        "waterfall" => "waterfall",
        "funnel" => "funnel",
        "treemap" => "treemap",
        "sunburst" => "sunburst",
        "regionMap" => "map",
        _ => return None,
    };
    let datas: Vec<&Node> = root.child("cx:chartData").map(|d| d.children_named("cx:data").collect()).unwrap_or_default();
    let data_of = |s: &Node| -> Option<&Node> {
        let id = s.child("cx:dataId").and_then(|d| d.attr("val")).unwrap_or("0");
        datas.iter().copied().find(|d| d.attr("id") == Some(id))
    };
    let mut out = json!({ "kind": kind, "title": "", "legend": "none" });
    let mut categories: Vec<String> = Vec::new();
    let mut cat_levels: Vec<Vec<String>> = Vec::new();
    let mut series = Vec::new();
    for s in &main {
        let Some(d) = data_of(s) else { continue };
        if categories.is_empty() {
            if let Some(sd_) = d.children_named("cx:strDim").find(|x| x.attr("type") == Some("cat")).or_else(|| d.child("cx:strDim")) {
                let lv = dim_levels(sd_, grid);
                if let Some(leaf) = lv.first() {
                    categories = leaf.clone();
                }
                cat_levels = lv.into_iter().skip(1).collect::<Vec<_>>().into_iter().rev().collect();
            } else if let Some(nd) = d.children_named("cx:numDim").find(|x| x.attr("type") == Some("cat")) {
                categories = dim_levels(nd, grid).into_iter().next().unwrap_or_default();
            }
        }
        let nd = d.children_named("cx:numDim").find(|x| matches!(x.attr("type"), Some("val") | Some("size") | Some("colorVal"))).or_else(|| d.child("cx:numDim"));
        let vals: Vec<Value> = nd.map(|n| dim_levels(n, grid).into_iter().next().unwrap_or_default()).unwrap_or_default().iter().map(|t| t.trim().parse::<f64>().ok().map(|x| json!(x)).unwrap_or(Value::Null)).collect();
        let name = s.path("cx:tx/cx:txData/cx:v").map(|v| v.text()).unwrap_or_default();
        let mut so = Map::new();
        so.insert("name".into(), json!(name));
        so.insert("values".into(), json!(vals));
        if let Some(c) = s.child("cx:spPr").and_then(|sp| sp.child("a:solidFill")).and_then(|f| color(f)) {
            so.insert("color".into(), json!(c));
        }
        let mut pts = Map::new();
        for dp in s.children_named("cx:dataPt") {
            if let (Some(k), Some(c)) = (dp.attr("idx"), dp.child("cx:spPr").and_then(|sp| sp.child("a:solidFill")).and_then(|f| color(f))) {
                pts.insert(k.to_string(), json!({ "color": c }));
            }
        }
        if !pts.is_empty() {
            so.insert("points".into(), Value::Object(pts));
        }
        if let Some(dl) = s.child("cx:dataLabels") {
            let vis = dl.child("cx:visibility");
            let flag = |k: &str, d: bool| vis.and_then(|v| v.attr_bool(k)).unwrap_or(d);
            let mut o = json!({ "show": true, "value": flag("value", true), "category": flag("categoryName", false), "series": flag("seriesName", false) });
            if let Some(p) = dl.attr("pos") {
                o["position"] = json!(p);
            }
            if let Some(f) = dl.child("cx:numFmt").and_then(|n| n.attr("formatCode")) {
                o["numFmt"] = json!(f);
            }
            if let Some(sep) = dl.child("cx:separator") {
                o["sep"] = json!(sep.text());
            }
            if out.get("dataLabels").is_none() {
                out["dataLabels"] = o;
                out["labels"] = json!(true);
            }
        }
        // layout properties
        if let Some(lp) = s.child("cx:layoutPr") {
            match kind {
                "histogram" | "pareto" => {
                    let mut h = Map::new();
                    if lp.child("cx:aggregation").is_some() {
                        h.insert("mode".into(), json!("category"));
                    } else if let Some(bn) = lp.child("cx:binning") {
                        if let Some(w) = bn.child("cx:binSize").and_then(|x| x.attr_f("val")) {
                            h.insert("mode".into(), json!("width"));
                            h.insert("width".into(), json!(w));
                        } else if let Some(c) = bn.child("cx:binCount").and_then(|x| x.attr_f("val")) {
                            h.insert("mode".into(), json!("count"));
                            h.insert("count".into(), json!(c));
                        }
                        if let Some(o) = bn.attr("overflow").and_then(|v| v.parse::<f64>().ok()) {
                            h.insert("overflow".into(), json!(o));
                        }
                        if let Some(u) = bn.attr("underflow").and_then(|v| v.parse::<f64>().ok()) {
                            h.insert("underflow".into(), json!(u));
                        }
                    }
                    if !h.is_empty() {
                        out["hist"] = Value::Object(h);
                    }
                }
                "boxWhisker" if out.get("box").is_none() => {
                    let v = lp.child("cx:visibility");
                    let fl = |k: &str, d: bool| v.and_then(|v| v.attr_bool(k)).unwrap_or(d);
                    out["box"] = json!({
                        "mean": fl("meanMarker", true), "meanLine": fl("meanLine", false), "inner": fl("nonoutliers", false), "outliers": fl("outliers", true),
                        "quartile": lp.child("cx:statistics").and_then(|s| s.attr("quartileMethod")).unwrap_or("exclusive"),
                    });
                }
                "waterfall" => {
                    let totals: Vec<i64> = lp.child("cx:subtotals").map(|t| t.children_named("cx:idx").filter_map(|i| i.attr_f("val")).map(|v| v as i64).collect()).unwrap_or_default();
                    let conn = lp.child("cx:visibility").and_then(|v| v.attr_bool("connectorLines")).unwrap_or(true);
                    out["waterfall"] = json!({ "totals": totals, "connectors": conn });
                }
                "treemap" => {
                    if lp.child("cx:parentLabelLayout").and_then(|p| p.attr("val")) == Some("overlapping") {
                        out["treemapLabels"] = json!("overlap");
                    }
                }
                "map" => {
                    let mut m = Map::new();
                    let lbl = lp.child("cx:regionLabelLayout").and_then(|r| r.attr("val")).unwrap_or("none");
                    m.insert("labels".into(), json!(if lbl == "none" { "none" } else { "best" }));
                    let geo = lp.child("cx:geography");
                    let reg = geo.and_then(|g| g.attr("cultureRegion"));
                    m.insert("region".into(), json!(if reg == Some("KR") && geo.and_then(|g| g.attr("viewedRegionType").or_else(|| g.child("cx:viewedRegionType").and_then(|v| v.attr("val")))).map(|v| v != "world").unwrap_or(false) { "korea" } else { "auto" }));
                    if let Some(vc) = s.child("cx:valueColors").or_else(|| lp.child("cx:valueColors")) {
                        if let Some(c) = vc.child("cx:minColor").and_then(|c| color(c)) {
                            if !c.contains("window") {
                                m.insert("minColor".into(), json!(c));
                            }
                        }
                        if let Some(c) = vc.child("cx:maxColor").and_then(|c| color(c)) {
                            if so.get("color").map(|x| x != &json!(c)).unwrap_or(true) {
                                m.insert("maxColor".into(), json!(c));
                            }
                        }
                    }
                    out["map"] = Value::Object(m);
                }
                _ => {}
            }
        }
        series.push(Value::Object(so));
    }
    let n = series.iter().map(|s| arr(s, "values").len()).max().unwrap_or(0).max(categories.len());
    if categories.is_empty() {
        categories = (1..=n).map(|i| i.to_string()).collect();
    }
    categories.resize(n, String::new());
    out["categories"] = json!(categories);
    if !cat_levels.is_empty() && matches!(kind, "treemap" | "sunburst") {
        for l in cat_levels.iter_mut() {
            l.resize(n, String::new());
        }
        out["catLevels"] = json!(cat_levels);
    }
    out["series"] = json!(series);
    // axes
    let mut axes = Map::new();
    for a in chart.path("cx:plotArea").map(|p| p.children_named("cx:axis").collect::<Vec<_>>()).unwrap_or_default() {
        let id = a.attr("id").unwrap_or("0");
        let mut o = Map::new();
        if a.attr_bool("hidden") == Some(true) {
            o.insert("show".into(), json!(false));
        }
        if let Some(t) = a.child("cx:title") {
            let mut ts = Vec::new();
            t.find_all("a:t", &mut ts);
            o.insert("title".into(), json!(ts.iter().map(|x| x.text()).collect::<String>()));
        }
        o.insert("majorGrid".into(), json!(a.child("cx:majorGridlines").is_some()));
        if a.child("cx:minorGridlines").is_some() {
            o.insert("minorGrid".into(), json!(true));
        }
        if let Some(cs) = a.child("cx:catScaling") {
            if let Some(g) = cs.attr("gapWidth").and_then(|v| v.parse::<f64>().ok()) {
                let def = match kind { "histogram" | "pareto" => 0.0, "funnel" => 6.0, _ => 150.0 };
                if ((g * 100.0) - def).abs() > 0.5 {
                    out["gapWidth"] = json!((g * 100.0).round());
                }
            }
        }
        if let Some(vs) = a.child("cx:valScaling") {
            for (k, attr) in [("max", "max"), ("min", "min"), ("major", "majorUnit"), ("minor", "minorUnit")] {
                if let Some(v) = vs.attr(attr).and_then(|v| v.parse::<f64>().ok()) {
                    o.insert(k.into(), json!(v));
                }
            }
        }
        if let Some(f) = a.child("cx:numFmt").and_then(|n| n.attr("formatCode")) {
            o.insert("numFmt".into(), json!(f));
        }
        match id {
            "0" => {
                axes.insert("x".into(), Value::Object(o));
            }
            "1" => {
                out["gridlines"] = json!(o.get("majorGrid").and_then(|v| v.as_bool()).unwrap_or(false));
                axes.insert("y".into(), Value::Object(o));
            }
            _ => {}
        }
    }
    if !axes.is_empty() {
        out["axes"] = Value::Object(axes);
    }
    if let Some(t) = chart.child("cx:title") {
        let mut ts = Vec::new();
        t.find_all("a:t", &mut ts);
        let mut txt: String = ts.iter().map(|x| x.text()).collect();
        if txt.is_empty() {
            txt = t.path("cx:tx/cx:txData/cx:v").map(|v| v.text()).unwrap_or_default();
        }
        out["title"] = json!(txt);
        if t.attr_bool("overlay") == Some(true) {
            out["titleOverlay"] = json!(true);
        }
        if let Some(d) = t.find("a:defRPr") {
            let mut tf = Map::new();
            if let Some(sz) = d.attr_f("sz") {
                tf.insert("size".into(), json!(((sz / 75.0) * 10.0).round() / 10.0));
            }
            if let Some(c) = d.child("a:solidFill").and_then(|f| color(f)) {
                tf.insert("color".into(), json!(c));
            }
            if let Some(bo) = d.attr_bool("b") {
                tf.insert("b".into(), json!(bo));
            }
            if !tf.is_empty() {
                out["titleFont"] = Value::Object(tf);
            }
        }
    }
    if let Some(l) = chart.child("cx:legend") {
        out["legend"] = json!(match (l.attr("pos"), l.attr("align")) {
            (Some("r"), Some("min")) => "topRight",
            (Some("r"), _) => "right",
            (Some("l"), _) => "left",
            (Some("t"), _) => "top",
            _ => "bottom",
        });
        if l.attr_bool("overlay") == Some(true) {
            out["legendOverlay"] = json!(true);
        }
    }
    if out.get("labels").is_none() {
        out["labels"] = json!(false);
    }
    if let Some(c) = root.child("cx:spPr").and_then(|sp| sp.child("a:solidFill")).and_then(|f| color(f)) {
        out["chartArea"] = json!({ "fill": c });
    }
    if let Some(c) = region.child("cx:plotSurface").and_then(|p| p.child("cx:spPr")).or_else(|| region.child("cx:spPr")).and_then(|sp| sp.child("a:solidFill")).and_then(|f| color(f)) {
        out["plotArea"] = json!({ "fill": c });
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::xml;

    fn clr(c: &str) -> String {
        match c.strip_prefix("theme:") {
            Some(t) => format!("<a:schemeClr val=\"{t}\"/>"),
            None => format!("<a:srgbClr val=\"{}\"/>", c.trim_start_matches('#').to_uppercase()),
        }
    }
    fn col(n: &Node) -> Option<String> {
        let e = n.elements().next()?;
        match e.name.as_str() {
            "a:srgbClr" => Some(format!("#{}", e.attr("val")?.to_lowercase())),
            "a:schemeClr" => Some(format!("theme:{}", e.attr("val")?)),
            _ => None,
        }
    }
    fn rt(c: &Value) -> Value {
        let x = chartex_xml(c, &clr, Some("rId1"));
        let root = xml::parse(x.as_bytes()).unwrap_or_else(|e| panic!("bad xml {e}: {x}"));
        let grid = crate::xlsx::read(&crate::xlsx::write(&super::super::chart::chart_grid(c)).unwrap()).unwrap();
        chartex_from_xml(&root, &col, Some(&grid)).expect("chartex")
    }

    #[test]
    fn chartex_kinds_round_trip() {
        let vals = json!([62, 71, 74, 58, 81, 66]);
        let h = json!({ "kind": "histogram", "title": "Scores", "categories": ["1", "2", "3", "4", "5", "6"], "series": [{ "name": "Score", "values": vals }], "hist": { "mode": "width", "width": 5, "overflow": 80, "underflow": 60 } });
        let r = rt(&h);
        assert_eq!((r["kind"].as_str(), r["title"].as_str()), (Some("histogram"), Some("Scores")));
        assert_eq!(r["series"][0]["values"], json!([62.0, 71.0, 74.0, 58.0, 81.0, 66.0]));
        assert_eq!((r["hist"]["mode"].as_str(), r["hist"]["width"].as_f64(), r["hist"]["overflow"].as_f64(), r["hist"]["underflow"].as_f64()), (Some("width"), Some(5.0), Some(80.0), Some(60.0)));
        let p = json!({ "kind": "pareto", "categories": ["Late", "Damaged", "Late"], "series": [{ "name": "N", "values": [3, 2, 1] }], "hist": { "mode": "category" }, "legend": "top" });
        let r = rt(&p);
        assert_eq!((r["kind"].as_str(), r["hist"]["mode"].as_str(), r["legend"].as_str()), (Some("pareto"), Some("category"), Some("top")));
        assert_eq!(r["categories"], json!(["Late", "Damaged", "Late"]));
        let bx = json!({ "kind": "boxWhisker", "categories": ["A", "A", "B"], "series": [{ "name": "x", "values": [1, 2, 3] }, { "name": "y", "values": [4, 5, 6] }], "box": { "quartile": "inclusive", "mean": false, "meanLine": true, "outliers": false, "inner": true } });
        let r = rt(&bx);
        assert_eq!(arr(&r, "series").len(), 2);
        assert_eq!(r["series"][1]["values"], json!([4.0, 5.0, 6.0]));
        assert_eq!((r["box"]["quartile"].as_str(), r["box"]["mean"].as_bool(), r["box"]["meanLine"].as_bool(), r["box"]["outliers"].as_bool(), r["box"]["inner"].as_bool()), (Some("inclusive"), Some(false), Some(true), Some(false), Some(true)));
        let w = json!({ "kind": "waterfall", "categories": ["Start", "In", "Out", "End"], "series": [{ "name": "Cash", "values": [100, 50, -30, 120], "points": { "2": { "color": "#ff0000" } } }], "waterfall": { "totals": [0, 3], "connectors": false }, "dataLabels": { "show": true, "position": "outEnd" } });
        let r = rt(&w);
        assert_eq!((r["kind"].as_str(), r["waterfall"]["totals"].clone(), r["waterfall"]["connectors"].as_bool()), (Some("waterfall"), json!([0, 3]), Some(false)));
        assert_eq!(r["series"][0]["points"]["2"]["color"], json!("#ff0000"));
        assert_eq!((r["dataLabels"]["show"].as_bool(), r["dataLabels"]["position"].as_str()), (Some(true), Some("outEnd")));
        let f = json!({ "kind": "funnel", "categories": ["a", "b"], "series": [{ "name": "F", "values": [10, 5], "color": "#00aa00" }], "gapWidth": 20 });
        let r = rt(&f);
        assert_eq!((r["kind"].as_str(), r["series"][0]["color"].as_str(), r["gapWidth"].as_f64()), (Some("funnel"), Some("#00aa00"), Some(20.0)));
        for k in ["treemap", "sunburst"] {
            let t = json!({ "kind": k, "catLevels": [["Asia", "Asia", "Europe"], ["East", "South", "West"]], "categories": ["Korea", "India", "France"], "series": [{ "name": "S", "values": [5, 3, 2] }], "treemapLabels": "overlap" });
            let r = rt(&t);
            assert_eq!(r["kind"], json!(k));
            assert_eq!(r["categories"], json!(["Korea", "India", "France"]), "{k} leaf");
            assert_eq!(r["catLevels"], json!([["Asia", "Asia", "Europe"], ["East", "South", "West"]]), "{k} levels");
            assert_eq!(r["series"][0]["values"], json!([5.0, 3.0, 2.0]));
            if k == "treemap" {
                assert_eq!(r["treemapLabels"], json!("overlap"));
            }
        }
        let m = json!({ "kind": "map", "categories": ["Korea", "Japan"], "series": [{ "name": "Users", "values": [5, 3] }], "map": { "labels": "best", "maxColor": "#003366" }, "legend": "right" });
        let r = rt(&m);
        assert_eq!((r["kind"].as_str(), r["map"]["labels"].as_str(), r["map"]["maxColor"].as_str()), (Some("map"), Some("best"), Some("#003366")));
        assert_eq!(r["categories"], json!(["Korea", "Japan"]));
    }

    #[test]
    fn chartex_axes_and_requirements() {
        let c = json!({ "kind": "waterfall", "categories": ["a", "b"], "series": [{ "name": "s", "values": [1, 2] }], "axes": { "x": { "title": "Steps" }, "y": { "title": "Cash", "min": 0, "max": 10, "major": 2, "numFmt": "0.0", "majorGrid": false } } });
        let r = rt(&c);
        assert_eq!((r["axes"]["x"]["title"].as_str(), r["axes"]["y"]["title"].as_str(), r["axes"]["y"]["max"].as_f64(), r["axes"]["y"]["major"].as_f64(), r["axes"]["y"]["numFmt"].as_str()), (Some("Steps"), Some("Cash"), Some(10.0), Some(2.0), Some("0.0")));
        assert_eq!(r["axes"]["y"]["majorGrid"], json!(false));
        assert!(is_chartex("map") && !is_chartex("column"));
        assert_eq!(requires("funnel").0, "cx2");
        assert_eq!(requires("map").0, "cx4");
        assert_eq!(requires("treemap").0, "cx1");
    }
}
