//! External data: the text import wizard, ranges of another workbook and web page tables.

use crate::addr::Rect;
use crate::io;
use crate::util;
use crate::value::{num_json, Value};
use crate::workbook::Workbook;
use serde_json::{json, Value as Json};

/// Bytes → text in an encoding ("auto" guesses from the bytes).
pub fn decode(bytes: &[u8], encoding: &str) -> (String, String) {
    let label = encoding.trim().to_lowercase();
    if label.is_empty() || label == "auto" {
        let guess = if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) || std::str::from_utf8(bytes).is_ok() {
            "utf-8"
        } else if bytes.starts_with(&[0xFF, 0xFE]) {
            "utf-16le"
        } else if bytes.starts_with(&[0xFE, 0xFF]) {
            "utf-16be"
        } else {
            "euc-kr"
        };
        return (util::decode_text(bytes), guess.into());
    }
    match encoding_rs::Encoding::for_label(label.as_bytes()) {
        Some(enc) => {
            let (text, _, _) = enc.decode(bytes);
            (text.into_owned(), enc.name().to_lowercase())
        }
        None => (util::decode_text(bytes), "utf-8".into()),
    }
}

/// Splits delimited text: any of `delims` separates fields; `qualifier` quotes fields
/// (doubled inside); `merge` treats consecutive delimiters as one.
pub fn split_delimited(text: &str, delims: &[char], qualifier: Option<char>, merge: bool) -> Vec<Vec<String>> {
    let mut rows = Vec::new();
    let mut row: Vec<String> = Vec::new();
    let mut field = String::new();
    let mut quoted = false;
    let mut was_quoted = false;
    let mut chars = text.chars().peekable();
    let mut last_delim = false;
    while let Some(ch) = chars.next() {
        if quoted {
            if Some(ch) == qualifier {
                if chars.peek() == Some(&ch) {
                    field.push(ch);
                    chars.next();
                } else {
                    quoted = false;
                }
            } else {
                field.push(ch);
            }
            continue;
        }
        if Some(ch) == qualifier && field.is_empty() && !was_quoted {
            quoted = true;
            was_quoted = true;
            last_delim = false;
            continue;
        }
        if delims.contains(&ch) {
            if merge && last_delim {
                continue;
            }
            row.push(std::mem::take(&mut field));
            was_quoted = false;
            last_delim = true;
            continue;
        }
        if ch == '\r' || ch == '\n' {
            if ch == '\r' && chars.peek() == Some(&'\n') {
                chars.next();
            }
            row.push(std::mem::take(&mut field));
            rows.push(std::mem::take(&mut row));
            was_quoted = false;
            last_delim = false;
            continue;
        }
        last_delim = false;
        field.push(ch);
    }
    if !field.is_empty() || !row.is_empty() || was_quoted {
        row.push(field);
        rows.push(row);
    }
    rows
}

/// Splits fixed-width text at the column breaks (character positions).
pub fn split_fixed(text: &str, breaks: &[usize]) -> Vec<Vec<String>> {
    let mut b: Vec<usize> = breaks.iter().copied().filter(|x| *x > 0).collect();
    b.sort_unstable();
    b.dedup();
    text.lines()
        .map(|line| {
            let chars: Vec<char> = line.chars().collect();
            let mut out = Vec::new();
            let mut start = 0;
            for &e in b.iter().chain(std::iter::once(&usize::MAX)) {
                let end = e.min(chars.len());
                let s: String = if start < end { chars[start..end].iter().collect() } else { String::new() };
                out.push(s.trim().to_string());
                start = end;
                if end >= chars.len() && e == usize::MAX {
                    break;
                }
            }
            out
        })
        .collect()
}

/// A field as the input typed into a cell for a column type:
/// general | text | skip | date:YMD | date:DMY | date:MDY.
fn typed(field: &str, kind: &str) -> Option<String> {
    let f = field.trim_end_matches('\r');
    match kind {
        "skip" => None,
        "text" => {
            let looks_typed = !f.is_empty() && (crate::numfmt::parse_number_text(f, 2026).is_some() || f.starts_with('=') || f.eq_ignore_ascii_case("true") || f.eq_ignore_ascii_case("false"));
            Some(if looks_typed { format!("'{f}") } else { f.to_string() })
        }
        k if k.starts_with("date:") => {
            let order = &k[5..];
            let parts: Vec<&str> = f.split(|c: char| !c.is_ascii_digit()).filter(|p| !p.is_empty()).collect();
            if parts.len() < 3 {
                return Some(f.to_string());
            }
            let (y, m, d) = match order {
                "DMY" => (parts[2], parts[1], parts[0]),
                "MDY" => (parts[2], parts[0], parts[1]),
                _ => (parts[0], parts[1], parts[2]),
            };
            let y: i64 = y.parse().unwrap_or(0);
            let y = if y < 100 { 2000 + y } else { y };
            Some(format!("{y:04}-{:02}-{:02}", m.parse::<u32>().unwrap_or(1), d.parse::<u32>().unwrap_or(1)))
        }
        _ => Some(if f.starts_with('=') { format!("'{f}") } else { f.to_string() }),
    }
}

/// `sheet.parseText`: { data (base64), encoding, mode: delimited|fixed, delimiters ("\t,;
/// " and others), qualifier, merge, breaks [..], startRow (1-based), types [..], limit }
/// → { rows, columns, encoding, total }.
pub fn parse_text(args: &Json) -> Result<Json, String> {
    let data = util::unb64(args.get("data").and_then(|v| v.as_str()).ok_or("missing data")?)?;
    let (text, enc) = decode(&data, args.get("encoding").and_then(|v| v.as_str()).unwrap_or("auto"));
    let text = text.trim_start_matches('\u{feff}');
    let mode = args.get("mode").and_then(|v| v.as_str()).unwrap_or("delimited");
    let rows = if mode == "fixed" {
        let breaks: Vec<usize> = args.get("breaks").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| x.as_u64()).map(|x| x as usize).collect()).unwrap_or_default();
        split_fixed(text, &breaks)
    } else {
        let mut delims: Vec<char> = args.get("delimiters").and_then(|v| v.as_str()).unwrap_or(",").chars().collect();
        if delims.is_empty() {
            delims.push(io::csv::sniff(text));
        }
        let qualifier = args.get("qualifier").and_then(|v| v.as_str()).and_then(|q| q.chars().next());
        let merge = args.get("merge").and_then(|v| v.as_bool()).unwrap_or(false);
        split_delimited(text, &delims, qualifier, merge)
    };
    let start = args.get("startRow").and_then(|v| v.as_u64()).unwrap_or(1).max(1) as usize - 1;
    let types: Vec<String> = args.get("types").and_then(|v| v.as_array()).map(|a| a.iter().map(|x| x.as_str().unwrap_or("general").to_string()).collect()).unwrap_or_default();
    let limit = args.get("limit").and_then(|v| v.as_u64()).map(|v| v as usize).unwrap_or(usize::MAX);
    let total = rows.len().saturating_sub(start);
    let columns = rows.iter().skip(start).map(|r| r.len()).max().unwrap_or(0);
    let out: Vec<Vec<String>> = rows
        .iter()
        .skip(start)
        .take(limit)
        .map(|r| r.iter().enumerate().filter_map(|(i, f)| typed(f, types.get(i).map(|s| s.as_str()).unwrap_or("general"))).collect())
        .collect();
    Ok(json!({ "rows": out, "columns": columns, "encoding": enc, "total": total }))
}

/// Opens another workbook's bytes (any format the app reads).
pub fn load(name: &str, data: &[u8]) -> Result<Workbook, String> {
    let ext = util::extension(name);
    let loaded = if data.starts_with(b"PK") {
        let z = util::ZipIn::open(data)?;
        if z.names().iter().any(|n| n.starts_with("xl/")) {
            io::xlsx::read(data)?
        } else if z.has("content.xml") {
            io::ods::read(data)?
        } else {
            return Err("not a spreadsheet file".into());
        }
    } else if data.starts_with(&[0xD0, 0xCF, 0x11, 0xE0]) {
        io::read_xls(data)?
    } else if ext == "json" || data.trim_ascii_start().starts_with(b"{") {
        let mut wb = crate::json::load(data, "en")?;
        wb.recalc_all();
        return Ok(wb);
    } else if ext == "html" || ext == "htm" {
        io::html::read(data)?
    } else {
        io::csv::read(data, if ext == "tsv" { Some('\t') } else { None })?
    };
    let mut wb = Workbook::from_doc(loaded.doc, loaded.styles, "en");
    wb.recalc_all();
    Ok(wb)
}

fn arg_data(args: &Json) -> Result<Vec<u8>, String> {
    util::unb64(args.get("data").and_then(|v| v.as_str()).ok_or("missing data")?)
}

/// `sheet.peekWorkbook` → { sheets: [{ name, rows, cols }], names: [..] }.
pub fn peek_workbook(args: &Json) -> Result<Json, String> {
    let name = args.get("name").and_then(|v| v.as_str()).unwrap_or("book.xlsx");
    let wb = load(name, &arg_data(args)?)?;
    let sheets: Vec<Json> = wb
        .doc
        .sheets
        .iter()
        .map(|s| {
            let (r, c) = s.extent();
            json!({ "name": s.name, "rows": r, "cols": c, "used": if r > 0 && c > 0 { Rect::new(0, 0, r - 1, c - 1).a1() } else { String::new() } })
        })
        .collect();
    let names: Vec<Json> = wb.doc.names.iter().map(|n| json!({ "name": n.name, "ref": n.refers })).collect();
    Ok(json!({ "sheets": sheets, "names": names }))
}

/// The input that reproduces a value as a constant.
pub fn value_input(v: &Value) -> String {
    match v {
        Value::Num(n) => num_json(*n).to_string(),
        Value::Bool(b) => if *b { "TRUE" } else { "FALSE" }.into(),
        Value::Str(s) => {
            let s = s.to_string();
            if s.starts_with('=') || crate::numfmt::parse_number_text(&s, 2026).is_some() {
                format!("'{s}")
            } else {
                s
            }
        }
        Value::Empty => String::new(),
        other => other.to_json().as_str().map(String::from).unwrap_or_else(|| other.to_json().to_string()),
    }
}

/// `sheet.readRange` { data, name, sheet (name | index), range ("A1:C9", default: used) }
/// → { rows: [[input]], sheet, range }.
pub fn read_range(args: &Json) -> Result<Json, String> {
    let name = args.get("name").and_then(|v| v.as_str()).unwrap_or("book.xlsx");
    let wb = load(name, &arg_data(args)?)?;
    let si = match args.get("sheet") {
        Some(Json::String(s)) => wb.doc.sheet_index(s).ok_or_else(|| format!("no sheet {s}"))?,
        Some(v) => v.as_u64().unwrap_or(0) as usize,
        None => 0,
    };
    let sheet = wb.doc.sheets.get(si).ok_or("no such sheet")?;
    let (r, c) = sheet.extent();
    let range = match args.get("range").and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty()) {
        Some(t) => match wb.doc.name(t) {
            Some(n) => super::resolve_range(&wb.doc, si, &n.refers).map(|x| x.1),
            None => Rect::parse(&t.replace('$', "")),
        }
        .ok_or_else(|| format!("invalid: {t} is not a range"))?,
        None => Rect::new(0, 0, r.max(1) - 1, c.max(1) - 1),
    };
    if range.area() > 200_000 {
        return Err("invalid: the range is too large".into());
    }
    let rows: Vec<Vec<String>> = (range.r1..=range.r2).map(|rr| (range.c1..=range.c2).map(|cc| value_input(sheet.value(rr, cc))).collect()).collect();
    Ok(json!({ "rows": rows, "sheet": sheet.name, "range": range.a1() }))
}

/// `sheet.htmlTables` { html | data, index? } → { tables: [{ rows (first 200; all with index), size: [rows, cols], caption }] }.
pub fn html_tables(args: &Json) -> Result<Json, String> {
    let html = match args.get("html").and_then(|v| v.as_str()) {
        Some(h) => h.to_string(),
        None => util::decode_text(&arg_data(args)?),
    };
    let tables = io::html::read_tables(&html);
    // With `index`, only that table, with all of its rows (the import itself).
    let only = args.get("index").and_then(|v| v.as_u64()).map(|v| v as usize);
    let take = if only.is_some() { usize::MAX } else { 200 };
    let out: Vec<Json> = tables
        .iter()
        .filter(|t| !t.is_empty())
        .enumerate()
        .filter(|(i, _)| only.is_none_or(|o| o == *i))
        .map(|(_, t)| {
            let cols = t.iter().map(|r| r.len()).max().unwrap_or(0);
            let rows: Vec<Vec<String>> = t.iter().take(take).map(|r| r.iter().map(|f| typed(f, "general").unwrap_or_default()).collect()).collect();
            json!({ "rows": rows, "size": [t.len(), cols], "caption": t.first().map(|r| r.join(" · ")).unwrap_or_default() })
        })
        .collect();
    Ok(json!({ "tables": out }))
}
