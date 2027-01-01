//! Pivot tables over data that is not in the workbook (a database, another file, several ranges): the records their
//! cache keeps go on a hidden sheet, so that the tables can be worked out again.

use crate::addr::{Rect, MAX_COLS, MAX_ROWS};
use crate::model::{Cell, Doc, Pivot, Sheet, Style, Styles};
use crate::value::Value;
use std::sync::Arc;

/// What a cache keeps: a column for every field of the data.
#[derive(Debug, Default, PartialEq)]
pub(crate) struct Records {
    pub names: Vec<String>,
    pub dates: Vec<bool>,
    pub rows: Vec<Vec<Value>>,
}

impl Records {
    /// Puts them on a hidden sheet of their own after the others; returns its cells as a pivot table names them.
    pub fn place(self, doc: &mut Doc, styles: &mut Styles) -> Option<String> {
        if self.names.is_empty() || self.rows.is_empty() || self.names.len() > MAX_COLS as usize || self.rows.len() >= MAX_ROWS as usize {
            return None;
        }
        let name = (1..).map(|n| if n == 1 { "PivotData".to_string() } else { format!("PivotData{n}") }).find(|n| doc.sheet_index(n).is_none())?;
        let mut s = Sheet::new(&name);
        s.hidden = true;
        let day = styles.add(Style { num_fmt: Some("yyyy-mm-dd".into()), ..Default::default() });
        let all = Rect::new(0, 0, self.rows.len() as u32, self.names.len() as u32 - 1);
        let mut put = |r: usize, c: usize, value: Value, style: u32| {
            if value != Value::Empty {
                s.cells.insert((r as u32, c as u32), Cell { input: crate::moreops::input_of(&value), value, style, ..Default::default() });
            }
        };
        for (c, n) in self.names.into_iter().enumerate() {
            put(0, c, Value::Str(n), 0);
        }
        for (r, row) in self.rows.into_iter().enumerate() {
            for (c, v) in row.into_iter().enumerate().take(all.cols() as usize) {
                let style = if self.dates.get(c) == Some(&true) && matches!(v, Value::Num(_)) { day } else { 0 };
                put(r + 1, c, v, style);
            }
        }
        doc.sheets.push(Arc::new(s));
        Some(format!("{name}!{}", all.a1()))
    }
}

/// Whether the workbook lacks the cells a pivot table names as its source.
pub(crate) fn missing(doc: &Doc, home: usize, source: &str) -> bool {
    match source.rsplit_once('!') {
        // A range whose headings are wrong is there all the same: it can be put right.
        Some((sheet, _)) => doc.sheet_index(&sheet.trim_matches('\'').replace("''", "'")).is_none(),
        None => source.is_empty() || crate::pivot::data::Data::new(doc, home, &Pivot { source: source.to_string(), ..Default::default() }).is_err(),
    }
}
