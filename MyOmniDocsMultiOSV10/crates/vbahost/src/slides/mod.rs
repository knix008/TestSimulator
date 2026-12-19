//! The presentation's object model: the presentation, its slides, masters and shows. Shapes, tables and
//! charts are in shapes.rs; what a shape is made of (fill, line, text) is shared with sheets (el.rs).

mod across;
mod shapes;

use crate::consts;
use crate::dialog::{unit, Picker};
use crate::el::Part;
use crate::obj::{window_edge, boolean, done, double, give, href, long, node, not_here, nothing, text, which, wrap, ArgsX, Kind, Which};
use serde_json::{json, Value as Json};
use slidecore::layouts;
use slidecore::model::{Comment, El, Fill, Pres, Slide, Transition};
use std::collections::{HashMap, HashSet};
use std::rc::Rc;
use vba::project::ModuleKind;
use vba::run::error::{RtError, Run};
use vba::run::objects::{HostRef, Obj};
use vba::run::value::Value;
use vba::run::vm::{Access, Args, Event, Host, Outcome, Target};

pub type Id = Rc<str>;

/// Whose shapes: a slide's, the master's, a slide's notes page.
#[derive(Clone, PartialEq, Debug)]
pub enum Owner {
    Slide(Id),
    Master,
    Notes(Id),
}

/// What a fill, a line or a text belongs to.
#[derive(Clone, PartialEq, Debug)]
pub enum Where {
    El(Owner, Id),
    Cell(Owner, Id, usize, usize),
    /// The line at a side of a cell: 1 top, 2 left, 3 bottom, 4 right.
    Edge(Owner, Id, usize, usize, i64),
    /// A slide's notes (2) or the picture of the slide on its notes page (1).
    Notes(Id, u8),
    /// The background of a slide or of the master.
    Back(Owner),
    ChartTitle(Owner, Id),
}

#[derive(Clone, PartialEq, Debug)]
pub enum Node {
    App,
    Files,
    File,
    Windows,
    Window,
    View,
    Selection,
    Slides,
    /// Slides.Range: some of them.
    SlideSet(Vec<Id>),
    Slide(Id),
    Notes(Id),
    Master,
    Layouts,
    Layout(String),
    Themes,
    ThemeColors,
    ThemeColor(i64),
    Transition(Id),
    Footers(Id),
    Footer(Id, &'static str),
    Comments(Id),
    Comment(Id, usize),
    Links(Id),
    Timeline(Id),
    Effects(Id),
    /// Slide, shape, which of its effects.
    Effect(Id, Id, usize),
    Timing(Id, Id, usize),
    PageSetup,
    Props,
    Prop(String),
    Sections,
    Show,
    ShowWindow,
    ShowView,
    Tags(Option<Where>, Option<Id>),
    Dialog(i32),
    DialogItems,
    Shapes(Owner),
    Holders(Owner),
    ShapeSet(Owner, Vec<Id>),
    Group(Owner, Id),
    At(Where, Part),
    Holder(Owner, Id),
    Connector(Owner, Id),
    Actions(Where),
    Animation(Owner, Id),
    Table(Owner, Id),
    Rows(Owner, Id),
    Row(Owner, Id, usize),
    Cols(Owner, Id),
    Col(Owner, Id, usize),
    /// The cells of a row (or a column).
    Cells(Owner, Id, Option<usize>, Option<usize>),
    Cell(Owner, Id, usize, usize),
    CellBorders(Owner, Id, usize, usize),
    Chart(Owner, Id),
    Series(Owner, Id),
    SeriesItem(Owner, Id, usize),
    Legend(Owner, Id),
}

impl Kind for Node {
    fn type_name(&self) -> String {
        match self {
            Node::App => "Application",
            Node::Files => "Presentations",
            Node::File => "Presentation",
            Node::Windows => "DocumentWindows",
            Node::Window => "DocumentWindow",
            Node::View => "View",
            Node::Selection => "Selection",
            Node::Slides => "Slides",
            Node::SlideSet(_) => "SlideRange",
            Node::Slide(_) => "Slide",
            Node::Notes(_) => "SlideRange",
            Node::Master => "Master",
            Node::Layouts => "CustomLayouts",
            Node::Layout(_) => "CustomLayout",
            Node::Themes => "OfficeTheme",
            Node::ThemeColors => "ThemeColorScheme",
            Node::ThemeColor(_) => "ThemeColor",
            Node::Transition(_) => "SlideShowTransition",
            Node::Footers(_) => "HeadersFooters",
            Node::Footer(..) => "HeaderFooter",
            Node::Comments(_) => "Comments",
            Node::Comment(..) => "Comment",
            Node::Links(_) => "Hyperlinks",
            Node::Timeline(_) => "TimeLine",
            Node::Effects(_) => "Sequence",
            Node::Effect(..) => "Effect",
            Node::Timing(..) => "Timing",
            Node::PageSetup => "PageSetup",
            Node::Props => "DocumentProperties",
            Node::Prop(_) => "DocumentProperty",
            Node::Sections => "SectionProperties",
            Node::Show => "SlideShowSettings",
            Node::ShowWindow => "SlideShowWindow",
            Node::ShowView => "SlideShowView",
            Node::Tags(..) => "Tags",
            Node::Dialog(_) => "FileDialog",
            Node::DialogItems => "FileDialogSelectedItems",
            Node::Shapes(_) => "Shapes",
            Node::Holders(_) => "Placeholders",
            Node::ShapeSet(..) => "ShapeRange",
            Node::Group(..) => "GroupShapes",
            Node::At(_, p) => p.type_name(),
            Node::Holder(..) => "PlaceholderFormat",
            Node::Connector(..) => "ConnectorFormat",
            Node::Actions(_) => "ActionSettings",
            Node::Animation(..) => "AnimationSettings",
            Node::Table(..) => "Table",
            Node::Rows(..) => "Rows",
            Node::Row(..) => "Row",
            Node::Cols(..) => "Columns",
            Node::Col(..) => "Column",
            Node::Cells(..) => "CellRange",
            Node::Cell(..) => "Cell",
            Node::CellBorders(..) => "Borders",
            Node::Chart(..) => "Chart",
            Node::Series(..) => "SeriesCollection",
            Node::SeriesItem(..) => "Series",
            Node::Legend(..) => "Legend",
        }
        .into()
    }
}

/// What an answered question is for.
enum Pending {
    Dialog,
    Nothing,
    /// A picture the person chose: where it goes.
    Picture(Owner, [Option<f64>; 4]),
}

/// The shapes or slides on the macros' own clipboard.
#[derive(Clone)]
enum Clip {
    Els(Vec<El>),
    Slides(Vec<Slide>),
}

pub struct SlideHost {
    pub pres: Pres,
    before: Pres,
    pub doc_name: String,
    pub doc_path: String,
    pub lang: String,
    /// What is selected: the slide, shapes on it, or text in one of them.
    pub at: usize,
    picked: Vec<Id>,
    in_text: Option<(Id, usize, usize)>,
    /// The slides picked in the list.
    slides_picked: bool,
    pub user: String,
    pub status: Option<String>,
    alerts: i64,
    saved: bool,
    /// The slide the show is at (None: no show runs).
    pub show: Option<usize>,
    picker: Picker,
    tags: HashMap<String, Vec<(String, String)>>,
    clip: Option<Clip>,
    pending: HashMap<u64, Pending>,
    next_token: u64,
    next_id: usize,
    pub handlers: HashSet<String>,
    /// What the page is asked to do without an answer: start the show, go to a slide in it.
    pub wishes: Vec<Json>,
}

const GLOBALS: &[&str] = &["application", "powerpoint", "activepresentation", "presentations", "activewindow", "windows", "slideshowwindows", "inchestopoints", "centimeterstopoints", "millimeterstopoints", "pointstoinches", "pointstocentimeters", "pointstomillimeters", "commandbars"];
const TYPES: &[&str] = &[
    "application", "presentation", "presentations", "slide", "slides", "sliderange", "shape", "shapes", "shaperange", "textrange", "textrange2", "textframe", "textframe2", "font", "font2", "paragraphformat", "bulletformat", "fillformat", "lineformat", "shadowformat", "colorformat", "table", "row", "rows", "column", "columns", "cell", "cellrange", "borders", "chart", "series",
    "customlayout", "customlayouts", "master", "design", "selection", "documentwindow", "view", "slideshowwindow", "slideshowview", "slideshowsettings", "slideshowtransition", "comment", "comments", "hyperlink", "hyperlinks", "headerfooter", "headersfooters", "placeholders", "placeholderformat", "connectorformat", "groupshapes", "actionsetting", "actionsettings", "effect", "timeline", "sequence", "timing", "pagesetup", "tags", "filedialog", "animationsettings",
];

/// Slide layouts by the older numbers.
const LAYOUTS: &[(i64, &str)] = &[(1, "title"), (2, "titleContent"), (16, "titleContent"), (4, "titleContent"), (8, "titleContent"), (15, "titleContent"), (33, "section"), (3, "twoContent"), (29, "twoContent"), (13, "twoContent"), (14, "twoContent"), (5, "twoContent"), (6, "twoContent"), (9, "twoContent"), (10, "twoContent"), (34, "comparison"), (11, "titleOnly"), (12, "blank"), (35, "contentCaption"), (36, "pictureCaption")];
/// In the order the layouts have in the files.
const LAYOUT_LIST: [(&str, &str, &str); 9] = [
    ("title", "Title Slide", "제목 슬라이드"),
    ("titleContent", "Title and Content", "제목 및 내용"),
    ("section", "Section Header", "구역 머리글"),
    ("twoContent", "Two Content", "콘텐츠 2개"),
    ("comparison", "Comparison", "비교"),
    ("titleOnly", "Title Only", "제목만"),
    ("blank", "Blank", "빈 화면"),
    ("contentCaption", "Content with Caption", "캡션 있는 콘텐츠"),
    ("pictureCaption", "Picture with Caption", "캡션 있는 그림"),
];

/// Entry effects: the number, the transition, the side it comes from.
const EFFECTS: &[(i64, &str, &str)] = &[
    (0, "none", ""), (257, "fade", ""), (258, "fade", ""), (1793, "fade", ""), (3849, "fade", ""), (3844, "fade", ""), (1537, "fade", ""), (3852, "push", "u"), (3853, "push", "r"), (3854, "push", "l"), (3855, "push", "d"), (2817, "wipe", "r"), (2818, "wipe", "d"), (2819, "wipe", "l"), (2820, "wipe", "u"),
    (3585, "split", "u"), (3586, "split", "u"), (3587, "split", "l"), (3588, "split", "l"), (1281, "cover", "r"), (1282, "cover", "d"), (1283, "cover", "l"), (1284, "cover", "u"), (2049, "uncover", "r"), (2050, "uncover", "d"), (2051, "uncover", "l"), (2052, "uncover", "u"), (3345, "zoom", ""), (3845, "zoom", ""), (3846, "zoom", ""),
];

const PROPS: &[(i32, &str)] = &[(1, "title"), (2, "subject"), (3, "author"), (4, "keywords"), (11, "creation date"), (12, "last save time")];

pub fn no_item() -> RtError {
    RtError::say(-2147188160, "The requested item is not in the collection.", "컬렉션에 요청한 항목이 없습니다.")
}

/// The item a collection's index names.
fn item_at(v: &Value, count: usize) -> Run<usize> {
    let i = v.to_i32()?;
    if i < 1 || i as usize > count {
        return Err(no_item());
    }
    Ok(i as usize - 1)
}
fn tri(b: bool) -> Run<Outcome> {
    long(if b { -1 } else { 0 })
}

fn layout_name(id: &str) -> String {
    LAYOUT_LIST.iter().find(|l| l.0 == id).map_or(id, |l| if vba::run::korean() { l.2 } else { l.1 }).to_string()
}

impl Default for SlideHost {
    fn default() -> Self {
        SlideHost::new()
    }
}

impl SlideHost {
    pub fn new() -> SlideHost {
        SlideHost {
            pres: Pres::default(),
            before: Pres::default(),
            doc_name: "Presentation1".into(),
            doc_path: String::new(),
            lang: "en".into(),
            at: 0,
            picked: Vec::new(),
            in_text: None,
            slides_picked: false,
            user: "User".into(),
            status: None,
            alerts: 2,
            saved: true,
            show: None,
            picker: Picker::default(),
            tags: HashMap::new(),
            clip: None,
            pending: HashMap::new(),
            next_token: 1,
            next_id: 0,
            handlers: HashSet::new(),
            wishes: Vec::new(),
        }
    }

    /// Takes the page's presentation.
    pub fn load(&mut self, mut pres: Pres) {
        self.before = pres.clone();
        pres.assign_ids();
        self.pres = pres;
        self.at = self.at.min(self.pres.slides.len().saturating_sub(1));
    }
    /// Whether macros changed anything since `load`.
    pub fn changed(&self) -> bool {
        self.pres != self.before
    }

    /// { slide, shapes: [id], text: { id, from, to }?, list: bool }
    pub fn set_selection(&mut self, v: &Json) {
        self.at = v["slide"].as_u64().unwrap_or(0) as usize;
        self.picked = v["shapes"].as_array().into_iter().flatten().filter_map(|x| x.as_str().map(Rc::from)).collect();
        self.in_text = v["text"]["id"].as_str().map(|id| (Rc::from(id), v["text"]["from"].as_u64().unwrap_or(0) as usize, v["text"]["to"].as_u64().unwrap_or(0) as usize));
        self.slides_picked = v["list"].as_bool().unwrap_or(false);
    }
    pub fn selection_json(&self) -> Json {
        let text = self.in_text.as_ref().map(|(id, a, b)| json!({ "id": &**id, "from": a, "to": b }));
        json!({ "slide": self.at, "shapes": self.picked.iter().map(|s| &**s).collect::<Vec<_>>(), "text": text, "list": self.slides_picked })
    }
    /// A run is over: nothing waits any more.
    pub fn end_run(&mut self) {
        self.pending.clear();
        self.picker.clear();
        self.status = None;
        self.at = self.at.min(self.pres.slides.len().saturating_sub(1));
    }

    // ───────────────────────── helpers

    fn ask(&mut self, question: Json, then: Pending) -> Run<Outcome> {
        let t = self.next_token;
        self.next_token += 1;
        self.pending.insert(t, then);
        Ok(Outcome::Ask(question, t))
    }
    /// A plain value: an object's default member.
    fn plain(&mut self, v: Value) -> Run<Value> {
        match v {
            Value::Object(Some(Obj::Host(h))) => match self.member(&node::<Node>(&h)?, "", Args::default())? {
                Outcome::Done(v) => Ok(v),
                _ => Err(RtError::new(13)),
            },
            v => Ok(v),
        }
    }
    fn index(&self, id: &Id) -> Run<usize> {
        self.pres.slides.iter().position(|s| *s.id == **id).ok_or_else(|| RtError::say(-2147188160, "The slide has been deleted.", "슬라이드가 삭제되었습니다."))
    }
    fn slide(&self, id: &Id) -> Run<&Slide> {
        let i = self.index(id)?;
        Ok(&self.pres.slides[i])
    }
    fn slide_mut(&mut self, id: &Id) -> Run<&mut Slide> {
        let i = self.index(id)?;
        Ok(&mut self.pres.slides[i])
    }
    fn id_at(&self, i: usize) -> Run<Id> {
        self.pres.slides.get(i).map(|s| Rc::from(s.id.as_str())).ok_or_else(no_item)
    }
    /// The slide in view.
    fn current(&self) -> Run<Id> {
        self.id_at(self.show.unwrap_or(self.at)).map_err(|_| RtError::say(-2147188160, "No slide is in view.", "보고 있는 슬라이드가 없습니다."))
    }
    /// The number a slide keeps wherever it stands.
    fn number_of(&self, id: &str) -> i64 {
        match id.strip_prefix('s').and_then(|n| n.parse::<i64>().ok()) {
            Some(n) => 255 + n,
            None => 100_000 + id.bytes().fold(0i64, |h, b| (h * 31 + b as i64) % 1_000_000),
        }
    }
    fn slide_name(&self, s: &Slide) -> String {
        if s.name.is_empty() { format!("Slide{}", self.number_of(&s.id) - 255) } else { s.name.clone() }
    }
    fn find_slide(&mut self, v: Value) -> Run<usize> {
        if let Value::Object(Some(Obj::Host(h))) = &v {
            if let Node::Slide(id) = node::<Node>(h)? {
                return self.index(&id);
            }
        }
        let v = self.plain(v)?;
        match which(&v)? {
            Which::At(i) => if i < self.pres.slides.len() { Ok(i) } else { Err(no_item()) },
            Which::Name(n) => self.pres.slides.iter().position(|s| self.slide_name(s).to_lowercase() == n).ok_or_else(no_item),
        }
    }

    /// Changes which slides there are or their order; the sections keep their slides.
    fn rearrange(&mut self, f: impl FnOnce(&mut Vec<Slide>)) {
        let of = |starts: &[usize], i: usize| starts.iter().rposition(|s| *s <= i);
        let starts: Vec<usize> = self.pres.sections.iter().map(|s| s.start).collect();
        let before: HashMap<String, Option<usize>> = self.pres.slides.iter().enumerate().map(|(i, s)| (s.id.clone(), of(&starts, i))).collect();
        let order: Vec<String> = self.pres.slides.iter().map(|s| s.id.clone()).collect();
        let here = order.get(self.at).cloned();
        f(&mut self.pres.slides);
        if !starts.is_empty() {
            let now: Vec<Option<usize>> = self.pres.slides.iter().map(|s| before.get(&s.id).copied().flatten()).collect();
            // A slide belongs to the section of the one before it, but never to an earlier one than its neighbours.
            let mut last = 0;
            let secs: Vec<usize> = now.iter().enumerate().map(|(i, k)| {
                let next = now[i + 1..].iter().flatten().min().copied().unwrap_or(usize::MAX);
                let k = k.filter(|k| *k >= last && *k <= next.max(last)).unwrap_or(last);
                last = k;
                k
            }).collect();
            let n = self.pres.slides.len();
            for (k, s) in self.pres.sections.iter_mut().enumerate() {
                s.start = secs.iter().position(|x| *x >= k).unwrap_or(n);
            }
        }
        self.at = here.and_then(|id| self.pres.slides.iter().position(|s| s.id == id)).unwrap_or(self.at).min(self.pres.slides.len().saturating_sub(1));
    }

    fn insert_slides(&mut self, at: usize, mut list: Vec<Slide>) -> Run<Vec<Id>> {
        if at > self.pres.slides.len() {
            return Err(RtError::say(-2147188160, "The slide number is out of range.", "슬라이드 번호가 범위를 벗어났습니다."));
        }
        let mut ids = Vec::new();
        for s in &mut list {
            s.id = self.new_slide_id();
            ids.push(Rc::from(s.id.as_str()));
            for e in &mut s.elements {
                self.fresh(e);
            }
            s.comments.iter_mut().for_each(|c| c.id.clear());
        }
        self.rearrange(|slides| {
            slides.splice(at..at, list);
        });
        Ok(ids)
    }
    fn new_slide_id(&mut self) -> String {
        // (Also those given out to slides that went: a macro may still hold them.)
        let most = self.pres.slides.iter().filter_map(|s| s.id.strip_prefix('s')?.parse::<usize>().ok()).max().unwrap_or(0);
        self.next_id = self.next_id.max(most) + 1;
        format!("s{}", self.next_id)
    }
    /// New ids for an element and what is in it.
    fn fresh(&mut self, e: &mut El) {
        let mut used = 0;
        let count = |e: &El, n: &mut usize| e.walk(&mut |e| *n = (*n).max(e.id.trim_start_matches(|c: char| !c.is_ascii_digit()).split('-').next().and_then(|x| x.parse::<usize>().ok()).unwrap_or(0)));
        self.pres.slides.iter().flat_map(|s| &s.elements).for_each(|e| count(e, &mut used));
        self.pres.master.iter().flat_map(|m| &m.elements).for_each(|e| count(e, &mut used));
        self.next_id = self.next_id.max(used);
        let mut n = self.next_id;
        e.walk_mut(&mut |e| {
            n += 1;
            e.id = format!("e{n}");
        });
        self.next_id = n;
    }

    fn set_layout(&mut self, id: &Id, layout: &str) -> Run<()> {
        let new = layouts::slide_from_layout(layout, self.pres.width, self.pres.height, &self.pres.theme, &self.lang);
        let i = self.index(id)?;
        let group = |p: &str| if p == "subtitle" || p == "picture" { "body" } else { p }.to_string();
        let mut list = std::mem::take(&mut self.pres.slides[i].elements);
        let mut used: HashMap<String, usize> = HashMap::new();
        let mut add = Vec::new();
        let mut kept: HashSet<String> = HashSet::new();
        for mut p in new.elements {
            let kind = group(p.placeholder.as_deref().unwrap_or(""));
            let nth = used.entry(kind.clone()).or_insert(0);
            // The same part of the old layout goes to its new place.
            let old = list.iter_mut().filter(|e| !e.master && e.placeholder.as_deref().is_some_and(|k| group(k) == kind)).nth(*nth);
            *nth += 1;
            match old {
                Some(e) => {
                    (e.x, e.y, e.w, e.h, e.placeholder) = (p.x, p.y, p.w, p.h, p.placeholder);
                    kept.insert(e.id.clone());
                }
                None => {
                    self.fresh(&mut p);
                    add.push(p);
                }
            }
        }
        // Empty parts the new layout does not have go; filled ones stay where they are.
        list.retain(|e| kept.contains(&e.id) || !matches!(e.placeholder.as_deref(), Some("title" | "subtitle" | "body" | "picture")) || !e.plain_text().trim().is_empty() || e.src.is_some());
        list.extend(add);
        let s = &mut self.pres.slides[i];
        s.elements = list;
        s.layout = layout.into();
        Ok(())
    }
    fn layout_arg(&mut self, v: Value) -> Run<String> {
        if let Value::Object(Some(Obj::Host(h))) = &v {
            return match node::<Node>(h)? {
                Node::Layout(id) => Ok(id),
                _ => Err(RtError::new(13)),
            };
        }
        let n = v.to_i32()? as i64;
        LAYOUTS.iter().find(|l| l.0 == n).map(|l| l.1.to_string()).ok_or_else(|| RtError::new(5))
    }

    /// `x` or `x(index)`.
    fn maybe_item(&mut self, n: Node, a: Args) -> Run<Outcome> {
        if a.is_empty() { give(n) } else { self.member(&n, "item", a) }
    }

    // ───────────────────────── members

    fn app(&mut self, name: &str, a: Args) -> Run<Outcome> {
        if let Some(k) = unit(name) {
            let n = self.plain(a.pos.first().or(a.named.first().map(|x| &x.1)).cloned().ok_or_else(|| RtError::new(449))?)?.to_f64()?;
            return done(Value::Single((n * k) as f32));
        }
        if let Some(x) = window_edge(name) {
            return done(Value::Double(x));
        }
        match name {
            "application" | "powerpoint" | "parent" => give(Node::App),
            "" | "name" | "caption" => text("MyOmniDocs"),
            "activepresentation" => give(Node::File),
            "presentations" => self.maybe_item(Node::Files, a),
            "activewindow" => give(Node::Window),
            "windows" => self.maybe_item(Node::Windows, a),
            "slideshowwindows" => {
                if self.show.is_none() && !a.is_empty() {
                    return Err(RtError::say(-2147188160, "No slide show is running.", "실행 중인 슬라이드 쇼가 없습니다."));
                }
                give(Node::ShowWindow)
            }
            "version" => text("16.0"),
            "build" => text("16.0.1"),
            "operatingsystem" => text(""),
            "visible" | "active" => long(-1),
            "displayalerts" => long(self.alerts),
            "run" => {
                let m = self.plain(a.need(0, "macroname")?)?.to_text()?.to_string();
                Ok(Outcome::Run(Target::Name(m), a.pos.into_iter().skip(1).filter(|v| !matches!(v, Value::Missing)).collect(), None))
            }
            "filedialog" => {
                self.picker.clear();
                give(Node::Dialog(a.need(0, "type")?.to_i32()?))
            }
            "activate" => nothing(),
            "quit" => Err(RtError::blocked("Application.Quit")),
            "commandbars" | "addins" | "autocorrect" | "ontime" => Err(not_here(&format!("Application.{name}"))),
            _ => Err(RtError::no_member("Application", name)),
        }
    }

    fn member(&mut self, n: &Node, name: &str, a: Args) -> Run<Outcome> {
        if !matches!(n, Node::App) && name == "application" {
            return give(Node::App);
        }
        match n {
            Node::App => self.app(name, a),
            Node::Files => match name {
                "count" => long(1),
                "item" | "" => match which(&self.plain(a.need(0, "index")?)?)? {
                    Which::At(0) => give(Node::File),
                    Which::Name(n) if n == self.doc_name.to_lowercase() => give(Node::File),
                    _ => Err(no_item()),
                },
                "add" | "open" => Err(RtError::say(445, "Macros work with the presentation they are in: no other files are opened.", "매크로는 자신이 들어 있는 프레젠테이션에서만 작동하며 다른 파일을 열 수 없습니다.")),
                _ => Err(RtError::no_member("Presentations", name)),
            },
            Node::File => self.file_call(name, a),
            Node::Windows => match name {
                "count" => long(1),
                "item" | "" => give(Node::Window),
                _ => Err(RtError::no_member("DocumentWindows", name)),
            },
            Node::Window => match name {
                n if window_edge(n).is_some() => done(Value::Double(window_edge(n).unwrap_or(0.0))),
                "view" => give(Node::View),
                "selection" => give(Node::Selection),
                "presentation" | "parent" => give(Node::File),
                "caption" | "" => text(&self.doc_name.clone()),
                "activate" | "fittopage" | "smallscroll" | "largescroll" => nothing(),
                "viewtype" => long(9),
                "windowstate" => long(3),
                "activepane" | "panes" => give(Node::Window),
                "active" => long(-1),
                _ => Err(RtError::no_member("DocumentWindow", name)),
            },
            Node::View => match name {
                "slide" => give(Node::Slide(self.current()?)),
                "gotoslide" => {
                    let i = item_at(&self.plain(a.need(0, "index")?)?, self.pres.slides.len())?;
                    self.at = i;
                    self.picked.clear();
                    self.in_text = None;
                    nothing()
                }
                "type" => long(9),
                "zoom" => long(100),
                "zoomtofit" => long(-1),
                "paste" => {
                    let id = self.current()?;
                    self.paste(&Owner::Slide(id))
                }
                _ => Err(RtError::no_member("View", name)),
            },
            Node::Selection => self.selection_call(name, a),
            Node::Slides | Node::SlideSet(_) => self.slides_call(n, name, a),
            Node::Slide(id) => self.slide_call(id, name, a),
            Node::Notes(id) => match name {
                "shapes" => self.maybe_item(Node::Shapes(Owner::Notes(id.clone())), a),
                "parent" => give(Node::Slide(id.clone())),
                "slideindex" | "name" => self.slide_call(id, name, a),
                _ => Err(RtError::no_member("SlideRange", name)),
            },
            Node::Master => match name {
                "shapes" => self.maybe_item(Node::Shapes(Owner::Master), a),
                "customlayouts" => self.maybe_item(Node::Layouts, a),
                "theme" => give(Node::Themes),
                "slidemaster" => give(Node::Master),
                "background" => give(Node::At(Where::Back(Owner::Master), Part::Shape)),
                "name" | "" => text(&self.pres.theme.name.clone()),
                "width" => double(self.pres.width),
                "height" => double(self.pres.height),
                "parent" => give(Node::File),
                "count" => long(1),
                "item" => give(Node::Master),
                "headersfooters" | "textstyles" => Err(not_here(&format!("Master.{name}"))),
                _ => Err(RtError::no_member("Master", name)),
            },
            Node::Layouts => match name {
                "count" => long(LAYOUT_LIST.len() as i64),
                "item" | "" => match which(&self.plain(a.need(0, "index")?)?)? {
                    Which::At(i) => give(Node::Layout(LAYOUT_LIST.get(i).ok_or_else(no_item)?.0.into())),
                    Which::Name(n) => give(Node::Layout(LAYOUT_LIST.iter().find(|l| l.1.to_lowercase() == n || l.2 == n).ok_or_else(no_item)?.0.into())),
                },
                _ => Err(RtError::no_member("CustomLayouts", name)),
            },
            Node::Layout(id) => match name {
                "name" | "" => text(&layout_name(id)),
                "index" => long(LAYOUT_LIST.iter().position(|l| l.0 == id).map_or(0, |i| i as i64 + 1)),
                "parent" => give(Node::Master),
                "shapes" => Err(not_here("CustomLayout.Shapes")),
                _ => Err(RtError::no_member("CustomLayout", name)),
            },
            Node::Themes => match name {
                "themecolorscheme" => give(Node::ThemeColors),
                _ => Err(RtError::no_member("OfficeTheme", name)),
            },
            Node::ThemeColors => match name {
                "colors" | "item" | "" => give(Node::ThemeColor(a.need(0, "index")?.to_i32()? as i64)),
                "count" => long(12),
                _ => Err(RtError::no_member("ThemeColorScheme", name)),
            },
            Node::ThemeColor(i) => match name {
                "rgb" | "" => {
                    let slot = slot_of(*i)?;
                    long(crate::obj::rgb_number(self.pres.theme.colors.slot(slot).unwrap_or("#000000")))
                }
                _ => Err(RtError::no_member("ThemeColor", name)),
            },
            Node::Transition(id) => {
                let s = self.slide(id)?;
                let t = s.transition.clone().unwrap_or(Transition { kind: "none".into(), advance_on_click: true, ..Default::default() });
                match name {
                    "entryeffect" => long(EFFECTS.iter().find(|e| e.1 == t.kind && e.2 == t.dir).or_else(|| EFFECTS.iter().find(|e| e.1 == t.kind)).map_or(0, |e| e.0)),
                    "duration" => done(Value::Single(t.duration as f32)),
                    "speed" => long(if t.duration <= 0.5 { 3 } else if t.duration < 1.0 { 2 } else { 1 }),
                    "advanceonclick" => tri(t.advance_on_click),
                    "advanceontime" => tri(t.advance_after.is_some()),
                    "advancetime" => done(Value::Single(t.advance_after.unwrap_or(0.0) as f32)),
                    "hidden" => tri(s.hidden),
                    _ => Err(RtError::no_member("SlideShowTransition", name)),
                }
            }
            Node::Footers(id) => match name {
                "footer" => give(Node::Footer(id.clone(), "footer")),
                "slidenumber" => give(Node::Footer(id.clone(), "slideNumber")),
                "dateandtime" => give(Node::Footer(id.clone(), "date")),
                "displayontitleslide" => long(-1),
                "clear" => {
                    self.slide_mut(id)?.elements.retain(|e| !matches!(e.placeholder.as_deref(), Some("footer" | "slideNumber" | "date")));
                    nothing()
                }
                _ => Err(RtError::no_member("HeadersFooters", name)),
            },
            Node::Footer(id, kind) => {
                let el = self.slide(id)?.elements.iter().find(|e| e.placeholder.as_deref() == Some(kind));
                match name {
                    "visible" => tri(el.is_some()),
                    "text" | "" => text(&el.map_or(String::new(), |e| e.plain_text())),
                    "useformat" => tri(el.and_then(|e| e.text.as_ref()).is_some_and(|t| t.paragraphs.iter().any(|p| p.runs.iter().any(|r| r.field.is_some())))),
                    "format" => long(1),
                    _ => Err(RtError::no_member("HeaderFooter", name)),
                }
            }
            Node::Comments(id) => match name {
                "count" => long(self.slide(id)?.comments.len() as i64),
                "item" | "" => {
                    let i = item_at(&self.plain(a.need(0, "index")?)?, self.slide(id)?.comments.len())?;
                    give(Node::Comment(id.clone(), i))
                }
                "add" | "add2" => {
                    let c = Comment {
                        id: String::new(),
                        x: a.num(0, "left")?.unwrap_or(12.0),
                        y: a.num(1, "top")?.unwrap_or(12.0),
                        author: a.text(2, "author")?.unwrap_or_else(|| self.user.clone()),
                        initials: a.text(3, "authorinitials")?.unwrap_or_default(),
                        text: a.text(4, "text")?.unwrap_or_default(),
                        date: crate::word::iso_now(),
                        ..Default::default()
                    };
                    let list = &mut self.slide_mut(id)?.comments;
                    list.push(Comment { id: format!("c{}", list.len() + 1), ..c });
                    let i = list.len() - 1;
                    give(Node::Comment(id.clone(), i))
                }
                _ => Err(RtError::no_member("Comments", name)),
            },
            Node::Comment(id, i) => {
                if name == "delete" {
                    let list = &mut self.slide_mut(id)?.comments;
                    if *i < list.len() {
                        list.remove(*i);
                    }
                    return nothing();
                }
                let c = self.slide(id)?.comments.get(*i).ok_or_else(no_item)?;
                match name {
                    "text" | "" => text(&c.text),
                    "author" => text(&c.author),
                    "authorinitials" => text(&c.initials),
                    "left" => double(c.x),
                    "top" => double(c.y),
                    "datetime" => done(vba::run::dates::parse(&c.date.replace('T', " "), vba::run::dates::this_year(), "en").map_or(Value::Empty, Value::Date)),
                    _ => Err(RtError::no_member("Comment", name)),
                }
            }
            Node::Links(id) => {
                let mut all: Vec<(Id, Option<(usize, usize)>)> = Vec::new();
                for e in &self.slide(id)?.elements {
                    e.walk(&mut |e| {
                        if e.link.is_some() {
                            all.push((Rc::from(e.id.as_str()), None));
                        }
                        if let Some(t) = &e.text {
                            let mut at = 0;
                            for p in &t.paragraphs {
                                for r in &p.runs {
                                    let n = r.text.chars().count();
                                    if r.link.is_some() {
                                        all.push((Rc::from(e.id.as_str()), Some((at, at + n))));
                                    }
                                    at += n;
                                }
                                at += 1;
                            }
                        }
                    });
                }
                match name {
                    "count" => long(all.len() as i64),
                    "item" | "" => {
                        let i = item_at(&self.plain(a.need(0, "index")?)?, all.len())?;
                        let (el, at) = all[i].clone();
                        let (x, y) = at.unwrap_or((0, usize::MAX));
                        give(Node::At(Where::El(Owner::Slide(id.clone()), el), Part::Link(x, y)))
                    }
                    _ => Err(RtError::no_member("Hyperlinks", name)),
                }
            }
            Node::PageSetup => match name {
                "slidewidth" => done(Value::Single(self.pres.width as f32)),
                "slideheight" => done(Value::Single(self.pres.height as f32)),
                "firstslidenumber" => long(1),
                "slideorientation" => long(if self.pres.width >= self.pres.height { 2 } else { 1 }),
                "slidesize" => long(match (self.pres.width.round() as i64, self.pres.height.round() as i64) { (720, 540) => 1, (780, 540) => 3, (960, 540) | (720, 405) => 15, (960, 600) | (720, 450) => 16, _ => 7 }),
                _ => Err(RtError::no_member("PageSetup", name)),
            },
            Node::Props => match name {
                "count" => long(PROPS.len() as i64),
                "item" | "" => {
                    let v = self.plain(a.need(0, "index")?)?;
                    let key = match &v {
                        Value::Str(s) => s.to_lowercase(),
                        v => {
                            let n = v.to_i32()?;
                            PROPS.iter().find(|p| p.0 == n).map_or(String::new(), |p| p.1.into())
                        }
                    };
                    PROPS.iter().find(|p| p.1 == key).map_or_else(|| Err(no_item()), |p| give(Node::Prop(p.1.into())))
                }
                _ => Err(RtError::no_member("DocumentProperties", name)),
            },
            Node::Prop(p) => match name {
                "name" => text(p),
                "" | "value" => {
                    let m = &self.pres.meta;
                    text(match p.as_str() { "title" => &m.title, "subject" => &m.subject, "author" => &m.author, "keywords" => &m.keywords, "creation date" => &m.created, _ => &m.modified })
                }
                _ => Err(RtError::no_member("DocumentProperty", name)),
            },
            Node::Sections => self.sections_call(name, a),
            Node::Show => match name {
                "run" => {
                    let at = 0;
                    self.show = Some(at);
                    self.wishes.push(json!({ "kind": "show", "slide": at }));
                    give(Node::ShowWindow)
                }
                "loopuntilstopped" => tri(self.pres.show.as_ref().is_some_and(|s| s.looping)),
                "advancemode" => long(if self.pres.show.as_ref().is_none_or(|s| s.use_timings) { 2 } else { 1 }),
                "showtype" => long(1),
                "startingslide" => long(1),
                "endingslide" => long(self.pres.slides.len() as i64),
                "rangetype" => long(1),
                "showwithnarration" | "showwithanimation" => long(-1),
                _ => Err(RtError::no_member("SlideShowSettings", name)),
            },
            Node::ShowWindow => match name {
                "count" => long(i64::from(self.show.is_some())),
                "view" => give(Node::ShowView),
                "presentation" | "parent" => give(Node::File),
                "activate" => nothing(),
                "active" | "isfullscreen" => long(-1),
                "item" => give(Node::ShowWindow),
                _ => Err(RtError::no_member("SlideShowWindow", name)),
            },
            Node::ShowView => self.show_call(name, a),
            Node::Tags(at, slide) => {
                let key = format!("{at:?}{slide:?}");
                let list = self.tags.entry(key).or_default();
                match name {
                    "count" => long(list.len() as i64),
                    "add" => {
                        let n = a.need(0, "name")?.to_text()?.to_uppercase();
                        let v = a.need(1, "value")?.to_text()?.to_string();
                        list.retain(|t| t.0 != n);
                        list.push((n, v));
                        nothing()
                    }
                    "delete" => {
                        let n = a.need(0, "name")?.to_text()?.to_uppercase();
                        list.retain(|t| t.0 != n);
                        nothing()
                    }
                    "name" | "value" => {
                        let i = item_at(&a.need(0, "index")?, list.len())?;
                        text(if name == "name" { &list[i].0 } else { &list[i].1 })
                    }
                    "item" | "" => {
                        let n = a.need(0, "name")?.to_text()?.to_uppercase();
                        text(&list.iter().find(|t| t.0 == n).map_or(String::new(), |t| t.1.clone()))
                    }
                    _ => Err(RtError::no_member("Tags", name)),
                }
            }
            Node::Dialog(kind) => match name {
                "show" => {
                    let q = self.picker.question(*kind);
                    self.ask(q, Pending::Dialog)
                }
                "selecteditems" => self.maybe_item(Node::DialogItems, a),
                "filters" => give(Node::Dialog(*kind)),
                "clear" | "add" | "execute" => nothing(),
                "dialogtype" => long(*kind as i64),
                _ => done(self.picker.set.get(name).cloned().unwrap_or(Value::Empty)),
            },
            Node::DialogItems => match name {
                "count" => long(self.picker.picked.len() as i64),
                "item" | "" => {
                    let i = item_at(&a.need(0, "index")?, self.picker.picked.len())?;
                    text(&self.picker.picked[i].clone())
                }
                _ => Err(RtError::no_member("FileDialogSelectedItems", name)),
            },
            _ => self.shape_call(n, name, a),
        }
    }

    fn file_call(&mut self, name: &str, a: Args) -> Run<Outcome> {
        match name {
            "slides" => self.maybe_item(Node::Slides, a),
            "slidemaster" => give(Node::Master),
            "designs" => self.maybe_item(Node::Master, a),
            "name" | "" => text(&self.doc_name.clone()),
            "path" => text(&self.doc_path.clone()),
            "fullname" => text(&if self.doc_path.is_empty() { self.doc_name.clone() } else { format!("{}\\{}", self.doc_path, self.doc_name) }),
            "windows" => self.maybe_item(Node::Windows, a),
            "slideshowwindow" => give(Node::ShowWindow),
            "slideshowsettings" => give(Node::Show),
            "pagesetup" => give(Node::PageSetup),
            "builtindocumentproperties" => self.maybe_item(Node::Props, a),
            "sectionproperties" => give(Node::Sections),
            "tags" => self.maybe_item(Node::Tags(None, None), a),
            "saved" => tri(self.saved && !self.changed()),
            "readonly" | "hastitlemaster" | "hasnotesmaster" | "hashandoutmaster" | "final" => long(0),
            "hasvbproject" => boolean(true),
            "parent" => give(Node::App),
            "save" => {
                self.saved = true;
                self.ask(json!({ "kind": "saveBook" }), Pending::Nothing)
            }
            "saveas" | "savecopyas" => {
                let file = self.plain(a.need(0, "filename")?)?.to_text()?.to_string();
                let format = a.int(1, "fileformat")?.unwrap_or(11);
                if format == 32 {
                    return self.ask(json!({ "kind": "pdf", "name": file }), Pending::Nothing);
                }
                self.ask(json!({ "kind": "saveBook", "as": true, "copy": name == "savecopyas", "name": file }), Pending::Nothing)
            }
            "exportasfixedformat" | "exportasfixedformat2" => {
                let file = a.text(0, "path")?.unwrap_or_default();
                self.ask(json!({ "kind": "pdf", "name": file }), Pending::Nothing)
            }
            "printout" => self.ask(json!({ "kind": "print" }), Pending::Nothing),
            "close" => Err(RtError::blocked("Presentation.Close")),
            "fonts" | "export" | "applytemplate" | "applytheme" | "customdocumentproperties" | "createvideo" | "merge" | "permission" => Err(not_here(&format!("Presentation.{name}"))),
            _ => Err(RtError::no_member("Presentation", name)),
        }
    }

    fn selection_call(&mut self, name: &str, a: Args) -> Run<Outcome> {
        let here = self.current();
        match name {
            "type" | "" => long(if self.in_text.is_some() { 3 } else if !self.picked.is_empty() { 2 } else if self.slides_picked { 1 } else { 0 }),
            "shaperange" | "childshaperange" => {
                let ids = if let Some((id, ..)) = &self.in_text { vec![id.clone()] } else { self.picked.clone() };
                if ids.is_empty() {
                    return Err(RtError::say(-2147188160, "No shape is selected.", "선택한 도형이 없습니다."));
                }
                self.maybe_item(Node::ShapeSet(Owner::Slide(here?), ids), a)
            }
            "textrange" | "textrange2" => {
                let Some((id, x, y)) = self.in_text.clone().or_else(|| self.picked.first().map(|id| (id.clone(), 0, usize::MAX))) else {
                    return Err(RtError::say(-2147188160, "No text is selected.", "선택한 텍스트가 없습니다."));
                };
                give(Node::At(Where::El(Owner::Slide(here?), id), Part::Text(x, y)))
            }
            "sliderange" => self.maybe_item(Node::SlideSet(vec![here?]), a),
            "haschildshaperange" => boolean(false),
            "unselect" => {
                self.picked.clear();
                self.in_text = None;
                nothing()
            }
            "delete" | "cut" | "copy" => {
                let owner = Owner::Slide(here?);
                let ids = std::mem::take(&mut self.picked);
                if ids.is_empty() {
                    return Err(RtError::say(-2147188160, "Nothing is selected.", "선택한 항목이 없습니다."));
                }
                if name == "copy" {
                    self.picked = ids.clone();
                }
                self.shape_call(&Node::ShapeSet(owner, ids), name, a)
            }
            _ => Err(RtError::no_member("Selection", name)),
        }
    }

    fn slides_call(&mut self, n: &Node, name: &str, a: Args) -> Run<Outcome> {
        let set: Vec<Id> = match n {
            Node::SlideSet(l) => l.clone(),
            _ => self.pres.slides.iter().map(|s| Rc::from(s.id.as_str())).collect(),
        };
        match name {
            "count" => long(set.len() as i64),
            "item" | "" => {
                let v = a.need(0, "index")?;
                let i = match n {
                    Node::Slides => self.find_slide(v)?,
                    _ => {
                        let i = item_at(&self.plain(v)?, set.len())?;
                        self.index(&set[i])?
                    }
                };
                give(Node::Slide(self.id_at(i)?))
            }
            "range" => {
                let ids = match a.get(0, "index") {
                    None => set,
                    Some(Value::Array(l)) => {
                        let items: Vec<Value> = l.data.clone();
                        items.into_iter().map(|v| self.find_slide(v).and_then(|i| self.id_at(i))).collect::<Run<_>>()?
                    }
                    Some(v) => {
                        let i = self.find_slide(v)?;
                        vec![self.id_at(i)?]
                    }
                };
                give(Node::SlideSet(ids))
            }
            "add" | "addslide" if *n == Node::Slides => {
                let i = a.need(0, "index")?.to_i32()?;
                let layout = self.layout_arg(a.need(1, if name == "add" { "layout" } else { "pcustomlayout" })?)?;
                if i < 1 {
                    return Err(RtError::new(5));
                }
                let slide = layouts::slide_from_layout(&layout, self.pres.width, self.pres.height, &self.pres.theme, &self.lang);
                let ids = self.insert_slides(i as usize - 1, vec![slide])?;
                give(Node::Slide(ids[0].clone()))
            }
            "findbyslideid" => {
                let n = a.need(0, "slideid")?.to_i32()? as i64;
                let id = self.pres.slides.iter().find(|s| self.number_of(&s.id) == n).map(|s| Rc::from(s.id.as_str())).ok_or_else(no_item)?;
                give(Node::Slide(id))
            }
            "paste" => {
                let at = a.int(0, "index")?.map_or(self.pres.slides.len(), |i| (i.max(1) - 1) as usize);
                match self.clip.clone() {
                    Some(Clip::Slides(l)) => {
                        let ids = self.insert_slides(at, l)?;
                        give(Node::SlideSet(ids))
                    }
                    _ => Err(RtError::say(-2147188160, "No slide was copied.", "복사한 슬라이드가 없습니다.")),
                }
            }
            "insertfromfile" => Err(not_here("Slides.InsertFromFile")),
            "parent" => give(Node::File),
            "delete" => {
                for id in &set {
                    self.index(id)?;
                }
                self.rearrange(|l| l.retain(|s| !set.iter().any(|i| **i == *s.id)));
                nothing()
            }
            "copy" | "cut" => {
                let l = set.iter().map(|id| self.slide(id).cloned()).collect::<Run<Vec<_>>>()?;
                self.clip = Some(Clip::Slides(l));
                if name == "cut" { self.slides_call(n, "delete", a) } else { nothing() }
            }
            "duplicate" => {
                let at = set.iter().map(|id| self.index(id)).collect::<Run<Vec<_>>>()?.into_iter().max().unwrap_or(0) + 1;
                let l = set.iter().map(|id| self.slide(id).cloned()).collect::<Run<Vec<_>>>()?;
                let ids = self.insert_slides(at, l)?;
                give(Node::SlideSet(ids))
            }
            _ if set.len() == 1 && *n != Node::Slides => self.slide_call(&set[0].clone(), name, a),
            "shapes" | "name" => Err(RtError::say(-2147188160, "This works with one slide only.", "슬라이드 한 장에만 쓸 수 있습니다.")),
            _ => Err(RtError::no_member(&n.type_name(), name)),
        }
    }

    fn slide_call(&mut self, id: &Id, name: &str, a: Args) -> Run<Outcome> {
        let i = self.index(id)?;
        let own = || Owner::Slide(id.clone());
        match name {
            "shapes" => self.maybe_item(Node::Shapes(own()), a),
            "slideindex" | "slidenumber" => long(i as i64 + 1),
            "slideid" => long(self.number_of(id)),
            "name" | "" => text(&self.slide_name(&self.pres.slides[i])),
            "layout" => {
                let l = self.pres.slides[i].layout.clone();
                long(LAYOUTS.iter().find(|x| x.1 == l).map_or(32, |x| x.0))
            }
            "customlayout" => give(Node::Layout(self.pres.slides[i].layout.clone())),
            "master" | "design" => give(Node::Master),
            "themecolorscheme" => give(Node::ThemeColors),
            "parent" => give(Node::File),
            "notespage" => give(Node::Notes(id.clone())),
            "hasnotespage" => tri(!self.pres.slides[i].notes.is_empty()),
            "slideshowtransition" => give(Node::Transition(id.clone())),
            "background" => give(Node::At(Where::Back(own()), Part::Shape)),
            "followmasterbackground" => tri(self.pres.slides[i].background.is_none()),
            "displaymastershapes" => tri(!self.pres.slides[i].hide_master),
            "headersfooters" => give(Node::Footers(id.clone())),
            "comments" => self.maybe_item(Node::Comments(id.clone()), a),
            "hyperlinks" => self.maybe_item(Node::Links(id.clone()), a),
            "timeline" => give(Node::Timeline(id.clone())),
            "tags" => self.maybe_item(Node::Tags(None, Some(id.clone())), a),
            "sectionindex" => long(self.pres.sections.iter().rposition(|s| s.start <= i).map_or(0, |k| k as i64 + 1)),
            "printsteps" => long(1),
            "delete" | "copy" | "cut" => self.slides_call(&Node::SlideSet(vec![id.clone()]), name, a),
            "duplicate" => self.slides_call(&Node::SlideSet(vec![id.clone()]), name, a),
            "select" => {
                self.at = i;
                self.picked.clear();
                self.in_text = None;
                self.slides_picked = true;
                nothing()
            }
            "moveto" => {
                let to = item_at(&self.plain(a.need(0, "topos")?)?, self.pres.slides.len())?;
                self.rearrange(|l| {
                    let s = l.remove(i);
                    l.insert(to, s);
                });
                nothing()
            }
            "movetosectionstart" => {
                let k = item_at(&self.plain(a.need(0, "tosection")?)?, self.pres.sections.len())?;
                let start = self.pres.sections[k].start;
                let to = if i < start { start - 1 } else { start };
                self.rearrange(|l| {
                    let s = l.remove(i);
                    l.insert(to, s);
                });
                // It is the first of that section now.
                if let Some(s) = self.pres.sections.get_mut(k) {
                    s.start = to;
                }
                nothing()
            }
            "export" | "applytemplate" | "applytheme" | "publishslides" => Err(not_here(&format!("Slide.{name}"))),
            _ => Err(RtError::no_member("Slide", name)),
        }
    }

    fn sections_call(&mut self, name: &str, a: Args) -> Run<Outcome> {
        let count = self.pres.sections.len();
        let n = self.pres.slides.len();
        let sec = |h: &mut SlideHost| -> Run<usize> { item_at(&h.plain(a.need(0, "sectionindex")?)?, count) };
        match name {
            "count" => long(count as i64),
            "name" => {
                let k = sec(self)?;
                text(&self.pres.sections[k].name.clone())
            }
            "firstslide" => {
                let k = sec(self)?;
                let (s, e) = (self.pres.sections[k].start, self.pres.sections.get(k + 1).map_or(n, |s| s.start));
                long(if e > s { s as i64 + 1 } else { -1 })
            }
            "slidescount" => {
                let k = sec(self)?;
                long((self.pres.sections.get(k + 1).map_or(n, |s| s.start) - self.pres.sections[k].start) as i64)
            }
            "addbeforeslide" | "addsection" => {
                let at = a.need(0, "slideindex")?.to_i32()?.max(1) as usize - 1;
                let title = a.text(1, "sectionname")?.unwrap_or_default();
                // By number of the section: behind the slides there are.
                let start = if name == "addsection" { self.pres.sections.get(at).map_or(n, |s| s.start) } else { at.min(n) };
                if self.pres.sections.is_empty() && start > 0 {
                    self.pres.sections.push(slidecore::model::Section { name: if vba::run::korean() { "기본 구역" } else { "Default Section" }.into(), start: 0 });
                }
                let k = if name == "addsection" { at.min(self.pres.sections.len()) } else { self.pres.sections.iter().position(|s| s.start > start).unwrap_or(self.pres.sections.len()) };
                self.pres.sections.insert(k, slidecore::model::Section { name: title, start });
                long(k as i64 + 1)
            }
            "rename" => {
                let k = sec(self)?;
                self.pres.sections[k].name = a.need(1, "sectionname")?.to_text()?.to_string();
                nothing()
            }
            "delete" => {
                let k = sec(self)?;
                let (s, e) = (self.pres.sections[k].start, self.pres.sections.get(k + 1).map_or(n, |s| s.start));
                let slides = a.flag(1, "deleteslides")?.unwrap_or(false);
                self.pres.sections.remove(k);
                if slides {
                    for later in self.pres.sections.iter_mut().skip(k) {
                        later.start -= e - s;
                    }
                    self.pres.slides.drain(s..e);
                } else if k == 0 {
                    // The slides before the first section have none of their own: the next one takes them.
                    if let Some(f) = self.pres.sections.first_mut() {
                        f.start = 0;
                    }
                }
                nothing()
            }
            _ => Err(RtError::no_member("SectionProperties", name)),
        }
    }

    fn show_call(&mut self, name: &str, a: Args) -> Run<Outcome> {
        let last = self.pres.slides.len();
        let Some(at) = self.show else {
            return Err(RtError::say(-2147188160, "No slide show is running.", "실행 중인 슬라이드 쇼가 없습니다."));
        };
        let go = |h: &mut SlideHost, i: usize| {
            h.show = Some(i);
            h.wishes.push(json!({ "kind": "showGoto", "slide": i }));
        };
        let seen: Vec<usize> = (0..last).filter(|i| !self.pres.slides[*i].hidden).collect();
        match name {
            "slide" => give(Node::Slide(self.id_at(at)?)),
            "currentshowposition" => long(at as i64 + 1),
            "state" => long(1),
            "gotoslide" => {
                let i = item_at(&self.plain(a.need(0, "index")?)?, last)?;
                go(self, i);
                nothing()
            }
            "next" => {
                match seen.iter().find(|i| **i > at) {
                    Some(i) => go(self, *i),
                    None => return self.show_call("exit", a),
                }
                nothing()
            }
            "previous" => {
                if let Some(i) = seen.iter().rev().find(|i| **i < at) {
                    go(self, *i);
                }
                nothing()
            }
            "first" | "last" => {
                if let Some(i) = if name == "first" { seen.first() } else { seen.last() } {
                    go(self, *i);
                }
                nothing()
            }
            "exit" => {
                self.show = None;
                self.wishes.push(json!({ "kind": "showEnd" }));
                nothing()
            }
            "slideelapsedtime" | "presentationelapsedtime" => long(0),
            _ => Err(RtError::no_member("SlideShowView", name)),
        }
    }

    fn footer(&mut self, id: &Id, kind: &str, text: Option<&str>, on: bool) -> Run<()> {
        let (w, h) = (self.pres.width, self.pres.height);
        let theme = self.pres.theme.clone();
        let i = self.index(id)?;
        if !on {
            self.pres.slides[i].elements.retain(|e| e.placeholder.as_deref() != Some(kind));
            return Ok(());
        }
        if !self.pres.slides[i].elements.iter().any(|e| e.placeholder.as_deref() == Some(kind)) {
            // The places they have on the master.
            let (x, width, align) = match kind { "date" => (0.06875, 0.225, "left"), "footer" => (0.33125, 0.3375, "center"), _ => (0.70625, 0.225, "right") };
            let mut el = El::new("text", x * w, 0.927 * h, width * w, 0.053 * h);
            el.placeholder = Some(kind.into());
            el.name = match kind { "date" => "Date Placeholder", "footer" => "Footer Placeholder", _ => "Slide Number Placeholder" }.into();
            let mut p = layouts::plain_para(&theme, "", 12.0, false, align);
            match kind {
                "slideNumber" => {
                    p.runs[0].field = Some("slidenum".into());
                    p.runs[0].text = (i + 1).to_string();
                }
                "date" => {
                    p.runs[0].field = Some("datetime".into());
                    p.runs[0].text = crate::word::iso_now()[..10].into();
                }
                _ => {}
            }
            el.text = Some(slidecore::model::TextBody { v_align: "middle".into(), paragraphs: vec![p], ..Default::default() });
            self.fresh(&mut el);
            self.pres.slides[i].elements.push(el);
        }
        if let (Some(t), Some(e)) = (text, self.pres.slides[i].elements.iter_mut().find(|e| e.placeholder.as_deref() == Some(kind))) {
            if let Some(b) = &mut e.text {
                let n = crate::textrange::text_len(b);
                crate::textrange::set_text(b, 0, n, t);
                b.paragraphs.iter_mut().flat_map(|p| &mut p.runs).for_each(|r| r.field = None);
            }
        }
        Ok(())
    }

    fn set_member(&mut self, n: &Node, name: &str, a: Args, v: Value) -> Run<()> {
        match n {
            Node::App => match name {
                "displayalerts" => self.alerts = v.to_i32()? as i64,
                "visible" | "windowstate" | "caption" | "automationsecurity" | "left" | "top" | "width" | "height" => {}
                _ => return Err(RtError::no_member("Application", name)),
            },
            Node::File => match name {
                "saved" => self.saved = v.to_bool()?,
                _ => return Err(RtError::no_member("Presentation", name)),
            },
            Node::Window => match name {
                "viewtype" | "windowstate" | "left" | "top" | "width" | "height" => {}
                _ => return Err(RtError::no_member("DocumentWindow", name)),
            },
            Node::View => match name {
                "slide" => self.at = self.find_slide(v)?,
                "zoom" | "zoomtofit" => {}
                _ => return Err(RtError::no_member("View", name)),
            },
            Node::Slide(id) => match name {
                "name" => {
                    let t = v.to_text()?.to_string();
                    self.slide_mut(id)?.name = t;
                }
                "layout" | "customlayout" => {
                    let l = self.layout_arg(v)?;
                    self.set_layout(id, &l)?;
                }
                "followmasterbackground" => {
                    let on = v.to_bool()?;
                    let back = self.pres.theme.background.clone();
                    let s = self.slide_mut(id)?;
                    s.background = if on { None } else { s.background.take().or(Some(back)) };
                }
                "displaymastershapes" => {
                    let on = v.to_bool()?;
                    self.slide_mut(id)?.hide_master = !on;
                }
                _ => return Err(RtError::no_member("Slide", name)),
            },
            Node::SlideSet(l) => {
                for id in l {
                    self.set_member(&Node::Slide(id.clone()), name, Args::default(), v.clone())?;
                }
            }
            Node::Master => match name {
                "name" => self.pres.theme.name = v.to_text()?.to_string(),
                _ => return Err(RtError::no_member("Master", name)),
            },
            Node::ThemeColor(i) => match name {
                "rgb" | "" => {
                    let mut t = self.pres.theme.clone();
                    t.colors.set(slot_of(*i)?, crate::obj::hex_color(v.to_whole(i64::MIN, i64::MAX)?));
                    t.id = "custom".into();
                    // Everything in the theme's colours follows.
                    let r = slidecore::api::call("slide.applyTheme", &json!({ "pres": self.pres, "theme": t })).map_err(|e| RtError::with(5, e))?;
                    self.pres = serde_json::from_value(r).map_err(|e| RtError::with(5, e.to_string()))?;
                }
                _ => return Err(RtError::no_member("ThemeColor", name)),
            },
            Node::Transition(id) => {
                let effect = if name == "entryeffect" {
                    let n = v.to_i32()? as i64;
                    Some(EFFECTS.iter().find(|e| e.0 == n).map_or(("fade", ""), |e| (e.1, e.2)))
                } else {
                    None
                };
                let s = self.slide_mut(id)?;
                if name == "hidden" {
                    s.hidden = v.to_bool()?;
                    return Ok(());
                }
                let t = s.transition.get_or_insert_with(|| Transition { kind: "none".into(), duration: 0.7, advance_on_click: true, ..Default::default() });
                match name {
                    "entryeffect" => (t.kind, t.dir) = effect.map(|e| (e.0.to_string(), e.1.to_string())).unwrap_or_default(),
                    "duration" => t.duration = v.to_f64()?.max(0.0),
                    "speed" => t.duration = match v.to_i32()? { 1 => 1.5, 3 => 0.4, _ => 0.75 },
                    "advanceonclick" => t.advance_on_click = v.to_bool()?,
                    "advanceontime" => t.advance_after = if v.to_bool()? { t.advance_after.or(Some(0.0)) } else { None },
                    "advancetime" => t.advance_after = Some(v.to_f64()?.max(0.0)),
                    "loopsounduntilnext" => {}
                    _ => return Err(RtError::no_member("SlideShowTransition", name)),
                }
                if *t == (Transition { kind: "none".into(), duration: 0.7, advance_on_click: true, ..Default::default() }) {
                    s.transition = None;
                }
            }
            Node::Footers(_) if name == "displayontitleslide" => {}
            Node::Footer(id, kind) => match name {
                "visible" => {
                    let on = v.to_bool()?;
                    self.footer(id, kind, None, on)?;
                }
                "text" | "" => {
                    let t = v.to_text()?.to_string();
                    self.footer(id, kind, Some(&t), true)?;
                }
                "useformat" | "format" => self.footer(id, kind, None, true)?,
                _ => return Err(RtError::no_member("HeaderFooter", name)),
            },
            Node::PageSetup => match name {
                "slidewidth" | "slideheight" | "slidesize" | "slideorientation" => {
                    let (w, h) = (self.pres.width, self.pres.height);
                    let (nw, nh) = match name {
                        "slidewidth" => (v.to_f64()?, h),
                        "slideheight" => (w, v.to_f64()?),
                        "slideorientation" => if (v.to_i32()? == 2) == (w >= h) { (w, h) } else { (h, w) },
                        _ => match v.to_i32()? { 1 => (720.0, 540.0), 2 => (720.0, 540.0), 3 => (780.0, 540.0), 15 => (960.0, 540.0), 16 => (960.0, 600.0), 7 => (w, h), _ => return Err(RtError::new(5)) },
                    };
                    if !(72.0..=4032.0).contains(&nw) || !(72.0..=4032.0).contains(&nh) {
                        return Err(RtError::new(5));
                    }
                    self.resize(nw, nh);
                }
                "firstslidenumber" => return Err(not_here("PageSetup.FirstSlideNumber")),
                _ => return Err(RtError::no_member("PageSetup", name)),
            },
            Node::Prop(p) => {
                let t = v.to_text()?.to_string();
                let m = &mut self.pres.meta;
                match p.as_str() {
                    "title" => m.title = t,
                    "subject" => m.subject = t,
                    "author" => m.author = t,
                    "keywords" => m.keywords = t,
                    _ => return Err(RtError::new(5)),
                }
            }
            Node::Show => {
                let s = self.pres.show.get_or_insert_with(Default::default);
                match name {
                    "loopuntilstopped" => s.looping = v.to_bool()?,
                    "advancemode" => s.use_timings = v.to_i32()? != 1,
                    "showtype" | "startingslide" | "endingslide" | "rangetype" | "showwithnarration" | "showwithanimation" | "pointercolor" | "showpresenterview" => {}
                    _ => return Err(RtError::no_member("SlideShowSettings", name)),
                }
            }
            Node::ShowView => match name {
                "state" => if v.to_i32()? == 5 {
                    self.show_call("exit", Args::default())?;
                },
                "pointertype" | "pointercolor" | "acceleratorsenabled" => {}
                _ => return Err(RtError::no_member("SlideShowView", name)),
            },
            Node::Comment(..) => return Err(RtError::say(5, "A comment cannot be changed.", "메모는 바꿀 수 없습니다.")),
            Node::Dialog(_) => {
                self.picker.set.insert(name.into(), v);
            }
            _ => return self.shape_put(n, name, a, v),
        }
        Ok(())
    }

    /// Another slide size: what is on the slides keeps its place and shape.
    fn resize(&mut self, w: f64, h: f64) {
        let (kx, ky) = (w / self.pres.width, h / self.pres.height);
        let k = kx.min(ky);
        let (dx, dy) = ((w - self.pres.width * k) / 2.0, (h - self.pres.height * k) / 2.0);
        let each = |e: &mut El| {
            e.walk_mut(&mut |e| {
                (e.x, e.y, e.w, e.h) = (e.x * k + dx, e.y * k + dy, e.w * k, e.h * k);
                if let Some(t) = &mut e.table {
                    t.col_widths.iter_mut().for_each(|x| *x *= k);
                    t.row_heights.iter_mut().for_each(|x| *x *= k);
                }
                let cells = e.table.iter_mut().flat_map(|t| t.rows.iter_mut().flatten()).map(|c| &mut c.text);
                for b in e.text.iter_mut().chain(cells) {
                    b.paragraphs.iter_mut().flat_map(|p| &mut p.runs).for_each(|r| r.size = (r.size * k * 10.0).round() / 10.0);
                }
            });
        };
        self.pres.slides.iter_mut().flat_map(|s| &mut s.elements).for_each(each);
        self.pres.master.iter_mut().flat_map(|m| &mut m.elements).for_each(each);
        (self.pres.width, self.pres.height) = (w, h);
    }

    fn background(&self, o: &Owner) -> Run<Fill> {
        Ok(match o {
            Owner::Slide(id) => self.slide(id)?.background.clone().unwrap_or_else(|| self.pres.theme.background.clone()),
            _ => self.pres.theme.background.clone(),
        })
    }
}

/// Theme colours as ThemeColorScheme numbers them.
fn slot_of(i: i64) -> Run<&'static str> {
    ["dk1", "lt1", "dk2", "lt2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink", "folHlink"].get((i - 1) as usize).copied().ok_or_else(no_item)
}

// ───────────────────────── the interpreter's side

impl Host for SlideHost {
    fn constant(&self, name: &str) -> Option<Value> {
        consts::get(name).map(Value::Long)
    }
    fn global(&self, name: &str) -> bool {
        GLOBALS.contains(&name)
    }
    fn me_member(&self, _module: &str, kind: ModuleKind, name: &str) -> bool {
        kind == ModuleKind::Document && matches!(name, "shapes" | "slideindex" | "slidenumber" | "slideid" | "name" | "background" | "slideshowtransition")
    }
    fn is_type(&self, name: &str) -> bool {
        TYPES.contains(&name.strip_prefix("powerpoint.").unwrap_or(name))
    }
    fn document(&mut self, module: &str, kind: ModuleKind) -> Option<HostRef> {
        // A slide's own module is called Slide and its number.
        let n = module.to_lowercase().strip_prefix("slide").and_then(|n| n.parse::<i64>().ok())?;
        let id = self.pres.slides.iter().find(|s| self.number_of(&s.id) == n).map(|s| Rc::from(s.id.as_str()))?;
        (kind == ModuleKind::Document).then(|| href(Node::Slide(id)))
    }
    fn call_global(&mut self, name: &str, args: Args, _access: Access) -> Run<Outcome> {
        self.app(name, args)
    }
    fn put_global(&mut self, name: &str, args: Args, value: Value, _set: bool) -> Run<()> {
        self.set_member(&Node::App, name, args, value)
    }
    fn call(&mut self, obj: &HostRef, name: &str, args: Args, _access: Access) -> Run<Outcome> {
        self.member(&node::<Node>(obj)?, name, args)
    }
    fn takes_object(&self, _obj: &HostRef, name: &str) -> bool {
        matches!(name, "customlayout" | "slide" | "layout")
    }
    fn put(&mut self, obj: &HostRef, name: &str, args: Args, value: Value, _set: bool) -> Run<()> {
        self.set_member(&node::<Node>(obj)?, name, args, value)
    }
    fn count(&mut self, obj: &HostRef) -> Run<usize> {
        match self.member(&node::<Node>(obj)?, "count", Args::default())? {
            Outcome::Done(v) => Ok(v.to_i32()?.max(0) as usize),
            _ => Err(RtError::new(438)),
        }
    }
    fn item(&mut self, obj: &HostRef, i: usize) -> Run<Value> {
        match self.member(&node::<Node>(obj)?, "item", Args::of(vec![Value::Long(i as i32 + 1)]))? {
            Outcome::Done(v) => Ok(v),
            _ => Err(RtError::new(438)),
        }
    }
    fn matches(&self, obj: &HostRef, ty: &str) -> bool {
        let Ok(n) = node::<Node>(obj) else { return false };
        let ty = ty.strip_prefix("powerpoint.").unwrap_or(ty);
        let ty = ty.strip_suffix('2').filter(|t| matches!(*t, "textrange" | "textframe" | "font" | "paragraphformat")).unwrap_or(ty);
        n.type_name().eq_ignore_ascii_case(ty) || matches!((&n, ty), (Node::At(_, Part::Link(..)), "hyperlink") | (Node::Master, "design"))
    }
    fn create(&mut self, class: &str) -> Option<Value> {
        class.ends_with("powerpoint.application").then(|| wrap(Node::App))
    }
    fn answer(&mut self, token: u64, answer: Json) -> Run<Outcome> {
        match self.pending.remove(&token) {
            Some(Pending::Dialog) => long(self.picker.answer(&answer)),
            Some(Pending::Picture(owner, place)) => self.picture_chosen(owner, place, &answer),
            _ => nothing(),
        }
    }
    fn finished(&mut self, _token: u64, result: Value, _params: Vec<Value>) -> Run<Outcome> {
        done(result)
    }
    fn events(&mut self) -> Vec<Event> {
        Vec::new()
    }
}
