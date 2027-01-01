//! The invisible text layer that makes a scanned page searchable (from recognised words).

use crate::content::n;
use crate::edit::{cm, overlay, usize_arg};
use crate::geom::View;
use crate::obj::{flate_stream, name, nums, Dict, Model, Obj};
use serde_json::Value;

/// `textLayer { page, words: [{ text, x, y, w, h, baseline, size }] }` (view space, points): each word is
/// drawn invisibly over its picture, stretched to the word's width, so it can be found and selected.
pub fn text_layer(m: &mut Model, v: &Value) -> Result<(), String> {
    let pi = usize_arg(v, "page")?;
    let page = *m.pages.get(pi).ok_or("page out of range")?;
    let words = v.get("words").and_then(|w| w.as_array()).ok_or("textLayer.words missing")?;
    if words.is_empty() {
        return Ok(());
    }
    let view = View::of(m, page);
    let (_, vh) = view.size();
    let mut fw = crate::fonts::Writer::new(false);
    let mut c = format!("q {} BT 3 Tr\n", cm(view.up_matrix()));
    for w in words {
        let t = w.get("text").and_then(|x| x.as_str()).unwrap_or("").trim();
        if t.is_empty() {
            continue;
        }
        let g = |k: &str| w.get(k).and_then(|x| x.as_f64()).unwrap_or(0.0);
        let (x, y, ww, h) = (g("x"), g("y"), g("w"), g("h"));
        let size = if g("size") > 0.5 { g("size") } else { h.max(1.0) };
        let base = if g("baseline") > 0.0 { g("baseline") } else { y + h * 0.78 };
        let s = if crate::fonts::standard_can_show(t) { fw.shape(m, t) } else { blank_shape(m, t) };
        let f = crate::fonts::page_font(m, page, s.font);
        let natural = s.width(size);
        let tz = if natural > 0.0 { (ww / natural * 100.0).clamp(10.0, 1000.0) } else { 100.0 };
        c += &format!("/{f} {} Tf {} Tz 1 0 0 1 {} {} Tm {}\n", n(size), n(tz), n(x), n(vh - base), s.paint(size));
    }
    c += "ET Q\n";
    overlay(m, page, &c);
    Ok(())
}

const MARK: &str = "OmniLayer";

/// Words in other scripts use a font without shapes: nothing is drawn here anyway, and no font of the
/// computer is needed. A character's code is its UTF-16 unit, every one an em wide.
fn blank_shape(m: &mut Model, s: &str) -> crate::fonts::Shaped {
    let known = m.objs.iter().filter(|(_, o)| o.as_dict().is_some_and(|d| d.contains(MARK))).map(|(&id, _)| id).min();
    let font = known.unwrap_or_else(|| blank_font(m));
    let enc: Vec<u8> = s.encode_utf16().flat_map(|u| u.to_be_bytes()).collect();
    let w = enc.len() as f64 / 2.0 * 1000.0;
    crate::fonts::Shaped { font, enc, w, cid: true, placed: None }
}

fn blank_font(m: &mut Model) -> u32 {
    let program = blank_truetype();
    let file = m.add(flate_stream(Dict::new().with("Length1", program.len() as i64), &program));
    // Every code stands for itself and is drawn with the one empty glyph.
    let mut map = String::from(
        "/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n",
    );
    let rows: Vec<u32> = (0..256).filter(|r| !(0xd8..0xe0).contains(r)).collect();
    for part in rows.chunks(100) {
        map += &format!("{} beginbfrange\n", part.len());
        for r in part {
            map += &format!("<{r:02X}00> <{r:02X}FF> <{r:02X}00>\n");
        }
        map += "endbfrange\n";
    }
    map += "endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n";
    let unicode = m.add(flate_stream(Dict::new(), map.as_bytes()));
    let glyphs = m.add(flate_stream(Dict::new(), &[0u8; 0x20000]));
    let base = "OMNILY+Blank";
    let desc = m.add(
        Dict::new()
            .with("Type", name("FontDescriptor"))
            .with("FontName", name(base))
            .with("Flags", 4)
            .with("FontBBox", nums(&[0.0, -200.0, 1000.0, 800.0]))
            .with("ItalicAngle", 0)
            .with("Ascent", 800)
            .with("Descent", -200)
            .with("CapHeight", 700)
            .with("StemV", 80)
            .with("FontFile2", Obj::Ref(file)),
    );
    let cid = m.add(
        Dict::new()
            .with("Type", name("Font"))
            .with("Subtype", name("CIDFontType2"))
            .with("BaseFont", name(base))
            .with("CIDSystemInfo", Dict::new().with("Registry", Obj::Str(b"Adobe".to_vec())).with("Ordering", Obj::Str(b"Identity".to_vec())).with("Supplement", 0))
            .with("FontDescriptor", Obj::Ref(desc))
            .with("DW", 1000)
            .with("CIDToGIDMap", Obj::Ref(glyphs)),
    );
    m.add(
        Dict::new()
            .with("Type", name("Font"))
            .with("Subtype", name("Type0"))
            .with("BaseFont", name(base))
            .with("Encoding", name("Identity-H"))
            .with("DescendantFonts", Obj::Array(vec![Obj::Ref(cid)]))
            .with("ToUnicode", Obj::Ref(unicode))
            .with(MARK, true),
    )
}

/// A TrueType font of one glyph without an outline, 1000 units wide.
fn blank_truetype() -> Vec<u8> {
    let words = |v: &[u16]| v.iter().flat_map(|x| x.to_be_bytes()).collect::<Vec<u8>>();
    let neg = |v: i16| v as u16;
    let tables: [(&[u8; 4], Vec<u8>); 8] = [
        (b"cmap", words(&[0, 1, 3, 1, 0, 12, 4, 24, 0, 2, 2, 0, 0, 0xffff, 0, 0xffff, 1, 0])),
        (b"glyf", vec![0; 4]),
        // version, revision, checksum adjustment (set below), magic, flags, units, dates, box, style, size, direction, loca format
        (b"head", words(&[1, 0, 1, 0, 0, 0, 0x5f0f, 0x3cf5, 3, 1000, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 8, 2, 0, 0])),
        (b"hhea", words(&[1, 0, 800, neg(-200), 0, 1000, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1])),
        (b"hmtx", words(&[1000, 0])),
        (b"loca", words(&[0, 0])),
        (b"maxp", words(&[1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0])),
        (b"post", words(&[3, 0, 0, 0, neg(-100), 50, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])),
    ];
    let sum = |b: &[u8]| b.chunks(4).fold(0u32, |a, c| a.wrapping_add(u32::from_be_bytes([c[0], *c.get(1).unwrap_or(&0), *c.get(2).unwrap_or(&0), *c.get(3).unwrap_or(&0)])));
    let mut out = words(&[1, 0, 8, 128, 3, 0]);
    let mut at = out.len() + 16 * tables.len();
    let (mut body, mut head) = (Vec::new(), 0);
    for (tag, data) in &tables {
        out.extend_from_slice(*tag);
        for v in [sum(data), at as u32, data.len() as u32] {
            out.extend(v.to_be_bytes());
        }
        if *tag == b"head" {
            head = at;
        }
        body.extend_from_slice(data);
        body.resize(body.len().next_multiple_of(4), 0);
        at = 12 + 16 * tables.len() + body.len();
    }
    out.extend(body);
    let adjust = 0xb1b0_afbau32.wrapping_sub(sum(&out));
    out[head + 8..head + 12].copy_from_slice(&adjust.to_be_bytes());
    out
}

#[cfg(test)]
mod tests {
    #[test]
    fn the_blank_font_is_a_font() {
        let data = super::blank_truetype();
        let f = crate::sfnt::Face::parse(std::sync::Arc::new(data), 0).expect("readable");
        assert_eq!(f.advance(0), 1000);
    }
}
