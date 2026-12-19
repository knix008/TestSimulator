//! Files carried inside the document: in its list of attachments, or pinned to a page.

use crate::obj::{decode_text, flate_stream, name, text, Dict, Model, Obj};
use serde_json::{json, Value};

/// One file: where it hangs (`None`: the document's list, else the annotation) and its description.
struct Found {
    key: Vec<u8>,
    annot: Option<(usize, u32)>,
    spec: Obj,
}

fn tree(m: &Model, o: &Obj, out: &mut Vec<(Vec<u8>, Obj)>, depth: u32) {
    let Some(d) = m.rdict(o) else { return };
    for p in m.rarray(d.get("Names")).map(|a| a.as_slice()).unwrap_or_default().chunks_exact(2) {
        if let Some(k) = m.resolve(&p[0]).as_str_bytes() {
            out.push((k.to_vec(), p[1].clone()));
        }
    }
    if depth < 24 {
        for k in m.rarray(d.get("Kids")).into_iter().flatten() {
            tree(m, k, out, depth + 1);
        }
    }
}

/// The entries of one of the catalog's name trees.
pub fn names(m: &Model, which: &str) -> Vec<(Vec<u8>, Obj)> {
    let mut out = Vec::new();
    if let Some(o) = m.catalog().and_then(|c| c.get("Names")).and_then(|o| m.rdict(o)).and_then(|n| n.get(which)) {
        tree(m, o, &mut out, 0);
    }
    out
}

/// Writes one of the catalog's name trees (as one sorted leaf); without entries it goes.
pub fn set_names(m: &mut Model, which: &str, mut list: Vec<(Vec<u8>, Obj)>) {
    list.sort_by(|a, b| a.0.cmp(&b.0));
    let mut n = m.catalog().and_then(|c| c.get("Names")).and_then(|o| m.rdict(o)).cloned().unwrap_or_default();
    if list.is_empty() {
        n.remove(which);
    } else {
        n.set(which, Dict::new().with("Names", list.into_iter().flat_map(|(k, v)| [Obj::Str(k), v]).collect::<Vec<_>>()));
    }
    let root = m.root;
    if let Some(c) = m.dict_mut(root) {
        if n.0.is_empty() {
            c.remove("Names");
        } else {
            c.set("Names", n);
        }
    }
}

fn all(m: &Model) -> Vec<Found> {
    let mut out: Vec<Found> = names(m, "EmbeddedFiles").into_iter().map(|(key, spec)| Found { key, annot: None, spec }).collect();
    for (pi, &p) in m.pages.iter().enumerate() {
        for a in m.dict(p).and_then(|d| m.rarray(d.get("Annots"))).into_iter().flatten().filter_map(|o| o.as_ref_id()) {
            if let Some(d) = m.dict(a).filter(|d| d.is_type("Subtype", "FileAttachment")) {
                if let Some(fs) = d.get("FS") {
                    out.push(Found { key: a.to_string().into_bytes(), annot: Some((pi, a)), spec: fs.clone() });
                }
            }
        }
    }
    out
}

fn file_of<'a>(m: &'a Model, spec: &'a Obj) -> Option<(&'a Dict, &'a Obj)> {
    let d = m.rdict(spec)?;
    let ef = d.get("EF").and_then(|o| m.rdict(o))?;
    let s = ef.get("UF").or_else(|| ef.get("F")).or_else(|| ef.0.first().map(|x| &x.1))?;
    Some((d, m.resolve(s)))
}

fn str_of(m: &Model, d: &Dict, k: &str) -> String {
    d.get(k).and_then(|o| m.resolve(o).as_str_bytes()).map(decode_text).unwrap_or_default()
}

fn json_of(m: &Model, i: usize, f: &Found) -> Value {
    let mut v = json!({ "index": i, "name": decode_text(&f.key), "size": 0, "page": f.annot.map(|a| a.0), "description": "" });
    if let Some((d, s)) = file_of(m, &f.spec) {
        let nm = [str_of(m, d, "UF"), str_of(m, d, "F")].into_iter().find(|s| !s.is_empty());
        if let Some(n) = nm {
            // Only the name: a path in it is no place to write to.
            v["name"] = json!(n.rsplit(['/', '\\']).next().unwrap_or(&n));
        }
        v["description"] = json!(str_of(m, d, "Desc"));
        if let Obj::Stream(s) = s {
            let p = s.dict.get("Params").and_then(|o| m.rdict(o));
            let size = p.and_then(|p| m.rnum(p.get("Size"))).map(|x| x as usize).unwrap_or_else(|| crate::filters::decode(m, s).map_or(s.data.len(), |d| d.len()));
            v["size"] = json!(size);
            v["kind"] = json!(String::from_utf8_lossy(s.dict.name("Subtype").unwrap_or_default()));
            if let Some(p) = p {
                for (k, pk) in [("created", "CreationDate"), ("modified", "ModDate")] {
                    let t = str_of(m, p, pk);
                    if !t.is_empty() {
                        v[k] = json!(crate::meta::pdf_date_to_iso(&t));
                    }
                }
            }
        }
    }
    v
}

/// The attached files: `index`, `name`, `size`, `description`, `kind`, dates, and the `page` of a pinned one.
pub fn read(m: &Model) -> Vec<Value> {
    all(m).iter().enumerate().map(|(i, f)| json_of(m, i, f)).collect()
}

fn at(m: &Model, v: &Value) -> Result<(usize, Found), String> {
    let i = v.get("index").and_then(|x| x.as_u64()).ok_or("index missing")? as usize;
    Ok((i, all(m).into_iter().nth(i).ok_or("no such attachment")?))
}

/// One attached file's name and bytes.
pub fn get(m: &Model, v: &Value) -> Result<(String, Vec<u8>), String> {
    let (i, f) = at(m, v)?;
    let nm = json_of(m, i, &f)["name"].as_str().unwrap_or("file").to_string();
    match file_of(m, &f.spec) {
        Some((_, Obj::Stream(s))) => Ok((nm, crate::filters::decode(m, s).ok_or("the attached file cannot be read")?)),
        _ => Err("the attached file is missing".into()),
    }
}

/// The description of a file put into the document; returns its object.
pub fn spec(m: &mut Model, nm: &str, data: &[u8], desc: &str, modified: &str, relation: Option<&str>) -> u32 {
    let mut params = Dict::new().with("Size", data.len()).with("CheckSum", Obj::Str(crate::encrypt::md5(&[data])));
    if !modified.is_empty() {
        params.set("ModDate", Obj::Str(crate::meta::iso_to_pdf_date(modified).into_bytes()));
    }
    let file = m.add(flate_stream(Dict::new().with("Type", name("EmbeddedFile")).with("Subtype", name(media_type(nm))).with("Params", params), data));
    let mut d = Dict::new().with("Type", name("Filespec")).with("F", text(nm)).with("UF", text(nm)).with("EF", Dict::new().with("F", Obj::Ref(file)).with("UF", Obj::Ref(file)));
    if !desc.is_empty() {
        d.set("Desc", text(desc));
    }
    if let Some(r) = relation {
        d.set("AFRelationship", name(r));
    }
    m.add(d)
}

fn media_type(nm: &str) -> &'static str {
    match nm.rsplit('.').next().unwrap_or("").to_ascii_lowercase().as_str() {
        "pdf" => "application/pdf",
        "txt" | "md" | "log" => "text/plain",
        "csv" => "text/csv",
        "xml" => "text/xml",
        "html" | "htm" => "text/html",
        "json" => "application/json",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "zip" => "application/zip",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        _ => "application/octet-stream",
    }
}

/// `attachFile { name, data, description?, modified?, annot? }`: into the document's list, or (with `annot`)
/// pinned to a page as a paper clip.
pub fn add(m: &mut Model, v: &Value) -> Result<(), String> {
    let s = |k: &str| v.get(k).and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
    let nm = s("name");
    if nm.is_empty() {
        return Err("attachFile.name missing".into());
    }
    let data = crate::api::decode_b64(v.get("data").and_then(|d| d.as_str()).ok_or("attachFile.data missing")?)?;
    let fs = spec(m, &nm, &data, &s("description"), &s("modified"), None);
    if let Some(a) = v.get("annot").filter(|a| a.is_object()) {
        let mut a = a.clone();
        a["type"] = json!("file");
        if a.get("contents").is_none() {
            a["contents"] = json!(nm);
        }
        let id = crate::annot::add(m, &a)?;
        if let Some((_, obj)) = crate::annot::find(m, &id) {
            if let Some(d) = m.dict_mut(obj) {
                d.set("FS", Obj::Ref(fs));
            }
        }
        return Ok(());
    }
    let mut list = names(m, "EmbeddedFiles");
    let mut key = nm.clone();
    let mut i = 2;
    while list.iter().any(|(k, _)| decode_text(k) == key) {
        key = format!("{nm} ({i})");
        i += 1;
    }
    let Obj::Str(k) = text(&key) else { unreachable!("text is a string") };
    list.push((k, Obj::Ref(fs)));
    set_names(m, "EmbeddedFiles", list);
    Ok(())
}

/// `removeAttachment { index }`.
pub fn remove(m: &mut Model, v: &Value) -> Result<(), String> {
    let (_, f) = at(m, v)?;
    match f.annot {
        Some((pi, a)) => {
            let page = m.pages[pi];
            let list: Vec<Obj> = m.dict(page).and_then(|d| m.rarray(d.get("Annots"))).cloned().unwrap_or_default().into_iter().filter(|o| *o != Obj::Ref(a)).collect();
            if let Some(d) = m.dict_mut(page) {
                d.set("Annots", list);
            }
        }
        None => {
            let mut list = names(m, "EmbeddedFiles");
            if let Some(i) = list.iter().position(|(k, o)| *k == f.key && *o == f.spec) {
                list.remove(i);
            }
            set_names(m, "EmbeddedFiles", list);
            // Not left hanging as an associated file either.
            let root = m.root;
            let af: Option<Vec<Obj>> = m.catalog().and_then(|c| m.rarray(c.get("AF"))).map(|a| a.iter().filter(|o| **o != f.spec).cloned().collect());
            if let (Some(af), Some(c)) = (af, m.dict_mut(root)) {
                if af.is_empty() {
                    c.remove("AF");
                } else {
                    c.set("AF", af);
                }
            }
        }
    }
    Ok(())
}
