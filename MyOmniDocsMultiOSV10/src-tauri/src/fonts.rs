//! The fonts installed on the system (Windows, macOS and Linux): their families, and the files that a PDF
//! made in the page embeds. Read here, so the page never has to ask for access to the local fonts.
use std::collections::BTreeSet;
use std::path::PathBuf;
use std::sync::OnceLock;

use serde::Serialize;

/// A face as the page asks for it. `names`: its families and full names in every language.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Face {
    pub family: String,
    pub full_name: String,
    pub postscript_name: String,
    pub style: String,
    pub names: Vec<String>,
    #[serde(skip)]
    path: PathBuf,
}

/// Every face in a file (found once).
pub fn faces() -> &'static [Face] {
    static FACES: OnceLock<Vec<Face>> = OnceLock::new();
    FACES.get_or_init(|| {
        let mut database = fontdb::Database::new();
        database.load_system_fonts();
        let ids: Vec<fontdb::ID> = database.faces().map(|f| f.id).collect();
        ids.into_iter().filter_map(|id| face(&database, id)).collect()
    })
}

fn face(database: &fontdb::Database, id: fontdb::ID) -> Option<Face> {
    let info = database.face(id)?;
    let path = match &info.source {
        fontdb::Source::File(path) | fontdb::Source::SharedFile(path, _) => path.clone(),
        fontdb::Source::Binary(_) => return None,
    };
    let postscript_name = info.post_script_name.clone();
    let mut names = BTreeSet::new();
    let (mut family, mut full_name, mut style) = (String::new(), String::new(), String::new());
    database.with_face_data(id, |data, index| {
        let Ok(font) = ttf_parser::Face::parse(data, index) else { return };
        for name in font.names() {
            use ttf_parser::name_id::{FAMILY, FULL_NAME, SUBFAMILY, TYPOGRAPHIC_FAMILY, TYPOGRAPHIC_SUBFAMILY};
            let Some(text) = name.to_string().map(|t| t.trim().to_string()).filter(|t| !t.is_empty()) else { continue };
            let english = name.language() == ttf_parser::Language::English_UnitedStates;
            match name.name_id {
                FAMILY | TYPOGRAPHIC_FAMILY => {
                    if family.is_empty() || (english && name.name_id == TYPOGRAPHIC_FAMILY) {
                        family.clone_from(&text);
                    }
                    names.insert(text);
                }
                FULL_NAME => {
                    if full_name.is_empty() || english {
                        full_name.clone_from(&text);
                    }
                    names.insert(text);
                }
                SUBFAMILY | TYPOGRAPHIC_SUBFAMILY if english && (style.is_empty() || name.name_id == TYPOGRAPHIC_SUBFAMILY) => style = text,
                _ => {}
            }
        }
    })?;
    if family.is_empty() || family.starts_with('.') {
        return None;
    }
    Some(Face { family, full_name, postscript_name, style, names: names.into_iter().collect(), path })
}

/// The font file that holds a face (only those found above can be read).
pub fn file_of(postscript_name: &str) -> Result<Vec<u8>, String> {
    let face = faces().iter().find(|f| f.postscript_name == postscript_name).ok_or("no such font")?;
    std::fs::read(&face.path).map_err(|e| e.to_string())
}

/// Sorted, de-duplicated family names. Localized names (e.g. "맑은 고딕") are
/// included next to the English ones so either can be found in the list.
pub fn system_families() -> Vec<String> {
    let mut database = fontdb::Database::new();
    database.load_system_fonts();
    let mut families = BTreeSet::new();
    for face in database.faces() {
        for (name, _) in &face.families {
            let name = name.trim();
            if !name.is_empty() && !name.starts_with('.') {
                families.insert(name.to_string());
            }
        }
    }
    let mut list: Vec<String> = families.into_iter().collect();
    list.sort_by_key(|name| name.to_lowercase());
    list
}

#[cfg(test)]
mod tests {
    #[test]
    fn faces_have_names_and_files() {
        let faces = super::faces();
        assert!(!faces.is_empty(), "the system has fonts");
        let one = &faces[0];
        assert!(one.names.contains(&one.family));
        assert!(super::file_of(&one.postscript_name).unwrap().len() > 100);
        assert!(super::file_of("../no such font").is_err());
    }

    #[test]
    fn finds_installed_fonts_sorted_without_duplicates() {
        let families = super::system_families();
        assert!(!families.is_empty(), "the system has fonts");
        let lower: Vec<String> = families.iter().map(|name| name.to_lowercase()).collect();
        let mut sorted = lower.clone();
        sorted.sort();
        assert_eq!(lower, sorted);
        let unique: std::collections::BTreeSet<&String> = families.iter().collect();
        assert_eq!(unique.len(), families.len());
    }
}
