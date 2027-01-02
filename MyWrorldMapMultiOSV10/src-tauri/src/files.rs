//! Files the page may read and write: only those the user chose in a dialog, opened with the
//! program, or had open before.
use serde::Serialize;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const MOST: usize = 12;

pub struct Files {
    allowed: Mutex<HashSet<PathBuf>>,
    /// The latest files, the newest first, kept between runs.
    recent: Mutex<Vec<PathBuf>>,
    list: Option<PathBuf>,
}

#[derive(Serialize)]
pub struct Recent {
    path: PathBuf,
    name: String,
    folder: String,
    /// Seconds since 1970.
    time: u64,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl Files {
    pub fn new(list: Option<PathBuf>) -> Files {
        let recent: Vec<PathBuf> = list.as_ref().and_then(|l| std::fs::read(l).ok()).and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        Files { allowed: Mutex::new(recent.iter().cloned().collect()), recent: Mutex::new(recent), list }
    }
    pub fn allow(&self, p: &Path) {
        lock(&self.allowed).insert(p.into());
    }
    fn check(&self, p: &Path) -> Result<(), String> {
        if lock(&self.allowed).contains(p) { Ok(()) } else { Err("this file was not chosen".into()) }
    }
    pub fn read(&self, p: &Path) -> Result<Vec<u8>, String> {
        self.check(p)?;
        std::fs::read(p).map_err(|e| e.to_string())
    }
    /// Written beside and then renamed: a crash or a full disk leaves the old file.
    pub fn write(&self, p: &Path, b: &[u8]) -> Result<(), String> {
        self.check(p)?;
        let mut part = p.as_os_str().to_owned();
        part.push(".part");
        std::fs::write(&part, b).and_then(|_| std::fs::rename(&part, p)).map_err(|e| {
            let _ = std::fs::remove_file(&part);
            e.to_string()
        })
    }
    pub fn remember(&self, p: &Path) {
        let mut r = lock(&self.recent);
        r.retain(|x| x != p);
        r.insert(0, p.into());
        r.truncate(MOST);
        self.keep(&r);
    }
    pub fn forget(&self, p: &Path) {
        let mut r = lock(&self.recent);
        r.retain(|x| x != p);
        self.keep(&r);
    }
    fn keep(&self, r: &[PathBuf]) {
        let Some(l) = &self.list else { return };
        if let Some(d) = l.parent() {
            let _ = std::fs::create_dir_all(d);
        }
        let _ = std::fs::write(l, serde_json::to_vec_pretty(r).unwrap_or_default());
    }
    /// Those that are still there.
    pub fn recent(&self) -> Vec<Recent> {
        let list = lock(&self.recent).clone();
        list.into_iter()
            .filter_map(|path| {
                let m = std::fs::metadata(&path).ok().filter(|m| m.is_file())?;
                let time = m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_secs());
                let part = |p: Option<&std::ffi::OsStr>| p.map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                Some(Recent { name: part(path.file_stem()), folder: part(path.parent().map(Path::as_os_str)), time, path })
            })
            .collect()
    }
}

/// The files among the words the program was started with.
pub fn from_arguments(args: impl Iterator<Item = String>) -> Vec<PathBuf> {
    args.filter(|a| !a.starts_with('-')).map(PathBuf::from).filter(|p| p.is_file()).map(|p| std::path::absolute(&p).unwrap_or(p)).collect()
}

/// `%EA%B1%B4` back into text: names travel in headers, which hold plain letters only.
pub fn decode(t: &str) -> String {
    let (b, mut out, mut i) = (t.as_bytes(), vec![], 0);
    while i < b.len() {
        let hex = |k: usize| b.get(k).and_then(|c| (*c as char).to_digit(16));
        match (b[i], hex(i + 1), hex(i + 2)) {
            (b'%', Some(h), Some(l)) => {
                out.push((h * 16 + l) as u8);
                i += 3;
            }
            (c, ..) => {
                out.push(c);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_chosen_files_are_touched() {
        let d = tempfile::tempdir().unwrap();
        let (a, b, list) = (d.path().join("a.myworld"), d.path().join("b.myworld"), d.path().join("recent.json"));
        std::fs::write(&a, "old").unwrap();
        let f = Files::new(Some(list.clone()));
        assert!(f.read(&a).is_err() && f.write(&a, b"x").is_err());
        f.allow(&a);
        f.write(&a, b"new").unwrap();
        assert_eq!(f.read(&a).unwrap(), b"new");
        assert!(f.read(&b).is_err());
        // The list outlives the program; files that are gone are not shown.
        f.remember(&b);
        f.remember(&a);
        f.remember(&a);
        let again = Files::new(Some(list));
        assert_eq!(again.recent().iter().map(|r| r.name.as_str()).collect::<Vec<_>>(), ["a"]);
        assert_eq!(again.read(&a).unwrap(), b"new");
        again.forget(&a);
        assert!(again.recent().is_empty());
        assert_eq!(std::fs::read_dir(d.path()).unwrap().count(), 2, "nothing is left over");
    }

    #[test]
    fn names_travel_whole() {
        assert_eq!(decode("%EA%B1%B4%EB%AC%BC%201.myworld"), "건물 1.myworld");
        assert_eq!(decode("100%"), "100%");
    }
}
