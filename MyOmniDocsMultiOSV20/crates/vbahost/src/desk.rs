//! The open documents of an app for its macros: one host for each document, the collection of them
//! (Workbooks, Documents, Presentations) and their windows, and what goes from one to another.
//!
//! The document the macro belongs to is always there. Another one is asked for when a macro first
//! touches it (`{"kind":"attach"}`), opens it (`openDoc`) or makes it (`newDoc`): the page asks the
//! user, opens the file in a tab and gives its state back.

use crate::obj::{boolean, done, long, node, nothing, text, which, wrap, ArgsX, Kind, Which};
use crate::vbproject::{self, FileFor, Modules, Proj};
use serde_json::{json, Value as Json};
use std::any::Any;
use std::collections::HashMap;
use std::rc::Rc;
use vba::project::ModuleKind;
use vba::run::error::{RtError, Run};
use vba::run::objects::{HostObject, HostRef, Obj};
use vba::run::value::Value;
use vba::run::vm::{Access, Args, Event, Host, Outcome};

/// What an app's host tells about its documents.
pub trait DocHost: Host {
    /// Names in small letters: the collection, one of them, the active one, the macro's own.
    const ALL: &'static str;
    const ONE: &'static str;
    const ACTIVE: &'static str;
    const THIS: &'static str;
    fn root() -> HostRef;
    fn window() -> HostRef;
    fn blank() -> Self;
    /// The macros take steps back: what each of them changed is kept.
    fn watch_undo(&mut self) {}
    /// The document's name and folder.
    fn title(&self) -> (String, String);
    fn rename(&mut self, name: &str, path: &str);
    /// The document as the page has it now.
    fn take_state(&mut self, state: &Json) -> Result<(), String>;
    /// What was copied in another document goes to this one; `done`: it was pasted.
    fn clip_from(&mut self, other: &mut Self);
    fn clip_done(&mut self) {}
    /// A member of an object here with an argument that is in document `to`; None: the argument's value will do.
    fn send(&mut self, _obj: &HostRef, _name: &str, _args: &Args, _to: &mut Self) -> Option<Run<Outcome>> {
        None
    }
    /// A member here is set to an object of document `from`.
    fn receive(&mut self, _obj: &HostRef, _name: &str, _from: &mut Self, _value: &HostRef) -> Option<Run<()>> {
        None
    }
    /// Sheets copied without a place go to a new document: called with that document.
    fn to_new(&mut self, _obj: &HostRef, _cut: bool, _to: &mut Self) -> Run<()> {
        Err(RtError::new(438))
    }
    /// Calling the object without Before or After makes a new document.
    fn wants_new(&self, _obj: &HostRef, _name: &str, _args: &Args) -> bool {
        false
    }
}

/// An object and the document it is in.
pub struct Of {
    doc: usize,
    inner: HostRef,
}
impl HostObject for Of {
    fn type_name(&self) -> String {
        self.inner.type_name()
    }
    fn same(&self, other: &dyn HostObject) -> bool {
        other.as_any().downcast_ref::<Of>().is_some_and(|o| (o.doc == self.doc || self.type_name() == "Application") && self.inner.same(&*o.inner))
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// The collections over all documents.
#[derive(Clone, PartialEq, Debug)]
enum All {
    Docs(&'static str),
    Windows,
}
impl Kind for All {
    fn type_name(&self) -> String {
        match self {
            All::Docs(n) => n[..1].to_uppercase() + &n[1..],
            All::Windows => "Windows".into(),
        }
    }
}

/// One document.
pub struct Slot<H> {
    pub host: Option<H>,
    /// The page's name for it.
    pub key: String,
    pub name: String,
    pub path: String,
    /// The open workbook behind it.
    pub book: Option<u32>,
    /// The macros may work with it in this run and have its present state.
    pub ready: bool,
    pub gone: bool,
}

pub(crate) enum Then {
    Host(usize, u64),
    /// The document is there now: the call goes on.
    Attach(usize, HostRef, String, Args, Access),
    Open,
    Close(usize),
    ToNew(usize, HostRef, bool),
    /// The modules of a project are there now: the call goes on.
    Modules(Proj, String, Args),
    ModuleFile(FileFor),
    Nothing,
}

pub struct Desk<H: DocHost> {
    pub slots: Vec<Slot<H>>,
    pub active: usize,
    pending: HashMap<u64, Then>,
    next: u64,
    /// Where something was copied last.
    clip: Option<usize>,
    /// What the application was told (ScreenUpdating…), for documents that come later.
    settings: HashMap<String, Value>,
    /// What the page is asked to do without an answer (macros at a time, macros of keys).
    pub wishes: Vec<Json>,
    /// The user's name as the app's settings have it.
    pub user: String,
    /// The macros use Undo.
    pub undo: bool,
    /// The macro projects this run has looked into, by document.
    pub(crate) projects: HashMap<usize, Modules>,
}

/// Settings of the application every document's host hears of.
const SHARED: &[&str] = &["screenupdating", "displayalerts", "enableevents", "calculation"];
const PASTES: &[&str] = &["paste", "pastespecial", "pasteandformat", "pasteappendtable", "insert", "insertshiftdown", "insertcopiedcells"];

fn closed() -> RtError {
    RtError::say(-2147221080, "The document was closed.", "문서가 닫혔습니다.")
}
fn refused(answer: &Json) -> RtError {
    match answer["error"].as_str() {
        Some(e) => RtError::app(e.to_string()),
        None => RtError::say(70, "The user did not allow the macro to use this document.", "사용자가 이 문서의 사용을 허용하지 않았습니다."),
    }
}

impl<H: DocHost> Desk<H> {
    pub fn new(home: H) -> Desk<H> {
        let (name, path) = home.title();
        Desk { slots: vec![Slot { host: Some(home), key: String::new(), name, path, book: None, ready: true, gone: false }], active: 0, pending: HashMap::new(), next: 1, clip: None, settings: HashMap::new(), wishes: Vec::new(), user: String::new(), undo: false, projects: HashMap::new() }
    }
    /// The document the macros belong to.
    pub fn home(&mut self) -> &mut H {
        self.slots[0].host.as_mut().expect("the macros' own document")
    }

    /// The documents open in the app as a run begins: `[{key, name, path}]` without the macros' own.
    pub fn open_now(&mut self, list: &Json) {
        self.active = 0;
        self.clip = None;
        self.pending.clear();
        self.settings.clear();
        let Some(list) = list.as_array() else { return };
        for s in &mut self.slots[1..] {
            s.ready = false;
            s.gone |= !list.iter().any(|d| d["key"].as_str() == Some(&s.key));
            if s.gone {
                s.host = None;
            }
        }
        for d in list {
            let t = |k: &str| d[k].as_str().unwrap_or("").to_string();
            match self.slots.iter_mut().find(|s| s.key == t("key")) {
                Some(s) => (s.name, s.path) = (t("name"), t("path")),
                None => self.slots.push(Slot { host: None, key: t("key"), name: t("name"), path: t("path"), book: None, ready: false, gone: false }),
            }
        }
    }

    /// A document the page opened or handed over: `{key, name, path, book?, state?}`.
    pub fn attach(&mut self, d: &Json) -> Result<usize, String> {
        let t = |k: &str| d[k].as_str().unwrap_or("").to_string();
        let i = match self.slots.iter().position(|s| s.key == t("key")) {
            Some(i) => i,
            None => {
                self.slots.push(Slot { host: None, key: t("key"), name: t("name"), path: t("path"), book: None, ready: false, gone: false });
                self.slots.len() - 1
            }
        };
        if i == 0 {
            return Ok(0);
        }
        let s = &mut self.slots[i];
        (s.name, s.path, s.gone) = (t("name"), t("path"), false);
        s.book = d["book"].as_u64().map(|b| b as u32);
        if !s.ready {
            let h = s.host.get_or_insert_with(H::blank);
            h.rename(&s.name, &s.path);
            h.take_state(&d["state"])?;
            s.ready = true;
            if self.undo {
                h.watch_undo();
            }
            for (k, v) in self.settings.clone() {
                let _ = self.slots[i].host.as_mut().map(|h| h.put_global(&k, Args::default(), v, false));
            }
        }
        Ok(i)
    }

    /// Saved under another name.
    pub fn renamed(&mut self, d: &Json) {
        if let Some(s) = self.slots.iter_mut().find(|s| Some(s.key.as_str()) == d["key"].as_str()) {
            (s.name, s.path) = (d["name"].as_str().unwrap_or("").into(), d["path"].as_str().unwrap_or("").into());
            if let Some(h) = &mut s.host {
                h.rename(&s.name, &s.path);
            }
        }
    }

    pub(crate) fn wait(&mut self, question: Json, then: Then) -> Run<Outcome> {
        let t = self.next;
        self.next += 1;
        self.pending.insert(t, then);
        Ok(Outcome::Ask(question, t))
    }

    // ───────────────────────── objects in and out

    fn out(doc: usize, v: Value) -> Value {
        match v {
            Value::Object(Some(Obj::Host(h))) if !h.as_any().is::<Of>() && !h.as_any().is::<crate::obj::Node<All>>() => Value::obj(Obj::Host(Rc::new(Of { doc, inner: h }))),
            v => v,
        }
    }
    fn outcome(&mut self, doc: usize, o: Outcome) -> Run<Outcome> {
        Ok(match o {
            Outcome::Done(v) => Outcome::Done(Self::out(doc, v)),
            Outcome::Ask(mut q, t) => {
                if doc != 0 {
                    q["doc"] = json!(self.slots[doc].key);
                }
                // (A merge to a new document: that one is the active one then.)
                let then = if q["kind"] == "newDoc" { Then::Open } else { Then::Host(doc, t) };
                return self.wait(q, then);
            }
            o => o,
        })
    }
    /// A host object of this desk: its document and itself.
    fn of(h: &HostRef) -> Option<(usize, &HostRef)> {
        h.as_any().downcast_ref::<Of>().map(|o| (o.doc, &o.inner))
    }
    fn inside(v: &Value) -> Option<(usize, HostRef)> {
        match v {
            Value::Object(Some(Obj::Host(h))) => Self::of(h).map(|(d, h)| (d, h.clone())),
            Value::Object(Some(Obj::Instance(i))) => i.host.as_ref().and_then(Self::of).map(|(d, h)| (d, h.clone())),
            _ => None,
        }
    }
    /// The document a call goes to: the active one for the application's own members.
    fn at(&self, doc: usize, inner: &HostRef) -> usize {
        if inner.type_name() == "Application" || inner.type_name() == "WorksheetFunction" { self.active } else { doc }
    }

    /// Two documents' hosts at once.
    fn two<T>(&mut self, a: usize, b: usize, f: impl FnOnce(&mut H, &mut H) -> T) -> Run<T> {
        let mut x = self.slots[a].host.take().ok_or_else(closed)?;
        let r = self.slots[b].host.as_mut().map(|y| f(&mut x, y));
        self.slots[a].host = Some(x);
        r.ok_or_else(closed)
    }

    /// The arguments as the host of document `doc` knows them; objects elsewhere become their values.
    fn args_for(&mut self, doc: usize, a: Args) -> Run<Args> {
        let mut out = Args::default();
        for v in a.pos {
            out.pos.push(self.arg(doc, v)?);
        }
        for (n, v) in a.named {
            out.named.push((n, self.arg(doc, v)?));
        }
        Ok(out)
    }
    fn arg(&mut self, doc: usize, v: Value) -> Run<Value> {
        match Self::inside(&v) {
            Some((d, h)) if d == doc => Ok(Value::obj(Obj::Host(h))),
            Some((d, h)) => {
                if !self.slots[d].ready {
                    return Err(closed());
                }
                match self.slots[d].host.as_mut().ok_or_else(closed)?.call(&h, "", Args::default(), Access::Get)? {
                    Outcome::Done(v) if !v.is_object() => Ok(v),
                    _ => Err(RtError::new(13)),
                }
            }
            None => Ok(v),
        }
    }

    fn root_of(&self, i: usize) -> Value {
        Self::out(i, Value::obj(Obj::Host(H::root())))
    }
    fn window_of(&self, i: usize) -> Value {
        Self::out(i, Value::obj(Obj::Host(H::window())))
    }
    fn list(&self) -> Vec<usize> {
        (0..self.slots.len()).filter(|i| !self.slots[*i].gone).collect()
    }
    fn find(&self, v: &Value) -> Run<usize> {
        if let Some((d, _)) = Self::inside(v) {
            return Ok(d);
        }
        let list = self.list();
        match which(v)? {
            Which::At(i) => list.get(i).copied(),
            Which::Name(n) => {
                let n = n.rsplit(['\\', '/']).next().unwrap_or(&n).to_string();
                let same = |i: &&usize| {
                    let name = self.slots[**i].name.to_lowercase();
                    name == n || name.rsplit_once('.').is_some_and(|(stem, _)| stem == n)
                };
                list.iter().find(same).copied()
            }
        }
        .ok_or_else(|| RtError::new(9))
    }

    // ───────────────────────── the application's members that mean all documents

    fn over_all(&mut self, name: &str, a: &Args) -> Option<Run<Outcome>> {
        if name == H::ALL {
            return Some(if a.is_empty() { done(wrap(All::Docs(H::ALL))) } else { self.all_call(&All::Docs(H::ALL), "item", a.clone()) });
        }
        if name == H::ACTIVE {
            return Some(done(self.root_of(self.active)));
        }
        if name == H::THIS {
            return Some(done(self.root_of(0)));
        }
        match name {
            "windows" => Some(if a.is_empty() { done(wrap(All::Windows)) } else { self.all_call(&All::Windows, "item", a.clone()) }),
            "username" | "userinitials" if !self.user.is_empty() => Some(text(&if name == "username" { self.user.clone() } else { self.user.split_whitespace().filter_map(|w| w.chars().next()).collect() })),
            "ontime" | "onkey" => Some(self.later(name, a)),
            "quit" => Some(self.wait(json!({ "kind": "quit" }), Then::Nothing)),
            "vbe" => Some(done(wrap(Proj::Editor(self.active)))),
            "sendkeys" => {
                let keys = match a.get(0, "keys").ok_or_else(|| RtError::new(449)).and_then(|v| v.to_text()) { Ok(k) => k.to_string(), Err(e) => return Some(Err(e)) };
                Some(self.wait(json!({ "kind": "act", "what": "keys", "text": keys }), Then::Nothing))
            }
            // GetObject with a path: the document in that file.
            "getobject" => {
                let path = a.need(0, "pathname").and_then(|v| v.to_text()).map(|t| t.to_string());
                let name = path.as_ref().map(|p| p.rsplit(['\\', '/']).next().unwrap_or(p).to_string());
                Some(match path.clone() {
                    Ok(p) => match name.ok().and_then(|n| self.find(&Value::str(&n)).ok()) {
                        Some(d) => done(self.root_of(d)),
                        None => self.wait(json!({ "kind": "openDoc", "path": p, "password": null, "readOnly": null }), Then::Open),
                    },
                    Err(e) => Err(e),
                })
            }
            _ => None,
        }
    }

    /// A macro that the page starts at a time or with a key, as long as the document is open.
    fn later(&mut self, name: &str, a: &Args) -> Run<Outcome> {
        let first = self.arg(0, a.get(0, if name == "onkey" { "key" } else if H::ONE == "document" { "when" } else { "earliesttime" }).ok_or_else(|| RtError::new(449))?)?;
        let proc = a.get(1, if H::ONE == "document" { "name" } else { "procedure" }).map(|v| v.to_text().map(|t| t.to_string())).transpose()?;
        if name == "onkey" {
            self.wishes.push(json!({ "kind": "onkey", "key": first.to_text()?.to_string(), "macro": proc }));
            return nothing();
        }
        let proc = proc.filter(|p| !p.is_empty()).ok_or_else(|| RtError::new(449))?;
        let (now, at) = (vba::run::clock(), first.to_date()?);
        // A time alone means today, or tomorrow when it is past.
        let at = if at >= 1.0 { at } else if now.fract() <= at + 0.5 / 86_400.0 { now.floor() + at } else { now.floor() + 1.0 + at };
        let schedule = H::ONE == "document" || a.flag(3, "schedule")?.unwrap_or(true);
        self.wishes.push(json!({ "kind": "ontime", "at": at, "macro": proc, "schedule": schedule }));
        nothing()
    }

    fn all_call(&mut self, n: &All, name: &str, a: Args) -> Run<Outcome> {
        let windows = *n == All::Windows;
        match name {
            "count" => long(self.list().len() as i64),
            "item" | "" => {
                let i = self.find(&a.need(0, "index")?)?;
                done(if windows { self.window_of(i) } else { self.root_of(i) })
            }
            "application" | "parent" => self.slots[0].host.as_mut().ok_or_else(closed)?.call_global("application", Args::default(), Access::Get).and_then(|o| self.outcome(0, o)),
            "add" if !windows => {
                // A template by its path, or a number for the kind of sheet.
                let from = a.get(0, "template").filter(|v| matches!(v, Value::Str(s) if !s.is_empty())).map(|v| v.to_text()).transpose()?;
                self.wait(json!({ "kind": "newDoc", "path": from.map(|t| t.to_string()) }), Then::Open)
            }
            "open" | "opentext" | "openxml" | "open2007" | "opennorepairdialog" if !windows => {
                let path = a.text(0, "filename")?.filter(|p| !p.is_empty()).ok_or_else(|| RtError::new(449))?;
                let at = if H::ONE == "workbook" { (4, "password", 2) } else if H::ONE == "document" { (4, "passworddocument", 2) } else { (99, "password", 1) };
                let password = if name == "opentext" { None } else { a.text(at.0, at.1)? };
                let mut q = json!({ "kind": "openDoc", "path": path, "password": password, "readOnly": if name == "opentext" { None } else { a.flag(at.2, "readonly")? } });
                if name == "opentext" {
                    let flag = |i: usize, n: &str| a.flag(i, n).map(|f| f.unwrap_or(false));
                    let other = a.text(12, "otherchar")?.filter(|_| flag(11, "other").unwrap_or(false));
                    q["text"] = json!({ "codePage": a.int(1, "origin")?, "startRow": a.int(2, "startrow")?, "tab": flag(6, "tab")?, "semicolon": flag(7, "semicolon")?, "comma": flag(8, "comma")?, "space": flag(9, "space")?, "other": other, "quote": a.int(4, "textqualifier")?, "consecutive": flag(5, "consecutivedelimiter")? });
                }
                self.wait(q, Then::Open)
            }
            "save" if !windows => self.wait(json!({ "kind": "saveAll" }), Then::Nothing),
            "close" if !windows => self.wait(json!({ "kind": "closeAll" }), Then::Nothing),
            "arrange" if windows => nothing(),
            _ => Err(RtError::no_member(&n.type_name(), name)),
        }
    }

    /// What a document says although the macros may not work with it yet.
    fn outside(&mut self, doc: usize, inner: &HostRef, name: &str, a: &Args) -> Option<Run<Outcome>> {
        let ty = inner.type_name().to_lowercase();
        let window = inner.same(&*H::window());
        if ty != H::ONE && !window {
            return None;
        }
        let s = &self.slots[doc];
        match name {
            "" | "name" | "caption" => Some(text(&s.name)),
            "path" if !window => Some(text(&s.path)),
            "fullname" if !window => {
                let sep = if s.path.contains('\\') { "\\" } else { "/" };
                Some(text(&if s.path.is_empty() { s.name.clone() } else { format!("{}{sep}{}", s.path.trim_end_matches(sep), s.name) }))
            }
            "close" => {
                // The DOCX layout's numbers: 0 do not save, -1 save, -2 ask; a workbook's True or False.
                let save = match a.get(0, "savechanges") {
                    None => Ok(None),
                    Some(v) => v.to_i32().map(|n| match n { 0 => Some(false), -2 => None, _ => Some(true) }),
                };
                let file = match a.text(1, "filename") { Ok(f) => f, Err(e) => return Some(Err(e)) };
                let key = s.key.clone();
                Some(save.and_then(|save| self.wait(json!({ "kind": "closeDoc", "doc": key, "home": doc == 0, "save": save, "name": file }), Then::Close(doc))))
            }
            _ => None,
        }
    }

    fn call_in(&mut self, doc: usize, inner: &HostRef, name: &str, args: Args, access: Access) -> Run<Outcome> {
        let app = inner.type_name() == "Application";
        if app {
            if let Some(r) = self.over_all(name, &args) {
                return r;
            }
        }
        let doc = self.at(doc, inner);
        if self.slots[doc].gone {
            return Err(closed());
        }
        if !app {
            if let Some(r) = self.outside(doc, inner, name, &args) {
                return r;
            }
        }
        if let Some(r) = self.project_of(doc, &inner.type_name(), name) {
            return r;
        }
        if !self.slots[doc].ready {
            let q = json!({ "kind": "attach", "doc": self.slots[doc].key, "name": self.slots[doc].name });
            return self.wait(q, Then::Attach(doc, inner.clone(), name.to_string(), args, access));
        }
        if name == "activate" && (matches!(inner.type_name().as_str(), "Worksheet") || inner.type_name().to_lowercase() == H::ONE || inner.same(&*H::window())) {
            self.active = doc;
        }
        if matches!(name, "copy" | "cut" | "copypicture") {
            self.clip = Some(doc);
        }
        if self.slots[doc].host.as_ref().is_some_and(|h| h.wants_new(inner, name, &args)) {
            return self.wait(json!({ "kind": "newDoc", "path": null }), Then::ToNew(doc, inner.clone(), name == "move"));
        }
        // An argument in another document.
        let far = args.pos.iter().chain(args.named.iter().map(|x| &x.1)).find_map(|v| Self::inside(v).filter(|x| x.0 != doc));
        if let Some((to, _)) = far {
            if !self.slots[to].ready {
                return Err(closed());
            }
            let mut plain = Args::default();
            let strip = |v: &Value| Self::inside(v).map_or(v.clone(), |(_, h)| Value::obj(Obj::Host(h)));
            plain.pos = args.pos.iter().map(strip).collect();
            plain.named = args.named.iter().map(|(n, v)| (n.clone(), strip(v))).collect();
            if let Some(r) = self.two(doc, to, |x, y| x.send(inner, name, &plain, y))? {
                return r.and_then(|o| self.outcome(to, o));
            }
        }
        let args = self.args_for(doc, args)?;
        let from = self.clip.filter(|c| *c != doc && PASTES.contains(&name) && self.slots[*c].ready);
        if let Some(c) = from {
            self.two(doc, c, |x, y| x.clip_from(y))?;
        }
        let h = self.slots[doc].host.as_mut().ok_or_else(closed)?;
        let r = h.call(inner, name, args, access);
        if from.is_some() {
            h.clip_done();
        }
        r.and_then(|o| self.outcome(doc, o))
    }
}

impl<H: DocHost> Host for Desk<H> {
    fn constant(&self, name: &str) -> Option<Value> {
        self.slots[0].host.as_ref()?.constant(name)
    }
    fn global(&self, name: &str) -> bool {
        name == "windows" || self.slots[0].host.as_ref().is_some_and(|h| h.global(name))
    }
    fn me_member(&self, module: &str, kind: ModuleKind, name: &str) -> bool {
        self.slots[0].host.as_ref().is_some_and(|h| h.me_member(module, kind, name))
    }
    fn is_type(&self, name: &str) -> bool {
        vbproject::TYPES.contains(&vbproject::bare(name)) || self.slots[0].host.as_ref().is_some_and(|h| h.is_type(name))
    }
    fn document(&mut self, module: &str, kind: ModuleKind) -> Option<HostRef> {
        let inner = self.home().document(module, kind)?;
        Some(Rc::new(Of { doc: 0, inner }))
    }
    fn call_global(&mut self, name: &str, args: Args, access: Access) -> Run<Outcome> {
        if let Some(r) = self.over_all(name, &args) {
            return r;
        }
        let d = self.active;
        let args = self.args_for(d, args)?;
        let o = self.slots[d].host.as_mut().ok_or_else(closed)?.call_global(name, args, access)?;
        self.outcome(d, o)
    }
    fn put_global(&mut self, name: &str, args: Args, value: Value, set: bool) -> Run<()> {
        let d = self.active;
        let args = self.args_for(d, args)?;
        let value = self.arg(d, value)?;
        self.slots[d].host.as_mut().ok_or_else(closed)?.put_global(name, args, value, set)
    }
    fn call(&mut self, obj: &HostRef, name: &str, args: Args, access: Access) -> Run<Outcome> {
        if let Ok(n) = node::<All>(obj) {
            return self.all_call(&n, name, args);
        }
        if let Some(n) = vbproject::of(obj) {
            return self.project_call(&n, name, args);
        }
        let (doc, inner) = Self::of(obj).map(|(d, h)| (d, h.clone())).ok_or_else(|| RtError::new(438))?;
        self.call_in(doc, &inner, name, args, access)
    }
    fn takes_object(&self, obj: &HostRef, name: &str) -> bool {
        Self::of(obj).is_some_and(|(_, h)| self.slots[0].host.as_ref().is_some_and(|x| x.takes_object(h, name)))
    }
    fn put(&mut self, obj: &HostRef, name: &str, args: Args, value: Value, set: bool) -> Run<()> {
        if let Some(n) = vbproject::of(obj) {
            return self.project_put(&n, name, value);
        }
        let (doc, inner) = Self::of(obj).map(|(d, h)| (d, h.clone())).ok_or_else(|| RtError::new(438))?;
        let d = self.at(doc, &inner);
        let app = inner.type_name() == "Application";
        if app && SHARED.contains(&name) {
            for s in self.slots.iter_mut().filter(|s| s.ready) {
                if let Some(h) = &mut s.host {
                    h.put(&inner, name, args.clone(), value.clone(), set)?;
                }
            }
            self.settings.insert(name.to_string(), value);
            return Ok(());
        }
        if app && name == "cutcopymode" {
            self.clip = None;
        }
        if !self.slots[d].ready {
            return Err(if self.slots[d].gone { closed() } else { refused(&Json::Null) });
        }
        let args = self.args_for(d, args)?;
        if let Some((from, v)) = Self::inside(&value).filter(|x| x.0 != d && self.slots[x.0].ready) {
            if let Some(r) = self.two(d, from, |x, y| x.receive(&inner, name, y, &v))? {
                return r;
            }
        }
        let value = self.arg(d, value)?;
        self.slots[d].host.as_mut().ok_or_else(closed)?.put(&inner, name, args, value, set)
    }
    fn count(&mut self, obj: &HostRef) -> Run<usize> {
        if node::<All>(obj).is_ok() {
            return Ok(self.list().len());
        }
        if let Some(n) = vbproject::of(obj) {
            return self.project_count(&n);
        }
        let (doc, inner) = Self::of(obj).ok_or_else(|| RtError::new(438))?;
        if !self.slots[doc].ready {
            return Err(refused(&Json::Null));
        }
        self.slots[doc].host.as_mut().ok_or_else(closed)?.count(inner)
    }
    fn item(&mut self, obj: &HostRef, i: usize) -> Run<Value> {
        if let Ok(n) = node::<All>(obj) {
            let d = self.list().get(i).copied().ok_or_else(|| RtError::new(9))?;
            return Ok(if n == All::Windows { self.window_of(d) } else { self.root_of(d) });
        }
        if let Some(n) = vbproject::of(obj) {
            return self.project_item(&n, i);
        }
        let (doc, inner) = Self::of(obj).ok_or_else(|| RtError::new(438))?;
        let v = self.slots[doc].host.as_mut().ok_or_else(closed)?.item(inner, i)?;
        Ok(Self::out(doc, v))
    }
    fn matches(&self, obj: &HostRef, ty: &str) -> bool {
        if let Ok(n) = node::<All>(obj) {
            let ty = ty.rsplit('.').next().unwrap_or(ty);
            return n.type_name().eq_ignore_ascii_case(ty);
        }
        if let Some(n) = vbproject::of(obj) {
            return n.type_name().eq_ignore_ascii_case(vbproject::bare(ty));
        }
        Self::of(obj).is_some_and(|(_, h)| self.slots[0].host.as_ref().is_some_and(|x| x.matches(h, ty)))
    }
    fn create(&mut self, class: &str) -> Option<Value> {
        self.home().create(class).map(|v| Self::out(0, v))
    }
    fn answer(&mut self, token: u64, answer: Json) -> Run<Outcome> {
        match self.pending.remove(&token) {
            Some(Then::Host(d, t)) => {
                let o = self.slots[d].host.as_mut().ok_or_else(closed)?.answer(t, answer)?;
                self.outcome(d, o)
            }
            Some(Then::Attach(d, h, name, args, access)) => {
                if answer["key"].is_null() || !self.slots[d].ready {
                    return Err(refused(&answer));
                }
                self.call_in(d, &h, &name, args, access)
            }
            Some(Then::Open) => match self.slots.iter().position(|s| Some(s.key.as_str()) == answer["key"].as_str()) {
                Some(d) => {
                    self.active = d;
                    done(self.root_of(d))
                }
                None => Err(refused(&answer)),
            },
            Some(Then::Close(d)) => {
                if answer.as_bool() != Some(true) {
                    return boolean(false);
                }
                if d != 0 {
                    let s = &mut self.slots[d];
                    (s.host, s.ready, s.gone) = (None, false, true);
                    if self.active == d {
                        self.active = 0;
                    }
                }
                boolean(true)
            }
            Some(Then::ToNew(from, h, cut)) => {
                let Some(d) = self.slots.iter().position(|s| Some(s.key.as_str()) == answer["key"].as_str()) else { return Err(refused(&answer)) };
                self.two(from, d, |x, y| x.to_new(&h, cut, y))??;
                self.active = d;
                nothing()
            }
            Some(Then::Modules(n, name, args)) => {
                let d = match &n { Proj::Project(d) | Proj::Parts(d) | Proj::References(d) | Proj::Editor(d) | Proj::Part(d, _) | Proj::Code(d, _) => *d };
                self.took_modules(d, &answer)?;
                self.project_call(&n, &name, args)
            }
            Some(Then::ModuleFile(what)) => self.module_file(what, &answer),
            Some(Then::Nothing) => nothing(),
            None => nothing(),
        }
    }
    fn finished(&mut self, _token: u64, result: Value, _params: Vec<Value>) -> Run<Outcome> {
        done(result)
    }
    fn events(&mut self) -> Vec<Event> {
        // Only the macros' own document has handlers.
        let list = self.home().events();
        self.events_out(list)
    }
}

impl<H: DocHost> Desk<H> {
    /// Something the application tells: another document was made or opened.
    pub fn app_events(&mut self, name: &str, key: &str) -> Vec<Event> {
        let Some(d) = self.slots.iter().position(|s| s.key == key && !s.gone) else { return Vec::new() };
        let Ok(Outcome::Done(Value::Object(Some(Obj::Host(source))))) = self.home().call_global("application", Args::default(), Access::Get).and_then(|o| self.outcome(0, o)) else { return Vec::new() };
        vec![Event { source, prefix: "application".into(), name: name.to_string().into(), args: vec![self.root_of(d)], token: None }]
    }

    /// Events of the macros' own document as the interpreter hears them.
    pub fn events_out(&self, list: Vec<Event>) -> Vec<Event> {
        list.into_iter().map(|e| Event { source: Rc::new(Of { doc: 0, inner: e.source }), args: e.args.into_iter().map(|v| Self::out(0, v)).collect(), ..e }).collect()
    }
}
