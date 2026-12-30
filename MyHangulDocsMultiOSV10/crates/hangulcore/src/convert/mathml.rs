//! Equations: the TeX (LaTeX math) an equation is written in, parsed into a small tree and written
//! as MathML (what the editor, the preview and HTML files show: every webview draws it natively) and
//! as OMML (the DOCX layout's equations). The DOCX layout's OMML is read back into TeX as well.
//!
//! The TeX understood is the everyday part of LaTeX math: letters, numbers, operators, `^` and `_`,
//! `\frac`, `\sqrt[n]{}`, `\binom`, Greek letters, relations, arrows, big operators (`\sum`, `\int` …)
//! with limits, functions (`\sin`, `\lim` …), `\left( … \right)`, accents (`\hat`, `\vec`,
//! `\overline` …), `\text`, font styles (`\mathbf`, `\mathbb`, `\mathcal`, `\mathrm`), spaces and the
//! environments matrix, pmatrix, bmatrix, Bmatrix, vmatrix, Vmatrix, cases, aligned and array.

use std::fmt::Write as _;

/// A piece of an equation.
#[derive(Debug, Clone, PartialEq)]
pub enum Node {
    Row(Vec<Node>),
    /// A variable or a letter-like symbol (italic when one Latin or lower-case Greek letter).
    Ident(String),
    Number(String),
    /// An operator, relation, fence or punctuation; `large` for ∑, ∫ …; `limits` for operators whose
    /// scripts go under and over them (∑, ∏, lim …).
    Op { text: String, large: bool, limits: bool },
    /// A function name written upright: sin, log, lim …
    Func { name: String, limits: bool },
    Text(String),
    Frac { num: Box<Node>, den: Box<Node>, bar: bool },
    /// A skewed fraction (`\sfrac`): the numerator up and left, the denominator down and right.
    Skew { num: Box<Node>, den: Box<Node> },
    /// Something set over or under something else (`\overset`, `\underset`, `\xrightarrow`).
    Stack { body: Box<Node>, over: Option<Box<Node>>, under: Option<Box<Node>> },
    Sqrt { index: Option<Box<Node>>, body: Box<Node> },
    Scripts { base: Box<Node>, sub: Option<Box<Node>>, sup: Option<Box<Node>> },
    Fenced { open: String, body: Box<Node>, close: String },
    /// `over`: an accent or line above (true) or below.
    Accent { body: Box<Node>, mark: String, over: bool },
    Table { rows: Vec<Vec<Node>>, open: String, close: String, left_aligned: bool },
    Space(f32),
    /// Something not understood, shown as typed.
    Error(String),
}

// ───────────────────────── symbols

fn greek(name: &str) -> Option<char> {
    Some(match name {
        "alpha" => 'α', "beta" => 'β', "gamma" => 'γ', "delta" => 'δ', "epsilon" => 'ϵ', "varepsilon" => 'ε', "zeta" => 'ζ', "eta" => 'η',
        "theta" => 'θ', "vartheta" => 'ϑ', "iota" => 'ι', "kappa" => 'κ', "lambda" => 'λ', "mu" => 'μ', "nu" => 'ν', "xi" => 'ξ', "omicron" => 'ο',
        "pi" => 'π', "varpi" => 'ϖ', "rho" => 'ρ', "varrho" => 'ϱ', "sigma" => 'σ', "varsigma" => 'ς', "tau" => 'τ', "upsilon" => 'υ',
        "phi" => 'ϕ', "varphi" => 'φ', "chi" => 'χ', "psi" => 'ψ', "omega" => 'ω',
        "Gamma" => 'Γ', "Delta" => 'Δ', "Theta" => 'Θ', "Lambda" => 'Λ', "Xi" => 'Ξ', "Pi" => 'Π', "Sigma" => 'Σ', "Upsilon" => 'Υ',
        "Phi" => 'Φ', "Psi" => 'Ψ', "Omega" => 'Ω',
        _ => return None,
    })
}

/// Letter-like symbols (identifiers): ∞, ∂, ∇ …
fn letterlike(name: &str) -> Option<&'static str> {
    Some(match name {
        "infty" => "∞", "partial" => "∂", "nabla" => "∇", "hbar" => "ℏ", "ell" => "ℓ", "Re" => "ℜ", "Im" => "ℑ", "aleph" => "ℵ",
        "emptyset" => "∅", "varnothing" => "∅", "imath" => "ı", "jmath" => "ȷ", "wp" => "℘", "top" => "⊤", "bot" => "⊥", "angle" => "∠",
        "triangle" => "△", "Box" => "□", "degree" => "°", "prime" => "′", "dagger" => "†",
        "ddagger" => "‡", "beth" => "ℶ", "gimel" => "ℷ", "daleth" => "ℸ", "complement" => "∁", "measuredangle" => "∡", "sphericalangle" => "∢",
        "square" => "□", "blacksquare" => "■", "lozenge" => "◊", "diamondsuit" => "♢", "heartsuit" => "♡", "clubsuit" => "♣", "spadesuit" => "♠",
        "checkmark" => "✓", "natural" => "♮", "flat" => "♭", "sharp" => "♯", "mho" => "℧", "circledR" => "®", "S" => "§", "P" => "¶",
        _ => return None,
    })
}

fn operator(name: &str) -> Option<&'static str> {
    Some(match name {
        "cdot" => "⋅", "times" => "×", "div" => "÷", "pm" => "±", "mp" => "∓", "ast" => "∗", "star" => "⋆", "circ" => "∘", "bullet" => "∙",
        "oplus" => "⊕", "ominus" => "⊖", "otimes" => "⊗", "odot" => "⊙", "cup" => "∪", "cap" => "∩", "setminus" => "∖", "wedge" => "∧",
        "land" => "∧", "vee" => "∨", "lor" => "∨", "neg" => "¬", "lnot" => "¬",
        "le" => "≤", "leq" => "≤", "ge" => "≥", "geq" => "≥", "neq" => "≠", "ne" => "≠", "approx" => "≈", "equiv" => "≡", "sim" => "∼",
        "simeq" => "≃", "cong" => "≅", "propto" => "∝", "ll" => "≪", "gg" => "≫", "prec" => "≺", "succ" => "≻", "doteq" => "≐",
        "in" => "∈", "notin" => "∉", "ni" => "∋", "subset" => "⊂", "supset" => "⊃", "subseteq" => "⊆", "supseteq" => "⊇",
        "perp" => "⊥", "parallel" => "∥", "mid" => "∣", "forall" => "∀", "exists" => "∃", "nexists" => "∄", "therefore" => "∴", "because" => "∵",
        "to" => "→", "rightarrow" => "→", "leftarrow" => "←", "gets" => "←", "leftrightarrow" => "↔", "Rightarrow" => "⇒", "Leftarrow" => "⇐",
        "Leftrightarrow" => "⇔", "iff" => "⟺", "implies" => "⟹", "mapsto" => "↦", "uparrow" => "↑", "downarrow" => "↓", "updownarrow" => "↕", "Uparrow" => "⇑", "Downarrow" => "⇓", "nearrow" => "↗", "searrow" => "↘", "nwarrow" => "↖", "swarrow" => "↙",
        "longrightarrow" => "⟶", "longleftarrow" => "⟵", "Longrightarrow" => "⟹", "hookrightarrow" => "↪", "rightleftharpoons" => "⇌",
        "cdots" => "⋯", "ldots" => "…", "dots" => "…", "vdots" => "⋮", "ddots" => "⋱",
        "langle" => "⟨", "rangle" => "⟩", "lfloor" => "⌊", "rfloor" => "⌋", "lceil" => "⌈", "rceil" => "⌉", "lvert" => "|", "rvert" => "|",
        "vert" => "|", "Vert" => "‖", "lVert" => "‖", "rVert" => "‖", "colon" => ":",
        "coloneqq" => "≔", "eqqcolon" => "≕", "triangleq" => "≜", "doteqdot" => "≑", "approxeq" => "≊", "asymp" => "≍", "bumpeq" => "≏",
        "nless" => "≮", "ngtr" => "≯", "nleq" => "≰", "ngeq" => "≱", "nsim" => "≁", "ncong" => "≇", "nequiv" => "≢", "leqq" => "≦", "geqq" => "≧",
        "lesssim" => "≲", "gtrsim" => "≳", "preceq" => "⪯", "succeq" => "⪰", "subsetneq" => "⊊", "supsetneq" => "⊋", "nsubseteq" => "⊈", "nsupseteq" => "⊉",
        "sqsubset" => "⊏", "sqsupset" => "⊐", "sqsubseteq" => "⊑", "sqsupseteq" => "⊒", "sqcup" => "⊔", "sqcap" => "⊓", "uplus" => "⊎", "oslash" => "⊘",
        "nparallel" => "∦", "nmid" => "∤", "vdash" => "⊢", "dashv" => "⊣", "models" => "⊨", "vDash" => "⊨", "nvdash" => "⊬", "veebar" => "⊻", "barwedge" => "⊼",
        "amalg" => "⨿", "wr" => "≀", "diamond" => "⋄", "bigtriangleup" => "△", "bigtriangledown" => "▽", "triangleleft" => "◁", "triangleright" => "▷",
        "approxident" => "≅","smile" => "⌣", "frown" => "⌢", "bowtie" => "⋈", "owns" => "∋",
        "Longleftarrow" => "⟸", "longleftrightarrow" => "⟷", "Longleftrightarrow" => "⟺", "hookleftarrow" => "↩", "leftrightarrows" => "⇆", "rightleftarrows" => "⇄",
        "leftharpoonup" => "↼", "rightharpoonup" => "⇀", "leftharpoondown" => "↽", "rightharpoondown" => "⇁", "upharpoonleft" => "↿", "upharpoonright" => "↾",
        "Updownarrow" => "⇕", "twoheadrightarrow" => "↠", "rightsquigarrow" => "⇝", "circlearrowleft" => "↺", "circlearrowright" => "↻", "longmapsto" => "⟼",
        _ => return None,
    })
}

/// Big operators: (symbol, scripts under and over).
fn large(name: &str) -> Option<(&'static str, bool)> {
    Some(match name {
        "sum" => ("∑", true), "prod" => ("∏", true), "coprod" => ("∐", true), "bigcup" => ("⋃", true), "bigcap" => ("⋂", true),
        "bigoplus" => ("⨁", true), "bigotimes" => ("⨂", true), "bigvee" => ("⋁", true), "bigwedge" => ("⋀", true),
        "int" => ("∫", false), "iint" => ("∬", false), "iiint" => ("∭", false), "oint" => ("∮", false),
        "oiint" => ("∯", false), "oiiint" => ("∰", false), "bigsqcup" => ("⨆", true), "biguplus" => ("⨄", true), "bigodot" => ("⨀", true),
        _ => return None,
    })
}

/// Function names: (name, scripts under it like lim).
fn function(name: &str) -> Option<bool> {
    Some(match name {
        "sin" | "cos" | "tan" | "cot" | "sec" | "csc" | "arcsin" | "arccos" | "arctan" | "sinh" | "cosh" | "tanh" | "coth" | "log" | "ln" | "lg"
        | "exp" | "deg" | "dim" | "ker" | "arg" | "hom" => false,
        "lim" | "max" | "min" | "sup" | "inf" | "det" | "gcd" | "Pr" | "limsup" | "liminf" | "argmax" | "argmin" => true,
        _ => return None,
    })
}

fn accent(name: &str) -> Option<(&'static str, bool)> {
    Some(match name {
        "hat" | "widehat" => ("^", true), "bar" | "overline" => ("‾", true), "vec" | "overrightarrow" => ("→", true), "overleftarrow" => ("←", true),
        "dot" => ("˙", true), "ddot" => ("¨", true), "tilde" | "widetilde" => ("~", true), "check" => ("ˇ", true), "breve" => ("˘", true),
        "acute" => ("´", true), "grave" => ("`", true), "overbrace" => ("⏞", true), "underline" => ("_", false), "underbrace" => ("⏟", false),
        "overleftrightarrow" => ("↔", true), "mathring" => ("˚", true), "dddot" => ("⃛", true), "overbracket" => ("⎴", true), "underbracket" => ("⎵", false),
        _ => return None,
    })
}

fn space(name: &str) -> Option<f32> {
    Some(match name {
        "," | "thinspace" => 0.17, ":" | ">" | "medspace" => 0.22, ";" | "thickspace" => 0.28, "!" => -0.17, " " => 0.33, "quad" => 1.0, "qquad" => 2.0,
        _ => return None,
    })
}

/// A letter in a math alphabet (\mathbb, \mathcal, \mathbf, \mathfrak): its Unicode character.
fn styled(c: char, style: &str) -> char {
    let (upper, lower, digit, holes): (u32, u32, u32, &[(char, char)]) = match style {
        "mathbf" | "boldsymbol" | "bm" => (0x1D400, 0x1D41A, 0x1D7CE, &[]),
        "mathbb" => (0x1D538, 0x1D552, 0x1D7D8, &[('C', 'ℂ'), ('H', 'ℍ'), ('N', 'ℕ'), ('P', 'ℙ'), ('Q', 'ℚ'), ('R', 'ℝ'), ('Z', 'ℤ')]),
        "mathcal" | "mathscr" => (0x1D49C, 0x1D4B6, 0, &[('B', 'ℬ'), ('E', 'ℰ'), ('F', 'ℱ'), ('H', 'ℋ'), ('I', 'ℐ'), ('L', 'ℒ'), ('M', 'ℳ'), ('R', 'ℛ'), ('e', 'ℯ'), ('g', 'ℊ'), ('o', 'ℴ')]),
        "mathfrak" => (0x1D504, 0x1D51E, 0, &[('C', 'ℭ'), ('H', 'ℌ'), ('I', 'ℑ'), ('R', 'ℜ'), ('Z', 'ℨ')]),
        _ => return c,
    };
    if let Some((_, to)) = holes.iter().find(|(from, _)| *from == c) {
        return *to;
    }
    let code = match c {
        'A'..='Z' => upper + (c as u32 - 'A' as u32),
        'a'..='z' => lower + (c as u32 - 'a' as u32),
        '0'..='9' if digit != 0 => digit + (c as u32 - '0' as u32),
        _ => return c,
    };
    char::from_u32(code).unwrap_or(c)
}

// ───────────────────────── parsing

struct Parser<'a> {
    chars: Vec<char>,
    at: usize,
    _src: &'a str,
}

/// Parses TeX math into a tree (never fails: what is not understood becomes an Error node).
pub fn parse(tex: &str) -> Node {
    let mut p = Parser { chars: tex.chars().collect(), at: 0, _src: tex };
    let mut items = Vec::new();
    while p.at < p.chars.len() {
        let row = p.row(&[]);
        items.extend(row);
        // A stray closer: kept as typed.
        if let Some(c) = p.peek() {
            items.push(Node::Error(c.to_string()));
            p.at += 1;
        }
    }
    row_of(items)
}

fn row_of(mut items: Vec<Node>) -> Node {
    if items.len() == 1 {
        items.pop().unwrap()
    } else {
        Node::Row(items)
    }
}

impl Parser<'_> {
    fn peek(&self) -> Option<char> {
        self.chars.get(self.at).copied()
    }

    fn skip_space(&mut self) {
        while self.peek().is_some_and(char::is_whitespace) {
            self.at += 1;
        }
    }

    /// A command name after a backslash: letters, or one other character.
    fn command(&mut self) -> String {
        let start = self.at;
        while self.peek().is_some_and(|c| c.is_ascii_alphabetic()) {
            self.at += 1;
        }
        if self.at == start {
            if let Some(c) = self.peek() {
                self.at += 1;
                return c.to_string();
            }
        }
        self.chars[start..self.at].iter().collect()
    }

    /// Whether the text ahead is `\name` (and not \nameother).
    fn ahead_is(&self, name: &str) -> bool {
        let want: Vec<char> = name.chars().collect();
        self.chars.get(self.at) == Some(&'\\')
            && self.chars.get(self.at + 1..self.at + 1 + want.len()) == Some(&want[..])
            && !self.chars.get(self.at + 1 + want.len()).is_some_and(|c| c.is_ascii_alphabetic())
    }

    /// Items up to a closer: `}`, `&`, `\\`, `\right`, `\end` (left in place) or the end.
    fn row(&mut self, _stop: &[char]) -> Vec<Node> {
        let mut items = Vec::new();
        loop {
            self.skip_space();
            let Some(c) = self.peek() else { break };
            if c == '}' || c == '&' || self.ahead_is("\\") || self.ahead_is("right") || self.ahead_is("end") || (c == '\\' && self.chars.get(self.at + 1) == Some(&'\\')) {
                break;
            }
            let Some(atom) = self.atom() else { continue };
            let atom = self.scripts(atom);
            items.push(atom);
        }
        items
    }

    /// `^` and `_` after an atom.
    fn scripts(&mut self, base: Node) -> Node {
        let mut sub = None;
        let mut sup = None;
        loop {
            self.skip_space();
            match self.peek() {
                Some('^') if sup.is_none() => {
                    self.at += 1;
                    sup = Some(Box::new(self.argument()));
                }
                Some('_') if sub.is_none() => {
                    self.at += 1;
                    sub = Some(Box::new(self.argument()));
                }
                Some('\'') if sup.is_none() => {
                    let mut primes = String::new();
                    while self.peek() == Some('\'') {
                        primes.push('′');
                        self.at += 1;
                    }
                    sup = Some(Box::new(Node::Op { text: primes, large: false, limits: false }));
                }
                _ => break,
            }
        }
        if sub.is_none() && sup.is_none() {
            base
        } else {
            Node::Scripts { base: Box::new(base), sub, sup }
        }
    }

    /// One argument: a {group} or a single atom.
    fn argument(&mut self) -> Node {
        self.skip_space();
        match self.peek() {
            Some('{') => {
                self.at += 1;
                let items = self.row(&['}']);
                if self.peek() == Some('}') {
                    self.at += 1;
                }
                row_of(items)
            }
            Some(_) => self.atom().unwrap_or(Node::Row(Vec::new())),
            None => Node::Row(Vec::new()),
        }
    }

    /// A {group} read as plain text (for \text, \begin's name …).
    fn raw_group(&mut self) -> String {
        self.skip_space();
        if self.peek() != Some('{') {
            return self.peek().map(|c| { self.at += 1; c.to_string() }).unwrap_or_default();
        }
        self.at += 1;
        let mut depth = 1;
        let mut out = String::new();
        while let Some(c) = self.peek() {
            self.at += 1;
            match c {
                '{' => depth += 1,
                '}' => {
                    depth -= 1;
                    if depth == 0 {
                        break;
                    }
                }
                _ => {}
            }
            out.push(c);
        }
        out
    }

    /// A delimiter after \left, \right or \big: one character or a command.
    fn delimiter(&mut self) -> String {
        self.skip_space();
        match self.peek() {
            Some('\\') => {
                self.at += 1;
                let name = self.command();
                match name.as_str() {
                    "{" => "{".into(),
                    "}" => "}".into(),
                    "|" => "‖".into(),
                    _ => operator(&name).map(str::to_string).unwrap_or_default(),
                }
            }
            Some('.') => {
                self.at += 1;
                String::new()
            }
            Some(c) => {
                self.at += 1;
                c.to_string()
            }
            None => String::new(),
        }
    }

    fn atom(&mut self) -> Option<Node> {
        let c = self.peek()?;
        self.at += 1;
        Some(match c {
            '{' => {
                let items = self.row(&['}']);
                if self.peek() == Some('}') {
                    self.at += 1;
                }
                row_of(items)
            }
            '0'..='9' | '.' => {
                let mut n = c.to_string();
                while self.peek().is_some_and(|d| d.is_ascii_digit() || (d == '.' && self.chars.get(self.at + 1).is_some_and(char::is_ascii_digit))) {
                    n.push(self.peek().unwrap());
                    self.at += 1;
                }
                if n == "." { Node::Op { text: ".".into(), large: false, limits: false } } else { Node::Number(n) }
            }
            '\\' => return self.control(),
            // A script with nothing before it (TeX allows it): on an empty base.
            '^' | '_' => {
                self.at -= 1;
                return Some(self.scripts(Node::Row(Vec::new())));
            }
            '-' => Node::Op { text: "−".into(), large: false, limits: false },
            '*' => Node::Op { text: "∗".into(), large: false, limits: false },
            '~' => Node::Space(0.33),
            c if c.is_alphabetic() => Node::Ident(c.to_string()),
            c => Node::Op { text: c.to_string(), large: false, limits: false },
        })
    }

    fn control(&mut self) -> Option<Node> {
        let name = self.command();
        if let Some(g) = greek(&name) {
            return Some(Node::Ident(g.to_string()));
        }
        if let Some(s) = letterlike(&name) {
            return Some(Node::Ident(s.into()));
        }
        if let Some(w) = space(&name) {
            return Some(Node::Space(w));
        }
        if let Some((s, limits)) = large(&name) {
            return Some(Node::Op { text: s.into(), large: true, limits });
        }
        if let Some(limits) = function(&name) {
            return Some(Node::Func { name, limits });
        }
        if let Some(s) = operator(&name) {
            return Some(Node::Op { text: s.into(), large: false, limits: false });
        }
        if let Some((mark, over)) = accent(&name) {
            let body = self.argument();
            return Some(Node::Accent { body: Box::new(body), mark: mark.into(), over });
        }
        Some(match name.as_str() {
            "{" | "}" | "%" | "$" | "#" | "&" | "_" => Node::Op { text: if name == "{" { "{".into() } else if name == "}" { "}".into() } else { name.clone() }, large: false, limits: false },
            "|" => Node::Op { text: "‖".into(), large: false, limits: false },
            "\\" => Node::Row(Vec::new()),
            "frac" | "dfrac" | "tfrac" | "cfrac" => {
                let num = self.argument();
                let den = self.argument();
                Node::Frac { num: Box::new(num), den: Box::new(den), bar: true }
            }
            "sfrac" => {
                let num = self.argument();
                let den = self.argument();
                Node::Skew { num: Box::new(num), den: Box::new(den) }
            }
            "overset" | "stackrel" | "underset" => {
                let mark = self.argument();
                let body = self.argument();
                let (over, under) = if name == "underset" { (None, Some(Box::new(mark))) } else { (Some(Box::new(mark)), None) };
                Node::Stack { body: Box::new(body), over, under }
            }
            "xrightarrow" | "xleftarrow" | "xRightarrow" | "xLeftarrow" | "xleftrightarrow" | "xLeftrightarrow" | "xmapsto" => {
                self.skip_space();
                let under = if self.peek() == Some('[') {
                    self.at += 1;
                    let start = self.at;
                    while self.peek().is_some_and(|c| c != ']') {
                        self.at += 1;
                    }
                    let inner: String = self.chars[start..self.at].iter().collect();
                    self.at += 1;
                    Some(Box::new(parse(&inner)))
                } else {
                    None
                };
                let over = self.argument();
                let arrow = match name.as_str() {
                    "xleftarrow" => "←",
                    "xRightarrow" => "⇒",
                    "xLeftarrow" => "⇐",
                    "xleftrightarrow" => "↔",
                    "xLeftrightarrow" => "⇔",
                    "xmapsto" => "↦",
                    _ => "→",
                };
                let over = if matches!(over, Node::Row(ref v) if v.is_empty()) { None } else { Some(Box::new(over)) };
                Node::Stack { body: Box::new(Node::Op { text: arrow.into(), large: false, limits: false }), over, under }
            }
            "binom" | "dbinom" | "tbinom" | "choose" => {
                let num = self.argument();
                let den = self.argument();
                Node::Fenced { open: "(".into(), body: Box::new(Node::Frac { num: Box::new(num), den: Box::new(den), bar: false }), close: ")".into() }
            }
            "sqrt" => {
                self.skip_space();
                let index = if self.peek() == Some('[') {
                    self.at += 1;
                    let start = self.at;
                    while self.peek().is_some_and(|c| c != ']') {
                        self.at += 1;
                    }
                    let inner: String = self.chars[start..self.at].iter().collect();
                    self.at += 1;
                    Some(Box::new(parse(&inner)))
                } else {
                    None
                };
                Node::Sqrt { index, body: Box::new(self.argument()) }
            }
            "left" => {
                let open = self.delimiter();
                let items = self.row(&[]);
                let close = if self.ahead_is("right") {
                    self.at += "\\right".chars().count();
                    self.delimiter()
                } else {
                    String::new()
                };
                Node::Fenced { open, body: Box::new(row_of(items)), close }
            }
            "right" => Node::Row(Vec::new()),
            "big" | "Big" | "bigg" | "Bigg" | "bigl" | "bigr" | "Bigl" | "Bigr" | "biggl" | "biggr" | "Biggl" | "Biggr" | "middle" => {
                Node::Op { text: self.delimiter(), large: false, limits: false }
            }
            "text" | "textrm" | "textnormal" | "mbox" | "textit" | "textbf" => Node::Text(self.raw_group()),
            "mathrm" | "operatorname" | "mathup" | "rm" => {
                let text = self.raw_group();
                Node::Func { name: text.trim().to_string(), limits: false }
            }
            "mathit" => self.argument(),
            "mathbf" | "boldsymbol" | "bm" | "mathbb" | "mathcal" | "mathscr" | "mathfrak" => {
                let body = self.argument();
                restyle(body, &name)
            }
            "begin" => {
                let env = self.raw_group();
                self.environment(env.trim())
            }
            "end" => {
                self.raw_group();
                Node::Row(Vec::new())
            }
            "displaystyle" | "textstyle" | "limits" | "nolimits" | "nonumber" | "notag" | "label" => {
                if name == "label" {
                    self.raw_group();
                }
                Node::Row(Vec::new())
            }
            _ => Node::Error(format!("\\{name}")),
        })
    }

    fn environment(&mut self, env: &str) -> Node {
        // array{cc}: the column spec is skipped.
        if env == "array" {
            self.raw_group();
        }
        let mut rows: Vec<Vec<Node>> = vec![Vec::new()];
        loop {
            let items = self.row(&[]);
            rows.last_mut().unwrap().push(row_of(items));
            self.skip_space();
            if self.peek() == Some('&') {
                self.at += 1;
            } else if self.peek() == Some('\\') && self.chars.get(self.at + 1) == Some(&'\\') {
                self.at += 2;
                rows.push(Vec::new());
            } else if self.ahead_is("end") {
                self.at += "\\end".chars().count();
                self.raw_group();
                break;
            } else if self.ahead_is("right") || self.peek() == Some('}') || self.peek().is_none() {
                break;
            } else {
                // Something unexpected: keep going after it.
                self.at += 1;
            }
        }
        if rows.last().is_some_and(|r| r.iter().all(|n| matches!(n, Node::Row(v) if v.is_empty()))) && rows.len() > 1 {
            rows.pop();
        }
        let (open, close) = match env {
            "pmatrix" => ("(", ")"),
            "bmatrix" => ("[", "]"),
            "Bmatrix" => ("{", "}"),
            "vmatrix" => ("|", "|"),
            "Vmatrix" => ("‖", "‖"),
            "cases" => ("{", ""),
            _ => ("", ""),
        };
        Node::Table { rows, open: open.into(), close: close.into(), left_aligned: env == "cases" || env == "aligned" || env == "align" || env == "align*" }
    }
}

/// Letters of a styled group in that math alphabet.
fn restyle(node: Node, style: &str) -> Node {
    match node {
        Node::Ident(s) => Node::Ident(s.chars().map(|c| styled(c, style)).collect()),
        Node::Number(s) if style == "mathbf" || style == "mathbb" => Node::Ident(s.chars().map(|c| styled(c, style)).collect()),
        Node::Row(items) => Node::Row(items.into_iter().map(|n| restyle(n, style)).collect()),
        Node::Scripts { base, sub, sup } => Node::Scripts { base: Box::new(restyle(*base, style)), sub, sup },
        other => other,
    }
}

// ───────────────────────── MathML

fn esc(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// The equation as MathML (`display`: on a line of its own, larger operators).
pub fn to_mathml(tex: &str, display: bool) -> String {
    let mut out = String::new();
    write_mathml(&parse(tex), &mut out);
    format!(
        "<math xmlns=\"http://www.w3.org/1998/Math/MathML\" alttext=\"{}\"{}>{}</math>",
        esc(tex),
        if display { " display=\"block\"" } else { "" },
        if out.is_empty() { "<mrow></mrow>".to_string() } else { out }
    )
}

fn italic_letter(s: &str) -> bool {
    let mut chars = s.chars();
    let (Some(c), None) = (chars.next(), chars.next()) else { return false };
    c.is_ascii_alphabetic() || ('α'..='ω').contains(&c) || "ϵϑϖϱςϕ".contains(c)
}

fn write_mathml(node: &Node, out: &mut String) {
    match node {
        Node::Row(items) => {
            out.push_str("<mrow>");
            for item in items {
                write_mathml(item, out);
            }
            out.push_str("</mrow>");
        }
        Node::Ident(s) => {
            if italic_letter(s) {
                let _ = write!(out, "<mi>{}</mi>", esc(s));
            } else {
                let _ = write!(out, "<mi mathvariant=\"normal\">{}</mi>", esc(s));
            }
        }
        Node::Number(s) => {
            let _ = write!(out, "<mn>{}</mn>", esc(s));
        }
        Node::Op { text, large, limits } => {
            if *large {
                let _ = write!(out, "<mo largeop=\"true\" movablelimits=\"{limits}\">{}</mo>", esc(text));
            } else if matches!(text.as_str(), "(" | ")" | "[" | "]" | "{" | "}" | "|" | "‖" | "⟨" | "⟩" | "/") {
                // A bracket typed as is keeps its size, as in TeX (only \left … \right grows).
                let _ = write!(out, "<mo stretchy=\"false\">{}</mo>", esc(text));
            } else {
                let _ = write!(out, "<mo>{}</mo>", esc(text));
            }
        }
        Node::Func { name, limits } => {
            let _ = write!(out, "<mi mathvariant=\"normal\"{}>{}</mi><mo>&#x2061;</mo>", if *limits { " data-limits=\"true\"" } else { "" }, esc(name));
        }
        Node::Text(s) => {
            let _ = write!(out, "<mtext>{}</mtext>", esc(&s.replace(' ', "\u{a0}")));
        }
        Node::Frac { num, den, bar } => {
            out.push_str(if *bar { "<mfrac>" } else { "<mfrac linethickness=\"0\">" });
            wrap(num, out);
            wrap(den, out);
            out.push_str("</mfrac>");
        }
        Node::Skew { num, den } => {
            out.push_str("<mfrac bevelled=\"true\">");
            wrap(num, out);
            wrap(den, out);
            out.push_str("</mfrac>");
        }
        Node::Stack { body, over, under } => {
            let (open, close) = match (over.is_some(), under.is_some()) {
                (true, true) => ("<munderover>", "</munderover>"),
                (false, true) => ("<munder>", "</munder>"),
                _ => ("<mover>", "</mover>"),
            };
            out.push_str(open);
            match &**body {
                // An arrow under or over words grows with them.
                Node::Op { text, large: false, .. } if "→←⇒⇐↔⇔↦".contains(text.as_str()) && over.is_some() => {
                    let _ = write!(out, "<mo stretchy=\"true\">{}</mo>", esc(text));
                }
                other => wrap(other, out),
            }
            if let Some(u) = under {
                wrap(u, out);
            }
            if let Some(o) = over {
                wrap(o, out);
            }
            out.push_str(close);
        }
        Node::Sqrt { index, body } => match index {
            Some(index) => {
                out.push_str("<mroot>");
                wrap(body, out);
                wrap(index, out);
                out.push_str("</mroot>");
            }
            None => {
                out.push_str("<msqrt>");
                write_mathml(body, out);
                out.push_str("</msqrt>");
            }
        },
        Node::Scripts { base, sub, sup } => {
            let under = matches!(**base, Node::Op { limits: true, .. } | Node::Func { limits: true, .. });
            let (open, close) = match (sub.is_some(), sup.is_some(), under) {
                (true, true, true) => ("<munderover>", "</munderover>"),
                (true, false, true) => ("<munder>", "</munder>"),
                (false, true, true) => ("<mover>", "</mover>"),
                (true, true, false) => ("<msubsup>", "</msubsup>"),
                (true, false, false) => ("<msub>", "</msub>"),
                _ => ("<msup>", "</msup>"),
            };
            out.push_str(open);
            // A function keeps its apply-function mark outside the scripts.
            match &**base {
                Node::Func { name, limits } => {
                    let _ = write!(out, "<mi mathvariant=\"normal\"{}>{}</mi>", if *limits { " movablelimits=\"true\"" } else { "" }, esc(name));
                }
                other => wrap(other, out),
            }
            if let Some(sub) = sub {
                wrap(sub, out);
            }
            if let Some(sup) = sup {
                wrap(sup, out);
            }
            out.push_str(close);
            if matches!(**base, Node::Func { .. }) {
                out.push_str("<mo>&#x2061;</mo>");
            }
        }
        Node::Fenced { open, body, close } => {
            out.push_str("<mrow>");
            if !open.is_empty() {
                let _ = write!(out, "<mo stretchy=\"true\" fence=\"true\">{}</mo>", esc(open));
            }
            write_mathml(body, out);
            if !close.is_empty() {
                let _ = write!(out, "<mo stretchy=\"true\" fence=\"true\">{}</mo>", esc(close));
            }
            out.push_str("</mrow>");
        }
        Node::Accent { body, mark, over } => {
            let stretch = matches!(mark.as_str(), "‾" | "_" | "⏞" | "⏟") || matches!(**body, Node::Row(_));
            if *over {
                out.push_str("<mover accent=\"true\">");
                wrap(body, out);
                let _ = write!(out, "<mo stretchy=\"{stretch}\">{}</mo></mover>", esc(mark));
            } else {
                out.push_str("<munder accentunder=\"true\">");
                wrap(body, out);
                let _ = write!(out, "<mo stretchy=\"{stretch}\">{}</mo></munder>", esc(if mark == "_" { "‾" } else { mark }));
            }
        }
        Node::Table { rows, open, close, left_aligned } => {
            out.push_str("<mrow>");
            if !open.is_empty() {
                let _ = write!(out, "<mo stretchy=\"true\" fence=\"true\">{}</mo>", esc(open));
            }
            out.push_str("<mtable>");
            for row in rows {
                out.push_str("<mtr>");
                for cell in row {
                    out.push_str(if *left_aligned { "<mtd style=\"text-align:left\">" } else { "<mtd>" });
                    write_mathml(cell, out);
                    out.push_str("</mtd>");
                }
                out.push_str("</mtr>");
            }
            out.push_str("</mtable>");
            if !close.is_empty() {
                let _ = write!(out, "<mo stretchy=\"true\" fence=\"true\">{}</mo>", esc(close));
            }
            out.push_str("</mrow>");
        }
        Node::Space(w) => {
            let _ = write!(out, "<mspace width=\"{w}em\"></mspace>");
        }
        Node::Error(s) => {
            let _ = write!(out, "<mtext class=\"math-error\" mathcolor=\"#c00000\">{}</mtext>", esc(s));
        }
    }
}

/// One child element (MathML scripts and fractions take exactly one).
fn wrap(node: &Node, out: &mut String) {
    match node {
        Node::Row(_) => write_mathml(node, out),
        Node::Func { .. } => {
            out.push_str("<mrow>");
            write_mathml(node, out);
            out.push_str("</mrow>");
        }
        _ => write_mathml(node, out),
    }
}

