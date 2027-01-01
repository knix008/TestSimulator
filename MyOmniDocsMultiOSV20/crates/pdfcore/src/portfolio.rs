//! Portfolios: a document that is a folder of files (`/Collection` in the catalog): how the files are shown,
//! the columns (fields) of the list with each file's values, the order, the file shown first; and making a
//! new portfolio out of files.

use crate::attach::{names, set_names};
use crate::obj::{decode_text, name, text, Dict, Model, Obj};
use serde_json::{json, Value};

fn collection(m: &Model) -> Option<&Dict> {
    m.catalog()?.get("Collection").and_then(|o| m.rdict(o))
}

fn str_of(m: &Model, o: Option<&Obj>) -> String {
    o.and_then(|o| m.resolve(o).as_str_bytes()).map(decode_text).unwrap_or_default()
}

const KINDS: [(&str, &str); 8] = [("S", "text"), ("D", "date"), ("N", "number"), ("F", "name"), ("Desc", "description"), ("Size", "size"), ("ModDate", "modified"), ("CreationDate", "created")];

fn kind_name(k: &[u8]) -> &'static str {
    KINDS.iter().find(|x| x.0.as_bytes() == k).map_or("text", |x| x.1)
}

fn kind_code(k: &str) -> Option<&'static str> {
    KINDS.iter().find(|x| x.1 == k).map(|x| x.0)
}

/// `pdf.portfolio { id }`: `null` when the document is no portfolio, else `{ view, initial, sort: { fields,
/// ascending }, fields: [{ key, name, type, order, visible }], files: [{ index, name, size, description, values }] }`
/// (`index` is the file's place among the attachments).
pub fn read(m: &Model) -> Value {
    let Some(c) = collection(m) else { return Value::Null };
    let view = match c.name("View") {
        Some(b"T") => "tile",
        Some(b"H") => "hidden",
        _ => "details",
    };
    let mut fields = Vec::new();
    if let Some(schema) = c.get("Schema").and_then(|o| m.rdict(o)) {
        for (k, f) in &schema.0 {
            let Some(f) = m.rdict(f) else { continue };
            if f.is_type("Type", "CollectionSchema") || k == b"Type" {
                continue;
            }
            fields.push(json!({
                "key": String::from_utf8_lossy(k),
                "name": str_of(m, f.get("N")),
                "type": kind_name(f.name("Subtype").unwrap_or(b"S")),
                "order": m.rnum(f.get("O")).unwrap_or(fields.len() as f64),
                "visible": !matches!(f.get("V").map(|o| m.resolve(o)), Some(Obj::Bool(false))),
            }));
        }
    }
    fields.sort_by(|a, b| a["order"].as_f64().partial_cmp(&b["order"].as_f64()).unwrap_or(std::cmp::Ordering::Equal));
    let sort = c.get("Sort").and_then(|o| m.rdict(o)).map(|s| {
        let keys: Vec<String> = match s.get("S").map(|o| m.resolve(o)) {
            Some(Obj::Name(n)) => vec![String::from_utf8_lossy(n).into_owned()],
            Some(Obj::Array(a)) => a.iter().filter_map(|x| match x { Obj::Name(n) => Some(String::from_utf8_lossy(n).into_owned()), _ => None }).collect(),
            _ => vec![],
        };
        let asc = match s.get("A").map(|o| m.resolve(o)) {
            Some(Obj::Bool(b)) => *b,
            Some(Obj::Array(a)) => !matches!(a.first(), Some(Obj::Bool(false))),
            _ => true,
        };
        json!({ "fields": keys, "ascending": asc })
    });
    let list = crate::attach::read(m);
    let entries = names(m, "EmbeddedFiles");
    let initial = str_of(m, c.get("D"));
    let files: Vec<Value> = entries
        .iter()
        .enumerate()
        .map(|(i, (key, spec))| {
            let mut v = list.get(i).cloned().unwrap_or_else(|| json!({ "index": i }));
            v["key"] = json!(decode_text(key));
            let mut values = json!({});
            if let Some(ci) = m.rdict(spec).and_then(|d| d.get("CI")).and_then(|o| m.rdict(o)) {
                for (k, o) in &ci.0 {
                    let o = match m.resolve(o) {
                        Obj::Dict(d) => d.get("D").cloned().unwrap_or(Obj::Null),
                        o => o.clone(),
                    };
                    let val = match m.resolve(&o) {
                        Obj::Int(n) => json!(n),
                        Obj::Real(n) => json!(n),
                        Obj::Str(s) => {
                            let t = decode_text(s);
                            if t.starts_with("D:") { json!(crate::meta::pdf_date_to_iso(&t)) } else { json!(t) }
                        }
                        _ => continue,
                    };
                    values[String::from_utf8_lossy(k).as_ref()] = val;
                }
            }
            v["values"] = values;
            v["initial"] = json!(decode_text(key) == initial);
            v
        })
        .collect();
    json!({ "view": view, "initial": initial, "sort": sort, "fields": fields, "files": files })
}

fn key_ok(k: &str) -> bool {
    !k.is_empty() && k.len() < 64 && k.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// `setPortfolio { view?, initial?, fields?, sort?, values? }`: the document becomes a portfolio (or its settings
/// change). `fields: [{ key, name, type, visible? }]` in the order shown (`type` one of text, date, number, name,
/// description, size, modified, created); `sort: { fields, ascending }`; `values: [{ file, key, value }]` sets a
/// file's value in a column of its own (`file` is the attachment index); `initial` names the file shown first.
pub fn set(m: &mut Model, v: &Value) -> Result<(), String> {
    let mut c = collection(m).cloned().unwrap_or_else(|| Dict::new().with("Type", name("Collection")).with("View", name("D")));
    if let Some(view) = v.get("view").and_then(|x| x.as_str()) {
        c.set("View", name(match view {
            "tile" => "T",
            "hidden" => "H",
            "details" => "D",
            _ => return Err(format!("{view} is not a portfolio view")),
        }));
    }
    if let Some(list) = v.get("fields").and_then(|x| x.as_array()) {
        let mut schema = Dict::new().with("Type", name("CollectionSchema"));
        for (i, f) in list.iter().enumerate() {
            let key = f.get("key").and_then(|x| x.as_str()).unwrap_or("");
            if !key_ok(key) {
                return Err(format!("{key} is not a field key"));
            }
            let kind = kind_code(f.get("type").and_then(|x| x.as_str()).unwrap_or("text")).ok_or("unknown field type")?;
            let mut d = Dict::new().with("Type", name("CollectionField")).with("Subtype", name(kind)).with("N", text(f.get("name").and_then(|x| x.as_str()).unwrap_or(key))).with("O", i as i64);
            if f.get("visible").and_then(|x| x.as_bool()) == Some(false) {
                d.set("V", false);
            }
            schema.set(key, d);
        }
        c.set("Schema", schema);
    }
    if let Some(s) = v.get("sort") {
        if s.is_null() {
            c.remove("Sort");
        } else {
            let keys: Vec<Obj> = s.get("fields").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|x| x.as_str()).filter(|k| key_ok(k)).map(name).collect()).unwrap_or_default();
            let asc = s.get("ascending").and_then(|x| x.as_bool()).unwrap_or(true);
            if keys.is_empty() {
                c.remove("Sort");
            } else {
                c.set("Sort", Dict::new().with("Type", name("CollectionSort")).with("S", if keys.len() == 1 { keys[0].clone() } else { Obj::Array(keys) }).with("A", asc));
            }
        }
    }
    let entries = names(m, "EmbeddedFiles");
    if let Some(init) = v.get("initial") {
        match init.as_str().filter(|s| !s.is_empty()) {
            Some(nm) if entries.iter().any(|(k, _)| decode_text(k) == nm) => c.set("D", text(nm)),
            Some(nm) => return Err(format!("{nm} is not a file of the portfolio")),
            None => {
                c.remove("D");
            }
        }
    }
    for val in v.get("values").and_then(|x| x.as_array()).into_iter().flatten() {
        let i = val.get("file").and_then(|x| x.as_u64()).ok_or("values.file missing")? as usize;
        let key = val.get("key").and_then(|x| x.as_str()).filter(|k| key_ok(k)).ok_or("values.key missing")?;
        let spec = entries.get(i).and_then(|e| e.1.as_ref_id()).ok_or("no such file")?;
        let o = match val.get("value") {
            Some(Value::Number(n)) => n.as_i64().map(Obj::Int).unwrap_or_else(|| Obj::Real(n.as_f64().unwrap_or(0.0))),
            Some(Value::String(s)) if s.len() == 10 && s.as_bytes()[4] == b'-' => Obj::Str(crate::meta::iso_to_pdf_date(s).into_bytes()),
            Some(Value::String(s)) => text(s),
            _ => Obj::Null,
        };
        let mut ci = m.dict(spec).and_then(|d| d.get("CI")).and_then(|o| m.rdict(o)).cloned().unwrap_or_else(|| Dict::new().with("Type", name("CollectionItem")));
        if matches!(o, Obj::Null) {
            ci.remove(key);
        } else {
            ci.set(key, o);
        }
        if let Some(d) = m.dict_mut(spec) {
            d.set("CI", ci);
        }
    }
    let root = m.root;
    if let Some(cat) = m.dict_mut(root) {
        cat.set("Collection", c);
    }
    // A portfolio opens on its files.
    let root = m.root;
    if let Some(cat) = m.dict_mut(root) {
        cat.set("PageMode", name("UseAttachments"));
    }
    Ok(())
}

/// `removePortfolio {}`: the document is an ordinary one again (the files stay attached).
pub fn remove(m: &mut Model) {
    let root = m.root;
    if let Some(cat) = m.dict_mut(root) {
        cat.remove("Collection");
    }
}

/// `pdf.portfolioMake { files: [{ name, data }], cover?, view? }`: a new portfolio holding the files, with a page that
/// says what it is (`cover`, the words on it). Returns `{ data }`, the new file.
pub fn make(v: &Value) -> Result<Value, String> {
    let files = v.get("files").and_then(|x| x.as_array()).filter(|a| !a.is_empty()).ok_or("portfolioMake.files missing")?;
    let mut m = crate::edit::empty_model();
    let cover = v.get("cover").and_then(|x| x.as_str()).unwrap_or("Portfolio");
    let mut w = crate::fonts::Writer::new(false);
    let shaped = w.shape(&mut m, cover);
    let content = format!("BT /F1 18 Tf 72 720 Td {} ET", shaped.paint(18.0));
    let c = m.add(crate::obj::flate_stream(Dict::new(), content.as_bytes()));
    let res = Dict::new().with("Font", Dict::new().with("F1", Obj::Ref(shaped.font)));
    let p = m.add(Dict::new().with("Type", name("Page")).with("MediaBox", crate::obj::nums(&[0.0, 0.0, 612.0, 792.0])).with("Contents", Obj::Ref(c)).with("Resources", res));
    m.pages.push(p);
    m.sync_pages();
    let mut list = Vec::new();
    for f in files {
        let nm = f.get("name").and_then(|x| x.as_str()).filter(|s| !s.is_empty()).ok_or("file name missing")?;
        let data = crate::api::decode_b64(f.get("data").and_then(|x| x.as_str()).ok_or("file data missing")?)?;
        let spec = crate::attach::spec(&mut m, nm, &data, "", "", None);
        let mut key = nm.to_string();
        let mut i = 2;
        while list.iter().any(|(k, _): &(Vec<u8>, Obj)| decode_text(k) == key) {
            key = format!("{nm} ({i})");
            i += 1;
        }
        let Obj::Str(k) = text(&key) else { unreachable!("text is a string") };
        list.push((k, Obj::Ref(spec)));
    }
    set_names(&mut m, "EmbeddedFiles", list);
    let fields = json!([
        { "key": "Name", "name": "Name", "type": "name" },
        { "key": "Desc", "name": "Description", "type": "description" },
        { "key": "Size", "name": "Size", "type": "size" },
        { "key": "Mod", "name": "Modified", "type": "modified" },
    ]);
    set(&mut m, &json!({ "view": v.get("view").and_then(|x| x.as_str()).unwrap_or("details"), "fields": v.get("fields").cloned().unwrap_or(fields), "sort": { "fields": ["Name"], "ascending": true } }))?;
    Ok(json!({ "data": crate::api::write_b64(&m) }))
}

pub fn call(method: &str, args: &Value) -> Option<Result<Value, String>> {
    use crate::api::with_doc;
    Some(match method {
        "pdf.portfolio" => with_doc(args, |_, d| Ok(read(&d.model))),
        "pdf.portfolioMake" => make(args),
        _ => return None,
    })
}

pub fn op(m: &mut Model, kind: &str, v: &Value) -> Option<Result<(), String>> {
    Some(match kind {
        "setPortfolio" => set(m, v),
        "removePortfolio" => {
            remove(m);
            Ok(())
        }
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine as _;

    #[test]
    fn a_portfolio_is_made_read_and_changed() {
        let b = |s: &str| base64::engine::general_purpose::STANDARD.encode(s);
        let r = make(&json!({ "files": [{ "name": "b.txt", "data": b("two") }, { "name": "a.txt", "data": b("one") }], "cover": "Folder" })).unwrap();
        let bytes = base64::engine::general_purpose::STANDARD.decode(r["data"].as_str().unwrap()).unwrap();
        let mut m = crate::api::load_model(&bytes).unwrap();
        let p = read(&m);
        assert_eq!(p["view"], json!("details"));
        assert_eq!(p["files"].as_array().unwrap().len(), 2);
        assert_eq!(p["files"][0]["name"], json!("a.txt"));
        assert_eq!(p["fields"][0]["key"], json!("Name"));
        set(&mut m, &json!({ "view": "tile", "initial": "b.txt", "fields": [{ "key": "Owner", "name": "Owner", "type": "text" }], "values": [{ "file": 1, "key": "Owner", "value": "Kim" }] })).unwrap();
        let p = read(&m);
        assert_eq!(p["view"], json!("tile"));
        assert_eq!(p["initial"], json!("b.txt"));
        assert_eq!(p["files"][1]["values"]["Owner"], json!("Kim"));
        assert_eq!(p["files"][1]["initial"], json!(true));
        assert!(set(&mut m, &json!({ "initial": "c.txt" })).is_err());
        remove(&mut m);
        assert!(read(&m).is_null());
    }
}
