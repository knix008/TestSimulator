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
/// - `import {name, data, password}`: an encrypted file opens with its password
/// - mail merge: `mergeData {name, data, sheet?}` → fields, records, sheets; `merge {doc}` → the merged
///   document; `mergeEach {doc}` → {docs, names}; `mergeLayouts` → envelope and label sizes;
///   `envelope {id, returnAddress, lines, mailMerge}`, `labels {id, lines, mailMerge}` → documents
/// - `compare` / `combine {original, revised, author, date}` → a document with tracked changes
/// - `protect {protection, mode, password}` → protection; `checkProtection {protection, password}` → bool
/// - master documents: `subPart {doc, taken, page?, last}`, `masterLinks {doc}` (master.rs)
/// - `readability {doc}`, `accessibility {doc}`, `inspect {doc}`, `clean {doc, parts}`
/// - `equationLinear {linear}` → {tex}, `{tex}` → {linear} (UnicodeMath);
/// - `equationScript {script}` → {tex}, `{tex}` → {script};  `pictureShown {name, url}` → {url, kept} or null
/// - `embedFile {name, data}` → the picture of a file put in a document (model.rs Image);
///   `embeddedFile {image}` → {name, data} of the file in it, or null
/// - `qrCode {text, level}`, `barcode {text, kind}` → SVG
/// - `fieldEval {doc, items, env}` → {results}: fields kept whole worked out again (fieldcode.rs)
pub fn call(method: &str, args: &Value) -> Result<Value, String> {
    match method {
        "detect" => to_value(crate::detect(arg_str(args, "name")?, &arg_bytes(args)?)),
        "import" => to_value(crate::import_with_password(arg_str(args, "name")?, &arg_bytes(args)?, args.get("password").and_then(Value::as_str).unwrap_or(""))?),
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
        // A linked document ready to stand in a master document: {doc, taken, page?, last} → the
        // editor's HTML parts of its text and notes, its sources, and what it links itself.
        "subPart" => {
            let sub = arg_doc(args)?;
            let taken: crate::master::Taken = serde_json::from_value(args.get("taken").cloned().unwrap_or(Value::Null)).unwrap_or_default();
            let page: Option<model::PageSetup> = args.get("page").filter(|p| !p.is_null()).cloned().and_then(|p| serde_json::from_value(p).ok());
            let ready = crate::master::part(sub, &taken, page.as_ref(), args.get("last").and_then(Value::as_bool).unwrap_or(false));
            let parts = crate::editor::to_editor(&ready);
            Ok(json!({ "body": parts.body, "notes": parts.notes, "sources": ready.sources, "title": ready.meta.title, "blocks": ready.blocks.len() }))
        }
        "masterLinks" => to_value(crate::master::links(&arg_doc(args)?)),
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
        // The Markdown editor's preview: { html, heads, count }.
        "markdownView" => Ok(crate::mdview::render(arg_str(args, "text")?, args.get("plain").and_then(Value::as_bool).unwrap_or(false), args.get("lang").and_then(Value::as_str) != Some("en"))),
        // The user's guide: Markdown → body markup (the same reader and writer as documents).
        "markdownToHtml" => {
            let doc = crate::import::markdown::read(arg_str(args, "text")?);
            Ok(Value::String(crate::export::html::write(&crate::export::number_captions(&doc), false)))
        }
        "mergeData" => to_value(crate::merge::read_data(arg_str(args, "name")?, &arg_bytes(args)?, args.get("sheet").and_then(Value::as_str).filter(|s| !s.is_empty()))?),
        "merge" => to_value(crate::merge::merge(&arg_doc(args)?)?),
        "mergeEach" => {
            let doc = arg_doc(args)?;
            Ok(json!({ "docs": crate::merge::merge_each(&doc)?, "names": crate::merge::record_names(&doc) }))
        }
        "mergeValues" => {
            // The preview of the record at `position` among the records that take part:
            // { active: [record indices], record, values: { field code: text } }.
            let mm: model::MailMerge = serde_json::from_value(args.get("mailMerge").cloned().unwrap_or(Value::Null)).unwrap_or_default();
            let active = crate::merge::active_records(&mm);
            let position = (args.get("position").and_then(Value::as_u64).unwrap_or(0) as usize).min(active.len().saturating_sub(1));
            let record = active.get(position).copied();
            let fields: Vec<String> = serde_json::from_value(args.get("fields").cloned().unwrap_or(Value::Null)).unwrap_or_default();
            let values: serde_json::Map<String, Value> = fields
                .into_iter()
                .map(|f| {
                    let text = record.map(|r| crate::merge::preview(&mm, r, &f)).unwrap_or_default();
                    (f, Value::String(text))
                })
                .collect();
            Ok(json!({ "active": active, "position": position, "record": record, "values": values }))
        }
        "fieldEval" => {
            // Kept fields worked out again (fieldcode.rs): { doc, items, env } → { results }.
            let doc = arg_doc(args).unwrap_or_default();
            let items: Vec<crate::fieldcode::Item> = serde_json::from_value(args.get("items").cloned().unwrap_or(Value::Null)).unwrap_or_default();
            let env: crate::fieldcode::Env = serde_json::from_value(args.get("env").cloned().unwrap_or(Value::Null)).unwrap_or_default();
            Ok(json!({ "results": crate::fieldcode::evaluate(&doc, &items, &env) }))
        }
        "mergeLayouts" => {
            let envelopes: Vec<Value> = crate::merge::ENVELOPES.iter().map(|(id, w, h)| json!({ "id": id, "width": w, "height": h })).collect();
            let labels: Vec<Value> = crate::merge::LABEL_SHEETS.iter().map(|s| json!({ "id": s.id, "paper": [s.paper.0, s.paper.1], "columns": s.columns, "rows": s.rows, "label": [s.label.0, s.label.1] })).collect();
            Ok(json!({ "envelopes": envelopes, "labels": labels }))
        }
        "envelope" | "labels" => {
            let lines: Vec<Vec<String>> = serde_json::from_value(args.get("lines").cloned().unwrap_or(Value::Null)).unwrap_or_default();
            let mm: model::MailMerge = serde_json::from_value(args.get("mailMerge").cloned().unwrap_or(Value::Null)).unwrap_or_default();
            let id = arg_str(args, "id")?;
            to_value(if method == "envelope" { crate::merge::envelope(id, args.get("returnAddress").and_then(Value::as_str).unwrap_or(""), &lines, mm) } else { crate::merge::labels(id, &lines, mm) })
        }
        "compare" | "combine" => {
            let doc = |name: &str| -> Result<Document, String> { serde_json::from_value(args.get(name).cloned().ok_or(format!("missing argument: {name}"))?).map_err(|e| format!("bad document: {e}")) };
            let (original, revised) = (doc("original")?, doc("revised")?);
            let author = args.get("author").and_then(Value::as_str).unwrap_or("");
            let date = args.get("date").and_then(Value::as_str).unwrap_or("");
            to_value(if method == "compare" { crate::compare::compare(&original, &revised, author, date) } else { crate::compare::combine(&original, &revised, author, date) })
        }
        "protect" => {
            let current: model::Protection = serde_json::from_value(args.get("protection").cloned().unwrap_or(Value::Null)).unwrap_or_default();
            to_value(crate::crypt::protect(&current, args.get("mode").and_then(Value::as_str).unwrap_or(""), args.get("password").and_then(Value::as_str).unwrap_or(""))?)
        }
        "checkProtection" => {
            let current: model::Protection = serde_json::from_value(args.get("protection").cloned().unwrap_or(Value::Null)).unwrap_or_default();
            Ok(json!(crate::crypt::check_protection(&current, args.get("password").and_then(Value::as_str).unwrap_or(""))))
        }
        "readability" => to_value(crate::inspect::readability(&arg_doc(args)?)),
        "accessibility" => to_value(crate::inspect::accessibility(&arg_doc(args)?)),
        "inspect" => to_value(crate::inspect::inspect(&arg_doc(args)?)),
        "compatibility" => to_value(crate::compat::check(&arg_doc(args)?, args.get("format").and_then(Value::as_str).unwrap_or("doc"))?),
        "clean" => {
            let parts: Vec<String> = serde_json::from_value(args.get("parts").cloned().unwrap_or(Value::Null)).unwrap_or_default();
            to_value(crate::inspect::clean(arg_doc(args)?, &parts))
        }
        "qrCode" => {
            let level = args.get("level").and_then(Value::as_str).and_then(|l| l.chars().next()).unwrap_or('M');
            crate::codes::qr_svg(arg_str(args, "text")?, level).map(Value::String).ok_or_else(|| "TEXT_TOO_LONG".to_string())
        }
        // An equation's linear form (UnicodeMath) as TeX, and the other way round.
        "equationLinear" => match args.get("linear").and_then(Value::as_str) {
            Some(linear) => Ok(json!({ "tex": crate::unimath::to_tex(linear) })),
            None => Ok(json!({ "linear": crate::unimath::from_tex(arg_str(args, "tex")?) })),
        },
        // What an equation's script says in TeX, and the other way round.
        "equationScript" => match args.get("script").and_then(Value::as_str) {
            Some(script) => Ok(json!({ "tex": crate::hwpeq::to_tex(script) })),
            None => Ok(json!({ "script": crate::hwpeq::from_tex(arg_str(args, "tex")?) })),
        },
        // A picture file that the page cannot show as it is (TIFF, PCX, WMF, EMF, EPS …), made into one that it can.
        "pictureShown" => {
            let (_, bytes) = crate::util::parse_data_url(arg_str(args, "url")?).ok_or("bad picture")?;
            Ok(crate::picconv::shown(&bytes, arg_str(args, "name")?).map_or(Value::Null, |(made, name)| json!({ "url": crate::util::data_url(&made, &name), "kept": crate::util::packed_url(&bytes, arg_str(args, "name").unwrap_or("picture")) })))
        }
        "embedFile" => to_value(crate::embedded::picture(arg_str(args, "name")?, &arg_bytes(args)?).ok_or("the file cannot be embedded")?),
        "embeddedFile" => {
            let image: model::Image = serde_json::from_value(args.get("image").cloned().unwrap_or(Value::Null)).map_err(|e| e.to_string())?;
            let file = crate::embedded::of(&model::Image { graphic: None, ..image }).and_then(|e| e.file);
            Ok(file.map_or(Value::Null, |(name, data)| json!({ "name": name, "data": b64().encode(data) })))
        }
        "exportText" => {
            // Plain text in a chosen encoding, with or without a byte order mark and with chosen line ends.
            let text = String::from_utf8_lossy(&crate::export_words(&arg_doc(args)?, "txt")?).to_string();
            let s = |k: &str, d: &'static str| args.get(k).and_then(Value::as_str).unwrap_or(d).to_string();
            let (bytes, missing) = crate::textenc::encode(&text, &s("encoding", "utf-8"), args.get("bom").and_then(Value::as_bool).unwrap_or(false), &s("eol", "crlf"))?;
            Ok(json!({ "data": b64().encode(bytes), "missing": missing }))
        }
        "textEncodings" => Ok(json!(crate::textenc::ENCODINGS.iter().map(|(id, _)| *id).collect::<Vec<_>>())),
        "xps" => {
            let mut pages = Vec::new();
            for p in args.get("pages").and_then(Value::as_array).ok_or("no pages")? {
                let picture = b64().decode(p.get("data").and_then(Value::as_str).unwrap_or("")).map_err(|e| format!("bad base64: {e}"))?;
                let size = |k: &str| p.get(k).and_then(Value::as_f64).unwrap_or(0.0) as f32;
                pages.push(crate::xps::Page { picture, width: size("width"), height: size("height") });
            }
            Ok(Value::String(b64().encode(crate::xps::write(&pages, args.get("title").and_then(Value::as_str).unwrap_or(""))?)))
        }
        "themeOf" => {
            // The document's theme (the standard one when it names none).
            let doc = arg_doc(args)?;
            to_value(doc.look.x.theme.clone().unwrap_or_else(crate::theme::DocTheme::standard))
        }
        "themeRead" => to_value(crate::theme::DocTheme::from_package(&arg_bytes(args)?).ok_or("NOT_A_THEME")?),
        "themeFile" => {
            let theme: crate::theme::DocTheme = serde_json::from_value(args.get("theme").cloned().unwrap_or(Value::Null)).map_err(|e| e.to_string())?;
            Ok(Value::String(b64().encode(theme.thmx()?)))
        }
        "barcode" => crate::codes::barcode_svg(arg_str(args, "text")?, args.get("kind").and_then(Value::as_str).unwrap_or("code128")).map(Value::String).ok_or_else(|| "BAD_BARCODE_TEXT".to_string()),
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
