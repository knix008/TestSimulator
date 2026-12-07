//! One JSON entry point for both front ends: the desktop app's Tauri command and the web
//! build's WebAssembly module call `call(method, args)` with the same requests, so the
//! page code does not care which one it talks to. File contents travel as base64.

use crate::model::{self, Document};
use base64::Engine as _;
use serde_json::{json, Value};

/// The core's version (the About window shows it).
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

fn b64() -> base64::engine::GeneralPurpose {
    base64::engine::general_purpose::STANDARD
}

fn arg_str<'a>(args: &'a Value, name: &str) -> Result<&'a str, String> {
    args.get(name).and_then(Value::as_str).ok_or_else(|| format!("missing argument: {name}"))
}

fn arg_doc(args: &Value) -> Result<Document, String> {
    let value = args.get("doc").cloned().ok_or("missing argument: doc")?;
    serde_json::from_value(value).map_err(|e| format!("bad document: {e}"))
}

fn arg_bytes(args: &Value) -> Result<Vec<u8>, String> {
    b64().decode(arg_str(args, "data")?).map_err(|e| format!("bad base64: {e}"))
}

fn to_value<T: serde::Serialize>(value: T) -> Result<Value, String> {
    serde_json::to_value(value).map_err(|e| e.to_string())
}

/// Runs one request. Methods:
/// - `detect {name, data}` → kind
/// - `import {name, data}` → document
/// - `export {doc, format}` → base64 bytes
/// - `fromHtml {html}` → document;  `toHtml {doc}` → markup
/// - `toEditor {doc}` → the editor's HTML parts;  `fromEditor {doc, parts}` → document (editor.rs)
/// - `stats {doc}` → counts
/// - `templates {lang}` → list;  `template {id, lang}` → document
/// - `formats` → list;  `new` → an empty document
/// - `citations {sources, style, fields, source?}` → citation texts, bibliography, a new tag
pub fn call(method: &str, args: &Value) -> Result<Value, String> {
    match method {
        "detect" => to_value(crate::detect(arg_str(args, "name")?, &arg_bytes(args)?)),
        "import" => to_value(crate::import(arg_str(args, "name")?, &arg_bytes(args)?)?),
        "export" => {
            let bytes = crate::export(&arg_doc(args)?, arg_str(args, "format")?)?;
            Ok(Value::String(b64().encode(bytes)))
        }
        "fromHtml" => to_value(crate::from_html(arg_str(args, "html")?)),
        "toHtml" => Ok(Value::String(crate::to_html(&arg_doc(args)?))),
        "toEditor" => to_value(crate::editor::to_editor(&arg_doc(args)?)),
        "fromEditor" => {
            let parts: crate::editor::EditorParts = serde_json::from_value(args.get("parts").cloned().unwrap_or(Value::Null)).map_err(|e| format!("bad editor parts: {e}"))?;
            to_value(crate::editor::from_editor(arg_doc(args)?, &parts))
        }
        "stats" => to_value(model::stats(&arg_doc(args)?)),
        "templates" => to_value(crate::templates::list(args.get("lang").and_then(Value::as_str).unwrap_or("ko"))),
        "template" => {
            let lang = args.get("lang").and_then(Value::as_str).unwrap_or("ko");
            let id = arg_str(args, "id")?;
            crate::templates::template(id, lang).map(to_value).unwrap_or_else(|| Err(format!("unknown template: {id}")))
        }
        "formats" => to_value(crate::formats()),
        "new" => {
            let mut doc = Document::new();
            doc.blocks.push(model::Block::para("p", ""));
            to_value(doc)
        }
        "version" => Ok(json!(VERSION)),
        // The editor's citations: {sources, style, fields (cite:… in document order)} → the text of
        // each field, the bibliography's entries and a tag for `source` (when given).
        "citations" => {
            let sources: Vec<model::Source> = serde_json::from_value(args.get("sources").cloned().unwrap_or(Value::Null)).unwrap_or_default();
            let style = args.get("style").and_then(Value::as_str).filter(|s| crate::citation::STYLES.contains(s)).unwrap_or("apa");
            let fields: Vec<String> = serde_json::from_value(args.get("fields").cloned().unwrap_or(Value::Null)).unwrap_or_default();
            let mut order: Vec<String> = Vec::new();
            for (tag, _) in fields.iter().filter_map(|f| crate::citation::cite_field(f)) {
                if !order.iter().any(|t| t == tag) {
                    order.push(tag.to_string());
                }
            }
            let texts: Vec<String> = fields.iter().map(|f| crate::citation::cite_field(f).map(|(tag, pages)| crate::citation::citation_text(&sources, style, &order, tag, pages)).unwrap_or_default()).collect();
            let tag = args.get("source").cloned().and_then(|v| serde_json::from_value::<model::Source>(v).ok()).map(|s| crate::citation::new_tag(&sources, &s));
            Ok(json!({ "texts": texts, "bibliography": crate::citation::bibliography(&sources, style, &order), "tag": tag }))
        }
        "texToMathml" => Ok(Value::String(crate::math::to_mathml(arg_str(args, "tex")?, args.get("display").and_then(Value::as_bool).unwrap_or(false)))),
        // The user's guide: Markdown → body markup (the same reader and writer as documents).
        "markdownToHtml" => {
            let doc = crate::import::markdown::read(arg_str(args, "text")?);
            Ok(Value::String(crate::export::html::write(&crate::export::number_captions(&doc), false)))
        }
        other => Err(format!("unknown method: {other}")),
    }
}

/// `call` with the request and the answer as JSON text: {"ok": value} or {"error": message}.
pub fn call_json(request: &str) -> String {
    let reply = match serde_json::from_str::<Value>(request) {
        Ok(req) => {
            let method = req.get("method").and_then(Value::as_str).unwrap_or("");
            let args = req.get("args").cloned().unwrap_or(Value::Null);
            match call(method, &args) {
                Ok(value) => json!({ "ok": value }),
                Err(error) => json!({ "error": error }),
            }
        }
        Err(e) => json!({ "error": format!("bad request: {e}") }),
    };
    reply.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn import_and_export_through_json() {
        let data = b64().encode("# Title\n\nHello **world**\n");
        let doc = call("import", &json!({ "name": "a.md", "data": data })).unwrap();
        assert_eq!(doc["blocks"][0]["style"], "h1");
        let out = call("export", &json!({ "doc": doc, "format": "txt" })).unwrap();
        let text = String::from_utf8(b64().decode(out.as_str().unwrap()).unwrap()).unwrap();
        assert!(text.contains("Hello world"));
        let reply = call_json(r#"{"method":"nope"}"#);
        assert!(reply.contains("error"));
    }
}
