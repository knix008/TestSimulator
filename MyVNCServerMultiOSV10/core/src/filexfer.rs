//! File transfer (the Tight file transfer messages, plus rename and delete): the viewer sees
//! slash-separated paths. On Windows "/" lists the drives and "/C:/Users" is C:\Users. With a
//! shared folder set, paths are inside that folder and cannot leave it.

use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

pub const CHUNK: usize = 8192;

#[derive(Debug, Clone, PartialEq)]
pub struct Entry {
    pub name: String,
    /// None for folders.
    pub size: Option<u64>,
    pub modified: u32,
}

pub struct Download {
    pub file: File,
    pub name: String,
    pub total: u64,
    pub done: u64,
}

pub struct Upload {
    pub file: File,
    pub path: PathBuf,
    pub name: String,
    pub done: u64,
}

pub struct FileTransfer {
    root: Option<PathBuf>,
    pub download: Option<Download>,
    pub upload: Option<Upload>,
}

fn modified(meta: &fs::Metadata) -> u32 {
    meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_secs() as u32).unwrap_or(0)
}

impl FileTransfer {
    pub fn new(root: &str) -> FileTransfer {
        let root = root.trim();
        FileTransfer { root: (!root.is_empty()).then(|| PathBuf::from(root)), download: None, upload: None }
    }

    /// A viewer path → a path on this computer. None for "/" on Windows without a shared folder (the drive list).
    pub fn resolve(&self, vpath: &str) -> Result<Option<PathBuf>, String> {
        let clean = vpath.replace('\\', "/");
        let parts: Vec<&str> = clean.split('/').filter(|p| !p.is_empty() && *p != ".").collect();
        if parts.contains(&"..") {
            return Err("\"..\" is not allowed in paths".into());
        }
        if let Some(root) = &self.root {
            let mut p = root.clone();
            for part in parts {
                p.push(part);
            }
            // Stay inside the shared folder.
            if p.components().any(|c| matches!(c, Component::ParentDir)) {
                return Err("outside the shared folder".into());
            }
            return Ok(Some(p));
        }
        if cfg!(windows) {
            if parts.is_empty() {
                return Ok(None);
            }
            let mut p = PathBuf::from(format!("{}\\", parts[0]));
            for part in &parts[1..] {
                p.push(part);
            }
            Ok(Some(p))
        } else {
            let mut p = PathBuf::from("/");
            for part in parts {
                p.push(part);
            }
            Ok(Some(p))
        }
    }

    pub fn list(&self, vpath: &str, dirs_only: bool) -> Result<Vec<Entry>, String> {
        let Some(path) = self.resolve(vpath)? else {
            return Ok(drives());
        };
        let mut out = Vec::new();
        for item in fs::read_dir(&path).map_err(|e| e.to_string())? {
            let Ok(item) = item else { continue };
            let Ok(meta) = item.metadata() else { continue };
            if dirs_only && !meta.is_dir() {
                continue;
            }
            out.push(Entry { name: item.file_name().to_string_lossy().into_owned(), size: if meta.is_dir() { None } else { Some(meta.len()) }, modified: modified(&meta) });
        }
        out.sort_by(|a, b| (a.size.is_some(), a.name.to_lowercase()).cmp(&(b.size.is_some(), b.name.to_lowercase())));
        Ok(out)
    }

    pub fn start_download(&mut self, vpath: &str, position: u64) -> Result<(), String> {
        let path = self.resolve(vpath)?.ok_or("not a file")?;
        let mut file = File::open(&path).map_err(|e| e.to_string())?;
        let total = file.metadata().map_err(|e| e.to_string())?.len();
        file.seek(SeekFrom::Start(position.min(total))).map_err(|e| e.to_string())?;
        let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        self.download = Some(Download { file, name, total, done: position.min(total) });
        Ok(())
    }

    /// The next piece of the download; empty at the end (then the modification time follows).
    pub fn next_chunk(&mut self) -> Result<Vec<u8>, String> {
        let d = self.download.as_mut().ok_or("no download")?;
        let mut buf = vec![0u8; CHUNK];
        let n = d.file.read(&mut buf).map_err(|e| e.to_string())?;
        buf.truncate(n);
        d.done += n as u64;
        Ok(buf)
    }

    pub fn download_mtime(&self) -> u32 {
        self.download.as_ref().and_then(|d| d.file.metadata().ok()).map(|m| modified(&m)).unwrap_or(0)
    }

    pub fn start_upload(&mut self, vpath: &str, position: u64) -> Result<(), String> {
        let path = self.resolve(vpath)?.ok_or("not a file")?;
        let mut file = if position > 0 { fs::OpenOptions::new().write(true).open(&path) } else { File::create(&path) }.map_err(|e| e.to_string())?;
        if position > 0 {
            file.seek(SeekFrom::Start(position)).map_err(|e| e.to_string())?;
        }
        let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        self.upload = Some(Upload { file, path, name, done: position });
        Ok(())
    }

    pub fn write_chunk(&mut self, data: &[u8]) -> Result<(), String> {
        let u = self.upload.as_mut().ok_or("no upload")?;
        u.file.write_all(data).map_err(|e| e.to_string())?;
        u.done += data.len() as u64;
        Ok(())
    }

    /// Ends the upload and sets the file's time.
    pub fn finish_upload(&mut self, mtime: u32) -> Option<Upload> {
        let u = self.upload.take()?;
        let _ = u.file.sync_all();
        if mtime > 0 {
            let t = UNIX_EPOCH + std::time::Duration::from_secs(mtime as u64);
            let _ = u.file.set_modified(t);
        }
        Some(u)
    }

    /// An upload that failed: the half-written file is removed.
    pub fn abort_upload(&mut self) {
        if let Some(u) = self.upload.take() {
            drop(u.file);
            let _ = fs::remove_file(&u.path);
        }
    }

    pub fn create_dir(&self, vpath: &str) -> Result<(), String> {
        let path = self.resolve(vpath)?.ok_or("not a folder")?;
        fs::create_dir_all(path).map_err(|e| e.to_string())
    }

    pub fn rename(&self, from: &str, to: &str) -> Result<(), String> {
        let a = self.resolve(from)?.ok_or("cannot rename a drive")?;
        let b = self.resolve(to)?.ok_or("cannot rename to a drive")?;
        fs::rename(a, b).map_err(|e| e.to_string())
    }

    pub fn delete(&self, vpath: &str) -> Result<(), String> {
        let path = self.resolve(vpath)?.ok_or("cannot delete a drive")?;
        if self.root.as_ref().map(|r| r == &path).unwrap_or(false) {
            return Err("cannot delete the shared folder".into());
        }
        let meta = fs::metadata(&path).map_err(|e| e.to_string())?;
        if meta.is_dir() {
            fs::remove_dir_all(&path)
        } else {
            fs::remove_file(&path)
        }
        .map_err(|e| e.to_string())
    }
}

/// Windows drives as folder entries ("C:").
fn drives() -> Vec<Entry> {
    let mut out = Vec::new();
    for letter in b'A'..=b'Z' {
        let root = format!("{}:\\", letter as char);
        if Path::new(&root).exists() {
            out.push(Entry { name: format!("{}:", letter as char), size: None, modified: 0 });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stays_inside_the_shared_folder() {
        let dir = tempfile::tempdir().unwrap();
        let ft = FileTransfer::new(dir.path().to_str().unwrap());
        assert!(ft.resolve("/../x").is_err());
        assert_eq!(ft.resolve("/a/b").unwrap().unwrap(), dir.path().join("a").join("b"));
    }

    #[test]
    fn upload_download_list_rename_delete() {
        let dir = tempfile::tempdir().unwrap();
        let mut ft = FileTransfer::new(dir.path().to_str().unwrap());
        ft.create_dir("/sub").unwrap();
        ft.start_upload("/sub/a.txt", 0).unwrap();
        ft.write_chunk(b"hello ").unwrap();
        ft.write_chunk(b"world").unwrap();
        ft.finish_upload(1_700_000_000).unwrap();
        let list = ft.list("/sub", false).unwrap();
        assert_eq!(list, vec![Entry { name: "a.txt".into(), size: Some(11), modified: 1_700_000_000 }]);
        ft.start_download("/sub/a.txt", 6).unwrap();
        assert_eq!(ft.next_chunk().unwrap(), b"world");
        assert!(ft.next_chunk().unwrap().is_empty());
        ft.rename("/sub/a.txt", "/sub/b.txt").unwrap();
        assert!(dir.path().join("sub/b.txt").exists());
        ft.delete("/sub").unwrap();
        assert!(!dir.path().join("sub").exists());
        assert_eq!(ft.list("/", true).unwrap().len(), 0);
    }
}
