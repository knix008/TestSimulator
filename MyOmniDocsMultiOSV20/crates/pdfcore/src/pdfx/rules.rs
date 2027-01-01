//! The rules of the print levels that can be checked here.

use super::paint::{indexed, space, Space};
use super::{filters, within, Level};
use crate::cstream::parse;
use crate::geom::View;
use crate::obj::{name, Dict, Model, Obj};
use crate::pdfa::{add, is_font_embedded, xmp_of, Issue};
use crate::redact::{inline_image, res_entry};
use std::collections::HashSet;

/// The rules of the level the document breaks.
pub fn check(m: &Model, level: Level) -> Vec<Issue> {
    let mut c = Rules { m, level, flat: level != Level::X4, out: Vec::new() };
    c.file();
    c.pages();
    for id in m.live() {
        c.object(id);
    }
    c.out
}

struct Rules<'a> {
    m: &'a Model,
    level: Level,
    flat: bool,
    out: Vec<Issue>,
}

impl Rules<'_> {
    fn add(&mut self, code: &'static str, detail: &str) {
        add(&mut self.out, code, detail.into());
    }

    /// What the file says about itself, and what hangs on the document as a whole.
    fn file(&mut self) {
        let m = self.m;
        let info = m.info.and_then(|i| m.dict(i)).cloned().unwrap_or_default();
        let cat = m.catalog().cloned().unwrap_or_default();
        let want = self.level.version();
        let said = if self.flat {
            info.get("GTS_PDFXVersion").and_then(|o| m.resolve(o).as_str_bytes()) == Some(want.as_bytes())
        } else {
            xmp_of(m).is_some_and(|x| x.contains(&format!("<pdfxid:GTS_PDFXVersion>{want}</")) || x.contains(&format!("pdfxid:GTS_PDFXVersion=\"{want}\"")))
        };
        if !said {
            self.add("xVersion", &format!("the file does not say that it is {want}"));
        }
        let intent = m.rarray(cat.get("OutputIntents")).is_some_and(|a| {
            a.iter().filter_map(|o| m.rdict(o)).any(|d| {
                let profile = d.get("DestOutputProfile").and_then(|p| m.rdict(p));
                // A condition known by its registered name needs no profile in the older levels.
                let fine = profile.map_or(self.flat && d.contains("RegistryName"), |p| m.rnum(p.get("N")) == Some(4.0));
                d.name("S") == Some(b"GTS_PDFX".as_slice()) && d.contains("OutputConditionIdentifier") && fine
            })
        });
        if !intent {
            self.add("xIntent", "no print condition with a profile for inks");
        }
        if !matches!(info.name("Trapped"), Some(b"True" | b"False")) {
            self.add("trapped", "");
        }
        for k in ["Title", "CreationDate", "ModDate"] {
            if info.get(k).and_then(|o| m.resolve(o).as_str_bytes()).is_none_or(|b| b.is_empty()) {
                self.add("xInfo", k);
            }
        }
        let names = cat.get("Names").and_then(|o| m.rdict(o)).cloned().unwrap_or_default();
        if names.contains("JavaScript") {
            self.add("javascript", "document actions");
        }
        if cat.contains("AA") || cat.get("OpenAction").is_some_and(|a| m.rdict(a).is_some()) {
            self.add("xAction", "");
        }
        if cat.contains("AcroForm") {
            self.add("xForms", "");
        }
        if self.flat && names.contains("EmbeddedFiles") {
            self.add("embeddedFiles", "");
        }
        if self.flat && cat.contains("OCProperties") {
            self.add("xLayers", "");
        }
    }

    fn pages(&mut self) {
        let m = self.m;
        for (i, &p) in m.pages.iter().enumerate() {
            let Some(d) = m.dict(p) else { continue };
            let get = |k: &str| m.rect(d.get(k));
            let (media, trim, art, bleed) = (get("MediaBox").unwrap_or(View::of(m, p).bx), get("TrimBox"), get("ArtBox"), get("BleedBox"));
            let sheet = trim.or(art).filter(|_| trim.is_none() || art.is_none());
            if !sheet.is_some_and(|s| within(s, bleed.unwrap_or(media)) && bleed.is_none_or(|b| within(b, media))) {
                self.add("boxes", &format!("page {}", i + 1));
            }
            let area = bleed.or(sheet).unwrap_or(media);
            for a in m.rarray(d.get("Annots")).into_iter().flatten().filter_map(|a| m.rdict(a)) {
                let r = m.rect(a.get("Rect")).unwrap_or([0.0; 4]);
                let on = r[0] < area[2] && r[2] > area[0] && r[1] < area[3] && r[3] > area[1];
                if on && !matches!(a.name("Subtype"), Some(b"TrapNet" | b"PrinterMark")) {
                    self.add("xNotes", &String::from_utf8_lossy(a.name("Subtype").unwrap_or_default()));
                }
            }
            if d.contains("AA") {
                self.add("xAction", "");
            }
            let res = d.get("Resources").and_then(|r| m.rdict(r)).cloned().unwrap_or_default();
            self.drawing(&crate::cstream::page_content(m, p).unwrap_or_default(), &res);
        }
    }

    fn object(&mut self, id: u32) {
        let m = self.m;
        let Some(o) = m.get(id) else { return };
        let Some(d) = o.as_dict() else { return };
        let res = || d.get("Resources").and_then(|r| m.rdict(r)).cloned().unwrap_or_default();
        if let Obj::Stream(s) = o {
            let f = filters(m, d);
            if d.contains("F") || d.contains("FFilter") {
                self.add("externalStream", "");
            }
            if f.iter().any(|f| f == b"LZWDecode") {
                self.add("lzw", "");
            }
            if d.is_type("Subtype", "PS") || d.contains("OPI") {
                self.add("postscript", "");
            }
            if d.is_type("Subtype", "Image") {
                if self.flat && f.iter().any(|f| f == b"JPXDecode") {
                    self.add("jpeg2000", "");
                }
                if d.contains("Alternates") {
                    self.add("alternates", "");
                }
                if self.flat && d.get("SMask").is_some_and(|s| m.rdict(s).is_some()) {
                    self.add("transparency", "");
                }
                if let Some(c) = d.get("ColorSpace") {
                    self.colour(c, false);
                }
            }
            if d.is_type("Subtype", "Form") || m.rnum(d.get("PatternType")) == Some(1.0) {
                self.drawing(&crate::filters::decode(m, s).unwrap_or_default(), &res());
            }
        }
        if d.contains("ShadingType") {
            self.shading(d);
        }
        // Values written out inside others.
        let own = d.get("Resources").and_then(|r| r.as_dict());
        let inner = |k: &str| [Some(d), own].into_iter().flatten().filter_map(|d| d.get(k)).filter_map(|v| v.as_dict()).flat_map(|d| d.0.iter().filter_map(|x| x.1.as_dict()).chain([d])).collect::<Vec<_>>();
        for s in inner("Shading") {
            self.shading(s);
        }
        for g in inner("ExtGState") {
            self.state(g);
        }
        if d.is_type("Type", "ExtGState") || ["ca", "CA", "BM"].iter().any(|k| d.contains(k)) && !d.contains("Subtype") {
            self.state(d);
        }
        if let Some(g) = d.get("Group").and_then(|g| m.rdict(g)).filter(|g| g.is_type("S", "Transparency")) {
            if self.flat {
                self.add("transparency", "");
            } else if let Some(c) = g.get("CS") {
                self.colour(c, false);
            }
        }
        let font = d.is_type("Type", "Font") || d.contains("BaseFont") && d.contains("Subtype");
        // The parts of a composite font are looked at with it.
        if font && !matches!(d.name("Subtype"), Some(b"CIDFontType0" | b"CIDFontType2")) && !is_font_embedded(m, d) {
            self.add("fontNotEmbedded", &String::from_utf8_lossy(d.name("BaseFont").unwrap_or_default()));
        }
        if d.is_type("Subtype", "Type3") {
            let res = res();
            for c in d.get("CharProcs").and_then(|c| m.rdict(c)).into_iter().flat_map(|c| c.0.iter()) {
                self.drawing(&crate::cstream::decoded(m.resolve(&c.1)).unwrap_or_default(), &res);
            }
        }
        if d.contains("A") && d.contains("Title") && d.contains("Parent") {
            self.add("xAction", "bookmarks");
        }
    }

    fn shading(&mut self, d: &Dict) {
        if let (true, Some(c)) = (d.contains("ShadingType"), d.get("ColorSpace")) {
            self.colour(c, false);
        }
    }

    fn state(&mut self, d: &Dict) {
        let m = self.m;
        let usual = |o: Option<&Obj>, n: &[&[u8]]| o.is_none_or(|o| matches!(m.resolve(o), Obj::Name(x) if n.contains(&x.as_slice())));
        if d.contains("TR") || !usual(d.get("TR2"), &[b"Default"]) || d.contains("HTP") {
            self.add("transfer", "");
        }
        if self.flat && (["ca", "CA"].iter().any(|k| m.rnum(d.get(k)).is_some_and(|v| v < 1.0)) || !usual(d.get("BM"), &[b"Normal", b"Compatible"]) || !usual(d.get("SMask"), &[b"None"])) {
            self.add("transparency", "");
        }
    }

    /// A colour space the level does not know. `defined`: plain screen colours have a profile where it is used.
    fn colour(&mut self, c: &Obj, defined: bool) {
        let m = self.m;
        let a = m.resolve(c).as_array();
        let inks = self.level == Level::X1a;
        match space(m, c) {
            Space::Spot(_) => {
                if let Some(alt) = a.and_then(|a| a.get(2)) {
                    self.colour(alt, defined);
                }
            }
            Space::Pattern(_) => {
                if let Some(b) = a.and_then(|a| a.get(1)) {
                    self.colour(b, defined);
                }
            }
            Space::Other(o) if indexed(m, &o).is_some() => {
                if let Some((b, _)) = indexed(m, &o) {
                    self.colour(b, defined);
                }
            }
            Space::Rgb | Space::Other(_) if inks => self.add("rgb", ""),
            Space::Gray | Space::Cmyk if inks && a.is_some_and(|a| a.len() > 1) => self.add("rgb", "profiles"),
            Space::Rgb if !inks && !defined && a.is_none_or(|a| a.len() < 2) => self.add("rgbNoProfile", ""),
            _ => {}
        }
    }

    /// The colours the instructions of a stream set.
    fn drawing(&mut self, data: &[u8], res: &Dict) {
        let m = self.m;
        let defined = res_entry(m, res, "ColorSpace", b"DefaultRGB").is_some();
        let mut done: HashSet<Vec<u8>> = HashSet::new();
        for i in parse(data) {
            match i.op.as_str() {
                "rg" | "RG" if done.insert(b"rg".to_vec()) => self.colour(&name("DeviceRGB"), defined),
                "cs" | "CS" => {
                    let Some(Obj::Name(n)) = i.args.first() else { continue };
                    if done.insert([b"cs ", n.as_slice()].concat()) {
                        let c = res_entry(m, res, "ColorSpace", n).unwrap_or_else(|| Obj::Name(n.clone()));
                        self.colour(&c, defined);
                    }
                }
                "BI" => {
                    let Some(s) = i.raw.as_ref().and_then(|r| inline_image(m, r, res)) else { continue };
                    if filters(m, &s.dict).iter().any(|f| f == b"LZWDecode") {
                        self.add("lzw", "");
                    }
                    if let Some(c) = s.dict.get("ColorSpace") {
                        self.colour(c, defined);
                    }
                }
                _ => {}
            }
        }
    }
}
