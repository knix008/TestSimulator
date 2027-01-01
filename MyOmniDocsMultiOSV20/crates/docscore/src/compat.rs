//! The compatibility check: what other programs will not see of a document saved in a format. The
//! document is written without what this program keeps beside it in the file, read back, and the two
//! are compared; each difference is put under the part of the document it is in and the property it is.

use std::collections::BTreeMap;

use serde::Serialize;
use serde_json::Value;

use crate::model::Document;

/// One kind of loss: where (letters, paragraphs, tables, pictures, notes, page, styles, document), the
/// property, how many times, and the first block it is in (if in one).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Loss {
    pub area: String,
    pub what: String,
    pub count: usize,
    pub block: Option<usize>,
}

/// What a document loses in `format` (lost first by area, then by property).
pub fn check(doc: &Document, format: &str) -> crate::util::Result<Vec<Loss>> {
    let bytes = crate::export_words(doc, format)?;
    let back = crate::import(&format!("a.{format}"), &bytes)?;
    let (a, b) = (serde_json::to_value(doc).map_err(|e| e.to_string())?, serde_json::to_value(&back).map_err(|e| e.to_string())?);
    let mut paths = Vec::new();
    differences(&a, &b, &mut Vec::new(), &mut paths);
    let mut found: BTreeMap<(String, String), (usize, Option<usize>)> = BTreeMap::new();
    for path in paths {
        let Some((area, what, block)) = name(&path) else { continue };
        let e = found.entry((area, what)).or_insert((0, block));
        e.0 += 1;
    }
    let mut out: Vec<Loss> = found.into_iter().map(|((area, what), (count, block))| Loss { area, what, count, block }).collect();
    out.sort_by_key(|l| (AREAS.iter().position(|a| *a == l.area).unwrap_or(AREAS.len()), l.what.clone()));
    Ok(out)
}

const AREAS: [&str; 8] = ["letters", "paragraphs", "tables", "pictures", "notes", "page", "styles", "document"];

#[derive(Debug, Clone)]
enum Step {
    Key(String),
    At(usize),
}

fn differences(a: &Value, b: &Value, at: &mut Vec<Step>, out: &mut Vec<Vec<Step>>) {
    match (a, b) {
        // (A group the copy drops altogether: each of its properties is lost.)
        (Value::Object(x), other) => {
            for (k, v) in x {
                at.push(Step::Key(k.clone()));
                differences(v, other.get(k).unwrap_or(&Value::Null), at, out);
                at.pop();
            }
        }
        (Value::Array(x), Value::Array(y)) if x.len() == y.len() => {
            for (i, (p, q)) in x.iter().zip(y).enumerate() {
                at.push(Step::At(i));
                differences(p, q, at, out);
                at.pop();
            }
        }
        // Runs merged or split: the properties the document's items use and none of the copy's do.
        (Value::Array(x), Value::Array(y)) => {
            let used = |list: &Vec<Value>| -> BTreeMap<String, Value> {
                let mut m = BTreeMap::new();
                for v in list.iter().filter_map(Value::as_object) {
                    for (k, w) in v.iter().filter(|(_, w)| !empty(w)) {
                        m.entry(k.clone()).or_insert_with(|| w.clone());
                    }
                }
                m
            };
            let theirs = used(y);
            for (k, v) in used(x) {
                if !theirs.contains_key(&k) && k != "text" {
                    at.push(Step::Key(k));
                    differences(&v, &Value::Null, at, out);
                    at.pop();
                }
            }
            if x.len() > y.len() && x.iter().all(|v| !v.is_object()) {
                out.push(at.clone());
            }
        }
        // Only what the document says and the copy does not (or says otherwise); what the reader adds is no loss.
        _ if a == b || empty(a) => {}
        _ => out.push(at.clone()),
    }
}

fn empty(v: &Value) -> bool {
    match v {
        Value::Null | Value::Bool(false) => true,
        Value::String(s) => s.is_empty(),
        Value::Array(a) => a.is_empty(),
        Value::Object(o) => o.is_empty(),
        Value::Number(n) => n.as_f64() == Some(0.0),
        Value::Bool(true) => false,
    }
}

/// Bookkeeping that differs in every copy and is no loss: ids, dates of the same moment, the fonts' list.
const NOISE: [&str; 6] = ["id", "comment", "date", "modified", "created", "revision"];

fn name(path: &[Step]) -> Option<(String, String, Option<usize>)> {
    let keys: Vec<&str> = path.iter().filter_map(|s| if let Step::Key(k) = s { Some(k.as_str()) } else { None }).collect();
    let last = *keys.last()?;
    if NOISE.contains(&last) || keys.first() == Some(&"look") && keys.get(1) == Some(&"font") {
        return None;
    }
    let block = match (path.first(), path.get(1)) {
        (Some(Step::Key(k)), Some(Step::At(i))) if k == "blocks" => Some(*i),
        _ => None,
    };
    let has = |k: &str| keys.contains(&k);
    let area = if has("notes") || has("footnotes") || has("endnotes") {
        "notes"
    } else if has("cells") || has("rows") || has("table") {
        "tables"
    } else if has("image") || has("shape") || has("chart") || has("equation") || has("place") {
        "pictures"
    } else if has("inlines") {
        "letters"
    } else if block.is_some() && !has("page") {
        "paragraphs"
    } else if has("page") || has("sections") || has("header") || has("footer") {
        "page"
    } else if has("styles") || has("lists") {
        "styles"
    } else {
        "document"
    };
    // The property: the last name, but a mark's own fields say what they belong to (x.relief → relief, ins.author → ins).
    let what = match keys.as_slice() {
        [.., parent, "author" | "name" | "value" | "kind" | "color" | "size" | "style"] if !matches!(*parent, "x" | "inlines" | "blocks" | "look") => format!("{parent}.{last}"),
        _ => last.to_string(),
    };
    Some((area.into(), what, block))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_plain_document_loses_nothing_and_a_relief_is_named() {
        let mut doc: Document = serde_json::from_value(serde_json::json!({ "blocks": [{ "type": "paragraph", "inlines": [{ "type": "text", "text": "a" }] }] })).unwrap();
        assert!(check(&doc, "docx").unwrap().is_empty(), "{:?}", check(&doc, "docx"));
        doc = serde_json::from_value(serde_json::json!({ "blocks": [{ "type": "paragraph", "inlines": [{ "type": "text", "text": "a", "x": { "columnKind": "parallel" } }] }], "page": { "x": { "columnKind": "parallel", "columnRuleColor": "#ff0000" } } })).unwrap();
        let lost = check(&doc, "rtf").unwrap();
        assert!(lost.iter().any(|l| l.area == "page" && l.what == "columnRuleColor"), "{lost:?}");
    }
}
