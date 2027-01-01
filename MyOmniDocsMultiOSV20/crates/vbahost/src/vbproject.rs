//! The macro project as an object (VBProject): its modules and their lines. The page gives the modules
//! when the user's settings let macros see them (`{"kind":"modules"}`), and puts the changed ones into
//! the project when the run is over: what runs stays as it is.

use crate::desk::{Desk, DocHost, Then};
use crate::obj::{boolean, done, long, node, nothing, text, which, wrap, ArgsX, Kind, Which};
use serde_json::{json, Value as Json};
use vba::run::error::{RtError, Run};
use vba::run::objects::{HostRef, Obj};
use vba::run::value::Value;
use vba::run::vm::{Args, Outcome};

/// (The number is the document's place on the desk.)
#[derive(Clone, PartialEq, Debug)]
pub enum Proj {
    Project(usize),
    Parts(usize),
    /// A module by the number it was read with.
    Part(usize, u32),
    Code(usize, u32),
    References(usize),
    /// The editor, as far as macros ask it for the project.
    Editor(usize),
}
impl Kind for Proj {
    fn type_name(&self) -> String {
        match self {
            Proj::Project(_) => "VBProject",
            Proj::Parts(_) => "VBComponents",
            Proj::Part(..) => "VBComponent",
            Proj::Code(..) => "CodeModule",
            Proj::References(_) => "References",
            Proj::Editor(_) => "VBE",
        }
        .into()
    }
}
impl Proj {
    fn doc(&self) -> usize {
        match self {
            Proj::Project(d) | Proj::Parts(d) | Proj::References(d) | Proj::Editor(d) | Proj::Part(d, _) | Proj::Code(d, _) => *d,
        }
    }
}

/// The types code names for them.
pub const TYPES: &[&str] = &["vbproject", "vbcomponents", "vbcomponent", "codemodule", "references", "reference", "vbe"];
pub fn bare(ty: &str) -> &str {
    ty.strip_prefix("vbide.").unwrap_or(ty)
}

pub struct Module {
    id: u32,
    name: String,
    /// Its name in the project; "": the macro made it.
    was: String,
    kind: String,
    lines: Vec<String>,
    design: Json,
}
#[derive(Default)]
pub struct Modules {
    name: String,
    list: Vec<Module>,
    next: u32,
}

/// What a file is read or written for.
pub enum FileFor {
    /// A module of its own.
    Import(usize),
    /// Lines for a module.
    Add(usize, u32),
    Written,
}

fn lines_of(t: &str) -> Vec<String> {
    let t = t.replace("\r\n", "\n").replace('\r', "\n");
    let t = t.strip_suffix('\n').unwrap_or(&t);
    if t.is_empty() { Vec::new() } else { t.split('\n').map(String::from).collect() }
}

/// The procedure a line begins: its name in small letters and its kind (0 Sub or Function, 1 Let, 2 Set, 3 Get).
fn begins(line: &str) -> Option<(String, i32)> {
    let mut w = line.split(|c: char| c.is_whitespace() || matches!(c, '(' | ')')).filter(|w| !w.is_empty()).map(|w| w.to_lowercase()).skip_while(|w| matches!(w.as_str(), "public" | "private" | "friend" | "static"));
    let kind = match w.next()?.as_str() {
        "sub" | "function" => 0,
        "property" => match w.next()?.as_str() { "let" => 1, "set" => 2, "get" => 3, _ => return None },
        _ => return None,
    };
    Some((w.next()?.trim_end_matches(['$', '%', '&', '!', '#', '@']).to_string(), kind))
}
fn ends(line: &str) -> bool {
    let w: Vec<String> = line.split_whitespace().take(2).map(str::to_lowercase).collect();
    w.len() == 2 && w[0] == "end" && matches!(w[1].as_str(), "sub" | "function" | "property")
}
/// The lines before the first procedure (the comments right above it belong to it).
fn declarations(l: &[String]) -> usize {
    let Some(first) = l.iter().position(|x| begins(x).is_some()) else { return l.len() };
    (0..first).rev().find(|i| !l[*i].trim().is_empty() && !l[*i].trim_start().starts_with('\'')).map_or(0, |i| i + 1)
}
struct Proc {
    /// From 0: where it starts with the comments above it, where its first line is, behind its last line.
    from: usize,
    body: usize,
    to: usize,
    name: String,
    kind: i32,
}
fn procedures(l: &[String]) -> Vec<Proc> {
    let mut out: Vec<Proc> = Vec::new();
    let mut at = declarations(l);
    while let Some(body) = (at..l.len()).find(|i| begins(&l[*i]).is_some()) {
        let (name, kind) = begins(&l[body]).unwrap_or_default();
        let to = (body..l.len()).find(|i| ends(&l[*i])).map_or(l.len(), |i| i + 1);
        out.push(Proc { from: at, body, to, name, kind });
        at = to;
    }
    // Empty lines at the end belong to the last one.
    if let Some(p) = out.last_mut() {
        p.to = l.len();
    }
    out
}

fn no_item() -> RtError {
    RtError::new(9)
}

impl<H: DocHost> Desk<H> {
    /// The project of a document, if a member means that.
    pub(crate) fn project_of(&self, doc: usize, ty: &str, name: &str) -> Option<Run<Outcome>> {
        (ty.to_lowercase() == H::ONE && name == "vbproject").then(|| done(wrap(Proj::Project(doc))))
    }

    /// The modules a document's macros have.
    pub(crate) fn took_modules(&mut self, doc: usize, a: &Json) -> Run<()> {
        let Some(list) = a["modules"].as_array() else {
            return Err(RtError::app(a["error"].as_str().map_or_else(|| "The macro project is not open to macros.".to_string(), String::from)));
        };
        let t = |m: &Json, k: &str| m[k].as_str().unwrap_or("").to_string();
        let list: Vec<Module> = list.iter().enumerate().map(|(i, m)| Module { id: i as u32, name: t(m, "name"), was: t(m, "name"), kind: t(m, "kind"), lines: lines_of(&t(m, "code")), design: Json::Null }).collect();
        let next = list.len() as u32;
        self.projects.insert(doc, Modules { name: t(a, "name"), list, next });
        Ok(())
    }

    fn modules(&mut self, doc: usize) -> Run<&mut Modules> {
        self.projects.get_mut(&doc).ok_or_else(no_item)
    }
    fn module(&mut self, doc: usize, id: u32) -> Run<&mut Module> {
        self.modules(doc)?.list.iter_mut().find(|m| m.id == id).ok_or_else(no_item)
    }

    /// The page keeps the modules as they are now for the end of the run.
    fn modules_changed(&mut self, doc: usize) -> Run<()> {
        let list: Vec<Json> = self
            .modules(doc)?
            .list
            .iter()
            .map(|m| {
                let mut x = json!({ "name": m.name, "was": m.was, "kind": m.kind, "code": m.lines.iter().map(|l| format!("{l}\r\n")).collect::<String>() });
                if m.design.is_array() {
                    x["design"] = m.design.clone();
                }
                x
            })
            .collect();
        let key = if doc == 0 { Json::Null } else { json!(self.slots[doc].key) };
        self.wishes.retain(|w| !(w["kind"] == "modules" && w["doc"] == key));
        self.wishes.push(json!({ "kind": "modules", "doc": key, "modules": list }));
        Ok(())
    }

    fn add_module(&mut self, doc: usize, name: Option<&str>, kind: &str, lines: Vec<String>) -> Run<Outcome> {
        let m = self.modules(doc)?;
        let taken = |n: &str| m.list.iter().any(|x| x.name.eq_ignore_ascii_case(n));
        let stem = match kind { "class" => "Class", "form" => "UserForm", _ => "Module" };
        let name = match name.filter(|n| !n.is_empty() && !taken(n)) {
            Some(n) => n.to_string(),
            None => (1..).map(|i| format!("{}{i}", name.unwrap_or(stem))).find(|n| !taken(n)).unwrap_or_default(),
        };
        let design = if kind == "form" { crate::forms::draft::of(&crate::forms::Form::new(&name)) } else { Json::Null };
        let id = m.next;
        m.next += 1;
        m.list.push(Module { id, name, was: String::new(), kind: kind.into(), lines, design });
        self.modules_changed(doc)?;
        done(wrap(Proj::Part(doc, id)))
    }

    pub(crate) fn project_call(&mut self, n: &Proj, name: &str, a: Args) -> Run<Outcome> {
        let d = n.doc();
        if !self.projects.contains_key(&d) && !matches!(n, Proj::Editor(_)) {
            let q = json!({ "kind": "modules", "doc": if d == 0 { Json::Null } else { json!(self.slots[d].key) } });
            return self.wait(q, Then::Modules(n.clone(), name.to_string(), a));
        }
        match n {
            Proj::Editor(_) => match name {
                "activevbproject" => done(wrap(Proj::Project(d))),
                "vbprojects" => done(wrap(Proj::Project(d))),
                _ => Err(RtError::no_member("VBE", name)),
            },
            Proj::Project(_) => match name {
                "name" | "" => text(&self.modules(d)?.name.clone()),
                "vbcomponents" => if a.is_empty() { done(wrap(Proj::Parts(d))) } else { self.project_call(&Proj::Parts(d), "item", a) },
                "references" => done(wrap(Proj::References(d))),
                "protection" => long(0),
                "type" => long(100),
                "mode" => long(0),
                "saved" => boolean(true),
                "description" | "filename" | "helpfile" => text(""),
                "vbe" => done(wrap(Proj::Editor(d))),
                _ => Err(RtError::no_member("VBProject", name)),
            },
            // (Nothing is added to what macros can use here.)
            Proj::References(_) => match name {
                "count" => long(0),
                _ => Err(RtError::no_member("References", name)),
            },
            Proj::Parts(_) => match name {
                "count" => long(self.modules(d)?.list.len() as i64),
                "item" | "" => {
                    let w = which(&a.need(0, "index")?)?;
                    let list = &self.modules(d)?.list;
                    let m = match w {
                        Which::At(i) => list.get(i),
                        Which::Name(n) => list.iter().find(|m| m.name.to_lowercase() == n),
                    };
                    let id = m.ok_or_else(no_item)?.id;
                    done(wrap(Proj::Part(d, id)))
                }
                "add" => {
                    let kind = match a.need(0, "componenttype")?.to_i32()? { 1 => "module", 2 => "class", 3 => "form", _ => return Err(RtError::new(5)) };
                    self.add_module(d, None, kind, Vec::new())
                }
                "remove" => {
                    let Some(Value::Object(Some(Obj::Host(h)))) = a.get(0, "vbcomponent") else { return Err(RtError::new(13)) };
                    let Proj::Part(at, id) = node::<Proj>(&h)? else { return Err(RtError::new(13)) };
                    if at != d || self.module(d, id)?.kind == "document" {
                        return Err(RtError::new(5));
                    }
                    self.modules(d)?.list.retain(|m| m.id != id);
                    self.modules_changed(d)?;
                    nothing()
                }
                "import" => {
                    let path = a.need(0, "filename")?.to_text()?.to_string();
                    self.wait(json!({ "kind": "open", "path": path, "append": false }), Then::ModuleFile(FileFor::Import(d)))
                }
                "parent" => done(wrap(Proj::Project(d))),
                _ => Err(RtError::no_member("VBComponents", name)),
            },
            Proj::Part(_, id) => match name {
                "name" | "" => text(&self.module(d, *id)?.name.clone()),
                "type" => long(match self.module(d, *id)?.kind.as_str() { "module" => 1, "class" => 2, "form" => 3, _ => 100 }),
                "codemodule" => done(wrap(Proj::Code(d, *id))),
                "collection" => done(wrap(Proj::Parts(d))),
                "saved" => boolean(true),
                "activate" => nothing(),
                "export" => {
                    let path = a.need(0, "filename")?.to_text()?.to_string();
                    let m = self.module(d, *id)?;
                    let head = if m.kind == "module" { String::new() } else { "VERSION 1.0 CLASS\r\nBEGIN\r\n  MultiUse = -1  'True\r\nEND\r\n".into() };
                    let t = format!("{head}Attribute VB_Name = \"{}\"\r\n{}", m.name, m.lines.iter().map(|l| format!("{l}\r\n")).collect::<String>());
                    self.wait(json!({ "kind": "save", "path": path, "text": t }), Then::ModuleFile(FileFor::Written))
                }
                _ => Err(RtError::no_member("VBComponent", name)),
            },
            Proj::Code(_, id) => self.code_call(d, *id, name, a),
        }
    }

    fn code_call(&mut self, d: usize, id: u32, name: &str, a: Args) -> Run<Outcome> {
        let at = |i: usize, n: &str| -> Run<usize> { usize::try_from(a.need(i, n)?.to_i32()?).ok().filter(|x| *x > 0).ok_or_else(|| RtError::new(5)) };
        let kind = |i: usize| a.get(i, "prockind").map_or(Ok(0), |v| v.to_i32());
        let m = self.module(d, id)?;
        let mut reads = true;
        let out = match name {
            "name" | "" => text(&m.name.clone()),
            "parent" => done(wrap(Proj::Part(d, id))),
            "countoflines" => long(m.lines.len() as i64),
            "countofdeclarationlines" => long(declarations(&m.lines) as i64),
            "lines" => {
                let from = at(0, "startline")? - 1;
                let n = a.int(1, "count")?.unwrap_or(1).max(0) as usize;
                if from >= m.lines.len() && n > 0 {
                    return Err(no_item());
                }
                text(&m.lines[from.min(m.lines.len())..from.saturating_add(n).min(m.lines.len())].join("\r\n"))
            }
            "procofline" => {
                let l = at(0, "line")? - 1;
                let p = procedures(&m.lines);
                let found = p.iter().find(|p| p.from <= l && l < p.to);
                // The name as it is written.
                let shown = found.map(|p| {
                    let line = &m.lines[p.body];
                    let i = line.to_lowercase().find(&p.name).unwrap_or(0);
                    line.get(i..i + p.name.len()).unwrap_or(&p.name).to_string()
                });
                text(&shown.unwrap_or_default())
            }
            "procstartline" | "procbodyline" | "proccountlines" => {
                let want = a.need(0, "procname")?.to_text()?.to_lowercase();
                let k = kind(1)?;
                let p = procedures(&m.lines).into_iter().find(|p| p.name == want && p.kind == k).ok_or_else(|| RtError::new(35))?;
                long(match name { "procstartline" => p.from + 1, "procbodyline" => p.body + 1, _ => p.to - p.from } as i64)
            }
            "find" => {
                let want = a.need(0, "target")?.to_text()?.to_string();
                let same = a.flag(6, "matchcase")?.unwrap_or(false);
                let low = |t: &str| if same { t.to_string() } else { t.to_lowercase() };
                let from = a.int(1, "startline")?.unwrap_or(1).max(1) as usize - 1;
                let to = a.int(3, "endline")?.filter(|n| *n > 0).map_or(m.lines.len(), |n| n as usize).min(m.lines.len());
                boolean(m.lines.get(from..to.max(from)).is_some_and(|l| l.iter().any(|x| low(x).contains(&low(&want)))))
            }
            _ => {
                match name {
                    "insertlines" => {
                        let i = (at(0, "line")? - 1).min(m.lines.len());
                        let new = lines_of(&a.need(1, "string")?.to_text()?);
                        m.lines.splice(i..i, new);
                    }
                    "deletelines" => {
                        let from = at(0, "startline")? - 1;
                        let n = a.int(1, "count")?.unwrap_or(1).max(0) as usize;
                        if from + n > m.lines.len() {
                            return Err(no_item());
                        }
                        m.lines.drain(from..from + n);
                    }
                    "replaceline" => {
                        let i = at(0, "line")? - 1;
                        let new = lines_of(&a.need(1, "string")?.to_text()?);
                        if i >= m.lines.len() {
                            return Err(no_item());
                        }
                        m.lines.splice(i..i + 1, new);
                    }
                    "addfromstring" => {
                        let i = declarations(&m.lines);
                        m.lines.splice(i..i, lines_of(&a.need(0, "string")?.to_text()?));
                    }
                    "createeventproc" => {
                        let (event, object) = (a.need(0, "eventname")?.to_text()?.to_string(), a.need(1, "objectname")?.to_text()?.to_string());
                        m.lines.push(format!("Private Sub {object}_{event}()"));
                        let line = m.lines.len();
                        m.lines.extend([String::new(), "End Sub".into()]);
                        self.modules_changed(d)?;
                        return long(line as i64);
                    }
                    "addfromfile" => {
                        let path = a.need(0, "filename")?.to_text()?.to_string();
                        return self.wait(json!({ "kind": "open", "path": path, "append": false }), Then::ModuleFile(FileFor::Add(d, id)));
                    }
                    _ => return Err(RtError::no_member("CodeModule", name)),
                }
                reads = false;
                nothing()
            }
        };
        if !reads {
            self.modules_changed(d)?;
        }
        out
    }

    pub(crate) fn project_put(&mut self, n: &Proj, name: &str, v: Value) -> Run<()> {
        let new = v.to_text()?.to_string();
        let (d, id) = match (n, name) {
            (Proj::Part(d, id), "name") | (Proj::Code(d, id), "name") => (*d, *id),
            (Proj::Project(_), "description" | "helpfile") => return Ok(()),
            _ => return Err(RtError::no_member(&n.type_name(), name)),
        };
        let good = new.len() <= 31 && new.starts_with(char::is_alphabetic) && new.chars().all(|c| c.is_alphanumeric() || c == '_');
        let m = self.modules(d)?;
        if !good || m.list.iter().any(|x| x.id != id && x.name.eq_ignore_ascii_case(&new)) {
            return Err(RtError::new(5));
        }
        self.module(d, id)?.name = new;
        self.modules_changed(d)
    }

    pub(crate) fn project_count(&mut self, n: &Proj) -> Run<usize> {
        match n {
            Proj::Parts(d) => Ok(self.modules(*d)?.list.len()),
            Proj::References(_) => Ok(0),
            _ => Err(RtError::new(438)),
        }
    }
    pub(crate) fn project_item(&mut self, n: &Proj, i: usize) -> Run<Value> {
        let Proj::Parts(d) = n else { return Err(RtError::new(438)) };
        let id = self.modules(*d)?.list.get(i).ok_or_else(no_item)?.id;
        Ok(wrap(Proj::Part(*d, id)))
    }

    /// The page's answer about a module's file.
    pub(crate) fn module_file(&mut self, what: FileFor, a: &Json) -> Run<Outcome> {
        if matches!(what, FileFor::Written) {
            return if a.as_bool() == Some(true) { nothing() } else { Err(RtError::new(75)) };
        }
        let t = a["text"].as_str().ok_or_else(|| RtError::new(53))?;
        let mut kind = "module";
        let mut name = None;
        let mut lines = lines_of(t);
        if lines.first().is_some_and(|l| l.to_uppercase().starts_with("VERSION ")) {
            kind = if lines[0].to_uppercase().contains("CLASS") { "class" } else { return Err(RtError::new(5)) };
            let end = lines.iter().position(|l| l.trim().eq_ignore_ascii_case("end")).map_or(1, |i| i + 1);
            lines.drain(..end);
        }
        lines.retain(|l| {
            let Some(r) = l.strip_prefix("Attribute ") else { return true };
            if let Some(v) = r.strip_prefix("VB_Name = ") {
                name = Some(v.trim().trim_matches('"').to_string());
            }
            false
        });
        match what {
            FileFor::Import(d) => self.add_module(d, name.as_deref(), kind, lines),
            FileFor::Add(d, id) => {
                let m = self.module(d, id)?;
                let i = declarations(&m.lines);
                m.lines.splice(i..i, lines);
                self.modules_changed(d)?;
                nothing()
            }
            FileFor::Written => nothing(),
        }
    }
}

pub fn of(h: &HostRef) -> Option<Proj> {
    node::<Proj>(h).ok()
}
