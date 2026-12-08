//! PDF: a page for each design page, each a picture the page renders (JPEG, put in as it is:
//! DCTDecode), at the page's own size in points. Also links the page asks for (clickable areas)
//! and the document's title and author.

use crate::util;

/// One page to write: its size in CSS pixels, the picture (JPEG bytes) and links as
/// (x, y, w, h, url) in CSS pixels from the top left.
pub struct PageOut {
    pub width: f64,
    pub height: f64,
    pub jpeg: Vec<u8>,
    pub links: Vec<(f64, f64, f64, f64, String)>,
}

/// The pixel size of a JPEG (from its frame header).
fn jpeg_size(bytes: &[u8]) -> Option<(u32, u32)> {
    if !bytes.starts_with(&[0xFF, 0xD8]) {
        return None;
    }
    util::image_size(bytes)
}

/// Text for a PDF string: ASCII as it is (escaped), anything else as UTF-16BE hex.
fn pdf_text(text: &str) -> String {
    if text.is_ascii() {
        let mut out = String::from("(");
        for c in text.chars() {
            match c {
                '(' | ')' | '\\' => {
                    out.push('\\');
                    out.push(c);
                }
                _ => out.push(c),
            }
        }
        out.push(')');
        out
    } else {
        let mut out = String::from("<FEFF");
        for unit in text.encode_utf16() {
            out.push_str(&format!("{unit:04X}"));
        }
        out.push('>');
        out
    }
}

fn num(v: f64) -> String {
    let s = format!("{:.2}", v);
    s.trim_end_matches('0').trim_end_matches('.').to_string()
}

pub fn write(pages: &[PageOut], title: &str, author: &str) -> util::Result<Vec<u8>> {
    if pages.is_empty() {
        return Err("nothing to write: no pages".into());
    }
    let mut out: Vec<u8> = b"%PDF-1.4\n%\xE2\xE3\xCF\xD3\n".to_vec();
    let mut offsets: Vec<usize> = Vec::new();
    // Objects: 1 catalog, 2 pages, 3 info, then per page: page, contents, image, and its links.
    let mut objects: Vec<Vec<u8>> = Vec::new();
    let mut kids = Vec::new();
    let mut next = 4;
    let mut page_objects: Vec<Vec<u8>> = Vec::new();
    for (i, p) in pages.iter().enumerate() {
        let (iw, ih) = jpeg_size(&p.jpeg).ok_or_else(|| format!("page {}: the picture is not a JPEG", i + 1))?;
        let (w, h) = (p.width * 0.75, p.height * 0.75);
        let page_id = next;
        let contents_id = next + 1;
        let image_id = next + 2;
        let link_ids: Vec<usize> = (0..p.links.len()).map(|k| next + 3 + k).collect();
        next += 3 + p.links.len();
        kids.push(format!("{page_id} 0 R"));
        let annots = if link_ids.is_empty() { String::new() } else { format!(" /Annots [{}]", link_ids.iter().map(|id| format!("{id} 0 R")).collect::<Vec<_>>().join(" ")) };
        page_objects.push(format!("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {} {}] /Resources << /XObject << /Im0 {image_id} 0 R >> /ProcSet [/PDF /ImageC] >> /Contents {contents_id} 0 R{annots} >>", num(w), num(h)).into_bytes());
        let stream = format!("q {} 0 0 {} 0 0 cm /Im0 Do Q", num(w), num(h));
        page_objects.push(format!("<< /Length {} >>\nstream\n{stream}\nendstream", stream.len()).into_bytes());
        let mut image = format!("<< /Type /XObject /Subtype /Image /Width {iw} /Height {ih} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length {} >>\nstream\n", p.jpeg.len()).into_bytes();
        image.extend_from_slice(&p.jpeg);
        image.extend_from_slice(b"\nendstream");
        page_objects.push(image);
        for (x, y, lw, lh, url) in &p.links {
            let (x1, y1) = (x * 0.75, h - (y + lh) * 0.75);
            let (x2, y2) = ((x + lw) * 0.75, h - y * 0.75);
            page_objects.push(format!("<< /Type /Annot /Subtype /Link /Rect [{} {} {} {}] /Border [0 0 0] /A << /S /URI /URI {} >> >>", num(x1), num(y1), num(x2), num(y2), pdf_text(url)).into_bytes());
        }
    }
    objects.push(b"<< /Type /Catalog /Pages 2 0 R >>".to_vec());
    objects.push(format!("<< /Type /Pages /Kids [{}] /Count {} >>", kids.join(" "), pages.len()).into_bytes());
    objects.push(format!("<< /Title {} /Author {} /Producer (MyDesigner) >>", pdf_text(title), pdf_text(author)).into_bytes());
    objects.extend(page_objects);
    for (i, body) in objects.iter().enumerate() {
        offsets.push(out.len());
        out.extend_from_slice(format!("{} 0 obj\n", i + 1).as_bytes());
        out.extend_from_slice(body);
        out.extend_from_slice(b"\nendobj\n");
    }
    let xref = out.len();
    out.extend_from_slice(format!("xref\n0 {}\n0000000000 65535 f \n", objects.len() + 1).as_bytes());
    for offset in &offsets {
        out.extend_from_slice(format!("{offset:010} 00000 n \n").as_bytes());
    }
    out.extend_from_slice(format!("trailer\n<< /Size {} /Root 1 0 R /Info 3 0 R >>\nstartxref\n{xref}\n%%EOF\n", objects.len() + 1).as_bytes());
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The smallest JPEG header the size reader needs (SOI, SOF0 with 2×3 pixels).
    fn tiny_jpeg() -> Vec<u8> {
        vec![0xFF, 0xD8, 0xFF, 0xC0, 0x00, 0x11, 0x08, 0x00, 0x03, 0x00, 0x02, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xFF, 0xD9]
    }

    #[test]
    fn pages_links_and_info() {
        let pages = vec![
            PageOut { width: 800.0, height: 600.0, jpeg: tiny_jpeg(), links: vec![(10.0, 20.0, 100.0, 40.0, "https://example.com/(a)".into())] },
            PageOut { width: 400.0, height: 400.0, jpeg: tiny_jpeg(), links: vec![] },
        ];
        let pdf = write(&pages, "제목", "Me").unwrap();
        let text = String::from_utf8_lossy(&pdf);
        assert!(text.starts_with("%PDF-1.4"));
        assert!(text.contains("/Count 2"));
        assert!(text.contains("/MediaBox [0 0 600 450]"));
        assert!(text.contains("/Width 2 /Height 3"));
        assert!(text.contains("/URI (https://example.com/\\(a\\))"));
        assert!(text.contains("/Rect [7.5 405 82.5 435]"));
        assert!(text.contains("<FEFFC81CBAA9>"));
        // Every xref offset points at its object.
        let xref_at: usize = text.rsplit("startxref\n").next().unwrap().lines().next().unwrap().parse().unwrap();
        let table = String::from_utf8(pdf[xref_at..].to_vec()).unwrap();
        assert!(table.starts_with("xref\n"));
        let mut n = 0;
        for (i, line) in table.lines().skip(3).take_while(|l| l.ends_with(" n ")).enumerate() {
            let offset: usize = line[..10].parse().unwrap();
            assert!(pdf[offset..].starts_with(format!("{} 0 obj", i + 1).as_bytes()), "object {}", i + 1);
            n += 1;
        }
        assert_eq!(n, 10);
        assert!(write(&[], "", "").is_err());
        assert!(write(&[PageOut { width: 1.0, height: 1.0, jpeg: vec![1, 2], links: vec![] }], "", "").is_err());
    }
}
