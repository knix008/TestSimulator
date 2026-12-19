//! What the document and presentation hosts share: file dialogs, unit conversions, a run's questions.

use serde_json::{json, Value as Json};
use std::collections::HashMap;
use vba::run::value::Value;

/// A file dialog's settings and what was chosen in it.
#[derive(Default)]
pub struct Picker {
    pub picked: Vec<String>,
    pub set: HashMap<String, Value>,
}

impl Picker {
    pub fn clear(&mut self) {
        self.picked.clear();
        self.set.clear();
    }
    /// kind: 1 open, 2 save as, 3 file picker, 4 folder picker.
    pub fn question(&self, kind: i32) -> Json {
        let t = |k: &str| self.set.get(k).and_then(|v| v.to_text().ok()).map(|t| t.to_string());
        json!({
            "kind": match kind { 2 => "saveName", 4 => "folder", _ => "openName" },
            "title": t("title"), "name": t("initialfilename"),
            "many": self.set.get("allowmultiselect").is_some_and(|v| v.to_bool().unwrap_or(false)),
        })
    }
    /// What FileDialog.Show gives.
    pub fn answer(&mut self, answer: &Json) -> i64 {
        self.picked = match answer {
            Json::Array(a) => a.iter().filter_map(|x| x.as_str().map(String::from)).collect(),
            Json::String(s) => vec![s.clone()],
            _ => Vec::new(),
        };
        if self.picked.is_empty() { 0 } else { -1 }
    }
}

/// InchesToPoints and its like: points for one of the unit (or the other way round).
pub fn unit(name: &str) -> Option<f64> {
    let per = |n: &str| {
        Some(match n {
            "inches" => 72.0,
            "centimeters" => 72.0 / 2.54,
            "millimeters" => 72.0 / 25.4,
            "picas" | "lines" => 12.0,
            _ => return None,
        })
    };
    match (name.strip_suffix("topoints"), name.strip_prefix("pointsto")) {
        (Some(n), _) => per(n),
        (_, Some(n)) => per(n).map(|x| 1.0 / x),
        _ => None,
    }
}
