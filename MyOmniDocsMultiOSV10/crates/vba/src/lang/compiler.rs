//! Parsed modules → code for the interpreter: names are settled here, so running only follows
//! numbers. A procedure with a mistake keeps the mistake and says it when it is called; the others
//! still run.

use super::ast::*;
use super::parser::parse_module;
use super::SyntaxError;
use crate::project::{split_source, ModuleKind};
use crate::run::library::{self, Func, Special};
use crate::run::ops;
use crate::run::value::{RecordDef, Ty, Value};
use crate::run::vm::reach::native_kind;
use crate::run::vm::Host;
use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

type Res<T> = Result<T, SyntaxError>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VarRef {
    Local(u16),
    /// A standard module's variable.
    Module(u16, u16),
    /// A variable of the object the code belongs to.
    Me(u16),
}

/// How many arguments are on the stack and what they are called.
#[derive(Debug, Clone, Default)]
pub struct Shape {
    pub count: u16,
    pub names: Option<Rc<[Option<Rc<str>>]>>,
}

#[derive(Clone)]
pub enum OnError {
    Off,
    Clear,
    Next,
    Goto(u32),
}

#[derive(Clone)]
pub enum ResumeAt {
    Same,
    Next,
    Goto(u32),
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum PrintItem {
    /// A value on the stack.
    Value,
    /// `Spc(n)`, `Tab(n)`: the number is on the stack.
    Spaces,
    Column,
    Nothing,
}

#[derive(Clone)]
pub enum Op {
    /// A statement starts (its line).
    Stmt(u32),
    /// Where Resume Next may go on without a statement being there.
    Mark,
    Erl(i32),
    Const(Value),
    Load(VarRef),
    Place(VarRef),
    /// The value of a place on the stack.
    Val,
    Pop,
    EnsureNew(VarRef, Rc<str>),
    Store(VarRef),
    StoreSet(VarRef),
    IndexVar(VarRef, u16),
    PutVarIndex(VarRef, Shape, bool),
    Index(Shape),
    PutIndex(Shape, bool),
    /// The last: the result is not used.
    Member(Rc<str>, Shape, bool),
    PutMember(Rc<str>, Shape, bool),
    Global(Rc<str>, Shape, bool),
    PutGlobal(Rc<str>, Shape, bool),
    Me,
    Inst(u16),
    Call(u16, u16, Shape, bool),
    CallPut(u16, u16, Shape),
    Lib(&'static Func, Shape),
    Special(Special, Shape, &'static str),
    Blocked(Rc<str>),
    /// What is called, its stand-in ("" for none) and the number of arguments.
    Native(Rc<str>, &'static str, u16),
    /// A constant of the app nobody knows.
    NoConstant(Rc<str>),
    New(Rc<str>),
    Bin(BinOp, bool),
    /// A text against a Variant: both as texts.
    TextBin(BinOp),
    Un(UnOp, bool),
    TypeIs(Rc<str>),
    Jump(u32),
    JumpIf(bool, u32),
    ForTest { var: VarRef, limit: u16, step: u16, exit: u32 },
    ForNext { var: VarRef, step: u16, top: u32 },
    EachInit(u16),
    EachNext { iter: u16, var: VarRef, exit: u32 },
    With(u16),
    WithGet(u16),
    OnError(OnError),
    Resume(ResumeAt),
    GoSub(u32),
    Return,
    OnGoto(Rc<[u32]>, bool),
    Exit,
    End,
    Break,
    /// The place and the bounds (low, high of each dimension) are on the stack.
    ReDim { keep: bool, dims: u16, ty: Option<Ty> },
    Erase,
    PrintStart { file: bool, write: bool },
    PrintItem(PrintItem, char),
    PrintEnd(bool),
    RaiseNumber,
    RaiseEvent(Rc<str>, Shape),
    /// Path, file number and record length are on the stack.
    Open(Rc<str>),
    /// Put (or Get): the file number, the record and the variable are on the stack.
    FileBytes(bool),
    /// How many file numbers are on the stack (0: every file).
    CloseFiles(u16),
    LineInput,
    InputItem,
    MakeArray(u16, i32),
    AddressOf(Rc<str>),
}

pub struct ParamInfo {
    pub name: Rc<str>,
    pub ty: Ty,
    pub by_val: bool,
    pub optional: bool,
    pub default: Option<Value>,
    pub param_array: bool,
    pub as_new: Option<Rc<str>>,
}

pub struct Proc {
    pub module: usize,
    /// As written.
    pub name: String,
    pub kind: ProcKind,
    pub params: Vec<ParamInfo>,
    /// Local variables; the first is the result, then the parameters.
    pub locals: Vec<(String, Ty)>,
    pub iters: u16,
    pub withs: u16,
    pub code: Vec<Op>,
    pub private: bool,
    pub line: u32,
    pub end_line: u32,
    pub error: Option<SyntaxError>,
}

impl Proc {
    pub fn has_result(&self) -> bool {
        matches!(self.kind, ProcKind::Function | ProcKind::Get)
    }
}

#[derive(Default, Clone, Copy)]
pub struct Members {
    /// Sub, Function or Property Get.
    pub call: Option<u16>,
    pub let_: Option<u16>,
    pub set: Option<u16>,
    pub var: Option<u16>,
}

pub struct VarDef {
    pub name: Rc<str>,
    pub ty: Ty,
    pub as_new: Option<Rc<str>>,
    pub public: bool,
    pub events: bool,
}

pub struct ModuleCode {
    pub name: Rc<str>,
    pub kind: ModuleKind,
    pub vars: Vec<VarDef>,
    pub procs: Vec<Rc<Proc>>,
    pub members: HashMap<String, Members>,
    /// The member used when an object stands for a value, and the one For Each asks.
    pub default_member: Option<Rc<str>>,
    pub enumerator: Option<Rc<str>>,
    pub implements: Vec<String>,
    pub compare_text: bool,
    pub error: Option<SyntaxError>,
    /// Public constants, for `Module1.Name`.
    pub private_module: bool,
}

pub struct Program {
    pub modules: Vec<ModuleCode>,
    pub errors: Vec<SyntaxError>,
    pub code_page: u16,
}

/// A module to compile: its visible or whole source.
pub struct Source {
    pub name: String,
    pub kind: ModuleKind,
    pub source: String,
}

enum Found {
    Var(VarRef, Ty, Option<Rc<str>>),
    Const(Value),
    Proc(u16, Members),
    Module(usize),
    Instance(usize),
    Lib(&'static Func),
    Special(Special, &'static str),
    Forbidden,
    Native(String, &'static str),
    MeMember,
    Global,
    Enum(usize),
    /// A library's name (`VBA.Left`).
    Library,
    Nothing,
}

struct Project<'a> {
    host: &'a dyn Host,
    asts: Vec<ModuleAst>,
    names: Vec<String>,
    kinds: Vec<ModuleKind>,
    consts: RefCell<HashMap<(usize, String), Option<Value>>>,
    records: RefCell<HashMap<(usize, String), Option<Rc<RecordDef>>>>,
    members: Vec<HashMap<String, Members>>,
    vars: RefCell<Vec<Vec<VarDef>>>,
}

pub fn compile(sources: &[Source], code_page: u16, host: &dyn Host) -> Program {
    let mut errors = Vec::new();
    let mut asts = Vec::new();
    let mut bad: Vec<Option<SyntaxError>> = Vec::new();
    let mut attrs = Vec::new();
    for s in sources {
        let (_, code, members) = split_source(&s.source);
        attrs.push(members);
        match parse_module(&code) {
            Ok(a) => {
                asts.push(a);
                bad.push(None);
            }
            Err(mut e) => {
                e.module = s.name.clone();
                errors.push(e.clone());
                asts.push(ModuleAst::default());
                bad.push(Some(e));
            }
        }
    }
    let mut members: Vec<HashMap<String, Members>> = Vec::new();
    for a in &asts {
        let mut m: HashMap<String, Members> = HashMap::new();
        for (i, p) in a.procs.iter().enumerate() {
            let e = m.entry(p.name.to_lowercase()).or_default();
            let slot = match p.kind {
                ProcKind::Let => &mut e.let_,
                ProcKind::Set => &mut e.set,
                _ => &mut e.call,
            };
            *slot = Some(i as u16);
        }
        members.push(m);
    }
    let pr = Project { host, names: sources.iter().map(|s| s.name.to_lowercase()).collect(), kinds: sources.iter().map(|s| s.kind).collect(), consts: Default::default(), records: Default::default(), members, vars: RefCell::new(asts.iter().map(|_| Vec::new()).collect()), asts };
    // Module variables.
    for m in 0..pr.asts.len() {
        let mut defs = Vec::new();
        for (v, public) in &pr.asts[m].vars {
            match pr.var_type(m, v) {
                Ok((ty, as_new)) => defs.push(VarDef { name: Rc::from(v.name.to_lowercase()), ty, as_new, public: *public, events: v.with_events }),
                Err(mut e) => {
                    e.module = sources[m].name.clone();
                    errors.push(e);
                    defs.push(VarDef { name: Rc::from(v.name.to_lowercase()), ty: Ty::Variant, as_new: None, public: *public, events: false });
                }
            }
        }
        pr.vars.borrow_mut()[m] = defs;
    }
    let mut procs: Vec<Vec<Rc<Proc>>> = Vec::new();
    for m in 0..pr.asts.len() {
        let mut list = Vec::new();
        for p in &pr.asts[m].procs {
            let mut made = Compiler::procedure(&pr, m, p);
            if let Some(e) = &mut made.error {
                e.module = sources[m].name.clone();
                errors.push(e.clone());
            }
            list.push(Rc::new(made));
        }
        procs.push(list);
    }
    let vars = pr.vars.take();
    let mut modules = Vec::new();
    for (i, ((procs, vars), mut members)) in procs.into_iter().zip(vars).zip(pr.members).enumerate() {
        let a = &pr.asts[i];
        for (k, v) in vars.iter().enumerate() {
            if !v.name.contains('\u{1}') {
                members.entry(v.name.to_string()).or_default().var = Some(k as u16);
            }
        }
        let id = |want: &str| attrs[i].iter().find(|(_, line)| line.split_once('=').is_some_and(|(n, v)| n.trim_end().to_ascii_lowercase().ends_with("vb_usermemid") && v.trim() == want)).map(|(n, _)| Rc::from(n.as_str()));
        modules.push(ModuleCode {
            name: Rc::from(sources[i].name.as_str()),
            kind: sources[i].kind,
            vars,
            procs,
            members,
            default_member: id("0"),
            enumerator: id("-4"),
            implements: a.implements.clone(),
            compare_text: a.compare_text,
            private_module: a.private_module,
            error: bad[i].take(),
        });
    }
    Program { modules, errors, code_page }
}

impl Project<'_> {
    fn is_class(&self, m: usize) -> bool {
        self.kinds[m] != ModuleKind::Module
    }

    fn type_of(&self, m: usize, t: &TypeName, line: u32) -> Res<Ty> {
        if let Some(f) = &t.fixed {
            let n = self.const_value(m, &f.0, &HashMap::new(), line)?.to_i32().map_err(|e| SyntaxError::new(line, &e.message))?;
            return Ok(Ty::FixedStr(n.clamp(1, 65535) as u32));
        }
        Ok(match t.name.as_str() {
            "" | "?" => Ty::Variant,
            "boolean" => Ty::Bool,
            "byte" => Ty::Byte,
            "integer" => Ty::Int,
            "long" | "ole_color" | "ole_handle" | "ole_xpos_pixels" | "ole_ypos_pixels" => Ty::Long,
            "longlong" | "longptr" | "long_ptr" => Ty::LongLong,
            "single" | "ole_xpos_container" | "ole_ypos_container" => Ty::Single,
            "double" => Ty::Double,
            "currency" => Ty::Currency,
            "date" => Ty::Date,
            "string" => Ty::Str,
            "decimal" => Ty::Variant,
            "object" | "iunknown" | "filesystemobject" | "folder" | "file" | "textstream" | "collection" | "dictionary" | "regexp" | "match" | "matchcollection" | "submatches" | "errobject" => Ty::Object(Rc::from(t.name.as_str())),
            name => {
                if let Some(d) = self.record(m, name, line)? {
                    return Ok(Ty::Record(d));
                }
                if self.asts.iter().enumerate().any(|(i, a)| a.enums.iter().any(|(n, _, public, _)| (*public || i == m) && n.eq_ignore_ascii_case(name))) {
                    return Ok(Ty::Long);
                }
                if self.names.iter().enumerate().any(|(i, n)| n == name && self.is_class(i)) {
                    return Ok(Ty::Object(Rc::from(name)));
                }
                // The app's types; a name like xlDirection is a list of constants.
                if self.host.is_type(name) {
                    return Ok(Ty::Object(Rc::from(name)));
                }
                if ["xl", "vb", "wd", "pp", "mso", "fm", "comparemethod"].iter().any(|p| name.starts_with(p)) {
                    return Ok(Ty::Long);
                }
                return Err(SyntaxError::new(line, &format!("the type {name} is not defined")));
            }
        })
    }

    fn record(&self, m: usize, name: &str, line: u32) -> Res<Option<Rc<RecordDef>>> {
        let at = (0..self.asts.len()).map(|i| (i + m) % self.asts.len()).find_map(|i| self.asts[i].types.iter().position(|(n, _, public)| n.to_lowercase() == name && (*public || i == m)).map(|k| (i, k)));
        let Some((i, k)) = at else { return Ok(None) };
        let key = (i, name.to_string());
        match self.records.borrow().get(&key) {
            Some(Some(d)) => return Ok(Some(d.clone())),
            Some(None) => return Err(SyntaxError::new(line, "a Type contains itself")),
            None => {}
        }
        self.records.borrow_mut().insert(key.clone(), None);
        let (written, fields, _) = &self.asts[i].types[k];
        let mut list = Vec::new();
        for f in fields {
            list.push((f.name.to_lowercase(), self.var_type(i, f)?.0));
        }
        let d = Rc::new(RecordDef { name: written.clone(), fields: list });
        self.records.borrow_mut().insert(key, Some(d.clone()));
        Ok(Some(d))
    }

    /// A declaration's type, with its array bounds; and the class of `As New`.
    fn var_type(&self, m: usize, v: &VarDecl) -> Res<(Ty, Option<Rc<str>>)> {
        self.decl_type(m, v, &HashMap::new())
    }
    fn decl_type(&self, m: usize, v: &VarDecl, local: &HashMap<String, Value>) -> Res<(Ty, Option<Rc<str>>)> {
        let item = self.type_of(m, &v.ty, v.line)?;
        let Some(dims) = &v.dims else {
            return Ok((item, v.ty.new.then(|| Rc::from(v.ty.name.as_str()))));
        };
        let base = self.asts[m].base1 as i32;
        let mut list = Vec::new();
        for (low, high) in dims {
            let n = |e: &Expr| self.const_value(m, e, local, v.line).and_then(|x| x.to_i32().map_err(|e| SyntaxError::new(v.line, &e.message)));
            let low = low.as_ref().map_or(Ok(base), n)?;
            let high = n(high)?;
            if high < low {
                return Err(SyntaxError::new(v.line, "the array's bounds are wrong"));
            }
            list.push((low, high));
        }
        if list.iter().map(|(a, b)| (*b as i64 - *a as i64 + 1) as f64).product::<f64>() > crate::run::value::MAX_ELEMENTS as f64 {
            return Err(SyntaxError::new(v.line, "the array is too large"));
        }
        Ok((Ty::Array(Rc::new(item), Rc::from(list)), None))
    }

    /// A module's constant or enumeration member.
    fn constant(&self, m: usize, name: &str, outside: bool) -> Res<Option<Value>> {
        let key = (m, name.to_string());
        if let Some(v) = self.consts.borrow().get(&key) {
            return v.clone().map(Some).ok_or_else(|| SyntaxError::new(1, &format!("the constant {name} depends on itself")));
        }
        let a = &self.asts[m];
        if let Some((_, ty, e, public, line)) = a.consts.iter().find(|c| c.0.to_lowercase() == name) {
            if outside && !public {
                return Ok(None);
            }
            self.consts.borrow_mut().insert(key.clone(), None);
            let v = self.const_value(m, e, &HashMap::new(), *line)?;
            let ty = self.type_of(m, ty, *line)?;
            let v = v.coerce(&ty).map_err(|e| SyntaxError::new(*line, &e.message))?;
            self.consts.borrow_mut().insert(key, Some(v.clone()));
            return Ok(Some(v));
        }
        for (_, items, public, line) in &a.enums {
            if outside && !public {
                continue;
            }
            let Some(at) = items.iter().position(|(n, _)| n.to_lowercase() == name) else { continue };
            self.consts.borrow_mut().insert(key.clone(), None);
            let mut v = 0i32;
            for (i, (_, e)) in items[..=at].iter().enumerate() {
                v = match e {
                    Some(e) => self.const_value(m, e, &HashMap::new(), *line)?.to_i32().map_err(|e| SyntaxError::new(*line, &e.message))?,
                    None if i == 0 => 0,
                    None => v + 1,
                };
            }
            self.consts.borrow_mut().insert(key, Some(Value::Long(v)));
            return Ok(Some(Value::Long(v)));
        }
        Ok(None)
    }

    fn const_value(&self, m: usize, e: &Expr, local: &HashMap<String, Value>, line: u32) -> Res<Value> {
        let err = |e: crate::run::error::RtError| SyntaxError::new(line, &e.message);
        Ok(match e {
            Expr::Lit(v) => v.clone(),
            Expr::Paren(e) => self.const_value(m, e, local, line)?,
            Expr::Un(op, e) => ops::unary(*op, &self.const_value(m, e, local, line)?, true).map_err(err)?,
            Expr::Bin(op, a, b) => ops::binary(*op, &self.const_value(m, a, local, line)?, &self.const_value(m, b, local, line)?, true, false).map_err(err)?,
            Expr::Name(n, _) => {
                let n = n.to_lowercase();
                if let Some(v) = local.get(&n) {
                    return Ok(v.clone());
                }
                if let Some(v) = self.constant(m, &n, false)? {
                    return Ok(v);
                }
                for i in (0..self.asts.len()).filter(|i| *i != m) {
                    if let Some(v) = self.constant(i, &n, true)? {
                        return Ok(v);
                    }
                }
                library::constant(&n).or_else(|| self.host.constant(&n)).ok_or_else(|| SyntaxError::new(line, &format!("{n} is not a constant")))?
            }
            Expr::Member(Some(_), n) => return self.const_value(m, &Expr::Name(n.clone(), None), local, line),
            Expr::Index(f, args) => {
                let Expr::Name(n, _) = &**f else { return Err(SyntaxError::new(line, "a constant is expected")) };
                let f = library::find(&n.to_lowercase()).filter(|f| matches!(f.name, "chr" | "chrw" | "rgb" | "dateserial" | "timeserial" | "cdbl" | "clng" | "cint" | "cstr" | "cdate" | "len" | "abs" | "int" | "hex" | "asc" | "ccur")).ok_or_else(|| SyntaxError::new(line, "a constant is expected"))?;
                let list = args.iter().map(|a| a.value.as_ref().map_or(Ok(Value::Missing), |e| self.const_value(m, e, local, line))).collect::<Res<Vec<_>>>()?;
                if list.len() < f.min {
                    return Err(SyntaxError::new(line, "an argument is missing"));
                }
                (f.call)(&list).map_err(err)?
            }
            _ => return Err(SyntaxError::new(line, "a constant is expected")),
        })
    }
}

#[derive(Default)]
struct Loop {
    is_for: bool,
    exits: Vec<usize>,
}

struct Compiler<'a, 'h> {
    pr: &'a Project<'h>,
    m: usize,
    decl: &'a ProcDecl,
    locals: Vec<(String, Ty)>,
    scope: HashMap<String, (VarRef, Ty, Option<Rc<str>>)>,
    consts: HashMap<String, Value>,
    code: Vec<Op>,
    labels: HashMap<String, u32>,
    fixes: Vec<(usize, String, u32)>,
    loops: Vec<Loop>,
    withs: Vec<u16>,
    with_count: u16,
    iters: u16,
    line: u32,
}

const NOWHERE: u32 = u32::MAX;

impl<'a, 'h> Compiler<'a, 'h> {
    fn procedure(pr: &'a Project<'h>, m: usize, decl: &'a ProcDecl) -> Proc {
        let mut c = Compiler { pr, m, decl, locals: Vec::new(), scope: HashMap::new(), consts: HashMap::new(), code: Vec::new(), labels: HashMap::new(), fixes: Vec::new(), loops: Vec::new(), withs: Vec::new(), with_count: 0, iters: 0, line: decl.line };
        let mut params = Vec::new();
        let made = c.build(&mut params);
        Proc { module: m, name: decl.name.clone(), kind: decl.kind, params, locals: c.locals, iters: c.iters, withs: c.with_count, code: c.code, private: decl.private, line: decl.line, end_line: decl.end_line, error: made.err() }
    }

    fn build(&mut self, params: &mut Vec<ParamInfo>) -> Res<()> {
        let d = self.decl;
        let mut ret = self.pr.type_of(self.m, &d.ret, d.line)?;
        if d.ret_array {
            ret = Ty::Array(Rc::new(ret), Rc::from([]));
        }
        self.locals.push((d.name.to_lowercase(), ret.clone()));
        if matches!(d.kind, ProcKind::Function | ProcKind::Get) {
            self.scope.insert(d.name.to_lowercase(), (VarRef::Local(0), ret, None));
        }
        for p in &d.params {
            let mut ty = self.pr.type_of(self.m, &p.ty, d.line)?;
            if p.is_array || p.param_array {
                ty = Ty::Array(Rc::new(ty), Rc::from([]));
            }
            let default = match &p.default {
                Some(e) => Some(self.pr.const_value(self.m, e, &self.consts, d.line)?.coerce(&ty).map_err(|e| SyntaxError::new(d.line, &e.message))?),
                None => None,
            };
            let name = p.name.to_lowercase();
            if self.scope.contains_key(&name) && params.iter().any(|q: &ParamInfo| *q.name == *name) {
                return Err(SyntaxError::new(d.line, &format!("{} is declared twice", p.name)));
            }
            self.scope.insert(name.clone(), (VarRef::Local(self.locals.len() as u16), ty.clone(), None));
            self.locals.push((name.clone(), ty.clone()));
            params.push(ParamInfo { name: Rc::from(name), ty, by_val: p.by_val, optional: p.optional, default, param_array: p.param_array, as_new: None });
        }
        self.block(&d.body)?;
        self.code.push(Op::Stmt(d.end_line));
        self.code.push(Op::Exit);
        for (at, label, line) in std::mem::take(&mut self.fixes) {
            let to = *self.labels.get(&label).ok_or_else(|| SyntaxError::new(line, &format!("the label {label} is not defined")))?;
            match &mut self.code[at] {
                Op::Jump(t) | Op::GoSub(t) | Op::OnError(OnError::Goto(t)) | Op::Resume(ResumeAt::Goto(t)) => *t = to,
                Op::OnGoto(list, _) => {
                    let mut l = list.to_vec();
                    if let Some(x) = l.iter_mut().find(|x| **x == NOWHERE) {
                        *x = to;
                    }
                    *list = Rc::from(l);
                }
                _ => {}
            }
        }
        Ok(())
    }

    fn err<T>(&self, text: &str) -> Res<T> {
        Err(SyntaxError::new(self.line, text))
    }
    fn here(&self) -> u32 {
        self.code.len() as u32
    }
    fn patch(&mut self, at: usize) {
        let here = self.here();
        match &mut self.code[at] {
            Op::Jump(t) | Op::JumpIf(_, t) | Op::ForTest { exit: t, .. } | Op::EachNext { exit: t, .. } => *t = here,
            _ => {}
        }
    }
    fn hidden(&mut self, ty: Ty) -> u16 {
        self.locals.push((String::new(), ty));
        self.locals.len() as u16 - 1
    }
    fn start(&mut self, line: u32) {
        self.line = line;
        self.code.push(Op::Stmt(line));
    }

    // ───────────────────────── names

    fn find(&mut self, name: &str) -> Res<Found> {
        let n = name.to_lowercase();
        if let Some(v) = self.consts.get(&n) {
            return Ok(Found::Const(v.clone()));
        }
        if let Some((r, t, new)) = self.scope.get(&n) {
            return Ok(Found::Var(*r, t.clone(), new.clone()));
        }
        if let Some(f) = self.in_module(self.m, &n, false)? {
            return Ok(f);
        }
        let kind = self.pr.kinds[self.m];
        if matches!(kind, ModuleKind::Document | ModuleKind::Form) && self.pr.host.me_member(&self.pr.names[self.m], kind, &n) {
            return Ok(Found::MeMember);
        }
        for i in 0..self.pr.asts.len() {
            if i != self.m && !self.pr.is_class(i) {
                if let Some(f) = self.in_module(i, &n, true)? {
                    return Ok(f);
                }
            }
        }
        for (i, a) in self.pr.asts.iter().enumerate() {
            if self.pr.is_class(i) && i != self.m {
                if let Some(v) = self.pr.constant(i, &n, true)? {
                    return Ok(Found::Const(v));
                }
            }
            if a.enums.iter().any(|(x, _, public, _)| x.to_lowercase() == n && (*public || i == self.m)) {
                return Ok(Found::Enum(i));
            }
        }
        if let Some(i) = self.pr.names.iter().position(|x| *x == n) {
            match self.pr.kinds[i] {
                ModuleKind::Module => return Ok(Found::Module(i)),
                ModuleKind::Document | ModuleKind::Form => return Ok(Found::Instance(i)),
                ModuleKind::Class => {}
            }
        }
        if let Some(v) = library::constant(&n) {
            return Ok(Found::Const(v));
        }
        if let Some((s, params, _)) = library::special(&n) {
            return Ok(Found::Special(s, params));
        }
        if let Some(f) = library::find(&n) {
            return Ok(Found::Lib(f));
        }
        if library::forbidden(&n) {
            return Ok(Found::Forbidden);
        }
        if n == "err" {
            return Ok(Found::Const(Value::obj(crate::run::objects::Obj::Err)));
        }
        if matches!(n.as_str(), "vba" | "strings" | "math" | "conversion" | "datetime" | "information" | "interaction" | "financial") {
            return Ok(Found::Library);
        }
        if let Some(v) = self.pr.host.constant(&n) {
            return Ok(Found::Const(v));
        }
        if self.pr.host.global(&n) {
            return Ok(Found::Global);
        }
        Ok(Found::Nothing)
    }

    fn in_module(&self, i: usize, n: &str, outside: bool) -> Res<Option<Found>> {
        if let Some(k) = self.pr.vars.borrow()[i].iter().position(|v| *v.name == *n && (!outside || v.public)) {
            let vars = self.pr.vars.borrow();
            let v = &vars[i][k];
            let r = if self.pr.is_class(i) { VarRef::Me(k as u16) } else { VarRef::Module(i as u16, k as u16) };
            return Ok(Some(Found::Var(r, v.ty.clone(), v.as_new.clone())));
        }
        if let Some(v) = self.pr.constant(i, n, outside)? {
            return Ok(Some(Found::Const(v)));
        }
        if let Some(g) = self.pr.members[i].get(n) {
            let any = g.call.or(g.let_).or(g.set);
            if !outside || any.is_some_and(|k| !self.pr.asts[i].procs[k as usize].private) {
                return Ok(Some(Found::Proc(i as u16, *g)));
            }
        }
        if let Some(d) = self.pr.asts[i].natives.iter().find(|d| d.name.to_lowercase() == n) {
            return Ok(Some(Found::Native(d.lib.clone(), native_kind(&d.lib, if d.alias.is_empty() { &d.name } else { &d.alias }))));
        }
        Ok(None)
    }

    /// A name that nothing declares: a new Variant, unless declarations are required.
    fn implicit(&mut self, name: &str, suffix: Option<char>) -> Res<Found> {
        if self.pr.asts[self.m].explicit {
            return self.err(&format!("{name} is not defined"));
        }
        let ty = match suffix {
            Some('$') => Ty::Str,
            Some('%') => Ty::Int,
            Some('&') => Ty::Long,
            Some('!') => Ty::Single,
            Some('#') => Ty::Double,
            Some('@') => Ty::Currency,
            Some('^') => Ty::LongLong,
            _ => {
                let name = super::parser::letter_type(&self.pr.asts[self.m].letters, name).to_string();
                self.pr.type_of(self.m, &TypeName { name, fixed: None, new: false }, 0)?
            }
        };
        self.declare(name, ty.clone(), None, false);
        Ok(Found::Var(self.scope[&name.to_lowercase()].0, ty, None))
    }

    fn declare(&mut self, name: &str, ty: Ty, as_new: Option<Rc<str>>, keep: bool) {
        let lower = name.to_lowercase();
        let r = if keep {
            // A Static variable lives in the module under a name nobody can write.
            let hidden = format!("{lower}\u{1}{}\u{1}{}", self.decl.name.to_lowercase(), self.decl.line);
            let mut vars = self.pr.vars.borrow_mut();
            vars[self.m].push(VarDef { name: Rc::from(hidden), ty: ty.clone(), as_new: as_new.clone(), public: false, events: false });
            let k = vars[self.m].len() as u16 - 1;
            if self.pr.is_class(self.m) { VarRef::Me(k) } else { VarRef::Module(self.m as u16, k) }
        } else {
            self.locals.push((lower.clone(), ty.clone()));
            VarRef::Local(self.locals.len() as u16 - 1)
        };
        self.scope.insert(lower, (r, ty, as_new));
    }

    // ───────────────────────── expressions

    /// Leaves a value on the stack; says whether its type is only known when it runs.
    fn value(&mut self, e: &Expr) -> Res<bool> {
        match e {
            Expr::Lit(v) => {
                self.code.push(Op::Const(v.clone()));
                Ok(false)
            }
            Expr::Paren(e) => self.value(e),
            Expr::Name(n, _) => {
                if let Found::Var(r, ty, new) = self.find(n)? {
                    if let Some(c) = new {
                        self.code.push(Op::EnsureNew(r, c));
                    }
                    self.code.push(Op::Load(r));
                    return Ok(ty.is_variant());
                }
                self.place(e)
            }
            Expr::Un(op, a) => {
                let v = self.value(a)?;
                self.code.push(Op::Un(*op, v));
                Ok(v)
            }
            Expr::Bin(op, a, b) => {
                let x = self.value(a)?;
                let y = self.value(b)?;
                let compares = matches!(op, BinOp::Eq | BinOp::Ne | BinOp::Lt | BinOp::Gt | BinOp::Le | BinOp::Ge);
                if compares {
                    let (p, q) = (x || self.is_text(a), y || self.is_text(b));
                    self.compare(*op, x, y, p && q);
                } else {
                    self.code.push(Op::Bin(*op, x || y));
                }
                Ok(!compares && (x || y))
            }
            Expr::New(c) => {
                self.code.push(Op::New(Rc::from(c.as_str())));
                Ok(false)
            }
            Expr::TypeIs(a, t) => {
                self.value(a)?;
                self.code.push(Op::TypeIs(Rc::from(t.as_str())));
                Ok(false)
            }
            Expr::Index(f, args) => {
                // An element of a plain array: the quick way.
                if let Expr::Name(n, _) = &**f {
                    if args.iter().all(|a| a.name.is_none() && a.value.is_some()) && !args.is_empty() && !self.calls_itself(n) {
                        if let Found::Var(r, Ty::Array(item, _), _) = self.find(n)? {
                            for a in args {
                                if let Some(e) = &a.value {
                                    self.value(e)?;
                                }
                            }
                            self.code.push(Op::IndexVar(r, args.len() as u16));
                            return Ok(item.is_variant());
                        }
                    }
                }
                self.place(e)
            }
            _ => self.place(e),
        }
    }

    fn is_text(&mut self, e: &Expr) -> bool {
        match e {
            Expr::Lit(Value::Str(_)) | Expr::Bin(BinOp::Concat, ..) => true,
            Expr::Paren(e) => self.is_text(e),
            Expr::Name(n, _) => matches!(self.find(n), Ok(Found::Var(_, Ty::Str | Ty::FixedStr(_), _) | Found::Const(Value::Str(_)))),
            _ => false,
        }
    }

    /// Compares the two values on the stack; `a`, `b`: their types are only known when it runs;
    /// `texts`: each is such a value or a text.
    fn compare(&mut self, op: BinOp, a: bool, b: bool, texts: bool) {
        self.code.push(if texts && a != b { Op::TextBin(op) } else { Op::Bin(op, a && b) });
    }

    /// Inside a function its name with parentheses calls it again.
    fn calls_itself(&self, n: &str) -> bool {
        self.decl.kind == ProcKind::Function && n.eq_ignore_ascii_case(&self.decl.name)
    }

    /// Like `item`, and turns a place into its value.
    fn place(&mut self, e: &Expr) -> Res<bool> {
        let v = self.item(e, false)?;
        if !matches!(self.code.last(), Some(Op::Const(_) | Op::Lib(..) | Op::Load(_))) {
            self.code.push(Op::Val);
        }
        Ok(v)
    }

    fn shape(&mut self, args: &[Arg], places: bool) -> Res<Shape> {
        for a in args {
            match &a.value {
                Some(e) if places => {
                    self.item(e, false)?;
                }
                Some(e) => {
                    self.value(e)?;
                }
                None => self.code.push(Op::Const(Value::Missing)),
            }
        }
        let names = args.iter().any(|a| a.name.is_some()).then(|| args.iter().map(|a| a.name.as_deref().map(Rc::from)).collect());
        Ok(Shape { count: args.len() as u16, names })
    }

    /// Leaves a place (when there is one, so it can be passed by reference) or a value.
    /// `discard`: a call whose result is not used; then nothing may be left on the stack.
    fn item(&mut self, e: &Expr, discard: bool) -> Res<bool> {
        match e {
            Expr::Name(n, s) => {
                let mut f = self.find(n)?;
                if let Found::Nothing = f {
                    // `xlSomething` that is not in the lists: better an error than an empty value.
                    if ["xl", "wd", "pp", "mso", "fm"].iter().any(|p| n.strip_prefix(p).is_some_and(|r| r.starts_with(|c: char| c.is_ascii_uppercase() || c.is_ascii_digit()))) {
                        self.code.push(Op::NoConstant(Rc::from(n.as_str())));
                        return Ok(true);
                    }
                    f = self.implicit(n, *s)?;
                }
                self.use_name(f, n, &[], false, discard)
            }
            Expr::Index(f, args) => match &**f {
                Expr::Name(n, s) => {
                    let mut found = self.find(n)?;
                    if self.calls_itself(n) {
                        found = Found::Proc(self.m as u16, self.pr.members[self.m][&n.to_lowercase()]);
                    }
                    if let Found::Nothing = found {
                        if self.pr.asts[self.m].explicit || s.is_none() {
                            return self.err(&format!("the Sub or Function {n} is not defined"));
                        }
                        found = self.implicit(n, *s)?;
                    }
                    self.use_name(found, n, args, true, discard)
                }
                Expr::Member(base, n) => self.member(base.as_deref(), n, args, true, discard),
                Expr::Bracket(_) | Expr::Index(..) | Expr::Bang(..) | Expr::Paren(_) | Expr::Me => {
                    self.item(f, false)?;
                    if !args.is_empty() || !discard {
                        let shape = self.shape(args, false)?;
                        self.code.push(Op::Index(shape));
                    }
                    self.end_call(discard);
                    Ok(true)
                }
                _ => self.err("this cannot be called"),
            },
            Expr::Member(base, n) => self.member(base.as_deref(), n, &[], false, discard),
            Expr::Bang(base, n) => {
                match base {
                    Some(b) => {
                        self.item(b, false)?;
                    }
                    None => self.with_target()?,
                }
                self.code.push(Op::Const(Value::str(n)));
                self.code.push(Op::Index(Shape { count: 1, names: None }));
                self.end_call(discard);
                Ok(true)
            }
            Expr::Me => {
                if !self.pr.is_class(self.m) {
                    return self.err("Me is only for classes, forms and documents");
                }
                self.code.push(Op::Me);
                self.end_call(discard);
                Ok(false)
            }
            Expr::Bracket(t) => {
                self.code.push(Op::Const(Value::str(t)));
                self.code.push(Op::Global(Rc::from("evaluate"), Shape { count: 1, names: None }, false));
                self.end_call(discard);
                Ok(true)
            }
            Expr::AddressOf(t) => {
                // A procedure of this module unless another one is named.
                let own = !t.contains('.') && self.pr.members[self.m].contains_key(&t.to_lowercase());
                let full = if own { format!("{}.{t}", self.pr.names[self.m]) } else { t.clone() };
                self.code.push(Op::AddressOf(Rc::from(full)));
                Ok(false)
            }
            e => {
                let v = self.value(e)?;
                self.end_call(discard);
                Ok(v)
            }
        }
    }

    fn end_call(&mut self, discard: bool) {
        if discard {
            self.code.push(Op::Pop);
        }
    }

    fn with_target(&mut self) -> Res<()> {
        match self.withs.last() {
            Some(w) => {
                self.code.push(Op::WithGet(*w));
                Ok(())
            }
            None => self.err("a name starting with a point needs a With block"),
        }
    }

    /// What a found name gives with these arguments (`parens`: parentheses were written).
    fn use_name(&mut self, f: Found, n: &str, args: &[Arg], parens: bool, discard: bool) -> Res<bool> {
        Ok(match f {
            Found::Var(r, ty, new) => {
                if let Some(c) = new {
                    self.code.push(Op::EnsureNew(r, c));
                }
                self.code.push(Op::Place(r));
                let mut v = ty.is_variant();
                if !args.is_empty() || parens && matches!(ty, Ty::Object(_)) {
                    let shape = self.shape(args, false)?;
                    self.code.push(Op::Index(shape));
                    v = match &ty {
                        Ty::Array(i, _) => i.is_variant(),
                        _ => true,
                    };
                }
                if discard && !parens {
                    return self.err(&format!("{n} is not a procedure"));
                }
                self.end_call(discard);
                v
            }
            Found::Const(v) => {
                let object = v.is_object();
                self.code.push(Op::Const(v));
                self.end_call(discard);
                object
            }
            Found::Proc(m, g) => {
                let Some(p) = g.call else { return self.err(&format!("{n} can only be assigned")) };
                let decl = &self.pr.asts[m as usize].procs[p as usize];
                if decl.params.is_empty() && !args.is_empty() {
                    if !matches!(decl.kind, ProcKind::Function | ProcKind::Get) {
                        return self.err(&format!("{n} takes no arguments"));
                    }
                    self.code.push(Op::Call(m, p, Shape::default(), false));
                    let shape = self.shape(args, false)?;
                    self.code.push(Op::Index(shape));
                    self.end_call(discard);
                    return Ok(true);
                }
                if !discard && decl.kind == ProcKind::Sub {
                    return self.err(&format!("{n} is a Sub and gives no value"));
                }
                let variant = decl.ret.name.is_empty();
                let shape = self.shape(args, true)?;
                self.code.push(Op::Call(m, p, shape, discard));
                variant
            }
            Found::Lib(f) => {
                let many = f.params.ends_with('*');
                if !many && args.len() > f.params.split(',').filter(|p| !p.is_empty()).count() {
                    return self.err(&format!("{n} has too many arguments"));
                }
                let mut variant = true;
                let from = self.code.len();
                for a in args {
                    match &a.value {
                        Some(e) => variant = self.value(e)?,
                        None => self.code.push(Op::Const(Value::Missing)),
                    }
                }
                // Len of a typed number is its size; of anything else the length of its text.
                let f = if f.name == "len" && variant { library::find("\u{1}lentext").unwrap_or(f) } else { f };
                let names: Option<Rc<[Option<Rc<str>>]>> = args.iter().any(|a| a.name.is_some()).then(|| args.iter().map(|a| a.name.as_deref().map(Rc::from)).collect());
                let _ = from;
                self.code.push(Op::Lib(f, Shape { count: args.len() as u16, names }));
                self.end_call(discard);
                !matches!(f.name, "len" | "\u{1}lentext" | "instr" | "instrrev" | "cint" | "clng" | "cdbl" | "csng" | "ccur" | "cstr" | "cbool" | "cbyte" | "cdate" | "ubound" | "lbound" | "asc" | "ascw" | "rgb" | "rnd" | "strcomp" | "sqr" | "exp" | "log" | "sin" | "cos" | "tan" | "atn" | "year" | "month" | "day" | "hour" | "minute" | "second" | "weekday" | "timer")
            }
            Found::Special(s, params) => {
                let shape = self.shape(args, matches!(s, Special::CallByName))?;
                if s == Special::Array {
                    self.code.push(Op::MakeArray(shape.count, self.pr.asts[self.m].base1 as i32));
                } else {
                    self.code.push(Op::Special(s, shape, params));
                }
                self.end_call(discard);
                true
            }
            Found::Forbidden => {
                self.code.push(Op::Blocked(Rc::from(n)));
                true
            }
            Found::Native(lib, kind) => {
                let count = if kind.is_empty() { 0 } else { self.shape(args, true)?.count };
                self.code.push(Op::Native(Rc::from(format!("{n} ({lib})")), kind, count));
                self.end_call(discard);
                true
            }
            Found::MeMember => {
                self.code.push(Op::Me);
                let shape = self.shape(args, true)?;
                self.code.push(Op::Member(Rc::from(n.to_lowercase()), shape, discard));
                self.end_call(discard);
                true
            }
            Found::Global => {
                let shape = self.shape(args, false)?;
                self.code.push(Op::Global(Rc::from(n.to_lowercase()), shape, discard));
                self.end_call(discard);
                true
            }
            Found::Instance(i) => {
                self.code.push(Op::Inst(i as u16));
                if !args.is_empty() {
                    let shape = self.shape(args, false)?;
                    self.code.push(Op::Index(shape));
                }
                self.end_call(discard);
                false
            }
            Found::Module(_) | Found::Enum(_) | Found::Library => return self.err(&format!("{n} is not a value")),
            Found::Nothing => return self.err(&format!("{n} is not defined")),
        })
    }

    /// `Module1.Name`, `Color.Red`, `VBA.Left`: what the pair means, if the first is such a name.
    fn qualified(&mut self, base: &Expr, n: &str) -> Res<Option<Found>> {
        let lower = n.to_lowercase();
        let q = match base {
            Expr::Name(q, None) => q,
            // VBA.Strings.Left
            Expr::Member(Some(b), q) if matches!(&**b, Expr::Name(v, _) if v.eq_ignore_ascii_case("vba")) => q,
            _ => return Ok(None),
        };
        Ok(match self.find(q)? {
            Found::Module(i) => match self.in_module(i, &lower, i != self.m)? {
                Some(f) => Some(f),
                None => return self.err(&format!("{q} has no {n}")),
            },
            Found::Enum(i) => self.pr.constant(i, &lower, false)?.map(Found::Const),
            Found::Library => {
                if matches!(lower.as_str(), "strings" | "math" | "conversion" | "datetime" | "information" | "interaction" | "financial" | "constants") {
                    return Ok(None);
                }
                Some(if let Some(v) = library::constant(&lower) {
                    Found::Const(v)
                } else if let Some((s, p, _)) = library::special(&lower) {
                    Found::Special(s, p)
                } else if let Some(f) = library::find(&lower) {
                    Found::Lib(f)
                } else if library::forbidden(&lower) {
                    Found::Forbidden
                } else if matches!(lower.as_str(), "collection" | "userforms") {
                    return self.err(&format!("{n} cannot be used here"));
                } else if lower == "err" {
                    Found::Const(Value::obj(crate::run::objects::Obj::Err))
                } else {
                    return self.err(&format!("{n} is not defined"));
                })
            }
            // The name of the app's list of constants: xlDirection.xlUp.
            Found::Nothing => self.pr.host.constant(&lower).or_else(|| library::constant(&lower)).map(Found::Const),
            _ => None,
        })
    }

    fn member(&mut self, base: Option<&Expr>, n: &str, args: &[Arg], parens: bool, discard: bool) -> Res<bool> {
        match base {
            Some(b) => {
                if let Some(f) = self.qualified(b, n)? {
                    return self.use_name(f, n, args, parens, discard);
                }
                self.item(b, false)?;
            }
            None => self.with_target()?,
        }
        let shape = self.shape(args, true)?;
        self.code.push(Op::Member(Rc::from(n.to_lowercase()), shape, discard));
        self.end_call(discard);
        Ok(true)
    }

    // ───────────────────────── assignment

    /// Stores the value on the stack.
    fn store(&mut self, target: &Expr, set: bool) -> Res<()> {
        match target {
            Expr::Name(n, s) => {
                let mut f = self.find(n)?;
                if let Found::Nothing = f {
                    f = self.implicit(n, *s)?;
                }
                self.store_name(f, n, &[], set)
            }
            Expr::Index(f, args) => match &**f {
                Expr::Name(n, s) => {
                    let mut f = self.find(n)?;
                    if let Found::Nothing = f {
                        f = self.implicit(n, *s)?;
                    }
                    self.store_name(f, n, args, set)
                }
                Expr::Member(base, n) => self.store_member(base.as_deref(), n, args, set),
                _ => {
                    self.item(f, false)?;
                    let shape = self.shape(args, false)?;
                    self.code.push(Op::PutIndex(shape, set));
                    Ok(())
                }
            },
            Expr::Member(base, n) => self.store_member(base.as_deref(), n, &[], set),
            Expr::Bang(base, n) => {
                match base {
                    Some(b) => {
                        self.item(b, false)?;
                    }
                    None => self.with_target()?,
                }
                self.code.push(Op::Const(Value::str(n)));
                self.code.push(Op::PutIndex(Shape { count: 1, names: None }, set));
                Ok(())
            }
            Expr::Bracket(_) => {
                self.item(target, false)?;
                self.code.push(Op::PutIndex(Shape::default(), set));
                Ok(())
            }
            _ => self.err("this cannot be assigned"),
        }
    }

    fn store_name(&mut self, f: Found, n: &str, args: &[Arg], set: bool) -> Res<()> {
        match f {
            Found::Var(r, _, new) => {
                if let Some(c) = new.filter(|_| !set || !args.is_empty()) {
                    self.code.push(Op::EnsureNew(r, c));
                }
                if args.is_empty() {
                    self.code.push(if set { Op::StoreSet(r) } else { Op::Store(r) });
                } else {
                    let shape = self.shape(args, false)?;
                    self.code.push(Op::PutVarIndex(r, shape, set));
                }
            }
            Found::Proc(m, g) => {
                let p = if set { g.set.or(g.let_) } else { g.let_.or(g.set) };
                if let Some(p) = p {
                    let shape = self.shape(args, true)?;
                    self.code.push(Op::CallPut(m, p, shape));
                } else if let Some(p) = g.call.filter(|_| !args.is_empty() || !set) {
                    // Property Get that gives an object or array: its item is assigned.
                    self.code.push(Op::Call(m, p, Shape::default(), false));
                    let shape = self.shape(args, false)?;
                    self.code.push(Op::PutIndex(shape, set));
                } else {
                    return self.err(&format!("{n} cannot be assigned"));
                }
            }
            Found::MeMember => {
                self.code.push(Op::Me);
                let shape = self.shape(args, true)?;
                self.code.push(Op::PutMember(Rc::from(n.to_lowercase()), shape, set));
            }
            Found::Global => {
                let shape = self.shape(args, false)?;
                self.code.push(Op::PutGlobal(Rc::from(n.to_lowercase()), shape, set));
            }
            Found::Instance(i) => {
                self.code.push(Op::Inst(i as u16));
                let shape = self.shape(args, false)?;
                self.code.push(Op::PutIndex(shape, set));
            }
            Found::Const(_) => return self.err(&format!("{n} is a constant")),
            Found::Lib(f) if matches!(f.name, "date" | "time") => self.code.push(Op::Blocked(Rc::from(n))),
            _ => return self.err(&format!("{n} cannot be assigned")),
        }
        Ok(())
    }

    fn store_member(&mut self, base: Option<&Expr>, n: &str, args: &[Arg], set: bool) -> Res<()> {
        match base {
            Some(b) => {
                if let Some(f) = self.qualified(b, n)? {
                    return self.store_name(f, n, args, set);
                }
                self.item(b, false)?;
            }
            None => self.with_target()?,
        }
        let shape = self.shape(args, true)?;
        self.code.push(Op::PutMember(Rc::from(n.to_lowercase()), shape, set));
        Ok(())
    }

    // ───────────────────────── statements

    fn block(&mut self, list: &[Stmt]) -> Res<()> {
        for s in list {
            self.line = s.line;
            self.statement(s)?;
        }
        Ok(())
    }

    fn to_label(&mut self, op: Op, label: &str) {
        self.fixes.push((self.code.len(), label.to_string(), self.line));
        self.code.push(op);
    }

    fn jump_unless(&mut self, e: &Expr) -> Res<usize> {
        self.value(e)?;
        self.code.push(Op::JumpIf(false, NOWHERE));
        Ok(self.code.len() - 1)
    }

    fn statement(&mut self, s: &Stmt) -> Res<()> {
        if let StmtKind::Label(l) = &s.kind {
            if self.labels.insert(l.clone(), self.here()).is_some() {
                return self.err(&format!("the label {l} is there twice"));
            }
            if let Ok(n) = l.parse() {
                self.code.push(Op::Erl(n));
            }
            return Ok(());
        }
        if !matches!(s.kind, StmtKind::Dim(..) | StmtKind::Const(_)) {
            self.start(s.line);
        }
        match &s.kind {
            StmtKind::Label(_) => {}
            StmtKind::Let(t, e) => {
                self.value(e)?;
                self.store(t, false)?;
            }
            StmtKind::Set(t, e) => {
                self.value(e)?;
                self.store(t, true)?;
            }
            StmtKind::Call(e) => {
                self.item(e, true)?;
            }
            StmtKind::Dim(list, keep) => {
                for v in list {
                    if self.locals.iter().skip(1 + self.decl.params.len()).any(|(n, _)| *n == v.name.to_lowercase()) {
                        return self.err(&format!("{} is declared twice", v.name));
                    }
                    let (ty, new) = self.pr.decl_type(self.m, v, &self.consts)?;
                    self.declare(&v.name, ty, new, *keep || self.decl.is_static);
                }
            }
            StmtKind::Const(list) => {
                for (n, ty, e) in list {
                    let v = self.pr.const_value(self.m, e, &self.consts, s.line)?;
                    let ty = self.pr.type_of(self.m, ty, s.line)?;
                    let v = v.coerce(&ty).map_err(|e| SyntaxError::new(s.line, &e.message))?;
                    self.consts.insert(n.to_lowercase(), v);
                }
            }
            StmtKind::ReDim(keep, list) => {
                for (target, dims, ty) in list {
                    let declared = if ty.name == "?" { None } else { Some(self.pr.type_of(self.m, ty, s.line)?) };
                    if let Expr::Name(n, suffix) = target {
                        if let Found::Nothing = self.find(n)? {
                            // ReDim declares an array that is not there yet.
                            let item = match &declared {
                                Some(t) => t.clone(),
                                None => match suffix {
                                    Some('$') => Ty::Str,
                                    _ => Ty::Variant,
                                },
                            };
                            self.declare(n, Ty::Array(Rc::new(item), Rc::from([])), None, false);
                        }
                        let Found::Var(r, ..) = self.find(n)? else { return self.err(&format!("{n} is not an array")) };
                        self.code.push(Op::Place(r));
                    } else {
                        self.item(target, false)?;
                    }
                    let base = self.pr.asts[self.m].base1 as i32;
                    for (low, high) in dims {
                        match low {
                            Some(e) => {
                                self.value(e)?;
                            }
                            None => self.code.push(Op::Const(Value::Long(base))),
                        }
                        self.value(high)?;
                    }
                    self.code.push(Op::ReDim { keep: *keep, dims: dims.len() as u16, ty: declared });
                }
            }
            StmtKind::Erase(list) => {
                for e in list {
                    self.item(e, false)?;
                    self.code.push(Op::Erase);
                }
            }
            StmtKind::If(arms, other) => {
                let mut ends = Vec::new();
                for (i, (cond, body, line)) in arms.iter().enumerate() {
                    if i > 0 {
                        self.start(*line);
                    }
                    let skip = self.jump_unless(cond)?;
                    self.block(body)?;
                    self.code.push(Op::Mark);
                    if i + 1 < arms.len() || other.is_some() {
                        ends.push(self.code.len());
                        self.code.push(Op::Jump(NOWHERE));
                    }
                    self.patch(skip);
                }
                if let Some(b) = other {
                    self.block(b)?;
                    self.code.push(Op::Mark);
                }
                for e in ends {
                    self.patch(e);
                }
            }
            StmtKind::Select(subject, arms, other) => {
                let variant = self.value(subject)?;
                let text = variant || self.is_text(subject);
                let keep = self.hidden(Ty::Variant);
                self.code.push(Op::Store(VarRef::Local(keep)));
                let load = Op::Load(VarRef::Local(keep));
                let mut ends = Vec::new();
                for (items, body, line) in arms {
                    self.start(*line);
                    let mut hits = Vec::new();
                    for item in items {
                        self.code.push(load.clone());
                        match item {
                            CaseItem::Value(e) => {
                                let v = self.value(e)?;
                                let t = text && (v || self.is_text(e));
                                self.compare(BinOp::Eq, variant, v, t);
                            }
                            CaseItem::Is(op, e) => {
                                let v = self.value(e)?;
                                let t = text && (v || self.is_text(e));
                                self.compare(*op, variant, v, t);
                            }
                            CaseItem::Range(a, b) => {
                                let v = self.value(a)?;
                                let t = text && (v || self.is_text(a));
                                self.compare(BinOp::Ge, variant, v, t);
                                self.code.push(load.clone());
                                let v = self.value(b)?;
                                let t = text && (v || self.is_text(b));
                                self.compare(BinOp::Le, variant, v, t);
                                self.code.push(Op::Bin(BinOp::And, false));
                            }
                        }
                        hits.push(self.code.len());
                        self.code.push(Op::JumpIf(true, NOWHERE));
                    }
                    let skip = self.code.len();
                    self.code.push(Op::Jump(NOWHERE));
                    for h in hits {
                        self.patch(h);
                    }
                    self.block(body)?;
                    self.code.push(Op::Mark);
                    ends.push(self.code.len());
                    self.code.push(Op::Jump(NOWHERE));
                    self.patch(skip);
                }
                if let Some(b) = other {
                    self.block(b)?;
                }
                self.code.push(Op::Mark);
                for e in ends {
                    self.patch(e);
                }
            }
            StmtKind::For { var, from, to, step, body, next_line } => {
                let (r, ty) = self.loop_variable(var)?;
                self.value(from)?;
                self.code.push(Op::Store(r));
                self.value(to)?;
                // The limit has the counter's type.
                let limit = self.hidden(if matches!(ty, Ty::Object(_)) { Ty::Variant } else { ty });
                self.code.push(Op::Store(VarRef::Local(limit)));
                match step {
                    Some(e) => {
                        self.value(e)?;
                    }
                    None => self.code.push(Op::Const(Value::Int(1))),
                }
                let step = self.hidden(Ty::Variant);
                self.code.push(Op::Store(VarRef::Local(step)));
                let top = self.here();
                self.code.push(Op::ForTest { var: r, limit, step, exit: NOWHERE });
                self.loops.push(Loop { is_for: true, exits: Vec::new() });
                self.block(body)?;
                self.start(*next_line);
                self.code.push(Op::ForNext { var: r, step, top });
                self.patch(top as usize);
                self.end_loop();
            }
            StmtKind::ForEach { var, list, body, next_line } => {
                let (r, _) = self.loop_variable(var)?;
                self.value(list)?;
                let iter = self.iters;
                self.iters += 1;
                self.code.push(Op::EachInit(iter));
                let top = self.here();
                self.code.push(Op::EachNext { iter, var: r, exit: NOWHERE });
                self.loops.push(Loop { is_for: true, exits: Vec::new() });
                self.block(body)?;
                self.start(*next_line);
                self.code.push(Op::Jump(top));
                self.patch(top as usize);
                self.end_loop();
            }
            StmtKind::Do { top, bottom, body, loop_line } => {
                let start = self.here();
                let mut out = None;
                if let Some((until, e)) = top {
                    self.value(e)?;
                    out = Some(self.code.len());
                    self.code.push(Op::JumpIf(*until, NOWHERE));
                }
                self.loops.push(Loop { is_for: false, exits: Vec::new() });
                self.block(body)?;
                self.start(*loop_line);
                match bottom {
                    Some((until, e)) => {
                        self.value(e)?;
                        self.code.push(Op::JumpIf(!*until, start));
                    }
                    None => self.code.push(Op::Jump(start)),
                }
                if let Some(o) = out {
                    self.patch(o);
                }
                self.end_loop();
            }
            StmtKind::With(e, body, end) => {
                self.item(e, false)?;
                let w = self.with_count;
                self.with_count += 1;
                self.code.push(Op::With(w));
                self.withs.push(w);
                self.block(body)?;
                self.withs.pop();
                self.start(*end);
            }
            StmtKind::Goto(l) => self.to_label(Op::Jump(NOWHERE), l),
            StmtKind::GoSub(l) => self.to_label(Op::GoSub(NOWHERE), l),
            StmtKind::OnGoto(e, labels, sub) => {
                self.value(e)?;
                for l in labels {
                    self.fixes.push((self.code.len(), l.clone(), self.line));
                }
                self.code.push(Op::OnGoto(labels.iter().map(|_| NOWHERE).collect(), *sub));
            }
            StmtKind::Return => self.code.push(Op::Return),
            StmtKind::Exit("proc") => self.code.push(Op::Exit),
            StmtKind::Exit(what) => {
                let at = self.code.len();
                match self.loops.iter_mut().rev().find(|l| l.is_for == (*what == "for")) {
                    Some(l) => l.exits.push(at),
                    None => return self.err(&format!("Exit {what} outside its loop")),
                }
                self.code.push(Op::Jump(NOWHERE));
            }
            StmtKind::OnError(k) => match k {
                OnErrorKind::ResumeNext => self.code.push(Op::OnError(OnError::Next)),
                OnErrorKind::Off => self.code.push(Op::OnError(OnError::Off)),
                OnErrorKind::Clear => self.code.push(Op::OnError(OnError::Clear)),
                OnErrorKind::Goto(l) => self.to_label(Op::OnError(OnError::Goto(NOWHERE)), l),
            },
            StmtKind::Resume(None) => self.code.push(Op::Resume(ResumeAt::Same)),
            StmtKind::Resume(Some(l)) if l == "next" => self.code.push(Op::Resume(ResumeAt::Next)),
            StmtKind::Resume(Some(l)) => self.to_label(Op::Resume(ResumeAt::Goto(NOWHERE)), l),
            StmtKind::End => self.code.push(Op::End),
            StmtKind::Stop => self.code.push(Op::Break),
            StmtKind::Print(items) => {
                if !matches!(items.as_slice(), [(None, '\0')]) {
                    self.code.push(Op::PrintStart { file: false, write: false });
                    self.print_items(items)?;
                }
            }
            StmtKind::FilePrint { file, items, write } => {
                self.value(file)?;
                self.code.push(Op::PrintStart { file: true, write: *write });
                self.print_items(items)?;
            }
            StmtKind::Error(e) => {
                self.value(e)?;
                self.code.push(Op::RaiseNumber);
            }
            StmtKind::RaiseEvent(n, args) => {
                let shape = self.shape(args, true)?;
                self.code.push(Op::RaiseEvent(Rc::from(n.as_str()), shape));
            }
            StmtKind::MidSet(target, start, len, v) => {
                self.value(target)?;
                self.value(start)?;
                match len {
                    Some(e) => {
                        self.value(e)?;
                    }
                    None => self.code.push(Op::Const(Value::Missing)),
                }
                self.value(v)?;
                self.lib("\u{1}midset", 4);
                self.store(target, false)?;
            }
            StmtKind::Align(left, target, v) => {
                self.value(target)?;
                self.code.push(Op::Const(Value::Bool(*left)));
                self.value(v)?;
                self.lib("\u{1}align", 3);
                self.store(target, false)?;
            }
            StmtKind::Open { path, mode, file, len } => {
                self.value(path)?;
                self.value(file)?;
                match len {
                    Some(e) => {
                        self.value(e)?;
                    }
                    None => self.code.push(Op::Const(Value::Missing)),
                }
                self.code.push(Op::Open(Rc::from(mode.as_str())));
            }
            StmtKind::FileBytes { put, file, at, var } => {
                self.value(file)?;
                match at {
                    Some(e) => {
                        self.value(e)?;
                    }
                    None => self.code.push(Op::Const(Value::Missing)),
                }
                self.item(var, false)?;
                self.code.push(Op::FileBytes(*put));
            }
            StmtKind::Close(list) => {
                for e in list {
                    self.value(e)?;
                }
                self.code.push(Op::CloseFiles(list.len() as u16));
            }
            StmtKind::LineInput(file, target) => {
                self.value(file)?;
                self.code.push(Op::LineInput);
                self.store(target, false)?;
            }
            StmtKind::Input(file, targets) => {
                for t in targets {
                    self.value(file)?;
                    self.code.push(Op::InputItem);
                    self.store(t, false)?;
                }
            }
        }
        Ok(())
    }

    fn lib(&mut self, name: &str, count: u16) {
        if let Some(f) = library::find(name) {
            self.code.push(Op::Lib(f, Shape { count, names: None }));
        }
    }

    fn end_loop(&mut self) {
        if let Some(l) = self.loops.pop() {
            for at in l.exits {
                self.patch(at);
            }
        }
    }

    fn loop_variable(&mut self, e: &Expr) -> Res<(VarRef, Ty)> {
        let Expr::Name(n, s) = e else { return self.err("the loop needs a simple variable") };
        let mut f = self.find(n)?;
        if let Found::Nothing = f {
            f = self.implicit(n, *s)?;
        }
        match f {
            Found::Var(r, ty, _) => Ok((r, ty)),
            _ => self.err("the loop needs a simple variable"),
        }
    }

    fn print_items(&mut self, items: &[(Option<Expr>, char)]) -> Res<()> {
        for (e, sep) in items {
            let mut kind = PrintItem::Nothing;
            if let Some(e) = e {
                kind = PrintItem::Value;
                let mut e = e;
                if let Expr::Index(f, args) = e {
                    if let (Expr::Name(n, _), [Arg { value: Some(v), .. }]) = (&**f, args.as_slice()) {
                        if n.eq_ignore_ascii_case("spc") {
                            kind = PrintItem::Spaces;
                            e = v;
                        } else if n.eq_ignore_ascii_case("tab") {
                            kind = PrintItem::Column;
                            e = v;
                        }
                    }
                }
                self.value(e)?;
            }
            self.code.push(Op::PrintItem(kind, *sep));
        }
        // A separator at the end keeps the line open.
        let open = items.last().is_some_and(|(_, s)| *s != '\n');
        self.code.push(Op::PrintEnd(!open));
        Ok(())
    }
}
