//! A document as a Word file: headings with their styles, lists, tables, footnotes, links, and the formulas as formulas
//! that can be changed there. A .docx file is a ZIP archive of XML parts (ECMA-376).
use crate::doc::{each, plain, Block, Cell, Doc, Look, Run, Side, Table, What};
use crate::export::{safe, tree, Img, Node, Pictures};
use crate::math::mathml;
use crate::util::esc;
use std::collections::HashMap;
use std::io::Write;

/// A ZIP archive of these files.
pub fn zip(files: &[(String, Vec<u8>)]) -> Vec<u8> {
    let mut out = vec![]; let mut list = vec![];
    for (name, d) in files {
        let mut crc = flate2::Crc::new(); crc.update(d); let mut z = flate2::write::DeflateEncoder::new(vec![], flate2::Compression::default()); let packed = z.write_all(d).and_then(|()| z.finish()).unwrap_or_default();
        let (how, body) = if !packed.is_empty() && packed.len() < d.len() { (8u16, &packed[..]) } else { (0, &d[..]) }; let at = out.len() as u32;
        let mut h = vec![]; for x in [20u16, 0x800, how, 0, 0x5c21] { h.extend(x.to_le_bytes()) } for x in [crc.sum(), body.len() as u32, d.len() as u32] { h.extend(x.to_le_bytes()) } h.extend((name.len() as u16).to_le_bytes()); h.extend([0, 0]);
        out.extend(b"PK\x03\x04"); out.extend(&h); out.extend(name.as_bytes()); out.extend(body);
        list.extend(b"PK\x01\x02\x14\x00"); list.extend(&h); list.extend([0; 10]); list.extend(at.to_le_bytes()); list.extend(name.as_bytes());
    }
    let (at, n) = (out.len() as u32, files.len() as u16); out.extend(&list); out.extend(b"PK\x05\x06\0\0\0\0"); for x in [n, n] { out.extend(x.to_le_bytes()) } for x in [list.len() as u32, at] { out.extend(x.to_le_bytes()) } out.extend([0, 0]); out
}
/// Letters XML can hold.
fn text(s: &str) -> String { esc(&s.chars().filter(|c| *c >= ' ' || *c == '\t' || *c == '\n').collect::<String>()) }

// ───────────────────────── formulas (Office Math)
const FONT: &str = "<w:rPr><w:rFonts w:ascii=\"Cambria Math\" w:hAnsi=\"Cambria Math\"/></w:rPr>";
const NOTHING: &str = "<m:r><m:t>\u{200b}</m:t></m:r>";
fn letters(s: &str, how: &str) -> String { if s.is_empty() { String::new() } else { format!("<m:r>{}{FONT}<m:t xml:space=\"preserve\">{}</m:t></m:r>", if how.is_empty() { String::new() } else { format!("<m:rPr>{how}</m:rPr>") }, text(s)) } }
fn sign(n: &Node) -> Option<char> { let n = if n.name == "mrow" && n.kids.len() == 1 { &n.kids[0] } else { n }; if n.name != "mo" { return None } let mut c = n.text.chars(); let a = c.next()?; c.next().is_none().then_some(a) }
fn large(n: &Node) -> bool { sign(n).is_some_and(|c| "∑∏∐∫∬∭⨌∮∯∰⋃⋂⨆⨁⨂⨀⋁⋀⨄".contains(c)) }
/// The inside of a part of a formula: never empty, as Word shows a dotted box there.
fn part(tag: &str, l: &[Node]) -> String { let s = row(l); format!("<m:{tag}>{}</m:{tag}>", if s.is_empty() { NOTHING } else { &s }) }
fn one(tag: &str, n: Option<&Node>) -> String { part(tag, n.map_or(&[], std::slice::from_ref)) }
fn fence(n: &Node) -> bool { n.name == "mo" && n.attr("stretchy") == Some("true") }
fn row(l: &[Node]) -> String {
    let mut o = String::new(); let mut i = 0;
    // ( … ) that grow with what is between them.
    if l.len() >= 2 && fence(&l[0]) && fence(&l[l.len() - 1]) && !l[0].text.contains(['→', '←', '↔']) {
        return format!("<m:d><m:dPr><m:begChr m:val=\"{}\"/><m:endChr m:val=\"{}\"/></m:dPr>{}</m:d>", text(&l[0].text), text(&l[l.len() - 1].text), part("e", &l[1..l.len() - 1]));
    }
    while i < l.len() {
        let n = &l[i]; i += 1;
        let scripts = matches!(n.name.as_str(), "msub" | "msup" | "msubsup" | "munder" | "mover" | "munderover") && n.kids.first().is_some_and(large);
        if scripts || large(n) {
            // What the sign works on goes with it: up to the next + or =.
            let from = i; while i < l.len() && !sign(&l[i]).is_some_and(|c| "+-−±=<>≤≥≈≡,;≠∼→⇒⇔∈".contains(c)) && (i == from || !large(&l[i]) && !l[i].kids.first().is_some_and(large)) { i += 1 }
            let below = !scripts || !matches!(n.name.as_str(), "msup" | "mover"); let above = scripts && !matches!(n.name.as_str(), "msub" | "munder"); let c = if scripts { sign(&n.kids[0]) } else { sign(n) }.unwrap_or('∑');
            let (sub, sup) = (if scripts && below { n.kids.get(1) } else { None }, if above { n.kids.last() } else { None }); let place = if n.name.starts_with("munder") || n.name == "mover" { "undOvr" } else { "subSup" };
            let hide = |tag: &str, x: Option<&Node>| if x.is_none() { format!("<m:{tag} m:val=\"1\"/>") } else { String::new() }; let bare = |tag: &str, x: Option<&Node>| if x.is_none() { format!("<m:{tag}/>") } else { one(tag, x) };
            o += &format!("<m:nary><m:naryPr><m:chr m:val=\"{c}\"/><m:limLoc m:val=\"{place}\"/><m:grow m:val=\"1\"/>{}{}</m:naryPr>{}{}{}</m:nary>", hide("subHide", sub), hide("supHide", sup), bare("sub", sub), bare("sup", sup), part("e", &l[from..i])); continue;
        }
        o += &omml(n);
    }
    o
}
fn omml(n: &Node) -> String {
    let k = |i: usize| n.kids.get(i);
    match n.name.as_str() {
        "mi" if n.text == "∥" => letters("‖", "<m:sty m:val=\"p\"/>"), "mi" => { let s = n.text.replace('\u{2061}', ""); let up = n.attr("mathvariant") == Some("normal") || s.chars().count() > 1 && s.is_ascii(); letters(&s, if up { "<m:sty m:val=\"p\"/>" } else { "" }) + if up && s.len() > 1 && s.is_ascii() { "<m:r><m:t>\u{2009}</m:t></m:r>" } else { "" } }
        "mn" => letters(&n.text, "<m:sty m:val=\"p\"/>"), "mo" => letters(&n.text.replace(['\u{2061}', '\u{2062}', '\u{2063}'], ""), ""), "mtext" => letters(&n.text, "<m:nor/>"),
        "mspace" => { let w: f64 = n.attr("width").and_then(|w| w.trim_end_matches(|c: char| c.is_alphabetic()).parse().ok()).unwrap_or(0.0); if w > 1.5 { letters("\u{2003}\u{2003}", "") } else if w > 0.6 { letters("\u{2003}", "") } else if w > 0.0 { letters("\u{2009}", "") } else { String::new() } }
        "mfrac" => { let bare = n.attr("linethickness").is_some_and(|t| t.starts_with('0')); format!("<m:f>{}{}{}</m:f>", if bare { "<m:fPr><m:type m:val=\"noBar\"/></m:fPr>" } else { "" }, one("num", k(0)), one("den", k(1))) }
        "msqrt" => format!("<m:rad><m:radPr><m:degHide m:val=\"1\"/></m:radPr><m:deg/>{}</m:rad>", part("e", &n.kids)), "mroot" => format!("<m:rad>{}{}</m:rad>", one("deg", k(1)), one("e", k(0))),
        "msub" => format!("<m:sSub>{}{}</m:sSub>", one("e", k(0)), one("sub", k(1))), "msup" => format!("<m:sSup>{}{}</m:sSup>", one("e", k(0)), one("sup", k(1))), "msubsup" => format!("<m:sSubSup>{}{}{}</m:sSubSup>", one("e", k(0)), one("sub", k(1)), one("sup", k(2))),
        "mover" => {
            let c = k(1).and_then(sign).or_else(|| k(1).filter(|n| n.text.chars().count() == 1 && n.kids.is_empty()).and_then(|n| n.text.chars().next())); let e = one("e", k(0));
            let mark = c.and_then(|c| Some(match c { '^' | 'ˆ' | '\u{302}' => '\u{302}', '~' | '˜' | '\u{303}' | '∼' => '\u{303}', '→' | '⃗' => '\u{20d7}', '˙' | '\u{307}' | '.' => '\u{307}', '¨' | '\u{308}' => '\u{308}', 'ˇ' | '\u{30c}' => '\u{30c}', '´' | '\u{301}' => '\u{301}', '`' | '\u{300}' => '\u{300}', '˘' | '\u{306}' => '\u{306}', '˚' | '\u{30a}' => '\u{30a}', _ => return None }));
            if let Some(m) = mark { return format!("<m:acc><m:accPr><m:chr m:val=\"{m}\"/></m:accPr>{e}</m:acc>") }
            match c { Some('¯' | '‾' | '―' | '_' | '\u{304}' | '\u{305}' | '─') => format!("<m:bar><m:barPr><m:pos m:val=\"top\"/></m:barPr>{e}</m:bar>"), Some(c @ ('⏞' | '⎴' | '⏜')) => format!("<m:groupChr><m:groupChrPr><m:chr m:val=\"{c}\"/><m:pos m:val=\"top\"/><m:vertJc m:val=\"bot\"/></m:groupChrPr>{e}</m:groupChr>"), _ => format!("<m:limUpp>{e}{}</m:limUpp>", one("lim", k(1))) }
        }
        "munder" => { let e = one("e", k(0)); match k(1).and_then(sign) { Some(c @ ('⏟' | '⎵' | '⏝')) => format!("<m:groupChr><m:groupChrPr><m:chr m:val=\"{c}\"/></m:groupChrPr>{e}</m:groupChr>"), Some('_' | '¯' | '‾' | '\u{332}' | '―') => format!("<m:bar><m:barPr><m:pos m:val=\"bot\"/></m:barPr>{e}</m:bar>"), _ => format!("<m:limLow>{e}{}</m:limLow>", one("lim", k(1))) } }
        "munderover" => format!("<m:limUpp><m:e><m:limLow>{}{}</m:limLow></m:e>{}</m:limUpp>", one("e", k(0)), one("lim", k(1)), one("lim", k(2))),
        "mtable" => {
            let rows: Vec<Vec<&Node>> = n.kids.iter().filter(|r| r.name == "mtr" || r.name == "mlabeledtr").map(|r| r.kids.iter().filter(|c| c.name == "mtd").collect()).collect(); let kind = n.attr("class").unwrap_or("");
            if kind.contains("align") || kind.contains("split") || kind.contains("gather") { return format!("<m:eqArr>{}</m:eqArr>", rows.iter().map(|r| { let x = r.iter().map(|c| row(&c.kids)).collect::<Vec<_>>().join(&letters("&", "")); format!("<m:e>{}</m:e>", if x.is_empty() { NOTHING } else { &x }) }).collect::<String>()) }
            let wide = rows.iter().map(Vec::len).max().unwrap_or(1); let side = if kind.contains("cases") { "left" } else { "center" };
            format!("<m:m><m:mPr><m:mcs><m:mc><m:mcPr><m:count m:val=\"{wide}\"/><m:mcJc m:val=\"{side}\"/></m:mcPr></m:mc></m:mcs></m:mPr>{}</m:m>", rows.iter().map(|r| format!("<m:mr>{}</m:mr>", (0..wide).map(|i| part("e", r.get(i).map_or(&[], |c| &c.kids))).collect::<String>())).collect::<String>())
        }
        "mphantom" => format!("<m:phant><m:phantPr><m:show m:val=\"0\"/></m:phantPr>{}</m:phant>", part("e", &n.kids)),
        "menclose" => format!("<m:borderBox>{}</m:borderBox>", part("e", &n.kids)), "annotation" => String::new(),
        _ if n.kids.is_empty() => letters(n.text.trim(), ""), _ => row(&n.kids),
    }
}
/// A formula, or its source when it cannot be read.
fn formula(tex: &str, block: bool) -> Option<String> { let m = mathml(tex, block).ok()?; let s = omml(&tree(&m)); (!s.is_empty()).then(|| format!("<m:oMath>{s}</m:oMath>")) }

// ───────────────────────── the document
#[derive(Clone, Default)]
struct At { /** Twips from the left and right end of the text. */ left: i32, right: i32, deep: usize, style: &'static str, /** Width there. */ wide: f64, /** What stands before the first paragraph of an item. */ num: Option<(usize, usize)>, bold: bool }
struct Word<'a> { d: &'a Doc, p: &'a Pictures, marks: HashMap<String, String>, rels: Vec<(String, String, bool)>, media: Vec<(String, Vec<u8>)>, placed: HashMap<usize, String>, lists: Vec<(&'static str, usize)>, feet: Vec<String>, n: usize, high: f64, in_foot: bool, foot_rels: Vec<(String, String, bool)>, plain_math: bool }
const TWIPS: f64 = 1440.0 / 2.54;
fn emu(cm: f64) -> i64 { (cm * 360_000.0) as i64 }

pub fn write(d: &Doc, p: &Pictures, name: &str) -> Vec<u8> {
    // Word has no page as large as a poster: that becomes an ordinary one of the same shape.
    let own; let long = d.paper.0.max(d.paper.1); let d = if long > 55.0 { let k = 29.7 / long; own = Doc { paper: (d.paper.0 * k, d.paper.1 * k), margins: [1.5; 4], ..d.clone() }; &own } else { d };
    let mut marks = HashMap::new(); let mut add = |k: &str| { let n = marks.len() + 1; marks.entry(k.to_string()).or_insert(format!("_place{n}")); }; each(&d.blocks, &mut |r| if let What::Mark(m) = &r.what { add(m) }); for b in &d.blocks { if let Block::Head { id, .. } = b { add(id) } }
    let wide = d.paper.0 - d.margins[0] - d.margins[1]; let high = d.paper.1 - d.margins[2] - d.margins[3];
    let mut w = Word { d, p, marks, rels: vec![], media: vec![], placed: HashMap::new(), lists: vec![], feet: vec![], n: 0, high, in_foot: false, foot_rels: vec![], plain_math: false };
    let body = w.blocks(&d.blocks, &At { wide, style: "BodyText", ..At::default() });
    let t = |cm: f64| (cm * TWIPS).round() as i32; let (pw, ph) = d.paper;
    let doc = format!("{HEAD}<w:document {NS}><w:body>{body}<w:sectPr><w:footerReference w:type=\"default\" r:id=\"rIdFooter\"/><w:pgSz w:w=\"{}\" w:h=\"{}\"{}/><w:pgMar w:top=\"{}\" w:right=\"{}\" w:bottom=\"{}\" w:left=\"{}\" w:header=\"720\" w:footer=\"720\" w:gutter=\"0\"/></w:sectPr></w:body></w:document>", t(pw), t(ph), if pw > ph { " w:orient=\"landscape\"" } else { "" }, t(d.margins[2]), t(d.margins[1]), t(d.margins[3]), t(d.margins[0]));
    let rels = |l: &[(String, String, bool)], more: &str| format!("{HEAD}<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">{more}{}</Relationships>", l.iter().map(|(i, to, pic)| format!("<Relationship Id=\"{i}\" Type=\"{REL}/{}\" Target=\"{}\"{}/>", if *pic { "image" } else { "hyperlink" }, text(to), if *pic { "" } else { " TargetMode=\"External\"" })).collect::<String>());
    let own: String = [("rIdStyles", "styles"), ("rIdNumbering", "numbering"), ("rIdSettings", "settings"), ("rIdNotes", "footnotes"), ("rIdFooter", "footer")].iter().map(|(i, k)| format!("<Relationship Id=\"{i}\" Type=\"{REL}/{k}\" Target=\"{k}.xml\"/>")).collect();
    let notes: String = w.feet.iter().enumerate().map(|(i, f)| format!("<w:footnote w:id=\"{}\"><w:p><w:pPr><w:pStyle w:val=\"FootnoteText\"/></w:pPr><w:r><w:rPr><w:rStyle w:val=\"FootnoteReference\"/></w:rPr><w:footnoteRef/></w:r><w:r><w:t xml:space=\"preserve\"> </w:t></w:r>{f}</w:p></w:footnote>", i + 1)).collect();
    let title = if d.title.trim().is_empty() { name } else { d.title.trim() };
    let mut files: Vec<(String, Vec<u8>)> = [
        ("[Content_Types].xml", format!("{HEAD}<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Default Extension=\"png\" ContentType=\"image/png\"/><Default Extension=\"jpeg\" ContentType=\"image/jpeg\"/><Override PartName=\"/word/document.xml\" ContentType=\"{WML}.document.main+xml\"/>{}<Override PartName=\"/docProps/core.xml\" ContentType=\"application/vnd.openxmlformats-package.core-properties+xml\"/></Types>", ["styles", "numbering", "settings", "footnotes", "footer"].iter().map(|k| format!("<Override PartName=\"/word/{k}.xml\" ContentType=\"{WML}.{k}+xml\"/>")).collect::<String>())),
        ("_rels/.rels", format!("{HEAD}<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"{REL}/officeDocument\" Target=\"word/document.xml\"/><Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties\" Target=\"docProps/core.xml\"/></Relationships>")),
        ("docProps/core.xml", format!("{HEAD}<cp:coreProperties xmlns:cp=\"http://schemas.openxmlformats.org/package/2006/metadata/core-properties\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\"><dc:title>{}</dc:title><dc:creator>{}</dc:creator></cp:coreProperties>", text(title), text(&d.author))),
        ("word/document.xml", doc), ("word/_rels/document.xml.rels", rels(&w.rels, &own)), ("word/_rels/footnotes.xml.rels", rels(&w.foot_rels, "")),
        ("word/styles.xml", styles(d)), ("word/numbering.xml", numbering(&w.lists)),
        ("word/settings.xml", format!("{HEAD}<w:settings {NS}><w:zoom w:percent=\"100\"/>{}<w:defaultTabStop w:val=\"720\"/><w:footnotePr><w:footnote w:id=\"-1\"/><w:footnote w:id=\"0\"/></w:footnotePr><w:compat><w:doNotExpandShiftReturn/><w:compatSetting w:name=\"compatibilityMode\" w:uri=\"http://schemas.microsoft.com/office/word\" w:val=\"15\"/></w:compat><m:mathPr><m:mathFont m:val=\"Cambria Math\"/><m:defJc m:val=\"center\"/></m:mathPr></w:settings>", if d.blocks.iter().any(|b| matches!(b, Block::Contents)) && doc_heads(d).is_empty() { "<w:updateFields w:val=\"true\"/>" } else { "" })),
        ("word/footnotes.xml", format!("{HEAD}<w:footnotes {NS}><w:footnote w:type=\"separator\" w:id=\"-1\"><w:p><w:r><w:separator/></w:r></w:p></w:footnote><w:footnote w:type=\"continuationSeparator\" w:id=\"0\"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>{notes}</w:footnotes>")),
        ("word/footer.xml", format!("{HEAD}<w:ftr {NS}><w:p><w:pPr><w:jc w:val=\"center\"/></w:pPr><w:r><w:fldChar w:fldCharType=\"begin\"/></w:r><w:r><w:instrText xml:space=\"preserve\"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType=\"separate\"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType=\"end\"/></w:r></w:p></w:ftr>")),
    ].into_iter().map(|(n, s)| (n.to_string(), s.into_bytes())).collect();
    files.extend(w.media.into_iter().map(|(n, d)| (format!("word/{n}"), d))); zip(&files)
}
fn doc_heads(d: &Doc) -> Vec<(usize, String, String)> { d.blocks.iter().filter_map(|b| match b { Block::Head { level, number, runs, id } if d.class != "beamer" || *level == 1 => Some((*level, format!("{number}{}{}", if number.is_empty() { "" } else { "  " }, plain(runs)), id.clone())), _ => None }).collect() }
const HEAD: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n";
const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const WML: &str = "application/vnd.openxmlformats-officedocument.wordprocessingml";
const NS: &str = "xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\" xmlns:m=\"http://schemas.openxmlformats.org/officeDocument/2006/math\" xmlns:wp=\"http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing\" xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" xmlns:pic=\"http://schemas.openxmlformats.org/drawingml/2006/picture\"";

/// Half points of the document's letters.
fn size(d: &Doc) -> u32 { let o = d.pre.find("\\documentclass").map_or("", |i| d.pre[i..].lines().next().unwrap_or("")); if d.class == "beamer" { 36 } else if o.contains("12pt") { 24 } else if o.contains("11pt") { 22 } else { 20 } }
fn styles(d: &Doc) -> String {
    let sz = size(d); let far = if d.korean { "바탕" } else { "Batang" }; let lang = if d.korean { "ko-KR" } else { "en-US" };
    let para = |id: &str, name: &str, ppr: &str, rpr: &str| format!("<w:style w:type=\"paragraph\" w:styleId=\"{id}\"><w:name w:val=\"{name}\"/><w:basedOn w:val=\"Normal\"/><w:qFormat/><w:pPr>{ppr}</w:pPr><w:rPr>{rpr}</w:rPr></w:style>");
    let mut s = format!("{HEAD}<w:styles {NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii=\"Times New Roman\" w:hAnsi=\"Times New Roman\" w:cs=\"Times New Roman\" w:eastAsia=\"{far}\"/><w:sz w:val=\"{sz}\"/><w:szCs w:val=\"{sz}\"/><w:lang w:val=\"en-US\" w:eastAsia=\"{lang}\"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after=\"0\" w:line=\"276\" w:lineRule=\"auto\"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type=\"paragraph\" w:default=\"1\" w:styleId=\"Normal\"><w:name w:val=\"Normal\"/><w:qFormat/></w:style><w:style w:type=\"character\" w:default=\"1\" w:styleId=\"DefaultParagraphFont\"><w:name w:val=\"Default Paragraph Font\"/></w:style><w:style w:type=\"table\" w:default=\"1\" w:styleId=\"TableNormal\"><w:name w:val=\"Normal Table\"/><w:tblPr><w:tblInd w:w=\"0\" w:type=\"dxa\"/><w:tblCellMar><w:top w:w=\"0\" w:type=\"dxa\"/><w:left w:w=\"108\" w:type=\"dxa\"/><w:bottom w:w=\"0\" w:type=\"dxa\"/><w:right w:w=\"108\" w:type=\"dxa\"/></w:tblCellMar></w:tblPr></w:style>");
    for (i, k) in [160u32, 130, 112, 100, 100, 100].iter().enumerate() { s += &para(&format!("Heading{}", i + 1), &format!("heading {}", i + 1), &format!("<w:keepNext/><w:keepLines/><w:spacing w:before=\"{}\" w:after=\"120\"/><w:outlineLvl w:val=\"{i}\"/>", 360 - 40 * i), &format!("<w:b/><w:sz w:val=\"{0}\"/><w:szCs w:val=\"{0}\"/>", sz * k / 100)) }
    s += &para("Title", "Title", "<w:spacing w:before=\"240\" w:after=\"160\"/><w:jc w:val=\"center\"/>", &format!("<w:sz w:val=\"{0}\"/><w:szCs w:val=\"{0}\"/>", sz * 17 / 10));
    s += &para("Subtitle", "Subtitle", "<w:spacing w:after=\"120\"/><w:jc w:val=\"center\"/>", &format!("<w:sz w:val=\"{0}\"/><w:szCs w:val=\"{0}\"/>", sz * 11 / 10));
    s += &para("BodyText", "Body Text", "<w:spacing w:after=\"120\"/><w:jc w:val=\"both\"/>", ""); s += &para("ListParagraph", "List Paragraph", "<w:spacing w:after=\"60\"/><w:jc w:val=\"both\"/>", ""); s += &para("Quote", "Quote", "<w:spacing w:after=\"120\"/><w:jc w:val=\"both\"/>", "");
    s += &para("Caption", "caption", "<w:spacing w:before=\"80\" w:after=\"160\"/><w:jc w:val=\"center\"/>", ""); s += &para("TableText", "Table Text", "<w:spacing w:before=\"30\" w:after=\"30\" w:line=\"240\" w:lineRule=\"auto\"/>", "");
    s += &para("Code", "Code", "<w:pBdr><w:top w:val=\"single\" w:sz=\"4\" w:space=\"4\" w:color=\"D5DAE0\"/><w:left w:val=\"single\" w:sz=\"4\" w:space=\"6\" w:color=\"D5DAE0\"/><w:bottom w:val=\"single\" w:sz=\"4\" w:space=\"4\" w:color=\"D5DAE0\"/><w:right w:val=\"single\" w:sz=\"4\" w:space=\"6\" w:color=\"D5DAE0\"/></w:pBdr><w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"F5F6F8\"/><w:spacing w:before=\"120\" w:after=\"160\" w:line=\"240\" w:lineRule=\"auto\"/>", &format!("<w:rFonts w:ascii=\"Consolas\" w:hAnsi=\"Consolas\" w:cs=\"Consolas\" w:eastAsia=\"돋움체\"/><w:noProof/><w:sz w:val=\"{0}\"/><w:szCs w:val=\"{0}\"/>", sz * 88 / 100));
    s += &para("Bibliography", "Bibliography", "<w:spacing w:after=\"80\"/><w:ind w:left=\"567\" w:hanging=\"567\"/>", ""); s += &para("FootnoteText", "footnote text", "<w:spacing w:line=\"240\" w:lineRule=\"auto\"/>", &format!("<w:sz w:val=\"{0}\"/><w:szCs w:val=\"{0}\"/>", sz * 85 / 100));
    for i in 0..3 { s += &para(&format!("TOC{}", i + 1), &format!("toc {}", i + 1), &format!("<w:tabs><w:tab w:val=\"right\" w:leader=\"dot\" w:pos=\"{}\"/></w:tabs><w:spacing w:after=\"40\"/><w:ind w:left=\"{}\"/>", ((d.paper.0 - d.margins[0] - d.margins[1]) * TWIPS) as i32, i * 360), "") }
    s + "<w:style w:type=\"character\" w:styleId=\"FootnoteReference\"><w:name w:val=\"footnote reference\"/><w:rPr><w:vertAlign w:val=\"superscript\"/></w:rPr></w:style><w:style w:type=\"character\" w:styleId=\"Hyperlink\"><w:name w:val=\"Hyperlink\"/><w:rPr><w:color w:val=\"0B5CAD\"/></w:rPr></w:style></w:styles>"
}
/// Every list counts for itself.
fn numbering(l: &[(&'static str, usize)]) -> String {
    let mut a = String::new(); let mut b = String::new();
    for (i, (kind, deep)) in l.iter().enumerate() {
        let left = 720 + 360 * *deep as i32; let (how, sign) = match *kind { "" => ("bullet", ["•", "–", "∗", "·"][deep % 4]), "a" => ("lowerLetter", "(%1)"), "A" => ("upperLetter", "%1."), "i" => ("lowerRoman", "%1."), "I" => ("upperRoman", "%1."), _ => ("decimal", "%1.") };
        a += &format!("<w:abstractNum w:abstractNumId=\"{i}\"><w:multiLevelType w:val=\"singleLevel\"/><w:lvl w:ilvl=\"0\"><w:start w:val=\"1\"/><w:numFmt w:val=\"{how}\"/><w:lvlText w:val=\"{sign}\"/><w:lvlJc w:val=\"left\"/><w:pPr><w:ind w:left=\"{left}\" w:hanging=\"360\"/></w:pPr></w:lvl></w:abstractNum>"); b += &format!("<w:num w:numId=\"{0}\"><w:abstractNumId w:val=\"{i}\"/></w:num>", i + 1);
    }
    format!("{HEAD}<w:numbering {NS}>{a}{b}</w:numbering>")
}
/// The properties of a run, in the order the standard asks for.
fn look(k: &Look, base: u32, more_bold: bool, link: bool) -> String {
    let mut s = String::new(); if link { s += "<w:rStyle w:val=\"Hyperlink\"/>" }
    if k.mono { s += "<w:rFonts w:ascii=\"Consolas\" w:hAnsi=\"Consolas\" w:cs=\"Consolas\" w:eastAsia=\"돋움체\"/>" } else if k.sans { s += "<w:rFonts w:ascii=\"Arial\" w:hAnsi=\"Arial\" w:cs=\"Arial\" w:eastAsia=\"맑은 고딕\"/>" }
    for (on, t) in [(k.bold || more_bold, "<w:b/>"), (k.italic, "<w:i/>"), (k.caps, "<w:smallCaps/>"), (k.strike, "<w:strike/>")] { if on { s += t } }
    if !k.color.is_empty() { s += &format!("<w:color w:val=\"{}\"/>", text(&k.color)) } if k.size > 0 { s += &format!("<w:sz w:val=\"{0}\"/><w:szCs w:val=\"{0}\"/>", (base * k.size as u32 / 100).clamp(8, 400)) }
    if k.under { s += "<w:u w:val=\"single\"/>" } if k.shift != 0 { s += &format!("<w:vertAlign w:val=\"{}\"/>", if k.shift > 0 { "superscript" } else { "subscript" }) }
    if s.is_empty() { s } else { format!("<w:rPr>{s}</w:rPr>") }
}
impl Word<'_> {
    fn blocks(&mut self, l: &[Block], at: &At) -> String { let mut o = String::new(); let mut at = at.clone(); for (i, b) in l.iter().enumerate() { let s = self.block(b, &at); let next = l[i + 1..].iter().find(|b| !matches!(b, Block::Para { runs, .. } if runs.iter().all(|r| matches!(r.what, What::Mark(_))))); o += &if matches!(b, Block::Caption { .. }) && matches!(next, Some(Block::Table(_) | Block::Code(_))) { s.replacen("<w:pStyle w:val=\"Caption\"/>", "<w:pStyle w:val=\"Caption\"/><w:keepNext/>", 1) } else { s }; at.num = None } o }
    fn para(&self, style: &str, at: &At, more: &str, inside: &str) -> String {
        // The order of these is the standard's: style, numbers, (borders), spacing, indent, side.
        let num = at.num.map_or(String::new(), |(n, _)| if n == 0 { String::new() } else { format!("<w:numPr><w:ilvl w:val=\"0\"/><w:numId w:val=\"{n}\"/></w:numPr>") });
        let ind = if at.num.is_some_and(|n| n.0 > 0) || at.left == 0 && at.right == 0 { String::new() } else { format!("<w:ind w:left=\"{}\" w:right=\"{}\"{}/>", at.left, at.right, if at.num.is_some() { " w:hanging=\"360\"" } else { "" }) };
        format!("<w:p><w:pPr><w:pStyle w:val=\"{style}\"/>{num}{ind}{more}</w:pPr>{inside}</w:p>")
    }
    fn block(&mut self, b: &Block, at: &At) -> String {
        let jc = |s: Side| match s { Side::None => "", Side::Left => "<w:jc w:val=\"left\"/>", Side::Centre => "<w:jc w:val=\"center\"/>", Side::Right => "<w:jc w:val=\"right\"/>" };
        match b {
            Block::Head { level, number, runs, id } => { let r = self.runs(runs, at); let m = self.mark(id); let n = if number.is_empty() { String::new() } else { format!("<w:r><w:t xml:space=\"preserve\">{}\u{2002}</w:t></w:r>", text(number)) }; self.para(&format!("Heading{}", (*level).clamp(1, 6)), at, "", &format!("{m}{n}{r}")) }
            Block::Title { title, author, date } => { let t = self.runs(title, at); let mut o = self.para("Title", at, "", &t); for x in [author, date] { if !plain(x).trim().is_empty() { let r = self.runs(x, at); o += &self.para("Subtitle", at, "", &r) } } o + "<w:p/>" }
            // Places alone may stand between paragraphs.
            Block::Para { runs, .. } if runs.iter().all(|r| matches!(r.what, What::Mark(_))) => self.runs(runs, at),
            Block::Para { runs, side } => { let picture = runs.iter().any(|r| matches!(r.what, What::Picture(_) | What::Drawing(_))); let r = self.runs(runs, at); let more = if picture { format!("<w:spacing w:before=\"120\" w:after=\"60\" w:line=\"240\" w:lineRule=\"auto\"/>{}", jc(*side)) } else { jc(*side).into() }; if picture { let num = at.num.map_or(String::new(), |(n, _)| if n > 0 { format!("<w:numPr><w:ilvl w:val=\"0\"/><w:numId w:val=\"{n}\"/></w:numPr>") } else { String::new() }); return format!("<w:p><w:pPr><w:pStyle w:val=\"{}\"/><w:keepNext/>{num}{more}</w:pPr>{r}</w:p>", at.style) } self.para(at.style, at, &more, &r) }
            Block::List { number, items } => {
                let named = number.is_empty() && items.iter().any(|i| i.word.is_some()); let n = if named { 0 } else { self.lists.push((number, at.deep)); self.lists.len() }; let left = 720 + 360 * at.deep as i32; let mut o = String::new();
                for i in items {
                    let mut to = At { left, deep: at.deep + 1, style: "ListParagraph", num: Some((if i.word.is_some() { 0 } else { n }, 0)), wide: at.wide - left as f64 / TWIPS, ..at.clone() };
                    let word = i.word.as_ref().map(|w| { let mut r = self.runs(w, &At { bold: named, ..at.clone() }); r += "<w:r><w:t xml:space=\"preserve\">\u{2002}</w:t></w:r>"; r }).unwrap_or_default();
                    match i.blocks.split_first() { Some((Block::Para { runs, side }, rest)) => { let r = self.runs(runs, &to); o += &self.para(to.style, &to, jc(*side), &format!("{word}{r}")); to.num = None; o += &self.blocks(rest, &to) } _ => { o += &self.para(to.style, &to, "", &word); to.num = None; o += &self.blocks(&i.blocks, &to) } }
                }
                o
            }
            Block::Table(t) => self.table(t, at),
            Block::Caption { name, runs } => { let mut r = format!("<w:r><w:rPr><w:b/></w:rPr><w:t xml:space=\"preserve\">{}{}</w:t></w:r>", text(name), if name.is_empty() || runs.is_empty() { "" } else { ". " }); r += &self.runs(runs, at); self.para("Caption", at, "", &r) }
            Block::Math { tex, number } => {
                let Some(f) = formula(tex, true) else { return self.block(&Block::Code(tex.clone()), at) }; let f = format!("<m:oMathPara>{f}</m:oMathPara>");
                if number.is_empty() { return self.para(at.style, at, "<w:jc w:val=\"center\"/>", &f) }
                // The formula in the middle, its number at the end of the line.
                let all = (at.wide * TWIPS) as i32; let end = 200 + 130 * number.chars().count().max(3) as i32 + 216; let w = [end, all - 2 * end, end]; let c = |i: usize, x: &str| format!("<w:tc><w:tcPr><w:tcW w:w=\"{}\" w:type=\"dxa\"/><w:vAlign w:val=\"center\"/></w:tcPr>{x}</w:tc>", w[i]);
                format!("<w:tbl><w:tblPr><w:tblW w:w=\"{all}\" w:type=\"dxa\"/><w:tblInd w:w=\"{}\" w:type=\"dxa\"/><w:tblLayout w:type=\"fixed\"/><w:tblCellMar><w:left w:w=\"0\" w:type=\"dxa\"/><w:right w:w=\"0\" w:type=\"dxa\"/></w:tblCellMar></w:tblPr><w:tblGrid>{}</w:tblGrid><w:tr><w:trPr><w:cantSplit/></w:trPr>{}{}{}</w:tr></w:tbl><w:p><w:pPr><w:spacing w:after=\"0\" w:line=\"120\" w:lineRule=\"exact\"/></w:pPr></w:p>", at.left, w.iter().map(|w| format!("<w:gridCol w:w=\"{w}\"/>")).collect::<String>(), c(0, "<w:p/>"), c(1, &format!("<w:p><w:pPr><w:jc w:val=\"center\"/></w:pPr>{f}</w:p>")), c(2, &format!("<w:p><w:pPr><w:jc w:val=\"right\"/></w:pPr><w:r><w:t>({})</w:t></w:r></w:p>", text(number))))
            }
            Block::Code(c) => { let l: Vec<String> = c.lines().map(|l| format!("<w:t xml:space=\"preserve\">{}</w:t>", text(&l.replace('\t', "    ")))).collect(); let mut o = At { ..at.clone() }; if o.left == 0 && o.right == 0 { (o.left, o.right) = (120, 120) } self.para("Code", &o, "", &format!("<w:r>{}</w:r>", l.join("<w:br/>"))) }
            Block::Quote(b) => self.blocks(b, &At { left: at.left + 567, right: at.right + 567, wide: at.wide - 2.0, style: "Quote", ..at.clone() }),
            Block::Boxed { title, blocks } => {
                let wide = (at.wide * TWIPS) as i32; let line = |c: &str| ["top", "left", "bottom", "right"].iter().map(|s| format!("<w:{s} w:val=\"single\" w:sz=\"6\" w:space=\"0\" w:color=\"{c}\"/>")).collect::<String>(); let to = At { wide: at.wide - 0.6, left: 0, right: 0, num: None, style: "BodyText", ..at.clone() };
                let head = if plain(title).trim().is_empty() { String::new() } else { let r = self.runs(title, &At { bold: true, ..to.clone() }); format!("<w:tr><w:tc><w:tcPr><w:tcW w:w=\"{wide}\" w:type=\"dxa\"/><w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"E6EEF8\"/></w:tcPr>{}</w:tc></w:tr>", self.para("TableText", &to, "", &r)) }; let mut b = self.blocks(blocks, &to); if b.is_empty() || b.ends_with("</w:tbl>") { b += "<w:p/>" }
                format!("<w:tbl><w:tblPr><w:tblW w:w=\"{wide}\" w:type=\"dxa\"/><w:tblInd w:w=\"{}\" w:type=\"dxa\"/><w:tblBorders>{}</w:tblBorders><w:tblLayout w:type=\"fixed\"/><w:tblCellMar><w:top w:w=\"60\" w:type=\"dxa\"/><w:left w:w=\"160\" w:type=\"dxa\"/><w:right w:w=\"160\" w:type=\"dxa\"/></w:tblCellMar></w:tblPr><w:tblGrid><w:gridCol w:w=\"{wide}\"/></w:tblGrid>{head}<w:tr><w:tc><w:tcPr><w:tcW w:w=\"{wide}\" w:type=\"dxa\"/></w:tcPr>{b}</w:tc></w:tr></w:tbl><w:p><w:pPr><w:spacing w:after=\"80\" w:line=\"160\" w:lineRule=\"exact\"/></w:pPr></w:p>", at.left, line("9DB4D0"))
            }
            Block::Sources(l) => l.iter().map(|(n, r)| { let r = self.runs(r, at); self.para("Bibliography", at, "", &format!("<w:r><w:t>[{}]</w:t></w:r><w:r><w:tab/></w:r>{r}", text(n))) }).collect(),
            Block::Contents => self.contents(),
            Block::Rule => "<w:p><w:pPr><w:pBdr><w:bottom w:val=\"single\" w:sz=\"6\" w:space=\"1\" w:color=\"808080\"/></w:pBdr><w:spacing w:after=\"160\"/></w:pPr></w:p>".into(),
            Block::NewPage => "<w:p><w:r><w:br w:type=\"page\"/></w:r></w:p>".into(),
        }
    }
    /// The table of contents: a field that Word writes anew, with the headings already in it.
    fn contents(&mut self) -> String {
        let l: Vec<_> = doc_heads(self.d).into_iter().filter(|h| h.0 <= 3).collect(); let mut o = String::new(); let n = l.len();
        for (i, (level, words, id)) in l.iter().enumerate() {
            let begin = if i == 0 { "<w:r><w:fldChar w:fldCharType=\"begin\"/></w:r><w:r><w:instrText xml:space=\"preserve\"> TOC \\o \"1-3\" \\h \\z </w:instrText></w:r><w:r><w:fldChar w:fldCharType=\"separate\"/></w:r>" } else { "" }; let end = if i + 1 == n { "<w:r><w:fldChar w:fldCharType=\"end\"/></w:r>" } else { "" }; let to = self.marks.get(id).cloned().unwrap_or_default();
            o += &format!("<w:p><w:pPr><w:pStyle w:val=\"TOC{}\"/></w:pPr>{begin}<w:hyperlink w:anchor=\"{to}\"><w:r><w:t xml:space=\"preserve\">{}</w:t></w:r><w:r><w:tab/></w:r><w:r><w:fldChar w:fldCharType=\"begin\"/></w:r><w:r><w:instrText xml:space=\"preserve\"> PAGEREF {to} \\h </w:instrText></w:r><w:r><w:fldChar w:fldCharType=\"separate\"/></w:r><w:r><w:t> </w:t></w:r><w:r><w:fldChar w:fldCharType=\"end\"/></w:r></w:hyperlink>{end}</w:p>", (*level).clamp(1, 3), text(words));
        } o
    }
    fn table(&mut self, t: &Table, at: &At) -> String {
        let cols = t.rows.iter().map(|r| r.iter().map(|c| c.across.max(1)).sum::<usize>()).max().unwrap_or(1).max(1);
        // Widths by the longest words, as a program that does not measure them itself takes them from here.
        let long = |s: &str| s.chars().map(|c| if c > '\u{1100}' { 2.0 } else { 1.05 }).sum::<f64>(); let mut w = vec![3.0f64; cols];
        for r in &t.rows { let mut i = 0; for c in r { let n = c.across.max(1); if n == 1 && i < cols { let picture = c.runs.iter().any(|r| matches!(r.what, What::Picture(_) | What::Drawing(_))); w[i] = w[i].max(if picture { 40.0 } else { plain(&c.runs).split("  ").map(long).fold(0.0, f64::max) }.min(70.0)) } i += n } }
        let most = at.wide * TWIPS; let k = size(self.d) as f64 * 5.2; let mut w: Vec<f64> = w.iter().map(|x| x * k + 240.0).collect(); let sum: f64 = w.iter().sum(); if sum > most { for x in &mut w { *x *= most / sum } }
        let line = |s: &str, z: u32| format!("<w:{s} w:val=\"single\" w:sz=\"{z}\" w:space=\"0\" w:color=\"auto\"/>");
        let borders = if t.lines { ["top", "left", "bottom", "right", "insideH", "insideV"].iter().map(|s| line(s, 4)).collect::<String>() } else { line("top", 8) + &line("bottom", 8) };
        let mut o = format!("<w:tbl><w:tblPr><w:tblW w:w=\"0\" w:type=\"auto\"/><w:jc w:val=\"{}\"/><w:tblBorders>{borders}</w:tblBorders></w:tblPr><w:tblGrid>{}</w:tblGrid>", match t.side { Side::Centre => "center", Side::Right => "right", _ => "left" }, w.iter().map(|w| format!("<w:gridCol w:w=\"{}\"/>", *w as i32)).collect::<String>());
        let inner = At { wide: at.wide / cols as f64, left: 0, right: 0, num: None, style: "TableText", ..at.clone() }; let mut open = vec![0usize; cols];
        for (y, r) in t.rows.iter().enumerate() {
            o += "<w:tr><w:trPr><w:cantSplit/>"; if y < t.head { o += "<w:tblHeader/>" } o += "</w:trPr>"; let mut x = 0;
            let blank = Cell { across: 1, down: 1, ..Cell::default() }; let mut cells = r.iter();
            while x < cols {
                let c = cells.next().unwrap_or(&blank); let n = c.across.max(1).min(cols - x); let mut p = format!("<w:tcW w:w=\"{}\" w:type=\"dxa\"/>", w[x..x + n].iter().sum::<f64>() as i32); if n > 1 { p += &format!("<w:gridSpan w:val=\"{n}\"/>") }
                let kept = c.covered && open[x] > 0; if kept { open[x] -= 1; p += "<w:vMerge/>" } else if c.down > 1 { open[x] = c.down - 1; p += "<w:vMerge w:val=\"restart\"/>" } if y + 1 == t.head && !t.lines {  p += &format!("<w:tcBorders>{}</w:tcBorders>", line("bottom", 4)) } if !c.fill.is_empty() { p += &format!("<w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"{}\"/>", c.fill) } if c.down > 1 || kept { p += "<w:vAlign w:val=\"center\"/>" }
                let runs = self.runs(&c.runs, &inner); let jc = match c.side { Side::Centre => "<w:jc w:val=\"center\"/>", Side::Right => "<w:jc w:val=\"right\"/>", _ => "" }; o += &format!("<w:tc><w:tcPr>{p}</w:tcPr><w:p><w:pPr><w:pStyle w:val=\"TableText\"/>{jc}</w:pPr>{runs}</w:p></w:tc>"); x += n;
            }
            o += "</w:tr>";
        }
        o + "</w:tbl><w:p><w:pPr><w:spacing w:after=\"80\" w:line=\"160\" w:lineRule=\"exact\"/></w:pPr></w:p>"
    }
    fn mark(&mut self, k: &str) -> String { self.n += 1; self.marks.get(k).map_or(String::new(), |m| format!("<w:bookmarkStart w:id=\"{0}\" w:name=\"{m}\"/><w:bookmarkEnd w:id=\"{0}\"/>", self.n)) }
    fn runs(&mut self, l: &[Run], at: &At) -> String { l.iter().map(|r| self.run(r, at, false)).collect() }
    fn run(&mut self, r: &Run, at: &At, link: bool) -> String {
        let base = if self.in_foot { size(self.d) * 85 / 100 } else { size(self.d) }; let rpr = look(&r.look, base, at.bold, link); let words = |s: &str| if s.is_empty() { String::new() } else { format!("<w:r>{rpr}<w:t xml:space=\"preserve\">{}</w:t></w:r>", text(s)) };
        let inside = |w: &Self, k: &str, s: &str| match w.marks.get(k) { Some(m) => format!("<w:hyperlink w:anchor=\"{m}\">{}</w:hyperlink>", words(s)), None => words(s) };
        match &r.what {
            What::Words(s) => words(s), What::Math(t) => match if self.plain_math { None } else { formula(t, false) } { Some(f) => f, None => words(&crate::export::math_words(t)) }, What::Break => format!("<w:r>{rpr}<w:br/></w:r>"), What::Tab => "<w:r><w:tab/></w:r>".into(),
            What::Mark(m) => self.mark(m), What::Ref { key, words, .. } => inside(self, key, words), What::Cite { keys, words, .. } => inside(self, &format!("cite.{}", keys.first().map_or("", |k| k)), words),
            What::Link { to, runs } => {
                if link { return runs.iter().map(|r| self.run(r, at, true)).collect() } let x: String = runs.iter().map(|r| self.run(r, at, true)).collect();
                if let Some(k) = to.strip_prefix('#') { return self.marks.get(k).map_or(x.clone(), |m| format!("<w:hyperlink w:anchor=\"{m}\">{x}</w:hyperlink>")) } if !safe(to) || x.is_empty() { return x }
                let l = if self.in_foot { &mut self.foot_rels } else { &mut self.rels }; let id = match l.iter().find(|r| r.1 == *to && !r.2) { Some(r) => r.0.clone(), None => { let id = format!("rIdL{}", l.len() + 1); l.push((id.clone(), to.replace(' ', "%20"), false)); id } }; format!("<w:hyperlink r:id=\"{id}\">{x}</w:hyperlink>")
            }
            What::Foot(l) => { if self.in_foot { return self.runs(l, at) } self.in_foot = true; let x = self.runs(l, &At { bold: false, ..at.clone() }); self.in_foot = false; self.feet.push(x); format!("<w:r><w:rPr><w:rStyle w:val=\"FootnoteReference\"/></w:rPr><w:footnoteReference w:id=\"{}\"/></w:r>", self.feet.len()) }
            What::Picture(p) => { let all = self.p; match all.files.get(&p.name) { Some(i) if !self.in_foot => { let s = i.placed(p, (at.wide, self.high)); self.picture(i, s, &p.name) } _ => words(&format!("[{}]", p.name)) } }
            What::Drawing(n) => { let all = self.p; match all.drawn.get(*n) { Some(Some(i)) if !self.in_foot => { let k = (at.wide / i.wide).min(self.high / i.high).min(1.0); self.picture(i, (i.wide * k, i.high * k), "") } _ => { let s = self.d.drawings.get(*n).cloned().unwrap_or_default(); let k = Look { mono: true, size: 80, ..Look::default() }; let rpr = look(&k, base, false, false); s.trim().lines().enumerate().map(|(i, l)| format!("<w:r>{rpr}{}<w:t xml:space=\"preserve\">{}</w:t></w:r>", if i > 0 { "<w:br/>" } else { "" }, text(l))).collect() } } }
        }
    }
    fn picture(&mut self, i: &Img, (w, h): (f64, f64), name: &str) -> String {
        let key = i.data.as_ptr() as usize; let id = match self.placed.get(&key) { Some(id) => id.clone(), None => { let n = self.media.len() + 1; let file = format!("media/picture{n}.{}", i.kind); self.media.push((file.clone(), i.data.clone())); let id = format!("rIdP{n}"); self.rels.push((id.clone(), file, true)); self.placed.insert(key, id.clone()); id } };
        self.n += 1; let (n, w, h, name) = (self.n, emu(w), emu(h), text(name));
        format!("<w:r><w:drawing><wp:inline distT=\"0\" distB=\"0\" distL=\"0\" distR=\"0\"><wp:extent cx=\"{w}\" cy=\"{h}\"/><wp:docPr id=\"{n}\" name=\"Picture {n}\" descr=\"{name}\"/><a:graphic><a:graphicData uri=\"http://schemas.openxmlformats.org/drawingml/2006/picture\"><pic:pic><pic:nvPicPr><pic:cNvPr id=\"{n}\" name=\"Picture {n}\"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed=\"{id}\"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"{w}\" cy=\"{h}\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>")
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::export::tests::{pictures, BIB, TEXT};
    /// Every element that is opened is closed, in order.
    fn sound(s: &str) { let mut open: Vec<&str> = vec![]; let mut i = 0; while let Some(a) = s[i..].find('<') { let a = i + a; let z = a + s[a..].find('>').expect("the end of a tag"); let t = &s[a + 1..z]; i = z + 1; if t.starts_with('?') { continue } if let Some(n) = t.strip_prefix('/') { assert_eq!(open.pop(), Some(n), "near {}", &s[a.saturating_sub(120).min(a)..z.min(s.len())]) } else if !t.ends_with('/') { open.push(t.split_whitespace().next().unwrap_or("")) } } assert!(open.is_empty(), "{open:?}") }
    fn math(t: &str) -> String { let s = formula(t, true).unwrap_or_else(|| panic!("{t}")); sound(&s); s }
    #[test]
    fn formulas_can_be_changed_in_word() {
        for (t, w) in [("\\sum_{i=1}^n x_i + 1", "<m:nary>"), ("\\int_0^1 f\\,dx", "m:val=\"∫\""), ("\\frac{a}{b}", "<m:f>"), ("\\binom{n}{k}", "noBar"), ("\\sqrt[3]{x}", "<m:deg>"), ("\\sqrt{x}", "degHide"), ("\\left( \\frac12 \\right]", "<m:endChr m:val=\"]\"/>"), ("\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}", "<m:count m:val=\"2\"/>"), ("\\begin{cases}1&x\\\\2&y\\end{cases}", "m:val=\"left\""), ("\\begin{aligned}a&=b\\\\c&=d\\end{aligned}", "<m:eqArr>"), ("\\hat x", "m:val=\"\u{302}\""), ("\\vec v", "m:val=\"\u{20d7}\""), ("\\lim_{x\\to 0} x", "<m:limLow>"), ("\\sin x", "m:val=\"p\""), ("x_1^2", "<m:sSubSup>"), ("a < b", "&lt;")] { let s = math(t); assert!(s.contains(w), "{t}: {s}") }
        assert!(math("\\sum_{i} a_i = 3").contains("</m:e></m:nary>"));
    }
    #[test]
    fn a_word_document() {
        let d = crate::doc::read(TEXT, BIB, "2026-01-02"); let p = pictures(); let mut w = Word { d: &d, p: &p, marks: HashMap::new(), rels: vec![], media: vec![], placed: HashMap::new(), lists: vec![], feet: vec![], n: 0, high: 20.0, in_foot: false, foot_rels: vec![], plain_math: false };
        let s = w.blocks(&d.blocks, &At { wide: 16.0, style: "BodyText", ..At::default() }); sound(&s); for x in &w.feet { sound(x) } sound(&styles(&d)); sound(&numbering(&w.lists));
        for x in ["Heading1", "<w:b/>", "<w:i/>", "Consolas", "<w:gridSpan w:val=\"2\"/>", "<w:tblHeader/>", "<m:nary>", "(1)", "footnoteReference", "TOC", "rIdL1", "rIdP1", "rIdP2", "Bibliography", "x = 1 &lt; 2"] { assert!(s.contains(x), "{x}\n{s}") }
        assert_eq!(w.lists.len(), 2); let z = write(&d, &p, "x"); assert!(z.starts_with(b"PK") && z.windows(17).any(|w| w == b"word/document.xml"));
        if let Some(to) = std::env::var_os("MYOMNIDOCS_KEEP") { std::fs::write(std::path::Path::new(&to).join("test.docx"), z).unwrap() }
    }
}
