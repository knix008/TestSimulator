//! What MyOmniDocs adds to a ZIP package after a core has written it, and reads back before a core
//! reads it: the document's macros (MyOmniDocs's own JavaScript macros, as the part
//! `myomnidocs/macros.json`) and the VBA project of macro-enabled files, which the macro host
//! (crates/vbahost) runs and edits and which goes into .docm, .xlsm, .xlsb, .pptm and the binary .doc, .xls, .ppt.
//! A binary file keeps the JavaScript macros and the keys of macros in a stream of its own.
//!
//!   pkg.extras { data }                                        → { macros: [..] | null, vba: { dir, files } | null }
//!   pkg.embed  { data, macros?, vba?, macroEnabled? }          → data (base64)
//!
//! `vba.files` holds the parts by their names in a package, also for a project out of a binary file:
//! `xl/vbaProject.bin`, its signatures as long as nobody edits it, and `word/vbaData.xml`. The macro
//! part is declared in `[Content_Types].xml` (Office packages), so other programs accept the file and
//! simply ignore the part.

use base64::Engine;
use serde_json::{json, Map, Value};
use std::io::{Cursor, Read, Write};

pub const MACRO_PART: &str = "myomnidocs/macros.json";
const MACRO_TYPE: &str = "application/vnd.myomnidocs.macros+json";
const VBA_REL: &str = "http://schemas.microsoft.com/office/2006/relationships/vbaProject";
/// The parts beside a project: name, content type, relationship.
const BESIDE: [(&str, &str, &str); 4] = [
    ("vbaData.xml", "application/vnd.ms-word.vbaData+xml", "http://schemas.microsoft.com/office/2006/relationships/wordVbaData"),
    ("vbaProjectSignature.bin", "application/vnd.ms-office.vbaProjectSignature", "http://schemas.microsoft.com/office/2006/relationships/vbaProjectSignature"),
    ("vbaProjectSignatureAgile.bin", "application/vnd.ms-office.vbaProjectSignatureAgile", "http://schemas.microsoft.com/office/2014/relationships/vbaProjectSignatureAgile"),
    ("vbaProjectSignatureV3.bin", "application/vnd.ms-office.vbaProjectSignatureV3", "http://schemas.microsoft.com/office/2020/07/relationships/vbaProjectSignatureV3"),
];

fn b64() -> base64::engine::GeneralPurpose {
    base64::engine::general_purpose::STANDARD
}

fn data_of(args: &Value) -> Result<Vec<u8>, String> {
    let text = args.get("data").and_then(Value::as_str).ok_or("pkg: no data")?;
    b64().decode(text.as_bytes()).map_err(|e| format!("pkg: bad data: {e}"))
}

/// Every entry of a ZIP: (name, bytes), in order.
pub(crate) fn entries(bytes: &[u8]) -> Result<Vec<(String, Vec<u8>)>, String> {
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

pub(crate) fn write_zip(files: &[(String, Vec<u8>)]) -> Result<Vec<u8>, String> {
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
    ["word/document.xml", "xl/workbook.xml", "xl/workbook.bin", "ppt/presentation.xml"]
        .iter()
        .find(|name| files.iter().any(|(n, _)| n == *name))
        .map(|name| &name[..name.find('/').unwrap_or(0)])
}

pub fn extras(args: &Value) -> Result<Value, String> {
    let data = data_of(args)?;
    let project = vbahost::legacy::read(&data);
    if project.is_some() || vbahost::legacy::kind(&data).is_some() {
        let macros = vbahost::legacy::own_macros(&data).and_then(|d| macros_in(&d));
        let vba = project.map(|(dir, project)| json!({ "dir": dir, "files": { format!("{dir}/vbaProject.bin"): b64().encode(project) } }));
        return Ok(json!({ "macros": macros, "vba": vba }));
    }
    let files = entries(&data)?;
    let macros = files
        .iter()
        .find(|(name, _)| name == MACRO_PART)
        .and_then(|(_, data)| macros_in(data));
    let vba = main_dir(&files).and_then(|dir| {
        let wanted: Vec<String> = std::iter::once("vbaProject.bin").chain(BESIDE.iter().map(|b| b.0)).map(|n| format!("{dir}/{n}")).collect();
        let found: Map<String, Value> = files.iter().filter(|(name, _)| wanted.contains(name)).map(|(name, data)| (name.clone(), Value::String(b64().encode(data)))).collect();
        found.contains_key(&wanted[0]).then(|| json!({ "dir": dir, "files": found }))
    });
    Ok(json!({ "macros": macros, "vba": vba }))
}

/// The list of macros as this app keeps it.
fn macros_in(data: &[u8]) -> Option<Value> {
    let v = serde_json::from_slice::<Value>(data).ok()?;
    v.get("macros").cloned().or(Some(v)).filter(Value::is_array)
}

fn macros_text(macros: &Value) -> Result<Vec<u8>, String> {
    serde_json::to_vec_pretty(&json!({ "app": "MyOmniDocs", "format": 1, "macros": macros })).map_err(|e| e.to_string())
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

fn main_rels(dir: &str, binary: bool) -> String {
    match dir {
        "xl" if binary => "xl/_rels/workbook.bin.rels".into(),
        "word" => "word/_rels/document.xml.rels".into(),
        "xl" => "xl/_rels/workbook.xml.rels".into(),
        _ => "ppt/_rels/presentation.xml.rels".into(),
    }
}

pub fn embed(args: &Value) -> Result<Value, String> {
    let data = data_of(args)?;
    let macros = args.get("macros").filter(|m| m.as_array().is_some_and(|a| !a.is_empty()));
    if let Some(kind) = vbahost::legacy::kind(&data) {
        let vba = args.get("vba").filter(|v| v["dir"] == kind).and_then(|v| v["files"][format!("{kind}/vbaProject.bin")].as_str());
        let mut data = data;
        if let Some(vba) = vba {
            let project = b64().decode(vba).map_err(|e| format!("pkg: bad VBA part: {e}"))?;
            data = vbahost::legacy::write(&data, kind, &project)?;
        }
        if let Some(macros) = macros {
            data = vbahost::legacy::with_own_macros(&data, &macros_text(macros)?)?;
        }
        return Ok(Value::String(b64().encode(data)));
    }
    let mut files = entries(&data)?;
    let enabled = args.get("macroEnabled").and_then(Value::as_bool).unwrap_or(false);
    // (A binary workbook may always hold macros.)
    let binary = files.iter().any(|(n, _)| n == "xl/workbook.bin");
    let enabled = enabled || binary;
    let vba = args.get("vba").filter(|v| v.is_object()).filter(|_| enabled);
    let office = files.iter().any(|(n, _)| n == "[Content_Types].xml");
    files.retain(|(name, _)| name != MACRO_PART);
    let mut types = text_of(&files, "[Content_Types].xml").unwrap_or_default();
    if office {
        types = remove_override(&types, &format!("/{MACRO_PART}"));
    }
    if let Some(macros) = macros {
        files.push((MACRO_PART.to_string(), macros_text(macros)?));
        if office {
            types = override_type(&types, &format!("/{MACRO_PART}"), MACRO_TYPE);
        }
    }
    if let (true, Some(dir)) = (office, main_dir(&files)) {
        let (part, content_type) = if binary { ("/xl/workbook.bin", "application/vnd.ms-excel.sheet.binary.macroEnabled.main") } else { main_type(dir, enabled) };
        // A slide show or a template stays one.
        let content_type = match ["slideshow", "template"].into_iter().find(|k| dir == "ppt" && (types.contains(&format!("presentationml.{k}.main+xml")) || types.contains(&format!("{k}.macroEnabled.main+xml")))) {
            Some(kind) if enabled => format!("application/vnd.ms-powerpoint.{kind}.macroEnabled.main+xml"),
            Some(kind) => format!("application/vnd.openxmlformats-officedocument.presentationml.{kind}.main+xml"),
            None => content_type.to_string(),
        };
        types = override_type(&types, part, &content_type);
        if let Some(vba) = vba {
            let from_dir = vba.get("dir").and_then(Value::as_str).unwrap_or(dir);
            if from_dir == dir {
                for (name, data) in vba.get("files").and_then(Value::as_object).into_iter().flatten() {
                    let bytes = b64().decode(data.as_str().unwrap_or("").as_bytes()).map_err(|e| format!("pkg: bad VBA part: {e}"))?;
                    files.retain(|(n, _)| n != name);
                    files.push((name.clone(), bytes));
                }
                types = override_type(&types, &format!("/{dir}/vbaProject.bin"), "application/vnd.ms-office.vbaProject");
                let mut beside = String::new();
                for (name, content_type, relation) in BESIDE {
                    if files.iter().any(|(n, _)| *n == format!("{dir}/{name}")) {
                        types = override_type(&types, &format!("/{dir}/{name}"), content_type);
                        beside += &format!("<Relationship Id=\"rId{}\" Type=\"{relation}\" Target=\"{name}\"/>", beside.matches("<R").count() + 1);
                    }
                }
                if !beside.is_empty() {
                    set_text(&mut files, &format!("{dir}/_rels/vbaProject.bin.rels"), format!("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\r\n<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">{beside}</Relationships>"));
                }
                let rels_name = main_rels(dir, binary);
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

    #[test]
    fn slide_shows_and_templates_stay_what_they_are() {
        let pres = crate::call("slide.new", &json!({})).unwrap();
        for (format, plain, with) in [("ppsx", "presentationml.slideshow.main+xml", "slideshow.macroEnabled.main+xml"), ("potx", "presentationml.template.main+xml", "template.macroEnabled.main+xml"), ("pptx", "presentationml.presentation.main+xml", "presentation.macroEnabled.main+xml")] {
            let data = crate::call("slide.export", &json!({ "pres": pres, "format": format })).unwrap();
            for (enabled, kind) in [(false, plain), (true, with)] {
                let out = embed(&json!({ "data": data, "macros": [{ "id": "1", "name": "a", "code": "1" }], "macroEnabled": enabled })).unwrap();
                let files = entries(&b64().decode(out.as_str().unwrap()).unwrap()).unwrap();
                assert!(text_of(&files, "[Content_Types].xml").unwrap().contains(kind), "{format} {enabled}");
            }
        }
    }

    #[test]
    fn binary_files_keep_the_apps_own_macros() {
        let book = crate::call("sheet.new", &json!({ "lang": "en" })).unwrap()["id"].clone();
        let xls = crate::call("sheet.save", &json!({ "id": book, "format": "xls" })).unwrap();
        let doc = crate::call("export", &json!({ "doc": crate::call("new", &json!({})).unwrap(), "format": "doc" })).unwrap();
        let ppt = crate::call("slide.export", &json!({ "pres": crate::call("slide.new", &json!({})).unwrap(), "format": "ppt" })).unwrap();
        for (kind, data) in [("xls", xls), ("doc", doc), ("ppt", ppt)] {
            let macros = json!([{ "id": "1", "name": "나", "code": "app.alert(1)", "key": "Ctrl+Shift+Y" }]);
            let with = embed(&json!({ "data": data, "macros": macros })).unwrap();
            assert_eq!(extras(&json!({ "data": with })).unwrap()["macros"], macros, "{kind}");
            // Written again without them they are gone, and the file opens either way.
            assert!(extras(&json!({ "data": embed(&json!({ "data": data, "macros": [] })).unwrap() })).unwrap()["macros"].is_null());
            let (open, args) = match kind { "xls" => ("sheet.open", json!({ "name": "a.xls", "data": with })), "doc" => ("import", json!({ "name": "a.doc", "data": with })), _ => ("slide.import", json!({ "name": "a.ppt", "data": with })) };
            crate::call(open, &args).unwrap();
        }
    }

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
        files.push(("word/vbaData.xml".into(), b"<x/>".to_vec()));
        files.push(("word/vbaProjectSignature.bin".into(), vec![1]));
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
        assert!(types.contains("macroEnabled.main+xml") && types.contains("vbaProject") && types.contains("vbaProjectSignature"), "{types}");
        let beside = text_of(&files, "word/_rels/vbaProject.bin.rels").unwrap();
        assert!(beside.contains("rId1") && beside.contains("rId2") && beside.contains("wordVbaData") && beside.contains("vbaProjectSignature.bin"), "{beside}");
        // As .docx the project is left out.
        let docx = embed(&json!({ "data": plain, "vba": found["vba"], "macroEnabled": false })).unwrap();
        let files = entries(&b64().decode(docx.as_str().unwrap()).unwrap()).unwrap();
        assert!(!files.iter().any(|(n, _)| n.ends_with("vbaProject.bin")));
    }

    #[test]
    fn a_project_moves_between_a_package_and_a_binary_file() {
        let book = crate::call("sheet.new", &json!({ "lang": "en" })).unwrap();
        let save = |format: &str| crate::call("sheet.save", &json!({ "id": book["id"], "format": format })).unwrap();
        let xls = save("xls");
        let data = |v: &Value| v.as_str().map(String::from).or(v["data"].as_str().map(String::from)).unwrap();
        let made = crate::call("vba.create", &json!({ "host": "xl", "documents": ["ThisWorkbook", "Sheet1"] })).unwrap();
        let vba = json!({ "dir": "xl", "files": { "xl/vbaProject.bin": made["data"] } });
        let full = embed(&json!({ "data": data(&xls), "vba": vba, "macroEnabled": true })).unwrap();
        let back = extras(&json!({ "data": full })).unwrap();
        assert_eq!(back["vba"]["dir"], "xl");
        let xlsm = embed(&json!({ "data": data(&save("xlsx")), "vba": back["vba"], "macroEnabled": true })).unwrap();
        let again = extras(&json!({ "data": xlsm })).unwrap();
        let read = crate::call("vba.read", &json!({ "data": again["vba"]["files"]["xl/vbaProject.bin"] })).unwrap();
        assert_eq!(read["modules"].as_array().unwrap().len(), 2);
        assert!(crate::call("sheet.open", &json!({ "name": "a.xls", "data": full })).is_ok());
        // A binary workbook holds one without being asked, and the JavaScript macros too.
        let xlsb = embed(&json!({ "data": data(&save("xlsb")), "vba": back["vba"], "macros": [{ "name": "A", "code": "1" }] })).unwrap();
        let files = entries(&b64().decode(xlsb.as_str().unwrap()).unwrap()).unwrap();
        let rels = text_of(&files, "xl/_rels/workbook.bin.rels").unwrap();
        assert!(rels.contains(VBA_REL) && rels.contains("\"styles.bin\""), "{rels}");
        assert!(!text_of(&files, "[Content_Types].xml").unwrap().contains("workbook.xml"));
        let again = extras(&json!({ "data": xlsb })).unwrap();
        assert_eq!(again["vba"]["files"]["xl/vbaProject.bin"], back["vba"]["files"]["xl/vbaProject.bin"]);
        assert_eq!(again["macros"][0]["name"], "A");
        assert!(crate::call("sheet.open", &json!({ "name": "a.xlsb", "data": xlsb })).is_ok());
        assert_eq!(embed(&json!({ "data": data(&xls), "vba": null })).unwrap(), json!(data(&xls)));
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
