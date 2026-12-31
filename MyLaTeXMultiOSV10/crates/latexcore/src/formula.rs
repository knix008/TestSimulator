//! A formula taken apart, for writing it where it is seen: MathML whose parts say which letters of the source they
//! are. Every slot is `<mrow class="r" data-a data-b>` (its inside) and every thing in a slot
//! `<mrow class="i" data-s data-e>`; the caret and what is chosen are places in the source, as in a text field.
//! Places are counted in UTF-16 units, the way the page counts them.
use crate::{math, util::esc};
use serde_json::{json, Value};

type R<T> = Result<T, String>;
#[derive(Debug)]
struct Row { a: usize, b: usize, items: Vec<Item>, braced: bool }
#[derive(Debug)]
struct Item { s: usize, e: usize, kind: Kind }
#[derive(Debug)]
enum Kind {
    Atom,
    Call { name: String, opt: Option<Row>, args: Vec<Row> },
    /// Words: \text{…}, \operatorname{…}
    Words { name: String, a: usize, b: usize },
    Script { low: Option<Row>, high: Option<Row> },
    Fence { l: String, r: String, body: Row },
    /// \begin{…}: the cells; an empty name for lines and columns that stand by themselves.
    Grid { env: String, spec: String, lines: Vec<Vec<Row>> },
    Group(Row),
}

const TWO: &[&str] = &["frac", "dfrac", "tfrac", "cfrac", "binom", "dbinom", "tbinom", "overset", "underset", "stackrel"];
const ONE: &[&str] = &["hat", "bar", "vec", "tilde", "dot", "ddot", "dddot", "check", "breve", "acute", "grave", "mathring", "widehat", "widetilde", "overline", "underline", "overbrace", "underbrace", "overrightarrow", "overleftarrow", "boxed", "fbox", "cancel", "bcancel", "xcancel", "phantom", "tag", "pmod", "substack"];
const FACES: &[&str] = &["mathbb", "mathcal", "mathfrak", "mathbf", "mathrm", "mathsf", "mathit", "mathtt", "mathscr", "bm", "boldsymbol", "mathnormal"];
const WORDS: &[&str] = &["text", "textbf", "textit", "textrm", "textsf", "texttt", "mbox", "operatorname"];
const LIMITS: &[&str] = &["sum", "prod", "coprod", "bigcup", "bigcap", "bigvee", "bigwedge", "bigoplus", "bigotimes", "bigodot", "bigsqcup", "biguplus", "lim", "limsup", "liminf", "max", "min", "sup", "inf", "det", "gcd", "Pr", "argmax", "argmin"];
const SIZED: &[&str] = &["big", "Big", "bigg", "Bigg", "bigl", "bigr", "Bigl", "Bigr", "biggl", "biggr", "Biggl", "Biggr", "bigm", "Bigm"];

struct Read { c: Vec<char>, i: usize }
enum End { All, Brace, Bracket, Right, Env(String) }
impl Read {
    fn peek(&self) -> Option<char> { self.c.get(self.i).copied() }
    fn blank(&mut self) { while let Some(c) = self.peek() { if c.is_whitespace() { self.i += 1 } else if c == '%' { while self.peek().is_some_and(|c| c != '\n') { self.i += 1 } } else { break } } }
    /// The command at `i`, without the backslash.
    fn name(&self, i: usize) -> String {
        if self.c.get(i) != Some(&'\\') { return String::new() }
        let n: String = self.c[i + 1..].iter().take_while(|c| c.is_ascii_alphabetic()).collect();
        if n.is_empty() { self.c.get(i + 1).map(|c| c.to_string()).unwrap_or_default() } else { n }
    }
    fn part(&self, a: usize, b: usize) -> String { self.c[a..b].iter().collect() }
    /// {raw} → inside
    fn raw(&mut self) -> R<(usize, usize)> {
        self.blank(); if self.peek() != Some('{') { return Err("a { is missing".into()) }
        let a = self.i + 1; let mut deep = 0;
        while let Some(c) = self.peek() { match c { '\\' => self.i += 1, '{' => deep += 1, '}' => { deep -= 1; if deep == 0 { self.i += 1; return Ok((a, self.i - 1)) } } _ => {} } self.i += 1 }
        Err("a } is missing".into())
    }
    fn arg(&mut self, deep: usize) -> R<Row> {
        self.blank();
        match self.peek() {
            None => Err("something is missing after a command".into()),
            Some('{') => { self.i += 1; let mut r = self.row(&End::Brace, deep + 1)?; r.braced = true; Ok(r) }
            Some('}') | Some('&') => Err("something is missing after a command".into()),
            Some(_) => { let a = self.i; let x = self.item(deep + 1)?; Ok(Row { a, b: self.i, items: vec![x], braced: false }) }
        }
    }
    fn option(&mut self, deep: usize) -> R<Option<Row>> { let was = self.i; self.blank(); if self.peek() != Some('[') { self.i = was; return Ok(None) } self.i += 1; let mut r = self.row(&End::Bracket, deep + 1)?; r.braced = true; Ok(Some(r)) }
    fn delimiter(&mut self) -> R<String> {
        self.blank(); let a = self.i;
        match self.peek() { None => return Err("a bracket is missing after \\left or \\right".into()), Some('\\') => self.i += 1 + self.name(self.i).chars().count(), _ => self.i += 1 }
        Ok(self.part(a, self.i))
    }
    /// What stands up to `end`; its closing sign is taken too, except \\ & \end and \right.
    fn row(&mut self, end: &End, deep: usize) -> R<Row> {
        if deep > 60 { return Err("the formula is nested too deeply".into()) }
        let a = self.i; let mut items = vec![];
        loop {
            self.blank(); let at = self.i;
            let Some(c) = self.peek() else { return match end { End::All => Ok(Row { a, b: at, items, braced: true }), End::Brace => Err("a } is missing".into()), End::Bracket => Err("a ] is missing".into()), End::Right => Err("\\right is missing".into()), End::Env(e) => Err(format!("\\end{{{e}}} is missing")) } };
            let n = self.name(at);
            match (c, end) {
                ('}', End::Brace) | (']', End::Bracket) => { self.i += 1; return Ok(Row { a, b: at, items, braced: true }) }
                ('}', _) => return Err("there is a } too many".into()),
                ('&', End::All | End::Env(_)) => return Ok(Row { a, b: at, items, braced: true }),
                ('\\', End::All | End::Env(_)) if n == "\\" || n == "cr" => return Ok(Row { a, b: at, items, braced: true }),
                ('\\', End::Env(_)) if n == "end" => return Ok(Row { a, b: at, items, braced: true }),
                ('\\', End::Right) if n == "right" => return Ok(Row { a, b: at, items, braced: true }),
                ('\\', _) if n == "right" => return Err("\\left is missing".into()),
                ('\\', _) if n == "end" => return Err("there is an \\end without its \\begin".into()),
                _ => { let x = self.item(deep)?; items.push(x) }
            }
        }
    }
    /// Lines and columns up to the end.
    fn grid(&mut self, end: End, deep: usize) -> R<Vec<Vec<Row>>> {
        let mut lines = vec![vec![]];
        loop {
            let r = self.row(&end, deep + 1)?; lines.last_mut().unwrap().push(r);
            match self.peek() {
                Some('&') => self.i += 1,
                Some('\\') if self.name(self.i) != "end" => { self.i += 1 + self.name(self.i).chars().count(); if self.peek() == Some('*') { self.i += 1 } let was = self.i; self.blank(); if self.peek() == Some('[') { while self.peek().is_some_and(|c| c != ']') { self.i += 1 } self.i += 1 } else { self.i = was } self.i = self.i.min(self.c.len()); lines.push(vec![]) }
                _ => break,
            }
        }
        // (A \\ after the last line begins no other.)
        if lines.len() > 1 && lines.last().is_some_and(|l| l.len() == 1 && l[0].items.is_empty()) && matches!(end, End::Env(_)) { lines.pop(); }
        Ok(lines)
    }
    fn item(&mut self, deep: usize) -> R<Item> {
        if deep > 60 { return Err("the formula is nested too deeply".into()) }
        let s = self.i; let c = self.peek().ok_or("the formula ends too early")?;
        let kind = match c {
            '{' => { self.i += 1; Kind::Group(self.row(&End::Brace, deep + 1)?) }
            '^' | '_' => {
                let (mut low, mut high) = (None, None);
                loop {
                    let was = self.i; self.blank();
                    match self.peek() { Some('^') if high.is_none() => { self.i += 1; high = Some(self.arg(deep)?) } Some('_') if low.is_none() => { self.i += 1; low = Some(self.arg(deep)?) } _ => { self.i = was; break } }
                }
                if low.is_none() && high.is_none() { return Err("two scripts of one kind stand together".into()) }
                Kind::Script { low, high }
            }
            '$' => return Err("a $ has no place inside a formula".into()),
            '\\' => {
                let n = self.name(s); if n.is_empty() { return Err("a \\ stands alone".into()) }
                self.i += 1 + n.chars().count(); let n = n.as_str();
                if TWO.contains(&n) { let opt = if n == "cfrac" { self.option(deep)? } else { None }; let _ = opt; let x = self.arg(deep)?; let y = self.arg(deep)?; Kind::Call { name: n.into(), opt: None, args: vec![x, y] } }
                else if n == "sqrt" || n.starts_with("xright") || n.starts_with("xleft") { let opt = self.option(deep)?; Kind::Call { name: n.into(), opt, args: vec![self.arg(deep)?] } }
                else if ONE.contains(&n) || FACES.contains(&n) { Kind::Call { name: n.into(), opt: None, args: vec![self.arg(deep)?] } }
                else if WORDS.contains(&n) { if self.peek() == Some('*') { self.i += 1 } let (a, b) = self.raw()?; Kind::Words { name: n.into(), a, b } }
                else if n == "textcolor" { let (a, b) = self.raw()?; let how = self.part(a, b); Kind::Call { name: format!("color:{how}"), opt: None, args: vec![self.arg(deep)?] } }
                else if n == "left" { let l = self.delimiter()?; let body = self.row(&End::Right, deep + 1)?; self.i += 6; let r = self.delimiter()?; Kind::Fence { l, r, body } }
                else if SIZED.contains(&n) { self.delimiter()?; Kind::Atom }
                else if n == "color" || n == "label" { self.raw()?; Kind::Atom }
                else if n == "begin" {
                    let (a, b) = self.raw()?; let env = self.part(a, b); let mut spec = String::new();
                    if matches!(env.trim_end_matches('*'), "array" | "tabular" | "alignat" | "alignedat") { let (a, b) = self.raw()?; spec = self.part(a, b) }
                    let lines = self.grid(End::Env(env.clone()), deep)?; self.i += 4; let (a, b) = self.raw()?;
                    if self.part(a, b) != env { return Err(format!("\\begin{{{env}}} is closed by \\end{{{}}}", self.part(a, b))) }
                    Kind::Grid { env, spec, lines }
                } else { Kind::Atom }
            }
            _ => { self.i += 1; Kind::Atom }
        };
        Ok(Item { s, e: self.i, kind })
    }
}

struct Draw<'a> { c: &'a [char], at: Vec<usize>, o: String, block: bool }
impl Draw<'_> {
    fn src(&self, a: usize, b: usize) -> String { self.c[a..b].iter().collect() }
    fn row(&mut self, r: &Row, face: &str) {
        let (a, b) = (self.at[r.a], self.at[r.b]);
        if r.items.is_empty() { self.o += &format!("<mrow class=\"r none\" data-a=\"{a}\" data-b=\"{b}\"><mi class=\"hole\">□</mi></mrow>"); return }
        self.o += &format!("<mrow class=\"r\" data-a=\"{a}\" data-b=\"{b}\">"); let mut k = 0;
        while k < r.items.len() {
            let x = &r.items[k]; let next = r.items.get(k + 1).filter(|n| matches!(n.kind, Kind::Script { .. }));
            // An operator between two things keeps its distance; a sign before one thing does not.
            let first = k == 0 || self.opens(&r.items[k - 1]);
            match (&x.kind, next.map(|n| (&n.kind, n))) {
                (Kind::Script { low, high }, _) => { self.script(None, x, low, high, face, first); k += 1 }
                (_, Some((Kind::Script { low, high }, n))) => { self.script(Some(x), n, low, high, face, first); k += 2 }
                _ => { self.item(x, face, first); k += 1 }
            }
        }
        self.o += "</mrow>";
    }
    fn opens(&self, x: &Item) -> bool { let t = self.src(x.s, x.e); matches!(x.kind, Kind::Atom) && (t.len() == 1 && "+-=<>*/(,[:;|".contains(&t) || ["\\pm", "\\mp", "\\times", "\\cdot", "\\leq", "\\geq", "\\le", "\\ge", "\\neq", "\\to", "\\Rightarrow", "\\in", "\\approx", "\\equiv", "\\{"].contains(&t.as_str())) }
    fn script(&mut self, base: Option<&Item>, n: &Item, low: &Option<Row>, high: &Option<Row>, face: &str, first: bool) {
        let name = base.map(|b| match &b.kind { Kind::Atom => self.src(b.s, b.e).trim_start_matches('\\').to_string(), Kind::Call { name, .. } => format!("({name}"), Kind::Words { name, .. } => format!("({name}"), _ => String::new() }).unwrap_or_default();
        let over = self.block && LIMITS.contains(&name.as_str()) || matches!(name.as_str(), "(underbrace" | "(overbrace") || self.block && name == "(operatorname";
        let tag = match (low.is_some(), high.is_some(), over) { (true, true, false) => "msubsup", (true, false, false) => "msub", (false, _, false) => "msup", (true, true, true) => "munderover", (true, false, true) => "munder", (false, _, true) => "mover" };
        let s = base.map_or(n.s, |b| b.s); self.o += &format!("<mrow class=\"i\" data-s=\"{}\" data-e=\"{}\" data-m=\"{}\"><{tag}>", self.at[s], self.at[n.e], self.at[n.s]);
        match base { Some(b) => self.item(b, face, first), None => self.o += "<mrow><mspace width=\"0.1em\"/></mrow>" }
        for r in [low, high].into_iter().flatten() { self.row(r, face) }
        self.o += &format!("</{tag}></mrow>");
    }
    fn item(&mut self, x: &Item, face: &str, first: bool) {
        self.o += &format!("<mrow class=\"i\" data-s=\"{}\" data-e=\"{}\">", self.at[x.s], self.at[x.e]);
        match &x.kind {
            Kind::Atom => { let t = self.src(x.s, x.e); let m = atom(&t, face, first); self.o += &m }
            Kind::Group(r) => self.row(r, face),
            Kind::Words { name, a, b } => {
                let t = self.src(*a, *b); let how = match name.as_str() { "textbf" => " style=\"font-weight:700\"", "textit" => " style=\"font-style:italic\"", _ => "" };
                self.o += &format!("<mrow class=\"r w{}\" data-a=\"{}\" data-b=\"{}\"><mtext{how}>{}</mtext></mrow>", if a == b { " none" } else { "" }, self.at[*a], self.at[*b], if a == b { "□".into() } else { esc(&t).replace(' ', "\u{a0}") });
            }
            Kind::Fence { l, r, body } => { self.o += &fence(l, "prefix"); self.row(body, face); self.o += &fence(r, "postfix") }
            Kind::Script { .. } => {}
            Kind::Grid { env, spec, lines } => self.grid(env, spec, lines, face),
            Kind::Call { name, opt, args } => self.call(name, opt, args, face),
        }
        self.o += "</mrow>";
    }
    fn grid(&mut self, env: &str, spec: &str, lines: &[Vec<Row>], face: &str) {
        let e = env.trim_end_matches('*');
        let (l, r) = match e { "pmatrix" => ("(", ")"), "bmatrix" => ("[", "]"), "vmatrix" => ("|", "|"), "Vmatrix" => ("‖", "‖"), "Bmatrix" => ("{", "}"), "cases" | "dcases" => ("{", ""), "rcases" => ("", "}"), _ => ("", "") };
        let pairs = matches!(e, "" | "align" | "aligned" | "split" | "alignat" | "alignedat" | "eqnarray" | "flalign"); let cols: Vec<char> = spec.chars().filter(|c| "lcr".contains(*c)).collect();
        if !l.is_empty() { self.o += &fence(l, "prefix") }
        let wide = if pairs || matches!(e, "gather" | "gathered" | "multline") { " displaystyle=\"true\"" } else { "" };
        self.o += &format!("<mtable class=\"{}\"{wide}>", if pairs { "pairs" } else { "cells" });
        for line in lines { self.o += "<mtr>"; for (n, c) in line.iter().enumerate() { let to = if pairs { if n % 2 == 0 { "right" } else { "left" } } else if e.ends_with("cases") { "left" } else { match cols.get(n) { Some('l') => "left", Some('r') => "right", _ => "center" } }; self.o += &format!("<mtd style=\"text-align:-webkit-{to};text-align:{to}\">"); self.row(c, face); self.o += "</mtd>" } self.o += "</mtr>" }
        self.o += "</mtable>";
        if !r.is_empty() { self.o += &fence(r, "postfix") }
    }
    fn call(&mut self, name: &str, opt: &Option<Row>, args: &[Row], face: &str) {
        let below = |c: &str| format!("<mo stretchy=\"true\">{c}</mo>");
        match name {
            "frac" | "dfrac" | "tfrac" | "cfrac" => { let was = self.block; self.o += match name { "dfrac" | "cfrac" => "<mfrac displaystyle=\"true\">", "tfrac" => "<mfrac displaystyle=\"false\">", _ => "<mfrac>" }; self.block = false; for a in args { self.row(a, face) } self.block = was; self.o += "</mfrac>" }
            "binom" | "dbinom" | "tbinom" => { self.o += &fence("(", "prefix"); self.o += "<mfrac linethickness=\"0\">"; for a in args { self.row(a, face) } self.o += "</mfrac>"; self.o += &fence(")", "postfix") }
            "sqrt" => match opt { Some(n) => { self.o += "<mroot>"; self.row(&args[0], face); self.row(n, face); self.o += "</mroot>" } None => { self.o += "<msqrt>"; self.row(&args[0], face); self.o += "</msqrt>" } },
            "overset" | "stackrel" => { self.o += "<mover>"; self.row(&args[1], face); self.row(&args[0], face); self.o += "</mover>" }
            "underset" => { self.o += "<munder>"; self.row(&args[1], face); self.row(&args[0], face); self.o += "</munder>" }
            n if n.starts_with('x') && n.ends_with("arrow") => {
                let sign = below(match n { "xleftarrow" => "←", "xleftrightarrow" => "↔", "xRightarrow" => "⇒", "xLeftarrow" => "⇐", _ => "→" });
                self.o += if opt.is_some() { "<munderover>" } else { "<mover>" }; self.o += &sign; if let Some(o) = opt { self.row(o, face) } self.row(&args[0], face); self.o += if opt.is_some() { "</munderover>" } else { "</mover>" };
            }
            "underbrace" | "underline" => { self.o += "<munder>"; self.row(&args[0], face); self.o += &below(if name == "underline" { "_" } else { "⏟" }); self.o += "</munder>" }
            "boxed" | "fbox" => { self.o += "<mrow style=\"border:1px solid;padding:.25em .35em\">"; self.row(&args[0], face); self.o += "</mrow>" }
            "cancel" | "bcancel" | "xcancel" => { self.o += "<mrow class=\"struck\">"; self.row(&args[0], face); self.o += "</mrow>" }
            "phantom" => { self.o += "<mrow style=\"opacity:.35\">"; self.row(&args[0], face); self.o += "</mrow>" }
            "tag" => { self.o += "<mspace width=\"2em\"/><mo stretchy=\"false\">(</mo>"; self.row(&args[0], face); self.o += "<mo stretchy=\"false\">)</mo>" }
            "pmod" => { self.o += "<mspace width=\"1em\"/><mo stretchy=\"false\">(</mo><mi>mod</mi><mspace width=\".3em\"/>"; self.row(&args[0], face); self.o += "<mo stretchy=\"false\">)</mo>" }
            "substack" => self.row(&args[0], face),
            n if FACES.contains(&n) => { let f = if n == "bm" || n == "boldsymbol" { "mathbf" } else { n }; self.row(&args[0], f) }
            n if n.starts_with("color:") => { let c: String = n[6..].chars().filter(|c| c.is_ascii_alphanumeric() || *c == '#').collect(); self.o += &format!("<mrow style=\"color:{c}\">"); self.row(&args[0], face); self.o += "</mrow>" }
            n => {
                let sign = match n { "hat" => "<mo stretchy=\"false\">^</mo>", "widehat" => "<mo stretchy=\"true\">^</mo>", "bar" => "<mo stretchy=\"false\">¯</mo>", "overline" => "<mo stretchy=\"true\">¯</mo>", "vec" => "<mo stretchy=\"false\">→</mo>", "overrightarrow" => "<mo stretchy=\"true\">→</mo>", "overleftarrow" => "<mo stretchy=\"true\">←</mo>", "tilde" => "<mo stretchy=\"false\">~</mo>", "widetilde" => "<mo stretchy=\"true\">~</mo>", "dot" => "<mo>˙</mo>", "ddot" => "<mo>¨</mo>", "dddot" => "<mo>⃛</mo>", "check" => "<mo stretchy=\"false\">ˇ</mo>", "breve" => "<mo>˘</mo>", "acute" => "<mo>´</mo>", "grave" => "<mo>`</mo>", "mathring" => "<mo>˚</mo>", "overbrace" => "<mo stretchy=\"true\">⏞</mo>", _ => "" };
                self.o += "<mover accent=\"true\">"; self.row(&args[0], face); self.o += if sign.is_empty() { "<mrow></mrow>" } else { sign }; self.o += "</mover>";
            }
        }
    }
}
fn fence(d: &str, form: &str) -> String {
    let s = match d { "." => return "<mrow></mrow>".into(), "\\{" | "\\lbrace" => "{", "\\}" | "\\rbrace" => "}", "\\|" | "\\Vert" | "\\lVert" | "\\rVert" => "‖", "\\vert" | "\\lvert" | "\\rvert" => "|", "\\langle" | "<" => "⟨", "\\rangle" | ">" => "⟩", "\\lfloor" => "⌊", "\\rfloor" => "⌋", "\\lceil" => "⌈", "\\rceil" => "⌉", "\\uparrow" => "↑", "\\downarrow" => "↓", "\\backslash" => "\\", d => d };
    format!("<mo form=\"{form}\" fence=\"true\" stretchy=\"true\" symmetric=\"true\">{}</mo>", esc(s))
}
/// One letter, sign or command by itself.
fn atom(t: &str, face: &str, first: bool) -> String {
    if t.starts_with("\\color") || t.starts_with("\\label") || matches!(t, "\\limits" | "\\nolimits" | "\\displaystyle" | "\\textstyle" | "\\nonumber" | "\\notag" | "\\hline") { return "<mrow></mrow>".into() }
    let c = t.chars().next().unwrap_or(' ');
    if !c.is_ascii() && t.chars().count() == 1 { return format!("<mi>{t}</mi>") }
    let inner = |s: &str| math::mathml(s, true).ok().and_then(|m| Some(m[m.find('>')? + 1..].strip_suffix("</math>")?.to_string()));
    let face = if c.is_ascii_alphanumeric() || c == '\\' { face } else { "" };
    let got = if !face.is_empty() { inner(&format!("\\{face}{{{t}}}")) } else if first || c.is_ascii_alphanumeric() { inner(t) } else { inner(&format!("a{t} a")).and_then(|m| Some(m.strip_prefix("<mi>a</mi>")?.strip_suffix("<mi>a</mi>")?.to_string())) };
    got.or_else(|| inner(t)).unwrap_or_else(|| format!("<mtext class=\"unknown\">{}</mtext>", esc(t)))
}

/// Slots without braces, `x_2` or `\frac12`, get them, so that more can be written into them.
fn loose(r: &Row, out: &mut Vec<(usize, char)>) {
    let mut inner = |x: &Row, slot: bool| { if slot && !x.braced { out.push((x.a, '{')) } loose(x, out); if slot && !x.braced { out.push((x.b, '}')) } };
    for x in &r.items { match &x.kind {
        Kind::Call { opt, args, .. } => for a in opt.iter().chain(args) { inner(a, true) },
        Kind::Script { low, high } => { let mut l: Vec<&Row> = low.iter().chain(high).collect(); l.sort_by_key(|r| r.a); for a in l { inner(a, true) } }
        Kind::Fence { body, .. } | Kind::Group(body) => inner(body, false),
        Kind::Grid { lines, .. } => for c in lines.iter().flatten() { inner(c, false) },
        _ => {}
    } }
}

/// { tex, block, at: [places], braces } → { html, tex, at }; what cannot be read says why.
pub fn view(tex: &str, block: bool, at: &[usize], braces: bool) -> R<Value> {
    let read = |c: Vec<char>| -> R<(Read, Row)> {
        let mut r = Read { c, i: 0 }; let mut lines = r.grid(End::All, 0)?; let end = r.c.len();
        let row = if lines.len() == 1 && lines[0].len() == 1 { lines.pop().unwrap().pop().unwrap() } else { Row { a: 0, b: end, braced: true, items: vec![Item { s: 0, e: end, kind: Kind::Grid { env: String::new(), spec: String::new(), lines } }] } };
        Ok((r, row))
    };
    let units = |c: &[char]| { let mut n = 0; let mut v: Vec<usize> = c.iter().map(|x| { let a = n; n += x.len_utf16(); a }).collect(); v.push(n); v };
    let (mut r, mut row) = read(tex.chars().collect())?; let mut at = at.to_vec();
    if braces {
        let mut put = vec![]; loose(&row, &mut put);
        if !put.is_empty() {
            let place = units(&r.c); let mut c = Vec::with_capacity(r.c.len() + put.len()); let mut k = 0;
            for i in 0..=r.c.len() { while k < put.len() && put[k].0 == i { c.push(put[k].1); k += 1 } if i < r.c.len() { c.push(r.c[i]) } }
            // A place at the end of a slot stays in it.
            for p in at.iter_mut() { *p += put.iter().filter(|(i, b)| if *b == '{' { place[*i] <= *p && place[*i] < *p } else { place[*i] < *p }).count() }
            (r, row) = read(c)?;
        }
    }
    let mut d = Draw { at: units(&r.c), c: &r.c, o: String::new(), block };
    d.row(&row, "");
    Ok(json!({ "html": format!("<math display=\"{}\">{}</math>", if block { "block" } else { "inline" }, d.o), "tex": r.c.iter().collect::<String>(), "at": at }))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn html(t: &str) -> String { view(t, true, &[], false).unwrap()["html"].as_str().unwrap().into() }
    #[test]
    fn every_part_says_where_it_stands() {
        let h = html("\\frac{a}{}+x_2");
        for w in ["<mfrac>", "data-a=\"6\" data-b=\"7\"", "class=\"r none\" data-a=\"9\" data-b=\"9\"", "<msub>", "data-s=\"11\" data-e=\"14\" data-m=\"12\""] { assert!(h.contains(w), "{w} in {h}") }
    }
    #[test]
    fn places_are_counted_as_the_page_counts_them() { assert!(html("\\text{가𝒳}x").contains("data-s=\"10\" data-e=\"11\"")); }
    #[test]
    fn slots_get_braces_and_the_caret_stays() {
        let v = view("x_2+\\frac12", true, &[3, 11], true).unwrap();
        assert_eq!(v["tex"], "x_{2}+\\frac{1}{2}"); assert_eq!(v["at"], json!([4, 16]));
        assert_eq!(view("x_\\alpha^2", true, &[], true).unwrap()["tex"], "x_{\\alpha}^{2}");
    }
    #[test]
    fn lines_columns_brackets_and_words() {
        let h = html("a &= b \\\\ &= c"); assert!(h.contains("class=\"pairs\"") && h.matches("<mtr>").count() == 2, "{h}");
        let h = html("\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\\\ \\end{pmatrix}"); assert_eq!((h.matches("<mtr>").count(), h.matches("<mtd").count()), (2, 4), "{h}");
        assert!(html("\\left\\{ x \\right.").contains(">{</mo>")); assert!(html("\\mathbb{R}").contains('ℝ')); assert!(html("\\sum_{i=1}^n x").contains("munderover")); assert!(html("a+b").contains("<mo>+</mo>"), "{}", html("a+b"));
        assert!(html("\\nothing").contains("unknown"));
    }
    #[test]
    fn what_is_wrong_is_said() {
        for (t, w) in [("\\frac{a", "}"), ("a}", "too many"), ("\\left( a", "right"), ("\\begin{pmatrix} a", "end"), ("x^", "missing"), ("\\sqrt", "missing"), ("\\", "alone")] { let e = view(t, true, &[], true).unwrap_err(); assert!(e.contains(w), "{t}: {e}") }
        assert!(view(&"{".repeat(5000), true, &[], false).is_err());
    }
    #[test]
    fn nothing_makes_it_fall_over() {
        let words = ["\\frac", "{", "}", "x", "^", "_", "&", "\\\\", "\\left(", "\\right)", "\\begin{pmatrix}", "\\end{pmatrix}", " ", "[", "]", "\\sqrt", "\\text{가}", "'", "$", "%\n"]; let mut seed = 7u32;
        for _ in 0..4000 { let mut t = String::new(); for _ in 0..9 { seed = seed.wrapping_mul(1664525).wrapping_add(1013904223); t += words[(seed >> 16) as usize % words.len()] } if let Ok(v) = view(&t, true, &[t.encode_utf16().count()], true) { let again = v["tex"].as_str().unwrap(); assert!(view(again, true, &[], true).is_ok(), "{t:?} → {again:?}"); } }
    }
}
