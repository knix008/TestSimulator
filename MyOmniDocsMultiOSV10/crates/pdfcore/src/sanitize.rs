//! What a document carries besides its pages, counted and taken out: metadata, attached files, scripts,
//! notes, hidden layers and hidden text, thumbnails, private data of programs, links, bookmarks, fields.

use crate::obj::{Dict, Model, Obj};
use serde_json::{json, Value};
use std::collections::HashSet;

const SCRIPTS: [&[u8]; 6] = [b"JavaScript", b"Launch", b"SubmitForm", b"ImportData", b"Rendition", b"RichMediaExecute"];
/// Annotations that are parts of the page's working, not notes.
const PARTS: [&[u8]; 3] = [b"Link", b"Widget", b"Popup"];

fn is_script(m: &Model, o: &Obj) -> bool {
    m.rdict(o).is_some_and(|d| d.name("S").is_some_and(|s| SCRIPTS.contains(&s)))
}

fn annots(m: &Model) -> Vec<(u32, u32)> {
    m.pages.iter().flat_map(|&p| m.dict(p).and_then(|d| m.rarray(d.get("Annots"))).into_iter().flatten().filter_map(|o| o.as_ref_id()).map(move |a| (p, a)).collect::<Vec<_>>()).collect()
}

fn sub(m: &Model, a: u32) -> Vec<u8> {
    m.dict(a).and_then(|d| d.name("Subtype")).unwrap_or_default().to_vec()
}

/// How much of each kind there is.
pub fn scan(m: &Model) -> Value {
    let live = m.live();
    let cat = m.catalog().cloned().unwrap_or_default();
    let info = m.info.and_then(|i| m.dict(i)).map_or(0, |d| d.0.len());
    let (mut meta, mut private, mut thumbs, mut scripts) = (info, 0, 0, crate::attach::names(m, "JavaScript").len());
    for id in &live {
        let Some(d) = m.dict(*id) else { continue };
        meta += usize::from(d.contains("Metadata"));
        private += usize::from(d.contains("PieceInfo"));
        thumbs += usize::from(d.contains("Thumb"));
        scripts += usize::from(d.get("A").is_some_and(|a| is_script(m, a))) + usize::from(d.contains("AA"));
    }
    scripts += usize::from(cat.get("OpenAction").is_some_and(|a| is_script(m, a)));
    let list = annots(m);
    let count = |f: &dyn Fn(&[u8]) -> bool| list.iter().filter(|(_, a)| f(&sub(m, *a))).count();
    let layers = crate::layers::read(m, &Default::default());
    json!({
        "metadata": meta,
        "attachments": crate::attach::read(m).len(),
        "scripts": scripts,
        "comments": count(&|s| !PARTS.contains(&s) && s != b"FileAttachment"),
        "hiddenLayers": layers.iter().filter(|l| l["saved"] == false).count(),
        "hiddenText": crate::redact::hidden_text(&mut m.clone()).unwrap_or(0),
        "thumbnails": thumbs,
        "private": private,
        "links": count(&|s| s == b"Link"),
        "bookmarks": crate::outline::read(m).len(),
        "fields": crate::forms::fields(m).len(),
    })
}

/// Takes annotations off their pages.
fn drop_annots(m: &mut Model, gone: &dyn Fn(&Model, u32) -> bool) {
    for p in m.pages.clone() {
        let Some(list) = m.dict(p).and_then(|d| m.rarray(d.get("Annots"))).cloned() else { continue };
        let keep: Vec<Obj> = list.iter().filter(|o| !o.as_ref_id().is_some_and(|a| gone(m, a))).cloned().collect();
        if keep.len() != list.len() {
            if let Some(d) = m.dict_mut(p) {
                d.set("Annots", keep);
            }
        }
    }
}

/// `sanitize { metadata?, attachments?, scripts?, comments?, hiddenLayers?, hiddenText?, thumbnails?, private?, links?, bookmarks?, fields? }`.
pub fn run(m: &mut Model, v: &Value) -> Result<(), String> {
    let on = |k: &str| v.get(k).and_then(|x| x.as_bool()).unwrap_or(false);
    let root = m.root;
    if on("hiddenText") {
        crate::redact::hidden_text(m)?;
    }
    if on("hiddenLayers") {
        crate::layers::flatten(m, None)?;
    }
    if on("fields") {
        crate::forms::flatten(m, &json!({}))?;
    }
    if on("comments") {
        drop_annots(m, &|m, a| {
            let s = sub(m, a);
            s == b"Popup" || !PARTS.contains(&s.as_slice()) && s != b"FileAttachment"
        });
    }
    if on("links") {
        drop_annots(m, &|m, a| sub(m, a) == b"Link");
    }
    if on("attachments") {
        drop_annots(m, &|m, a| sub(m, a) == b"FileAttachment");
        crate::attach::set_names(m, "EmbeddedFiles", Vec::new());
        if let Some(c) = m.dict_mut(root) {
            c.remove("Collection");
        }
        for p in m.pages.clone().into_iter().chain([root]) {
            if let Some(d) = m.dict_mut(p) {
                d.remove("AF");
            }
        }
    }
    if on("bookmarks") {
        crate::outline::set(m, &json!({ "items": [] }))?;
    }
    if on("scripts") {
        crate::attach::set_names(m, "JavaScript", Vec::new());
        let bad: HashSet<u32> = m.objs.keys().copied().filter(|id| m.dict(*id).is_some_and(|d| ["A", "OpenAction"].iter().any(|k| d.get(k).is_some_and(|a| is_script(m, a))))).collect();
        for (id, o) in m.objs.iter_mut() {
            if let Some(d) = o.as_dict_mut() {
                d.remove("AA");
                if bad.contains(id) {
                    d.remove("A");
                    d.remove("OpenAction");
                }
            }
        }
    }
    let (meta, private, thumbs) = (on("metadata"), on("private"), on("thumbnails"));
    for o in m.objs.values_mut() {
        if let Some(d) = o.as_dict_mut() {
            for (k, yes) in [("Metadata", meta), ("PieceInfo", private), ("Thumb", thumbs)] {
                if yes {
                    d.remove(k);
                }
            }
        }
    }
    if meta {
        if let Some(i) = m.info.take() {
            m.objs.insert(i, Obj::Dict(Dict::new()));
        }
        // The identifier would still tie the file to the one it came from.
        m.file_id = None;
    }
    Ok(())
}
