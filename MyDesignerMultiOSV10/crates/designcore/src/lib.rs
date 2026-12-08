//! MyDesigner's design core.
//!
//! `import(name, bytes)` reads any supported file into a design (model.rs); `export(design,
//! format)` writes one. PDF and PowerPoint are put together from the pictures the page renders
//! (pdf.rs, pptx.rs). The desktop app calls these natively (Tauri commands), the web build
//! through WebAssembly (crates/designcore-wasm): the same code.

pub mod api;
pub mod el;
pub mod import;
pub mod mdsn;
pub mod model;
pub mod pdf;
pub mod pptx;
pub mod qr;
pub mod templates;
pub mod util;

use serde::Serialize;
use serde_json::Value;

/// What a file is, from its contents first and its name second.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    /// MyDesigner's own package (mdsn.rs).
    Mdsn,
    Pptx,
    Image,
    Svg,
    Markdown,
    Text,
    Csv,
    Tsv,
    Json,
}

pub fn extension(name: &str) -> String {
    name.rsplit_once('.').map(|(_, ext)| ext.to_ascii_lowercase()).unwrap_or_default()
}

pub fn detect(name: &str, bytes: &[u8]) -> Kind {
    let ext = extension(name);
    if bytes.starts_with(b"PK") {
        if let Ok(mut zip) = util::ZipIn::open(bytes) {
            if mdsn::is_mdsn(&mut zip) {
                return Kind::Mdsn;
            }
            if zip.has("ppt/presentation.xml") {
                return Kind::Pptx;
            }
        }
    }
    let mime = util::image_mime(bytes, &ext);
    if mime == "image/svg+xml" || ext == "svg" {
        return Kind::Svg;
    }
    if mime.starts_with("image/") && !matches!(mime, "image/wmf" | "image/emf" | "image/tiff") {
        return Kind::Image;
    }
    match ext.as_str() {
        "mdsn" => Kind::Mdsn,
        "pptx" | "ppsx" | "potx" => Kind::Pptx,
        "md" | "markdown" | "mdown" | "mkd" => Kind::Markdown,
        "csv" => Kind::Csv,
        "tsv" | "tab" => Kind::Tsv,
        "json" => Kind::Json,
        _ => Kind::Text,
    }
}

fn stem(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or(name);
    base.rsplit_once('.').map(|(s, _)| s).unwrap_or(base).to_string()
}

/// Reads a file of any supported kind as a design.
pub fn import(name: &str, bytes: &[u8]) -> util::Result<Value> {
    let title = stem(name);
    let mut design = match detect(name, bytes) {
        Kind::Mdsn => mdsn::read(bytes)?,
        Kind::Pptx => pptx::read(bytes, &title)?,
        Kind::Image | Kind::Svg => import::image(bytes, name, &title)?,
        Kind::Markdown => import::text(&util::decode_text(bytes), true, &title),
        Kind::Text => import::text(&util::decode_text(bytes), false, &title),
        Kind::Csv => import::csv(&util::decode_text(bytes), ',', &title),
        Kind::Tsv => import::csv(&util::decode_text(bytes), '\t', &title),
        Kind::Json => import::json_design(&util::decode_text(bytes))?,
    };
    if design["meta"]["title"].as_str().unwrap_or("").is_empty() {
        design["meta"]["title"] = Value::String(title);
    }
    Ok(design)
}

/// Writes a design: mdsn (MyDesigner's own) or json (the model as it is).
pub fn export(design: &Value, format: &str) -> util::Result<Vec<u8>> {
    match format {
        "mdsn" => mdsn::write(design),
        "json" => serde_json::to_vec_pretty(design).map_err(|e| e.to_string()),
        other => Err(format!("unknown export format: {other}")),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FormatInfo {
    pub id: &'static str,
    pub extensions: &'static [&'static str],
    pub read: bool,
    pub write: bool,
}

/// Every file format: for the open / export dialogs and the guide. Pictures, PDF, PowerPoint
/// and the web page are written from what the page renders.
pub fn formats() -> Vec<FormatInfo> {
    let f = |id, extensions, read, write| FormatInfo { id, extensions, read, write };
    vec![
        f("mdsn", &["mdsn"], true, true),
        f("pptx", &["pptx", "ppsx", "potx"], true, true),
        f("png", &["png"], true, true),
        f("jpg", &["jpg", "jpeg"], true, true),
        f("webp", &["webp"], true, true),
        f("svg", &["svg"], true, true),
        f("pdf", &["pdf"], false, true),
        f("gif", &["gif"], true, false),
        f("bmp", &["bmp"], true, false),
        f("html", &["html"], false, true),
        f("md", &["md", "markdown"], true, false),
        f("txt", &["txt", "text"], true, false),
        f("csv", &["csv", "tsv"], true, false),
        f("json", &["json"], true, true),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_by_content_then_name() {
        let d = model::new_design(100.0, 100.0, "px", "custom", "t");
        assert_eq!(detect("x.bin", &mdsn::write(&d).unwrap()), Kind::Mdsn);
        assert_eq!(detect("a.png", &[0x89, b'P', b'N', b'G', 0, 0]), Kind::Image);
        assert_eq!(detect("a.svg", b"<svg xmlns='http://www.w3.org/2000/svg'/>"), Kind::Svg);
        assert_eq!(detect("a.md", b"# hi"), Kind::Markdown);
        assert_eq!(detect("a.csv", b"a,b"), Kind::Csv);
        assert_eq!(detect("a.tsv", b"a\tb"), Kind::Tsv);
        assert_eq!(detect("a.json", b"{}"), Kind::Json);
        assert_eq!(detect("a.log", b"hello"), Kind::Text);
    }

    #[test]
    fn import_names_the_design_after_the_file() {
        let d = import("C:\\x\\My notes.txt", b"Hello\nworld").unwrap();
        assert_eq!(d["meta"]["title"], "My notes");
        assert_eq!(d["pages"][0]["elements"][1]["text"], "Hello");
        assert!(export(&d, "json").unwrap().starts_with(b"{"));
        assert!(export(&d, "doc").is_err());
    }
}
