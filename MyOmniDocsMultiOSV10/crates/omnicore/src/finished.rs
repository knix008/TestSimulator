//! "Marked as final" of an Office package: the custom property `_MarkAsFinal` other programs read too.
//!
//!   pkg.final { data }        → true | false
//!   pkg.final { data, final } → data (base64) with the mark put in or taken out

use crate::package::{entries, write_zip};
use base64::Engine;
use serde_json::{json, Value};

const PART: &str = "docProps/custom.xml";
const NAME: &str = "name=\"_MarkAsFinal\"";
const TYPE: &str = "application/vnd.openxmlformats-officedocument.custom-properties+xml";
const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties";

type Files = Vec<(String, Vec<u8>)>;

fn text(files: &Files, name: &str) -> Option<String> {
    files.iter().find(|(n, _)| n == name).map(|(_, d)| String::from_utf8_lossy(d).into_owned())
}

fn put(files: &mut Files, name: &str, text: String) {
    match files.iter_mut().find(|(n, _)| n == name) {
        Some(entry) => entry.1 = text.into_bytes(),
        None => files.push((name.into(), text.into_bytes())),
    }
}

/// The whole `<property … name="_MarkAsFinal">…</property>` in the part, as (from, to).
fn property(xml: &str) -> Option<(usize, usize)> {
    let at = xml.find(NAME)?;
    let from = xml[..at].rfind("<property")?;
    let to = at + xml[at..].find("</property>")? + "</property>".len();
    Some((from, to))
}

fn is_final(files: &Files) -> bool {
    text(files, PART).is_some_and(|xml| property(&xml).is_some_and(|(from, to)| xml[from..to].contains(">true<") || xml[from..to].contains(">1<")))
}

pub fn call(args: &Value) -> Result<Value, String> {
    let data = args.get("data").and_then(Value::as_str).ok_or("pkg: no data")?;
    let b64 = base64::engine::general_purpose::STANDARD;
    let bytes = b64.decode(data.as_bytes()).map_err(|e| format!("pkg: bad data: {e}"))?;
    let wanted = args.get("final").and_then(Value::as_bool);
    // A binary or locked file has no such property.
    let Ok(mut files) = entries(&bytes) else { return Ok(if wanted.is_some() { json!(data) } else { json!(false) }) };
    let Some(wanted) = wanted else { return Ok(json!(is_final(&files))) };
    let Some(types) = text(&files, "[Content_Types].xml") else { return Ok(json!(data)) };
    let mut xml = text(&files, PART).unwrap_or_default();
    if let Some((from, to)) = property(&xml) {
        xml.replace_range(from..to, "");
    } else if !wanted {
        return Ok(json!(data));
    }
    if wanted {
        if !xml.contains("</Properties>") {
            xml = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"></Properties>"#.into();
        }
        let pid = (2..).find(|n| !xml.contains(&format!("pid=\"{n}\""))).unwrap_or(2);
        let mark = format!(r#"<property fmtid="{{D5CDD505-2E9C-101B-9397-08002B2CF9AE}}" pid="{pid}" {NAME}><vt:bool>true</vt:bool></property>"#);
        xml = xml.replace("</Properties>", &format!("{mark}</Properties>"));
        if !types.contains("/docProps/custom.xml") {
            put(&mut files, "[Content_Types].xml", types.replace("</Types>", &format!("<Override PartName=\"/{PART}\" ContentType=\"{TYPE}\"/></Types>")));
        }
        let rels = text(&files, "_rels/.rels").unwrap_or_default();
        if !rels.contains(REL) {
            put(&mut files, "_rels/.rels", rels.replace("</Relationships>", &format!("<Relationship Id=\"rIdFinal\" Type=\"{REL}\" Target=\"{PART}\"/></Relationships>")));
        }
    }
    put(&mut files, PART, xml);
    Ok(json!(b64.encode(write_zip(&files)?)))
}

#[cfg(test)]
mod tests {
    use base64::Engine;
    use serde_json::{json, Value};

    fn mark(data: &Value, on: Option<bool>) -> Value {
        crate::call("pkg.final", &json!({ "data": data, "final": on })).unwrap()
    }

    #[test]
    fn the_mark_goes_in_and_out() {
        let doc = crate::call("new", &json!({})).unwrap();
        for format in ["docx", "xlsx"] {
            let plain = if format == "docx" { crate::call("export", &json!({ "doc": doc, "format": "docx" })).unwrap() } else {
                let book = crate::call("sheet.new", &json!({ "lang": "en" })).unwrap();
                crate::call("sheet.save", &json!({ "id": book["id"], "format": "xlsx" })).unwrap()
            };
            let plain = plain.get("data").cloned().unwrap_or(plain);
            assert_eq!(mark(&plain, None), json!(false), "{format}");
            let on = mark(&plain, Some(true));
            assert_eq!(mark(&on, None), json!(true), "{format}");
            // Twice is the same as once, and the file still opens.
            let again = mark(&on, Some(true));
            let custom = super::text(&crate::package::entries(&base64::engine::general_purpose::STANDARD.decode(again.as_str().unwrap()).unwrap()).unwrap(), super::PART).unwrap();
            assert_eq!(custom.matches("_MarkAsFinal").count(), 1);
            let opened = if format == "docx" { crate::call("import", &json!({ "name": "a.docx", "data": again })) } else { crate::call("sheet.open", &json!({ "name": "a.xlsx", "data": again })) };
            assert!(opened.is_ok(), "{format}: {opened:?}");
            assert_eq!(mark(&mark(&again, Some(false)), None), json!(false), "{format}");
        }
    }

    #[test]
    fn other_files_are_left_alone() {
        assert_eq!(mark(&json!("aGVsbG8="), None), json!(false));
        assert_eq!(mark(&json!("aGVsbG8="), Some(true)), json!("aGVsbG8="));
    }
}
