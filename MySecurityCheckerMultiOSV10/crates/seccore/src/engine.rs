//! The running engine: the store, the vault, the news for the page, the scans under way and the clock
//! that starts scheduled ones.
use crate::error::{Error, Result};
use crate::model::Target;
use crate::scan::Job;
use crate::secrets::Vault;
use crate::store::Store;
use crate::util::now;
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant};

#[derive(Default)]
pub struct Bus {
    list: Mutex<(u64, VecDeque<(u64, Value)>)>,
    ring: Condvar,
}
impl Bus {
    pub fn send(&self, v: Value) {
        let mut l = self.list.lock().unwrap_or_else(|p| p.into_inner());
        l.0 += 1;
        let n = l.0;
        l.1.push_back((n, v));
        if l.1.len() > 500 {
            l.1.pop_front();
        }
        self.ring.notify_all();
    }
    pub fn last(&self) -> u64 {
        self.list.lock().unwrap_or_else(|p| p.into_inner()).0
    }
    /// The news after number `since`, waiting up to `wait` for some.
    pub fn after(&self, since: u64, wait: Duration) -> (u64, Vec<Value>) {
        let end = Instant::now() + wait;
        let mut l = self.list.lock().unwrap_or_else(|p| p.into_inner());
        while l.0 <= since {
            let left = end.saturating_duration_since(Instant::now());
            if left.is_zero() {
                break;
            }
            l = self.ring.wait_timeout(l, left).unwrap_or_else(|p| p.into_inner()).0;
        }
        (l.0, l.1.iter().filter(|e| e.0 > since).map(|e| e.1.clone()).collect())
    }
}

pub struct Engine {
    pub dir: PathBuf,
    store: Mutex<Store>,
    pub vault: Vault,
    pub bus: Bus,
    pub jobs: Mutex<HashMap<i64, Arc<Job>>>,
    /// The way to a web site that the user browses through this program.
    pub relay: Mutex<Option<Arc<crate::relay::Relay>>>,
    pub record: Mutex<Option<crate::record::State>>,
    /// Files of watched folders that are not as the known state has them.
    pub live: Mutex<crate::live::Differences>,
    /// The database results are also kept in.
    pub results: crate::resultdb::Keeper,
    /// What is known about vulnerabilities, kept up to date.
    pub updates: crate::update::Updater,
    /// The program runs on: things are done by themselves.
    pub clocked: bool,
    closing: AtomicBool,
}

/// The settings the engine follows, and what they are when nobody chose.
pub fn defaults() -> Value {
    json!({
        "language": "ko",
        // Where known vulnerabilities are looked up: "online" (OSV, NVD), "offline" (only what was downloaded), "off".
        "lookup": "online",
        // Hours between two looks for new data (0: never), and what happens then: "ask" says which targets
        // are concerned, "affected" checks those again, "all" checks every target when anything is new.
        "updateHours": 24,
        "afterUpdate": "ask",
        // Hours between the checks of targets without an interval of their own (0: never).
        "scanHours": 0,
        "threads": 64,
        "keepScans": 200,
        "aiProvider": "",
        "aiProviders": [],
        "aiMaskSource": true,
        "notify": true,
        // Rules left out and standards judged by in a new project (none named: every standard).
        "rulesOff": [],
        "standards": [],
        // Save the project's file by itself after each scan.
        "autoSave": true,
        // The database every finished check is also written to.
        "resultsDb": crate::resultdb::Place::default(),
    })
}

impl Engine {
    /// `system`: keep the vault's key with the operating system. `clock`: start scheduled scans.
    pub fn open(dir: &Path, system: bool, clock: bool) -> Result<Arc<Engine>> {
        std::fs::create_dir_all(dir)?;
        let store = Store::open(&dir.join("security.db"))?;
        store.close_unfinished()?;
        let vault = Vault::open(dir, system)?;
        let e = Arc::new(Engine { dir: dir.into(), store: Mutex::new(store), vault, bus: Bus::default(), jobs: Mutex::default(), relay: Mutex::default(), record: Mutex::default(), live: Mutex::default(), results: Default::default(), updates: Default::default(), clocked: clock, closing: AtomicBool::new(false) });
        crate::project::ready(&e)?;
        if clock {
            // On its own: comparing a large folder must not hold up the clock.
            let watched = Arc::downgrade(&e);
            std::thread::spawn(move || {
                let mut live = crate::live::Live::default();
                while let Some(e) = watched.upgrade().filter(|e| !e.closing()) {
                    live.look(&e);
                    drop(e);
                    std::thread::sleep(Duration::from_millis(700));
                }
            });
            // A database server that does not answer must not hold up the clock either.
            let keeper = Arc::downgrade(&e);
            std::thread::spawn(move || {
                let (mut next, mut pause) = (Instant::now() + Duration::from_secs(5), 30);
                while let Some(e) = keeper.upgrade().filter(|e| !e.closing()) {
                    crate::resultdb::work(&e, &mut next, &mut pause);
                    drop(e);
                    std::thread::sleep(Duration::from_millis(500));
                }
            });
            crate::update::clock(&e);
            let weak = Arc::downgrade(&e);
            std::thread::spawn(move || {
                let mut next = Instant::now() + Duration::from_secs(20);
                loop {
                    std::thread::sleep(Duration::from_secs(1));
                    let Some(e) = weak.upgrade() else { return };
                    if e.closing() {
                        return;
                    }
                    if Instant::now() >= next {
                        next = Instant::now() + Duration::from_secs(60);
                        e.start_due();
                    }
                }
            });
        }
        Ok(e)
    }
    /// The store, locked: never held while another engine function is called.
    pub fn store(&self) -> MutexGuard<'_, Store> {
        self.store.lock().unwrap_or_else(|p| p.into_inner())
    }
    pub fn jobs(&self) -> MutexGuard<'_, HashMap<i64, Arc<Job>>> {
        self.jobs.lock().unwrap_or_else(|p| p.into_inner())
    }
    pub fn settings(&self) -> Value {
        let mut out = defaults();
        let saved = self.store().setting("settings").unwrap_or_default();
        if let (Some(o), Some(s)) = (out.as_object_mut(), saved.as_object()) {
            for (k, v) in s {
                if o.contains_key(k) {
                    o.insert(k.clone(), v.clone());
                }
            }
        }
        out
    }
    pub fn change_settings(&self, patch: &Value) -> Result<Value> {
        let mut all = self.settings();
        let known = defaults();
        for (k, v) in patch.as_object().ok_or_else(|| Error::new("data", "settings"))? {
            if known.get(k).is_some_and(|d| std::mem::discriminant(d) == std::mem::discriminant(v)) {
                all[k.as_str()] = v.clone();
            }
        }
        self.store().set_setting("settings", &all)?;
        self.bus.send(json!({ "type": "changed", "what": "settings" }));
        Ok(all)
    }
    pub fn closing(&self) -> bool {
        self.closing.load(SeqCst)
    }
    pub fn close(&self) {
        self.closing.store(true, SeqCst);
        crate::relay::stop(self);
        let _ = crate::record::end(self, true);
        for j in self.jobs().values() {
            j.cancel();
        }
    }
    fn start_due(self: &Arc<Self>) {
        // A project from elsewhere starts nothing by itself until the user trusts it.
        if self.store().foreign() { return }
        let settings = self.settings();
        let busy: Vec<i64> = self.jobs().values().map(|j| j.target.id).collect();
        let due: Vec<Target> = self.store().targets().unwrap_or_default().into_iter().filter(|t| { let every = crate::update::every(&settings, t); every > 0 && !busy.contains(&t.id) && t.last_scan.is_none_or(|l| l + every * 3_600_000 <= now()) }).collect();
        for t in due {
            if let Err(e) = crate::scan::start(self, t) {
                self.bus.send(json!({ "type": "warning", "text": e.to_string() }));
            }
        }
    }
}
