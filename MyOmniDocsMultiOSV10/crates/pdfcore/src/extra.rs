//! Methods and ops of the later tools: the tag tree by hand, portfolios, sound and video. Each part lives in its own module; this one routes to them.

use crate::obj::Model;
use serde_json::Value;

pub fn call(method: &str, args: &Value) -> Result<Value, String> {
    if let Some(r) = crate::tagedit::call(method, args) {
        return r;
    }
    if let Some(r) = crate::portfolio::call(method, args) {
        return r;
    }
    Err(format!("unknown method: {method}"))
}

pub fn op(m: &mut Model, kind: &str, v: &Value) -> Option<Result<(), String>> {
    crate::tagedit::op(m, kind, v).or_else(|| crate::portfolio::op(m, kind, v)).or_else(|| crate::media::op(m, kind, v))
}
