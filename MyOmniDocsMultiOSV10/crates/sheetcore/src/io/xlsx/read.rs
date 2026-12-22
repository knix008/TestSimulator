//! xlsx reader.

use super::*;
use crate::addr::{parse_cell, Rect, MAX_COLS, MAX_ROWS};
use crate::formula;
use crate::io::{input_for_value, Loaded};
use crate::model::{BorderSide, Borders, Cell, Chart, DefName, Doc, Filter, Gradient, Note, Pattern, Props, Sheet, Style, Styles};
use crate::util::{attr, child, children, parse_xml, resolve_path, Node, ZipIn};
use crate::value::{ErrKind, Value};
use serde_json::json;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use super::features;
#[path = "misc_read.rs"]
mod misc_read;
#[path = "links_read.rs"]
mod links_read;
#[path = "book_links.rs"]
pub(super) mod book_links;

/// id → (type suffix, target, external).
pub(super) type RelMap = HashMap<String, (String, String, bool)>;

pub(super) fn rels_of(zip: &mut ZipIn, part: &str) -> RelMap {
    let (dir, file) = part.rsplit_once('/').unwrap_or(("", part));
    let rels_path = if dir.is_empty() { format!("_rels/{file}.rels") } else { format!("{dir}/_rels/{file}.rels") };
    let mut map = HashMap::new();
    let Some(text) = zip.text(&rels_path) else { return map };
    let Ok(xml) = parse_xml(&text) else { return map };
    for rel in xml.descendants().filter(|n| n.tag_name().name() == "Relationship") {
        let (Some(id), Some(target)) = (attr(rel, "Id"), attr(rel, "Target")) else { continue };
        let kind = attr(rel, "Type").unwrap_or("").rsplit('/').next().unwrap_or("").to_string();
        let external = attr(rel, "TargetMode") == Some("External");
        let path = if external { target.to_string() } else { resolve_path(dir, target) };
        map.insert(id.to_string(), (kind, path, external));
    }
    map
}

pub(super) fn rel_attr<'a>(node: Node<'a, '_>) -> Option<&'a str> {
    node.attributes().find(|a| a.name() == "id" && a.namespace().is_some_and(|ns| ns.contains("relationships"))).map(|a| a.value())
}

/// Colour resolution with a theme palette.
pub(super) struct Colors {
    theme: Vec<String>,
}

impl Colors {
    pub(super) fn of(&self, node: Option<Node>) -> Option<String> {
        let n = node?;
        if attr(n, "auto") == Some("1") {
            return None;
        }
        let base = if let Some(rgb) = attr(n, "rgb") {
            let hex = rgb.trim_start_matches('#');
            let hex = if hex.len() == 8 { &hex[2..] } else { hex };
            hex.to_string()
        } else if let Some(t) = attr(n, "theme").and_then(|t| t.parse::<usize>().ok()) {
            self.theme.get(t).cloned()?
        } else if let Some(i) = attr(n, "indexed").and_then(|t| t.parse::<usize>().ok()) {
            indexed_color(i)?.to_string()
        } else {
            return None;
        };
        let t: f64 = attr(n, "tint").and_then(|t| t.parse().ok()).unwrap_or(0.0);
        let hex = if t != 0.0 { tint(&base, t) } else { base };
        Some(format!("#{}", hex.to_lowercase()))
    }
}

fn theme_colors(zip: &mut ZipIn) -> Vec<String> {
    let mut out: Vec<String> = DEFAULT_THEME.iter().map(|s| s.to_string()).collect();
    let Some(text) = zip.text("xl/theme/theme1.xml") else { return out };
    let Ok(xml) = parse_xml(&text) else { return out };
    let Some(scheme) = xml.descendants().find(|n| n.tag_name().name() == "clrScheme") else { return out };
    let get = |name: &str| -> Option<String> {
        let el = child(scheme, name)?;
        let c = el.children().find(|n| n.is_element())?;
        attr(c, "val").filter(|_| c.tag_name().name() == "srgbClr").or_else(|| attr(c, "lastClr")).map(String::from)
    };
    let order = ["lt1", "dk1", "lt2", "dk2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink", "folHlink"];
    for (i, name) in order.iter().enumerate() {
        if let Some(c) = get(name) {
            out[i] = c;
        }
    }
    out
}

pub(super) fn bool_attr(n: Node, name: &str) -> Option<bool> {
    attr(n, name).map(|v| v == "1" || v == "true")
}

/// Font / fill / border properties into a style (`base` font is the workbook default).
pub(super) fn font_into(s: &mut Style, font: Node, base: Option<Node>, colors: &Colors) {
    let on = |n: Node, name: &str| child(n, name).map(|c| !matches!(attr(c, "val"), Some("0" | "false" | "none")));
    if on(font, "b") == Some(true) {
        s.bold = Some(true);
    }
    if on(font, "i") == Some(true) {
        s.italic = Some(true);
    }
    if on(font, "strike") == Some(true) {
        s.strike = Some(true);
    }
    if on(font, "u") == Some(true) {
        s.underline = Some(true);
        s.underline_kind = child(font, "u").and_then(|u| attr(u, "val")).and_then(|v| match v {
            "double" => Some("double".into()),
            "singleAccounting" => Some("accounting".into()),
            "doubleAccounting" => Some("doubleAccounting".into()),
            _ => None,
        });
    }
    s.vert = child(font, "vertAlign").and_then(|v| attr(v, "val")).and_then(|v| match v {
        "superscript" => Some("super".into()),
        "subscript" => Some("sub".into()),
        _ => None,
    });
    let val = |n: Node, name: &str| child(n, name).and_then(|c| attr(c, "val")).map(String::from);
    let base_name = base.and_then(|b| val(b, "name"));
    let base_size = base.and_then(|b| val(b, "sz"));
    if let Some(name) = val(font, "name") {
        if Some(&name) != base_name.as_ref() {
            s.font = Some(name);
        }
    }
    if let Some(sz) = val(font, "sz") {
        if Some(&sz) != base_size.as_ref() {
            s.size = sz.parse().ok();
        }
    }
    if let Some(c) = colors.of(child(font, "color")) {
        let base_c = base.and_then(|b| colors.of(child(b, "color")));
        if Some(&c) != base_c.as_ref() && !(base.is_none() && c == "#000000") {
            s.color = Some(c);
        }
    }
}

pub(super) fn fill_color(fill: Node, colors: &Colors, dxf: bool) -> Option<String> {
    let p = child(fill, "patternFill")?;
    let kind = attr(p, "patternType").unwrap_or(if dxf { "solid" } else { "none" });
    if kind == "none" || kind == "gray125" && !dxf {
        return None;
    }
    if dxf {
        colors.of(child(p, "bgColor")).or_else(|| colors.of(child(p, "fgColor")))
    } else {
        colors.of(child(p, "fgColor")).or_else(|| colors.of(child(p, "bgColor")))
    }
}

/// The fill of a cell style: one colour, a pattern over one, or a gradient.
fn fill_into(s: &mut Style, fill: Node, colors: &Colors) {
    if let Some(g) = child(fill, "gradientFill") {
        let n = |k: &str| attr(g, k).and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0);
        let stops: Vec<(f64, String)> = children(g, "stop").filter_map(|x| Some((attr(x, "position")?.parse().ok()?, colors.of(child(x, "color"))?))).collect();
        if stops.len() > 1 {
            s.fill = stops.first().map(|x| x.1.clone());
            s.gradient = Some(Gradient { kind: attr(g, "type").filter(|t| *t == "path").map(String::from), angle: n("degree"), left: n("left"), right: n("right"), top: n("top"), bottom: n("bottom"), stops });
        }
        return;
    }
    let kind = child(fill, "patternFill").and_then(|p| attr(p, "patternType")).unwrap_or("none");
    match kind {
        "none" => {}
        "solid" => s.fill = fill_color(fill, colors, false),
        k => {
            let p = child(fill, "patternFill");
            let bg = p.and_then(|p| child(p, "bgColor"));
            s.fill = bg.filter(|b| attr(*b, "indexed") != Some("64")).and_then(|b| colors.of(Some(b)));
            let color = p.and_then(|p| child(p, "fgColor")).and_then(|c| colors.of(Some(c)));
            s.pattern = Some(Pattern { kind: k.to_string(), color });
        }
    }
}

pub(super) fn border_of(b: Node, colors: &Colors) -> Option<Borders> {
    let side = |name: &str| -> Option<BorderSide> {
        let n = child(b, name)?;
        let style = attr(n, "style")?;
        if style == "none" {
            return None;
        }
        let style = match style {
            "thin" | "medium" | "thick" | "dashed" | "dotted" | "double" | "hair" | "mediumDashed" | "dashDot" | "mediumDashDot" | "dashDotDot" | "mediumDashDotDot" | "slantDashDot" => style,
            _ => "thin",
        };
        Some(BorderSide { style: style.into(), color: colors.of(child(n, "color")) })
    };
    let diag = side("diagonal");
    let borders = Borders {
        top: side("top"),
        right: side("right"),
        bottom: side("bottom"),
        left: side("left"),
        diag_down: if bool_attr(b, "diagonalDown") == Some(true) { diag.clone() } else { None },
        diag_up: if bool_attr(b, "diagonalUp") == Some(true) { diag } else { None },
    };
    if borders.is_empty() {
        None
    } else {
        Some(borders)
    }
}

struct StyleSheet {
    /// xf index → model style index.
    xf_map: Vec<u32>,
    /// xf index → number format code.
    xf_fmt: Vec<String>,
    dxfs: Vec<Style>,
    /// The workbook's own number formats.
    fmts: HashMap<u32, String>,
}

fn read_styles(zip: &mut ZipIn, styles: &mut Styles, colors: &Colors) -> StyleSheet {
    let mut out = StyleSheet { xf_map: vec![0], xf_fmt: vec!["General".into()], dxfs: Vec::new(), fmts: HashMap::new() };
    let Some(text) = zip.text("xl/styles.xml") else { return out };
    let Ok(xml) = parse_xml(&text) else { return out };
    let root = xml.root_element();
    let mut fmts: HashMap<u32, String> = HashMap::new();
    if let Some(nf) = child(root, "numFmts") {
        for f in children(nf, "numFmt") {
            if let (Some(id), Some(code)) = (attr(f, "numFmtId").and_then(|v| v.parse().ok()), attr(f, "formatCode")) {
                fmts.insert(id, code.to_string());
            }
        }
    }
    out.fmts = fmts.clone();
    let fmt_code = |id: u32| -> String { fmts.get(&id).cloned().or_else(|| builtin_format(id).map(String::from)).unwrap_or_else(|| "General".into()) };
    let fonts: Vec<Node> = child(root, "fonts").map(|f| children(f, "font").collect()).unwrap_or_default();
    let fills: Vec<Node> = child(root, "fills").map(|f| children(f, "fill").collect()).unwrap_or_default();
    let borders: Vec<Node> = child(root, "borders").map(|f| children(f, "border").collect()).unwrap_or_default();
    let base_font = fonts.first().copied();
    let style_names = misc_read::style_names(root);
    out.xf_map.clear();
    out.xf_fmt.clear();
    if let Some(xfs) = child(root, "cellXfs") {
        for xf in children(xfs, "xf") {
            let num = |name: &str| attr(xf, name).and_then(|v| v.parse::<usize>().ok()).unwrap_or(0);
            let mut s = Style::default();
            let code = fmt_code(num("numFmtId") as u32);
            if code != "General" {
                s.num_fmt = Some(code.clone());
            }
            if let Some(f) = fonts.get(num("fontId")) {
                font_into(&mut s, *f, base_font, colors);
            }
            if let Some(f) = fills.get(num("fillId")) {
                fill_into(&mut s, *f, colors);
            }
            if let Some(b) = borders.get(num("borderId")) {
                s.border = border_of(*b, colors);
            }
            if let Some(a) = child(xf, "alignment") {
                s.h_align = attr(a, "horizontal").and_then(|h| match h {
                    "left" | "center" | "right" | "justify" | "fill" | "distributed" => Some(h.to_string()),
                    "centerContinuous" => Some("centerAcross".into()),
                    _ => None,
                });
                s.v_align = attr(a, "vertical").and_then(|v| match v {
                    "top" => Some("top".into()),
                    "center" => Some("middle".into()),
                    "bottom" => Some("bottom".into()),
                    "justify" | "distributed" => Some(v.to_string()),
                    _ => None,
                });
                if bool_attr(a, "shrinkToFit") == Some(true) {
                    s.shrink = Some(true);
                }
                s.read_order = match attr(a, "readingOrder") {
                    Some("1") => Some("ltr".into()),
                    Some("2") => Some("rtl".into()),
                    _ => None,
                };
                if bool_attr(a, "wrapText") == Some(true) {
                    s.wrap = Some(true);
                }
                s.indent = attr(a, "indent").and_then(|v| v.parse().ok()).filter(|v: &f64| *v > 0.0);
                s.rotate = attr(a, "textRotation").and_then(|v| v.parse::<f64>().ok()).filter(|v| *v != 0.0).map(|v| {
                    if v > 90.0 && v <= 180.0 {
                        90.0 - v
                    } else {
                        v
                    }
                });
            }
            if let Some(p) = child(xf, "protection") {
                if bool_attr(p, "locked") == Some(false) {
                    s.locked = Some(false);
                }
                if bool_attr(p, "hidden") == Some(true) {
                    s.hidden = Some(true);
                }
            }
            misc_read::xf_refs(&mut s, xf, &fonts, &fills, &style_names);
            out.xf_fmt.push(code);
            out.xf_map.push(styles.add(s));
        }
    }
    if out.xf_map.is_empty() {
        out.xf_map.push(0);
        out.xf_fmt.push("General".into());
    }
    if let Some(dx) = child(root, "dxfs") {
        for d in children(dx, "dxf") {
            let mut s = Style::default();
            if let Some(f) = child(d, "font") {
                font_into(&mut s, f, None, colors);
            }
            if let Some(f) = child(d, "fill") {
                s.fill = fill_color(f, colors, true);
            }
            if let Some(nf) = child(d, "numFmt") {
                s.num_fmt = attr(nf, "formatCode").map(String::from);
            }
            if let Some(b) = child(d, "border") {
                s.border = border_of(b, colors);
            }
            out.dxfs.push(s);
        }
    }
    out
}

/// A text and the looks of its runs (None: the cell's own).
type Rich = (String, Vec<(String, Option<Style>)>);

fn shared_strings(zip: &mut ZipIn, colors: &Colors) -> Vec<Rich> {
    let Some(text) = zip.text("xl/sharedStrings.xml") else { return Vec::new() };
    let Ok(xml) = parse_xml(&text) else { return Vec::new() };
    xml.root_element().children().filter(|n| n.tag_name().name() == "si").map(|n| (rich_text(n), rich_runs(n, colors))).collect()
}

/// The runs of an <si> / <is>; empty when the whole text looks like its cell.
fn rich_runs(n: Node, colors: &Colors) -> Vec<(String, Option<Style>)> {
    let list: Vec<(String, Option<Style>)> = children(n, "r")
        .map(|r| {
            let look = child(r, "rPr").map(|p| {
                let mut s = Style::default();
                font_into(&mut s, p, None, colors);
                s.font = child(p, "rFont").and_then(|f| attr(f, "val")).map(String::from);
                s
            });
            (unescape_x(child(r, "t").and_then(|t| t.text()).unwrap_or("")), look)
        })
        .collect();
    if list.iter().any(|x| x.1.is_some()) { list } else { Vec::new() }
}

/// Text of an <si> / <is> / <text>: every <t> except phonetic runs.
fn rich_text(n: Node) -> String {
    let mut s = String::new();
    for d in n.descendants() {
        if d.tag_name().name() == "t" && !d.ancestors().any(|a| a.tag_name().name() == "rPh") {
            s.push_str(d.text().unwrap_or(""));
        }
    }
    unescape_x(&s)
}

/// `_x000D_` escapes.
fn unescape_x(s: &str) -> String {
    if !s.contains("_x") {
        return s.to_string();
    }
    let mut out = String::new();
    let mut rest = s;
    while let Some(p) = rest.find("_x") {
        out.push_str(&rest[..p]);
        let tail = &rest[p..];
        if tail.len() >= 7 && tail.as_bytes()[6] == b'_' {
            if let Ok(code) = u32::from_str_radix(&tail[2..6], 16) {
                if let Some(ch) = char::from_u32(code) {
                    out.push(ch);
                    rest = &tail[7..];
                    continue;
                }
            }
        }
        out.push_str("_x");
        rest = &tail[2..];
    }
    out.push_str(rest);
    out
}

pub(super) fn parse_formula(text: &str) -> Option<formula::Expr> {
    let t = text.replace("_xlpm.", "").replace("_xleta.", "").replace("_xlfn._xlws.", "").replace("_xlfn.", "");
    formula::parse(t.trim_start_matches('=')).ok()
}

fn iso_serial(s: &str) -> Option<f64> {
    let (d, t) = s.split_once('T').unwrap_or((s, ""));
    let mut v = crate::numfmt::parse_number_text(d, 2000)?.0;
    if !t.is_empty() {
        let t = t.trim_end_matches('Z');
        let parts: Vec<f64> = t.split(':').filter_map(|p| p.parse().ok()).collect();
        if parts.len() >= 2 {
            v += crate::dates::time(parts[0], parts[1], parts.get(2).copied().unwrap_or(0.0));
        }
    }
    Some(v)
}

pub(super) fn sqref_rects(s: &str) -> Vec<Rect> {
    s.split_whitespace().filter_map(Rect::parse).collect()
}

pub(super) fn op_name(op: &str) -> &'static str {
    match op {
        "between" => "between",
        "notBetween" => "notBetween",
        "notEqual" => "notEqual",
        "greaterThan" => "greater",
        "lessThan" => "less",
        "greaterThanOrEqual" => "greaterOrEqual",
        "lessThanOrEqual" => "lessOrEqual",
        _ => "equal",
    }
}

/// A rule formula as a model value ("10" stays, "\"abc\"" → "abc", others → "=…").
pub(super) fn rule_value(f: &str) -> String {
    let f = f.trim();
    if f.parse::<f64>().is_ok() {
        return f.to_string();
    }
    if f.len() >= 2 && f.starts_with('"') && f.ends_with('"') {
        return f[1..f.len() - 1].replace("\"\"", "\"");
    }
    format!("={f}")
}

fn filter_of(node: Node, dxfs: &[Style]) -> Option<Filter> {
    let range = Rect::parse(attr(node, "ref")?)?;
    Some(Filter { range, columns: super::filters::read(node, range.c1, dxfs) })
}

/// (x, y, w, h) px of a drawing anchor.
pub(super) fn anchor_box(sheet: &Sheet, a: Node) -> (f64, f64, f64, f64) {
    let grid = crate::shapes::Grid::of(sheet);
    let ext = |n: Option<Node>| -> (f64, f64) {
        n.map(|e| {
            let g = |k: &str| attr(e, k).and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0) / EMU_PER_PX;
            (g("cx"), g("cy"))
        })
        .unwrap_or((0.0, 0.0))
    };
    let r2 = |v: f64| (v * 100.0).round() / 100.0;
    match a.tag_name().name() {
        "twoCellAnchor" => {
            let (x1, y1) = child(a, "from").map(|f| super::drawing::marker(&grid, f)).unwrap_or((0.0, 0.0));
            let (x2, y2) = child(a, "to").map(|f| super::drawing::marker(&grid, f)).unwrap_or((x1, y1));
            (r2(x1), r2(y1), r2(x2 - x1), r2(y2 - y1))
        }
        "oneCellAnchor" => {
            let (x, y) = child(a, "from").map(|f| super::drawing::marker(&grid, f)).unwrap_or((0.0, 0.0));
            let (w, h) = ext(child(a, "ext"));
            (r2(x), r2(y), r2(w), r2(h))
        }
        _ => {
            let (x, y) = child(a, "pos")
                .map(|p| {
                    let g = |k: &str| attr(p, k).and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0) / EMU_PER_PX;
                    (g("x"), g("y"))
                })
                .unwrap_or((0.0, 0.0));
            let (w, h) = ext(child(a, "ext"));
            (r2(x), r2(y), r2(w), r2(h))
        }
    }
}

fn read_chart(zip: &mut ZipIn, path: &str, id: String, bx: (f64, f64, f64, f64)) -> Option<Chart> {
    read_chart_text(&zip.text(path)?, id, bx)
}

/// A chart from the text of a classic chart part.
pub(super) fn read_chart_text(text: &str, id: String, bx: (f64, f64, f64, f64)) -> Option<Chart> {
    let xml = parse_xml(text).ok()?;
    let root = xml.root_element();
    let plot = root.descendants().find(|n| n.tag_name().name() == "plotArea")?;
    let kind_node = plot.children().find(|n| n.is_element() && n.tag_name().name().ends_with("Chart"))?;
    let val = |n: Node, name: &str| child(n, name).and_then(|c| attr(c, "val")).map(String::from);
    let grouping = val(kind_node, "grouping").unwrap_or_default();
    let stacked = grouping == "stacked" || grouping == "percentStacked";
    let kind = match kind_node.tag_name().name() {
        "barChart" | "bar3DChart" => {
            let bar = val(kind_node, "barDir").as_deref() == Some("bar");
            match (bar, stacked) {
                (true, true) => "barStacked",
                (true, false) => "bar",
                (false, true) => "columnStacked",
                (false, false) => "column",
            }
        }
        "lineChart" | "line3DChart" => {
            let markers = children(kind_node, "ser").any(|s| {
                child(s, "marker").and_then(|m| child(m, "symbol")).and_then(|sy| attr(sy, "val")) != Some("none")
            }) && val(kind_node, "marker").as_deref() != Some("0");
            if markers {
                "lineMarkers"
            } else {
                "line"
            }
        }
        "areaChart" | "area3DChart" => {
            if stacked {
                "areaStacked"
            } else {
                "area"
            }
        }
        "pieChart" | "pie3DChart" | "ofPieChart" => "pie",
        "doughnutChart" => "doughnut",
        "scatterChart" | "bubbleChart" => "scatter",
        "radarChart" => "radar",
        _ => "column",
    };
    let mut rects: Vec<Rect> = Vec::new();
    let mut val_rects: Vec<Rect> = Vec::new();
    let mut headers = false;
    let mut colors = Vec::new();
    let color_res = Colors { theme: DEFAULT_THEME.iter().map(|s| s.to_string()).collect() };
    for ser in children(kind_node, "ser") {
        for d in ser.descendants().filter(|n| n.tag_name().name() == "f") {
            let Some(r) = d.text().and_then(Rect::parse) else { continue };
            let parent = d.ancestors().find(|a| matches!(a.tag_name().name(), "tx" | "cat" | "val" | "xVal" | "yVal"));
            match parent.map(|p| p.tag_name().name()) {
                Some("tx") => headers = true,
                Some("val") | Some("yVal") => val_rects.push(r),
                _ => {}
            }
            rects.push(r);
        }
        let fill = child(ser, "spPr")
            .and_then(|sp| sp.descendants().find(|n| n.tag_name().name() == "srgbClr"))
            .and_then(|c| color_res.of(Some(c)));
        if let Some(c) = fill {
            colors.push(c);
        }
    }
    let data = rects
        .iter()
        .copied()
        .reduce(|a, b| Rect::new(a.r1.min(b.r1), a.c1.min(b.c1), a.r2.max(b.r2), a.c2.max(b.c2)))
        .map(|r| r.a1())
        .unwrap_or_default();
    let series_in_rows = val_rects.first().is_some_and(|r| r.rows() == 1 && r.cols() > 1);
    let title = root
        .descendants()
        .find(|n| n.tag_name().name() == "title" && n.parent().is_some_and(|p| p.tag_name().name() == "chart"))
        .map(|t| t.descendants().filter(|n| n.tag_name().name() == "t").filter_map(|n| n.text()).collect::<String>())
        .unwrap_or_default();
    let legend = match root.descendants().find(|n| n.tag_name().name() == "legend") {
        Some(l) => match val(l, "legendPos").as_deref() {
            Some("b") => "bottom",
            Some("t") => "top",
            Some("l") => "left",
            _ => "right",
        },
        None => "none",
    };
    let mut chart = Chart {
        id,
        kind: kind.into(),
        title,
        data,
        series_in_rows,
        headers,
        x: bx.0,
        y: bx.1,
        w: bx.2,
        h: bx.3,
        legend: legend.into(),
        colors: if colors.is_empty() { None } else { Some(colors) },
        extra: Default::default(),
    };
    super::chartx::enrich(root, &mut chart);
    Some(chart)
}

/// The charts of a drawing part (its shapes and pictures: drawing.rs).
fn read_drawing(zip: &mut ZipIn, path: &str, sheet: &mut Sheet, n_chart: &mut usize) {
    let Some(text) = zip.text(path) else { return };
    let Ok(xml) = parse_xml(&text) else { return };
    let rels = rels_of(zip, path);
    for a in xml.root_element().children().filter(|n| n.is_element()) {
        if !matches!(a.tag_name().name(), "twoCellAnchor" | "oneCellAnchor" | "absoluteAnchor") {
            continue;
        }
        let mut bx = anchor_box(sheet, a);
        // The chart of a chart sheet has no size of its own.
        if a.tag_name().name() == "absoluteAnchor" && (bx.2 < 1.0 || bx.3 < 1.0) {
            bx = (20.0, 20.0, 900.0, 560.0);
        }
        if super::drawing::holds(a) == super::drawing::Holds::Chart {
            // A newer chart comes as alternate content with a classic fallback: the fallback wins when it carries
            // this program's own copy of the chart.
            let targets: Vec<String> = a.descendants().filter(|n| n.tag_name().name() == "chart").filter_map(|ch| rel_attr(ch).and_then(|id| rels.get(id)).map(|t| t.1.clone())).collect();
            if targets.is_empty() {
                continue;
            }
            *n_chart += 1;
            let mut found: Vec<(bool, Chart)> = Vec::new();
            for target in &targets {
                let Some(text) = zip.text(target) else { continue };
                if super::chartx::is_chartex_part(&text) {
                    if let Some(c) = super::chartx::read_chartex(&text, format!("c{n_chart}"), bx) {
                        found.push((false, c));
                    }
                } else if let Some(c) = read_chart(zip, target, format!("c{n_chart}"), bx) {
                    found.push((text.contains("<omni:chart>"), c));
                }
            }
            let pick = found.iter().position(|f| f.0).unwrap_or(0);
            if pick < found.len() {
                sheet.charts.push(found.swap_remove(pick).1);
            }
        }
    }
}

fn read_comments(zip: &mut ZipIn, path: &str, sheet: &mut Sheet) {
    let Some(text) = zip.text(path) else { return };
    let Ok(xml) = parse_xml(&text) else { return };
    let root = xml.root_element();
    let authors: Vec<String> =
        child(root, "authors").map(|a| children(a, "author").map(|x| x.text().unwrap_or("").to_string()).collect()).unwrap_or_default();
    let Some(list) = child(root, "commentList") else { return };
    for c in children(list, "comment") {
        let Some((r, col)) = attr(c, "ref").and_then(parse_cell) else { continue };
        let author = attr(c, "authorId").and_then(|a| a.parse::<usize>().ok()).and_then(|a| authors.get(a).cloned()).unwrap_or_default();
        let mut text = child(c, "text").map(rich_text).unwrap_or_default();
        // A leading "Author:" line is the program's own label.
        if !author.is_empty() {
            if let Some(rest) = text.strip_prefix(&format!("{author}:")) {
                text = rest.trim_start_matches(['\r', '\n']).to_string();
            }
        }
        sheet.cell_mut(r, col).note = Some(Note { author, text });
    }
}

pub fn read(bytes: &[u8]) -> Result<Loaded, String> {
    let mut zip = ZipIn::open(bytes)?;
    let root_rels = rels_of(&mut zip, "");
    let wb_path = root_rels
        .values()
        .find(|(k, _, _)| k == "officeDocument")
        .map(|(_, t, _)| t.clone())
        .unwrap_or_else(|| "xl/workbook.xml".into());
    let wb_text = zip.text(&wb_path).ok_or("not a spreadsheet package (no workbook part)")?;
    let wb_xml = parse_xml(&wb_text)?;
    let wb_root = wb_xml.root_element();
    let wb_rels = rels_of(&mut zip, &wb_path);
    let colors = Colors { theme: theme_colors(&mut zip) };
    let mut styles = Styles::default();
    let ss = read_styles(&mut zip, &mut styles, &colors);
    let strings = shared_strings(&mut zip, &colors);
    let phonetics = zip.text("xl/sharedStrings.xml").map(|t| crate::calcx::xlsx_read_phonetics(&t)).unwrap_or_default();
    let cell_pictures = super::cellpics::read(&mut zip, &wb_rels);
    let date1904 = child(wb_root, "workbookPr").and_then(|p| bool_attr(p, "date1904")).unwrap_or(false);
    let active: usize = child(wb_root, "bookViews")
        .and_then(|b| child(b, "workbookView"))
        .and_then(|v| attr(v, "activeTab"))
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);

    let mut pivot_caches = Vec::new();
    let mut sheets: Vec<Arc<Sheet>> = Vec::new();
    let mut single_arrays: HashSet<(usize, u32, u32)> = HashSet::new();
    let (mut n_chart, mut n_pivot) = (0usize, 0usize);
    let mut drawings: Vec<(usize, String)> = Vec::new();
    let sheet_nodes: Vec<Node> = child(wb_root, "sheets").map(|s| children(s, "sheet").collect()).unwrap_or_default();
    for sn in sheet_nodes {
        let name = attr(sn, "name").unwrap_or("Sheet").to_string();
        let mut sheet = Sheet::new(&name);
        sheet.hidden = matches!(attr(sn, "state"), Some("hidden" | "veryHidden"));
        if rel_attr(sn).and_then(|id| wb_rels.get(id)).is_some_and(|r| r.0 == "chartsheet") {
            sheet.make_chart_sheet();
        }
        let Some(path) = rel_attr(sn).and_then(|id| wb_rels.get(id)).map(|(_, t, _)| t.clone()) else {
            sheets.push(Arc::new(sheet));
            continue;
        };
        let Some(text) = zip.text(&path) else {
            sheets.push(Arc::new(sheet));
            continue;
        };
        let xml = parse_xml(&text)?;
        let ws = xml.root_element();
        let rels = rels_of(&mut zip, &path);
        if let Some(pr) = child(ws, "sheetPr") {
            sheet.color = colors.of(child(pr, "tabColor"));
            sheet.misc.code_name = attr(pr, "codeName").map(String::from);
            if let Some(o) = child(pr, "outlinePr") {
                sheet.summary_below = bool_attr(o, "summaryBelow") != Some(false);
                sheet.summary_right = bool_attr(o, "summaryRight") != Some(false);
            }
        }
        if let Some(v) = child(ws, "sheetViews").and_then(|v| child(v, "sheetView")) {
            if bool_attr(v, "showGridLines") == Some(false) {
                sheet.gridlines = false;
            }
            if let Some(z) = attr(v, "zoomScale").and_then(|z| z.parse::<f64>().ok()) {
                if z > 0.0 {
                    sheet.zoom = z / 100.0;
                }
            }
            if let Some(p) = child(v, "pane") {
                if matches!(attr(p, "state"), Some("frozen" | "frozenSplit")) {
                    let n = |k: &str| attr(p, k).and_then(|x| x.parse::<f64>().ok()).unwrap_or(0.0) as u32;
                    sheet.freeze = (n("ySplit"), n("xSplit"));
                }
            }
        }
        if let Some(f) = child(ws, "sheetFormatPr") {
            if let Some(h) = attr(f, "defaultRowHeight").and_then(|v| v.parse::<f64>().ok()) {
                sheet.default_row_height = pt_to_px(h);
            }
            if let Some(w) = attr(f, "defaultColWidth").and_then(|v| v.parse::<f64>().ok()) {
                sheet.default_col_width = width_px(w);
            }
        }
        if let Some(cols) = child(ws, "cols") {
            for col in children(cols, "col") {
                let num = |k: &str| attr(col, k).and_then(|x| x.parse::<u32>().ok());
                let (Some(min), Some(max)) = (num("min"), num("max")) else { continue };
                let max = max.min(MAX_COLS);
                let width = attr(col, "width").and_then(|x| x.parse::<f64>().ok());
                let hidden = bool_attr(col, "hidden") == Some(true);
                let level = attr(col, "outlineLevel").and_then(|x| x.parse::<u8>().ok()).unwrap_or(0).min(7);
                let collapsed = bool_attr(col, "collapsed") == Some(true);
                let look = num("style").and_then(|s| ss.xf_map.get(s as usize)).copied().unwrap_or(0);
                if look != 0 {
                    sheet.col_styles.extend((min.max(1) - 1..max).map(|c| (c, look)));
                }
                // Whole-sheet column records (min 1, max 16384) set the default width instead.
                if max - min > 1000 {
                    if let Some(w) = width {
                        sheet.default_col_width = width_px(w);
                    }
                    continue;
                }
                for c in min.max(1) - 1..max {
                    if let Some(w) = width {
                        if bool_attr(col, "customWidth") == Some(true) || (width_px(w) - sheet.default_col_width).abs() > 0.5 {
                            sheet.col_widths.insert(c, width_px(w));
                        }
                    }
                    if hidden {
                        sheet.hidden_cols.insert(c);
                    }
                    if level > 0 {
                        sheet.col_levels.insert(c, level);
                    }
                    if collapsed {
                        sheet.collapsed_cols.insert(c);
                    }
                }
            }
        }
        let filter = child(ws, "autoFilter").and_then(|n| filter_of(n, &ss.dxfs));
        // Cells.
        let mut shared: HashMap<String, (formula::Expr, u32, u32)> = HashMap::new();
        let mut arrays: Vec<(Rect, u32, u32)> = Vec::new();
        if let Some(data) = child(ws, "sheetData") {
            let mut next_row = 0u32;
            for row in children(data, "row") {
                let r = attr(row, "r").and_then(|v| v.parse::<u32>().ok()).map(|v| v - 1).unwrap_or(next_row);
                next_row = r + 1;
                if r >= MAX_ROWS {
                    continue;
                }
                if bool_attr(row, "customHeight") == Some(true) {
                    if let Some(h) = attr(row, "ht").and_then(|v| v.parse::<f64>().ok()) {
                        sheet.row_heights.insert(r, pt_to_px(h));
                    }
                }
                if let Some(l) = attr(row, "outlineLevel").and_then(|v| v.parse::<u8>().ok()).filter(|l| *l > 0) {
                    sheet.row_levels.insert(r, l.min(7));
                }
                if bool_attr(row, "collapsed") == Some(true) {
                    sheet.collapsed_rows.insert(r);
                }
                if bool_attr(row, "hidden") == Some(true) {
                    let filtered = filter.as_ref().is_some_and(|f| !f.columns.is_empty() && r > f.range.r1 && r <= f.range.r2);
                    if !filtered {
                        sheet.hidden_rows.insert(r);
                    }
                }
                if bool_attr(row, "customFormat") == Some(true) {
                    let look = attr(row, "s").and_then(|v| v.parse::<usize>().ok()).and_then(|s| ss.xf_map.get(s)).copied().unwrap_or(0);
                    if look != 0 || !sheet.col_styles.is_empty() {
                        sheet.row_styles.insert(r, look);
                    }
                }
                let mut next_col = 0u32;
                for c in children(row, "c") {
                    let (rr, cc) = attr(c, "r").and_then(parse_cell).unwrap_or((r, next_col));
                    next_col = cc + 1;
                    let xf = attr(c, "s").and_then(|v| v.parse::<usize>().ok()).unwrap_or(0);
                    let style = ss.xf_map.get(xf).copied().unwrap_or(0);
                    let fmt = ss.xf_fmt.get(xf).cloned().unwrap_or_else(|| "General".into());
                    let t = attr(c, "t").unwrap_or("n");
                    let v_text = child(c, "v").and_then(|v| v.text()).unwrap_or("");
                    let mut runs: Vec<(String, Option<Style>)> = Vec::new();
                    let mut value = match t {
                        "s" => match v_text.trim().parse::<usize>().ok().and_then(|i| strings.get(i).map(|x| (i, x))) {
                            Some((i, x)) => {
                                if let Some((ph, set)) = phonetics.get(&i) {
                                    crate::calcx::put_phonetic(&mut sheet, rr, cc, &x.0, ph, set.as_ref(), bool_attr(c, "ph") == Some(true));
                                }
                                runs.clone_from(&x.1);
                                Value::Str(x.0.clone())
                            }
                            None => Value::Empty,
                        },
                        "str" => {
                            if child(c, "v").is_some() {
                                Value::Str(unescape_x(v_text))
                            } else {
                                Value::Empty
                            }
                        }
                        "inlineStr" => {
                            runs = child(c, "is").map(|x| rich_runs(x, &colors)).unwrap_or_default();
                            Value::Str(child(c, "is").map(rich_text).unwrap_or_default())
                        }
                        "b" => Value::Bool(v_text.trim() == "1" || v_text.trim().eq_ignore_ascii_case("true")),
                        "e" => Value::Err(ErrKind::parse(v_text.trim()).unwrap_or(ErrKind::NA)),
                        "d" => iso_serial(v_text.trim()).map(Value::Num).unwrap_or(Value::Str(v_text.to_string())),
                        _ => v_text.trim().parse::<f64>().map(Value::Num).unwrap_or(Value::Empty),
                    };
                    if let Some(p) = attr(c, "vm").and_then(|v| v.parse::<usize>().ok()).and_then(|v| cell_pictures.get(&v.wrapping_sub(1))) {
                        value = Value::Str(p.clone());
                    }
                    if date1904 {
                        if let Value::Num(n) = value {
                            if crate::numfmt::is_date_format(&fmt) {
                                value = Value::Num(n + 1462.0);
                            }
                        }
                    }
                    let mut expr = None;
                    if let Some(f) = child(c, "f") {
                        let ft = attr(f, "t").unwrap_or("normal");
                        let text = f.text().unwrap_or("");
                        if ft == "dataTable" {
                            if let Some(t) = features::read_data_table(f) {
                                sheet.data_tables.push(t);
                            }
                        } else if ft == "shared" {
                            let si = attr(f, "si").unwrap_or("").to_string();
                            if !text.trim().is_empty() {
                                if let Some(e) = parse_formula(text) {
                                    shared.insert(si, (e.clone(), rr, cc));
                                    expr = Some(e);
                                }
                            } else if let Some((master, mr, mc)) = shared.get(&si) {
                                let mut e = master.clone();
                                formula::adjust::offset_relative(&mut e, rr as i64 - *mr as i64, cc as i64 - *mc as i64);
                                expr = Some(e);
                            }
                        } else if !text.trim().is_empty() {
                            expr = parse_formula(text);
                            if ft == "array" {
                                if let Some(rect) = attr(f, "ref").and_then(Rect::parse) {
                                    single_arrays.insert((sheets.len(), rr, cc));
                                    if rect.area() > 1 {
                                        arrays.push((rect, rr, cc));
                                    }
                                }
                            }
                        }
                    }
                    let cell: &mut Cell = sheet.cell_mut(rr, cc);
                    cell.style = style;
                    match expr {
                        Some(e) => {
                            cell.input = format!("={}", formula::print(&e));
                            cell.formula = Some(Arc::new(e));
                        }
                        None => cell.input = input_for_value(&value, &fmt),
                    }
                    cell.value = value;
                    if !runs.is_empty() && cell.formula.is_none() {
                        cell.rich = crate::looks::from_pieces(&runs, styles.get(style));
                    }
                    sheet.tidy(rr, cc);
                }
            }
        }
        // Data table results are written by the table, not typed.
        for t in sheet.data_tables.clone() {
            if let Some(res) = t.results() {
                let keys: Vec<(u32, u32)> = sheet.cells_in(res).map(|(r, c, _)| (r, c)).collect();
                for k in keys {
                    if let Some(cell) = sheet.cells.get_mut(&k) {
                        cell.input.clear();
                        cell.formula = None;
                    }
                }
            }
        }
        sheet.protection = child(ws, "sheetProtection").and_then(features::read_sheet_protection);
        super::views::read_sheet(&mut zip, ws, &rels, &mut sheet.misc.view);
        crate::pagefiles::xlsx_read(ws, &mut sheet);
        if let Some(sc) = child(ws, "scenarios") {
            sheet.scenarios = features::read_scenarios(sc);
        }
        sheet.sparklines = features::read_sparklines(ws);
        // Array formulas: the other cells show the anchor's results.
        for (rect, ar, ac) in arrays {
            for r in rect.r1..=rect.r2 {
                for c in rect.c1..=rect.c2 {
                    if (r, c) == (ar, ac) {
                        continue;
                    }
                    if let Some(cell) = sheet.cells.get_mut(&(r, c)) {
                        if cell.formula.is_none() {
                            cell.input.clear();
                            cell.spill_from = Some((ar, ac));
                        }
                    }
                }
            }
            if let Some(cell) = sheet.cells.get_mut(&(ar, ac)) {
                cell.spill_size = Some((rect.rows(), rect.cols()));
            }
        }
        if let Some(m) = child(ws, "mergeCells") {
            sheet.merges = children(m, "mergeCell").filter_map(|x| attr(x, "ref").and_then(Rect::parse)).collect();
        }
        sheet.filter = filter;
        super::rules::read_conditional(ws, &ss.dxfs, &colors, &mut sheet);
        super::rules::read_validation(ws, &mut sheet);
        if let Some(h) = child(ws, "hyperlinks") {
            for link in children(h, "hyperlink") {
                let Some(rect) = attr(link, "ref").and_then(Rect::parse) else { continue };
                let target = match rel_attr(link).and_then(|id| rels.get(id)) {
                    Some((_, t, _)) => {
                        let mut t = t.clone();
                        if let Some(loc) = attr(link, "location") {
                            t = format!("{t}#{loc}");
                        }
                        t
                    }
                    None => match attr(link, "location") {
                        Some(loc) => format!("#{loc}"),
                        None => continue,
                    },
                };
                if rect.area() <= 10_000 {
                    for r in rect.r1..=rect.r2 {
                        for c in rect.c1..=rect.c2 {
                            sheet.cell_mut(r, c).link = Some(target.clone());
                        }
                    }
                }
            }
        }
        for (kind, target, ext) in rels.values() {
            if *ext {
                continue;
            }
            match kind.as_str() {
                "comments" => {
                    let t = target.clone();
                    read_comments(&mut zip, &t, &mut sheet);
                }
                "drawing" => {
                    let t = target.clone();
                    read_drawing(&mut zip, &t, &mut sheet, &mut n_chart);
                    drawings.push((sheets.len(), t));
                }
                _ => {}
            }
        }
        // Formatted tables.
        let mut table_parts: Vec<String> = rels.values().filter(|(k, _, e)| k == "table" && !*e).map(|(_, t, _)| t.clone()).collect();
        table_parts.sort_by_key(|p| (p.len(), p.clone()));
        for part in table_parts {
            if let Some(t) = zip.text(&part).and_then(|x| super::tables::read_table(&x, &ss.dxfs)) {
                sheet.tables.push(t);
            }
        }
        // Pivot tables, in part order.
        let mut pivot_parts: Vec<String> = rels.values().filter(|(k, _, e)| k == "pivotTable" && !*e).map(|(_, t, _)| t.clone()).collect();
        pivot_parts.sort_by_key(|p| (p.len(), p.clone()));
        for part in pivot_parts {
            let Some(table) = zip.text(&part) else { continue };
            let prels = rels_of(&mut zip, &part);
            let Some(cache_path) = prels.values().find(|(k, _, _)| k == "pivotCacheDefinition").map(|(_, t, _)| t.clone()) else { continue };
            let Some(cache) = zip.text(&cache_path) else { continue };
            n_pivot += 1;
            if let Some(p) = pivot_read::read_with(&table, &cache, n_pivot, &|id| ss.fmts.get(&id).cloned().or_else(|| builtin_format(id).map(String::from))) {
                sheet.pivots.push(p);
                pivot_caches.push((sheets.len(), sheet.pivots.len() - 1, cache_path));
            }
        }
        sheets.push(Arc::new(sheet));
    }
    if sheets.is_empty() {
        sheets.push(Arc::new(Sheet::new("Sheet1")));
    }
    let mut names = Vec::new();
    let mut solver_names: Vec<(usize, String, String)> = Vec::new();
    if let Some(dn) = child(wb_root, "definedNames") {
        for d in children(dn, "definedName") {
            let Some(name) = attr(d, "name") else { continue };
            if name.to_ascii_lowercase().starts_with("solver_") {
                if let Some(i) = attr(d, "localSheetId").and_then(|v| v.parse::<usize>().ok()).filter(|&i| i < sheets.len()) {
                    solver_names.push((i, name.to_ascii_lowercase(), d.text().unwrap_or("").to_string()));
                }
                continue;
            }
            if name.starts_with("_xlnm.") {
                let local = attr(d, "localSheetId").and_then(|v| v.parse::<usize>().ok()).filter(|&i| i < sheets.len());
                crate::pagesetup::apply_name(&mut sheets, local, name, d.text().unwrap_or(""));
                continue;
            }
            if bool_attr(d, "hidden") == Some(true) {
                continue;
            }
            let refers = parse_formula(d.text().unwrap_or("")).map_or_else(|| d.text().unwrap_or("").replace("_xlfn.", ""), |e| formula::print(&e));
            if (name.starts_with("Slicer_") || name.starts_with("NativeTimeline_")) && refers == "#N/A" {
                continue; // a slicer cache's placeholder
            }
            let scope = attr(d, "localSheetId").and_then(|v| v.parse::<usize>().ok()).and_then(|i| sheets.get(i)).map(|s| s.name.clone());
            names.push(DefName { comment: attr(d, "comment").unwrap_or_default().to_string(), ..DefName::new(name, &refers).scoped(scope) });
        }
    }
    for (i, sheet) in sheets.iter_mut().enumerate() {
        let own: Vec<(String, String)> = solver_names.iter().filter(|n| n.0 == i).map(|n| (n.1.clone(), n.2.clone())).collect();
        if !own.is_empty() {
            let name = sheet.name.clone();
            Arc::make_mut(sheet).solver = crate::solver::from_xlsx_names(&name, &own);
        }
    }
    let mut props = Props::default();
    if let Some(text) = zip.text("docProps/core.xml") {
        if let Ok(xml) = parse_xml(&text) {
            for n in xml.root_element().children().filter(|n| n.is_element()) {
                match n.tag_name().name() {
                    "title" => props.title = n.text().unwrap_or("").to_string(),
                    "creator" => props.author = n.text().unwrap_or("").to_string(),
                    _ => {}
                }
            }
        }
    }
    super::drawing::read_all(bytes, &mut zip, &drawings, &mut sheets);
    super::objects::read_all(&mut zip, wb_root, &wb_rels, &mut sheets);
    misc_read::extras(&mut zip, wb_root, &wb_rels, &colors, &mut sheets);
    links_read::read_links(&mut zip, wb_root, &wb_rels, &mut sheets);
    super::revisions::read(&mut zip, wb_root, &mut sheets);
    if let (Some(code), Some(first)) = (child(wb_root, "workbookPr").and_then(|p| attr(p, "codeName")), sheets.first_mut()) {
        Arc::make_mut(first).misc.book.get_or_insert_with(Default::default).code_name = Some(code.to_string());
    }
    let active = active.min(sheets.len() - 1);
    let protection = child(wb_root, "workbookProtection").and_then(features::read_book_protection);
    let mut doc = Doc { sheets, names, props, active, protection };
    if let Some(text) = zip.text("xl/styles.xml") {
        crate::calcx::read_xlsx_table_styles(&text, &ss.dxfs, &mut doc);
    }
    stored_records(&mut zip, &pivot_caches, &mut doc, &mut styles);
    book_links::read(&mut zip, wb_root, &wb_rels, &mut doc);
    if !ours(&mut zip) {
        crate::links::mark_older(&mut doc, &single_arrays);
    }
    Ok(Loaded { doc, styles })
}

/// Gives pivot tables whose data is not in the workbook the records of their cache; those without any stay the
/// cells they show. `caches`: sheet, place in its list, cache part.
fn stored_records(zip: &mut ZipIn, caches: &[(usize, usize, String)], doc: &mut Doc, styles: &mut Styles) {
    use crate::io::pivot_records::missing;
    let mut placed: HashMap<&str, Option<String>> = HashMap::new();
    let mut gone = Vec::new();
    for (si, pi, path) in caches {
        let source = doc.sheets[*si].pivots[*pi].source.clone();
        if !missing(doc, *si, &source) {
            continue;
        }
        let at = placed.entry(path).or_insert_with(|| {
            let part = rels_of(zip, path).into_values().find(|(k, _, e)| k == "pivotCacheRecords" && !e)?.1;
            pivot_read::records(&zip.text(path)?, &zip.text(&part)?)?.place(doc, styles)
        });
        match at {
            Some(s) => doc.sheet_mut(*si).pivots[*pi].source = s.clone(),
            None if source.is_empty() => gone.push((*si, *pi)),
            None => {}
        }
    }
    for (si, pi) in gone.into_iter().rev() {
        doc.sheet_mut(si).pivots.remove(pi);
    }
}

/// Whether the file is one of this program's: its formulas then mean what they say.
fn ours(zip: &mut ZipIn) -> bool {
    zip.text("docProps/app.xml").is_some_and(|t| t.contains("<Application>MyOmniDocs<"))
}
