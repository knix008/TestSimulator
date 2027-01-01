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

/// What a TeX command name stands for as text: α for alpha, ∑ for sum, ≤ for le (None: not a symbol).
pub(crate) fn symbol_of(name: &str) -> Option<String> {
    greek(name).map(String::from).or_else(|| letterlike(name).map(String::from)).or_else(|| operator(name).map(String::from)).or_else(|| large(name).map(|(s, _)| s.to_string()))
}

/// Whether a name is a function TeX writes upright (sin, lim …): Some(scripts go under it).
pub(crate) fn function_kind(name: &str) -> Option<bool> {
    function(name)
}

/// The TeX command of a big operator's sign (∑ → sum).
pub(crate) fn large_name(sign: &str) -> Option<&'static str> {
    [
        "sum", "prod", "coprod", "bigcup", "bigcap", "bigoplus", "bigotimes", "bigvee", "bigwedge", "bigsqcup", "biguplus", "bigodot", "int", "iint", "iiint", "oint", "oiint", "oiiint",
    ]
    .into_iter()
    .find(|n| large(n).map(|(s, _)| s) == Some(sign))
}

/// The TeX for one character of an equation's text (None: the character as it is).
pub(crate) fn tex_char(c: char) -> Option<String> {
    tex_of_char(c)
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

// ───────────────────────── OMML (Word)

fn run(text: &str, upright: bool) -> String {
    let props = if upright { "<m:rPr><m:sty m:val=\"p\"/></m:rPr>" } else { "" };
    format!("<m:r>{props}<w:rPr><w:rFonts w:ascii=\"Cambria Math\" w:hAnsi=\"Cambria Math\"/></w:rPr><m:t xml:space=\"preserve\">{}</m:t></m:r>", esc(text))
}

/// The equation as the DOCX layout's OMML (the inside of an m:oMath).
pub fn to_omml(tex: &str) -> String {
    let mut out = String::new();
    write_omml(&parse(tex), &mut out);
    out
}

fn e(node: &Node, tag: &str, out: &mut String) {
    let _ = write!(out, "<m:{tag}>");
    write_omml(node, out);
    let _ = write!(out, "</m:{tag}>");
}

fn write_omml(node: &Node, out: &mut String) {
    match node {
        Node::Row(items) => {
            let mut i = 0;
            while i < items.len() {
                // A big operator takes what follows it as its body (the DOCX layout's n-ary).
                if let Node::Scripts { base, sub, sup } = &items[i] {
                    if let Node::Op { text, large: true, limits } = &**base {
                        let body = items.get(i + 1).cloned().unwrap_or(Node::Row(Vec::new()));
                        nary(text, *limits, sub.as_deref(), sup.as_deref(), &body, out);
                        i += 2;
                        continue;
                    }
                }
                if let Node::Op { text, large: true, limits } = &items[i] {
                    let body = items.get(i + 1).cloned().unwrap_or(Node::Row(Vec::new()));
                    nary(text, *limits, None, None, &body, out);
                    i += 2;
                    continue;
                }
                write_omml(&items[i], out);
                i += 1;
            }
        }
        Node::Ident(s) => out.push_str(&run(s, !italic_letter(s))),
        Node::Number(s) => out.push_str(&run(s, false)),
        Node::Op { text, large, limits } => {
            if *large {
                nary(text, *limits, None, None, &Node::Row(Vec::new()), out);
            } else {
                out.push_str(&run(text, false));
            }
        }
        Node::Func { name, .. } => {
            out.push_str(&run(name, true));
        }
        Node::Text(s) => {
            let _ = write!(out, "<m:r><m:rPr><m:nor/></m:rPr><m:t xml:space=\"preserve\">{}</m:t></m:r>", esc(s));
        }
        Node::Frac { num, den, bar } => {
            out.push_str("<m:f>");
            if !bar {
                out.push_str("<m:fPr><m:type m:val=\"noBar\"/></m:fPr>");
            }
            e(num, "num", out);
            e(den, "den", out);
            out.push_str("</m:f>");
        }
        Node::Skew { num, den } => {
            out.push_str("<m:f><m:fPr><m:type m:val=\"skw\"/></m:fPr>");
            e(num, "num", out);
            e(den, "den", out);
            out.push_str("</m:f>");
        }
        Node::Stack { body, over, under } => {
            let mut inner = String::new();
            write_omml(body, &mut inner);
            if let Some(u) = under {
                let mut low = String::new();
                write_omml(u, &mut low);
                inner = format!("<m:limLow><m:e>{inner}</m:e><m:lim>{low}</m:lim></m:limLow>");
            }
            if let Some(o) = over {
                let mut high = String::new();
                write_omml(o, &mut high);
                inner = format!("<m:limUpp><m:e>{inner}</m:e><m:lim>{high}</m:lim></m:limUpp>");
            }
            out.push_str(&inner);
        }
        Node::Sqrt { index, body } => {
            out.push_str("<m:rad>");
            match index {
                Some(index) => {
                    out.push_str("<m:radPr></m:radPr>");
                    e(index, "deg", out);
                }
                None => out.push_str("<m:radPr><m:degHide m:val=\"1\"/></m:radPr><m:deg/>"),
            }
            e(body, "e", out);
            out.push_str("</m:rad>");
        }
        Node::Scripts { base, sub, sup } => {
            if let Node::Op { text, large: true, limits } = &**base {
                nary(text, *limits, sub.as_deref(), sup.as_deref(), &Node::Row(Vec::new()), out);
                return;
            }
            if let (Node::Func { limits: true, .. }, Some(sub), None) = (&**base, sub, sup) {
                out.push_str("<m:func><m:fName><m:limLow>");
                e(base, "e", out);
                e(sub, "lim", out);
                out.push_str("</m:limLow></m:fName><m:e/></m:func>");
                return;
            }
            match (sub, sup) {
                (Some(sub), Some(sup)) => {
                    out.push_str("<m:sSubSup>");
                    e(base, "e", out);
                    e(sub, "sub", out);
                    e(sup, "sup", out);
                    out.push_str("</m:sSubSup>");
                }
                (Some(sub), None) => {
                    out.push_str("<m:sSub>");
                    e(base, "e", out);
                    e(sub, "sub", out);
                    out.push_str("</m:sSub>");
                }
                (None, Some(sup)) => {
                    out.push_str("<m:sSup>");
                    e(base, "e", out);
                    e(sup, "sup", out);
                    out.push_str("</m:sSup>");
                }
                (None, None) => write_omml(base, out),
            }
        }
        Node::Fenced { open, body, close } => {
            let _ = write!(out, "<m:d><m:dPr><m:begChr m:val=\"{}\"/><m:endChr m:val=\"{}\"/></m:dPr>", esc(open), esc(close));
            e(body, "e", out);
            out.push_str("</m:d>");
        }
        Node::Accent { body, mark, over } => {
            if mark == "‾" || mark == "_" {
                let _ = write!(out, "<m:bar><m:barPr><m:pos m:val=\"{}\"/></m:barPr>", if *over { "top" } else { "bot" });
                e(body, "e", out);
                out.push_str("</m:bar>");
            } else if mark == "⏞" || mark == "⏟" {
                let _ = write!(out, "<m:groupChr><m:groupChrPr><m:chr m:val=\"{}\"/><m:pos m:val=\"{}\"/></m:groupChrPr>", esc(mark), if *over { "top" } else { "bot" });
                e(body, "e", out);
                out.push_str("</m:groupChr>");
            } else {
                let combining = match mark.as_str() {
                    "^" => "\u{302}",
                    "→" => "\u{20d7}",
                    "←" => "\u{20d6}",
                    "˙" => "\u{307}",
                    "¨" => "\u{308}",
                    "~" => "\u{303}",
                    "ˇ" => "\u{30c}",
                    "˘" => "\u{306}",
                    "´" => "\u{301}",
                    "`" => "\u{300}",
                    other => other,
                };
                let _ = write!(out, "<m:acc><m:accPr><m:chr m:val=\"{}\"/></m:accPr>", esc(combining));
                e(body, "e", out);
                out.push_str("</m:acc>");
            }
        }
        Node::Table { rows, open, close, .. } => {
            let mut inner = String::from("<m:m>");
            for row in rows {
                inner.push_str("<m:mr>");
                for cell in row {
                    e(cell, "e", &mut inner);
                }
                inner.push_str("</m:mr>");
            }
            inner.push_str("</m:m>");
            if open.is_empty() && close.is_empty() {
                out.push_str(&inner);
            } else {
                let _ = write!(out, "<m:d><m:dPr><m:begChr m:val=\"{}\"/><m:endChr m:val=\"{}\"/></m:dPr><m:e>{inner}</m:e></m:d>", esc(open), esc(close));
            }
        }
        Node::Space(w) => {
            let n = (w * 3.0).round().max(1.0) as usize;
            out.push_str(&run(&"\u{2009}".repeat(n), false));
        }
        Node::Error(s) => out.push_str(&run(s, true)),
    }
}

fn nary(symbol: &str, limits: bool, sub: Option<&Node>, sup: Option<&Node>, body: &Node, out: &mut String) {
    let _ = write!(
        out,
        "<m:nary><m:naryPr><m:chr m:val=\"{}\"/><m:limLoc m:val=\"{}\"/>{}{}</m:naryPr>",
        esc(symbol),
        if limits { "undOvr" } else { "subSup" },
        if sub.is_none() { "<m:subHide m:val=\"1\"/>" } else { "" },
        if sup.is_none() { "<m:supHide m:val=\"1\"/>" } else { "" }
    );
    match sub {
        Some(sub) => e(sub, "sub", out),
        None => out.push_str("<m:sub/>"),
    }
    match sup {
        Some(sup) => e(sup, "sup", out),
        None => out.push_str("<m:sup/>"),
    }
    e(body, "e", out);
    out.push_str("</m:nary>");
}

// ───────────────────────── OMML back to TeX

/// TeX for one character met in the DOCX layout's equation text.
fn tex_of_char(c: char) -> Option<String> {
    for name in [
        "alpha", "beta", "gamma", "delta", "epsilon", "varepsilon", "zeta", "eta", "theta", "vartheta", "iota", "kappa", "lambda", "mu", "nu", "xi",
        "pi", "varpi", "rho", "varrho", "sigma", "varsigma", "tau", "upsilon", "phi", "varphi", "chi", "psi", "omega", "Gamma", "Delta", "Theta",
        "Lambda", "Xi", "Pi", "Sigma", "Upsilon", "Phi", "Psi", "Omega",
    ] {
        if greek(name) == Some(c) {
            return Some(format!("\\{name} "));
        }
    }
    let s = c.to_string();
    for name in [
        "infty", "partial", "nabla", "hbar", "ell", "emptyset", "angle", "cdot", "times", "div", "pm", "mp", "circ", "cup", "cap", "le", "ge", "neq",
        "approx", "equiv", "sim", "propto", "in", "notin", "subset", "supset", "subseteq", "supseteq", "forall", "exists", "to", "leftarrow",
        "leftrightarrow", "Rightarrow", "Leftarrow", "Leftrightarrow", "mapsto", "cdots", "ldots", "vdots", "ddots", "langle", "rangle", "perp",
        "parallel", "neg", "wedge", "vee", "oplus", "otimes",
    ] {
        if letterlike(name) == Some(s.as_str()) || operator(name) == Some(s.as_str()) {
            return Some(format!("\\{name} "));
        }
    }
    match c {
        '−' => Some("-".into()),
        '∗' => Some("*".into()),
        '′' => Some("'".into()),
        '{' => Some("\\{".into()),
        '}' => Some("\\}".into()),
        '\u{2061}' | '\u{2062}' | '\u{2063}' => Some(String::new()),
        _ => None,
    }
}

fn text_tex(text: &str) -> String {
    text.chars().map(|c| tex_of_char(c).unwrap_or_else(|| c.to_string())).collect()
}

fn group(s: String) -> String {
    let t = s.trim();
    if t.chars().count() == 1 {
        t.to_string()
    } else {
        format!("{{{t}}}")
    }
}

fn delim_tex(s: &str, open: bool) -> String {
    match s {
        "" => ".".into(),
        "{" => "\\{".into(),
        "}" => "\\}".into(),
        "⟨" => "\\langle ".into(),
        "⟩" => "\\rangle ".into(),
        "‖" => "\\|".into(),
        "⌊" => "\\lfloor ".into(),
        "⌋" => "\\rfloor ".into(),
        "⌈" => "\\lceil ".into(),
        "⌉" => "\\rceil ".into(),
        other => {
            let _ = open;
            other.to_string()
        }
    }
}

/// The DOCX layout's OMML (the children of an m:oMath, as a roxmltree node) back into TeX.
pub fn omml_to_tex(node: roxmltree::Node) -> String {
    let mut out = String::new();
    for child in node.children().filter(|n| n.is_element()) {
        out.push_str(&omml_element(child));
    }
    out.trim().to_string()
}

fn kid<'a, 'i>(node: roxmltree::Node<'a, 'i>, name: &str) -> Option<roxmltree::Node<'a, 'i>> {
    node.children().find(|n| n.is_element() && n.tag_name().name() == name)
}

fn val(node: roxmltree::Node, prop: &str, name: &str) -> Option<String> {
    kid(node, prop).and_then(|p| kid(p, name)).and_then(|n| n.attributes().find(|a| a.name() == "val").map(|a| a.value().to_string()))
}

fn part(node: roxmltree::Node, name: &str) -> String {
    kid(node, name).map(omml_to_tex).unwrap_or_default()
}

fn omml_element(node: roxmltree::Node) -> String {
    match node.tag_name().name() {
        "r" => {
            let text: String = node.descendants().filter(|n| n.tag_name().name() == "t").filter_map(|n| n.text()).collect();
            let normal = kid(node, "rPr").and_then(|p| kid(p, "nor")).is_some();
            if normal {
                return format!("\\text{{{text}}}");
            }
            let upright = val(node, "rPr", "sty").as_deref() == Some("p");
            let trimmed = text.trim();
            if upright && function(trimmed).is_some() {
                return format!("\\{trimmed} ");
            }
            text_tex(&text)
        }
        "f" => {
            let kind = val(node, "fPr", "type");
            let (num, den) = (part(node, "num"), part(node, "den"));
            match kind.as_deref() {
                Some("noBar") => format!("\\binom{{{num}}}{{{den}}}"),
                Some("skw") => format!("\\sfrac{{{num}}}{{{den}}}"),
                Some("lin") => format!("{{{num}}}/{{{den}}}"),
                _ => format!("\\frac{{{num}}}{{{den}}}"),
            }
        }
        "rad" => {
            let deg = part(node, "deg");
            let body = part(node, "e");
            if deg.trim().is_empty() { format!("\\sqrt{{{body}}}") } else { format!("\\sqrt[{deg}]{{{body}}}") }
        }
        "sSup" => format!("{}^{}", group(part(node, "e")), group(part(node, "sup"))),
        "sSub" => format!("{}_{}", group(part(node, "e")), group(part(node, "sub"))),
        "sSubSup" => format!("{}_{}^{}", group(part(node, "e")), group(part(node, "sub")), group(part(node, "sup"))),
        "nary" => {
            let chr = val(node, "naryPr", "chr").unwrap_or_else(|| "∫".into());
            let name = ["sum", "prod", "coprod", "bigcup", "bigcap", "int", "iint", "iiint", "oint", "oiint", "oiiint", "bigoplus", "bigotimes", "bigvee", "bigwedge", "bigsqcup", "biguplus", "bigodot"].iter().find(|n| large(n).map(|(s, _)| s) == Some(chr.as_str())).copied().unwrap_or("int");
            let mut s = format!("\\{name}");
            let sub = part(node, "sub");
            let sup = part(node, "sup");
            if !sub.trim().is_empty() {
                s.push_str(&format!("_{}", group(sub)));
            }
            if !sup.trim().is_empty() {
                s.push_str(&format!("^{}", group(sup)));
            }
            format!("{s} {}", part(node, "e"))
        }
        "d" => {
            let open = val(node, "dPr", "begChr").unwrap_or_else(|| "(".into());
            let close = val(node, "dPr", "endChr").unwrap_or_else(|| ")".into());
            let parts: Vec<String> = node.children().filter(|n| n.is_element() && n.tag_name().name() == "e").map(omml_to_tex).collect();
            let body = parts.join(", ");
            // A matrix inside: a matrix environment.
            if let Some(m) = kid(node, "e").and_then(|e| kid(e, "m")) {
                let env = match (open.as_str(), close.as_str()) {
                    ("(", ")") => "pmatrix",
                    ("[", "]") => "bmatrix",
                    ("{", "}") => "Bmatrix",
                    ("|", "|") => "vmatrix",
                    ("‖", "‖") => "Vmatrix",
                    ("{", "") => "cases",
                    _ => "matrix",
                };
                return format!("\\begin{{{env}}}{}\\end{{{env}}}", matrix_rows(m));
            }
            if open == "(" && close == ")" && !body.contains("\\frac") {
                if let Some(f) = kid(node, "e").and_then(|e| kid(e, "f")) {
                    if val(f, "fPr", "type").as_deref() == Some("noBar") {
                        return omml_element(f);
                    }
                }
            }
            format!("\\left{}{}\\right{}", delim_tex(&open, true), body, delim_tex(&close, false))
        }
        "m" => format!("\\begin{{matrix}}{}\\end{{matrix}}", matrix_rows(node)),
        "eqArr" => {
            let rows: Vec<String> = node.children().filter(|n| n.is_element() && n.tag_name().name() == "e").map(omml_to_tex).collect();
            format!("\\begin{{aligned}}{}\\end{{aligned}}", rows.join("\\\\"))
        }
        "acc" => {
            let chr = val(node, "accPr", "chr").unwrap_or_else(|| "\u{302}".into());
            let cmd = match chr.as_str() {
                "\u{302}" | "^" => "hat",
                "\u{20d7}" | "→" => "vec",
                "\u{307}" | "˙" => "dot",
                "\u{308}" | "¨" => "ddot",
                "\u{303}" | "~" => "tilde",
                "\u{30c}" => "check",
                "\u{306}" => "breve",
                "\u{304}" | "\u{305}" | "¯" => "bar",
                _ => "hat",
            };
            format!("\\{cmd}{{{}}}", part(node, "e"))
        }
        "bar" => {
            let bottom = val(node, "barPr", "pos").as_deref() == Some("bot");
            format!("\\{}{{{}}}", if bottom { "underline" } else { "overline" }, part(node, "e"))
        }
        "groupChr" => {
            let bottom = val(node, "groupChrPr", "pos").as_deref() != Some("top");
            format!("\\{}{{{}}}", if bottom { "underbrace" } else { "overbrace" }, part(node, "e"))
        }
        "func" => format!("{}{}", kid(node, "fName").map(omml_to_tex).unwrap_or_default(), part(node, "e")),
        // Under or over a function name (lim, max …): its scripts; over anything else: a stack.
        "limLow" | "limUpp" => {
            let base = part(node, "e");
            let mark = part(node, "lim");
            let name = base.trim().trim_start_matches('\\');
            if function(name).is_some() {
                format!("{}{}{}", base.trim(), if node.tag_name().name() == "limLow" { "_" } else { "^" }, group(mark))
            } else {
                format!("\\{}{{{}}}{{{}}}", if node.tag_name().name() == "limLow" { "underset" } else { "overset" }, mark.trim(), base.trim())
            }
        }
        "box" | "borderBox" | "phant" | "e" | "oMath" => omml_to_tex(node),
        _ if node.tag_name().name().ends_with("Pr") => String::new(),
        _ => omml_to_tex(node),
    }
}

fn matrix_rows(m: roxmltree::Node) -> String {
    m.children()
        .filter(|n| n.is_element() && n.tag_name().name() == "mr")
        .map(|row| row.children().filter(|n| n.is_element() && n.tag_name().name() == "e").map(omml_to_tex).collect::<Vec<_>>().join(" & "))
        .collect::<Vec<_>>()
        .join(" \\\\ ")
}

// ───────────────────────── MathML for OpenDocument formulas

/// The equation as an OpenDocument formula's MathML: the MathML with the TeX kept as an annotation
/// (read back as it was typed; the ODF suite keeps the MathML and writes its own annotation instead).
/// `size` (pt, 0 = the office suite's own): set in Cambria Math at that size, as the DOCX layout sets equations.
pub fn to_odf_mathml(tex: &str, display: bool, size: f32) -> String {
    let mut inner = String::new();
    write_mathml(&parse(tex), &mut inner);
    // As office suites read it: a function name of several letters is upright anyway (the ODF suite
    // makes its limits upright too when told so), and a fraction without a bar is a stack (it draws
    // the bar).
    let mut inner = stacks_for_unbarred_fractions(&inner.replace(r#"<mi mathvariant="normal" movablelimits="true">"#, r#"<mi movablelimits="true">"#));
    if inner.is_empty() {
        inner.push_str("<mrow></mrow>");
    }
    format!(
        "<math xmlns=\"http://www.w3.org/1998/Math/MathML\" display=\"{}\"><semantics>{}<mrow>{inner}</mrow>{}<annotation encoding=\"TeX\">{}</annotation></semantics></math>",
        if display { "block" } else { "inline" },
        if size > 0.0 { format!("<mstyle mathsize=\"{}pt\" fontfamily=\"Cambria Math\">", (size * 100.0).round() / 100.0) } else { String::new() },
        if size > 0.0 { "</mstyle>" } else { "" },
        esc(tex)
    )
}

/// `<mfrac linethickness="0">a b</mfrac>` as a one-column table: a, b.
fn stacks_for_unbarred_fractions(xml: &str) -> String {
    const OPEN: &str = r#"<mfrac linethickness="0">"#;
    let Some(at) = xml.find(OPEN) else { return xml.to_string() };
    // The end of the element starting at `from`.
    let element_end = |from: usize| -> Option<usize> {
        let mut depth = 0i32;
        let mut i = from;
        while i < xml.len() {
            let rest = &xml[i..];
            if !rest.starts_with('<') {
                i += rest.find('<').unwrap_or(rest.len());
                continue;
            }
            let close = rest.find('>')? + 1;
            let tag = &rest[..close];
            if tag.starts_with("</") {
                depth -= 1;
            } else if !tag.ends_with("/>") {
                depth += 1;
            }
            i += close;
            if depth == 0 {
                return Some(i);
            }
        }
        None
    };
    let first = at + OPEN.len();
    let (Some(second), Some(end)) = (element_end(first), element_end(at)) else { return xml.to_string() };
    let Some(second_end) = element_end(second) else { return xml.to_string() };
    let top = &xml[first..second];
    let bottom = &xml[second..second_end];
    let rest = stacks_for_unbarred_fractions(&xml[end..]);
    let inside = stacks_for_unbarred_fractions(&format!("<mtable><mtr><mtd>{top}</mtd></mtr><mtr><mtd>{bottom}</mtd></mtr></mtable>"));
    format!("{}{inside}{rest}", &xml[..at])
}

/// Whether TeX says the same formula as the TeX read back from MathML another program wrote (it
/// spaces and groups the formula its own way): the typed TeX goes through MathML the same way.
pub fn same_formula(typed: &str, read: &str) -> bool {
    let xml = to_odf_mathml(typed, false, 0.0);
    let Ok(doc) = roxmltree::Document::parse(&xml) else { return false };
    let Some(math) = doc.descendants().find(|n| n.tag_name().name() == "math") else { return false };
    // (Without the TeX annotation: the formula as its MathML says it.)
    let mine = mml_kids(math).into_iter().find(|n| n.tag_name().name() == "semantics").and_then(|s| mml_kids(s).into_iter().next()).map(mathml_to_tex).unwrap_or_default();
    let canonical = |tex: &str| {
        let mut s = tex.to_string();
        // (Spacing, bracket sizing and upright letters: others write those their own way.)
        for space in [r"\qquad", r"\quad", r"\,", r"\;", r"\:", r"\!", r"\ ", "~", r"\left", r"\right", r"\mathrm"] {
            s = s.replace(space, "");
        }
        s.chars().filter(|c| !c.is_whitespace() && *c != '{' && *c != '}').collect::<String>()
    };
    !mine.is_empty() && canonical(&mine) == canonical(read)
}

/// MathML (a `math` element or any part of one, as a roxmltree node) back into TeX. A TeX annotation
/// wins: it is the equation as it was typed.
pub fn mathml_to_tex(node: roxmltree::Node) -> String {
    if let Some(tex) = node
        .descendants()
        .find(|n| n.tag_name().name() == "annotation" && n.attributes().any(|a| a.name() == "encoding" && matches!(a.value(), "TeX" | "application/x-tex" | "LaTeX")))
        .and_then(|n| n.text())
    {
        return tex.trim().to_string();
    }
    if let Some(alt) = node.attributes().find(|a| a.name() == "alttext").map(|a| a.value().trim().to_string()).filter(|a| !a.is_empty()) {
        return alt;
    }
    mml_children(node).trim().to_string()
}

fn mml_kids<'a, 'i>(node: roxmltree::Node<'a, 'i>) -> Vec<roxmltree::Node<'a, 'i>> {
    node.children().filter(|n| n.is_element() && !matches!(n.tag_name().name(), "annotation" | "annotation-xml")).collect()
}

fn mml_attr<'a>(node: roxmltree::Node<'a, '_>, name: &str) -> Option<&'a str> {
    node.attributes().find(|a| a.name() == name).map(|a| a.value())
}

fn mml_children(node: roxmltree::Node) -> String {
    let kids = mml_kids(node);
    // A fenced row: \left … \right (a matrix inside: its environment).
    if kids.len() >= 2 {
        let fence = |n: &roxmltree::Node| n.tag_name().name() == "mo" && (mml_attr(*n, "fence") == Some("true") || mml_attr(*n, "stretchy") == Some("true"));
        let (first, last) = (kids[0], kids[kids.len() - 1]);
        let open_fence = fence(&first) && mml_attr(first, "form") != Some("postfix");
        let close_fence = fence(&last) && mml_attr(last, "form") != Some("prefix");
        if open_fence || close_fence {
            let open = if open_fence { first.text().unwrap_or("").trim().to_string() } else { String::new() };
            let close = if close_fence { last.text().unwrap_or("").trim().to_string() } else { String::new() };
            let from = usize::from(open_fence);
            let to = kids.len() - usize::from(close_fence);
            let mut inner = kids[from..to].to_vec();
            // (A row of one thing between the brackets is that thing: the ODF suite writes one.)
            while inner.len() == 1 && inner[0].tag_name().name() == "mrow" && mml_kids(inner[0]).len() == 1 {
                inner = mml_kids(inner[0]);
            }
            let inner = &inner[..];
            if inner.len() == 1 && inner[0].tag_name().name() == "mtable" {
                let env = match (open.as_str(), close.as_str()) {
                    ("(", ")") => "pmatrix",
                    ("[", "]") => "bmatrix",
                    ("{", "}") => "Bmatrix",
                    ("|", "|") => "vmatrix",
                    ("‖", "‖") => "Vmatrix",
                    ("{", "") => "cases",
                    _ => "",
                };
                // Two cells stacked in parentheses: how MyOmniDocs writes \binom for office suites.
                let cells: Vec<Vec<roxmltree::Node>> = mml_kids(inner[0]).into_iter().map(mml_kids).collect();
                if env == "pmatrix" && cells.len() == 2 && cells.iter().all(|row| row.len() == 1) {
                    return format!("\\binom{{{}}}{{{}}}", mml_children(cells[0][0]), mml_children(cells[1][0]));
                }
                if !env.is_empty() {
                    return format!("\\begin{{{env}}}{}\\end{{{env}}}", mml_rows(inner[0]));
                }
            }
            // A fraction without a bar in parentheses: \binom.
            if open == "(" && close == ")" && inner.len() == 1 && inner[0].tag_name().name() == "mfrac" && mml_element(inner[0]).starts_with("\\binom") {
                return mml_element(inner[0]);
            }
            let body: String = inner.iter().map(|n| mml_element(*n)).collect();
            return format!("\\left{}{}\\right{}", delim_tex(&open, true), body, delim_tex(&close, false));
        }
    }
    kids.iter().map(|n| mml_element(*n)).collect()
}

fn mml_rows(table: roxmltree::Node) -> String {
    mml_kids(table)
        .into_iter()
        .filter(|n| matches!(n.tag_name().name(), "mtr" | "mlabeledtr"))
        .map(|row| mml_kids(row).into_iter().filter(|n| n.tag_name().name() == "mtd").map(|c| mml_children(c).trim().to_string()).collect::<Vec<_>>().join(" & "))
        .collect::<Vec<_>>()
        .join(" \\\\ ")
}

/// A script base or argument: one TeX token as it is, more in braces.
fn mml_group(s: String) -> String {
    let t = s.trim();
    let command = t.starts_with('\\') && t.len() > 1 && t[1..].chars().all(|c| c.is_ascii_alphabetic());
    if command {
        format!("{t} ")
    } else {
        group(t.to_string())
    }
}

/// Whether TeX names something whose scripts go under and over it (∑, lim …).
fn limits_base(tex: &str) -> bool {
    let name = tex.trim().trim_start_matches('\\');
    large(name).is_some() || function(name).is_some() || ["∑", "∏", "∐", "⋃", "⋂", "⨁", "⨂", "⋁", "⋀", "∫", "∬", "∭", "∮"].contains(&tex.trim())
}

fn mml_arg(node: Option<roxmltree::Node>) -> String {
    node.map(mml_element).unwrap_or_default()
}

fn mml_element(node: roxmltree::Node) -> String {
    let kids = mml_kids(node);
    let arg = |i: usize| mml_arg(kids.get(i).copied());
    let text = || node.text().unwrap_or("").trim().to_string();
    match node.tag_name().name() {
        "mi" => {
            let s = text();
            if s.chars().count() > 1 {
                if function(&s).is_some() {
                    return format!("\\{s} ");
                }
                return format!("\\mathrm{{{s}}}");
            }
            let upright = mml_attr(node, "mathvariant") == Some("normal");
            let t = text_tex(&s);
            if upright && s.chars().all(|c| c.is_ascii_alphabetic()) { format!("\\mathrm{{{t}}}") } else { t }
        }
        "mn" => text(),
        "mo" => {
            let s = text();
            match s.as_str() {
                "{" => "\\{".into(),
                "}" => "\\}".into(),
                _ => match ["sum", "prod", "coprod", "bigcup", "bigcap", "bigoplus", "bigotimes", "bigvee", "bigwedge", "bigsqcup", "biguplus", "bigodot", "int", "iint", "iiint", "oint", "oiint", "oiiint"].iter().find(|n| large(n).map(|(s, _)| s) == Some(s.as_str())) {
                    Some(name) => format!("\\{name} "),
                    None => text_tex(&s),
                },
            }
        }
        "mtext" | "ms" => {
            let s = node.text().unwrap_or("").replace('\u{a0}', " ");
            if s.trim().is_empty() { "\\ ".into() } else { format!("\\text{{{s}}}") }
        }
        "mspace" => {
            let em = mml_attr(node, "width").and_then(|w| w.trim_end_matches("em").parse::<f32>().ok()).unwrap_or(0.17);
            if em >= 1.8 {
                "\\qquad ".into()
            } else if em >= 0.9 {
                "\\quad ".into()
            } else if em >= 0.3 {
                "\\ ".into()
            } else if em >= 0.25 {
                "\\; ".into()
            } else if em >= 0.2 {
                "\\: ".into()
            } else if em < 0.0 {
                "\\! ".into()
            } else {
                "\\, ".into()
            }
        }
        "mfrac" => {
            let thin = mml_attr(node, "linethickness").is_some_and(|t| t.trim_start_matches('0').trim_start_matches('.').trim_start_matches('0').is_empty() || t == "0px" || t == "0pt");
            if thin {
                format!("\\binom{{{}}}{{{}}}", arg(0), arg(1))
            } else if mml_attr(node, "bevelled") == Some("true") {
                format!("\\sfrac{{{}}}{{{}}}", arg(0), arg(1))
            } else {
                format!("\\frac{{{}}}{{{}}}", arg(0), arg(1))
            }
        }
        "msqrt" => format!("\\sqrt{{{}}}", mml_children(node)),
        "mroot" => format!("\\sqrt[{}]{{{}}}", arg(1), arg(0)),
        "msub" => format!("{}_{}", mml_group(arg(0)), mml_group(arg(1))),
        "msup" => format!("{}^{}", mml_group(arg(0)), mml_group(arg(1))),
        "msubsup" => format!("{}_{}^{}", mml_group(arg(0)), mml_group(arg(1)), mml_group(arg(2))),
        "mover" | "munder" => {
            let over = node.tag_name().name() == "mover";
            let mark = kids.get(1).filter(|n| n.tag_name().name() == "mo").and_then(|n| n.text()).map(|t| t.trim().to_string());
            let accent = match (mark.as_deref(), over) {
                (Some("^" | "\u{302}" | "ˆ"), true) => Some("hat"),
                (Some("‾" | "¯" | "_" | "\u{305}"), true) => Some("overline"),
                (Some("‾" | "¯" | "_" | "\u{332}"), false) => Some("underline"),
                (Some("→" | "\u{20d7}"), true) => Some("vec"),
                (Some("←"), true) => Some("overleftarrow"),
                (Some("˙" | "\u{307}"), true) => Some("dot"),
                (Some("¨" | "\u{308}"), true) => Some("ddot"),
                (Some("~" | "˜" | "\u{303}"), true) => Some("tilde"),
                (Some("ˇ" | "\u{30c}"), true) => Some("check"),
                (Some("˘" | "\u{306}"), true) => Some("breve"),
                (Some("´"), true) => Some("acute"),
                (Some("`"), true) => Some("grave"),
                (Some("⏞"), true) => Some("overbrace"),
                (Some("⏟"), false) => Some("underbrace"),
                _ => None,
            };
            match accent {
                Some(cmd) => format!("\\{cmd}{{{}}}", arg(0)),
                None if limits_base(&arg(0)) => format!("{}{}{}", mml_group(arg(0)), if over { "^" } else { "_" }, mml_group(arg(1))),
                None => format!("\\{}{{{}}}{{{}}}", if over { "overset" } else { "underset" }, arg(1).trim(), arg(0).trim()),
            }
        }
        "munderover" if !limits_base(&arg(0)) => format!("\\overset{{{}}}{{\\underset{{{}}}{{{}}}}}", arg(2).trim(), arg(1).trim(), arg(0).trim()),
        "munderover" => format!("{}_{}^{}", mml_group(arg(0)), mml_group(arg(1)), mml_group(arg(2))),
        "mtable" => format!("\\begin{{matrix}}{}\\end{{matrix}}", mml_rows(node)),
        "mfenced" => {
            let open = mml_attr(node, "open").unwrap_or("(");
            let close = mml_attr(node, "close").unwrap_or(")");
            let body = kids.iter().map(|n| mml_element(*n)).collect::<Vec<_>>().join(", ");
            format!("\\left{}{}\\right{}", delim_tex(open, true), body, delim_tex(close, false))
        }
        "none" | "mprescripts" | "mphantom" => String::new(),
        _ => mml_children(node),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_the_everyday_forms() {
        let m = to_mathml(r"x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}", false);
        assert!(m.contains("<mfrac>") && m.contains("<msqrt>") && m.contains("<msup>") && m.contains("±"), "{m}");
        let m = to_mathml(r"\sum_{i=1}^{n} i^2", false);
        assert!(m.contains("<munderover>") && m.contains("∑"), "{m}");
        let m = to_mathml(r"\lim_{x \to 0} \frac{\sin x}{x}", false);
        assert!(m.contains("<munder>") && m.contains(">lim<") && m.contains("→"), "{m}");
        let m = to_mathml(r"\begin{pmatrix} a & b \\ c & d \end{pmatrix}", false);
        assert!(m.contains("<mtable>") && m.matches("<mtr>").count() == 2 && m.contains("(") && m.contains(")"), "{m}");
        let m = to_mathml(r"\left( \frac{a}{b} \right)^2 + \mathbb{R} + \vec{v} + \text{if } x", false);
        assert!(m.contains("stretchy=\"true\"") && m.contains("ℝ") && m.contains("<mover") && m.contains("<mtext>if"), "{m}");
        let m = to_mathml(r"^{2}x + {}_{n}C", false);
        assert!(!m.contains("math-error") && m.contains("<msup><mrow></mrow><mn>2</mn></msup>"), "{m}");
        let m = to_mathml(r"\unknowncommand", false);
        assert!(m.contains("math-error"), "{m}");
    }

    #[test]
    fn omml_comes_back_as_the_same_tex() {
        for tex in [r"\frac{a}{b}", r"x^{2}", r"\sqrt{x+1}", r"\sum_{i=1}^{n} i", r"\alpha +\beta", r"\begin{pmatrix}a & b \\ c & d\end{pmatrix}"] {
            let omml = to_omml(tex);
            let xml = format!("<m:oMath xmlns:m=\"m\" xmlns:w=\"w\">{omml}</m:oMath>");
            let doc = roxmltree::Document::parse(&xml).unwrap();
            let back = omml_to_tex(doc.root_element());
            // The same tree: written again it gives the same MathML.
            let tree = |t: &str| { let m = to_mathml(t, false); m[m.find('>').unwrap()..].to_string() };
            assert_eq!(tree(&back), tree(tex), "{tex} → {back}");
        }
    }

    #[test]
    fn odf_mathml_comes_back_as_the_same_tex() {
        let tree = |t: &str| {
            let m = to_mathml(t, false);
            m[m.find('>').unwrap()..].to_string()
        };
        for tex in [
            r"\frac{a}{b}",
            r"x^{2}",
            r"\sqrt{x+1}",
            r"\sqrt[3]{x}",
            r"\sum_{i=1}^{n} i",
            r"\alpha +\beta \le \gamma",
            r"\begin{pmatrix}a & b \\ c & d\end{pmatrix}",
            r"\left( \frac{a}{b} \right)^2",
            r"\lim_{x \to 0} \frac{\sin x}{x}",
            r"\vec{v} + \hat{x} + \overline{z}",
            r"\binom{n}{k}",
            r"\text{if } x_1",
        ] {
            // With the TeX annotation: exactly as typed.
            let odf = to_odf_mathml(tex, false, 11.0);
            let doc = roxmltree::Document::parse(&odf).unwrap();
            assert_eq!(mathml_to_tex(doc.root_element()), tex);
            // Without it (the ODF suite writes its own annotation): the same equation from the MathML.
            let bare = odf.replace(&odf[odf.find("<annotation").unwrap()..odf.find("</semantics>").unwrap()], "");
            let doc = roxmltree::Document::parse(&bare).unwrap();
            let back = mathml_to_tex(doc.root_element());
            assert_eq!(tree(&back), tree(tex), "{tex} → {back}");
        }
    }
}
