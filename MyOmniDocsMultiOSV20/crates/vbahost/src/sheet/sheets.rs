//! Worksheets and Worksheet.

use super::*;

/// What a protected sheet still allows: the arguments of Protect by place, name and the app's field.
const ALLOW: &[(usize, &str, &str)] = &[
    (5, "allowformattingcells", "formatCells"),
    (6, "allowformattingcolumns", "formatColumns"),
    (7, "allowformattingrows", "formatRows"),
    (8, "allowinsertingcolumns", "insertColumns"),
    (9, "allowinsertingrows", "insertRows"),
    (10, "allowinsertinghyperlinks", "insertHyperlinks"),
    (11, "allowdeletingcolumns", "deleteColumns"),
    (12, "allowdeletingrows", "deleteRows"),
    (13, "allowsorting", "sort"),
    (14, "allowfiltering", "autoFilter"),
    (15, "allowusingpivottables", "pivotTables"),
];

impl SheetHost {
    fn sheet_arg(&self, v: Option<Value>) -> Run<Option<usize>> {
        match v {
            Some(Value::Object(Some(Obj::Host(h)))) => match node::<Node>(&h)? {
                Node::Sheet(u) => Ok(Some(self.si(u)?)),
                _ => Err(RtError::new(13)),
            },
            // A sheet's own module (Me, Sheet1).
            Some(Value::Object(Some(Obj::Instance(i)))) => match &i.host {
                Some(h) => match node::<Node>(h)? {
                    Node::Sheet(u) => Ok(Some(self.si(u)?)),
                    _ => Err(RtError::new(13)),
                },
                None => Err(RtError::new(13)),
            },
            Some(Value::Object(None)) | None => Ok(None),
            Some(v) => match which(&v)? {
                Which::At(i) if i < self.wb.doc.sheets.len() => Ok(Some(i)),
                Which::Name(n) => self.wb.doc.sheet_index(&n).map(Some).ok_or_else(|| RtError::new(9)),
                _ => Err(RtError::new(9)),
            },
        }
    }

    /// Where Before / After put a sheet.
    pub(super) fn place(&self, a: &Args, first: usize) -> Run<Option<usize>> {
        if let Some(i) = self.sheet_arg(a.get(first, "before"))? {
            return Ok(Some(i));
        }
        Ok(self.sheet_arg(a.get(first + 1, "after"))?.map(|i| i + 1))
    }

    /// The used cells (contents, formats and notes); A1 when there are none.
    pub(super) fn used(&self, si: usize) -> Rect {
        let s = &self.wb.doc.sheets[si];
        let mut out: Option<Rect> = None;
        for &(r, c) in s.cells.keys() {
            out = Some(match out {
                None => Rect::cell(r, c),
                Some(u) => Rect::new(u.r1.min(r), u.c1.min(c), u.r2.max(r), u.c2.max(c)),
            });
        }
        out.unwrap_or(Rect::cell(0, 0))
    }

    pub(super) fn sheet_call(&mut self, n: &Node, name: &str, a: Args, access: Access) -> Run<Outcome> {
        let uid = match n {
            Node::Sheets(charts) => return self.sheets_call(*charts, name, a),
            Node::Sheet(u) => *u,
            _ => return Err(RtError::new(438)),
        };
        let si = self.si(uid)?;
        let range = |areas: Vec<Rect>, by: By| Node::Range(Rc::new(Rng { sheet: uid, areas, by }));
        let all = Rect::new(0, 0, MAX_ROWS - 1, MAX_COLS - 1);
        match name {
            "" | "name" => text(&self.wb.doc.sheets[si].name.clone()),
            "range" => {
                let one = a.need(0, "cell1")?;
                let first = self.range_arg(uid, one)?;
                let Some(two) = a.get(1, "cell2") else { return give(Node::Range(Rc::new(first))) };
                let second = self.range_arg(uid, two)?;
                if first.sheet != second.sheet {
                    return Err(RtError::new(1004));
                }
                let (x, y) = (first.first(), second.first());
                let r = Rect::new(x.r1.min(y.r1), x.c1.min(y.c1), x.r2.max(y.r2), x.c2.max(y.c2));
                give(Node::Range(Rc::new(Rng { sheet: first.sheet, areas: vec![r], by: By::Cells })))
            }
            "cells" | "rows" | "columns" => {
                let by = match name {
                    "rows" => By::Rows,
                    "columns" => By::Cols,
                    _ => By::Cells,
                };
                let r = Rc::new(Rng { sheet: uid, areas: vec![all], by });
                if a.is_empty() {
                    return give(Node::Range(r));
                }
                self.range_call(&r, "item", a, access)
            }
            "usedrange" => {
                self.settle();
                let u = self.used(si);
                give(range(vec![u], By::Cells))
            }
            "evaluate" => {
                let t = self.plain(a.need(0, "name")?)?.to_text()?.to_string();
                self.evaluate(uid, &t)
            }
            "index" => long(si as i64 + 1),
            "codename" => text(&self.code_name(si)),
            "parent" => give(Node::Book),
            "type" => long(-4167),
            "next" => done(self.uids.get(si + 1).map_or(Value::Object(None), |u| wrap(Node::Sheet(*u)))),
            "previous" => done(if si == 0 { Value::Object(None) } else { wrap(Node::Sheet(self.uids[si - 1])) }),
            "visible" => long(if self.wb.doc.sheets[si].hidden { 0 } else { -1 }),
            "activate" | "select" => {
                if self.wb.doc.sheets[si].hidden {
                    return Err(RtError::say(1004, "A hidden sheet cannot be selected.", "숨긴 시트는 선택할 수 없습니다."));
                }
                self.guard()?;
                self.activate_sheet(si);
                nothing()
            }
            "copy" => {
                let at = self.place(&a, 0)?.ok_or_else(|| not_here("Worksheet.Copy without Before or After"))?;
                self.op(json!({ "op": "copySheet", "sheet": si, "at": at }))?;
                self.activate_sheet(at);
                nothing()
            }
            "move" => {
                let at = self.place(&a, 0)?.ok_or_else(|| not_here("Worksheet.Move without Before or After"))?;
                let to = if at > si { at - 1 } else { at };
                if to != si {
                    self.op(json!({ "op": "moveSheet", "from": si, "to": to }))?;
                }
                nothing()
            }
            "delete" => {
                // The question before deleting is asked only when alerts are on; the run is one undo step.
                self.op(json!({ "op": "deleteSheet", "sheet": si }))?;
                self.after_delete();
                yes()
            }
            "calculate" => {
                self.settle();
                nothing()
            }
            "paste" | "pastespecial" if self.copied.is_none() && self.objects.is_some() => {
                let at = match a.get(0, "destination") {
                    Some(v @ Value::Object(_)) => Some(Rc::new(self.range_arg(uid, v)?)),
                    _ => None,
                };
                self.paste_objects(uid, at)?;
                nothing()
            }
            "paste" => {
                let target = match a.get(0, "destination") {
                    Some(v) => Rc::new(self.range_arg(uid, v)?),
                    None => self.selection.clone(),
                };
                self.paste(&target, "all", false, false, None)?;
                nothing()
            }
            "pastespecial" => {
                let target = self.selection.clone();
                self.paste(&target, "all", false, false, None)?;
                nothing()
            }
            "protect" => {
                let mut allow = serde_json::Map::new();
                for (i, n, k) in ALLOW {
                    if let Some(b) = a.flag(*i, n)? {
                        allow.insert(k.to_string(), json!(b));
                    }
                }
                if a.flag(1, "drawingobjects")? == Some(false) {
                    allow.insert("objects".into(), json!(true));
                }
                if self.wb.doc.sheets[si].protection.is_some() {
                    self.guard()?;
                    self.wb.doc.sheet_mut(si).protection = None;
                }
                self.op(json!({ "op": "protectSheet", "sheet": si, "password": a.text(0, "password")?, "allow": allow }))?;
                if a.flag(4, "userinterfaceonly")?.unwrap_or(false) {
                    self.open_sheets.insert(uid);
                } else {
                    self.open_sheets.remove(&uid);
                }
                nothing()
            }
            "unprotect" => {
                if self.wb.doc.sheets[si].protection.is_some() {
                    self.op(json!({ "op": "unprotectSheet", "sheet": si, "password": a.text(0, "password")? }))?;
                }
                self.open_sheets.remove(&uid);
                nothing()
            }
            "protectcontents" | "protectdrawingobjects" => boolean(self.wb.doc.sheets[si].protection.is_some()),
            "protectscenarios" | "protectionmode" => boolean(self.open_sheets.contains(&uid)),
            "autofiltermode" => boolean(self.wb.doc.sheets[si].filter.is_some()),
            "filtermode" => boolean(self.wb.doc.sheets[si].filter.as_ref().is_some_and(|f| !f.columns.is_empty())),
            "autofilter" => done(if self.wb.doc.sheets[si].filter.is_some() { wrap(Node::AutoFilter(uid)) } else { Value::Object(None) }),
            "showalldata" => {
                let Some(f) = self.wb.doc.sheets[si].filter.clone().filter(|f| !f.columns.is_empty()) else {
                    return Err(RtError::say(1004, "No rows are filtered out.", "필터로 숨긴 행이 없습니다."));
                };
                let list = f.columns.keys().filter_map(|k| k.parse::<u32>().ok()).map(|c| json!({ "op": "filterColumn", "sheet": si, "col": c, "criteria": null })).collect();
                self.op_list(list)?;
                nothing()
            }
            "standardwidth" => double(width_chars(self.wb.doc.sheets[si].default_col_width)),
            "standardheight" => double(self.wb.doc.sheets[si].default_row_height * 0.75),
            "enablecalculation" | "displaypagebreaks" | "enableselection" | "transitionexpeval" | "enableautofilter" | "enableoutlining" => boolean(name == "enablecalculation"),
            "printout" | "printpreview" => {
                self.guard()?;
                self.ask(json!({ "kind": "print", "sheet": si }), Pending::Nothing)
            }
            "exportasfixedformat" => self.ask(json!({ "kind": "pdf", "name": a.text(1, "filename")?, "sheet": si }), Pending::Nothing),
            "resetallpagebreaks" => {
                self.op(json!({ "op": "pageBreak", "sheet": si, "mode": "reset" }))?;
                nothing()
            }
            "tab" => give(Node::Tab(uid)),
            "outline" => give(Node::Outline(uid)),
            "pagesetup" => give(Node::PageSetup(uid)),
            "sort" => give(Node::Sort(uid, None)),
            "hpagebreaks" => self.or_item(Node::Breaks(uid, true), a),
            "vpagebreaks" => self.or_item(Node::Breaks(uid, false), a),
            "comments" => self.or_item(Node::Comments(uid), a),
            "hyperlinks" => self.or_item(Node::Links(uid, None), a),
            "chartobjects" => self.or_item(Node::Charts(uid), a),
            "shapes" => self.or_item(Node::Shapes(uid), a),
            "pictures" => self.or_item(Node::Pictures(uid), a),
            "listobjects" => self.or_item(Node::Tables(uid), a),
            "pivottables" => self.or_item(Node::Pivots(uid), a),
            "names" => self.or_item(Node::Names, a),
            "application" => give(Node::App),
            "buttons" | "checkboxes" | "optionbuttons" | "dropdowns" | "listboxes" | "spinners" | "scrollbars" | "labels" | "groupboxes" => {
                let kind = charts::control_kind(name).unwrap_or("button");
                self.or_item(Node::Controls(uid, kind), a)
            }
            "oleobjects" => self.or_item(Node::Files(uid), a),
            "querytables" | "scenarios" => Err(not_here(&format!("Worksheet.{name}"))),
            _ => Err(RtError::no_member("Worksheet", name)),
        }
    }

    /// A collection, or its item when an index is given.
    pub(super) fn or_item(&mut self, list: Node, a: Args) -> Run<Outcome> {
        if a.is_empty() {
            give(list)
        } else {
            self.member(&list, "item", a, Access::Get)
        }
    }

    /// The selection moves to a sheet that still exists.
    pub(super) fn after_delete(&mut self) {
        let uid = self.active_uid();
        if self.selection.sheet != uid {
            self.selection = Rc::new(Rng { sheet: uid, areas: vec![Rect::cell(0, 0)], by: By::Cells });
            self.active_cell = (0, 0);
            self.moved = true;
        }
    }

    fn sheets_call(&mut self, charts: bool, name: &str, a: Args) -> Run<Outcome> {
        let n = if charts { 0 } else { self.wb.doc.sheets.len() };
        match name {
            "count" => long(n as i64),
            "item" | "" => {
                if charts {
                    return Err(RtError::new(9));
                }
                let v = match a.need(0, "index")? {
                    // Sheets(Array("A", "B")) stands for its first sheet.
                    Value::Array(x) => x.data.first().cloned().ok_or_else(|| RtError::new(9))?,
                    v => self.plain(v)?,
                };
                let i = self.sheet_arg(Some(v))?.ok_or_else(|| RtError::new(9))?;
                give(Node::Sheet(self.uid(i)))
            }
            "parent" => give(Node::Book),
            "add" => {
                if charts {
                    return Err(not_here("Charts.Add"));
                }
                let mut at = self.place(&a, 0)?.unwrap_or(self.wb.doc.active);
                let count = a.int(2, "count")?.unwrap_or(1).clamp(1, 255);
                let mut made = 0;
                for _ in 0..count {
                    self.op(json!({ "op": "addSheet", "at": at }))?;
                    made = self.uid(at);
                    self.event(Node::Book, "workbook", "newsheet", vec![wrap(Node::Sheet(made))]);
                    at += 1;
                }
                self.after_delete();
                give(Node::Sheet(made))
            }
            "select" | "printout" => nothing(),
            "delete" => Err(not_here("Sheets.Delete")),
            _ => Err(RtError::no_member("Sheets", name)),
        }
    }

    pub(super) fn sheet_put(&mut self, n: &Node, name: &str, v: Value) -> Run<()> {
        let Node::Sheet(uid) = n else { return Err(RtError::no_member("Sheets", name)) };
        let si = self.si(*uid)?;
        let v = self.plain(v)?;
        match name {
            "name" | "" => {
                let t = v.to_text()?.to_string();
                if self.wb.doc.sheets[si].name == t {
                    return Ok(());
                }
                self.op(json!({ "op": "renameSheet", "sheet": si, "name": t }))?;
                self.names = self.wb.doc.sheets.iter().map(|s| s.name.clone()).collect();
                Ok(())
            }
            "visible" => {
                let show = v.to_f64()? != 0.0 && v.to_f64()? != 2.0;
                if self.wb.doc.sheets[si].hidden != show {
                    return Ok(());
                }
                self.op(json!({ "op": "hideSheet", "sheet": si, "hidden": !show }))?;
                self.after_delete();
                Ok(())
            }
            "autofiltermode" => {
                if !v.to_bool()? && self.wb.doc.sheets[si].filter.is_some() {
                    self.op(json!({ "op": "filter", "sheet": si, "range": null }))?;
                }
                Ok(())
            }
            "standardwidth" => {
                self.guard()?;
                self.wb.doc.sheet_mut(si).default_col_width = width_px(v.to_f64()?);
                Ok(())
            }
            "displaypagebreaks" | "enablecalculation" | "enableselection" | "enableautofilter" | "enableoutlining" | "scrollarea" => Ok(()),
            _ => Err(RtError::no_member("Worksheet", name)),
        }
    }
}

pub fn width_px(chars: f64) -> f64 {
    (chars * 7.0 + 5.0).round()
}
pub fn width_chars(px: f64) -> f64 {
    (((px - 5.0) / 7.0).max(0.0) * 100.0).round() / 100.0
}
