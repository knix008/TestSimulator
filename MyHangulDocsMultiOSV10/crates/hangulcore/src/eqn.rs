//! Equations: the script language of the format, set into letters, rules and paths.
use crate::font::{self, Seg};

#[derive(Clone, Debug)]
pub enum Part {
    /// A letter: font, x, base line y, size, slanted, bold.
    Letter { c: char, font: usize, x: f32, y: f32, size: f32, slant: bool, bold: bool, ink: Option<u32> },
    /// A filled or stroked outline (line width 0 = filled).
    Path(Vec<Seg>, f32, Option<u32>),
}
#[derive(Clone, Debug, Default)]
pub struct Set {
    pub w: f32,
    /// Above and below the base line.
    pub up: f32,
    pub down: f32,
    pub parts: Vec<Part>,
}
impl Set {
    fn shift(mut self, dx: f32, dy: f32) -> Set {
        for p in &mut self.parts {
            match p {
                Part::Letter { x, y, .. } => { *x += dx; *y += dy }
                Part::Path(v, ..) => v.iter_mut().for_each(|s| match s {
                    Seg::M(x, y) | Seg::L(x, y) => { *x += dx; *y += dy }
                    Seg::C(a, b, c, d, e, f) => { *a += dx; *c += dx; *e += dx; *b += dy; *d += dy; *f += dy }
                    Seg::Z => {}
                }),
            }
        }
        self
    }
    /// Puts another box in at (x, y); the size grows as needed.
    fn add(&mut self, b: Set, x: f32, y: f32) {
        self.up = self.up.max(b.up - y);
        self.down = self.down.max(b.down + y);
        self.w = self.w.max(x + b.w);
        self.parts.extend(b.shift(x, y).parts);
    }
    fn next(&mut self, b: Set) {
        let x = self.w;
        self.add(b, x, 0.0);
    }
    fn mid(&self) -> f32 {
        (self.up - self.down) / 2.0
    }
}

#[derive(Clone, Debug)]
enum Node {
    Row(Vec<Node>),
    Sym(char, Kind),
    Word(String, bool),
    Space(f32),
    Frac(Box<Node>, Box<Node>, bool),
    Script(Box<Node>, Option<Box<Node>>, Option<Box<Node>>),
    /// Limits above and below: the sign, below, above.
    Big(Box<Node>, Option<Box<Node>>, Option<Box<Node>>),
    Root(Option<Box<Node>>, Box<Node>),
    Fence(char, Box<Node>, char),
    Accent(&'static str, Box<Node>),
    /// Rows of cells; 0 centred, 1 left, 2 right, 3 aligned at "&".
    Grid(Vec<Vec<Node>>, u8, f32),
    Look(Look, Box<Node>),
    Arrow(char, Box<Node>, Box<Node>),
    Division(Box<Node>, Box<Node>, Box<Node>),
    Boxed(Box<Node>),
}
#[derive(Clone, Copy, Debug)]
enum Look {
    Roman,
    Italic,
    Bold,
    Color(u32),
    Size(f32),
}
#[derive(Clone, Copy, Debug, PartialEq)]
enum Kind {
    Var,
    Num,
    /// Stands between two terms with space around.
    Op,
    Punct,
    Large,
}

const WORDS: &[(&str, char)] = &[
    ("alpha", 'α'), ("beta", 'β'), ("gamma", 'γ'), ("delta", 'δ'), ("epsilon", 'ε'), ("zeta", 'ζ'), ("eta", 'η'), ("theta", 'θ'), ("iota", 'ι'), ("kappa", 'κ'), ("lambda", 'λ'), ("mu", 'μ'), ("nu", 'ν'), ("xi", 'ξ'), ("omicron", 'ο'), ("pi", 'π'), ("rho", 'ρ'), ("sigma", 'σ'), ("tau", 'τ'), ("upsilon", 'υ'), ("phi", 'φ'), ("chi", 'χ'), ("psi", 'ψ'), ("omega", 'ω'),
    ("ALPHA", 'Α'), ("BETA", 'Β'), ("GAMMA", 'Γ'), ("DELTA", 'Δ'), ("EPSILON", 'Ε'), ("ZETA", 'Ζ'), ("ETA", 'Η'), ("THETA", 'Θ'), ("IOTA", 'Ι'), ("KAPPA", 'Κ'), ("LAMBDA", 'Λ'), ("MU", 'Μ'), ("NU", 'Ν'), ("XI", 'Ξ'), ("OMICRON", 'Ο'), ("PI", 'Π'), ("RHO", 'Ρ'), ("SIGMA", 'Σ'), ("TAU", 'Τ'), ("UPSILON", 'Υ'), ("PHI", 'Φ'), ("CHI", 'Χ'), ("PSI", 'Ψ'), ("OMEGA", 'Ω'),
    ("vartheta", 'ϑ'), ("varpi", 'ϖ'), ("varsigma", 'ς'), ("varphi", 'ϕ'), ("varepsilon", 'ϵ'), ("varupsilon", 'ϒ'),
    ("aleph", 'ℵ'), ("hbar", 'ℏ'), ("imath", 'ı'), ("jmath", 'ȷ'), ("ell", 'ℓ'), ("liter", 'ℓ'), ("wp", '℘'), ("Re", 'ℜ'), ("Im", 'ℑ'), ("REIMAGE", 'ℜ'), ("IMAG", 'ℑ'), ("angstrom", 'Å'), ("mho", '℧'), ("CENTIGRADE", '℃'), ("FAHRENHEIT", '℉'),
    ("inf", '∞'), ("infinity", '∞'), ("infty", '∞'), ("partial", '∂'), ("nabla", '∇'), ("grad", '∇'), ("emptyset", '∅'), ("prime", '′'), ("deg", '°'), ("angle", '∠'), ("sangle", '∢'), ("msangle", '∡'), ("rtangle", '⊾'), ("bot", '⊥'), ("top", '⊤'), ("forall", '∀'), ("exist", '∃'), ("exists", '∃'), ("triangle", '△'), ("triangled", '▽'), ("lnot", '¬'), ("cdots", '⋯'), ("ldots", '…'), ("vdots", '⋮'), ("ddots", '⋱'), ("dagger", '†'), ("ddagger", '‡'), ("hund", '‰'), ("thou", '‱'), ("well", '#'), ("laplace", 'ℒ'), ("diamond", '◇'), ("dline", '‖'), ("bigcirc", '○'), ("star", '⋆'),
];
const OPS: &[(&str, char)] = &[
    ("times", '×'), ("div", '÷'), ("divide", '÷'), ("cdot", '·'), ("bullet", '•'), ("circ", '∘'), ("ast", '∗'), ("oplus", '⊕'), ("ominus", '⊖'), ("otimes", '⊗'), ("odot", '⊙'), ("oslash", '⊘'), ("plusminus", '±'), ("pm", '±'), ("minusplus", '∓'), ("mp", '∓'),
    ("leq", '≤'), ("le", '≤'), ("geq", '≥'), ("ge", '≥'), ("neq", '≠'), ("ne", '≠'), ("approx", '≈'), ("sim", '∼'), ("simeq", '≃'), ("cong", '≅'), ("equiv", '≡'), ("asymp", '≍'), ("doteq", '≐'), ("propto", '∝'), ("prec", '≺'), ("succ", '≻'), ("ll", '≪'), ("gg", '≫'), ("lll", '⋘'), ("ggg", '⋙'),
    ("in", '∈'), ("owns", '∋'), ("ni", '∋'), ("notin", '∉'), ("subset", '⊂'), ("supset", '⊃'), ("superset", '⊃'), ("subseteq", '⊆'), ("supseteq", '⊇'), ("nsubset", '⊄'), ("cup", '∪'), ("cap", '∩'), ("union", '∪'), ("inter", '∩'), ("smallunion", '∪'), ("smallinter", '∩'), ("sqcup", '⊔'), ("sqcap", '⊓'), ("sqsubset", '⊏'), ("sqsupset", '⊐'), ("sqsubseteq", '⊑'), ("sqsupseteq", '⊒'), ("uplus", '⊎'), ("vee", '∨'), ("lor", '∨'), ("wedge", '∧'), ("land", '∧'), ("xor", '⊻'), ("models", '⊨'), ("vdash", '⊢'), ("dashv", '⊣'), ("perp", '⊥'), ("parallel", '∥'), ("therefore", '∴'), ("because", '∵'),
    ("rarrow", '→'), ("larrow", '←'), ("lrarrow", '↔'), ("uparrow", '↑'), ("downarrow", '↓'), ("udarrow", '↕'), ("RARROW", '⇒'), ("LARROW", '⇐'), ("LRARROW", '⇔'), ("UPARROW", '⇑'), ("DOWNARROW", '⇓'), ("UDARROW", '⇕'), ("to", '→'), ("mapsto", '↦'), ("hookleft", '↩'), ("hookright", '↪'), ("nwarrow", '↖'), ("nearrow", '↗'), ("searrow", '↘'), ("swarrow", '↙'), ("vert", '|'), ("backslash", '\\'), ("setminus", '∖'),
];
const LARGE: &[(&str, char)] = &[
    ("sum", '∑'), ("smallsum", '∑'), ("prod", '∏'), ("smallprod", '∏'), ("coprod", '∐'), ("smcoprod", '∐'), ("int", '∫'), ("smallint", '∫'), ("dint", '∬'), ("iint", '∬'), ("tint", '∭'), ("iiint", '∭'), ("oint", '∮'), ("smalloint", '∮'), ("odint", '∯'), ("otint", '∰'), ("bigcup", '⋃'), ("bigcap", '⋂'), ("bigsqcup", '⨆'), ("bigvee", '⋁'), ("bigwedge", '⋀'), ("bigoplus", '⨁'), ("bigotimes", '⨂'), ("bigodot", '⨀'), ("biguplus", '⨄'),
];
const NAMES: &[&str] = &["sin", "cos", "tan", "cot", "sec", "cosec", "csc", "arcsin", "arccos", "arctan", "sinh", "cosh", "tanh", "coth", "log", "ln", "lg", "exp", "det", "dim", "ker", "mod", "gcd", "arg", "hom", "deg", "if", "for", "and", "Pr", "arc"];
const ACCENTS: &[&str] = &["hat", "widehat", "check", "tilde", "widetilde", "acute", "grave", "dot", "ddot", "bar", "overline", "vec", "dyad", "under", "underline", "arch", "ul", "ol", "underbrace", "overbrace", "strike", "not"];

/// Words that begin with a command and are another.
const KNOWN: &[&str] = &["boldsymbol"];

struct Parser {
    s: Vec<char>,
    at: usize,
    deep: usize,
}
#[derive(Clone, Debug, PartialEq)]
enum Tok {
    Word(String),
    Quoted(String),
    Ch(char),
    End,
}
impl Parser {
    fn peek(&mut self) -> Tok {
        let at = self.at;
        let t = self.take();
        self.at = at;
        t
    }
    fn take(&mut self) -> Tok {
        while self.s.get(self.at).is_some_and(|c| c.is_whitespace()) {
            self.at += 1;
        }
        let Some(&c) = self.s.get(self.at) else { return Tok::End };
        self.at += 1;
        if c == '"' {
            let from = self.at;
            while self.s.get(self.at).is_some_and(|c| *c != '"') {
                self.at += 1;
            }
            let t = self.s[from..self.at].iter().collect();
            self.at += 1;
            return Tok::Quoted(t);
        }
        if c.is_ascii_alphabetic() || c == '\\' && self.s.get(self.at).is_some_and(|c| c.is_ascii_alphabetic()) {
            let from = if c == '\\' { self.at } else { self.at - 1 };
            while self.s.get(self.at).is_some_and(|c| c.is_ascii_alphabetic()) {
                self.at += 1;
            }
            return Tok::Word(self.s[from..self.at].iter().collect());
        }
        Tok::Ch(c)
    }
    fn is(&mut self, w: &str) -> bool {
        matches!(self.peek(), Tok::Word(x) if x.eq_ignore_ascii_case(w))
    }

    /// Terms until a closing brace, "#", "&", or the word `stop`.
    fn row(&mut self, stop: &[&str]) -> Node {
        let mut v: Vec<Node> = vec![];
        self.deep += 1;
        if self.deep > 60 {
            self.at = self.s.len();
        }
        loop {
            match self.peek() {
                Tok::End | Tok::Ch('}') | Tok::Ch('#') | Tok::Ch('&') => break,
                Tok::Word(w) if stop.iter().any(|s| w.eq_ignore_ascii_case(s)) => break,
                Tok::Word(w) if ["over", "atop", "choose", "binom"].contains(&w.to_ascii_lowercase().as_str()) && !(w == "binom" && (v.is_empty() || self.two_groups())) => {
                    self.take();
                    let a = v.pop().unwrap_or(Node::Row(vec![]));
                    let b = self.term(stop);
                    v.push(match w.to_ascii_lowercase().as_str() {
                        "over" => Node::Frac(Box::new(a), Box::new(b), true),
                        "atop" => Node::Frac(Box::new(a), Box::new(b), false),
                        _ => Node::Fence('(', Box::new(Node::Frac(Box::new(a), Box::new(b), false)), ')'),
                    });
                }
                _ => {
                    let t = self.term(stop);
                    v.push(t);
                }
            }
        }
        self.deep -= 1;
        if v.len() == 1 { v.pop().unwrap() } else { Node::Row(v) }
    }
    /// Whether the word ahead has two groups of its own: "binom {n} {k}", not "n binom k".
    fn two_groups(&mut self) -> bool {
        let at = self.at;
        self.take();
        let two = self.peek() == Tok::Ch('{') && { self.group(); self.peek() == Tok::Ch('{') };
        self.at = at;
        two
    }
    /// One term with its sub- and superscripts.
    fn term(&mut self, stop: &[&str]) -> Node {
        // Scripts at the left come first: "LSUB{a} LSUP{b} X".
        let (mut below, mut above) = (None, None);
        while let Tok::Word(w) = self.peek() {
            if w.eq_ignore_ascii_case("lsub") { self.take(); below = Some(Box::new(self.part(stop))) }
            else if w.eq_ignore_ascii_case("lsup") { self.take(); above = Some(Box::new(self.part(stop))) }
            else { break }
        }
        if below.is_some() || above.is_some() {
            let left = Node::Script(Box::new(Node::Row(vec![])), below, above);
            return Node::Row(vec![left, self.term(stop)]);
        }
        let base = self.atom(stop);
        let limits = matches!(&base, Node::Sym(_, Kind::Large)) || matches!(&base, Node::Word(w, _) if ["lim", "Lim", "max", "min", "sup", "inf"].contains(&&w[..])) || matches!(&base, Node::Big(..) | Node::Accent("overbrace" | "underbrace", _));
        let (mut down, mut up) = (None, None);
        let mut stacked = false;
        loop {
            match self.peek() {
                Tok::Ch('_') => { self.take(); down = Some(Box::new(self.part(stop))) }
                Tok::Ch('^') => { self.take(); up = Some(Box::new(self.part(stop))) }
                Tok::Word(w) if w == "sub" => { self.take(); down = Some(Box::new(self.part(stop))) }
                Tok::Word(w) if w == "sup" => { self.take(); up = Some(Box::new(self.part(stop))) }
                Tok::Word(w) if w == "from" => { self.take(); stacked = true; down = Some(Box::new(self.part(stop))) }
                Tok::Word(w) if w == "to" && stacked => { self.take(); up = Some(Box::new(self.part(stop))) }
                Tok::Ch('\'') if !limits => {
                    self.take();
                    let mark = Node::Sym('′', Kind::Var);
                    up = Some(Box::new(match up { Some(u) => Node::Row(vec![*u, mark]), None => mark }));
                }
                _ => break,
            }
        }
        if down.is_none() && up.is_none() {
            return base;
        }
        let side = matches!(&base, Node::Sym(c, _) if ('∫'..='∰').contains(c));
        if (limits || stacked) && !side { Node::Big(Box::new(base), down, up) } else { Node::Script(Box::new(base), down, up) }
    }
    /// What a script or a function takes: one atom, with a sign in front if there is one.
    fn part(&mut self, stop: &[&str]) -> Node {
        if let Tok::Ch(c @ ('-' | '+')) = self.peek() {
            self.take();
            let a = self.atom(stop);
            return Node::Row(vec![Node::Sym(if c == '-' { '−' } else { c }, Kind::Var), a]);
        }
        self.atom(stop)
    }
    fn group(&mut self) -> Node {
        if self.peek() == Tok::Ch('{') {
            self.take();
            let r = self.lines(0);
            if self.peek() == Tok::Ch('}') {
                self.take();
            }
            return r;
        }
        self.atom(&[])
    }
    /// Rows parted by "#", cells by "&"; a single one stays what it is.
    fn lines(&mut self, how: u8) -> Node {
        let g = self.cells();
        if g.len() == 1 && g[0].len() == 1 {
            return g.into_iter().next().unwrap().pop().unwrap();
        }
        let how = if how == 0 && g.iter().any(|r| r.len() > 1) { 3 } else { how };
        Node::Grid(g, how, 0.35)
    }
    fn cells(&mut self) -> Vec<Vec<Node>> {
        let mut g = vec![vec![]];
        loop {
            let c = self.row(&[]);
            g.last_mut().unwrap().push(c);
            match self.peek() {
                Tok::Ch('#') => { self.take(); g.push(vec![]) }
                Tok::Ch('&') => { self.take(); }
                _ => return g,
            }
        }
    }
    fn grid(&mut self) -> Vec<Vec<Node>> {
        if self.peek() != Tok::Ch('{') {
            return vec![vec![self.atom(&[])]];
        }
        self.take();
        let g = self.cells();
        if self.peek() == Tok::Ch('}') {
            self.take();
        }
        g
    }
    fn fence(&mut self) -> char {
        match self.take() {
            Tok::Ch('.') | Tok::End => ' ',
            Tok::Ch('|') => if self.s.get(self.at) == Some(&'|') { self.at += 1; '‖' } else { '|' },
            Tok::Ch('<') => '⟨',
            Tok::Ch('>') => '⟩',
            Tok::Ch(c) => c,
            Tok::Word(w) => match &w.to_ascii_lowercase()[..] { "lbrace" => '{', "rbrace" => '}', "lceil" => '⌈', "rceil" => '⌉', "lfloor" => '⌊', "rfloor" => '⌋', "langle" => '⟨', "rangle" => '⟩', "none" => ' ', _ => '|' },
            Tok::Quoted(_) => ' ',
        }
    }

    fn atom(&mut self, stop: &[&str]) -> Node {
        match self.take() {
            Tok::End => Node::Row(vec![]),
            Tok::Quoted(s) => Node::Word(s, true),
            Tok::Ch(c) => self.sign(c),
            Tok::Word(w) => self.word(w, stop),
        }
    }
    fn sign(&mut self, c: char) -> Node {
        let next = self.s.get(self.at).copied().unwrap_or(' ');
        let two = |p: &mut Parser, r: char| { p.at += 1; Node::Sym(r, Kind::Op) };
        if c == '<' && self.s.get(self.at + 1) == Some(&'>') && matches!(next, '-' | '=') {
            self.at += 2;
            return Node::Sym(if next == '-' { '↔' } else { '⇔' }, Kind::Op);
        }
        match (c, next) {
            ('{', _) => {
                self.at -= 1;
                self.group()
            }
            ('~', _) => Node::Space(0.33),
            ('`', _) => Node::Space(0.08),
            ('+', '-') => two(self, '±'),
            ('-', '+') => two(self, '∓'),
            ('-', '>') => two(self, '→'),
            ('<', '-') => two(self, '←'),
            ('<', '=') => two(self, '≤'),
            ('>', '=') => two(self, '≥'),
            ('!', '=') => two(self, '≠'),
            ('=', '=') => two(self, '≡'),
            ('<', '<') => two(self, '≪'),
            ('>', '>') => two(self, '≫'),
            ('=', '>') => two(self, '⇒'),
            ('-', _) => Node::Sym('−', Kind::Op),
            ('*', _) => Node::Sym('∗', Kind::Op),
            ('+' | '=' | '<' | '>', _) => Node::Sym(c, Kind::Op),
            ('0'..='9', _) => {
                let mut s = c.to_string();
                while let Some(d) = self.s.get(self.at).filter(|d| d.is_ascii_digit() || **d == '.' && self.s.get(self.at + 1).is_some_and(|c| c.is_ascii_digit())) {
                    s.push(*d);
                    self.at += 1;
                }
                if s.len() == 1 { Node::Sym(c, Kind::Num) } else { Node::Word(s, true) }
            }
            (',' | ';' | ':', _) => Node::Sym(c, Kind::Punct),
            ('(' | '[' | ')' | ']' | '|' | '/' | '!' | '.' | '\'' | '%' | '?' | '@' | '$', _) => Node::Sym(if c == '\'' { '′' } else { c }, Kind::Num),
            ('}', _) => Node::Row(vec![]),
            _ => Node::Sym(c, if c.is_alphabetic() && !crate::model::lang_of(c).eq(&0) { Kind::Var } else if "×÷±∓≤≥≠≡→←⇒⇔↔∈⊂∪∩≈".contains(c) { Kind::Op } else { Kind::Num }),
        }
    }
    fn word(&mut self, mut w: String, stop: &[&str]) -> Node {
        if let Some(n) = self.part_of(&w).filter(|_| !KNOWN.contains(&&w[..]) && !ACCENTS.contains(&&w[..]) && !NAMES.contains(&&w[..])) {
            self.at -= w.len() - n;
            w.truncate(n);
        }
        let low = w.to_ascii_lowercase();
        let b = |n: Node| Box::new(n);
        match &low[..] {
            "sqrt" => {
                let x = self.group();
                if self.is("of") {
                    self.take();
                    let y = self.group();
                    return Node::Root(Some(b(x)), b(y));
                }
                return Node::Root(None, b(x));
            }
            "root" => {
                let n = self.group();
                if self.is("of") {
                    self.take();
                }
                let y = self.group();
                return Node::Root(Some(b(n)), b(y));
            }
            "frac" => { let (x, y) = (self.group(), self.group()); return Node::Frac(b(x), b(y), true) }
            "binom" => { let (x, y) = (self.group(), self.group()); return Node::Fence('(', b(Node::Frac(b(x), b(y), false)), ')') }
            "left" => {
                let l = self.fence();
                let x = self.row(&["right"]);
                // Lines may be broken inside brackets too.
                let mut rows = vec![vec![x]];
                while matches!(self.peek(), Tok::Ch('#' | '&')) {
                    if self.take() == Tok::Ch('#') { rows.push(vec![]) }
                    let c = self.row(&["right"]);
                    rows.last_mut().unwrap().push(c);
                }
                let x = if rows.len() == 1 && rows[0].len() == 1 { rows.pop().unwrap().pop().unwrap() } else { Node::Grid(rows, 0, 0.35) };
                let r = if self.is("right") { self.take(); self.fence() } else { ' ' };
                return Node::Fence(l, b(x), r);
            }
            "right" => { self.fence(); return Node::Row(vec![]) }
            "matrix" => return Node::Grid(self.grid(), 0, 0.8),
            "pmatrix" => return Node::Fence('(', b(Node::Grid(self.grid(), 0, 0.8)), ')'),
            "bmatrix" => return Node::Fence('[', b(Node::Grid(self.grid(), 0, 0.8)), ']'),
            "dmatrix" | "vmatrix" => return Node::Fence('|', b(Node::Grid(self.grid(), 0, 0.8)), '|'),
            "cases" => return Node::Fence('{', b(Node::Grid(self.grid(), 1, 0.8)), ' '),
            "pile" | "cpile" => return Node::Grid(self.grid(), 0, 0.35),
            "lpile" => return Node::Grid(self.grid(), 1, 0.35),
            "rpile" => return Node::Grid(self.grid(), 2, 0.35),
            "eqalign" => return Node::Grid(self.grid(), 3, 0.35),
            "rm" => { let x = self.scope(stop); return Node::Look(Look::Roman, b(x)) }
            "it" => { let x = self.scope(stop); return Node::Look(Look::Italic, b(x)) }
            "bold" => { let x = self.scope(stop); return Node::Look(Look::Bold, b(x)) }
            "rmbold" | "bfrm" => { let x = self.scope(stop); return Node::Look(Look::Roman, b(Node::Look(Look::Bold, b(x)))) }
            "color" => {
                let from = self.at;
                let _ = self.group();
                let v: Vec<u32> = self.s[from..self.at].iter().collect::<String>().split(|c: char| !c.is_ascii_digit()).filter_map(|x| x.parse().ok()).collect();
                let x = self.group();
                return Node::Look(Look::Color(crate::model::rgb(*v.first().unwrap_or(&0) & 255, *v.get(1).unwrap_or(&0) & 255, *v.get(2).unwrap_or(&0) & 255)), b(x));
            }
            "size" => {
                let n = match self.take() { Tok::Ch(c) => { let Node::Word(s, _) = self.sign(c) else { return Node::Row(vec![]) }; s.parse().unwrap_or(10.0) } _ => 10.0 };
                let x = self.group();
                return Node::Look(Look::Size(n * 100.0), b(x));
            }
            "box" | "boxed" => { let x = self.group(); return Node::Boxed(b(x)) }
            "rel" | "buildrel" => {
                let a = match self.take() { Tok::Word(w) => find(OPS, &w).unwrap_or('→'), Tok::Ch('-') => { self.take(); '→' } Tok::Ch('<') => { self.take(); '←' } _ => '→' };
                let (x, y) = (self.group(), if self.peek() == Tok::Ch('{') { self.group() } else { Node::Row(vec![]) });
                return Node::Arrow(a, b(x), b(y));
            }
            "longdiv" => { let (x, y, z) = (self.group(), self.group(), self.group()); return Node::Division(b(x), b(y), b(z)) }
            "ladder" | "sladder" => { let g = self.grid(); return Node::Grid(g, 1, 0.35) }
            "bigg" | "big" => { let c = self.fence(); return Node::Fence(c, b(Node::Space(-2.0)), ' ') }
            "lim" => return Node::Word(w, false),
            "max" | "min" => return Node::Word(low, false),
            "quad" => return Node::Space(1.0),
            "lbrace" => return Node::Sym('{', Kind::Num),
            "rbrace" => return Node::Sym('}', Kind::Num),
            // "OF" is oxygen and fluorine.
            "over" | "atop" => return Node::Row(vec![]),
            "of" | "from" if w == low => return Node::Row(vec![]),
            _ => {}
        }
        if let Some(a) = ACCENTS.iter().find(|a| **a == w) {
            let x = self.group();
            // What the brace says stands over or under it.
            if a.ends_with("brace") && self.peek() == Tok::Ch('{') {
                let y = Some(b(self.group()));
                let x = b(Node::Accent(a, b(x)));
                return if *a == "overbrace" { Node::Big(x, None, y) } else { Node::Big(x, y, None) };
            }
            return Node::Accent(a, b(x));
        }
        // Names count in any case, except Greek letters, whose case says which one.
        if let Some(c) = find(LARGE, &w).or_else(|| find(LARGE, &low)) {
            return Node::Sym(c, Kind::Large);
        }
        if let Some(c) = find(WORDS, &w) {
            return Node::Sym(c, Kind::Var);
        }
        if let Some(c) = find(OPS, &w) {
            return Node::Sym(c, Kind::Op);
        }
        if NAMES.contains(&&w[..]) {
            return Node::Word(w, true);
        }
        if w.len() > 1 {
            // A Greek letter with a capital: Gamma. Or an unknown word such as "2ab": letters.
            if w.chars().next().unwrap().is_uppercase() {
                if let Some(c) = find(WORDS, &w.to_ascii_uppercase()).filter(|_| w[1..] == low[1..]) {
                    return Node::Sym(c, Kind::Var);
                }
            }
            if low == w.to_ascii_uppercase().to_ascii_lowercase() && w.chars().all(|c| c.is_uppercase()) && w.len() > 2 {
                if let Some(c) = find(WORDS, &low).or_else(|| find(OPS, &low)) {
                    return Node::Sym(c, Kind::Op);
                }
            }
        }
        if w.chars().count() == 1 { Node::Sym(w.chars().next().unwrap(), Kind::Var) } else { Node::Word(w, false) }
    }
    /// "rm" and its like hold until the end of the group.
    fn scope(&mut self, stop: &[&str]) -> Node {
        if self.peek() == Tok::Ch('{') {
            return self.group();
        }
        self.row(stop)
    }
    /// A command written together with what follows it: "rmCH", "itx", "simZ". The rest is read again.
    fn part_of(&mut self, w: &str) -> Option<usize> {
        let known = |s: &str| find(OPS, s).is_some() || find(WORDS, s).is_some() || find(LARGE, s).is_some();
        // "subseteq" is a word of its own, not "subset" and "eq".
        if known(w) { return None }
        if let Some(n) = ["rmbold", "bold", "rm", "it"].iter().find(|k| w.len() > k.len() && w.starts_with(**k)).map(|k| k.len()) {
            return Some(n);
        }
        (3..w.len()).rev().find(|n| known(&w[..*n]) && w[..*n].chars().all(|c| c.is_ascii_lowercase()) && (w[*n..].starts_with(|c: char| c.is_ascii_uppercase()) || *n > 3 && find(OPS, &w[..*n]).is_some()))
    }
}
fn find(list: &[(&str, char)], w: &str) -> Option<char> {
    list.iter().find(|x| x.0 == w).map(|x| x.1)
}

#[derive(Clone, Copy)]
struct Style {
    size: f32,
    /// None: variables slanted, words upright.
    slant: Option<bool>,
    bold: bool,
    small: bool,
}
const FACE: &str = "Times New Roman";

fn letter(c: char, st: Style, slant: bool) -> Set {
    // Drawn, not taken from a font: many have "<" as narrow as a bracket and the prime as wide as a letter.
    let em = st.size;
    let thin = (em * if st.bold { 0.075 } else { 0.05 }).max(20.0);
    let path = |v: Vec<Seg>, t: f32, w: f32| Set { w: w * em, up: em * 0.72, down: em * 0.21, parts: vec![Part::Path(v, t, None)] };
    match c {
        '<' | '>' => {
            let (a, b) = if c == '<' { (0.52, 0.06) } else { (0.06, 0.52) };
            return path(vec![Seg::M(a * em, -0.48 * em), Seg::L(b * em, -0.25 * em), Seg::L(a * em, -0.02 * em)], thin, 0.58);
        }
        '′' => return path(vec![Seg::M(0.17 * em, -0.7 * em), Seg::L(0.08 * em, -0.42 * em)], thin * 1.5, 0.24),
        _ => {}
    }
    let (f, a) = font::with(|b| b.pick(FACE, st.bold, slant, c)).unwrap_or((0, 0.5));
    let own = font::get(f);
    let fake = slant && !own.as_ref().is_some_and(|f| f.italic);
    let w = a * st.size;
    Set { w: w + if fake { 0.04 * st.size } else { 0.0 }, up: st.size * 0.72, down: st.size * 0.21, parts: vec![Part::Letter { c, font: f, x: 0.0, y: 0.0, size: st.size, slant: fake, bold: st.bold, ink: None }] }
}
fn rule(x: f32, y: f32, w: f32, t: f32) -> Part {
    Part::Path(vec![Seg::M(x, y - t / 2.0), Seg::L(x + w, y - t / 2.0), Seg::L(x + w, y + t / 2.0), Seg::L(x, y + t / 2.0), Seg::Z], 0.0, None)
}
/// Height of the axis fractions and operators are centred on.
fn axis(size: f32) -> f32 {
    size * 0.25
}

fn build(n: &Node, st: Style) -> Set {
    let em = st.size;
    let thin = (em * 0.045).max(20.0);
    match n {
        Node::Row(v) => {
            let mut s = Set::default();
            for (i, x) in v.iter().enumerate() {
                let mut b = build(x, st);
                if let Node::Sym(_, k) = x {
                    let unary = i > 0 && matches!(v[i - 1], Node::Sym(_, Kind::Op | Kind::Punct) | Node::Sym('(' | '[', _));
                    let pad = match k { Kind::Op if !unary && !st.small => 0.2 * em, Kind::Large => 0.08 * em, _ => 0.0 };
                    let after = match k { Kind::Punct => 0.17 * em, _ => pad };
                    if pad + after > 0.0 {
                        b = b.shift(pad, 0.0);
                        b.w += pad + after;
                    }
                }
                if let (Node::Word(w, _), true) = (x, i > 0) {
                    if NAMES.contains(&&w[..]) {
                        s.w += 0.12 * em;
                    }
                }
                if let (Node::Big(name, ..), true) = (x, i + 1 < v.len()) {
                    if matches!(&**name, Node::Word(..)) {
                        b.w += 0.17 * em;
                    }
                }
                if let (Node::Word(w, _), true) = (x, i + 1 < v.len()) {
                    if NAMES.contains(&&w[..]) {
                        b.w += 0.12 * em;
                    }
                }
                s.next(b);
            }
            if v.is_empty() {
                s.up = em * 0.72;
                s.down = em * 0.2;
            }
            s
        }
        Node::Space(k) => Set { w: (k * em).max(0.0), up: if *k < 0.0 { em * 1.0 } else { em * 0.72 }, down: if *k < 0.0 { em * 0.5 } else { em * 0.2 }, parts: vec![] },
        Node::Sym(c, Kind::Large) => {
            let k = if st.small { 1.1 } else if ('∫'..='∰').contains(c) { 1.7 } else { 1.45 };
            let mut s = letter(*c, Style { size: em * k, ..st }, false);
            let (up, down) = ink(&s);
            let dy = (up - down) / 2.0 - axis(em);
            s = s.shift(0.0, dy);
            (s.up, s.down) = (up - dy, down + dy);
            s
        }
        Node::Sym(c, k) => {
            let slant = match st.slant { Some(v) => v && *k == Kind::Var, None => *k == Kind::Var && (c.is_alphabetic() && !('Α'..='Ω').contains(c)) && crate::model::lang_of(*c) != 0 };
            letter(*c, st, slant)
        }
        Node::Word(w, upright) => {
            let mut s = Set { up: em * 0.72, down: em * 0.2, ..Default::default() };
            let up = *upright || NAMES.contains(&&w[..]) || ["lim", "Lim", "max", "min"].contains(&&w[..]);
            for c in w.chars() {
                s.next(letter(c, st, st.slant.unwrap_or(!up) && !up && c.is_ascii_alphabetic()));
            }
            s
        }
        Node::Look(l, x) => {
            let st = match l {
                Look::Roman => Style { slant: Some(false), ..st },
                Look::Italic => Style { slant: Some(true), ..st },
                Look::Bold => Style { bold: true, ..st },
                Look::Size(v) => Style { size: *v, ..st },
                Look::Color(_) => st,
            };
            let mut b = build(x, st);
            if let Look::Color(c) = l {
                for p in &mut b.parts {
                    let (Part::Letter { ink, .. } | Part::Path(_, _, ink)) = p;
                    ink.get_or_insert(*c);
                }
            }
            b
        }
        Node::Frac(a, b, line) => {
            let inner = if st.small { Style { size: em * 0.85, ..st } } else { st };
            let (a, b) = (build(a, inner), build(b, inner));
            let w = a.w.max(b.w) + em * 0.16;
            let ax = axis(em);
            let gap = em * 0.12;
            let mut s = Set { w, ..Default::default() };
            let (xa, xb) = ((w - a.w) / 2.0, (w - b.w) / 2.0);
            let (ya, yb) = (-(ax + gap + a.down), -ax + gap + b.up);
            s.add(a, xa, ya);
            s.add(b, xb, yb);
            if *line {
                s.parts.push(rule(em * 0.03, -ax, w - em * 0.06, thin));
            }
            let mut s = s.shift(em * 0.13, 0.0);
            s.w = w + em * 0.32;
            s
        }
        Node::Script(b, down, up) => {
            let base = build(b, st);
            let tiny = Style { size: (em * 0.65).max(300.0), small: true, ..st };
            let mut s = base.clone();
            let x = base.w + em * 0.03;
            let tall = base.up > em * 0.9;
            if let Some(u) = up {
                let u = build(u, tiny);
                let y = if tall { base.up - tiny.size * 0.45 } else { em * 0.42 }.max(u.down + em * 0.2);
                s.add(u, x, -y);
            }
            if let Some(d) = down {
                let d = build(d, tiny);
                let y = if base.down > em * 0.4 { base.down - tiny.size * 0.1 } else { em * 0.2 };
                // An integral leans: its lower limit stands further left.
                let back = if matches!(&**b, Node::Sym(c, Kind::Large) if ('∫'..='∰').contains(c)) { em * 0.3 } else { 0.0 };
                s.add(d, x - back, y);
            }
            s.w += em * 0.03;
            s
        }
        Node::Big(b, down, up) => {
            let base = build(b, st);
            let tiny = Style { size: (em * 0.65).max(300.0), small: true, ..st };
            let d = down.as_ref().map(|n| build(n, tiny));
            let u = up.as_ref().map(|n| build(n, tiny));
            let w = base.w.max(d.as_ref().map_or(0.0, |b| b.w)).max(u.as_ref().map_or(0.0, |b| b.w));
            let (bu, bd) = (base.up, base.down);
            let mut s = Set::default();
            let x = (w - base.w) / 2.0;
            s.add(base, x, 0.0);
            if let Some(u) = u {
                let (x, y) = ((w - u.w) / 2.0, bu + em * 0.08 + u.down);
                s.add(u, x, -y);
            }
            if let Some(d) = d {
                let (x, y) = ((w - d.w) / 2.0, bd + em * 0.08 + d.up);
                s.add(d, x, y);
            }
            s.w = w;
            s
        }
        Node::Root(n, x) => {
            let b = build(x, st);
            let (up, down) = (b.up + em * 0.15, b.down + em * 0.03);
            let mut s = Set::default();
            let mut x0 = 0.0;
            let h = up + down;
            if let Some(n) = n {
                let i = build(n, Style { size: em * 0.55, small: true, ..st });
                x0 = (i.w - em * 0.25).max(0.0);
                let y = -(up - h * 0.45 + i.down);
                s.add(i, 0.0, y.min(-em * 0.35));
            }
            let sw = em * 0.8;
            let bw = b.w;
            s.parts.push(Part::Path(vec![Seg::M(x0 + sw * 0.25, down - h * 0.38), Seg::L(x0 + sw * 0.4, down - h * 0.45), Seg::L(x0 + sw * 0.62, down), Seg::L(x0 + sw * 0.95, -up), Seg::L(x0 + sw + bw + em * 0.08, -up)], thin, None));
            s.add(b, x0 + sw + em * 0.04, 0.0);
            s.up = s.up.max(up + em * 0.05);
            s.down = s.down.max(down);
            s.w = x0 + sw + bw + em * 0.2;
            s
        }
        Node::Fence(l, x, r) => {
            let b = build(x, st);
            let ax = axis(em);
            // The brackets are as far above the axis as below it.
            let half = (b.up - ax).max(b.down + ax).max(em * 0.5) + em * 0.06;
            let mut s = Set::default();
            for (i, c) in [*l, *r].into_iter().enumerate() {
                let f = bracket(c, half * 2.0, em, thin);
                let x = s.w;
                s.add(f, x, half - ax);
                if i == 0 {
                    let x = s.w + em * 0.05;
                    s.add(b.clone(), x, 0.0);
                    s.w += em * 0.05;
                }
            }
            s
        }
        Node::Accent(kind, x) => {
            let b = build(x, st);
            let mut s = b.clone();
            let y = -(ink(&b).0.max(em * 0.45) + em * 0.1);
            let (w, cx) = (b.w, b.w / 2.0);
            let wide = w.max(em * 0.35);
            let line = |v: Vec<Seg>| Part::Path(v, thin, None);
            let dot = |x: f32, y: f32| { let r = em * 0.05; let k = r * 0.55; Part::Path(vec![Seg::M(x - r, y), Seg::C(x - r, y - k, x - k, y - r, x, y - r), Seg::C(x + k, y - r, x + r, y - k, x + r, y), Seg::C(x + r, y + k, x + k, y + r, x, y + r), Seg::C(x - k, y + r, x - r, y + k, x - r, y), Seg::Z], 0.0, None) };
            let mut over = 0.2 * em;
            match *kind {
                "hat" | "widehat" => { let d = (wide * 0.35).min(em * 0.6); s.parts.push(line(vec![Seg::M(cx - d, y), Seg::L(cx, y - em * 0.15), Seg::L(cx + d, y)])) }
                "check" => { let d = em * 0.18; s.parts.push(line(vec![Seg::M(cx - d, y - em * 0.15), Seg::L(cx, y), Seg::L(cx + d, y - em * 0.15)])) }
                "tilde" | "widetilde" => { let d = (wide * 0.42).min(em * 0.7); s.parts.push(line(vec![Seg::M(cx - d, y - em * 0.02), Seg::C(cx - d * 0.4, y - em * 0.22, cx + d * 0.4, y + em * 0.12, cx + d, y - em * 0.1)])) }
                "acute" => s.parts.push(line(vec![Seg::M(cx - em * 0.05, y), Seg::L(cx + em * 0.1, y - em * 0.18)])),
                "grave" => s.parts.push(line(vec![Seg::M(cx + em * 0.05, y), Seg::L(cx - em * 0.1, y - em * 0.18)])),
                "dot" => s.parts.push(dot(cx, y - em * 0.04)),
                "ddot" => { s.parts.push(dot(cx - em * 0.11, y - em * 0.04)); s.parts.push(dot(cx + em * 0.11, y - em * 0.04)) }
                "bar" | "overline" | "ol" => { s.parts.push(rule(em * 0.03, y, w - em * 0.06, thin)); over = 0.12 * em }
                "vec" | "dyad" => {
                    let (a, e) = (cx - wide / 2.0, cx + wide / 2.0);
                    let yy = y - em * 0.05;
                    s.parts.push(line(vec![Seg::M(a, yy), Seg::L(e, yy)]));
                    s.parts.push(line(vec![Seg::M(e - em * 0.12, yy - em * 0.09), Seg::L(e, yy), Seg::L(e - em * 0.12, yy + em * 0.09)]));
                    if *kind == "dyad" {
                        s.parts.push(line(vec![Seg::M(a + em * 0.12, yy - em * 0.09), Seg::L(a, yy), Seg::L(a + em * 0.12, yy + em * 0.09)]));
                    }
                }
                "arch" => s.parts.push(line(vec![Seg::M(cx - wide / 2.0, y), Seg::C(cx - wide * 0.25, y - em * 0.25, cx + wide * 0.25, y - em * 0.25, cx + wide / 2.0, y)])),
                "under" | "underline" | "ul" => { s.parts.push(rule(em * 0.03, b.down + em * 0.05, w - em * 0.06, thin)); s.down += em * 0.12; over = 0.0 }
                "overbrace" | "underbrace" => {
                    let f = if *kind == "overbrace" { -1.0 } else { 1.0 };
                    let y = if f < 0.0 { y } else { b.down + em * 0.08 };
                    let q = em * 0.12 * f;
                    s.parts.push(line(vec![Seg::M(0.0, y), Seg::C(0.0, y + q * 1.4, cx * 0.3, y + q, cx * 0.6, y + q), Seg::C(cx * 0.9, y + q, cx, y + q, cx, y + 2.0 * q), Seg::C(cx, y + q, cx * 1.1, y + q, cx * 1.4, y + q), Seg::C(w - cx * 0.3, y + q, w, y + q * 1.4, w, y)]));
                    if f > 0.0 { s.down += em * 0.35; over = 0.0 } else { over = 0.35 * em }
                }
                _ => { s.parts.push(line(vec![Seg::M(cx - w * 0.4, b.down), Seg::L(cx + w * 0.4, -b.up)])); over = 0.0 }
            }
            if over > 0.0 {
                s.up = s.up.max(-y + over);
            }
            s
        }
        Node::Grid(rows, how, gap) => {
            let inner = if st.small { Style { size: em, ..st } } else { st };
            let g: Vec<Vec<Set>> = rows.iter().map(|r| r.iter().map(|c| build(c, inner)).collect()).collect();
            let cols = g.iter().map(|r| r.len()).max().unwrap_or(0);
            let widths: Vec<f32> = (0..cols).map(|c| g.iter().filter_map(|r| r.get(c)).fold(0.0f32, |m, b| m.max(b.w))).collect();
            let gx = if *how == 3 { 0.0 } else { em * gap };
            let mut s = Set::default();
            let mut y = 0.0;
            let mut parts = vec![];
            for r in g {
                let (up, down) = r.iter().fold((em * 0.72, em * 0.25), |m: (f32, f32), b| (m.0.max(b.up), m.1.max(b.down)));
                y += up;
                let mut x = 0.0;
                for (c, b) in r.into_iter().enumerate() {
                    let free = widths[c] - b.w;
                    let dx = match how { 0 => free / 2.0, 1 => 0.0, 2 => free, _ => if c % 2 == 0 { free } else { 0.0 } };
                    parts.extend(b.shift(x + dx, y).parts);
                    x += widths[c] + gx;
                }
                y += down + em * 0.25;
            }
            y -= em * 0.25;
            let half = y / 2.0;
            s.parts = parts;
            s = s.shift(0.0, -(half + axis(em)));
            s.w = widths.iter().sum::<f32>() + gx * cols.saturating_sub(1) as f32;
            s.up = half + axis(em);
            s.down = half - axis(em);
            s
        }
        Node::Arrow(c, a, b) => {
            let tiny = Style { size: em * 0.65, small: true, ..st };
            let (a, b) = (build(a, tiny), build(b, tiny));
            let w = a.w.max(b.w).max(em * 0.8) + em * 0.4;
            let y = -axis(em);
            let mut s = Set { w, up: em * 0.5, down: 0.0, parts: vec![] };
            let two = "⇒⇐⇔".contains(*c);
            for d in if two { vec![-0.05, 0.05] } else { vec![0.0] } {
                s.parts.push(Part::Path(vec![Seg::M(em * 0.1, y + d * em), Seg::L(w - em * 0.1, y + d * em)], thin, None));
            }
            let mut tip = |x: f32, k: f32| s.parts.push(Part::Path(vec![Seg::M(x - k * em * 0.15, y - em * 0.12), Seg::L(x, y), Seg::L(x - k * em * 0.15, y + em * 0.12)], thin, None));
            if "→⇒↔⇔".contains(*c) { tip(w - em * 0.08, 1.0) }
            if "←⇐↔⇔".contains(*c) { tip(em * 0.08, -1.0) }
            let (xa, xb) = ((w - a.w) / 2.0, (w - b.w) / 2.0);
            let (ya, yb) = (y - em * 0.15 - a.down, y + em * 0.15 + b.up);
            s.add(a, xa, ya);
            if b.w > 0.0 { s.add(b, xb, yb) }
            s
        }
        Node::Division(a, b, c) => {
            let (a, b, c) = (build(a, st), build(b, st), build(c, st));
            let mut s = Set::default();
            let x = a.w + em * 0.35;
            let top = c.up + em * 0.12;
            let (cw, cd) = (c.w, c.down);
            let ry = -top - em * 0.1 - b.down;
            s.next(a);
            let bx = x + (cw - b.w).max(0.0);
            s.add(b, bx, ry);
            s.add(c, x, 0.0);
            s.parts.push(Part::Path(vec![Seg::M(x - em * 0.25, cd), Seg::C(x - em * 0.05, 0.0, x - em * 0.05, -top * 0.6, x - em * 0.2, -top), Seg::L(x + cw + em * 0.1, -top)], thin, None));
            s.w += em * 0.1;
            s
        }
        Node::Boxed(x) => {
            let b = build(x, st);
            let p = em * 0.12;
            let (w, up, down) = (b.w + 2.0 * p, b.up + p, b.down + p);
            let mut s = Set::default();
            s.add(b, p, 0.0);
            s.parts.push(Part::Path(vec![Seg::M(0.0, -up), Seg::L(w, -up), Seg::L(w, down), Seg::L(0.0, down), Seg::Z], thin, None));
            (s.w, s.up, s.down) = (w, up, down);
            s
        }
    }
}
/// How far the ink of the letters reaches above and below the base line.
fn ink(s: &Set) -> (f32, f32) {
    let (mut up, mut down) = (0.0f32, 0.0f32);
    for p in &s.parts {
        let ys: Vec<f32> = match p {
            Part::Letter { c, font: f, y, size, .. } => font::get(*f).map(|f| font::outline(&f, *c)).unwrap_or_default().iter().flat_map(|g| match g { Seg::M(_, y) | Seg::L(_, y) => vec![*y], Seg::C(_, a, _, b, _, c) => vec![*a, *b, *c], Seg::Z => vec![] }).map(|v| v * size + y).collect(),
            Part::Path(v, ..) => v.iter().flat_map(|g| match g { Seg::M(_, y) | Seg::L(_, y) => vec![*y], Seg::C(.., c) => vec![*c], Seg::Z => vec![] }).collect(),
        };
        ys.iter().for_each(|y| { up = up.max(-y); down = down.max(*y) });
    }
    (up, down)
}
/// A bracket of height h that stands on y = 0.
fn bracket(c: char, h: f32, em: f32, t: f32) -> Set {
    let w = (em * 0.28).max(h * 0.09).min(em * 0.6);
    let m = t;
    let p = |v: Vec<Seg>| vec![Part::Path(v, t, None)];
    let parts = match c {
        '(' => p(vec![Seg::M(w - m, -h), Seg::C(w * 0.1, -h * 0.72, w * 0.1, -h * 0.28, w - m, 0.0)]),
        ')' => p(vec![Seg::M(m, -h), Seg::C(w * 0.9, -h * 0.72, w * 0.9, -h * 0.28, m, 0.0)]),
        '[' => p(vec![Seg::M(w - m, -h), Seg::L(w * 0.3, -h), Seg::L(w * 0.3, 0.0), Seg::L(w - m, 0.0)]),
        ']' => p(vec![Seg::M(m, -h), Seg::L(w * 0.7, -h), Seg::L(w * 0.7, 0.0), Seg::L(m, 0.0)]),
        '⌈' => p(vec![Seg::M(w - m, -h), Seg::L(w * 0.3, -h), Seg::L(w * 0.3, 0.0)]),
        '⌊' => p(vec![Seg::M(w * 0.3, -h), Seg::L(w * 0.3, 0.0), Seg::L(w - m, 0.0)]),
        '⌉' => p(vec![Seg::M(m, -h), Seg::L(w * 0.7, -h), Seg::L(w * 0.7, 0.0)]),
        '⌋' => p(vec![Seg::M(w * 0.7, -h), Seg::L(w * 0.7, 0.0), Seg::L(m, 0.0)]),
        '|' => p(vec![Seg::M(w * 0.5, -h), Seg::L(w * 0.5, 0.0)]),
        '‖' => vec![Part::Path(vec![Seg::M(w * 0.35, -h), Seg::L(w * 0.35, 0.0)], t, None), Part::Path(vec![Seg::M(w * 0.65, -h), Seg::L(w * 0.65, 0.0)], t, None)],
        '⟨' => p(vec![Seg::M(w - m, -h), Seg::L(w * 0.2, -h / 2.0), Seg::L(w - m, 0.0)]),
        '⟩' => p(vec![Seg::M(m, -h), Seg::L(w * 0.8, -h / 2.0), Seg::L(m, 0.0)]),
        '/' => p(vec![Seg::M(w, -h), Seg::L(0.0, 0.0)]),
        '\\' => p(vec![Seg::M(0.0, -h), Seg::L(w, 0.0)]),
        '{' | '}' => {
            let f = |x: f32| if c == '{' { x } else { w - x };
            let (q, x) = (h / 2.0, w * 0.5);
            let r = (h * 0.12).min(em * 0.3);
            p(vec![Seg::M(f(w - m), -h), Seg::C(f(x), -h, f(x), -h + r * 0.5, f(x), -h + r), Seg::L(f(x), -q - r), Seg::C(f(x), -q - r * 0.3, f(w * 0.3), -q, f(m), -q), Seg::C(f(w * 0.3), -q, f(x), -q + r * 0.3, f(x), -q + r), Seg::L(f(x), -r), Seg::C(f(x), -r * 0.5, f(x), 0.0, f(w - m), 0.0)])
        }
        _ => return Set { w: 0.0, up: h, down: 0.0, parts: vec![] },
    };
    Set { w, up: h, down: 0.0, parts }
}

/// Sets an equation at a base size.
pub fn set(script: &str, size: f32) -> Set {
    let mut p = Parser { s: script.chars().collect(), at: 0, deep: 0 };
    let mut rows = vec![];
    // A stray closing brace does not end the equation.
    loop {
        rows.push(p.lines(1));
        if p.at >= p.s.len() || p.take() == Tok::End {
            break;
        }
    }
    let n = if rows.len() == 1 { rows.pop().unwrap() } else { Node::Row(rows) };
    let mut s = build(&n, Style { size, slant: None, bold: false, small: false });
    let (up, down) = ink(&s);
    s.up = s.up.max(up);
    s.down = s.down.max(down);
    let _ = s.mid();
    s
}

#[cfg(test)]
mod tests {
    use super::*;
    fn tree(s: &str) -> String { format!("{:?}", Parser { s: s.chars().collect(), at: 0, deep: 0 }.lines(0)) }
    #[test]
    fn words_stay_whole() {
        for (a, b) in [("subseteq", '⊆'), ("supseteq", '⊇'), ("cdots", '⋯'), ("iint", '∬'), ("<->", '↔'), ("<=>", '⇔'), ("simeq", '≃')] { assert!(tree(a).contains(&format!("Sym('{b}'")), "{a}: {}", tree(a)) }
        assert!(tree("simZ").contains("'Z'"));
    }
    #[test]
    fn a_binomial_takes_its_own_groups() {
        let t = tree("sum _{k=0} ^n binom {n} {k} x");
        assert!(t.starts_with("Row([Big("), "{t}");
        assert!(tree("a + n binom k").contains("Fence('(', Frac(Sym('n'"));
    }
    #[test]
    fn braces_carry_words() {
        assert!(tree("overbrace {a+b} {n}").starts_with("Big(Accent(\"overbrace\"") && tree("underbrace {a} _{n}").starts_with("Big("));
    }
}
