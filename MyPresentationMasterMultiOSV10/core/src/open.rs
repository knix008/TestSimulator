//! Format detection and the "open anything / save as anything" entry points.

use crate::bundle::Bundle;
use crate::{cfb, odfcrypt, offcrypto, odp, pack, ppt, pptx, zip};
use serde_json::{json, Value};

pub fn hex_bytes(s: &str) -> Vec<u8> {
    let b = s.as_bytes();
    (0..b.len() / 2).filter_map(|i| u8::from_str_radix(std::str::from_utf8(&b[i * 2..i * 2 + 2]).ok()?, 16).ok()).collect()
}

pub fn detect(data: &[u8]) -> &'static str {
    if data.len() >= 4 && &data[..2] == b"PK" {
        let Ok(z) = zip::read(data) else { return "unknown" };
        if let Some(m) = z.get("mimetype") {
            let m = String::from_utf8_lossy(m);
            let m = m.trim();
            if m == pack::MIMETYPE {
                return "myspeech";
            }
            if m.starts_with("application/vnd.oasis.opendocument.presentation") {
                return "odp";
            }
        }
        if z.get("ppt/presentation.xml").is_some() {
            return "pptx";
        }
        if let Some(ct) = z.get("[Content_Types].xml") {
            if String::from_utf8_lossy(ct).contains("presentationml") {
                return "pptx";
            }
        }
        if z.get("content.xml").is_some() && z.get("META-INF/manifest.xml").is_some() {
            return "odp";
        }
        return "unknown";
    }
    if cfb::is_cfb(data) {
        if let Ok(c) = cfb::read(data) {
            if offcrypto::is_encrypted_package(&c) {
                return "encrypted";
            }
            if c.has("PowerPoint Document") {
                return "ppt";
            }
        }
    }
    "unknown"
}

fn with_source(mut b: Bundle, src: Value) -> Result<Bundle, String> {
    let mut doc: Value = serde_json::from_str(&b.json).map_err(|e| e.to_string())?;
    if let Some(o) = doc.as_object_mut() {
        o.insert("_source".into(), src);
    }
    b.json = serde_json::to_string(&doc).map_err(|e| e.to_string())?;
    Ok(b)
}

fn pptx_kind(data: &[u8]) -> &'static str {
    let Ok(z) = zip::read(data) else { return "pptx" };
    let ct = z.get("[Content_Types].xml").map(|c| String::from_utf8_lossy(c).into_owned()).unwrap_or_default();
    // package macros: the macro-enabled kinds keep their own name (.pptm / .ppsm / .potm)
    if ct.contains("ms-powerpoint.slideshow.macroEnabled.main") {
        "ppsm"
    } else if ct.contains("ms-powerpoint.template.macroEnabled.main") {
        "potm"
    } else if ct.contains("ms-powerpoint.presentation.macroEnabled.main") {
        "pptm"
    } else if ct.contains("presentationml.slideshow.main") {
        "ppsx"
    } else if ct.contains("presentationml.template.main") {
        "potx"
    } else {
        "pptx"
    }
}

pub fn open(data: &[u8], password: Option<&str>) -> Result<Bundle, String> {
    match detect(data) {
        "myspeech" => pack::unpack(data),
        "pptx" => {
            let kind = pptx_kind(data);
            with_source(pptx::import::import(data)?, json!({ "format": kind, "encrypted": false, "slideshow": kind == "ppsx" || kind == "ppsm", "template": kind == "potx" || kind == "potm" }))
        }
        "odp" if zip::read(data).map(|z| odfcrypt::is_encrypted(&z)).unwrap_or(false) => {
            let plain = odfcrypt::decrypt(data, password.filter(|p| !p.is_empty()))?;
            with_source(odp::import(&plain)?, json!({ "format": "odp", "encrypted": true, "slideshow": false, "template": false }))
        }
        "odp" => {
            let template = zip::read(data).ok().and_then(|z| z.get("mimetype").map(|m| String::from_utf8_lossy(m).contains("template"))).unwrap_or(false);
            with_source(odp::import(data)?, json!({ "format": "odp", "encrypted": false, "slideshow": false, "template": template }))
        }
        "encrypted" => {
            let c = cfb::read(data)?;
            let plain = offcrypto::decrypt(&c, password.filter(|p| !p.is_empty()))?;
            if detect(&plain) != "pptx" {
                return Err("the protected file is not a PowerPoint presentation".into());
            }
            let kind = pptx_kind(&plain);
            with_source(pptx::import::import(&plain)?, json!({ "format": kind, "encrypted": true, "slideshow": kind == "ppsx" || kind == "ppsm", "template": kind == "potx" || kind == "potm" }))
        }
        "ppt" => with_source(ppt::import(data)?, json!({ "format": "ppt", "encrypted": false, "slideshow": false, "template": false })),
        _ => Err("This is not a presentation MySpeechMaster can open (.myspeech, .pptx, .ppsx, .potx, .odp, .ppt).".into()),
    }
}

pub fn export(b: &Bundle, format: &str, password: Option<&str>, seed: &[u8]) -> Result<Vec<u8>, String> {
    let pw = password.filter(|p| !p.is_empty());
    match format {
        "myspeech" => pack::pack(b),
        "pptx" | "ppsx" | "potx" | "pptm" | "ppsm" | "potm" => {   // pptm / ppsm / potm: package macros
            let bytes = pptx::export::export_as(b, format)?;
            match pw {
                Some(p) => offcrypto::encrypt(&bytes, p, seed),
                None => Ok(bytes),
            }
        }
        "odp" => {
            let bytes = odp::export(b)?;
            match pw {
                Some(p) => odfcrypt::encrypt(&bytes, p, seed),
                None => Ok(bytes),
            }
        }
        "ppt" => crate::ppt_write::export(b), // package designfile: PowerPoint 97-2003
        f => Err(format!("unsupported format: {f}")),
    }
}
