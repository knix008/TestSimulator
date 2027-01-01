//! ods: charts as embedded chart objects (a draw:frame in the sheet's table:shapes pointing at an "Object N"
//! sub-document with office:chart), as far as the format goes: bar, line, area, pie, ring, scatter, bubble,
//! radar, filled radar, stock and surface classes, stacked and percent groupings, per-series classes with the
//! secondary y axis (combo charts), regression curves (trendlines), error indicators, data labels, axis scaling,
//! titles, gridlines and fills. The newer kinds the format has no class for (histogram, Pareto, box and whisker,
//! waterfall, funnel, treemap, sunburst) are written as bar charts of their data.
//! The frame also carries the chart's own JSON (omni:chart), so this program restores every chart exactly.

use super::ods_features::{of_range, read_range};
use crate::addr::Rect;
use crate::model::{Chart, Sheet};
use crate::util::{attr, child, children, parse_xml, xml_escape, Node, ZipIn};
use crate::workbook::Workbook;
use serde_json::{json, Map, Value as Json};
use std::fmt::Write as _;

const OBJ_NS: &str = concat!(
    " xmlns:office=\"urn:oasis:names:tc:opendocument:xmlns:office:1.0\"",
    " xmlns:style=\"urn:oasis:names:tc:opendocument:xmlns:style:1.0\"",
    " xmlns:text=\"urn:oasis:names:tc:opendocument:xmlns:text:1.0\"",
    " xmlns:table=\"urn:oasis:names:tc:opendocument:xmlns:table:1.0\"",
    " xmlns:draw=\"urn:oasis:names:tc:opendocument:xmlns:drawing:1.0\"",
    " xmlns:chart=\"urn:oasis:names:tc:opendocument:xmlns:chart:1.0\"",
    " xmlns:svg=\"urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0\"",
    " xmlns:fo=\"urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0\"",
    " xmlns:xlink=\"http://www.w3.org/1999/xlink\"",
    " xmlns:loext=\"urn:org:documentfoundation:names:experimental:office:xmlns:loext:1.0\"",
    " office:version=\"1.3\""
);

fn cm(px: f64) -> String {
    format!("{:.3}cm", px * 2.54 / 96.0)
}

fn px(len: &str) -> f64 {
    let t = len.trim();
    let (n, unit) = t.find(|c: char| c.is_ascii_alphabetic()).map(|i| (&t[..i], &t[i..])).unwrap_or((t, "cm"));
    let v: f64 = n.parse().unwrap_or(0.0);
    match unit {
        "cm" => v * 96.0 / 2.54,
        "mm" => v * 96.0 / 25.4,
        "in" => v * 96.0,
        "pt" => v * 96.0 / 72.0,
        _ => v,
    }
}

fn opt<'a>(c: &'a Chart, k: &str) -> Option<&'a Json> {
    c.extra.get(k).filter(|v| !v.is_null())
}

fn s<'a>(o: Option<&'a Json>, k: &str) -> Option<&'a str> {
    o.and_then(|v| v.get(k)).and_then(|v| v.as_str()).filter(|t| !t.is_empty())
}

fn f(o: Option<&Json>, k: &str) -> Option<f64> {
    o.and_then(|v| v.get(k)).and_then(|v| v.as_f64())
}

fn b(o: Option<&Json>, k: &str) -> bool {
    o.and_then(|v| v.get(k)).and_then(|v| v.as_bool()).unwrap_or(false)
}

/// The ODF chart class of a kind, and the class each series draws in a combo.
fn class_of(kind: &str) -> &'static str {
    match kind {
        k if k.starts_with("line") => "chart:line",
        k if k.starts_with("area") => "chart:area",
        "pie" | "pieExploded" | "pie3D" | "pieOfPie" | "barOfPie" => "chart:circle",
        "doughnut" => "chart:ring",
        "scatter" => "chart:scatter",
        "bubble" => "chart:bubble",
        "radar" => "chart:radar",
        "radarFilled" => "chart:filled-radar",
        "stockHLC" | "stockOHLC" | "stockVHLC" | "stockVOHLC" => "chart:stock",
        _ => "chart:bar",
    }
}

fn kind_of(class: &str, stacked: bool, percent: bool, vertical: bool, series: usize, candle: bool, deep: bool) -> &'static str {
    match class.trim_start_matches("chart:") {
        "line" if percent => "linePercent",
        "line" if stacked => "lineStacked",
        "line" => "line",
        "area" if percent => "areaPercent",
        "area" if stacked => "areaStacked",
        "area" => "area",
        "circle" => "pie",
        "ring" => "doughnut",
        "scatter" => "scatter",
        "bubble" => "bubble",
        "radar" | "net" => "radar",
        "filled-radar" => "radarFilled",
        "stock" if candle || series >= 4 => "stockOHLC",
        "stock" => "stockHLC",
        "surface" if deep => "surface",
        "surface" => "contour",
        _ => match (vertical, stacked, percent) {
            (true, _, true) => "barPercent",
            (true, true, _) => "barStacked",
            (true, _, _) => "bar",
            (false, _, true) => "columnPercent",
            (false, true, _) => "columnStacked",
            _ => "column",
        },
    }
}

fn axis_props(o: Option<&Json>) -> String {
    let mut x = String::new();
    if let Some(v) = f(o, "min") {
        let _ = write!(x, " chart:minimum=\"{v}\"");
    }
    if let Some(v) = f(o, "max") {
        let _ = write!(x, " chart:maximum=\"{v}\"");
    }
    if let Some(v) = f(o, "major").filter(|v| *v > 0.0) {
        let _ = write!(x, " chart:interval-major=\"{v}\"");
    }
    let log = o.and_then(|v| v.get("log")).is_some_and(|l| l.as_bool() == Some(true) || l.as_f64().is_some_and(|n| n >= 2.0));
    let _ = write!(x, " chart:logarithmic=\"{log}\" chart:reverse-direction=\"{}\" chart:display-label=\"true\"", b(o, "reverse"));
    x
}

/// The chart object sub-document.
fn object_xml(book: &[std::sync::Arc<Sheet>], sheet: &Sheet, styles: &crate::model::Styles, c: &Chart) -> String {
    let kind = c.kind.as_str();
    let series = super::xlsx::chart_series(book, sheet, c, styles);
    let series = if matches!(kind, "treemap" | "sunburst") { crate::chartx::split_levels(crate::chartx::home_of(book, sheet, &series), styles, series).1 } else { series };
    let name = &sheet.name;
    // Where a reference of a series is: on the chart's sheet, on another one, or (values written in the chart) in the
    // table the object carries, a header row and then one row per point.
    let literals = series.iter().any(|s| s.literal);
    let place = |i: usize, k: usize| -> Option<String> {
        let sr = series.get(i)?;
        let r = [sr.name_ref, sr.cat_ref, Some(sr.val_ref)][k];
        if literals {
            let last = sr.vals.len().max(1) as u32;
            let c = i as u32 + 1;
            return Some(match k {
                0 => format!("local-table.${}$1", crate::addr::col_name(c)),
                1 => format!("local-table.$A$2:.$A${}", last + 1),
                _ => format!("local-table.${0}$2:.${0}${1}", crate::addr::col_name(c), last + 1),
            });
        }
        r.map(|r| of_range(sr.homes[k].as_deref().unwrap_or(name), r))
    };
    let percent = kind.ends_with("Percent");
    let stacked = kind.ends_with("Stacked") || percent;
    let class = class_of(kind);
    let view = crate::chartx::surface_view(c);
    let mut auto = String::new();
    let fill = |v: Option<&Json>| v.and_then(|v| v.as_str()).map(|c| format!("<style:graphic-properties draw:fill=\"solid\" draw:fill-color=\"{}\"/>", xml_escape(c))).unwrap_or_default();
    let _ = write!(auto, "<style:style style:name=\"ch\" style:family=\"chart\">{}</style:style>", fill(opt(c, "fill")));
    let _ = write!(auto, "<style:style style:name=\"wall\" style:family=\"chart\">{}</style:style>", fill(opt(c, "plotFill")));
    // True 3-D: the series stand one behind the other (deep), columns in a shape of their own.
    let true3d = matches!(kind, "column3D" | "bar3D" | "line3D" | "area3D" | "pie3D");
    let deep = if true3d && kind != "pie3D" { " chart:deep=\"true\"" } else { "" };
    let solid = match opt(c, "shape").and_then(Json::as_str) {
        Some(sh @ ("cylinder" | "cone" | "pyramid")) if true3d => format!(" chart:solid-type=\"{sh}\""),
        _ => String::new(),
    };
    let _ = write!(
        auto,
        "<style:style style:name=\"pa\" style:family=\"chart\"><style:chart-properties chart:stacked=\"{stacked}\" chart:percentage=\"{percent}\" chart:vertical=\"{}\" chart:japanese-candle-stick=\"{}\" chart:three-dimensional=\"{}\"{deep}{solid}/></style:style>",
        (kind.starts_with("bar") && !kind.ends_with("OfPie")) || kind == "funnel",
        kind.ends_with("OHLC"),
        true3d || opt(c, "depth").and_then(Json::as_bool) == Some(true) && (kind.starts_with("bar") || kind.starts_with("column") || kind.starts_with("pie")) || view.is_some_and(|v| !v.above)
    );
    let axes = opt(c, "axes");
    let (av, ac, asec) = (axes.and_then(|a| a.get("value")), axes.and_then(|a| a.get("category")), axes.and_then(|a| a.get("secondary")));
    let bars: String = [("gapWidth", "gap-width"), ("overlap", "overlap")].iter().filter_map(|(k, a)| Some(format!(" chart:{a}=\"{}\"", opt(c, k)?.as_f64()?.round()))).collect();
    let _ = write!(auto, "<style:style style:name=\"ax\" style:family=\"chart\"><style:chart-properties{}/></style:style>", axis_props(ac));
    let _ = write!(auto, "<style:style style:name=\"ay\" style:family=\"chart\"><style:chart-properties{}{}/></style:style>", axis_props(av), bars);
    let _ = write!(auto, "<style:style style:name=\"ay2\" style:family=\"chart\"><style:chart-properties{}/></style:style>", axis_props(asec));
    let labels = opt(c, "dataLabels").filter(|d| d.as_bool() != Some(false));
    let lo = labels.filter(|d| d.is_object());
    let label_props = labels
        .map(|_| {
            let any = lo.is_some_and(|o| ["value", "category", "series", "percent"].iter().any(|k| b(Some(o), k)));
            let val = lo.is_none() || !any || b(lo, "value");
            let number = match (val, b(lo, "percent")) {
                (true, true) => "value-and-percentage",
                (true, false) => "value",
                (false, true) => "percentage",
                _ => "none",
            };
            format!(" chart:data-label-number=\"{number}\" chart:data-label-text=\"{}\" loext:data-label-series=\"{}\"", b(lo, "category"), b(lo, "series"))
        })
        .unwrap_or_default();
    let so = |i: usize| opt(c, "seriesOptions").and_then(|a| a.get(i));
    let mut plot = String::new();
    // Stock with volume: the volume in columns on the first axis, the prices on the second.
    let volume = matches!(kind, "stockVHLC" | "stockVOHLC");
    let has_secondary = volume || (0..series.len()).any(|i| b(so(i), "secondary"));
    // Axes.
    if !matches!(class, "chart:circle" | "chart:ring") {
        let cat = place(0, 1).map(|r| format!("<chart:categories table:cell-range-address=\"{}\"/>", xml_escape(&r))).unwrap_or_default();
        let title = |o: Option<&Json>| s(o, "title").map(|t| format!("<chart:title><text:p>{}</text:p></chart:title>", xml_escape(t))).unwrap_or_default();
        let grid = |o: Option<&Json>, d: bool| if o.and_then(|v| v.get("gridlines")).and_then(|v| v.as_bool()).unwrap_or(d) { "<chart:grid chart:class=\"major\"/>" } else { "" };
        let _ = write!(plot, "<chart:axis chart:dimension=\"x\" chart:name=\"primary-x\" chart:style-name=\"ax\">{}{cat}{}</chart:axis>", title(ac), grid(ac, false));
        let _ = write!(plot, "<chart:axis chart:dimension=\"y\" chart:name=\"primary-y\" chart:style-name=\"ay\">{}{}</chart:axis>", title(av), grid(av, true));
        if has_secondary {
            let _ = write!(plot, "<chart:axis chart:dimension=\"y\" chart:name=\"secondary-y\" chart:style-name=\"ay2\">{}</chart:axis>", title(asec));
        }
    }
    let step = if kind == "bubble" { 2 } else { 1 };
    for i in (0..series.len()).step_by(step) {
        let o = so(i);
        let color = s(o, "color").map(str::to_string).or_else(|| c.colors.as_ref().and_then(|v| v.get(i).cloned()));
        let mut props = label_props.clone();
        if b(o, "smooth") {
            props.push_str(" chart:interpolation=\"cubic-spline\"");
        }
        match o.and_then(|v| v.get("marker")).and_then(|v| v.as_bool()) {
            Some(true) => props.push_str(" chart:symbol-type=\"automatic\""),
            Some(false) => props.push_str(" chart:symbol-type=\"none\""),
            None => {}
        }
        let eb = o.and_then(|v| v.get("errorBars")).filter(|e| s(Some(e), "type").is_some());
        let mut err_el = String::new();
        if let Some(e) = eb {
            let e = Some(e);
            let dir = s(e, "direction").unwrap_or("both");
            let (up, low) = (dir != "minus", dir != "plus");
            let cat = match s(e, "type").unwrap_or("fixed") {
                "percent" => format!("chart:error-category=\"percentage\" chart:error-percentage=\"{}\"", f(e, "value").unwrap_or(5.0)),
                "stdDev" => format!("chart:error-category=\"standard-deviation\" chart:error-margin=\"{}\"", f(e, "value").unwrap_or(1.0)),
                "stdErr" => "chart:error-category=\"standard-error\"".to_string(),
                "custom" => {
                    let rng = |k: &str| s(e, k).and_then(crate::chartx::split_ref).map(|(away, r)| of_range(away.as_deref().unwrap_or(name), r));
                    let mut a = String::from("chart:error-category=\"cell-range\"");
                    if let Some(p) = rng("plus") {
                        let _ = write!(a, " chart:error-upper-range=\"{}\"", xml_escape(&p));
                    }
                    if let Some(m) = rng("minus") {
                        let _ = write!(a, " chart:error-lower-range=\"{}\"", xml_escape(&m));
                    }
                    a
                }
                _ => {
                    let v = f(e, "value").unwrap_or(1.0);
                    format!("chart:error-category=\"constant\" chart:error-upper-limit=\"{v}\" chart:error-lower-limit=\"{v}\"")
                }
            };
            let _ = write!(auto, "<style:style style:name=\"e{i}\" style:family=\"chart\"><style:chart-properties {cat} chart:error-upper-indicator=\"{up}\" chart:error-lower-indicator=\"{low}\"/></style:style>");
            let _ = write!(err_el, "<chart:error-indicator chart:style-name=\"e{i}\" chart:dimension=\"y\"/>");
        }
        let tr = o.and_then(|v| v.get("trendline")).filter(|t| s(Some(t), "type").is_some());
        let mut trend_el = String::new();
        if let Some(t) = tr {
            let t = Some(t);
            let ty = match s(t, "type").unwrap_or("linear") {
                "exponential" => "exponential",
                "logarithmic" => "logarithmic",
                "polynomial" => "polynomial",
                "power" => "power",
                "movingAverage" => "moving-average",
                _ => "linear",
            };
            let _ = write!(
                auto,
                "<style:style style:name=\"r{i}\" style:family=\"chart\"><style:chart-properties chart:regression-type=\"{ty}\" loext:regression-max-degree=\"{}\" loext:regression-period=\"{}\" loext:regression-extrapolate-forward=\"{}\" loext:regression-extrapolate-backward=\"{}\"/></style:style>",
                f(t, "order").unwrap_or(2.0) as u32,
                f(t, "period").unwrap_or(2.0) as u32,
                f(t, "forward").unwrap_or(0.0),
                f(t, "backward").unwrap_or(0.0)
            );
            let _ = write!(
                trend_el,
                "<chart:regression-curve chart:style-name=\"r{i}\"><chart:equation chart:display-equation=\"{}\" chart:display-r-square=\"{}\"/></chart:regression-curve>",
                b(t, "showEquation"),
                b(t, "showR2")
            );
        }
        let gp = color.map(|c| format!("<style:graphic-properties draw:fill=\"solid\" draw:fill-color=\"{0}\" svg:stroke-color=\"{0}\"/>", xml_escape(&c))).unwrap_or_default();
        let _ = write!(auto, "<style:style style:name=\"s{i}\" style:family=\"chart\"><style:chart-properties{props}/>{gp}</style:style>");
        let mut attrs = format!("chart:style-name=\"s{i}\" chart:values-cell-range-address=\"{}\"", xml_escape(&place(i, 2).unwrap_or_default()));
        let mut domains = String::new();
        if kind == "bubble" {
            // Bubble: the values are the sizes; the first domain is y, the second x.
            let size = if i + 1 < series.len() { i + 1 } else { i };
            attrs = format!("chart:style-name=\"s{i}\" chart:values-cell-range-address=\"{}\"", xml_escape(&place(size, 2).unwrap_or_default()));
            let _ = write!(domains, "<chart:domain table:cell-range-address=\"{}\"/>", xml_escape(&place(i, 2).unwrap_or_default()));
            if let Some(r) = place(i, 1) {
                let _ = write!(domains, "<chart:domain table:cell-range-address=\"{}\"/>", xml_escape(&r));
            }
        } else if kind == "scatter" {
            if let Some(r) = place(i, 1) {
                let _ = write!(domains, "<chart:domain table:cell-range-address=\"{}\"/>", xml_escape(&r));
            }
        }
        if let Some(r) = place(i, 0) {
            let _ = write!(attrs, " chart:label-cell-address=\"{}\"", xml_escape(&r));
        }
        if kind == "combo" {
            let ty = s(o, "type").unwrap_or(if i == 0 { "column" } else { "line" });
            let _ = write!(attrs, " chart:class=\"{}\"", match ty {
                "line" => "chart:line",
                "area" => "chart:area",
                _ => "chart:bar",
            });
        }
        if volume && i == 0 {
            attrs.push_str(" chart:class=\"chart:bar\" chart:attached-axis=\"primary-y\"");
        } else if volume || b(o, "secondary") {
            attrs.push_str(" chart:attached-axis=\"secondary-y\"");
        } else if !matches!(class, "chart:circle" | "chart:ring") {
            attrs.push_str(" chart:attached-axis=\"primary-y\"");
        }
        let _ = write!(plot, "<chart:series {attrs}>{domains}{trend_el}{err_el}</chart:series>");
    }
    if !matches!(class, "chart:circle" | "chart:ring") {
        plot.push_str("<chart:wall chart:style-name=\"wall\"/>");
    }
    let range = crate::chartx::split_ref(&c.data).map(|(s, r)| format!(" table:cell-range-address=\"{}\"", xml_escape(&of_range(s.as_deref().unwrap_or(name), r)))).unwrap_or_default();
    let title = if c.title.is_empty() { String::new() } else { format!("<chart:title><text:p>{}</text:p></chart:title>", xml_escape(&c.title)) };
    let legend = match c.legend.as_str() {
        "none" => String::new(),
        p => format!(
            "<chart:legend chart:legend-position=\"{}\" style:legend-expansion=\"high\"/>",
            match p {
                "bottom" => "bottom",
                "top" => "top",
                "left" => "start",
                _ => "end",
            }
        ),
    };
    // The values written in the chart.
    let mut table = String::new();
    if literals {
        let text = |t: &str| format!("<table:table-cell office:value-type=\"string\"><text:p>{}</text:p></table:table-cell>", xml_escape(t));
        let rows = series.iter().map(|s| s.vals.len()).max().unwrap_or(0);
        let _ = write!(table, "<table:table table:name=\"local-table\"><table:table-header-columns><table:table-column/></table:table-header-columns><table:table-columns><table:table-column table:number-columns-repeated=\"{}\"/></table:table-columns><table:table-header-rows><table:table-row><table:table-cell/>{}</table:table-row></table:table-header-rows><table:table-rows>", series.len(), series.iter().map(|s| text(&s.name)).collect::<String>());
        for r in 0..rows {
            let _ = write!(table, "<table:table-row>{}", text(series[0].cats.get(r).map_or("", |s| s)));
            for s in &series {
                match s.vals.get(r).copied().flatten() {
                    Some(v) => {
                        let _ = write!(table, "<table:table-cell office:value-type=\"float\" office:value=\"{v}\"><text:p>{v}</text:p></table:table-cell>");
                    }
                    None => table.push_str("<table:table-cell/>"),
                }
            }
            table.push_str("</table:table-row>");
        }
        table.push_str("</table:table-rows></table:table>");
    }
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<office:document-content{OBJ_NS}><office:automatic-styles>{auto}</office:automatic-styles><office:body><office:chart>\
         <chart:chart svg:width=\"{}\" svg:height=\"{}\" chart:class=\"{}\" chart:style-name=\"ch\">{title}{legend}\
         <chart:plot-area chart:style-name=\"pa\"{range} chart:data-source-has-labels=\"{}\">{plot}</chart:plot-area>{table}</chart:chart></office:chart></office:body></office:document-content>",
        cm(c.w.max(50.0)),
        cm(c.h.max(50.0)),
        if view.is_some() { "chart:surface" } else { class },
        if c.headers { "both" } else { "none" }
    )
}

/// The table:shapes element of a sheet with its charts; the chart objects go into `objects` as (path, xml).
/// `more`: shapes that are on the table rather than in a cell.
pub(crate) fn shapes_xml(wb: &Workbook, si: usize, objects: &mut Vec<(String, String)>, more: &str) -> String {
    let sheet = &wb.doc.sheets[si];
    if sheet.charts.is_empty() && more.is_empty() {
        return String::new();
    }
    let mut x = String::from("<table:shapes>");
    for c in &sheet.charts {
        let n = objects.len() + 1;
        let dir = format!("Object {n}");
        objects.push((format!("{dir}/content.xml"), object_xml(&wb.doc.sheets, sheet, &wb.styles, c)));
        let notify = crate::chartx::split_ref(&c.data).map(|(s, r)| format!(" draw:notify-on-update-of-ranges=\"{}\"", xml_escape(&of_range(s.as_deref().unwrap_or(&sheet.name), r)))).unwrap_or_default();
        let own = serde_json::to_string(c).unwrap_or_default();
        let _ = write!(
            x,
            "<draw:frame draw:z-index=\"{}\" draw:name=\"{}\" svg:width=\"{}\" svg:height=\"{}\" svg:x=\"{}\" svg:y=\"{}\" omni:chart=\"{}\"><draw:object{notify} xlink:href=\"./{dir}\" xlink:type=\"simple\" xlink:show=\"embed\" xlink:actuate=\"onLoad\"/></draw:frame>",
            n - 1,
            xml_escape(if c.id.is_empty() { "Chart" } else { &c.id }),
            cm(c.w.max(50.0)),
            cm(c.h.max(50.0)),
            cm(c.x),
            cm(c.y),
            xml_escape(&own)
        );
    }
    x.push_str(more);
    x.push_str("</table:shapes>");
    x
}

/// The manifest with the chart objects' entries.
pub(crate) fn manifest_with(manifest: &str, objects: &[(String, String)]) -> String {
    let mut extra = String::new();
    for (path, _) in objects {
        let dir = path.trim_end_matches("/content.xml");
        let _ = write!(
            extra,
            "<manifest:file-entry manifest:full-path=\"{0}/\" manifest:version=\"1.3\" manifest:media-type=\"application/vnd.oasis.opendocument.chart\"/><manifest:file-entry manifest:full-path=\"{0}/content.xml\" manifest:media-type=\"text/xml\"/>",
            xml_escape(dir)
        );
    }
    manifest.replace("</manifest:manifest>", &format!("{extra}</manifest:manifest>"))
}

// ───────────────────────── reading

fn styles_of<'a, 'i>(root: Node<'a, 'i>) -> std::collections::HashMap<String, Node<'a, 'i>> {
    root.descendants().filter(|n| n.tag_name().name() == "style" && attr(*n, "family") == Some("chart")).filter_map(|n| attr(n, "name").map(|k| (k.to_string(), n))).collect()
}

fn prop<'a>(st: Option<&Node<'a, '_>>, name: &str) -> Option<&'a str> {
    let n = st?;
    n.children().filter(|c| c.is_element()).find_map(|c| attr(c, name))
}

fn local_rect(addr: &str) -> Option<Rect> {
    read_range(addr.split_whitespace().next().unwrap_or("")).map(|(_, r)| r)
}

/// The values of the table a chart object carries, row by row with its header row.
fn local_table(ch: Node) -> Vec<Vec<Json>> {
    let Some(t) = child(ch, "table") else { return Vec::new() };
    t.descendants()
        .filter(|n| n.tag_name().name() == "table-row")
        .take(100_000)
        .map(|r| {
            children(r, "table-cell")
                .map(|c| match attr(c, "value-type") {
                    Some("float" | "percentage" | "currency") => attr(c, "value").and_then(|v| v.parse::<f64>().ok()).map_or(Json::Null, |v| json!(v)),
                    Some("string") => json!(c.descendants().filter(|n| n.is_text()).filter_map(|n| n.text()).collect::<String>().trim()),
                    _ => Json::Null,
                })
                .collect()
        })
        .collect()
}

/// A range address as the page writes references.
fn own_ref(addr: &str) -> Option<String> {
    read_range(addr.split_whitespace().next().unwrap_or("")).map(|(s, r)| crate::chartx::join_ref(s.as_deref(), &r))
}

/// What each series of a chart object refers to, for `chartx::settle`. The object's own table (`local-table`) holds
/// the values of charts without cells.
fn read_refs(ch: Node, plot: Node, sers: &[Node], class: &str) -> Vec<Json> {
    let cats = plot.descendants().find(|n| n.tag_name().name() == "categories").and_then(|n| attr(n, "cell-range-address"));
    let table = local_table(ch);
    let given = |addr: Option<&str>| -> Option<Vec<Json>> {
        let (s, r) = read_range(addr?)?;
        if s.as_deref() != Some("local-table") {
            return None;
        }
        let one = |row: u32, c: u32| table.get(row as usize).and_then(|l| l.get(c as usize)).cloned().unwrap_or(Json::Null);
        Some((r.r1..=r.r2).take(100_000).flat_map(|row| (r.c1..=r.c2.min(r.c1 + 1000)).map(move |c| (row, c))).map(|(row, c)| one(row, c)).collect())
    };
    let put = |o: &mut Json, k: &str, list: &str, addr: Option<&str>| match given(addr) {
        Some(l) => o[list] = json!(l),
        None => o[k] = json!(addr.and_then(own_ref)),
    };
    let mut refs: Vec<Json> = Vec::new();
    for ser in sers {
        let mut o = json!({});
        let label = attr(*ser, "label-cell-address");
        match given(label) {
            Some(l) => o["name"] = l.first().map_or(Json::Null, |v| json!(v.as_str().map_or(v.to_string(), String::from))),
            None => o["nameRef"] = json!(label.and_then(own_ref)),
        }
        let domains: Vec<&str> = children(*ser, "domain").filter_map(|d| attr(d, "cell-range-address")).collect();
        let cat = domains.last().copied().filter(|_| class != "chart:bubble" || domains.len() > 1).or(cats);
        put(&mut o, "cats", "catsList", cat);
        let values = attr(*ser, "values-cell-range-address");
        if class == "chart:bubble" && !domains.is_empty() {
            let mut size = json!({});
            put(&mut size, "cats", "catsList", cat);
            put(&mut size, "values", "valuesList", values);
            put(&mut o, "values", "valuesList", Some(domains[0]));
            refs.push(o);
            refs.push(size);
        } else {
            put(&mut o, "values", "valuesList", values);
            refs.push(o);
        }
    }
    refs
}

/// A chart from an object sub-document (when the frame has no copy of our own).
fn read_object(text: &str, id: String, bx: (f64, f64, f64, f64)) -> Option<Chart> {
    let xml = parse_xml(text).ok()?;
    let root = xml.root_element();
    let st = styles_of(root);
    let ch = root.descendants().find(|n| n.tag_name().name() == "chart" && n.tag_name().namespace().is_some_and(|ns| ns.contains(":chart:")))?;
    let class = attr(ch, "class").unwrap_or("chart:bar");
    let plot = child(ch, "plot-area")?;
    let pst = attr(plot, "style-name").and_then(|k| st.get(k));
    let yes = |k: &str| prop(pst, k) == Some("true");
    let sers: Vec<Node> = children(plot, "series").collect();
    let mut kind = kind_of(class, yes("stacked"), yes("percentage"), yes("vertical"), sers.len(), yes("japanese-candle-stick"), yes("three-dimensional")).to_string();
    // Series one behind the other: true 3-D; a stock chart with columns: the volume.
    let true3d = yes("three-dimensional") && yes("deep") && matches!(kind.as_str(), "column" | "bar" | "line" | "lineMarkers" | "area");
    if true3d {
        kind = format!("{}3D", kind.trim_end_matches("Markers"));
    }
    let volume = class == "chart:stock" && sers.first().and_then(|s| attr(*s, "class")) == Some("chart:bar");
    if volume {
        kind = if yes("japanese-candle-stick") || sers.len() >= 5 { "stockVOHLC".into() } else { "stockVHLC".into() };
    }
    let mut rects: Vec<Rect> = Vec::new();
    if let Some(r) = attr(plot, "cell-range-address").and_then(local_rect) {
        rects.push(r);
    }
    let mut opts: Vec<Json> = Vec::new();
    let mut combo = false;
    let mut labels: Option<Json> = None;
    for (i, ser) in sers.iter().enumerate() {
        for k in ["values-cell-range-address", "label-cell-address"] {
            if let Some(r) = attr(*ser, k).and_then(local_rect) {
                rects.push(r);
            }
        }
        for d in children(*ser, "domain") {
            if let Some(r) = attr(d, "cell-range-address").and_then(local_rect) {
                rects.push(r);
            }
        }
        let sst = attr(*ser, "style-name").and_then(|k| st.get(k));
        let mut o = Map::new();
        if let Some(sc) = attr(*ser, "class").filter(|c| *c != class && !volume) {
            combo = true;
            o.insert("type".into(), json!(match sc { "chart:line" => "line", "chart:area" => "area", _ => "column" }));
        }
        if attr(*ser, "attached-axis") == Some("secondary-y") && !volume {
            combo = combo || i > 0;
            o.insert("secondary".into(), json!(true));
        }
        if prop(sst, "interpolation").is_some_and(|v| v != "none") {
            o.insert("smooth".into(), json!(true));
        }
        if let Some(rc) = child(*ser, "regression-curve") {
            let rst = attr(rc, "style-name").and_then(|k| st.get(k));
            let ty = match prop(rst, "regression-type").unwrap_or("linear") {
                "exponential" => "exponential",
                "logarithmic" => "logarithmic",
                "polynomial" => "polynomial",
                "power" => "power",
                "moving-average" => "movingAverage",
                _ => "linear",
            };
            let mut t = Map::new();
            t.insert("type".into(), json!(ty));
            if ty == "polynomial" {
                if let Some(v) = prop(rst, "regression-max-degree").and_then(|v| v.parse::<f64>().ok()) {
                    t.insert("order".into(), json!(v));
                }
            }
            if ty == "movingAverage" {
                if let Some(v) = prop(rst, "regression-period").and_then(|v| v.parse::<f64>().ok()) {
                    t.insert("period".into(), json!(v));
                }
            }
            if let Some(eq) = child(rc, "equation") {
                if attr(eq, "display-equation") == Some("true") {
                    t.insert("showEquation".into(), json!(true));
                }
                if attr(eq, "display-r-square") == Some("true") {
                    t.insert("showR2".into(), json!(true));
                }
            }
            o.insert("trendline".into(), Json::Object(t));
        }
        if let Some(ei) = child(*ser, "error-indicator") {
            let est = attr(ei, "style-name").and_then(|k| st.get(k));
            let num = |k: &str| prop(est, k).and_then(|v| v.parse::<f64>().ok());
            let mut e = Map::new();
            match prop(est, "error-category").unwrap_or("none") {
                "percentage" => {
                    e.insert("type".into(), json!("percent"));
                    e.insert("value".into(), json!(num("error-percentage").unwrap_or(5.0)));
                }
                "standard-deviation" => {
                    e.insert("type".into(), json!("stdDev"));
                    e.insert("value".into(), json!(num("error-margin").unwrap_or(1.0)));
                }
                "standard-error" => {
                    e.insert("type".into(), json!("stdErr"));
                }
                "cell-range" => {
                    e.insert("type".into(), json!("custom"));
                    for (k, a) in [("plus", "error-upper-range"), ("minus", "error-lower-range")] {
                        if let Some(r) = prop(est, a).and_then(local_rect) {
                            e.insert(k.into(), json!(r.a1()));
                        }
                    }
                }
                "constant" => {
                    e.insert("type".into(), json!("fixed"));
                    e.insert("value".into(), json!(num("error-upper-limit").unwrap_or(1.0)));
                }
                _ => {}
            }
            let (up, low) = (prop(est, "error-upper-indicator") != Some("false"), prop(est, "error-lower-indicator") != Some("false"));
            if up != low {
                e.insert("direction".into(), json!(if up { "plus" } else { "minus" }));
            }
            if e.contains_key("type") {
                o.insert("errorBars".into(), Json::Object(e));
            }
        }
        if labels.is_none() {
            let number = prop(sst, "data-label-number").unwrap_or("none");
            let text = prop(sst, "data-label-text") == Some("true");
            let series = prop(sst, "data-label-series") == Some("true");
            if number != "none" || text || series {
                let mut m = Map::new();
                if number.starts_with("value") {
                    m.insert("value".into(), json!(true));
                }
                if number.contains("percentage") {
                    m.insert("percent".into(), json!(true));
                }
                if text {
                    m.insert("category".into(), json!(true));
                }
                if series {
                    m.insert("series".into(), json!(true));
                }
                labels = Some(Json::Object(m));
            }
        }
        opts.push(Json::Object(o));
    }
    if combo {
        kind = "combo".into();
        let base = match class.trim_start_matches("chart:") {
            "line" => "line",
            "area" => "area",
            _ => "column",
        };
        for o in &mut opts {
            if let Some(m) = o.as_object_mut() {
                m.entry("type").or_insert_with(|| json!(base));
            }
        }
    }
    let mut extra = Map::new();
    if opts.iter().any(|o| o.as_object().is_some_and(|m| !m.is_empty())) {
        while opts.last().is_some_and(|o| o.as_object().is_some_and(|m| m.is_empty())) {
            opts.pop();
        }
        extra.insert("seriesOptions".into(), Json::Array(opts));
    }
    if let Some(l) = labels {
        extra.insert("dataLabels".into(), l);
    }
    let refs = read_refs(ch, plot, &sers, class);
    if !refs.is_empty() {
        extra.insert(crate::chartx::READ_REFS.into(), Json::Array(refs));
    }
    // Axes.
    let mut axes = Map::new();
    for ax in children(plot, "axis") {
        let key = match attr(ax, "name") {
            Some("secondary-y") => "secondary",
            _ if attr(ax, "dimension") == Some("x") => "category",
            _ => "value",
        };
        let ast = attr(ax, "style-name").and_then(|k| st.get(k));
        let mut m = Map::new();
        for (k, a) in [("min", "minimum"), ("max", "maximum"), ("major", "interval-major")] {
            if let Some(v) = prop(ast, a).and_then(|v| v.parse::<f64>().ok()) {
                m.insert(k.into(), json!(v));
            }
        }
        if prop(ast, "logarithmic") == Some("true") {
            m.insert("log".into(), json!(10.0));
        }
        if prop(ast, "reverse-direction") == Some("true") {
            m.insert("reverse".into(), json!(true));
        }
        if let Some(t) = child(ax, "title") {
            let text: String = t.descendants().filter(|n| n.is_text()).filter_map(|n| n.text()).collect();
            if !text.is_empty() {
                m.insert("title".into(), json!(text));
            }
        }
        let grid = children(ax, "grid").any(|g| attr(g, "class") != Some("minor"));
        if grid != (key != "category") && key != "secondary" {
            m.insert("gridlines".into(), json!(grid));
        }
        if !m.is_empty() {
            axes.insert(key.into(), Json::Object(m));
        }
    }
    if !axes.is_empty() {
        extra.insert("axes".into(), Json::Object(axes));
    }
    let gfill = |n: Option<&Node>| -> Option<String> {
        let n = n?;
        n.children().filter(|c| c.is_element()).find(|c| attr(*c, "fill") == Some("solid")).and_then(|c| attr(c, "fill-color")).map(String::from)
    };
    if let Some(cf) = gfill(attr(ch, "style-name").and_then(|k| st.get(k))) {
        extra.insert("fill".into(), json!(cf));
    }
    if let Some(wf) = gfill(child(plot, "wall").and_then(|w| attr(w, "style-name")).and_then(|k| st.get(k))) {
        extra.insert("plotFill".into(), json!(wf));
    }
    if true3d {
        if let Some(sh) = prop(pst, "solid-type").filter(|v| matches!(*v, "cylinder" | "cone" | "pyramid")) {
            extra.insert("shape".into(), json!(sh));
        }
    } else if prop(attr(plot, "style-name").and_then(|k| st.get(k)), "three-dimensional") == Some("true") && !matches!(kind.as_str(), "line" | "lineMarkers" | "area" | "areaStacked") {
        extra.insert("depth".into(), json!(true));
    }
    if kind.starts_with("column") || kind.starts_with("bar") {
        let y = children(plot, "axis").find(|a| attr(*a, "dimension") == Some("y")).and_then(|a| attr(a, "style-name")).and_then(|k| st.get(k));
        for (a, k) in [("gap-width", "gapWidth"), ("overlap", "overlap")] {
            let usual = if k == "gapWidth" { 100.0 } else if kind.ends_with("Stacked") || kind.ends_with("Percent") { 100.0 } else { 0.0 };
            if let Some(v) = prop(y, a).and_then(|v| v.parse::<f64>().ok()).filter(|v| *v != usual) {
                extra.insert(k.into(), json!(v));
            }
        }
    }
    let data = rects.iter().copied().reduce(|a, b| Rect::new(a.r1.min(b.r1), a.c1.min(b.c1), a.r2.max(b.r2), a.c2.max(b.c2))).map(|r| r.a1()).unwrap_or_default();
    let title = child(ch, "title").map(|t| t.descendants().filter(|n| n.is_text()).filter_map(|n| n.text()).collect::<String>()).unwrap_or_default();
    let legend = match child(ch, "legend").map(|l| attr(l, "legend-position").unwrap_or("end")) {
        Some("bottom") => "bottom",
        Some("top") => "top",
        Some("start") => "left",
        Some(_) => "right",
        None => "none",
    };
    let first_val = sers.first().and_then(|s| attr(*s, "values-cell-range-address")).and_then(local_rect);
    Some(Chart {
        id,
        kind,
        title,
        data,
        series_in_rows: first_val.is_some_and(|r| r.rows() == 1 && r.cols() > 1),
        headers: attr(plot, "data-source-has-labels").is_none_or(|v| v != "none"),
        x: bx.0,
        y: bx.1,
        w: bx.2,
        h: bx.3,
        legend: legend.into(),
        colors: None,
        extra,
    })
}

/// The chart of a frame (`origin`: px of the cell it is in); false when it holds something else.
pub(crate) fn read_frame(zip: &mut ZipIn, fr: Node, sheet: &mut Sheet, origin: (f64, f64)) -> bool {
    let Some(obj) = child(fr, "object") else { return false };
    let bx = (attr(fr, "x").map(px).unwrap_or(0.0) + origin.0, attr(fr, "y").map(px).unwrap_or(0.0) + origin.1, attr(fr, "width").map(px).unwrap_or(400.0), attr(fr, "height").map(px).unwrap_or(250.0));
    let id = format!("c{}", sheet.charts.len() + 1);
    let own = fr.attributes().find(|a| a.name() == "chart" && a.namespace() == Some("urn:myomnidocs:xmlns:spreadsheet:1.0")).and_then(|a| serde_json::from_str::<Chart>(a.value()).ok());
    if let Some(mut c) = own {
        (c.x, c.y, c.w, c.h) = bx;
        c.extra.remove(crate::chartx::READ_REFS);
        if c.id.is_empty() {
            c.id = id;
        }
        sheet.charts.push(c);
        return true;
    }
    let Some(href) = obj.attributes().find(|a| a.name() == "href").map(|a| a.value().trim_start_matches("./").trim_end_matches('/').to_string()) else { return false };
    let Some(text) = zip.text(&format!("{href}/content.xml")) else { return false };
    match read_object(&text, id, bx) {
        Some(c) => {
            sheet.charts.push(c);
            true
        }
        None => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn book() -> Workbook {
        let mut wb = Workbook::new("en");
        let rows: [[&str; 4]; 5] = [["Name", "Q1", "Q2", "Q3"], ["A", "10", "20", "5"], ["B", "30", "5", "8"], ["C", "12", "9", "7"], ["D", "4", "15", "6"]];
        for (r, row) in rows.iter().enumerate() {
            for (c, v) in row.iter().enumerate() {
                wb.set_input(0, r as u32, c as u32, v).unwrap();
            }
        }
        wb.recalc_all();
        wb
    }

    fn chart(id: &str, kind: &str, extra: Json) -> Chart {
        Chart { id: id.into(), kind: kind.into(), title: kind.into(), data: "A1:D5".into(), headers: true, x: 20.0, y: 40.0, w: 400.0, h: 250.0, legend: "bottom".into(), extra: extra.as_object().cloned().unwrap_or_default(), ..Default::default() }
    }

    fn charts() -> Vec<Chart> {
        vec![
            chart(
                "combo",
                "combo",
                json!({
                    "seriesOptions": [
                        { "type": "column", "trendline": { "type": "polynomial", "order": 3.0, "showEquation": true, "showR2": true } },
                        { "type": "line", "secondary": true, "smooth": true, "errorBars": { "type": "percent", "value": 10.0 } },
                        { "type": "area", "errorBars": { "type": "custom", "plus": "B2:B5", "minus": "C2:C5" } }
                    ],
                    "dataLabels": { "value": true, "category": true },
                    "axes": { "value": { "min": 0.0, "max": 40.0, "major": 10.0, "title": "Value" }, "category": { "title": "Name", "reverse": true }, "secondary": { "max": 30.0 } },
                    "fill": "#fafafa", "plotFill": "#eeeeee"
                }),
            ),
            chart("pct", "barPercent", json!({})),
            chart("stk", "lineStacked", json!({})),
            chart("rad", "radarFilled", json!({})),
            chart("bub", "bubble", json!({})),
            chart("ohlc", "stockOHLC", json!({})),
            chart("ring", "doughnut", json!({})),
            chart("tree", "treemap", json!({})),
        ]
    }

    #[test]
    fn exact_round_trip_and_valid_parts() {
        let mut wb = book();
        wb.doc.sheet_mut(0).charts = charts();
        let bytes = super::super::ods::write(&wb).unwrap();
        let mut zip = ZipIn::open(&bytes).unwrap();
        let manifest = zip.text("META-INF/manifest.xml").unwrap();
        assert_eq!(manifest.matches("application/vnd.oasis.opendocument.chart").count(), 8);
        for n in 1..=8 {
            parse_xml(&zip.text(&format!("Object {n}/content.xml")).unwrap()).unwrap();
        }
        let l = super::super::ods::read(&bytes).unwrap();
        let got = &l.doc.sheets[0].charts;
        let want = charts();
        assert_eq!(got.len(), want.len());
        for (g, w) in got.iter().zip(&want) {
            assert_eq!((g.kind.as_str(), &g.extra, g.data.as_str()), (w.kind.as_str(), &w.extra, w.data.as_str()));
            assert!((g.x - w.x).abs() < 1.0 && (g.w - w.w).abs() < 1.0);
        }
    }

    #[test]
    fn true_3d_and_volume_objects_read_without_our_copy() {
        let wb = book();
        let s = &wb.doc.sheets[0];
        for (kind, extra) in [("column3D", json!({ "shape": "cone" })), ("bar3D", json!({})), ("line3D", json!({})), ("area3D", json!({})), ("stockVHLC", json!({}))] {
            let c = chart("x", kind, extra.clone());
            let xml = object_xml(&wb.doc.sheets, s, &wb.styles, &c);
            let back = read_object(&xml, "x".into(), (0.0, 0.0, 400.0, 250.0)).unwrap();
            assert_eq!(back.kind, kind, "{xml}");
            for (k, v) in extra.as_object().unwrap() {
                assert_eq!(&back.extra[k], v, "{kind} {k}");
            }
            assert!(!back.extra.contains_key("depth") && back.extra.get("seriesOptions").is_none(), "{kind}: {:?}", back.extra);
        }
    }

    #[test]
    fn objects_read_without_our_copy() {
        let wb = book();
        let s = &wb.doc.sheets[0];
        for c in charts() {
            let xml = object_xml(&wb.doc.sheets, s, &wb.styles, &c);
            let back = crate::chartx::settled(&wb, read_object(&xml, "x".into(), (0.0, 0.0, 400.0, 250.0)).unwrap());
            let want = match c.kind.as_str() {
                "treemap" => "column",
                k => k,
            };
            assert_eq!(back.kind, want);
            assert_eq!(back.title, c.title);
            if c.kind == "combo" {
                assert_eq!(back.extra, c.extra);
            }
        }
    }
}
