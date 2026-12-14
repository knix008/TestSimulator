//! PPTX (OOXML PresentationML) export and import.

pub mod chart;
pub mod chartex; // package charts: extended chartex parts
pub mod crtx; // package charts: chart templates (.crtx)
pub mod dgmdefs;
pub mod ext;
pub mod export;
pub mod fillline; // package fillline: fills, lines, colour transforms
pub mod presets; // package fillline: adjustment ranges of the formula-engine presets (generated)
pub mod geom;
pub mod import;
pub mod ink; // package draw: ink ⇄ p14:contentPart + InkML
pub mod ole; // package dnd: attached files as OLE Package objects
pub mod timing;
pub mod basic_project; // package macros: vbaProject.bin (macro project format)
pub mod transmap; // package limits: app transitions ⇄ standard PPTX transition XML
pub mod tblstyles; // package tables: table style definitions (generated)

pub const EMU: f64 = 9525.0;

pub const NS_A: &str = "http://schemas.openxmlformats.org/drawingml/2006/main";
pub const NS_R: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
pub const NS_P: &str = "http://schemas.openxmlformats.org/presentationml/2006/main";
pub const NS_C: &str = "http://schemas.openxmlformats.org/drawingml/2006/chart";
pub const NS_P14: &str = "http://schemas.microsoft.com/office/powerpoint/2010/main";
pub const NS_P159: &str = "http://schemas.microsoft.com/office/powerpoint/2015/09/main";
pub const NS_MC: &str = "http://schemas.openxmlformats.org/markup-compatibility/2006";

pub const RT: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";
pub const RT_MEDIA: &str = "http://schemas.microsoft.com/office/2007/relationships/media";

pub fn emu(px: f64) -> i64 {
    (px * EMU).round() as i64
}
pub fn px(emu: f64) -> f64 {
    let v = emu / EMU;
    (v * 100.0).round() / 100.0
}

/// File extension for a mime type (also used as the package Default content type key).
pub fn ext_for_mime(mime: &str) -> &'static str {
    match mime.to_ascii_lowercase().as_str() {
        "image/png" => "png",
        "image/jpeg" | "image/jpg" | "image/pjpeg" => "jpeg",
        "image/gif" => "gif",
        "image/bmp" | "image/x-bmp" => "bmp",
        "image/svg+xml" => "svg",
        "image/webp" => "webp",
        "image/tiff" => "tiff",
        "image/x-icon" | "image/vnd.microsoft.icon" => "ico",
        "image/x-emf" | "image/emf" => "emf",
        "image/x-wmf" | "image/wmf" => "wmf",
        "video/mp4" => "mp4",
        "video/webm" => "webm",
        "video/quicktime" => "mov",
        "video/x-msvideo" => "avi",
        "video/x-ms-wmv" => "wmv",
        "video/ogg" => "ogv",
        "audio/mpeg" | "audio/mp3" => "mp3",
        "audio/wav" | "audio/x-wav" | "audio/wave" => "wav",
        "audio/mp4" | "audio/x-m4a" | "audio/m4a" => "m4a",
        "audio/ogg" => "ogg",
        "audio/webm" => "weba",
        "audio/x-ms-wma" => "wma",
        _ => "bin",
    }
}

pub fn mime_for_ext(ext: &str) -> &'static str {
    match ext.to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" | "jpe" | "jfif" => "image/jpeg",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        "webp" => "image/webp",
        "tif" | "tiff" => "image/tiff",
        "ico" => "image/x-icon",
        "emf" => "image/x-emf",
        "wmf" => "image/x-wmf",
        "wdp" | "hdp" | "jxr" => "image/vnd.ms-photo",
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "avi" => "video/x-msvideo",
        "wmv" => "video/x-ms-wmv",
        "ogv" => "video/ogg",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "m4a" => "audio/mp4",
        "ogg" | "oga" => "audio/ogg",
        "wma" => "audio/x-ms-wma",
        "weba" => "audio/webm",
        _ => "application/octet-stream",
    }
}

/// Parses `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb()/rgba()`, a few names.
/// Returns (RRGGBB uppercase, alpha 0..1).
pub fn parse_hex_color(c: &str) -> Option<(String, f64)> {
    let c = c.trim();
    if let Some(h) = c.strip_prefix('#') {
        let h = h.trim();
        if !h.bytes().all(|b| b.is_ascii_hexdigit()) {
            return None;
        }
        let full: String = match h.len() {
            3 | 4 => h.chars().flat_map(|ch| [ch, ch]).collect(),
            6 | 8 => h.to_string(),
            _ => return None,
        };
        let rgb = full[0..6].to_ascii_uppercase();
        let a = if full.len() == 8 { u8::from_str_radix(&full[6..8], 16).ok()? as f64 / 255.0 } else { 1.0 };
        return Some((rgb, a));
    }
    let lower = c.to_ascii_lowercase();
    if lower.starts_with("rgb") {
        let inner = lower.split('(').nth(1)?.trim_end_matches(')');
        let parts: Vec<f64> = inner
            .split(|ch| ch == ',' || ch == ' ' || ch == '/')
            .filter(|p| !p.is_empty())
            .filter_map(|p| if let Some(x) = p.strip_suffix('%') { x.parse::<f64>().ok().map(|v| v / 100.0 * 255.0) } else { p.parse().ok() })
            .collect();
        if parts.len() < 3 {
            return None;
        }
        let cl = |v: f64| v.round().clamp(0.0, 255.0) as u8;
        let mut a = parts.get(3).copied().unwrap_or(1.0);
        if a > 1.0 {
            a /= 255.0;
        }
        return Some((format!("{:02X}{:02X}{:02X}", cl(parts[0]), cl(parts[1]), cl(parts[2])), a.clamp(0.0, 1.0)));
    }
    let named = match lower.as_str() {
        "white" => "FFFFFF",
        "black" => "000000",
        "red" => "FF0000",
        "green" => "008000",
        "blue" => "0000FF",
        "yellow" => "FFFF00",
        "gray" | "grey" => "808080",
        "orange" => "FFA500",
        "transparent" => return Some(("000000".into(), 0.0)),
        _ => return None,
    };
    Some((named.into(), 1.0))
}

/// Theme reference name → OOXML scheme color used in slides (with the standard clrMap).
pub fn scheme_for_theme(name: &str) -> Option<&'static str> {
    Some(match name {
        "bg" => "bg1",
        "text" => "tx1",
        "title" => "tx2",
        "accent1" => "accent1",
        "accent2" => "accent2",
        "accent3" => "accent3",
        "accent4" => "accent4",
        "accent5" => "accent5",
        "accent6" => "accent6",
        "link" => "hlink",
        _ => return None,
    })
}
