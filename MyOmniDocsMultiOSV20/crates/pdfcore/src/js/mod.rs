//! A small script interpreter for the scripts of forms: the language of field formats, checks and
//! calculations, button actions and document scripts. It runs in a closed room: no network, no files,
//! no clock but the one it is handed, a limit on steps and depth. What a script may reach of the
//! document is given by a [`Host`].

pub mod parse;
mod builtins;

use parse::{FnDef, Parser, Pat, Prop, E, S};
use serde_json::Value as Json;
use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::{Rc, Weak};

pub type O = Rc<RefCell<Obj>>;
pub type Scope = Rc<RefCell<ScopeData>>;

#[derive(Clone)]
pub enum V {
    Undef,
    Null,
    Bool(bool),
    Num(f64),
    Str(Rc<str>),
    Obj(O),
}

impl std::fmt::Debug for V {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            V::Undef => write!(f, "undefined"),
            V::Null => write!(f, "null"),
            V::Bool(b) => write!(f, "{b}"),
            V::Num(n) => write!(f, "{}", num_str(*n)),
            V::Str(s) => write!(f, "{s:?}"),
            V::Obj(o) => write!(f, "[{}]", o.borrow().class),
        }
    }
}

impl V {
    pub fn str(s: &str) -> V {
        V::Str(s.into())
    }
    pub fn obj(&self) -> Option<&O> {
        match self {
            V::Obj(o) => Some(o),
            _ => None,
        }
    }
    fn is_nullish(&self) -> bool {
        matches!(self, V::Undef | V::Null)
    }
}

#[derive(Clone)]
pub enum Slot {
    Val(V),
    Acc(Option<V>, Option<V>),
}

pub enum Kind {
    Plain,
    Array(Vec<V>),
    Fun(Rc<FnDef>, Scope),
    /// A built-in function: its name and a value it carries.
    Native(&'static str, V),
    Bound(V, V, Vec<V>),
    Re(Rc<regex_lite::Regex>, Rc<str>, Rc<str>),
    Date(f64),
    /// An object of the host: its kind and which one.
    Host(Rc<str>, Rc<str>),
    /// A string, number or truth value as an object.
    Boxed(V),
}

pub struct Obj {
    pub props: Vec<(Rc<str>, Slot)>,
    pub proto: Option<O>,
    pub kind: Kind,
    pub class: &'static str,
}

impl Obj {
    fn own(&self, k: &str) -> Option<&Slot> {
        self.props.iter().find(|p| &*p.0 == k).map(|p| &p.1)
    }
    pub fn set_own(&mut self, k: &str, v: V) {
        match self.props.iter_mut().find(|p| &*p.0 == k) {
            Some(p) => p.1 = Slot::Val(v),
            None => self.props.push((k.into(), Slot::Val(v))),
        }
    }
    fn callable(&self) -> bool {
        matches!(self.kind, Kind::Fun(..) | Kind::Native(..) | Kind::Bound(..))
    }
}

pub struct ScopeData {
    vars: HashMap<Rc<str>, (V, bool)>,
    parent: Option<Scope>,
    /// A function's own scope (where `this` and `var` live).
    func: bool,
    this: V,
}

/// How a statement ended other than normally.
pub enum Ctl {
    Throw(V),
    Ret(V),
    Brk(Option<Rc<str>>),
    Cont(Option<Rc<str>>),
}

type R<T> = Result<T, Ctl>;

/// What the host answers for one of its objects.
pub enum Hv {
    J(Json),
    /// Another object of the host.
    Obj(String, String),
    /// A method: calling it goes to [`Host::call`].
    Method,
    /// A date (milliseconds since 1970).
    Date(f64),
}

/// The document as scripts see it.
pub trait Host {
    /// A property of a host object; `None` when it has none of that name.
    fn get(&mut self, kind: &str, key: &str, prop: &str) -> Option<Hv>;
    /// Sets a property; `Ok(false)` when it is no property of the host (the object keeps it itself).
    fn set(&mut self, kind: &str, key: &str, prop: &str, v: &Json) -> Result<bool, String>;
    fn call(&mut self, kind: &str, key: &str, method: &str, args: &[Json]) -> Result<Hv, String>;
    /// Anything else the host's own code asks of it while the interpreter holds it.
    fn extra(&mut self, _what: &str, _v: &Json) -> Json {
        Json::Null
    }
}

/// A host with nothing in it.
#[cfg(test)]
pub struct NoHost;
#[cfg(test)]
impl Host for NoHost {
    fn get(&mut self, _: &str, _: &str, _: &str) -> Option<Hv> {
        None
    }
    fn set(&mut self, _: &str, _: &str, _: &str, _: &Json) -> Result<bool, String> {
        Ok(false)
    }
    fn call(&mut self, _: &str, _: &str, m: &str, _: &[Json]) -> Result<Hv, String> {
        Err(format!("{m} is not available"))
    }
}

pub struct Protos {
    pub object: O,
    pub function: O,
    pub array: O,
    pub string: O,
    pub number: O,
    pub boolean: O,
    pub error: O,
    pub regexp: O,
    pub date: O,
}

pub struct Interp<'h> {
    pub host: &'h mut dyn Host,
    pub global: O,
    pub gscope: Scope,
    pub p: Protos,
    steps: u64,
    pub limit: u64,
    depth: u32,
    /// The value of the last expression statement run (what a script whose last statement is a block gives).
    completion: Option<V>,
    /// Where the stack was when the interpreter was made: deep scripts stop well before it runs out.
    stack_base: usize,
    /// Milliseconds since 1970, and the local time's offset from UTC in minutes.
    pub now: f64,
    pub tz: f64,
    made: Vec<Weak<RefCell<Obj>>>,
    scopes: Vec<Weak<RefCell<ScopeData>>>,
    uses_args: HashMap<*const FnDef, bool>,
}

impl Drop for Interp<'_> {
    fn drop(&mut self) {
        // Functions and their scopes point at each other: the rings are cut so nothing stays behind.
        for s in self.scopes.drain(..).filter_map(|w| w.upgrade()) {
            if let Ok(mut s) = s.try_borrow_mut() {
                s.vars.clear();
                s.parent = None;
                s.this = V::Undef;
            }
        }
        for o in self.made.drain(..).filter_map(|w| w.upgrade()) {
            if let Ok(mut o) = o.try_borrow_mut() {
                o.props.clear();
                o.proto = None;
                o.kind = Kind::Plain;
            }
        }
    }
}

/// `toFixed` of the language.
pub fn fixed_str(n: f64, digits: usize) -> String {
    builtins::fixed(n, digits)
}

/// Milliseconds of a date written as text (ISO 8601 and the like), `None` when it is none.
pub fn date_from_iso(s: &str) -> Option<f64> {
    let t = builtins::parse_date(s, 0.0);
    (!s.trim().is_empty() && t.is_finite()).then_some(t)
}

/// Milliseconds of a local time (year, month 1-12, day, hours, minutes, seconds) at `tz` minutes from UTC.
pub fn make_local(p: [i64; 6], tz: f64) -> f64 {
    builtins::make_time(p[0] as f64, (p[1] - 1) as f64, p[2] as f64, p[3] as f64, p[4] as f64, p[5] as f64, 0.0) - tz * 60_000.0
}

/// Local year, month 1-12, day, hours, minutes, seconds of a time.
pub fn local_parts(ms: f64, tz: f64) -> [i64; 6] {
    let p = builtins::parts(ms + tz * 60_000.0);
    [p[0], p[1] + 1, p[2], p[3], p[4], p[5]]
}

/// How much of the stack scripts may use (the web build's whole stack is 1 MB).
// (Debug builds keep far bigger frames: the same scripts need more room there.)
const STACK_BUDGET: usize = if cfg!(debug_assertions) { 1280 * 1024 } else { 384 * 1024 };

/// A number as the language writes it.
pub fn num_str(n: f64) -> String {
    if n.is_nan() {
        return "NaN".into();
    }
    if n.is_infinite() {
        return if n > 0.0 { "Infinity" } else { "-Infinity" }.into();
    }
    if n == 0.0 {
        return "0".into();
    }
    let a = n.abs();
    if (1e-7..1e21).contains(&a) {
        if n.fract() == 0.0 && a < 1e17 {
            return format!("{}", n as i64);
        }
        let s = format!("{n}");
        return s;
    }
    // 1.5e+21, 1e-7
    let s = format!("{n:e}");
    match s.split_once('e') {
        Some((m, e)) if !e.starts_with('-') => format!("{m}e+{e}"),
        _ => s,
    }
}

impl<'h> Interp<'h> {
    pub fn new(host: &'h mut dyn Host) -> Interp<'h> {
        let mk = |class: &'static str, proto: Option<O>| Rc::new(RefCell::new(Obj { props: Vec::new(), proto, kind: Kind::Plain, class }));
        let object = mk("Object", None);
        let function = mk("Function", Some(object.clone()));
        let array = mk("Array", Some(object.clone()));
        let string = mk("String", Some(object.clone()));
        let number = mk("Number", Some(object.clone()));
        let boolean = mk("Boolean", Some(object.clone()));
        let error = mk("Error", Some(object.clone()));
        let regexp = mk("RegExp", Some(object.clone()));
        let date = mk("Date", Some(object.clone()));
        let global = mk("global", Some(object.clone()));
        let gscope = Rc::new(RefCell::new(ScopeData { vars: HashMap::new(), parent: None, func: true, this: V::Obj(global.clone()) }));
        let made = [&object, &function, &array, &string, &number, &boolean, &error, &regexp, &date, &global].iter().map(|o| Rc::downgrade(o)).collect();
        let mut it = Interp {
            host,
            global,
            gscope: gscope.clone(),
            p: Protos { object, function, array, string, number, boolean, error, regexp, date },
            steps: 0,
            limit: 3_000_000,
            depth: 0,
            completion: None,
            stack_base: Self::stack_here(),
            now: 0.0,
            tz: 0.0,
            made,
            scopes: vec![Rc::downgrade(&gscope)],
            uses_args: HashMap::new(),
        };
        builtins::install(&mut it);
        it
    }

    // ───────────────────────── objects

    pub fn new_obj(&mut self, class: &'static str, proto: Option<O>, kind: Kind) -> O {
        let o = Rc::new(RefCell::new(Obj { props: Vec::new(), proto, kind, class }));
        self.made.push(Rc::downgrade(&o));
        o
    }
    pub fn plain(&mut self) -> O {
        let p = self.p.object.clone();
        self.new_obj("Object", Some(p), Kind::Plain)
    }
    pub fn array(&mut self, items: Vec<V>) -> V {
        let p = self.p.array.clone();
        V::Obj(self.new_obj("Array", Some(p), Kind::Array(items)))
    }
    pub fn native(&mut self, name: &'static str, data: V) -> V {
        let p = self.p.function.clone();
        V::Obj(self.new_obj("Function", Some(p), Kind::Native(name, data)))
    }
    pub fn date(&mut self, ms: f64) -> V {
        let p = self.p.date.clone();
        V::Obj(self.new_obj("Date", Some(p), Kind::Date(ms)))
    }
    pub fn host_obj(&mut self, kind: &str, key: &str) -> V {
        let p = self.p.object.clone();
        V::Obj(self.new_obj("Object", Some(p), Kind::Host(kind.into(), key.into())))
    }
    /// Puts built-in functions on an object.
    pub fn methods(&mut self, o: &O, names: &[&'static str], prefix: &str) {
        for &n in names {
            let short = n.strip_prefix(prefix).unwrap_or(n);
            let f = self.native(n, V::Undef);
            o.borrow_mut().set_own(short, f);
        }
    }
    pub fn error(&mut self, kind: &str, msg: &str) -> Ctl {
        let p = self.p.error.clone();
        let e = self.new_obj("Error", Some(p), Kind::Plain);
        e.borrow_mut().set_own("name", V::str(kind));
        e.borrow_mut().set_own("message", V::str(msg));
        Ctl::Throw(V::Obj(e))
    }
    pub fn type_err(&mut self, msg: &str) -> Ctl {
        self.error("TypeError", msg)
    }

    fn tick(&mut self) -> R<()> {
        self.steps += 1;
        if self.steps > self.limit {
            return Err(self.error("RangeError", "the script ran too long"));
        }
        Ok(())
    }

    fn scope(&mut self, parent: &Scope, func: bool, this: V) -> Scope {
        let s = Rc::new(RefCell::new(ScopeData { vars: HashMap::new(), parent: Some(parent.clone()), func, this }));
        self.scopes.push(Rc::downgrade(&s));
        s
    }

    // ───────────────────────── conversions

    pub fn truthy(v: &V) -> bool {
        match v {
            V::Undef | V::Null => false,
            V::Bool(b) => *b,
            V::Num(n) => *n != 0.0 && !n.is_nan(),
            V::Str(s) => !s.is_empty(),
            V::Obj(_) => true,
        }
    }

    pub fn str_to_num(s: &str) -> f64 {
        let t = s.trim();
        if t.is_empty() {
            return 0.0;
        }
        let (neg, u) = match t.strip_prefix('-') {
            Some(r) => (true, r),
            None => (false, t.strip_prefix('+').unwrap_or(t)),
        };
        let v = if let Some(h) = u.strip_prefix("0x").or_else(|| u.strip_prefix("0X")) {
            if neg {
                return f64::NAN;
            }
            u64::from_str_radix(h, 16).map(|v| v as f64).unwrap_or(f64::NAN)
        } else if u == "Infinity" {
            f64::INFINITY
        } else if u.chars().all(|c| c.is_ascii_digit() || matches!(c, '.' | 'e' | 'E' | '+' | '-')) && u.chars().next().is_some_and(|c| c.is_ascii_digit() || c == '.') {
            u.parse().unwrap_or(f64::NAN)
        } else {
            f64::NAN
        };
        if neg {
            -v
        } else {
            v
        }
    }

    pub fn to_prim(&mut self, v: &V, hint_str: bool) -> R<V> {
        let V::Obj(o) = v else { return Ok(v.clone()) };
        if let Kind::Boxed(b) = &o.borrow().kind {
            return Ok(b.clone());
        }
        let date = matches!(o.borrow().kind, Kind::Date(_));
        let order = if hint_str || date { ["toString", "valueOf"] } else { ["valueOf", "toString"] };
        for m in order {
            let f = self.get(v, m)?;
            if self.callable(&f) {
                let r = self.call(&f, v.clone(), vec![])?;
                if !matches!(r, V::Obj(_)) {
                    return Ok(r);
                }
            }
        }
        Err(self.type_err("cannot be turned into a primitive value"))
    }

    pub fn to_str(&mut self, v: &V) -> R<Rc<str>> {
        Ok(match v {
            V::Undef => "undefined".into(),
            V::Null => "null".into(),
            V::Bool(b) => if *b { "true" } else { "false" }.into(),
            V::Num(n) => num_str(*n).into(),
            V::Str(s) => s.clone(),
            V::Obj(_) => {
                let p = self.to_prim(v, true)?;
                self.to_str(&p)?
            }
        })
    }

    pub fn to_num(&mut self, v: &V) -> R<f64> {
        Ok(match v {
            V::Undef => f64::NAN,
            V::Null => 0.0,
            V::Bool(b) => f64::from(u8::from(*b)),
            V::Num(n) => *n,
            V::Str(s) => Self::str_to_num(s),
            V::Obj(_) => {
                let p = self.to_prim(v, false)?;
                self.to_num(&p)?
            }
        })
    }

    pub fn to_int(&mut self, v: &V) -> R<f64> {
        let n = self.to_num(v)?;
        Ok(if n.is_nan() { 0.0 } else { n.trunc() })
    }

    fn to_i32(n: f64) -> i32 {
        if !n.is_finite() {
            return 0;
        }
        (n.trunc().rem_euclid(4294967296.0) as u32) as i32
    }

    pub fn callable(&self, v: &V) -> bool {
        matches!(v, V::Obj(o) if o.borrow().callable())
    }

    pub fn type_of(&self, v: &V) -> &'static str {
        match v {
            V::Undef => "undefined",
            V::Null => "object",
            V::Bool(_) => "boolean",
            V::Num(_) => "number",
            V::Str(_) => "string",
            V::Obj(o) if o.borrow().callable() => "function",
            V::Obj(_) => "object",
        }
    }

    pub fn strict_eq(a: &V, b: &V) -> bool {
        match (a, b) {
            (V::Undef, V::Undef) | (V::Null, V::Null) => true,
            (V::Bool(x), V::Bool(y)) => x == y,
            (V::Num(x), V::Num(y)) => x == y,
            (V::Str(x), V::Str(y)) => x == y,
            (V::Obj(x), V::Obj(y)) => Rc::ptr_eq(x, y),
            _ => false,
        }
    }

    pub fn loose_eq(&mut self, a: &V, b: &V) -> R<bool> {
        Ok(match (a, b) {
            (V::Undef | V::Null, V::Undef | V::Null) => true,
            (V::Undef | V::Null, _) | (_, V::Undef | V::Null) => false,
            (V::Num(_), V::Str(_)) | (V::Str(_), V::Num(_)) | (V::Bool(_), _) | (_, V::Bool(_)) if !matches!((a, b), (V::Bool(_), V::Bool(_))) => {
                let (x, y) = (self.to_num(a)?, self.to_num(b)?);
                x == y
            }
            (V::Obj(_), V::Obj(_)) => Self::strict_eq(a, b),
            (V::Obj(_), _) => {
                let p = self.to_prim(a, false)?;
                self.loose_eq(&p, b)?
            }
            (_, V::Obj(_)) => {
                let p = self.to_prim(b, false)?;
                self.loose_eq(a, &p)?
            }
            _ => Self::strict_eq(a, b),
        })
    }

    pub fn key(&mut self, v: &V) -> R<Rc<str>> {
        match v {
            V::Num(n) => Ok(num_str(*n).into()),
            _ => self.to_str(v),
        }
    }

    // ───────────────────────── JSON for the host

    pub fn to_json(&mut self, v: &V, depth: u32) -> R<Json> {
        Ok(match v {
            V::Undef => Json::Null,
            V::Null => Json::Null,
            V::Bool(b) => Json::Bool(*b),
            // Whole numbers as whole numbers: the host reads counts and indices from them.
            V::Num(n) if n.fract() == 0.0 && n.abs() < 9.0e15 && !(*n == 0.0 && n.is_sign_negative()) => Json::from(*n as i64),
            V::Num(n) => serde_json::Number::from_f64(*n).map(Json::Number).unwrap_or(Json::Null),
            V::Str(s) => Json::String(s.to_string()),
            V::Obj(o) => {
                if depth > 20 {
                    return Ok(Json::Null);
                }
                let arr = match &o.borrow().kind {
                    Kind::Array(a) => Some(a.clone()),
                    Kind::Date(ms) => return Ok(serde_json::json!({ "$date": ms })),
                    Kind::Boxed(b) => return self.to_json(&b.clone(), depth),
                    Kind::Fun(..) | Kind::Native(..) | Kind::Bound(..) => return Ok(Json::Null),
                    Kind::Host(k, key) => return Ok(serde_json::json!({ "$host": k.to_string(), "$key": key.to_string() })),
                    _ => None,
                };
                match arr {
                    Some(a) => Json::Array(a.iter().map(|x| self.to_json(x, depth + 1)).collect::<R<Vec<_>>>()?),
                    None => {
                        let keys: Vec<Rc<str>> = o.borrow().props.iter().map(|p| p.0.clone()).collect();
                        let mut m = serde_json::Map::new();
                        for k in keys {
                            let x = self.get(v, &k)?;
                            if !matches!(x, V::Undef) && !self.callable(&x) {
                                m.insert(k.to_string(), self.to_json(&x, depth + 1)?);
                            }
                        }
                        Json::Object(m)
                    }
                }
            }
        })
    }

    pub fn from_json(&mut self, j: &Json) -> V {
        match j {
            Json::Null => V::Null,
            Json::Bool(b) => V::Bool(*b),
            Json::Number(n) => V::Num(n.as_f64().unwrap_or(0.0)),
            Json::String(s) => V::str(s),
            Json::Array(a) => {
                let items = a.iter().map(|x| self.from_json(x)).collect();
                self.array(items)
            }
            Json::Object(m) => {
                if let (Some(Json::String(k)), Some(Json::String(key))) = (m.get("$host"), m.get("$key")) {
                    return self.host_obj(k, key);
                }
                if let (Some(ms), 1) = (m.get("$date").and_then(|x| x.as_f64()), m.len()) {
                    return self.date(ms);
                }
                let o = self.plain();
                for (k, x) in m {
                    let v = self.from_json(x);
                    o.borrow_mut().set_own(k, v);
                }
                V::Obj(o)
            }
        }
    }

    pub(crate) fn from_hv(&mut self, h: Hv, this: &V, prop: &str) -> V {
        match h {
            Hv::J(j) => self.from_json(&j),
            Hv::Obj(k, key) => self.host_obj(&k, &key),
            Hv::Date(ms) => self.date(ms),
            Hv::Method => {
                let d = self.array(vec![this.clone(), V::str(prop)]);
                self.native("@host", d)
            }
        }
    }

    // ───────────────────────── properties

    fn proto_of(&self, v: &V) -> Option<O> {
        match v {
            V::Str(_) => Some(self.p.string.clone()),
            V::Num(_) => Some(self.p.number.clone()),
            V::Bool(_) => Some(self.p.boolean.clone()),
            V::Obj(o) => o.borrow().proto.clone(),
            _ => None,
        }
    }

    pub fn get(&mut self, v: &V, k: &str) -> R<V> {
        match v {
            V::Undef | V::Null => return Err(self.type_err(&format!("cannot read {k} of {}", if matches!(v, V::Null) { "null" } else { "undefined" }))),
            V::Str(s) => {
                if k == "length" {
                    return Ok(V::Num(s.chars().count() as f64));
                }
                if let Ok(i) = k.parse::<usize>() {
                    return Ok(s.chars().nth(i).map(|c| V::Str(c.to_string().into())).unwrap_or(V::Undef));
                }
            }
            V::Obj(o) => {
                let b = o.borrow();
                match &b.kind {
                    Kind::Array(a) => {
                        if k == "length" {
                            return Ok(V::Num(a.len() as f64));
                        }
                        if let Ok(i) = k.parse::<usize>() {
                            return Ok(a.get(i).cloned().unwrap_or(V::Undef));
                        }
                    }
                    Kind::Boxed(V::Str(s)) if k == "length" => return Ok(V::Num(s.chars().count() as f64)),
                    Kind::Host(kind, key) => {
                        if b.own(k).is_none() {
                            let (kind, key) = (kind.clone(), key.clone());
                            drop(b);
                            if let Some(h) = self.host.get(&kind, &key, k) {
                                return Ok(self.from_hv(h, v, k));
                            }
                        }
                    }
                    Kind::Fun(f, _) if k == "length" => return Ok(V::Num(f.params.len() as f64)),
                    Kind::Fun(f, _) if k == "name" && b.own(k).is_none() => return Ok(V::Str(f.name.clone().unwrap_or_else(|| "".into()))),
                    Kind::Re(_, src, flags) => match k {
                        "source" => return Ok(V::Str(src.clone())),
                        "flags" => return Ok(V::Str(flags.clone())),
                        "global" => return Ok(V::Bool(flags.contains('g'))),
                        "ignoreCase" => return Ok(V::Bool(flags.contains('i'))),
                        "multiline" => return Ok(V::Bool(flags.contains('m'))),
                        _ => {}
                    },
                    _ => {}
                }
            }
            _ => {}
        }
        // Own properties, then the prototypes.
        let mut cur = match v {
            V::Obj(o) => Some(o.clone()),
            _ => self.proto_of(v),
        };
        let mut hops = 0;
        while let Some(o) = cur {
            let slot = o.borrow().own(k).cloned();
            match slot {
                Some(Slot::Val(x)) => return Ok(x),
                Some(Slot::Acc(g, _)) => {
                    return match g {
                        Some(g) => self.call(&g, v.clone(), vec![]),
                        None => Ok(V::Undef),
                    }
                }
                None => {}
            }
            cur = o.borrow().proto.clone();
            hops += 1;
            if hops > 100 {
                break;
            }
        }
        Ok(V::Undef)
    }

    pub fn put(&mut self, v: &V, k: &str, x: V) -> R<()> {
        let V::Obj(o) = v else {
            if v.is_nullish() {
                return Err(self.type_err(&format!("cannot set {k} of {}", if matches!(v, V::Null) { "null" } else { "undefined" })));
            }
            return Ok(());
        };
        let host = match &mut o.borrow_mut().kind {
            Kind::Array(a) => {
                if k == "length" {
                    let n = match &x {
                        V::Num(n) => *n,
                        _ => 0.0,
                    };
                    a.resize(n.max(0.0).min(1e7) as usize, V::Undef);
                    return Ok(());
                }
                if let Ok(i) = k.parse::<usize>() {
                    if i > a.len() + 1_000_000 {
                        return Err(Ctl::Throw(V::str("RangeError: array too long")));
                    }
                    if i >= a.len() {
                        a.resize(i + 1, V::Undef);
                    }
                    a[i] = x;
                    return Ok(());
                }
                None
            }
            Kind::Host(kind, key) => Some((kind.clone(), key.clone())),
            _ => None,
        };
        if let Some((kind, key)) = host {
            let j = self.to_json(&x, 0)?;
            match self.host.set(&kind, &key, k, &j) {
                Ok(true) => return Ok(()),
                Ok(false) => {}
                Err(e) => return Err(self.error("Error", &e)),
            }
        }
        // A setter on the way up.
        let mut cur = Some(o.clone());
        let mut hops = 0;
        while let Some(c) = cur {
            let slot = c.borrow().own(k).cloned();
            match slot {
                Some(Slot::Acc(_, s)) => {
                    if let Some(s) = s {
                        self.call(&s, v.clone(), vec![x])?;
                    }
                    return Ok(());
                }
                Some(Slot::Val(_)) => break,
                None => {}
            }
            cur = c.borrow().proto.clone();
            hops += 1;
            if hops > 100 {
                break;
            }
        }
        o.borrow_mut().set_own(k, x);
        Ok(())
    }

    pub fn keys(&self, v: &V) -> Vec<Rc<str>> {
        match v {
            V::Obj(o) => {
                let b = o.borrow();
                let mut out: Vec<Rc<str>> = match &b.kind {
                    Kind::Array(a) => (0..a.len()).filter(|i| !matches!(a[*i], V::Undef)).map(|i| i.to_string().into()).collect(),
                    _ => Vec::new(),
                };
                out.extend(b.props.iter().map(|p| p.0.clone()));
                out
            }
            V::Str(s) => (0..s.chars().count()).map(|i| i.to_string().into()).collect(),
            _ => Vec::new(),
        }
    }

    pub fn has(&mut self, v: &V, k: &str) -> R<bool> {
        let V::Obj(o) = v else { return Err(self.type_err("in needs an object")) };
        if let Kind::Array(a) = &o.borrow().kind {
            if k == "length" || k.parse::<usize>().is_ok_and(|i| i < a.len()) {
                return Ok(true);
            }
        }
        if let Kind::Host(kind, key) = &o.borrow().kind {
            let (kind, key) = (kind.clone(), key.clone());
            if self.host.get(&kind, &key, k).is_some() {
                return Ok(true);
            }
        }
        let mut cur = Some(o.clone());
        while let Some(c) = cur {
            if c.borrow().own(k).is_some() {
                return Ok(true);
            }
            cur = c.borrow().proto.clone();
        }
        Ok(false)
    }

    /// The items of something iterable: an array, a string, or an object with `length`.
    pub fn items(&mut self, v: &V) -> R<Vec<V>> {
        match v {
            V::Obj(o) => {
                if let Kind::Array(a) = &o.borrow().kind {
                    return Ok(a.clone());
                }
                let n = self.get(v, "length")?;
                let n = self.to_num(&n)?;
                if n.is_nan() {
                    return Err(self.type_err("not iterable"));
                }
                let n = n.max(0.0).min(1e7) as usize;
                (0..n).map(|i| self.get(v, &i.to_string())).collect()
            }
            V::Str(s) => Ok(s.chars().map(|c| V::Str(c.to_string().into())).collect()),
            _ => Err(self.type_err("not iterable")),
        }
    }

    // ───────────────────────── variables

    fn lookup(&mut self, scope: &Scope, name: &str) -> R<V> {
        let mut cur = Some(scope.clone());
        while let Some(s) = cur {
            if let Some((v, _)) = s.borrow().vars.get(name) {
                return Ok(v.clone());
            }
            cur = s.borrow().parent.clone();
        }
        let g = V::Obj(self.global.clone());
        if self.has(&g, name)? {
            return self.get(&g, name);
        }
        Err(self.error("ReferenceError", &format!("{name} is not defined")))
    }

    fn assign_var(&mut self, scope: &Scope, name: &str, v: V) -> R<()> {
        let mut cur = Some(scope.clone());
        while let Some(s) = cur {
            let konst = {
                let mut b = s.borrow_mut();
                match b.vars.get_mut(name) {
                    Some(slot) if !slot.1 => {
                        slot.0 = v;
                        return Ok(());
                    }
                    Some(_) => true,
                    None => false,
                }
            };
            if konst {
                return Err(self.type_err(&format!("{name} is a constant")));
            }
            cur = s.borrow().parent.clone();
        }
        let g = V::Obj(self.global.clone());
        if self.has(&g, name)? {
            return self.put(&g, name, v);
        }
        self.gscope.borrow_mut().vars.insert(name.into(), (v, false));
        Ok(())
    }

    fn declare(&mut self, scope: &Scope, name: &Rc<str>, v: V, konst: bool) {
        scope.borrow_mut().vars.insert(name.clone(), (v, konst));
    }

    fn func_scope(scope: &Scope) -> Scope {
        let mut s = scope.clone();
        loop {
            let next = {
                let b = s.borrow();
                if b.func {
                    None
                } else {
                    b.parent.clone()
                }
            };
            match next {
                Some(p) => s = p,
                None => return s,
            }
        }
    }

    fn this_of(scope: &Scope) -> V {
        Self::func_scope(scope).borrow().this.clone()
    }

    /// `var` names and functions of a body, declared before it runs.
    fn hoist(&mut self, body: &[S], scope: &Scope) {
        fn vars(s: &S, out: &mut Vec<Rc<str>>) {
            match s {
                S::Var("var", d) => {
                    for (p, _) in d {
                        pat_names(p, out);
                    }
                }
                S::If(_, a, b) => {
                    vars(a, out);
                    if let Some(b) = b {
                        vars(b, out);
                    }
                }
                S::Block(l) => l.iter().for_each(|x| vars(x, out)),
                S::For(i, _, _, b) => {
                    if let Some(i) = i {
                        vars(i, out);
                    }
                    vars(b, out);
                }
                S::ForIn(Some("var"), p, _, _, b) => {
                    pat_names(p, out);
                    vars(b, out);
                }
                S::ForIn(_, _, _, _, b) | S::While(_, b) | S::Do(b, _) | S::Label(_, b) => vars(b, out),
                S::Try(a, c, f) => {
                    a.iter().for_each(|x| vars(x, out));
                    if let Some((_, c)) = c {
                        c.iter().for_each(|x| vars(x, out));
                    }
                    if let Some(f) = f {
                        f.iter().for_each(|x| vars(x, out));
                    }
                }
                S::Switch(_, cases) => cases.iter().for_each(|c| c.1.iter().for_each(|x| vars(x, out))),
                _ => {}
            }
        }
        let mut names = Vec::new();
        for s in body {
            vars(s, &mut names);
        }
        for n in names {
            if !scope.borrow().vars.contains_key(&n) {
                scope.borrow_mut().vars.insert(n, (V::Undef, false));
            }
        }
        self.functions(body, scope);
    }

    fn functions(&mut self, body: &[S], scope: &Scope) {
        for s in body {
            if let S::Fun(f) = s {
                let v = self.closure(f, scope);
                if let Some(n) = &f.name {
                    scope.borrow_mut().vars.insert(n.clone(), (v, false));
                }
            }
        }
    }

    fn closure(&mut self, f: &Rc<FnDef>, scope: &Scope) -> V {
        let p = self.p.function.clone();
        let o = self.new_obj("Function", Some(p), Kind::Fun(f.clone(), scope.clone()));
        if !f.arrow {
            let proto = self.plain();
            proto.borrow_mut().set_own("constructor", V::Obj(o.clone()));
            o.borrow_mut().set_own("prototype", V::Obj(proto));
        }
        V::Obj(o)
    }

    fn bind(&mut self, p: &Pat, v: V, scope: &Scope, kind: Option<&str>) -> R<()> {
        match p {
            Pat::Id(n, d) => {
                let v = match (v, d) {
                    (V::Undef, Some(d)) => self.eval(d, scope)?,
                    (v, _) => v,
                };
                match kind {
                    Some(k) => {
                        let target = if k == "var" { Self::func_scope(scope) } else { scope.clone() };
                        self.declare(&target, n, v, k == "const");
                        Ok(())
                    }
                    None => self.assign_var(scope, n, v),
                }
            }
            Pat::Arr(items, d) => {
                let v = match (v, d) {
                    (V::Undef, Some(d)) => self.eval(d, scope)?,
                    (v, _) => v,
                };
                let list = self.items(&v)?;
                for (i, it) in items.iter().enumerate() {
                    if let Some(p) = it {
                        self.bind(p, list.get(i).cloned().unwrap_or(V::Undef), scope, kind)?;
                    }
                }
                Ok(())
            }
            Pat::Obj(props, d) => {
                let v = match (v, d) {
                    (V::Undef, Some(d)) => self.eval(d, scope)?,
                    (v, _) => v,
                };
                for (k, p) in props {
                    let x = self.get(&v, k)?;
                    self.bind(p, x, scope, kind)?;
                }
                Ok(())
            }
        }
    }

    // ───────────────────────── running

    /// Runs a script in the global scope; the value of its last expression.
    pub fn run(&mut self, src: &str) -> Result<V, String> {
        let prog = Parser::program(src)?;
        let g = self.gscope.clone();
        self.hoist(&prog, &g);
        let mut last = V::Undef;
        for s in &prog {
            if let S::Expr(e) = s {
                match self.eval(e, &g) {
                    Ok(v) => last = v,
                    Err(c) => return Err(self.uncaught(c)),
                }
                continue;
            }
            self.completion = None;
            match self.exec(s, &g) {
                Ok(()) => {
                    if let Some(v) = self.completion.take() {
                        last = v;
                    }
                }
                Err(Ctl::Ret(v)) => return Ok(v),
                Err(c) => return Err(self.uncaught(c)),
            }
        }
        Ok(last)
    }

    /// Runs a script with `this` standing for an object (a field, the document).
    pub fn run_with_this(&mut self, src: &str, this: V) -> Result<V, String> {
        let old = std::mem::replace(&mut self.gscope.borrow_mut().this, this);
        let r = self.run(src);
        self.gscope.borrow_mut().this = old;
        r
    }

    /// What `this` is at the top of scripts.
    pub fn set_global_this(&mut self, this: V) {
        self.gscope.borrow_mut().this = this;
    }

    #[inline(never)]
    fn stack_here() -> usize {
        let probe = 0u8;
        std::hint::black_box(&probe) as *const u8 as usize
    }

    fn stack_used(&self) -> usize {
        self.stack_base.abs_diff(Self::stack_here())
    }

    /// Stops the running script beyond any `catch`.
    pub fn halt(&mut self) {
        self.steps = self.limit.saturating_add(1);
    }

    /// Lets a script run again after [`Interp::halt`] or a long one.
    pub fn resume(&mut self) {
        self.steps = 0;
    }

    /// A script that was not caught, as text.
    pub fn uncaught(&mut self, c: Ctl) -> String {
        match c {
            Ctl::Throw(v) => {
                if let V::Obj(o) = &v {
                    if o.borrow().class == "Error" {
                        let n = self.get(&v, "name").ok().map(|x| self.to_str(&x).map(|s| s.to_string()).unwrap_or_default()).unwrap_or_default();
                        let m = self.get(&v, "message").ok().map(|x| self.to_str(&x).map(|s| s.to_string()).unwrap_or_default()).unwrap_or_default();
                        return format!("{n}: {m}");
                    }
                }
                self.to_str(&v).map(|s| s.to_string()).unwrap_or_else(|_| "an error".into())
            }
            Ctl::Brk(_) | Ctl::Cont(_) => "SyntaxError: break or continue outside a loop".into(),
            Ctl::Ret(_) => String::new(),
        }
    }

    fn exec_list(&mut self, list: &[S], scope: &Scope) -> R<()> {
        for s in list {
            self.exec(s, scope)?;
        }
        Ok(())
    }

    fn block_scope(&mut self, list: &[S], scope: &Scope) -> Scope {
        let needs = list.iter().any(|s| matches!(s, S::Var("let" | "const", _) | S::Fun(_)));
        if !needs {
            return scope.clone();
        }
        let this = V::Undef;
        let s = self.scope(scope, false, this);
        self.functions(list, &s);
        s
    }

    /// A loop's body ended: whether the loop goes on.
    fn looped(r: R<()>, label: Option<&Rc<str>>) -> R<bool> {
        match r {
            Ok(()) => Ok(true),
            Err(Ctl::Brk(None)) => Ok(false),
            Err(Ctl::Cont(None)) => Ok(true),
            Err(Ctl::Brk(Some(l))) if label == Some(&l) => Ok(false),
            Err(Ctl::Cont(Some(l))) if label == Some(&l) => Ok(true),
            Err(c) => Err(c),
        }
    }

    fn exec(&mut self, s: &S, scope: &Scope) -> R<()> {
        self.exec_labeled(s, scope, None)
    }

    fn exec_labeled(&mut self, s: &S, scope: &Scope, label: Option<&Rc<str>>) -> R<()> {
        self.tick()?;
        match s {
            S::Empty | S::Fun(_) => Ok(()),
            S::Expr(e) => {
                let v = self.eval(e, scope)?;
                self.completion = Some(v);
                Ok(())
            }
            S::Var(kind, decls) => {
                for (p, init) in decls {
                    let v = match init {
                        Some(e) => self.eval(e, scope)?,
                        None if *kind == "var" => {
                            // `var x;` leaves a value it has.
                            if let Pat::Id(n, None) = p {
                                if Self::func_scope(scope).borrow().vars.contains_key(n) {
                                    continue;
                                }
                            }
                            V::Undef
                        }
                        None => V::Undef,
                    };
                    self.bind(p, v, scope, Some(kind))?;
                }
                Ok(())
            }
            S::If(c, a, b) => {
                let c = self.eval(c, scope)?;
                if Self::truthy(&c) {
                    self.exec(a, scope)
                } else if let Some(b) = b {
                    self.exec(b, scope)
                } else {
                    Ok(())
                }
            }
            S::Block(list) => {
                let s = self.block_scope(list, scope);
                self.exec_list(list, &s)
            }
            S::For(init, test, upd, body) => {
                let s = self.scope(scope, false, V::Undef);
                if let Some(i) = init {
                    self.exec(i, &s)?;
                }
                loop {
                    self.tick()?;
                    if let Some(t) = test {
                        let c = self.eval(t, &s)?;
                        if !Self::truthy(&c) {
                            break;
                        }
                    }
                    if !Self::looped(self.exec(body, &s), label)? {
                        break;
                    }
                    if let Some(u) = upd {
                        self.eval(u, &s)?;
                    }
                }
                Ok(())
            }
            S::ForIn(kind, pat, of, obj, body) => {
                let o = self.eval(obj, scope)?;
                let list: Vec<V> = if *of {
                    self.items(&o)?
                } else if o.is_nullish() {
                    Vec::new()
                } else {
                    // Own keys, then those of the prototypes that are not built in.
                    let mut ks = self.keys(&o);
                    if let V::Obj(ob) = &o {
                        let mut p = ob.borrow().proto.clone();
                        while let Some(pp) = p {
                            let builtin = [&self.p.object, &self.p.array, &self.p.function, &self.p.string, &self.p.number, &self.p.date, &self.p.error, &self.p.regexp, &self.p.boolean].iter().any(|b| Rc::ptr_eq(b, &pp));
                            if !builtin {
                                for (k, _) in &pp.borrow().props {
                                    if !ks.contains(k) {
                                        ks.push(k.clone());
                                    }
                                }
                            }
                            p = pp.borrow().proto.clone();
                        }
                    }
                    ks.into_iter().map(V::Str).collect()
                };
                let s = self.scope(scope, false, V::Undef);
                for item in list {
                    self.tick()?;
                    self.bind(pat, item, &s, *kind)?;
                    if !Self::looped(self.exec(body, &s), label)? {
                        break;
                    }
                }
                Ok(())
            }
            S::While(c, body) => {
                loop {
                    self.tick()?;
                    let v = self.eval(c, scope)?;
                    if !Self::truthy(&v) || !Self::looped(self.exec(body, scope), label)? {
                        break;
                    }
                }
                Ok(())
            }
            S::Do(body, c) => {
                loop {
                    self.tick()?;
                    if !Self::looped(self.exec(body, scope), label)? {
                        break;
                    }
                    let v = self.eval(c, scope)?;
                    if !Self::truthy(&v) {
                        break;
                    }
                }
                Ok(())
            }
            S::Ret(e) => {
                let v = match e {
                    Some(e) => self.eval(e, scope)?,
                    None => V::Undef,
                };
                Err(Ctl::Ret(v))
            }
            S::Brk(l) => Err(Ctl::Brk(l.clone())),
            S::Cont(l) => Err(Ctl::Cont(l.clone())),
            S::Throw(e) => {
                let v = self.eval(e, scope)?;
                Err(Ctl::Throw(v))
            }
            S::Try(body, catch, fin) => {
                let s = self.block_scope(body, scope);
                let mut r = self.exec_list(body, &s);
                if let (Err(Ctl::Throw(v)), Some((p, c))) = (&r, catch) {
                    let v = v.clone();
                    // Running out of steps is not caught.
                    let too_long = self.steps > self.limit;
                    if !too_long {
                        let cs = self.scope(scope, false, V::Undef);
                        if let Some(p) = p {
                            self.bind(p, v, &cs, Some("let"))?;
                        }
                        self.functions(c, &cs);
                        r = self.exec_list(c, &cs);
                    }
                }
                if let Some(f) = fin {
                    let fs = self.block_scope(f, scope);
                    self.exec_list(f, &fs)?;
                }
                r
            }
            S::Switch(d, cases) => {
                let v = self.eval(d, scope)?;
                let s = self.scope(scope, false, V::Undef);
                let mut hit = None;
                for (i, (t, _)) in cases.iter().enumerate() {
                    if let Some(t) = t {
                        let x = self.eval(t, &s)?;
                        if Self::strict_eq(&v, &x) {
                            hit = Some(i);
                            break;
                        }
                    }
                }
                let start = hit.or_else(|| cases.iter().position(|c| c.0.is_none()));
                if let Some(start) = start {
                    for (_, body) in &cases[start..] {
                        self.functions(body, &s);
                        match self.exec_list(body, &s) {
                            Ok(()) => {}
                            Err(Ctl::Brk(None)) => return Ok(()),
                            Err(c) => return Err(c),
                        }
                    }
                }
                Ok(())
            }
            S::Label(l, body) => match self.exec_labeled(body, scope, Some(l)) {
                Err(Ctl::Brk(Some(x))) if &x == l => Ok(()),
                r => r,
            },
        }
    }

    // ───────────────────────── expressions

    pub fn eval(&mut self, e: &E, scope: &Scope) -> R<V> {
        if self.stack_used() > STACK_BUDGET {
            return Err(self.error("RangeError", "too much recursion"));
        }
        match e {
            E::Num(n) => Ok(V::Num(*n)),
            E::Str(s) => Ok(V::Str(s.clone())),
            E::Bool(b) => Ok(V::Bool(*b)),
            E::Null => Ok(V::Null),
            E::Undef => Ok(V::Undef),
            E::This => Ok(Self::this_of(scope)),
            E::Id(n) => self.lookup(scope, n),
            E::Tmpl(strs, exprs) => {
                let mut out = String::new();
                for (i, s) in strs.iter().enumerate() {
                    out += s;
                    if let Some(x) = exprs.get(i) {
                        let v = self.eval(x, scope)?;
                        out += &self.to_str(&v)?;
                    }
                }
                Ok(V::Str(out.into()))
            }
            E::Re(src, flags) => builtins::regexp(self, src, flags),
            E::Arr(items) => {
                let mut out = Vec::with_capacity(items.len());
                for it in items {
                    match it {
                        None => out.push(V::Undef),
                        Some(E::Spread(x)) => {
                            let v = self.eval(x, scope)?;
                            out.extend(self.items(&v)?);
                        }
                        Some(x) => out.push(self.eval(x, scope)?),
                    }
                }
                Ok(self.array(out))
            }
            E::Obj(props) => {
                let o = self.plain();
                for p in props {
                    match p {
                        Prop::Val(k, x) => {
                            let v = self.eval(x, scope)?;
                            o.borrow_mut().set_own(k, v);
                        }
                        Prop::Computed(k, x) => {
                            let k = self.eval(k, scope)?;
                            let k = self.key(&k)?;
                            let v = self.eval(x, scope)?;
                            o.borrow_mut().set_own(&k, v);
                        }
                        Prop::Get(k, f) | Prop::Set(k, f) => {
                            let fv = self.closure(f, scope);
                            let get = matches!(p, Prop::Get(..));
                            let mut b = o.borrow_mut();
                            let (g, s) = match b.own(k) {
                                Some(Slot::Acc(g, s)) => (g.clone(), s.clone()),
                                _ => (None, None),
                            };
                            let slot = if get { Slot::Acc(Some(fv), s) } else { Slot::Acc(g, Some(fv)) };
                            match b.props.iter_mut().find(|x| x.0 == *k) {
                                Some(x) => x.1 = slot,
                                None => b.props.push((k.clone(), slot)),
                            }
                        }
                        Prop::Spread(x) => {
                            let v = self.eval(x, scope)?;
                            for k in self.keys(&v) {
                                let x = self.get(&v, &k)?;
                                o.borrow_mut().set_own(&k, x);
                            }
                        }
                    }
                }
                Ok(V::Obj(o))
            }
            E::Fun(f) => {
                let v = self.closure(f, scope);
                // A named function expression sees itself by its name.
                if let (Some(n), false) = (&f.name, f.arrow) {
                    let s = self.scope(scope, false, V::Undef);
                    s.borrow_mut().vars.insert(n.clone(), (v.clone(), false));
                    if let V::Obj(o) = &v {
                        if let Kind::Fun(_, sc) = &mut o.borrow_mut().kind {
                            *sc = s;
                        }
                    }
                }
                Ok(v)
            }
            E::Spread(_) => Err(self.error("SyntaxError", "unexpected ...")),
            E::Un(op, x) => self.unary(op, x, scope),
            E::Upd(prefix, inc, target) => {
                let old = self.eval(target, scope)?;
                let old = self.to_num(&old)?;
                let new = if *inc { old + 1.0 } else { old - 1.0 };
                self.store(target, V::Num(new), scope)?;
                Ok(V::Num(if *prefix { new } else { old }))
            }
            E::Bin(op, a, b) => {
                let a = self.eval(a, scope)?;
                let b = self.eval(b, scope)?;
                self.binary(op, &a, &b)
            }
            E::Log(op, a, b) => {
                let a = self.eval(a, scope)?;
                let take_a = match *op {
                    "&&" => !Self::truthy(&a),
                    "||" => Self::truthy(&a),
                    _ => !a.is_nullish(),
                };
                if take_a {
                    Ok(a)
                } else {
                    self.eval(b, scope)
                }
            }
            E::Asg(op, target, value) => {
                let v = if *op == "=" {
                    let v = self.eval(value, scope)?;
                    // A function given a name by the assignment.
                    v
                } else if matches!(*op, "&&=" | "||=" | "??=") {
                    let cur = self.eval(target, scope)?;
                    let keep = match *op {
                        "&&=" => !Self::truthy(&cur),
                        "||=" => Self::truthy(&cur),
                        _ => !cur.is_nullish(),
                    };
                    if keep {
                        return Ok(cur);
                    }
                    self.eval(value, scope)?
                } else {
                    let cur = self.eval(target, scope)?;
                    let x = self.eval(value, scope)?;
                    self.binary(&op[..op.len() - 1], &cur, &x)?
                };
                self.store(target, v.clone(), scope)?;
                Ok(v)
            }
            E::AsgPat(p, value) => {
                let v = self.eval(value, scope)?;
                self.bind(p, v.clone(), scope, None)?;
                Ok(v)
            }
            E::Cond(c, a, b) => {
                let c = self.eval(c, scope)?;
                if Self::truthy(&c) {
                    self.eval(a, scope)
                } else {
                    self.eval(b, scope)
                }
            }
            E::Seq(list) => {
                let mut last = V::Undef;
                for x in list {
                    last = self.eval(x, scope)?;
                }
                Ok(last)
            }
            E::Mem(o, k, opt) => {
                let ov = self.eval(o, scope)?;
                if *opt && ov.is_nullish() {
                    return Ok(V::Undef);
                }
                let kv = self.eval(k, scope)?;
                let k = self.key(&kv)?;
                self.get(&ov, &k)
            }
            E::Call(callee, args, opt) => {
                let (f, this) = match &**callee {
                    E::Mem(o, k, mopt) => {
                        let ov = self.eval(o, scope)?;
                        if *mopt && ov.is_nullish() {
                            return Ok(V::Undef);
                        }
                        let kv = self.eval(k, scope)?;
                        let k = self.key(&kv)?;
                        let f = self.get(&ov, &k)?;
                        if !self.callable(&f) && !(*opt && f.is_nullish()) {
                            let what = describe(o);
                            return Err(self.type_err(&format!("{what}.{k} is not a function")));
                        }
                        (f, ov)
                    }
                    other => {
                        let f = self.eval(other, scope)?;
                        if !self.callable(&f) && !(*opt && f.is_nullish()) {
                            let what = describe(other);
                            return Err(self.type_err(&format!("{what} is not a function")));
                        }
                        (f, V::Undef)
                    }
                };
                if *opt && f.is_nullish() {
                    return Ok(V::Undef);
                }
                let args = self.eval_args(args, scope)?;
                self.call(&f, this, args)
            }
            E::New(callee, args) => {
                let f = self.eval(callee, scope)?;
                let args = self.eval_args(args, scope)?;
                self.construct(&f, args, &describe(callee))
            }
        }
    }

    fn eval_args(&mut self, args: &[E], scope: &Scope) -> R<Vec<V>> {
        let mut out = Vec::with_capacity(args.len());
        for a in args {
            if let E::Spread(x) = a {
                let v = self.eval(x, scope)?;
                out.extend(self.items(&v)?);
            } else {
                out.push(self.eval(a, scope)?);
            }
        }
        Ok(out)
    }

    fn store(&mut self, target: &E, v: V, scope: &Scope) -> R<()> {
        match target {
            E::Id(n) => self.assign_var(scope, n, v),
            E::Mem(o, k, _) => {
                let ov = self.eval(o, scope)?;
                let kv = self.eval(k, scope)?;
                let k = self.key(&kv)?;
                self.put(&ov, &k, v)
            }
            _ => Err(self.error("SyntaxError", "invalid assignment target")),
        }
    }

    fn unary(&mut self, op: &str, x: &E, scope: &Scope) -> R<V> {
        match op {
            "typeof" => {
                if let E::Id(n) = x {
                    return match self.lookup(scope, n) {
                        Ok(v) => Ok(V::str(self.type_of(&v))),
                        Err(_) => Ok(V::str("undefined")),
                    };
                }
                let v = self.eval(x, scope)?;
                Ok(V::str(self.type_of(&v)))
            }
            "delete" => {
                if let E::Mem(o, k, _) = x {
                    let ov = self.eval(o, scope)?;
                    let kv = self.eval(k, scope)?;
                    let k = self.key(&kv)?;
                    if let V::Obj(ob) = &ov {
                        let mut b = ob.borrow_mut();
                        if let Kind::Array(a) = &mut b.kind {
                            if let Ok(i) = k.parse::<usize>() {
                                if i < a.len() {
                                    a[i] = V::Undef;
                                }
                            }
                        }
                        b.props.retain(|p| p.0 != k);
                    }
                }
                Ok(V::Bool(true))
            }
            "void" => {
                self.eval(x, scope)?;
                Ok(V::Undef)
            }
            _ => {
                let v = self.eval(x, scope)?;
                Ok(match op {
                    "!" => V::Bool(!Self::truthy(&v)),
                    "-" => V::Num(-self.to_num(&v)?),
                    "+" => V::Num(self.to_num(&v)?),
                    _ => V::Num(f64::from(!Self::to_i32(self.to_num(&v)?))),
                })
            }
        }
    }

    pub fn binary(&mut self, op: &str, a: &V, b: &V) -> R<V> {
        Ok(match op {
            "+" => {
                let pa = self.to_prim(a, false)?;
                let pb = self.to_prim(b, false)?;
                if matches!(pa, V::Str(_)) || matches!(pb, V::Str(_)) {
                    let mut s = self.to_str(&pa)?.to_string();
                    s += &self.to_str(&pb)?;
                    if s.len() > 64 << 20 {
                        return Err(self.error("RangeError", "string too long"));
                    }
                    V::Str(s.into())
                } else {
                    V::Num(self.to_num(&pa)? + self.to_num(&pb)?)
                }
            }
            "-" => V::Num(self.to_num(a)? - self.to_num(b)?),
            "*" => V::Num(self.to_num(a)? * self.to_num(b)?),
            "/" => V::Num(self.to_num(a)? / self.to_num(b)?),
            "%" => {
                let (x, y) = (self.to_num(a)?, self.to_num(b)?);
                V::Num(x % y)
            }
            "**" => V::Num(self.to_num(a)?.powf(self.to_num(b)?)),
            "==" => V::Bool(self.loose_eq(a, b)?),
            "!=" => V::Bool(!self.loose_eq(a, b)?),
            "===" => V::Bool(Self::strict_eq(a, b)),
            "!==" => V::Bool(!Self::strict_eq(a, b)),
            "<" | ">" | "<=" | ">=" => {
                let pa = self.to_prim(a, false)?;
                let pb = self.to_prim(b, false)?;
                if let (V::Str(x), V::Str(y)) = (&pa, &pb) {
                    let o = x.encode_utf16().cmp(y.encode_utf16());
                    V::Bool(match op {
                        "<" => o.is_lt(),
                        ">" => o.is_gt(),
                        "<=" => o.is_le(),
                        _ => o.is_ge(),
                    })
                } else {
                    let (x, y) = (self.to_num(&pa)?, self.to_num(&pb)?);
                    V::Bool(match op {
                        "<" => x < y,
                        ">" => x > y,
                        "<=" => x <= y,
                        _ => x >= y,
                    })
                }
            }
            "&" | "|" | "^" | "<<" | ">>" => {
                let (x, y) = (Self::to_i32(self.to_num(a)?), Self::to_i32(self.to_num(b)?));
                V::Num(f64::from(match op {
                    "&" => x & y,
                    "|" => x | y,
                    "^" => x ^ y,
                    "<<" => x.wrapping_shl(y as u32 & 31),
                    _ => x.wrapping_shr(y as u32 & 31),
                }))
            }
            ">>>" => {
                let (x, y) = (Self::to_i32(self.to_num(a)?) as u32, Self::to_i32(self.to_num(b)?) as u32);
                V::Num(f64::from(x.wrapping_shr(y & 31)))
            }
            "instanceof" => {
                if !self.callable(b) {
                    return Err(self.type_err("the right side of instanceof is not a function"));
                }
                let proto = self.get(b, "prototype")?;
                let (V::Obj(target), V::Obj(o)) = (&proto, a) else { return Ok(V::Bool(false)) };
                let mut cur = o.borrow().proto.clone();
                while let Some(c) = cur {
                    if Rc::ptr_eq(&c, target) {
                        return Ok(V::Bool(true));
                    }
                    cur = c.borrow().proto.clone();
                }
                V::Bool(false)
            }
            "in" => {
                let k = self.key(a)?;
                V::Bool(self.has(b, &k)?)
            }
            _ => return Err(self.error("SyntaxError", &format!("unknown operator {op}"))),
        })
    }

    // ───────────────────────── calls

    pub fn call(&mut self, f: &V, this: V, args: Vec<V>) -> R<V> {
        self.tick()?;
        let V::Obj(fo) = f else { return Err(self.type_err("not a function")) };
        enum Call {
            Fun(Rc<FnDef>, Scope),
            Native(&'static str, V),
            Bound(V, V, Vec<V>),
        }
        let c = match &fo.borrow().kind {
            Kind::Fun(d, s) => Call::Fun(d.clone(), s.clone()),
            Kind::Native(n, d) => Call::Native(n, d.clone()),
            Kind::Bound(f, t, a) => Call::Bound(f.clone(), t.clone(), a.clone()),
            _ => return Err(self.type_err("not a function")),
        };
        self.depth += 1;
        if self.depth > 120 || self.stack_used() > STACK_BUDGET {
            self.depth -= 1;
            return Err(self.error("RangeError", "too much recursion"));
        }
        let outer = self.completion.take();
        let r = match c {
            Call::Fun(d, s) => self.call_fun(&d, &s, this, args, f),
            Call::Native(n, data) => builtins::call(self, n, &data, this, args, false),
            Call::Bound(g, t, mut a) => {
                a.extend(args);
                self.call(&g, t, a)
            }
        };
        self.depth -= 1;
        self.completion = outer;
        r
    }

    fn call_fun(&mut self, d: &Rc<FnDef>, closure: &Scope, this: V, args: Vec<V>, callee: &V) -> R<V> {
        let s = if d.arrow { self.scope(closure, false, V::Undef) } else { self.scope(closure, true, this) };
        let key = Rc::as_ptr(d);
        let uses = match self.uses_args.get(&key) {
            Some(u) => *u,
            None => {
                let u = !d.arrow && format!("{:?}", d.body).contains("Id(\"arguments\")");
                self.uses_args.insert(key, u);
                u
            }
        };
        if uses {
            let a = self.array(args.clone());
            if let V::Obj(o) = &a {
                o.borrow_mut().set_own("callee", callee.clone());
            }
            s.borrow_mut().vars.insert("arguments".into(), (a, false));
        }
        for (i, p) in d.params.iter().enumerate() {
            self.bind(p, args.get(i).cloned().unwrap_or(V::Undef), &s, Some("let"))?;
        }
        if let Some(r) = &d.rest {
            let rest = self.array(args.get(d.params.len()..).map(|x| x.to_vec()).unwrap_or_default());
            s.borrow_mut().vars.insert(r.clone(), (rest, false));
        }
        self.hoist(&d.body, &s);
        match self.exec_list(&d.body, &s) {
            Ok(()) => Ok(V::Undef),
            Err(Ctl::Ret(v)) => Ok(v),
            Err(Ctl::Brk(_) | Ctl::Cont(_)) => Ok(V::Undef),
            Err(c) => Err(c),
        }
    }

    pub fn construct(&mut self, f: &V, args: Vec<V>, what: &str) -> R<V> {
        let V::Obj(fo) = f else { return Err(self.type_err(&format!("{what} is not a constructor"))) };
        let native = match &fo.borrow().kind {
            Kind::Native(n, d) => Some((*n, d.clone())),
            Kind::Fun(d, _) if d.arrow => return Err(self.type_err(&format!("{what} is not a constructor"))),
            Kind::Fun(..) | Kind::Bound(..) => None,
            _ => return Err(self.type_err(&format!("{what} is not a constructor"))),
        };
        if let Some((n, d)) = native {
            self.tick()?;
            return builtins::call(self, n, &d, V::Undef, args, true);
        }
        let proto = self.get(f, "prototype")?;
        let o = self.new_obj("Object", proto.obj().cloned().or_else(|| Some(self.p.object.clone())), Kind::Plain);
        let this = V::Obj(o);
        let r = self.call(f, this.clone(), args)?;
        Ok(if matches!(r, V::Obj(_)) { r } else { this })
    }
}

fn pat_names(p: &Pat, out: &mut Vec<Rc<str>>) {
    match p {
        Pat::Id(n, _) => out.push(n.clone()),
        Pat::Arr(items, _) => items.iter().flatten().for_each(|x| pat_names(x, out)),
        Pat::Obj(props, _) => props.iter().for_each(|x| pat_names(&x.1, out)),
    }
}

/// How a callee is written, for messages.
fn describe(e: &E) -> String {
    match e {
        E::Id(n) => n.to_string(),
        E::This => "this".into(),
        E::Mem(o, k, _) => match &**k {
            E::Str(s) => format!("{}.{s}", describe(o)),
            _ => format!("{}[…]", describe(o)),
        },
        E::Call(c, _, _) => format!("{}(…)", describe(c)),
        _ => "the expression".into(),
    }
}

#[cfg(test)]
mod tests;
