//! Issues: things to talk about, each with the elements and the view it is about, and BCF files to
//! pass them to other programs (a ZIP with XML, version 2.1).
use crate::cloud::{base64, unbase64};
use crate::export::guid;
use crate::mesh::V3;
use crate::model::*;
use serde::{Deserialize, Serialize};
use std::fmt::Write;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Issue {
    pub guid: String,
    pub title: String,
    pub text: String,
    /// open or closed
    pub status: String,
    pub priority: String,
    pub author: String,
    pub to: String,
    /// 2026-01-31T12:00:00Z
    pub date: String,
    pub comments: Vec<Comment>,
    pub ids: Vec<Id>,
    /// Where the camera stands and where it looks (mm), and its angle.
    pub eye: Option<V3>,
    pub look: Option<V3>,
    pub fov: f64,
    /// PNG, base64
    pub picture: String,
}
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Comment {
    pub guid: String,
    pub author: String,
    pub date: String,
    pub text: String,
}

pub fn issues(d: &Doc) -> Vec<Issue> {
    d.info.get("issues").and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or_default()
}

fn esc(t: &str) -> String {
    t.chars().filter(|c| !c.is_control() || *c == '\n').collect::<String>().replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}
fn unesc(t: &str) -> String {
    t.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&#10;", "\n").replace("&amp;", "&")
}
/// A guid that depends only on what it is made from.
fn uuid(seed: &str) -> String {
    let mut h = [0xcbf29ce484222325u64, 0x84222325cbf29ce4];
    for b in seed.bytes() {
        h[0] = (h[0] ^ b as u64).wrapping_mul(0x100000001b3);
        h[1] = (h[1] ^ b as u64).wrapping_mul(0x10000000233).rotate_left(5);
    }
    let s = format!("{:016x}{:016x}", h[0], h[1]);
    format!("{}-{}-4{}-a{}-{}", &s[..8], &s[8..12], &s[13..16], &s[17..20], &s[20..32])
}
fn plain_guid(g: &str) -> bool {
    g.len() == 36 && g.chars().all(|c| c.is_ascii_hexdigit() || c == '-')
}

/// The issues with guids where they have none.
pub fn ready(mut list: Vec<Issue>) -> Vec<Issue> {
    for (i, s) in list.iter_mut().enumerate() {
        if !plain_guid(&s.guid) {
            s.guid = uuid(&format!("{i}{}{}{}", s.title, s.date, s.author));
        }
        if s.status.is_empty() {
            s.status = "open".into();
        }
        for (k, c) in s.comments.iter_mut().enumerate() {
            if !plain_guid(&c.guid) {
                c.guid = uuid(&format!("{}{k}{}{}", s.guid, c.text, c.date));
            }
        }
    }
    list
}

pub fn write(d: &Doc) -> Vec<u8> {
    let mut files: Vec<(String, Vec<u8>)> = vec![("bcf.version".into(), b"<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<Version VersionId=\"2.1\"><DetailedVersion>2.1</DetailedVersion></Version>".to_vec())];
    for s in ready(issues(d)) {
        let v = uuid(&format!("{}view", s.guid));
        let mut x = String::from("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<Markup>");
        let _ = write!(x, "<Topic Guid=\"{}\" TopicType=\"Issue\" TopicStatus=\"{}\"><Title>{}</Title>", s.guid, if s.status == "closed" { "Closed" } else { "Open" }, esc(&s.title));
        if !s.priority.is_empty() {
            let _ = write!(x, "<Priority>{}</Priority>", esc(&s.priority));
        }
        let _ = write!(x, "<CreationDate>{}</CreationDate><CreationAuthor>{}</CreationAuthor>", esc(&s.date), esc(&s.author));
        if !s.to.is_empty() {
            let _ = write!(x, "<AssignedTo>{}</AssignedTo>", esc(&s.to));
        }
        let _ = write!(x, "<Description>{}</Description></Topic>", esc(&s.text));
        for c in &s.comments {
            let _ = write!(x, "<Comment Guid=\"{}\"><Date>{}</Date><Author>{}</Author><Comment>{}</Comment></Comment>", c.guid, esc(&c.date), esc(&c.author), esc(&c.text));
        }
        let shot = unbase64(&s.picture).filter(|p| p.starts_with(b"\x89PNG"));
        let _ = write!(x, "<Viewpoints Guid=\"{v}\"><Viewpoint>viewpoint.bcfv</Viewpoint>{}</Viewpoints></Markup>", if shot.is_some() { "<Snapshot>snapshot.png</Snapshot>" } else { "" });
        files.push((format!("{}/markup.bcf", s.guid), x.into_bytes()));
        let mut x = format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<VisualizationInfo Guid=\"{v}\"><Components><Selection>");
        s.ids.iter().filter(|i| d.elems.contains_key(i)).for_each(|i| { let _ = write!(x, "<Component IfcGuid=\"{}\"/>", guid(element_number(*i))); });
        x += "</Selection><Visibility DefaultVisibility=\"true\"/></Components>";
        if let (Some(e), Some(l)) = (s.eye, s.look) {
            let way = crate::mesh::norm(crate::mesh::sub(l, e));
            let right = crate::mesh::norm(crate::mesh::cross(way, [0., 0., 1.]));
            let up = if right == [0.0; 3] { [0., 1., 0.] } else { crate::mesh::cross(right, way) };
            let xyz = |n: &str, v: V3| format!("<{n}><X>{:.6}</X><Y>{:.6}</Y><Z>{:.6}</Z></{n}>", v[0], v[1], v[2]);
            let _ = write!(x, "<PerspectiveCamera>{}{}{}<FieldOfView>{:.1}</FieldOfView></PerspectiveCamera>", xyz("CameraViewPoint", e.map(|v| v / 1000.0)), xyz("CameraDirection", way), xyz("CameraUpVector", up), if s.fov > 1.0 { s.fov } else { 45.0 });
        }
        files.push((format!("{}/viewpoint.bcfv", s.guid), (x + "</VisualizationInfo>").into_bytes()));
        files.extend(shot.map(|p| (format!("{}/snapshot.png", s.guid), p)));
    }
    zip(&files)
}

/// The number of an element from which its IFC guid is made.
pub fn element_number(id: Id) -> u64 {
    100_000 + id as u64
}

fn inner<'a>(x: &'a str, tag: &str) -> Option<&'a str> {
    let mut from = 0;
    loop {
        let i = from + x[from..].find(&format!("<{tag}"))?;
        let after = &x[i + tag.len() + 1..];
        if !after.starts_with(|c: char| c == '>' || c == '/' || c.is_whitespace()) {
            from = i + 1;
            continue;
        }
        let open = after.find('>')?;
        if after[..open].ends_with('/') {
            return Some("");
        }
        let body = &after[open + 1..];
        return Some(&body[..body.find(&format!("</{tag}>"))?]);
    }
}
fn value(x: &str, tag: &str) -> String {
    inner(x, tag).map(|t| unesc(t.trim())).unwrap_or_default()
}
fn attr(x: &str, tag: &str, name: &str) -> String {
    let Some(i) = x.find(&format!("<{tag} ")) else { return String::new() };
    let head = &x[i..i + x[i..].find('>').unwrap_or(0)];
    head.find(&format!(" {name}=\"")).map(|k| &head[k + name.len() + 3..]).and_then(|t| t.split('"').next()).map(unesc).unwrap_or_default()
}

/// The issues of a BCF file; elements are found again by their guids.
pub fn read(d: &Doc, b: &[u8]) -> Result<Vec<Issue>, String> {
    let files = unzip(b)?;
    let get = |n: &str| files.iter().find(|f| f.0 == n).map(|f| f.1.as_slice());
    let known: std::collections::HashMap<String, Id> = d.elems.keys().map(|i| (guid(element_number(*i)), *i)).collect();
    let mut out = vec![];
    for (name, body) in files.iter().filter(|f| f.0.ends_with("/markup.bcf")) {
        let x = String::from_utf8_lossy(body);
        let dir = &name[..name.len() - "markup.bcf".len()];
        let topic = inner(&x, "Topic").ok_or("a topic is broken")?;
        let mut s = Issue { guid: attr(&x, "Topic", "Guid"), title: value(topic, "Title"), text: value(topic, "Description"), priority: value(topic, "Priority"), author: value(topic, "CreationAuthor"), to: value(topic, "AssignedTo"), date: value(topic, "CreationDate"), ..Default::default() };
        s.status = if ["closed", "resolved", "done"].contains(&attr(&x, "Topic", "TopicStatus").to_lowercase().as_str()) { "closed" } else { "open" }.into();
        // Comments hold an element of the same name.
        for c in x.split("<Comment ").skip(1) {
            let c = format!("<Comment {c}");
            s.comments.push(Comment { guid: attr(&c, "Comment", "Guid"), author: value(&c, "Author"), date: value(&c, "Date"), text: c.find("<Comment>").map(|i| value(&c[i..], "Comment")).unwrap_or_default() });
        }
        let view = Some(value(&x, "Viewpoint")).filter(|v| !v.is_empty()).unwrap_or("viewpoint.bcfv".into());
        if let Some(v) = get(&format!("{dir}{view}")) {
            let v = String::from_utf8_lossy(v);
            s.ids = v.split("IfcGuid=\"").skip(1).filter_map(|t| known.get(t.split('"').next()?).copied()).collect();
            if let Some(c) = inner(&v, "PerspectiveCamera") {
                let xyz = |n: &str| { let t = inner(c, n)?; Some([value(t, "X").parse::<f64>().ok()?, value(t, "Y").parse().ok()?, value(t, "Z").parse().ok()?]) };
                if let (Some(e), Some(w)) = (xyz("CameraViewPoint"), xyz("CameraDirection")) {
                    let e = e.map(|v| v * 1000.0);
                    (s.eye, s.look) = (Some(e), Some([0, 1, 2].map(|k| e[k] + w[k] * 10_000.0)));
                }
                s.fov = value(c, "FieldOfView").parse().unwrap_or(45.0);
            }
        }
        let shot = Some(value(&x, "Snapshot")).filter(|v| !v.is_empty()).unwrap_or("snapshot.png".into());
        s.picture = get(&format!("{dir}{shot}")).filter(|p| p.starts_with(b"\x89PNG") && p.len() < 8_000_000).map(base64).unwrap_or_default();
        out.push(s);
    }
    Ok(ready(out))
}

fn crc(b: &[u8]) -> u32 {
    let mut c = !0u32;
    for x in b {
        c ^= *x as u32;
        for _ in 0..8 {
            c = if c & 1 == 1 { c >> 1 ^ 0xedb88320 } else { c >> 1 };
        }
    }
    !c
}

/// Files in a ZIP, as they are.
pub fn zip(files: &[(String, Vec<u8>)]) -> Vec<u8> {
    let (mut out, mut list) = (vec![], vec![]);
    for (name, body) in files {
        let at = out.len() as u32;
        let mut h = vec![];
        [20u16, 0x800, 0, 0, 0x21].iter().for_each(|v| h.extend(v.to_le_bytes()));
        [crc(body), body.len() as u32, body.len() as u32].iter().for_each(|v| h.extend(v.to_le_bytes()));
        h.extend((name.len() as u16).to_le_bytes());
        h.extend([0, 0]);
        out.extend(b"PK\x03\x04");
        out.extend(&h);
        out.extend(name.as_bytes());
        out.extend(body);
        list.extend(b"PK\x01\x02\x14\x00");
        list.extend(&h);
        list.extend([0u8; 10]);
        list.extend(at.to_le_bytes());
        list.extend(name.as_bytes());
    }
    let (at, n) = (out.len() as u32, files.len() as u16);
    let size = list.len() as u32;
    out.extend(list);
    out.extend(b"PK\x05\x06\0\0\0\0");
    [n, n].iter().for_each(|v| out.extend(v.to_le_bytes()));
    [size, at].iter().for_each(|v| out.extend(v.to_le_bytes()));
    out.extend([0, 0]);
    out
}

pub fn unzip(b: &[u8]) -> Result<Vec<(String, Vec<u8>)>, String> {
    let bad = || "the ZIP file is broken".to_string();
    let u16at = |o: usize| b.get(o..o + 2).map(|s| u16::from_le_bytes([s[0], s[1]]) as usize).ok_or_else(bad);
    let u32at = |o: usize| b.get(o..o + 4).map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]) as usize).ok_or_else(bad);
    let end = b.windows(4).rposition(|w| w == b"PK\x05\x06").ok_or("this is not a ZIP file")?;
    let (n, mut o) = (u16at(end + 10)?, u32at(end + 16)?);
    let (mut out, mut all) = (vec![], 0usize);
    for _ in 0..n {
        if b.get(o..o + 4) != Some(b"PK\x01\x02") {
            return Err(bad());
        }
        let (how, size, full, nl, xl, cl, at) = (u16at(o + 10)?, u32at(o + 20)?, u32at(o + 24)?, u16at(o + 28)?, u16at(o + 30)?, u16at(o + 32)?, u32at(o + 42)?);
        let name = String::from_utf8_lossy(b.get(o + 46..o + 46 + nl).ok_or_else(bad)?).replace('\\', "/");
        let from = at + 30 + u16at(at + 26)? + u16at(at + 28)?;
        let raw = b.get(from..from + size).ok_or_else(bad)?;
        all += full;
        if all > 300_000_000 {
            return Err("the ZIP file is too big".into());
        }
        out.push((name, match how { 0 => raw.to_vec(), 8 => inflate(raw, full).ok_or_else(bad)?, _ => return Err("this kind of ZIP file is not read".into()) }));
        o += 46 + nl + xl + cl;
    }
    Ok(out)
}

/// Unpacks DEFLATE (RFC 1951); never more than `most` bytes.
fn inflate(b: &[u8], most: usize) -> Option<Vec<u8>> {
    let mut pos = 0usize;
    let bit = |pos: &mut usize| { let v = b.get(*pos / 8)? >> (*pos % 8) & 1; *pos += 1; Some(v as usize) };
    let bits = |pos: &mut usize, n: usize| { let mut v = 0; for i in 0..n { v |= bit(pos)? << i; } Some(v) };
    // Codes of each length, and the symbols in order.
    let table = |l: &[u8]| { let mut c = [0usize; 16]; l.iter().for_each(|x| c[*x as usize] += 1); c[0] = 0; let mut s: Vec<(u8, usize)> = l.iter().enumerate().filter(|x| *x.1 > 0).map(|(i, x)| (*x, i)).collect(); s.sort(); (c, s.into_iter().map(|x| x.1).collect::<Vec<_>>()) };
    let read = |pos: &mut usize, t: &([usize; 16], Vec<usize>)| { let (mut code, mut first, mut at) = (0, 0, 0); for l in 1..16 { code |= bit(pos)?; let n = t.0[l]; if code < first + n { return t.1.get(at + code - first).copied(); } at += n; first = (first + n) << 1; code <<= 1; } None };
    const LEN: [usize; 29] = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
    const FAR: [usize; 30] = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
    let mut out: Vec<u8> = vec![];
    loop {
        let last = bit(&mut pos)?;
        let (lit, dist) = match bits(&mut pos, 2)? {
            0 => {
                pos = pos.div_ceil(8) * 8;
                let n = bits(&mut pos, 16)?;
                pos += 16;
                out.extend(b.get(pos / 8..pos / 8 + n)?);
                pos += n * 8;
                if out.len() > most { return None; }
                if last == 1 { return Some(out); }
                continue;
            }
            1 => (table(&(0..288).map(|i| match i { 0..=143 => 8, 144..=255 => 9, 256..=279 => 7, _ => 8 }).collect::<Vec<u8>>()), table(&[5; 30])),
            2 => {
                let (nl, nd, nc) = (bits(&mut pos, 5)? + 257, bits(&mut pos, 5)? + 1, bits(&mut pos, 4)? + 4);
                let mut c = [0u8; 19];
                for i in [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15].iter().take(nc) {
                    c[*i] = bits(&mut pos, 3)? as u8;
                }
                let t = table(&c);
                let mut l: Vec<u8> = vec![];
                while l.len() < nl + nd {
                    match read(&mut pos, &t)? {
                        16 => { let v = *l.last()?; let n = 3 + bits(&mut pos, 2)?; l.extend(std::iter::repeat_n(v, n)); }
                        17 => { let n = 3 + bits(&mut pos, 3)?; l.extend(std::iter::repeat_n(0, n)); }
                        18 => { let n = 11 + bits(&mut pos, 7)?; l.extend(std::iter::repeat_n(0, n)); }
                        v => l.push(v as u8),
                    }
                }
                (table(&l[..nl]), table(&l[nl..nl + nd]))
            }
            _ => return None,
        };
        loop {
            match read(&mut pos, &lit)? {
                256 => break,
                v @ 0..=255 => out.push(v as u8),
                v => {
                    let v = v - 257;
                    let n = *LEN.get(v)? + bits(&mut pos, if !(8..28).contains(&v) { 0 } else { v / 4 - 1 })?;
                    let f = read(&mut pos, &dist)?;
                    let f = *FAR.get(f)? + bits(&mut pos, if f < 4 { 0 } else { f / 2 - 1 })?;
                    let from = out.len().checked_sub(f)?;
                    (0..n).for_each(|i| out.push(out[from + i]));
                }
            }
            if out.len() > most { return None; }
        }
        if last == 1 {
            return Some(out);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geom::p2;
    use serde_json::json;

    #[test]
    fn issues_travel_in_bcf() {
        let mut d = Doc::default();
        let w = d.add(Elem { cat: "wall".into(), ty: "w-core".into(), level: 1, path: vec![p2(0., 0.), p2(5000., 0.)], ..Default::default() });
        d.info.insert("issues".into(), json!([{"title": "문 <폭> & 높이", "text": "두 줄\n입니다", "author": "A", "to": "B", "date": "2026-12-01T09:00:00Z", "ids": [w], "eye": [1000., 2000., 3000.], "look": [1000., 2000., 0.], "fov": 50, "comments": [{"author": "C", "date": "2026-12-02T09:00:00Z", "text": "확인"}], "picture": base64(b"\x89PNG....")}, {"title": "b", "status": "closed"}]));
        let file = write(&d);
        let back = read(&d, &file).unwrap();
        let a = back.iter().find(|i| i.title != "b").unwrap();
        assert_eq!((a.title.as_str(), a.text.as_str(), &a.ids[..], a.comments[0].text.as_str(), a.comments[0].author.as_str(), a.to.as_str()), ("문 <폭> & 높이", "두 줄\n입니다", &[w][..], "확인", "C", "B"));
        assert_eq!((a.eye, a.look.unwrap()[2] < 0., a.picture.as_str()), (Some([1000., 2000., 3000.]), true, base64(b"\x89PNG....").as_str()));
        assert_eq!(back.iter().find(|i| i.title == "b").unwrap().status, "closed");
        // The guid is the one the IFC file has.
        assert!(crate::export::ifc(&d).contains(&guid(element_number(w))));
        assert!(read(&d, b"nothing").is_err());
    }

    #[test]
    fn packed_files_open() {
        // "hello hello hello hello\n" packed by zlib, with fixed codes.
        let fixed = [0xcb, 0x48, 0xcd, 0xc9, 0xc9, 0x57, 0xc8, 0x40, 0x27, 0xb9, 0x00];
        assert_eq!(inflate(&fixed, 1000).as_deref(), Some(&b"hello hello hello hello\n"[..]));
        assert_eq!(inflate(&fixed, 10), None);
        for n in 0..fixed.len() {
            assert_eq!(inflate(&fixed[..n], 1000), None);
        }
        let z = zip(&[("a/ㄱ.txt".into(), b"one".to_vec()), ("b".into(), vec![])]);
        assert_eq!(unzip(&z).unwrap(), [("a/ㄱ.txt".to_string(), b"one".to_vec()), ("b".to_string(), vec![])]);
    }
}
