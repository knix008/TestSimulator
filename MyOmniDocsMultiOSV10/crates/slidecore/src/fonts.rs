//! Fonts kept in a presentation file: font files wrapped the way presentation files carry them (an embedded
//! font header in front of the font itself), and what such a header says. Fonts whose makers forbid
//! embedding are not wrapped; fonts packed with the compressed form some programs write are kept as they
//! came (they are written back unchanged, but cannot be shown).

use crate::model::EmbeddedFont;
use crate::util;

/// The header's version.
const VERSION: u32 = 0x0002_0001;
const MAGIC: u16 = 0x504C;
/// The font data is packed (compressed font format).
const PACKED: u32 = 0x0000_0004;
/// The font data is scrambled with 0x50.
const XOR: u32 = 0x1000_0000;

fn be16(d: &[u8], at: usize) -> u16 {
    d.get(at..at + 2).map_or(0, |b| u16::from_be_bytes([b[0], b[1]]))
}
fn be32(d: &[u8], at: usize) -> u32 {
    d.get(at..at + 4).map_or(0, |b| u32::from_be_bytes([b[0], b[1], b[2], b[3]]))
}
fn le16(d: &[u8], at: usize) -> u16 {
    d.get(at..at + 2).map_or(0, |b| u16::from_le_bytes([b[0], b[1]]))
}
fn le32(d: &[u8], at: usize) -> u32 {
    d.get(at..at + 4).map_or(0, |b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
}

/// Whether the bytes are a single font file (TrueType or OpenType outlines).
pub fn is_font(d: &[u8]) -> bool {
    matches!(be32(d, 0), 0x0001_0000 | 0x4F54_544F | 0x7472_7565)
}

/// A table of a font file: its bytes.
fn table<'a>(d: &'a [u8], tag: &[u8; 4]) -> Option<&'a [u8]> {
    let n = be16(d, 4) as usize;
    (0..n).find_map(|i| {
        let at = 12 + i * 16;
        (d.get(at..at + 4)? == tag).then(|| {
            let (off, len) = (be32(d, at + 8) as usize, be32(d, at + 12) as usize);
            d.get(off..off + len)
        })?
    })
}

/// A name of the font's naming table (Windows Unicode entries first): 1 family, 2 style, 4 full name, 5 version.
fn name(d: &[u8], id: u16) -> String {
    let Some(t) = table(d, b"name") else { return String::new() };
    let (count, strings) = (be16(t, 2) as usize, be16(t, 4) as usize);
    let mut mac = String::new();
    for i in 0..count {
        let r = 6 + i * 12;
        let (platform, nid, len, off) = (be16(t, r), be16(t, r + 6), be16(t, r + 8) as usize, be16(t, r + 10) as usize);
        if nid != id {
            continue;
        }
        let Some(raw) = t.get(strings + off..strings + off + len) else { continue };
        if platform == 3 || platform == 0 {
            let units: Vec<u16> = raw.chunks_exact(2).map(|b| u16::from_be_bytes([b[0], b[1]])).collect();
            return String::from_utf16_lossy(&units);
        }
        if platform == 1 && mac.is_empty() {
            mac = raw.iter().map(|b| *b as char).collect();
        }
    }
    mac
}

/// What a font's maker allows: false when embedding is restricted (licence bit 1, without the bits that allow it).
pub fn may_embed(d: &[u8]) -> bool {
    let fs = table(d, b"OS/2").map_or(0, |t| be16(t, 8));
    fs & 0x000F != 0x0002
}

/// The font's family name as its naming table says.
pub fn family(d: &[u8]) -> String {
    name(d, 1)
}

fn utf16_name(out: &mut Vec<u8>, s: &str) {
    let units: Vec<u8> = s.encode_utf16().flat_map(u16::to_le_bytes).collect();
    out.extend((units.len() as u16).to_le_bytes());
    out.extend(units);
}

/// A font file with the header presentation files put in front of it (None when it is no font, or its maker
/// does not allow it).
pub fn wrap(font: &[u8]) -> Option<Vec<u8>> {
    if !is_font(font) || !may_embed(font) {
        return None;
    }
    let os2 = table(font, b"OS/2").unwrap_or(&[]);
    let head = table(font, b"head").unwrap_or(&[]);
    let mut h = Vec::new();
    h.extend(0u32.to_le_bytes()); // size, filled in below
    h.extend((font.len() as u32).to_le_bytes());
    h.extend(VERSION.to_le_bytes());
    h.extend(0u32.to_le_bytes()); // flags
    h.extend(os2.get(32..42).unwrap_or(&[0; 10]));
    h.push(1); // default charset
    h.push(u8::from(be16(os2, 62) & 1 != 0)); // italic
    h.extend(u32::from(be16(os2, 4).max(100)).to_le_bytes()); // weight
    h.extend(be16(os2, 8).to_le_bytes()); // licence bits
    h.extend(MAGIC.to_le_bytes());
    for at in [42, 46, 50, 54, 78, 82] {
        h.extend(be32(os2, at).to_le_bytes()); // Unicode ranges, code pages
    }
    h.extend(be32(head, 8).to_le_bytes()); // checksum adjustment
    h.extend([0u8; 16]); // reserved
    h.extend(0u16.to_le_bytes());
    utf16_name(&mut h, &name(font, 1));
    h.extend(0u16.to_le_bytes());
    utf16_name(&mut h, &name(font, 2));
    h.extend(0u16.to_le_bytes());
    utf16_name(&mut h, &name(font, 5));
    h.extend(0u16.to_le_bytes());
    utf16_name(&mut h, &name(font, 4));
    h.extend(0u16.to_le_bytes());
    h.extend(0u16.to_le_bytes()); // no root string
    h.extend(font);
    let size = h.len() as u32;
    h[0..4].copy_from_slice(&size.to_le_bytes());
    Some(h)
}

/// What a wrapped font holds: the family, bold, italic, and the font file (or the whole wrapped data, packed,
/// when it is compressed).
pub fn unwrap(d: &[u8]) -> Option<EmbeddedFont> {
    if is_font(d) {
        // Some files carry the bare font.
        let style = name(d, 2).to_ascii_lowercase();
        return Some(EmbeddedFont { name: family(d), bold: style.contains("bold"), italic: style.contains("italic"), data: util::b64_encode(d), packed: false });
    }
    if le16(d, 34) != MAGIC {
        return None;
    }
    let (size, data_size, flags) = (le32(d, 0) as usize, le32(d, 4) as usize, le32(d, 12));
    let italic = d.get(27).copied().unwrap_or(0) != 0;
    let bold = le32(d, 28) >= 600;
    // The names after the fixed part.
    let mut at = 80;
    let mut names = Vec::new();
    for _ in 0..4 {
        at += 2; // padding
        let len = le16(d, at) as usize;
        let units: Vec<u16> = d.get(at + 2..at + 2 + len).unwrap_or(&[]).chunks_exact(2).map(|b| u16::from_le_bytes([b[0], b[1]])).collect();
        names.push(String::from_utf16_lossy(&units));
        at += 2 + len;
    }
    let start = size.checked_sub(data_size).filter(|s| *s <= d.len()).unwrap_or(d.len());
    let family = names[0].clone();
    if flags & PACKED != 0 {
        return Some(EmbeddedFont { name: family, bold, italic, data: util::b64_encode(d), packed: true });
    }
    let mut font = d.get(start..start + data_size).unwrap_or(&d[start..]).to_vec();
    if flags & XOR != 0 {
        font.iter_mut().for_each(|b| *b ^= 0x50);
    }
    Some(EmbeddedFont { name: if family.is_empty() { self::family(&font) } else { family }, bold, italic, data: util::b64_encode(&font), packed: false })
}

/// The bytes that go in the file for a font of the presentation: wrapped, or a packed one as it came.
pub fn file_data(f: &EmbeddedFont) -> Option<Vec<u8>> {
    let data = util::b64_decode(&f.data).ok()?;
    if f.packed {
        Some(data)
    } else {
        wrap(&data)
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// A small font file: the tables the header needs (no outlines).
    pub fn sample(family: &str, style: &str, licence: u16) -> Vec<u8> {
        let mut name = vec![0, 0, 0, 2, 0, 30];
        let enc = |s: &str| s.encode_utf16().flat_map(u16::to_be_bytes).collect::<Vec<u8>>();
        let (f, s) = (enc(family), enc(style));
        for (id, len, off) in [(1u16, f.len(), 0usize), (2, s.len(), f.len())] {
            for v in [3u16, 1, 0x409, id, len as u16, off as u16] {
                name.extend(v.to_be_bytes());
            }
        }
        name.extend(&f);
        name.extend(&s);
        let mut os2 = vec![0u8; 96];
        os2[4..6].copy_from_slice(&(if style.contains("Bold") { 700u16 } else { 400 }).to_be_bytes());
        os2[8..10].copy_from_slice(&licence.to_be_bytes());
        os2[62..64].copy_from_slice(&u16::from(style.contains("Italic")).to_be_bytes());
        let head = vec![0u8; 54];
        let tables: [(&[u8; 4], &Vec<u8>); 3] = [(b"OS/2", &os2), (b"head", &head), (b"name", &name)];
        let mut out: Vec<u8> = vec![0, 1, 0, 0, 0, 3, 0, 0, 0, 0, 0, 0];
        let mut off = 12 + 16 * tables.len();
        let mut body: Vec<u8> = Vec::new();
        for (tag, t) in tables {
            out.extend(tag);
            out.extend(0u32.to_be_bytes());
            out.extend((off as u32).to_be_bytes());
            out.extend((t.len() as u32).to_be_bytes());
            body.extend(t.iter());
            off += t.len();
        }
        out.extend(body);
        out
    }

    #[test]
    fn a_wrapped_font_comes_back() {
        let font = sample("Sample Sans", "Bold Italic", 0);
        let wrapped = wrap(&font).unwrap();
        assert_eq!(le32(&wrapped, 0) as usize, wrapped.len());
        assert_eq!(le16(&wrapped, 34), MAGIC);
        let back = unwrap(&wrapped).unwrap();
        assert_eq!((back.name.as_str(), back.bold, back.italic, back.packed), ("Sample Sans", true, true, false));
        assert_eq!(util::b64_decode(&back.data).unwrap(), font);
        // Scrambled data is read too.
        let mut x = wrapped.clone();
        x[12..16].copy_from_slice(&XOR.to_le_bytes());
        let start = x.len() - font.len();
        x[start..].iter_mut().for_each(|b| *b ^= 0x50);
        assert_eq!(util::b64_decode(&unwrap(&x).unwrap().data).unwrap(), font);
        // Packed data is kept as it came.
        let mut p = wrapped;
        p[12..16].copy_from_slice(&PACKED.to_le_bytes());
        let kept = unwrap(&p).unwrap();
        assert!(kept.packed);
        assert_eq!(file_data(&kept).unwrap(), p);
    }

    #[test]
    fn fonts_go_in_pptx_and_odp_and_come_back() {
        for format in ["pptx", "odp"] {
            let mut pres = crate::layouts::new_pres("en", None, "16:9");
            pres.embed_fonts = "used".into();
            let regular = sample("Sample Sans", "Regular", 0);
            let bold = sample("Sample Sans", "Bold", 8);
            pres.fonts = vec![
                EmbeddedFont { name: "Sample Sans".into(), data: util::b64_encode(&regular), ..Default::default() },
                EmbeddedFont { name: "Sample Sans".into(), bold: true, data: util::b64_encode(&bold), ..Default::default() },
                EmbeddedFont { name: "Locked".into(), data: util::b64_encode(&sample("Locked", "Regular", 2)), ..Default::default() },
            ];
            let bytes = crate::export(&pres, format).unwrap();
            let back = crate::import_native(&format!("x.{format}"), &bytes).unwrap();
            assert_eq!(back.embed_fonts, "used", "{format}");
            assert_eq!(back.fonts.len(), 2, "{format}: {:?}", back.fonts.iter().map(|f| (&f.name, f.bold)).collect::<Vec<_>>());
            let b = back.fonts.iter().find(|f| f.bold).unwrap();
            assert_eq!((b.name.as_str(), b.italic), ("Sample Sans", false), "{format}");
            assert_eq!(util::b64_decode(&b.data).unwrap(), bold, "{format}");
            let mut zip = util::ZipIn::open(&bytes).unwrap();
            if format == "pptx" {
                let p = zip.text("ppt/presentation.xml").unwrap();
                assert!(p.contains(r#"embedTrueTypeFonts="1""#) && p.contains(r#"<p:font typeface="Sample Sans"/>"#) && p.contains("<p:bold r:id="));
                assert!(zip.has("ppt/fonts/font1.fntdata") && zip.has("ppt/fonts/font2.fntdata") && !zip.has("ppt/fonts/font3.fntdata"));
                assert!(zip.text("[Content_Types].xml").unwrap().contains("application/x-fontdata"));
            } else {
                assert!(zip.text("styles.xml").unwrap().contains("svg:font-face-uri"));
                assert!(zip.text("META-INF/manifest.xml").unwrap().contains("application/x-font-ttf"));
            }
        }
    }

    #[test]
    fn restricted_fonts_are_not_embedded() {
        assert!(wrap(&sample("Locked", "Regular", 2)).is_none());
        assert!(wrap(&sample("Preview", "Regular", 4)).is_some());
        assert!(wrap(b"not a font").is_none());
    }
}
