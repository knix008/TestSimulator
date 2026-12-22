//! MyOmniDocs presentation core: the slide model, pptx / odp / ppt import, pptx / odp export,
//! themes, layouts, templates and preset shape geometry. See API.md.

pub mod api;
pub mod builds;
pub mod chartpic;
pub mod cutout;
pub mod deck;
pub mod diagram;
pub mod effects;
pub mod embed;
pub mod fonts;
pub mod geom;
pub mod ink;
pub mod keep;
pub mod layouts;
pub mod model;
pub mod odp;
pub mod patterns;
pub mod pict;
pub mod ppt;
mod ppt95;
mod ppt_draw;
mod ppt_text;
mod ppt_show;
pub mod ppt_time;
pub mod ppt_write;
pub mod pptx;
pub mod tablestyles;
pub mod templates;
pub mod themes;
pub mod util;

pub use model::Pres;

/// Reads a presentation file (by name and content).
pub fn import(name: &str, bytes: &[u8]) -> util::Result<Pres> {
    let pres = import_native(name, bytes)?;
    Ok(keep::detach(bytes, pres))
}

/// Reads what the format itself says, without what this program kept beside it.
pub fn import_native(name: &str, bytes: &[u8]) -> util::Result<Pres> {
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

/// A written file with what its format has no form for kept beside.
fn kept(pres: &Pres, file: Vec<u8>) -> util::Result<Vec<u8>> {
    match import_native("", &file) {
        Ok(native) => keep::attach(pres, file, &native),
        // Nothing to compare with (no slides): the file as it is.
        Err(_) => Ok(file),
    }
}

/// Writes a presentation: pptx, potx, ppsx (and their macro forms), odp, otp, fodp, ppt, pps, pot, json.
pub fn export(pres: &Pres, format: &str) -> util::Result<Vec<u8>> {
    export_with(pres, format, &ppt_write::Pictures::new())
}

/// The same; `pictures` (PNG data URLs by element id) stand for what the legacy format cannot hold.
pub fn export_with(pres: &Pres, format: &str, pictures: &ppt_write::Pictures) -> util::Result<Vec<u8>> {
    match format.to_ascii_lowercase().trim_start_matches('.') {
        "pptx" | "pptm" => pptx::write_with(pres, pptx::Variant::Pptx, pictures),
        "potx" => pptx::write_with(pres, pptx::Variant::Potx, pictures),
        "ppsx" => pptx::write_with(pres, pptx::Variant::Ppsx, pictures),
        "potm" => pptx::write_with(pres, pptx::Variant::Potm, pictures),
        "ppsm" => pptx::write_with(pres, pptx::Variant::Ppsm, pictures),
        "odp" => kept(pres, odp::write(pres)?),
        "otp" => kept(pres, odp::write_template(pres)?),
        "fodp" => kept(pres, odp::write_flat(pres)?),
        // Templates and shows of the legacy format differ from presentations by their name only.
        "ppt" | "pps" | "pot" => kept(pres, ppt_write::write_with(pres, pictures)?),
        "json" => serde_json::to_vec(pres).map_err(|e| e.to_string()),
        other => Err(format!("unknown export format: {other}")),
    }
}
