//! What the parser makes of a module.

use crate::run::value::Value;

#[derive(Debug, Clone)]
pub enum Expr {
    Lit(Value),
    /// A bare name (and its type character).
    Name(String, Option<char>),
    /// `a.b`; without a base: `.b` inside a With block.
    Member(Option<Box<Expr>>, String),
    /// `a!key`
    Bang(Option<Box<Expr>>, String),
    /// `a(1, x:=2)`: a call or an index.
    Index(Box<Expr>, Vec<Arg>),
    Un(UnOp, Box<Expr>),
    Bin(BinOp, Box<Expr>, Box<Expr>),
    New(String),
    /// `TypeOf x Is T`
    TypeIs(Box<Expr>, String),
    /// `(x)`: a value, never passed by reference.
    Paren(Box<Expr>),
    Me,
    /// `[A1]`
    Bracket(String),
    AddressOf(String),
}

#[derive(Debug, Clone)]
pub struct Arg {
    pub name: Option<String>,
    /// None: left out (`f(1, , 3)`).
    pub value: Option<Expr>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UnOp {
    Neg,
    Not,
    Plus,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BinOp {
    Pow,
    Mul,
    Div,
    IntDiv,
    Mod,
    Add,
    Sub,
    Concat,
    Eq,
    Ne,
    Lt,
    Gt,
    Le,
    Ge,
    Like,
    Is,
    And,
    Or,
    Xor,
    Eqv,
    Imp,
}

/// A declared type as written.
#[derive(Debug, Clone, PartialEq)]
pub struct TypeName {
    /// Lower case, `library.` left out; "" = Variant.
    pub name: String,
    /// `String * 10`
    pub fixed: Option<Box<FixedLen>>,
    pub new: bool,
}

#[derive(Debug, Clone)]
pub struct FixedLen(pub Expr);

impl PartialEq for FixedLen {
    fn eq(&self, _: &FixedLen) -> bool {
        true
    }
}

impl TypeName {
    pub fn variant() -> TypeName {
        TypeName { name: String::new(), fixed: None, new: false }
    }
}

/// A variable, field or array declaration.
#[derive(Debug, Clone)]
pub struct VarDecl {
    pub name: String,
    pub ty: TypeName,
    /// None: not an array; Some(empty): a dynamic array; bounds: (low, high).
    pub dims: Option<Vec<(Option<Expr>, Expr)>>,
    pub with_events: bool,
    pub line: u32,
}

#[derive(Debug, Clone)]
pub struct Param {
    pub name: String,
    pub ty: TypeName,
    pub by_val: bool,
    pub optional: bool,
    pub default: Option<Expr>,
    pub param_array: bool,
    pub is_array: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProcKind {
    Sub,
    Function,
    Get,
    Let,
    Set,
}

#[derive(Debug, Clone)]
pub struct ProcDecl {
    pub name: String,
    pub kind: ProcKind,
    pub params: Vec<Param>,
    pub ret: TypeName,
    pub ret_array: bool,
    pub private: bool,
    /// Every local variable keeps its value (`Static Sub`).
    pub is_static: bool,
    pub body: Vec<Stmt>,
    pub line: u32,
    pub end_line: u32,
}

/// `Declare Function … Lib "x"`: a few have stand-ins here, the others cannot be called.
#[derive(Debug, Clone)]
pub struct NativeDecl {
    pub name: String,
    pub lib: String,
    /// Its name in the library when that is another one.
    pub alias: String,
}

#[derive(Debug, Clone, Default)]
pub struct ModuleAst {
    pub explicit: bool,
    pub base1: bool,
    pub compare_text: bool,
    pub private_module: bool,
    pub vars: Vec<(VarDecl, bool)>,
    /// Name, value, public.
    pub consts: Vec<(String, TypeName, Expr, bool, u32)>,
    pub types: Vec<(String, Vec<VarDecl>, bool)>,
    pub enums: Vec<(String, Vec<(String, Option<Expr>)>, bool, u32)>,
    pub procs: Vec<ProcDecl>,
    pub natives: Vec<NativeDecl>,
    pub events: Vec<String>,
    pub implements: Vec<String>,
    /// The types of `DefInt A-Z` by first letter; empty without such a line.
    pub letters: Vec<&'static str>,
}

#[derive(Debug, Clone)]
pub struct Stmt {
    pub line: u32,
    pub kind: StmtKind,
}

#[derive(Debug, Clone)]
pub enum CaseItem {
    Value(Expr),
    Range(Expr, Expr),
    Is(BinOp, Expr),
}

#[derive(Debug, Clone)]
pub enum OnErrorKind {
    ResumeNext,
    Goto(String),
    /// `On Error GoTo 0`
    Off,
    /// `On Error GoTo -1`
    Clear,
}

#[derive(Debug, Clone)]
pub enum StmtKind {
    Label(String),
    Let(Expr, Expr),
    Set(Expr, Expr),
    Call(Expr),
    Dim(Vec<VarDecl>, bool),
    Const(Vec<(String, TypeName, Expr)>),
    ReDim(bool, Vec<(Expr, Vec<(Option<Expr>, Expr)>, TypeName)>),
    Erase(Vec<Expr>),
    /// Conditions with their blocks, and Else.
    If(Vec<(Expr, Vec<Stmt>, u32)>, Option<Vec<Stmt>>),
    Select(Expr, Vec<(Vec<CaseItem>, Vec<Stmt>, u32)>, Option<Vec<Stmt>>),
    For { var: Expr, from: Expr, to: Expr, step: Option<Expr>, body: Vec<Stmt>, next_line: u32 },
    ForEach { var: Expr, list: Expr, body: Vec<Stmt>, next_line: u32 },
    /// (Until, condition) at the top and at the bottom.
    Do { top: Option<(bool, Expr)>, bottom: Option<(bool, Expr)>, body: Vec<Stmt>, loop_line: u32 },
    With(Expr, Vec<Stmt>, u32),
    Goto(String),
    GoSub(String),
    OnGoto(Expr, Vec<String>, bool),
    Return,
    Exit(&'static str),
    OnError(OnErrorKind),
    /// `Resume`, `Resume Next` ("next"), `Resume label`.
    Resume(Option<String>),
    End,
    Stop,
    /// `Debug.Print`: items and whether each is followed by a comma (next zone).
    Print(Vec<(Option<Expr>, char)>),
    Error(Expr),
    RaiseEvent(String, Vec<Arg>),
    /// `Mid(s, start, length) = value`
    MidSet(Expr, Expr, Option<Expr>, Expr),
    /// LSet / RSet.
    Align(bool, Expr, Expr),
    /// The mode, with the word after Access ("binary read"), and the length of a record.
    Open { path: Expr, mode: String, file: Expr, len: Option<Expr> },
    /// `Get #` / `Put #`: the file, the record or byte, the variable.
    FileBytes { put: bool, file: Expr, at: Option<Expr>, var: Expr },
    Close(Vec<Expr>),
    /// `Print #` / `Write #`
    FilePrint { file: Expr, items: Vec<(Option<Expr>, char)>, write: bool },
    LineInput(Expr, Expr),
    Input(Expr, Vec<Expr>),
}
