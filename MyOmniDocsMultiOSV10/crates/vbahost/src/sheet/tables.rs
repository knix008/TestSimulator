//! Formatted tables (ListObjects) and pivot tables.

use super::range::rect_json;
use super::*;
use sheetcore::model::{Pivot, PivotFilter, PivotValue, Table};

/// A table or one of its parts (rows and columns by their place, from 0).
#[derive(Clone, PartialEq, Debug)]
pub enum TablePart {
    Table,
    Columns,
    Column(usize),
    Rows,
    Row(usize),
}

impl TablePart {
    pub fn type_name(&self) -> &'static str {
        match self {
            TablePart::Table => "ListObject",
            TablePart::Columns => "ListColumns",
            TablePart::Column(_) => "ListColumn",
            TablePart::Rows => "ListRows",
            TablePart::Row(_) => "ListRow",
        }
    }
}

#[derive(Clone, PartialEq, Debug)]
pub enum PivotPart {
    Table,
    /// All fields, or those of an area (row, column, page, data: 1‥4).
    Fields(i64),
    Field(String),
    Items(String),
    Item(String, String),
}

impl PivotPart {
    pub fn type_name(&self) -> &'static str {
        match self {
            PivotPart::Table => "PivotTable",
            PivotPart::Fields(_) => "PivotFields",
            PivotPart::Field(_) => "PivotField",
            PivotPart::Items(_) => "PivotItems",
            PivotPart::Item(..) => "PivotItem",
        }
    }
}

const TOTALS: &[(i64, &str)] = &[(0, "none"), (1, "sum"), (2, "average"), (3, "count"), (4, "countNums"), (5, "min"), (6, "max"), (7, "stdDev"), (8, "var"), (9, "custom")];
const FUNCS: &[(i64, &str)] = &[(-4157, "sum"), (-4112, "count"), (-4106, "average"), (-4136, "max"), (-4139, "min"), (-4149, "product"), (-4113, "countNums")];

impl SheetHost {
    fn table(&self, uid: u32, name: &str) -> Run<(usize, Table)> {
        let si = self.si(uid)?;
        let list = &self.wb.doc.sheets[si].tables;
        let mut now = name.to_string();
        // Objects follow a table that was given a new name.
        for _ in 0..20 {
            if let Some(t) = list.iter().find(|t| t.name.eq_ignore_ascii_case(&now)) {
                return Ok((si, t.clone()));
            }
            match self.renamed.get(&now.to_lowercase()) {
                Some(n) => now.clone_from(n),
                None => break,
            }
        }
        Err(RtError::say(424, "The table has been deleted.", "표가 삭제되었습니다."))
    }

    fn rng(&self, uid: u32, r: Rect) -> Run<Outcome> {
        give(Node::Range(Rc::new(Rng { sheet: uid, areas: vec![r], by: By::Cells })))
    }

    fn tables_call(&mut self, uid: u32, name: &str, a: Args) -> Run<Outcome> {
        let si = self.si(uid)?;
        let list: Vec<String> = self.wb.doc.sheets[si].tables.iter().map(|t| t.name.clone()).collect();
        match name {
            "count" => long(list.len() as i64),
            "item" | "" => {
                let n = match which(&self.plain(a.need(0, "index")?)?)? {
                    Which::At(i) => list.get(i).cloned(),
                    Which::Name(n) => list.iter().find(|x| x.to_lowercase() == n).cloned(),
                };
                give(Node::Table(uid, n.ok_or_else(|| RtError::new(9))?, TablePart::Table))
            }
            "add" => {
                if a.int(0, "sourcetype")?.unwrap_or(1) != 1 {
                    return Err(not_here("ListObjects.Add from an outside source"));
                }
                let r = match a.get(1, "source") {
                    Some(v) => self.range_arg(uid, v)?,
                    None => {
                        let s = self.selection.clone();
                        let f = s.first();
                        let r = if s.one() { self.region(si, f.r1, f.c1) } else { f };
                        Rng { sheet: uid, areas: vec![r], by: By::Cells }
                    }
                };
                let f = r.first();
                let headers = match a.int(3, "xllistobjecthasheaders")?.unwrap_or(0) {
                    1 => true,
                    2 => false,
                    _ => self.looks_like_header(si, &f),
                };
                let style = a.text(5, "tablestylename")?;
                self.op(json!({ "op": "tableCreate", "sheet": si, "range": rect_json(&f), "headers": headers, "style": style }))?;
                let t = self.wb.doc.sheets[si].tables.iter().find(|t| t.range.contains(f.r1, f.c1)).ok_or_else(|| RtError::new(1004))?;
                give(Node::Table(uid, t.name.clone(), TablePart::Table))
            }
            "parent" => give(Node::Sheet(uid)),
            _ => Err(RtError::no_member("ListObjects", name)),
        }
    }

    /// Data rows; a table whose only row is blank has none.
    fn data_rows(&self, si: usize, t: &Table) -> Option<Rect> {
        let d = t.data()?;
        let blank = d.rows() == 1 && (d.c1..=d.c2).all(|c| self.wb.doc.sheets[si].get(d.r1, c).is_none_or(|x| x.input.is_empty() && x.value.is_empty()));
        (!blank).then_some(d)
    }

    fn list_call(&mut self, uid: u32, key: &str, part: &TablePart, name: &str, a: Args) -> Run<Outcome> {
        let (si, t) = self.table(uid, key)?;
        let sub = |p: TablePart| give(Node::Table(uid, t.name.clone(), p));
        match part {
            TablePart::Table => match name {
                "name" | "" | "displayname" | "summary" => text(&t.name),
                "range" => self.rng(uid, t.range),
                "databodyrange" => match self.data_rows(si, &t) {
                    Some(d) => self.rng(uid, d),
                    None => done(Value::Object(None)),
                },
                "headerrowrange" => match t.header_row() {
                    Some(r) => self.rng(uid, Rect::new(r, t.range.c1, r, t.range.c2)),
                    None => done(Value::Object(None)),
                },
                "totalsrowrange" => match t.totals_row() {
                    Some(r) => self.rng(uid, Rect::new(r, t.range.c1, r, t.range.c2)),
                    None => done(Value::Object(None)),
                },
                "insertrowrange" => match self.data_rows(si, &t) {
                    None => self.rng(uid, t.data().unwrap_or(t.range)),
                    Some(_) => done(Value::Object(None)),
                },
                "listcolumns" => {
                    if a.is_empty() {
                        sub(TablePart::Columns)
                    } else {
                        self.list_call(uid, key, &TablePart::Columns, "item", a)
                    }
                }
                "listrows" => {
                    if a.is_empty() {
                        sub(TablePart::Rows)
                    } else {
                        self.list_call(uid, key, &TablePart::Rows, "item", a)
                    }
                }
                "showtotals" => boolean(t.totals),
                "showheaders" => boolean(t.header),
                "showautofilter" | "showautofilterdropdown" => boolean(t.filter_button),
                "showtablestylerowstripes" => boolean(t.banded_rows),
                "showtablestylecolumnstripes" => boolean(t.banded_cols),
                "showtablestylefirstcolumn" => boolean(t.first_col),
                "showtablestylelastcolumn" => boolean(t.last_col),
                "tablestyle" => text(&t.style),
                "sort" => give(Node::Sort(uid, Some(t.name.clone()))),
                "autofilter" => give(Node::Range(Rc::new(Rng { sheet: uid, areas: vec![t.range], by: By::Cells }))),
                "parent" => give(Node::Sheet(uid)),
                "active" => boolean(uid == self.active_uid() && t.range.contains(self.active_cell.0, self.active_cell.1)),
                "sourcetype" => long(1),
                "resize" => {
                    let r = self.range_arg(uid, a.need(0, "range")?)?.first();
                    self.op(json!({ "op": "tableResize", "sheet": si, "table": t.name, "range": rect_json(&r) }))?;
                    nothing()
                }
                "unlist" => {
                    self.op(json!({ "op": "tableConvert", "sheet": si, "table": t.name }))?;
                    nothing()
                }
                "delete" => {
                    self.op(json!({ "op": "tableDelete", "sheet": si, "table": t.name }))?;
                    nothing()
                }
                "refresh" => nothing(),
                "publish" | "querytable" | "slicers" | "exporttovisio" => Err(not_here(&format!("ListObject.{name}"))),
                _ => Err(RtError::no_member("ListObject", name)),
            },
            TablePart::Columns => match name {
                "count" => long(t.range.cols() as i64),
                "item" | "" => {
                    let i = match which(&self.plain(a.need(0, "index")?)?)? {
                        Which::At(i) if i < t.columns.len() => i,
                        Which::Name(n) => t.columns.iter().position(|c| c.name.to_lowercase() == n).ok_or_else(|| RtError::new(9))?,
                        _ => return Err(RtError::new(9)),
                    };
                    sub(TablePart::Column(i))
                }
                "add" => {
                    let n = t.range.cols();
                    let at = a.int(0, "position")?.map_or(n, |p| (p.max(1) as u32 - 1).min(n));
                    let c = t.range.c1 + at;
                    if at < n {
                        self.op(json!({ "op": "insertCells", "sheet": si, "range": rect_json(&Rect::new(t.range.r1, c, t.range.r2, c)), "shift": "right" }))?;
                    } else {
                        // What is right of the table moves over.
                        let sheet = &self.wb.doc.sheets[si];
                        if c < MAX_COLS && (t.range.r1..=t.range.r2).any(|r| sheet.get(r, c).is_some_and(|x| !x.is_blank())) {
                            self.op(json!({ "op": "insertCells", "sheet": si, "range": rect_json(&Rect::new(t.range.r1, c, t.range.r2, c)), "shift": "right" }))?;
                        }
                    }
                    let (_, now) = self.table(uid, key)?;
                    if now.range.cols() == n {
                        let r = Rect::new(t.range.r1, t.range.c1, t.range.r2, t.range.c2 + 1);
                        self.op(json!({ "op": "tableResize", "sheet": si, "table": t.name, "range": rect_json(&r) }))?;
                    }
                    sub(TablePart::Column(at as usize))
                }
                _ => Err(RtError::no_member("ListColumns", name)),
            },
            TablePart::Column(i) => {
                let col = t.range.c1 + *i as u32;
                let info = t.columns.get(*i).ok_or_else(|| RtError::new(424))?;
                match name {
                    "name" | "" => text(&info.name),
                    "index" => long(*i as i64 + 1),
                    "range" => self.rng(uid, Rect::new(t.range.r1, col, t.range.r2, col)),
                    "databodyrange" => match self.data_rows(si, &t) {
                        Some(d) => self.rng(uid, Rect::new(d.r1, col, d.r2, col)),
                        None => done(Value::Object(None)),
                    },
                    "total" => match t.totals_row() {
                        Some(r) => self.rng(uid, Rect::cell(r, col)),
                        None => done(Value::Object(None)),
                    },
                    "totalscalculation" => long(info.total.as_deref().and_then(|f| TOTALS.iter().find(|x| x.1 == f)).map_or(0, |x| x.0)),
                    "parent" => sub(TablePart::Table),
                    "delete" => {
                        if t.range.cols() == 1 {
                            return self.list_call(uid, key, &TablePart::Table, "delete", a);
                        }
                        self.op(json!({ "op": "deleteCells", "sheet": si, "range": rect_json(&Rect::new(t.range.r1, col, t.range.r2, col)), "shift": "left" }))?;
                        nothing()
                    }
                    _ => Err(RtError::no_member("ListColumn", name)),
                }
            }
            TablePart::Rows => {
                let d = self.data_rows(si, &t);
                let n = d.map_or(0, |d| d.rows());
                match name {
                    "count" => long(n as i64),
                    "item" | "" => {
                        let i = self.plain(a.need(0, "index")?)?.to_i32()?;
                        if i < 1 || i as u32 > n {
                            return Err(RtError::new(9));
                        }
                        sub(TablePart::Row(i as usize - 1))
                    }
                    "add" => {
                        let at = a.int(0, "position")?.map_or(n, |p| (p.max(1) as u32 - 1).min(n));
                        if let Some(d) = d {
                            self.op(json!({ "op": "tableRow", "sheet": si, "table": t.name, "at": d.r1 + at, "n": 1 }))?;
                        }
                        sub(TablePart::Row(at as usize))
                    }
                    _ => Err(RtError::no_member("ListRows", name)),
                }
            }
            TablePart::Row(i) => {
                let d = t.data().ok_or_else(|| RtError::new(424))?;
                let r = d.r1 + *i as u32;
                if r > d.r2 {
                    return Err(RtError::new(424));
                }
                let line = Rect::new(r, d.c1, r, d.c2);
                match name {
                    "range" | "" => self.rng(uid, line),
                    "index" => long(*i as i64 + 1),
                    "parent" => sub(TablePart::Table),
                    "delete" => {
                        if d.rows() == 1 {
                            // The last row stays, without its contents.
                            self.op(json!({ "op": "clear", "sheet": si, "ranges": [rect_json(&line)], "what": "contents" }))?;
                        } else {
                            self.op(json!({ "op": "tableRow", "sheet": si, "table": t.name, "at": r, "n": -1 }))?;
                        }
                        nothing()
                    }
                    _ => Err(RtError::no_member("ListRow", name)),
                }
            }
        }
    }

    fn list_put(&mut self, uid: u32, key: &str, part: &TablePart, name: &str, v: Value) -> Run<()> {
        let (si, t) = self.table(uid, key)?;
        match part {
            TablePart::Table => {
                let patch = match name {
                    "name" | "displayname" => {
                        let n = v.to_text()?.to_string();
                        self.op(json!({ "op": "tableUpdate", "sheet": si, "table": t.name, "patch": { "name": n } }))?;
                        if !n.eq_ignore_ascii_case(&t.name) {
                            self.renamed.remove(&n.to_lowercase());
                            self.renamed.insert(t.name.to_lowercase(), n);
                        }
                        return Ok(());
                    }
                    "showtotals" => json!({ "totals": v.to_bool()? }),
                    "showheaders" => json!({ "header": v.to_bool()? }),
                    "showautofilter" | "showautofilterdropdown" => json!({ "filterButton": v.to_bool()? }),
                    "showtablestylerowstripes" => json!({ "bandedRows": v.to_bool()? }),
                    "showtablestylecolumnstripes" => json!({ "bandedCols": v.to_bool()? }),
                    "showtablestylefirstcolumn" => json!({ "firstCol": v.to_bool()? }),
                    "showtablestylelastcolumn" => json!({ "lastCol": v.to_bool()? }),
                    "tablestyle" => json!({ "style": v.to_text()?.to_string() }),
                    "comment" | "alternativetext" | "summary" => return Ok(()),
                    _ => return Err(RtError::no_member("ListObject", name)),
                };
                self.op(json!({ "op": "tableUpdate", "sheet": si, "table": t.name, "patch": patch }))
            }
            TablePart::Column(i) => {
                let info = t.columns.get(*i).ok_or_else(|| RtError::new(424))?;
                match name {
                    "name" | "" => {
                        let r = t.header_row().ok_or_else(|| RtError::new(1004))?;
                        let new = v.to_text()?.to_string();
                        // As typing in the header cell: formulas follow the column's new name.
                        self.op(json!({ "op": "set", "sheet": si, "r": r, "c": t.range.c1 + *i as u32, "input": new }))
                    }
                    "totalscalculation" => {
                        let n = v.to_i32()? as i64;
                        let f = TOTALS.iter().find(|x| x.0 == n).ok_or_else(|| RtError::new(5))?.1;
                        self.op(json!({ "op": "tableTotal", "sheet": si, "table": t.name, "col": info.name, "total": f }))
                    }
                    _ => Err(RtError::no_member("ListColumn", name)),
                }
            }
            _ => Err(RtError::no_member(part.type_name(), name)),
        }
    }

    // ───────────────────────── pivot tables

    fn pivot(&self, uid: u32, name: &str) -> Run<(usize, Pivot)> {
        let si = self.si(uid)?;
        if let Some(p) = self.drafts.iter().find(|(u, p)| *u == uid && p.name.eq_ignore_ascii_case(name)) {
            return Ok((si, p.1.clone()));
        }
        self.wb.doc.sheets[si].pivots.iter().find(|p| p.name.eq_ignore_ascii_case(name)).map(|p| (si, p.clone())).ok_or_else(|| RtError::say(424, "The pivot table has been deleted.", "피벗 테이블이 삭제되었습니다."))
    }

    /// Draws the pivot table again; one without fields waits for its first.
    fn keep_pivot(&mut self, uid: u32, p: Pivot) -> Run<()> {
        let si = self.si(uid)?;
        self.drafts.retain(|(u, x)| !(*u == uid && x.name.eq_ignore_ascii_case(&p.name)));
        if p.rows.is_empty() && p.cols.is_empty() && p.values.is_empty() {
            if !p.id.is_empty() {
                self.op(json!({ "op": "pivot", "sheet": si, "id": p.id, "pivot": null }))?;
            }
            self.drafts.push((uid, Pivot { id: String::new(), range: None, ..p }));
            return Ok(());
        }
        self.op(json!({ "op": "pivot", "sheet": si, "id": p.id, "pivot": p }))
    }

    /// PivotCaches.Create(…).CreatePivotTable and PivotTables.Add.
    fn create_pivot(&mut self, source: &str, dest: Option<Value>, name: Option<String>) -> Run<Outcome> {
        let home = self.active_uid();
        let at = match dest {
            Some(Value::Str(s)) if s.is_empty() => None,
            Some(v) => Some(match &v {
                // "Sheet1!R3C1", the way a recorded macro says it.
                Value::Str(s) => match self.parse_ref(home, s) {
                    Ok(r) => r,
                    Err(_) => self.parse_ref(home, refs::from_r1c1(&format!("={s}"), 0, 0).trim_start_matches('='))?,
                },
                _ => self.range_arg(home, v)?,
            }),
            None => None,
        };
        let at = match at {
            Some(r) => r,
            None => {
                let i = self.wb.doc.active;
                self.op(json!({ "op": "addSheet", "at": i }))?;
                Rng { sheet: self.uid(i), areas: vec![Rect::cell(2, 0)], by: By::Cells }
            }
        };
        let used: Vec<String> = self.wb.doc.sheets.iter().flat_map(|s| s.pivots.iter().map(|p| p.name.to_lowercase())).chain(self.drafts.iter().map(|d| d.1.name.to_lowercase())).collect();
        let name = match name.filter(|n| !n.is_empty()) {
            Some(n) if used.contains(&n.to_lowercase()) => return Err(RtError::new(1004)),
            Some(n) => n,
            None => (1..).map(|n| format!("PivotTable{n}")).find(|n| !used.contains(&n.to_lowercase())).unwrap_or_default(),
        };
        let f = at.first();
        let p = Pivot { name: name.clone(), source: source.to_string(), r: f.r1, c: f.c1, row_totals: true, col_totals: true, subtotals: true, ..Default::default() };
        self.drafts.push((at.sheet, p));
        give(Node::Pivot(at.sheet, name, PivotPart::Table))
    }

    fn pivot_call(&mut self, uid: u32, key: &str, part: &PivotPart, name: &str, a: Args) -> Run<Outcome> {
        let (si, p) = self.pivot(uid, key)?;
        let sub = |x: PivotPart| give(Node::Pivot(uid, p.name.clone(), x));
        let all = || -> Run<(Vec<String>, Vec<Vec<String>>)> { sheetcore::pivot::fields(&self.wb.doc, si, &p.source).map_err(|e| op_error(&e)) };
        let of = |k: i64| -> Run<Vec<String>> {
            Ok(match k {
                1 => p.rows.clone(),
                2 => p.cols.clone(),
                3 => p.filters.iter().map(|f| f.field.clone()).collect(),
                4 => p.values.iter().map(caption).collect(),
                _ => all()?.0,
            })
        };
        match part {
            PivotPart::Table => match name {
                "name" | "" => text(&p.name),
                "sourcedata" => text(&p.source),
                "pivotfields" | "rowfields" | "columnfields" | "pagefields" | "datafields" => {
                    let k = match name {
                        "rowfields" => 1,
                        "columnfields" => 2,
                        "pagefields" => 3,
                        "datafields" => 4,
                        _ => 0,
                    };
                    if a.is_empty() {
                        sub(PivotPart::Fields(k))
                    } else {
                        self.pivot_call(uid, key, &PivotPart::Fields(k), "item", a)
                    }
                }
                "adddatafield" => {
                    let field = match a.need(0, "field")? {
                        Value::Object(Some(Obj::Host(h))) => match node::<Node>(&h)? {
                            Node::Pivot(_, _, PivotPart::Field(f)) => f,
                            _ => return Err(RtError::new(13)),
                        },
                        v => v.to_text()?.to_string(),
                    };
                    let func = match a.int(2, "function")? {
                        Some(f) => FUNCS.iter().find(|x| x.0 == f).ok_or_else(|| RtError::new(1004))?.1,
                        None => self.default_func(si, &p, &field),
                    };
                    let v = PivotValue { field, func: func.into(), name: a.text(1, "caption")?.unwrap_or_default(), ..Default::default() };
                    let cap = caption(&v);
                    let mut p = p.clone();
                    p.values.push(v);
                    self.keep_pivot(uid, p)?;
                    sub(PivotPart::Field(cap))
                }
                "addfields" => {
                    let names = |v: Option<Value>| -> Run<Vec<String>> {
                        Ok(match v {
                            Some(Value::Array(x)) => x.data.iter().map(|v| v.to_text().map(|t| t.to_string())).collect::<Run<_>>()?,
                            Some(v) => vec![v.to_text()?.to_string()],
                            None => Vec::new(),
                        })
                    };
                    let mut new = p.clone();
                    let add = a.flag(3, "addtotable")?.unwrap_or(false);
                    let (r, c, f) = (names(a.get(0, "rowfields"))?, names(a.get(1, "columnfields"))?, names(a.get(2, "pagefields"))?);
                    if !add {
                        new.rows.clear();
                        new.cols.clear();
                        new.filters.clear();
                    }
                    new.rows.extend(r);
                    new.cols.extend(c);
                    new.filters.extend(f.into_iter().map(|field| PivotFilter { field, ..Default::default() }));
                    self.keep_pivot(uid, new)?;
                    yes()
                }
                "refreshtable" | "update" | "pivotcache" | "refresh" => {
                    if !p.id.is_empty() {
                        self.op(json!({ "op": "refreshPivot", "sheet": si, "id": p.id }))?;
                    }
                    if name == "pivotcache" {
                        return give(Node::PivotCache(p.source.clone()));
                    }
                    yes()
                }
                "tablerange1" | "tablerange2" => match p.range {
                    Some(r) => self.rng(uid, r),
                    None => self.rng(uid, Rect::cell(p.r, p.c)),
                },
                "databodyrange" => {
                    let r = p.range.ok_or_else(|| RtError::new(1004))?;
                    self.rng(uid, Rect::new((r.r1 + 1 + u32::from(!p.cols.is_empty())).min(r.r2), (r.c1 + p.rows.len().max(1) as u32).min(r.c2), r.r2, r.c2))
                }
                "rowgrand" => boolean(p.col_totals),
                "columngrand" => boolean(p.row_totals),
                "parent" => give(Node::Sheet(uid)),
                "cleartable" => {
                    let new = Pivot { rows: vec![], cols: vec![], values: vec![], filters: vec![], ..p };
                    self.keep_pivot(uid, new)?;
                    nothing()
                }
                "clearallfilters" => {
                    let mut new = p;
                    new.filters.iter_mut().for_each(|f| f.items = None);
                    self.keep_pivot(uid, new)?;
                    nothing()
                }
                "getpivotdata" => {
                    let field = a.text(0, "datafield")?.unwrap_or_default();
                    let mut args = vec![Value::str(&field), self.cell_at(uid, p.r, p.c)];
                    args.extend(a.pos.iter().skip(1).cloned());
                    done(self.worksheet_function("getpivotdata", &Args::of(args))?)
                }
                "manualupdate" => boolean(false),
                "rowaxislayout" | "repeatalllabels" | "subtotallocation" => nothing(),
                "tablestyle2" => text(""),
                _ => Err(RtError::no_member("PivotTable", name)),
            },
            PivotPart::Fields(k) => {
                let list = of(*k)?;
                match name {
                    "count" => long(list.len() as i64),
                    "item" | "" => {
                        let n = match which(&self.plain(a.need(0, "index")?)?)? {
                            Which::At(i) => list.get(i).cloned(),
                            Which::Name(n) => list.iter().find(|x| x.to_lowercase() == n).cloned().or_else(|| p.values.iter().map(caption).find(|x| x.to_lowercase() == n)),
                        };
                        sub(PivotPart::Field(n.ok_or_else(|| RtError::say(1004, "The pivot table has no such field.", "피벗 테이블에 그 필드가 없습니다."))?))
                    }
                    _ => Err(RtError::no_member("PivotFields", name)),
                }
            }
            PivotPart::Field(f) => {
                let value = p.values.iter().find(|v| caption(v).eq_ignore_ascii_case(f));
                match name {
                    "name" | "caption" | "" => text(f),
                    "sourcename" => text(value.map_or(f, |v| &v.field)),
                    "orientation" => long(if p.rows.iter().any(|x| x == f) {
                        1
                    } else if p.cols.iter().any(|x| x == f) {
                        2
                    } else if p.filters.iter().any(|x| x.field == *f) {
                        3
                    } else if value.is_some() {
                        4
                    } else {
                        0
                    }),
                    "position" => {
                        let at = |l: &[String]| l.iter().position(|x| x == f);
                        long(at(&p.rows).or(at(&p.cols)).map_or(1, |i| i as i64 + 1))
                    }
                    "function" => long(value.and_then(|v| FUNCS.iter().find(|x| x.1 == v.func)).map_or(-4157, |x| x.0)),
                    "pivotitems" => {
                        if a.is_empty() {
                            sub(PivotPart::Items(f.clone()))
                        } else {
                            self.pivot_call(uid, key, &PivotPart::Items(f.clone()), "item", a)
                        }
                    }
                    "currentpage" => text(p.filters.iter().find(|x| x.field == *f).and_then(|x| x.items.as_ref()).filter(|l| l.len() == 1).map_or("(All)", |l| &l[0])),
                    "clearallfilters" => {
                        let mut new = p.clone();
                        new.filters.iter_mut().filter(|x| x.field == *f).for_each(|x| x.items = None);
                        self.keep_pivot(uid, new)?;
                        nothing()
                    }
                    "parent" => sub(PivotPart::Table),
                    "autosort" => Err(not_here("PivotField.AutoSort")),
                    "numberformat" => text("General"),
                    "subtotals" => boolean(p.subtotals),
                    _ => Err(RtError::no_member("PivotField", name)),
                }
            }
            PivotPart::Items(f) => {
                let (names, items) = all()?;
                let i = names.iter().position(|n| n.eq_ignore_ascii_case(f)).ok_or_else(|| RtError::new(1004))?;
                let list = items.get(i).cloned().unwrap_or_default();
                match name {
                    "count" => long(list.len() as i64),
                    "item" | "" => {
                        let n = match which(&self.plain(a.need(0, "index")?)?)? {
                            Which::At(i) => list.get(i).cloned(),
                            Which::Name(n) => list.iter().find(|x| x.to_lowercase() == n).cloned(),
                        };
                        sub(PivotPart::Item(f.clone(), n.ok_or_else(|| RtError::new(1004))?))
                    }
                    _ => Err(RtError::no_member("PivotItems", name)),
                }
            }
            PivotPart::Item(f, x) => match name {
                "name" | "caption" | "value" | "" => text(x),
                "visible" => boolean(p.filters.iter().find(|y| y.field == *f).and_then(|y| y.items.as_ref()).is_none_or(|l| l.contains(x))),
                "parent" => sub(PivotPart::Field(f.clone())),
                _ => Err(RtError::no_member("PivotItem", name)),
            },
        }
    }

    fn default_func(&self, si: usize, p: &Pivot, field: &str) -> &'static str {
        // Numbers are added up, anything else is counted.
        let sum = sheetcore::pivot::fields(&self.wb.doc, si, &p.source).ok().and_then(|(n, items)| n.iter().position(|x| x.eq_ignore_ascii_case(field)).map(|i| items[i].iter().all(|t| t.is_empty() || sheetcore::numfmt::parse_number_text(t, 2000).is_some()))).unwrap_or(true);
        if sum {
            "sum"
        } else {
            "count"
        }
    }

    fn pivot_put(&mut self, uid: u32, key: &str, part: &PivotPart, name: &str, v: Value) -> Run<()> {
        let (si, mut p) = self.pivot(uid, key)?;
        match part {
            PivotPart::Table => match name {
                "rowgrand" => p.col_totals = v.to_bool()?,
                "columngrand" => p.row_totals = v.to_bool()?,
                "tablestyle2" | "manualupdate" | "showtablestylerowstripes" | "showtablestylecolumnstripes" | "hasautoformat" | "ingriddropzones" | "displayerrorstring" | "nullstring" | "errorstring" | "preserveformatting" | "savedata" | "enabledrilldown" | "compactlayoutrowheader" | "compactlayoutcolumnheader" | "mergelabels" => return Ok(()),
                "name" => return Err(not_here("PivotTable.Name")),
                _ => return Err(RtError::no_member("PivotTable", name)),
            },
            PivotPart::Field(f) => {
                let at = p.values.iter().position(|x| caption(x).eq_ignore_ascii_case(f));
                match name {
                    "orientation" => {
                        p.rows.retain(|x| x != f);
                        p.cols.retain(|x| x != f);
                        p.filters.retain(|x| x.field != *f);
                        match v.to_i32()? {
                            1 => p.rows.push(f.clone()),
                            2 => p.cols.push(f.clone()),
                            3 => p.filters.push(PivotFilter { field: f.clone(), ..Default::default() }),
                            4 => {
                                let func = self.default_func(si, &p, f);
                                p.values.push(PivotValue { field: f.clone(), func: func.into(), ..Default::default() });
                            }
                            _ => {
                                if let Some(i) = at {
                                    p.values.remove(i);
                                }
                            }
                        }
                    }
                    "position" => {
                        let to = v.to_whole(1, 1000)? as usize - 1;
                        for l in [&mut p.rows, &mut p.cols] {
                            if let Some(i) = l.iter().position(|x| x == f) {
                                let x = l.remove(i);
                                l.insert(to.min(l.len()), x);
                            }
                        }
                    }
                    "function" | "caption" | "name" => {
                        let i = at.or_else(|| p.values.iter().position(|x| x.field == *f)).ok_or_else(|| not_here("PivotField.Caption of this field"))?;
                        if name == "function" {
                            let n = v.to_i32()? as i64;
                            p.values[i].func = FUNCS.iter().find(|x| x.0 == n).ok_or_else(|| RtError::new(1004))?.1.into();
                        } else {
                            p.values[i].name = v.to_text()?.to_string();
                        }
                    }
                    "currentpage" => {
                        let t = v.to_text()?.to_string();
                        let x = p.filters.iter_mut().find(|x| x.field == *f).ok_or_else(|| RtError::new(1004))?;
                        x.items = (t != "(All)" && t != "(모두)").then(|| vec![t]);
                    }
                    "subtotals" => p.subtotals = v.to_bool().unwrap_or(false),
                    "numberformat" | "layoutform" | "layoutblankline" | "layoutsubtotallocation" | "enablemultiplepageitems" | "includenewitemsinfilter" | "showallitems" => return Ok(()),
                    _ => return Err(RtError::no_member("PivotField", name)),
                }
            }
            PivotPart::Item(f, x) if name == "visible" => {
                let (names, items) = sheetcore::pivot::fields(&self.wb.doc, si, &p.source).map_err(|e| op_error(&e))?;
                let i = names.iter().position(|n| n.eq_ignore_ascii_case(f)).ok_or_else(|| RtError::new(1004))?;
                if !p.filters.iter().any(|y| y.field == *f) {
                    p.filters.push(PivotFilter { field: f.clone(), ..Default::default() });
                }
                let on = v.to_bool()?;
                for y in p.filters.iter_mut().filter(|y| y.field == *f) {
                    let l = y.items.get_or_insert_with(|| items[i].clone());
                    l.retain(|z| z != x);
                    if on {
                        l.push(x.clone());
                    }
                    if l.is_empty() {
                        return Err(RtError::new(1004));
                    }
                    if l.len() == items[i].len() {
                        y.items = None;
                    }
                }
            }
            _ => return Err(RtError::no_member(part.type_name(), name)),
        }
        self.keep_pivot(uid, p)
    }

    pub(super) fn table_call(&mut self, n: &Node, name: &str, a: Args) -> Run<Outcome> {
        match n {
            Node::Tables(u) => self.tables_call(*u, name, a),
            Node::Table(u, k, p) => self.list_call(*u, k, p, name, a),
            Node::Pivots(u) => {
                let si = self.si(*u)?;
                let list: Vec<String> = self.wb.doc.sheets[si].pivots.iter().map(|p| p.name.clone()).chain(self.drafts.iter().filter(|d| d.0 == *u).map(|d| d.1.name.clone())).collect();
                match name {
                    "count" => long(list.len() as i64),
                    "item" | "" => {
                        let n = match which(&self.plain(a.need(0, "index")?)?)? {
                            Which::At(i) => list.get(i).cloned(),
                            Which::Name(n) => list.iter().find(|x| x.to_lowercase() == n).cloned(),
                        };
                        give(Node::Pivot(*u, n.ok_or_else(|| RtError::new(1004))?, PivotPart::Table))
                    }
                    "add" => {
                        let source = match a.need(0, "pivotcache")? {
                            Value::Object(Some(Obj::Host(h))) => match node::<Node>(&h)? {
                                Node::PivotCache(s) => s,
                                _ => return Err(RtError::new(13)),
                            },
                            _ => return Err(RtError::new(13)),
                        };
                        self.create_pivot(&source, a.get(1, "tabledestination"), a.text(2, "tablename")?)
                    }
                    _ => Err(RtError::no_member("PivotTables", name)),
                }
            }
            Node::Pivot(u, k, p) => self.pivot_call(*u, k, p, name, a),
            Node::PivotCaches => match name {
                "create" | "add" => {
                    let v = a.need(1, "sourcedata")?;
                    let home = self.active_uid();
                    let r = match &v {
                        Value::Str(s) => match self.parse_ref(home, s) {
                            Ok(r) => r,
                            Err(_) => self.parse_ref(home, refs::from_r1c1(&format!("={s}"), 0, 0).trim_start_matches('='))?,
                        },
                        _ => self.range_arg(home, v)?,
                    };
                    let si = self.si(r.sheet)?;
                    let f = ops::clip_to_used(&self.wb.doc.sheets[si], r.first());
                    let p = self.sheet_prefix(r.sheet)?;
                    give(Node::PivotCache(format!("{p}{}", f.a1())))
                }
                "count" => long(self.wb.doc.sheets.iter().map(|s| s.pivots.len() as i64).sum()),
                _ => Err(RtError::no_member("PivotCaches", name)),
            },
            Node::PivotCache(s) => match name {
                "createpivottable" => self.create_pivot(&s.clone(), a.get(0, "tabledestination"), a.text(1, "tablename")?),
                "sourcedata" => text(s),
                "refresh" => {
                    self.op(json!({ "op": "refreshPivot" }))?;
                    nothing()
                }
                _ => Err(RtError::no_member("PivotCache", name)),
            },
            _ => Err(RtError::new(438)),
        }
    }

    pub(super) fn table_put(&mut self, n: &Node, name: &str, v: Value) -> Run<()> {
        let v = self.plain(v)?;
        match n {
            Node::Table(u, k, p) => self.list_put(*u, k, p, name, v),
            Node::Pivot(u, k, p) => self.pivot_put(*u, k, p, name, v),
            Node::PivotCache(_) if matches!(name, "refreshonfileopen" | "savedata" | "missingitemslimit") => Ok(()),
            _ => Err(RtError::no_member(&n.type_name(), name)),
        }
    }
}

/// What a value field is called.
fn caption(v: &PivotValue) -> String {
    if v.name.is_empty() {
        sheetcore::pivot::func_caption(&v.func, &v.field, false)
    } else {
        v.name.clone()
    }
}
