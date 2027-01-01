//! Spreadsheets as one XML file of the year 2003 (Workbook / Worksheet / Table / Row / Cell with R1C1 formulas),
//! and any other XML or JSON data as a table (`records`).

use super::{input_for_value, Loaded};
use crate::addr::Rect;
use crate::formula::r1c1::{from_r1c1, to_r1c1};
use crate::model::{BorderSide, Borders, Cell, Doc, Note, Props, Sheet, Style, Styles};
use crate::util::{attr, child, children, parse_xml, xml_escape, Node};
use crate::value::{num_text, ErrKind, Value};
use crate::Workbook;
use serde_json::Value as Json;
use std::collections::{BTreeMap, HashMap};
use std::fmt::Write as _;
use std::sync::Arc;

const SS: &str = "urn:schemas-microsoft-com:office:spreadsheet";

pub fn is_workbook(text: &str) -> bool {
    text.contains(SS) && text.contains("Workbook")
}

// ───────────────────────── names of the formats and lines

const FORMATS: &[(&str, &str)] = &[
    ("General Number", "General"),
    ("General Date", "yyyy-mm-dd hh:mm"),
    ("Long Date", "dddd, mmmm d, yyyy"),
    ("Medium Date", "d-mmm-yy"),
    ("Short Date", "yyyy-mm-dd"),
    ("Long Time", "h:mm:ss AM/PM"),
    ("Medium Time", "h:mm AM/PM"),
    ("Short Time", "h:mm"),
    ("Currency", "$#,##0.00"),
    ("Euro Currency", "[$€-2] #,##0.00"),
    ("Fixed", "0.00"),
    ("Standard", "#,##0.00"),
    ("Percent", "0.00%"),
    ("Scientific", "0.00E+00"),
    ("Yes/No", "\"Yes\";\"Yes\";\"No\""),
    ("True/False", "\"True\";\"True\";\"False\""),
    ("On/Off", "\"On\";\"On\";\"Off\""),
];

/// (our line, its name, its weight)
const LINES: &[(&str, &str, u8)] = &[
    ("thin", "Continuous", 1),
    ("medium", "Continuous", 2),
    ("thick", "Continuous", 3),
    ("hair", "Continuous", 0),
    ("dashed", "Dash", 1),
    ("mediumDashed", "Dash", 2),
    ("dotted", "Dot", 1),
    ("dashDot", "DashDot", 1),
    ("mediumDashDot", "DashDot", 2),
    ("dashDotDot", "DashDotDot", 1),
    ("mediumDashDotDot", "DashDotDot", 2),
    ("slantDashDot", "SlantDashDot", 2),
    ("double", "Double", 3),
];

fn style_of(n: Node, base: Option<&Style>) -> Style {
    let mut s = base.cloned().unwrap_or_default();
    let on = |n: Node, k: &str| attr(n, k).map(|v| v == "1" || v.eq_ignore_ascii_case("true"));
    let color = |n: Node, k: &str| attr(n, k).filter(|c| c.starts_with('#') && c.len() == 7).map(str::to_lowercase);
    if let Some(f) = child(n, "Font") {
        s.font = attr(f, "FontName").map(String::from).or(s.font);
        s.size = attr(f, "Size").and_then(|v| v.parse().ok()).or(s.size);
        s.bold = on(f, "Bold").or(s.bold);
        s.italic = on(f, "Italic").or(s.italic);
        s.strike = on(f, "StrikeThrough").or(s.strike);
        s.color = color(f, "Color").or(s.color);
        if let Some(u) = attr(f, "Underline") {
            s.underline = Some(u != "None");
            s.underline_kind = match u {
                "Double" => Some("double".into()),
                "SingleAccounting" => Some("accounting".into()),
                "DoubleAccounting" => Some("doubleAccounting".into()),
                _ => None,
            };
        }
        s.vert = match attr(f, "VerticalAlign") {
            Some("Superscript") => Some("super".into()),
            Some("Subscript") => Some("sub".into()),
            _ => s.vert,
        };
    }
    if let Some(i) = child(n, "Interior") {
        s.fill = if attr(i, "Pattern") == Some("None") { None } else { color(i, "Color").or(s.fill) };
    }
    if let Some(a) = child(n, "Alignment") {
        s.h_align = attr(a, "Horizontal")
            .and_then(|h| match h {
                "Left" => Some("left"),
                "Center" => Some("center"),
                "Right" => Some("right"),
                "Fill" => Some("fill"),
                "Justify" => Some("justify"),
                "CenterAcrossSelection" => Some("centerContinuous"),
                "Distributed" => Some("distributed"),
                _ => None,
            })
            .map(String::from)
            .or(s.h_align);
        s.v_align = attr(a, "Vertical")
            .and_then(|h| match h {
                "Top" => Some("top"),
                "Center" => Some("middle"),
                "Bottom" => Some("bottom"),
                "Justify" => Some("justify"),
                "Distributed" => Some("distributed"),
                _ => None,
            })
            .map(String::from)
            .or(s.v_align);
        s.wrap = on(a, "WrapText").or(s.wrap);
        s.shrink = on(a, "ShrinkToFit").or(s.shrink);
        s.indent = attr(a, "Indent").and_then(|v| v.parse().ok()).or(s.indent);
        s.rotate = attr(a, "Rotate").and_then(|v| v.parse().ok()).or(s.rotate);
    }
    if let Some(f) = child(n, "NumberFormat").and_then(|f| attr(f, "Format")) {
        let f = FORMATS.iter().find(|x| x.0 == f).map_or(f, |x| x.1);
        s.num_fmt = (f != "General").then(|| f.to_string());
    }
    if let Some(b) = child(n, "Borders") {
        let mut out = Borders::default();
        for x in children(b, "Border") {
            let line = attr(x, "LineStyle").unwrap_or("None");
            let weight = attr(x, "Weight").and_then(|w| w.parse().ok()).unwrap_or(1);
            let same: Vec<_> = LINES.iter().filter(|l| l.1 == line).collect();
            let Some(l) = same.iter().find(|l| l.2 == weight).or(same.first()) else { continue };
            let side = Some(BorderSide { style: l.0.into(), color: color(x, "Color") });
            match attr(x, "Position") {
                Some("Top") => out.top = side,
                Some("Right") => out.right = side,
                Some("Bottom") => out.bottom = side,
                Some("Left") => out.left = side,
                Some("DiagonalLeft") => out.diag_down = side,
                Some("DiagonalRight") => out.diag_up = side,
                _ => {}
            }
        }
        s.border = (!out.is_empty()).then_some(out);
    }
    if let Some(p) = child(n, "Protection") {
        s.locked = on(p, "Protected").or(s.locked);
        s.hidden = on(p, "HideFormula").or(s.hidden);
    }
    s
}

fn all_text(n: Node) -> String {
    n.descendants().filter(|x| x.is_text()).filter_map(|x| x.text()).collect()
}

pub fn read(text: &str) -> Result<Loaded, String> {
    let x = parse_xml(text)?;
    let root = x.root_element();
    if root.tag_name().name() != "Workbook" {
        return Err("not a spreadsheet".into());
    }
    let mut styles = Styles::default();
    let mut by_id: HashMap<String, Style> = HashMap::new();
    for s in child(root, "Styles").into_iter().flat_map(|n| n.children().filter(|c| c.is_element())) {
        let Some(id) = attr(s, "ID") else { continue };
        let st = style_of(s, attr(s, "Parent").or(Some("Default")).and_then(|p| by_id.get(p)));
        by_id.insert(id.to_string(), st);
    }
    let shift = if child(root, "ExcelWorkbook").and_then(|w| child(w, "Date1904")).is_some() { 1462.0 } else { 0.0 };
    let mut sheets = Vec::new();
    for ws in children(root, "Worksheet") {
        let mut sheet = Sheet::new(attr(ws, "Name").unwrap_or("Sheet1"));
        let options = child(ws, "WorksheetOptions");
        sheet.hidden = options.and_then(|o| child(o, "Visible")).and_then(|v| v.text()).is_some_and(|v| v.contains("Hidden"));
        sheet.gridlines = options.and_then(|o| child(o, "DoNotDisplayGridlines")).is_none();
        if let Some(o) = options.filter(|o| child(*o, "FreezePanes").is_some()) {
            let n = |k: &str| child(o, k).and_then(|v| v.text()).and_then(|v| v.trim().parse().ok()).unwrap_or(0);
            sheet.freeze = (n("SplitHorizontal"), n("SplitVertical"));
        }
        if let Some(table) = child(ws, "Table") {
            let px = |n: Node, k: &str| attr(n, k).and_then(|v| v.parse::<f64>().ok()).map(|pt| pt * 96.0 / 72.0);
            sheet.default_col_width = px(table, "DefaultColumnWidth").unwrap_or(sheet.default_col_width);
            sheet.default_row_height = px(table, "DefaultRowHeight").unwrap_or(sheet.default_row_height);
            let index = |n: Node, at: u32| attr(n, "Index").and_then(|v| v.parse::<u32>().ok()).filter(|v| *v > 0).map_or(at, |v| v - 1);
            let span = |n: Node, k: &str| attr(n, k).and_then(|v| v.parse::<u32>().ok()).unwrap_or(0);
            let hidden = |n: Node| attr(n, "Hidden") == Some("1");
            let look = |styles: &mut Styles, id: Option<&str>| id.and_then(|i| by_id.get(i)).filter(|s| **s != Style::default()).map_or(0, |s| styles.add(s.clone()));
            let normal = look(&mut styles, Some("Default"));
            let mut col_styles: HashMap<u32, u32> = HashMap::new();
            let mut c = 0;
            for n in children(table, "Column") {
                c = index(n, c);
                for i in c..=(c + span(n, "Span")).min(16_383) {
                    if let Some(w) = px(n, "Width") {
                        sheet.col_widths.insert(i, w);
                    }
                    if hidden(n) {
                        sheet.hidden_cols.insert(i);
                    }
                    if attr(n, "StyleID").is_some() {
                        col_styles.insert(i, look(&mut styles, attr(n, "StyleID")));
                    }
                }
                c += span(n, "Span") + 1;
            }
            sheet.col_styles.extend(col_styles.iter().filter(|x| *x.1 != 0).map(|(c, s)| (*c, *s)));
            let mut r = 0;
            for row in children(table, "Row") {
                r = index(row, r);
                if r > 1_048_575 {
                    break;
                }
                for i in r..=(r + span(row, "Span")).min(1_048_575) {
                    if let Some(h) = px(row, "Height") {
                        sheet.row_heights.insert(i, h);
                    }
                    if hidden(row) {
                        sheet.hidden_rows.insert(i);
                    }
                }
                let row_style = attr(row, "StyleID").map(|s| look(&mut styles, Some(s)));
                if let Some(s) = row_style {
                    sheet.row_styles.extend((r..=(r + span(row, "Span")).min(1_048_575)).map(|i| (i, s)));
                }
                let mut c = 0;
                for n in children(row, "Cell") {
                    c = index(n, c);
                    if c > 16_383 {
                        break;
                    }
                    let style = attr(n, "StyleID").map(|s| look(&mut styles, Some(s))).or(row_style).or(col_styles.get(&c).copied()).unwrap_or(normal);
                    let data = child(n, "Data");
                    let raw = data.map(all_text).unwrap_or_default();
                    let value = match data.and_then(|d| attr(d, "Type")) {
                        Some("Number") => raw.trim().parse().map_or(Value::Empty, Value::Num),
                        Some("Boolean") => Value::Bool(raw.trim() == "1"),
                        Some("Error") => Value::Err(ErrKind::parse(raw.trim()).unwrap_or(ErrKind::Value)),
                        Some("DateTime") => super::ods::parse_date_value(&raw).map_or(Value::Str(raw.clone()), |v| Value::Num(v + shift)),
                        Some(_) => Value::Str(raw),
                        None => Value::Empty,
                    };
                    let mut cell = Cell { style, value, ..Default::default() };
                    if let Some(expr) = attr(n, "Formula").and_then(|f| crate::formula::parse(&from_r1c1(f.trim_start_matches('='), r, c)).ok()) {
                        cell.input = format!("={}", crate::formula::print(&expr));
                        cell.formula = Some(Arc::new(expr));
                    } else {
                        cell.input = input_for_value(&cell.value, styles.num_fmt(style));
                    }
                    cell.link = attr(n, "HRef").filter(|h| !h.is_empty()).map(String::from);
                    cell.note = child(n, "Comment").map(|m| Note { author: attr(m, "Author").unwrap_or("").into(), text: child(m, "Data").map(all_text).unwrap_or_default() });
                    if !sheet.is_idle(r, c, &cell) {
                        sheet.cells.insert((r, c), cell);
                    }
                    let (dr, dc) = (span(n, "MergeDown"), span(n, "MergeAcross"));
                    if dr + dc > 0 {
                        sheet.merges.push(Rect::new(r, c, (r + dr).min(1_048_575), (c + dc).min(16_383)));
                    }
                    c += dc + 1;
                }
                r += span(row, "Span") + 1;
            }
        }
        sheets.push(Arc::new(sheet));
    }
    if sheets.is_empty() {
        sheets.push(Arc::new(Sheet::new("Sheet1")));
    }
    let p = child(root, "DocumentProperties");
    let prop = |k: &str| p.and_then(|p| child(p, k)).map(all_text).unwrap_or_default();
    let mut doc = Doc { sheets, names: vec![], props: Props { title: prop("Title"), author: prop("Author"), ..Default::default() }, active: 0, protection: None };
    for n in child(root, "Names").into_iter().flat_map(|n| children(n, "NamedRange").collect::<Vec<_>>()) {
        if let (Some(name), Some(f)) = (attr(n, "Name"), attr(n, "RefersTo")) {
            let text = from_r1c1(f.trim_start_matches('='), 0, 0);
            if let Ok(e) = crate::formula::parse(&text) {
                doc.names.push(crate::model::DefName::new(name, &crate::formula::print(&e)));
            }
        }
    }
    Ok(Loaded { doc, styles })
}

fn style_xml(id: &str, s: &Style) -> String {
    let mut o = format!("<Style ss:ID=\"{id}\">");
    let a = |o: &mut String, k: &str, v: Option<String>| {
        if let Some(v) = v {
            let _ = write!(o, " ss:{k}=\"{}\"", xml_escape(&v));
        }
    };
    let yes = |v: Option<bool>| v.filter(|x| *x).map(|_| "1".to_string());
    o.push_str("<Alignment");
    let h = s.h_align.as_deref().and_then(|h| Some(match h {
        "left" => "Left",
        "center" => "Center",
        "right" => "Right",
        "fill" => "Fill",
        "justify" => "Justify",
        "centerContinuous" => "CenterAcrossSelection",
        "distributed" => "Distributed",
        _ => return None,
    }));
    a(&mut o, "Horizontal", h.map(String::from));
    let v = s.v_align.as_deref().and_then(|v| Some(match v {
        "top" => "Top",
        "middle" => "Center",
        "justify" => "Justify",
        "distributed" => "Distributed",
        "bottom" => "Bottom",
        _ => return None,
    }));
    a(&mut o, "Vertical", Some(v.unwrap_or("Bottom").into()));
    a(&mut o, "WrapText", yes(s.wrap));
    a(&mut o, "ShrinkToFit", yes(s.shrink));
    a(&mut o, "Indent", s.indent.filter(|n| *n > 0.0).map(num_text));
    a(&mut o, "Rotate", s.rotate.filter(|n| *n != 0.0 && n.abs() <= 90.0).map(num_text));
    o.push_str("/>");
    if let Some(b) = &s.border {
        o.push_str("<Borders>");
        for (pos, side) in [("Bottom", &b.bottom), ("Left", &b.left), ("Right", &b.right), ("Top", &b.top), ("DiagonalLeft", &b.diag_down), ("DiagonalRight", &b.diag_up)] {
            if let Some(side) = side {
                let l = LINES.iter().find(|l| l.0 == side.style).unwrap_or(&LINES[0]);
                let _ = write!(o, "<Border ss:Position=\"{pos}\" ss:LineStyle=\"{}\" ss:Weight=\"{}\"", l.1, l.2);
                a(&mut o, "Color", side.color.clone());
                o.push_str("/>");
            }
        }
        o.push_str("</Borders>");
    }
    o.push_str("<Font");
    a(&mut o, "FontName", s.font.clone());
    a(&mut o, "Size", s.size.map(num_text));
    a(&mut o, "Color", s.color.clone());
    a(&mut o, "Bold", yes(s.bold));
    a(&mut o, "Italic", yes(s.italic));
    a(&mut o, "StrikeThrough", yes(s.strike));
    a(&mut o, "Underline", yes(s.underline).map(|_| match s.underline_kind.as_deref() {
        Some("double") => "Double",
        Some("accounting") => "SingleAccounting",
        Some("doubleAccounting") => "DoubleAccounting",
        _ => "Single",
    }.into()));
    a(&mut o, "VerticalAlign", s.vert.as_deref().map(|v| if v == "sub" { "Subscript" } else { "Superscript" }.into()));
    o.push_str("/>");
    if let Some(f) = &s.fill {
        let _ = write!(o, "<Interior ss:Color=\"{}\" ss:Pattern=\"Solid\"/>", xml_escape(f));
    }
    if let Some(f) = &s.num_fmt {
        let _ = write!(o, "<NumberFormat ss:Format=\"{}\"/>", xml_escape(f));
    }
    if s.locked == Some(false) || s.hidden == Some(true) {
        let _ = write!(o, "<Protection ss:Protected=\"{}\" x:HideFormula=\"{}\"/>", u8::from(s.locked != Some(false)), u8::from(s.hidden == Some(true)));
    }
    o.push_str("</Style>");
    o
}

pub fn write(wb: &Workbook) -> Vec<u8> {
    let mut ids: BTreeMap<u32, String> = BTreeMap::new();
    for s in &wb.doc.sheets {
        for style in s.cells.values().map(|c| c.style).chain(s.col_styles.values().copied()).chain(s.row_styles.values().copied()).filter(|s| *s != 0) {
            let n = ids.len() + 1;
            ids.entry(style).or_insert_with(|| format!("s{n}"));
        }
    }
    let mut o = format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<?mso-application progid=\"Excel.Sheet\"?>\n<Workbook xmlns=\"{SS}\" xmlns:o=\"urn:schemas-microsoft-com:office:office\" xmlns:x=\"urn:schemas-microsoft-com:office:excel\" xmlns:ss=\"{SS}\">");
    let _ = write!(o, "<DocumentProperties xmlns=\"urn:schemas-microsoft-com:office:office\"><Title>{}</Title><Author>{}</Author></DocumentProperties>", xml_escape(&wb.doc.props.title), xml_escape(&wb.doc.props.author));
    o.push_str("<Styles>");
    o.push_str(&style_xml("Default", wb.styles.get(0)));
    for (n, id) in &ids {
        o.push_str(&style_xml(id, wb.styles.get(*n)));
    }
    o.push_str("</Styles>");
    let names: Vec<String> = wb.doc.names.iter().map(|n| format!("<NamedRange ss:Name=\"{}\" ss:RefersTo=\"={}\"/>", xml_escape(&n.name), xml_escape(&to_r1c1(&n.refers, 0, 0)))).collect();
    if !names.is_empty() {
        let _ = write!(o, "<Names>{}</Names>", names.concat());
    }
    for (si, s) in wb.doc.sheets.iter().enumerate() {
        let pt = |px: f64| num_text((px * 75.0).round() / 100.0);
        let _ = write!(o, "<Worksheet ss:Name=\"{}\"><Table ss:DefaultColumnWidth=\"{}\" ss:DefaultRowHeight=\"{}\">", xml_escape(&s.name), pt(s.default_col_width), pt(s.default_row_height));
        for c in s.col_widths.keys().chain(&s.hidden_cols).chain(s.col_styles.keys()).copied().collect::<std::collections::BTreeSet<u32>>() {
            let w = s.col_widths.get(&c).copied().unwrap_or(s.default_col_width);
            let look = s.col_styles.get(&c).and_then(|x| ids.get(x)).map_or(String::new(), |id| format!(" ss:StyleID=\"{id}\""));
            let _ = write!(o, "<Column ss:Index=\"{}\"{look}{} ss:AutoFitWidth=\"0\" ss:Width=\"{}\"/>", c + 1, if s.hidden_cols.contains(&c) { " ss:Hidden=\"1\"" } else { "" }, pt(w));
        }
        // A merged range may have a first cell that holds nothing.
        let mut rows: BTreeMap<u32, std::collections::BTreeSet<u32>> = BTreeMap::new();
        for (r, c) in s.cells.keys().copied().chain(s.merges.iter().map(|m| (m.r1, m.c1))) {
            rows.entry(r).or_default().insert(c);
        }
        for r in s.row_heights.keys().chain(&s.hidden_rows).chain(s.row_styles.keys()) {
            rows.entry(*r).or_default();
        }
        for (r, cols) in &rows {
            let _ = write!(o, "<Row ss:Index=\"{}\"", r + 1);
            if let Some(x) = s.row_styles.get(r) {
                let _ = write!(o, " ss:StyleID=\"{}\"", ids.get(x).map_or("Default", |id| id));
            }
            if let Some(h) = s.row_heights.get(r) {
                let _ = write!(o, " ss:AutoFitHeight=\"0\" ss:Height=\"{}\"", pt(*h));
            }
            if s.hidden_rows.contains(r) || s.filtered_rows.contains(r) {
                o.push_str(" ss:Hidden=\"1\"");
            }
            o.push('>');
            for c in cols {
                let merge = s.merges.iter().find(|m| m.contains(*r, *c));
                if merge.is_some_and(|m| (m.r1, m.c1) != (*r, *c)) {
                    continue;
                }
                let empty = Cell::default();
                let cell = s.get(*r, *c).unwrap_or(&empty);
                let _ = write!(o, "<Cell ss:Index=\"{}\"", c + 1);
                if let Some(m) = merge {
                    let _ = write!(o, " ss:MergeAcross=\"{}\" ss:MergeDown=\"{}\"", m.c2 - m.c1, m.r2 - m.r1);
                }
                if let Some(id) = ids.get(&cell.style) {
                    let _ = write!(o, " ss:StyleID=\"{id}\"");
                } else if s.get(*r, *c).is_some() && s.base_style(*r, *c) != 0 {
                    o.push_str(" ss:StyleID=\"Default\"");
                }
                if let Some(f) = &cell.formula {
                    let _ = write!(o, " ss:Formula=\"={}\"", xml_escape(&to_r1c1(&crate::formula::print(f), *r, *c)));
                }
                if let Some(l) = &cell.link {
                    let _ = write!(o, " ss:HRef=\"{}\"", xml_escape(l));
                }
                o.push('>');
                let (kind, text) = match &cell.value {
                    Value::Empty => ("", String::new()),
                    Value::Num(n) => ("Number", num_text(*n)),
                    Value::Bool(b) => ("Boolean", u8::from(*b).to_string()),
                    Value::Err(e) => ("Error", e.text().to_string()),
                    _ => ("String", wb.display(si, *r, *c)),
                };
                let text = if let Value::Str(t) = &cell.value { t.clone() } else { text };
                if !kind.is_empty() {
                    let _ = write!(o, "<Data ss:Type=\"{kind}\">{}</Data>", xml_escape(&text).replace('\n', "&#10;"));
                }
                if let Some(n) = &cell.note {
                    let _ = write!(o, "<Comment ss:Author=\"{}\"><ss:Data>{}</ss:Data></Comment>", xml_escape(&n.author), xml_escape(&n.text).replace('\n', "&#10;"));
                }
                o.push_str("</Cell>");
            }
            o.push_str("</Row>");
        }
        o.push_str("</Table><WorksheetOptions xmlns=\"urn:schemas-microsoft-com:office:excel\">");
        if s.hidden {
            o.push_str("<Visible>SheetHidden</Visible>");
        }
        if !s.gridlines {
            o.push_str("<DoNotDisplayGridlines/>");
        }
        if s.freeze != (0, 0) {
            o.push_str("<FreezePanes/><FrozenNoSplit/>");
            if s.freeze.0 > 0 {
                let _ = write!(o, "<SplitHorizontal>{0}</SplitHorizontal><TopRowBottomPane>{0}</TopRowBottomPane>", s.freeze.0);
            }
            if s.freeze.1 > 0 {
                let _ = write!(o, "<SplitVertical>{0}</SplitVertical><LeftColumnRightPane>{0}</LeftColumnRightPane>", s.freeze.1);
            }
        }
        o.push_str("</WorksheetOptions></Worksheet>");
    }
    o.push_str("</Workbook>");
    o.into_bytes()
}

// ───────────────────────── any data as a table

/// A table in the making: named columns in the order they come.
#[derive(Default)]
struct Rows {
    names: Vec<String>,
    rows: Vec<HashMap<usize, Value>>,
}

impl Rows {
    fn set(&mut self, row: &mut HashMap<usize, Value>, name: &str, v: Value) {
        let i = self.names.iter().position(|n| n == name).unwrap_or_else(|| {
            self.names.push(name.to_string());
            self.names.len() - 1
        });
        // The same field again in one record: one below the other in the cell.
        match row.get_mut(&i) {
            Some(Value::Str(t)) if !v.is_empty() => *t = format!("{t}\n{}", plain(&v)),
            _ => {
                row.insert(i, v);
            }
        }
    }

    /// Puts the columns in the order their names have in the text (the JSON reader sorts them).
    fn ordered(mut self, keys: &HashMap<String, usize>) -> Rows {
        let place = |n: &String| n.split('.').map(|k| keys.get(k).copied().unwrap_or(usize::MAX)).collect::<Vec<_>>();
        let mut order: Vec<usize> = (0..self.names.len()).collect();
        order.sort_by_key(|i| place(&self.names[*i]));
        self.names = order.iter().map(|i| self.names[*i].clone()).collect();
        for row in &mut self.rows {
            *row = order.iter().enumerate().filter_map(|(new, old)| Some((new, row.remove(old)?))).collect();
        }
        self
    }

    fn sheet(self, name: &str) -> Sheet {
        let mut s = Sheet::new(name);
        let named = !self.names.iter().all(|n| n.is_empty());
        let top = u32::from(named);
        if named {
            for (c, n) in self.names.iter().enumerate() {
                s.cells.insert((0, c as u32), Cell { input: n.clone(), value: Value::Str(n.clone()), ..Default::default() });
            }
        }
        for (r, row) in self.rows.into_iter().enumerate().take(1_048_575) {
            for (c, v) in row {
                if !v.is_empty() && c < 16_384 {
                    let input = input_for_value(&v, "General");
                    s.cells.insert((r as u32 + top, c as u32), Cell { input, value: v, ..Default::default() });
                }
            }
        }
        s
    }
}

fn plain(v: &Value) -> String {
    match v {
        Value::Num(n) => num_text(*n),
        Value::Bool(b) => b.to_string(),
        Value::Str(s) => s.clone(),
        _ => String::new(),
    }
}

fn typed(text: &str) -> Value {
    let t = text.trim();
    match t {
        "" => Value::Empty,
        "true" => Value::Bool(true),
        "false" => Value::Bool(false),
        // Codes like 007 stay text.
        _ if t.len() > 1 && t.starts_with('0') && !t.starts_with("0.") => Value::Str(t.into()),
        _ if t.len() > 15 || t.starts_with(['+', 'e', 'E', 'n', 'N', 'i', 'I', '.']) => Value::Str(t.into()),
        _ => t.parse().map_or_else(|_| Value::Str(t.into()), Value::Num),
    }
}

fn json_into(rows: &mut Rows, row: &mut HashMap<usize, Value>, prefix: &str, v: &Json) {
    match v {
        Json::Object(m) => {
            for (k, x) in m {
                json_into(rows, row, &if prefix.is_empty() { k.clone() } else { format!("{prefix}.{k}") }, x);
            }
        }
        Json::Null => rows.set(row, prefix, Value::Empty),
        Json::Bool(b) => rows.set(row, prefix, Value::Bool(*b)),
        Json::Number(n) => rows.set(row, prefix, Value::Num(n.as_f64().unwrap_or(0.0))),
        Json::String(s) => rows.set(row, prefix, Value::Str(s.clone())),
        Json::Array(a) if a.iter().all(|x| !x.is_object() && !x.is_array()) => {
            let t: Vec<String> = a.iter().map(|x| x.as_str().map_or_else(|| x.to_string(), String::from)).collect();
            rows.set(row, prefix, Value::Str(t.join(", ")));
        }
        Json::Array(_) => rows.set(row, prefix, Value::Str(v.to_string())),
    }
}

/// Every name of the JSON text with its place among them.
fn key_order(text: &str) -> HashMap<String, usize> {
    let b = text.as_bytes();
    let mut out = HashMap::new();
    let mut i = 0;
    while i < b.len() {
        if b[i] != b'"' {
            i += 1;
            continue;
        }
        let from = i;
        i += 1;
        while i < b.len() && b[i] != b'"' {
            i += if b[i] == b'\\' { 2 } else { 1 };
        }
        i = (i + 1).min(b.len());
        let mut j = i;
        while j < b.len() && b[j].is_ascii_whitespace() {
            j += 1;
        }
        if b.get(j) == Some(&b':') {
            if let Some(k) = text.get(from..i).and_then(|k| serde_json::from_str::<String>(k).ok()) {
                let n = out.len();
                out.entry(k).or_insert(n);
            }
        }
    }
    out
}

/// JSON data: a list of records (or of lists) becomes a table; an object with several lists, one sheet each.
pub fn read_json(text: &str) -> Result<Loaded, String> {
    let v: Json = match serde_json::from_str(text) {
        Ok(v) => v,
        // One record a line.
        Err(e) => {
            let lines: Result<Vec<Json>, _> = text.lines().filter(|l| !l.trim().is_empty()).map(serde_json::from_str).collect();
            Json::Array(lines.map_err(|_| format!("not readable JSON: {e}"))?)
        }
    };
    let keys = key_order(text);
    let table = |list: &[Json], name: &str| {
        let mut rows = Rows::default();
        let lists = !list.is_empty() && list.iter().all(Json::is_array);
        for x in list {
            let mut row = HashMap::new();
            match x {
                Json::Array(a) if lists => {
                    for (c, v) in a.iter().enumerate() {
                        while rows.names.len() <= c {
                            rows.names.push(String::new());
                        }
                        let mut one = Rows::default();
                        let mut got = HashMap::new();
                        json_into(&mut one, &mut got, "", v);
                        row.insert(c, got.remove(&0).unwrap_or(Value::Empty));
                    }
                }
                Json::Object(_) => json_into(&mut rows, &mut row, "", x),
                _ => json_into(&mut rows, &mut row, "value", x),
            }
            rows.rows.push(row);
        }
        if lists { rows.sheet(name) } else { rows.ordered(&keys).sheet(name) }
    };
    let mut sheets = Vec::new();
    match &v {
        Json::Array(a) => sheets.push(table(a, "Sheet1")),
        Json::Object(m) => {
            let is_table = |x: &&Json| x.as_array().is_some_and(|a| !a.is_empty() && a.iter().all(|y| y.is_object() || y.is_array()));
            let mut tables: Vec<_> = m.iter().filter(|(_, x)| is_table(x)).collect();
            tables.sort_by_key(|(k, _)| keys.get(*k));
            for (k, x) in tables {
                sheets.push(table(x.as_array().map_or(&[], Vec::as_slice), &sheet_name(k, sheets.len())));
            }
            let rest: serde_json::Map<String, Json> = m.iter().filter(|(_, x)| !is_table(x)).map(|(k, x)| (k.clone(), x.clone())).collect();
            if sheets.is_empty() {
                sheets.push(table(std::slice::from_ref(&v), "Sheet1"));
            } else if !rest.is_empty() {
                sheets.push(table(&[Json::Object(rest)], &sheet_name("JSON", sheets.len())));
            }
        }
        _ => sheets.push(table(std::slice::from_ref(&v), "Sheet1")),
    }
    Ok(book(sheets))
}

fn sheet_name(k: &str, n: usize) -> String {
    let t: String = k.chars().filter(|c| !matches!(c, '[' | ']' | ':' | '*' | '?' | '/' | '\\' | '\'')).take(31).collect();
    if t.trim().is_empty() { format!("Sheet{}", n + 1) } else { t }
}

fn book(sheets: Vec<Sheet>) -> Loaded {
    let mut seen: Vec<String> = Vec::new();
    let sheets = sheets
        .into_iter()
        .map(|mut s| {
            let base: String = s.name.chars().take(27).collect();
            let mut n = 2;
            while seen.contains(&s.name.to_lowercase()) {
                s.name = format!("{base} {n}");
                n += 1;
            }
            seen.push(s.name.to_lowercase());
            Arc::new(s)
        })
        .collect();
    Loaded { doc: Doc { sheets, names: vec![], props: Props::default(), active: 0, protection: None }, styles: Styles::default() }
}

fn xml_into(rows: &mut Rows, row: &mut HashMap<usize, Value>, prefix: &str, n: Node) {
    for a in n.attributes() {
        rows.set(row, &format!("{prefix}@{}", a.name()), typed(a.value()));
    }
    let kids: Vec<Node> = n.children().filter(|c| c.is_element()).collect();
    for k in &kids {
        let name = format!("{prefix}{}", k.tag_name().name());
        if k.children().any(|c| c.is_element()) {
            xml_into(rows, row, &format!("{name}."), *k);
        } else {
            for a in k.attributes() {
                rows.set(row, &format!("{name}@{}", a.name()), typed(a.value()));
            }
            rows.set(row, &name, typed(k.text().unwrap_or("")));
        }
    }
    if kids.is_empty() {
        if let Some(t) = n.text().filter(|t| !t.trim().is_empty()) {
            rows.set(row, if prefix.is_empty() { n.tag_name().name() } else { prefix.trim_end_matches('.') }, typed(t));
        }
    }
}

/// XML data: the element that comes most often under one parent is a record.
pub fn read_xml(text: &str) -> Result<Loaded, String> {
    let x = parse_xml(text)?;
    let root = x.root_element();
    let mut best: (usize, Option<(Node, String)>) = (1, None);
    for p in root.descendants().filter(|n| n.is_element()) {
        let mut count: HashMap<&str, usize> = HashMap::new();
        for c in p.children().filter(|c| c.is_element()) {
            *count.entry(c.tag_name().name()).or_default() += 1;
        }
        // The outermost of equals: fields that repeat inside a record do not count as records.
        if let Some((name, n)) = count.into_iter().max_by_key(|(name, n)| (*n, std::cmp::Reverse(*name))) {
            if n > best.0 {
                best = (n, Some((p, name.to_string())));
            }
        }
    }
    let mut rows = Rows::default();
    let records: Vec<Node> = match &best.1 {
        Some((p, name)) => p.children().filter(|c| c.is_element() && c.tag_name().name() == name).collect(),
        None => vec![root],
    };
    for n in records {
        let mut row = HashMap::new();
        xml_into(&mut rows, &mut row, "", n);
        rows.rows.push(row);
    }
    Ok(book(vec![rows.sheet(&sheet_name(best.1.as_ref().map_or(root.tag_name().name(), |b| &b.1), 0))]))
}

#[cfg(test)]
mod tests {
    use super::super::plain::tests::{book, grid, values};
    use super::*;
    use serde_json::json;

    #[test]
    fn workbook_and_back() {
        let mut wb = book();
        let ops = [
            json!({ "op": "style", "sheet": 0, "ranges": [{ "r1": 0, "c1": 0, "r2": 0, "c2": 3 }], "patch": { "bold": true, "fill": "#ffcc00", "hAlign": "center", "border": { "bottom": { "style": "double", "color": "#ff0000" } }, "font": "Arial", "size": 14 } }),
            json!({ "op": "merge", "sheet": 0, "range": { "r1": 5, "c1": 0, "r2": 6, "c2": 2 } }),
            json!({ "op": "freeze", "sheet": 0, "rows": 1, "cols": 2 }),
            json!({ "op": "colWidth", "sheet": 0, "cols": [1], "width": 120 }),
        ];
        crate::ops::apply(&mut wb, &ops).unwrap();
        let text = String::from_utf8(write(&wb)).unwrap();
        assert!(is_workbook(&text) && text.contains("ss:Formula=\"=SUM(R[-2]C:R[-1]C)\""), "{text}");
        let b = read(&text).unwrap().into_workbook("en");
        let s = &b.doc.sheets[0];
        assert_eq!(values(&b)[..4], values(&wb)[..4]);
        assert_eq!((s.get(3, 1).unwrap().input.as_str(), s.freeze, s.merges.len(), s.col_widths[&1]), ("=SUM(B2:B3)", (1, 2), 1, 120.0));
        let (x, y) = (b.styles.get(s.get(0, 0).unwrap().style), wb.styles.get(wb.doc.sheets[0].get(0, 0).unwrap().style));
        assert_eq!((&x.bold, &x.fill, &x.h_align, &x.border, &x.font, &x.size), (&y.bold, &y.fill, &y.h_align, &y.border, &y.font, &y.size));
        assert_eq!(b.display(0, 1, 2), "2026-12-18");
    }

    #[test]
    fn written_by_another_program() {
        let t = format!("<?xml version=\"1.0\"?><Workbook xmlns=\"{SS}\" xmlns:ss=\"{SS}\"><Styles><Style ss:ID=\"d\"><NumberFormat ss:Format=\"Short Date\"/></Style></Styles><Worksheet ss:Name=\"A\"><Table><Row ss:Index=\"2\"><Cell ss:StyleID=\"d\"><Data ss:Type=\"DateTime\">2026-12-18T00:00:00.000</Data></Cell><Cell ss:Index=\"4\" ss:Formula=\"=RC[-3]+R2C1\"><Data ss:Type=\"Number\">92748</Data></Cell></Row></Table></Worksheet></Workbook>");
        let b = read(&t).unwrap().into_workbook("en");
        assert_eq!((b.display(0, 1, 0), b.doc.sheets[0].get(1, 3).unwrap().input.as_str()), ("2026-12-18".to_string(), "=A2+$A$2"));
    }

    #[test]
    fn json_records() {
        let s = |t: &str| Value::Str(t.into());
        let g = grid(read_json(r#"[{"name":"A","n":1,"in":{"x":true}},{"name":"B","tags":["p","q"],"n":null}]"#).unwrap());
        assert_eq!(g, vec![vec![s("name"), s("n"), s("in.x"), s("tags")], vec![s("A"), Value::Num(1.0), Value::Bool(true), Value::Empty], vec![s("B"), Value::Empty, Value::Empty, s("p, q")]]);
        let l = read_json(r#"{"when":"now","items":[{"a":1}],"other":[[1,2],[3,4]]}"#).unwrap();
        assert_eq!(l.doc.sheets.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(), ["items", "other", "JSON"]);
        assert_eq!(l.doc.sheets[1].value(1, 0), &Value::Num(3.0));
        assert_eq!(grid(read_json("{\"a\":1}\n{\"a\":2}\n").unwrap()).len(), 3);
        assert!(read_json("{bad").is_err());
    }

    #[test]
    fn xml_records() {
        let s = |t: &str| Value::Str(t.into());
        let g = grid(read_xml("<shop><info>x</info><item id='007'><name>A</name><price cur='KRW'>1500</price></item><item id='8'><name>B</name></item></shop>").unwrap());
        assert_eq!(g, vec![vec![s("@id"), s("name"), s("price@cur"), s("price")], vec![s("007"), s("A"), s("KRW"), Value::Num(1500.0)], vec![Value::Num(8.0), s("B"), Value::Empty, Value::Empty]]);
    }
}
