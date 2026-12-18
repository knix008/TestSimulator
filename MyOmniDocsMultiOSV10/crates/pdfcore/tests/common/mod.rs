//! Test fixtures: hand-assembled PDF files and helpers around `pdfcore::call`.
#![allow(dead_code)]

use base64::Engine as _;
use serde_json::{json, Value};

pub fn b64(d: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(d)
}

pub fn unb64(v: &Value) -> Vec<u8> {
    base64::engine::general_purpose::STANDARD.decode(v.as_str().expect("base64 string")).expect("base64")
}

pub fn call(method: &str, args: Value) -> Value {
    pdfcore::call(method, &args).unwrap_or_else(|e| panic!("{method} failed: {e}"))
}

pub fn open(data: &[u8]) -> (u32, Value) {
    let doc = call("pdf.open", json!({ "name": "t.pdf", "data": b64(data) }));
    (doc["id"].as_u64().unwrap() as u32, doc)
}

/// Assemble a file from object bodies (object i+1 = bodies[i]).
pub fn assemble(bodies: &[Vec<u8>], trailer_extra: &str) -> Vec<u8> {
    let mut out = b"%PDF-1.7\n%\xe2\xe3\xcf\xd3\n".to_vec();
    let mut offs = Vec::new();
    for (i, b) in bodies.iter().enumerate() {
        offs.push(out.len());
        out.extend_from_slice(format!("{} 0 obj\n", i + 1).as_bytes());
        out.extend_from_slice(b);
        out.extend_from_slice(b"\nendobj\n");
    }
    let x = out.len();
    out.extend_from_slice(format!("xref\n0 {}\n0000000000 65535 f \n", bodies.len() + 1).as_bytes());
    for o in offs {
        out.extend_from_slice(format!("{:010} 00000 n \n", o).as_bytes());
    }
    out.extend_from_slice(
        format!("trailer\n<< /Size {} /Root 1 0 R {} >>\nstartxref\n{}\n%%EOF\n", bodies.len() + 1, trailer_extra, x)
            .as_bytes(),
    );
    out
}

pub fn stream(dict: &str, data: &[u8]) -> Vec<u8> {
    let mut v = format!("<< {dict} /Length {} >>\nstream\n", data.len()).into_bytes();
    v.extend_from_slice(data);
    v.extend_from_slice(b"\nendstream");
    v
}

pub const TO_UNICODE: &str = "/CIDInit /ProcSet findresource begin 12 dict begin begincmap\n\
/CIDSystemInfo << /Registry (Omni) /Ordering (UCS) /Supplement 0 >> def\n\
/CMapName /Omni-UCS def /CMapType 2 def\n\
1 begincodespacerange <0000> <FFFF> endcodespacerange\n\
2 beginbfchar <0001> <D55C> <0002> <AE00> endbfchar\n\
endcmap CMapName currentdict /CMap defineresource pop end end\n";

/// `n` pages of 612x792 with standard-font text; optionally a page-1 line in a CID font with a ToUnicode map.
/// Page i shows "Hello World" (24pt at 72,700), a pangram, "Second line with Target word." and "Page i".
pub fn sample(n: usize, korean: bool) -> Vec<u8> {
    let mut b: Vec<Vec<u8>> = Vec::new();
    // 1 catalog, 2 pages, 3 font, 4 info, 5 outlines, 6..9 CID font parts, then 3 objects per page.
    let first = 10;
    let kids: Vec<String> = (0..n).map(|i| format!("{} 0 R", first + i * 3)).collect();
    b.push(b"<< /Type /Catalog /Pages 2 0 R /Outlines 5 0 R >>".to_vec());
    b.push(format!("<< /Type /Pages /Kids [{}] /Count {} /MediaBox [0 0 612 792] >>", kids.join(" "), n).into_bytes());
    b.push(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>".to_vec());
    b.push(b"<< /Title (Sample Title) /Author (Tester) /CreationDate (D:20240102030405+09'00') >>".to_vec());
    b.push(format!("<< /Type /Outlines /First {} 0 R /Last {} 0 R /Count {} >>", first + 2, first + (n - 1) * 3 + 2, n).into_bytes());
    b.push(b"<< /Type /Font /Subtype /Type0 /BaseFont /KoreanSans /Encoding /Identity-H /DescendantFonts [7 0 R] /ToUnicode 9 0 R >>".to_vec());
    b.push(b"<< /Type /Font /Subtype /CIDFontType2 /BaseFont /KoreanSans /CIDSystemInfo << /Registry (Omni) /Ordering (Identity) /Supplement 0 >> /FontDescriptor 8 0 R /DW 1000 /CIDToGIDMap /Identity >>".to_vec());
    b.push(b"<< /Type /FontDescriptor /FontName /KoreanSans /Flags 4 /FontBBox [0 -200 1000 800] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80 >>".to_vec());
    b.push(stream("", TO_UNICODE.as_bytes()));
    for i in 0..n {
        let (page, content, item) = (first + i * 3, first + i * 3 + 1, first + i * 3 + 2);
        b.push(
            format!(
                "<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 3 0 R /K1 6 0 R >> >> /Contents {content} 0 R >>"
            )
            .into_bytes(),
        );
        let mut c = format!(
            "BT /F1 24 Tf 72 700 Td (Hello World) Tj ET\n\
             BT /F1 12 Tf 72 650 Td (The quick brown fox jumps over the lazy dog.) Tj ET\n\
             BT /F1 12 Tf 72 630 Td (Second line with Target word.) Tj ET\n\
             BT /F1 12 Tf 72 100 Td (Page {}) Tj ET\n",
            i + 1
        );
        if korean && i == 0 {
            c += "BT /K1 20 Tf 72 560 Td <00010002> Tj ET\n";
        }
        b.push(stream("", c.as_bytes()));
        let prev = if i > 0 { format!("/Prev {} 0 R", item - 3) } else { String::new() };
        let next = if i + 1 < n { format!("/Next {} 0 R", item + 3) } else { String::new() };
        b.push(format!("<< /Title (Chapter {}) /Parent 5 0 R /Dest [{page} 0 R /Fit] {prev} {next} >>", i + 1).into_bytes());
    }
    assemble(&b, "/Info 4 0 R")
}

// ---- RC4 / standard security handler, revision 2, for the encrypted fixture ----

fn rc4(key: &[u8], data: &[u8]) -> Vec<u8> {
    let mut s: Vec<u8> = (0..=255).collect();
    let mut j = 0u8;
    for i in 0..256 {
        j = j.wrapping_add(s[i]).wrapping_add(key[i % key.len()]);
        s.swap(i, j as usize);
    }
    let (mut i, mut j) = (0u8, 0u8);
    data.iter()
        .map(|&b| {
            i = i.wrapping_add(1);
            j = j.wrapping_add(s[i as usize]);
            s.swap(i as usize, j as usize);
            b ^ s[(s[i as usize].wrapping_add(s[j as usize])) as usize]
        })
        .collect()
}

fn md5(parts: &[&[u8]]) -> Vec<u8> {
    use md5::Digest;
    let mut h = md5::Md5::new();
    for p in parts {
        h.update(p);
    }
    h.finalize().to_vec()
}

const PAD: [u8; 32] = [
    0x28, 0xBF, 0x4E, 0x5E, 0x4E, 0x75, 0x8A, 0x41, 0x64, 0x00, 0x4E, 0x56, 0xFF, 0xFA, 0x01, 0x08, 0x2E, 0x2E, 0x00,
    0xB6, 0xD0, 0x68, 0x3E, 0x80, 0x2F, 0x0C, 0xA9, 0xFE, 0x64, 0x53, 0x69, 0x7A,
];

fn pad(pw: &str) -> Vec<u8> {
    let mut v: Vec<u8> = pw.bytes().take(32).collect();
    v.extend_from_slice(&PAD[..32 - v.len()]);
    v
}

fn hex(d: &[u8]) -> String {
    d.iter().map(|b| format!("{:02X}", b)).collect()
}

/// A one-page file encrypted with RC4-40 (user password `user`, owner password `owner`).
pub fn encrypted(user: &str) -> Vec<u8> {
    let id0 = b"0123456789abcdef";
    let okey = md5(&[&pad("owner")]);
    let o = rc4(&okey[..5], &pad(user));
    let p: i32 = -4;
    let key = md5(&[&pad(user), &o, &p.to_le_bytes(), id0])[..5].to_vec();
    let u = rc4(&key, &PAD);
    let objkey = |num: u32| {
        let n = num.to_le_bytes();
        md5(&[&key, &n[..3], &[0, 0]])[..10].to_vec()
    };
    let content = b"BT /F1 24 Tf 72 700 Td (Secret Text) Tj ET";
    let enc_content = rc4(&objkey(4), content);
    let enc_title = rc4(&objkey(6), b"Locked Title");
    let b = vec![
        b"<< /Type /Catalog /Pages 2 0 R >>".to_vec(),
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_vec(),
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>"
            .to_vec(),
        stream("", &enc_content),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".to_vec(),
        format!("<< /Title <{}> >>", hex(&enc_title)).into_bytes(),
        format!("<< /Filter /Standard /V 1 /R 2 /O <{}> /U <{}> /P {p} >>", hex(&o), hex(&u)).into_bytes(),
    ];
    assemble(&b, &format!("/Info 6 0 R /Encrypt 7 0 R /ID [<{0}> <{0}>]", hex(id0)))
}

// ---- pixels ----

pub struct Img {
    pub w: usize,
    pub h: usize,
    pub rgba: Vec<u8>,
}

pub fn decode_png(v: &Value) -> Img {
    let data = unb64(&v["png"]);
    let mut dec = png::Decoder::new(std::io::Cursor::new(data));
    dec.set_transformations(png::Transformations::EXPAND);
    let mut r = dec.read_info().unwrap();
    let mut buf = vec![0; r.output_buffer_size().unwrap()];
    let info = r.next_frame(&mut buf).unwrap();
    buf.truncate(info.buffer_size());
    let rgba = match info.color_type {
        png::ColorType::Rgba => buf,
        png::ColorType::Rgb => buf.chunks_exact(3).flat_map(|p| [p[0], p[1], p[2], 255]).collect(),
        other => panic!("unexpected PNG color type {other:?}"),
    };
    Img { w: info.width as usize, h: info.height as usize, rgba }
}

impl Img {
    pub fn px(&self, x: usize, y: usize) -> [u8; 4] {
        let i = (y * self.w + x) * 4;
        [self.rgba[i], self.rgba[i + 1], self.rgba[i + 2], self.rgba[i + 3]]
    }
    /// Count pixels in a rect (in pixels) matching a predicate.
    pub fn count(&self, r: [f64; 4], f: impl Fn([u8; 4]) -> bool) -> usize {
        let x0 = r[0].max(0.0) as usize;
        let y0 = r[1].max(0.0) as usize;
        let x1 = ((r[0] + r[2]) as usize).min(self.w);
        let y1 = ((r[1] + r[3]) as usize).min(self.h);
        let mut n = 0;
        for y in y0..y1 {
            for x in x0..x1 {
                if f(self.px(x, y)) {
                    n += 1;
                }
            }
        }
        n
    }
    pub fn dark(&self, r: [f64; 4]) -> usize {
        self.count(r, |p| (p[0] as u32 + p[1] as u32 + p[2] as u32) < 300)
    }
}

pub fn rect(v: &Value) -> [f64; 4] {
    let a = v.as_array().unwrap();
    [a[0].as_f64().unwrap(), a[1].as_f64().unwrap(), a[2].as_f64().unwrap(), a[3].as_f64().unwrap()]
}

pub fn item_rect(it: &Value) -> [f64; 4] {
    [it["x"].as_f64().unwrap(), it["y"].as_f64().unwrap(), it["w"].as_f64().unwrap(), it["h"].as_f64().unwrap()]
}

pub fn scale_rect(r: [f64; 4], s: f64) -> [f64; 4] {
    [r[0] * s, r[1] * s, r[2] * s, r[3] * s]
}

pub fn edit(id: u32, ops: Value) -> Value {
    call("pdf.edit", json!({ "id": id, "ops": ops }))
}

pub fn find_item<'a>(items: &'a Value, s: &str) -> Option<&'a Value> {
    items["items"].as_array().unwrap().iter().find(|i| i["str"].as_str().unwrap().contains(s))
}
