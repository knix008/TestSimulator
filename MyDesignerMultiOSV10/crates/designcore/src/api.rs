//! One JSON entry point for both front ends: the desktop app's Tauri command and the web
//! build's WebAssembly module call `call(method, args)` with the same requests, so the page
//! code does not care which one it talks to. File contents travel as base64.

use crate::{model, pdf, pptx, util};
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

fn arg_f64(args: &Value, name: &str, default: f64) -> f64 {
    args.get(name).and_then(Value::as_f64).unwrap_or(default)
}

fn arg_design(args: &Value) -> Result<Value, String> {
    let value = args.get("doc").cloned().ok_or("missing argument: doc")?;
    if !value.is_object() {
        return Err("bad design: not an object".into());
    }
    Ok(value)
}

fn decode(text: &str) -> Result<Vec<u8>, String> {
    // A data: URL or plain base64.
    let data = text.split_once("base64,").map_or(text, |(_, d)| d);
    b64().decode(data.trim()).map_err(|e| format!("bad base64: {e}"))
}

fn arg_bytes(args: &Value) -> Result<Vec<u8>, String> {
    decode(arg_str(args, "data")?)
}

fn to_value<T: serde::Serialize>(value: T) -> Result<Value, String> {
    serde_json::to_value(value).map_err(|e| e.to_string())
}

/// Markdown → HTML (the user's guide): tables, strikethrough, task lists, heading ids.
pub fn markdown_to_html(text: &str) -> String {
    use pulldown_cmark::{html, Options, Parser};
    let options = Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TASKLISTS;
    let mut out = String::new();
    html::push_html(&mut out, Parser::new_ext(text, options));
    out
}

/// A web page holding the design: every page as its SVG, one under the other, or as a slide
/// show (← → keys, a click) when `slides`.
pub fn web_page(title: &str, svgs: &[String], slides: bool) -> String {
    let pages: String = svgs.iter().enumerate().map(|(i, svg)| format!("<section class=\"page\" id=\"page-{}\">{svg}</section>\n", i + 1)).collect();
    let script = if slides {
        "<script>const p=[...document.querySelectorAll('.page')];let i=0;const show=()=>p.forEach((e,k)=>e.hidden=k!==i);show();\
addEventListener('keydown',e=>{if(['ArrowRight','PageDown',' '].includes(e.key))i=Math.min(p.length-1,i+1);else if(['ArrowLeft','PageUp'].includes(e.key))i=Math.max(0,i-1);else return;show();});\
addEventListener('click',e=>{i=e.clientX<innerWidth/3?Math.max(0,i-1):Math.min(p.length-1,i+1);show();});</script>"
    } else {
        ""
    };
    let style = if slides {
        "html,body{margin:0;height:100%;background:#111}.page{height:100vh;display:flex;align-items:center;justify-content:center}.page svg{max-width:100vw;max-height:100vh;width:auto;height:auto}"
    } else {
        "body{margin:0;padding:24px;background:#e9ebef;font-family:sans-serif}.page{max-width:1100px;margin:0 auto 24px;box-shadow:0 4px 18px rgba(0,0,0,.18)}.page svg{display:block;width:100%;height:auto}"
    };
    format!("<!doctype html>\n<html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>{}</title><meta name=\"generator\" content=\"MyDesigner\"><style>{style}</style></head><body>\n{pages}{script}</body></html>\n", util::html_escape(title))
}

/// Runs one request. Methods:
/// - `detect {name, data}` → kind;  `import {name, data}` → design
/// - `export {doc, format}` (mdsn, json) → base64 bytes
/// - `new {width, height, unit, preset, title}` → design;  `normalize {doc}` → design
/// - `presets` → sizes;  `templates {lang}` → list;  `template {id, lang}` → design
/// - `stats {doc}` → counts;  `formats` → list;  `version`
/// - `qr {text, ecc}` → {size, modules}
/// - `csv {text, sep?}` → rows
/// - `pdf {pages [{width, height, data (JPEG), links [{x,y,w,h,url}]}], title, author}` → base64
/// - `pptx {pages [{data (PNG/JPEG), notes}], width, height, title, author}` → base64
/// - `zip {files [{name, data}]}` → base64
/// - `html {title, svgs, slides}` → text
/// - `markdownToHtml {text}` → markup
pub fn call(method: &str, args: &Value) -> Result<Value, String> {
    match method {
        "detect" => to_value(crate::detect(arg_str(args, "name")?, &arg_bytes(args)?)),
        "import" => crate::import(arg_str(args, "name")?, &arg_bytes(args)?),
        "export" => {
            let bytes = crate::export(&arg_design(args)?, arg_str(args, "format")?)?;
            Ok(Value::String(b64().encode(bytes)))
        }
        "new" => {
            let preset = args.get("preset").and_then(Value::as_str).unwrap_or("custom");
            let p = model::preset(preset);
            let width = args.get("width").and_then(Value::as_f64).or(p.as_ref().map(|p| p.width)).unwrap_or(1080.0).clamp(1.0, 20000.0);
            let height = args.get("height").and_then(Value::as_f64).or(p.as_ref().map(|p| p.height)).unwrap_or(1080.0).clamp(1.0, 20000.0);
            let unit = args.get("unit").and_then(Value::as_str).or(p.as_ref().map(|p| p.unit)).unwrap_or("px");
            Ok(model::normalize(model::new_design(width, height, unit, preset, args.get("title").and_then(Value::as_str).unwrap_or(""))))
        }
        "normalize" => Ok(model::normalize(arg_design(args)?)),
        "presets" => to_value(model::presets()),
        "templates" => to_value(crate::templates::list(args.get("lang").and_then(Value::as_str).unwrap_or("ko"))),
        "template" => {
            let lang = args.get("lang").and_then(Value::as_str).unwrap_or("ko");
            let id = arg_str(args, "id")?;
            crate::templates::template(id, lang).ok_or_else(|| format!("unknown template: {id}"))
        }
        "stats" => to_value(model::stats(&arg_design(args)?)),
        "formats" => to_value(crate::formats()),
        "version" => Ok(json!(VERSION)),
        "qr" => {
            let ecc = crate::qr::Ecc::from_ordinal(arg_f64(args, "ecc", 1.0) as u32).unwrap_or(crate::qr::Ecc::Medium);
            let opts = crate::qr::Options { ecc, ..crate::qr::Options::default() };
            let code = crate::qr::encode_text(arg_str(args, "text")?, &opts).map_err(|e| e.to_string())?;
            Ok(json!({ "size": code.size, "modules": code.modules.iter().map(|&d| if d { '1' } else { '0' }).collect::<String>() }))
        }
        "csv" => {
            let sep = args.get("sep").and_then(Value::as_str).and_then(|s| s.chars().next()).unwrap_or(',');
            to_value(crate::import::csv_rows(arg_str(args, "text")?, sep))
        }
        "pdf" => {
            let pages = args.get("pages").and_then(Value::as_array).ok_or("missing argument: pages")?;
            let mut out = Vec::new();
            for p in pages {
                let links = p
                    .get("links")
                    .and_then(Value::as_array)
                    .map(|ls| {
                        ls.iter()
                            .filter_map(|l| Some((l.get("x")?.as_f64()?, l.get("y")?.as_f64()?, l.get("w")?.as_f64()?, l.get("h")?.as_f64()?, l.get("url")?.as_str()?.to_string())))
                            .collect()
                    })
                    .unwrap_or_default();
                out.push(pdf::PageOut { width: arg_f64(p, "width", 800.0), height: arg_f64(p, "height", 600.0), jpeg: decode(arg_str(p, "data")?)?, links });
            }
            let bytes = pdf::write(&out, args.get("title").and_then(Value::as_str).unwrap_or(""), args.get("author").and_then(Value::as_str).unwrap_or(""))?;
            Ok(Value::String(b64().encode(bytes)))
        }
        "pptx" => {
            let pages = args.get("pages").and_then(Value::as_array).ok_or("missing argument: pages")?;
            let slides = pages.iter().map(|p| Ok(pptx::SlideOut { image: decode(arg_str(p, "data")?)?, notes: p.get("notes").and_then(Value::as_str).unwrap_or("").to_string() })).collect::<Result<Vec<_>, String>>()?;
            if slides.is_empty() {
                return Err("nothing to write: no pages".into());
            }
            let bytes = pptx::write(&slides, arg_f64(args, "width", 1920.0), arg_f64(args, "height", 1080.0), args.get("title").and_then(Value::as_str).unwrap_or(""), args.get("author").and_then(Value::as_str).unwrap_or(""))?;
            Ok(Value::String(b64().encode(bytes)))
        }
        "zip" => {
            let files = args.get("files").and_then(Value::as_array).ok_or("missing argument: files")?;
            let mut zip = util::ZipOut::new();
            for f in files {
                let name = arg_str(f, "name")?;
                let data = match f.get("text").and_then(Value::as_str) {
                    Some(text) => text.as_bytes().to_vec(),
                    None => decode(arg_str(f, "data")?)?,
                };
                zip.add(name, &data, false)?;
            }
            Ok(Value::String(b64().encode(zip.finish()?)))
        }
        "html" => {
            let svgs: Vec<String> = args.get("svgs").and_then(Value::as_array).map(|a| a.iter().filter_map(|s| s.as_str().map(String::from)).collect()).unwrap_or_default();
            Ok(Value::String(web_page(args.get("title").and_then(Value::as_str).unwrap_or(""), &svgs, args.get("slides").and_then(Value::as_bool).unwrap_or(false))))
        }
        "markdownToHtml" => Ok(Value::String(markdown_to_html(arg_str(args, "text")?))),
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
    fn new_import_export_through_json() {
        let d = call("new", &json!({ "preset": "a4", "title": "Doc" })).unwrap();
        assert_eq!(d["unit"], "mm");
        assert_eq!(d["meta"]["title"], "Doc");
        let bytes = call("export", &json!({ "doc": d, "format": "mdsn" })).unwrap();
        let back = call("import", &json!({ "name": "a.mdsn", "data": bytes })).unwrap();
        assert_eq!(back["width"], d["width"]);
        assert!(call_json(r#"{"method":"nope"}"#).contains("error"));
        assert!(call_json("not json").contains("bad request"));
    }

    #[test]
    fn qr_csv_zip_html_markdown() {
        let q = call("qr", &json!({ "text": "hello", "ecc": 3 })).unwrap();
        assert_eq!(q["size"], 21);
        assert_eq!(q["modules"].as_str().unwrap().len(), 441);
        let rows = call("csv", &json!({ "text": "a;b\n1;2", "sep": ";" })).unwrap();
        assert_eq!(rows, json!([["a", "b"], ["1", "2"]]));
        let z = call("zip", &json!({ "files": [{ "name": "a.txt", "text": "hi" }, { "name": "b.bin", "data": "data:x;base64,AAE=" }] })).unwrap();
        let mut zip = util::ZipIn::open(&decode(z.as_str().unwrap()).unwrap()).unwrap();
        assert_eq!(zip.text("a.txt").unwrap(), "hi");
        assert_eq!(zip.bytes("b.bin").unwrap(), vec![0, 1]);
        let page = call("html", &json!({ "title": "A<B", "svgs": ["<svg/>", "<svg/>"], "slides": true })).unwrap();
        let page = page.as_str().unwrap();
        assert!(page.contains("A&lt;B") && page.contains("id=\"page-2\"") && page.contains("ArrowRight"));
        let html = markdown_to_html("# T\n\n| a | b |\n|---|---|\n| 1 | 2 |\n");
        assert!(html.contains("<h1>T</h1>") && html.contains("<table>"));
        assert_eq!(call("presets", &Value::Null).unwrap().as_array().unwrap().len(), model::presets().len());
    }
}
