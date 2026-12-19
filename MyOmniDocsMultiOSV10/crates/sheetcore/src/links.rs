//! References to other workbooks (`[Book.xlsx]Sheet1!A1`): where those files are and what was last read of them.
//! A formula reads the kept values; `update` takes new ones from the file the page gives.

use crate::addr::{cell_name, parse_cell, Rect, MAX_COLS, MAX_ROWS};
use crate::eval::{Arr, Ctx, V};
use crate::formula::{split_name, Expr, RefExpr};
use crate::model::Doc;
use crate::value::{ErrKind, Value};
use crate::workbook::Workbook;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value as Json};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct LinkSheet {
    pub name: String,
    /// What the cells showed when they were last read ("B2" → value).
    #[serde(default)]
    pub cells: BTreeMap<String, Json>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Link {
    /// The file name, as it stands between the brackets.
    pub book: String,
    /// Where the file is (a path or an address), when that is known.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub target: String,
    #[serde(default)]
    pub sheets: Vec<LinkSheet>,
    /// Its defined names and what they refer to.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub names: BTreeMap<String, String>,
}

/// `C:\files\[Book.xlsx]Sheet1` → (folder, file name, sheet).
pub fn split(sheet: &str) -> Option<(&str, &str, &str)> {
    let (dir, rest) = sheet.split_once('[')?;
    let (book, sheet) = rest.split_once(']')?;
    Some((dir, book, sheet))
}

pub fn file_name(target: &str) -> &str {
    target.rsplit(['/', '\\']).next().unwrap_or(target)
}

fn links(doc: &Doc) -> &[Link] {
    crate::misc::book(doc).map_or(&[], |b| &b.links)
}

fn find<'a>(doc: &'a Doc, book: &str) -> Option<&'a Link> {
    links(doc).iter().find(|l| l.book.eq_ignore_ascii_case(book))
}

fn rect_of(r: &RefExpr) -> Rect {
    let b = r.b.unwrap_or(r.a);
    let (r1, r2) = r.a.row.zip(b.row).map_or((0, MAX_ROWS - 1), |(a, b)| (a.min(b), a.max(b)));
    let (c1, c2) = r.a.col.zip(b.col).map_or((0, MAX_COLS - 1), |(a, b)| (a.min(b), a.max(b)));
    Rect { r1, c1, r2, c2 }
}

/// The value of a reference into another workbook, from what was last read.
pub fn value(doc: &Doc, r: &RefExpr) -> V {
    let Some((_, book, sheet)) = r.sheet.as_deref().and_then(split) else { return V::Err(ErrKind::Ref) };
    let Some(link) = find(doc, book).filter(|l| !l.sheets.is_empty()) else {
        crate::eval::extra::unread();
        return V::Err(ErrKind::Ref);
    };
    let (a, b) = sheet.split_once(':').unwrap_or((sheet, sheet));
    let at = |n: &str| link.sheets.iter().position(|s| s.name.to_lowercase() == n.to_lowercase());
    let (Some(a), Some(b)) = (at(a), at(b)) else { return V::Err(ErrKind::Ref) };
    let rect = rect_of(r);
    if rect.area() == 1 && a == b {
        return link.sheets[a].cells.get(&cell_name(rect.r1, rect.c1)).map_or(V::Empty, |v| V::from_value(&Value::from_json(v)));
    }
    let mut data = Vec::new();
    let mut cols = 1;
    for s in &link.sheets[a.min(b)..=a.max(b)] {
        let cells: Vec<(u32, u32, &Json)> = s.cells.iter().filter_map(|(k, v)| parse_cell(k).map(|(r, c)| (r, c, v))).filter(|(r, c, _)| rect.contains(*r, *c)).collect();
        // Whole columns and rows are cut to what there is.
        let r2 = if rect.rows() > 65_536 { cells.iter().map(|x| x.0).max().unwrap_or(rect.r1) } else { rect.r2 };
        let c2 = if rect.cols() > 1_000 { cells.iter().map(|x| x.1).max().unwrap_or(rect.c1) } else { rect.c2 };
        let (h, w) = ((r2 - rect.r1 + 1) as usize, (c2 - rect.c1 + 1) as usize);
        cols = w;
        let from = data.len();
        data.resize(from + h * w, V::Empty);
        for (r, c, v) in cells {
            data[from + (r - rect.r1) as usize * w + (c - rect.c1) as usize] = V::from_value(&Value::from_json(v));
        }
    }
    let rows = data.len() / cols;
    V::arr(Arr::new(rows, cols, data))
}

/// The value of a name in another workbook (`[Book.xlsx]!Rate`).
pub fn name_value(ctx: &Ctx, n: &str) -> V {
    let Some((sheet, name)) = split_name(n) else { return V::Err(ErrKind::Name) };
    let Some((dir, book, own)) = split(&sheet) else { return V::Err(ErrKind::Name) };
    let refers = find(ctx.doc, book).and_then(|l| l.names.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|x| x.1.clone()));
    match refers.and_then(|t| crate::formula::parse(&t).ok()) {
        Some(Expr::Ref(mut r)) => {
            let s = r.sheet.take().unwrap_or_else(|| own.to_string());
            r.sheet = Some(format!("{dir}[{book}]{s}"));
            value(ctx.doc, &r)
        }
        Some(e) => ctx.eval(&e),
        None => V::Err(ErrKind::Ref),
    }
}

/// Every reference to another workbook: (folder, file, sheet, range), and the names used of one.
fn used(doc: &Doc) -> Vec<(String, String, String, Option<Rect>)> {
    let mut out = Vec::new();
    let mut see = |e: &Expr| {
        e.refs(&mut |r, _| {
            if let Some((d, b, s)) = r.sheet.as_deref().and_then(split) {
                out.push((d.to_string(), b.to_string(), s.to_string(), Some(rect_of(r))));
            }
        });
        e.walk(&mut |x| {
            if let Expr::Name(n) = x {
                if let Some((sheet, _)) = split_name(n) {
                    if let Some((d, b, s)) = split(&sheet) {
                        out.push((d.to_string(), b.to_string(), s.to_string(), None));
                    }
                }
            }
        });
    };
    for s in &doc.sheets {
        s.cells.values().filter_map(|c| c.formula.as_deref()).for_each(&mut see);
        for t in s.conditional.iter().flat_map(|r| r.values.iter()).chain(s.validation.iter().flat_map(|v| v.values.iter())) {
            if let Some(Ok(e)) = t.strip_prefix('=').filter(|t| t.contains('[')).map(crate::formula::parse) {
                see(&e);
            }
        }
    }
    doc.names.iter().filter_map(|n| n.expr.as_deref()).for_each(&mut see);
    out
}

/// The linked workbooks for the page: file, place, how many cells read it, and whether anything is kept of it.
pub fn list(doc: &Doc) -> Json {
    let mut out: Vec<(String, String, usize, bool)> = links(doc).iter().map(|l| (l.book.clone(), l.target.clone(), 0, !l.sheets.is_empty())).collect();
    for (dir, book, _, _) in used(doc) {
        match out.iter_mut().find(|l| l.0.eq_ignore_ascii_case(&book)) {
            Some(l) => {
                l.2 += 1;
                if l.1.is_empty() && !dir.is_empty() {
                    l.1 = format!("{dir}{book}");
                }
            }
            None => out.push((book.clone(), if dir.is_empty() { String::new() } else { format!("{dir}{book}") }, 1, false)),
        }
    }
    Json::Array(out.into_iter().map(|(b, t, n, k)| json!({ "book": b, "target": t, "uses": n, "read": k })).collect())
}

fn entry<'a>(wb: &'a mut Workbook, book: &str) -> &'a mut Link {
    let b = crate::misc::book_mut(&mut wb.doc);
    let i = match b.links.iter().position(|l| l.book.eq_ignore_ascii_case(book)) {
        Some(i) => i,
        None => {
            b.links.push(Link { book: book.to_string(), ..Default::default() });
            b.links.len() - 1
        }
    };
    &mut b.links[i]
}

/// Takes the values the formulas need from the file itself.
pub fn update(wb: &mut Workbook, book: &str, target: Option<&str>, name: &str, bytes: &[u8]) -> Result<(), String> {
    let mut other = crate::api::load(name, bytes, &wb.lang)?;
    other.recalc_all();
    let mut sheets: Vec<LinkSheet> = other.doc.sheets.iter().map(|s| LinkSheet { name: s.name.clone(), cells: BTreeMap::new() }).collect();
    let names: BTreeMap<String, String> = other.doc.names.iter().filter(|n| n.scope.is_none()).map(|n| (n.name.clone(), n.refers.clone())).collect();
    let keep = |sheets: &mut Vec<LinkSheet>, i: usize, rect: Rect| {
        for (r, c, cell) in other.doc.sheets[i].cells_in(crate::ops::clip_to_used(&other.doc.sheets[i], rect)) {
            if !cell.value.is_empty() {
                sheets[i].cells.insert(cell_name(r, c), cell.value.to_json());
            }
        }
    };
    for (_, b, s, rect) in used(&wb.doc) {
        if !b.eq_ignore_ascii_case(book) {
            continue;
        }
        if let Some(rect) = rect {
            let (a, z) = s.split_once(':').unwrap_or((&s, &s));
            if let (Some(a), Some(z)) = (other.doc.sheet_index(a), other.doc.sheet_index(z)) {
                for i in a.min(z)..=a.max(z) {
                    keep(&mut sheets, i, rect);
                }
            }
        }
    }
    // The cells its names stand for.
    for n in other.doc.names.iter().filter_map(|n| n.expr.as_deref()) {
        n.refs(&mut |r, _| {
            if let Some(i) = r.sheet.as_deref().map_or(Some(0), |s| other.doc.sheet_index(s)) {
                keep(&mut sheets, i, rect_of(r));
            }
        });
    }
    let l = entry(wb, book);
    l.sheets = sheets;
    l.names = names;
    if let Some(t) = target {
        l.target = t.to_string();
    }
    Ok(())
}

/// Points every reference to `book` at another file.
pub fn change_source(wb: &mut Workbook, book: &str, target: &str) {
    let new = file_name(target).to_string();
    each_in_doc(&mut wb.doc, &mut |e| rename_books(e, &|_, b| b.eq_ignore_ascii_case(book).then(|| new.clone())));
    wb.invalidate();
    let l = entry(wb, book);
    l.book = new;
    l.target = target.to_string();
}

/// Turns the cells that read `book` into their values.
pub fn break_link(wb: &mut Workbook, book: &str) {
    let reads = |e: &Expr| {
        let mut any = false;
        let mut see = |s: &str| any |= split(s).is_some_and(|x| x.1.eq_ignore_ascii_case(book));
        e.refs(&mut |r, _| see(r.sheet.as_deref().unwrap_or_default()));
        e.walk(&mut |x| {
            if let Expr::Name(n) = x {
                see(&split_name(n).map(|x| x.0).unwrap_or_default());
            }
        });
        any
    };
    for si in 0..wb.doc.sheets.len() {
        let hits: Vec<(u32, u32)> = wb.doc.sheets[si].cells.iter().filter(|(_, c)| c.formula.as_deref().is_some_and(&reads)).map(|(k, _)| *k).collect();
        for (r, c) in hits {
            crate::moreops::to_value(wb, si, r, c);
        }
    }
    wb.doc.names.retain(|n| !n.expr.as_deref().is_some_and(&reads));
    crate::misc::book_mut(&mut wb.doc).links.retain(|l| !l.book.eq_ignore_ascii_case(book));
    wb.invalidate();
}

/// Changes the book names in a formula (`f` gets the folder and the book); the folder goes when one changes.
/// Returns whether any did.
pub fn rename_books(e: &mut Expr, f: &dyn Fn(&str, &str) -> Option<String>) -> bool {
    let mut changed = false;
    let mut fix = |s: &mut String| {
        if let Some((dir, b, sheet)) = split(s) {
            if let Some(new) = f(dir, b) {
                *s = format!("[{new}]{sheet}");
                changed = true;
            }
        }
    };
    e.refs_mut(&mut |r| {
        if let Some(s) = &mut r.sheet {
            fix(s);
        }
    });
    e.walk_mut(&mut |x| {
        if let Expr::Name(n) = x {
            if let Some((mut sheet, name)) = split_name(n).map(|(s, n)| (s, n.to_string())) {
                if sheet.contains('[') {
                    fix(&mut sheet);
                    *n = format!("{}{name}", crate::formula::print_sheet_prefix(&sheet));
                }
            }
        }
    });
    changed
}

/// Changes formulas in cells, rules and names; `f` says whether it did.
pub fn each_in_doc(doc: &mut Doc, f: &mut dyn FnMut(&mut Expr) -> bool) {
    for si in 0..doc.sheets.len() {
        let hits: Vec<((u32, u32), Expr)> = doc.sheets[si]
            .cells
            .iter()
            .filter_map(|(k, c)| {
                let mut e = (**c.formula.as_ref()?).clone();
                f(&mut e).then_some((*k, e))
            })
            .collect();
        if hits.is_empty() && doc.sheets[si].conditional.is_empty() && doc.sheets[si].validation.is_empty() {
            continue;
        }
        let s = doc.sheet_mut(si);
        for (k, e) in hits {
            if let Some(c) = s.cells.get_mut(&k) {
                c.input = format!("={}", crate::formula::print(&e));
                c.formula = Some(std::sync::Arc::new(e));
            }
        }
        for t in s.conditional.iter_mut().flat_map(|r| r.texts_mut()).chain(s.validation.iter_mut().flat_map(|v| v.values.iter_mut())) {
            if let Some(Ok(mut e)) = t.strip_prefix('=').filter(|t| t.contains('[')).map(crate::formula::parse) {
                if f(&mut e) {
                    *t = format!("={}", crate::formula::print(&e));
                }
            }
        }
    }
    for n in &mut doc.names {
        if let Some(mut e) = n.expr.as_deref().cloned() {
            if f(&mut e) {
                n.refers = crate::formula::print(&e);
                n.expr = Some(std::sync::Arc::new(e));
            }
        }
    }
}

/// Every linked workbook: those known and those only a formula speaks of.
pub fn all(doc: &Doc) -> Vec<Link> {
    let mut out = links(doc).to_vec();
    for (dir, book, _, _) in used(doc) {
        if !out.iter().any(|l| l.book.eq_ignore_ascii_case(&book)) {
            let target = if dir.is_empty() { String::new() } else { format!("{dir}{book}") };
            out.push(Link { book, target, ..Default::default() });
        }
    }
    out
}

/// Takes the folders out of the formulas of a file just read; the links keep them.
pub fn settle(doc: &mut Doc) {
    if !used(doc).iter().any(|u| !u.0.is_empty()) {
        return;
    }
    let list = all(doc);
    each_in_doc(doc, &mut |e| rename_books(e, &|dir, b| (!dir.is_empty()).then(|| b.to_string())));
    crate::misc::book_mut(doc).links = list;
}

/// Whether a name stands for more than one cell.
pub fn many_cells(doc: &Doc, home: usize, name: &str) -> bool {
    let wide = |r: &RefExpr| rect_of(r).area() > 1;
    doc.name_at(home, name).and_then(|n| n.expr.as_deref()).is_some_and(|e| match e {
        Expr::Ref(r) => wide(r),
        Expr::Table(t) => t.bound.as_ref().is_some_and(wide),
        Expr::Bin(..) => true,
        _ => false,
    })
}

/// Formulas of other programs outside `arrays` follow the older rule: what it does is written out with `@`.
/// Returns whether there were any.
pub fn mark_older(doc: &mut Doc, arrays: &std::collections::HashSet<(usize, u32, u32)>) -> bool {
    let mut any = false;
    for si in 0..doc.sheets.len() {
        let mut hits = Vec::new();
        for (&(r, c), cell) in &doc.sheets[si].cells {
            let Some(f) = cell.formula.as_deref() else { continue };
            if cell.spill_size.is_some_and(|(h, w)| h * w > 1) || arrays.contains(&(si, r, c)) {
                continue;
            }
            let mut e = f.clone();
            if crate::formula::legacy::mark(&mut e, &|n| many_cells(doc, si, n)) {
                hits.push(((r, c), e));
            }
        }
        if hits.is_empty() {
            continue;
        }
        any = true;
        let s = doc.sheet_mut(si);
        for (k, e) in hits {
            if let Some(c) = s.cells.get_mut(&k) {
                c.input = format!("={}", crate::formula::print(&e));
                c.formula = Some(std::sync::Arc::new(e));
            }
        }
    }
    any
}

#[cfg(test)]
mod tests {
    use crate::eval::testutil::eval;
    use crate::value::{ErrKind, Value};
    use crate::workbook::Workbook;

    fn other() -> Vec<u8> {
        let mut wb = Workbook::new("en");
        for (r, t) in ["10", "20", "30"].iter().enumerate() {
            wb.set_input(0, r as u32, 0, t).unwrap();
        }
        wb.doc.names.push(crate::model::DefName::new("Rate", "Sheet1!$A$2"));
        wb.recalc_all();
        crate::io::xlsx::write(&wb).unwrap()
    }

    #[test]
    fn another_workbook_is_read_changed_and_let_go() {
        let mut wb = Workbook::new("en");
        wb.set_input(0, 0, 0, "=[Book.xlsx]Sheet1!A2*2").unwrap();
        wb.set_input(0, 1, 0, "=SUM('C:\\x\\[Book.xlsx]Sheet1'!A1:A3)").unwrap();
        wb.set_input(0, 2, 0, "=[Book.xlsx]!Rate+1").unwrap();
        wb.recalc_all();
        assert_eq!(wb.doc.sheets[0].value(0, 0), &Value::Err(ErrKind::Ref));
        let l = super::list(&wb.doc);
        assert_eq!((l[0]["book"].as_str(), l[0]["uses"].as_u64(), l[0]["target"].as_str()), (Some("Book.xlsx"), Some(3), Some("C:\\x\\Book.xlsx")));
        super::update(&mut wb, "Book.xlsx", Some("C:/x/Book.xlsx"), "Book.xlsx", &other()).unwrap();
        wb.recalc_all();
        assert_eq!(wb.doc.sheets[0].value(0, 0), &Value::Num(40.0));
        assert_eq!(wb.doc.sheets[0].value(1, 0), &Value::Num(60.0));
        assert_eq!(wb.doc.sheets[0].value(2, 0), &Value::Num(21.0));
        assert_eq!(eval(&wb, "=[Book.xlsx]Sheet1!A3"), Value::Num(30.0));
        // The links and their values come back from a file.
        for (kind, bytes) in [("xlsx", crate::io::xlsx::write(&wb).unwrap()), ("ods", crate::io::ods::write(&wb).unwrap())] {
            let mut back = crate::api::load(&format!("x.{kind}"), &bytes, "en").unwrap();
            back.recalc_all();
            assert_eq!(back.doc.sheets[0].get(0, 0).unwrap().input, "=[Book.xlsx]Sheet1!A2*2", "{kind}");
            assert_eq!(back.doc.sheets[0].value(1, 0), &Value::Num(60.0), "{kind}");
        }
        super::change_source(&mut wb, "Book.xlsx", "D:/new/Other book.xlsx");
        assert_eq!(wb.doc.sheets[0].get(0, 0).unwrap().input, "='[Other book.xlsx]Sheet1'!A2*2");
        super::break_link(&mut wb, "Other book.xlsx");
        wb.recalc_all();
        assert_eq!(wb.doc.sheets[0].get(0, 0).unwrap().input, "40");
        assert!(wb.doc.sheets[0].get(0, 0).unwrap().formula.is_none());
        assert_eq!(super::list(&wb.doc), serde_json::json!([]));
    }
}
