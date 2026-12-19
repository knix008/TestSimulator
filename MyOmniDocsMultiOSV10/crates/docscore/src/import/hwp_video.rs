//! Films of the HWP family: a picture stands for one on the page; the film is a file of the document, one
//! beside it, or one on the web (its address or the piece of a page that shows it).

use crate::drawx::{r2, VideoX};
use crate::util;

/// A film's kind and the ending of its name, from its first bytes or its name.
pub fn kind(bytes: &[u8], name: &str) -> (&'static str, &'static str) {
    let named = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    let of = |ext: &str| match ext {
        "mp4" | "m4v" => Some(("video/mp4", "mp4")),
        "mov" => Some(("video/quicktime", "mov")),
        "webm" => Some(("video/webm", "webm")),
        "mkv" => Some(("video/x-matroska", "mkv")),
        "ogv" => Some(("video/ogg", "ogv")),
        "avi" => Some(("video/x-msvideo", "avi")),
        "wmv" | "asf" => Some(("video/x-ms-wmv", "wmv")),
        "mpg" | "mpeg" => Some(("video/mpeg", "mpg")),
        "mp3" => Some(("audio/mpeg", "mp3")),
        _ => None,
    };
    if bytes.get(4..8) == Some(b"ftyp") {
        return of(if bytes.get(8..12) == Some(b"qt  ") { "mov" } else { "mp4" }).unwrap_or(("video/mp4", "mp4"));
    }
    let by = if bytes.starts_with(&[0x1A, 0x45, 0xDF, 0xA3]) {
        of(if named == "mkv" { "mkv" } else { "webm" })
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"AVI ") {
        of("avi")
    } else if bytes.starts_with(&[0x30, 0x26, 0xB2, 0x75]) {
        of("wmv")
    } else if bytes.starts_with(&[0, 0, 1, 0xBA]) || bytes.starts_with(&[0, 0, 1, 0xB3]) {
        of("mpg")
    } else if bytes.starts_with(b"OggS") {
        of("ogv")
    } else {
        of(&named)
    };
    by.unwrap_or(("application/octet-stream", "bin"))
}

/// The film of a file of the document.
pub fn held(bytes: &[u8], name: &str) -> VideoX {
    let (mime, ext) = kind(bytes, name);
    VideoX { src: util::data_url(bytes, name).replacen("data:application/octet-stream;", &format!("data:{mime};"), 1), name: format!("video.{ext}"), ..Default::default() }
}

/// The film a piece of a web page shows.
pub fn on_web(code: &str) -> VideoX {
    let at = code.split("src=").nth(1).map(|s| s.trim_start_matches(['"', '\''])).and_then(|s| s.split(['"', '\'', ' ', '>']).next()).unwrap_or(code).trim();
    let src = if at.starts_with("//") { format!("https:{at}") } else { at.to_string() };
    VideoX { src: if src.starts_with("http://") || src.starts_with("https://") { src } else { String::new() }, web: true, code: code.trim().into(), ..Default::default() }
}

/// What stands for a film without a picture of its own.
pub fn picture((w, h): (f64, f64)) -> String {
    let (w, h) = (r2(w.max(16.0)), r2(h.max(16.0)));
    let (x, y, r) = (w / 2.0, h / 2.0, w.min(h) * 0.18);
    let svg = format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" width="{w}pt" height="{h}pt" viewBox="0 0 {w} {h}"><rect width="{w}" height="{h}" fill="#2b2f36"/><circle cx="{0}" cy="{1}" r="{2}" fill="#ffffff" fill-opacity="0.9"/><path d="M{3} {4}L{5} {1}L{3} {6}Z" fill="#2b2f36"/></svg>"##,
        r2(x),
        r2(y),
        r2(r * 1.5),
        r2(x - r * 0.45),
        r2(y - r * 0.8),
        r2(x + r * 0.85),
        r2(y + r * 0.8)
    );
    util::data_url(svg.as_bytes(), "video.svg")
}

/// The binary format's record: kind (0 a file, 1 the web), the film's file or its piece of a page, the picture's file.
pub fn record(d: &[u8]) -> (String, String, String) {
    let n = |at: usize| d.get(at..at + 2).map_or(0, |b| u16::from_le_bytes([b[0], b[1]]));
    if n(0) == 1 {
        let units: Vec<u16> = (0..usize::from(n(4))).map(|k| n(6 + k * 2)).collect();
        return (String::from_utf16_lossy(&units), String::new(), n(6 + units.len() * 2).to_string());
    }
    // (The two numbers take two or four bytes each.)
    (String::new(), n(4).to_string(), n(if d.len() >= 12 { 8 } else { 6 }).to_string())
}

/// The same record of a film.
pub fn recorded(film: &VideoX, file: u16, picture: u16) -> Vec<u8> {
    let mut out = u32::from(film.web).to_le_bytes().to_vec();
    if film.web {
        let code: Vec<u16> = if film.code.is_empty() { &film.src } else { &film.code }.encode_utf16().take(u16::MAX.into()).collect();
        out.extend((code.len() as u16).to_le_bytes());
        out.extend(code.iter().flat_map(|u| u.to_le_bytes()));
    } else {
        out.extend(file.to_le_bytes());
    }
    out.extend(picture.to_le_bytes());
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn films_by_their_bytes_and_on_the_web() {
        assert_eq!(kind(b"\0\0\0\x18ftypmp42", ""), ("video/mp4", "mp4"));
        assert_eq!(kind(b"", "a.AVI"), ("video/x-msvideo", "avi"));
        let v = on_web(r#"<iframe width="5" src="//example.org/embed/1?a=b" allowfullscreen></iframe>"#);
        assert_eq!((v.src.as_str(), v.web), ("https://example.org/embed/1?a=b", true));
        assert!(held(b"\0\0\0\x18ftypmp42", "BIN1.mp4").src.starts_with("data:video/mp4;base64,"));
        assert_eq!(record(&[0, 0, 0, 0, 3, 0, 4, 0]), (String::new(), "3".into(), "4".into()));
        assert_eq!(record(&recorded(&v, 0, 7)), (v.code.clone(), String::new(), "7".into()));
    }
}
