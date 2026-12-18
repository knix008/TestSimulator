//! Recursive-descent parser: text (without the leading `=`) → [`Expr`].

use super::lexer::{lex, Tok};
use super::structured::parse_spec;
use super::{BinOp, CRef, Expr, RefExpr};
use crate::addr::{col_index, MAX_ROWS};
use crate::value::ErrKind;

pub fn parse(text: &str) -> Result<Expr, String> {
    let toks = lex(text)?;
    if toks.is_empty() {
        return Err("empty formula".into());
    }
    let mut p = Parser { toks, pos: 0 };
    let e = p.expr()?;
    if p.pos < p.toks.len() {
        return Err(format!("unexpected {:?}", p.toks[p.pos]));
    }
    Ok(e)
}

struct Parser {
    toks: Vec<Tok>,
    pos: usize,
}

/// `$A$1` → CRef.
pub fn cell_pattern(s: &str) -> Option<CRef> {
    let b = s.as_bytes();
    let mut i = 0;
    let col_abs = b.first() == Some(&b'$');
    if col_abs {
        i += 1;
    }
    let ls = i;
    while i < b.len() && b[i].is_ascii_alphabetic() {
        i += 1;
    }
    if i == ls || i - ls > 3 {
        return None;
    }
    let col = col_index(&s[ls..i])?;
    let row_abs = b.get(i) == Some(&b'$');
    if row_abs {
        i += 1;
    }
    let ds = i;
    while i < b.len() && b[i].is_ascii_digit() {
        i += 1;
    }
    if i != b.len() || i == ds || b[ds] == b'0' {
        return None;
    }
    let row: u32 = s[ds..].parse().ok()?;
    if row == 0 || row > MAX_ROWS {
        return None;
    }
    Some(CRef { row: Some(row - 1), col: Some(col), row_abs, col_abs })
}

fn col_pattern(s: &str) -> Option<CRef> {
    let (abs, rest) = match s.strip_prefix('$') {
        Some(r) => (true, r),
        None => (false, s),
    };
    if rest.is_empty() || !rest.bytes().all(|b| b.is_ascii_alphabetic()) {
        return None;
    }
    let col = col_index(rest)?;
    Some(CRef { row: None, col: Some(col), row_abs: false, col_abs: abs })
}

fn row_pattern(s: &str) -> Option<CRef> {
    let (abs, rest) = match s.strip_prefix('$') {
        Some(r) => (true, r),
        None => (false, s),
    };
    if rest.is_empty() || !rest.bytes().all(|b| b.is_ascii_digit()) || rest.starts_with('0') {
        return None;
    }
    let row: u32 = rest.parse().ok()?;
    if row == 0 || row > MAX_ROWS {
        return None;
    }
    Some(CRef { row: Some(row - 1), col: None, row_abs: abs, col_abs: false })
}

fn strip_prefixes(name: &str) -> String {
    let mut up = name.to_uppercase();
    for p in ["_XLFN._XLWS.", "_XLFN.", "_XLWS.", "_XLUDF."] {
        if let Some(rest) = up.strip_prefix(p) {
            up = rest.to_string();
        }
    }
    // Reverse-domain vendor prefixes ("COM.VENDOR.NAME", "ORG.VENDOR.NAME") used by some files.
    if up.starts_with("COM.") || up.starts_with("ORG.") {
        if let Some(rest) = up.splitn(3, '.').nth(2) {
            if !rest.is_empty() {
                up = rest.to_string();
            }
        }
    }
    up
}

impl Parser {
    fn peek(&self) -> Option<&Tok> {
        self.toks.get(self.pos)
    }
    fn peek_at(&self, k: usize) -> Option<&Tok> {
        self.toks.get(self.pos + k)
    }
    fn next(&mut self) -> Option<Tok> {
        let t = self.toks.get(self.pos).cloned();
        self.pos += 1;
        t
    }
    fn eat_op(&mut self, ops: &[&'static str]) -> Option<&'static str> {
        if let Some(Tok::Op(o)) = self.peek() {
            if let Some(found) = ops.iter().find(|x| *x == o) {
                self.pos += 1;
                return Some(found);
            }
        }
        None
    }

    fn expr(&mut self) -> Result<Expr, String> {
        self.comparison()
    }

    fn comparison(&mut self) -> Result<Expr, String> {
        let mut left = self.concat()?;
        while let Some(op) = self.eat_op(&["=", "<>", "<", ">", "<=", ">="]) {
            let right = self.concat()?;
            let op = match op {
                "=" => BinOp::Eq,
                "<>" => BinOp::Ne,
                "<" => BinOp::Lt,
                ">" => BinOp::Gt,
                "<=" => BinOp::Le,
                _ => BinOp::Ge,
            };
            left = Expr::Bin(op, Box::new(left), Box::new(right));
        }
        Ok(left)
    }

    fn concat(&mut self) -> Result<Expr, String> {
        let mut left = self.additive()?;
        while self.eat_op(&["&"]).is_some() {
            let right = self.additive()?;
            left = Expr::Bin(BinOp::Concat, Box::new(left), Box::new(right));
        }
        Ok(left)
    }

    fn additive(&mut self) -> Result<Expr, String> {
        let mut left = self.multiplicative()?;
        while let Some(op) = self.eat_op(&["+", "-"]) {
            let right = self.multiplicative()?;
            let op = if op == "+" { BinOp::Add } else { BinOp::Sub };
            left = Expr::Bin(op, Box::new(left), Box::new(right));
        }
        Ok(left)
    }

    fn multiplicative(&mut self) -> Result<Expr, String> {
        let mut left = self.power()?;
        while let Some(op) = self.eat_op(&["*", "/"]) {
            let right = self.power()?;
            let op = if op == "*" { BinOp::Mul } else { BinOp::Div };
            left = Expr::Bin(op, Box::new(left), Box::new(right));
        }
        Ok(left)
    }

    fn power(&mut self) -> Result<Expr, String> {
        let mut left = self.unary()?;
        while self.eat_op(&["^"]).is_some() {
            let right = self.unary()?;
            left = Expr::Bin(BinOp::Pow, Box::new(left), Box::new(right));
        }
        Ok(left)
    }

    fn unary(&mut self) -> Result<Expr, String> {
        if self.eat_op(&["-"]).is_some() {
            return Ok(Expr::Neg(Box::new(self.unary()?)));
        }
        if self.eat_op(&["+"]).is_some() {
            return Ok(Expr::Plus(Box::new(self.unary()?)));
        }
        self.postfix()
    }

    fn postfix(&mut self) -> Result<Expr, String> {
        let mut e = self.range()?;
        while self.eat_op(&["%"]).is_some() {
            e = Expr::Percent(Box::new(e));
        }
        Ok(e)
    }

    fn range(&mut self) -> Result<Expr, String> {
        let mut left = self.primary()?;
        while matches!(self.peek(), Some(Tok::Colon)) {
            self.pos += 1;
            let right = self.primary()?;
            left = Expr::Bin(BinOp::Range, Box::new(left), Box::new(right));
        }
        Ok(left)
    }

    fn primary(&mut self) -> Result<Expr, String> {
        let e = self.atom()?;
        self.after_atom(e)
    }

    fn after_atom(&mut self, mut e: Expr) -> Result<Expr, String> {
        loop {
            match self.peek() {
                Some(Tok::Hash) => {
                    self.pos += 1;
                    match e {
                        Expr::Ref(r) if r.b.is_none() => e = Expr::Spill(r),
                        _ => return Err("# needs a cell".into()),
                    }
                }
                Some(Tok::LParen) if matches!(e, Expr::Func(..) | Expr::Paren(_) | Expr::Call(..)) => {
                    // Calling a lambda result: LAMBDA(x,x+1)(2).
                    if let Expr::Func(name, _) = &e {
                        if name != "LAMBDA" {
                            return Ok(e);
                        }
                    }
                    self.pos += 1;
                    let args = self.args()?;
                    e = Expr::Call(Box::new(e), args);
                }
                _ => return Ok(e),
            }
        }
    }

    /// Arguments after `(` up to and including `)`.
    fn args(&mut self) -> Result<Vec<Expr>, String> {
        let mut args = Vec::new();
        if matches!(self.peek(), Some(Tok::RParen)) {
            self.pos += 1;
            return Ok(args);
        }
        loop {
            if matches!(self.peek(), Some(Tok::Comma | Tok::Semi | Tok::RParen)) {
                args.push(Expr::Missing);
            } else {
                args.push(self.expr()?);
            }
            match self.next() {
                Some(Tok::Comma | Tok::Semi) => continue,
                Some(Tok::RParen) => return Ok(args),
                other => return Err(format!("expected ) but found {other:?}")),
            }
        }
    }

    fn atom(&mut self) -> Result<Expr, String> {
        let Some(tok) = self.next() else { return Err("unexpected end".into()) };
        match tok {
            Tok::Num(n, text) => {
                // 3:5 whole rows.
                if matches!(self.peek(), Some(Tok::Colon)) && !text.contains(['.', 'e', 'E']) {
                    if let Some(a) = row_pattern(&text) {
                        if let Some(b) = self.peek_at(1).and_then(tok_row) {
                            self.pos += 2;
                            return Ok(Expr::Ref(RefExpr { sheet: None, a, b: Some(b), invalid: false }));
                        }
                    }
                }
                Ok(Expr::Num(n))
            }
            Tok::Str(s) => Ok(Expr::Str(s)),
            Tok::Err(e) => Ok(Expr::Err(e)),
            Tok::LParen => {
                let e = self.expr()?;
                match self.next() {
                    Some(Tok::RParen) => Ok(Expr::Paren(Box::new(e))),
                    _ => Err("missing )".into()),
                }
            }
            Tok::LBrace => self.array(),
            Tok::Struct(inner) => Ok(Expr::Table(Box::new(parse_spec(None, &inner)?))),
            Tok::Quoted(name) => {
                if !matches!(self.next(), Some(Tok::Bang)) {
                    return Err("expected ! after sheet name".into());
                }
                self.after_sheet(name)
            }
            Tok::Ident(s) => {
                if matches!(self.peek(), Some(Tok::LParen)) {
                    self.pos += 1;
                    let args = self.args()?;
                    return Ok(Expr::Func(strip_prefixes(&s), args));
                }
                if matches!(self.peek(), Some(Tok::Bang)) {
                    self.pos += 1;
                    return self.after_sheet(s);
                }
                if let Some(Tok::Struct(inner)) = self.peek().cloned() {
                    self.pos += 1;
                    return Ok(Expr::Table(Box::new(parse_spec(Some(s), &inner)?)));
                }
                self.reference(None, &s)
            }
            other => Err(format!("unexpected {other:?}")),
        }
    }

    fn after_sheet(&mut self, sheet: String) -> Result<Expr, String> {
        match self.next() {
            Some(Tok::Ident(s)) => self.reference(Some(sheet), &s),
            Some(Tok::Num(_, text)) => self.reference(Some(sheet), &text),
            Some(Tok::Err(ErrKind::Ref)) => Ok(Expr::Ref(RefExpr {
                sheet: Some(sheet),
                a: CRef { row: Some(0), col: Some(0), row_abs: false, col_abs: false },
                b: None,
                invalid: true,
            })),
            other => Err(format!("bad reference after sheet: {other:?}")),
        }
    }

    /// Optional `:end` with an optional repeated sheet prefix.
    fn range_end(&mut self, sheet: &Option<String>, pattern: fn(&str) -> Option<CRef>) -> Option<CRef> {
        if !matches!(self.peek(), Some(Tok::Colon)) {
            return None;
        }
        let mut k = 1;
        // Sheet1!A1:Sheet1!B2
        if let (Some(Tok::Ident(n) | Tok::Quoted(n)), Some(Tok::Bang)) = (self.peek_at(1), self.peek_at(2)) {
            if Some(n) != sheet.as_ref() {
                return None;
            }
            k = 3;
        }
        let end = match self.peek_at(k)? {
            Tok::Ident(s) => pattern(s),
            Tok::Num(_, s) => pattern(s),
            _ => None,
        }?;
        // A function call such as A1:INDEX(…) is not a plain end.
        if matches!(self.peek_at(k + 1), Some(Tok::LParen)) {
            return None;
        }
        self.pos += k + 1;
        Some(end)
    }

    /// `A1:.B9`, `A1.:B9`, `A1.:.B9`: a range without its empty trailing / leading / outer cells,
    /// read as TRIMRANGE(range, mode, mode).
    fn trimmed_range(&mut self, sheet: &Option<String>, s: &str) -> Option<Result<Expr, String>> {
        if !matches!(self.peek(), Some(Tok::Colon)) {
            return None;
        }
        let start = s.strip_suffix('.').filter(|t| !t.is_empty());
        let end = match self.peek_at(1) {
            Some(Tok::Ident(e)) => e.strip_prefix('.').filter(|t| !t.is_empty()).map(String::from),
            _ => None,
        };
        let mode = u8::from(start.is_some()) + 2 * u8::from(end.is_some());
        if mode == 0 {
            return None;
        }
        if let Some(e) = end {
            self.toks[self.pos + 1] = Tok::Ident(e);
        }
        Some(match self.reference(sheet.clone(), start.unwrap_or(s)) {
            Ok(r @ Expr::Ref(RefExpr { b: Some(_), .. })) => {
                let m = Expr::Num(mode.into());
                Ok(Expr::Func("TRIMRANGE".into(), vec![r, m.clone(), m]))
            }
            Ok(_) => Err("bad trimmed range".into()),
            Err(e) => Err(e),
        })
    }

    fn reference(&mut self, sheet: Option<String>, s: &str) -> Result<Expr, String> {
        if let Some(r) = self.trimmed_range(&sheet, s) {
            return r;
        }
        if let Some(a) = cell_pattern(s) {
            let b = self.range_end(&sheet, cell_pattern);
            return Ok(Expr::Ref(RefExpr { sheet, a, b, invalid: false }));
        }
        if let Some(a) = col_pattern(s) {
            if let Some(b) = self.range_end(&sheet, col_pattern) {
                return Ok(Expr::Ref(RefExpr { sheet, a, b: Some(b), invalid: false }));
            }
        }
        if let Some(a) = row_pattern(s) {
            if let Some(b) = self.range_end(&sheet, row_pattern) {
                return Ok(Expr::Ref(RefExpr { sheet, a, b: Some(b), invalid: false }));
            }
        }
        if sheet.is_none() {
            match s.to_ascii_uppercase().as_str() {
                "TRUE" => return Ok(Expr::Bool(true)),
                "FALSE" => return Ok(Expr::Bool(false)),
                _ => {}
            }
        }
        if s.starts_with('$') || s.chars().next().is_some_and(|c| c.is_ascii_digit()) {
            return Err(format!("bad reference {s}"));
        }
        Ok(Expr::Name(s.to_string()))
    }

    fn array(&mut self) -> Result<Expr, String> {
        let mut rows = vec![Vec::new()];
        loop {
            let neg = self.eat_op(&["-"]).is_some();
            if !neg {
                self.eat_op(&["+"]);
            }
            let item = match self.next() {
                Some(Tok::Num(n, _)) => Expr::Num(if neg { -n } else { n }),
                Some(Tok::Str(s)) if !neg => Expr::Str(s),
                Some(Tok::Err(e)) if !neg => Expr::Err(e),
                Some(Tok::Ident(s)) if !neg && s.eq_ignore_ascii_case("TRUE") => Expr::Bool(true),
                Some(Tok::Ident(s)) if !neg && s.eq_ignore_ascii_case("FALSE") => Expr::Bool(false),
                other => return Err(format!("bad array item {other:?}")),
            };
            rows.last_mut().unwrap().push(item);
            match self.next() {
                Some(Tok::Comma) => {}
                Some(Tok::Semi) => rows.push(Vec::new()),
                Some(Tok::RBrace) => break,
                other => return Err(format!("bad array {other:?}")),
            }
        }
        let w = rows[0].len();
        if rows.iter().any(|r| r.len() != w) {
            return Err("ragged array".into());
        }
        Ok(Expr::Array(rows))
    }
}

fn tok_row(t: &Tok) -> Option<CRef> {
    match t {
        Tok::Num(_, s) | Tok::Ident(s) => row_pattern(s),
        _ => None,
    }
}
