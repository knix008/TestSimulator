//! The vault: a folder of Markdown notes, canvases and attachments on disk.
//!
//! Every path the page sends is relative to the vault folder and uses `/`. `resolve` refuses
//! absolute paths and `..`, so the page can never reach outside the vault. Writes are atomic
//! (files.rs). Deleting goes to the system trash, the vault's own `.trash` folder or is final,
//! as the user chose in Settings › Files and links.
//!
//! File recovery keeps snapshots of notes in the app's data folder (not in the vault):
//! `recovery/<vault id>/<file id>/<unix ms>.md` with `path.txt` naming the note.
use crate::files;
use crate::tr;
use serde::Serialize;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

/// The vault's own settings folder (workspace, bookmarks, graph settings).
pub const CONFIG_DIR: &str = ".mymdshare";
/// Folders never listed: version control, dependencies, the vault trash.
const SKIP: [&str; 4] = [".git", "node_modules", ".trash", ".DS_Store"];
/// The most entries a scan returns (a vault opened on a whole drive stays usable).
const LIMIT: usize = 50_000;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    /// Relative to the vault, `/` separated.
    pub path: String,
    pub dir: bool,
    pub size: u64,
    /// Milliseconds since 1970.
    pub mtime: u64,
    pub ctime: u64,
}

fn millis(time: std::io::Result<std::time::SystemTime>) -> u64 {
    time.ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// `root` + a relative vault path; refuses anything that would leave the vault.
pub fn resolve(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let rel = rel.replace('\\', "/");
    let rel = rel.trim_start_matches('/');
    let candidate = Path::new(rel);
    for part in candidate.components() {
        match part {
            Component::Normal(_) | Component::CurDir => {}
            _ => return Err(tr!("볼트 밖의 경로는 쓸 수 없습니다: {rel}", "Paths outside the vault are not allowed: {rel}")),
        }
    }
    if rel.is_empty() {
        return Ok(root.to_path_buf());
    }
    Ok(root.join(candidate))
}

fn relative(root: &Path, path: &Path) -> String {
    path.strip_prefix(root).unwrap_or(path).components().map(|c| c.as_os_str().to_string_lossy().to_string()).collect::<Vec<_>>().join("/")
}

/// Every folder and file of the vault (hidden names skipped, except nothing below them is wanted).
pub fn scan(root: &Path) -> Result<Vec<Entry>, String> {
    if !root.is_dir() {
        return Err(tr!("볼트 폴더가 없습니다: {}", "The vault folder does not exist: {}", root.display()));
    }
    let mut out = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with('.') || SKIP.contains(&name.as_str()) {
                continue;
            }
            let Ok(meta) = entry.metadata() else { continue };
            let path = entry.path();
            let is_dir = meta.is_dir();
            out.push(Entry { path: relative(root, &path), dir: is_dir, size: if is_dir { 0 } else { meta.len() }, mtime: millis(meta.modified()), ctime: millis(meta.created()) });
            if is_dir {
                stack.push(path);
            }
            if out.len() >= LIMIT {
                out.sort_by(|a, b| a.path.cmp(&b.path));
                return Ok(out);
            }
        }
    }
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

pub fn read(root: &Path, rel: &str) -> Result<String, String> {
    files::read_text(&resolve(root, rel)?, |_, _| {})
}

pub fn write(root: &Path, rel: &str, data: &[u8]) -> Result<Entry, String> {
    let path = resolve(root, rel)?;
    files::write_with_progress(&path, data, |_, _| {})?;
    stat(root, rel)
}

pub fn stat(root: &Path, rel: &str) -> Result<Entry, String> {
    let path = resolve(root, rel)?;
    let meta = fs::metadata(&path).map_err(|error| tr!("파일 정보를 읽을 수 없습니다 ({rel}): {error}", "Could not read the file's details ({rel}): {error}"))?;
    Ok(Entry { path: relative(root, &path), dir: meta.is_dir(), size: meta.len(), mtime: millis(meta.modified()), ctime: millis(meta.created()) })
}

pub fn mkdir(root: &Path, rel: &str) -> Result<(), String> {
    let path = resolve(root, rel)?;
    fs::create_dir_all(&path).map_err(|error| tr!("폴더를 만들 수 없습니다 ({rel}): {error}", "Could not create the folder ({rel}): {error}"))
}

/// Renames or moves a file or folder inside the vault; never overwrites (case-only renames are allowed).
pub fn rename(root: &Path, from: &str, to: &str) -> Result<(), String> {
    let source = resolve(root, from)?;
    let target = resolve(root, to)?;
    if !source.exists() {
        return Err(tr!("파일이 없습니다: {from}", "The file does not exist: {from}"));
    }
    let same_file = from.to_lowercase() == to.to_lowercase();
    if target.exists() && !same_file {
        return Err(tr!("같은 이름이 이미 있습니다: {to}", "That name already exists: {to}"));
    }
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    fs::rename(&source, &target).map_err(|error| tr!("이름을 바꿀 수 없습니다 ({from} → {to}): {error}", "Could not rename ({from} → {to}): {error}"))
}

pub fn copy(root: &Path, from: &str, to: &str) -> Result<(), String> {
    let source = resolve(root, from)?;
    let target = resolve(root, to)?;
    if target.exists() {
        return Err(tr!("같은 이름이 이미 있습니다: {to}", "That name already exists: {to}"));
    }
    files::copy_with_progress(&source, &target, |_, _| {}).map(|_| ())
}

/// `mode`: "system" (the system trash), "vault" (`.trash` in the vault) or "permanent".
pub fn delete(root: &Path, rel: &str, mode: &str) -> Result<(), String> {
    let path = resolve(root, rel)?;
    if path == root {
        return Err(tr!("볼트 자체는 지울 수 없습니다", "The vault itself cannot be deleted"));
    }
    if !path.exists() {
        return Ok(());
    }
    let failed = |error: String| tr!("지울 수 없습니다 ({rel}): {error}", "Could not delete ({rel}): {error}");
    match mode {
        "vault" => {
            let trash = root.join(".trash");
            fs::create_dir_all(&trash).map_err(|e| failed(e.to_string()))?;
            let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "item".into());
            let mut target = trash.join(&name);
            let mut n = 1;
            while target.exists() {
                let stem = Path::new(&name).file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
                let ext = Path::new(&name).extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
                target = trash.join(format!("{stem} {n}{ext}"));
                n += 1;
            }
            fs::rename(&path, &target).map_err(|e| failed(e.to_string()))
        }
        "system" => match trash::delete(&path) {
            Ok(()) => Ok(()),
            // No system trash (some Linux desktops, network drives): the vault trash instead.
            Err(_) => delete(root, rel, "vault"),
        },
        _ => {
            if path.is_dir() { fs::remove_dir_all(&path) } else { fs::remove_file(&path) }.map_err(|e| failed(e.to_string()))
        }
    }
}

// ───────────────────────── file recovery (snapshots)

/// FNV-1a, a stable short id for a folder or a path (no new dependency, same on every platform).
pub fn short_id(text: &str) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in text.as_bytes() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

fn recovery_dir(data: &Path, root: &Path, rel: &str) -> PathBuf {
    data.join("recovery").join(short_id(&root.to_string_lossy().to_lowercase())).join(short_id(rel))
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub stamp: u64,
    pub size: u64,
}

fn snapshots_in(dir: &Path) -> Vec<Snapshot> {
    let mut out: Vec<Snapshot> = fs::read_dir(dir)
        .map(|entries| {
            entries
                .flatten()
                .filter_map(|e| {
                    let name = e.file_name().to_string_lossy().to_string();
                    let stamp = name.strip_suffix(".md")?.parse().ok()?;
                    Some(Snapshot { stamp, size: e.metadata().map(|m| m.len()).unwrap_or(0) })
                })
                .collect()
        })
        .unwrap_or_default();
    out.sort_by(|a, b| b.stamp.cmp(&a.stamp));
    out
}

/// Keeps a snapshot of a note unless it equals the newest one; drops snapshots older than `keep_days`.
pub fn snapshot(data: &Path, root: &Path, rel: &str, content: &str, now: u64, keep_days: u64) -> Result<bool, String> {
    let dir = recovery_dir(data, root, rel);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    fs::write(dir.join("path.txt"), rel).map_err(|e| e.to_string())?;
    let list = snapshots_in(&dir);
    let cutoff = now.saturating_sub(keep_days * 86_400_000);
    for old in list.iter().filter(|s| s.stamp < cutoff) {
        let _ = fs::remove_file(dir.join(format!("{}.md", old.stamp)));
    }
    if let Some(newest) = list.iter().find(|s| s.stamp >= cutoff) {
        if fs::read_to_string(dir.join(format!("{}.md", newest.stamp))).ok().as_deref() == Some(content) {
            return Ok(false);
        }
    }
    fs::write(dir.join(format!("{now}.md")), content).map_err(|e| e.to_string())?;
    Ok(true)
}

pub fn snapshots(data: &Path, root: &Path, rel: &str) -> Vec<Snapshot> {
    snapshots_in(&recovery_dir(data, root, rel))
}

pub fn snapshot_text(data: &Path, root: &Path, rel: &str, stamp: u64) -> Result<String, String> {
    fs::read_to_string(recovery_dir(data, root, rel).join(format!("{stamp}.md"))).map_err(|e| e.to_string())
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RecoveredFile {
    pub path: String,
    pub count: usize,
    pub newest: u64,
}

/// Every note of the vault that has snapshots (also deleted ones).
pub fn recovered_files(data: &Path, root: &Path) -> Vec<RecoveredFile> {
    let base = data.join("recovery").join(short_id(&root.to_string_lossy().to_lowercase()));
    let mut out: Vec<RecoveredFile> = fs::read_dir(base)
        .map(|entries| {
            entries
                .flatten()
                .filter_map(|e| {
                    let path = fs::read_to_string(e.path().join("path.txt")).ok()?;
                    let list = snapshots_in(&e.path());
                    let newest = list.first()?.stamp;
                    Some(RecoveredFile { path, count: list.len(), newest })
                })
                .collect()
        })
        .unwrap_or_default();
    out.sort_by(|a, b| b.newest.cmp(&a.newest));
    out
}

pub fn clear_snapshots(data: &Path, root: &Path) -> Result<(), String> {
    let base = data.join("recovery").join(short_id(&root.to_string_lossy().to_lowercase()));
    if base.exists() {
        fs::remove_dir_all(base).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolve_refuses_paths_outside_the_vault() {
        let root = Path::new("/vault");
        assert!(resolve(root, "../x.md").is_err());
        assert!(resolve(root, "a/../../x.md").is_err());
        assert_eq!(resolve(root, "a/b.md").unwrap(), root.join("a/b.md"));
        assert_eq!(resolve(root, "a\\b.md").unwrap(), root.join("a/b.md"));
    }

    #[test]
    fn scan_lists_notes_and_skips_hidden_folders() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir_all(root.join("Notes/Sub")).unwrap();
        fs::create_dir_all(root.join(".mymdshare")).unwrap();
        fs::create_dir_all(root.join(".trash")).unwrap();
        fs::write(root.join("Notes/Sub/a.md"), "# A").unwrap();
        fs::write(root.join("b.md"), "B").unwrap();
        fs::write(root.join(".mymdshare/workspace.json"), "{}").unwrap();
        let paths: Vec<String> = scan(root).unwrap().into_iter().map(|e| e.path).collect();
        assert_eq!(paths, vec!["Notes", "Notes/Sub", "Notes/Sub/a.md", "b.md"]);
    }

    #[test]
    fn write_read_rename_delete() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        write(root, "x/y.md", "héllo".as_bytes()).unwrap();
        assert_eq!(read(root, "x/y.md").unwrap(), "héllo");
        rename(root, "x/y.md", "z.md").unwrap();
        assert!(rename(root, "missing.md", "q.md").is_err());
        write(root, "w.md", b"w").unwrap();
        assert!(rename(root, "z.md", "w.md").is_err(), "never overwrites");
        delete(root, "z.md", "vault").unwrap();
        assert!(root.join(".trash/z.md").is_file());
        write(root, "z.md", b"again").unwrap();
        delete(root, "z.md", "vault").unwrap();
        assert!(root.join(".trash/z 1.md").is_file());
        delete(root, "w.md", "permanent").unwrap();
        assert!(!root.join("w.md").exists());
        assert!(delete(root, "", "permanent").is_err());
    }

    #[test]
    fn snapshots_skip_duplicates_and_expire() {
        let data = tempfile::tempdir().unwrap();
        let root = Path::new("/v");
        assert!(snapshot(data.path(), root, "a.md", "one", 1_000, 7).unwrap());
        assert!(!snapshot(data.path(), root, "a.md", "one", 2_000, 7).unwrap());
        assert!(snapshot(data.path(), root, "a.md", "two", 3_000, 7).unwrap());
        let list = snapshots(data.path(), root, "a.md");
        assert_eq!(list.iter().map(|s| s.stamp).collect::<Vec<_>>(), vec![3_000, 1_000]);
        assert_eq!(snapshot_text(data.path(), root, "a.md", 1_000).unwrap(), "one");
        // 8 days later the old ones go.
        let later = 3_000 + 8 * 86_400_000;
        snapshot(data.path(), root, "a.md", "three", later, 7).unwrap();
        assert_eq!(snapshots(data.path(), root, "a.md").len(), 1);
        let files = recovered_files(data.path(), root);
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].path, "a.md");
    }
}
