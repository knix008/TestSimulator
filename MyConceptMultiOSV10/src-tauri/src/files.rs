//! File reading, writing and copying in chunks, reporting progress so the UI
//! can show a progress window for large files. Writes are atomic: the data goes
//! to a temporary file next to the target, which then replaces it.
use crate::tr;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

pub const CHUNK: usize = 1 << 20;

/// Extensions the app opens from the command line: workspaces, page templates and the
/// documents it imports (Markdown, text, HTML, CSV).
pub const DIAGRAM_EXTENSIONS: [&str; 8] = ["myconcept", "mctpl", "md", "markdown", "txt", "html", "htm", "csv"];

/// Test hook: `MYCONCEPT_IO_DELAY_MS` slows every chunk so the progress window can be checked.
fn chunk_delay() -> Option<Duration> {
    std::env::var("MYCONCEPT_IO_DELAY_MS").ok()?.parse().ok().filter(|ms| *ms > 0).map(Duration::from_millis)
}

fn pause() {
    if let Some(delay) = chunk_delay() {
        std::thread::sleep(delay);
    }
}

pub fn read_with_progress(path: &Path, mut progress: impl FnMut(u64, u64)) -> Result<Vec<u8>, String> {
    let mut file = File::open(path).map_err(|error| tr!("파일을 열 수 없습니다 ({}): {error}", "Could not open the file ({}): {error}", path.display()))?;
    let total = file.metadata().map(|meta| meta.len()).unwrap_or(0);
    let mut data = Vec::with_capacity(total as usize);
    let mut buffer = vec![0u8; CHUNK];
    progress(0, total);
    loop {
        let read = file.read(&mut buffer).map_err(|error| tr!("파일 읽기 실패 ({}): {error}", "Reading the file failed ({}): {error}", path.display()))?;
        if read == 0 {
            break;
        }
        data.extend_from_slice(&buffer[..read]);
        progress(data.len() as u64, total.max(data.len() as u64));
        pause();
    }
    Ok(data)
}

pub fn read_text(path: &Path, progress: impl FnMut(u64, u64)) -> Result<String, String> {
    let bytes = read_with_progress(path, progress)?;
    // Accept a UTF-8 byte-order mark (files saved by some editors).
    let bytes = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).map(<[u8]>::to_vec).unwrap_or(bytes);
    String::from_utf8(bytes).map_err(|_| tr!("UTF-8 텍스트 파일이 아닙니다: {}", "The file is not UTF-8 text: {}", path.display()))
}

fn temporary_path(path: &Path) -> PathBuf {
    let name = path.file_name().map(|name| name.to_string_lossy().to_string()).unwrap_or_else(|| "file".into());
    path.with_file_name(format!(".{name}.{}.tmp", std::process::id()))
}

/// Writes `data` to `path` atomically, in chunks.
pub fn write_with_progress(path: &Path, data: &[u8], mut progress: impl FnMut(u64, u64)) -> Result<(), String> {
    if let Some(parent) = path.parent().filter(|parent| !parent.as_os_str().is_empty()) {
        fs::create_dir_all(parent).map_err(|error| tr!("폴더를 만들 수 없습니다 ({}): {error}", "Could not create the folder ({}): {error}", parent.display()))?;
    }
    let temporary = temporary_path(path);
    let result = (|| {
        let mut file = File::create(&temporary).map_err(|error| tr!("파일을 만들 수 없습니다 ({}): {error}", "Could not create the file ({}): {error}", path.display()))?;
        let total = data.len() as u64;
        progress(0, total);
        let mut written = 0u64;
        for chunk in data.chunks(CHUNK) {
            file.write_all(chunk).map_err(|error| tr!("파일 쓰기 실패 ({}): {error}", "Writing the file failed ({}): {error}", path.display()))?;
            written += chunk.len() as u64;
            progress(written, total);
            pause();
        }
        file.sync_all().map_err(|error| tr!("파일 쓰기 실패 ({}): {error}", "Writing the file failed ({}): {error}", path.display()))?;
        drop(file);
        fs::rename(&temporary, path).map_err(|error| tr!("파일을 바꿀 수 없습니다 ({}): {error}", "Could not replace the file ({}): {error}", path.display()))
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result
}

/// Copies `from` to `to` in chunks (used for background images, which may be very large).
pub fn copy_with_progress(from: &Path, to: &Path, mut progress: impl FnMut(u64, u64)) -> Result<u64, String> {
    let mut source = File::open(from).map_err(|error| tr!("파일을 열 수 없습니다 ({}): {error}", "Could not open the file ({}): {error}", from.display()))?;
    let total = source.metadata().map(|meta| meta.len()).unwrap_or(0);
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent).map_err(|error| tr!("폴더를 만들 수 없습니다 ({}): {error}", "Could not create the folder ({}): {error}", parent.display()))?;
    }
    let temporary = temporary_path(to);
    let result = (|| {
        let mut target = File::create(&temporary).map_err(|error| tr!("파일을 만들 수 없습니다 ({}): {error}", "Could not create the file ({}): {error}", to.display()))?;
        let mut buffer = vec![0u8; CHUNK];
        let mut copied = 0u64;
        progress(0, total);
        loop {
            let read = source.read(&mut buffer).map_err(|error| tr!("파일 읽기 실패 ({}): {error}", "Reading the file failed ({}): {error}", from.display()))?;
            if read == 0 {
                break;
            }
            target.write_all(&buffer[..read]).map_err(|error| tr!("파일 쓰기 실패 ({}): {error}", "Writing the file failed ({}): {error}", to.display()))?;
            copied += read as u64;
            progress(copied, total.max(copied));
            pause();
        }
        drop(target);
        fs::rename(&temporary, to).map_err(|error| tr!("파일을 바꿀 수 없습니다 ({}): {error}", "Could not replace the file ({}): {error}", to.display()))?;
        Ok(copied)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result
}

/// Opens a file with the program the system associates with it.
/// `MYCONCEPT_NO_OPEN` (tests) skips launching the program.
pub fn open_with_system(path: &Path) -> Result<(), String> {
    if let Some(log) = std::env::var_os("MYCONCEPT_OPEN_LOG") {
        // Tests: record what would be opened instead of starting a program.
        let line = format!("{}\n", path.display());
        return fs::OpenOptions::new().create(true).append(true).open(log).and_then(|mut file| file.write_all(line.as_bytes())).map_err(|error| error.to_string());
    }
    if std::env::var_os("MYCONCEPT_NO_OPEN").is_some() {
        return Ok(());
    }
    #[cfg(windows)]
    let result = std::process::Command::new("explorer.exe").arg(path).spawn();
    #[cfg(target_os = "macos")]
    let result = std::process::Command::new("open").arg(path).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let result = std::process::Command::new("xdg-open").arg(path).spawn();
    result.map(|_| ()).map_err(|error| tr!("파일을 열 프로그램을 실행할 수 없습니다 ({}): {error}", "Could not start a program for the file ({}): {error}", path.display()))
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    pub path: PathBuf,
    pub size: u64,
    /// Seconds since 1970.
    pub modified: u64,
}

fn backup_dir(path: &Path) -> PathBuf {
    path.parent().unwrap_or(Path::new(".")).join("backups")
}

fn seconds(time: std::time::SystemTime) -> u64 {
    time.duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// Copies `path` into backups/ when its newest backup is older than `minutes`; keeps the newest `keep`.
pub fn backup_if_older(path: &Path, minutes: u64, keep: usize) -> Result<Option<PathBuf>, String> {
    if !path.is_file() {
        return Ok(None);
    }
    let now = seconds(std::time::SystemTime::now());
    let newest = list_backups(path).first().map(|b| b.modified).unwrap_or(0);
    if now.saturating_sub(newest) < minutes * 60 {
        return Ok(None);
    }
    let dir = backup_dir(path);
    fs::create_dir_all(&dir).map_err(|error| tr!("백업 폴더를 만들 수 없습니다: {error}", "Could not create the backup folder: {error}"))?;
    let stem = path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "workspace".into());
    let extension = path.extension().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "myconcept".into());
    let target = dir.join(format!("{stem}-{now}.{extension}"));
    fs::copy(path, &target).map_err(|error| tr!("백업하지 못했습니다: {error}", "The backup failed: {error}"))?;
    for old in list_backups(path).into_iter().skip(keep.max(1)) {
        let _ = fs::remove_file(old.path);
    }
    Ok(Some(target))
}

/// Writes `content` as a new backup of `path` (backups/<stem>-<time>.<ext>); keeps the newest `keep`.
pub fn write_backup(path: &Path, content: &[u8], keep: usize) -> Result<PathBuf, String> {
    let dir = backup_dir(path);
    fs::create_dir_all(&dir).map_err(|error| tr!("백업 폴더를 만들 수 없습니다: {error}", "Could not create the backup folder: {error}"))?;
    let stem = path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "workspace".into());
    let extension = path.extension().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "myconcept".into());
    let mut stamp = seconds(std::time::SystemTime::now());
    let mut target = dir.join(format!("{stem}-{stamp}.{extension}"));
    while target.exists() {
        stamp += 1;
        target = dir.join(format!("{stem}-{stamp}.{extension}"));
    }
    write_with_progress(&target, content, |_, _| {})?;
    for old in list_backups(path).into_iter().skip(keep.max(1)) {
        let _ = fs::remove_file(old.path);
    }
    Ok(target)
}

/// Backups of `path` (backups/<stem>-<time>.<ext>), newest first.
pub fn list_backups(path: &Path) -> Vec<BackupInfo> {
    let stem = path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    let mut list: Vec<BackupInfo> = fs::read_dir(backup_dir(path))
        .into_iter()
        .flatten()
        .flatten()
        .filter(|entry| entry.file_name().to_string_lossy().starts_with(&format!("{stem}-")))
        .filter_map(|entry| {
            let meta = entry.metadata().ok()?;
            Some(BackupInfo { path: entry.path(), size: meta.len(), modified: meta.modified().map(seconds).unwrap_or(0) })
        })
        .collect();
    list.sort_by(|a, b| b.modified.cmp(&a.modified).then_with(|| b.path.cmp(&a.path)));
    list
}

/// Project files among command-line arguments (double-clicked files, "Open with").
pub fn diagram_files<I: IntoIterator<Item = String>>(args: I) -> Vec<PathBuf> {
    args.into_iter()
        .filter(|arg| !arg.starts_with('-'))
        .map(PathBuf::from)
        .filter(|path| is_diagram_file(path) && path.is_file())
        .collect()
}

pub fn is_diagram_file(path: &Path) -> bool {
    path.extension()
        .map(|extension| extension.to_string_lossy().to_lowercase())
        .is_some_and(|extension| DIAGRAM_EXTENSIONS.contains(&extension.as_str()))
}

/// Files below `dir` (recursively) with one of `extensions`; hidden folders, build output and
/// dependency folders are skipped. At most `limit` paths, sorted.
pub fn list_files(dir: &Path, extensions: &[String], limit: usize) -> Vec<PathBuf> {
    const SKIP: [&str; 9] = ["node_modules", "target", "build", "dist", "bin", "obj", "out", "__pycache__", "venv"];
    let wanted: Vec<String> = extensions.iter().map(|e| e.to_lowercase()).collect();
    let mut out = Vec::new();
    let mut stack = vec![dir.to_path_buf()];
    while let Some(current) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&current) else { continue };
        for entry in entries.flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            if path.is_dir() {
                if !name.starts_with('.') && !SKIP.contains(&name.as_str()) { stack.push(path); }
            } else if path.extension().map(|e| e.to_string_lossy().to_lowercase()).is_some_and(|e| wanted.contains(&e)) {
                out.push(path);
                if out.len() >= limit { out.sort(); return out; }
            }
        }
    }
    out.sort();
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn list_files_finds_sources_and_skips_build_folders() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("src/model")).unwrap();
        std::fs::create_dir_all(dir.path().join("node_modules/x")).unwrap();
        std::fs::write(dir.path().join("src/model/A.java"), "class A {}").unwrap();
        std::fs::write(dir.path().join("src/B.JAVA"), "class B {}").unwrap();
        std::fs::write(dir.path().join("src/readme.md"), "").unwrap();
        std::fs::write(dir.path().join("node_modules/x/C.java"), "").unwrap();
        let found = list_files(dir.path(), &["java".to_string()], 100);
        assert_eq!(found.len(), 2);
        assert!(found.iter().all(|p| !p.to_string_lossy().contains("node_modules")));
    }

    #[test]
    fn write_then_read_round_trips_and_reports_progress() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("nested").join("plan.myconcept");
        let data = "한글 board ".repeat(300_000);
        let mut steps = Vec::new();
        write_with_progress(&path, data.as_bytes(), |done, total| steps.push((done, total))).unwrap();
        assert_eq!(steps.first(), Some(&(0, data.len() as u64)));
        assert_eq!(steps.last(), Some(&(data.len() as u64, data.len() as u64)));
        assert!(steps.len() > 2, "large writes report several steps");
        let mut reads = 0;
        assert_eq!(read_text(&path, |_, _| reads += 1).unwrap(), data);
        assert!(reads > 2);
    }

    #[test]
    fn atomic_write_leaves_no_temporary_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.myconcept");
        write_with_progress(&path, b"one", |_, _| {}).unwrap();
        write_with_progress(&path, b"two", |_, _| {}).unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"two");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn read_strips_utf8_bom() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("bom.json");
        fs::write(&path, [0xEF, 0xBB, 0xBF, b'{', b'}']).unwrap();
        assert_eq!(read_text(&path, |_, _| {}).unwrap(), "{}");
    }

    #[test]
    fn read_rejects_binary_and_missing_files() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("bin.myconcept");
        fs::write(&path, [0xff, 0xfe, 0x00, 0xc3]).unwrap();
        assert!(read_text(&path, |_, _| {}).is_err());
        assert!(read_text(&dir.path().join("missing.myconcept"), |_, _| {}).is_err());
    }

    #[test]
    fn copy_reports_total_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let from = dir.path().join("big.png");
        fs::write(&from, vec![7u8; CHUNK * 3 + 5]).unwrap();
        let to = dir.path().join("copy").join("bg.png");
        let mut last = (0, 0);
        let copied = copy_with_progress(&from, &to, |done, total| last = (done, total)).unwrap();
        assert_eq!(copied, (CHUNK * 3 + 5) as u64);
        assert_eq!(last, (copied, copied));
        assert_eq!(fs::read(&to).unwrap().len(), CHUNK * 3 + 5);
    }

    #[test]
    fn backups_are_made_once_per_interval_and_pruned() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("workspace.myconcept");
        assert_eq!(backup_if_older(&path, 10, 3).unwrap(), None);
        fs::write(&path, "{}").unwrap();
        let first = backup_if_older(&path, 10, 3).unwrap();
        assert!(first.is_some());
        assert_eq!(backup_if_older(&path, 10, 3).unwrap(), None);
        assert_eq!(list_backups(&path).len(), 1);
    }

    #[test]
    fn diagram_files_keeps_existing_projects_only() {
        let dir = tempfile::tempdir().unwrap();
        let plan = dir.path().join("plan.MYCONCEPT");
        let text = dir.path().join("photo.png");
        fs::write(&plan, "{}").unwrap();
        fs::write(&text, "x").unwrap();
        let args = vec![
            "MyConcept.exe".to_string(),
            "--flag".to_string(),
            plan.to_string_lossy().to_string(),
            text.to_string_lossy().to_string(),
            dir.path().join("gone.myconcept").to_string_lossy().to_string(),
        ];
        assert_eq!(diagram_files(args), vec![plan]);
    }
}
