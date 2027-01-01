//! A document as HTML and as Markdown, in one file each: the pictures are inside. (`docx` writes the Word document.)
use crate::doc::{each, plain, Block, Cell, Doc, Look, Picture, Run, Side, Table, What};
use crate::math::mathml;
use crate::pdf::Pdf;
use crate::util::esc;
use std::collections::{HashMap, HashSet};

/// A picture as every reader can show it.
#[derive(Clone, Debug)]
pub struct Img { pub data: Vec<u8>, /** "png" or "jpeg". */ pub kind: &'static str, /** Its own size in centimetres. */ pub wide: f64, pub high: f64 }
#[derive(Default)]
pub struct Pictures { pub files: HashMap<String, Img>, /** Those drawn in LaTeX itself, in the order of `Doc::drawings`. */ pub drawn: Vec<Option<Img>> }
const DRAWN_DPI: f32 = 220.0;
impl Img {
    /// PNG, JPEG, or the first page of a PDF file.
    pub fn read(d: &[u8]) -> Option<Img> {
        let cm = |px: u32| px as f64 / 72.0 * 2.54;
        if d.starts_with(b"\x89PNG") && d.len() > 24 { let n = |i: usize| u32::from_be_bytes([d[i], d[i + 1], d[i + 2], d[i + 3]]); return Some(Img { wide: cm(n(16)), high: cm(n(20)), data: d.to_vec(), kind: "png" }) }
        if d.starts_with(b"\xff\xd8") {
            let mut i = 2;
            while i + 9 < d.len() { if d[i] != 0xff { i += 1; continue } let m = d[i + 1]; if matches!(m, 0xc0..=0xcf) && !matches!(m, 0xc4 | 0xc8 | 0xcc) { let n = |i: usize| u16::from_be_bytes([d[i], d[i + 1]]) as u32; return Some(Img { high: cm(n(i + 5)), wide: cm(n(i + 7)), data: d.to_vec(), kind: "jpeg" }) } if m == 0xff || matches!(m, 0xd0..=0xd9 | 1) { i += if m == 0xff { 1 } else { 2 }; continue } i += 2 + u16::from_be_bytes([d[i + 2], d[i + 3]]) as usize }
            return None;
        }
        let i = d.windows(5).take(1024).position(|w| w == b"%PDF-")?; Img::page(&Pdf::open(d[i..].to_vec()).ok()?, 0)
    }
    pub fn page(pdf: &Pdf, page: usize) -> Option<Img> { let (w, h) = *pdf.sizes().get(page)?; Some(Img { data: pdf.png(page, DRAWN_DPI / 72.0)?, kind: "png", wide: w as f64 / 72.0 * 2.54, high: h as f64 / 72.0 * 2.54 }) }
    /// The size it takes in a text of that width and height.
    pub fn placed(&self, p: &Picture, text: (f64, f64)) -> (f64, f64) {
        let r = self.high / self.wide.max(0.01); let k = p.scale.unwrap_or(1.0); let wide = p.part.map(|x| x * text.0).or(p.wide);
        let mut w = match (wide, p.high) { (Some(w), Some(h)) => w.min(h / r), (Some(w), None) => w, (None, Some(h)) => h / r, _ => self.wide * k };
        w = w.min(text.0).min(text.1 / r).max(0.1); (w, w * r)
    }
    pub fn url(&self) -> String { format!("data:image/{};base64,{}", self.kind, base64(&self.data)) }
}
pub fn base64(d: &[u8]) -> String {
    const L: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut o = String::with_capacity(d.len() / 3 * 4 + 4);
    for c in d.chunks(3) { let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32; for i in 0..4 { o.push(if i <= c.len() { L[(n >> (18 - 6 * i)) as usize & 63] as char } else { '=' }) } }
    o
}
/// The drawings as one document of their own, each on a page of its size; "" when there are none.
pub fn drawings(d: &Doc) -> String {
    if d.drawings.is_empty() { return String::new() }
    let mut s = d.pre.clone(); s += "\n\\newsavebox\\exportbox\n\\begin{document}\n\\makeatletter\\nonstopmode\n";
    for x in &d.drawings { s += &format!("\\sbox\\exportbox{{\\normalcolor\\ignorespaces {}\\unskip}}%\n\\pdfpagewidth=\\dimexpr\\wd\\exportbox+8bp\\relax\\pdfpageheight=\\dimexpr\\ht\\exportbox+\\dp\\exportbox+8bp\\relax\n\\hoffset=-1in\\voffset=-1in\n\\shipout\\vbox{{\\vskip4bp\\hbox{{\\hskip4bp\\box\\exportbox}}}}%\n", x.trim()) }
    s + "\\end{document}\n"
}

// ───────────────────────── formulas as a tree
#[derive(Clone, Debug, Default)]
pub struct Node { pub name: String, pub attrs: String, pub kids: Vec<Node>, pub text: String }
impl Node {
    pub fn attr(&self, k: &str) -> Option<&str> { let a = self.attrs.find(&format!("{k}=\""))? + k.len() + 2; let z = self.attrs[a..].find('"')?; Some(&self.attrs[a..a + z]) }
    pub fn words(&self) -> String { if self.kids.is_empty() { self.text.clone() } else { self.kids.iter().map(Node::words).collect() } }
}
/// The MathML that `mathml` writes, as a tree; a text stands in `text` of its element.
pub fn tree(s: &str) -> Node {
    let mut stack = vec![Node::default()]; let mut i = 0;
    while i < s.len() {
        let rest = &s[i..];
        let tag = rest.starts_with('<') && rest[1..].starts_with(|c: char| c.is_ascii_alphabetic() || c == '/');
        if !tag { let z = rest.char_indices().skip(1).find(|c| c.1 == '<').map_or(rest.len(), |c| c.0); let t = signs(&rest[..z]); if let Some(n) = stack.last_mut() { n.text += &t } i += z; continue }
        let z = rest.find('>').map_or(rest.len(), |z| z + 1); let t = rest[1..z].trim_end_matches('>'); i += z;
        if t.starts_with('/') { if stack.len() > 1 { let n = stack.pop().expect("open"); stack.last_mut().expect("root").kids.push(n) } continue }
        let shut = t.ends_with('/'); let t = t.trim_end_matches('/'); let (name, attrs) = t.split_once(char::is_whitespace).unwrap_or((t, "")); let n = Node { name: name.into(), attrs: attrs.into(), ..Node::default() };
        if shut { stack.last_mut().expect("root").kids.push(n) } else { stack.push(n) }
    }
    while stack.len() > 1 { let n = stack.pop().expect("open"); stack.last_mut().expect("root").kids.push(n) }
    stack.pop().unwrap_or_default()
}
fn signs(s: &str) -> String {
    if !s.contains('&') { return s.into() }
    let mut o = String::new(); let mut r = s;
    while let Some(i) = r.find('&') {
        o += &r[..i]; let x = &r[i..]; let Some(z) = x.find(';').filter(|z| *z < 12) else { o.push('&'); r = &x[1..]; continue }; let n = &x[1..z];
        let c = match n { "lt" => Some('<'), "gt" => Some('>'), "amp" => Some('&'), "quot" => Some('"'), "nbsp" => Some('\u{a0}'), n if n.starts_with("#x") => u32::from_str_radix(&n[2..], 16).ok().and_then(char::from_u32), n => n.strip_prefix('#').and_then(|n| n.parse().ok()).and_then(char::from_u32) };
        match c { Some(c) => o.push(c), None => o += &x[..=z] } r = &x[z + 1..];
    }
    o + r
}
/// A short formula in plain letters: x_i², a ≤ b.
pub fn math_words(tex: &str) -> String {
    fn go(n: &Node) -> String {
        let k = |i: usize| n.kids.get(i).map_or(String::new(), go); let group = |s: String| if s.chars().count() > 1 { format!("({s})") } else { s };
        match n.name.as_str() { "msub" | "munder" => format!("{}_{}", k(0), group(k(1))), "msup" | "mover" => format!("{}^{}", k(0), group(k(1))), "msubsup" | "munderover" => format!("{}_{}^{}", k(0), group(k(1)), group(k(2))), "mfrac" => format!("{}/{}", group(k(0)), group(k(1))), "msqrt" => format!("√{}", group(n.kids.iter().map(go).collect())), "mspace" => " ".into(), _ if n.kids.is_empty() => n.text.clone(), _ => n.kids.iter().map(go).collect() }
    }
    match mathml(tex, false) { Ok(m) => go(&tree(&m)).replace('\u{2061}', " ").split_whitespace().collect::<Vec<_>>().join(" "), Err(_) => tex.into() }
}

// ───────────────────────── what both need
/// The places something points at.
fn wanted(d: &Doc) -> HashSet<String> { let mut l = HashSet::new(); each(&d.blocks, &mut |r| match &r.what { What::Ref { key, .. } => { l.insert(key.clone()); } What::Cite { keys, .. } => l.extend(keys.iter().map(|k| format!("cite.{k}"))), What::Link { to, .. } => if let Some(k) = to.strip_prefix('#') { l.insert(k.into()); }, _ => {} }); l }
pub fn id(k: &str) -> String { k.chars().map(|c| if c.is_alphanumeric() || matches!(c, '-' | '_' | '.') { c } else { '-' }).collect() }
fn heads(d: &Doc) -> Vec<(usize, String, String)> { d.blocks.iter().filter_map(|b| match b { Block::Head { level, number, runs, id } if d.class != "beamer" || *level == 1 => Some((*level, format!("{}{}{}", number, if number.is_empty() { "" } else { " " }, plain(runs)), id.clone())), _ => None }).collect() }
/// A formula with its number inside, for those who write TeX.
fn numbered(tex: &str, number: &str) -> String { if number.is_empty() { tex.into() } else { format!("{tex} \\tag{{{number}}}") } }

// ───────────────────────── HTML
struct Html<'a> { d: &'a Doc, p: &'a Pictures, wanted: HashSet<String>, feet: Vec<String>, o: String }
const CSS: &str = "body{max-width:46rem;margin:0 auto;padding:2.5rem 1.4rem 4rem;color:#1b1b1b;background:#fff;font:1.02rem/1.72 'Noto Serif KR','Nanum Myeongjo','Batang',Cambria,Georgia,serif;overflow-wrap:break-word}\nh1,h2,h3,h4,h5,h6{line-height:1.3;margin:1.9em 0 .6em}h1{font-size:1.7rem}h2{font-size:1.35rem}h3{font-size:1.15rem}h4,h5,h6{font-size:1.02rem}\n.title{text-align:center;margin:0 0 2.4rem}.title h1{font-size:2rem;margin:0 0 .5em}.title p{margin:.2em 0;color:#444}\np{margin:.7em 0;text-align:justify}.left{text-align:left}.center{text-align:center}.right{text-align:right}\na{color:#0b5cad;text-decoration:none}a:hover{text-decoration:underline}\ntable{border-collapse:collapse;margin:1em auto;max-width:100%;border-top:1.5px solid #333;border-bottom:1.5px solid #333}td,th{padding:.32em .75em;vertical-align:top;font-weight:inherit}thead{border-bottom:1px solid #333}table.lines td,table.lines th{border:1px solid #777}\nimg{max-width:100%;height:auto;vertical-align:middle}.caption{text-align:center;font-size:.94em;color:#333}\npre{padding:.8em 1em;overflow:auto;background:#f5f6f8;border:1px solid #dfe3e8;border-radius:6px;font:.88em/1.5 Consolas,'D2Coding',monospace}code,.mono{font-family:Consolas,'D2Coding',monospace;font-size:.93em}\nblockquote{margin:1em 2em;color:#333}.box{margin:1em 0;border:1px solid #9db4d0;border-radius:6px;overflow:hidden}.box>.name{padding:.4em .9em;background:#e6eef8}.box>.in{padding:.1em .9em}\n.formula{display:flex;align-items:center;margin:1em 0;overflow-x:auto;overflow-y:hidden}.formula>.f{flex:1;text-align:center}.formula math{font-size:1.1em}\n.sources{display:grid;grid-template-columns:max-content 1fr;gap:.35em .7em}.sources>*{margin:0}.contents ul{list-style:none;padding-left:0}.contents li{margin:.15em 0}.feet{margin-top:3em;padding-top:.6em;border-top:1px solid #bbb;font-size:.9em}hr{border:0;border-top:1px solid #999;margin:1.6em 0}hr.page{border-top:1px dashed #ccc}\n.caps{font-variant:small-caps}.sans{font-family:'Noto Sans KR','Malgun Gothic',Arial,sans-serif}@media print{body{max-width:none;padding:0}}";
pub fn html(d: &Doc, p: &Pictures, name: &str) -> String {
    let mut h = Html { d, p, wanted: wanted(d), feet: vec![], o: String::new() }; h.blocks(&d.blocks);
    if !h.feet.is_empty() { h.o += "<section class=\"feet\"><ol>\n"; for (i, f) in std::mem::take(&mut h.feet).iter().enumerate() { h.o += &format!("<li id=\"foot-{0}\">{f} <a href=\"#back-{0}\">↩</a></li>\n", i + 1) } h.o += "</ol></section>\n" }
    let title = if d.title.trim().is_empty() { name } else { d.title.trim() };
    format!("<!DOCTYPE html>\n<html lang=\"{}\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n{}<title>{}</title>\n<style>\n{CSS}\n</style>\n</head>\n<body>\n{}</body>\n</html>\n", if d.korean { "ko" } else { "en" }, if d.author.is_empty() { String::new() } else { format!("<meta name=\"author\" content=\"{}\">\n", esc(&d.author)) }, esc(title), h.o)
}
fn side(s: Side) -> &'static str { match s { Side::None => "", Side::Left => " class=\"left\"", Side::Centre => " class=\"center\"", Side::Right => " class=\"right\"" } }
impl Html<'_> {
    fn blocks(&mut self, l: &[Block]) { for b in l { self.block(b) } }
    fn block(&mut self, b: &Block) {
        match b {
            Block::Head { level, number, runs, id: i } => { let n = (level + 1).min(6); let r = self.runs(runs); self.o += &format!("<h{n} id=\"{}\">{}{r}</h{n}>\n", id(i), if number.is_empty() { String::new() } else { format!("{} ", esc(number)) }) }
            Block::Title { title, author, date } => { let (t, a, d) = (self.runs(title), self.runs(author), self.runs(date)); self.o += &format!("<header class=\"title\"><h1>{t}</h1>"); for x in [a, d] { if !x.trim().is_empty() { self.o += &format!("<p class=\"center\">{x}</p>") } } self.o += "</header>\n" }
            Block::Para { runs, side: s } => { let r = self.runs(runs); self.o += &if runs.iter().all(|r| matches!(r.what, What::Mark(_))) { r + "\n" } else { format!("<p{}>{r}</p>\n", side(*s)) } }
            Block::List { number, items } => {
                if number.is_empty() && items.iter().any(|i| i.word.is_some()) { self.o += "<dl>\n"; for i in items { let w = i.word.as_ref().map(|w| self.runs(w)).unwrap_or_default(); self.o += &format!("<dt><strong>{w}</strong></dt><dd>"); self.item(&i.blocks); self.o += "</dd>\n" } self.o += "</dl>\n"; return }
                self.o += &if number.is_empty() { "<ul>\n".to_string() } else { format!("<ol type=\"{number}\">\n") };
                for i in items { self.o += "<li>"; if let Some(w) = &i.word { let w = self.runs(w); self.o += &format!("{w} ") } self.item(&i.blocks); self.o += "</li>\n" } self.o += if number.is_empty() { "</ul>\n" } else { "</ol>\n" }
            }
            Block::Table(t) => self.table(t),
            Block::Caption { name, runs } => { let r = self.runs(runs); self.o += &format!("<p class=\"caption\"><strong>{}</strong>{}{r}</p>\n", esc(name), if name.is_empty() || r.is_empty() { "" } else { ". " }) }
            Block::Math { tex, number } => { let f = formula(tex, true); self.o += &format!("<div class=\"formula\"><span class=\"f\">{f}</span>{}</div>\n", if number.is_empty() { String::new() } else { format!("<span>({})</span>", esc(number)) }) }
            Block::Code(c) => self.o += &format!("<pre>{}</pre>\n", esc(c)),
            Block::Quote(b) => { self.o += "<blockquote>\n"; self.blocks(b); self.o += "</blockquote>\n" }
            Block::Boxed { title, blocks } => { let t = self.runs(title); self.o += "<div class=\"box\">"; if !t.trim().is_empty() { self.o += &format!("<div class=\"name\">{t}</div>") } self.o += "<div class=\"in\">\n"; self.blocks(blocks); self.o += "</div></div>\n" }
            Block::Sources(l) => { self.o += "<div class=\"sources\">\n"; for (n, r) in l { let r = self.runs(r); self.o += &format!("<span>[{}]</span><p>{r}</p>\n", esc(n)) } self.o += "</div>\n" }
            Block::Contents => { self.o += "<nav class=\"contents\"><ul>\n"; for (l, w, i) in heads(self.d) { self.o += &format!("<li style=\"margin-left:{}em\"><a href=\"#{}\">{}</a></li>\n", l.saturating_sub(1) as f64 * 1.4, id(&i), esc(&w)) } self.o += "</ul></nav>\n" }
            Block::Rule => self.o += "<hr>\n", Block::NewPage => self.o += "<hr class=\"page\">\n",
        }
    }
    /// An item of a list with one paragraph needs no <p>.
    fn item(&mut self, b: &[Block]) { match b.split_first() { Some((Block::Para { runs, .. }, rest)) => { let r = self.runs(runs); self.o += &r; if !rest.is_empty() { self.o.push('\n'); self.blocks(rest) } } _ => self.blocks(b) } }
    fn table(&mut self, t: &Table) {
        self.o += if t.lines { "<table class=\"lines\">\n" } else { "<table>\n" };
        for (i, r) in t.rows.iter().enumerate() {
            if i == 0 && t.head > 0 { self.o += "<thead>\n" } self.o += "<tr>"; let tag = if i < t.head { "th" } else { "td" };
            for c in r.iter().filter(|c| !c.covered) { let x = self.runs(&c.runs); let mut a = side(c.side).to_string(); if !c.fill.is_empty() { a += &format!(" style=\"background:#{}\"", c.fill) } if c.across > 1 { a += &format!(" colspan=\"{}\"", c.across) } if c.down > 1 { a += &format!(" rowspan=\"{}\"", c.down.min(t.rows.len() - i)) } self.o += &format!("<{tag}{a}>{x}</{tag}>") }
            self.o += "</tr>\n"; if i + 1 == t.head { self.o += "</thead>\n" }
        }
        self.o += "</table>\n"
    }
    fn runs(&mut self, l: &[Run]) -> String { l.iter().map(|r| self.run(r)).collect() }
    fn run(&mut self, r: &Run) -> String {
        let s = match &r.what {
            What::Words(w) => esc(w), What::Math(t) => return formula(t, false), What::Break => return "<br>\n".into(), What::Tab => return " &emsp; ".into(),
            What::Mark(m) => return if self.wanted.contains(m) { format!("<a id=\"{}\"></a>", id(m)) } else { String::new() },
            What::Ref { key, words, .. } => format!("<a href=\"#{}\">{}</a>", id(key), esc(words)), What::Cite { keys, words, .. } => format!("<a href=\"#cite.{}\">{}</a>", id(keys.first().map_or("", |k| k)), esc(words)),
            What::Link { to, runs } => { let r = self.runs(runs); let to = match to.strip_prefix('#') { Some(k) => format!("#{}", id(k)), None if safe(to) => esc(to), _ => return r }; format!("<a href=\"{to}\">{r}</a>") }
            What::Foot(l) => { let x = self.runs(l); self.feet.push(x); let n = self.feet.len(); return format!("<sup id=\"back-{n}\"><a href=\"#foot-{n}\">{n}</a></sup>") }
            What::Picture(p) => return match self.p.files.get(&p.name) { Some(i) => format!("<img src=\"{}\" alt=\"{}\" style=\"width:{}\">", i.url(), esc(&p.name), match p.part { Some(x) => format!("{:.0}%", (x * 100.0).min(100.0)), None => format!("{:.2}cm", i.placed(p, (self.d.paper.0 - self.d.margins[0] - self.d.margins[1], 60.0)).0) }), None => format!("<code>{}</code>", esc(&p.name)) },
            What::Drawing(n) => return match self.p.drawn.get(*n) { Some(Some(i)) => format!("<img src=\"{}\" alt=\"\" style=\"width:{:.2}cm\">", i.url(), i.wide), _ => format!("<pre>{}</pre>", esc(self.d.drawings.get(*n).map_or("", |s| s))) },
        };
        let k = &r.look; let mut s = s; let mut css = String::new(); let mut cls = vec![];
        if !k.color.is_empty() { css += &format!("color:#{};", esc(&k.color)) } if k.size > 0 { css += &format!("font-size:{}%;", k.size) } if k.mono { cls.push("mono") } if k.caps { cls.push("caps") } if k.sans { cls.push("sans") }
        if !css.is_empty() || !cls.is_empty() { s = format!("<span{}{}>{s}</span>", if cls.is_empty() { String::new() } else { format!(" class=\"{}\"", cls.join(" ")) }, if css.is_empty() { String::new() } else { format!(" style=\"{css}\"") }) }
        for (on, t) in [(k.bold, "strong"), (k.italic, "em"), (k.under, "u"), (k.strike, "s"), (k.shift > 0, "sup"), (k.shift < 0, "sub")] { if on { s = format!("<{t}>{s}</{t}>") } } s
    }
}
/// Only addresses that open a page or a letter are links.
pub fn safe(to: &str) -> bool { let l = to.trim().to_lowercase(); ["http://", "https://", "mailto:", "ftp://"].iter().any(|p| l.starts_with(p)) || !l.contains(':') }
fn formula(tex: &str, block: bool) -> String { mathml(tex, block).unwrap_or_else(|_| format!("<code>{}</code>", esc(tex))) }

// ───────────────────────── Markdown
struct Md<'a> { d: &'a Doc, p: &'a Pictures, wanted: HashSet<String>, feet: Vec<String>, used: Vec<(String, String)>, contents: bool }
pub fn markdown(d: &Doc, p: &Pictures) -> String {
    let contents = d.blocks.iter().any(|b| matches!(b, Block::Contents)); let mut m = Md { d, p, wanted: wanted(d), feet: vec![], used: vec![], contents };
    let mut o = m.blocks(&d.blocks); for (i, f) in m.feet.iter().enumerate() { o += &format!("[^{}]: {f}\n", i + 1) } if !m.feet.is_empty() { o.push('\n') }
    for (n, u) in &m.used { o += &format!("[{n}]: {u}\n") }
    let mut out = String::new(); let mut empty = 1; let mut code = false; for l in o.lines() { if l.trim_start().starts_with("```") { code = !code } if l.trim().is_empty() && !code { empty += 1; if empty == 1 { out.push('\n') } } else { empty = 0; out += if code { l } else { l.strip_suffix("  ").map_or(l.trim_end(), |_| l) }; out.push('\n') } } out.trim().to_string() + "\n"
}
fn md_safe(s: &str) -> String { let mut o = String::new(); for c in s.chars() { if matches!(c, '\\' | '`' | '*' | '_' | '[' | ']' | '<' | '|' | '$' | '#') { o.push('\\') } o.push(c) } o }
fn indent(s: &str, by: &str) -> String { s.lines().enumerate().map(|(i, l)| if i == 0 || l.is_empty() { format!("{l}\n") } else { format!("{by}{l}\n") }).collect() }
impl Md<'_> {
    fn blocks(&mut self, l: &[Block]) -> String { l.iter().map(|b| self.block(b)).collect::<Vec<_>>().join("\n") }
    fn block(&mut self, b: &Block) -> String {
        match b {
            Block::Head { level, number, runs, id: i } => { let r = self.runs(runs); format!("{}{} {}{r}\n", if self.contents { format!("<a id=\"{}\"></a>\n\n", id(i)) } else { String::new() }, "#".repeat((level + 1).min(6)), if number.is_empty() { String::new() } else { format!("{number} ") }) }
            Block::Title { title, author, date } => { let mut o = format!("# {}\n", self.runs(title).replace("  \n", " ")); for x in [author, date] { let x = self.runs(x); if !x.trim().is_empty() { o += &format!("\n{x}\n") } } o }
            Block::Para { runs, .. } => { let mut r = self.runs(runs); if r.starts_with(['+', '-', '>']) { r.insert(0, '\\') } else if let Some(n) = r.find(['.', ')']).filter(|n| *n > 0 && r[..*n].bytes().all(|b| b.is_ascii_digit())) { r.insert(n, '\\') } r + "\n" }
            Block::List { number, items } => {
                let mut o = String::new();
                for (i, x) in items.iter().enumerate() { let mark = if number.is_empty() { "- ".to_string() } else { format!("{}. ", i + 1) }; let w = x.word.as_ref().map(|w| { let bold: Vec<Run> = w.iter().map(|r| Run { look: Look { bold: number.is_empty() || r.look.bold, ..r.look.clone() }, what: r.what.clone() }).collect(); self.runs(&bold) + " " }).unwrap_or_default(); let b = self.blocks(&x.blocks); o += &format!("{mark}{}", indent(format!("{w}{b}").trim_end(), &" ".repeat(mark.len()))) } o
            }
            Block::Table(t) => self.table(t),
            Block::Caption { name, runs } => { let r = self.runs(runs); format!("**{}**{}{r}\n", md_safe(name), if name.is_empty() || r.is_empty() { "" } else { ". " }) }
            Block::Math { tex, number } => format!("$$\n{}\n$$\n", numbered(&tex.lines().filter(|l| !l.trim().is_empty()).collect::<Vec<_>>().join("\n"), number)),
            Block::Code(c) => { let f = if c.contains("```") { "````" } else { "```" }; format!("{f}\n{c}\n{f}\n") }
            Block::Quote(b) => self.quoted(b, ""),
            Block::Boxed { title, blocks } => { let t = self.runs(title); let t = if t.trim().is_empty() || t.starts_with("**") { t } else { format!("**{t}**") }; self.quoted(blocks, &t) }
            Block::Sources(l) => l.iter().map(|(n, r)| { let r = self.runs(r); format!("\\[{}\\] {r}\n\n", md_safe(n)) }).collect(),
            Block::Contents => heads(self.d).iter().map(|(l, w, i)| format!("{}- [{}](#{})\n", "  ".repeat(l.saturating_sub(1)), md_safe(w), id(i))).collect(),
            Block::Rule => "---\n".into(), Block::NewPage => String::new(),
        }
    }
    fn quoted(&mut self, b: &[Block], title: &str) -> String { let b = self.blocks(b); let b = if title.is_empty() { b } else { format!("{title}\n\n{b}") }; b.trim_end().lines().map(|l| format!("> {l}").trim_end().to_string() + "\n").collect() }
    fn table(&mut self, t: &Table) -> String {
        // Cells that are joined, or hold more than a line, cannot be written with bars.
        let wide = t.rows.iter().map(|r| r.iter().map(|c| c.across.max(1)).sum::<usize>()).max().unwrap_or(1);
        let cell = |m: &mut Self, c: &Cell| m.runs(&c.runs).replace("  \n", "<br>").replace('\n', " ").trim().to_string(); let mut o = String::new();
        for (i, r) in t.rows.iter().enumerate() {
            let mut l = vec![]; for c in r { l.push(cell(self, c)); for _ in 1..c.across.max(1) { l.push(String::new()) } } l.resize(wide, String::new());
            o += &format!("| {} |\n", l.join(" | "));
            if i == 0 { let mut s: Vec<&str> = t.rows.iter().find(|r| r.len() == wide).map(|r| r.iter().map(|c| match c.side { Side::Centre => ":---:", Side::Right => "---:", _ => "---" }).collect()).unwrap_or_default(); s.resize(wide, "---"); o += &format!("| {} |\n", s.join(" | ")) }
        } o
    }
    fn runs(&mut self, l: &[Run]) -> String { l.iter().map(|r| self.run(r)).collect() }
    fn shown(&mut self, i: &Img, alt: &str) -> String { let u = i.url(); let n = match self.used.iter().find(|x| x.1 == u) { Some(x) => x.0.clone(), None => { let n = format!("picture-{}", self.used.len() + 1); self.used.push((n.clone(), u)); n } }; format!("![{}][{n}]", md_safe(alt)) }
    fn run(&mut self, r: &Run) -> String {
        let k = &r.look; let p = self.p;
        let s = match &r.what {
            What::Words(w) if k.mono && !w.contains('`') => { let t = w.trim(); if t.is_empty() { return w.clone() } return format!("{}`{t}`{}", if w.starts_with(' ') { " " } else { "" }, if w.ends_with(' ') { " " } else { "" }) }
            What::Words(w) => md_safe(w), What::Math(t) => return format!("${}$", t.trim().replace('\n', " ")), What::Break => return "  \n".into(), What::Tab => return "\u{2003}".into(),
            What::Mark(m) => return if self.wanted.contains(m) { format!("<a id=\"{}\"></a>", id(m)) } else { String::new() },
            What::Ref { key, words, .. } => format!("[{}](#{})", md_safe(words), id(key)), What::Cite { keys, words, .. } => format!("[{}](#cite.{})", md_safe(words), id(keys.first().map_or("", |k| k))),
            What::Link { to, runs } => { let r = self.runs(runs); match to.strip_prefix('#') { Some(k) => format!("[{r}](#{})", id(k)), None if safe(to) => if to == &plain(runs) { format!("<{to}>") } else { format!("[{r}](<{to}>)") }, _ => r } }
            What::Foot(l) => { let x = self.runs(l).replace("  \n", " "); self.feet.push(x); return format!("[^{}]", self.feet.len()) }
            What::Picture(q) => return match p.files.get(&q.name) { Some(i) => self.shown(i, &q.name), None => format!("![{0}](<{0}>)", q.name) },
            What::Drawing(n) => return match p.drawn.get(*n) { Some(Some(i)) => self.shown(i, ""), _ => format!("\n\n```latex\n{}\n```\n\n", self.d.drawings.get(*n).map_or("", |s| s).trim()) },
        };
        // The signs must touch the words.
        let t = s.trim(); if t.is_empty() { return s } let (a, z) = (&s[..s.len() - s.trim_start().len()], &s[s.trim_end().len()..]);
        let mut x = t.to_string(); for (on, b, e) in [(k.italic, "*", "*"), (k.bold, "**", "**"), (k.strike, "~~", "~~"), (k.under, "<u>", "</u>"), (k.shift > 0, "<sup>", "</sup>"), (k.shift < 0, "<sub>", "</sub>")] { if on { x = format!("{b}{x}{e}") } } format!("{a}{x}{z}")
    }
}
#[cfg(test)]
pub mod tests {
    use super::*;
    pub const TEXT: &str = "\\documentclass[a4paper,11pt]{article}\n\\usepackage{amsmath,kotex}\\title{실험 보고서}\\author{홍길동}\\date{2026}\n\\begin{document}\\maketitle\\tableofcontents\n\\section{처음}\\label{sec:a} 글 \\textbf{굵게} \\emph{기울임} \\texttt{a\\_b} 50\\% \\footnote{주석 $x$} $E=mc^2$ \\cite{kim} \\eqref{eq:a} \\ref{tab:t} \\href{https://example.com}{곳}\n\\begin{equation}\\label{eq:a}\\int_0^1 \\frac{x^2}{\\sqrt{y}}\\,dx = \\sum_{i=1}^{n} a_i\\end{equation}\n\\begin{itemize}\\item 하나 \\begin{enumerate}\\item 가 \\item 나 \\end{enumerate}\\item 둘\\end{itemize}\n\\begin{table}\\caption{값}\\label{tab:t}\\begin{tabular}{lr}\\toprule a & b \\\\ \\midrule 1 & 2 \\\\ \\multicolumn{2}{c}{x < y} \\\\ \\bottomrule\\end{tabular}\\end{table}\n\\begin{verbatim}\nx = 1 < 2\n\\end{verbatim}\n\\includegraphics[width=.5\\textwidth]{fig/a}\n\\begin{tikzpicture}\\draw (0,0) -- (1,1);\\end{tikzpicture}\n\\bibliography{refs}\\end{document}";
    pub const BIB: &str = "@article{kim, author={Kim, Ann}, title={A Title}, journal={J}, year=2020}";
    pub fn dot() -> Img { Img::read(&crate::pdf::png(2, 1, &[255, 0, 0, 255, 0, 0, 255, 255])).expect("a picture") }
    pub fn pictures() -> Pictures { Pictures { files: [("fig/a".to_string(), dot())].into(), drawn: vec![Some(dot())] } }
    #[test]
    fn a_document_as_html() {
        let d = crate::doc::read(TEXT, BIB, "2026-01-02"); let h = html(&d, &pictures(), "x");
        for w in ["<html lang=\"ko\">", "<title>실험 보고서</title>", "<strong>굵게</strong>", "<em>기울임</em>", "<span class=\"mono\">a_b</span>", "50%", "<mfrac", "href=\"#eq-a\"", "id=\"eq-a\"", "<a href=\"https://example.com\">곳</a>", "colspan=\"2\"", "x &lt; y", "x = 1 &lt; 2", "data:image/png;base64,", "width:50%", "id=\"foot-1\"", "href=\"#cite.kim\"", "id=\"cite.kim\"", "<thead>"] { assert!(h.contains(w), "{w}\n{}", &h[h.find("<body").unwrap_or(0)..]) }
        assert_eq!(d.pictures(), ["fig/a"]); let l = drawings(&d); assert!(l.contains("\\draw (0,0)") && l.contains("\\shipout"));
        let bare = html(&d, &Pictures::default(), "x"); assert!(bare.contains("<code>fig/a</code>") && bare.contains("\\draw"));
    }
    #[test]
    fn a_document_as_markdown() {
        let d = crate::doc::read(TEXT, BIB, "2026-01-02"); let m = markdown(&d, &pictures());
        for w in ["# 실험 보고서", "## 1 처음", "**굵게**", "*기울임*", "`a_b`", "$E=mc^2$", "$$\n\\int_0^1", "\\tag{1}", "- 하나", "1. 가", "| a | b |\n| --- | ---: |", "```\nx = 1 < 2\n```", "![fig/a][picture-1]", "[picture-1]: data:image/png", "[^1]: 주석 $x$", "[곳](<https://example.com>)"] { assert!(m.contains(w), "{w}\n{m}") }
    }
    #[test]
    fn addresses_that_run_something_are_left_out() { let d = crate::doc::read("\\begin{document}\\href{javascript:alert(1)}{x}\\end{document}", "", ""); assert!(!html(&d, &Pictures::default(), "x").contains("javascript")); assert!(!markdown(&d, &Pictures::default()).contains("javascript")) }
    #[test]
    fn formulas_as_words() { assert_eq!(math_words("x_i \\le \\alpha"), "x_i≤α"); assert_eq!(base64(b"ab"), "YWI="); assert_eq!(base64(b"abc"), "YWJj") }
}
