//! Character encodings (UltraEdit's "Conversions"): reading bytes as text (BOM, UTF-8, UTF-16 without a BOM, then a
//! fallback such as EUC-KR or Windows-1252) and writing text back in an encoding, with or without a BOM, plus the
//! line ending a text uses.
use encoding_rs::Encoding;
use serde_json::{json, Value};

/// (id, label for the menu). Ids are WHATWG labels encoding_rs knows, plus utf-16le/be and utf-8.
pub const ENCODINGS: &[(&str, &str)] = &[
    ("utf-8", "UTF-8"), ("utf-16le", "UTF-16 LE"), ("utf-16be", "UTF-16 BE"), ("euc-kr", "Korean (EUC-KR / CP949)"),
    ("shift_jis", "Japanese (Shift_JIS)"), ("euc-jp", "Japanese (EUC-JP)"), ("iso-2022-jp", "Japanese (ISO-2022-JP)"), ("gbk", "Chinese Simplified (GBK)"),
    ("gb18030", "Chinese (GB18030)"), ("big5", "Chinese Traditional (Big5)"), ("windows-1252", "Western (Windows-1252)"), ("iso-8859-1", "Western (ISO-8859-1)"),
    ("iso-8859-15", "Western (ISO-8859-15)"), ("windows-1250", "Central European (Windows-1250)"), ("iso-8859-2", "Central European (ISO-8859-2)"),
    ("windows-1251", "Cyrillic (Windows-1251)"), ("koi8-r", "Cyrillic (KOI8-R)"), ("koi8-u", "Cyrillic (KOI8-U)"), ("iso-8859-5", "Cyrillic (ISO-8859-5)"),
    ("windows-1253", "Greek (Windows-1253)"), ("iso-8859-7", "Greek (ISO-8859-7)"), ("windows-1254", "Turkish (Windows-1254)"), ("windows-1255", "Hebrew (Windows-1255)"),
    ("windows-1256", "Arabic (Windows-1256)"), ("windows-1257", "Baltic (Windows-1257)"), ("windows-1258", "Vietnamese (Windows-1258)"), ("windows-874", "Thai (Windows-874)"),
    ("ibm866", "DOS Cyrillic (CP866)"), ("macintosh", "Mac Roman"),
];

fn lookup(id: &str) -> Option<&'static Encoding> {
    Encoding::for_label(id.as_bytes())
}

pub fn line_ending(text: &str) -> &'static str {
    let crlf = text.matches("\r\n").count();
    let lf = text.matches('\n').count() - crlf;
    let cr = text.matches('\r').count() - crlf;
    let kinds = (crlf > 0) as u8 + (lf > 0) as u8 + (cr > 0) as u8;
    if kinds > 1 {
        "mixed"
    } else if crlf > 0 {
        "crlf"
    } else if cr > 0 {
        "cr"
    } else if lf > 0 {
        "lf"
    } else {
        "none"
    }
}

/// UTF-16 without a BOM: most of the zero bytes on one side.
fn sniff_utf16(bytes: &[u8]) -> Option<&'static str> {
    let n = bytes.len().min(4096) & !1;
    if n < 4 {
        return None;
    }
    let (mut even, mut odd) = (0, 0);
    for i in (0..n).step_by(2) {
        if bytes[i] == 0 {
            even += 1;
        }
        if bytes[i + 1] == 0 {
            odd += 1;
        }
    }
    let half = n / 2;
    if odd * 10 > half * 4 && even * 20 < half {
        Some("utf-16le")
    } else if even * 10 > half * 4 && odd * 20 < half {
        Some("utf-16be")
    } else {
        None
    }
}

/// Decodes bytes. `encoding` "auto" detects (BOM → UTF-16 sniff → valid UTF-8 → `fallback`).
pub fn decode(bytes: &[u8], encoding: &str, fallback: &str) -> Result<Value, String> {
    let mut bom = false;
    let (enc, body): (&'static Encoding, &[u8]) = if encoding == "auto" || encoding.is_empty() {
        if let Some((e, len)) = Encoding::for_bom(bytes) {
            bom = true;
            (e, &bytes[len..])
        } else if let Some(id) = sniff_utf16(bytes) {
            (lookup(id).unwrap(), bytes)
        } else if std::str::from_utf8(bytes).is_ok() || bytes.is_empty() {
            (encoding_rs::UTF_8, bytes)
        } else {
            // valid UTF-8 apart from a cut multi-byte sequence at the very end still counts as UTF-8
            let cut = bytes.len().saturating_sub(3);
            if bytes.len() > 4 && std::str::from_utf8(&bytes[..cut]).is_ok() && (cut..bytes.len()).any(|i| std::str::from_utf8(&bytes[..i]).is_ok() && bytes[i..].iter().all(|b| *b >= 0x80)) {
                (encoding_rs::UTF_8, bytes)
            } else {
                (lookup(fallback).unwrap_or(encoding_rs::WINDOWS_1252), bytes)
            }
        }
    } else {
        let e = lookup(encoding).ok_or_else(|| format!("unknown encoding {encoding}"))?;
        match Encoding::for_bom(bytes) {
            Some((b, len)) if b == e => {
                bom = true;
                (e, &bytes[len..])
            }
            _ => (e, bytes),
        }
    };
    let (text, had_errors) = enc.decode_without_bom_handling(body);
    let id = enc.name().to_ascii_lowercase();
    let id = match id.as_str() { "utf-16le" | "utf-16be" | "utf-8" => id, _ => id };
    Ok(json!({ "text": text, "encoding": id, "bom": bom, "lossy": had_errors, "lineEnding": line_ending(&text), "binary": crate::search::looks_binary(bytes) && !id.starts_with("utf-16") }))
}

/// Encodes text; `bom` writes the byte-order mark (UTF-8, UTF-16). Characters the encoding lacks become `?`
/// (and `lossy` says so).
pub fn encode(text: &str, encoding: &str, bom: bool) -> Result<(Vec<u8>, bool), String> {
    let e = lookup(encoding).ok_or_else(|| format!("unknown encoding {encoding}"))?;
    let mut out = Vec::with_capacity(text.len() + 4);
    let mut lossy = false;
    if e == encoding_rs::UTF_16LE || e == encoding_rs::UTF_16BE {
        let le = e == encoding_rs::UTF_16LE;
        if bom {
            out.extend_from_slice(if le { &[0xFF, 0xFE] } else { &[0xFE, 0xFF] });
        }
        for u in text.encode_utf16() {
            out.extend_from_slice(&if le { u.to_le_bytes() } else { u.to_be_bytes() });
        }
        return Ok((out, false));
    }
    if e == encoding_rs::UTF_8 {
        if bom {
            out.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
        }
        out.extend_from_slice(text.as_bytes());
        return Ok((out, false));
    }
    let mut enc = e.new_encoder();
    let mut buf = vec![0u8; enc.max_buffer_length_from_utf8_without_replacement(text.len()).unwrap_or(text.len() * 4 + 16)];
    let mut src = text;
    loop {
        let (res, read, written) = enc.encode_from_utf8_without_replacement(src, &mut buf, true);
        out.extend_from_slice(&buf[..written]);
        src = &src[read..];
        match res {
            encoding_rs::EncoderResult::InputEmpty => break,
            encoding_rs::EncoderResult::OutputFull => buf.resize(buf.len() * 2, 0),
            encoding_rs::EncoderResult::Unmappable(_) => {
                lossy = true;
                out.push(b'?');
            }
        }
    }
    Ok((out, lossy))
}

/// Characters of the text the encoding cannot store (the first few).
pub fn unmappable(text: &str, encoding: &str) -> Vec<String> {
    let Some(e) = lookup(encoding) else { return vec![] };
    if e == encoding_rs::UTF_8 || e == encoding_rs::UTF_16LE || e == encoding_rs::UTF_16BE {
        return vec![];
    }
    let mut out = Vec::new();
    for ch in text.chars() {
        if ch.is_ascii() {
            continue;
        }
        let s = ch.to_string();
        let (_, _, bad) = e.encode(&s);
        if bad && !out.contains(&s) {
            out.push(s);
            if out.len() >= 20 {
                break;
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips() {
        for (id, _) in ENCODINGS {
            let text = if id.starts_with("utf") || *id == "gb18030" { "héllo 한글 😀" } else { "hello abc" };
            let (bytes, lossy) = encode(text, id, false).unwrap();
            assert!(!lossy, "{id}");
            let v = decode(&bytes, id, "windows-1252").unwrap();
            assert_eq!(v["text"], text, "{id}");
        }
    }

    #[test]
    fn detection() {
        let (b, _) = encode("가나다 abc", "euc-kr", false).unwrap();
        let v = decode(&b, "auto", "euc-kr").unwrap();
        assert_eq!((v["text"].as_str().unwrap(), v["encoding"].as_str().unwrap()), ("가나다 abc", "euc-kr"));
        let (b, _) = encode("hello\r\nworld", "utf-16le", true).unwrap();
        let v = decode(&b, "auto", "euc-kr").unwrap();
        assert_eq!((v["encoding"].as_str().unwrap(), v["bom"].as_bool().unwrap(), v["lineEnding"].as_str().unwrap()), ("utf-16le", true, "crlf"));
        let (b, _) = encode("hello world", "utf-16be", false).unwrap();
        assert_eq!(decode(&b, "auto", "utf-8").unwrap()["encoding"], "utf-16be");
        assert_eq!(unmappable("a한😀", "windows-1252"), vec!["한".to_string(), "😀".to_string()]);
    }
}
