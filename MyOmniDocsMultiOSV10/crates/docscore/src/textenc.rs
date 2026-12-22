//! Plain text in the encoding and with the line ends the user picks: UTF-8 (with or without the byte
//! order mark), UTF-16 little and big endian, the Korean code page (CP949, a superset of EUC-KR) and the
//! usual others; CR LF, LF or CR. Characters an encoding has no code for become "?" and are counted.

/// The encodings offered: id and the label `encoding_rs` knows (None: written here).
pub const ENCODINGS: [(&str, Option<&str>); 10] = [
    ("utf-8", Some("utf-8")),
    ("utf-16le", None),
    ("utf-16be", None),
    ("cp949", Some("euc-kr")),
    ("shift_jis", Some("shift_jis")),
    ("gb18030", Some("gb18030")),
    ("big5", Some("big5")),
    ("windows-1252", Some("windows-1252")),
    ("iso-8859-1", Some("iso-8859-1")),
    ("utf-8-plain", Some("utf-8")),
];

/// The text encoded: (bytes, characters that had no code).
pub fn encode(text: &str, encoding: &str, bom: bool, eol: &str) -> Result<(Vec<u8>, usize), String> {
    let lines = text.replace("\r\n", "\n").replace('\r', "\n");
    let end = match eol {
        "lf" => "\n",
        "cr" => "\r",
        _ => "\r\n",
    };
    let text = if end == "\n" { lines } else { lines.replace('\n', end) };
    let mut out = Vec::new();
    match encoding {
        "utf-16le" | "utf-16be" => {
            let le = encoding == "utf-16le";
            if bom {
                out.extend_from_slice(if le { &[0xFF, 0xFE] } else { &[0xFE, 0xFF] });
            }
            for u in text.encode_utf16() {
                out.extend_from_slice(&if le { u.to_le_bytes() } else { u.to_be_bytes() });
            }
            Ok((out, 0))
        }
        "utf-8" | "utf-8-plain" | "" => {
            if bom && encoding != "utf-8-plain" {
                out.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
            }
            out.extend_from_slice(text.as_bytes());
            Ok((out, 0))
        }
        other => {
            let label = ENCODINGS.iter().find(|(id, _)| *id == other).and_then(|(_, l)| *l).unwrap_or(other);
            let enc = encoding_rs::Encoding::for_label(label.as_bytes()).ok_or_else(|| format!("unknown encoding: {other}"))?;
            let mut missing = 0;
            let mut buf = [0u8; 8];
            for c in text.chars() {
                let mut one = enc.new_encoder();
                let s = c.encode_utf8(&mut [0u8; 4]).to_string();
                let mut dst = Vec::with_capacity(8);
                let (result, _, written) = one.encode_from_utf8_without_replacement(&s, &mut buf, true);
                dst.extend_from_slice(&buf[..written]);
                match result {
                    encoding_rs::EncoderResult::InputEmpty => out.extend_from_slice(&dst),
                    _ => {
                        missing += 1;
                        out.push(b'?');
                    }
                }
            }
            Ok((out, missing))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodings_and_line_ends() {
        assert_eq!(encode("a\nb", "utf-8", true, "crlf").unwrap().0, b"\xEF\xBB\xBFa\r\nb");
        assert_eq!(encode("가", "utf-16le", true, "lf").unwrap().0, [0xFF, 0xFE, 0x00, 0xAC]);
        assert_eq!(encode("가", "utf-16be", false, "lf").unwrap().0, [0xAC, 0x00]);
        assert_eq!(encode("한글", "cp949", false, "lf").unwrap().0, [0xC7, 0xD1, 0xB1, 0xDB]);
        assert_eq!(encode("a\r\nb", "utf-8", false, "lf").unwrap().0, b"a\nb");
        let (bytes, missing) = encode("é한", "windows-1252", false, "lf").unwrap();
        assert_eq!((bytes, missing), (vec![0xE9, b'?'], 1));
        assert_eq!(crate::util::decode_text(&encode("한글 문서", "cp949", false, "crlf").unwrap().0), "한글 문서");
    }
}
