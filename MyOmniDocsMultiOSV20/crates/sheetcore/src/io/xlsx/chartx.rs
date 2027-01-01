//! xlsx: the extended charts (see crate::chartx).
//!
//! * The classic chart part (c:chartSpace) for every kind it has a form for: percent-stacked groupings, combo charts
//!   with a secondary value axis, stock (high-low-close, open-high-low-close), bubble, filled radar, surfaces
//!   at an angle and from above (the heat map too), trendlines, error bars, data labels, axis options, fills,
//!   markers and smoothing — written and read back.
//! * The newer chart part (cx:chartSpace) for histogram, Pareto, box and whisker, waterfall, funnel, treemap and
//!   sunburst, placed in the drawing as alternate content with a classic chart as the fallback for readers that do
//!   not know the newer part.
//! * Every classic part also carries the chart's own JSON in an extension element, so this program restores a chart
//!   exactly; other readers ignore it.

use super::{abs_ref, Series, NS_A, NS_C, NS_R};
use crate::addr::Rect;
use crate::model::{Chart, Sheet, Styles};
use crate::util::{attr, child, children, parse_xml, xml_escape, Node};
use serde_json::{json, Map, Value as Json};
use std::fmt::Write as _;

const XML_HEAD: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n";
pub(crate) const NS_CX: &str = "http://schemas.microsoft.com/office/drawing/2014/chartex";
pub(crate) const CT_CHARTEX: &str = "application/vnd.ms-office.chartex+xml";
pub(crate) const REL_CHARTEX: &str = "http://schemas.microsoft.com/office/2014/relationships/chartEx";
const NS_MC: &str = "http://schemas.openxmlformats.org/markup-compatibility/2006";
const NS_OMNI: &str = "urn:myomnidocs:xmlns:spreadsheet:1.0";
/// The extension that carries the chart's own JSON.
const EXT_URI: &str = "{7D3F5A21-8C4B-4E6A-9F12-3B5C7E9A1D40}";

/// Whether the chart needs this writer (a newer kind or any extended option).
pub(crate) fn extended(chart: &Chart) -> bool {
    crate::chartx::EXTRA_KINDS.contains(&chart.kind.as_str()) || chart.extra.keys().any(|k| k != "pivotSkip")
}

fn opt<'a>(chart: &'a Chart, k: &str) -> Option<&'a Json> {
    chart.extra.get(k).filter(|v| !v.is_null())
}

fn ser_opt<'a>(chart: &'a Chart, i: usize) -> Option<&'a Map<String, Json>> {
    opt(chart, "seriesOptions").and_then(|a| a.get(i)).and_then(|o| o.as_object())
}

fn s<'a>(o: Option<&'a Json>, k: &str) -> Option<&'a str> {
    o.and_then(|v| v.get(k)).and_then(|v| v.as_str()).filter(|t| !t.is_empty())
}

fn f(o: Option<&Json>, k: &str) -> Option<f64> {
    o.and_then(|v| v.get(k)).and_then(|v| v.as_f64().or_else(|| v.as_str().and_then(|t| t.trim().parse().ok())))
}

fn b(o: Option<&Json>, k: &str) -> bool {
    o.and_then(|v| v.get(k)).and_then(|v| v.as_bool()).unwrap_or(false)
}

fn rgb6(color: &str) -> String {
    let hex = color.trim().trim_start_matches('#');
    let hex = if hex.len() == 3 { hex.chars().flat_map(|c| [c, c]).collect::<String>() } else { hex.chars().take(6).collect() };
    if hex.len() == 6 && hex.chars().all(|c| c.is_ascii_hexdigit()) {
        hex.to_uppercase()
    } else {
        "000000".into()
    }
}

fn num(n: f64) -> String {
    if n.fract() == 0.0 && n.abs() < 1e15 {
        format!("{}", n as i64)
    } else {
        format!("{n}")
    }
}

fn str_cache(items: &[String]) -> String {
    let mut x = format!("<c:strCache><c:ptCount val=\"{}\"/>", items.len());
    for (i, s) in items.iter().enumerate() {
        let _ = write!(x, "<c:pt idx=\"{i}\"><c:v>{}</c:v></c:pt>", xml_escape(s));
    }
    x.push_str("</c:strCache>");
    x
}

fn num_cache(items: &[Option<f64>]) -> String {
    let mut x = format!("<c:numCache><c:formatCode>General</c:formatCode><c:ptCount val=\"{}\"/>", items.len());
    for (i, v) in items.iter().enumerate() {
        if let Some(v) = v {
            let _ = write!(x, "<c:pt idx=\"{i}\"><c:v>{}</c:v></c:pt>", num(*v));
        }
    }
    x.push_str("</c:numCache>");
    x
}

fn rich(text: &str) -> String {
    format!("<c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>{}</a:t></a:r></a:p></c:rich></c:tx>", xml_escape(text))
}

fn title_xml(text: &str) -> String {
    format!("<c:title>{}<c:overlay val=\"0\"/></c:title>", rich(text))
}

fn solid(color: &str) -> String {
    format!("<a:solidFill><a:srgbClr val=\"{}\"/></a:solidFill>", rgb6(color))
}

// ───────────────────────── the classic part

/// What each series draws in the classic part.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
enum Group {
    Bar,
    Line,
    Area,
    Pie,
    Doughnut,
    Scatter,
    Bubble,
    Radar,
    Stock,
    Surface,
}

/// The kind the classic part shows for a kind it has no form for (the fallback of the newer chart part).
fn classic_kind(kind: &str) -> &str {
    match kind {
        "histogram" | "pareto" | "boxWhisker" | "treemap" | "sunburst" => "column",
        "waterfall" => "column",
        "funnel" => "bar",
        "filledMap" => "column",
        "pieOfPie" | "barOfPie" | "pie3D" => "pie",
        "column3D" => "column",
        "bar3D" => "bar",
        "line3D" => "line",
        "area3D" => "area",
        "stockVHLC" => "stockHLC",
        "stockVOHLC" => "stockOHLC",
        k => k,
    }
}

/// The kinds drawn in three dimensions (true 3-D: series one behind the other).
const TRUE_3D: &[&str] = &["column3D", "bar3D", "line3D", "area3D", "pie3D"];

/// The `view3D` element of a true 3-D chart (src/office/chartplus.js has the same defaults).
fn view3d_xml(chart: &Chart) -> String {
    let v = opt(chart, "view3d");
    let pie = chart.kind == "pie3D";
    let rot_x = f(v, "rotX").unwrap_or(if pie { 30.0 } else { 15.0 }).clamp(-90.0, 90.0).round();
    let rot_y = f(v, "rotY").unwrap_or(if pie { 0.0 } else { 20.0 }).round().rem_euclid(360.0);
    let right = b(v, "rightAngle");
    let mut x = format!("<c:view3D><c:rotX val=\"{rot_x}\"/>");
    if let Some(h) = f(v, "height") {
        let _ = write!(x, "<c:hPercent val=\"{}\"/>", h.clamp(5.0, 500.0).round());
    }
    let _ = write!(x, "<c:rotY val=\"{rot_y}\"/>");
    if !pie {
        let _ = write!(x, "<c:depthPercent val=\"{}\"/>", f(v, "depth").unwrap_or(100.0).clamp(20.0, 2000.0).round());
    }
    let _ = write!(x, "<c:rAngAx val=\"{}\"/>", u8::from(right));
    if !right {
        // The file counts the field of view in half degrees.
        let _ = write!(x, "<c:perspective val=\"{}\"/>", (f(v, "perspective").unwrap_or(15.0).clamp(0.0, 120.0) * 2.0).round());
    }
    x.push_str("</c:view3D>");
    x
}

/// The `view3d` of a chart, from the `view3D` element of a file.
fn view3d_of(root: Node, pie: bool) -> Option<Json> {
    let view = root.descendants().find(|n| n.tag_name().name() == "view3D")?;
    let num = |k: &str| val_of(view, k).and_then(|v| v.parse::<f64>().ok());
    let mut m = Map::new();
    let (dx, dy) = if pie { (30.0, 0.0) } else { (15.0, 20.0) };
    if let Some(v) = num("rotX").filter(|v| *v != dx) {
        m.insert("rotX".into(), json!(v));
    }
    if let Some(v) = num("rotY").filter(|v| *v != dy) {
        m.insert("rotY".into(), json!(v));
    }
    if let Some(v) = num("depthPercent").filter(|v| *v != 100.0) {
        m.insert("depth".into(), json!(v));
    }
    if let Some(v) = num("hPercent") {
        m.insert("height".into(), json!(v));
    }
    if val_of(view, "rAngAx").is_some_and(|v| v == "1" || v == "true") {
        m.insert("rightAngle".into(), json!(true));
    } else if let Some(v) = num("perspective").map(|v| v / 2.0).filter(|v| *v != 15.0) {
        m.insert("perspective".into(), json!(v));
    }
    (!m.is_empty()).then_some(Json::Object(m))
}

fn group_of(kind: &str, ser_type: Option<&str>) -> Group {
    match ser_type {
        Some("line") => return Group::Line,
        Some("area") => return Group::Area,
        Some("column") => return Group::Bar,
        _ => {}
    }
    match kind {
        k if k.starts_with("line") => Group::Line,
        k if k.starts_with("area") => Group::Area,
        "pie" | "pieExploded" => Group::Pie,
        "doughnut" => Group::Doughnut,
        "scatter" => Group::Scatter,
        "bubble" => Group::Bubble,
        "radar" | "radarFilled" => Group::Radar,
        "stockHLC" | "stockOHLC" => Group::Stock,
        "heatmap" | "surface" | "surfaceWire" | "contour" | "contourWire" => Group::Surface,
        _ => Group::Bar,
    }
}

fn label_pos(group: Group, stacked: bool, pos: &str) -> Option<&'static str> {
    match (group, pos) {
        (Group::Area | Group::Doughnut | Group::Radar | Group::Surface, _) => None,
        (_, "center") => Some("ctr"),
        (Group::Bar, "inside") => Some("inEnd"),
        (Group::Bar, "below") => Some("inBase"),
        (Group::Bar, "outside" | "above") if !stacked => Some("outEnd"),
        (Group::Pie, "inside") => Some("inEnd"),
        (Group::Pie, "outside" | "above") => Some("outEnd"),
        (Group::Line | Group::Scatter | Group::Stock | Group::Bubble, "above" | "outside") => Some("t"),
        (Group::Line | Group::Scatter | Group::Stock | Group::Bubble, "below") => Some("b"),
        (Group::Line | Group::Scatter | Group::Stock | Group::Bubble, "inside") => Some("r"),
        _ => None,
    }
}

fn dlbls(chart: &Chart, group: Group, stacked: bool) -> String {
    let Some(d) = opt(chart, "dataLabels") else { return String::new() };
    if d.as_bool() == Some(false) {
        return String::new();
    }
    let o = d.is_object().then_some(d);
    let any = o.is_some_and(|o| ["value", "category", "series", "percent"].iter().any(|k| b(Some(o), k)));
    let val = if o.is_none() || !any { true } else { b(o, "value") };
    let mut x = String::from("<c:dLbls>");
    if let Some(code) = s(o, "numFmt") {
        let _ = write!(x, "<c:numFmt formatCode=\"{}\" sourceLinked=\"0\"/>", xml_escape(code));
    }
    if let Some(p) = s(o, "position").and_then(|p| label_pos(group, stacked, p)) {
        let _ = write!(x, "<c:dLblPos val=\"{p}\"/>");
    }
    let bit = |v: bool| if v { "1" } else { "0" };
    let _ = write!(
        x,
        "<c:showLegendKey val=\"0\"/><c:showVal val=\"{}\"/><c:showCatName val=\"{}\"/><c:showSerName val=\"{}\"/><c:showPercent val=\"{}\"/><c:showBubbleSize val=\"0\"/></c:dLbls>",
        bit(val),
        bit(b(o, "category")),
        bit(b(o, "series")),
        bit(b(o, "percent") && matches!(group, Group::Pie | Group::Doughnut))
    );
    x
}

fn trendline(o: Option<&Map<String, Json>>) -> String {
    let Some(t) = o.and_then(|o| o.get("trendline")).filter(|t| t.get("type").and_then(|v| v.as_str()).is_some_and(|v| !v.is_empty())) else { return String::new() };
    let t = Some(t);
    let ty = match s(t, "type").unwrap_or("linear") {
        "exponential" => "exp",
        "logarithmic" => "log",
        "polynomial" => "poly",
        "power" => "power",
        "movingAverage" => "movingAvg",
        _ => "linear",
    };
    let mut x = String::from("<c:trendline>");
    if let Some(n) = s(t, "name") {
        let _ = write!(x, "<c:name>{}</c:name>", xml_escape(n));
    }
    let _ = write!(x, "<c:trendlineType val=\"{ty}\"/>");
    if ty == "poly" {
        let _ = write!(x, "<c:order val=\"{}\"/>", f(t, "order").unwrap_or(2.0).clamp(2.0, 6.0) as u32);
    }
    if ty == "movingAvg" {
        let _ = write!(x, "<c:period val=\"{}\"/>", f(t, "period").unwrap_or(2.0).clamp(2.0, 255.0) as u32);
    }
    if let Some(v) = f(t, "forward").filter(|v| *v > 0.0) {
        let _ = write!(x, "<c:forward val=\"{}\"/>", num(v));
    }
    if let Some(v) = f(t, "backward").filter(|v| *v > 0.0) {
        let _ = write!(x, "<c:backward val=\"{}\"/>", num(v));
    }
    let bit = |v: bool| if v { "1" } else { "0" };
    let _ = write!(x, "<c:dispRSqr val=\"{}\"/><c:dispEq val=\"{}\"/></c:trendline>", bit(b(t, "showR2")), bit(b(t, "showEquation")));
    x
}

/// Values of a custom error bar: a range reference or a list of numbers.
fn err_values(spec: &str, sheet_name: &str) -> String {
    if let Some((away, r)) = crate::chartx::split_ref(spec) {
        return format!("<c:numRef><c:f>{}</c:f></c:numRef>", xml_escape(&abs_ref(away.as_deref().unwrap_or(sheet_name), &r)));
    }
    let vals: Vec<f64> = spec.split([',', ';']).filter_map(|t| t.trim().parse().ok()).collect();
    let mut x = format!("<c:numLit><c:formatCode>General</c:formatCode><c:ptCount val=\"{}\"/>", vals.len());
    for (i, v) in vals.iter().enumerate() {
        let _ = write!(x, "<c:pt idx=\"{i}\"><c:v>{}</c:v></c:pt>", num(*v));
    }
    x.push_str("</c:numLit>");
    x
}

fn err_bars(o: Option<&Map<String, Json>>, group: Group, sheet_name: &str) -> String {
    let Some(e) = o.and_then(|o| o.get("errorBars")).filter(|t| t.get("type").and_then(|v| v.as_str()).is_some_and(|v| !v.is_empty())) else { return String::new() };
    let e = Some(e);
    let vt = match s(e, "type").unwrap_or("fixed") {
        "percent" => "percentage",
        "stdDev" => "stdDev",
        "stdErr" => "stdErr",
        "custom" => "cust",
        _ => "fixedVal",
    };
    let dir = match s(e, "direction") {
        Some("plus") => "plus",
        Some("minus") => "minus",
        _ => "both",
    };
    let mut x = String::from("<c:errBars>");
    if matches!(group, Group::Scatter | Group::Bubble) {
        x.push_str("<c:errDir val=\"y\"/>");
    }
    let _ = write!(x, "<c:errBarType val=\"{dir}\"/><c:errValType val=\"{vt}\"/><c:noEndCap val=\"0\"/>");
    if vt == "cust" {
        let _ = write!(x, "<c:plus>{}</c:plus><c:minus>{}</c:minus>", err_values(s(e, "plus").unwrap_or("0"), sheet_name), err_values(s(e, "minus").unwrap_or("0"), sheet_name));
    } else if vt != "stdErr" {
        let def = match vt {
            "percentage" => 5.0,
            _ => 1.0,
        };
        let _ = write!(x, "<c:val val=\"{}\"/>", num(f(e, "value").unwrap_or(def)));
    }
    x.push_str("</c:errBars>");
    x
}

fn cat_xml(s: &Series, sheet_name: &str, tag: &str) -> String {
    match s.cat_f(sheet_name) {
        Some(r) => {
            let fr = xml_escape(&r);
            match &s.cat_nums {
                Some(nums) if !nums.is_empty() && nums.iter().all(|n| n.is_some()) => format!("<{tag}><c:numRef><c:f>{fr}</c:f>{}</c:numRef></{tag}>", num_cache(nums)),
                _ => format!("<{tag}><c:strRef><c:f>{fr}</c:f>{}</c:strRef></{tag}>", str_cache(&s.cats)),
            }
        }
        None => {
            let mut x = format!("<{tag}><c:strLit><c:ptCount val=\"{}\"/>", s.cats.len());
            for (k, c) in s.cats.iter().enumerate() {
                let _ = write!(x, "<c:pt idx=\"{k}\"><c:v>{}</c:v></c:pt>", xml_escape(c));
            }
            let _ = write!(x, "</c:strLit></{tag}>");
            x
        }
    }
}

pub(super) fn val_xml(s: &Series, sheet_name: &str, tag: &str) -> String {
    let cache = num_cache(&s.vals);
    if s.literal {
        return format!("<{tag}>{}</{tag}>", cache.replace("c:numCache>", "c:numLit>"));
    }
    format!("<{tag}><c:numRef><c:f>{}</c:f>{cache}</c:numRef></{tag}>", xml_escape(&s.val_f(sheet_name)))
}

fn tx_xml(s: &Series, sheet_name: &str) -> String {
    match s.name_f(sheet_name) {
        Some(r) => format!("<c:tx><c:strRef><c:f>{}</c:f>{}</c:strRef></c:tx>", xml_escape(&r), str_cache(std::slice::from_ref(&s.name))),
        None => format!("<c:tx><c:v>{}</c:v></c:tx>", xml_escape(&s.name)),
    }
}

/// How the line of a series is broken.
fn dash(o: Option<&Json>) -> String {
    let d = match s(o, "dash") {
        Some("dash") => "dash",
        Some("dot") => "sysDot",
        Some("dashDot") => "dashDot",
        _ => return String::new(),
    };
    format!("<a:prstDash val=\"{d}\"/>")
}

/// The points with a look of their own.
fn points(o: Option<&Json>, group: Group) -> String {
    let Some(m) = o.and_then(|o| o.get("points")).and_then(Json::as_object) else { return String::new() };
    let mut list: Vec<(u32, &str)> = m.iter().filter_map(|(k, c)| Some((k.parse().ok()?, c.as_str()?))).collect();
    list.sort_unstable();
    let mut x = String::new();
    for (i, c) in list {
        let inner = match group {
            Group::Line | Group::Scatter | Group::Radar => format!("<c:marker><c:symbol val=\"circle\"/><c:size val=\"5\"/><c:spPr>{}</c:spPr></c:marker><c:bubble3D val=\"0\"/>", solid(c)),
            Group::Bar => format!("<c:invertIfNegative val=\"0\"/><c:bubble3D val=\"0\"/><c:spPr>{}</c:spPr>", solid(c)),
            Group::Pie | Group::Doughnut => format!("<c:bubble3D val=\"0\"/><c:spPr>{}</c:spPr>", solid(c)),
            _ => continue,
        };
        let _ = write!(x, "<c:dPt><c:idx val=\"{i}\"/>{inner}</c:dPt>");
    }
    x
}

/// One c:ser element.
fn ser_xml(chart: &Chart, kind: &str, group: Group, stacked: bool, i: usize, sr: &Series, size: Option<&Series>, sheet_name: &str) -> String {
    let o = ser_opt(chart, i);
    let oj = o.map(|m| Json::Object(m.clone()));
    let oj = oj.as_ref();
    let color = s(oj, "color").map(str::to_string).or_else(|| chart.colors.as_ref().and_then(|c| c.get(i).cloned()));
    let mut x = format!("<c:ser><c:idx val=\"{i}\"/><c:order val=\"{i}\"/>{}", tx_xml(sr, sheet_name));
    let lineish = matches!(group, Group::Line | Group::Scatter | Group::Stock) || (group == Group::Radar && kind != "radarFilled");
    match (&color, lineish) {
        (Some(c), true) => {
            let w = f(oj, "width").filter(|w| *w > 0.0).map_or(28575, |w| (w * 9525.0).round() as i64);
            let _ = write!(x, "<c:spPr><a:ln w=\"{w}\" cap=\"rnd\">{}{}<a:round/></a:ln></c:spPr>", solid(c), dash(oj));
        }
        (None, true) if group != Group::Stock && (f(oj, "width").is_some() || s(oj, "dash").is_some()) => {
            let w = f(oj, "width").filter(|w| *w > 0.0).map_or(28575, |w| (w * 9525.0).round() as i64);
            let _ = write!(x, "<c:spPr><a:ln w=\"{w}\" cap=\"rnd\">{}<a:round/></a:ln></c:spPr>", dash(oj));
        }
        (Some(c), false) => {
            let _ = write!(x, "<c:spPr>{}</c:spPr>", solid(c));
        }
        (None, true) if group == Group::Stock => x.push_str("<c:spPr><a:ln w=\"19050\"><a:noFill/></a:ln></c:spPr>"),
        _ => {}
    }
    if matches!(group, Group::Bar | Group::Bubble) {
        x.push_str("<c:invertIfNegative val=\"0\"/>");
    }
    if matches!(group, Group::Line | Group::Scatter | Group::Radar | Group::Stock) {
        let marker = match o.and_then(|o| o.get("marker")).and_then(|v| v.as_bool()) {
            Some(m) => m,
            None => kind == "lineMarkers" || group == Group::Scatter || (group == Group::Radar && kind == "radar") || (group == Group::Stock && i + 1 == chart_series_count(chart, kind)),
        };
        if group == Group::Stock && marker {
            x.push_str("<c:marker><c:symbol val=\"dash\"/><c:size val=\"5\"/></c:marker>");
        } else if marker {
            x.push_str("<c:marker><c:symbol val=\"circle\"/><c:size val=\"5\"/></c:marker>");
        } else {
            x.push_str("<c:marker><c:symbol val=\"none\"/></c:marker>");
        }
    }
    if group == Group::Pie && kind == "pieExploded" {
        x.push_str("<c:explosion val=\"12\"/>");
    }
    x.push_str(&points(oj, group));
    if group != Group::Surface {
        x.push_str(&dlbls(chart, group, stacked));
    }
    if matches!(group, Group::Bar | Group::Line | Group::Area | Group::Scatter | Group::Bubble) {
        x.push_str(&trendline(o));
        x.push_str(&err_bars(o, group, sheet_name));
    }
    match group {
        Group::Scatter | Group::Bubble => {
            x.push_str(&cat_xml(sr, sheet_name, "c:xVal"));
            x.push_str(&val_xml(sr, sheet_name, "c:yVal"));
            if group == Group::Bubble {
                let sz = size.unwrap_or(sr);
                x.push_str(&val_xml(sz, sheet_name, "c:bubbleSize"));
                x.push_str("<c:bubble3D val=\"0\"/>");
            }
        }
        _ => {
            x.push_str(&cat_xml(sr, sheet_name, "c:cat"));
            x.push_str(&val_xml(sr, sheet_name, "c:val"));
        }
    }
    if matches!(group, Group::Line | Group::Scatter | Group::Stock) {
        let _ = write!(x, "<c:smooth val=\"{}\"/>", if b(oj, "smooth") { 1 } else { 0 });
    }
    x.push_str("</c:ser>");
    x
}

fn chart_series_count(chart: &Chart, kind: &str) -> usize {
    let _ = chart;
    if kind == "stockOHLC" {
        4
    } else {
        3
    }
}

fn scaling(o: Option<&Json>) -> String {
    let mut x = String::from("<c:scaling>");
    if let Some(l) = o.and_then(|v| v.get("log")) {
        let base = l.as_f64().filter(|v| *v >= 2.0).or_else(|| l.as_bool().filter(|v| *v).map(|_| 10.0));
        if let Some(bse) = base {
            let _ = write!(x, "<c:logBase val=\"{}\"/>", num(bse));
        }
    }
    let _ = write!(x, "<c:orientation val=\"{}\"/>", if b(o, "reverse") { "maxMin" } else { "minMax" });
    if let Some(v) = f(o, "max") {
        let _ = write!(x, "<c:max val=\"{}\"/>", num(v));
    }
    if let Some(v) = f(o, "min") {
        let _ = write!(x, "<c:min val=\"{}\"/>", num(v));
    }
    x.push_str("</c:scaling>");
    x
}

fn grid(o: Option<&Json>, default: bool) -> String {
    if !o.and_then(|v| v.get("gridlines")).and_then(|v| v.as_bool()).unwrap_or(default) {
        return String::new();
    }
    match s(o, "gridColor") {
        Some(c) => format!("<c:majorGridlines><c:spPr><a:ln w=\"9525\"><a:solidFill><a:srgbClr val=\"{}\"/></a:solidFill></a:ln></c:spPr></c:majorGridlines>", xml_escape(&c.trim_start_matches('#').to_uppercase())),
        None => "<c:majorGridlines/>".into(),
    }
}

fn ax_title(o: Option<&Json>) -> String {
    s(o, "title").map(title_xml).unwrap_or_default()
}

fn ax_numfmt(o: Option<&Json>, percent: bool) -> String {
    match s(o, "numFmt") {
        Some(code) => format!("<c:numFmt formatCode=\"{}\" sourceLinked=\"0\"/>", xml_escape(code)),
        None if percent => "<c:numFmt formatCode=\"0%\" sourceLinked=\"1\"/>".into(),
        None => "<c:numFmt formatCode=\"General\" sourceLinked=\"1\"/>".into(),
    }
}

const TICKS: &str = "<c:majorTickMark val=\"out\"/><c:minorTickMark val=\"none\"/><c:tickLblPos val=\"nextTo\"/>";

fn cat_ax(id: u32, cross: u32, pos: &str, o: Option<&Json>, delete: bool) -> String {
    format!(
        "<c:catAx><c:axId val=\"{id}\"/>{}<c:delete val=\"{}\"/><c:axPos val=\"{pos}\"/>{}{}<c:numFmt formatCode=\"General\" sourceLinked=\"1\"/>{TICKS}<c:crossAx val=\"{cross}\"/><c:crosses val=\"autoZero\"/><c:auto val=\"1\"/><c:lblAlgn val=\"ctr\"/><c:lblOffset val=\"100\"/><c:noMultiLvlLbl val=\"0\"/></c:catAx>",
        scaling(o),
        u8::from(delete || b(o, "hidden")),
        grid(o, false),
        ax_title(o)
    )
}

#[allow(clippy::too_many_arguments)]
fn val_ax(id: u32, cross: u32, pos: &str, o: Option<&Json>, gridlines: bool, crosses_max: bool, between: &str, percent: bool) -> String {
    let unit = f(o, "major").filter(|v| *v > 0.0).map(|v| format!("<c:majorUnit val=\"{}\"/>", num(v))).unwrap_or_default();
    format!(
        "<c:valAx><c:axId val=\"{id}\"/>{}<c:delete val=\"{}\"/><c:axPos val=\"{pos}\"/>{}{}{}{TICKS}<c:crossAx val=\"{cross}\"/><c:crosses val=\"{}\"/><c:crossBetween val=\"{between}\"/>{unit}</c:valAx>",
        scaling(o),
        u8::from(b(o, "hidden")),
        grid(o, gridlines),
        ax_title(o),
        ax_numfmt(o, percent),
        if crosses_max { "max" } else { "autoZero" }
    )
}

/// The whole classic part for a chart.
pub(crate) fn classic_xml(sheet: &Sheet, styles: &Styles, chart: &Chart, series: &[Series], sheet_name: &str) -> String {
    let kind = classic_kind(&chart.kind);
    let series: Vec<Series> = if matches!(chart.kind.as_str(), "treemap" | "sunburst") { crate::chartx::split_levels(sheet, styles, series.to_vec()).1 } else { series.to_vec() };
    let percent = kind.ends_with("Percent");
    let stacked = kind.ends_with("Stacked") || percent;
    let grouping = if percent { "percentStacked" } else if stacked { "stacked" } else { "standard" };
    let horizontal = kind.starts_with("bar");
    let true3d = TRUE_3D.contains(&chart.kind.as_str());
    let of_pie = matches!(chart.kind.as_str(), "pieOfPie" | "barOfPie");
    // Stock with volume: the volume in columns on the first axes, the prices on the second.
    let volume = matches!(chart.kind.as_str(), "stockVHLC" | "stockVOHLC");
    let axes = opt(chart, "axes");
    let (ax_v, ax_c, ax_s) = (axes.and_then(|a| a.get("value")), axes.and_then(|a| a.get("category")), axes.and_then(|a| a.get("secondary")));
    // Series → (group, secondary).
    let mut members: Vec<(Group, bool, usize)> = Vec::new();
    let step = if kind == "bubble" { 2 } else { 1 };
    for i in (0..series.len()).step_by(step) {
        let o = ser_opt(chart, i);
        let ty = o.and_then(|o| o.get("type")).and_then(|v| v.as_str()).filter(|_| kind == "combo" || o.is_some());
        let ty = if kind == "combo" { ty.or(if i == 0 { Some("column") } else { Some("line") }) } else { ty.filter(|_| matches!(group_of(kind, None), Group::Bar | Group::Line | Group::Area)) };
        let g = group_of(kind, ty);
        let sec = o.and_then(|o| o.get("secondary")).and_then(|v| v.as_bool()).unwrap_or(false) && matches!(g, Group::Bar | Group::Line | Group::Area);
        if volume {
            members.push(if i == 0 { (Group::Bar, false, i) } else { (Group::Stock, true, i) });
            continue;
        }
        members.push((g, sec, i));
    }
    let mut groups: Vec<(Group, bool)> = members.iter().map(|m| (m.0, m.1)).collect();
    groups.sort();
    groups.dedup();
    let has_secondary = groups.iter().any(|g| g.1);
    // Deep columns and pies have chart elements of their own, which stand alone.
    let deep = (opt(chart, "depth").and_then(Json::as_bool) == Some(true) || true3d) && groups.len() == 1 && matches!(groups[0].0, Group::Bar | Group::Pie);
    let third = if true3d && !matches!(chart.kind.as_str(), "pie3D") { "<c:axId val=\"500000005\"/>" } else { "" };
    let whole = |k: &str, lo: f64, hi: f64| opt(chart, k).and_then(Json::as_f64).map(|v| v.clamp(lo, hi).round());
    let on = |k: &str| opt(chart, k).and_then(Json::as_bool) == Some(true);
    let gap = whole("gapWidth", 0.0, 500.0).unwrap_or(150.0);
    let overlap = whole("overlap", -100.0, 100.0).or(stacked.then_some(100.0)).map(|v| format!("<c:overlap val=\"{v}\"/>")).unwrap_or_default();
    let drop = if on("dropLines") { "<c:dropLines/>" } else { "" };
    let hilo = if on("hiLowLines") { "<c:hiLowLines/>" } else { "" };
    let updown = if on("upDownBars") { "<c:upDownBars><c:gapWidth val=\"150\"/><c:upBars/><c:downBars/></c:upDownBars>" } else { "" };
    let mut plot = String::new();
    for &(g, sec) in &groups {
        let axes = if sec { "<c:axId val=\"500000003\"/><c:axId val=\"500000004\"/>" } else { "<c:axId val=\"500000001\"/><c:axId val=\"500000002\"/>" };
        let sers: String = members.iter().filter(|m| m.0 == g && m.1 == sec).map(|m| ser_xml(chart, kind, g, stacked, m.2, &series[m.2], series.get(m.2 + 1), sheet_name)).collect();
        let x = match g {
            Group::Bar => {
                let gr = if percent { "percentStacked" } else if stacked { "stacked" } else { "clustered" };
                let (dir, end) = (if horizontal { "bar" } else { "col" }, if deep { "bar3DChart" } else { "barChart" });
                // True 3-D columns stand one series behind the other.
                let gr = if true3d { "standard" } else { gr };
                let shape = match opt(chart, "shape").and_then(Json::as_str) {
                    Some("cylinder") => "cylinder",
                    Some("cone") => "cone",
                    Some("pyramid") => "pyramid",
                    _ => "box",
                };
                let tail = if deep { format!("<c:shape val=\"{shape}\"/>") } else { overlap.clone() };
                let third = if true3d { third } else if deep { "<c:axId val=\"0\"/>" } else { "" };
                format!("<c:{end}><c:barDir val=\"{dir}\"/><c:grouping val=\"{gr}\"/><c:varyColors val=\"0\"/>{sers}<c:gapWidth val=\"{gap}\"/>{tail}{axes}{third}</c:{end}>")
            }
            Group::Line if true3d => format!("<c:line3DChart><c:grouping val=\"standard\"/><c:varyColors val=\"0\"/>{sers}{drop}{axes}{third}</c:line3DChart>"),
            Group::Area if true3d => format!("<c:area3DChart><c:grouping val=\"standard\"/><c:varyColors val=\"0\"/>{sers}{drop}{axes}{third}</c:area3DChart>"),
            Group::Line => format!("<c:lineChart><c:grouping val=\"{grouping}\"/><c:varyColors val=\"0\"/>{sers}{drop}{hilo}{updown}<c:marker val=\"1\"/>{axes}</c:lineChart>"),
            Group::Area => format!("<c:areaChart><c:grouping val=\"{grouping}\"/><c:varyColors val=\"0\"/>{sers}{drop}{axes}</c:areaChart>"),
            Group::Pie if of_pie => {
                let o = opt(chart, "ofPie");
                let split = match s(o, "split") {
                    Some("val") => "val",
                    Some("percent") => "percent",
                    _ => "pos",
                };
                let usual = match split {
                    "percent" => 10.0,
                    "val" => 0.0,
                    _ => 2.0,
                };
                format!(
                    "<c:ofPieChart><c:ofPieType val=\"{}\"/><c:varyColors val=\"1\"/>{sers}<c:gapWidth val=\"{}\"/><c:splitType val=\"{split}\"/><c:splitPos val=\"{}\"/><c:secondPieSize val=\"{}\"/><c:serLines/></c:ofPieChart>",
                    if chart.kind == "barOfPie" { "bar" } else { "pie" },
                    f(o, "gap").unwrap_or(100.0).clamp(0.0, 500.0).round(),
                    num(f(o, "value").unwrap_or(usual)),
                    f(o, "second").unwrap_or(75.0).clamp(5.0, 200.0).round()
                )
            }
            Group::Pie if deep => format!("<c:pie3DChart><c:varyColors val=\"1\"/>{sers}</c:pie3DChart>"),
            Group::Pie => format!("<c:pieChart><c:varyColors val=\"1\"/>{sers}<c:firstSliceAng val=\"0\"/></c:pieChart>"),
            Group::Doughnut => format!("<c:doughnutChart><c:varyColors val=\"1\"/>{sers}<c:firstSliceAng val=\"0\"/><c:holeSize val=\"50\"/></c:doughnutChart>"),
            Group::Scatter => {
                let style = if members.iter().any(|m| ser_opt(chart, m.2).and_then(|o| o.get("smooth")).and_then(|v| v.as_bool()) == Some(true)) { "smoothMarker" } else { "lineMarker" };
                format!("<c:scatterChart><c:scatterStyle val=\"{style}\"/><c:varyColors val=\"0\"/>{sers}{axes}</c:scatterChart>")
            }
            Group::Bubble => format!("<c:bubbleChart><c:varyColors val=\"0\"/>{sers}<c:bubbleScale val=\"100\"/><c:showNegBubbles val=\"0\"/>{axes}</c:bubbleChart>"),
            Group::Radar => format!(
                "<c:radarChart><c:radarStyle val=\"{}\"/><c:varyColors val=\"0\"/>{sers}{axes}</c:radarChart>",
                if chart.kind == "radarFilled" { "filled" } else { "marker" }
            ),
            Group::Stock => format!(
                "<c:stockChart>{sers}<c:hiLowLines/>{}{axes}</c:stockChart>",
                if kind == "stockOHLC" { "<c:upDownBars><c:gapWidth val=\"150\"/><c:upBars/><c:downBars/></c:upDownBars>" } else { "" }
            ),
            Group::Surface => {
                let v = crate::chartx::surface_view(chart);
                let (tag, wire) = (if v.is_some_and(|v| !v.above) { "surface3DChart" } else { "surfaceChart" }, u8::from(v.is_some_and(|v| v.wire)));
                format!("<c:{tag}><c:wireframe val=\"{wire}\"/>{sers}<c:axId val=\"500000001\"/><c:axId val=\"500000002\"/><c:axId val=\"500000005\"/></c:{tag}>")
            }
        };
        plot.push_str(&x);
    }
    let between = if groups.iter().any(|g| g.0 == Group::Area) && !groups.iter().any(|g| g.0 == Group::Bar) { "midCat" } else { "between" };
    let (cat_pos, val_pos) = if horizontal { ("l", "b") } else { ("b", "l") };
    let axis_xml = match groups.first().map(|g| g.0) {
        Some(Group::Pie | Group::Doughnut) | None => String::new(),
        Some(Group::Scatter | Group::Bubble) => format!(
            "{}{}",
            val_ax(500000001, 500000002, "b", ax_c, false, false, "midCat", false),
            val_ax(500000002, 500000001, "l", ax_v, true, false, "midCat", false)
        ),
        Some(Group::Surface) => format!(
            "{}{}<c:serAx><c:axId val=\"500000005\"/><c:scaling><c:orientation val=\"minMax\"/></c:scaling><c:delete val=\"0\"/><c:axPos val=\"b\"/>{TICKS}<c:crossAx val=\"500000002\"/><c:crosses val=\"autoZero\"/></c:serAx>",
            cat_ax(500000001, 500000002, "b", ax_c, false),
            val_ax(500000002, 500000001, "l", ax_v, true, false, "midCat", false)
        ),
        _ => {
            let mut x = format!("{}{}", cat_ax(500000001, 500000002, cat_pos, ax_c, false), val_ax(500000002, 500000001, val_pos, ax_v, true, false, between, percent));
            if !third.is_empty() {
                let _ = write!(x, "<c:serAx><c:axId val=\"500000005\"/><c:scaling><c:orientation val=\"minMax\"/></c:scaling><c:delete val=\"0\"/><c:axPos val=\"b\"/>{TICKS}<c:crossAx val=\"500000002\"/><c:crosses val=\"autoZero\"/></c:serAx>");
            }
            if has_secondary {
                let (cp2, vp2) = if horizontal { ("r", "t") } else { ("t", "r") };
                x.push_str(&cat_ax(500000003, 500000004, cp2, None, true));
                x.push_str(&val_ax(500000004, 500000003, vp2, ax_s, false, true, between, false));
            }
            x
        }
    };
    let title = if chart.title.is_empty() { "<c:autoTitleDeleted val=\"1\"/>".to_string() } else { format!("{}<c:autoTitleDeleted val=\"0\"/>", title_xml(&chart.title)) };
    let surface = crate::chartx::surface_view(chart).map(|v| {
        format!("<c:view3D><c:rotX val=\"{}\"/><c:rotY val=\"{}\"/><c:rAngAx val=\"0\"/><c:perspective val=\"{}\"/></c:view3D>", v.rot_x, v.rot_y, if v.above { 0 } else { 30 })
    });
    let true_view = true3d.then(|| view3d_xml(chart));
    let view3d = if let Some(v) = surface.as_deref().or(true_view.as_deref()) { v } else if deep && groups[0].0 == Group::Pie { "<c:view3D><c:rotX val=\"30\"/><c:rotY val=\"0\"/><c:rAngAx val=\"0\"/></c:view3D>" } else if deep { "<c:view3D><c:rotX val=\"15\"/><c:rotY val=\"20\"/><c:rAngAx val=\"1\"/></c:view3D>" } else { "" };
    let table = if on("dataTable") && !axis_xml.is_empty() { "<c:dTable><c:showHorzBorder val=\"1\"/><c:showVertBorder val=\"1\"/><c:showOutline val=\"1\"/><c:showKeys val=\"1\"/></c:dTable>" } else { "" };
    let legend = match chart.legend.as_str() {
        "none" => String::new(),
        pos => format!(
            "<c:legend><c:legendPos val=\"{}\"/><c:overlay val=\"0\"/></c:legend>",
            match pos {
                "bottom" => "b",
                "top" => "t",
                "left" => "l",
                _ => "r",
            }
        ),
    };
    let plot_fill = s(opt(chart, "plotFill").map(|v| json!({ "c": v })).as_ref(), "c").map(|c| format!("<c:spPr>{}</c:spPr>", solid(c))).unwrap_or_default();
    let fill = s(opt(chart, "fill").map(|v| json!({ "c": v })).as_ref(), "c").map(|c| format!("<c:spPr>{}</c:spPr>", solid(c))).unwrap_or_default();
    let own = serde_json::to_string(chart).unwrap_or_default();
    // The chart style of the gallery (1‥48 in the file).
    let style = opt(chart, "style").and_then(Json::as_f64).filter(|v| (1.0..=48.0).contains(v)).map(|v| format!("<c:style val=\"{}\"/>", v as u32)).unwrap_or_default();
    let xml = format!(
        "{XML_HEAD}<c:chartSpace xmlns:c=\"{NS_C}\" xmlns:a=\"{NS_A}\" xmlns:r=\"{NS_R}\"><c:roundedCorners val=\"0\"/>{style}\
         <c:chart>{title}{view3d}<c:plotArea><c:layout/>{plot}{axis_xml}{table}{plot_fill}</c:plotArea>{legend}<c:plotVisOnly val=\"1\"/><c:dispBlanksAs val=\"gap\"/></c:chart>{fill}\
         <c:extLst><c:ext uri=\"{EXT_URI}\" xmlns:omni=\"{NS_OMNI}\"><omni:chart>{}</omni:chart></c:ext></c:extLst></c:chartSpace>",
        xml_escape(&own)
    );
    super::chartfonts::dress(xml, chart)
}

// ───────────────────────── the newer part

fn cx_layout(kind: &str) -> &'static str {
    match kind {
        "histogram" | "pareto" => "clusteredColumn",
        "boxWhisker" => "boxWhisker",
        "waterfall" => "waterfall",
        "funnel" => "funnel",
        "treemap" => "treemap",
        "filledMap" => "regionMap",
        _ => "sunburst",
    }
}

fn cx_str_dim(levels: &[Vec<String>], f: Option<String>) -> String {
    let mut x = String::from("<cx:strDim type=\"cat\">");
    if let Some(f) = f {
        let _ = write!(x, "<cx:f>{}</cx:f>", xml_escape(&f));
    }
    // Innermost level first.
    for l in levels.iter().rev() {
        let _ = write!(x, "<cx:lvl ptCount=\"{}\">", l.len());
        for (i, t) in l.iter().enumerate() {
            let _ = write!(x, "<cx:pt idx=\"{i}\">{}</cx:pt>", xml_escape(t));
        }
        x.push_str("</cx:lvl>");
    }
    x.push_str("</cx:strDim>");
    x
}

fn cx_num_dim(s: &Series, sheet_name: &str) -> String {
    let mut x = format!("<cx:numDim type=\"val\"><cx:f>{}</cx:f><cx:lvl ptCount=\"{}\" formatCode=\"General\">", xml_escape(&s.val_f(sheet_name)), s.vals.len());
    for (i, v) in s.vals.iter().enumerate() {
        if let Some(v) = v {
            let _ = write!(x, "<cx:pt idx=\"{i}\">{}</cx:pt>", num(*v));
        }
    }
    x.push_str("</cx:lvl></cx:numDim>");
    x
}

fn cx_text(t: &str) -> String {
    format!("<cx:tx><cx:txData><cx:v>{}</cx:v></cx:txData></cx:tx>", xml_escape(t))
}

/// The newer chart part (histogram, Pareto, box and whisker, waterfall, funnel, treemap, sunburst).
pub(crate) fn chartex_xml(sheet: &Sheet, styles: &Styles, chart: &Chart, series: &[Series], sheet_name: &str) -> String {
    let kind = chart.kind.as_str();
    let (levels, series) = if matches!(kind, "treemap" | "sunburst") { crate::chartx::split_levels(sheet, styles, series.to_vec()) } else { (series.first().map(|s| vec![s.cats.clone()]).unwrap_or_default(), series.to_vec()) };
    // The category reference spans the level columns.
    let cat_f = series.first().and_then(|s| s.cat_ref).map(|r| {
        let mut r = r;
        if let Some(first) = series.first() {
            if first.val_ref.c1 > r.c2 + 1 && r.r1 == first.val_ref.r1 && r.rows() == first.val_ref.rows() {
                r.c2 = first.val_ref.c1 - 1;
            }
        }
        abs_ref(series[0].homes[1].as_deref().unwrap_or(sheet_name), &r)
    });
    let data_series: Vec<&Series> = match kind {
        // One data set per box; the others draw one series.
        "boxWhisker" => series.iter().collect(),
        _ => series.iter().take(1).collect(),
    };
    let mut data = String::from("<cx:chartData>");
    for (i, s) in data_series.iter().enumerate() {
        let _ = write!(data, "<cx:data id=\"{i}\">");
        if s.cat_ref.is_some() || kind != "histogram" {
            data.push_str(&cx_str_dim(&levels, cat_f.clone()));
        }
        data.push_str(&cx_num_dim(s, sheet_name));
        data.push_str("</cx:data>");
    }
    data.push_str("</cx:chartData>");
    let o_labels = opt(chart, "dataLabels").filter(|d| d.as_bool() != Some(false));
    let labels = o_labels
        .map(|d| {
            let o = d.is_object().then_some(d);
            let any = o.is_some_and(|o| ["value", "category", "series"].iter().any(|k| b(Some(o), k)));
            let bit = |v: bool| if v { "1" } else { "0" };
            format!(
                "<cx:dataLabels pos=\"{}\"><cx:visibility seriesName=\"{}\" categoryName=\"{}\" value=\"{}\"/></cx:dataLabels>",
                match s(o, "position") {
                    Some("center") => "ctr",
                    Some("inside") => "inEnd",
                    Some("below") => "inBase",
                    _ => "outEnd",
                },
                bit(b(o, "series")),
                bit(b(o, "category")),
                bit(o.is_none() || !any || b(o, "value"))
            )
        })
        .unwrap_or_default();
    let color = |i: usize| -> String {
        ser_opt(chart, i).and_then(|o| o.get("color")).and_then(|v| v.as_str()).map(str::to_string).or_else(|| chart.colors.as_ref().and_then(|c| c.get(i).cloned())).map(|c| format!("<cx:spPr>{}</cx:spPr>", solid(&c))).unwrap_or_default()
    };
    let name_tx = |s: &Series| -> String {
        match s.name_f(sheet_name) {
            Some(r) => format!("<cx:tx><cx:txData><cx:f>{}</cx:f><cx:v>{}</cx:v></cx:txData></cx:tx>", xml_escape(&r), xml_escape(&s.name)),
            None => cx_text(&s.name),
        }
    };
    let mut sers = String::new();
    match kind {
        "boxWhisker" => {
            let bx = opt(chart, "box");
            let q = if s(bx, "quartiles") == Some("exclusive") { "exclusive" } else { "inclusive" };
            let mean = bx.and_then(|v| v.get("mean")).and_then(|v| v.as_bool()).unwrap_or(true);
            let outl = bx.and_then(|v| v.get("outliers")).and_then(|v| v.as_bool()).unwrap_or(true);
            for (i, s) in data_series.iter().enumerate() {
                let _ = write!(
                    sers,
                    "<cx:series layoutId=\"boxWhisker\" uniqueId=\"{{00000000-0000-4000-8000-{:012X}}}\">{}{}{labels}<cx:dataId val=\"{i}\"/><cx:layoutPr><cx:visibility meanLine=\"0\" meanMarker=\"{}\" nonoutliers=\"0\" outliers=\"{}\"/><cx:statistics quartileMethod=\"{q}\"/></cx:layoutPr></cx:series>",
                    i + 1,
                    name_tx(s),
                    color(i),
                    u8::from(mean),
                    u8::from(outl)
                );
            }
        }
        _ => {
            let s0 = data_series[0];
            let layout_pr = match kind {
                "histogram" | "pareto" => {
                    let bn = opt(chart, "binning");
                    let text_cats = kind == "pareto" && s0.cat_nums.as_ref().is_none_or(|n| n.iter().any(|v| v.is_none())) && s0.cat_ref.is_some();
                    if text_cats {
                        "<cx:layoutPr><cx:aggregation/></cx:layoutPr>".to_string()
                    } else {
                        let mut a = String::from("<cx:binning intervalClosed=\"r\"");
                        if let Some(v) = f(bn, "underflow") {
                            let _ = write!(a, " underflow=\"{}\"", num(v));
                        }
                        if let Some(v) = f(bn, "overflow") {
                            let _ = write!(a, " overflow=\"{}\"", num(v));
                        }
                        a.push('>');
                        match s(bn, "mode") {
                            Some("width") => {
                                let _ = write!(a, "<cx:binSize val=\"{}\"/>", num(f(bn, "width").unwrap_or(1.0)));
                            }
                            Some("count") => {
                                let _ = write!(a, "<cx:binCount val=\"{}\"/>", f(bn, "count").unwrap_or(5.0).max(1.0) as u32);
                            }
                            _ => {}
                        }
                        a.push_str("</cx:binning>");
                        format!("<cx:layoutPr>{a}</cx:layoutPr>")
                    }
                }
                "waterfall" => {
                    let idx: String = opt(chart, "totals").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|v| v.as_u64()).map(|i| format!("<cx:idx val=\"{i}\"/>")).collect()).unwrap_or_default();
                    if idx.is_empty() {
                        String::new()
                    } else {
                        format!("<cx:layoutPr><cx:subtotals>{idx}</cx:subtotals></cx:layoutPr>")
                    }
                }
                "treemap" => "<cx:layoutPr><cx:parentLabelLayout val=\"overlapping\"/></cx:layoutPr>".into(),
                "filledMap" => "<cx:layoutPr><cx:regionLabelLayout val=\"bestFitOnly\"/></cx:layoutPr>".into(),
                _ => String::new(),
            };
            let axis_ids = if matches!(kind, "treemap" | "sunburst" | "filledMap") { "" } else { "<cx:axisId val=\"0\"/><cx:axisId val=\"1\"/>" };
            let axis_ids = if kind == "funnel" { "<cx:axisId val=\"0\"/>" } else { axis_ids };
            let _ = write!(sers, "<cx:series layoutId=\"{}\" uniqueId=\"{{00000000-0000-4000-8000-000000000001}}\">{}{}{labels}<cx:dataId val=\"0\"/>{layout_pr}{axis_ids}</cx:series>", cx_layout(kind), name_tx(s0), color(0));
            if kind == "pareto" {
                sers.push_str("<cx:series layoutId=\"paretoLine\" ownerIdx=\"0\" uniqueId=\"{00000000-0000-4000-8000-000000000002}\"><cx:axisId val=\"2\"/></cx:series>");
            }
        }
    }
    let axes = opt(chart, "axes");
    let (ax_v, ax_c) = (axes.and_then(|a| a.get("value")), axes.and_then(|a| a.get("category")));
    let cx_title = |o: Option<&Json>| s(o, "title").map(|t| format!("<cx:title>{}</cx:title>", cx_text(t))).unwrap_or_default();
    let val_scaling = |o: Option<&Json>| {
        let mut a = String::from("<cx:valScaling");
        if let Some(v) = f(o, "max") {
            let _ = write!(a, " max=\"{}\"", num(v));
        }
        if let Some(v) = f(o, "min") {
            let _ = write!(a, " min=\"{}\"", num(v));
        }
        if let Some(v) = f(o, "major").filter(|v| *v > 0.0) {
            let _ = write!(a, " majorUnit=\"{}\"", num(v));
        }
        a.push_str("/>");
        a
    };
    let gl = |o: Option<&Json>, d: bool| if o.and_then(|v| v.get("gridlines")).and_then(|v| v.as_bool()).unwrap_or(d) { "<cx:majorGridlines/>" } else { "" };
    let axis_xml = match kind {
        "treemap" | "sunburst" | "filledMap" => String::new(),
        "funnel" => format!("<cx:axis id=\"0\"><cx:catScaling gapWidth=\"0.06\"/>{}<cx:tickLabels/></cx:axis>", cx_title(ax_c)),
        _ => {
            let mut x = format!(
                "<cx:axis id=\"0\"><cx:catScaling gapWidth=\"{}\"/>{}{}<cx:tickLabels/></cx:axis><cx:axis id=\"1\">{}{}{}<cx:tickLabels/></cx:axis>",
                if matches!(kind, "histogram" | "pareto") { "0" } else { "0.5" },
                cx_title(ax_c),
                gl(ax_c, false),
                val_scaling(ax_v),
                cx_title(ax_v),
                gl(ax_v, true)
            );
            if kind == "pareto" {
                x.push_str("<cx:axis id=\"2\"><cx:valScaling max=\"1\" min=\"0\"/><cx:units unit=\"percentage\"/><cx:tickLabels/></cx:axis>");
            }
            x
        }
    };
    let title = if chart.title.is_empty() { String::new() } else { format!("<cx:title pos=\"t\" align=\"ctr\" overlay=\"0\">{}</cx:title>", cx_text(&chart.title)) };
    let legend = match chart.legend.as_str() {
        "none" | "" if !matches!(kind, "treemap" | "sunburst" | "boxWhisker") => String::new(),
        "none" => String::new(),
        pos => format!(
            "<cx:legend pos=\"{}\" align=\"ctr\" overlay=\"0\"/>",
            match pos {
                "bottom" => "b",
                "top" => "t",
                "left" => "l",
                _ => "r",
            }
        ),
    };
    let fill = |k: &str| s(opt(chart, k).map(|v| json!({ "c": v })).as_ref(), "c").map(|c| format!("<cx:spPr>{}</cx:spPr>", solid(c))).unwrap_or_default();
    format!(
        "{XML_HEAD}<cx:chartSpace xmlns:a=\"{NS_A}\" xmlns:r=\"{NS_R}\" xmlns:cx=\"{NS_CX}\">{data}<cx:chart>{title}<cx:plotArea><cx:plotAreaRegion>{sers}</cx:plotAreaRegion>{axis_xml}{}</cx:plotArea>{legend}</cx:chart>{}</cx:chartSpace>",
        fill("plotFill"),
        fill("fill")
    )
}

/// The drawing anchor content for a newer chart: alternate content with the classic chart as the fallback.
pub(crate) fn chartex_frame(kind: &str, shape_id: usize, name: &str, cx_rid: &str, c_rid: &str) -> String {
    // The newer layouts came in steps; each names the namespace a reader must know.
    let (prefix, ns) = match kind {
        "waterfall" | "histogram" | "pareto" | "boxWhisker" | "treemap" | "sunburst" => ("cx1", "http://schemas.microsoft.com/office/drawing/2015/9/8/chartex"),
        "filledMap" => ("cx4", "http://schemas.microsoft.com/office/drawing/2016/5/10/chartex"),
        _ => ("cx2", "http://schemas.microsoft.com/office/drawing/2015/10/21/chartex"),
    };
    let frame = |inner: &str| -> String {
        format!(
            "<xdr:graphicFrame macro=\"\"><xdr:nvGraphicFramePr><xdr:cNvPr id=\"{shape_id}\" name=\"{}\"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>\
             <xdr:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"0\" cy=\"0\"/></xdr:xfrm><a:graphic>{inner}</a:graphic></xdr:graphicFrame>",
            xml_escape(name)
        )
    };
    format!(
        "<mc:AlternateContent xmlns:mc=\"{NS_MC}\"><mc:Choice xmlns:{prefix}=\"{ns}\" Requires=\"{prefix}\">{}</mc:Choice><mc:Fallback>{}</mc:Fallback></mc:AlternateContent>",
        frame(&format!("<a:graphicData uri=\"{NS_CX}\"><cx:chart xmlns:cx=\"{NS_CX}\" r:id=\"{cx_rid}\"/></a:graphicData>")),
        frame(&format!("<a:graphicData uri=\"{NS_C}\"><c:chart xmlns:c=\"{NS_C}\" r:id=\"{c_rid}\"/></a:graphicData>"))
    )
}

// ───────────────────────── reading

/// The chart's own JSON from our extension, when the part has it.
pub(crate) fn own_json(root: Node) -> Option<Chart> {
    let ext = root.descendants().find(|n| n.tag_name().name() == "ext" && attr(*n, "uri") == Some(EXT_URI))?;
    let text = ext.descendants().find(|n| n.tag_name().name() == "chart")?.text()?;
    serde_json::from_str::<Chart>(text).ok()
}

fn val_of(n: Node, name: &str) -> Option<String> {
    child(n, name).and_then(|c| attr(c, "val")).map(String::from)
}

fn rect_of(n: Node) -> Option<Rect> {
    let t = n.text()?;
    let local = t.rsplit('!').next()?.replace('$', "");
    Rect::parse(&local)
}

fn srgb(n: Node) -> Option<String> {
    n.descendants().find(|c| c.tag_name().name() == "srgbClr").and_then(|c| attr(c, "val")).map(|v| format!("#{}", v.to_lowercase()))
}

fn read_axis_opts(ax: Node) -> Map<String, Json> {
    let mut m = Map::new();
    if let Some(sc) = child(ax, "scaling") {
        if let Some(v) = val_of(sc, "logBase").and_then(|v| v.parse::<f64>().ok()) {
            m.insert("log".into(), json!(v));
        }
        if val_of(sc, "orientation").as_deref() == Some("maxMin") {
            m.insert("reverse".into(), json!(true));
        }
        for k in ["max", "min"] {
            if let Some(v) = val_of(sc, k).and_then(|v| v.parse::<f64>().ok()) {
                m.insert(k.into(), json!(v));
            }
        }
    }
    if let Some(v) = val_of(ax, "majorUnit").and_then(|v| v.parse::<f64>().ok()) {
        m.insert("major".into(), json!(v));
    }
    if matches!(val_of(ax, "delete").as_deref(), Some("1" | "true")) {
        m.insert("hidden".into(), json!(true));
    }
    if let Some(c) = child(ax, "majorGridlines").and_then(srgb) {
        m.insert("gridColor".into(), json!(c));
    }
    if let Some(nf) = child(ax, "numFmt") {
        if attr(nf, "sourceLinked") == Some("0") {
            if let Some(code) = attr(nf, "formatCode") {
                m.insert("numFmt".into(), json!(code));
            }
        }
    }
    if let Some(t) = child(ax, "title") {
        let text: String = t.descendants().filter(|n| n.tag_name().name() == "t").filter_map(|n| n.text()).collect();
        if !text.is_empty() {
            m.insert("title".into(), json!(text));
        }
    }
    let grid = child(ax, "majorGridlines").is_some();
    let is_val = ax.tag_name().name() == "valAx";
    if grid != is_val {
        m.insert("gridlines".into(), json!(grid));
    }
    m
}

fn read_ser_opts(ser: Node, group: &str, kind_default: &str) -> Map<String, Json> {
    let mut o = Map::new();
    if let Some(t) = child(ser, "trendline") {
        let ty = match val_of(t, "trendlineType").as_deref() {
            Some("exp") => "exponential",
            Some("log") => "logarithmic",
            Some("poly") => "polynomial",
            Some("power") => "power",
            Some("movingAvg") => "movingAverage",
            _ => "linear",
        };
        let mut m = Map::new();
        m.insert("type".into(), json!(ty));
        for (k, tag) in [("order", "order"), ("period", "period"), ("forward", "forward"), ("backward", "backward")] {
            if let Some(v) = val_of(t, tag).and_then(|v| v.parse::<f64>().ok()) {
                m.insert(k.into(), json!(v));
            }
        }
        if val_of(t, "dispEq").as_deref() == Some("1") {
            m.insert("showEquation".into(), json!(true));
        }
        if val_of(t, "dispRSqr").as_deref() == Some("1") {
            m.insert("showR2".into(), json!(true));
        }
        if let Some(n) = child(t, "name").and_then(|n| n.text()) {
            m.insert("name".into(), json!(n));
        }
        o.insert("trendline".into(), Json::Object(m));
    }
    if let Some(e) = children(ser, "errBars").find(|e| val_of(*e, "errDir").as_deref() != Some("x")) {
        let ty = match val_of(e, "errValType").as_deref() {
            Some("percentage") => "percent",
            Some("stdDev") => "stdDev",
            Some("stdErr") => "stdErr",
            Some("cust") => "custom",
            _ => "fixed",
        };
        let mut m = Map::new();
        m.insert("type".into(), json!(ty));
        if let Some(v) = val_of(e, "val").and_then(|v| v.parse::<f64>().ok()) {
            m.insert("value".into(), json!(v));
        }
        match val_of(e, "errBarType").as_deref() {
            Some("plus") => {
                m.insert("direction".into(), json!("plus"));
            }
            Some("minus") => {
                m.insert("direction".into(), json!("minus"));
            }
            _ => {}
        }
        for k in ["plus", "minus"] {
            if let Some(p) = child(e, k) {
                let spec = match p.descendants().find(|n| n.tag_name().name() == "f").and_then(|f| f.text()).and_then(crate::chartx::split_ref) {
                    Some((away, r)) => crate::chartx::join_ref(away.as_deref(), &r),
                    None => p.descendants().filter(|n| n.tag_name().name() == "v").filter_map(|n| n.text()).collect::<Vec<_>>().join(", "),
                };
                m.insert(k.into(), json!(spec));
            }
        }
        o.insert("errorBars".into(), Json::Object(m));
    }
    let mut points = Map::new();
    for p in children(ser, "dPt") {
        let look = child(p, "spPr").or_else(|| child(p, "marker").and_then(|m| child(m, "spPr")));
        // The fill, not the outline.
        let fill = look.and_then(|l| child(l, "solidFill")).and_then(srgb);
        if let (Some(i), Some(c)) = (val_of(p, "idx"), fill) {
            points.insert(i, json!(c));
        }
    }
    if !points.is_empty() {
        o.insert("points".into(), Json::Object(points));
    }
    if let Some(l) = child(ser, "spPr").and_then(|p| child(p, "ln")).filter(|_| matches!(group, "lineChart" | "scatterChart" | "radarChart")) {
        if let Some(w) = attr(l, "w").and_then(|w| w.parse::<f64>().ok()).filter(|w| *w > 0.0 && *w != 28575.0) {
            o.insert("width".into(), json!((w / 952.5).round() / 10.0));
        }
        let d = match val_of(l, "prstDash").as_deref() {
            Some("dash" | "lgDash" | "sysDash") => "dash",
            Some("dot" | "sysDot") => "dot",
            Some("dashDot" | "lgDashDot" | "lgDashDotDot" | "sysDashDot" | "sysDashDotDot") => "dashDot",
            _ => "",
        };
        if !d.is_empty() {
            o.insert("dash".into(), json!(d));
        }
    }
    if matches!(group, "lineChart" | "scatterChart") {
        if val_of(ser, "smooth").as_deref() == Some("1") {
            o.insert("smooth".into(), json!(true));
        }
        if let Some(sym) = child(ser, "marker").and_then(|m| val_of(m, "symbol")) {
            let has = sym != "none";
            let default = kind_default == "lineMarkers" || group == "scatterChart";
            if has != default {
                o.insert("marker".into(), json!(has));
            }
        }
    }
    o
}

fn read_labels(plot: Node) -> Option<Json> {
    let d = plot.descendants().find(|n| n.tag_name().name() == "dLbls" && n.parent().is_some_and(|p| p.tag_name().name() == "ser"))?;
    let on = |k: &str| val_of(d, k).as_deref() == Some("1");
    let (v, c, s, p) = (on("showVal"), on("showCatName"), on("showSerName"), on("showPercent"));
    if !(v || c || s || p) {
        return None;
    }
    let mut m = Map::new();
    if v {
        m.insert("value".into(), json!(true));
    }
    if c {
        m.insert("category".into(), json!(true));
    }
    if s {
        m.insert("series".into(), json!(true));
    }
    if p {
        m.insert("percent".into(), json!(true));
    }
    if let Some(pos) = val_of(d, "dLblPos") {
        let p = match pos.as_str() {
            "ctr" => "center",
            "inEnd" | "r" | "l" => "inside",
            "inBase" | "b" => "below",
            "t" => "above",
            _ => "outside",
        };
        m.insert("position".into(), json!(p));
    }
    if let Some(code) = child(d, "numFmt").filter(|n| attr(*n, "sourceLinked") == Some("0")).and_then(|n| attr(n, "formatCode")) {
        m.insert("numFmt".into(), json!(code));
    }
    Some(Json::Object(m))
}

/// The references of each series as the file has them, for `chartx::settle`.
fn read_refs(plot: Node) -> Vec<Json> {
    // The points of a cache or a list, in their places.
    let points = |n: Node| -> Vec<Option<String>> {
        let len = n.descendants().find(|x| x.tag_name().name() == "ptCount").and_then(|x| attr(x, "val")).and_then(|v| v.parse::<usize>().ok()).unwrap_or(0).min(100_000);
        let mut out = vec![None; len];
        for p in n.descendants().filter(|x| x.tag_name().name() == "pt") {
            if let Some(slot) = attr(p, "idx").and_then(|v| v.parse::<usize>().ok()).and_then(|i| out.get_mut(i)) {
                *slot = Some(child(p, "v").and_then(|v| v.text()).unwrap_or("").to_string());
            }
        }
        out
    };
    let formula = |n: Node| n.descendants().find(|x| x.tag_name().name() == "f").and_then(|x| x.text()).map(|t| t.trim().to_string());
    let numbers = |n: Node| Json::Array(points(n).into_iter().map(|p| p.and_then(|t| t.parse::<f64>().ok()).map_or(Json::Null, |v| json!(v))).collect());
    let mut found: Vec<(usize, Vec<Json>)> = Vec::new();
    for g in plot.children().filter(|n| n.is_element() && n.tag_name().name().ends_with("Chart")) {
        for ser in children(g, "ser") {
            let order = val_of(ser, "order").and_then(|v| v.parse().ok()).unwrap_or(found.len());
            let mut o = json!({});
            if let Some(tx) = child(ser, "tx") {
                o["nameRef"] = json!(formula(tx));
                o["name"] = json!(tx.descendants().filter(|n| n.tag_name().name() == "v").filter_map(|n| n.text()).collect::<String>());
            }
            if let Some(cat) = child(ser, "cat").or_else(|| child(ser, "xVal")) {
                let f = formula(cat);
                let texts = cat.descendants().any(|n| matches!(n.tag_name().name(), "strCache" | "strLit" | "multiLvlStrCache"));
                let list = points(cat);
                // 1, 2, 3 … written out are no categories at all.
                let counted = f.is_none() && list.iter().enumerate().all(|(i, p)| p.as_deref() == Some((i + 1).to_string().as_str()));
                if !counted {
                    o["catsList"] = if texts { Json::Array(list.into_iter().map(|p| json!(p.unwrap_or_default())).collect()) } else { numbers(cat) };
                }
                o["cats"] = json!(f);
            }
            if let Some(v) = child(ser, "val").or_else(|| child(ser, "yVal")) {
                o["values"] = json!(formula(v));
                o["valuesList"] = numbers(v);
            }
            let cats = o["cats"].clone();
            let mut all = vec![o];
            // The page has the sizes of bubbles as series of their own.
            if let Some(v) = child(ser, "bubbleSize") {
                all.push(json!({ "values": formula(v), "valuesList": numbers(v), "cats": cats }));
            }
            found.push((order, all));
        }
    }
    found.sort_by_key(|f| f.0);
    found.into_iter().flat_map(|f| f.1).collect()
}

/// Adds what the classic part says beyond the basic kinds to a chart the basic reader built.
pub(crate) fn enrich(root: Node, chart: &mut Chart) {
    if let Some(own) = own_json(root) {
        let (id, x, y, w, h) = (chart.id.clone(), chart.x, chart.y, chart.w, chart.h);
        *chart = own;
        chart.id = if chart.id.is_empty() { id } else { chart.id.clone() };
        (chart.x, chart.y, chart.w, chart.h) = (x, y, w, h);
        return;
    }
    if let Some(fonts) = super::chartfonts::read(root) {
        chart.extra.insert("fonts".into(), fonts);
    }
    let Some(plot) = root.descendants().find(|n| n.tag_name().name() == "plotArea") else { return };
    let groups: Vec<Node> = plot.children().filter(|n| n.is_element() && n.tag_name().name().ends_with("Chart")).collect();
    let Some(first) = groups.first().copied() else { return };
    let refs = read_refs(plot);
    if !refs.is_empty() {
        chart.extra.insert(crate::chartx::READ_REFS.into(), Json::Array(refs));
    }
    let grouping = val_of(first, "grouping").unwrap_or_default();
    let base = chart.kind.clone();
    let mut kind = base.clone();
    let tag = first.tag_name().name();
    let has = |name: &str| groups.iter().any(|g| g.tag_name().name() == name);
    let true3d = match tag {
        "bar3DChart" => grouping == "standard",
        "line3DChart" => grouping == "standard" || grouping.is_empty(),
        "area3DChart" => grouping == "standard" || grouping.is_empty(),
        // A deep pie of this program says no more than its tilt.
        "pie3DChart" => root.descendants().find(|n| n.tag_name().name() == "view3D").is_none_or(|v| child(v, "perspective").is_some() || child(v, "depthPercent").is_some() || child(v, "hPercent").is_some() || val_of(v, "rotX").as_deref() != Some("30") || val_of(v, "rotY").as_deref() != Some("0")),
        _ => false,
    };
    match tag {
        "bar3DChart" if true3d => kind = if val_of(first, "barDir").as_deref() == Some("bar") { "bar3D".into() } else { "column3D".into() },
        "line3DChart" if true3d => kind = "line3D".into(),
        "area3DChart" if true3d => kind = "area3D".into(),
        "pie3DChart" if true3d => kind = "pie3D".into(),
        "ofPieChart" => {
            kind = if val_of(first, "ofPieType").as_deref() == Some("bar") { "barOfPie".into() } else { "pieOfPie".into() };
            let mut o = Map::new();
            let n = |k: &str| val_of(first, k).and_then(|v| v.parse::<f64>().ok());
            let split = val_of(first, "splitType").unwrap_or_else(|| "auto".into());
            let split = match split.as_str() {
                "val" | "percent" => split.clone(),
                _ => "pos".into(),
            };
            if split != "pos" {
                o.insert("split".into(), json!(split));
            }
            let usual = match split.as_str() {
                "percent" => 10.0,
                "val" => 0.0,
                _ => 2.0,
            };
            if let Some(v) = n("splitPos").filter(|v| *v != usual) {
                o.insert("value".into(), json!(v));
            }
            if let Some(v) = n("secondPieSize").filter(|v| *v != 75.0) {
                o.insert("second".into(), json!(v));
            }
            if let Some(v) = n("gapWidth").filter(|v| *v != 100.0) {
                o.insert("gap".into(), json!(v));
            }
            if !o.is_empty() {
                chart.extra.insert("ofPie".into(), Json::Object(o));
            }
        }
        "barChart" | "bar3DChart" if has("stockChart") => {}
        "barChart" | "bar3DChart" if grouping == "percentStacked" => kind = if base.starts_with("bar") { "barPercent".into() } else { "columnPercent".into() },
        "lineChart" | "line3DChart" if grouping == "percentStacked" => kind = "linePercent".into(),
        "lineChart" | "line3DChart" if grouping == "stacked" => kind = "lineStacked".into(),
        "areaChart" | "area3DChart" if grouping == "percentStacked" => kind = "areaPercent".into(),
        "bubbleChart" => kind = "bubble".into(),
        "stockChart" => kind = if children(first, "ser").count() >= 4 { "stockOHLC".into() } else { "stockHLC".into() },
        "radarChart" if val_of(first, "radarStyle").as_deref() == Some("filled") => kind = "radarFilled".into(),
        "surfaceChart" | "surface3DChart" => {
            let view = root.descendants().find(|n| n.tag_name().name() == "view3D");
            let turn = |k: &str, d: i32| view.and_then(|v| val_of(v, k)).and_then(|v| v.parse().ok()).unwrap_or(d);
            let wire = child(first, "wireframe").is_some_and(|w| !matches!(attr(w, "val"), Some("0" | "false")));
            let (k, view) = crate::chartx::surface_kind(first.tag_name().name() == "surfaceChart", wire, turn("rotX", 15), turn("rotY", 20));
            kind = k.into();
            if let Some(v) = view {
                chart.extra.insert("view3d".into(), v);
            }
        }
        "pieChart" if children(first, "ser").any(|s| val_of(s, "explosion").and_then(|v| v.parse::<u32>().ok()).unwrap_or(0) > 0) => kind = "pieExploded".into(),
        _ => {}
    }
    // Secondary axes: the value axes other than the first group's.
    let first_axes: Vec<String> = children(first, "axId").filter_map(|a| attr(a, "val").map(String::from)).collect();
    let mut opts: Vec<(usize, Map<String, Json>)> = Vec::new();
    let mut rects: Vec<Rect> = Vec::new();
    let combo = groups.len() > 1;
    for g in &groups {
        let gname = g.tag_name().name();
        let ty = match gname {
            "barChart" | "bar3DChart" => "column",
            "lineChart" | "line3DChart" | "stockChart" => "line",
            "areaChart" | "area3DChart" => "area",
            _ => "",
        };
        let axes: Vec<String> = children(*g, "axId").filter_map(|a| attr(a, "val").map(String::from)).collect();
        let secondary = combo && axes != first_axes;
        for ser in children(*g, "ser") {
            let order = child(ser, "order").and_then(|o| attr(o, "val")).and_then(|v| v.parse::<usize>().ok()).unwrap_or(opts.len());
            let mut o = read_ser_opts(ser, gname, &base);
            if combo && !ty.is_empty() {
                o.insert("type".into(), json!(ty));
            }
            if secondary {
                o.insert("secondary".into(), json!(true));
            }
            if let Some(c) = child(ser, "spPr").and_then(srgb) {
                if combo || o.contains_key("type") {
                    o.insert("color".into(), json!(c));
                }
            }
            for f in ser.descendants().filter(|n| n.tag_name().name() == "f" && n.ancestors().any(|a| matches!(a.tag_name().name(), "tx" | "cat" | "val" | "xVal" | "yVal" | "bubbleSize"))) {
                if let Some(r) = rect_of(f) {
                    rects.push(r);
                }
            }
            opts.push((order, o));
        }
    }
    // Columns with a stock group: the volume of a stock chart.
    let volume = has("stockChart") && groups.len() == 2 && groups.iter().any(|g| g.tag_name().name().starts_with("bar"));
    if volume {
        let prices = groups.iter().find(|g| g.tag_name().name() == "stockChart").map_or(0, |g| children(*g, "ser").count());
        kind = if prices >= 4 { "stockVOHLC".into() } else { "stockVHLC".into() };
        for o in &mut opts {
            o.1.remove("type");
            o.1.remove("secondary");
        }
    } else if combo {
        kind = "combo".into();
    }
    if combo || kind == "bubble" {
        if let Some(r) = rects.iter().copied().reduce(|a, b| Rect::new(a.r1.min(b.r1), a.c1.min(b.c1), a.r2.max(b.r2), a.c2.max(b.c2))) {
            chart.data = r.a1();
        }
    }
    opts.sort_by_key(|o| o.0);
    if opts.iter().any(|o| !o.1.is_empty()) {
        chart.extra.insert("seriesOptions".into(), Json::Array(opts.into_iter().map(|o| Json::Object(o.1)).collect()));
    }
    if let Some(l) = read_labels(plot) {
        chart.extra.insert("dataLabels".into(), l);
    }
    let mut axes = Map::new();
    let val_axes: Vec<Node> = children(plot, "valAx").collect();
    let horizontal_scatter = matches!(first.tag_name().name(), "scatterChart" | "bubbleChart");
    if let Some(c) = children(plot, "catAx").next() {
        let m = read_axis_opts(c);
        if !m.is_empty() {
            axes.insert("category".into(), Json::Object(m));
        }
    }
    for (i, v) in val_axes.iter().enumerate() {
        let m = read_axis_opts(*v);
        let id = val_of(*v, "axId").unwrap_or_default();
        let key = if horizontal_scatter {
            if i == 0 {
                "category"
            } else {
                "value"
            }
        } else if first_axes.contains(&id) || i == 0 {
            "value"
        } else {
            "secondary"
        };
        if !m.is_empty() {
            axes.insert(key.into(), Json::Object(m));
        }
    }
    if !axes.is_empty() {
        chart.extra.insert("axes".into(), Json::Object(axes));
    }
    let name = first.tag_name().name();
    if true3d {
        if let Some(v) = view3d_of(root, name == "pie3DChart") {
            chart.extra.insert("view3d".into(), v);
        }
        if let Some(shape) = val_of(first, "shape").filter(|v| matches!(v.as_str(), "cylinder" | "cone" | "pyramid" | "coneToMax" | "pyramidToMax")) {
            chart.extra.insert("shape".into(), json!(shape.trim_end_matches("ToMax")));
        }
    } else if matches!(name, "bar3DChart" | "pie3DChart") {
        chart.extra.insert("depth".into(), json!(true));
    }
    if let Some(v) = child(root, "style").and_then(|n| attr(n, "val")).and_then(|v| v.parse::<u32>().ok()).filter(|v| (2..=12).contains(v)) {
        chart.extra.insert("style".into(), json!(v));
    }
    if children(plot, "dTable").next().is_some() {
        chart.extra.insert("dataTable".into(), json!(true));
    }
    for (tag, key) in [("dropLines", "dropLines"), ("hiLowLines", "hiLowLines"), ("upDownBars", "upDownBars")] {
        if name != "stockChart" && groups.iter().any(|g| child(*g, tag).is_some()) {
            chart.extra.insert(key.into(), json!(true));
        }
    }
    if let Some(bar) = groups.iter().find(|g| g.tag_name().name().starts_with("bar")) {
        let stacked = val_of(*bar, "grouping").is_some_and(|g| g.contains("tacked"));
        for (tag, usual) in [("gapWidth", 150.0), ("overlap", if stacked { 100.0 } else { 0.0 })] {
            if let Some(v) = val_of(*bar, tag).and_then(|v| v.trim_end_matches('%').parse::<f64>().ok()).filter(|v| *v != usual) {
                chart.extra.insert(tag.into(), json!(v));
            }
        }
    }
    if let Some(c) = child(plot, "spPr").and_then(srgb) {
        chart.extra.insert("plotFill".into(), json!(c));
    }
    if let Some(c) = child(root, "spPr").and_then(srgb) {
        chart.extra.insert("fill".into(), json!(c));
    }
    chart.kind = kind;
}

/// A chart from a newer chart part.
pub(crate) fn read_chartex(text: &str, id: String, bx: (f64, f64, f64, f64)) -> Option<Chart> {
    let xml = parse_xml(text).ok()?;
    let root = xml.root_element();
    let region = root.descendants().find(|n| n.tag_name().name() == "plotAreaRegion")?;
    let sers: Vec<Node> = children(region, "series").collect();
    let first = sers.first().copied()?;
    let layout = attr(first, "layoutId").unwrap_or("");
    let kind = match layout {
        "clusteredColumn" if sers.iter().any(|s| attr(*s, "layoutId") == Some("paretoLine")) => "pareto",
        "clusteredColumn" => "histogram",
        "boxWhisker" => "boxWhisker",
        "waterfall" => "waterfall",
        "funnel" => "funnel",
        "treemap" => "treemap",
        "sunburst" => "sunburst",
        "regionMap" => "filledMap",
        _ => "column",
    };
    let mut rects: Vec<Rect> = Vec::new();
    let mut headers = false;
    for f in root.descendants().filter(|n| n.tag_name().name() == "f") {
        if let Some(r) = rect_of(f) {
            if f.ancestors().any(|a| a.tag_name().name() == "tx") {
                headers = true;
            }
            rects.push(r);
        }
    }
    let data = rects.iter().copied().reduce(|a, b| Rect::new(a.r1.min(b.r1), a.c1.min(b.c1), a.r2.max(b.r2), a.c2.max(b.c2))).map(|r| r.a1()).unwrap_or_default();
    let title = root
        .descendants()
        .find(|n| n.tag_name().name() == "title" && n.parent().is_some_and(|p| p.tag_name().name() == "chart"))
        .map(|t| t.descendants().filter(|n| matches!(n.tag_name().name(), "v" | "t")).filter_map(|n| n.text()).collect::<String>())
        .unwrap_or_default();
    let legend = match root.descendants().find(|n| n.tag_name().name() == "legend") {
        Some(l) => match attr(l, "pos") {
            Some("b") => "bottom",
            Some("t") => "top",
            Some("l") => "left",
            _ => "right",
        },
        None => "none",
    };
    let mut extra = Map::new();
    if let Some(lp) = child(first, "layoutPr") {
        if let Some(bn) = child(lp, "binning") {
            let mut m = Map::new();
            if let Some(v) = child(bn, "binSize").and_then(|n| attr(n, "val")).and_then(|v| v.parse::<f64>().ok()) {
                m.insert("mode".into(), json!("width"));
                m.insert("width".into(), json!(v));
            } else if let Some(v) = child(bn, "binCount").and_then(|n| attr(n, "val")).and_then(|v| v.parse::<f64>().ok()) {
                m.insert("mode".into(), json!("count"));
                m.insert("count".into(), json!(v));
            }
            for k in ["underflow", "overflow"] {
                if let Some(v) = attr(bn, k).and_then(|v| v.parse::<f64>().ok()) {
                    m.insert(k.into(), json!(v));
                }
            }
            if !m.is_empty() {
                extra.insert("binning".into(), Json::Object(m));
            }
        }
        if let Some(st) = child(lp, "subtotals") {
            let idx: Vec<u64> = children(st, "idx").filter_map(|n| attr(n, "val")).filter_map(|v| v.parse().ok()).collect();
            extra.insert("totals".into(), json!(idx));
        }
        if kind == "boxWhisker" {
            let mut m = Map::new();
            if let Some(q) = child(lp, "statistics").and_then(|n| attr(n, "quartileMethod")) {
                m.insert("quartiles".into(), json!(q));
            }
            if let Some(v) = child(lp, "visibility") {
                m.insert("mean".into(), json!(attr(v, "meanMarker") != Some("0")));
                m.insert("outliers".into(), json!(attr(v, "outliers") != Some("0")));
            }
            extra.insert("box".into(), Json::Object(m));
        }
    }
    if let Some(dl) = child(first, "dataLabels") {
        let vis = child(dl, "visibility");
        let on = |k: &str| vis.and_then(|v| attr(v, k)) == Some("1");
        let mut m = Map::new();
        m.insert("value".into(), json!(vis.is_none() || on("value")));
        if on("categoryName") {
            m.insert("category".into(), json!(true));
        }
        if on("seriesName") {
            m.insert("series".into(), json!(true));
        }
        extra.insert("dataLabels".into(), Json::Object(m));
    }
    let colors: Vec<String> = sers.iter().filter_map(|s| child(*s, "spPr").and_then(srgb)).collect();
    Some(Chart {
        id,
        kind: kind.into(),
        title,
        data,
        series_in_rows: false,
        headers,
        x: bx.0,
        y: bx.1,
        w: bx.2,
        h: bx.3,
        legend: legend.into(),
        colors: if colors.is_empty() { None } else { Some(colors) },
        extra,
    })
}

/// Whether a part is a newer chart part.
pub(crate) fn is_chartex_part(text: &str) -> bool {
    text.contains(NS_CX) && text.contains("chartSpace") && !text.contains(&format!("xmlns:c=\"{NS_C}\""))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::workbook::Workbook;

    fn book() -> Workbook {
        let mut wb = Workbook::new("en");
        let rows: [[&str; 5]; 6] = [
            ["Group", "Open", "High", "Low", "Close"],
            ["A", "10", "15", "8", "12"],
            ["A", "12", "18", "11", "17"],
            ["B", "17", "20", "14", "15"],
            ["B", "15", "16", "9", "10"],
            ["C", "10", "14", "9", "13"],
        ];
        for (r, row) in rows.iter().enumerate() {
            for (c, v) in row.iter().enumerate() {
                wb.set_input(0, r as u32, c as u32, v).unwrap();
            }
        }
        wb.recalc_all();
        wb
    }

    fn chart(id: &str, kind: &str, extra: Json) -> Chart {
        Chart {
            id: id.into(),
            kind: kind.into(),
            title: format!("T {kind}"),
            data: "A1:E6".into(),
            headers: true,
            w: 400.0,
            h: 250.0,
            legend: "bottom".into(),
            extra: extra.as_object().cloned().unwrap_or_default(),
            ..Default::default()
        }
    }

    fn rich() -> Json {
        json!({
            "seriesOptions": [
                { "type": "column", "trendline": { "type": "polynomial", "order": 3, "showEquation": true, "showR2": true } },
                { "type": "line", "secondary": true, "smooth": true, "color": "#ff0000", "errorBars": { "type": "percent", "value": 10 } },
                { "type": "area", "errorBars": { "type": "custom", "plus": "B2:B6", "minus": "1,2,3,4,5" } }
            ],
            "dataLabels": { "value": true, "category": true, "position": "center", "numFmt": "0.0" },
            "axes": { "value": { "min": 0, "max": 30, "major": 5, "title": "Value", "numFmt": "0.0" }, "category": { "title": "Group", "reverse": true, "hidden": true, "gridlines": true, "gridColor": "#aabbcc" }, "secondary": { "max": 40, "title": "Right" } },
            "fill": "#fafafa",
            "plotFill": "#eeeeee"
        })
    }

    fn all_charts() -> Vec<Chart> {
        vec![
            chart("combo", "combo", rich()),
            chart("pct", "columnPercent", json!({})),
            chart("lst", "lineStacked", json!({ "dataLabels": true })),
            chart("ohlc", "stockOHLC", json!({})),
            chart("hlc", "stockHLC", json!({})),
            chart("bub", "bubble", json!({})),
            chart("rad", "radarFilled", json!({})),
            chart("heat", "heatmap", json!({ "axes": { "value": { "min": 0 } } })),
            chart("pie", "pieExploded", json!({})),
            chart("wf", "waterfall", json!({ "totals": [4] })),
            chart("hist", "histogram", json!({ "binning": { "mode": "count", "count": 4, "overflow": 18 } })),
            chart("par", "pareto", json!({})),
            chart("box", "boxWhisker", json!({ "box": { "quartiles": "exclusive", "mean": true, "outliers": false } })),
            chart("fun", "funnel", json!({})),
            chart("tree", "treemap", json!({})),
            chart("sun", "sunburst", json!({})),
        ]
    }

    #[test]
    fn package_round_trip_is_exact() {
        let mut wb = book();
        wb.doc.sheet_mut(0).charts = all_charts();
        let bytes = super::super::write(&wb).unwrap();
        // Parts, content types and relationships of the newer charts.
        let mut zip = crate::util::ZipIn::open(&bytes).unwrap();
        let ct = zip.text("[Content_Types].xml").unwrap();
        assert_eq!(ct.matches(CT_CHARTEX).count(), 7, "{ct}");
        let drels = zip.text("xl/drawings/_rels/drawing1.xml.rels").unwrap();
        assert_eq!(drels.matches(REL_CHARTEX).count(), 7);
        let drawing = zip.text("xl/drawings/drawing1.xml").unwrap();
        parse_xml(&drawing).unwrap();
        assert_eq!(drawing.matches("<mc:AlternateContent").count(), 7);
        for name in zip.names().iter().filter(|n| n.starts_with("xl/charts/")) {
            parse_xml(&zip.text(name).unwrap()).unwrap_or_else(|e| panic!("{name}: {e}"));
        }
        let l = super::super::read(&bytes).unwrap();
        let got = &l.doc.sheets[0].charts;
        let want = all_charts();
        assert_eq!(got.len(), want.len());
        for (g, w) in got.iter().zip(&want) {
            assert_eq!(g.kind, w.kind);
            assert_eq!(g.extra, w.extra, "{}", w.kind);
            assert_eq!(g.data, w.data);
            assert_eq!(g.title, w.title);
        }
    }

    fn strip_own(xml: &str) -> String {
        let a = xml.find("<c:extLst>").unwrap();
        let b = xml.find("</c:extLst>").unwrap() + "</c:extLst>".len();
        format!("{}{}", &xml[..a], &xml[b..])
    }

    fn classic(wb: &Workbook, c: &Chart) -> Chart {
        let s = &wb.doc.sheets[0];
        let series = super::super::chart_series(&wb.doc.sheets, s, c, &wb.styles);
        let xml = strip_own(&classic_xml(s, &wb.styles, c, &series, &s.name));
        let doc = parse_xml(&xml).unwrap();
        let mut out = Chart { kind: classic_kind(&c.kind).trim_end_matches("Percent").to_string(), ..Default::default() };
        if c.kind == "combo" {
            out.kind = "column".into();
        }
        enrich(doc.root_element(), &mut out);
        crate::chartx::settled(wb, out)
    }

    #[test]
    fn classic_options_read_without_our_copy() {
        let wb = book();
        let c = classic(&wb, &chart("combo", "combo", rich()));
        assert_eq!(c.kind, "combo");
        let so = c.extra["seriesOptions"].as_array().unwrap();
        assert_eq!(so[0]["type"], "column");
        assert_eq!(so[0]["trendline"], json!({ "type": "polynomial", "order": 3.0, "showEquation": true, "showR2": true }));
        assert_eq!(so[1]["type"], "line");
        assert_eq!(so[1]["secondary"], true);
        assert_eq!(so[1]["smooth"], true);
        assert_eq!(so[1]["color"], "#ff0000");
        assert_eq!(so[1]["errorBars"], json!({ "type": "percent", "value": 10.0 }));
        assert_eq!(so[2]["errorBars"], json!({ "type": "custom", "plus": "B2:B6", "minus": "1, 2, 3, 4, 5" }));
        assert_eq!(c.extra["dataLabels"], json!({ "value": true, "category": true, "position": "center", "numFmt": "0.0" }));
        let axes = &c.extra["axes"];
        assert_eq!(axes["value"], json!({ "min": 0.0, "max": 30.0, "major": 5.0, "title": "Value", "numFmt": "0.0" }));
        assert_eq!(axes["category"], json!({ "title": "Group", "reverse": true, "hidden": true, "gridlines": true, "gridColor": "#aabbcc" }));
        assert_eq!(axes["secondary"]["max"], 40.0);
        assert_eq!(c.extra["fill"], "#fafafa");
        assert_eq!(c.extra["plotFill"], "#eeeeee");
        for (kind, want) in [("columnPercent", "columnPercent"), ("lineStacked", "lineStacked"), ("stockOHLC", "stockOHLC"), ("stockHLC", "stockHLC"), ("bubble", "bubble"), ("radarFilled", "radarFilled"), ("heatmap", "contour"), ("surface", "surface"), ("surfaceWire", "surfaceWire"), ("contour", "contour"), ("contourWire", "contourWire"), ("pieExploded", "pieExploded")] {
            let mut ch = chart("x", kind, json!({}));
            if kind == "stockHLC" {
                ch.data = "A1:D6".into();
            }
            assert_eq!(classic(&wb, &ch).kind, want, "{kind}");
        }
        let turned = classic(&wb, &chart("x", "surface", json!({ "view3d": { "rotX": 40, "rotY": -20 } })));
        assert_eq!((turned.kind.as_str(), &turned.extra["view3d"]), ("surface", &json!({ "rotX": 40, "rotY": 340 })));
    }

    #[test]
    fn table_lines_gaps_points_and_depth_read_without_our_copy() {
        let wb = book();
        for (kind, extra) in [
            ("line", json!({ "dataTable": true, "dropLines": true, "hiLowLines": true, "upDownBars": true, "seriesOptions": [{ "width": 4.0, "dash": "dashDot", "color": "#112233" }, { "points": { "2": "#ff0000" } }] })),
            ("column", json!({ "gapWidth": 40.0, "overlap": -20.0, "seriesOptions": [{ "points": { "0": "#00ff00", "4": "#0000ff" } }] })),
            ("barStacked", json!({ "depth": true, "gapWidth": 80.0 })),
            ("pie", json!({ "depth": true })),
        ] {
            let mut c = classic(&wb, &chart("x", kind, extra.clone()));
            // The basic reader takes the colour of a whole series.
            let mut want = extra;
            if kind == "line" {
                want["seriesOptions"][0].as_object_mut().unwrap().remove("color");
                while c.extra["seriesOptions"].as_array().unwrap().last().unwrap().as_object().unwrap().is_empty() {
                    c.extra["seriesOptions"].as_array_mut().unwrap().pop();
                }
            }
            if let (Some(a), Some(b)) = (c.extra.get_mut("seriesOptions").and_then(Json::as_array_mut), want.get("seriesOptions").and_then(Json::as_array)) {
                a.truncate(b.len());
            }
            assert_eq!(Json::Object(c.extra), want, "{kind}");
        }
    }

    #[test]
    fn true_3d_of_pie_volume_and_style_read_without_our_copy() {
        let wb = book();
        for (kind, extra) in [
            ("column3D", json!({ "view3d": { "rotX": 25.0, "rotY": 40.0, "perspective": 40.0, "depth": 150.0 }, "shape": "cylinder" })),
            ("bar3D", json!({ "view3d": { "rightAngle": true }, "shape": "pyramid" })),
            ("line3D", json!({})),
            ("area3D", json!({ "view3d": { "height": 80.0 } })),
            ("pie3D", json!({ "view3d": { "rotX": 50.0, "rotY": 90.0 } })),
            ("pieOfPie", json!({ "ofPie": { "split": "percent", "value": 15.0, "second": 60.0, "gap": 150.0 } })),
            ("barOfPie", json!({})),
            ("column", json!({ "style": 7 })),
        ] {
            let c = classic(&wb, &chart("x", kind, extra.clone()));
            assert_eq!(c.kind, kind, "{kind}");
            for (k, v) in extra.as_object().unwrap() {
                assert_eq!(&c.extra[k], v, "{kind} {k}");
            }
            assert!(!c.extra.contains_key("depth"), "{kind}");
        }
        // Volume, then high, low and close: columns on the first axes, prices on the second.
        let s = &wb.doc.sheets[0];
        let c = chart("x", "stockVHLC", json!({}));
        let series = super::super::chart_series(&wb.doc.sheets, s, &c, &wb.styles);
        let xml = classic_xml(s, &wb.styles, &c, &series, &s.name);
        assert!(xml.contains("<c:barChart>") && xml.contains("<c:stockChart>") && xml.contains("500000004"), "{xml}");
        let back = classic(&wb, &c);
        assert_eq!(back.kind, "stockVHLC");
        assert!(back.extra.get("seriesOptions").and_then(Json::as_array).is_none_or(|a| a.iter().all(|o| o.get("secondary").is_none())));
    }

    #[test]
    fn filled_map_is_a_region_map() {
        let wb = book();
        let s = &wb.doc.sheets[0];
        let c = chart("x", "filledMap", json!({ "map": { "area": "korea" } }));
        let series = super::super::chart_series(&wb.doc.sheets, s, &c, &wb.styles);
        let xml = chartex_xml(s, &wb.styles, &c, &series, &s.name);
        assert!(xml.contains("layoutId=\"regionMap\"") && !xml.contains("<cx:axis "), "{xml}");
        assert!(chartex_frame("filledMap", 2, "Map", "rId1", "rId2").contains("2016/5/10/chartex"));
        let back = read_chartex(&xml, "x".into(), (0.0, 0.0, 400.0, 250.0)).unwrap();
        assert_eq!(back.kind, "filledMap");
    }

    #[test]
    fn chartex_parts_read_back() {
        let wb = book();
        let s = &wb.doc.sheets[0];
        for (kind, extra) in [
            ("waterfall", json!({ "totals": [4] })),
            ("histogram", json!({ "binning": { "mode": "width", "width": 2.5, "underflow": 9.5 } })),
            ("pareto", json!({})),
            ("boxWhisker", json!({ "box": { "quartiles": "exclusive", "mean": true, "outliers": false } })),
            ("funnel", json!({})),
            ("treemap", json!({})),
            ("sunburst", json!({})),
        ] {
            let c = chart("x", kind, extra.clone());
            let series = super::super::chart_series(&wb.doc.sheets, s, &c, &wb.styles);
            let xml = chartex_xml(s, &wb.styles, &c, &series, &s.name);
            assert!(is_chartex_part(&xml));
            let back = read_chartex(&xml, "x".into(), (0.0, 0.0, 400.0, 250.0)).unwrap();
            assert_eq!(back.kind, kind);
            assert_eq!(back.title, c.title);
            for (k, v) in extra.as_object().unwrap() {
                assert_eq!(&back.extra[k], v, "{kind} {k}");
            }
            if kind == "treemap" {
                assert!(xml.contains("<cx:lvl ptCount=\"5\"><cx:pt idx=\"0\">A</cx:pt>"));
            }
        }
    }
}
