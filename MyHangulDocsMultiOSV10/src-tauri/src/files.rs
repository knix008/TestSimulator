//! File reading, writing and copying in chunks, reporting progress so the UI
//! can show a progress window for large files. Writes are atomic: the data goes
//! to a temporary file next to the target, which then replaces it.
use crate::tr;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

pub const CHUNK: usize = 1 << 20;

/// Extensions the app opens from the command line ("Open with", a double-click): what the engine reads.
pub const DOCUMENT_EXTENSIONS: [&str; 22] = [
    "hwp", "hwpx", "hwt", "hwtx", "hml", "docx", "docm", "dotx", "odt", "ott", "rtf", "html", "htm", "xhtml", "md", "markdown", "txt", "text", "csv", "tsv", "pdf", "epub",
];

/// "%EA%B0%80.hwp" → "가.hwp"
pub fn decode_uri(text: &str) -> Option<String> {
    let mut out = Vec::with_capacity(text.len());
    let mut bytes = text.bytes();
    while let Some(b) = bytes.next() {
        out.push(if b != b'%' { b } else { (bytes.next().and_then(|h| (h as char).to_digit(16))? * 16 + bytes.next().and_then(|l| (l as char).to_digit(16))?) as u8 });
    }
    String::from_utf8(out).ok()
}

/// Test hook: `MYHANGULDOCS_IO_DELAY_MS` slows every chunk so the progress window can be checked.
fn chunk_delay() -> Option<Duration> {
    std::env::var("MYHANGULDOCS_IO_DELAY_MS").ok()?.parse().ok().filter(|ms| *ms > 0).map(Duration::from_millis)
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

/// Opens a file with the program the system associates with it.
/// `MYHANGULDOCS_NO_OPEN` (tests) skips launching the program.
pub fn open_with_system(path: &Path) -> Result<(), String> {
    if let Some(log) = std::env::var_os("MYHANGULDOCS_OPEN_LOG") {
        // Tests: record what would be opened instead of starting a program.
        let line = format!("{}\n", path.display());
        return fs::OpenOptions::new().create(true).append(true).open(log).and_then(|mut file| file.write_all(line.as_bytes())).map_err(|error| error.to_string());
    }
    if std::env::var_os("MYHANGULDOCS_NO_OPEN").is_some() {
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

/// Documents among command-line arguments (double-clicked files, "Open with").
pub fn document_files<I: IntoIterator<Item = String>>(args: I) -> Vec<PathBuf> {
    args.into_iter()
        .filter(|arg| !arg.starts_with('-'))
        .map(PathBuf::from)
        .filter(|path| is_document_file(path) && path.is_file())
        .collect()
}

pub fn is_document_file(path: &Path) -> bool {
    path.extension()
        .map(|extension| extension.to_string_lossy().to_lowercase())
        .is_some_and(|extension| DOCUMENT_EXTENSIONS.contains(&extension.as_str()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_is_written_is_read_and_steps_are_told() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("nested").join("문서.hwp");
        let data = "한글 board ".repeat(300_000).into_bytes();
        let mut steps = Vec::new();
        write_with_progress(&path, &data, |done, total| steps.push((done, total))).unwrap();
        assert_eq!(steps.first(), Some(&(0, data.len() as u64)));
        assert_eq!(steps.last(), Some(&(data.len() as u64, data.len() as u64)));
        assert!(steps.len() > 2, "large writes report several steps");
        assert_eq!(read_with_progress(&path, |_, _| {}).unwrap(), data);
        write_with_progress(&path, b"two", |_, _| {}).unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"two");
        assert_eq!(fs::read_dir(path.parent().unwrap()).unwrap().count(), 1, "no temporary file stays");
        assert!(read_with_progress(&dir.path().join("missing.hwp"), |_, _| {}).is_err());
    }

    #[test]
    fn document_files_keeps_existing_documents_only() {
        let dir = tempfile::tempdir().unwrap();
        let plan = dir.path().join("plan.HWP");
        let other = dir.path().join("notes.exe");
        fs::write(&plan, "x").unwrap();
        fs::write(&other, "x").unwrap();
        let args = ["MyHangulDocs.exe".to_string(), "--flag".into(), plan.to_string_lossy().into(), other.to_string_lossy().into(), dir.path().join("gone.hwpx").to_string_lossy().into()];
        assert_eq!(document_files(args), vec![plan]);
    }

    #[test]
    fn paths_arrive_as_they_were_sent() {
        assert_eq!(decode_uri("C%3A%5C%EA%B0%80%20b.hwp").as_deref(), Some("C:\\가 b.hwp"));
        assert_eq!(decode_uri("a%zz"), None);
    }
}
