//! File reading, writing and copying in chunks, reporting progress so the UI
//! can show a progress window for large files. Writes are atomic: the data goes
//! to a temporary file next to the target, which then replaces it.
use crate::tr;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

pub const CHUNK: usize = 1 << 20;

/// Extensions the app opens from the command line (double-click, "Open with"): projects, templates
/// and packages (a project with its media).
pub const PROJECT_EXTENSIONS: [&str; 3] = ["myvideo", "myvideot", "myvideoz"];

/// Test hook: `MYVIDEOEDITOR_IO_DELAY_MS` slows every chunk so the progress window can be checked.
fn chunk_delay() -> Option<Duration> {
    std::env::var("MYVIDEOEDITOR_IO_DELAY_MS").ok()?.parse().ok().filter(|ms| *ms > 0).map(Duration::from_millis)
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

/// Copies `from` to `to` in chunks (background images, which may be very large).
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
/// `MYVIDEOEDITOR_NO_OPEN` (tests) skips launching the program.
pub fn open_with_system(path: &Path) -> Result<(), String> {
    if let Some(log) = std::env::var_os("MYVIDEOEDITOR_OPEN_LOG") {
        // Tests: record what would be opened instead of starting a program.
        let line = format!("{}\n", path.display());
        return fs::OpenOptions::new().create(true).append(true).open(log).and_then(|mut file| file.write_all(line.as_bytes())).map_err(|error| error.to_string());
    }
    if std::env::var_os("MYVIDEOEDITOR_NO_OPEN").is_some() {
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

/// Shows `path` selected in the system's file manager (on Linux: opens its folder).
/// The same test hooks as open_with_system.
pub fn reveal_in_folder(path: &Path) -> Result<(), String> {
    if std::env::var_os("MYVIDEOEDITOR_OPEN_LOG").is_some() || std::env::var_os("MYVIDEOEDITOR_NO_OPEN").is_some() {
        return open_with_system(path);
    }
    #[cfg(windows)]
    let result = {
        use std::os::windows::process::CommandExt;
        // explorer wants the quotes around the path only, after the comma.
        std::process::Command::new("explorer.exe").raw_arg(format!("/select,\"{}\"", path.display())).spawn()
    };
    #[cfg(target_os = "macos")]
    let result = std::process::Command::new("open").arg("-R").arg(path).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let result = std::process::Command::new("xdg-open").arg(path.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(path)).spawn();
    result.map(|_| ()).map_err(|error| tr!("파일 관리자를 열 수 없습니다 ({}): {error}", "Could not open the file manager ({}): {error}", path.display()))
}

/// Project files among command-line arguments (double-clicked files, "Open with").
pub fn project_files<I: IntoIterator<Item = String>>(args: I) -> Vec<PathBuf> {
    args.into_iter()
        .filter(|arg| !arg.starts_with('-'))
        .map(PathBuf::from)
        .filter(|path| is_project_file(path) && path.is_file())
        .collect()
}

pub fn is_project_file(path: &Path) -> bool {
    path.extension()
        .map(|extension| extension.to_string_lossy().to_lowercase())
        .is_some_and(|extension| PROJECT_EXTENSIONS.contains(&extension.as_str()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn write_then_read_round_trips_and_reports_progress() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("nested").join("plan.myvideo");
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
        let path = dir.path().join("a.myvideo");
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
        let path = dir.path().join("bin.myvideo");
        fs::write(&path, [0xff, 0xfe, 0x00, 0xc3]).unwrap();
        assert!(read_text(&path, |_, _| {}).is_err());
        assert!(read_text(&dir.path().join("missing.myvideo"), |_, _| {}).is_err());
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
    fn project_files_keeps_existing_projects_only() {
        let dir = tempfile::tempdir().unwrap();
        let plan = dir.path().join("plan.MYVIDEO");
        let text = dir.path().join("notes.txt");
        fs::write(&plan, "{}").unwrap();
        fs::write(&text, "x").unwrap();
        let args = vec![
            "MyVideoEditor.exe".to_string(),
            dir.path().join("old.json").to_string_lossy().to_string(),
            "--flag".to_string(),
            plan.to_string_lossy().to_string(),
            text.to_string_lossy().to_string(),
            dir.path().join("gone.myvideo").to_string_lossy().to_string(),
        ];
        assert_eq!(project_files(args), vec![plan]);
    }
}
