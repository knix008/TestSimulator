//! Package extras: Package Presentation (PowerPoint "Package for CD", Keynote "Package") —
//! the font files of the families a deck uses, with their embedding permission (OS/2 `fsType`),
//! so the page can copy the installable / editable ones next to the presentation and list the rest.
use serde::Serialize;
use std::collections::BTreeMap;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FontFile {
    /// the family name asked for
    pub family: String,
    /// face style (e.g. "Regular", "Bold Italic")
    pub style: String,
    pub path: String,
    pub file_name: String,
    pub size: u64,
    /// "installable" | "editable" | "previewAndPrint" | "restricted" | "unknown"
    pub permission: String,
    /// copying the file into the package is allowed (installable / editable embedding)
    pub embeddable: bool,
}

fn permission_of(data: &[u8], index: u32) -> String {
    match ttf_parser::Face::parse(data, index).ok().and_then(|f| f.permissions()) {
        Some(ttf_parser::Permissions::Installable) => "installable",
        Some(ttf_parser::Permissions::Editable) => "editable",
        Some(ttf_parser::Permissions::PreviewAndPrint) => "previewAndPrint",
        Some(ttf_parser::Permissions::Restricted) => "restricted",
        None => "unknown",
    }
    .into()
}

/// The font files (one entry per face file) of each family in `families` (case-insensitive).
pub fn font_files(families: &[String]) -> Vec<FontFile> {
    let mut db = fontdb::Database::new();
    db.load_system_fonts();
    let wanted: BTreeMap<String, String> = families.iter().map(|f| (f.trim().to_lowercase(), f.trim().to_string())).filter(|(k, _)| !k.is_empty()).collect();
    let mut out: Vec<FontFile> = Vec::new();
    // a family's own faces are those whose first (primary) name is the family; faces that only list
    // it as their typographic family (e.g. "Arial Narrow" under "Arial") count when there are none
    // (the PostScript name tells them apart: "ArialMT", "Arial-BoldMT" vs "ArialNarrow-Bold")
    let own = |f: &fontdb::FaceInfo, fam: &str| {
        let ps: String = f.post_script_name.to_lowercase().chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect();
        let fam: String = fam.to_lowercase().chars().filter(|c| c.is_ascii_alphanumeric()).collect();
        let Some(rest) = ps.strip_prefix(&fam) else { return false };
        let rest = rest.trim_start_matches('-');
        const STYLE: [&str; 16] = ["mt", "ps", "regular", "bold", "italic", "oblique", "light", "semilight", "semibold", "medium", "black", "thin", "extralight", "extrabold", "heavy", "book"];
        let mut r = rest.replace('-', "");
        while !r.is_empty() {
            match STYLE.iter().find(|s| r.starts_with(**s)) {
                Some(s) => r = r[s.len()..].to_string(),
                None => return false,
            }
        }
        true
    };
    let has_own: std::collections::BTreeSet<String> = db.faces().flat_map(|f| wanted.values().filter(|w| own(f, w)).map(|w| w.to_lowercase()).collect::<Vec<_>>()).collect();
    for face in db.faces() {
        let Some(asked) = face.families.iter().find_map(|(n, _)| wanted.get(&n.trim().to_lowercase())) else { continue };
        if has_own.contains(&asked.to_lowercase()) && !own(face, asked) {
            continue;
        }
        let path = match &face.source {
            fontdb::Source::File(p) => p.clone(),
            fontdb::Source::SharedFile(p, _) => p.clone(),
            _ => continue,
        };
        let path_s = path.to_string_lossy().to_string();
        if out.iter().any(|f| f.path == path_s && f.family == *asked) {
            continue;
        }
        let permission = db.with_face_data(face.id, |data, index| permission_of(data, index)).unwrap_or_else(|| "unknown".into());
        let style = format!(
            "{}{}",
            if face.weight.0 >= 600 { "Bold" } else { "Regular" },
            match face.style {
                fontdb::Style::Italic | fontdb::Style::Oblique => " Italic",
                _ => "",
            }
        );
        out.push(FontFile {
            family: asked.clone(),
            style,
            file_name: path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default(),
            size: std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0),
            embeddable: matches!(permission.as_str(), "installable" | "editable"),
            permission,
            path: path_s,
        });
    }
    out.sort_by(|a, b| a.family.to_lowercase().cmp(&b.family.to_lowercase()).then(a.file_name.cmp(&b.file_name)));
    out
}

#[tauri::command]
pub async fn extras_font_files(families: Vec<String>) -> Result<Vec<FontFile>, String> {
    tauri::async_runtime::spawn_blocking(move || font_files(&families)).await.map_err(|e| e.to_string())
}

/// Copy a file (package: linked media, font files); creates the target folder.
#[tauri::command]
pub async fn extras_copy_file(from: String, to: String) -> Result<u64, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let to = std::path::PathBuf::from(to);
        if let Some(dir) = to.parent().filter(|d| !d.as_os_str().is_empty()) {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        std::fs::copy(&from, &to).map_err(|e| format!("{from}: {e}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extras_font_files_finds_a_system_family_with_its_permission() {
        let all = crate::fonts::system_families();
        let Some(fam) = all.iter().find(|f| ["Arial", "DejaVu Sans", "Helvetica", "Segoe UI"].contains(&f.as_str())).cloned().or_else(|| all.first().cloned()) else { return };
        let files = font_files(&[fam.to_uppercase()]);
        assert!(!files.is_empty(), "{fam} has font files");
        for f in &files {
            assert_eq!(f.family, fam.to_uppercase());
            assert!(std::path::Path::new(&f.path).exists());
            assert!(["installable", "editable", "previewAndPrint", "restricted", "unknown"].contains(&f.permission.as_str()));
            assert_eq!(f.embeddable, matches!(f.permission.as_str(), "installable" | "editable"));
        }
        assert!(font_files(&["No Such Font Family 123".into()]).is_empty());
    }

    #[test]
    fn extras_copy_file_makes_the_folder() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("a.txt");
        std::fs::write(&src, b"hello").unwrap();
        let dst = dir.path().join("Links").join("b.txt");
        let n = tauri::async_runtime::block_on(extras_copy_file(src.to_string_lossy().into(), dst.to_string_lossy().into())).unwrap();
        assert_eq!(n, 5);
        assert_eq!(std::fs::read(dst).unwrap(), b"hello");
    }
}
