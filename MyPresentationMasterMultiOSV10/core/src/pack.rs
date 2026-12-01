//! `.myspeech` files: a zip with `mimetype` (first, stored), `document.json`, `media/<id>`
//! and an optional `thumbnail.png` (bundle media id `__thumb`).
//! Media ids are percent-encoded in entry names when they contain characters unsafe in paths.

use crate::bundle::{Bundle, MediaEntry};
use crate::zip::{self, ZipWriter};

pub const MIMETYPE: &str = "application/x-myspeech";
pub const THUMB_ID: &str = "__thumb";

fn enc_id(id: &str) -> String {
    let mut o = String::new();
    for b in id.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.@~+".contains(&b) {
            o.push(b as char);
        } else {
            o.push_str(&format!("%{b:02X}"));
        }
    }
    if o == "." || o == ".." {
        o = o.replace('.', "%2E");
    }
    o
}

fn dec_id(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            let hex = |c: u8| (c as char).to_digit(16);
            if let (Some(h), Some(l)) = (hex(b[i + 1]), hex(b[i + 2])) {
                out.push((h * 16 + l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Already-compressed formats are stored as they are.
fn worth_compressing(mime: &str) -> bool {
    !(mime.starts_with("video/")
        || mime.starts_with("audio/")
        || matches!(mime, "image/png" | "image/jpeg" | "image/gif" | "image/webp" | "image/avif" | "application/zip"))
}

pub fn pack(b: &Bundle) -> Result<Vec<u8>, String> {
    let doc: serde_json::Value = serde_json::from_str(&b.json).map_err(|e| format!("document JSON is invalid: {e}"))?;
    if !doc.is_object() {
        return Err("document JSON must be an object".into());
    }
    let mut z = ZipWriter::new();
    z.add("mimetype", MIMETYPE.as_bytes(), false)?;
    z.add("document.json", b.json.as_bytes(), true)?;
    for m in &b.media {
        if m.id == THUMB_ID {
            z.add("thumbnail.png", &m.data, false)?;
        } else {
            z.add(&format!("media/{}", enc_id(&m.id)), &m.data, worth_compressing(&m.mime))?;
        }
    }
    z.finish()
}

pub fn unpack(data: &[u8]) -> Result<Bundle, String> {
    let z = zip::read(data).map_err(|e| format!("not a MySpeechMaster file: {e}"))?;
    if let Some(mt) = z.get("mimetype") {
        let mt = String::from_utf8_lossy(mt);
        if mt.trim() != MIMETYPE {
            return Err(format!("not a MySpeechMaster file (mimetype {})", mt.trim()));
        }
    }
    let json_bytes = z.get("document.json").ok_or("not a MySpeechMaster file (document.json is missing)")?;
    let json = String::from_utf8(json_bytes.to_vec()).map_err(|_| "document.json is not UTF-8".to_string())?;
    let doc: serde_json::Value = serde_json::from_str(&json).map_err(|e| format!("document.json is invalid: {e}"))?;
    let mut media = Vec::new();
    for (name, bytes) in &z.entries {
        if let Some(rest) = name.strip_prefix("media/") {
            if rest.is_empty() {
                continue;
            }
            let id = dec_id(rest);
            let mime = doc
                .get("media")
                .and_then(|m| m.get(&id))
                .and_then(|m| m.get("mime"))
                .and_then(|m| m.as_str())
                .unwrap_or("application/octet-stream")
                .to_string();
            media.push(MediaEntry { id, mime, data: bytes.clone() });
        } else if name == "thumbnail.png" {
            media.push(MediaEntry { id: THUMB_ID.into(), mime: "image/png".into(), data: bytes.clone() });
        }
    }
    Ok(Bundle { json, media })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn id_encoding_round_trips() {
        for id in ["m1", "a/b", "한글", "..", "x%y"] {
            assert_eq!(dec_id(&enc_id(id)), id);
        }
    }
}
