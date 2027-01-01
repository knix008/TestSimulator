//! The interpreter. `Machine::run` works for a while and gives control back; what waits (a message
//! box, a form) is answered with `Machine::answer`.

use super::error::{RtError, Run};
use super::library::{self, Special};
use super::objects::{take_dead, HostRef, Instance, Obj};
use super::ops;
use super::value::{Array, Slot, Ty, Value, Var, MAX_ELEMENTS};
use super::{dates, korean};
use crate::lang::ast::{BinOp, ProcKind};
use crate::lang::compiler::{OnError, Op, PrintItem, Proc, Program, ResumeAt, Shape, VarRef};
use crate::lang::SyntaxError;
use crate::project::ModuleKind;
use serde_json::{json, Value as Json};
use std::borrow::Cow;
use std::cell::{Cell, RefCell};
use std::collections::{HashMap, HashSet};
use std::rc::{Rc, Weak};

mod bytes;
pub mod reach;

/// The arguments of a built-in or host member.
#[derive(Default, Clone)]
pub struct Args {
    pub pos: Vec<Value>,
    pub named: Vec<(Rc<str>, Value)>,
}

impl Args {
    pub fn of(pos: Vec<Value>) -> Args {
        Args { pos, named: Vec::new() }
    }
    /// By position (from 0) or name (lower case); None when it was left out.
    pub fn get(&self, i: usize, name: &str) -> Option<Value> {
        self.pos.get(i).or_else(|| self.named.iter().find(|(n, _)| **n == *name).map(|(_, v)| v)).filter(|v| !matches!(v, Value::Missing)).cloned()
    }
    pub fn need(&self, i: usize, name: &str) -> Run<Value> {
        self.get(i, name).ok_or_else(|| RtError::new(449))
    }
    pub fn is_empty(&self) -> bool {
        self.pos.is_empty() && self.named.is_empty()
    }
}

/// How a member is used.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Access {
    /// Its value is wanted.
    Get,
    /// A statement: the result is not used.
    Call,
}

/// What a host member did.
pub enum Outcome {
    Done(Value),
    /// The user has to answer; `Host::answer` gets the token back.
    Ask(Json, u64),
    /// A procedure of the project runs; its result is the member's, or goes to `Host::finished`.
    Run(Target, Vec<Value>, Option<u64>),
    /// The handlers of these events run; then `Host::finished` gets the token and the parameters
    /// of the last one.
    Events(Vec<Event>, u64),
}

pub enum Target {
    /// `Proc` or `Module.Proc`.
    Name(String),
    /// A procedure of the module behind an object (lower case); nothing happens when it is missing.
    Handler(HostRef, String),
}

/// Something happened to an object: `Worksheet_Change` and the like.
pub struct Event {
    pub source: HostRef,
    /// What a document module calls the object: "worksheet", "workbook", "document"…
    pub prefix: Cow<'static, str>,
    pub name: Cow<'static, str>,
    pub args: Vec<Value>,
    /// The host is told with this when the event's handlers have run (`Host::finished`), also when
    /// there is none.
    pub token: Option<u64>,
}

/// The app the code works with.
pub trait Host {
    // What names mean, asked while compiling (always lower case).
    fn constant(&self, name: &str) -> Option<Value>;
    fn global(&self, name: &str) -> bool;
    fn me_member(&self, module: &str, kind: ModuleKind, name: &str) -> bool;
    fn is_type(&self, name: &str) -> bool;
    /// The object behind a document or form module (a new one for each form made).
    fn document(&mut self, module: &str, kind: ModuleKind) -> Option<HostRef>;

    fn call_global(&mut self, name: &str, args: Args, access: Access) -> Run<Outcome>;
    fn put_global(&mut self, name: &str, args: Args, value: Value, set: bool) -> Run<()>;
    /// `name` is empty for the default member.
    fn call(&mut self, obj: &HostRef, name: &str, args: Args, access: Access) -> Run<Outcome>;
    /// Whether a member is given an object as it is, although the statement has no `Set`.
    fn takes_object(&self, _obj: &HostRef, _name: &str) -> bool {
        false
    }
    fn put(&mut self, obj: &HostRef, name: &str, args: Args, value: Value, set: bool) -> Run<()>;
    /// How many items For Each goes through.
    fn count(&mut self, obj: &HostRef) -> Run<usize>;
    fn item(&mut self, obj: &HostRef, i: usize) -> Run<Value>;
    /// Whether an object is of a type (lower case).
    fn matches(&self, obj: &HostRef, ty: &str) -> bool;
    fn create(&mut self, class: &str) -> Option<Value>;
    fn answer(&mut self, token: u64, answer: Json) -> Run<Outcome>;
    /// A procedure started by `Outcome::Run` with a token ended: its result and its parameters.
    fn finished(&mut self, token: u64, result: Value, params: Vec<Value>) -> Run<Outcome>;
    fn events(&mut self) -> Vec<Event>;
    /// Objects the user closed (forms): the modules behind them start anew when used again.
    fn gone(&mut self) -> Vec<HostRef> {
        Vec::new()
    }
}

/// Sets a member of a host object; where the member is an object itself (`x.TextRange = "a"`,
/// `doc.Properties("Title") = "a"`), that object's default member takes the value.
fn host_put(host: &mut dyn Host, h: &HostRef, name: &str, a: Args, v: Value, set: bool) -> Run<()> {
    if set || name.is_empty() || matches!(v, Value::Object(_)) {
        return host.put(h, name, a, v, set);
    }
    let e = match host.put(h, name, a.clone(), v.clone(), false) {
        Err(e) if e.number == 438 => e,
        r => return r,
    };
    match host.call(h, name, a, Access::Get) {
        Ok(Outcome::Done(Value::Object(Some(Obj::Host(inner))))) => host.put(&inner, "", Args::default(), v, false).map_err(|_| e),
        _ => Err(e),
    }
}

/// Something that can be assigned to.
#[derive(Clone)]
enum Place {
    Slot(Slot),
    Elem(Box<Place>, usize),
    Field(Box<Place>, usize),
}

#[derive(Clone)]
enum Item {
    V(Value),
    P(Place),
}

type Names = Option<Rc<[Option<Rc<str>>]>>;

enum Ret {
    Push,
    Discard,
    At(usize),
    Token(u64),
    /// The same for an event: nothing waits for a value.
    Told(u64),
    Index(Vec<Item>, Names),
    Put(Vec<Item>, Names, Value, bool),
}

#[derive(Clone, Copy)]
enum Handler {
    None,
    Next,
    Goto(u32),
}

enum Iter {
    Array(Rc<Array>, usize),
    List(Vec<Value>, usize),
    Host(HostRef, usize, usize),
}

struct Frame {
    proc: Rc<Proc>,
    pc: usize,
    base: usize,
    locals: Vec<Slot>,
    me: Option<Rc<Instance>>,
    ret: Ret,
    handler: Handler,
    handling: bool,
    stmt: usize,
    resume_stmt: usize,
    resume_at: usize,
    gosubs: Vec<usize>,
    line: u32,
    copy_back: Vec<(Place, Slot)>,
    iters: Vec<Option<Iter>>,
    withs: Vec<Option<Item>>,
}

struct Printing {
    /// 0: the immediate output.
    file: i32,
    write: bool,
    text: String,
    items: usize,
}

enum FileState {
    Read(Vec<char>, usize),
    Write(String, String),
    /// Open … For Binary or Random.
    Bytes(Box<bytes::ByteFile>),
}

impl FileState {
    /// What the page is asked when the file is closed.
    fn save(self) -> Option<Json> {
        match self {
            FileState::Read(..) => None,
            FileState::Write(path, text) => Some(json!({ "kind": "save", "path": path, "text": text })),
            FileState::Bytes(f) => f.save(),
        }
    }
}

enum Waiting {
    MsgBox,
    InputBox,
    Open(i32, String, bool),
    /// A file of bytes: its number and the rest of it.
    OpenBytes(i32, Box<bytes::ByteFile>),
    Save,
    /// An answer that means nothing: the result is empty.
    Nothing,
    Files(reach::Want),
    Host(u64),
}

/// Why a run ended early.
#[derive(Debug, Clone, PartialEq)]
pub struct Failure {
    pub number: i32,
    pub message: String,
    pub module: String,
    pub proc: String,
    pub line: u32,
    /// A mistake in the code, found when the procedure was called.
    pub compile: bool,
}

#[derive(Debug)]
pub enum Status {
    Done(Value),
    /// The time slice is over: call `run` again.
    More,
    Ask(Json),
    /// Stopped at a line (`Stop`, a breakpoint or one step).
    Paused { module: String, line: u32 },
    Failed(Failure),
}

enum Flow {
    Next,
    Ask(Json),
    Pause,
    Yield,
}

#[derive(Default)]
struct ErrState {
    number: i32,
    message: String,
    source: String,
    line: i32,
}

pub struct Machine {
    pub program: Rc<Program>,
    vars: Vec<Vec<Slot>>,
    instances: Vec<Option<Rc<Instance>>>,
    /// Objects behind modules, to find whose handler an event belongs to.
    owners: Vec<(HostRef, Weak<Instance>)>,
    sinks: Vec<(HostRef, Weak<Instance>, Rc<str>)>,
    frames: Vec<Frame>,
    stack: Vec<Item>,
    prints: Vec<Printing>,
    files: HashMap<i32, FileState>,
    /// The questions about files that were closed together.
    saves: Vec<Json>,
    waiting: Option<Waiting>,
    err: ErrState,
    erl: i32,
    fatal: Option<Failure>,
    failed_answer: Option<RtError>,
    result: Value,
    /// The frame changed: the loop reads the procedure again.
    switched: bool,
    column: usize,
    pub output: String,
    pub steps: u64,
    pub max_steps: u64,
    pub step_mode: bool,
    pub breaks: HashSet<(usize, u32)>,
    ended: bool,
    again: Option<Json>,
    /// What the page is asked to do without an answer (timers, a beep).
    pub wishes: Vec<Json>,
    /// The user's name as the app's settings have it, and the size of the screen.
    pub user: String,
    pub screen: (i32, i32),
    /// The names Dir still gives.
    dir: Vec<String>,
    /// The procedures AddressOf named.
    addresses: Vec<String>,
    timers: i64,
}

const MAX_DEPTH: usize = 3000;
const MAX_OUTPUT: usize = 2_000_000;

fn with_ref<R>(p: &Place, f: &mut dyn FnMut(&Value) -> Run<R>) -> Run<R> {
    match p {
        Place::Slot(s) => f(&s.val.borrow()),
        Place::Elem(b, i) => with_ref(b, &mut |v| match v {
            Value::Array(a) => f(a.data.get(*i).ok_or_else(|| RtError::new(9))?),
            _ => Err(RtError::new(13)),
        }),
        Place::Field(b, i) => with_ref(b, &mut |v| match v {
            Value::Record(r) => f(r.fields.get(*i).ok_or_else(|| RtError::new(51))?),
            _ => Err(RtError::new(13)),
        }),
    }
}

fn with_mut<R>(p: &Place, f: &mut dyn FnMut(&mut Value, &Ty) -> Run<R>) -> Run<R> {
    match p {
        Place::Slot(s) => f(&mut s.val.borrow_mut(), &s.ty),
        Place::Elem(b, i) => with_mut(b, &mut |v, _| match v {
            Value::Array(a) => {
                let a = Rc::make_mut(a);
                let Array { data, ty, .. } = a;
                f(data.get_mut(*i).ok_or_else(|| RtError::new(9))?, ty)
            }
            _ => Err(RtError::new(13)),
        }),
        Place::Field(b, i) => with_mut(b, &mut |v, _| match v {
            Value::Record(r) => {
                let r = Rc::make_mut(r);
                let def = r.def.clone();
                f(r.fields.get_mut(*i).ok_or_else(|| RtError::new(51))?, &def.fields[*i].1)
            }
            _ => Err(RtError::new(13)),
        }),
    }
}

fn read(p: &Place) -> Run<Value> {
    if let Place::Slot(s) = p {
        return Ok(s.get());
    }
    with_ref(p, &mut |v| Ok(v.clone()))
}

/// Puts a value into a place, converted to its type. A copied array may be dimensioned again.
fn write(p: &Place, v: Value) -> Run<()> {
    let mut v = Some(match v {
        Value::Array(a) if a.fixed => Value::Array(Rc::new(Array { fixed: false, ..(*a).clone() })),
        v => v,
    });
    let old = with_mut(p, &mut |at, ty| {
        let mut new = v.take().unwrap_or_default().coerce(ty)?;
        if let (Value::Array(a), Ty::Array(_, dims)) = (&mut new, ty) {
            if !dims.is_empty() {
                Rc::make_mut(a).fixed = true;
            }
        }
        Ok(std::mem::replace(at, new))
    })?;
    drop(old);
    Ok(())
}

impl Machine {
    pub fn new(program: Rc<Program>) -> Machine {
        let n = program.modules.len();
        super::set_code_page(program.code_page);
        library::reset_random();
        Machine {
            vars: program.modules.iter().map(|m| if m.kind == ModuleKind::Module { m.vars.iter().map(|v| Var::new(v.ty.clone())).collect() } else { Vec::new() }).collect(),
            program,
            instances: vec![None; n],
            owners: Vec::new(),
            sinks: Vec::new(),
            frames: Vec::new(),
            stack: Vec::new(),
            prints: Vec::new(),
            files: HashMap::new(),
            saves: Vec::new(),
            waiting: None,
            err: ErrState::default(),
            erl: 0,
            fatal: None,
            failed_answer: None,
            result: Value::Empty,
            switched: false,
            column: 0,
            output: String::new(),
            steps: 0,
            max_steps: u64::MAX,
            step_mode: false,
            breaks: HashSet::new(),
            ended: false,
            again: None,
            wishes: Vec::new(),
            user: String::new(),
            screen: (1920, 1080),
            dir: Vec::new(),
            addresses: Vec::new(),
            timers: 0,
        }
    }

    pub fn is_running(&self) -> bool {
        !self.frames.is_empty() || self.waiting.is_some()
    }

    /// Ends what runs; variables keep their values.
    pub fn stop(&mut self) {
        self.frames.clear();
        self.stack.clear();
        self.prints.clear();
        self.files.clear();
        self.saves.clear();
        self.waiting = None;
        self.step_mode = false;
        take_dead();
    }

    /// Finds `Proc` or `Module.Proc`: (module, procedure).
    pub fn find(&self, name: &str) -> Option<(usize, u16)> {
        let name = name.rsplit('!').next().unwrap_or(name).trim().trim_matches('\'');
        let lower = name.to_lowercase();
        let (module, proc) = match lower.split_once('.') {
            Some((m, p)) => (Some(m), p),
            None => (None, lower.as_str()),
        };
        self.program.modules.iter().enumerate().filter(|(_, m)| matches!(m.kind, ModuleKind::Module | ModuleKind::Document) && module.is_none_or(|x| m.name.to_lowercase() == x)).find_map(|(i, m)| m.members.get(proc)?.call.map(|p| (i, p)))
    }

    /// Makes a procedure ready to run; `run` does it.
    pub fn start(&mut self, host: &mut dyn Host, name: &str, args: Vec<Value>) -> Result<(), Failure> {
        self.ended = false;
        self.steps = 0;
        self.result = Value::Empty;
        self.err = ErrState::default();
        self.fatal = None;
        self.prints.clear();
        // The documents' modules hear events from the start.
        for m in 0..self.program.modules.len() {
            if self.program.modules[m].kind == ModuleKind::Document {
                let _ = self.owner(host, m);
            }
        }
        let Some((m, p)) = self.find(name) else {
            if let Some(e) = self.program.modules.iter().find_map(|m| m.error.clone()) {
                return Err(compile_failure(&e, ""));
            }
            return Err(Failure { number: 35, message: super::error::message(35), module: String::new(), proc: name.into(), line: 0, compile: false });
        };
        let ready = self.owner(host, m).and_then(|me| {
            let proc = self.program.modules[m].procs[p as usize].clone();
            self.push_frame(host, proc, me, args.into_iter().map(Item::V).collect(), None, Ret::Push)
        });
        match ready {
            Ok(()) => Ok(()),
            Err(e) => Err(self.fatal.take().unwrap_or_else(|| Failure { number: e.number, message: e.message, module: self.program.modules[m].name.to_string(), proc: name.into(), line: self.program.modules[m].procs[p as usize].line, compile: false })),
        }
    }

    /// Starts an event's handler; false when the project has none.
    pub fn start_event(&mut self, host: &mut dyn Host, e: Event) -> Result<bool, Failure> {
        self.start_events(host, vec![e])
    }

    /// Starts the handlers of several events, one after the other.
    pub fn start_events(&mut self, host: &mut dyn Host, list: Vec<Event>) -> Result<bool, Failure> {
        if self.frames.is_empty() {
            self.ended = false;
            self.steps = 0;
            self.fatal = None;
            self.err = ErrState::default();
        }
        for m in 0..self.program.modules.len() {
            if self.program.modules[m].kind == ModuleKind::Document {
                let _ = self.owner(host, m);
            }
        }
        let before = self.frames.len();
        match self.raise_events(host, list) {
            Ok(()) => Ok(self.frames.len() > before),
            Err(e) => Err(self.fatal.take().unwrap_or(Failure { number: e.number, message: e.message, module: String::new(), proc: String::new(), line: 0, compile: false })),
        }
    }

    /// The parameters of the event handler that ended last (its Cancel, for one).
    pub fn last_result(&self) -> &Value {
        &self.result
    }

    /// The object a module's code belongs to; None for a standard module.
    fn owner(&mut self, host: &mut dyn Host, m: usize) -> Run<Option<Rc<Instance>>> {
        let kind = self.program.modules[m].kind;
        if !matches!(kind, ModuleKind::Document | ModuleKind::Form) {
            return Ok(None);
        }
        if let Some(i) = &self.instances[m] {
            return Ok(Some(i.clone()));
        }
        let i = self.make_instance(host, m);
        self.instances[m] = Some(i.clone());
        if kind == ModuleKind::Form {
            self.initialize(host, &i, "userform_initialize")?;
        }
        Ok(Some(i))
    }

    fn make_instance(&mut self, host: &mut dyn Host, m: usize) -> Rc<Instance> {
        let code = &self.program.modules[m];
        let behind = if matches!(code.kind, ModuleKind::Document | ModuleKind::Form) { host.document(&code.name, code.kind) } else { None };
        let ends = code.members.contains_key("class_terminate") || code.members.contains_key("userform_terminate");
        let i = Rc::new(Instance { class: m, class_name: code.name.clone(), vars: code.vars.iter().map(|v| Var::new(v.ty.clone())).collect(), host: behind.clone(), sinks: RefCell::new(Vec::new()), terminate: Cell::new(ends) });
        if let Some(h) = behind {
            self.owners.retain(|(_, w)| w.strong_count() > 0);
            self.owners.push((h, Rc::downgrade(&i)));
        }
        i
    }

    fn initialize(&mut self, host: &mut dyn Host, i: &Rc<Instance>, name: &str) -> Run<()> {
        if let Some(p) = self.program.modules[i.class].members.get(name).and_then(|m| m.call) {
            let proc = self.program.modules[i.class].procs[p as usize].clone();
            self.push_frame(host, proc, Some(i.clone()), Vec::new(), None, Ret::Discard)?;
        }
        Ok(())
    }

    /// A new object; a class's Class_Initialize is put on top to run next.
    fn create(&mut self, host: &mut dyn Host, class: &str) -> Run<Value> {
        let short = class.rsplit('.').next().unwrap_or(class);
        if let Some(m) = self.program.modules.iter().position(|m| matches!(m.kind, ModuleKind::Class | ModuleKind::Form) && m.name.to_lowercase() == short) {
            if let Some(e) = &self.program.modules[m].error {
                self.fatal = Some(compile_failure(e, ""));
                return Err(RtError::new(51));
            }
            let i = self.make_instance(host, m);
            let name = if self.program.modules[m].kind == ModuleKind::Form { "userform_initialize" } else { "class_initialize" };
            self.initialize(host, &i, name)?;
            return Ok(Value::obj(Obj::Instance(i)));
        }
        if let Some(o) = Obj::create(class).or_else(|| Obj::create(short)) {
            return Ok(Value::obj(o));
        }
        host.create(class).ok_or_else(|| RtError::say(429, &format!("Macros cannot create this object here: {class}."), &format!("여기서는 매크로가 이 개체를 만들 수 없습니다: {class}")))
    }

    fn slot(&self, r: VarRef) -> Run<&Slot> {
        let f = self.frames.last().ok_or_else(|| RtError::new(51))?;
        Ok(match r {
            VarRef::Local(i) => &f.locals[i as usize],
            VarRef::Module(m, i) => &self.vars[m as usize][i as usize],
            VarRef::Me(i) => &f.me.as_ref().ok_or_else(|| RtError::new(51))?.vars[i as usize],
        })
    }
    fn frame(&mut self) -> Run<&mut Frame> {
        self.frames.last_mut().ok_or_else(|| RtError::new(51))
    }

    fn pop(&mut self) -> Run<Value> {
        match self.stack.pop() {
            Some(Item::V(v)) => Ok(v),
            Some(Item::P(p)) => read(&p),
            None => Err(RtError::new(51)),
        }
    }
    fn pop_item(&mut self) -> Run<Item> {
        self.stack.pop().ok_or_else(|| RtError::new(51))
    }
    fn push(&mut self, v: Value) {
        self.stack.push(Item::V(v));
    }
    fn pop_items(&mut self, n: u16) -> Run<Vec<Item>> {
        let at = self.stack.len().checked_sub(n as usize).ok_or_else(|| RtError::new(51))?;
        Ok(self.stack.split_off(at))
    }

    /// The plain value of an object: its default member, for objects that know it at once.
    fn plain(&mut self, host: &mut dyn Host, v: Value) -> Run<Value> {
        match v {
            Value::Object(Some(Obj::Host(h))) => match host.call(&h, "", Args::default(), Access::Get)? {
                Outcome::Done(Value::Object(Some(_))) => Err(RtError::new(438)),
                Outcome::Done(v) => Ok(v),
                _ => Err(RtError::new(438)),
            },
            Value::Object(Some(Obj::Err)) => Ok(Value::Long(self.err.number)),
            Value::Object(Some(Obj::Instance(i))) if i.host.is_some() => self.plain(host, Value::obj(Obj::Host(i.host.clone().ok_or_else(|| RtError::new(91))?))),
            Value::Object(Some(o)) => o.builtin_call("", Args::default()),
            Value::Object(None) => Err(RtError::new(91)),
            v => Ok(v),
        }
    }

    /// Whether the value on the stack (`down` from the top) goes to a host's member that takes an
    /// object without `Set` (a chart series' Values).
    fn object_wanted(&self, host: &dyn Host, down: usize, name: &str) -> bool {
        let Some(at) = self.stack.len().checked_sub(down + 1) else { return false };
        let held = |i: &Item| match i {
            Item::V(v) => Some(v.clone()),
            Item::P(p) => read(p).ok(),
        };
        match (self.stack.get(at).and_then(held), self.stack.get(at + 1).and_then(held)) {
            (Some(Value::Object(Some(Obj::Host(_)))), Some(Value::Object(Some(Obj::Host(h))))) => host.takes_object(&h, name),
            _ => false,
        }
    }

    /// Replaces an object on the stack (`down` from the top) by its default value. False: a
    /// procedure has to run for it first, and the operation comes again.
    fn settle(&mut self, host: &mut dyn Host, down: usize) -> Run<bool> {
        let at = self.stack.len().checked_sub(down + 1).ok_or_else(|| RtError::new(51))?;
        if let Item::P(p) = &self.stack[at] {
            self.stack[at] = Item::V(read(p)?);
        }
        let Item::V(Value::Object(o)) = &self.stack[at] else { return Ok(true) };
        let Some(o) = o.clone() else { return Err(RtError::new(91)) };
        if let Obj::Instance(i) = &o {
            let code = &self.program.modules[i.class];
            if let Some(p) = code.default_member.as_ref().and_then(|d| code.members.get(&**d)).and_then(|m| m.call) {
                let proc = code.procs[p as usize].clone();
                self.frame()?.pc -= 1;
                self.push_frame(host, proc, Some(i.clone()), Vec::new(), None, Ret::At(at))?;
                return Ok(false);
            }
            if i.host.is_none() {
                return Err(RtError::new(438));
            }
        }
        let v = self.plain(host, Value::obj(o))?;
        self.stack[at] = Item::V(v);
        Ok(true)
    }

    fn check_type(&self, host: &dyn Host, ty: &Ty, v: &Value) -> Run<()> {
        if let (Ty::Object(t), Value::Object(Some(o))) = (ty, v) {
            if !self.is_a(host, o, t) {
                return Err(RtError::new(13));
            }
        }
        Ok(())
    }

    fn is_a(&self, host: &dyn Host, o: &Obj, t: &str) -> bool {
        if matches!(t, "" | "object" | "iunknown") {
            return true;
        }
        match o {
            Obj::Instance(i) => {
                let m = &self.program.modules[i.class];
                m.name.to_lowercase() == t || m.implements.iter().any(|x| x == t) || i.host.as_ref().is_some_and(|h| host.matches(h, t))
            }
            Obj::Host(h) => host.matches(h, t),
            Obj::Matches(_) => matches!(t, "matchcollection" | "submatches"),
            o => o.type_name().eq_ignore_ascii_case(t),
        }
    }

    fn push_frame(&mut self, host: &mut dyn Host, proc: Rc<Proc>, me: Option<Rc<Instance>>, args: Vec<Item>, names: Names, ret: Ret) -> Run<()> {
        if let Some(e) = proc.error.as_ref().or(self.program.modules[proc.module].error.as_ref()) {
            self.fatal = Some(compile_failure(e, &proc.name));
            return Err(RtError::new(51));
        }
        if self.frames.len() >= MAX_DEPTH {
            return Err(RtError::new(28));
        }
        let mut locals: Vec<Slot> = Vec::with_capacity(proc.locals.len());
        locals.push(Var::new(proc.locals[0].1.clone()));
        let mut copy_back = Vec::new();
        let mut args: Vec<Option<Item>> = args.into_iter().map(Some).collect();
        let names = names.as_deref().unwrap_or(&[]);
        if let Some(bad) = names.iter().flatten().find(|n| !proc.params.iter().any(|p| *p.name == ***n)) {
            return Err(RtError::with(448, format!("{}: {bad}", super::error::message(448))));
        }
        let positional = names.iter().position(Option::is_some).unwrap_or(args.len());
        if positional > proc.params.len() && !proc.params.last().is_some_and(|p| p.param_array) {
            return Err(RtError::new(450));
        }
        for (i, p) in proc.params.iter().enumerate() {
            if p.param_array {
                let mut rest = Vec::new();
                for a in args.iter_mut().take(positional).skip(i) {
                    rest.push(match a.take() {
                        Some(Item::V(v)) => v,
                        Some(Item::P(p)) => read(&p)?,
                        None => Value::Missing,
                    });
                }
                locals.push(Var::with(p.ty.clone(), Value::Array(Rc::new(Array::list(rest)))));
                continue;
            }
            let at = if i < positional { Some(i) } else { names.iter().position(|n| n.as_deref() == Some(&*p.name)) };
            let item = at.and_then(|i| args[i].take()).filter(|a| !matches!(a, Item::V(Value::Missing)));
            let Some(item) = item else {
                if !p.optional {
                    return Err(RtError::new(449));
                }
                let v = match &p.default {
                    Some(v) => v.clone(),
                    None if p.ty.is_variant() => Value::Missing,
                    None => p.ty.initial(),
                };
                locals.push(Var::with(p.ty.clone(), v));
                continue;
            };
            if let (false, Item::P(Place::Slot(s))) = (p.by_val, &item) {
                let same = p.ty.is_variant() || std::mem::discriminant(&s.ty) == std::mem::discriminant(&p.ty);
                if same {
                    self.check_type(host, &p.ty, &s.val.borrow())?;
                    locals.push(s.clone());
                    continue;
                }
            }
            let mut v = match &item {
                Item::V(v) => v.clone(),
                Item::P(p) => read(p)?,
            };
            if v.is_object() && !matches!(p.ty, Ty::Object(_) | Ty::Variant) {
                v = self.plain(host, v)?;
            }
            self.check_type(host, &p.ty, &v)?;
            let slot = Var::with(p.ty.clone(), v.coerce(&p.ty)?);
            if let (false, Item::P(place)) = (p.by_val, item) {
                copy_back.push((place, slot.clone()));
            }
            locals.push(slot);
        }
        for (_, ty) in &proc.locals[locals.len()..] {
            locals.push(Var::new(ty.clone()));
        }
        self.frames.push(Frame {
            pc: 0,
            base: self.stack.len(),
            locals,
            me,
            ret,
            handler: Handler::None,
            handling: false,
            stmt: 0,
            resume_stmt: 0,
            resume_at: 0,
            gosubs: Vec::new(),
            line: proc.line,
            copy_back,
            iters: (0..proc.iters).map(|_| None).collect(),
            withs: vec![None; proc.withs as usize],
            proc,
        });
        self.switched = true;
        Ok(())
    }

    /// A procedure ended: its result goes where it is wanted.
    fn leave(&mut self, host: &mut dyn Host) -> Run<Flow> {
        self.switched = true;
        let f = self.frames.pop().ok_or_else(|| RtError::new(51))?;
        if f.handling {
            self.err = ErrState::default();
        }
        self.stack.truncate(f.base);
        for (place, slot) in &f.copy_back {
            // The array may be gone by now.
            let _ = write(place, slot.get());
        }
        let result = if f.proc.has_result() { f.locals[0].get() } else { Value::Empty };
        if self.frames.is_empty() {
            self.result = if f.proc.has_result() { result.clone() } else { Value::Array(Rc::new(Array::list(f.locals.iter().skip(1).take(f.proc.params.len()).map(|s| s.get()).collect()))) };
        }
        match f.ret {
            Ret::Push => self.push(result),
            Ret::Discard => {}
            Ret::At(i) => self.stack[i] = Item::V(result),
            Ret::Token(t) => {
                let params = f.locals.iter().skip(1).take(f.proc.params.len()).map(|s| s.get()).collect();
                let o = host.finished(t, result, params)?;
                self.let_go(host);
                return self.outcome(host, o);
            }
            Ret::Told(t) => {
                let params = f.locals.iter().skip(1).take(f.proc.params.len()).map(|s| s.get()).collect();
                return self.told(host, t, result, params);
            }
            Ret::Index(args, names) => return self.index(host, Item::V(result), args, names, Access::Get),
            Ret::Put(args, names, v, set) => return self.put_index(host, Item::V(result), args, names, v, set),
        }
        Ok(Flow::Next)
    }

    /// The handlers of an event have run; what the host does now may be more events.
    fn told(&mut self, host: &mut dyn Host, t: u64, result: Value, params: Vec<Value>) -> Run<Flow> {
        let o = host.finished(t, result, params)?;
        self.let_go(host);
        let more = host.events();
        if !more.is_empty() {
            self.raise_events(host, more)?;
        }
        if matches!(o, Outcome::Done(_)) { Ok(Flow::Next) } else { self.outcome(host, o) }
    }

    /// What a host member did: its value goes on the stack.
    fn outcome(&mut self, host: &mut dyn Host, o: Outcome) -> Run<Flow> {
        match o {
            Outcome::Done(v) => {
                self.push(v);
                let events = host.events();
                if !events.is_empty() {
                    self.raise_events(host, events)?;
                }
                Ok(Flow::Next)
            }
            Outcome::Ask(q, t) => {
                self.waiting = Some(Waiting::Host(t));
                Ok(Flow::Ask(q))
            }
            Outcome::Events(events, t) => {
                if self.raise_then(host, events, Some(t))? {
                    return Ok(Flow::Next);
                }
                let o = host.finished(t, Value::Empty, Vec::new())?;
                self.let_go(host);
                self.outcome(host, o)
            }
            Outcome::Run(target, args, token) => {
                let ret = token.map_or(Ret::Push, Ret::Token);
                let args: Vec<Item> = args.into_iter().map(Item::V).collect();
                match target {
                    Target::Name(n) => {
                        let (m, p) = self.find(&n).ok_or_else(|| RtError::say(1004, &format!("There is no macro {n}."), &format!("매크로 {n} 이(가) 없습니다.")))?;
                        let me = self.owner(host, m)?;
                        let proc = self.program.modules[m].procs[p as usize].clone();
                        self.push_frame(host, proc, me, args, None, ret)?;
                    }
                    Target::Handler(h, name) => {
                        let found = self.owners.iter().filter_map(|(x, w)| if x.same(&*h) { w.upgrade() } else { None }).find_map(|i| {
                            let m = &self.program.modules[i.class];
                            m.members.get(&name)?.call.map(|p| (m.procs[p as usize].clone(), i.clone()))
                        });
                        match (found, token) {
                            (Some((proc, i)), _) => {
                                let n = proc.params.len();
                                self.push_frame(host, proc, Some(i), args.into_iter().take(n).collect(), None, ret)?;
                            }
                            (None, Some(t)) => {
                                let o = host.finished(t, Value::Empty, Vec::new())?;
                                return self.outcome(host, o);
                            }
                            _ => self.push(Value::Empty),
                        }
                    }
                }
                Ok(Flow::Next)
            }
        }
    }

    fn let_go(&mut self, host: &mut dyn Host) {
        for h in host.gone() {
            for i in &mut self.instances {
                if i.as_ref().is_some_and(|i| i.host.as_ref().is_some_and(|x| x.same(&*h))) {
                    *i = None;
                }
            }
        }
    }

    /// Puts the handlers of events on top, the first event's to run first.
    fn raise_events(&mut self, host: &mut dyn Host, events: Vec<Event>) -> Run<()> {
        self.raise_then(host, events, None).map(|_| ())
    }

    /// The same; the last handler tells the host with `token`. False when there is no handler.
    fn raise_then(&mut self, host: &mut dyn Host, events: Vec<Event>, token: Option<u64>) -> Run<bool> {
        let mut calls: Vec<(Rc<Proc>, Rc<Instance>, Vec<Value>, Option<u64>)> = Vec::new();
        for e in events {
            let first = calls.len();
            for (h, w) in &self.owners {
                let Some(i) = w.upgrade().filter(|_| h.same(&*e.source)) else { continue };
                let m = &self.program.modules[i.class];
                if let Some(p) = m.members.get(&format!("{}_{}", e.prefix, e.name)).and_then(|m| m.call) {
                    calls.push((m.procs[p as usize].clone(), i.clone(), e.args.clone(), None));
                }
            }
            for (h, w, var) in &self.sinks {
                let Some(i) = w.upgrade().filter(|_| h.same(&*e.source)) else { continue };
                let m = &self.program.modules[i.class];
                if let Some(p) = m.members.get(&format!("{var}_{}", e.name)).and_then(|m| m.call) {
                    calls.push((m.procs[p as usize].clone(), i.clone(), e.args.clone(), None));
                }
            }
            if let Some(t) = e.token {
                match calls[first..].last_mut() {
                    Some(c) => c.3 = Some(t),
                    None if token.is_none() => { self.told(host, t, Value::Empty, Vec::new())?; }
                    None => {}
                }
            }
        }
        let any = !calls.is_empty();
        for (k, (proc, i, args, told)) in calls.into_iter().rev().enumerate() {
            let n = proc.params.len();
            let ret = token.filter(|_| k == 0).map(Ret::Token).or(told.map(Ret::Told)).unwrap_or(Ret::Discard);
            self.push_frame(host, proc, Some(i), args.into_iter().take(n).map(Item::V).collect(), None, ret)?;
        }
        Ok(any)
    }

    // ───────────────────────── members

    fn values(&mut self, items: Vec<Item>, names: &Names) -> Run<Args> {
        let mut a = Args::default();
        for (i, item) in items.into_iter().enumerate() {
            let v = match item {
                Item::V(v) => v,
                Item::P(p) => read(&p)?,
            };
            match names.as_ref().and_then(|n| n.get(i).cloned().flatten()) {
                Some(n) => a.named.push((n, v)),
                None => a.pos.push(v),
            }
        }
        Ok(a)
    }

    fn invoke(&mut self, host: &mut dyn Host, o: Obj, name: &str, args: Vec<Item>, names: Names, access: Access) -> Run<Flow> {
        match &o {
            Obj::Instance(i) => {
                let code = self.program.clone();
                let m = &code.modules[i.class];
                let name = if name.is_empty() { m.default_member.as_deref().unwrap_or("") } else { name };
                let mut found = m.members.get(name);
                if found.is_none_or(|f| f.call.is_none() && f.var.is_none()) {
                    found = m.implements.iter().find_map(|f| m.members.get(&format!("{f}_{name}"))).or(found);
                }
                if let Some(f) = found {
                    if let Some(p) = f.call {
                        let proc = m.procs[p as usize].clone();
                        if proc.params.is_empty() && !args.is_empty() {
                            return self.push_frame(host, proc, Some(i.clone()), Vec::new(), None, Ret::Index(args, names)).map(|_| Flow::Next);
                        }
                        return self.push_frame(host, proc, Some(i.clone()), args, names, Ret::Push).map(|_| Flow::Next);
                    }
                    if let Some(v) = f.var {
                        let slot = i.vars[v as usize].clone();
                        let new = m.vars[v as usize].as_new.clone().filter(|_| matches!(*slot.val.borrow(), Value::Object(None)));
                        let item = Item::P(Place::Slot(slot.clone()));
                        if let Some(c) = new {
                            let made = self.create(host, &c)?;
                            *slot.val.borrow_mut() = made;
                        }
                        if args.is_empty() {
                            // Under a Class_Initialize that may just have been put on top.
                            match self.frames.last_mut().filter(|f| f.pc == 0 && f.base == self.stack.len()) {
                                Some(f) => {
                                    f.base += 1;
                                    self.stack.push(item);
                                }
                                None => self.stack.push(item),
                            }
                            return Ok(Flow::Next);
                        }
                        return self.index(host, item, args, names, access);
                    }
                }
                match &i.host {
                    Some(h) => {
                        let a = self.values(args, &names)?;
                        let out = host.call(h, name, a, access)?;
                        self.outcome(host, out)
                    }
                    None => Err(RtError::no_member(&m.name, name)),
                }
            }
            Obj::Host(h) => {
                let a = self.values(args, &names)?;
                let out = host.call(h, name, a, access)?;
                self.outcome(host, out)
            }
            Obj::Err => {
                let a = self.values(args, &names)?;
                let v = match name {
                    "number" | "" => Value::Long(self.err.number),
                    "description" => Value::str(&self.err.message),
                    "source" => Value::str(&self.err.source),
                    "helpfile" => Value::str(""),
                    "helpcontext" | "lastdllerror" => Value::Long(0),
                    "clear" => {
                        self.err = ErrState::default();
                        Value::Empty
                    }
                    "raise" => {
                        let n = a.need(0, "number")?.to_i32()?;
                        if n == 0 {
                            return Err(RtError::new(5));
                        }
                        let text = match a.get(2, "description") {
                            Some(d) => d.to_text()?.to_string(),
                            None => super::error::message(n),
                        };
                        let source = match a.get(1, "source") {
                            Some(s) => s.to_text()?.to_string(),
                            None => String::new(),
                        };
                        return Err(RtError { number: n, message: text, source });
                    }
                    _ => return Err(RtError::no_member("Err", name)),
                };
                self.push(v);
                Ok(Flow::Next)
            }
            Obj::Files(f) => {
                let a = self.values(args, &names)?;
                return self.files_member(&f, name, &a);
            }
            o => {
                let a = self.values(args, &names)?;
                let v = o.builtin_call(name, a)?;
                self.push(v);
                Ok(Flow::Next)
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn put(&mut self, host: &mut dyn Host, o: Obj, name: &str, args: Vec<Item>, names: Names, v: Value, set: bool) -> Run<Flow> {
        match &o {
            Obj::Instance(i) => {
                let code = self.program.clone();
                let m = &code.modules[i.class];
                let name = if name.is_empty() { m.default_member.as_deref().unwrap_or("") } else { name };
                let usable = |f: &&crate::lang::compiler::Members| f.let_.is_some() || f.set.is_some() || f.var.is_some();
                let found = m.members.get(name).filter(usable).or_else(|| m.implements.iter().find_map(|f| m.members.get(&format!("{f}_{name}")))).or_else(|| m.members.get(name));
                if let Some(f) = found {
                    let p = if set { f.set.or(f.let_) } else { f.let_.or(f.set) };
                    if let Some(p) = p {
                        let mut args = args;
                        let mut names = names;
                        args.push(Item::V(v));
                        if let Some(n) = &names {
                            // The value is the last parameter, whatever the others are called.
                            let proc = &m.procs[p as usize];
                            names = Some(n.iter().cloned().chain([proc.params.last().map(|p| p.name.clone())]).collect());
                        }
                        return self.push_frame(host, m.procs[p as usize].clone(), Some(i.clone()), args, names, Ret::Discard).map(|_| Flow::Next);
                    }
                    if let Some(k) = f.var {
                        let slot = i.vars[k as usize].clone();
                        if args.is_empty() {
                            return self.assign(host, &Place::Slot(slot), v, set);
                        }
                        return self.put_index(host, Item::P(Place::Slot(slot)), args, names, v, set);
                    }
                    if let Some(p) = f.call {
                        return self.push_frame(host, m.procs[p as usize].clone(), Some(i.clone()), Vec::new(), None, Ret::Put(args, names, v, set)).map(|_| Flow::Next);
                    }
                }
                match &i.host {
                    Some(h) => {
                        let a = self.values(args, &names)?;
                        host_put(host, h, name, a, v, set)?;
                        self.after_put(host)
                    }
                    None => Err(RtError::no_member(&m.name, name)),
                }
            }
            Obj::Host(h) => {
                let a = self.values(args, &names)?;
                host_put(host, h, name, a, v, set)?;
                self.after_put(host)
            }
            Obj::Err => {
                match name {
                    "number" | "" => self.err.number = v.to_i32()?,
                    "description" => self.err.message = v.to_text()?.to_string(),
                    "source" => self.err.source = v.to_text()?.to_string(),
                    _ => return Err(RtError::no_member("Err", name)),
                }
                Ok(Flow::Next)
            }
            Obj::Files(f) => self.files_put(f, name, &v),
            o => {
                let a = self.values(args, &names)?;
                o.builtin_put(name, a, v)?;
                Ok(Flow::Next)
            }
        }
    }

    fn after_put(&mut self, host: &mut dyn Host) -> Run<Flow> {
        let events = host.events();
        if !events.is_empty() {
            self.raise_events(host, events)?;
        }
        Ok(Flow::Next)
    }

    /// `base(args)`: an element, or an object's default member.
    fn index(&mut self, host: &mut dyn Host, base: Item, args: Vec<Item>, names: Names, access: Access) -> Run<Flow> {
        if args.is_empty() {
            self.stack.push(base);
            return Ok(Flow::Next);
        }
        enum Kind {
            Array(usize),
            Object(Obj),
        }
        let subs = |m: &mut Machine, host: &mut dyn Host| -> Run<Vec<i32>> {
            args.iter()
                .map(|a| {
                    let v = match a {
                        Item::V(v) => v.clone(),
                        Item::P(p) => read(p)?,
                    };
                    m.plain(host, v)?.to_i32()
                })
                .collect()
        };
        let is_array = match &base {
            Item::V(v) => matches!(v, Value::Array(_)),
            Item::P(p) => with_ref(p, &mut |v| Ok(matches!(v, Value::Array(_))))?,
        };
        let at = if is_array { subs(self, host)? } else { Vec::new() };
        let look = |v: &Value| match v {
            Value::Array(a) => a.position(&at).map(Kind::Array),
            Value::Object(Some(o)) => Ok(Kind::Object(o.clone())),
            Value::Object(None) => Err(RtError::new(91)),
            _ => Err(RtError::new(13)),
        };
        let kind = match &base {
            Item::V(v) => look(v)?,
            Item::P(p) => with_ref(p, &mut |v| look(v))?,
        };
        match kind {
            Kind::Array(i) => {
                self.stack.push(match base {
                    Item::P(p) => Item::P(Place::Elem(Box::new(p), i)),
                    Item::V(Value::Array(a)) => Item::V(a.data[i].clone()),
                    Item::V(_) => return Err(RtError::new(13)),
                });
                Ok(Flow::Next)
            }
            Kind::Object(o) => self.invoke(host, o, "", args, names, access),
        }
    }

    fn put_index(&mut self, host: &mut dyn Host, base: Item, args: Vec<Item>, names: Names, v: Value, set: bool) -> Run<Flow> {
        let current = match &base {
            Item::V(v) => v.clone(),
            Item::P(p) => with_ref(p, &mut |v| Ok(if let Value::Array(_) = v { Value::Empty } else { v.clone() }))?,
        };
        match current {
            Value::Object(Some(o)) => return self.put(host, o, "", args, names, v, set),
            Value::Object(None) => return Err(RtError::new(91)),
            _ => {}
        }
        let before = self.stack.len();
        self.index(host, base, args, names, Access::Get)?;
        if self.stack.len() <= before {
            return Err(RtError::new(51));
        }
        match self.pop_item()? {
            Item::P(p) => self.assign(host, &p, v, set),
            Item::V(Value::Object(Some(o))) => self.put(host, o, "", Vec::new(), None, v, set),
            Item::V(_) => Err(RtError::new(451)),
        }
    }

    /// Let or Set into a place.
    fn assign(&mut self, host: &mut dyn Host, p: &Place, v: Value, set: bool) -> Run<Flow> {
        if set {
            if !v.is_object() {
                return Err(RtError::new(424));
            }
            let ty = with_mut(p, &mut |_, ty| Ok(ty.clone()))?;
            if !matches!(ty, Ty::Variant | Ty::Object(_)) {
                return Err(RtError::new(13));
            }
            self.check_type(host, &ty, &v)?;
            write(p, v)?;
            return Ok(Flow::Next);
        }
        // Let on an object variable goes to the object's default member.
        let target = with_mut(p, &mut |at, ty| {
            Ok(match (ty, &*at) {
                (Ty::Object(_), Value::Object(Some(o))) => Some(o.clone()),
                _ => None,
            })
        })?;
        if let Some(o) = target {
            return self.put(host, o, "", Vec::new(), None, v, false);
        }
        write(p, v)?;
        Ok(Flow::Next)
    }

    // ───────────────────────── running

    /// Works for about `budget` operations.
    pub fn run(&mut self, host: &mut dyn Host, budget: usize) -> Status {
        if let Some(e) = self.failed_answer.take() {
            if let Some(f) = self.raise(host, e) {
                return Status::Failed(f);
            }
        }
        if let Some(q) = self.again.take() {
            return Status::Ask(q);
        }
        if self.waiting.is_some() {
            return Status::More;
        }
        let mut left = budget;
        loop {
            let Some(f) = self.frames.last() else { return self.finish(host) };
            let proc = f.proc.clone();
            library::set_text_compare(self.program.modules[proc.module].compare_text);
            self.switched = false;
            while !self.switched {
                if left == 0 {
                    return Status::More;
                }
                left -= 1;
                let Some(f) = self.frames.last_mut() else { break };
                let pc = f.pc;
                f.pc += 1;
                let r = self.execute(host, &proc, pc);
                match r {
                    Ok(Flow::Next) => {}
                    Ok(Flow::Ask(q)) => return Status::Ask(q),
                    Ok(Flow::Yield) => return Status::More,
                    Ok(Flow::Pause) => {
                        let f = self.frames.last();
                        return Status::Paused { module: self.program.modules[proc.module].name.to_string(), line: f.map_or(0, |f| f.line) };
                    }
                    Err(e) => {
                        if let Some(f) = self.raise(host, e) {
                            return Status::Failed(f);
                        }
                    }
                }
                if self.ended {
                    self.frames.clear();
                    self.switched = true;
                }
            }
        }
    }

    fn finish(&mut self, host: &mut dyn Host) -> Status {
        // Objects whose last variable went away with the procedure.
        if !self.ended {
            for i in take_dead() {
                if let Err(e) = self.terminate(host, i) {
                    let _ = e;
                }
            }
            if !self.frames.is_empty() {
                return Status::More;
            }
        }
        self.stack.clear();
        self.saves.extend(self.files.drain().filter_map(|(_, f)| f.save()));
        if let Some(q) = self.saves.pop() {
            self.waiting = Some(Waiting::Save);
            return Status::Ask(q);
        }
        if self.ended {
            // `End` clears every variable.
            let fresh = Machine::new(self.program.clone());
            self.vars = fresh.vars;
            self.instances = fresh.instances;
            self.ended = false;
            take_dead();
        }
        Status::Done(self.result.clone())
    }

    fn terminate(&mut self, host: &mut dyn Host, i: Rc<Instance>) -> Run<()> {
        self.initialize(host, &i, "class_terminate")?;
        self.initialize(host, &i, "userform_terminate")
    }

    /// The user's answer to `Status::Ask`; go on with `run`.
    pub fn answer(&mut self, host: &mut dyn Host, a: Json) {
        let Some(w) = self.waiting.take() else { return };
        // The page could not do it, or the user did not allow it.
        if let Some(e) = a["error"].as_str() {
            self.failed_answer = Some(RtError::with(a["number"].as_i64().unwrap_or(70) as i32, e));
            return;
        }
        let r = match w {
            Waiting::MsgBox => {
                self.push(Value::Long(a.as_i64().unwrap_or(1) as i32));
                Ok(Flow::Next)
            }
            Waiting::InputBox => {
                self.push(Value::str(a.as_str().unwrap_or("")));
                Ok(Flow::Next)
            }
            Waiting::Open(n, path, append) => match a.get("text").and_then(Json::as_str).or(a.as_str()) {
                Some(t) => {
                    self.files.insert(n, if append { FileState::Write(path, t.to_string()) } else { FileState::Read(t.chars().collect(), 0) });
                    Ok(Flow::Next)
                }
                None if append => {
                    self.files.insert(n, FileState::Write(path, String::new()));
                    Ok(Flow::Next)
                }
                None => Err(RtError::new(53)),
            },
            Waiting::OpenBytes(n, f) => f.filled(&a).map(|f| {
                self.files.insert(n, FileState::Bytes(f));
                Flow::Next
            }),
            Waiting::Nothing => {
                self.push(Value::Empty);
                Ok(Flow::Next)
            }
            Waiting::Files(w) => self.files_answer(w, a),
            Waiting::Save => match (self.saves.pop(), self.frames.is_empty()) {
                (Some(q), false) => {
                    self.waiting = Some(Waiting::Save);
                    Ok(Flow::Ask(q))
                }
                (Some(s), true) => {
                    self.saves.push(s);
                    Ok(Flow::Next)
                }
                _ => Ok(Flow::Next),
            },
            Waiting::Host(t) => host.answer(t, a).and_then(|o| self.outcome(host, o)),
        };
        match r {
            Ok(Flow::Ask(q)) => self.again = Some(q),
            Ok(_) => {}
            Err(e) => self.failed_answer = Some(e),
        }
    }

    /// An error: the nearest handler takes it, or the run ends with it.
    fn raise(&mut self, host: &mut dyn Host, e: RtError) -> Option<Failure> {
        let _ = host;
        self.switched = true;
        let at = self.frames.last().map(|f| Failure { number: e.number, message: e.message.clone(), module: self.program.modules[f.proc.module].name.to_string(), proc: f.proc.name.clone(), line: f.line, compile: false });
        if let Some(f) = self.fatal.take() {
            self.stop();
            return Some(f);
        }
        self.err = ErrState { number: e.number, message: e.message, source: if e.source.is_empty() { self.program.modules.first().map_or(String::new(), |_| "VBAProject".into()) } else { e.source }, line: self.erl };
        while let Some(f) = self.frames.last_mut() {
            if !f.handling {
                match f.handler {
                    Handler::Next => {
                        f.pc = next_statement(&f.proc.code, f.pc);
                        self.stack.truncate(f.base);
                        return None;
                    }
                    Handler::Goto(t) => {
                        f.handling = true;
                        f.resume_stmt = f.stmt;
                        f.resume_at = f.pc;
                        f.pc = t as usize;
                        self.stack.truncate(f.base);
                        return None;
                    }
                    Handler::None => {}
                }
            }
            let f = self.frames.pop();
            if let Some(f) = f {
                self.stack.truncate(f.base);
            }
        }
        self.stop();
        Some(at.unwrap_or(Failure { number: self.err.number, message: self.err.message.clone(), module: String::new(), proc: String::new(), line: 0, compile: false }))
    }

    fn jump(&mut self, to: u32) -> Run<()> {
        self.frame()?.pc = to as usize;
        Ok(())
    }

    fn execute(&mut self, host: &mut dyn Host, proc: &Rc<Proc>, pc: usize) -> Run<Flow> {
        match &proc.code[pc] {
            Op::Stmt(line) => {
                self.steps += 1;
                if self.steps > self.max_steps {
                    self.fatal = Some(Failure { number: 18, message: super::error::message(18), module: self.program.modules[proc.module].name.to_string(), proc: proc.name.clone(), line: *line, compile: false });
                    return Err(RtError::new(18));
                }
                let f = self.frame()?;
                f.stmt = pc;
                f.line = *line;
                for i in take_dead() {
                    self.terminate(host, i)?;
                }
                if self.step_mode || !self.breaks.is_empty() && self.breaks.contains(&(proc.module, *line)) {
                    return Ok(Flow::Pause);
                }
            }
            Op::Mark => {}
            Op::Erl(n) => self.erl = *n,
            Op::Const(v) => self.push(v.clone()),
            Op::Load(r) => {
                let v = self.slot(*r)?.get();
                self.push(v);
            }
            Op::Place(r) => {
                let s = self.slot(*r)?.clone();
                self.stack.push(Item::P(Place::Slot(s)));
            }
            Op::Val => {
                if let Some(Item::P(p)) = self.stack.last() {
                    let v = read(p)?;
                    self.stack.pop();
                    self.push(v);
                }
            }
            Op::Pop => {
                self.stack.pop();
            }
            Op::EnsureNew(r, class) => {
                let slot = self.slot(*r)?.clone();
                if matches!(*slot.val.borrow(), Value::Object(None)) {
                    let v = self.create(host, class)?;
                    *slot.val.borrow_mut() = v;
                }
            }
            Op::Store(r) => {
                if !self.settle(host, 0)? {
                    return Ok(Flow::Next);
                }
                let v = self.pop()?;
                let slot = self.slot(*r)?.clone();
                // The plain case first.
                if !matches!(slot.ty, Ty::Object(_)) && !matches!(v, Value::Array(_)) {
                    let v = v.coerce(&slot.ty)?;
                    let old = slot.val.replace(v);
                    drop(old);
                    return Ok(Flow::Next);
                }
                return self.assign(host, &Place::Slot(slot), v, false);
            }
            Op::StoreSet(r) => {
                let v = self.pop()?;
                let slot = self.slot(*r)?.clone();
                if let VarRef::Me(i) = r {
                    self.listen(*i, &slot, &v)?;
                }
                return self.assign(host, &Place::Slot(slot), v, true);
            }
            Op::IndexVar(r, n) => {
                let n = *n as usize;
                for d in 0..n {
                    if !self.settle(host, d)? {
                        return Ok(Flow::Next);
                    }
                }
                let mut at = [0i32; 8];
                if n > 8 {
                    return Err(RtError::new(9));
                }
                for k in (0..n).rev() {
                    at[k] = self.pop()?.to_i32()?;
                }
                let v = match &*self.slot(*r)?.val.borrow() {
                    Value::Array(a) => a.data[a.position(&at[..n])?].clone(),
                    _ => return Err(RtError::new(13)),
                };
                self.push(v);
            }
            Op::PutVarIndex(r, shape, set) => {
                for d in 0..shape.count as usize {
                    // Keys of a dictionary may be objects; the app's objects too.
                    if matches!(&self.stack[self.stack.len() - 1 - d], Item::V(Value::Object(_))) && matches!(*self.slot(*r)?.val.borrow(), Value::Array(_)) && !self.settle(host, d)? {
                        return Ok(Flow::Next);
                    }
                }
                if !*set && !self.settle(host, shape.count as usize)? {
                    return Ok(Flow::Next);
                }
                let args = self.pop_items(shape.count)?;
                let v = self.pop()?;
                let slot = self.slot(*r)?.clone();
                // The plain case: an element of an array.
                if !*set {
                    if let Value::Array(a) = &mut *slot.val.borrow_mut() {
                        if !matches!(a.ty, Ty::Object(_)) {
                            let at = args.iter().map(|a| if let Item::V(v) = a { v.to_i32() } else { Err(RtError::new(13)) }).collect::<Run<Vec<i32>>>()?;
                            let i = a.position(&at)?;
                            let a = Rc::make_mut(a);
                            let v = match v {
                                Value::Array(x) if x.fixed => Value::Array(Rc::new(Array { fixed: false, ..(*x).clone() })),
                                v => v.coerce(&a.ty)?,
                            };
                            a.data[i] = v;
                            return Ok(Flow::Next);
                        }
                    }
                }
                return self.put_index(host, Item::P(Place::Slot(slot)), args, shape.names.clone(), v, *set);
            }
            Op::Index(shape) => {
                let args = self.pop_items(shape.count)?;
                let base = self.pop_item()?;
                return self.index(host, base, args, shape.names.clone(), Access::Get);
            }
            Op::PutIndex(shape, set) => {
                if !*set && !self.settle(host, shape.count as usize + 1)? {
                    return Ok(Flow::Next);
                }
                let args = self.pop_items(shape.count)?;
                let base = self.pop_item()?;
                let v = self.pop()?;
                return self.put_index(host, base, args, shape.names.clone(), v, *set);
            }
            Op::Member(name, shape, discard) => {
                let args = self.pop_items(shape.count)?;
                let base = self.pop_item()?;
                let access = if *discard { Access::Call } else { Access::Get };
                return self.member(host, base, name, args, shape.names.clone(), access);
            }
            Op::PutMember(name, shape, set) => {
                if !*set && !self.object_wanted(host, shape.count as usize + 1, name) && !self.settle(host, shape.count as usize + 1)? {
                    return Ok(Flow::Next);
                }
                let args = self.pop_items(shape.count)?;
                let base = self.pop_item()?;
                let v = self.pop()?;
                if *set && !v.is_object() {
                    return Err(RtError::new(424));
                }
                let o = match &base {
                    Item::V(v) => self.object_of(v)?,
                    Item::P(p) => match field_of(p, name)? {
                        Some(i) => {
                            let field = Place::Field(Box::new(p.clone()), i);
                            if args.is_empty() {
                                return self.assign(host, &field, v, *set);
                            }
                            return self.put_index(host, Item::P(field), args, shape.names.clone(), v, *set);
                        }
                        None => self.object_of(&read(p)?)?,
                    },
                };
                return self.put(host, o, name, args, shape.names.clone(), v, *set);
            }
            Op::Global(name, shape, discard) => {
                let items = self.pop_items(shape.count)?;
                let args = self.values(items, &shape.names)?;
                let out = host.call_global(name, args, if *discard { Access::Call } else { Access::Get })?;
                return self.outcome(host, out);
            }
            Op::PutGlobal(name, shape, set) => {
                if !*set && !self.settle(host, shape.count as usize)? {
                    return Ok(Flow::Next);
                }
                let items = self.pop_items(shape.count)?;
                let args = self.values(items, &shape.names)?;
                let v = self.pop()?;
                host.put_global(name, args, v, *set)?;
                return self.after_put(host);
            }
            Op::Me => {
                let me = self.frame()?.me.clone().ok_or_else(|| RtError::new(91))?;
                self.push(Value::obj(Obj::Instance(me)));
            }
            Op::Inst(m) => {
                let before = self.frames.len();
                let i = self.owner(host, *m as usize)?.ok_or_else(|| RtError::new(424))?;
                self.stack.push(Item::V(Value::obj(Obj::Instance(i))));
                if self.frames.len() > before {
                    self.frame()?.base += 1;
                }
            }
            Op::Call(m, p, shape, discard) => {
                let args = self.pop_items(shape.count)?;
                let target = self.program.modules[*m as usize].procs[*p as usize].clone();
                let me = if *m as usize == proc.module { self.frame()?.me.clone() } else { None };
                self.push_frame(host, target, me, args, shape.names.clone(), if *discard { Ret::Discard } else { Ret::Push })?;
            }
            Op::CallPut(m, p, shape) => {
                let mut args = self.pop_items(shape.count)?;
                let v = self.pop()?;
                args.push(Item::V(v));
                let target = self.program.modules[*m as usize].procs[*p as usize].clone();
                let names = shape.names.as_ref().map(|n| n.iter().cloned().chain([target.params.last().map(|p| p.name.clone())]).collect());
                let me = if *m as usize == proc.module { self.frame()?.me.clone() } else { None };
                self.push_frame(host, target, me, args, names, Ret::Discard)?;
            }
            Op::Lib(f, shape) => {
                if !f.objects {
                    for d in 0..shape.count as usize {
                        match self.settle(host, d) {
                            Ok(true) => {}
                            Ok(false) => return Ok(Flow::Next),
                            // IsArray, IsNumeric … of an object without a value of its own: simply no.
                            Err(_) if f.name.starts_with("is") => {}
                            Err(e) => return Err(e),
                        }
                    }
                }
                let items = self.pop_items(shape.count)?;
                let args = self.values(items, &shape.names)?;
                let list = if args.named.is_empty() { args.pos } else { in_order(args, f.params)? };
                if list.len() < f.min || list[..f.min].iter().enumerate().any(|(i, v)| matches!(v, Value::Missing) && !(f.name.starts_with("instr") && i == 0)) && !f.objects {
                    return Err(RtError::new(449));
                }
                let v = (f.call)(&list)?;
                self.push(v);
            }
            Op::Special(s, shape, params) => return self.special(host, *s, shape, params),
            Op::Blocked(what) => return Err(RtError::blocked(what)),
            Op::Native(_, kind, count) if !kind.is_empty() => return self.native(kind, *count),
            Op::Native(what, ..) => return Err(RtError::with(453, format!("{}: {what}", super::error::message(453)))),
            Op::NoConstant(n) => return Err(RtError::say(5, &format!("The constant {n} is not known here."), &format!("여기서는 {n} 상수를 알 수 없습니다."))),
            Op::New(class) => {
                let before = self.frames.len();
                let v = self.create(host, class)?;
                self.push(v);
                if self.frames.len() > before {
                    self.frame()?.base += 1;
                }
            }
            Op::Bin(op, flag) => {
                if *op != BinOp::Is && !(self.settle(host, 1)? && self.settle(host, 0)?) {
                    return Ok(Flow::Next);
                }
                let b = self.pop()?;
                let a = self.pop()?;
                // Whole numbers first: they are most of what loops do.
                let v = match (op, &a, &b) {
                    (BinOp::Add, Value::Long(x), Value::Long(y)) if x.checked_add(*y).is_some() => Value::Long(x + y),
                    (BinOp::Add, Value::Double(x), Value::Double(y)) if (x + y).is_finite() => Value::Double(x + y),
                    (BinOp::Mul, Value::Double(x), Value::Double(y)) if (x * y).is_finite() => Value::Double(x * y),
                    _ => ops::binary(*op, &a, &b, *flag, self.program.modules[proc.module].compare_text)?,
                };
                self.push(v);
            }
            Op::TextBin(op) => {
                if !(self.settle(host, 1)? && self.settle(host, 0)?) {
                    return Ok(Flow::Next);
                }
                let b = self.pop()?;
                let a = self.pop()?;
                let text = |v: Value| if matches!(v, Value::Null) { Ok(v) } else { v.to_text().map(Value::Str) };
                let v = ops::binary(*op, &text(a)?, &text(b)?, false, self.program.modules[proc.module].compare_text)?;
                self.push(v);
            }
            Op::Un(op, flag) => {
                if !self.settle(host, 0)? {
                    return Ok(Flow::Next);
                }
                let v = self.pop()?;
                self.push(ops::unary(*op, &v, *flag)?);
            }
            Op::TypeIs(t) => {
                let v = self.pop()?;
                let yes = match &v {
                    Value::Object(Some(o)) => self.is_a(host, o, t),
                    Value::Object(None) => return Err(RtError::new(91)),
                    _ => return Err(RtError::new(424)),
                };
                self.push(Value::Bool(yes));
            }
            Op::Jump(to) => self.jump(*to)?,
            Op::JumpIf(want, to) => {
                if !self.settle(host, 0)? {
                    return Ok(Flow::Next);
                }
                let v = self.pop()?;
                // Null counts as False.
                let yes = !matches!(v, Value::Null) && v.to_bool()?;
                if yes == *want {
                    self.jump(*to)?;
                }
            }
            Op::ForTest { var, limit, step, exit } => {
                let f = self.frames.last().ok_or_else(|| RtError::new(51))?;
                let over = {
                    let (v, l, s) = (self.slot(*var)?.val.borrow(), f.locals[*limit as usize].val.borrow(), f.locals[*step as usize].val.borrow());
                    match (&*v, &*l, &*s) {
                        (Value::Long(v), Value::Long(l), Value::Int(s)) => if *s >= 0 { v > l } else { v < l },
                        (v, l, s) => {
                            let (v, l) = (v.to_f64()?, l.to_f64()?);
                            if s.to_f64()? >= 0.0 { v > l } else { v < l }
                        }
                    }
                };
                if over {
                    self.jump(*exit)?;
                }
            }
            Op::ForNext { var, step, top } => {
                let s = self.frames.last().ok_or_else(|| RtError::new(51))?.locals[*step as usize].get();
                if matches!(s, Value::Empty) {
                    return Err(RtError::new(92));
                }
                let slot = self.slot(*var)?.clone();
                let v = slot.get();
                let next = match (&v, &s) {
                    (Value::Long(v), Value::Int(s)) => Value::Long(v.checked_add(*s as i32).ok_or_else(|| RtError::new(6))?),
                    _ => ops::binary(BinOp::Add, &v, &s, slot.ty.is_variant(), false)?.coerce(&slot.ty)?,
                };
                *slot.val.borrow_mut() = next;
                self.jump(*top)?;
            }
            Op::EachInit(n) => {
                let v = self.pop()?;
                let iter = match v {
                    Value::Array(a) => Iter::Array(a, 0),
                    Value::Object(Some(Obj::Instance(i))) => {
                        let code = self.program.clone();
                        let m = &code.modules[i.class];
                        let list = m.enumerator.as_ref().and_then(|e| m.members.get(&**e)).or_else(|| m.members.get("newenum")).and_then(|f| f.call);
                        match (list, &i.host) {
                            (Some(p), _) => {
                                // Its list is made first; then this comes again with the list.
                                let at = self.stack.len();
                                self.push(Value::Empty);
                                self.frame()?.pc -= 1;
                                self.push_frame(host, m.procs[p as usize].clone(), Some(i.clone()), Vec::new(), None, Ret::At(at))?;
                                return Ok(Flow::Next);
                            }
                            (None, Some(h)) => Iter::Host(h.clone(), 0, host.count(h)?),
                            _ => return Err(RtError::new(438)),
                        }
                    }
                    Value::Object(Some(Obj::Host(h))) => {
                        let n = host.count(&h)?;
                        Iter::Host(h, 0, n)
                    }
                    Value::Object(Some(o)) => Iter::List(o.builtin_items()?, 0),
                    Value::Object(None) => return Err(RtError::new(91)),
                    _ => return Err(RtError::new(13)),
                };
                self.frame()?.iters[*n as usize] = Some(iter);
            }
            Op::EachNext { iter, var, exit } => {
                let f = self.frames.last_mut().ok_or_else(|| RtError::new(51))?;
                let v = match &mut f.iters[*iter as usize] {
                    None => return Err(RtError::new(92)),
                    Some(Iter::Array(a, at)) => {
                        *at += 1;
                        a.data.get(*at - 1).cloned()
                    }
                    Some(Iter::List(l, at)) => {
                        *at += 1;
                        l.get(*at - 1).cloned()
                    }
                    Some(Iter::Host(h, at, n)) => {
                        *at += 1;
                        if *at > *n { None } else { Some(host.item(h, *at - 1)?) }
                    }
                };
                match v {
                    Some(v) => {
                        let slot = self.slot(*var)?.clone();
                        let set = v.is_object();
                        if set {
                            self.check_type(host, &slot.ty, &v)?;
                        }
                        write(&Place::Slot(slot), v)?;
                    }
                    None => {
                        f.iters[*iter as usize] = None;
                        self.jump(*exit)?;
                    }
                }
            }
            Op::With(n) => {
                let item = match self.pop_item()? {
                    Item::P(p) => {
                        let v = with_ref(&p, &mut |v| Ok(if let Value::Record(_) = v { None } else { Some(v.clone()) }))?;
                        v.map_or(Item::P(p), Item::V)
                    }
                    v => v,
                };
                if let Item::V(v) = &item {
                    self.object_of(v)?;
                }
                self.frame()?.withs[*n as usize] = Some(item);
            }
            Op::WithGet(n) => {
                let item = self.frame()?.withs[*n as usize].clone().ok_or_else(|| RtError::new(91))?;
                self.stack.push(item);
            }
            Op::OnError(k) => {
                let h = match k {
                    OnError::Off => Handler::None,
                    OnError::Next => Handler::Next,
                    OnError::Goto(t) => Handler::Goto(*t),
                    OnError::Clear => {
                        self.frame()?.handling = false;
                        self.err = ErrState::default();
                        return Ok(Flow::Next);
                    }
                };
                self.frame()?.handler = h;
                self.err = ErrState::default();
            }
            Op::Resume(to) => {
                let f = self.frame()?;
                if !f.handling {
                    return Err(RtError::new(20));
                }
                f.handling = false;
                f.pc = match to {
                    ResumeAt::Same => f.resume_stmt,
                    ResumeAt::Next => next_statement(&f.proc.code, f.resume_at),
                    ResumeAt::Goto(t) => *t as usize,
                };
                self.err = ErrState::default();
            }
            Op::GoSub(to) => {
                let f = self.frame()?;
                if f.gosubs.len() > MAX_DEPTH {
                    return Err(RtError::new(28));
                }
                f.gosubs.push(pc + 1);
                f.pc = *to as usize;
            }
            Op::Return => {
                let f = self.frame()?;
                f.pc = f.gosubs.pop().ok_or_else(|| RtError::new(3))?;
            }
            Op::OnGoto(list, sub) => {
                let n = self.pop()?.to_i32()?;
                if !(0..=255).contains(&n) {
                    return Err(RtError::new(5));
                }
                if let Some(to) = usize::try_from(n - 1).ok().and_then(|i| list.get(i)) {
                    let f = self.frame()?;
                    if *sub {
                        f.gosubs.push(pc + 1);
                    }
                    f.pc = *to as usize;
                }
            }
            Op::Exit => return self.leave(host),
            Op::End => self.ended = true,
            Op::Break => return Ok(Flow::Pause),
            Op::ReDim { keep, dims, ty } => {
                let mut list = Vec::new();
                for d in self.pop_items(*dims * 2)?.chunks(2) {
                    let n = |i: &Item| match i {
                        Item::V(v) => v.to_i32(),
                        Item::P(p) => read(p)?.to_i32(),
                    };
                    list.push((n(&d[0])?, n(&d[1])?));
                }
                let Item::P(p) = self.pop_item()? else { return Err(RtError::new(13)) };
                redim(&p, list, *keep, ty.as_ref())?;
            }
            Op::Erase => {
                let Item::P(p) = self.pop_item()? else { return Err(RtError::new(13)) };
                let old = with_mut(&p, &mut |v, _| match v {
                    Value::Array(a) => {
                        let fresh = if a.fixed { Array::new(a.ty.clone(), a.dims.clone(), true) } else { Array::new(a.ty.clone(), Vec::new(), false) };
                        Ok(std::mem::replace(v, Value::Array(Rc::new(fresh))))
                    }
                    _ => Err(RtError::new(13)),
                })?;
                drop(old);
            }
            Op::PrintStart { file, write } => {
                let n = if *file { self.pop()?.to_i32()? } else { 0 };
                if *file {
                    match self.files.get(&n) {
                        Some(FileState::Write(..)) => {}
                        Some(FileState::Bytes(f)) if f.write && f.record == 0 => {}
                        Some(_) => return Err(RtError::new(54)),
                        None => return Err(RtError::new(52)),
                    }
                }
                let text = String::new();
                self.prints.push(Printing { file: n, write: *write, text, items: 0 });
            }
            Op::PrintItem(kind, sep) => {
                if *kind == PrintItem::Value && !self.settle(host, 0)? {
                    return Ok(Flow::Next);
                }
                let v = if *kind == PrintItem::Nothing { None } else { Some(self.pop()?) };
                self.print_item(*kind, v, *sep)?;
            }
            Op::PrintEnd(line) => {
                let Some(p) = self.prints.pop() else { return Ok(Flow::Next) };
                let mut text = p.text;
                if *line {
                    text.push_str(if p.file == 0 { "\n" } else { "\r\n" });
                }
                if p.file == 0 {
                    self.column = match text.rfind('\n') {
                        Some(i) => text[i + 1..].chars().count(),
                        None => self.column + text.chars().count(),
                    };
                    if self.output.len() + text.len() > MAX_OUTPUT {
                        let cut = self.output.len() / 2;
                        let at = self.output[cut..].find('\n').map_or(self.output.len(), |i| cut + i + 1);
                        self.output.drain(..at);
                    }
                    self.output.push_str(&text);
                } else {
                    match self.files.get_mut(&p.file) {
                        Some(FileState::Write(_, t)) if t.len() + text.len() <= 100_000_000 => t.push_str(&text),
                        Some(FileState::Bytes(f)) => f.put(&crate::project::encode(&text, super::code_page()))?,
                        Some(_) => return Err(RtError::new(7)),
                        None => {}
                    }
                }
            }
            Op::RaiseNumber => {
                let n = self.pop()?.to_i32()?;
                return Err(RtError::new(n));
            }
            Op::RaiseEvent(name, shape) => {
                let args = self.pop_items(shape.count)?;
                let me = self.frame()?.me.clone().ok_or_else(|| RtError::new(91))?;
                let sinks: Vec<(Rc<Instance>, Rc<str>)> = me.sinks.borrow().iter().filter_map(|(w, n)| Some((w.upgrade()?, n.clone()))).collect();
                for (i, var) in sinks.into_iter().rev() {
                    let m = &self.program.modules[i.class];
                    let still = m.vars.iter().position(|v| v.name == var).is_some_and(|k| matches!(&*i.vars[k].val.borrow(), Value::Object(Some(Obj::Instance(x))) if Rc::ptr_eq(x, &me)));
                    if let Some(p) = m.members.get(&format!("{var}_{name}")).and_then(|m| m.call).filter(|_| still) {
                        let target = m.procs[p as usize].clone();
                        self.push_frame(host, target, Some(i.clone()), args.clone(), None, Ret::Discard)?;
                    }
                }
            }
            Op::FileBytes(put) => {
                let var = self.pop_item()?;
                let at = self.pop()?;
                let at = if matches!(at, Value::Missing) { None } else { Some(at.to_whole(1, i64::MAX)? as usize) };
                let n = self.pop()?.to_i32()?;
                self.file_bytes(*put, n, at, var)?;
            }
            Op::Open(mode) => {
                let record = self.pop()?;
                let n = self.pop()?.to_i32()?;
                let path = self.pop()?.to_text()?.to_string();
                if self.files.contains_key(&n) {
                    return Err(RtError::new(55));
                }
                match &**mode {
                    "output" => {
                        self.files.insert(n, FileState::Write(path, String::new()));
                    }
                    "input" | "append" => {
                        let append = &**mode == "append";
                        self.waiting = Some(Waiting::Open(n, path.clone(), append));
                        return Ok(Flow::Ask(json!({ "kind": "open", "path": path, "append": append })));
                    }
                    "binary" | "binary read" | "random" | "random read" => {
                        let record = match record {
                            _ if mode.starts_with("binary") => 0,
                            Value::Missing => 128,
                            v => v.to_whole(1, 32767)? as usize,
                        };
                        let f = bytes::ByteFile::new(path.clone(), record, !mode.ends_with(" read"));
                        self.waiting = Some(Waiting::OpenBytes(n, Box::new(f)));
                        return Ok(Flow::Ask(json!({ "kind": "open", "path": path, "append": !mode.ends_with(" read"), "bytes": true })));
                    }
                    _ => return Err(RtError::new(54)),
                }
            }
            Op::CloseFiles(n) => {
                let list = if *n == 0 { self.files.keys().copied().collect() } else { self.pop_items(*n)?.into_iter().map(|i| if let Item::V(v) = i { v.to_i32() } else { Err(RtError::new(52)) }).collect::<Run<Vec<i32>>>()? };
                for n in list {
                    let q = self.files.remove(&n).and_then(FileState::save);
                    self.saves.extend(q);
                }
                if let Some(q) = self.saves.pop() {
                    self.waiting = Some(Waiting::Save);
                    return Ok(Flow::Ask(q));
                }
            }
            Op::LineInput => {
                let n = self.pop()?.to_i32()?;
                if let Some(FileState::Bytes(f)) = self.files.get_mut(&n) {
                    let line = f.line()?;
                    self.push(Value::str(&line));
                    return Ok(Flow::Next);
                }
                let (chars, at) = self.reading(n)?;
                if *at >= chars.len() {
                    return Err(RtError::new(62));
                }
                let end = (*at..chars.len()).find(|&i| matches!(chars[i], '\r' | '\n')).unwrap_or(chars.len());
                let line: String = chars[*at..end].iter().collect();
                *at = if chars.get(end) == Some(&'\r') && chars.get(end + 1) == Some(&'\n') { end + 2 } else { end + 1 };
                self.push(Value::str(&line));
            }
            Op::InputItem => {
                let n = self.pop()?.to_i32()?;
                let (chars, at) = self.reading(n)?;
                while matches!(chars.get(*at), Some(' ' | '\t')) {
                    *at += 1;
                }
                if *at >= chars.len() {
                    return Err(RtError::new(62));
                }
                let quoted = chars[*at] == '"';
                let from = if quoted { *at + 1 } else { *at };
                let end = (from..chars.len()).find(|&i| if quoted { chars[i] == '"' } else { matches!(chars[i], ',' | '\r' | '\n') }).unwrap_or(chars.len());
                let text: String = chars[from..end].iter().collect();
                *at = if quoted { end + 1 } else { end };
                // The separator after it.
                if chars.get(*at) == Some(&'\r') {
                    *at += 1;
                }
                if matches!(chars.get(*at), Some(',' | '\n')) {
                    *at += 1;
                }
                let v = match text.trim() {
                    t if quoted => Value::str(t),
                    "#TRUE#" => Value::Bool(true),
                    "#FALSE#" => Value::Bool(false),
                    "#NULL#" => Value::Null,
                    t if t.starts_with('#') && t.ends_with('#') && t.len() > 2 => Value::Date(Value::str(&t[1..t.len() - 1]).to_date()?),
                    t => Value::str(t),
                };
                self.push(v);
            }
            Op::MakeArray(n, base) => {
                let items = self.pop_items(*n)?;
                let list = self.values(items, &None)?.pos;
                let mut a = Array::list(list);
                if *base != 0 {
                    a.dims[0] = (1, a.data.len() as i32);
                }
                self.push(Value::Array(Rc::new(a)));
            }
            Op::AddressOf(name) => {
                let v = self.address_of(name);
                self.push(v);
            }
        }
        Ok(Flow::Next)
    }

    fn object_of(&self, v: &Value) -> Run<Obj> {
        match v {
            Value::Object(Some(o)) => Ok(o.clone()),
            Value::Object(None) => Err(RtError::new(91)),
            _ => Err(RtError::new(424)),
        }
    }

    fn member(&mut self, host: &mut dyn Host, base: Item, name: &str, args: Vec<Item>, names: Names, access: Access) -> Run<Flow> {
        let o = match &base {
            Item::V(Value::Record(r)) => {
                let i = r.def.fields.iter().position(|(n, _)| n == name).ok_or_else(|| RtError::new(438))?;
                let v = r.fields[i].clone();
                return self.index(host, Item::V(v), args, names, access);
            }
            Item::V(v) => self.object_of(v)?,
            Item::P(p) => match field_of(p, name)? {
                Some(i) => return self.index(host, Item::P(Place::Field(Box::new(p.clone()), i)), args, names, access),
                None => self.object_of(&read(p)?)?,
            },
        };
        self.invoke(host, o, name, args, names, access)
    }

    /// A WithEvents variable gets an object: its events come here from now on.
    fn listen(&mut self, i: u16, slot: &Slot, v: &Value) -> Run<()> {
        let me = self.frame()?.me.clone().ok_or_else(|| RtError::new(51))?;
        let program = self.program.clone();
        let def = &program.modules[me.class].vars[i as usize];
        if !def.events {
            return Ok(());
        }
        let mine = |w: &Weak<Instance>| w.upgrade().is_some_and(|x| Rc::ptr_eq(&x, &me));
        if let Value::Object(Some(Obj::Instance(old))) = &*slot.val.borrow() {
            old.sinks.borrow_mut().retain(|(w, n)| !(mine(w) && *n == def.name));
        }
        self.sinks.retain(|(_, w, n)| w.strong_count() > 0 && !(mine(w) && *n == def.name));
        match v {
            Value::Object(Some(Obj::Instance(new))) => {
                new.sinks.borrow_mut().push((Rc::downgrade(&me), def.name.clone()));
                if let Some(h) = &new.host {
                    self.sinks.push((h.clone(), Rc::downgrade(&me), def.name.clone()));
                }
            }
            Value::Object(Some(Obj::Host(h))) => self.sinks.push((h.clone(), Rc::downgrade(&me), def.name.clone())),
            _ => {}
        }
        Ok(())
    }

    fn reading(&mut self, n: i32) -> Run<(&Vec<char>, &mut usize)> {
        match self.files.get_mut(&n) {
            Some(FileState::Read(c, at)) => Ok((c, at)),
            _ => Err(RtError::new(52)),
        }
    }

    fn print_item(&mut self, kind: PrintItem, v: Option<Value>, sep: char) -> Run<()> {
        let start = self.column;
        let Some(p) = self.prints.last_mut() else { return Ok(()) };
        if p.write {
            if let Some(v) = v {
                if p.items > 0 {
                    p.text.push(',');
                }
                p.items += 1;
                p.text.push_str(&match &v {
                    Value::Str(s) => format!("\"{s}\""),
                    Value::Bool(b) => if *b { "#TRUE#" } else { "#FALSE#" }.to_string(),
                    Value::Null => "#NULL#".into(),
                    Value::Empty => String::new(),
                    Value::Error(n) => format!("#ERROR {n}#"),
                    Value::Date(d) => {
                        let q = dates::parts(*d);
                        let day = format!("{:04}-{:02}-{:02}", q.y, q.m, q.d);
                        let time = format!("{:02}:{:02}:{:02}", q.h, q.min, q.s);
                        if d.trunc() == 0.0 { format!("#{time}#") } else if d.fract() == 0.0 { format!("#{day}#") } else { format!("#{day} {time}#") }
                    }
                    v => v.to_text()?.to_string(),
                });
            }
            return Ok(());
        }
        let column = |text: &str| match text.rfind('\n') {
            Some(i) => text[i + 1..].chars().count(),
            None => text.chars().count() + if p.file == 0 { start } else { 0 },
        };
        match (kind, v) {
            (PrintItem::Value, Some(v)) => {
                let t = match &v {
                    Value::Null => "Null".to_string(),
                    v if v.is_numeric() && !matches!(v, Value::Bool(_)) => {
                        let t = v.to_text()?;
                        if t.starts_with('-') { format!("{t} ") } else { format!(" {t} ") }
                    }
                    v => v.to_text()?.to_string(),
                };
                p.text.push_str(&t);
            }
            (PrintItem::Spaces, Some(v)) => p.text.push_str(&" ".repeat(v.to_whole(0, 10000)? as usize)),
            (PrintItem::Column, Some(v)) => {
                let to = v.to_whole(0, 10000)?.max(1) as usize - 1;
                let c = column(&p.text);
                if c > to {
                    p.text.push('\n');
                    p.text.push_str(&" ".repeat(to));
                } else {
                    p.text.push_str(&" ".repeat(to - c));
                }
            }
            _ => {}
        }
        if sep == ',' {
            let c = column(&p.text);
            p.text.push_str(&" ".repeat(14 - c % 14));
        }
        // A plain number before a line end keeps its closing blank, as the language prints it.
        Ok(())
    }

    fn special(&mut self, host: &mut dyn Host, s: Special, shape: &Shape, params: &str) -> Run<Flow> {
        if !matches!(s, Special::Load | Special::Unload | Special::CallByName) {
            for d in 0..shape.count as usize {
                if !self.settle(host, d)? {
                    return Ok(Flow::Next);
                }
            }
        }
        let items = self.pop_items(shape.count)?;
        if s == Special::CallByName {
            let mut items = items.into_iter();
            let mut next = || items.next().ok_or_else(|| RtError::new(449));
            let value = |i: Item| match i {
                Item::V(v) => Ok(v),
                Item::P(p) => read(&p),
            };
            let o = self.object_of(&value(next()?)?)?;
            let name = value(next()?)?.to_text()?.to_lowercase();
            let how = value(next()?)?.to_i32()?;
            let mut rest: Vec<Item> = items.collect();
            if how & 12 != 0 {
                let v = value(rest.pop().ok_or_else(|| RtError::new(449))?)?;
                self.push(Value::Empty);
                return self.put(host, o, &name, rest, None, v, how & 8 != 0);
            }
            return self.invoke(host, o, &name, rest, None, Access::Get);
        }
        let args = self.values(items, &shape.names)?;
        let list = in_order(args, params)?;
        let get = |i: usize| list.get(i).filter(|v| !matches!(v, Value::Missing));
        let text = |i: usize| get(i).map_or(Ok(String::new()), |v| v.to_text().map(|t| t.to_string()));
        match s {
            Special::MsgBox => {
                let prompt = match get(0) {
                    Some(v) => v.to_text()?.to_string(),
                    None => return Err(RtError::new(449)),
                };
                let buttons = get(1).map_or(Ok(0), Value::to_i32)?;
                let q = json!({ "kind": "msgbox", "prompt": prompt, "buttons": buttons, "title": text(2)? });
                self.waiting = Some(Waiting::MsgBox);
                return Ok(Flow::Ask(q));
            }
            Special::InputBox => {
                let q = json!({ "kind": "inputbox", "prompt": text(0)?, "title": text(1)?, "default": text(2)? });
                self.waiting = Some(Waiting::InputBox);
                return Ok(Flow::Ask(q));
            }
            Special::DoEvents => {
                self.push(Value::Int(0));
                let events = host.events();
                self.raise_events(host, events)?;
                return Ok(Flow::Yield);
            }
            Special::CreateObject => {
                let class = text(0)?.to_lowercase();
                if self.program.modules.iter().any(|m| m.kind == ModuleKind::Class && m.name.to_lowercase() == class) {
                    return Err(RtError::new(429));
                }
                let v = self.create(host, &class)?;
                self.push(v);
            }
            Special::FreeFile => {
                let n = (1..=511).find(|n| !self.files.contains_key(n)).unwrap_or(512);
                self.push(Value::Int(n as i16));
            }
            Special::Eof | Special::Lof => {
                let n = get(0).ok_or_else(|| RtError::new(449))?.to_i32()?;
                let v = match (self.files.get(&n), s) {
                    (Some(FileState::Read(c, at)), Special::Eof) => Value::Bool(*at >= c.len()),
                    (Some(FileState::Read(c, _)), _) => Value::Long(c.iter().map(|c| c.len_utf8()).sum::<usize>() as i32),
                    (Some(FileState::Bytes(f)), Special::Eof) => Value::Bool(f.end),
                    (Some(FileState::Bytes(f)), _) => Value::int(f.data.len() as i64),
                    (Some(FileState::Write(..)), Special::Eof) => Value::Bool(true),
                    (Some(FileState::Write(_, t)), _) => Value::Long(t.len() as i32),
                    _ => return Err(RtError::new(52)),
                };
                self.push(v);
            }
            Special::Input => {
                let count = get(0).ok_or_else(|| RtError::new(449))?.to_whole(0, i32::MAX as i64)? as usize;
                let n = get(1).ok_or_else(|| RtError::new(449))?.to_i32()?;
                if let Some(FileState::Bytes(f)) = self.files.get_mut(&n) {
                    let t = f.text(count)?;
                    self.push(Value::str(&t));
                    return Ok(Flow::Next);
                }
                let (chars, at) = self.reading(n)?;
                // LOF counts bytes, so reading "everything" asks for more than there are characters.
                let end = (*at + count).min(chars.len());
                let t: String = chars[*at..end].iter().collect();
                *at = end;
                self.push(Value::str(&t));
            }
            Special::ErrorText => {
                let t = match get(0) {
                    Some(v) => super::error::message(v.to_i32()?),
                    None => self.err.message.clone(),
                };
                self.push(Value::str(&t));
            }
            Special::Erl => {
                let n = self.err.line;
                self.push(Value::Long(n));
            }
            Special::Load => {
                if !matches!(get(0), Some(Value::Object(Some(_)))) {
                    return Err(RtError::new(424));
                }
                self.push(Value::Empty);
            }
            Special::Unload => {
                let Some(Value::Object(Some(Obj::Instance(i)))) = get(0).cloned() else { return Err(RtError::new(361)) };
                // (The default instance goes when the form says so: its QueryClose can keep it.)
                if let Some(h) = &i.host {
                    let o = host.call(h, "unload", Args::default(), Access::Call)?;
                    return self.outcome(host, o);
                }
                self.push(Value::Empty);
            }
            Special::Dir | Special::FileLen | Special::FileDate | Special::GetAttr | Special::CurDir | Special::MkDir | Special::FileCopy | Special::Environ | Special::Reach(_) => return self.file_function(s, &list),
            Special::GetObject => {
                let class = text(1)?.to_lowercase();
                if text(0)?.is_empty() {
                    let v = self.create(host, &class)?;
                    self.push(v);
                } else {
                    let o = host.call_global("getobject", Args::of(vec![Value::str(&text(0)?)]), Access::Get)?;
                    return self.outcome(host, o);
                }
            }
            Special::CallByName | Special::Array => return Err(RtError::new(51)),
        }
        Ok(Flow::Next)
    }

    /// The variables where the run stands: (name, type, value) of the innermost procedure.
    pub fn locals(&self) -> Vec<(String, String, String)> {
        let Some(f) = self.frames.last() else { return Vec::new() };
        let show = |v: &Value| match v {
            Value::Str(s) => format!("\"{}\"", s.chars().take(200).collect::<String>()),
            Value::Array(a) => a.dims.iter().map(|(x, y)| format!("{x} To {y}")).collect::<Vec<_>>().join(", "),
            Value::Object(None) => "Nothing".into(),
            v => v.to_text().map(|t| t.to_string()).unwrap_or_else(|_| v.type_name()),
        };
        let own = f.proc.locals.iter().zip(&f.locals).enumerate().filter(|(i, ((n, _), _))| !n.is_empty() && (*i > 0 || f.proc.has_result())).map(|(_, ((n, _), s))| (n.clone(), s.val.borrow().type_name(), show(&s.val.borrow())));
        // Then the module's variables (an object's own ones in a class).
        let module = f.proc.module;
        let slots = f.me.as_ref().map_or(&self.vars[module], |me| &me.vars);
        let all = self.program.modules[module].vars.iter().zip(slots).filter(|(d, _)| !d.name.is_empty() && !d.name.contains(['.', ' ']));
        own.chain(all.map(|(d, s)| (d.name.to_string(), s.val.borrow().type_name(), show(&s.val.borrow())))).collect()
    }

    /// The procedures a macro list shows: (module, name, line), those without parameters.
    pub fn macros(program: &Program) -> Vec<(String, String, u32)> {
        let mut out = Vec::new();
        for m in &program.modules {
            if matches!(m.kind, ModuleKind::Class | ModuleKind::Form) || m.private_module && m.kind == ModuleKind::Module {
                continue;
            }
            for p in &m.procs {
                if p.kind == ProcKind::Sub && !p.private && p.params.iter().all(|p| p.optional) {
                    out.push((m.name.to_string(), p.name.clone(), p.line));
                }
            }
        }
        out
    }
}

/// Where a run goes on after a failed statement.
fn next_statement(code: &[Op], from: usize) -> usize {
    (from..code.len()).find(|&i| matches!(code[i], Op::Stmt(_) | Op::Mark)).unwrap_or(code.len().saturating_sub(1))
}

fn compile_failure(e: &SyntaxError, proc: &str) -> Failure {
    Failure { number: 0, message: if korean() { format!("코드 오류: {}", e.text()) } else { format!("Mistake in the code: {}", e.message) }, module: e.module.clone(), proc: proc.into(), line: e.line, compile: true }
}

/// The index of a record's field; None when the place holds something else.
fn field_of(p: &Place, name: &str) -> Run<Option<usize>> {
    with_ref(p, &mut |v| match v {
        Value::Record(r) => r.def.fields.iter().position(|(n, _)| n == name).map(Some).ok_or_else(|| RtError::new(438)),
        _ => Ok(None),
    })
}

/// Named arguments in the order of the parameter names.
fn in_order(args: Args, params: &str) -> Run<Vec<Value>> {
    let names: Vec<&str> = params.split(',').collect();
    let mut list = args.pos;
    for (n, v) in args.named {
        let i = names.iter().position(|p| **p == *n).ok_or_else(|| RtError::with(448, format!("{}: {n}", super::error::message(448))))?;
        while list.len() <= i {
            list.push(Value::Missing);
        }
        list[i] = v;
    }
    Ok(list)
}

fn redim(p: &Place, dims: Vec<(i32, i32)>, keep: bool, ty: Option<&Ty>) -> Run<()> {
    if dims.iter().any(|(a, b)| *b < a.saturating_sub(1)) {
        return Err(RtError::new(9));
    }
    if dims.iter().map(|(a, b)| (*b as i64 - *a as i64 + 1) as f64).product::<f64>() > MAX_ELEMENTS as f64 {
        return Err(RtError::new(7));
    }
    let mut dims = Some(dims);
    let old = with_mut(p, &mut |v, slot| {
        let dims = dims.take().unwrap_or_default();
        let (item, fixed) = match (&*v, slot) {
            (Value::Array(a), _) => (a.ty.clone(), a.fixed),
            (_, Ty::Array(t, _)) => ((**t).clone(), false),
            (Value::Empty, Ty::Variant) => (Ty::Variant, false),
            _ => return Err(RtError::new(13)),
        };
        if fixed {
            return Err(RtError::new(10));
        }
        let item = ty.cloned().unwrap_or(item);
        if keep {
            if let Value::Array(a) = v {
                if !a.dims.is_empty() {
                    let n = dims.len();
                    if a.dims.len() != n || a.dims[..n - 1] != dims[..n - 1] || a.dims[n - 1].0 != dims[n - 1].0 {
                        return Err(RtError::new(9));
                    }
                    let a = Rc::make_mut(a);
                    let size = dims.iter().map(|(x, y)| (*y as i64 - *x as i64 + 1) as usize).product();
                    a.data.resize(size, item.initial());
                    a.dims = dims;
                    return Ok(Value::Empty);
                }
            }
        }
        Ok(std::mem::replace(v, Value::Array(Rc::new(Array::new(item, dims, false)))))
    })?;
    drop(old);
    Ok(())
}

/// A host without an app: only the language itself.
pub struct NoHost;

impl Host for NoHost {
    fn constant(&self, _: &str) -> Option<Value> {
        None
    }
    fn global(&self, _: &str) -> bool {
        false
    }
    fn me_member(&self, _: &str, _: ModuleKind, _: &str) -> bool {
        false
    }
    fn is_type(&self, _: &str) -> bool {
        false
    }
    fn document(&mut self, _: &str, _: ModuleKind) -> Option<HostRef> {
        None
    }
    fn call_global(&mut self, name: &str, _: Args, _: Access) -> Run<Outcome> {
        Err(RtError::no_member("", name))
    }
    fn put_global(&mut self, name: &str, _: Args, _: Value, _: bool) -> Run<()> {
        Err(RtError::no_member("", name))
    }
    fn call(&mut self, obj: &HostRef, name: &str, _: Args, _: Access) -> Run<Outcome> {
        Err(RtError::no_member(&obj.type_name(), name))
    }
    fn put(&mut self, obj: &HostRef, name: &str, _: Args, _: Value, _: bool) -> Run<()> {
        Err(RtError::no_member(&obj.type_name(), name))
    }
    fn count(&mut self, _: &HostRef) -> Run<usize> {
        Ok(0)
    }
    fn item(&mut self, _: &HostRef, _: usize) -> Run<Value> {
        Err(RtError::new(9))
    }
    fn matches(&self, _: &HostRef, _: &str) -> bool {
        false
    }
    fn create(&mut self, _: &str) -> Option<Value> {
        None
    }
    fn answer(&mut self, _: u64, _: Json) -> Run<Outcome> {
        Ok(Outcome::Done(Value::Empty))
    }
    fn finished(&mut self, _: u64, result: Value, _: Vec<Value>) -> Run<Outcome> {
        Ok(Outcome::Done(result))
    }
    fn events(&mut self) -> Vec<Event> {
        Vec::new()
    }
}
