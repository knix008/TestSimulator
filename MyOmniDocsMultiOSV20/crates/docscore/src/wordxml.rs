//! The single-file XML word processing format of 2003 (`w:wordDocument`), read and written by way of the
//! .docx package: reading turns the file into a package (document, styles, numbering, notes, comments,
//! headers and footers, pictures, properties) that import/docx.rs reads; writing turns the package that
//! export/docx.rs made into the one file. The two vocabularies are mostly the same; what differs is
//! translated here (lists, notes and headers inline, pictures as base64, changes and comments as
//! annotations, a few names).

use crate::util::{self, attr, xml_escape};
use base64::Engine;
use roxmltree::Node;
use std::collections::HashMap;

const B64: base64::engine::GeneralPurpose = base64::engine::general_purpose::STANDARD;
pub const W03: &str = "http://schemas.microsoft.com/office/word/2003/wordml";
const W06: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const WX: &str = "http://schemas.microsoft.com/office/word/2003/auxHint";
const AML: &str = "http://schemas.microsoft.com/aml/2001/core";
const VML: &str = "urn:schemas-microsoft-com:vml";
const O: &str = "urn:schemas-microsoft-com:office:office";
const R: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS06: &str = r#"xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office""#;

/// Is the text a 2003 XML word processing document?
pub fn is_wordxml(bytes: &[u8]) -> bool {
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(4096)]).to_string();
    head.contains(W03) && head.contains("wordDocument")
}

/// Number formats: the 2003 codes and the names of the package.
const NFC: [(&str, &str); 9] = [("0", "decimal"), ("1", "upperRoman"), ("2", "lowerRoman"), ("3", "upperLetter"), ("4", "lowerLetter"), ("5", "ordinal"), ("22", "decimalZero"), ("23", "bullet"), ("255", "none")];

// ───────────────────────── reading

struct In {
    rels: Vec<(String, String, String, bool)>,
    media: Vec<(String, Vec<u8>)>,
    pictures: HashMap<String, String>,
    footnotes: Vec<String>,
    endnotes: Vec<String>,
    comments: Vec<String>,
    headers: Vec<(String, String)>,
}

impl In {
    fn rel(&mut self, kind: &str, target: &str, external: bool) -> String {
        let id = format!("rId{}", self.rels.len() + 10);
        self.rels.push((id.clone(), kind.into(), target.into(), external));
        id
    }

    /// An attribute's name and value as the package has it.
    fn attrs(&self, n: Node) -> String {
        let mut out = String::new();
        for a in n.attributes() {
            let name = match a.namespace() {
                Some(W03) => match a.name() {
                    "h-ansi" => "w:hAnsi".to_string(),
                    "fareast" => "w:eastAsia".to_string(),
                    "listDefId" => "w:abstractNumId".to_string(),
                    other => format!("w:{other}"),
                },
                Some(O) => format!("o:{}", a.name()),
                Some(VML) => format!("v:{}", a.name()),
                Some(AML) | Some(WX) => continue,
                Some("http://www.w3.org/XML/1998/namespace") => format!("xml:{}", a.name()),
                Some(_) => continue,
                None => a.name().to_string(),
            };
            out.push_str(&format!(r#" {name}="{}""#, xml_escape(a.value())));
        }
        out
    }

    fn children(&mut self, n: Node, out: &mut String) {
        for c in n.children() {
            self.node(c, out);
        }
    }

    fn node(&mut self, n: Node, out: &mut String) {
        if n.is_text() {
            out.push_str(&xml_escape(n.text().unwrap_or("")));
            return;
        }
        if !n.is_element() {
            return;
        }
        let name = n.tag_name().name();
        match n.tag_name().namespace() {
            Some(WX) => self.children(n, out),
            Some(AML) => self.annotation(n, out),
            Some(VML) | Some(O) => {
                let prefix = if n.tag_name().namespace() == Some(VML) { "v" } else { "o" };
                let mut a = self.attrs(n);
                if name == "imagedata" {
                    if let Some(src) = attr(n, "src") {
                        if let Some(id) = self.pictures.get(src).cloned() {
                            a = a.replace(&format!(r#" src="{}""#, xml_escape(src)), "");
                            a.push_str(&format!(r#" r:id="{id}""#));
                        }
                    }
                }
                out.push_str(&format!("<{prefix}:{name}{a}>"));
                self.children(n, out);
                out.push_str(&format!("</{prefix}:{name}>"));
            }
            Some(W03) => self.word(n, out),
            _ => {}
        }
    }

    fn word(&mut self, n: Node, out: &mut String) {
        let name = n.tag_name().name();
        match name {
            "binData" => {}
            "pict" => {
                // The pictures of the drawing first: their data, as parts.
                for b in n.descendants().filter(|d| d.tag_name().name() == "binData") {
                    let key = attr(b, "name").unwrap_or("").to_string();
                    let data: String = b.text().unwrap_or("").chars().filter(|c| !c.is_whitespace()).collect();
                    let bytes = B64.decode(data.as_bytes()).unwrap_or_default();
                    if bytes.is_empty() {
                        continue;
                    }
                    let ext = key.rsplit('.').next().filter(|e| e.len() <= 4 && !e.contains('/')).map(str::to_string).unwrap_or_else(|| util::extension_of_mime(util::image_mime(&bytes, "")).to_string());
                    let file = format!("image{}.{ext}", self.media.len() + 1);
                    let id = self.rel("image", &format!("media/{file}"), false);
                    self.pictures.insert(key, id);
                    self.media.push((file, bytes));
                }
                out.push_str("<w:pict>");
                self.children(n, out);
                out.push_str("</w:pict>");
            }
            "listPr" => {
                out.push_str("<w:numPr>");
                for c in n.children().filter(|c| c.is_element()) {
                    match c.tag_name().name() {
                        "ilvl" => out.push_str(&format!(r#"<w:ilvl w:val="{}"/>"#, attr(c, "val").unwrap_or("0"))),
                        "ilfo" => out.push_str(&format!(r#"<w:numId w:val="{}"/>"#, attr(c, "val").unwrap_or("0"))),
                        _ => {}
                    }
                }
                out.push_str("</w:numPr>");
            }
            "hlink" => {
                let a = match (attr(n, "dest"), attr(n, "bookmark")) {
                    (Some(dest), _) => {
                        let id = self.rel("hyperlink", dest, true);
                        format!(r#" r:id="{id}""#)
                    }
                    (None, Some(mark)) => format!(r#" w:anchor="{}""#, xml_escape(mark)),
                    _ => String::new(),
                };
                out.push_str(&format!("<w:hyperlink{a}>"));
                self.children(n, out);
                out.push_str("</w:hyperlink>");
            }
            "footnote" | "endnote" => {
                let mut body = String::new();
                self.children(n, &mut body);
                let list = if name == "footnote" { &mut self.footnotes } else { &mut self.endnotes };
                list.push(body);
                let id = list.len();
                out.push_str(&format!(r#"<w:{name}Reference w:id="{id}"/>"#));
            }
            "hdr" | "ftr" => {}
            "sectPr" => {
                out.push_str("<w:sectPr>");
                for h in n.children().filter(|c| matches!(c.tag_name().name(), "hdr" | "ftr")) {
                    let kind = if h.tag_name().name() == "hdr" { "header" } else { "footer" };
                    let which = match attr(h, "type").unwrap_or("odd") {
                        "first" => "first",
                        "even" => "even",
                        _ => "default",
                    };
                    let mut body = String::new();
                    self.children(h, &mut body);
                    let file = format!("{kind}{}.xml", self.headers.len() + 1);
                    let id = self.rel(kind, &file, false);
                    let root = if kind == "header" { "hdr" } else { "ftr" };
                    self.headers.push((file, format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:{root} {NS06}>{body}</w:{root}>"#)));
                    out.push_str(&format!(r#"<w:{kind}Reference w:type="{which}" r:id="{id}"/>"#));
                }
                for c in n.children().filter(|c| !matches!(c.tag_name().name(), "hdr" | "ftr")) {
                    self.node(c, out);
                }
                out.push_str("</w:sectPr>");
            }
            other => {
                let name = match other {
                    "vmerge" => "vMerge",
                    "nfc" => "numFmt",
                    "listDef" => "abstractNum",
                    "list" => "num",
                    "ilst" => "abstractNumId",
                    "lsid" | "plt" | "tmpl" | "fonts" | "docPr" | "shapeDefaults" | "bgPict" => return,
                    x => x,
                };
                let mut a = self.attrs(n);
                if other == "nfc" {
                    let v = attr(n, "val").unwrap_or("0");
                    let fmt = NFC.iter().find(|(c, _)| *c == v).map_or("decimal", |(_, f)| f);
                    a = format!(r#" w:val="{fmt}""#);
                }
                if other == "list" {
                    a = format!(r#" w:numId="{}""#, attr(n, "ilfo").unwrap_or("0"));
                }
                if n.children().any(|c| c.is_element() || c.is_text()) {
                    out.push_str(&format!("<w:{name}{a}>"));
                    self.children(n, out);
                    out.push_str(&format!("</w:{name}>"));
                } else {
                    out.push_str(&format!("<w:{name}{a}/>"));
                }
            }
        }
    }

    /// Changes, comments and bookmarks: annotations of the 2003 file.
    fn annotation(&mut self, n: Node, out: &mut String) {
        if n.tag_name().name() == "content" {
            self.children(n, out);
            return;
        }
        if n.tag_name().name() != "annotation" {
            return;
        }
        let kind = n.attributes().find(|a| a.name() == "type").map(|a| a.value()).unwrap_or("");
        let id = attr(n, "id").unwrap_or("0");
        let aml = |name: &str| n.attributes().find(|a| a.namespace() == Some(AML) && a.name() == name).map(|a| a.value()).unwrap_or("");
        let who = format!(r#" w:id="{}" w:author="{}" w:date="{}""#, xml_escape(id), xml_escape(aml("author")), xml_escape(aml("createdate")));
        let content = n.children().find(|c| c.tag_name().name() == "content");
        match kind {
            "Word.Insertion" | "Word.Deletion" => {
                let tag = if kind == "Word.Insertion" { "ins" } else { "del" };
                let mut inner = String::new();
                if let Some(c) = content {
                    self.children(c, &mut inner);
                }
                if tag == "del" {
                    inner = inner.replace("<w:t>", "<w:delText>").replace("<w:t ", "<w:delText ").replace("</w:t>", "</w:delText>");
                }
                out.push_str(&format!("<w:{tag}{who}>{inner}</w:{tag}>"));
            }
            "Word.Comment.Start" => out.push_str(&format!(r#"<w:commentRangeStart w:id="{}"/>"#, xml_escape(id))),
            "Word.Comment.End" => out.push_str(&format!(r#"<w:commentRangeEnd w:id="{}"/>"#, xml_escape(id))),
            "Word.Comment" => {
                let mut inner = String::new();
                if let Some(c) = content {
                    self.children(c, &mut inner);
                }
                self.comments.push(format!(r#"<w:comment{who} w:initials="">{inner}</w:comment>"#));
                let in_run = n.parent().is_some_and(|p| p.tag_name().name() == "r");
                let reference = format!(r#"<w:commentReference w:id="{}"/>"#, xml_escape(id));
                out.push_str(&if in_run { reference } else { format!("<w:r>{reference}</w:r>") });
            }
            "Word.Bookmark.Start" => out.push_str(&format!(r#"<w:bookmarkStart w:id="{}" w:name="{}"/>"#, xml_escape(id), xml_escape(n.attributes().find(|a| a.name() == "name").map(|a| a.value()).unwrap_or("")))),
            "Word.Bookmark.End" => out.push_str(&format!(r#"<w:bookmarkEnd w:id="{}"/>"#, xml_escape(id))),
            _ => {
                if let Some(c) = content {
                    self.children(c, out);
                }
            }
        }
    }
}

/// A 2003 XML document as a .docx package.
pub fn docx_from_wordxml(bytes: &[u8]) -> util::Result<Vec<u8>> {
    let text = util::decode_text(bytes);
    let xml = util::parse_xml(&text)?;
    let root = xml.root_element();
    if root.tag_name().name() != "wordDocument" {
        return Err("not a 2003 XML document".into());
    }
    let mut st = In { rels: Vec::new(), media: Vec::new(), pictures: HashMap::new(), footnotes: Vec::new(), endnotes: Vec::new(), comments: Vec::new(), headers: Vec::new() };
    let find = |name: &str| root.children().find(|c| c.is_element() && c.tag_name().name() == name);
    // Pictures stored at the top (w:binData outside drawings).
    let mut body = String::new();
    if let Some(b) = find("body") {
        st.children(b, &mut body);
    }
    let mut styles = String::new();
    if let Some(s) = find("styles") {
        for c in s.children().filter(|c| c.tag_name().name() == "style") {
            st.node(c, &mut styles);
        }
    }
    let defaults = find("fonts").and_then(|f| f.children().find(|c| c.tag_name().name() == "defaultFonts")).map(|d| st.attrs(d)).unwrap_or_default();
    let mut numbering = String::new();
    if let Some(l) = find("lists") {
        for c in l.children().filter(|c| c.tag_name().name() == "listDef") {
            st.node(c, &mut numbering);
        }
        for c in l.children().filter(|c| c.tag_name().name() == "list") {
            st.node(c, &mut numbering);
        }
    }
    let mut z = util::ZipOut::new();
    let mut overrides = String::new();
    let mut part = |z: &mut util::ZipOut, name: &str, kind: &str, xml: &str| -> util::Result<()> {
        overrides.push_str(&format!(r#"<Override PartName="/word/{name}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.{kind}+xml"/>"#));
        z.add_text(&format!("word/{name}"), xml)
    };
    part(&mut z, "document.xml", "document.main", &format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document {NS06}><w:body>{body}</w:body></w:document>"#))?;
    part(&mut z, "styles.xml", "styles", &format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles {NS06}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts{defaults}/></w:rPr></w:rPrDefault></w:docDefaults>{styles}</w:styles>"#))?;
    part(&mut z, "numbering.xml", "numbering", &format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering {NS06}>{numbering}</w:numbering>"#))?;
    let mut base = vec![("styles", "styles.xml".to_string()), ("numbering", "numbering.xml".to_string())];
    for (kind, list) in [("footnotes", &st.footnotes), ("endnotes", &st.endnotes)] {
        if list.is_empty() {
            continue;
        }
        let one = &kind[..kind.len() - 1];
        let notes: String = list.iter().enumerate().map(|(i, b)| format!(r#"<w:{one} w:id="{}">{b}</w:{one}>"#, i + 1)).collect();
        part(&mut z, &format!("{kind}.xml"), kind, &format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:{kind} {NS06}><w:{one} w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:{one}><w:{one} w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:{one}>{notes}</w:{kind}>"#))?;
        base.push((kind, format!("{kind}.xml")));
    }
    if !st.comments.is_empty() {
        part(&mut z, "comments.xml", "comments", &format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:comments {NS06}>{}</w:comments>"#, st.comments.concat()))?;
        base.push(("comments", "comments.xml".into()));
    }
    for (file, xml) in &st.headers {
        let kind = if file.starts_with("header") { "header" } else { "footer" };
        part(&mut z, file, kind, xml)?;
    }
    let mut rels = String::from(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">"#);
    for (i, (kind, target)) in base.iter().enumerate() {
        rels.push_str(&format!(r#"<Relationship Id="rIdB{i}" Type="{R}/{kind}" Target="{target}"/>"#));
    }
    for (id, kind, target, external) in &st.rels {
        rels.push_str(&format!(r#"<Relationship Id="{id}" Type="{R}/{kind}" Target="{}"{}/>"#, xml_escape(target), if *external { r#" TargetMode="External""# } else { "" }));
    }
    rels.push_str("</Relationships>");
    z.add_text("word/_rels/document.xml.rels", &rels)?;
    let mut defaults_types = String::new();
    let mut seen = Vec::new();
    for (file, data) in &st.media {
        let ext = file.rsplit('.').next().unwrap_or("png").to_string();
        if !seen.contains(&ext) {
            defaults_types.push_str(&format!(r#"<Default Extension="{ext}" ContentType="{}"/>"#, util::image_mime(data, file)));
            seen.push(ext);
        }
        z.add(&format!("word/media/{file}"), data, false)?;
    }
    // The document's properties.
    let props = root.children().find(|c| c.tag_name().name() == "DocumentProperties");
    let prop = |name: &str| props.and_then(|p| p.children().find(|c| c.tag_name().name() == name)).and_then(|c| c.text()).unwrap_or("");
    z.add_text("docProps/core.xml", &format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>{}</dc:title><dc:subject>{}</dc:subject><dc:creator>{}</dc:creator><cp:keywords>{}</cp:keywords><dc:description>{}</dc:description><dcterms:created xsi:type="dcterms:W3CDTF">{}</dcterms:created></cp:coreProperties>"#,
        xml_escape(prop("Title")), xml_escape(prop("Subject")), xml_escape(prop("Author")), xml_escape(prop("Keywords")), xml_escape(prop("Description")), xml_escape(prop("Created"))
    ))?;
    z.add_text("_rels/.rels", &format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{R}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>"#))?;
    z.add_text("[Content_Types].xml", &format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>{defaults_types}{overrides}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>"#))?;
    z.finish()
}

// ───────────────────────── writing

struct Out<'a> {
    rels: HashMap<String, (String, String)>,
    zip: &'a mut util::ZipIn,
    base: String,
    footnotes: HashMap<String, String>,
    endnotes: HashMap<String, String>,
    comments: HashMap<String, (String, String, String, String)>,
    pictures: u32,
}

impl Out<'_> {
    fn attrs(&self, n: Node) -> String {
        let mut out = String::new();
        for a in n.attributes() {
            let name = match a.namespace() {
                Some(W06) => match a.name() {
                    "hAnsi" => "w:h-ansi".to_string(),
                    "eastAsia" => "w:fareast".to_string(),
                    "abstractNumId" => "w:listDefId".to_string(),
                    "rsidR" | "rsidRPr" | "rsidRDefault" | "rsidP" | "rsidDel" | "rsidSect" | "rsidTr" => continue,
                    other => format!("w:{other}"),
                },
                Some(O) => format!("o:{}", a.name()),
                Some("http://www.w3.org/XML/1998/namespace") => format!("xml:{}", a.name()),
                Some(_) => continue,
                None => a.name().to_string(),
            };
            out.push_str(&format!(r#" {name}="{}""#, xml_escape(a.value())));
        }
        out
    }

    fn children(&mut self, n: Node, out: &mut String) {
        for c in n.children() {
            self.node(c, out);
        }
    }

    fn picture(&mut self, id: &str) -> Option<(String, String)> {
        let (_, target) = self.rels.get(id)?.clone();
        let path = util::resolve_path(&self.base, &target);
        let bytes = self.zip.bytes(&path)?;
        self.pictures += 1;
        let ext = path.rsplit('.').next().unwrap_or("png").to_string();
        Some((format!("wordml://{:08}.{ext}", self.pictures), B64.encode(bytes)))
    }

    fn node(&mut self, n: Node, out: &mut String) {
        if n.is_text() {
            out.push_str(&xml_escape(n.text().unwrap_or("")));
            return;
        }
        if !n.is_element() {
            return;
        }
        let name = n.tag_name().name();
        match n.tag_name().namespace() {
            Some(W06) => {}
            Some(VML) | Some(O) => {
                let prefix = if n.tag_name().namespace() == Some(VML) { "v" } else { "o" };
                let mut a = self.attrs(n);
                let mut data = String::new();
                if name == "imagedata" {
                    if let Some(id) = n.attributes().find(|x| x.name() == "id" && x.namespace() == Some(R)).map(|x| x.value().to_string()) {
                        if let Some((src, b64)) = self.picture(&id) {
                            a.push_str(&format!(r#" src="{src}""#));
                            data = format!(r#"<w:binData w:name="{src}">{b64}</w:binData>"#);
                        }
                    }
                }
                // (The data comes before the shape that shows it.)
                out.push_str(&data);
                out.push_str(&format!("<{prefix}:{name}{a}>"));
                self.children(n, out);
                out.push_str(&format!("</{prefix}:{name}>"));
                return;
            }
            Some(ns) if ns.ends_with("markup-compatibility/2006") => {
                // Content for newer readers: the fallback, which older ones understand.
                if name == "AlternateContent" {
                    if let Some(f) = n.children().find(|c| c.tag_name().name() == "Fallback") {
                        self.children(f, out);
                    } else if let Some(c) = n.children().find(|c| c.tag_name().name() == "Choice") {
                        self.children(c, out);
                    }
                }
                return;
            }
            _ => return,
        }
        match name {
            "numPr" => {
                out.push_str("<w:listPr>");
                for c in n.children().filter(|c| c.is_element()) {
                    match c.tag_name().name() {
                        "ilvl" => out.push_str(&format!(r#"<w:ilvl w:val="{}"/>"#, attr(c, "val").unwrap_or("0"))),
                        "numId" => out.push_str(&format!(r#"<w:ilfo w:val="{}"/>"#, attr(c, "val").unwrap_or("0"))),
                        _ => {}
                    }
                }
                out.push_str("</w:listPr>");
            }
            "hyperlink" => {
                let id = n.attributes().find(|a| a.name() == "id" && a.namespace() == Some(R)).map(|a| a.value());
                let a = match (id.and_then(|id| self.rels.get(id)).map(|r| r.1.clone()), attr(n, "anchor")) {
                    (Some(url), _) => format!(r#" w:dest="{}""#, xml_escape(&url)),
                    (None, Some(mark)) => format!(r#" w:bookmark="{}""#, xml_escape(mark)),
                    _ => String::new(),
                };
                out.push_str(&format!("<w:hlink{a}>"));
                self.children(n, out);
                out.push_str("</w:hlink>");
            }
            "footnoteReference" | "endnoteReference" => {
                let foot = name == "footnoteReference";
                let id = attr(n, "id").unwrap_or("");
                let body = if foot { self.footnotes.get(id) } else { self.endnotes.get(id) }.cloned().unwrap_or_default();
                let tag = if foot { "footnote" } else { "endnote" };
                out.push_str(&format!("<w:{tag}>{body}</w:{tag}>"));
            }
            "commentReference" => {
                let id = attr(n, "id").unwrap_or("0");
                if let Some((author, date, initials, body)) = self.comments.get(id).cloned() {
                    out.push_str(&format!(r#"<aml:annotation aml:id="{}" w:type="Word.Comment" aml:author="{}" aml:createdate="{}" w:initials="{}"><aml:content>{body}</aml:content></aml:annotation>"#, xml_escape(id), xml_escape(&author), xml_escape(&date), xml_escape(&initials)));
                }
            }
            "commentRangeStart" => out.push_str(&format!(r#"<aml:annotation aml:id="{}" w:type="Word.Comment.Start"/>"#, xml_escape(attr(n, "id").unwrap_or("0")))),
            "commentRangeEnd" => out.push_str(&format!(r#"<aml:annotation aml:id="{}" w:type="Word.Comment.End"/>"#, xml_escape(attr(n, "id").unwrap_or("0")))),
            "bookmarkStart" => out.push_str(&format!(r#"<aml:annotation aml:id="{}" w:type="Word.Bookmark.Start" w:name="{}"/>"#, xml_escape(attr(n, "id").unwrap_or("0")), xml_escape(attr(n, "name").unwrap_or("")))),
            "bookmarkEnd" => out.push_str(&format!(r#"<aml:annotation aml:id="{}" w:type="Word.Bookmark.End"/>"#, xml_escape(attr(n, "id").unwrap_or("0")))),
            "ins" | "del" if n.children().any(|c| c.tag_name().name() == "r") => {
                let kind = if name == "ins" { "Word.Insertion" } else { "Word.Deletion" };
                let mut inner = String::new();
                self.children(n, &mut inner);
                if name == "del" {
                    inner = inner.replace("<w:delText", "<w:t").replace("</w:delText>", "</w:t>");
                }
                out.push_str(&format!(r#"<aml:annotation aml:id="{}" w:type="{kind}" aml:author="{}" aml:createdate="{}"><aml:content>{inner}</aml:content></aml:annotation>"#, xml_escape(attr(n, "id").unwrap_or("0")), xml_escape(attr(n, "author").unwrap_or("")), xml_escape(attr(n, "date").unwrap_or(""))));
            }
            "drawing" => {
                // A picture of the package's drawing as a picture of the older format.
                let blip = n.descendants().find(|d| d.tag_name().name() == "blip").and_then(|b| b.attributes().find(|a| a.name() == "embed").map(|a| a.value().to_string()));
                let extent = n.descendants().find(|d| d.tag_name().name() == "extent");
                let emu = |k: &str| extent.and_then(|e| attr(e, k)).and_then(|v| v.parse::<f64>().ok()).map_or(72.0, |v| (v / 12700.0 * 100.0).round() / 100.0);
                if let Some((src, b64)) = blip.and_then(|id| self.picture(&id)) {
                    out.push_str(&format!(r##"<w:pict><w:binData w:name="{src}">{b64}</w:binData><v:shape id="_x0000_i{}" type="#_x0000_t75" style="width:{}pt;height:{}pt"><v:imagedata src="{src}" o:title=""/></v:shape></w:pict>"##, self.pictures, emu("cx"), emu("cy")));
                }
            }
            "sectPr" => {
                out.push_str("<w:sectPr>");
                for c in n.children().filter(|c| c.is_element()) {
                    let k = c.tag_name().name();
                    if k == "headerReference" || k == "footerReference" {
                        let id = c.attributes().find(|a| a.name() == "id" && a.namespace() == Some(R)).map(|a| a.value()).unwrap_or("");
                        let Some((_, target)) = self.rels.get(id).cloned() else { continue };
                        let path = util::resolve_path(&self.base, &target);
                        let Some(part) = self.zip.text(&path) else { continue };
                        let Ok(px) = util::parse_xml(&part) else { continue };
                        let tag = if k == "headerReference" { "hdr" } else { "ftr" };
                        let which = match attr(c, "type").unwrap_or("default") { "first" => "first", "even" => "even", _ => "odd" };
                        let mut body = String::new();
                        self.children(px.root_element(), &mut body);
                        out.push_str(&format!(r#"<w:{tag} w:type="{which}">{body}</w:{tag}>"#));
                    }
                }
                for c in n.children().filter(|c| !matches!(c.tag_name().name(), "headerReference" | "footerReference")) {
                    self.node(c, out);
                }
                out.push_str("</w:sectPr>");
            }
            "sdt" => {
                if let Some(c) = n.children().find(|c| c.tag_name().name() == "sdtContent") {
                    self.children(c, out);
                }
            }
            "proofErr" | "lastRenderedPageBreak" | "sdtPr" | "sdtEndPr" | "docGrid" | "rPrChange" | "pPrChange" | "noProof" | "contextualSpacing" => {}
            other => {
                let tag = match other {
                    "vMerge" => "vmerge",
                    "numFmt" => "nfc",
                    "abstractNum" => "listDef",
                    "num" => "list",
                    "abstractNumId" if n.parent().is_some_and(|p| p.tag_name().name() == "num") => "ilst",
                    "delText" => "t",
                    x => x,
                };
                let mut a = self.attrs(n);
                if other == "numFmt" {
                    let v = attr(n, "val").unwrap_or("decimal");
                    a = format!(r#" w:val="{}""#, NFC.iter().find(|(_, f)| *f == v).map_or("0", |(c, _)| c));
                }
                if other == "num" {
                    a = format!(r#" w:ilfo="{}""#, attr(n, "numId").unwrap_or("0"));
                }
                if other == "abstractNumId" && tag == "ilst" {
                    a = format!(r#" w:val="{}""#, attr(n, "val").unwrap_or("0"));
                }
                if n.children().any(|c| c.is_element() || c.is_text()) {
                    out.push_str(&format!("<w:{tag}{a}>"));
                    self.children(n, out);
                    out.push_str(&format!("</w:{tag}>"));
                } else {
                    out.push_str(&format!("<w:{tag}{a}/>"));
                }
            }
        }
    }
}

/// A .docx package as one 2003 XML document.
pub fn wordxml_from_docx(bytes: &[u8]) -> util::Result<Vec<u8>> {
    let mut zip = util::ZipIn::open(bytes)?;
    let document = zip.text("word/document.xml").ok_or("the document part is missing")?;
    let rels_text = zip.text("word/_rels/document.xml.rels").unwrap_or_default();
    let mut rels = HashMap::new();
    if let Ok(x) = util::parse_xml(&rels_text) {
        for r in x.descendants().filter(|n| n.tag_name().name() == "Relationship") {
            if let (Some(id), Some(t), Some(target)) = (attr(r, "Id"), attr(r, "Type"), attr(r, "Target")) {
                rels.insert(id.to_string(), (t.rsplit('/').next().unwrap_or("").to_string(), target.to_string()));
            }
        }
    }
    let footnote_text = zip.text("word/footnotes.xml").unwrap_or_default();
    let endnote_text = zip.text("word/endnotes.xml").unwrap_or_default();
    let comment_text = zip.text("word/comments.xml").unwrap_or_default();
    let mut st = Out { rels, zip: &mut zip, base: "word".into(), footnotes: HashMap::new(), endnotes: HashMap::new(), comments: HashMap::new(), pictures: 0 };
    for (text, tag, foot) in [(&footnote_text, "footnote", true), (&endnote_text, "endnote", false)] {
        let Ok(x) = util::parse_xml(if text.is_empty() { "<x/>" } else { text }) else { continue };
        for n in x.root_element().children().filter(|c| c.tag_name().name() == tag && attr(*c, "type").is_none()) {
            let mut body = String::new();
            st.children(n, &mut body);
            let id = attr(n, "id").unwrap_or("").to_string();
            if foot { st.footnotes.insert(id, body); } else { st.endnotes.insert(id, body); }
        }
    }
    if let Ok(x) = util::parse_xml(if comment_text.is_empty() { "<x/>" } else { &comment_text }) {
        for n in x.root_element().children().filter(|c| c.tag_name().name() == "comment") {
            let mut body = String::new();
            st.children(n, &mut body);
            st.comments.insert(attr(n, "id").unwrap_or("").to_string(), (attr(n, "author").unwrap_or("").into(), attr(n, "date").unwrap_or("").into(), attr(n, "initials").unwrap_or("").into(), body));
        }
    }
    let dx = util::parse_xml(&document)?;
    let mut body = String::new();
    if let Some(b) = dx.root_element().children().find(|c| c.tag_name().name() == "body") {
        st.children(b, &mut body);
    }
    let styles_text = st.zip.text("word/styles.xml").unwrap_or_default();
    let mut styles = String::new();
    let mut defaults = String::new();
    if let Ok(x) = util::parse_xml(if styles_text.is_empty() { "<x/>" } else { &styles_text }) {
        for s in x.root_element().children().filter(|c| c.tag_name().name() == "style") {
            st.node(s, &mut styles);
        }
        if let Some(f) = x.descendants().find(|n| n.tag_name().name() == "rFonts" && n.ancestors().any(|a| a.tag_name().name() == "rPrDefault")) {
            defaults = st.attrs(f).split(' ').filter(|a| !a.contains("Theme=")).collect::<Vec<_>>().join(" ");
        }
    }
    let numbering_text = st.zip.text("word/numbering.xml").unwrap_or_default();
    let mut lists = String::new();
    if let Ok(x) = util::parse_xml(if numbering_text.is_empty() { "<x/>" } else { &numbering_text }) {
        for s in x.root_element().children().filter(|c| matches!(c.tag_name().name(), "abstractNum" | "num")) {
            st.node(s, &mut lists);
        }
    }
    let core = st.zip.text("docProps/core.xml").unwrap_or_default();
    let mut props = String::new();
    if let Ok(x) = util::parse_xml(if core.is_empty() { "<x/>" } else { &core }) {
        for (from, to) in [("title", "Title"), ("subject", "Subject"), ("creator", "Author"), ("keywords", "Keywords"), ("description", "Description"), ("created", "Created"), ("modified", "LastSaved")] {
            if let Some(v) = x.descendants().find(|n| n.tag_name().name() == from).and_then(|n| n.text()).filter(|v| !v.is_empty()) {
                props.push_str(&format!("<o:{to}>{}</o:{to}>", xml_escape(v)));
            }
        }
    }
    let out = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:wordDocument xmlns:w="{W03}" xmlns:v="{VML}" xmlns:o="{O}" xmlns:w10="urn:schemas-microsoft-com:office:word" xmlns:aml="{AML}" xmlns:wx="{WX}" w:macrosPresent="no" w:embeddedObjPresent="no" w:ocxPresent="no" xml:space="preserve"><o:DocumentProperties>{props}</o:DocumentProperties><w:fonts><w:defaultFonts{defaults}/></w:fonts>{}<w:styles>{styles}</w:styles><w:body>{body}</w:body></w:wordDocument>"#,
        if lists.is_empty() { String::new() } else { format!("<w:lists>{lists}</w:lists>") }
    );
    Ok(out.into_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_2003_file_reads_as_a_package() {
        let png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
        let xml = format!(
            r#"<?xml version="1.0"?><w:wordDocument xmlns:w="{W03}" xmlns:v="{VML}" xmlns:o="{O}" xmlns:aml="{AML}" xmlns:wx="{WX}"><o:DocumentProperties><o:Title>Old</o:Title></o:DocumentProperties><w:lists><w:listDef w:listDefId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:nfc w:val="0"/><w:lvlText w:val="%1."/></w:lvl></w:listDef><w:list w:ilfo="1"><w:ilst w:val="0"/></w:list></w:lists><w:body><wx:sect><w:p><w:r><w:rPr><w:b/><w:rFonts w:ascii="Arial" w:h-ansi="Arial"/></w:rPr><w:t>Bold</w:t></w:r><w:r><w:footnote><w:p><w:r><w:t>Note text</w:t></w:r></w:p></w:footnote></w:r></w:p><w:p><w:pPr><w:listPr><w:ilvl w:val="0"/><w:ilfo w:val="1"/></w:listPr></w:pPr><w:r><w:t>Item</w:t></w:r></w:p><w:p><w:hlink w:dest="https://example.com/"><w:r><w:t>link</w:t></w:r></w:hlink><aml:annotation aml:id="1" w:type="Word.Insertion" aml:author="Ann" aml:createdate="2026-01-02T00:00:00Z"><aml:content><w:r><w:t>added</w:t></w:r></aml:content></aml:annotation></w:p><w:p><w:r><w:pict><w:binData w:name="wordml://1.png">{png}</w:binData><v:shape style="width:20pt;height:20pt"><v:imagedata src="wordml://1.png"/></v:shape></w:pict></w:r></w:p><w:sectPr><w:hdr w:type="odd"><w:p><w:r><w:t>Head</w:t></w:r></w:p></w:hdr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></wx:sect></w:body></w:wordDocument>"#
        );
        assert!(is_wordxml(xml.as_bytes()));
        let docx = docx_from_wordxml(xml.as_bytes()).unwrap();
        let doc = crate::import::docx::read(&docx).unwrap();
        let json = serde_json::to_string(&doc).unwrap();
        for want in ["Bold", "Note text", "Item", "https://example.com/", "added", "Head", "Old", "\"author\":\"Ann\"", "data:image/png"] {
            assert!(json.contains(want), "{want} is missing: {json}");
        }
    }
}
