//! The built-in file browser: what a folder holds, and the places to start from.
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Entry {
    pub name: String,
    pub dir: bool,
    pub size: u64,
    /// Milliseconds since 1970, 0 when the system does not say.
    pub modified: f64,
    pub hidden: bool,
}

#[derive(Serialize, Debug)]
pub struct Folder {
    pub path: String,
    pub parent: Option<String>,
    pub entries: Vec<Entry>,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Place {
    pub name: String,
    pub path: String,
    pub kind: String,
}

/// What `dir` holds, folders first, then by name without regard to case. Links are followed; one that leads nowhere is a file of no size.
pub fn read_folder(dir: &Path) -> Result<Folder, String> {
    let read = std::fs::read_dir(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let mut entries = Vec::new();
    for item in read.flatten() {
        let path = item.path();
        let name = item.file_name().to_string_lossy().to_string();
        let (dir, size, modified) = match std::fs::metadata(&path).or_else(|_| item.metadata()) {
            Ok(m) => {
                let when = m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as f64).unwrap_or(0.0);
                (m.is_dir(), if m.is_dir() { 0 } else { m.len() }, when)
            }
            Err(_) => (false, 0, 0.0),
        };
        entries.push(Entry { hidden: is_hidden(&name, &path), name, dir, size, modified });
    }
    entries.sort_by(|a, b| b.dir.cmp(&a.dir).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())).then_with(|| a.name.cmp(&b.name)));
    Ok(Folder { path: dir.to_string_lossy().to_string(), parent: dir.parent().map(|p| p.to_string_lossy().to_string()), entries })
}

#[cfg(windows)]
fn is_hidden(name: &str, path: &Path) -> bool {
    use std::os::windows::fs::MetadataExt;
    const HIDDEN: u32 = 0x2;
    name.starts_with('.') || std::fs::symlink_metadata(path).map(|m| m.file_attributes() & HIDDEN != 0).unwrap_or(false)
}

#[cfg(not(windows))]
fn is_hidden(name: &str, _path: &Path) -> bool {
    name.starts_with('.')
}

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Stamp {
    /// Milliseconds since 1970.
    pub modified: f64,
    pub size: u64,
}

/// When a file last changed and how long it is: linked libraries are read again when it differs. None when there is no such file.
pub fn stamp(path: &Path) -> Option<Stamp> {
    let m = std::fs::metadata(path).ok().filter(|m| m.is_file())?;
    let modified = m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as f64).unwrap_or(0.0);
    Some(Stamp { modified, size: m.len() })
}

/// The user's home folder.
pub fn home() -> Option<PathBuf> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from).filter(|p| p.is_dir())
}

fn place(name: &str, path: &Path, kind: &str) -> Place {
    Place { name: name.to_string(), path: path.to_string_lossy().to_string(), kind: kind.to_string() }
}

/// Where browsing starts: home and its usual folders, then the drives (Windows) or the root and mounted volumes.
pub fn places() -> Vec<Place> {
    let mut out = Vec::new();
    if let Some(home) = home() {
        out.push(place("Home", &home, "home"));
        for (name, kind) in [("Desktop", "desktop"), ("Documents", "documents"), ("Downloads", "downloads"), ("Pictures", "pictures")] {
            let p = home.join(name);
            if p.is_dir() {
                out.push(place(name, &p, kind));
            }
        }
    }
    #[cfg(windows)]
    for letter in b'C'..=b'Z' {
        let root = format!("{}:\\", letter as char);
        if Path::new(&root).is_dir() {
            out.push(Place { name: format!("{}:", letter as char), path: root, kind: "drive".into() });
        }
    }
    #[cfg(not(windows))]
    {
        out.push(place("/", Path::new("/"), "drive"));
        for mounts in ["/Volumes", "/media", "/mnt"] {
            let Ok(read) = std::fs::read_dir(mounts) else { continue };
            for item in read.flatten() {
                if item.path().is_dir() {
                    out.push(place(&item.file_name().to_string_lossy(), &item.path(), "drive"));
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_stamp_changes_with_the_file_and_is_none_without_one() {
        let dir = std::env::temp_dir().join(format!("my3d-stamp-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("lib.my3d");
        assert_eq!(stamp(&file), None);
        std::fs::write(&file, b"123").unwrap();
        let first = stamp(&file).unwrap();
        assert_eq!(first.size, 3);
        std::fs::write(&file, b"12345").unwrap();
        assert_ne!(stamp(&file).unwrap(), first);
        assert_eq!(stamp(&dir), None, "a folder is no file");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_folder_lists_folders_first_then_files_by_name_with_sizes() {
        let dir = std::env::temp_dir().join(format!("my3d-folders-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("zeta")).unwrap();
        std::fs::create_dir_all(dir.join("Alpha")).unwrap();
        std::fs::write(dir.join("b.my3d"), b"12345").unwrap();
        std::fs::write(dir.join("A.obj"), b"1").unwrap();
        std::fs::write(dir.join(".secret"), b"").unwrap();
        let folder = read_folder(&dir).unwrap();
        let names: Vec<_> = folder.entries.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, ["Alpha", "zeta", ".secret", "A.obj", "b.my3d"]);
        let b = folder.entries.iter().find(|e| e.name == "b.my3d").unwrap();
        assert_eq!((b.dir, b.size, b.hidden), (false, 5, false));
        assert!(b.modified > 0.0);
        assert!(folder.entries.iter().find(|e| e.name == ".secret").unwrap().hidden);
        assert!(folder.entries.iter().find(|e| e.name == "zeta").unwrap().dir);
        assert_eq!(folder.parent.as_deref(), dir.parent().map(|p| p.to_string_lossy().to_string()).as_deref());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_missing_folder_is_an_error_that_names_it() {
        let err = read_folder(Path::new("this folder is not there")).unwrap_err();
        assert!(err.contains("this folder is not there"), "{err}");
    }

    #[test]
    fn places_start_at_home_and_name_a_drive_or_the_root() {
        let list = places();
        if home().is_some() {
            assert_eq!(list[0].kind, "home");
        }
        assert!(list.iter().any(|p| p.kind == "drive"));
    }
}
