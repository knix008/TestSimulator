//! What .odp and .ppt have no form for (rich animations, transitions, own layouts, …) is kept in
//! the file beside what the format can say: the slides as they were, each with a print of how it
//! reads back from the format itself. A slide another program changed no longer matches its print
//! and is taken from the format; the others come back whole.

use crate::model::{Pres, Section, Slide};
use crate::util::{Result, ZipIn, ZipOut};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::io::{Cursor, Read, Write};

/// The entry of an .odp and the stream of a .ppt.
pub const ENTRY: &str = "MyOmniDocs/deck.json";
const STREAM: &str = "/MyOmniDocs Deck";
const MARK: &str = "omni-data:";

fn hash(s: &str) -> String {
    let mut h = 0xcbf2_9ce4_8422_2325u64;
    for b in s.bytes() {
        h = (h ^ u64::from(b)).wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{h:016x}{:x}", s.len())
}

/// A data URL as its type and its content.
fn data_of(s: &str) -> Option<(&str, &str)> {
    let rest = s.strip_prefix("data:").filter(|_| s.len() > 256)?;
    rest.split_once(";base64,")
}

/// Takes the pictures and clips out of a JSON tree; `found` gets their contents by hash.
fn take_data(v: &mut Value, found: &mut BTreeMap<String, String>) {
    match v {
        Value::String(s) => {
            if let Some((mime, data)) = data_of(s) {
                let h = hash(data);
                let mark = format!("{MARK}{h}:{mime}");
                found.entry(h).or_insert_with(|| data.to_string());
                *s = mark;
            }
        }
        Value::Array(a) => a.iter_mut().for_each(|v| take_data(v, found)),
        Value::Object(o) => o.values_mut().for_each(|v| take_data(v, found)),
        _ => {}
    }
}

/// Puts them back; false when one is missing.
fn put_data(v: &mut Value, from: &HashMap<String, String>) -> bool {
    match v {
        Value::String(s) => {
            let Some((h, mime)) = s.strip_prefix(MARK).and_then(|r| r.split_once(':')) else { return true };
            let Some(data) = from.get(h) else { return false };
            *s = format!("data:{mime};base64,{data}");
            true
        }
        Value::Array(a) => a.iter_mut().all(|v| put_data(v, from)),
        Value::Object(o) => o.values_mut().all(|v| put_data(v, from)),
        _ => true,
    }
}

/// A print of a value that does not depend on ids.
fn print(v: &Value) -> String {
    fn clean(v: &mut Value) {
        match v {
            Value::Object(o) => {
                for k in ["id", "conn", "zoom", "onClick"] {
                    o.remove(k);
                }
                o.values_mut().for_each(clean);
            }
            Value::Array(a) => a.iter_mut().for_each(clean),
            Value::String(s) if s.starts_with("#slide=") => *s = "#slide".into(),
            _ => {}
        }
    }
    let mut v = v.clone();
    clean(&mut v);
    hash(&v.to_string())
}

/// The presentation without its slides, for its own print.
fn frame_print(v: &Value) -> String {
    let mut v = v.clone();
    if let Some(o) = v.as_object_mut() {
        for k in ["slides", "sections", "customShows"] {
            o.remove(k);
        }
    }
    print(&v)
}

fn prints(v: &Value) -> Vec<String> {
    v["slides"].as_array().map(|a| a.iter().map(print).collect()).unwrap_or_default()
}

/// `native` is the presentation as it reads back from the format alone.
fn pack(pres: &Pres, native: &Pres) -> Result<Vec<u8>> {
    let mut whole = serde_json::to_value(pres).map_err(|e| e.to_string())?;
    let mut read = serde_json::to_value(native).map_err(|e| e.to_string())?;
    let (mut own, mut there) = (BTreeMap::new(), BTreeMap::new());
    take_data(&mut whole, &mut own);
    take_data(&mut read, &mut there);
    own.retain(|h, _| !there.contains_key(h));
    let v = json!({ "v": 1, "frame": frame_print(&read), "prints": prints(&read), "pres": whole, "data": own });
    serde_json::to_vec(&v).map_err(|e| e.to_string())
}

fn unpack(kept: &[u8], native: Pres) -> Pres {
    restore(kept, &native).unwrap_or(native)
}

fn restore(kept: &[u8], native: &Pres) -> Option<Pres> {
    let mut v: Value = serde_json::from_slice(kept).ok()?;
    if v["v"] != 1 {
        return None;
    }
    let mut read = serde_json::to_value(native).ok()?;
    let mut there = BTreeMap::new();
    take_data(&mut read, &mut there);
    let mut data: HashMap<String, String> = there.into_iter().collect();
    if let Some(o) = v["data"].as_object_mut() {
        data.extend(std::mem::take(o).into_iter().filter_map(|(k, v)| Some((k, v.as_str()?.to_string()))));
    }
    let old: Vec<String> = v["prints"].as_array()?.iter().map(|p| p.as_str().unwrap_or("").to_string()).collect();
    let now = prints(&read);
    let same_frame = v["frame"] == frame_print(&read).as_str();
    let mut slides = std::mem::take(v["pres"].as_object_mut()?.get_mut("slides")?.as_array_mut()?);
    // The rest of the presentation, with the data it can find.
    let mut frame = std::mem::take(&mut v["pres"]);
    let frame = put_data(&mut frame, &data).then(|| serde_json::from_value::<Pres>(frame).ok()).flatten()?;
    let mut used = vec![false; old.len()];
    let mut from = vec![None; now.len()];
    // A slide at its own place first, then the ones that were moved.
    for (i, p) in now.iter().enumerate() {
        if old.get(i) == Some(p) {
            used[i] = true;
            from[i] = Some(i);
        }
    }
    for (i, p) in now.iter().enumerate() {
        if from[i].is_none() {
            if let Some(k) = (0..old.len()).find(|k| !used[*k] && old[*k] == *p) {
                used[k] = true;
                from[i] = Some(k);
            }
        }
    }
    let mut out = if same_frame { frame.clone() } else { native.clone() };
    out.slides = native.slides.clone();
    let mut whole = 0;
    for (i, k) in from.iter().enumerate() {
        let Some(s) = k.and_then(|k| slides.get_mut(k)).map(std::mem::take) else { continue };
        let mut s = s;
        if !put_data(&mut s, &data) {
            continue;
        }
        if let Ok(s) = serde_json::from_value::<Slide>(s) {
            out.slides[i] = s;
            whole += 1;
        }
    }
    if !same_frame {
        // What the format cannot say at all is ours still.
        out.layouts = frame.layouts;
        out.masters = frame.masters;
        out.notes_master = frame.notes_master;
        out.handout_master = frame.handout_master;
        out.guides = frame.guides;
        out.finished = frame.finished;
        if out.show.is_none() {
            out.show = frame.show;
        }
    }
    let in_place = whole == out.slides.len() && from.iter().enumerate().all(|(i, k)| *k == Some(i)) && old.len() == now.len();
    out.sections = if in_place { frame.sections } else { moved_sections(&native.sections, &frame.sections, &from) };
    // Slides that came from the format have ids of their own: they must not meet the kept ones.
    let kept_ids: std::collections::HashSet<String> = from.iter().enumerate().filter(|(_, k)| k.is_some()).map(|(i, _)| out.slides[i].id.clone()).collect();
    for (i, k) in from.iter().enumerate() {
        if k.is_none() && kept_ids.contains(&out.slides[i].id) {
            out.slides[i].id.clear();
        }
    }
    out.assign_ids();
    out.custom_shows = if in_place || native.custom_shows.is_empty() {
        frame.custom_shows
    } else {
        // The file's own list, with the ids the slides have now.
        let id = |s: &String| native.slides.iter().position(|n| n.id == *s).map(|i| out.slides[i].id.clone());
        native.custom_shows.iter().map(|c| crate::model::CustomShow { name: c.name.clone(), slides: c.slides.iter().filter_map(id).collect() }).collect()
    };
    let ids: std::collections::HashSet<&String> = out.slides.iter().map(|s| &s.id).collect();
    for c in &mut out.custom_shows {
        c.slides.retain(|s| ids.contains(s));
    }
    Some(out)
}

/// Sections when the slides moved: the file's own, else each starts where its first kept slide is.
fn moved_sections(native: &[Section], own: &[Section], from: &[Option<usize>]) -> Vec<Section> {
    if !native.is_empty() {
        return native.to_vec();
    }
    let mut out: Vec<Section> = own.iter().filter_map(|s| from.iter().position(|k| k.is_some_and(|k| k >= s.start)).map(|i| Section { name: s.name.clone(), start: i })).collect();
    out.sort_by_key(|s| s.start);
    out.dedup_by_key(|s| s.start);
    if let Some(s) = out.first_mut() {
        s.start = 0;
    }
    out
}

/// A flat document keeps the deck as a property.
const PROPERTY: &str = r#"<meta:user-defined meta:name="MyOmniDocs.deck">"#;

/// Adds the kept deck to a written .odp, .fodp or .ppt.
pub fn attach(pres: &Pres, file: Vec<u8>, native: &Pres) -> Result<Vec<u8>> {
    let kept = pack(pres, native)?;
    if file.starts_with(b"PK") {
        let mut z = zip::ZipWriter::new_append(Cursor::new(file)).map_err(|e| e.to_string())?;
        z.start_file(ENTRY, zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated)).map_err(|e| e.to_string())?;
        z.write_all(&kept).map_err(|e| e.to_string())?;
        return Ok(z.finish().map_err(|e| e.to_string())?.into_inner());
    }
    let mut small = ZipOut::new();
    small.add("deck.json", &kept, false)?;
    let small = small.finish()?;
    if file.starts_with(b"<?xml") {
        let text = String::from_utf8(file).map_err(|e| e.to_string())?;
        return Ok(text.replacen("</office:meta>", &format!("{PROPERTY}{}</meta:user-defined></office:meta>", crate::util::b64_encode(&small)), 1).into_bytes());
    }
    let mut c = cfb::CompoundFile::open(Cursor::new(file)).map_err(|e| e.to_string())?;
    c.create_stream(STREAM).and_then(|mut s| s.write_all(&small)).map_err(|e| e.to_string())?;
    c.flush().map_err(|e| e.to_string())?;
    Ok(c.into_inner().into_inner())
}

/// The presentation with what a file kept of it.
pub fn detach(file: &[u8], native: Pres) -> Pres {
    let kept = if file.starts_with(b"PK") {
        ZipIn::open(file).ok().filter(|z| z.has(ENTRY)).and_then(|mut z| z.bytes(ENTRY))
    } else if file.starts_with(b"<?xml") {
        let read = || -> Option<Vec<u8>> {
            let text = std::str::from_utf8(file).ok()?;
            let packed = text.split_once(PROPERTY)?.1.split('<').next()?;
            ZipIn::open(&crate::util::b64_decode(packed).ok()?).ok()?.bytes("deck.json")
        };
        read()
    } else if !file.starts_with(&[0xD0, 0xCF, 0x11, 0xE0]) {
        None
    } else {
        let read = || -> Option<Vec<u8>> {
            let mut b = Vec::new();
            cfb::CompoundFile::open(Cursor::new(file)).ok()?.open_stream(STREAM).ok()?.read_to_end(&mut b).ok()?;
            ZipIn::open(&b).ok()?.bytes("deck.json")
        };
        read()
    };
    match kept {
        Some(k) => unpack(&k, native),
        None => native,
    }
}
