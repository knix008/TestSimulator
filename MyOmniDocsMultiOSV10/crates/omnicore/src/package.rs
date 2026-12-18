//! What MyOmniDocs adds to a ZIP package after a core has written it, and reads back before a core
//! reads it: the document's macros (MyOmniDocs's own JavaScript macros, as the part
//! `myomnidocs/macros.json`) and, for macro-enabled files made by other programs, their VBA project,
//! which MyOmniDocs cannot run but keeps when the file is saved again as .docm, .xlsm or .pptm.
//!
//!   pkg.extras { data }                                        → { macros: [..] | null, vba: { dir, files } | null }
//!   pkg.embed  { data, macros?, vba?, macroEnabled? }          → data (base64)
//!
//! The macro part is declared in `[Content_Types].xml` (Office packages), so other programs accept
//! the file and simply ignore the part. Nothing binary is generated: a VBA project is only ever
//! carried over unchanged from the file it came from.

use base64::Engine;
use serde_json::{json, Map, Value};
use std::io::{Cursor, Read, Write};

pub const MACRO_PART: &str = "myomnidocs/macros.json";
const MACRO_TYPE: &str = "application/vnd.myomnidocs.macros+json";
const VBA_REL: &str = "http://schemas.microsoft.com/office/2006/relationships/vbaProject";

fn b64() -> base64::engine::GeneralPurpose {
    base64::engine::general_purpose::STANDARD
}

fn data_of(args: &Value) -> Result<Vec<u8>, String> {
    let text = args.get("data").and_then(Value::as_str).ok_or("pkg: no data")?;
    b64().decode(text.as_bytes()).map_err(|e| format!("pkg: bad data: {e}"))
}

/// Every entry of a ZIP: (name, bytes), in order.
fn entries(bytes: &[u8]) -> Result<Vec<(String, Vec<u8>)>, String> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|e| format!("not a package: {e}"))?;
    let mut out = Vec::with_capacity(zip.len());
    for i in 0..zip.len() {
        let mut file = zip.by_index(i).map_err(|e| e.to_string())?;
        if file.is_dir() {
            continue;
        }
        let mut data = Vec::with_capacity(file.size() as usize);
        file.read_to_end(&mut data).map_err(|e| e.to_string())?;
        out.push((file.name().to_string(), data));
    }
    Ok(out)
}

fn write_zip(files: &[(String, Vec<u8>)]) -> Result<Vec<u8>, String> {
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (name, data) in files {
        // The mimetype of an .odocx stays first and stored, so the file identifies itself.
        let method = if name == "mimetype" { zip::CompressionMethod::Stored } else { zip::CompressionMethod::Deflated };
        let options = zip::write::SimpleFileOptions::default().compression_method(method);
        zip.start_file(name.as_str(), options).map_err(|e| e.to_string())?;
        zip.write_all(data).map_err(|e| e.to_string())?;
    }
    Ok(zip.finish().map_err(|e| e.to_string())?.into_inner())
}

/// The folder of the main part of an Office package (word, xl, ppt), if it is one.
fn main_dir(files: &[(String, Vec<u8>)]) -> Option<&'static str> {
    ["word/document.xml", "xl/workbook.xml", "ppt/presentation.xml"]
        .iter()
        .find(|name| files.iter().any(|(n, _)| n == *name))
        .map(|name| &name[..name.find('/').unwrap_or(0)])
}

pub fn extras(args: &Value) -> Result<Value, String> {
    let files = entries(&data_of(args)?)?;
    let macros = files
        .iter()
        .find(|(name, _)| name == MACRO_PART)
        .and_then(|(_, data)| serde_json::from_slice::<Value>(data).ok())
        .and_then(|v| v.get("macros").cloned().or(Some(v)))
        .filter(Value::is_array);
    let vba = main_dir(&files).and_then(|dir| {
        let wanted = [format!("{dir}/vbaProject.bin"), format!("{dir}/vbaData.xml"), format!("{dir}/_rels/vbaProject.bin.rels")];
        let found: Map<String, Value> = files.iter().filter(|(name, _)| wanted.contains(name)).map(|(name, data)| (name.clone(), Value::String(b64().encode(data)))).collect();
        found.contains_key(&wanted[0]).then(|| json!({ "dir": dir, "files": found }))
    });
    Ok(json!({ "macros": macros, "vba": vba }))
}

fn set_text(files: &mut Vec<(String, Vec<u8>)>, name: &str, text: String) {
    match files.iter_mut().find(|(n, _)| n == name) {
        Some(entry) => entry.1 = text.into_bytes(),
        None => files.push((name.to_string(), text.into_bytes())),
    }
}

fn text_of(files: &[(String, Vec<u8>)], name: &str) -> Option<String> {
    files.iter().find(|(n, _)| n == name).map(|(_, data)| String::from_utf8_lossy(data).into_owned())
}

/// Adds `<Override PartName=… ContentType=…/>` (or replaces the one there).
fn override_type(types: &str, part: &str, content_type: &str) -> String {
    let element = format!("<Override PartName=\"{part}\" ContentType=\"{content_type}\"/>");
    let needle = format!("PartName=\"{part}\"");
    if let Some(at) = types.find(&needle) {
        let start = types[..at].rfind('<').unwrap_or(at);
        let end = types[at..].find("/>").map(|e| at + e + 2).unwrap_or(types.len());
        return format!("{}{}{}", &types[..start], element, &types[end..]);
    }
    match types.rfind("</Types>") {
        Some(at) => format!("{}{}{}", &types[..at], element, &types[at..]),
        None => types.to_string(),
    }
}

fn remove_override(types: &str, part: &str) -> String {
    let needle = format!("PartName=\"{part}\"");
    match types.find(&needle) {
        Some(at) => {
            let start = types[..at].rfind('<').unwrap_or(at);
            let end = types[at..].find("/>").map(|e| at + e + 2).unwrap_or(types.len());
            format!("{}{}", &types[..start], &types[end..])
        }
        None => types.to_string(),
    }
}

/// The main part's content type, macro-enabled or not.
fn main_type(dir: &str, enabled: bool) -> (&'static str, &'static str) {
    match (dir, enabled) {
        ("word", true) => ("/word/document.xml", "application/vnd.ms-word.document.macroEnabled.main+xml"),
        ("word", false) => ("/word/document.xml", "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"),
        ("xl", true) => ("/xl/workbook.xml", "application/vnd.ms-excel.sheet.macroEnabled.main+xml"),
        ("xl", false) => ("/xl/workbook.xml", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"),
        (_, true) => ("/ppt/presentation.xml", "application/vnd.ms-powerpoint.presentation.macroEnabled.main+xml"),
        (_, false) => ("/ppt/presentation.xml", "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"),
    }
}

fn main_rels(dir: &str) -> String {
    match dir {
        "word" => "word/_rels/document.xml.rels".into(),
        "xl" => "xl/_rels/workbook.xml.rels".into(),
        _ => "ppt/_rels/presentation.xml.rels".into(),
    }
}

pub fn embed(args: &Value) -> Result<Value, String> {
    let mut files = entries(&data_of(args)?)?;
    let macros = args.get("macros").filter(|m| m.as_array().is_some_and(|a| !a.is_empty()));
    let enabled = args.get("macroEnabled").and_then(Value::as_bool).unwrap_or(false);
    let vba = args.get("vba").filter(|v| v.is_object()).filter(|_| enabled);
    let office = files.iter().any(|(n, _)| n == "[Content_Types].xml");
    files.retain(|(name, _)| name != MACRO_PART);
    let mut types = text_of(&files, "[Content_Types].xml").unwrap_or_default();
    if office {
        types = remove_override(&types, &format!("/{MACRO_PART}"));
    }
    if let Some(macros) = macros {
        let text = serde_json::to_string_pretty(&json!({ "app": "MyOmniDocs", "format": 1, "macros": macros })).map_err(|e| e.to_string())?;
        files.push((MACRO_PART.to_string(), text.into_bytes()));
        if office {
            types = override_type(&types, &format!("/{MACRO_PART}"), MACRO_TYPE);
        }
    }
    if let (true, Some(dir)) = (office, main_dir(&files)) {
        let (part, content_type) = main_type(dir, enabled);
        types = override_type(&types, part, content_type);
        if let Some(vba) = vba {
            let from_dir = vba.get("dir").and_then(Value::as_str).unwrap_or(dir);
            if from_dir == dir {
                for (name, data) in vba.get("files").and_then(Value::as_object).into_iter().flatten() {
                    let bytes = b64().decode(data.as_str().unwrap_or("").as_bytes()).map_err(|e| format!("pkg: bad VBA part: {e}"))?;
                    files.retain(|(n, _)| n != name);
                    files.push((name.clone(), bytes));
                }
                types = override_type(&types, &format!("/{dir}/vbaProject.bin"), "application/vnd.ms-office.vbaProject");
                if files.iter().any(|(n, _)| *n == format!("{dir}/vbaData.xml")) {
                    types = override_type(&types, &format!("/{dir}/vbaData.xml"), "application/vnd.ms-word.vbaData+xml");
                }
                let rels_name = main_rels(dir);
                if let Some(rels) = text_of(&files, &rels_name) {
                    if !rels.contains(VBA_REL) {
                        let element = format!("<Relationship Id=\"rIdMyOmniVba\" Type=\"{VBA_REL}\" Target=\"vbaProject.bin\"/>");
                        let updated = match rels.rfind("</Relationships>") {
                            Some(at) => format!("{}{}{}", &rels[..at], element, &rels[at..]),
                            None => rels,
                        };
                        set_text(&mut files, &rels_name, updated);
                    }
                }
            }
        }
    }
    if office {
        set_text(&mut files, "[Content_Types].xml", types);
        // [Content_Types].xml first, as Office writes it.
        if let Some(at) = files.iter().position(|(n, _)| n == "[Content_Types].xml") {
            let entry = files.remove(at);
            files.insert(0, entry);
        }
    }
    Ok(Value::String(b64().encode(write_zip(&files)?)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn office_zip(main: &str) -> Vec<u8> {
        let dir = &main[..main.find('/').unwrap()];
        let rels = format!("{dir}/_rels/{}.rels", &main[main.find('/').unwrap() + 1..]);
        write_zip(&[
            ("[Content_Types].xml".into(), format!("<?xml version=\"1.0\"?><Types xmlns=\"x\"><Override PartName=\"/{main}\" ContentType=\"plain.main+xml\"/></Types>").into_bytes()),
            (main.to_string(), b"<doc/>".to_vec()),
            (rels, b"<Relationships xmlns=\"r\"></Relationships>".to_vec()),
        ])
        .unwrap()
    }

    #[test]
    fn macros_go_in_and_come_back() {
        let data = b64().encode(office_zip("xl/workbook.xml"));
        let macros = json!([{ "name": "Hello", "code": "app.msgBox('hi')" }]);
        let out = embed(&json!({ "data": data, "macros": macros })).unwrap();
        let back = extras(&json!({ "data": out })).unwrap();
        assert_eq!(back["macros"], macros);
        let files = entries(&b64().decode(out.as_str().unwrap()).unwrap()).unwrap();
        let types = text_of(&files, "[Content_Types].xml").unwrap();
        assert!(types.contains(MACRO_TYPE) && types.contains("spreadsheetml.sheet.main+xml"), "{types}");
        assert_eq!(files[0].0, "[Content_Types].xml");
    }

    #[test]
    fn a_vba_project_is_kept_for_macro_enabled_files_only() {
        let mut files = entries(&office_zip("word/document.xml")).unwrap();
        files.push(("word/vbaProject.bin".into(), vec![0xd0, 0xcf, 0x11, 0xe0]));
        let original = b64().encode(write_zip(&files).unwrap());
        let found = extras(&json!({ "data": original })).unwrap();
        assert_eq!(found["vba"]["dir"], "word");
        // Written again as .docx by the core (no VBA), then made .docm: the project is back, with its relationship and types.
        let plain = b64().encode(office_zip("word/document.xml"));
        let docm = embed(&json!({ "data": plain, "vba": found["vba"], "macroEnabled": true })).unwrap();
        let files = entries(&b64().decode(docm.as_str().unwrap()).unwrap()).unwrap();
        assert!(files.iter().any(|(n, d)| n == "word/vbaProject.bin" && d.len() == 4));
        assert!(text_of(&files, "word/_rels/document.xml.rels").unwrap().contains(VBA_REL));
        let types = text_of(&files, "[Content_Types].xml").unwrap();
        assert!(types.contains("macroEnabled.main+xml") && types.contains("vbaProject"), "{types}");
        // As .docx the project is left out.
        let docx = embed(&json!({ "data": plain, "vba": found["vba"], "macroEnabled": false })).unwrap();
        let files = entries(&b64().decode(docx.as_str().unwrap()).unwrap()).unwrap();
        assert!(!files.iter().any(|(n, _)| n.ends_with("vbaProject.bin")));
    }

    #[test]
    fn an_odocx_keeps_its_mimetype_first() {
        let odocx = write_zip(&[("mimetype".into(), b"application/x-myomnidocs".to_vec()), ("document.json".into(), b"{}".to_vec())]).unwrap();
        let out = embed(&json!({ "data": b64().encode(odocx), "macros": [{ "name": "A", "code": "1" }] })).unwrap();
        let files = entries(&b64().decode(out.as_str().unwrap()).unwrap()).unwrap();
        assert_eq!(files[0].0, "mimetype");
        assert!(files.iter().any(|(n, _)| n == MACRO_PART));
        assert_eq!(extras(&json!({ "data": out })).unwrap()["vba"], Value::Null);
    }
}
