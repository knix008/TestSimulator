//! One entry point for every core the app calls: the desktop host (core_call) and the web build
//! (docscore-wasm) send the same `{method, args}` requests here. The method's prefix picks the core:
//! `pdf.*` → pdfcore, `slide.*` → slidecore, `sheet.*` → sheetcore, everything else → docscore.

use serde_json::{json, Value};

/// Runs one request.
pub fn call(method: &str, args: &Value) -> Result<Value, String> {
    match method.split_once('.').map(|(prefix, _)| prefix) {
        Some("pdf") => pdfcore::api::call(method, args),
        Some("slide") => slidecore::api::call(method, args),
        Some("sheet") => sheetcore::api::call(method, args),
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
