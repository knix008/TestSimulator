//! MyDesigner's own file format, .mdsn: a ZIP package holding
//!   mimetype        "application/x-mydesigner" — first and stored, so the file identifies itself
//!   manifest.json   {"app": "MyDesigner", "format": 1, "pages": n}
//!   design.json     the design (model.rs), every picture replaced by its path
//!   media/…         the pictures as files (identical pictures are kept once)
//! Nothing is lost: what the editor holds is what comes back.

use crate::model;
use crate::util::{self, ZipIn, ZipOut};
use serde_json::Value;
use std::collections::HashMap;

pub const MIME: &str = "application/x-mydesigner";

/// Is this a .mdsn package?
pub fn is_mdsn(zip: &mut ZipIn) -> bool {
    zip.text("mimetype").is_some_and(|m| m.trim() == MIME)
}

/// Every string field named `src` anywhere in the value (pictures, frames, page backgrounds as
/// `image`, nested groups alike).
fn each_src(value: &mut Value, f: &mut dyn FnMut(&mut String)) {
    match value {
        Value::Object(map) => {
            for (key, v) in map.iter_mut() {
                match v {
                    Value::String(s) if key == "src" || key == "image" || key == "poster" => f(s),
                    _ => each_src(v, f),
                }
            }
        }
        Value::Array(items) => {
            for v in items {
                each_src(v, f);
            }
        }
        _ => {}
    }
}

pub fn write(design: &Value) -> util::Result<Vec<u8>> {
    let mut value = design.clone();
    let mut media: Vec<(String, Vec<u8>)> = Vec::new();
    let mut seen: HashMap<Vec<u8>, String> = HashMap::new();
    each_src(&mut value, &mut |src| {
        let Some((mime, bytes)) = util::parse_data_url(src) else { return };
        let path = seen
            .entry(bytes.clone())
            .or_insert_with(|| {
                // Pictures keep their old names; videos and sounds are named for what they are.
                let kind = ["video", "audio"].into_iter().find(|k| mime.starts_with(&format!("{k}/"))).unwrap_or("image");
                let path = format!("media/{kind}{}.{}", media.len() + 1, util::extension_of_mime(&mime));
                media.push((path.clone(), bytes));
                path
            })
            .clone();
        *src = path;
    });
    let pages = value.get("pages").and_then(Value::as_array).map_or(0, Vec::len);
    let mut zip = ZipOut::new();
    zip.add("mimetype", MIME.as_bytes(), true)?;
    zip.add_text("manifest.json", &serde_json::json!({ "app": "MyDesigner", "format": model::FORMAT, "pages": pages }).to_string())?;
    zip.add_text("design.json", &serde_json::to_string(&value).map_err(|e| e.to_string())?)?;
    for (path, bytes) in &media {
        // Pictures are compressed already.
        zip.add(path, bytes, true)?;
    }
    zip.finish()
}

pub fn read(bytes: &[u8]) -> util::Result<Value> {
    let mut zip = ZipIn::open(bytes)?;
    if !is_mdsn(&mut zip) {
        return Err("not a MyDesigner design (.mdsn)".into());
    }
    if let Some(manifest) = zip.text("manifest.json") {
        let format = serde_json::from_str::<Value>(&manifest).ok().and_then(|m| m.get("format").and_then(Value::as_u64)).unwrap_or(model::FORMAT);
        if format > model::FORMAT {
            return Err(format!("this design was saved by a newer MyDesigner (format {format}); please update MyDesigner"));
        }
    }
    let text = zip.text("design.json").ok_or("the design is damaged: no design.json")?;
    let mut value: Value = serde_json::from_str(&text).map_err(|e| format!("the design is damaged: {e}"))?;
    each_src(&mut value, &mut |src| {
        if src.starts_with("media/") {
            if let Some(bytes) = zip.bytes(src) {
                *src = util::data_url(&bytes, src);
            }
        }
    });
    Ok(model::normalize(value))
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine;
    use serde_json::json;

    const PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==";

    #[test]
    fn round_trip_keeps_everything_and_stores_pictures_once() {
        let mut d = model::new_design(1080.0, 1080.0, "px", "instagramPost", "Test");
        d["pages"][0]["elements"] = json!([
            { "id": "a", "type": "image", "src": PNG, "x": 1, "y": 2, "w": 3, "h": 4, "rot": 0, "opacity": 1, "custom": { "kept": true } },
            { "id": "b", "type": "frame", "src": PNG, "x": 1, "y": 2, "w": 3, "h": 4, "rot": 0, "opacity": 1 },
        ]);
        d["pages"][0]["background"]["image"] = json!(PNG);
        let bytes = write(&d).unwrap();
        let mut zip = ZipIn::open(&bytes).unwrap();
        assert!(is_mdsn(&mut zip));
        assert_eq!(zip.names().iter().filter(|n| n.starts_with("media/")).count(), 1);
        let back = read(&bytes).unwrap();
        assert_eq!(back, model::normalize(d));
    }

    #[test]
    fn videos_their_posters_and_the_background_sound_round_trip() {
        let mp4 = format!("data:video/mp4;base64,{}", base64::engine::general_purpose::STANDARD.encode(b"\0\0\0\x18ftypmp42video"));
        let wav = format!("data:audio/wav;base64,{}", base64::engine::general_purpose::STANDARD.encode(b"RIFF\x04\0\0\0WAVEsound"));
        let design = json!({
            "width": 100, "height": 100, "audio": { "src": wav, "name": "a.wav", "loop": true },
            "pages": [{ "id": "p", "elements": [{ "id": "v", "type": "video", "src": mp4, "poster": PNG, "x": 0, "y": 0, "w": 10, "h": 10 }] }],
        });
        let bytes = write(&design).unwrap();
        let zip = ZipIn::open(&bytes).unwrap();
        let names = zip.names();
        assert!(names.iter().any(|n| n.starts_with("media/video") && n.ends_with(".mp4")), "{names:?}");
        assert!(names.iter().any(|n| n.starts_with("media/audio") && n.ends_with(".wav")), "{names:?}");
        assert!(names.iter().any(|n| n.starts_with("media/image") && n.ends_with(".png")), "{names:?}");
        let back = read(&bytes).unwrap();
        let el = &back["pages"][0]["elements"][0];
        assert_eq!(el["src"], mp4);
        assert_eq!(el["poster"], PNG);
        assert_eq!(back["audio"]["src"], wav);
    }

    #[test]
    fn newer_format_is_refused() {
        let mut zip = ZipOut::new();
        zip.add("mimetype", MIME.as_bytes(), true).unwrap();
        zip.add_text("manifest.json", r#"{"format": 99}"#).unwrap();
        zip.add_text("design.json", "{}").unwrap();
        let err = read(&zip.finish().unwrap()).unwrap_err();
        assert!(err.contains("newer"), "{err}");
    }
}
