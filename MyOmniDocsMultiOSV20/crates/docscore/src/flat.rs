//! Packages written as one XML file, and back:
//!
//! - flat OpenDocument text (.fodt): `office:document` holds what content.xml, styles.xml, meta.xml and
//!   settings.xml hold apart, and pictures as `office:binary-data` (base64) inside their frames;
//! - the flat package of a .docx (`pkg:package`, .xml): every part as `pkg:part`, XML parts inline and
//!   the others as base64.
//!
//! Reading turns the file into the package it stands for, which the package's reader then reads; writing
//! turns the package the writer made into one file.

use crate::util::{self, attr, xml_escape};
use base64::Engine;

const B64: base64::engine::GeneralPurpose = base64::engine::general_purpose::STANDARD;
const OFFICE: &str = "urn:oasis:names:tc:opendocument:xmlns:office:1.0";
const PKG: &str = "http://schemas.microsoft.com/office/2006/xmlPackage";

/// Does the text look like a flat OpenDocument file (of any kind)? Its mimetype when it does.
pub fn flat_odf_mime(bytes: &[u8]) -> Option<String> {
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(4096)]).to_string();
    if !head.contains("office:document") && !head.contains(":document ") {
        return None;
    }
    let at = head.find("mimetype=\"")? + 10;
    let end = head[at..].find('"')? + at;
    Some(head[at..end].to_string())
}

/// Is it the flat form of a .docx package?
pub fn is_flat_opc(bytes: &[u8]) -> bool {
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(4096)]).to_string();
    head.contains(PKG) && head.contains("package")
}

/// The namespace declarations of an element, as attribute text.
fn namespaces(node: roxmltree::Node) -> String {
    node.namespaces().map(|ns| match ns.name() {
        Some(p) => format!(r#" xmlns:{p}="{}""#, xml_escape(ns.uri())),
        None => format!(r#" xmlns="{}""#, xml_escape(ns.uri())),
    }).collect()
}

/// A flat OpenDocument file as its package (mimetype, content, styles, meta, settings, pictures).
pub fn odf_from_flat(bytes: &[u8]) -> util::Result<Vec<u8>> {
    let text = util::decode_text(bytes);
    let xml = util::parse_xml(&text)?;
    let root = xml.root_element();
    if root.tag_name().name() != "document" || root.tag_name().namespace() != Some(OFFICE) {
        return Err("not a flat OpenDocument file".into());
    }
    let ns = namespaces(root);
    let version = attr(root, "version").unwrap_or("1.3");
    let mime = attr(root, "mimetype").unwrap_or("application/vnd.oasis.opendocument.text").to_string();
    let piece = |name: &str| root.children().find(|c| c.is_element() && c.tag_name().name() == name).map(|c| &text[c.range()]).unwrap_or("");
    // Pictures inline become files of the package.
    let mut pictures: Vec<(String, Vec<u8>)> = Vec::new();
    let mut take_pictures = |s: &str| -> String { inline_to_files(s, &mut pictures) };
    let fonts = piece("font-face-decls");
    let automatic = piece("automatic-styles");
    let content = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><office:document-content{ns} office:version="{version}">{}{fonts}{automatic}{}</office:document-content>"#,
        piece("scripts"),
        take_pictures(piece("body"))
    );
    let styles = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><office:document-styles{ns} office:version="{version}">{fonts}{}{automatic}{}</office:document-styles>"#,
        take_pictures(piece("styles")),
        take_pictures(piece("master-styles"))
    );
    let meta = format!(r#"<?xml version="1.0" encoding="UTF-8"?><office:document-meta{ns} office:version="{version}">{}</office:document-meta>"#, piece("meta"));
    let settings = format!(r#"<?xml version="1.0" encoding="UTF-8"?><office:document-settings{ns} office:version="{version}">{}</office:document-settings>"#, piece("settings"));
    let mut z = util::ZipOut::new();
    z.add("mimetype", mime.as_bytes(), true)?;
    let mut manifest = format!(r#"<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="{version}"><manifest:file-entry manifest:full-path="/" manifest:media-type="{mime}"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="settings.xml" manifest:media-type="text/xml"/>"#);
    for (name, data) in &pictures {
        manifest.push_str(&format!(r#"<manifest:file-entry manifest:full-path="{name}" manifest:media-type="{}"/>"#, util::image_mime(data, name)));
        z.add(name, data, true)?;
    }
    manifest.push_str("</manifest:manifest>");
    z.add_text("content.xml", &content)?;
    z.add_text("styles.xml", &styles)?;
    z.add_text("meta.xml", &meta)?;
    z.add_text("settings.xml", &settings)?;
    z.add_text("META-INF/manifest.xml", &manifest)?;
    z.finish()
}

/// `<draw:image …><office:binary-data>…</office:binary-data></draw:image>` → a file and its link.
fn inline_to_files(s: &str, files: &mut Vec<(String, Vec<u8>)>) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(at) = rest.find("<office:binary-data>") {
        let Some(end) = rest[at..].find("</office:binary-data>").map(|e| e + at) else { break };
        let data: String = rest[at + 20..end].chars().filter(|c| !c.is_whitespace()).collect();
        let bytes = B64.decode(data.as_bytes()).unwrap_or_default();
        let before = &rest[..at];
        // The image element that holds it gets the link.
        match before.rfind("<draw:image").or_else(|| before.rfind("<draw:fill-image")).or_else(|| before.rfind("<style:background-image")) {
            Some(tag) if !bytes.is_empty() => {
                let ext = util::extension_of_mime(util::image_mime(&bytes, ""));
                let name = format!("Pictures/flat{}.{ext}", files.len() + 1);
                let name_end = before[tag..].find(|c: char| c.is_whitespace() || c == '>').map_or(before.len(), |e| e + tag);
                out.push_str(&before[..name_end]);
                out.push_str(&format!(r#" xlink:href="{name}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad""#));
                out.push_str(&before[name_end..]);
                files.push((name, bytes));
            }
            _ => out.push_str(before),
        }
        rest = &rest[end + 21..];
    }
    out.push_str(rest);
    out
}

/// The XML of a part without its declaration.
fn body_of(xml: &str) -> &str {
    let t = xml.trim_start_matches('\u{feff}').trim_start();
    if t.starts_with("<?xml") { t.find("?>").map_or(t, |e| &t[e + 2..]) } else { t }
}

/// An OpenDocument package as one flat file.
pub fn flat_from_odf(bytes: &[u8]) -> util::Result<Vec<u8>> {
    let mut zip = util::ZipIn::open(bytes)?;
    let mime = zip.text("mimetype").unwrap_or_else(|| "application/vnd.oasis.opendocument.text".into());
    let content = zip.text("content.xml").ok_or("content.xml is missing")?;
    let styles = zip.text("styles.xml").unwrap_or_default();
    let meta = zip.text("meta.xml").unwrap_or_default();
    let settings = zip.text("settings.xml").unwrap_or_default();
    let cx = util::parse_xml(&content)?;
    let sx = util::parse_xml(if styles.is_empty() { "<x/>" } else { &styles })?;
    let mx = util::parse_xml(if meta.is_empty() { "<x/>" } else { &meta })?;
    let tx = util::parse_xml(if settings.is_empty() { "<x/>" } else { &settings })?;
    // Every namespace that any part declares, once.
    let mut ns: Vec<(Option<String>, String)> = Vec::new();
    for root in [cx.root_element(), sx.root_element(), mx.root_element(), tx.root_element()] {
        for n in root.namespaces() {
            let key = (n.name().map(str::to_string), n.uri().to_string());
            if !ns.iter().any(|(p, _)| *p == key.0) {
                ns.push(key);
            }
        }
    }
    let decls: String = ns.iter().map(|(p, u)| match p { Some(p) => format!(r#" xmlns:{p}="{}""#, xml_escape(u)), None => format!(r#" xmlns="{}""#, xml_escape(u)) }).collect();
    let version = attr(cx.root_element(), "version").unwrap_or("1.3");
    let part = |doc: &roxmltree::Document, src: &str, name: &str| -> String {
        doc.root_element().children().find(|c| c.is_element() && c.tag_name().name() == name).map(|c| src[c.range()].to_string()).unwrap_or_default()
    };
    // The styles part's automatic styles take names of their own, so that they do not meet the content's.
    let styles_auto: Vec<String> = sx.root_element().children().filter(|c| c.tag_name().name() == "automatic-styles").flat_map(|a| a.children().filter_map(|s| attr(s, "name").map(str::to_string)).collect::<Vec<_>>()).collect();
    let rename = |s: String| -> String {
        let mut s = s;
        for name in &styles_auto {
            s = s.replace(&format!("=\"{name}\""), &format!("=\"ms-{name}\""));
        }
        s
    };
    let fonts = {
        let a = part(&sx, &styles, "font-face-decls");
        let b = part(&cx, &content, "font-face-decls");
        merge_fonts(&a, &b)
    };
    let auto_styles = {
        let a = rename(part(&sx, &styles, "automatic-styles"));
        let b = part(&cx, &content, "automatic-styles");
        let inner = |x: &str| -> String {
            let open = x.find('>').unwrap_or(0);
            if x.is_empty() || x[..=open].ends_with("/>") { String::new() } else { x[open + 1..].trim_end().trim_end_matches("</office:automatic-styles>").to_string() }
        };
        format!("<office:automatic-styles>{}{}</office:automatic-styles>", inner(&a), inner(&b))
    };
    let pictures = |s: String, zip: &mut util::ZipIn| files_to_inline(&s, zip);
    let body = pictures(part(&cx, &content, "body"), &mut zip);
    let office_styles = pictures(part(&sx, &styles, "styles"), &mut zip);
    let masters = pictures(rename(part(&sx, &styles, "master-styles")), &mut zip);
    let out = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><office:document{decls} office:version="{version}" office:mimetype="{}">{}{}{}{}{office_styles}{auto_styles}{masters}{body}</office:document>"#,
        xml_escape(mime.trim()),
        part(&mx, &meta, "meta"),
        part(&tx, &settings, "settings"),
        part(&cx, &content, "scripts"),
        fonts,
    );
    Ok(out.into_bytes())
}

fn merge_fonts(a: &str, b: &str) -> String {
    let items = |x: &str| -> Vec<String> {
        let wrapped = format!("<r xmlns:office=\"{OFFICE}\" xmlns:style=\"urn:oasis:names:tc:opendocument:xmlns:style:1.0\" xmlns:svg=\"urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0\" xmlns:fo=\"urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0\">{x}</r>");
        let Ok(d) = util::parse_xml(&wrapped) else { return Vec::new() };
        d.descendants().filter(|n| n.tag_name().name() == "font-face").map(|n| wrapped[n.range()].to_string()).collect()
    };
    let mut list = items(a);
    for f in items(b) {
        let name = |s: &str| s.split("style:name=\"").nth(1).and_then(|r| r.split('"').next()).unwrap_or("").to_string();
        if !list.iter().any(|x| name(x) == name(&f)) {
            list.push(f);
        }
    }
    if list.is_empty() { String::new() } else { format!("<office:font-face-decls>{}</office:font-face-decls>", list.concat()) }
}

/// Links to pictures of the package (`xlink:href="Pictures/…"`) → the pictures inline.
fn files_to_inline(s: &str, zip: &mut util::ZipIn) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(at) = rest.find("<draw:image ") {
        out.push_str(&rest[..at]);
        let tag_end = rest[at..].find('>').map_or(rest.len(), |e| e + at);
        let tag = &rest[at..=tag_end.min(rest.len() - 1)];
        let href = tag.split("xlink:href=\"").nth(1).and_then(|r| r.split('"').next()).unwrap_or("");
        let data = if href.starts_with("http") || href.is_empty() { None } else { zip.bytes(href.trim_start_matches("./")) };
        match data {
            Some(bytes) => {
                let mut open = tag.to_string();
                for a in ["xlink:href", "xlink:type", "xlink:show", "xlink:actuate"] {
                    if let Some(p) = open.find(&format!(" {a}=\"")) {
                        let q = open[p + a.len() + 3..].find('"').map_or(open.len(), |e| e + p + a.len() + 4);
                        open.replace_range(p..q, "");
                    }
                }
                let closed = open.ends_with("/>");
                let open = if closed { format!("{}>", open.trim_end_matches("/>")) } else { open };
                out.push_str(&open);
                out.push_str(&format!("<office:binary-data>{}</office:binary-data>", B64.encode(&bytes)));
                if closed {
                    out.push_str("</draw:image>");
                }
            }
            None => out.push_str(tag),
        }
        rest = &rest[(tag_end + 1).min(rest.len())..];
    }
    out.push_str(rest);
    out
}

// ───────────────────────── the flat package of a .docx

/// A flat package as the ZIP package it stands for.
pub fn opc_from_flat(bytes: &[u8]) -> util::Result<Vec<u8>> {
    let text = util::decode_text(bytes);
    let xml = util::parse_xml(&text)?;
    let root = xml.root_element();
    if root.tag_name().name() != "package" {
        return Err("not a flat package".into());
    }
    let mut z = util::ZipOut::new();
    let mut types = String::from(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>"#);
    for part in root.children().filter(|c| c.tag_name().name() == "part") {
        let Some(name) = attr(part, "name") else { continue };
        let path = name.trim_start_matches('/');
        let kind = attr(part, "contentType").unwrap_or("application/xml");
        if !path.ends_with(".rels") {
            types.push_str(&format!(r#"<Override PartName="/{}" ContentType="{}"/>"#, xml_escape(path), xml_escape(kind)));
        }
        if let Some(data) = part.children().find(|c| c.tag_name().name() == "xmlData") {
            let inner = data.children().find(|c| c.is_element()).map(|c| &text[c.range()]).unwrap_or("");
            // (Namespaces declared above the part go along with it.)
            let decls: String = data.children().find(|c| c.is_element()).map(|c| {
                c.namespaces().filter(|n| n.name() != Some("pkg") && !inner[..inner.find('>').unwrap_or(0)].contains(&format!("xmlns:{}=", n.name().unwrap_or("")))).filter(|n| n.name().is_some()).map(|n| format!(r#" xmlns:{}="{}""#, n.name().unwrap_or(""), xml_escape(n.uri()))).collect()
            }).unwrap_or_default();
            let inner = if decls.is_empty() { inner.to_string() } else {
                let cut = inner.find(|c: char| c.is_whitespace() || c == '>' || c == '/').unwrap_or(inner.len());
                format!("{}{decls}{}", &inner[..cut], &inner[cut..])
            };
            z.add_text(path, &format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>{inner}"#))?;
        } else if let Some(data) = part.children().find(|c| c.tag_name().name() == "binaryData") {
            let b64: String = data.text().unwrap_or("").chars().filter(|c| !c.is_whitespace()).collect();
            z.add(path, &B64.decode(b64.as_bytes()).map_err(|e| e.to_string())?, false)?;
        }
    }
    types.push_str("</Types>");
    z.add_text("[Content_Types].xml", &types)?;
    z.finish()
}

/// A ZIP package (.docx) as one flat file.
pub fn flat_from_opc(bytes: &[u8]) -> util::Result<Vec<u8>> {
    let mut zip = util::ZipIn::open(bytes)?;
    let types = zip.text("[Content_Types].xml").unwrap_or_default();
    let tx = util::parse_xml(if types.is_empty() { "<Types/>" } else { &types })?;
    let content_type = |path: &str| -> String {
        let over = tx.descendants().find(|n| n.tag_name().name() == "Override" && attr(*n, "PartName").is_some_and(|p| p.trim_start_matches('/').eq_ignore_ascii_case(path))).and_then(|n| attr(n, "ContentType"));
        let ext = path.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
        let by_ext = tx.descendants().find(|n| n.tag_name().name() == "Default" && attr(*n, "Extension").is_some_and(|e| e.eq_ignore_ascii_case(&ext))).and_then(|n| attr(n, "ContentType"));
        over.or(by_ext).unwrap_or("application/octet-stream").to_string()
    };
    let mut out = format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><pkg:package xmlns:pkg="{PKG}">"#);
    let mut names = zip.names();
    // The relationships first, then the main part: readers that stream like it so.
    names.sort_by_key(|n| (!n.starts_with("_rels/"), !n.starts_with("word/document"), n.clone()));
    for name in names {
        if name == "[Content_Types].xml" || name.ends_with('/') {
            continue;
        }
        let kind = content_type(&name);
        let data = zip.bytes(&name).unwrap_or_default();
        let is_xml = kind.ends_with("+xml") || kind.ends_with("/xml") || name.ends_with(".rels");
        let text = if is_xml { String::from_utf8(data.clone()).ok() } else { None };
        match text {
            Some(t) => out.push_str(&format!(r#"<pkg:part pkg:name="/{}" pkg:contentType="{}"><pkg:xmlData>{}</pkg:xmlData></pkg:part>"#, xml_escape(&name), xml_escape(&kind), body_of(&t))),
            None => {
                let b64 = B64.encode(&data);
                let lines: Vec<&str> = b64.as_bytes().chunks(76).map(|c| std::str::from_utf8(c).unwrap_or("")).collect();
                out.push_str(&format!(r#"<pkg:part pkg:name="/{}" pkg:contentType="{}" pkg:compression="store"><pkg:binaryData>{}</pkg:binaryData></pkg:part>"#, xml_escape(&name), xml_escape(&kind), lines.join("\n")));
            }
        }
    }
    out.push_str("</pkg:package>");
    Ok(out.into_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inline_pictures_become_files_and_back() {
        let png = B64.decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==").unwrap();
        let mut files = Vec::new();
        let s = format!(r#"<draw:frame><draw:image><office:binary-data>{}</office:binary-data></draw:image></draw:frame>"#, B64.encode(&png));
        let linked = inline_to_files(&s, &mut files);
        assert!(linked.contains(r#"<draw:image xlink:href="Pictures/flat1.png""#), "{linked}");
        assert_eq!(files[0].1, png);
    }
}
