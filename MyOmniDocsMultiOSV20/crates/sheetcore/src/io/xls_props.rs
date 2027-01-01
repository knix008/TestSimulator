//! The document properties of compound files: the `\x05SummaryInformation` stream (title and author).

use super::xls_lite::{cfb_stream, u32_at};
use crate::model::Props;

const SUMMARY: &str = "\u{5}SummaryInformation";
/// F29F85E0-4FF9-1068-AB91-08002B27B3D9, as it is stored.
const FORMAT: [u8; 16] = [0xE0, 0x85, 0x9F, 0xF2, 0xF9, 0x4F, 0x68, 0x10, 0xAB, 0x91, 0x08, 0x00, 0x2B, 0x27, 0xB3, 0xD9];
const TITLE: u32 = 2;
const AUTHOR: u32 = 4;
const UTF8: u16 = 65001;

fn w32(v: &mut Vec<u8>, x: u32) {
    v.extend_from_slice(&x.to_le_bytes());
}

/// The property streams to write: name and bytes (none when nothing is set).
pub(crate) fn write(p: &Props) -> Vec<(&'static str, Vec<u8>)> {
    let set: Vec<(u32, &str)> = [(TITLE, p.title.as_str()), (AUTHOR, p.author.as_str())].into_iter().filter(|x| !x.1.is_empty()).collect();
    if set.is_empty() {
        return Vec::new();
    }
    // The values, then the table of where each one stands in front of them.
    let mut values: Vec<(u32, Vec<u8>)> = Vec::new();
    let mut code = Vec::new();
    w32(&mut code, 2); // a 16-bit number
    w32(&mut code, UTF8 as u32);
    values.push((1, code));
    for (id, t) in set {
        let mut d = Vec::new();
        w32(&mut d, 0x1E); // a text in the code page
        w32(&mut d, t.len() as u32 + 1);
        d.extend_from_slice(t.as_bytes());
        d.push(0);
        d.resize(d.len().div_ceil(4) * 4, 0);
        values.push((id, d));
    }
    let mut at = 8 + values.len() as u32 * 8;
    let size = at + values.iter().map(|v| v.1.len() as u32).sum::<u32>();
    let mut out = vec![0xFE, 0xFF, 0, 0, 6, 0, 2, 0];
    out.extend_from_slice(&[0; 16]);
    w32(&mut out, 1);
    out.extend_from_slice(&FORMAT);
    w32(&mut out, 48);
    w32(&mut out, size);
    w32(&mut out, values.len() as u32);
    for (id, d) in &values {
        w32(&mut out, *id);
        w32(&mut out, at);
        at += d.len() as u32;
    }
    for (_, d) in &values {
        out.extend_from_slice(d);
    }
    vec![(SUMMARY, out)]
}

fn encoding(code: u32) -> &'static encoding_rs::Encoding {
    let name = match code {
        932 => "shift_jis",
        936 => "gbk",
        949 => "euc-kr",
        950 => "big5",
        874 => "windows-874",
        1250..=1258 => return encoding_rs::Encoding::for_label(format!("windows-{code}").as_bytes()).unwrap_or(encoding_rs::WINDOWS_1252),
        65001 => "utf-8",
        _ => "windows-1252",
    };
    encoding_rs::Encoding::for_label(name.as_bytes()).unwrap_or(encoding_rs::WINDOWS_1252)
}

/// The properties of a file (empty when it has none).
pub(crate) fn read(file: &[u8]) -> Props {
    let mut p = Props::default();
    let Ok(d) = cfb_stream(file, &[SUMMARY]) else { return p };
    if d.len() < 56 || d[..2] != [0xFE, 0xFF] {
        return p;
    }
    let Some(set) = d.get(u32_at(&d, 44) as usize..) else { return p };
    let list: Vec<(u32, &[u8])> =
        (0..u32_at(set, 4).min(100) as usize).filter_map(|i| Some((u32_at(set, 8 + i * 8), set.get(u32_at(set, 12 + i * 8) as usize..)?))).collect();
    let code = list.iter().find(|x| x.0 == 1).map_or(1252, |x| u32_at(x.1, 4) & 0xFFFF);
    let text = |id: u32| -> String {
        let Some((_, v)) = list.iter().find(|x| x.0 == id) else { return String::new() };
        let n = u32_at(v, 4) as usize;
        let wide = match u32_at(v, 0) & 0xFFFF {
            0x1E => code == 1200,
            0x1F => true,
            _ => return String::new(),
        };
        let bytes = if u32_at(v, 0) & 0xFFFF == 0x1F { n.saturating_mul(2) } else { n };
        let b = v.get(8..).map_or(&[][..], |b| &b[..bytes.min(b.len())]);
        let t = if wide { encoding_rs::UTF_16LE.decode_without_bom_handling(b).0 } else { encoding(code).decode_without_bom_handling(b).0 };
        t.split('\0').next().unwrap_or("").to_string()
    };
    p.title = text(TITLE);
    p.author = text(AUTHOR);
    p
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn properties_read_back() {
        let p = Props { title: "예산 2026".into(), author: "Kim & Lee".into() };
        let s = write(&p);
        assert_eq!(s[0].1.len() % 4, 0);
        let file = super::super::xls_cfb::write(&[super::super::xls_cfb::Stream::root("Workbook", b"x"), super::super::xls_cfb::Stream::root(s[0].0, &s[0].1)]);
        assert_eq!(read(&file), p);
        assert!(write(&Props::default()).is_empty());
        assert_eq!(read(b"nothing"), Props::default());
    }
}
