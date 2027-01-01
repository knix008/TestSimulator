//! Page layout of a sheet: page setup, print area and titles, headers and footers, manual page breaks;
//! cutting the sheet into pages and the printed pages as HTML.

use crate::hfpics::{HeaderPic, Look, Pieces};
use crate::addr::{col_name, Rect};
use crate::model::Sheet;
use crate::util::html_escape;
use crate::value::Value;
use crate::workbook::Workbook;
use serde::{Deserialize, Serialize};

fn yes() -> bool {
    true
}
fn a4() -> String {
    "A4".into()
}
fn hundred() -> u32 {
    100
}
fn down() -> String {
    "downThenOver".into()
}

/// Margins in inches (the unit the file formats use).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Margins {
    pub left: f64,
    pub right: f64,
    pub top: f64,
    pub bottom: f64,
    pub header: f64,
    pub footer: f64,
}

impl Default for Margins {
    fn default() -> Self {
        Margins { left: 0.7, right: 0.7, top: 0.75, bottom: 0.75, header: 0.3, footer: 0.3 }
    }
}

/// Header and footer texts with their codes (`&L`, `&C`, `&R` sections; `&P`, `&N`, `&D`, `&T`, `&F`, `&A`, `&B`, `&I`, `&U`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HeaderFooter {
    #[serde(default)]
    pub odd_header: String,
    #[serde(default)]
    pub odd_footer: String,
    #[serde(default)]
    pub even_header: String,
    #[serde(default)]
    pub even_footer: String,
    #[serde(default)]
    pub first_header: String,
    #[serde(default)]
    pub first_footer: String,
    #[serde(default)]
    pub different_odd_even: bool,
    #[serde(default)]
    pub different_first: bool,
    #[serde(default = "yes")]
    pub scale_with_doc: bool,
    #[serde(default = "yes")]
    pub align_with_margins: bool,
}

impl Default for HeaderFooter {
    fn default() -> Self {
        serde_json::from_value(serde_json::json!({})).expect("defaults")
    }
}

impl HeaderFooter {
    pub fn is_empty(&self) -> bool {
        [&self.odd_header, &self.odd_footer, &self.even_header, &self.even_footer, &self.first_header, &self.first_footer].iter().all(|s| s.is_empty())
    }
}

/// How a sheet prints.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageSetup {
    #[serde(default)]
    pub landscape: bool,
    /// A4, A3, A5, B4, B5, Letter, Legal, Tabloid.
    #[serde(default = "a4")]
    pub paper: String,
    #[serde(default)]
    pub margins: Margins,
    #[serde(default)]
    pub center_h: bool,
    #[serde(default)]
    pub center_v: bool,
    /// Percent (10‥400), when not fitting to pages.
    #[serde(default = "hundred")]
    pub scale: u32,
    /// Fit to `fit_width` × `fit_height` pages (0 = as many as needed).
    #[serde(default)]
    pub fit: bool,
    #[serde(default)]
    pub fit_width: u32,
    #[serde(default)]
    pub fit_height: u32,
    /// downThenOver | overThenDown
    #[serde(default = "down")]
    pub page_order: String,
    #[serde(default)]
    pub gridlines: bool,
    #[serde(default)]
    pub headings: bool,
    #[serde(default)]
    pub black_white: bool,
    #[serde(default)]
    pub draft: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub first_page: Option<u32>,
    #[serde(default)]
    pub header_footer: HeaderFooter,
    #[serde(default)]
    pub print_area: Vec<Rect>,
    /// Rows / columns repeated on every page (first, last).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title_rows: Option<(u32, u32)>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title_cols: Option<(u32, u32)>,
    /// Manual breaks: the first row / column of a new page.
    #[serde(default)]
    pub row_breaks: Vec<u32>,
    #[serde(default)]
    pub col_breaks: Vec<u32>,
    /// Notes on paper: "" (not printed) | atEnd | asDisplayed.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub notes: String,
    /// Error values on paper: "" (as they are) | blank | dash | NA.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub errors: String,
}

impl Default for PageSetup {
    fn default() -> Self {
        serde_json::from_value(serde_json::json!({})).expect("defaults")
    }
}

impl PageSetup {
    pub fn is_default(&self) -> bool {
        *self == PageSetup::default()
    }

    /// The paper in mm, turned for landscape.
    pub fn paper_mm(&self) -> (f64, f64) {
        let (w, h) = paper_size(&self.paper);
        if self.landscape {
            (h, w)
        } else {
            (w, h)
        }
    }
}

pub fn paper_size(name: &str) -> (f64, f64) {
    match name {
        "A3" => (297.0, 420.0),
        "A5" => (148.0, 210.0),
        "B4" => (250.0, 353.0),
        "B5" => (176.0, 250.0),
        "Letter" => (215.9, 279.4),
        "Legal" => (215.9, 355.6),
        "Tabloid" => (279.4, 431.8),
        _ => (210.0, 297.0),
    }
}

/// The paper's number in the file formats' paper list.
pub fn paper_code(name: &str) -> u32 {
    match name {
        "Letter" => 1,
        "Tabloid" => 3,
        "Legal" => 5,
        "A3" => 8,
        "A5" => 11,
        "B4" => 12,
        "B5" => 13,
        _ => 9,
    }
}

pub fn paper_of_code(code: u32) -> &'static str {
    match code {
        1 => "Letter",
        3 => "Tabloid",
        5 => "Legal",
        8 => "A3",
        11 => "A5",
        12 => "B4",
        13 => "B5",
        _ => "A4",
    }
}

const PX_PER_MM: f64 = 96.0 / 25.4;
const HEAD_W: f64 = 36.0;
const HEAD_H: f64 = 20.0;

/// One printed page: the rows and columns it shows (inclusive).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Page {
    pub r1: u32,
    pub r2: u32,
    pub c1: u32,
    pub c2: u32,
}

/// The pages of a sheet and where they break.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Layout {
    pub pages: Vec<Page>,
    /// The areas that print (the print area or the used range).
    pub areas: Vec<Rect>,
    /// First rows / columns of a new page that no manual break asks for.
    pub auto_row_breaks: Vec<u32>,
    pub auto_col_breaks: Vec<u32>,
    pub scale: f64,
}

/// The used range of a sheet: every cell with content, a style other than the default, a note or a merge.
pub fn used_range(sheet: &Sheet) -> Option<Rect> {
    let mut r: Option<Rect> = None;
    let mut add = |x: Rect| {
        r = Some(match r {
            Some(a) => Rect::new(a.r1.min(x.r1), a.c1.min(x.c1), a.r2.max(x.r2), a.c2.max(x.c2)),
            None => x,
        })
    };
    for (&(rr, cc), cell) in &sheet.cells {
        if !cell.input.is_empty() || !matches!(cell.value, Value::Empty) || cell.style != 0 || cell.note.is_some() {
            add(Rect::new(rr, cc, rr, cc));
        }
    }
    for m in &sheet.merges {
        add(*m);
    }
    r.map(|x| Rect::new(0, 0, x.r2, x.c2))
}

fn printable_px(ps: &PageSetup) -> (f64, f64) {
    let (w, h) = ps.paper_mm();
    let m = &ps.margins;
    ((w - (m.left + m.right) * 25.4).max(20.0) * PX_PER_MM, (h - (m.top + m.bottom) * 25.4).max(20.0) * PX_PER_MM)
}

/// Splits `lines` (with their sizes) into runs that fit `room`, also starting a run at each manual break.
fn cut(lines: &[(u32, f64)], room: f64, manual: &[u32]) -> (Vec<(u32, u32)>, Vec<u32>) {
    let mut runs = Vec::new();
    let mut autos = Vec::new();
    let mut start: Option<u32> = None;
    let mut last = 0u32;
    let mut used = 0.0;
    for &(i, size) in lines {
        match start {
            None => {
                start = Some(i);
                used = size;
            }
            Some(s) => {
                let forced = manual.contains(&i);
                if forced || (used + size > room + 0.01 && used > 0.0) {
                    runs.push((s, last));
                    if !forced {
                        autos.push(i);
                    }
                    start = Some(i);
                    used = size;
                } else {
                    used += size;
                }
            }
        }
        last = i;
    }
    if let Some(s) = start {
        runs.push((s, last));
    }
    (runs, autos)
}

/// What prints without a print area: the used cells and everything printed over them.
fn printed_range(sheet: &Sheet) -> Option<Rect> {
    let grid = crate::shapes::Grid::of(sheet);
    let mut r = used_range(sheet);
    for (x, y, w, h) in crate::shapes::printed_boxes(sheet) {
        // The line its edge touches, not the next one.
        let ((c2, _), (r2, _)) = (grid.cols().locate((x + w - 0.5).max(0.0)), grid.rows().locate((y + h - 0.5).max(0.0)));
        r = Some(r.map_or(Rect::new(0, 0, r2, c2), |a| Rect::new(0, 0, a.r2.max(r2), a.c2.max(c2))));
    }
    r
}

/// Something over the cells, drawn by the caller: its box on the sheet (px) and how it looks.
#[derive(serde::Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Over {
    pub sheet: usize,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub html: String,
}

/// The cells of one page (its number in the layout), drawn by the caller.
#[derive(serde::Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Drawn {
    pub sheet: usize,
    pub page: usize,
    pub html: String,
}

/// A part of a page that is one piece of the sheet: the repeated rows and columns, or the page's own cells.
#[derive(Serialize, Clone, Copy, Debug)]
pub struct Block {
    pub r1: u32,
    pub c1: u32,
    pub r2: u32,
    pub c2: u32,
    /// Its place among the page's cells, px at 100 %.
    pub x: f64,
    pub y: f64,
}

/// The blocks of a page, without its headings.
fn blocks_of(sheet: &Sheet, page: &Page, ps: &PageSetup) -> Vec<Block> {
    let grid = crate::shapes::Grid::of(sheet);
    let lines = |title: Option<(u32, u32)>, from: u32, to: u32, axis: &crate::shapes::Axis| {
        let mut v = Vec::new();
        let mut at = 0.0;
        if let Some((a, b)) = title.filter(|t| from > t.1) {
            v.push((a, b, at));
            at += axis.start(b + 1) - axis.start(a);
        }
        v.push((from, to, at));
        v
    };
    let mut cols = lines(ps.title_cols, page.c1, page.c2, grid.cols());
    if sheet.misc.view.rtl {
        // The first column is at the right.
        let wide = |c1: u32, c2: u32| grid.cols().start(c2 + 1) - grid.cols().start(c1);
        let all = cols.last().map_or(0.0, |&(c1, c2, x)| x + wide(c1, c2));
        for (c1, c2, x) in cols.iter_mut() {
            *x = all - *x - wide(*c1, *c2);
        }
    }
    lines(ps.title_rows, page.r1, page.r2, grid.rows()).iter().flat_map(|&(r1, r2, y)| cols.iter().map(move |&(c1, c2, x)| Block { r1, c1, r2, c2, x, y })).collect()
}

/// The objects over one page: each block of the page (titles and body) shows its part of the sheet.
fn page_objects(sheet: &Sheet, si: usize, page: &Page, ps: &PageSetup, over: &[Over]) -> String {
    let grid = crate::shapes::Grid::of(sheet);
    let mut out = String::new();
    let rtl = sheet.misc.view.rtl;
    let (dx, dy) = if ps.headings { (if rtl { 0.0 } else { HEAD_W }, HEAD_H) } else { (0.0, 0.0) };
    for Block { r1, c1, r2, c2, x, y } in blocks_of(sheet, page, ps) {
        let (left, top) = (x + dx, y + dy);
        {
            let (x0, y0) = (grid.cols().start(c1), grid.rows().start(r1));
            let (w, h) = (grid.cols().start(c2 + 1) - x0, grid.rows().start(r2 + 1) - y0);
            let mut inner = String::new();
            for o in over.iter().filter(|o| o.sheet == si) {
                // A turned object reaches further than its box: by at most its diagonal.
                let more = (o.w.hypot(o.h) - o.w.min(o.h)).max(0.0) / 2.0 + 20.0;
                if o.x + o.w + more < x0 || o.x - more > x0 + w || o.y + o.h + more < y0 || o.y - more > y0 + h {
                    continue;
                }
                inner.push_str(&format!("<div class=\"sp-obj\" style=\"left:{:.2}px;top:{:.2}px;width:{:.2}px;height:{:.2}px\">{}</div>", if rtl { w - (o.x - x0) - o.w } else { o.x - x0 }, o.y - y0, o.w, o.h, o.html));
            }
            if !inner.is_empty() {
                out.push_str(&format!("<div class=\"sp-over\" style=\"left:{left:.2}px;top:{top:.2}px;width:{w:.2}px;height:{h:.2}px\">{inner}</div>"));
            }
        }
    }
    out
}

pub fn layout(sheet: &Sheet) -> Layout {
    let ps = &sheet.page;
    if sheet.misc.view.chart {
        // A chart sheet is one page.
        return Layout { pages: vec![Page { r1: 0, r2: 0, c1: 0, c2: 0 }], areas: Vec::new(), auto_row_breaks: Vec::new(), auto_col_breaks: Vec::new(), scale: 1.0 };
    }
    let areas: Vec<Rect> = if ps.print_area.is_empty() { printed_range(sheet).into_iter().collect() } else { ps.print_area.clone() };
    let (room_w, room_h) = printable_px(ps);
    let title_h: f64 = ps.title_rows.map_or(0.0, |(a, b)| (a..=b).filter(|r| !sheet.hidden_rows.contains(r)).map(|r| sheet.row_height(r)).sum());
    let title_w: f64 = ps.title_cols.map_or(0.0, |(a, b)| (a..=b).filter(|c| !sheet.hidden_cols.contains(c)).map(|c| sheet.col_width(c)).sum());
    let head_w = if ps.headings { HEAD_W } else { 0.0 };
    let head_h = if ps.headings { HEAD_H } else { 0.0 };
    let rows_of = |a: &Rect| -> Vec<(u32, f64)> { (a.r1..=a.r2).filter(|r| !sheet.hidden_rows.contains(r) && !sheet.filtered_rows.contains(r)).map(|r| (r, sheet.row_height(r))).collect() };
    let cols_of = |a: &Rect| -> Vec<(u32, f64)> { (a.c1..=a.c2).filter(|c| !sheet.hidden_cols.contains(c)).map(|c| (c, sheet.col_width(c))).collect() };
    // The scale: a percent, or what makes the widest area fit the pages asked for.
    let scale = if ps.fit {
        let mut s: f64 = 1.0;
        for a in &areas {
            let tw: f64 = cols_of(a).iter().map(|x| x.1).sum::<f64>() + head_w + title_w;
            let th: f64 = rows_of(a).iter().map(|x| x.1).sum::<f64>() + head_h + title_h;
            if ps.fit_width > 0 && tw > 0.0 {
                s = s.min(room_w * ps.fit_width as f64 / tw);
            }
            if ps.fit_height > 0 && th > 0.0 {
                s = s.min(room_h * ps.fit_height as f64 / th);
            }
        }
        s.clamp(0.1, 1.0)
    } else {
        (ps.scale.clamp(10, 400) as f64) / 100.0
    };
    let mut pages = Vec::new();
    let mut auto_rows = Vec::new();
    let mut auto_cols = Vec::new();
    for a in &areas {
        // With fit-to-pages, only the manual breaks and the page count decide.
        let room_r = room_h / scale - head_h - title_h;
        let room_c = room_w / scale - head_w - title_w;
        let (row_runs, ar) = cut(&rows_of(a), room_r, &ps.row_breaks);
        let (col_runs, ac) = cut(&cols_of(a), room_c, &ps.col_breaks);
        auto_rows.extend(ar);
        auto_cols.extend(ac);
        if ps.page_order == "overThenDown" {
            for &(r1, r2) in &row_runs {
                for &(c1, c2) in &col_runs {
                    pages.push(Page { r1, r2, c1, c2 });
                }
            }
        } else {
            for &(c1, c2) in &col_runs {
                for &(r1, r2) in &row_runs {
                    pages.push(Page { r1, r2, c1, c2 });
                }
            }
        }
    }
    Layout { pages, areas, auto_row_breaks: auto_rows, auto_col_breaks: auto_cols, scale }
}

// ───────────────────────── headers and footers

/// What the codes of a header or footer stand for on one page.
pub struct HfContext<'a> {
    pub page: u32,
    pub pages: u32,
    pub sheet: &'a str,
    pub file: &'a str,
    pub date: &'a str,
    pub time: &'a str,
}

/// The three sections (left, centre, right) of a header or footer text, as HTML. `pics`: the picture of each section.
pub fn hf_sections(text: &str, cx: &HfContext, pics: [Option<&HeaderPic>; 3]) -> [String; 3] {
    let mut out: [Pieces; 3] = Default::default();
    let mut sec = 1usize;
    let mut look = Look::default();
    let chars: Vec<char> = text.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        let ch = chars[i];
        if ch != '&' || i + 1 >= chars.len() {
            out[sec].push(&look, &html_escape(&ch.to_string()));
            i += 1;
            continue;
        }
        let code = chars[i + 1];
        i += 2;
        match code.to_ascii_uppercase() {
            c @ ('L' | 'C' | 'R') => {
                look = Look::default();
                sec = match c {
                    'L' => 0,
                    'C' => 1,
                    _ => 2,
                };
            }
            'P' => {
                // &P+n / &P-n offsets.
                let mut n = cx.page as i64;
                if i < chars.len() && (chars[i] == '+' || chars[i] == '-') {
                    let neg = chars[i] == '-';
                    let mut j = i + 1;
                    let mut v = 0i64;
                    while j < chars.len() && chars[j].is_ascii_digit() {
                        v = v.saturating_mul(10).saturating_add(chars[j].to_digit(10).unwrap_or(0) as i64);
                        j += 1;
                    }
                    if j > i + 1 {
                        n = n.saturating_add(if neg { -v } else { v });
                        i = j;
                    }
                }
                out[sec].push(&look, &n.to_string());
            }
            'N' => out[sec].push(&look, &cx.pages.to_string()),
            'D' => out[sec].push(&look, &html_escape(cx.date)),
            'T' => out[sec].push(&look, &html_escape(cx.time)),
            'F' => out[sec].push(&look, &html_escape(cx.file)),
            'A' => out[sec].push(&look, &html_escape(cx.sheet)),
            '&' => out[sec].push(&look, "&amp;"),
            'G' => {
                if let Some(p) = pics[sec] {
                    out[sec].push(&look, &format!("<img alt=\"\" src=\"{}\" style=\"width:{}pt;height:{}pt\"/>", html_escape(&p.src), p.w, p.h));
                }
            }
            'B' => look.bold = !look.bold,
            'I' => look.italic = !look.italic,
            'U' | 'E' => {
                look.underline = !look.underline;
                look.double = code.eq_ignore_ascii_case(&'E');
            }
            'S' => look.strike = !look.strike,
            'X' => look.sup = !look.sup,
            'Y' => look.sub = !look.sub,
            '"' => {
                // A font: &"name,style".
                let end = chars[i..].iter().position(|c| *c == '"').map_or(chars.len(), |k| i + k);
                look.set_font(&chars[i..end].iter().collect::<String>());
                i = end + 1;
            }
            d if d.is_ascii_digit() => {
                let mut v = d.to_digit(10).unwrap_or(0);
                while i < chars.len() && chars[i].is_ascii_digit() {
                    v = (v * 10 + chars[i].to_digit(10).unwrap_or(0)).min(409);
                    i += 1;
                }
                look.size = v;
            }
            'K' => {
                // Six hex digits; a theme colour (01+000) stays black.
                let end = (i + 6).min(chars.len());
                let c: String = chars[i..end].iter().collect();
                look.color = if c.len() == 6 && c.chars().all(|x| x.is_ascii_hexdigit()) { c } else { String::new() };
                i = end;
            }
            _ => {}
        }
    }
    out.map(|p| p.html())
}

/// The header (or footer) text that applies to page `n` (1-based) of the sheet.
fn hf_for(hf: &HeaderFooter, n: u32, header: bool) -> &str {
    if hf.different_first && n == 1 {
        return if header { &hf.first_header } else { &hf.first_footer };
    }
    if hf.different_odd_even && n % 2 == 0 {
        return if header { &hf.even_header } else { &hf.even_footer };
    }
    if header {
        &hf.odd_header
    } else {
        &hf.odd_footer
    }
}

// ───────────────────────── printed pages

/// The printed pages of the sheets (`sheets`: indices; empty = every visible sheet) as one HTML document,
/// one `<section>` per page at the paper's size. `file`: the workbook's name for `&F`.
/// `over`: charts, pictures and shapes, already drawn.
pub fn print_html(wb: &Workbook, sheets: &[usize], file: &str, selection: Option<(usize, Rect)>, over: &[Over], drawn: &[Drawn]) -> String {
    let list: Vec<usize> = if sheets.is_empty() { (0..wb.doc.sheets.len()).filter(|&i| !wb.doc.sheets[i].hidden).collect() } else { sheets.to_vec() };
    let now = wb.now();
    let date = crate::numfmt::format(&Value::Num(now.floor()), "yyyy-mm-dd").text;
    let time = crate::numfmt::format(&Value::Num(now), "hh:mm").text;
    let mut body = String::new();
    let mut css = String::from(
        "html,body{margin:0;background:#fff}\
         section.sp{position:relative;overflow:hidden;box-sizing:border-box;break-after:page;font-family:system-ui,sans-serif}\
         section.sp:last-child{break-after:auto}\
         .sp-hf{position:absolute;left:0;right:0;display:flex;font-size:10pt;white-space:pre}\
         .sp-hf>div{flex:1;overflow:hidden}.sp-hf>div:nth-child(2){text-align:center}.sp-hf>div:nth-child(3){text-align:right}\
         .sp-body{position:absolute;transform-origin:0 0}\
         .sp-note{box-sizing:border-box;width:100%;height:100%;padding:4px 6px;border:1px solid #808080;background:#ffffe1;font-size:9pt;white-space:pre-wrap;overflow:hidden}\
         .sp-notes{position:absolute;font-size:10pt}.sp-notes h3{font-size:12pt;margin:0 0 8px}.sp-notes p{margin:0 0 6px;white-space:pre-wrap}\
         .sp-over{position:absolute;overflow:hidden}.sp-obj{position:absolute}.sp-obj>svg,.sp-obj>img{display:block;width:100%;height:100%}\
         .sp table{border-collapse:collapse;table-layout:fixed}\
         .sp td{direction:ltr;padding:0 3px;font-size:11pt;overflow:hidden;box-sizing:border-box}\
         .sp td.h{background:#f0f0f0;color:#444;text-align:center;font-size:9pt;border:1px solid #bbb}\
         .sp.grid td{border:1px solid #c8c8c8}\
         .sp.bw *{color:#000!important;background:transparent!important;border-color:#000!important}\
         .sp.draft td{background:transparent!important}",
    );
    let mut first = true;
    for si in list {
        let Some(sheet) = wb.doc.sheets.get(si) else { continue };
        let mut lay = layout(sheet);
        if let Some((ss, rect)) = selection {
            if ss != si {
                continue;
            }
            let mut copy = sheet.as_ref().clone();
            copy.page.print_area = vec![rect];
            lay = layout(&copy);
        }
        let ps = &sheet.page;
        let (pw, ph) = ps.paper_mm();
        let m = &ps.margins;
        let total = lay.pages.len() as u32;
        let first_no = ps.first_page.unwrap_or(1);
        for (k, page) in lay.pages.iter().enumerate() {
            let n = k as u32 + 1;
            let cx = HfContext { page: first_no + k as u32, pages: total, sheet: &sheet.name, file, date: &date, time: &time };
            let mut classes = String::from("sp");
            if ps.gridlines && drawn.is_empty() {
                classes.push_str(" grid");
            }
            if ps.black_white {
                classes.push_str(" bw");
            }
            if ps.draft {
                classes.push_str(" draft");
            }
            if !first {
                body.push('\n');
            }
            first = false;
            body.push_str(&format!("<section class=\"{classes}\" data-sheet=\"{si}\" data-page=\"{n}\" style=\"width:{pw:.2}mm;height:{ph:.2}mm\">"));
            let hf = &ps.header_footer;
            let (hl, hr) = if hf.align_with_margins { (m.left * 25.4, m.right * 25.4) } else { (6.0, 6.0) };
            let kind = if hf.different_first && n == 1 { "FIRST" } else if hf.different_odd_even && n % 2 == 0 { "EVEN" } else { "" };
            let pics = |header: bool| [0, 1, 2].map(|i| sheet.misc.view.header_pics.get(&crate::hfpics::key(i, header, kind)));
            let head = hf_sections(hf_for(hf, n, true), &cx, pics(true));
            if head.iter().any(|s| !s.is_empty()) {
                body.push_str(&format!(
                    "<div class=\"sp-hf sp-head\" style=\"top:{:.2}mm;left:{hl:.2}mm;right:{hr:.2}mm\"><div>{}</div><div>{}</div><div>{}</div></div>",
                    m.header * 25.4,
                    head[0],
                    head[1],
                    head[2]
                ));
            }
            let foot = hf_sections(hf_for(hf, n, false), &cx, pics(false));
            if foot.iter().any(|s| !s.is_empty()) {
                body.push_str(&format!(
                    "<div class=\"sp-hf sp-foot\" style=\"bottom:{:.2}mm;left:{hl:.2}mm;right:{hr:.2}mm\"><div>{}</div><div>{}</div><div>{}</div></div>",
                    m.footer * 25.4,
                    foot[0],
                    foot[1],
                    foot[2]
                ));
            }
            if sheet.misc.view.chart {
                if let Some(o) = over.iter().find(|o| o.sheet == si) {
                    let (w, h) = (pw - (m.left + m.right) * 25.4, ph - (m.top + m.bottom) * 25.4);
                    body.push_str(&format!("<div class=\"sp-obj sp-chart\" style=\"left:{:.2}mm;top:{:.2}mm;width:{w:.2}mm;height:{h:.2}mm\">{}</div>", m.left * 25.4, m.top * 25.4, o.html));
                }
                body.push_str("</section>");
                continue;
            }
            let cells = drawn.iter().find(|d| d.sheet == si && d.page == k);
            let table = page_table(wb, si, sheet, page, ps, cells.map(|d| d.html.as_str()));
            let (tw, th) = (table.1 * lay.scale / PX_PER_MM, table.2 * lay.scale / PX_PER_MM);
            let room_w = pw - (m.left + m.right) * 25.4;
            let room_h = ph - (m.top + m.bottom) * 25.4;
            let free = (room_w - tw).max(0.0);
            let left = m.left * 25.4 + if ps.center_h { free / 2.0 } else if sheet.misc.view.rtl { free } else { 0.0 };
            let top = m.top * 25.4 + if ps.center_v { ((room_h - th) / 2.0).max(0.0) } else { 0.0 };
            body.push_str(&format!("<div class=\"sp-body\" style=\"left:{left:.2}mm;top:{top:.2}mm;transform:scale({:.4})\">{}{}</div>", lay.scale, table.0, if ps.draft { String::new() } else { page_objects(sheet, si, page, ps, over) }));
            body.push_str("</section>");
        }
        if ps.notes == "atEnd" && selection.is_none() {
            notes_pages(wb, si, &mut body);
        }
    }
    if body.is_empty() {
        body.push_str("<section class=\"sp\" style=\"width:210mm;height:297mm\"></section>");
        css.push_str("");
    }
    format!("<!DOCTYPE html><html><head><meta charset=\"utf-8\"><style>{css}</style></head><body>{body}</body></html>")
}

/// The notes of a sheet on pages of their own after it.
fn notes_pages(wb: &Workbook, si: usize, body: &mut String) {
    let sheet = &wb.doc.sheets[si];
    let ps = &sheet.page;
    let mut notes: Vec<(u32, u32, String)> = sheet.cells.iter().filter_map(|(&(r, c), x)| x.note.as_ref().map(|n| (r, c, if n.author.is_empty() || n.text.starts_with(&n.author) { n.text.clone() } else { format!("{}: {}", n.author, n.text) }))).collect();
    if notes.is_empty() {
        return;
    }
    notes.sort();
    let (pw, ph) = ps.paper_mm();
    let m = &ps.margins;
    let (w, h) = (pw - (m.left + m.right) * 25.4, ph - (m.top + m.bottom) * 25.4);
    // So many lines of 5 mm fit a page; a line holds about a letter in 2.2 mm.
    let (room, wide) = (((h / 5.2) as usize).max(4) - 3, (w / 2.2).max(10.0));
    let title = html_escape(&format!("{} — {}", sheet.name, if wb.lang.starts_with("ko") { "메모" } else { "Notes" }));
    let mut used = usize::MAX;
    for (r, c, text) in notes {
        let lines = text.lines().map(|l| (l.chars().count() as f64 / wide).ceil().max(1.0) as usize).sum::<usize>() + 1;
        if used == usize::MAX || (used + lines > room && used > 0) {
            if used != usize::MAX {
                body.push_str("</div></section>");
            }
            body.push_str(&format!("\n<section class=\"sp\" data-sheet=\"{si}\" data-notes=\"1\" style=\"width:{pw:.2}mm;height:{ph:.2}mm\"><div class=\"sp-notes\" style=\"left:{:.2}mm;top:{:.2}mm;width:{w:.2}mm\"><h3>{title}</h3>", m.left * 25.4, m.top * 25.4));
            used = 0;
        }
        used += lines;
        body.push_str(&format!("<p><b>{}</b>  {}</p>", crate::addr::cell_name(r, c), html_escape(&text)));
    }
    body.push_str("</div></section>");
}

/// One page's table: (html, width px, height px) at 100 %.
fn page_table(wb: &Workbook, si: usize, sheet: &Sheet, page: &Page, ps: &PageSetup, drawn: Option<&str>) -> (String, f64, f64) {
    let mut rows: Vec<u32> = Vec::new();
    if let Some((a, b)) = ps.title_rows {
        if page.r1 > b {
            rows.extend(a..=b);
        }
    }
    rows.extend(page.r1..=page.r2);
    rows.retain(|r| !sheet.hidden_rows.contains(r) && !sheet.filtered_rows.contains(r));
    let mut cols: Vec<u32> = Vec::new();
    if let Some((a, b)) = ps.title_cols {
        if page.c1 > b {
            cols.extend(a..=b);
        }
    }
    cols.extend(page.c1..=page.c2);
    cols.retain(|c| !sheet.hidden_cols.contains(c));
    let mut w: f64 = cols.iter().map(|&c| sheet.col_width(c)).sum();
    let mut h: f64 = rows.iter().map(|&r| sheet.row_height(r)).sum();
    if let (Some(d), false) = (drawn, ps.headings) {
        return (format!("<div class=\"sp-cells\" style=\"position:relative;width:{w:.2}px;height:{h:.2}px\">{d}</div>"), w, h);
    }
    let rtl = sheet.misc.view.rtl;
    let mut out = String::from(if rtl { "<table dir=\"rtl\"><colgroup>" } else { "<table><colgroup>" });
    if ps.headings {
        out.push_str(&format!("<col style=\"width:{HEAD_W}px\">"));
        w += HEAD_W;
        h += HEAD_H;
    }
    for &c in &cols {
        out.push_str(&format!("<col style=\"width:{}px\">", sheet.col_width(c)));
    }
    out.push_str("</colgroup>");
    if ps.headings {
        out.push_str(&format!("<tr style=\"height:{HEAD_H}px\"><td class=\"h\"></td>"));
        for &c in &cols {
            out.push_str(&format!("<td class=\"h\">{}</td>", col_name(c)));
        }
        out.push_str("</tr>");
    }
    for (ri, &r) in rows.iter().enumerate() {
        out.push_str(&format!("<tr style=\"height:{}px\">", sheet.row_height(r)));
        if ps.headings {
            out.push_str(&format!("<td class=\"h\">{}</td>", r + 1));
        }
        for (ci, &c) in cols.iter().enumerate() {
            let mut span = String::new();
            if let Some(m) = sheet.merge_at(r, c) {
                // A merge starts where it is first seen on the page.
                let first_r = rows.iter().position(|x| *x >= m.r1 && *x <= m.r2) == Some(ri);
                let first_c = cols.iter().position(|x| *x >= m.c1 && *x <= m.c2) == Some(ci);
                if !(first_r && first_c) {
                    continue;
                }
                let cs = cols.iter().filter(|x| **x >= m.c1 && **x <= m.c2).count();
                let rs = rows.iter().filter(|x| **x >= m.r1 && **x <= m.r2).count();
                if cs > 1 {
                    span.push_str(&format!(" colspan=\"{cs}\""));
                }
                if rs > 1 {
                    span.push_str(&format!(" rowspan=\"{rs}\""));
                }
            }
            // The cells themselves are drawn over the empty ones.
            if drawn.is_some() {
                out.push_str("<td></td>");
                continue;
            }
            let cell = sheet.get(r, c);
            let (style, value) = match cell {
                Some(x) => (wb.styles.get(x.style).clone(), x.value.clone()),
                None => (Default::default(), Value::Empty),
            };
            let css = crate::io::html::style_css(&style, &value);
            let text = if sheet.show_formulas && cell.is_some_and(|x| x.formula.is_some()) {
                html_escape(&cell.map(|x| x.input.clone()).unwrap_or_default())
            } else if let Some(p) = match &value {
                Value::Str(s) => crate::value::image_parts(s).filter(|p| !p.src.is_empty()),
                _ => None,
            } {
                picture_html(sheet, r, c, &p)
            } else {
                html_escape(&wb.display(si, r, c)).replace('\n', "<br>")
            };
            out.push_str(&format!("<td{span} style=\"{css}\">{text}</td>"));
        }
        out.push_str("</tr>");
    }
    out.push_str("</table>");
    if let Some(d) = drawn {
        out.push_str(&format!("<div class=\"sp-cells\" style=\"position:absolute;left:{}px;top:{HEAD_H}px\">{d}</div>", if rtl { 0.0 } else { HEAD_W }));
    }
    (out, w, h)
}

/// A picture in a cell, as the screen shows it: fitted, stretched, in its own or a given size.
fn picture_html(sheet: &Sheet, r: u32, c: u32, p: &crate::value::ImageParts) -> String {
    let m = sheet.merge_at(r, c).unwrap_or(Rect::new(r, c, r, c));
    let w: f64 = (m.c1..=m.c2).filter(|c| !sheet.hidden_cols.contains(c)).map(|c| sheet.col_width(c)).sum();
    let h: f64 = (m.r1..=m.r2).filter(|r| !sheet.hidden_rows.contains(r)).map(|r| sheet.row_height(r)).sum();
    let size = match p.sizing {
        1 => "width:100%;height:100%;object-fit:fill".to_string(),
        2 => "width:100%;height:100%;object-fit:none".to_string(),
        3 => format!("margin:auto;width:{};height:{}", p.width.map_or("auto".into(), |v| format!("{v}px")), p.height.map_or("auto".into(), |v| format!("{v}px"))),
        _ => "width:100%;height:100%;object-fit:contain".to_string(),
    };
    format!("<span style=\"display:flex;align-items:center;width:{:.1}px;height:{:.1}px;overflow:hidden;margin:0 auto\"><img src=\"{}\" alt=\"{}\" style=\"{size}\"></span>", (w - 10.0).max(1.0), (h - 3.0).max(1.0), html_escape(&p.src), html_escape(&p.alt))
}

/// The text of a print area or title reference for a defined name (`Sheet1!$A$1:$D$20`).
pub fn area_ref(sheet: &str, r: &Rect) -> String {
    format!("{}${}${}:${}${}", crate::formula::print_sheet_prefix(sheet), col_name(r.c1), r.r1 + 1, col_name(r.c2), r.r2 + 1)
}

/// `Sheet1!$1:$2,Sheet1!$A:$B` for the print titles.
pub fn titles_ref(sheet: &str, ps: &PageSetup) -> Option<String> {
    let p = crate::formula::print_sheet_prefix(sheet);
    let mut parts = Vec::new();
    if let Some((a, b)) = ps.title_cols {
        parts.push(format!("{p}${}:${}", col_name(a), col_name(b)));
    }
    if let Some((a, b)) = ps.title_rows {
        parts.push(format!("{p}${}:${}", a + 1, b + 1));
    }
    (!parts.is_empty()).then(|| parts.join(","))
}

/// Reads a print-area or print-titles name back into the page setup of the sheets it names.
pub fn apply_name(wb_sheets: &mut [std::sync::Arc<Sheet>], local: Option<usize>, name: &str, refers: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    if !lower.ends_with("print_area") && !lower.ends_with("print_titles") {
        return false;
    }
    for part in split_top(refers) {
        let part = part.trim().trim_start_matches('=');
        let sheet_name = part.rsplit_once('!').map(|(s, _)| s.trim_matches('\'').replace("''", "'"));
        let si = match &sheet_name {
            Some(n) => wb_sheets.iter().position(|s| s.name == *n),
            None => local,
        };
        let Some(si) = si.or(local) else { continue };
        apply_name_to(std::sync::Arc::make_mut(&mut wb_sheets[si]), name, part);
    }
    true
}

/// Reads a print-area or print-titles reference list into one sheet's page setup (sheet prefixes ignored).
pub fn apply_name_to(sheet: &mut Sheet, name: &str, refers: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    let area = lower.ends_with("print_area");
    if !area && !lower.ends_with("print_titles") {
        return false;
    }
    for part in split_top(refers) {
        let part = part.trim().trim_start_matches('=');
        let range = part.rsplit_once('!').map(|(_, r)| r).unwrap_or(part).replace('$', "");
        if area {
            if let Some(r) = Rect::parse(&range) {
                sheet.page.print_area.push(r);
            }
        } else if let Some((a, b)) = range.split_once(':') {
            if let (Ok(x), Ok(y)) = (a.parse::<u32>(), b.parse::<u32>()) {
                sheet.page.title_rows = Some((x.saturating_sub(1), y.saturating_sub(1)));
            } else if let (Some(x), Some(y)) = (crate::addr::col_index(a), crate::addr::col_index(b)) {
                sheet.page.title_cols = Some((x, y));
            } else if let Some(r) = Rect::parse(&range) {
                // A3:IV4 (whole rows) or A1:B65536 (whole columns) as older files write them.
                if r.c1 == 0 && r.c2 >= 255 {
                    sheet.page.title_rows = Some((r.r1, r.r2));
                } else if r.r1 == 0 && r.r2 >= 65535 {
                    sheet.page.title_cols = Some((r.c1, r.c2));
                }
            }
        }
    }
    true
}

/// Splits `a,b` at the top level (commas inside quotes stay).
fn split_top(s: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut quoted = false;
    for ch in s.chars() {
        match ch {
            '\'' => {
                quoted = !quoted;
                cur.push(ch);
            }
            ',' if !quoted => out.push(std::mem::take(&mut cur)),
            _ => cur.push(ch),
        }
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

// ───────────────────────── editing

/// The ops this module handles (`sheet.apply`).
pub const OPS: &[&str] = &["pageSetup", "printArea", "printTitles", "pageBreak", "showFormulas", "ignoreError"];

/// Applies a page-layout or auditing op to a sheet.
/// - `pageSetup { setup }`: the fields given replace those of the page setup (header/footer and margins too).
/// - `printArea { mode: set|add|clear, ranges }`.
/// - `printTitles { rows: [r1, r2] | null, cols: [c1, c2] | null }`.
/// - `pageBreak { mode: insert|remove|reset|move, r?, c?, to? }`: insert at the cell (rows above it, columns left of it),
///   remove the breaks at its row / column, reset all, or move one break (`axis`, `from`, `to`).
/// - `showFormulas { on }`, `ignoreError { r, c, kind, ignore }`.
pub fn apply_op(sheet: &mut Sheet, kind: &str, op: &serde_json::Value) -> Result<(), String> {
    let num = |k: &str| op.get(k).and_then(|v| v.as_f64()).map(|v| v.max(0.0) as u32);
    let text = |k: &str| op.get(k).and_then(|v| v.as_str()).unwrap_or("");
    let pg = &mut sheet.page;
    match kind {
        "pageSetup" => {
            let patch = op.get("setup").ok_or("invalid: setup missing")?;
            let mut cur = serde_json::to_value(&*pg).map_err(|e| e.to_string())?;
            merge(&mut cur, patch);
            let mut next: PageSetup = serde_json::from_value(cur).map_err(|e| format!("invalid: {e}"))?;
            next.scale = next.scale.clamp(10, 400);
            next.fit_width = next.fit_width.min(32767);
            next.fit_height = next.fit_height.min(32767);
            if !["downThenOver", "overThenDown"].contains(&next.page_order.as_str()) {
                return Err("invalid: page order".into());
            }
            for m in [next.margins.left, next.margins.right, next.margins.top, next.margins.bottom, next.margins.header, next.margins.footer] {
                if !(0.0..=20.0).contains(&m) {
                    return Err("invalid: margin".into());
                }
            }
            *pg = next;
        }
        "printArea" => {
            let list: Vec<Rect> = match op.get("ranges").or_else(|| op.get("range")) {
                Some(serde_json::Value::Array(a)) => a.iter().filter_map(crate::addr::rect_from_json).collect(),
                Some(v) => crate::addr::rect_from_json(v).into_iter().collect(),
                None => vec![],
            };
            match text("mode") {
                "clear" => pg.print_area.clear(),
                "add" => pg.print_area.extend(list),
                _ => {
                    if list.is_empty() {
                        return Err("invalid: no range".into());
                    }
                    pg.print_area = list;
                }
            }
        }
        "printTitles" => {
            let pair = |k: &str| -> Option<(u32, u32)> {
                let a = op.get(k)?.as_array()?;
                let (x, y) = (a.first()?.as_u64()? as u32, a.get(1)?.as_u64()? as u32);
                Some((x.min(y), x.max(y)))
            };
            pg.title_rows = pair("rows");
            pg.title_cols = pair("cols");
        }
        "pageBreak" => match text("mode") {
            "reset" => {
                pg.row_breaks.clear();
                pg.col_breaks.clear();
            }
            "remove" => {
                let (r, c) = (num("r"), num("c"));
                if let Some(r) = r {
                    pg.row_breaks.retain(|&b| b != r);
                }
                if let Some(c) = c {
                    pg.col_breaks.retain(|&b| b != c);
                }
            }
            "move" => {
                let (from, to) = (num("from").ok_or("invalid: from")?, num("to").ok_or("invalid: to")?);
                let list = if text("axis") == "cols" { &mut pg.col_breaks } else { &mut pg.row_breaks };
                list.retain(|&b| b != from);
                if to > 0 && !list.contains(&to) {
                    list.push(to);
                }
                list.sort_unstable();
            }
            _ => {
                let (r, c) = (num("r").unwrap_or(0), num("c").unwrap_or(0));
                if r == 0 && c == 0 {
                    return Err("invalid: a break needs a cell below the first row or right of the first column".into());
                }
                if r > 0 && !pg.row_breaks.contains(&r) {
                    pg.row_breaks.push(r);
                    pg.row_breaks.sort_unstable();
                }
                if c > 0 && !pg.col_breaks.contains(&c) {
                    pg.col_breaks.push(c);
                    pg.col_breaks.sort_unstable();
                }
            }
        },
        "showFormulas" => sheet.show_formulas = op.get("on").and_then(|v| v.as_bool()).unwrap_or(!sheet.show_formulas),
        "ignoreError" => {
            let (r, c) = (num("r").ok_or("invalid: r")?, num("c").ok_or("invalid: c")?);
            let kind = text("kind").to_string();
            let ignore = op.get("ignore").and_then(|v| v.as_bool()).unwrap_or(true);
            sheet.ignored_errors.retain(|x| !(x.r == r && x.c == c && (x.kind == kind || kind.is_empty())));
            if ignore && !kind.is_empty() {
                sheet.ignored_errors.push(crate::audit::IgnoredError { r, c, kind });
            }
        }
        other => return Err(format!("unknown op: {other}")),
    }
    Ok(())
}

fn merge(a: &mut serde_json::Value, b: &serde_json::Value) {
    match (a, b) {
        (serde_json::Value::Object(x), serde_json::Value::Object(y)) => {
            for (k, v) in y {
                match x.get_mut(k) {
                    Some(cur) if cur.is_object() && v.is_object() => merge(cur, v),
                    _ => {
                        x.insert(k.clone(), v.clone());
                    }
                }
            }
        }
        (a, b) => *a = b.clone(),
    }
}

/// Moves the print area, titles and breaks with inserted / deleted rows and columns.
/// `map` moves a rectangle (None when it was deleted).
pub fn shift(sheet: &mut Sheet, map: &dyn Fn(Rect) -> Option<Rect>) {
    let pg = &mut sheet.page;
    pg.print_area = pg.print_area.iter().filter_map(|r| map(*r)).collect();
    pg.title_rows = pg.title_rows.and_then(|(a, b)| map(Rect::new(a, 0, b, 0)).map(|x| (x.r1, x.r2)));
    pg.title_cols = pg.title_cols.and_then(|(a, b)| map(Rect::new(0, a, 0, b)).map(|x| (x.c1, x.c2)));
    pg.row_breaks = pg.row_breaks.iter().filter_map(|&b| map(Rect::new(b, 0, b, 0)).map(|x| x.r1)).filter(|&b| b > 0).collect();
    pg.col_breaks = pg.col_breaks.iter().filter_map(|&b| map(Rect::new(0, b, 0, b)).map(|x| x.c1)).filter(|&b| b > 0).collect();
    pg.row_breaks.dedup();
    pg.col_breaks.dedup();
    sheet.ignored_errors.retain_mut(|x| match map(Rect::new(x.r, x.c, x.r, x.c)) {
        Some(n) => {
            x.r = n.r1;
            x.c = n.c1;
            true
        }
        None => false,
    });
}

/// `sheet.pageLayout`: the pages of a sheet for the page break preview and page layout view.
pub fn layout_json(sheet: &Sheet, selection: Option<Rect>) -> serde_json::Value {
    let l = match selection {
        Some(r) => {
            let mut copy = sheet.clone();
            copy.page.print_area = vec![r];
            layout(&copy)
        }
        None => layout(sheet),
    };
    let pages: Vec<serde_json::Value> = l.pages.iter().map(|p| serde_json::json!({ "r1": p.r1, "r2": p.r2, "c1": p.c1, "c2": p.c2, "blocks": blocks_of(sheet, p, &sheet.page) })).collect();
    let (w, h) = sheet.page.paper_mm();
    serde_json::json!({
        "pages": pages, "areas": l.areas, "autoRowBreaks": l.auto_row_breaks, "autoColBreaks": l.auto_col_breaks,
        "rowBreaks": sheet.page.row_breaks, "colBreaks": sheet.page.col_breaks, "scale": l.scale,
        "paper": { "width": w, "height": h }, "setup": sheet.page,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sheet() -> Sheet {
        let mut s = Sheet::new("S");
        for r in 0..200 {
            for c in 0..20 {
                s.cell_mut(r, c).input = format!("{r}");
                s.cell_mut(r, c).value = Value::Num(r as f64);
            }
        }
        s
    }

    #[test]
    fn pages_follow_paper_breaks_and_order() {
        let mut s = sheet();
        let a = layout(&s);
        // A4 portrait: about 22 px rows → ~40 rows a page, 72 px columns → 8 a page.
        assert!(a.pages.len() >= 10, "{}", a.pages.len());
        assert_eq!((a.pages[0].r1, a.pages[0].c1), (0, 0));
        assert_eq!(a.pages[1].c1, 0, "down, then over");
        s.page.page_order = "overThenDown".into();
        let b = layout(&s);
        assert_eq!(b.pages[1].r1, 0);
        s.page.row_breaks = vec![10];
        let c = layout(&s);
        assert_eq!(c.pages[0].r2, 9);
        assert!(!c.auto_row_breaks.contains(&10));
        s.page.fit = true;
        s.page.fit_width = 1;
        s.page.fit_height = 0;
        s.page.row_breaks.clear();
        let d = layout(&s);
        assert!(d.pages.iter().all(|p| p.c1 == 0 && p.c2 == 19), "one page wide");
        assert!(d.scale < 1.0);
        s.page.print_area = vec![Rect::new(5, 2, 9, 3)];
        s.page.fit = false;
        let e = layout(&s);
        assert_eq!(e.pages, vec![Page { r1: 5, r2: 9, c1: 2, c2: 3 }]);
    }

    #[test]
    fn header_codes() {
        let cx = HfContext { page: 3, pages: 9, sheet: "Data", file: "book.xlsx", date: "2026-12-18", time: "10:00" };
        let s = hf_sections("&LLeft &A&C&BPage &P of &N&B&R&F &D &&", &cx, [None; 3]);
        assert_eq!(s[0], "Left Data");
        assert_eq!(s[1], "<b>Page 3 of 9</b>");
        assert_eq!(s[2], "book.xlsx 2026-12-18 &amp;");
        let s = hf_sections("&\"Sans,Bold\"&14Title &P+1", &cx, [None; 3]);
        assert_eq!(s[1], "<span style=\"font-family:'Sans';font-size:14pt;\"><b>Title 4</b></span>");
    }

    #[test]
    fn html_has_a_section_per_page_and_titles() {
        let mut wb = Workbook::new("en");
        wb.doc.sheets[0] = std::sync::Arc::new(sheet());
        let s = wb.doc.sheet_mut(0);
        s.page.title_rows = Some((0, 0));
        s.page.header_footer.odd_footer = "&CPage &P".into();
        let html = print_html(&wb, &[0], "b.xlsx", None, &[], &[]);
        let n = layout(&wb.doc.sheets[0]).pages.len();
        assert_eq!(html.matches("<section").count(), n);
        assert!(html.contains("Page 2"));
        let sel = print_html(&wb, &[], "b.xlsx", Some((0, Rect::new(3, 0, 4, 1))), &[], &[]);
        assert_eq!(sel.matches("<section").count(), 1);
    }

    #[test]
    fn a_sheet_from_the_right_prints_from_the_right() {
        let mut wb = Workbook::new("en");
        wb.doc.sheets[0] = std::sync::Arc::new(sheet());
        let plain = print_html(&wb, &[0], "b.xlsx", None, &[], &[]);
        wb.doc.sheet_mut(0).misc.view.rtl = true;
        let html = print_html(&wb, &[0], "b.xlsx", None, &[], &[]);
        assert!(!plain.contains("<table dir=\"rtl\">") && html.contains("<table dir=\"rtl\">"));
        assert_eq!(html.matches("<section").count(), plain.matches("<section").count());
    }

    #[test]
    fn names_back_into_setup() {
        let mut sheets = vec![std::sync::Arc::new(Sheet::new("My data"))];
        assert!(apply_name(&mut sheets, Some(0), "_xlnm.Print_Area", "'My data'!$A$1:$C$9"));
        assert!(apply_name(&mut sheets, Some(0), "_xlnm.Print_Titles", "'My data'!$A:$B,'My data'!$1:$2"));
        let p = &sheets[0].page;
        assert_eq!(p.print_area, vec![Rect::new(0, 0, 8, 2)]);
        assert_eq!((p.title_rows, p.title_cols), (Some((0, 1)), Some((0, 1))));
        assert_eq!(area_ref("My data", &Rect::new(0, 0, 8, 2)), "'My data'!$A$1:$C$9");
        assert_eq!(titles_ref("S", p).unwrap(), "S!$A:$B,S!$1:$2");
    }
}
