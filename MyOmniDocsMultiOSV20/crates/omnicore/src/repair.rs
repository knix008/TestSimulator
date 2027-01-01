//! Damaged packages (.docx, .odocx, .xlsx, .pptx, .odt, .ods, .odp, .hwpx, .epub …): what can still be read is put
//! into a whole package again, so that the cores open it.
//!
//!   pkg.repair { data, name? } → { data, changed, notes: [{ code, part? }] }
//!
//! A package that is cut off has no list of its parts any more (it stands at the end): the parts are found by their
//! own headers and unpacked as far as they go. XML that breaks off in the middle is ended where it was still
//! sound, and its open elements are closed. Parts without which nothing opens (the list of content types, the
//! first relationships) are made anew. The container of an older .doc, .xls or .ppt: docscore cfbmend.rs.

use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde_json::{json, Value};
use std::io::Read;

struct Note(&'static str, String);

fn u16_at(b: &[u8], at: usize) -> Option<usize> {
    Some(usize::from(u16::from_le_bytes(b.get(at..at + 2)?.try_into().ok()?)))
}
fn u32_at(b: &[u8], at: usize) -> Option<usize> {
    usize::try_from(u32::from_le_bytes(b.get(at..at + 4)?.try_into().ok()?)).ok()
}

/// As much of a deflated part as can be unpacked, and whether that was all of it.
fn inflate(bytes: &[u8]) -> (Vec<u8>, bool) {
    let mut out = Vec::new();
    let mut reader = flate2::read::DeflateDecoder::new(bytes);
    let mut piece = [0u8; 16 * 1024];
    loop {
        match reader.read(&mut piece) {
            Ok(0) => return (out, true),
            Ok(n) => out.extend_from_slice(&piece[..n]),
            Err(_) => return (out, false),
        }
        if out.len() > 1 << 30 {
            return (out, false);
        }
    }
}

/// The parts of a package, found by the header in front of each.
fn scan(bytes: &[u8], notes: &mut Vec<Note>) -> Vec<(String, Vec<u8>)> {
    let mut parts: Vec<(String, Vec<u8>)> = Vec::new();
    let mut at = 0;
    while let Some(found) = bytes.get(at..).and_then(|rest| rest.windows(4).position(|w| w == b"PK\x03\x04")) {
        let head = at + found;
        at = head + 4;
        let (Some(flags), Some(method), Some(packed), Some(name_len), Some(extra_len)) =
            (u16_at(bytes, head + 6), u16_at(bytes, head + 8), u32_at(bytes, head + 18), u16_at(bytes, head + 26), u16_at(bytes, head + 28))
        else {
            break;
        };
        let Some(name) = bytes.get(head + 30..head + 30 + name_len) else { break };
        let name = String::from_utf8_lossy(name).replace('\\', "/");
        let start = head + 30 + name_len + extra_len;
        if name.is_empty() || name.ends_with('/') || name.chars().any(char::is_control) || start > bytes.len() {
            continue;
        }
        let known = flags & 8 == 0 && packed > 0 && packed != 0xffff_ffff;
        let end = if known { (start + packed).min(bytes.len()) } else { bytes.len() };
        let whole_there = !known || start + packed <= bytes.len();
        let (data, whole) = match method {
            0 => {
                let end = if known { end } else { bytes[start..].windows(4).position(|w| w == b"PK\x07\x08" || w == b"PK\x03\x04" || w == b"PK\x01\x02").map_or(bytes.len(), |n| start + n) };
                (bytes[start..end].to_vec(), whole_there)
            }
            8 => inflate(&bytes[start..end]),
            _ => continue,
        };
        if !whole || !whole_there {
            notes.push(Note("part-cut", name.clone()));
        }
        if known && whole {
            at = end;
        }
        if data.is_empty() && !whole {
            continue;
        }
        match parts.iter_mut().find(|(n, _)| *n == name) {
            Some(old) if old.1.len() < data.len() => old.1 = data,
            Some(_) => {}
            None => parts.push((name, data)),
        }
    }
    parts
}

/// XML up to where it is sound, its open elements closed. None: it is sound as it is.
fn mend(text: &str) -> Option<String> {
    if roxmltree::Document::parse_with_options(text, roxmltree::ParsingOptions { allow_dtd: true, ..Default::default() }).is_ok() {
        return None;
    }
    let bytes = text.as_bytes();
    let mut open: Vec<(&str, usize)> = Vec::new();
    let mut out = String::with_capacity(text.len() + 64);
    let mut at = 0;
    let mut rooted = false;
    while at < bytes.len() {
        let Some(next) = text[at..].find('<').map(|n| at + n) else {
            if !open.is_empty() {
                out.push_str(&clean(&text[at..]));
            }
            break;
        };
        if !open.is_empty() {
            out.push_str(&clean(&text[at..next]));
        }
        let rest = &text[next..];
        let until = |mark: &str| rest.find(mark).map(|n| next + n + mark.len());
        if rest.starts_with("<?") || rest.starts_with("<!--") || rest.starts_with("<![CDATA[") || rest.starts_with("<!") {
            let mark = if rest.starts_with("<?") { "?>" } else if rest.starts_with("<!--") { "-->" } else if rest.starts_with("<![CDATA[") { "]]>" } else { ">" };
            let Some(end) = until(mark) else { break };
            if !rooted || !rest.starts_with("<?xml ") {
                out.push_str(&text[next..end]);
            }
            at = end;
            continue;
        }
        // A tag: to its > outside quotation marks.
        let mut quote = 0u8;
        let mut end = None;
        for (i, b) in bytes[next..].iter().enumerate() {
            match (*b, quote) {
                (b'"' | b'\'', 0) => quote = *b,
                (b, q) if q != 0 && b == q => quote = 0,
                (b'>', 0) => {
                    end = Some(next + i + 1);
                    break;
                }
                (b'<', _) if i > 0 => break,
                _ => {}
            }
        }
        let Some(end) = end else {
            // Broken off, or a tag that lost its end: the text goes on at the next one.
            let Some(n) = text[next + 1..].find('<') else { break };
            at = next + 1 + n;
            continue;
        };
        let tag = &text[next..end];
        if let Some(name) = tag.strip_prefix("</") {
            let name = name.trim_end_matches('>').trim();
            if let Some(depth) = open.iter().rposition(|(n, _)| *n == name) {
                while open.len() > depth {
                    let (n, _) = open.pop().unwrap_or(("", 0));
                    out.push_str(&format!("</{n}>"));
                }
            }
            at = end;
            if rooted && open.is_empty() {
                break;
            }
            continue;
        }
        let name = tag[1..].split(|c: char| c.is_whitespace() || c == '/' || c == '>').next().unwrap_or("");
        if name.is_empty() || !sound_tag(tag) {
            at = end;
            continue;
        }
        rooted = true;
        out.push_str(tag);
        if !tag.ends_with("/>") {
            open.push((name, next));
        }
        at = end;
    }
    while let Some((n, _)) = open.pop() {
        out.push_str(&format!("</{n}>"));
    }
    rooted.then_some(out)
}

/// Text without characters XML does not allow and without half entities.
fn clean(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        let tail = &rest[at..];
        let entity = tail.find(';').filter(|n| *n <= 10 && tail[1..*n].chars().all(|c| c.is_ascii_alphanumeric() || c == '#'));
        match entity {
            Some(n) if n > 1 => {
                out.push_str(&tail[..=n]);
                rest = &tail[n + 1..];
            }
            _ => {
                out.push_str("&amp;");
                rest = &tail[1..];
            }
        }
    }
    out.push_str(rest);
    out.retain(|c| c == '\t' || c == '\n' || c == '\r' || c >= ' ');
    out
}

/// Whether one start tag reads as XML on its own (the namespaces apart).
fn sound_tag(tag: &str) -> bool {
    let inner = tag.trim_start_matches('<').trim_end_matches('>').trim_end_matches('/');
    let mut rest = inner.trim_start_matches(|c: char| !c.is_whitespace()).trim();
    let mut names: Vec<&str> = Vec::new();
    while !rest.is_empty() {
        let Some(eq) = rest.find('=') else { return false };
        let name = rest[..eq].trim();
        if name.is_empty() || name.contains(char::is_whitespace) || names.contains(&name) {
            return false;
        }
        names.push(name);
        let value = rest[eq + 1..].trim_start();
        let Some(q) = value.chars().next().filter(|c| *c == '"' || *c == '\'') else { return false };
        let Some(end) = value[1..].find(q) else { return false };
        if value[1..=end].contains('<') {
            return false;
        }
        rest = value[end + 2..].trim_start();
    }
    true
}

const OFFICE: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE: &str = "http://schemas.openxmlformats.org/package/2006/relationships";

/// Content type of an Office part by its name.
fn type_of(name: &str) -> Option<&'static str> {
    let file = name.rsplit('/').next().unwrap_or(name);
    let stem = file.trim_end_matches(".xml").trim_end_matches(|c: char| c.is_ascii_digit());
    let dir = name.split('/').next().unwrap_or("");
    let is = |d: &str, s: &str| dir == d && stem == s;
    Some(match () {
        () if name == "word/document.xml" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml",
        () if is("word", "styles") => "application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml",
        () if is("word", "numbering") => "application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml",
        () if is("word", "settings") => "application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml",
        () if is("word", "header") => "application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml",
        () if is("word", "footer") => "application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml",
        () if is("word", "footnotes") => "application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml",
        () if is("word", "endnotes") => "application/vnd.openxmlformats-officedocument.wordprocessingml.endnotes+xml",
        () if is("word", "comments") => "application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml",
        () if name == "xl/workbook.xml" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml",
        () if name.starts_with("xl/worksheets/") => "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml",
        () if is("xl", "styles") => "application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml",
        () if is("xl", "sharedStrings") => "application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml",
        () if name == "ppt/presentation.xml" => "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml",
        () if name.starts_with("ppt/slides/") => "application/vnd.openxmlformats-officedocument.presentationml.slide+xml",
        () if name.starts_with("ppt/slideLayouts/") => "application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml",
        () if name.starts_with("ppt/slideMasters/") => "application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml",
        () if name.contains("/theme/") => "application/vnd.openxmlformats-officedocument.theme+xml",
        () => return None,
    })
}

fn has(parts: &[(String, Vec<u8>)], name: &str) -> bool {
    parts.iter().any(|(n, _)| n == name)
}

/// The parts every reader of an Office package starts from, where they are missing.
fn start_parts(parts: &mut Vec<(String, Vec<u8>)>, notes: &mut Vec<Note>) {
    let Some(main) = ["word/document.xml", "xl/workbook.xml", "ppt/presentation.xml"].into_iter().find(|m| has(parts, m)).or_else(|| {
        // A workbook whose list of sheets is lost: made again from the sheets.
        parts.iter().any(|(n, _)| n.starts_with("xl/worksheets/sheet")).then_some("xl/workbook.xml")
    }) else {
        return;
    };
    let dir = main.split('/').next().unwrap_or("");
    let file = main.rsplit('/').next().unwrap_or("");
    let rels_name = format!("{dir}/_rels/{file}.rels");
    if !has(parts, &rels_name) {
        let mut rels = String::new();
        let mut n = 0;
        for (name, _) in parts.iter() {
            let inner = name.strip_prefix(&format!("{dir}/")).unwrap_or("");
            let stem = inner.rsplit('/').next().unwrap_or("").trim_end_matches(".xml").trim_end_matches(|c: char| c.is_ascii_digit()).to_string();
            let kind = match (dir, stem.as_str()) {
                ("word", "styles" | "numbering" | "settings" | "header" | "footer" | "footnotes" | "endnotes" | "comments") if !inner.contains('/') => stem.as_str(),
                ("xl", "styles" | "sharedStrings") if !inner.contains('/') => stem.as_str(),
                ("xl", "sheet") if inner.starts_with("worksheets/sheet") => "worksheet",
                _ => continue,
            };
            n += 1;
            let id = if kind == "worksheet" { format!("rIdS{}", inner.trim_start_matches("worksheets/sheet").trim_end_matches(".xml")) } else { format!("rIdM{n}") };
            rels.push_str(&format!("<Relationship Id=\"{id}\" Type=\"{OFFICE}/{kind}\" Target=\"{inner}\"/>"));
        }
        if !rels.is_empty() {
            parts.push((rels_name.clone(), format!("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Relationships xmlns=\"{PACKAGE}\">{rels}</Relationships>").into_bytes()));
            notes.push(Note("made", rels_name));
        }
    }
    if !has(parts, main) {
        let mut sheets: Vec<usize> = parts.iter().filter_map(|(n, _)| n.strip_prefix("xl/worksheets/sheet")?.strip_suffix(".xml")?.parse().ok()).collect();
        sheets.sort_unstable();
        let list: String = sheets.iter().map(|n| format!("<sheet name=\"Sheet{n}\" sheetId=\"{n}\" r:id=\"rIdS{n}\"/>")).collect();
        parts.push((main.into(), format!("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"{OFFICE}\"><sheets>{list}</sheets></workbook>").into_bytes()));
        notes.push(Note("made", main.into()));
    }
    if !has(parts, "_rels/.rels") {
        parts.push(("_rels/.rels".into(), format!("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Relationships xmlns=\"{PACKAGE}\"><Relationship Id=\"rId1\" Type=\"{OFFICE}/officeDocument\" Target=\"{main}\"/></Relationships>").into_bytes()));
        notes.push(Note("made", "_rels/.rels".into()));
    }
    if !has(parts, "[Content_Types].xml") {
        let overrides: String = parts.iter().filter_map(|(n, _)| Some(format!("<Override PartName=\"/{n}\" ContentType=\"{}\"/>", type_of(n)?))).collect();
        let text = format!("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Default Extension=\"png\" ContentType=\"image/png\"/><Default Extension=\"jpeg\" ContentType=\"image/jpeg\"/><Default Extension=\"jpg\" ContentType=\"image/jpeg\"/><Default Extension=\"gif\" ContentType=\"image/gif\"/>{overrides}</Types>");
        parts.insert(0, ("[Content_Types].xml".into(), text.into_bytes()));
        notes.push(Note("made", "[Content_Types].xml".into()));
    }
}

/// A package made whole: (bytes, notes). Err when nothing of it is left.
fn repair_bytes(bytes: &[u8]) -> Result<(Vec<u8>, Vec<Note>), String> {
    let mut notes = Vec::new();
    let mut parts = match crate::package::entries(bytes) {
        Ok(parts) => parts,
        Err(_) => {
            notes.push(Note("list-lost", String::new()));
            scan(bytes, &mut notes)
        }
    };
    if parts.is_empty() {
        return Err("REPAIR_NOTHING".into());
    }
    for (name, data) in &mut parts {
        let xml = name.ends_with(".xml") || name.ends_with(".rels") || name.ends_with(".opf") || name.ends_with(".hpf") || name.ends_with(".xhtml");
        if !xml || data.starts_with(&[0xff, 0xfe]) || data.starts_with(&[0xfe, 0xff]) {
            continue;
        }
        let text = String::from_utf8_lossy(data);
        let text = text.trim_start_matches('\u{feff}');
        if let Some(good) = mend(text) {
            *data = good.into_bytes();
            notes.push(Note("xml", name.clone()));
        }
    }
    start_parts(&mut parts, &mut notes);
    if notes.is_empty() {
        return Ok((bytes.to_vec(), notes));
    }
    Ok((crate::package::write_zip(&parts)?, notes))
}

pub fn repair(args: &Value) -> Result<Value, String> {
    let data = args.get("data").and_then(Value::as_str).ok_or("pkg: no data")?;
    let bytes = STANDARD.decode(data).map_err(|e| e.to_string())?;
    // (A .xls, .ppt or .doc: its container made sound again.)
    if let Some(sound) = docscore::cfbmend::mended(&bytes) {
        return Ok(json!({ "data": STANDARD.encode(sound), "changed": true, "notes": [{ "code": "container", "part": "" }] }));
    }
    let is_package = bytes.windows(4).take(4096).any(|w| w == b"PK\x03\x04");
    if !is_package {
        return Err("REPAIR_NOTHING".into());
    }
    let (fixed, notes) = repair_bytes(&bytes)?;
    let list: Vec<Value> = notes.iter().map(|Note(code, part)| json!({ "code": code, "part": part })).collect();
    Ok(json!({ "data": STANDARD.encode(fixed), "changed": !list.is_empty(), "notes": list }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn docx(words: usize) -> Vec<u8> {
        let text = (0..words).map(|i| format!("<p>Paragraph {i} of the long document — 문단 {i}</p>")).collect::<String>();
        let doc = crate::call("fromHtml", &json!({ "html": text })).unwrap();
        STANDARD.decode(crate::call("export", &json!({ "doc": doc, "format": "docx" })).unwrap().as_str().unwrap()).unwrap()
    }

    fn fix(bytes: &[u8]) -> (Value, Value) {
        let out = repair(&json!({ "data": STANDARD.encode(bytes) })).unwrap();
        let doc = crate::call("import", &json!({ "name": "a.docx", "data": out["data"] })).unwrap();
        (out, doc)
    }

    #[test]
    fn a_whole_package_stays_as_it_is() {
        let good = docx(3);
        let out = repair(&json!({ "data": STANDARD.encode(&good) })).unwrap();
        assert_eq!(out["changed"], false);
        assert_eq!(out["data"], STANDARD.encode(&good));
    }

    #[test]
    fn a_package_without_its_end_opens_again() {
        let good = docx(40);
        // The list at the end is gone.
        let at = good.windows(4).position(|w| w == b"PK\x01\x02").unwrap();
        let (out, doc) = fix(&good[..at]);
        assert_eq!(out["changed"], true);
        let text = doc.to_string();
        assert!(text.contains("Paragraph 39"), "the end is lost");
    }

    #[test]
    fn a_document_cut_in_the_middle_keeps_its_beginning() {
        let long = docx(6000);
        let files = crate::package::entries(&long).unwrap();
        // The document part last and cut: what stands before the cut is there.
        let mut order = files.clone();
        order.sort_by_key(|(n, _)| n == "word/document.xml");
        let bytes = crate::package::write_zip(&order).unwrap();
        let start = bytes.windows(17).position(|w| w == b"word/document.xml").unwrap();
        let end = bytes.windows(4).position(|w| w == b"PK\x01\x02").unwrap();
        let (out, doc) = fix(&bytes[..start + (end - start) / 2]);
        let notes = out["notes"].to_string();
        assert!(notes.contains("part-cut") && notes.contains("\"xml\""), "{notes}");
        let text = doc.to_string();
        assert!(text.contains("Paragraph 1 of"), "nothing came back");
        assert!(!text.contains("Paragraph 5999 "), "this cannot be");
    }

    #[test]
    fn broken_xml_is_mended() {
        let fixed = mend("<a><b x=\"1\">one & two<c/></b><b>three <i>four").unwrap();
        assert_eq!(fixed, "<a><b x=\"1\">one &amp; two<c/></b><b>three <i>four</i></b></a>");
        assert!(mend("<a><b/></a>").is_none());
        assert_eq!(mend("<a><b></a>").unwrap(), "<a><b></b></a>");
        assert_eq!(mend("<a><b x=1>t</b></a>").unwrap(), "<a>t</a>");
        assert!(mend("no xml at all").is_none());
    }

    #[test]
    fn a_workbook_without_its_list_of_sheets() {
        let book = crate::call("sheet.new", &json!({ "lang": "en" })).unwrap();
        crate::call("sheet.apply", &json!({ "id": book["id"], "ops": [{ "op": "set", "sheet": 0, "r": 0, "c": 0, "input": "kept" }] })).unwrap();
        let data = crate::call("sheet.save", &json!({ "id": book["id"], "format": "xlsx" })).unwrap();
        let files: Vec<_> = crate::package::entries(&STANDARD.decode(data.as_str().unwrap()).unwrap()).unwrap().into_iter()
            .filter(|(n, _)| n != "xl/workbook.xml" && n != "[Content_Types].xml" && !n.ends_with(".rels")).collect();
        let out = repair(&json!({ "data": STANDARD.encode(crate::package::write_zip(&files).unwrap()) })).unwrap();
        let again = crate::call("sheet.open", &json!({ "name": "a.xlsx", "data": out["data"] })).unwrap();
        assert!(again.to_string().contains("kept"), "{}", out["notes"]);
    }

    #[test]
    fn what_is_no_package_is_said_so() {
        assert_eq!(repair(&json!({ "data": STANDARD.encode(b"plain words") })).unwrap_err(), "REPAIR_NOTHING");
    }
}
