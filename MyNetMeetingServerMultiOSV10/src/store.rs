//! Where a server's record sets go: the database the settings choose (db.rs) when one is attached to the
//! data folder, else the JSON files they always were. A record set is named by its file's path inside the
//! data folder ("accounts.json", "recordings/recordings.json"): reading one the database does not have
//! yet reads the old file (so the records of a server that used files move into the database at their
//! next change), and a write the database refuses goes to the file (nothing is lost; the console says so).
use crate::db::Db;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

/// The database of one data folder (one server; tests run several in one process).
pub struct Attached {
    pub root: PathBuf,
    pub kind: String,
    pub db: Mutex<Db>,
    /// The last error (a write that went to a file instead), cleared by a good write.
    pub error: Mutex<String>,
}

static ATTACHED: Mutex<Vec<Arc<Attached>>> = Mutex::new(Vec::new());

/// Keeps the data folder's record sets in `db` from now on (replacing a database attached before).
pub fn attach(root: &Path, kind: &str, db: Db) -> Arc<Attached> {
    let a = Arc::new(Attached { root: root.to_path_buf(), kind: kind.to_string(), db: Mutex::new(db), error: Mutex::new(String::new()) });
    let mut all = ATTACHED.lock().unwrap();
    all.retain(|x| x.root != root);
    all.push(a.clone());
    a
}

/// Back to files for this data folder.
pub fn detach(root: &Path) {
    ATTACHED.lock().unwrap().retain(|x| x.root != root);
}

pub fn attached(root: &Path) -> Option<Arc<Attached>> {
    ATTACHED.lock().unwrap().iter().find(|x| x.root == root).cloned()
}

/// The database a file belongs to, and the record set's name there.
fn route(path: &Path) -> Option<(Arc<Attached>, String)> {
    let all = ATTACHED.lock().unwrap();
    let a = all.iter().filter(|a| path.starts_with(&a.root)).max_by_key(|a| a.root.as_os_str().len())?.clone();
    let rel = path.strip_prefix(&a.root).ok()?;
    let name = rel.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect::<Vec<_>>().join("/");
    Some((a, name))
}

/// A record set's text: from the database, else (not there yet, or no database) its file.
pub fn read(path: &Path) -> Option<String> {
    if let Some((a, name)) = route(path) {
        match a.db.lock().unwrap().get(&name) {
            Ok(Some(text)) => return Some(text),
            Ok(None) => {}
            Err(e) => *a.error.lock().unwrap() = format!("read {name}: {e}"),
        }
    }
    std::fs::read_to_string(path).ok()
}

/// Keeps a record set: in the database, or its file when there is none (or the database refuses).
pub fn write(path: &Path, text: &str) -> std::io::Result<()> {
    if let Some((a, name)) = route(path) {
        match a.db.lock().unwrap().put(&name, text) {
            Ok(()) => {
                a.error.lock().unwrap().clear();
                return Ok(());
            }
            Err(e) => *a.error.lock().unwrap() = format!("write {name}: {e}"),
        }
    }
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    std::fs::write(path, text)
}

/// Removes a record set, from the database and as a file.
pub fn remove(path: &Path) {
    if let Some((a, name)) = route(path) {
        if let Err(e) = a.db.lock().unwrap().delete(&name) {
            *a.error.lock().unwrap() = format!("delete {name}: {e}");
        }
    }
    let _ = std::fs::remove_file(path);
}

/// Reads and parses a record set (missing or unreadable: the default).
pub fn load<T: serde::de::DeserializeOwned + Default>(path: &Path) -> T {
    read(path).and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn files_move_into_the_database_and_stay_there() {
        let root = std::env::temp_dir().join(format!("mymeet-store-{}", rand::random::<u32>()));
        std::fs::create_dir_all(root.join("recordings")).unwrap();
        std::fs::write(root.join("history.json"), "[\"old\"]").unwrap();
        let db = Db::open("sqlite", &crate::config::DbConn::default(), &root).unwrap();
        let a = attach(&root, "sqlite", db);
        assert_eq!(read(&root.join("history.json")).as_deref(), Some("[\"old\"]"), "not in the database yet: the file");
        write(&root.join("history.json"), "[\"new\"]").unwrap();
        write(&root.join("recordings").join("recordings.json"), "[]").unwrap();
        assert_eq!(std::fs::read_to_string(root.join("history.json")).unwrap(), "[\"old\"]", "the file is left as it was");
        assert_eq!(read(&root.join("history.json")).as_deref(), Some("[\"new\"]"), "the database's copy wins");
        let names = a.db.lock().unwrap().names().unwrap();
        assert_eq!(names, vec!["history.json".to_string(), "recordings/recordings.json".to_string()]);
        let other = std::env::temp_dir().join(format!("mymeet-store-other-{}", rand::random::<u32>()));
        write(&other.join("x.json"), "1").unwrap();
        assert_eq!(std::fs::read_to_string(other.join("x.json")).unwrap(), "1", "another folder: still files");
        detach(&root);
        assert_eq!(read(&root.join("history.json")).as_deref(), Some("[\"old\"]"), "detached: files again");
        drop(a);
        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&other);
    }
}
