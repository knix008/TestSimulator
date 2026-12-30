//! Open documents.
use super::epub::{unzip, zip};
use super::*;
use crate::edit::table::new_cell;
use crate::util::esc;
use roxmltree::Node;

type Props = serde_json::Map<String, Value>;
fn at<'a>(n: Node<'a, 'a>, k: &str) -> Option<&'a str> { n.attributes().find(|a| a.name() == k).map(|a| a.value()) }
fn kid<'a>(n: Node<'a, 'a>, k: &str) -> Option<Node<'a, 'a>> { n.children().find(|c| c.tag_name().name() == k) }
/// A length in points.
fn len(s: &str) -> Option<f64> {
    let i = s.find(|c: char| c.is_ascii_alphabetic() || c == '%')?;
    let v: f64 = s[..i].trim().parse().ok()?;
    Some(match &s[i..] { "cm" => v * 72.0 / 2.54, "mm" => v * 72.0 / 25.4, "in" => v * 72.0, "pt" => v, "px" => v * 0.75, _ => return None })
}
fn units(s: Option<&str>) -> Option<i32> { Some((len(s?)? * 100.0) as i32) }

#[derive(Clone, Default)]
struct Sty { parent: String, r: Props, p: Props, brk: bool, border: Option<Value>, valign: u32, w: i32, h: i32, master: bool }
struct Reader<'a> {
    b: Build,
    files: &'a HashMap<String, Vec<u8>>,
    styles: HashMap<(String, String), Sty>,
    fonts: HashMap<String, String>,
    lists: HashMap<String, Vec<(bool, String, String, u32)>>,
    /// List style and level around the paragraph.
    list: Vec<(String, bool)>,
}
fn line(s: &str) -> Value {
    let v: Vec<&str> = s.split_whitespace().collect();
    if v.len() < 3 { return json!({ "kind": "none" }) }
    json!({ "kind": match v[1] { "none" | "hidden" => "none", "dotted" => "dot", "dashed" => "dash", "double" => "double", _ => "solid" }, "width": len(v[0]).unwrap_or(0.5) * 25.4 / 72.0, "color": v[2] })
}
fn borders(n: Node) -> Option<Value> {
    let mut m = Props::new();
    for k in ["left", "right", "top", "bottom"] { if let Some(s) = at(n, &format!("border-{k}")).or(at(n, "border")) { m.insert(k.into(), line(s)); } }
    if let Some(c) = at(n, "background-color").filter(|c| c.starts_with('#')) { m.insert("fill".into(), json!({ "color": c })); }
    (!m.is_empty()).then_some(Value::Object(m))
}
const FORMATS: [(&str, u32); 8] = [("1", 0), ("①, ②, ③, ...", 1), ("I", 2), ("i", 3), ("A", 4), ("a", 5), ("가, 나, 다, ...", 8), ("일, 이, 삼, ...", 12)];
impl<'a> Reader<'a> {
    fn load(&mut self, x: Node<'a, 'a>) {
        for n in x.descendants() {
            match n.tag_name().name() {
                "font-face" => if let (Some(k), Some(f)) = (at(n, "name"), at(n, "font-family")) { self.fonts.insert(k.into(), f.trim_matches(['\'', '"']).into()); },
                "style" | "default-style" => {
                    let mut s = Sty { parent: at(n, "parent-style-name").unwrap_or("").into(), master: at(n, "master-page-name").is_some_and(|m| !m.is_empty()), ..Default::default() };
                    for p in n.children() {
                        match p.tag_name().name() {
                            "text-properties" => self.run(p, &mut s.r),
                            "paragraph-properties" => { para(p, &mut s.p); s.brk = at(p, "break-before") == Some("page"); if let Some(b) = borders(p) { s.p.insert("border".into(), b); } }
                            "table-cell-properties" => { s.border = borders(p); s.valign = match at(p, "vertical-align") { Some("middle") => 1, Some("bottom") => 2, _ => 0 } }
                            "table-column-properties" => s.w = units(at(p, "column-width")).unwrap_or(0),
                            "table-row-properties" => s.h = units(at(p, "row-height").or(at(p, "min-row-height"))).unwrap_or(0),
                            _ => {}
                        }
                    }
                    let k = if n.tag_name().name() == "default-style" { "" } else { at(n, "name").unwrap_or("") };
                    self.styles.insert((at(n, "family").unwrap_or("").into(), k.into()), s);
                }
                "list-style" => {
                    let v = n.children().filter(|l| l.is_element()).map(|l| {
                        let b = l.tag_name().name() == "list-level-style-bullet";
                        let f = at(l, "num-format").unwrap_or("1");
                        let show: u32 = at(l, "display-levels").and_then(|d| d.parse().ok()).unwrap_or(1);
                        (b, if b { at(l, "bullet-char").unwrap_or("•").into() } else { format!("{}|{show}|{}", at(l, "num-prefix").unwrap_or(""), at(l, "num-suffix").unwrap_or("")) }, String::new(), FORMATS.iter().find(|x| x.0 == f).map_or(0, |x| x.1))
                    }).collect();
                    self.lists.insert(at(n, "name").unwrap_or("").into(), v);
                }
                _ => {}
            }
        }
    }
    fn run(&self, n: Node, o: &mut Props) {
        let mut put = |k: &str, v: Value| { o.insert(k.into(), v); };
        let font = |k: &str, f: &str| at(n, k).map(|f| self.fonts.get(f).cloned().unwrap_or(f.into())).or(at(n, f).map(|f| f.trim_matches(['\'', '"']).into()));
        let mut m = Props::new();
        if let Some(f) = font("font-name", "font-family") { m.insert("latin".into(), json!(f)); }
        if let Some(f) = font("font-name-asian", "font-family-asian") { for k in ["hangul", "hanja", "japanese", "other", "symbol", "user"] { m.insert(k.into(), json!(f)); } }
        if !m.is_empty() { put("fonts", Value::Object(m)) }
        if let Some(s) = at(n, "font-size-asian").or(at(n, "font-size")).and_then(len) { put("size", json!(s)) }
        if let Some(w) = at(n, "font-weight-asian").or(at(n, "font-weight")) { put("bold", json!(w == "bold" || w.parse::<u32>().is_ok_and(|w| w >= 600))) }
        if let Some(w) = at(n, "font-style-asian").or(at(n, "font-style")) { put("italic", json!(w != "normal")) }
        if let Some(c) = at(n, "color") { put("color", json!(c)) }
        if let Some(c) = at(n, "background-color").filter(|c| c.starts_with('#')) { put("shade", json!(c)) }
        if let Some(u) = at(n, "text-underline-style") { put("underline", json!(if u == "none" { "none" } else { "bottom" })) }
        if let Some(u) = at(n, "text-line-through-style") { put("strike", json!(u != "none")) }
        if let Some(p) = at(n, "text-position") { if p.starts_with("super") || p.starts_with(|c: char| c.is_ascii_digit()) && !p.starts_with('0') { put("super", json!(true)) } else if p.starts_with("sub") || p.starts_with('-') { put("sub", json!(true)) } }
        if let Some(s) = at(n, "letter-spacing").and_then(len) { put("spacing", json!((s * 10.0).round())) }
        if let Some(s) = at(n, "text-scale").and_then(|s| s.trim_end_matches('%').parse::<f64>().ok()) { put("ratio", json!(s)) }
    }
    fn style(&self, family: &str, name: &str) -> Sty {
        let mut chain = vec![];
        let mut k = name.to_string();
        while let Some(s) = self.styles.get(&(family.to_string(), k.clone())) { chain.push(s); if s.parent.is_empty() || chain.len() > 12 { break } k = s.parent.clone() }
        let mut o = self.styles.get(&(family.to_string(), String::new())).cloned().unwrap_or_default();
        for s in chain.iter().rev() { o.r.extend(s.r.clone()); o.p.extend(s.p.clone()) }
        if let Some(s) = chain.first() { (o.brk, o.border, o.valign, o.w, o.h, o.master) = (s.brk, s.border.clone(), s.valign, s.w, s.h, s.master) }
        o
    }
    fn blocks(&mut self, n: Node<'a, 'a>) {
        for c in n.children() {
            match c.tag_name().name() {
                "p" | "h" => self.para(c),
                "list" => {
                    let s = at(c, "style-name").map(String::from).or(self.list.last().map(|l| l.0.clone())).unwrap_or_default();
                    self.list.push((s, false));
                    for i in c.children().filter(|i| i.is_element()) { self.list.last_mut().unwrap().1 = i.tag_name().name() == "list-item"; self.blocks(i) }
                    self.list.pop();
                }
                "table" => self.table(c),
                "section" | "table-of-content" | "index-body" | "index-title" | "alphabetical-index" => self.blocks(c),
                "frame" | "custom-shape" => self.inline(n, &Props::new()),
                _ => {}
            }
        }
    }
    fn para(&mut self, n: Node<'a, 'a>) {
        let st = self.style("paragraph", at(n, "style-name").unwrap_or("Standard"));
        let mut p = st.p.clone();
        let level = if n.tag_name().name() == "h" { at(n, "outline-level").and_then(|l| l.parse::<usize>().ok()).map(|l| l.clamp(1, 7)) } else { None };
        if let Some((name, true)) = self.list.last().cloned() {
            let l = self.list.len() - 1;
            self.list.last_mut().unwrap().1 = false;
            if let Some(v) = self.lists.get(&name).filter(|v| v.len() > l) {
                if v[l].0 { p.insert("bullet".into(), json!(match v[l].1.chars().next() { Some('▪' | '■' | '\u{E00C}') => "■", Some('○' | '◦' | 'o') => "○", Some('-' | '–') => "-", _ => "●" })); } else {
                    let f: Vec<Value> = (0..7).map(|k| v.get(k).filter(|x| !x.0).map_or(json!([format!("^{}.", k + 1), 0]), |x| { let q: Vec<&str> = x.1.split('|').collect(); let show: usize = q[1].parse().unwrap_or(1); json!([format!("{}{}{}", q[0], (k + 2 - show.min(k + 1)..=k + 1).map(|i| format!("^{i}")).collect::<Vec<_>>().join("."), q[2]), x.3]) })).collect();
                    p.insert("number_format".into(), json!(f));
                }
                p.insert("level".into(), json!(l.min(6)));
                p.insert("left".into(), json!(20.0 * (l + 1) as f64));
                p.insert("indent".into(), json!(-18.0));
            }
        }
        let s = level.map_or(0, |l| self.b.style(&format!("개요 {l}")));
        self.b.open(s, &Value::Object(p));
        if st.brk { self.b.para().brk = 4 }
        let base = self.b.para().end_cs;
        let cs = self.b.cs(if level.is_some() { 0 } else { base }, &Value::Object(st.r.clone()));
        self.b.para().end_cs = cs;
        self.inline(n, &Props::new());
        self.b.close();
    }
    fn inline(&mut self, n: Node<'a, 'a>, look: &Props) {
        let v = Value::Object(look.clone());
        for c in n.children() {
            if c.is_text() {
                // Runs of blanks are one blank.
                let t = c.text().unwrap_or("");
                let mut s = String::new();
                let start = self.b.para().text.last().is_none_or(|u| u.c == ' ');
                let mut gap = start;
                for ch in t.chars() { if ch.is_ascii_whitespace() { if !gap { s.push(' ') } gap = true } else { s.push(ch); gap = false } }
                self.b.words(&s, &v);
                continue;
            }
            match c.tag_name().name() {
                "span" => { let mut l = look.clone(); l.extend(self.style("text", at(c, "style-name").unwrap_or("")).r); self.inline(c, &l) }
                "s" => { let k: usize = at(c, "c").and_then(|c| c.parse().ok()).unwrap_or(1); self.b.words(&" ".repeat(k.min(2000)), &v) }
                "tab" => self.b.words("\t", &v), "line-break" => self.b.words("\n", &v), "soft-hyphen" => self.b.words("\u{AD}", &v),
                "a" => {
                    let u = at(c, "href").unwrap_or("").to_string();
                    let id = 2_000_000 + next_rev() as u32;
                    self.b.ctrl(Ctrl::Field(Field { kind: "%hlk".into(), command: format!("{};1;0;0;", u.replace('\\', "\\\\").replace(':', "\\:").replace(';', "\\;")), id, ..Default::default() }));
                    self.inline(c, look);
                    self.b.ctrl(Ctrl::FieldEnd(id));
                }
                "bookmark" | "bookmark-start" => if let Some(k) = at(c, "name") { self.b.ctrl(Ctrl::Bookmark(k.into())) },
                "note" => if let Some(k) = kid(c, "note-body") {
                    let list = std::mem::take(&mut self.list);
                    self.b.enter();
                    self.blocks(k);
                    let l = self.b.leave();
                    self.list = list;
                    self.b.note(at(c, "note-class") == Some("endnote"), l);
                },
                "page-number" => self.b.ctrl(Ctrl::AutoNum { kind: 0, fmt: 0, sup: false, num: 0, before: 0, after: 0 }),
                "page-count" => self.b.ctrl(Ctrl::AutoNum { kind: 6, fmt: 0, sup: false, num: 0, before: 0, after: 0 }),
                "ruby" => { let t = |k: &str| kid(c, k).map(|n| n.descendants().filter_map(|d| d.is_text().then(|| d.text().unwrap_or(""))).collect::<String>()).unwrap_or_default(); self.b.ctrl(Ctrl::Ruby { base: t("ruby-base"), note: t("ruby-text"), pos: 0, ratio: 50, style: 0, align: 1 }) }
                "frame" => self.frame(c),
                "g" => self.inline(c, look),
                "annotation" | "tracked-changes" => {}
                _ => self.inline(c, look),
            }
        }
    }
    fn frame(&mut self, c: Node<'a, 'a>) {
        let (w, h) = (units(at(c, "width")), units(at(c, "height")));
        let desc = kid(c, "desc").or(kid(c, "title")).and_then(|d| d.text()).unwrap_or("");
        if let Some(o) = kid(c, "object") {
            // An equation inside: its own words are written in the annotation.
            let dir = at(o, "href").unwrap_or("").trim_start_matches("./").to_string();
            let s = self.files.get(&format!("{dir}/content.xml")).map(|d| String::from_utf8_lossy(d).to_string());
            let s = s.as_deref().or(None).map(|s| roxmltree::Document::parse(s).ok().map(|x| {
                let a = x.descendants().find(|n| n.tag_name().name() == "annotation" && at(*n, "encoding") == Some("application/x-tex")).and_then(|n| n.text()).map(latex::to_script);
                a.unwrap_or_else(|| x.descendants().find(|n| n.tag_name().name() == "math").map(mathml).unwrap_or_default())
            }).unwrap_or_default());
            if let Some(s) = s.filter(|s| !s.trim().is_empty()) { return self.b.equation(&s) }
        }
        if let Some(d) = c.children().filter(|i| i.tag_name().name() == "image").find_map(|i| self.files.get(at(i, "href")?.trim_start_matches("./"))) { return self.b.picture(d.clone(), w, h, desc) }
        if let Some(t) = kid(c, "text-box") {
            let w = w.unwrap_or(20000);
            let h = h.or(units(at(t, "min-height"))).unwrap_or(5000);
            let list = std::mem::take(&mut self.list);
            self.b.enter();
            self.blocks(t);
            let paras = self.b.leave();
            self.list = list;
            let mut s = object::new_shape(w, h, Geom::Rect { round: 0, pts: [(0, 0), (w, 0), (w, h), (0, h)] });
            s.common.set_inline(1);
            s.common.set_wrap(1);
            s.comp.text = Some(Box::new(TextBox { pad: [283; 4], max: w, paras, ..Default::default() }));
            self.b.ctrl(Ctrl::Shape(Box::new(s)));
        }
    }
    fn table(&mut self, n: Node<'a, 'a>) {
        let mut cols = vec![];
        for c in n.descendants().filter(|c| c.tag_name().name() == "table-column" && c.ancestors().find(|a| a.tag_name().name() == "table") == Some(n)) {
            let k: usize = at(c, "number-columns-repeated").and_then(|k| k.parse().ok()).unwrap_or(1);
            let w = self.style("table-column", at(c, "style-name").unwrap_or("")).w;
            cols.extend(std::iter::repeat_n(w, k.min(200)));
        }
        let mut cells = vec![];
        let rows: Vec<_> = n.descendants().filter(|c| c.tag_name().name() == "table-row" && c.ancestors().find(|a| a.tag_name().name() == "table") == Some(n)).collect();
        for (r, tr) in rows.iter().enumerate() {
            let head = tr.parent().is_some_and(|p| p.tag_name().name() == "table-header-rows");
            let h = self.style("table-row", at(*tr, "style-name").unwrap_or("")).h;
            let mut col = 0u16;
            for c in tr.children().filter(|c| c.is_element()) {
                let num = |k: &str| at(c, k).and_then(|k| k.parse::<u16>().ok()).unwrap_or(1).max(1);
                if c.tag_name().name() == "covered-table-cell" { col += num("number-columns-repeated"); continue }
                if c.tag_name().name() != "table-cell" || col > 200 { continue }
                let st = self.style("table-cell", at(c, "style-name").unwrap_or(""));
                let border = self.b.border(&st.border.unwrap_or(json!({})));
                let mut q = new_cell(r as u16, col, 0, h, border, 0, 0);
                (q.cs, q.rs) = (num("number-columns-spanned"), num("number-rows-spanned").min((rows.len() - r) as u16));
                q.set_valign(st.valign);
                if head { q.set_title(1) }
                let was = std::mem::replace(&mut self.b.width, cols.get(col as usize..(col + q.cs) as usize).map_or(20000, |w| w.iter().sum::<i32>()).max(2000));
                let list = std::mem::take(&mut self.list);
                self.b.enter();
                self.blocks(c);
                q.paras = self.b.leave();
                self.list = list;
                self.b.width = was;
                cells.push(q);
                col += 1;
            }
        }
        let w = self.b.width;
        self.b.table(cells, cols, w);
    }
}
fn para(n: Node, o: &mut Props) {
    let mut put = |k: &str, v: Value| { o.insert(k.into(), v); };
    if let Some(a) = at(n, "text-align") { put("align", json!(match a { "center" => "center", "end" | "right" => "right", "justify" => "justify", _ => "left" })) }
    for (k, t) in [("margin-left", "left"), ("margin-right", "right"), ("text-indent", "indent"), ("margin-top", "before"), ("margin-bottom", "after")] { if let Some(v) = at(n, k).and_then(len) { put(t, json!(v)) } }
    if let Some(l) = at(n, "line-height") {
        if let Some(p) = l.strip_suffix('%').and_then(|p| p.parse::<f64>().ok()) { put("line_spacing", json!((p * 1.3).round())) } else if let Some(v) = len(l) { put("line_spacing_kind", json!("fixed")); put("line_spacing", json!(v)) }
    }
    if at(n, "keep-with-next") == Some("always") { put("keep_next", json!(true)) }
    if let Some(t) = kid(n, "tab-stops") {
        let v: Vec<Value> = t.children().filter_map(|c| Some(json!({ "at": len(at(c, "position")?)?, "kind": match at(c, "type") { Some("right") => "right", Some("center") => "center", Some("char") => "decimal", _ => "left" }, "leader": match at(c, "leader-style") { Some("dotted") => "dot", Some("solid") => "solid", Some("dash") => "dash", _ => "none" } }))).collect();
        if !v.is_empty() { put("tabs", json!(v)) }
    }
}
fn mathml(n: Node) -> String {
    let k: Vec<Node> = n.children().filter(|c| c.is_element()).collect();
    let g = |i: usize| k.get(i).map_or("{}".into(), |c| format!("{{{}}}", mathml(*c)));
    match n.tag_name().name() {
        "mi" | "mn" | "mo" | "mtext" => match n.text().unwrap_or("").trim() { "∑" => "sum".into(), "∫" => "int".into(), "∏" => "prod".into(), "∞" => "inf".into(), "{" => "LBRACE".into(), "}" => "RBRACE".into(), t => t.into() },
        "mfrac" => format!("{} over {}", g(0), g(1)), "msup" => format!("{}^{}", g(0), g(1)), "msub" => format!("{}_{}", g(0), g(1)),
        "msubsup" => format!("{}_{}^{}", g(0), g(1), g(2)), "munderover" => format!("{}_{}^{}", k.first().map(|c| mathml(*c)).unwrap_or_default(), g(1), g(2)),
        "munder" => format!("{}_{}", k.first().map(|c| mathml(*c)).unwrap_or_default(), g(1)), "mover" => format!("{}^{}", g(0), g(1)),
        "msqrt" => format!("sqrt {{{}}}", k.iter().map(|c| mathml(*c)).collect::<Vec<_>>().join(" ")), "mroot" => format!("root {} of {}", g(1), g(0)),
        "mtable" => format!("matrix{{{}}}", k.iter().map(|r| r.children().filter(|c| c.is_element()).map(mathml).collect::<Vec<_>>().join(" & ")).collect::<Vec<_>>().join(" # ")),
        "annotation" | "annotation-xml" => String::new(),
        _ => k.iter().map(|c| mathml(*c)).collect::<Vec<_>>().join(" "),
    }
}
pub fn read(data: &[u8]) -> Result<Document, String> {
    let files = unzip(data)?;
    let get = |n: &str| files.get(n).map(|d| String::from_utf8_lossy(d).to_string()).unwrap_or_else(|| "<x/>".into());
    if files.get("META-INF/manifest.xml").is_some_and(|m| String::from_utf8_lossy(m).contains("encryption-data")) { return Err("this document is locked with a password".into()) }
    let (c, s, m) = (get("content.xml"), get("styles.xml"), get("meta.xml"));
    let bad = |_| "the document is damaged".to_string();
    let (c, s) = (roxmltree::Document::parse(&c).map_err(bad)?, roxmltree::Document::parse(&s).map_err(bad)?);
    let mut r = Reader { b: Build::new(), files: &files, styles: HashMap::new(), fonts: HashMap::new(), lists: HashMap::new(), list: vec![] };
    r.load(s.root_element());
    r.load(c.root_element());
    let mut page = PageDef::default();
    if let Some(l) = s.descendants().find(|n| n.tag_name().name() == "page-layout-properties") {
        let g = |k: &str| units(at(l, k).or(at(l, "margin")));
        if let (Some(w), Some(h)) = (units(at(l, "page-width")), units(at(l, "page-height"))) { page.attr = (w > h) as u32; (page.w, page.h) = (w.min(h), w.max(h)) }
        page.left = g("margin-left").unwrap_or(page.left);
        page.right = g("margin-right").unwrap_or(page.right);
        let has = |k: &str| s.descendants().find(|n| n.tag_name().name() == k).and_then(|n| n.descendants().find_map(|d| units(at(d, "min-height").or(at(d, "height"))))).unwrap_or(0);
        (page.top, page.header) = (g("margin-top").unwrap_or(page.top), has("header-style"));
        (page.bottom, page.footer) = (g("margin-bottom").unwrap_or(page.bottom), has("footer-style"));
    }
    r.b.width = page.size().0 - page.left - page.right;
    let body = c.descendants().find(|n| n.tag_name().name() == "text" && n.parent().is_some_and(|p| p.tag_name().name() == "body")).ok_or("the document is damaged")?;
    r.blocks(body);
    let mut bands = vec![];
    if let Some(p) = s.descendants().find(|n| n.tag_name().name() == "master-page") {
        for (k, foot) in [("header", false), ("footer", true)] {
            if let Some(h) = kid(p, k) { r.b.enter(); r.blocks(h); let v = r.b.leave(); if v.iter().any(|p| !p.is_empty()) { bands.push(Ctrl::Header { foot, apply: 0, paras: v }) } }
        }
    }
    let mut d = r.b.done();
    d.sections[0].def.page = page;
    for h in bands { let p = Arc::make_mut(&mut d.sections[0].paras[0]); let cs = p.cs_at(0); p.insert_ctrl(0, h, cs) }
    if let Ok(x) = roxmltree::Document::parse(&m) {
        let g = |k: &str| x.descendants().find(|n| n.tag_name().name() == k).and_then(|n| n.text()).unwrap_or("").to_string();
        d.meta = Meta { title: g("title"), author: g("initial-creator"), subject: g("subject"), keywords: x.descendants().filter(|n| n.tag_name().name() == "keyword").filter_map(|n| n.text()).collect::<Vec<_>>().join(", "), comments: g("description"), last_author: g("creator"), created: crate::util::time_of(&g("creation-date")), modified: crate::util::time_of(&g("date")), ..Default::default() };
    }
    Ok(d)
}

// --- Writing ---------------------------------------------------------------------------------------------------------

const NS: &str = "xmlns:office=\"urn:oasis:names:tc:opendocument:xmlns:office:1.0\" xmlns:style=\"urn:oasis:names:tc:opendocument:xmlns:style:1.0\" xmlns:text=\"urn:oasis:names:tc:opendocument:xmlns:text:1.0\" xmlns:table=\"urn:oasis:names:tc:opendocument:xmlns:table:1.0\" xmlns:draw=\"urn:oasis:names:tc:opendocument:xmlns:drawing:1.0\" xmlns:fo=\"urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0\" xmlns:svg=\"urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0\" xmlns:xlink=\"http://www.w3.org/1999/xlink\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\" xmlns:meta=\"urn:oasis:names:tc:opendocument:xmlns:meta:1.0\" office:version=\"1.3\"";
fn mm(v: i32) -> String { format!("{:.3}mm", v as f64 / MM) }
fn edge(l: &Line) -> String {
    if l.kind == 0 { return "none".into() }
    format!("{:.2}mm {} {}", LINE_WIDTHS[(l.width as usize).min(15)].max(0.1), match l.kind { 2 | 6 => "dashed", 3 | 7 => "dotted", 8..=11 => "double", _ => "solid" }, color_hex(l.color))
}
struct Writer<'a> {
    doc: &'a Document,
    counted: crate::text::Counted,
    autos: Vec<String>,
    files: Vec<(String, Vec<u8>)>,
    lists: Vec<(bool, u16)>,
    /// Font names in use.
    fonts: Vec<String>,
    notes: usize,
}
impl Writer<'_> {
    /// The number of a style by its words.
    fn auto(&mut self, family: &str, body: String) -> String {
        let n = intern(&mut self.autos, format!("{family}\" {body}"));
        format!("A{}", n + 1)
    }
    fn letters(&mut self, cs: u32) -> String {
        let i = self.doc.info.clone();
        let c = i.cs(cs);
        let (h, l) = (i.font_name(0, c.fonts[0]).to_string(), i.font_name(1, c.fonts[1]).to_string());
        intern(&mut self.fonts, h.clone());
        intern(&mut self.fonts, l.clone());
        let size = c.size as f64 / 100.0;
        let mut o = format!("<style:text-properties style:font-name=\"{}\" style:font-name-asian=\"{}\" fo:font-size=\"{size}pt\" style:font-size-asian=\"{size}pt\" fo:color=\"{}\"", esc(&l), esc(&h), color_hex(c.color));
        if c.bold() == 1 { o += " fo:font-weight=\"bold\" style:font-weight-asian=\"bold\"" }
        if c.italic() == 1 { o += " fo:font-style=\"italic\" style:font-style-asian=\"italic\"" }
        if c.under() != 0 { o += &format!(" style:text-underline-style=\"{}\" style:text-underline-width=\"auto\" style:text-underline-color=\"{}\"", match c.under_kind() { 1 | 5 => "dash", 2 => "dotted", 11 | 12 => "wave", _ => "solid" }, color_hex(c.under_color)) }
        if c.strike() != 0 { o += " style:text-line-through-style=\"solid\"" }
        if c.shade != NO_COLOR { o += &format!(" fo:background-color=\"{}\"", color_hex(c.shade)) }
        if c.sup() == 1 { o += " style:text-position=\"super 58%\"" } else if c.sub() == 1 { o += " style:text-position=\"sub 58%\"" }
        if c.spacing[0] != 0 { o += &format!(" fo:letter-spacing=\"{:.2}pt\"", c.spacing[0] as f64 * size / 100.0) }
        if c.ratio[0] != 100 { o += &format!(" style:text-scale=\"{}%\"", c.ratio[0]) }
        if c.outline() != 0 { o += " style:text-outline=\"true\"" }
        if c.shadow() != 0 { o += " fo:text-shadow=\"1pt 1pt\"" }
        o + "/>"
    }
    fn para_style(&mut self, p: &Para) -> String {
        let i = self.doc.info.clone();
        let s = i.ps(p.ps);
        let list = s.head() >= 2;
        let mut o = format!("<style:paragraph-properties fo:text-align=\"{}\" fo:margin-left=\"{}\" fo:margin-right=\"{}\" fo:text-indent=\"{}\" fo:margin-top=\"{}\" fo:margin-bottom=\"{}\"", ["justify", "start", "end", "center", "justify", "justify"][(s.align() as usize).min(5)], mm(if list { 0 } else { s.left / 2 }), mm(s.right / 2), mm(if list { 0 } else { s.indent / 2 }), mm(s.before / 2), mm(s.after / 2));
        o += &match s.spacing_kind() { 1 => format!(" fo:line-height=\"{}\"", mm(s.spacing / 2)), 3 => format!(" style:line-height-at-least=\"{}\"", mm(s.spacing / 2)), _ => format!(" fo:line-height=\"{}%\"", s.spacing * 100 / 130) };
        if p.brk & 4 != 0 || s.page_before() == 1 { o += " fo:break-before=\"page\"" }
        if s.keep_next() == 1 { o += " fo:keep-with-next=\"always\"" }
        if let Some(b) = i.border(s.border) {
            for (k, n) in [("left", 0), ("right", 1), ("top", 2), ("bottom", 3)] { if b.sides[n].kind > 0 { o += &format!(" fo:border-{k}=\"{}\"", edge(&b.sides[n])) } }
            if let Some(f) = b.fill.solid.as_ref().filter(|f| f.back != NO_COLOR) { o += &format!(" fo:background-color=\"{}\"", color_hex(f.back)) }
        }
        o += ">";
        if let Some(t) = i.tabs.get(s.tab as usize).filter(|t| !t.tabs.is_empty()) {
            o += &format!("<style:tab-stops>{}</style:tab-stops>", t.tabs.iter().map(|t| format!("<style:tab-stop style:position=\"{}\" style:type=\"{}\"{}{}/>", mm(t.at / 2), ["left", "right", "center", "char"][t.kind.min(3) as usize], if t.kind == 3 { " style:char=\".\"" } else { "" }, match t.leader { 0 => "", 3 => " style:leader-style=\"dotted\" style:leader-text=\".\"", 1 => " style:leader-style=\"solid\" style:leader-text=\"_\"", _ => " style:leader-style=\"dash\" style:leader-text=\"-\"" })).collect::<String>());
        }
        o += "</style:paragraph-properties>";
        o += &self.letters(p.end_cs);
        let parent = heading_of(&i, p).map_or("Standard".into(), |h| format!("Heading_20_{h}"));
        self.auto("paragraph", format!("style:parent-style-name=\"{parent}\">{o}"))
    }
    fn blocks(&mut self, l: &[Arc<Para>]) -> String {
        l.iter().map(|p| self.para(p)).collect()
    }
    fn para(&mut self, p: &Para) -> String {
        let info = self.doc.info.clone();
        let (mut before, mut o) = (String::new(), String::new());
        let mut links = vec![];
        let mut i = 0;
        while i < p.len() {
            let u = p.text[i];
            if u.c == OBJ {
                let n = p.ctrl_index(i);
                i += 1;
                match &p.ctrls[n] {
                    Ctrl::Table(t) => before += &self.table(t),
                    Ctrl::Shape(s) => { o += &self.shape(&s.comp, &s.common); if let Some(c) = &s.caption { for q in &c.paras { o += "<text:line-break/>"; o += &esc(&q.plain()) } } }
                    Ctrl::Equation(e) => o += &self.equation(e),
                    Ctrl::Field(f) if f.kind == "%hlk" => { links.push(true); o += &format!("<text:a xlink:type=\"simple\" xlink:href=\"{}\">", esc(&html::field_url(&f.command))) }
                    Ctrl::Field(_) => links.push(false),
                    Ctrl::FieldEnd(_) => if links.pop() == Some(true) { o += "</text:a>" },
                    Ctrl::Note { end, paras, .. } => {
                        self.notes += 1;
                        let b = self.blocks(paras);
                        let k = if *end { "endnote" } else { "footnote" };
                        o += &format!("<text:note text:id=\"n{0}\" text:note-class=\"{k}\"><text:note-citation>{0}</text:note-citation><text:note-body>{b}</text:note-body></text:note>", self.notes);
                    }
                    // The note's own number is written by its class.
                    Ctrl::AutoNum { kind: 1 | 2, .. } => if p.text.get(i).is_some_and(|u| u.c == ' ') { i += 1 },
                    Ctrl::AutoNum { kind: 0, .. } => o += "<text:page-number text:select-page=\"current\">1</text:page-number>",
                    Ctrl::AutoNum { kind: 6, .. } => o += "<text:page-count>1</text:page-count>",
                    Ctrl::AutoNum { .. } => o += &esc(self.counted.autos.get(&(p.rev, n)).map_or("", |s| s)),
                    Ctrl::Bookmark(b) => o += &format!("<text:bookmark text:name=\"{}\"/>", esc(b)),
                    Ctrl::Overlap { text, .. } => o += &esc(text),
                    Ctrl::Ruby { base, note, .. } => o += &format!("<text:ruby><text:ruby-base>{}</text:ruby-base><text:ruby-text>{}</text:ruby-text></text:ruby>", esc(base), esc(note)),
                    _ => {}
                }
                continue;
            }
            let from = i;
            while i < p.len() && p.text[i].c != OBJ && p.text[i].cs == u.cs { i += 1 }
            let mut s = String::new();
            let mut gap = from == 0;
            for x in &p.text[from..i] {
                if x.c == ' ' { s += if gap { "<text:s/>" } else { " " }; gap = true; continue }
                gap = false;
                match x.c { TAB => s += "<text:tab/>", LINE => s += "<text:line-break/>", HYPHEN => s += "\u{AD}", FWSP => s.push(NBSP), c if c < ' ' => {} '&' => s += "&amp;", '<' => s += "&lt;", '>' => s += "&gt;", c => s.push(c) }
            }
            if u.cs == p.end_cs { o += &s; continue }
            let body = self.letters(u.cs);
            let k = self.auto("text", format!(">{body}"));
            o += &format!("<text:span text:style-name=\"{k}\">{s}</text:span>");
        }
        while let Some(l) = links.pop() { if l { o += "</text:a>" } }
        if !before.is_empty() && o.trim().is_empty() { return before }
        let k = self.para_style(p);
        let s = info.ps(p.ps);
        let mut x = match heading_of(&info, p) {
            Some(h) => format!("<text:h text:style-name=\"{k}\" text:outline-level=\"{h}\">{o}</text:h>"),
            None => format!("<text:p text:style-name=\"{k}\">{o}</text:p>"),
        };
        if let Some(l) = list_of(self.doc, &s) {
            let l = intern(&mut self.lists, l) + 1;
            let lv = s.level() as usize;
            x = format!("<text:list xml:id=\"l{}\" text:style-name=\"L{l}\" text:continue-numbering=\"true\"><text:list-item>{}{x}{}</text:list-item></text:list>", next_rev(), "<text:list><text:list-item>".repeat(lv), "</text:list-item></text:list>".repeat(lv));
        }
        before + &x
    }
    fn shape(&mut self, c: &Comp, k: &ObjCommon) -> String {
        let size = format!("svg:width=\"{}\" svg:height=\"{}\"", mm(k.w), mm(k.h));
        if let Some(t) = c.text.as_ref().filter(|_| !matches!(c.geom, Geom::Picture(_) | Geom::Group(_))) {
            let b = self.blocks(&t.paras);
            let line = if c.line.kind() > 0 { format!("{} solid {}", mm(c.line.width.max(28)), color_hex(c.line.color)) } else { "none".into() };
            let fill = c.fill.solid.as_ref().filter(|f| f.back != NO_COLOR).map_or(String::new(), |f| format!(" fo:background-color=\"{}\"", color_hex(f.back)));
            let s = self.auto("graphic", format!("style:parent-style-name=\"Frame\"><style:graphic-properties fo:border=\"{line}\" fo:padding=\"1mm\"{fill} draw:auto-grow-height=\"false\" style:vertical-pos=\"bottom\" style:vertical-rel=\"baseline\"/>"));
            return format!("<draw:frame draw:style-name=\"{s}\" text:anchor-type=\"as-char\" {size}><draw:text-box>{b}</draw:text-box></draw:frame>");
        }
        let data = match &c.geom {
            Geom::Picture(p) => self.doc.bin(p.bin).and_then(|b| if matches!(b.ext.as_str(), "png" | "jpg" | "jpeg" | "gif" | "bmp") { Some((b.ext.clone(), b.data.to_vec())) } else { crate::picture::for_screen(&b.data, 0, 0, 0).map(|x| (x.0.rsplit('/').next().unwrap_or("png").into(), x.1)) }),
            _ => crate::api::shape_png(self.doc, c, 2.0).map(|d| ("png".to_string(), d)),
        };
        let Some((ext, d)) = data else { return String::new() };
        let n = self.picture(&ext, d);
        let s = self.auto("graphic", "style:parent-style-name=\"Graphics\"><style:graphic-properties style:vertical-pos=\"bottom\" style:vertical-rel=\"baseline\"/>".into());
        format!("<draw:frame draw:style-name=\"{s}\" text:anchor-type=\"as-char\" {size}><draw:image xlink:href=\"{n}\" xlink:type=\"simple\" xlink:show=\"embed\" xlink:actuate=\"onLoad\"/><svg:desc>{}</svg:desc></draw:frame>", esc(&k.desc))
    }
    fn picture(&mut self, ext: &str, d: Vec<u8>) -> String {
        if let Some(f) = self.files.iter().find(|f| f.1 == d) { return f.0.clone() }
        let n = format!("Pictures/p{}.{ext}", self.files.len() + 1);
        self.files.push((n.clone(), d));
        n
    }
    fn equation(&mut self, e: &Equation) -> String {
        let tex = latex::from_script(&e.script);
        let n = format!("Object {}", self.files.len() + 1);
        let d = format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?><math xmlns=\"http://www.w3.org/1998/Math/MathML\"><semantics><mrow>{}</mrow><annotation encoding=\"application/x-tex\">{}</annotation></semantics></math>", mml(&tex), esc(&tex));
        self.files.push((format!("{n}/content.xml"), d.into_bytes()));
        let s = self.auto("graphic", "style:parent-style-name=\"Formula\"><style:graphic-properties style:vertical-pos=\"middle\" style:vertical-rel=\"text\"/>".into());
        format!("<draw:frame draw:style-name=\"{s}\" text:anchor-type=\"as-char\" svg:width=\"{}\" svg:height=\"{}\"><draw:object xlink:href=\"./{n}\" xlink:type=\"simple\" xlink:show=\"embed\" xlink:actuate=\"onLoad\"/></draw:frame>", mm(e.common.w.max(500)), mm(e.common.h.max(500)))
    }
    fn table(&mut self, t: &Table) -> String {
        let info = self.doc.info.clone();
        let cap = |s: &mut Self, top: bool| t.caption.as_ref().filter(|c| (c.side == 2) == top).map(|c| s.blocks(&c.paras)).unwrap_or_default();
        let mut o = cap(self, true);
        let ts = self.auto("table", format!("><style:table-properties style:width=\"{}\" table:align=\"left\" fo:margin-top=\"1mm\" fo:margin-bottom=\"1mm\"/>", mm(t.common.w)));
        o += &format!("<table:table table:style-name=\"{ts}\">");
        for w in t.col_widths() { let s = self.auto("table-column", format!("><style:table-column-properties style:column-width=\"{}\"/>", mm(w))); o += &format!("<table:table-column table:style-name=\"{s}\"/>") }
        let hs = t.row_heights();
        let titles = (0..t.rows).take_while(|r| t.cells.iter().any(|c| c.row == *r && c.title() == 1)).count() as u16;
        for r in 0..t.rows {
            if r == 0 && titles > 0 { o += "<table:table-header-rows>" }
            let s = self.auto("table-row", format!("><style:table-row-properties style:min-row-height=\"{}\"/>", mm(hs[r as usize])));
            o += &format!("<table:table-row table:style-name=\"{s}\">");
            for k in 0..t.cols {
                let Some(c) = t.at(r, k).map(|n| &t.cells[n]).filter(|c| (c.row, c.col) == (r, k)) else { o += "<table:covered-table-cell/>"; continue };
                let mut p = String::new();
                if let Some(b) = info.border(c.border) {
                    for (k, n) in [("left", 0), ("right", 1), ("top", 2), ("bottom", 3)] { p += &format!(" fo:border-{k}=\"{}\"", edge(&b.sides[n])) }
                    if let Some(f) = b.fill.solid.as_ref().filter(|f| f.back != NO_COLOR) { p += &format!(" fo:background-color=\"{}\"", color_hex(f.back)) }
                }
                let q = t.pad_of(c);
                let s = self.auto("table-cell", format!("><style:table-cell-properties{p} style:vertical-align=\"{}\" fo:padding-left=\"{}\" fo:padding-right=\"{}\" fo:padding-top=\"{}\" fo:padding-bottom=\"{}\"/>", ["top", "middle", "bottom"][(c.valign() as usize).min(2)], mm(q[0]), mm(q[1]), mm(q[2]), mm(q[3])));
                let b = self.blocks(&c.paras);
                o += &format!("<table:table-cell table:style-name=\"{s}\" office:value-type=\"string\"{}{}>{b}</table:table-cell>", if c.cs > 1 { format!(" table:number-columns-spanned=\"{}\"", c.cs) } else { String::new() }, if c.rs > 1 { format!(" table:number-rows-spanned=\"{}\"", c.rs) } else { String::new() });
            }
            o += "</table:table-row>";
            if titles > 0 && r + 1 == titles { o += "</table:table-header-rows>" }
        }
        o + "</table:table>" + &cap(self, false)
    }
}
/// Presentation of an equation: enough for programs that show it without reading its own words.
fn mml(t: &str) -> String {
    fn part(c: &[char], i: &mut usize) -> String {
        while c.get(*i) == Some(&' ') { *i += 1 }
        let Some(k) = c.get(*i).copied() else { return "<mrow/>".into() };
        *i += 1;
        if k == '{' { return format!("<mrow>{}</mrow>", row(c, i, '}')) }
        if k != '\\' { let t = esc(&k.to_string()); return if k.is_ascii_digit() { format!("<mn>{t}</mn>") } else if k.is_alphabetic() { format!("<mi>{t}</mi>") } else { format!("<mo>{t}</mo>") } }
        let from = *i;
        while c.get(*i).is_some_and(|c| c.is_ascii_alphabetic()) { *i += 1 }
        if from == *i { *i += 1 }
        let w: String = c[from..(*i).min(c.len())].iter().collect();
        match w.as_str() {
            "frac" => { let a = part(c, i); format!("<mfrac>{a}{}</mfrac>", part(c, i)) }
            "sqrt" => if c.get(*i) == Some(&'[') { *i += 1; let d = row(c, i, ']'); format!("<mroot>{}<mrow>{d}</mrow></mroot>", part(c, i)) } else { format!("<msqrt>{}</msqrt>", part(c, i)) },
            "mathrm" | "mathbf" | "mathit" | "text" => part(c, i),
            "left" | "right" => { while c.get(*i) == Some(&' ') { *i += 1 } let mut k = c.get(*i).copied().unwrap_or('.'); *i += 1; if k == '\\' { k = c.get(*i).copied().unwrap_or('|'); *i += 1 } if k == '.' { String::new() } else { format!("<mo>{}</mo>", esc(&k.to_string())) } }
            "begin" => {
                while c.get(*i).is_some_and(|c| *c != '}') { *i += 1 }
                *i += 1;
                let mut o = "<mtable><mtr><mtd>".to_string();
                while *i < c.len() {
                    let s: String = c[*i..(*i + 5).min(c.len())].iter().collect();
                    if s.starts_with("\\end{") { while c.get(*i).is_some_and(|c| *c != '}') { *i += 1 } *i += 1; break }
                    if s.starts_with("\\\\") { *i += 2; o += "</mtd></mtr><mtr><mtd>" } else if s.starts_with('&') { *i += 1; o += "</mtd><mtd>" } else if s.starts_with(' ') { *i += 1 } else { o += &part(c, i) }
                }
                o + "</mtd></mtr></mtable>"
            }
            "," | " " => "<mspace width=\"0.2em\"/>".into(),
            w => { let s = docx::symbol(w); if s.chars().count() > 1 || s.chars().all(|c| c.is_alphabetic()) { format!("<mi>{}</mi>", esc(&s)) } else { format!("<mo>{}</mo>", esc(&s)) } }
        }
    }
    fn row(c: &[char], i: &mut usize, stop: char) -> String {
        let mut v: Vec<String> = vec![];
        while *i < c.len() {
            if c[*i] == stop { *i += 1; break }
            if c[*i] == ' ' { *i += 1; continue }
            if matches!(c[*i], '^' | '_') {
                let k = c[*i];
                *i += 1;
                let b = v.pop().unwrap_or("<mrow/>".into());
                let x = part(c, i);
                if matches!(c.get(*i), Some('^' | '_')) && c[*i] != k { *i += 1; let y = part(c, i); let (lo, hi) = if k == '_' { (x, y) } else { (y, x) }; v.push(format!("<msubsup>{b}{lo}{hi}</msubsup>")) } else { v.push(if k == '^' { format!("<msup>{b}{x}</msup>") } else { format!("<msub>{b}{x}</msub>") }) }
                continue;
            }
            v.push(part(c, i));
        }
        v.concat()
    }
    row(&t.chars().collect::<Vec<_>>(), &mut 0, '\0')
}
pub fn write(doc: &Document) -> Result<Vec<u8>, String> {
    let mut w = Writer { doc, counted: crate::count::count(doc), autos: vec![], files: vec![], lists: vec![], fonts: vec![], notes: 0 };
    let mut body = String::new();
    let (mut head, mut foot) = (String::new(), String::new());
    for (n, s) in doc.sections.iter().enumerate() {
        for (k, p) in s.paras.iter().enumerate() {
            let mut p = (**p).clone();
            if n > 0 && k == 0 { p.brk |= 4 }
            body += &w.para(&p);
        }
    }
    // The bands of the first section hold for the page style.
    let autos = std::mem::take(&mut w.autos);
    for p in &doc.sections[0].paras {
        for c in &p.ctrls {
            match c {
                Ctrl::Header { foot: f, apply, paras } if *apply != 1 => { let b = w.blocks(paras); if *f { foot = b } else { head = b } }
                Ctrl::PageNum { pos, dash, .. } if *pos > 0 => {
                    let low = matches!(pos, 4..=6 | 8 | 10);
                    let a = match pos { 1 | 4 => "start", 2 | 5 => "center", _ => "end" };
                    let k = w.auto("paragraph", format!("style:parent-style-name=\"Standard\"><style:paragraph-properties fo:text-align=\"{a}\"/>"));
                    let d = if *dash > 0 { ("- ", " -") } else { ("", "") };
                    let b = format!("<text:p text:style-name=\"{k}\">{}<text:page-number text:select-page=\"current\">1</text:page-number>{}</text:p>", d.0, d.1);
                    if low { foot += &b } else { head += &b }
                }
                _ => {}
            }
        }
    }
    let bands = std::mem::replace(&mut w.autos, autos);
    let css = |v: &[String]| v.iter().enumerate().map(|(i, s)| { let f = s.split_once("\" ").unwrap(); format!("<style:style style:name=\"A{}\" style:family=\"{}\" {}</style:style>", i + 1, f.0, f.1) }).collect::<String>();
    let base = w.letters(doc.info.styles.first().map_or(0, |s| s.cs as u32));
    let g = &doc.sections[0].def.page;
    let (pw, ph) = g.size();
    let faces: String = w.fonts.iter().map(|f| format!("<style:font-face style:name=\"{0}\" svg:font-family=\"'{0}'\"/>", esc(f))).collect();
    let mut lists = String::new();
    for (i, (bullet, id)) in w.lists.iter().enumerate() {
        lists += &format!("<text:list-style style:name=\"L{}\">", i + 1);
        for l in 0..7usize {
            let pos = format!("<style:list-level-properties text:list-level-position-and-space-mode=\"label-alignment\"><style:list-level-label-alignment text:label-followed-by=\"listtab\" text:list-tab-stop-position=\"{0}mm\" fo:text-indent=\"-6mm\" fo:margin-left=\"{0}mm\"/></style:list-level-properties>", 7 * (l + 1));
            if *bullet { lists += &format!("<text:list-level-style-bullet text:level=\"{}\" text:bullet-char=\"{}\">{pos}</text:list-level-style-bullet>", l + 1, doc.info.bullets.get((*id as usize).wrapping_sub(1)).and_then(|b| char::from_u32(b.ch)).unwrap_or('●')) } else {
                let x = doc.info.numberings.get((*id as usize).wrapping_sub(1)).and_then(|n| n.levels.get(l));
                let f = x.map_or(format!("^{}.", l + 1), |x| x.format.clone());
                let (a, z) = (f.find('^').unwrap_or(0), f.rfind('^').map_or(f.len(), |z| (z + 2).min(f.len())));
                let k = x.map_or(0, |x| x.look.attr >> 5 & 15);
                lists += &format!("<text:list-level-style-number text:level=\"{}\" style:num-prefix=\"{}\" style:num-suffix=\"{}\" style:num-format=\"{}\" text:display-levels=\"{}\">{pos}</text:list-level-style-number>", l + 1, esc(&f[..a]), esc(&f[z..]), FORMATS.iter().find(|f| f.1 == k).map_or("1", |f| f.0), f.matches('^').count().clamp(1, l + 1));
            }
        }
        lists += "</text:list-style>";
    }
    let xml = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n";
    let content = format!("{xml}<office:document-content {NS}><office:font-face-decls>{faces}</office:font-face-decls><office:automatic-styles>{}{lists}</office:automatic-styles><office:body><office:text>{body}</office:text></office:body></office:document-content>", css(&w.autos));
    let band = |k: &str, h: i32| format!("<style:{k}-style><style:header-footer-properties fo:min-height=\"{}\"/></style:{k}-style>", mm(h.max(283)));
    let headings: String = (1..=6).map(|h| format!("<style:style style:name=\"Heading_20_{h}\" style:display-name=\"Heading {h}\" style:family=\"paragraph\" style:parent-style-name=\"Standard\" style:default-outline-level=\"{h}\"/>")).collect();
    let styles = format!("{xml}<office:document-styles {NS}><office:font-face-decls>{faces}</office:font-face-decls><office:styles><style:default-style style:family=\"paragraph\"><style:paragraph-properties style:tab-stop-distance=\"14mm\"/>{base}</style:default-style><style:style style:name=\"Standard\" style:family=\"paragraph\"/>{headings}<style:style style:name=\"Frame\" style:family=\"graphic\"/><style:style style:name=\"Graphics\" style:family=\"graphic\"/><style:style style:name=\"Formula\" style:family=\"graphic\"/></office:styles><office:automatic-styles>{}<style:page-layout style:name=\"P\"><style:page-layout-properties fo:page-width=\"{}\" fo:page-height=\"{}\" style:print-orientation=\"{}\" fo:margin-left=\"{}\" fo:margin-right=\"{}\" fo:margin-top=\"{}\" fo:margin-bottom=\"{}\"/>{}{}</style:page-layout></office:automatic-styles><office:master-styles><style:master-page style:name=\"Standard\" style:page-layout-name=\"P\">{}{}</style:master-page></office:master-styles></office:document-styles>",
        css(&bands), mm(pw), mm(ph), if pw > ph { "landscape" } else { "portrait" }, mm(g.left), mm(g.right), mm(if head.is_empty() { g.top + g.header } else { g.top }), mm(if foot.is_empty() { g.bottom + g.footer } else { g.bottom }), if head.is_empty() { String::new() } else { band("header", g.header) }, if foot.is_empty() { String::new() } else { band("footer", g.footer) },
        if head.is_empty() { String::new() } else { format!("<style:header>{head}</style:header>") }, if foot.is_empty() { String::new() } else { format!("<style:footer>{foot}</style:footer>") });
    let m = &doc.meta;
    let meta = format!("{xml}<office:document-meta {NS}><office:meta><dc:title>{}</dc:title><dc:subject>{}</dc:subject><meta:initial-creator>{}</meta:initial-creator><dc:description>{}</dc:description><meta:keyword>{}</meta:keyword></office:meta></office:document-meta>", esc(&m.title), esc(&m.subject), esc(&m.author), esc(&m.comments), esc(&m.keywords));
    let mut files: Vec<(String, Vec<u8>)> = vec![("mimetype".into(), b"application/vnd.oasis.opendocument.text".to_vec()), ("content.xml".into(), content.into_bytes()), ("styles.xml".into(), styles.into_bytes()), ("meta.xml".into(), meta.into_bytes())];
    let mut man = "<manifest:file-entry manifest:full-path=\"/\" manifest:version=\"1.3\" manifest:media-type=\"application/vnd.oasis.opendocument.text\"/>".to_string();
    for n in ["content.xml", "styles.xml", "meta.xml"] { man += &format!("<manifest:file-entry manifest:full-path=\"{n}\" manifest:media-type=\"text/xml\"/>") }
    for (n, _) in &w.files {
        if let Some(d) = n.strip_suffix("content.xml") { man += &format!("<manifest:file-entry manifest:full-path=\"{d}\" manifest:media-type=\"application/vnd.oasis.opendocument.formula\"/><manifest:file-entry manifest:full-path=\"{n}\" manifest:media-type=\"text/xml\"/>") } else { man += &format!("<manifest:file-entry manifest:full-path=\"{n}\" manifest:media-type=\"image/{}\"/>", n.rsplit('.').next().unwrap_or("png").replace("jpg", "jpeg")) }
    }
    files.extend(w.files);
    files.push(("META-INF/manifest.xml".into(), format!("{xml}<manifest:manifest xmlns:manifest=\"urn:oasis:names:tc:opendocument:xmlns:manifest:1.0\" manifest:version=\"1.3\">{man}</manifest:manifest>").into_bytes()));
    zip(files, true)
}
