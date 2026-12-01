//! package dnd: attached files as OLE "Package" objects (PowerPoint: Insert › Object › Create from file,
//! Display as icon). The embedding part `ppt/embeddings/oleObjectN.bin` is a compound file with the
//! OLE1 native stream `\x01Ole10Native` (file name + bytes), `\x01CompObj` and `\x03ObjInfo`; its root
//! CLSID is the Packager's {0003000C-0000-0000-C000-000000000046}.

use crate::cfb;

/// CLSID_Package in compound-file byte order.
pub const CLSID_PACKAGE: [u8; 16] = [0x0C, 0x00, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46];

fn ansi(s: &str) -> Vec<u8> {
    let mut v: Vec<u8> = s.chars().map(|c| if (c as u32) < 0x80 { c as u8 } else { b'_' }).collect();
    v.push(0);
    v
}
fn wide(out: &mut Vec<u8>, s: &str) {
    let u: Vec<u16> = s.encode_utf16().collect();
    out.extend_from_slice(&(u.len() as u32).to_le_bytes());
    for c in u {
        out.extend_from_slice(&c.to_le_bytes());
    }
}

/// The `\x01Ole10Native` stream of a packaged file.
pub fn ole10_native(name: &str, data: &[u8]) -> Vec<u8> {
    let temp = format!("C:\\Users\\Public\\{name}");
    let mut body = Vec::new();
    body.extend_from_slice(&2u16.to_le_bytes());
    body.extend(ansi(name)); // label
    body.extend(ansi(name)); // source path
    body.extend_from_slice(&[0, 0, 3, 0]);
    let t = ansi(&temp);
    body.extend_from_slice(&(t.len() as u32).to_le_bytes());
    body.extend(t);
    body.extend_from_slice(&(data.len() as u32).to_le_bytes());
    body.extend_from_slice(data);
    // Unicode copies (temp path, label, source path): names outside ASCII survive
    wide(&mut body, &temp);
    wide(&mut body, name);
    wide(&mut body, name);
    let mut out = (body.len() as u32).to_le_bytes().to_vec();
    out.extend(body);
    out
}

fn comp_obj() -> Vec<u8> {
    let mut v = vec![0x01, 0x00, 0xFE, 0xFF, 0x03, 0x0A, 0x00, 0x00, 0xFF, 0xFF, 0xFF, 0xFF];
    v.extend_from_slice(&CLSID_PACKAGE);
    for s in ["OLE Package", "", "Package"] {
        if s.is_empty() {
            v.extend_from_slice(&0u32.to_le_bytes()); // no clipboard format
            continue;
        }
        let a = ansi(s);
        v.extend_from_slice(&(a.len() as u32).to_le_bytes());
        v.extend(a);
    }
    v.extend_from_slice(&0x71B2_39F4u32.to_le_bytes());
    v.extend_from_slice(&[0u8; 12]); // empty Unicode user type / clipboard / prog id
    v
}

/// The whole `oleObjectN.bin` for a file.
pub fn package_cfb(name: &str, data: &[u8]) -> Vec<u8> {
    cfb::write_with_clsid(
        &[
            ("\u{1}Ole10Native".to_string(), ole10_native(name, data)),
            ("\u{1}CompObj".to_string(), comp_obj()),
            ("\u{3}ObjInfo".to_string(), vec![0x00, 0x00, 0x03, 0x00, 0x04, 0x00]),
        ],
        CLSID_PACKAGE,
    )
}

/// The file inside a Package embedding: (file name, bytes). None when it is not a Package.
pub fn package_payload(bin: &[u8]) -> Option<(String, Vec<u8>)> {
    let c = cfb::read(bin).ok()?;
    let s = c.get("\u{1}Ole10Native")?;
    let mut p = 4usize;
    let u16at = |p: usize| s.get(p..p + 2).map(|b| u16::from_le_bytes([b[0], b[1]]));
    let u32at = |p: usize| s.get(p..p + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize);
    if u16at(p)? != 2 {
        return None;
    }
    p += 2;
    let zstr = |p: &mut usize| -> Option<String> {
        let end = s.get(*p..)?.iter().position(|&b| b == 0)? + *p;
        let v = String::from_utf8_lossy(&s[*p..end]).to_string();
        *p = end + 1;
        Some(v)
    };
    let label = zstr(&mut p)?;
    let _path = zstr(&mut p)?;
    p += 4;
    let tl = u32at(p)?;
    p += 4 + tl;
    let n = u32at(p)?;
    p += 4;
    let data = s.get(p..p + n)?.to_vec();
    p += n;
    // the Unicode label, when present, has the real name
    let mut name = label;
    let wstr = |p: &mut usize| -> Option<String> {
        let n = u32at(*p)?;
        *p += 4;
        let b = s.get(*p..*p + n * 2)?;
        *p += n * 2;
        Some(String::from_utf16_lossy(&b.chunks(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect::<Vec<_>>()))
    };
    if let (Some(_), Some(l)) = (wstr(&mut p), wstr(&mut p)) {
        if !l.is_empty() {
            name = l;
        }
    }
    let name = name.rsplit(['\\', '/']).next().unwrap_or("file").to_string();
    Some((name, data))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn package_round_trip_keeps_name_and_bytes() {
        let data: Vec<u8> = (0..5000u32).map(|i| (i % 251) as u8).collect();
        let bin = package_cfb("보고서 report.pdf", &data);
        assert!(cfb::is_cfb(&bin));
        let (name, back) = package_payload(&bin).unwrap();
        assert_eq!(name, "보고서 report.pdf");
        assert_eq!(back, data);
        let c = cfb::read(&bin).unwrap();
        assert!(c.has("\u{1}CompObj") && c.has("\u{3}ObjInfo"));
        assert_eq!(&bin[..8], &[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]);
    }
}
