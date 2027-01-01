//! Structured references to formatted tables: `Table1[Sales]`, `[@Sales]`, `Table1[[#Headers],[Region]]`,
//! `Table1[[#All],[A]:[C]]`, `Table1[#Totals]`. A reference is bound to a plain range (`bound`) by the workbook
//! whenever tables or the formula change; evaluation and dependencies use the bound range.

use super::RefExpr;

/// Which rows of the table a reference covers.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TableArea {
    Data,
    All,
    Headers,
    Totals,
    ThisRow,
    HeadersData,
    DataTotals,
}

#[derive(Debug, Clone, PartialEq)]
pub struct TableRef {
    /// The table's name as written; `None` inside a table (`[@Sales]`).
    pub table: Option<String>,
    pub area: TableArea,
    /// The first and last column (by header text); none = every column.
    pub col1: Option<String>,
    pub col2: Option<String>,
    /// The range this resolves to now (set by binding; `None` = `#REF!`).
    pub bound: Option<RefExpr>,
    /// The table it resolved to (set by binding).
    pub resolved: Option<String>,
}

fn special(item: &str) -> Option<TableArea> {
    match item.trim().to_ascii_lowercase().as_str() {
        "#all" => Some(TableArea::All),
        "#data" => Some(TableArea::Data),
        "#headers" => Some(TableArea::Headers),
        "#totals" => Some(TableArea::Totals),
        "#this row" => Some(TableArea::ThisRow),
        _ => None,
    }
}

/// A column name with the `'` escapes removed.
fn unescape(s: &str) -> String {
    let mut out = String::new();
    let mut it = s.chars();
    while let Some(c) = it.next() {
        if c == '\'' {
            if let Some(n) = it.next() {
                out.push(n);
            }
        } else {
            out.push(c);
        }
    }
    out
}

fn escape(s: &str) -> String {
    let mut out = String::new();
    for c in s.chars() {
        if matches!(c, '[' | ']' | '#' | '\'' | '@') {
            out.push('\'');
        }
        out.push(c);
    }
    out
}

/// The `[…]` items at the top level of `inner`: (text inside the brackets, followed by ':').
fn items(inner: &str) -> Option<Vec<(String, bool)>> {
    let chars: Vec<char> = inner.chars().collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        match chars[i] {
            ' ' | ',' => i += 1,
            '[' => {
                let mut j = i + 1;
                let mut s = String::new();
                while j < chars.len() && chars[j] != ']' {
                    if chars[j] == '\'' && j + 1 < chars.len() {
                        s.push('\'');
                        s.push(chars[j + 1]);
                        j += 2;
                        continue;
                    }
                    s.push(chars[j]);
                    j += 1;
                }
                if j >= chars.len() {
                    return None;
                }
                j += 1;
                while j < chars.len() && chars[j] == ' ' {
                    j += 1;
                }
                let colon = chars.get(j) == Some(&':');
                if colon {
                    j += 1;
                }
                out.push((s, colon));
                i = j;
            }
            _ => return None,
        }
    }
    Some(out)
}

/// Parses the text between the outer brackets of `Table[…]`.
pub fn parse_spec(table: Option<String>, inner: &str) -> Result<TableRef, String> {
    let mut r = TableRef { table, area: TableArea::Data, col1: None, col2: None, bound: None, resolved: None };
    let t = inner.trim();
    let (this_row, t) = match t.strip_prefix('@') {
        Some(rest) => (true, rest.trim()),
        None => (false, t),
    };
    if this_row {
        r.area = TableArea::ThisRow;
    }
    if t.is_empty() {
        return Ok(r);
    }
    if !t.starts_with('[') {
        // A single column name or a special item.
        match special(t) {
            Some(a) if !this_row => r.area = a,
            Some(_) => return Err("bad structured reference".into()),
            None => r.col1 = Some(unescape(t)),
        }
        return Ok(r);
    }
    let list = items(t).ok_or("bad structured reference")?;
    let mut areas = Vec::new();
    let mut cols: Vec<String> = Vec::new();
    let mut k = 0;
    while k < list.len() {
        let (s, colon) = &list[k];
        if let Some(a) = special(s) {
            areas.push(a);
        } else {
            cols.push(unescape(s));
            if *colon {
                let (s2, _) = list.get(k + 1).ok_or("bad column range")?;
                cols.push(unescape(s2));
                k += 1;
            }
        }
        k += 1;
    }
    if cols.len() > 2 {
        return Err("bad structured reference".into());
    }
    r.col1 = cols.first().cloned();
    r.col2 = cols.get(1).cloned().filter(|c| Some(c) != r.col1.as_ref());
    if !this_row {
        r.area = match areas.as_slice() {
            [] => TableArea::Data,
            [a] => *a,
            [TableArea::Headers, TableArea::Data] | [TableArea::Data, TableArea::Headers] => TableArea::HeadersData,
            [TableArea::Data, TableArea::Totals] | [TableArea::Totals, TableArea::Data] => TableArea::DataTotals,
            _ => return Err("bad structured reference".into()),
        };
    }
    Ok(r)
}

fn simple(name: &str) -> bool {
    !name.is_empty() && name.chars().all(|c| c.is_alphanumeric() || c == '_' || c == '.') && !name.starts_with(' ')
}

/// The reference as text. `file`: the form files store (`[#This Row]`, the table name always written).
pub fn print_table_ref(r: &TableRef, file: bool) -> String {
    let mut out = String::new();
    let name = r.table.clone().or_else(|| if file { r.resolved.clone() } else { None });
    if let Some(n) = &name {
        out.push_str(n);
    }
    let cols = match (&r.col1, &r.col2) {
        (Some(a), Some(b)) => Some(format!("[{}]:[{}]", escape(a), escape(b))),
        (Some(a), None) => Some(format!("[{}]", escape(a))),
        _ => None,
    };
    let single = r.col2.is_none() && r.col1.as_deref().is_some_and(simple);
    let area = match r.area {
        TableArea::Data => None,
        TableArea::All => Some("[#All]"),
        TableArea::Headers => Some("[#Headers]"),
        TableArea::Totals => Some("[#Totals]"),
        TableArea::ThisRow => Some("[#This Row]"),
        TableArea::HeadersData => Some("[#Headers],[#Data]"),
        TableArea::DataTotals => Some("[#Data],[#Totals]"),
    };
    if r.area == TableArea::ThisRow && !file {
        out.push_str("[@");
        match (&cols, single) {
            (Some(_), true) => out.push_str(&escape(r.col1.as_deref().unwrap_or_default())),
            (Some(c), false) => out.push_str(c),
            (None, _) => {}
        }
        out.push(']');
        return out;
    }
    match (area, cols) {
        (None, None) => out.push_str("[]"),
        (None, Some(c)) => {
            if single {
                out.push('[');
                out.push_str(&escape(r.col1.as_deref().unwrap_or_default()));
                out.push(']');
            } else {
                out.push('[');
                out.push_str(&c);
                out.push(']');
            }
        }
        (Some(a), None) => {
            if a.contains(',') {
                out.push('[');
                out.push_str(a);
                out.push(']');
            } else {
                out.push_str(a);
            }
        }
        (Some(a), Some(c)) => {
            out.push('[');
            out.push_str(a);
            out.push(',');
            out.push_str(&c);
            out.push(']');
        }
    }
    out
}
