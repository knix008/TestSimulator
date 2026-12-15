//! Media files: names for files the app makes (recordings, speech, generated sound), the bundled
//! sample media, and the raw request headers of the binary IPC calls.
use std::path::{Path, PathBuf};

/// `%XX` sequences decoded (the page sends header values through encodeURIComponent).
pub fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = |c: u8| (c as char).to_digit(16);
            if let (Some(high), Some(low)) = (hex(bytes[i + 1]), hex(bytes[i + 2])) {
                out.push((high * 16 + low) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// A file name that is safe on every OS: no folders, no reserved characters, not empty, not too long.
pub fn safe_file_name(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or("");
    let cleaned: String = base
        .chars()
        .map(|c| if c.is_control() || "<>:\"|?*".contains(c) { '_' } else { c })
        .collect();
    let cleaned = cleaned.trim().trim_matches('.').to_string();
    let cleaned = if cleaned.is_empty() { "media".to_string() } else { cleaned };
    // Keep the extension when shortening.
    if cleaned.chars().count() <= 120 {
        return cleaned;
    }
    let (stem, extension) = match cleaned.rfind('.') {
        Some(dot) if cleaned.len() - dot <= 10 => (&cleaned[..dot], &cleaned[dot..]),
        _ => (cleaned.as_str(), ""),
    };
    format!("{}{extension}", stem.chars().take(100).collect::<String>())
}

/// `dir/name`, or `dir/stem (2).ext`, `dir/stem (3).ext` … when that exists already.
pub fn unique_path(dir: &Path, name: &str) -> PathBuf {
    let first = dir.join(name);
    if !first.exists() {
        return first;
    }
    let path = Path::new(name);
    let stem = path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "media".into());
    let extension = path.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    (2..)
        .map(|n| dir.join(format!("{stem} ({n}){extension}")))
        .find(|candidate| !candidate.exists())
        .unwrap_or(first)
}

/// A bundled sample's name is a plain file name: no folders, no "..".
pub fn valid_sample_name(name: &str) -> bool {
    !name.is_empty() && !name.contains(['/', '\\', ':']) && !name.contains("..") && name.trim() == name
}

/// `samples/media/<name>` in the installed resources, or in the source tree when running from it.
pub fn sample_path(resource_dir: Option<PathBuf>, name: &str) -> Option<PathBuf> {
    if !valid_sample_name(name) {
        return None;
    }
    let candidates = [
        resource_dir.map(|dir| dir.join("samples").join("media").join(name)),
        Some(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("samples").join("media").join(name)),
    ];
    candidates.into_iter().flatten().find(|path| path.is_file())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_uri_components() {
        assert_eq!(percent_decode("C%3A%5Cclips%5Ca%20b.mp4"), "C:\\clips\\a b.mp4");
        assert_eq!(percent_decode("%ED%95%9C%EA%B8%80.wav"), "한글.wav");
        assert_eq!(percent_decode("100%"), "100%");
        assert_eq!(percent_decode("a%zzb"), "a%zzb");
    }

    #[test]
    fn file_names_are_made_safe() {
        assert_eq!(safe_file_name("../../etc/passwd"), "passwd");
        assert_eq!(safe_file_name("C:\\x\\rec:1?.webm"), "rec_1_.webm");
        assert_eq!(safe_file_name("  ..  "), "media");
        let long = format!("{}.wav", "x".repeat(300));
        let short = safe_file_name(&long);
        assert!(short.ends_with(".wav") && short.chars().count() <= 110);
    }

    #[test]
    fn unique_paths_do_not_overwrite() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(unique_path(dir.path(), "a.wav"), dir.path().join("a.wav"));
        std::fs::write(dir.path().join("a.wav"), b"1").unwrap();
        assert_eq!(unique_path(dir.path(), "a.wav"), dir.path().join("a (2).wav"));
        std::fs::write(dir.path().join("a (2).wav"), b"2").unwrap();
        assert_eq!(unique_path(dir.path(), "a.wav"), dir.path().join("a (3).wav"));
    }

    #[test]
    fn sample_names_cannot_leave_the_folder() {
        assert!(valid_sample_name("music-mp3.mp3"));
        for bad in ["", "../secret", "a/b.mp4", "a\\b.mp4", "C:x.mp4", "..", " a.mp4"] {
            assert!(!valid_sample_name(bad), "{bad:?}");
            assert!(sample_path(None, bad).is_none());
        }
    }

    #[test]
    fn samples_are_found_in_the_source_tree() {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("samples").join("media");
        let Some(first) = std::fs::read_dir(&dir).ok().and_then(|mut d| d.find_map(|e| e.ok().filter(|e| e.path().is_file()))) else { return };
        let name = first.file_name().to_string_lossy().into_owned();
        assert_eq!(sample_path(None, &name), Some(dir.join(&name)));
        assert!(sample_path(None, "no-such-sample.mp4").is_none());
    }
}
