//! Decides which disks are indexed, tells the pages how far that is, and answers searches:
//! from the index where there is one, by walking the folders where there is not.

use crate::app::{st, tell, tell_all};
use crate::files::places;
use crate::files::search as walk;
use crate::files::volumes::{self, Volumes};
use serde_json::json;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Manager};

const TICK: Duration = Duration::from_millis(500);
/// Drives are looked at this many ticks apart.
const DRIVES_EVERY: u32 = 8;

static REBUILD: AtomicBool = AtomicBool::new(false);

pub fn volumes(app: &AppHandle) -> Arc<Volumes> {
  app.state::<Arc<Volumes>>().inner().clone()
}

/// Every fixed disk. A test names its own folders and never touches a real disk.
fn wanted(app: &AppHandle) -> Vec<PathBuf> {
  let (on, isolated) = {
    let s = st(app);
    (s.settings.index, s.isolated)
  };
  match (on, isolated) {
    (false, _) => Vec::new(),
    (true, true) => test_roots(),
    (true, false) => disks(|kind| kind == "fixed"),
  }
}

fn test_roots() -> Vec<PathBuf> {
  std::env::var_os("MYFILEEXPLORER_INDEX_ROOTS").map(|list| std::env::split_paths(&list).filter(|path| !path.as_os_str().is_empty()).collect()).unwrap_or_default()
}

fn disks(kind: impl Fn(&str) -> bool) -> Vec<PathBuf> {
  places::drives().into_iter().filter(|drive| kind(drive.kind)).map(|drive| drive.path.into()).collect()
}

/// Beside the settings in a test; otherwise where a system keeps what can be made again, so
/// that it is neither backed up nor carried along with a roaming profile.
fn folder(app: &AppHandle) -> PathBuf {
  let own = {
    let s = st(app);
    s.isolated.then(|| s.dir.clone())
  };
  let dir = own.unwrap_or_else(|| app.path().cache_dir().unwrap_or_else(|_| std::env::temp_dir()).join(crate::app::NAME));
  dir.join("index")
}

pub fn start(app: &AppHandle) {
  let app = app.clone();
  std::thread::spawn(move || {
    let volumes = volumes(&app);
    let dir = folder(&app);
    let mut on = None;
    let mut told = serde_json::Value::Null;
    let mut tick = 0;
    while !st(&app).quitting {
      if REBUILD.swap(false, Relaxed) {
        volumes.stop();
        forget(&dir);
        on = None;
      }
      let setting = st(&app).settings.index;
      if on != Some(setting) || tick % DRIVES_EVERY == 0 {
        volumes.start(&wanted(&app), &dir);
        if !setting && on != Some(false) {
          forget(&dir);
        }
        on = Some(setting);
      }
      let status = json!(volumes.status());
      if status != told {
        tell_all(&app, "index", status.clone());
        told = status;
      }
      tick = tick.wrapping_add(1);
      std::thread::sleep(TICK);
    }
  });
}

/// The saved lists of names. Only files this program wrote there.
fn forget(dir: &std::path::Path) {
  for item in std::fs::read_dir(dir).into_iter().flatten().flatten() {
    if item.path().extension().is_some_and(|ext| ext == "idx" || ext == "part") {
      let _ = std::fs::remove_file(item.path());
    }
  }
}

pub fn rebuild() {
  REBUILD.store(true, Relaxed);
}

/// Runs until cancelled on a thread of its own. What the index found and what the walk found
/// travel apart: the first replaces its earlier list, the second adds to it.
pub fn search(app: &AppHandle, label: String, id: u64, folder: Option<PathBuf>, query: String, hidden: bool, cancel: Arc<AtomicBool>) {
  let app = app.clone();
  std::thread::spawn(move || {
    let volumes = volumes(&app);
    let send = |body: serde_json::Value| {
      if !cancel.load(Relaxed) {
        let mut body = body;
        body["id"] = id.into();
        tell(&app, &label, "search", body);
      }
    };
    let walk = |roots: &[PathBuf]| {
      let full = walk::search(roots, &query, hidden, &cancel, |entries| send(json!({ "from": "walk", "entries": entries, "done": false })));
      send(json!({ "from": "walk", "entries": [], "done": true, "full": full }));
    };
    let index = || {
      volumes::search(&volumes, folder.as_deref(), &query, hidden, &cancel, |hits| {
        let entries = hits.restart.then_some(hits.entries);
        send(json!({ "from": "index", "entries": entries, "total": hits.total, "done": hits.done, "full": hits.total > volumes::MAX_HITS }));
      })
    };
    match &folder {
      Some(folder) => {
        if !index() {
          walk(std::slice::from_ref(folder));
        }
      }
      None => {
        let known: Vec<PathBuf> = volumes.status().into_iter().filter(|v| v.state != "away").map(|v| v.root.into()).collect();
        // Network drives are left out: walking one can take hours and burden others.
        let all = if st(&app).isolated { test_roots() } else { disks(|kind| kind != "network") };
        let rest: Vec<PathBuf> = all.into_iter().filter(|root| !known.contains(root)).collect();
        std::thread::scope(|scope| {
          if !rest.is_empty() {
            scope.spawn(|| walk(&rest));
          }
          if !index() && rest.is_empty() {
            send(json!({ "from": "walk", "entries": [], "done": true, "full": false }));
          }
        });
      }
    }
  });
}
