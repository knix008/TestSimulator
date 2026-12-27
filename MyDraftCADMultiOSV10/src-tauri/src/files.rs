//! Files the page may read and write: only those the user chose in a dialog, opened with the
//! program, or had open before.
use serde::Serialize;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const MOST: usize = 12;
/// Pictures of a text: no larger than this.
const LARGEST: u64 = 100 << 20;
fn is_picture(name: &str) -> bool {
    name.rsplit_once('.').is_some_and(|(_, e)| ["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp"].contains(&e.to_lowercase().as_str()))
}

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
    /// A picture named in a text that was opened: beside the text, or wherever the text says.
    pub fn read_beside(&self, text: &Path, name: &str) -> Result<Vec<u8>, String> {
        self.check(text)?;
        // The name of another computer would have this one sign in there.
        if !is_picture(name) || name.starts_with("\\\\") || name.starts_with("//") || name.starts_with("\\/") || name.starts_with("/\\") { return Err("not a picture of this text".into()); }
        let p = text.parent().ok_or("no folder")?.join(name);
        if std::fs::metadata(&p).map_err(|e| e.to_string())?.len() > LARGEST { return Err("the picture is too large".into()); }
        std::fs::read(p).map_err(|e| e.to_string())
    }
    /// Puts a picture beside a text. Another picture of the same name stays: then the answer is a new name.
    pub fn write_beside(&self, text: &Path, name: &str, b: &[u8]) -> Result<String, String> {
        self.check(text)?;
        let rel = Path::new(name);
        if !is_picture(name) || !rel.components().all(|c| matches!(c, std::path::Component::Normal(_))) { return Err("no place for a picture".into()); }
        let folder = text.parent().ok_or("no folder")?;
        let (base, end) = name.rsplit_once('.').unwrap_or((name, ""));
        for i in 1..1000 {
            let now = if i == 1 { name.to_string() } else { format!("{base}-{i}.{end}") };
            let p = folder.join(&now);
            if p.exists() {
                if std::fs::read(&p).is_ok_and(|old| old == b) { return Ok(now); }
                continue;
            }
            if let Some(d) = p.parent() { std::fs::create_dir_all(d).map_err(|e| e.to_string())?; }
            self.allow(&p);
            return self.write(&p, b).map(|_| now);
        }
        Err("no free name".into())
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

/// The drawings among the words the program was started with.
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
        let (a, b, list) = (d.path().join("a.mdc"), d.path().join("b.mdc"), d.path().join("recent.json"));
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
        assert_eq!(decode("%EB%8F%84%EB%A9%B4%201.mdc"), "도면 1.mdc");
        assert_eq!(decode("100%"), "100%");
    }
}
