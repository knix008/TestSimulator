//! Files embedded in a document. In the model such a file is a picture (how it looks, or an icon) with
//! the object's storage beside it (`ObjX::ole`): a compound file, as the word processor formats and the
//! HWP family hold it. Office files of today stand in it as a `Package`, those of 97–2003 are storages
//! themselves, any other file is wrapped in a packager's object with its name.

use crate::model::{for_each_inline_mut, Document, Image, Inline, Marks, Paragraph};
use crate::util::{self, ZipIn, ZipOut};
use std::io::{Cursor, Read, Write};

const NATIVE: &str = "\u{1}Ole10Native";
const PACKAGE: &str = "Package";
const INFO: &str = "\u{3}ObjInfo";
const PACKAGE_CLASS: &str = "0003000c-0000-0000-c000-000000000046";

/// The kinds of office files: extension, the name of its kind, its class, its content type.
pub const KINDS: [(&str, &str, &str, &str); 10] = [
    ("xls", "Excel.Sheet.8", "00020820-0000-0000-c000-000000000046", "application/vnd.ms-excel"),
    ("doc", "Word.Document.8", "00020906-0000-0000-c000-000000000046", "application/msword"),
    ("ppt", "PowerPoint.Show.8", "64818d10-4f9b-11cf-86ea-00aa00b929e8", "application/vnd.ms-powerpoint"),
    ("xlsx", "Excel.Sheet.12", "00020830-0000-0000-c000-000000000046", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
    ("docx", "Word.Document.12", "f4754c9b-64f5-4b40-8af4-679732ac0607", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
    ("pptx", "PowerPoint.Show.12", "cf4f55f4-8f87-4d47-80bb-5808164bb3f8", "application/vnd.openxmlformats-officedocument.presentationml.presentation"),
    ("xlsm", "Excel.SheetMacroEnabled.12", "00020832-0000-0000-c000-000000000046", "application/vnd.ms-excel.sheet.macroEnabled.12"),
    ("xlsb", "Excel.SheetBinaryMacroEnabled.12", "00020833-0000-0000-c000-000000000046", "application/vnd.ms-excel.sheet.binary.macroEnabled.12"),
    ("docm", "Word.DocumentMacroEnabled.12", "18a06b6b-2f3f-4e2b-a611-52be631b2d22", "application/vnd.ms-word.document.macroEnabled.12"),
    ("pptm", "PowerPoint.ShowMacroEnabled.12", "dc020317-e6e2-4a62-b9fa-b3efe16626f4", "application/vnd.ms-powerpoint.presentation.macroEnabled.12"),
];

/// OpenDocument files: extension and content type.
const ODF: [(&str, &str); 4] = [
    ("odt", "application/vnd.oasis.opendocument.text"),
    ("ods", "application/vnd.oasis.opendocument.spreadsheet"),
    ("odp", "application/vnd.oasis.opendocument.presentation"),
    ("odg", "application/vnd.oasis.opendocument.graphics"),
];

fn ext_of(name: &str) -> String {
    name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default()
}

pub fn content_type(ext: &str) -> &'static str {
    KINDS.iter().find(|k| k.0 == ext).map(|k| k.3).or_else(|| ODF.iter().find(|k| k.0 == ext).map(|k| k.1)).unwrap_or(match ext {
        "bin" => "application/vnd.openxmlformats-officedocument.oleObject",
        "vsdx" => "application/vnd.ms-visio.drawing",
        "sldx" => "application/vnd.openxmlformats-officedocument.presentationml.slide",
        "pdf" => "application/pdf",
        _ => "application/octet-stream",
    })
}

type Compound = cfb::CompoundFile<Cursor<Vec<u8>>>;

fn is_compound(data: &[u8]) -> bool {
    data.starts_with(&[0xD0, 0xCF, 0x11, 0xE0])
}

fn create() -> Option<Compound> {
    cfb::CompoundFile::create(Cursor::new(Vec::new())).ok()
}

/// The finished file, without the times it was made at: the same object always gives the same bytes.
fn finish(mut c: Compound) -> Option<Vec<u8>> {
    let storages: Vec<std::path::PathBuf> = c.walk().filter(|e| !e.is_stream()).map(|e| e.path().to_path_buf()).collect();
    for path in storages {
        c.set_created_time(&path, web_time::UNIX_EPOCH).ok()?;
        c.set_modified_time(&path, web_time::UNIX_EPOCH).ok()?;
    }
    c.flush().ok()?;
    Some(c.into_inner().into_inner())
}

fn read(c: &mut Compound, path: impl AsRef<std::path::Path>) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    c.open_stream(path).ok()?.read_to_end(&mut out).ok()?;
    Some(out)
}

fn open(data: &[u8]) -> Option<Compound> {
    cfb::CompoundFile::open(Cursor::new(data.to_vec())).ok()
}

/// A package object around a file.
pub fn wrap(name: &str, data: &[u8]) -> util::Result<Vec<u8>> {
    let mut body: Vec<u8> = Vec::with_capacity(data.len() + 256);
    native(&mut body, name, data);
    let packed = || {
        let mut c = create()?;
        let mut s = c.create_stream(format!("/{NATIVE}")).ok()?;
        s.write_all(&(body.len() as u32).to_le_bytes()).and_then(|()| s.write_all(&body)).ok()?;
        drop(s);
        c.set_storage_clsid("/", PACKAGE_CLASS.parse().ok()?).ok()?;
        finish(c)
    };
    packed().ok_or_else(|| "the file cannot be packed".into())
}

/// A packager's data: the file's name, where it was, the file, and the names again in full.
fn native(body: &mut Vec<u8>, name: &str, data: &[u8]) {
    let text = |b: &mut Vec<u8>, s: &str| {
        // The label is in the system's code page: letters outside ASCII have no common form there.
        b.extend(s.chars().map(|c| if c.is_ascii() { c as u8 } else { b'_' }));
        b.push(0);
    };
    body.extend(2u16.to_le_bytes());
    text(body, name);
    text(body, name);
    body.extend(0x0003_0000u32.to_le_bytes());
    body.extend((name.chars().count() as u32 + 1).to_le_bytes());
    text(body, name);
    body.extend((data.len() as u32).to_le_bytes());
    body.extend(data);
    for _ in 0..3 {
        let wide: Vec<u16> = name.encode_utf16().collect();
        body.extend((wide.len() as u32).to_le_bytes());
        body.extend(wide.iter().flat_map(|c| c.to_le_bytes()));
    }
}

fn read_native(b: &[u8]) -> Option<(String, Vec<u8>)> {
    let mut at = 2;
    let text = |at: &mut usize| -> Option<String> {
        let end = b.get(*at..)?.iter().position(|c| *c == 0)? + *at;
        let s = util::decode_text(&b[*at..end]);
        *at = end + 1;
        Some(s)
    };
    let label = text(&mut at)?;
    text(&mut at)?;
    at += 4;
    let n32 = |at: usize| Some(u32::from_le_bytes(b.get(at..at.checked_add(4)?)?.try_into().ok()?) as usize);
    at = at.checked_add(4)?.checked_add(n32(at)?)?;
    let len = n32(at)?;
    let data = b.get(at + 4..(at + 4).checked_add(len)?)?.to_vec();
    // The last of the wide names is the label.
    let mut wide = None;
    let mut w = at + 4 + len;
    while let Some(n) = n32(w) {
        let Some(s) = n.checked_mul(2).and_then(|n| b.get(w + 4..(w + 4).checked_add(n)?)) else { break };
        wide = Some(String::from_utf16_lossy(&s.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect::<Vec<_>>()));
        w += 4 + n * 2;
    }
    let name = wide.filter(|w| !w.is_empty()).unwrap_or(label);
    Some((name.rsplit(['/', '\\']).next().unwrap_or("").to_string(), data))
}

/// The file inside a package object: its name and its bytes.
pub fn unwrap(bytes: &[u8]) -> Option<(String, Vec<u8>)> {
    read_native(read(&mut open(bytes)?, format!("/{NATIVE}"))?.get(4..)?)
}

/// A file as an object's storage.
pub fn storage(name: &str, data: &[u8]) -> Option<Vec<u8>> {
    let ext = ext_of(name);
    if let Some((_, _, class, _)) = KINDS.iter().find(|k| k.0 == ext) {
        let class = class.parse().ok()?;
        if ext.len() == 3 && is_compound(data) {
            let mut c = open(data)?;
            if !c.root_entry().clsid().is_nil() {
                return Some(data.to_vec());
            }
            c.set_storage_clsid("/", class).ok()?;
            c.flush().ok()?;
            return Some(c.into_inner().into_inner());
        }
        if ext.len() > 3 {
            let mut c = create()?;
            c.create_stream(format!("/{PACKAGE}")).ok()?.write_all(data).ok()?;
            c.set_storage_clsid("/", class).ok()?;
            return finish(c);
        }
    }
    wrap(if name.is_empty() { "file" } else { name }, data).ok()
}

/// What a package is: the extension of its kind.
fn package_kind(data: &[u8]) -> &'static str {
    let Ok(mut zip) = ZipIn::open(data) else { return "bin" };
    if let Some(kind) = zip.text("mimetype") {
        return ODF.iter().find(|k| k.1 == kind.trim()).map_or("zip", |k| k.0);
    }
    let types = zip.text("[Content_Types].xml").unwrap_or_default();
    let main = types.split("<Override").find(|o| o.contains(".main") || o.contains("drawing.main"));
    match main.unwrap_or("") {
        m if m.contains("sheet.binary") => "xlsb",
        m if m.contains("ms-excel") => "xlsm",
        m if m.contains("ms-word") => "docm",
        m if m.contains("ms-powerpoint") => "pptm",
        m if m.contains("spreadsheetml") => "xlsx",
        m if m.contains("wordprocessingml") => "docx",
        m if m.contains("presentationml.slide.") => "sldx",
        m if m.contains("presentationml") => "pptx",
        m if m.contains("visio") => "vsdx",
        _ if zip.has("xl/workbook.bin") => "xlsb",
        _ if zip.has("xl/workbook.xml") => "xlsx",
        _ if zip.has("word/document.xml") => "docx",
        _ if zip.has("ppt/presentation.xml") => "pptx",
        _ => "zip",
    }
}

/// A name for a package by its kind.
pub fn package_name(data: &[u8]) -> Option<String> {
    Some(package_kind(data)).filter(|k| *k != "bin").map(|k| format!("object.{k}"))
}

/// The file an object holds, as a program opens it, and its name (`object.…` when it does not say one).
pub fn file_of(data: &[u8]) -> Option<(String, Vec<u8>)> {
    if let Some(found) = unwrap(data) {
        return Some(found);
    }
    let mut c = open(data)?;
    let has = |c: &Compound, name: &str| c.is_stream(format!("/{name}"));
    for name in [PACKAGE, "EmbeddedOdf"] {
        if has(&c, name) {
            let b = read(&mut c, format!("/{name}"))?;
            return Some((format!("object.{}", package_kind(&b)), b));
        }
    }
    if let Some(b) = read(&mut c, "/CONTENTS").filter(|b| b.starts_with(b"%PDF")) {
        return Some(("object.pdf".into(), b));
    }
    let ext = if has(&c, "WordDocument") {
        "doc"
    } else if has(&c, "PowerPoint Document") {
        "ppt"
    } else if has(&c, "Workbook") || has(&c, "Book") {
        "xls"
    } else {
        return None;
    };
    Some((format!("object.{ext}"), data.to_vec()))
}

/// What programs call an object's kind, as far as its storage says.
pub fn prog_of(data: &[u8]) -> String {
    let Some(mut c) = open(data) else { return PACKAGE.into() };
    let class = c.root_entry().clsid().to_string();
    if let Some(k) = KINDS.iter().find(|k| k.2 == class) {
        return k.1.into();
    }
    if c.is_stream(format!("/{NATIVE}")) {
        return PACKAGE.into();
    }
    // Its description: three texts, the last of them the name.
    if let Some(d) = read(&mut c, "/\u{1}CompObj") {
        let mut at = 28;
        let mut last = String::new();
        for _ in 0..3 {
            let Some(len) = d.get(at..at + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize).filter(|n| *n < 400) else { break };
            let Some(text) = d.get(at + 4..at + 4 + len) else { break };
            last = String::from_utf8_lossy(text).trim_end_matches('\0').to_string();
            at += 4 + len;
        }
        if !last.is_empty() && last.chars().all(|c| c.is_ascii_alphanumeric() || ".-_".contains(c)) {
            return last;
        }
    }
    file_of(data).and_then(|(name, _)| KINDS.iter().find(|k| k.0 == ext_of(&name)).map(|k| k.1.to_string())).unwrap_or_else(|| PACKAGE.into())
}

/// The picture that stands for a file that does not show itself: a sheet of paper.
pub fn icon() -> String {
    let (w, h, fold) = (48usize, 48usize, 10usize);
    let (left, right, top, bottom) = (9, 39, 4, 44);
    let mut rgba = vec![0u8; w * h * 4];
    for y in top..bottom {
        for x in left..right {
            let cut = x + fold >= right && y < top + fold;
            if cut && x - (right - fold) > y - top {
                continue;
            }
            let edge = x == left || x == right - 1 || y == top || y == bottom - 1 || (cut && x - (right - fold) == y - top) || (x >= right - fold && y == top + fold - 1) || (x == right - fold && y < top + fold);
            let line = y > top + 13 && y < bottom - 5 && (y - top) % 5 == 0 && x > left + 5 && x < right - 6;
            let color = if edge { [0x5b, 0x6b, 0x7f] } else if line { [0x9f, 0xb3, 0xc8] } else if cut { [0xdc, 0xe4, 0xec] } else { [0xff, 0xff, 0xff] };
            let at = (y * w + x) * 4;
            rgba[at..at + 3].copy_from_slice(&color);
            rgba[at + 3] = 0xff;
        }
    }
    crate::picconv::png(w, h, 6, &rgba).map(|b| util::data_url(&b, "icon.png")).unwrap_or_default()
}

pub fn url(storage: &[u8]) -> String {
    use base64::Engine;
    format!("data:application/octet-stream;base64,{}", base64::engine::general_purpose::STANDARD.encode(storage))
}

/// An embedded object of the model, ready for a file format.
pub struct Embedded {
    /// The name of its kind.
    pub prog: String,
    /// The file it holds, if any, and its name.
    pub file: Option<(String, Vec<u8>)>,
    pub storage: Vec<u8>,
    pub as_icon: bool,
}

impl Embedded {
    /// The file that goes into a package as it is: not the storage, and not a packager's own object.
    pub fn plain(&self) -> Option<(String, &[u8])> {
        let (name, data) = self.file.as_ref()?;
        let ext = ext_of(name);
        (self.prog != PACKAGE && unwrap(&self.storage).is_none() && !is_compound(data) && !ext.is_empty() && ext.len() < 6 && ext.is_ascii()).then_some((ext, data.as_slice()))
    }

    pub fn name(&self) -> &str {
        self.file.as_ref().map_or("", |f| f.0.as_str())
    }

    /// The object as `.rtf` has it: its kind, and its storage (of a packager's object: the data in it).
    pub fn rtf_data(&self) -> Vec<u8> {
        let own = (self.prog == PACKAGE).then(|| read(&mut open(&self.storage)?, format!("/{NATIVE}"))).flatten().and_then(|b| b.get(4..).map(<[u8]>::to_vec));
        let data = own.as_deref().unwrap_or(&self.storage);
        let mut out = Vec::with_capacity(data.len() + 64);
        out.extend(0x0501u32.to_le_bytes());
        out.extend(2u32.to_le_bytes());
        out.extend((self.prog.len() as u32 + 1).to_le_bytes());
        out.extend(self.prog.as_bytes());
        out.push(0);
        out.extend([0u8; 8]);
        out.extend((data.len() as u32).to_le_bytes());
        out.extend(data);
        // (No picture of its own: the result says how it looks.)
        out.extend(0x0501u32.to_le_bytes());
        out.extend([0u8; 4]);
        out
    }
}

/// The storage in an `.rtf` object's data, and the name of its kind.
pub fn from_rtf_data(b: &[u8]) -> Option<(String, Vec<u8>)> {
    let n = |at: usize| Some(u32::from_le_bytes(b.get(at..at.checked_add(4)?)?.try_into().ok()?) as usize);
    if n(4)? != 2 {
        return None;
    }
    let mut at = 8;
    let mut prog = String::new();
    for k in 0..3 {
        let len = n(at)?;
        let text = b.get(at + 4..(at + 4).checked_add(len)?)?;
        if k == 0 {
            prog = String::from_utf8_lossy(text).trim_end_matches('\0').to_string();
        }
        at += 4 + len;
    }
    let len = n(at)?;
    let data = b.get(at + 4..).map(|d| &d[..len.min(d.len())])?;
    if is_compound(data) {
        return Some((prog, data.to_vec()));
    }
    let (name, file) = read_native(data).filter(|_| prog.eq_ignore_ascii_case(PACKAGE))?;
    Some((prog, wrap(&name, &file).ok()?))
}

/// The object of a picture. (A chart is written as one.)
pub fn of(image: &Image) -> Option<Embedded> {
    if image.graphic.is_some() {
        return None;
    }
    let obj = image.fx.obj.as_deref().filter(|o| !o.ole.is_empty())?;
    let storage = util::parse_data_url(&obj.ole)?.1;
    if !is_compound(&storage) {
        return None;
    }
    let file = file_of(&storage).map(|(name, data)| (if obj.ole_name.is_empty() { name } else { obj.ole_name.clone() }, data));
    Some(Embedded { prog: if obj.ole_prog.is_empty() { prog_of(&storage) } else { obj.ole_prog.clone() }, file, as_icon: obj.as_icon, storage })
}

/// Gives a picture the object it stands for; `name` and `prog`: "" when nothing says them.
pub fn put(image: &mut Image, storage: &[u8], name: &str, prog: &str, as_icon: bool) {
    if image.src.is_empty() {
        image.src = icon();
        if image.width <= 0.0 || image.height <= 0.0 {
            (image.width, image.height) = (36.0, 36.0);
        }
    }
    let said = file_of(storage).map(|f| f.0).unwrap_or_default();
    let usual = prog_of(storage);
    let obj = image.fx.more();
    obj.ole = url(storage);
    obj.ole_name = if name == said { String::new() } else { name.into() };
    obj.ole_prog = if prog == usual { String::new() } else { prog.into() };
    obj.as_icon = as_icon;
}

/// A file as an object of a document, shown as an icon with its name as the description.
pub fn picture(name: &str, data: &[u8]) -> Option<Image> {
    let mut image = Image { alt: name.into(), ..Default::default() };
    put(&mut image, &storage(name, data)?, name, "", true);
    Some(image)
}

// ───────────────────────── storages in a storage (.doc)

/// An object's storage taken out of a file (without what only says how it stands in that file).
pub fn taken<F: Read + std::io::Seek>(from: &mut cfb::CompoundFile<F>, at: &str) -> Option<Vec<u8>> {
    let mut c = create()?;
    let entries: Vec<(std::path::PathBuf, bool, uuid::Uuid)> = from.walk_storage(at).ok()?.map(|e| (e.path().to_path_buf(), e.is_stream(), *e.clsid())).collect();
    for (path, stream, class) in entries {
        let inner = std::path::Path::new("/").join(path.strip_prefix(at).ok()?);
        if stream {
            if inner == std::path::Path::new("/").join(INFO) {
                continue;
            }
            let mut data = Vec::new();
            from.open_stream(&path).ok()?.read_to_end(&mut data).ok()?;
            c.create_stream(&inner).ok()?.write_all(&data).ok()?;
        } else {
            if inner != std::path::Path::new("/") {
                c.create_storage(&inner).ok()?;
            }
            c.set_storage_clsid(&inner, class).ok()?;
        }
    }
    finish(c)
}

/// Puts an object's storage into a file at a path.
pub fn put_in(to: &mut Compound, at: &str, storage: &[u8], as_icon: bool) -> Option<()> {
    let mut c = open(storage)?;
    to.create_storage_all(at).ok()?;
    let entries: Vec<(std::path::PathBuf, bool, uuid::Uuid)> = c.walk().map(|e| (e.path().to_path_buf(), e.is_stream(), *e.clsid())).collect();
    for (path, stream, class) in entries {
        let inner = std::path::Path::new(at).join(path.strip_prefix("/").ok()?);
        if stream {
            let data = read(&mut c, &path)?;
            to.create_stream(&inner).ok()?.write_all(&data).ok()?;
        } else {
            if path != std::path::Path::new("/") {
                to.create_storage(&inner).ok()?;
            }
            to.set_storage_clsid(&inner, class).ok()?;
        }
    }
    // How it stands in the document: as an icon or not, shown by a metafile.
    to.create_stream(format!("{at}/{INFO}")).ok()?.write_all(&[if as_icon { 0x40 } else { 0 }, 0, 3, 0, 0, 0]).ok()
}

// ───────────────────────── OpenDocument files, which stand in a document as a folder

/// An OpenDocument file's content type and parts (without what its package says of itself).
pub fn odf_parts(file: &[u8]) -> Option<(String, Vec<(String, Vec<u8>)>)> {
    let mut zip = ZipIn::open(file).ok()?;
    let kind = zip.text("mimetype")?.trim().to_string();
    ODF.iter().find(|k| k.1 == kind)?;
    let mut names: Vec<String> = zip.names().into_iter().filter(|n| n != "mimetype" && !n.ends_with('/') && !n.starts_with("META-INF/")).collect();
    names.sort();
    names.iter().any(|n| n == "content.xml").then_some(())?;
    // (A locked one cannot be told apart from its parts: it stays a file.)
    if zip.text("META-INF/manifest.xml").is_some_and(|m| m.contains("encryption-data")) {
        return None;
    }
    let parts = names.into_iter().filter_map(|n| Some((n.clone(), zip.bytes(&n)?))).collect();
    Some((kind, parts))
}

/// The file made of them again.
pub fn odf_file(kind: &str, parts: &[(String, Vec<u8>)]) -> Option<(String, Vec<u8>)> {
    let ext = ODF.iter().find(|k| k.1 == kind)?.0;
    let mut zip = ZipOut::new();
    zip.add("mimetype", kind.as_bytes(), true).ok()?;
    let mut manifest = format!(r#"<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:version="1.3" manifest:media-type="{kind}"/>"#);
    for (name, data) in parts {
        manifest.push_str(&format!(r#"<manifest:file-entry manifest:full-path="{}" manifest:media-type="{}"/>"#, util::xml_escape(name), part_type(name, data)));
    }
    zip.add_text("META-INF/manifest.xml", &(manifest + "</manifest:manifest>")).ok()?;
    for (name, data) in parts {
        zip.add(name, data, false).ok()?;
    }
    Some((format!("object.{ext}"), zip.finish().ok()?))
}

pub fn part_type(name: &str, data: &[u8]) -> &'static str {
    if name.ends_with(".xml") { "text/xml" } else if name.ends_with(".rdf") { "application/rdf+xml" } else { util::image_mime(data, name) }
}

// ───────────────────────── before a document is written

/// Embedded files as objects: those of older documents are links with the file in them. And the
/// objects as they will be read back from the format, so that nothing more has to be kept of them.
pub fn lifted(doc: &Document, format: &str) -> Option<Document> {
    if !matches!(format, "docx" | "dotx" | "odt" | "odm" | "rtf" | "doc" | "dot") {
        return None;
    }
    let mut out = doc.clone();
    let mut changed = false;
    crate::ownstyles::for_each_story(&mut out, &mut |blocks| {
        for_each_paragraph(blocks, &mut |p| changed |= from_links(p));
        for_each_inline_mut(blocks, &mut |one| {
            let Inline::Image(i) = one else { return };
            let Some(e) = of(i) else { return };
            let (name, prog) = (e.name().to_string(), e.prog.clone());
            let same = match format {
                "doc" | "dot" => open(&e.storage).and_then(|mut c| taken(&mut c, "/")),
                // (An OpenDocument file: its parts, packed our way.)
                "odt" | "odm" => e.file.as_ref().and_then(|f| odf_parts(&f.1)).and_then(|(kind, parts)| odf_file(&kind, &parts)).and_then(|(_, data)| wrap(&name, &data).ok()),
                _ => None,
            };
            put(i, &same.unwrap_or(e.storage), &name, &prog, e.as_icon);
            changed = true;
        });
    });
    changed.then_some(out)
}

const LINK: &str = "data:";

fn for_each_paragraph(blocks: &mut [crate::model::Block], f: &mut dyn FnMut(&mut Paragraph)) {
    use crate::model::Block;
    for b in blocks {
        match b {
            Block::Paragraph(p) => {
                f(p);
                for i in &mut p.inlines {
                    if let Inline::Shape(s) = i {
                        for_each_paragraph(&mut s.blocks, f);
                    }
                }
            }
            Block::Table(t) => t.rows.iter_mut().flat_map(|r| &mut r.cells).for_each(|c| for_each_paragraph(&mut c.blocks, f)),
            _ => {}
        }
    }
}

fn from_links(p: &mut Paragraph) -> bool {
    if !p.inlines.iter().any(|i| matches!(i, Inline::Text(r) if r.marks.link.starts_with(LINK))) {
        return false;
    }
    let mut last = String::new();
    let mut out = Vec::new();
    for one in std::mem::take(&mut p.inlines) {
        let Inline::Text(mut run) = one else {
            last.clear();
            out.push(one);
            continue;
        };
        if !run.marks.link.starts_with(LINK) {
            last.clear();
            out.push(Inline::Text(run));
            continue;
        }
        // (Its words may be several runs of one link.)
        let link = std::mem::take(&mut run.marks.link);
        if link != last {
            if let Some(image) = from_link(&link) {
                out.push(Inline::Image(image));
            }
            run.text = run.text.trim_start_matches('📎').to_string();
        }
        last = link;
        if !run.text.is_empty() {
            if run.marks == Marks::default() {
                crate::import::push_text(&mut out, &run.text, &run.marks);
            } else {
                out.push(Inline::Text(run));
            }
        }
    }
    p.inlines = out;
    true
}

fn from_link(link: &str) -> Option<Image> {
    let head = link.split(',').next()?;
    let name = head.split(';').find_map(|p| p.strip_prefix("name=")).map_or_else(|| "file".to_string(), util::percent_decode);
    picture(&name, &util::parse_data_url(link)?.1)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_comes_back_out_of_its_package() {
        let b = wrap("보고서.txt", b"hello").unwrap();
        assert_eq!(unwrap(&b), Some(("보고서.txt".to_string(), b"hello".to_vec())));
        assert_eq!(prog_of(&b), "Package");
        std::thread::sleep(std::time::Duration::from_millis(3));
        assert_eq!(wrap("보고서.txt", b"hello").unwrap(), b, "the same file gives the same bytes");
    }

    #[test]
    fn office_files_are_named_by_what_they_are() {
        let book = crate::export(&Document::new(), "docx").unwrap();
        let b = storage("a.docx", &book).unwrap();
        assert_eq!((prog_of(&b).as_str(), file_of(&b)), ("Word.Document.12", Some(("object.docx".into(), book))));
        let old = crate::export(&Document::new(), "doc").unwrap();
        let b = storage("a.doc", &old).unwrap();
        assert_eq!((prog_of(&b).as_str(), file_of(&b).unwrap().0.as_str()), ("Word.Document.8", "object.doc"));
    }

    #[test]
    fn rtf_data_goes_both_ways() {
        let b = wrap("a.txt", b"hello").unwrap();
        let mut image = Image::default();
        put(&mut image, &b, "a.txt", "", true);
        let e = of(&image).unwrap();
        assert_eq!(from_rtf_data(&e.rtf_data()), Some(("Package".into(), b)));
    }
}
