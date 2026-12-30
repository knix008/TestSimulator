//! Equation scripts to LaTeX and back.

/// Script word, LaTeX command. The first pair of a word is the one written.
const PAIRS: &[(&str, &str)] = &[
    ("alpha", "alpha"), ("beta", "beta"), ("gamma", "gamma"), ("delta", "delta"), ("epsilon", "epsilon"), ("epsilon", "varepsilon"), ("zeta", "zeta"), ("eta", "eta"), ("theta", "theta"), ("iota", "iota"), ("kappa", "kappa"),
    ("lambda", "lambda"), ("mu", "mu"), ("nu", "nu"), ("xi", "xi"), ("pi", "pi"), ("rho", "rho"), ("sigma", "sigma"), ("tau", "tau"), ("upsilon", "upsilon"), ("phi", "phi"), ("varphi", "varphi"), ("chi", "chi"), ("psi", "psi"), ("omega", "omega"),
    ("GAMMA", "Gamma"), ("DELTA", "Delta"), ("THETA", "Theta"), ("LAMBDA", "Lambda"), ("XI", "Xi"), ("PI", "Pi"), ("SIGMA", "Sigma"), ("UPSILON", "Upsilon"), ("PHI", "Phi"), ("PSI", "Psi"), ("OMEGA", "Omega"),
    ("sum", "sum"), ("prod", "prod"), ("int", "int"), ("dint", "iint"), ("tint", "iiint"), ("oint", "oint"), ("lim", "lim"), ("inf", "infty"), ("partial", "partial"), ("nabla", "nabla"), ("times", "times"), ("div", "div"), ("divide", "div"), ("cdot", "cdot"),
    ("+-", "pm"), ("-+", "mp"), ("PLUSMINUS", "pm"), ("MINUSPLUS", "mp"), ("leq", "leq"), ("leq", "le"), ("geq", "geq"), ("geq", "ge"), ("!=", "neq"), ("!=", "ne"), ("neq", "neq"), ("approx", "approx"), ("equiv", "equiv"), ("sim", "sim"), ("simeq", "simeq"), ("cong", "cong"), ("propto", "propto"),
    ("rarrow", "rightarrow"), ("->", "to"), ("larrow", "leftarrow"), ("lrarrow", "leftrightarrow"), ("RARROW", "Rightarrow"), ("LARROW", "Leftarrow"), ("LRARROW", "Leftrightarrow"), ("uparrow", "uparrow"), ("downarrow", "downarrow"), ("mapsto", "mapsto"),
    ("in", "in"), ("notin", "notin"), ("subset", "subset"), ("subseteq", "subseteq"), ("supset", "supset"), ("supseteq", "supseteq"), ("cap", "cap"), ("cup", "cup"), ("emptyset", "emptyset"), ("forall", "forall"), ("exist", "exists"),
    ("angle", "angle"), ("triangle", "triangle"), ("perp", "perp"), ("bot", "bot"), ("cdots", "cdots"), ("ldots", "ldots"), ("cdots", "dots"), ("vdots", "vdots"), ("ddots", "ddots"), ("therefore", "therefore"), ("because", "because"),
    ("prime", "prime"), ("oplus", "oplus"), ("otimes", "otimes"), ("ominus", "ominus"), ("odot", "odot"), ("star", "star"), ("circ", "circ"), ("bullet", "bullet"), ("dagger", "dagger"), ("hbar", "hbar"), ("ell", "ell"), ("aleph", "aleph"), ("wedge", "wedge"), ("vee", "vee"), ("neg", "neg"), ("lnot", "neg"), ("DEG", "degree"),
    ("sin", "sin"), ("cos", "cos"), ("tan", "tan"), ("cot", "cot"), ("sec", "sec"), ("csc", "csc"), ("log", "log"), ("ln", "ln"), ("lg", "lg"), ("exp", "exp"), ("max", "max"), ("min", "min"), ("det", "det"), ("arcsin", "arcsin"), ("arccos", "arccos"), ("arctan", "arctan"), ("sinh", "sinh"), ("cosh", "cosh"), ("tanh", "tanh"), ("mod", "bmod"), ("gcd", "gcd"),
    ("LBRACE", "{"), ("RBRACE", "}"), ("vert", "|"), ("quad", "quad"),
];
const ACCENTS: [(&str, &str); 10] = [("vec", "vec"), ("bar", "bar"), ("hat", "hat"), ("tilde", "tilde"), ("dot", "dot"), ("ddot", "ddot"), ("bar", "overline"), ("under", "underline"), ("arch", "widehat"), ("dyad", "overleftrightarrow")];
const GRIDS: [(&str, &str); 8] = [("matrix", "matrix"), ("pmatrix", "pmatrix"), ("bmatrix", "bmatrix"), ("dmatrix", "vmatrix"), ("cases", "cases"), ("eqalign", "aligned"), ("eqalign", "align"), ("pile", "array")];

struct Script {
    s: Vec<char>,
    i: usize,
}
impl Script {
    fn token(&mut self) -> Option<String> {
        while self.s.get(self.i).is_some_and(|c| c.is_whitespace()) { self.i += 1 }
        let c = *self.s.get(self.i)?;
        let from = self.i;
        self.i += 1;
        if c == '"' {
            while self.s.get(self.i).is_some_and(|c| *c != '"') { self.i += 1 }
            self.i += 1;
            return Some(self.s[from..self.i.min(self.s.len())].iter().collect());
        }
        if c.is_ascii_alphabetic() || c == '\\' {
            while self.s.get(self.i).is_some_and(|c| c.is_ascii_alphabetic()) { self.i += 1 }
        } else if c.is_ascii_digit() {
            while self.s.get(self.i).is_some_and(|c| c.is_ascii_digit() || *c == '.') { self.i += 1 }
        } else if let Some(n) = self.s.get(self.i) {
            let two: String = [c, *n].iter().collect();
            if (two == "<-" || two == "<=") && self.s.get(self.i + 1) == Some(&'>') { self.i += 2; return Some(format!("{two}>")) }
            if ["+-", "-+", "!=", "<=", ">=", "->", "<-", "==", "=>"].contains(&two.as_str()) { self.i += 1; return Some(two) }
        }
        Some(self.s[from..self.i].iter().collect())
    }
    fn peek(&mut self) -> Option<String> {
        let i = self.i;
        let t = self.token();
        self.i = i;
        t
    }
    /// One part: a group without its brackets, or a single sign.
    fn part(&mut self) -> String {
        if self.peek().as_deref() == Some("{") { self.token(); return self.row(&["}"]) }
        self.atom().unwrap_or_default()
    }
    fn row(&mut self, stop: &[&str]) -> String {
        let mut v: Vec<String> = vec![];
        loop {
            let Some(t) = self.peek() else { break };
            if stop.contains(&t.to_ascii_lowercase().as_str()) { self.token(); break }
            if t.eq_ignore_ascii_case("over") || t.eq_ignore_ascii_case("atop") {
                self.token();
                // Upper part: the group or sign before, with its raised and lowered parts.
                let mut a = v.pop().unwrap_or_default();
                while v.last().is_some_and(|x| x.starts_with(['^', '_'])) || a.starts_with(['^', '_']) { match v.pop() { Some(x) => a = x + &a, None => break } }
                let mut b = self.part();
                while matches!(self.peek().as_deref(), Some("^" | "_")) { b += &self.atom().unwrap_or_default() }
                v.push(if t.eq_ignore_ascii_case("over") { format!("\\frac{{{}}}{{{b}}}", strip(&a)) } else { format!("{{{} \\atop {b}}}", strip(&a)) });
                continue;
            }
            match self.atom() { Some(a) => v.push(a), None => break }
        }
        let mut o = String::new();
        for a in v {
            // A command needs a gap before a letter.
            if o.chars().last().is_some_and(|c| c.is_ascii_alphabetic()) && a.starts_with(|c: char| c.is_ascii_alphabetic()) && o.rfind('\\').is_some_and(|i| o[i + 1..].chars().all(|c| c.is_ascii_alphabetic())) { o.push(' ') }
            o += &a;
        }
        o
    }
    fn grid(&mut self) -> String {
        if self.peek().as_deref() != Some("{") { return self.part() }
        self.token();
        let mut o = String::new();
        loop {
            // Rows end at "#", cells at "&".
            let from = self.i;
            let s = self.row(&["}", "#", "&"]);
            let end = self.s[from..self.i.min(self.s.len())].iter().rev().find(|c| !c.is_whitespace()).copied().unwrap_or('}');
            o += &s;
            match end { '#' => o += " \\\\ ", '&' => o += " & ", _ => return o }
            if self.i >= self.s.len() { return o }
        }
    }
    fn atom(&mut self) -> Option<String> {
        let t = self.token()?;
        let low = t.to_ascii_lowercase();
        Some(match low.as_str() {
            "{" => format!("{{{}}}", self.row(&["}"])),
            "}" => String::new(),
            "^" | "sup" => format!("^{{{}}}", self.part()),
            "_" | "sub" => format!("_{{{}}}", self.part()),
            "from" => format!("_{{{}}}", self.part()),
            "to" => format!("^{{{}}}", self.part()),
            "sqrt" => { let a = self.part(); if self.peek().is_some_and(|t| t.eq_ignore_ascii_case("of")) { self.token(); format!("\\sqrt[{a}]{{{}}}", self.part()) } else { format!("\\sqrt{{{a}}}") } }
            "root" => { let a = self.part(); if self.peek().is_some_and(|t| t.eq_ignore_ascii_case("of")) { self.token(); } format!("\\sqrt[{a}]{{{}}}", self.part()) }
            "frac" => { let a = self.part(); format!("\\frac{{{a}}}{{{}}}", self.part()) }
            "binom" => { let a = self.part(); format!("\\binom{{{a}}}{{{}}}", self.part()) }
            "left" => { let f = self.fence(); let x = self.row(&["right"]); format!("\\left{f} {x} \\right{}", self.fence()) }
            "rm" | "it" | "bold" => { let a = self.part(); format!("\\{}{{{a}}}", match low.as_str() { "rm" => "mathrm", "it" => "mathit", _ => "mathbf" }) }
            "~" => "\\ ".into(), "`" => "\\,".into(), "&" => "&".into(), "#" => "\\\\ ".into(),
            "<=" => "\\leq".into(), ">=" => "\\geq".into(), "<-" => "\\leftarrow".into(), "<->" => "\\leftrightarrow".into(), "<=>" => "\\Leftrightarrow".into(), "=>" => "\\Rightarrow".into(), "==" => "\\equiv".into(),
            "%" => "\\%".into(), "$" => "\\$".into(), "'" => "'".into(),
            "over" | "atop" | "of" | "right" => String::new(),
            _ if t.starts_with('"') => format!("\\text{{{}}}", t.trim_matches('"')),
            _ => {
                if let Some(a) = ACCENTS.iter().find(|a| a.0 == t) { return Some(format!("\\{}{{{}}}", a.1, self.part())) }
                if let Some(g) = GRIDS.iter().find(|g| g.0 == low) { return Some(format!("\\begin{{{0}}}{1}\\end{{{0}}}", g.1.replace("array", "matrix"), self.grid())) }
                if let Some(p) = PAIRS.iter().find(|p| p.0 == t).or_else(|| PAIRS.iter().find(|p| p.0 == low)) { return Some(format!("\\{}", p.1)) }
                if t.chars().all(|c| c.is_ascii_alphabetic()) && t.len() > 1 { format!("\\mathrm{{{t}}}") } else if t.chars().any(|c| crate::model::lang_of(c) == 0) { format!("\\text{{{t}}}") } else { t }
            }
        })
    }
    fn fence(&mut self) -> String {
        match self.token().as_deref() {
            Some("{") | Some("LBRACE") | Some("lbrace") => "\\{".into(), Some("}") | Some("RBRACE") | Some("rbrace") => "\\}".into(),
            Some(t) if t.chars().count() == 1 => t.into(), Some("vert") => "|".into(), Some("lfloor") => "\\lfloor".into(), Some("rfloor") => "\\rfloor".into(), Some("lceil") => "\\lceil".into(), Some("rceil") => "\\rceil".into(), _ => ".".into(),
        }
    }
}
fn strip(s: &str) -> &str {
    let Some(x) = s.strip_prefix('{').and_then(|x| x.strip_suffix('}')) else { return s };
    let mut d = 0;
    for c in x.chars() { match c { '{' => d += 1, '}' => { d -= 1; if d < 0 { return s } } _ => {} } }
    x
}
pub fn from_script(s: &str) -> String {
    Script { s: s.chars().collect(), i: 0 }.row(&[])
}

struct Tex {
    s: Vec<char>,
    i: usize,
}
impl Tex {
    fn space(&mut self) { while self.s.get(self.i).is_some_and(|c| c.is_whitespace()) { self.i += 1 } }
    fn token(&mut self) -> Option<String> {
        self.space();
        let c = *self.s.get(self.i)?;
        let from = self.i;
        self.i += 1;
        if c == '\\' {
            if self.s.get(self.i).is_some_and(|c| c.is_ascii_alphabetic()) { while self.s.get(self.i).is_some_and(|c| c.is_ascii_alphabetic()) { self.i += 1 } } else { self.i += 1 }
        }
        Some(self.s[from..self.i.min(self.s.len())].iter().collect())
    }
    fn peek(&mut self) -> Option<String> { let i = self.i; let t = self.token(); self.i = i; t }
    fn arg(&mut self) -> String {
        self.space();
        if self.s.get(self.i) == Some(&'{') { self.i += 1; return self.row("}") }
        self.atom().unwrap_or_default()
    }
    fn raw(&mut self) -> String {
        self.space();
        if self.s.get(self.i) != Some(&'{') { return self.token().unwrap_or_default() }
        let from = self.i + 1;
        while self.s.get(self.i).is_some_and(|c| *c != '}') { self.i += 1 }
        self.i += 1;
        self.s[from..(self.i - 1).min(self.s.len())].iter().collect()
    }
    fn row(&mut self, stop: &str) -> String {
        let mut v = vec![];
        while let Some(t) = self.peek() {
            if t == stop { self.token(); break }
            match self.atom() { Some(a) => if !a.is_empty() { v.push(a) }, None => break }
        }
        v.join(" ")
    }
    fn fence(&mut self) -> String {
        match self.token().as_deref() { Some("\\{") => "{".into(), Some("\\}") => "}".into(), Some(".") | None => ".".into(), Some("\\langle") => "<".into(), Some("\\rangle") => ">".into(), Some("\\|") | Some("\\vert") | Some("\\lvert") | Some("\\rvert") => "|".into(), Some(t) => t.trim_start_matches('\\').into() }
    }
    fn atom(&mut self) -> Option<String> {
        let t = self.token()?;
        let Some(w) = t.strip_prefix('\\') else {
            return Some(match t.as_str() { "{" => format!("{{{}}}", self.row("}")), "}" => String::new(), "^" | "_" => format!("{t}{{{}}}", self.arg()), "~" => "~".into(), _ => t });
        };
        Some(match w {
            "frac" | "dfrac" | "tfrac" | "cfrac" => { let a = self.arg(); format!("{{{a}}} over {{{}}}", self.arg()) }
            "binom" | "dbinom" => { let a = self.arg(); format!("binom {{{a}}} {{{}}}", self.arg()) }
            "sqrt" => { self.space(); if self.s.get(self.i) == Some(&'[') { self.i += 1; let n = self.row("]"); format!("root {{{n}}} of {{{}}}", self.arg()) } else { format!("sqrt {{{}}}", self.arg()) } }
            "left" => { let f = self.fence(); let x = self.row("\\right"); format!("left {f} {x} right {}", self.fence()) }
            "text" | "textrm" | "mbox" | "textbf" => format!("\"{}\"", self.raw()),
            "mathrm" | "operatorname" | "rm" => format!("rm {{{}}}", self.arg()),
            "mathbf" | "boldsymbol" | "bm" => format!("bold {{{}}}", self.arg()),
            "mathit" => format!("it {{{}}}", self.arg()),
            "mathbb" | "mathcal" | "mathscr" | "mathfrak" | "mathsf" => format!("rm {{{}}}", self.arg()),
            "begin" => {
                let name = self.raw();
                if name == "array" { self.raw(); }
                let g = GRIDS.iter().find(|g| g.1 == name.trim_end_matches('*')).map_or("eqalign", |g| g.0);
                let x = self.row("\\end");
                self.raw();
                format!("{g}{{{x}}}")
            }
            "end" => { self.raw(); String::new() }
            "\\" => "#".into(), "," | ":" | ";" => "`".into(), " " => "~".into(), "!" => String::new(), "quad" => "~~".into(), "qquad" => "~~~~".into(),
            "{" => "LBRACE".into(), "}" => "RBRACE".into(), "%" | "$" | "#" | "&" | "_" => w.into(), "|" => "|".into(),
            "limits" | "nolimits" | "displaystyle" | "textstyle" | "nonumber" | "right" | "big" | "Big" | "bigg" | "Bigg" | "bigl" | "bigr" => String::new(),
            _ => {
                if let Some(a) = ACCENTS.iter().find(|a| a.1 == w) { return Some(format!("{} {{{}}}", a.0, self.arg())) }
                PAIRS.iter().find(|p| p.1 == w).map_or(w, |p| p.0).to_string()
            }
        })
    }
}
pub fn to_script(s: &str) -> String {
    Tex { s: s.trim().chars().collect(), i: 0 }.row("")
}
