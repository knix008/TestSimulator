//! User forms: their controls as objects, shown by the app as a dialog of its own. `FormHost` puts
//! them in front of an app's objects: names and objects it does not know go on to the app.
//!
//! A shown form waits as a question (`{"kind":"form","id":…}`); the page draws what `visible` gives
//! and answers with what the user did: `{state:{control:{…}}, events:[{control,event,args}], close}`.

pub mod control;
pub mod design;
pub mod draft;
pub mod write;

use crate::obj::{boolean, done, give, href, long, node, nothing, not_here, text, wrap, ArgsX, Kind as Object};
use control::{plain, prop, KINDS};
pub use control::{Control, Font, Form, Kind};
use serde_json::{json, Value as Json};
use std::collections::{HashMap, HashSet};
use std::rc::Rc;
use vba::project::ModuleKind;
use vba::run::error::{RtError, Run};
use vba::run::objects::{HostRef, Obj};
use vba::run::value::{Array, Value};
use vba::run::vm::{Access, Args, Event, Host, Outcome};

/// What macros hold of a form.
#[derive(Clone, PartialEq, Debug)]
enum Node {
    /// Form number, control (0: the form).
    Control(u32, u32, Kind),
    Controls(u32, u32),
    Pages(u32, u32),
    Tabs(u32, u32),
    Tab(u32, u32, usize),
    Font(u32, u32),
    /// A value an event gives and takes back (Cancel, KeyCode).
    Cell(u32),
    Forms,
    /// A picture read from a file.
    Picture(u32),
    /// The text a macro holds for the clipboard.
    Clip(u32),
}

impl Object for Node {
    fn type_name(&self) -> String {
        match self {
            Node::Control(_, _, k) => k.title(),
            Node::Controls(..) => "Controls",
            Node::Pages(..) => "Pages",
            Node::Tabs(..) => "Tabs",
            Node::Tab(..) => "Tab",
            Node::Font(..) => "Font",
            Node::Cell(_) => "ReturnBoolean",
            Node::Forms => "UserForms",
            Node::Picture(_) => "StdPicture",
            Node::Clip(_) => "DataObject",
        }
        .into()
    }
}

enum Pending {
    /// The form waits for the user.
    Form(u32),
    /// An event's handlers run: the form, the control, the event, its Cancel or key, what came with it.
    Event(u32, u32, String, Option<u32>, Json),
    /// The handler of the closing runs: by the user, or by the code's Unload.
    Close(u32),
    Unload(u32),
    /// A picture or the clipboard's text is on its way.
    Picture,
    Clip,
    Nothing,
}

/// Questions of forms are numbered from here, those of the app below.
const FIRST_TOKEN: u64 = 1 << 40;
const TYPES: &[&str] = &["userform", "control", "controls", "returnboolean", "returninteger", "returnstring", "returneffect", "returnsingle", "pages", "page", "tabs", "tab", "newfont", "stdfont", "stdpicture", "ipicturedisp", "ifontdisp", "dataobject"];
/// What the frame and title of a form add to its inside.
const FRAME: (f64, f64) = (4.5, 22.5);

/// Forms in front of the objects of an app.
pub struct FormHost<H: Host> {
    pub app: H,
    designs: HashMap<String, Result<Form, String>>,
    forms: HashMap<u32, Form>,
    next_form: u32,
    cells: HashMap<u32, Value>,
    pending: HashMap<u64, Pending>,
    next: u64,
    queue: Vec<Event>,
    closed: Vec<HostRef>,
    /// Pictures from files, and the text of DataObjects.
    pictures: Vec<String>,
    clips: Vec<Option<String>>,
    /// The DataObject that waits for the clipboard.
    clip: usize,
    version: u64,
    /// The handlers the project has, in small letters (`button1_click`), so the page tells only what is heard.
    pub handlers: HashSet<String>,
}

fn gone() -> RtError {
    RtError::new(91)
}
fn out_of_range() -> RtError {
    RtError::new(9)
}

impl<H: Host> FormHost<H> {
    pub fn new(app: H) -> FormHost<H> {
        FormHost { app, designs: HashMap::new(), forms: HashMap::new(), next_form: 1, cells: HashMap::new(), pending: HashMap::new(), next: FIRST_TOKEN, queue: Vec::new(), closed: Vec::new(), pictures: Vec::new(), clips: Vec::new(), clip: 0, version: 0, handlers: HashSet::new() }
    }
    /// The form modules of a project with their designs (or why one could not be read).
    pub fn set_designs(&mut self, list: Vec<(String, Result<Form, String>)>) {
        self.designs = list.into_iter().map(|(n, f)| (n.to_lowercase(), f)).collect();
    }
    /// Ends all forms (the run was stopped).
    pub fn close_all(&mut self) {
        self.pending.clear();
        self.queue.clear();
        self.cells.clear();
        for (id, f) in &mut self.forms {
            if f.shown {
                f.shown = false;
                self.closed.push(href(Node::Control(*id, 0, Kind::Form)));
            }
        }
    }
    /// Whether a form is on the screen.
    pub fn any_shown(&self) -> bool {
        self.forms.values().any(|f| f.shown)
    }
    /// The forms on the screen: [{id, version, modal, name, focus, handlers, controls}].
    pub fn visible(&self) -> Json {
        let mut list: Vec<(&u32, &Form)> = self.forms.iter().filter(|(_, f)| f.shown).collect();
        list.sort_by_key(|x| x.0);
        let one = |(id, f): (&u32, &Form)| {
            let names: HashSet<String> = f.controls.iter().map(|c| if c.id == 0 { "userform".into() } else { c.name.to_lowercase() }).collect();
            // (Handlers of listeners in classes have other names: everything is told then.)
            let heard: Vec<&String> = self.handlers.iter().filter(|h| h.rsplit_once('_').is_some_and(|(n, _)| names.contains(n))).collect();
            json!({ "id": id, "version": f.version, "name": f.name, "modal": f.modal, "focus": f.focus, "deeds": f.deeds, "handlers": heard, "controls": f.controls.iter().map(Control::spec).collect::<Vec<_>>() })
        };
        Json::Array(list.into_iter().map(one).collect())
    }
    /// What the user did on a form shown beside the document: the events to start.
    pub fn happened(&mut self, id: u32, what: &Json) -> Vec<Event> {
        self.take_state(id, what);
        let Some(f) = self.forms.get_mut(&id) else { return Vec::new() };
        f.queue.extend(what["events"].as_array().cloned().unwrap_or_default());
        if what["close"].as_bool().unwrap_or(false) {
            f.queue.push(json!({ "event": "queryclose" }));
        }
        if f.busy { Vec::new() } else { self.step(id) }
    }
    /// The next thing the user did on a form beside the document; `finished` goes on with the others.
    fn step(&mut self, id: u32) -> Vec<Event> {
        let next = match self.forms.get_mut(&id) {
            Some(f) if f.shown && !f.modal => {
                f.busy = !f.queue.is_empty();
                f.busy.then(|| f.queue.remove(0))
            }
            Some(f) => {
                f.busy = false;
                None
            }
            None => None,
        };
        let Some(e) = next else { return Vec::new() };
        let (mut list, then) = self.events_of(id, &e);
        let t = self.wait(then);
        if let Some(last) = list.last_mut() {
            last.token = Some(t);
        }
        list
    }
    /// An event of the page: the handlers to run and what is done when they have.
    fn events_of(&mut self, form: u32, e: &Json) -> (Vec<Event>, Pending) {
        if e["event"] == "queryclose" {
            return (self.close_events(form, 0), Pending::Close(form));
        }
        let (list, cancel) = self.make_events(form, e);
        (list, Pending::Event(form, e["control"].as_u64().unwrap_or(0) as u32, e["event"].as_str().unwrap_or("").to_lowercase(), cancel, e["args"].clone()))
    }
    /// The same while a macro runs: heard at its next DoEvents.
    pub fn later(&mut self, id: u32, what: &Json) {
        let list = self.happened(id, what);
        self.queue.extend(list);
    }

    fn touch(&mut self, form: u32) {
        self.version += 1;
        let v = self.version;
        if let Some(f) = self.forms.get_mut(&form) {
            f.version = v;
        }
    }
    fn form(&self, id: u32) -> Run<&Form> {
        self.forms.get(&id).ok_or_else(gone)
    }
    fn control(&self, f: u32, id: u32) -> Run<&Control> {
        self.form(f)?.control(id).ok_or_else(|| RtError::say(-2147024809, "The control was removed.", "컨트롤이 제거되었습니다."))
    }
    fn control_mut(&mut self, f: u32, id: u32) -> Run<&mut Control> {
        self.touch(f);
        self.forms.get_mut(&f).and_then(|x| x.control_mut(id)).ok_or_else(gone)
    }
    fn wait(&mut self, p: Pending) -> u64 {
        self.next += 1;
        self.pending.insert(self.next, p);
        self.next
    }

    // ───────────────────────── what the user did

    /// The page's state of the controls, without events of their own (the page lists those).
    fn take_state(&mut self, form: u32, what: &Json) {
        let Some(f) = self.forms.get_mut(&form) else { return };
        for (id, s) in what["state"].as_object().into_iter().flatten() {
            let Some(c) = id.parse().ok().and_then(|id| f.control_mut(id)) else { continue };
            for name in ["listindex", "selstart", "sellength"] {
                if let (Some(n), Some(p)) = (s[name].as_i64(), prop(c.kind, name)) {
                    c.set(p, Value::Long(n as i32));
                }
            }
            for name in ["scrollleft", "scrolltop"] {
                if let (Some(n), Some(p)) = (s[name].as_f64(), prop(c.kind, name)) {
                    c.set(p, Value::Single(n as f32));
                }
            }
            if let Some(p) = s["picked"].as_array() {
                c.picked = p.iter().map(|x| x.as_bool().unwrap_or(false)).collect();
            }
            if let Some(t) = s["text"].as_str() {
                c.set("text", Value::str(t));
                if c.kind == Kind::TextBox {
                    c.set("value", Value::str(t));
                }
            }
            match (&s["value"], c.kind) {
                (Json::Bool(b), _) => c.set("value", Value::Bool(*b)),
                (Json::Number(n), _) => c.set("value", Value::Long(n.as_f64().unwrap_or(0.0) as i32)),
                (Json::Null, Kind::CheckBox | Kind::OptionButton | Kind::ToggleButton) if s.get("value").is_some() => c.set("value", Value::Null),
                _ => {}
            }
        }
        if let Some(n) = what["focus"].as_u64() {
            f.focus = Some(n as u32);
        }
    }

    /// Puts a character in the place of a text box's selection (0: the macro took it away).
    fn typed(&mut self, form: u32, id: u32, code: i32) {
        let Ok(c) = self.control_mut(form, id) else { return };
        let letter = u16::try_from(code & 0xFFFF).ok().filter(|u| *u >= 32).map(|u| String::from_utf16_lossy(&[u]));
        if let (Some(letter), Kind::TextBox | Kind::ComboBox) = (letter, c.kind) {
            let old: Vec<char> = c.words("text").chars().collect();
            let a = (c.number("selstart").max(0) as usize).min(old.len());
            let b = (a + c.number("sellength").max(0) as usize).min(old.len());
            let new: String = old[..a].iter().copied().chain(letter.chars()).chain(old[b..].iter().copied()).collect();
            c.set("selstart", Value::Long(a as i32 + 1));
            c.set("sellength", Value::Long(0));
            c.set("text", Value::str(&new));
            if c.kind == Kind::TextBox {
                c.set("value", Value::str(&new));
            }
            if let Some(f) = self.forms.get_mut(&form) {
                f.queue.insert(0, json!({ "control": id, "event": "change" }));
            }
        }
        self.touch(form);
    }

    /// An event of the page for the form's module and for listeners of the control, with its Cancel.
    fn make_events(&mut self, form: u32, e: &Json) -> (Vec<Event>, Option<u32>) {
        let id = e["control"].as_u64().unwrap_or(0) as u32;
        let name = e["event"].as_str().unwrap_or("").to_lowercase();
        let Ok(c) = self.control(form, id) else { return (Vec::new(), None) };
        let (kind, prefix) = (c.kind, if id == 0 { "userform".to_string() } else { c.name.to_lowercase() });
        if name == "change" || name == "click" {
            let _ = self.to_source(form, id);
        }
        let n = |i: usize| e["args"].get(i).and_then(Json::as_f64).unwrap_or(0.0);
        let mut cancel = None;
        let args = match name.as_str() {
            "exit" | "beforeupdate" | "dblclick" => {
                let k = self.cell(Value::Bool(false));
                cancel = Some(k);
                let v = wrap(Node::Cell(k));
                if matches!(kind, Kind::MultiPage | Kind::TabStrip) { vec![Value::Long(n(0) as i32), v] } else { vec![v] }
            }
            "keydown" | "keyup" => {
                let k = self.cell(Value::Int(n(0) as i16));
                cancel = Some(k);
                vec![wrap(Node::Cell(k)), Value::Int(n(1) as i16)]
            }
            "keypress" => {
                let k = self.cell(Value::Int(n(0) as i16));
                cancel = Some(k);
                vec![wrap(Node::Cell(k))]
            }
            "mousedown" | "mouseup" | "mousemove" => vec![Value::Int(n(0) as i16), Value::Int(n(1) as i16), Value::Single(n(2) as f32), Value::Single(n(3) as f32)],
            "click" if matches!(kind, Kind::MultiPage | Kind::TabStrip) => vec![Value::Long(n(0) as i32)],
            "scroll" if matches!(kind, Kind::Form | Kind::Frame | Kind::Page) => {
                let k = [self.cell(Value::Single(n(2) as f32)), self.cell(Value::Single(n(3) as f32))];
                vec![Value::Long(n(0) as i32), Value::Long(n(1) as i32), Value::Single(n(2) as f32), Value::Single(n(3) as f32), wrap(Node::Cell(k[0])), wrap(Node::Cell(k[1]))]
            }
            _ => Vec::new(),
        };
        let mut list = vec![Event { source: href(Node::Control(form, 0, Kind::Form)), prefix: prefix.into(), name: name.clone().into(), args: args.clone(), token: None }];
        if id != 0 {
            list.push(Event { source: href(Node::Control(form, id, kind)), prefix: "".into(), name: name.into(), args, token: None });
        }
        (list, cancel)
    }
    fn cell(&mut self, v: Value) -> u32 {
        let k = self.cells.len() as u32 + 1;
        self.cells.insert(k, v);
        k
    }
    fn close_events(&mut self, form: u32, mode: i16) -> Vec<Event> {
        vec![Event { source: href(Node::Control(form, 0, Kind::Form)), prefix: "userform".into(), name: "queryclose".into(), args: vec![Value::Int(0), Value::Int(mode)], token: None }]
    }
    fn drop_form(&mut self, form: u32) {
        if let Some(f) = self.forms.get_mut(&form) {
            f.shown = false;
            f.loaded = false;
        }
        self.closed.push(href(Node::Control(form, 0, Kind::Form)));
        self.touch(form);
    }

    /// Goes on with a shown form: the next event, the question again, or the end of Show.
    fn pump(&mut self, form: u32) -> Run<Outcome> {
        let next = match self.forms.get_mut(&form) {
            Some(f) if f.shown => (!f.queue.is_empty()).then(|| f.queue.remove(0)),
            _ => return nothing(),
        };
        let Some(e) = next else {
            let t = self.wait(Pending::Form(form));
            return Ok(Outcome::Ask(json!({ "kind": "form", "id": form }), t));
        };
        let (list, then) = self.events_of(form, &e);
        let t = self.wait(then);
        Ok(Outcome::Events(list, t))
    }

    /// After an event: the next one of a form the macro waits for, or of one beside the document.
    fn go_on(&mut self, form: u32) -> Run<Outcome> {
        if self.forms.get(&form).is_some_and(|f| f.modal) {
            return self.pump(form);
        }
        let list = self.step(form);
        self.queue.extend(list);
        nothing()
    }

    /// LoadPicture: the file the page read.
    fn picture_read(&mut self, answer: &Json) -> Run<Outcome> {
        use base64::Engine;
        if answer["number"].as_i64().is_some() {
            return Err(RtError::new(answer["number"].as_i64().unwrap_or(481) as i32));
        }
        let data = answer["data"].as_str().and_then(|d| base64::engine::general_purpose::STANDARD.decode(d).ok()).ok_or_else(|| RtError::new(53))?;
        let url = design::shown(&data).ok_or_else(|| RtError::new(481))?;
        self.pictures.push(url);
        give(Node::Picture(self.pictures.len() as u32 - 1))
    }

    /// Code changed a control: the event follows.
    fn raise(&mut self, form: u32, id: u32, event: &str) {
        let list = self.make_events(form, &json!({ "control": id, "event": event })).0;
        self.queue.extend(list);
    }

    // ───────────────────────── cells behind controls

    fn range(&mut self, address: &str) -> Run<HostRef> {
        match self.app.call_global("range", Args::of(vec![Value::str(address.trim_start_matches('='))]), Access::Get)? {
            Outcome::Done(Value::Object(Some(Obj::Host(h)))) => Ok(h),
            _ => Err(RtError::new(380)),
        }
    }
    fn fill(&mut self, form: u32, id: u32) -> Run<()> {
        let at = self.control(form, id)?.words("rowsource");
        if at.is_empty() {
            return Ok(());
        }
        let h = self.range(&at)?;
        let Outcome::Done(v) = self.app.call(&h, "value", Args::default(), Access::Get)? else { return Err(RtError::new(380)) };
        let c = self.control_mut(form, id)?;
        c.rows = table(&v);
        c.picked = vec![false; c.rows.len()];
        Ok(())
    }
    fn read_source(&mut self, form: u32, id: u32) -> Run<()> {
        let at = self.control(form, id)?.words("controlsource");
        if at.is_empty() {
            return Ok(());
        }
        let h = self.range(&at)?;
        if let Outcome::Done(v) = self.app.call(&h, "value", Args::default(), Access::Get)? {
            self.put_value(form, id, v)?;
        }
        Ok(())
    }
    fn to_source(&mut self, form: u32, id: u32) -> Run<()> {
        let c = self.control(form, id)?;
        if prop(c.kind, "controlsource").is_none() {
            return Ok(());
        }
        let (at, v) = (c.words("controlsource"), c.value());
        if at.is_empty() {
            return Ok(());
        }
        let h = self.range(&at)?;
        self.app.put(&h, "value", Args::default(), v, false)
    }

    // ───────────────────────── members

    fn put_value(&mut self, form: u32, id: u32, v: Value) -> Run<()> {
        let before = plain(&self.control(form, id)?.value());
        let c = self.control_mut(form, id)?;
        match c.kind {
            Kind::TextBox => {
                let t = if matches!(v, Value::Null) { Value::str("") } else { Value::str(&v.to_text()?) };
                c.set("text", t.clone());
                c.set("value", t);
            }
            Kind::ListBox | Kind::ComboBox => {
                let want = if matches!(v, Value::Null | Value::Empty) { String::new() } else { v.to_text()?.to_string() };
                let hit = (0..c.rows.len()).find(|i| matches!(c.bound(*i), b if !matches!(b, Value::Null | Value::Empty) && b.to_text().is_ok_and(|t| *t == *want)));
                match hit {
                    Some(i) => c.choose(Some(i)),
                    None if c.kind == Kind::ComboBox && (c.number("style") != 2 || want.is_empty()) => {
                        c.choose(None);
                        c.set("text", Value::str(&want));
                    }
                    None if want.is_empty() => c.choose(None),
                    None => return Err(RtError::new(380)),
                }
            }
            Kind::CheckBox | Kind::OptionButton | Kind::ToggleButton => {
                let v = if matches!(v, Value::Null) { Value::Null } else { Value::Bool(v.to_bool()?) };
                let on = matches!(v, Value::Bool(true));
                c.set("value", v);
                if on && c.kind == Kind::OptionButton {
                    let (parent, group) = (c.parent, c.words("groupname"));
                    for o in &mut self.forms.get_mut(&form).ok_or_else(gone)?.controls {
                        if o.id != id && o.kind == Kind::OptionButton && o.words("groupname") == group && (!group.is_empty() || o.parent == parent) {
                            o.set("value", Value::Bool(false));
                        }
                    }
                }
            }
            Kind::ScrollBar | Kind::SpinButton => {
                let n = v.to_i32()? as i64;
                let (a, b) = (c.number("min"), c.number("max"));
                if n < a.min(b) || n > a.max(b) {
                    return Err(RtError::new(380));
                }
                c.set("value", Value::Long(n as i32));
            }
            Kind::CommandButton => {
                if v.to_bool()? {
                    self.raise(form, id, "click");
                }
                return Ok(());
            }
            _ => c.set("value", Value::Long(v.to_i32()?)),
        }
        if plain(&self.control(form, id)?.value()) != before {
            self.raise(form, id, "change");
        }
        Ok(())
    }

    /// One of these controls by number (from 0) or name.
    fn pick_id(&self, form: u32, ids: &[u32], v: &Value) -> Run<u32> {
        let f = self.form(form)?;
        match v {
            Value::Str(s) => ids.iter().copied().find(|i| f.control(*i).is_some_and(|c| c.name.to_lowercase() == s.to_lowercase())).ok_or_else(|| RtError::say(-2147024809, &format!("There is no control {s}."), &format!("{s} 컨트롤이 없습니다."))),
            v => usize::try_from(v.to_i32()?).ok().and_then(|i| ids.get(i)).copied().ok_or_else(out_of_range),
        }
    }
    fn pick(&self, form: u32, ids: &[u32], v: &Value) -> Run<Outcome> {
        let id = self.pick_id(form, ids, v)?;
        give(Node::Control(form, id, self.control(form, id)?.kind))
    }
    /// A collection, or one of its items when an index follows.
    fn maybe_item(&mut self, n: Node, a: Args) -> Run<Outcome> {
        if a.is_empty() { give(n) } else { self.member(&n, "item", a) }
    }

    fn member(&mut self, n: &Node, name: &str, a: Args) -> Run<Outcome> {
        match n {
            Node::Control(f, 0, _) => self.form_member(*f, name, a),
            Node::Control(f, id, _) => self.control_member(*f, *id, name, a),
            Node::Controls(f, id) => self.controls_member(*f, *id, name, a),
            Node::Pages(f, id) => {
                let ids: Vec<u32> = self.form(*f)?.controls.iter().filter(|c| c.parent == Some(*id) && c.kind == Kind::Page).map(|c| c.id).collect();
                match name {
                    "count" => long(ids.len() as i64),
                    "item" | "" => self.pick(*f, &ids, &a.need(0, "varg")?),
                    "add" => {
                        let form = self.forms.get_mut(f).ok_or_else(gone)?;
                        let new = form.next_id();
                        let n = a.text(0, "bstrname")?.unwrap_or_else(|| format!("Page{}", ids.len() + 1));
                        let mut c = Control::new(new, &n, Kind::Page, Some(*id));
                        c.set("caption", Value::str(&a.text(1, "bstrcaption")?.unwrap_or(n)));
                        c.set("index", Value::Long(ids.len() as i32));
                        form.controls.push(c);
                        self.touch(*f);
                        give(Node::Control(*f, new, Kind::Page))
                    }
                    "remove" => {
                        let page = self.pick_id(*f, &ids, &a.need(0, "varg")?)?;
                        self.remove(*f, page)?;
                        let pages = self.forms.get_mut(f).into_iter().flat_map(|x| &mut x.controls).filter(|c| c.parent == Some(*id) && c.kind == Kind::Page);
                        for (i, c) in pages.enumerate() {
                            c.set("index", Value::Long(i as i32));
                        }
                        nothing()
                    }
                    _ => Err(RtError::no_member("Pages", name)),
                }
            }
            Node::Tabs(f, id) => {
                let c = self.control_mut(*f, *id)?;
                let at = |c: &Control, v: Value| -> Run<usize> {
                    match v {
                        Value::Str(s) => c.tabs.iter().position(|t| t.0.eq_ignore_ascii_case(&s)),
                        v => usize::try_from(v.to_i32()?).ok().filter(|i| *i < c.tabs.len()),
                    }
                    .ok_or_else(out_of_range)
                };
                match name {
                    "count" => long(c.tabs.len() as i64),
                    "item" | "" => {
                        let i = at(c, a.need(0, "varg")?)?;
                        give(Node::Tab(*f, *id, i))
                    }
                    "add" => {
                        let n = a.text(0, "bstrname")?.unwrap_or_else(|| format!("Tab{}", c.tabs.len() + 1));
                        let t = a.text(1, "bstrcaption")?.unwrap_or_else(|| n.clone());
                        c.tabs.push((n, t));
                        let i = c.tabs.len() - 1;
                        give(Node::Tab(*f, *id, i))
                    }
                    "remove" => {
                        let i = at(c, a.need(0, "varg")?)?;
                        c.tabs.remove(i);
                        nothing()
                    }
                    "clear" => {
                        c.tabs.clear();
                        nothing()
                    }
                    _ => Err(RtError::no_member("Tabs", name)),
                }
            }
            Node::Tab(f, id, i) => {
                let t = self.control(*f, *id)?.tabs.get(*i).cloned().ok_or_else(out_of_range)?;
                match name {
                    "caption" | "" => text(&t.1),
                    "name" => text(&t.0),
                    "index" => long(*i as i64),
                    "visible" | "enabled" => boolean(true),
                    _ => Err(RtError::no_member("Tab", name)),
                }
            }
            Node::Font(f, id) => {
                let x = &self.control(*f, *id)?.font;
                match name {
                    "name" | "" => text(&x.name),
                    "size" => done(Value::Currency((x.size * 10000.0) as i64)),
                    "bold" => boolean(x.bold),
                    "italic" => boolean(x.italic),
                    "underline" => boolean(x.underline),
                    "strikethrough" => boolean(x.strike),
                    "weight" => long(if x.bold { 700 } else { 400 }),
                    "charset" => long(1),
                    _ => Err(RtError::no_member("Font", name)),
                }
            }
            Node::Cell(k) => match name {
                "" | "value" => done(self.cells.get(k).cloned().unwrap_or_default()),
                _ => Err(RtError::no_member("ReturnBoolean", name)),
            },
            Node::Picture(_) => match name {
                "type" => long(1),
                "handle" | "" => long(1),
                _ => Err(not_here(&format!("StdPicture.{name}"))),
            },
            Node::Clip(k) => {
                let k = *k as usize;
                match name {
                    "settext" => {
                        self.clips[k] = Some(a.need(0, "storedata")?.to_text()?.to_string());
                        nothing()
                    }
                    "clear" => {
                        self.clips[k] = None;
                        nothing()
                    }
                    "gettext" => match &self.clips[k] {
                        Some(s) => text(s),
                        None => Err(RtError::say(-2147221404, "The DataObject holds no text.", "DataObject 에 텍스트가 없습니다.")),
                    },
                    "getformat" => boolean(self.clips[k].is_some() && a.need(0, "format")?.to_i32().is_ok_and(|n| matches!(n, 1 | 13))),
                    "putinclipboard" => {
                        let t = self.wait(Pending::Nothing);
                        Ok(Outcome::Ask(json!({ "kind": "putText", "text": self.clips[k].clone().unwrap_or_default() }), t))
                    }
                    "getfromclipboard" => {
                        let t = self.wait(Pending::Clip);
                        self.clip = k;
                        Ok(Outcome::Ask(json!({ "kind": "getText" }), t))
                    }
                    _ => Err(RtError::no_member("DataObject", name)),
                }
            }
            Node::Forms => {
                let mut ids: Vec<u32> = self.forms.iter().filter(|(_, f)| f.loaded).map(|(i, _)| *i).collect();
                ids.sort_unstable();
                match name {
                    "count" => long(ids.len() as i64),
                    "item" | "" => {
                        let i = usize::try_from(a.need(0, "index")?.to_i32()?).ok().and_then(|i| ids.get(i)).ok_or_else(out_of_range)?;
                        give(Node::Control(*i, 0, Kind::Form))
                    }
                    _ => Err(not_here(&format!("UserForms.{name}"))),
                }
            }
        }
    }

    fn remove(&mut self, f: u32, id: u32) -> Run<()> {
        let mut list = self.form(f)?.inside(id);
        list.push(id);
        if let Some(x) = self.forms.get_mut(&f) {
            x.controls.retain(|c| !list.contains(&c.id));
        }
        self.touch(f);
        Ok(())
    }

    fn controls_member(&mut self, f: u32, id: u32, name: &str, a: Args) -> Run<Outcome> {
        let ids = self.form(f)?.inside(id);
        match name {
            "count" => long(ids.len() as i64),
            "item" | "" => self.pick(f, &ids, &a.need(0, "varg")?),
            "add" => {
                let class = a.text(0, "bstrprogid")?.ok_or_else(|| RtError::new(449))?.to_lowercase();
                let class = class.strip_prefix("forms.").and_then(|c| c.split('.').next()).unwrap_or("").to_string();
                let kind = KINDS.iter().find(|k| !matches!(k.0, Kind::Form | Kind::Page | Kind::Unknown) && k.1.to_lowercase() == class).ok_or_else(|| RtError::say(-2147221005, "Only the form controls of this app can be added.", "이 앱의 폼 컨트롤만 추가할 수 있습니다."))?.0;
                let form = self.forms.get_mut(&f).ok_or_else(gone)?;
                let new = form.next_id();
                let name = match a.text(1, "name")? {
                    Some(n) => n,
                    None => (1..).map(|i| format!("{}{i}", kind.title())).find(|n| form.named(n).is_none()).unwrap_or_default(),
                };
                // The same name may stand once in each frame.
                if form.controls.iter().any(|c| c.parent == Some(id) && c.name.eq_ignore_ascii_case(&name)) {
                    return Err(RtError::new(457));
                }
                let mut c = Control::new(new, &name, kind, Some(id));
                c.set("visible", Value::Bool(a.flag(2, "visible")?.unwrap_or(true)));
                let (w, h) = kind.size();
                c.set("width", Value::Single(w));
                c.set("height", Value::Single(h));
                c.set("tabindex", Value::Long(ids.len() as i32));
                if kind == Kind::TabStrip {
                    c.tabs = vec![("Tab1".into(), "Tab1".into()), ("Tab2".into(), "Tab2".into())];
                }
                form.controls.push(c);
                if kind == Kind::MultiPage {
                    for i in 0..2 {
                        let n = form.next_id();
                        let mut p = Control::new(n, &format!("Page{}", i + 1), Kind::Page, Some(new));
                        p.set("caption", Value::str(&format!("Page{}", i + 1)));
                        p.set("index", Value::Long(i));
                        form.controls.push(p);
                    }
                }
                self.touch(f);
                give(Node::Control(f, new, kind))
            }
            "remove" => {
                let one = self.pick_id(f, &ids, &a.need(0, "varg")?)?;
                self.remove(f, one)?;
                nothing()
            }
            "clear" => {
                for i in ids {
                    self.remove(f, i)?;
                }
                nothing()
            }
            _ => Err(RtError::no_member("Controls", name)),
        }
    }

    fn form_member(&mut self, f: u32, name: &str, a: Args) -> Run<Outcome> {
        match name {
            "show" => {
                let modal = a.int(0, "modal")?;
                let x = self.forms.get_mut(&f).ok_or_else(gone)?;
                if x.shown && x.modal {
                    return Err(RtError::new(400));
                }
                let first = !x.shown;
                x.modal = modal.map_or(x.controls[0].on("showmodal"), |m| m != 0);
                x.shown = true;
                x.busy = false;
                x.queue.clear();
                let modal = x.modal;
                let empty: Vec<u32> = x.controls.iter().filter(|c| c.is_list() && c.rows.is_empty()).map(|c| c.id).collect();
                for id in empty {
                    self.fill(f, id)?;
                }
                self.touch(f);
                if modal {
                    if let Some(x) = self.forms.get_mut(&f).filter(|_| first) {
                        x.queue.push(json!({ "control": 0, "event": "activate" }));
                    }
                    return self.pump(f);
                }
                if first {
                    self.raise(f, 0, "activate");
                }
                nothing()
            }
            "hide" => {
                self.forms.get_mut(&f).ok_or_else(gone)?.shown = false;
                self.touch(f);
                nothing()
            }
            "unload" => {
                if !self.form(f)?.loaded {
                    return nothing();
                }
                let list = self.close_events(f, 1);
                let t = self.wait(Pending::Unload(f));
                Ok(Outcome::Events(list, t))
            }
            "controls" => self.maybe_item(Node::Controls(f, 0), a),
            "name" => text(&self.form(f)?.name.clone()),
            "font" => give(Node::Font(f, 0)),
            "activecontrol" => {
                let x = self.form(f)?;
                match x.focus.and_then(|i| x.control(i)) {
                    Some(c) => give(Node::Control(f, c.id, c.kind)),
                    None => done(Value::Object(None)),
                }
            }
            "insidewidth" => done(self.control(f, 0)?.get("width")),
            "insideheight" => done(self.control(f, 0)?.get("height")),
            "width" => done(Value::Single((self.control(f, 0)?.get("width").to_f64()? + FRAME.0) as f32)),
            "height" => done(Value::Single((self.control(f, 0)?.get("height").to_f64()? + FRAME.1) as f32)),
            "repaint" => {
                self.touch(f);
                nothing()
            }
            "move" => self.move_to(f, 0, a),
            "printform" => {
                self.touch(f);
                let t = self.wait(Pending::Nothing);
                Ok(Outcome::Ask(json!({ "kind": "printForm", "id": f }), t))
            }
            "undoaction" | "redoaction" | "copy" | "cut" | "paste" => {
                let at = self.form(f)?.focus.unwrap_or(0);
                self.deed(f, at, name.trim_end_matches("action"))
            }
            "canundo" | "canredo" | "canpaste" => boolean(true),
            "scroll" => self.scroll(f, 0, a),
            _ => {
                let x = self.form(f)?;
                if let Some(p) = prop(Kind::Form, name) {
                    return done(x.controls[0].get(p));
                }
                match x.named(name) {
                    Some(c) => give(Node::Control(f, c.id, c.kind)),
                    None => Err(RtError::no_member(&x.name, name)),
                }
            }
        }
    }

    /// Something the page does on the control itself (undo, the clipboard, a key).
    fn deed(&mut self, f: u32, id: u32, what: &str) -> Run<Outcome> {
        self.do_it(f, json!({ "control": id, "do": what }));
        nothing()
    }
    fn do_it(&mut self, f: u32, mut what: Json) {
        self.touch(f);
        if let Some(x) = self.forms.get_mut(&f) {
            what["n"] = json!(x.version);
            x.deeds.push(what);
            let over = x.deeds.len().saturating_sub(40);
            x.deeds.drain(..over);
        }
    }
    /// Scroll: a line, a page, to the beginning or the end, across and down.
    fn scroll(&mut self, f: u32, id: u32, a: Args) -> Run<Outcome> {
        for (i, (arg, at, full, seen)) in [("xaction", "scrollleft", "scrollwidth", "width"), ("yaction", "scrolltop", "scrollheight", "height")].into_iter().enumerate() {
            let step = a.int(i, arg)?.unwrap_or(0);
            let c = self.control_mut(f, id)?;
            let n = |p: &str| c.get(p).to_f64().unwrap_or(0.0);
            let end = (n(full) - n(seen)).max(0.0);
            let to = match step { 1 => n(at) - 15.0, 2 => n(at) + 15.0, 3 => n(at) - n(seen), 4 => n(at) + n(seen), 5 => 0.0, 6 => end, _ => continue };
            let name = prop(c.kind, at).ok_or_else(|| RtError::new(438))?;
            c.set(name, Value::Single(to.clamp(0.0, end) as f32));
        }
        nothing()
    }

    fn move_to(&mut self, f: u32, id: u32, a: Args) -> Run<Outcome> {
        for (i, p) in ["left", "top", "width", "height"].into_iter().enumerate() {
            if let Some(v) = a.get(i, p) {
                let kind = self.control(f, id)?.kind;
                self.control_put(f, id, kind, p, Args::default(), v)?;
            }
        }
        nothing()
    }

    fn control_member(&mut self, f: u32, id: u32, name: &str, a: Args) -> Run<Outcome> {
        let c = self.control(f, id)?;
        let kind = c.kind;
        if kind == Kind::Unknown && !matches!(name, "name" | "left" | "top" | "width" | "height" | "visible" | "tag" | "parent") {
            return Err(RtError::say(438, &format!("{} is a control of another maker, which cannot be used here.", c.name), &format!("{} 은(는) 다른 회사의 컨트롤이라 여기서 쓸 수 없습니다.", c.name)));
        }
        match name {
            "" => match kind {
                Kind::Label => done(c.get("caption")),
                Kind::Frame | Kind::Page | Kind::Image | Kind::Unknown => Err(RtError::new(438)),
                _ => done(c.value()),
            },
            "value" if prop(kind, "value").is_some() => done(c.value()),
            "text" if kind == Kind::ListBox => text(&c.at().map_or(String::new(), |i| c.shown(i))),
            "linecount" if kind == Kind::TextBox => long(c.words("text").replace("\r\n", "\n").split('\n').count() as i64),
            "insidewidth" if matches!(kind, Kind::Frame | Kind::Page) => done(c.get("width")),
            "insideheight" if matches!(kind, Kind::Frame | Kind::Page) => done(c.get("height")),
            "textlength" if matches!(kind, Kind::TextBox | Kind::ComboBox) => long(c.words("text").chars().count() as i64),
            "seltext" if matches!(kind, Kind::TextBox | Kind::ComboBox) => text(&c.words("text").chars().skip(c.number("selstart").max(0) as usize).take(c.number("sellength").max(0) as usize).collect::<String>()),
            "name" => text(&c.name.clone()),
            "font" => give(Node::Font(f, id)),
            "parent" => {
                let p = c.parent.unwrap_or(0);
                let k = self.control(f, p)?.kind;
                give(Node::Control(f, p, k))
            }
            "controls" if matches!(kind, Kind::Frame | Kind::Page) => self.maybe_item(Node::Controls(f, id), a),
            "pages" if kind == Kind::MultiPage => self.maybe_item(Node::Pages(f, id), a),
            "tabs" if kind == Kind::TabStrip => self.maybe_item(Node::Tabs(f, id), a),
            "selecteditem" if kind == Kind::MultiPage => {
                let i = c.number("value");
                self.member(&Node::Pages(f, id), "item", Args::of(vec![Value::int(i)]))
            }
            "selecteditem" if kind == Kind::TabStrip => give(Node::Tab(f, id, c.number("value").max(0) as usize)),
            // Own mouse pictures are not shown.
            "mouseicon" => done(Value::Object(None)),
            "picture" => done(if c.picture.is_some() { wrap(Node::Control(f, id, kind)) } else { Value::Object(None) }),
            "setfocus" => {
                self.forms.get_mut(&f).ok_or_else(gone)?.focus = Some(id);
                self.touch(f);
                nothing()
            }
            "zorder" => {
                let front = a.int(0, "zposition")?.unwrap_or(0) == 0;
                if let Some(x) = self.forms.get_mut(&f) {
                    if let Some(i) = x.controls.iter().position(|c| c.id == id) {
                        let c = x.controls.remove(i);
                        if front { x.controls.push(c) } else { x.controls.insert(1, c) }
                    }
                }
                self.touch(f);
                nothing()
            }
            "move" => self.move_to(f, id, a),
            "dropdown" if kind == Kind::ComboBox => self.deed(f, id, name),
            "copy" | "cut" | "paste" if matches!(kind, Kind::TextBox | Kind::ComboBox) => {
                let Outcome::Done(words) = self.control_member(f, id, "seltext", Args::default())? else { return nothing() };
                if name == "cut" {
                    self.control_put(f, id, kind, "seltext", Args::default(), Value::str(""))?;
                }
                self.do_it(f, json!({ "control": id, "do": name, "text": plain(&words) }));
                nothing()
            }
            "undoaction" | "redoaction" if matches!(kind, Kind::Frame | Kind::Page) => self.deed(f, id, name.trim_end_matches("action")),
            "canundo" | "canredo" | "canpaste" => boolean(true),
            "scroll" if matches!(kind, Kind::Frame | Kind::Page) => self.scroll(f, id, a),
            // Lists.
            "listcount" if c.is_list() => long(c.rows.len() as i64),
            "list" | "column" if c.is_list() => {
                let across = name == "column";
                let (row, col) = if across {
                    let col = a.int(0, "pvargcolumn")?;
                    (a.int(1, "pvargindex")?.or(col.and(c.at()).map(|i| i as i64)), col)
                } else {
                    (a.int(0, "pvargindex")?, a.int(1, "pvargcolumn")?)
                };
                if c.rows.is_empty() || (across && row.is_none() && col.is_some()) {
                    return done(Value::Null);
                }
                if let Some(r) = row {
                    let r = usize::try_from(r).ok().filter(|r| *r < c.rows.len()).ok_or_else(|| RtError::new(381))?;
                    return done(c.cell(r, col.unwrap_or(0).max(0) as usize));
                }
                let cols = c.rows.iter().map(Vec::len).max().unwrap_or(1).max(c.number("columncount").max(1) as usize);
                let (rows, cols) = if across { (cols, c.rows.len()) } else { (c.rows.len(), cols) };
                let mut out = Array::grid(rows, cols, |r, k| if across { c.cell(k, r) } else { c.cell(r, k) });
                out.dims = vec![(0, rows as i32 - 1), (0, cols as i32 - 1)];
                done(Value::Array(Rc::new(out)))
            }
            "selected" if kind == Kind::ListBox => {
                let i = a.need(0, "pvargindex")?.to_i32()?;
                let i = usize::try_from(i).ok().filter(|i| *i < c.rows.len()).ok_or_else(|| RtError::new(381))?;
                boolean(c.picked.get(i).copied().unwrap_or(false))
            }
            "additem" | "removeitem" | "clear" if c.is_list() => {
                if !c.words("rowsource").is_empty() {
                    return Err(RtError::new(70));
                }
                let n = c.rows.len();
                let item = a.get(0, "pvargitem");
                let index = if name == "removeitem" { Some(a.need(0, "pvargindex")?.to_i32()? as i64) } else { a.int(1, "pvargindex")? };
                let at = index.map_or(Ok(n), |i| usize::try_from(i).ok().filter(|i| *i < n || (name == "additem" && *i == n)).ok_or_else(|| RtError::new(5)))?;
                let c = self.control_mut(f, id)?;
                let was = c.at();
                c.picked.resize(n, false);
                match name {
                    "additem" => {
                        let mut row = vec![Value::Null; c.number("columncount").max(1) as usize];
                        row[0] = match item { Some(v) => Value::str(&v.to_text()?), None => Value::str("") };
                        c.rows.insert(at, row);
                        c.picked.insert(at, false);
                        if let Some(i) = was.filter(|i| *i >= at) {
                            c.set("listindex", Value::Long(i as i32 + 1));
                        }
                    }
                    "removeitem" => {
                        c.rows.remove(at);
                        c.picked.remove(at);
                        match was {
                            Some(x) if x > at => c.set("listindex", Value::Long(x as i32 - 1)),
                            Some(x) if x == at => c.choose(None),
                            _ => {}
                        }
                    }
                    _ => {
                        c.rows.clear();
                        c.picked.clear();
                        c.choose(None);
                    }
                }
                nothing()
            }
            "fontname" | "fontsize" | "fontbold" | "fontitalic" | "fontunderline" => self.member(&Node::Font(f, id), &name[4..], Args::default()),
            _ => match prop(kind, name) {
                Some(p) => done(c.get(p)),
                // A control in a frame is known by the frame as well.
                None => match self.form(f)?.named(name).filter(|x| x.parent == Some(id)) {
                    Some(x) => give(Node::Control(f, x.id, x.kind)),
                    None => Err(RtError::no_member(kind.title(), name)),
                },
            },
        }
    }

    fn set_member(&mut self, n: &Node, name: &str, a: Args, v: Value) -> Run<()> {
        match n {
            Node::Cell(k) => {
                let v = match self.cells.get(k) { Some(Value::Bool(_)) => Value::Bool(v.to_bool()?), _ => Value::Int(v.to_i32()? as i16) };
                self.cells.insert(*k, v);
                Ok(())
            }
            Node::Font(f, id) => {
                let x = &mut self.control_mut(*f, *id)?.font;
                match name {
                    "name" | "" => x.name = v.to_text()?.to_string(),
                    "size" => x.size = v.to_f64()?.clamp(1.0, 400.0),
                    "bold" => x.bold = v.to_bool()?,
                    "weight" => x.bold = v.to_i32()? >= 600,
                    "italic" => x.italic = v.to_bool()?,
                    "underline" => x.underline = v.to_bool()?,
                    "strikethrough" => x.strike = v.to_bool()?,
                    "charset" => {}
                    _ => return Err(RtError::no_member("Font", name)),
                }
                Ok(())
            }
            Node::Tab(f, id, i) => {
                let t = self.control_mut(*f, *id)?.tabs.get_mut(*i).ok_or_else(out_of_range)?;
                match name {
                    "caption" | "" => t.1 = v.to_text()?.to_string(),
                    "name" => t.0 = v.to_text()?.to_string(),
                    _ => return Err(RtError::no_member("Tab", name)),
                }
                Ok(())
            }
            Node::Control(f, id, kind) => self.control_put(*f, *id, *kind, name, a, v),
            _ => Err(RtError::no_member(&n.type_name(), name)),
        }
    }

    fn control_put(&mut self, f: u32, id: u32, kind: Kind, name: &str, a: Args, v: Value) -> Run<()> {
        let list = matches!(kind, Kind::ListBox | Kind::ComboBox);
        match name {
            "" if kind == Kind::Label => return self.control_put(f, id, kind, "caption", a, v),
            "" | "value" if prop(kind, "value").is_some() => return self.put_value(f, id, v),
            "text" if kind == Kind::TextBox => return self.put_value(f, id, v),
            "text" if list => {
                let want = v.to_text()?.to_string();
                let c = self.control_mut(f, id)?;
                let was = c.words("text");
                match (0..c.rows.len()).find(|i| c.shown(*i) == want) {
                    Some(i) => c.choose(Some(i)),
                    None if kind == Kind::ListBox => return Err(RtError::new(380)),
                    None => {
                        c.choose(None);
                        c.set("text", Value::str(&want));
                    }
                }
                if was != want {
                    self.raise(f, id, "change");
                }
                return Ok(());
            }
            "name" => {
                self.control_mut(f, id)?.name = v.to_text()?.to_string();
                return Ok(());
            }
            "width" | "height" if id == 0 => {
                let wide = name == "width";
                let n = (v.to_f64()? - if wide { FRAME.0 } else { FRAME.1 }).max(1.0);
                self.control_mut(f, 0)?.set(if wide { "width" } else { "height" }, Value::Single(n as f32));
                return Ok(());
            }
            "listindex" if list => {
                let i = v.to_i32()?;
                let c = self.control_mut(f, id)?;
                if i < -1 || i >= c.rows.len() as i32 {
                    return Err(RtError::new(380));
                }
                let was = c.number("listindex");
                c.choose(usize::try_from(i).ok());
                if was != i as i64 {
                    self.raise(f, id, "change");
                    self.raise(f, id, "click");
                }
                return Ok(());
            }
            "selected" if kind == Kind::ListBox => {
                let i = a.need(0, "pvargindex")?.to_i32()?;
                let on = v.to_bool()?;
                let c = self.control_mut(f, id)?;
                let i = usize::try_from(i).ok().filter(|i| *i < c.rows.len()).ok_or_else(|| RtError::new(381))?;
                if c.number("multiselect") == 0 {
                    c.choose(on.then_some(i));
                } else {
                    c.picked.resize(c.rows.len(), false);
                    c.picked[i] = on;
                    c.set("listindex", Value::Long(i as i32));
                }
                self.raise(f, id, "change");
                return Ok(());
            }
            "list" | "column" if list => {
                let across = name == "column";
                let (one, two) = (a.int(0, if across { "pvargcolumn" } else { "pvargindex" })?, a.int(1, if across { "pvargindex" } else { "pvargcolumn" })?);
                let (row, col) = if across { (two, one) } else { (one, two) };
                let c = self.control_mut(f, id)?;
                if let Some(r) = row {
                    let r = usize::try_from(r).ok().filter(|r| *r < c.rows.len()).ok_or_else(|| RtError::new(381))?;
                    let k = col.unwrap_or(0).max(0) as usize;
                    if c.rows[r].len() <= k {
                        c.rows[r].resize(k + 1, Value::Null);
                    }
                    c.rows[r][k] = v;
                    return Ok(());
                }
                c.rows = table(&v);
                if across {
                    let n = c.rows.iter().map(Vec::len).max().unwrap_or(0);
                    c.rows = (0..n).map(|k| c.rows.iter().map(|r| r.get(k).cloned().unwrap_or(Value::Null)).collect()).collect();
                }
                c.picked = vec![false; c.rows.len()];
                c.choose(None);
                return Ok(());
            }
            "mouseicon" => return if matches!(v, Value::Object(_)) { Ok(()) } else { Err(RtError::new(13)) },
            "picture" => {
                let p = match v {
                    Value::Object(None) => None,
                    Value::Object(Some(Obj::Host(h))) => {
                        match node::<Node>(&h)? {
                            Node::Control(a, b, _) => self.control(a, b)?.picture.clone(),
                            Node::Picture(i) => self.pictures.get(i as usize).cloned(),
                            _ => return Err(RtError::new(13)),
                        }
                    }
                    _ => return Err(RtError::new(13)),
                };
                self.control_mut(f, id)?.picture = p;
                return Ok(());
            }
            "seltext" if matches!(kind, Kind::TextBox | Kind::ComboBox) => {
                let new = v.to_text()?.to_string();
                let c = self.control(f, id)?;
                let t: Vec<char> = c.words("text").chars().collect();
                let from = (c.number("selstart").max(0) as usize).min(t.len());
                let to = (from + c.number("sellength").max(0) as usize).min(t.len());
                let all: String = t[..from].iter().copied().chain(new.chars()).chain(t[to..].iter().copied()).collect();
                return self.put_value(f, id, Value::str(&all));
            }
            "fontname" | "fontsize" | "fontbold" | "fontitalic" | "fontunderline" => return self.set_member(&Node::Font(f, id), &name[4..], a, v),
            _ => {}
        }
        let Some(p) = prop(kind, name).filter(|p| *p != "index") else { return Err(RtError::no_member(kind.title(), name)) };
        let c = self.control_mut(f, id)?;
        // The value keeps the type the property has.
        let v = match c.get(p) {
            Value::Bool(_) => Value::Bool(v.to_bool()?),
            Value::Single(_) => Value::Single(v.to_f64()? as f32),
            Value::Long(_) => Value::Long(v.to_f64()? as i64 as i32),
            _ => Value::str(&v.to_text()?),
        };
        c.set(p, v);
        match p {
            // A line around it and an effect exclude each other.
            "borderstyle" if c.number(p) != 0 && prop(kind, "specialeffect").is_some() => {
                c.set("specialeffect", Value::Long(0));
                Ok(())
            }
            "specialeffect" if c.number(p) != 0 && prop(kind, "borderstyle").is_some() => {
                c.set("borderstyle", Value::Long(0));
                Ok(())
            }
            "rowsource" if c.words("rowsource").is_empty() => {
                c.rows.clear();
                c.picked.clear();
                Ok(())
            }
            "rowsource" => self.fill(f, id),
            "controlsource" => self.read_source(f, id),
            _ => Ok(()),
        }
    }
}

/// The rows of an array: a list is one column.
fn table(v: &Value) -> Vec<Vec<Value>> {
    match v {
        Value::Array(a) if a.dims.len() >= 2 => {
            let (r, c) = a.shape();
            (0..r).map(|i| (0..c).map(|k| a.at(i, k).cloned().unwrap_or(Value::Null)).collect()).collect()
        }
        Value::Array(a) => a.data.iter().map(|v| vec![v.clone()]).collect(),
        v => vec![vec![v.clone()]],
    }
}

impl<H: Host> Host for FormHost<H> {
    fn constant(&self, name: &str) -> Option<Value> {
        self.app.constant(name)
    }
    fn global(&self, name: &str) -> bool {
        matches!(name, "userforms" | "loadpicture") || self.app.global(name)
    }
    fn me_member(&self, module: &str, kind: ModuleKind, name: &str) -> bool {
        if kind != ModuleKind::Form {
            return self.app.me_member(module, kind, name);
        }
        matches!(name, "show" | "hide" | "controls" | "font" | "activecontrol" | "insidewidth" | "insideheight" | "repaint" | "move" | "name" | "printform" | "scroll" | "undoaction" | "redoaction" | "canundo" | "canredo" | "canpaste" | "copy" | "cut" | "paste") || prop(Kind::Form, name).is_some() || matches!(self.designs.get(&module.to_lowercase()), Some(Ok(f)) if f.named(name).is_some())
    }
    fn is_type(&self, name: &str) -> bool {
        let n = name.strip_prefix("msforms.").or_else(|| name.strip_prefix("stdole.")).unwrap_or(name);
        TYPES.contains(&n) || KINDS.iter().any(|k| k.1.eq_ignore_ascii_case(n)) || self.app.is_type(name)
    }
    fn document(&mut self, module: &str, kind: ModuleKind) -> Option<HostRef> {
        if kind != ModuleKind::Form {
            return self.app.document(module, kind);
        }
        let id = self.next_form;
        self.next_form += 1;
        // (A form that could not be read is empty; using it says why.)
        let f = match self.designs.get(&module.to_lowercase()) { Some(Ok(f)) => f.clone(), _ => Form::new(module) };
        let all: Vec<u32> = f.controls.iter().map(|c| c.id).collect();
        self.forms.insert(id, f);
        for c in all {
            if self.control(id, c).is_ok_and(Control::is_list) {
                let _ = self.fill(id, c);
            }
            if self.control(id, c).is_ok_and(|c| !c.words("controlsource").is_empty()) {
                let waiting = self.queue.len();
                let _ = self.read_source(id, c);
                self.queue.truncate(waiting);
            }
        }
        self.touch(id);
        Some(href(Node::Control(id, 0, Kind::Form)))
    }
    fn call_global(&mut self, name: &str, args: Args, access: Access) -> Run<Outcome> {
        if name == "userforms" {
            return self.maybe_item(Node::Forms, args);
        }
        if name == "loadpicture" {
            return match args.text(0, "filename")?.filter(|p| !p.is_empty()) {
                None => done(Value::Object(None)),
                Some(path) => {
                    let t = self.wait(Pending::Picture);
                    Ok(Outcome::Ask(json!({ "kind": "bytes", "path": path }), t))
                }
            };
        }
        self.app.call_global(name, args, access)
    }
    fn put_global(&mut self, name: &str, args: Args, value: Value, set: bool) -> Run<()> {
        self.app.put_global(name, args, value, set)
    }
    fn call(&mut self, obj: &HostRef, name: &str, args: Args, access: Access) -> Run<Outcome> {
        let Ok(n) = node::<Node>(obj) else { return self.app.call(obj, name, args, access) };
        if let Node::Control(f, 0, _) = &n {
            let module = &self.form(*f)?.name;
            if let Some(Err(e)) = self.designs.get(&module.to_lowercase()).filter(|_| name != "unload") {
                return Err(RtError::say(-2147417848, &format!("The form {module} cannot be used: {e}."), &format!("{module} 폼을 쓸 수 없습니다: {e}.")));
            }
        }
        self.member(&n, name, args)
    }
    fn takes_object(&self, obj: &HostRef, name: &str) -> bool {
        match node::<Node>(obj) { Ok(_) => matches!(name, "picture" | "mouseicon"), Err(_) => self.app.takes_object(obj, name) }
    }
    fn put(&mut self, obj: &HostRef, name: &str, args: Args, value: Value, set: bool) -> Run<()> {
        match node::<Node>(obj) { Ok(n) => self.set_member(&n, name, args, value), Err(_) => self.app.put(obj, name, args, value, set) }
    }
    fn count(&mut self, obj: &HostRef) -> Run<usize> {
        let Ok(n) = node::<Node>(obj) else { return self.app.count(obj) };
        match self.member(&n, "count", Args::default())? { Outcome::Done(v) => Ok(v.to_i32()?.max(0) as usize), _ => Err(RtError::new(438)) }
    }
    fn item(&mut self, obj: &HostRef, i: usize) -> Run<Value> {
        let Ok(n) = node::<Node>(obj) else { return self.app.item(obj, i) };
        match self.member(&n, "item", Args::of(vec![Value::Long(i as i32)]))? { Outcome::Done(v) => Ok(v), _ => Err(RtError::new(438)) }
    }
    fn matches(&self, obj: &HostRef, ty: &str) -> bool {
        let Ok(n) = node::<Node>(obj) else { return self.app.matches(obj, ty) };
        let ty = ty.strip_prefix("msforms.").or_else(|| ty.strip_prefix("stdole.")).unwrap_or(ty);
        match (&n, ty) {
            (Node::Control(_, id, _), "control") => *id != 0,
            (Node::Control(f, 0, _), t) if self.forms.get(f).is_some_and(|f| f.name.to_lowercase() == t) => true,
            (Node::Control(..) | Node::Picture(_), "stdpicture" | "ipicturedisp" | "picture") => true,
            (Node::Cell(_), t) => t.starts_with("return"),
            (Node::Font(..), "newfont" | "stdfont" | "ifontdisp") => true,
            _ => n.type_name().eq_ignore_ascii_case(ty),
        }
    }
    fn create(&mut self, class: &str) -> Option<Value> {
        // (The second is how code without a reference to the forms library makes one.)
        if matches!(class, "dataobject" | "msforms.dataobject" | "new:{1c3b4210-f441-11ce-b9ea-00aa006b1a69}") {
            self.clips.push(None);
            return Some(wrap(Node::Clip(self.clips.len() as u32 - 1)));
        }
        self.app.create(class)
    }
    fn answer(&mut self, token: u64, answer: Json) -> Run<Outcome> {
        if token < FIRST_TOKEN {
            return self.app.answer(token, answer);
        }
        let f = match self.pending.remove(&token) {
            Some(Pending::Form(f)) => f,
            Some(Pending::Picture) => return self.picture_read(&answer),
            Some(Pending::Clip) => {
                let k = self.clip;
                self.clips[k] = answer.as_str().map(String::from);
                return nothing();
            }
            _ => return nothing(),
        };
        self.take_state(f, &answer);
        if let Some(x) = self.forms.get_mut(&f) {
            x.queue.extend(answer["events"].as_array().cloned().unwrap_or_default());
            if answer["close"].as_bool().unwrap_or(false) {
                x.queue.push(json!({ "event": "queryclose" }));
            }
        }
        self.pump(f)
    }
    fn finished(&mut self, token: u64, result: Value, params: Vec<Value>) -> Run<Outcome> {
        if token < FIRST_TOKEN {
            return self.app.finished(token, result, params);
        }
        match self.pending.remove(&token) {
            Some(Pending::Event(f, id, event, cancel, args)) => {
                if event == "keydown" {
                    // The page held the key back: it does what the macro made of it.
                    if args[2].is_string() {
                        let code = cancel.and_then(|k| self.cells.get(&k)).and_then(|v| v.to_i32().ok()).unwrap_or(0);
                        self.do_it(f, json!({ "control": id, "do": "key", "code": code, "was": args[0], "shift": args[1], "key": args[2] }));
                    }
                    return self.go_on(f);
                }
                let no = cancel.and_then(|k| self.cells.get(&k)).is_some_and(|v| v.to_bool().unwrap_or(false));
                if no && matches!(event.as_str(), "exit" | "beforeupdate") {
                    // The user stays in the control; what would have followed does not happen.
                    if let Some(x) = self.forms.get_mut(&f) {
                        x.queue.clear();
                        x.focus = Some(id);
                    }
                    self.touch(f);
                }
                if event == "keypress" {
                    // The page left the typing of this key to the macro.
                    let code = cancel.and_then(|k| self.cells.get(&k)).and_then(|v| v.to_i32().ok()).unwrap_or(0);
                    self.typed(f, id, code);
                }
                self.go_on(f)
            }
            Some(Pending::Close(f)) => {
                if params.first().is_some_and(|v| v.to_i32().unwrap_or(0) != 0) {
                    return self.go_on(f);
                }
                self.drop_form(f);
                nothing()
            }
            Some(Pending::Unload(f)) => {
                if params.first().is_none_or(|v| v.to_i32().unwrap_or(0) == 0) {
                    self.drop_form(f);
                }
                nothing()
            }
            _ => nothing(),
        }
    }
    fn events(&mut self) -> Vec<Event> {
        let mut list = std::mem::take(&mut self.queue);
        list.extend(self.app.events());
        list
    }
    fn gone(&mut self) -> Vec<HostRef> {
        std::mem::take(&mut self.closed)
    }
}

/// The design of a form module, read from its project.
pub fn from_project(p: &vba::project::Project, name: &str) -> Result<Form, String> {
    design::read(name, &|stream| p.designer(name, stream).map(<[u8]>::to_vec))
}
