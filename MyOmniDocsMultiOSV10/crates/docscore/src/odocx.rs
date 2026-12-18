//! MyOmniDocs's own file format, .odocx: a ZIP package (like .docx and .pages) holding
//!   mimetype        "application/x-myomnidocs" — first and stored, so the file identifies itself
//!   manifest.json   {"app": "MyOmniDocs", "format": 1}
//!   document.json   the document model (model::Document), every picture replaced by its path
//!   media/…         the pictures as files (identical pictures are kept once)
//! Nothing is lost: what the editor holds is what comes back.

use crate::model::Document;
use crate::util::{self, ZipIn, ZipOut};
use serde_json::Value;
use std::collections::HashMap;

pub const MIME: &str = "application/x-myomnidocs";
pub const FORMAT: u64 = 1;

/// Is this a .odocx package?
pub fn is_odocx(zip: &mut ZipIn) -> bool {
    zip.text("mimetype").is_some_and(|m| m.trim() == MIME)
}

/// Every string field named `src` anywhere in the value (pictures in paragraphs, tables, notes,
/// headers and footers alike).
fn each_src(value: &mut Value, f: &mut dyn FnMut(&mut String)) {
    match value {
        Value::Object(map) => {
            for (key, v) in map.iter_mut() {
                match v {
                    Value::String(s) if key == "src" => f(s),
                    _ => each_src(v, f),
                }
            }
        }
        Value::Array(items) => {
            for v in items {
                each_src(v, f);
            }
        }
        _ => {}
    }
}

pub fn write(doc: &Document) -> util::Result<Vec<u8>> {
    let mut value = serde_json::to_value(doc).map_err(|e| e.to_string())?;
    let mut media: Vec<(String, Vec<u8>)> = Vec::new();
    let mut seen: HashMap<Vec<u8>, String> = HashMap::new();
    each_src(&mut value, &mut |src| {
        let Some((mime, bytes)) = util::parse_data_url(src) else { return };
        let path = seen
            .entry(bytes.clone())
            .or_insert_with(|| {
                let path = format!("media/image{}.{}", media.len() + 1, util::extension_of_mime(&mime));
                media.push((path.clone(), bytes));
                path
            })
            .clone();
        *src = path;
    });
    let mut zip = ZipOut::new();
    zip.add("mimetype", MIME.as_bytes(), true)?;
    zip.add_text("manifest.json", &serde_json::json!({ "app": "MyOmniDocs", "format": FORMAT }).to_string())?;
    zip.add_text("document.json", &serde_json::to_string(&value).map_err(|e| e.to_string())?)?;
    for (path, bytes) in &media {
        // Pictures are compressed already.
        zip.add(path, bytes, true)?;
    }
    zip.finish()
}

pub fn read(bytes: &[u8]) -> util::Result<Document> {
    let mut zip = ZipIn::open(bytes)?;
    if !is_odocx(&mut zip) {
        return Err("not a MyOmniDocs document (.odocx)".into());
    }
    if let Some(manifest) = zip.text("manifest.json") {
        let format = serde_json::from_str::<Value>(&manifest).ok().and_then(|m| m.get("format").and_then(Value::as_u64)).unwrap_or(FORMAT);
        if format > FORMAT {
            return Err(format!("this document was saved by a newer MyOmniDocs (format {format}); please update MyOmniDocs"));
        }
    }
    let text = zip.text("document.json").ok_or("the document is damaged: no document.json")?;
    let mut value: Value = serde_json::from_str(&text).map_err(|e| format!("the document is damaged: {e}"))?;
    each_src(&mut value, &mut |src| {
        if src.starts_with("media/") {
            if let Some(bytes) = zip.bytes(src) {
                *src = util::data_url(&bytes, src);
            }
        }
    });
    serde_json::from_value(value).map_err(|e| format!("the document is damaged: {e}"))
}
