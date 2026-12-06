//! Every font family installed on the system (Windows, macOS and Linux), and the
//! file of one of them (the drawing page's PDF draws Korean text as glyph outlines).
use std::collections::BTreeSet;
use std::sync::OnceLock;

/// The system font database, loaded once.
fn database() -> &'static fontdb::Database {
    static DATABASE: OnceLock<fontdb::Database> = OnceLock::new();
    DATABASE.get_or_init(|| {
        let mut database = fontdb::Database::new();
        database.load_system_fonts();
        database
    })
}

/// Sorted, de-duplicated family names. Localized names (e.g. "맑은 고딕") are
/// included next to the English ones so either can be found in the list.
pub fn system_families() -> Vec<String> {
    let mut families = BTreeSet::new();
    for face in database().faces() {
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

/// The file of the first installed family of `families` (the regular weight when there is
/// one) and the font's index in it (a collection holds several): None when none is installed.
pub fn font_file(families: &[String]) -> Option<(Vec<u8>, u32)> {
    let database = database();
    for name in families {
        let name = name.trim();
        if name.is_empty() {
            continue;
        }
        let names = [fontdb::Family::Name(name)];
        let query = fontdb::Query {
            families: &names,
            weight: fontdb::Weight::NORMAL,
            stretch: fontdb::Stretch::Normal,
            style: fontdb::Style::Normal,
        };
        let Some(id) = database.query(&query) else { continue };
        if let Some(found) = database.with_face_data(id, |data, index| (data.to_vec(), index)) {
            if found.0.len() >= 12 {
                return Some(found);
            }
        }
    }
    None
}

/// What the page gets for a font file: the font's index (4 bytes, little endian), then the file.
pub fn font_reply(families: &[String]) -> Option<Vec<u8>> {
    let (bytes, index) = font_file(families)?;
    let mut out = Vec::with_capacity(bytes.len() + 4);
    out.extend_from_slice(&index.to_le_bytes());
    out.extend_from_slice(&bytes);
    Some(out)
}

#[cfg(test)]
mod tests {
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

    #[test]
    fn reads_the_file_of_an_installed_family() {
        let missing = "No Such Font Family 1234".to_string();
        assert!(super::font_file(&[missing.clone()]).is_none());
        let first = super::system_families().first().expect("the system has fonts").clone();
        let reply = super::font_reply(&[missing, first]).expect("its file");
        let index = u32::from_le_bytes([reply[0], reply[1], reply[2], reply[3]]);
        let tag = &reply[4..8];
        let known: [&[u8]; 5] = [&[0, 1, 0, 0], b"OTTO", b"ttcf", b"true", b"wOFF"];
        assert!(known.contains(&tag), "a font file: {tag:?}");
        if tag != b"ttcf" {
            assert_eq!(index, 0, "a single font is font 0");
        }
    }
}
