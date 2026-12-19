//! Recorded changes: who changed which cell when, from what to what, and rows, columns and sheets that came or
//! went. Kept with the workbook (misc::BookMisc); each can be accepted (it stays, decided) or rejected (undone).

use crate::model::Doc;
use crate::ops::{self, Effects};
use crate::Workbook;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value as Json};
use std::collections::{BTreeMap, BTreeSet};

/// Older changes are forgotten past this many.
const MOST: usize = 20_000;
/// Cells of deleted rows and columns that are remembered, so the deletion can be rejected.
const KEPT: usize = 20_000;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Changes {
    /// Changes are being recorded.
    pub on: bool,
    pub next: u32,
    pub list: Vec<Change>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Change {
    pub id: u32,
    /// cell | insertRows | deleteRows | insertCols | deleteCols | addSheet | deleteSheet | renameSheet
    pub kind: String,
    /// The sheet's name (it follows when the sheet is renamed).
    pub sheet: String,
    pub r: u32,
    pub c: u32,
    /// How many rows or columns.
    #[serde(skip_serializing_if = "is_zero")]
    pub n: u32,
    pub old: String,
    pub new: String,
    pub author: String,
    /// Milliseconds since 1970 (UTC).
    pub time: f64,
    /// "" (open) | accepted | rejected
    #[serde(skip_serializing_if = "String::is_empty")]
    pub state: String,
    /// What deleted rows or columns held: row, column, input.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub cells: Vec<(u32, u32, String)>,
    /// Its row or column was deleted since: the id of that change, and how far into the deleted lines it was.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub gone: Option<(u32, u32)>,
}

fn is_zero(n: &u32) -> bool {
    *n == 0
}

impl Change {
    fn open(&self) -> bool {
        self.state.is_empty()
    }

    fn rows(&self) -> bool {
        self.kind.ends_with("Rows")
    }
}

pub fn of(doc: &Doc) -> Option<&Changes> {
    crate::misc::book(doc).and_then(|b| b.changes.as_ref())
}

fn all(doc: &mut Doc) -> &mut Changes {
    crate::misc::book_mut(doc).changes.get_or_insert_with(Changes::default)
}

pub fn recording(doc: &Doc) -> bool {
    of(doc).is_some_and(|c| c.on)
}

/// Where a row or column goes when `n` lines come (or go, negative) at `at`; None: it went with them.
fn moved(i: u32, at: u32, n: i64) -> Option<u32> {
    if i < at {
        Some(i)
    } else if n < 0 && i < at + n.unsigned_abs() as u32 {
        None
    } else {
        Some((i as i64 + n) as u32)
    }
}

/// A move of rows or columns in one sheet of the workbook as it was.
struct Step {
    rows: bool,
    at: u32,
    n: i64,
}

/// Notes what `ops` changed since `before`.
pub fn record(wb: &mut Workbook, before: &Doc, list: &[Json], author: &str, time: f64) {
    let mut found: Vec<Change> = Vec::new();
    // Which sheet of before each sheet is, and what its lines went through.
    let mut homes: Vec<Option<usize>> = (0..before.sheets.len()).map(Some).collect();
    let mut steps: BTreeMap<usize, Vec<Step>> = BTreeMap::new();
    let mut names: BTreeMap<usize, String> = before.sheets.iter().enumerate().map(|(i, s)| (i, s.name.clone())).collect();
    let mut structure = false;
    let next = of(&wb.doc).map_or(0, |c| c.next);
    for op in list {
        let at = |k: &str| op.get(k).and_then(Json::as_u64).map(|v| v as usize);
        let kind = op.get("op").and_then(Json::as_str).unwrap_or("");
        let si = at("sheet").unwrap_or(usize::MAX);
        let home = homes.get(si).copied().flatten();
        match kind {
            "insertRows" | "deleteRows" | "insertCols" | "deleteCols" => {
                structure = true;
                let (rows, first, n) = (kind.ends_with("Rows"), at("at").unwrap_or(0) as u32, at("count").unwrap_or(1) as u32);
                let signed = if kind.starts_with("delete") { -(n as i64) } else { n as i64 };
                let name = home.and_then(|h| names.get(&h)).or_else(|| wb.doc.sheets.get(si).map(|s| &s.name)).cloned().unwrap_or_default();
                let mut c = Change { kind: kind.into(), sheet: name.clone(), n, ..Default::default() };
                *(if rows { &mut c.r } else { &mut c.c }) = first;
                if let Some(h) = home {
                    let gone = steps.entry(h).or_default();
                    if signed < 0 {
                        c.cells = before.sheets[h]
                            .cells
                            .iter()
                            .filter(|(_, x)| !x.input.is_empty())
                            .filter_map(|((r, cc), x)| {
                                let (r, cc) = through(gone, *r, *cc)?;
                                moved(if rows { r } else { cc }, first, signed).is_none().then(|| (r, cc, x.input.clone()))
                            })
                            .take(KEPT)
                            .collect();
                    }
                    gone.push(Step { rows, at: first, n: signed });
                }
                // What was noted before goes along.
                let id = next + found.len() as u32 + 1;
                for old in all(&mut wb.doc).list.iter_mut().chain(&mut found).filter(|x| x.sheet == name && x.open() && x.gone.is_none()) {
                    let line = if rows { &mut old.r } else { &mut old.c };
                    match moved(*line, first, signed) {
                        Some(to) => *line = to,
                        None if old.kind == "cell" => old.gone = Some((id, *line - first)),
                        None => *line = first,
                    }
                }
                found.push(c);
            }
            "addSheet" | "copySheet" => {
                structure = true;
                let place = at("at").unwrap_or(if kind == "copySheet" { si + 1 } else { homes.len() }).min(homes.len());
                homes.insert(place, None);
            }
            "deleteSheet" if si < homes.len() => {
                structure = true;
                homes.remove(si);
                if let Some(name) = home.and_then(|h| names.get(&h)) {
                    found.push(Change { kind: "deleteSheet".into(), sheet: name.clone(), ..Default::default() });
                }
            }
            "moveSheet" => {
                let (from, to) = (at("from").unwrap_or(0), at("to").unwrap_or(0));
                if from < homes.len() {
                    let h = homes.remove(from);
                    homes.insert(to.min(homes.len()), h);
                }
            }
            "renameSheet" => {
                structure = true;
                let new = op.get("name").and_then(Json::as_str).unwrap_or("").trim().to_string();
                if let Some(h) = home {
                    let old = names.insert(h, new.clone()).unwrap_or_default();
                    all(&mut wb.doc).list.iter_mut().chain(&mut found).filter(|x| x.sheet == old).for_each(|x| x.sheet = new.clone());
                    if old != new {
                        found.push(Change { kind: "renameSheet".into(), sheet: new.clone(), old, new, ..Default::default() });
                    }
                }
            }
            _ => {}
        }
    }
    for (si, sheet) in wb.doc.sheets.iter().enumerate() {
        let Some(Some(h)) = homes.get(si) else {
            found.push(Change { kind: "addSheet".into(), sheet: sheet.name.clone(), ..Default::default() });
            continue;
        };
        let was = &before.sheets[*h];
        if std::sync::Arc::ptr_eq(was, sheet) {
            continue;
        }
        let steps = steps.get(h).map_or(&[][..], |s| s);
        let old: BTreeMap<(u32, u32), &str> = was.cells.iter().filter(|(_, x)| !x.input.is_empty()).filter_map(|((r, c), x)| Some((through(steps, *r, *c)?, x.input.as_str()))).collect();
        let mut seen: BTreeSet<(u32, u32)> = BTreeSet::new();
        let mut note = |(r, c): (u32, u32), old: &str, new: &str| {
            // Formulas only written anew because their cells moved are no changes.
            if old != new && !(structure && old.starts_with('=') && new.starts_with('=')) {
                found.push(Change { kind: "cell".into(), sheet: sheet.name.clone(), r, c, old: old.into(), new: new.into(), ..Default::default() });
            }
        };
        for ((r, c), x) in sheet.cells.iter().filter(|(_, x)| !x.input.is_empty()) {
            seen.insert((*r, *c));
            note((*r, *c), old.get(&(*r, *c)).copied().unwrap_or(""), &x.input);
        }
        for (at, text) in old.iter().filter(|(at, _)| !seen.contains(at)) {
            note(*at, text, "");
        }
    }
    let changes = all(&mut wb.doc);
    for mut c in found {
        changes.next += 1;
        (c.id, c.author, c.time) = (changes.next, author.to_string(), time);
        changes.list.push(c);
    }
    let extra = changes.list.len().saturating_sub(MOST);
    changes.list.drain(..extra);
}

fn through(steps: &[Step], r: u32, c: u32) -> Option<(u32, u32)> {
    steps.iter().try_fold((r, c), |(r, c), s| if s.rows { Some((moved(r, s.at, s.n)?, c)) } else { Some((r, moved(c, s.at, s.n)?)) })
}

/// `{ op: "changes", on?, accept?: [id]|"all", reject?: [id]|"all", clear? }`
pub fn apply(wb: &mut Workbook, op: &Json, fx: &mut Effects) -> Result<(), String> {
    if let Some(on) = op.get("on").and_then(Json::as_bool) {
        all(&mut wb.doc).on = on;
    }
    if op.get("clear").and_then(Json::as_bool) == Some(true) {
        all(&mut wb.doc).list.clear();
    }
    let ids = |v: &Json, doc: &Doc| -> BTreeSet<u32> {
        match v.as_array() {
            Some(l) => l.iter().filter_map(Json::as_u64).map(|x| x as u32).collect(),
            None => of(doc).map(|c| c.list.iter().filter(|x| x.open()).map(|x| x.id).collect()).unwrap_or_default(),
        }
    };
    if let Some(v) = op.get("accept") {
        let ids = ids(v, &wb.doc);
        all(&mut wb.doc).list.iter_mut().filter(|x| x.open() && ids.contains(&x.id)).for_each(|x| x.state = "accepted".into());
    }
    if let Some(v) = op.get("reject") {
        // The newest first, so that each finds the cells as it left them.
        for id in ids(v, &wb.doc).into_iter().rev() {
            reject(wb, id)?;
        }
        fx.full = true;
    }
    Ok(())
}

fn reject(wb: &mut Workbook, id: u32) -> Result<(), String> {
    let list = &all(&mut wb.doc).list;
    let Some(at) = list.iter().position(|x| x.id == id && x.open()) else { return Ok(()) };
    let x = list[at].clone();
    let si = wb.doc.sheet_index(&x.sheet);
    let here = || si.ok_or(format!("invalid: there is no sheet {}", x.sheet));
    let mut todo: Vec<Json> = Vec::new();
    match x.kind.as_str() {
        // Its cell is not there any more.
        "cell" if x.gone.is_some() => {}
        "cell" => {
            let si = here()?;
            // Changed again since: the later change then began from what was here before.
            let later = all(&mut wb.doc).list[at + 1..].iter_mut().find(|y| y.kind == "cell" && y.state != "rejected" && (&y.sheet, y.r, y.c) == (&x.sheet, x.r, x.c));
            match later {
                Some(y) => y.old = x.old.clone(),
                None => todo.push(json!({ "op": "set", "sheet": si, "r": x.r, "c": x.c, "input": x.old, "sure": true })),
            }
        }
        "insertRows" | "insertCols" => {
            let (line, kind) = if x.rows() { (x.r, "deleteRows") } else { (x.c, "deleteCols") };
            todo.push(json!({ "op": kind, "sheet": here()?, "at": line, "count": x.n }));
            let inside = |y: &Change| y.sheet == x.sheet && y.kind == "cell" && (line..line + x.n).contains(if x.rows() { &y.r } else { &y.c });
            all(&mut wb.doc).list.iter_mut().filter(|y| y.open() && inside(y)).for_each(|y| y.state = "rejected".into());
            follow(wb, &x, line, -(x.n as i64));
        }
        "deleteRows" | "deleteCols" => {
            let si = here()?;
            let (line, kind) = if x.rows() { (x.r, "insertRows") } else { (x.c, "insertCols") };
            todo.push(json!({ "op": kind, "sheet": si, "at": line, "count": x.n }));
            todo.extend(x.cells.iter().map(|(r, c, t)| json!({ "op": "set", "sheet": si, "r": r, "c": c, "input": t, "sure": true })));
            follow(wb, &x, line, x.n as i64);
        }
        "addSheet" => todo.push(json!({ "op": "deleteSheet", "sheet": here()? })),
        "renameSheet" => {
            todo.push(json!({ "op": "renameSheet", "sheet": here()?, "name": x.old }));
            all(&mut wb.doc).list.iter_mut().filter(|y| y.sheet == x.new).for_each(|y| y.sheet = x.old.clone());
        }
        _ => return Err("invalid: a deleted sheet cannot be brought back by rejecting the change".into()),
    }
    ops::apply(wb, &todo)?;
    if let Some(y) = all(&mut wb.doc).list.iter_mut().find(|y| y.id == id) {
        y.state = "rejected".into();
    }
    Ok(())
}

/// The other open changes of the sheet move with its lines.
fn follow(wb: &mut Workbook, x: &Change, at: u32, n: i64) {
    for y in all(&mut wb.doc).list.iter_mut().filter(|y| y.id != x.id && y.open() && y.sheet == x.sheet) {
        let line = if x.rows() { &mut y.r } else { &mut y.c };
        match y.gone {
            Some((id, off)) if id == x.id => {
                *line = at + off;
                y.gone = None;
            }
            Some(_) => {}
            None => *line = moved(*line, at, n).unwrap_or(at),
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::api::call;
    use serde_json::{json, Value as Json};

    fn book() -> Json {
        let b = call("sheet.new", &json!({ "lang": "en" })).unwrap();
        apply(&b["id"], json!([{ "op": "setMany", "sheet": 0, "r": 0, "c": 0, "rows": [["a", "1"], ["b", "2"], ["c", "=B1+B2"]] }, { "op": "changes", "on": true }]));
        b["id"].clone()
    }

    fn apply(id: &Json, ops: Json) -> Json {
        call("sheet.apply", &json!({ "id": id, "ops": ops, "author": "Kim", "now": 1_700_000_000_000_f64 })).unwrap()
    }

    fn list(id: &Json) -> Vec<Json> {
        let s = call("sheet.snapshot", &json!({ "id": id })).unwrap();
        s["sheets"][0]["bookMisc"]["changes"]["list"].as_array().cloned().unwrap_or_default()
    }

    fn input(id: &Json, r: u64, c: u64) -> String {
        let s = call("sheet.snapshot", &json!({ "id": id })).unwrap();
        s["sheets"][0]["cells"].as_array().unwrap().iter().find(|x| x["r"] == r && x["c"] == c).map(|x| x["i"].as_str().unwrap_or("").to_string()).unwrap_or_default()
    }

    #[test]
    fn cells_are_noted_accepted_and_rejected() {
        let id = book();
        assert!(list(&id).is_empty(), "nothing before the recording");
        apply(&id, json!([{ "op": "set", "sheet": 0, "r": 0, "c": 1, "input": "5" }]));
        apply(&id, json!([{ "op": "set", "sheet": 0, "r": 0, "c": 1, "input": "6" }, { "op": "clear", "sheet": 0, "ranges": ["A2"] }]));
        let l = list(&id);
        let brief: Vec<String> = l.iter().map(|x| format!("{}{}:{}>{}", x["r"], x["c"], x["old"], x["new"])).collect();
        assert_eq!(brief, ["01:\"1\">\"5\"", "01:\"5\">\"6\"", "10:\"b\">\"\""]);
        assert_eq!((&l[0]["author"], &l[0]["time"]), (&json!("Kim"), &json!(1_700_000_000_000_f64)));
        // The first of two changes of a cell: the second then started from the older text.
        apply(&id, json!([{ "op": "changes", "reject": [1] }]));
        assert_eq!(input(&id, 0, 1), "6");
        apply(&id, json!([{ "op": "changes", "accept": [3] }]));
        apply(&id, json!([{ "op": "changes", "reject": "all" }]));
        assert_eq!((input(&id, 0, 1), input(&id, 1, 0)), ("1".into(), "".into()));
        let states: Vec<Json> = list(&id).iter().map(|x| x["state"].clone()).collect();
        assert_eq!(states, ["rejected", "rejected", "accepted"]);
        // Undoing takes the note back too.
        apply(&id, json!([{ "op": "set", "sheet": 0, "r": 5, "c": 5, "input": "x" }]));
        call("sheet.undo", &json!({ "id": id })).unwrap();
        assert_eq!(list(&id).len(), 3);
    }

    #[test]
    fn rows_that_come_and_go() {
        let id = book();
        apply(&id, json!([{ "op": "set", "sheet": 0, "r": 1, "c": 1, "input": "9" }]));
        apply(&id, json!([{ "op": "insertRows", "sheet": 0, "at": 0, "count": 2 }, { "op": "set", "sheet": 0, "r": 0, "c": 0, "input": "top" }]));
        let l = list(&id);
        assert_eq!((&l[0]["r"], &l[1]["kind"], &l[2]["new"], l.len()), (&json!(3), &json!("insertRows"), &json!("top"), 3), "{l:?}");
        apply(&id, json!([{ "op": "deleteRows", "sheet": 0, "at": 3, "count": 1 }]));
        assert_eq!(list(&id).len(), 4);
        apply(&id, json!([{ "op": "changes", "reject": [4] }]));
        assert_eq!((input(&id, 3, 0), input(&id, 3, 1)), ("b".into(), "9".into()));
        apply(&id, json!([{ "op": "changes", "reject": [2] }]));
        assert_eq!((input(&id, 0, 0), input(&id, 1, 1)), ("a".into(), "9".into()));
        apply(&id, json!([{ "op": "changes", "reject": "all" }]));
        assert_eq!(input(&id, 1, 1), "2");
    }

    #[test]
    fn files_keep_the_changes() {
        let id = book();
        apply(&id, json!([{ "op": "set", "sheet": 0, "r": 0, "c": 1, "input": "5" }]));
        apply(&id, json!([{ "op": "insertRows", "sheet": 0, "at": 1 }]));
        for f in ["xlsx", "ods", "xls"] {
            let data = call("sheet.save", &json!({ "id": id, "format": f })).unwrap();
            let b = call("sheet.open", &json!({ "name": format!("x.{f}"), "data": data })).unwrap();
            let c = &b["sheets"][0]["bookMisc"]["changes"];
            assert_eq!((&c["on"], c["list"].as_array().map(Vec::len)), (&json!(true), Some(2)), "{f}: {c}");
            assert_eq!(c["list"][0]["old"], "1", "{f}");
        }
    }
}
