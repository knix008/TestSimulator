//! The equation language of the HWP family ("{a} over {b}", "sqrt {x}", "LEFT ( … RIGHT )") turned into
//! the TeX our equations are written in (math.rs) and back.

use crate::math::{self, Node};

/// What stands for a symbol: its names (as they are typed) and the symbol.
const SYMBOLS: &[(&str, &str)] = &[
    ("INF", "∞"), ("inf", "∞"), ("infinity", "∞"), ("ALEPH", "ℵ"), ("aleph", "ℵ"), ("HBAR", "ℏ"), ("hbar", "ℏ"), ("IMATH", "ı"), ("JMATH", "ȷ"), ("ELL", "ℓ"), ("LITER", "ℓ"), ("WP", "℘"), ("IMAG", "ℑ"), ("REIMAGE", "ℜ"),
    ("ANGSTROM", "Å"), ("MHO", "℧"), ("OHM", "Ω"), ("CDOTS", "⋯"), ("cdots", "⋯"), ("LDOTS", "…"), ("ldots", "…"), ("DOTS", "…"), ("dots", "…"), ("VDOTS", "⋮"), ("vdots", "⋮"), ("DDOTS", "⋱"), ("ddots", "⋱"),
    ("TRIANGLE", "△"), ("triangle", "△"), ("TRIANGLED", "▽"), ("ANGLE", "∠"), ("angle", "∠"), ("MSANGLE", "∡"), ("SANGLE", "∢"), ("RTANGLE", "⊾"), ("BOT", "⊥"), ("bot", "⊥"), ("PERP", "⊥"), ("perp", "⊥"), ("TOP", "⊤"), ("top", "⊤"),
    ("LAPLACE", "ℒ"), ("CENTIGRADE", "℃"), ("FAHRENHEIT", "℉"), ("DEG", "°"), ("deg", "°"), ("prime", "′"), ("PRIME", "′"), ("LSLANT", "/"), ("ATT", "@"), ("HUND", "‰"), ("THOU", "‱"), ("WELL", "♯"), ("BASE", "△"), ("BENZENE", "⌬"),
    ("TIMES", "×"), ("times", "×"), ("DIV", "÷"), ("div", "÷"), ("DIVIDE", "÷"), ("PLUSMINUS", "±"), ("plusminus", "±"), ("pm", "±"), ("MINUSPLUS", "∓"), ("minusplus", "∓"), ("mp", "∓"), ("CDOT", "⋅"), ("cdot", "⋅"), ("CIRC", "∘"), ("circ", "∘"),
    ("BULLET", "∙"), ("bullet", "∙"), ("AST", "∗"), ("ast", "∗"), ("STAR", "★"), ("star", "★"), ("DSUM", "⊞"), ("NEQ", "≠"), ("neq", "≠"), ("ne", "≠"), ("NE", "≠"), ("!=", "≠"), ("LEQ", "≤"), ("leq", "≤"), ("LE", "≤"), ("le", "≤"), ("<=", "≤"),
    ("GEQ", "≥"), ("geq", "≥"), ("GE", "≥"), ("ge", "≥"), (">=", "≥"), ("<<", "≪"), ("ll", "≪"), (">>", "≫"), ("gg", "≫"), ("LLL", "⋘"), ("<<<", "⋘"), ("GGG", "⋙"), (">>>", "⋙"), ("APPROX", "≈"), ("approx", "≈"), ("SIM", "∼"), ("sim", "∼"),
    ("SIMEQ", "≃"), ("simeq", "≃"), ("CONG", "≅"), ("cong", "≅"), ("EQUIV", "≡"), ("equiv", "≡"), ("==", "≡"), ("ASYMP", "≍"), ("DOTEQ", "≐"), ("doteq", "≐"), ("PROPTO", "∝"), ("propto", "∝"), ("CUP", "∪"), ("cup", "∪"), ("UNION", "∪"), ("SMALLUNION", "∪"),
    ("CAP", "∩"), ("cap", "∩"), ("INTER", "∩"), ("SMALLINTER", "∩"), ("SUBSET", "⊂"), ("subset", "⊂"), ("SUPERSET", "⊃"), ("SUPSET", "⊃"), ("supset", "⊃"), ("SUBSETEQ", "⊆"), ("subseteq", "⊆"), ("SUPSETEQ", "⊇"), ("supseteq", "⊇"),
    ("SQSUBSET", "⊏"), ("SQSUPSET", "⊐"), ("SQSUBSETEQ", "⊑"), ("SQSUPSETEQ", "⊒"), ("IN", "∈"), ("in", "∈"), ("NOTIN", "∉"), ("notin", "∉"), ("OWNS", "∋"), ("owns", "∋"), ("NI", "∋"), ("ni", "∋"), ("PREC", "≺"), ("prec", "≺"), ("SUCC", "≻"), ("succ", "≻"),
    ("FORALL", "∀"), ("forall", "∀"), ("EXIST", "∃"), ("exist", "∃"), ("exists", "∃"), ("LNOT", "¬"), ("lnot", "¬"), ("WEDGE", "∧"), ("wedge", "∧"), ("LAND", "∧"), ("land", "∧"), ("VEE", "∨"), ("vee", "∨"), ("LOR", "∨"), ("lor", "∨"), ("XOR", "⊻"),
    ("PARTIAL", "∂"), ("partial", "∂"), ("NABLA", "∇"), ("nabla", "∇"), ("EMPTYSET", "∅"), ("emptyset", "∅"), ("THEREFORE", "∴"), ("therefore", "∴"), ("BECAUSE", "∵"), ("because", "∵"), ("IDENTICAL", "∷"), ("VDASH", "⊢"), ("vdash", "⊢"), ("HLEFT", "⊣"),
    ("MODELS", "⊨"), ("models", "⊨"), ("DAGGER", "†"), ("dagger", "†"), ("DDAGGER", "‡"), ("ddagger", "‡"), ("BIGCIRC", "○"), ("DIAMOND", "◇"), ("ISO", "⋄"), ("BOX", "□"),
    ("rarrow", "→"), ("larrow", "←"), ("->", "→"), ("<-", "←"), ("uparrow", "↑"), ("downarrow", "↓"), ("lrarrow", "↔"), ("<->", "↔"), ("udarrow", "↕"), ("LARROW", "⇐"), ("RARROW", "⇒"), ("UPARROW", "⇑"), ("DOWNARROW", "⇓"), ("LRARROW", "⇔"), ("UDARROW", "⇕"),
    ("NWARROW", "↖"), ("nwarrow", "↖"), ("NEARROW", "↗"), ("nearrow", "↗"), ("SWARROW", "↙"), ("swarrow", "↙"), ("SEARROW", "↘"), ("searrow", "↘"), ("mapsto", "↦"), ("MAPSTO", "↦"), ("HOOKLEFT", "↩"), ("HOOKRIGHT", "↪"), ("hookright", "↪"), ("to", "→"),
    ("rightarrow", "→"), ("leftarrow", "←"), ("Rightarrow", "⇒"), ("vert", "|"), ("VERT", "‖"), ("line", "|"), ("LINE", "|"), ("dline", "‖"), ("DLINE", "‖"), ("lbrace", "\\{"), ("rbrace", "\\}"), ("LBRACE", "\\{"), ("RBRACE", "\\}"),
    ("LFLOOR", "⌊"), ("RFLOOR", "⌋"), ("LCEIL", "⌈"), ("RCEIL", "⌉"),
];

/// Large operators: their names and the TeX of each.
const LARGE: &[(&str, &str)] = &[
    ("sum", "\\sum"), ("smallsum", "\\sum"), ("prod", "\\prod"), ("smallprod", "\\prod"), ("coprod", "\\coprod"), ("smcoprod", "\\coprod"), ("amalg", "\\coprod"), ("int", "\\int"), ("integral", "\\int"), ("smallint", "\\int"), ("dint", "\\iint"), ("tint", "\\iiint"),
    ("oint", "\\oint"), ("smalloint", "\\oint"), ("odint", "∯"), ("otint", "∰"), ("bigcup", "\\bigcup"), ("bigcap", "\\bigcap"), ("bigwedge", "\\bigwedge"), ("bigvee", "\\bigvee"), ("bigoplus", "\\bigoplus"), ("bigotimes", "\\bigotimes"),
    ("sqcup", "⊔"), ("bigsqcup", "⊔"), ("sqcap", "⊓"), ("bigsqcap", "⊓"), ("uplus", "⊎"), ("biguplus", "⊎"), ("oplus", "⊕"), ("otimes", "⊗"), ("odot", "⊙"), ("bigodot", "⊙"), ("ominus", "⊖"), ("bigominus", "⊖"), ("odiv", "⊘"), ("bigodiv", "⊘"), ("oslash", "⊘"),
];

const GREEK: &[&str] = &[
    "alpha", "beta", "gamma", "delta", "epsilon", "varepsilon", "zeta", "eta", "theta", "vartheta", "iota", "kappa", "lambda", "mu", "nu", "xi", "omicron", "pi", "varpi", "rho", "varrho", "sigma", "varsigma", "tau", "upsilon", "phi", "varphi", "chi", "psi", "omega",
];
/// The letters of GREEK, in its order.
const GREEK_LETTERS: &str = "αβγδϵεζηθϑικλμνξοπϖρϱσςτυϕφχψω";
/// The capitals; those that look like Latin ones have no command in TeX.
const CAPITALS: &[(&str, &str, &str)] = &[
    ("alpha", "Α", "Α"), ("beta", "Β", "Β"), ("gamma", "\\Gamma", "Γ"), ("delta", "\\Delta", "Δ"), ("epsilon", "Ε", "Ε"), ("zeta", "Ζ", "Ζ"), ("eta", "Η", "Η"), ("theta", "\\Theta", "Θ"), ("iota", "Ι", "Ι"), ("kappa", "Κ", "Κ"), ("lambda", "\\Lambda", "Λ"), ("mu", "Μ", "Μ"),
    ("nu", "Ν", "Ν"), ("xi", "\\Xi", "Ξ"), ("omicron", "Ο", "Ο"), ("pi", "\\Pi", "Π"), ("rho", "Ρ", "Ρ"), ("sigma", "\\Sigma", "Σ"), ("tau", "Τ", "Τ"), ("upsilon", "\\Upsilon", "Υ"), ("phi", "\\Phi", "Φ"), ("chi", "Χ", "Χ"), ("psi", "\\Psi", "Ψ"), ("omega", "\\Omega", "Ω"),
];
const FUNCTIONS: &[&str] = &[
    "sin", "cos", "tan", "cot", "sec", "csc", "cosec", "arcsin", "arccos", "arctan", "sinh", "cosh", "tanh", "coth", "sech", "csch", "log", "ln", "lg", "exp", "det", "dim", "ker", "hom", "arg", "max", "min", "gcd", "mod", "if", "for", "and", "Pr",
];
/// Functions TeX has no command for.
const PLAIN_FUNCTIONS: &[&str] = &["cosec", "sech", "csch", "mod", "if", "for", "and"];
const ACCENTS: &[(&str, &str)] = &[
    ("bar", "\\overline"), ("overline", "\\overline"), ("vec", "\\vec"), ("overrightarrow", "\\vec"), ("overleftarrow", "\\overleftarrow"), ("dyad", "\\overline"), ("hat", "\\hat"), ("widehat", "\\hat"), ("tilde", "\\tilde"), ("widetilde", "\\tilde"), ("dot", "\\dot"),
    ("ddot", "\\ddot"), ("acute", "\\acute"), ("grave", "\\grave"), ("check", "\\check"), ("breve", "\\breve"), ("arch", "\\breve"), ("under", "\\underline"), ("underline", "\\underline"), ("overbrace", "\\overbrace"), ("underbrace", "\\underbrace"),
];
/// Words with a job of their own.
const WORDS: &[&str] = &[
    "over", "atop", "sqrt", "root", "of", "left", "right", "rm", "it", "bold", "sup", "sub", "lsup", "lsub", "lim", "matrix", "pmatrix", "bmatrix", "dmatrix", "cases", "pile", "lpile", "rpile", "eqalign", "rel", "buildrel", "not", "color", "choose", "binom", "bigg",
    "box", "phantom", "underover", "longdiv",
];
/// What a letter may follow without a space ("sinx", "rmAB", "overa").
const GLUED: &[&str] = &[
    "rm", "it", "bold", "over", "sqrt", "root", "times", "left", "right", "sinh", "cosh", "tanh", "coth", "sin", "cos", "tan", "sec", "csc", "cot", "log", "ln", "lim", "bar", "vec", "dyad", "hat", "tilde", "ddot", "overline", "underline", "overrightarrow", "widehat",
    "widetilde", "leq", "geq", "neq", "triangle", "angle", "cap", "cup", "cdots", "ldots", "vdots", "cdot", "therefore", "because", "prime", "sum", "int", "rarrow", "larrow", "approx", "equiv", "partial", "inf", "bullet", "plusminus", "sim", "box",
];
/// How deep groups may stand in groups.
const DEEP: u32 = 60;

fn symbol(word: &str) -> Option<&'static str> {
    SYMBOLS.iter().find(|(n, _)| *n == word).map(|(_, s)| *s)
}

/// Written in small letters only, or in capitals only.
fn alike(word: &str) -> bool {
    word == word.to_ascii_lowercase() || word == word.to_ascii_uppercase()
}

fn large(word: &str) -> Option<&'static str> {
    let low = word.to_ascii_lowercase();
    LARGE.iter().find(|(n, _)| *n == low && alike(word)).map(|(_, t)| *t)
}

fn greek(word: &str) -> Option<String> {
    let low = word.to_ascii_lowercase();
    if word == low {
        return GREEK.contains(&word).then(|| format!("\\{word}"));
    }
    if word[1..] != low[1..] && word != word.to_ascii_uppercase() {
        return None;
    }
    CAPITALS.iter().find(|(n, ..)| *n == low).map(|(_, t, _)| t.to_string())
}

fn known(word: &str) -> bool {
    let low = word.to_ascii_lowercase();
    symbol(word).is_some() || large(word).is_some() || greek(word).is_some() || FUNCTIONS.contains(&low.as_str()) || WORDS.contains(&low.as_str()) || (alike(word) && ACCENTS.iter().any(|(n, _)| *n == low))
}

/// How much of the front of a run of letters is a word of the language.
fn glued(word: &str) -> Option<usize> {
    (2..word.len()).rev().find(|n| {
        let part = &word[..*n];
        let low = part.to_ascii_lowercase();
        ((alike(part) || part[1..] == low[1..]) && GLUED.contains(&low.as_str())) || (greek(part).is_some() && (*n > 2 || matches!(part, "pi" | "xi")))
    })
}

#[derive(Debug, Clone, PartialEq)]
enum Tok {
    Word(String),
    Number(String),
    Sign(String),
    Quoted(String),
    Open,
    Close,
    Sup,
    Sub,
    Cell,
    Line,
    Wide,
    Thin,
}

/// The tokens, each with whether a space stands before it.
fn tokens(script: &str) -> Vec<(Tok, bool)> {
    let chars: Vec<char> = script.chars().collect();
    let text = |from: usize, to: usize| chars[from..to.min(chars.len())].iter().collect::<String>();
    let mut out: Vec<(Tok, bool)> = Vec::new();
    let mut i = 0;
    let mut spaced = false;
    while i < chars.len() {
        let c = chars[i];
        let from = i;
        i += 1;
        let tok = match c {
            c if c.is_whitespace() || c == '\\' => {
                spaced |= c != '\\';
                continue;
            }
            '{' => Tok::Open,
            '}' => Tok::Close,
            '^' => Tok::Sup,
            '_' => Tok::Sub,
            '&' => Tok::Cell,
            '#' => Tok::Line,
            '~' => Tok::Wide,
            '`' => Tok::Thin,
            '"' => {
                let end = (i..chars.len()).find(|k| chars[*k] == '"').unwrap_or(chars.len());
                i = end + 1;
                Tok::Quoted(text(from + 1, end))
            }
            '0'..='9' => {
                while i < chars.len() && (chars[i].is_ascii_digit() || (chars[i] == '.' && chars.get(i + 1).is_some_and(char::is_ascii_digit))) {
                    i += 1;
                }
                Tok::Number(text(from, i))
            }
            c if c.is_ascii_alphabetic() => {
                while i < chars.len() && chars[i].is_ascii_alphabetic() {
                    i += 1;
                }
                let mut word = text(from, i);
                while !known(&word) {
                    let Some(n) = glued(&word) else { break };
                    out.push((Tok::Word(word[..n].to_string()), std::mem::take(&mut spaced)));
                    word = word[n..].to_string();
                }
                Tok::Word(word)
            }
            _ => {
                let n = [3, 2].into_iter().find(|n| from + n <= chars.len() && symbol(&text(from, from + n)).is_some()).unwrap_or(1);
                i = from + n;
                Tok::Sign(text(from, i))
            }
        };
        out.push((tok, std::mem::take(&mut spaced)));
    }
    out
}

struct Reader {
    toks: Vec<(Tok, bool)>,
    at: usize,
    depth: u32,
    /// Upright and bold letters, until the group ends or "it".
    rm: bool,
    bold: bool,
}

impl Reader {
    fn peek(&self) -> Option<&Tok> {
        self.toks.get(self.at).map(|t| &t.0)
    }

    fn word_is(&self, word: &str) -> bool {
        matches!(self.peek(), Some(Tok::Word(w)) if w.eq_ignore_ascii_case(word))
    }

    fn look(&mut self, word: &str) {
        match word {
            "rm" => self.rm = true,
            "bold" => self.bold = true,
            _ => (self.rm, self.bold) = (false, false),
        }
        self.at += 1;
    }

    /// Everything up to a closer, a cell's end or a line's end, as pieces of TeX.
    fn row(&mut self) -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        while let Some(t) = self.peek().cloned() {
            let low = if let Tok::Word(w) = &t { w.to_ascii_lowercase() } else { String::new() };
            match (&t, low.as_str()) {
                (Tok::Close | Tok::Cell | Tok::Line, _) | (_, "right") => break,
                (Tok::Sup | Tok::Sub, _) => {
                    let base = out.pop().unwrap_or_default();
                    let joined = self.scripts(base);
                    out.push(joined);
                }
                (_, "over" | "atop" | "choose") => {
                    self.at += 1;
                    // (What stands before it: its last group or letters; spaces do not count.)
                    while out.len() > 1 && matches!(out.last().map(String::as_str), Some("~" | "\\,")) {
                        out.pop();
                    }
                    let above = out.pop().unwrap_or_default();
                    while matches!(self.peek(), Some(Tok::Wide | Tok::Thin)) {
                        self.at += 1;
                    }
                    let sign = matches!(self.peek(), Some(Tok::Sign(s)) if s == "-" || s == "+");
                    let mut below = self.piece();
                    if sign {
                        below.push_str(&self.piece());
                    }
                    out.push(match low.as_str() {
                        "over" => format!("\\frac{{{above}}}{{{below}}}"),
                        "atop" => format!("\\begin{{matrix}}{above}\\\\{below}\\end{{matrix}}"),
                        _ => format!("\\binom{{{above}}}{{{below}}}"),
                    });
                }
                (_, "sup") => self.toks[self.at].0 = Tok::Sup,
                (_, "sub") => self.toks[self.at].0 = Tok::Sub,
                (_, "rm" | "it" | "bold") => self.look(&low),
                (_, "lsup" | "lsub") => {
                    self.at += 1;
                    let script = self.piece();
                    out.push(format!("{{}}{}{{{script}}}", if low == "lsup" { '^' } else { '_' }));
                }
                _ => {
                    let piece = self.piece();
                    out.push(piece);
                }
            }
        }
        out
    }

    /// One piece with the scripts after it.
    fn piece(&mut self) -> String {
        // (A change of the letters' look before a piece goes on after it.)
        while let Some(word) = ["rm", "it", "bold"].into_iter().find(|w| self.word_is(w)) {
            self.look(word);
        }
        let base = self.atom();
        if matches!(self.peek(), Some(Tok::Sup | Tok::Sub)) { self.scripts(base) } else { base }
    }

    fn scripts(&mut self, base: String) -> String {
        let (mut sub, mut sup): (Option<String>, Option<String>) = (None, None);
        loop {
            match self.peek() {
                Some(Tok::Sup) if sup.is_none() => {
                    self.at += 1;
                    sup = Some(self.operand(Tok::Sub));
                }
                Some(Tok::Sub) if sub.is_none() => {
                    self.at += 1;
                    sub = Some(self.operand(Tok::Sup));
                }
                _ => break,
            }
        }
        // (A group as the base keeps its braces; one letter or one command has none.)
        let one = base.chars().count() == 1 || (base.starts_with('\\') && base[1..].chars().all(|c| c.is_ascii_alphabetic())) || (base.starts_with("\\mathrm{") && base.find('}') == Some(base.len() - 1));
        let mut out = if one { base } else { format!("{{{base}}}") };
        if let Some(s) = sub {
            out.push_str(&format!("_{{{s}}}"));
        }
        if let Some(s) = sup {
            out.push_str(&format!("^{{{s}}}"));
        }
        out
    }

    /// A script: a group, or all that follows without a space.
    fn operand(&mut self, other: Tok) -> String {
        while matches!(self.peek(), Some(Tok::Wide | Tok::Thin)) {
            self.at += 1;
        }
        if self.peek() == Some(&Tok::Open) {
            return self.atom();
        }
        let mut pieces = Vec::new();
        let start = self.at;
        while let Some((t, spaced)) = self.toks.get(self.at).cloned() {
            let first = self.at == start;
            let stop = match &t {
                Tok::Close | Tok::Cell | Tok::Line | Tok::Wide | Tok::Thin => true,
                Tok::Open => !first,
                Tok::Sign(s) if [")", "]", ",", "=", "|"].contains(&s.as_str()) => !first,
                Tok::Word(w) => w.eq_ignore_ascii_case("right") || (!first && (w.eq_ignore_ascii_case("over") || w.eq_ignore_ascii_case("atop"))),
                t => *t == other,
            };
            if stop || (spaced && !first) || self.depth > DEEP {
                break;
            }
            self.depth += 1;
            pieces.push(self.piece());
            self.depth -= 1;
        }
        join(&pieces)
    }

    /// A group with its braces off, or the piece that stands there.
    fn group(&mut self) -> String {
        if self.peek() != Some(&Tok::Open) {
            if self.depth > DEEP {
                self.at += 1;
                return String::new();
            }
            self.depth += 1;
            let piece = self.piece();
            self.depth -= 1;
            return piece;
        }
        self.inside("", "")
    }

    /// What stands between braces; `cell` and `line` are written where the cells and lines end.
    fn inside(&mut self, cell: &str, line: &str) -> String {
        self.at += 1;
        let look = (self.rm, self.bold);
        self.depth += 1;
        let mut out = String::new();
        while self.at < self.toks.len() {
            if self.depth < DEEP {
                let piece = join(&self.row());
                out = join(&[out, piece]);
            }
            match self.peek() {
                Some(Tok::Close) => {
                    self.at += 1;
                    break;
                }
                Some(Tok::Cell) => out.push_str(cell),
                Some(Tok::Line) => out.push_str(line),
                _ => {}
            }
            self.at += 1;
        }
        self.depth -= 1;
        (self.rm, self.bold) = look;
        out
    }

    /// Rows of cells.
    fn rows(&mut self, name: &str) -> String {
        let body = if self.peek() == Some(&Tok::Open) { self.inside(" & ", " \\\\ ") } else { self.group() };
        format!("\\begin{{{name}}}{body}\\end{{{name}}}")
    }

    /// The sign after LEFT or RIGHT.
    fn fence(&mut self) -> String {
        let sign = match self.peek() {
            Some(Tok::Open) => "\\{",
            Some(Tok::Close) => "\\}",
            Some(Tok::Sign(s)) => match s.as_str() {
                "(" => "(",
                ")" => ")",
                "[" => "[",
                "]" => "]",
                "|" => "|",
                "." => ".",
                "/" => "/",
                "‖" => "\\|",
                "<" => "\\langle ",
                ">" => "\\rangle ",
                _ => "",
            },
            Some(Tok::Word(w)) => match w.to_ascii_lowercase().as_str() {
                "lbrace" => "\\{",
                "rbrace" => "\\}",
                "line" | "vert" => "|",
                "dline" => "\\|",
                "lfloor" => "\\lfloor ",
                "rfloor" => "\\rfloor ",
                "lceil" => "\\lceil ",
                "rceil" => "\\rceil ",
                _ => "",
            },
            _ => "",
        };
        if sign.is_empty() {
            return ".".into();
        }
        self.at += 1;
        sign.into()
    }

    fn atom(&mut self) -> String {
        let Some(t) = self.peek().cloned() else { return String::new() };
        match t {
            Tok::Open => return self.inside("", ""),
            // (Not a piece: it ends the row it is in.)
            Tok::Close | Tok::Cell | Tok::Line => return String::new(),
            _ => self.at += 1,
        }
        match t {
            Tok::Number(n) if self.bold => format!("\\mathbf{{{n}}}"),
            Tok::Number(n) => n,
            Tok::Sign(s) => match symbol(&s).unwrap_or(&s) {
                s @ ("%" | "$") => format!("\\{s}"),
                s => s.to_string(),
            },
            Tok::Quoted(q) => format!("\\text{{{}}}", q.replace(['{', '}'], "")),
            Tok::Wide => "~".into(),
            Tok::Thin => "\\,".into(),
            Tok::Word(w) => self.word(&w),
            _ => String::new(),
        }
    }

    fn word(&mut self, w: &str) -> String {
        let low = w.to_ascii_lowercase();
        match low.as_str() {
            "sqrt" | "root" => {
                let first = self.group();
                if self.word_is("of") {
                    self.at += 1;
                    let body = self.group();
                    return format!("\\sqrt[{first}]{{{body}}}");
                }
                return format!("\\sqrt{{{first}}}");
            }
            "left" => {
                let open = self.fence();
                let look = (self.rm, self.bold);
                self.depth += 1;
                let mut body = String::new();
                while self.depth < DEEP {
                    let piece = join(&self.row());
                    body = join(&[body, piece]);
                    match self.peek() {
                        Some(Tok::Cell | Tok::Line) => self.at += 1,
                        _ => break,
                    }
                }
                self.depth -= 1;
                let mut close = ".".to_string();
                if self.word_is("right") {
                    self.at += 1;
                    close = self.fence();
                }
                (self.rm, self.bold) = look;
                return format!("\\left{open}{body}\\right{close}");
            }
            "matrix" | "pmatrix" | "bmatrix" | "cases" => return self.rows(&low),
            "dmatrix" => return self.rows("vmatrix"),
            "pile" | "rpile" => return self.rows("matrix"),
            "eqalign" | "lpile" => return self.rows("aligned"),
            "lim" => return "\\lim".into(),
            "rel" | "buildrel" => {
                let arrow = self.group();
                let above = self.group();
                let below = if low == "rel" && self.peek() == Some(&Tok::Open) { self.group() } else { String::new() };
                // Words over (and under) the arrow: a stack.
                let over = if above.trim().is_empty() { format!("{{{arrow}}}") } else { format!("\\overset{{{above}}}{{{arrow}}}") };
                return if below.trim().is_empty() { over } else { format!("\\underset{{{below}}}{{{over}}}") };
            }
            "not" => {
                let next = self.group();
                return match next.trim() {
                    "=" => "≠".into(),
                    "∈" => "∉".into(),
                    "⊂" => "⊄".into(),
                    "≡" => "≢".into(),
                    other => format!("{other}\u{338}"),
                };
            }
            "color" => {
                // (Three numbers; the letters keep the equation's own colour.)
                if self.peek() == Some(&Tok::Open) {
                    self.inside("", "");
                }
                return self.group();
            }
            "binom" => {
                let a = self.group();
                let b = self.group();
                return format!("\\binom{{{a}}}{{{b}}}");
            }
            "bigg" | "phantom" => return self.group(),
            "box" if w != "BOX" => return self.group(),
            "underover" | "longdiv" | "of" | "right" | "over" | "atop" => return String::new(),
            _ => {}
        }
        if let Some(s) = symbol(w) {
            return s.to_string();
        }
        if let Some(t) = large(w) {
            return t.into();
        }
        if let Some(g) = greek(w) {
            return g;
        }
        if let Some((_, tex)) = ACCENTS.iter().find(|(n, _)| *n == low && alike(w)) {
            let body = self.group();
            return format!("{tex}{{{body}}}");
        }
        for name in [w, low.as_str()] {
            if FUNCTIONS.contains(&name) {
                return if PLAIN_FUNCTIONS.contains(&name) { format!("\\mathrm{{{name}}}") } else { format!("\\{name}") };
            }
        }
        match (self.rm, self.bold) {
            (_, true) => format!("\\mathbf{{{w}}}"),
            (true, _) => format!("\\mathrm{{{w}}}"),
            _ => w.to_string(),
        }
    }
}

/// Pieces side by side: a command's name and a letter after it stay apart.
fn join(pieces: &[String]) -> String {
    let mut out = String::new();
    for p in pieces {
        let open = out.rfind('\\').is_some_and(|i| i + 1 < out.len() && out[i + 1..].chars().all(|c| c.is_ascii_alphabetic()));
        if open && p.starts_with(|c: char| c.is_ascii_alphabetic()) {
            out.push(' ');
        }
        out.push_str(p);
    }
    out
}

/// The TeX of an equation in the HWP family's language.
pub fn to_tex(script: &str) -> String {
    let mut r = Reader { toks: tokens(script), at: 0, depth: 0, rm: false, bold: false };
    let mut out = String::new();
    while r.at < r.toks.len() {
        let piece = join(&r.row());
        out = join(&[out, piece]);
        // (A closer, a cell or a line with nothing around it.)
        if r.peek() == Some(&Tok::Line) {
            out.push('~');
        }
        r.at += 1;
    }
    out.trim().to_string()
}

// ───────────────────────── and back

/// An equation's TeX in the HWP family's language.
pub fn from_tex(tex: &str) -> String {
    let mut out = String::new();
    write(&math::parse(tex), &mut out);
    out.split(' ').filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ")
}

fn in_braces(node: &Node, out: &mut String) {
    out.push_str(" {");
    write(node, out);
    out.push_str("} ");
}

/// What a symbol or a Greek letter is called.
fn name_of(text: &str) -> Option<String> {
    if let Some(i) = GREEK_LETTERS.chars().position(|g| text.chars().eq([g])) {
        return Some(GREEK[i].into());
    }
    if let Some((n, ..)) = CAPITALS.iter().find(|(_, _, g)| *g == text) {
        return Some(n.to_ascii_uppercase());
    }
    let name = SYMBOLS.iter().find(|(n, s)| *s == text && n.chars().all(char::is_alphabetic))?.0;
    Some(name.into())
}

/// A bold letter's plain form.
fn plain_letter(c: char) -> Option<char> {
    let code = c as u32;
    match code {
        0x1D400..=0x1D419 => char::from_u32(code - 0x1D400 + 65),
        0x1D41A..=0x1D433 => char::from_u32(code - 0x1D41A + 97),
        0x1D7CE..=0x1D7D7 => char::from_u32(code - 0x1D7CE + 48),
        _ => None,
    }
}

const LARGE_SIGNS: &[(&str, &str)] = &[
    ("∑", "sum"), ("∏", "prod"), ("∐", "coprod"), ("∫", "int"), ("∬", "dint"), ("∭", "tint"), ("∮", "oint"), ("⋃", "BIGCUP"), ("⋂", "BIGCAP"), ("⨁", "BIGOPLUS"), ("⨂", "BIGOTIMES"), ("⋁", "BIGVEE"), ("⋀", "BIGWEDGE"),
];

fn write(node: &Node, out: &mut String) {
    match node {
        Node::Row(items) => items.iter().for_each(|n| write(n, out)),
        Node::Ident(s) => {
            let bold: Option<String> = s.chars().map(plain_letter).collect();
            if let Some(bold) = bold.filter(|b| !b.is_empty()) {
                out.push_str(&format!(" {{bold {bold}}} "));
            } else if let Some(n) = name_of(s) {
                out.push_str(&format!(" {n} "));
            } else {
                // (Letters side by side could read as a word.)
                if out.ends_with(|c: char| c.is_ascii_alphabetic()) {
                    out.push(' ');
                }
                out.push_str(s);
            }
        }
        Node::Number(n) => {
            if out.ends_with(|c: char| c.is_ascii_digit()) {
                out.push(' ');
            }
            out.push_str(n);
        }
        Node::Op { text, large, .. } => match text.as_str() {
            primes if primes.starts_with('′') => primes.chars().for_each(|_| out.push_str(" prime ")),
            "−" => out.push('-'),
            "{" => out.push_str(" lbrace "),
            "}" => out.push_str(" rbrace "),
            _ => match LARGE_SIGNS.iter().find(|(s, _)| *large && s == text).map(|(_, n)| n.to_string()).or_else(|| name_of(text)) {
                Some(n) => out.push_str(&format!(" {n} ")),
                None => out.push_str(text),
            },
        },
        Node::Func { name, .. } if FUNCTIONS.contains(&name.as_str()) || name == "lim" => out.push_str(&format!(" {name} ")),
        Node::Func { name, .. } => out.push_str(&format!(" {{rm {name}}} ")),
        Node::Text(t) => out.push_str(&format!(" \"{}\" ", t.replace('"', "''"))),
        Node::Frac { num, den, bar } => {
            out.push_str(" {");
            in_braces(num, out);
            out.push_str(if *bar { "over" } else { "atop" });
            in_braces(den, out);
            out.push_str("} ");
        }
        Node::Skew { num, den } => {
            out.push_str(" {");
            in_braces(num, out);
            out.push_str("over");
            in_braces(den, out);
            out.push_str("} ");
        }
        Node::Stack { body, over, under } => {
            out.push_str(" rel");
            in_braces(body, out);
            match over {
                Some(o) => in_braces(o, out),
                None => out.push_str(" {} "),
            }
            if let Some(u) = under {
                in_braces(u, out);
            }
        }
        Node::Sqrt { index, body } => {
            match index {
                Some(i) => {
                    out.push_str(" root ");
                    in_braces(i, out);
                    out.push_str("of");
                }
                None => out.push_str(" sqrt"),
            }
            in_braces(body, out);
        }
        Node::Scripts { base, sub, sup } => {
            if matches!(**base, Node::Row(ref v) if v.len() != 1) || matches!(**base, Node::Scripts { .. }) {
                in_braces(base, out);
            } else {
                write(base, out);
            }
            // (Primes stand after the letter.)
            if let (None, Some(prime @ Node::Op { text, .. })) = (sub, sup.as_deref()) {
                if text.starts_with('′') {
                    write(prime, out);
                    return;
                }
            }
            for (sign, part) in [("_", sub), ("^", sup)] {
                if let Some(p) = part {
                    out.push_str(sign);
                    in_braces(p, out);
                }
            }
        }
        Node::Fenced { open, body, close } => {
            let side = |s: &str| match s {
                "" => ".".to_string(),
                "‖" => "dline".into(),
                "⟨" => "<".into(),
                "⟩" => ">".into(),
                "⌊" => "lfloor".into(),
                "⌋" => "rfloor".into(),
                "⌈" => "lceil".into(),
                "⌉" => "rceil".into(),
                other => other.to_string(),
            };
            out.push_str(&format!(" LEFT {} ", side(open)));
            write(body, out);
            out.push_str(&format!(" RIGHT {} ", side(close)));
        }
        Node::Accent { body, mark, over } => {
            let name = match (mark.as_str(), over) {
                ("^", _) => "hat",
                ("→", _) => "vec",
                ("˙", _) => "dot",
                ("¨", _) => "ddot",
                ("~", _) => "tilde",
                ("ˇ", _) => "check",
                ("´", _) => "acute",
                ("`", _) => "grave",
                ("˘", _) => "arch",
                (_, true) => "bar",
                _ => "under",
            };
            out.push_str(&format!(" {name}"));
            in_braces(body, out);
        }
        Node::Table { rows, open, left_aligned, .. } => {
            let name = match open.as_str() {
                "(" => "pmatrix",
                "[" => "bmatrix",
                "|" | "‖" => "dmatrix",
                "{" => "cases",
                _ if *left_aligned => "eqalign",
                _ => "matrix",
            };
            out.push_str(&format!(" {name}{{"));
            for (i, r) in rows.iter().enumerate() {
                if i > 0 {
                    out.push_str(" # ");
                }
                for (k, c) in r.iter().enumerate() {
                    if k > 0 {
                        out.push_str(" & ");
                    }
                    write(c, out);
                }
            }
            out.push_str("} ");
        }
        Node::Space(w) => out.push_str(if *w < 0.2 { "`" } else if *w > 0.8 { "~~~" } else { "~" }),
        Node::Error(s) => out.push_str(s),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scripts_become_tex() {
        for (script, tex) in [
            ("{a} over {b}", "\\frac{a}{b}"),
            ("f(x)=x  ^{3} -3x  ^{2} +ax+10", "f(x)=x^{3}-3x^{2}+ax+10"),
            ("- {3 sqrt {10}} over {10}", "-\\frac{3\\sqrt{10}}{10}"),
            ("a= 3 over5", "a=\\frac{3}{5}"),
            ("{13} over 6 pi", "\\frac{13}{6}\\pi"),
            ("a^-2x -1", "a^{-2x}-1"),
            ("{rm B} left ( { 3root3  } over 2 right)", "\\mathrm{B}\\left(\\frac{3\\sqrt{3}}{2}\\right)"),
            ("rmbar{ AF _1}", "\\overline{\\mathrm{AF}_{1}}"),
            ("sum _{k=1} ^{15} {1} over {k}", "\\sum_{k=1}^{15}\\frac{1}{k}"),
            ("lim _{x` rarrow `0} x", "\\lim_{x\\,→\\,0}x"),
            ("root 3 of {x+1}", "\\sqrt[3]{x+1}"),
            ("cases{x & y # z & 1}", "\\begin{cases}x & y \\\\ z & 1\\end{cases}"),
            ("LEFT { x | x LEQ 1 RIGHT }", "\\left\\{x|x≤1\\right\\}"),
            ("2 TIMES tantheta", "2×\\tan\\theta"),
            ("f` prime (1)=32", "f\\,′(1)=32"),
            ("rm x it y", "\\mathrm{x}y"),
        ] {
            assert_eq!(to_tex(script), tex, "{script}");
        }
    }

    #[test]
    fn tex_comes_back_the_same() {
        let plain = |tex: &str| {
            let mut s = String::new();
            write(&math::parse(tex), &mut s);
            s.split_whitespace().collect::<String>()
        };
        for tex in [
            "\\frac{a}{b}", "x^{2}+y_{1}^{3}", "\\sqrt[3]{x+1}", "\\sum_{k=1}^{n}k", "\\left(\\frac{a}{2}\\right)", "\\begin{pmatrix}a & b \\\\ c & d\\end{pmatrix}", "\\overline{AB}", "\\sin\\theta", "\\text{값}=3", "\\int_{0}^{1}x\\,dx", "\\vec{a}\\cdot\\vec{b}",
            "\\alpha\\beta\\Omega", "\\mathbf{x}", "\\begin{cases}x & 1 \\\\ y & 2\\end{cases}", "\\left|x\\right|", "\\mathrm{AB}", "a\\le b\\ne c",
        ] {
            let script = from_tex(tex);
            assert_eq!(plain(tex), plain(&to_tex(&script)), "{tex} → {script} → {}", to_tex(&script));
        }
    }

    #[test]
    fn odd_scripts_do_not_stop_it() {
        for s in ["}", "{", "over", "^", "_ _", "LEFT", "RIGHT )", "{{{{", "\"abc", "a over", "sqrt", "cases{", "###", "&", "matrix", "root of", "not", "color{1,2,3}", "한글 over 글", "a^}", "sqrt }"] {
            to_tex(s);
        }
        for s in ["{", "a^", "sqrt ", "LEFT (", "sqrt{", "over ", "bar rm "] {
            to_tex(&s.repeat(3000));
        }
    }
}
