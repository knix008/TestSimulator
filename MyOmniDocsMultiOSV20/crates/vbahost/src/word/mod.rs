//! The word processor's objects for macros: Application, Document, Range, Selection, Paragraph, Table…
//!
//! Ranges count characters as `story` does and follow the text when it changes before them. The
//! host holds the document while a macro runs; the page takes the changed one back as one step.

mod across;
mod doc;
mod find;
mod floats;
mod look;
mod more;
mod range;
mod select;
mod story;
mod table;

use crate::consts;
use crate::formats;
use crate::dialog::Picker;
use crate::obj::*;
use docscore::model::{Block, Change, Document, Marks, Paragraph};
use serde_json::{json, Value as Json};
use std::cell::Cell;
use std::collections::{HashMap, HashSet};
use std::rc::{Rc, Weak};
use story::{Index, LeafKind};
use vba::project::ModuleKind;
use vba::run::error::{RtError, Run};
use vba::run::objects::{HostRef, Obj};
use vba::run::value::Value;
use vba::run::vm::{Access, Args, Event, Host, Outcome};

pub const UNDEFINED: i64 = 9_999_999;

/// Which text of the document.
#[derive(Clone, PartialEq, Eq, Hash, Debug)]
pub enum StoryId {
    Main,
    /// 1 every page (odd pages), 2 the first page, 3 even pages.
    Header(u8),
    Footer(u8),
    /// The same of a section that has its own: section, footer, which.
    Own(usize, bool, u8),
    Foot(Rc<str>),
    End(Rc<str>),
    /// The text in a shape (a place in `boxes`).
    Box(u32),
}

/// The name of a header or footer in a section's own parts.
fn part_name(foot: bool, k: u8) -> &'static str {
    match (foot, k) {
        (false, 2) => "firstHeader",
        (false, 3) => "evenHeader",
        (false, _) => "header",
        (true, 2) => "firstFooter",
        (true, 3) => "evenFooter",
        _ => "footer",
    }
}

/// A stretch of text that follows its place.
#[derive(Debug)]
pub struct Span {
    pub story: StoryId,
    pub a: Cell<usize>,
    pub b: Cell<usize>,
    /// The settings of its Find object.
    find: Cell<usize>,
}

impl PartialEq for Span {
    fn eq(&self, o: &Span) -> bool {
        std::ptr::eq(self, o)
    }
}
impl Span {
    pub fn at(&self) -> (usize, usize) {
        (self.a.get(), self.b.get())
    }
    pub fn set(&self, a: usize, b: usize) {
        self.a.set(a);
        self.b.set(b.max(a));
    }
}
type S = Rc<Span>;

/// What words, sentences and characters count.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Unit {
    Char,
    Word,
    Sentence,
}

/// Whose font or paragraph format.
#[derive(Clone, PartialEq, Debug)]
pub enum Look {
    Span(S),
    Style(String),
    /// A Find object's search or replacement look.
    Find(usize, bool),
}

/// Whose borders or shading.
#[derive(Clone, PartialEq, Debug)]
pub enum Frame {
    Text(S),
    /// Cells of a table: a row, a column, both or all.
    Cells(S, Option<usize>, Option<usize>),
}

#[derive(Clone, PartialEq, Debug)]
pub enum Node {
    App,
    Docs,
    Doc,
    Range(S),
    Selection,
    Paras(S),
    Para(S),
    Units(S, Unit),
    Font(Look),
    ParaFormat(Look),
    Find(S, usize),
    Replacement(usize),
    Tables(S),
    Table(S),
    Rows(S),
    Row(S, usize),
    Cols(S),
    Col(S, usize),
    Cells(S, Option<usize>, Option<usize>),
    Cell(S, usize, usize),
    Borders(Frame),
    Border(Frame, i64),
    Shading(Frame),
    Bookmarks(Option<S>),
    Bookmark(String),
    Styles,
    Style(String),
    Sections,
    Section(usize),
    Heads(usize, bool),
    Head(usize, bool, u8),
    PageNumbers(usize, bool, u8),
    PageSetup(Option<usize>),
    Columns(usize),
    Links(S),
    Link(S),
    Pictures(S),
    Picture(S),
    Shapes(StoryId),
    Shape(S, u8),
    Chart(S),
    ChartTitle(S),
    SeriesAll(S),
    Series(S, usize),
    Fields(S),
    Field(S),
    Comments,
    Comment(String),
    CommentRange(String),
    Notes(S, bool),
    Note(String, bool),
    Controls(S),
    Control(String),
    /// Those with a tag (true) or title: how many there were, the text.
    ControlList(usize, String, bool),
    ControlItems(String),
    ControlItem(String, usize),
    /// A text to read only (a field's code).
    Plain(String),
    Stories,
    DropCap(S),
    ListFormat(S),
    ListTemplates(i64),
    ListTemplate(i64, usize),
    ListLevel(i64, usize, usize),
    Tabs(S),
    Tab(S, usize),
    Revisions(S),
    /// A tracked change; true: deleted text.
    Revision(S, bool),
    /// 0 tables of contents, 1 of figures, 2 indexes.
    Tocs(u8),
    Toc(S, u8),
    Merge,
    MergeSource,
    MergeData,
    MergeField(String),
    MergeFields,
    Props,
    Prop(String),
    Vars,
    OwnProps,
    OwnProp(String),
    Var(String),
    Options,
    Window,
    Dialog(i32),
    DialogItems,
    Undo,
}

impl Kind for Node {
    fn type_name(&self) -> String {
        match self {
            Node::App => "Application",
            Node::Docs => "Documents",
            Node::Doc => "Document",
            Node::Range(_) | Node::CommentRange(_) | Node::Plain(_) => "Range",
            Node::Selection => "Selection",
            Node::Paras(_) => "Paragraphs",
            Node::Para(_) => "Paragraph",
            Node::Units(_, Unit::Char) => "Characters",
            Node::Units(_, Unit::Word) => "Words",
            Node::Units(_, Unit::Sentence) => "Sentences",
            Node::Font(_) => "Font",
            Node::ParaFormat(_) => "ParagraphFormat",
            Node::Find(..) => "Find",
            Node::Replacement(_) => "Replacement",
            Node::Tables(_) => "Tables",
            Node::Table(_) => "Table",
            Node::Rows(_) => "Rows",
            Node::Row(..) => "Row",
            Node::Cols(_) => "Columns",
            Node::Col(..) => "Column",
            Node::Cells(..) => "Cells",
            Node::Cell(..) => "Cell",
            Node::Borders(_) => "Borders",
            Node::Border(..) => "Border",
            Node::Shading(_) => "Shading",
            Node::Bookmarks(_) => "Bookmarks",
            Node::Bookmark(_) => "Bookmark",
            Node::Styles => "Styles",
            Node::Style(_) => "Style",
            Node::Sections => "Sections",
            Node::Section(_) => "Section",
            Node::Heads(..) => "HeadersFooters",
            Node::Head(..) => "HeaderFooter",
            Node::PageNumbers(..) => "PageNumbers",
            Node::PageSetup(_) => "PageSetup",
            Node::Columns(_) => "TextColumns",
            Node::Links(_) => "Hyperlinks",
            Node::Link(_) => "Hyperlink",
            Node::Pictures(_) => "InlineShapes",
            Node::Picture(_) => "InlineShape",
            Node::Shapes(_) => "Shapes",
            Node::Shape(_, part) => ["Shape", "TextFrame", "FillFormat", "LineFormat", "WrapFormat", "ColorFormat", "ColorFormat", "ShadowFormat", "ColorFormat", "GlowFormat", "ColorFormat", "ReflectionFormat", "PictureFormat", "SoftEdgeFormat", "OLEFormat"][*part as usize],
            Node::Chart(_) => "Chart",
            Node::ChartTitle(_) => "ChartTitle",
            Node::SeriesAll(_) => "SeriesCollection",
            Node::Series(..) => "Series",
            Node::Fields(_) => "Fields",
            Node::Field(_) => "Field",
            Node::Comments => "Comments",
            Node::Comment(_) => "Comment",
            Node::Notes(_, end) => if *end { "Endnotes" } else { "Footnotes" },
            Node::Note(_, end) => if *end { "Endnote" } else { "Footnote" },
            Node::Stories => "StoryRanges",
            Node::ControlItem(..) => "ContentControlListEntry",
            Node::Controls(_) | Node::ControlList(..) => "ContentControls",
            Node::Control(_) => "ContentControl",
            Node::ControlItems(_) => "ContentControlListEntries",
            Node::DropCap(_) => "DropCap",
            Node::ListFormat(_) => "ListFormat",
            Node::ListTemplates(_) => "ListTemplates",
            Node::ListTemplate(..) => "ListTemplate",
            Node::ListLevel(..) => "ListLevel",
            Node::Tabs(_) => "TabStops",
            Node::Tab(..) => "TabStop",
            Node::Revisions(_) => "Revisions",
            Node::Revision(..) => "Revision",
            Node::Tocs(k) => ["TablesOfContents", "TablesOfFigures", "Indexes"][*k as usize],
            Node::Toc(_, k) => ["TableOfContents", "TableOfFigures", "Index"][*k as usize],
            Node::Merge => "MailMerge",
            Node::MergeSource => "MailMergeDataSource",
            Node::MergeData => "MailMergeDataFields",
            Node::MergeField(_) => "MailMergeDataField",
            Node::MergeFields => "MailMergeFields",
            Node::Props => "DocumentProperties",
            Node::Prop(_) => "DocumentProperty",
            Node::Vars => "Variables",
            Node::OwnProps => "DocumentProperties",
            Node::OwnProp(_) => "DocumentProperty",
            Node::Var(_) => "Variable",
            Node::Options => "Options",
            Node::Window => "Window",
            Node::Dialog(_) => "FileDialog",
            Node::DialogItems => "FileDialogSelectedItems",
            Node::Undo => "UndoRecord",
        }
        .to_string()
    }
}

/// What the answer to a question means.
enum Pending {
    Dialog,
    Nothing,
    /// The page told where lines and pages end: the member goes on.
    Again(Node, String, Args),
    /// Where a place is on its page, as this kind of Information.
    Place(i32),
    /// A file to put in at a place (of the selection), or one bookmark of it.
    File(S, bool, String),
    Picture(floats::Coming),
    /// A file to embed, as an icon or not.
    Object(floats::Coming, bool),
    /// A list for a mail merge, with the query that chooses from it.
    MergeData(String),
}

/// A look to find or to give: only what was set.
#[derive(Default, Clone)]
pub struct Wanted {
    pub marks: Vec<(String, Value)>,
    pub para: Vec<(String, Value)>,
    pub style: Option<String>,
    pub highlight: Option<bool>,
}
impl Wanted {
    pub fn is_empty(&self) -> bool {
        self.marks.is_empty() && self.para.is_empty() && self.style.is_none() && self.highlight.is_none()
    }
}

/// The settings of a Find object.
#[derive(Clone)]
pub struct Finder {
    text: String,
    with: String,
    forward: bool,
    wrap: i64,
    format: bool,
    case: bool,
    whole: bool,
    wild: bool,
    found: bool,
    look: Wanted,
    give: Wanted,
}
impl Default for Finder {
    fn default() -> Self {
        Finder { text: String::new(), with: String::new(), forward: true, wrap: 0, format: false, case: false, whole: false, wild: false, found: false, look: Wanted::default(), give: Wanted::default() }
    }
}

pub struct WordHost {
    pub doc: Document,
    index: HashMap<StoryId, Rc<Index>>,
    /// Every story that was read has its containers complete.
    ready: HashSet<StoryId>,
    /// Grows with each change of text.
    version: u64,
    spans: Vec<Weak<Span>>,
    selection: S,
    /// The start of the selection moves when it is extended backwards.
    from_end: bool,
    bookmarks: Vec<(String, S)>,
    finds: Vec<Finder>,
    copied: Option<(Vec<Block>, bool)>,
    /// Words of a stretch, kept while the text stays the same.
    pieces: Option<(u64, StoryId, usize, usize, Unit, Rc<Vec<(usize, usize)>>)>,
    pub doc_name: String,
    pub doc_path: String,
    /// The page each top-level block is on as the document was laid out at the start, and how many there are.
    pub pages: Vec<u32>,
    pub page_count: u32,
    /// The user's name, for comments and tracked changes.
    pub user: String,
    track: bool,
    pub changed: bool,
    saved: bool,
    screen: bool,
    alerts: i64,
    pub status: Option<String>,
    picker: Picker,
    options: HashMap<String, Value>,
    /// Line spacing is meant in points (exactly, at least).
    exact: Option<&'static str>,
    /// List templates made by macros.
    lists: usize,
    queue: Vec<Event>,
    pub handlers: HashSet<String>,
    pending: HashMap<u64, Pending>,
    next_token: u64,
    pub wishes: Vec<Json>,
    /// The page can tell where lines end.
    pub live: bool,
    layout: Option<more::Layout>,
    /// The shapes whose text was read.
    boxes: Vec<S>,
    /// The macros undo steps of their own: each change is kept.
    pub watch_undo: bool,
    shadow: Option<Box<more::Moment>>,
    /// Steps to undo, and to do again.
    undone: (Vec<more::Moment>, Vec<more::Moment>),
    grouped: bool,
    group_empty: bool,
    merge: more::MergeRun,
}

const TYPES: &[&str] = &[
    "application", "documents", "document", "range", "selection", "paragraphs", "paragraph", "characters", "words", "sentences", "font", "paragraphformat", "find", "replacement", "tables", "table", "rows", "row", "columns", "column", "cells", "cell", "borders", "border", "shading", "bookmarks", "bookmark", "styles", "style", "sections", "section", "headersfooters", "headerfooter", "pagenumbers", "pagesetup", "textcolumns",
    "hyperlinks", "hyperlink", "inlineshapes", "inlineshape", "shapes", "shape", "shaperange", "textframe", "fillformat", "lineformat", "wrapformat", "colorformat", "fields", "field", "comments", "comment", "footnotes", "footnote", "endnotes", "endnote", "contentcontrols", "contentcontrol", "contentcontrollistentries", "listformat", "listtemplates", "listtemplate", "listlevel", "tabstops", "tabstop", "dropcap", "storyranges", "contentcontrollistentry", "revisions", "documentproperties",
    "revision", "tablesofcontents", "tableofcontents", "tablesoffigures", "tableoffigures", "indexes", "index", "mailmerge", "mailmergedatasource", "mailmergedatafields", "mailmergedatafield", "mailmergefields", "chart", "charttitle", "seriescollection", "series", "shadowformat", "glowformat", "reflectionformat", "pictureformat", "softedgeformat",
    "documentproperty", "variables", "variable", "options", "window", "filedialog", "undorecord",
];

const GLOBALS: &[&str] = &[
    "application", "word", "activedocument", "documents", "selection", "thisdocument", "activewindow", "options", "statusbar", "normaltemplate", "inchestopoints", "centimeterstopoints", "millimeterstopoints", "picastopoints", "linestopoints", "pointstoinches", "pointstocentimeters", "pointstomillimeters", "pointstopicas", "pointstolines", "listgalleries", "screenupdating", "displayalerts",
];

const DOC_MEMBERS: &[&str] = &[
    "range", "content", "paragraphs", "tables", "bookmarks", "sections", "styles", "words", "characters", "sentences", "fields", "comments", "footnotes", "endnotes", "hyperlinks", "inlineshapes", "shapes", "contentcontrols", "selectcontentcontrolsbytag", "selectcontentcontrolsbytitle", "variables", "builtindocumentproperties", "name", "fullname", "path", "save", "saveas", "saveas2", "saved", "protect", "unprotect", "protectiontype", "pagesetup",
    "computestatistics", "undo", "printout", "activewindow", "application", "trackrevisions", "revisions", "undoclear", "acceptallrevisions", "rejectallrevisions", "goto", "exportasfixedformat", "listparagraphs", "storyranges", "select", "tablesofcontents", "tablesoffigures", "indexes", "mailmerge", "redo", "customdocumentproperties", "close", "repaginate",
];

impl WordHost {
    pub fn new() -> WordHost {
        let selection = Rc::new(Span { story: StoryId::Main, a: Cell::new(0), b: Cell::new(0), find: Cell::new(0) });
        let mut h = WordHost {
            doc: Document::default(),
            index: HashMap::new(),
            ready: HashSet::new(),
            version: 1,
            spans: vec![Rc::downgrade(&selection)],
            selection,
            from_end: false,
            bookmarks: Vec::new(),
            finds: vec![Finder::default()],
            copied: None,
            pieces: None,
            doc_name: "Document1".into(),
            doc_path: String::new(),
            pages: Vec::new(),
            page_count: 0,
            user: String::new(),
            track: false,
            changed: false,
            saved: true,
            screen: true,
            alerts: -1,
            status: None,
            picker: Picker::default(),
            options: HashMap::new(),
            exact: None,
            lists: 0,
            queue: Vec::new(),
            handlers: HashSet::new(),
            pending: HashMap::new(),
            live: false,
            layout: None,
            boxes: Vec::new(),
            watch_undo: false,
            shadow: None,
            undone: Default::default(),
            grouped: false,
            group_empty: false,
            merge: Default::default(),
            next_token: 1,
            wishes: Vec::new(),
        };
        h.load(Document::default());
        h
    }

    // ───────────────────────── between runs

    /// Takes the document as the user left it; ranges a module still holds stay at their places.
    pub fn load(&mut self, doc: Document) {
        self.doc = doc;
        self.index.clear();
        self.ready.clear();
        self.version += 1;
        story::complete(&mut self.doc.blocks);
        self.ready.insert(StoryId::Main);
        let marks = story::take_marks(&mut self.doc.blocks);
        self.bookmarks.clear();
        let mut chosen = None;
        for (n, a, b) in marks {
            let s = self.span(&StoryId::Main, a, b);
            if n == story::SELECTION { chosen = Some(s) } else { self.bookmarks.push((n, s)) }
        }
        if let Some(s) = chosen {
            self.selection = s;
            self.finds[0] = Finder::default();
        }
        let lens: HashMap<StoryId, usize> = self.spans.iter().filter_map(Weak::upgrade).map(|s| s.story.clone()).collect::<HashSet<_>>().into_iter().map(|id| (id.clone(), self.exists(&id).then(|| self.ix(&id).len()).unwrap_or(0))).collect();
        for s in self.spans.iter().filter_map(Weak::upgrade) {
            let n = lens.get(&s.story).copied().unwrap_or(0);
            s.set(s.a.get().min(n), s.b.get().min(n));
        }
        self.changed = false;
    }

    /// The document as the app keeps it: bookmarks back in their places, places kept for typing gone.
    pub fn document(&self) -> Document {
        self.document_with(&[])
    }
    /// The same with the selection as a bookmark, for the page to put the caret there.
    pub fn document_selected(&self) -> Document {
        let s = &self.selection;
        self.document_with(&if s.story == StoryId::Main { vec![(story::SELECTION.to_string(), s.a.get(), s.b.get())] } else { vec![] })
    }
    fn document_with(&self, more: &[(String, usize, usize)]) -> Document {
        let mut d = self.doc.clone();
        let mut marks: Vec<(String, usize, usize)> = self.bookmarks.iter().map(|(n, s)| (n.clone(), s.a.get(), s.b.get())).collect();
        marks.extend_from_slice(more);
        story::put_marks(&mut d.blocks, &marks);
        if !self.boxes.is_empty() {
            floats::settle_boxes(&mut d);
        }
        fn clean(blocks: &mut [Block]) {
            for b in blocks {
                match b {
                    Block::Paragraph(p) => p.inlines.retain(|x| !matches!(x, docscore::model::Inline::Text(r) if r.text.is_empty())),
                    Block::Table(t) => t.rows.iter_mut().flat_map(|r| r.cells.iter_mut()).for_each(|c| clean(&mut c.blocks)),
                    _ => {}
                }
            }
        }
        for list in [&mut d.blocks, &mut d.header, &mut d.footer, &mut d.first_header, &mut d.first_footer, &mut d.even_header, &mut d.even_footer] {
            clean(list);
        }
        d.footnotes.iter_mut().chain(d.endnotes.iter_mut()).for_each(|n| clean(&mut n.blocks));
        d
    }

    /// The user's selection: paragraphs by number (cells' too) and places in them.
    pub fn set_selection(&mut self, v: &Json) {
        let ix = self.ix(&StoryId::Main);
        let at = |p: &str, o: &str| {
            let i = (v.get(p).and_then(Json::as_u64).unwrap_or(0) as usize).min(ix.paras.len() - 1);
            let l = ix.para(i);
            l.start + (v.get(o).and_then(Json::as_u64).unwrap_or(0) as usize).min(l.len - 1)
        };
        let (a, b) = (at("para", "at"), at("toPara", "to"));
        self.selection = self.span(&StoryId::Main, a.min(b), a.max(b));
        self.finds[0] = Finder::default();
    }
    pub fn selection_json(&mut self) -> Json {
        if self.selection.story != StoryId::Main {
            return Json::Null;
        }
        let ix = self.ix(&StoryId::Main);
        let (a, b) = self.selection.at();
        let at = |p: usize| {
            let i = ix.paras_in(p, p).start;
            let l = ix.para(i);
            (i, p.clamp(l.start, l.end() - 1) - l.start)
        };
        // A whole paragraph ends at its own end.
        let b = if b > a && ix.text.get(b - 1).is_some_and(|c| *c == '\r') { b - 1 } else { b };
        let (x, y) = (at(a), at(b));
        json!({ "para": x.0, "at": x.1, "toPara": y.0, "to": y.1 })
    }
    /// Something that happened to the document, as the events its macros hear.
    pub fn user_events(&mut self, e: &Json) -> Vec<Event> {
        let name = match e["name"].as_str() { Some("open") => "open", Some("new") => "new", Some("beforeclose") => "close", _ => return Vec::new() };
        vec![Event { source: href(Node::Doc), prefix: "document".into(), name: name.into(), args: Vec::new(), token: None }]
    }
    pub fn end_run(&mut self) {
        self.screen = true;
        self.alerts = -1;
        self.pending.clear();
        self.queue.clear();
    }

    // ───────────────────────── stories

    fn exists(&self, id: &StoryId) -> bool {
        match id {
            StoryId::Box(k) => self.boxes.get(*k as usize).is_some_and(|s| s.a.get() < s.b.get()),
            StoryId::Foot(n) => self.doc.footnotes.iter().any(|x| *x.id == **n),
            StoryId::End(n) => self.doc.endnotes.iter().any(|x| *x.id == **n),
            StoryId::Own(i, foot, k) => {
                let pages: Vec<&docscore::model::PageSetup> = self.doc.blocks.iter().filter_map(|b| if let Block::SectionBreak { page } = b { Some(page) } else { None }).chain([&self.doc.page]).collect();
                pages.get(*i).and_then(|p| p.x.own.as_ref()).is_some_and(|o| o.get(part_name(*foot, *k)).is_some())
            }
            _ => true,
        }
    }
    fn blocks_mut(&mut self, id: &StoryId) -> &mut Vec<Block> {
        if let StoryId::Box(k) = id {
            let s = self.boxes[*k as usize].clone();
            if self.shape_mut(&s).is_some() {
                return &mut self.shape_mut(&s).expect("the shape found just now").blocks;
            }
        }
        let d = &mut self.doc;
        match id {
            StoryId::Main | StoryId::Box(_) => &mut d.blocks,
            StoryId::Header(2) => &mut d.first_header,
            StoryId::Header(3) => &mut d.even_header,
            StoryId::Header(_) => &mut d.header,
            StoryId::Footer(2) => &mut d.first_footer,
            StoryId::Footer(3) => &mut d.even_footer,
            StoryId::Footer(_) => &mut d.footer,
            StoryId::Own(i, foot, k) => {
                let many = d.blocks.iter().filter(|b| matches!(b, Block::SectionBreak { .. })).count();
                let page = if *i >= many { &mut d.page } else { d.blocks.iter_mut().filter_map(|b| if let Block::SectionBreak { page } = b { Some(page) } else { None }).nth(*i).unwrap() };
                page.x.own.get_or_insert_with(Default::default).slot(part_name(*foot, *k)).unwrap().get_or_insert_with(Vec::new)
            }
            StoryId::Foot(n) => match d.footnotes.iter().position(|x| *x.id == **n) {
                Some(i) => &mut d.footnotes[i].blocks,
                None => &mut d.blocks,
            },
            StoryId::End(n) => match d.endnotes.iter().position(|x| *x.id == **n) {
                Some(i) => &mut d.endnotes[i].blocks,
                None => &mut d.blocks,
            },
        }
    }
    fn blocks(&mut self, id: &StoryId) -> &mut Vec<Block> {
        if self.ready.insert(id.clone()) {
            story::complete(self.blocks_mut(id));
        }
        self.blocks_mut(id)
    }
    /// The story's text and places.
    fn ix(&mut self, id: &StoryId) -> Rc<Index> {
        if let Some(i) = self.index.get(id) {
            return i.clone();
        }
        let i = Rc::new(Index::new(self.blocks(id)));
        self.index.insert(id.clone(), i.clone());
        i
    }

    fn span(&mut self, story: &StoryId, a: usize, b: usize) -> S {
        let s = Rc::new(Span { story: story.clone(), a: Cell::new(a), b: Cell::new(b.max(a)), find: Cell::new(usize::MAX) });
        if self.spans.len() > 64 && self.spans.len() == self.spans.capacity() {
            self.spans.retain(|w| w.strong_count() > 0);
        }
        self.spans.push(Rc::downgrade(&s));
        s
    }
    /// All of the main text.
    fn content(&mut self) -> S {
        let n = self.ix(&StoryId::Main).len();
        self.span(&StoryId::Main, 0, n)
    }

    fn guard(&self) -> Run<()> {
        if matches!(self.doc.protection.mode.as_str(), "readOnly" | "forms" | "comments") {
            return Err(RtError::say(4605, "The document is protected.", "문서가 보호되어 있습니다."));
        }
        Ok(())
    }
    fn touch(&mut self) {
        self.changed = true;
        self.saved = false;
        self.version += 1;
        self.layout = None;
    }

    /// Moves the places after a change: stretches that went, or `n` positions that came at `at`.
    fn shift(&self, id: &StoryId, gone: &[(usize, usize)], came: Option<(usize, usize)>) {
        for s in self.spans.iter().filter_map(Weak::upgrade).filter(|s| s.story == *id) {
            let (mut a, mut b) = s.at();
            for (from, n) in gone.iter().rev() {
                let back = |p: usize| if p >= from + n { p - n } else { p.min(*from) };
                (a, b) = (back(a), back(b));
            }
            if let Some((at, n)) = came {
                let fwd = |p: usize| if p > at { p + n } else { p };
                (a, b) = (fwd(a), fwd(b));
            }
            s.set(a, b);
        }
    }

    /// Changes a story freely and finds out what moved. `near`: the change is not before this place.
    fn alter<R>(&mut self, id: &StoryId, near: usize, f: impl FnOnce(&mut WordHost) -> Run<R>) -> Run<R> {
        self.guard()?;
        let was = self.ix(id);
        let r = f(self);
        self.index.remove(id);
        let now = self.ix(id);
        let (x, y) = (&was.text, &now.text);
        let pre = x.iter().zip(y.iter()).take(near).take_while(|(a, b)| a == b).count();
        let post = x[pre..].iter().rev().zip(y[pre..].iter().rev()).take_while(|(a, b)| a == b).count();
        let (gone, came) = (x.len() - pre - post, y.len() - pre - post);
        if gone > 0 || came > 0 {
            self.shift(id, &[(pre, gone)], Some((pre, came)));
        }
        self.touch();
        r
    }

    /// Deletes a stretch (marks it deleted when changes are tracked).
    fn erase(&mut self, id: &StoryId, a: usize, b: usize) -> Run<()> {
        self.guard()?;
        if a >= b {
            return Ok(());
        }
        if self.track {
            let change = self.change();
            return self.format_text(id, a, b, &mut |m| m.del = Some(change.clone()));
        }
        let lost: Vec<String> = self.bookmarks.iter().filter(|(_, s)| *id == StoryId::Main && s.a.get() < s.b.get() && a <= s.a.get() && b >= s.b.get()).map(|(n, _)| n.clone()).collect();
        self.bookmarks.retain(|(n, _)| !lost.contains(n));
        let ix = self.ix(id);
        let k = ix.leaf(a);
        let l = ix.leaves[k].clone();
        if l.kind == LeafKind::Para && b < l.end() {
            drop(ix);
            let p = story::para_mut(self.blocks(id), &l.path).ok_or_else(|| RtError::new(51))?;
            let mut one = vec![Block::Paragraph(std::mem::take(p))];
            story::delete(&mut one, l.start, a, b, &mut Vec::new());
            if let Some(Block::Paragraph(q)) = one.pop() {
                *story::para_mut(self.blocks(id), &l.path).ok_or_else(|| RtError::new(51))? = q;
            }
            if let Some(i) = self.index.get_mut(id) {
                Rc::make_mut2(i).patch(k, a, b, &[]);
            }
            self.shift(id, &[(a, b - a)], None);
        } else {
            drop(ix);
            let mut gone = Vec::new();
            story::delete(self.blocks(id), 0, a, b, &mut gone);
            self.index.remove(id);
            self.shift(id, &gone, None);
        }
        self.touch();
        Ok(())
    }

    fn change(&self) -> Change {
        Change { author: self.user.clone(), date: iso_now(), ..Default::default() }
    }

    /// Where text can be put for a position: never after a story's or cell's last end.
    fn place(&mut self, id: &StoryId, at: usize) -> usize {
        let ix = self.ix(id);
        let at = at.min(ix.len() - 1);
        let k = ix.leaf(at);
        if ix.leaves[k].kind == LeafKind::RowEnd { ix.leaves[k].start - 1 } else { at }
    }

    /// Puts text in; gives where it went. `like`: its look (None: as what is around).
    fn put_in(&mut self, id: &StoryId, at: usize, text: &str, like: Option<Marks>) -> Run<(usize, usize)> {
        self.guard()?;
        let text: Vec<char> = text.replace("\r\n", "\r").chars().map(|c| if c == '\n' { '\r' } else { c }).filter(|c| *c != story::CELL && *c != '\0').collect();
        let at = self.place(id, at);
        if text.is_empty() {
            return Ok((at, at));
        }
        let ix = self.ix(id);
        let k = ix.leaf(at);
        let l = ix.leaves[k].clone();
        drop(ix);
        let off = at - l.start;
        let mut marks = match like {
            Some(m) => m,
            None => story::para(self.blocks(id), &l.path).map(|p| story::marks_at(&p.inlines, off)).unwrap_or_default(),
        };
        marks.del = None;
        marks.ins = self.track.then(|| self.change());
        let plain = l.kind == LeafKind::Para && !text.iter().any(|c| matches!(*c, '\r' | story::PAGE | story::COLUMN));
        let kept: Vec<char> = text.iter().copied().filter(|c| matches!(*c, '\t' | '\u{b}' | '\r' | story::PAGE | story::COLUMN | '\u{1e}' | '\u{1f}') || *c >= ' ').collect();
        let (list, i) = story::container(self.blocks(id), &l.path).ok_or_else(|| RtError::new(51))?;
        let n = story::insert(list, i, off, &kept, &marks);
        if plain {
            let shown: Vec<char> = kept.iter().map(|c| match c { '\u{1e}' => '\u{2011}', '\u{1f}' => '\u{ad}', c => *c }).collect();
            if let Some(i) = self.index.get_mut(id) {
                Rc::make_mut2(i).patch(k, at, at, &shown);
            }
        } else {
            self.index.remove(id);
        }
        self.shift(id, &[], Some((at, n)));
        self.touch();
        Ok((at, at + n))
    }

    /// Replaces a stretch by text that looks like what was there.
    fn put_text(&mut self, s: &S, text: &str) -> Run<()> {
        let (a, b) = s.at();
        let like = (b > a).then(|| self.marks_of(&s.story, a, b).into_iter().next()).flatten().map(|mut m| {
            m.del = None;
            m.ins = None;
            m
        });
        // A form field stays: filled in, or with its prompt when nothing is left.
        let mut like = like;
        let mut prompt = None;
        if let Some(c) = like.as_mut().and_then(|m| m.control.as_mut()).filter(|c| c.kind != "checkbox") {
            c.empty = text.is_empty();
            if c.empty {
                if c.prompt.is_empty() {
                    c.prompt = "□□□□".into();
                }
                prompt = Some(c.prompt.clone());
            }
        }
        let text = prompt.as_deref().unwrap_or(text);
        self.erase(&s.story, a, b)?;
        let at = if self.track { b } else { a };
        let (x, y) = self.put_in(&s.story, at, text, like)?;
        s.set(x, y);
        Ok(())
    }

    /// Puts copied blocks in; gives where they went.
    fn put_blocks(&mut self, id: &StoryId, at: usize, list: Vec<Block>, whole: bool) -> Run<(usize, usize)> {
        self.guard()?;
        let at = self.place(id, at);
        let ix = self.ix(id);
        let l = ix.leaves[ix.leaf(at)].clone();
        drop(ix);
        let (to, i) = story::container(self.blocks(id), &l.path).ok_or_else(|| RtError::new(51))?;
        let n = story::insert_blocks(to, i, at - l.start, list, whole);
        self.index.remove(id);
        self.shift(id, &[], Some((at, n)));
        self.touch();
        Ok((at, at + n))
    }

    /// The looks of the text in a stretch, one for each run.
    fn marks_of(&mut self, id: &StoryId, a: usize, b: usize) -> Vec<Marks> {
        let ix = self.ix(id);
        let mut out = Vec::new();
        let blocks = self.blocks(id);
        for i in ix.paras_in(a, b) {
            let l = ix.para(i);
            if let Some(p) = story::para(blocks, &l.path) {
                let (x, y) = (a.max(l.start) - l.start, b.min(l.end() - 1).max(l.start) - l.start);
                if x < y || a >= b || l.len == 1 {
                    story::marks_in(p, x, y, &mut out);
                }
            }
        }
        if out.is_empty() {
            out.push(Marks::default());
        }
        out
    }

    /// Changes the look of a stretch of text.
    fn format_text(&mut self, id: &StoryId, a: usize, b: usize, f: &mut dyn FnMut(&mut Marks)) -> Run<()> {
        self.guard()?;
        let ix = self.ix(id);
        let blocks = self.blocks(id);
        for i in ix.paras_in(a, b) {
            let l = ix.para(i);
            if let Some(p) = story::para_mut(blocks, &l.path) {
                let (x, y) = (a.max(l.start) - l.start, b.min(l.end() - 1).max(l.start) - l.start);
                if x < y || a >= b || l.len == 1 {
                    story::format(p, x, y, f);
                }
            }
        }
        self.changed = true;
        self.saved = false;
        Ok(())
    }

    /// Changes the paragraphs a stretch touches.
    fn format_paras(&mut self, id: &StoryId, a: usize, b: usize, f: &mut dyn FnMut(&mut Paragraph)) -> Run<()> {
        self.guard()?;
        let ix = self.ix(id);
        let blocks = self.blocks(id);
        for i in ix.paras_in(a, b) {
            if let Some(p) = story::para_mut(blocks, &ix.para(i).path) {
                f(p);
            }
        }
        self.changed = true;
        self.saved = false;
        Ok(())
    }
    /// The paragraph a place is in.
    fn para_at(&mut self, id: &StoryId, at: usize) -> Paragraph {
        let ix = self.ix(id);
        let l = ix.para(ix.paras_in(at, at).start).clone();
        story::para(self.blocks(id), &l.path).cloned().unwrap_or_default()
    }

    /// A stretch as text: ends of cells as macros see them, fields by what they show.
    fn text_of(&mut self, id: &StoryId, a: usize, b: usize) -> String {
        let ix = self.ix(id);
        let b = b.min(ix.len());
        let mut out = String::with_capacity(b.saturating_sub(a));
        for p in a..b {
            match ix.text[p] {
                story::CELL => out.push_str("\r\u{7}"),
                story::FIELD => {
                    if let Some(docscore::model::Inline::Field { field }) = self.inline_at(id, p) {
                        out.push_str(&docscore::export::field_text(&self.doc, &field));
                    }
                }
                story::DRAWING => {
                    if let Some(docscore::model::Inline::Equation { tex, .. }) = self.inline_at(id, p) {
                        out.push_str(&tex);
                    }
                }
                c => out.push(c),
            }
        }
        out
    }
    fn inline_at(&mut self, id: &StoryId, at: usize) -> Option<docscore::model::Inline> {
        let ix = self.ix(id);
        let l = ix.leaves[ix.leaf(at)].clone();
        let p = story::para(self.blocks(id), &l.path)?;
        let mut pos = l.start;
        for x in &p.inlines {
            let n = story::inline_len(x);
            if at < pos + n {
                return Some(x.clone());
            }
            pos += n;
        }
        None
    }
    fn change_inline(&mut self, id: &StoryId, at: usize, f: impl FnOnce(&mut docscore::model::Inline)) -> Run<()> {
        self.guard()?;
        let ix = self.ix(id);
        let l = ix.leaves[ix.leaf(at)].clone();
        let p = story::para_mut(self.blocks(id), &l.path).ok_or_else(|| RtError::new(424))?;
        let mut pos = l.start;
        for x in &mut p.inlines {
            let n = story::inline_len(x);
            if at < pos + n {
                f(x);
                break;
            }
            pos += n;
        }
        self.changed = true;
        self.saved = false;
        Ok(())
    }
    /// Puts one thing (a picture, note, field) at a place.
    fn put_inline(&mut self, id: &StoryId, at: usize, x: docscore::model::Inline) -> Run<(usize, usize)> {
        let p = Paragraph { inlines: vec![x], ..Default::default() };
        self.put_blocks(id, at, vec![Block::Paragraph(p)], false)
    }

    // ───────────────────────── calls

    /// An object used as a value gives its default member.
    fn plain(&mut self, v: Value) -> Run<Value> {
        match v {
            Value::Object(Some(Obj::Host(h))) => match self.member(&node::<Node>(&h)?, "", Args::default())? {
                Outcome::Done(v) if !v.is_object() => Ok(v),
                _ => Err(RtError::new(438)),
            },
            Value::Object(Some(o)) => o.builtin_call("", Args::default()),
            Value::Object(None) => Err(RtError::new(91)),
            v => Ok(v),
        }
    }
    fn ask(&mut self, question: Json, then: Pending) -> Run<Outcome> {
        let t = self.next_token;
        self.next_token += 1;
        self.pending.insert(t, then);
        Ok(Outcome::Ask(question, t))
    }
    /// The range an argument means (a range, selection, paragraph, cell, table…).
    fn span_arg(&mut self, v: Value) -> Run<S> {
        match v {
            Value::Object(Some(Obj::Host(h))) => match node::<Node>(&h)? {
                Node::Range(s) | Node::Para(s) | Node::Table(s) => Ok(s),
                Node::Selection => Ok(self.selection.clone()),
                n => match self.member(&n, "range", Args::default())? {
                    Outcome::Done(v) => self.span_arg(v),
                    _ => Err(RtError::new(13)),
                },
            },
            Value::Object(None) => Err(RtError::new(91)),
            _ => Err(RtError::new(13)),
        }
    }

    fn member(&mut self, n: &Node, name: &str, a: Args) -> Run<Outcome> {
        match (n, name) {
            (Node::App, _) => return self.app_call(name, a),
            (_, "application") => return give(Node::App),
            (Node::Doc, "parent") => return give(Node::App),
            (_, "document" | "parent") if !matches!(n, Node::Doc) => return give(Node::Doc),
            _ => {}
        }
        match n {
            Node::App | Node::Docs | Node::Doc | Node::Options | Node::Window | Node::Props | Node::Prop(_) | Node::Vars | Node::Var(_) | Node::OwnProps | Node::OwnProp(_) | Node::Dialog(_) | Node::DialogItems | Node::Undo => self.doc_call(n, name, a),
            Node::Revisions(_) | Node::Revision(..) => self.revisions_call(n, name, a),
            Node::Tocs(_) | Node::Toc(..) => self.toc_call(n, name, a),
            Node::Merge | Node::MergeSource | Node::MergeData | Node::MergeField(_) | Node::MergeFields => self.merge_call(n, name, a),
            Node::Chart(_) | Node::ChartTitle(_) | Node::SeriesAll(_) | Node::Series(..) => self.chart_call(n, name, a),
            Node::Range(s) => self.range_call(s, false, name, a),
            Node::Selection => {
                let s = self.selection.clone();
                self.select_call(&s, name, a)
            }
            Node::Paras(_) | Node::Para(_) | Node::Units(..) => self.units_call(n, name, a),
            Node::Find(..) | Node::Replacement(_) => self.find_call(n, name, a),
            Node::Font(_) | Node::ParaFormat(_) | Node::Styles | Node::Style(_) | Node::Tabs(_) | Node::Tab(..) | Node::DropCap(_) | Node::ListFormat(_) | Node::ListTemplates(_) | Node::ListTemplate(..) | Node::ListLevel(..) => self.look_call(n, name, a),
            Node::Tables(_) | Node::Table(_) | Node::Rows(_) | Node::Row(..) | Node::Cols(_) | Node::Col(..) | Node::Cells(..) | Node::Cell(..) | Node::Borders(_) | Node::Border(..) | Node::Shading(_) => self.table_call(n, name, a),
            _ => self.part_call(n, name, a),
        }
    }

    fn set_member(&mut self, n: &Node, name: &str, a: Args, v: Value) -> Run<()> {
        // (Looks and sizes move the lines.)
        self.layout = None;
        match n {
            Node::App | Node::Docs | Node::Doc | Node::Options | Node::Window | Node::Props | Node::Prop(_) | Node::Vars | Node::Var(_) | Node::OwnProps | Node::OwnProp(_) | Node::Dialog(_) | Node::DialogItems | Node::Undo => self.doc_put(n, name, a, v),
            Node::Toc(s, _) => self.toc_put(s, name, v),
            Node::Merge | Node::MergeSource => self.merge_put(n, name, v),
            Node::Chart(_) | Node::ChartTitle(_) | Node::Series(..) => self.chart_put(n, name, v),
            Node::Range(s) => self.range_put(s, name, v),
            Node::Selection => {
                let s = self.selection.clone();
                self.range_put(&s, name, v)
            }
            Node::Paras(_) | Node::Para(_) | Node::Units(..) => self.units_put(n, name, v),
            Node::Find(..) | Node::Replacement(_) => self.find_put(n, name, v),
            Node::Font(_) | Node::ParaFormat(_) | Node::Styles | Node::Style(_) | Node::Tabs(_) | Node::Tab(..) | Node::DropCap(_) | Node::ListFormat(_) | Node::ListTemplates(_) | Node::ListTemplate(..) | Node::ListLevel(..) => self.look_put(n, name, v),
            Node::Tables(_) | Node::Table(_) | Node::Rows(_) | Node::Row(..) | Node::Cols(_) | Node::Col(..) | Node::Cells(..) | Node::Cell(..) | Node::Borders(_) | Node::Border(..) | Node::Shading(_) => self.table_put(n, name, v),
            _ => self.part_put(n, name, v),
        }
    }
}

/// `Rc::make_mut` for an index: it is copied only when someone still reads it.
trait MakeMut {
    fn make_mut2(this: &mut Self) -> &mut Index;
}
impl MakeMut for Rc<Index> {
    fn make_mut2(this: &mut Self) -> &mut Index {
        if Rc::get_mut(this).is_none() {
            *this = Rc::new(Index { leaves: this.leaves.clone(), paras: this.paras.clone(), text: this.text.clone() });
        }
        Rc::get_mut(this).expect("the only one")
    }
}

impl Default for WordHost {
    fn default() -> Self {
        WordHost::new()
    }
}

/// Now, as documents keep it.
pub fn iso_now() -> String {
    vba::run::format::format(&Value::Date(vba::run::clock()), "yyyy-mm-ddThh:nn:ss", "en", 1, 1).unwrap_or_default().replace('t', "T")
}

/// The item a collection's index names.
fn item_at(v: &Value, count: usize) -> Run<usize> {
    let i = v.to_i32()?;
    if i < 1 || i as usize > count {
        return Err(no_item());
    }
    Ok(i as usize - 1)
}
pub fn no_item() -> RtError {
    RtError::say(5941, "The requested member of the collection does not exist.", "컬렉션에 요청한 구성원이 없습니다.")
}

// ───────────────────────── the interpreter's side

impl Host for WordHost {
    fn constant(&self, name: &str) -> Option<Value> {
        consts::get(name).map(Value::Long)
    }
    fn global(&self, name: &str) -> bool {
        GLOBALS.contains(&name)
    }
    fn me_member(&self, _module: &str, kind: ModuleKind, name: &str) -> bool {
        kind == ModuleKind::Document && DOC_MEMBERS.contains(&name)
    }
    fn is_type(&self, name: &str) -> bool {
        TYPES.contains(&name.strip_prefix("word.").unwrap_or(name))
    }
    fn document(&mut self, _module: &str, kind: ModuleKind) -> Option<HostRef> {
        (kind == ModuleKind::Document).then(|| href(Node::Doc))
    }
    fn call_global(&mut self, name: &str, args: Args, _access: Access) -> Run<Outcome> {
        self.outer_call(Node::App, name, args)
    }
    fn put_global(&mut self, name: &str, args: Args, value: Value, _set: bool) -> Run<()> {
        match name {
            "selection" | "activedocument" | "thisdocument" => match self.app_call(name, args)? {
                Outcome::Done(Value::Object(Some(Obj::Host(h)))) => self.set_member(&node::<Node>(&h)?, "", Args::default(), value),
                _ => Err(RtError::new(450)),
            },
            _ => self.doc_put(&Node::App, name, args, value),
        }
    }
    fn call(&mut self, obj: &HostRef, name: &str, args: Args, _access: Access) -> Run<Outcome> {
        self.outer_call(node::<Node>(obj)?, name, args)
    }
    fn takes_object(&self, _obj: &HostRef, name: &str) -> bool {
        matches!(name, "style" | "font" | "paragraphformat" | "formattedtext" | "textframe" | "range")
    }
    fn put(&mut self, obj: &HostRef, name: &str, args: Args, value: Value, _set: bool) -> Run<()> {
        let n = node::<Node>(obj)?;
        if self.watch_undo {
            return self.kept(|h| h.set_member(&n, name, args, value));
        }
        self.set_member(&n, name, args, value)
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
        n.type_name().eq_ignore_ascii_case(ty.strip_prefix("word.").unwrap_or(ty)) || matches!((&n, ty), (Node::Shape(_, 0), "shaperange"))
    }
    fn create(&mut self, class: &str) -> Option<Value> {
        class.ends_with("word.application").then(|| wrap(Node::App))
    }
    fn answer(&mut self, token: u64, answer: Json) -> Run<Outcome> {
        match self.pending.remove(&token) {
            Some(Pending::Dialog) => long(self.picker.answer(&answer)),
            Some(Pending::Again(n, name, args)) => {
                self.take_layout(&answer);
                self.outer_call(n, &name, args)
            }
            Some(Pending::Place(kind)) => match answer[["x", "y", "left", "top"][(kind - 5) as usize]].as_f64() {
                Some(v) => double((v * 100.0).round() / 100.0),
                None => long(-1),
            },
            Some(Pending::File(s, sel, part)) => self.kept(|h| h.take_file(&s, sel, &part, &answer)),
            Some(Pending::Picture(c)) => self.kept(|h| h.take_picture(c, &answer)),
            Some(Pending::Object(c, icon)) => self.kept(|h| h.take_object(c, icon, &answer)),
            Some(Pending::MergeData(sql)) => self.kept(|h| h.take_merge_data(&sql, &answer)),
            _ => nothing(),
        }
    }
    fn finished(&mut self, _token: u64, result: Value, _params: Vec<Value>) -> Run<Outcome> {
        done(result)
    }
    fn events(&mut self) -> Vec<Event> {
        std::mem::take(&mut self.queue)
    }
}
