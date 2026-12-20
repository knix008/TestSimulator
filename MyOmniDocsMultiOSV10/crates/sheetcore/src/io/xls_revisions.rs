//! The change history of a shared workbook in .xls: the streams "Revision Log" and "User Names". The journal is that
//! of journal.rs. Formulas stand there as text (their tokens would need lists of their own for names and sheets); looks,
//! deleted sheets, names and macros are in our own stream only.

use super::journal::{self, Reading};
use super::xls_lite::{cfb_stream, err_of, f64_at, records, rk, u16_at, u32_at, unicode_string};
use crate::addr::Rect;
use crate::changes::{Change, Changes};
use crate::model::Doc;
use crate::numfmt::Parsed;
use crate::value::{ErrKind, Value};

pub(super) const LOG: &str = "Revision Log";
pub(super) const USERS: &str = "User Names";

const INS_DEL: u16 = 0x0137;
const HEAD: u16 = 0x0138;
const CHG_CELL: u16 = 0x013B;
const TAB_ID: u16 = 0x013D;
const REN_SHEET: u16 = 0x013E;
const MOVE: u16 = 0x0140;
const INSERT_SH: u16 = 0x014D;
const MOVE_BEGIN: u16 = 0x014E;
const MOVE_END: u16 = 0x014F;
const INS_DEL_BEGIN: u16 = 0x0150;
const INS_DEL_END: u16 = 0x0151;
const C_USR: u16 = 0x0191;
const CB_USR: u16 = 0x0192;
const USR_EXCL: u16 = 0x0194;
const FILE_LOCK: u16 = 0x0195;
const INFO: u16 = 0x0196;
const BC_USRS: u16 = 0x0197;
const USR_CHK: u16 = 0x0198;
const NOTE: u16 = 0x001C;

const ROWS: u32 = 65_536;
const COLS: u32 = 256;

fn rec(out: &mut Vec<u8>, id: u16, d: &[u8]) {
    out.extend(id.to_le_bytes());
    out.extend((d.len() as u16).to_le_bytes());
    out.extend_from_slice(d);
}

/// The common head of an entry. `size`: its size in memory.
fn head(size: u32, number: u32, kind: u16, flags: u16, sheet: u16) -> Vec<u8> {
    let mut d = Vec::new();
    d.extend(size.to_le_bytes());
    d.extend(number.to_le_bytes());
    d.extend(kind.to_le_bytes());
    d.extend(flags.to_le_bytes());
    d.extend(sheet.to_le_bytes());
    d
}

/// Characters after their number, filled up to `room` bytes (one of them says: two bytes each).
fn name(d: &mut Vec<u8>, text: &str, most: usize, room: usize) {
    let units: Vec<u16> = text.encode_utf16().take(most).collect();
    d.extend((units.len() as u16).to_le_bytes());
    let end = d.len() + room;
    d.push(1);
    d.extend(units.iter().flat_map(|u| u.to_le_bytes()));
    d.resize(end, 0);
}

fn moment(ms: f64) -> [u8; 8] {
    let day = (ms / 86_400_000.0).floor();
    let (y, m, d) = crate::dates::civil_from_days(day as i64);
    let s = ((ms - day * 86_400_000.0) / 1000.0) as u32;
    let y = (y.clamp(1900, 9999) as u16).to_le_bytes();
    [y[0], y[1], m as u8, d as u8, (s / 3600) as u8, (s / 60 % 60) as u8, (s % 60) as u8, 0]
}

/// A typed text as the content of a cell: its type, its bytes and the number format it implies.
fn content(input: &str) -> (u16, Vec<u8>, u8) {
    let text = |t: &str| {
        let units: Vec<u16> = t.encode_utf16().take(4000).collect();
        let mut d = (units.len() as u16).to_le_bytes().to_vec();
        d.push(1);
        d.extend(units.iter().flat_map(|u| u.to_le_bytes()));
        (3, d, 0)
    };
    if input.is_empty() {
        return (0, vec![], 0);
    }
    if input.starts_with('=') {
        return text(input);
    }
    if let Some(t) = input.strip_prefix('\'') {
        return text(t);
    }
    match crate::numfmt::parse_input(input, 2000) {
        Parsed::Num(n, f) => (2, n.to_le_bytes().to_vec(), f.and_then(|f| super::xlsx::builtin_id(&f)).filter(|i| *i < 50).unwrap_or(0) as u8),
        Parsed::Bool(b) => (4, vec![u8::from(b), 0], 0),
        Parsed::Err(e) => match e {
            ErrKind::Null => (4, vec![0x00, 1], 0),
            ErrKind::Div0 => (4, vec![0x07, 1], 0),
            ErrKind::Value => (4, vec![0x0F, 1], 0),
            ErrKind::Ref => (4, vec![0x17, 1], 0),
            ErrKind::Name => (4, vec![0x1D, 1], 0),
            ErrKind::Num => (4, vec![0x24, 1], 0),
            ErrKind::NA => (4, vec![0x2A, 1], 0),
            _ => text(input),
        },
        Parsed::Text(t) => text(&t),
    }
}

fn cell(number: u32, flags: u16, sheet: u16, (r, c): (u32, u32), old: &str, new: &str) -> Option<Vec<u8>> {
    if r >= ROWS || c >= COLS {
        return None;
    }
    let ((kind_old, was, _), (kind, is, format)) = (content(old), content(new));
    let mut d = head((96 + was.len() + is.len()) as u32, number, 8, flags, sheet);
    let quoted = u16::from(new.starts_with('\''));
    d.extend((kind | kind_old << 3 | quoted << 6).to_le_bytes());
    d.extend([format, 0]);
    d.extend((r as u16).to_le_bytes());
    d.extend((c as u16).to_le_bytes());
    d.extend((was.len() as u32).to_le_bytes());
    d.extend([0, 0]);
    d.extend(was);
    d.extend(is);
    // (A record holds 8224 bytes; longer texts would need records to continue it.)
    (d.len() <= 8224).then_some(d)
}

fn area(d: &mut Vec<u8>, b: &Rect) {
    for v in [b.r1, b.r2, b.c1, b.c2] {
        d.extend((v as u16).to_le_bytes());
    }
}

/// The records of one entry; None when the format has none for it.
fn entry(x: &Change, back: bool, sheet: usize, doc: &Doc, number: u32) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let tab = u16::try_from(sheet).ok()?;
    // Reviewed and accepted; or the result of taking something back.
    let flags = if back { 3 } else { u16::from(x.state == "accepted") };
    match x.kind.as_str() {
        "cell" => {
            let (old, new) = if back { (&x.new, &x.old) } else { (&x.old, &x.new) };
            rec(&mut out, CHG_CELL, &cell(number, flags, tab, (x.r, x.c), old, new)?);
        }
        "insertRows" | "insertCols" | "deleteRows" | "deleteCols" => {
            let last = if x.rows() { x.r } else { x.c } + x.n.max(1) - 1;
            let b = if x.rows() { Rect::new(x.r, 0, last, COLS - 1) } else { Rect::new(0, x.c, ROWS - 1, last) };
            if b.r2 >= ROWS || b.c2 >= COLS {
                return None;
            }
            let comes = x.kind.starts_with("insert") != back;
            let kind = u16::from(!x.rows()) | if comes { 0 } else { 2 };
            let mut d = head(64, number, kind, flags, tab);
            d.extend([0, 0]);
            area(&mut d, &b);
            d.extend([0; 4]);
            if comes {
                rec(&mut out, INS_DEL, &d);
            } else {
                rec(&mut out, INS_DEL_BEGIN, &[]);
                rec(&mut out, INS_DEL, &d);
                for (r, c, t) in x.cells.iter().filter(|_| !back) {
                    if let Some(d) = cell(0, 0, tab, (*r, *c), t, "") {
                        rec(&mut out, CHG_CELL, &d);
                    }
                }
                rec(&mut out, INS_DEL_END, &[]);
            }
        }
        "moveCells" => {
            let (home, from) = x.old.rsplit_once('!').map_or((Some(sheet), x.old.as_str()), |(s, a)| (doc.sheet_index(s.trim_matches('\'')).map(|i| i + 1), a));
            let (mut from, mut to) = (Rect::parse(from)?, Rect::parse(&x.new)?);
            let (mut source, mut at) = (u16::try_from(home?).ok()?, tab);
            if back {
                (from, to, source, at) = (to, from, at, source);
            }
            if [&from, &to].iter().any(|b| b.r2 >= ROWS || b.c2 >= COLS) {
                return None;
            }
            let mut d = head(64, number, 4, flags, at);
            area(&mut d, &from);
            area(&mut d, &to);
            d.extend(source.to_le_bytes());
            d.extend([0; 4]);
            rec(&mut out, MOVE_BEGIN, &[]);
            rec(&mut out, MOVE, &d);
            for (r, c, t) in x.cells.iter().filter(|_| !back) {
                if let Some(d) = cell(0, 0, tab, (*r, *c), t, "") {
                    rec(&mut out, CHG_CELL, &d);
                }
            }
            rec(&mut out, MOVE_END, &[]);
        }
        "addSheet" if !back => {
            let mut d = head(0x0240, number, 5, flags, tab);
            d.extend((tab - 1).to_le_bytes());
            d.extend([0, 0]);
            name(&mut d, &x.sheet, 127, 256);
            rec(&mut out, INSERT_SH, &d);
        }
        "renameSheet" => {
            let (old, new) = if back { (&x.new, &x.old) } else { (&x.old, &x.new) };
            let mut d = head(0x0240, number, 9, flags, tab);
            name(&mut d, old, 127, 255);
            name(&mut d, new, 127, 255);
            rec(&mut out, REN_SHEET, &d);
        }
        _ => return None,
    }
    Some(out)
}

/// The two streams for the workbook's changes; `tz`: minutes the clock here is ahead of UTC.
pub(super) fn write(doc: &Doc, tz: f64) -> Option<(Vec<u8>, Vec<u8>)> {
    let all = crate::changes::of(doc).filter(|c| c.on || !c.list.is_empty())?;
    let shift = tz * 60_000.0;
    let steps = journal::steps(doc, all);
    let mut number = 0u32;
    let list: Vec<(&str, f64, Vec<u8>)> = steps
        .iter()
        .filter_map(|s| {
            let x = entry(&s.x, s.back, s.sheet, doc, number + 1)?;
            number += 1;
            Some((s.x.author.as_str(), s.x.time, x))
        })
        .collect();
    let mut groups = journal::groups(&list.iter().map(|e| (e.0, e.1)).collect::<Vec<_>>(), 400);
    // The moment the workbook became shared.
    groups.insert(0, (all.list.first().map(|x| x.author.clone()).unwrap_or_default(), all.list.first().map_or(0.0, |x| x.time), 0));
    let tabs: Vec<u8> = (1..=doc.sheets.len() as u16).flat_map(u16::to_le_bytes).collect();
    let mut body = Vec::new();
    let mut entries = list.iter();
    let mut guid = [0; 16];
    for (i, (author, time, n)) in groups.iter().enumerate() {
        guid = journal::guid(body.iter().copied().chain([i as u8]).chain(author.bytes()));
        let mut d = head(u32::MAX, 0, 0x20, 0, 0xFFFF);
        d.extend(guid);
        d.extend(1200u16.to_le_bytes());
        name(&mut d, author, 54, 114);
        d.extend(moment(time + shift));
        d.extend((doc.sheets.len() as u16 + 1).to_le_bytes());
        rec(&mut body, HEAD, &d);
        rec(&mut body, TAB_ID, &tabs);
        entries.by_ref().take(*n).for_each(|e| body.extend_from_slice(&e.2));
    }
    let mut log = Vec::new();
    let mut d = vec![0x00, 0x06, 0, 0];
    // Shared, with changes in the file, recording them.
    d.extend((if number > 0 { 0b1011u16 } else { 0b1001 }).to_le_bytes());
    d.extend(guid);
    d.extend(guid);
    d.extend(number.to_le_bytes());
    d.extend((groups.len() as u32).to_le_bytes());
    d.extend([0, 0]);
    d.extend(0x7FFFu16.to_le_bytes()); // kept for so many days
    rec(&mut log, INFO, &d);
    let mut d = vec![0; 4];
    d.extend([0, 0, 0]);
    d.resize(162, 0);
    rec(&mut log, FILE_LOCK, &d);
    let mut d = vec![0; 4];
    d.extend(moment(groups[0].1 + shift));
    d.resize(162, 0);
    rec(&mut log, USR_EXCL, &d);
    log.extend(body);
    rec(&mut log, 0x000A, &[]);
    let mut users = Vec::new();
    rec(&mut users, C_USR, &[0, 0]);
    rec(&mut users, USR_CHK, &[0x00, 0x06, 0, 0]);
    rec(&mut users, CB_USR, &[0; 512]);
    rec(&mut users, BC_USRS, &[0, 0]);
    Some((log, users))
}

/// The content of a cell at `at` in an entry as typed, and how many bytes it takes; `formula`: reads the tokens.
fn typed(d: &[u8], at: usize, kind: u16, format: &str, quoted: bool, formula: &dyn Fn(&[u8]) -> Option<String>) -> Option<String> {
    let shown = |v: Value| crate::io::input_for_value(&v, format);
    Some(match kind {
        0 => String::new(),
        1 => shown(Value::Num(rk(u32_at(d, at)))),
        2 => shown(Value::Num(f64_at(d, at))),
        3 => {
            // With runs of fonts and phonetic text: their sizes stand before the characters.
            let flags = d.get(at + 2).copied().unwrap_or(0);
            let skip = if flags & 8 != 0 { 2 } else { 0 } + if flags & 4 != 0 { 4 } else { 0 };
            let n = u16_at(d, at) as usize;
            let from = at + 3 + skip;
            let t = if flags & 1 != 0 {
                String::from_utf16_lossy(&(0..n).take_while(|i| from + i * 2 + 2 <= d.len()).map(|i| u16_at(d, from + i * 2)).collect::<Vec<_>>())
            } else {
                d.get(from..(from + n).min(d.len())).unwrap_or(&[]).iter().map(|b| *b as char).collect()
            };
            // Our own write formulas as text.
            if t.starts_with('=') && crate::formula::parse(&t[1..]).is_ok() && !quoted {
                t
            } else if quoted {
                format!("'{t}")
            } else {
                shown(Value::Str(t))
            }
        }
        4 if d.get(at + 1) == Some(&1) => shown(Value::Err(err_of(*d.get(at)?))),
        4 => shown(Value::Bool(d.get(at)? != &0)),
        5 => format!("={}", formula(d.get(at..)?)?),
        _ => return None,
    })
}

fn rect_at(d: &[u8], at: usize) -> Option<Rect> {
    (d.len() >= at + 8).then(|| Rect::new(u16_at(d, at).into(), (u16_at(d, at + 4) & 0xFF).into(), u16_at(d, at + 2).into(), (u16_at(d, at + 6) & 0xFF).into()))
}

/// The history of a file; `sheets`: their names by their ids, `formula`: the text of the tokens of a formula in a cell.
pub(super) fn read(file: &[u8], sheets: &dyn Fn(u16) -> Option<String>, formula: &dyn Fn(&[u8], (u32, u32)) -> Option<String>) -> Option<Changes> {
    let stream = cfb_stream(file, &[LOG]).ok()?;
    let mut to = Reading::default();
    to.book.local = true;
    let (mut author, mut time) = (String::new(), 0.0);
    // Cells that belong to the deletion or the move before them.
    let mut nested = false;
    for (_, kind, d) in records(&stream) {
        if kind == INFO {
            to.book.on = u16_at(d, 4) & 8 != 0;
            continue;
        }
        if matches!(kind, INS_DEL_BEGIN | MOVE_BEGIN | INS_DEL_END | MOVE_END) {
            nested = false;
            continue;
        }
        if kind == HEAD {
            nested = false;
            let wide = d.get(34).copied().unwrap_or(0) & 1 != 0;
            let n = (u16_at(d, 32) as usize).min(if wide { 56 } else { 113 });
            author = unicode_string(&[&(n as u16).to_le_bytes()[..], d.get(34..).unwrap_or(&[])].concat(), 0, true);
            let at = |i: usize| f64::from(d.get(148 + i).copied().unwrap_or(0));
            let (y, m, day) = (i64::from(u16_at(d, 148)), (at(2) as i64).clamp(1, 12), (at(3) as i64).clamp(1, 31));
            time = if y < 1900 { 0.0 } else { crate::dates::days_from_civil(y, m, day) as f64 * 86_400_000.0 + ((at(4) * 60.0 + at(5)) * 60.0 + at(6)) * 1000.0 };
            continue;
        }
        if d.len() < 14 || kind == NOTE {
            continue;
        }
        let flags = u16_at(d, 10);
        let Some(sheet) = sheets(u16_at(d, 12)) else { continue };
        let mut c = Change { sheet: sheet.clone(), author: author.clone(), time, ..Default::default() };
        match kind {
            CHG_CELL if d.len() >= 28 => {
                let bits = u16_at(d, 14);
                let (r, col) = (u32::from(u16_at(d, 18)), u32::from(u16_at(d, 20) & 0xFF));
                // (Differential formats would stand before the values.)
                if bits & 0x0300 == 0x0100 || bits & 0x3000 == 0x1000 {
                    continue;
                }
                let size = u32_at(d, 22) as usize;
                let format = super::xlsx::builtin_format(d[16].into()).unwrap_or("");
                let tokens = |b: &[u8]| formula(b, (r, col));
                let old = typed(d, 28, bits >> 3 & 7, "", false, &tokens);
                let new = typed(d, 28 + size, bits & 7, format, bits & 0x40 != 0, &tokens);
                let (Some(old), Some(new)) = (old, new) else { continue };
                if nested {
                    if let Some(x) = to.book.list.last_mut() {
                        x.cells.extend(Some((r, col, if old.is_empty() { new } else { old })).filter(|c| !c.2.is_empty()));
                    }
                    continue;
                }
                if old == new {
                    continue;
                }
                (c.kind, c.r, c.c, c.old, c.new) = ("cell".into(), r, col, old, new);
            }
            INS_DEL => {
                let Some(b) = rect_at(d, 16) else { continue };
                let Some(kind) = ["insertRows", "insertCols", "deleteRows", "deleteCols"].get(u16_at(d, 8) as usize) else { continue };
                let rows = kind.ends_with("Rows");
                (c.kind, c.n) = (kind.to_string(), if rows { b.rows() } else { b.cols() });
                *(if rows { &mut c.r } else { &mut c.c }) = if rows { b.r1 } else { b.c1 };
            }
            MOVE => {
                let (Some(from), Some(b)) = (rect_at(d, 14), rect_at(d, 22)) else { continue };
                (c.kind, c.r, c.c, c.old, c.new) = ("moveCells".into(), b.r1, b.c1, from.a1(), b.a1());
                if let Some(home) = sheets(u16_at(d, 30)).filter(|s| *s != sheet) {
                    c.old = format!("'{home}'!{}", c.old);
                }
            }
            INSERT_SH => c.kind = "addSheet".into(),
            REN_SHEET if d.len() > 271 => {
                let (old, new) = (unicode_string(d, 14, true), unicode_string(d, 271, true));
                (c.kind, c.old, c.new) = ("renameSheet".into(), journal::sheet_name(&old), journal::sheet_name(&new));
            }
            _ => continue,
        }
        let holds = c.kind.starts_with("delete") || c.kind == "moveCells";
        let id = to.add(c, flags & 2 != 0);
        nested = holds && id.is_some();
        if let Some(id) = id.filter(|_| flags & 3 == 1) {
            to.accept(id);
        }
    }
    to.done()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::api::call;
    use crate::util::{b64, unb64};
    use serde_json::{json, Value as Json};

    fn changes(b: &Json) -> Vec<Json> {
        let s = call("sheet.snapshot", &json!({ "id": b["id"] })).unwrap();
        s["sheets"][0]["bookMisc"]["changes"]["list"].as_array().cloned().unwrap_or_default()
    }

    /// The streams say the history to programs that do not know our own one.
    #[test]
    fn the_streams_of_a_shared_workbook() {
        let b = call("sheet.new", &json!({ "lang": "en" })).unwrap();
        let mut now = 1_700_000_000_000_f64;
        let mut apply = |ops: Json| {
            now += 1000.0;
            call("sheet.apply", &json!({ "id": b["id"], "ops": ops, "author": "김 Lee", "now": now, "tz": 540 })).unwrap();
        };
        apply(json!([{ "op": "setMany", "sheet": 0, "r": 0, "c": 0, "rows": [["a", "1"], ["b", "2"], ["c", "=B1+B2"]] }, { "op": "changes", "on": true }]));
        apply(json!([{ "op": "set", "sheet": 0, "r": 1, "c": 1, "input": "20%" }]));
        apply(json!([{ "op": "insertRows", "sheet": 0, "at": 0, "count": 2 }]));
        apply(json!([{ "op": "set", "sheet": 0, "r": 4, "c": 1, "input": "=B3*2" }, { "op": "set", "sheet": 0, "r": 0, "c": 0, "input": "'007" }]));
        apply(json!([{ "op": "deleteRows", "sheet": 0, "at": 3, "count": 1 }]));
        apply(json!([{ "op": "renameSheet", "sheet": 0, "name": "자료" }, { "op": "addSheet", "name": "Extra", "at": 1 }]));
        apply(json!([{ "op": "set", "sheet": 0, "r": 5, "c": 0, "input": "TRUE" }]));
        apply(json!([{ "op": "set", "sheet": 0, "r": 6, "c": 0, "input": "#N/A" }]));
        apply(json!([{ "op": "changes", "accept": [1], "reject": [8] }]));
        let was = changes(&b);
        let data = call("sheet.save", &json!({ "id": b["id"], "format": "xls" })).unwrap();
        let file = unb64(data.as_str().unwrap()).unwrap();
        let log = cfb_stream(&file, &[LOG]).unwrap();
        // Every record is as long as the format says.
        for (_, kind, d) in records(&log) {
            let n = match kind {
                INFO => 50,
                FILE_LOCK | USR_EXCL => 162,
                HEAD => 158,
                INS_DEL => 28,
                REN_SHEET => 528,
                INSERT_SH => 276,
                _ => continue,
            };
            assert_eq!(d.len(), n, "{kind:#06x}");
        }
        assert_eq!(cfb_stream(&file, &[USERS]).unwrap().len(), 6 + 8 + 516 + 6);
        let names = |i: u16| [None, Some("자료".to_string()), Some("Extra".to_string())].get(i as usize).cloned().flatten();
        let found = read(&file, &names, &|_, _| None).unwrap();
        assert!(found.on && found.local);
        for (a, b) in was.iter().zip(&found.list) {
            let b = serde_json::to_value(b).unwrap();
            for k in ["kind", "sheet", "r", "c", "n", "new", "author", "state", "gone"] {
                assert_eq!(a[k], b[k], "{k}: {a} {b}");
            }
            assert!((a["time"].as_f64().unwrap() + 540.0 * 60_000.0 - b["time"].as_f64().unwrap()).abs() < 1000.0);
        }
        assert_eq!((found.list.len(), found.list[4].cells.len()), (was.len(), 2));
        // With our own stream everything is exact.
        let again = call("sheet.open", &json!({ "name": "x.xls", "data": b64(&file), "tz": 540, "now": 1 })).unwrap();
        assert_eq!(changes(&again), was);
        // Damaged logs do no harm.
        for i in (0..log.len()).step_by(7) {
            let mut bad = log.clone();
            bad[i] ^= 0xFF;
            for part in [&bad[..], &log[..i]] {
                let file = super::super::xls_cfb::write(&[super::super::xls_cfb::Stream::root(LOG, part)]);
                let _ = read(&file, &names, &|_, _| None);
            }
        }
    }
}
