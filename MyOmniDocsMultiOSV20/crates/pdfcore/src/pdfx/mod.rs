//! Files for a printing house: PDF/X-1a:2003 (inks only, nothing see-through), PDF/X-3:2003 (colours with a
//! profile too) and PDF/X-4 (see-through things and layers too). Writing them; the rules are in [`rules`].

mod flat;
mod icc;
mod ink;
mod paint;
mod rules;

use crate::cstream::Mat;
use crate::obj::{flate_stream, name, nums, text, Dict, Model, Obj, Stream};
use crate::pdfa::xml_escape;
use paint::{pack, Painter};
pub use ink::{with_press, Press, PROFILE as OWN_PROFILE};
pub use rules::check;
use std::collections::HashSet;

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Level {
    X1a,
    X3,
    X4,
}

impl Level {
    pub fn of(s: &str) -> Option<Level> {
        Some(match s {
            "x1a" => Level::X1a,
            "x3" => Level::X3,
            "x4" => Level::X4,
            _ => return None,
        })
    }

    fn version(self) -> &'static str {
        match self {
            Level::X1a => "PDF/X-1a:2003",
            Level::X3 => "PDF/X-3:2003",
            Level::X4 => "PDF/X-4",
        }
    }
}

/// Turns the document into a print file. `title` stands in for a missing one; `now` in seconds since 1970;
/// `dpi`: how fine pictures of see-through places are.
pub fn convert(m: &mut Model, level: Level, title: &str, now: i64, dpi: f64) -> Result<(), String> {
    let flat = level != Level::X4;
    if flat && ink::press().major > 2 {
        return Err("a color profile of version 4 can only go into PDF/X-4".into());
    }
    if flat {
        crate::layers::flatten(m, None)?;
    }
    stamp_notes(m);
    clean(m, flat);
    crate::pdfa::embed_fonts(m);
    let srgb = (level != Level::X1a).then(|| {
        let p = m.add(flate_stream(Dict::new().with("N", 3).with("Alternate", name("DeviceRGB")), &crate::optimize::srgb_icc()));
        Obj::Array(vec![name("ICCBased"), Obj::Ref(p)])
    });
    let mut over: Vec<(u32, Mat, Stream)> = Vec::new();
    if flat {
        flat::pictures(m, level == Level::X1a, dpi, |page, at, p| {
            let exact = pack(&p, false, true, srgb.as_ref());
            // Photographs are far smaller with a little loss; words and lines stay sharp.
            let small = (exact.data.len() > 1_500_000).then(|| pack(&p, true, true, srgb.as_ref())).filter(|s| s.data.len() * 3 < exact.data.len());
            over.push((page, at, small.unwrap_or(exact)));
        })?;
    }
    let mut painter = Painter::new(m, level, srgb);
    for p in painter.m.pages.clone() {
        painter.page(p)?;
    }
    for (page, at, s) in over {
        let im = m.add(s);
        let nm = crate::edit::add_resource(m, page, "XObject", "OmniFlat", Obj::Ref(im));
        crate::edit::overlay(m, page, &format!("q {} /{nm} Do Q\n", crate::edit::cm(at)));
    }
    if flat {
        old_fonts(m);
    }
    boxes(m);
    unpack_lzw(m);
    identify(m, level, title, now);
    Ok(())
}

/// Notes and fields that print become part of the page; after that none is left.
fn stamp_notes(m: &mut Model) {
    for p in m.pages.clone() {
        let list: Vec<u32> = m.dict(p).and_then(|d| m.rarray(d.get("Annots"))).map(|a| a.iter().filter_map(|o| o.as_ref_id()).collect()).unwrap_or_default();
        for a in list {
            let Some(d) = m.dict(a) else { continue };
            let f = m.rnum(d.get("F")).unwrap_or(0.0) as i64;
            if f & 4 != 0 && f & 2 == 0 && !matches!(d.name("Subtype"), Some(b"Popup" | b"Link" | b"TrapNet" | b"PrinterMark")) {
                crate::forms::stamp_appearance(m, p, a);
            }
        }
        if let Some(d) = m.dict_mut(p) {
            d.remove("Annots");
        }
    }
}

/// Everything a printing press has no use for, and what could change how the pages look.
fn clean(m: &mut Model, flat: bool) {
    let dest = m.catalog().and_then(|c| c.get("OpenAction")).filter(|o| m.resolve(o).as_array().is_some()).cloned();
    let mut names = m.catalog().and_then(|c| c.get("Names")).and_then(|o| m.rdict(o)).cloned().unwrap_or_default();
    for k in ["JavaScript", "AlternatePresentations", "Renditions"].into_iter().chain(flat.then_some("EmbeddedFiles")) {
        names.remove(k);
    }
    let layers = m.catalog().and_then(|c| c.get("OCProperties")).and_then(|o| m.rdict(o)).cloned().filter(|_| !flat).map(|mut o| {
        if let Some(mut d) = o.get("D").and_then(|d| m.rdict(d)).cloned() {
            d.remove("AS");
            if !d.contains("Name") {
                d.set("Name", text("Default"));
            }
            o.set("D", d);
        }
        o
    });
    let root = m.root;
    if let Some(c) = m.dict_mut(root) {
        for k in ["AA", "AcroForm", "OpenAction", "OCProperties", "Names", "Collection", "Perms", "Legal", "Requirements", "NeedsRendering", "DSS", "PieceInfo"] {
            c.remove(k);
        }
        if flat {
            c.remove("AF");
        }
        if let Some(o) = dest {
            c.set("OpenAction", o);
        }
        if !names.0.is_empty() {
            c.set("Names", names);
        }
        if let Some(o) = layers {
            c.set("OCProperties", o);
        }
    }
    for p in m.pages.clone() {
        if let Some(d) = m.dict_mut(p) {
            for k in ["AA", "Thumb", "PieceInfo", "Trans", "Dur", "PresSteps", "Tabs"] {
                d.remove(k);
            }
        }
    }
    // Bookmarks keep the places they lead to, without an action.
    let marks: Vec<(u32, Option<Obj>)> = m
        .objs
        .iter()
        .filter(|(_, o)| matches!(o, Obj::Dict(d) if d.contains("Title") && d.contains("Parent") && d.contains("A")))
        .filter_map(|(id, o)| Some((*id, o.as_dict()?.get("A").and_then(|a| m.rdict(a)).filter(|a| a.is_type("S", "GoTo")).and_then(|a| a.get("D")).cloned())))
        .collect();
    for (id, to) in marks {
        if let Some(d) = m.dict_mut(id) {
            d.remove("A");
            if let Some(to) = to {
                d.set("Dest", to);
            }
        }
    }
}

/// Font programs in the newer wrapping, unpacked to what older files know.
fn old_fonts(m: &mut Model) {
    let list: Vec<(u32, u32)> = m
        .objs
        .iter()
        .filter_map(|(id, o)| {
            let f = o.as_dict()?.get("FontFile3")?.as_ref_id()?;
            m.dict(f)?.is_type("Subtype", "OpenType").then_some((*id, f))
        })
        .collect();
    let composite: HashSet<u32> =
        m.objs.values().filter_map(|o| o.as_dict()).filter(|d| matches!(d.name("Subtype"), Some(b"CIDFontType0" | b"CIDFontType2"))).filter_map(|d| d.get("FontDescriptor")?.as_ref_id()).collect();
    for (desc, f) in list {
        let Some(data) = m.get(f).and_then(crate::cstream::decoded) else { continue };
        let long = |at: usize| data.get(at..at + 4).map_or(0, |b| u32::from_be_bytes([b[0], b[1], b[2], b[3]]) as usize);
        let n = data.get(4..6).map_or(0, |b| usize::from(b[0]) << 8 | usize::from(b[1]));
        let cff = (0..n).map(|i| 12 + 16 * i).find(|&at| data.get(at..at + 4) == Some(b"CFF ")).and_then(|at| data.get(long(at + 8)..long(at + 8) + long(at + 12)));
        let (key, new) = match cff {
            Some(c) => ("FontFile3", flate_stream(Dict::new().with("Subtype", name(if composite.contains(&desc) { "CIDFontType0C" } else { "Type1C" })), c)),
            None => ("FontFile2", flate_stream(Dict::new().with("Length1", data.len()), &data)),
        };
        let id = m.add(new);
        if let Some(d) = m.dict_mut(desc) {
            d.remove("FontFile3");
            d.set(key, Obj::Ref(id));
        }
    }
}

fn within(a: [f64; 4], b: [f64; 4]) -> bool {
    a[0] >= b[0] - 0.01 && a[1] >= b[1] - 0.01 && a[2] <= b[2] + 0.01 && a[3] <= b[3] + 0.01
}

fn meet(a: [f64; 4], b: [f64; 4]) -> Option<[f64; 4]> {
    let r = [a[0].max(b[0]), a[1].max(b[1]), a[2].min(b[2]), a[3].min(b[3])];
    (r[2] - r[0] > 1.0 && r[3] - r[1] > 1.0).then_some(r)
}

/// How large the finished sheet is, and how far the drawing goes over its edge.
fn boxes(m: &mut Model) {
    for p in m.pages.clone() {
        let get = |k: &str| m.dict(p).and_then(|d| m.rect(d.get(k)));
        let media = get("MediaBox").unwrap_or([0.0, 0.0, 612.0, 792.0]);
        let trim = ["TrimBox", "ArtBox", "CropBox"].iter().filter_map(|k| get(k)).find_map(|b| meet(b, media)).unwrap_or(media);
        let bleed = get("BleedBox").and_then(|b| meet(b, media)).filter(|b| within(trim, *b));
        let crop = get("CropBox").and_then(|b| meet(b, media));
        if let Some(d) = m.dict_mut(p) {
            d.set("MediaBox", nums(&media));
            d.set("TrimBox", nums(&trim));
            d.remove("ArtBox");
            for (k, b) in [("BleedBox", bleed), ("CropBox", crop)] {
                d.remove(k);
                if let Some(b) = b {
                    d.set(k, nums(&b));
                }
            }
        }
    }
}

/// Streams packed in the way that was once protected, packed in the usual one.
pub fn unpack_lzw(m: &mut Model) {
    let list: Vec<u32> = m.objs.iter().filter(|(_, o)| matches!(o, Obj::Stream(s) if filters(m, &s.dict).iter().any(|f| f == b"LZWDecode"))).map(|x| *x.0).collect();
    for id in list {
        let Some(Obj::Stream(s)) = m.get(id) else { continue };
        let Some(data) = crate::filters::decode(m, s) else { continue };
        let mut d = s.dict.clone();
        for k in ["Filter", "DecodeParms", "Length"] {
            d.remove(k);
        }
        m.objs.insert(id, Obj::Stream(flate_stream(d, &data)));
    }
}

fn filters(m: &Model, d: &Dict) -> Vec<Vec<u8>> {
    match d.get("Filter").map(|f| m.resolve(f)) {
        Some(Obj::Name(n)) => vec![n.clone()],
        Some(Obj::Array(a)) => a.iter().filter_map(|x| if let Obj::Name(n) = m.resolve(x) { Some(n.clone()) } else { None }).collect(),
        _ => vec![],
    }
}

/// "2026-12-20T09:30:00Z" of a time in seconds since 1970.
fn date(t: i64) -> String {
    let (days, s) = (t.div_euclid(86400), t.rem_euclid(86400));
    // Days to a date of the calendar, counted from March of the year 0.
    let z = days + 719_468;
    let (era, doe) = (z.div_euclid(146_097), z.rem_euclid(146_097));
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let (d, mo) = (doy - (153 * mp + 2) / 5 + 1, if mp < 10 { mp + 3 } else { mp - 9 });
    let y = yoe + era * 400 + i64::from(mo <= 2);
    format!("{y:04}-{mo:02}-{d:02}T{:02}:{:02}:{:02}Z", s / 3600, s / 60 % 60, s % 60)
}

/// What the file says about itself: which level it is, for which print condition, whose and when.
fn identify(m: &mut Model, level: Level, title: &str, now: i64) {
    let press = ink::press();
    let profile = m.add(flate_stream(Dict::new().with("N", 4), press.profile.as_deref().unwrap_or(&ink::PROFILE)));
    let known = press.condition.as_deref();
    let mut intent = Dict::new()
        .with("Type", name("OutputIntent"))
        .with("S", name("GTS_PDFX"))
        .with("OutputConditionIdentifier", Obj::Str(known.unwrap_or("Custom").as_bytes().to_vec()))
        .with("OutputCondition", text(&press.name))
        .with("Info", text(&match known {
            Some(k) if !press.name.contains(k) => format!("{} ({k})", press.name),
            _ => press.name.clone(),
        }))
        .with("DestOutputProfile", Obj::Ref(profile));
    if known.is_some() {
        intent.set("RegistryName", Obj::Str(b"http://www.color.org".to_vec()));
    }
    let now = date(now);
    let mut meta = crate::meta::read(m);
    for (k, v) in [("title", if title.is_empty() { "Document" } else { title }), ("creator", "MyOmniDocs"), ("created", now.as_str())] {
        if meta[k].as_str().is_none_or(|s| s.trim().is_empty()) {
            meta[k] = v.into();
        }
    }
    meta["producer"] = "MyOmniDocs".into();
    meta["modified"] = now.as_str().into();
    crate::meta::set(m, &meta);
    let trapped = m.info.and_then(|i| m.dict(i)).and_then(|d| d.name("Trapped")) == Some(b"True".as_slice());
    let xmp = packet(m, level, trapped);
    let md = m.add(Stream { dict: Dict::new().with("Type", name("Metadata")).with("Subtype", name("XML")), data: xmp.into_bytes().into() });
    if let Some(d) = m.info.and_then(|i| m.dict_mut(i)) {
        d.set("Trapped", name(if trapped { "True" } else { "False" }));
        d.remove("GTS_PDFXConformance");
        d.remove("GTS_PDFXVersion");
        if level != Level::X4 {
            d.set("GTS_PDFXVersion", Obj::Str(level.version().as_bytes().to_vec()));
        }
    }
    let root = m.root;
    if let Some(c) = m.dict_mut(root) {
        c.set("Metadata", Obj::Ref(md));
        c.set("OutputIntents", Obj::Array(vec![Obj::Dict(intent)]));
        c.remove("Version");
    }
    m.exact = Some(if level == Level::X4 { (1, 6) } else { (1, 4) });
}

fn packet(m: &Model, level: Level, trapped: bool) -> String {
    let meta = crate::meta::read(m);
    let get = |k: &str| xml_escape(meta[k].as_str().unwrap_or(""));
    let id: String = crate::crypto::sha256(&m.doc_id()).iter().map(|b| format!("{b:02x}")).collect();
    let uuid = format!("uuid:{}-{}-{}-{}-{}", &id[..8], &id[8..12], &id[12..16], &id[16..20], &id[20..32]);
    let mut x = String::from(
        "<?xpacket begin=\"\u{feff}\" id=\"W5M0MpCehiHzreSzNTczkc9d\"?>\n<x:xmpmeta xmlns:x=\"adobe:ns:meta/\">\n<rdf:RDF xmlns:rdf=\"http://www.w3.org/1999/02/22-rdf-syntax-ns#\">\n",
    );
    let mut block = |ns: &str, uri: &str, body: String| x += &format!("<rdf:Description rdf:about=\"\" xmlns:{ns}=\"{uri}\">{body}</rdf:Description>\n");
    let (ns, uri) = if level == Level::X4 { ("pdfxid", "http://www.npes.org/pdfx/ns/id/") } else { ("pdfx", "http://ns.adobe.com/pdfx/1.3/") };
    block(ns, uri, format!("<{ns}:GTS_PDFXVersion>{}</{ns}:GTS_PDFXVersion>", level.version()));
    let alt = |tag: &str, v: &str| if v.is_empty() { String::new() } else { format!("<dc:{tag}><rdf:Alt><rdf:li xml:lang=\"x-default\">{v}</rdf:li></rdf:Alt></dc:{tag}>") };
    let who = get("author");
    let who = if who.is_empty() { who } else { format!("<dc:creator><rdf:Seq><rdf:li>{who}</rdf:li></rdf:Seq></dc:creator>") };
    block("dc", "http://purl.org/dc/elements/1.1/", format!("<dc:format>application/pdf</dc:format>{}{who}{}", alt("title", &get("title")), alt("description", &get("subject"))));
    let keys = get("keywords");
    let keys = if keys.is_empty() { keys } else { format!("<pdf:Keywords>{keys}</pdf:Keywords>") };
    block("pdf", "http://ns.adobe.com/pdf/1.3/", format!("<pdf:Producer>{}</pdf:Producer><pdf:Trapped>{}</pdf:Trapped>{keys}", get("producer"), if trapped { "True" } else { "False" }));
    let (made, changed) = (get("created"), get("modified"));
    block("xmp", "http://ns.adobe.com/xap/1.0/", format!("<xmp:CreatorTool>{}</xmp:CreatorTool><xmp:CreateDate>{made}</xmp:CreateDate><xmp:ModifyDate>{changed}</xmp:ModifyDate><xmp:MetadataDate>{changed}</xmp:MetadataDate>", get("creator")));
    block(
        "xmpMM",
        "http://ns.adobe.com/xap/1.0/mm/",
        format!("<xmpMM:DocumentID>{uuid}</xmpMM:DocumentID><xmpMM:InstanceID>{uuid}</xmpMM:InstanceID><xmpMM:VersionID>1</xmpMM:VersionID><xmpMM:RenditionClass>default</xmpMM:RenditionClass>"),
    );
    x + "</rdf:RDF>\n</x:xmpmeta>\n<?xpacket end=\"w\"?>"
}

/// Pages in inks alone, as a print file of the first level has them: what is see-through merged into pictures,
/// every colour in process or named inks. `notes`: what prints of the notes and fields is drawn into the pages
/// first (and every layer is merged). Used to show the plates of a page and to convert its colours.
pub fn to_inks(m: &mut Model, pages: &[usize], dpi: f64, notes: bool) -> Result<(), String> {
    let ids: Vec<u32> = pages.iter().filter_map(|&p| m.pages.get(p).copied()).collect();
    if notes {
        crate::layers::flatten(m, None)?;
        stamp_notes(m);
    }
    let mut over: Vec<(u32, Mat, Stream)> = Vec::new();
    flat::pictures(m, true, dpi, |page, at, p| {
        if ids.contains(&page) {
            over.push((page, at, pack(&p, false, true, None)));
        }
    })?;
    let mut painter = Painter::new(m, Level::X1a, None);
    for &p in &ids {
        painter.page(p)?;
    }
    for (page, at, s) in over {
        let im = m.add(s);
        let nm = crate::edit::add_resource(m, page, "XObject", "OmniFlat", Obj::Ref(im));
        crate::edit::overlay(m, page, &format!("q {} /{nm} Do Q\n", crate::edit::cm(at)));
    }
    Ok(())
}

/// The places of a page where something is see-through (in the page's own space, y up): what a print file
/// without see-through things has to turn into pictures.
pub fn see_through(m: &Model, page: usize) -> Result<Vec<[f64; 4]>, String> {
    flat::areas(m, page)
}

/// What is see-through on the pages merged into pictures (with screen colours, `dpi` pixels to the inch) and
/// taken out of what is drawn: a page that looks the same without transparency.
pub fn flatten_see_through(m: &mut Model, pages: &[usize], dpi: f64) -> Result<usize, String> {
    let ids: Vec<u32> = pages.iter().filter_map(|&p| m.pages.get(p).copied()).collect();
    let srgb = {
        let p = m.add(flate_stream(Dict::new().with("N", 3).with("Alternate", name("DeviceRGB")), &crate::optimize::srgb_icc()));
        Obj::Array(vec![name("ICCBased"), Obj::Ref(p)])
    };
    let mut over: Vec<(u32, Mat, Stream)> = Vec::new();
    flat::pictures(m, false, dpi, |page, at, p| {
        if ids.contains(&page) {
            over.push((page, at, pack(&p, false, true, Some(&srgb))));
        }
    })?;
    let count = over.len();
    if count == 0 {
        return Ok(0);
    }
    let mut painter = Painter::new(m, Level::X3, Some(srgb.clone()));
    for &p in &ids {
        if over.iter().any(|o| o.0 == p) {
            painter.page(p)?;
        }
    }
    for (page, at, s) in over {
        let im = m.add(s);
        let nm = crate::edit::add_resource(m, page, "XObject", "OmniFlat", Obj::Ref(im));
        crate::edit::overlay(m, page, &format!("q {} /{nm} Do Q\n", crate::edit::cm(at)));
    }
    Ok(count)
}

/// The values of a function (or of several, one for each colour) at the places given.
pub fn function_values(m: &Model, f: &Obj, at: &[Vec<f64>]) -> Option<Vec<Vec<f64>>> {
    paint::values(m, f, at)
}

/// The colour on the screen that process inks (0–1 each) print in the printing condition in use.
pub fn screen_of_inks(inks: [f64; 4]) -> [f64; 3] {
    ink::screen(inks)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inks_on_the_screen() {
        let white = screen_of_inks([0.0; 4]);
        assert!(white.iter().all(|v| *v > 0.9), "{white:?}");
        let black = screen_of_inks([0.0, 0.0, 0.0, 1.0]);
        assert!(black.iter().all(|v| *v < 0.35), "{black:?}");
        let cyan = screen_of_inks([1.0, 0.0, 0.0, 0.0]);
        assert!(cyan[0] < 0.3 && cyan[2] > 0.6, "{cyan:?}");
    }

    #[test]
    fn a_page_in_inks_has_no_screen_colours_left() {
        let mut m = crate::edit::empty_model();
        let c = m.add(flate_stream(Dict::new(), b"1 0 0 rg 10 10 100 100 re f 0 0 1 RG 4 w 0 0 m 200 200 l S"));
        let p = m.add(Dict::new().with("Type", name("Page")).with("MediaBox", nums(&[0.0, 0.0, 300.0, 400.0])).with("Contents", Obj::Ref(c)));
        m.pages.push(p);
        m.sync_pages();
        to_inks(&mut m, &[0], 150.0, true).unwrap();
        let s = String::from_utf8_lossy(&crate::cstream::page_content(&m, p).unwrap()).into_owned();
        assert!(!s.contains(" rg") && !s.contains(" RG") && s.contains(" k") && s.contains(" K"), "{s}");
    }

    #[test]
    fn dates_of_the_calendar() {
        assert_eq!(date(0), "1970-01-01T00:00:00Z");
        assert_eq!(date(1_709_210_096), "2024-02-29T12:34:56Z");
        assert_eq!(date(1_798_675_200), "2026-12-31T00:00:00Z");
    }

    #[test]
    fn an_empty_document_becomes_one_of_every_level() {
        for (s, v) in [("x1a", (1, 4)), ("x3", (1, 4)), ("x4", (1, 6))] {
            let l = Level::of(s).unwrap();
            let mut m = crate::edit::empty_model();
            let p = m.add(Dict::new().with("Type", name("Page")).with("MediaBox", nums(&[0.0, 0.0, 300.0, 400.0])));
            m.pages.push(p);
            m.sync_pages();
            assert!(check(&m, l).iter().any(|i| i.code == "boxes"));
            convert(&mut m, l, "A title", 1_798_675_200, 300.0).unwrap();
            assert_eq!(check(&m, l), vec![]);
            assert!(m.write().starts_with(format!("%PDF-{}.{}\n", v.0, v.1).as_bytes()));
        }
    }
}
