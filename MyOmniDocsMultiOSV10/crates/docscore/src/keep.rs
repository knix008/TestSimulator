//! What a word processor format has no words for, kept beside what it says itself. After a file is
//! written it is read again: where the reading differs from the document, the difference is put where
//! other programs pass it over (an ignorable destination in .rtf, a stream of its own in .doc, a part of
//! the package in .odt and .docx). Each piece names what it changes by a hash of it as it was read, so
//! it is put back only where the file still says the same: what another program changed stays changed.

use crate::model::{Block, Document, Inline};
use crate::util;
use serde_json::{json, Map, Value};
use std::collections::HashSet;
use std::io::{Cursor, Read, Write};

const RTF: &str = "{\\*\\omdkept ";
const STREAM: &str = "/OmniKept";
const ODF_PART: &str = "Kept/document.bin";
const DOCX_PART: &str = "customXml/item3.xml";
const DOCX_HEAD: &str = r#"<kept xmlns="urn:myomnidocs:kept">"#;
const DOCX_RELS: &str = "word/_rels/document.xml.rels";

/// Formats that get what they lose kept beside.
pub fn keeps(format: &str) -> bool {
    matches!(format, "docx" | "dotx" | "odt" | "odm" | "rtf" | "doc" | "dot")
}

// ───────────────────────── what differs

fn hash_of(text: &str) -> String {
    let mut h = 0xcbf2_9ce4_8422_2325u64;
    for b in text.bytes() {
        h = (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3);
    }
    format!("{h:016x}")
}

fn hash_value(v: &Value) -> String {
    hash_of(&v.to_string())
}

fn hash_blocks(blocks: &[Block]) -> String {
    hash_of(&serde_json::to_string(blocks).unwrap_or_default())
}

/// Long texts (files) of what was read: the kept piece names them instead of saying them again.
const LONG: usize = 200;
const SAME: &str = "\u{0}same";

fn long_texts(v: &Value, out: &mut Vec<String>) {
    match v {
        Value::String(s) if s.len() > LONG => out.push(s.clone()),
        Value::Array(list) => list.iter().for_each(|v| long_texts(v, out)),
        Value::Object(map) => map.values().for_each(|v| long_texts(v, out)),
        _ => {}
    }
}

fn named(v: &Value, texts: &[String]) -> Value {
    match v {
        Value::String(s) if s.len() > LONG => texts.iter().position(|t| t == s).map_or_else(|| v.clone(), |i| json!({ SAME: i })),
        Value::Array(list) => list.iter().map(|v| named(v, texts)).collect(),
        Value::Object(map) => map.iter().map(|(k, v)| (k.clone(), named(v, texts))).collect::<Map<_, _>>().into(),
        _ => v.clone(),
    }
}

fn unnamed(v: &Value, texts: &[String]) -> Option<Value> {
    Some(match v {
        Value::Array(list) => list.iter().map(|v| unnamed(v, texts)).collect::<Option<Vec<_>>>()?.into(),
        Value::Object(map) => match map.get(SAME) {
            Some(i) => texts.get(i.as_u64()? as usize)?.clone().into(),
            None => map.iter().map(|(k, v)| Some((k.clone(), unnamed(v, texts)?))).collect::<Option<Map<_, _>>>()?.into(),
        },
        _ => v.clone(),
    })
}

/// How `a` becomes `b`: `{"=": value}`, `{"o": {key: change}}`, `{"a": {index: change}}`, `{"-": 0}` (gone).
fn change(a: &Value, b: &Value, texts: &[String]) -> Option<Value> {
    if a == b {
        return None;
    }
    match (a, b) {
        (Value::Object(x), Value::Object(y)) => {
            let mut out = Map::new();
            for (k, v) in y {
                if let Some(c) = x.get(k).map_or_else(|| Some(json!({ "=": named(v, texts) })), |old| change(old, v, texts)) {
                    out.insert(k.clone(), c);
                }
            }
            for k in x.keys().filter(|k| !y.contains_key(*k)) {
                out.insert(k.clone(), json!({ "-": 0 }));
            }
            Some(json!({ "o": out }))
        }
        (Value::Array(x), Value::Array(y)) if x.len() == y.len() => {
            let out: Map<String, Value> = x.iter().zip(y).enumerate().filter_map(|(i, (p, q))| Some((i.to_string(), change(p, q, texts)?))).collect();
            Some(json!({ "a": out }))
        }
        _ => Some(json!({ "=": named(b, texts) })),
    }
}

/// None: the change does not fit.
fn changed(a: &Value, change: &Value, texts: &[String]) -> Option<Value> {
    let change = change.as_object()?;
    if let Some(v) = change.get("=") {
        return unnamed(v, texts);
    }
    if let Some(keys) = change.get("o").and_then(Value::as_object) {
        let mut out = a.as_object()?.clone();
        for (k, c) in keys {
            if c.get("-").is_some() {
                out.remove(k);
            } else {
                let new = changed(out.get(k).unwrap_or(&Value::Null), c, texts)?;
                out.insert(k.clone(), new);
            }
        }
        return Some(out.into());
    }
    let mut out = a.as_array()?.clone();
    for (i, c) in change.get("a")?.as_object()? {
        let slot = out.get_mut(i.parse::<usize>().ok()?)?;
        *slot = changed(slot, c, texts)?;
    }
    Some(out.into())
}

/// What makes two blocks the same one, changed or not: its kind and its words.
fn likeness(b: &Block) -> String {
    fn words(b: &Block, out: &mut String) {
        match b {
            Block::Paragraph(p) => {
                out.push_str(&p.plain());
                out.push('\u{1}');
            }
            Block::Table(t) => t.rows.iter().flat_map(|r| &r.cells).flat_map(|c| &c.blocks).for_each(|b| words(b, out)),
            _ => {}
        }
    }
    let mut text = match b {
        Block::Paragraph(_) => "p",
        Block::Table(_) => "t",
        Block::PageBreak => "-",
        Block::SectionBreak { .. } => "s",
        Block::ColumnBreak => "c",
        Block::SubDoc(_) => "d",
        Block::SubDocEnd => "e",
        Block::Rule => "r",
        Block::Toc { .. } => "o",
    }
    .to_string();
    words(b, &mut text);
    text
}

/// The pairs of like blocks of two lists, in order (the longest such row of pairs).
fn pairs(a: &[String], b: &[String]) -> Vec<(usize, usize)> {
    let start = a.iter().zip(b).take_while(|(x, y)| x == y).count();
    let end = a[start..].iter().rev().zip(b[start..].iter().rev()).take_while(|(x, y)| x == y).count();
    let (x, y) = (&a[start..a.len() - end], &b[start..b.len() - end]);
    let mut out: Vec<(usize, usize)> = (0..start).map(|i| (i, i)).collect();
    let (n, m) = (x.len(), y.len());
    if n * m <= 36_000_000 && n.min(m) < usize::from(u16::MAX) {
        let mut best = vec![0u16; (n + 1) * (m + 1)];
        let at = |i: usize, j: usize| i * (m + 1) + j;
        for i in (0..n).rev() {
            for j in (0..m).rev() {
                best[at(i, j)] = if x[i] == y[j] { best[at(i + 1, j + 1)] + 1 } else { best[at(i + 1, j)].max(best[at(i, j + 1)]) };
            }
        }
        let (mut i, mut j) = (0, 0);
        while i < n && j < m {
            if x[i] == y[j] {
                out.push((start + i, start + j));
                (i, j) = (i + 1, j + 1);
            } else if best[at(i + 1, j)] >= best[at(i, j + 1)] {
                i += 1;
            } else {
                j += 1;
            }
        }
    }
    out.extend((0..end).map(|i| (a.len() - end + i, b.len() - end + i)));
    out
}

/// The changes from the blocks that were read to the document's: [where, how many, their hash, the change].
fn block_changes(read: &[Block], doc: &[Block]) -> Vec<Value> {
    let like = |list: &[Block]| list.iter().map(likeness).collect::<Vec<_>>();
    // Runs of both: what is between two like pairs goes with the pair before it (or, at the start, after it).
    let mut runs: Vec<([usize; 2], [usize; 2])> = Vec::new();
    let (mut i, mut j) = (0, 0);
    for (x, y) in pairs(&like(read), &like(doc)) {
        match runs.last_mut() {
            // (As many on both sides: one for one.)
            _ if x - i == y - j => runs.extend((0..x - i).map(|k| ([i + k, i + k + 1], [j + k, j + k + 1]))),
            _ if x > i && y > j => runs.push(([i, x], [j, y])),
            Some(last) => (last.0[1], last.1[1]) = (x, y),
            None => {
                runs.push(([i, x + 1], [j, y + 1]));
                (i, j) = (x + 1, y + 1);
                continue;
            }
        }
        runs.push(([x, x + 1], [y, y + 1]));
        (i, j) = (x + 1, y + 1);
    }
    let (n, m) = (read.len(), doc.len());
    if (i, j) != (n, m) {
        if n - i == m - j {
            runs.extend((0..n - i).map(|k| ([i + k, i + k + 1], [j + k, j + k + 1])));
        } else if let Some(last) = runs.last_mut().filter(|_| n == i || m == j) {
            (last.0[1], last.1[1]) = (n, m);
        } else {
            runs.push(([i, n], [j, m]));
        }
    }
    let mut out = Vec::new();
    for ([a, b], [c, d]) in runs {
        let (old, new) = (&read[a..b], &doc[c..d]);
        if old == new || old.is_empty() {
            continue;
        }
        let (Ok(x), Ok(y)) = (serde_json::to_value(old), serde_json::to_value(new)) else { continue };
        let mut texts = Vec::new();
        long_texts(&x, &mut texts);
        if let Some(c) = change(&x, &y, &texts) {
            out.push(json!([a, b - a, hash_blocks(old), c]));
        }
    }
    out
}

fn back_in_blocks(read: &mut Vec<Block>, changes: &[Value]) {
    let mut hashes: std::collections::HashMap<(usize, usize), String> = Default::default();
    let mut out: Vec<Block> = Vec::with_capacity(read.len());
    let (mut done, mut drift) = (0usize, 0isize);
    for c in changes {
        let (Some(at), Some(n), Some(hash)) = (c[0].as_u64(), c[1].as_u64(), c[2].as_str()) else { continue };
        let (at, n) = (at as usize, n as usize);
        if n == 0 || n > read.len() {
            continue;
        }
        let last = read.len() - n;
        let mut fits = |i: usize| i >= done && i <= last && hashes.entry((i, n)).or_insert_with(|| hash_blocks(&read[i..i + n])) == hash;
        let near = at.saturating_add_signed(drift);
        // (Where it was, then from there outwards: another program may have put in or taken out some.)
        let Some(i) = (0..=read.len()).flat_map(|k| [near.checked_add(k), near.checked_sub(k).filter(|_| k > 0)]).flatten().find(|i| fits(*i)) else { continue };
        let new = serde_json::to_value(&read[i..i + n]).ok().and_then(|old| {
            let mut texts = Vec::new();
            long_texts(&old, &mut texts);
            serde_json::from_value::<Vec<Block>>(changed(&old, &c[3], &texts)?).ok()
        });
        let Some(new) = new else { continue };
        out.extend_from_slice(&read[done..i]);
        out.extend(new);
        done = i + n;
        drift = i as isize - at as isize;
    }
    if done > 0 {
        out.extend_from_slice(&read[done..]);
        *read = out;
    }
}

/// The parts of a document that change one by one: `meta.title`, `look.x.notes`.
const OPEN: [&str; 5] = ["meta", "look", "look.x", "page", "page.x"];

fn part_changes(a: &Map<String, Value>, b: &Map<String, Value>, under: &str, out: &mut Vec<Value>) {
    let keys: std::collections::BTreeSet<&String> = a.keys().chain(b.keys()).collect();
    for k in keys {
        let path = if under.is_empty() { k.clone() } else { format!("{under}.{k}") };
        let (x, y) = (a.get(k).unwrap_or(&Value::Null), b.get(k).unwrap_or(&Value::Null));
        if x == y {
            continue;
        }
        if OPEN.contains(&path.as_str()) {
            let none = Map::new();
            part_changes(x.as_object().unwrap_or(&none), y.as_object().unwrap_or(&none), &path, out);
            continue;
        }
        let mut texts = Vec::new();
        long_texts(x, &mut texts);
        let c = if b.contains_key(k) { change(x, y, &texts) } else { Some(json!({ "-": 0 })) };
        out.extend(c.map(|c| json!([path, hash_value(x), c])));
    }
}

/// Puts one part back when it is still as it was read.
fn part_back(whole: &mut Map<String, Value>, c: &Value) -> Option<()> {
    let (path, hash) = (c[0].as_str()?, c[1].as_str()?);
    let mut holder = whole;
    let mut names: Vec<&str> = path.split('.').collect();
    let name = names.pop()?;
    for n in names {
        holder = holder.entry(n).or_insert_with(|| json!({})).as_object_mut()?;
    }
    let old = holder.get(name).cloned().unwrap_or(Value::Null);
    if hash_value(&old) != hash {
        return None;
    }
    if c[2].get("-").is_some() {
        holder.remove(name);
    } else {
        let mut texts = Vec::new();
        long_texts(&old, &mut texts);
        let new = changed(&old, &c[2], &texts)?;
        holder.insert(name.into(), new);
    }
    Some(())
}

/// A document as a value without its blocks.
fn rest(doc: &mut Document) -> Option<(Map<String, Value>, Vec<Block>)> {
    let blocks = std::mem::take(&mut doc.blocks);
    let Ok(Value::Object(map)) = serde_json::to_value(&*doc) else { return None };
    Some((map, blocks))
}

/// What the file does not say: from how it reads to how the document is (None: it says all).
pub fn difference(mut read: Document, mut doc: Document) -> Option<Vec<u8>> {
    let mut parts = Vec::new();
    let (a, old) = rest(&mut read)?;
    let (b, new) = rest(&mut doc)?;
    part_changes(&a, &b, "", &mut parts);
    let blocks = block_changes(&old, &new);
    if parts.is_empty() && blocks.is_empty() {
        return None;
    }
    let json = json!({ "v": 1, "parts": parts, "blocks": blocks }).to_string();
    let mut z = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
    z.write_all(json.as_bytes()).ok()?;
    z.finish().ok()
}

/// The names of notes and comments that the text points at and the document does not have.
fn dangling(doc: &Document) -> usize {
    let ids = |notes: &[crate::model::Note]| notes.iter().map(|n| n.id.clone()).collect::<HashSet<_>>();
    let (foot, end) = (ids(&doc.footnotes), ids(&doc.endnotes));
    let comments: HashSet<&str> = doc.comments.iter().map(|c| c.id.as_str()).collect();
    let mut n = 0;
    let mut look = doc.clone();
    look.for_each_inline_mut(&mut |i| match i {
        Inline::Note { id, endnote } => n += usize::from(!if *endnote { &end } else { &foot }.contains(id)),
        Inline::Text(r) if !r.marks.comment.is_empty() => n += usize::from(!comments.contains(r.marks.comment.as_str())),
        _ => {}
    });
    n
}

/// Puts back what was kept beside the file.
pub fn restore(doc: &mut Document, kept: &[u8]) {
    let mut json = String::new();
    // (Bounded: the file may come from anyone.)
    if flate2::read::ZlibDecoder::new(kept).take(1 << 30).read_to_string(&mut json).is_err() {
        return;
    }
    let Ok(kept) = serde_json::from_str::<Value>(&json) else { return };
    let none = Vec::new();
    let list = |name: &str| kept[name].as_array().unwrap_or(&none);
    let before = doc.clone();
    let mut new = doc.clone();
    if !list("parts").is_empty() {
        let Some((mut whole, blocks)) = rest(&mut new) else { return };
        new.blocks = blocks;
        for c in list("parts") {
            let was = whole.clone();
            let fits = part_back(&mut whole, c).is_some();
            // (A part that makes no document is left out.)
            match serde_json::from_value::<Document>(Value::Object(whole.clone())) {
                Ok(d) if fits => new = Document { blocks: std::mem::take(&mut new.blocks), password: std::mem::take(&mut new.password), ..d },
                _ => whole = was,
            }
        }
    }
    back_in_blocks(&mut new.blocks, list("blocks"));
    // Notes and comments go by their names: the text of one program and the list of another do not fit.
    *doc = if dangling(&new) > dangling(&before) { before } else { new };
}

// ───────────────────────── where it stands in each format

fn base64(bytes: &[u8]) -> String {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

fn unbase64(text: &[u8]) -> Option<Vec<u8>> {
    use base64::Engine;
    let text: Vec<u8> = text.iter().copied().filter(|b| !b.is_ascii_whitespace()).collect();
    base64::engine::general_purpose::STANDARD.decode(text).ok()
}

/// The package with files added or replaced (the others as they are, byte by byte).
fn repacked(bytes: &[u8], new: &[(&str, Vec<u8>)]) -> util::Result<Vec<u8>> {
    let text = |e: zip::result::ZipError| e.to_string();
    let mut from = zip::ZipArchive::new(Cursor::new(bytes)).map_err(text)?;
    let mut to = zip::ZipWriter::new(Cursor::new(Vec::with_capacity(bytes.len())));
    for i in 0..from.len() {
        let file = from.by_index_raw(i).map_err(text)?;
        if !new.iter().any(|(n, _)| *n == file.name()) {
            to.raw_copy_file(file).map_err(text)?;
        }
    }
    let time = zip::DateTime::from_date_and_time(2024, 1, 1, 0, 0, 0).unwrap_or_default();
    for (name, data) in new {
        to.start_file(*name, zip::write::SimpleFileOptions::default().last_modified_time(time)).map_err(text)?;
        to.write_all(data).map_err(|e| e.to_string())?;
    }
    to.finish().map(Cursor::into_inner).map_err(text)
}

/// The file with what it does not say itself.
pub fn put(format: &str, bytes: Vec<u8>, kept: &[u8]) -> util::Result<Vec<u8>> {
    match format {
        "rtf" => {
            let mut out = bytes;
            let at = out.iter().rposition(|b| *b == b'}').unwrap_or(out.len());
            let mut group = String::from(RTF);
            for (k, line) in base64(kept).as_bytes().chunks(120).enumerate() {
                if k > 0 {
                    group.push('\n');
                }
                group.push_str(&String::from_utf8_lossy(line));
            }
            group.push('}');
            out.splice(at..at, group.into_bytes());
            Ok(out)
        }
        "doc" | "dot" => {
            let mut file = cfb::CompoundFile::open(Cursor::new(bytes)).map_err(|e| e.to_string())?;
            file.create_stream(STREAM).and_then(|mut s| s.write_all(kept)).map_err(|e| e.to_string())?;
            file.flush().map_err(|e| e.to_string())?;
            Ok(file.into_inner().into_inner())
        }
        "odt" | "odm" => {
            let manifest = util::ZipIn::open(&bytes)?.text("META-INF/manifest.xml").unwrap_or_default();
            let entry = format!(r#"<manifest:file-entry manifest:full-path="{ODF_PART}" manifest:media-type="application/octet-stream"/></manifest:manifest>"#);
            repacked(&bytes, &[("META-INF/manifest.xml", manifest.replace("</manifest:manifest>", &entry).into_bytes()), (ODF_PART, kept.to_vec())])
        }
        _ => {
            let links = util::ZipIn::open(&bytes)?.text(DOCX_RELS).unwrap_or_default();
            let link = r#"<Relationship Id="rIdKept" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXml" Target="../customXml/item3.xml"/></Relationships>"#;
            let part = format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>{DOCX_HEAD}{}</kept>"#, base64(kept));
            repacked(&bytes, &[(DOCX_RELS, links.replace("</Relationships>", link).into_bytes()), (DOCX_PART, part.into_bytes())])
        }
    }
}

/// What a file has beside what it says itself.
pub fn take(kind: crate::Kind, bytes: &[u8]) -> Option<Vec<u8>> {
    match kind {
        crate::Kind::Rtf => {
            // (The last group of the file, or a program that wrote it again left it out.)
            let body = bytes[bytes.iter().rposition(|b| *b == b'{')?..].strip_prefix(RTF.as_bytes())?;
            unbase64(&body[..body.iter().position(|b| *b == b'}')?])
        }
        crate::Kind::Doc => {
            let mut out = Vec::new();
            cfb::CompoundFile::open(Cursor::new(bytes)).ok()?.open_stream(STREAM).ok()?.read_to_end(&mut out).ok()?;
            Some(out)
        }
        crate::Kind::Odt => util::ZipIn::open(bytes).ok()?.bytes(ODF_PART),
        crate::Kind::Docx => {
            // (Another program may have given the part another number.)
            let mut zip = util::ZipIn::open(bytes).ok()?;
            let names: Vec<String> = zip.names().into_iter().filter(|n| n.starts_with("customXml/item") && n.ends_with(".xml") && !n.contains("Props")).collect();
            names.iter().find_map(|n| {
                let text = zip.text(n)?;
                let (_, body) = text.split_once(DOCX_HEAD)?;
                unbase64(body.split('<').next()?.as_bytes())
            })
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn doc(lines: &[&str]) -> Document {
        Document { blocks: lines.iter().map(|t| Block::para("p", t)).collect(), ..Document::new() }
    }

    #[test]
    fn what_is_kept_comes_back() {
        let read = doc(&["a", "b", "c", "d"]);
        let mut want = doc(&["a", "new", "b", "c!", "d", "end"]);
        want.look.theme = "ocean".into();
        want.look.x.half_spaces = true;
        if let Block::Paragraph(p) = &mut want.blocks[0] {
            p.drop_cap = 3;
        }
        let kept = difference(read.clone(), want.clone()).expect("a difference");
        let mut back = read.clone();
        restore(&mut back, &kept);
        assert_eq!(back, want);
        assert!(difference(want.clone(), want).is_none());
    }

    #[test]
    fn what_another_program_changed_stays() {
        let read = doc(&["a", "b", "c"]);
        let mut want = read.clone();
        for b in &mut want.blocks {
            if let Block::Paragraph(p) = b {
                p.drop_cap = 2;
            }
        }
        want.look.theme = "ocean".into();
        want.meta.subject = "mine".into();
        let kept = difference(read, want).expect("a difference");
        // A line was put in, one was changed, and the subject is another one.
        let mut other = doc(&["first", "a", "b changed", "c"]);
        other.meta.subject = "theirs".into();
        restore(&mut other, &kept);
        let caps: Vec<u8> = other.paragraphs().iter().map(|p| p.drop_cap).collect();
        assert_eq!((caps, other.look.theme.as_str(), other.meta.subject.as_str()), (vec![0, 2, 0, 2], "ocean", "theirs"));
        // Nonsense changes nothing.
        let same = other.clone();
        restore(&mut other, b"nonsense");
        assert_eq!(other, same);
    }

    #[test]
    fn files_are_not_said_twice() {
        let long = format!("data:image/png;base64,{}", "A7x".repeat(4000));
        let picture = |alt: &str| Document { blocks: vec![Block::Paragraph(crate::model::Paragraph::styled("p", vec![Inline::Image(crate::model::Image { src: long.clone(), alt: alt.into(), ..Default::default() })])), Block::para("p", alt)], ..Document::new() };
        let (read, mut want) = (picture(""), picture("x"));
        want.blocks.insert(1, want.blocks[0].clone());
        let kept = difference(read.clone(), want.clone()).expect("a difference");
        assert!(kept.len() < 600, "{}", kept.len());
        let mut back = read;
        restore(&mut back, &kept);
        assert_eq!(back, want);
    }
}
