//! MyOmniDocs PDF core. See API.md.
mod access;
mod actions;
mod annot;
mod attach;
pub mod api;
mod builtin;
mod cffglyph;
mod compare;
mod compose;
mod content;
mod crypto;
mod cstream;
mod edit;
mod encrypt;
mod filters;
pub mod fonts;
mod detect;
mod exchange;
mod formjs;
mod formprops;
mod forms;
mod geom;
pub mod host;
mod images;
mod js;
mod layers;
mod layout;
mod load;
mod looks;
mod marks;
mod media;
mod meta;
mod more;
mod obj;
mod ocr;
mod ocr_layer;
mod optimize;
mod outline;
mod pagetools;
mod pdfa;
mod pdfx;
mod pixels;
mod press;
mod extra;
mod tagedit;
mod portfolio;
mod pubsec;
mod raw;
mod redact;
mod revoke;
mod sanitize;
mod scripts;
mod sfnt;
mod shape;
mod shapes;
mod sign;
mod substitute;
#[cfg(not(target_arch = "wasm32"))]
mod sysfonts;
mod text;
mod textbox;
mod xml;

pub use api::call;

#[cfg(test)]
mod unit {
    use crate::content::{color_hex, parse_color, winansi};
    use crate::geom::View;
    use crate::meta::{iso_to_pdf_date, pdf_date_to_iso};
    use crate::obj::{decode_text, fmt_num, text, Obj};

    #[test]
    fn view_round_trip() {
        for rot in [0, 90, 180, 270] {
            let v = View { bx: [10.0, 20.0, 410.0, 620.0], rot };
            let (w, h) = v.size();
            assert_eq!((w, h), if rot % 180 == 0 { (400.0, 600.0) } else { (600.0, 400.0) });
            for (x, y) in [(10.0, 20.0), (100.0, 300.0), (410.0, 620.0)] {
                let (vx, vy) = v.to_view(x, y);
                assert!(vx >= -1e-9 && vy >= -1e-9 && vx <= w + 1e-9 && vy <= h + 1e-9);
                let (ux, uy) = v.to_user(vx, vy);
                assert!((ux - x).abs() < 1e-9 && (uy - y).abs() < 1e-9);
            }
            // The up matrix maps the view's bottom-left / top-right corners onto the box.
            let m = v.up_matrix();
            let map = |x: f64, y: f64| (m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]);
            let (a, b) = map(0.0, 0.0);
            let (c, d) = map(w, h);
            let r = [a.min(c), b.min(d), a.max(c), b.max(d)];
            assert_eq!(r, v.bx, "rotation {rot}");
        }
        // Top-left of an unrotated page is the box's top-left corner.
        let v = View { bx: [0.0, 0.0, 612.0, 792.0], rot: 0 };
        assert_eq!(v.to_view(0.0, 792.0), (0.0, 0.0));
        assert_eq!(v.rect_to_user([10.0, 20.0, 30.0, 40.0]), [10.0, 732.0, 40.0, 772.0]);
    }

    #[test]
    fn dates() {
        assert_eq!(pdf_date_to_iso("D:20240102030405+09'00'"), "2024-01-02T03:04:05+09:00");
        assert_eq!(pdf_date_to_iso("D:2024"), "2024-01-01T00:00:00");
        assert_eq!(pdf_date_to_iso("D:20240102030405Z"), "2024-01-02T03:04:05Z");
        assert_eq!(iso_to_pdf_date("2026-12-18T09:30:00+09:00"), "D:20261218093000+09'00'");
        assert_eq!(iso_to_pdf_date("2026-12-18T09:30:00-05:30"), "D:20261218093000-05'30'");
        assert_eq!(iso_to_pdf_date("2026-12-18T09:30:00Z"), "D:20261218093000Z");
        assert_eq!(iso_to_pdf_date("2026-12-18"), "D:20261218");
        assert_eq!(iso_to_pdf_date("D:2020"), "D:2020");
    }

    #[test]
    fn strings_and_colors() {
        for s in ["plain", "한글 제목", "Ünïcödé €"] {
            let Obj::Str(b) = text(s) else { panic!() };
            assert_eq!(decode_text(&b), s);
        }
        assert_eq!(decode_text(&[0x8d, b'q', 0x8e, 0x93]), "\u{201c}q\u{201d}\u{fb01}");
        assert_eq!(parse_color("#f00"), Some([1.0, 0.0, 0.0]));
        assert_eq!(color_hex(parse_color("#12ab34").unwrap()), "#12ab34");
        assert_eq!(color_hex(parse_color("rgb(255, 128, 0)").unwrap()), "#ff8000");
        assert_eq!(parse_color("nonsense"), None);
        assert_eq!(winansi("a€한"), vec![b'a', 0x80, b'?']);
        assert_eq!(fmt_num(1.0), "1");
        assert_eq!(fmt_num(-1e-16), "0");
        assert_eq!(fmt_num(0.119869), "0.119869");
        assert_eq!(fmt_num(2.50), "2.5");
    }
}
