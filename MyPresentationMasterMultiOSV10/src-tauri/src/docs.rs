//! Documents on disk: telling a MySpeechMaster document (.spch; older files .myspeech — the same
//! zip, told apart by content) from a .pptx, atomic writes (with a `.bak` of the previous
//! document), the bundle format (Architecture.md §2) and the recovery
//! (autosave) folder. Plain blocking code: the commands run it on the blocking pool.
use crate::tr;
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

pub const MYSPEECH_MIME: &str = "application/x-myspeech";
/// The native document extension (since 1.0.0 final). Files named `.myspeech` (older) still open.
pub const NATIVE_EXT: &str = "spch";
pub const OLD_EXT: &str = "myspeech";

/// `<id>.spch` in `dir`, or the older `<id>.myspeech` when only that one exists.
pub fn doc_file(dir: &Path, id: &str) -> PathBuf {
    let new = dir.join(format!("{id}.{NATIVE_EXT}"));
    let old = dir.join(format!("{id}.{OLD_EXT}"));
    if !new.is_file() && old.is_file() {
        old
    } else {
        new
    }
}
pub fn is_doc_ext(path: &Path) -> bool {
    path.extension().is_some_and(|x| x == NATIVE_EXT || x == OLD_EXT)
}
/// Recovery files kept at most (the oldest go first).
pub const RECOVERY_KEEP: usize = 20;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// zip whose `mimetype` entry is application/x-myspeech
    MySpeech,
    /// zip with ppt/presentation.xml (OOXML PresentationML)
    Pptx,
    Unknown,
}

/// What a file is, by its bytes (never by its name: a renamed file still opens).
pub fn detect(bytes: &[u8]) -> Kind {
    if bytes.len() < 4 || &bytes[..2] != b"PK" {
        return Kind::Unknown;
    }
    let Ok(mut archive) = zip::ZipArchive::new(std::io::Cursor::new(bytes)) else {
        return Kind::Unknown;
    };
    if let Ok(mut entry) = archive.by_name("mimetype") {
        let mut text = String::new();
        if entry.size() < 256 && entry.read_to_string(&mut text).is_ok() && text.trim() == MYSPEECH_MIME {
            return Kind::MySpeech;
        }
    }
    if archive.by_name("ppt/presentation.xml").is_ok() {
        return Kind::Pptx;
    }
    Kind::Unknown
}

/// Any presentation format the core knows (package pptx): .myspeech, .pptx / .ppsx / .potx,
/// password-protected PowerPoint files, .odp, .ppt. Core errors starting with
/// `E_PASSWORD_REQUIRED` / `E_PASSWORD_WRONG` reach the page unchanged (it asks for a password).
pub fn open_bytes_with(bytes: &[u8], password: Option<&str>) -> Result<Vec<u8>, String> {
    match myspeech_core::detect_format(bytes) {
        "unknown" => open_bytes(bytes),
        _ => myspeech_core::open_document(bytes, password),
    }
}

/// Key material for password encryption (OS-seeded hasher keys + time).
pub fn random_seed() -> Vec<u8> {
    use std::hash::{BuildHasher, Hasher};
    let mut v = Vec::new();
    for i in 0..8u64 {
        let mut h = std::collections::hash_map::RandomState::new().build_hasher();
        h.write_u64(i);
        if let Ok(t) = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH) {
            h.write_u128(t.as_nanos());
        }
        v.extend_from_slice(&h.finish().to_le_bytes());
    }
    v
}

/// The bytes of an opened document as a bundle for the page.
pub fn open_bytes(bytes: &[u8]) -> Result<Vec<u8>, String> {
    match detect(bytes) {
        Kind::MySpeech => myspeech_core::unpack_document(bytes),
        Kind::Pptx => myspeech_core::import_pptx(bytes),
        Kind::Unknown => Err(tr!(
            "MySpeechMaster 문서(.spch)나 PowerPoint 문서(.pptx)가 아닙니다.",
            "This is not a MySpeechMaster (.spch) or PowerPoint (.pptx) presentation."
        )),
    }
}

fn tmp_path(path: &Path) -> PathBuf {
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    path.with_file_name(format!(".{name}.{}.tmp", std::process::id()))
}

/// `deck.spch` → `deck.spch.bak`
pub fn bak_path(path: &Path) -> PathBuf {
    let mut name = path.file_name().map(|n| n.to_os_string()).unwrap_or_default();
    name.push(".bak");
    path.with_file_name(name)
}

/// Writes `bytes` to a temporary file beside `path`, flushes it to disk and renames it over
/// `path`, so a crash or a full disk never leaves half a file. With `backup`, the file being
/// replaced is copied to `<name>.bak` first.
pub fn write_atomic(path: &Path, bytes: &[u8], backup: bool) -> Result<(), String> {
    let fail = |e: std::io::Error| tr!("파일을 저장할 수 없습니다 ({}): {e}", "Could not save the file ({}): {e}", path.display());
    if path.as_os_str().is_empty() {
        return Err(tr!("저장할 경로가 없습니다.", "No path to save to."));
    }
    if let Some(dir) = path.parent().filter(|d| !d.as_os_str().is_empty()) {
        std::fs::create_dir_all(dir).map_err(fail)?;
    }
    let tmp = tmp_path(path);
    let written = (|| {
        let mut file = std::fs::File::create(&tmp)?;
        file.write_all(bytes)?;
        file.sync_all()
    })();
    if let Err(error) = written {
        let _ = std::fs::remove_file(&tmp);
        return Err(fail(error));
    }
    if backup && path.is_file() {
        if let Err(error) = std::fs::copy(path, bak_path(path)) {
            let _ = std::fs::remove_file(&tmp);
            return Err(fail(error));
        }
    }
    // rename replaces an existing file (MoveFileEx REPLACE_EXISTING on Windows)
    std::fs::rename(&tmp, path).map_err(|error| {
        let _ = std::fs::remove_file(&tmp);
        fail(error)
    })
}

pub fn read_file(path: &Path) -> Result<Vec<u8>, String> {
    std::fs::read(path).map_err(|e| tr!("파일을 읽을 수 없습니다 ({}): {e}", "Could not read the file ({}): {e}", path.display()))
}

// ───────────────────────── bundle (Architecture.md §2)

fn u32_at(bytes: &[u8], at: usize) -> Option<usize> {
    bytes.get(at..at + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize)
}

/// One media file of a bundle: (mime, bytes). Used for the deck thumbnail (`__thumb`).
pub fn bundle_media<'a>(bundle: &'a [u8], id: &str) -> Option<(String, &'a [u8])> {
    if bundle.get(..4)? != b"MSPB" {
        return None;
    }
    let json_len = u32_at(bundle, 8)?;
    let mut at = 12usize.checked_add(json_len)?;
    let count = u32_at(bundle, at)?;
    at += 4;
    for _ in 0..count {
        let mut field = || -> Option<&'a [u8]> {
            let len = u32_at(bundle, at)?;
            let value = bundle.get(at + 4..at + 4 + len)?;
            at += 4 + len;
            Some(value)
        };
        let (key, mime, data) = (field()?, field()?, field()?);
        if key == id.as_bytes() {
            return Some((String::from_utf8_lossy(mime).into_owned(), data));
        }
    }
    None
}

/// The document JSON of a bundle.
#[cfg_attr(not(test), allow(dead_code))]
pub fn bundle_json(bundle: &[u8]) -> Option<&str> {
    if bundle.get(..4)? != b"MSPB" {
        return None;
    }
    let len = u32_at(bundle, 8)?;
    std::str::from_utf8(bundle.get(12..12 + len)?).ok()
}

#[cfg(test)]
pub fn make_bundle(json: &str, media: &[(&str, &str, &[u8])]) -> Vec<u8> {
    let mut out = b"MSPB".to_vec();
    let push = |out: &mut Vec<u8>, b: &[u8]| {
        out.extend_from_slice(&(b.len() as u32).to_le_bytes());
        out.extend_from_slice(b);
    };
    out.extend_from_slice(&1u32.to_le_bytes());
    push(&mut out, json.as_bytes());
    out.extend_from_slice(&(media.len() as u32).to_le_bytes());
    for (id, mime, data) in media {
        push(&mut out, id.as_bytes());
        push(&mut out, mime.as_bytes());
        push(&mut out, data);
    }
    out
}

/// Header values arrive URI-encoded (encodeURIComponent): %XX → bytes → UTF-8.
pub fn decode_uri(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(byte) = u8::from_str_radix(std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or("x"), 16) {
                out.push(byte);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

// ───────────────────────── recovery (autosave) files

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct RecoveryEntry {
    pub id: String,
    pub title: String,
    /// Milliseconds since 1970 of the save.
    pub time: i64,
    /// Bytes of the .myspeech file.
    pub size: u64,
}

pub fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// The page's ids become file names: letters, digits, '-' and '_' only.
pub fn recovery_id(id: &str) -> Result<String, String> {
    let id = id.trim();
    if id.is_empty() || id.len() > 100 || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err(tr!("잘못된 복구 ID 입니다: {id}", "Invalid recovery id: {id}"));
    }
    Ok(id.to_string())
}

/// Writes `<id>.spch` (an already packed document) and `<id>.json`, then prunes to `keep`.
pub fn recovery_save(dir: &Path, id: &str, title: &str, packed: &[u8], time: i64, keep: usize) -> Result<(), String> {
    let id = recovery_id(id)?;
    write_atomic(&dir.join(format!("{id}.{NATIVE_EXT}")), packed, false)?;
    let _ = std::fs::remove_file(dir.join(format!("{id}.{OLD_EXT}")));
    let meta = RecoveryEntry { id: id.clone(), title: title.to_string(), time, size: packed.len() as u64 };
    write_atomic(&dir.join(format!("{id}.json")), serde_json::to_string(&meta).unwrap_or_default().as_bytes(), false)?;
    recovery_prune(dir, keep);
    Ok(())
}

/// Newest first. A meta file without its document (or unreadable) is skipped.
pub fn recovery_list(dir: &Path) -> Vec<RecoveryEntry> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut list: Vec<RecoveryEntry> = entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "json"))
        .filter_map(|p| std::fs::read_to_string(&p).ok())
        .filter_map(|s| serde_json::from_str::<RecoveryEntry>(&s).ok())
        .filter(|e| recovery_id(&e.id).is_ok() && doc_file(dir, &e.id).is_file())
        .collect();
    list.sort_by(|a, b| b.time.cmp(&a.time).then_with(|| a.id.cmp(&b.id)));
    list
}

pub fn recovery_delete(dir: &Path, id: &str) -> Result<(), String> {
    let id = recovery_id(id)?;
    for ext in [NATIVE_EXT, OLD_EXT, "json"] {
        let path = dir.join(format!("{id}.{ext}"));
        if path.exists() {
            std::fs::remove_file(&path).map_err(|e| tr!("복구 파일을 지울 수 없습니다: {e}", "Could not delete the recovery file: {e}"))?;
        }
    }
    Ok(())
}

pub fn recovery_load(dir: &Path, id: &str) -> Result<Vec<u8>, String> {
    let id = recovery_id(id)?;
    std::fs::read(doc_file(dir, &id)).map_err(|e| tr!("복구 파일을 읽을 수 없습니다: {e}", "Could not read the recovery file: {e}"))
}

/// Keeps the `keep` newest; also removes documents whose meta file is gone.
pub fn recovery_prune(dir: &Path, keep: usize) {
    let list = recovery_list(dir);
    for old in list.iter().skip(keep) {
        let _ = recovery_delete(dir, &old.id);
    }
    let known: std::collections::HashSet<String> = list.iter().take(keep).map(|e| e.id.clone()).collect();
    if let Ok(entries) = std::fs::read_dir(dir) {
        for path in entries.flatten().map(|e| e.path()) {
            let orphan = is_doc_ext(&path)
                && path.file_stem().is_some_and(|s| !known.contains(&s.to_string_lossy().into_owned()));
            if orphan {
                let _ = std::fs::remove_file(&path);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn zip_of(entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut out = std::io::Cursor::new(Vec::new());
        {
            let mut zip = zip::ZipWriter::new(&mut out);
            for (name, data) in entries {
                zip.start_file(*name, zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored)).unwrap();
                zip.write_all(data).unwrap();
            }
            zip.finish().unwrap();
        }
        out.into_inner()
    }

    #[test]
    fn detects_by_content() {
        let deck = zip_of(&[("mimetype", MYSPEECH_MIME.as_bytes()), ("document.json", b"{}")]);
        assert_eq!(detect(&deck), Kind::MySpeech);
        let pptx = zip_of(&[("[Content_Types].xml", b"<Types/>"), ("ppt/presentation.xml", b"<p:presentation/>")]);
        assert_eq!(detect(&pptx), Kind::Pptx);
        let other_mime = zip_of(&[("mimetype", b"application/epub+zip")]);
        assert_eq!(detect(&other_mime), Kind::Unknown);
        assert_eq!(detect(b"PK\x03\x04 broken"), Kind::Unknown);
        assert_eq!(detect(b"%PDF-1.7"), Kind::Unknown);
        assert_eq!(detect(b""), Kind::Unknown);
        assert!(open_bytes(b"hello").is_err());
    }

    /// Through the real core: a packed deck is detected as .myspeech and opens to the same bundle;
    /// an exported .pptx is detected as PowerPoint and imports.
    #[test]
    fn core_round_trip_by_content() {
        let json = r#"{"format":"myspeech","version":1,"id":"d1","title":"시험","size":{"w":1280,"h":720,"preset":"16:9"},"slides":[{"id":"s1","layout":"blank","elements":[],"notes":"","animations":[],"comments":[]}],"media":{}}"#;
        let bundle = make_bundle(json, &[]);
        let packed = myspeech_core::pack_document(&bundle).expect("pack");
        assert_eq!(detect(&packed), Kind::MySpeech);
        let opened = open_bytes(&packed).expect("unpack");
        assert!(bundle_json(&opened).is_some_and(|j| j.contains("시험")));
        let pptx = myspeech_core::export_pptx(&bundle).expect("export");
        assert_eq!(detect(&pptx), Kind::Pptx);
        assert!(open_bytes(&pptx).is_ok_and(|b| bundle_json(&b).is_some()));
    }

    #[test]
    fn atomic_write_keeps_a_backup() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("새 폴더").join("deck one.spch");
        write_atomic(&path, b"first", true).unwrap();
        assert!(!bak_path(&path).exists(), "nothing to back up the first time");
        write_atomic(&path, b"second", true).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"second");
        assert_eq!(std::fs::read(bak_path(&path)).unwrap(), b"first");
        assert_eq!(bak_path(&path).file_name().unwrap().to_string_lossy(), "deck one.spch.bak");
        assert_eq!(bak_path(Path::new("old.myspeech")).to_string_lossy(), "old.myspeech.bak", "older files keep their name");
        write_atomic(&path, b"third", false).unwrap();
        assert_eq!(std::fs::read(bak_path(&path)).unwrap(), b"first");
        // No temporary files left behind
        let names: Vec<String> = std::fs::read_dir(path.parent().unwrap()).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        assert_eq!(names.len(), 2, "{names:?}");
        assert!(write_atomic(Path::new(""), b"x", false).is_err());
    }

    /// Recovery files are written as .spch; ones an older build left as .myspeech are still found.
    #[test]
    fn recovery_files_spch_and_older_myspeech() {
        let dir = tempfile::tempdir().unwrap();
        recovery_save(dir.path(), "r1", "t", b"new", 2, 20).unwrap();
        assert!(dir.path().join("r1.spch").is_file());
        std::fs::write(dir.path().join("r0.myspeech"), b"old").unwrap();
        std::fs::write(dir.path().join("r0.json"), r#"{"id":"r0","title":"o","time":1,"size":3}"#).unwrap();
        let list = recovery_list(dir.path());
        assert_eq!(list.iter().map(|e| e.id.as_str()).collect::<Vec<_>>(), vec!["r1", "r0"]);
        assert_eq!(recovery_load(dir.path(), "r0").unwrap(), b"old");
        assert_eq!(recovery_load(dir.path(), "r1").unwrap(), b"new");
        // saving r0 again replaces the old-named file
        recovery_save(dir.path(), "r0", "o", b"again", 3, 20).unwrap();
        assert!(!dir.path().join("r0.myspeech").exists() && dir.path().join("r0.spch").is_file());
        recovery_delete(dir.path(), "r0").unwrap();
        assert!(recovery_load(dir.path(), "r0").is_err());
        assert!(is_doc_ext(Path::new("a.spch")) && is_doc_ext(Path::new("a.myspeech")) && !is_doc_ext(Path::new("a.json")));
    }

    #[test]
    fn bundle_parts() {
        let bundle = make_bundle(r#"{"format":"myspeech"}"#, &[("m1", "image/png", b"abc"), ("__thumb", "image/png", b"\x89PNG")]);
        assert_eq!(bundle_json(&bundle), Some(r#"{"format":"myspeech"}"#));
        assert_eq!(bundle_media(&bundle, "__thumb"), Some(("image/png".to_string(), &b"\x89PNG"[..])));
        assert_eq!(bundle_media(&bundle, "m1").unwrap().1, b"abc");
        assert!(bundle_media(&bundle, "nope").is_none());
        assert!(bundle_media(&bundle[..bundle.len() - 2], "__thumb").is_none(), "truncated");
        assert!(bundle_media(b"XXXX", "m1").is_none());
    }

    #[test]
    fn header_values_are_uri_decoded() {
        assert_eq!(decode_uri("C%3A%5C%EB%B0%9C%ED%91%9C%20deck.myspeech"), "C:\\발표 deck.myspeech");
        assert_eq!(decode_uri("plain"), "plain");
        assert_eq!(decode_uri("100%"), "100%");
        assert_eq!(decode_uri("%zz%4"), "%zz%4");
    }

    #[test]
    fn recovery_newest_first_and_pruned() {
        let dir = tempfile::tempdir().unwrap();
        let rec = dir.path().join("recovery");
        assert!(recovery_list(&rec).is_empty(), "no folder yet");
        for i in 0..25i64 {
            // Saved out of order: the list follows the time, not the order of saving
            let time = 1_000 + (i * 7919) % 25;
            recovery_save(&rec, &format!("doc-{i}"), &format!("제목 {i}"), format!("data {i}").as_bytes(), time, RECOVERY_KEEP).unwrap();
        }
        let list = recovery_list(&rec);
        assert_eq!(list.len(), RECOVERY_KEEP);
        assert!(list.windows(2).all(|w| w[0].time >= w[1].time));
        assert_eq!(list[0].time, 1_024);
        assert_eq!(list.last().unwrap().time, 1_005);
        let files = std::fs::read_dir(&rec).unwrap().count();
        assert_eq!(files, RECOVERY_KEEP * 2, "the pruned documents are gone too");
        // Saving the same id again replaces it and moves it to the top
        let last = list.last().unwrap().id.clone();
        recovery_save(&rec, &last, "다시", b"newer", 5_000, RECOVERY_KEEP).unwrap();
        let list = recovery_list(&rec);
        assert_eq!((list[0].id.as_str(), list[0].title.as_str(), list[0].size), (last.as_str(), "다시", 5));
        assert_eq!(recovery_load(&rec, &last).unwrap(), b"newer");
        recovery_delete(&rec, &last).unwrap();
        assert_eq!(recovery_list(&rec).len(), RECOVERY_KEEP - 1);
        assert!(recovery_load(&rec, &last).is_err());
        assert!(recovery_save(&rec, "../evil", "x", b"x", 1, 20).is_err());
        assert!(recovery_load(&rec, "a/b").is_err());
    }
}
