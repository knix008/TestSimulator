//! Charts in presentation files: the classic part (c:chartSpace) for every kind it has a form for, the newer
//! part (cx:chartSpace) for histogram, Pareto, box and whisker, waterfall, funnel, treemap and sunburst, and the
//! small workbook with the data that other programs edit. A chart the part cannot say in full also carries our
//! own copy, used as long as nobody changed the part since.

use super::dml;
use crate::model::*;
use crate::util::{self, attr, child, children, descendant, esc, Node};
use serde_json::{json, Map, Value};
use std::fmt::Write;

const PALETTE: [&str; 6] = ["accent1", "accent2", "accent3", "accent4", "accent5", "accent6"];
pub const NS_CX: &str = "http://schemas.microsoft.com/office/drawing/2014/chartex";
pub const CT_CX: &str = "application/vnd.ms-office.chartex+xml";
pub const REL_CX: &str = "http://schemas.microsoft.com/office/2014/relationships/chartEx";
const OWN: &str = "urn:myomnidocs:slide";
/// The kinds only the newer part has.
const NEWER: [&str; 7] = ["histogram", "pareto", "boxWhisker", "waterfall", "funnel", "treemap", "sunburst"];

/// Whether the chart needs the newer part.
pub fn is_newer(c: &Chart) -> bool {
    NEWER.contains(&c.kind.as_str()) && !c.series.is_empty()
}

/// The kind without its flags: "barStacked" → ("bar", stacked, percent, markers).
pub fn base_kind(c: &Chart) -> (&str, bool, bool, bool) {
    let k = c.kind.as_str();
    let (k, stacked, percent) = match k.strip_suffix("Percent") {
        Some(b) => (b, true, true),
        None => k.strip_suffix("Stacked").map_or((k, false, false), |b| (b, true, false)),
    };
    let (k, markers) = k.strip_suffix("Markers").map_or((k, false), |b| (b, true));
    let percent = percent || c.percent;
    (if k.is_empty() { "column" } else { k }, stacked || c.stacked || percent, percent, markers || c.more.get("markers").and_then(Value::as_bool).unwrap_or(false))
}

/// The chart with its kind in the plain form (a base kind and flags), without empty options.
pub fn plain(c: &Chart) -> Chart {
    let (k, stacked, percent, markers) = base_kind(c);
    let mut out = Chart { kind: k.into(), stacked, percent, ..c.clone() };
    if markers && k == "line" {
        out.more.insert("markers".into(), true.into());
    } else {
        out.more.remove("markers");
    }
    out.data_labels |= out.more.contains_key("labels");
    out.more.retain(|_, v| !matches!(v, Value::Null | Value::Bool(false)) && v.as_array().is_none_or(|a| !a.is_empty()) && v.as_object().is_none_or(|o| !o.is_empty()));
    out
}

// ───────────────────────── small readers of the options

fn s<'a>(o: Option<&'a Value>, k: &str) -> Option<&'a str> {
    o.and_then(|v| v.get(k)).and_then(Value::as_str).filter(|t| !t.is_empty())
}
fn f(o: Option<&Value>, k: &str) -> Option<f64> {
    o.and_then(|v| v.get(k)).and_then(|v| v.as_f64().or_else(|| v.as_str().and_then(|t| t.trim().parse().ok())))
}
fn b(o: Option<&Value>, k: &str) -> bool {
    o.and_then(|v| v.get(k)).and_then(Value::as_bool).unwrap_or(false)
}
fn bit(v: bool) -> u8 {
    u8::from(v)
}

fn num(v: f64) -> String {
    if v.fract() == 0.0 && v.abs() < 1e15 {
        format!("{}", v as i64)
    } else {
        format!("{v}")
    }
}

// ───────────────────────── the data as a sheet

/// The columns of the chart's sheet: the heading and the cells.
struct Grid {
    cols: Vec<(String, Vec<Cell>)>,
    rows: usize,
    /// How many of the first columns are categories (none for scatter and bubble: numbers there).
    levels: usize,
    /// Column of each series' values, and of its x values.
    vals: Vec<usize>,
    xs: Vec<usize>,
}

enum Cell {
    Text(String),
    Num(f64),
    None,
}

/// "Fruit > Apple" of the charts with levels: the outermost first.
fn levels_of(c: &Chart) -> Vec<Vec<String>> {
    if !matches!(c.kind.as_str(), "treemap" | "sunburst") {
        return vec![c.categories.clone()];
    }
    let parts: Vec<Vec<&str>> = c.categories.iter().map(|t| t.split(" > ").map(str::trim).collect()).collect();
    let n = parts.iter().map(Vec::len).max().unwrap_or(1).max(1);
    (0..n).map(|l| parts.iter().map(|p| p.get(l).copied().unwrap_or("").to_string()).collect()).collect()
}

fn x_values(c: &Chart, i: usize) -> Vec<f64> {
    let ser = &c.series[i];
    if !ser.x_values.is_empty() {
        return ser.x_values.clone();
    }
    if let Some(x) = c.series.iter().map(|s| &s.x_values).find(|x| !x.is_empty()) {
        return x.clone();
    }
    (0..ser.values.len()).map(|k| c.categories.get(k).and_then(|t| t.trim().parse().ok()).unwrap_or(k as f64 + 1.0)).collect()
}

impl Grid {
    fn of(c: &Chart) -> Grid {
        let numeric = matches!(c.kind.as_str(), "scatter" | "bubble");
        let mut g = Grid { cols: Vec::new(), rows: 0, levels: 0, vals: Vec::new(), xs: Vec::new() };
        if !numeric {
            for l in levels_of(c) {
                g.cols.push((String::new(), l.into_iter().map(Cell::Text).collect()));
                g.levels += 1;
            }
        }
        let nums = |v: &[f64]| v.iter().map(|v| if v.is_finite() { Cell::Num(*v) } else { Cell::None }).collect::<Vec<_>>();
        let mut last: Option<(Vec<f64>, usize)> = None;
        for (i, ser) in c.series.iter().enumerate() {
            if numeric {
                let x = x_values(c, i);
                let same = last.as_ref().filter(|l| l.0 == x).map(|l| l.1);
                let at = same.unwrap_or_else(|| {
                    g.cols.push(("X".into(), nums(&x)));
                    g.cols.len() - 1
                });
                last = Some((x, at));
                g.xs.push(at);
            }
            g.cols.push((ser.name.clone(), nums(&ser.values)));
            g.vals.push(g.cols.len() - 1);
        }
        g.rows = g.cols.iter().map(|c| c.1.len()).max().unwrap_or(0);
        g
    }

    fn range(&self, from: usize, to: usize) -> String {
        format!("Sheet1!${}$2:${}${}", col_name(from), col_name(to), self.rows.max(1) + 1)
    }
}

fn col_name(i: usize) -> String {
    let (mut n, mut s) = (i, String::new());
    loop {
        s.insert(0, (b'A' + (n % 26) as u8) as char);
        if n < 26 {
            return s;
        }
        n = n / 26 - 1;
    }
}

/// The chart's data as a small workbook, for programs that edit it there.
pub fn workbook(c: &Chart) -> Option<Vec<u8>> {
    let g = Grid::of(&plain(c));
    let head = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#;
    let mut rows = String::new();
    for r in 0..=g.rows {
        let _ = write!(rows, r#"<row r="{}">"#, r + 1);
        for (i, (name, cells)) in g.cols.iter().enumerate() {
            let at = format!("{}{}", col_name(i), r + 1);
            let text = |t: &str| format!(r#"<c r="{at}" t="inlineStr"><is><t xml:space="preserve">{}</t></is></c>"#, esc(t));
            match (r, r.checked_sub(1).and_then(|k| cells.get(k))) {
                (0, _) if !name.is_empty() => rows.push_str(&text(name)),
                (_, Some(Cell::Text(t))) if !t.is_empty() => rows.push_str(&text(t)),
                (_, Some(Cell::Num(v))) => {
                    let _ = write!(rows, r#"<c r="{at}"><v>{}</v></c>"#, num(*v));
                }
                _ => {}
            }
        }
        rows.push_str("</row>");
    }
    let main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    let rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    let pkg = "http://schemas.openxmlformats.org/package/2006/relationships";
    let ct = "application/vnd.openxmlformats-officedocument.spreadsheetml";
    let mut zip = util::ZipOut::new();
    let mut part = |name: &str, body: String| zip.text(name, &format!("{head}{body}")).ok();
    part(
        "[Content_Types].xml",
        format!(
            r#"<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="{ct}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="{ct}.worksheet+xml"/></Types>"#
        ),
    )?;
    part("_rels/.rels", format!(r#"<Relationships xmlns="{pkg}"><Relationship Id="rId1" Type="{rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>"#))?;
    part("xl/workbook.xml", format!(r#"<workbook xmlns="{main}" xmlns:r="{rel}"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>"#))?;
    part("xl/_rels/workbook.xml.rels", format!(r#"<Relationships xmlns="{pkg}"><Relationship Id="rId1" Type="{rel}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>"#))?;
    part("xl/worksheets/sheet1.xml", format!(r#"<worksheet xmlns="{main}"><sheetData>{rows}</sheetData></worksheet>"#))?;
    zip.finish().ok()
}

// ───────────────────────── writing

fn points_of(items: impl Iterator<Item = Option<String>>, n: usize) -> String {
    let mut s = format!(r#"<c:ptCount val="{n}"/>"#);
    for (i, v) in items.enumerate() {
        if let Some(v) = v {
            let _ = write!(s, r#"<c:pt idx="{i}"><c:v>{v}</c:v></c:pt>"#);
        }
    }
    s
}

/// Text: a reference into the chart's sheet with its cache, or the values themselves.
fn strs(values: &[String], at: Option<String>) -> String {
    let pts = points_of(values.iter().map(|v| Some(esc(v))), values.len());
    match at {
        Some(f) => format!("<c:strRef><c:f>{f}</c:f><c:strCache>{pts}</c:strCache></c:strRef>"),
        None => format!("<c:strLit>{pts}</c:strLit>"),
    }
}

/// Numbers, the same way.
fn nums(values: &[f64], at: Option<String>) -> String {
    let pts = points_of(values.iter().map(|v| v.is_finite().then(|| num(*v))), values.len());
    match at {
        Some(f) => format!("<c:numRef><c:f>{f}</c:f><c:numCache><c:formatCode>General</c:formatCode>{pts}</c:numCache></c:numRef>"),
        None => format!("<c:numLit><c:formatCode>General</c:formatCode>{pts}</c:numLit>"),
    }
}

fn text_props(size: f64, color: &str) -> String {
    format!(
        r#"<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="{}">{}<a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/></a:defRPr></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>"#,
        (size * 100.0).round() as i64,
        dml::solid(color, None, 1.0)
    )
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Group {
    Area,
    Bar,
    Pie,
    Doughnut,
    Scatter,
    Bubble,
    Radar,
    Stock,
    Surface,
    Line,
}

fn group_of(kind: &str) -> Group {
    match kind {
        "line" | "line3D" => Group::Line,
        "area" | "area3D" => Group::Area,
        "pie" | "pieExploded" | "pie3D" | "pieOfPie" | "barOfPie" => Group::Pie,
        "doughnut" => Group::Doughnut,
        "scatter" => Group::Scatter,
        "bubble" => Group::Bubble,
        "radar" | "radarFilled" => Group::Radar,
        "stockHLC" | "stockOHLC" | "stockVHLC" | "stockVOHLC" => Group::Stock,
        "heatmap" | "surface" | "surfaceWire" | "contour" | "contourWire" => Group::Surface,
        _ => Group::Bar,
    }
}

/// The kinds drawn in true 3-D (series one behind the other).
const TRUE_3D: [&str; 5] = ["column3D", "bar3D", "line3D", "area3D", "pie3D"];

/// The `view3D` of a true 3-D chart (the page's defaults: src/office/chartplus.js).
fn view3d_xml(c: &Chart) -> String {
    let v = c.more.get("view3d");
    let pie = c.kind == "pie3D";
    let rot_x = f(v, "rotX").unwrap_or(if pie { 30.0 } else { 15.0 }).clamp(-90.0, 90.0).round();
    let rot_y = f(v, "rotY").unwrap_or(if pie { 0.0 } else { 20.0 }).round().rem_euclid(360.0);
    let right = b(v, "rightAngle");
    let mut x = format!(r#"<c:view3D><c:rotX val="{rot_x}"/>"#);
    if let Some(h) = f(v, "height") {
        let _ = write!(x, r#"<c:hPercent val="{}"/>"#, h.clamp(5.0, 500.0).round());
    }
    let _ = write!(x, r#"<c:rotY val="{rot_y}"/>"#);
    if !pie {
        let _ = write!(x, r#"<c:depthPercent val="{}"/>"#, f(v, "depth").unwrap_or(100.0).clamp(20.0, 2000.0).round());
    }
    let _ = write!(x, r#"<c:rAngAx val="{}"/>"#, bit(right));
    if !right {
        let _ = write!(x, r#"<c:perspective val="{}"/>"#, (f(v, "perspective").unwrap_or(15.0).clamp(0.0, 120.0) * 2.0).round());
    }
    x.push_str("</c:view3D>");
    x
}

fn label_pos(group: Group, stacked: bool, pos: &str) -> Option<&'static str> {
    let linear = matches!(group, Group::Line | Group::Scatter | Group::Stock | Group::Bubble);
    match pos {
        _ if matches!(group, Group::Area | Group::Doughnut | Group::Radar | Group::Surface) => None,
        "center" => Some("ctr"),
        "inside" if linear => Some("r"),
        "inside" => Some("inEnd"),
        "below" if linear => Some("b"),
        "below" if group == Group::Bar => Some("inBase"),
        "above" | "outside" if linear => Some("t"),
        "above" | "outside" if group == Group::Pie || !stacked => Some("outEnd"),
        _ => None,
    }
}

fn data_labels(chart: &Chart, group: Group, stacked: bool, text: &str) -> String {
    let o = chart.more.get("labels");
    if !chart.data_labels && o.is_none() {
        return String::new();
    }
    let any = ["value", "category", "series", "percent"].iter().any(|k| b(o, k));
    let pie = matches!(group, Group::Pie | Group::Doughnut);
    let format = s(o, "numFmt").map(|c| format!(r#"<c:numFmt formatCode="{}" sourceLinked="0"/>"#, esc(c))).unwrap_or_default();
    let pos = s(o, "position").and_then(|p| label_pos(group, stacked, p)).map(|p| format!(r#"<c:dLblPos val="{p}"/>"#)).unwrap_or_default();
    format!(
        r#"<c:dLbls>{format}<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>{}{pos}<c:showLegendKey val="0"/><c:showVal val="{}"/><c:showCatName val="{}"/><c:showSerName val="{}"/><c:showPercent val="{}"/><c:showBubbleSize val="0"/>{}</c:dLbls>"#,
        text_props(11.0, text),
        bit(!any || b(o, "value")),
        bit(b(o, "category")),
        bit(b(o, "series")),
        bit(pie && b(o, "percent")),
        if group == Group::Pie { r#"<c:showLeaderLines val="1"/>"# } else { "" }
    )
}

fn trendline(o: Option<&Value>, color: &str) -> String {
    let Some(t) = o.and_then(|o| o.get("trendline")).filter(|t| s(Some(t), "type").is_some()) else { return String::new() };
    let t = Some(t);
    let ty = match s(t, "type").unwrap_or("") {
        "exponential" => "exp",
        "logarithmic" => "log",
        "polynomial" => "poly",
        "power" => "power",
        "movingAverage" => "movingAvg",
        _ => "linear",
    };
    let mut x = String::from("<c:trendline>");
    if let Some(n) = s(t, "name") {
        let _ = write!(x, "<c:name>{}</c:name>", esc(n));
    }
    let _ = write!(x, r#"<c:spPr><a:ln w="19050" cap="rnd">{}<a:prstDash val="sysDot"/></a:ln></c:spPr><c:trendlineType val="{ty}"/>"#, dml::solid(color, None, 1.0));
    if ty == "poly" {
        let _ = write!(x, r#"<c:order val="{}"/>"#, f(t, "order").unwrap_or(2.0).clamp(2.0, 6.0) as u32);
    }
    if ty == "movingAvg" {
        let _ = write!(x, r#"<c:period val="{}"/>"#, f(t, "period").unwrap_or(2.0).clamp(2.0, 255.0) as u32);
    }
    for k in ["forward", "backward"] {
        if let Some(v) = f(t, k).filter(|v| *v > 0.0) {
            let _ = write!(x, r#"<c:{k} val="{}"/>"#, num(v));
        }
    }
    let _ = write!(x, r#"<c:dispRSqr val="{}"/><c:dispEq val="{}"/></c:trendline>"#, bit(b(t, "showR2")), bit(b(t, "showEquation")));
    x
}

fn error_bars(o: Option<&Value>, group: Group, line: &str) -> String {
    let Some(e) = o.and_then(|o| o.get("errorBars")).filter(|t| s(Some(t), "type").is_some()) else { return String::new() };
    let e = Some(e);
    let ty = match s(e, "type").unwrap_or("") {
        "percent" => "percentage",
        "stdDev" => "stdDev",
        "stdErr" => "stdErr",
        "custom" => "cust",
        _ => "fixedVal",
    };
    let dir = s(e, "direction").filter(|d| matches!(*d, "plus" | "minus")).unwrap_or("both");
    let mut x = String::from("<c:errBars>");
    if matches!(group, Group::Scatter | Group::Bubble) {
        x.push_str(r#"<c:errDir val="y"/>"#);
    }
    let _ = write!(x, r#"<c:errBarType val="{dir}"/><c:errValType val="{ty}"/><c:noEndCap val="0"/>"#);
    if ty == "cust" {
        for k in ["plus", "minus"] {
            let v: Vec<f64> = s(e, k).unwrap_or("0").split([',', ';']).filter_map(|t| t.trim().parse().ok()).collect();
            let _ = write!(x, "<c:{k}>{}</c:{k}>", nums(&v, None));
        }
    } else if ty != "stdErr" {
        let _ = write!(x, r#"<c:val val="{}"/>"#, num(f(e, "value").unwrap_or(if ty == "percentage" { 5.0 } else { 1.0 })));
    }
    let _ = write!(x, r#"<c:spPr><a:ln w="9525">{}</a:ln></c:spPr></c:errBars>"#, dml::solid(line, None, 1.0));
    x
}

/// Colours and the sheet's references while a part is written.
struct W<'a> {
    c: &'a Chart,
    theme: &'a Theme,
    text: String,
    grid: String,
    sheet: Option<Grid>,
}

/// What a value axis is like.
struct ValAxis<'a> {
    id: u32,
    cross: u32,
    pos: &'a str,
    o: Option<&'a Value>,
    limits: (Option<f64>, Option<f64>),
    grid: bool,
    title: &'a str,
    percent: bool,
    crosses: &'a str,
    between: &'a str,
    line: bool,
}

impl W<'_> {
    fn accent(&self, i: usize) -> String {
        let c = self.theme.colors.slot(PALETTE[i % 6]).unwrap_or("#4472c4").to_string();
        if i % 12 >= 6 {
            util::apply_mods(&c, &[("lumMod".into(), 60000.0)]).0
        } else {
            c
        }
    }

    fn opt(&self, i: usize) -> Option<&Value> {
        self.c.more.get("seriesOptions").and_then(|a| a.get(i))
    }

    fn color(&self, i: usize) -> String {
        s(self.opt(i), "color").map(str::to_string).or_else(|| self.c.series[i].color.clone()).unwrap_or_else(|| self.theme.colors.slot(PALETTE[i % 6]).unwrap_or("#4472c4").to_string())
    }

    fn title(&self, t: &str, size: u32, turn: bool) -> String {
        if t.is_empty() {
            return String::new();
        }
        let face = dml::solid(&self.text, None, 1.0);
        format!(
            r#"<c:title><c:tx><c:rich><a:bodyPr{}/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="{size}" b="0">{face}</a:defRPr></a:pPr><a:r><a:rPr lang="{}" sz="{size}" b="0">{face}</a:rPr><a:t>{}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>"#,
            if turn { r#" rot="-5400000" vert="horz""# } else { "" },
            if util::has_hangul(t) { "ko-KR" } else { "en-US" },
            esc(t)
        )
    }

    /// The sheet range of series `i`'s values (or its x values).
    fn range(&self, i: usize, x: bool) -> Option<String> {
        let g = self.sheet.as_ref()?;
        let k = *if x { &g.xs } else { &g.vals }.get(i)?;
        Some(g.range(k, k))
    }

    fn series(&self, group: Group, kind: &str, stacked: bool, markers: bool, i: usize) -> String {
        let ser = &self.c.series[i];
        let o = self.opt(i);
        let c = self.color(i);
        let name = match &self.sheet {
            Some(g) => format!("<c:strRef><c:f>Sheet1!${}$1</c:f><c:strCache>{}</c:strCache></c:strRef>", col_name(g.vals[i]), points_of(std::iter::once(Some(esc(&ser.name))), 1)),
            None => format!("<c:v>{}</c:v>", esc(&ser.name)),
        };
        let mut x = format!(r#"<c:ser><c:idx val="{i}"/><c:order val="{i}"/><c:tx>{name}</c:tx>"#);
        let marker = o.and_then(|o| o.get("marker")).and_then(Value::as_bool).unwrap_or(match group {
            Group::Scatter => true,
            Group::Stock => i + 1 == self.c.series.len(),
            _ => markers,
        });
        let round = |c: &str| format!(r#"<c:spPr><a:ln w="28575" cap="rnd">{}<a:round/></a:ln></c:spPr>"#, dml::solid(c, None, 1.0));
        match group {
            Group::Stock => x.push_str(r#"<c:spPr><a:ln w="19050"><a:noFill/></a:ln></c:spPr>"#),
            Group::Scatter if !b(o, "smooth") && !b(o, "line") => x.push_str(r#"<c:spPr><a:ln w="19050"><a:noFill/></a:ln></c:spPr>"#),
            Group::Radar if kind == "radarFilled" => {
                let _ = write!(x, "<c:spPr>{}</c:spPr>", dml::solid(&c, None, 0.6));
            }
            Group::Line | Group::Scatter | Group::Radar => x.push_str(&round(&c)),
            Group::Pie | Group::Doughnut => x.push_str(r#"<c:spPr><a:ln w="19050"><a:solidFill><a:schemeClr val="bg1"/></a:solidFill></a:ln></c:spPr>"#),
            Group::Area => {
                let _ = write!(x, "<c:spPr>{}<a:ln><a:noFill/></a:ln></c:spPr>", dml::solid(&c, None, 0.85));
            }
            Group::Surface => {}
            Group::Bar | Group::Bubble => {
                let _ = write!(x, r#"<c:spPr>{}<a:ln><a:noFill/></a:ln></c:spPr><c:invertIfNegative val="0"/>"#, dml::solid(&c, None, if group == Group::Bubble { 0.7 } else { 1.0 }));
            }
        }
        match group {
            Group::Line | Group::Scatter | Group::Radar | Group::Stock if marker => {
                let _ = write!(x, r#"<c:marker><c:symbol val="{}"/><c:size val="5"/><c:spPr>{}<a:ln><a:noFill/></a:ln></c:spPr></c:marker>"#, if group == Group::Stock { "dash" } else { "circle" }, dml::solid(&c, None, 1.0));
            }
            Group::Line | Group::Scatter | Group::Radar | Group::Stock => x.push_str(r#"<c:marker><c:symbol val="none"/></c:marker>"#),
            Group::Pie | Group::Doughnut => {
                let out = if kind == "pieExploded" { r#"<c:explosion val="12"/>"# } else { "" };
                x.push_str(out);
                let own = self.c.more.get("pointColors");
                for j in 0..ser.values.len() {
                    let pc = own.and_then(|a| a.get(j)).and_then(Value::as_str).filter(|c| !c.is_empty()).map_or_else(|| self.accent(j), str::to_string);
                    let _ = write!(
                        x,
                        r#"<c:dPt><c:idx val="{j}"/><c:bubble3D val="0"/>{out}<c:spPr>{}<a:ln w="19050"><a:solidFill><a:schemeClr val="bg1"/></a:solidFill></a:ln></c:spPr></c:dPt>"#,
                        dml::solid(&pc, None, 1.0)
                    );
                }
            }
            _ => {}
        }
        if group != Group::Surface {
            x.push_str(&data_labels(self.c, group, stacked, &self.text));
        }
        if matches!(group, Group::Bar | Group::Line | Group::Area | Group::Scatter | Group::Bubble) {
            if !stacked {
                x.push_str(&trendline(o, &c));
            }
            x.push_str(&error_bars(o, group, &self.text));
        }
        if matches!(group, Group::Scatter | Group::Bubble) {
            let _ = write!(x, "<c:xVal>{}</c:xVal><c:yVal>{}</c:yVal>", nums(&x_values(self.c, i), self.range(i, true)), nums(&ser.values, self.range(i, false)));
            if group == Group::Bubble {
                let size = self.c.series.get(i + 1).map_or_else(|| vec![1.0; ser.values.len()], |s| s.values.clone());
                let _ = write!(x, r#"<c:bubbleSize>{}</c:bubbleSize><c:bubble3D val="0"/>"#, nums(&size, self.range(i + 1, false)));
            }
        } else {
            let _ = write!(x, "<c:cat>{}</c:cat><c:val>{}</c:val>", strs(&self.c.categories, self.sheet.as_ref().map(|g| g.range(0, 0))), nums(&ser.values, self.range(i, false)));
        }
        if matches!(group, Group::Line | Group::Scatter | Group::Stock) {
            let _ = write!(x, r#"<c:smooth val="{}"/>"#, bit(b(o, "smooth")));
        }
        x.push_str("</c:ser>");
        x
    }

    fn scaling(o: Option<&Value>, (min, max): (Option<f64>, Option<f64>), flip: bool) -> String {
        let mut x = String::from("<c:scaling>");
        let log = o.and_then(|v| v.get("log")).and_then(|l| l.as_f64().filter(|v| *v >= 2.0).or_else(|| l.as_bool().filter(|v| *v).map(|_| 10.0)));
        if let Some(v) = log {
            let _ = write!(x, r#"<c:logBase val="{}"/>"#, num(v));
        }
        let _ = write!(x, r#"<c:orientation val="{}"/>"#, if b(o, "reverse") != flip { "maxMin" } else { "minMax" });
        for (k, v) in [("max", max.or_else(|| f(o, "max"))), ("min", min.or_else(|| f(o, "min")))] {
            if let Some(v) = v {
                let _ = write!(x, r#"<c:{k} val="{}"/>"#, num(v));
            }
        }
        x.push_str("</c:scaling>");
        x
    }

    fn val_axis(&self, a: &ValAxis) -> String {
        let face = format!(r#"<a:ln w="9525">{}</a:ln>"#, dml::solid(&self.grid, None, 1.0));
        format!(
            r#"<c:valAx><c:axId val="{}"/>{}<c:delete val="0"/><c:axPos val="{}"/>{}{}<c:numFmt formatCode="{}" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:noFill/>{}</c:spPr>{}<c:crossAx val="{}"/><c:crosses val="{}"/><c:crossBetween val="{}"/>{}</c:valAx>"#,
            a.id,
            Self::scaling(a.o, a.limits, false),
            a.pos,
            if a.grid { format!("<c:majorGridlines><c:spPr>{face}</c:spPr></c:majorGridlines>") } else { String::new() },
            self.title(a.title, 1200, matches!(a.pos, "l" | "r")),
            s(a.o, "numFmt").map_or_else(|| if a.percent { "0%".to_string() } else { "General".to_string() }, esc),
            if a.line { face.as_str() } else { "<a:ln><a:noFill/></a:ln>" },
            text_props(12.0, &self.text),
            a.cross,
            a.crosses,
            a.between,
            f(a.o, "major").filter(|v| *v > 0.0).map(|v| format!(r#"<c:majorUnit val="{}"/>"#, num(v))).unwrap_or_default()
        )
    }

    /// The category axis; hidden for the second group (`delete`).
    fn cat_axis(&self, ids: (u32, u32), o: Option<&Value>, bar: bool, title: &str, delete: bool) -> String {
        let face = format!(r#"<a:ln w="9525">{}</a:ln>"#, dml::solid(&self.grid, None, 1.0));
        format!(
            r#"<c:catAx><c:axId val="{}"/>{}<c:delete val="{}"/><c:axPos val="{}"/>{}{}<c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:noFill/>{face}</c:spPr>{}<c:crossAx val="{}"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>"#,
            ids.0,
            Self::scaling(o, (None, None), bar),
            bit(delete),
            if bar { "l" } else { "b" },
            if b(o, "gridlines") && !delete { format!("<c:majorGridlines><c:spPr>{face}</c:spPr></c:majorGridlines>") } else { String::new() },
            self.title(title, 1200, bar),
            text_props(12.0, &self.text),
            ids.1
        )
    }

    fn area_fill(&self, key: &str) -> String {
        match self.c.more.get(key).and_then(Value::as_str).filter(|c| !c.is_empty()) {
            Some(c) => format!("<c:spPr>{}<a:ln><a:noFill/></a:ln></c:spPr>", dml::solid(c, None, 1.0)),
            None => "<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>".into(),
        }
    }
}

/// What the classic part shows for a kind only the newer part has.
fn stand_in(c: &Chart) -> Chart {
    let kind = match c.kind.as_str() {
        "funnel" => "bar",
        // No classic form: the map's values as columns (our own copy keeps the map).
        "filledMap" => "column",
        k if NEWER.contains(&k) => "column",
        _ => return c.clone(),
    };
    Chart { kind: kind.into(), stacked: false, percent: false, ..c.clone() }
}

fn writer<'a>(c: &'a Chart, theme: &'a Theme, linked: bool) -> W<'a> {
    let text = crate::themes::text_color(theme);
    let grid = util::mix(&text, &crate::themes::resolve(theme, "bg1").map(|c| c.0).unwrap_or_else(|| "#ffffff".into()), 0.8);
    W { c, theme, text, grid, sheet: linked.then(|| Grid::of(c)) }
}

/// The classic chart part; its values in the part itself.
pub fn write(chart: &Chart, theme: &Theme) -> String {
    let chart = plain(chart);
    with_own(classic(&stand_in(&chart), theme, false), &chart, &|x| read(x, &srgb))
}

/// The classic chart part, its values taken from the workbook beside it (relationship rId1).
pub fn write_linked(chart: &Chart, theme: &Theme) -> String {
    let chart = plain(chart);
    with_own(classic(&stand_in(&chart), theme, true), &chart, &|x| read(x, &srgb))
}

fn srgb(n: Node) -> Option<String> {
    let c = if n.tag_name().name() == "srgbClr" { Some(n) } else { n.descendants().find(|d| d.tag_name().name() == "srgbClr") };
    c.and_then(|c| attr(c, "val")).map(|v| format!("#{}", v.to_ascii_lowercase()))
}

/// What tells two charts apart (FNV-1a over the JSON).
fn print(c: &Chart) -> String {
    let text = serde_json::to_string(&plain(c)).unwrap_or_default();
    let h = text.bytes().fold(0xcbf2_9ce4_8422_2325u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x0000_0100_0000_01b3));
    format!("{h:016x}")
}

/// Adds our own copy when the part alone does not read back the same.
fn with_own(xml: String, chart: &Chart, back: &dyn Fn(&str) -> Option<Chart>) -> String {
    let native = back(&xml);
    if native.as_ref().is_some_and(|n| plain(n) == *chart) {
        return xml;
    }
    let (Some(native), Some(at)) = (native, xml.rfind("</")) else { return xml };
    let ns = if xml.contains("<cx:chartSpace") { "cx" } else { "c" };
    let own = esc(&serde_json::to_string(chart).unwrap_or_default());
    format!(r#"{}<{ns}:extLst><{ns}:ext uri="{OWN}"><o:chart xmlns:o="{OWN}" print="{}">{own}</o:chart></{ns}:ext></{ns}:extLst>{}"#, &xml[..at], print(&native), &xml[at..])
}

/// Our own copy, when the part still says what we wrote.
fn own_copy(root: Node, native: &Chart) -> Option<Chart> {
    let own = child(root, "extLst").into_iter().flat_map(|l| children(l, "ext")).filter(|e| attr(*e, "uri") == Some(OWN)).find_map(|e| child(e, "chart"))?;
    (attr(own, "print") == Some(print(native).as_str())).then(|| serde_json::from_str(&util::all_text(own)).ok()).flatten()
}

fn classic(chart: &Chart, theme: &Theme, linked: bool) -> String {
    let w = writer(chart, theme, linked);
    let (kind, stacked, percent, markers) = base_kind(chart);
    let mut out = format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="{}" xmlns:a="{}" xmlns:r="{}"><c:date1904 val="0"/><c:roundedCorners val="0"/><c:chart>"#, super::NS_C, super::NS_A, super::NS_R);
    if chart.title.is_empty() {
        out.push_str(r#"<c:autoTitleDeleted val="1"/>"#);
    } else {
        let _ = write!(out, r#"{}<c:autoTitleDeleted val="0"/>"#, w.title(&chart.title, 1600, false));
    }
    // Each series' group and axis.
    let base = if kind == "combo" { Group::Bar } else { group_of(kind) };
    let mixes = matches!(base, Group::Bar | Group::Line | Group::Area) && kind != "bar";
    let volume = matches!(kind, "stockVHLC" | "stockVOHLC");
    let true3d = TRUE_3D.contains(&kind);
    let members: Vec<(bool, Group, usize)> = (0..chart.series.len())
        .step_by(if base == Group::Bubble { 2 } else { 1 })
        .map(|i| {
            // Stock with volume: the volume in columns on the first axes, the prices on the second.
            if volume {
                return if i == 0 { (false, Group::Bar, i) } else { (true, Group::Stock, i) };
            }
            let o = w.opt(i);
            let g = match s(o, "type").filter(|_| mixes) {
                Some("line") => Group::Line,
                Some("area") => Group::Area,
                Some("column") => Group::Bar,
                _ if kind == "combo" && i > 0 => Group::Line,
                _ => base,
            };
            (b(o, "secondary") && matches!(g, Group::Bar | Group::Line | Group::Area), g, i)
        })
        .collect();
    let mut groups: Vec<(bool, Group)> = members.iter().map(|m| (m.0, m.1)).collect();
    groups.sort();
    groups.dedup();
    if groups.is_empty() {
        groups.push((false, base));
    }
    // A chart whose every series went to the second axis has only that one: the first.
    let alone = groups.iter().all(|g| g.0);
    if base == Group::Surface {
        // The heat map, whose cells have one colour each, is told from a contour by having no distance of the eye.
        let turn = |k: &str, d: f64| chart.more.get("view3d").and_then(|v| v.get(k)).and_then(|v| v.as_f64()).unwrap_or(d);
        let (x, y, eye) = if chart.kind.starts_with("surface") { (turn("rotX", 20.0).clamp(0.0, 90.0) as i32, (turn("rotY", 30.0) as i32).rem_euclid(360), Some(30)) } else { (90, 0, (chart.kind != "heatmap").then_some(0)) };
        let _ = write!(out, r#"<c:view3D><c:rotX val="{x}"/><c:rotY val="{y}"/><c:rAngAx val="0"/>{}</c:view3D>"#, eye.map(|e| format!(r#"<c:perspective val="{e}"/>"#)).unwrap_or_default());
    }
    if true3d {
        out.push_str(&view3d_xml(chart));
    }
    out.push_str("<c:plotArea><c:layout/>");
    let grouping = |plain: &'static str| {
        if percent {
            "percentStacked"
        } else if stacked {
            "stacked"
        } else {
            plain
        }
    };
    for &(second, g) in &groups {
        let axes = if second && !alone { r#"<c:axId val="333333333"/><c:axId val="444444444"/>"# } else { r#"<c:axId val="111111111"/><c:axId val="222222222"/>"# };
        let sers: String = members.iter().filter(|m| (m.0, m.1) == (second, g)).map(|m| w.series(g, kind, stacked, markers, m.2)).collect();
        let third = if true3d { r#"<c:axId val="555555555"/>"# } else { "" };
        let shape = match chart.more.get("shape").and_then(Value::as_str) {
            Some(sh @ ("cylinder" | "cone" | "pyramid")) => sh,
            _ => "box",
        };
        let x = match g {
            Group::Bar if true3d => format!(
                r#"<c:bar3DChart><c:barDir val="{}"/><c:grouping val="standard"/><c:varyColors val="0"/>{sers}<c:gapWidth val="150"/><c:shape val="{shape}"/>{axes}{third}</c:bar3DChart>"#,
                if kind == "bar3D" { "bar" } else { "col" }
            ),
            Group::Line if true3d => format!(r#"<c:line3DChart><c:grouping val="standard"/><c:varyColors val="0"/>{sers}{axes}{third}</c:line3DChart>"#),
            Group::Area if true3d => format!(r#"<c:area3DChart><c:grouping val="standard"/><c:varyColors val="0"/>{sers}{axes}{third}</c:area3DChart>"#),
            Group::Pie if true3d => format!(r#"<c:pie3DChart><c:varyColors val="1"/>{sers}</c:pie3DChart>"#),
            Group::Pie if matches!(kind, "pieOfPie" | "barOfPie") => {
                let o = chart.more.get("ofPie");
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
                    r#"<c:ofPieChart><c:ofPieType val="{}"/><c:varyColors val="1"/>{sers}<c:gapWidth val="{}"/><c:splitType val="{split}"/><c:splitPos val="{}"/><c:secondPieSize val="{}"/><c:serLines/></c:ofPieChart>"#,
                    if kind == "barOfPie" { "bar" } else { "pie" },
                    f(o, "gap").unwrap_or(100.0).clamp(0.0, 500.0).round(),
                    num(f(o, "value").unwrap_or(usual)),
                    f(o, "second").unwrap_or(75.0).clamp(5.0, 200.0).round()
                )
            }
            Group::Bar => format!(
                r#"<c:barChart><c:barDir val="{}"/><c:grouping val="{}"/><c:varyColors val="0"/>{sers}<c:gapWidth val="{}"/><c:overlap val="{}"/>{axes}</c:barChart>"#,
                if kind == "bar" { "bar" } else { "col" },
                grouping("clustered"),
                if stacked { 150 } else { 219 },
                if stacked { 100 } else { -27 }
            ),
            Group::Line => format!(r#"<c:lineChart><c:grouping val="{}"/><c:varyColors val="0"/>{sers}<c:marker val="1"/>{axes}</c:lineChart>"#, grouping("standard")),
            Group::Area => format!(r#"<c:areaChart><c:grouping val="{}"/><c:varyColors val="0"/>{sers}{axes}</c:areaChart>"#, grouping("standard")),
            Group::Pie => format!(r#"<c:pieChart><c:varyColors val="1"/>{sers}<c:firstSliceAng val="0"/></c:pieChart>"#),
            Group::Doughnut => format!(r#"<c:doughnutChart><c:varyColors val="1"/>{sers}<c:firstSliceAng val="0"/><c:holeSize val="55"/></c:doughnutChart>"#),
            Group::Scatter => format!(r#"<c:scatterChart><c:scatterStyle val="{}"/><c:varyColors val="0"/>{sers}{axes}</c:scatterChart>"#, if members.iter().any(|m| b(w.opt(m.2), "smooth")) { "smoothMarker" } else { "lineMarker" }),
            Group::Bubble => format!(r#"<c:bubbleChart><c:varyColors val="0"/>{sers}<c:bubbleScale val="100"/><c:showNegBubbles val="0"/>{axes}</c:bubbleChart>"#),
            Group::Radar => format!(r#"<c:radarChart><c:radarStyle val="{}"/><c:varyColors val="0"/>{sers}{axes}</c:radarChart>"#, if kind == "radarFilled" { "filled" } else { "marker" }),
            Group::Stock => format!("<c:stockChart>{sers}<c:hiLowLines/>{}{axes}</c:stockChart>", if kind.ends_with("OHLC") { r#"<c:upDownBars><c:gapWidth val="150"/><c:upBars/><c:downBars/></c:upDownBars>"# } else { "" }),
            Group::Surface => {
                let tag = if chart.kind.starts_with("surface") { "surface3DChart" } else { "surfaceChart" };
                format!(r#"<c:{tag}><c:wireframe val="{}"/>{sers}<c:axId val="111111111"/><c:axId val="222222222"/><c:axId val="555555555"/></c:{tag}>"#, bit(chart.kind.ends_with("Wire")))
            }
        };
        out.push_str(&x);
    }
    let axes = chart.more.get("axes");
    let (av, ac, a2) = (axes.and_then(|a| a.get("value")), axes.and_then(|a| a.get("category")), axes.and_then(|a| a.get("secondary")));
    let main = ValAxis { id: 222_222_222, cross: 111_111_111, pos: "l", o: av, limits: (chart.y_min, chart.y_max), grid: !chart.no_grid, title: &chart.y_title, percent, crosses: "autoZero", between: "midCat", line: false };
    match base {
        Group::Pie | Group::Doughnut => {}
        Group::Scatter | Group::Bubble => {
            out.push_str(&w.val_axis(&ValAxis { id: 111_111_111, cross: 222_222_222, pos: "b", o: ac, limits: (None, None), grid: b(ac, "gridlines"), title: &chart.x_title, percent: false, line: true, ..main }));
            out.push_str(&w.val_axis(&main));
        }
        Group::Surface => {
            out.push_str(&w.cat_axis((111_111_111, 222_222_222), ac, false, &chart.x_title, false));
            out.push_str(&w.val_axis(&main));
            out.push_str(r#"<c:serAx><c:axId val="555555555"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="222222222"/><c:crosses val="autoZero"/></c:serAx>"#);
        }
        _ => {
            let bar = kind == "bar";
            let between = if groups.iter().any(|g| g.1 == Group::Area) && !groups.iter().any(|g| g.1 == Group::Bar) { "midCat" } else { "between" };
            // Bars are read from the top down, so their values stand at the other end.
            let crosses = if bar && !b(ac, "reverse") { "max" } else { "autoZero" };
            out.push_str(&w.cat_axis((111_111_111, 222_222_222), ac, bar, &chart.x_title, false));
            out.push_str(&w.val_axis(&ValAxis { pos: if bar { "b" } else { "l" }, crosses, between, ..main }));
            if true3d {
                out.push_str(r#"<c:serAx><c:axId val="555555555"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="222222222"/><c:crosses val="autoZero"/></c:serAx>"#);
            }
            if !alone && groups.iter().any(|g| g.0) {
                out.push_str(&w.cat_axis((333_333_333, 444_444_444), ac, bar, "", true));
                let crosses = if crosses == "max" { "autoZero" } else { "max" };
                out.push_str(&w.val_axis(&ValAxis { id: 444_444_444, cross: 333_333_333, pos: if bar { "t" } else { "r" }, o: a2, limits: (None, None), grid: false, title: s(a2, "title").unwrap_or(""), percent, crosses, between, line: false }));
            }
        }
    }
    out.push_str(&w.area_fill("plotFill"));
    out.push_str("</c:plotArea>");
    if chart.legend != "none" {
        let pos = match chart.legend.as_str() {
            "right" => "r",
            "left" => "l",
            "top" => "t",
            _ => "b",
        };
        let _ = write!(out, r#"<c:legend><c:legendPos val="{pos}"/><c:overlay val="0"/>{}</c:legend>"#, text_props(12.0, &w.text));
    }
    out.push_str(r#"<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>"#);
    out.push_str(&w.area_fill("fill"));
    out.push_str(&text_props(12.0, &w.text));
    if linked {
        out.push_str(r#"<c:externalData r:id="rId1"><c:autoUpdate val="0"/></c:externalData>"#);
    }
    out.push_str("</c:chartSpace>");
    out
}

// ───────────────────────── the newer part

fn cx_text(t: &str) -> String {
    format!("<cx:tx><cx:txData><cx:v>{}</cx:v></cx:txData></cx:tx>", esc(t))
}

/// The newer chart part, its values taken from the workbook beside it (relationship rId1).
pub fn write_newer(chart: &Chart, theme: &Theme) -> String {
    let chart = &plain(chart);
    let w = writer(chart, theme, true);
    let g = Grid::of(chart);
    let kind = chart.kind.as_str();
    let levels = levels_of(chart);
    let tree = matches!(kind, "treemap" | "sunburst");
    let count = if kind == "boxWhisker" { chart.series.len() } else { chart.series.len().min(1) };
    let mut data = String::from(r#"<cx:chartData><cx:externalData r:id="rId1" cx:autoUpdate="0"/>"#);
    for (i, ser) in chart.series.iter().take(count).enumerate() {
        let _ = write!(data, r#"<cx:data id="{i}">"#);
        if kind != "histogram" {
            let _ = write!(data, r#"<cx:strDim type="cat"><cx:f>{}</cx:f>"#, g.range(0, g.levels.max(1) - 1));
            for l in levels.iter().rev() {
                let _ = write!(data, r#"<cx:lvl ptCount="{}">"#, l.len());
                for (k, t) in l.iter().enumerate().filter(|t| !t.1.is_empty()) {
                    let _ = write!(data, r#"<cx:pt idx="{k}">{}</cx:pt>"#, esc(t));
                }
                data.push_str("</cx:lvl>");
            }
            data.push_str("</cx:strDim>");
        }
        let _ = write!(data, r#"<cx:numDim type="{}"><cx:f>{}</cx:f><cx:lvl ptCount="{}" formatCode="General">"#, if tree { "size" } else { "val" }, g.range(g.vals[i], g.vals[i]), ser.values.len());
        for (k, v) in ser.values.iter().enumerate().filter(|v| v.1.is_finite()) {
            let _ = write!(data, r#"<cx:pt idx="{k}">{}</cx:pt>"#, num(*v));
        }
        data.push_str("</cx:lvl></cx:numDim></cx:data>");
    }
    data.push_str("</cx:chartData>");
    let lo = chart.more.get("labels");
    let labels = if chart.data_labels || lo.is_some() {
        let any = ["value", "category", "series"].iter().any(|k| b(lo, k));
        let pos = match s(lo, "position") {
            _ if tree => "",
            Some("center") => r#" pos="ctr""#,
            Some("inside") => r#" pos="inEnd""#,
            Some("below") => r#" pos="inBase""#,
            _ => r#" pos="outEnd""#,
        };
        format!(r#"<cx:dataLabels{pos}><cx:visibility seriesName="{}" categoryName="{}" value="{}"/></cx:dataLabels>"#, bit(b(lo, "series")), bit(b(lo, "category")), bit(!any || b(lo, "value")))
    } else {
        String::new()
    };
    let mut sers = String::new();
    for (i, ser) in chart.series.iter().take(count).enumerate() {
        let layout = match kind {
            "histogram" | "pareto" => "clusteredColumn",
            k => k,
        };
        let color = s(w.opt(i), "color").map(str::to_string).or_else(|| ser.color.clone()).map(|c| format!("<cx:spPr>{}</cx:spPr>", dml::solid(&c, None, 1.0))).unwrap_or_default();
        let _ = write!(
            sers,
            r#"<cx:series layoutId="{layout}" uniqueId="{{00000000-0000-4000-8000-{:012X}}}"><cx:tx><cx:txData><cx:f>Sheet1!${}$1</cx:f><cx:v>{}</cx:v></cx:txData></cx:tx>{color}{labels}<cx:dataId val="{i}"/>{}{}</cx:series>"#,
            i + 1,
            col_name(g.vals[i]),
            esc(&ser.name),
            layout_props(chart, kind),
            match kind {
                "treemap" | "sunburst" => "",
                "funnel" => r#"<cx:axisId val="0"/>"#,
                _ => r#"<cx:axisId val="0"/><cx:axisId val="1"/>"#,
            }
        );
    }
    if kind == "pareto" {
        sers.push_str(r#"<cx:series layoutId="paretoLine" ownerIdx="0" uniqueId="{00000000-0000-4000-8000-0000000000FF}"><cx:axisId val="2"/></cx:series>"#);
    }
    let av = chart.more.get("axes").and_then(|a| a.get("value"));
    let title = |t: &str| if t.is_empty() { String::new() } else { format!("<cx:title>{}</cx:title>", cx_text(t)) };
    let axis = match kind {
        _ if tree => String::new(),
        "funnel" => format!(r#"<cx:axis id="0"><cx:catScaling gapWidth="0.06"/>{}<cx:tickLabels/></cx:axis>"#, title(&chart.x_title)),
        _ => {
            let scale: String = [("max", chart.y_max), ("min", chart.y_min), ("majorUnit", f(av, "major").filter(|v| *v > 0.0))].iter().filter_map(|(k, v)| v.map(|v| format!(r#" {k}="{}""#, num(v)))).collect();
            format!(
                r#"<cx:axis id="0"><cx:catScaling gapWidth="{}"/>{}<cx:tickLabels/></cx:axis><cx:axis id="1"><cx:valScaling{scale}/>{}{}<cx:tickLabels/></cx:axis>{}"#,
                if matches!(kind, "histogram" | "pareto") { "0" } else { "0.5" },
                title(&chart.x_title),
                title(&chart.y_title),
                if chart.no_grid { "" } else { "<cx:majorGridlines/>" },
                if kind == "pareto" { r#"<cx:axis id="2"><cx:valScaling max="1" min="0"/><cx:units unit="percentage"/><cx:tickLabels/></cx:axis>"# } else { "" }
            )
        }
    };
    let legend = match chart.legend.as_str() {
        "none" => "",
        "right" => r#"<cx:legend pos="r" align="ctr" overlay="0"/>"#,
        "left" => r#"<cx:legend pos="l" align="ctr" overlay="0"/>"#,
        "top" => r#"<cx:legend pos="t" align="ctr" overlay="0"/>"#,
        _ => r#"<cx:legend pos="b" align="ctr" overlay="0"/>"#,
    };
    let fill = |k: &str| chart.more.get(k).and_then(Value::as_str).filter(|c| !c.is_empty()).map(|c| format!("<cx:spPr>{}</cx:spPr>", dml::solid(c, None, 1.0))).unwrap_or_default();
    let head = if chart.title.is_empty() { String::new() } else { format!(r#"<cx:title pos="t" align="ctr" overlay="0">{}</cx:title>"#, cx_text(&chart.title)) };
    let xml = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cx:chartSpace xmlns:a="{}" xmlns:r="{}" xmlns:cx="{NS_CX}">{data}<cx:chart>{head}<cx:plotArea><cx:plotAreaRegion>{sers}</cx:plotAreaRegion>{axis}{}</cx:plotArea>{legend}</cx:chart>{}<cx:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1200">{}</a:defRPr></a:pPr><a:endParaRPr lang="en-US"/></a:p></cx:txPr></cx:chartSpace>"#,
        super::NS_A,
        super::NS_R,
        fill("plotFill"),
        fill("fill"),
        dml::solid(&w.text, None, 1.0)
    );
    with_own(xml, chart, &|x| read_newer(x, &srgb))
}

/// What a kind of the newer part says beyond its data: bins, quartiles, totals.
fn layout_props(chart: &Chart, kind: &str) -> String {
    match kind {
        "boxWhisker" => {
            let o = chart.more.get("box");
            let on = |k: &str| o.and_then(|v| v.get(k)).and_then(Value::as_bool).unwrap_or(true);
            format!(
                r#"<cx:layoutPr><cx:visibility meanLine="0" meanMarker="{}" nonoutliers="0" outliers="{}"/><cx:statistics quartileMethod="{}"/></cx:layoutPr>"#,
                bit(on("mean")),
                bit(on("outliers")),
                if s(o, "quartiles") == Some("exclusive") { "exclusive" } else { "inclusive" }
            )
        }
        // Pareto of named categories; of numbers, like a histogram, in bins.
        "pareto" if chart.categories.iter().any(|c| !c.is_empty() && c.trim().parse::<f64>().is_err()) => "<cx:layoutPr><cx:aggregation/></cx:layoutPr>".into(),
        "histogram" | "pareto" => {
            let o = chart.more.get("binning");
            let mut a = String::from(r#"<cx:layoutPr><cx:binning intervalClosed="r""#);
            for k in ["underflow", "overflow"] {
                if let Some(v) = f(o, k) {
                    let _ = write!(a, r#" {k}="{}""#, num(v));
                }
            }
            a.push('>');
            match s(o, "mode") {
                Some("width") => {
                    let _ = write!(a, r#"<cx:binSize val="{}"/>"#, num(f(o, "width").unwrap_or(1.0)));
                }
                Some("count") => {
                    let _ = write!(a, r#"<cx:binCount val="{}"/>"#, f(o, "count").unwrap_or(5.0).max(1.0) as u32);
                }
                _ => {}
            }
            a + "</cx:binning></cx:layoutPr>"
        }
        "waterfall" => {
            let idx: String = chart.more.get("totals").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_u64).map(|i| format!(r#"<cx:idx val="{i}"/>"#)).collect();
            if idx.is_empty() {
                String::new()
            } else {
                format!("<cx:layoutPr><cx:subtotals>{idx}</cx:subtotals></cx:layoutPr>")
            }
        }
        "treemap" => r#"<cx:layoutPr><cx:parentLabelLayout val="overlapping"/></cx:layoutPr>"#.into(),
        _ => String::new(),
    }
}

// ───────────────────────── reading

/// No chart has more points than this; a file that says so is wrong.
const MANY: usize = 100_000;

fn points(node: Option<Node>) -> Vec<(usize, String)> {
    let Some(node) = node else { return Vec::new() };
    let mut out: Vec<(usize, String)> = node
        .descendants()
        .filter(|n| n.is_element() && n.tag_name().name() == "pt")
        .filter_map(|pt| {
            let idx = attr(pt, "idx")?.parse().ok().filter(|i| *i < MANY)?;
            let v = child(pt, "v").and_then(|v| v.text()).unwrap_or("").to_string();
            Some((idx, v))
        })
        .collect();
    out.sort_by_key(|p| p.0);
    // Multi-level categories repeat indexes: keep the first level.
    out.dedup_by_key(|p| p.0);
    out
}

fn strings(node: Option<Node>) -> Vec<String> {
    let pts = points(node);
    let said = node.and_then(|n| descendant(n, "ptCount")).and_then(|c| attr(c, "val")).and_then(|v| v.parse().ok()).unwrap_or(0).min(MANY);
    let mut out = vec![String::new(); said.max(pts.last().map_or(0, |p| p.0 + 1))];
    for (i, v) in pts {
        out[i] = v;
    }
    out
}

fn numbers(node: Option<Node>) -> Vec<f64> {
    strings(node).iter().map(|v| v.trim().parse().unwrap_or(0.0)).collect()
}

fn val_of<'a>(n: Node<'a, '_>, name: &str) -> Option<&'a str> {
    child(n, name).and_then(|c| attr(c, "val"))
}
fn val_f(n: Node, name: &str) -> Option<f64> {
    val_of(n, name).and_then(|v| v.parse().ok())
}
fn on(n: Node, name: &str) -> bool {
    child(n, name).is_some_and(|c| attr(c, "val").is_none_or(|v| v == "1" || v == "true"))
}

fn fill_of(sp: Option<Node>, resolve: &dyn Fn(Node) -> Option<String>) -> Option<String> {
    sp.and_then(|s| child(s, "solidFill")).and_then(|f| f.children().find(|n| n.is_element())).and_then(resolve)
}

/// A whole number as one, so that a copy compares equal.
fn number(v: f64) -> Value {
    if v.fract() == 0.0 && v.abs() < 9e15 {
        json!(v as i64)
    } else {
        json!(v)
    }
}

fn series_options(ser: Node, group: &str) -> Map<String, Value> {
    let mut o = Map::new();
    if let Some(t) = child(ser, "trendline") {
        let mut m = Map::new();
        let ty = match val_of(t, "trendlineType") {
            Some("exp") => "exponential",
            Some("log") => "logarithmic",
            Some("poly") => "polynomial",
            Some("power") => "power",
            Some("movingAvg") => "movingAverage",
            _ => "linear",
        };
        m.insert("type".into(), ty.into());
        for k in ["order", "period", "forward", "backward"] {
            if let Some(v) = val_f(t, k) {
                m.insert(k.into(), number(v));
            }
        }
        for (k, tag) in [("showEquation", "dispEq"), ("showR2", "dispRSqr")] {
            if on(t, tag) {
                m.insert(k.into(), true.into());
            }
        }
        if let Some(n) = child(t, "name").and_then(|n| n.text()) {
            m.insert("name".into(), n.into());
        }
        o.insert("trendline".into(), m.into());
    }
    if let Some(e) = children(ser, "errBars").find(|e| val_of(*e, "errDir") != Some("x")) {
        let mut m = Map::new();
        let ty = match val_of(e, "errValType") {
            Some("percentage") => "percent",
            Some("stdDev") => "stdDev",
            Some("stdErr") => "stdErr",
            Some("cust") => "custom",
            _ => "fixed",
        };
        m.insert("type".into(), ty.into());
        if let Some(v) = val_f(e, "val") {
            m.insert("value".into(), number(v));
        }
        if let Some(d) = val_of(e, "errBarType").filter(|d| *d != "both") {
            m.insert("direction".into(), d.into());
        }
        if ty == "custom" {
            for k in ["plus", "minus"] {
                m.insert(k.into(), numbers(child(e, k)).iter().map(|v| num(*v)).collect::<Vec<_>>().join(", ").into());
            }
        }
        o.insert("errorBars".into(), m.into());
    }
    if matches!(group, "lineChart" | "scatterChart") && on(ser, "smooth") {
        o.insert("smooth".into(), true.into());
    }
    o
}

fn axis_options(ax: Node) -> Map<String, Value> {
    let mut m = Map::new();
    if let Some(sc) = child(ax, "scaling") {
        if let Some(v) = val_f(sc, "logBase") {
            m.insert("log".into(), number(v));
        }
        if val_of(sc, "orientation") == Some("maxMin") {
            m.insert("reverse".into(), true.into());
        }
    }
    if let Some(v) = val_f(ax, "majorUnit") {
        m.insert("major".into(), number(v));
    }
    if let Some(code) = child(ax, "numFmt").filter(|n| attr(*n, "sourceLinked") == Some("0")).and_then(|n| attr(n, "formatCode")).filter(|c| !matches!(*c, "General" | "0%")) {
        m.insert("numFmt".into(), code.into());
    }
    m
}

/// The ends of an axis, into its options.
fn limits_into(ax: Node, m: &mut Map<String, Value>) {
    for k in ["min", "max"] {
        if let Some(v) = child(ax, "scaling").and_then(|s| val_f(s, k)) {
            m.insert(k.into(), number(v));
        }
    }
}

fn axis_title(ax: Option<&Node>) -> String {
    ax.and_then(|n| child(*n, "title")).map(|t| t.descendants().filter(|n| n.tag_name().name() == "t").filter_map(|n| n.text()).collect()).unwrap_or_default()
}

fn read_labels(plot: Node) -> (bool, Option<Value>) {
    let shown = |d: Node| ["showVal", "showCatName", "showSerName", "showPercent"].iter().any(|k| child(d, k).is_some() && on(d, k));
    let all: Vec<Node> = plot.descendants().filter(|n| n.tag_name().name() == "dLbls" && shown(*n)).collect();
    // (Areas have no place for theirs: take what a series with one says.)
    let Some(d) = all.iter().find(|d| child(**d, "dLblPos").is_some()).or(all.first()).copied() else { return (false, None) };
    let mut m = Map::new();
    for (k, tag) in [("value", "showVal"), ("category", "showCatName"), ("series", "showSerName"), ("percent", "showPercent")] {
        if child(d, tag).is_some() && on(d, tag) {
            m.insert(k.into(), true.into());
        }
    }
    let pos = match val_of(d, "dLblPos") {
        Some("ctr") => Some("center"),
        Some("inEnd" | "r" | "l") => Some("inside"),
        Some("inBase" | "b") => Some("below"),
        Some("t") => Some("above"),
        Some("outEnd") => Some("outside"),
        _ => None,
    };
    if let Some(p) = pos {
        m.insert("position".into(), p.into());
    }
    if let Some(code) = child(d, "numFmt").filter(|n| attr(*n, "sourceLinked") == Some("0")).and_then(|n| attr(n, "formatCode")).filter(|c| *c != "General") {
        m.insert("numFmt".into(), code.into());
    }
    // Values alone, where the chart puts them.
    if m.len() == 1 && m.contains_key("value") {
        return (true, None);
    }
    (true, Some(m.into()))
}

/// A series as it is found: its place, itself, its options, the bubble sizes, whether its points show.
struct Found {
    order: usize,
    ser: Series,
    options: Map<String, Value>,
    size: Option<Series>,
    marker: Option<bool>,
}

/// Reads a classic chart part; `resolve`: colour of a DrawingML colour node.
pub fn read(xml: &str, resolve: &dyn Fn(Node) -> Option<String>) -> Option<Chart> {
    let doc = util::parse_xml(xml).ok()?;
    let root = doc.root_element();
    let chart_node = child(root, "chart")?;
    let plot = child(chart_node, "plotArea")?;
    let groups: Vec<Node> = plot.children().filter(|n| n.is_element() && n.tag_name().name().ends_with("Chart")).collect();
    let group = *groups.first()?;
    let type_of = |g: &Node| match g.tag_name().name() {
        "lineChart" | "line3DChart" | "stockChart" => "line",
        "areaChart" | "area3DChart" => "area",
        _ => "column",
    };
    let combo = groups.len() > 1 && groups.iter().all(|g| matches!(g.tag_name().name(), "barChart" | "bar3DChart" | "lineChart" | "line3DChart" | "areaChart" | "area3DChart"));
    let mixed = combo && groups.iter().any(|g| type_of(g) != type_of(&group));
    let mut chart = Chart { kind: String::new(), ..Default::default() };
    let exploded = |g: Node| children(g, "ser").any(|s| val_f(s, "explosion").unwrap_or(0.0) > 0.0);
    chart.kind = match group.tag_name().name() {
        _ if mixed => "combo",
        "barChart" | "bar3DChart" if val_of(group, "barDir") == Some("bar") => "bar",
        "lineChart" | "line3DChart" => "line",
        "stockChart" if children(group, "ser").count() >= 4 => "stockOHLC",
        "stockChart" => "stockHLC",
        "areaChart" | "area3DChart" => "area",
        "pieChart" | "pie3DChart" | "ofPieChart" if exploded(group) => "pieExploded",
        "pieChart" | "pie3DChart" | "ofPieChart" => "pie",
        "doughnutChart" => "doughnut",
        "scatterChart" => "scatter",
        "bubbleChart" => "bubble",
        "radarChart" if val_of(group, "radarStyle") == Some("filled") => "radarFilled",
        "radarChart" => "radar",
        "surfaceChart" | "surface3DChart" => {
            let wire = child(group, "wireframe").is_some_and(|w| !matches!(attr(w, "val"), Some("0" | "false")));
            let view = child(chart_node, "view3D");
            let turn = |k: &str, d: f64| view.and_then(|v| val_f(v, k)).unwrap_or(d);
            let (x, y) = (turn("rotX", 15.0), turn("rotY", 20.0));
            match (group.tag_name().name() == "surface3DChart" && x < 90.0, wire) {
                (true, _) => {
                    if (x, y) != (20.0, 30.0) {
                        chart.more.insert("view3d".into(), json!({ "rotX": x, "rotY": y }));
                    }
                    if wire { "surfaceWire" } else { "surface" }
                }
                (_, true) => "contourWire",
                _ if view.is_some_and(|v| child(v, "perspective").is_none()) => "heatmap",
                _ => "contour",
            }
        }
        _ => "column",
    }
    .into();
    // True 3-D kinds, pie of pie and bar of pie, and stock charts with their volume.
    let standard = val_of(group, "grouping").is_none_or(|g| g == "standard");
    let deep = match group.tag_name().name() {
        "bar3DChart" if standard => Some(if val_of(group, "barDir") == Some("bar") { "bar3D" } else { "column3D" }),
        "line3DChart" if standard => Some("line3D"),
        "area3DChart" if standard => Some("area3D"),
        "pie3DChart" => Some("pie3D"),
        _ => None,
    };
    if let Some(k) = deep.filter(|_| !mixed) {
        chart.kind = k.into();
        if let Some(view) = child(chart_node, "view3D") {
            let pie = k == "pie3D";
            let mut m = Map::new();
            let (dx, dy) = if pie { (30.0, 0.0) } else { (15.0, 20.0) };
            for (key, at, usual) in [("rotX", "rotX", Some(dx)), ("rotY", "rotY", Some(dy)), ("depth", "depthPercent", Some(100.0)), ("height", "hPercent", None)] {
                if let Some(v) = val_f(view, at).filter(|v| Some(*v) != usual) {
                    m.insert(key.into(), json!(v));
                }
            }
            if on(view, "rAngAx") {
                m.insert("rightAngle".into(), json!(true));
            } else if let Some(v) = val_f(view, "perspective").map(|v| v / 2.0).filter(|v| *v != 15.0) {
                m.insert("perspective".into(), json!(v));
            }
            if !m.is_empty() {
                chart.more.insert("view3d".into(), Value::Object(m));
            }
        }
        if let Some(sh) = val_of(group, "shape").map(|v| v.trim_end_matches("ToMax")).filter(|v| matches!(*v, "cylinder" | "cone" | "pyramid")) {
            chart.more.insert("shape".into(), json!(sh));
        }
    }
    if group.tag_name().name() == "ofPieChart" {
        chart.kind = if val_of(group, "ofPieType") == Some("bar") { "barOfPie" } else { "pieOfPie" }.into();
        let split = match val_of(group, "splitType") {
            Some(v @ ("val" | "percent")) => v,
            _ => "pos",
        };
        let usual = match split {
            "percent" => 10.0,
            "val" => 0.0,
            _ => 2.0,
        };
        let mut m = Map::new();
        if split != "pos" {
            m.insert("split".into(), json!(split));
        }
        for (key, at, d) in [("value", "splitPos", usual), ("second", "secondPieSize", 75.0), ("gap", "gapWidth", 100.0)] {
            if let Some(v) = val_f(group, at).filter(|v| *v != d) {
                m.insert(key.into(), json!(v));
            }
        }
        if !m.is_empty() {
            chart.more.insert("ofPie".into(), Value::Object(m));
        }
    }
    if groups.len() == 2 && groups.iter().any(|g| g.tag_name().name() == "stockChart") && groups.iter().any(|g| g.tag_name().name().starts_with("bar")) {
        let prices = groups.iter().find(|g| g.tag_name().name() == "stockChart").map_or(0, |g| children(*g, "ser").count());
        chart.kind = if prices >= 4 { "stockVOHLC" } else { "stockVHLC" }.into();
    }
    let grouping = groups.iter().filter_map(|g| val_of(*g, "grouping")).find(|g| g.ends_with("tacked")).unwrap_or("");
    chart.stacked = !grouping.is_empty();
    chart.percent = grouping == "percentStacked";
    if let Some(t) = child(chart_node, "title") {
        chart.title = t.descendants().filter(|n| n.is_element() && n.tag_name().name() == "t").filter_map(|n| n.text()).collect::<Vec<_>>().join("");
        if chart.title.is_empty() {
            chart.title = descendant(t, "v").and_then(|v| v.text()).unwrap_or("").to_string();
        }
    }
    chart.legend = match child(chart_node, "legend").map(|l| val_of(l, "legendPos")) {
        Some(Some("r") | None) => "right",
        Some(Some("l")) => "left",
        Some(Some("t")) => "top",
        Some(_) => "bottom",
        None => "none",
    }
    .into();
    let (labels, more) = read_labels(plot);
    chart.data_labels = labels;
    if let Some(m) = more {
        chart.more.insert("labels".into(), m);
    }
    // The axes: the first group's, and any others' value axis (the second one).
    let ids = |g: Node| children(g, "axId").filter_map(|a| attr(a, "val")).map(str::to_string).collect::<Vec<_>>();
    let first = ids(group);
    let axes: Vec<Node> = plot.children().filter(|n| matches!(n.tag_name().name(), "catAx" | "valAx" | "dateAx")).collect();
    let mine = |a: &Node| first.is_empty() || val_of(*a, "axId").is_some_and(|i| first.iter().any(|f| f == i));
    let is_val = |a: &Node| a.tag_name().name() == "valAx";
    let numeric = matches!(chart.kind.as_str(), "scatter" | "bubble");
    let own: Vec<&Node> = axes.iter().filter(|a| mine(a)).collect();
    let (cat, val) = if numeric {
        let v: Vec<&Node> = own.into_iter().filter(|a| is_val(a)).collect();
        let across = usize::from(v.first().is_some_and(|a| matches!(val_of(**a, "axPos"), Some("l" | "r"))));
        (v.get(across).copied(), v.get(1 - across).copied())
    } else {
        (own.iter().find(|a| !is_val(a)).copied(), own.iter().find(|a| is_val(a)).copied())
    };
    let second = axes.iter().find(|a| is_val(a) && !mine(a));
    chart.x_title = axis_title(cat);
    chart.y_title = axis_title(val);
    let mut ax = Map::new();
    if let Some(c) = cat {
        let mut m = axis_options(*c);
        // Bars are drawn from the top down here: that is the turned order in the file.
        if chart.kind == "bar" && m.remove("reverse").is_none() {
            m.insert("reverse".into(), true.into());
        }
        if numeric {
            limits_into(*c, &mut m);
        }
        if child(*c, "majorGridlines").is_some() {
            m.insert("gridlines".into(), true.into());
        }
        if !m.is_empty() {
            ax.insert("category".into(), m.into());
        }
    }
    if let Some(v) = val {
        chart.no_grid = child(*v, "majorGridlines").is_none();
        let limit = |k: &str| child(*v, "scaling").and_then(|s| val_f(s, k));
        (chart.y_min, chart.y_max) = (limit("min"), limit("max"));
        let m = axis_options(*v);
        if !m.is_empty() {
            ax.insert("value".into(), m.into());
        }
    }
    if let Some(v) = second {
        let mut m = axis_options(*v);
        limits_into(*v, &mut m);
        let t = axis_title(Some(v));
        if !t.is_empty() {
            m.insert("title".into(), t.into());
        }
        if !m.is_empty() {
            ax.insert("secondary".into(), m.into());
        }
    }
    if !ax.is_empty() {
        chart.more.insert("axes".into(), ax.into());
    }
    for (k, sp) in [("plotFill", child(plot, "spPr")), ("fill", child(root, "spPr"))] {
        if let Some(c) = fill_of(sp, resolve) {
            chart.more.insert(k.into(), c.into());
        }
    }
    // The series of every group, in their order.
    let mut found: Vec<Found> = Vec::new();
    for g in &groups {
        let gname = g.tag_name().name();
        let other = ids(*g) != first;
        for ser in children(*g, "ser") {
            let name = child(ser, "tx").map(|tx| descendant(tx, "v").and_then(|v| v.text()).unwrap_or("").to_string()).unwrap_or_default();
            let vals = child(ser, "val").or_else(|| child(ser, "yVal"));
            let mut s = Series { name, values: numbers(vals), ..Default::default() };
            if numeric {
                s.x_values = numbers(child(ser, "xVal"));
            } else if chart.categories.is_empty() {
                chart.categories = strings(child(ser, "cat").or_else(|| child(ser, "xVal")));
            }
            let mut o = series_options(ser, gname);
            if mixed {
                o.insert("type".into(), type_of(g).into());
            }
            if combo && other {
                o.insert("secondary".into(), true.into());
            }
            let sp = child(ser, "spPr");
            let line = || fill_of(sp.and_then(|s| child(s, "ln")), resolve);
            if matches!(gname, "pieChart" | "pie3DChart" | "ofPieChart" | "doughnutChart") {
                let mut colors = vec![Value::String(String::new()); s.values.len()];
                for p in children(ser, "dPt") {
                    if let (Some(i), Some(c)) = (val_f(p, "idx"), fill_of(child(p, "spPr"), resolve)) {
                        if let Some(at) = colors.get_mut(i as usize) {
                            *at = c.into();
                        }
                    }
                }
                if found.is_empty() && colors.iter().any(|c| c != "") {
                    chart.more.insert("pointColors".into(), colors.into());
                }
            } else if matches!(gname, "lineChart" | "line3DChart" | "scatterChart" | "radarChart" | "stockChart") {
                s.color = line().or_else(|| fill_of(child(ser, "marker").and_then(|m| child(m, "spPr")), resolve)).or_else(|| fill_of(sp, resolve));
            } else {
                s.color = fill_of(sp, resolve).or_else(line);
            }
            if gname == "scatterChart" && !o.contains_key("smooth") && line().is_some() {
                o.insert("line".into(), true.into());
            }
            let symbol = child(ser, "marker").and_then(|m| val_of(m, "symbol"));
            let marker = matches!(gname, "lineChart" | "scatterChart").then(|| symbol.map_or(gname == "scatterChart" || on(*g, "marker"), |s| s != "none"));
            let size = (gname == "bubbleChart").then(|| Series { values: numbers(child(ser, "bubbleSize")), ..Default::default() });
            found.push(Found { order: val_f(ser, "order").map_or(found.len(), |v| v as usize), ser: s, options: o, size, marker });
        }
    }
    found.sort_by_key(|f| f.order);
    // Markers: what most lines have is the chart's, the others say so themselves.
    let lines = found.iter().filter(|f| f.marker.is_some()).count();
    let marked = found.iter().filter(|f| f.marker == Some(true)).count();
    let usual = chart.kind == "scatter" || (chart.kind == "line" && marked * 2 > lines);
    if usual && chart.kind == "line" {
        chart.more.insert("markers".into(), true.into());
    }
    let mut options = Vec::new();
    for f in found {
        let mut o = f.options;
        if let Some(m) = f.marker.filter(|m| *m != usual) {
            o.insert("marker".into(), m.into());
        }
        chart.series.push(f.ser);
        options.push(Value::Object(o));
        if let Some(z) = f.size {
            chart.series.push(z);
            options.push(json!({}));
        }
    }
    if options.iter().any(|o| o.as_object().is_some_and(|o| !o.is_empty())) {
        chart.more.insert("seriesOptions".into(), options.into());
    }
    if chart.categories.is_empty() && !numeric {
        let n = chart.series.iter().map(|s| s.values.len()).max().unwrap_or(0);
        chart.categories = (1..=n).map(|i| i.to_string()).collect();
    }
    Some(own_copy(root, &chart).unwrap_or(chart))
}

/// Reads a newer chart part.
pub fn read_newer(xml: &str, resolve: &dyn Fn(Node) -> Option<String>) -> Option<Chart> {
    let doc = util::parse_xml(xml).ok()?;
    let root = doc.root_element();
    let region = descendant(root, "plotAreaRegion")?;
    let sers: Vec<Node> = children(region, "series").collect();
    let first = *sers.first()?;
    let mut chart = Chart::default();
    chart.kind = match attr(first, "layoutId").unwrap_or("") {
        "clusteredColumn" if sers.iter().any(|s| attr(*s, "layoutId") == Some("paretoLine")) => "pareto",
        "clusteredColumn" => "histogram",
        k if NEWER.contains(&k) => k,
        _ => "column",
    }
    .into();
    let tree = matches!(chart.kind.as_str(), "treemap" | "sunburst");
    let say = |n: Option<Node>| n.map(|t| t.descendants().filter(|n| matches!(n.tag_name().name(), "v" | "t")).filter_map(|n| n.text()).collect::<String>()).unwrap_or_default();
    let holder = child(root, "chart")?;
    chart.title = say(child(holder, "title"));
    chart.legend = match child(holder, "legend").map(|l| attr(l, "pos").unwrap_or("r")) {
        Some("b") => "bottom",
        Some("t") => "top",
        Some("l") => "left",
        Some(_) => "right",
        None => "none",
    }
    .into();
    let level = |l: Node| {
        let mut v = vec![String::new(); attr(l, "ptCount").and_then(|n| n.parse::<usize>().ok()).unwrap_or(0).min(MANY)];
        for p in children(l, "pt") {
            if let Some(at) = attr(p, "idx").and_then(|i| i.parse::<usize>().ok()).and_then(|i| v.get_mut(i)) {
                *at = p.text().unwrap_or("").to_string();
            }
        }
        v
    };
    // One data set a series: its text levels (the innermost first) and its numbers.
    let sets: Vec<Node> = child(root, "chartData").map(|c| children(c, "data").collect()).unwrap_or_default();
    for ser in sers.iter().filter(|s| attr(**s, "layoutId") != Some("paretoLine")) {
        let id = val_of(*ser, "dataId").unwrap_or("0");
        let Some(set) = sets.iter().find(|d| attr(**d, "id") == Some(id)).copied() else { continue };
        let values: Vec<f64> = child(set, "numDim").and_then(|d| child(d, "lvl")).map(level).unwrap_or_default().iter().map(|v| v.trim().parse().unwrap_or(0.0)).collect();
        if chart.categories.is_empty() {
            let mut levels: Vec<Vec<String>> = child(set, "strDim").map(|d| children(d, "lvl").map(level).collect()).unwrap_or_default();
            levels.reverse();
            // An outer name stands once, at its first row.
            let outer = levels.len().saturating_sub(1);
            for l in levels.iter_mut().take(if tree { outer } else { 0 }) {
                for i in 1..l.len() {
                    if l[i].is_empty() {
                        l[i] = l[i - 1].clone();
                    }
                }
            }
            let n = levels.iter().map(Vec::len).max().unwrap_or(0);
            chart.categories = (0..n).map(|i| levels.iter().filter_map(|l| l.get(i)).filter(|t| !t.is_empty()).cloned().collect::<Vec<_>>().join(" > ")).collect();
        }
        chart.series.push(Series { name: say(child(*ser, "tx")), values, color: fill_of(child(*ser, "spPr"), resolve), ..Default::default() });
    }
    if chart.categories.is_empty() {
        let n = chart.series.iter().map(|s| s.values.len()).max().unwrap_or(0);
        chart.categories = (1..=n).map(|i| i.to_string()).collect();
    }
    if let Some(lp) = child(first, "layoutPr") {
        if let Some(bn) = child(lp, "binning") {
            let mut m = Map::new();
            for (tag, key) in [("binSize", "width"), ("binCount", "count")] {
                if let Some(v) = child(bn, tag).and_then(|n| attr(n, "val").or_else(|| n.text())).and_then(|v| v.trim().parse::<f64>().ok()) {
                    m.insert("mode".into(), key.into());
                    m.insert(key.into(), number(v));
                }
            }
            for k in ["underflow", "overflow"] {
                if let Some(v) = util::attr_f(bn, k) {
                    m.insert(k.into(), number(v));
                }
            }
            if !m.is_empty() {
                chart.more.insert("binning".into(), m.into());
            }
        }
        if let Some(st) = child(lp, "subtotals") {
            chart.more.insert("totals".into(), children(st, "idx").filter_map(|n| attr(n, "val")?.parse::<u64>().ok()).collect::<Vec<_>>().into());
        }
        if chart.kind == "boxWhisker" {
            let mut m = Map::new();
            if child(lp, "statistics").and_then(|n| attr(n, "quartileMethod")) == Some("exclusive") {
                m.insert("quartiles".into(), "exclusive".into());
            }
            for (k, a) in [("mean", "meanMarker"), ("outliers", "outliers")] {
                if child(lp, "visibility").and_then(|v| attr(v, a)) == Some("0") {
                    m.insert(k.into(), false.into());
                }
            }
            if !m.is_empty() {
                chart.more.insert("box".into(), m.into());
            }
        }
    }
    if let Some(d) = child(first, "dataLabels") {
        chart.data_labels = true;
        let vis = child(d, "visibility");
        let mut m = Map::new();
        for (k, a) in [("value", "value"), ("category", "categoryName"), ("series", "seriesName")] {
            if vis.map_or(k == "value", |v| matches!(attr(v, a), Some("1" | "true"))) {
                m.insert(k.into(), true.into());
            }
        }
        if m.contains_key("category") || m.contains_key("series") {
            chart.more.insert("labels".into(), m.into());
        }
    }
    let area = descendant(root, "plotArea");
    for a in area.map(|p| children(p, "axis").collect::<Vec<_>>()).unwrap_or_default() {
        let title = say(child(a, "title"));
        if child(a, "catScaling").is_some() {
            chart.x_title = title;
        } else if let Some(v) = child(a, "valScaling").filter(|_| child(a, "units").is_none()) {
            chart.y_title = title;
            chart.no_grid = child(a, "majorGridlines").is_none();
            (chart.y_min, chart.y_max) = (util::attr_f(v, "min"), util::attr_f(v, "max"));
            if let Some(m) = util::attr_f(v, "majorUnit") {
                chart.more.insert("axes".into(), json!({ "value": { "major": number(m) } }));
            }
        }
    }
    for (k, sp) in [("plotFill", area.and_then(|p| child(p, "spPr"))), ("fill", child(root, "spPr"))] {
        if let Some(c) = fill_of(sp, resolve) {
            chart.more.insert(k.into(), c.into());
        }
    }
    Some(own_copy(root, &chart).unwrap_or(chart))
}
