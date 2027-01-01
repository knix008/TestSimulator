//! MyOmniDocs document core.
//!
//! `import(name, bytes)` reads any supported file into a [`model::Document`];
//! `export(doc, format)` writes one. The desktop app calls these natively (Tauri
//! commands), the web build through WebAssembly (crates/docscore-wasm): the same code.

pub mod api;
pub mod cfbmend;
pub mod citation;
pub mod compat;
pub mod codes;
pub mod commentx;
pub mod compare;
pub mod crypt;
pub mod crypt_odf;
pub mod drawx;
pub mod officeart;
pub mod editor;
pub mod cellborders;
pub mod effects;
pub mod embedded;
pub mod export;
pub mod fieldcode;
pub mod flat;
pub mod fmtx;
pub mod graphics;
pub mod hml;
pub mod hwpbands;
pub mod hwpeq;
pub mod hwpfields;
pub mod hwplook;
pub mod hwpsigns;
pub mod linefit;
pub mod odfstyles;
pub mod hwpmarks;
pub mod import;
pub mod inspect;
pub mod keep;
pub mod lists;
pub mod marks;
pub mod master;
pub mod math;
pub mod unimath;
pub mod mdview;
pub mod merge;
pub mod mht;
pub mod odocx;
pub mod picconv;
pub mod objkeep;
pub mod objx;
pub mod odfx;
mod docsprm;
mod rtfx;
pub mod ownstyles;
pub mod pagestyle;
pub mod pagex;
pub mod model;
pub mod shapes;
pub mod tablecalc;
pub mod tablefx;
pub mod tablestyle;
pub mod templates;
pub mod textenc;
pub mod textflow;
pub mod theme;
pub mod tocx;
pub mod util;
pub mod wordml;
pub mod wordxml;
pub mod xps;

pub use model::Document;
use serde::Serialize;

/// What a file is, from its contents first and its name second.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    /// MyOmniDocs's own package (odocx.rs).
    Odocx,
    Docx,
    Doc,
    Odt,
    Rtf,
    Xlsx,
    Xls,
    Ods,
    Pptx,
    Ppt,
    Odp,
    Epub,
    Pages,
    /// HWP 5.0 binary document.
    Hwp,
    /// HWPX (OWPML) document.
    Hwpx,
    Html,
    Markdown,
    Csv,
    Tsv,
    Text,
    Json,
    Xml,
    Image,
}

pub fn extension(name: &str) -> String {
    name.rsplit_once('.').map(|(_, ext)| ext.to_ascii_lowercase()).unwrap_or_default()
}

pub fn detect(name: &str, bytes: &[u8]) -> Kind {
    let ext = extension(name);
    if bytes.starts_with(b"PK") {
        if let Ok(mut zip) = util::ZipIn::open(bytes) {
            let names = zip.names();
            if odocx::is_odocx(&mut zip) {
                return Kind::Odocx;
            }
            let has = |prefix: &str| names.iter().any(|n| n.starts_with(prefix));
            if has("word/") {
                return Kind::Docx;
            }
            if has("xl/") {
                return Kind::Xlsx;
            }
            if has("ppt/") {
                return Kind::Pptx;
            }
            if import::hwpx::is_hwpx(&mut zip) {
                return Kind::Hwpx;
            }
            if has("Index/") || names.iter().any(|n| n.ends_with(".iwa")) {
                return Kind::Pages;
            }
            let mime = zip.text("mimetype").unwrap_or_default();
            if mime.contains("opendocument.text") {
                return Kind::Odt;
            }
            if mime.contains("opendocument.spreadsheet") {
                return Kind::Ods;
            }
            if mime.contains("opendocument.presentation") {
                return Kind::Odp;
            }
            if mime.contains("epub") || has("META-INF/container.xml") {
                return Kind::Epub;
            }
        }
    }
    if bytes.starts_with(&[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]) {
        if let Ok(cfb) = cfb::CompoundFile::open(std::io::Cursor::new(bytes)) {
            if cfb.exists("/EncryptionInfo") && cfb.exists("/EncryptedPackage") {
                // A password-protected package: its kind shows once it is open (named by its extension).
                return match ext.as_str() {
                    "odocx" | "mdoc" => Kind::Odocx,
                    "xlsx" | "xlsm" => Kind::Xlsx,
                    "pptx" => Kind::Pptx,
                    _ => Kind::Docx,
                };
            }
            if cfb.exists("/FileHeader") && import::hwp::is_hwp(bytes) {
                return Kind::Hwp;
            }
            if cfb.exists("/WordDocument") {
                return Kind::Doc;
            }
            if cfb.exists("/PowerPoint Document") {
                return Kind::Ppt;
            }
            if cfb.exists("/Workbook") || cfb.exists("/Book") {
                return Kind::Xls;
            }
        }
        return match ext.as_str() {
            "xls" => Kind::Xls,
            "ppt" | "pps" => Kind::Ppt,
            "hwp" => Kind::Hwp,
            _ => Kind::Doc,
        };
    }
    if bytes.starts_with(b"{\\rtf") {
        return Kind::Rtf;
    }
    // The one-file forms of packages, and the web archive.
    if hml::is_hml(bytes) {
        return Kind::Hwp;
    }
    if flat::flat_odf_mime(bytes).is_some_and(|m| m.contains("opendocument.text")) {
        return Kind::Odt;
    }
    if flat::is_flat_opc(bytes) || wordxml::is_wordxml(bytes) {
        return Kind::Docx;
    }
    if mht::is_mht(bytes) {
        return Kind::Html;
    }
    let mime = util::image_mime(bytes, &ext);
    if mime.starts_with("image/") && mime != "image/svg+xml" {
        return Kind::Image;
    }
    match ext.as_str() {
        "odocx" | "mdoc" => Kind::Odocx,
        "docx" | "docm" | "dotx" | "dotm" => Kind::Docx,
        "doc" | "dot" => Kind::Doc,
        "odt" | "ott" | "fodt" | "odm" => Kind::Odt,
        "rtf" => Kind::Rtf,
        "xlsx" | "xlsm" | "xltx" => Kind::Xlsx,
        "xls" => Kind::Xls,
        "ods" => Kind::Ods,
        "pptx" | "ppsx" | "potx" => Kind::Pptx,
        "ppt" => Kind::Ppt,
        "odp" => Kind::Odp,
        "epub" => Kind::Epub,
        "pages" => Kind::Pages,
        "hwp" | "hwt" | "hml" => Kind::Hwp,
        "hwpx" => Kind::Hwpx,
        "html" | "htm" | "xhtml" | "mht" | "mhtml" => Kind::Html,
        "md" | "markdown" | "mdown" | "mkd" => Kind::Markdown,
        "csv" => Kind::Csv,
        "tsv" | "tab" => Kind::Tsv,
        "json" => Kind::Json,
        "xml" => Kind::Xml,
        "svg" => Kind::Image,
        _ => {
            let head = String::from_utf8_lossy(&bytes[..bytes.len().min(512)]).to_ascii_lowercase();
            if head.trim_start().starts_with("<!doctype html") || head.contains("<html") {
                Kind::Html
            } else {
                Kind::Text
            }
        }
    }
}

/// Reads a file of any supported kind.
pub fn import(name: &str, bytes: &[u8]) -> util::Result<Document> {
    import_with_password(name, bytes, "")
}

/// Reads a file, opening a password-protected one with `password` (crypt::NEED_PASSWORD without one,
/// crypt::WRONG_PASSWORD when it does not fit).
pub fn import_with_password(name: &str, bytes: &[u8], password: &str) -> util::Result<Document> {
    if let Some(sound) = cfbmend::mended(bytes) {
        return import_with_password(name, &sound, password);
    }
    let odf = crypt_odf::is_locked_odf(bytes);
    if odf || crypt::is_encrypted(bytes) {
        if password.is_empty() {
            return Err(crypt::NEED_PASSWORD.into());
        }
        let plain = if odf { crypt_odf::open_odf(bytes, password)?.unwrap_or_default() } else { crypt::decrypt(bytes, password)? };
        let mut doc = import_with_password(name, &plain, "")?;
        // Saved again with the same password unless it is changed.
        doc.password = password.to_string();
        return Ok(doc);
    }
    let kind = detect(name, bytes);
    let mut doc = import_words(name, bytes, kind)?;
    // What the format has no words for (keep.rs).
    if let Some(kept) = keep::take(kind, bytes) {
        keep::restore(&mut doc, &kept);
    }
    if doc.meta.title.is_empty() {
        let stem = name.rsplit(['/', '\\']).next().unwrap_or(name);
        doc.meta.title = stem.rsplit_once('.').map(|(s, _)| s).unwrap_or(stem).to_string();
    }
    Ok(doc)
}

/// Reads what a file says in its format's own words.
fn import_words(name: &str, bytes: &[u8], kind: Kind) -> util::Result<Document> {
    let mut doc = match kind {
        Kind::Odocx => odocx::read(bytes)?,
        Kind::Docx if flat::is_flat_opc(bytes) => import::docx::read(&flat::opc_from_flat(bytes)?)?,
        Kind::Docx if wordxml::is_wordxml(bytes) => import::docx::read(&wordxml::docx_from_wordxml(bytes)?)?,
        Kind::Docx => import::docx::read(bytes)?,
        Kind::Doc => import::doc::read(bytes)?,
        Kind::Odt if !bytes.starts_with(b"PK") && flat::flat_odf_mime(bytes).is_some() => import::odf::read_text(&flat::odf_from_flat(bytes)?)?,
        Kind::Odt => import::odf::read_text(bytes)?,
        Kind::Rtf => import::rtf::read(&util::decode_text(bytes))?,
        Kind::Xlsx | Kind::Xls | Kind::Ods => import::sheet::read(bytes, kind)?,
        Kind::Pptx => import::pptx::read(bytes)?,
        Kind::Ppt => import::ppt::read(bytes)?,
        Kind::Odp => import::odf::read_presentation(bytes)?,
        Kind::Epub => import::epub::read(bytes)?,
        Kind::Pages => import::pages::read(bytes)?,
        Kind::Hwp if import::hwp3::is_hwp3(bytes) => import::hwp3::read(bytes)?,
        Kind::Hwp if hml::is_hml(bytes) => hml::read(bytes)?,
        Kind::Hwp => import::hwp::read(bytes)?,
        Kind::Hwpx => import::hwpx::read(bytes)?,
        Kind::Html if mht::is_mht(bytes) => import::html::read(&mht::read_html(bytes)),
        Kind::Html => import::html::read(&util::decode_text(bytes)),
        Kind::Markdown => import::markdown::read(&util::decode_text(bytes)),
        Kind::Csv => import::csv::read(&util::decode_text(bytes), None),
        Kind::Tsv => import::csv::read(&util::decode_text(bytes), Some('\t')),
        Kind::Json | Kind::Xml => import::text::read_code(&util::decode_text(bytes)),
        Kind::Text => import::text::read(&util::decode_text(bytes)),
        Kind::Image => import::text::read_image(bytes, name),
    };
    // Manuscript paper written as a grid in the headers is manuscript paper again.
    pagestyle::restore(&mut doc);
    // Proofreading signs, and replies written as lines of a comment.
    commentx::fold(&mut doc);
    // Captions right over or under tables are the tables' own.
    if matches!(kind, Kind::Odt | Kind::Doc | Kind::Rtf) {
        tablestyle::fold_captions(&mut doc.blocks);
    }
    ownstyles::settle_plain(&mut doc);
    Ok(doc)
}

/// Writes a document: odocx (MyOmniDocs's own), docx, odt, rtf, hwpx, hwp, html, md, txt, epub, csv (tables), json (the model).
pub fn export(doc: &Document, format: &str) -> util::Result<Vec<u8>> {
    // (Embedded files as the format has them.)
    let lifted = embedded::lifted(doc, format);
    let doc = lifted.as_ref().unwrap_or(doc);
    let mut bytes = export_words(doc, format)?;
    // What the format does not say, for opening the file here again: how it reads, against how it is.
    if keep::keeps(format) {
        let read = import_words("", &bytes, detect(&format!("a.{format}"), &bytes))?;
        let links = matches!(format, "docx" | "dotx") && master::is_master(doc);
        let whole = if links { master::links_only(doc) } else { doc.clone() };
        if let Some(kept) = keep::difference(read, whole) {
            bytes = keep::put(format, bytes, &kept)?;
        }
    }
    // A password encrypts the packages that can hold one.
    if !doc.password.is_empty() && matches!(format, "docx" | "dotx" | "odocx" | "mdoc") {
        return crypt::encrypt(&bytes, &doc.password);
    }
    if !doc.password.is_empty() && matches!(format, "odt" | "odm") {
        return Ok(crypt_odf::lock_odf(&bytes, &doc.password)?);
    }
    Ok(bytes)
}

/// Writes a document in the format's own words alone.
pub fn export_words(doc: &Document, format: &str) -> util::Result<Vec<u8>> {
    // The one-file forms: the package, then spread out in one XML file.
    match format {
        "fodt" => return flat::flat_from_odf(&export_words(doc, "odt")?),
        "wordxml" => return wordxml::wordxml_from_docx(&export_words(doc, "docx")?),
        "flatxml" | "xml" => return flat::flat_from_opc(&export_words(doc, "docx")?),
        "hwt" => return export_words(doc, "hwp"),
        "mht" | "mhtml" => return Ok(mht::write(&String::from_utf8_lossy(&export_words(doc, "html")?), &doc.meta.title)),
        _ => {}
    }
    let lifted = embedded::lifted(doc, format);
    let doc = lifted.as_ref().unwrap_or(doc);
    let numbered = export::number_captions(doc);
    let doc = numbered.as_ref();
    // Headers that begin within a section: sections, for the formats that have them so.
    let parted = if matches!(format, "docx" | "dotx" | "odt" | "odm" | "rtf" | "doc" | "dot") { hwpbands::by_sections(doc) } else { None };
    let doc = parted.as_ref().unwrap_or(doc);
    // Manuscript paper, for the formats of other programs: its boxes as a drawing behind the text.
    let lines = if matches!(format, "docx" | "dotx" | "odt" | "odm" | "rtf" | "doc" | "dot") { linefit::word_lines(doc) } else { None };
    let doc = lines.as_ref().unwrap_or(doc);
    let paper = if matches!(format, "docx" | "dotx" | "odt" | "odm" | "rtf" | "doc" | "dot" | "hwp" | "hwpx") { pagestyle::prepared(doc) } else { None };
    let doc = paper.as_ref().unwrap_or(doc);
    // Captions of tables as paragraphs, and the tables' styles in their cells, where a format has neither.
    let captions = if matches!(format, "docx" | "dotx" | "odt" | "odm" | "rtf" | "doc" | "dot") { tablestyle::lifted(doc) } else { std::borrow::Cow::Borrowed(doc) };
    let looks = match format {
        "odt" | "odm" => tablestyle::painted(&captions),
        "rtf" | "doc" | "dot" | "hwp" | "hwpx" => tablestyle::flattened(&captions),
        _ => std::borrow::Cow::Borrowed(captions.as_ref()),
    };
    let doc = looks.as_ref();
    match format {
        "odocx" | "mdoc" => return odocx::write(doc),
        "odt" | "odm" => return export::odt::write(doc, format == "odm"),
        "docx" | "dotx" if master::is_master(doc) => return export::docx::write(&master::links_only(doc), format == "dotx"),
        _ => {}
    }
    // The other formats have no links: the linked documents' text as the document's own.
    let whole = master::flattened(doc);
    let doc = whole.as_ref();
    // Styles of the user's own: on the text itself, where the format does not keep them.
    let styled = match format {
        "docx" | "dotx" | "html" | "htm" | "epub" | "json" | "myomnidocs" => None,
        "hwp" | "hwpx" => ownstyles::letters_flattened(doc),
        _ => ownstyles::flattened(doc),
    };
    let doc = styled.as_ref().unwrap_or(doc);
    let changed = if matches!(format, "rtf" | "doc" | "dot") { ownstyles::built_in_flattened(doc, format != "rtf") } else { None };
    let doc = changed.as_ref().unwrap_or(doc);
    let plain = if matches!(format, "rtf" | "md" | "markdown" | "txt" | "text" | "doc" | "dot" | "csv") { effects::in_plain_text(doc) } else { None };
    let doc = plain.as_ref().unwrap_or(doc);
    let numbered = if matches!(format, "md" | "markdown" | "txt" | "text") { pagex::numbers_as_text(doc) } else { None };
    let doc = numbered.as_ref().unwrap_or(doc);
    match format {
        "docx" | "dotx" => export::docx::write(doc, format == "dotx"),
        "rtf" => Ok(export::rtf::write(doc).into_bytes()),
        "html" | "htm" => Ok(export::html::write(doc, true).into_bytes()),
        "md" | "markdown" => Ok(export::markdown::write(doc).into_bytes()),
        "txt" | "text" => Ok(export::text::write(doc).into_bytes()),
        "epub" => export::epub::write(doc),
        "hwpx" => export::hwpx::write(doc),
        "hwp" => export::hwp::write(doc),
        "hml" => hml::write(doc),
        "doc" | "dot" => export::doc::write(doc),
        "csv" => Ok(export::text::write_csv(doc).into_bytes()),
        "json" | "myomnidocs" => serde_json::to_vec_pretty(doc).map_err(|e| e.to_string()),
        other => Err(format!("unknown export format: {other}")),
    }
}

/// Paste: HTML from the clipboard (Word, browsers, other editors) as clean blocks.
pub fn from_html(html: &str) -> Document {
    import::html::read(html)
}

/// The document's body as HTML (the editor renders model → DOM itself; this is for exports and previews).
pub fn to_html(doc: &Document) -> String {
    export::html::write(&export::number_captions(doc), false)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FormatInfo {
    pub id: &'static str,
    pub extensions: &'static [&'static str],
    pub read: bool,
    pub write: bool,
}

/// Every file format: for the open / save dialogs and the guide.
pub fn formats() -> Vec<FormatInfo> {
    let f = |id, extensions, read, write| FormatInfo { id, extensions, read, write };
    vec![
        f("odocx", &["odocx", "mdoc"], true, true),
        f("docx", &["docx", "docm", "dotx", "dotm"], true, true),
        f("doc", &["doc", "dot"], true, true),
        f("odt", &["odt", "ott"], true, true),
        f("fodt", &["fodt"], true, true),
        f("wordxml", &["xml"], true, true),
        f("flatxml", &["xml"], true, true),
        f("odm", &["odm"], true, true),
        f("rtf", &["rtf"], true, true),
        f("pages", &["pages"], true, false),
        f("hwp", &["hwp"], true, true),
        f("hwt", &["hwt"], true, true),
        f("hml", &["hml"], true, true),
        f("hwpx", &["hwpx"], true, true),
        f("html", &["html", "htm", "xhtml"], true, true),
        f("mht", &["mht", "mhtml"], true, true),
        f("md", &["md", "markdown"], true, true),
        f("txt", &["txt", "text", "log"], true, true),
        f("csv", &["csv"], true, true),
        f("tsv", &["tsv"], true, false),
        f("xlsx", &["xlsx", "xlsm", "xltx"], true, false),
        f("xls", &["xls"], true, false),
        f("ods", &["ods"], true, false),
        f("pptx", &["pptx", "ppsx", "potx"], true, false),
        f("ppt", &["ppt", "pps"], true, false),
        f("odp", &["odp"], true, false),
        f("epub", &["epub"], true, true),
        f("json", &["json", "xml"], true, false),
        f("image", &["png", "jpg", "jpeg", "gif", "bmp", "webp", "svg"], true, false),
        f("pdf", &["pdf"], false, true),
        f("xps", &["xps"], false, true),
    ]
}
