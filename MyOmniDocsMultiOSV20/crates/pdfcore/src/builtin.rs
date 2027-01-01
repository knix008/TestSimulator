//! The standard fonts the renderer brings along (CFF), put into a document that only names them:
//! so a file for an archive or for print has its fonts where there is no font to be found (a browser), and
//! the symbol fonts everywhere.

use crate::obj::{name, nums, Dict, Obj};
use hayro::hayro_interpret::font::{FontQuery, StandardFont};
use hayro::hayro_interpret::InterpreterSettings;
use std::collections::BTreeMap;
use ttf_parser::GlyphId;

/// One of the fonts, taken apart as far as a document needs it.
pub struct Builtin {
    /// The bare CFF font.
    pub program: Vec<u8>,
    pub ps_name: String,
    pub bbox: [f64; 4],
    pub angle: f64,
    /// Width of every glyph (1/1000 em).
    pub widths: BTreeMap<String, f64>,
    /// The codes of a symbol font.
    pub codes: BTreeMap<u8, String>,
}

/// The font that stands for `base`, the name of one that is missing.
pub fn find(base: &str, style: &str, bold: bool, italic: bool) -> Option<Builtin> {
    use StandardFont::*;
    let (f, ps_name) = if base.starts_with("Symbol") {
        (Symbol, "Symbol")
    } else if base.starts_with("ZapfDingbats") {
        (ZapfDingBats, "ZapfDingbats")
    } else {
        match (style, bold, italic) {
            ("mono", false, false) => (Courier, "Courier"),
            ("mono", true, false) => (CourierBold, "Courier-Bold"),
            ("mono", false, true) => (CourierOblique, "Courier-Oblique"),
            ("mono", true, true) => (CourierBoldOblique, "Courier-BoldOblique"),
            ("serif", false, false) => (TimesRoman, "Times-Roman"),
            ("serif", true, false) => (TimesBold, "Times-Bold"),
            ("serif", false, true) => (TimesItalic, "Times-Italic"),
            ("serif", true, true) => (TimesBoldItalic, "Times-BoldItalic"),
            (_, false, false) => (Helvetica, "Helvetica"),
            (_, true, false) => (HelveticaBold, "Helvetica-Bold"),
            (_, false, true) => (HelveticaOblique, "Helvetica-Oblique"),
            (_, true, true) => (HelveticaBoldOblique, "Helvetica-BoldOblique"),
        }
    };
    let (data, _) = (InterpreterSettings::default().font_resolver)(&FontQuery::Standard(f))?;
    // The slant of the standard fonts.
    let angle = if !italic || matches!(f, Symbol | ZapfDingBats) {
        0.0
    } else if style == "serif" {
        -15.0
    } else {
        -12.0
    };
    read((*data).as_ref(), ps_name, angle)
}

/// The glyphs of the Symbol font, from code 32 on (`-`: none).
const SYMBOL: &str = "\
    space exclam universal numbersign existential percent ampersand suchthat parenleft parenright asteriskmath plus comma minus period slash zero \
    one two three four five six seven eight nine colon semicolon less equal greater question congruent Alpha Beta Chi Delta Epsilon Phi Gamma Eta \
    Iota theta1 Kappa Lambda Mu Nu Omicron Pi Theta Rho Sigma Tau Upsilon sigma1 Omega Xi Psi Zeta bracketleft therefore bracketright \
    perpendicular underscore radicalex alpha beta chi delta epsilon phi gamma eta iota phi1 kappa lambda mu nu omicron pi theta rho sigma tau \
    upsilon omega1 omega xi psi zeta braceleft bar braceright similar - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - Euro \
    Upsilon1 minute lessequal fraction infinity florin club diamond heart spade arrowboth arrowleft arrowup arrowright arrowdown degree plusminus \
    second greaterequal multiply proportional partialdiff bullet divide notequal equivalence approxequal ellipsis arrowvertex arrowhorizex \
    carriagereturn aleph Ifraktur Rfraktur weierstrass circlemultiply circleplus emptyset intersection union propersuperset reflexsuperset \
    notsubset propersubset reflexsubset element notelement angle gradient registerserif copyrightserif trademarkserif product radical dotmath \
    logicalnot logicaland logicalor arrowdblboth arrowdblleft arrowdblup arrowdblright arrowdbldown lozenge angleleft registersans copyrightsans \
    trademarksans summation parenlefttp parenleftex parenleftbt bracketlefttp bracketleftex bracketleftbt bracelefttp braceleftmid braceleftbt \
    braceex - angleright integral integraltp integralex integralbt parenrighttp parenrightex parenrightbt bracketrighttp bracketrightex \
    bracketrightbt bracerighttp bracerightmid bracerightbt";

/// The glyphs of the ZapfDingbats font, from code 32 on (`-`: none).
const DINGBATS: &str = "\
    space a1 a2 a202 a3 a4 a5 a119 a118 a117 a11 a12 a13 a14 a15 a16 a105 a17 a18 a19 a20 a21 a22 a23 a24 a25 a26 a27 a28 a6 a7 a8 a9 a10 a29 a30 \
    a31 a32 a33 a34 a35 a36 a37 a38 a39 a40 a41 a42 a43 a44 a45 a46 a47 a48 a49 a50 a51 a52 a53 a54 a55 a56 a57 a58 a59 a60 a61 a62 a63 a64 a65 \
    a66 a67 a68 a69 a70 a71 a72 a73 a74 a203 a75 a204 a76 a77 a78 a79 a81 a82 a83 a84 a97 a98 a99 a100 - a89 a90 a93 a94 a91 a92 a205 a85 a206 a86 \
    a87 a88 a95 a96 - - - - - - - - - - - - - - - - - - - a101 a102 a103 a104 a106 a107 a108 a112 a111 a110 a109 a120 a121 a122 a123 a124 a125 \
    a126 a127 a128 a129 a130 a131 a132 a133 a134 a135 a136 a137 a138 a139 a140 a141 a142 a143 a144 a145 a146 a147 a148 a149 a150 a151 a152 a153 \
    a154 a155 a156 a157 a158 a159 a160 a161 a163 a164 a196 a165 a192 a166 a167 a168 a169 a170 a171 a172 a173 a162 a174 a175 a176 a177 a178 a179 \
    a193 a180 a199 a181 a200 a182 - a201 a183 a184 a197 a185 a194 a198 a186 a195 a187 a188 a189 a190 a191";

struct Nothing;
impl ttf_parser::OutlineBuilder for Nothing {
    fn move_to(&mut self, _: f32, _: f32) {}
    fn line_to(&mut self, _: f32, _: f32) {}
    fn quad_to(&mut self, _: f32, _: f32, _: f32, _: f32) {}
    fn curve_to(&mut self, _: f32, _: f32, _: f32, _: f32, _: f32, _: f32) {}
    fn close(&mut self) {}
}

fn read(data: &[u8], ps_name: &str, angle: f64) -> Option<Builtin> {
    let t = ttf_parser::cff::Table::parse(data)?;
    let mut widths = BTreeMap::new();
    let mut bbox = [0.0f64; 4];
    for g in (0..t.number_of_glyphs()).map(GlyphId) {
        if let (Some(n), Some(w)) = (t.glyph_name(g), t.glyph_width(g)) {
            widths.insert(n.to_string(), w as f64);
        }
        if let Ok(r) = t.outline(g, &mut Nothing) {
            bbox = [bbox[0].min(r.x_min.into()), bbox[1].min(r.y_min.into()), bbox[2].max(r.x_max.into()), bbox[3].max(r.y_max.into())];
        }
    }
    let table = match ps_name {
        "Symbol" => SYMBOL,
        "ZapfDingbats" => DINGBATS,
        _ => "",
    };
    let codes = (32u8..=255).zip(table.split_whitespace()).filter(|c| c.1 != "-").map(|(c, n)| (c, n.to_string())).collect();
    Some(Builtin { program: data.to_vec(), ps_name: ps_name.into(), bbox, angle, widths, codes })
}

impl Builtin {
    /// The entries a font dictionary and its descriptor need for this font (the file itself is `file`).
    pub fn descriptor(&self, symbolic: bool, style: &str, bold: bool, file: u32) -> Dict {
        let mut flags = if symbolic { 4 } else { 32 };
        flags |= i64::from(style == "mono") | if style == "serif" { 2 } else { 0 } | if self.angle != 0.0 { 64 } else { 0 };
        Dict::new()
            .with("Type", name("FontDescriptor"))
            .with("FontName", name(&self.ps_name))
            .with("Flags", flags)
            .with("FontBBox", nums(&self.bbox))
            .with("ItalicAngle", self.angle)
            .with("Ascent", self.bbox[3].min(950.0))
            .with("Descent", self.bbox[1].max(-300.0))
            .with("CapHeight", 720)
            .with("StemV", if bold { 120 } else { 80 })
            .with("FontFile3", Obj::Ref(file))
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn widths_and_codes_of_the_fonts_brought_along() {
        for (base, style, bold, italic, glyph, w) in [
            ("Helvetica", "sans", false, false, "A", 667.0),
            ("Times-BoldItalic", "serif", true, true, "a", 500.0),
            ("Courier", "mono", false, false, "eacute", 600.0),
            ("Symbol", "sans", false, false, "alpha", 631.0),
            ("ZapfDingbats", "sans", false, false, "a1", 974.0),
        ] {
            let f = super::find(base, style, bold, italic).unwrap_or_else(|| panic!("{base}"));
            assert_eq!(f.widths.get(glyph).copied(), Some(w), "{base} {glyph}: {:?}", f.widths.keys().take(20).collect::<Vec<_>>());
            assert!(f.program.starts_with(&[1, 0]) && f.bbox[2] > 500.0);
            assert!(f.widths.len() > 150);
            if glyph == "alpha" || glyph == "a1" {
                assert!(f.codes.values().filter(|n| f.widths.contains_key(*n)).count() > 150, "{} codes", f.codes.len());
            }
        }
    }

    #[test]
    fn a_font_at_hand_nowhere_is_put_in() {
        use crate::obj::{name, Dict, Obj};
        let mut m = crate::edit::empty_model();
        let enc = Dict::new().with("Type", name("Encoding")).with("BaseEncoding", name("WinAnsiEncoding")).with("Differences", Obj::Array(vec![Obj::Int(65), name("eacute"), name("Lslash")]));
        let id = m.add(Dict::new().with("Type", name("Font")).with("Subtype", name("Type1")).with("BaseFont", name("Times-Bold")).with("Encoding", enc));
        let f = m.dict(id).cloned().unwrap();
        let codes = crate::pdfa::simple_codes(&m, &f);
        crate::pdfa::embed_builtin(&mut m, id, &f, "Times-Bold", &codes);
        let d = m.dict(id).cloned().unwrap();
        assert!(crate::pdfa::is_font_embedded(&m, &d));
        let w = d.get("Widths").and_then(|w| m.rarray(Some(w))).unwrap();
        let first = m.rnum(d.get("FirstChar")).unwrap() as usize;
        // é for the code of A, Ł for that of B, the rest as ever.
        assert_eq!([65, 66, 67, 32].map(|c| m.rnum(Some(&w[c - first])).unwrap()), [444.0, 667.0, 722.0, 250.0]);
    }
}
