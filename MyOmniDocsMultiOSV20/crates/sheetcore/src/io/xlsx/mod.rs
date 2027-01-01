//! xlsx (the OOXML spreadsheet format): reading and writing.

mod chartfonts;
mod chartx;
mod charttemplate;
mod cellpics;
mod devext;
mod drawing;
mod features;
mod filters;
mod objects;
mod mashup;
pub(crate) mod rules;
mod pivot_read;
mod pivot_write;
mod read;
mod revisions;
mod tables;
mod views;
mod write;

#[cfg(test)]
mod tests;

pub use read::read;
pub(crate) use charttemplate::{read as read_chart_template, write as write_chart_template};
pub(crate) use pivot_write::{date_text, plan as pivot_plan, own_json as pivot_own_json, sign as pivot_sign};
pub use write::write;
pub(crate) use write::file_names;

use crate::addr::Rect;
use crate::model::{Chart, Sheet};
use crate::value::Value;

pub(crate) const NS_MAIN: &str = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
pub(crate) const NS_R: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
pub(crate) const NS_PKG_REL: &str = "http://schemas.openxmlformats.org/package/2006/relationships";
pub(crate) const NS_A: &str = "http://schemas.openxmlformats.org/drawingml/2006/main";
pub(crate) const NS_C: &str = "http://schemas.openxmlformats.org/drawingml/2006/chart";
pub(crate) const NS_XDR: &str = "http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing";
pub(crate) const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";

/// Built-in number format ids.
pub(crate) fn builtin_format(id: u32) -> Option<&'static str> {
    Some(match id {
        0 => "General",
        1 => "0",
        2 => "0.00",
        3 => "#,##0",
        4 => "#,##0.00",
        5 => "$#,##0_);($#,##0)",
        6 => "$#,##0_);[Red]($#,##0)",
        7 => "$#,##0.00_);($#,##0.00)",
        8 => "$#,##0.00_);[Red]($#,##0.00)",
        9 => "0%",
        10 => "0.00%",
        11 => "0.00E+00",
        12 => "# ?/?",
        13 => "# ??/??",
        14 => "m/d/yyyy",
        15 => "d-mmm-yy",
        16 => "d-mmm",
        17 => "mmm-yy",
        18 => "h:mm AM/PM",
        19 => "h:mm:ss AM/PM",
        20 => "h:mm",
        21 => "h:mm:ss",
        22 => "m/d/yyyy h:mm",
        37 => "#,##0 ;(#,##0)",
        38 => "#,##0 ;[Red](#,##0)",
        39 => "#,##0.00;(#,##0.00)",
        40 => "#,##0.00;[Red](#,##0.00)",
        41 => "_(* #,##0_);_(* (#,##0);_(* \"-\"_);_(@_)",
        42 => "_($* #,##0_);_($* (#,##0);_($* \"-\"_);_(@_)",
        43 => "_(* #,##0.00_);_(* (#,##0.00);_(* \"-\"??_);_(@_)",
        44 => "_($* #,##0.00_);_($* (#,##0.00);_($* \"-\"??_);_(@_)",
        45 => "mm:ss",
        46 => "[h]:mm:ss",
        47 => "mm:ss.0",
        48 => "##0.0E+0",
        49 => "@",
        _ => return None,
    })
}

/// Built-in ids reused when writing (only those every locale shows the same way).
pub(crate) fn builtin_id(code: &str) -> Option<u32> {
    [0u32, 1, 2, 3, 4, 9, 10, 11, 12, 13, 20, 21, 45, 46, 48, 49]
        .into_iter()
        .find(|&id| builtin_format(id) == Some(code))
}

/// The legacy 64-colour palette.
pub(crate) fn indexed_color(i: usize) -> Option<&'static str> {
    const BASE: [&str; 56] = [
        "000000", "FFFFFF", "FF0000", "00FF00", "0000FF", "FFFF00", "FF00FF", "00FFFF", "800000", "008000", "000080", "808000",
        "800080", "008080", "C0C0C0", "808080", "9999FF", "993366", "FFFFCC", "CCFFFF", "660066", "FF8080", "0066CC", "CCCCFF",
        "000080", "FF00FF", "FFFF00", "00FFFF", "800080", "800000", "008080", "0000FF", "00CCFF", "CCFFFF", "CCFFCC", "FFFF99",
        "99CCFF", "FF99CC", "CC99FF", "FFCC99", "3366FF", "33CCCC", "99CC00", "FFCC00", "FF9900", "FF6600", "666699", "969696",
        "003366", "339966", "003300", "333300", "993300", "993366", "333399", "333333",
    ];
    match i {
        0..=7 => Some(BASE[i]),
        8..=63 => Some(BASE[i - 8]),
        64 => Some("000000"),
        65 => Some("FFFFFF"),
        _ => None,
    }
}

/// Default theme colours in theme-index order (lt1, dk1, lt2, dk2, accent1‥6, hlink, folHlink).
pub(crate) const DEFAULT_THEME: [&str; 12] =
    ["FFFFFF", "000000", "E7E6E6", "44546A", "4472C4", "ED7D31", "A5A5A5", "FFC000", "5B9BD5", "70AD47", "0563C1", "954F72"];

/// Applies a tint (-1‥1) to "rrggbb".
pub(crate) fn tint(hex: &str, t: f64) -> String {
    let Ok(n) = u32::from_str_radix(hex, 16) else { return hex.to_string() };
    let ch = |shift: u32| -> u8 {
        let c = ((n >> shift) & 0xFF) as f64;
        let v = if t < 0.0 { c * (1.0 + t) } else { c + (255.0 - c) * t };
        v.round().clamp(0.0, 255.0) as u8
    };
    format!("{:02x}{:02x}{:02x}", ch(16), ch(8), ch(0))
}

/// Column width in characters → px.
pub(crate) fn width_px(chars: f64) -> f64 {
    (chars * 7.0 + 5.0).round()
}

pub(crate) fn width_chars(px: f64) -> f64 {
    (((px - 5.0) / 7.0).max(0.0) * 10000.0).round() / 10000.0
}

pub(crate) fn pt_to_px(pt: f64) -> f64 {
    (pt * 4.0 / 3.0 * 100.0).round() / 100.0
}

pub(crate) fn px_to_pt(px: f64) -> f64 {
    (px * 0.75 * 100.0).round() / 100.0
}

pub(crate) const EMU_PER_PX: f64 = 9525.0;

/// Chart kind → (family, bar direction, grouping, markers).
pub(crate) fn chart_family(kind: &str) -> &'static str {
    match kind {
        "bar" | "barStacked" | "column" | "columnStacked" => "bar",
        "line" | "lineMarkers" => "line",
        "area" | "areaStacked" => "area",
        "pie" => "pie",
        "doughnut" => "doughnut",
        "scatter" => "scatter",
        "radar" => "radar",
        _ => "bar",
    }
}

/// One series of a chart: reference ranges and cached values.
#[derive(Debug, Clone, Default)]
pub(crate) struct Series {
    pub name: String,
    pub name_ref: Option<Rect>,
    pub cat_ref: Option<Rect>,
    pub cats: Vec<String>,
    /// Category values when numeric (scatter x values).
    pub cat_nums: Option<Vec<Option<f64>>>,
    pub val_ref: Rect,
    pub vals: Vec<Option<f64>>,
    /// The sheets the name, the categories and the values are on, when not the chart's own.
    pub homes: [Option<String>; 3],
    /// The values are written in the chart itself, not in cells.
    pub literal: bool,
}

impl Series {
    /// `'Sheet 1'!$A$1` of the name, the categories and the values; `own`: the chart's sheet.
    pub fn name_f(&self, own: &str) -> Option<String> {
        self.name_ref.as_ref().map(|r| abs_ref(self.homes[0].as_deref().unwrap_or(own), r))
    }
    pub fn cat_f(&self, own: &str) -> Option<String> {
        self.cat_ref.as_ref().map(|r| abs_ref(self.homes[1].as_deref().unwrap_or(own), r))
    }
    pub fn val_f(&self, own: &str) -> String {
        abs_ref(self.homes[2].as_deref().unwrap_or(own), &self.val_ref)
    }
}

fn cell_text(sheet: &Sheet, r: u32, c: u32, styles: &crate::model::Styles) -> String {
    match sheet.get(r, c) {
        Some(cell) => crate::numfmt::format(&cell.value, styles.num_fmt(cell.style)).text,
        None => String::new(),
    }
}

/// Series of a chart from its data range, which may be on another sheet of `book`.
pub(crate) fn chart_series(book: &[std::sync::Arc<Sheet>], sheet: &Sheet, chart: &Chart, styles: &crate::model::Styles) -> Vec<Series> {
    if let Some(own) = crate::chartx::own_series(book, sheet, chart, styles) {
        return own;
    }
    let Some((away, rect)) = crate::chartx::split_ref(&chart.data) else { return Vec::new() };
    let Some((sheet, home)) = crate::chartx::sheet_at(book, sheet, away) else { return Vec::new() };
    let headers = chart.headers;
    let rows = chart.series_in_rows;
    // Work in (major = series axis, minor = point axis) coordinates.
    let (n_series_axis, n_points_axis) = if rows { (rect.rows(), rect.cols()) } else { (rect.cols(), rect.rows()) };
    let at = |s: u32, p: u32| -> (u32, u32) {
        if rows {
            (rect.r1 + s, rect.c1 + p)
        } else {
            (rect.r1 + p, rect.c1 + s)
        }
    };
    let h = u32::from(headers && n_points_axis > 1);
    let has_cats = headers && n_series_axis > 1;
    let first_series = u32::from(has_cats);
    if n_points_axis <= h || n_series_axis <= first_series {
        return Vec::new();
    }
    let span = |s: u32| -> Rect {
        let (r1, c1) = at(s, h);
        let (r2, c2) = at(s, n_points_axis - 1);
        Rect::new(r1, c1, r2, c2)
    };
    let cat_ref = if has_cats { Some(span(0)) } else { None };
    let points: Vec<u32> = (h..n_points_axis).collect();
    let cats: Vec<String> = points
        .iter()
        .enumerate()
        .map(|(i, &p)| {
            if has_cats {
                let (r, c) = at(0, p);
                cell_text(sheet, r, c, styles)
            } else {
                (i + 1).to_string()
            }
        })
        .collect();
    let cat_nums = if has_cats {
        Some(
            points
                .iter()
                .map(|&p| {
                    let (r, c) = at(0, p);
                    sheet.value(r, c).as_num()
                })
                .collect(),
        )
    } else {
        None
    };
    (first_series..n_series_axis)
        .enumerate()
        .map(|(i, s)| {
            let (nr, nc) = at(s, 0);
            let (name, name_ref) = if h == 1 {
                (cell_text(sheet, nr, nc, styles), Some(Rect::cell(nr, nc)))
            } else {
                (format!("Series {}", i + 1), None)
            };
            let vals = points
                .iter()
                .map(|&p| {
                    let (r, c) = at(s, p);
                    match sheet.value(r, c) {
                        Value::Num(n) => Some(*n),
                        _ => None,
                    }
                })
                .collect();
            Series { name, name_ref, cat_ref, cats: cats.clone(), cat_nums: cat_nums.clone(), val_ref: span(s), vals, homes: [home.clone(), home.clone(), home.clone()], literal: false }
        })
        .collect()
}

/// `'Sheet 1'!$A$1:$B$2`.
pub(crate) fn abs_ref(sheet: &str, r: &Rect) -> String {
    let a = format!("${}${}", crate::addr::col_name(r.c1), r.r1 + 1);
    let b = format!("${}${}", crate::addr::col_name(r.c2), r.r2 + 1);
    let q = format!("'{}'", sheet.replace('\'', "''"));
    if a == b {
        format!("{q}!{a}")
    } else {
        format!("{q}!{a}:{b}")
    }
}

/// What the definition of a pivot table says by itself, without the extension of this program.
#[cfg(test)]
pub(crate) fn plain_pivot(wb: &crate::Workbook, si: usize, pi: usize) -> Option<crate::model::Pivot> {
    let (plan, caches) = pivot_write::plan(&wb.doc, &wb.styles, &|_, _| Vec::new());
    let t = plan.iter().find(|t| (t.sheet, t.index) == (si, pi))?;
    let c = &caches[t.cache - 1];
    let mut codes = std::collections::HashMap::new();
    let table = pivot_write::table_xml(c, &wb.doc.sheets[si].pivots[pi], t.cache, &t.name, false, &mut |f| {
        let id = 200 + codes.len() as u32;
        codes.insert(id, f.to_string());
        id
    });
    pivot_read::read_with(&table, &pivot_write::cache_parts(c, &wb.doc, t.cache).0, 1, &|id| codes.get(&id).cloned())
}
