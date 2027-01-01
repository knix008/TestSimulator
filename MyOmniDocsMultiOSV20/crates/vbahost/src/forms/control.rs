//! A form and its controls: their kinds, properties, lists, and how the page gets them.

use crate::obj::hex_color;
use serde_json::{json, Map, Value as Json};
use std::collections::HashMap;
use vba::run::value::Value;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Form,
    Label,
    TextBox,
    CommandButton,
    ListBox,
    ComboBox,
    CheckBox,
    OptionButton,
    ToggleButton,
    Frame,
    MultiPage,
    Page,
    TabStrip,
    ScrollBar,
    SpinButton,
    Image,
    Unknown,
}

pub const KINDS: &[(Kind, &str)] = &[
    (Kind::Form, "UserForm"), (Kind::Label, "Label"), (Kind::TextBox, "TextBox"), (Kind::CommandButton, "CommandButton"), (Kind::ListBox, "ListBox"), (Kind::ComboBox, "ComboBox"), (Kind::CheckBox, "CheckBox"), (Kind::OptionButton, "OptionButton"), (Kind::ToggleButton, "ToggleButton"),
    (Kind::Frame, "Frame"), (Kind::MultiPage, "MultiPage"), (Kind::Page, "Page"), (Kind::TabStrip, "TabStrip"), (Kind::ScrollBar, "ScrollBar"), (Kind::SpinButton, "SpinButton"), (Kind::Image, "Image"), (Kind::Unknown, "Control"),
];

impl Kind {
    /// How large a new one is.
    pub fn size(self) -> (f32, f32) {
        match self {
            Kind::CommandButton | Kind::Label | Kind::TextBox | Kind::ComboBox | Kind::ToggleButton => (72.0, 18.0),
            Kind::CheckBox | Kind::OptionButton => (108.0, 18.0),
            Kind::ScrollBar => (12.75, 63.75),
            Kind::SpinButton => (12.75, 25.5),
            Kind::MultiPage | Kind::Frame | Kind::TabStrip => (216.0, 144.0),
            Kind::Form => (240.0, 180.0),
            _ => (72.0, 72.0),
        }
    }
    pub fn title(self) -> &'static str {
        KINDS.iter().find(|k| k.0 == self).map_or("Control", |k| k.1)
    }
}

#[derive(Clone, PartialEq, Debug)]
pub struct Font {
    pub name: String,
    pub size: f64,
    pub bold: bool,
    pub italic: bool,
    pub underline: bool,
    pub strike: bool,
}

impl Default for Font {
    fn default() -> Font {
        Font { name: "Tahoma".into(), size: 8.25, bold: false, italic: false, underline: false, strike: false }
    }
}

#[derive(Clone)]
pub struct Control {
    pub id: u32,
    pub name: String,
    pub kind: Kind,
    /// The control (or form: 0) it lies in.
    pub parent: Option<u32>,
    props: HashMap<&'static str, Value>,
    pub font: Font,
    pub picture: Option<String>,
    /// A list's rows, and which of them are selected.
    pub rows: Vec<Vec<Value>>,
    pub picked: Vec<bool>,
    /// A tab strip's tabs: name, caption.
    pub tabs: Vec<(String, String)>,
    /// What the file had for it beside the properties.
    pub raw: Option<std::rc::Rc<super::design::Raw>>,
}

/// Every property a control can have, with the kinds that have it (none named: all).
pub const PROPS: &[(&str, &[Kind])] = &[
    ("left", &[]), ("top", &[]), ("width", &[]), ("height", &[]), ("visible", &[]), ("enabled", &[]), ("tag", &[]), ("tabindex", &[]), ("tabstop", &[]), ("controltiptext", &[]), ("helpcontextid", &[]), ("backcolor", &[]), ("forecolor", &[]), ("mousepointer", &[]),
    ("caption", &[Kind::Form, Kind::Label, Kind::CommandButton, Kind::CheckBox, Kind::OptionButton, Kind::ToggleButton, Kind::Frame, Kind::Page]),
    ("accelerator", &[Kind::Label, Kind::CommandButton, Kind::CheckBox, Kind::OptionButton, Kind::ToggleButton, Kind::Page]),
    ("default", &[Kind::CommandButton]), ("cancel", &[Kind::CommandButton]), ("takefocusonclick", &[Kind::CommandButton]),
    ("value", &[Kind::TextBox, Kind::CommandButton, Kind::ListBox, Kind::ComboBox, Kind::CheckBox, Kind::OptionButton, Kind::ToggleButton, Kind::MultiPage, Kind::TabStrip, Kind::ScrollBar, Kind::SpinButton]),
    ("text", &[Kind::TextBox, Kind::ListBox, Kind::ComboBox]),
    ("locked", &[Kind::TextBox, Kind::CommandButton, Kind::ListBox, Kind::ComboBox, Kind::CheckBox, Kind::OptionButton, Kind::ToggleButton]),
    ("maxlength", &[Kind::TextBox, Kind::ComboBox]), ("passwordchar", &[Kind::TextBox]), ("multiline", &[Kind::TextBox]), ("enterkeybehavior", &[Kind::TextBox]), ("tabkeybehavior", &[Kind::TextBox]), ("enterfieldbehavior", &[Kind::TextBox, Kind::ComboBox]), ("hideselection", &[Kind::TextBox, Kind::ComboBox]), ("autotab", &[Kind::TextBox, Kind::ComboBox]), ("selectionmargin", &[Kind::TextBox, Kind::ComboBox]), ("autowordselect", &[Kind::TextBox, Kind::ComboBox]), ("dragbehavior", &[Kind::TextBox, Kind::ComboBox]), ("integralheight", &[Kind::TextBox, Kind::ListBox]), ("imemode", &[Kind::TextBox, Kind::ListBox, Kind::ComboBox]),
    ("selstart", &[Kind::TextBox, Kind::ComboBox]), ("sellength", &[Kind::TextBox, Kind::ComboBox]),
    ("textalign", &[Kind::Label, Kind::TextBox, Kind::ListBox, Kind::ComboBox, Kind::CheckBox, Kind::OptionButton, Kind::ToggleButton]),
    ("wordwrap", &[Kind::Label, Kind::TextBox, Kind::CommandButton, Kind::CheckBox, Kind::OptionButton, Kind::ToggleButton]),
    ("autosize", &[Kind::Label, Kind::TextBox, Kind::CommandButton, Kind::CheckBox, Kind::OptionButton, Kind::ToggleButton, Kind::ComboBox, Kind::Image]),
    ("backstyle", &[Kind::Label, Kind::TextBox, Kind::CommandButton, Kind::CheckBox, Kind::OptionButton, Kind::ToggleButton, Kind::ComboBox, Kind::Image]),
    ("borderstyle", &[Kind::Form, Kind::Label, Kind::TextBox, Kind::ListBox, Kind::ComboBox, Kind::Frame, Kind::Image]),
    ("bordercolor", &[Kind::Form, Kind::Label, Kind::TextBox, Kind::ListBox, Kind::ComboBox, Kind::Frame, Kind::Image]),
    ("specialeffect", &[Kind::Form, Kind::Label, Kind::TextBox, Kind::ListBox, Kind::ComboBox, Kind::CheckBox, Kind::OptionButton, Kind::ToggleButton, Kind::Frame, Kind::Image]),
    ("scrollbars", &[Kind::Form, Kind::TextBox, Kind::Frame, Kind::Page]), ("cycle", &[Kind::Form, Kind::Frame, Kind::Page]), ("zoom", &[Kind::Form, Kind::Frame, Kind::Page]), ("startupposition", &[Kind::Form]), ("showmodal", &[Kind::Form]),
    ("pictureposition", &[Kind::Label, Kind::CommandButton, Kind::CheckBox, Kind::OptionButton, Kind::ToggleButton]),
    ("picturesizemode", &[Kind::Form, Kind::Frame, Kind::Image, Kind::Page]), ("picturealignment", &[Kind::Form, Kind::Frame, Kind::Image, Kind::Page]), ("picturetiling", &[Kind::Form, Kind::Frame, Kind::Image, Kind::Page]),
    ("listindex", &[Kind::ListBox, Kind::ComboBox]), ("columncount", &[Kind::ListBox, Kind::ComboBox]), ("columnwidths", &[Kind::ListBox, Kind::ComboBox]), ("columnheads", &[Kind::ListBox, Kind::ComboBox]), ("boundcolumn", &[Kind::ListBox, Kind::ComboBox]), ("textcolumn", &[Kind::ListBox, Kind::ComboBox]), ("multiselect", &[Kind::ListBox]), ("liststyle", &[Kind::ListBox, Kind::ComboBox]), ("listrows", &[Kind::ComboBox]), ("listwidth", &[Kind::ComboBox]),
    ("style", &[Kind::ComboBox, Kind::MultiPage, Kind::TabStrip]), ("matchentry", &[Kind::ListBox, Kind::ComboBox]), ("matchrequired", &[Kind::ComboBox]), ("topindex", &[Kind::ListBox, Kind::ComboBox]), ("showdropbuttonwhen", &[Kind::ComboBox]), ("dropbuttonstyle", &[Kind::ComboBox]), ("rowsource", &[Kind::ListBox, Kind::ComboBox]),
    ("controlsource", &[Kind::TextBox, Kind::ListBox, Kind::ComboBox, Kind::CheckBox, Kind::OptionButton, Kind::ToggleButton, Kind::ScrollBar, Kind::SpinButton]),
    ("groupname", &[Kind::OptionButton]), ("triplestate", &[Kind::CheckBox, Kind::OptionButton, Kind::ToggleButton]), ("alignment", &[Kind::CheckBox, Kind::OptionButton]),
    ("min", &[Kind::ScrollBar, Kind::SpinButton]), ("max", &[Kind::ScrollBar, Kind::SpinButton]), ("smallchange", &[Kind::ScrollBar, Kind::SpinButton]), ("largechange", &[Kind::ScrollBar]), ("orientation", &[Kind::ScrollBar, Kind::SpinButton]), ("delay", &[Kind::ScrollBar, Kind::SpinButton]), ("proportionalthumb", &[Kind::ScrollBar]),
    ("scrollwidth", &[Kind::Form, Kind::Frame, Kind::Page]), ("scrollheight", &[Kind::Form, Kind::Frame, Kind::Page]), ("scrollleft", &[Kind::Form, Kind::Frame, Kind::Page]), ("scrolltop", &[Kind::Form, Kind::Frame, Kind::Page]), ("keepscrollbarsvisible", &[Kind::Form, Kind::Frame, Kind::Page]),
    ("taborientation", &[Kind::MultiPage, Kind::TabStrip]), ("multirow", &[Kind::MultiPage, Kind::TabStrip]), ("index", &[Kind::Page]),
];

/// The property's own name when a kind of control has it.
pub fn prop(kind: Kind, name: &str) -> Option<&'static str> {
    PROPS.iter().find(|(n, k)| *n == name && (k.is_empty() || k.contains(&kind))).map(|p| p.0)
}

impl Control {
    pub fn new(id: u32, name: &str, kind: Kind, parent: Option<u32>) -> Control {
        Control { id, name: name.into(), kind, parent, props: HashMap::new(), font: Font::default(), picture: None, rows: Vec::new(), picked: Vec::new(), tabs: Vec::new(), raw: None }
    }
    pub fn set(&mut self, name: &'static str, v: Value) {
        self.props.insert(name, v);
    }
    /// Whether a property was set, and which ones were.
    pub fn has(&self, name: &str) -> bool {
        self.props.contains_key(name)
    }
    pub fn set_names(&self) -> impl Iterator<Item = &'static str> + '_ {
        self.props.keys().copied()
    }
    /// A property's value: the one set, or what a new control has.
    pub fn get(&self, name: &str) -> Value {
        if let Some(v) = self.props.get(name) {
            return v.clone();
        }
        let field = matches!(self.kind, Kind::TextBox | Kind::ListBox | Kind::ComboBox);
        match name {
            "visible" | "enabled" | "tabstop" | "selectionmargin" | "autowordselect" | "wordwrap" | "takefocusonclick" | "hideselection" | "showmodal" | "integralheight" => Value::Bool(true),
            "locked" | "default" | "cancel" | "multiline" | "enterkeybehavior" | "tabkeybehavior" | "autosize" | "columnheads" | "matchrequired" | "picturetiling" | "autotab" | "triplestate" | "multirow" | "proportionalthumb" => Value::Bool(false),
            "left" | "top" | "width" | "height" | "scrollwidth" | "scrollheight" | "scrollleft" | "scrolltop" => Value::Single(0.0),
            "backcolor" => Value::Long(if field { 0x8000_0005u32 } else { 0x8000_000F } as i32),
            "forecolor" => Value::Long(if field { 0x8000_0008u32 } else { 0x8000_0012 } as i32),
            "bordercolor" => Value::Long(0x8000_0006u32 as i32),
            "backstyle" | "textalign" | "columncount" | "boundcolumn" | "smallchange" | "largechange" | "startupposition" | "alignment" => Value::Long(1),
            "max" => Value::Long(if self.kind == Kind::SpinButton { 100 } else { 32767 }),
            "textcolumn" | "listindex" | "orientation" => Value::Long(-1),
            "listrows" => Value::Long(8),
            "delay" => Value::Long(50),
            "zoom" => Value::Long(100),
            "specialeffect" => Value::Long(match self.kind { Kind::TextBox | Kind::ListBox | Kind::ComboBox | Kind::CheckBox | Kind::OptionButton | Kind::ToggleButton => 2, Kind::Frame => 3, _ => 0 }),
            "borderstyle" => Value::Long(i32::from(self.kind == Kind::Image)),
            "value" => match self.kind {
                Kind::CheckBox | Kind::OptionButton | Kind::ToggleButton | Kind::CommandButton => Value::Bool(false),
                Kind::ScrollBar | Kind::SpinButton | Kind::MultiPage | Kind::TabStrip => Value::Long(0),
                Kind::ListBox => Value::Null,
                _ => Value::str(""),
            },
            "caption" | "text" | "tag" | "controltiptext" | "accelerator" | "passwordchar" | "columnwidths" | "rowsource" | "controlsource" | "groupname" | "listwidth" => Value::str(""),
            _ => Value::Long(0),
        }
    }
    pub fn number(&self, name: &str) -> i64 {
        self.get(name).to_f64().unwrap_or(0.0) as i64
    }
    pub fn on(&self, name: &str) -> bool {
        self.get(name).to_bool().unwrap_or(false)
    }
    pub fn words(&self, name: &str) -> String {
        self.get(name).to_text().map(|t| t.to_string()).unwrap_or_default()
    }
    pub fn is_list(&self) -> bool {
        matches!(self.kind, Kind::ListBox | Kind::ComboBox)
    }
    /// The chosen row of a list.
    pub fn at(&self) -> Option<usize> {
        usize::try_from(self.number("listindex")).ok().filter(|i| *i < self.rows.len())
    }
    pub fn cell(&self, row: usize, col: usize) -> Value {
        self.rows.get(row).and_then(|r| r.get(col)).cloned().unwrap_or(Value::Null)
    }
    /// What a row stands for: its bound column (0: its number).
    pub fn bound(&self, row: usize) -> Value {
        match self.number("boundcolumn") { 0 => Value::Long(row as i32), c => self.cell(row, c as usize - 1) }
    }
    /// The text a row shows: the first column that is wide enough to see.
    pub fn shown(&self, row: usize) -> String {
        let c = match self.number("textcolumn") {
            c if c > 0 => c as usize - 1,
            _ => self.words("columnwidths").split(';').position(|w| w.trim().trim_end_matches("pt").trim().parse::<f64>().map_or(true, |w| w > 0.0)).unwrap_or(0),
        };
        match self.cell(row, c) { Value::Null | Value::Empty => String::new(), v => v.to_text().map(|t| t.to_string()).unwrap_or_default() }
    }
    pub fn choose(&mut self, at: Option<usize>) {
        self.set("listindex", Value::Long(at.map_or(-1, |i| i as i32)));
        if self.kind == Kind::ComboBox {
            let t = at.map_or(String::new(), |i| self.shown(i));
            self.set("text", Value::str(&t));
        } else if self.number("multiselect") == 0 {
            self.picked = (0..self.rows.len()).map(|i| Some(i) == at).collect();
        }
    }
    pub fn value(&self) -> Value {
        match self.kind {
            Kind::ListBox if self.number("multiselect") != 0 => Value::Null,
            Kind::ListBox => self.at().map_or(Value::Null, |i| self.bound(i)),
            Kind::ComboBox => match self.at() { Some(i) => self.bound(i), None => self.get("text") },
            _ => self.get("value"),
        }
    }
    /// The control as the page draws it: what differs from a new one, and what it always reads.
    pub fn spec(&self) -> Json {
        let mut m = Map::new();
        m.insert("id".into(), json!(self.id));
        m.insert("name".into(), json!(self.name));
        m.insert("kind".into(), json!(self.kind.title()));
        m.insert("parent".into(), json!(self.parent));
        for (name, kinds) in PROPS {
            if !(kinds.is_empty() || kinds.contains(&self.kind)) || *name == "value" {
                continue;
            }
            let always = matches!(*name, "left" | "top" | "width" | "height" | "listindex" | "text" | "caption" | "min" | "max" | "smallchange" | "largechange" | "columncount" | "specialeffect" | "borderstyle" | "backstyle" | "alignment" | "wordwrap" | "visible" | "enabled" | "tabstop");
            if always || self.props.contains_key(name) {
                m.insert((*name).into(), plain(&self.get(name)));
            }
        }
        for c in ["backcolor", "forecolor", "bordercolor"] {
            if prop(self.kind, c).is_some() {
                m.insert(c.into(), json!(hex_color(self.number(c) as u32 as i64)));
            }
        }
        m.insert("value".into(), plain(&self.value()));
        m.insert("font".into(), json!({ "name": self.font.name, "size": self.font.size, "bold": self.font.bold, "italic": self.font.italic, "underline": self.font.underline, "strike": self.font.strike }));
        if let Some(p) = &self.picture {
            m.insert("picture".into(), json!(p));
        }
        if self.is_list() {
            m.insert("rows".into(), Json::Array(self.rows.iter().map(|r| Json::Array(r.iter().map(plain).collect())).collect()));
            m.insert("shown".into(), Json::Array((0..self.rows.len()).map(|i| json!(self.shown(i))).collect()));
            m.insert("picked".into(), json!(self.picked));
        }
        if self.kind == Kind::TabStrip {
            m.insert("tabs".into(), json!(self.tabs.iter().map(|t| &t.1).collect::<Vec<_>>()));
        }
        Json::Object(m)
    }
}

pub fn plain(v: &Value) -> Json {
    match v {
        Value::Null | Value::Empty => Json::Null,
        Value::Bool(b) => json!(b),
        Value::Str(s) => json!(&**s),
        Value::Date(_) => json!(v.to_text().map(|t| t.to_string()).unwrap_or_default()),
        v => v.to_f64().map_or(Json::Null, |n| json!(n)),
    }
}

/// A form: its design, or one that is in use.
#[derive(Clone)]
pub struct Form {
    pub name: String,
    /// The form itself is the first.
    pub controls: Vec<Control>,
    pub shown: bool,
    pub modal: bool,
    pub loaded: bool,
    pub focus: Option<u32>,
    /// Counts the changes, so the page draws again only what is new.
    pub version: u64,
    /// What the user did that the macro has not heard of yet.
    pub queue: Vec<Json>,
    /// A handler runs for something done on a form beside the document.
    pub busy: bool,
    /// What the page is to do on its controls: [{n, control, do, …}], each once.
    pub deeds: Vec<Json>,
}

impl Form {
    pub fn new(name: &str) -> Form {
        let mut f = Control::new(0, name, Kind::Form, None);
        f.set("caption", Value::str(name));
        f.set("width", Value::Single(240.0));
        f.set("height", Value::Single(180.0));
        Form { name: name.into(), controls: vec![f], shown: false, modal: true, loaded: true, focus: None, version: 0, queue: Vec::new(), busy: false, deeds: Vec::new() }
    }
    pub fn control(&self, id: u32) -> Option<&Control> {
        self.controls.iter().find(|c| c.id == id)
    }
    pub fn control_mut(&mut self, id: u32) -> Option<&mut Control> {
        self.controls.iter_mut().find(|c| c.id == id)
    }
    pub fn next_id(&self) -> u32 {
        self.controls.iter().map(|c| c.id).max().unwrap_or(0) + 1
    }
    pub fn named(&self, name: &str) -> Option<&Control> {
        let name = name.to_lowercase();
        self.controls[1..].iter().find(|c| c.name.to_lowercase() == name)
    }
    /// What lies in a control (0: on the whole form).
    pub fn inside(&self, id: u32) -> Vec<u32> {
        let mut out: Vec<u32> = Vec::new();
        for c in &self.controls[1..] {
            if id == 0 || c.parent == Some(id) || c.parent.is_some_and(|p| out.contains(&p)) {
                out.push(c.id);
            }
        }
        out
    }
}
