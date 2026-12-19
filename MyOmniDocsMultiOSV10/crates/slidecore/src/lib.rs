//! MyOmniDocs presentation core: the slide model, pptx / odp / ppt import, pptx / odp export,
//! themes, layouts, templates and preset shape geometry. See API.md.

pub mod api;
pub mod diagram;
pub mod geom;
pub mod ink;
pub mod layouts;
pub mod model;
pub mod odp;
pub mod ppt;
pub mod ppt_write;
pub mod pptx;
pub mod templates;
pub mod themes;
pub mod util;

pub use model::Pres;

/// Reads a presentation file (by name and content).
pub fn import(name: &str, bytes: &[u8]) -> util::Result<Pres> {
    let lower = name.to_ascii_lowercase();
    let mut pres = if bytes.starts_with(&[0xD0, 0xCF, 0x11, 0xE0]) {
        ppt::read(bytes)?
    } else if bytes.starts_with(b"PK") {
        let zip = util::ZipIn::open(bytes)?;
        if zip.has("ppt/presentation.xml") || zip.has("[Content_Types].xml") && !zip.has("content.xml") {
            pptx::read(bytes)?
        } else if zip.has("content.xml") {
            odp::read(bytes)?
        } else {
            return Err("not a presentation file".into());
        }
    } else if bytes.iter().find(|b| !b.is_ascii_whitespace()) == Some(&b'{') || lower.ends_with(".json") {
        let text = String::from_utf8_lossy(bytes);
        serde_json::from_str::<Pres>(&text).map_err(|e| format!("not a presentation (JSON): {e}"))?
    } else if lower.ends_with(".fodp") || bytes.windows(14).take(4096).any(|w| w == b"office:documen") {
        odp::read_flat(&String::from_utf8_lossy(bytes))?
    } else {
        return Err("unknown presentation format".into());
    };
    if pres.theme.id == "imported" {
        themes::identify(&mut pres.theme);
    }
    pres.assign_ids();
    Ok(pres)
}

/// Writes a presentation: pptx, potx, ppsx, pptm, odp, ppt, json.
pub fn export(pres: &Pres, format: &str) -> util::Result<Vec<u8>> {
    match format.to_ascii_lowercase().trim_start_matches('.') {
        "pptx" | "pptm" => pptx::write(pres, pptx::Variant::Pptx),
        "potx" => pptx::write(pres, pptx::Variant::Potx),
        "ppsx" => pptx::write(pres, pptx::Variant::Ppsx),
        "odp" => odp::write(pres),
        "ppt" => ppt_write::write(pres),
        "json" => serde_json::to_vec(pres).map_err(|e| e.to_string()),
        other => Err(format!("unknown export format: {other}")),
    }
}
