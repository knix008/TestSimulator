//! Filter criteria, sorting and removing duplicates.
//!
//! A criterion is JSON: `{ values: [text…], dates?: [{ y, m?, d? }] }`, `{ op, value, op2?, value2?, or? }`,
//! `{ top: n, bottom?, percent? }`, `{ average: "above" | "below" }`, `{ period: "thisMonth" | "Q1" | "M3" | … }`,
//! `{ fill: "#rrggbb" | null }`, `{ font: "#rrggbb" | null }` or `{ icon: [set, n] | null }`.

use crate::addr::Rect;
use crate::cf::{self, CfOut};
use crate::dates;
use crate::eval::{compare, V};
use crate::formula::{self, adjust::offset_relative};
use crate::model::{Cell, Doc, Sheet, Style, Styles};
use crate::numfmt;
use crate::value::Value;
use crate::workbook::Workbook;
use serde_json::{json, Value as Json};
use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::sync::Arc;

type Res<T> = Result<T, String>;
type Looks = HashMap<(u32, u32), CfOut>;
/// Sheet, row, column.
type At = (usize, u32, u32);

/// Whether `text` fits a pattern in which `*` and `?` stand for any text and any character (`~` before them: themselves).
pub fn wild(text: &str, pattern: &str) -> bool {
    #[derive(PartialEq)]
    enum P {
        Any,
        One,
        Is(char),
    }
    let mut p = Vec::new();
    let mut it = pattern.chars().peekable();
    while let Some(c) = it.next() {
        p.push(match c {
            '~' if matches!(it.peek(), Some('*' | '?' | '~')) => P::Is(it.next().unwrap_or('~')),
            '*' => P::Any,
            '?' => P::One,
            c => P::Is(c),
        });
    }
    let t: Vec<char> = text.chars().collect();
    let (mut i, mut j, mut star, mut mark) = (0, 0, None, 0);
    while i < t.len() {
        match p.get(j) {
            Some(P::Any) => {
                star = Some(j);
                mark = i;
                j += 1;
            }
            Some(x) if *x == P::One || *x == P::Is(t[i]) => {
                i += 1;
                j += 1;
            }
            _ => match star {
                Some(s) => {
                    j = s + 1;
                    mark += 1;
                    i = mark;
                }
                None => return false,
            },
        }
    }
    p[j..].iter().all(|x| *x == P::Any)
}

/// What a cell looks like with its conditional formats: fill colour, text colour, icon.
fn look(sheet: &Sheet, styles: &Styles, looks: &Looks, r: u32, c: u32) -> (Option<String>, Option<String>, Option<(String, u32)>) {
    let own = sheet.get(r, c).map(|x| styles.get(x.style));
    let cf = looks.get(&(r, c));
    let of = |f: &dyn Fn(&Style) -> Option<String>| cf.and_then(|x| x.styles.iter().find_map(|s| f(styles.get(*s)))).or_else(|| own.and_then(f)).map(|c| c.to_lowercase());
    let fill = cf.and_then(|x| x.fill.clone()).or_else(|| of(&|s| s.fill.clone()));
    let font = of(&|s| s.color.clone()).filter(|c| c != "#000000");
    (fill, font, cf.and_then(|x| x.icon.clone()))
}

fn needs_looks(j: &Json) -> bool {
    j.get("fill").is_some() || j.get("font").is_some() || j.get("icon").is_some()
}

/// Whether a criterion lets a value through; `nums` are the sorted numbers of its column.
pub fn holds(crit: &Json, v: &Value, display: &str, nums: &[f64], now: f64) -> bool {
    if let Some(vals) = crit.get("values").and_then(Json::as_array) {
        let d = display.to_lowercase();
        let listed = vals.iter().any(|x| match x {
            Json::String(s) => s.to_lowercase() == d,
            Json::Number(n) => v.as_num() == n.as_f64(),
            Json::Null => display.is_empty(),
            Json::Bool(b) => *v == Value::Bool(*b),
            _ => false,
        });
        let dated = || {
            let Value::Num(n) = v else { return false };
            let (y, m, d) = dates::ymd(*n);
            let (h, mi, s, _) = dates::hms(*n);
            crit.get("dates").and_then(Json::as_array).into_iter().flatten().any(|g| {
                [("y", y), ("m", m), ("d", d), ("h", h), ("min", mi), ("s", s)].iter().all(|(k, x)| g.get(k).and_then(Json::as_i64).is_none_or(|w| w == *x))
            })
        };
        return listed || dated();
    }
    if let Some(n) = crit.get("top").and_then(Json::as_f64) {
        let Value::Num(x) = v else { return false };
        if nums.is_empty() {
            return false;
        }
        let on = |k: &str| crit.get(k).and_then(Json::as_bool) == Some(true);
        let k = if on("percent") { (nums.len() as f64 * n / 100.0).floor() } else { n }.max(1.0) as usize;
        let k = k.min(nums.len());
        return if on("bottom") { *x <= nums[k - 1] } else { *x >= nums[nums.len() - k] };
    }
    if let Some(side) = crit.get("average").and_then(Json::as_str) {
        let Value::Num(x) = v else { return false };
        let avg = nums.iter().sum::<f64>() / nums.len().max(1) as f64;
        return if side == "below" { *x < avg } else { *x > avg };
    }
    if let Some(p) = crit.get("period").and_then(Json::as_str) {
        let Value::Num(x) = v else { return false };
        let month = dates::ymd(*x).1;
        return match (p.strip_prefix('M').and_then(|n| n.parse::<i64>().ok()), p.strip_prefix('Q').and_then(|n| n.parse::<i64>().ok())) {
            (Some(m), _) => month == m,
            (_, Some(q)) => (month + 2) / 3 == q,
            _ => cf::period(p, now).is_none_or(|(a, b)| x.floor() >= a && x.floor() <= b),
        };
    }
    let one = |op: &str, target: &Json| -> bool {
        let tnum = target.as_f64().or_else(|| target.as_str().and_then(|s| numfmt::parse_number_text(s, 2000).map(|p| p.0)));
        let ttxt = target.as_str().map(|s| s.to_lowercase()).unwrap_or_else(|| target.to_string());
        let dl = display.to_lowercase();
        // Wildcards work in these too; plain words are looked for as they are.
        let like = |before: &str, after: &str| wild(&dl, &format!("{before}{ttxt}{after}"));
        match op {
            "contains" => like("*", "*"),
            "notContains" => !like("*", "*"),
            "beginsWith" => like("", "*"),
            "notBeginsWith" => !like("", "*"),
            "endsWith" => like("*", ""),
            "notEndsWith" => !like("*", ""),
            "blank" => display.is_empty(),
            "notBlank" => !display.is_empty(),
            _ => {
                let equals = matches!(op, "=" | "equal" | "<>" | "!=" | "notEqual");
                if equals && tnum.is_none() && ttxt.contains(['*', '?']) {
                    return like("", "") == matches!(op, "=" | "equal");
                }
                let ord = match (v.as_num(), tnum) {
                    (Some(x), Some(y)) => x.partial_cmp(&y),
                    (None, Some(_)) => return matches!(op, "<>" | "!=" | "notEqual"),
                    _ => Some(dl.cmp(&ttxt)),
                };
                let Some(o) = ord else { return false };
                match op {
                    ">" | "greater" => o == Ordering::Greater,
                    "<" | "less" => o == Ordering::Less,
                    ">=" | "greaterOrEqual" => o != Ordering::Less,
                    "<=" | "lessOrEqual" => o != Ordering::Greater,
                    "=" | "equal" => o == Ordering::Equal,
                    "<>" | "!=" | "notEqual" => o != Ordering::Equal,
                    _ => true,
                }
            }
        }
    };
    let Some(op) = crit.get("op").and_then(Json::as_str) else { return true };
    let first = one(op, crit.get("value").unwrap_or(&Json::Null));
    match crit.get("op2").and_then(Json::as_str) {
        Some(op2) => {
            let second = one(op2, crit.get("value2").unwrap_or(&Json::Null));
            if crit.get("or").and_then(Json::as_bool).unwrap_or(false) { first || second } else { first && second }
        }
        None => first,
    }
}

/// The rows of `body` that a set of column criteria hides.
fn hidden(sheet: &Sheet, styles: &Styles, looks: &Looks, body: Rect, columns: &BTreeMap<String, Json>, now: f64, out: &mut BTreeSet<u32>) {
    for (k, crit) in columns {
        let Ok(c) = k.parse::<u32>() else { continue };
        let mut nums: Vec<f64> = Vec::new();
        if crit.get("top").is_some() || crit.get("average").is_some() {
            nums = (body.r1..=body.r2).filter_map(|r| if let Value::Num(n) = sheet.value(r, c) { Some(*n) } else { None }).collect();
            nums.sort_by(f64::total_cmp);
        }
        for r in body.r1..=body.r2 {
            if out.contains(&r) {
                continue;
            }
            let ok = if needs_looks(crit) {
                let (fill, font, icon) = look(sheet, styles, looks, r, c);
                let same = |want: &Json, have: Option<String>| want.as_str().map(str::to_lowercase) == have;
                match (crit.get("fill"), crit.get("font"), crit.get("icon")) {
                    (Some(w), _, _) => same(w, fill),
                    (_, Some(w), _) => same(w, font),
                    (_, _, w) => w.and_then(|w| serde_json::from_value::<Option<(String, u32)>>(w.clone()).ok()).flatten() == icon,
                }
            } else {
                let d = sheet.get(r, c).map(|x| numfmt::format(&x.value, styles.num_fmt(x.style)).text).unwrap_or_default();
                holds(crit, sheet.value(r, c), &d, &nums, now)
            };
            if !ok {
                out.insert(r);
            }
        }
    }
}

/// Rows the filters of a sheet and of its tables hide.
pub fn filtered_rows(doc: &Doc, si: usize, styles: &Styles, now: f64) -> BTreeSet<u32> {
    let sheet = &doc.sheets[si];
    let mut out = BTreeSet::new();
    let mut all = sheet.filter.iter().flat_map(|f| f.columns.values()).chain(sheet.tables.iter().flat_map(|t| t.filter.values()));
    let looks = if all.any(needs_looks) { cf::compute(doc, styles, si, now) } else { Looks::new() };
    if let Some(f) = sheet.filter.as_ref().filter(|f| !f.columns.is_empty()) {
        let range = crate::ops::clip_to_used(sheet, f.range);
        if range.r2 > range.r1 {
            hidden(sheet, styles, &looks, Rect::new(range.r1 + 1, range.c1, range.r2, range.c2), &f.columns, now, &mut out);
        }
    }
    for t in &sheet.tables {
        let mut own = BTreeSet::new();
        if let Some(d) = t.data().filter(|_| !t.filter.is_empty()) {
            hidden(sheet, styles, &looks, d, &t.filter, now, &mut own);
        }
        out.extend(own);
    }
    out
}

/// The colours and icons a column shows, and how many dates, numbers and texts it has, for the menu of a filter.
pub fn column_looks(wb: &Workbook, si: usize, body: Rect, c: u32) -> Json {
    let sheet = &wb.doc.sheets[si];
    let looks = cf::compute(&wb.doc, &wb.styles, si, wb.now());
    let (mut fills, mut fonts, mut icons): (Vec<Json>, Vec<Json>, Vec<Json>) = Default::default();
    let add = |list: &mut Vec<Json>, v: Json| {
        if !list.contains(&v) {
            list.push(v);
        }
    };
    let (mut days, mut nums, mut texts) = (0, 0, 0);
    for r in body.r1..=body.r2 {
        let (fill, font, icon) = look(sheet, &wb.styles, &looks, r, c);
        add(&mut fills, json!(fill));
        add(&mut fonts, json!(font));
        add(&mut icons, json!(icon));
        match sheet.value(r, c) {
            Value::Num(_) if sheet.get(r, c).is_some_and(|x| numfmt::is_date_format(wb.styles.num_fmt(x.style))) => days += 1,
            Value::Num(_) => nums += 1,
            Value::Str(_) => texts += 1,
            _ => {}
        }
    }
    json!({ "fills": fills, "fonts": fonts, "icons": icons, "dates": days, "numbers": nums, "texts": texts })
}

// ───────────────────────── sort

/// Sort key comparison: blanks last; numbers < text < logicals; optional custom order.
fn key_cmp(a: &Value, b: &Value, asc: bool, case: bool, custom: &[String]) -> Ordering {
    match (a.is_empty(), b.is_empty()) {
        (true, true) => return Ordering::Equal,
        (true, false) => return Ordering::Greater,
        (false, true) => return Ordering::Less,
        _ => {}
    }
    let plain = || compare(&V::from_value(a), &V::from_value(b));
    let c = if !custom.is_empty() {
        let pos = |v: &Value| custom.iter().position(|x| x.to_lowercase() == v.plain_text().to_lowercase()).unwrap_or(usize::MAX);
        pos(a).cmp(&pos(b)).then_with(plain)
    } else if case {
        match (a, b) {
            (Value::Str(x), Value::Str(y)) => x.to_lowercase().cmp(&y.to_lowercase()).then_with(|| y.cmp(x)),
            _ => plain(),
        }
    } else {
        plain()
    };
    if asc { c } else { c.reverse() }
}

/// Rearranges the rows (or, with `across`, the columns) of a rectangle; formulas move like copies.
pub(crate) fn reorder(wb: &mut Workbook, si: usize, rect: Rect, order: &[u32], across: bool) -> Vec<At> {
    let sheet = wb.doc.sheet_mut(si);
    let (lo, hi, first) = if across { (rect.r1, rect.r2, rect.c1) } else { (rect.c1, rect.c2, rect.r1) };
    let at = |line: u32, k: u32| if across { (k, line) } else { (line, k) };
    let mut taken: HashMap<u32, Vec<(u32, Cell)>> = HashMap::new();
    for &l in order {
        let cells: Vec<(u32, Cell)> = (lo..=hi).filter_map(|k| sheet.cells.remove(&at(l, k)).map(|cell| (k, cell))).collect();
        taken.insert(l, cells);
    }
    let mut changed = Vec::new();
    for (i, &src) in order.iter().enumerate() {
        let dst = first + i as u32;
        let by = dst as i64 - src as i64;
        for (k, mut cell) in taken.remove(&src).unwrap_or_default() {
            if let Some(f) = cell.formula.as_ref().filter(|_| by != 0) {
                let mut e = (**f).clone();
                if offset_relative(&mut e, if across { 0 } else { by }, if across { by } else { 0 }) {
                    cell.input = format!("={}", formula::print(&e));
                    cell.formula = Some(Arc::new(e));
                }
            }
            sheet.cells.insert(at(dst, k), cell);
        }
        changed.extend((lo..=hi).map(|k| at(dst, k)).map(|(r, c)| (si, r, c)));
    }
    changed
}

struct Key {
    /// The column (or, sorting left to right, the row).
    line: u32,
    asc: bool,
    custom: Vec<String>,
    /// What colour or icon comes first (with `asc`) or last.
    look: Option<(u8, Json)>,
}

/// `{ range, header?, caseSensitive?, across?, keys: [{ col | row, asc, custom?, on?: "fill"|"font"|"icon", look? }] }`
pub(crate) fn sort(wb: &mut Workbook, si: usize, rect: Rect, op: &Json) -> Res<Vec<At>> {
    let on = |k: &str| op.get(k).and_then(Json::as_bool).unwrap_or(false);
    let (header, case, across) = (on("header"), on("caseSensitive"), on("across"));
    let (lo, hi) = if across { (rect.r1, rect.r2) } else { (rect.c1, rect.c2) };
    let mut keys: Vec<Key> = Vec::new();
    for k in op.get("keys").and_then(Json::as_array).into_iter().flatten() {
        let mut line = k.get("col").or_else(|| k.get("row")).and_then(Json::as_f64).unwrap_or(0.0) as u32;
        if line < lo && lo + line <= hi {
            line += lo;
        }
        let kind = match k.get("on").and_then(Json::as_str) {
            Some("fill") => Some(0),
            Some("font") => Some(1),
            Some("icon") => Some(2),
            _ => None,
        };
        keys.push(Key {
            line,
            asc: k.get("asc").and_then(Json::as_bool).unwrap_or(true),
            custom: k.get("custom").and_then(Json::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default(),
            look: kind.map(|n| (n, k.get("look").cloned().unwrap_or(Json::Null))),
        });
    }
    if keys.is_empty() {
        keys.push(Key { line: lo, asc: true, custom: Vec::new(), look: None });
    }
    let body = if across { Rect { c1: rect.c1 + header as u32, ..rect } } else { Rect { r1: rect.r1 + header as u32, ..rect } };
    if body.r1 > body.r2 || body.c1 > body.c2 {
        return Ok(Vec::new());
    }
    let looks = if keys.iter().any(|k| k.look.is_some()) { cf::compute(&wb.doc, &wb.styles, si, wb.now()) } else { Looks::new() };
    crate::ops::strip_spills(wb.doc.sheet_mut(si));
    let sheet = &wb.doc.sheets[si];
    let mut lines: Vec<u32> = if across { body.c1..=body.c2 } else { body.r1..=body.r2 }.collect();
    let cell_at = |line: u32, l: u32| if across { (line, l) } else { (l, line) };
    let has: Vec<HashMap<u32, bool>> = keys
        .iter()
        .map(|k| match &k.look {
            None => HashMap::new(),
            Some((kind, want)) => {
                let want = want.as_str().map_or_else(|| want.clone(), |s| json!(s.to_lowercase()));
                lines
                    .iter()
                    .map(|&l| {
                        let (r, c) = cell_at(k.line, l);
                        let (fill, font, icon) = look(sheet, &wb.styles, &looks, r, c);
                        let have = match kind {
                            0 => json!(fill),
                            1 => json!(font),
                            _ => json!(icon),
                        };
                        (l, have == want)
                    })
                    .collect()
            }
        })
        .collect();
    lines.sort_by(|&a, &b| {
        for (k, has) in keys.iter().zip(&has) {
            let o = if k.look.is_some() {
                let o = has[&b].cmp(&has[&a]);
                if k.asc { o } else { o.reverse() }
            } else {
                let v = |l: u32| {
                    let (r, c) = cell_at(k.line, l);
                    sheet.value(r, c)
                };
                key_cmp(v(a), v(b), k.asc, case, &k.custom)
            };
            if o != Ordering::Equal {
                return o;
            }
        }
        Ordering::Equal
    });
    Ok(reorder(wb, si, body, &lines, across))
}

/// Removes rows whose cells in `cols` repeat an earlier row: (cells changed, rows removed).
pub(crate) fn remove_duplicates(wb: &mut Workbook, si: usize, body: Rect, cols: &[u32]) -> (Vec<At>, usize) {
    crate::ops::strip_spills(wb.doc.sheet_mut(si));
    let sheet = &wb.doc.sheets[si];
    let key = |v: &Value| match v {
        Value::Empty => String::new(),
        Value::Num(n) => format!("n{}", crate::value::num_text(*n)),
        Value::Str(s) => format!("s{}", s.to_lowercase()),
        Value::Bool(b) => format!("b{b}"),
        Value::Err(e) => format!("e{}", e.text()),
    };
    let mut seen: HashSet<Vec<String>> = HashSet::new();
    let keep: Vec<u32> = (body.r1..=body.r2).filter(|r| seen.insert(cols.iter().map(|c| key(sheet.value(*r, *c))).collect())).collect();
    let removed = (body.r2 - body.r1 + 1) as usize - keep.len();
    if removed == 0 {
        return (Vec::new(), 0);
    }
    let end = body.r1 + keep.len() as u32;
    let mut changed = reorder(wb, si, Rect::new(body.r1, body.c1, end - 1, body.c2), &keep, false);
    let sheet = wb.doc.sheet_mut(si);
    for r in end..=body.r2 {
        for c in body.c1..=body.c2 {
            sheet.cells.remove(&(r, c));
            changed.push((si, r, c));
        }
    }
    (changed, removed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{io, Workbook};

    fn book(rows: &[&[&str]]) -> Workbook {
        let mut wb = Workbook::new("en");
        crate::ops::apply(&mut wb, &[json!({"op":"setMany","sheet":0,"r":0,"c":0,"rows":rows})]).unwrap();
        wb
    }

    fn shown(wb: &mut Workbook, col: u32, crit: Json) -> Vec<String> {
        crate::ops::apply(wb, &[json!({"op":"filter","sheet":0,"range":"A1:B9"}), json!({"op":"filterColumn","sheet":0,"col":col,"criteria":crit})]).unwrap();
        let s = &wb.doc.sheets[0];
        (1..s.extent().0).filter(|r| !s.filtered_rows.contains(r)).map(|r| s.value(r, 0).plain_text()).collect()
    }

    fn col(wb: &Workbook, c: u32) -> Vec<String> {
        let s = &wb.doc.sheets[0];
        (0..s.extent().0).map(|r| s.value(r, c).plain_text()).collect()
    }

    #[test]
    fn every_kind_of_filter() {
        let mut wb = book(&[&["n", "x"], &["a", "1"], &["b", "5"], &["c", "9"], &["d", "20"], &["e", "text"]]);
        assert_eq!(shown(&mut wb, 1, json!({"top":2})), ["c", "d"]);
        assert_eq!(shown(&mut wb, 1, json!({"top":50,"percent":true,"bottom":true})), ["a", "b"]);
        assert_eq!(shown(&mut wb, 1, json!({"average":"above"})), ["c", "d"]); // 8.75
        assert_eq!(shown(&mut wb, 1, json!({"average":"below"})), ["a", "b"]);
        assert_eq!(shown(&mut wb, 1, json!({"op":">=","value":5,"op2":"<","value2":20})), ["b", "c"]);
        assert_eq!(shown(&mut wb, 1, json!({"op":"<","value":2,"op2":">","value2":10,"or":true})), ["a", "d"]);
        assert_eq!(shown(&mut wb, 1, json!({"op":"=","value":"t?x*"})), ["e"]);
        assert_eq!(shown(&mut wb, 0, json!({"op":"<>","value":"*a*"})), ["b", "c", "d", "e"]);
        crate::ops::apply(&mut wb, &[json!({"op":"style","sheet":0,"ranges":["A3:B3"],"patch":{"fill":"#FF0000","color":"#0000ff"}})]).unwrap();
        assert_eq!(shown(&mut wb, 1, json!({"fill":"#ff0000"})), ["b"]);
        assert_eq!(shown(&mut wb, 1, json!({"font":"#0000ff"})), ["b"]);
        assert_eq!(shown(&mut wb, 1, json!({"fill":null})), ["a", "c", "d", "e"]);
        crate::ops::apply(&mut wb, &[json!({"op":"conditional","sheet":0,"index":null,"rule":{"range":{"r1":1,"c1":1,"r2":4,"c2":1},"type":"iconSet","iconSet":"3Arrows"}})]).unwrap();
        assert_eq!(shown(&mut wb, 1, json!({"icon":["3Arrows",2]})), ["d"]);
    }

    #[test]
    fn date_filters() {
        let mut wb = book(&[&["n", "x"], &["a", "2024-03-01"], &["b", "2024-04-30"], &["c", "2025-03-09"], &["d", "2023-12-31"]]);
        assert_eq!(shown(&mut wb, 1, json!({"period":"M3"})), ["a", "c"]);
        assert_eq!(shown(&mut wb, 1, json!({"period":"Q2"})), ["b"]);
        assert_eq!(shown(&mut wb, 1, json!({"values":[],"dates":[{"y":2024},{"y":2023,"m":12}]})), ["a", "b", "d"]);
        let d = dates::serial(2024, 4, 2).unwrap();
        assert!(holds(&json!({"period":"thisMonth"}), &Value::Num(d + 3.0), "", &[], d) && !holds(&json!({"period":"lastMonth"}), &Value::Num(d), "", &[], d));
    }

    #[test]
    fn filters_come_back_from_files() {
        let crits = [
            json!({"top":3.0,"bottom":true,"percent":true}),
            json!({"average":"below"}),
            json!({"period":"thisMonth"}),
            json!({"op":">","value":1.0,"op2":"<","value2":9.0}),
            json!({"op":"contains","value":"a"}),
            json!({"op":"notBlank"}),
            json!({"fill":"#ff0000"}),
            json!({"font":"#00ff00"}),
            json!({"icon":["3Arrows",1]}),
            json!({"values":["x",""],"dates":[{"y":2024,"m":3}]}),
        ];
        let mut wb = book(&[&["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"], &["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]]);
        let mut ops = vec![json!({"op":"filter","sheet":0,"range":"A1:J2"})];
        ops.extend(crits.iter().enumerate().map(|(c, x)| json!({"op":"filterColumn","sheet":0,"col":c,"criteria":x})));
        crate::ops::apply(&mut wb, &ops).unwrap();
        let want = wb.doc.sheets[0].filter.clone();
        assert_eq!(io::xlsx::read(&io::xlsx::write(&wb).unwrap()).unwrap().doc.sheets[0].filter, want);
        assert_eq!(io::read_xls(&io::xls_write::write(&wb).unwrap()).unwrap().doc.sheets[0].filter, want);
        assert_eq!(io::ods::read(&io::ods::write(&wb).unwrap()).unwrap().doc.sheets[0].filter, want);
    }

    #[test]
    fn sorts_by_colour_and_left_to_right() {
        let mut wb = book(&[&["3", "c"], &["1", "a"], &["2", "b"]]);
        crate::ops::apply(&mut wb, &[json!({"op":"style","sheet":0,"ranges":["A3:A3"],"patch":{"fill":"#ff0000"}}), json!({"op":"sort","sheet":0,"range":"A1:B3","keys":[{"col":0,"on":"fill","look":"#ff0000"},{"col":0,"asc":true}]})]).unwrap();
        assert_eq!(col(&wb, 1), ["b", "a", "c"]);
        let mut wb = book(&[&["h", "3", "1", "2"], &["k", "c", "a", "=D1*10"]]);
        crate::ops::apply(&mut wb, &[json!({"op":"sort","sheet":0,"range":"A1:D2","across":true,"header":true,"keys":[{"row":0,"asc":true}]})]).unwrap();
        let s = &wb.doc.sheets[0];
        assert_eq!((0..4).map(|c| s.value(0, c).plain_text()).collect::<Vec<_>>(), ["h", "1", "2", "3"]);
        assert_eq!((1..4).map(|c| s.value(1, c).plain_text()).collect::<Vec<_>>(), ["a", "20", "c"]);
    }

    #[test]
    fn duplicates_in_a_long_list() {
        let rows: Vec<Vec<String>> = (0..30_000).map(|i| vec![(i % 10_000).to_string(), "x".into()]).collect();
        let mut wb = Workbook::new("en");
        crate::ops::apply(&mut wb, &[json!({"op":"setMany","sheet":0,"r":0,"c":0,"rows":rows})]).unwrap();
        let fx = crate::ops::apply(&mut wb, &[json!({"op":"removeDuplicates","sheet":0,"range":"A1:B30000","header":false})]).unwrap();
        assert_eq!((fx.count, wb.doc.sheets[0].extent().0), (Some(20_000), 10_000));
        assert!(wild("a*b", "a~*b") && !wild("axb", "a~*b") && wild("axxb", "a*b"));
    }
}
