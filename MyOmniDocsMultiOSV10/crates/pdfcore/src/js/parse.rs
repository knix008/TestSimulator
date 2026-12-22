//! Reading a script: words and signs, then the tree of statements and expressions.

use std::rc::Rc;

#[derive(Clone, Debug, PartialEq)]
pub enum Tok {
    Num(f64),
    Str(Rc<str>),
    /// A template: the pieces of text and the sources of the expressions between them.
    Tmpl(Vec<Rc<str>>, Vec<String>),
    Id(Rc<str>),
    P(&'static str),
    Re(Rc<str>, Rc<str>),
    Eof,
}

const PUNCT: [&str; 52] = [
    ">>>=", "...", "===", "!==", "**=", "<<=", ">>=", ">>>", "&&=", "||=", "??=", "=>", "==", "!=", "<=", ">=", "&&", "||", "??", "?.", "++", "--", "+=", "-=", "*=", "/=", "%=",
    "&=", "|=", "^=", "<<", ">>", "**", "{", "}", "(", ")", "[", "]", ";", ",", "<", ">", "+", "-", "*", "/", "%", "&", "|", "^", "!",
];
const PUNCT1: [&str; 5] = ["~", "?", ":", "=", "."];

pub struct Lexer {
    c: Vec<char>,
    i: usize,
    pub toks: Vec<(Tok, bool, usize)>,
}

fn is_id_start(c: char) -> bool {
    c.is_alphabetic() || c == '_' || c == '$'
}

impl Lexer {
    pub fn run(src: &str) -> Result<Vec<(Tok, bool, usize)>, String> {
        let mut l = Lexer { c: src.chars().collect(), i: 0, toks: Vec::new() };
        l.all()?;
        Ok(l.toks)
    }

    /// Whether a `/` here starts a pattern (and not a division).
    fn regex_ok(&self) -> bool {
        match self.toks.last() {
            None => true,
            Some((Tok::Num(_) | Tok::Str(_) | Tok::Tmpl(..) | Tok::Re(..), _, _)) => false,
            Some((Tok::Id(w), _, _)) => matches!(&**w, "return" | "typeof" | "instanceof" | "in" | "of" | "new" | "delete" | "void" | "throw" | "case" | "do" | "else"),
            Some((Tok::P(p), _, _)) => !matches!(*p, ")" | "]" | "}"),
            Some((Tok::Eof, _, _)) => true,
        }
    }

    fn all(&mut self) -> Result<(), String> {
        let mut nl = false;
        loop {
            // White space and comments.
            while let Some(&c) = self.c.get(self.i) {
                if c == '\n' || c == '\r' || c == '\u{2028}' {
                    nl = true;
                    self.i += 1;
                } else if c.is_whitespace() || c == '\u{feff}' {
                    self.i += 1;
                } else if c == '/' && self.c.get(self.i + 1) == Some(&'/') {
                    while self.c.get(self.i).is_some_and(|c| *c != '\n') {
                        self.i += 1;
                    }
                } else if c == '/' && self.c.get(self.i + 1) == Some(&'*') {
                    self.i += 2;
                    while self.i < self.c.len() && !(self.c[self.i] == '*' && self.c.get(self.i + 1) == Some(&'/')) {
                        nl |= self.c[self.i] == '\n';
                        self.i += 1;
                    }
                    self.i += 2;
                } else if c == '<' && self.c[self.i..].starts_with(&['<', '!', '-', '-']) {
                    // An old way of hiding scripts: a line comment.
                    while self.c.get(self.i).is_some_and(|c| *c != '\n') {
                        self.i += 1;
                    }
                } else {
                    break;
                }
            }
            let at = self.i;
            let Some(&c) = self.c.get(self.i) else {
                self.toks.push((Tok::Eof, true, at));
                return Ok(());
            };
            let tok = if c.is_ascii_digit() || (c == '.' && self.c.get(self.i + 1).is_some_and(|d| d.is_ascii_digit())) {
                self.number()?
            } else if c == '"' || c == '\'' {
                self.i += 1;
                Tok::Str(self.string(c)?.into())
            } else if c == '`' {
                self.template()?
            } else if is_id_start(c) || c == '\\' {
                let s = self.i;
                while self.c.get(self.i).is_some_and(|c| c.is_alphanumeric() || *c == '_' || *c == '$') {
                    self.i += 1;
                }
                if self.i == s {
                    return Err(format!("SyntaxError: unexpected {c}"));
                }
                Tok::Id(self.c[s..self.i].iter().collect::<String>().into())
            } else if c == '/' && self.regex_ok() {
                self.regex()?
            } else {
                let rest: String = self.c[self.i..(self.i + 4).min(self.c.len())].iter().collect();
                match PUNCT.iter().chain(PUNCT1.iter()).find(|p| rest.starts_with(**p)) {
                    Some(p) => {
                        self.i += p.chars().count();
                        // `?.` followed by a digit is a conditional and a number.
                        if *p == "?." && self.c.get(self.i).is_some_and(|d| d.is_ascii_digit()) {
                            self.i -= 1;
                            Tok::P("?")
                        } else {
                            Tok::P(p)
                        }
                    }
                    None => return Err(format!("SyntaxError: unexpected character {c}")),
                }
            };
            self.toks.push((tok, nl, at));
            nl = false;
        }
    }

    fn number(&mut self) -> Result<Tok, String> {
        let s = self.i;
        if self.c[self.i] == '0' && matches!(self.c.get(self.i + 1), Some('x' | 'X' | 'b' | 'B' | 'o' | 'O')) {
            let radix = match self.c[self.i + 1] {
                'x' | 'X' => 16,
                'b' | 'B' => 2,
                _ => 8,
            };
            self.i += 2;
            let d = self.i;
            while self.c.get(self.i).is_some_and(|c| c.is_digit(radix) || *c == '_') {
                self.i += 1;
            }
            let t: String = self.c[d..self.i].iter().filter(|c| **c != '_').collect();
            return u64::from_str_radix(&t, radix).map(|v| Tok::Num(v as f64)).map_err(|_| "SyntaxError: bad number".into());
        }
        while self.c.get(self.i).is_some_and(|c| c.is_ascii_digit() || *c == '.' || *c == '_') {
            self.i += 1;
        }
        if matches!(self.c.get(self.i), Some('e' | 'E')) {
            self.i += 1;
            if matches!(self.c.get(self.i), Some('+' | '-')) {
                self.i += 1;
            }
            while self.c.get(self.i).is_some_and(|c| c.is_ascii_digit()) {
                self.i += 1;
            }
        }
        let t: String = self.c[s..self.i].iter().filter(|c| **c != '_').collect();
        t.parse().map(Tok::Num).map_err(|_| format!("SyntaxError: bad number {t}"))
    }

    fn escape(&mut self, out: &mut String) {
        self.i += 1;
        let Some(&e) = self.c.get(self.i) else { return };
        self.i += 1;
        match e {
            'n' => out.push('\n'),
            't' => out.push('\t'),
            'r' => out.push('\r'),
            'b' => out.push('\u{8}'),
            'f' => out.push('\u{c}'),
            'v' => out.push('\u{b}'),
            '0' if !self.c.get(self.i).is_some_and(|c| c.is_ascii_digit()) => out.push('\0'),
            '\r' => {
                if self.c.get(self.i) == Some(&'\n') {
                    self.i += 1;
                }
            }
            '\n' => {}
            'x' => {
                let h: String = self.c.get(self.i..self.i + 2).map(|s| s.iter().collect()).unwrap_or_default();
                if let Some(ch) = u32::from_str_radix(&h, 16).ok().and_then(char::from_u32) {
                    out.push(ch);
                    self.i += 2;
                }
            }
            'u' => {
                let code = if self.c.get(self.i) == Some(&'{') {
                    let end = self.c[self.i..].iter().position(|c| *c == '}').map(|p| p + self.i);
                    let v = end.and_then(|e| u32::from_str_radix(&self.c[self.i + 1..e].iter().collect::<String>(), 16).ok());
                    self.i = end.map_or(self.i, |e| e + 1);
                    v
                } else {
                    let h: String = self.c.get(self.i..self.i + 4).map(|s| s.iter().collect()).unwrap_or_default();
                    let v = u32::from_str_radix(&h, 16).ok();
                    if v.is_some() {
                        self.i += 4;
                    }
                    v
                };
                if let Some(mut v) = code {
                    // A pair of surrogates is one character.
                    if (0xd800..0xdc00).contains(&v) && self.c.get(self.i) == Some(&'\\') && self.c.get(self.i + 1) == Some(&'u') {
                        let h: String = self.c.get(self.i + 2..self.i + 6).map(|s| s.iter().collect()).unwrap_or_default();
                        if let Some(lo) = u32::from_str_radix(&h, 16).ok().filter(|l| (0xdc00..0xe000).contains(l)) {
                            v = 0x10000 + ((v - 0xd800) << 10) + (lo - 0xdc00);
                            self.i += 6;
                        }
                    }
                    out.push(char::from_u32(v).unwrap_or('\u{fffd}'));
                }
            }
            c => out.push(c),
        }
    }

    fn string(&mut self, q: char) -> Result<String, String> {
        let mut out = String::new();
        loop {
            match self.c.get(self.i) {
                None | Some('\n') => return Err("SyntaxError: unterminated string".into()),
                Some(&c) if c == q => {
                    self.i += 1;
                    return Ok(out);
                }
                Some('\\') => self.escape(&mut out),
                Some(&c) => {
                    out.push(c);
                    self.i += 1;
                }
            }
        }
    }

    fn template(&mut self) -> Result<Tok, String> {
        self.i += 1;
        let (mut strs, mut exprs, mut cur) = (Vec::new(), Vec::new(), String::new());
        loop {
            match self.c.get(self.i) {
                None => return Err("SyntaxError: unterminated template".into()),
                Some('`') => {
                    self.i += 1;
                    strs.push(cur.into());
                    return Ok(Tok::Tmpl(strs, exprs));
                }
                Some('\\') => self.escape(&mut cur),
                Some('$') if self.c.get(self.i + 1) == Some(&'{') => {
                    self.i += 2;
                    let s = self.i;
                    let mut depth = 1;
                    while depth > 0 {
                        match self.c.get(self.i) {
                            None => return Err("SyntaxError: unterminated template".into()),
                            Some('{') => depth += 1,
                            Some('}') => depth -= 1,
                            Some(q @ ('"' | '\'')) => {
                                let q = *q;
                                self.i += 1;
                                self.string(q)?;
                                continue;
                            }
                            _ => {}
                        }
                        self.i += 1;
                    }
                    exprs.push(self.c[s..self.i - 1].iter().collect());
                    strs.push(std::mem::take(&mut cur).into());
                }
                Some(&c) => {
                    cur.push(c);
                    self.i += 1;
                }
            }
        }
    }

    fn regex(&mut self) -> Result<Tok, String> {
        self.i += 1;
        let mut src = String::new();
        let mut class = false;
        loop {
            match self.c.get(self.i) {
                None | Some('\n') => return Err("SyntaxError: unterminated pattern".into()),
                Some('/') if !class => break,
                Some('\\') => {
                    src.push('\\');
                    self.i += 1;
                    if let Some(&c) = self.c.get(self.i) {
                        src.push(c);
                    }
                }
                Some(&c) => {
                    class = (class || c == '[') && c != ']';
                    src.push(c);
                }
            }
            self.i += 1;
        }
        self.i += 1;
        let s = self.i;
        while self.c.get(self.i).is_some_and(|c| c.is_alphabetic()) {
            self.i += 1;
        }
        Ok(Tok::Re(src.into(), self.c[s..self.i].iter().collect::<String>().into()))
    }
}

// ───────────────────────── the tree

#[derive(Debug)]
pub struct FnDef {
    pub name: Option<Rc<str>>,
    pub params: Vec<Pat>,
    /// The name of a `...rest` parameter.
    pub rest: Option<Rc<str>>,
    pub body: Vec<S>,
    pub arrow: bool,
}

/// What a parameter or a declaration binds: a name, or the parts of an array or object.
#[derive(Debug, Clone)]
pub enum Pat {
    Id(Rc<str>, Option<Box<E>>),
    Arr(Vec<Option<Pat>>, Option<Box<E>>),
    Obj(Vec<(Rc<str>, Pat)>, Option<Box<E>>),
}

#[derive(Debug, Clone)]
pub enum Prop {
    Val(Rc<str>, E),
    Computed(E, E),
    Get(Rc<str>, Rc<FnDef>),
    Set(Rc<str>, Rc<FnDef>),
    Spread(E),
}

#[derive(Debug, Clone)]
pub enum E {
    Num(f64),
    Str(Rc<str>),
    Tmpl(Vec<Rc<str>>, Vec<E>),
    Re(Rc<str>, Rc<str>),
    Id(Rc<str>),
    This,
    Undef,
    Null,
    Bool(bool),
    Arr(Vec<Option<E>>),
    Obj(Vec<Prop>),
    Fun(Rc<FnDef>),
    Spread(Box<E>),
    Un(&'static str, Box<E>),
    Upd(bool, bool, Box<E>),
    Bin(&'static str, Box<E>, Box<E>),
    Log(&'static str, Box<E>, Box<E>),
    Asg(&'static str, Box<E>, Box<E>),
    /// `[a, b] = …`, `{ a } = …`.
    AsgPat(Pat, Box<E>),
    Cond(Box<E>, Box<E>, Box<E>),
    /// Callee, arguments, `?.` before the arguments.
    Call(Box<E>, Vec<E>, bool),
    New(Box<E>, Vec<E>),
    /// Object, key, `?.` before the key.
    Mem(Box<E>, Box<E>, bool),
    Seq(Vec<E>),
}

#[derive(Debug, Clone)]
pub enum S {
    Var(&'static str, Vec<(Pat, Option<E>)>),
    Fun(Rc<FnDef>),
    Expr(E),
    If(E, Box<S>, Option<Box<S>>),
    Block(Vec<S>),
    For(Option<Box<S>>, Option<E>, Option<E>, Box<S>),
    /// Declaration kind, the bound pattern, `of` (else `in`), the object, the body.
    ForIn(Option<&'static str>, Pat, bool, E, Box<S>),
    While(E, Box<S>),
    Do(Box<S>, E),
    Ret(Option<E>),
    Brk(Option<Rc<str>>),
    Cont(Option<Rc<str>>),
    Throw(E),
    Try(Vec<S>, Option<(Option<Pat>, Vec<S>)>, Option<Vec<S>>),
    Switch(E, Vec<(Option<E>, Vec<S>)>),
    Label(Rc<str>, Box<S>),
    Empty,
}

pub struct Parser {
    t: Vec<(Tok, bool, usize)>,
    i: usize,
    depth: u32,
    no_in: bool,
}

const RESERVED: [&str; 31] = [
    "var", "let", "const", "function", "return", "if", "else", "for", "while", "do", "break", "continue", "new", "delete", "typeof", "instanceof", "in", "this", "null", "true", "false", "throw",
    "try", "catch", "finally", "switch", "case", "default", "void", "class", "debugger",
];

type R<T> = Result<T, String>;

impl Parser {
    pub fn program(src: &str) -> R<Vec<S>> {
        let mut p = Parser { t: Lexer::run(src)?, i: 0, depth: 0, no_in: false };
        let mut out = Vec::new();
        while p.peek() != &Tok::Eof {
            out.push(p.stmt()?);
        }
        Ok(out)
    }

    fn peek(&self) -> &Tok {
        &self.t[self.i.min(self.t.len() - 1)].0
    }
    fn peek_at(&self, k: usize) -> &Tok {
        &self.t[(self.i + k).min(self.t.len() - 1)].0
    }
    fn nl(&self) -> bool {
        self.t[self.i.min(self.t.len() - 1)].1
    }
    fn next(&mut self) -> Tok {
        let t = self.peek().clone();
        self.i += 1;
        t
    }
    fn is(&self, p: &str) -> bool {
        matches!(self.peek(), Tok::P(x) if *x == p)
    }
    fn word(&self, w: &str) -> bool {
        matches!(self.peek(), Tok::Id(x) if &**x == w)
    }
    fn eat(&mut self, p: &str) -> bool {
        if self.is(p) {
            self.i += 1;
            true
        } else {
            false
        }
    }
    fn eat_word(&mut self, w: &str) -> bool {
        if self.word(w) {
            self.i += 1;
            true
        } else {
            false
        }
    }
    fn expect(&mut self, p: &str) -> R<()> {
        if self.eat(p) {
            Ok(())
        } else {
            Err(format!("SyntaxError: {p} expected, found {}", self.shown()))
        }
    }
    fn shown(&self) -> String {
        match self.peek() {
            Tok::Num(n) => n.to_string(),
            Tok::Str(s) => format!("\"{s}\""),
            Tok::Id(s) => s.to_string(),
            Tok::P(p) => p.to_string(),
            Tok::Eof => "the end".into(),
            _ => "something".into(),
        }
    }
    fn ident(&mut self) -> R<Rc<str>> {
        match self.next() {
            Tok::Id(s) => Ok(s),
            _ => {
                self.i -= 1;
                Err(format!("SyntaxError: a name expected, found {}", self.shown()))
            }
        }
    }
    fn semi(&mut self) -> R<()> {
        if self.eat(";") || self.is("}") || self.peek() == &Tok::Eof || self.nl() {
            Ok(())
        } else {
            Err(format!("SyntaxError: unexpected {}", self.shown()))
        }
    }

    fn stmt(&mut self) -> R<S> {
        self.depth += 1;
        if self.depth > 100 {
            return Err("SyntaxError: too deeply nested".into());
        }
        let s = self.stmt_inner();
        self.depth -= 1;
        s
    }

    fn block(&mut self) -> R<Vec<S>> {
        self.expect("{")?;
        let mut out = Vec::new();
        while !self.eat("}") {
            if self.peek() == &Tok::Eof {
                return Err("SyntaxError: } expected".into());
            }
            out.push(self.stmt()?);
        }
        Ok(out)
    }

    fn stmt_inner(&mut self) -> R<S> {
        if self.is("{") {
            return Ok(S::Block(self.block()?));
        }
        if self.eat(";") {
            return Ok(S::Empty);
        }
        let Tok::Id(w) = self.peek().clone() else {
            let e = self.expr()?;
            self.semi()?;
            return Ok(S::Expr(e));
        };
        // A label.
        if matches!(self.peek_at(1), Tok::P(":")) && !RESERVED.contains(&&*w) {
            self.i += 2;
            return Ok(S::Label(w, Box::new(self.stmt()?)));
        }
        match &*w {
            "var" | "const" => {
                self.i += 1;
                let d = self.decls()?;
                self.semi()?;
                Ok(S::Var(if &*w == "var" { "var" } else { "const" }, d))
            }
            "let" if matches!(self.peek_at(1), Tok::Id(_) | Tok::P("[") | Tok::P("{")) => {
                self.i += 1;
                let d = self.decls()?;
                self.semi()?;
                Ok(S::Var("let", d))
            }
            "function" => {
                self.i += 1;
                let f = self.function(true)?;
                Ok(S::Fun(f))
            }
            "if" => {
                self.i += 1;
                self.expect("(")?;
                let c = self.expr()?;
                self.expect(")")?;
                let a = self.stmt()?;
                let b = if self.eat_word("else") { Some(Box::new(self.stmt()?)) } else { None };
                Ok(S::If(c, Box::new(a), b))
            }
            "for" => {
                self.i += 1;
                self.expect("(")?;
                let mut init = None;
                if !self.is(";") {
                    let kind = ["var", "let", "const"].into_iter().find(|k| self.word(k));
                    if let Some(k) = kind {
                        self.i += 1;
                        let pat = self.pattern()?;
                        if self.word("in") || self.word("of") {
                            let of = self.next() == Tok::Id("of".into());
                            let obj = if of { self.assign()? } else { self.expr()? };
                            self.expect(")")?;
                            return Ok(S::ForIn(Some(k), pat, of, obj, Box::new(self.stmt()?)));
                        }
                        let first = if self.eat("=") { Some(self.assign_no_in()?) } else { None };
                        let mut d = vec![(pat, first)];
                        while self.eat(",") {
                            let p = self.pattern()?;
                            let v = if self.eat("=") { Some(self.assign_no_in()?) } else { None };
                            d.push((p, v));
                        }
                        init = Some(Box::new(S::Var(k, d)));
                    } else {
                        let e = self.expr_no_in()?;
                        if self.word("in") || self.word("of") {
                            let of = self.next() == Tok::Id("of".into());
                            let pat = to_pattern(e)?;
                            let obj = if of { self.assign()? } else { self.expr()? };
                            self.expect(")")?;
                            return Ok(S::ForIn(None, pat, of, obj, Box::new(self.stmt()?)));
                        }
                        init = Some(Box::new(S::Expr(e)));
                    }
                }
                self.expect(";")?;
                let test = if self.is(";") { None } else { Some(self.expr()?) };
                self.expect(";")?;
                let upd = if self.is(")") { None } else { Some(self.expr()?) };
                self.expect(")")?;
                Ok(S::For(init, test, upd, Box::new(self.stmt()?)))
            }
            "while" => {
                self.i += 1;
                self.expect("(")?;
                let c = self.expr()?;
                self.expect(")")?;
                Ok(S::While(c, Box::new(self.stmt()?)))
            }
            "do" => {
                self.i += 1;
                let body = self.stmt()?;
                if !self.eat_word("while") {
                    return Err("SyntaxError: while expected".into());
                }
                self.expect("(")?;
                let c = self.expr()?;
                self.expect(")")?;
                self.eat(";");
                Ok(S::Do(Box::new(body), c))
            }
            "return" => {
                self.i += 1;
                let e = if self.is(";") || self.is("}") || self.nl() || self.peek() == &Tok::Eof { None } else { Some(self.expr()?) };
                self.semi()?;
                Ok(S::Ret(e))
            }
            "break" | "continue" => {
                self.i += 1;
                let label = match self.peek() {
                    Tok::Id(l) if !self.nl() && !RESERVED.contains(&&**l) => {
                        let l = l.clone();
                        self.i += 1;
                        Some(l)
                    }
                    _ => None,
                };
                self.semi()?;
                Ok(if &*w == "break" { S::Brk(label) } else { S::Cont(label) })
            }
            "throw" => {
                self.i += 1;
                let e = self.expr()?;
                self.semi()?;
                Ok(S::Throw(e))
            }
            "try" => {
                self.i += 1;
                let body = self.block()?;
                let catch = if self.eat_word("catch") {
                    let p = if self.eat("(") {
                        let p = self.pattern()?;
                        self.expect(")")?;
                        Some(p)
                    } else {
                        None
                    };
                    Some((p, self.block()?))
                } else {
                    None
                };
                let fin = if self.eat_word("finally") { Some(self.block()?) } else { None };
                if catch.is_none() && fin.is_none() {
                    return Err("SyntaxError: catch or finally expected".into());
                }
                Ok(S::Try(body, catch, fin))
            }
            "switch" => {
                self.i += 1;
                self.expect("(")?;
                let d = self.expr()?;
                self.expect(")")?;
                self.expect("{")?;
                let mut cases = Vec::new();
                while !self.eat("}") {
                    let test = if self.eat_word("default") {
                        None
                    } else if self.eat_word("case") {
                        Some(self.expr()?)
                    } else {
                        return Err(format!("SyntaxError: case expected, found {}", self.shown()));
                    };
                    self.expect(":")?;
                    let mut body = Vec::new();
                    while !self.word("case") && !self.word("default") && !self.is("}") {
                        if self.peek() == &Tok::Eof {
                            return Err("SyntaxError: } expected".into());
                        }
                        body.push(self.stmt()?);
                    }
                    cases.push((test, body));
                }
                Ok(S::Switch(d, cases))
            }
            "debugger" => {
                self.i += 1;
                self.semi()?;
                Ok(S::Empty)
            }
            "class" => Err("SyntaxError: classes are not supported".into()),
            _ => {
                let e = self.expr()?;
                self.semi()?;
                Ok(S::Expr(e))
            }
        }
    }

    fn decls(&mut self) -> R<Vec<(Pat, Option<E>)>> {
        let mut out = Vec::new();
        loop {
            let p = self.pattern()?;
            let v = if self.eat("=") { Some(self.assign()?) } else { None };
            out.push((p, v));
            if !self.eat(",") {
                return Ok(out);
            }
        }
    }

    /// A name, or `[a, b]` / `{ a, b: c }` with defaults.
    fn pattern(&mut self) -> R<Pat> {
        let p = if self.eat("[") {
            let mut items = Vec::new();
            while !self.eat("]") {
                if self.eat(",") {
                    items.push(None);
                    continue;
                }
                let p = self.pattern()?;
                let p = if self.eat("=") { with_default(p, self.assign()?) } else { p };
                items.push(Some(p));
                if !self.is("]") {
                    self.expect(",")?;
                }
            }
            Pat::Arr(items, None)
        } else if self.eat("{") {
            let mut items = Vec::new();
            while !self.eat("}") {
                let key = match self.next() {
                    Tok::Id(s) | Tok::Str(s) => s,
                    Tok::Num(n) => crate::js::num_str(n).into(),
                    _ => return Err("SyntaxError: a name expected".into()),
                };
                let p = if self.eat(":") {
                    let p = self.pattern()?;
                    if self.eat("=") { with_default(p, self.assign()?) } else { p }
                } else {
                    let d = if self.eat("=") { Some(Box::new(self.assign()?)) } else { None };
                    Pat::Id(key.clone(), d)
                };
                items.push((key, p));
                if !self.is("}") {
                    self.expect(",")?;
                }
            }
            Pat::Obj(items, None)
        } else {
            Pat::Id(self.ident()?, None)
        };
        Ok(p)
    }

    fn function(&mut self, needs_name: bool) -> R<Rc<FnDef>> {
        let name = match self.peek() {
            Tok::Id(n) => {
                let n = n.clone();
                self.i += 1;
                Some(n)
            }
            _ if needs_name => return Err("SyntaxError: function name expected".into()),
            _ => None,
        };
        self.expect("(")?;
        let (params, rest) = self.params()?;
        let body = self.block()?;
        Ok(Rc::new(FnDef { name, params, rest, body, arrow: false }))
    }

    /// Parameters after `(`, up to and with `)`.
    fn params(&mut self) -> R<(Vec<Pat>, Option<Rc<str>>)> {
        let mut params = Vec::new();
        let mut rest = None;
        while !self.eat(")") {
            if self.eat("...") {
                rest = Some(self.ident()?);
                self.expect(")")?;
                break;
            }
            let mut p = self.pattern()?;
            if self.eat("=") {
                p = with_default(p, self.assign()?);
            }
            params.push(p);
            if !self.is(")") {
                self.expect(",")?;
            }
        }
        Ok((params, rest))
    }

    pub fn expr(&mut self) -> R<E> {
        let first = self.assign()?;
        if !self.is(",") {
            return Ok(first);
        }
        let mut list = vec![first];
        while self.eat(",") {
            list.push(self.assign()?);
        }
        Ok(E::Seq(list))
    }

    /// The `in` of a `for (… in …)` is no operator in its first part.
    fn expr_no_in(&mut self) -> R<E> {
        self.no_in = true;
        let e = self.expr();
        self.no_in = false;
        e
    }
    fn assign_no_in(&mut self) -> R<E> {
        self.no_in = true;
        let e = self.assign();
        self.no_in = false;
        e
    }

    /// Whether `(` … `)` here is the parameter list of an arrow function.
    fn arrow_ahead(&self) -> bool {
        let mut depth = 0;
        let mut k = self.i;
        while k < self.t.len() {
            match &self.t[k].0 {
                Tok::P("(" | "[" | "{") => depth += 1,
                Tok::P(")" | "]" | "}") => {
                    depth -= 1;
                    if depth == 0 {
                        return matches!(self.t.get(k + 1), Some((Tok::P("=>"), false, _)));
                    }
                }
                Tok::Eof => return false,
                _ => {}
            }
            k += 1;
        }
        false
    }

    fn arrow_body(&mut self, params: Vec<Pat>, rest: Option<Rc<str>>) -> R<E> {
        if self.is("{") {
            let body = self.block()?;
            return Ok(E::Fun(Rc::new(FnDef { name: None, params, rest, body, arrow: true })));
        }
        let e = self.assign()?;
        Ok(E::Fun(Rc::new(FnDef { name: None, params, rest, body: vec![S::Ret(Some(e))], arrow: true })))
    }

    fn assign(&mut self) -> R<E> {
        self.depth += 1;
        if self.depth > 100 {
            return Err("SyntaxError: too deeply nested".into());
        }
        let r = self.assign_inner();
        self.depth -= 1;
        r
    }

    fn assign_inner(&mut self) -> R<E> {
        // Arrow functions.
        if let Tok::Id(n) = self.peek().clone() {
            if matches!(self.t.get(self.i + 1), Some((Tok::P("=>"), false, _))) && !RESERVED.contains(&&*n) {
                self.i += 2;
                return self.arrow_body(vec![Pat::Id(n, None)], None);
            }
        }
        if self.is("(") && self.arrow_ahead() {
            self.i += 1;
            let (params, rest) = self.params()?;
            self.expect("=>")?;
            return self.arrow_body(params, rest);
        }
        let left = self.cond()?;
        let op = match self.peek() {
            Tok::P(p @ ("=" | "+=" | "-=" | "*=" | "/=" | "%=" | "**=" | "<<=" | ">>=" | ">>>=" | "&=" | "|=" | "^=" | "&&=" | "||=" | "??=")) => *p,
            _ => return Ok(left),
        };
        self.i += 1;
        let right = self.assign()?;
        if op == "=" && matches!(left, E::Arr(_) | E::Obj(_)) {
            return Ok(E::AsgPat(to_pattern(left)?, Box::new(right)));
        }
        if !matches!(left, E::Id(_) | E::Mem(..)) {
            return Err("SyntaxError: invalid assignment target".into());
        }
        Ok(E::Asg(op, Box::new(left), Box::new(right)))
    }

    fn cond(&mut self) -> R<E> {
        let c = self.binary(0)?;
        if !self.eat("?") {
            return Ok(c);
        }
        let no_in = std::mem::replace(&mut self.no_in, false);
        let a = self.assign()?;
        self.no_in = no_in;
        self.expect(":")?;
        let b = self.assign()?;
        Ok(E::Cond(Box::new(c), Box::new(a), Box::new(b)))
    }

    fn binop(&self) -> Option<(&'static str, u8)> {
        let p = match self.peek() {
            Tok::P(p) => *p,
            Tok::Id(w) if &**w == "instanceof" => "instanceof",
            Tok::Id(w) if &**w == "in" && !self.no_in => "in",
            _ => return None,
        };
        let prec = match p {
            "??" => 1,
            "||" => 2,
            "&&" => 3,
            "|" => 4,
            "^" => 5,
            "&" => 6,
            "==" | "!=" | "===" | "!==" => 7,
            "<" | ">" | "<=" | ">=" | "instanceof" | "in" => 8,
            "<<" | ">>" | ">>>" => 9,
            "+" | "-" => 10,
            "*" | "/" | "%" => 11,
            "**" => 12,
            _ => return None,
        };
        Some((p, prec))
    }

    fn binary(&mut self, min: u8) -> R<E> {
        let mut left = self.unary()?;
        while let Some((op, prec)) = self.binop() {
            if prec < min {
                break;
            }
            self.i += 1;
            // `**` groups from the right.
            let right = if op == "**" { self.binary(prec)? } else { self.binary(prec + 1)? };
            left = match op {
                "&&" | "||" | "??" => E::Log(op, Box::new(left), Box::new(right)),
                _ => E::Bin(op, Box::new(left), Box::new(right)),
            };
        }
        Ok(left)
    }

    fn unary(&mut self) -> R<E> {
        self.depth += 1;
        if self.depth > 300 {
            return Err("SyntaxError: too deeply nested".into());
        }
        let r = self.unary_inner();
        self.depth -= 1;
        r
    }

    fn unary_inner(&mut self) -> R<E> {
        match self.peek().clone() {
            Tok::P(p @ ("!" | "-" | "+" | "~")) => {
                self.i += 1;
                Ok(E::Un(p, Box::new(self.unary()?)))
            }
            Tok::P(p @ ("++" | "--")) => {
                self.i += 1;
                let e = self.unary()?;
                Ok(E::Upd(true, p == "++", Box::new(e)))
            }
            Tok::Id(w) if matches!(&*w, "typeof" | "void" | "delete") => {
                self.i += 1;
                let op = match &*w {
                    "typeof" => "typeof",
                    "void" => "void",
                    _ => "delete",
                };
                Ok(E::Un(op, Box::new(self.unary()?)))
            }
            _ => {
                let e = self.postfix()?;
                if let Tok::P(p @ ("++" | "--")) = self.peek().clone() {
                    if !self.nl() {
                        self.i += 1;
                        return Ok(E::Upd(false, p == "++", Box::new(e)));
                    }
                }
                Ok(e)
            }
        }
    }

    fn args(&mut self) -> R<Vec<E>> {
        let mut out = Vec::new();
        while !self.eat(")") {
            if self.eat("...") {
                out.push(E::Spread(Box::new(self.assign()?)));
            } else {
                out.push(self.assign()?);
            }
            if !self.is(")") {
                self.expect(",")?;
            }
        }
        Ok(out)
    }

    fn postfix(&mut self) -> R<E> {
        let mut e = if self.eat_word("new") {
            if self.eat(".") {
                // new.target
                self.ident()?;
                E::Undef
            } else {
                let callee = self.member_only()?;
                let args = if self.eat("(") { self.args()? } else { Vec::new() };
                E::New(Box::new(callee), args)
            }
        } else {
            self.primary()?
        };
        loop {
            if self.eat(".") {
                let k = self.ident()?;
                e = E::Mem(Box::new(e), Box::new(E::Str(k)), false);
            } else if self.eat("?.") {
                if self.eat("(") {
                    e = E::Call(Box::new(e), self.args()?, true);
                } else if self.eat("[") {
                    let k = self.expr()?;
                    self.expect("]")?;
                    e = E::Mem(Box::new(e), Box::new(k), true);
                } else {
                    let k = self.ident()?;
                    e = E::Mem(Box::new(e), Box::new(E::Str(k)), true);
                }
            } else if self.is("[") {
                self.i += 1;
                let k = self.expr()?;
                self.expect("]")?;
                e = E::Mem(Box::new(e), Box::new(k), false);
            } else if self.is("(") {
                self.i += 1;
                e = E::Call(Box::new(e), self.args()?, false);
            } else if let Tok::Tmpl(strs, srcs) = self.peek().clone() {
                // A tagged template is called with its pieces.
                self.i += 1;
                let mut args = vec![E::Arr(strs.into_iter().map(|s| Some(E::Str(s))).collect())];
                for s in srcs {
                    args.push(sub_expr(&s)?);
                }
                e = E::Call(Box::new(e), args, false);
            } else {
                return Ok(e);
            }
        }
    }

    /// The callee of `new`: a member expression without calls.
    fn member_only(&mut self) -> R<E> {
        let mut e = if self.eat_word("new") {
            let c = self.member_only()?;
            let a = if self.eat("(") { self.args()? } else { Vec::new() };
            E::New(Box::new(c), a)
        } else {
            self.primary()?
        };
        loop {
            if self.eat(".") {
                let k = self.ident()?;
                e = E::Mem(Box::new(e), Box::new(E::Str(k)), false);
            } else if self.eat("[") {
                let k = self.expr()?;
                self.expect("]")?;
                e = E::Mem(Box::new(e), Box::new(k), false);
            } else {
                return Ok(e);
            }
        }
    }

    fn primary(&mut self) -> R<E> {
        match self.next() {
            Tok::Num(n) => Ok(E::Num(n)),
            Tok::Str(s) => Ok(E::Str(s)),
            Tok::Tmpl(strs, srcs) => Ok(E::Tmpl(strs, srcs.iter().map(|s| sub_expr(s)).collect::<R<Vec<_>>>()?)),
            Tok::Re(s, f) => Ok(E::Re(s, f)),
            Tok::Id(w) => match &*w {
                "this" => Ok(E::This),
                "null" => Ok(E::Null),
                "undefined" => Ok(E::Undef),
                "true" => Ok(E::Bool(true)),
                "false" => Ok(E::Bool(false)),
                "function" => Ok(E::Fun(self.function(false)?)),
                w if RESERVED.contains(&w) && !matches!(w, "let") => Err(format!("SyntaxError: unexpected {w}")),
                _ => Ok(E::Id(w)),
            },
            Tok::P("(") => {
                let no_in = std::mem::replace(&mut self.no_in, false);
                let e = self.expr()?;
                self.no_in = no_in;
                self.expect(")")?;
                Ok(e)
            }
            Tok::P("[") => {
                let mut items = Vec::new();
                while !self.eat("]") {
                    if self.eat(",") {
                        items.push(None);
                        continue;
                    }
                    if self.eat("...") {
                        items.push(Some(E::Spread(Box::new(self.assign()?))));
                    } else {
                        items.push(Some(self.assign()?));
                    }
                    if !self.is("]") {
                        self.expect(",")?;
                    }
                }
                Ok(E::Arr(items))
            }
            Tok::P("{") => {
                let mut props = Vec::new();
                while !self.eat("}") {
                    if self.eat("...") {
                        props.push(Prop::Spread(self.assign()?));
                    } else if self.eat("[") {
                        let k = self.assign()?;
                        self.expect("]")?;
                        if self.is("(") {
                            self.i += 1;
                            let (params, rest) = self.params()?;
                            let body = self.block()?;
                            props.push(Prop::Computed(k, E::Fun(Rc::new(FnDef { name: None, params, rest, body, arrow: false }))));
                        } else {
                            self.expect(":")?;
                            props.push(Prop::Computed(k, self.assign()?));
                        }
                    } else {
                        let key: Rc<str> = match self.next() {
                            Tok::Id(s) | Tok::Str(s) => s,
                            Tok::Num(n) => crate::js::num_str(n).into(),
                            _ => return Err(format!("SyntaxError: a property name expected, found {}", self.shown())),
                        };
                        let accessor = matches!(&*key, "get" | "set") && matches!(self.peek(), Tok::Id(_) | Tok::Str(_) | Tok::Num(_));
                        if accessor {
                            let name: Rc<str> = match self.next() {
                                Tok::Id(s) | Tok::Str(s) => s,
                                Tok::Num(n) => crate::js::num_str(n).into(),
                                _ => unreachable!(),
                            };
                            self.expect("(")?;
                            let (params, rest) = self.params()?;
                            let body = self.block()?;
                            let f = Rc::new(FnDef { name: Some(name.clone()), params, rest, body, arrow: false });
                            props.push(if &*key == "get" { Prop::Get(name, f) } else { Prop::Set(name, f) });
                        } else if self.eat(":") {
                            props.push(Prop::Val(key, self.assign()?));
                        } else if self.is("(") {
                            self.i += 1;
                            let (params, rest) = self.params()?;
                            let body = self.block()?;
                            props.push(Prop::Val(key.clone(), E::Fun(Rc::new(FnDef { name: Some(key), params, rest, body, arrow: false }))));
                        } else if self.eat("=") {
                            // Only in patterns: `({ a = 1 } = o)`.
                            let d = self.assign()?;
                            props.push(Prop::Val(key.clone(), E::Asg("=", Box::new(E::Id(key)), Box::new(d))));
                        } else {
                            props.push(Prop::Val(key.clone(), E::Id(key)));
                        }
                    }
                    if !self.is("}") {
                        self.expect(",")?;
                    }
                }
                Ok(E::Obj(props))
            }
            _ => {
                self.i -= 1;
                Err(format!("SyntaxError: unexpected {}", self.shown()))
            }
        }
    }
}

fn with_default(p: Pat, d: E) -> Pat {
    let d = Some(Box::new(d));
    match p {
        Pat::Id(n, _) => Pat::Id(n, d),
        Pat::Arr(a, _) => Pat::Arr(a, d),
        Pat::Obj(o, _) => Pat::Obj(o, d),
    }
}

/// The expression of a template's `${…}`.
fn sub_expr(src: &str) -> R<E> {
    let mut p = Parser { t: Lexer::run(src)?, i: 0, depth: 0, no_in: false };
    let e = p.expr()?;
    if p.peek() != &Tok::Eof {
        return Err("SyntaxError: bad template".into());
    }
    Ok(e)
}

/// An array or object literal on the left of `=` as the pattern it stands for.
fn to_pattern(e: E) -> R<Pat> {
    Ok(match e {
        E::Id(n) => Pat::Id(n, None),
        E::Asg("=", t, d) => match to_pattern(*t)? {
            Pat::Id(n, _) => Pat::Id(n, Some(d)),
            Pat::Arr(a, _) => Pat::Arr(a, Some(d)),
            Pat::Obj(o, _) => Pat::Obj(o, Some(d)),
        },
        E::Arr(items) => Pat::Arr(items.into_iter().map(|x| x.map(to_pattern).transpose()).collect::<R<Vec<_>>>()?, None),
        E::Obj(props) => Pat::Obj(
            props
                .into_iter()
                .map(|p| match p {
                    Prop::Val(k, v) => Ok((k, to_pattern(v)?)),
                    _ => Err("SyntaxError: invalid pattern".to_string()),
                })
                .collect::<R<Vec<_>>>()?,
            None,
        ),
        _ => return Err("SyntaxError: invalid assignment target".into()),
    })
}
