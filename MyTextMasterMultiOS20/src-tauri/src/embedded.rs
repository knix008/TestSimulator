//! Pictures embedded in a Markdown / HTML file (data:image/png;base64,…). One such picture is a
//! single line of up to many million characters, which no editor handles well. They are taken out
//! when a file is read: the text has a short name instead (embedded-image/<hash>.png), the picture
//! is kept here and shown by the embedded: protocol. Wherever text leaves the program (saving,
//! exporting, the clipboard) the names become the same data again, character for character.
use base64::{engine::general_purpose::STANDARD, Engine};
use sha2::{Digest, Sha256};
use crate::job::Job;
use std::collections::HashMap;
use std::sync::{Arc, LazyLock, Mutex, MutexGuard};

/// How a name looks in the text (src/platform/native.js knows it too).
const FOLDER: &str = "embedded-image/";
const START: &str = "data:image/";
/// Shorter pictures stay in the text.
const SMALLEST: usize = 4096;

pub struct Picture {
    /// "data:image/png;base64,"
    head: String,
    pub bytes: Vec<u8>,
}

impl Picture {
    pub fn mime(&self) -> &str {
        self.head["data:".len()..].split([';', ',']).next().unwrap_or("image/png")
    }
}

static PICTURES: LazyLock<Mutex<HashMap<String, Arc<Picture>>>> = LazyLock::new(Mutex::default);

fn pictures() -> MutexGuard<'static, HashMap<String, Arc<Picture>>> {
    PICTURES.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// The picture of a name ("<hash>.png").
pub fn get(name: &str) -> Option<Arc<Picture>> {
    pictures().get(name).cloned()
}

pub fn clear() {
    pictures().clear();
}

/// The text with its embedded pictures replaced by names. `known`: only those already kept
/// (pasting a part of an open document); others stay as they are.
pub fn take(text: String, known: bool, job: &Job) -> Result<String, String> {
    if text.len() < SMALLEST || !text.contains(START) {
        return Ok(text);
    }
    let mut out = String::new();
    let mut done = 0;
    let mut at = 0;
    while let Some(found) = text[at..].find(START) {
        let start = at + found;
        job.check()?;
        job.step(400, 1000, start as u64, text.len() as u64);
        at = start + START.len();
        let Some((head, data)) = parts(&text[start..]) else { continue };
        if data.len() < SMALLEST {
            continue;
        }
        let end = start + head.len() + data.len();
        at = end;
        // Only what comes back exactly the same.
        let Ok(bytes) = STANDARD.decode(data) else { continue };
        let mut hash = Sha256::new();
        hash.update(head);
        hash.update(&bytes);
        let hash: String = hash.finalize().iter().take(8).map(|b| format!("{b:02x}")).collect();
        let kind: String = head[START.len()..].chars().take_while(char::is_ascii_alphanumeric).collect();
        let name = format!("{hash}.{}", if kind == "jpeg" { "jpg" } else { &kind });
        if known && get(&name).is_none() {
            continue;
        }
        pictures().entry(name.clone()).or_insert_with(|| Arc::new(Picture { head: head.to_string(), bytes }));
        out.push_str(&text[done..start]);
        out.push_str(FOLDER);
        out.push_str(&name);
        done = end;
    }
    if done == 0 {
        return Ok(text);
    }
    out.push_str(&text[done..]);
    Ok(out)
}

/// "data:image/png;base64," and the characters after it, when the text starts with such an address.
fn parts(text: &str) -> Option<(&str, &str)> {
    let comma = text.bytes().take(200).position(|b| b == b',')?;
    let head = &text[..=comma];
    if !head.ends_with(";base64,") || !head.bytes().all(|b| b.is_ascii_alphanumeric() || b":/;,=+.-".contains(&b)) {
        return None;
    }
    let rest = &text[comma + 1..];
    let len = rest.bytes().position(|b| !(b.is_ascii_alphanumeric() || b == b'+' || b == b'/' || b == b'=')).unwrap_or(rest.len());
    Some((head, &rest[..len]))
}

/// The text with the names turned into the pictures' data again. Unknown names are ordinary text.
pub fn put_back(text: &str) -> std::borrow::Cow<'_, str> {
    if !text.contains(FOLDER) || pictures().is_empty() {
        return text.into();
    }
    let mut out = String::new();
    let mut done = 0;
    for (start, _) in text.match_indices(FOLDER) {
        let rest = &text[start + FOLDER.len()..];
        let len = rest.bytes().position(|b| !(b.is_ascii_alphanumeric() || b == b'.')).unwrap_or(rest.len());
        // (A full stop after the name is not a part of it.)
        let name = rest[..len].trim_end_matches('.');
        if let Some(picture) = get(name) {
            out.push_str(&text[done..start]);
            out.push_str(&picture.head);
            STANDARD.encode_string(&picture.bytes, &mut out);
            done = start + FOLDER.len() + name.len();
        }
    }
    if done == 0 {
        return text.into();
    }
    out.push_str(&text[done..]);
    out.into()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn picture(seed: u8, len: usize) -> String {
        let bytes: Vec<u8> = (0..len).map(|i| (i as u8).wrapping_mul(31).wrapping_add(seed)).collect();
        format!("data:image/png;base64,{}", STANDARD.encode(bytes))
    }

    // (One test: the pictures are kept for the whole program.)
    #[test]
    fn pictures_leave_the_text_and_come_back_the_same() {
        let (a, b, small) = (picture(1, 9000), picture(2, 10_001), picture(3, 30));
        let jpeg = picture(4, 8000).replace("image/png", "image/jpeg;name=x");
        let broken = format!("{}=A", &a[..a.len() - 2]);
        let all = format!("# 제목\n![그림]({a})\n<img src=\"{b}\">\n![{small}]({a}) {jpeg}\n{broken}\n끝 data:image/ data:image/png;base64,");
        assert_eq!(take(all.clone(), true, &Job::default()).unwrap(), all, "nothing is known yet");
        let short = take(all.clone(), false, &Job::default()).unwrap();
        assert!(short.len() < all.len() - 30_000 && short.contains("![그림](embedded-image/") && short.contains(&small) && short.contains(&broken));
        assert_eq!(short.matches(FOLDER).count(), 4);
        assert_eq!(put_back(&short), all);
        // Known now: pasting it makes the same names.
        assert_eq!(take(all.clone(), true, &Job::default()).unwrap(), short);
        let name = short.split(FOLDER).nth(1).unwrap().split(')').next().unwrap();
        let kept = get(name).unwrap();
        assert_eq!((kept.mime(), kept.bytes.len()), ("image/png", 9000));
        let odd = "embedded-image/0123456789abcdef.png embedded-image/ embedded-image/x";
        assert_eq!(put_back(odd), odd);
        assert_eq!(put_back(&format!("see embedded-image/{name}.")), format!("see {a}."));

        // Through a file: read, changed, written in place.
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.md");
        std::fs::write(&path, &all).unwrap();
        let read = crate::files::read_text_short(&path, None, u64::MAX, &Job::default()).unwrap().unwrap();
        assert_eq!(read.text, short);
        assert_eq!(read.size, all.len() as u64);
        assert!(crate::files::read_text_short(&path, None, 100, &Job::default()).unwrap().is_none());
        // Stopped: the file is as it was, and nothing is left beside it.
        let stopped = Job::default();
        stopped.cancel();
        assert_eq!(crate::files::read_text_short(&path, None, u64::MAX, &stopped).unwrap_err(), crate::job::CANCELLED);
        assert_eq!(crate::files::write_text_job(&path, "x", "utf-8", &stopped).unwrap_err(), crate::job::CANCELLED);
        assert_eq!(std::fs::read_to_string(&path).unwrap(), all);
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
        crate::files::write_text(&path, &put_back(&read.text.replace("제목", "새 제목")), "utf-8").unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), all.replace("제목", "새 제목"));
    }
}
