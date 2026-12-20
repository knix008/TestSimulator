//! Application, Workbooks, Workbook, Window, Names, document properties and file dialogs.

use super::*;

/// The application's members that a bare name may also be.
fn pick(n: &Node) -> Run<Outcome> {
    give(n.clone())
}

impl SheetHost {
    fn selection_node(&self) -> Node {
        Node::Range(self.selection.clone())
    }
    fn active_cell_node(&self) -> Node {
        let (r, c) = self.active_cell;
        Node::Range(Rc::new(Rng { sheet: self.active_uid(), areas: vec![Rect::cell(r, c)], by: By::Cells }))
    }
    fn ranges_of(&mut self, a: &Args) -> Run<Vec<Rc<Rng>>> {
        let mut out = Vec::new();
        for v in &a.pos {
            match v {
                Value::Object(Some(Obj::Host(h))) => match node::<Node>(h)? {
                    Node::Range(r) => out.push(r),
                    _ => return Err(RtError::new(13)),
                },
                Value::Object(None) => return Err(RtError::new(5)),
                Value::Missing => {}
                _ => return Err(RtError::new(13)),
            }
        }
        Ok(out)
    }

    pub(super) fn app_call(&mut self, name: &str, a: Args, access: Access) -> Run<Outcome> {
        let home = self.active_uid();
        if let Some(x) = window_edge(name) {
            return done(Value::Double(x));
        }
        match name {
            "application" | "parent" | "excel" => give(Node::App),
            "" | "name" => text("MyOmniDocs"),
            "range" | "cells" | "rows" | "columns" => self.sheet_call(&Node::Sheet(home), name, a, access),
            "activesheet" => pick(&Node::Sheet(home)),
            "activecell" => pick(&self.active_cell_node()),
            "selection" => pick(&self.selection_node()),
            "activeworkbook" | "thisworkbook" => pick(&Node::Book),
            "activewindow" => pick(&Node::Window),
            "windows" => pick(&Node::Window),
            "activechart" => done(self.active_chart_node()),
            "sheets" | "worksheets" | "charts" | "names" => self.book_call(&Node::Book, name, a),
            "workbooks" => {
                if a.is_empty() {
                    give(Node::Books)
                } else {
                    self.book_call(&Node::Books, "item", a)
                }
            }
            "worksheetfunction" => give(Node::Functions),
            "caller" => match &self.caller {
                Some((s, r)) => give(Node::Range(Rc::new(Rng { sheet: *s, areas: vec![*r], by: By::Cells }))),
                None => done(Value::Error(2023)),
            },
            "thiscell" => match &self.caller {
                Some((s, r)) => Ok(Outcome::Done(self.cell_at(*s, r.r1, r.c1))),
                None => Err(RtError::new(1004)),
            },
            "volatile" => {
                self.volatile |= a.flag(0, "volatile")?.unwrap_or(true);
                nothing()
            }
            "intersect" => {
                let list = self.ranges_of(&a)?;
                let Some(first) = list.first() else { return Err(RtError::new(449)) };
                let mut areas = first.areas.clone();
                for r in &list[1..] {
                    if r.sheet != first.sheet {
                        return Err(RtError::new(1004));
                    }
                    areas = areas.iter().flat_map(|x| r.areas.iter().filter_map(move |y| refs::intersect(x, y))).collect();
                }
                if areas.is_empty() {
                    return done(Value::Object(None));
                }
                give(Node::Range(Rc::new(Rng { sheet: first.sheet, areas, by: By::Cells })))
            }
            "union" => {
                let list = self.ranges_of(&a)?;
                let Some(first) = list.first() else { return Err(RtError::new(449)) };
                if list.iter().any(|r| r.sheet != first.sheet) {
                    return Err(RtError::new(1004));
                }
                let mut areas: Vec<Rect> = Vec::new();
                for x in list.iter().flat_map(|r| r.areas.iter()) {
                    if areas.iter().any(|y| y.contains_rect(x)) {
                        continue;
                    }
                    // Neighbours that make one rectangle become one.
                    let joined = areas.last_mut().is_some_and(|y| {
                        let down = y.c1 == x.c1 && y.c2 == x.c2 && x.r1 <= y.r2 + 1 && y.r1 <= x.r1;
                        let right = y.r1 == x.r1 && y.r2 == x.r2 && x.c1 <= y.c2 + 1 && y.c1 <= x.c1;
                        if down {
                            y.r2 = y.r2.max(x.r2);
                        } else if right {
                            y.c2 = y.c2.max(x.c2);
                        }
                        down || right
                    });
                    if !joined {
                        areas.push(*x);
                    }
                }
                give(Node::Range(Rc::new(Rng { sheet: first.sheet, areas, by: By::Cells })))
            }
            "evaluate" => {
                let t = self.plain(a.need(0, "name")?)?.to_text()?.to_string();
                self.evaluate(home, &t)
            }
            "inputbox" => {
                let dflt = a.get(2, "default");
                let a2 = self.plain_args(&a)?;
                let kind = a2.int(7, "type")?.unwrap_or(2);
                let dflt = match dflt {
                    Some(Value::Object(Some(Obj::Host(h)))) if kind & 8 != 0 => match node::<Node>(&h)? {
                        Node::Range(r) => refs::address(&r.first(), true, true, false, (0, 0)),
                        _ => String::new(),
                    },
                    _ => a2.text(2, "default")?.unwrap_or_default(),
                };
                let q = json!({ "kind": "inputbox", "prompt": a2.text(0, "prompt")?.unwrap_or_default(), "title": a2.text(1, "title")?.unwrap_or_default(), "default": dflt, "type": kind });
                self.ask(q.clone(), Pending::InputBox(kind, q))
            }
            "getopenfilename" => {
                let many = a.flag(4, "multiselect")?.unwrap_or(false);
                self.ask(json!({ "kind": "openName", "filter": a.text(0, "filefilter")?, "title": a.text(2, "title")?, "many": many }), Pending::OpenName(many))
            }
            "getsaveasfilename" => self.ask(json!({ "kind": "saveName", "name": a.text(0, "initialfilename")?, "filter": a.text(1, "filefilter")?, "title": a.text(3, "title")? }), Pending::SaveName),
            "filedialog" => {
                self.picked.clear();
                self.dialog.clear();
                give(Node::Dialog(a.need(0, "filedialogtype")?.to_i32()?))
            }
            "run" => {
                let macro_name = self.plain(a.need(0, "macro")?)?.to_text()?.to_string();
                Ok(Outcome::Run(vba::run::vm::Target::Name(macro_name), a.pos.into_iter().skip(1).filter(|v| !matches!(v, Value::Missing)).collect(), None))
            }
            "goto" => {
                let target = match a.get(0, "reference") {
                    Some(Value::Object(Some(Obj::Host(h)))) => match node::<Node>(&h)? {
                        Node::Range(r) => r,
                        _ => return Err(RtError::new(13)),
                    },
                    Some(v) => {
                        let t = v.to_text()?.to_string();
                        let t = if t.starts_with(['R', 'r']) && t[1..].starts_with(|c: char| c.is_ascii_digit()) { refs::from_r1c1(&t, 0, 0) } else { t };
                        Rc::new(self.parse_ref(home, &t)?)
                    }
                    None => self.selection.clone(),
                };
                let si = self.si(target.sheet)?;
                self.activate_sheet(si);
                self.select_range(&target, None)?;
                nothing()
            }
            "wait" => {
                let until = self.plain(a.need(0, "time")?)?.to_date()?;
                let now = vba::run::clock();
                // A time alone means today.
                let until = if until < 1.0 { now.floor() + until } else { until };
                let ms = ((until - now) * 86_400_000.0).clamp(0.0, 3_600_000.0);
                self.ask(json!({ "kind": "wait", "ms": ms.round() }), Pending::Wait)
            }
            "calculate" | "calculatefull" | "calculatefullrebuild" => {
                if !self.readonly {
                    self.dirty.clear();
                    self.wb.recalc_all();
                }
                nothing()
            }
            "calculation" => long(if self.manual { -4135 } else { -4105 }),
            "calculationstate" => long(0),
            "screenupdating" => boolean(self.screen),
            "displayalerts" => boolean(self.alerts),
            "enableevents" => boolean(self.events_on),
            "statusbar" => done(self.status.as_deref().map_or(Value::Bool(false), Value::str)),
            "displaystatusbar" | "visible" | "displayformulabar" | "interactive" | "enableanimations" | "displayscrollbars" | "asktoupdatelinks" | "usercontrol" | "enableautocomplete" => boolean(true),
            "cutcopymode" => match &self.copied {
                Some((_, cut)) => long(if *cut { 2 } else { 1 }),
                None => boolean(false),
            },
            "cursor" => long(-4143),
            "referencestyle" => long(1),
            "windowstate" => long(-4137),
            "version" => text("16.0"),
            "build" => long(0),
            "hwnd" => long(0),
            "operatingsystem" => text(if cfg!(target_os = "windows") { "Windows (64-bit) NT 10.00" } else { "Other" }),
            "username" => text(&self.wb.doc.props.author.clone()),
            "organizationname" | "productcode" => text(""),
            "path" | "defaultfilepath" | "startuppath" | "templatespath" | "userlibrarypath" => text(""),
            "caption" => text("MyOmniDocs"),
            "pathseparator" => text(if cfg!(target_os = "windows") { "\\" } else { "/" }),
            "decimalseparator" => text("."),
            "thousandsseparator" => text(","),
            "usesystemseparators" => boolean(true),
            "listseparator" => text(","),
            "standardfont" => text("Calibri"),
            "standardfontsize" => long(11),
            "sheetsinnewworkbook" => long(1),
            "international" => done(match a.int(0, "index")?.unwrap_or(0) {
                1 | 2 => Value::Long(if vba::run::korean() { 82 } else { 1 }),
                3 => Value::str("."),
                4 | 5 => Value::str(","),
                17 => Value::str("/"),
                _ => Value::str(""),
            }),
            "inchestopoints" => double(a.need(0, "inches")?.to_f64()? * 72.0),
            "centimeterstopoints" => double(a.need(0, "centimeters")?.to_f64()? * 72.0 / 2.54),
            "convertformula" => {
                let t = a.text(0, "formula")?.unwrap_or_default();
                let (from, to) = (a.int(1, "fromreferencestyle")?.unwrap_or(1), a.int(2, "toreferencestyle")?.unwrap_or(1));
                let (r, c) = self.active_cell;
                text(&match (from, to) {
                    (1, -4150) => refs::to_r1c1(&t, r, c),
                    (-4150, 1) => refs::from_r1c1(&t, r, c),
                    _ => t,
                })
            }
            "undo" => Err(not_here("Application.Undo")),
            "macrooptions" | "doevents" | "ontimecancel" | "displayfullscreen" | "printcommunication" | "recordmacro" => nothing(),
            "onkey" | "ontime" => Err(RtError::say(
                445,
                &format!("Application.{name} does not work here: macros run only when you start them."),
                &format!("Application.{name} 은(는) 여기서 쓸 수 없습니다. 매크로는 사용자가 시작할 때만 실행됩니다."),
            )),
            "quit" => self.ask(json!({ "kind": "quit" }), Pending::Nothing),
            "executeexcel4macro" | "registerxll" | "ddeinitiate" | "ddeexecute" => Err(RtError::blocked(name)),
            "dialogs" | "commandbars" | "speech" | "addins" | "comaddins" => Err(not_here(&format!("Application.{name}"))),
            _ => {
                // Application.Sum(…): a sheet function whose errors are values.
                let v = self.worksheet_function(name, &a)?;
                done(v)
            }
        }
    }

    /// Evaluate and [A1]: a range, or a formula's value.
    pub(super) fn evaluate(&mut self, home: u32, t: &str) -> Run<Outcome> {
        if let Ok(r) = self.parse_ref(home, t) {
            return give(Node::Range(Rc::new(r)));
        }
        self.settle();
        let si = self.si(home)?;
        let body = t.trim().trim_start_matches('=');
        let Ok(mut e) = sheetcore::formula::parse(body) else { return done(Value::Error(2029)) };
        sheetcore::tables::bind_expr(&self.wb.doc, si, 0, 0, &mut e);
        done(self.with_ctx(si, |ctx| ctx.eval(&e)))
    }

    /// The answer to Application.InputBox: a value of the kind asked for, or the question again.
    pub(super) fn input_box_answer(&mut self, kind: i64, question: Json, answer: Json) -> Run<Outcome> {
        let Some(t) = answer.as_str() else { return boolean(false) };
        let t = t.trim();
        let again = |host: &mut SheetHost, en: &str, ko: &str| {
            let mut q = question.clone();
            q["error"] = json!(if vba::run::korean() { ko } else { en });
            q["default"] = json!(t);
            host.ask(q.clone(), Pending::InputBox(kind, q))
        };
        if kind & 8 != 0 {
            let home = self.active_uid();
            return match self.parse_ref(home, t) {
                Ok(r) => give(Node::Range(Rc::new(r))),
                Err(_) => again(self, "The reference is not valid.", "올바른 참조가 아닙니다."),
            };
        }
        if kind == 0 {
            return text(&if t.starts_with('=') { t.to_string() } else { format!("=\"{t}\"") });
        }
        let value = if t.starts_with('=') {
            let home = self.active_uid();
            match self.evaluate(home, t)? {
                Outcome::Done(v) => self.plain(v)?,
                o => return Ok(o),
            }
        } else {
            match sheetcore::numfmt::parse_number_text(t, self.wb.this_year()) {
                Some((n, _)) if kind & 1 != 0 => Value::Double(n),
                _ if kind & 4 != 0 && matches!(t.to_lowercase().as_str(), "true" | "false") => Value::Bool(t.eq_ignore_ascii_case("true")),
                _ => Value::str(t),
            }
        };
        let fits = match &value {
            Value::Double(_) => kind & (1 | 2) != 0,
            Value::Bool(_) => kind & (4 | 2) != 0,
            Value::Array(_) => kind & 64 != 0,
            Value::Str(_) => kind & 2 != 0,
            Value::Error(_) => kind & 16 != 0,
            _ => true,
        };
        if !fits {
            return again(self, "Please type a number.", "숫자를 입력해 주세요.");
        }
        done(if kind == 2 { Value::Str(value.to_text()?) } else { value })
    }

    pub(super) fn app_put(&mut self, name: &str, v: Value) -> Run<()> {
        let v = self.plain(v)?;
        match name {
            "screenupdating" => self.screen = v.to_bool()?,
            "displayalerts" => self.alerts = v.to_bool()?,
            "enableevents" => self.events_on = v.to_bool()?,
            "calculation" => {
                self.manual = v.to_i32()? == -4135;
                if !self.manual {
                    self.settle();
                }
            }
            "statusbar" => {
                self.status = match v {
                    Value::Bool(false) => None,
                    v => Some(v.to_text()?.to_string()),
                }
            }
            "cutcopymode" => self.copied = None,
            "cursor" | "displaystatusbar" | "visible" | "windowstate" | "interactive" | "enablecancelkey" | "displayformulabar" | "caption" | "referencestyle" | "printcommunication" | "asktoupdatelinks" | "enableanimations" | "displayfullscreen" | "maxchange" | "iteration" | "maxiterations" | "displaycommentindicator" | "copyobjectswithcells" | "defaultfilepath" | "sheetsinnewworkbook" | "automationsecurity" | "usesystemseparators" | "width" | "height" | "left" | "top" | "enableautocomplete" | "displayclipboardwindow" => {}
            "username" => {
                let t = v.to_text()?.to_string();
                self.op(json!({ "op": "props", "author": t }))?;
            }
            "onkey" | "ontime" | "onrepeat" | "onundo" => return Err(not_here(&format!("Application.{name}"))),
            "activecell" | "selection" => {
                let n = if name == "activecell" { self.active_cell_node() } else { self.selection_node() };
                return self.set_member(&n, "", Args::default(), v);
            }
            _ => return Err(RtError::no_member("Application", name)),
        }
        Ok(())
    }

    // ───────────────────────── workbook

    pub(super) fn book_call(&mut self, n: &Node, name: &str, a: Args) -> Run<Outcome> {
        match n {
            Node::Books => match name {
                "count" => long(1),
                "item" | "" => {
                    let v = self.plain(a.need(0, "index")?)?;
                    let ok = match which(&v)? {
                        Which::At(i) => i == 0,
                        Which::Name(s) => s == self.book_name.to_lowercase() || self.book_name.to_lowercase().rsplit_once('.').is_some_and(|(b, _)| b == s),
                    };
                    if ok {
                        give(Node::Book)
                    } else {
                        Err(RtError::new(9))
                    }
                }
                "open" | "add" | "opentext" | "openxml" => Err(RtError::say(
                    445,
                    "A macro works with the workbook it belongs to; it cannot open or make other workbooks here.",
                    "매크로는 자신이 들어 있는 통합 문서에서만 동작합니다. 여기서는 다른 통합 문서를 열거나 만들 수 없습니다.",
                )),
                _ => Err(RtError::no_member("Workbooks", name)),
            },
            Node::Book => match name {
                "" | "name" => text(&self.book_name.clone()),
                "fullname" | "fullnameurlencoded" => text(&if self.book_path.is_empty() { self.book_name.clone() } else { format!("{}{}{}", self.book_path, if self.book_path.contains('\\') { '\\' } else { '/' }, self.book_name) }),
                "path" => text(&self.book_path.clone()),
                "parent" => give(Node::App),
                "sheets" | "worksheets" | "charts" => {
                    let list = Node::Sheets(name == "charts");
                    if a.is_empty() {
                        give(list)
                    } else {
                        self.sheet_call(&list, "item", a, Access::Get)
                    }
                }
                "activesheet" => give(Node::Sheet(self.active_uid())),
                "activechart" => done(self.active_chart_node()),
                "pivotcaches" => give(Node::PivotCaches),
                "iconsets" => match a.get(0, "index") {
                    Some(_) => self.part_call(&Node::IconSets, "item", a),
                    None => give(Node::IconSets),
                },
                "names" => {
                    if a.is_empty() {
                        give(Node::Names)
                    } else {
                        self.book_call(&Node::Names, "item", a)
                    }
                }
                "windows" => give(Node::Window),
                "activate" => nothing(),
                "codename" => text(&sheetcore::misc::book(&self.wb.doc).and_then(|b| b.code_name.clone()).or_else(|| self.modules.iter().find(|m| m.1).map(|m| m.0.clone())).unwrap_or_else(|| "ThisWorkbook".into())),
                "saved" => boolean(self.saved),
                "hasvbproject" => boolean(true),
                "readonly" | "readonlyrecommended" | "haspassword" | "multiuserediting" | "final" | "isaddin" | "date1904" => boolean(false),
                "fileformat" => long(formats::number('s', &self.book_name)),
                "title" => text(&self.wb.doc.props.title.clone()),
                "author" => text(&self.wb.doc.props.author.clone()),
                "builtindocumentproperties" => {
                    if a.is_empty() {
                        give(Node::Props)
                    } else {
                        self.book_call(&Node::Props, "item", a)
                    }
                }
                "save" => {
                    self.saved = true;
                    self.ask(json!({ "kind": "saveBook" }), Pending::Nothing)
                }
                "saveas" | "savecopyas" => {
                    let ext = formats::ending('s', if name == "saveas" { a.int(1, "fileformat")? } else { None });
                    let file = a.text(0, "filename")?;
                    if ext == Some("pdf") {
                        return self.ask(json!({ "kind": "pdf", "name": file }), Pending::Nothing);
                    }
                    self.saved = true;
                    self.ask(json!({ "kind": "saveBook", "as": true, "copy": name == "savecopyas", "name": file, "ext": ext }), Pending::Nothing)
                }
                "exportasfixedformat" => self.ask(json!({ "kind": "pdf", "name": a.text(1, "filename")? }), Pending::Nothing),
                "printout" | "printpreview" => self.ask(json!({ "kind": "print" }), Pending::Nothing),
                "close" => self.ask(json!({ "kind": "closeDoc", "save": a.flag(0, "savechanges")?, "name": null }), Pending::Nothing),
                "sendmail" | "sendforreview" | "sendfaxoverinternet" => {
                    if name != "sendmail" {
                        return Err(not_here(&format!("Workbook.{name}")));
                    }
                    let to: Vec<String> = match a.get(0, "recipients") {
                        Some(Value::Array(l)) => l.data.iter().map(|v| v.to_text().map(|t| t.to_string())).collect::<Run<_>>()?,
                        Some(v) => v.to_text()?.split(';').map(|t| t.trim().to_string()).filter(|t| !t.is_empty()).collect(),
                        None => Vec::new(),
                    };
                    self.ask(json!({ "kind": "mail", "messages": [{ "to": to, "subject": a.text(1, "subject")?, "document": true }] }), Pending::Nothing)
                }
                "protect" => {
                    let pw = a.text(0, "password")?;
                    self.op(json!({ "op": "protectBook", "password": pw, "structure": a.flag(1, "structure")?.unwrap_or(true) }))?;
                    nothing()
                }
                "unprotect" => {
                    if self.wb.doc.protection.is_some() {
                        let pw = a.text(0, "password")?;
                        self.op(json!({ "op": "unprotectBook", "password": pw }))?;
                    }
                    nothing()
                }
                "protectstructure" => boolean(self.wb.doc.protection.as_ref().is_some_and(|p| p.structure)),
                "refreshall" => {
                    for i in 0..self.wb.doc.sheets.len() {
                        if !self.wb.doc.sheets[i].pivots.is_empty() {
                            self.op(json!({ "op": "refreshPivot", "sheet": i }))?;
                        }
                    }
                    nothing()
                }
                "styles" => {
                    let s = a.text(0, "index")?.unwrap_or_else(|| "Normal".into());
                    give(Node::Style(s))
                }
                _ => Err(RtError::no_member("Workbook", name)),
            },
            Node::Window => self.window_call(name, &a),
            Node::Names => match name {
                "count" => long(self.wb.doc.names.len() as i64),
                "item" | "" => {
                    let v = self.plain(a.need(0, "index")?)?;
                    let found = match which(&v)? {
                        Which::At(i) => self.wb.doc.names.get(i).map(|n| n.name.clone()),
                        Which::Name(s) => self.wb.doc.name(&s).map(|n| n.name.clone()),
                    };
                    give(Node::Name(found.ok_or_else(|| RtError::new(1004))?))
                }
                "add" => {
                    let nm = a.text(0, "name")?.ok_or_else(|| RtError::new(449))?;
                    let refers = match a.get(1, "refersto") {
                        Some(Value::Object(Some(Obj::Host(h)))) => match node::<Node>(&h)? {
                            Node::Range(r) => self.full_ref(&r)?,
                            _ => return Err(RtError::new(13)),
                        },
                        Some(v) => v.to_text()?.to_string(),
                        None => match a.text(9, "referstor1c1")? {
                            Some(t) => refs::from_r1c1(&t, self.active_cell.0, self.active_cell.1),
                            None => {
                                let s = self.selection.clone();
                                self.full_ref(&s)?
                            }
                        },
                    };
                    // "Sheet1!Name" is kept under its plain name.
                    let nm = nm.rsplit('!').next().unwrap_or(&nm).to_string();
                    self.op(json!({ "op": "name", "name": nm, "ref": refers }))?;
                    give(Node::Name(nm))
                }
                _ => Err(RtError::no_member("Names", name)),
            },
            Node::Name(nm) => {
                let d = self.wb.doc.name(nm).cloned().ok_or_else(|| RtError::new(1004))?;
                match name {
                    "name" | "namelocal" => text(&d.name),
                    "refersto" | "value" | "" | "referstolocal" => text(&format!("={}", d.refers)),
                    "referstor1c1" => text(&format!("={}", refs::to_r1c1(&d.refers, 0, 0))),
                    "referstorange" => {
                        let home = self.active_uid();
                        give(Node::Range(Rc::new(self.parse_ref(home, &d.refers)?)))
                    }
                    "visible" => boolean(true),
                    "parent" => give(Node::Book),
                    "delete" => {
                        self.op(json!({ "op": "name", "name": d.name, "ref": null }))?;
                        nothing()
                    }
                    _ => Err(RtError::no_member("Name", name)),
                }
            }
            Node::Props => match name {
                "item" | "" => {
                    let v = self.plain(a.need(0, "index")?)?;
                    give(Node::Prop(match v {
                        Value::Str(s) => s.to_lowercase(),
                        v => ["", "title", "subject", "author", "keywords", "comments"].get(v.to_i32()?.max(0) as usize).copied().unwrap_or("title").to_string(),
                    }))
                }
                "count" => long(5),
                _ => Err(RtError::no_member("DocumentProperties", name)),
            },
            Node::Prop(p) => match name {
                "" | "value" => text(&self.prop(p)?),
                "name" => text(p),
                _ => Err(RtError::no_member("DocumentProperty", name)),
            },
            Node::Dialog(kind) => match name {
                "show" => {
                    let t = |h: &SheetHost, k: &str| h.dialog.get(k).and_then(|v| v.to_text().ok()).map(|t| t.to_string());
                    let q = json!({ "kind": if *kind == 2 { "saveName" } else if *kind == 4 { "folder" } else { "openName" }, "title": t(self, "title"), "name": t(self, "initialfilename"), "many": self.dialog.get("allowmultiselect").is_some_and(|v| v.to_bool().unwrap_or(false)) });
                    self.ask(q, Pending::Dialog)
                }
                "execute" => Err(not_here("FileDialog.Execute")),
                "selecteditems" => {
                    if a.is_empty() {
                        give(Node::DialogItems)
                    } else {
                        self.book_call(&Node::DialogItems, "item", a)
                    }
                }
                // Filters.Clear and Filters.Add are accepted.
                "filters" | "clear" | "add" => give(n.clone()),
                _ => done(self.dialog.get(name).cloned().unwrap_or(Value::str(""))),
            },
            Node::DialogItems => match name {
                "count" => long(self.picked.len() as i64),
                "item" | "" => {
                    let i = a.need(0, "index")?.to_i32()?;
                    text(&self.picked.get((i - 1) as usize).cloned().ok_or_else(|| RtError::new(9))?)
                }
                _ => Err(RtError::no_member("FileDialogSelectedItems", name)),
            },
            _ => Err(RtError::new(438)),
        }
    }

    fn prop(&self, p: &str) -> Run<String> {
        let more = |k: &str| sheetcore::misc::book(&self.wb.doc).and_then(|b| b.props.get(k).cloned()).unwrap_or_default();
        Ok(match p {
            "title" => self.wb.doc.props.title.clone(),
            "author" => self.wb.doc.props.author.clone(),
            "comments" => more("description"),
            "subject" | "keywords" | "category" | "status" | "company" | "manager" => more(p),
            _ => return Err(RtError::new(5)),
        })
    }

    /// "Sheet1!$A$1:$B$2".
    pub(super) fn full_ref(&self, r: &Rng) -> Run<String> {
        let p = self.sheet_prefix(r.sheet)?;
        Ok(r.areas.iter().map(|x| format!("{p}{}", refs::address(x, true, true, false, (0, 0)))).collect::<Vec<_>>().join(","))
    }

    pub(super) fn book_put(&mut self, n: &Node, name: &str, v: Value) -> Run<()> {
        let v = if let (Node::Name(_), Value::Object(Some(Obj::Host(h)))) = (n, &v) {
            match node::<Node>(h)? {
                Node::Range(r) => Value::str(&self.full_ref(&r)?),
                _ => v,
            }
        } else {
            self.plain(v)?
        };
        match (n, name) {
            (Node::Book, "saved") => self.saved = v.to_bool()?,
            (Node::Book, "title" | "author") => {
                let t = v.to_text()?.to_string();
                self.op(json!({ "op": "props", name: t }))?;
            }
            (Node::Book, "date1904" | "precisionasdisplayed" | "displaydrawingobjects" | "updatelinks" | "checkcompatibility") => {}
            (Node::Name(nm), "refersto" | "value" | "" | "name") => {
                let t = v.to_text()?.to_string();
                if name == "name" {
                    let d = self.wb.doc.name(nm).cloned().ok_or_else(|| RtError::new(1004))?;
                    return self.op_list(vec![json!({ "op": "name", "name": t, "ref": d.refers }), json!({ "op": "name", "name": d.name, "ref": null })]);
                }
                self.op(json!({ "op": "name", "name": nm, "ref": t }))?;
            }
            (Node::Name(_), "visible" | "comment") => {}
            (Node::Prop(p), "" | "value") => {
                let t = v.to_text()?.to_string();
                match p.as_str() {
                    "title" | "author" => self.op(json!({ "op": "props", p.as_str(): t }))?,
                    _ => {
                        self.prop(p)?;
                        self.guard()?;
                        let k = if p == "comments" { "description" } else { p };
                        sheetcore::misc::book_mut(&mut self.wb.doc).props.insert(k.to_string(), t);
                    }
                }
            }
            (Node::Dialog(_), k) => {
                self.dialog.insert(k.to_string(), v);
            }
            (Node::Window, _) => self.window_put(name, v)?,
            _ => return Err(RtError::no_member(&n.type_name(), name)),
        }
        Ok(())
    }

    // ───────────────────────── window

    fn window_call(&mut self, name: &str, a: &Args) -> Run<Outcome> {
        let si = self.wb.doc.active;
        let s = &self.wb.doc.sheets[si];
        if let Some(x) = window_edge(name) {
            return done(Value::Double(x));
        }
        match name {
            "" | "caption" => text(&self.book_name.clone()),
            "item" => give(Node::Window),
            "count" => long(1),
            "activate" => nothing(),
            "zoom" => long((s.zoom * 100.0).round() as i64),
            "freezepanes" => boolean(s.freeze != (0, 0)),
            "splitrow" => long(s.freeze.0 as i64),
            "splitcolumn" => long(s.freeze.1 as i64),
            "displaygridlines" => boolean(s.gridlines),
            "displayformulas" => boolean(s.show_formulas),
            "displayheadings" | "displayworkbooktabs" | "visible" | "displayzeros" | "displayoutline" => boolean(true),
            "scrollrow" => long(self.active_cell.0 as i64 + 1),
            "scrollcolumn" => long(self.active_cell.1 as i64 + 1),
            "view" => long(1),
            "windowstate" => long(-4137),
            "selection" | "rangeselection" => give(self.selection_node()),
            "activecell" => give(self.active_cell_node()),
            "activesheet" => give(Node::Sheet(self.active_uid())),
            "selectedsheets" => give(Node::Sheets(false)),
            "visiblerange" => self.sheet_call(&Node::Sheet(self.active_uid()), "usedrange", Args::default(), Access::Get),
            "smallscroll" | "largescroll" | "scrollintoview" => {
                let _ = a;
                nothing()
            }
            "printout" | "printpreview" => self.ask(json!({ "kind": "print" }), Pending::Nothing),
            "close" => self.ask(json!({ "kind": "closeDoc", "save": a.flag(0, "savechanges")?, "name": null }), Pending::Nothing),
            _ => Err(RtError::no_member("Window", name)),
        }
    }

    fn window_put(&mut self, name: &str, v: Value) -> Run<()> {
        let si = self.wb.doc.active;
        let (fr, fc) = self.wb.doc.sheets[si].freeze;
        match name {
            "freezepanes" => {
                let on = v.to_bool()?;
                let (r, c) = if !on {
                    (0, 0)
                } else if (fr, fc) != (0, 0) {
                    (fr, fc)
                } else {
                    let f = self.selection.first();
                    (if whole_cols(&f) { 0 } else { self.active_cell.0 }, if whole_rows(&f) { 0 } else { self.active_cell.1 })
                };
                self.op(json!({ "op": "freeze", "sheet": si, "rows": r, "cols": c }))
            }
            "splitrow" => self.op(json!({ "op": "freeze", "sheet": si, "rows": v.to_i32()?.max(0), "cols": fc })),
            "splitcolumn" => self.op(json!({ "op": "freeze", "sheet": si, "rows": fr, "cols": v.to_i32()?.max(0) })),
            "zoom" => {
                let z = match v {
                    Value::Bool(_) => 1.0,
                    v => v.to_f64()? / 100.0,
                };
                self.op(json!({ "op": "zoom", "sheet": si, "zoom": z }))
            }
            "displaygridlines" => self.op(json!({ "op": "gridlines", "sheet": si, "show": v.to_bool()? })),
            "displayformulas" => self.op(json!({ "op": "showFormulas", "sheet": si, "on": v.to_bool()? })),
            "scrollrow" | "scrollcolumn" | "view" | "windowstate" | "displayheadings" | "displayzeros" | "displayworkbooktabs" | "caption" | "visible" | "displayoutline" | "displayhorizontalscrollbar" | "displayverticalscrollbar" | "tabratio" => Ok(()),
            _ => Err(RtError::no_member("Window", name)),
        }
    }
}
