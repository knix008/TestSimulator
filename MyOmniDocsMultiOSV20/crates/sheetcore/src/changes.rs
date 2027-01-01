//! Recorded changes: who changed which cell when, from what to what, and rows, columns and sheets that came or
//! went, the looks of cells, and macros (told by the page, which keeps them). Kept with the workbook (misc::BookMisc);
//! each can be accepted (it stays, decided) or rejected (undone).

use crate::model::{DefName, Doc, Sheet, Style, Styles};
use crate::ops::{self, Effects};
use crate::Workbook;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value as Json};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

/// Older changes are forgotten past this many.
pub(crate) const MOST: usize = 20_000;
/// Cells of deleted rows and columns that are remembered, so the deletion can be rejected.
const KEPT: usize = 20_000;
/// A deleted sheet with more cells than this is not remembered.
const KEPT_SHEET: usize = 500_000;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Changes {
    /// Changes are being recorded.
    pub on: bool,
    pub next: u32,
    pub list: Vec<Change>,
    /// The times are the clock of the writer (a file says no zone): the page's own zone is still to be taken off.
    #[serde(skip)]
    pub local: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Change {
    pub id: u32,
    /// cell | insertRows | deleteRows | insertCols | deleteCols | addSheet | deleteSheet | renameSheet |
    /// format (`n` cells, `new`: which parts of their look) | macro (`old` and `new`: added, changed or removed; its name)
    /// Only in files of other programs: moveCells (`old`: from where, `new`: to where, as it was then; `r`, `c`: where
    /// they are) | note (`old`: add or delete) | name (`name`: from `old` to `new`)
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
    /// The defined name that was changed.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub name: String,
    /// What deleted rows or columns (or the place cells were moved to) held: row, column, input.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub cells: Vec<(u32, u32, String)>,
    /// Its row or column was deleted since: the id of that change, and how far into the deleted lines it was.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub gone: Option<(u32, u32)>,
    /// Inserted lines that were deleted since: the id of that change, how many, how far into the deleted lines.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub cut: Vec<(u32, u32, u32)>,
    /// Remembered cells of deleted rows whose column was deleted since (or the other way round): the id of that
    /// change, how far into the deleted lines, how far into these lines, input.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub lost: Vec<(u32, u32, u32, String)>,
    /// How cells looked before: first row and column, last row and column (whole columns and rows to the very end).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub looks: Vec<([u32; 4], Style)>,
    /// The deleted sheet.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kept: Option<KeptSheet>,
}

/// A deleted sheet and what its going broke, so that it can come back.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct KeptSheet {
    pub at: usize,
    /// A workbook of this sheet only, as json::save writes it, deflated, in base64.
    pub book: String,
    /// Formulas of other sheets: sheet, row, column, as they were, as they became.
    pub refs: Vec<(String, u32, u32, String, String)>,
    /// Names: name, sheet it belongs to, what it meant.
    pub names: Vec<(String, Option<String>, String)>,
}

fn is_zero(n: &u32) -> bool {
    *n == 0
}

impl Change {
    fn open(&self) -> bool {
        self.state.is_empty()
    }

    /// Macros, and sheets too large to be remembered, do not come back.
    fn can_reject(&self) -> bool {
        match self.kind.as_str() {
            "macro" | "note" => false,
            "deleteSheet" => self.kept.is_some(),
            "format" => !self.looks.is_empty(),
            _ => true,
        }
    }

    pub(crate) fn rows(&self) -> bool {
        self.kind.ends_with("Rows")
    }

    /// Rows or columns that came or went: where, and how many (negative: went).
    pub(crate) fn lines(&self) -> Option<(u32, i64)> {
        let at = if self.rows() { self.r } else { self.c };
        match self.kind.as_str() {
            "insertRows" | "insertCols" => Some((at, self.n as i64)),
            "deleteRows" | "deleteCols" => Some((at, -(self.n as i64))),
            _ => None,
        }
    }

    /// The change goes along when `n` lines come (or go, negative) at `first` by the change `id`. When that change
    /// is taken back, what it took comes back too.
    pub(crate) fn shift(&mut self, rows: bool, first: u32, n: i64, id: u32) {
        let own = match self.kind.as_str() {
            "cell" | "format" | "note" | "moveCells" => true,
            k if k.ends_with("Rows") => rows,
            k if k.ends_with("Cols") => !rows,
            _ => return,
        };
        let is_lines = self.lines().is_some();
        let count = self.n;
        let mut by = 0i64;
        if own {
            let line = if rows { &mut self.r } else { &mut self.c };
            let old = *line;
            match self.gone {
                Some((i, off)) if i == id && n > 0 => {
                    *line = first + off;
                    self.gone = None;
                    self.cut.retain(|c| c.0 != id);
                }
                Some(_) => {}
                None => {
                    if n < 0 && self.kind.starts_with("insert") {
                        let end = first + n.unsigned_abs() as u32;
                        let took = (old + count).min(end).saturating_sub(old.max(first));
                        if took > 0 {
                            self.cut.push((id, took, old.saturating_sub(first)));
                        }
                        // What is left of the lines begins where the others went.
                        let left = count.saturating_sub(self.cut.iter().map(|c| c.1).sum());
                        match moved(old, first, n) {
                            Some(to) => *line = to,
                            None => {
                                self.gone = (left == 0).then_some((id, old - first));
                                *line = first;
                            }
                        }
                    } else if let Some(i) = self.cut.iter().position(|c| n > 0 && c.0 == id) {
                        // The lines come back as a piece of these.
                        let (_, _, off) = self.cut.remove(i);
                        if old >= first {
                            *line = first + off;
                        }
                    } else {
                        match moved(old, first, n) {
                            Some(to) => *line = to,
                            None => {
                                if self.kind != "format" {
                                    self.gone = Some((id, old - first));
                                }
                                *line = first;
                            }
                        }
                    }
                }
            }
            by = *line as i64 - old as i64;
        }
        if is_lines && own {
            for c in &mut self.cells {
                let i = if rows { &mut c.0 } else { &mut c.1 };
                *i = (*i as i64 + by).max(0) as u32;
            }
        } else if !self.cells.is_empty() || !self.lost.is_empty() {
            let line = if rows { self.c } else { self.r };
            let lost = &mut self.lost;
            self.cells.retain_mut(|c| {
                let (i, other) = if rows { (&mut c.0, c.1) } else { (&mut c.1, c.0) };
                match moved(*i, first, n) {
                    Some(to) => *i = to,
                    None => {
                        lost.push((id, *i - first, other.saturating_sub(line), std::mem::take(&mut c.2)));
                        return false;
                    }
                }
                true
            });
            if n > 0 {
                for (_, off, other, text) in lost.extract_if(.., |l| l.0 == id) {
                    let (a, b) = (first + off, line + other);
                    self.cells.push(if rows { (a, b, text) } else { (b, a, text) });
                }
            }
        }
        self.move_looks(rows, first, n);
    }

    /// The remembered looks go along when lines come or go.
    fn move_looks(&mut self, rows: bool, at: u32, n: i64) {
        let last = if rows { crate::addr::MAX_ROWS } else { crate::addr::MAX_COLS } - 1;
        self.looks.retain_mut(|(b, _)| {
            let (a, z) = if rows { (0, 2) } else { (1, 3) };
            if b[a] == 0 && b[z] == last {
                return true;
            }
            let gone = n.unsigned_abs() as u32;
            // Lines inserted inside a piece belong to it; deleted ones are cut out of it.
            let (from, to) = if n > 0 {
                (if b[a] >= at { b[a] + gone } else { b[a] }, if b[z] >= at { b[z] + gone } else { b[z] })
            } else {
                let cut = |i: u32| if i < at { i } else { i.saturating_sub(gone).max(at) };
                let z1 = cut(b[z] + 1);
                if z1 <= cut(b[a]) {
                    return false;
                }
                (cut(b[a]), z1 - 1)
            };
            (b[a], b[z]) = (from.min(last), to.min(last));
            true
        });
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
                all(&mut wb.doc).list.iter_mut().chain(&mut found).filter(|x| x.sheet == name).for_each(|x| x.shift(rows, first, signed, id));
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
                    let kept = home.and_then(|h| keep(wb, before, h, si));
                    found.push(Change { kind: "deleteSheet".into(), sheet: name.clone(), kept, ..Default::default() });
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
        found.extend(looks(&wb.styles, was, sheet, steps));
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

/// What a sheet needs to come back after it was deleted (`h`: in `before`, `at`: where it stood).
fn keep(wb: &Workbook, before: &Doc, h: usize, at: usize) -> Option<KeptSheet> {
    use std::io::Write;
    let mut sheet = (*before.sheets[h]).clone();
    if sheet.cells.len() > KEPT_SHEET {
        return None;
    }
    let name = sheet.name.clone();
    sheet.misc.book = None;
    let doc = Doc { sheets: vec![Arc::new(sheet)], names: vec![], props: Default::default(), active: 0, protection: None };
    let alone = crate::json::save(&Workbook::from_doc(doc, wb.styles.clone(), &wb.lang));
    let mut z = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
    z.write_all(&alone).ok()?;
    let book = crate::util::b64(&z.finish().ok()?);
    let mut refs = Vec::new();
    for was in before.sheets.iter().filter(|s| s.name != name) {
        let Some(now) = wb.doc.sheet_index(&was.name).map(|i| &wb.doc.sheets[i]) else { continue };
        if Arc::ptr_eq(was, now) {
            continue;
        }
        for ((r, c), x) in now.cells.iter().filter(|(_, x)| x.input.starts_with('=') && x.input.contains("#REF!")) {
            if let Some(y) = was.get(*r, *c).filter(|y| y.input != x.input) {
                refs.push((was.name.clone(), *r, *c, y.input.clone(), x.input.clone()));
            }
        }
    }
    let now = |n: &DefName| wb.doc.names.iter().find(|m| m.name == n.name && m.scope == n.scope);
    let names = before.names.iter().filter(|n| now(n).is_none_or(|m| m.refers != n.refers)).map(|n| (n.name.clone(), n.scope.clone(), n.refers.clone())).collect();
    Some(KeptSheet { at, book, refs, names })
}

/// Puts a deleted sheet back; gives its name (another one when its own is taken).
fn bring_back(wb: &mut Workbook, k: &KeptSheet) -> Result<String, String> {
    use std::io::Read;
    let mut text = Vec::new();
    flate2::read::DeflateDecoder::new(&crate::util::unb64(&k.book)?[..]).read_to_end(&mut text).map_err(|e| e.to_string())?;
    let alone = crate::json::load(&text, &wb.lang)?;
    let mut sheet = (*alone.doc.sheets[0]).clone();
    let map: Vec<u32> = alone.styles.list.iter().map(|s| wb.styles.add(s.clone())).collect();
    let to = |s: &mut u32| *s = map.get(*s as usize).copied().unwrap_or(0);
    sheet.cells.values_mut().for_each(|c| to(&mut c.style));
    sheet.col_styles.values_mut().chain(sheet.row_styles.values_mut()).for_each(to);
    for rule in &sheet.conditional {
        ops::register_rule_style(&mut wb.styles, rule);
    }
    let own = sheet.name.clone();
    let mut n = 1;
    while wb.doc.sheet_index(&sheet.name).is_some() {
        n += 1;
        sheet.name = format!("{own} ({n})");
    }
    let name = sheet.name.clone();
    let at = k.at.min(wb.doc.sheets.len());
    let book = crate::misc::book(&wb.doc).cloned();
    wb.doc.sheets.insert(at, Arc::new(sheet));
    if wb.doc.active >= at {
        wb.doc.active += 1;
    }
    // Formulas and names it took along, where nobody has changed them since.
    for (sheet, r, c, was, became) in &k.refs {
        if let Some(i) = wb.doc.sheet_index(sheet).filter(|i| wb.doc.sheets[*i].get(*r, *c).is_some_and(|x| x.input == *became)) {
            let _ = wb.set_input(i, *r, *c, was);
        }
    }
    for (n, scope, refers) in &k.names {
        let old = DefName::new(n, refers).scoped(scope.clone());
        match wb.doc.names.iter_mut().find(|m| m.name == *n && m.scope == *scope) {
            Some(m) if m.refers.contains("#REF!") => *m = DefName { comment: m.comment.clone(), ..old },
            Some(_) => {}
            None => wb.doc.names.push(old),
        }
    }
    crate::misc::keep_book_on_first(&mut wb.doc, book);
    wb.invalidate();
    wb.recalc_all();
    Ok(name)
}

/// Which parts of a look differ: font, fill, border, number, alignment, protection.
fn parts(a: &Style, b: &Style) -> BTreeSet<&'static str> {
    let (x, y) = (serde_json::to_value(a).unwrap_or_default(), serde_json::to_value(b).unwrap_or_default());
    let keys: BTreeSet<&String> = [&x, &y].iter().filter_map(|v| v.as_object()).flat_map(|o| o.keys()).collect();
    keys.into_iter()
        .filter(|k| x.get(k.as_str()) != y.get(k.as_str()))
        .filter_map(|k| {
            Some(match k.as_str() {
                "fill" | "fillTheme" | "pattern" | "gradient" => "fill",
                "border" => "border",
                "numFmt" => "number",
                "hAlign" | "vAlign" | "wrap" | "indent" | "rotate" | "shrink" | "readOrder" => "alignment",
                "locked" | "hidden" => "protection",
                "styleName" => return None,
                _ => "font",
            })
        })
        .collect()
}

/// The change of the looks between two states of a sheet, if any.
fn looks(styles: &Styles, was: &Sheet, now: &Sheet, steps: &[Step]) -> Option<Change> {
    let mut kinds: BTreeSet<&'static str> = BTreeSet::new();
    let mut seen: BTreeMap<(u32, u32), BTreeSet<&'static str>> = BTreeMap::new();
    let mut differ = |a: u32, b: u32| seen.entry((a, b)).or_insert_with(|| if a == b { BTreeSet::new() } else { parts(styles.get(a), styles.get(b)) }).clone();
    // Cell by cell: what it looked like.
    let mut cells: BTreeMap<(u32, u32), u32> = BTreeMap::new();
    let mut look = |at: (u32, u32), a: u32, old: &str, new: &str| {
        let d = differ(a, now.style_of(at.0, at.1));
        // What is typed brings its number format along: no change of its own.
        if !d.is_empty() && (old == new || d.iter().any(|k| *k != "number")) && cells.len() < KEPT {
            kinds.extend(d);
            cells.insert(at, a);
        }
    };
    let input = |x: Option<&crate::model::Cell>| x.map_or(String::new(), |x| x.input.clone());
    let mut before: BTreeSet<(u32, u32)> = BTreeSet::new();
    for (&(r, c), x) in &was.cells {
        if let Some(at) = through(steps, r, c) {
            before.insert(at);
            look(at, x.style, &x.input, &input(now.get(at.0, at.1)));
        }
    }
    if steps.is_empty() {
        for (&(r, c), x) in now.cells.iter().filter(|(at, _)| !before.contains(at)) {
            look((r, c), was.base_style(r, c), "", &x.input);
        }
    }
    let mut out: Vec<([u32; 4], u32)> = Vec::new();
    for (&(r, c), &s) in &cells {
        match out.last_mut() {
            Some((b, t)) if *t == s && b[0] == r && b[3] + 1 == c => b[3] = c,
            _ => out.push(([r, c, r, c], s)),
        }
    }
    // The same stretch in the row below: one piece.
    let mut pieces: Vec<([u32; 4], u32)> = Vec::new();
    for (b, s) in out {
        match pieces.iter_mut().rev().take(64).find(|(p, t)| *t == s && p[2] + 1 == b[0] && (p[1], p[3]) == (b[1], b[3])) {
            Some((p, _)) => p[2] = b[2],
            None => pieces.push((b, s)),
        }
    }
    let mut n = cells.len() as u32;
    if steps.is_empty() {
        for (rows, a, b) in [(false, &was.col_styles, &now.col_styles), (true, &was.row_styles, &now.row_styles)] {
            for i in a.keys().chain(b.keys()).copied().collect::<BTreeSet<u32>>() {
                let (x, y) = (a.get(&i).copied().unwrap_or(0), b.get(&i).copied().unwrap_or(0));
                let d = differ(x, y);
                if d.is_empty() {
                    continue;
                }
                kinds.extend(d);
                n += 1;
                let (last_r, last_c) = (crate::addr::MAX_ROWS - 1, crate::addr::MAX_COLS - 1);
                pieces.push((if rows { [i, 0, i, last_c] } else { [0, i, last_r, i] }, x));
            }
        }
    }
    let first = pieces.first()?.0;
    Some(Change {
        kind: "format".into(),
        sheet: now.name.clone(),
        r: first[0],
        c: first[1],
        n,
        new: kinds.into_iter().collect::<Vec<_>>().join(","),
        looks: pieces.into_iter().map(|(b, s)| (b, styles.get(s).clone())).collect(),
        ..Default::default()
    })
}

/// Gives cells the look they had, but for those a later change gave another: that one then began from here.
fn unlook(wb: &mut Workbook, si: usize, x: &Change, at: usize) {
    let meet = |a: &[u32; 4], b: &[u32; 4]| {
        let m = [a[0].max(b[0]), a[1].max(b[1]), a[2].min(b[2]), a[3].min(b[3])];
        (m[0] <= m[2] && m[1] <= m[3]).then_some(m)
    };
    let mut later: Vec<[u32; 4]> = Vec::new();
    for y in all(&mut wb.doc).list[at + 1..].iter_mut().filter(|y| y.kind == "format" && y.state != "rejected" && y.sheet == x.sheet) {
        let theirs: Vec<[u32; 4]> = y.looks.iter().map(|l| l.0).collect();
        // The last word about a cell counts (see below), so these go behind.
        let more: Vec<_> = x.looks.iter().flat_map(|(b, s)| theirs.iter().filter_map(|t| meet(t, b)).map(|m| (m, s.clone())).collect::<Vec<_>>()).filter(|(m, _)| !later.contains(m)).collect();
        y.looks.extend(more);
        later.extend(theirs);
    }
    let (last_r, last_c) = (crate::addr::MAX_ROWS - 1, crate::addr::MAX_COLS - 1);
    for (b, s) in &x.looks {
        let id = wb.styles.add(s.clone());
        let free = |r: u32, c: u32| !later.iter().any(|t| (t[0]..=t[2]).contains(&r) && (t[1]..=t[3]).contains(&c));
        let sheet = wb.doc.sheet_mut(si);
        let line = |map: &mut BTreeMap<u32, u32>, i: u32| {
            if id == 0 { map.remove(&i); } else { map.insert(i, id); }
        };
        if b[0] == 0 && b[2] == last_r {
            (b[1]..=b[3]).filter(|c| free(last_r, *c)).for_each(|c| line(&mut sheet.col_styles, c));
        } else if b[1] == 0 && b[3] == last_c {
            (b[0]..=b[2]).filter(|r| free(*r, last_c)).for_each(|r| line(&mut sheet.row_styles, r));
        } else {
            for (r, c) in (b[0]..=b[2]).flat_map(|r| (b[1]..=b[3]).map(move |c| (r, c))).filter(|(r, c)| free(*r, *c)) {
                sheet.cell_mut(r, c).style = id;
                sheet.tidy(r, c);
            }
        }
    }
}

fn through(steps: &[Step], r: u32, c: u32) -> Option<(u32, u32)> {
    steps.iter().try_fold((r, c), |(r, c), s| if s.rows { Some((moved(r, s.at, s.n)?, c)) } else { Some((r, moved(c, s.at, s.n)?)) })
}

/// `{ op: "changes", on?, accept?: [id]|"all", reject?: [id]|"all", clear?, macros?: [{ name, what }], author?, time? }`
pub fn apply(wb: &mut Workbook, op: &Json, fx: &mut Effects) -> Result<(), String> {
    if let Some(on) = op.get("on").and_then(Json::as_bool) {
        all(&mut wb.doc).on = on;
    }
    if op.get("clear").and_then(Json::as_bool) == Some(true) {
        all(&mut wb.doc).list.clear();
    }
    // Macros live with the page: it says which came ("added"), became others ("changed") or went ("removed").
    if recording(&wb.doc) {
        for m in op.get("macros").and_then(Json::as_array).into_iter().flatten() {
            let word = |v: &Json, k: &str| v.get(k).and_then(Json::as_str).unwrap_or("").to_string();
            let list = all(&mut wb.doc);
            list.next += 1;
            let time = op.get("time").and_then(Json::as_f64).unwrap_or(0.0);
            list.list.push(Change { id: list.next, kind: "macro".into(), old: word(m, "what"), new: word(m, "name"), author: word(op, "author"), time, ..Default::default() });
        }
    }
    let ids = |v: &Json, doc: &Doc| -> BTreeSet<u32> {
        match v.as_array() {
            Some(l) => l.iter().filter_map(Json::as_u64).map(|x| x as u32).collect(),
            None => of(doc).map(|c| c.list.iter().filter(|x| x.open() && x.can_reject()).map(|x| x.id).collect()).unwrap_or_default(),
        }
    };
    if let Some(v) = op.get("accept") {
        let ids = if v.is_array() { ids(v, &wb.doc) } else { of(&wb.doc).map(|c| c.list.iter().map(|x| x.id).collect()).unwrap_or_default() };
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
        "cell" | "insertRows" | "insertCols" | "moveCells" if x.gone.is_some() => {}
        // Nor is its sheet.
        "cell" | "format" | "insertRows" | "insertCols" | "deleteRows" | "deleteCols" | "addSheet" | "renameSheet" | "moveCells" if si.is_none() => {}
        "format" => unlook(wb, here()?, &x, at),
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
            // Some of them may be gone already.
            let n = x.n.saturating_sub(x.cut.iter().map(|c| c.1).sum()).max(1);
            todo.push(json!({ "op": kind, "sheet": here()?, "at": line, "count": n }));
            let inside = |y: &Change| y.sheet == x.sheet && y.kind == "cell" && y.gone.is_none() && (line..line + n).contains(if x.rows() { &y.r } else { &y.c });
            all(&mut wb.doc).list.iter_mut().filter(|y| y.open() && inside(y)).for_each(|y| y.state = "rejected".into());
            follow(&mut all(&mut wb.doc).list, &x, line, -(n as i64));
        }
        "deleteRows" | "deleteCols" => {
            let si = here()?;
            let (line, kind) = if x.rows() { (x.r, "insertRows") } else { (x.c, "insertCols") };
            todo.push(json!({ "op": kind, "sheet": si, "at": line, "count": x.n }));
            todo.extend(x.cells.iter().map(|(r, c, t)| json!({ "op": "set", "sheet": si, "r": r, "c": c, "input": t, "sure": true })));
            follow(&mut all(&mut wb.doc).list, &x, line, x.n as i64);
        }
        "addSheet" => todo.push(json!({ "op": "deleteSheet", "sheet": here()? })),
        "renameSheet" => {
            todo.push(json!({ "op": "renameSheet", "sheet": here()?, "name": x.old }));
            all(&mut wb.doc).list.iter_mut().filter(|y| y.sheet == x.new).for_each(|y| y.sheet = x.old.clone());
        }
        "moveCells" => {
            let si = here()?;
            let (from, home) = x.old.rsplit_once('!').map_or((x.old.as_str(), Some(si)), |(s, a)| (a, wb.doc.sheet_index(s.trim_matches('\''))));
            if let (Some(b), Some(home)) = (crate::addr::Rect::parse(from), home) {
                let area = crate::addr::Rect::new(x.r, x.c, x.r + b.rows() - 1, x.c + b.cols() - 1);
                todo.push(json!({ "op": "copy", "sheet": si, "from": area.a1(), "toSheet": home, "to": { "r": b.r1, "c": b.c1 }, "cut": true, "sure": true }));
                todo.extend(x.cells.iter().map(|(r, c, t)| json!({ "op": "set", "sheet": si, "r": r, "c": c, "input": t, "sure": true })));
            }
        }
        "name" => {
            let mut op = json!({ "op": "name", "name": x.name });
            if let Some(si) = si {
                op["scope"] = json!(si);
            }
            if !x.old.is_empty() {
                op["ref"] = json!(x.old.trim_start_matches('='));
            }
            todo.push(op);
        }
        "deleteSheet" if x.kept.is_some() => {
            let name = bring_back(wb, x.kept.as_ref().unwrap_or(&KeptSheet::default()))?;
            // Older changes of the sheet can be rejected again.
            let list = &mut all(&mut wb.doc).list;
            list[at].kept = None;
            list[..at].iter_mut().filter(|y| y.sheet == x.sheet).for_each(|y| y.sheet = name.clone());
        }
        _ => return Err("invalid: this change cannot be rejected".into()),
    }
    ops::apply(wb, &todo)?;
    if let Some(y) = all(&mut wb.doc).list.iter_mut().find(|y| y.id == id) {
        y.state = "rejected".into();
    }
    Ok(())
}

/// The other changes of the sheet move with its lines.
pub(crate) fn follow(list: &mut [Change], x: &Change, at: u32, n: i64) {
    for y in list.iter_mut().filter(|y| y.id != x.id && y.sheet == x.sheet) {
        y.shift(x.rows(), at, n, x.id);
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

    /// Decided changes and what a deletion remembers go along too; lines deleted from inserted ones are not deleted twice.
    #[test]
    fn what_is_remembered_moves_with_its_lines() {
        let id = book();
        apply(&id, json!([{ "op": "set", "sheet": 0, "r": 2, "c": 0, "input": "z" }]));
        apply(&id, json!([{ "op": "changes", "accept": "all" }]));
        apply(&id, json!([{ "op": "deleteRows", "sheet": 0, "at": 1, "count": 1 }]));
        apply(&id, json!([{ "op": "insertRows", "sheet": 0, "at": 0, "count": 2 }]));
        apply(&id, json!([{ "op": "deleteCols", "sheet": 0, "at": 0, "count": 1 }]));
        let l = list(&id);
        assert_eq!((&l[0]["gone"], l[1]["r"].as_u64(), l[1]["cells"].as_array().map(Vec::len)), (&json!([4, 0]), Some(3), Some(1)), "{l:?}");
        apply(&id, json!([{ "op": "changes", "reject": [4] }]));
        apply(&id, json!([{ "op": "changes", "reject": [2] }]));
        assert_eq!((input(&id, 3, 0), input(&id, 3, 1), input(&id, 4, 0)), ("b".into(), "2".into(), "z".into()));
        assert_eq!(list(&id)[0]["r"], 4);
        // Two of three inserted rows are deleted; taking the insertion back takes the third only.
        let id = book();
        apply(&id, json!([{ "op": "insertRows", "sheet": 0, "at": 1, "count": 3 }]));
        apply(&id, json!([{ "op": "deleteRows", "sheet": 0, "at": 1, "count": 2 }]));
        apply(&id, json!([{ "op": "changes", "reject": [1] }]));
        assert_eq!((input(&id, 0, 0), input(&id, 1, 0), input(&id, 2, 0)), ("a".into(), "b".into(), "c".into()));
    }

    #[test]
    fn looks_are_noted_and_taken_back() {
        let id = book();
        let style = |r: u64, c: u64| {
            let s = call("sheet.snapshot", &json!({ "id": id })).unwrap();
            let at = s["sheets"][0]["cells"].as_array().unwrap().iter().find(|x| x["r"] == r && x["c"] == c).map_or(0, |x| x["s"].as_u64().unwrap_or(0));
            s["styles"][at as usize].clone()
        };
        apply(&id, json!([{ "op": "style", "sheet": 0, "ranges": ["A1:B2"], "patch": { "bold": true } }]));
        apply(&id, json!([{ "op": "style", "sheet": 0, "ranges": ["A1"], "patch": { "fill": "#ff0000" } }]));
        // Typing a percentage is a change of the cell only.
        apply(&id, json!([{ "op": "set", "sheet": 0, "r": 5, "c": 0, "input": "10%" }]));
        let l = list(&id);
        let brief: Vec<String> = l.iter().map(|x| format!("{} {} {}", x["kind"].as_str().unwrap(), x["n"], x["new"].as_str().unwrap())).collect();
        assert_eq!(brief, ["format 4 font", "format 1 fill", "cell null 10%"]);
        apply(&id, json!([{ "op": "insertRows", "sheet": 0, "at": 0, "count": 1 }]));
        // The older first: the newer keeps its own, and then goes back to what was before both.
        apply(&id, json!([{ "op": "changes", "reject": [1] }]));
        assert_eq!((&style(2, 1)["bold"], &style(1, 0)["bold"]), (&Json::Null, &json!(true)));
        apply(&id, json!([{ "op": "changes", "reject": [2] }]));
        assert_eq!((&style(1, 0)["bold"], &style(1, 0)["fill"]), (&Json::Null, &Json::Null));
        assert_eq!(input(&id, 1, 0), "a");
    }

    #[test]
    fn a_deleted_sheet_comes_back() {
        let id = book();
        apply(&id, json!([{ "op": "changes", "on": false }, { "op": "addSheet", "name": "Data", "at": 0 }, { "op": "setMany", "sheet": 0, "r": 0, "c": 0, "rows": [["5", "=A1*2"]] }, { "op": "style", "sheet": 0, "ranges": ["A1"], "patch": { "bold": true } }]));
        apply(&id, json!([{ "op": "set", "sheet": 1, "r": 4, "c": 0, "input": "=Data!B1+1" }, { "op": "name", "name": "Rate", "ref": "Data!$A$1" }, { "op": "changes", "on": true }]));
        apply(&id, json!([{ "op": "set", "sheet": 0, "r": 0, "c": 0, "input": "6" }]));
        // The page asks for packed answers; what is kept of the sheet is whole all the same.
        call("sheet.apply", &json!({ "id": id, "ops": [{ "op": "deleteSheet", "sheet": 0 }], "author": "Kim", "now": 1, "packed": true })).unwrap();
        apply(&id, json!([{ "op": "changes", "macros": [{ "name": "Module1", "what": "changed" }], "author": "Lee", "time": 5 }]));
        assert_eq!(list(&id).last().unwrap()["new"], "Module1");
        // It stays in a file too.
        let data = call("sheet.save", &json!({ "id": id, "format": "xlsx" })).unwrap();
        for id in [call("sheet.open", &json!({ "name": "x.xlsx", "data": data })).unwrap()["id"].clone(), id] {
            apply(&id, json!([{ "op": "changes", "reject": "all" }]));
            let s = call("sheet.snapshot", &json!({ "id": id })).unwrap();
            assert_eq!((&s["sheets"][0]["name"], s["sheets"].as_array().unwrap().len()), (&json!("Data"), 2));
            let find = |si: usize, r: u64, c: u64| s["sheets"][si]["cells"].as_array().unwrap().iter().find(|x| x["r"] == r && x["c"] == c).cloned().unwrap();
            assert_eq!((&find(0, 0, 1)["v"], &find(1, 4, 0)["i"], &find(1, 4, 0)["v"]), (&json!(10), &json!("=Data!B1+1"), &json!(11)));
            assert_eq!(s["styles"][find(0, 0, 0)["s"].as_u64().unwrap() as usize]["bold"], true);
            assert_eq!(s["names"][0]["ref"], "Data!$A$1");
            let states: Vec<Json> = s["sheets"][0]["bookMisc"]["changes"]["list"].as_array().unwrap().iter().map(|x| x["state"].clone()).collect();
            assert_eq!(states, [json!("rejected"), json!("rejected"), Json::Null]);
        }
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
