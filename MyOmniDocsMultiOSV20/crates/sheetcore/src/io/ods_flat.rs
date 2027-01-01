//! OpenDocument spreadsheets as one plain XML file (.fods): the parts of the package in one document, its
//! pictures and objects inside as base64 and XML. Both ways go through the package of ods.rs.

use super::Loaded;
use crate::util::{self, attr, child, parse_xml, xml_escape, Node, ZipIn, ZipOut};
use crate::Workbook;
use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::ops::Range;

const MIME: &str = "application/vnd.oasis.opendocument.spreadsheet";

/// All the prefixes an element's children may use, as attributes.
fn prefixes(n: Node) -> BTreeMap<String, String> {
    n.namespaces().filter(|x| x.name().is_some_and(|p| p != "xml")).map(|x| (x.name().unwrap_or_default().to_string(), x.uri().to_string())).collect()
}

fn declared(list: &BTreeMap<String, String>) -> String {
    list.iter().fold(String::new(), |mut s, (p, u)| {
        let _ = write!(s, " xmlns:{p}=\"{}\"", xml_escape(u));
        s
    })
}

/// A stretch of `text` with some parts of it replaced.
fn with_changes(text: &str, at: Range<usize>, changes: &[(Range<usize>, String)]) -> String {
    let mut out = String::new();
    let mut from = at.start;
    for (r, s) in changes.iter().filter(|(r, _)| r.start >= at.start && r.end <= at.end) {
        if r.start < from {
            continue;
        }
        out.push_str(&text[from..r.start]);
        out.push_str(s);
        from = r.end;
    }
    out.push_str(&text[from..at.end]);
    out
}

/// The opening tag of an element without its end, with one more attribute.
fn tag_with(text: &str, n: Node, more: &str) -> String {
    let t = &text[n.range()];
    // A '>' may stand in an attribute's value.
    let mut quote = None;
    let end = t
        .char_indices()
        .find(|(_, c)| match quote {
            Some(q) => {
                if *c == q {
                    quote = None;
                }
                false
            }
            None => {
                if matches!(c, '"' | '\'') {
                    quote = Some(*c);
                }
                *c == '>'
            }
        })
        .map_or(t.len(), |(i, _)| i);
    format!("{} {more}/>", t[..end].trim_end_matches('/').trim_end())
}

/// Puts one flat document into the package below `dir`.
fn unpack(text: &str, root: Node, dir: &str, files: &mut Vec<(String, Vec<u8>)>) -> Result<(), String> {
    let ns = declared(&prefixes(root));
    let mut changes: Vec<(Range<usize>, String)> = Vec::new();
    let mut n = 0;
    for x in root.descendants().filter(|n| n.is_element()) {
        match x.tag_name().name() {
            "image" | "fill-image" | "file" => {
                let Some(data) = child(x, "binary-data").and_then(|b| b.text()).and_then(|t| util::unb64(&t.split_whitespace().collect::<String>()).ok()) else { continue };
                n += 1;
                let ext = match data.get(..4) {
                    Some([0x89, b'P', ..]) => "png",
                    Some([0xFF, 0xD8, ..]) => "jpg",
                    Some([b'G', b'I', b'F', _]) => "gif",
                    Some([b'R', b'I', b'F', b'F']) => "webp",
                    Some([b'B', b'M', ..]) => "bmp",
                    _ if String::from_utf8_lossy(&data[..data.len().min(400)]).contains("<svg") => "svg",
                    _ => "bin",
                };
                // Our own data calls a picture by its name in the package.
                let own = attr(x, "path").filter(|p| p.starts_with("Pictures/") && p[9..].chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-')));
                let path = own.map_or_else(|| format!("Pictures/flat{n}.{ext}"), String::from);
                changes.push((x.range(), tag_with(text, x, &format!("xlink:href=\"{path}\""))));
                files.push((format!("{dir}{path}"), data));
            }
            "object-ole" => {
                let Some(data) = child(x, "binary-data").and_then(|b| b.text()).and_then(|t| util::unb64(&t.split_whitespace().collect::<String>()).ok()) else { continue };
                n += 1;
                let path = format!("Package {n}");
                changes.push((x.range(), tag_with(text, x, &format!("xlink:href=\"./{path}\""))));
                files.push((format!("{dir}{path}"), data));
            }
            "object" if x.tag_name().namespace().is_some_and(|u| u.contains("drawing")) => {
                let Some(inner) = x.children().find(|c| c.is_element()) else { continue };
                n += 1;
                let path = format!("Object {n}");
                changes.push((x.range(), tag_with(text, x, &format!("xlink:href=\"./{path}\""))));
                if inner.tag_name().name() == "document" {
                    unpack(text, inner, &format!("{dir}{path}/"), files)?;
                } else {
                    // A formula stands there as it is.
                    let more: BTreeMap<_, _> = prefixes(inner).into_iter().filter(|(p, _)| !text[inner.range()].contains(&format!("xmlns:{p}="))).collect();
                    let t = &text[inner.range()];
                    let name = t[1..].find(|c: char| c.is_whitespace() || c == '>' || c == '/').map_or(t.len(), |i| i + 1);
                    files.push((format!("{dir}{path}/content.xml"), format!("{}{}{}", &t[..name], declared(&more), &t[name..]).into_bytes()));
                }
            }
            _ => {}
        }
    }
    let part = |names: &[&str]| root.children().filter(|c| c.is_element() && names.contains(&c.tag_name().name())).map(|c| with_changes(text, c.range(), &changes)).collect::<String>();
    let version = attr(root, "version").unwrap_or("1.3");
    let file = |kind: &str, names: &[&str]| (format!("{dir}{}.xml", kind.trim_start_matches("document-")), format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<office:{kind}{ns} office:version=\"{}\">{}</office:{kind}>", xml_escape(version), part(names)).into_bytes());
    files.push(file("document-content", &["scripts", "font-face-decls", "automatic-styles", "body"]));
    files.push(file("document-styles", &["font-face-decls", "styles", "automatic-styles", "master-styles"]));
    files.push(file("document-meta", &["meta"]));
    files.push(file("document-settings", &["settings"]));
    Ok(())
}

pub fn read(bytes: &[u8]) -> Result<Loaded, String> {
    super::ods::read(&to_package(bytes)?)
}

fn to_package(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let text = util::decode_text(bytes);
    let x = parse_xml(&text)?;
    let root = x.root_element();
    if root.tag_name().name() != "document" || child(root, "body").is_none() {
        return Err("not an OpenDocument spreadsheet".into());
    }
    let mut files = Vec::new();
    unpack(&text, root, "", &mut files)?;
    let mut zip = ZipOut::new();
    zip.add("mimetype", MIME.as_bytes(), true)?;
    for (name, data) in files {
        zip.add(&name, &data, false)?;
    }
    zip.finish()
}

/// One document of the package (the workbook itself, or an object of it) as one element.
fn pack(zip: &mut ZipIn, dir: &str, head: &str) -> Result<Option<String>, String> {
    let Some(content) = zip.text(&format!("{dir}content.xml")) else { return Ok(None) };
    let mut texts = vec![content];
    for part in ["styles.xml", "meta.xml", "settings.xml"] {
        texts.push(zip.text(&format!("{dir}{part}")).unwrap_or_default());
    }
    let docs: Vec<Option<roxmltree::Document>> = texts.iter().map(|t| parse_xml(t).ok()).collect();
    let Some(first) = &docs[0] else { return Ok(None) };
    if first.root_element().tag_name().name() != "document-content" {
        // A formula: its own XML, without the declaration.
        return Ok(Some(texts[0][first.root_element().range()].to_string()));
    }
    let mut ns = BTreeMap::new();
    let mut used: Vec<String> = Vec::new();
    let mut parts: BTreeMap<&str, String> = BTreeMap::new();
    for (doc, text) in docs.iter().zip(&texts) {
        let Some(doc) = doc else { continue };
        ns.extend(prefixes(doc.root_element()));
        let mut changes = Vec::new();
        for x in doc.root_element().descendants().filter(|n| n.is_element()) {
            let kind = x.tag_name().name();
            let Some(href) = attr(x, "href").map(|h| h.trim_start_matches("./").to_string()) else { continue };
            let inside = match kind {
                "image" | "fill-image" if href.starts_with("Pictures/") => zip.bytes(&format!("{dir}{href}")).map(|b| format!("<office:binary-data>{}</office:binary-data>", util::b64(&b))),
                "object-ole" => zip.bytes(&format!("{dir}{href}")).map(|b| format!("<office:binary-data>{}</office:binary-data>", util::b64(&b))),
                "object" if !href.contains(':') => pack(zip, &format!("{dir}{href}/"), "")?,
                _ => None,
            };
            if let Some(inside) = inside {
                let t = tag_with(text, x, &if kind.starts_with("object") { String::new() } else { used.push(href.clone()); format!("omni:path=\"{}\"", xml_escape(&href)) });
                let name = t[1..].split(|c: char| c.is_whitespace() || c == '/').next().unwrap_or_default().to_string();
                // The link goes: what it named is inside now.
                let mut open = t.trim_end_matches("/>").trim_end().to_string();
                if let Some(a) = open.find(" xlink:href=\"") {
                    let end = open[a + 13..].find('"').map_or(open.len(), |e| a + 13 + e + 1);
                    open.replace_range(a..end, "");
                }
                changes.push((x.range(), format!("{open}>{inside}</{name}>")));
            }
        }
        for c in doc.root_element().children().filter(|c| c.is_element()) {
            let part = with_changes(text, c.range(), &changes);
            let key = ["meta", "settings", "font-face-decls", "styles", "automatic-styles", "master-styles", "body"].into_iter().find(|k| *k == c.tag_name().name());
            match key {
                Some("automatic-styles") => {
                    // Those of the two files become one list.
                    let inner = part.find('>').filter(|_| !part.ends_with("/>")).and_then(|a| part.rfind("</").map(|b| part[a + 1..b].to_string())).unwrap_or_default();
                    parts.entry("automatic-styles").or_default().push_str(&inner);
                }
                Some(k) => {
                    parts.entry(k).or_insert(part);
                }
                None => {}
            }
        }
    }
    if let Some(a) = parts.get_mut("automatic-styles") {
        *a = format!("<office:automatic-styles>{a}</office:automatic-styles>");
    }
    ns.entry("office".into()).or_insert_with(|| "urn:oasis:names:tc:opendocument:xmlns:office:1.0".into());
    let order = ["meta", "settings", "font-face-decls", "styles", "automatic-styles", "master-styles", "body"];
    let body: String = order.iter().filter_map(|k| parts.get(k)).map(String::as_str).collect();
    // Pictures only our own data speaks of.
    let mut rest = String::new();
    for name in zip.names().iter().filter(|n| dir.is_empty() && n.starts_with("Pictures/") && !used.contains(n)) {
        if let Some(b) = zip.bytes(name) {
            let _ = write!(rest, "<omni:file omni:path=\"{}\"><office:binary-data>{}</office:binary-data></omni:file>", xml_escape(name), util::b64(&b));
        }
    }
    if !rest.is_empty() || !used.is_empty() {
        ns.entry("omni".into()).or_insert_with(|| super::ods::OMNI_NS.into());
    }
    let mime = if dir.is_empty() { MIME } else { "application/vnd.oasis.opendocument.chart" };
    Ok(Some(format!("{head}<office:document{} office:version=\"1.3\" office:mimetype=\"{mime}\">{body}{rest}</office:document>", declared(&ns))))
}

pub fn write(wb: &Workbook) -> Result<Vec<u8>, String> {
    let mut zip = ZipIn::open(&super::ods::write(wb)?)?;
    let text = pack(&mut zip, "", "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n")?.ok_or("the spreadsheet could not be written")?;
    Ok(text.into_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const DOT: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

    #[test]
    fn one_file_holds_everything() {
        let mut wb = super::super::plain::tests::book();
        let chart = json!({ "id": "c", "type": "column", "title": "Amounts > 0", "data": "A1:B3", "headers": true, "x": 300, "y": 10, "w": 300, "h": 200 });
        let image = json!({ "id": "p", "x": 10, "y": 200, "w": 40, "h": 40, "src": DOT });
        crate::ops::apply(&mut wb, &[
            json!({ "op": "chart", "sheet": 0, "id": "c", "chart": chart }),
            json!({ "op": "image", "sheet": 0, "id": "p", "image": image }),
            json!({ "op": "style", "sheet": 0, "ranges": [{ "r1": 0, "c1": 0, "r2": 0, "c2": 3 }], "patch": { "bold": true, "fill": "#ffcc00" } }),
            json!({ "op": "freeze", "sheet": 0, "rows": 1, "cols": 0 }),
        ])
        .unwrap();
        wb.doc.props.title = "Flat".into();
        let bytes = write(&wb).unwrap();
        let text = String::from_utf8(bytes.clone()).unwrap();
        let x = parse_xml(&text).unwrap();
        // No two automatic styles of one family share a name.
        let mut seen = std::collections::HashSet::new();
        for s in x.descendants().filter(|n| n.tag_name().name() == "automatic-styles").take(1).flat_map(|a| a.children().filter(|n| n.is_element())) {
            assert!(seen.insert((s.tag_name().name().to_string(), attr(s, "family").map(String::from), attr(s, "name").map(String::from))), "{:?} twice", attr(s, "name"));
        }
        assert!(text.contains("office:binary-data"), "no picture");
        let b = read(&bytes).unwrap().into_workbook("en");
        let s = &b.doc.sheets[0];
        assert_eq!(super::super::plain::tests::values(&b)[2], super::super::plain::tests::values(&wb)[2]);
        assert_eq!(s.get(3, 1).unwrap().input, "=SUM(B2:B3)");
        assert_eq!((s.charts.len(), s.images.len(), s.freeze, b.doc.props.title.as_str()), (1, 1, (1, 0), "Flat"));
        assert_eq!(s.charts[0].title, "Amounts > 0");
        assert_eq!(s.images[0].src, DOT);
        assert_eq!(b.styles.get(s.get(0, 0).unwrap().style).fill.as_deref(), Some("#ffcc00"));
        assert!(read(b"<a/>").is_err());
    }
}
