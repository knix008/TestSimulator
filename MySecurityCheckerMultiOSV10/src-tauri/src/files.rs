//! Files of the desktop program: attachments saved and read, exports. Writes are atomic: the data
//! goes to a temporary file next to the target, which then replaces it.
use crate::tr;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

pub fn read(path: &Path) -> Result<Vec<u8>, String> {
    fs::read(path).map_err(|error| tr!("파일을 읽을 수 없습니다 ({}): {error}", "The file could not be read ({}): {error}", path.display()))
}

fn temporary_path(path: &Path) -> PathBuf {
    let name = path.file_name().map(|name| name.to_string_lossy().to_string()).unwrap_or_else(|| "file".into());
    path.with_file_name(format!(".{name}.{}.tmp", std::process::id()))
}

pub fn write(path: &Path, data: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent().filter(|parent| !parent.as_os_str().is_empty()) {
        fs::create_dir_all(parent).map_err(|error| tr!("폴더를 만들 수 없습니다 ({}): {error}", "Could not create the folder ({}): {error}", parent.display()))?;
    }
    let temporary = temporary_path(path);
    let result = (|| {
        let mut file = fs::File::create(&temporary)?;
        file.write_all(data)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&temporary, path)
    })();
    result.map_err(|error: std::io::Error| {
        let _ = fs::remove_file(&temporary);
        tr!("파일을 쓸 수 없습니다 ({}): {error}", "The file could not be written ({}): {error}", path.display())
    })
}

/// Opens a file or an address with the program the system has for it.
pub fn open_with_system(path: &Path) -> Result<(), String> {
    if let Some(log) = std::env::var_os("MYSECCHECK_OPEN_LOG") {
        // Tests: record what would be opened instead of starting a program.
        let line = format!("{}\n", path.display());
        return fs::OpenOptions::new().create(true).append(true).open(log).and_then(|mut file| file.write_all(line.as_bytes())).map_err(|error| error.to_string());
    }
    #[cfg(windows)]
    let result = std::process::Command::new("explorer.exe").arg(path).spawn();
    #[cfg(target_os = "macos")]
    let result = std::process::Command::new("open").arg(path).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let result = std::process::Command::new("xdg-open").arg(path).spawn();
    result.map(|_| ()).map_err(|error| tr!("열 프로그램을 실행할 수 없습니다 ({}): {error}", "Could not start a program for it ({}): {error}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_written_is_read_back_and_nothing_else_is_left() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("new").join("첨부.bin");
        write(&path, b"one").unwrap();
        write(&path, b"two").unwrap();
        assert_eq!(read(&path).unwrap(), b"two");
        assert_eq!(fs::read_dir(path.parent().unwrap()).unwrap().count(), 1);
        assert!(read(&dir.path().join("missing")).is_err());
    }
}
