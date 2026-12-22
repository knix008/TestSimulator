//! The single entry point the page calls: `call(method, args)`. See API.md.

use crate::addr::{rect_from_json, Rect};
use crate::eval::is_function;
use crate::io;
use crate::json;
use crate::numfmt;
use crate::ops;
use crate::util;
use crate::value::{num_json, Value};
use crate::workbook::Workbook;
use serde_json::{json, Value as Json};
use std::collections::{BTreeSet, HashMap, HashSet};
use std::sync::{LazyLock, Mutex};

struct Registry {
    next: u32,
    books: HashMap<u32, Workbook>,
}

static BOOKS: LazyLock<Mutex<Registry>> = LazyLock::new(|| Mutex::new(Registry { next: 1, books: HashMap::new() }));

type Res = Result<Json, String>;

fn arg_str<'a>(args: &'a Json, k: &str) -> Option<&'a str> {
    args.get(k).and_then(|v| v.as_str())
}
fn arg_bool(args: &Json, k: &str) -> bool {
    args.get(k).and_then(|v| v.as_bool()).unwrap_or(false)
}
fn lang(args: &Json) -> String {
    arg_str(args, "lang").unwrap_or("en").to_string()
}

/// "now" (ms since the epoch) and "tz" (local offset, minutes east of UTC) from the page.
fn set_clock(wb: &mut Workbook, args: &Json) {
    if let Some(ms) = args.get("now").and_then(|v| v.as_f64()) {
        wb.now_ms = Some(ms);
    }
    if let Some(tz) = args.get("tz").and_then(|v| v.as_f64()) {
        wb.tz_minutes = tz;
    }
}

fn register(mut wb: Workbook) -> Res {
    let mut reg = BOOKS.lock().map_err(|_| "registry poisoned".to_string())?;
    let id = reg.next;
    reg.next += 1;
    wb.id = id;
    let book = json::book(&wb);
    reg.books.insert(id, wb);
    Ok(book)
}

fn with_book<T>(args: &Json, f: impl FnOnce(&mut Workbook) -> Result<T, String>) -> Result<T, String> {
    let id = args.get("id").and_then(|v| v.as_u64()).ok_or("missing id")? as u32;
    let mut reg = BOOKS.lock().map_err(|_| "registry poisoned".to_string())?;
    let wb = reg.books.get_mut(&id).ok_or_else(|| format!("no workbook {id}"))?;
    f(wb)
}

/// Works on an open workbook (the macro host uses it; what it changes is its own business to report).
pub fn with_workbook<T>(id: u32, f: impl FnOnce(&mut Workbook) -> T) -> Option<T> {
    BOOKS.lock().ok()?.books.get_mut(&id).map(f)
}

/// The same with several workbooks at once; None when one of them is not open.
pub fn with_workbooks<T>(ids: &[u32], f: impl FnOnce(&mut [Workbook]) -> T) -> Option<T> {
    let mut reg = BOOKS.lock().ok()?;
    if ids.iter().enumerate().any(|(i, id)| !reg.books.contains_key(id) || ids[..i].contains(id)) {
        return None;
    }
    let mut taken: Vec<Workbook> = ids.iter().filter_map(|id| reg.books.remove(id)).collect();
    let r = f(&mut taken);
    for (id, wb) in ids.iter().zip(taken) {
        reg.books.insert(*id, wb);
    }
    Some(r)
}
/// Whether a workbook is open.
pub fn is_open(id: u32) -> bool {
    BOOKS.lock().is_ok_and(|r| r.books.contains_key(&id))
}

/// What a file is, from its bytes first and its name second.
fn detect(name: &str, bytes: &[u8]) -> &'static str {
    let ext = util::extension(name);
    if bytes.starts_with(b"PK") {
        if let Ok(mut z) = util::ZipIn::open(bytes) {
            if z.has("xl/workbook.bin") {
                return "xlsb";
            }
            if z.names().iter().any(|n| n.starts_with("xl/")) {
                return "xlsx";
            }
            if z.text("mimetype").is_some_and(|m| m.contains("opendocument.spreadsheet")) || z.has("content.xml") {
                return "ods";
            }
        }
        return "xlsx";
    }
    if bytes.starts_with(&[0xD0, 0xCF, 0x11, 0xE0]) {
        return "xls";
    }
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(2048)]).to_lowercase();
    let trimmed = head.trim_start_matches('\u{feff}').trim_start();
    if trimmed.starts_with('{') && head.contains("\"sheets\"") && ext != "json" {
        return "json";
    }
    if trimmed.starts_with("<?xml") || ["xml", "fods"].contains(&ext.as_str()) {
        if head.contains("opendocument:xmlns:office") {
            return "fods";
        }
        if !head.contains("<html") {
            return if io::xml_sheet::is_workbook(&util::decode_text(bytes)) { "xmlss" } else { "xml" };
        }
    }
    if ext == "html" || ext == "htm" || trimmed.starts_with("<!doctype html") || trimmed.starts_with("<html") || trimmed.starts_with("<table") {
        return "html";
    }
    match ext.as_str() {
        "tsv" | "tab" => "tsv",
        "txt" => "txt",
        "dif" => "dif",
        "slk" | "sylk" => "slk",
        "dbf" => "dbf",
        "prn" => "prn",
        "json" | "ndjson" | "jsonl" => "records",
        _ if head.starts_with("id;p") => "slk",
        _ => "csv",
    }
}

/// A file as a workbook, not calculated yet.
pub fn load(name: &str, data: &[u8], lang: &str) -> Result<Workbook, String> {
    let loaded = match detect(name, data) {
        "xlsx" => io::xlsx::read(data)?,
        "xlsb" => io::xlsb::read(data)?,
        "ods" => io::ods::read(data)?,
        "xls" => io::read_xls(data)?,
        "fods" => io::read_flat_ods(data)?,
        "xmlss" => io::xml_sheet::read(&util::decode_text(data))?,
        "xml" => io::xml_sheet::read_xml(&util::decode_text(data))?,
        "records" => {
            // Our own form, or any data as a table.
            let own = |v: &Json| v.get("sheets").and_then(Json::as_array).is_some_and(|a| a.iter().any(|s| s.get("cells").is_some() && s.get("name").is_some()));
            if serde_json::from_slice::<Json>(data).is_ok_and(|v| own(&v)) {
                return json::load(data, lang);
            }
            io::xml_sheet::read_json(&util::decode_text(data))?
        }
        "dif" => io::plain::read_dif(data)?,
        "slk" => io::plain::read_slk(data)?,
        "dbf" => io::plain::read_dbf(data)?,
        "prn" => io::plain::read_prn(data)?,
        "html" => io::html::read(data)?,
        "json" => return json::load(data, lang),
        "tsv" => io::csv::read(data, Some('\t'))?,
        _ => io::csv::read(data, None)?,
    };
    let mut wb = loaded.into_workbook(lang);
    for sh in &wb.doc.sheets.clone() {
        for r in &sh.conditional {
            ops::register_rule_style(&mut wb.styles, r);
        }
    }
    Ok(wb)
}

fn open(args: &Json) -> Res {
    let name = arg_str(args, "name").unwrap_or("book.xlsx");
    let data = util::unb64(arg_str(args, "data").ok_or("missing data")?)?;
    let lang = lang(args);
    let own = detect(name, &data) == "json";
    let mut wb = load(name, &data, &lang)?;
    set_clock(&mut wb, args);
    // Files that say the time of the place.
    if crate::changes::of(&wb.doc).is_some_and(|c| c.local) {
        let zone = wb.tz_minutes * 60_000.0;
        if let Some(c) = &mut crate::misc::book_mut(&mut wb.doc).changes {
            c.local = false;
            c.list.iter_mut().filter(|x| x.time > 0.0).for_each(|x| x.time -= zone);
        }
    }
    let now = wb.now();
    for si in 0..wb.doc.sheets.len() {
        if wb.doc.sheets[si].pivots.iter().any(|p| p.filters.iter().any(|f| f.period.is_some() && f.days.is_none())) {
            wb.doc.sheet_mut(si).pivots.iter_mut().for_each(|p| crate::pivot::settle_periods(p, now));
        }
    }
    if own {
        return register(wb);
    }
    if wb.doc.props.title.is_empty() {
        wb.doc.props.title = name.rsplit_once('.').map(|(b, _)| b).unwrap_or(name).to_string();
    }
    wb.recalc_all();
    register(wb)
}

fn sheet_index(wb: &Workbook, args: &Json) -> Result<usize, String> {
    let s = args.get("sheet").and_then(|v| v.as_u64()).map(|v| v as usize).unwrap_or(wb.doc.active);
    if s < wb.doc.sheets.len() {
        Ok(s)
    } else {
        Err(format!("no sheet {s}"))
    }
}

fn ranges(args: &Json) -> Vec<Rect> {
    match args.get("ranges").or_else(|| args.get("range")) {
        Some(Json::Array(a)) => a.iter().filter_map(rect_from_json).collect(),
        Some(v) => rect_from_json(v).into_iter().collect(),
        None => Vec::new(),
    }
}

fn stats(wb: &Workbook, args: &Json) -> Res {
    let si = sheet_index(wb, args)?;
    let sheet = &wb.doc.sheets[si];
    let mut seen: HashSet<(u32, u32)> = HashSet::new();
    let (mut sum, mut count, mut numbers) = (0.0, 0usize, 0usize);
    let (mut min, mut max) = (f64::INFINITY, f64::NEG_INFINITY);
    for r in ranges(args) {
        for (rr, cc, cell) in sheet.cells_in(r) {
            if !seen.insert((rr, cc)) || cell.value.is_empty() {
                continue;
            }
            count += 1;
            if let Value::Num(n) = cell.value {
                numbers += 1;
                sum += n;
                min = min.min(n);
                max = max.max(n);
            }
        }
    }
    let avg = if numbers > 0 { num_json(sum / numbers as f64) } else { Json::Null };
    Ok(json!({
        "sum": num_json(sum),
        "average": avg,
        "count": count,
        "numbers": numbers,
        "min": if numbers > 0 { num_json(min) } else { Json::Null },
        "max": if numbers > 0 { num_json(max) } else { Json::Null },
    }))
}

/// Search options of find / replace.
struct Search {
    matcher: Matcher,
    whole: bool,
    formulas: bool,
    /// Looks in notes and comments instead of the cells.
    notes: bool,
    /// Only cells formatted like this one; with no query, all of them.
    like: Option<(usize, u32, u32)>,
}

enum Matcher {
    Plain(String, bool),
    Regex(regex_lite::Regex),
}

impl Search {
    fn new(args: &Json) -> Result<Search, String> {
        let q = arg_str(args, "query").unwrap_or("");
        let like = args.get("like").and_then(|v| Some((v.get("sheet")?.as_u64()? as usize, v.get("r")?.as_u64()? as u32, v.get("c")?.as_u64()? as u32)));
        if q.is_empty() && like.is_none() {
            return Err("empty query".into());
        }
        let case = arg_bool(args, "matchCase");
        let whole = arg_bool(args, "wholeCell");
        // `*` and `?` stand for any text and any character (`~` before them: themselves).
        let wild = arg_bool(args, "wild") && q.contains(['*', '?', '~']);
        let matcher = if wild || arg_bool(args, "regex") {
            let q = if wild { wild_pattern(q) } else { q.to_string() };
            let pat = if case { q.to_string() } else { format!("(?i){q}") };
            let pat = if whole { format!("^(?:{pat})$") } else { pat };
            Matcher::Regex(regex_lite::Regex::new(&pat).map_err(|e| format!("bad pattern: {e}"))?)
        } else {
            Matcher::Plain(if case { q.to_string() } else { q.to_lowercase() }, case)
        };
        Ok(Search { matcher, whole, formulas: arg_bool(args, "formulas"), notes: arg_bool(args, "notes"), like })
    }

    fn hits(&self, text: &str) -> bool {
        match &self.matcher {
            Matcher::Regex(re) => re.is_match(text),
            Matcher::Plain(q, case) => {
                let t = if *case { text.to_string() } else { text.to_lowercase() };
                if self.whole {
                    t == *q
                } else {
                    t.contains(q.as_str())
                }
            }
        }
    }

    fn replace(&self, text: &str, with: &str) -> (String, usize) {
        match &self.matcher {
            Matcher::Regex(re) => {
                let n = re.find_iter(text).count();
                (re.replace_all(text, with).into_owned(), n)
            }
            Matcher::Plain(q, case) => {
                if self.whole {
                    return if self.hits(text) { (with.to_string(), 1) } else { (text.to_string(), 0) };
                }
                if *case {
                    let n = text.matches(q.as_str()).count();
                    (text.replace(q.as_str(), with), n)
                } else {
                    // Case-insensitive replace keeping the rest of the text.
                    let lower = text.to_lowercase();
                    if lower.len() != text.len() {
                        let n = lower.matches(q.as_str()).count();
                        return (lower.replace(q.as_str(), with), n);
                    }
                    let mut out = String::new();
                    let mut i = 0;
                    let mut n = 0;
                    while let Some(p) = lower[i..].find(q.as_str()) {
                        out.push_str(&text[i..i + p]);
                        out.push_str(with);
                        i += p + q.len();
                        n += 1;
                        if q.is_empty() {
                            break;
                        }
                    }
                    out.push_str(&text[i..]);
                    (out, n)
                }
            }
        }
    }
}

/// The text a search looks at: the formula (when asked) or the shown text.
/// The parts of a picture value.
fn text_image(v: &Value) -> Option<crate::value::ImageParts> {
    match v {
        Value::Str(s) => crate::value::image_parts(s),
        _ => None,
    }
}

fn wild_pattern(q: &str) -> String {
    let mut out = String::new();
    let mut it = q.chars().peekable();
    while let Some(c) = it.next() {
        match c {
            '~' if matches!(it.peek(), Some('*' | '?' | '~')) => out.extend(['\\', it.next().unwrap_or('~')]),
            '*' => out.push_str("(?s:.*)"),
            '?' => out.push_str("(?s:.)"),
            c if c.is_ascii_punctuation() => out.extend(['\\', c]),
            c => out.push(c),
        }
    }
    out
}

/// What is said about a cell: its note and the comments of its thread.
fn notes_text(wb: &Workbook, si: usize, r: u32, c: u32) -> Option<String> {
    let s = &wb.doc.sheets[si];
    let mut all: Vec<String> = s.get(r, c).and_then(|x| x.note.as_ref()).map(|n| n.text.clone()).into_iter().collect();
    for t in s.misc.threads.iter().filter(|t| (t.r, t.c) == (r, c)) {
        all.push(t.text.clone());
        all.extend(t.replies.iter().map(|x| x.text.clone()));
    }
    (!all.is_empty()).then(|| all.join("\n"))
}

fn search_text(wb: &Workbook, si: usize, r: u32, c: u32, formulas: bool) -> Option<String> {
    let cell = wb.doc.sheets[si].get(r, c)?;
    if cell.formula.is_none() {
        // A picture in the cell is found by its alternative text.
        if let Some(p) = text_image(&cell.value) {
            return Some(p.alt).filter(|a| !a.is_empty());
        }
    }
    if formulas && !cell.input.is_empty() {
        return Some(cell.input.clone());
    }
    if cell.value.is_empty() {
        return None;
    }
    Some(numfmt::format(&cell.value, wb.styles.num_fmt(cell.style)).text)
}

fn find(wb: &Workbook, args: &Json) -> Res {
    let search = Search::new(args)?;
    let sheets: Vec<usize> = match args.get("sheet").and_then(|v| v.as_u64()) {
        Some(s) => vec![s as usize],
        None => (0..wb.doc.sheets.len()).collect(),
    };
    let mut out = Vec::new();
    let like = search.like.map(|(s, r, c)| wb.doc.sheets.get(s).and_then(|x| x.get(r, c)).map_or(0, |x| x.style));
    let all = arg_str(args, "query").unwrap_or("").is_empty();
    for si in sheets {
        let Some(sheet) = wb.doc.sheets.get(si) else { continue };
        let mut at: BTreeSet<(u32, u32)> = sheet.cells.keys().copied().collect();
        if search.notes {
            at.extend(sheet.misc.threads.iter().map(|t| (t.r, t.c)));
        }
        for (r, c) in at {
            if like.is_some_and(|st| sheet.get(r, c).map_or(0, |x| x.style) != st) {
                continue;
            }
            if all {
                out.push(json!({ "sheet": si, "r": r, "c": c }));
                continue;
            }
            let text = if search.notes { notes_text(wb, si, r, c) } else { search_text(wb, si, r, c, search.formulas) };
            if let Some(t) = text {
                if search.hits(&t) {
                    out.push(json!({ "sheet": si, "r": r, "c": c }));
                }
            }
        }
    }
    Ok(Json::Array(out))
}

/// The texts typed into cells (no formulas, numbers or spilled results), row by row: for the spelling check.
fn texts(wb: &Workbook) -> Res {
    let mut out = Vec::new();
    for (si, sheet) in wb.doc.sheets.iter().enumerate() {
        let mut cells: Vec<_> = sheet.cells.iter().filter(|(_, c)| c.formula.is_none() && c.spill_from.is_none() && matches!(c.value, Value::Str(_)) && text_image(&c.value).is_none() && !c.input.starts_with('\'')).collect();
        cells.sort_by_key(|(at, _)| **at);
        out.extend(cells.into_iter().map(|(&(r, c), cell)| json!({ "sheet": si, "r": r, "c": c, "text": cell.input })));
    }
    Ok(Json::Array(out))
}

fn replace(wb: &mut Workbook, args: &Json) -> Res {
    let search = Search::new(args)?;
    let with = arg_str(args, "replacement").unwrap_or("");
    let targets: Vec<(usize, u32, u32)> = match args.get("cells").and_then(|v| v.as_array()) {
        Some(list) => list
            .iter()
            .filter_map(|x| Some((x.get("sheet")?.as_u64()? as usize, x.get("r")?.as_u64()? as u32, x.get("c")?.as_u64()? as u32)))
            .collect(),
        None => {
            let sheets: Vec<usize> = match args.get("sheet").and_then(|v| v.as_u64()) {
                Some(s) => vec![s as usize],
                None => (0..wb.doc.sheets.len()).collect(),
            };
            sheets.into_iter().filter(|s| *s < wb.doc.sheets.len()).flat_map(|s| wb.doc.sheets[s].cells.keys().map(move |&(r, c)| (s, r, c)).collect::<Vec<_>>()).collect()
        }
    };
    let mut ops_list = Vec::new();
    let mut count = 0;
    for (si, r, c) in targets {
        let Some(cell) = wb.doc.sheets.get(si).and_then(|s| s.get(r, c)) else { continue };
        if cell.spill_from.is_some() || cell.input.is_empty() {
            continue;
        }
        let is_formula = cell.formula.is_some();
        if is_formula && !search.formulas {
            continue;
        }
        let Some(shown) = search_text(wb, si, r, c, search.formulas) else { continue };
        if !search.hits(&shown) {
            continue;
        }
        if let Some(p) = text_image(&cell.value).filter(|_| !is_formula) {
            let (alt, n) = search.replace(&p.alt, with);
            if n > 0 && alt != p.alt {
                count += n;
                ops_list.push(json!({ "op": "cellImage", "sheet": si, "r": r, "c": c, "src": p.src, "alt": alt, "sizing": p.sizing, "h": p.height, "w": p.width }));
            }
            continue;
        }
        // Replace inside what the user typed.
        let (new, n) = search.replace(&cell.input, with);
        if n == 0 || new == cell.input {
            continue;
        }
        count += n;
        ops_list.push(json!({ "op": "set", "sheet": si, "r": r, "c": c, "input": new }));
    }
    let before = wb.doc.clone();
    let styles_before = wb.styles.list.len();
    if !ops_list.is_empty() {
        let fx = ops::apply(wb, &ops_list)?;
        if crate::changes::recording(&before) {
            crate::changes::record(wb, &before, &ops_list, arg_str(args, "author").unwrap_or(""), args.get("now").and_then(Json::as_f64).unwrap_or(0.0));
        }
        if fx.undoable {
            wb.push_undo(arg_str(args, "label").unwrap_or("Replace"), before.clone());
        }
    }
    Ok(json::delta(wb, &before, styles_before, Some(count), false))
}

fn functions(args: &Json) -> Res {
    let ko = lang(args).starts_with("ko");
    let mut out = Vec::new();
    for d in crate::funcdoc::DOCS {
        if !is_function(d.0) {
            continue;
        }
        out.push(json!({ "name": d.0, "category": d.1, "syntax": d.2, "description": if ko { d.4 } else { d.3 } }));
    }
    Ok(Json::Array(out))
}

fn format_sample(args: &Json) -> Res {
    let code = arg_str(args, "numFmt").unwrap_or("General");
    let v = match args.get("value") {
        Some(Json::Number(n)) => Value::Num(n.as_f64().unwrap_or(0.0)),
        Some(Json::String(s)) => match numfmt::parse_number_text(s, 2026) {
            Some((n, _)) => Value::Num(n),
            None => Value::Str(s.clone()),
        },
        Some(Json::Bool(b)) => Value::Bool(*b),
        _ => Value::Empty,
    };
    Ok(json!(numfmt::format(&v, code).text))
}

fn tsv_field(s: &str) -> String {
    if s.contains(['\t', '\n', '\r', '"']) {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s.to_string()
    }
}

fn range_text(wb: &Workbook, args: &Json) -> Res {
    let si = sheet_index(wb, args)?;
    let r = args.get("range").and_then(rect_from_json).ok_or("missing range")?;
    let r = ops::clip_to_used(&wb.doc.sheets[si], r);
    let mut lines = Vec::new();
    for rr in r.r1..=r.r2 {
        let row: Vec<String> = (r.c1..=r.c2).map(|cc| tsv_field(&wb.display(si, rr, cc))).collect();
        lines.push(row.join("\t"));
    }
    Ok(json!(lines.join("\r\n")))
}

fn parse_clipboard(args: &Json) -> Res {
    let text = arg_str(args, "text").unwrap_or("");
    if text.to_lowercase().contains("<table") {
        if let Some(t) = io::html::read_tables(text).into_iter().next() {
            return Ok(json!(t));
        }
    }
    let t = text.strip_suffix("\r\n").or_else(|| text.strip_suffix('\n')).unwrap_or(text);
    let rows = if t.contains('\t') {
        io::csv::parse_rows(t, Some('\t'))
    } else {
        t.split('\n').map(|l| vec![l.trim_end_matches('\r').to_string()]).collect()
    };
    Ok(json!(rows))
}

fn save(wb: &Workbook, args: &Json) -> Res {
    let format = arg_str(args, "format").unwrap_or("xlsx").to_ascii_lowercase();
    let si = sheet_index(wb, args)?;
    let bytes = match format.as_str() {
        "xlsx" | "xlsm" => crate::misc::api::xlsx_with_cameras(wb, args)?,
        "xlsb" => io::xlsb::from_xlsx(&crate::misc::api::xlsx_with_cameras(wb, args)?)?,
        "xltx" => {
            // A template is the same package under another content type.
            let mut z = util::ZipIn::open(&crate::misc::api::xlsx_with_cameras(wb, args)?)?;
            let mut out = util::ZipOut::new();
            for name in z.names() {
                let mut b = z.bytes(&name).unwrap_or_default();
                if name == "[Content_Types].xml" {
                    b = String::from_utf8_lossy(&b).replace("spreadsheetml.sheet.main+xml", "spreadsheetml.template.main+xml").into_bytes();
                }
                out.add(&name, &b, false)?;
            }
            out.finish()?
        }
        "ods" => crate::misc::api::ods_with_cameras(wb, args)?,
        "xls" => {
            // Pictures of the charts the page drew: [{ sheet, id, src: "data:image/png;base64,…" }].
            let charts = crate::misc::api::drawn(args, "chartPictures");
            let pictures = crate::misc::api::drawn(args, "pictures");
            io::xls_write::write_drawn(wb, &charts, &crate::misc::api::camera_pictures(args), &pictures)?
        }
        "csv" | "tsv" | "txt" if args.get("text").is_some_and(Json::is_object) => {
            let o: io::plain::TextOptions = serde_json::from_value(args["text"].clone()).map_err(|e| e.to_string())?;
            io::plain::write_text(wb, si, &o)?
        }
        "fods" => io::write_flat_ods(wb)?,
        "xml" => io::xml_sheet::write(wb),
        "dif" => io::plain::write_dif(wb, si),
        "slk" => io::plain::write_slk(wb, si),
        "dbf" => io::plain::write_dbf(wb, si)?,
        "prn" => io::plain::write_prn(wb, si),
        "csv" => io::csv::write(wb, si, ','),
        "tsv" | "txt" => io::csv::write(wb, si, '\t'),
        "html" | "htm" => io::html::write(wb).into_bytes(),
        "json" => json::save(wb),
        other => return Err(format!("unknown format {other}")),
    };
    Ok(json!(util::b64(&bytes)))
}

/// Goal seek: the value of `change` that makes the formula in `set` equal `to` (the page
/// then applies it with a `set` op, so it can be undone).
fn goal_seek(wb: &Workbook, args: &Json) -> Res {
    let si = sheet_index(wb, args)?;
    let cell = |k: &str| -> Result<(u32, u32), String> {
        args.get(k).and_then(rect_from_json).map(|r| (r.r1, r.c1)).ok_or_else(|| format!("invalid: {k} is not a cell"))
    };
    let set = cell("set")?;
    let change = cell("change")?;
    let to = match args.get("to") {
        Some(Json::Number(n)) => n.as_f64(),
        Some(Json::String(t)) => numfmt::parse_number_text(t, 2026).map(|(n, _)| n),
        _ => None,
    }
    .ok_or("invalid: the target value must be a number")?;
    let s = crate::whatif::goal_seek(wb, si, set, to, change)?;
    Ok(json!({ "ok": s.ok, "value": crate::value::num_json(crate::value::round15(s.value)), "result": s.result.map(crate::value::num_json), "iterations": s.iterations }))
}

/// The entry point.
pub fn call(method: &str, args: &Json) -> Res {
    crate::packed::answering(args.get("packed").and_then(Json::as_bool).unwrap_or(false), || answer(method, args))
}

fn answer(method: &str, args: &Json) -> Res {
    match method {
        "sheet.new" => {
            let mut wb = Workbook::new(&lang(args));
            set_clock(&mut wb, args);
            register(wb)
        }
        "sheet.open" => open(args),
        "sheet.close" => {
            let id = args.get("id").and_then(|v| v.as_u64()).ok_or("missing id")? as u32;
            BOOKS.lock().map_err(|_| "registry poisoned".to_string())?.books.remove(&id);
            Ok(Json::Null)
        }
        "sheet.snapshot" => with_book(args, |wb| Ok(json::book(wb))),
        "sheet.apply" => with_book(args, |wb| {
            set_clock(wb, args);
            let ops_list = args.get("ops").and_then(|v| v.as_array()).cloned().unwrap_or_default();
            let label = arg_str(args, "label").unwrap_or("Edit").to_string();
            let before = wb.doc.clone();
            let styles_before = wb.styles.list.len();
            // Set before the batch: recording starts after the op that turns it on.
            let noting = crate::changes::recording(&wb.doc) && !ops_list.iter().any(|o| o.get("op").and_then(Json::as_str) == Some("changes"));
            let fx = ops::apply(wb, &ops_list)?;
            if noting {
                crate::changes::record(wb, &before, &ops_list, arg_str(args, "author").unwrap_or(""), args.get("now").and_then(Json::as_f64).unwrap_or(0.0));
            }
            if fx.undoable {
                wb.push_undo(&label, before.clone());
            }
            Ok(json::delta(wb, &before, styles_before, fx.count, fx.full))
        }),
        "sheet.undo" | "sheet.redo" => with_book(args, |wb| {
            let before = wb.doc.clone();
            let styles_before = wb.styles.list.len();
            if method == "sheet.undo" {
                wb.undo();
            } else {
                wb.redo();
            }
            Ok(json::delta(wb, &before, styles_before, None, false))
        }),
        "sheet.save" => with_book(args, |wb| save(wb, args)),
        "sheet.stats" => with_book(args, |wb| stats(wb, args)),
        "sheet.evaluate" => with_book(args, |wb| {
            let si = sheet_index(wb, args)?;
            let (v, d) = wb.evaluate(si, arg_str(args, "formula").unwrap_or(""));
            Ok(json!({ "v": v.to_json(), "d": d }))
        }),
        "sheet.find" => with_book(args, |wb| find(wb, args)),
        "sheet.replace" => with_book(args, |wb| replace(wb, args)),
        "sheet.texts" => with_book(args, |wb| texts(wb)),
        "sheet.functions" => functions(args),
        "sheet.templates" => Ok(crate::templates::list(&lang(args))),
        "sheet.template" => {
            let mut wb = crate::templates::build(arg_str(args, "id").unwrap_or(""), &lang(args))?;
            set_clock(&mut wb, args);
            if args.get("now").is_some() {
                wb.recalc_all();
            }
            register(wb)
        }
        "sheet.formatSample" => format_sample(args),
        "sheet.text" => with_book(args, |wb| range_text(wb, args)),
        "sheet.parseClipboard" => parse_clipboard(args),
        "sheet.goalSeek" => with_book(args, |wb| goal_seek(wb, args)),
        "sheet.tableStyles" => Ok(crate::tables::styles_json()),
        // The series of a chart one by one, as `seriesRefs` has them.
        "sheet.chartRefs" => with_book(args, |wb| {
            let s = &wb.doc.sheets[sheet_index(wb, args)?];
            let id = args.get("chart").and_then(Json::as_str).unwrap_or("");
            let c = s.charts.iter().find(|c| c.id == id).ok_or("no such chart")?;
            Ok(Json::Array(crate::chartx::series_refs(&wb.doc.sheets, s, c, &wb.styles)))
        }),
        "sheet.pivotFields" => with_book(args, |wb| {
            let si = sheet_index(wb, args)?;
            crate::pivot::edit::fields_json(wb, si, args)
        }),
        "sheet.pivotCell" => with_book(args, |wb| {
            let si = sheet_index(wb, args)?;
            crate::pivot::edit::cell_json(wb, si, args)
        }),
        "sheet.pivotFolds" => with_book(args, |wb| {
            let si = sheet_index(wb, args)?;
            Ok(crate::pivot::edit::folds_json(wb, si))
        }),
        "sheet.pivotStyles" => Ok(["Light", "Medium", "Dark"].iter().flat_map(|k| (1..=crate::pivot::look::COUNT).map(move |n| crate::pivot::look::swatch(&format!("PivotStyle{k}{n}")))).collect()),
        m if crate::moreops::METHODS.contains(&m) => with_book(args, |wb| {
            set_clock(wb, args);
            crate::moreops::call_book(m, wb, args)
        }),
        m if crate::audit::METHODS.contains(&m) => with_book(args, |wb| crate::audit::api(wb, m, args)),
        m if crate::misc::api::is_book_method(m) => with_book(args, |wb| crate::misc::api::call_book(m, wb, args)),
        m if crate::misc::api::is_free_method(m) => crate::misc::api::call_free(m, args),
        m if crate::anaops::BOOK_METHODS.contains(&m) => with_book(args, |wb| crate::anaops::call_book(m, wb, args)),
        m if crate::recommend::METHODS.contains(&m) => with_book(args, |wb| crate::recommend::call_book(m, wb, args)),
        m if crate::bookcheck::METHODS.contains(&m) => with_book(args, |wb| crate::bookcheck::call_book(m, wb, args)),
        m if crate::anaops::FREE_METHODS.contains(&m) => crate::anaops::call_free(m, args),
        m if crate::chartx::FREE_METHODS.contains(&m) => crate::chartx::call_free(m, args),
        m if crate::calcx::BOOK_METHODS.contains(&m) => with_book(args, |wb| crate::calcx::call_book(m, wb, args)),
        m if crate::calcx::FREE_METHODS.contains(&m) => crate::calcx::call_free(m, args),
        m if crate::xmlmap::BOOK_METHODS.contains(&m) => with_book(args, |wb| crate::xmlmap::call_book(m, wb, args)),
        m if crate::xmlmap::FREE_METHODS.contains(&m) => crate::xmlmap::call_free(m, args),
        _ => Err(format!("unknown method: {method}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn new_book() -> u64 {
        let b = call("sheet.new", &json!({ "lang": "en", "now": 1_797_000_000_000.0, "tz": 540 })).unwrap();
        b["id"].as_u64().unwrap()
    }

    fn apply(id: u64, ops: Json) -> Json {
        call("sheet.apply", &json!({ "id": id, "label": "t", "ops": ops })).unwrap()
    }

    fn cell(d: &Json, r: u64, c: u64) -> &Json {
        d["cells"].as_array().unwrap().iter().find(|x| x["r"] == r && x["c"] == c).unwrap()
    }

    #[test]
    fn book_shape() {
        let b = call("sheet.new", &json!({ "lang": "ko" })).unwrap();
        assert_eq!(b["sheets"][0]["name"], "시트1");
        for k in ["id", "sheets", "active", "styles", "names", "props", "canUndo", "canRedo", "undoLabel", "redoLabel"] {
            assert!(b.get(k).is_some(), "{k}");
        }
        let s = &b["sheets"][0];
        for k in ["name", "rows", "cols", "cells", "colWidths", "rowHeights", "defaultColWidth", "defaultRowHeight", "hiddenRows", "hiddenCols", "merges", "freeze", "filter", "filteredRows", "conditional", "validation", "charts", "images", "gridlines", "zoom"] {
            assert!(s.get(k).is_some(), "{k}");
        }
        call("sheet.close", &json!({ "id": b["id"] })).unwrap();
        assert!(call("sheet.snapshot", &json!({ "id": b["id"] })).is_err());
    }

    #[test]
    fn delta_shape_and_undo() {
        let id = new_book();
        let d = apply(id, json!([{ "op": "set", "sheet": 0, "r": 0, "c": 0, "input": "2" }, { "op": "set", "sheet": 0, "r": 0, "c": 1, "input": "=A1/0" }, { "op": "set", "sheet": 0, "r": 1, "c": 0, "input": "50%" }]));
        assert!(d.get("sheets").is_none());
        assert_eq!(cell(&d, 0, 0)["v"], 2);
        assert_eq!(cell(&d, 0, 1)["v"], json!({ "e": "#DIV/0!" }));
        assert_eq!(cell(&d, 0, 1)["k"], "e");
        assert_eq!(cell(&d, 1, 0)["d"], "50%");
        assert!(d.get("styles").is_some());
        assert_eq!(d["canUndo"], true);
        assert_eq!(d["undoLabel"], "t");
        let d = apply(id, json!([{ "op": "set", "sheet": 0, "r": 0, "c": 0, "input": "" }]));
        assert_eq!(d["cleared"][0], json!({ "sheet": 0, "r": 0, "c": 0 }));
        let d = call("sheet.undo", &json!({ "id": id })).unwrap();
        assert_eq!(cell(&d, 0, 0)["v"], 2);
        let d = apply(id, json!([{ "op": "insertRows", "sheet": 0, "at": 0, "count": 1 }]));
        assert!(d.get("sheets").is_some());
        let d = call("sheet.apply", &json!({ "id": id, "ops": [{ "op": "set", "sheet": 0, "r": 0, "c": 0, "input": "=SUM(" }] }));
        assert!(d.is_err());
        let ev = call("sheet.evaluate", &json!({ "id": id, "sheet": 0, "formula": "=A2*3" })).unwrap();
        assert_eq!(ev, json!({ "v": 6, "d": "6" }));
        let ev = call("sheet.evaluate", &json!({ "id": id, "sheet": 0, "formula": "YEAR(TODAY())" })).unwrap();
        assert_eq!(ev["v"], 2026);
    }

    #[test]
    fn find_options() {
        let id = new_book();
        apply(id, json!([
            { "op": "setMany", "sheet": 0, "r": 0, "c": 0, "rows": [["cat", "cut"], ["what?", "=1+2"], ["cart", ""]] },
            { "op": "comment", "sheet": 0, "r": 0, "c": 1, "note": { "author": "a", "text": "Look here" } },
            { "op": "style", "sheet": 0, "ranges": [{ "r1": 0, "c1": 0, "r2": 1, "c2": 0 }], "patch": { "bold": true } }
        ]));
        let find = |more: Json| {
            let mut a = json!({ "id": id });
            a.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
            call("sheet.find", &a).unwrap().as_array().unwrap().iter().map(|x| (x["r"].as_u64().unwrap(), x["c"].as_u64().unwrap())).collect::<Vec<_>>()
        };
        assert_eq!(find(json!({ "query": "c?t", "wild": true, "wholeCell": true })), [(0, 0), (0, 1)]);
        assert_eq!(find(json!({ "query": "c*t", "wild": true, "wholeCell": true })), [(0, 0), (0, 1), (2, 0)]);
        assert_eq!(find(json!({ "query": "~?", "wild": true })), [(1, 0)]);
        assert_eq!(find(json!({ "query": "1+2", "formulas": true })), [(1, 1)]);
        assert_eq!(find(json!({ "query": "here", "notes": true })), [(0, 1)]);
        assert_eq!(find(json!({ "query": "", "like": { "sheet": 0, "r": 0, "c": 0 } })), [(0, 0), (1, 0)]);
        assert_eq!(find(json!({ "query": "cat", "like": { "sheet": 0, "r": 0, "c": 0 } })), [(0, 0)]);
    }

    #[test]
    fn stats_find_replace_text() {
        let id = new_book();
        apply(id, json!([{ "op": "setMany", "sheet": 0, "r": 0, "c": 0, "rows": [["apple", "1"], ["Pineapple", "2"], ["pear", "x"], ["", "=B1+B2"]] }]));
        let st = call("sheet.stats", &json!({ "id": id, "sheet": 0, "ranges": ["B1:B4"] })).unwrap();
        assert_eq!(st, json!({ "sum": 6, "average": 2, "count": 4, "numbers": 3, "min": 1, "max": 3 }));
        let f = call("sheet.find", &json!({ "id": id, "query": "apple" })).unwrap();
        assert_eq!(f.as_array().unwrap().len(), 2);
        let f = call("sheet.find", &json!({ "id": id, "query": "apple", "matchCase": true, "wholeCell": true })).unwrap();
        assert_eq!(f, json!([{ "sheet": 0, "r": 0, "c": 0 }]));
        let f = call("sheet.find", &json!({ "id": id, "query": "^p", "regex": true })).unwrap();
        assert_eq!(f.as_array().unwrap().len(), 2);
        let f = call("sheet.find", &json!({ "id": id, "query": "B1", "formulas": true })).unwrap();
        assert_eq!(f, json!([{ "sheet": 0, "r": 3, "c": 1 }]));
        let d = call("sheet.replace", &json!({ "id": id, "query": "apple", "replacement": "berry" })).unwrap();
        assert_eq!(d["count"], 2);
        assert_eq!(cell(&d, 1, 0)["v"], "Pineberry");
        let t = call("sheet.text", &json!({ "id": id, "sheet": 0, "range": "A1:B2" })).unwrap();
        assert_eq!(t, "berry\t1\r\nPineberry\t2");
        let texts = call("sheet.texts", &json!({ "id": id })).unwrap();
        assert_eq!(texts, json!([{ "sheet": 0, "r": 0, "c": 0, "text": "berry" }, { "sheet": 0, "r": 1, "c": 0, "text": "Pineberry" }, { "sheet": 0, "r": 2, "c": 0, "text": "pear" }, { "sheet": 0, "r": 2, "c": 1, "text": "x" }]));
    }

    #[test]
    fn functions_and_samples() {
        let f = call("sheet.functions", &json!({ "lang": "ko" })).unwrap();
        let list = f.as_array().unwrap();
        assert!(list.len() > 400);
        let sum = list.iter().find(|x| x["name"] == "SUM").unwrap();
        assert!(sum["description"].as_str().unwrap().chars().any(|c| ('가'..='힣').contains(&c)));
        assert_eq!(call("sheet.formatSample", &json!({ "value": 1234.5, "numFmt": "#,##0.00" })).unwrap(), "1,234.50");
        assert_eq!(call("sheet.formatSample", &json!({ "value": "2026-12-18", "numFmt": "yyyy\"년\" m\"월\" d\"일\"" })).unwrap(), "2026년 12월 18일");
        let rows = call("sheet.parseClipboard", &json!({ "text": "a\tb\r\n1\t\"x\ty\"\r\n" })).unwrap();
        assert_eq!(rows, json!([["a", "b"], ["1", "x\ty"]]));
        let rows = call("sheet.parseClipboard", &json!({ "text": "<table><tr><td>1</td><td>two</td></tr></table>" })).unwrap();
        assert_eq!(rows, json!([["1", "two"]]));
        assert!(call("sheet.nope", &json!({})).is_err());
    }

    #[test]
    fn templates_through_the_api() {
        let list = call("sheet.templates", &json!({ "lang": "ko" })).unwrap();
        assert_eq!(list.as_array().unwrap().len(), 16);
        assert_eq!(list[0]["name"], "가계부");
        assert_eq!(list[0]["categoryName"], "개인");
        let en = call("sheet.templates", &json!({ "lang": "en" })).unwrap();
        assert_eq!(en[7]["name"], "Loan calculator");
        let b = call("sheet.template", &json!({ "id": "sales", "lang": "en" })).unwrap();
        assert_eq!(b["sheets"][0]["name"], "Sales report");
        assert_eq!(b["canUndo"], false);
        assert_eq!(b["sheets"][0]["charts"][0]["series"].as_array().unwrap().len(), 5);
        let d = apply(b["id"].as_u64().unwrap(), json!([{ "op": "set", "sheet": 0, "r": 4, "c": 1, "input": "1000" }]));
        assert!(d.get("sheets").is_none());
        assert_eq!(d["charts"][0]["charts"][0]["series"][0]["values"][0], 1000);
        assert!(call("sheet.template", &json!({ "id": "nope" })).is_err());
    }

    #[test]
    fn every_function_documented() {
        let documented: HashSet<&str> = crate::funcdoc::DOCS.iter().map(|d| d.0).collect();
        let missing: Vec<_> = crate::eval::function_names().into_iter().filter(|n| !documented.contains(n)).collect();
        assert!(missing.is_empty(), "undocumented: {missing:?}");
    }

    fn round_trip(format: &str, name: &str) -> Json {
        let id = new_book();
        apply(
            id,
            json!([
                { "op": "setMany", "sheet": 0, "r": 0, "c": 0, "rows": [["Name", "Qty"], ["가나다", "3"], ["b", "4.5"]] },
                { "op": "set", "sheet": 0, "r": 3, "c": 1, "input": "=SUM(B2:B3)" },
            ]),
        );
        let data = call("sheet.save", &json!({ "id": id, "format": format })).unwrap();
        let b = call("sheet.open", &json!({ "name": name, "data": data })).unwrap();
        let s = &b["sheets"][0];
        let find = |r: u64, c: u64| s["cells"].as_array().unwrap().iter().find(|x| x["r"] == r && x["c"] == c).cloned().unwrap_or(Json::Null);
        assert_eq!(find(1, 0)["v"], "가나다", "{format}");
        assert_eq!(find(3, 1)["v"], 7.5, "{format}");
        find(3, 1)
    }

    #[test]
    fn save_open_round_trips() {
        assert_eq!(round_trip("xlsx", "a.xlsx")["i"], "=SUM(B2:B3)");
        assert_eq!(round_trip("ods", "a.ods")["i"], "=SUM(B2:B3)");
        assert_eq!(round_trip("json", "a.json")["i"], "=SUM(B2:B3)");
        round_trip("csv", "a.csv");
        round_trip("tsv", "a.tsv");
        round_trip("html", "a.html");
        assert_eq!(round_trip("xls", "a.xls")["i"], "=SUM(B2:B3)");
    }

    #[test]
    fn goal_seek_and_pivot_fields() {
        let id = new_book();
        apply(id, json!([{ "op": "setMany", "sheet": 0, "r": 0, "c": 0, "rows": [["2", "=A1*5"]] }]));
        let g = call("sheet.goalSeek", &json!({ "id": id, "sheet": 0, "set": "B1", "to": 40, "change": "A1" })).unwrap();
        assert_eq!(g["ok"], true);
        assert!((g["value"].as_f64().unwrap() - 8.0).abs() < 1e-9);
        assert!(call("sheet.goalSeek", &json!({ "id": id, "sheet": 0, "set": "A1", "to": 40, "change": "B1" })).is_err());
        apply(id, json!([{ "op": "setMany", "sheet": 0, "r": 3, "c": 0, "rows": [["K", "V"], ["a", "1"], ["b", "2"], ["a", "3"]] }]));
        let f = call("sheet.pivotFields", &json!({ "id": id, "sheet": 0, "source": "A4:B7" })).unwrap();
        assert_eq!(f["fields"], json!(["K", "V"]));
        assert_eq!(f["items"][0], json!(["a", "b"]));
    }

    /// Every new feature saved as json, xlsx and ods and opened again.
    #[test]
    fn features_survive_files() {
        let id = new_book();
        apply(
            id,
            json!([
                { "op": "setMany", "sheet": 0, "r": 0, "c": 0, "rows": [["K", "V"], ["a", "1"], ["b", "2"], ["a", "3"], ["", ""], ["", ""]] },
                { "op": "group", "sheet": 0, "axis": "rows", "from": 1, "to": 2 },
                { "op": "outlineCollapse", "sheet": 0, "axis": "rows", "at": 3, "collapsed": true },
                { "op": "sparkline", "sheet": 0, "group": { "type": "column", "hiddenData": true, "items": [{ "r": 0, "c": 3, "data": "B2:B4" }] } },
                { "op": "scenario", "sheet": 0, "scenario": { "name": "Up", "cells": [{ "r": 1, "c": 1 }], "values": ["10"] } },
                { "op": "set", "sheet": 0, "r": 8, "c": 1, "input": "=E1*2" },
                { "op": "setMany", "sheet": 0, "r": 9, "c": 0, "rows": [["1"], ["2"]] },
                { "op": "dataTable", "sheet": 0, "range": "A9:B11", "colInput": "E1" },
                { "op": "set", "sheet": 0, "r": 7, "c": 1, "input": "=B10*10" },
                { "op": "pivot", "sheet": 0, "id": "", "pivot": { "source": "Sheet1!A1:B4", "r": 0, "c": 6, "rows": ["K"], "values": [{ "field": "V", "func": "sum" }] } },
                { "op": "style", "sheet": 0, "ranges": ["C1"], "patch": { "locked": false } },
                { "op": "protectSheet", "sheet": 0, "password": "pw", "allow": { "formatCells": true } },
                { "op": "protectBook", "password": "" },
            ]),
        );
        let snap = call("sheet.snapshot", &json!({ "id": id })).unwrap();
        let s = &snap["sheets"][0];
        assert_eq!(s["rowLevels"]["1"], 1);
        assert_eq!(s["collapsedRows"], json!([3]));
        assert_eq!(s["hiddenRows"], json!([1, 2]));
        assert_eq!(s["sparkValues"][0][0], json!([1, 2, 3]));
        assert_eq!(s["pivots"][0]["range"], json!({ "r1": 0, "c1": 6, "r2": 3, "c2": 7 }));
        let cell = |s: &Json, r: u64, c: u64| s["cells"].as_array().unwrap().iter().find(|x| x["r"] == r && x["c"] == c).cloned().unwrap_or(Json::Null);
        assert_eq!(cell(s, 9, 1)["v"], 2);
        assert_eq!(cell(s, 10, 1)["v"], 4);
        assert_eq!(cell(s, 9, 1)["i"], "=TABLE(,E1)");
        assert_eq!(cell(s, 7, 1)["v"], 20);
        assert_eq!(cell(s, 3, 7)["v"], 6);
        assert_eq!(snap["protection"]["structure"], true);
        // The protected sheet refuses locked cells and allows the unlocked one.
        let refused = call("sheet.apply", &json!({ "id": id, "ops": [{ "op": "set", "sheet": 0, "r": 0, "c": 0, "input": "x" }] }));
        assert_eq!(refused.unwrap_err(), "protected:cell");
        apply(id, json!([{ "op": "set", "sheet": 0, "r": 0, "c": 2, "input": "ok" }]));
        assert_eq!(call("sheet.apply", &json!({ "id": id, "ops": [{ "op": "addSheet" }] })).unwrap_err(), "protected:book");
        assert_eq!(call("sheet.apply", &json!({ "id": id, "ops": [{ "op": "insertRows", "sheet": 0, "at": 1 }] })).unwrap_err(), "protected:insertRows");
        apply(id, json!([{ "op": "style", "sheet": 0, "ranges": ["A1"], "patch": { "bold": true } }]));
        for (format, name) in [("json", "a.json"), ("xlsx", "a.xlsx"), ("ods", "a.ods")] {
            let data = call("sheet.save", &json!({ "id": id, "format": format })).unwrap();
            let b = call("sheet.open", &json!({ "name": name, "data": data })).unwrap();
            let s = &b["sheets"][0];
            assert_eq!(s["rowLevels"]["1"], 1, "{format}");
            assert_eq!(s["hiddenRows"], json!([1, 2]), "{format}");
            assert_eq!(s["protection"].is_object(), true, "{format}");
            assert_eq!(b["protection"]["structure"], true, "{format}");
            assert_eq!(cell(s, 3, 7)["v"], 6, "{format}");
            if format != "ods" {
                assert_eq!(s["collapsedRows"], json!([3]), "{format}");
                assert_eq!(s["sparkValues"][0][0], json!([1, 2, 3]), "{format}");
                assert_eq!(s["scenarios"][0]["name"], "Up", "{format}");
                assert_eq!(s["pivots"][0]["rows"], json!(["K"]), "{format}");
                assert_eq!(s["dataTables"][0]["colInput"], json!({ "r": 0, "c": 4 }), "{format}");
                assert_eq!(cell(s, 10, 1)["v"], 4, "{format}");
                assert_eq!(s["protection"]["formatCells"], true, "{format}");
            }
            // Unprotecting needs the password.
            let nid = b["id"].as_u64().unwrap();
            assert_eq!(call("sheet.apply", &json!({ "id": nid, "ops": [{ "op": "unprotectSheet", "sheet": 0, "password": "no" }] })).unwrap_err(), "protected:password");
            apply(nid, json!([{ "op": "unprotectSheet", "sheet": 0, "password": "pw" }, { "op": "unprotectBook", "password": "" }]));
        }
    }
}
