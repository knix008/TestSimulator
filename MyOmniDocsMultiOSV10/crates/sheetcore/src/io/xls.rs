//! Legacy binary workbooks (BIFF8 .xls): values, formulas and merges through calamine.

use super::{input_for_value, Loaded};
use crate::addr::Rect;
use crate::model::{Cell, Doc, Props, Sheet, Style, Styles};
use crate::value::{ErrKind, Value};
use calamine::{Data, Reader, SheetVisible, Xls};
use std::io::Cursor;
use std::sync::Arc;

pub fn read(bytes: &[u8]) -> Result<Loaded, String> {
    let mut book: Xls<_> = Xls::new(Cursor::new(bytes.to_vec())).map_err(|e| format!("not a readable xls file: {e}"))?;
    let epoch_shift = if book.has_1904_epoch() { 1462.0 } else { 0.0 };
    let mut styles = Styles::default();
    let date_style = styles.add(Style { num_fmt: Some("yyyy-mm-dd".into()), ..Default::default() });
    let datetime_style = styles.add(Style { num_fmt: Some("yyyy-mm-dd hh:mm".into()), ..Default::default() });
    let time_style = styles.add(Style { num_fmt: Some("h:mm:ss".into()), ..Default::default() });
    let metas: Vec<(String, bool)> =
        book.sheets_metadata().iter().map(|s| (s.name.clone(), !matches!(s.visible, SheetVisible::Visible))).collect();
    let mut sheets = Vec::new();
    for (name, hidden) in metas {
        let mut sheet = Sheet::new(&name);
        sheet.hidden = hidden;
        if let Ok(range) = book.worksheet_range(&name) {
            let (r0, c0) = range.start().unwrap_or((0, 0));
            for (dr, dc, data) in range.used_cells() {
                let (r, c) = (r0 + dr as u32, c0 + dc as u32);
                let (value, style) = match data {
                    Data::Int(i) => (Value::Num(*i as f64), 0),
                    Data::Float(f) => (Value::Num(*f), 0),
                    Data::String(s) => (Value::Str(s.clone()), 0),
                    Data::Bool(b) => (Value::Bool(*b), 0),
                    Data::Error(e) => (Value::Err(ErrKind::parse(&e.to_string()).unwrap_or(ErrKind::Value)), 0),
                    Data::DateTime(dt) => {
                        let v = dt.as_f64() + epoch_shift;
                        let style = if dt.is_duration() || v < 1.0 {
                            time_style
                        } else if v.fract() != 0.0 {
                            datetime_style
                        } else {
                            date_style
                        };
                        (Value::Num(v), style)
                    }
                    Data::DateTimeIso(s) | Data::DurationIso(s) => (Value::Str(s.clone()), 0),
                    Data::Empty => continue,
                };
                let input = input_for_value(&value, styles.num_fmt(style));
                sheet.cells.insert((r, c), Cell { input, value, style, ..Default::default() });
            }
        }
        if let Ok(formulas) = book.worksheet_formula(&name) {
            let (r0, c0) = formulas.start().unwrap_or((0, 0));
            for (dr, dc, text) in formulas.used_cells() {
                let text = text.trim().trim_start_matches('=');
                if text.is_empty() {
                    continue;
                }
                let Ok(expr) = crate::formula::parse(text) else { continue };
                let cell = sheet.cells.entry((r0 + dr as u32, c0 + dc as u32)).or_default();
                cell.input = format!("={}", crate::formula::print(&expr));
                cell.formula = Some(Arc::new(expr));
            }
        }
        if let Ok(merges) = book.merge_cells_by_sheet_name(&name) {
            for d in merges {
                sheet.merges.push(Rect::new(d.start.0, d.start.1, d.end.0, d.end.1));
            }
        }
        sheets.push(Arc::new(sheet));
    }
    if sheets.is_empty() {
        sheets.push(Arc::new(Sheet::new("Sheet1")));
    }
    Ok(Loaded { doc: Doc { sheets, names: vec![], props: Props::default(), active: 0, protection: None }, styles })
}

#[cfg(test)]
mod tests {
    #[test]
    fn garbage_is_an_error() {
        assert!(super::read(b"not a workbook at all").is_err());
        assert!(super::read(&[0xD0, 0xCF, 0x11, 0xE0, 0, 0, 0, 0]).is_err());
    }

    #[test]
    fn empty_is_an_error() {
        assert!(super::read(&[]).is_err());
    }
}
