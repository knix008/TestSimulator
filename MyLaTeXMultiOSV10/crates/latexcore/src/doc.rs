//! A LaTeX document as what a reader sees: headings, paragraphs, lists, tables, pictures, formulas. This is not TeX -
//! nothing is typeset - but the document's own commands are carried out, everything is numbered, references and
//! citations find their numbers. `export` writes it as HTML and Markdown, `docx` as a Word document.
use crate::bib;
use crate::lex::{group, lex, next, Kind, Token};
use std::collections::HashMap;

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Look { pub bold: bool, pub italic: bool, pub under: bool, pub strike: bool, pub mono: bool, pub caps: bool, pub sans: bool, /** 1 above, -1 below. */ pub shift: i8, pub color: String, /** Percent of the usual size, 0 = usual. */ pub size: u16 }
#[derive(Clone, Debug)]
pub enum What {
    Words(String), Math(String), Break, Tab,
    /** A place that is referred to. */ Mark(String),
    /** What is pointed at, how, and the words once they are known. */ Ref { key: String, how: String, words: String },
    Cite { keys: Vec<String>, note: String, how: String, words: String },
    Link { to: String, runs: Vec<Run> }, Foot(Vec<Run>), Picture(Picture), Drawing(usize),
}
#[derive(Clone, Debug)]
pub struct Run { pub what: What, pub look: Look }
#[derive(Clone, Debug, Default)]
pub struct Picture { pub name: String, /** Share of the width of the text. */ pub part: Option<f64>, /** Centimetres. */ pub wide: Option<f64>, pub high: Option<f64>, pub scale: Option<f64> }
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub enum Side { #[default] None, Left, Centre, Right }
#[derive(Clone, Debug, Default)]
pub struct Cell { pub runs: Vec<Run>, pub side: Side, pub across: usize, pub down: usize, pub covered: bool, /** The colour behind it. */ pub fill: String }
#[derive(Clone, Debug, Default)]
pub struct Table { pub rows: Vec<Vec<Cell>>, pub head: usize, pub lines: bool, pub side: Side }
#[derive(Clone, Debug)]
pub struct Item { pub word: Option<Vec<Run>>, pub blocks: Vec<Block> }
#[derive(Clone, Debug)]
pub enum Block {
    /** `level`: 1 is the highest one of the document. */ Head { level: usize, number: String, runs: Vec<Run>, id: String },
    Title { title: Vec<Run>, author: Vec<Run>, date: Vec<Run> },
    Para { runs: Vec<Run>, side: Side },
    List { /** "", "1", "a", "A", "i", "I". */ number: &'static str, items: Vec<Item> },
    Table(Table), Caption { name: String, runs: Vec<Run> },
    Math { tex: String, number: String }, Code(String), Quote(Vec<Block>), Boxed { title: Vec<Run>, blocks: Vec<Block> },
    /** The sources: number, words. */ Sources(Vec<(String, Vec<Run>)>), Contents, Rule, NewPage,
}
#[derive(Clone, Debug, Default)]
pub struct Doc {
    pub blocks: Vec<Block>, pub title: String, pub author: String, pub korean: bool,
    /** Pictures that are drawn in LaTeX itself: their sources, and what must stand before them. */ pub drawings: Vec<String>, pub pre: String, pub class: String,
    /** Centimetres. */ pub paper: (f64, f64), pub margins: [f64; 4],
}
impl Doc {
    /// The names of the picture files, each once.
    pub fn pictures(&self) -> Vec<String> {
        let mut l: Vec<String> = vec![];
        each(&self.blocks, &mut |r| if let What::Picture(p) = &r.what { if !l.contains(&p.name) { l.push(p.name.clone()) } }); l
    }
}
/// Every run of the blocks.
pub fn each(blocks: &[Block], f: &mut impl FnMut(&Run)) {
    fn runs(l: &[Run], f: &mut impl FnMut(&Run)) { for r in l { f(r); match &r.what { What::Link { runs: l, .. } | What::Foot(l) => runs(l, f), _ => {} } } }
    for b in blocks { match b {
        Block::Head { runs: r, .. } | Block::Para { runs: r, .. } | Block::Caption { runs: r, .. } => runs(r, f),
        Block::Title { title, author, date } => for r in [title, author, date] { runs(r, f) },
        Block::List { items, .. } => for i in items { if let Some(w) = &i.word { runs(w, f) } each(&i.blocks, f) },
        Block::Table(t) => for c in t.rows.iter().flatten() { runs(&c.runs, f) },
        Block::Quote(b) => each(b, f), Block::Boxed { title, blocks } => { runs(title, f); each(blocks, f) } Block::Sources(l) => for (_, r) in l { runs(r, f) },
        _ => {}
    } }
}
fn each_mut(blocks: &mut [Block], f: &mut impl FnMut(&mut Run)) {
    fn runs(l: &mut [Run], f: &mut impl FnMut(&mut Run)) { for r in l { f(r); match &mut r.what { What::Link { runs: l, .. } | What::Foot(l) => runs(l, f), _ => {} } } }
    for b in blocks { match b {
        Block::Head { runs: r, .. } | Block::Para { runs: r, .. } | Block::Caption { runs: r, .. } => runs(r, f),
        Block::Title { title, author, date } => for r in [title, author, date] { runs(r, f) },
        Block::List { items, .. } => for i in items { if let Some(w) = &mut i.word { runs(w, f) } each_mut(&mut i.blocks, f) },
        Block::Table(t) => for c in t.rows.iter_mut().flatten() { runs(&mut c.runs, f) },
        Block::Quote(b) => each_mut(b, f), Block::Boxed { title, blocks } => { runs(title, f); each_mut(blocks, f) } Block::Sources(l) => for (_, r) in l { runs(r, f) },
        _ => {}
    } }
}
/// The words of runs, without any look.
pub fn plain(l: &[Run]) -> String {
    l.iter().map(|r| match &r.what { What::Words(s) => s.clone(), What::Math(s) => s.clone(), What::Break | What::Tab => " ".into(), What::Link { runs, .. } => plain(runs), What::Ref { words, .. } | What::Cite { words, .. } => words.clone(), _ => String::new() }).collect()
}

#[derive(Clone)]
struct Macro { args: usize, first: Option<String>, body: String }
#[derive(Clone)]
struct Frame { macros: HashMap<String, Macro>, envs: HashMap<String, (Macro, String)>, theorems: HashMap<String, (String, String, bool)>, boxes: HashMap<String, Macro> }
struct Reader {
    doc: Doc, def: Frame, para: Vec<Run>, stack: Vec<Vec<Block>>, side: Side, count: HashMap<String, usize>, labels: HashMap<String, (String, String)>, at: (String, String),
    float: String, chapters: bool, slides: bool, appendix: bool, title: Vec<Run>, author: Vec<Run>, date: Option<Vec<Run>>, today: String, bibs: Vec<bib::Entry>, style: String, cited: Vec<String>, items: Vec<(String, String)>, deep: usize, left: usize, listed: Vec<ListOpen>, marks: Vec<String>,
    /// Papers for journals: addresses and affiliations, where the abstract began before the title was made, whether it was.
    places: Vec<Vec<Run>>, early: Option<usize>, titled: bool,
}
struct ListOpen { number: &'static str, items: Vec<Item>, begun: bool, deep: usize }

const HEADS: [&str; 7] = ["part", "chapter", "section", "subsection", "subsubsection", "paragraph", "subparagraph"];
const DRAWN: [&str; 14] = ["tikzpicture", "circuitikz", "ganttchart", "forest", "pspicture", "picture", "tikzcd", "feynman", "axis", "chart", "wheelchart", "timeline", "tangram", "asy"];
const FORMULAS: [&str; 10] = ["equation", "align", "gather", "multline", "displaymath", "eqnarray", "flalign", "alignat", "math", "dmath"];
/// Commands about the look of pages, with the number of their { }: they leave nothing behind.
const SILENT: [(&str, usize); 125] = [("Description", 1), ("titlerunning", 1), ("authorrunning", 1), ("shorttitle", 1), ("shortauthors", 1), ("ccsdesc", 1), ("journal", 1), ("corref", 1), ("orcid", 1), ("received", 1), ("usepackage", 1), ("documentclass", 1), ("RequirePackage", 1), ("pagestyle", 1), ("thispagestyle", 1), ("pagenumbering", 1), ("setlength", 2), ("addtolength", 2), ("newlength", 1), ("settowidth", 2), ("vspace", 1), ("index", 1), ("bibliographystyle", 1), ("hypersetup", 1), ("geometry", 1), ("definecolor", 3), ("colorlet", 2), ("usetikzlibrary", 1), ("tikzset", 1), ("pgfplotsset", 1), ("usepgfplotslibrary", 1), ("lstset", 1), ("lstdefinestyle", 2), ("setlist", 1), ("titleformat", 5), ("titlespacing", 4), ("fancyhf", 1), ("fancyhead", 1), ("fancyfoot", 1), ("lhead", 1), ("chead", 1), ("rhead", 1), ("lfoot", 1), ("cfoot", 1), ("rfoot", 1), ("firstpageheader", 3), ("usetheme", 1), ("usecolortheme", 1), ("usefonttheme", 1), ("setbeamertemplate", 2), ("setbeamercolor", 2), ("setbeamerfont", 2), ("setbeamersize", 1), ("setbeamercovered", 1), ("beamertemplatenavigationsymbolsempty", 0), ("setmainfont", 1), ("setsansfont", 1), ("setmonofont", 1), ("setmainhangulfont", 1), ("setsanshangulfont", 1), ("setmonohangulfont", 1), ("setmathfont", 1), ("fontspec", 1), ("hangulfontspec", 1), ("newfontfamily", 2), ("newhangulfontfamily", 2), ("fontsize", 2), ("linespread", 1), ("setstretch", 1), ("changefontsize", 1), ("addbibresource", 1), ("graphicspath", 1), ("DeclareGraphicsExtensions", 1), ("captionsetup", 1), ("theoremstyle", 1), ("numberwithin", 2), ("addcontentsline", 3), ("markboth", 2), ("markright", 1), ("hyphenation", 1), ("sisetup", 1), ("tcbset", 1), ("tcbuselibrary", 1), ("rowcolors", 3), ("rowcolor", 1), ("cellcolor", 1), ("columncolor", 1), ("arrayrulecolor", 1), ("cmidrule", 1), ("cline", 1), ("cmidrulewidth", 0), ("specialrule", 3), ("algrenewcommand", 2), ("algnewcommand", 2), ("floatname", 2), ("renewcommand*", 2), ("includeonly", 1), ("nocite", 1), ("pgfmathsetmacro", 2), ("pgfmathparse", 1), ("phantom", 1), ("hphantom", 1), ("vphantom", 1), ("phantomsection", 0), ("makeatletter", 0), ("makeatother", 0), ("linenumbers", 0), ("tableofcontentsname", 0), ("AtBeginDocument", 1), ("AtEndDocument", 1), ("AtBeginSection", 1), ("newtcbox", 2), ("pagecolor", 1), ("enlargethispage", 1), ("printindex", 0), ("makeindex", 0), ("glossary", 1), ("listoffigures", 0), ("listoftables", 0), ("lstlistoflistings", 0), ("sbox", 2), ("savebox", 2), ("newsavebox", 1), ("usebox", 1), ("logo", 1)];
const SIGNS: [(&str, &str); 72] = [("ldots", "…"), ("dots", "…"), ("textellipsis", "…"), ("textbackslash", "\\"), ("textasciitilde", "~"), ("textasciicircum", "^"), ("textbar", "|"), ("textless", "<"), ("textgreater", ">"), ("textunderscore", "_"), ("textbullet", "•"), ("textperiodcentered", "·"), ("textdegree", "°"), ("texteuro", "€"), ("euro", "€"), ("pounds", "£"), ("textsterling", "£"), ("S", "§"), ("P", "¶"), ("copyright", "©"), ("textcopyright", "©"), ("textregistered", "®"), ("texttrademark", "™"), ("dag", "†"), ("ddag", "‡"), ("ss", "ß"), ("ae", "æ"), ("AE", "Æ"), ("oe", "œ"), ("OE", "Œ"), ("o", "ø"), ("O", "Ø"), ("aa", "å"), ("AA", "Å"), ("l", "ł"), ("L", "Ł"), ("i", "ı"), ("LaTeX", "LaTeX"), ("TeX", "TeX"), ("LaTeXe", "LaTeX2e"), ("XeLaTeX", "XeLaTeX"), ("quad", "\u{2003}"), ("qquad", "\u{2003}\u{2003}"), ("enspace", "\u{2002}"), ("thinspace", "\u{2009}"), ("textemdash", "—"), ("textendash", "–"), ("textquoteleft", "‘"), ("textquoteright", "’"), ("textquotedblleft", "“"), ("textquotedblright", "”"), ("guillemotleft", "«"), ("guillemotright", "»"), ("checkmark", "✓"), ("bigstar", "★"), ("star", "⋆"), ("blacksquare", "■"), ("square", "□"), ("Box", "□"), ("qed", "∎"), ("qedhere", "∎"), ("faPhone", "☎"), ("faEnvelope", "✉"), ("faMapMarker", "⌖"), ("faGlobe", "⊕"), ("ding", "•"), ("slash", "/"), ("colon", ":"), ("lq", "‘"), ("rq", "’"), ("textminus", "−"), ("textmu", "µ")];
const SIZES: [(&str, u16); 10] = [("tiny", 50), ("scriptsize", 70), ("footnotesize", 80), ("small", 90), ("normalsize", 0), ("large", 120), ("Large", 144), ("LARGE", 173), ("huge", 207), ("Huge", 249)];

/// `bibs`: the texts of the bibliography files; `today`: the date \today gives.
pub fn read(text: &str, bibs: &str, today: &str) -> Doc {
    // Comments go first: they would come along with every argument.
    let mut s = String::with_capacity(text.len()); for t in lex(text) { if t.kind != Kind::Comment { s.push_str(t.text) } else if s.ends_with('\n') || s.is_empty() { s.push('\u{1}') } }
    let s = s.replace("\u{1}\n", "").replace('\u{1}', ""); let s = if s.contains("\\ExplSyntaxOn") { programmed(&s) } else { s }; let s = if s.contains("{beamer}") { without_steps(&s) } else { s };
    let cut = s.find("\\begin{document}"); let (pre, body) = match cut { Some(i) => (&s[..i], &s[i + 16..]), None => ("", &s[..]) }; let body = body.find("\\end{document}").map_or(body, |i| &body[..i]);
    let mut r = Reader { doc: Doc { paper: (21.0, 29.7), margins: [2.5; 4], ..Doc::default() }, def: Frame { macros: HashMap::new(), envs: HashMap::new(), theorems: HashMap::new(), boxes: HashMap::new() }, para: vec![], stack: vec![vec![]], side: Side::None, count: HashMap::new(), labels: HashMap::new(), at: Default::default(), float: String::new(), chapters: false, slides: false, appendix: false, title: vec![], author: vec![], date: None, today: today.into(), bibs: bib::parse(bibs), style: "plain".into(), cited: vec![], items: vec![], deep: 0, left: 60_000, listed: vec![], marks: vec![], places: vec![], early: None, titled: false };
    r.doc.pre = pre.into();
    // The names of commands are English in every document.
    let (mut hangul, mut latin, mut name) = (0usize, 0usize, false); for c in body.chars() { if c == '\\' { name = true } else if c.is_ascii_alphabetic() { if !name { latin += 1 } } else { name = false; if ('가'..='힣').contains(&c) { hangul += 1 } } } r.doc.korean = hangul * 3 > latin || hangul > 400 || hangul * 12 > latin && ["kotex", "oblivoir", "xeCJK", "hangul", "fontspec"].iter().any(|w| pre.contains(w));
    r.today = said(today, r.doc.korean); r.preamble(pre);
    for d in [("theorem", "정리", "Theorem"), ("lemma", "보조정리", "Lemma"), ("definition", "정의", "Definition"), ("example", "예제", "Example"), ("corollary", "따름정리", "Corollary")] { let w = r.t(d.1, d.2).to_string(); r.def.theorems.entry(d.0.into()).or_insert((w, String::new(), true)); }
    r.walk(body, &mut Look::default()); r.close();
    r.finish()
}
/// 2026-01-02 as the document writes it.
fn said(day: &str, korean: bool) -> String {
    let l: Vec<usize> = day.split('-').filter_map(|x| x.parse().ok()).collect(); let [y, m, d] = l[..] else { return day.into() }; if !(1..=12).contains(&m) { return day.into() }
    if korean { format!("{y}년 {m}월 {d}일") } else { format!("{} {d}, {y}", ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][m - 1]) }
}
fn number(k: usize, how: &str) -> String {
    match how { "a" | "A" => { let mut n = k; let mut s = String::new(); while n > 0 { n -= 1; s.insert(0, (if how == "a" { b'a' } else { b'A' } + (n % 26) as u8) as char); n /= 26 } s }
        "i" | "I" => { let mut n = k; let mut s = String::new(); for (v, w) in [(1000, "m"), (900, "cm"), (500, "d"), (400, "cd"), (100, "c"), (90, "xc"), (50, "l"), (40, "xl"), (10, "x"), (9, "ix"), (5, "v"), (4, "iv"), (1, "i")] { while n >= v { s += w; n -= v } } if how == "I" { s.to_uppercase() } else { s } }
        _ => k.to_string() }
}
/// A length in centimetres; `\textwidth` and its like as a share: (centimetres, share).
fn length(s: &str) -> (Option<f64>, Option<f64>) {
    let s = s.trim(); let n: f64 = { let d: String = s.chars().take_while(|c| c.is_ascii_digit() || matches!(c, '.' | '-')).collect(); if d.is_empty() { 1.0 } else { d.parse().unwrap_or(1.0) } };
    for w in ["\\textwidth", "\\linewidth", "\\columnwidth", "\\paperwidth", "\\hsize"] { if s.contains(w) { return (None, Some(n)) } }
    let unit = s.trim_start_matches(|c: char| c.is_ascii_digit() || matches!(c, '.' | '-' | ' '));
    let cm = [("true", 0.0), ("cm", 1.0), ("mm", 0.1), ("in", 2.54), ("pt", 2.54 / 72.27), ("bp", 2.54 / 72.0), ("em", 0.38), ("ex", 0.17), ("pc", 0.4218)].iter().find(|u| unit.starts_with(u.0)).map(|u| n * u.1);
    (cm, None)
}
fn options(s: &str) -> Vec<(String, String)> {
    let mut out = vec![]; let mut deep = 0; let mut a = 0;
    let mut put = |x: &str| { let x = x.trim(); if !x.is_empty() { let (k, v) = x.split_once('=').unwrap_or((x, "")); let v = v.trim(); let v = v.strip_prefix('{').and_then(|v| v.strip_suffix('}')).unwrap_or(v); out.push((k.trim().to_string(), v.to_string())) } };
    for (i, c) in s.char_indices() { match c { '{' | '[' => deep += 1, '}' | ']' => deep -= 1, ',' if deep == 0 => { put(&s[a..i]); a = i + 1 } _ => {} } } put(&s[a..]); out
}
/// The arguments that follow token `i`: an optional one when `opt`, then `n` in braces (or single letters).
fn arguments<'a>(s: &'a str, t: &[Token<'a>], mut i: usize, opt: bool, n: usize) -> (Option<&'a str>, Vec<&'a str>, usize) {
    let mut first = None; let mut l = vec![];
    if opt { let k = next(t, i); if t.get(k).is_some_and(|x| x.kind == Kind::SquareOpen) { if let Some(g) = group(t, k) { first = Some(&s[t[k].end()..t[g.0].at]); i = g.1 } } }
    while l.len() < n {
        let k = next(t, i); let Some(x) = t.get(k) else { break };
        match x.kind { Kind::Open => { let Some(g) = group(t, k) else { break }; l.push(&s[x.end()..t[g.0].at]); i = g.1 } Kind::Command => { l.push(x.text); i = k + 1 } _ => break }
    }
    (first, l, i)
}
/// Where the environment that begins before token `i` ends: the token of its \end and the one behind it.
fn end_of(s: &str, t: &[Token], i: usize, name: &str) -> (usize, usize) {
    let mut deep = 1; let mut k = i;
    while k < t.len() {
        if t[k].kind == Kind::Command && (t[k].text == "\\begin" || t[k].text == "\\end") {
            let (_, a, z) = arguments(s, t, k + 1, false, 1); if a.first().is_some_and(|n| n.trim() == name) { if t[k].text == "\\begin" { deep += 1 } else { deep -= 1; if deep == 0 { return (k, z) } } }
        }
        k += 1;
    }
    (t.len(), t.len())
}

impl Reader {
    fn t(&self, ko: &'static str, en: &'static str) -> &'static str { if self.doc.korean { ko } else { en } }
    fn preamble(&mut self, s: &str) {
        let t = lex(s);
        for (i, k) in t.iter().enumerate() {
            if k.kind != Kind::Command { continue }
            match k.text {
                "\\documentclass" => {
                    let (o, a, _) = arguments(s, &t, i + 1, true, 1); let c = a.first().unwrap_or(&"article").trim().to_string(); let o = o.unwrap_or("");
                    self.chapters = matches!(c.as_str(), "book" | "report" | "memoir" | "scrbook" | "scrreprt" | "ctexbook") || c == "oblivoir" && o.contains("chapter"); self.slides = c == "beamer"; if self.slides { self.doc.paper = (25.4, if o.contains("169") { 14.29 } else if o.contains("1610") { 15.88 } else { 19.05 }); self.doc.margins = [1.5, 1.5, 1.2, 1.2] } self.doc.class = c;
                    for (p, w, h) in [("a5paper", 14.8, 21.0), ("b5paper", 17.6, 25.0), ("letterpaper", 21.59, 27.94), ("legalpaper", 21.59, 35.56), ("a3paper", 29.7, 42.0)] { if o.contains(p) { self.doc.paper = (w, h) } }
                    if o.contains("landscape") { self.doc.paper = (self.doc.paper.1, self.doc.paper.0) }
                }
                "\\usepackage" | "\\geometry" => {
                    let (o, a, _) = arguments(s, &t, i + 1, true, 1); let g = if k.text == "\\geometry" { a.first().copied().unwrap_or("") } else if a.first().is_some_and(|p| p.contains("geometry")) { o.unwrap_or("") } else { "" };
                    let mut m = self.doc.margins; let mut size = self.doc.paper;
                    for (k, v) in options(g) { let c = length(&v).0; match (k.as_str(), c) { ("margin", Some(c)) => m = [c; 4], ("left" | "inner" | "lmargin", Some(c)) => m[0] = c, ("right" | "outer" | "rmargin", Some(c)) => m[1] = c, ("top" | "tmargin", Some(c)) => m[2] = c, ("bottom" | "bmargin", Some(c)) => m[3] = c, ("hmargin", Some(c)) => { m[0] = c; m[1] = c } ("vmargin", Some(c)) => { m[2] = c; m[3] = c } ("paperwidth", Some(c)) => size.0 = c, ("paperheight", Some(c)) => size.1 = c, ("landscape", _) if size.0 < size.1 => size = (size.1, size.0), ("a5paper", _) => size = (14.8, 21.0), ("a4paper", _) => size = (21.0, 29.7), _ => {} } }
                    self.doc.paper = size; if m[0] + m[1] < size.0 * 0.8 && m[2] + m[3] < size.1 * 0.8 { self.doc.margins = m }
                }
                _ => {}
            }
        }
        // Definitions, the title and the author; the rest of a preamble says nothing.
        let mut look = Look::default(); let mut i = 0;
        while i < t.len() { let k = t[i]; if k.kind == Kind::Command { let n = k.text[1..].trim_end_matches('*'); if let Some(z) = self.define(n, s, &t, i + 1) { i = z; continue } if matches!(n, "title" | "author" | "date" | "bibliographystyle" | "subtitle" | "institute") { i = self.command(n, false, s, &t, i + 1, &mut look); continue } } i += 1 }
        self.para.clear();
    }
    /// Classes of journals, where each author has a command of their own.
    fn of_a_journal(&self) -> bool { matches!(self.doc.class.as_str(), "acmart" | "elsarticle" | "amsart" | "amsproc") || self.doc.class.starts_with("revtex") }
    fn make_title(&mut self) {
        self.close(); if self.title.is_empty() || self.titled && self.of_a_journal() { return }
        let mut author = self.author.clone(); for p in &self.places { author.push(Run { what: What::Break, look: Look::default() }); author.extend(p.clone()) }
        // These print no date unless one is given.
        let silent = matches!(self.doc.class.as_str(), "IEEEtran" | "acmart" | "llncs" | "elsarticle" | "amsart" | "amsproc");
        let date = self.date.clone().unwrap_or_else(|| if silent { vec![] } else { vec![Run { what: What::Words(self.today.clone()), look: Look::default() }] });
        let b = Block::Title { title: self.title.clone(), author, date }; self.titled = true;
        // An abstract written before \\maketitle is still printed after the title.
        match self.early.take() { Some(at) if self.stack.len() == 1 && at <= self.stack[0].len() => self.stack[0].insert(at, b), _ => self.block(b) }
    }
    fn begun(&mut self) { self.close(); if !self.titled && self.early.is_none() && self.stack.len() == 1 { self.early = Some(self.stack[0].len()) } }
    fn keywords(&mut self, s: &str, look: &Look) {
        self.begun(); let w = self.t("핵심어", "Keywords"); self.say(&format!("{w}: "), &Look { bold: true, ..look.clone() });
        let l = s.replace("\\sep", "\u{1}").replace("\\and", "\u{1}").split('\u{1}').map(str::trim).filter(|x| !x.is_empty()).collect::<Vec<_>>().join(", "); let l = self.runs(&l, look); self.para.extend(l); self.close();
    }
    /// Definitions of commands and environments → the token behind them.
    fn define(&mut self, n: &str, s: &str, t: &[Token], i: usize) -> Option<usize> {
        let count = |t: &[Token], i: usize| -> (usize, Option<String>, usize) { let (a, _, j) = arguments(s, t, i, true, 0); let args = a.and_then(|a| a.trim().parse().ok()).unwrap_or(0); if a.is_none() { return (0, None, i) } let (f, _, z) = arguments(s, t, j, true, 0); (args, f.map(String::from), z) };
        match n {
            "newcommand" | "renewcommand" | "providecommand" | "DeclareRobustCommand" => { let (_, a, j) = arguments(s, t, i, false, 1); let name = a.first()?.trim().strip_prefix('\\')?.to_string(); let (args, first, j) = count(t, j); let (_, b, z) = arguments(s, t, j, false, 1); let body = b.first()?.to_string(); if !(n == "renewcommand" && (name.starts_with("the") || HEADS.contains(&name.as_str()))) && !(n == "providecommand" && self.def.macros.contains_key(&name)) { self.def.macros.insert(name, Macro { args, first, body }); } Some(z) }
            "NewDocumentCommand" | "RenewDocumentCommand" | "NewExpandableDocumentCommand" | "DeclareDocumentCommand" => { let (_, a, z) = arguments(s, t, i, false, 3); if a.len() == 3 { let first = a[1].trim_start().starts_with(['O', 'o']).then(|| a[1].split_once('{').and_then(|x| x.1.split_once('}')).map_or(String::new(), |x| x.0.into())); self.def.macros.insert(a[0].trim().trim_start_matches('\\').into(), Macro { args: a[1].chars().filter(|c| matches!(c, 'm' | 'O' | 'o')).count(), first, body: a[2].into() }); } Some(z) }
            "def" | "gdef" | "xdef" | "edef" => { let k = next(t, i); let name = t.get(k)?.text.strip_prefix('\\')?.to_string(); let mut j = k + 1; let mut args = 0; while t.get(j).is_some_and(|x| x.kind != Kind::Open) { args += t[j].text.matches('#').count(); j += 1 } let g = group(t, j)?; let body = &s[t[j].end()..t[g.0].at]; let body = if n == "xdef" || n == "edef" { self.evaluate(body) } else { body.into() }; self.def.macros.insert(name, Macro { args, first: None, body }); Some(g.1) }
            "let" => { let k = next(t, i); Some((k + 2).min(t.len())) }
            "DeclareMathOperator" => { let (_, a, z) = arguments(s, t, i, false, 2); if a.len() == 2 { self.def.macros.insert(a[0].trim().trim_start_matches('\\').into(), Macro { args: 0, first: None, body: format!("\\operatorname{{{}}}", a[1]) }); } Some(z) }
            "newenvironment" | "renewenvironment" => { let (_, a, j) = arguments(s, t, i, false, 1); let name = a.first()?.trim().to_string(); let (args, first, j) = count(t, j); let (_, b, z) = arguments(s, t, j, false, 2); if b.len() == 2 { self.def.envs.insert(name, (Macro { args, first, body: b[0].into() }, b[1].into())); } Some(z) }
            "newtheorem" => { let (_, a, j) = arguments(s, t, i, false, 1); let name = a.first()?.trim().to_string(); let (with, b, j) = arguments(s, t, j, true, 1); let (_, _, z) = arguments(s, t, j, true, 0); let star = t.get(i.wrapping_sub(1)).is_some_and(|k| k.text.ends_with('*')); self.def.theorems.insert(name, (b.first().unwrap_or(&"").to_string(), with.unwrap_or("").to_string(), !star)); Some(z) }
            "newtcolorbox" | "NewTColorBox" | "newmdenv" => { let (o, _, j) = arguments(s, t, i, true, 0); let (_, a, j) = arguments(s, t, j, false, 1); let name = a.first()?.trim().to_string(); if n == "newmdenv" { self.def.boxes.insert(name, Macro { args: 0, first: None, body: o.unwrap_or("").into() }); return Some(j) } let (args, first, j) = if n == "newtcolorbox" { count(t, j) } else { let (_, a, z) = arguments(s, t, j, false, 1); let a = a.first().unwrap_or(&""); (a.chars().filter(|c| matches!(c, 'm' | 'O' | 'o')).count(), a.trim_start().starts_with(['O', 'o']).then(String::new), z) }; let (_, b, z) = arguments(s, t, j, false, 1); self.def.boxes.insert(name, Macro { args, first, body: b.first().unwrap_or(&"").to_string() }); Some(z) }
            _ => None,
        }
    }
    fn say(&mut self, w: &str, look: &Look) {
        if w.is_empty() { return }
        if let Some(Run { what: What::Words(s), look: l }) = self.para.last_mut() { if l == look { s.push_str(w); return } }
        self.para.push(Run { what: What::Words(w.into()), look: look.clone() });
    }
    fn put(&mut self, what: What, look: &Look) { self.para.push(Run { what, look: look.clone() }) }
    /// The paragraph ends here.
    fn close(&mut self) {
        let mut l = std::mem::take(&mut self.para);
        let blank = |r: &Run| match &r.what { What::Words(s) => s.trim().is_empty(), What::Break | What::Tab => true, _ => false };
        while l.last().is_some_and(blank) { l.pop(); } while l.first().is_some_and(blank) { l.remove(0); }
        if let Some(Run { what: What::Words(s), .. }) = l.first_mut() { *s = s.trim_start().into() } if let Some(Run { what: What::Words(s), .. }) = l.last_mut() { *s = s.trim_end().into() }
        // White space of the source: one blank.
        let mut before = false; for r in &mut l { match &mut r.what { What::Words(s) => { let mut o = String::with_capacity(s.len()); for c in s.chars() { let sp = matches!(c, ' ' | '\n' | '\r' | '\t'); if !(sp && before) { o.push(if sp { ' ' } else { c }) } before = sp } *s = o } What::Break => before = true, _ => before = false } }
        if l.is_empty() { return }
        if l.iter().all(|r| matches!(r.what, What::Mark(_))) { for r in l { if let What::Mark(m) = r.what { self.marks.push(m) } } return }
        for m in std::mem::take(&mut self.marks) { l.insert(0, Run { what: What::Mark(m), look: Look::default() }) }
        let side = self.side; self.block(Block::Para { runs: l, side });
    }
    fn block(&mut self, b: Block) { self.stack.last_mut().expect("a list of blocks").push(b) }
    /// Runs of a piece of text by itself.
    fn runs(&mut self, s: &str, look: &Look) -> Vec<Run> {
        let kept = std::mem::take(&mut self.para); self.stack.push(vec![]); self.walk(s, &mut look.clone()); let l = std::mem::take(&mut self.para); let inner = self.stack.pop().unwrap_or_default(); self.para = kept;
        let mut out = vec![]; for b in inner { if let Block::Para { runs, .. } = b { if !out.is_empty() { out.push(Run { what: What::Break, look: Look::default() }) } out.extend(runs) } }
        let mut l = l; if let Some(Run { what: What::Words(s), .. }) = l.first_mut() { *s = s.trim_start().into() } if let Some(Run { what: What::Words(s), .. }) = l.last_mut() { *s = s.trim_end().into() } l.retain(|r| !matches!(&r.what, What::Words(s) if s.is_empty()));
        for r in &mut l { if let What::Words(s) = &mut r.what { *s = s.replace('\n', " ") } }
        if !out.is_empty() && !l.is_empty() { out.push(Run { what: What::Break, look: Look::default() }) } out.extend(l); out
    }
    /// Blocks of a piece of text by itself.
    fn inside(&mut self, s: &str, look: &Look) -> Vec<Block> { self.close(); self.stack.push(vec![]); let side = self.side; self.walk(s, &mut look.clone()); self.close(); self.side = side; self.stack.pop().unwrap_or_default() }
    fn step(&mut self, n: &str) -> usize { let c = self.count.entry(n.into()).or_default(); *c += 1; *c }
    fn in_chapter(&self, k: usize) -> String { if self.chapters { let c = self.count.get("chapter").copied().unwrap_or(0); if c > 0 { return format!("{}.{k}", if self.appendix { number(c, "A") } else { c.to_string() }) } } k.to_string() }
    fn formula(&mut self, body: &str, name: &str) {
        self.close(); let numbered = !name.ends_with('*') && !matches!(name, "" | "displaymath" | "math"); let base = name.trim_end_matches('*');
        let mut tex = self.expand(body.trim(), 0); let mut nums = vec![]; let mut marks = vec![];
        let rows: Vec<String> = if matches!(base, "align" | "gather" | "eqnarray" | "flalign" | "alignat") { split_rows(&tex) } else { vec![tex.clone()] };
        for r in rows.iter().filter(|r| !r.trim().is_empty()) {
            let tag = between(r, "\\tag{"); let n = if let Some(t) = tag { t.into() } else if numbered && !r.contains("\\nonumber") && !r.contains("\\notag") { let k = self.step("equation"); self.in_chapter(k) } else { String::new() };
            if let Some(l) = between(r, "\\label{") { self.labels.insert(l.into(), ("equation".into(), n.clone())); marks.push(l.to_string()) } if !n.is_empty() { nums.push(n) }
        }
        tex = without(&without(&tex, "\\label{"), "\\tag{").replace("\\nonumber", "").replace("\\notag", ""); if base == "alignat" { if let Some(i) = tex.find('}') { tex = tex[i + 1..].into() } } let tex = tex.trim();
        let tex = match base { "align" | "flalign" | "alignat" => if tex.contains('&') || tex.contains("\\\\") { format!("\\begin{{aligned}} {tex} \\end{{aligned}}") } else { tex.into() }, "eqnarray" => format!("\\begin{{aligned}} {} \\end{{aligned}}", split_rows(tex).iter().map(|r| r.replacen('&', "\u{1}", 1).replace('&', "").replace('\u{1}', "&")).collect::<Vec<_>>().join(" \\\\ ")), "gather" | "multline" if tex.contains("\\\\") => format!("\\begin{{gathered}} {tex} \\end{{gathered}}"), _ => tex.into() };
        self.marks.extend(marks); let l: Vec<Run> = std::mem::take(&mut self.marks).into_iter().map(|m| Run { what: What::Mark(m), look: Look::default() }).collect(); if !l.is_empty() { self.block(Block::Para { runs: l, side: Side::None }) }
        self.block(Block::Math { tex, number: match nums.len() { 0 => String::new(), 1 => nums.remove(0), n => format!("{}–{}", nums[0], nums[n - 1]) } });
    }
    /// The document's own commands in a formula, carried out.
    fn expand(&mut self, s: &str, deep: usize) -> String {
        if deep > 12 || !s.contains('\\') { return s.into() }
        let t = lex(s); let mut o = String::new(); let mut i = 0; let mut did = false;
        while i < t.len() { if t[i].kind == Kind::Command { let name = t[i].text.trim_start_matches('\\'); let bare = name.trim_end_matches('*'); if let Some(m) = self.def.macros.get(name).or_else(|| self.def.macros.get(bare)).cloned() { if self.left > 0 { self.left -= 1; let times = name != bare && !self.def.macros.contains_key(name); let (b, z) = fill(&m, s, &t, i + 1); o.push_str(&b); if times { o.push('*') } if t.get(z).is_some_and(|x| x.text.starts_with(|c: char| c.is_ascii_alphabetic())) { o.push(' ') } i = z; did = true; continue } } } o.push_str(t[i].text); i += 1 }
        if did { self.expand(&o, deep + 1) } else { quantities(&o) }
    }
    /// Own commands and sums carried out, as \\edef does.
    fn evaluate(&mut self, s: &str) -> String {
        let s = self.expand(s, 0); let t = lex(&s); let mut o = String::new(); let mut i = 0;
        while i < t.len() { let n = t[i].text; if matches!(n, "\\fpeval" | "\\inteval" | "\\numexpr") { let (_, a, z) = arguments(&s, &t, i + 1, false, 1); if let Some(v) = a.first().and_then(|a| calculate(a)) { o += &amount(v); i = z; continue } } if n == "\\value" { let (_, a, z) = arguments(&s, &t, i + 1, false, 1); o += &self.count.get(a.first().unwrap_or(&"").trim()).copied().unwrap_or(0).to_string(); i = z; continue } o.push_str(n); i += 1 } o
    }
    fn draw(&mut self, s: &str, look: &Look) {
        // What is laid over the page belongs to the page, not to the text.
        if s.contains("overlay") && s.contains("current page") { return }
        let n = self.doc.drawings.iter().position(|d| d == s).unwrap_or_else(|| { self.doc.drawings.push(s.into()); self.doc.drawings.len() - 1 }); self.put(What::Drawing(n), look);
    }
    fn item(&mut self, word: Option<Vec<Run>>) { self.close(); let d = self.stack.len(); if let Some(l) = self.listed.last_mut() { if l.deep == d && l.begun { let b = self.stack.last_mut().map(std::mem::take).unwrap_or_default(); if let Some(i) = l.items.last_mut() { i.blocks = b } } l.begun = true; l.items.push(Item { word, blocks: vec![] }) } }
    fn list(&mut self, name: &str, body: &str, look: &Look) {
        let deep = self.listed.iter().filter(|l| !l.number.is_empty()).count(); let t = lex(body); let (o, _, z) = arguments(body, &t, 0, true, 0); let o = o.unwrap_or(""); let body = t.get(z).map_or("", |k| &body[k.at..]);
        let number = if matches!(name, "itemize" | "description" | "checkboxes" | "compactitem") { "" } else if name.contains("choices") { "A" } else if name == "parts" || o.contains("alph*") || o.contains("(a)") { "a" } else if o.contains("Alph*") { "A" } else if o.contains("roman*") || o.contains("(i)") { "i" } else if o.contains("Roman*") { "I" } else if o.contains("arabic*") { "1" } else { ["1", "a", "i", "A"][deep.min(3)] };
        self.close(); self.stack.push(vec![]); let side = std::mem::take(&mut self.side); self.listed.push(ListOpen { number, items: vec![], begun: false, deep: self.stack.len() });
        self.walk(body, &mut look.clone()); self.close(); self.side = side; let b = self.stack.pop().unwrap_or_default(); let mut l = self.listed.pop().expect("the list"); if let Some(i) = l.items.last_mut() { i.blocks = b } else if !b.is_empty() { l.items.push(Item { word: None, blocks: b }) }
        if !l.items.is_empty() { self.block(Block::List { number: l.number, items: l.items }) }
    }
    fn table(&mut self, name: &str, s: &str, look: &Look) {
        let t = lex(s); let (_, a, z) = arguments(s, &t, 0, true, if matches!(name, "tabularx" | "tabular*" | "tabulary") { 2 } else { 1 }); let spec = a.last().copied().unwrap_or("").to_string(); let body = t.get(z).map_or("", |k| &s[k.at..]);
        let mut sides = vec![]; { let mut deep = 0; let mut skip = false; let full = self.expand(&spec, 0); for c in full.chars() { match c { '{' => deep += 1, '}' => { deep -= 1; if deep == 0 { skip = false } } _ if deep > 0 => {} '@' | '!' | '>' | '<' => skip = true, _ if skip => {} 'c' => sides.push(Side::Centre), 'r' | 'S' => sides.push(Side::Right), 'l' | 'X' | 'p' | 'm' | 'b' | 'L' => sides.push(Side::Left), 'C' => sides.push(Side::Centre), 'R' => sides.push(Side::Right), _ => {} } } }
        let mut tab = Table { side: self.side, lines: spec.contains('|') || body.contains("\\hline"), ..Table::default() }; let kept = std::mem::take(&mut self.para); let body = self.expand_rows(body);
        let mut open: Vec<usize> = vec![];
        for r in split_rows(&body) {
            let t = lex(&r); let lines = t.iter().filter(|k| matches!(k.text, "\\midrule" | "\\hline" | "\\endhead" | "\\endfirsthead")).map(|k| k.text).collect::<Vec<_>>(); if !tab.rows.is_empty() && tab.head == 0 && lines.iter().any(|l| *l == "\\midrule" || *l == "\\hline" && tab.rows.len() == 1 || l.starts_with("\\endf") || *l == "\\endhead") { tab.head = tab.rows.len() }
            let r = ["\\toprule", "\\midrule", "\\bottomrule", "\\hline", "\\endhead", "\\endfirsthead", "\\endfoot", "\\endlastfoot", "\\addlinespace"].iter().fold(r.clone(), |r, w| r.replace(w, " ")); let r = r.trim(); if r.is_empty() { continue }
            let mut row: Vec<Cell> = vec![]; let behind = self.behind(r, "\\rowcolor");
            for c in split_cells(r) {
                if open.get(row.len()).is_some_and(|n| *n > 0) && c.trim().is_empty() { open[row.len()] -= 1; row.push(Cell { covered: true, across: 1, down: 1, ..Cell::default() }); continue }
                let (mut c, mut across, mut down, mut side) = (c, 1, 1, sides.get(row.iter().map(|c| c.across.max(1)).sum::<usize>()).copied().unwrap_or_default());
                for _ in 0..2 { let x = c.trim().to_string(); let t = lex(&x); if t.first().is_some_and(|k| k.text == "\\multicolumn" || k.text == "\\multirow" || k.text == "\\multirow*") { let many = t[0].text == "\\multicolumn"; let (_, a, _) = arguments(&x, &t, 1, true, 3); if a.len() == 3 { let n = a[0].trim().trim_start_matches('-').parse().unwrap_or(1); if many { across = n; side = if a[1].contains('c') { Side::Centre } else if a[1].contains('r') { Side::Right } else { Side::Left } } else { down = n } c = a[2].to_string() } } }
                let at = row.len(); if down > 1 { if open.len() <= at { open.resize(at + 1, 0) } open[at] = down - 1 }
                let runs = self.runs(&c, look); let own = self.behind(&c, "\\cellcolor"); row.push(Cell { runs, side, across, down, covered: false, fill: if own.is_empty() { behind.clone() } else { own } });
            }
            tab.rows.push(row);
        }
        self.para = kept; if !tab.rows.is_empty() { self.close(); for m in std::mem::take(&mut self.marks) { self.block(Block::Para { runs: vec![Run { what: What::Mark(m), look: Look::default() }], side: Side::None }) } self.block(Block::Table(tab)) }
    }
    /// The colour \rowcolor or \cellcolor gives.
    fn behind(&self, s: &str, what: &str) -> String { let t = lex(s); t.iter().position(|k| k.text == what).map_or(String::new(), |i| { let (o, a, _) = arguments(s, &t, i + 1, true, 1); a.first().map_or(String::new(), |a| colour(a, o, &self.doc.pre)) }) }
    /// Own commands that stand for whole rows of a table (a row of an invoice).
    fn expand_rows(&mut self, s: &str) -> String {
        let t = lex(s); let mut o = String::new(); let mut i = 0;
        while i < t.len() { if t[i].kind == Kind::Command { if let Some(m) = self.def.macros.get(t[i].text.trim_start_matches('\\')).cloned() { if m.body.contains('&') || m.body.contains("\\\\") || m.body.contains("rule") || m.body.contains("\\hline") { let (b, z) = fill(&m, s, &t, i + 1); o.push_str(&b); i = z; continue } } } o.push_str(t[i].text); i += 1 } o
    }
    fn environment(&mut self, name: &str, s: &str, whole: &str, look: &Look) {
        let base = name.trim_end_matches('*'); let t = lex(s); if self.deep > 60 { return }
        if DRAWN.contains(&base) { self.draw(whole, look); return }
        if FORMULAS.contains(&base) { self.formula(s, if name == "displaymath" { "" } else { name }); return }
        if let Some((m, end)) = self.def.envs.get(name).cloned() { let (b, z) = fill(&m, s, &t, 0); let rest = t.get(z).map_or("", |k| &s[k.at..]); let all = format!("{b}{rest}{}", fill(&Macro { body: end, ..m }, s, &t, 0).0); self.deep += 1; if m_draws(&b) { self.draw(&all, look) } else { self.close(); let side = self.side; self.walk(&all, &mut look.clone()); self.close(); self.side = side } self.deep -= 1; return }
        if let Some((words, with, numbered)) = self.def.theorems.get(name).cloned() {
            let (o, _, z) = arguments(s, &t, 0, true, 0); let k = if numbered { let c = if with.is_empty() || !self.def.theorems.contains_key(&with) { name.to_string() } else { with }; let k = self.step(&c).to_string(); self.at = (name.into(), k.clone()); format!(" {k}") } else { String::new() };
            let mut l = vec![Run { what: What::Words(format!("{words}{k}")), look: Look { bold: true, ..Look::default() } }]; if let Some(o) = o { l.push(Run { what: What::Words(" (".into()), look: Look::default() }); l.extend(self.runs(o, &Look::default())); l.push(Run { what: What::Words(")".into()), look: Look::default() }) } l.push(Run { what: What::Words(". ".into()), look: Look { bold: true, ..Look::default() } });
            self.close(); self.para = l; let body = t.get(z).map_or("", |k| &s[k.at..]); self.walk(body, &mut look.clone()); self.close(); return
        }
        if let Some(m) = self.def.boxes.get(name).cloned() { let (b, z) = fill(&m, s, &t, 0); let title = options(&b).into_iter().find(|x| x.0 == "title" || x.0 == "frametitle").map_or(String::new(), |x| x.1); let title = self.runs(&title, &Look { bold: true, ..Look::default() }); let blocks = self.inside(t.get(z).map_or("", |k| &s[k.at..]), look); self.block(Block::Boxed { title, blocks }); return }
        let behind = |opts: bool, n: usize| -> (String, Vec<String>, String) { let (o, a, z) = arguments(s, &t, 0, opts, n); (o.unwrap_or("").into(), a.iter().map(|x| x.to_string()).collect(), t.get(z).map_or("", |k| &s[k.at..]).into()) };
        match base {
            "itemize" | "enumerate" | "description" | "questions" | "parts" | "subparts" | "choices" | "oneparchoices" | "checkboxes" | "compactitem" | "compactenum" | "inparaenum" => { self.deep += 1; self.list(base, s, look); self.deep -= 1 }
            "tabular" | "tabularx" | "longtable" | "tabulary" | "supertabular" => self.table(name, s, look),
            "tblr" => { let (_, _, b) = behind(true, 1); self.table("tabular", &format!("{{}}{b}"), look) }
            "center" | "flushleft" | "flushright" | "centering" | "raggedright" => { self.close(); let side = std::mem::replace(&mut self.side, match base { "center" | "centering" => Side::Centre, "flushright" => Side::Right, _ => Side::Left }); self.walk(s, &mut look.clone()); self.close(); self.side = side }
            "quote" | "quotation" | "verse" | "displayquote" => { let b = self.inside(s, look); self.block(Block::Quote(b)) }
            "keyword" | "IEEEkeywords" | "keywords" => self.keywords(s, look),
            "highlights" => { self.begun(); let w = self.t("핵심 결과", "Highlights"); self.say(w, &Look { bold: true, ..Look::default() }); self.close(); self.deep += 1; self.list("itemize", s, look); self.deep -= 1 }
            "frontmatter" => { self.close(); self.walk(s, &mut look.clone()); self.make_title() }
            "abstract" => { self.begun(); let w = self.t("초록", "Abstract"); let b = self.inside(s, look); self.block(Block::Para { runs: vec![Run { what: What::Words(w.into()), look: Look { bold: true, ..Look::default() } }], side: Side::Centre }); self.block(Block::Quote(b)) }
            "figure" | "table" | "wrapfigure" | "wraptable" | "SCfigure" | "algorithm" | "listing" | "sidewaystable" | "sidewaysfigure" => { let n = if base.starts_with("wrap") { 2 } else { 0 }; let (_, _, b) = behind(true, n); let old = std::mem::replace(&mut self.float, if base.contains("table") { "table" } else if base == "algorithm" { "algorithm" } else if base == "listing" { "listing" } else { "figure" }.into()); self.close(); let side = std::mem::replace(&mut self.side, Side::Centre); self.walk(&b, &mut look.clone()); self.close(); self.side = side; self.float = old }
            "subfigure" | "subtable" => { let (_, _, b) = behind(true, 1); let old = std::mem::replace(&mut self.float, "sub".into()); self.walk(&b, &mut look.clone()); self.close(); self.float = old }
            "minipage" | "adjustwidth" | "column" | "multicols" | "columns" | "spacing" | "adjustbox" | "textblock" | "sheet" | "landscape" | "frame" | "block" | "exampleblock" | "alertblock" | "tcolorbox" | "mdframed" | "framed" | "shaded" | "titlepage" | "solution" | "proof" | "thebibliography" | "algorithmic" | "document" => self.known(base, s, &behind, look),
            "lstlisting" | "verbatim" | "Verbatim" | "minted" | "alltt" => { let (o, _, z) = arguments(s, &t, 0, base != "verbatim", usize::from(base == "minted")); let b = if o.is_some() || base == "minted" { t.get(z).map_or("", |k| &s[k.at..]) } else { s }; self.close(); if let Some(c) = o.and_then(|o| options(o).into_iter().find(|x| x.0 == "caption")) { let k = self.step("listing"); let k = self.in_chapter(k); let runs = self.runs(&c.1, look); let w = self.t("코드", "Listing"); self.block(Block::Caption { name: format!("{w} {k}"), runs }) } self.block(Block::Code(b.trim_matches('\n').trim_end().into())) }
            "comment" | "filecontents" | "luacode" | "abstractname" => {}
            _ => { let (_, _, b) = behind(true, 0); self.close(); let side = self.side; self.deep += 1; self.walk(&b, &mut look.clone()); self.deep -= 1; self.close(); self.side = side }
        }
    }
    fn known(&mut self, base: &str, s: &str, behind: &dyn Fn(bool, usize) -> (String, Vec<String>, String), look: &Look) {
        match base {
            "minipage" | "column" | "multicols" | "spacing" | "adjustbox" | "textblock" | "adjustwidth" => { let (_, _, b) = behind(true, if base == "adjustwidth" { 2 } else { 1 }); let b = b.trim_start(); let b = if base == "multicols" && b.starts_with('[') { let t = lex(b); let (_, _, z) = arguments(b, &t, 0, true, 0); t.get(z).map_or("", |k| &b[k.at..]) } else { b }; self.close(); let side = self.side; self.walk(b, &mut look.clone()); self.close(); self.side = side }
            "frame" => { let t = lex(s); let (_, _, z) = arguments(s, &t, 0, true, 0); let k = next(&t, z); let titled = t.get(k).is_some_and(|x| x.kind == Kind::Open); let (_, a, z) = arguments(s, &t, z, false, usize::from(titled)); self.close(); if !matches!(self.stack.last().and_then(|l| l.last()), None | Some(Block::Head { .. })) { self.block(Block::NewPage) } if let Some(a) = a.first().filter(|a| !matches!(self.stack.last().and_then(|l| l.last()), Some(Block::Head { runs, .. }) if plain(runs) == a.trim())) { let runs = self.runs(a, &Look::default()); let id = self.id(); self.block(Block::Head { level: 2, number: String::new(), runs, id }) } let side = self.side; self.walk(t.get(z).map_or("", |k| &s[k.at..]), &mut look.clone()); self.close(); self.side = side }
            "block" | "exampleblock" | "alertblock" => { let (_, a, b) = behind(false, 1); let title = self.runs(a.first().map_or("", |x| x), &Look { bold: true, ..Look::default() }); let blocks = self.inside(&b, look); self.block(Block::Boxed { title, blocks }) }
            "tcolorbox" | "mdframed" | "framed" | "shaded" => { let (o, _, b) = behind(true, 0); let title = options(&o).into_iter().find(|x| x.0 == "title" || x.0 == "frametitle").map_or(String::new(), |x| x.1); let title = self.runs(&title, &Look { bold: true, ..Look::default() }); let blocks = self.inside(&b, look); self.block(Block::Boxed { title, blocks }) }
            "titlepage" => { self.close(); let side = self.side; self.walk(s, &mut look.clone()); self.close(); self.side = side; self.block(Block::NewPage) }
            "solution" => {}
            "proof" => { let (o, _, b) = behind(true, 0); self.close(); let w = if o.is_empty() { self.t("증명", "Proof").to_string() } else { o }; self.say(&w, &Look { italic: true, ..Look::default() }); self.say(". ", &Look::default()); self.walk(&b, &mut look.clone()); self.say(" ∎", &Look::default()); self.close() }
            "algorithmic" => { let (_, _, b) = behind(true, 0); let l = self.steps(&b); self.close(); self.block(Block::Code(l)) }
            "thebibliography" => {
                let (_, _, b) = behind(false, 1); self.close(); let mut l = vec![]; let mut parts = b.split("\\bibitem"); parts.next();
                for (i, p) in parts.enumerate() { let t = lex(p); let (o, a, z) = arguments(p, &t, 0, true, 1); let key = a.first().unwrap_or(&"").trim().to_string(); let n = o.map_or((i + 1).to_string(), String::from); let mut r = self.runs(&t.get(z).map_or("", |k| &p[k.at..]).replace("\\newblock", " "), &Look::default()); r.insert(0, Run { what: What::Mark(format!("cite.{key}")), look: Look::default() }); self.items.push((key, n.clone())); l.push((n, r)) }
                self.sources_head(); self.block(Block::Sources(l))
            }
            _ => { let (_, _, b) = behind(true, 0); self.close(); let side = self.side; self.walk(&b, &mut look.clone()); self.close(); self.side = side }
        }
    }
    /// An algorithm as lines of text.
    fn steps(&mut self, s: &str) -> String {
        let t = lex(s); let mut out: Vec<String> = vec![]; let mut deep = 0usize; let mut line = String::new(); let mut i = 0; let mut lead = String::new();
        let mut end = |line: &mut String, lead: &mut String, deep: usize| { if !line.trim().is_empty() || !lead.is_empty() { out.push(format!("{}{}{}", "    ".repeat(deep), lead, line.split_whitespace().collect::<Vec<_>>().join(" "))) } line.clear(); lead.clear() };
        while i < t.len() {
            let k = t[i]; i += 1; if k.kind != Kind::Command { line.push_str(k.text); continue }
            let n = &k.text[1..]; let arg = |i: usize| { let (_, a, z) = arguments(s, &t, i, false, 1); (a.first().unwrap_or(&"").to_string(), z) };
            let (o, w, c): (bool, String, bool) = match n { "State" | "Statex" | "Return" => { end(&mut line, &mut lead, deep); if n == "Return" { lead = "return ".into() } continue } "Require" => { end(&mut line, &mut lead, deep); lead = format!("{}: ", self.t("입력", "Input")); continue } "Ensure" => { end(&mut line, &mut lead, deep); lead = format!("{}: ", self.t("출력", "Output")); continue }
                "If" | "While" | "For" | "ForAll" | "Loop" | "Function" | "Procedure" => { let (a, z) = if n == "Loop" { (String::new(), i) } else { arg(i) }; i = z; let a = if n == "Function" || n == "Procedure" { let (b, z) = arg(i); i = z; format!("{a}({b})") } else { a }; (true, format!("{} {a}", match n { "ForAll" => "for all".into(), x => x.to_lowercase() }), false) } "ElsIf" => { let (a, z) = arg(i); i = z; (true, format!("else if {a}"), true) } "Else" => (true, "else".into(), true), "Repeat" => (true, "repeat".into(), false), "Until" => { let (a, z) = arg(i); i = z; end(&mut line, &mut lead, deep); deep = deep.saturating_sub(1); line = format!("until {a}"); continue }
                "EndIf" | "EndWhile" | "EndFor" | "EndLoop" | "EndFunction" | "EndProcedure" => { end(&mut line, &mut lead, deep); deep = deep.saturating_sub(1); continue } "Comment" => { let (a, z) = arg(i); i = z; line.push_str(&format!("  ▷ {a}")); continue } _ => { line.push_str(k.text); continue } };
            end(&mut line, &mut lead, deep); if c { deep = deep.saturating_sub(1) } line = w; end(&mut line, &mut lead, deep); if o { deep += 1 }
        }
        end(&mut line, &mut lead, deep); out.iter().map(|l| { let words = l.trim_start_matches(' '); let r = self.runs(words, &Look::default()); " ".repeat(l.len() - words.len()) + &r.iter().map(|r| match &r.what { What::Math(m) => crate::export::math_words(m), _ => plain(std::slice::from_ref(r)) }).collect::<String>() }).collect::<Vec<_>>().join("\n")
    }
    fn id(&mut self) -> String { let k = self.step("\u{1}id"); format!("s{k}") }
    fn sources_head(&mut self) { let w = self.t("참고 문헌", "References"); let id = self.id(); self.block(Block::Head { level: 1, number: String::new(), runs: vec![Run { what: What::Words(w.into()), look: Look::default() }], id }) }
    /// The sources that were cited, in the order of their numbers.
    fn sources(&mut self) {
        let all = std::mem::take(&mut self.bibs); if all.is_empty() { return }
        let mut l: Vec<&bib::Entry> = vec![]; for k in self.cited.iter() { if let Some(e) = all.iter().find(|e| e.key == *k) { if !l.iter().any(|x| x.key == e.key) { l.push(e) } } } if self.cited.iter().any(|k| k == "*") { for e in &all { if !l.iter().any(|x| x.key == e.key) { l.push(e) } } }
        let f = |e: &bib::Entry, k: &str| e.fields.get(k).cloned().unwrap_or_default();
        if !["unsrt", "ieeetr", "unsrtnat", "IEEEtran"].contains(&self.style.as_str()) { l.sort_by_key(|e| { let a = f(e, "author"); let first = a.split(" and ").next().unwrap_or("").trim().to_string(); let last = first.split_once(',').map_or(first.rsplit(' ').next().unwrap_or("").to_string(), |x| x.0.into()); (if last.is_empty() { f(e, "title") } else { last }.to_lowercase(), f(e, "year")) }) }
        let mut out = vec![];
        for (i, e) in l.iter().enumerate() {
            let n = (i + 1).to_string(); self.items.push((e.key.clone(), n.clone()));
            let people: Vec<String> = f(e, "author").split(" and ").map(|a| a.trim()).filter(|a| !a.is_empty()).map(|a| a.split_once(',').map_or(a.to_string(), |(l, g)| if l.chars().any(|c| ('가'..='힣').contains(&c)) { format!("{}{}", l.trim(), g.trim()) } else { format!("{} {}", g.trim(), l.trim()) })).collect();
            let mut s = String::new(); if !people.is_empty() { s += &people.join(", "); s += ". " } let place = ["journal", "booktitle", "publisher", "school", "institution", "howpublished", "organization"].iter().map(|k| f(e, k)).find(|v| !v.is_empty()).unwrap_or_default();
            let title = f(e, "title"); if ["book", "phdthesis", "mastersthesis", "manual"].contains(&e.kind.as_str()) { s += &format!("\\emph{{{title}}}. ") } else { s += &format!("{title}. ") } if !place.is_empty() { s += &if ["article", "inproceedings", "incollection"].contains(&e.kind.as_str()) { format!("\\emph{{{place}}}") } else { place } }
            let (v, no, p) = (f(e, "volume"), f(e, "number"), f(e, "pages")); if !v.is_empty() { s += &format!(" {v}"); if !no.is_empty() { s += &format!("({no})") } } if !p.is_empty() { s += &format!(", {p}") } let y = f(e, "year"); if !y.is_empty() { s += &format!(", {y}") } s = s.trim_end().trim_end_matches('.').to_string(); s.push('.');
            let (d, u) = (f(e, "doi"), f(e, "url")); if !d.is_empty() { s += &format!(" \\url{{https://doi.org/{}}}", d.trim_start_matches("https://doi.org/")) } else if !u.is_empty() { s += &format!(" \\url{{{u}}}") }
            let mut r = self.runs(&s, &Look::default()); r.insert(0, Run { what: What::Mark(format!("cite.{}", e.key)), look: Look::default() }); out.push((n, r));
        }
        if !out.is_empty() { self.sources_head(); self.block(Block::Sources(out)) }
    }
    fn walk(&mut self, s: &str, look: &mut Look) {
        let t = lex(s); let mut i = 0;
        while i < t.len() {
            let k = t[i]; i += 1;
            match k.kind {
                Kind::Comment => {}
                Kind::Text => { let w = k.text.replace('~', "\u{a0}").replace("---", "—").replace("--", "–").replace("``", "“").replace("''", "”"); self.say(&w, look) }
                Kind::SquareOpen | Kind::SquareClose => self.say(k.text, look),
                Kind::Break => self.close(),
                Kind::Raw => { let w = k.text; let w = w.strip_prefix('[').and_then(|x| x.split_once(']')).map_or(w, |x| x.1); let mut c = w.chars(); c.next(); c.next_back(); self.say(c.as_str(), &Look { mono: true, ..look.clone() }) }
                Kind::Math => { let z = t[i..].iter().position(|x| x.kind == Kind::Math && x.text == k.text).map_or(t.len(), |p| i + p); let x = &s[k.end()..t.get(z).map_or(s.len(), |x| x.at)]; if k.text == "$$" { self.formula(x, "") } else { let x = self.expand(x.trim(), 0); if !x.is_empty() { self.put(What::Math(x), look) } } i = z + 1 }
                Kind::Open => { if let Some(g) = group(&t, i - 1) { let side = self.side; let before = self.para.len(); let deep = self.stack.last().map_or(0, Vec::len); self.walk(&s[k.end()..t[g.0].at], &mut look.clone()); if self.side != side { if self.para.len() != before || self.stack.last().map_or(0, Vec::len) != deep { self.close() } self.side = side } i = g.1 } }
                Kind::Close => {}
                Kind::Command => {
                    let star = k.text.ends_with('*') && k.text.len() > 2; let n = &k.text[1..k.text.len() - usize::from(star)];
                    if n == "begin" {
                        let (_, a, z) = arguments(s, &t, i, false, 1); let Some(name) = a.first().map(|a| a.trim().to_string()) else { continue };
                        let (e, behind) = end_of(s, &t, z, &name); let from = t[z - 1].end(); let to = t.get(e).map_or(s.len(), |k| k.at); let whole = &s[k.at..t.get(behind.max(1) - 1).map_or(s.len(), Token::end)];
                        self.environment(&name, &s[from.min(to)..to], whole, look); i = behind; continue
                    }
                    if n == "[" || n == "(" { let stop = if n == "[" { "\\]" } else { "\\)" }; let z = t[i..].iter().position(|x| x.text == stop).map_or(t.len(), |p| i + p); let x = &s[k.end()..t.get(z).map_or(s.len(), |x| x.at)]; if n == "[" { self.formula(x, "") } else { let x = self.expand(x.trim(), 0); self.put(What::Math(x), look) } i = z + 1; continue }
                    if let Some(m) = self.def.macros.get(n).cloned() {
                        let (b, z) = fill(&m, s, &t, i); if self.deep > 40 || self.left == 0 { i = z; continue } self.left -= 1;
                        if m_draws(&b) && !b.contains("\\begin{") { self.draw(&s[k.at..t.get(z.max(1) - 1).map_or(s.len(), Token::end)], look) } else if b.contains("\\if") || b.contains("\\loop") || b.contains("\\foreach") || b.contains("\\@") { self.draw(&s[k.at..t.get(z.max(1) - 1).map_or(s.len(), Token::end)], look) } else { self.deep += 1; self.walk(&b, look); self.deep -= 1 }
                        i = z; continue
                    }
                    if let Some(z) = self.define(n, s, &t, i) { i = z; continue }
                    i = self.command(n, star, s, &t, i, look);
                }
            }
        }
    }
    /// One command → the token behind it and its arguments.
    fn command(&mut self, n: &str, star: bool, s: &str, t: &[Token], i: usize, look: &mut Look) -> usize {
        let one = |opt: bool| { let (o, a, z) = arguments(s, t, i, opt, 1); (o.map(String::from), a.first().map(|x| x.to_string()), z) };
        macro_rules! with { ($self:ident, $look:expr) => {{ let (_, a, z) = one(false); if let Some(a) = a { let l: Look = $look; let _ = &l; $self.walk(&a, &mut l.clone()) } return z }} }
        if let Some(d) = HEADS.iter().position(|h| *h == n) {
            let (_, a, z) = one(true); let Some(a) = a else { return z }; self.close(); let runs = self.runs(&a, &Look::default());
            if self.slides { if d == 2 || d == 0 { let id = self.id(); if !self.stack.last().is_none_or(Vec::is_empty) { self.block(Block::NewPage) } self.block(Block::Head { level: 1, number: String::new(), runs, id }) } return z }
            let num = if star { String::new() } else if d <= if self.chapters { 3 } else { 4 } {
                self.step(n); for h in &HEADS[d + 1..] { if !(d == 0) { self.count.insert((*h).into(), 0); } } if d == 1 { for c in ["equation", "figure", "table", "listing"] { self.count.insert(c.into(), 0); } }
                if d == 0 { number(self.count["part"], "I") } else { let from = if self.chapters { 1 } else { 2 }; (from..=d).map(|l| { let c = self.count.get(HEADS[l]).copied().unwrap_or(0); if l == from && self.appendix { number(c, "A") } else { c.to_string() } }).collect::<Vec<_>>().join(".") }
            } else { String::new() };
            self.at = (n.into(), num.clone()); let level = if d == 0 { 1 } else { (d + 1).saturating_sub(if self.chapters { 1 } else { 2 }).max(1) }; let id = self.id(); if self.chapters && d <= 1 && !self.stack.last().is_none_or(Vec::is_empty) { self.block(Block::NewPage) } self.block(Block::Head { level: level.min(6), number: num, runs, id }); return z
        }
        if let Some(x) = SIGNS.iter().find(|x| x.0 == n) { self.say(x.1, look); let z = i; if n == "ding" { return one(false).2 } if t.get(z).is_some_and(|k| k.kind == Kind::Open) && t.get(z + 1).is_some_and(|k| k.kind == Kind::Close) { return z + 2 } return eat(t, z) }
        if let Some(x) = SIZES.iter().find(|x| x.0 == n) { look.size = x.1; return i }
        if let Some(x) = SILENT.iter().find(|x| x.0 == n) { if n == "bibliographystyle" { if let (_, Some(a), _) = one(false) { self.style = a } } if n == "nocite" { if let (_, Some(a), _) = one(false) { self.cited.extend(a.split(',').map(|k| k.trim().to_string())) } } let (_, _, mut z) = arguments(s, t, i, true, 0); if x.1 > 0 { let r = arguments(s, t, z, false, x.1); z = r.2; let k = next(t, z); if n == "cmidrule" && t.get(k).is_some_and(|k| k.kind == Kind::Open) { z = arguments(s, t, z, false, 1).2 } if matches!(n, "setmainfont" | "fontspec" | "hangulfontspec" | "setsansfont" | "titlespacing") { z = arguments(s, t, z, true, 0).2 } } return z }
        if let Some(v) = n.strip_prefix("the").and_then(|c| self.count.get(c)).copied() { self.say(&v.to_string(), look); return eat(t, i) }
        match n {
            "textbf" => with!(self, Look { bold: true, ..look.clone() }), "textit" | "textsl" => with!(self, Look { italic: true, ..look.clone() }), "emph" => with!(self, Look { italic: !look.italic, ..look.clone() }), "alert" => with!(self, Look { color: "CC0000".into(), ..look.clone() }), "structure" => with!(self, Look { bold: true, ..look.clone() }),
            "texttt" | "code" | "path" => with!(self, Look { mono: true, ..look.clone() }), "underline" | "uline" => with!(self, Look { under: true, ..look.clone() }), "sout" | "st" | "cancel" => with!(self, Look { strike: true, ..look.clone() }), "textsc" => with!(self, Look { caps: true, ..look.clone() }), "textsf" => with!(self, Look { sans: true, ..look.clone() }),
            "textsuperscript" => with!(self, Look { shift: 1, ..look.clone() }), "textsubscript" => with!(self, Look { shift: -1, ..look.clone() }), "textrm" | "textnormal" | "textup" | "textmd" => with!(self, Look { bold: look.bold && n != "textmd" && n != "textnormal", ..look.clone() }),
            "text" | "mbox" | "hbox" | "fbox" | "makebox" | "framebox" | "MakeUppercase" | "uppercase" | "ensuremath" | "hl" | "nouppercase" | "enquote" | "raggedcolumns" => { let (_, _, z) = arguments(s, t, i, true, 0); let (_, _, z) = arguments(s, t, z, true, 0); let (_, a, z) = arguments(s, t, z, false, 1); if let Some(a) = a.first() { if n == "enquote" { self.say("“", look) } if n == "ensuremath" { let x = self.expand(a, 0); self.put(What::Math(x), look) } else { self.walk(a, &mut look.clone()) } if n == "enquote" { self.say("”", look) } } z }
            "raisebox" | "scalebox" | "rotatebox" | "resizebox" | "parbox" | "colorbox" | "fcolorbox" | "textcolor" => {
                let (_, _, mut z) = arguments(s, t, i, true, 0); if n == "parbox" { for _ in 0..2 { z = arguments(s, t, z, true, 0).2 } } let k = if matches!(n, "resizebox" | "fcolorbox") { 3 } else { 2 }; let (_, a, z) = arguments(s, t, z, false, k); if a.len() == k { let mut l = look.clone(); if n == "textcolor" { let model = arguments(s, t, i, true, 0).0; l.color = colour(a[0], model, &self.doc.pre) } self.walk(a[k - 1], &mut l) } z
            }
            "color" => { let (o, a, z) = one(true); if let Some(a) = a { look.color = colour(&a, o.as_deref(), &self.doc.pre) } z }
            "bfseries" | "bf" => { look.bold = true; i } "mdseries" => { look.bold = false; i } "itshape" | "it" | "em" | "slshape" => { look.italic = true; i } "upshape" => { look.italic = false; i } "ttfamily" | "tt" => { look.mono = true; i } "sffamily" | "sf" => { look.sans = true; i } "scshape" => { look.caps = true; i } "normalfont" | "rmfamily" => { let (c, z) = (look.color.clone(), look.size); *look = Look { color: c, size: z, ..Look::default() }; i }
            "centering" | "Centering" => { self.side = Side::Centre; i } "raggedright" | "RaggedRight" => { self.side = Side::Left; i } "raggedleft" => { self.side = Side::Right; i }
            "newcounter" | "stepcounter" | "refstepcounter" | "setcounter" | "addtocounter" => { let (_, a, z) = arguments(s, t, i, false, if n.starts_with("set") || n.starts_with("add") { 2 } else { 1 }); let k = a.first().unwrap_or(&"").trim().to_string(); let v = a.get(1).map_or(1, |v| { let v = self.evaluate(v); calculate(&v).unwrap_or(0.0) as i64 }); let c = self.count.entry(k.clone()).or_default(); match n { "newcounter" => *c = 0, "setcounter" => *c = v.max(0) as usize, _ => *c = (*c as i64 + v).max(0) as usize } if n == "refstepcounter" { let v = *c; self.at = (k, v.to_string()) } if n == "newcounter" { arguments(s, t, z, true, 0).2 } else { z } }
            "arabic" | "alph" | "Alph" | "roman" | "Roman" | "value" => { let (_, a, z) = one(false); let v = self.count.get(a.as_deref().unwrap_or("").trim()).copied().unwrap_or(0); self.say(&number(v, match n { "alph" => "a", "Alph" => "A", "roman" => "i", "Roman" => "I", _ => "1" }), look); z }
            "fpeval" | "inteval" | "exportamount" => { let (_, a, z) = one(false); let a = self.evaluate(&a.unwrap_or_default()); let v = calculate(&a).map_or(a, |v| if n == "exportamount" { thousands(v) } else { amount(v) }); self.say(&v, look); z }
            "gradetable" | "pointtable" => { let z = arguments(s, t, i, true, 0).2; arguments(s, t, z, true, 0).2 }
            "\\" | "newline" | "linebreak" => { let z = arguments(s, t, i, true, 0).2; self.put(What::Break, look); z }
            "par" | "bigskip" | "medskip" | "smallskip" | "vfill" | "bigbreak" | "filbreak" => { self.close(); i }
            "newpage" | "clearpage" | "cleardoublepage" | "pagebreak" => { self.close(); let z = arguments(s, t, i, true, 0).2; if !self.stack.last().is_none_or(Vec::is_empty) && self.stack.len() == 1 { self.block(Block::NewPage) } z }
            "hfill" | "hspace" | "hskip" | "dotfill" | "hrulefill" => { let z = if n == "hspace" { one(false).2 } else { i }; if n == "hfill" { self.put(What::Tab, look) } else if n.contains("fill") { self.say(if n == "dotfill" { " …… " } else { " ________ " }, look) } else { self.say(" ", look) } z }
            " " | "\n" | "," | ";" | ":" => { self.say(" ", look); i } "!" | "-" | "/" | "@" | "noindent" | "indent" | "leavevmode" | "relax" | "ignorespaces" | "unskip" | "allowbreak" | "nobreak" | "sloppy" | "protect" | "selectfont" | "pause" | "frontmatter" | "mainmatter" | "backmatter" | "maketitlepage" | "onehalfspacing" | "doublespacing" | "singlespacing" | "columnbreak" | "nointerlineskip" | "null" | "strut" | "boldmath" | "unboldmath" | "global" | "displaystyle" | "textstyle" => i,
            "&" | "%" | "$" | "#" | "_" | "{" | "}" => { self.say(n, look); i }
            "appendix" => { self.appendix = true; self.count.insert(if self.chapters { "chapter" } else { "section" }.into(), 0); i }
            "today" => { let d = self.today.clone(); self.say(&d, look); eat(t, i) }
            "title" | "author" | "date" | "subtitle" | "institute" => { let (_, a, z) = one(true); if let Some(a) = a { let a = a.replace("\\and", if n == "institute" { " \\\\ " } else { " \\quad " }); let r = self.runs(&a, &Look::default()); match n { "title" => self.title = r, "author" if self.of_a_journal() && !self.author.is_empty() => { self.author.push(Run { what: What::Words(", ".into()), look: Look::default() }); self.author.extend(r) } "author" => self.author = r, "date" => self.date = Some(r), _ => { if !self.title.is_empty() && n == "subtitle" { self.title.push(Run { what: What::Words(" – ".into()), look: Look::default() }); self.title.extend(r) } else if n == "institute" { self.author.push(Run { what: What::Break, look: Look::default() }); self.author.extend(r) } } } } z }
            "@title" | "@author" => { let l = if n == "@title" { self.title.clone() } else { self.author.clone() }; for r in l { let l = r.look.clone(); self.put(r.what, &Look { bold: look.bold || l.bold, size: if l.size == 0 { look.size } else { l.size }, ..l }) } i }
            "twocolumn" | "onecolumn" => { let (o, _, z) = arguments(s, t, i, true, 0); if let Some(o) = o { self.walk(o, &mut look.clone()); self.close() } z }
            "affiliation" | "affil" | "address" | "email" | "ead" | "cortext" if self.of_a_journal() => { let (o, a, z) = one(true); let Some(a) = a else { return z };
                if n == "cortext" { let l = self.runs(&a, &Look::default()); self.places.push(l); return z }
                let parts: Vec<String> = if n != "email" && n != "ead" && a.contains('=') { options(&a).into_iter().map(|x| x.1).collect() } else if a.contains("\\institution") { let k = lex(&a); (0..k.len()).filter(|j| k[*j].kind == Kind::Command).filter_map(|j| arguments(&a, &k, j + 1, false, 1).1.first().map(|x| x.trim().to_string())).collect() } else { vec![a] };
                let l = self.runs(&parts.join(", "), &Look::default()); let _ = o; if !self.places.iter().any(|p| plain(p) == plain(&l)) { self.places.push(l) } z }
            "email" | "ead" => { let (_, a, z) = one(true); if let Some(a) = a { self.walk(&a, &mut Look { mono: true, ..look.clone() }) } z }
            "inst" => with!(self, Look { shift: 1, ..look.clone() }),
            "keywords" => { let (_, a, z) = one(false); if let Some(a) = a { self.keywords(&a, look) } z }
            "maketitle" | "titlepage" => { self.make_title(); i }
            "tableofcontents" => { self.close(); self.block(Block::Contents); i }
            "hrule" | "hrulefilll" => { self.close(); self.block(Block::Rule); i } "rule" => { let (_, a, z) = arguments(s, t, i, true, 2); if a.first().is_some_and(|w| length(w).1.is_some()) { self.close(); self.block(Block::Rule) } z }
            "label" => { let (_, a, z) = one(false); if let Some(a) = a { let a = a.trim().to_string(); let at = self.at.clone(); self.labels.insert(a.clone(), at); if self.para.is_empty() { self.marks.push(a) } else { self.put(What::Mark(a), look) } } z }
            "ref" | "eqref" | "pageref" | "autoref" | "cref" | "Cref" | "nameref" | "vref" | "hyperref" => { let (o, a, z) = one(n == "hyperref"); if n == "hyperref" { if let (Some(o), Some(a)) = (o, a) { let runs = self.runs(&a, look); self.put(What::Link { to: format!("#{o}"), runs }, look) } return z } for (j, k) in a.unwrap_or_default().split(',').enumerate() { if j > 0 { self.say(", ", look) } self.put(What::Ref { key: k.trim().into(), how: n.into(), words: String::new() }, look) } z }
            "cite" | "citep" | "citet" | "citeauthor" | "citeyear" | "parencite" | "textcite" | "footcite" | "autocite" | "citealp" | "supercite" => { let (o, _, z) = arguments(s, t, i, true, 0); let (p, a, z) = arguments(s, t, z, true, 1); let keys: Vec<String> = a.first().unwrap_or(&"").split(',').map(|k| k.trim().to_string()).filter(|k| !k.is_empty()).collect(); for k in &keys { if !self.cited.contains(k) { self.cited.push(k.clone()) } } self.put(What::Cite { keys, note: p.or(o).unwrap_or("").into(), how: n.into(), words: String::new() }, look); z }
            "bibliography" | "printbibliography" => { self.close(); let z = if n == "bibliography" { one(false).2 } else { arguments(s, t, i, true, 0).2 }; self.sources(); z }
            "footnote" | "thanks" | "footnotetext" | "endnote" | "marginpar" => { let (_, a, z) = one(true); if let Some(a) = a { let r = self.runs(&a, &Look::default()); if !r.is_empty() { self.put(What::Foot(r), look) } } z } "footnotemark" => arguments(s, t, i, true, 0).2,
            "href" => { let (_, a, z) = arguments(s, t, i, true, 2); if a.len() == 2 { let runs = self.runs(a[1], look); self.put(What::Link { to: a[0].replace("\\%", "%").replace("\\#", "#").replace("\\_", "_"), runs }, look) } z }
            "url" | "nolinkurl" => { let (_, a, z) = one(false); if let Some(a) = a { let a = a.replace("\\%", "%").replace("\\#", "#").replace("\\_", "_").replace("\\&", "&"); let runs = vec![Run { what: What::Words(a.trim().into()), look: Look { mono: true, ..look.clone() } }]; self.put(What::Link { to: a.trim().into(), runs }, look) } z }
            "includegraphics" => { let (o, a, z) = one(true); if let Some(a) = a { let mut p = Picture { name: a.trim().trim_matches('"').into(), ..Picture::default() }; for (k, v) in options(o.as_deref().unwrap_or("")) { match k.as_str() { "width" => (p.wide, p.part) = length(&v), "height" | "totalheight" => p.high = length(&v).0, "scale" => p.scale = v.parse().ok(), _ => {} } } self.put(What::Picture(p), look) } z }
            "caption" | "captionof" => {
                let (kind, i2) = if n == "captionof" { let (_, a, z) = one(false); (a.unwrap_or_default(), z) } else { (self.float.clone(), i) }; let (_, a, z) = arguments(s, t, i2, true, 1); let Some(a) = a.first() else { return z }; self.close();
                // A second language in a caption repeats the number, which is counted below.
                let mut a = a.to_string(); for c in ["figure", "table"] { if kind == c { let k = self.count.get(c).copied().unwrap_or(0) + 1; a = a.replace(&format!("\\the{c}"), &self.in_chapter(k)) } } let runs = self.runs(&a, &Look::default());
                let (ko, en) = match kind.as_str() { "table" => ("표", "Table"), "algorithm" => ("알고리즘", "Algorithm"), "listing" => ("코드", "Listing"), "sub" => ("", ""), _ => ("그림", "Figure") }; let kind = if kind.is_empty() { "figure".into() } else { kind };
                let k = self.step(&kind); let num = if kind == "sub" { let f = self.count.get("figure").copied().unwrap_or(0) + 1; if k > 1 && !self.stack.last().is_some_and(|b| b.iter().rev().take(4).any(|b| matches!(b, Block::Caption { name, .. } if name.starts_with('(')))) { self.count.insert("sub".into(), 1); } let k = self.count["sub"]; self.at = (kind.clone(), format!("{f}{}", number(k, "a"))); format!("({})", number(k, "a")) } else { let c = self.in_chapter(k); self.at = (kind.clone(), c.clone()); c };
                let w = self.t(ko, en); for m in std::mem::take(&mut self.marks) { self.block(Block::Para { runs: vec![Run { what: What::Mark(m), look: Look::default() }], side: Side::None }) } self.block(Block::Caption { name: format!("{w} {num}").trim().into(), runs }); z
            }
            "item" | "question" | "part*" | "subpart" | "choice" | "CorrectChoice" | "titledquestion" => { if self.listed.is_empty() { return i } let (o, _, z) = arguments(s, t, i, true, 0); let word = o.filter(|_| n == "item").map(|o| self.runs(o, &Look { bold: self.listed.last().is_some_and(|l| l.number.is_empty()), ..Look::default() })); self.item(word); if let Some(l) = self.listed.last() { let k = l.items.len(); let k = number(k, if l.number.is_empty() { "1" } else { l.number }); self.at = ("item".into(), k) } z }
            "bibitem" => one(true).2, "tikz" => { let z0 = arguments(s, t, i, true, 0).2; let k = next(t, z0); let z = if t.get(k).is_some_and(|x| x.kind == Kind::Open) { arguments(s, t, z0, false, 1).2 } else { t[k..].iter().position(|x| x.text.contains(';')).map_or(t.len(), |p| k + p + 1) }; self.draw(&s[t[i - 1].at..t.get(z.max(1) - 1).map_or(s.len(), Token::end)], look); z }
            "chemfig" | "qrcode" | "pgfplotstabletypeset" | "calendar" | "smartdiagram" => { let (_, _, z) = arguments(s, t, i, true, 1); self.draw(&s[t[i - 1].at..t.get(z.max(1) - 1).map_or(s.len(), Token::end)], look); z }
            "foreach" => { let a = t[i..].iter().position(|x| x.kind == Kind::Open).map_or(t.len(), |p| i + p); let mut z = group(t, a).map_or(t.len(), |g| g.1); let k = next(t, z); if t.get(k).is_some_and(|x| x.kind == Kind::Open) { z = group(t, k).map_or(z, |g| g.1) } self.draw(&s[t[i - 1].at..t.get(z.max(1) - 1).map_or(s.len(), Token::end)], look); z }
            "ce" => { let (_, a, z) = one(false); self.chemistry(&a.unwrap_or_default(), look); z }
            "SI" | "qty" | "num" | "si" | "unit" | "SIrange" | "ang" => { let k = if matches!(n, "SI" | "qty") { 2 } else { 1 }; let (_, a, z) = arguments(s, t, i, true, k); let mut o = String::new(); for (j, x) in a.iter().enumerate() { if matches!(n, "si" | "unit") || k == 2 && j == 1 { if k == 2 { o.push('\u{a0}') } o.push_str(&units(x)) } else { let mut x = x.replace('.', "."); if let Some(e) = x.find('e') { x = format!("{}×10^{}", &x[..e], &x[e + 1..]) } o.push_str(&x); if n == "ang" { o.push('°') } } } let mut l = look.clone(); for (j, p) in o.split('^').enumerate() { if j == 0 { self.say(p, look); continue } let e = p.find(|c: char| !(c.is_ascii_digit() || c == '-' || c == '−')).unwrap_or(p.len()); l.shift = 1; self.say(&p[..e].replace('-', "−"), &l); l.shift = look.shift; self.say(&p[e..], look) } z }
            "lettrine" => { let (_, a, z) = arguments(s, t, i, true, 2); for x in a { self.walk(x, &mut look.clone()) } z }
            "input" | "include" | "subfile" | "titlegraphic" | "insertframenumber" | "movie" => one(false).2, "only" | "onslide" | "uncover" | "visible" | "invisible" => i, "frametitle" | "framesubtitle" => { let (_, a, z) = one(false); if let Some(a) = a { self.close(); let runs = self.runs(&a, &Look::default()); let id = self.id(); self.block(Block::Head { level: if n == "frametitle" { 2 } else { 3 }, number: String::new(), runs, id }) } z }
            "thesection" | "thepage" | "thechapter" | "thefigure" => i,
            "'" | "`" | "^" | "\"" | "~" | "=" | "." | "c" | "v" | "u" | "H" | "r" | "k" | "d" | "b" => {
                let k = next(t, i); let (w, z) = match t.get(k) { Some(x) if x.kind == Kind::Open => { let g = group(t, k); (g.map_or(String::new(), |g| s[x.end()..t[g.0].at].into()), g.map_or(k + 1, |g| g.1)) } Some(x) if x.kind == Kind::Text => { let c = x.text.trim_start().chars().next(); let Some(c) = c else { return i }; self.say(&accent(n, &c.to_string()), look); let rest = &x.text.trim_start()[c.len_utf8()..]; self.say(&rest.replace('~', "\u{a0}"), look); return k + 1 } Some(x) if x.text == "\\i" => ("i".into(), k + 1), _ => return i };
                self.say(&accent(n, &w), look); z
            }
            _ => { if n.starts_with("fa") && n.len() > 3 && n[2..].starts_with(|c: char| c.is_ascii_uppercase()) { if n == "faIcon" { return one(true).2 } return eat(t, i) } i }
        }
    }
    /// Formulas of chemistry: numbers behind letters below, charges above.
    fn chemistry(&mut self, s: &str, look: &Look) {
        let s = s.replace("<=>", "⇌").replace("<->", "↔").replace("->", "→").replace(" ^ ", " ↑ ").replace(" v ", " ↓ "); let c: Vec<char> = s.chars().collect(); let (low, high) = (Look { shift: -1, ..look.clone() }, Look { shift: 1, ..look.clone() }); let mut i = 0;
        while i < c.len() {
            let before = i.checked_sub(1).map(|j| c[j]);
            if c[i] == '$' { let z = c[i + 1..].iter().position(|x| *x == '$').map_or(c.len(), |p| i + 1 + p); let m: String = c[i + 1..z].iter().collect(); self.put(What::Math(m), look); i = z + 1; continue }
            if c[i].is_ascii_digit() && before.is_some_and(|b| b.is_ascii_alphabetic() || b == ')' || b == ']') { let z = c[i..].iter().position(|x| !x.is_ascii_digit()).map_or(c.len(), |p| i + p); self.say(&c[i..z].iter().collect::<String>(), &low); i = z; continue }
            if c[i] == '^' || c[i] == '_' { let l = if c[i] == '^' { &high } else { &low }; if c.get(i + 1) == Some(&'{') { let z = c[i..].iter().position(|x| *x == '}').map_or(c.len(), |p| i + p); self.say(&c[i + 2..z].iter().collect::<String>().replace('-', "−"), l); i = z + 1 } else { let z = c[i + 1..].iter().position(|x| !(x.is_ascii_digit() || matches!(x, '+' | '-'))).map_or(c.len(), |p| i + 1 + p); self.say(&c[i + 1..z].iter().collect::<String>().replace('-', "−"), l); i = z } continue }
            if matches!(c[i], '+' | '-') && before.is_some_and(|b| b.is_alphanumeric() || b == ')' || b == ']') && c.get(i + 1).is_none_or(|x| matches!(x, ' ' | ']' | '(')) { self.say(if c[i] == '+' { "+" } else { "−" }, &high); i += 1; continue }
            if !matches!(c[i], '{' | '}') { self.say(&c[i].to_string(), look) } i += 1;
        }
    }
    /// References and citations get their words.
    fn finish(mut self) -> Doc {
        let mut blocks = std::mem::take(&mut self.stack[0]); let ko = self.doc.korean; let (labels, items) = (std::mem::take(&mut self.labels), std::mem::take(&mut self.items)); let theorems = self.def.theorems.clone();
        let mut heads: HashMap<String, String> = HashMap::new(); { let mut last = String::new(); for b in &blocks { if let Block::Head { runs, .. } = b { last = plain(runs) } each(std::slice::from_ref(b), &mut |r| if let What::Mark(m) = &r.what { heads.insert(m.clone(), last.clone()); }) } }
        let kind = |k: &str| -> String { let (a, b) = match k { "equation" => ("식", "Equation"), "figure" | "sub" => ("그림", "Figure"), "table" => ("표", "Table"), "chapter" => ("장", "Chapter"), "part" => ("부", "Part"), "algorithm" => ("알고리즘", "Algorithm"), "listing" => ("코드", "Listing"), "item" => ("항목", "Item"), k if k.contains("section") => ("절", "Section"), k => return theorems.get(k).map_or(String::new(), |t| t.0.clone()) }; if ko { a.into() } else { b.into() } };
        each_mut(&mut blocks, &mut |r| match &mut r.what {
            What::Ref { key, how, words } => { let (k, n) = labels.get(key).cloned().unwrap_or((String::new(), "??".into())); let n = if n.is_empty() { "??".into() } else { n }; *words = match how.as_str() { "eqref" => format!("({n})"), "autoref" | "cref" | "Cref" => { let w = kind(&k); let w = if how == "cref" && !ko { w.to_lowercase() } else { w }; let n = if k == "equation" { format!("({n})") } else { n }; if ko && (k == "chapter" || k.contains("section")) { format!("{n}{w}") } else { format!("{w} {n}").trim().into() } } "nameref" => heads.get(key).cloned().unwrap_or(n), _ => n } }
            What::Cite { keys, note, words, .. } => { let l: Vec<String> = keys.iter().map(|k| items.iter().find(|i| i.0 == *k).map_or("?".into(), |i| i.1.clone())).collect(); *words = format!("[{}{}{note}]", l.join(", "), if note.is_empty() { "" } else { ", " }) }
            _ => {}
        });
        let mut l: Vec<Block> = vec![]; for b in blocks { if !(matches!(b, Block::NewPage) && matches!(l.last(), None | Some(Block::NewPage))) { l.push(b) } } while matches!(l.last(), Some(Block::NewPage)) { l.pop(); } let blocks = l;
        self.doc.title = plain(&self.title); self.doc.author = plain(&self.author).trim().into(); self.doc.blocks = blocks; self.doc
    }
}
fn eat(t: &[Token], i: usize) -> usize { if t.get(i).is_some_and(|k| k.kind == Kind::Open) && t.get(i + 1).is_some_and(|k| k.kind == Kind::Close) { i + 2 } else { i } }
fn m_draws(b: &str) -> bool { ["\\tikz", "\\draw", "\\node", "\\begin{tikz", "\\path", "\\fill[", "\\pgf"].iter().any(|w| b.contains(w)) }
/// A command's body with its arguments in place → and the token behind them.
fn fill(m: &Macro, s: &str, t: &[Token], i: usize) -> (String, usize) {
    let mut args: Vec<String> = vec![]; let mut z = i; let mut left = m.args;
    if let Some(f) = &m.first { let (o, _, y) = arguments(s, t, i, true, 0); args.push(o.map_or_else(|| f.clone(), String::from)); z = y; left = left.saturating_sub(1) }
    if left > 0 { let (_, a, y) = arguments(s, t, z, false, left); args.extend(a.iter().map(|x| x.to_string())); z = y } else { z = eat(t, z) }
    let mut o = String::with_capacity(m.body.len()); let mut c = m.body.chars().peekable();
    while let Some(x) = c.next() { if x == '#' { if let Some(d) = c.peek().and_then(|d| d.to_digit(10)) { c.next(); if let Some(a) = args.get(d as usize - usize::from(d > 0)) { o.push_str(a) } continue } } o.push(x) } (o, z)
}
/// Rows and cells at the top of a text: not those of a table inside it.
fn split(s: &str, at: impl Fn(&Token) -> bool, opt: bool) -> Vec<String> {
    let t = lex(s); let mut out = vec![]; let mut from = 0; let (mut deep, mut env) = (0i32, 0i32); let mut i = 0;
    while i < t.len() {
        let k = t[i]; match k.kind { Kind::Open => deep += 1, Kind::Close => deep -= 1, _ => {} } if k.text == "\\begin" { env += 1 } else if k.text == "\\end" { env -= 1 }
        if deep == 0 && env == 0 && at(&k) { if k.kind == Kind::Text { let mut a = k.at; for (j, c) in k.text.char_indices() { if c == '&' { out.push(s[from.max(a.min(from))..k.at + j].to_string()); from = k.at + j + 1; a = from } } } else { out.push(s[from..k.at].to_string()); from = k.end(); if opt { let (o, _, z) = arguments(s, &t, i + 1, true, 0); if o.is_some_and(|o| length(o).0.is_some()) { from = t[z - 1].end(); i = z; continue } } } }
        i += 1;
    }
    out.push(s[from.min(s.len())..].to_string()); out
}
fn split_rows(s: &str) -> Vec<String> { split(s, |k| k.text == "\\\\" || k.text == "\\\\*" || k.text == "\\tabularnewline", true) }
fn split_cells(s: &str) -> Vec<String> { split(s, |k| k.kind == Kind::Text && k.text.contains('&'), false) }
fn between<'a>(s: &'a str, open: &str) -> Option<&'a str> { let a = s.find(open)? + open.len(); let z = s[a..].find('}')?; Some(s[a..a + z].trim()) }
fn without(s: &str, open: &str) -> String { let mut s = s.to_string(); while let Some(a) = s.find(open) { let z = s[a..].find('}').map_or(s.len(), |n| a + n + 1); s.replace_range(a..z, "") } s }
fn accent(a: &str, w: &str) -> String {
    let mark = match a { "'" => '\u{301}', "`" => '\u{300}', "^" => '\u{302}', "\"" => '\u{308}', "~" => '\u{303}', "=" => '\u{304}', "." => '\u{307}', "c" => '\u{327}', "v" => '\u{30c}', "u" => '\u{306}', "H" => '\u{30b}', "r" => '\u{30a}', "k" => '\u{328}', "d" => '\u{323}', _ => '\u{331}' };
    let w = w.trim(); let mut c = w.chars(); let Some(f) = c.next() else { return String::new() }; let f = if w == "\\i" { 'i' } else { f };
    // The usual ones as one letter, so that every font has them.
    let whole = [("á", "a\u{301}"), ("à", "a\u{300}"), ("â", "a\u{302}"), ("ä", "a\u{308}"), ("ã", "a\u{303}"), ("é", "e\u{301}"), ("è", "e\u{300}"), ("ê", "e\u{302}"), ("ë", "e\u{308}"), ("í", "i\u{301}"), ("ì", "i\u{300}"), ("î", "i\u{302}"), ("ï", "i\u{308}"), ("ó", "o\u{301}"), ("ò", "o\u{300}"), ("ô", "o\u{302}"), ("ö", "o\u{308}"), ("õ", "o\u{303}"), ("ő", "o\u{30b}"), ("ú", "u\u{301}"), ("ù", "u\u{300}"), ("û", "u\u{302}"), ("ü", "u\u{308}"), ("ű", "u\u{30b}"), ("ñ", "n\u{303}"), ("ç", "c\u{327}"), ("č", "c\u{30c}"), ("ć", "c\u{301}"), ("š", "s\u{30c}"), ("ś", "s\u{301}"), ("ž", "z\u{30c}"), ("ř", "r\u{30c}"), ("ý", "y\u{301}"), ("Á", "A\u{301}"), ("É", "E\u{301}"), ("Ö", "O\u{308}"), ("Ü", "U\u{308}"), ("Ä", "A\u{308}"), ("Å", "A\u{30a}"), ("å", "a\u{30a}"), ("Š", "S\u{30c}"), ("Č", "C\u{30c}")];
    let d = format!("{f}{mark}"); let one = whole.iter().find(|x| x.1 == d).map_or(d.clone(), |x| x.0.to_string()); if w == "\\i" { one } else { one + c.as_str() }
}
fn units(s: &str) -> String {
    let mut o = String::new(); let mut below = false; let t = lex(s);
    for k in &t { if k.kind != Kind::Command { let x = k.text.trim(); if !x.is_empty() { o.push_str(&x.replace('.', "·")) } continue }
        let w = match &k.text[1..] { "per" => { below = true; continue } "squared" => "^2", "cubed" => "^3", "kilo" => "k", "milli" => "m", "micro" => "µ", "centi" => "c", "mega" => "M", "giga" => "G", "nano" => "n", "metre" | "meter" => "m", "gram" => "g", "kilogram" => "kg", "second" => "s", "ampere" => "A", "kelvin" => "K", "mole" => "mol", "newton" => "N", "joule" => "J", "watt" => "W", "pascal" => "Pa", "volt" => "V", "ohm" => "Ω", "hertz" => "Hz", "degree" => "°", "celsius" | "degreeCelsius" => "°C", "percent" => "%", "litre" | "liter" => "L", "hour" => "h", "minute" => "min", "radian" => "rad", "coulomb" => "C", "farad" => "F", "tesla" => "T", x => x };
        if below && !w.starts_with('^') { o.push('/'); below = false } o.push_str(w) }
    o
}
/// A sum in numbers: + - * / ^ ( ).
fn calculate(s: &str) -> Option<f64> {
    let c: Vec<char> = s.chars().filter(|c| !c.is_whitespace()).collect(); if c.is_empty() || c.len() > 400 { return None }
    fn sum(c: &[char], i: &mut usize, deep: usize) -> Option<f64> { let mut v = product(c, i, deep)?; while let Some(o) = c.get(*i).filter(|o| matches!(o, '+' | '-')) { *i += 1; let w = product(c, i, deep)?; if *o == '+' { v += w } else { v -= w } } Some(v) }
    fn product(c: &[char], i: &mut usize, deep: usize) -> Option<f64> { let mut v = power(c, i, deep)?; while let Some(o) = c.get(*i).filter(|o| matches!(o, '*' | '/')) { *i += 1; let w = power(c, i, deep)?; if *o == '*' { v *= w } else { v /= w } } Some(v) }
    fn power(c: &[char], i: &mut usize, deep: usize) -> Option<f64> { let v = one(c, i, deep)?; if c.get(*i) == Some(&'^') { *i += 1; return Some(v.powf(power(c, i, deep)?)) } Some(v) }
    fn one(c: &[char], i: &mut usize, deep: usize) -> Option<f64> {
        if deep > 60 { return None }
        match c.get(*i)? { '-' => { *i += 1; one(c, i, deep + 1).map(|v| -v) } '+' => { *i += 1; one(c, i, deep + 1) } '(' => { *i += 1; let v = sum(c, i, deep + 1)?; if c.get(*i) != Some(&')') { return None } *i += 1; Some(v) }
            _ => { let a = *i; while c.get(*i).is_some_and(|x| x.is_ascii_digit() || *x == '.') { *i += 1 } c[a..*i].iter().collect::<String>().parse().ok() } }
    }
    let mut i = 0; let v = sum(&c, &mut i, 0)?; (i == c.len() && v.is_finite()).then_some(v)
}
fn amount(v: f64) -> String { let s = format!("{v:.10}"); s.trim_end_matches('0').trim_end_matches('.').into() }
fn thousands(v: f64) -> String { let s = format!("{:.0}", v.abs()); let mut o = String::new(); for (i, c) in s.chars().enumerate() { if i > 0 && (s.len() - i) % 3 == 0 { o.push(',') } o.push(c) } if v < 0.0 { format!("-{o}") } else { o } }
/// Commands made with the programming layer of LaTeX: of those that work a number out the result is kept, of the
/// others what they are given.
fn programmed(s: &str) -> String {
    let mut o = String::new(); let mut rest = s;
    while let Some(a) = rest.find("\\ExplSyntaxOn") {
        o += &rest[..a]; let body = &rest[a + 13..]; let z = body.find("\\ExplSyntaxOff"); let part = &body[..z.unwrap_or(body.len())]; let groups = part.contains("{1000}") || part.contains("{ 1000 }");
        for p in part.split("DocumentCommand").skip(1) { let t = lex(p); let (_, a, _) = arguments(p, &t, 0, false, 3); if a.len() == 3 { let args = a[1].chars().filter(|c| matches!(c, 'm' | 'O' | 'o')).count(); let sums = ["fp_", "int_"].iter().any(|w| a[2].contains(w)); o += &format!("\\newcommand{{{}}}[{args}]{{{}}}\n", a[0].trim(), if args == 0 { String::new() } else if sums { format!("\\{}{{#1}}", if groups { "exportamount" } else { "fpeval" }) } else { "#1".into() }) } }
        rest = z.map_or("", |z| &body[z + 14..]);
    }
    o + rest
}
/// `\\item<2->`: when something appears on a slide.
fn without_steps(s: &str) -> String {
    let t = lex(s); let mut o = String::with_capacity(s.len()); let mut before = false;
    for k in &t { let mut x = k.text; if before && k.kind == Kind::Text && x.starts_with('<') { if let Some(z) = x.find('>') { if x[1..z].chars().all(|c| c.is_ascii_alphanumeric() || "+-,.|@: ".contains(c)) { x = &x[z + 1..] } } } before = k.kind == Kind::Command || before && k.kind == Kind::Close; o.push_str(x) } o
}
/// Quantities and chemistry in a formula, in the words every reader of formulas knows.
fn quantities(s: &str) -> String {
    if !["\\SI", "\\si", "\\qty", "\\unit", "\\num", "\\ang", "\\ce"].iter().any(|w| s.contains(w)) { return s.into() }
    let t = lex(s); let mut o = String::new(); let mut i = 0; let power = |x: &str| { let mut o = String::new(); let mut c = x.chars().peekable(); while let Some(k) = c.next() { if k == '^' { let mut n = String::new(); while let Some(d) = c.next_if(|d| d.is_ascii_digit() || matches!(d, '-' | '+' | '−')) { n.push(d) } o += &format!("^{{{n}}}") } else if k == '°' { o += "{}^{\\circ}" } else if k == '%' { o += "\\%" } else { o.push(k) } } o };
    let value = |x: &str| match x.split_once('e') { Some((a, b)) if a.trim().is_empty() => format!("10^{{{}}}", b.trim()), Some((a, b)) => format!("{a} \\times 10^{{{}}}", b.trim()), None => x.to_string() };
    while i < t.len() {
        let n = if t[i].kind == Kind::Command { &t[i].text[1..] } else { "" }; let k = match n { "SI" | "qty" => 2, "si" | "unit" | "num" | "ang" | "ce" => 1, _ => 0 }; let (_, a, z) = if k > 0 { arguments(s, &t, i + 1, n != "ce", k) } else { (None, vec![], 0) };
        if k == 0 || a.len() < k { o.push_str(t[i].text); i += 1; continue }
        o += &match n { "SI" | "qty" => format!("{}\\,\\mathrm{{{}}}", value(a[0]), power(&units(a[1]))), "si" | "unit" => format!("\\mathrm{{{}}}", power(&units(a[0]))), "num" => value(a[0]), "ang" => format!("{}^{{\\circ}}", a[0]), _ => molecule(a[0]) }; i = z;
    }
    o
}
/// \ce{H2SO4^2-} for a formula.
fn molecule(s: &str) -> String {
    let c: Vec<char> = s.chars().collect(); let mut o = String::from("\\mathrm{"); let mut i = 0;
    while i < c.len() {
        let before = i.checked_sub(1).map(|j| c[j]); let rest: String = c[i..].iter().take(3).collect();
        if let Some((w, n)) = [("<=>", "\\rightleftharpoons"), ("<->", "\\leftrightarrow"), ("->", "\\rightarrow")].iter().find(|x| rest.starts_with(x.0)) {
            i += w.len(); // ->[heat]: the words above the arrow
            if let Some(z) = (c.get(i) == Some(&'[')).then(|| c[i..].iter().position(|x| *x == ']')).flatten() { o += &format!(" \\overset{{{}}}{{{n}}} ", c[i + 1..i + z].iter().collect::<String>()); i += z + 1 } else { o += &format!(" {n} ") } continue
        }
        if matches!(c[i], 'v' | '^') && before == Some(' ') && c.get(i + 1).is_none_or(|x| *x == ' ') { o += if c[i] == 'v' { "\\downarrow " } else { "\\uparrow " }; i += 1; continue }
        if c[i].is_ascii_digit() && before.is_some_and(|b| b.is_ascii_alphabetic() || b == ')' || b == ']') { o += "_{"; while i < c.len() && c[i].is_ascii_digit() { o.push(c[i]); i += 1 } o.push('}'); continue }
        if c[i] == '^' && c.get(i + 1) != Some(&'{') { o += "^{"; i += 1; while i < c.len() && (c[i].is_ascii_digit() || matches!(c[i], '+' | '-')) { o.push(c[i]); i += 1 } o.push('}'); continue }
        if matches!(c[i], '+' | '-') && before.is_some_and(|b| b.is_alphanumeric() || b == ')' || b == ']') && c.get(i + 1).is_none_or(|x| matches!(x, ' ' | ']' | '(')) { o += &format!("^{{{}}}", c[i]); i += 1; continue }
        o.push(c[i]); i += 1;
    }
    o + "}"
}
/// Six hexadecimal digits, or nothing.
fn colour(name: &str, model: Option<&str>, pre: &str) -> String {
    let made = |m: &str, v: &str| -> Option<String> { let n: Vec<f64> = v.split(',').filter_map(|x| x.trim().parse().ok()).collect(); Some(match m.trim() { "HTML" => v.trim().to_uppercase(), "RGB" if n.len() == 3 => format!("{:02X}{:02X}{:02X}", n[0] as u8, n[1] as u8, n[2] as u8), "rgb" if n.len() == 3 => format!("{:02X}{:02X}{:02X}", (n[0] * 255.0) as u8, (n[1] * 255.0) as u8, (n[2] * 255.0) as u8), "gray" if n.len() == 1 => format!("{0:02X}{0:02X}{0:02X}", (n[0] * 255.0) as u8), "cmyk" if n.len() == 4 => { let f = |c: f64| ((1.0 - c) * (1.0 - n[3]) * 255.0) as u8; format!("{:02X}{:02X}{:02X}", f(n[0]), f(n[1]), f(n[2])) } _ => return None }) };
    if let Some(m) = model { return made(m, name).unwrap_or_default() }
    let (base, share) = { let mut p = name.trim().split('!'); (p.next().unwrap_or("").trim(), p.next().and_then(|x| x.trim().parse::<f64>().ok()).unwrap_or(100.0)) }; let with = name.trim().split('!').nth(2).unwrap_or("white").trim();
    let known = |n: &str| -> Option<String> {
        let a = format!("\\definecolor{{{n}}}"); if let Some(i) = pre.find(&a) { let s = &pre[i + a.len()..]; let t = lex(s); let (_, v, _) = arguments(s, &t, 0, false, 2); if v.len() == 2 { return made(v[0], v[1]) } }
        let c = [("red", "FF0000"), ("blue", "0000FF"), ("green", "00A000"), ("black", "000000"), ("white", "FFFFFF"), ("gray", "808080"), ("darkgray", "404040"), ("lightgray", "BFBFBF"), ("orange", "FF8000"), ("purple", "BF0040"), ("violet", "800080"), ("brown", "BF8040"), ("teal", "008080"), ("cyan", "00AEEF"), ("magenta", "EC008C"), ("yellow", "D8B400"), ("olive", "808000"), ("pink", "FFBFBF"), ("lime", "BFFF00")]; c.iter().find(|c| c.0 == n).map(|c| c.1.to_string())
    };
    let Some(a) = known(base) else { return String::new() }; if share >= 100.0 { return if a == "000000" { String::new() } else { a } }
    let b = known(with).unwrap_or("FFFFFF".into()); let h = |s: &str, i: usize| s.get(i..i + 2).and_then(|x| u8::from_str_radix(x, 16).ok()).unwrap_or(0) as f64; let m = |i| (h(&a, i) * share / 100.0 + h(&b, i) * (1.0 - share / 100.0)) as u8; format!("{:02X}{:02X}{:02X}", m(0), m(2), m(4))
}
#[cfg(test)]
mod tests {
    use super::*;
    fn doc(b: &str) -> Doc { read(&format!("\\documentclass{{article}}\\usepackage{{kotex}}\n\\newcommand{{\\R}}{{\\mathbb{{R}}}}\\newcommand{{\\good}}[2][x]{{\\textbf{{#1:#2}}}}\n\\newtheorem{{thm}}{{정리}}\n\\begin{{document}}{b}\\end{{document}}"), "@article{kim, author={Kim, Ann and Lee, Bo}, title={A Title}, journal={J}, year=2020}", "2026-01-02") }
    #[test]
    fn numbers_and_references() {
        let d = doc("\\section{하나}\\label{s}\\subsection{안}\nSee \\ref{s}, \\eqref{e}, \\autoref{f}, \\cite[p. 3]{kim}.\n\\begin{equation}\\label{e} x\\in\\R \\end{equation}\n\\begin{figure}\\includegraphics[width=.5\\textwidth]{a.png}\\caption{그림글}\\label{f}\\end{figure}\n\\bibliography{x}");
        let words = d.blocks.iter().map(|b| match b { Block::Para { runs, .. } => plain(runs), _ => String::new() }).collect::<Vec<_>>().join("|"); assert!(words.contains("See 1, (1), 그림 1, [1, p. 3]."), "{words}");
        assert!(d.blocks.iter().any(|b| matches!(b, Block::Math { tex, number } if tex.contains("\\mathbb{R}") && number == "1")), "{:?}", d.blocks);
        assert!(d.blocks.iter().any(|b| matches!(b, Block::Caption { name, .. } if name == "그림 1")) && d.pictures() == ["a.png"]);
        assert!(d.blocks.iter().any(|b| matches!(b, Block::Sources(l) if plain(&l[0].1).contains("Ann Kim, Bo Lee. A Title. J, 2020."))), "{:?}", d.blocks.last());
    }
    #[test]
    fn own_commands_lists_and_tables() {
        let d = doc("\\good{a} \\good[b]{c}\n\\begin{enumerate}\\item 하나 \\begin{itemize}\\item 둘\\end{itemize}\\item[*] 셋\\end{enumerate}\n\\begin{tabular}{l|cr}\\toprule a & \\multicolumn{2}{c}{b \\& c}\\\\\\midrule \\multirow{2}{*}{d} & 1 & 2\\\\ & 3 & 4\\\\\\bottomrule\\end{tabular}\n\\begin{thm}[이름] 참 \\end{thm}\n\\tikz \\draw (0,0) -- (1,1); \\begin{tikzpicture}\\draw (0,0) circle (1);\\end{tikzpicture}");
        assert!(matches!(&d.blocks[0], Block::Para { runs, .. } if plain(runs) == "x:a b:c" && runs[0].look.bold), "{:?}", d.blocks[0]);
        assert!(matches!(&d.blocks[1], Block::List { number: "1", items } if items.len() == 2 && matches!(items[0].blocks[1], Block::List { number: "", .. }) && items[1].word.is_some()), "{:?}", d.blocks[1]);
        let Block::Table(t) = &d.blocks[2] else { panic!("{:?}", d.blocks[2]) }; assert_eq!((t.rows.len(), t.head, t.rows[0][1].across, t.rows[1][0].down), (3, 1, 2, 2)); assert!(t.rows[2][0].covered && t.rows[2].len() == 3 && plain(&t.rows[2][2].runs) == "4" && plain(&t.rows[0][1].runs) == "b & c", "{t:?}");
        assert!(matches!(&d.blocks[3], Block::Para { runs, .. } if plain(runs) == "정리 1 (이름). 참"), "{:?}", d.blocks[3]); assert_eq!(d.drawings.len(), 2, "{:?}", d.drawings);
    }
    #[test]
    fn sums_boxes_and_slides() {
        assert_eq!(calculate("(12)*(180000)+2^3-1"), Some(2160007.0)); assert_eq!(calculate("1+"), None); assert_eq!((amount(0.5), thousands(1234567.0)), ("0.5".into(), "1,234,567".into()));
        let d = read("\\documentclass{article}\\newtcolorbox{card}[2]{colback=#1!4, title={#2}}\\newcommand{\\total}{0}\\newcounter{n}\n\\ExplSyntaxOn\n\\cs_new:Npn \\x:n #1 { \\int_div_truncate:nn {#1} {1000} }\n\\NewExpandableDocumentCommand \\money { m } { \\x:n { \\fp_to_int:n {#1} } }\n\\ExplSyntaxOff\n\\newcommand{\\goods}[3]{#1 & \\money{(#2)*(#3)}\\xdef\\total{\\fpeval{\\total+(#2)*(#3)}} \\\\}\\begin{document}\\begin{tabular}{ll}\\goods{a}{2}{3000}\\goods{b}{1}{500}\\end{tabular}\n\n\\money{\\total} \\stepcounter{n}\\stepcounter{n}\\then\\thenn\\then{} \\arabic{n}\n\\begin{card}{red}{Name}x\\end{card}\\end{document}", "", "2026-01-02");
        let Block::Table(t) = &d.blocks[0] else { panic!("{:?}", d.blocks) }; assert_eq!((plain(&t.rows[0][1].runs), plain(&t.rows[1][1].runs)), ("6,000".into(), "500".into())); assert!(matches!(&d.blocks[1], Block::Para { runs, .. } if plain(runs).starts_with("6,500 2")), "{:?}", d.blocks[1]); assert!(matches!(&d.blocks[2], Block::Boxed { title, .. } if plain(title) == "Name"), "{:?}", d.blocks[2]);
        let d = read("\\documentclass{beamer}\\title{T}\\begin{document}\\begin{frame}\\titlepage\\end{frame}\\section{A}\\begin{frame}{A}\\begin{itemize}\\item<1-> one\\end{itemize}\\end{frame}\\begin{frame}{B}\\today\\end{frame}\\end{document}", "", "2026-01-02");
        assert!(matches!(&d.blocks[..], [Block::Title { .. }, Block::NewPage, Block::Head { level: 1, .. }, Block::List { items, .. }, Block::NewPage, Block::Head { level: 2, .. }, Block::Para { runs, .. }] if matches!(&items[0].blocks[0], Block::Para { runs, .. } if plain(runs) == "one") && plain(runs) == "January 2, 2026"), "{:?}", d.blocks);
    }
    #[test]
    fn quantities_and_chemistry_in_formulas() {
        for (t, w) in [("\\SI{3e8}{\\metre\\per\\second}", "3 \\times 10^{8}\\,\\mathrm{m/s}"), ("\\ce{SO4^2-}", "\\mathrm{SO_{4}^{2-}}"), ("\\frac{[\\ce{H+}]}{2}", "\\frac{[\\mathrm{H^{+}}]}{2}"), ("\\si{\\metre\\squared}", "\\mathrm{m^{2}}"), ("\\ce{Ag+(aq) ->[\\text{hot}] AgCl v}", "\\mathrm{Ag^{+}(aq)  \\overset{\\text{hot}}{\\rightarrow}  AgCl \\downarrow }")] { let q = quantities(t); assert_eq!(q, w); assert!(crate::math::mathml(&q, true).is_ok(), "{q}") }
    }
    #[test]
    fn papers_for_journals() {
        let words = |b: &Block| match b { Block::Title { title, author, date } => format!("{} | {} | {}", plain(title), plain(author), plain(date)), Block::Para { runs, .. } => plain(runs), _ => String::new() };
        let d = read("\\documentclass[sigconf]{acmart}\\begin{document}\\title{T}\\author{A}\\email{a@b.c}\\affiliation{\\institution{X}\\city{Y}}\\author{B}\\begin{abstract}s\\end{abstract}\\keywords{k, l}\\maketitle\\section{S}\\end{document}", "", "2026-01-02");
        let t = words(&d.blocks[0]); assert!(t.starts_with("T | A, B") && t.contains("X, Y") && t.contains("a@b.c") && t.ends_with("| "), "{t}"); assert!(d.blocks.iter().any(|b| words(b) == "Keywords: k, l"), "{:?}", d.blocks);
        let d = read("\\documentclass{elsarticle}\\begin{document}\\begin{frontmatter}\\title{T}\\author[u]{A\\corref{c}}\\cortext[c]{Cor}\\affiliation[u]{organization={X, Z}, city={Y}}\\begin{abstract}s\\end{abstract}\\begin{keyword}k \\sep l\\end{keyword}\\end{frontmatter}\\end{document}", "", "2026-01-02");
        let t = words(&d.blocks[0]); assert!(t.starts_with("T | A") && t.contains("X, Z, Y") && !t.contains("organization"), "{t}"); assert!(d.blocks.iter().any(|b| words(b) == "Keywords: k, l"));
        let d = read("\\documentclass{article}\\begin{document}\\begin{figure}\\caption{A\\\\ Fig. \\thefigure. B}\\end{figure}\\end{document}", "", "2026-01-02"); assert!(d.blocks.iter().any(|b| matches!(b, Block::Caption { runs, .. } if plain(runs).contains("Fig. 1. B"))), "{:?}", d.blocks);
    }
    #[test]
    fn odd_sources_end() {
        for s in ["\\newcommand{\\a}{\\a}\\a", "\\begin{itemize}\\item", "\\begin{tabular}{l} a & ", "{\\bf x", "\\frac", "$x", "\\begin{align} a &= b \\\\", "\\footnote{\\footnote{x}}", "\\'e \\\"{u} \\c{c} \\ce{H2SO4^2-} \\SI{3e8}{\\metre\\per\\second}", "\\multicolumn", "\\item", "\\end{x}", "\\newcommand", "\\def", "\\begin{", "\\verb", "\\href{a}"] { let _ = doc(s); }
        let d = doc("\\'e \\\"{u} \\ce{H2O} \\SI{3e8}{\\metre\\per\\second}"); assert!(matches!(&d.blocks[0], Block::Para { runs, .. } if plain(runs).replace('\u{a0}', " ") == "é ü H2O 3×108 m/s"), "{:?}", d.blocks);
    }
}
