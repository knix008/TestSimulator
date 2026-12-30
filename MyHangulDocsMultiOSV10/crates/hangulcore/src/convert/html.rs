//! HTML, both ways. Reading understands the usual tags and inline styles.
use super::*;
use crate::edit::table::new_cell;
use crate::util::esc;
use scraper::{Html, Node};

// --- Writing ---------------------------------------------------------------------------------------------------------

fn css_of(info: &DocInfo, c: &CharShape, base: &CharShape) -> String {
    let mut s = String::new();
    let (f, g) = (info.font_name(0, c.fonts[0]), info.font_name(0, base.fonts[0]));
    if f != g && !f.is_empty() { s += &format!("font-family:'{}';", f.replace(['\'', '"', '<', '>', ';'], "")) }
    if c.size != base.size { s += &format!("font-size:{}pt;", c.size as f64 / 100.0) }
    if c.color != base.color { s += &format!("color:{};", color_hex(c.color)) }
    if c.shade != NO_COLOR { s += &format!("background-color:{};", color_hex(c.shade)) }
    if c.spacing[0] != 0 { s += &format!("letter-spacing:{:.2}em;", c.spacing[0] as f64 / 100.0) }
    s
}
pub fn para_css(ps: &ParaShape) -> String {
    let mut s = format!("text-align:{};", ["justify", "left", "right", "center", "justify", "justify"][(ps.align() as usize).min(5)]);
    let pt = |v: i32| v as f64 / 200.0;
    if ps.left != 0 { s += &format!("margin-left:{}pt;", pt(ps.left)) }
    if ps.right != 0 { s += &format!("margin-right:{}pt;", pt(ps.right)) }
    if ps.indent != 0 { s += &format!("text-indent:{}pt;", pt(ps.indent)) }
    if ps.before != 0 { s += &format!("margin-top:{}pt;", pt(ps.before)) }
    if ps.after != 0 { s += &format!("margin-bottom:{}pt;", pt(ps.after)) }
    if ps.spacing_kind() == 0 && ps.spacing != 160 { s += &format!("line-height:{};", ps.spacing as f64 / 100.0) }
    s
}
pub struct Out<'a> {
    pub doc: &'a Document,
    pub counted: crate::text::Counted,
    pub notes: Vec<String>,
    /// Makes the address of a picture: a data address, or a name in a package.
    pub image: &'a dyn Fn(u16, &Bin) -> String,
}
fn line_css(l: &Line) -> String {
    if l.kind == 0 { return "none".into() }
    let k = match l.kind { 2 | 4 | 5 | 6 => "dashed", 3 | 7 => "dotted", 8..=11 => "double", _ => "solid" };
    format!("{:.2}mm {k} {}", LINE_WIDTHS[(l.width as usize).min(15)].max(if l.kind >= 8 { 0.7 } else { 0.1 }), color_hex(l.color))
}
fn fill_css(f: &Fill) -> String {
    match (&f.solid, &f.grad) {
        (Some(s), _) if s.back != NO_COLOR => format!("background-color:{};", color_hex(s.back)),
        (_, Some(g)) if g.colors.len() > 1 => format!("background:linear-gradient({}deg,{});", g.angle + 90, g.colors.iter().map(|c| color_hex(*c)).collect::<Vec<_>>().join(",")),
        _ => String::new(),
    }
}
impl Out<'_> {
    pub fn runs(&mut self, p: &Para) -> String {
        let info = self.doc.info.clone();
        let base = info.cs(info.styles.get(p.style as usize).map_or(0, |s| s.cs as u32)).clone();
        let mut o = String::new();
        let mut i = 0;
        let mut links: Vec<(u32, bool)> = vec![];
        while i < p.len() {
            let u = p.text[i];
            if u.c == OBJ {
                let n = p.ctrl_index(i);
                i += 1;
                match &p.ctrls[n] {
                    Ctrl::Field(f) if f.kind == "%hlk" => {
                        let url = field_url(&f.command);
                        o += &format!("<a href=\"{}\">", esc(&url));
                        links.push((f.id, true));
                    }
                    Ctrl::Field(f) => links.push((f.id, false)),
                    Ctrl::FieldEnd(_) => if let Some((_, true)) = links.pop() { o += "</a>" },
                    Ctrl::Bookmark(b) => o += &format!("<a id=\"{}\"></a>", esc(b)),
                    Ctrl::Note { paras, .. } => {
                        let s = paras.iter().map(|q| self.runs(q)).collect::<Vec<_>>().join("<br>");
                        self.notes.push(s);
                        let k = self.notes.len();
                        o += &format!("<sup><a href=\"#fn{k}\" id=\"fr{k}\">{k})</a></sup>");
                    }
                    Ctrl::AutoNum { kind, .. } if (1..=2).contains(kind) => {}
                    Ctrl::AutoNum { .. } => o += &esc(self.counted.autos.get(&(p.rev, n)).map_or("", |s| s)),
                    Ctrl::Equation(e) => o += &format!("<span class=\"math\" data-eq=\"{}\">\\({}\\)</span>", esc(&e.script), esc(&latex::from_script(&e.script))),
                    Ctrl::Ruby { base, note, .. } => o += &format!("<ruby>{}<rt>{}</rt></ruby>", esc(base), esc(note)),
                    Ctrl::Overlap { text, .. } => o += &esc(text),
                    Ctrl::Shape(s) => {
                        let s = s.clone();
                        o += &self.comp(&s.comp, s.common.w, s.common.h, &s.common.desc);
                        if let Some(c) = &s.caption { o += &format!("<br><small>{}</small>", c.paras.iter().map(|q| self.runs(q)).collect::<Vec<_>>().join("<br>")) }
                    }
                    Ctrl::Table(t) => { let t = t.clone(); o += &self.table(&t) }
                    _ => {}
                }
                continue;
            }
            let from = i;
            while i < p.len() && p.text[i].c != OBJ && p.text[i].cs == u.cs { i += 1 }
            let c = info.cs(u.cs);
            let mut s = String::new();
            for x in &p.text[from..i] {
                match x.c { LINE => s += "<br>", TAB => s += "&emsp;", HYPHEN => s += "-", FWSP => s += "&nbsp;", '&' => s += "&amp;", '<' => s += "&lt;", '>' => s += "&gt;", c => s.push(c) }
            }
            let css = css_of(&info, c, &base);
            if !css.is_empty() { s = format!("<span style=\"{css}\">{s}</span>") }
            for (yes, tag) in [(c.bold() == 1 && base.bold() == 0, "b"), (c.italic() == 1, "i"), (c.under() != 0, "u"), (c.strike() != 0, "s"), (c.sup() == 1, "sup"), (c.sub() == 1, "sub")] {
                if yes { s = format!("<{tag}>{s}</{tag}>") }
            }
            o += &s;
        }
        while let Some(l) = links.pop() { if l.1 { o += "</a>" } }
        o
    }
    fn comp(&mut self, c: &Comp, w: i32, h: i32, desc: &str) -> String {
        let px = |v: i32| (v as f64 / 75.0).round();
        match &c.geom {
            Geom::Picture(p) => self.doc.bin(p.bin).map_or(String::new(), |b| format!("<img src=\"{}\" width=\"{}\" height=\"{}\" alt=\"{}\">", (self.image)(p.bin, b), px(w), px(h), esc(desc))),
            Geom::TextArt(t) => format!("<b style=\"font-size:{}pt;color:{}\">{}</b>", (h as f64 / 140.0).round(), c.fill.solid.as_ref().map_or("#000000".into(), |s| color_hex(s.back)), esc(&t.text)),
            Geom::Ole { chart: Some(ch), .. } => {
                let mut s = format!("<table class=\"chart\"><caption>{}</caption><tr><th></th>{}</tr>", esc(&ch.title), ch.series.iter().map(|s| format!("<th>{}</th>", esc(&s.0))).collect::<String>());
                for (i, c) in ch.cats.iter().enumerate() { s += &format!("<tr><th>{}</th>{}</tr>", esc(c), ch.series.iter().map(|s| format!("<td>{}</td>", s.1.get(i).copied().unwrap_or(0.0))).collect::<String>()) }
                s + "</table>"
            }
            Geom::Group(g) => g.iter().map(|q| self.comp(q, q.w, q.h, "")).collect(),
            _ => match &c.text {
                Some(t) => format!("<span style=\"display:inline-block;width:{}px;padding:4px;border:{};{}\">{}</span>", px(w), if c.line.kind() > 0 { format!("1px solid {}", color_hex(c.line.color)) } else { "none".into() }, fill_css(&c.fill), t.paras.iter().map(|q| self.runs(q)).collect::<Vec<_>>().join("<br>")),
                None => String::new(),
            },
        }
    }
    pub fn table(&mut self, t: &Table) -> String {
        let info = self.doc.info.clone();
        let mut s = format!("<table style=\"border-collapse:collapse;width:{}px\">", (t.common.w as f64 / 75.0).round());
        if let Some(c) = &t.caption { s += &format!("<caption>{}</caption>", c.paras.iter().map(|q| self.runs(q)).collect::<Vec<_>>().join("<br>")) }
        for r in 0..t.rows {
            s += "<tr>";
            for c in t.cells.iter().filter(|c| c.row == r) {
                let tag = if c.title() == 1 { "th" } else { "td" };
                let mut css = format!("width:{}px;vertical-align:{};padding:{:.1}mm {:.1}mm;", (c.w as f64 / 75.0).round(), ["top", "middle", "bottom"][(c.valign() as usize).min(2)], 0.5, 1.8);
                if let Some(b) = info.border(c.border) {
                    for (k, l) in ["left", "right", "top", "bottom"].iter().zip(&b.sides) { css += &format!("border-{k}:{};", line_css(l)) }
                    css += &fill_css(&b.fill);
                }
                s += &format!("<{tag}{}{} style=\"{css}\">", if c.cs > 1 { format!(" colspan=\"{}\"", c.cs) } else { String::new() }, if c.rs > 1 { format!(" rowspan=\"{}\"", c.rs) } else { String::new() });
                s += &self.blocks(&c.paras);
                s += &format!("</{tag}>");
            }
            s += "</tr>\n";
        }
        s + "</table>"
    }
    pub fn blocks(&mut self, l: &[Arc<Para>]) -> String {
        let info = self.doc.info.clone();
        let mut o = String::new();
        let mut open: Vec<&str> = vec![];
        for p in l {
            let ps = info.ps(p.ps);
            let head = heading_of(&info, p);
            let list = ps.head() >= 2 && head.is_none();
            let depth = if list { ps.level() as usize + 1 } else { 0 };
            while open.len() > depth { o += &format!("</{}>\n", open.pop().unwrap()) }
            while open.len() < depth { let k = if ps.head() == 3 { "ul" } else { "ol" }; o += &format!("<{k}>"); open.push(k) }
            let body = self.runs(p);
            // A table is a block of its own.
            if p.ctrls.iter().any(|c| matches!(c, Ctrl::Table(_))) && p.text.iter().all(|u| u.c == OBJ || u.c == ' ') { o += &format!("<div style=\"{}\">{body}</div>\n", para_css(ps)); continue }
            if p.brk & 4 != 0 { o += "<div style=\"break-before:page\"></div>" }
            let num = if head.is_some() { self.counted.heads.get(&p.rev).map_or(String::new(), |h| esc(&h.text) + " ") } else { String::new() };
            let (tag, css) = match head { Some(n) => (format!("h{n}"), para_css(ps)), None if list => ("li".into(), String::new()), _ => ("p".into(), para_css(ps)) };
            let body = if body.is_empty() { "&nbsp;".into() } else { body };
            o += &format!("<{tag}{}>{num}{body}</{tag}>\n", if css.is_empty() { String::new() } else { format!(" style=\"{css}\"") });
        }
        while let Some(k) = open.pop() { o += &format!("</{k}>\n") }
        o
    }
    pub fn note_list(&mut self) -> String {
        if self.notes.is_empty() { return String::new() }
        let mut s = String::from("<hr>\n<ol class=\"notes\">\n");
        for (i, n) in std::mem::take(&mut self.notes).iter().enumerate() { s += &format!("<li id=\"fn{0}\">{n} <a href=\"#fr{0}\">↩</a></li>\n", i + 1) }
        s + "</ol>\n"
    }
}
/// The address in a link's command.
pub fn field_url(c: &str) -> String {
    let mut o = String::new();
    let mut it = c.chars();
    while let Some(x) = it.next() { match x { '\\' => o.extend(it.next()), ';' => break, x => o.push(x) } }
    o
}
fn data_url(_: u16, b: &Bin) -> String {
    let (kind, data) = if matches!(b.ext.as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp") { (b.ext.clone(), b.data.to_vec()) } else { crate::picture::for_screen(&b.data, 0, 0, 0).unwrap_or((b.ext.clone(), b.data.to_vec())) };
    let kind = kind.rsplit('/').next().unwrap_or("png").replace("jpg", "jpeg");
    format!("data:image/{kind};base64,{}", object::to_base64(&data))
}
/// Only the body, for the clipboard.
pub fn fragment(doc: &Document) -> String {
    let mut o = Out { doc, counted: crate::count::count(doc), notes: vec![], image: &data_url };
    let s: String = doc.sections.iter().map(|s| o.blocks(&s.paras)).collect();
    s + &o.note_list()
}
pub const CSS: &str = "body{font-family:'함초롬바탕','Batang',serif;font-size:10pt;line-height:1.6;max-width:170mm;margin:20mm auto;padding:0 5mm}p{margin:0}table{margin:2mm 0}img{max-width:100%}.chart td,.chart th{border:1px solid #bbb;padding:2px 8px}";
pub fn write(doc: &Document) -> String {
    format!("<!DOCTYPE html>\n<html lang=\"ko\"><head><meta charset=\"utf-8\"><title>{}</title><style>{CSS}</style></head><body>\n{}</body></html>\n", esc(&doc.meta.title), fragment(doc))
}

// --- Reading ---------------------------------------------------------------------------------------------------------

#[derive(Clone, Default)]
struct Look {
    char: serde_json::Map<String, Value>,
    para: serde_json::Map<String, Value>,
    pre: bool,
    list: Vec<(bool, u32)>,
}
fn length(s: &str, em: f64) -> Option<f64> {
    let s = s.trim();
    let n = s.find(|c: char| !(c.is_ascii_digit() || c == '.' || c == '-')).unwrap_or(s.len());
    let v: f64 = s[..n].parse().ok()?;
    Some(match s[n..].trim() { "pt" => v, "px" | "" => v * 0.75, "mm" => v * 72.0 / 25.4, "cm" => v * 720.0 / 25.4, "in" => v * 72.0, "em" | "rem" => v * em, "%" => v / 100.0 * em, _ => return None })
}
pub fn css_color(s: &str) -> Option<String> {
    let s = s.trim().to_lowercase();
    if let Some(h) = s.strip_prefix('#') {
        return match h.len() { 3 | 4 => Some(format!("#{}", h.chars().take(3).flat_map(|c| [c, c]).collect::<String>())), 6 | 8 => Some(format!("#{}", &h[..6])), _ => None };
    }
    if let Some(r) = s.strip_prefix("rgb(").or(s.strip_prefix("rgba(")) {
        let v: Vec<f64> = r.trim_end_matches(')').split([',', ' ', '/']).filter_map(|x| x.trim().parse().ok()).collect();
        if v.len() < 3 || v.get(3) == Some(&0.0) { return None }
        return Some(format!("#{:02x}{:02x}{:02x}", v[0] as u8, v[1] as u8, v[2] as u8));
    }
    let list = [("black", "#000000"), ("white", "#ffffff"), ("red", "#ff0000"), ("green", "#008000"), ("blue", "#0000ff"), ("yellow", "#ffff00"), ("gray", "#808080"), ("grey", "#808080"), ("silver", "#c0c0c0"), ("orange", "#ffa500"), ("purple", "#800080"), ("navy", "#000080"), ("teal", "#008080"), ("maroon", "#800000"), ("olive", "#808000"), ("lime", "#00ff00"), ("aqua", "#00ffff"), ("cyan", "#00ffff"), ("magenta", "#ff00ff"), ("fuchsia", "#ff00ff"), ("pink", "#ffc0cb"), ("brown", "#a52a2a"), ("windowtext", "#000000")];
    list.iter().find(|x| x.0 == s).map(|x| x.1.into())
}
struct Reader<'a> {
    b: Build,
    image: &'a dyn Fn(&str) -> Option<Vec<u8>>,
    notes: HashMap<String, ego_tree::NodeId>,
    html: &'a Html,
    rules: Vec<(String, String)>,
    /// The last thing written was a space.
    gap: bool,
}
type Tree<'a> = ego_tree::NodeRef<'a, Node>;

impl Reader<'_> {
    fn style(&self, l: &mut Look, css: &str, block: bool) {
        for d in css.split(';') {
            let Some((k, v)) = d.split_once(':') else { continue };
            let (k, v) = (k.trim().to_lowercase(), v.trim().trim_end_matches("!important").trim());
            let size = l.char.get("size").and_then(|s| s.as_f64()).unwrap_or(10.0);
            let mut c = |k: &str, v: Value| { l.char.insert(k.into(), v); };
            match k.as_str() {
                "font-weight" => c("bold", json!(v == "bold" || v == "bolder" || v.parse::<i32>().is_ok_and(|n| n >= 600))),
                "font-style" => c("italic", json!(v.contains("italic") || v.contains("oblique"))),
                "text-decoration" | "text-decoration-line" => { if v.contains("underline") { c("underline", json!("bottom")) } if v.contains("line-through") { c("strike", json!(true)) } if v == "none" { c("underline", json!("none")) } }
                "color" => if let Some(x) = css_color(v) { c("color", json!(x)) },
                "background-color" | "background" if !block => if let Some(x) = css_color(v) { c("shade", json!(x)) },
                "font-size" => if let Some(x) = length(v, size) { c("size", json!((x * 10.0).round() / 10.0)) },
                "font-family" => { let f = v.split(',').next().unwrap_or("").trim().trim_matches(['\'', '"']); if !f.is_empty() && !["serif", "sans-serif", "monospace", "inherit", "initial"].contains(&f) && !f.starts_with("var(") { c("font", json!(f)) } }
                "vertical-align" => if v == "super" { c("super", json!(true)) } else if v == "sub" { c("sub", json!(true)) },
                "letter-spacing" => if let Some(x) = length(v, size) { c("spacing", json!((x / size * 100.0).round())) },
                "text-align" => if let Some(a) = ["justify", "left", "right", "center"].iter().find(|a| v.contains(**a)) { l.para.insert("align".into(), json!(a)); },
                "line-height" => if let Ok(x) = v.parse::<f64>() { l.para.insert("line_spacing".into(), json!((x * 100.0).round())); },
                "margin-left" | "padding-left" if block => if let Some(x) = length(v, size).filter(|x| *x > 0.0) { l.para.insert("left".into(), json!(x)); },
                "margin-top" if block => if let Some(x) = length(v, size).filter(|x| *x >= 0.0) { l.para.insert("before".into(), json!(x)); },
                "margin-bottom" if block => if let Some(x) = length(v, size).filter(|x| *x >= 0.0) { l.para.insert("after".into(), json!(x)); },
                "text-indent" => if let Some(x) = length(v, size) { l.para.insert("indent".into(), json!(x)); },
                _ => {}
            }
        }
    }
    fn open(&mut self, style: usize, l: &Look) {
        self.b.open(style, &Value::Object(l.para.clone()));
        self.gap = true;
    }
    fn text(&mut self, s: &str, l: &Look) {
        let v = Value::Object(l.char.clone());
        if l.pre {
            for (i, line) in s.trim_end_matches('\n').split('\n').enumerate() {
                if i > 0 { self.b.words("\n", &v) }
                self.b.words(line, &v);
            }
            return;
        }
        let mut o = String::new();
        for c in s.chars() {
            if matches!(c, ' ' | '\n' | '\t' | '\r') { if !self.gap { o.push(' '); self.gap = true } } else { o.push(if c == '\u{A0}' { NBSP } else { c }); self.gap = false }
        }
        if o.is_empty() || !self.b.is_open() && o.trim().is_empty() { return }
        if !self.b.is_open() { self.open(0, l) }
        self.b.words(&o, &v);
    }
    fn kids(&mut self, n: Tree, l: &Look) {
        for c in n.children() { self.node(c, l) }
    }
    fn block(&mut self, n: Tree, style: usize, l: &Look) {
        self.b.close();
        self.open(style, l);
        let before = self.b.para().len();
        self.kids(n, l);
        let _ = before;
        self.b.close();
    }
    fn node(&mut self, n: Tree, l: &Look) {
        let e = match n.value() {
            Node::Text(t) => return self.text(t, l),
            Node::Element(e) => e,
            _ => return,
        };
        let name = e.name();
        let mut l = l.clone();
        let is_block = matches!(name, "p" | "div" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "li" | "blockquote" | "pre" | "section" | "article" | "td" | "th" | "center" | "header" | "footer" | "main" | "dt" | "dd" | "figure");
        if matches!(name, "ul" | "ol" | "table") { l.para.remove("left"); }
        for (sel, css) in self.rules.clone() {
            let hit = match sel.strip_prefix('.') { Some(c) => e.classes().any(|x| x == c), None => sel == name };
            if hit { self.style(&mut l, &css, is_block) }
        }
        if let Some(a) = e.attr("align") { let a = a.to_lowercase(); self.style(&mut l, &format!("text-align:{a}"), true) }
        if let Some(s) = e.attr("style") { if s.replace(' ', "").contains("display:none") { return } self.style(&mut l, s, is_block) }
        let mut c = |k: &str, v: Value| { l.char.insert(k.into(), v); };
        match name {
            "head" | "script" | "style" | "title" | "meta" | "link" | "template" | "noscript" | "input" | "button" | "select" | "textarea" | "svg" | "iframe" => {
                if name == "input" && e.attr("type") == Some("checkbox") { self.text(if e.attr("checked").is_some() { "☑ " } else { "☐ " }, &l) }
            }
            "b" | "strong" => { c("bold", json!(true)); self.kids(n, &l) }
            "i" | "em" | "cite" | "var" => { c("italic", json!(true)); self.kids(n, &l) }
            "u" | "ins" => { c("underline", json!("bottom")); self.kids(n, &l) }
            "s" | "del" | "strike" => { c("strike", json!(true)); self.kids(n, &l) }
            "mark" => { c("shade", json!("#ffff00")); self.kids(n, &l) }
            "small" => { c("size", json!(8)); self.kids(n, &l) }
            "sup" => {
                // A mark of a note whose words stand at the end.
                let link = n.descendants().find_map(|d| d.value().as_element().and_then(|e| e.attr("href")).and_then(|h| h.strip_prefix('#')).map(String::from));
                if let Some(id) = link.and_then(|h| self.notes.get(&h).copied()) {
                    let t = self.html.tree.get(id).unwrap();
                    if !self.b.is_open() { self.open(0, &l) }
                    self.b.enter();
                    let st = self.b.style("각주");
                    self.b.open(st, &Value::Null);
                    self.gap = true;
                    let clean = Look { list: vec![(true, 99)], ..Default::default() };
                    for k in t.children() {
                        match k.value() { Node::Element(e) if e.name() == "p" => self.kids(k, &clean), _ => self.node(k, &clean) }
                    }
                    let mut v = self.b.leave();
                    v.retain(|p| !p.is_empty());
                    if v.is_empty() { v.push(Arc::new(Para::new(0, 0))) }
                    self.b.note(false, v);
                    self.gap = false;
                } else { c("super", json!(true)); self.kids(n, &l) }
            }
            "sub" => { c("sub", json!(true)); self.kids(n, &l) }
            "code" | "kbd" | "samp" | "tt" => { c("font", json!("D2Coding")); if !l.pre { l.char.insert("shade".into(), json!("#f2f2f2")); } self.kids(n, &l) }
            "font" => {
                if let Some(x) = e.attr("color").and_then(css_color) { c("color", json!(x)) }
                if let Some(x) = e.attr("face") { c("font", json!(x.split(',').next().unwrap_or(x))) }
                self.kids(n, &l)
            }
            "br" => { if !self.b.is_open() { self.open(0, &l) } self.b.words("\n", &Value::Object(l.char.clone())); self.gap = true }
            "hr" => {
                self.b.close();
                self.b.open(0, &json!({ "border": { "bottom": { "kind": "solid", "width": 0.12, "color": "#999999" } } }));
                self.b.close();
            }
            "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => {
                let st = self.b.style(&format!("개요 {}", &name[1..]));
                l.para.remove("left");
                self.block(n, st, &l)
            }
            "p" | "center" | "dt" | "figcaption" | "address" => {
                if name == "center" { l.para.insert("align".into(), json!("center")); }
                if n.children().all(|c| matches!(c.value(), Node::Element(e) if e.name() == "table")) && n.has_children() { return self.kids(n, &l) }
                // A paragraph in a list item goes on with the item.
                if !l.list.is_empty() && self.b.is_open() && self.b.para().is_empty() { self.kids(n, &l); self.b.close(); return }
                self.block(n, 0, &l)
            }
            "dd" => { l.para.insert("left".into(), json!(20)); self.block(n, 0, &l) }
            "blockquote" => {
                l.para.insert("left".into(), json!(15));
                l.para.insert("border".into(), json!({ "left": { "kind": "solid", "width": 1.0, "color": "#c0c8d4" } }));
                l.para.insert("pad".into(), json!([6, 0, 0, 0]));
                l.para.insert("border_join".into(), json!(true));
                l.char.insert("color".into(), json!("#555555"));
                self.b.close();
                self.kids(n, &l);
                self.b.close();
            }
            "pre" => {
                l.pre = true;
                l.char.insert("font".into(), json!("D2Coding"));
                l.char.insert("size".into(), json!(9));
                l.para.insert("align".into(), json!("left"));
                l.para.insert("line_spacing".into(), json!(130));
                l.para.insert("border".into(), json!({ "all": { "kind": "solid", "width": 0.12, "color": "#d8dde4" }, "fill": { "color": "#f6f8fa" } }));
                l.para.insert("pad".into(), json!([5, 5, 4, 4]));
                l.para.insert("border_join".into(), json!(true));
                self.block(n, 0, &l)
            }
            "ol" if e.classes().any(|c| c == "footnotes" || c == "notes") => {}
            "ul" | "ol" => {
                self.b.close();
                l.list.push((name == "ol", next_rev() as u32));
                self.kids(n, &l);
                self.b.close();
            }
            "li" => {
                let depth = l.list.len().max(1) - 1;
                let (num, _) = l.list.last().copied().unwrap_or((false, 0));
                let mut p = l.clone();
                p.para.insert("left".into(), json!(15 * (depth + 1)));
                p.para.insert("indent".into(), json!(-12));
                p.para.insert("level".into(), json!(depth.min(6)));
                if num {
                    let f = ["^1.", "^2.", "^3)", "^4)", "(^5)", "(^6)", "^7"];
                    p.para.insert("number_format".into(), json!(f.iter().map(|s| json!([s, 0])).collect::<Vec<_>>()));
                } else { p.para.insert("bullet".into(), json!(["●", "○", "■"][depth % 3])); }
                self.b.close();
                self.open(0, &p);
                let mut q = l.clone();
                q.para.insert("left".into(), json!(15 * (depth + 1)));
                self.kids(n, &q);
                self.b.close();
            }
            "a" => {
                match e.attr("href").filter(|h| !h.is_empty() && !h.starts_with("javascript:")) {
                    Some(h) if n.has_children() => {
                        if !self.b.is_open() { self.open(0, &l) }
                        if h.starts_with('#') && e.classes().any(|c| c == "footnote-backref") { return }
                        l.char.insert("color".into(), json!("#0563c1"));
                        l.char.insert("underline".into(), json!("bottom"));
                        let id = 2_000_000 + next_rev() as u32;
                        let u = h.replace('\\', "\\\\").replace(':', "\\:").replace(';', "\\;");
                        self.b.ctrl(Ctrl::Field(Field { kind: "%hlk".into(), command: format!("{u};1;0;0;"), id, ..Default::default() }));
                        self.kids(n, &l);
                        if self.b.is_open() { self.b.ctrl(Ctrl::FieldEnd(id)) }
                    }
                    _ => {
                        if let Some(b) = e.attr("id").or(e.attr("name")) { if !self.b.is_open() { self.open(0, &l) } self.b.ctrl(Ctrl::Bookmark(b.into())) }
                        self.kids(n, &l)
                    }
                }
            }
            "img" => {
                let src = e.attr("src").unwrap_or("");
                let data = if src.starts_with("data:") { object::from_base64(src) } else { (self.image)(src) };
                let size = |k: &str| e.attr(k).and_then(|v| length(v, 10.0)).or_else(|| e.attr("style").and_then(|s| s.split(';').find_map(|d| d.split_once(':').filter(|x| x.0.trim() == k).and_then(|x| length(x.1, 10.0))))).map(|v| (v * 100.0) as i32).filter(|v| *v > 0);
                match data {
                    Some(d) => { if !self.b.is_open() { self.open(0, &l) } self.b.picture(d, size("width"), size("height"), e.attr("alt").unwrap_or("")); self.gap = false }
                    None => if let Some(a) = e.attr("alt").filter(|a| !a.is_empty()) { self.text(&format!("[{a}]"), &l) },
                }
            }
            "table" => self.table(n, &l),
            "span" if e.classes().any(|c| c == "math") => {
                let s = match e.attr("data-eq") { Some(q) => q.to_string(), None => {
                    let t: String = n.descendants().filter_map(|d| d.value().as_text().map(|t| t.to_string())).collect();
                    latex::to_script(t.trim().trim_start_matches("\\(").trim_end_matches("\\)"))
                } };
                if e.classes().any(|c| c == "math-display") && !self.b.para().is_empty() { self.b.words("\n", &Value::Null) }
                if !self.b.is_open() { self.open(0, &l) }
                self.b.equation(&s);
                self.gap = false;
            }
            "section" if e.classes().any(|c| c == "footnotes" || c == "notes") => {}
            "div" if e.classes().any(|c| c == "footnote-definition") => {}
            "div" | "section" | "article" | "main" | "header" | "footer" | "nav" | "aside" | "figure" | "body" | "html" | "form" | "fieldset" | "details" | "summary" | "dl" => {
                self.b.close();
                self.kids(n, &l);
                self.b.close();
            }
            _ => self.kids(n, &l),
        }
    }
    fn table(&mut self, n: Tree, l: &Look) {
        self.b.close();
        let mut cells: Vec<Cell> = vec![];
        let mut cols: Vec<i32> = vec![];
        let mut used: std::collections::HashSet<(u16, u16)> = Default::default();
        let mut row = 0u16;
        fn rows<'a>(n: Tree<'a>, out: &mut Vec<Tree<'a>>) {
            for c in n.children() {
                match c.value() { Node::Element(e) if e.name() == "tr" => out.push(c), Node::Element(e) if matches!(e.name(), "tbody" | "thead" | "tfoot") => rows(c, out), _ => {} }
            }
        }
        let mut trs = vec![];
        rows(n, &mut trs);
        let plain = n.value().as_element().and_then(|e| e.attr("border")).is_some_and(|b| b == "0");
        for tr in trs {
            let mut col = 0u16;
            for c in tr.children() {
                let Node::Element(e) = c.value() else { continue };
                if !matches!(e.name(), "td" | "th") { continue }
                while used.contains(&(row, col)) { col += 1 }
                if col >= 63 { break }
                let span = |k: &str| e.attr(k).and_then(|v| v.parse::<u16>().ok()).unwrap_or(1).clamp(1, 1000);
                let (rs, cs) = (span("rowspan"), span("colspan").min(63 - col));
                for r in row..row + rs { for k in col..col + cs { used.insert((r, k)); } }
                let mut q = l.clone();
                q.list.clear();
                for k in ["left", "indent", "border", "pad", "border_join"] { q.para.remove(k); }
                let css = e.attr("style").unwrap_or("").to_string();
                self.style(&mut q, &css, true);
                q.para.remove("left");
                if let Some(a) = e.attr("align") { self.style(&mut q, &format!("text-align:{a}"), true) }
                let head = e.name() == "th";
                if head { q.char.insert("bold".into(), json!(true)); q.para.entry("align").or_insert(json!("center")); }
                let mut look = json!({ "all": { "kind": if plain { "none" } else { "solid" }, "width": 0.12, "color": "#808080" } });
                let mut back = e.attr("bgcolor").and_then(css_color);
                for d in css.split(';') {
                    let Some((k, v)) = d.split_once(':') else { continue };
                    let k = k.trim();
                    if k.starts_with("background") { back = css_color(v).or(back) }
                    if k.starts_with("border") && !k.contains("collapse") && !k.contains("spacing") {
                        let none = v.contains("none") || v.trim() == "0" || v.trim().starts_with("0px");
                        let color = v.find('#').and_then(|i| css_color(v[i..].split(' ').next().unwrap_or(""))).or_else(|| v.find("rgb").and_then(|i| css_color(&v[i..]))).unwrap_or("#000000".into());
                        let w = v.split_whitespace().find_map(|x| length(x, 10.0)).unwrap_or(0.75) * 25.4 / 72.0;
                        let kind = if none { "none" } else if v.contains("dash") { "dash" } else if v.contains("dot") { "dot" } else if v.contains("double") { "double" } else { "solid" };
                        let x = json!({ "kind": kind, "width": w, "color": color });
                        match k { "border" => look["all"] = x, "border-left" => look["left"] = x, "border-right" => look["right"] = x, "border-top" => look["top"] = x, "border-bottom" => look["bottom"] = x, _ => {} }
                    }
                }
                if let Some(b) = back.or(head.then(|| "#eef2f8".to_string())) { look["fill"] = json!({ "color": b }) }
                let border = self.b.border(&look);
                let mut cell = new_cell(row, col, 0, 0, border, 0, 0);
                (cell.rs, cell.cs) = (rs, cs);
                if head { cell.set_title(1) }
                let w = e.attr("width").map(String::from).or_else(|| css.split(';').find_map(|d| d.split_once(':').filter(|x| x.0.trim() == "width").map(|x| x.1.to_string())));
                if let Some(w) = w.and_then(|w| length(&w, 0.0)).filter(|w| *w > 1.0 && cs == 1) {
                    while cols.len() <= col as usize { cols.push(0) }
                    cols[col as usize] = cols[col as usize].max((w * 100.0) as i32);
                }
                let was = self.b.width;
                self.b.enter();
                self.gap = true;
                self.kids(c, &q);
                cell.paras = self.b.leave();
                if cell.paras.len() == 1 && cell.paras[0].is_empty() { let ps = self.b.ps(0, &Value::Object(q.para.clone())); cell.paras = vec![Arc::new(Para::new(ps, 0))] }
                self.b.width = was;
                cells.push(cell);
                col += cs;
            }
            row += 1;
        }
        let rows = row;
        for c in &mut cells { c.rs = c.rs.min(rows - c.row) }
        if cols.contains(&0) { cols.clear() }
        let w = self.b.width;
        self.b.table(cells, cols, w);
        self.gap = true;
    }
}
/// `image` fetches a picture by its address in the page.
pub fn read(s: &str, image: &dyn Fn(&str) -> Option<Vec<u8>>) -> Document {
    let html = Html::parse_document(s);
    let mut notes = HashMap::new();
    let mut rules = vec![];
    let mut title = String::new();
    for n in html.tree.nodes() {
        if let Node::Element(e) = n.value() {
            let in_notes = n.ancestors().any(|a| a.value().as_element().is_some_and(|x| x.classes().any(|c| c == "footnotes" || c == "notes"))) || e.classes().any(|c| c == "footnote-definition");
            if let Some(id) = e.attr("id").filter(|_| in_notes) { notes.insert(id.to_string(), n.id()); }
            let words = || n.children().filter_map(|c| c.value().as_text().map(|t| t.to_string())).collect::<String>();
            if e.name() == "title" { title = words() }
            if e.name() == "style" {
                // Simple rules only: a tag or a class.
                for r in words().split('}') {
                    if let Some((sel, body)) = r.split_once('{') {
                        for s in sel.split(',') {
                            let s = s.trim().trim_start_matches("<!--").trim();
                            let s = match s.find('.') { Some(i) if s[..i].chars().all(|c| c.is_alphanumeric()) => &s[i..], _ => s };
                            if !s.is_empty() && s.chars().all(|c| c.is_alphanumeric() || matches!(c, '.' | '-' | '_')) && rules.len() < 500 { rules.push((s.to_string(), body.trim().to_string())) }
                        }
                    }
                }
            }
        }
    }
    let mut r = Reader { b: Build::new(), image, notes, html: &html, rules, gap: true };
    r.kids(html.tree.root(), &Look::default());
    let mut d = r.b.done();
    d.meta.title = title.trim().into();
    let l = &mut d.sections[0].paras;
    while l.len() > 1 && l.last().unwrap().is_empty() && !l[l.len() - 2].ctrls.iter().any(|c| matches!(c, Ctrl::Table(_))) { l.pop(); }
    d
}
