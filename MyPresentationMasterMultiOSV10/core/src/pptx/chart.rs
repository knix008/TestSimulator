//! Charts (package charts): model `chart` ⇄ DrawingML chart part (`c:chartSpace`) for the classic
//! kinds — column / bar (clustered, stacked, 100 %, 3-D with shapes), line (markers, stacked, 100 %,
//! 3-D), area (stacked, 100 %, 3-D), pie / 3-D pie, doughnut, pie of pie / bar of pie, scatter (all
//! styles), bubble (3-D), radar (standard / marker / filled), stock (HLC, OHLC, VHLC, VOHLC), surface
//! (3-D, wireframe, contour) and combo (one plot group per series type, secondary axes) — with
//! titles, axes (scaling, log, reverse, number formats, crossing, tick marks, label positions,
//! gridlines, axis titles), legend, data labels (chart, series and point level), data table, error
//! bars, trendlines, up/down bars, high-low / drop / series lines, per-point formatting and the
//! 3-D view. Office 2016 chartex kinds live in `chartex.rs`.
//!
//! Data is cached in the chart XML and written to an embedded workbook (`chart_grid` →
//! crate::xlsx) so PowerPoint's "Edit Data" works; import reads the caches and falls back to the
//! embedded workbook through the `c:f` formulas. Model reference: Architecture.md § Extension: charts.

use crate::json::*;
use crate::xlsx::Cell;
use crate::xml::{esc, Node};
use serde_json::{json, Map, Value};
use std::fmt::Write as _;

// ───────────────────────────────────────────────────────────────────────────── shared helpers

pub(crate) fn cat_strings(chart: &Value) -> Vec<String> {
    arr(chart, "categories").iter().map(|c| match c { Value::String(s) => s.clone(), Value::Null => String::new(), o => o.to_string() }).collect()
}
pub(crate) fn n_cats(chart: &Value) -> usize {
    cat_strings(chart).len().max(arr(chart, "series").iter().map(|s| arr(s, "values").len()).max().unwrap_or(0))
}
pub(crate) fn value_of(v: &Value) -> Option<f64> {
    match v {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.trim().parse().ok(),
        _ => None,
    }
}
pub(crate) fn col_letter(i: usize) -> String {
    crate::xlsx::col_letter(i)
}
pub(crate) fn num_str(v: f64) -> String {
    if v == v.trunc() && v.abs() < 1e15 {
        format!("{}", v as i64)
    } else {
        format!("{v}")
    }
}
fn kind_of(chart: &Value) -> &str {
    sd(chart, "kind", "column")
}
fn levels_of(chart: &Value) -> usize {
    if matches!(kind_of(chart), "treemap" | "sunburst") {
        arr(chart, "catLevels").len()
    } else {
        0
    }
}
/// Sheet layout: "plain" (A = categories, B… = series), "bubble" (Y + Size per series), "tree"
/// (level columns, leaf, values). Same as src/js/charts/sheet.js.
pub(crate) fn layout_of(chart: &Value) -> &'static str {
    match kind_of(chart) {
        "bubble" => "bubble",
        "treemap" | "sunburst" if !arr(chart, "catLevels").is_empty() => "tree",
        _ => "plain",
    }
}
/// Column of series `i`'s values (0-based) and of its bubble sizes.
pub(crate) fn val_col(chart: &Value, i: usize) -> usize {
    match layout_of(chart) {
        "bubble" => 1 + 2 * i,
        "tree" => levels_of(chart) + 1 + i,
        _ => 1 + i,
    }
}
pub(crate) fn cat_col(chart: &Value) -> usize {
    levels_of(chart)
}

/// Sheet1 of a chart (see `layout_of`).
pub fn chart_grid(chart: &Value) -> Vec<Vec<Cell>> {
    let kind = kind_of(chart);
    let cats = cat_strings(chart);
    let series = arr(chart, "series");
    let ncat = n_cats(chart);
    let layout = layout_of(chart);
    let lv = levels_of(chart);
    let mut head = Vec::new();
    for l in 0..lv {
        head.push(Cell::Text(format!("Level {}", l + 1)));
    }
    head.push(Cell::Empty);
    for se in series {
        head.push(Cell::Text(sd(se, "name", "").to_string()));
        if layout == "bubble" {
            head.push(Cell::Text("Size".into()));
        }
    }
    let mut rows = vec![head];
    let numeric_x = matches!(kind, "scatter" | "bubble");
    for k in 0..ncat {
        let mut row = Vec::new();
        for l in 0..lv {
            let t = arr(chart, "catLevels").get(l).map(|lvl| arr_get_str(lvl, k)).unwrap_or_default();
            row.push(if t.is_empty() { Cell::Empty } else { Cell::Text(t) });
        }
        let c = cats.get(k).cloned().unwrap_or_default();
        row.push(if numeric_x {
            Cell::Num(c.trim().parse::<f64>().unwrap_or((k + 1) as f64))
        } else if c.is_empty() {
            Cell::Empty
        } else if let (true, Ok(v)) = (kind == "histogram" || kind == "boxWhisker", c.trim().parse::<f64>()) {
            Cell::Num(v)
        } else {
            Cell::Text(c)
        });
        for se in series {
            row.push(arr(se, "values").get(k).and_then(value_of).map(Cell::Num).unwrap_or(Cell::Empty));
            if layout == "bubble" {
                row.push(arr(se, "sizes").get(k).and_then(value_of).map(Cell::Num).unwrap_or(Cell::Empty));
            }
        }
        rows.push(row);
    }
    rows
}
fn arr_get_str(lvl: &Value, k: usize) -> String {
    match lvl.as_array().and_then(|a| a.get(k)) {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Null) | None => String::new(),
        Some(o) => o.to_string(),
    }
}

/// "Sheet1!$B$2:$B$5" (or a union "Sheet1!$B$2,Sheet1!$B$4") → cells of the grid in reading order.
pub(crate) fn cells_of_ref(f: &str, grid: &[Vec<Cell>]) -> Vec<Cell> {
    let mut out = Vec::new();
    for part in f.trim_matches(|c| c == '(' || c == ')').split(',') {
        let Some((a, b)) = ref_bounds(part) else { continue };
        for row in a.1.min(b.1)..=a.1.max(b.1).min(a.1.min(b.1) + 100_000) {
            for col in a.0.min(b.0)..=a.0.max(b.0).min(a.0.min(b.0) + 16_384) {
                out.push(grid.get(row).and_then(|r| r.get(col)).cloned().unwrap_or(Cell::Empty));
            }
        }
    }
    out
}
/// (col, row) 0-based bounds of one area reference.
pub(crate) fn ref_bounds(part: &str) -> Option<((usize, usize), (usize, usize))> {
    let r = part.rsplit('!').next().unwrap_or(part).replace('$', "");
    let parse = |a: &str| -> Option<(usize, usize)> {
        let letters: String = a.chars().take_while(|c| c.is_ascii_alphabetic()).collect();
        let digits: String = a.chars().skip(letters.len()).collect();
        let mut col = 0usize;
        for ch in letters.bytes() {
            col = col * 26 + (ch.to_ascii_uppercase() - b'A' + 1) as usize;
        }
        Some((col.checked_sub(1)?, digits.trim().parse::<usize>().ok()?.checked_sub(1)?))
    };
    let mut it = r.split(':');
    let a = it.next().and_then(parse)?;
    let b = it.next().and_then(parse).unwrap_or(a);
    Some((a, b))
}
pub(crate) fn cell_text(c: &Cell) -> String {
    match c {
        Cell::Empty => String::new(),
        Cell::Text(t) => t.clone(),
        Cell::Num(v) => num_str(*v),
    }
}

/// Rows (0-based in the sheet) covered by a formula; used for filtered categories.
fn rows_of_ref(f: &str) -> Vec<usize> {
    let mut out = Vec::new();
    for part in f.trim_matches(|c| c == '(' || c == ')').split(',') {
        if let Some((a, b)) = ref_bounds(part) {
            for r in a.1.min(b.1)..=a.1.max(b.1).min(a.1 + 100_000) {
                out.push(r);
            }
        }
    }
    out
}

/// A column range over the given data rows (1-based sheet rows = k + 2), merged into areas.
fn col_ref(col: usize, ks: &[usize]) -> String {
    let c = col_letter(col);
    if ks.is_empty() {
        return format!("Sheet1!${c}$2");
    }
    let mut parts = Vec::new();
    let mut i = 0;
    while i < ks.len() {
        let mut j = i;
        while j + 1 < ks.len() && ks[j + 1] == ks[j] + 1 {
            j += 1;
        }
        if i == j {
            parts.push(format!("Sheet1!${c}${}", ks[i] + 2));
        } else {
            parts.push(format!("Sheet1!${c}${}:${c}${}", ks[i] + 2, ks[j] + 2));
        }
        i = j + 1;
    }
    if parts.len() == 1 {
        parts.remove(0)
    } else {
        format!("({})", parts.join(","))
    }
}

fn str_ref(f: &str, items: &[String]) -> String {
    let mut s = format!("<c:strRef><c:f>{}</c:f><c:strCache><c:ptCount val=\"{}\"/>", esc(f), items.len());
    for (i, t) in items.iter().enumerate() {
        let _ = write!(s, "<c:pt idx=\"{i}\"><c:v>{}</c:v></c:pt>", esc(t));
    }
    s.push_str("</c:strCache></c:strRef>");
    s
}
fn num_ref(f: &str, items: &[Option<f64>], fmt: &str) -> String {
    let mut s = format!("<c:numRef><c:f>{}</c:f><c:numCache><c:formatCode>{}</c:formatCode><c:ptCount val=\"{}\"/>", esc(f), esc(if fmt.is_empty() { "General" } else { fmt }), items.len());
    for (i, v) in items.iter().enumerate() {
        if let Some(v) = v {
            let _ = write!(s, "<c:pt idx=\"{i}\"><c:v>{}</c:v></c:pt>", num_str(*v));
        }
    }
    s.push_str("</c:numCache></c:numRef>");
    s
}
fn num_lit(items: &[f64]) -> String {
    let mut s = format!("<c:numLit><c:formatCode>General</c:formatCode><c:ptCount val=\"{}\"/>", items.len());
    for (i, v) in items.iter().enumerate() {
        let _ = write!(s, "<c:pt idx=\"{i}\"><c:v>{}</c:v></c:pt>", num_str(*v));
    }
    s.push_str("</c:numLit>");
    s
}
fn val(tag: &str, v: impl std::fmt::Display) -> String {
    format!("<c:{tag} val=\"{v}\"/>")
}
fn b01(v: bool) -> &'static str {
    if v {
        "1"
    } else {
        "0"
    }
}
fn emu(px: f64) -> i64 {
    (px * 9525.0).round() as i64
}
fn sz100(px: f64) -> i64 {
    (px * 75.0).round().clamp(100.0, 400_000.0) as i64
}
fn get<'a>(v: &'a Value, path: &[&str]) -> Option<&'a Value> {
    let mut cur = v;
    for k in path {
        cur = cur.get(*k)?;
    }
    if cur.is_null() {
        None
    } else {
        Some(cur)
    }
}
fn gs<'a>(v: &'a Value, path: &[&str]) -> Option<&'a str> {
    get(v, path).and_then(|x| x.as_str()).filter(|s| !s.is_empty())
}
fn gf(v: &Value, path: &[&str]) -> Option<f64> {
    get(v, path).and_then(value_of).filter(|x| x.is_finite())
}
fn gb(v: &Value, path: &[&str]) -> Option<bool> {
    get(v, path).and_then(|x| x.as_bool())
}

type Clr<'a> = &'a dyn Fn(&str) -> String;

fn solid(c: &str, clr: Clr) -> String {
    format!("<a:solidFill>{}</a:solidFill>", clr(c))
}
fn dash_val(d: &str) -> Option<&'static str> {
    Some(match d {
        "dash" => "dash",
        "dot" => "sysDot",
        "dashDot" => "dashDot",
        "longDash" => "lgDash",
        "sysDash" => "sysDash",
        _ => return None,
    })
}
fn ln_xml(line: Option<&Value>, fallback_color: Option<&str>, fallback_w: f64, clr: Clr) -> String {
    let color = line.and_then(|l| gs(l, &["color"])).or(fallback_color);
    let w = line.and_then(|l| gf(l, &["width"])).unwrap_or(fallback_w);
    let Some(color) = color else { return String::new() };
    if w <= 0.0 {
        return "<a:ln><a:noFill/></a:ln>".into();
    }
    let dash = line.and_then(|l| gs(l, &["dash"])).and_then(dash_val).map(|d| format!("<a:prstDash val=\"{d}\"/>")).unwrap_or_default();
    format!("<a:ln w=\"{}\" cap=\"rnd\">{}{dash}<a:round/></a:ln>", emu(w), solid(color, clr))
}
/// spPr of a filled mark: fill type (solid / gradient / none), outline, shadow / glow / soft edges.
fn fill_sp_pr(color: &str, src: &Value, clr: Clr, line_fallback: Option<(&str, f64)>) -> String {
    let ft = sd(src, "fillType", "solid");
    let fill = match ft {
        "none" => "<a:noFill/>".to_string(),
        "gradient" => {
            let c2 = s(src, "color2").filter(|x| !x.is_empty()).map(|x| x.to_string());
            match c2 {
                Some(c2) => format!("<a:gradFill rotWithShape=\"1\"><a:gsLst><a:gs pos=\"0\">{}</a:gs><a:gs pos=\"100000\">{}</a:gs></a:gsLst><a:lin ang=\"5400000\" scaled=\"0\"/></a:gradFill>", clr(color), clr(&c2)),
                None => format!("<a:gradFill rotWithShape=\"1\"><a:gsLst><a:gs pos=\"0\">{}</a:gs><a:gs pos=\"100000\">{}</a:gs></a:gsLst><a:lin ang=\"5400000\" scaled=\"0\"/></a:gradFill>", tint(clr(color), "tint", 65000), tint(clr(color), "shade", 85000)),
            }
        }
        "pattern" => format!("<a:pattFill prst=\"wdUpDiag\"><a:fgClr>{}</a:fgClr><a:bgClr><a:srgbClr val=\"FFFFFF\"/></a:bgClr></a:pattFill>", clr(color)),
        _ => solid(color, clr),
    };
    let ln = if obj(src, "line").is_some() { ln_xml(obj(src, "line"), None, 1.0, clr) } else { line_fallback.map(|(c, w)| ln_xml(None, Some(c), w, clr)).unwrap_or_default() };
    format!("<c:spPr>{fill}{ln}{}</c:spPr>", effects_xml(src, clr))
}
fn tint(color_el: String, kind: &str, v: i64) -> String {
    // <a:srgbClr val="X"/> → <a:srgbClr val="X"><a:tint val/></a:srgbClr>
    if let Some(p) = color_el.strip_suffix("/>") {
        format!("{p}><a:{kind} val=\"{v}\"/></{}>", color_el.trim_start_matches('<').split(|c: char| c == ' ' || c == '>' || c == '/').next().unwrap_or("a:srgbClr"))
    } else if let Some(i) = color_el.rfind("</") {
        format!("{}<a:{kind} val=\"{v}\"/>{}", &color_el[..i], &color_el[i..])
    } else {
        color_el
    }
}
fn effects_xml(src: &Value, clr: Clr) -> String {
    let mut e = String::new();
    if let Some(g) = obj(src, "glow") {
        let c = sd(g, "color", "#FFC000");
        let _ = write!(e, "<a:glow rad=\"{}\">{}</a:glow>", emu(fd(g, "size", 4.0)), tint(clr(c), "alpha", 60000));
    }
    if b(src, "shadow") {
        e.push_str("<a:outerShdw blurRad=\"38100\" dist=\"25400\" dir=\"2700000\" algn=\"tl\" rotWithShape=\"0\"><a:prstClr val=\"black\"><a:alpha val=\"40000\"/></a:prstClr></a:outerShdw>");
    }
    if let Some(se) = f(src, "softEdges").filter(|v| *v > 0.0) {
        let _ = write!(e, "<a:softEdge rad=\"{}\"/>", emu(se));
    }
    if e.is_empty() {
        String::new()
    } else {
        format!("<a:effectLst>{e}</a:effectLst>")
    }
}
fn line_sp_pr(color: &str, src: &Value, clr: Clr, default_w: f64) -> String {
    let ln = obj(src, "line");
    let c = ln.and_then(|l| gs(l, &["color"])).unwrap_or(color).to_string();
    let w = ln.and_then(|l| gf(l, &["width"])).unwrap_or(default_w);
    let mut l2 = json!({ "color": c, "width": w });
    if let Some(d) = ln.and_then(|l| gs(l, &["dash"])) {
        l2["dash"] = json!(d);
    }
    format!("<c:spPr>{}{}</c:spPr>", ln_xml(Some(&l2), None, w, clr), effects_xml(src, clr))
}
fn marker_xml(m: Option<&Value>, default_on: bool, color: &str, clr: Clr) -> String {
    let sym = m.and_then(|m| gs(m, &["symbol"])).unwrap_or(if default_on { "auto" } else { "none" });
    if sym == "none" {
        return "<c:marker><c:symbol val=\"none\"/></c:marker>".into();
    }
    let sym = if sym == "auto" { "circle" } else { sym };
    let size_px = m.and_then(|m| gf(m, &["size"])).unwrap_or(7.0);
    let size = ((size_px * 0.75).round() as i64).clamp(2, 72);
    let fill = m.and_then(|m| gs(m, &["fill"])).unwrap_or(color);
    let line = m.and_then(|m| gs(m, &["line"])).unwrap_or(color);
    format!("<c:marker><c:symbol val=\"{sym}\"/><c:size val=\"{size}\"/><c:spPr>{}<a:ln w=\"9525\">{}</a:ln></c:spPr></c:marker>", solid(fill, clr), solid(line, clr))
}

fn txpr(size_px: Option<f64>, color: Option<&str>, bold: Option<bool>, ital: bool, font: Option<&str>, clr: Clr) -> String {
    let mut a = String::new();
    if let Some(sz) = size_px {
        let _ = write!(a, " sz=\"{}\"", sz100(sz));
    }
    if let Some(bo) = bold {
        let _ = write!(a, " b=\"{}\"", b01(bo));
    }
    if ital {
        a.push_str(" i=\"1\"");
    }
    let mut kids = String::new();
    if let Some(c) = color {
        kids.push_str(&solid(c, clr));
    }
    if let Some(fnt) = font {
        let _ = write!(kids, "<a:latin typeface=\"{}\"/><a:ea typeface=\"{}\"/>", esc(fnt), esc(fnt));
    }
    if a.is_empty() && kids.is_empty() {
        return String::new();
    }
    format!("<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr{a}>{kids}</a:defRPr></a:pPr><a:endParaRPr lang=\"en-US\"/></a:p></c:txPr>")
}
fn rich_title(text: &str, size_px: Option<f64>, color: Option<&str>, bold: bool, ital: bool, overlay: bool, clr: Clr) -> String {
    let sz = size_px.map(sz100).unwrap_or(1400);
    let col = color.map(|c| solid(c, clr)).unwrap_or_default();
    format!(
        "<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz=\"{sz}\" b=\"{}\"{}>{col}</a:defRPr></a:pPr><a:r><a:rPr lang=\"en-US\" sz=\"{sz}\" b=\"{}\"{}>{col}</a:rPr><a:t>{}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val=\"{}\"/></c:title>",
        b01(bold),
        if ital { " i=\"1\"" } else { "" },
        b01(bold),
        if ital { " i=\"1\"" } else { "" },
        esc(text),
        b01(overlay)
    )
}

// ───────────────────────────────────────────────────────────────────────────── export

/// The effective data labels of the chart (legacy `labels` mapped).
fn chart_labels(chart: &Value) -> Value {
    let mut dl = json!({ "show": b(chart, "labels"), "value": true, "category": false, "series": false, "percent": false, "bubbleSize": false, "legendKey": false, "leaderLines": true, "position": "auto", "sep": ", ", "numFmt": "" });
    if matches!(kind_of(chart), "pie" | "doughnut" | "ofPie") && obj(chart, "dataLabels").is_none() {
        dl["value"] = json!(false);
        dl["percent"] = json!(true);
    }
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

/// Valid c:dLblPos for a plot group (None = the element must not be written).
fn lbl_pos(pos: &str, group: &str, stacked: bool) -> Option<&'static str> {
    let p = match pos {
        "ctr" => "ctr",
        "inEnd" => "inEnd",
        "inBase" => "inBase",
        "outEnd" => "outEnd",
        "bestFit" => "bestFit",
        "t" => "t",
        "b" => "b",
        "l" => "l",
        "r" => "r",
        _ => return None,
    };
    let ok: &[&str] = match group {
        "bar" if stacked => &["ctr", "inEnd", "inBase"],
        "bar" => &["ctr", "inEnd", "inBase", "outEnd"],
        "line" | "scatter" | "bubble" | "stock" => &["ctr", "l", "r", "t", "b"],
        "pie" | "ofPie" => &["ctr", "inEnd", "outEnd", "bestFit"],
        _ => &[],
    };
    ok.contains(&p).then_some(p)
}

fn dlbls_body(dl: &Value, group: &str, stacked: bool) -> String {
    let mut s = String::new();
    if let Some(f) = gs(dl, &["numFmt"]) {
        let _ = write!(s, "<c:numFmt formatCode=\"{}\" sourceLinked=\"0\"/>", esc(f));
    }
    if let Some(p) = gs(dl, &["position"]).and_then(|p| lbl_pos(p, group, stacked)) {
        s.push_str(&val("dLblPos", p));
    }
    let _ = write!(
        s,
        "<c:showLegendKey val=\"{}\"/><c:showVal val=\"{}\"/><c:showCatName val=\"{}\"/><c:showSerName val=\"{}\"/><c:showPercent val=\"{}\"/><c:showBubbleSize val=\"{}\"/>",
        b01(b(dl, "legendKey")),
        b01(gb(dl, &["value"]).unwrap_or(true)),
        b01(b(dl, "category")),
        b01(b(dl, "series")),
        b01(b(dl, "percent") && matches!(group, "pie" | "ofPie")),
        b01(b(dl, "bubbleSize") && group == "bubble")
    );
    if let Some(sep) = s_opt(dl, "sep").filter(|x| *x != ", ") {
        let _ = write!(s, "<c:separator>{}</c:separator>", esc(sep));
    }
    if matches!(group, "pie" | "ofPie") {
        s.push_str(&val("showLeaderLines", b01(gb(dl, &["leaderLines"]).unwrap_or(true))));
    }
    s
}
fn s_opt<'a>(v: &'a Value, k: &str) -> Option<&'a str> {
    v.get(k).and_then(|x| x.as_str())
}
fn dlbls_xml(dl: &Value, group: &str, stacked: bool, points: &[(usize, Value)]) -> String {
    let show = b(dl, "show");
    let mut s = String::from("<c:dLbls>");
    for (k, p) in points {
        let pd = merged(dl, Some(p));
        if b(&pd, "show") {
            let _ = write!(s, "<c:dLbl><c:idx val=\"{k}\"/>{}</c:dLbl>", dlbls_body(&pd, group, stacked));
        } else {
            let _ = write!(s, "<c:dLbl><c:idx val=\"{k}\"/><c:delete val=\"1\"/></c:dLbl>");
        }
    }
    if show {
        s.push_str(&dlbls_body(dl, group, stacked));
    } else {
        s.push_str("<c:showLegendKey val=\"0\"/><c:showVal val=\"0\"/><c:showCatName val=\"0\"/><c:showSerName val=\"0\"/><c:showPercent val=\"0\"/><c:showBubbleSize val=\"0\"/>");
    }
    s.push_str("</c:dLbls>");
    s
}

fn trendlines_xml(se: &Value, clr: Clr) -> String {
    let mut s = String::new();
    for tl in arr(se, "trendlines") {
        let ty = match sd(tl, "type", "linear") {
            "exp" => "exp",
            "log" => "log",
            "poly" => "poly",
            "power" => "power",
            "movingAvg" => "movingAvg",
            _ => "linear",
        };
        s.push_str("<c:trendline>");
        if let Some(n) = s_opt(tl, "name").filter(|x| !x.is_empty()) {
            let _ = write!(s, "<c:name>{}</c:name>", esc(n));
        }
        if let Some(c) = s_opt(tl, "color").filter(|x| !x.is_empty()) {
            let _ = write!(s, "<c:spPr><a:ln w=\"19050\" cap=\"rnd\">{}<a:prstDash val=\"sysDot\"/></a:ln></c:spPr>", solid(c, clr));
        }
        s.push_str(&val("trendlineType", ty));
        if ty == "poly" {
            s.push_str(&val("order", (fd(tl, "order", 2.0).round() as i64).clamp(2, 6)));
        }
        if ty == "movingAvg" {
            s.push_str(&val("period", (fd(tl, "period", 2.0).round() as i64).max(2)));
        }
        if ty != "movingAvg" {
            if let Some(v) = f(tl, "forward").filter(|v| *v > 0.0) {
                s.push_str(&val("forward", num_str(v)));
            }
            if let Some(v) = f(tl, "backward").filter(|v| *v > 0.0) {
                s.push_str(&val("backward", num_str(v)));
            }
            if let Some(v) = f(tl, "intercept") {
                s.push_str(&val("intercept", num_str(v)));
            }
            let _ = write!(s, "<c:dispRSqr val=\"{}\"/><c:dispEq val=\"{}\"/>", b01(b(tl, "showR2")), b01(b(tl, "showEq")));
            if b(tl, "showR2") || b(tl, "showEq") {
                s.push_str("<c:trendlineLbl><c:numFmt formatCode=\"General\" sourceLinked=\"0\"/></c:trendlineLbl>");
            }
        }
        s.push_str("</c:trendline>");
    }
    s
}
fn err_bars_xml(se: &Value, xy: bool, clr: Clr) -> String {
    let Some(e) = obj(se, "errorBars") else { return String::new() };
    let ty = sd(e, "type", "fixed");
    let vt = match ty {
        "percent" => "percentage",
        "stdDev" => "stdDev",
        "stdErr" => "stdErr",
        "custom" => "cust",
        "none" => return String::new(),
        _ => "fixedVal",
    };
    let dir = match sd(e, "dir", "both") {
        "plus" => "plus",
        "minus" => "minus",
        _ => "both",
    };
    let mut s = String::from("<c:errBars>");
    if xy {
        s.push_str(&val("errDir", "y"));
    }
    let _ = write!(s, "<c:errBarType val=\"{dir}\"/><c:errValType val=\"{vt}\"/><c:noEndCap val=\"{}\"/>", b01(gb(e, &["endCap"]) == Some(false)));
    if vt == "cust" {
        let nums = |k: &str| arr(e, k).iter().map(|v| value_of(v).unwrap_or(0.0)).collect::<Vec<_>>();
        let _ = write!(s, "<c:plus>{}</c:plus><c:minus>{}</c:minus>", num_lit(&nums("plus")), num_lit(&nums("minus")));
    } else if vt != "stdErr" {
        let d = if vt == "percentage" { 5.0 } else { 1.0 };
        s.push_str(&val("val", num_str(fd(e, "value", d))));
    }
    let col = s_opt(e, "color").filter(|x| !x.is_empty()).unwrap_or("#404040");
    let _ = write!(s, "<c:spPr><a:ln w=\"{}\">{}</a:ln></c:spPr>", emu(fd(e, "width", 1.0)), solid(col, clr));
    s.push_str("</c:errBars>");
    s
}

/// One plot group of the chart part.
struct Group {
    /// barChart | lineChart | areaChart | pieChart | doughnutChart | ofPieChart | scatterChart |
    /// bubbleChart | radarChart | stockChart | surfaceChart (+3D variants by `three_d`)
    tag: &'static str,
    /// bar | line | area | pie | ofPie | scatter | bubble | radar | stock | surface
    fam: &'static str,
    grouping: &'static str,
    markers: bool,
    series: Vec<usize>,
    secondary: bool,
}

fn grouping_xml(g: &str, fam: &str) -> &'static str {
    match (g, fam) {
        ("stacked", _) => "stacked",
        ("percent", _) => "percentStacked",
        ("standard", "bar") => "standard",
        (_, "bar") => "clustered",
        _ => "standard",
    }
}

fn groups_of(chart: &Value) -> Vec<Group> {
    let kind = kind_of(chart);
    let series = arr(chart, "series");
    let grouping = s(chart, "grouping").unwrap_or(if b(chart, "stacked") { "stacked" } else if matches!(kind, "column" | "bar") { "clustered" } else { "standard" });
    let markers = chart.get("markers").and_then(|v| v.as_bool()).unwrap_or(true);
    let mk = |tag, fam, g: &str, m: bool, ids: Vec<usize>, sec: bool| Group { tag, fam, grouping: grouping_xml(g, fam), markers: m, series: ids, secondary: sec };
    let all: Vec<usize> = (0..series.len()).collect();
    let split = |fam: &'static str, tag: &'static str| -> Vec<Group> {
        let prim: Vec<usize> = all.iter().copied().filter(|i| !b(&series[*i], "secondary")).collect();
        let sec: Vec<usize> = all.iter().copied().filter(|i| b(&series[*i], "secondary")).collect();
        let mut out = Vec::new();
        if !prim.is_empty() || sec.is_empty() {
            out.push(mk(tag, fam, grouping, markers, prim, false));
        }
        if !sec.is_empty() {
            out.push(mk(tag, fam, grouping, markers, sec, true));
        }
        out
    };
    match kind {
        "bar" | "column" => split("bar", "barChart"),
        "line" => split("line", "lineChart"),
        "area" => split("area", "areaChart"),
        "pie" => vec![mk("pieChart", "pie", "standard", false, all, false)],
        "doughnut" => vec![mk("doughnutChart", "pie", "standard", false, all, false)],
        "ofPie" => vec![mk("ofPieChart", "ofPie", "standard", false, all, false)],
        "scatter" => split("scatter", "scatterChart"),
        "bubble" => vec![mk("bubbleChart", "bubble", "standard", false, all, false)],
        "radar" => vec![mk("radarChart", "radar", "standard", false, all, false)],
        "surface" => vec![mk("surfaceChart", "surface", "standard", false, all, false)],
        "stock" => {
            let st = sd(chart, "stockStyle", "hlc");
            if st.starts_with('v') && !series.is_empty() {
                vec![mk("barChart", "bar", "clustered", false, vec![0], false), mk("stockChart", "stock", "standard", false, (1..series.len()).collect(), true)]
            } else {
                vec![mk("stockChart", "stock", "standard", false, all, false)]
            }
        }
        "combo" => {
            let mut out: Vec<Group> = Vec::new();
            for i in all {
                let tp = sd(&series[i], "type", "column");
                let sec = b(&series[i], "secondary");
                let (tag, fam, g, m) = match tp {
                    "stackedColumn" => ("barChart", "bar", "stacked", false),
                    "line" => ("lineChart", "line", "standard", false),
                    "lineMarkers" => ("lineChart", "line", "standard", true),
                    "stackedLine" => ("lineChart", "line", "stacked", false),
                    "area" => ("areaChart", "area", "standard", false),
                    "stackedArea" => ("areaChart", "area", "stacked", false),
                    _ => ("barChart", "bar", "clustered", false),
                };
                let gx = grouping_xml(g, fam);
                if let Some(gr) = out.iter_mut().find(|x| x.tag == tag && x.grouping == gx && x.secondary == sec && (fam != "line" || x.markers == m)) {
                    gr.series.push(i);
                } else {
                    out.push(Group { tag, fam, grouping: gx, markers: m, series: vec![i], secondary: sec });
                }
            }
            if out.is_empty() {
                out.push(mk("barChart", "bar", "clustered", false, vec![], false));
            }
            out
        }
        _ => split("bar", "barChart"),
    }
}

const AX_CAT: u32 = 500_010_001;
const AX_VAL: u32 = 500_010_002;
const AX_CAT2: u32 = 500_010_003;
const AX_VAL2: u32 = 500_010_004;
const AX_SER: u32 = 500_010_005;

/// Chart part XML. `color_xml` turns a model color into a DrawingML color element.
pub fn chart_xml(chart: &Value, color_xml: &dyn Fn(&str) -> String, workbook_rid: Option<&str>) -> String {
    let clr: Clr = color_xml;
    let kind = kind_of(chart);
    let three_d = b(chart, "threeD") && matches!(kind, "column" | "bar" | "line" | "area" | "pie");
    let cats_all = cat_strings(chart);
    let series = arr(chart, "series");
    let ncat = n_cats(chart);
    let hidden_cats: Vec<usize> = arr(chart, "hiddenCats").iter().filter_map(|v| v.as_f64()).map(|v| v as usize).collect();
    let ks: Vec<usize> = (0..ncat).filter(|k| !hidden_cats.contains(k)).collect();
    let cats: Vec<String> = ks.iter().map(|k| cats_all.get(*k).cloned().unwrap_or_default()).collect();
    let cat_ref = col_ref(cat_col(chart), &ks);
    let dl = chart_labels(chart);
    let groups = groups_of(chart);
    let numeric_x = matches!(kind, "scatter" | "bubble");
    let vary = chart.get("varyColors").and_then(|v| v.as_bool()).unwrap_or(matches!(kind, "pie" | "doughnut" | "ofPie"));
    let axes = obj(chart, "axes").cloned().unwrap_or(Value::Null);
    let y_fmt = gs(&axes, &["y", "numFmt"]).unwrap_or("General").to_string();
    let standard3d = three_d && kind == "column" && sd(chart, "grouping", "clustered") == "standard" || three_d && matches!(kind, "line" | "area") && sd(chart, "grouping", "standard") == "standard";
    let surface3d = kind == "surface" && !sd(chart, "surfaceStyle", "surface").starts_with("contour");

    let mut plot = String::new();
    for g in &groups {
        let stacked = g.grouping != "standard" && g.grouping != "clustered";
        let tag3 = if three_d && g.fam != "stock" {
            match g.tag {
                "barChart" => "bar3DChart",
                "lineChart" => "line3DChart",
                "areaChart" => "area3DChart",
                "pieChart" => "pie3DChart",
                t => t,
            }
        } else if g.tag == "surfaceChart" && surface3d {
            "surface3DChart"
        } else {
            g.tag
        };
        let mut sers = String::new();
        // hidden series go to the c15 filtered-series extension (Chart Filters)
        let mut filtered = String::new();
        for &i in &g.series {
            let se = &series[i];
            let col = col_letter(val_col(chart, i));
            let name = sd(se, "name", "").to_string();
            let color = s(se, "color").filter(|c| !c.is_empty()).map(|c| c.to_string()).unwrap_or_else(|| format!("theme:accent{}", i % 6 + 1));
            let vals: Vec<Option<f64>> = ks.iter().map(|k| arr(se, "values").get(*k).and_then(value_of)).collect();
            let val_ref = col_ref(val_col(chart, i), &ks);
            let mut x = format!("<c:ser><c:idx val=\"{i}\"/><c:order val=\"{i}\"/><c:tx>{}</c:tx>", str_ref(&format!("Sheet1!${col}$1"), &[name]));
            // spPr / marker
            match g.fam {
                "line" | "radar" if !(g.fam == "radar" && sd(chart, "radarStyle", "marker") == "filled") => {
                    x.push_str(&line_sp_pr(&color, se, clr, 2.25));
                    let def_m = if g.fam == "radar" { sd(chart, "radarStyle", "marker") == "marker" } else { g.markers };
                    x.push_str(&marker_xml(obj(se, "marker"), def_m && !three_d, &color, clr));
                }
                "scatter" => {
                    let st = sd(chart, "scatterStyle", "marker");
                    if matches!(st, "marker") {
                        x.push_str("<c:spPr><a:ln w=\"25400\" cap=\"rnd\"><a:noFill/></a:ln></c:spPr>");
                    } else {
                        x.push_str(&line_sp_pr(&color, se, clr, 2.25));
                    }
                    x.push_str(&marker_xml(obj(se, "marker"), !matches!(st, "line" | "smooth"), &color, clr));
                }
                "stock" => {
                    x.push_str("<c:spPr><a:ln w=\"19050\"><a:noFill/></a:ln></c:spPr>");
                    x.push_str(&marker_xml(obj(se, "marker"), false, &color, clr));
                }
                "pie" | "ofPie" => {}
                _ => x.push_str(&fill_sp_pr(&color, se, clr, None)),
            }
            if matches!(g.fam, "bar" | "bubble") {
                x.push_str(&val("invertIfNegative", b01(b(se, "invertIfNegative"))));
            }
            if matches!(g.fam, "pie" | "ofPie") {
                if let Some(e) = f(se, "explosion").filter(|v| *v > 0.0) {
                    x.push_str(&val("explosion", e.round() as i64));
                }
            }
            // data points: pie colours by point (vary colours), point overrides
            let pts = se.get("points").and_then(|p| p.as_object()).cloned().unwrap_or_default();
            let mut label_pts: Vec<(usize, Value)> = Vec::new();
            for (vi, k) in ks.iter().enumerate() {
                let p = pts.get(&k.to_string());
                let pcol = p.and_then(|p| s(p, "color")).filter(|c| !c.is_empty()).map(|c| c.to_string());
                let pie_vary = matches!(g.fam, "pie" | "ofPie") && vary;
                if pcol.is_none() && !pie_vary && p.and_then(|p| f(p, "explosion")).is_none() {
                    if let Some(l) = p.and_then(|p| obj(p, "label")) {
                        label_pts.push((vi, l.clone()));
                    }
                    continue;
                }
                let c = pcol.unwrap_or_else(|| if pie_vary { format!("theme:accent{}", k % 6 + 1) } else { color.clone() });
                let _ = write!(x, "<c:dPt><c:idx val=\"{vi}\"/>");
                if matches!(g.fam, "bar" | "bubble") {
                    x.push_str(&val("invertIfNegative", "0"));
                }
                if matches!(g.fam, "line" | "scatter" | "radar") {
                    x.push_str(&marker_xml(obj(se, "marker"), true, &c, clr));
                }
                if g.fam == "bubble" {
                    x.push_str(&val("bubble3D", b01(three_d || b(chart, "threeD"))));
                }
                if let Some(e) = p.and_then(|p| f(p, "explosion")).filter(|v| *v > 0.0) {
                    x.push_str(&val("explosion", e.round() as i64));
                }
                if matches!(g.fam, "line" | "scatter" | "radar") {
                    let _ = write!(x, "<c:spPr>{}</c:spPr>", ln_xml(None, Some(&c), 2.25, clr));
                } else if matches!(g.fam, "pie" | "ofPie") {
                    let _ = write!(x, "<c:spPr>{}<a:ln w=\"12700\"><a:solidFill><a:schemeClr val=\"bg1\"/></a:solidFill></a:ln></c:spPr>", solid(&c, clr));
                } else {
                    x.push_str(&fill_sp_pr(&c, p.unwrap_or(&Value::Null), clr, None));
                }
                x.push_str("</c:dPt>");
                if let Some(l) = p.and_then(|p| obj(p, "label")) {
                    label_pts.push((vi, l.clone()));
                }
            }
            let sdl = merged(&dl, obj(se, "labels"));
            if b(&sdl, "show") || !label_pts.is_empty() {
                x.push_str(&dlbls_xml(&sdl, g.fam, stacked, &label_pts));
            }
            if matches!(g.fam, "bar" | "line" | "area" | "scatter" | "bubble") {
                x.push_str(&trendlines_xml(se, clr));
                x.push_str(&err_bars_xml(se, matches!(g.fam, "scatter" | "bubble"), clr));
            }
            if numeric_x {
                let xs: Vec<Option<f64>> = ks.iter().map(|k| {
                    let own = arr(se, "xValues").get(*k).and_then(value_of);
                    own.or_else(|| cats_all.get(*k).and_then(|c| c.trim().parse::<f64>().ok())).or(Some((*k + 1) as f64))
                }).collect();
                let _ = write!(x, "<c:xVal>{}</c:xVal><c:yVal>{}</c:yVal>", num_ref(&cat_ref, &xs, gs(&axes, &["x", "numFmt"]).unwrap_or("General")), num_ref(&val_ref, &vals, &y_fmt));
                if g.fam == "bubble" {
                    let sizes: Vec<Option<f64>> = ks.iter().map(|k| arr(se, "sizes").get(*k).and_then(value_of)).collect();
                    let _ = write!(x, "<c:bubbleSize>{}</c:bubbleSize><c:bubble3D val=\"{}\"/>", num_ref(&col_ref(val_col(chart, i) + 1, &ks), &sizes, "General"), b01(b(chart, "threeD")));
                }
            } else {
                let _ = write!(x, "<c:cat>{}</c:cat><c:val>{}</c:val>", str_ref(&cat_ref, &cats), num_ref(&val_ref, &vals, &y_fmt));
            }
            if g.fam == "line" || g.fam == "scatter" {
                let sm = se.get("smooth").and_then(|v| v.as_bool()).unwrap_or(g.fam == "scatter" && sd(chart, "scatterStyle", "marker").starts_with("smooth"));
                x.push_str(&val("smooth", b01(sm)));
            }
            if three_d && g.fam == "bar" {
                // shape at group level (bar3DChart)
            }
            x.push_str("</c:ser>");
            if b(se, "hidden") {
                filtered.push_str(&x.replacen("<c:ser>", "<c15:ser>", 1).replacen("</c:ser>", "</c15:ser>", 1));
            } else {
                sers.push_str(&x);
            }
        }
        let gdl = if b(&dl, "show") { dlbls_xml(&dl, g.fam, stacked, &[]) } else { String::new() };
        let (ax_cat, ax_val) = if g.secondary { (AX_CAT2, AX_VAL2) } else { (AX_CAT, AX_VAL) };
        let ax = if (three_d && matches!(g.fam, "bar" | "line" | "area")) || tag3 == "surface3DChart" || tag3 == "surfaceChart" {
            format!("<c:axId val=\"{ax_cat}\"/><c:axId val=\"{ax_val}\"/><c:axId val=\"{AX_SER}\"/>")
        } else {
            format!("<c:axId val=\"{ax_cat}\"/><c:axId val=\"{ax_val}\"/>")
        };
        let lines = |drop: bool, hilow: bool, updown: bool| -> String {
            let mut s = String::new();
            if drop && b(chart, "dropLines") {
                s.push_str("<c:dropLines/>");
            }
            if hilow && (b(chart, "hiLowLines") || g.fam == "stock") {
                s.push_str("<c:hiLowLines/>");
            }
            if updown && (b(chart, "upDownBars") || (g.fam == "stock" && sd(chart, "stockStyle", "hlc").contains('o') && chart.get("upDownBars").and_then(|v| v.as_bool()) != Some(false))) {
                s.push_str("<c:upDownBars><c:gapWidth val=\"150\"/><c:upBars><c:spPr><a:solidFill><a:schemeClr val=\"lt1\"/></a:solidFill><a:ln w=\"9525\"><a:solidFill><a:schemeClr val=\"tx1\"/></a:solidFill></a:ln></c:spPr></c:upBars><c:downBars><c:spPr><a:solidFill><a:schemeClr val=\"dk1\"><a:lumMod val=\"75000\"/><a:lumOff val=\"25000\"/></a:schemeClr></a:solidFill><a:ln w=\"9525\"><a:solidFill><a:schemeClr val=\"tx1\"/></a:solidFill></a:ln></c:spPr></c:downBars></c:upDownBars>");
            }
            s
        };
        let gap = f(chart, "gapWidth").unwrap_or(150.0).clamp(0.0, 500.0).round() as i64;
        let ext = |fam: &str| -> String {
            if filtered.is_empty() {
                return String::new();
            }
            let el = match fam {
                "bar" => "filteredBarSeries",
                "line" | "stock" => "filteredLineSeries",
                "area" => "filteredAreaSeries",
                "pie" | "ofPie" => "filteredPieSeries",
                "scatter" => "filteredScatterSeries",
                "bubble" => "filteredBubbleSeries",
                "radar" => "filteredRadarSeries",
                _ => "filteredSurfaceSeries",
            };
            format!("<c:extLst><c:ext uri=\"{{02D57815-91ED-43cb-92C2-25804820EDAC}}\" xmlns:c15=\"http://schemas.microsoft.com/office/drawing/2012/chart\"><c15:{el}>{}</c15:{el}></c:ext></c:extLst>", filtered.replace("<c:", "<c:").replace("</c:", "</c:"))
        };
        let body = match tag3 {
            "barChart" => {
                let ov = f(chart, "overlap").unwrap_or(if stacked { 100.0 } else { 0.0 }).clamp(-100.0, 100.0).round() as i64;
                let ser_lines = if stacked && b(chart, "seriesLines") { "<c:serLines/>" } else { "" };
                format!("<c:barDir val=\"{}\"/><c:grouping val=\"{}\"/><c:varyColors val=\"{}\"/>{sers}{gdl}<c:gapWidth val=\"{gap}\"/>{}{ser_lines}{ax}", if kind == "bar" { "bar" } else { "col" }, g.grouping, b01(vary), if ov != 0 || stacked { format!("<c:overlap val=\"{ov}\"/>") } else { String::new() })
            }
            "bar3DChart" => {
                let shape = match sd(chart, "shape3d", "box") {
                    "cylinder" => "cylinder",
                    "cone" => "cone",
                    "pyramid" => "pyramid",
                    _ => "box",
                };
                format!("<c:barDir val=\"{}\"/><c:grouping val=\"{}\"/><c:varyColors val=\"{}\"/>{sers}{gdl}<c:gapWidth val=\"{gap}\"/><c:shape val=\"{shape}\"/>{ax}", if kind == "bar" { "bar" } else { "col" }, g.grouping, b01(vary))
            }
            "lineChart" => format!("<c:grouping val=\"{}\"/><c:varyColors val=\"{}\"/>{sers}{gdl}{}<c:marker val=\"1\"/>{ax}", g.grouping, b01(vary), lines(true, true, true)),
            "line3DChart" => format!("<c:grouping val=\"{}\"/><c:varyColors val=\"{}\"/>{sers}{gdl}{}{ax}", g.grouping, b01(vary), lines(true, false, false)),
            "areaChart" => format!("<c:grouping val=\"{}\"/><c:varyColors val=\"{}\"/>{sers}{gdl}{}{ax}", g.grouping, b01(vary), lines(true, false, false)),
            "area3DChart" => format!("<c:grouping val=\"{}\"/><c:varyColors val=\"{}\"/>{sers}{gdl}{}{ax}", g.grouping, b01(vary), lines(true, false, false)),
            "pieChart" => format!("<c:varyColors val=\"{}\"/>{sers}{gdl}<c:firstSliceAng val=\"{}\"/>", b01(vary), fd(chart, "firstSliceAngle", 0.0).rem_euclid(360.0).round() as i64),
            "pie3DChart" => format!("<c:varyColors val=\"{}\"/>{sers}{gdl}", b01(vary)),
            "doughnutChart" => format!("<c:varyColors val=\"{}\"/>{sers}{gdl}<c:firstSliceAng val=\"{}\"/><c:holeSize val=\"{}\"/>", b01(vary), fd(chart, "firstSliceAngle", 0.0).rem_euclid(360.0).round() as i64, fd(chart, "holeSize", 50.0).clamp(10.0, 90.0).round() as i64),
            "ofPieChart" => {
                let o = obj(chart, "ofPie").cloned().unwrap_or(Value::Null);
                let st = match sd(&o, "splitType", "pos") {
                    "val" => "val",
                    "percent" => "percent",
                    "cust" => "cust",
                    _ => "pos",
                };
                format!(
                    "<c:ofPieType val=\"{}\"/><c:varyColors val=\"{}\"/>{sers}{gdl}<c:gapWidth val=\"{}\"/><c:splitType val=\"{st}\"/><c:splitPos val=\"{}\"/><c:secondPieSize val=\"{}\"/>{}",
                    if sd(&o, "type", "pie") == "bar" { "bar" } else { "pie" },
                    b01(vary),
                    fd(&o, "gapWidth", 100.0).clamp(0.0, 500.0).round() as i64,
                    num_str(fd(&o, "splitPos", 2.0)),
                    fd(&o, "secondSize", 75.0).clamp(5.0, 200.0).round() as i64,
                    if chart.get("seriesLines").and_then(|v| v.as_bool()) != Some(false) { "<c:serLines/>" } else { "" }
                )
            }
            "scatterChart" => {
                let st = match sd(chart, "scatterStyle", "marker") {
                    "line" | "lineMarker" => "lineMarker",
                    "smooth" | "smoothMarker" => "smoothMarker",
                    _ => "lineMarker",
                };
                format!("<c:scatterStyle val=\"{st}\"/><c:varyColors val=\"{}\"/>{sers}{gdl}{ax}", b01(vary))
            }
            "bubbleChart" => format!("<c:varyColors val=\"{}\"/>{sers}{gdl}<c:bubbleScale val=\"{}\"/><c:showNegBubbles val=\"{}\"/>{ax}", b01(vary), fd(chart, "bubbleScale", 100.0).clamp(0.0, 300.0).round() as i64, b01(b(chart, "showNegBubbles"))),
            "radarChart" => {
                let st = match sd(chart, "radarStyle", "marker") {
                    "filled" => "filled",
                    "standard" => "standard",
                    _ => "marker",
                };
                format!("<c:radarStyle val=\"{st}\"/><c:varyColors val=\"{}\"/>{sers}{gdl}{ax}", b01(vary))
            }
            "stockChart" => format!("{sers}{gdl}{}{ax}", lines(true, true, true)),
            "surfaceChart" | "surface3DChart" => format!("<c:wireframe val=\"{}\"/>{sers}{ax}", b01(sd(chart, "surfaceStyle", "surface").to_lowercase().contains("wire"))),
            _ => String::new(),
        };
        let _ = write!(plot, "<c:{tag3}>{body}{}</c:{tag3}>", ext(g.fam));
    }

    // axes
    let has_axes = !matches!(kind, "pie" | "doughnut" | "ofPie");
    let mut axes_xml = String::new();
    if has_axes {
        let bar_h = kind == "bar";
        let mid_cat = matches!(kind, "line" | "area" | "radar" | "stock" | "surface") || (kind == "combo" && groups.iter().all(|g| g.fam != "bar"));
        let ax_x = obj(&axes, "x").cloned().unwrap_or(json!({}));
        let mut ax_y = obj(&axes, "y").cloned().unwrap_or(json!({}));
        if ax_y.get("majorGrid").is_none() {
            ax_y["majorGrid"] = json!(chart.get("gridlines").map(|v| v.as_bool().unwrap_or(true)).unwrap_or(true));
        }
        let ax_y2 = obj(&axes, "y2").cloned().unwrap_or(json!({}));
        let (cpos, vpos) = if bar_h { ("l", "b") } else { ("b", "l") };
        let x_is_val = numeric_x;
        axes_xml.push_str(&axis_xml(if x_is_val { "valAx" } else { "catAx" }, AX_CAT, AX_VAL, cpos, &ax_x, false, mid_cat, kind == "radar", clr, x_is_val));
        axes_xml.push_str(&axis_xml("valAx", AX_VAL, AX_CAT, vpos, &ax_y, false, mid_cat, false, clr, true));
        if groups.iter().any(|g| g.secondary) {
            let (c2, v2) = if bar_h { ("t", "r") } else { ("b", "r") };
            let hidden = json!({ "show": false });
            axes_xml.push_str(&axis_xml(if x_is_val { "valAx" } else { "catAx" }, AX_CAT2, AX_VAL2, c2, &hidden, false, mid_cat, false, clr, x_is_val));
            let mut y2 = ax_y2.clone();
            if y2.get("crosses").is_none() {
                y2["crosses"] = json!("max");
            }
            axes_xml.push_str(&axis_xml("valAx", AX_VAL2, AX_CAT2, v2, &y2, true, mid_cat, false, clr, true));
        }
        if (three_d && matches!(kind, "column" | "bar" | "line" | "area")) || kind == "surface" {
            let show = standard3d || kind == "surface";
            axes_xml.push_str(&format!(
                "<c:serAx><c:axId val=\"{AX_SER}\"/><c:scaling><c:orientation val=\"minMax\"/></c:scaling><c:delete val=\"{}\"/><c:axPos val=\"b\"/><c:majorTickMark val=\"out\"/><c:minorTickMark val=\"none\"/><c:tickLblPos val=\"nextTo\"/><c:crossAx val=\"{AX_VAL}\"/><c:crosses val=\"autoZero\"/></c:serAx>",
                b01(!show)
            ));
        }
    }
    let dt = obj(chart, "dataTable").filter(|d| b(d, "show") && has_axes && !numeric_x).map(|d| {
        format!(
            "<c:dTable><c:showHorzBorder val=\"{}\"/><c:showVertBorder val=\"{}\"/><c:showOutline val=\"{}\"/><c:showKeys val=\"{}\"/></c:dTable>",
            b01(gb(d, &["hBorder"]).unwrap_or(true)),
            b01(gb(d, &["vBorder"]).unwrap_or(true)),
            b01(gb(d, &["outline"]).unwrap_or(true)),
            b01(gb(d, &["legendKeys"]).unwrap_or(true))
        )
    }).unwrap_or_default();
    let pa = obj(chart, "plotArea").cloned().unwrap_or(Value::Null);
    let pa_sp = area_sp_pr(&pa, clr);

    // title, legend, 3-D view, chart area, text
    let title = s(chart, "title").unwrap_or("");
    let tf = obj(chart, "titleFont").cloned().unwrap_or(Value::Null);
    let title_xml = if title.is_empty() {
        "<c:autoTitleDeleted val=\"1\"/>".to_string()
    } else {
        format!("{}<c:autoTitleDeleted val=\"0\"/>", rich_title(title, f(&tf, "size"), s(&tf, "color").filter(|x| !x.is_empty()), gb(&tf, &["b"]).unwrap_or(true), b(&tf, "i"), b(chart, "titleOverlay"), clr))
    };
    let view3d = if three_d || kind == "surface" {
        let v = obj(chart, "view3d").cloned().unwrap_or(Value::Null);
        let (rx, ry) = if kind == "surface" && sd(chart, "surfaceStyle", "surface").starts_with("contour") { (90.0, 0.0) } else if kind == "pie" { (fd(&v, "rotX", 30.0), fd(&v, "rotY", 0.0)) } else { (fd(&v, "rotX", 15.0), fd(&v, "rotY", 20.0)) };
        let rang = gb(&v, &["rightAngleAxes"]).unwrap_or(matches!(kind, "column" | "bar"));
        format!(
            "<c:view3D><c:rotX val=\"{}\"/><c:rotY val=\"{}\"/><c:depthPercent val=\"{}\"/><c:rAngAx val=\"{}\"/>{}</c:view3D><c:floor><c:thickness val=\"0\"/></c:floor><c:sideWall><c:thickness val=\"0\"/></c:sideWall><c:backWall><c:thickness val=\"0\"/></c:backWall>",
            rx.clamp(-90.0, 90.0).round() as i64,
            ry.rem_euclid(360.0).round() as i64,
            fd(&v, "depthPercent", 100.0).clamp(20.0, 2000.0).round() as i64,
            b01(rang && kind != "pie"),
            if rang && kind != "pie" { String::new() } else { format!("<c:perspective val=\"{}\"/>", fd(&v, "perspective", 30.0).clamp(0.0, 240.0).round() as i64) }
        )
    } else {
        String::new()
    };
    let legend = sd(chart, "legend", "bottom");
    let legend_xml = match legend {
        "none" => String::new(),
        l => format!(
            "<c:legend><c:legendPos val=\"{}\"/><c:overlay val=\"{}\"/></c:legend>",
            match l {
                "right" => "r",
                "top" => "t",
                "left" => "l",
                "topRight" => "tr",
                _ => "b",
            },
            b01(b(chart, "legendOverlay"))
        ),
    };
    let blanks = match sd(chart, "blanks", "gap") {
        "zero" => "zero",
        "span" => "span",
        _ => "gap",
    };
    let ca = obj(chart, "chartArea").cloned().unwrap_or(Value::Null);
    let ca_sp = area_sp_pr(&ca, clr);
    let fnt = obj(chart, "font").cloned().unwrap_or(Value::Null);
    let tx = txpr(f(&fnt, "size").or(Some(16.0)), s(&fnt, "color").filter(|x| !x.is_empty()), gb(&fnt, &["b"]).filter(|x| *x), b(&fnt, "i"), s(&fnt, "family").filter(|x| !x.is_empty()), clr);
    let style_n = fd(chart, "style", 2.0).clamp(1.0, 48.0).round() as i64;
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<c:chartSpace xmlns:c=\"{}\" xmlns:a=\"{}\" xmlns:r=\"{}\"><c:date1904 val=\"0\"/><c:lang val=\"en-US\"/><c:roundedCorners val=\"{}\"/><c:style val=\"{style_n}\"/><c:chart>{title_xml}{view3d}<c:plotArea><c:layout/>{plot}{axes_xml}{dt}{pa_sp}</c:plotArea>{legend_xml}<c:plotVisOnly val=\"1\"/><c:dispBlanksAs val=\"{blanks}\"/></c:chart>{ca_sp}{tx}{}</c:chartSpace>",
        super::NS_C,
        super::NS_A,
        super::NS_R,
        b01(b(&ca, "round")),
        workbook_rid.map(|r| format!("<c:externalData r:id=\"{r}\"><c:autoUpdate val=\"0\"/></c:externalData>")).unwrap_or_default()
    )
}

fn area_sp_pr(a: &Value, clr: Clr) -> String {
    let fill = s(a, "fill").filter(|x| !x.is_empty()).map(|c| solid(c, clr));
    let line = obj(a, "line").filter(|l| s(l, "color").is_some());
    if fill.is_none() && line.is_none() {
        return String::new();
    }
    format!("<c:spPr>{}{}</c:spPr>", fill.unwrap_or_else(|| "<a:noFill/>".into()), line.map(|l| ln_xml(Some(l), None, 1.0, clr)).unwrap_or_else(|| "<a:ln><a:noFill/></a:ln>".into()))
}

#[allow(clippy::too_many_arguments)]
fn axis_xml(tag: &str, id: u32, cross: u32, pos: &str, a: &Value, _secondary: bool, mid_cat: bool, radar: bool, clr: Clr, value_axis: bool) -> String {
    let mut s_ = format!("<c:{tag}><c:axId val=\"{id}\"/><c:scaling>");
    if value_axis {
        if let Some(lb) = f(a, "logBase").filter(|v| *v >= 2.0) {
            s_.push_str(&val("logBase", num_str(lb)));
        }
    }
    s_.push_str(&val("orientation", if b(a, "reverse") { "maxMin" } else { "minMax" }));
    if value_axis {
        if let Some(v) = f(a, "max") {
            s_.push_str(&val("max", num_str(v)));
        }
        if let Some(v) = f(a, "min") {
            s_.push_str(&val("min", num_str(v)));
        }
    }
    s_.push_str("</c:scaling>");
    let show = a.get("show").and_then(|v| v.as_bool()).unwrap_or(true);
    let _ = write!(s_, "<c:delete val=\"{}\"/><c:axPos val=\"{pos}\"/>", b01(!show));
    if b(a, "majorGrid") {
        s_.push_str("<c:majorGridlines><c:spPr><a:ln w=\"9525\"><a:solidFill><a:srgbClr val=\"D9D9D9\"/></a:solidFill></a:ln></c:spPr></c:majorGridlines>");
    }
    if b(a, "minorGrid") {
        s_.push_str("<c:minorGridlines><c:spPr><a:ln w=\"6350\"><a:solidFill><a:srgbClr val=\"F2F2F2\"/></a:solidFill></a:ln></c:spPr></c:minorGridlines>");
    }
    if let Some(t) = s(a, "title").filter(|x| !x.is_empty()) {
        s_.push_str(&rich_title(t, Some(13.0), None, true, false, false, clr));
    }
    let fmt = s(a, "numFmt").filter(|x| !x.is_empty()).unwrap_or("General");
    let _ = write!(s_, "<c:numFmt formatCode=\"{}\" sourceLinked=\"{}\"/>", esc(fmt), b01(fmt == "General"));
    let tick = |k: &str, d: &'static str| -> &'static str {
        match s(a, k).unwrap_or(d) {
            "in" => "in",
            "cross" => "cross",
            "none" => "none",
            "out" => "out",
            _ => d,
        }
    };
    let lp = match s(a, "labelPos").unwrap_or("nextTo") {
        "low" => "low",
        "high" => "high",
        "none" => "none",
        _ => "nextTo",
    };
    let _ = write!(s_, "<c:majorTickMark val=\"{}\"/><c:minorTickMark val=\"{}\"/><c:tickLblPos val=\"{lp}\"/>", if radar { "cross" } else { tick("majorTick", "out") }, tick("minorTick", "none"));
    if let Some(l) = obj(a, "line").filter(|l| s(l, "color").is_some()) {
        let _ = write!(s_, "<c:spPr>{}</c:spPr>", ln_xml(Some(l), None, 1.0, clr));
    }
    let _ = write!(s_, "<c:crossAx val=\"{cross}\"/>");
    match a.get("crosses") {
        Some(Value::Number(n)) => s_.push_str(&val("crossesAt", num_str(n.as_f64().unwrap_or(0.0)))),
        Some(Value::String(t)) if t == "max" => s_.push_str(&val("crosses", "max")),
        Some(Value::String(t)) if t == "min" => s_.push_str(&val("crosses", "min")),
        _ => s_.push_str(&val("crosses", "autoZero")),
    }
    if tag == "catAx" {
        s_.push_str("<c:auto val=\"1\"/><c:lblAlgn val=\"ctr\"/><c:lblOffset val=\"100\"/>");
        if let Some(sk) = f(a, "labelInterval").filter(|v| *v >= 1.0) {
            s_.push_str(&val("tickLblSkip", sk.round() as i64));
        }
        s_.push_str("<c:noMultiLvlLbl val=\"0\"/>");
    } else {
        s_.push_str(&val("crossBetween", if mid_cat { "midCat" } else { "between" }));
        if let Some(v) = f(a, "major").filter(|v| *v > 0.0) {
            s_.push_str(&val("majorUnit", num_str(v)));
        }
        if let Some(v) = f(a, "minor").filter(|v| *v > 0.0) {
            s_.push_str(&val("minorUnit", num_str(v)));
        }
    }
    let _ = write!(s_, "</c:{tag}>");
    s_
}

// ───────────────────────────────────────────────────────────────────────────── import

fn cache_points_wb(n: Option<&Node>, grid: Option<&[Vec<Cell>]>) -> Vec<(usize, String)> {
    let pts = cache_points(n);
    if !pts.is_empty() {
        return pts;
    }
    let (Some(n), Some(g)) = (n, grid) else { return pts };
    let Some(f) = n.find("c:f").map(|f| f.text()) else { return pts };
    cells_of_ref(&f, g).iter().enumerate().map(|(i, c)| (i, cell_text(c))).collect()
}
fn cache_points(n: Option<&Node>) -> Vec<(usize, String)> {
    let mut out = Vec::new();
    let Some(n) = n else { return out };
    // multi-level category caches: the leaf level
    let cache = n.find("c:strCache").or_else(|| n.find("c:numCache")).or_else(|| n.find("c:strLit")).or_else(|| n.find("c:numLit")).or_else(|| n.find("c:multiLvlStrCache").and_then(|m| m.child("c:lvl")));
    let Some(cache) = cache else { return out };
    for pt in cache.children_named("c:pt") {
        let idx = pt.attr_f("idx").unwrap_or(0.0) as usize;
        let v = pt.child("c:v").map(|v| v.text()).unwrap_or_default();
        out.push((idx, v));
    }
    out
}
fn cache_len(n: Option<&Node>) -> usize {
    n.and_then(|n| n.find("c:ptCount")).and_then(|p| p.attr_f("val")).unwrap_or(0.0) as usize
}
fn vals_of(n: Option<&Node>, grid: Option<&[Vec<Cell>]>) -> Vec<Value> {
    let pts = cache_points_wb(n, grid);
    let len = cache_len(n).max(pts.iter().map(|p| p.0 + 1).max().unwrap_or(0)).min(100_000);
    let mut values = vec![Value::Null; len];
    for (i, v) in pts {
        if i < len {
            values[i] = v.trim().parse::<f64>().ok().map(|x| json!(x)).unwrap_or(Value::Null);
        }
    }
    values
}
fn ival(n: Option<&Node>, tag: &str) -> Option<String> {
    n?.child(tag)?.attr("val").map(|s| s.to_string())
}
fn ibool(n: Option<&Node>, tag: &str) -> Option<bool> {
    // CT_Boolean: a missing val attribute means true
    let c = n?.child(tag)?;
    Some(c.attr("val").map(|v| v == "1" || v == "true").unwrap_or(true))
}
fn inum(n: Option<&Node>, tag: &str) -> Option<f64> {
    n?.child(tag)?.attr_f("val")
}
fn px_of_emu(v: f64) -> f64 {
    (v / 9525.0 * 100.0).round() / 100.0
}

type ColorOf<'a> = &'a dyn Fn(&Node) -> Option<String>;

fn fill_color(sp: Option<&Node>, color: ColorOf) -> Option<String> {
    let sp = sp?;
    if let Some(sf) = sp.child("a:solidFill") {
        return color(sf);
    }
    if let Some(g) = sp.child("a:gradFill") {
        return g.find("a:gs").and_then(|gs| color(gs));
    }
    if let Some(pf) = sp.child("a:pattFill") {
        return pf.child("a:fgClr").and_then(|c| color(c));
    }
    None
}
fn read_sp_pr(sp: Option<&Node>, o: &mut Map<String, Value>, color: ColorOf, line_series: bool) {
    let Some(sp) = sp else { return };
    if line_series {
        if let Some(ln) = sp.child("a:ln") {
            if let Some(c) = ln.child("a:solidFill").and_then(|f| color(f)) {
                o.insert("color".into(), json!(c));
            }
            let mut l = Map::new();
            if let Some(w) = ln.attr_f("w") {
                l.insert("width".into(), json!(px_of_emu(w)));
            }
            if let Some(d) = ln.child("a:prstDash").and_then(|d| d.attr("val")) {
                let m = match d {
                    "dash" | "sysDash" => Some("dash"),
                    "sysDot" | "dot" => Some("dot"),
                    "dashDot" | "sysDashDot" | "lgDashDot" => Some("dashDot"),
                    "lgDash" => Some("longDash"),
                    _ => None,
                };
                if let Some(m) = m {
                    l.insert("dash".into(), json!(m));
                }
            }
            if ln.child("a:noFill").is_some() {
                l.insert("none".into(), json!(true));
            }
            if !l.is_empty() {
                o.insert("line".into(), Value::Object(l));
            }
        }
    } else {
        if let Some(c) = fill_color(Some(sp), color) {
            o.insert("color".into(), json!(c));
        }
        if sp.child("a:noFill").is_some() {
            o.insert("fillType".into(), json!("none"));
        } else if let Some(g) = sp.child("a:gradFill") {
            o.insert("fillType".into(), json!("gradient"));
            let stops: Vec<&Node> = g.find("a:gsLst").map(|l| l.children_named("a:gs").collect()).unwrap_or_default();
            if stops.len() >= 2 {
                if let (Some(c0), Some(c1)) = (color(stops[0]), color(stops[stops.len() - 1])) {
                    o.insert("color".into(), json!(c0));
                    o.insert("color2".into(), json!(c1));
                }
            }
        } else if sp.child("a:pattFill").is_some() {
            o.insert("fillType".into(), json!("pattern"));
        }
        if let Some(ln) = sp.child("a:ln").filter(|l| l.child("a:solidFill").is_some()) {
            let mut l = Map::new();
            if let Some(c) = ln.child("a:solidFill").and_then(|f| color(f)) {
                l.insert("color".into(), json!(c));
            }
            if let Some(w) = ln.attr_f("w") {
                l.insert("width".into(), json!(px_of_emu(w)));
            }
            o.insert("line".into(), Value::Object(l));
        }
    }
    if let Some(e) = sp.child("a:effectLst") {
        if e.child("a:outerShdw").is_some() {
            o.insert("shadow".into(), json!(true));
        }
        if let Some(g) = e.child("a:glow") {
            o.insert("glow".into(), json!({ "color": color(g).unwrap_or_else(|| "#FFC000".into()), "size": px_of_emu(g.attr_f("rad").unwrap_or(38100.0)) }));
        }
        if let Some(se) = e.child("a:softEdge") {
            o.insert("softEdges".into(), json!(px_of_emu(se.attr_f("rad").unwrap_or(0.0))));
        }
    }
}
fn read_marker(m: Option<&Node>, color: ColorOf) -> Option<Value> {
    let m = m?;
    let mut o = Map::new();
    if let Some(sy) = ival(Some(m), "c:symbol") {
        o.insert("symbol".into(), json!(sy));
    }
    if let Some(sz) = inum(Some(m), "c:size") {
        o.insert("size".into(), json!(((sz / 0.75) * 100.0).round() / 100.0));
    }
    if let Some(c) = m.child("c:spPr").and_then(|sp| fill_color(Some(sp), color)) {
        o.insert("fill".into(), json!(c));
    }
    Some(Value::Object(o))
}
fn read_dlbls(d: Option<&Node>) -> Option<Value> {
    let d = d?;
    if ibool(Some(d), "c:delete") == Some(true) {
        return Some(json!({ "show": false }));
    }
    let v = |t: &str| ibool(Some(d), t).unwrap_or(false);
    let any = v("c:showVal") || v("c:showCatName") || v("c:showSerName") || v("c:showPercent") || v("c:showBubbleSize");
    let mut o = json!({
        "show": any, "value": v("c:showVal"), "category": v("c:showCatName"), "series": v("c:showSerName"),
        "percent": v("c:showPercent"), "bubbleSize": v("c:showBubbleSize"), "legendKey": v("c:showLegendKey"),
    });
    if let Some(p) = ival(Some(d), "c:dLblPos") {
        o["position"] = json!(p);
    }
    if let Some(f) = d.child("c:numFmt").and_then(|n| n.attr("formatCode")).filter(|f| *f != "General") {
        o["numFmt"] = json!(f);
    }
    if let Some(sep) = d.child("c:separator") {
        o["sep"] = json!(sep.text());
    }
    if let Some(l) = ibool(Some(d), "c:showLeaderLines") {
        o["leaderLines"] = json!(l);
    }
    Some(o)
}
fn read_trendlines(ser: &Node, color: ColorOf) -> Vec<Value> {
    ser.children_named("c:trendline")
        .map(|t| {
            let ty = ival(Some(t), "c:trendlineType").unwrap_or_else(|| "linear".into());
            let mut o = json!({ "type": ty });
            if let Some(n) = t.child("c:name") {
                o["name"] = json!(n.text());
            }
            for (k, tag) in [("order", "c:order"), ("period", "c:period"), ("forward", "c:forward"), ("backward", "c:backward"), ("intercept", "c:intercept")] {
                if let Some(v) = inum(Some(t), tag) {
                    o[k] = json!(v);
                }
            }
            o["showEq"] = json!(ibool(Some(t), "c:dispEq").unwrap_or(false));
            o["showR2"] = json!(ibool(Some(t), "c:dispRSqr").unwrap_or(false));
            if let Some(c) = t.child("c:spPr").and_then(|sp| sp.child("a:ln")).and_then(|l| l.child("a:solidFill")).and_then(|f| color(f)) {
                o["color"] = json!(c);
            }
            o
        })
        .collect()
}
fn read_err_bars(ser: &Node) -> Option<Value> {
    let e = ser.children_named("c:errBars").find(|e| ival(Some(e), "c:errDir").map(|d| d == "y").unwrap_or(true))?;
    let ty = match ival(Some(e), "c:errValType").as_deref() {
        Some("percentage") => "percent",
        Some("stdDev") => "stdDev",
        Some("stdErr") => "stdErr",
        Some("cust") => "custom",
        _ => "fixed",
    };
    let mut o = json!({ "type": ty, "dir": ival(Some(e), "c:errBarType").unwrap_or_else(|| "both".into()), "endCap": !ibool(Some(e), "c:noEndCap").unwrap_or(false) });
    if let Some(v) = inum(Some(e), "c:val") {
        o["value"] = json!(v);
    }
    if ty == "custom" {
        for k in ["plus", "minus"] {
            let pts = cache_points(e.child(&format!("c:{k}")));
            let n = pts.iter().map(|p| p.0 + 1).max().unwrap_or(0);
            let mut v = vec![json!(0); n];
            for (i, t) in pts {
                v[i] = json!(t.trim().parse::<f64>().unwrap_or(0.0));
            }
            o[k] = json!(v);
        }
    }
    Some(o)
}
fn read_axis(a: &Node, color: ColorOf) -> Value {
    let mut o = Map::new();
    let sc = a.child("c:scaling");
    if let Some(lb) = inum(sc, "c:logBase") {
        o.insert("logBase".into(), json!(lb));
    }
    if ival(sc, "c:orientation").as_deref() == Some("maxMin") {
        o.insert("reverse".into(), json!(true));
    }
    if let Some(v) = inum(sc, "c:max") {
        o.insert("max".into(), json!(v));
    }
    if let Some(v) = inum(sc, "c:min") {
        o.insert("min".into(), json!(v));
    }
    o.insert("show".into(), json!(ibool(Some(a), "c:delete") != Some(true)));
    o.insert("majorGrid".into(), json!(a.child("c:majorGridlines").is_some()));
    o.insert("minorGrid".into(), json!(a.child("c:minorGridlines").is_some()));
    if let Some(t) = a.child("c:title") {
        o.insert("title".into(), json!(title_text(t)));
    }
    if let Some(f) = a.child("c:numFmt").and_then(|n| n.attr("formatCode")) {
        o.insert("numFmt".into(), json!(f));
    }
    if let Some(v) = ival(Some(a), "c:majorTickMark") {
        o.insert("majorTick".into(), json!(v));
    }
    if let Some(v) = ival(Some(a), "c:minorTickMark") {
        o.insert("minorTick".into(), json!(v));
    }
    if let Some(v) = ival(Some(a), "c:tickLblPos") {
        o.insert("labelPos".into(), json!(v));
    }
    if let Some(v) = inum(Some(a), "c:crossesAt") {
        o.insert("crosses".into(), json!(v));
    } else if let Some(v) = ival(Some(a), "c:crosses") {
        o.insert("crosses".into(), json!(if v == "autoZero" { "auto".to_string() } else { v }));
    }
    if let Some(v) = inum(Some(a), "c:majorUnit") {
        o.insert("major".into(), json!(v));
    }
    if let Some(v) = inum(Some(a), "c:minorUnit") {
        o.insert("minor".into(), json!(v));
    }
    if let Some(v) = inum(Some(a), "c:tickLblSkip") {
        o.insert("labelInterval".into(), json!(v));
    }
    if let Some(c) = a.child("c:spPr").and_then(|sp| sp.child("a:ln")).and_then(|l| l.child("a:solidFill")).and_then(|f| color(f)) {
        o.insert("line".into(), json!({ "color": c, "width": 1 }));
    }
    Value::Object(o)
}
fn title_text(t: &Node) -> String {
    let mut runs = Vec::new();
    t.find_all("a:t", &mut runs);
    if runs.is_empty() {
        cache_points(t.child("c:tx")).into_iter().map(|p| p.1).collect::<Vec<_>>().join("")
    } else {
        // paragraphs joined by a space
        let mut out = String::new();
        let mut paras = Vec::new();
        t.find_all("a:p", &mut paras);
        for (i, p) in paras.iter().enumerate() {
            let mut rs = Vec::new();
            p.find_all("a:t", &mut rs);
            if i > 0 && !rs.is_empty() && !out.is_empty() {
                out.push(' ');
            }
            out.push_str(&rs.iter().map(|r| r.text()).collect::<String>());
        }
        out
    }
}
fn font_of(tx_pr: Option<&Node>, color: ColorOf) -> Option<Value> {
    let d = tx_pr?.find("a:defRPr")?;
    let mut o = Map::new();
    if let Some(sz) = d.attr_f("sz") {
        o.insert("size".into(), json!(((sz / 75.0) * 10.0).round() / 10.0));
    }
    if let Some(c) = d.child("a:solidFill").and_then(|f| color(f)) {
        o.insert("color".into(), json!(c));
    }
    if d.attr_bool("b") == Some(true) {
        o.insert("b".into(), json!(true));
    }
    if d.attr_bool("i") == Some(true) {
        o.insert("i".into(), json!(true));
    }
    if let Some(l) = d.child("a:latin").and_then(|l| l.attr("typeface")).filter(|t| !t.starts_with('+')) {
        o.insert("family".into(), json!(l));
    }
    if o.is_empty() {
        None
    } else {
        Some(Value::Object(o))
    }
}
fn area_of(sp: Option<&Node>, color: ColorOf) -> Option<Value> {
    let sp = sp?;
    let mut o = Map::new();
    if let Some(c) = sp.child("a:solidFill").and_then(|f| color(f)) {
        o.insert("fill".into(), json!(c));
    }
    if let Some(ln) = sp.child("a:ln").filter(|l| l.child("a:solidFill").is_some()) {
        o.insert("line".into(), json!({ "color": ln.child("a:solidFill").and_then(|f| color(f)), "width": ln.attr_f("w").map(px_of_emu).unwrap_or(1.0) }));
    }
    if o.is_empty() {
        None
    } else {
        Some(Value::Object(o))
    }
}

const PLOT_TAGS: [&str; 16] = [
    "c:barChart", "c:bar3DChart", "c:lineChart", "c:line3DChart", "c:pieChart", "c:pie3DChart", "c:doughnutChart", "c:ofPieChart", "c:areaChart", "c:area3DChart", "c:scatterChart", "c:bubbleChart", "c:radarChart", "c:stockChart", "c:surfaceChart", "c:surface3DChart",
];

/// Chart part → model `chart` (from cached values). `color` resolves a color-holding element.
pub fn chart_from_xml(root: &Node, color: &dyn Fn(&Node) -> Option<String>, grid: Option<&[Vec<Cell>]>) -> Option<Value> {
    let ch = root.child("c:chart")?;
    let plot = ch.child("c:plotArea")?;
    let pcs: Vec<&Node> = plot.elements().filter(|e| PLOT_TAGS.contains(&e.name.as_str())).collect();
    let first = *pcs.first()?;
    let axis_nodes: Vec<&Node> = plot.elements().filter(|e| matches!(e.name.as_str(), "c:catAx" | "c:valAx" | "c:dateAx" | "c:serAx")).collect();
    let ax_by_id = |id: &str| axis_nodes.iter().copied().find(|a| ival(Some(a), "c:axId").as_deref() == Some(id));
    let group_axes = |g: &Node| -> Vec<String> { g.children_named("c:axId").filter_map(|a| a.attr("val").map(|s| s.to_string())).collect() };
    let primary_ids = group_axes(first);
    let three_d = pcs.iter().any(|p| p.name.contains("3D")) && !pcs.iter().any(|p| p.name == "c:surface3DChart" || p.name == "c:surfaceChart");

    // kind
    let fam_of = |p: &Node| -> &'static str {
        match p.name.as_str() {
            "c:barChart" | "c:bar3DChart" => "bar",
            "c:lineChart" | "c:line3DChart" => "line",
            "c:areaChart" | "c:area3DChart" => "area",
            "c:pieChart" | "c:pie3DChart" => "pie",
            "c:doughnutChart" => "doughnut",
            "c:ofPieChart" => "ofPie",
            "c:scatterChart" => "scatter",
            "c:bubbleChart" => "bubble",
            "c:radarChart" => "radar",
            "c:stockChart" => "stock",
            _ => "surface",
        }
    };
    let has_stock = pcs.iter().any(|p| p.name == "c:stockChart");
    let fams: Vec<&str> = pcs.iter().map(|p| fam_of(p)).collect();
    let grouping_of = |p: &Node| -> &'static str {
        match ival(Some(p), "c:grouping").as_deref() {
            Some("stacked") => "stacked",
            Some("percentStacked") => "percent",
            Some("clustered") => "clustered",
            _ => {
                if fam_of(p) == "bar" {
                    if p.name == "c:bar3DChart" && ival(Some(p), "c:grouping").as_deref() == Some("standard") {
                        "standard"
                    } else {
                        "clustered"
                    }
                } else {
                    "standard"
                }
            }
        }
    };
    let bar_dir_bar = |p: &Node| ival(Some(p), "c:barDir").as_deref() == Some("bar");
    let mut kind: &str = match fams[0] {
        "bar" => {
            if bar_dir_bar(first) {
                "bar"
            } else {
                "column"
            }
        }
        f => f,
    };
    let distinct: Vec<(String, &str)> = pcs.iter().map(|p| (format!("{}{}", fam_of(p), grouping_of(p)), fam_of(p))).collect();
    let all_same = distinct.iter().all(|d| d.0 == distinct[0].0);
    if has_stock {
        kind = "stock";
    } else if !all_same {
        kind = "combo";
    }
    let mut out = json!({ "kind": kind, "title": "", "legend": "none" });
    if kind != "combo" && kind != "stock" {
        out["grouping"] = json!(grouping_of(first));
    }
    out["stacked"] = json!(out.get("grouping").and_then(|g| g.as_str()) == Some("stacked"));
    if three_d && matches!(kind, "column" | "bar" | "line" | "area" | "pie") {
        out["threeD"] = json!(true);
    }
    if let Some(sh) = ival(Some(first), "c:shape") {
        if sh != "box" {
            out["shape3d"] = json!(sh);
        }
    }

    // series of every group
    let mut categories: Vec<String> = Vec::new();
    let mut cat_formula: Option<String> = None;
    let mut series: Vec<(usize, Value)> = Vec::new();
    let mut any_labels: Option<Value> = None;
    for p in &pcs {
        let fam = fam_of(p);
        let secondary = !primary_ids.is_empty() && group_axes(p) != primary_ids && !group_axes(p).is_empty();
        let gp = grouping_of(p);
        let line_like = matches!(fam, "line" | "scatter" | "radar" | "stock") && !(fam == "radar" && ival(Some(p), "c:radarStyle").as_deref() == Some("filled"));
        let mut sers: Vec<&Node> = p.children_named("c:ser").collect();
        // Chart Filters: c15 filtered series
        let mut hidden_sers: Vec<&Node> = Vec::new();
        if let Some(lst) = p.child("c:extLst") {
            for e in lst.children_named("c:ext") {
                for fsx in e.elements() {
                    for s15 in fsx.elements() {
                        if s15.name.ends_with(":ser") {
                            hidden_sers.push(s15);
                        }
                    }
                }
            }
        }
        let n_vis = sers.len();
        sers.extend(hidden_sers);
        if let Some(d) = read_dlbls(p.child("c:dLbls")) {
            any_labels.get_or_insert(d);
        }
        for (si, ser) in sers.iter().enumerate() {
            let child = |tag: &str| ser.elements().find(|e| e.name.rsplit(':').next() == tag.rsplit(':').next());
            let cat_node = child("c:cat").or_else(|| child("c:xVal"));
            let val_node = child("c:val").or_else(|| child("c:yVal"));
            if categories.is_empty() {
                let pts = cache_points_wb(cat_node, grid);
                let n = cache_len(cat_node).max(pts.iter().map(|p| p.0 + 1).max().unwrap_or(0));
                categories = vec![String::new(); n.min(100_000)];
                for (i, v) in pts {
                    if i < categories.len() {
                        categories[i] = v;
                    }
                }
                cat_formula = cat_node.and_then(|n| n.find("c:f")).map(|f| f.text());
            }
            let mut so = Map::new();
            let name = child("c:tx").map(|t| cache_points_wb(Some(t), grid).into_iter().next().map(|p| p.1).unwrap_or_else(|| t.find("c:v").map(|v| v.text()).unwrap_or_default())).unwrap_or_default();
            so.insert("name".into(), json!(name));
            so.insert("values".into(), json!(vals_of(val_node, grid)));
            read_sp_pr(child("c:spPr"), &mut so, color, line_like);
            if line_like || fam == "radar" {
                if let Some(m) = read_marker(child("c:marker"), color) {
                    if fam != "stock" || m.get("symbol").and_then(|s| s.as_str()) != Some("none") {
                        so.insert("marker".into(), m);
                    }
                }
            }
            if let Some(sz) = child("c:bubbleSize") {
                so.insert("sizes".into(), json!(vals_of(Some(sz), grid)));
            }
            if ibool(Some(ser), "c:invertIfNegative") == Some(true) {
                so.insert("invertIfNegative".into(), json!(true));
            }
            if let Some(e) = inum(Some(ser), "c:explosion").filter(|v| *v > 0.0) {
                so.insert("explosion".into(), json!(e));
            }
            if let Some(sm) = ibool(Some(ser), "c:smooth") {
                if sm {
                    so.insert("smooth".into(), json!(true));
                }
            }
            // data points
            let mut pts = Map::new();
            let is_vary_pie = matches!(fam, "pie" | "doughnut" | "ofPie");
            for dp in ser.children_named("c:dPt") {
                let Some(k) = inum(Some(dp), "c:idx") else { continue };
                let mut po = Map::new();
                let c = if line_like { dp.child("c:spPr").and_then(|sp| sp.child("a:ln")).and_then(|l| l.child("a:solidFill")).and_then(|f| color(f)).or_else(|| dp.child("c:marker").and_then(|m| m.child("c:spPr")).and_then(|sp| fill_color(Some(sp), color))) } else { fill_color(dp.child("c:spPr"), color) };
                if let Some(c) = c {
                    // pie colours equal to the theme accents are the varied colours, not overrides
                    if !(is_vary_pie && c == format!("theme:accent{}", k as usize % 6 + 1)) {
                        po.insert("color".into(), json!(c));
                    }
                }
                if let Some(e) = inum(Some(dp), "c:explosion").filter(|v| *v > 0.0) {
                    po.insert("explosion".into(), json!(e));
                }
                if !po.is_empty() {
                    pts.insert((k as usize).to_string(), Value::Object(po));
                }
            }
            // labels (series, points)
            if let Some(d) = child("c:dLbls") {
                if let Some(sl) = read_dlbls(Some(d)) {
                    so.insert("labels".into(), sl);
                }
                for dl in d.children_named("c:dLbl") {
                    let Some(k) = inum(Some(dl), "c:idx") else { continue };
                    if let Some(l) = read_dlbls(Some(dl)) {
                        let e = pts.entry((k as usize).to_string()).or_insert_with(|| json!({}));
                        e["label"] = l;
                    }
                }
            }
            if !pts.is_empty() {
                so.insert("points".into(), Value::Object(pts));
            }
            let tls = read_trendlines(ser, color);
            if !tls.is_empty() {
                so.insert("trendlines".into(), json!(tls));
            }
            if let Some(e) = read_err_bars(ser) {
                so.insert("errorBars".into(), e);
            }
            if secondary && kind != "stock" {
                so.insert("secondary".into(), json!(true));
            }
            if si >= n_vis {
                so.insert("hidden".into(), json!(true));
            }
            if kind == "combo" {
                let tp = match (fam, gp) {
                    ("bar", "stacked") | ("bar", "percent") => "stackedColumn",
                    ("bar", _) => "column",
                    ("line", "stacked") | ("line", "percent") => "stackedLine",
                    ("line", _) => {
                        let m = so.get("marker").and_then(|m| m.get("symbol")).and_then(|s| s.as_str()).map(|s| s != "none").unwrap_or(true);
                        if m {
                            "lineMarkers"
                        } else {
                            "line"
                        }
                    }
                    ("area", "stacked") | ("area", "percent") => "stackedArea",
                    ("area", _) => "area",
                    _ => "column",
                };
                so.insert("type".into(), json!(tp));
            }
            let order = inum(Some(ser), "c:order").map(|v| v as usize).unwrap_or(series.len());
            series.push((order, Value::Object(so)));
        }
    }
    series.sort_by_key(|s| s.0);
    let mut series: Vec<Value> = series.into_iter().map(|s| s.1).collect();
    // filtered categories: the c:f union skips rows of the workbook
    if let (Some(f), Some(g)) = (cat_formula.as_deref(), grid) {
        if f.contains(',') {
            let rows = rows_of_ref(f);
            if let (Some(&lo), Some(&hi)) = (rows.iter().min(), rows.iter().max()) {
                let col = ref_bounds(f.trim_matches(|c| c == '(' || c == ')').split(',').next().unwrap_or("")).map(|b| b.0 .0).unwrap_or(0);
                let full: Vec<usize> = (lo..=hi).collect();
                let hidden: Vec<usize> = full.iter().enumerate().filter(|(_, r)| !rows.contains(r)).map(|(i, _)| i).collect();
                if !hidden.is_empty() {
                    categories = full.iter().map(|r| g.get(*r).and_then(|row| row.get(col)).map(cell_text).unwrap_or_default()).collect();
                    for (si, se) in series.iter_mut().enumerate() {
                        let vc = 1 + si;
                        let vals: Vec<Value> = full.iter().map(|r| match g.get(*r).and_then(|row| row.get(vc)) {
                            Some(Cell::Num(v)) => json!(v),
                            _ => Value::Null,
                        }).collect();
                        se["values"] = json!(vals);
                        if let Some(p) = se.get("points").cloned().and_then(|p| p.as_object().cloned()) {
                            // point indices were of the visible categories
                            let vis: Vec<usize> = (0..full.len()).filter(|i| !hidden.contains(i)).collect();
                            let mut np = Map::new();
                            for (k, v) in p {
                                if let Some(&orig) = k.parse::<usize>().ok().and_then(|k| vis.get(k)) {
                                    np.insert(orig.to_string(), v);
                                }
                            }
                            se["points"] = Value::Object(np);
                        }
                    }
                    out["hiddenCats"] = json!(hidden);
                }
            }
        }
    }
    if categories.is_empty() {
        let n = series.iter().map(|s| arr(s, "values").len()).max().unwrap_or(0);
        categories = (1..=n).map(|i| i.to_string()).collect();
    }
    // stock: the volume series first
    if kind == "stock" {
        let has_vol = pcs.iter().any(|p| p.name == "c:barChart");
        let n_price = pcs.iter().find(|p| p.name == "c:stockChart").map(|p| p.children_named("c:ser").count()).unwrap_or(3);
        out["stockStyle"] = json!(match (has_vol, n_price >= 4) {
            (true, true) => "vohlc",
            (true, false) => "vhlc",
            (false, true) => "ohlc",
            _ => "hlc",
        });
        for s in series.iter_mut() {
            if let Some(o) = s.as_object_mut() {
                o.remove("secondary");
            }
        }
    }
    let first_fam = fams[0];
    // group-level settings
    if let Some(v) = ibool(Some(first), "c:varyColors") {
        let default = matches!(first_fam, "pie" | "doughnut" | "ofPie");
        if v != default {
            out["varyColors"] = json!(v);
        }
    }
    if let Some(g) = inum(Some(first), "c:gapWidth") {
        if first_fam == "bar" && (g - 150.0).abs() > 0.5 {
            out["gapWidth"] = json!(g);
        }
    }
    if let Some(o) = inum(Some(first), "c:overlap") {
        let st = matches!(grouping_of(first), "stacked" | "percent");
        if (st && (o - 100.0).abs() > 0.5) || (!st && o.abs() > 0.5) {
            out["overlap"] = json!(o);
        }
    }
    if pcs.iter().any(|p| p.child("c:serLines").is_some()) {
        out["seriesLines"] = json!(true);
    }
    if let Some(a) = inum(Some(first), "c:firstSliceAng").filter(|v| *v != 0.0) {
        out["firstSliceAngle"] = json!(a);
    }
    if let Some(h) = inum(Some(first), "c:holeSize") {
        out["holeSize"] = json!(h);
    }
    if first.name == "c:ofPieChart" {
        out["ofPie"] = json!({
            "type": ival(Some(first), "c:ofPieType").unwrap_or_else(|| "pie".into()),
            "splitType": match ival(Some(first), "c:splitType").as_deref() { Some("val") => "val", Some("percent") => "percent", Some("cust") => "cust", _ => "pos" },
            "splitPos": inum(Some(first), "c:splitPos").unwrap_or(2.0),
            "secondSize": inum(Some(first), "c:secondPieSize").unwrap_or(75.0),
            "gapWidth": inum(Some(first), "c:gapWidth").unwrap_or(100.0),
        });
        if first.child("c:serLines").is_none() {
            out["seriesLines"] = json!(false);
        }
    }
    if first.name == "c:scatterChart" {
        // the style shown is decided by lines / markers / smooth of the series
        let has_line = series.iter().any(|s| s.get("line").and_then(|l| l.get("none")).is_none() && s.get("line").is_some());
        let no_marker = series.iter().all(|s| s.get("marker").and_then(|m| m.get("symbol")).and_then(|v| v.as_str()) == Some("none"));
        let smooth = series.iter().any(|s| b(s, "smooth"));
        out["scatterStyle"] = json!(match (has_line, no_marker, smooth) {
            (false, _, _) => "marker",
            (true, true, true) => "smooth",
            (true, true, false) => "line",
            (true, false, true) => "smoothMarker",
            _ => "lineMarker",
        });
        for s in series.iter_mut() {
            if let Some(o) = s.as_object_mut() {
                if o.get("line").and_then(|l| l.get("none")).is_some() {
                    o.remove("line");
                }
                o.remove("smooth");
            }
        }
    }
    if first.name == "c:radarChart" {
        let mut st = ival(Some(first), "c:radarStyle").unwrap_or_else(|| "marker".into());
        // PowerPoint writes "Radar" as radarStyle marker with the markers switched off
        if st == "marker" && !series.is_empty() && series.iter().all(|s| s.get("marker").and_then(|m| m.get("symbol")).and_then(|v| v.as_str()) == Some("none")) {
            st = "standard".into();
            for s in series.iter_mut() {
                s.as_object_mut().map(|o| o.remove("marker"));
            }
        }
        out["radarStyle"] = json!(st);
    }
    if first.name == "c:bubbleChart" {
        if ibool(Some(first), "c:bubble3D") == Some(true) || first.children_named("c:ser").any(|s| ibool(Some(s), "c:bubble3D") == Some(true)) {
            out["threeD"] = json!(true);
        }
        if let Some(sc) = inum(Some(first), "c:bubbleScale") {
            out["bubbleScale"] = json!(sc);
        }
        if ibool(Some(first), "c:showNegBubbles") == Some(true) {
            out["showNegBubbles"] = json!(true);
        }
    }
    if first_fam == "surface" {
        let wire = ibool(Some(first), "c:wireframe").unwrap_or(false);
        let contour = first.name == "c:surfaceChart";
        out["surfaceStyle"] = json!(match (contour, wire) {
            (true, true) => "contourWireframe",
            (true, false) => "contour",
            (false, true) => "wireframe",
            _ => "surface",
        });
    }
    if kind == "line" && out.get("threeD").is_some() {
        out["markers"] = json!(false);
    } else if kind == "line" {
        let markers = series.iter().any(|s| s.get("marker").and_then(|m| m.get("symbol")).and_then(|v| v.as_str()).map(|v| v != "none").unwrap_or(true));
        out["markers"] = json!(markers);
        for s in series.iter_mut() {
            if s.get("marker").and_then(|m| m.get("symbol")).and_then(|v| v.as_str()).map(|v| v == "none" || v == "circle" || v == "auto").unwrap_or(false) && s.get("marker").and_then(|m| m.get("size")).is_none() {
                s.as_object_mut().map(|o| o.remove("marker"));
            }
        }
    }
    for p in &pcs {
        if p.child("c:dropLines").is_some() {
            out["dropLines"] = json!(true);
        }
        if p.child("c:hiLowLines").is_some() && p.name != "c:stockChart" {
            out["hiLowLines"] = json!(true);
        }
        if p.child("c:upDownBars").is_some() && p.name != "c:stockChart" {
            out["upDownBars"] = json!(true);
        }
    }
    if kind == "stock" && sd(&out, "stockStyle", "hlc").contains('o') && !pcs.iter().any(|p| p.child("c:upDownBars").is_some()) {
        out["upDownBars"] = json!(false);
    }
    // labels: chart level = group dLbls or the first series' labels
    let labels = any_labels.or_else(|| series.first().and_then(|s| s.get("labels").cloned()));
    if let Some(l) = labels {
        out["labels"] = json!(b(&l, "show"));
        out["dataLabels"] = l;
        for s in series.iter_mut() {
            if s.get("labels") == out.get("dataLabels") {
                s.as_object_mut().map(|o| o.remove("labels"));
            }
        }
    } else {
        out["labels"] = json!(false);
    }

    // axes
    let mut axes = Map::new();
    if primary_ids.len() >= 2 {
        if let Some(a) = ax_by_id(&primary_ids[0]) {
            axes.insert("x".into(), read_axis(a, color));
        }
        if let Some(a) = ax_by_id(&primary_ids[1]) {
            axes.insert("y".into(), read_axis(a, color));
        }
    }
    if let Some(sec) = pcs.iter().find(|p| { let ids = group_axes(p); !ids.is_empty() && ids != primary_ids }) {
        let ids = group_axes(sec);
        if let Some(a) = ids.get(1).and_then(|id| ax_by_id(id)) {
            let mut y2 = read_axis(a, color);
            if y2.get("crosses").and_then(|v| v.as_str()) == Some("max") {
                y2.as_object_mut().map(|o| o.remove("crosses"));
            }
            axes.insert("y2".into(), y2);
        }
    }
    out["gridlines"] = json!(axes.get("y").map(|y| b(y, "majorGrid")).unwrap_or(false));
    if !axes.is_empty() {
        out["axes"] = Value::Object(axes);
    }
    if let Some(dt) = plot.child("c:dTable") {
        out["dataTable"] = json!({
            "show": true, "hBorder": ibool(Some(dt), "c:showHorzBorder").unwrap_or(false), "vBorder": ibool(Some(dt), "c:showVertBorder").unwrap_or(false),
            "outline": ibool(Some(dt), "c:showOutline").unwrap_or(false), "legendKeys": ibool(Some(dt), "c:showKeys").unwrap_or(false),
        });
    }
    if let Some(pa) = area_of(plot.child("c:spPr"), color) {
        out["plotArea"] = pa;
    }
    // chart-level
    if let Some(t) = ch.child("c:title") {
        out["title"] = json!(title_text(t));
        if ibool(Some(t), "c:overlay") == Some(true) {
            out["titleOverlay"] = json!(true);
        }
        if let Some(fo) = t.find("a:defRPr").or_else(|| t.find("a:rPr")) {
            let mut tf = Map::new();
            if let Some(sz) = fo.attr_f("sz") {
                tf.insert("size".into(), json!(((sz / 75.0) * 10.0).round() / 10.0));
            }
            if let Some(c) = fo.child("a:solidFill").and_then(|f| color(f)) {
                tf.insert("color".into(), json!(c));
            }
            if let Some(bo) = fo.attr_bool("b") {
                tf.insert("b".into(), json!(bo));
            }
            if fo.attr_bool("i") == Some(true) {
                tf.insert("i".into(), json!(true));
            }
            if !tf.is_empty() {
                out["titleFont"] = Value::Object(tf);
            }
        }
    }
    out["legend"] = json!(match ch.child("c:legend") {
        None => "none",
        Some(l) => match ival(Some(l), "c:legendPos").as_deref() {
            Some("r") => "right",
            Some("tr") => "topRight",
            Some("t") => "top",
            Some("l") => "left",
            _ => "bottom",
        },
    });
    if ch.child("c:legend").and_then(|l| ibool(Some(l), "c:overlay")) == Some(true) {
        out["legendOverlay"] = json!(true);
    }
    if let Some(v) = ch.child("c:view3D") {
        let mut o = Map::new();
        if let Some(x) = inum(Some(v), "c:rotX") {
            o.insert("rotX".into(), json!(x));
        }
        if let Some(y) = inum(Some(v), "c:rotY") {
            o.insert("rotY".into(), json!(y));
        }
        if let Some(d) = inum(Some(v), "c:depthPercent") {
            o.insert("depthPercent".into(), json!(d));
        }
        if let Some(p) = inum(Some(v), "c:perspective") {
            o.insert("perspective".into(), json!(p));
        }
        if let Some(r) = ibool(Some(v), "c:rAngAx") {
            o.insert("rightAngleAxes".into(), json!(r));
        }
        if !o.is_empty() && (out.get("threeD").is_some() || kind == "surface") {
            out["view3d"] = Value::Object(o);
        }
    }
    if let Some(bl) = ival(Some(ch), "c:dispBlanksAs").filter(|v| v != "gap") {
        out["blanks"] = json!(bl);
    }
    if let Some(ca) = area_of(root.child("c:spPr"), color) {
        out["chartArea"] = ca;
    }
    if ibool(Some(root), "c:roundedCorners") == Some(true) {
        let mut ca = out.get("chartArea").cloned().unwrap_or(json!({}));
        ca["round"] = json!(true);
        out["chartArea"] = ca;
    }
    if let Some(fo) = font_of(root.child("c:txPr"), color) {
        out["font"] = fo;
    }
    if let Some(st) = inum(Some(root), "c:style") {
        if (1.0..=16.0).contains(&st) {
            out["style"] = json!(st);
        }
    }
    out["categories"] = json!(categories);
    out["series"] = json!(series);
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
    pub(crate) fn round_trip(c: &Value) -> Value {
        let x = chart_xml(c, &clr, Some("rId1"));
        let root = xml::parse(x.as_bytes()).unwrap_or_else(|e| panic!("bad xml {e}: {x}"));
        let grid = crate::xlsx::read(&crate::xlsx::write(&chart_grid(c)).unwrap()).unwrap();
        chart_from_xml(&root, &col, Some(&grid)).expect("chart")
    }
    fn base(kind: &str) -> Value {
        json!({ "kind": kind, "categories": ["A", "B", "C"], "series": [{ "name": "S1", "values": [1, 2, 3] }, { "name": "S2", "values": [3, 2, 1] }, { "name": "S3", "values": [2, 4, 5] }], "title": "T", "legend": "right" })
    }

    #[test]
    fn chart_classic_kinds_round_trip() {
        for (kind, extra) in [
            ("column", json!({ "grouping": "clustered" })),
            ("column", json!({ "grouping": "stacked" })),
            ("column", json!({ "grouping": "percent" })),
            ("bar", json!({ "grouping": "clustered" })),
            ("line", json!({ "grouping": "standard", "markers": true })),
            ("line", json!({ "grouping": "percent", "markers": false })),
            ("area", json!({ "grouping": "stacked" })),
            ("pie", json!({})),
            ("doughnut", json!({ "holeSize": 60 })),
            ("radar", json!({ "radarStyle": "filled" })),
            ("scatter", json!({ "scatterStyle": "smoothMarker" })),
            ("scatter", json!({ "scatterStyle": "line" })),
        ] {
            let mut c = base(kind);
            for (k, v) in extra.as_object().unwrap() {
                c[k] = v.clone();
            }
            if kind == "scatter" {
                c["categories"] = json!(["1", "2", "3"]);
            }
            let r = round_trip(&c);
            assert_eq!(r["kind"], json!(kind), "{kind}");
            for (k, v) in extra.as_object().unwrap() {
                match (r[k].as_f64(), v.as_f64()) {
                    (Some(a), Some(b_)) => assert_eq!(a, b_, "{kind}.{k}"),
                    _ => assert_eq!(r[k], *v, "{kind}.{k}"),
                }
            }
            assert_eq!(arr(&r, "series").len(), 3, "{kind} series");
            assert_eq!(r["series"][2]["values"], json!([2.0, 4.0, 5.0]), "{kind} values");
            assert_eq!(r["title"], json!("T"));
            assert_eq!(r["legend"], json!("right"));
        }
    }

    #[test]
    fn chart_3d_bubble_stock_ofpie_surface_round_trip() {
        let mut c = base("column");
        c["threeD"] = json!(true);
        c["grouping"] = json!("standard");
        c["shape3d"] = json!("cylinder");
        c["view3d"] = json!({ "rotX": 25, "rotY": 40, "depthPercent": 150, "perspective": 45, "rightAngleAxes": false });
        let r = round_trip(&c);
        assert_eq!((r["kind"].as_str(), r["threeD"].as_bool(), r["grouping"].as_str(), r["shape3d"].as_str()), (Some("column"), Some(true), Some("standard"), Some("cylinder")));
        assert_eq!(r["view3d"]["rotY"], json!(40.0));
        assert_eq!(r["view3d"]["perspective"], json!(45.0));
        for k in ["bar", "line", "area", "pie"] {
            let mut c = base(k);
            c["threeD"] = json!(true);
            let r = round_trip(&c);
            assert_eq!((r["kind"].as_str(), r["threeD"].as_bool()), (Some(k), Some(true)), "3-D {k}");
        }
        let b = json!({ "kind": "bubble", "categories": [1, 2.5, 4], "series": [{ "name": "B", "values": [3, 4, 5], "sizes": [10, 4, 7] }], "bubbleScale": 150, "threeD": true });
        let r = round_trip(&b);
        assert_eq!(r["kind"], json!("bubble"));
        assert_eq!(r["series"][0]["sizes"], json!([10.0, 4.0, 7.0]));
        assert_eq!(r["categories"], json!(["1", "2.5", "4"]));
        assert_eq!((r["bubbleScale"].as_f64(), r["threeD"].as_bool()), (Some(150.0), Some(true)));
        for (style, n, vol) in [("hlc", 3, false), ("ohlc", 4, false), ("vhlc", 4, true), ("vohlc", 5, true)] {
            let sers: Vec<Value> = (0..n).map(|i| json!({ "name": format!("S{i}"), "values": [10 + i, 20 + i, 30 + i] })).collect();
            let c = json!({ "kind": "stock", "stockStyle": style, "categories": ["d1", "d2", "d3"], "series": sers });
            let x = chart_xml(&c, &clr, None);
            assert!(x.contains("<c:stockChart>") && x.contains("<c:hiLowLines/>"), "{style}");
            assert_eq!(x.contains("<c:barChart>"), vol, "{style} volume");
            let r = round_trip(&c);
            assert_eq!((r["kind"].as_str(), r["stockStyle"].as_str()), (Some("stock"), Some(style)), "{style}");
            assert_eq!(arr(&r, "series").len(), n, "{style} series");
            assert_eq!(r["series"][0]["values"], json!([10.0, 20.0, 30.0]), "{style} order");
        }
        let o = json!({ "kind": "ofPie", "categories": ["a", "b", "c", "d"], "series": [{ "name": "s", "values": [5, 4, 2, 1] }], "ofPie": { "type": "bar", "splitType": "percent", "splitPos": 15, "secondSize": 60, "gapWidth": 120 } });
        let r = round_trip(&o);
        assert_eq!(r["kind"], json!("ofPie"));
        assert_eq!(r["ofPie"]["type"], json!("bar"));
        assert_eq!(r["ofPie"]["splitType"], json!("percent"));
        assert_eq!(r["ofPie"]["secondSize"], json!(60.0));
        for st in ["surface", "wireframe", "contour", "contourWireframe"] {
            let mut c = base("surface");
            c["surfaceStyle"] = json!(st);
            let r = round_trip(&c);
            assert_eq!((r["kind"].as_str(), r["surfaceStyle"].as_str()), (Some("surface"), Some(st)), "{st}");
        }
    }

    #[test]
    fn chart_combo_secondary_axis_round_trip() {
        let c = json!({ "kind": "combo", "categories": ["Q1", "Q2"], "series": [
            { "name": "a", "values": [1, 2], "type": "column" }, { "name": "b", "values": [3, 4], "type": "stackedArea" },
            { "name": "c", "values": [30, 40], "type": "lineMarkers", "secondary": true } ],
            "axes": { "y2": { "title": "Right", "min": 0, "max": 50 } } });
        let x = chart_xml(&c, &clr, None);
        assert!(x.contains("<c:barChart>") && x.contains("<c:areaChart>") && x.contains("<c:lineChart>"), "three groups");
        assert!(x.contains(&format!("<c:axId val=\"{AX_VAL2}\"/>")) && x.contains("<c:crosses val=\"max\"/>"), "secondary axes");
        let r = round_trip(&c);
        assert_eq!(r["kind"], json!("combo"));
        let types: Vec<&str> = arr(&r, "series").iter().map(|s| sd(s, "type", "")).collect();
        assert_eq!(types, vec!["column", "stackedArea", "lineMarkers"]);
        assert_eq!(r["series"][2]["secondary"], json!(true));
        assert!(r["series"][0].get("secondary").is_none());
        assert_eq!(r["axes"]["y2"]["title"], json!("Right"));
        assert_eq!(r["axes"]["y2"]["max"], json!(50.0));
        // a column chart with one series on the secondary axis stays a column chart
        let mut c2 = base("column");
        c2["series"][1]["secondary"] = json!(true);
        let r2 = round_trip(&c2);
        assert_eq!(r2["kind"], json!("column"));
        assert_eq!(r2["series"][1]["secondary"], json!(true));
    }

    #[test]
    fn chart_elements_round_trip() {
        let mut c = base("column");
        c["dataLabels"] = json!({ "show": true, "value": true, "category": true, "series": false, "position": "outEnd", "numFmt": "0.0", "sep": "; " });
        c["dataTable"] = json!({ "show": true, "legendKeys": true, "hBorder": true, "vBorder": false, "outline": true });
        c["axes"] = json!({ "x": { "title": "Quarter", "reverse": true, "labelPos": "low", "crosses": 2.5, "majorGrid": true },
                            "y": { "title": "Value", "min": 1, "max": 1000, "logBase": 10, "numFmt": "#,##0", "majorGrid": true, "minorGrid": true, "majorTick": "cross", "minorTick": "in", "crosses": "max" } });
        c["gapWidth"] = json!(80);
        c["overlap"] = json!(-20);
        c["titleOverlay"] = json!(true);
        c["titleFont"] = json!({ "size": 24, "color": "#112233", "b": false, "i": true });
        c["legend"] = json!("topRight");
        c["legendOverlay"] = json!(true);
        c["chartArea"] = json!({ "fill": "#fafafa", "line": { "color": "#cccccc", "width": 2 }, "round": true });
        c["plotArea"] = json!({ "fill": "#eeeeee" });
        c["font"] = json!({ "size": 14, "color": "#333333", "family": "Arial", "b": true });
        c["blanks"] = json!("zero");
        c["series"][0]["color"] = json!("#ff0000");
        c["series"][0]["fillType"] = json!("gradient");
        c["series"][0]["color2"] = json!("#00ff00");
        c["series"][0]["line"] = json!({ "color": "#000000", "width": 2 });
        c["series"][0]["shadow"] = json!(true);
        c["series"][0]["invertIfNegative"] = json!(true);
        c["series"][0]["points"] = json!({ "1": { "color": "#0000ff", "label": { "show": false } } });
        c["series"][0]["trendlines"] = json!([{ "type": "poly", "order": 3, "forward": 1, "showEq": true, "showR2": true }, { "type": "movingAvg", "period": 2 }]);
        c["series"][1]["errorBars"] = json!({ "type": "percent", "value": 10, "dir": "plus", "endCap": false });
        c["series"][2]["errorBars"] = json!({ "type": "custom", "plus": [1, 2, 3], "minus": [0.5, 0.5, 0.5] });
        c["series"][2]["labels"] = json!({ "show": true, "value": false, "series": true, "position": "ctr" });
        let r = round_trip(&c);
        assert_eq!(r["dataLabels"]["show"], json!(true));
        assert_eq!(r["dataLabels"]["category"], json!(true));
        assert_eq!(r["dataLabels"]["position"], json!("outEnd"));
        assert_eq!(r["dataLabels"]["numFmt"], json!("0.0"));
        assert_eq!(r["dataLabels"]["sep"], json!("; "));
        assert_eq!(r["dataTable"]["vBorder"], json!(false));
        assert_eq!(r["dataTable"]["legendKeys"], json!(true));
        let ax = &r["axes"];
        assert_eq!((ax["x"]["title"].as_str(), ax["x"]["reverse"].as_bool(), ax["x"]["labelPos"].as_str(), ax["x"]["crosses"].as_f64()), (Some("Quarter"), Some(true), Some("low"), Some(2.5)));
        assert_eq!((ax["y"]["logBase"].as_f64(), ax["y"]["min"].as_f64(), ax["y"]["max"].as_f64(), ax["y"]["numFmt"].as_str()), (Some(10.0), Some(1.0), Some(1000.0), Some("#,##0")));
        assert_eq!((ax["y"]["minorGrid"].as_bool(), ax["y"]["majorTick"].as_str(), ax["y"]["minorTick"].as_str(), ax["y"]["crosses"].as_str()), (Some(true), Some("cross"), Some("in"), Some("max")));
        assert_eq!(ax["x"]["majorGrid"], json!(true));
        assert_eq!((r["gapWidth"].as_f64(), r["overlap"].as_f64()), (Some(80.0), Some(-20.0)));
        assert_eq!((r["titleOverlay"].as_bool(), r["titleFont"]["size"].as_f64(), r["titleFont"]["i"].as_bool(), r["titleFont"]["b"].as_bool()), (Some(true), Some(24.0), Some(true), Some(false)));
        assert_eq!((r["legend"].as_str(), r["legendOverlay"].as_bool()), (Some("topRight"), Some(true)));
        assert_eq!((r["chartArea"]["fill"].as_str(), r["chartArea"]["round"].as_bool()), (Some("#fafafa"), Some(true)));
        assert_eq!(r["plotArea"]["fill"], json!("#eeeeee"));
        assert_eq!((r["font"]["family"].as_str(), r["font"]["size"].as_f64(), r["font"]["b"].as_bool()), (Some("Arial"), Some(14.0), Some(true)));
        assert_eq!(r["blanks"], json!("zero"));
        let s0 = &r["series"][0];
        assert_eq!((s0["color"].as_str(), s0["fillType"].as_str(), s0["color2"].as_str()), (Some("#ff0000"), Some("gradient"), Some("#00ff00")));
        assert_eq!((s0["line"]["color"].as_str(), s0["shadow"].as_bool(), s0["invertIfNegative"].as_bool()), (Some("#000000"), Some(true), Some(true)));
        assert_eq!(s0["points"]["1"]["color"], json!("#0000ff"));
        assert_eq!(s0["points"]["1"]["label"]["show"], json!(false));
        assert_eq!((s0["trendlines"][0]["type"].as_str(), s0["trendlines"][0]["order"].as_f64(), s0["trendlines"][0]["showEq"].as_bool(), s0["trendlines"][0]["forward"].as_f64()), (Some("poly"), Some(3.0), Some(true), Some(1.0)));
        assert_eq!((s0["trendlines"][1]["type"].as_str(), s0["trendlines"][1]["period"].as_f64()), (Some("movingAvg"), Some(2.0)));
        let e1 = &r["series"][1]["errorBars"];
        assert_eq!((e1["type"].as_str(), e1["value"].as_f64(), e1["dir"].as_str(), e1["endCap"].as_bool()), (Some("percent"), Some(10.0), Some("plus"), Some(false)));
        let e2 = &r["series"][2]["errorBars"];
        assert_eq!((e2["type"].as_str(), e2["plus"].clone(), e2["minus"][1].as_f64()), (Some("custom"), json!([1.0, 2.0, 3.0]), Some(0.5)));
        assert_eq!((r["series"][2]["labels"]["series"].as_bool(), r["series"][2]["labels"]["position"].as_str()), (Some(true), Some("ctr")));
    }

    #[test]
    fn chart_filters_and_line_elements_round_trip() {
        let mut c = base("line");
        c["categories"] = json!(["A", "B", "C", "D"]);
        for (i, s) in c["series"].as_array_mut().unwrap().iter_mut().enumerate() {
            s["values"] = json!([1 + i, 2, 3, 4]);
        }
        c["hiddenCats"] = json!([1]);
        c["series"][2]["hidden"] = json!(true);
        c["hiLowLines"] = json!(true);
        c["upDownBars"] = json!(true);
        c["dropLines"] = json!(true);
        c["series"][0]["marker"] = json!({ "symbol": "diamond", "size": 10 });
        c["series"][0]["smooth"] = json!(true);
        c["series"][0]["line"] = json!({ "color": "#123456", "width": 3, "dash": "dash" });
        let x = chart_xml(&c, &clr, None);
        assert!(x.contains("(Sheet1!$A$2,Sheet1!$A$4:$A$5)"), "union reference skips the hidden category");
        assert!(x.contains("filteredLineSeries"), "hidden series in the c15 extension");
        let r = round_trip(&c);
        assert_eq!(r["hiddenCats"], json!([1]));
        assert_eq!(r["categories"], json!(["A", "B", "C", "D"]));
        assert_eq!(r["series"][0]["values"], json!([1.0, 2.0, 3.0, 4.0]));
        assert_eq!(r["series"][2]["hidden"], json!(true));
        assert!(r["series"][0].get("hidden").is_none());
        assert_eq!((r["hiLowLines"].as_bool(), r["upDownBars"].as_bool(), r["dropLines"].as_bool()), (Some(true), Some(true), Some(true)));
        let s0 = &r["series"][0];
        assert_eq!((s0["marker"]["symbol"].as_str(), s0["smooth"].as_bool(), s0["line"]["dash"].as_str(), s0["color"].as_str()), (Some("diamond"), Some(true), Some("dash"), Some("#123456")));
        let mut st = base("column");
        st["grouping"] = json!("stacked");
        st["seriesLines"] = json!(true);
        assert_eq!(round_trip(&st)["seriesLines"], json!(true));
    }

    #[test]
    fn chart_values_come_from_the_workbook_when_caches_are_missing() {
        let c = base("column");
        let x = chart_xml(&c, &clr, None);
        // strip the caches
        let mut stripped = String::new();
        let mut rest = x.as_str();
        while let Some(i) = rest.find("<c:numCache>") {
            stripped.push_str(&rest[..i]);
            let j = rest[i..].find("</c:numCache>").unwrap() + i + "</c:numCache>".len();
            rest = &rest[j..];
        }
        stripped.push_str(rest);
        let root = xml::parse(stripped.as_bytes()).unwrap();
        let grid = crate::xlsx::read(&crate::xlsx::write(&chart_grid(&c)).unwrap()).unwrap();
        let r = chart_from_xml(&root, &col, Some(&grid)).unwrap();
        assert_eq!(r["series"][1]["values"], json!([3.0, 2.0, 1.0]));
    }
}
