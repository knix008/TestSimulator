//! Tokens → a module's declarations and procedures.

use super::ast::*;
use super::lexer::{lex, Tok, Token};
use super::SyntaxError;
use crate::run::value::Value;
use std::rc::Rc;

type Res<T> = Result<T, SyntaxError>;

struct Parser {
    toks: Vec<Token>,
    at: usize,
    /// The types of `DefInt A-Z`, by first letter; empty without such a line.
    letters: Vec<&'static str>,
}

/// Parses a module's visible code (without the hidden attributes).
pub fn parse_module(source: &str) -> Res<ModuleAst> {
    let toks = lex(source)?;
    let mut p = Parser { toks, at: 0, letters: Vec::new() };
    p.module()
}

/// Parses one expression (the Immediate box).
pub fn parse_expression(source: &str) -> Res<Expr> {
    let mut p = Parser { toks: lex(source)?, at: 0, letters: Vec::new() };
    let e = p.expr()?;
    p.end_of_statement()?;
    Ok(e)
}

const NOT_NAMES: [&str; 40] = [
    "and", "or", "not", "xor", "eqv", "imp", "mod", "is", "like", "then", "else", "elseif", "end", "if", "to", "step", "next", "loop", "wend", "until", "while", "case", "select", "sub", "function", "for", "do", "dim", "redim", "set", "let", "call", "goto", "exit", "const", "as", "byval", "byref", "in", "with",
];

impl Parser {
    fn peek(&self) -> &Tok {
        &self.toks[self.at.min(self.toks.len() - 1)].tok
    }
    fn peek_at(&self, n: usize) -> &Tok {
        &self.toks[(self.at + n).min(self.toks.len() - 1)].tok
    }
    fn line(&self) -> u32 {
        self.toks[self.at.min(self.toks.len() - 1)].line
    }
    fn space(&self) -> bool {
        self.toks[self.at.min(self.toks.len() - 1)].space
    }
    fn next(&mut self) -> Tok {
        let t = self.peek().clone();
        if self.at < self.toks.len() {
            self.at += 1;
        }
        t
    }
    fn finished(&self) -> bool {
        self.at >= self.toks.len()
    }
    fn err<T>(&self, message: &str) -> Res<T> {
        Err(SyntaxError::new(self.line(), message))
    }

    /// The word here, lower case.
    fn word(&self) -> Option<String> {
        self.word_at(0)
    }
    fn word_at(&self, n: usize) -> Option<String> {
        match self.peek_at(n) {
            Tok::Word(w, _) => Some(w.to_lowercase()),
            _ => None,
        }
    }
    fn is_word(&self, w: &str) -> bool {
        matches!(self.peek(), Tok::Word(x, _) if x.eq_ignore_ascii_case(w))
    }
    fn is_word_at(&self, n: usize, w: &str) -> bool {
        matches!(self.peek_at(n), Tok::Word(x, _) if x.eq_ignore_ascii_case(w))
    }
    fn eat_word(&mut self, w: &str) -> bool {
        let yes = self.is_word(w);
        if yes {
            self.at += 1;
        }
        yes
    }
    fn need_word(&mut self, w: &str) -> Res<()> {
        if self.eat_word(w) {
            Ok(())
        } else {
            self.err(&format!("expected {w}"))
        }
    }
    fn is_op(&self, o: &str) -> bool {
        matches!(self.peek(), Tok::Op(x) if *x == o)
    }
    fn eat_op(&mut self, o: &str) -> bool {
        let yes = self.is_op(o);
        if yes {
            self.at += 1;
        }
        yes
    }
    fn need_op(&mut self, o: &str) -> Res<()> {
        if self.eat_op(o) {
            Ok(())
        } else {
            self.err(&format!("expected {o}"))
        }
    }
    fn name(&mut self) -> Res<(String, Option<char>)> {
        match self.next() {
            Tok::Word(w, s) => Ok((w, s)),
            Tok::Bracket(w) => Ok((w, None)),
            _ => {
                self.at -= 1;
                self.err("expected a name")
            }
        }
    }

    fn at_end(&self) -> bool {
        self.finished() || matches!(self.peek(), Tok::Eol | Tok::Op(":")) || self.is_word("else") && !self.finished()
    }
    /// The text or the procedure ends here, so an open block was never closed.
    fn unclosed(&self) -> bool {
        self.finished() || self.is_word("end") && matches!(self.word_at(1).as_deref(), Some("sub" | "function" | "property"))
    }
    fn end_of_statement(&mut self) -> Res<()> {
        if self.finished() {
            return Ok(());
        }
        match self.peek() {
            Tok::Eol | Tok::Op(":") => {
                self.at += 1;
                Ok(())
            }
            _ => self.err("expected the end of the statement"),
        }
    }
    fn skip_blank(&mut self) {
        while !self.finished() && matches!(self.peek(), Tok::Eol | Tok::Op(":")) {
            self.at += 1;
        }
    }

    // ───────────────────────── declarations

    fn module(&mut self) -> Res<ModuleAst> {
        let mut m = ModuleAst::default();
        loop {
            self.skip_blank();
            if self.finished() {
                return Ok(m);
            }
            let w = self.word().unwrap_or_default();
            match w.as_str() {
                "option" => {
                    self.at += 1;
                    match self.word().unwrap_or_default().as_str() {
                        "explicit" => m.explicit = true,
                        "base" => {
                            self.at += 1;
                            m.base1 = matches!(self.peek(), Tok::Int(1, _));
                        }
                        "compare" => {
                            self.at += 1;
                            m.compare_text = self.is_word("text") || self.is_word("database");
                        }
                        "private" => {
                            self.at += 1;
                            m.private_module = true;
                        }
                        _ => return self.err("unknown Option"),
                    }
                    self.at += 1;
                    self.end_of_statement()?;
                }
                w if w.starts_with("def") && def_type(w).is_some() => {
                    let ty = def_type(w).unwrap_or("");
                    self.at += 1;
                    self.letter_types(ty)?;
                    m.letters.clone_from(&self.letters);
                }
                "attribute" => self.skip_line(),
                "implements" => {
                    self.at += 1;
                    let n = self.type_path()?;
                    m.implements.push(n);
                    self.end_of_statement()?;
                }
                _ => self.declaration(&mut m)?,
            }
        }
    }

    fn skip_line(&mut self) {
        while !self.finished() && !matches!(self.peek(), Tok::Eol) {
            self.at += 1;
        }
    }

    fn declaration(&mut self, m: &mut ModuleAst) -> Res<()> {
        let line = self.line();
        let mut private = false;
        let mut public = false;
        let mut is_static = false;
        let mut dim = false;
        loop {
            match self.word().unwrap_or_default().as_str() {
                "private" => private = true,
                "public" | "global" => public = true,
                "friend" => {}
                "static" => is_static = true,
                "dim" => dim = true,
                _ => break,
            }
            self.at += 1;
        }
        match self.word().unwrap_or_default().as_str() {
            "sub" | "function" | "property" => {
                let p = self.procedure(private, is_static)?;
                m.procs.push(p);
                return Ok(());
            }
            "declare" => {
                self.at += 1;
                self.eat_word("ptrsafe");
                self.at += 1;
                let name = self.name()?.0;
                let mut lib = String::new();
                if self.eat_word("lib") {
                    if let Tok::Str(s) = self.next() {
                        lib = s;
                    }
                }
                let mut alias = String::new();
                if self.eat_word("alias") {
                    if let Tok::Str(s) = self.next() {
                        alias = s;
                    }
                }
                m.natives.push(NativeDecl { name, lib, alias });
                self.skip_line();
                return Ok(());
            }
            "event" => {
                self.at += 1;
                let name = self.name()?.0;
                if self.is_op("(") {
                    self.params()?;
                }
                m.events.push(name);
                return self.end_of_statement();
            }
            "type" => {
                self.at += 1;
                let name = self.name()?.0;
                self.end_of_statement()?;
                let mut fields = Vec::new();
                loop {
                    self.skip_blank();
                    if self.is_word("end") && self.is_word_at(1, "type") {
                        self.at += 2;
                        break;
                    }
                    if self.finished() {
                        return self.err("Type without End Type");
                    }
                    fields.extend(self.var_list(false)?);
                    self.end_of_statement()?;
                }
                m.types.push((name, fields, !private));
                return self.end_of_statement();
            }
            "enum" => {
                self.at += 1;
                let name = self.name()?.0;
                self.end_of_statement()?;
                let mut items = Vec::new();
                loop {
                    self.skip_blank();
                    if self.is_word("end") && self.is_word_at(1, "enum") {
                        self.at += 2;
                        break;
                    }
                    if self.finished() {
                        return self.err("Enum without End Enum");
                    }
                    let n = self.name()?.0;
                    let v = if self.eat_op("=") { Some(self.expr()?) } else { None };
                    items.push((n, v));
                    self.end_of_statement()?;
                }
                m.enums.push((name, items, !private, line));
                return self.end_of_statement();
            }
            "const" => {
                self.at += 1;
                for (n, t, e) in self.const_list()? {
                    m.consts.push((n, t, e, public, line));
                }
                return self.end_of_statement();
            }
            _ => {}
        }
        if !(private || public || dim || is_static) {
            return self.err("a statement outside a procedure");
        }
        let with_events = self.is_word("withevents");
        for v in self.var_list(with_events)? {
            m.vars.push((v, public));
        }
        self.end_of_statement()
    }

    fn const_list(&mut self) -> Res<Vec<(String, TypeName, Expr)>> {
        let mut out = Vec::new();
        loop {
            let (n, s) = self.name()?;
            let mut ty = suffix_type(s);
            if self.eat_word("as") {
                ty = self.type_name()?;
            }
            self.need_op("=")?;
            out.push((n, ty, self.expr()?));
            if !self.eat_op(",") {
                return Ok(out);
            }
        }
    }

    fn var_list(&mut self, _events: bool) -> Res<Vec<VarDecl>> {
        let mut out = Vec::new();
        loop {
            let with_events = self.eat_word("withevents");
            let line = self.line();
            let (name, s) = self.name()?;
            let mut ty = self.plain_type(&name, s);
            let dims = if self.eat_op("(") { Some(self.bounds()?) } else { None };
            if self.eat_word("as") {
                ty = self.type_name()?;
            }
            out.push(VarDecl { name, ty, dims, with_events, line });
            if !self.eat_op(",") {
                return Ok(out);
            }
        }
    }

    /// The bounds up to the closing parenthesis (the opening one is read).
    fn bounds(&mut self) -> Res<Vec<(Option<Expr>, Expr)>> {
        let mut out = Vec::new();
        if self.eat_op(")") {
            return Ok(out);
        }
        loop {
            let a = self.expr()?;
            if self.eat_word("to") {
                let b = self.expr()?;
                out.push((Some(a), b));
            } else {
                out.push((None, a));
            }
            if !self.eat_op(",") {
                break;
            }
        }
        self.need_op(")")?;
        Ok(out)
    }

    /// `Library.Name` → `name`.
    fn type_path(&mut self) -> Res<String> {
        let mut n = self.name()?.0;
        while self.eat_op(".") {
            n = self.name()?.0;
        }
        Ok(n.to_lowercase())
    }

    fn type_name(&mut self) -> Res<TypeName> {
        let new = self.eat_word("new");
        let name = self.type_path()?;
        let mut t = TypeName { name, fixed: None, new };
        if t.name == "variant" || t.name == "any" {
            t.name.clear();
        }
        if t.name == "string" && self.eat_op("*") {
            t.fixed = Some(Box::new(FixedLen(self.primary()?)));
        }
        Ok(t)
    }

    /// The letters of a `DefInt A-C, X` line.
    fn letter_types(&mut self, ty: &'static str) -> Res<()> {
        self.letters.resize(26, "");
        loop {
            let a = self.letter()?;
            let b = if self.eat_op("-") { self.letter()? } else { a };
            for l in self.letters.iter_mut().take(b + 1).skip(a) {
                *l = ty;
            }
            if !self.eat_op(",") {
                return self.end_of_statement();
            }
        }
    }
    fn letter(&mut self) -> Res<usize> {
        match self.word().map(String::into_bytes).as_deref() {
            Some([c @ b'a'..=b'z']) => {
                self.at += 1;
                Ok((c - b'a') as usize)
            }
            _ => self.err("expected a name"),
        }
    }
    /// The type of a name declared without `As`.
    fn plain_type(&self, name: &str, suffix: Option<char>) -> TypeName {
        match letter_type(&self.letters, name) {
            t if suffix.is_none() && !t.is_empty() => TypeName { name: t.into(), fixed: None, new: false },
            _ => suffix_type(suffix),
        }
    }

    fn params(&mut self) -> Res<Vec<Param>> {
        self.need_op("(")?;
        let mut out = Vec::new();
        if self.eat_op(")") {
            return Ok(out);
        }
        loop {
            let mut p = Param { name: String::new(), ty: TypeName::variant(), by_val: false, optional: false, default: None, param_array: false, is_array: false };
            loop {
                if self.eat_word("optional") {
                    p.optional = true;
                } else if self.eat_word("byval") {
                    p.by_val = true;
                } else if self.eat_word("byref") {
                    p.by_val = false;
                } else if self.eat_word("paramarray") {
                    p.param_array = true;
                } else {
                    break;
                }
            }
            let (n, s) = self.name()?;
            p.ty = self.plain_type(&n, s);
            p.name = n;
            if self.eat_op("(") {
                self.need_op(")")?;
                p.is_array = !p.param_array;
            }
            if self.eat_word("as") {
                p.ty = self.type_name()?;
            }
            if self.eat_op("=") {
                p.default = Some(self.expr()?);
            }
            out.push(p);
            if !self.eat_op(",") {
                break;
            }
        }
        self.need_op(")")?;
        Ok(out)
    }

    fn procedure(&mut self, private: bool, is_static: bool) -> Res<ProcDecl> {
        let line = self.line();
        let what = self.word().unwrap_or_default();
        self.at += 1;
        let kind = match what.as_str() {
            "sub" => ProcKind::Sub,
            "function" => ProcKind::Function,
            _ => {
                let k = self.word().unwrap_or_default();
                self.at += 1;
                match k.as_str() {
                    "get" => ProcKind::Get,
                    "let" => ProcKind::Let,
                    "set" => ProcKind::Set,
                    _ => return self.err("expected Get, Let or Set"),
                }
            }
        };
        let (name, suffix) = self.name()?;
        let params = if self.is_op("(") { self.params()? } else { Vec::new() };
        let mut ret = self.plain_type(&name, suffix);
        let mut ret_array = false;
        if self.eat_word("as") {
            ret = self.type_name()?;
            if self.eat_op("(") {
                self.need_op(")")?;
                ret_array = true;
            }
        }
        let is_static = is_static || self.eat_word("static");
        self.end_of_statement()?;
        let body = self.block(&|p| p.is_word("end") && p.word_at(1).as_deref() == Some(what.as_str()))?;
        if self.finished() {
            return Err(SyntaxError::new(line, &format!("{what} without End {what}")));
        }
        let end_line = self.line();
        self.at += 2;
        self.end_of_statement()?;
        Ok(ProcDecl { name, kind, params, ret, ret_array, private, is_static, body, line, end_line })
    }

    // ───────────────────────── statements

    /// Statements up to where `stop` holds (not read) or the end of the text.
    fn block(&mut self, stop: &dyn Fn(&Parser) -> bool) -> Res<Vec<Stmt>> {
        let mut out = Vec::new();
        loop {
            self.skip_blank();
            if self.unclosed() || stop(self) {
                return Ok(out);
            }
            // A line number is a label.
            if let Tok::Int(n, None) = self.peek() {
                if self.at == 0 || matches!(self.toks[self.at - 1].tok, Tok::Eol) {
                    let n = *n;
                    out.push(Stmt { line: self.line(), kind: StmtKind::Label(n.to_string()) });
                    self.at += 1;
                    self.eat_op(":");
                    continue;
                }
            }
            if let (Tok::Word(w, None), Tok::Op(":")) = (self.peek(), self.peek_at(1)) {
                let first = self.at == 0 || matches!(self.toks[self.at - 1].tok, Tok::Eol);
                let lower = w.to_lowercase();
                if first && !matches!(lower.as_str(), "else" | "loop" | "wend" | "next" | "do" | "return" | "stop" | "end" | "beep" | "doevents" | "resume" | "close" | "randomize" | "reset") && !NOT_NAMES.contains(&lower.as_str()) {
                    out.push(Stmt { line: self.line(), kind: StmtKind::Label(lower) });
                    self.at += 2;
                    continue;
                }
            }
            let line = self.line();
            let kind = self.statement()?;
            out.push(Stmt { line, kind });
            if !self.finished() && !stop(self) {
                self.end_of_statement()?;
            }
        }
    }

    /// The statements after Then or Else on one line.
    fn inline_block(&mut self) -> Res<Vec<Stmt>> {
        let mut out = Vec::new();
        loop {
            while self.eat_op(":") {}
            if matches!(self.peek(), Tok::Eol) || self.finished() || self.is_word("else") || self.is_word("elseif") {
                return Ok(out);
            }
            // `If x Then 100`
            if let Tok::Int(n, None) = self.peek() {
                let n = *n;
                out.push(Stmt { line: self.line(), kind: StmtKind::Goto(n.to_string()) });
                self.at += 1;
                continue;
            }
            let line = self.line();
            let kind = self.statement()?;
            out.push(Stmt { line, kind });
            if !(matches!(self.peek(), Tok::Eol | Tok::Op(":")) || self.is_word("else")) && !self.finished() {
                return self.err("expected the end of the statement");
            }
        }
    }

    fn label(&mut self) -> Res<String> {
        match self.next() {
            Tok::Word(w, _) => Ok(w.to_lowercase()),
            Tok::Int(n, _) => Ok(n.to_string()),
            _ => {
                self.at -= 1;
                self.err("expected a label")
            }
        }
    }

    fn statement(&mut self) -> Res<StmtKind> {
        let Some(w) = self.word() else {
            return match self.peek() {
                Tok::Op("." | "!") | Tok::Bracket(_) => self.call_or_assign(),
                Tok::Op("?") => {
                    self.at += 1;
                    Ok(StmtKind::Print(self.print_items()?))
                }
                _ => self.err("a statement is expected"),
            };
        };
        // A word used as a name: `name = 1`, `Open.x`.
        let next_is_assign = matches!(self.peek_at(1), Tok::Op("=" | "."));
        let here = self.at;
        if !next_is_assign {
            self.at += 1;
            if let Some(kind) = self.keyword_statement(&w)? {
                return Ok(kind);
            }
            self.at = here;
        } else if matches!(w.as_str(), "end" | "if" | "for" | "do" | "while" | "select" | "with" | "sub" | "function") && !matches!(self.peek_at(1), Tok::Op("=")) {
            // `With .Font` has its space: the dot belongs to the expression.
            if w == "with" || w == "if" || w == "while" || w == "select" || w == "for" {
                self.at += 1;
                if let Some(kind) = self.keyword_statement(&w)? {
                    return Ok(kind);
                }
                self.at = here;
            }
        } else if matches!(w.as_str(), "set" | "let" | "call" | "erase" | "redim") && self.toks[self.at + 1].space {
            self.at += 1;
            if let Some(kind) = self.keyword_statement(&w)? {
                return Ok(kind);
            }
            self.at = here;
        }
        self.call_or_assign()
    }

    fn keyword_statement(&mut self, w: &str) -> Res<Option<StmtKind>> {
        let line = self.line();
        Ok(Some(match w {
            "dim" => StmtKind::Dim(self.var_list(false)?, false),
            "static" => StmtKind::Dim(self.var_list(false)?, true),
            "const" => StmtKind::Const(self.const_list()?),
            "redim" => {
                let keep = self.eat_word("preserve");
                let mut list = Vec::new();
                loop {
                    let target = self.redim_target()?;
                    self.need_op("(")?;
                    let dims = self.bounds()?;
                    let ty = if self.eat_word("as") { self.type_name()? } else { TypeName { name: "?".into(), fixed: None, new: false } };
                    list.push((target, dims, ty));
                    if !self.eat_op(",") {
                        break;
                    }
                }
                StmtKind::ReDim(keep, list)
            }
            "erase" => {
                let mut list = vec![self.expr()?];
                while self.eat_op(",") {
                    list.push(self.expr()?);
                }
                StmtKind::Erase(list)
            }
            "set" => {
                let target = self.postfix(false)?;
                self.need_op("=")?;
                StmtKind::Set(target, self.expr()?)
            }
            "let" => {
                let target = self.postfix(false)?;
                self.need_op("=")?;
                StmtKind::Let(target, self.expr()?)
            }
            "call" => StmtKind::Call(self.postfix(false)?),
            "if" => self.if_statement()?,
            "select" => self.select_statement()?,
            "for" => self.for_statement()?,
            "do" => {
                let top = self.loop_condition()?;
                self.end_of_statement()?;
                let body = self.block(&|p| p.is_word("loop"))?;
                let loop_line = self.line();
                if self.unclosed() {
                    return Err(SyntaxError::new(line, "Do without Loop"));
                }
                self.need_word("loop")?;
                let bottom = self.loop_condition()?;
                StmtKind::Do { top, bottom, body, loop_line }
            }
            "while" => {
                let cond = self.expr()?;
                self.end_of_statement()?;
                let body = self.block(&|p| p.is_word("wend"))?;
                let loop_line = self.line();
                if self.unclosed() {
                    return Err(SyntaxError::new(line, "While without Wend"));
                }
                self.need_word("wend")?;
                StmtKind::Do { top: Some((false, cond)), bottom: None, body, loop_line }
            }
            "with" => {
                let target = self.expr()?;
                self.end_of_statement()?;
                let body = self.block(&|p| p.is_word("end") && p.is_word_at(1, "with"))?;
                if self.unclosed() {
                    return self.err("With without End With");
                }
                let end = self.line();
                self.at += 2;
                StmtKind::With(target, body, end)
            }
            "goto" => StmtKind::Goto(self.label()?),
            "gosub" => StmtKind::GoSub(self.label()?),
            "return" => StmtKind::Return,
            "exit" => {
                let what = self.word().unwrap_or_default();
                self.at += 1;
                StmtKind::Exit(match what.as_str() {
                    "sub" | "function" | "property" => "proc",
                    "for" => "for",
                    "do" => "do",
                    _ => return self.err("expected Sub, Function, Property, For or Do"),
                })
            }
            "on" => {
                if self.eat_word("error") {
                    if self.eat_word("resume") {
                        self.need_word("next")?;
                        StmtKind::OnError(OnErrorKind::ResumeNext)
                    } else {
                        self.need_word("goto")?;
                        if self.eat_op("-") {
                            self.at += 1;
                            StmtKind::OnError(OnErrorKind::Clear)
                        } else {
                            let l = self.label()?;
                            StmtKind::OnError(if l == "0" { OnErrorKind::Off } else { OnErrorKind::Goto(l) })
                        }
                    }
                } else {
                    let e = self.expr()?;
                    let sub = self.eat_word("gosub");
                    if !sub {
                        self.need_word("goto")?;
                    }
                    let mut labels = vec![self.label()?];
                    while self.eat_op(",") {
                        labels.push(self.label()?);
                    }
                    StmtKind::OnGoto(e, labels, sub)
                }
            }
            "resume" => {
                if self.at_end() {
                    StmtKind::Resume(None)
                } else {
                    let l = self.label()?;
                    StmtKind::Resume(if l == "0" { None } else { Some(l) })
                }
            }
            "end" if self.at_end() => StmtKind::End,
            "stop" if self.at_end() => StmtKind::Stop,
            "error" if !self.at_end() && !self.is_op("(") => StmtKind::Error(self.expr()?),
            "raiseevent" => {
                let n = self.name()?.0;
                let args = if self.eat_op("(") { self.args_until_paren()? } else { Vec::new() };
                StmtKind::RaiseEvent(n.to_lowercase(), args)
            }
            "mid" | "midb" if self.is_op("(") => {
                // The statement form: Mid(x, 1, 2) = y.
                let here = self.at;
                self.at += 1;
                let args = self.args_until_paren()?;
                if !self.is_op("=") || !(2..=3).contains(&args.len()) {
                    self.at = here;
                    return Ok(None);
                }
                self.at += 1;
                let value = self.expr()?;
                let mut it = args.into_iter().map(|a| a.value);
                let (Some(Some(target)), Some(Some(start))) = (it.next(), it.next()) else { return self.err("Mid needs a text and a position") };
                StmtKind::MidSet(target, start, it.next().flatten(), value)
            }
            "lset" | "rset" => {
                let target = self.postfix(false)?;
                self.need_op("=")?;
                StmtKind::Align(w == "lset", target, self.expr()?)
            }
            "open" if !self.at_end() => {
                let path = self.expr()?;
                let mut mode = "random".to_string();
                if self.eat_word("for") {
                    mode = self.word().unwrap_or_default();
                    self.at += 1;
                }
                if self.eat_word("access") && self.eat_word("read") && !self.is_word("write") && matches!(mode.as_str(), "binary" | "random") {
                    mode.push_str(" read");
                }
                // (How others may use the file: it is read when it is opened and written when it is closed.)
                while !self.is_word("as") && !self.at_end() {
                    self.at += 1;
                }
                self.need_word("as")?;
                self.eat_op("#");
                let file = self.expr()?;
                let len = if self.eat_word("len") {
                    self.need_op("=")?;
                    Some(self.expr()?)
                } else {
                    None
                };
                StmtKind::Open { path, mode, file, len }
            }
            "close" if !self.is_op("(") => {
                let mut list = Vec::new();
                while !self.at_end() {
                    self.eat_op("#");
                    list.push(self.expr()?);
                    if !self.eat_op(",") {
                        break;
                    }
                }
                StmtKind::Close(list)
            }
            "reset" if self.at_end() => StmtKind::Close(Vec::new()),
            "print" | "write" if self.is_op("#") => {
                self.at += 1;
                let file = self.expr()?;
                let items = if self.eat_op(",") { self.print_items()? } else { Vec::new() };
                StmtKind::FilePrint { file, items, write: w == "write" }
            }
            "line" if self.is_word("input") => {
                self.at += 1;
                self.eat_op("#");
                let file = self.expr()?;
                self.need_op(",")?;
                StmtKind::LineInput(file, self.postfix(false)?)
            }
            "input" if self.is_op("#") => {
                self.at += 1;
                let file = self.expr()?;
                let mut list = Vec::new();
                while self.eat_op(",") {
                    list.push(self.postfix(false)?);
                }
                StmtKind::Input(file, list)
            }
            "mkdir" | "filecopy" | "kill" | "rmdir" | "chdir" | "chdrive" | "setattr" | "sendkeys" | "savesetting" | "deletesetting" | "appactivate" if !self.at_end() && !self.is_op("(") && !self.is_op(".") && !self.is_op("=") => {
                let list = self.arg_list(&|p| p.at_end())?;
                StmtKind::Call(Expr::Index(Box::new(Expr::Name(w.to_string(), None)), list))
            }
            "load" if !self.at_end() && !self.is_op("(") && !self.is_op(".") => {
                // Load UserForm1: made ready without being shown.
                let form = self.expr()?;
                StmtKind::Call(Expr::Index(Box::new(Expr::Name("load".into(), None)), vec![Arg { name: None, value: Some(form) }]))
            }
            "name" if !self.at_end() && !self.is_op("(") && !self.is_op(".") && !self.is_op("=") => {
                let from = self.expr()?;
                self.need_word("as")?;
                let to = self.expr()?;
                let list = [from, to].map(|e| Arg { name: None, value: Some(e) }).into();
                StmtKind::Call(Expr::Index(Box::new(Expr::Name("\u{1}name".into(), None)), list))
            }
            "seek" | "lock" | "unlock" | "get" | "put" if !self.at_end() && !self.is_op("(") && !self.is_op(".") && !self.is_op("=") => {
                let here = self.at;
                self.eat_op("#");
                let file = self.expr()?;
                if w.ends_with("lock") {
                    // Nobody else writes here: the file is checked to be open, no more.
                    self.skip_rest();
                    return Ok(Some(StmtKind::Call(Expr::Index(Box::new(Expr::Name("\u{1}lock".into(), None)), vec![Arg { name: None, value: Some(file) }]))));
                }
                if !self.eat_op(",") {
                    // A procedure with such a name.
                    self.at = here;
                    return Ok(None);
                }
                if w == "seek" {
                    let list = vec![Arg { name: None, value: Some(file) }, Arg { name: None, value: Some(self.expr()?) }];
                    return Ok(Some(StmtKind::Call(Expr::Index(Box::new(Expr::Name("\u{1}seek".into(), None)), list))));
                }
                let at = if self.is_op(",") { None } else { Some(self.expr()?) };
                self.need_op(",")?;
                StmtKind::FileBytes { put: w == "put", file, at, var: self.expr()? }
            }
            _ => return Ok(None),
        }))
    }

    fn skip_rest(&mut self) {
        while !self.at_end() {
            self.at += 1;
        }
    }

    /// The array of a ReDim: everything before its last parenthesis group.
    fn redim_target(&mut self) -> Res<Expr> {
        let mut e = self.primary_name()?;
        loop {
            if self.is_op(".") {
                self.at += 1;
                let n = self.name()?.0;
                e = Expr::Member(Some(Box::new(e)), n);
                continue;
            }
            if self.is_op("(") {
                // Is this the last group?
                let here = self.at;
                self.at += 1;
                let args = self.args_until_paren();
                if args.is_ok() && (self.is_op(".") || self.is_op("(")) {
                    e = Expr::Index(Box::new(e), args?);
                    continue;
                }
                self.at = here;
            }
            return Ok(e);
        }
    }

    fn loop_condition(&mut self) -> Res<Option<(bool, Expr)>> {
        if self.eat_word("while") {
            return Ok(Some((false, self.expr()?)));
        }
        if self.eat_word("until") {
            return Ok(Some((true, self.expr()?)));
        }
        Ok(None)
    }

    fn if_statement(&mut self) -> Res<StmtKind> {
        let line = self.line();
        let cond = self.expr()?;
        if self.is_word("goto") {
            self.at += 1;
            let l = self.label()?;
            return Ok(StmtKind::If(vec![(cond, vec![Stmt { line, kind: StmtKind::Goto(l) }], line)], None));
        }
        self.need_word("then")?;
        if !matches!(self.peek(), Tok::Eol) && !self.finished() {
            // One line: Then … Else …
            let then = self.inline_block()?;
            let other = if self.eat_word("else") { Some(self.inline_block()?) } else { None };
            return Ok(StmtKind::If(vec![(cond, then, line)], other));
        }
        let stop = |p: &Parser| p.is_word("elseif") || p.is_word("else") || p.is_word("end") && p.is_word_at(1, "if") || p.is_word("endif");
        let mut arms = vec![(cond, self.block(&stop)?, line)];
        let mut other = None;
        loop {
            if self.unclosed() {
                return Err(SyntaxError::new(line, "If without End If"));
            }
            let here = self.line();
            if self.eat_word("elseif") {
                let c = self.expr()?;
                self.need_word("then")?;
                arms.push((c, self.block(&stop)?, here));
            } else if self.eat_word("else") {
                if self.eat_word("if") {
                    let c = self.expr()?;
                    self.need_word("then")?;
                    arms.push((c, self.block(&stop)?, here));
                    continue;
                }
                other = Some(self.block(&stop)?);
            } else if self.eat_word("endif") {
                break;
            } else {
                self.at += 2;
                break;
            }
        }
        Ok(StmtKind::If(arms, other))
    }

    fn select_statement(&mut self) -> Res<StmtKind> {
        let line = self.line();
        self.need_word("case")?;
        let subject = self.expr()?;
        self.end_of_statement()?;
        self.skip_blank();
        let stop = |p: &Parser| p.is_word("case") || p.is_word("end") && p.is_word_at(1, "select");
        let mut arms = Vec::new();
        let mut other = None;
        loop {
            self.skip_blank();
            if self.unclosed() {
                return Err(SyntaxError::new(line, "Select without End Select"));
            }
            if self.is_word("end") {
                self.at += 2;
                break;
            }
            let here = self.line();
            self.need_word("case")?;
            if self.eat_word("else") {
                other = Some(self.block(&stop)?);
                continue;
            }
            let mut items = Vec::new();
            loop {
                let is = self.eat_word("is");
                let cmp = match self.peek() {
                    Tok::Op(o) => comparison(o),
                    _ => None,
                };
                if let Some(op) = cmp {
                    self.at += 1;
                    items.push(CaseItem::Is(op, self.expr()?));
                } else if is {
                    return self.err("expected a comparison");
                } else {
                    let a = self.expr()?;
                    if self.eat_word("to") {
                        items.push(CaseItem::Range(a, self.expr()?));
                    } else {
                        items.push(CaseItem::Value(a));
                    }
                }
                if !self.eat_op(",") {
                    break;
                }
            }
            arms.push((items, self.block(&stop)?, here));
        }
        Ok(StmtKind::Select(subject, arms, other))
    }

    fn for_statement(&mut self) -> Res<StmtKind> {
        let line = self.line();
        let stop = |p: &Parser| p.is_word("next");
        if self.eat_word("each") {
            let var = self.postfix(false)?;
            self.need_word("in")?;
            let list = self.expr()?;
            self.end_of_statement()?;
            let body = self.block(&stop)?;
            let next_line = self.line();
            self.close_for(line)?;
            return Ok(StmtKind::ForEach { var, list, body, next_line });
        }
        let var = self.postfix(false)?;
        self.need_op("=")?;
        let from = self.expr()?;
        self.need_word("to")?;
        let to = self.expr()?;
        let step = if self.eat_word("step") { Some(self.expr()?) } else { None };
        self.end_of_statement()?;
        let body = self.block(&stop)?;
        let next_line = self.line();
        self.close_for(line)?;
        Ok(StmtKind::For { var, from, to, step, body, next_line })
    }

    /// `Next`, `Next i`, or one of the names of `Next j, i` (the outer loops take the rest).
    fn close_for(&mut self, line: u32) -> Res<()> {
        if self.unclosed() {
            return Err(SyntaxError::new(line, "For without Next"));
        }
        self.at += 1;
        if self.at_end() {
            return Ok(());
        }
        self.postfix(false)?;
        if self.is_op(",") {
            // The next loop out reads this as its own `Next`.
            let t = Token { tok: Tok::Word("Next".into(), None), line: self.line(), space: true };
            self.toks[self.at] = t;
        }
        Ok(())
    }

    fn print_items(&mut self) -> Res<Vec<(Option<Expr>, char)>> {
        let mut out = Vec::new();
        while !self.at_end() {
            if self.eat_op(";") {
                out.push((None, ';'));
                continue;
            }
            if self.eat_op(",") {
                out.push((None, ','));
                continue;
            }
            let e = self.expr()?;
            let sep = if self.eat_op(";") {
                ';'
            } else if self.eat_op(",") {
                ','
            } else {
                // Items side by side are joined.
                if self.at_end() { '\n' } else { ';' }
            };
            out.push((Some(e), sep));
        }
        Ok(out)
    }

    fn call_or_assign(&mut self) -> Res<StmtKind> {
        if self.is_word("debug") && matches!(self.peek_at(1), Tok::Op(".")) {
            let member = self.word_at(2).unwrap_or_default();
            self.at += 3;
            return match member.as_str() {
                "print" => Ok(StmtKind::Print(self.print_items()?)),
                "assert" => {
                    self.expr()?;
                    // Only the development environment stops there.
                    Ok(StmtKind::Print(vec![(None, '\0')]))
                }
                _ => self.err("Debug has Print and Assert"),
            };
        }
        let here = self.at;
        let target = self.postfix(true)?;
        if self.is_op(".") {
            // `Show .Name`: the point after a space belongs to the With block.
            let args = self.arg_list(&|p| p.at_end())?;
            return Ok(StmtKind::Call(Expr::Index(Box::new(target), args)));
        }
        self.at = here;
        let e = self.postfix(false)?;
        if self.eat_op("=") {
            return Ok(StmtKind::Let(e, self.expr()?));
        }
        if self.at_end() {
            return Ok(StmtKind::Call(statement_call(e)));
        }
        // Arguments without parentheses: what stands before the first space is the procedure.
        self.at = here;
        let target = self.postfix(true)?;
        let args = self.arg_list(&|p| p.at_end())?;
        Ok(StmtKind::Call(Expr::Index(Box::new(target), args)))
    }

    // ───────────────────────── expressions

    fn args_until_paren(&mut self) -> Res<Vec<Arg>> {
        let args = self.arg_list(&|p| p.is_op(")"))?;
        self.need_op(")")?;
        Ok(args)
    }

    fn arg_list(&mut self, stop: &dyn Fn(&Parser) -> bool) -> Res<Vec<Arg>> {
        let mut out = Vec::new();
        if stop(self) {
            return Ok(out);
        }
        loop {
            if self.is_op(",") {
                out.push(Arg { name: None, value: None });
                self.at += 1;
                if stop(self) {
                    out.push(Arg { name: None, value: None });
                    return Ok(out);
                }
                continue;
            }
            let name = match (self.peek(), self.peek_at(1)) {
                (Tok::Word(w, _), Tok::Op(":=")) => Some(w.to_lowercase()),
                _ => None,
            };
            if name.is_some() {
                self.at += 2;
            }
            if self.is_word("byval") {
                self.at += 1;
            }
            let value = self.expr()?;
            out.push(Arg { name, value: Some(value) });
            if stop(self) {
                return Ok(out);
            }
            self.need_op(",")?;
            if stop(self) {
                out.push(Arg { name: None, value: None });
                return Ok(out);
            }
        }
    }

    pub fn expr(&mut self) -> Res<Expr> {
        self.binary(0)
    }

    fn binary(&mut self, level: usize) -> Res<Expr> {
        // Weakest first: Imp, Eqv, Xor, Or, And, Not, comparisons, &, + -, Mod, \, * /, unary -, ^.
        if level == 5 {
            if self.eat_word("not") {
                return Ok(Expr::Un(UnOp::Not, Box::new(self.binary(5)?)));
            }
            return self.binary(6);
        }
        if level == 12 {
            if self.eat_op("-") {
                return Ok(Expr::Un(UnOp::Neg, Box::new(self.binary(12)?)));
            }
            if self.eat_op("+") {
                return Ok(Expr::Un(UnOp::Plus, Box::new(self.binary(12)?)));
            }
            return self.binary(13);
        }
        if level == 13 {
            let mut left = self.postfix(false)?;
            while self.eat_op("^") {
                // 2 ^ -1: the sign belongs to the exponent.
                let right = if self.eat_op("-") { Expr::Un(UnOp::Neg, Box::new(self.postfix(false)?)) } else { self.postfix(false)? };
                left = Expr::Bin(BinOp::Pow, Box::new(left), Box::new(right));
            }
            return Ok(left);
        }
        let mut left = self.binary(level + 1)?;
        loop {
            let op = match (level, self.peek()) {
                (0, Tok::Word(w, _)) if w.eq_ignore_ascii_case("imp") => BinOp::Imp,
                (1, Tok::Word(w, _)) if w.eq_ignore_ascii_case("eqv") => BinOp::Eqv,
                (2, Tok::Word(w, _)) if w.eq_ignore_ascii_case("xor") => BinOp::Xor,
                (3, Tok::Word(w, _)) if w.eq_ignore_ascii_case("or") => BinOp::Or,
                (4, Tok::Word(w, _)) if w.eq_ignore_ascii_case("and") => BinOp::And,
                (6, Tok::Word(w, _)) if w.eq_ignore_ascii_case("is") => BinOp::Is,
                (6, Tok::Word(w, _)) if w.eq_ignore_ascii_case("like") => BinOp::Like,
                (6, Tok::Op(o)) => match comparison(o) {
                    Some(c) => c,
                    None => return Ok(left),
                },
                (7, Tok::Op("&")) => BinOp::Concat,
                (8, Tok::Op("+")) => BinOp::Add,
                (8, Tok::Op("-")) => BinOp::Sub,
                (9, Tok::Word(w, _)) if w.eq_ignore_ascii_case("mod") => BinOp::Mod,
                (10, Tok::Op("\\")) => BinOp::IntDiv,
                (11, Tok::Op("*")) => BinOp::Mul,
                (11, Tok::Op("/")) => BinOp::Div,
                _ => return Ok(left),
            };
            self.at += 1;
            let right = self.binary(level + 1)?;
            left = Expr::Bin(op, Box::new(left), Box::new(right));
        }
    }

    fn primary_name(&mut self) -> Res<Expr> {
        if self.is_op(".") {
            self.at += 1;
            return Ok(Expr::Member(None, self.name()?.0));
        }
        if self.is_word("me") {
            self.at += 1;
            return Ok(Expr::Me);
        }
        let (n, s) = self.name()?;
        Ok(Expr::Name(n, s))
    }

    /// A value with its members, indexes and calls. `command`: stop before a parenthesis that has a
    /// space in front (the arguments of a statement without parentheses).
    fn postfix(&mut self, command: bool) -> Res<Expr> {
        let mut e = self.primary()?;
        loop {
            match self.peek() {
                Tok::Op("(") if !(command && self.space()) => {
                    self.at += 1;
                    let args = self.args_until_paren()?;
                    e = Expr::Index(Box::new(e), args);
                }
                Tok::Op(".") if !(command && self.space() && self.toks[self.at - 1].line == self.line()) => {
                    self.at += 1;
                    let n = self.name()?.0;
                    e = Expr::Member(Some(Box::new(e)), n);
                }
                Tok::Op("!") if matches!(self.peek_at(1), Tok::Word(..) | Tok::Bracket(_)) && !self.space() => {
                    self.at += 1;
                    let n = self.name()?.0;
                    e = Expr::Bang(Some(Box::new(e)), n);
                }
                _ => return Ok(e),
            }
        }
    }

    fn primary(&mut self) -> Res<Expr> {
        let tok = self.peek().clone();
        match tok {
            Tok::Str(s) => {
                self.at += 1;
                Ok(Expr::Lit(Value::Str(Rc::from(s))))
            }
            Tok::Int(n, s) => {
                self.at += 1;
                Ok(Expr::Lit(match s {
                    Some('&') => Value::Long(n as i32),
                    Some('^') => Value::LongLong(n),
                    Some('%') => Value::Int(n as i16),
                    _ if i16::try_from(n).is_ok() => Value::Int(n as i16),
                    _ if i32::try_from(n).is_ok() => Value::Long(n as i32),
                    _ => Value::Double(n as f64),
                }))
            }
            Tok::Num(n, s) => {
                self.at += 1;
                Ok(Expr::Lit(match s {
                    Some('!') => Value::Single(n as f32),
                    Some('@') => Value::Currency((n * 10000.0).round() as i64),
                    _ => Value::Double(n),
                }))
            }
            Tok::Date(d) => {
                self.at += 1;
                Ok(Expr::Lit(Value::Date(d)))
            }
            Tok::Bracket(t) => {
                self.at += 1;
                Ok(Expr::Bracket(t))
            }
            Tok::Op("(") => {
                self.at += 1;
                let e = self.expr()?;
                self.need_op(")")?;
                Ok(Expr::Paren(Box::new(e)))
            }
            Tok::Op(".") => {
                self.at += 1;
                Ok(Expr::Member(None, self.name()?.0))
            }
            Tok::Op("!") => {
                self.at += 1;
                Ok(Expr::Bang(None, self.name()?.0))
            }
            Tok::Op("-") => {
                self.at += 1;
                Ok(Expr::Un(UnOp::Neg, Box::new(self.postfix(false)?)))
            }
            Tok::Op("#") => {
                // A file number: #1 is 1.
                self.at += 1;
                self.primary()
            }
            Tok::Word(w, s) => {
                let lower = w.to_lowercase();
                self.at += 1;
                match lower.as_str() {
                    "true" => return Ok(Expr::Lit(Value::Bool(true))),
                    "false" => return Ok(Expr::Lit(Value::Bool(false))),
                    "nothing" => return Ok(Expr::Lit(Value::Object(None))),
                    "null" => return Ok(Expr::Lit(Value::Null)),
                    "empty" => return Ok(Expr::Lit(Value::Empty)),
                    "me" => return Ok(Expr::Me),
                    "new" => return Ok(Expr::New(self.type_path()?)),
                    "not" => return Ok(Expr::Un(UnOp::Not, Box::new(self.binary(5)?))),
                    "addressof" => return Ok(Expr::AddressOf(self.type_path()?)),
                    "typeof" => {
                        let e = self.postfix(false)?;
                        self.need_word("is")?;
                        return Ok(Expr::TypeIs(Box::new(e), self.type_path()?));
                    }
                    _ => {}
                }
                if NOT_NAMES.contains(&lower.as_str()) {
                    self.at -= 1;
                    return self.err(&format!("unexpected {w}"));
                }
                Ok(Expr::Name(w, s))
            }
            _ => self.err("an expression is expected"),
        }
    }
}

/// `Foo (x)` as a statement: one argument in parentheses is passed by value.
fn statement_call(e: Expr) -> Expr {
    match e {
        Expr::Index(target, mut args) if args.len() == 1 && args[0].name.is_none() => {
            if let Some(v) = args[0].value.take() {
                args[0].value = Some(Expr::Paren(Box::new(v)));
            }
            Expr::Index(target, args)
        }
        e => e,
    }
}

fn comparison(op: &str) -> Option<BinOp> {
    Some(match op {
        "=" => BinOp::Eq,
        "<>" => BinOp::Ne,
        "<" => BinOp::Lt,
        ">" => BinOp::Gt,
        "<=" => BinOp::Le,
        ">=" => BinOp::Ge,
        _ => return None,
    })
}

/// What a `DefInt` line and its kind make of a name; "" = Variant.
pub fn letter_type(letters: &[&'static str], name: &str) -> &'static str {
    name.bytes().next().and_then(|c| letters.get(usize::from(c.to_ascii_lowercase().wrapping_sub(b'a')))).copied().unwrap_or("")
}

fn def_type(word: &str) -> Option<&'static str> {
    Some(match word {
        "defbool" => "boolean",
        "defbyte" => "byte",
        "defint" => "integer",
        "deflng" => "long",
        "deflnglng" | "deflngptr" => "longlong",
        "defcur" => "currency",
        "defsng" => "single",
        "defdbl" => "double",
        "defdate" => "date",
        "defstr" => "string",
        "defobj" => "object",
        "defvar" | "defdec" => "",
        _ => return None,
    })
}

fn suffix_type(s: Option<char>) -> TypeName {
    let name = match s {
        Some('$') => "string",
        Some('%') => "integer",
        Some('&') => "long",
        Some('!') => "single",
        Some('#') => "double",
        Some('@') => "currency",
        Some('^') => "longlong",
        _ => "",
    };
    TypeName { name: name.into(), fixed: None, new: false }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn body(code: &str) -> Vec<Stmt> {
        parse_module(&format!("Sub T()\n{code}\nEnd Sub")).unwrap().procs.remove(0).body
    }

    #[test]
    fn declarations() {
        let m = parse_module(
            "Option Explicit\nOption Base 1\nPublic Const Pi# = 3.14, N As Long = 2\nPrivate Type Pt\n  X As Double\n  Tags(1 To 3) As String\nEnd Type\nEnum Color\n  Red = 1\n  Green\nEnd Enum\nDim a(), b As New Collection, c%\nPrivate Declare PtrSafe Function Beep Lib \"kernel32\" (ByVal f As Long) As Long\nPublic Property Get Name() As String\nEnd Property\nFunction F(ByVal a, Optional b As Long = 3, ParamArray rest()) As Variant()\nEnd Function",
        )
        .unwrap();
        assert!(m.explicit && m.base1);
        assert_eq!((m.consts.len(), m.types[0].1.len(), m.enums[0].1.len(), m.vars.len(), m.natives.len()), (2, 2, 2, 3, 1));
        assert!(m.vars[1].0.ty.new && m.vars[0].0.dims.is_some());
        let f = &m.procs[1];
        assert!(f.params[1].optional && f.params[2].param_array && f.ret_array);
    }

    #[test]
    fn statements() {
        let b = body("If a Then b = 1: c = 2 Else d\nFoo (1), 2\nFoo(3)\nx.y(1).z = 4\nFor i = 1 To 3: For j = 1 To 2: Next j, i\nlbl: GoTo lbl\n10 x = 1\nWith .Font\n.Bold = True\nEnd With\nSelect Case x\nCase 1, 3 To 5, Is > 9\nCase Else\nEnd Select\nDebug.Print a; b, c\nMid(s, 2, 1) = \"x\"\nRange(\"A1\").Select\nname = 3\nOpen \"x\" For Input As #1\nPrint #1, a; b\nOn Error GoTo 0\nOn Error GoTo -1");
        assert!(matches!(&b[0].kind, StmtKind::If(a, Some(e)) if a[0].1.len() == 2 && e.len() == 1));
        assert!(matches!(&b[1].kind, StmtKind::Call(Expr::Index(_, a)) if a.len() == 2));
        assert!(matches!(&b[4].kind, StmtKind::For { body, .. } if matches!(body[0].kind, StmtKind::For { .. })));
        assert!(matches!(&b[5].kind, StmtKind::Label(l) if l == "lbl"));
        assert!(matches!(&b[7].kind, StmtKind::Label(l) if l == "10"));
        assert!(matches!(&b.last().unwrap().kind, StmtKind::OnError(OnErrorKind::Clear)));
        assert_eq!(b[1].line, 3);
    }

    #[test]
    fn precedence() {
        let b = body("x = -2 ^ 2 + 3 * 4 & \"a\" = \"b\" And Not c Or d Mod 2 \\ 3");
        let StmtKind::Let(_, Expr::Bin(BinOp::Or, l, r)) = &b[0].kind else { panic!() };
        assert!(matches!(**l, Expr::Bin(BinOp::And, ..)) && matches!(**r, Expr::Bin(BinOp::Mod, ..)));
    }

    #[test]
    fn mistakes_have_lines() {
        assert_eq!(parse_module("Sub A()\nx = (1\nEnd Sub").unwrap_err().line, 2);
        assert_eq!(parse_module("Sub A()\nIf x Then\nEnd Sub").unwrap_err().line, 2);
        assert_eq!(parse_module("x = 1").unwrap_err().line, 1);
        assert!(parse_module("Sub A()\n").is_err());
    }
}
