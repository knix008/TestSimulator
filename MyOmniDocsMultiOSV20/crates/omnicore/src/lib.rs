//! One entry point for every core the app calls: the desktop host (core_call) and the web build
//! (docscore-wasm) send the same `{method, args}` requests here. The method's prefix picks the core:
//! `pdf.*` → pdfcore (except the PDF → document / spreadsheet / presentation conversions in `convert`), `slide.*` → slidecore, `sheet.*` → sheetcore,
//! `collab.*` → the co-editing text (crates/collab), `spell.*` → spelling (crates/spellcore), `pkg.*` → macros and VBA projects in packages (`package`), `vba.*` → reading, editing and running VBA projects (crates/vbahost), everything else → docscore.

use serde_json::{json, Value};

mod chartfile;
mod convert;
mod finished;
mod graphics;
mod lock;
mod lock_doc;
mod lock_parts;
mod lock_ppt;
mod lock_xls;
pub mod package;
mod repair;

/// Runs one request.
pub fn call(method: &str, args: &Value) -> Result<Value, String> {
    // The word processor's charts and diagrams are written by the presentation core.
    graphics::install();
    chartfile::install();
    // Conversions that need two cores.
    match method {
        "pdf.toXlsx" => return convert::to_xlsx(args),
        "pdf.toDoc" => return convert::to_doc(args),
        "pdf.toPptx" => return convert::to_pptx(args),
        "pkg.extras" => return package::extras(args),
        "pkg.embed" => return package::embed(args),
        "pkg.unlock" => return lock::unlock(args),
        "pkg.lock" => return lock::lock(args),
        // An old document with a password: opened here (the RC4 of the old formats lives in this crate), then read.
        "import" if args.get("password").and_then(serde_json::Value::as_str).is_some_and(|p| !p.is_empty()) && args.get("name").and_then(serde_json::Value::as_str).is_some_and(|n| n.to_lowercase().ends_with(".doc") || n.to_lowercase().ends_with(".dot")) => {
            let open = lock::unlock(args)?;
            let mut with = args.clone();
            with["data"] = open;
            with["password"] = serde_json::Value::from("");
            return docscore::api::call(method, &with);
        }
        "pkg.repair" => return repair::repair(args),
        "pkg.final" => return finished::call(args),
        _ => {}
    }
    match method.split_once('.').map(|(prefix, _)| prefix) {
        Some("pdf") => pdfcore::api::call(method, args),
        Some("slide") => slidecore::api::call(method, args),
        Some("sheet") => sheetcore::api::call(method, args),
        Some("collab") => collab::api::call(method, args),
        Some("spell") => spellcore::api::call(method, args),
        Some("vba") => vbahost::api::call(method, args),
        _ => docscore::api::call(method, args),
    }
}

/// Runs one request given as JSON text; the reply is `{"ok": value}` or `{"error": "message"}`.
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
    fn routes_by_prefix() {
        assert!(call_json(r#"{"method":"formats","args":{}}"#).starts_with("{\"ok\""));
        let reply = call_json(r#"{"method":"pdf.close","args":{"id":999999}}"#);
        assert!(reply.starts_with('{'), "{reply}");
        assert!(call_json("not json").contains("bad request"));
    }
}
