//! Watching folders all the time: a file that no longer is as the known state has it is told at once,
//! not only at the next check. The system says what moved; what counts is the comparison.
use crate::engine::Engine;
use crate::model::Target;
use crate::scan::watch::{self, Known};
use notify::{event::ModifyKind, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, Receiver};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// Told only when it has been quiet for this long, or after `MOST`.
const QUIET: Duration = Duration::from_millis(1200);
const MOST: Duration = Duration::from_secs(8);
/// More changed places than this: the whole folder is compared.
const MANY: usize = 5000;

/// For each watched target, the files that differ and how: changed, added or removed.
pub type Differences = BTreeMap<i64, BTreeMap<String, &'static str>>;

struct Folder {
    /// What it was made for: a change here makes a new one.
    key: String,
    target: Target,
    _watcher: RecommendedWatcher,
    news: Receiver<PathBuf>,
    moved: BTreeSet<PathBuf>,
    first: Option<Instant>,
    last: Instant,
    /// The state compared with when the last comparison was made.
    mark: String,
}
#[derive(Default)]
pub struct Live { folders: HashMap<i64, Folder>, failed: BTreeSet<String> }

fn wanted(t: &Target) -> bool {
    t.kind == "source" && t.flag("watch", false) && t.flag("live", false)
}
fn open(t: Target, key: String) -> notify::Result<Folder> {
    let (send, news) = channel();
    let root = PathBuf::from(&t.address);
    let whole = root.clone();
    let mut w = notify::recommended_watcher(move |r: notify::Result<notify::Event>| {
        let Ok(e) = r else { let _ = send.send(whole.clone()); return };
        if e.need_rescan() { let _ = send.send(whole.clone()); }
        // A folder is "changed" with everything in it: only its files count then.
        let shallow = match e.kind { EventKind::Access(_) => return, EventKind::Modify(ModifyKind::Name(_)) | EventKind::Create(_) | EventKind::Remove(_) => false, _ => true };
        for p in e.paths { if !(shallow && p.is_dir()) { let _ = send.send(p); } }
    })?;
    w.watch(&root, RecursiveMode::Recursive)?;
    Ok(Folder { key, target: t, _watcher: w, news, moved: BTreeSet::new(), first: None, last: Instant::now(), mark: String::new() })
}

impl Live {
    /// Looks once whether there is something to do; called again and again.
    pub fn look(&mut self, e: &Arc<Engine>) {
        let (targets, project) = { let s = e.store(); (if s.foreign() { vec![] } else { s.targets().unwrap_or_default() }, s.meta("id").unwrap_or_default()) };
        let mut ids = BTreeSet::new();
        for t in targets.into_iter().filter(wanted) {
            let key = format!("{project}\n{}\n{}\n{}\n{}", t.id, t.address, t.text("exclude"), t.text("sums"));
            ids.insert(t.id);
            if self.folders.get(&t.id).is_some_and(|f| f.key == key) { continue }
            self.folders.remove(&t.id);
            if self.failed.contains(&key) { continue }
            e.live.lock().unwrap_or_else(|p| p.into_inner()).remove(&t.id);
            let (id, name) = (t.id, t.name.clone());
            match open(t, key.clone()) {
                // What happened while nobody watched is told, too.
                Ok(mut f) => { f.moved.insert(PathBuf::from(&f.target.address)); f.first = Some(Instant::now()); self.folders.insert(id, f); }
                Err(x) => { self.failed.insert(key); e.bus.send(json!({ "type": "files", "targetId": id, "name": name, "error": x.to_string() })) }
            }
        }
        self.folders.retain(|id, _| ids.contains(id));
        {
            let mut all = e.live.lock().unwrap_or_else(|p| p.into_inner());
            let before = all.len();
            all.retain(|id, _| ids.contains(id));
            if all.len() != before { e.bus.send(json!({ "type": "changed", "what": "live" })) }
        }
        for f in self.folders.values_mut() {
            while let Ok(p) = f.news.try_recv() {
                f.last = Instant::now();
                f.first.get_or_insert(f.last);
                if f.moved.len() > MANY { f.moved.clear(); f.moved.insert(PathBuf::from(&f.target.address)); }
                f.moved.insert(p);
            }
            // The user took another state as the known one, or a first check made one.
            let mark = watch::mark(&e.store(), &f.target);
            let other = mark != f.mark;
            if other { f.moved.insert(PathBuf::from(&f.target.address)); }
            let due = other || f.first.is_some_and(|a| f.last.elapsed() > QUIET || a.elapsed() > MOST);
            // A check reads the same files, and its result is told anyway.
            if !due || e.jobs().values().any(|j| j.target.id == f.target.id) { continue }
            f.mark = mark;
            f.first = None;
            let moved = std::mem::take(&mut f.moved);
            let known = watch::known(&e.store(), &f.target);
            compare(e, &f.target, known, moved);
        }
    }
}

fn compare(e: &Engine, t: &Target, known: Option<Known>, moved: BTreeSet<PathBuf>) {
    let root = Path::new(&t.address);
    let old = e.live.lock().unwrap_or_else(|p| p.into_inner()).get(&t.id).cloned().unwrap_or_default();
    let whole = moved.contains(root);
    let mut now = if whole { BTreeMap::new() } else { old.clone() };
    // Without a known state there is nothing to compare with until the first check.
    if let Some(k) = known { for p in &moved { k.differences(root, p, &mut now) } } else { now.clear() }
    if now == old { return }
    let fresh: Vec<Value> = now.iter().filter(|(f, how)| old.get(*f) != Some(how)).map(|(f, how)| json!({ "file": f, "how": how })).collect();
    let count = now.len();
    e.live.lock().unwrap_or_else(|p| p.into_inner()).insert(t.id, now);
    if !fresh.is_empty() { e.bus.send(json!({ "type": "files", "targetId": t.id, "name": t.name, "count": fresh.len(), "list": fresh.iter().take(5).collect::<Vec<_>>(), "all": count })) }
    e.bus.send(json!({ "type": "changed", "what": "live" }));
}

/// For the page: which targets are watched and what differs there.
pub fn state(e: &Engine) -> Value {
    json!(e.live.lock().unwrap_or_else(|p| p.into_inner()).iter().filter(|(_, l)| !l.is_empty()).map(|(id, l)| json!({ "targetId": id, "count": l.len(), "list": l.iter().take(200).map(|(f, how)| json!({ "file": f, "how": how })).collect::<Vec<_>>() })).collect::<Vec<_>>())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::api::call;

    #[test]
    fn what_changes_is_told_without_a_check() {
        let (data, folder) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        // As the system names it: a short name would hide the changes.
        let root = std::fs::canonicalize(folder.path()).unwrap();
        let root = PathBuf::from(root.to_string_lossy().trim_start_matches(r"\\?\"));
        let write = |n: &str, t: &str| { let p = root.join(n); std::fs::create_dir_all(p.parent().unwrap()).unwrap(); std::fs::write(p, t).unwrap() };
        for (n, t) in [("index.php", "a"), ("lib/a.php", "a"), ("lib/b.php", "b"), ("log/x.log", "1")] { write(n, t) }
        let e = Engine::open(data.path(), false, false).unwrap();
        let id = call(&e, "saveTarget", &json!({ "target": { "name": "Site", "kind": "source", "address": root.to_string_lossy(), "options": { "watch": true, "live": true, "libraries": false, "exclude": "log" } } })).unwrap()["id"].as_i64().unwrap();
        let check = || { let t = e.store().target(id).unwrap(); crate::scan::run_now(&e, t).unwrap(); };
        let mut live = Live::default();
        let mut until = |what: &str, want: &[(&str, &str)]| {
            let end = Instant::now() + Duration::from_secs(20);
            loop {
                live.look(&e);
                let l: Vec<(String, &str)> = e.live.lock().unwrap().get(&id).into_iter().flatten().map(|(f, h)| (f.clone(), *h)).collect();
                if l.iter().map(|(f, h)| (f.as_str(), *h)).eq(want.iter().copied()) { return }
                assert!(Instant::now() < end, "{what}: {l:?}");
                std::thread::sleep(Duration::from_millis(60));
            }
        };
        // Before the first check there is no known state.
        until("nothing yet", &[]);
        check();
        until("as it was", &[]);
        let since = e.bus.last();
        write("index.php", "changed");
        write("lib/new/shell.php", "x");
        write("log/x.log", "2");
        std::fs::remove_file(root.join("lib/b.php")).unwrap();
        until("three files", &[("index.php", "changed"), ("lib/b.php", "removed"), ("lib/new/shell.php", "added")]);
        assert!(e.bus.after(since, Duration::ZERO).1.iter().any(|n| n["type"] == "files" && n["targetId"] == id));
        assert_eq!(call(&e, "state", &json!({})).unwrap()["live"][0]["count"], 3);
        // Put back, it is forgotten.
        write("index.php", "a");
        until("one less", &[("lib/b.php", "removed"), ("lib/new/shell.php", "added")]);
        std::fs::remove_dir_all(root.join("lib")).unwrap();
        until("the whole folder", &[("lib/a.php", "removed"), ("lib/b.php", "removed")]);
        // A check, and the user takes this state as the known one.
        check();
        call(&e, "watchAccept", &json!({ "id": id })).unwrap();
        until("accepted", &[]);
        call(&e, "deleteTarget", &json!({ "id": id })).unwrap();
        live.look(&e);
        assert!(live.folders.is_empty());
    }
}
