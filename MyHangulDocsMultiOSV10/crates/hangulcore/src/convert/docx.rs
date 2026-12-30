//! Word documents.
use super::epub::{join, unzip, zip};
use super::*;
use crate::edit::table::new_cell;
use crate::util::esc;
use roxmltree::Node;

const W: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
fn kid<'a>(n: Node<'a, 'a>, name: &str) -> Option<Node<'a, 'a>> { n.children().find(|c| c.tag_name().name() == name) }
fn val<'a>(n: Node<'a, 'a>, name: &str) -> Option<&'a str> { at(kid(n, name)?, "val") }
fn at<'a>(n: Node<'a, 'a>, name: &str) -> Option<&'a str> { n.attributes().find(|a| a.name() == name).map(|a| a.value()) }
fn on(n: Node, name: &str) -> Option<bool> { kid(n, name).map(|k| !matches!(at(k, "val"), Some("0" | "false" | "none" | "off"))) }
fn num(s: Option<&str>) -> Option<f64> { s?.parse().ok() }

type Props = serde_json::Map<String, Value>;
#[derive(Clone, Default)]
struct Sty { based: String, name: String, r: Props, p: Props }
struct Reader<'a> {
    b: Build,
    files: &'a HashMap<String, Vec<u8>>,
    rels: HashMap<String, String>,
    styles: HashMap<String, Sty>,
    base: Sty,
    /// List number and level → (bullet, text, format).
    lists: HashMap<(String, u32), (bool, String, u32)>,
    notes: HashMap<(bool, String), Node<'a, 'a>>,
    themes: HashMap<String, String>,
}
const FORMATS: [(&str, u32); 9] = [("decimal", 0), ("decimalEnclosedCircle", 1), ("upperRoman", 2), ("lowerRoman", 3), ("upperLetter", 4), ("lowerLetter", 5), ("ganada", 8), ("chosung", 10), ("koreanDigital", 12)];

impl<'a> Reader<'a> {
    fn color(&self, n: Node, name: &str) -> Option<String> {
        let c = at(n, name)?;
        if let Some(t) = at(n, "themeColor").and_then(|t| self.themes.get(t)).filter(|_| at(n, "themeTint").is_none() && at(n, "themeShade").is_none()) { return Some(t.clone()) }
        (c.len() == 6).then(|| format!("#{}", c.to_lowercase()))
    }
    fn run_props(&self, n: Node, o: &mut Props) {
        let mut put = |k: &str, v: Value| { o.insert(k.into(), v); };
        for (t, k) in [("b", "bold"), ("i", "italic"), ("strike", "strike"), ("emboss", "emboss"), ("imprint", "engrave")] { if let Some(b) = on(n, t) { put(k, json!(b)) } }
        if let Some(b) = on(n, "shadow") { put("shadow", json!(b as u32)) }
        if let Some(b) = on(n, "outline") { put("outline", json!(b as u32)) }
        if let Some(u) = kid(n, "u") { put("underline", json!(if at(u, "val") == Some("none") { "none" } else { "bottom" })); if let Some(c) = self.color(u, "color") { put("underline_color", json!(c)) } }
        if let Some(s) = num(val(n, "sz")) { put("size", json!(s / 2.0)) }
        if let Some(c) = kid(n, "color").and_then(|c| self.color(c, "val")) { put("color", json!(c)) }
        if let Some(h) = val(n, "highlight") { if let Some(c) = html::css_color(&h.to_lowercase().replace("dark", "")) { put("shade", json!(c)) } }
        if let Some(c) = kid(n, "shd").and_then(|c| self.color(c, "fill")) { put("shade", json!(c)) }
        match val(n, "vertAlign") { Some("superscript") => put("super", json!(true)), Some("subscript") => put("sub", json!(true)), _ => {} }
        if let Some(s) = num(val(n, "spacing")) { put("spacing", json!((s / 20.0 / 10.0 * 100.0).round())) }
        if let Some(s) = num(val(n, "w")) { put("ratio", json!(s)) }
        if let Some(f) = kid(n, "rFonts") {
            let mut m = Props::new();
            if let Some(e) = at(f, "eastAsia") { for k in ["hangul", "hanja", "japanese", "other", "symbol", "user"] { m.insert(k.into(), json!(e)); } }
            if let Some(e) = at(f, "ascii").or(at(f, "hAnsi")) { m.insert("latin".into(), json!(e)); }
            if !m.is_empty() { put("fonts", Value::Object(m)) }
        }
    }
    fn para_props(&self, n: Node, o: &mut Props) {
        let mut put = |k: &str, v: Value| { o.insert(k.into(), v); };
        if let Some(a) = val(n, "jc") { put("align", json!(match a { "center" => "center", "right" | "end" => "right", "both" => "justify", "distribute" => "distribute", _ => "left" })) }
        if let Some(i) = kid(n, "ind") {
            let g = |a: &str, b: &str| num(at(i, a).or(at(i, b))).map(|v| v / 20.0);
            if let Some(v) = g("left", "start") { put("left", json!(v)) }
            if let Some(v) = g("right", "end") { put("right", json!(v)) }
            if let Some(v) = g("firstLine", "") { put("indent", json!(v)) }
            if let Some(v) = g("hanging", "") { put("indent", json!(-v)) }
        }
        if let Some(s) = kid(n, "spacing") {
            if let Some(v) = num(at(s, "before")) { put("before", json!(v / 20.0)) }
            if let Some(v) = num(at(s, "after")) { put("after", json!(v / 20.0)) }
            if let Some(v) = num(at(s, "line")) {
                match at(s, "lineRule") { Some("exact") => { put("line_spacing_kind", json!("fixed")); put("line_spacing", json!(v / 20.0)) } Some("atLeast") => { put("line_spacing_kind", json!("atleast")); put("line_spacing", json!(v / 20.0)) }
                    // One line there is about 1.3 letters high.
                    _ => put("line_spacing", json!((v / 240.0 * 130.0).round())) }
            }
        }
        for (t, k) in [("keepNext", "keep_next"), ("keepLines", "keep_lines"), ("pageBreakBefore", "page_before"), ("widowControl", "widow")] { if let Some(b) = on(n, t) { put(k, json!(b)) } }
        if let Some(b) = kid(n, "pBdr") {
            let mut m = Props::new();
            for k in ["left", "right", "top", "bottom"] { if let Some(l) = kid(b, k) { m.insert(k.into(), self.line(l)); } }
            put("border", Value::Object(m));
        }
        if let Some(c) = kid(n, "shd").and_then(|c| self.color(c, "fill")) { let mut b = o.get("border").cloned().unwrap_or(json!({})); b["fill"] = json!({ "color": c }); o.insert("border".into(), b); }
        if let Some(t) = kid(n, "tabs") {
            let v: Vec<Value> = t.children().filter(|c| c.is_element() && at(*c, "val") != Some("clear")).filter_map(|c| Some(json!({ "at": num(at(c, "pos"))? / 20.0, "kind": match at(c, "val") { Some("right" | "end") => "right", Some("center") => "center", Some("decimal") => "decimal", _ => "left" }, "leader": match at(c, "leader") { Some("dot" | "middleDot") => "dot", Some("hyphen") => "dash", Some("underscore") => "solid", _ => "none" } }))).collect();
            o.insert("tabs".into(), json!(v));
        }
    }
    fn line(&self, l: Node) -> Value {
        let k = match at(l, "val").unwrap_or("single") { "nil" | "none" => "none", "dotted" => "dot", "dashed" | "dashSmallGap" => "dash", "dotDash" => "dashdot", "double" => "double", "triple" => "triple", "wave" => "wave", _ => "solid" };
        json!({ "kind": k, "width": num(at(l, "sz")).unwrap_or(4.0) / 8.0 * 25.4 / 72.0, "color": self.color(l, "color").unwrap_or("#000000".into()) })
    }
    fn style(&self, id: &str) -> Sty {
        let mut chain = vec![];
        let mut k = id.to_string();
        while let Some(s) = self.styles.get(&k) { chain.push(s); if s.based.is_empty() || chain.len() > 12 { break } k = s.based.clone() }
        let mut o = self.base.clone();
        for s in chain.iter().rev() { o.r.extend(s.r.clone()); o.p.extend(s.p.clone()) }
        if let Some(s) = chain.first() { o.name = s.name.clone() }
        o
    }
    fn blocks(&mut self, n: Node<'a, 'a>) {
        for c in n.children() {
            match c.tag_name().name() {
                "p" => self.para(c),
                "tbl" => self.table(c),
                "sdt" => if let Some(k) = kid(c, "sdtContent") { self.blocks(k) },
                "customXml" | "ins" => self.blocks(c),
                _ => {}
            }
        }
    }
    fn para(&mut self, n: Node<'a, 'a>) {
        let pr = kid(n, "pPr");
        let st = self.style(pr.and_then(|p| val(p, "pStyle")).unwrap_or("Normal"));
        let mut p = st.p.clone();
        if let Some(x) = pr { self.para_props(x, &mut p) }
        let name = st.name.to_lowercase();
        let level = name.strip_prefix("heading ").or(name.strip_prefix("제목 ")).and_then(|l| l.trim().parse::<usize>().ok()).or(pr.and_then(|p| num(val(p, "outlineLvl"))).map(|l| l as usize + 1)).filter(|l| *l < 8);
        if let Some(q) = pr.and_then(|p| kid(p, "numPr")) {
            let (id, l) = (val(q, "numId").unwrap_or("0").to_string(), num(val(q, "ilvl")).unwrap_or(0.0) as u32);
            if let Some((bullet, text, fmt)) = self.lists.get(&(id.clone(), l)).cloned() {
                if bullet { p.insert("bullet".into(), json!(match text.chars().next() { Some('\u{F0A7}' | '▪' | '■') => "■", Some('o' | '○') => "○", Some('-' | '–') => "-", _ => "●" })); } else {
                    let f: Vec<Value> = (0..7).map(|k| self.lists.get(&(id.clone(), k)).map_or(json!([format!("^{}.", k + 1), 0]), |x| json!([x.1.replace('%', "^"), x.2]))).collect();
                    let _ = fmt;
                    p.insert("number_format".into(), json!(f));
                }
                p.insert("level".into(), json!(l.min(6)));
                p.entry("left").or_insert(json!(20.0 * (l + 1) as f64));
                p.entry("indent").or_insert(json!(-18.0));
            }
        }
        let s = level.map_or(0, |l| self.b.style(&format!("개요 {l}")));
        self.b.open(s, &Value::Object(p));
        // The style's letters are the paragraph's.
        let base = self.b.para().end_cs;
        let cs = self.b.cs(if level.is_some() { 0 } else { base }, &Value::Object(st.r.clone()));
        self.b.para().end_cs = cs;
        self.runs(n);
        self.b.close();
    }
    fn runs(&mut self, n: Node<'a, 'a>) {
        for c in n.children() {
            match c.tag_name().name() {
                "r" => self.run(c),
                "hyperlink" => {
                    let url = c.attributes().find(|a| a.name() == "id").and_then(|a| self.rels.get(a.value()).cloned()).or(at(c, "anchor").map(|a| format!("#{a}")));
                    match url {
                        Some(u) => { let me = self as *mut Self; let _ = me; let id = 2_000_000 + next_rev() as u32; let e = u.replace('\\', "\\\\").replace(':', "\\:").replace(';', "\\;"); self.b.ctrl(Ctrl::Field(Field { kind: "%hlk".into(), command: format!("{e};1;0;0;"), id, ..Default::default() })); self.runs(c); self.b.ctrl(Ctrl::FieldEnd(id)) }
                        None => self.runs(c),
                    }
                }
                k @ ("ins" | "del" | "moveTo" | "moveFrom") => {
                    let from = self.b.para().len();
                    self.runs(c);
                    let to = self.b.para().len();
                    if to > from {
                        let kind = if k == "ins" || k == "moveTo" { 16 } else { 17 };
                        let id = self.b.change(kind, at(c, "author").unwrap_or(""), at(c, "date").unwrap_or(""));
                        self.b.para().marks.push(Mark { from, to, kind, data: id });
                    }
                }
                "smartTag" | "fldSimple" | "sdtContent" => self.runs(c),
                "sdt" => if let Some(k) = kid(c, "sdtContent") { self.runs(k) },
                "bookmarkStart" => if let Some(b) = at(c, "name").filter(|b| !b.starts_with('_')) { self.b.ctrl(Ctrl::Bookmark(b.into())) },
                "oMath" => { let s = math(c); self.b.equation(&s) }
                "oMathPara" => for m in c.children().filter(|m| m.tag_name().name() == "oMath") { let s = math(m); self.b.equation(&s) },
                _ => {}
            }
        }
    }
    fn run(&mut self, n: Node<'a, 'a>) {
        let mut o = Props::new();
        if let Some(p) = kid(n, "rPr") {
            if let Some(s) = val(p, "rStyle") { if let Some(s) = self.styles.get(s) { o.extend(s.r.clone()) } }
            self.run_props(p, &mut o);
            if on(p, "vanish") == Some(true) { return }
        }
        let v = Value::Object(o);
        for c in n.children() {
            match c.tag_name().name() {
                "t" | "delText" => self.b.words(c.text().unwrap_or(""), &v),
                "tab" => self.b.words("\t", &v),
                "br" => if at(c, "type") == Some("page") { if !self.b.para().is_empty() { self.b.close() } self.b.para().brk = 4 } else { self.b.words("\n", &v) },
                "cr" => self.b.words("\n", &v),
                "noBreakHyphen" => self.b.words("-", &v),
                "sym" => if let Some(k) = at(c, "char").and_then(|k| u32::from_str_radix(k, 16).ok()).and_then(char::from_u32) { self.b.words(&k.to_string(), &v) },
                "footnoteReference" | "endnoteReference" => {
                    let end = c.tag_name().name().starts_with('e');
                    if let Some(k) = self.notes.get(&(end, at(c, "id").unwrap_or("").to_string())).copied() {
                        self.b.enter();
                        self.blocks(k);
                        let mut l = self.b.leave();
                        let p = Arc::make_mut(&mut l[0]);
                        while p.text.first().is_some_and(|u| u.c == ' ') { p.remove(0, 1) }
                        self.b.note(end, l);
                    }
                }
                "drawing" | "pict" => self.drawing(c),
                "AlternateContent" => if let Some(k) = kid(c, "Choice") { for d in k.children().filter(|d| d.is_element()) { self.drawing(d) } },
                _ => {}
            }
        }
    }
    fn drawing(&mut self, n: Node<'a, 'a>) {
        let size = n.descendants().find(|d| d.tag_name().name() == "extent").map(|e| ((num(at(e, "cx")).unwrap_or(0.0) / 127.0) as i32, (num(at(e, "cy")).unwrap_or(0.0) / 127.0) as i32));
        let desc = n.descendants().find(|d| d.tag_name().name() == "docPr").and_then(|d| at(d, "descr")).unwrap_or("");
        let id = n.descendants().find_map(|d| match d.tag_name().name() { "blip" => at(d, "embed"), "imagedata" => at(d, "id"), _ => None });
        if let Some(d) = id.and_then(|i| self.rels.get(i)).and_then(|p| self.files.get(&join("word/document.xml", p))) {
            return self.b.picture(d.clone(), size.map(|s| s.0).filter(|w| *w > 0), size.map(|s| s.1).filter(|w| *w > 0), desc);
        }
        if let Some(t) = n.descendants().find(|d| d.tag_name().name() == "txbxContent") {
            let (w, h) = size.unwrap_or((mm(60), mm(30)));
            self.b.enter();
            self.blocks(t);
            let paras = self.b.leave();
            let mut s = object::new_shape(w.max(500), h.max(500), Geom::Rect { round: 0, pts: [(0, 0), (w, 0), (w, h), (0, h)] });
            s.comp.fill = Fill::color(0xFFFFFF);
            s.common.set_inline(1);
            s.comp.text = Some(Box::new(TextBox { pad: [720, 720, 360, 360], max: w, paras, ..Default::default() }));
            self.b.ctrl(Ctrl::Shape(Box::new(s)));
        }
    }
    fn table(&mut self, n: Node<'a, 'a>) {
        let cols: Vec<i32> = kid(n, "tblGrid").map(|g| g.children().filter(|c| c.tag_name().name() == "gridCol").map(|c| (num(at(c, "w")).unwrap_or(0.0) * 5.0) as i32).collect()).unwrap_or_default();
        let pr = kid(n, "tblPr");
        let borders = pr.and_then(|p| kid(p, "tblBorders"));
        let styled = pr.and_then(|p| val(p, "tblStyle")).is_some();
        let side = |s: &Self, b: Option<Node>, k: &str| b.and_then(|b| kid(b, k)).map(|l| s.line(l));
        let mut cells: Vec<Cell> = vec![];
        let rows: Vec<Node> = n.children().filter(|c| c.tag_name().name() == "tr").collect();
        for (r, tr) in rows.iter().enumerate() {
            let mut col = kid(*tr, "trPr").and_then(|p| num(val(p, "gridBefore"))).unwrap_or(0.0) as u16;
            let h = kid(*tr, "trPr").and_then(|p| num(val(p, "trHeight"))).map_or(0, |h| (h * 5.0) as i32);
            let head = kid(*tr, "trPr").and_then(|p| on(p, "tblHeader")) == Some(true);
            for tc in tr.children().filter(|c| c.tag_name().name() == "tc") {
                let p = kid(tc, "tcPr");
                let span = p.and_then(|p| num(val(p, "gridSpan"))).unwrap_or(1.0).max(1.0) as u16;
                if col + span > 63 { break }
                let merge = p.and_then(|p| kid(p, "vMerge"));
                if merge.is_some_and(|m| at(m, "val") != Some("restart")) {
                    if let Some(c) = cells.iter_mut().rev().find(|c| c.col == col && c.row + c.rs == r as u16) { c.rs += 1; c.h += h }
                    col += span;
                    continue;
                }
                let own = p.and_then(|p| kid(p, "tcBorders"));
                let mut look = Props::new();
                for (k, edge, inner) in [("left", col == 0, "insideV"), ("right", (col + span) as usize >= cols.len(), "insideV"), ("top", r == 0, "insideH"), ("bottom", r + 1 == rows.len(), "insideH")] {
                    let l = side(self, own, k).or_else(|| side(self, borders, if edge { k } else { inner })).unwrap_or_else(|| if styled { json!({ "kind": "solid", "width": 0.12, "color": "#808080" }) } else { json!({ "kind": "none" }) });
                    look.insert(k.into(), l);
                }
                if let Some(c) = p.and_then(|p| kid(p, "shd")).and_then(|c| self.color(c, "fill")) { look.insert("fill".into(), json!({ "color": c })); }
                let border = self.b.border(&Value::Object(look));
                let mut c = new_cell(r as u16, col, 0, h, border, 0, 0);
                c.cs = span;
                c.set_valign(match p.and_then(|p| val(p, "vAlign")) { Some("center") => 1, Some("bottom") => 2, _ => 0 });
                if head { c.set_title(1) }
                let was = std::mem::replace(&mut self.b.width, cols.get(col as usize..(col + span) as usize).map_or(20000, |w| w.iter().sum::<i32>()).max(2000));
                self.b.enter();
                self.blocks(tc);
                c.paras = self.b.leave();
                self.b.width = was;
                cells.push(c);
                col += span;
            }
        }
        let w = self.b.width;
        self.b.table(cells, cols, w);
    }
}
/// Office equations as a script.
pub fn math(n: Node) -> String {
    let part = |n: Node, k: &str| kid(n, k).map_or(String::new(), |c| format!("{{{}}}", math(c)));
    let mut o = String::new();
    for c in n.children() {
        let s = match c.tag_name().name() {
            "r" => c.children().filter(|t| t.tag_name().name() == "t").filter_map(|t| t.text()).collect::<String>().replace('∞', " inf ").replace('≤', " leq ").replace('≥', " geq ").replace('×', " times ").replace('π', " pi "),
            "f" => format!("{} over {}", part(c, "num"), part(c, "den")),
            "sSup" => format!("{}^{}", part(c, "e"), part(c, "sup")),
            "sSub" => format!("{}_{}", part(c, "e"), part(c, "sub")),
            "sSubSup" => format!("{}_{}^{}", part(c, "e"), part(c, "sub"), part(c, "sup")),
            "rad" => { let d = part(c, "deg"); if d.len() > 2 { format!("root {d} of {}", part(c, "e")) } else { format!("sqrt {}", part(c, "e")) } }
            "nary" => { let k = kid(c, "naryPr").and_then(|p| val(p, "chr")).unwrap_or("∫"); format!("{}_{}^{} {}", match k { "∑" => "sum", "∏" => "prod", "∬" => "dint", "∮" => "oint", _ => "int" }, part(c, "sub"), part(c, "sup"), part(c, "e")) }
            "d" => { let p = kid(c, "dPr"); let g = |k, d| p.and_then(|p| val(p, k)).unwrap_or(d).to_string(); let v: Vec<String> = c.children().filter(|e| e.tag_name().name() == "e").map(math).collect(); format!("left {} {} right {}", g("begChr", "("), v.join(" , "), g("endChr", ")")) }
            "m" => format!("matrix{{{}}}", c.children().filter(|r| r.tag_name().name() == "mr").map(|r| r.children().filter(|e| e.tag_name().name() == "e").map(math).collect::<Vec<_>>().join(" & ")).collect::<Vec<_>>().join(" # ")),
            "func" => format!("{} {}", part(c, "fName").trim_matches(['{', '}']), part(c, "e")),
            "limLow" => format!("{} _{}", part(c, "e").trim_matches(['{', '}']), part(c, "lim")),
            "acc" => format!("{} {}", match kid(c, "accPr").and_then(|p| val(p, "chr")) { Some("⃗" | "→") => "vec", Some("̅" | "¯") => "bar", Some("̃" | "~") => "tilde", Some("̇") => "dot", _ => "hat" }, part(c, "e")),
            "bar" => format!("bar {}", part(c, "e")),
            "e" | "num" | "den" | "sup" | "sub" | "oMath" | "box" | "borderBox" | "groupChr" | "phant" => math(c),
            _ => String::new(),
        };
        if !o.is_empty() && !s.is_empty() { o.push(' ') }
        o += &s;
    }
    o
}
pub fn read(data: &[u8]) -> Result<Document, String> {
    let files = unzip(data)?;
    let bad = |_| "the document is damaged".to_string();
    let get = |n: &str| files.get(n).map(|d| String::from_utf8_lossy(d).to_string()).unwrap_or_else(|| "<x/>".into());
    if !files.contains_key("word/document.xml") { return Err("the document is damaged".into()) }
    let (body, styles, nums, foot, end, theme) = (get("word/document.xml"), get("word/styles.xml"), get("word/numbering.xml"), get("word/footnotes.xml"), get("word/endnotes.xml"), get("word/theme/theme1.xml"));
    let rels = get("word/_rels/document.xml.rels");
    let body = roxmltree::Document::parse(&body).map_err(bad)?;
    let styles = roxmltree::Document::parse(&styles).map_err(bad)?;
    let nums = roxmltree::Document::parse(&nums).map_err(bad)?;
    let (foot, end) = (roxmltree::Document::parse(&foot).map_err(bad)?, roxmltree::Document::parse(&end).map_err(bad)?);
    let rels = roxmltree::Document::parse(&rels).map_err(bad)?;
    let theme = roxmltree::Document::parse(&theme).map_err(bad)?;
    let mut r = Reader { b: Build::new(), files: &files, rels: rels.descendants().filter_map(|n| Some((n.attribute("Id")?.to_string(), n.attribute("Target")?.trim_start_matches("/word/").to_string()))).collect(), styles: HashMap::new(), base: Sty::default(), lists: HashMap::new(), notes: HashMap::new(), themes: HashMap::new() };
    for (k, t) in [("dark1", "dk1"), ("text1", "dk1"), ("light1", "lt1"), ("background1", "lt1"), ("dark2", "dk2"), ("text2", "dk2"), ("light2", "lt2"), ("accent1", "accent1"), ("accent2", "accent2"), ("accent3", "accent3"), ("accent4", "accent4"), ("accent5", "accent5"), ("accent6", "accent6"), ("hyperlink", "hlink")] {
        if let Some(c) = theme.descendants().find(|n| n.tag_name().name() == t).and_then(|n| n.first_element_child()).and_then(|c| c.attribute("val").filter(|v| v.len() == 6).or(c.attribute("lastClr"))) { r.themes.insert(k.into(), format!("#{}", c.to_lowercase())); }
    }
    if let Some(d) = styles.descendants().find(|n| n.tag_name().name() == "docDefaults") {
        for n in d.descendants() { match n.tag_name().name() { "rPr" => { let mut o = Props::new(); r.run_props(n, &mut o); r.base.r = o } "pPr" => { let mut o = Props::new(); r.para_props(n, &mut o); r.base.p = o } _ => {} } }
    }
    r.base.p.entry("align").or_insert(json!("left"));
    for s in styles.descendants().filter(|n| n.tag_name().name() == "style") {
        let mut x = Sty { based: val(s, "basedOn").unwrap_or("").into(), name: val(s, "name").unwrap_or("").into(), ..Default::default() };
        if let Some(p) = kid(s, "rPr") { r.run_props(p, &mut x.r) }
        if let Some(p) = kid(s, "pPr") { r.para_props(p, &mut x.p) }
        r.styles.insert(at(s, "styleId").unwrap_or("").into(), x);
    }
    for n in nums.descendants().filter(|n| n.tag_name().name() == "num") {
        let (id, a) = (at(n, "numId").unwrap_or(""), val(n, "abstractNumId").unwrap_or(""));
        if let Some(x) = nums.descendants().find(|q| q.tag_name().name() == "abstractNum" && at(*q, "abstractNumId") == Some(a)) {
            for l in x.children().filter(|l| l.tag_name().name() == "lvl") {
                let f = val(l, "numFmt").unwrap_or("decimal");
                r.lists.insert((id.into(), num(at(l, "ilvl")).unwrap_or(0.0) as u32), (f == "bullet", val(l, "lvlText").unwrap_or("").into(), FORMATS.iter().find(|x| x.0 == f).map_or(0, |x| x.1)));
            }
        }
    }
    for (d, e, k) in [(&foot, false, "footnote"), (&end, true, "endnote")] { for n in d.descendants().filter(|n| n.tag_name().name() == k) { r.notes.insert((e, at(n, "id").unwrap_or("").into()), n); } }
    let b = body.descendants().find(|n| n.tag_name().name() == "body").ok_or("the document is damaged")?;
    // The paper of the last section holds for all.
    let sect = body.descendants().filter(|n| n.tag_name().name() == "sectPr").last();
    let tw = |v: Option<&str>| num(v).map(|v| (v * 5.0) as i32);
    let mut page = PageDef::default();
    if let Some(s) = sect {
        if let Some(z) = kid(s, "pgSz") {
            let (w, h) = (tw(at(z, "w")).unwrap_or(page.w), tw(at(z, "h")).unwrap_or(page.h));
            page.attr = (w > h) as u32;
            (page.w, page.h) = (w.min(h), w.max(h));
        }
        if let Some(m) = kid(s, "pgMar") {
            let g = |k: &str, d: i32| tw(at(m, k)).unwrap_or(d).max(0);
            (page.left, page.right) = (g("left", 8504), g("right", 8504));
            let (t, h, b, f) = (g("top", 5668), g("header", 4252), g("bottom", 4252), g("footer", 4252));
            (page.top, page.header, page.bottom, page.footer) = (h.min(t), (t - h).max(0), f.min(b), (b - f).max(0));
        }
    }
    r.b.width = page.size().0 - page.left - page.right;
    r.blocks(b);
    // Headers and footers.
    let mut bands = vec![];
    if let Some(s) = sect {
        for n in s.children().filter(|n| matches!(n.tag_name().name(), "headerReference" | "footerReference")) {
            if at(n, "type") == Some("first") { continue }
            let Some(d) = at(n, "id").and_then(|i| r.rels.get(i)).map(|p| get(&join("word/document.xml", p))) else { continue };
            bands.push((n.tag_name().name().starts_with('f'), at(n, "type") == Some("even"), d));
        }
    }
    let mut heads = vec![];
    for (foot, even, s) in &bands {
        let Ok(x) = roxmltree::Document::parse(s) else { continue };
        // Its words only; the page number stands where the field is.
        let mut paras = vec![];
        for p in x.root_element().children().filter(|c| c.tag_name().name() == "p") {
            let mut q = Para::new(0, 0);
            let a = kid(p, "pPr").and_then(|p| val(p, "jc")).unwrap_or("left");
            q.ps = r.b.ps(0, &json!({ "align": if a == "both" { "justify" } else if ["center", "right"].contains(&a) { a } else { "left" } }));
            for t in p.descendants() {
                match t.tag_name().name() {
                    "t" => { let hidden = t.ancestors().any(|a| a.tag_name().name() == "fldSimple"); if !hidden { q.push_str(t.text().unwrap_or(""), 0) } }
                    "tab" if t.parent().is_some_and(|p| p.tag_name().name() == "r") => q.push_str("\t", 0),
                    "instrText" | "fldSimple" => {
                        let s = if t.tag_name().name() == "fldSimple" { at(t, "instr").unwrap_or("") } else { t.text().unwrap_or("") };
                        if s.contains("PAGE") { let kind = if s.contains("NUMPAGES") { 6 } else { 0 }; q.push_ctrl(Ctrl::AutoNum { kind, fmt: 0, sup: false, num: 0, before: 0, after: 0 }, 0) }
                    }
                    _ => {}
                }
            }
            paras.push(Arc::new(q));
        }
        if paras.iter().any(|p| !p.is_empty()) { heads.push(Ctrl::Header { foot: *foot, apply: if *even { 1 } else { 0 }, paras }) }
    }
    let mut d = r.b.done();
    d.sections[0].def.page = page;
    for h in heads { let p = Arc::make_mut(&mut d.sections[0].paras[0]); let cs = p.cs_at(0); p.insert_ctrl(0, h, cs) }
    let core = get("docProps/core.xml");
    if let Ok(x) = roxmltree::Document::parse(&core) {
        let g = |k: &str| x.descendants().find(|n| n.tag_name().name() == k).and_then(|n| n.text()).unwrap_or("").to_string();
        d.meta = Meta { title: g("title"), author: g("creator"), subject: g("subject"), keywords: g("keywords"), comments: g("description"), last_author: g("lastModifiedBy"), created: crate::util::time_of(&g("created")), modified: crate::util::time_of(&g("modified")), ..Default::default() };
    }
    let l = &mut d.sections[0].paras;
    if l.is_empty() { l.push(Arc::new(Para::new(0, 0))) }
    Ok(d)
}

// --- Writing ---------------------------------------------------------------------------------------------------------

struct Writer<'a> {
    doc: &'a Document,
    counted: crate::text::Counted,
    rels: Vec<(String, String, bool)>,
    media: Vec<(String, Vec<u8>)>,
    notes: [Vec<String>; 2],
    lists: Vec<(bool, u16)>,
    id: u32,
    parts: Vec<(String, Vec<u8>)>,
}
fn hex(c: u32) -> String { color_hex(c)[1..].to_uppercase() }
fn border_xml(tag: &str, l: &Line) -> String {
    let k = match l.kind { 0 => return format!("<w:{tag} w:val=\"nil\"/>"), 2 | 6 => "dashed", 3 | 7 => "dotted", 4 | 5 => "dotDash", 8 => "double", 9 => "thinThickSmallGap", 10 => "thickThinSmallGap", 11 => "triple", 12 | 13 => "wave", _ => "single" };
    format!("<w:{tag} w:val=\"{k}\" w:sz=\"{}\" w:space=\"0\" w:color=\"{}\"/>", ((LINE_WIDTHS[(l.width as usize).min(15)] * 72.0 / 25.4 * 8.0).round() as i32).max(2), hex(l.color))
}
impl Writer<'_> {
    fn rel(&mut self, kind: &str, target: &str, outside: bool) -> String {
        if let Some(i) = self.rels.iter().position(|r| r.1 == target && r.0 == kind) { return format!("rId{}", i + 10) }
        self.rels.push((kind.into(), target.into(), outside));
        format!("rId{}", self.rels.len() + 9)
    }
    fn rpr(&self, cs: u32, base: Option<u32>) -> String {
        let i = &self.doc.info;
        let c = i.cs(cs);
        let _ = base;
        let mut o = format!("<w:rFonts w:ascii=\"{0}\" w:hAnsi=\"{0}\" w:eastAsia=\"{1}\"/>", esc(i.font_name(1, c.fonts[1])), esc(i.font_name(0, c.fonts[0])));
        if c.bold() == 1 { o += "<w:b/>" }
        if c.italic() == 1 { o += "<w:i/>" }
        if c.strike() != 0 { o += "<w:strike/>" }
        if c.outline() != 0 { o += "<w:outline/>" }
        if c.shadow() != 0 { o += "<w:shadow/>" }
        if c.emboss() == 1 { o += "<w:emboss/>" }
        if c.engrave() == 1 { o += "<w:imprint/>" }
        o += &format!("<w:color w:val=\"{}\"/>", hex(c.color));
        if c.spacing[0] != 0 { o += &format!("<w:spacing w:val=\"{}\"/>", c.spacing[0] as i32 * c.size / 100 / 5) }
        if c.ratio[0] != 100 { o += &format!("<w:w w:val=\"{}\"/>", c.ratio[0]) }
        o += &format!("<w:sz w:val=\"{0}\"/><w:szCs w:val=\"{0}\"/>", c.size / 50);
        if c.under() != 0 { o += &format!("<w:u w:val=\"{}\" w:color=\"{}\"/>", match c.under_kind() { 1 | 5 => "dash", 2 => "dotted", 7..=10 => "double", 11 | 12 => "wave", _ => "single" }, hex(c.under_color)) }
        if c.shade != NO_COLOR { o += &format!("<w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"{}\"/>", hex(c.shade)) }
        if c.sup() == 1 { o += "<w:vertAlign w:val=\"superscript\"/>" } else if c.sub() == 1 { o += "<w:vertAlign w:val=\"subscript\"/>" }
        format!("<w:rPr>{o}</w:rPr>")
    }
    fn ppr(&mut self, p: &Para, extra: &str) -> String {
        let info = self.doc.info.clone();
        let s = info.ps(p.ps);
        let mut o = String::new();
        if let Some(h) = heading_of(&info, p) { o += &format!("<w:pStyle w:val=\"Heading{h}\"/>") }
        if s.keep_next() == 1 { o += "<w:keepNext/>" }
        if s.keep_lines() == 1 { o += "<w:keepLines/>" }
        if p.brk & 4 != 0 || s.page_before() == 1 { o += "<w:pageBreakBefore/>" }
        if let Some(k) = list_of(self.doc, &s) {
            let n = intern(&mut self.lists, k) + 1;
            o += &format!("<w:numPr><w:ilvl w:val=\"{}\"/><w:numId w:val=\"{n}\"/></w:numPr>", s.level());
        }
        if let Some(b) = info.border(s.border).filter(|b| b.sides.iter().any(|l| l.kind > 0)) { o += &format!("<w:pBdr>{}</w:pBdr>", [("top", 2), ("left", 0), ("bottom", 3), ("right", 1)].iter().filter(|x| b.sides[x.1].kind > 0).map(|x| border_xml(x.0, &b.sides[x.1])).collect::<String>()) }
        if let Some(c) = info.border(s.border).and_then(|b| b.fill.solid.as_ref()).filter(|f| f.back != NO_COLOR) { o += &format!("<w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"{}\"/>", hex(c.back)) }
        if let Some(t) = info.tabs.get(s.tab as usize).filter(|t| !t.tabs.is_empty()) {
            o += &format!("<w:tabs>{}</w:tabs>", t.tabs.iter().map(|t| format!("<w:tab w:val=\"{}\" w:leader=\"{}\" w:pos=\"{}\"/>", ["left", "right", "center", "decimal"][t.kind.min(3) as usize], match t.leader { 0 => "none", 3 => "dot", 1 => "underscore", _ => "hyphen" }, t.at / 10)).collect::<String>());
        }
        let line = match s.spacing_kind() { 1 => format!("w:line=\"{}\" w:lineRule=\"exact\"", s.spacing / 10), 3 => format!("w:line=\"{}\" w:lineRule=\"atLeast\"", s.spacing / 10), _ => format!("w:line=\"{}\" w:lineRule=\"auto\"", s.spacing * 240 / 130) };
        o += &format!("<w:spacing w:before=\"{}\" w:after=\"{}\" {line}/>", s.before.max(0) / 10, s.after.max(0) / 10);
        o += &format!("<w:ind w:left=\"{}\" w:right=\"{}\" {}/>", s.left / 10, s.right / 10, if s.indent < 0 { format!("w:hanging=\"{}\"", -s.indent / 10) } else { format!("w:firstLine=\"{}\"", s.indent / 10) });
        o += &format!("<w:jc w:val=\"{}\"/>", ["both", "left", "right", "center", "distribute", "distribute"][(s.align() as usize).min(5)]);
        o += &self.rpr(p.end_cs, None);
        format!("<w:pPr>{o}{extra}</w:pPr>")
    }
    fn para(&mut self, p: &Para, extra: &str) -> String {
        // A table stands between paragraphs.
        let mut before = String::new();
        let mut o = String::new();
        let mut i = 0;
        let mut links = vec![];
        while i < p.len() {
            let u = p.text[i];
            let r = self.rpr(u.cs, None);
            if u.c == OBJ {
                let n = p.ctrl_index(i);
                i += 1;
                match p.ctrls[n].clone() {
                    Ctrl::Table(t) => { before += &self.table(&t); }
                    Ctrl::Shape(s) => { o += &self.shape(&s.comp, s.common.w, s.common.h, &s.common.desc, &r); if let Some(c) = &s.caption { for q in &c.paras { o += "<w:r><w:br/></w:r>"; o += &self.words(q) } } }
                    Ctrl::Equation(e) => o += &format!("<m:oMath>{}</m:oMath>", omml(&e.script)),
                    Ctrl::Field(f) if f.kind == "%hlk" => { let u = html::field_url(&f.command); if let Some(a) = u.strip_prefix('#') { o += &format!("<w:hyperlink w:anchor=\"{}\">", esc(a)) } else { let id = self.rel("hyperlink", &u, true); o += &format!("<w:hyperlink r:id=\"{id}\">") } links.push(true) }
                    Ctrl::Field(_) => links.push(false),
                    Ctrl::FieldEnd(_) => if links.pop() == Some(true) { o += "</w:hyperlink>" },
                    Ctrl::Note { end, paras, .. } => {
                        let k = end as usize;
                        let s: String = paras.iter().map(|q| self.para(q, "")).collect();
                        self.notes[k].push(s);
                        let (t, id) = (["footnote", "endnote"][k], self.notes[k].len() + 1);
                        o += &format!("<w:r><w:rPr><w:vertAlign w:val=\"superscript\"/></w:rPr><w:{t}Reference w:id=\"{id}\"/></w:r>");
                    }
                    Ctrl::AutoNum { kind: 1, .. } => o += "<w:r><w:rPr><w:vertAlign w:val=\"superscript\"/></w:rPr><w:footnoteRef/></w:r>",
                    Ctrl::AutoNum { kind: 2, .. } => o += "<w:r><w:rPr><w:vertAlign w:val=\"superscript\"/></w:rPr><w:endnoteRef/></w:r>",
                    Ctrl::AutoNum { kind: k @ (0 | 6), .. } => o += &format!("<w:fldSimple w:instr=\" {} \"><w:r>{r}<w:t>1</w:t></w:r></w:fldSimple>", if k == 0 { "PAGE" } else { "NUMPAGES" }),
                    Ctrl::AutoNum { .. } => o += &format!("<w:r>{r}<w:t>{}</w:t></w:r>", esc(self.counted.autos.get(&(p.rev, n)).map_or("", |s| s))),
                    Ctrl::Bookmark(b) => { self.id += 1; o += &format!("<w:bookmarkStart w:id=\"{0}\" w:name=\"{1}\"/><w:bookmarkEnd w:id=\"{0}\"/>", self.id, esc(&b)) }
                    Ctrl::Overlap { text, .. } => o += &format!("<w:r>{r}<w:t>{}</w:t></w:r>", esc(&text)),
                    Ctrl::Ruby { base, note, .. } => o += &format!("<w:r><w:ruby><w:rubyPr><w:rubyAlign w:val=\"center\"/><w:hps w:val=\"10\"/><w:hpsRaise w:val=\"18\"/><w:hpsBaseText w:val=\"20\"/><w:lid w:val=\"ko-KR\"/></w:rubyPr><w:rt><w:r><w:t>{}</w:t></w:r></w:rt><w:rubyBase><w:r>{r}<w:t>{}</w:t></w:r></w:rubyBase></w:ruby></w:r>", esc(&note), esc(&base)),
                    _ => {}
                }
                continue;
            }
            let from = i;
            let changed = |i: usize| p.marks.iter().filter(|m| (m.kind == 16 || m.kind == 17) && m.from <= i && i < m.to && m.data > 0).map(|m| (m.kind, m.data)).collect::<std::collections::BTreeSet<_>>();
            let now = changed(from);
            while i < p.len() && p.text[i].c != OBJ && p.text[i].cs == u.cs && changed(i) == now { i += 1 }
            for (kind, n) in &now {
                self.id += 1;
                let c = self.doc.info.changes.get(*n as usize - 1).cloned().unwrap_or_default();
                o += &format!("<w:{} w:id=\"{}\" w:author=\"{}\" w:date=\"{}\">", if *kind == 16 { "ins" } else { "del" }, self.id, esc(&c.author), crate::util::time_text(c.date));
            }
            let t = if now.iter().any(|c| c.0 == 17) { "delText" } else { "t" };
            o += &format!("<w:r>{r}");
            let mut s = String::new();
            let put = |o: &mut String, s: &mut String| if !s.is_empty() { *o += &format!("<w:{t} xml:space=\"preserve\">{}</w:{t}>", esc(s)); s.clear() };
            for x in &p.text[from..i] { match x.c { TAB => { put(&mut o, &mut s); o += "<w:tab/>" } LINE => { put(&mut o, &mut s); o += "<w:br/>" } HYPHEN => s.push('-'), FWSP => s.push(NBSP), c if c < ' ' => {} c => s.push(c) } }
            put(&mut o, &mut s);
            o += "</w:r>";
            now.iter().rev().for_each(|(kind, _)| o += if *kind == 16 { "</w:ins>" } else { "</w:del>" });
        }
        while let Some(l) = links.pop() { if l { o += "</w:hyperlink>" } }
        if !before.is_empty() && o.is_empty() && extra.is_empty() { return before }
        format!("{before}<w:p>{}{o}</w:p>", self.ppr(p, extra))
    }
    fn words(&mut self, p: &Para) -> String {
        let s = self.para(p, "");
        s.rsplit_once("</w:pPr>").map_or(String::new(), |x| x.1.trim_end_matches("</w:p>").into())
    }
    fn shape(&mut self, c: &Comp, w: i32, h: i32, desc: &str, r: &str) -> String {
        let (cx, cy) = ((w as i64 * 127).max(1), (h as i64 * 127).max(1));
        self.id += 1;
        let id = self.id;
        let data = match &c.geom {
            Geom::Picture(p) => self.doc.bin(p.bin).and_then(|b| if matches!(b.ext.as_str(), "png" | "jpg" | "jpeg" | "gif" | "bmp") { Some((b.ext.replace("jpg", "jpeg"), b.data.to_vec())) } else { crate::picture::for_screen(&b.data, 0, 0, 0).map(|x| (x.0.rsplit('/').next().unwrap_or("png").replace("jpg", "jpeg"), x.1)) }),
            _ if c.text.is_some() && !matches!(c.geom, Geom::Group(_)) => {
                let paras = c.text.as_ref().unwrap().paras.clone();
                let s: String = paras.iter().map(|q| self.para(q, "")).collect();
                let line = if c.line.kind() > 0 { format!("<a:ln w=\"{}\"><a:solidFill><a:srgbClr val=\"{}\"/></a:solidFill></a:ln>", c.line.width * 127, hex(c.line.color)) } else { "<a:ln><a:noFill/></a:ln>".into() };
                let fill = c.fill.solid.as_ref().filter(|f| f.back != NO_COLOR).map_or("<a:noFill/>".into(), |f| format!("<a:solidFill><a:srgbClr val=\"{}\"/></a:solidFill>", hex(f.back)));
                return format!("<w:r><w:drawing><wp:inline distT=\"0\" distB=\"0\" distL=\"0\" distR=\"0\"><wp:extent cx=\"{cx}\" cy=\"{cy}\"/><wp:docPr id=\"{id}\" name=\"Box {id}\"/><a:graphic><a:graphicData uri=\"http://schemas.microsoft.com/office/word/2010/wordprocessingShape\"><wps:wsp><wps:cNvSpPr txBox=\"1\"/><wps:spPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"{cx}\" cy=\"{cy}\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom>{fill}{line}</wps:spPr><wps:txbx><w:txbxContent>{s}</w:txbxContent></wps:txbx><wps:bodyPr/></wps:wsp></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>");
            }
            // Other drawings go over as pictures.
            _ => crate::api::shape_png(self.doc, c, 2.0).map(|d| ("png".to_string(), d)),
        };
        let Some((ext, data)) = data else { return String::new() };
        let name = match self.media.iter().find(|m| m.1 == data) { Some(m) => m.0.clone(), None => { let n = format!("media/image{}.{ext}", self.media.len() + 1); self.media.push((n.clone(), data)); n } };
        let rid = self.rel("image", &name, false);
        format!("<w:r>{r}<w:drawing><wp:inline distT=\"0\" distB=\"0\" distL=\"0\" distR=\"0\"><wp:extent cx=\"{cx}\" cy=\"{cy}\"/><wp:docPr id=\"{id}\" name=\"Picture {id}\" descr=\"{}\"/><a:graphic><a:graphicData uri=\"http://schemas.openxmlformats.org/drawingml/2006/picture\"><pic:pic><pic:nvPicPr><pic:cNvPr id=\"{id}\" name=\"Picture {id}\"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed=\"{rid}\"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"{cx}\" cy=\"{cy}\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>", esc(desc))
    }
    fn table(&mut self, t: &Table) -> String {
        let info = self.doc.info.clone();
        let cap = |s: &mut Self, side: u8| t.caption.as_ref().filter(|c| (c.side == 2) == (side == 2)).map(|c| c.paras.iter().map(|q| s.para(q, "")).collect::<String>()).unwrap_or_default();
        let mut o = cap(self, 2);
        o += &format!("<w:tbl><w:tblPr><w:tblW w:w=\"{}\" w:type=\"dxa\"/><w:tblLayout w:type=\"fixed\"/><w:tblCellMar><w:left w:w=\"{}\" w:type=\"dxa\"/><w:right w:w=\"{}\" w:type=\"dxa\"/></w:tblCellMar></w:tblPr><w:tblGrid>{}</w:tblGrid>", t.common.w / 5, t.pad[0].max(0) / 5, t.pad[1].max(0) / 5, t.col_widths().iter().map(|w| format!("<w:gridCol w:w=\"{}\"/>", w / 5)).collect::<String>());
        let hs = t.row_heights();
        for r in 0..t.rows {
            let head = t.cells.iter().any(|c| c.row == r && c.title() == 1);
            o += &format!("<w:tr><w:trPr><w:trHeight w:val=\"{}\"/>{}</w:trPr>", hs[r as usize] / 5, if head { "<w:tblHeader/>" } else { "" });
            let mut k = 0;
            while k < t.cols {
                let Some(n) = t.at(r, k) else { k += 1; continue };
                let c = t.cells[n].clone();
                let first = c.row == r;
                let mut pr = format!("<w:tcW w:w=\"{}\" w:type=\"dxa\"/>", c.w / 5);
                if c.cs > 1 { pr += &format!("<w:gridSpan w:val=\"{}\"/>", c.cs) }
                if c.rs > 1 { pr += if first { "<w:vMerge w:val=\"restart\"/>" } else { "<w:vMerge/>" } }
                if let Some(b) = info.border(c.border) {
                    pr += &format!("<w:tcBorders>{}</w:tcBorders>", [("top", 2), ("left", 0), ("bottom", 3), ("right", 1)].iter().map(|x| border_xml(x.0, &b.sides[x.1])).collect::<String>());
                    if let Some(f) = b.fill.solid.as_ref().filter(|f| f.back != NO_COLOR) { pr += &format!("<w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"{}\"/>", hex(f.back)) }
                }
                pr += &format!("<w:vAlign w:val=\"{}\"/>", ["top", "center", "bottom"][(c.valign() as usize).min(2)]);
                let mut s: String = if first { c.paras.iter().map(|q| self.para(q, "")).collect() } else { "<w:p/>".into() };
                if s.ends_with("</w:tbl>") { s += "<w:p/>" }
                o += &format!("<w:tc><w:tcPr>{pr}</w:tcPr>{s}</w:tc>");
                k = c.col + c.cs;
            }
            o += "</w:tr>";
        }
        o += "</w:tbl>";
        // Two tables never touch.
        let low = cap(self, 3);
        o + &if low.is_empty() { "<w:p><w:pPr><w:spacing w:before=\"0\" w:after=\"0\" w:line=\"20\" w:lineRule=\"exact\"/></w:pPr></w:p>".into() } else { low }
    }
    fn section(&mut self, s: &Section) -> String {
        let g = &s.def.page;
        let (w, h) = g.size();
        let mut o = String::new();
        for p in &s.paras {
            for c in &p.ctrls {
                if let Ctrl::Header { foot, apply, paras } = c {
                    let t = if *foot { "ftr" } else { "hdr" };
                    let body: String = paras.iter().map(|q| self.para(q, "")).collect();
                    let n = format!("{}{}.xml", if *foot { "footer" } else { "header" }, self.parts.len() + 1);
                    self.parts.push((n.clone(), format!("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><w:{t} {NS}>{body}</w:{t}>").into_bytes()));
                    let id = self.rel(if *foot { "footer" } else { "header" }, &n, false);
                    o += &format!("<w:{}Reference w:type=\"{}\" r:id=\"{id}\"/>", if *foot { "footer" } else { "header" }, if *apply == 1 { "even" } else { "default" });
                }
                if let Ctrl::PageNum { pos, dash, .. } = c {
                    if *pos == 0 { continue }
                    let foot = matches!(pos, 4..=6 | 8 | 10);
                    let a = match pos { 1 | 4 => "left", 2 | 5 => "center", _ => "right" };
                    let d = if *dash > 0 { "- " } else { "" };
                    let t = if foot { "ftr" } else { "hdr" };
                    let n = format!("{}{}.xml", if foot { "footer" } else { "header" }, self.parts.len() + 1);
                    self.parts.push((n.clone(), format!("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><w:{t} {NS}><w:p><w:pPr><w:jc w:val=\"{a}\"/></w:pPr><w:r><w:t xml:space=\"preserve\">{d}</w:t></w:r><w:fldSimple w:instr=\" PAGE \"><w:r><w:t>1</w:t></w:r></w:fldSimple><w:r><w:t xml:space=\"preserve\">{}</w:t></w:r></w:p></w:{t}>", if d.is_empty() { "" } else { " -" }).into_bytes()));
                    let k = if foot { "footerReference" } else { "headerReference" };
                    if !o.contains(k) { let id = self.rel(if foot { "footer" } else { "header" }, &n, false); o += &format!("<w:{k} w:type=\"default\" r:id=\"{id}\"/>") }
                }
            }
        }
        let c = &s.cols;
        o += &format!("<w:pgSz w:w=\"{}\" w:h=\"{}\"{}/><w:pgMar w:top=\"{}\" w:right=\"{}\" w:bottom=\"{}\" w:left=\"{}\" w:header=\"{}\" w:footer=\"{}\" w:gutter=\"{}\"/>", w / 5, h / 5, if g.attr & 1 == 1 { " w:orient=\"landscape\"" } else { "" }, (g.top + g.header) / 5, g.right / 5, (g.bottom + g.footer) / 5, g.left / 5, g.top / 5, g.bottom / 5, g.gutter / 5);
        if c.count() > 1 { o += &format!("<w:cols w:num=\"{}\" w:space=\"{}\"/>", c.count(), c.gap / 5) }
        format!("<w:sectPr>{o}</w:sectPr>")
    }
}
/// A script as an Office equation: fractions, roots, raised and lowered parts; other things as letters.
fn omml(s: &str) -> String {
    let t = latex::from_script(s);
    let c: Vec<char> = t.chars().collect();
    fn group(c: &[char], i: &mut usize) -> String {
        while c.get(*i) == Some(&' ') { *i += 1 }
        if c.get(*i) == Some(&'{') { *i += 1; return row(c, i, '}') }
        atom(c, i)
    }
    fn letters(s: &str) -> String { if s.is_empty() { String::new() } else { format!("<m:r><m:t xml:space=\"preserve\">{}</m:t></m:r>", esc(s)) } }
    fn word(c: &[char], i: &mut usize) -> String {
        let from = *i;
        while c.get(*i).is_some_and(|c| c.is_ascii_alphabetic()) { *i += 1 }
        if *i == from { *i += 1 }
        c[from..(*i).min(c.len())].iter().collect()
    }
    fn atom(c: &[char], i: &mut usize) -> String {
        let Some(k) = c.get(*i).copied() else { return String::new() };
        *i += 1;
        if k == '{' { return row(c, i, '}') }
        if k != '\\' { return letters(&k.to_string()) }
        let w = word(c, i);
        match w.as_str() {
            "frac" => { let a = group(c, i); format!("<m:f><m:num>{a}</m:num><m:den>{}</m:den></m:f>", group(c, i)) }
            "sqrt" => { let mut d = String::new(); if c.get(*i) == Some(&'[') { *i += 1; d = row(c, i, ']') } format!("<m:rad><m:radPr><m:degHide m:val=\"{}\"/></m:radPr><m:deg>{d}</m:deg><m:e>{}</m:e></m:rad>", d.is_empty() as u8, group(c, i)) }
            "text" | "mathrm" | "mathbf" | "mathit" => group(c, i),
            "left" | "right" => { while c.get(*i) == Some(&' ') { *i += 1 } let mut k = c.get(*i).copied().unwrap_or('.'); *i += 1; if k == '\\' { k = c.get(*i).copied().unwrap_or('|'); *i += 1 } letters(&if k == '.' { String::new() } else { k.to_string() }) }
            "begin" => {
                let mut name = String::new();
                *i += 1;
                while c.get(*i).is_some_and(|c| *c != '}') { name.push(c[*i]); *i += 1 }
                *i += 1;
                let (mut rows, mut cells, mut cur) = (vec![], vec![], String::new());
                while *i < c.len() {
                    let rest: String = c[*i..(*i + 5).min(c.len())].iter().collect();
                    if rest.starts_with("\\end") { *i += 5; while c.get(*i).is_some_and(|c| *c != '}') { *i += 1 } *i += 1; break }
                    if rest.starts_with("\\\\") { *i += 2; cells.push(std::mem::take(&mut cur)); rows.push(std::mem::take(&mut cells)); continue }
                    if rest.starts_with('&') { *i += 1; cells.push(std::mem::take(&mut cur)); continue }
                    cur += &atom(c, i);
                }
                cells.push(cur);
                rows.push(cells);
                let g = format!("<m:m>{}</m:m>", rows.iter().map(|r| format!("<m:mr>{}</m:mr>", r.iter().map(|c| format!("<m:e>{c}</m:e>")).collect::<String>())).collect::<String>());
                let f = match name.as_str() { "pmatrix" => ("(", ")"), "bmatrix" => ("[", "]"), "vmatrix" => ("|", "|"), "cases" => ("{", ""), _ => return g };
                format!("<m:d><m:dPr><m:begChr m:val=\"{}\"/><m:endChr m:val=\"{}\"/></m:dPr><m:e>{g}</m:e></m:d>", f.0, f.1)
            }
            " " | "," => letters(" "),
            w => letters(&symbol(w)),
        }
    }
    fn row(c: &[char], i: &mut usize, stop: char) -> String {
        let mut v: Vec<String> = vec![];
        while *i < c.len() {
            if c[*i] == stop { *i += 1; break }
            if c[*i] == ' ' { *i += 1; continue }
            if c[*i] == '^' || c[*i] == '_' {
                let k = c[*i];
                *i += 1;
                let b = v.pop().unwrap_or_default();
                let x = group(c, i);
                let other = if k == '^' { '_' } else { '^' };
                if c.get(*i) == Some(&other) {
                    *i += 1;
                    let y = group(c, i);
                    let (lo, hi) = if k == '_' { (x, y) } else { (y, x) };
                    v.push(format!("<m:sSubSup><m:e>{b}</m:e><m:sub>{lo}</m:sub><m:sup>{hi}</m:sup></m:sSubSup>"));
                } else if k == '^' { v.push(format!("<m:sSup><m:e>{b}</m:e><m:sup>{x}</m:sup></m:sSup>")) } else { v.push(format!("<m:sSub><m:e>{b}</m:e><m:sub>{x}</m:sub></m:sSub>")) }
                continue;
            }
            v.push(atom(c, i));
        }
        v.concat()
    }
    let mut i = 0;
    row(&c, &mut i, '\0')
}
pub fn symbol(w: &str) -> String {
    let list = [("alpha", "α"), ("beta", "β"), ("gamma", "γ"), ("delta", "δ"), ("epsilon", "ε"), ("theta", "θ"), ("lambda", "λ"), ("mu", "μ"), ("pi", "π"), ("rho", "ρ"), ("sigma", "σ"), ("tau", "τ"), ("phi", "φ"), ("omega", "ω"), ("Gamma", "Γ"), ("Delta", "Δ"), ("Sigma", "Σ"), ("Omega", "Ω"), ("sum", "∑"), ("prod", "∏"), ("int", "∫"), ("iint", "∬"), ("oint", "∮"), ("infty", "∞"), ("partial", "∂"), ("nabla", "∇"), ("times", "×"), ("div", "÷"), ("cdot", "·"), ("pm", "±"), ("mp", "∓"), ("leq", "≤"), ("geq", "≥"), ("neq", "≠"), ("approx", "≈"), ("equiv", "≡"), ("rightarrow", "→"), ("to", "→"), ("leftarrow", "←"), ("Rightarrow", "⇒"), ("in", "∈"), ("subset", "⊂"), ("cap", "∩"), ("cup", "∪"), ("forall", "∀"), ("exists", "∃"), ("therefore", "∴"), ("because", "∵"), ("cdots", "⋯"), ("ldots", "…"), ("{", "{"), ("}", "}"), ("%", "%"), ("|", "|"), ("circ", "°"), ("angle", "∠")];
    list.iter().find(|x| x.0 == w).map_or(w.into(), |x| x.1.into())
}
const NS: &str = "xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\" xmlns:wp=\"http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing\" xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" xmlns:pic=\"http://schemas.openxmlformats.org/drawingml/2006/picture\" xmlns:wps=\"http://schemas.microsoft.com/office/word/2010/wordprocessingShape\" xmlns:m=\"http://schemas.openxmlformats.org/officeDocument/2006/math\"";
pub fn write(doc: &Document) -> Result<Vec<u8>, String> {
    let _ = W;
    let mut w = Writer { doc, counted: crate::count::count(doc), rels: vec![], media: vec![], notes: Default::default(), lists: vec![], id: 0, parts: vec![] };
    let mut body = String::new();
    let n = doc.sections.len();
    for (i, s) in doc.sections.iter().enumerate() {
        let sect = w.section(s);
        for (k, p) in s.paras.iter().enumerate() {
            let last = k + 1 == s.paras.len() && i + 1 < n;
            body += &w.para(p, if last { &sect } else { "" });
        }
        if i + 1 == n { body += &sect }
    }
    if body.contains("</w:tbl><w:sectPr>") { body = body.replace("</w:tbl><w:sectPr>", "</w:tbl><w:p/><w:sectPr>") }
    let head = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>";
    let mut styles = format!("{head}<w:styles {NS}><w:style w:type=\"paragraph\" w:default=\"1\" w:styleId=\"Normal\"><w:name w:val=\"Normal\"/>{}</w:style>", w.rpr(doc.info.styles.first().map_or(0, |s| s.cs as u32), None));
    for h in 1..=6 { styles += &format!("<w:style w:type=\"paragraph\" w:styleId=\"Heading{h}\"><w:name w:val=\"heading {h}\"/><w:basedOn w:val=\"Normal\"/><w:pPr><w:outlineLvl w:val=\"{}\"/></w:pPr></w:style>", h - 1) }
    styles += "</w:styles>";
    let mut num = format!("{head}<w:numbering {NS}>");
    for (i, (bullet, id)) in w.lists.iter().enumerate() {
        num += &format!("<w:abstractNum w:abstractNumId=\"{i}\"><w:multiLevelType w:val=\"multilevel\"/>");
        for l in 0..7usize {
            let (f, t) = if *bullet { ("bullet".to_string(), doc.info.bullets.get((*id as usize).wrapping_sub(1)).and_then(|b| char::from_u32(b.ch)).unwrap_or('●').to_string()) } else {
                let x = doc.info.numberings.get((*id as usize).wrapping_sub(1)).and_then(|n| n.levels.get(l));
                let k = x.map_or(0, |x| x.look.attr >> 5 & 15);
                (FORMATS.iter().find(|f| f.1 == k).map_or("decimal", |f| f.0).to_string(), x.map_or(format!("%{}.", l + 1), |x| x.format.replace('^', "%")))
            };
            num += &format!("<w:lvl w:ilvl=\"{l}\"><w:start w:val=\"1\"/><w:numFmt w:val=\"{f}\"/><w:lvlText w:val=\"{}\"/><w:lvlJc w:val=\"left\"/></w:lvl>", esc(&t));
        }
        num += "</w:abstractNum>";
    }
    for i in 0..w.lists.len() { num += &format!("<w:num w:numId=\"{}\"><w:abstractNumId w:val=\"{i}\"/></w:num>", i + 1) }
    num += "</w:numbering>";
    let notes = |k: usize| { let t = ["footnote", "endnote"][k]; format!("{head}<w:{t}s {NS}><w:{t} w:type=\"separator\" w:id=\"0\"><w:p><w:r><w:separator/></w:r></w:p></w:{t}><w:{t} w:type=\"continuationSeparator\" w:id=\"1\"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:{t}>{}</w:{t}s>", w.notes[k].iter().enumerate().map(|(i, s)| format!("<w:{t} w:id=\"{}\">{s}</w:{t}>", i + 2)).collect::<String>()) };
    let base = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    let mut rels = format!("{head}<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">");
    for (i, (k, f)) in [("styles", "styles.xml"), ("numbering", "numbering.xml"), ("footnotes", "footnotes.xml"), ("endnotes", "endnotes.xml")].iter().enumerate() { rels += &format!("<Relationship Id=\"rId{}\" Type=\"{base}/{k}\" Target=\"{f}\"/>", i + 1) }
    for (i, r) in w.rels.iter().enumerate() { rels += &format!("<Relationship Id=\"rId{}\" Type=\"{base}/{}\" Target=\"{}\"{}/>", i + 10, r.0, esc(&r.1), if r.2 { " TargetMode=\"External\"" } else { "" }) }
    rels += "</Relationships>";
    let ct = "application/vnd.openxmlformats-officedocument.wordprocessingml";
    let mut types = format!("{head}<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/>{}<Override PartName=\"/word/document.xml\" ContentType=\"{ct}.document.main+xml\"/>", ["png", "jpeg", "gif", "bmp"].iter().map(|e| format!("<Default Extension=\"{e}\" ContentType=\"image/{e}\"/>")).collect::<String>());
    for k in ["styles", "numbering", "footnotes", "endnotes"] { types += &format!("<Override PartName=\"/word/{k}.xml\" ContentType=\"{ct}.{k}+xml\"/>") }
    for p in &w.parts { types += &format!("<Override PartName=\"/word/{}\" ContentType=\"{ct}.{}+xml\"/>", p.0, if p.0.starts_with('f') { "footer" } else { "header" }) }
    types += "<Override PartName=\"/docProps/core.xml\" ContentType=\"application/vnd.openxmlformats-package.core-properties+xml\"/></Types>";
    let m = &doc.meta;
    let core = format!("{head}<cp:coreProperties xmlns:cp=\"http://schemas.openxmlformats.org/package/2006/metadata/core-properties\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\"><dc:title>{}</dc:title><dc:subject>{}</dc:subject><dc:creator>{}</dc:creator><cp:keywords>{}</cp:keywords></cp:coreProperties>", esc(&m.title), esc(&m.subject), esc(&m.author), esc(&m.keywords));
    let mut files: Vec<(String, Vec<u8>)> = vec![
        ("[Content_Types].xml".into(), types.into_bytes()),
        ("_rels/.rels".into(), format!("{head}<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"{base}/officeDocument\" Target=\"word/document.xml\"/><Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties\" Target=\"docProps/core.xml\"/></Relationships>").into_bytes()),
        ("docProps/core.xml".into(), core.into_bytes()),
        ("word/document.xml".into(), format!("{head}<w:document {NS}><w:body>{body}</w:body></w:document>").into_bytes()),
        ("word/_rels/document.xml.rels".into(), rels.clone().into_bytes()),
        ("word/styles.xml".into(), styles.into_bytes()), ("word/numbering.xml".into(), num.into_bytes()), ("word/footnotes.xml".into(), notes(0).into_bytes()), ("word/endnotes.xml".into(), notes(1).into_bytes()),
    ];
    for (n, d) in w.parts { files.push((format!("word/_rels/{n}.rels"), rels.clone().into_bytes())); files.push((format!("word/{n}"), d)) }
    for (n, d) in w.media { files.push((format!("word/{n}"), d)) }
    zip(files, false)
}
