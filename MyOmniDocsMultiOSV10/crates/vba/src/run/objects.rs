//! Objects: instances of the project's classes, the built-in safe objects, and the app's own ones.

use super::error::{RtError, Run};
use super::regex::{Found, Regex};
use super::value::{Array, Slot, Value};
use super::vm::reach::Files;
use super::vm::Args;
use std::any::Any;
use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::rc::{Rc, Weak};

/// An object of the app (a range, a document…). The host gives these and answers for them.
pub trait HostObject {
    fn type_name(&self) -> String;
    fn same(&self, other: &dyn HostObject) -> bool;
    fn as_any(&self) -> &dyn Any;
}
pub type HostRef = Rc<dyn HostObject>;

#[derive(Clone)]
pub enum Obj {
    Instance(Rc<Instance>),
    Collection(Rc<RefCell<Collection>>),
    Dictionary(Rc<RefCell<Dictionary>>),
    RegExp(Rc<RefCell<RegExp>>),
    Matches(Rc<Vec<Value>>),
    Match(Rc<MatchItem>),
    /// The file system object and what it gives.
    Files(Rc<Files>),
    /// `Err`
    Err,
    Host(HostRef),
}

/// An object made from a class module; document and form modules have one each from the start.
pub struct Instance {
    pub class: usize,
    pub class_name: Rc<str>,
    pub vars: Vec<Slot>,
    /// The app's object behind a document or form module.
    pub host: Option<HostRef>,
    /// Who listens: the listener and its variable's name (lower case).
    pub sinks: RefCell<Vec<(Weak<Instance>, Rc<str>)>>,
    /// The class has Class_Terminate and it has not run.
    pub terminate: Cell<bool>,
}

thread_local! {
    /// Objects whose last reference is gone and whose Class_Terminate has to run.
    static DEAD: RefCell<Vec<Rc<Instance>>> = const { RefCell::new(Vec::new()) };
}

/// The objects to end now.
pub fn take_dead() -> Vec<Rc<Instance>> {
    DEAD.with(|d| if d.borrow().is_empty() { Vec::new() } else { std::mem::take(&mut *d.borrow_mut()) })
}

impl Drop for Instance {
    fn drop(&mut self) {
        if self.terminate.get() {
            let last = Rc::new(Instance { class: self.class, class_name: self.class_name.clone(), vars: std::mem::take(&mut self.vars), host: self.host.take(), sinks: RefCell::new(Vec::new()), terminate: Cell::new(false) });
            // While the thread ends there is nobody left to run it.
            let _ = DEAD.try_with(|d| d.borrow_mut().push(last));
        }
    }
}

#[derive(Default)]
pub struct Collection {
    pub items: Vec<(Option<String>, Value)>,
}

impl Collection {
    fn find(&self, key: &Value) -> Run<usize> {
        if let Value::Str(s) = key {
            let k = s.to_lowercase();
            return self.items.iter().position(|(x, _)| x.as_deref() == Some(&k)).ok_or_else(|| RtError::new(5));
        }
        let n = key.to_i32()?;
        if n < 1 || n as usize > self.items.len() {
            return Err(RtError::new(9));
        }
        Ok(n as usize - 1)
    }

    pub fn call(me: &Rc<RefCell<Collection>>, name: &str, args: Args) -> Run<Value> {
        match name {
            "add" => {
                let item = args.need(0, "item")?;
                let key = match args.get(1, "key") {
                    Some(k) => Some(k.to_text()?.to_lowercase()),
                    None => None,
                };
                let mut c = me.borrow_mut();
                if key.is_some() && c.items.iter().any(|(k, _)| *k == key) {
                    return Err(RtError::new(457));
                }
                let at = match (args.get(2, "before"), args.get(3, "after")) {
                    (Some(b), _) => c.find(&b)?,
                    (_, Some(a)) => c.find(&a)? + 1,
                    _ => c.items.len(),
                };
                c.items.insert(at, (key, item));
                Ok(Value::Empty)
            }
            "count" => Ok(Value::Long(me.borrow().items.len() as i32)),
            "item" | "" => {
                let c = me.borrow();
                let i = c.find(&args.need(0, "index")?)?;
                Ok(c.items[i].1.clone())
            }
            "remove" => {
                let i = me.borrow().find(&args.need(0, "index")?)?;
                let gone = me.borrow_mut().items.remove(i);
                drop(gone);
                Ok(Value::Empty)
            }
            "_newenum" => Ok(Value::obj(Obj::Collection(me.clone()))),
            _ => Err(RtError::no_member("Collection", name)),
        }
    }
}

/// A dictionary keeps its keys in order.
#[derive(Default)]
pub struct Dictionary {
    index: HashMap<String, usize>,
    /// None: removed.
    items: Vec<Option<(Value, Value)>>,
    live: usize,
    pub text_compare: bool,
}

impl Dictionary {
    fn key(&self, v: &Value) -> Run<String> {
        Ok(match v {
            Value::Str(s) => format!("s{}", if self.text_compare { s.to_lowercase() } else { s.to_string() }),
            Value::Object(Some(o)) => format!("o{}", o.address()),
            Value::Empty => "e".into(),
            Value::Null => "0".into(),
            Value::Date(d) => format!("d{d}"),
            Value::Array(_) | Value::Record(_) | Value::Error(_) | Value::Missing | Value::Object(None) => return Err(RtError::new(5)),
            n => format!("n{}", n.to_f64()?),
        })
    }
    pub fn set(&mut self, key: Value, item: Value) -> Run<()> {
        let k = self.key(&key)?;
        match self.index.get(&k) {
            // A known key stays as it was first written.
            Some(&i) => {
                let name = self.items[i].take().map_or(key, |x| x.0);
                self.items[i] = Some((name, item));
            }
            None => {
                self.index.insert(k, self.items.len());
                self.items.push(Some((key, item)));
                self.live += 1;
            }
        }
        Ok(())
    }
    pub fn get(&self, key: &Value) -> Run<Option<Value>> {
        Ok(self.index.get(&self.key(key)?).and_then(|&i| self.items[i].as_ref()).map(|(_, v)| v.clone()))
    }
    fn remove(&mut self, key: &Value) -> Run<(Value, Value)> {
        let k = self.key(key)?;
        let i = self.index.remove(&k).ok_or_else(|| RtError::with(32811, "Element not found"))?;
        self.live -= 1;
        let old = self.items[i].take().ok_or_else(|| RtError::new(51))?;
        if self.items.len() > 32 && self.live * 2 < self.items.len() {
            let items: Vec<_> = std::mem::take(&mut self.items).into_iter().flatten().collect();
            self.index.clear();
            for (k, v) in items {
                let name = self.key(&k)?;
                self.index.insert(name, self.items.len());
                self.items.push(Some((k, v)));
            }
        }
        Ok(old)
    }
    pub fn keys(&self) -> Vec<Value> {
        self.items.iter().flatten().map(|(k, _)| k.clone()).collect()
    }
    fn values(&self) -> Vec<Value> {
        self.items.iter().flatten().map(|(_, v)| v.clone()).collect()
    }

    pub fn call(me: &Rc<RefCell<Dictionary>>, name: &str, args: Args) -> Run<Value> {
        // `dict.Keys(0)`: an item of the list at once.
        let pick = |list: Vec<Value>| match args.get(0, "") {
            Some(i) => list.get(i.to_i32()?.max(0) as usize).cloned().ok_or_else(|| RtError::new(9)),
            None => Ok(Value::Array(Rc::new(Array::list(list)))),
        };
        match name {
            "keys" => pick(me.borrow().keys()),
            "items" => pick(me.borrow().values()),
            "count" => Ok(Value::Long(me.borrow().live as i32)),
            "exists" => Ok(Value::Bool(me.borrow().get(&args.need(0, "key")?)?.is_some())),
            "add" => {
                let (k, v) = (args.need(0, "key")?, args.need(1, "item")?);
                if me.borrow().get(&k)?.is_some() {
                    return Err(RtError::new(457));
                }
                me.borrow_mut().set(k, v)?;
                Ok(Value::Empty)
            }
            // Reading a key that is not there makes it.
            "item" | "" => {
                let k = args.need(0, "key")?;
                if let Some(v) = me.borrow().get(&k)? {
                    return Ok(v);
                }
                me.borrow_mut().set(k, Value::Empty)?;
                Ok(Value::Empty)
            }
            "remove" => {
                let old = me.borrow_mut().remove(&args.need(0, "key")?)?;
                drop(old);
                Ok(Value::Empty)
            }
            "removeall" => {
                let compare = me.borrow().text_compare;
                let old = me.replace(Dictionary { text_compare: compare, ..Default::default() });
                drop(old);
                Ok(Value::Empty)
            }
            "comparemode" => Ok(Value::Long(me.borrow().text_compare as i32)),
            _ => Err(RtError::no_member("Dictionary", name)),
        }
    }

    pub fn put(me: &Rc<RefCell<Dictionary>>, name: &str, args: Args, value: Value) -> Run<()> {
        match name {
            "item" | "" => me.borrow_mut().set(args.need(0, "key")?, value),
            "comparemode" => {
                if me.borrow().live > 0 {
                    return Err(RtError::new(5));
                }
                me.borrow_mut().text_compare = value.to_i32()? != 0;
                Ok(())
            }
            "key" => {
                let (old, item) = me.borrow_mut().remove(&args.need(0, "key")?)?;
                drop(old);
                me.borrow_mut().set(value, item)
            }
            _ => Err(RtError::no_member("Dictionary", name)),
        }
    }
}

#[derive(Default)]
pub struct RegExp {
    pub pattern: String,
    pub ignore_case: bool,
    pub global: bool,
    pub multi_line: bool,
}

pub struct MatchItem {
    pub text: Rc<str>,
    pub at: i32,
    pub groups: Vec<Value>,
}

impl RegExp {
    pub fn call(&self, name: &str, args: Args) -> Run<Value> {
        let engine = || Regex::new(&self.pattern, self.ignore_case, self.multi_line).ok_or_else(|| RtError::new(5017));
        Ok(match name {
            "pattern" | "" => Value::str(&self.pattern),
            "ignorecase" => Value::Bool(self.ignore_case),
            "global" => Value::Bool(self.global),
            "multiline" => Value::Bool(self.multi_line),
            "test" => {
                let text: Vec<char> = args.need(0, "sourcestring")?.to_text()?.chars().collect();
                Value::Bool(engine()?.find(&text, 0).is_some())
            }
            "execute" => {
                let text: Vec<char> = args.need(0, "sourcestring")?.to_text()?.chars().collect();
                let part = |a: usize, b: usize| Value::str(&text[a..b].iter().collect::<String>());
                let item = |f: Found| {
                    let text: String = text[f.start..f.end].iter().collect();
                    Value::obj(Obj::Match(Rc::new(MatchItem { text: Rc::from(text), at: f.start as i32, groups: f.groups.iter().map(|g| g.map_or(Value::Empty, |(a, b)| part(a, b))).collect() })))
                };
                Value::obj(Obj::Matches(Rc::new(engine()?.find_all(&text, self.global).into_iter().map(item).collect())))
            }
            "replace" => {
                let text = args.need(0, "sourcestring")?.to_text()?;
                let with = args.need(1, "replacevar")?.to_text()?;
                Value::str(&engine()?.replace(&text, &with, self.global))
            }
            _ => return Err(RtError::no_member("RegExp", name)),
        })
    }
    pub fn put(&mut self, name: &str, value: Value) -> Run<()> {
        match name {
            "pattern" => self.pattern = value.to_text()?.to_string(),
            "ignorecase" => self.ignore_case = value.to_bool()?,
            "global" => self.global = value.to_bool()?,
            "multiline" => self.multi_line = value.to_bool()?,
            _ => return Err(RtError::no_member("RegExp", name)),
        }
        Ok(())
    }
}

fn list_call(list: &[Value], name: &str, args: Args, kind: &str) -> Run<Value> {
    match name {
        "count" => Ok(Value::Long(list.len() as i32)),
        "item" | "" => usize::try_from(args.need(0, "index")?.to_i32()?).ok().and_then(|i| list.get(i)).cloned().ok_or_else(|| RtError::new(5)),
        _ => Err(RtError::no_member(kind, name)),
    }
}

impl Obj {
    pub fn type_name(&self) -> String {
        match self {
            Obj::Instance(i) => i.class_name.to_string(),
            Obj::Collection(_) => "Collection".into(),
            Obj::Dictionary(_) => "Dictionary".into(),
            Obj::RegExp(_) => "RegExp".into(),
            Obj::Matches(_) => "MatchCollection".into(),
            Obj::Match(_) => "Match".into(),
            Obj::Files(f) => f.type_name().into(),
            Obj::Err => "ErrObject".into(),
            Obj::Host(h) => h.type_name(),
        }
    }

    pub fn address(&self) -> usize {
        match self {
            Obj::Instance(i) => Rc::as_ptr(i) as *const u8 as usize,
            Obj::Collection(c) => Rc::as_ptr(c) as *const u8 as usize,
            Obj::Dictionary(c) => Rc::as_ptr(c) as *const u8 as usize,
            Obj::RegExp(c) => Rc::as_ptr(c) as *const u8 as usize,
            Obj::Matches(c) => Rc::as_ptr(c) as *const u8 as usize,
            Obj::Match(c) => Rc::as_ptr(c) as *const u8 as usize,
            Obj::Files(f) => Rc::as_ptr(f) as *const u8 as usize,
            Obj::Err => 1,
            Obj::Host(h) => Rc::as_ptr(h) as *const u8 as usize,
        }
    }

    pub fn same(&self, other: &Obj) -> bool {
        match (self, other) {
            (Obj::Host(a), Obj::Host(b)) => a.same(&**b),
            (Obj::Instance(i), Obj::Host(h)) | (Obj::Host(h), Obj::Instance(i)) => i.host.as_ref().is_some_and(|x| x.same(&**h)),
            (a, b) => std::mem::discriminant(a) == std::mem::discriminant(b) && a.address() == b.address(),
        }
    }

    /// A member of a built-in object (not an instance, Err or the app's).
    pub fn builtin_call(&self, name: &str, args: Args) -> Run<Value> {
        match self {
            Obj::Collection(c) => Collection::call(c, name, args),
            Obj::Dictionary(d) => Dictionary::call(d, name, args),
            Obj::RegExp(r) => r.borrow().call(name, args),
            Obj::Matches(m) => list_call(m, name, args, "MatchCollection"),
            Obj::Match(m) => match name {
                "value" | "" => Ok(Value::Str(m.text.clone())),
                "firstindex" => Ok(Value::Long(m.at)),
                "length" => Ok(Value::Long(m.text.chars().count() as i32)),
                "submatches" => {
                    if args.is_empty() {
                        Ok(Value::obj(Obj::Matches(Rc::new(m.groups.clone()))))
                    } else {
                        list_call(&m.groups, "", args, "SubMatches")
                    }
                }
                _ => Err(RtError::no_member("Match", name)),
            },
            Obj::Files(f) => f.plain(name, &args),
            _ => Err(RtError::new(438)),
        }
    }

    pub fn builtin_put(&self, name: &str, args: Args, value: Value) -> Run<()> {
        match self {
            Obj::Dictionary(d) => Dictionary::put(d, name, args, value),
            Obj::RegExp(r) => r.borrow_mut().put(name, value),
            _ => Err(RtError::no_member(&self.type_name(), name)),
        }
    }

    /// What For Each goes through, for the built-in objects.
    pub fn builtin_items(&self) -> Run<Vec<Value>> {
        Ok(match self {
            Obj::Collection(c) => c.borrow().items.iter().map(|(_, v)| v.clone()).collect(),
            Obj::Dictionary(d) => d.borrow().keys(),
            Obj::Matches(m) => m.to_vec(),
            Obj::Files(f) => match &**f {
                Files::List(l, _) | Files::Drives(l) => l.clone(),
                _ => return Err(RtError::new(438)),
            },
            _ => return Err(RtError::new(438)),
        })
    }

    /// A new built-in object of a class name (lower case, with or without its library).
    pub fn create(class: &str) -> Option<Obj> {
        Some(match class {
            "collection" => Obj::Collection(Default::default()),
            "dictionary" | "scripting.dictionary" => Obj::Dictionary(Default::default()),
            "regexp" | "vbscript.regexp" | "vbscript.regexp.5.5" | "regexp.5.5" => Obj::RegExp(Default::default()),
            "scripting.filesystemobject" | "filesystemobject" => Obj::Files(Rc::new(Files::System)),
            "wscript.shell" | "wshshell" => Obj::Files(Rc::new(Files::Shell)),
            _ => return None,
        })
    }
}
