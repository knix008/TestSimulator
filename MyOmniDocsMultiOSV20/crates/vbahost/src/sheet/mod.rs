//! The spreadsheet's objects for macros: Application, Workbook, Worksheet, Range and what belongs to them.
//!
//! The host holds the workbook while a slice of a macro runs (`api` swaps it in and out). Cells are
//! written straight into the model and calculated when a formula's value is next read; everything
//! else goes through the same operations the editor uses.

mod across;
mod app;
mod chartlooks;
mod charts;
mod format;
mod functions;
mod objects;
mod parts;
mod range;
mod refs;
mod sheets;
mod tables;
pub mod udf;

use crate::consts;
use crate::formats;
use crate::el::Part;
use crate::obj::*;
use serde_json::{json, Value as Json};
use sheetcore::addr::{Rect, MAX_COLS, MAX_ROWS};
use sheetcore::model::Doc;
use sheetcore::ops;
use sheetcore::value::{ErrKind, Value as Cell};
use sheetcore::Workbook;
use std::collections::{HashMap, HashSet};
use std::rc::Rc;
use vba::project::ModuleKind;
use vba::run::error::{RtError, Run};
use vba::run::objects::{HostRef, Obj};
use vba::run::value::{Array, Value};
use vba::run::vm::{Access, Args, Event, Host, Outcome};

/// What a range counts and goes through: its cells, rows or columns.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum By {
    Cells,
    Rows,
    Cols,
}

#[derive(Clone, PartialEq, Debug)]
pub struct Rng {
    /// The sheet's number (it keeps it when sheets move).
    pub sheet: u32,
    pub areas: Vec<Rect>,
    pub by: By,
}

impl Rng {
    pub fn first(&self) -> Rect {
        self.areas[0]
    }
    pub fn count(&self) -> u64 {
        self.areas.iter().map(|a| a.area()).sum()
    }
    pub fn one(&self) -> bool {
        self.areas.len() == 1 && self.areas[0].area() == 1
    }
    pub fn ranges(&self) -> Json {
        Json::Array(self.areas.iter().map(|r| json!({ "r1": r.r1, "c1": r.c1, "r2": r.r2, "c2": r.c2 })).collect())
    }
}

#[derive(Clone, PartialEq, Debug)]
pub enum Node {
    App,
    Functions,
    Books,
    Book,
    /// All sheets; true: chart sheets (there are none).
    Sheets(bool),
    Sheet(u32),
    Range(Rc<Rng>),
    Areas(Rc<Rng>),
    Font(Rc<Rng>),
    Interior(Rc<Rng>),
    Borders(Rc<Rng>),
    Border(Rc<Rng>, i32),
    Characters(Rc<Rng>, usize, usize),
    /// The letters of a part of a cell's text.
    Letters(Rc<Rng>, usize, usize),
    IconSets,
    /// A set by its number, and one of its icons from 1.
    IconSet(i64),
    Icon(i64, usize),
    Style(String),
    Validation(Rc<Rng>),
    Conditions(Rc<Rng>),
    Condition(u32, usize, parts::CondPart),
    Comments(u32),
    Comment(u32, u32, u32),
    Links(u32, Option<Rc<Rng>>),
    Link(u32, u32, u32),
    Names,
    Name(String),
    Window,
    AutoFilter(u32),
    Filters(u32),
    Filter(u32, usize),
    Sort(u32, Option<String>),
    SortFields(u32, Option<String>),
    SortField(u32, Option<String>, usize),
    PageSetup(u32),
    /// Manual page breaks; true: of rows.
    Breaks(u32, bool),
    /// One of them: before this row or column.
    Break(u32, bool, u32),
    Tab(u32),
    Outline(u32),
    Charts(u32),
    Chart(u32, String, charts::ChartPart),
    Shapes(u32),
    /// (Several shapes: their ids joined.)
    Shape(u32, String, Part),
    Pictures(u32),
    /// Files put on a sheet (OLEObjects).
    Files(u32),
    Freeform(u32, crate::freeform::Path),
    Tables(u32),
    Table(u32, String, tables::TablePart),
    Pivots(u32),
    Pivot(u32, String, tables::PivotPart),
    PivotCaches,
    /// By its source range.
    PivotCache(String),
    /// The form controls of a kind.
    Controls(u32, &'static str),
    Dialog(i32),
    DialogItems,
    Props,
    Prop(String),
}

impl Kind for Node {
    fn type_name(&self) -> String {
        match self {
            Node::App => "Application",
            Node::Functions => "WorksheetFunction",
            Node::Books => "Workbooks",
            Node::Book => "Workbook",
            Node::Sheets(_) => "Sheets",
            Node::Sheet(_) => "Worksheet",
            Node::Range(_) => "Range",
            Node::Areas(_) => "Areas",
            Node::Font(_) => "Font",
            Node::Interior(_) => "Interior",
            Node::Borders(_) => "Borders",
            Node::Border(..) => "Border",
            Node::Characters(..) => "Characters",
            Node::Letters(..) => "Font",
            Node::IconSets => "IconSets",
            Node::IconSet(_) => "IconSet",
            Node::Icon(..) => "Icon",
            Node::Style(_) => "Style",
            Node::Validation(_) => "Validation",
            Node::Conditions(_) => "FormatConditions",
            Node::Condition(_, _, p) => p.type_name(),
            Node::Comments(_) => "Comments",
            Node::Comment(..) => "Comment",
            Node::Links(..) => "Hyperlinks",
            Node::Link(..) => "Hyperlink",
            Node::Names => "Names",
            Node::Name(_) => "Name",
            Node::Window => "Window",
            Node::AutoFilter(_) => "AutoFilter",
            Node::Filters(_) => "Filters",
            Node::Filter(..) => "Filter",
            Node::Sort(..) => "Sort",
            Node::SortFields(..) => "SortFields",
            Node::SortField(..) => "SortField",
            Node::PageSetup(_) => "PageSetup",
            Node::Breaks(_, r) => {
                if *r {
                    "HPageBreaks"
                } else {
                    "VPageBreaks"
                }
            }
            Node::Break(..) => "PageBreak",
            Node::Tab(_) => "Tab",
            Node::Outline(_) => "Outline",
            Node::Charts(_) => "ChartObjects",
            Node::Chart(_, _, p) => p.type_name(),
            Node::Shapes(_) => "Shapes",
            Node::Shape(_, id, Part::Shape) if id.contains(objects::JOIN) => "ShapeRange",
            Node::Shape(_, _, p) => p.type_name(),
            Node::Pictures(_) => "Pictures",
            Node::Files(_) => "OLEObjects",
            Node::Freeform(..) => "FreeformBuilder",
            Node::Tables(_) => "ListObjects",
            Node::Table(_, _, p) => p.type_name(),
            Node::Pivots(_) => "PivotTables",
            Node::Pivot(_, _, p) => p.type_name(),
            Node::PivotCaches => "PivotCaches",
            Node::PivotCache(_) => "PivotCache",
            Node::Controls(..) => "Controls",
            Node::Dialog(_) => "FileDialog",
            Node::DialogItems => "FileDialogSelectedItems",
            Node::Props => "DocumentProperties",
            Node::Prop(_) => "DocumentProperty",
        }
        .to_string()
    }
}

/// A question to the user and what its answer means.
enum Pending {
    InputBox(i64, Json),
    OpenName(bool),
    SaveName,
    Dialog,
    Wait,
    Nothing,
    Yes,
    /// A picture for a sheet at a place (points).
    Picture(u32, [Option<f64>; 4]),
    /// A file for a sheet at a place (points); its path.
    File(u32, [Option<f64>; 4], String),
    /// A picture of cells or objects for the clipboard.
    Copied,
}

/// The sort settings of a sheet's or table's Sort object.
#[derive(Default, Clone)]
struct SortSpec {
    /// The key's column, ascending, its own order, the colour or icon that comes first (`{ on, look }`).
    keys: Vec<(Rng, bool, Vec<String>, Json)>,
    range: Option<Rng>,
    header: i64,
    case: bool,
    /// Left to right instead of top to bottom.
    across: bool,
}

/// A key of the calculation: sheet, row, column.
type Key = (usize, u32, u32);

pub struct SheetHost {
    pub wb: Workbook,
    /// The sheets' numbers, beside `wb.doc.sheets`.
    uids: Vec<u32>,
    names: Vec<String>,
    next_uid: u32,
    pub book_name: String,
    pub book_path: String,
    selection: Rc<Rng>,
    active_cell: (u32, u32),
    /// The selection was changed by the macro.
    pub moved: bool,
    dirty: Vec<Key>,
    /// How many of these have their own value although the rest waits (manual calculation).
    fresh: usize,
    manual: bool,
    events_on: bool,
    alerts: bool,
    screen: bool,
    pub status: Option<String>,
    copied: Option<(Rc<Rng>, bool)>,
    /// Objects or a picture copied by a macro.
    objects: Option<objects::Held>,
    queue: Vec<Event>,
    /// The ends of the handlers' names the project has ("change", "open"…).
    pub handlers: HashSet<String>,
    pending: HashMap<u64, Pending>,
    next_token: u64,
    /// A function called from a cell may not change anything; the cell it is called from.
    pub caller: Option<(u32, Rect)>,
    pub readonly: bool,
    /// Application.Volatile was called.
    pub volatile: bool,
    sorts: HashMap<(u32, Option<String>), SortSpec>,
    /// Protected with UserInterfaceOnly: macros may still change them.
    open_sheets: HashSet<u32>,
    last_find: Option<refs::Finding>,
    /// The chart and the shape a macro chose last.
    active_chart: Option<(u32, String)>,
    picked_shape: Option<(u32, String)>,
    /// Tables that were given a new name: old (lower case) to new.
    renamed: HashMap<String, String>,
    /// Pivot tables without fields yet.
    drafts: Vec<(u32, sheetcore::model::Pivot)>,
    picked: Vec<String>,
    dialog: HashMap<String, Value>,
    saved: bool,
    /// The document modules in the project's order: (name, is the workbook).
    pub modules: Vec<(String, bool)>,
    /// A wish for the page at the end of the run (print, save…).
    pub wishes: Vec<Json>,
}

const TYPES: &[&str] = &[
    "application", "workbooks", "workbook", "sheets", "worksheets", "worksheet", "range", "areas", "font", "interior", "borders", "border", "characters", "style", "validation", "formatconditions", "formatcondition", "colorscale", "databar", "iconsetcondition", "top10", "uniquevalues", "aboveaverage", "comments", "comment", "hyperlinks", "hyperlink", "names", "name", "window", "autofilter", "filters", "filter",
    "sort", "sortfields", "sortfield", "pagesetup", "hpagebreaks", "vpagebreaks", "tab", "outline", "chartobjects", "chartobject", "chart", "charts", "series", "seriescollection", "axis", "axes", "charttitle", "axistitle", "legend", "datalabels", "trendline", "trendlines", "chartarea", "plotarea", "chartformat", "gridlines", "point", "points", "shapes", "shape", "shaperange", "pictures", "picture", "freeformbuilder", "chartgroup", "fillformat", "lineformat", "colorformat", "shadowformat", "textframe", "textframe2", "textrange", "textrange2",
    "listobjects", "listobject", "listcolumns", "listcolumn", "listrows", "listrow", "pivottables", "pivottable", "pivotcache", "pivotfield", "pivotitem", "worksheetfunction", "filedialog", "documentproperties", "documentproperty",
];

const GLOBALS: &[&str] = &[
    "application", "excel", "range", "cells", "rows", "columns", "activesheet", "activecell", "activeworkbook", "activewindow", "activechart", "thisworkbook", "thiscell", "selection", "sheets", "worksheets", "charts", "workbooks", "names", "worksheetfunction", "evaluate", "intersect", "union", "calculate", "run",
];

/// What a sheet's own module means by a bare name.
const SHEET_MEMBERS: &[&str] = &[
    "range", "cells", "rows", "columns", "name", "index", "visible", "activate", "select", "copy", "move", "delete", "paste", "pastespecial", "protect", "unprotect", "protectcontents", "usedrange", "autofiltermode", "autofilter", "filtermode", "showalldata", "sort", "listobjects", "chartobjects", "shapes", "pictures", "comments", "hyperlinks", "pagesetup", "printout", "calculate", "tab", "codename", "parent", "next", "previous", "outline", "pivottables", "evaluate", "names", "standardwidth", "standardheight", "application",
];
const BOOK_MEMBERS: &[&str] = &["name", "fullname", "path", "sheets", "worksheets", "charts", "activesheet", "names", "save", "saveas", "savecopyas", "close", "saved", "activate", "protect", "unprotect", "protectstructure", "builtindocumentproperties", "title", "author", "codename", "refreshall", "printout", "windows", "application"];

impl SheetHost {
    pub fn new() -> SheetHost {
        SheetHost {
            wb: Workbook::new("en"),
            uids: Vec::new(),
            names: Vec::new(),
            next_uid: 1,
            book_name: "Book1".into(),
            book_path: String::new(),
            selection: Rc::new(Rng { sheet: 0, areas: vec![Rect::cell(0, 0)], by: By::Cells }),
            active_cell: (0, 0),
            moved: false,
            dirty: Vec::new(),
            fresh: 0,
            manual: false,
            events_on: true,
            alerts: true,
            screen: true,
            status: None,
            copied: None,
            objects: None,
            queue: Vec::new(),
            handlers: HashSet::new(),
            pending: HashMap::new(),
            next_token: 1,
            caller: None,
            readonly: false,
            volatile: false,
            sorts: HashMap::new(),
            open_sheets: HashSet::new(),
            last_find: None,
            active_chart: None,
            picked_shape: None,
            renamed: HashMap::new(),
            drafts: Vec::new(),
            picked: Vec::new(),
            dialog: HashMap::new(),
            saved: true,
            modules: Vec::new(),
            wishes: Vec::new(),
        }
    }

    // ───────────────────────── between runs

    /// Finds the sheets again after the user worked with the book: by name, then by place.
    pub fn sync(&mut self) {
        let names: Vec<String> = self.wb.doc.sheets.iter().map(|s| s.name.clone()).collect();
        let same_count = names.len() == self.names.len();
        let mut uids = Vec::new();
        for (i, n) in names.iter().enumerate() {
            let old = self.names.iter().position(|x| x == n).or_else(|| if same_count && !names.contains(&self.names[i]) { Some(i) } else { None });
            uids.push(match old.map(|o| self.uids[o]) {
                Some(u) if !uids.contains(&u) => u,
                _ => {
                    self.next_uid += 1;
                    self.next_uid - 1
                }
            });
        }
        self.uids = uids;
        self.names = names;
    }

    /// What the user had selected: `{ sheet, ranges, r, c }`.
    pub fn set_selection(&mut self, v: &Json) {
        if let Some(i) = v.get("sheet").and_then(Json::as_u64) {
            self.wb.doc.active = (i as usize).min(self.wb.doc.sheets.len().saturating_sub(1));
        }
        let areas: Vec<Rect> = v.get("ranges").and_then(Json::as_array).map(|a| a.iter().filter_map(sheetcore::addr::rect_from_json).collect()).unwrap_or_default();
        let areas = if areas.is_empty() { vec![Rect::cell(0, 0)] } else { areas };
        let at = |k: &str| v.get(k).and_then(Json::as_u64).map(|n| n as u32);
        self.active_cell = (at("r").unwrap_or(areas[0].r1), at("c").unwrap_or(areas[0].c1));
        self.selection = Rc::new(Rng { sheet: self.active_uid(), areas, by: By::Cells });
        self.moved = false;
        self.copied = None;
    }
    pub fn selection_json(&self) -> Json {
        json!({ "sheet": self.wb.doc.active, "ranges": self.selection.ranges(), "r": self.active_cell.0, "c": self.active_cell.1 })
    }

    /// The end of a run: settings go back to normal and everything is calculated.
    pub fn end_run(&mut self) {
        self.manual = false;
        self.events_on = true;
        self.alerts = true;
        self.screen = true;
        self.pending.clear();
        self.queue.clear();
        self.settle();
    }

    /// The module of each sheet by its code name, or in order: module name → sheet.
    fn module_sheet(&self, module: &str) -> Option<usize> {
        let doc = &self.wb.doc;
        if let Some(i) = doc.sheets.iter().position(|s| s.misc.code_name.as_deref().is_some_and(|c| c.eq_ignore_ascii_case(module))) {
            return Some(i);
        }
        let known = |m: &str| doc.sheets.iter().any(|s| s.misc.code_name.as_deref().is_some_and(|c| c.eq_ignore_ascii_case(m)));
        let free: Vec<usize> = (0..doc.sheets.len()).filter(|&i| doc.sheets[i].misc.code_name.is_none()).collect();
        let at = self.modules.iter().filter(|(n, book)| !book && !known(n)).position(|(n, _)| n.eq_ignore_ascii_case(module))?;
        free.get(at).copied()
    }
    pub fn code_name(&self, si: usize) -> String {
        match &self.wb.doc.sheets[si].misc.code_name {
            Some(c) => c.clone(),
            None => self.modules.iter().filter(|(_, b)| !b).find(|(n, _)| self.module_sheet(n) == Some(si)).map_or(String::new(), |(n, _)| n.clone()),
        }
    }

    // ───────────────────────── the model

    pub fn doc(&self) -> &Doc {
        &self.wb.doc
    }
    /// Where a sheet is now.
    fn si(&self, uid: u32) -> Run<usize> {
        self.uids.iter().position(|u| *u == uid).ok_or_else(|| RtError::say(424, "The sheet has been deleted.", "시트가 삭제되었습니다."))
    }
    pub fn uid(&self, si: usize) -> u32 {
        self.uids.get(si).copied().unwrap_or(0)
    }
    fn active_uid(&self) -> u32 {
        self.uid(self.wb.doc.active)
    }

    /// Calculates what depends on the cells written since the last time.
    fn settle(&mut self) {
        self.fresh = 0;
        if !self.dirty.is_empty() {
            let d = std::mem::take(&mut self.dirty);
            self.wb.recalc(&d);
        }
    }

    fn guard(&self) -> Run<()> {
        if self.readonly {
            return Err(RtError::say(1004, "A function called from a cell cannot change the workbook.", "셀에서 호출한 함수는 통합 문서를 바꿀 수 없습니다."));
        }
        Ok(())
    }

    /// One of the editor's operations, with the sheet list kept in step.
    fn op(&mut self, op: Json) -> Run<()> {
        self.op_list(vec![op])
    }

    fn op_list(&mut self, list: Vec<Json>) -> Run<()> {
        self.guard()?;
        self.settle();
        // Sheets macros may change although they are protected.
        let held: Vec<(usize, sheetcore::model::SheetProtection)> = self.open_sheets.iter().filter_map(|u| self.uids.iter().position(|x| x == u)).filter_map(|i| self.wb.doc.sheets[i].protection.clone().map(|p| (i, p))).collect();
        let structural = |o: &Json| matches!(o["op"].as_str(), Some("addSheet" | "deleteSheet" | "moveSheet" | "copySheet" | "protectSheet" | "unprotectSheet"));
        let open = !held.is_empty() && !list.iter().any(structural);
        if open {
            for (i, _) in &held {
                self.wb.doc.sheet_mut(*i).protection = None;
            }
        }
        let was: Vec<std::sync::Arc<sheetcore::model::Sheet>> = if list.iter().any(structural) { self.wb.doc.sheets.clone() } else { Vec::new() };
        let r = ops::apply(&mut self.wb, &list);
        if open {
            for (i, p) in held {
                self.wb.doc.sheet_mut(i).protection = Some(p);
            }
        }
        r.map_err(|e| op_error(&e))?;
        if !was.is_empty() {
            self.follow(&list, was.len());
        }
        self.saved = false;
        Ok(())
    }

    /// Keeps the sheets' numbers beside them after sheets were added, deleted or moved.
    fn follow(&mut self, list: &[Json], mut n: usize) {
        for o in list {
            let num = |k: &str| o.get(k).and_then(Json::as_u64).map(|v| v as usize);
            match o["op"].as_str() {
                Some("addSheet") => {
                    self.uids.insert(num("at").unwrap_or(n).min(n), self.next_uid);
                    self.next_uid += 1;
                    n += 1;
                }
                Some("copySheet") => {
                    let at = num("at").unwrap_or(n).min(n);
                    self.uids.insert(at, self.next_uid);
                    self.next_uid += 1;
                    n += 1;
                    if let Some(s) = self.wb.doc.sheets.get(at) {
                        if s.misc.code_name.is_some() {
                            self.wb.doc.sheet_mut(at).misc.code_name = None;
                        }
                    }
                }
                Some("deleteSheet") => {
                    self.uids.remove(num("sheet").unwrap_or(0).min(self.uids.len() - 1));
                    n -= 1;
                }
                Some("moveSheet") => {
                    let (from, to) = (num("from").unwrap_or(0).min(n - 1), num("to").unwrap_or(0).min(n - 1));
                    let u = self.uids.remove(from);
                    self.uids.insert(to, u);
                }
                _ => {}
            }
        }
        self.names = self.wb.doc.sheets.iter().map(|s| s.name.clone()).collect();
    }

    // ───────────────────────── cells

    /// What is typed for a value.
    fn input_of(&mut self, v: &Value) -> Run<String> {
        Ok(match v {
            Value::Empty | Value::Missing | Value::Null => String::new(),
            Value::Str(s) => s.to_string(),
            Value::Bool(b) => if *b { "TRUE" } else { "FALSE" }.into(),
            Value::Date(d) => date_input(*d),
            Value::Error(n) => error_kind(*n).text().into(),
            Value::Object(Some(_)) => {
                let p = self.plain(v.clone())?;
                return self.input_of(&p);
            }
            Value::Array(_) | Value::Record(_) | Value::Object(None) => return Err(RtError::new(13)),
            n => num_input(n.to_f64()?),
        })
    }

    fn write_cell(&mut self, si: usize, r: u32, c: u32, input: &str) -> Run<()> {
        self.guard()?;
        let sheet = &self.wb.doc.sheets[si];
        if sheet.protection.is_some() && sheet.locked(&self.wb.styles, r, c) && !self.open_sheets.contains(&self.uid(si)) {
            return Err(protected());
        }
        if sheet.table_at(r, c).is_some() {
            return Err(op_error("protected:dataTable"));
        }
        self.wb.set_input(si, r, c, input).map_err(|e| op_error(&e))?;
        self.dirty.push((si, r, c));
        self.saved = false;
        Ok(())
    }

    /// The cell's value; calculated first when it has to be.
    fn read_cell(&mut self, si: usize, r: u32, c: u32) -> Cell {
        if self.manual && self.fresh < self.dirty.len() {
            let new = self.dirty[self.fresh..].to_vec();
            self.fresh = self.dirty.len();
            self.wb.recalc_new(&new);
        }
        if !self.dirty.is_empty() && !self.manual {
            let needs = self.wb.doc.sheets[si].get(r, c).is_none_or(|x| x.formula.is_some() || x.spill_from.is_some());
            if needs {
                self.settle();
            }
        }
        self.wb.doc.sheets[si].value(r, c).clone()
    }

    /// A cell as the language's value. `raw`: Value2 (dates as numbers).
    fn cell_value(&mut self, si: usize, r: u32, c: u32, raw: bool) -> Value {
        let v = self.read_cell(si, r, c);
        match v {
            Cell::Num(n) if !raw => {
                let style = self.wb.doc.sheets[si].style_of(r, c);
                let code = self.wb.styles.num_fmt(style);
                if style != 0 && code != "General" && sheetcore::numfmt::is_date_format(code) && (-657434.0..2958466.0).contains(&n) {
                    Value::Date(n)
                } else {
                    Value::Double(n)
                }
            }
            v => from_cell(&v),
        }
    }

    /// An object used as a value gives its default member.
    fn plain(&mut self, v: Value) -> Run<Value> {
        match v {
            Value::Object(Some(Obj::Host(h))) => match self.member(&node::<Node>(&h)?, "", Args::default(), Access::Get)? {
                Outcome::Done(v) if !v.is_object() => Ok(v),
                _ => Err(RtError::new(438)),
            },
            Value::Object(Some(o)) => o.builtin_call("", Args::default()),
            Value::Object(None) => Err(RtError::new(91)),
            v => Ok(v),
        }
    }

    /// Arguments with objects replaced by their values.
    fn plain_args(&mut self, a: &Args) -> Run<Args> {
        let mut out = Args::default();
        for v in &a.pos {
            let p = self.plain(v.clone())?;
            out.pos.push(p);
        }
        for (n, v) in &a.named {
            let p = self.plain(v.clone())?;
            out.named.push((n.clone(), p));
        }
        Ok(out)
    }

    fn ask(&mut self, question: Json, then: Pending) -> Run<Outcome> {
        self.guard()?;
        let t = self.next_token;
        self.next_token += 1;
        self.pending.insert(t, then);
        Ok(Outcome::Ask(question, t))
    }

    fn event(&mut self, source: Node, prefix: &'static str, name: &'static str, args: Vec<Value>) {
        if self.events_on && !self.readonly && self.handlers.contains(name) {
            self.queue.push(Event { source: href(source), prefix: prefix.into(), name: name.into(), args, token: None });
        }
    }

    /// Something the user did in the workbook, as the events its macros hear:
    /// `{ name, sheet, ranges?, r?, c? }`.
    pub fn user_events(&mut self, e: &Json) -> Vec<Event> {
        let name = e["name"].as_str().unwrap_or("");
        let si = e["sheet"].as_u64().map_or(self.wb.doc.active, |i| i as usize);
        let uid = self.uid(si);
        let areas: Vec<Rect> = e["ranges"].as_array().map(|a| a.iter().filter_map(sheetcore::addr::rect_from_json).collect()).unwrap_or_default();
        let areas = if areas.is_empty() { vec![Rect::cell(e["r"].as_u64().unwrap_or(0) as u32, e["c"].as_u64().unwrap_or(0) as u32)] } else { areas };
        let rng = || wrap(Node::Range(Rc::new(Rng { sheet: uid, areas: areas.clone(), by: By::Cells })));
        let sheet = || wrap(Node::Sheet(uid));
        let no = || Value::Bool(false);
        let mut out = Vec::new();
        let mut add = |source: Node, prefix: &'static str, name: &'static str, args: Vec<Value>| {
            if self.handlers.contains(name) {
                out.push(Event { source: href(source), prefix: prefix.into(), name: name.into(), args, token: None });
            }
        };
        match name {
            "open" => add(Node::Book, "workbook", "open", vec![]),
            "activatebook" => add(Node::Book, "workbook", "activate", vec![]),
            "beforeclose" => add(Node::Book, "workbook", "beforeclose", vec![no()]),
            "beforesave" => add(Node::Book, "workbook", "beforesave", vec![Value::Bool(e["as"].as_bool().unwrap_or(false)), no()]),
            "aftersave" => add(Node::Book, "workbook", "aftersave", vec![Value::Bool(true)]),
            "newsheet" => add(Node::Book, "workbook", "newsheet", vec![sheet()]),
            "change" => {
                add(Node::Sheet(uid), "worksheet", "change", vec![rng()]);
                add(Node::Book, "workbook", "sheetchange", vec![sheet(), rng()]);
            }
            "selectionchange" => {
                add(Node::Sheet(uid), "worksheet", "selectionchange", vec![rng()]);
                add(Node::Book, "workbook", "sheetselectionchange", vec![sheet(), rng()]);
            }
            "activate" => {
                add(Node::Sheet(uid), "worksheet", "activate", vec![]);
                add(Node::Book, "workbook", "sheetactivate", vec![sheet()]);
            }
            "deactivate" => {
                add(Node::Sheet(uid), "worksheet", "deactivate", vec![]);
                add(Node::Book, "workbook", "sheetdeactivate", vec![sheet()]);
            }
            "calculate" => {
                add(Node::Sheet(uid), "worksheet", "calculate", vec![]);
                add(Node::Book, "workbook", "sheetcalculate", vec![sheet()]);
            }
            "beforedoubleclick" => {
                add(Node::Sheet(uid), "worksheet", "beforedoubleclick", vec![rng(), no()]);
                add(Node::Book, "workbook", "sheetbeforedoubleclick", vec![sheet(), rng(), no()]);
            }
            "beforerightclick" => {
                add(Node::Sheet(uid), "worksheet", "beforerightclick", vec![rng(), no()]);
                add(Node::Book, "workbook", "sheetbeforerightclick", vec![sheet(), rng(), no()]);
            }
            _ => {}
        }
        out
    }

    /// Cells changed: the sheet's and the workbook's events.
    fn changed(&mut self, rng: &Rc<Rng>) {
        if !self.events_on || self.readonly || self.handlers.is_empty() {
            return;
        }
        self.event(Node::Sheet(rng.sheet), "worksheet", "change", vec![wrap(Node::Range(rng.clone()))]);
        self.event(Node::Book, "workbook", "sheetchange", vec![wrap(Node::Sheet(rng.sheet)), wrap(Node::Range(rng.clone()))]);
    }

    fn activate_sheet(&mut self, si: usize) {
        if self.wb.doc.active == si {
            return;
        }
        let old = self.active_uid();
        self.wb.doc.active = si;
        let uid = self.uid(si);
        if self.selection.sheet != uid {
            self.selection = Rc::new(Rng { sheet: uid, areas: vec![Rect::cell(0, 0)], by: By::Cells });
            self.active_cell = (0, 0);
        }
        self.moved = true;
        self.event(Node::Sheet(old), "worksheet", "deactivate", vec![]);
        self.event(Node::Sheet(uid), "worksheet", "activate", vec![]);
        self.event(Node::Book, "workbook", "sheetactivate", vec![wrap(Node::Sheet(uid))]);
    }

    fn select_range(&mut self, rng: &Rc<Rng>, cell: Option<(u32, u32)>) -> Run<()> {
        if self.active_uid() != rng.sheet {
            return Err(RtError::say(1004, "Select works only on the active sheet.", "Select 는 활성 시트에서만 쓸 수 있습니다."));
        }
        let first = rng.first();
        self.active_cell = cell.unwrap_or((first.r1, first.c1));
        if self.selection != *rng {
            self.selection = Rc::new(Rng { by: By::Cells, ..(**rng).clone() });
            self.event(Node::Sheet(rng.sheet), "worksheet", "selectionchange", vec![wrap(Node::Range(rng.clone()))]);
            self.event(Node::Book, "workbook", "sheetselectionchange", vec![wrap(Node::Sheet(rng.sheet)), wrap(Node::Range(rng.clone()))]);
        }
        self.moved = true;
        Ok(())
    }

    fn member(&mut self, n: &Node, name: &str, a: Args, access: Access) -> Run<Outcome> {
        if name == "application" && !matches!(n, Node::App) {
            return give(Node::App);
        }
        match n {
            Node::App => self.app_call(name, a, access),
            Node::Functions => {
                let v = self.worksheet_function(name, &a)?;
                if let Value::Error(n) = v {
                    return Err(function_error(name, n));
                }
                done(v)
            }
            Node::Books | Node::Book | Node::Window | Node::Names | Node::Name(_) | Node::Props | Node::Prop(_) | Node::Dialog(_) | Node::DialogItems => self.book_call(n, name, a),
            Node::Sheets(_) | Node::Sheet(_) => self.sheet_call(n, name, a, access),
            Node::Range(r) => self.range_call(r, name, a, access),
            Node::Areas(r) => match name {
                "count" => long(r.areas.len() as i64),
                "item" | "" => {
                    let i = self.plain(a.need(0, "index")?)?.to_i32()?;
                    let area = r.areas.get((i - 1) as usize).copied().ok_or_else(|| RtError::new(9))?;
                    give(Node::Range(Rc::new(Rng { sheet: r.sheet, areas: vec![area], by: r.by })))
                }
                _ => Err(RtError::no_member("Areas", name)),
            },
            Node::Font(_) | Node::Interior(_) | Node::Borders(_) | Node::Border(..) | Node::Characters(..) | Node::Letters(..) | Node::Style(_) => self.format_call(n, name, a),
            Node::Charts(_) | Node::Chart(..) | Node::Shapes(_) | Node::Shape(..) | Node::Pictures(_) | Node::Files(_) | Node::Freeform(..) | Node::Controls(..) => self.drawing_call(n, name, a, access),
            Node::Tables(_) | Node::Table(..) | Node::Pivots(_) | Node::Pivot(..) | Node::PivotCaches | Node::PivotCache(_) => self.table_call(n, name, a),
            _ => self.part_call(n, name, a),
        }
    }

    fn set_member(&mut self, n: &Node, name: &str, a: Args, v: Value) -> Run<()> {
        match n {
            Node::App => self.app_put(name, v),
            Node::Books | Node::Book | Node::Window | Node::Names | Node::Name(_) | Node::Props | Node::Prop(_) | Node::Dialog(_) | Node::DialogItems => self.book_put(n, name, v),
            Node::Sheets(_) | Node::Sheet(_) => self.sheet_put(n, name, v),
            Node::Range(r) => self.range_put(r, name, a, v),
            Node::Font(_) | Node::Interior(_) | Node::Borders(_) | Node::Border(..) | Node::Characters(..) | Node::Letters(..) | Node::Style(_) => self.format_put(n, name, v),
            Node::Charts(_) | Node::Chart(..) | Node::Shapes(_) | Node::Shape(..) | Node::Pictures(_) | Node::Files(_) | Node::Freeform(..) | Node::Controls(..) => self.drawing_put(n, name, a, v),
            Node::Tables(_) | Node::Table(..) | Node::Pivots(_) | Node::Pivot(..) | Node::PivotCaches | Node::PivotCache(_) => self.table_put(n, name, v),
            _ => self.part_put(n, name, v),
        }
    }
}

impl Default for SheetHost {
    fn default() -> Self {
        SheetHost::new()
    }
}

// ───────────────────────── values and errors

pub fn from_cell(v: &Cell) -> Value {
    match v {
        Cell::Empty => Value::Empty,
        Cell::Num(n) => Value::Double(*n),
        Cell::Str(s) => Value::str(&sheetcore::value::display_text(s)),
        Cell::Bool(b) => Value::Bool(*b),
        Cell::Err(k) => Value::Error(error_number(*k)),
    }
}

pub fn error_number(k: ErrKind) -> i32 {
    match k {
        ErrKind::Null => 2000,
        ErrKind::Div0 => 2007,
        ErrKind::Value => 2015,
        ErrKind::Ref => 2023,
        ErrKind::Name => 2029,
        ErrKind::Num => 2036,
        ErrKind::NA => 2042,
        ErrKind::Spill => 2045,
        ErrKind::Calc => 2050,
        ErrKind::Circ => 2046,
    }
}
pub fn error_kind(n: i32) -> ErrKind {
    match n {
        2000 => ErrKind::Null,
        2007 => ErrKind::Div0,
        2023 => ErrKind::Ref,
        2029 => ErrKind::Name,
        2036 => ErrKind::Num,
        2042 => ErrKind::NA,
        2045 => ErrKind::Spill,
        2050 => ErrKind::Calc,
        2046 => ErrKind::Circ,
        _ => ErrKind::Value,
    }
}

/// A number as typed, exact.
fn num_input(n: f64) -> String {
    let t = sheetcore::value::num_text(n);
    if t.parse::<f64>() == Ok(n) {
        t
    } else if n.abs() >= 1e21 || (n != 0.0 && n.abs() < 1e-7) {
        format!("{n:E}")
    } else {
        format!("{n}")
    }
}

/// A date as typed.
fn date_input(d: f64) -> String {
    let part = |p: &str| vba::run::format::format(&Value::Date(d), p, "en", 1, 1).unwrap_or_default();
    let (day, time) = (part("yyyy-mm-dd"), part("hh:nn:ss"));
    if d.fract() == 0.0 {
        day
    } else if (0.0..1.0).contains(&d) {
        time
    } else {
        format!("{day} {time}")
    }
}

pub fn protected() -> RtError {
    RtError::say(1004, "The cell or sheet is protected.", "셀이나 시트가 보호되어 있습니다.")
}

/// An operation's refusal as a runtime error.
pub fn op_error(e: &str) -> RtError {
    let korean = vba::run::korean();
    if let Some(what) = e.strip_prefix("protected:") {
        return match what {
            "book" => RtError::say(1004, "The workbook's structure is protected.", "통합 문서의 구조가 보호되어 있습니다."),
            "password" => RtError::say(1004, "The password is not correct.", "암호가 맞지 않습니다."),
            "dataTable" => RtError::say(1004, "Part of a data table cannot be changed.", "데이터 표의 일부는 바꿀 수 없습니다."),
            _ => protected(),
        };
    }
    let e = e.strip_prefix("invalid:").unwrap_or(e).trim();
    RtError::app(if korean { format!("응용 프로그램 정의 오류 또는 개체 정의 오류: {e}") } else { format!("Application-defined or object-defined error: {e}") })
}

fn function_error(name: &str, n: i32) -> RtError {
    let t = error_kind(n).text();
    RtError::say(1004, &format!("The {name} function gives the error {t}."), &format!("{name} 함수의 결과가 오류 {t} 입니다."))
}

fn whole_rows(r: &Rect) -> bool {
    r.c1 == 0 && r.c2 == MAX_COLS - 1
}
fn whole_cols(r: &Rect) -> bool {
    r.r1 == 0 && r.r2 == MAX_ROWS - 1
}

// ───────────────────────── the interpreter's side

impl Host for SheetHost {
    fn constant(&self, name: &str) -> Option<Value> {
        consts::get(name).map(Value::Long)
    }
    fn global(&self, name: &str) -> bool {
        GLOBALS.contains(&name)
    }
    fn me_member(&self, module: &str, kind: ModuleKind, name: &str) -> bool {
        kind == ModuleKind::Document && if self.is_book(module) { BOOK_MEMBERS.contains(&name) } else { SHEET_MEMBERS.contains(&name) }
    }
    fn is_type(&self, name: &str) -> bool {
        TYPES.contains(&name.strip_prefix("excel.").unwrap_or(name))
    }
    fn document(&mut self, module: &str, kind: ModuleKind) -> Option<HostRef> {
        if kind != ModuleKind::Document {
            return None;
        }
        if self.is_book(module) {
            return Some(href(Node::Book));
        }
        self.module_sheet(module).map(|i| href(Node::Sheet(self.uid(i))))
    }
    fn call_global(&mut self, name: &str, args: Args, access: Access) -> Run<Outcome> {
        match name {
            "thisworkbook" => give(Node::Book),
            "excel" => give(Node::App),
            _ => self.app_call(name, args, access),
        }
    }
    fn put_global(&mut self, name: &str, args: Args, value: Value, _set: bool) -> Run<()> {
        // Range("A1") = 5, Cells(1, 1) = 5, ActiveCell = 5
        match self.app_call(name, args, Access::Get)? {
            Outcome::Done(Value::Object(Some(Obj::Host(h)))) => self.set_member(&node::<Node>(&h)?, "", Args::default(), value),
            _ => Err(RtError::new(450)),
        }
    }
    fn call(&mut self, obj: &HostRef, name: &str, args: Args, access: Access) -> Run<Outcome> {
        self.member(&node::<Node>(obj)?, name, args, access)
    }
    fn put(&mut self, obj: &HostRef, name: &str, args: Args, value: Value, _set: bool) -> Run<()> {
        self.set_member(&node::<Node>(obj)?, name, args, value)
    }
    fn takes_object(&self, obj: &HostRef, name: &str) -> bool {
        match node::<Node>(obj) {
            Ok(Node::Chart(..)) => matches!(name, "values" | "xvalues" | "name"),
            Ok(Node::Name(_)) => matches!(name, "refersto" | "value"),
            Ok(Node::SortField(..)) => name == "key",
            Ok(Node::Condition(..)) => name == "iconset",
            _ => false,
        }
    }
    fn count(&mut self, obj: &HostRef) -> Run<usize> {
        let n = node::<Node>(obj)?;
        if let Node::Range(r) = &n {
            return Ok(self.range_count(r) as usize);
        }
        match self.member(&n, "count", Args::default(), Access::Get)? {
            Outcome::Done(v) => Ok(v.to_i32()?.max(0) as usize),
            _ => Err(RtError::new(438)),
        }
    }
    fn item(&mut self, obj: &HostRef, i: usize) -> Run<Value> {
        let n = node::<Node>(obj)?;
        if let Node::Range(r) = &n {
            return Ok(wrap(Node::Range(Rc::new(self.range_item(r, i as u64)?))));
        }
        match self.member(&n, "item", Args::of(vec![Value::Long(i as i32 + 1)]), Access::Get)? {
            Outcome::Done(v) => Ok(v),
            _ => Err(RtError::new(438)),
        }
    }
    fn matches(&self, obj: &HostRef, ty: &str) -> bool {
        let Ok(n) = node::<Node>(obj) else { return false };
        let ty = ty.strip_prefix("excel.").unwrap_or(ty);
        n.type_name().eq_ignore_ascii_case(ty) || matches!((&n, ty), (Node::Sheets(_), "worksheets") | (Node::Sheets(true), "charts") | (Node::Shape(_, _, Part::Shape), "shaperange") | (Node::Shape(..), "textframe2" | "textrange2"))
    }
    fn create(&mut self, class: &str) -> Option<Value> {
        // New Application and CreateObject("Excel.Application") mean this application.
        class.ends_with("excel.application").then(|| wrap(Node::App))
    }
    fn answer(&mut self, token: u64, answer: Json) -> Run<Outcome> {
        let Some(p) = self.pending.remove(&token) else { return nothing() };
        match p {
            Pending::Wait => yes(),
            Pending::Nothing => nothing(),
            Pending::Yes => yes(),
            Pending::Picture(u, place) => self.picture_chosen(u, place, &answer),
            Pending::File(u, place, path) => self.file_chosen(u, place, &path, &answer),
            Pending::Copied => {
                self.copied = None;
                self.objects = answer["src"].as_str().map(|src| objects::Held::Picture(src.into(), answer["width"].as_f64().unwrap_or(100.0), answer["height"].as_f64().unwrap_or(60.0)));
                nothing()
            }
            Pending::SaveName => done(answer.as_str().map_or(Value::Bool(false), Value::str)),
            Pending::OpenName(many) => {
                let list: Vec<String> = match &answer {
                    Json::Array(a) => a.iter().filter_map(|x| x.as_str().map(String::from)).collect(),
                    Json::String(s) => vec![s.clone()],
                    _ => Vec::new(),
                };
                done(match (list.is_empty(), many) {
                    (true, _) => Value::Bool(false),
                    (_, false) => Value::str(&list[0]),
                    _ => {
                        let mut arr = Array::strings(list);
                        arr.dims = vec![(1, arr.data.len() as i32)];
                        arr.ty = vba::run::value::Ty::Variant;
                        Value::Array(Rc::new(arr))
                    }
                })
            }
            Pending::Dialog => {
                self.picked = match &answer {
                    Json::Array(a) => a.iter().filter_map(|x| x.as_str().map(String::from)).collect(),
                    Json::String(s) => vec![s.clone()],
                    _ => Vec::new(),
                };
                long(if self.picked.is_empty() { 0 } else { -1 })
            }
            Pending::InputBox(kind, question) => self.input_box_answer(kind, question, answer),
        }
    }
    fn finished(&mut self, _token: u64, result: Value, _params: Vec<Value>) -> Run<Outcome> {
        done(result)
    }
    fn events(&mut self) -> Vec<Event> {
        std::mem::take(&mut self.queue)
    }
}

impl SheetHost {
    fn is_book(&self, module: &str) -> bool {
        let named = sheetcore::misc::book(&self.wb.doc).and_then(|b| b.code_name.as_deref());
        match self.modules.iter().find(|(n, _)| n.eq_ignore_ascii_case(module)) {
            Some((_, book)) => *book,
            None => named.map_or(module.eq_ignore_ascii_case("thisworkbook"), |n| n.eq_ignore_ascii_case(module)),
        }
    }
}
