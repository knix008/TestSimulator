//! Web archives (.mht, .mhtml): a page and its pictures in one MIME message (RFC 2557). Reading takes the
//! page and puts its pictures in as data URLs; writing puts the HTML export and each of its pictures in
//! parts of their own.

use crate::util;
use base64::Engine;

const B64: base64::engine::GeneralPurpose = base64::engine::general_purpose::STANDARD;

/// Does it look like a MIME web archive?
pub fn is_mht(bytes: &[u8]) -> bool {
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(2048)]).to_ascii_lowercase();
    head.contains("mime-version") && head.contains("multipart/related") || head.starts_with("from:") && head.contains("multipart/")
}

struct Part {
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}

impl Part {
    fn header(&self, name: &str) -> &str {
        self.headers.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map_or("", |(_, v)| v.as_str())
    }
}

/// A header's parameter (boundary="…", charset=…).
fn param(value: &str, name: &str) -> Option<String> {
    let lower = value.to_ascii_lowercase();
    let at = lower.find(&format!("{name}="))? + name.len() + 1;
    let rest = &value[at..];
    let v = if let Some(r) = rest.strip_prefix('"') { r.split('"').next()? } else { rest.split([';', ' ', '\r', '\n']).next()? };
    Some(v.to_string())
}

/// Headers (with folded lines) and the rest.
fn split_headers(raw: &[u8]) -> (Vec<(String, String)>, Vec<u8>) {
    let find = |pat: &[u8]| raw.windows(pat.len()).position(|w| w == pat);
    let (head_end, body_at) = match (find(b"\r\n\r\n"), find(b"\n\n")) {
        (Some(a), Some(b)) if b + 1 < a => (b, b + 2),
        (Some(a), _) => (a, a + 4),
        (None, Some(b)) => (b, b + 2),
        (None, None) => (raw.len(), raw.len()),
    };
    let head = String::from_utf8_lossy(&raw[..head_end]);
    let mut headers: Vec<(String, String)> = Vec::new();
    for line in head.lines() {
        if line.starts_with([' ', '\t']) {
            if let Some(last) = headers.last_mut() {
                last.1.push(' ');
                last.1.push_str(line.trim());
            }
        } else if let Some((k, v)) = line.split_once(':') {
            headers.push((k.trim().to_string(), v.trim().to_string()));
        }
    }
    (headers, raw[body_at.min(raw.len())..].to_vec())
}

fn quoted_printable(data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(data.len());
    let mut i = 0;
    while i < data.len() {
        if data[i] == b'=' {
            if data.get(i + 1) == Some(&b'\r') && data.get(i + 2) == Some(&b'\n') {
                i += 3;
                continue;
            }
            if data.get(i + 1) == Some(&b'\n') {
                i += 2;
                continue;
            }
            if let Some(h) = data.get(i + 1..i + 3).and_then(|h| std::str::from_utf8(h).ok()).and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(h);
                i += 3;
                continue;
            }
        }
        out.push(data[i]);
        i += 1;
    }
    out
}

fn decode_body(p: &Part) -> Vec<u8> {
    match p.header("Content-Transfer-Encoding").to_ascii_lowercase().as_str() {
        "base64" => {
            let s: String = String::from_utf8_lossy(&p.body).chars().filter(|c| !c.is_whitespace()).collect();
            B64.decode(s.as_bytes()).unwrap_or_default()
        }
        "quoted-printable" => quoted_printable(&p.body),
        _ => p.body.clone(),
    }
}

fn parts(bytes: &[u8]) -> Vec<Part> {
    let (headers, body) = split_headers(bytes);
    let kind = headers.iter().find(|(k, _)| k.eq_ignore_ascii_case("Content-Type")).map(|(_, v)| v.clone()).unwrap_or_default();
    let Some(boundary) = param(&kind, "boundary") else { return vec![Part { headers, body }] };
    let mark = format!("--{boundary}");
    let text = body;
    let mut out = Vec::new();
    let mut pieces: Vec<&[u8]> = Vec::new();
    let m = mark.as_bytes();
    let mut starts = Vec::new();
    let mut i = 0;
    while i + m.len() <= text.len() {
        if &text[i..i + m.len()] == m && (i == 0 || text[i - 1] == b'\n') {
            starts.push(i);
            i += m.len();
        } else {
            i += 1;
        }
    }
    for w in starts.windows(2) {
        pieces.push(&text[w[0] + m.len()..w[1]]);
    }
    for piece in pieces {
        let piece = piece.strip_prefix(b"\r\n").or_else(|| piece.strip_prefix(b"\n")).unwrap_or(piece);
        let (h, b) = split_headers(piece);
        let b = b.strip_suffix(b"\r\n").or_else(|| b.strip_suffix(b"\n")).unwrap_or(&b).to_vec();
        let part = Part { headers: h, body: b };
        // Parts that are themselves multipart.
        if param(part.header("Content-Type"), "boundary").is_some() {
            let mut raw = part.headers.iter().map(|(k, v)| format!("{k}: {v}\r\n")).collect::<String>().into_bytes();
            raw.extend_from_slice(b"\r\n");
            raw.extend_from_slice(&part.body);
            out.extend(parts(&raw));
        } else {
            out.push(part);
        }
    }
    out
}

/// The page of a web archive with its pictures (and other parts) as data URLs.
pub fn read_html(bytes: &[u8]) -> String {
    let list = parts(bytes);
    let main = list.iter().position(|p| p.header("Content-Type").to_ascii_lowercase().starts_with("text/html")).unwrap_or(0);
    let Some(page) = list.get(main) else { return String::new() };
    let raw = decode_body(page);
    let charset = param(page.header("Content-Type"), "charset").unwrap_or_default();
    let mut html = match encoding_rs::Encoding::for_label(charset.as_bytes()) {
        Some(enc) => enc.decode(&raw).0.into_owned(),
        None => util::decode_text(&raw),
    };
    for (i, p) in list.iter().enumerate() {
        if i == main {
            continue;
        }
        let data = decode_body(p);
        let mime = p.header("Content-Type").split(';').next().unwrap_or("application/octet-stream").trim().to_string();
        let url = format!("data:{mime};base64,{}", B64.encode(&data));
        let location = p.header("Content-Location");
        if !location.is_empty() {
            html = html.replace(&format!("\"{location}\""), &format!("\"{url}\"")).replace(&format!("'{location}'"), &format!("'{url}'"));
            // Pages refer to their parts by the name alone, too.
            if let Some(name) = location.rsplit(['/', '\\']).next().filter(|n| !n.is_empty() && *n != location) {
                for q in ['"', '\''] {
                    for dir in ["", "./"] {
                        html = html.replace(&format!("{q}{dir}{name}{q}"), &format!("{q}{url}{q}"));
                    }
                }
            }
        }
        let id = p.header("Content-ID").trim_matches(['<', '>']);
        if !id.is_empty() {
            html = html.replace(&format!("cid:{id}"), &url);
        }
    }
    html
}

fn qp_encode(text: &str) -> String {
    let mut out = String::new();
    for line in text.split('\n') {
        let mut n = 0;
        let line = line.strip_suffix('\r').unwrap_or(line);
        for b in line.bytes() {
            let piece = if (33..=126).contains(&b) && b != b'=' || b == b' ' { (b as char).to_string() } else { format!("={b:02X}") };
            if n + piece.len() > 75 {
                out.push_str("=\r\n");
                n = 0;
            }
            n += piece.len();
            out.push_str(&piece);
        }
        out.push_str("\r\n");
    }
    out
}

/// An HTML page (pictures as data URLs) as a web archive.
pub fn write(html: &str, title: &str) -> Vec<u8> {
    let boundary = "----=_NextPart_MyOmniDocs_000";
    let mut page = html.to_string();
    let mut files: Vec<(String, String, Vec<u8>)> = Vec::new();
    // Each data URL in src="…" or url(…) becomes a part.
    let mut search = 0;
    while let Some(at) = page[search..].find("data:").map(|a| a + search) {
        let end = page[at..].find(['"', '\'', ')', ' ']).map_or(page.len(), |e| e + at);
        let url = page[at..end].to_string();
        match util::parse_data_url(&url) {
            Some((mime, data)) if !data.is_empty() => {
                let name = format!("image{:03}.{}", files.len() + 1, util::extension_of_mime(&mime));
                page.replace_range(at..end, &name);
                search = at + name.len();
                files.push((name, mime, data));
            }
            _ => search = end.max(at + 5),
        }
    }
    let mut out = format!(
        "From: <Saved by MyOmniDocs>\r\nSubject: {}\r\nMIME-Version: 1.0\r\nContent-Type: multipart/related; type=\"text/html\"; boundary=\"{boundary}\"\r\n\r\nThis is a multi-part message in MIME format.\r\n\r\n--{boundary}\r\nContent-Type: text/html; charset=\"utf-8\"\r\nContent-Transfer-Encoding: quoted-printable\r\nContent-Location: file:///index.htm\r\n\r\n",
        title.replace(['\r', '\n'], " ")
    );
    out.push_str(&qp_encode(&page));
    for (name, mime, data) in files {
        out.push_str(&format!("\r\n--{boundary}\r\nContent-Type: {mime}\r\nContent-Transfer-Encoding: base64\r\nContent-Location: file:///{name}\r\n\r\n"));
        let b64 = B64.encode(&data);
        for chunk in b64.as_bytes().chunks(76) {
            out.push_str(std::str::from_utf8(chunk).unwrap_or(""));
            out.push_str("\r\n");
        }
    }
    out.push_str(&format!("\r\n--{boundary}--\r\n"));
    // (Names inside the page are relative to its own place, file:///index.htm.)
    out.into_bytes()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_archive_goes_there_and_back() {
        let png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
        let html = format!(r#"<html><body><p>Héllo = 한글 {}</p><img src="{png}"></body></html>"#, "x".repeat(120));
        let mht = write(&html, "T");
        assert!(is_mht(&mht));
        let back = read_html(&mht);
        assert!(back.contains("Héllo = 한글") && back.contains(png) && back.contains(&"x".repeat(120)), "{back}");
    }
}
